/**
 * Daily sales report for restaurant owners on Telegram.
 *
 * Sent 30 minutes after the restaurant's closing time (from its working hours),
 * or at midnight when it works 24h / has no schedule. Times are Iraq time (UTC+3).
 * Covers the 24 hours that end at closing time, compared with the 24 hours before.
 */

const IRAQ_OFFSET_MS = 3 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const REPORT_DELAY_MS = 30 * 60 * 1000;
/** If the server was down at send time, still send up to this long after. */
export const REPORT_GRACE_MS = 3 * HOUR;

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

type Rec = Record<string, any>;

export interface ReportDue {
  dayKey: string; // YYYY-MM-DD (Iraq) of the business day
  windowEnd: number; // closing instant (ms)
  sendAt: number;
}

function parseHm(v: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 24 || mi > 59) return null;
  return h * 60 + mi;
}

/** UTC ms of 00:00 Iraq time for the Iraq calendar day containing `ms`, shifted by `deltaDays`. */
function iraqMidnight(ms: number, deltaDays = 0): number {
  const local = ms + IRAQ_OFFSET_MS;
  const d = new Date(local);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + deltaDays) - IRAQ_OFFSET_MS;
}

export function iraqDayKey(ms: number): string {
  return new Date(ms + IRAQ_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Closing instant of the business day that starts on the Iraq day beginning at `dayStart`,
 * or null when the restaurant is closed that day. `mode24` → midnight at the end of the day.
 */
export function closingInstant(rest: Rec, dayStart: number): number | null {
  const h = rest.h || {};
  if (h.m === '24') return dayStart + DAY;
  const weekday = new Date(dayStart + IRAQ_OFFSET_MS).getUTCDay();
  const weekly = rest.weeklyHours && typeof rest.weeklyHours === 'object' ? rest.weeklyHours : null;
  let from: number | null = null;
  let to: number | null = null;
  if (weekly && Object.keys(weekly).length > 0) {
    const cfg = weekly[DAY_KEYS[weekday]];
    if (cfg) {
      if (!cfg.open) return null;
      from = parseHm(cfg.from || '09:00');
      to = parseHm(cfg.to || '23:59');
    }
  }
  if (from === null || to === null) {
    from = parseHm(h.f);
    to = parseHm(h.t);
  }
  if (from === null || to === null) return dayStart + DAY; // no schedule → midnight
  if (to === 23 * 60 + 59) to = 24 * 60;
  const closeMin = to <= from ? to + 24 * 60 : to; // overnight shift closes next day
  return dayStart + closeMin * 60 * 1000;
}

/** The report that should go out now (if any). */
export function findDueReport(rest: Rec, now: number): ReportDue | null {
  for (const delta of [-1, 0, -2]) {
    const dayStart = iraqMidnight(now, delta);
    const close = closingInstant(rest, dayStart);
    if (close === null) continue;
    const sendAt = close + REPORT_DELAY_MS;
    if (now >= sendAt && now < sendAt + REPORT_GRACE_MS) {
      return { dayKey: iraqDayKey(dayStart + HOUR), windowEnd: close, sendAt };
    }
  }
  return null;
}

function orderMs(o: Rec): number {
  const raw = Number(o.at);
  if (Number.isFinite(raw) && raw > 0) return raw < 1e12 ? raw * 1000 : raw;
  const p = o.createdAt ? Date.parse(String(o.createdAt)) : NaN;
  return Number.isFinite(p) ? p : 0;
}

const isCancelled = (o: Rec) => o.st === 'cancelled' || o.status === 'cancelled';

function normPhone(raw: unknown): string {
  let d = String(raw || '').replace(/[^\d]/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('964')) d = '0' + d.slice(3);
  if (d.length === 10 && d.startsWith('7')) d = '0' + d;
  return d;
}

export interface DaySummary {
  orders: number;
  cancelled: number;
  sales: number;
  avg: number;
  types: { delivery: number; pickup: number; table: number };
  topItems: Array<{ name: string; qty: number }>;
  newCustomers: number;
  byRid: Map<string, { orders: number; sales: number }>;
}

export function summarize(orders: Rec[], start: number, end: number, firstSeenByPhone?: Map<string, number>): DaySummary {
  const inWin = orders.filter((o) => {
    const t = orderMs(o);
    return t >= start && t < end;
  });
  const valid = inWin.filter((o) => !isCancelled(o));
  const sales = valid.reduce((s, o) => s + (Number(o.tot || o.total || 0) || 0), 0);
  const types = { delivery: 0, pickup: 0, table: 0 };
  const items = new Map<string, number>();
  const byRid = new Map<string, { orders: number; sales: number }>();
  const phones = new Set<string>();
  for (const o of valid) {
    const t = String(o.type || o.cu?.orderType || 'delivery');
    if (t === 'table') types.table += 1;
    else if (t === 'pickup') types.pickup += 1;
    else types.delivery += 1;
    for (const it of Array.isArray(o.items) ? o.items : []) {
      const n = String(it?.n || '').trim();
      if (n) items.set(n, (items.get(n) || 0) + (Number(it?.q) || 1));
    }
    const rid = String(o.rid || '');
    const b = byRid.get(rid) || { orders: 0, sales: 0 };
    b.orders += 1;
    b.sales += Number(o.tot || o.total || 0) || 0;
    byRid.set(rid, b);
    const ph = normPhone(o.phone || o.cu?.ph);
    if (ph) phones.add(ph);
  }
  let newCustomers = 0;
  if (firstSeenByPhone) {
    for (const ph of phones) {
      const first = firstSeenByPhone.get(ph);
      if (first !== undefined && first >= start) newCustomers += 1;
    }
  }
  const topItems = Array.from(items.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, qty]) => ({ name, qty }));
  return {
    orders: valid.length,
    cancelled: inWin.length - valid.length,
    sales,
    avg: valid.length ? sales / valid.length : 0,
    types,
    topItems,
    newCustomers,
    byRid,
  };
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

function delta(cur: number, prev: number): string {
  if (prev <= 0) return cur > 0 ? ' (أمس: 0)' : '';
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return ' (نفس أمس)';
  return pct > 0 ? ` (▲ ${pct}% عن أمس)` : ` (▼ ${Math.abs(pct)}% عن أمس)`;
}

function arDate(dayKey: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  try {
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('ar-IQ-u-nu-latn', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
  } catch {
    return dayKey;
  }
}

export function formatDailyReport(opts: {
  restName: string;
  currency: string;
  dayKey: string;
  today: DaySummary;
  yesterday: DaySummary;
  branchNames?: Map<string, string>;
}): string {
  const { restName, currency, dayKey, today, yesterday, branchNames } = opts;
  const lines: string[] = [];
  lines.push(`📊 <b>تقرير اليوم — ${esc(restName)}</b>`);
  lines.push(`📅 ${esc(arDate(dayKey))}`);
  lines.push('');
  if (today.orders === 0) {
    lines.push('ما وصلت طلبات اليوم.');
    if (yesterday.orders > 0) lines.push(`أمس: ${fmt(yesterday.orders)} طلب بـ ${fmt(yesterday.sales)} ${esc(currency)}`);
    if (today.cancelled > 0) lines.push(`❌ ملغية: ${fmt(today.cancelled)}`);
    return lines.join('\n');
  }
  lines.push(`💰 المبيعات: <b>${fmt(today.sales)} ${esc(currency)}</b>${delta(today.sales, yesterday.sales)}`);
  lines.push(`🧾 الطلبات: <b>${fmt(today.orders)}</b>${delta(today.orders, yesterday.orders)}`);
  lines.push(`💵 معدل الطلب: ${fmt(today.avg)} ${esc(currency)}`);
  if (today.cancelled > 0) lines.push(`❌ ملغية: ${fmt(today.cancelled)}`);
  const typeParts: string[] = [];
  if (today.types.delivery) typeParts.push(`🚚 توصيل ${fmt(today.types.delivery)}`);
  if (today.types.pickup) typeParts.push(`🛍 استلام ${fmt(today.types.pickup)}`);
  if (today.types.table) typeParts.push(`🍽 صالة ${fmt(today.types.table)}`);
  if (typeParts.length) lines.push(typeParts.join(' · '));
  if (today.topItems.length) {
    lines.push('');
    lines.push('🏆 <b>الأكثر طلباً</b>');
    const medals = ['🥇', '🥈', '🥉'];
    today.topItems.forEach((it, i) => lines.push(`${medals[i]} ${esc(it.name)} — ${fmt(it.qty)}`));
  }
  if (today.newCustomers > 0) {
    lines.push('');
    lines.push(`👥 زبائن جدد اليوم: ${fmt(today.newCustomers)}`);
  }
  if (branchNames && today.byRid.size > 1) {
    lines.push('');
    lines.push('🏪 <b>حسب الفرع</b>');
    for (const [rid, b] of Array.from(today.byRid.entries()).sort((a, c) => c[1].sales - a[1].sales)) {
      lines.push(`• ${esc(branchNames.get(rid) || rid)}: ${fmt(b.orders)} طلب — ${fmt(b.sales)} ${esc(currency)}`);
    }
  }
  return lines.join('\n');
}

export interface DailyReportDeps {
  now: number;
  restaurants: Rec[];
  /** Plan check: is the daily report allowed for this restaurant? */
  isAllowed: (rest: Rec) => boolean;
  loadOrders: () => Promise<Rec[]>;
  getLastSent: (rid: string) => Promise<string | null>;
  setLastSent: (rid: string, dayKey: string) => Promise<void>;
  send: (rest: Rec, text: string) => Promise<{ sent: boolean; reason?: string }>;
}

/** One pass: send every report that is due. Returns how many were sent. */
export async function runDailyReports(deps: DailyReportDeps): Promise<number> {
  const { now, restaurants } = deps;
  const todayIraq = iraqDayKey(now);
  const due: Array<{ rest: Rec; rid: string; info: ReportDue }> = [];
  for (const rest of restaurants) {
    const rid = String(rest?.id || '').trim();
    if (!rid) continue;
    if (rest.parentRid) continue; // branches are reported inside the main restaurant
    if (rest.isDemoMenu || rest.dailyReportEnabled === false) continue;
    if (rest.telegramNotificationsEnabled === false) continue;
    if (!String(rest.telegramChatId || '').trim()) continue; // only owners who linked Telegram
    const exp = String(rest.e || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(exp) && exp < todayIraq) continue; // expired subscription
    if (!deps.isAllowed(rest)) continue;
    const info = findDueReport(rest, now);
    if (!info) continue;
    const last = await deps.getLastSent(rid).catch(() => null);
    if (last === info.dayKey) continue;
    due.push({ rest, rid, info });
  }
  if (due.length === 0) return 0;

  const allOrders = await deps.loadOrders();
  let sent = 0;
  for (const { rest, rid, info } of due) {
    const family = new Set<string>([rid]);
    const branchNames = new Map<string, string>([[rid, String(rest.branchName || 'الفرع الرئيسي')]]);
    for (const r of restaurants) {
      if (String(r?.parentRid || '') === rid && r?.id) {
        family.add(String(r.id));
        branchNames.set(String(r.id), String(r.branchName || r.n || r.id));
      }
    }
    const orders = allOrders.filter((o) => family.has(String(o?.rid || '')));
    const firstSeen = new Map<string, number>();
    for (const o of orders) {
      if (isCancelled(o)) continue;
      const ph = normPhone(o.phone || o.cu?.ph);
      const t = orderMs(o);
      if (!ph || !t) continue;
      const prev = firstSeen.get(ph);
      if (prev === undefined || t < prev) firstSeen.set(ph, t);
    }
    const end = info.windowEnd;
    const today = summarize(orders, end - DAY, end, firstSeen);
    const yesterday = summarize(orders, end - 2 * DAY, end - DAY);
    const text = formatDailyReport({
      restName: String(rest.n || ''),
      currency: String(rest.currency || 'د.ع'),
      dayKey: info.dayKey,
      today,
      yesterday,
      branchNames: family.size > 1 ? branchNames : undefined,
    });
    const res = await deps.send(rest, text).catch((err) => ({
      sent: false,
      reason: err instanceof Error ? err.message : 'error',
    }));
    if (res.sent) {
      sent += 1;
      await deps.setLastSent(rid, info.dayKey).catch(() => {});
    } else if (res.reason === 'no_chat_id' || res.reason === 'store_notifications_disabled') {
      // nothing to retry today
      await deps.setLastSent(rid, info.dayKey).catch(() => {});
    } else {
      console.warn(`[DailyReport] ${rid} not sent: ${res.reason || 'unknown'}`);
    }
  }
  return sent;
}
