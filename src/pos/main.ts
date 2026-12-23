/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * /pos-lite — very light screen for the SUNMI POS app (and any weak device). Plain TypeScript, no React.
 *
 *  Bottom bar (right → left): الإعدادات · الرئيسية · الطلبات · المنيو
 *
 * How new orders arrive (same path the dashboard uses on Hostinger, where long-lived SSE is cut by the proxy):
 *  - every 2s: /api/realtime/version (memory only, no database) → when it changes, fetch the orders;
 *  - every 10s: fetch the orders anyway (one indexed query, 30 rows, this branch only) as a safety net.
 *  Every request has a timeout, so one stuck request can never freeze the screen.
 */

import { installErrorReporter } from '../utils/errorReport';
installErrorReporter('pos');
import './pos.css';
import type { Category, ManualPauseBehavior, ManualPauseDurationPreset, MenuItem, Order, Restaurant } from '../types';
import { computePauseUntil } from '../utils/availability';
import { businessCutoffMinutes, businessDate } from '../utils/businessDay';
import { daysUntilSubscriptionEnd } from '../utils/subscription';
import {
  customerAddress,
  customerArea,
  customerName,
  customerPhone,
  kitchenTicketPng,
  dailyReportPng,
  subscriptionReminderPng,
  locationCodes,
  num,
  orderClock,
  orderDate,
  orderKind,
  orderNotes,
  orderNumber,
  orderTypeLabel,
  receiptTicketPng,
  waNumber,
} from './tickets';

// ---------------------------------------------------------------------------
// Android bridge
// ---------------------------------------------------------------------------

interface PosBridge {
  /** v1.0.4+: system notification (sound) when the app is in the background. */
  notifyOrder?(title: string, body: string): void;
  /** v1.0.5+: the app keeps watching this branch for orders even when closed. */
  setWatch?(origin: string, rid: string): void;
  /** v1.0.6+: JSON {notifications, battery, fullscreen, overlay} → true/false (missing key = not needed). */
  getPermissions?(): string;
  openPermission?(key: string): void;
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

const mem: Record<string, string> = {};
const pref = {
  get(key: string, def: string) {
    try {
      const v = localStorage.getItem(`mp_pos_${key}`);
      return v ?? mem[key] ?? def;
    } catch {
      return mem[key] ?? def;
    }
  },
  set(key: string, val: string) {
    mem[key] = val;
    try {
      localStorage.setItem(`mp_pos_${key}`, val);
    } catch {
      // memory copy above still works for this session
    }
  },
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface PauseDraft {
  kind: 'cat' | 'item';
  id: string;
  name: string;
  count: number;
  preset: ManualPauseDurationPreset;
  behavior: ManualPauseBehavior;
  step: 1 | 2;
}

const state = {
  tab: 'home' as Tab,
  rid: pref.get('rid', ''),
  rests: new Map<string, Restaurant>(),
  cats: [] as Category[],
  items: [] as MenuItem[],
  orders: [] as Order[], // newest page (home + top of the log)
  older: [] as Order[], // «تحميل المزيد» pages of the log
  olderDone: false,
  loadingOlder: false,
  logFilter: 'all' as 'all' | 'active' | 'done',
  expanded: '',
  menuCat: '', // open category page in المنيو
  online: false,
  lastOk: 0,
  lastError: '',
  version: 0,
  loaded: false,
  loggedOut: false,
  autoKitchen: pref.get('auto_kitchen', 'on') !== 'off',
  kitchenCopies: Math.max(1, Math.min(3, Number(pref.get('kitchen_copies', '1')) || 1)),
  store: pref.get('store', ''), // restaurant this device is linked to (chosen in الإعدادات)
  admin: false,
  storeSlug: '',
  sound: pref.get('sound', 'on') !== 'off',
  alerts: [] as Order[],
  /** Report / reminder printed: stays and rings until «موافق». */
  notice: null as null | { tag: string; title: string; body: string },
  branchSheet: false,
  pause: null as PauseDraft | null,
  busy: new Set<string>(),
  lastSig: '',
};

// ---------------------------------------------------------------------------
// Server (every request times out — a hung request must never freeze the app)
// ---------------------------------------------------------------------------

function csrf(): string {
  const m = document.cookie.match(/(?:^|;\s*)mp_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

async function req(url: string, init: RequestInit = {}, ms = 8000): Promise<Response> {
  const ctl = new AbortController();
  const t = window.setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { credentials: 'include', cache: 'no-store', ...init, signal: ctl.signal });
  } finally {
    window.clearTimeout(t);
  }
}

async function getJson(url: string): Promise<any> {
  const res = await req(url);
  if (res.status === 401) {
    state.loggedOut = true;
    throw new Error('401');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  state.loggedOut = false;
  return res.json();
}

async function putRecord(key: string, value: unknown): Promise<void> {
  const res = await req(
    '/api/db',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf() },
      body: JSON.stringify({ put: { [key]: value } }),
    },
    15000
  );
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
  let data: any;
  try {
    data = await getJson(`/api/dashboard/bootstrap${state.store ? `?rid=${encodeURIComponent(state.store)}` : ''}`);
  } catch (err) {
    if (!state.store || state.loggedOut) throw err;
    state.store = ''; // linked restaurant no longer allowed → fall back to the account's own
    pref.set('store', '');
    data = await getJson('/api/dashboard/bootstrap');
  }
  state.admin = Boolean(data?.session?.admin);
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
  const target = String(data?.targetRid || '');
  if (!state.rid || !rests.has(state.rid)) {
    setRid(rests.has(target) ? target : branches()[0]?.id || '', false);
  }
  const main = rests.get(target);
  state.storeSlug = String((main as any)?.slug || (main as any)?.subdomain || target);
  goToStoreHost(rests.get(state.rid) || main);
}

/**
 * Each address of the site (menuplus.io, hmo.menuplus.io, …) runs as its own copy of the server on the
 * hosting, each with its own memory. A store's orders reach the copy behind the store's own address, so
 * the POS must run there — otherwise it never sees them. Move there once and remember it.
 */
function storeHostOf(r: Restaurant | undefined): string {
  const root = 'menuplus.io';
  const here = location.hostname;
  if (here !== root && !here.endsWith(`.${root}`)) return ''; // local tests / other hosts: stay
  if (!r) return '';
  const parent = r.parentRid ? state.rests.get(r.parentRid) : null;
  const src: any = (r as any).subdomain ? r : parent || r;
  const sub = String(src?.subdomain || '').trim().toLowerCase();
  if (!sub || !/^[a-z0-9-]+$/.test(sub) || src?.subdomainStatus === 'failed') return '';
  return `${sub}.${root}`;
}

function goToStoreHost(r: Restaurant | undefined) {
  const host = storeHostOf(r);
  if (!host || host === location.hostname) {
    try {
      sessionStorage.removeItem('mp_pos_hops'); // we are where we should be
    } catch {
      // ignore
    }
    return;
  }
  try {
    const hops = Number(sessionStorage.getItem('mp_pos_hops') || 0);
    if (hops >= 2) return; // never loop
    sessionStorage.setItem('mp_pos_hops', String(hops + 1));
  } catch {
    // ignore
  }
  pref.set('store_host', host);
  location.replace(`https://${host}/pos-lite?store=${encodeURIComponent(state.store || r?.id || '')}&rid=${encodeURIComponent(state.rid)}`);
}

/** Link this device to a restaurant by its link or name in the link (e.g. hmo or hmo.menuplus.io). */
async function linkStore(input: string) {
  let v = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
  const host = v.split('/')[0];
  if (host.endsWith('.menuplus.io')) v = host.replace(/\.menuplus\.io$/, '');
  else if (host === 'menuplus.io') v = v.split('/')[1] || '';
  v = v.split(/[/?#\s]/)[0];
  if (!v) return toast('اكتب رابط المطعم');
  try {
    const data = await getJson(`/api/dashboard/bootstrap?slug=${encodeURIComponent(v)}`);
    const rid = String(data?.targetRid || '');
    if (!rid || !(data?.records || {})[`restaurants/${rid}`]) throw new Error('x');
    state.store = rid;
    pref.set('store', rid);
    pref.set('store_host', '');
    try {
      sessionStorage.removeItem('mp_pos_hops');
    } catch {
      // ignore
    }
    pref.set('rid', '');
    state.rid = '';
    await loadCatalog();
    setRid(state.rid || rid);
    toast(`انربط الجهاز بـ «${brandName()}»`);
  } catch {
    toast('ما لگيت هذا المطعم أو ما عندك صلاحية عليه');
  } finally {
    render();
  }
}

function parseOrders(data: any, rid: string): Order[] {
  const recs = (data?.records || {}) as Record<string, any>;
  const keys: string[] = Array.isArray(data?.orderKeys) ? data.orderKeys : Object.keys(recs);
  const list: Order[] = [];
  for (const k of keys) {
    const v = recs[k];
    if (v && typeof v === 'object' && (v.rid === rid || !v.rid)) list.push({ ...v, id: v.id || k.slice(7) });
  }
  return list.sort((a, b) => ts(b) - ts(a));
}

const ordersUrl = (rid: string, offset = 0) =>
  `/api/dashboard/orders?exact=1&limit=30&offset=${offset}&rid=${encodeURIComponent(rid)}`;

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
    const data = await getJson(ordersUrl(rid));
    if (rid !== state.rid) return;
    state.orders = parseOrders(data, rid);
    state.online = true;
    state.lastOk = Date.now();
    state.lastError = '';
    state.loaded = true;
    handleArrivals();
  } catch (err) {
    state.online = false;
    state.lastError = err instanceof Error ? (err.name === 'AbortError' ? 'انتهت مهلة الاتصال' : err.message) : 'خطأ';
  } finally {
    fetching = false;
    render();
    if (refetch) {
      refetch = false;
      void fetchOrders();
    }
  }
}

async function loadOlder() {
  if (state.loadingOlder || state.olderDone) return;
  state.loadingOlder = true;
  render();
  const rid = state.rid;
  try {
    const data = await getJson(ordersUrl(rid, state.orders.length + state.older.length));
    if (rid !== state.rid) return;
    const known = new Set([...state.orders, ...state.older].map((o) => o.id));
    const more = parseOrders(data, rid).filter((o) => !known.has(o.id));
    state.older.push(...more);
    if (!data?.hasMore || !more.length) state.olderDone = true;
  } catch {
    toast('تعذر تحميل الطلبات الأقدم');
  } finally {
    state.loadingOlder = false;
    render();
  }
}

/** Cheap check (server memory, no database): has anything changed for this branch? */
let checking = false;
async function checkVersion() {
  if (!state.rid || checking || state.loggedOut) return;
  checking = true;
  try {
    const res = await req(`/api/realtime/version?scope=dashboard&rid=${encodeURIComponent(state.rid)}`, {}, 5000);
    if (res.status === 401) {
      state.loggedOut = true;
      render();
      return;
    }
    if (!res.ok) return;
    const v = Number((await res.json())?.version || 0);
    if (v && v !== state.version) {
      const first = state.version === 0;
      state.version = v;
      if (!first) void fetchOrders();
    }
    state.online = true;
    state.lastOk = Math.max(state.lastOk, Date.now());
  } catch {
    // the 10s order check still runs
  } finally {
    checking = false;
  }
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

function setRid(rid: string, refresh = true) {
  if (!rid) return;
  state.rid = rid;
  pref.set('rid', rid);
  try {
    bridge()?.setWatch?.(location.origin, rid);
  } catch {
    // older app versions
  }
  state.orders = [];
  state.older = [];
  state.olderDone = false;
  state.alerts = [];
  state.loaded = false;
  state.menuCat = '';
  state.version = 0;
  if (refresh) {
    void fetchOrders();
    void checkVersion();
  }
}

const isStoreRest = (r: Restaurant) => ['store', 'market', 'shop', 'boutique'].includes(String(r.projectType || '').toLowerCase());

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

/** Order time in ms (same rule as the server: seconds are accepted too). */
function ts(o: Order): number {
  const raw = Number((o as any).at || 0);
  if (Number.isFinite(raw) && raw > 0) return raw < 1e12 ? raw * 1000 : raw;
  const p = Date.parse(String((o as any).createdAt || ''));
  return Number.isFinite(p) ? p : 0;
}

function statusOf(o: Order): string {
  const raw = String(o.st || o.status || 'new').toLowerCase();
  if (raw === 'completed') return 'completed';
  if (raw === 'cancelled' || raw === 'canceled' || raw === 'rejected') return 'cancelled';
  return 'new';
}

const STATUS_TEXT: Record<string, string> = { new: 'جديد', completed: 'مكتمل', cancelled: 'ملغي' };

/** Orders already known on this device (per branch). First load only remembers, it does not ring. */
let seen: Set<string> | null = null;
let seenRid = '';
function loadSeen(): Set<string> | null {
  try {
    const raw = pref.get(`seen_${state.rid}`, '');
    const v = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? new Set(v.map(String)) : null;
  } catch {
    return null;
  }
}

function handleArrivals() {
  state.alerts = state.alerts.filter((a) => a.id === '__test__' || statusOf(state.orders.find((o) => o.id === a.id) || a) === 'new');
  if (seenRid !== state.rid) {
    seen = loadSeen();
    seenRid = state.rid;
  }
  if (!seen) {
    seen = new Set(state.orders.map((o) => o.id));
    pref.set(`seen_${state.rid}`, JSON.stringify(Array.from(seen)));
    return;
  }
  const fresh = state.orders.filter((o) => !seen!.has(o.id) && statusOf(o) === 'new').sort((a, b) => ts(a) - ts(b));
  for (const o of state.orders) seen.add(o.id);
  pref.set(`seen_${state.rid}`, JSON.stringify(Array.from(seen).slice(-400)));
  if (!fresh.length) return;
  for (const o of fresh) {
    if (state.autoKitchen) for (let i = 0; i < state.kitchenCopies; i++) printKitchen(o);
    if (!state.alerts.some((a) => a.id === o.id)) state.alerts.push(o);
  }
  try {
    const last = fresh[fresh.length - 1];
    bridge()?.notifyOrder?.(
      fresh.length > 1 ? `${fresh.length} طلبات جديدة` : `طلب جديد #${(last as any).no ?? ''}`.trim(),
      `${String((last as any).cu?.n || '')} — ${Number((last as any).tot ?? (last as any).total ?? 0).toLocaleString('en-US')}`
    );
  } catch {
    // older app versions have no notifyOrder
  }
  // Stay on the current page (settings / menu / orders): the alert pops up above it.
  ringAlert();
  try {
    navigator.vibrate?.([400, 150, 400, 150, 400]);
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
    const cur = state.orders.find((x) => x.id === o.id) || state.older.find((x) => x.id === o.id) || o;
    const next = { ...cur, st: value, status: value === 'new' ? 'pending' : value };
    await putRecord(`orders/${o.id}`, next);
    const swap = (x: Order) => (x.id === o.id ? next : x);
    state.orders = state.orders.map(swap);
    state.older = state.older.map(swap);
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

function clock(t: number): string {
  return new Date(t).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).replace(/[\u200e\u200f\u061c]/g, '');
}

function pauseLabel(p: { until: number | null; behavior: string }): string {
  const what = p.behavior === 'badge' ? 'غير متوفر' : 'مخفي';
  if (p.until === null) return `${what} — دائماً`;
  const d = new Date(p.until);
  const sameDay = d.toDateString() === new Date().toDateString();
  return `${what} حتى ${sameDay ? clock(p.until) : `${d.getDate()}/${d.getMonth() + 1} ${clock(p.until)}`}`;
}

function menuRid(): string {
  const r = currentRest();
  if (state.cats.some((c) => c.rid === r.id)) return r.id;
  return r.parentRid && state.cats.some((c) => c.rid === r.parentRid) ? String(r.parentRid) : r.id;
}

const itemsOf = (c: Category) =>
  state.items.filter((i) => i.cat === c.id && i.rid === c.rid).sort((a, b) => (Number(a.o) || 0) - (Number(b.o) || 0));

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
    kind === 'cat' ? 'القسم رجع متوفر' : 'الصنف رجع متوفر'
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
    `${p.kind === 'cat' ? 'القسم' : 'الصنف'} ${p.behavior === 'hide' ? 'انخفى من المنيو' : 'صار «غير متوفر»'}`
  );
}

// ---------------------------------------------------------------------------
// Settings stored on the restaurant (they change the dashboard and the menu too)
// ---------------------------------------------------------------------------

type OrderTypes = { delivery?: boolean; pickup?: boolean; table?: boolean };

const typesOf = (r: Restaurant): OrderTypes => ({ delivery: true, pickup: true, table: false, ...((r as any).enabledOrderTypes || {}) });

const receivingOn = () => {
  const r = currentRest();
  const t = typesOf(r);
  return !r.viewOnlyMode && Boolean(t.delivery || t.pickup || t.table);
};

async function saveRest(change: (r: any) => any, okMsg: string, busyKey: string) {
  const rid = state.rid;
  if (state.busy.has(busyKey)) return;
  state.busy.add(busyKey);
  render();
  try {
    await loadCatalog(); // fresh copy before writing the whole record
    const rec = state.rests.get(rid);
    if (!rec) throw new Error('تعذر قراءة بيانات الفرع');
    const next = change({ ...rec });
    await putRecord(`restaurants/${rid}`, next);
    state.rests.set(rid, next);
    toast(okMsg);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'تعذر الحفظ');
  } finally {
    state.busy.delete(busyKey);
    render();
  }
}

function setReceiving(on: boolean) {
  void saveRest(
    (r) => {
      if (on) {
        const t = typesOf(r);
        if (!t.delivery && !t.pickup && !t.table) r.enabledOrderTypes = { ...t, delivery: true, pickup: true };
      }
      r.viewOnlyMode = !on;
      return r;
    },
    on ? 'الطلبات مفتوحة' : 'الطلبات متوقفة — المنيو للعرض فقط',
    'receiving'
  );
}

function toggleType(type: 'delivery' | 'pickup') {
  void saveRest(
    (r) => {
      const t = typesOf(r);
      t[type] = !t[type];
      r.enabledOrderTypes = t;
      r.viewOnlyMode = !(t.delivery || t.pickup || t.table); // same rule as the dashboard
      return r;
    },
    'انحفظ — يتغير بالمنيو هسه',
    `type_${type}`
  );
}

function toggleClosedOrders() {
  void saveRest(
    (r) => {
      r.acceptOrdersWhenClosed = !r.acceptOrdersWhenClosed;
      return r;
    },
    'انحفظ',
    'closed'
  );
}

// ---------------------------------------------------------------------------
// Sound, toast, idle
// ---------------------------------------------------------------------------

let audio: AudioContext | null = null;
/** Soft two-note chime (like a hotel bell): sine tones that fade out — clear, not harsh. */
function tone() {
  if (!state.sound) return;
  try {
    audio = audio || new (window.AudioContext || (window as any).webkitAudioContext)();
    const ctx = audio!;
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    const note = (freq: number, at: number) => {
      for (const [mult, vol] of [[1, 0.32], [2, 0.06]] as const) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq * mult;
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.75);
        osc.connect(g).connect(ctx.destination);
        osc.start(t0 + at);
        osc.stop(t0 + at + 0.8);
      }
    };
    note(880, 0); // A5
    note(1174.66, 0.16); // D6
  } catch {
    // ignore
  }
}

let ringTimer = 0;
/** Rings every 2s (close, quick chimes) until the order is completed or its ticket is printed. */
function ringAlert() {
  tone();
  window.clearInterval(ringTimer);
  ringTimer = window.setInterval(() => {
    if (!state.alerts.length) window.clearInterval(ringTimer);
    else tone();
  }, 2000);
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
    state.menuCat = '';
    window.scrollTo(0, 0);
    render();
  }, 5 * 60_000);
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function ago(t: number): string {
  if (!t) return '';
  const mins = Math.max(0, Math.floor((Date.now() - t) / 60_000));
  if (mins < 1) return 'هسه';
  if (mins < 60) return `قبل ${mins} دقيقة`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `قبل ${h} ساعة`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'قبل يوم' : d === 2 ? 'قبل يومين' : `قبل ${d} أيام`;
}

const cur = () => currentRest().currency || 'د.ع';

const offline = () => (typeof navigator !== 'undefined' && navigator.onLine === false) || (state.lastOk > 0 && !connOk()) || (!state.lastOk && Boolean(state.lastError));
const connOk = () => state.online && Date.now() - state.lastOk < 25_000;

/** Home list: a small card with only what matters — number, type, name/area, time, total, «إتمام». */
function homeCard(o: Order): string {
  const kind = orderKind(o);
  const busy = state.busy.has(o.id);
  const area = customerArea(o);
  return `<article class="pos-mini st-new">
    <div class="pos-mini-main">
      <div class="pos-mini-top"><span class="pos-mini-num">${esc(orderNumber(o))}</span><span class="pos-type is-${kind}">${esc(
        orderTypeLabel(o, isStoreRest(currentRest()))
      )}</span><span class="pos-mini-ago" data-ago="${ts(o)}">${esc(ago(ts(o)))}</span></div>
      <div class="pos-mini-who">${esc(customerName(o) || 'زبون')}${kind === 'delivery' && area ? ` — ${esc(area)}` : ''}</div>
    </div>
    <div class="pos-mini-side">
      <b class="pos-mini-tot">${num(o.tot || o.total || 0)}</b>
      <button class="pos-btn is-main is-sm" data-act="done" data-id="${esc(o.id)}" ${busy ? 'disabled' : ''}>${busy ? '...' : 'إتمام'}</button>
    </div>
  </article>`;
}

function orderCard(o: Order, big = false): string {
  const st = statusOf(o);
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
      </div>`
    : '';
  return `<article class="pos-card st-${st}${big ? ' is-big' : ''}">
    <div class="pos-card-top" data-act="expand" data-id="${esc(o.id)}">
      <span class="pos-num">${esc(orderNumber(o))}</span>
      <span class="pos-type is-${kind}">${esc(orderTypeLabel(o, isStoreRest(currentRest())))}</span>
      <span class="pos-status st-${st}">${STATUS_TEXT[st]}</span>
    </div>
    <div class="pos-when" data-act="expand" data-id="${esc(o.id)}"><span>${esc(orderDate(o))} · ${esc(orderClock(o))}</span><b data-ago="${ts(o)}">${esc(ago(ts(o)))}</b></div>
    <div class="pos-card-body" data-act="expand" data-id="${esc(o.id)}">
      <div class="pos-line"><b>${esc(customerName(o) || 'زبون')}</b>${kind === 'delivery' && area ? ` — ${esc(area)}` : ''}</div>
      ${open ? '' : `<div class="pos-sum">${items.slice(0, 4).map((it) => `${esc(it.q)}× ${esc(it.n)}`).join('، ')}${items.length > 4 ? ' …' : ''}</div>`}
      <div class="pos-total">${num(o.tot || o.total || 0)} ${esc(cur())}</div>
    </div>
    ${details}
    <div class="pos-actions">
      ${st === 'new' ? `<button class="pos-btn is-main" data-act="done" data-id="${esc(o.id)}" ${busy ? 'disabled' : ''}>${busy ? '...' : 'إتمام'}</button>` : ''}
      <button class="pos-btn" data-act="kitchen" data-id="${esc(o.id)}">وصل المطبخ</button>
      <button class="pos-btn" data-act="receipt" data-id="${esc(o.id)}">${kind === 'delivery' ? 'وصل الدليفري' : 'وصل الكاشير'}</button>
    </div>
  </article>`;
}

function connLine(): string {
  if (!state.lastOk) return '<span class="pos-conn is-bad">جاري الاتصال…</span>';
  const secs = Math.max(0, Math.round((Date.now() - state.lastOk) / 1000));
  return connOk()
    ? `<span class="pos-conn is-ok">متصل · آخر فحص قبل <span data-secs="${state.lastOk}">${secs}</span> ث</span>`
    : `<span class="pos-conn is-bad">غير متصل · ${esc(state.lastError || 'تأكد من الإنترنت')} — يعيد المحاولة</span>`;
}

const allOrders = (): Order[] => [...state.orders, ...state.older];

function homeView(): string {
  const waiting = state.orders.filter((o) => statusOf(o) === 'new');
  const cut = businessCutoffMinutes(currentRest());
  const today = businessDate(Date.now(), cut).toDateString();
  const todays = state.orders.filter((o) => businessDate(ts(o), cut).toDateString() === today && statusOf(o) !== 'cancelled');
  const pstat = bridge() ? printerStatus() : '';
  const recv = receivingOn();
  return `
    ${
      state.admin && !state.store
        ? `<div class="pos-linkcard"><b>هذا الجهاز يعرض طلبات «${esc(brandName())}»</b><small>إذا مو هذا المطعم اللي تريده، اربط الجهاز بمطعمك حتى توصل طلباته.</small><button class="pos-btn is-main" data-act="linkstore">ربط بمطعم ثاني</button><button class="pos-btn" data-act="keepstore">نعم، هذا مطعمي</button></div>`
        : ''
    }
    <div class="pos-stats">
      <div class="pos-stat ${recv ? 'is-ok' : 'is-bad'}"><b>${recv ? 'مفتوح' : 'متوقف'}</b><small>استقبال الطلبات</small></div>
      <div class="pos-stat"><b>${todays.length}</b><small>طلبات اليوم</small></div>
      <div class="pos-stat ${pstat && pstat !== 'ok' ? 'is-bad' : 'is-ok'}"><b>${!bridge() ? '—' : pstat === 'ok' ? 'جاهزة' : esc(pstat || '...')}</b><small>الطابعة</small></div>
    </div>
    ${
      !state.loaded
        ? '<p class="pos-empty">جاري التحميل…</p>'
        : waiting.length
        ? `<h2 class="pos-h2">طلبات جديدة <span class="pos-badge">${waiting.length}</span></h2><div class="pos-list">${waiting
            .slice()
            .sort((a, b) => ts(b) - ts(a))
            .map((o) => homeCard(o))
            .join('')}</div>`
        : '<div class="pos-wait"><p>بانتظار الطلبات…</p></div>'
    }`;
}

function ordersView(): string {
  const all = allOrders();
  const isDone = (o: Order) => ['completed', 'cancelled'].includes(statusOf(o));
  const list = state.logFilter === 'all' ? all : state.logFilter === 'active' ? all.filter((o) => !isDone(o)) : all.filter(isDone);
  const chip = (id: string, label: string) =>
    `<button class="pos-chip ${state.logFilter === id ? 'is-on' : ''}" data-act="filter" data-id="${id}">${label}</button>`;
  return `
    <div class="pos-filters">${chip('all', 'الكل')}${chip('active', 'جديد')}${chip('done', 'مكتمل')}</div>
    <p class="pos-hint">سجل طلبات «${esc(branchLabel(currentRest()))}» من قاعدة البيانات — الأحدث فوق.</p>
    ${
      !state.loaded
        ? '<p class="pos-empty">جاري التحميل…</p>'
        : list.length
        ? list.map((o) => orderCard(o)).join('')
        : '<p class="pos-empty">ماكو طلبات</p>'
    }
    ${
      state.loaded && !state.olderDone && all.length >= 30
        ? `<button class="pos-btn is-wide" data-act="older" ${state.loadingOlder ? 'disabled' : ''}>${state.loadingOlder ? 'جاري التحميل…' : 'تحميل طلبات أقدم'}</button>`
        : ''
    }`;
}

function switchBtn(on: boolean, act: string, id: string, disabled = false): string {
  return `<button class="pos-switch" role="switch" aria-checked="${on}" data-act="${act}" data-id="${esc(id)}" ${disabled ? 'disabled' : ''}><span></span></button>`;
}

let rtDraft: { h: number; m: number; pm: boolean } | null = null;
function reportTimeInputs(): string {
  if (!rtDraft) {
    const cur = pref.get('report_time', '');
    const [h, m] = cur ? cur.split(':').map(Number) : [23, 0];
    rtDraft = { h: h % 12 || 12, m, pm: h >= 12 };
  }
  const d = rtDraft;
  const cur = pref.get('report_time', '');
  return `<span class="pos-hm">
    <span class="pos-step"><button data-act="rt-h+">▲</button><b>${d.h}</b><button data-act="rt-h-">▼</button></span>
    <b class="pos-colon">:</b>
    <span class="pos-step"><button data-act="rt-m+">▲</button><b>${String(d.m).padStart(2, '0')}</b><button data-act="rt-m-">▼</button></span>
    <button class="pos-ampm${d.pm ? '' : ' is-on'}" data-act="rt-am">صباحاً</button>
    <button class="pos-ampm${d.pm ? ' is-on' : ''}" data-act="rt-pm">مساءً</button>
    <button class="pos-btn is-sm" data-act="rt-save">حفظ</button>
    ${cur ? '<button class="pos-btn is-sm" data-act="reporttime-clear">تلقائي</button>' : ''}
  </span>`;
}

function reportTimeOptions(): string {
  const cur = pref.get('report_time', '');
  const label = (hm: string) => {
    const [h, m] = hm.split(':').map(Number);
    const h12 = h % 12 || 12;
    const part = h < 5 ? 'بالليل' : h < 12 ? 'الصبح' : h < 16 ? 'الظهر' : h < 19 ? 'العصر' : 'بالليل';
    return `${h12}:${String(m).padStart(2, '0')} ${part}`;
  };
  let o = `<option value=""${cur ? '' : ' selected'}>تلقائي — بعد السد بـ10 دقايق</option>`;
  for (let t = 0; t < 1440; t += 15) {
    const hm = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    o += `<option value="${hm}"${hm === cur ? ' selected' : ''}>${label(hm)}</option>`;
  }
  if (cur && !/:(00|15|30|45)$/.test(cur)) o += `<option value="${esc(cur)}" selected>${label(cur)}</option>`;
  return o;
}

function switchRow(label: string, sub: string, on: boolean, act: string, id = '', disabled = false): string {
  return `<div class="pos-mrow"><span class="pos-mname">${label}<small>${sub}</small></span>${switchBtn(on, act, id, disabled)}</div>`;
}

function menuView(): string {
  if (!state.cats.length) return '<p class="pos-empty">جاري تحميل المنيو…</p>';
  const rid = menuRid();
  const shared = rid !== state.rid ? '<p class="pos-hint is-warn">هذا الفرع يستخدم منيو الفرع الرئيسي — أي إيقاف يشمل كل الفروع.</p>' : '';
  const open = state.menuCat ? state.cats.find((c) => c.id === state.menuCat) : null;

  if (open) {
    const p = activePause(open);
    const its = itemsOf(open);
    return `${shared}
      <button class="pos-back" data-act="menuback">→ رجوع للأقسام</button>
      <div class="pos-cathead ${p ? 'is-off' : ''}">
        <span class="pos-tag is-cat">قسم</span>
        <span class="pos-mname"><b>${esc(open.n)}</b><small>${p ? esc(pauseLabel(p)) : 'القسم شغال'}</small></span>
        ${switchBtn(!p, 'cat', open.id, state.busy.has(open.id))}
      </div>
      ${p ? '<p class="pos-hint is-warn">القسم موقف — أصنافه ما تبين بالمنيو حتى لو مفعّلة.</p>' : ''}
      <div class="pos-itemlist">${
        its
          .map((i) => {
            const ip = activePause(i);
            return `<div class="pos-irow ${ip ? 'is-off' : ''}">
              <span class="pos-tag is-item">صنف</span>
              <span class="pos-mname">${esc(i.n)}<small>${ip ? esc(pauseLabel(ip)) : `متوفر · ${num((i as any).p ?? (i as any).pr ?? 0)}`}</small></span>
              ${switchBtn(!ip, 'item', i.id, state.busy.has(i.id))}
            </div>`;
          })
          .join('') || '<p class="pos-empty">ماكو أصناف بهذا القسم</p>'
      }</div>`;
  }

  const cats = state.cats.filter((c) => c.rid === rid).sort((a, b) => (Number(a.o) || 0) - (Number(b.o) || 0));
  return `${shared}
    <p class="pos-hint">اضغط على القسم حتى تفتح أصنافه وتطفي صنف معيّن.</p>
    ${
      cats
        .map((c) => {
          const p = activePause(c);
          const its = itemsOf(c);
          const off = its.filter((i) => activePause(i)).length;
          return `<div class="pos-catcard ${p ? 'is-off' : ''}">
            <button class="pos-catopen" data-act="opencat" data-id="${esc(c.id)}">
              <span class="pos-tag is-cat">قسم</span>
              <span class="pos-mname"><b>${esc(c.n)}</b><small>${p ? esc(pauseLabel(p)) : `${its.length} صنف${off ? ` · ${off} متوقف` : ''}`}</small></span>
              <span class="pos-chev">‹</span>
            </button>
            ${switchBtn(!p, 'cat', c.id, state.busy.has(c.id))}
          </div>`;
        })
        .join('') || '<p class="pos-empty">ماكو أقسام</p>'
    }`;
}

function settingsView(): string {
  const multi = state.rests.size > 1;
  const r = currentRest();
  const t = typesOf(r);
  const recv = receivingOn();
  const ver = appVersion();
  const chip = (act: string, val: string, on: boolean, label: string) =>
    `<button class="pos-chip ${on ? 'is-on' : ''}" data-act="${act}" data-id="${val}">${label}</button>`;
  const ps = printerStatus();
  return `
    <div class="pos-set">
      <div class="pos-set-title">المطعم المربوط بهذا الجهاز</div>
      <div class="pos-mrow"><span class="pos-mname"><b>${esc(brandName())}</b><small dir="ltr">${esc(state.storeSlug)}${state.admin ? ' · حساب إدارة' : ''}</small></span>
        <button class="pos-btn is-sm" data-act="linkstore">تغيير</button></div>
    </div>
    ${
      multi
        ? `<div class="pos-set"><div class="pos-set-title">الفرع</div><div class="pos-filters is-wrap is-pad">${branches()
            .map((b) => chip('branch', b.id, b.id === state.rid, esc(branchLabel(b))))
            .join('')}</div><small class="pos-set-note">الجهاز يعرض ويطبع ويرن لطلبات هذا الفرع فقط.</small></div>`
        : ''
    }
    <div class="pos-set">
      <div class="pos-set-title">استقبال الطلبات <em>يتغير بالمنيو ولوحة التحكم</em></div>
      ${switchRow('استقبال الطلبات', recv ? 'مفتوح — الزبائن يگدرون يطلبون' : 'متوقف — المنيو للعرض فقط', recv, 'receiving', '', state.busy.has('receiving'))}
      ${switchRow('التوصيل', t.delivery ? 'الزبون يگدر يطلب توصيل' : 'التوصيل مطفي', Boolean(t.delivery), 'type', 'delivery', state.busy.has('type_delivery'))}
      ${switchRow('حجز واستلام', t.pickup ? 'الزبون يگدر يطلب ويستلم' : 'الاستلام مطفي', Boolean(t.pickup), 'type', 'pickup', state.busy.has('type_pickup'))}
      ${switchRow('طلبات خارج الدوام', r.acceptOrdersWhenClosed ? 'يستقبل حتى لو المطعم مسكّر' : 'لا — بس وقت الدوام', Boolean(r.acceptOrdersWhenClosed), 'closed', '', state.busy.has('closed'))}
    </div>
    <div class="pos-set">
      <div class="pos-set-title">الطباعة</div>
      ${switchRow('طباعة وصل المطبخ تلقائياً', 'أول ما يوصل طلب جديد', state.autoKitchen, 'autok')}
      <div class="pos-mrow is-col"><span class="pos-mname">عدد نسخ وصل المطبخ</span>
        <div class="pos-filters">${chip('copies', '1', state.kitchenCopies === 1, 'نسخة')}${chip('copies', '2', state.kitchenCopies === 2, 'نسختين')}${chip('copies', '3', state.kitchenCopies === 3, '3 نسخ')}</div></div>
      <div class="pos-mrow"><span class="pos-mname">طباعة تجريبية<small>${bridge() ? `الطابعة: ${esc(ps === 'ok' ? 'جاهزة' : ps || '...')}` : 'بالمتصفح تفتح نافذة طباعة'}</small></span>
        <button class="pos-btn is-sm" data-act="testprint">اطبع تجربة</button></div>
    </div>
    <div class="pos-set">
      <div class="pos-set-title">التنبيه</div>
      ${switchRow('صوت الطلب الجديد', 'نغمة هادئة تتكرر لحد ما تضغط «إتمام» أو تطبع الوصل', state.sound, 'sound')}
      <div class="pos-mrow"><span class="pos-mname">تجربة التنبيه<small>يطلع إشعار طلب وهمي ويرن — بدون طباعة</small></span>
        <button class="pos-btn is-sm" data-act="testalert">جرّب</button></div>
    </div>
    <div class="pos-set">
      <div class="pos-set-title">تقرير نهاية الدوام</div>
      ${switchRow('طباعة التقرير تلقائياً', 'عدد الطلبات، المبيعات، وأكثر 5 أصناف', pref.get('daily_report', '1') === '1', 'dailyreport')}
      <div class="pos-mrow"><span class="pos-mname">اطبع آخر تقرير<small>آخر دوام خلص — تكدر تطبعه أكثر من مرة</small></span>
        <button class="pos-btn is-sm" data-act="printreport">اطبع</button></div>
      <div class="pos-mrow pos-time-row"><span class="pos-mname">التقرير الأسبوعي والشهري<small>ينطبعن وحدهن: الأسبوعي بعد دوام الجمعة، والشهري بعد آخر يوم بالشهر</small></span>
        <span class="pos-hm"><button class="pos-btn is-sm" data-act="printweek">آخر أسبوع</button><button class="pos-btn is-sm" data-act="printmonth">هذا الشهر</button></span></div>
      <div class="pos-mrow pos-time-row"><span class="pos-mname">وقت الطباعة<small>${pref.get('report_time', '') ? `ينطبع كل يوم الساعة ${esc(fmt12(pref.get('report_time', '')))}` : 'تلقائي بعد السد'}</small></span>
        ${reportTimeInputs()}</span></div>
    </div>
    <div class="pos-set">
      <div class="pos-set-title">الاتصال</div>
      <div class="pos-mrow"><span class="pos-mname">الحالة<small>${connLine()}</small></span>
        <button class="pos-btn is-sm" data-act="refresh">تحديث هسه</button></div>
    </div>
    ${permsSection()}
    <div class="pos-set">
      <div class="pos-set-title">البرنامج</div>
      <div class="pos-mrow"><span class="pos-mname">تحديث البرنامج<small>${ver ? `النسخة الحالية ${esc(ver)}` : 'أحدث نسخة من الموقع'}</small></span>
        <a class="pos-btn is-sm" href="/pos/menuplus-pos.apk?v=${Math.floor(Date.now() / 3_600_000)}">تنزيل</a></div>
      <div class="pos-mrow"><span class="pos-mname">تسجيل الخروج<small>من هذا الجهاز</small></span>
        <button class="pos-btn is-sm is-danger-o" data-act="logout">خروج</button></div>
    </div>`;
}

const PERM_LABELS: Array<[string, string, string]> = [
  ['notifications', 'الإشعارات', 'حتى يوصلك إشعار الطلب الجديد'],
  ['battery', 'العمل بدون تقييد البطارية', 'حتى ما يسكّر الأندرويد البرنامج'],
  ['overlay', 'الظهور فوق التطبيقات', 'حتى ينفتح البرنامج وحده ويطبع'],
  ['fullscreen', 'الإشعار بملء الشاشة', 'حتى يشغّل الشاشة المطفية'],
];

function permsSection(): string {
  let perms: Record<string, boolean> | null = null;
  try {
    const raw = bridge()?.getPermissions?.();
    perms = raw ? JSON.parse(raw) : null;
  } catch {
    perms = null;
  }
  if (!perms) {
    return bridge()
      ? `<div class="pos-set"><div class="pos-set-title">صلاحيات الجهاز</div>
      <div class="pos-mrow"><span class="pos-mname">حدّث البرنامج<small>حتى تشوف الصلاحيات هنا نزّل آخر نسخة من «تنزيل»</small></span></div></div>`
      : '';
  }
  const rows = PERM_LABELS.filter(([k]) => k in perms!)
    .map(([k, name, why]) => {
      const ok = Boolean(perms![k]);
      return `<div class="pos-mrow"><span class="pos-mname">${ok ? '✔️' : '❌'} ${name}<small>${why}</small></span>
        ${ok ? '<span class="pos-perm-ok">مفعّلة</span>' : `<button class="pos-btn is-sm" data-act="perm" data-k="${k}">تفعيل</button>`}</div>`;
    })
    .join('');
  return `<div class="pos-set"><div class="pos-set-title">صلاحيات الجهاز</div>${rows}</div>`;
}

function noticeView(): string {
  const n = state.notice;
  if (!n) return '';
  return `<div class="pos-modal is-alert"><div class="pos-modal-box">
    <div class="pos-alert-tag">${esc(n.tag)}</div>
    <div class="pos-alert-type">${esc(n.title)}</div>
    <p>${esc(n.body)}</p>
    <div class="pos-modal-actions"><button class="pos-btn is-main" data-act="notice-ok">موافق</button></div>
  </div></div>`;
}

let noticeTimer = 0;
/** Show a notice that rings every 2 s (and notifies the system when the app is in the background) until «موافق». */
function raiseNotice(tag: string, title: string, body: string) {
  state.notice = { tag, title, body };
  render();
  tone();
  try {
    bridge()?.notifyOrder?.(title, body);
  } catch {
    // ignore
  }
  window.clearInterval(noticeTimer);
  noticeTimer = window.setInterval(() => {
    if (!state.notice) window.clearInterval(noticeTimer);
    else tone();
  }, 2000);
}

function alertView(): string {
  const o = state.alerts[0];
  if (!o) return '';
  const kind = orderKind(o);
  const isTest = o.id === '__test__';
  const more = state.alerts.length - 1;
  // Several orders at once: the first is on top, the others peek out behind it as neat stacked cards.
  const behind = Array.from({ length: Math.min(more, 2) }, (_, i) => `<div class="pos-alert-behind is-${i + 1}"></div>`).join('');
  return `<div class="pos-modal is-alert"><div class="pos-alert-stack">${behind}<div class="pos-modal-box">
    ${more > 0 ? `<div class="pos-alert-count">طلب 1 من ${state.alerts.length}</div>` : ''}
    <div class="pos-alert-tag">${isTest ? 'تجربة تنبيه' : 'طلب جديد'}</div>
    <div class="pos-modal-num">${esc(orderNumber(o))}</div>
    <div class="pos-alert-type">${esc(orderTypeLabel(o, isStoreRest(currentRest())))}</div>
    <p><b>${esc(customerName(o) || 'زبون')}</b>${customerArea(o) ? ` — ${esc(customerArea(o))}` : ''}<br>${(o.items || []).length} أصناف · <b>${num(o.tot || o.total || 0)} ${esc(cur())}</b></p>
    ${!isTest && state.autoKitchen ? '<small class="pos-alert-ok">✓ انطبع وصل المطبخ</small>' : ''}
    <div class="pos-modal-actions">
      ${
        isTest
          ? '<button class="pos-btn is-main" data-act="alert-close">تمام</button>'
          : kind === 'delivery'
          ? `<button class="pos-btn is-main" data-act="alert-print">اطبع وصل الدليفري</button>
             <button class="pos-btn is-done" data-act="alert-done">إتمام الطلب</button>`
          : '<button class="pos-btn is-done" data-act="alert-done">إتمام الطلب</button>'
      }
    </div>
    ${
      isTest
        ? ''
        : kind === 'delivery'
        ? state.autoKitchen
          ? ''
          : '<button class="pos-btn is-wide" data-act="alert-kitchen">اطبع وصل المطبخ</button>'
        : `<p class="pos-alert-ask">${state.autoKitchen ? 'تريد تطبع مرة ثانية؟' : 'شنو تريد تطبع؟'}</p>
           <div class="pos-modal-actions">
             <button class="pos-btn" data-act="alert-kitchen">${state.autoKitchen ? 'وصل المطبخ مرة ثانية' : 'وصل المطبخ'}</button>
             <button class="pos-btn" data-act="alert-print">وصل الكاشير</button>
           </div>`
    }
    ${more > 0 ? `<small>${more === 1 ? 'طلب واحد ثاني ينتظر وراه' : `${more} طلبات ثانية تنتظر وراه`}</small>` : ''}
  </div></div></div>`;
}

function pauseView(): string {
  const p = state.pause;
  if (!p) return '';
  const what = p.kind === 'cat' ? 'القسم' : 'الصنف';
  if (p.step === 2) {
    const durText: Record<string, string> = { '1h': 'لمدة ساعة', '2h': 'لمدة ساعتين', end_of_day: 'لنهاية اليوم', end_of_week: 'لمدة أسبوع', permanent: 'دائماً' };
    return `<div class="pos-modal"><div class="pos-modal-box is-danger">
      <h3>متأكد تطفي القسم كامل؟</h3>
      <p class="pos-confirm-name">«${esc(p.name)}»</p>
      <p>راح يتوقف <b>${p.count} صنف</b> بالمنيو ${esc(durText[p.preset] || '')}، ${p.behavior === 'hide' ? 'ويختفي' : 'ويبين «غير متوفر»'}.</p>
      <div class="pos-modal-actions">
        <button class="pos-btn is-danger" data-act="pconfirm">نعم، اطفي القسم</button>
        <button class="pos-btn" data-act="pcancel">لا، رجوع</button>
      </div>
    </div></div>`;
  }
  const pre = (v: ManualPauseDurationPreset, l: string) =>
    `<button class="pos-chip ${p.preset === v ? 'is-on' : ''}" data-act="ppreset" data-id="${v}">${l}</button>`;
  const beh = (v: ManualPauseBehavior, l: string) =>
    `<button class="pos-chip ${p.behavior === v ? 'is-on' : ''}" data-act="pbeh" data-id="${v}">${l}</button>`;
  return `<div class="pos-modal"><div class="pos-modal-box is-left">
    <span class="pos-tag ${p.kind === 'cat' ? 'is-cat' : 'is-item'}">${p.kind === 'cat' ? 'قسم' : 'صنف'}</span>
    <h3>إيقاف ${what} «${esc(p.name)}»</h3>
    <div class="pos-set-title">المدة</div>
    <div class="pos-filters is-wrap">${pre('1h', 'ساعة')}${pre('2h', 'ساعتين')}${pre('end_of_day', 'لنهاية اليوم')}${pre('end_of_week', 'أسبوع')}${pre('permanent', 'دائماً')}</div>
    <div class="pos-set-title">بالمنيو</div>
    <div class="pos-filters">${beh('badge', 'يبين «غير متوفر»')}${beh('hide', 'يختفي')}</div>
    <div class="pos-modal-actions">
      <button class="pos-btn is-main" data-act="pnext">${p.kind === 'cat' ? 'التالي' : 'إيقاف الصنف'}</button>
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
      <span class="pos-dot ${connOk() ? 'is-on' : ''}"></span>
      <h1>${esc(brandName())}</h1>
      ${multi ? `<button class="pos-branch-chip" data-act="sheet">${esc(branchLabel(currentRest()))} ▾</button>` : ''}
    </header>${offline() ? '<div class="pos-offline">لا يوجد إنترنت — الطلبات الجديدة توصل أول ما يرجع</div>' : ''}`;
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
  const overlay = alertView() || noticeView() || pauseView() || branchSheetView();
  // Live counters («قبل X») are left out of the signature: they are updated in place, without rebuilding the screen.
  const sig = `${head}${main}${nav}${overlay}`.replace(/data-(ago|secs)="\d+">[^<]*/g, "data-$1>");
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
    try {
      audio = audio || new (window.AudioContext || (window as any).webkitAudioContext)();
      if (audio.state === 'suspended') void audio.resume();
    } catch {
      // ignore
    }
  },
  { passive: true }
);

const sampleOrder = (): Order =>
  ({
    id: '__test__',
    rid: state.rid,
    orderSeq: 0,
    st: 'new',
    at: Date.now(),
    type: 'delivery',
    tot: 12000,
    cu: { n: 'تجربة', ph: '07700000000', city: 'بغداد', area: 'المنصور', deliveryFee: 2000, lat: 33.31, lng: 44.36 },
    items: [{ n: 'صنف تجريبي', q: 2, pr: 5000, notes: 'ملاحظة تجريبية' }],
  }) as unknown as Order;

document.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
  if (!el) return;
  const act = el.dataset.act;
  const id = el.dataset.id || '';
  const order = id ? allOrders().find((o) => o.id === id) : undefined;
  if (act === 'sheet-close' && ev.target !== el) return; // clicks inside the sheet box
  switch (act) {
    case 'tab':
      state.tab = id as Tab;
      state.menuCat = '';
      if (state.tab === 'menu' || state.tab === 'settings') void loadCatalog().then(render).catch(() => null);
      if (state.tab === 'orders' || state.tab === 'home') void fetchOrders();
      window.scrollTo(0, 0);
      break;
    case 'filter':
      state.logFilter = id as 'all' | 'active' | 'done';
      break;
    case 'older':
      void loadOlder();
      return;
    case 'expand':
      state.expanded = state.expanded === id ? '' : id;
      break;
    case 'done':
      if (order) {
        void setStatus(order, 'completed');
        state.alerts = state.alerts.filter((a) => a.id !== order.id);
      }
      break;
    case 'kitchen':
      if (order) printKitchen(order);
      break;
    case 'receipt':
      if (order) printReceipt(order);
      break;
    case 'alert-print': {
      const o = state.alerts.shift();
      if (o) printReceipt(o);
      break;
    }
    case 'alert-kitchen': {
      const o = state.alerts[0];
      if (o) printKitchen(o);
      break;
    }
    case 'alert-close':
      state.alerts.shift();
      break;
    case 'alert-done': {
      const o = state.alerts.shift();
      if (o) void setStatus(o, 'completed');
      break;
    }
    case 'keepstore':
      state.store = state.rid;
      pref.set('store', state.rid);
      break;
    case 'linkstore': {
      const v = window.prompt('اكتب رابط المطعم أو اسمه بالرابط (مثال: hmo أو hmo.menuplus.io)', state.storeSlug);
      if (v) void linkStore(v);
      return;
    }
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
      state.menuCat = id;
      window.scrollTo(0, 0);
      break;
    case 'menuback':
      state.menuCat = '';
      break;
    case 'cat':
    case 'item': {
      const kind = act === 'cat' ? 'cat' : 'item';
      const rec: any = (kind === 'cat' ? state.cats : state.items).find((x) => x.id === id);
      if (!rec) break;
      if (activePause(rec)) resumeEntity(kind, id);
      else
        state.pause = {
          kind,
          id,
          name: rec.n,
          count: kind === 'cat' ? itemsOf(rec).length : 1,
          preset: '1h',
          behavior: 'badge',
          step: 1,
        };
      break;
    }
    case 'ppreset':
      if (state.pause) state.pause.preset = id as ManualPauseDurationPreset;
      break;
    case 'pbeh':
      if (state.pause) state.pause.behavior = id as ManualPauseBehavior;
      break;
    case 'pnext':
      if (state.pause?.kind === 'cat') state.pause.step = 2;
      else confirmPause();
      break;
    case 'pconfirm':
      confirmPause();
      break;
    case 'pcancel':
      state.pause = null;
      break;
    case 'receiving':
      setReceiving(!receivingOn());
      break;
    case 'type':
      toggleType(id as 'delivery' | 'pickup');
      break;
    case 'closed':
      toggleClosedOrders();
      break;
    case 'autok':
      state.autoKitchen = !state.autoKitchen;
      pref.set('auto_kitchen', state.autoKitchen ? 'on' : 'off');
      break;
    case 'copies':
      state.kitchenCopies = Number(id) || 1;
      pref.set('kitchen_copies', String(state.kitchenCopies));
      break;
    case 'sound':
      state.sound = !state.sound;
      pref.set('sound', state.sound ? 'on' : 'off');
      if (state.sound) tone();
      break;
    case 'notice-ok':
      state.notice = null;
      window.clearInterval(noticeTimer);
      break;
    case 'reporttime': {
      const v = (document.getElementById('pos-report-time') as HTMLInputElement | null)?.value || '';
      pref.set('report_time', v);
      toast(v ? `التقرير ينطبع الساعة ${v}` : 'التقرير ينطبع تلقائياً بعد السد');
      break;
    }
    case 'rt-h+':
    case 'rt-h-':
    case 'rt-m+':
    case 'rt-m-':
    case 'rt-am':
    case 'rt-pm': {
      const d = rtDraft || { h: 11, m: 0, pm: true };
      if (act === 'rt-h+') d.h = (d.h % 12) + 1;
      if (act === 'rt-h-') d.h = ((d.h + 10) % 12) + 1;
      if (act === 'rt-m+') d.m = (d.m + 5) % 60;
      if (act === 'rt-m-') d.m = (d.m + 55) % 60;
      if (act === 'rt-am') d.pm = false;
      if (act === 'rt-pm') d.pm = true;
      rtDraft = d;
      break;
    }
    case 'rt-save': {
      const d = rtDraft!;
      const h24 = (d.h % 12) + (d.pm ? 12 : 0);
      pref.set('report_time', `${String(h24).padStart(2, '0')}:${String(d.m).padStart(2, '0')}`);
      toast(`التقرير ينطبع كل يوم الساعة ${fmt12(pref.get('report_time', ''))}`);
      break;
    }
    case 'reporttime-clear':
      pref.set('report_time', '');
      rtDraft = null;
      toast('التقرير ينطبع تلقائياً بعد السد');
      break;
    case 'dailyreport':
      pref.set('daily_report', pref.get('daily_report', '1') === '1' ? '0' : '1');
      break;
    case 'printweek':
    case 'printmonth': {
      const r = currentRest();
      const end = lastFinishedDay(r, Date.now());
      const e = new Date(end);
      const from = act === 'printweek' ? end - 6 * DAY_MS : new Date(e.getFullYear(), e.getMonth(), 1).getTime();
      const days = Math.round((end - from) / DAY_MS) + 1;
      toast('جاري تجهيز التقرير…');
      void printDailyReport(from, true, days, act === 'printweek' ? 'التقرير الأسبوعي' : 'التقرير الشهري').then((ok) => ok && toast('انطبع التقرير'));
      break;
    }
    case 'printreport': {
      // Always the last finished shift: before today's closing time that is yesterday's.
      const r = currentRest();
      const day = lastFinishedDay(r, Date.now());
      toast('جاري تجهيز التقرير…');
      void printDailyReport(day, true).then((ok) => ok && toast('انطبع التقرير'));
      break;
    }
    case 'testalert':
      state.alerts.unshift(sampleOrder());
      ringAlert();
      break;
    case 'testprint':
      printKitchen(sampleOrder());
      break;
    case 'refresh':
      void fetchOrders();
      void checkVersion();
      toast('جاري التحديث…');
      break;
    case 'perm':
      try {
        bridge()?.openPermission?.(String((el as HTMLElement).dataset.k || ''));
      } catch {
        // ignore
      }
      break;
    case 'logout':
      if (window.confirm('تسجيل الخروج من هذا الجهاز؟')) {
        void req('/api/auth/logout', { method: 'POST', headers: { 'x-csrf-token': csrf() } })
          .catch(() => null)
          .finally(() => {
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

function readStartParams() {
  const q = new URLSearchParams(location.search);
  const store = q.get('store');
  const rid = q.get('rid');
  if (store) {
    state.store = store;
    pref.set('store', store);
  }
  if (rid) {
    state.rid = rid;
    pref.set('rid', rid);
  }
  if (store || rid) history.replaceState(null, '', location.pathname);
  // the app always starts on menuplus.io: jump straight to the store's address we used last time
  const saved = pref.get('store_host', '');
  if (saved && location.hostname === 'menuplus.io' && /^[a-z0-9-]+\.menuplus\.io$/.test(saved)) {
    try {
      if (Number(sessionStorage.getItem('mp_pos_hops') || 0) < 2) {
        sessionStorage.setItem('mp_pos_hops', String(Number(sessionStorage.getItem('mp_pos_hops') || 0) + 1));
        location.replace(`https://${saved}/pos-lite?store=${encodeURIComponent(state.store)}&rid=${encodeURIComponent(state.rid)}`);
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

async function start() {
  if (readStartParams()) return;
  const t = document.createElement('div');
  t.id = 'pos-toast';
  t.className = 'pos-toast';
  document.body.appendChild(t);
  resetIdle();
  render();
  await loadCatalog().catch(() => null);
  render();
  await fetchOrders();
  void checkVersion();
  // 2s: memory-only «anything new?» check → fetch only when something changed.
  window.setInterval(() => void checkVersion(), 3000);
  // 10s: direct order check from the database (works even if the server runs several copies).
  window.setInterval(() => void fetchOrders(), 10_000);
  // refresh «قبل X» and the connection line
  window.setInterval(() => {
    render();
    tickCounters();
  }, 5000);
  // New version on the site → reload by itself (only when no popup is open), so the device never stays on old code.
  const myScript = (document.querySelector('script[type="module"][src*="/assets/"]') as HTMLScriptElement | null)?.src || '';
  const checkForUpdate = async () => {
    if (!myScript || state.alerts.length || state.pause || state.busy.size) return;
    try {
      const html = await (await req(`/pos-lite?v=${Date.now()}`, {}, 8000)).text();
      const m = html.match(/src="([^"]*\/assets\/pos-[^"]+\.js)"/);
      if (m && !myScript.endsWith(m[1])) location.reload();
    } catch {
      // try again later
    }
  };
  // New app versions are picked up within a minute, and right away when the device wakes / app reopens.
  window.setInterval(() => void checkForUpdate(), 60_000);
  window.setInterval(() => {
    void maybePrintDailyReport();
    maybePrintSubscriptionReminder();
  }, 60_000);
  window.setTimeout(() => void maybePrintDailyReport(), 15_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForUpdate();
      if (state.tab === 'settings') render();
    }
  });
  const wake = () => {
    if (document.visibilityState === 'visible') {
      void fetchOrders();
      void checkVersion();
    }
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
}

void start();


// ---------------------------------------------------------------------------
// End-of-day report: printed by itself one hour after closing time (once per day).

const DAY_MS = 86_400_000;
const WEEK_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function hmMin(v?: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Closing instant of the shift that starts on the local day beginning at dayStart (null = closed that day). */
function closingAt(r: Restaurant, dayStart: number): number | null {
  const h: any = (r as any).h || {};
  if (h.m === '24') return dayStart + DAY_MS;
  const weekly: any = (r as any).weeklyHours;
  let from: number | null = null;
  let to: number | null = null;
  if (weekly && Object.keys(weekly).length) {
    const cfg = weekly[WEEK_KEYS[new Date(dayStart).getDay()]];
    if (cfg) {
      if (!cfg.open) return null;
      from = hmMin(cfg.from || '09:00');
      to = hmMin(cfg.to || '23:59');
    }
  }
  if (from === null || to === null) {
    from = hmMin(h.f);
    to = hmMin(h.t);
  }
  if (from === null || to === null) return dayStart + DAY_MS;
  if (to === 23 * 60 + 59) to = 24 * 60;
  return dayStart + (to <= from ? to + 1440 : to) * 60_000;
}

async function collectDayOrders(rid: string, start: number, end: number): Promise<Order[]> {
  const out = new Map<string, Order>();
  for (let off = 0; off < 3000; off += 30) {
    const data = await getJson(ordersUrl(rid, off));
    const list = parseOrders(data, rid);
    list.forEach((o) => {
      const t = ts(o);
      if (t >= start && t < end) out.set(o.id, o);
    });
    if (list.length < 30 || list.every((o) => ts(o) < start)) break;
  }
  return Array.from(out.values());
}

async function printDailyReport(dayStart: number, force = false, days = 1, title = ''): Promise<boolean> {
  const r = currentRest();
  const rid = state.rid;
  if (!rid) return false;
  const cut = businessCutoffMinutes(r) * 60_000;
  const start = dayStart + cut;
  const orders = await collectDayOrders(rid, start, start + days * DAY_MS);
  const valid = orders.filter((o) => statusOf(o) !== 'cancelled');
  const counts = new Map<string, number>();
  valid.forEach((o) =>
    ((o.items || []) as any[]).forEach((it) => {
      const n = String(it.n || '').trim();
      if (n) counts.set(n, (counts.get(n) || 0) + (Number(it.q) || 1));
    })
  );
  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, qty]) => ({ name, qty }));
  const d = new Date(dayStart);
  const dmy = (x: Date) => `${x.getDate()}/${x.getMonth() + 1}/${x.getFullYear()}`;
  const last = new Date(dayStart + (days - 1) * DAY_MS + 3_600_000);
  const label = days > 1 ? `من ${dmy(d)} إلى ${dmy(last)}` : `${d.toLocaleDateString('ar-IQ', { weekday: 'long' })} ${dmy(d)}`;
  const png = dailyReportPng(r, label, title, {
    orders: valid.length,
    sales: valid.reduce((sum, o) => sum + (Number((o as any).tot ?? (o as any).total ?? 0) || 0), 0),
    cancelled: orders.length - valid.length,
    top,
  });
  const ok = printPng(png);
  if (!ok && force) toast('تعذرت الطباعة — تأكد من الطابعة والورق');
  if (ok && !force) {
    raiseNotice(
      title || 'تقرير نهاية الدوام',
      title ? `انطبع ${title}` : 'انطبع تقرير اليوم',
      `${valid.length} طلب · ${num(valid.reduce((sum, o) => sum + (Number((o as any).tot ?? (o as any).total ?? 0) || 0), 0))} ${cur()}`
    );
  }
  return ok;
}

let reportBusy = false;
async function maybePrintDailyReport(): Promise<void> {
  if (reportBusy || !state.rid || pref.get('daily_report', '1') !== '1') return;
  const r = currentRest();
  const now = Date.now();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const custom = hmMin(pref.get('report_time', '') || undefined);
  if (custom !== null) {
    // Fixed time every day; the report covers the business day that was running just before it.
    const due = today.getTime() + custom * 60_000;
    const cutMin = businessCutoffMinutes(r);
    void cutMin;
    const dayDate = new Date(lastFinishedDay(r, due));
    // The chosen time is part of the key: changing the time lets it print again at the new time.
    const key = `${state.rid}:${dayDate.toDateString()}:${pref.get('report_time', '')}`;
    if (now >= due && now < due + 5 * 60 * 60_000 && pref.get('daily_report_done', '') !== key) {
      reportBusy = true;
      try {
        if (await printDailyReport(dayDate.getTime())) {
          pref.set('daily_report_done', key);
          await printPeriodReports(dayDate.getTime());
        }
      } catch {
        // try again next minute
      } finally {
        reportBusy = false;
      }
    }
    return;
  }
  for (const delta of [-1, 0]) {
    const dayStart = today.getTime() + delta * DAY_MS;
    const close = closingAt(r, dayStart);
    if (close === null) continue;
    const due = close + 10 * 60_000;
    const key = `${state.rid}:${new Date(dayStart).toDateString()}`;
    if (now >= due && now < due + 5 * 60 * 60_000 && pref.get('daily_report_done', '') !== key) {
      reportBusy = true;
      try {
        if (await printDailyReport(dayStart)) {
          pref.set('daily_report_done', key);
          await printPeriodReports(dayStart);
        }
      } catch {
        // try again next minute
      } finally {
        reportBusy = false;
      }
      return;
    }
  }
}


// ---------------------------------------------------------------------------
// Subscription reminder: a slip 7, 3 and 1 day(s) before the MenuPlus subscription ends.

function maybePrintSubscriptionReminder(): void {
  if (!state.rid || new Date().getHours() < 10) return;
  const cur = currentRest();
  const main = (cur.parentRid ? state.rests.get(cur.parentRid) : null) || cur;
  if (main.id === 'demo' || (main as any).isDemoMenu) return;
  const end = String((main as any).e || '').slice(0, 10);
  const left = daysUntilSubscriptionEnd(end);
  if (left === null || ![7, 3, 1].includes(left)) return;
  const key = `sub_warn_${main.id}_${end}_${left}`;
  if (pref.get(key, '') === '1') return;
  if (printPng(subscriptionReminderPng(main, end, left))) {
    pref.set(key, '1');
    raiseNotice('تنبيه الاشتراك', left <= 1 ? 'اشتراكك ينتهي باچر' : `اشتراكك ينتهي بعد ${left} أيام`, `تاريخ الانتهاء ${end} — جدّد حتى ما يتوقف المنيو والطلبات`);
  }
}


document.addEventListener('change', (e) => {
  const el = e.target as HTMLSelectElement | null;
  if (!el || el.id !== 'pos-report-time') return;
  pref.set('report_time', el.value);
  toast(el.value ? `التقرير ينطبع كل يوم ${el.options[el.selectedIndex].text}` : 'التقرير ينطبع تلقائياً بعد السد بـ10 دقايق');
  render();
});

function fmt12(hm: string): string {
  const [h, m] = hm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'مساءً' : 'صباحاً'}`;
}

/** Start (local midnight) of the last business day whose closing time has passed by `at`. */
function lastFinishedDay(r: Restaurant, at: number): number {
  const d = businessDate(at, businessCutoffMinutes(r));
  d.setHours(0, 0, 0, 0);
  let day = d.getTime();
  for (let i = 0; i < 7; i++) {
    const close = closingAt(r, day);
    if (close !== null && close <= at) break;
    day -= DAY_MS;
  }
  return day;
}

/** After a day's report: Friday → weekly report (Sat–Fri); last day of the month → monthly report. */
async function printPeriodReports(dayStart: number): Promise<void> {
  const d = new Date(dayStart);
  if (d.getDay() === 5) {
    const from = new Date(d);
    from.setDate(from.getDate() - 6);
    from.setHours(0, 0, 0, 0);
    await new Promise((res) => setTimeout(res, 4000));
    await printDailyReport(from.getTime(), false, 7, 'التقرير الأسبوعي');
  }
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  if (next.getDate() === 1) {
    const from = new Date(d.getFullYear(), d.getMonth(), 1);
    const days = d.getDate();
    await new Promise((res) => setTimeout(res, 4000));
    await printDailyReport(from.getTime(), false, days, 'التقرير الشهري');
  }
}

/** Update «قبل X» texts in place — no full re-render, so weak devices stay smooth and typing/scroll are not disturbed. */
function tickCounters(): void {
  document.querySelectorAll<HTMLElement>('[data-ago]').forEach((el) => {
    const t = ago(Number(el.dataset.ago));
    if (el.textContent !== t) el.textContent = t;
  });
  document.querySelectorAll<HTMLElement>('[data-secs]').forEach((el) => {
    const t = String(Math.max(0, Math.round((Date.now() - Number(el.dataset.secs)) / 1000)));
    if (el.textContent !== t) el.textContent = t;
  });
}
