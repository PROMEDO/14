/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * /pos-lite — a very light orders screen for the SUNMI POS app (and any weak device).
 * Plain TypeScript, no React: polls the orders feed every few seconds, prints the kitchen
 * ticket by itself for each new order, then asks whether to print the delivery receipt.
 * The «المنيو» tab turns categories and items on/off (available / not available).
 */

import './pos.css';
import type { Category, MenuItem, Order, Restaurant } from '../types';
import {
  customerAddress,
  customerArea,
  customerName,
  customerPhone,
  kitchenTicketPng,
  locationCodes,
  num,
  orderClock,
  orderKind,
  orderNotes,
  orderNumber,
  orderTs,
  orderTypeLabel,
  receiptTicketPng,
} from './tickets';

// ---------------------------------------------------------------------------
// Bridge to the Android app
// ---------------------------------------------------------------------------

interface PosBridge {
  printImage(base64Png: string): boolean | string;
  getPrinterStatus?(): string;
  getAppVersion?(): string;
}

const bridge = (): PosBridge | null => {
  const b = (window as any).MenuPlusPOS as PosBridge | undefined;
  return b && typeof b.printImage === 'function' ? b : null;
};

function printPng(png: string): boolean {
  const b = bridge();
  if (b) {
    try {
      const r = b.printImage(png);
      return !(r === false || r === 'false');
    } catch {
      return false;
    }
  }
  // Plain browser: open the ticket image with the print dialog.
  const w = window.open('', '_blank', 'width=420,height=700');
  if (!w) return false;
  w.document.write(
    `<html><body style="margin:0"><img src="data:image/png;base64,${png}" style="width:58mm" onload="setTimeout(function(){print()},200)"></body></html>`
  );
  w.document.close();
  return true;
}

function printerStatus(): string {
  try {
    return String(bridge()?.getPrinterStatus?.() || '');
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

type Tab = 'orders' | 'menu';
type Filter = 'active' | 'done';

const LS_AUTO = 'mp_pos_lite_auto';
const LS_SEEN = 'mp_pos_lite_seen';
const LS_MENU_RID = 'mp_pos_lite_menu_rid';

const state = {
  tab: 'orders' as Tab,
  filter: 'active' as Filter,
  orders: [] as Order[],
  rests: new Map<string, Restaurant>(),
  cats: [] as Category[],
  items: [] as MenuItem[],
  menuRid: localStorage.getItem(LS_MENU_RID) || '',
  openCat: '',
  expanded: '',
  online: true,
  loggedOut: false,
  loaded: false,
  auto: localStorage.getItem(LS_AUTO) !== 'off',
  askQueue: [] as string[],
  busy: new Set<string>(),
  lastSig: '',
};

function readSeen(): Set<string> | null {
  try {
    const raw = localStorage.getItem(LS_SEEN);
    if (!raw) return null;
    const v = JSON.parse(raw);
    return Array.isArray(v) ? new Set(v.map(String)) : null;
  } catch {
    return null;
  }
}

function writeSeen(set: Set<string>) {
  try {
    localStorage.setItem(LS_SEEN, JSON.stringify(Array.from(set).slice(-400)));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

function csrf(): string {
  const m = document.cookie.match(/(?:^|;\s*)mp_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
  if (res.status === 401) {
    state.loggedOut = true;
    throw new Error('401');
  }
  if (!res.ok) throw new Error(String(res.status));
  state.loggedOut = false;
  return res.json();
}

async function putRecord(key: string, value: unknown): Promise<void> {
  const res = await fetch('/api/db', {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', 'x-csrf-token': csrf() },
    body: JSON.stringify({ put: { [key]: value } }),
  });
  if (!res.ok) {
    let msg = 'تعذر الحفظ';
    try {
      msg = (await res.json())?.error || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
}

async function loadBootstrap(): Promise<void> {
  const data = await getJson('/api/dashboard/bootstrap');
  const recs = (data?.records || {}) as Record<string, any>;
  const rests = new Map<string, Restaurant>();
  const cats: Category[] = [];
  const items: MenuItem[] = [];
  for (const [k, v] of Object.entries(recs)) {
    if (!v || typeof v !== 'object') continue;
    if (k.startsWith('restaurants/')) rests.set(k.slice(12), { ...v, id: v.id || k.slice(12) });
    else if (k.startsWith('cats/')) cats.push({ ...v, id: v.id || k.slice(5) });
    else if (k.startsWith('items/')) items.push({ ...v, id: v.id || k.slice(6) });
  }
  state.rests = rests;
  state.cats = cats;
  state.items = items;
  const menuRids = menuRestaurants().map((r) => r.id);
  if (!menuRids.includes(state.menuRid)) state.menuRid = menuRids[0] || '';
}

let polling = false;
async function pollOrders(): Promise<void> {
  if (polling) return;
  polling = true;
  try {
    const data = await getJson('/api/dashboard/orders?limit=40');
    const recs = (data?.records || {}) as Record<string, any>;
    const keys: string[] = Array.isArray(data?.orderKeys) ? data.orderKeys : Object.keys(recs);
    const list: Order[] = [];
    for (const k of keys) {
      const v = recs[k];
      if (v && typeof v === 'object') list.push({ ...v, id: v.id || k.slice(7) });
    }
    list.sort((a, b) => orderTs(b) - orderTs(a));
    state.orders = list;
    state.online = true;
    state.loaded = true;
    if (list.some((o) => !state.rests.has(o.rid))) {
      await loadBootstrap().catch(() => null);
    }
    handleArrivals();
  } catch {
    state.online = false;
  } finally {
    polling = false;
    render();
  }
}

// ---------------------------------------------------------------------------
// Orders logic
// ---------------------------------------------------------------------------

function statusOf(o: Order): string {
  const raw = String(o.st || o.status || 'new').toLowerCase();
  if (raw === 'pending' || raw === 'new') return 'new';
  if (['preparing', 'ready', 'delivering', 'completed'].includes(raw)) return raw;
  return 'cancelled';
}

const STATUS_TEXT: Record<string, string> = {
  new: 'جديد',
  preparing: 'قيد التجهيز',
  ready: 'جاهز',
  delivering: 'قيد التوصيل',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

function nextStatus(o: Order): { value: string; label: string } | null {
  const st = statusOf(o);
  if (st === 'new') return { value: 'preparing', label: 'قبول وتجهيز' };
  if (st === 'preparing') return { value: 'ready', label: 'جاهز' };
  if (st === 'ready') {
    return orderKind(o) === 'delivery'
      ? { value: 'delivering', label: 'خرج للتوصيل' }
      : { value: 'completed', label: 'تم التسليم' };
  }
  if (st === 'delivering') return { value: 'completed', label: 'تم التوصيل' };
  return null;
}

function restFor(o: Order): Restaurant {
  return state.rests.get(o.rid) || ({ id: o.rid, n: '' } as Restaurant);
}

const isStoreRest = (r: Restaurant) => ['store', 'market', 'shop', 'boutique'].includes(String(r.projectType || '').toLowerCase());

function handleArrivals() {
  let seen = readSeen();
  if (!seen) {
    // First run on this device: everything already there is old news.
    writeSeen(new Set(state.orders.map((o) => o.id)));
    return;
  }
  const fresh = state.orders
    .filter((o) => !seen!.has(o.id) && statusOf(o) === 'new' && Date.now() - orderTs(o) < 30 * 60_000)
    .sort((a, b) => orderTs(a) - orderTs(b));
  for (const o of state.orders) seen.add(o.id);
  writeSeen(seen);
  if (!fresh.length) return;
  beep();
  for (const o of fresh) {
    if (state.auto) {
      printKitchen(o);
      if (!state.askQueue.includes(o.id)) state.askQueue.push(o.id);
    }
  }
  if (!state.auto) toast(fresh.length === 1 ? `طلب جديد ${orderNumber(fresh[0])}` : `${fresh.length} طلبات جديدة`);
}

function printKitchen(o: Order) {
  const r = restFor(o);
  const ok = printPng(kitchenTicketPng(o, r, isStoreRest(r)));
  if (!ok) toast('تعذرت الطباعة — تأكد من الطابعة والورق');
}

function printReceipt(o: Order) {
  const r = restFor(o);
  const ok = printPng(receiptTicketPng(o, r, isStoreRest(r)));
  if (!ok) toast('تعذرت الطباعة — تأكد من الطابعة والورق');
}

async function setStatus(o: Order, value: string) {
  if (state.busy.has(o.id)) return;
  state.busy.add(o.id);
  render();
  try {
    const next = { ...o, st: value, status: value === 'new' ? 'pending' : value };
    await putRecord(`orders/${o.id}`, next);
    state.orders = state.orders.map((x) => (x.id === o.id ? next : x));
  } catch (err) {
    toast(err instanceof Error ? err.message : 'تعذر الحفظ');
  } finally {
    state.busy.delete(o.id);
    render();
  }
}

// ---------------------------------------------------------------------------
// Menu logic
// ---------------------------------------------------------------------------

function menuRestaurants(): Restaurant[] {
  const withCats = new Set(state.cats.map((c) => c.rid));
  return Array.from(state.rests.values()).filter((r) => withCats.has(r.id));
}

function isOff(e: { manualPause?: any; published?: boolean; available?: boolean }): boolean {
  const mp = e.manualPause;
  if (mp && mp.paused) {
    const until = typeof mp.until === 'number' ? mp.until : null;
    if (until === null || Date.now() < until) return true;
    return false;
  }
  return e.published === false || e.available === false;
}

async function toggleEntity(kind: 'cat' | 'item', id: string) {
  const list = kind === 'cat' ? state.cats : state.items;
  const rec = list.find((x) => x.id === id) as any;
  if (!rec || state.busy.has(id)) return;
  const turnOn = isOff(rec);
  const next: any = { ...rec, published: true };
  if (kind === 'item') next.available = true;
  if (turnOn) delete next.manualPause;
  else next.manualPause = { paused: true, behavior: 'badge', preset: 'permanent', until: null, createdAt: Date.now() };
  state.busy.add(id);
  render();
  try {
    await putRecord(`${kind === 'cat' ? 'cats' : 'items'}/${id}`, next);
    Object.keys(rec).forEach((k) => delete rec[k]);
    Object.assign(rec, next);
    toast(turnOn ? 'صار متوفر' : 'صار غير متوفر');
  } catch (err) {
    toast(err instanceof Error ? err.message : 'تعذر الحفظ');
  } finally {
    state.busy.delete(id);
    render();
  }
}

// ---------------------------------------------------------------------------
// Sound + toast
// ---------------------------------------------------------------------------

let audio: AudioContext | null = null;
function beep() {
  try {
    audio = audio || new (window.AudioContext || (window as any).webkitAudioContext)();
    const ctx = audio!;
    [0, 0.28, 0.56].forEach((t) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.value = 1046;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.22);
      osc.connect(g).connect(ctx.destination);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.24);
    });
  } catch {
    // ignore
  }
}

let toastTimer = 0;
function toast(msg: string) {
  const el = document.getElementById('pos-toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'pos-toast is-on';
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.className = 'pos-toast'), 2600);
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function ago(o: Order): string {
  const mins = Math.max(0, Math.round((Date.now() - orderTs(o)) / 60_000));
  if (mins < 1) return 'هسه';
  if (mins < 60) return `قبل ${mins} د`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `قبل ${h} س` : orderClock(o);
}

function orderCard(o: Order): string {
  const st = statusOf(o);
  const r = restFor(o);
  const cur = r.currency || 'د.ع';
  const nx = nextStatus(o);
  const open = state.expanded === o.id;
  const busy = state.busy.has(o.id);
  const kind = orderKind(o);
  const area = customerArea(o);
  const items = (o.items || []) as any[];
  const multiBranch = state.rests.size > 1;
  const summary = items
    .slice(0, 4)
    .map((it) => `${esc(it.q)}× ${esc(it.n)}`)
    .join('، ');
  const details = open
    ? `<div class="pos-details">
        ${customerName(o) ? `<div><b>الاسم:</b> ${esc(customerName(o))}</div>` : ''}
        ${customerPhone(o) ? `<div><b>الهاتف:</b> <a href="tel:${esc(customerPhone(o))}" dir="ltr">${esc(customerPhone(o))}</a></div>` : ''}
        ${area ? `<div><b>المنطقة:</b> ${esc(area)}</div>` : ''}
        ${customerAddress(o) ? `<div><b>العنوان:</b> ${esc(customerAddress(o))}</div>` : ''}
        ${locationCodes(o).length ? `<div><b>الموقع:</b> ${locationCodes(o).map((c) => `<a href="${esc(c.url)}">${esc(c.label)}</a>`).join(' · ')}</div>` : ''}
        ${orderNotes(o) ? `<div class="pos-note">ملاحظة: ${esc(orderNotes(o))}</div>` : ''}
        <ul class="pos-items">${items
          .map((it) => `<li><span>${esc(it.q)}× ${esc(it.n)}</span><span>${num(Number(it.pr || it.p || 0) * Number(it.q || 1))}</span></li>`)
          .join('')}</ul>
        ${st !== 'completed' && st !== 'cancelled' ? `<button class="pos-btn is-danger" data-act="cancel" data-id="${esc(o.id)}">إلغاء الطلب</button>` : ''}
      </div>`
    : '';
  return `<article class="pos-card st-${st}" data-id="${esc(o.id)}">
    <div class="pos-card-top" data-act="expand" data-id="${esc(o.id)}">
      <span class="pos-num">${esc(orderNumber(o))}</span>
      <span class="pos-type is-${kind}">${esc(orderTypeLabel(o, isStoreRest(r)))}</span>
      <span class="pos-status st-${st}">${STATUS_TEXT[st]}</span>
      <span class="pos-time">${ago(o)}</span>
    </div>
    <div class="pos-card-body" data-act="expand" data-id="${esc(o.id)}">
      ${multiBranch && r.n ? `<div class="pos-branch">${esc(r.branchName || r.n)}</div>` : ''}
      <div class="pos-line"><b>${esc(customerName(o) || 'زبون')}</b>${kind === 'delivery' && area ? ` — ${esc(area)}` : ''}</div>
      <div class="pos-sum">${summary}${items.length > 4 ? ' …' : ''}</div>
      <div class="pos-total">${num(o.tot || o.total || 0)} ${esc(cur)}</div>
    </div>
    ${details}
    <div class="pos-actions">
      ${nx ? `<button class="pos-btn is-main" data-act="next" data-id="${esc(o.id)}" ${busy ? 'disabled' : ''}>${busy ? '...' : nx.label}</button>` : ''}
      <button class="pos-btn" data-act="kitchen" data-id="${esc(o.id)}">وصل المطبخ</button>
      <button class="pos-btn" data-act="receipt" data-id="${esc(o.id)}">${kind === 'delivery' ? 'وصل الدليفري' : 'وصل الزبون'}</button>
    </div>
  </article>`;
}

function ordersView(): string {
  const active = state.orders.filter((o) => !['completed', 'cancelled'].includes(statusOf(o)));
  const done = state.orders.filter((o) => ['completed', 'cancelled'].includes(statusOf(o)));
  const list = state.filter === 'active' ? active : done;
  const pstat = bridge() ? printerStatus() : '';
  return `
    <div class="pos-auto ${state.auto ? 'is-on' : ''}">
      <div class="pos-auto-text">
        <b>طباعة تلقائية</b>
        <small>${state.auto ? 'كل طلب جديد ينطبع وصل المطبخ، وبعده يسألك عن وصل الدليفري' : 'متوقفة — اطبع من الأزرار'}${pstat && pstat !== 'ok' ? ` • الطابعة: ${esc(pstat)}` : ''}</small>
      </div>
      <button class="pos-switch" role="switch" aria-checked="${state.auto}" data-act="auto"><span></span></button>
    </div>
    <div class="pos-filters">
      <button class="pos-chip ${state.filter === 'active' ? 'is-on' : ''}" data-act="filter" data-id="active">الطلبات الحالية (${active.length})</button>
      <button class="pos-chip ${state.filter === 'done' ? 'is-on' : ''}" data-act="filter" data-id="done">المنتهية (${done.length})</button>
    </div>
    ${
      !state.loaded
        ? '<p class="pos-empty">جاري التحميل…</p>'
        : list.length
        ? list.map(orderCard).join('')
        : `<p class="pos-empty">${state.filter === 'active' ? 'ماكو طلبات حالياً — أول ما يوصل طلب يطلع هنا وينطبع' : 'ماكو طلبات منتهية'}</p>`
    }`;
}

function menuView(): string {
  const rests = menuRestaurants();
  if (!rests.length) return '<p class="pos-empty">جاري تحميل المنيو…</p>';
  const cats = state.cats
    .filter((c) => c.rid === state.menuRid)
    .sort((a, b) => (Number(a.o) || 0) - (Number(b.o) || 0));
  const picker =
    rests.length > 1
      ? `<div class="pos-filters">${rests
          .map(
            (r) =>
              `<button class="pos-chip ${r.id === state.menuRid ? 'is-on' : ''}" data-act="menurid" data-id="${esc(r.id)}">${esc(r.branchName || r.n)}</button>`
          )
          .join('')}</div>`
      : '';
  const rows = cats
    .map((c) => {
      const off = isOff(c);
      const open = state.openCat === c.id;
      const its = open
        ? state.items
            .filter((i) => i.cat === c.id && i.rid === c.rid)
            .sort((a, b) => (Number(a.o) || 0) - (Number(b.o) || 0))
            .map((i) => {
              const ioff = isOff(i);
              return `<div class="pos-mrow is-item ${ioff ? 'is-off' : ''}">
                <span class="pos-mname">${esc(i.n)}<small>${ioff ? 'غير متوفر' : 'متوفر'}</small></span>
                <button class="pos-switch" role="switch" aria-checked="${!ioff}" data-act="item" data-id="${esc(i.id)}" ${state.busy.has(i.id) ? 'disabled' : ''}><span></span></button>
              </div>`;
            })
            .join('') || '<p class="pos-empty">ماكو عناصر بهذا القسم</p>'
        : '';
      return `<div class="pos-mcat ${off ? 'is-off' : ''}">
        <div class="pos-mrow">
          <button class="pos-mname is-btn" data-act="opencat" data-id="${esc(c.id)}">${open ? '▾' : '◂'} ${esc(c.n)}<small>${off ? 'القسم غير متوفر' : 'القسم متوفر'}</small></button>
          <button class="pos-switch" role="switch" aria-checked="${!off}" data-act="cat" data-id="${esc(c.id)}" ${state.busy.has(c.id) ? 'disabled' : ''}><span></span></button>
        </div>
        ${its}
      </div>`;
    })
    .join('');
  return `${picker}<p class="pos-hint">اضغط على اسم القسم حتى تشوف عناصره. المفتاح يطفي أو يشغّل «متوفر».</p>${rows || '<p class="pos-empty">ماكو أقسام</p>'}`;
}

function askView(): string {
  const id = state.askQueue[0];
  const o = id ? state.orders.find((x) => x.id === id) : null;
  if (!o) return '';
  const kind = orderKind(o);
  return `<div class="pos-modal"><div class="pos-modal-box">
    <div class="pos-modal-num">${esc(orderNumber(o))}</div>
    <p>انطبع وصل المطبخ.<br>تريد تطبع ${kind === 'delivery' ? '<b>وصل الدليفري</b>' : '<b>وصل الزبون</b>'}؟</p>
    <div class="pos-modal-actions">
      <button class="pos-btn is-main" data-act="ask-yes">اطبع</button>
      <button class="pos-btn" data-act="ask-no">لا</button>
    </div>
    ${state.askQueue.length > 1 ? `<small>${state.askQueue.length - 1} طلبات بعد تنتظر</small>` : ''}
  </div></div>`;
}

function render() {
  const root = document.getElementById('pos-root');
  if (!root) return;
  if (state.loggedOut) {
    root.innerHTML = `<div class="pos-login">
      <img src="/pwa-192x192.png" alt="" width="72" height="72">
      <h1>سجّل دخول حساب المطعم</h1>
      <p>بعد تسجيل الدخول ترجع هنا تلقائياً.</p>
      <a class="pos-btn is-main" href="/login">تسجيل الدخول</a>
    </div>`;
    state.lastSig = '';
    return;
  }
  const main = state.tab === 'orders' ? ordersView() : menuView();
  const name = (() => {
    const first = Array.from(state.rests.values()).find((r) => !r.parentRid) || Array.from(state.rests.values())[0];
    return first?.n || 'منيو بلس';
  })();
  const sig = `${state.tab}|${main}|${askView()}|${state.online}|${name}`;
  if (sig === state.lastSig) return;
  state.lastSig = sig;
  const scrollY = window.scrollY;
  root.innerHTML = `
    <header class="pos-head">
      <span class="pos-dot ${state.online ? 'is-on' : ''}" title="${state.online ? 'متصل' : 'غير متصل'}"></span>
      <h1>${esc(name)}</h1>
      <span class="pos-conn">${state.online ? 'متصل' : 'انقطع الاتصال…'}</span>
    </header>
    <main class="pos-main">${main}</main>
    <nav class="pos-tabs">
      <button class="${state.tab === 'orders' ? 'is-on' : ''}" data-act="tab" data-id="orders">الطلبات</button>
      <button class="${state.tab === 'menu' ? 'is-on' : ''}" data-act="tab" data-id="menu">المنيو</button>
    </nav>
    ${askView()}`;
  window.scrollTo(0, scrollY);
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

document.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id || '';
  const order = id ? state.orders.find((o) => o.id === id) : undefined;
  // Unlock audio on the first touch (needed for the new-order sound).
  if (!audio) {
    try {
      audio = new (window.AudioContext || (window as any).webkitAudioContext)();
    } catch {
      // ignore
    }
  }
  switch (act) {
    case 'tab':
      state.tab = id as Tab;
      if (state.tab === 'menu') void loadBootstrap().then(render).catch(() => null);
      window.scrollTo(0, 0);
      break;
    case 'filter':
      state.filter = id as Filter;
      break;
    case 'expand':
      state.expanded = state.expanded === id ? '' : id;
      break;
    case 'next': {
      const nx = order && nextStatus(order);
      if (order && nx) void setStatus(order, nx.value);
      break;
    }
    case 'cancel':
      if (order && window.confirm(`إلغاء الطلب ${orderNumber(order)}؟`)) void setStatus(order, 'cancelled');
      break;
    case 'kitchen':
      if (order) printKitchen(order);
      break;
    case 'receipt':
      if (order) printReceipt(order);
      break;
    case 'auto':
      state.auto = !state.auto;
      localStorage.setItem(LS_AUTO, state.auto ? 'on' : 'off');
      break;
    case 'ask-yes': {
      const o = state.orders.find((x) => x.id === state.askQueue[0]);
      state.askQueue.shift();
      if (o) printReceipt(o);
      break;
    }
    case 'ask-no':
      state.askQueue.shift();
      break;
    case 'menurid':
      state.menuRid = id;
      state.openCat = '';
      localStorage.setItem(LS_MENU_RID, id);
      break;
    case 'opencat':
      state.openCat = state.openCat === id ? '' : id;
      break;
    case 'cat':
      void toggleEntity('cat', id);
      break;
    case 'item':
      void toggleEntity('item', id);
      break;
    default:
      return;
  }
  render();
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function start() {
  const t = document.createElement('div');
  t.id = 'pos-toast';
  t.className = 'pos-toast';
  document.body.appendChild(t);
  render();
  await loadBootstrap().catch(() => null);
  await pollOrders();
  window.setInterval(() => void pollOrders(), 4000);
  // keep «قبل X د» fresh
  window.setInterval(() => {
    state.lastSig = '';
    render();
  }, 60_000);
  window.addEventListener('focus', () => void pollOrders());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void pollOrders();
  });
}

void start();
