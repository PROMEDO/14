/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * /pos-lite — very light screen for the SUNMI POS app (and any weak device). Plain TypeScript, no React.
 *
 *  Bottom bar (right → left): الإعدادات · الرئيسية · الطلبات · المنيو
 *  - الرئيسية: new orders waiting (the screen returns here after 5 idle minutes).
 *  - الطلبات: current + finished orders of the open branch.
 *  - المنيو: categories / items on-off with a pause popup (duration + hide or «غير متوفر»).
 *  - الإعدادات: branch, receiving orders, printing, sound, test print, update.
 *
 * Only the open branch: its orders, its alerts, its prints. New orders arrive through the
 * server's live channel (SSE) instantly; a slow database check every 20s is only a safety net.
 */

import './pos.css';
import type { Category, MenuItem, Order, Restaurant } from '../types';
import { computePauseUntil } from '../utils/availability';
import type { ManualPauseBehavior, ManualPauseDurationPreset } from '../types';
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
  waNumber,
} from './tickets';

// ---------------------------------------------------------------------------
// Android bridge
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
  const w = window.open('', '_blank', 'width=420,height=700');
  if (!w) return false;
  w.document.write(
    `<html><body style="margin:0"><img src="data:image/png;base64,${png}" style="width:58mm" onload="setTimeout(function(){print()},200)"></body></html>`
  );
  w.document.close();
  return true;
}

const printerStatus = () => {
  try {
    return String(bridge()?.getPrinterStatus?.() || '');
  } catch {
    return '';
  }
};

const appVersion = () => {
  try {
    return String(bridge()?.getAppVersion?.() || '');
  } catch {
    return '';
  }
};

// ---------------------------------------------------------------------------
// Device preferences
// ---------------------------------------------------------------------------

type Tab = 'settings' | 'home' | 'orders' | 'menu';
type ReceiptMode = 'ask' | 'always' | 'never';

const pref = {
  get(key: string, def: string) {
    try {
      return localStorage.getItem(`mp_pos_${key}`) ?? def;
    } catch {
      return def;
    }
  },
  set(key: string, val: string) {
    try {
      localStorage.setItem(`mp_pos_${key}`, val);
    } catch {
      // ignore
    }
  },
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  tab: 'home' as Tab,
  rid: pref.get('rid', ''),
  rests: new Map<string, Restaurant>(),
  cats: [] as Category[],
  items: [] as MenuItem[],
  orders: [] as Order[],
  ordersFilter: 'active' as 'active' | 'done',
  expanded: '',
  openCat: '',
  online: false,
  live: false,
  loaded: false,
  loggedOut: false,
  autoKitchen: pref.get('auto_kitchen', 'on') !== 'off',
  receiptMode: (pref.get('receipt_mode', 'ask') as ReceiptMode) || 'ask',
  sound: pref.get('sound', 'on') !== 'off',
  alerts: [] as string[],
  branchSheet: false,
  pause: null as null | { kind: 'cat' | 'item'; id: string; name: string; preset: ManualPauseDurationPreset; behavior: ManualPauseBehavior },
  busy: new Set<string>(),
  lastSig: '',
};

const seenKey = () => `seen_${state.rid}`;
function readSeen(): Set<string> | null {
  try {
    const raw = pref.get(seenKey(), '');
    if (!raw) return null;
    const v = JSON.parse(raw);
    return Array.isArray(v) ? new Set(v.map(String)) : null;
  } catch {
    return null;
  }
}
const writeSeen = (s: Set<string>) => pref.set(seenKey(), JSON.stringify(Array.from(s).slice(-400)));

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

/** Restaurants (branches), categories and items. */
async function loadCatalog(): Promise<void> {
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
  if (!state.rid || !rests.has(state.rid)) {
    const target = String(data?.targetRid || '');
    const main = branches()[0];
    setRid(rests.has(target) ? target : main?.id || '', false);
  }
}

let fetching = false;
let refetch = false;
async function fetchOrders(): Promise<void> {
  if (!state.rid) return;
  if (fetching) {
    refetch = true;
    return;
  }
  fetching = true;
  const rid = state.rid;
  try {
    const data = await getJson(`/api/dashboard/orders?exact=1&limit=40&rid=${encodeURIComponent(rid)}`);
    if (rid !== state.rid) return;
    const recs = (data?.records || {}) as Record<string, any>;
    const keys: string[] = Array.isArray(data?.orderKeys) ? data.orderKeys : Object.keys(recs);
    const list: Order[] = [];
    for (const k of keys) {
      const v = recs[k];
      if (v && typeof v === 'object' && (v.rid === rid || !v.rid)) list.push({ ...v, id: v.id || k.slice(7) });
    }
    list.sort((a, b) => orderTs(b) - orderTs(a));
    state.orders = list;
    state.online = true;
    state.loaded = true;
    handleArrivals();
  } catch {
    state.online = false;
  } finally {
    fetching = false;
    render();
    if (refetch) {
      refetch = false;
      void fetchOrders();
    }
  }
}

// Live channel: the server pushes «something changed for this branch» the moment an order lands.
let es: EventSource | null = null;
let esRetry = 0;
let soonTimer = 0;
const fetchSoon = () => {
  window.clearTimeout(soonTimer);
  soonTimer = window.setTimeout(() => void fetchOrders(), 150);
};

function connectLive() {
  if (es) {
    es.close();
    es = null;
  }
  if (!state.rid || typeof EventSource === 'undefined') return;
  const src = new EventSource(`/api/realtime/events?scope=dashboard&rid=${encodeURIComponent(state.rid)}`, {
    withCredentials: true,
  });
  es = src;
  src.addEventListener('ready', () => {
    state.live = true;
    esRetry = 0;
    fetchSoon();
  });
  src.addEventListener('update', (ev) => {
    try {
      const d = JSON.parse((ev as MessageEvent).data || '{}');
      if (Array.isArray(d.rids) && d.rids.length && !d.rids.includes(state.rid)) return;
    } catch {
      // ignore
    }
    fetchSoon();
  });
  src.addEventListener('reconnect', () => {
    src.close();
    if (es === src) es = null;
    window.setTimeout(connectLive, 300);
  });
  src.onerror = () => {
    state.live = false;
    src.close();
    if (es === src) es = null;
    esRetry = Math.min(esRetry + 1, 6);
    window.setTimeout(connectLive, 1000 * esRetry);
  };
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

function branches(): Restaurant[] {
  return Array.from(state.rests.values()).sort((a, b) => Number(Boolean(a.parentRid)) - Number(Boolean(b.parentRid)));
}

const currentRest = (): Restaurant => state.rests.get(state.rid) || ({ id: state.rid, n: '' } as Restaurant);

function branchLabel(r: Restaurant): string {
  return String(r.branchName || (r.parentRid ? r.n : 'الفرع الرئيسي') || '');
}

function brandName(): string {
  const r = currentRest();
  const parent = r.parentRid ? state.rests.get(r.parentRid) : null;
  return (parent?.n || r.n || 'منيو بلس') as string;
}

function setRid(rid: string, reconnect = true) {
  if (!rid) return;
  state.rid = rid;
  pref.set('rid', rid);
  state.orders = [];
  state.alerts = [];
  state.loaded = false;
  state.openCat = '';
  if (reconnect) {
    connectLive();
    void fetchOrders();
  }
}

const isStoreRest = (r: Restaurant) => ['store', 'market', 'shop', 'boutique'].includes(String(r.projectType || '').toLowerCase());

// ---------------------------------------------------------------------------
// Orders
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
    return orderKind(o) === 'delivery' ? { value: 'delivering', label: 'خرج للتوصيل' } : { value: 'completed', label: 'تم التسليم' };
  }
  if (st === 'delivering') return { value: 'completed', label: 'تم التوصيل' };
  return null;
}

function handleArrivals() {
  const seen = readSeen();
  if (!seen) {
    writeSeen(new Set(state.orders.map((o) => o.id)));
    return;
  }
  const fresh = state.orders
    .filter((o) => !seen.has(o.id) && statusOf(o) === 'new' && Date.now() - orderTs(o) < 30 * 60_000)
    .sort((a, b) => orderTs(a) - orderTs(b));
  for (const o of state.orders) seen.add(o.id);
  writeSeen(seen);
  if (!fresh.length) return;
  for (const o of fresh) {
    if (state.autoKitchen) printKitchen(o);
    if (state.autoKitchen && state.receiptMode === 'always') printReceipt(o);
    if (!state.alerts.includes(o.id)) state.alerts.push(o.id);
  }
  ringAlert();
  try {
    navigator.vibrate?.([300, 150, 300, 150, 300]);
  } catch {
    // ignore
  }
}

function printKitchen(o: Order) {
  const r = currentRest();
  if (!printPng(kitchenTicketPng(o, r, isStoreRest(r)))) toast('تعذرت الطباعة — تأكد من الطابعة والورق');
}

function printReceipt(o: Order) {
  const r = currentRest();
  if (!printPng(receiptTicketPng(o, r, isStoreRest(r)))) toast('تعذرت الطباعة — تأكد من الطابعة والورق');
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
// Menu availability
// ---------------------------------------------------------------------------

function activePause(e: any): { until: number | null; behavior: string } | null {
  const mp = e?.manualPause;
  if (mp && mp.paused) {
    const until = typeof mp.until === 'number' ? mp.until : null;
    if (until === null || Date.now() < until) return { until, behavior: mp.behavior === 'badge' ? 'badge' : 'hide' };
    return null;
  }
  if (e?.published === false || e?.available === false) return { until: null, behavior: 'hide' };
  return null;
}

function pauseLabel(p: { until: number | null; behavior: string }): string {
  const what = p.behavior === 'badge' ? 'غير متوفر' : 'مخفي';
  if (p.until === null) return `${what} — دائماً`;
  const d = new Date(p.until);
  const sameDay = d.toDateString() === new Date().toDateString();
  const t = d.toLocaleTimeString('ar-IQ-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).replace(/[\u200e\u200f\u061c]/g, '');
  return `${what} حتى ${sameDay ? t : `${d.getDate()}/${d.getMonth() + 1} ${t}`}`;
}

function menuRid(): string {
  const r = currentRest();
  if (state.cats.some((c) => c.rid === r.id)) return r.id;
  return r.parentRid && state.cats.some((c) => c.rid === r.parentRid) ? String(r.parentRid) : r.id;
}

async function saveEntity(kind: 'cat' | 'item', id: string, mutate: (rec: any) => any, okMsg: string) {
  const list: any[] = kind === 'cat' ? state.cats : state.items;
  const rec = list.find((x) => x.id === id);
  if (!rec || state.busy.has(id)) return;
  const next = mutate({ ...rec });
  state.busy.add(id);
  render();
  try {
    await putRecord(`${kind === 'cat' ? 'cats' : 'items'}/${id}`, next);
    Object.keys(rec).forEach((k) => delete rec[k]);
    Object.assign(rec, next);
    toast(okMsg);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'تعذر الحفظ');
  } finally {
    state.busy.delete(id);
    render();
  }
}

function resumeEntity(kind: 'cat' | 'item', id: string) {
  void saveEntity(
    kind,
    id,
    (r) => {
      delete r.manualPause;
      r.published = true;
      if (kind === 'item') r.available = true;
      return r;
    },
    'رجع متوفر بالمنيو'
  );
}

function confirmPause() {
  const p = state.pause;
  if (!p) return;
  state.pause = null;
  const until = computePauseUntil(p.preset);
  const permanentHide = p.behavior === 'hide' && until === null;
  void saveEntity(
    p.kind,
    p.id,
    (r) => {
      r.manualPause = { paused: true, behavior: p.behavior, preset: p.preset, until, createdAt: Date.now() };
      r.published = !permanentHide;
      if (p.kind === 'item') r.available = !permanentHide;
      return r;
    },
    p.behavior === 'hide' ? 'انخفى من المنيو' : 'صار «غير متوفر» بالمنيو'
  );
}

// ---------------------------------------------------------------------------
// Settings that live on the restaurant (affect the dashboard and the menu too)
// ---------------------------------------------------------------------------

async function setReceiving(on: boolean) {
  const rid = state.rid;
  if (state.busy.has('receiving')) return;
  state.busy.add('receiving');
  render();
  try {
    await loadCatalog(); // fresh copy before writing the whole record
    const rec = state.rests.get(rid);
    if (!rec) throw new Error('تعذر قراءة بيانات الفرع');
    const next = { ...rec, viewOnlyMode: !on };
    await putRecord(`restaurants/${rid}`, next);
    state.rests.set(rid, next);
    toast(on ? 'الطلبات مفتوحة' : 'الطلبات متوقفة — المنيو للعرض فقط');
  } catch (err) {
    toast(err instanceof Error ? err.message : 'تعذر الحفظ');
  } finally {
    state.busy.delete('receiving');
    render();
  }
}

const receivingOn = () => {
  const r = currentRest();
  if (r.viewOnlyMode) return false;
  const t = (r as any).enabledOrderTypes || {};
  return t.delivery !== false || t.pickup !== false || Boolean(t.table);
};

// ---------------------------------------------------------------------------
// Sound, toast, idle
// ---------------------------------------------------------------------------

let audio: AudioContext | null = null;
function tone() {
  if (!state.sound) return;
  try {
    audio = audio || new (window.AudioContext || (window as any).webkitAudioContext)();
    const ctx = audio!;
    [0, 0.25, 0.5, 0.9, 1.15, 1.4].forEach((t, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = i % 3 === 2 ? 1318 : 1046;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.2);
      osc.connect(g).connect(ctx.destination);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + 0.22);
    });
  } catch {
    // ignore
  }
}

let ringTimer = 0;
function ringAlert() {
  tone();
  window.clearInterval(ringTimer);
  let n = 0;
  // keep ringing (max ~1 min) until someone touches the alert
  ringTimer = window.setInterval(() => {
    if (!state.alerts.length || ++n > 12) window.clearInterval(ringTimer);
    else tone();
  }, 5000);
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

let idleTimer = 0;
function resetIdle() {
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    state.tab = 'home';
    state.branchSheet = false;
    state.pause = null;
    state.expanded = '';
    window.scrollTo(0, 0);
    render();
  }, 5 * 60_000);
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

const cur = () => currentRest().currency || 'د.ع';

function orderCard(o: Order, big = false): string {
  const st = statusOf(o);
  const nx = nextStatus(o);
  const open = big || state.expanded === o.id;
  const busy = state.busy.has(o.id);
  const kind = orderKind(o);
  const area = customerArea(o);
  const items = (o.items || []) as any[];
  const phone = customerPhone(o);
  const details = open
    ? `<div class="pos-details">
        <ul class="pos-items">${items
          .map(
            (it) =>
              `<li><span>${esc(it.q)}× ${esc(it.n)}${it.notes ? `<em>ملاحظة: ${esc(it.notes)}</em>` : ''}</span><span>${num(
                Number(it.pr || it.p || 0) * Number(it.q || 1)
              )}</span></li>`
          )
          .join('')}</ul>
        ${orderNotes(o) ? `<div class="pos-note">ملاحظة: ${esc(orderNotes(o))}</div>` : ''}
        ${phone ? `<div><b>الهاتف:</b> <a href="tel:${esc(phone)}" dir="ltr">${esc(phone)}</a> · <a href="https://wa.me/${esc(waNumber(phone))}">واتساب</a></div>` : ''}
        ${area ? `<div><b>المنطقة:</b> ${esc(area)}</div>` : ''}
        ${customerAddress(o) ? `<div><b>العنوان:</b> ${esc(customerAddress(o))}</div>` : ''}
        ${locationCodes(o).length ? `<div><b>الموقع:</b> ${locationCodes(o).map((c) => `<a href="${esc(c.url)}">${esc(c.label)}</a>`).join(' · ')}</div>` : ''}
        ${!big && st !== 'completed' && st !== 'cancelled' ? `<button class="pos-btn is-danger" data-act="cancel" data-id="${esc(o.id)}">إلغاء الطلب</button>` : ''}
      </div>`
    : '';
  return `<article class="pos-card st-${st}${big ? ' is-big' : ''}">
    <div class="pos-card-top" data-act="expand" data-id="${esc(o.id)}">
      <span class="pos-num">${esc(orderNumber(o))}</span>
      <span class="pos-type is-${kind}">${esc(orderTypeLabel(o, isStoreRest(currentRest())))}</span>
      <span class="pos-status st-${st}">${STATUS_TEXT[st]}</span>
      <span class="pos-time">${ago(o)}</span>
    </div>
    <div class="pos-card-body" data-act="expand" data-id="${esc(o.id)}">
      <div class="pos-line"><b>${esc(customerName(o) || 'زبون')}</b>${kind === 'delivery' && area ? ` — ${esc(area)}` : ''}</div>
      ${open ? '' : `<div class="pos-sum">${items.slice(0, 4).map((it) => `${esc(it.q)}× ${esc(it.n)}`).join('، ')}${items.length > 4 ? ' …' : ''}</div>`}
      <div class="pos-total">${num(o.tot || o.total || 0)} ${esc(cur())}</div>
    </div>
    ${details}
    <div class="pos-actions">
      ${nx ? `<button class="pos-btn is-main" data-act="next" data-id="${esc(o.id)}" ${busy ? 'disabled' : ''}>${busy ? '...' : nx.label}</button>` : ''}
      <button class="pos-btn" data-act="kitchen" data-id="${esc(o.id)}">وصل المطبخ</button>
      <button class="pos-btn" data-act="receipt" data-id="${esc(o.id)}">${kind === 'delivery' ? 'وصل الدليفري' : 'وصل الزبون'}</button>
    </div>
  </article>`;
}

function homeView(): string {
  const waiting = state.orders.filter((o) => statusOf(o) === 'new');
  const today = new Date().toDateString();
  const todays = state.orders.filter((o) => new Date(orderTs(o)).toDateString() === today && statusOf(o) !== 'cancelled');
  const pstat = bridge() ? printerStatus() : '';
  const recv = receivingOn();
  return `
    <div class="pos-stats">
      <div class="pos-stat ${recv ? 'is-ok' : 'is-bad'}"><b>${recv ? 'مفتوح' : 'متوقف'}</b><small>استقبال الطلبات</small></div>
      <div class="pos-stat"><b>${todays.length}</b><small>طلبات اليوم</small></div>
      <div class="pos-stat ${pstat && pstat !== 'ok' ? 'is-bad' : 'is-ok'}"><b>${!bridge() ? '—' : pstat === 'ok' ? 'جاهزة' : esc(pstat || '...')}</b><small>الطابعة</small></div>
    </div>
    <h2 class="pos-h2">طلبات جديدة ${waiting.length ? `<span class="pos-badge">${waiting.length}</span>` : ''}</h2>
    ${
      !state.loaded
        ? '<p class="pos-empty">جاري التحميل…</p>'
        : waiting.length
        ? waiting.map((o) => orderCard(o, true)).join('')
        : `<div class="pos-wait"><div class="pos-wait-dot ${state.live ? 'is-live' : ''}"></div><p>بانتظار الطلبات…</p><small>${
            state.live ? 'متصل مباشر — أي طلب يوصل خلال ثانية' : 'جاري الاتصال…'
          }</small></div>`
    }`;
}

function ordersView(): string {
  const active = state.orders.filter((o) => !['completed', 'cancelled'].includes(statusOf(o)));
  const done = state.orders.filter((o) => ['completed', 'cancelled'].includes(statusOf(o)));
  const list = state.ordersFilter === 'active' ? active : done;
  return `
    <div class="pos-filters">
      <button class="pos-chip ${state.ordersFilter === 'active' ? 'is-on' : ''}" data-act="filter" data-id="active">الحالية (${active.length})</button>
      <button class="pos-chip ${state.ordersFilter === 'done' ? 'is-on' : ''}" data-act="filter" data-id="done">السجل (${done.length})</button>
    </div>
    ${
      !state.loaded
        ? '<p class="pos-empty">جاري التحميل…</p>'
        : list.length
        ? list.map((o) => orderCard(o)).join('')
        : `<p class="pos-empty">${state.ordersFilter === 'active' ? 'ماكو طلبات حالية' : 'ماكو طلبات منتهية'}</p>`
    }`;
}

function switchRow(label: string, sub: string, on: boolean, act: string, id: string, disabled = false, extraClass = ''): string {
  return `<div class="pos-mrow ${extraClass}">
    <span class="pos-mname">${label}<small>${sub}</small></span>
    <button class="pos-switch" role="switch" aria-checked="${on}" data-act="${act}" data-id="${esc(id)}" ${disabled ? 'disabled' : ''}><span></span></button>
  </div>`;
}

function menuView(): string {
  if (!state.cats.length) return '<p class="pos-empty">جاري تحميل المنيو…</p>';
  const rid = menuRid();
  const cats = state.cats.filter((c) => c.rid === rid).sort((a, b) => (Number(a.o) || 0) - (Number(b.o) || 0));
  const shared = rid !== state.rid ? '<p class="pos-hint">هذا الفرع يستخدم منيو الفرع الرئيسي — التغيير يشمل كل الفروع.</p>' : '';
  const rows = cats
    .map((c) => {
      const p = activePause(c);
      const open = state.openCat === c.id;
      const its = open
        ? state.items
            .filter((i) => i.cat === c.id && i.rid === c.rid)
            .sort((a, b) => (Number(a.o) || 0) - (Number(b.o) || 0))
            .map((i) => {
              const ip = activePause(i);
              return switchRow(esc(i.n), ip ? esc(pauseLabel(ip)) : 'متوفر', !ip, 'item', i.id, state.busy.has(i.id), `is-item ${ip ? 'is-off' : ''}`);
            })
            .join('') || '<p class="pos-empty">ماكو عناصر بهذا القسم</p>'
        : '';
      return `<div class="pos-mcat ${p ? 'is-off' : ''}">
        <div class="pos-mrow">
          <button class="pos-mname is-btn" data-act="opencat" data-id="${esc(c.id)}">${open ? '▾' : '◂'} ${esc(c.n)}<small>${p ? esc(pauseLabel(p)) : 'القسم متوفر'}</small></button>
          <button class="pos-switch" role="switch" aria-checked="${!p}" data-act="cat" data-id="${esc(c.id)}" ${state.busy.has(c.id) ? 'disabled' : ''}><span></span></button>
        </div>
        ${its}
      </div>`;
    })
    .join('');
  return `${shared}<p class="pos-hint">اضغط اسم القسم حتى تشوف عناصره. المفتاح يطفي أو يشغّل.</p>${rows || '<p class="pos-empty">ماكو أقسام</p>'}`;
}

function settingsView(): string {
  const multi = state.rests.size > 1;
  const recv = receivingOn();
  const ver = appVersion();
  const mode = (m: ReceiptMode, label: string) =>
    `<button class="pos-chip ${state.receiptMode === m ? 'is-on' : ''}" data-act="rmode" data-id="${m}">${label}</button>`;
  return `
    ${
      multi
        ? `<div class="pos-set"><div class="pos-set-title">الفرع</div><div class="pos-filters is-wrap">${branches()
            .map((r) => `<button class="pos-chip ${r.id === state.rid ? 'is-on' : ''}" data-act="branch" data-id="${esc(r.id)}">${esc(branchLabel(r))}</button>`)
            .join('')}</div><small class="pos-set-note">الجهاز يعرض ويطبع طلبات الفرع المختار فقط.</small></div>`
        : ''
    }
    <div class="pos-set">
      <div class="pos-set-title">الطلبات</div>
      ${switchRow('استقبال الطلبات', recv ? 'مفتوح — الزبائن يگدرون يطلبون' : 'متوقف — المنيو للعرض فقط (يتغير بالموقع ولوحة التحكم)', recv, 'receiving', '', state.busy.has('receiving'))}
    </div>
    <div class="pos-set">
      <div class="pos-set-title">الطباعة</div>
      ${switchRow('طباعة وصل المطبخ تلقائياً', 'أول ما يوصل طلب جديد', state.autoKitchen, 'autok', '')}
      <div class="pos-mrow is-col"><span class="pos-mname">وصل الدليفري / الزبون<small>بعد وصل المطبخ</small></span>
        <div class="pos-filters">${mode('ask', 'اسألني')}${mode('always', 'دائماً')}${mode('never', 'لا')}</div></div>
      <div class="pos-mrow"><span class="pos-mname">طباعة تجريبية<small>${bridge() ? `الطابعة: ${esc(printerStatus() === 'ok' ? 'جاهزة' : printerStatus() || '...')}` : 'بالمتصفح تفتح نافذة طباعة'}</small></span>
        <button class="pos-btn is-sm" data-act="testprint">اطبع تجربة</button></div>
    </div>
    <div class="pos-set">
      <div class="pos-set-title">التنبيه</div>
      ${switchRow('صوت الطلب الجديد', 'يرن لحد ما تضغط على الطلب', state.sound, 'sound', '')}
    </div>
    <div class="pos-set">
      <div class="pos-set-title">البرنامج</div>
      <div class="pos-mrow"><span class="pos-mname">تحديث البرنامج<small>${ver ? `النسخة الحالية ${esc(ver)}` : 'أحدث نسخة من الموقع'}</small></span>
        <a class="pos-btn is-sm" href="/pos/menuplus-pos.apk?v=${Date.now()}">تنزيل</a></div>
      <div class="pos-mrow"><span class="pos-mname">تسجيل الخروج<small>من هذا الجهاز</small></span>
        <button class="pos-btn is-sm is-danger-o" data-act="logout">خروج</button></div>
    </div>`;
}

function alertView(): string {
  const id = state.alerts[0];
  const o = id ? state.orders.find((x) => x.id === id) : null;
  if (!o) return '';
  const kind = orderKind(o);
  const askReceipt = state.receiptMode === 'ask';
  return `<div class="pos-modal is-alert"><div class="pos-modal-box">
    <div class="pos-alert-tag">طلب جديد</div>
    <div class="pos-modal-num">${esc(orderNumber(o))}</div>
    <div class="pos-alert-type">${esc(orderTypeLabel(o, isStoreRest(currentRest())))}</div>
    <p><b>${esc(customerName(o) || 'زبون')}</b>${customerArea(o) ? ` — ${esc(customerArea(o))}` : ''}<br>${(o.items || []).length} أصناف · <b>${num(o.tot || o.total || 0)} ${esc(cur())}</b></p>
    ${state.autoKitchen ? '<small class="pos-alert-ok">✓ انطبع وصل المطبخ</small>' : ''}
    <div class="pos-modal-actions">
      ${
        askReceipt || !state.autoKitchen
          ? `<button class="pos-btn is-main" data-act="alert-print">اطبع ${kind === 'delivery' ? 'وصل الدليفري' : 'وصل الزبون'}</button>`
          : ''
      }
      ${!state.autoKitchen ? '<button class="pos-btn" data-act="alert-kitchen">وصل المطبخ</button>' : ''}
      <button class="pos-btn" data-act="alert-close">تمام</button>
    </div>
    ${state.alerts.length > 1 ? `<small>${state.alerts.length - 1} طلبات بعد تنتظر</small>` : ''}
  </div></div>`;
}

function pauseView(): string {
  const p = state.pause;
  if (!p) return '';
  const pre = (v: ManualPauseDurationPreset, l: string) =>
    `<button class="pos-chip ${p.preset === v ? 'is-on' : ''}" data-act="ppreset" data-id="${v}">${l}</button>`;
  const beh = (v: ManualPauseBehavior, l: string) =>
    `<button class="pos-chip ${p.behavior === v ? 'is-on' : ''}" data-act="pbeh" data-id="${v}">${l}</button>`;
  return `<div class="pos-modal"><div class="pos-modal-box is-left">
    <h3>إيقاف «${esc(p.name)}»</h3>
    <div class="pos-set-title">المدة</div>
    <div class="pos-filters is-wrap">${pre('1h', 'ساعة')}${pre('2h', 'ساعتين')}${pre('end_of_day', 'لنهاية اليوم')}${pre('end_of_week', 'أسبوع')}${pre('permanent', 'دائماً')}</div>
    <div class="pos-set-title">بالمنيو</div>
    <div class="pos-filters">${beh('badge', 'يبين «غير متوفر»')}${beh('hide', 'يختفي')}</div>
    <div class="pos-modal-actions">
      <button class="pos-btn is-main" data-act="pconfirm">إيقاف</button>
      <button class="pos-btn" data-act="pcancel">رجوع</button>
    </div>
  </div></div>`;
}

function branchSheetView(): string {
  if (!state.branchSheet) return '';
  return `<div class="pos-modal" data-act="sheet-close"><div class="pos-modal-box is-left">
    <h3>اختر الفرع</h3>
    ${branches()
      .map((r) => `<button class="pos-sheet-row ${r.id === state.rid ? 'is-on' : ''}" data-act="branch" data-id="${esc(r.id)}">${esc(branchLabel(r))}${r.id === state.rid ? ' ✓' : ''}</button>`)
      .join('')}
  </div></div>`;
}

function render() {
  const root = document.getElementById('pos-root');
  if (!root) return;
  if (state.loggedOut) {
    if (state.lastSig === 'login') return;
    state.lastSig = 'login';
    root.innerHTML = `<div class="pos-login">
      <img src="/pwa-192x192.png" alt="" width="72" height="72">
      <h1>سجّل دخول حساب المطعم</h1>
      <p>بعد تسجيل الدخول ترجع هنا تلقائياً.</p>
      <a class="pos-btn is-main" href="/login">تسجيل الدخول</a>
    </div>`;
    return;
  }
  const views: Record<Tab, () => string> = { home: homeView, orders: ordersView, menu: menuView, settings: settingsView };
  const main = views[state.tab]();
  const multi = state.rests.size > 1;
  const head = `<header class="pos-head">
      <span class="pos-dot ${state.online ? (state.live ? 'is-on' : 'is-warn') : ''}"></span>
      <h1>${esc(brandName())}</h1>
      ${multi ? `<button class="pos-branch-chip" data-act="sheet">${esc(branchLabel(currentRest()))} ▾</button>` : ''}
    </header>`;
  const tabs: Array<[Tab, string]> = [
    ['settings', 'الإعدادات'],
    ['home', 'الرئيسية'],
    ['orders', 'الطلبات'],
    ['menu', 'المنيو'],
  ];
  const waiting = state.orders.filter((o) => statusOf(o) === 'new').length;
  const nav = `<nav class="pos-tabs">${tabs
    .map(
      ([t, l]) =>
        `<button class="${state.tab === t ? 'is-on' : ''}" data-act="tab" data-id="${t}">${l}${t === 'home' && waiting ? `<i>${waiting}</i>` : ''}</button>`
    )
    .join('')}</nav>`;
  const overlay = pauseView() || branchSheetView() || alertView();
  const sig = `${head}${main}${nav}${overlay}`;
  if (sig === state.lastSig) return;
  state.lastSig = sig;
  const scrollY = window.scrollY;
  root.innerHTML = `${head}<main class="pos-main">${main}</main>${nav}${overlay}`;
  window.scrollTo(0, scrollY);
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

document.addEventListener(
  'pointerdown',
  () => {
    resetIdle();
    if (!audio) {
      try {
        audio = new (window.AudioContext || (window as any).webkitAudioContext)();
      } catch {
        // ignore
      }
    }
  },
  { passive: true }
);

document.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id || '';
  const order = id ? state.orders.find((o) => o.id === id) : undefined;
  if (act === 'sheet-close' && ev.target !== el) return; // clicks inside the sheet box
  switch (act) {
    case 'tab':
      state.tab = id as Tab;
      if (state.tab === 'menu' || state.tab === 'settings') void loadCatalog().then(render).catch(() => null);
      window.scrollTo(0, 0);
      break;
    case 'filter':
      state.ordersFilter = id as 'active' | 'done';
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
    case 'alert-print': {
      const o = state.orders.find((x) => x.id === state.alerts[0]);
      if (o) printReceipt(o);
      state.alerts.shift();
      break;
    }
    case 'alert-kitchen': {
      const o = state.orders.find((x) => x.id === state.alerts[0]);
      if (o) printKitchen(o);
      break;
    }
    case 'alert-close':
      state.alerts.shift();
      break;
    case 'sheet':
      state.branchSheet = true;
      break;
    case 'sheet-close':
      state.branchSheet = false;
      break;
    case 'branch':
      state.branchSheet = false;
      if (id !== state.rid) {
        setRid(id);
        toast(`صار الفرع: ${branchLabel(currentRest())}`);
      }
      break;
    case 'opencat':
      state.openCat = state.openCat === id ? '' : id;
      break;
    case 'cat':
    case 'item': {
      const kind = act === 'cat' ? 'cat' : 'item';
      const rec: any = (kind === 'cat' ? state.cats : state.items).find((x) => x.id === id);
      if (!rec) break;
      if (activePause(rec)) resumeEntity(kind, id);
      else state.pause = { kind, id, name: rec.n, preset: '1h', behavior: 'badge' };
      break;
    }
    case 'ppreset':
      if (state.pause) state.pause.preset = id as ManualPauseDurationPreset;
      break;
    case 'pbeh':
      if (state.pause) state.pause.behavior = id as ManualPauseBehavior;
      break;
    case 'pconfirm':
      confirmPause();
      break;
    case 'pcancel':
      state.pause = null;
      break;
    case 'receiving':
      void setReceiving(!receivingOn());
      break;
    case 'autok':
      state.autoKitchen = !state.autoKitchen;
      pref.set('auto_kitchen', state.autoKitchen ? 'on' : 'off');
      break;
    case 'rmode':
      state.receiptMode = id as ReceiptMode;
      pref.set('receipt_mode', id);
      break;
    case 'sound':
      state.sound = !state.sound;
      pref.set('sound', state.sound ? 'on' : 'off');
      if (state.sound) tone();
      break;
    case 'testprint': {
      const r = currentRest();
      const sample = {
        id: 'test',
        rid: r.id,
        orderSeq: 0,
        st: 'new',
        at: Date.now(),
        type: 'delivery',
        tot: 12000,
        cu: { n: 'تجربة', ph: '07700000000', city: 'بغداد', area: 'المنصور', deliveryFee: 2000 },
        items: [{ n: 'صنف تجريبي', q: 2, pr: 5000, notes: 'ملاحظة تجريبية' }],
      } as unknown as Order;
      printKitchen(sample);
      break;
    }
    case 'logout':
      if (window.confirm('تسجيل الخروج من هذا الجهاز؟')) {
        void fetch('/api/auth/logout', { method: 'POST', credentials: 'include', headers: { 'x-csrf-token': csrf() } }).finally(() => {
          location.href = '/login';
        });
      }
      return;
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
  resetIdle();
  render();
  await loadCatalog().catch(() => null);
  render();
  connectLive();
  await fetchOrders();
  // Safety net only (the live channel does the real work): a light DB check every 20s.
  window.setInterval(() => {
    if (document.visibilityState === 'visible') void fetchOrders();
  }, 20_000);
  // «قبل X د» + printer status refresh
  window.setInterval(() => {
    state.lastSig = '';
    render();
  }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (!es) connectLive();
      void fetchOrders();
    }
  });
}

void start();
