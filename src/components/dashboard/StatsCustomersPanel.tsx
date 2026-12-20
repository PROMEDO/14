/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Customers log inside the dashboard statistics: every customer built from the
 * restaurant's orders (by phone), with segments, search, sort and a customer page.
 */

import { localPhone } from '../../utils/localPhone';
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crown, MessageCircle, Phone, Search, Sparkles, UserMinus, Users, Repeat, X } from 'lucide-react';
import type { Order } from '../../types';
import { formatNumber, waLink } from '../../utils/storage';
import { useNavState } from '../../utils/navHistory';
import '../../styles/stats-customers.css';

type Segment = 'all' | 'new' | 'regular' | 'vip' | 'inactive';
type SortKey = 'spent' | 'orders' | 'recent' | 'oldest';

const DAY = 24 * 60 * 60 * 1000;
const NEW_DAYS = 30;
const INACTIVE_DAYS = 30;
const REGULAR_MIN = 3;
const LOCALE = 'ar-IQ-u-nu-latn';

export interface CustomerRecord {
  key: string;
  name: string;
  phone: string;
  orders: Order[]; // newest first, includes cancelled
  count: number; // non-cancelled
  spent: number;
  avg: number;
  first: number;
  last: number;
  favItem: string;
  favItemQty: number;
  tags: Array<'new' | 'regular' | 'vip' | 'inactive'>;
}

function orderMs(o: Order): number {
  const raw = Number(o.at);
  if (Number.isFinite(raw) && raw > 0) return raw < 1e12 ? raw * 1000 : raw;
  const p = o.createdAt ? Date.parse(String(o.createdAt)) : NaN;
  return Number.isFinite(p) ? p : 0;
}

const isCancelled = (o: Order) => o.st === 'cancelled' || o.status === 'cancelled';

export function normalizePhone(raw: unknown): string {
  let d = String(raw || '').replace(/[^\d]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('964')) d = '0' + d.slice(3);
  if (d.length === 10 && d.startsWith('7')) d = '0' + d;
  return d;
}

export function buildCustomers(orders: Order[], now = Date.now()): CustomerRecord[] {
  const map = new Map<string, { name: string; phone: string; orders: Order[] }>();
  for (const o of orders) {
    const phone = normalizePhone(o.phone || o.cu?.ph);
    const name = String(o.name || o.cu?.n || '').trim();
    if (!phone && !name) continue;
    const key = phone ? `p:${phone}` : `n:${name.toLowerCase()}`;
    let g = map.get(key);
    if (!g) {
      g = { name, phone, orders: [] };
      map.set(key, g);
    }
    g.orders.push(o);
  }
  const list: CustomerRecord[] = [];
  for (const [key, g] of map) {
    g.orders.sort((a, b) => orderMs(b) - orderMs(a));
    const valid = g.orders.filter((o) => !isCancelled(o));
    const spent = valid.reduce((s, o) => s + (Number(o.tot || o.total || 0) || 0), 0);
    const times = g.orders.map(orderMs).filter((t) => t > 0);
    const first = times.length ? Math.min(...times) : 0;
    const last = times.length ? Math.max(...times) : 0;
    const itemQty = new Map<string, number>();
    for (const o of valid) {
      for (const it of o.items || []) {
        const n = String(it.n || '').trim();
        if (n) itemQty.set(n, (itemQty.get(n) || 0) + (Number(it.q) || 1));
      }
    }
    let favItem = '';
    let favItemQty = 0;
    for (const [n, q] of itemQty) {
      if (q > favItemQty) {
        favItem = n;
        favItemQty = q;
      }
    }
    // most recent non-empty name wins
    const name = g.orders.map((o) => String(o.name || o.cu?.n || '').trim()).find(Boolean) || g.name;
    list.push({
      key,
      name,
      phone: g.phone,
      orders: g.orders,
      count: valid.length,
      spent,
      avg: valid.length ? spent / valid.length : 0,
      first,
      last,
      favItem,
      favItemQty,
      tags: [],
    });
  }
  // VIP = top 10% by spend among customers with 2+ orders (at least one VIP when any qualify).
  const ranked = list.filter((c) => c.count >= 2).sort((a, b) => b.spent - a.spent);
  const vipCount = ranked.length ? Math.max(1, Math.ceil(ranked.length * 0.1)) : 0;
  const vipKeys = new Set(ranked.slice(0, vipCount).map((c) => c.key));
  for (const c of list) {
    if (vipKeys.has(c.key)) c.tags.push('vip');
    if (c.count >= REGULAR_MIN) c.tags.push('regular');
    if (c.first && now - c.first <= NEW_DAYS * DAY) c.tags.push('new');
    if (c.last && now - c.last > INACTIVE_DAYS * DAY) c.tags.push('inactive');
  }
  return list;
}

const TAG_META: Record<CustomerRecord['tags'][number], { label: string; cls: string }> = {
  vip: { label: 'VIP', cls: 'is-vip' },
  regular: { label: 'دائم', cls: 'is-regular' },
  new: { label: 'جديد', cls: 'is-new' },
  inactive: { label: 'منقطع', cls: 'is-inactive' },
};

function relDays(ms: number, now: number): string {
  if (!ms) return '—';
  const d = Math.floor((now - ms) / DAY);
  if (d <= 0) return 'اليوم';
  if (d === 1) return 'أمس';
  if (d < 30) return `قبل ${d} يوم`;
  const m = Math.floor(d / 30);
  if (m < 12) return `قبل ${m} شهر`;
  return `قبل ${Math.floor(m / 12)} سنة`;
}

function fmtDate(ms: number): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleDateString(LOCALE, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return new Date(ms).toLocaleDateString();
  }
}

function statusLabel(o: Order): { text: string; color: string } {
  const raw = String(o.st || o.status || 'new').toLowerCase();
  if (raw === 'completed') return { text: 'مكتمل', color: '#10b981' };
  if (raw === 'cancelled') return { text: 'ملغي', color: '#ef4444' };
  if (raw === 'preparing') return { text: 'قيد التجهيز', color: '#f59e0b' };
  if (raw === 'ready') return { text: 'جاهز', color: '#3b82f6' };
  if (raw === 'delivering') return { text: 'قيد التوصيل', color: '#8b5cf6' };
  return { text: 'جديد', color: '#ea580c' };
}

function typeLabel(o: Order, isStore: boolean): string {
  const t = o.type || o.cu?.orderType || 'delivery';
  if (t === 'table') return isStore ? 'داخل المعرض' : 'طاولة';
  if (t === 'pickup') return 'استلام';
  return 'توصيل';
}

const PAGE = 20;

export const StatsCustomersPanel: React.FC<{
  orders: Order[];
  currency: string;
  restName: string;
  isStore: boolean;
  loading?: boolean;
}> = ({ orders, currency, restName, isStore, loading }) => {
  const [now] = useState(() => Date.now());
  const customers = useMemo(() => buildCustomers(orders, now), [orders, now]);
  const [query, setQuery] = useNavState<string>('customers:q', '');
  const [segment, setSegment] = useNavState<Segment>('customers:seg', 'all');
  const [sort, setSort] = useNavState<SortKey>('customers:sort', 'spent');
  const [shown, setShown] = useNavState<number>('customers:shown', PAGE);
  const [openKey, setOpenKey] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = { all: customers.length, new: 0, regular: 0, vip: 0, inactive: 0 };
    for (const x of customers) for (const t of x.tags) c[t] += 1;
    return c;
  }, [customers]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qDigits = normalizePhone(q) || q.replace(/[^\d]/g, '');
    let arr = customers.filter((c) => (segment === 'all' ? true : c.tags.includes(segment)));
    if (q) {
      arr = arr.filter(
        (c) => c.name.toLowerCase().includes(q) || (qDigits && c.phone.includes(qDigits))
      );
    }
    const sorted = [...arr];
    if (sort === 'spent') sorted.sort((a, b) => b.spent - a.spent || b.count - a.count);
    else if (sort === 'orders') sorted.sort((a, b) => b.count - a.count || b.spent - a.spent);
    else if (sort === 'recent') sorted.sort((a, b) => b.last - a.last);
    else sorted.sort((a, b) => a.last - b.last);
    return sorted;
  }, [customers, query, segment, sort]);

  useEffect(() => {
    // keep "show more" sane when filters change
    if (shown > PAGE && shown > list.length + PAGE) setShown(PAGE);
  }, [list.length, shown, setShown]);

  const open = openKey ? customers.find((c) => c.key === openKey) || null : null;
  const repeatRate = customers.length
    ? Math.round((customers.filter((c) => c.count >= 2).length / customers.length) * 100)
    : 0;

  const segOpts: Array<{ id: Segment; label: string; Icon: React.ComponentType<{ size?: number }> }> = [
    { id: 'all', label: 'الكل', Icon: Users },
    { id: 'vip', label: 'VIP', Icon: Crown },
    { id: 'regular', label: 'دائمين', Icon: Repeat },
    { id: 'new', label: 'جدد', Icon: Sparkles },
    { id: 'inactive', label: 'منقطعين', Icon: UserMinus },
  ];

  return (
    <div className="mp-cust">
      <div className="mp-cust-kpis">
        <div className="mp-cust-kpi">
          <span className="mp-cust-kpi-label">كل الزبائن</span>
          <strong className="tabular-nums">{formatNumber(counts.all)}</strong>
        </div>
        <div className="mp-cust-kpi">
          <span className="mp-cust-kpi-label">رجعوا يطلبون</span>
          <strong className="tabular-nums">{repeatRate}%</strong>
        </div>
        <div className="mp-cust-kpi">
          <span className="mp-cust-kpi-label">جدد (30 يوم)</span>
          <strong className="tabular-nums">{formatNumber(counts.new)}</strong>
        </div>
        <div className="mp-cust-kpi">
          <span className="mp-cust-kpi-label">منقطعين</span>
          <strong className="tabular-nums">{formatNumber(counts.inactive)}</strong>
        </div>
      </div>

      <div className="mp-stats-panel mp-cust-panel">
        <div className="mp-cust-head">
          <h2 className="mp-stats-panel-title">سجل الزبائن</h2>
          {loading && <span className="mp-cust-loading">جاري تحميل كل الطلبات…</span>}
        </div>

        <label className="mp-cust-search">
          <Search size={16} />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE);
            }}
            placeholder="ابحث بالاسم أو الرقم"
            aria-label="ابحث عن زبون"
          />
        </label>

        <div className="mp-cust-segs" role="tablist" aria-label="تصنيف الزبائن">
          {segOpts.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={segment === id}
              className={`mp-cust-seg ${segment === id ? 'active' : ''}`}
              onClick={() => {
                setSegment(id);
                setShown(PAGE);
              }}
            >
              <Icon size={14} />
              <span>{label}</span>
              <span className="mp-cust-seg-count tabular-nums">{formatNumber(counts[id])}</span>
            </button>
          ))}
        </div>

        <div className="mp-cust-sort">
          <span>ترتيب:</span>
          {(
            [
              ['spent', 'الأكثر صرفاً'],
              ['orders', 'الأكثر طلباً'],
              ['recent', 'آخر طلب'],
              ['oldest', 'الأقدم غياباً'],
            ] as Array<[SortKey, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`mp-stats-quick-chip ${sort === id ? 'active' : ''}`}
              onClick={() => setSort(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {list.length === 0 ? (
          <div className="mp-cust-empty">
            {customers.length === 0 ? 'بعد ما أكو زبائن. أول ما توصلك طلبات يبين هنا سجل كل زبون.' : 'ماكو زبائن بهذا البحث أو التصنيف.'}
          </div>
        ) : (
          <div className="mp-cust-list">
            {list.slice(0, shown).map((c, idx) => (
              <button
                key={c.key}
                type="button"
                className="mp-cust-row"
                onClick={() => setOpenKey(c.key)}
              >
                <span className="mp-cust-rank tabular-nums">{idx + 1}</span>
                <span className="mp-cust-main">
                  <span className="mp-cust-name">
                    {c.name || 'بدون اسم'}
                    {c.tags.map((t) => (
                      <span key={t} className={`mp-cust-tag ${TAG_META[t].cls}`}>
                        {TAG_META[t].label}
                      </span>
                    ))}
                  </span>
                  <span className="mp-cust-sub">
                    {c.phone ? <span dir="ltr" className="tabular-nums">{localPhone(c.phone)}</span> : <span>بدون رقم</span>}
                    <span>· آخر طلب {relDays(c.last, now)}</span>
                  </span>
                </span>
                <span className="mp-cust-nums">
                  <strong className="tabular-nums">
                    {formatNumber(c.spent)} <small>{currency}</small>
                  </strong>
                  <span className="tabular-nums">{formatNumber(c.count)} طلب</span>
                </span>
              </button>
            ))}
            {list.length > shown && (
              <button type="button" className="mp-stats-quick-chip mp-cust-more" onClick={() => setShown(shown + PAGE)}>
                عرض المزيد ({formatNumber(list.length - shown)})
              </button>
            )}
          </div>
        )}
      </div>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <CustomerSheet
            c={open}
            now={now}
            currency={currency}
            restName={restName}
            isStore={isStore}
            onClose={() => setOpenKey(null)}
          />,
          document.body
        )}
    </div>
  );
};

const CustomerSheet: React.FC<{
  c: CustomerRecord;
  now: number;
  currency: string;
  restName: string;
  isStore: boolean;
  onClose: () => void;
}> = ({ c, now, currency, restName, isStore, onClose }) => {
  const [showAll, setShowAll] = useState(false);

  // spend per month, last 6 months
  const months = useMemo(() => {
    const out: Array<{ key: string; label: string; value: number }> = [];
    const d = new Date(now);
    for (let i = 5; i >= 0; i -= 1) {
      const m = new Date(d.getFullYear(), d.getMonth() - i, 1);
      const key = `${m.getFullYear()}-${m.getMonth()}`;
      let label = '';
      try {
        label = m.toLocaleDateString(LOCALE, { month: 'short' });
      } catch {
        label = String(m.getMonth() + 1);
      }
      out.push({ key, label, value: 0 });
    }
    for (const o of c.orders) {
      if (isCancelled(o)) continue;
      const t = orderMs(o);
      if (!t) continue;
      const m = new Date(t);
      const slot = out.find((x) => x.key === `${m.getFullYear()}-${m.getMonth()}`);
      if (slot) slot.value += Number(o.tot || o.total || 0) || 0;
    }
    return out;
  }, [c, now]);
  const maxMonth = Math.max(1, ...months.map((m) => m.value));
  const orders = showAll ? c.orders : c.orders.slice(0, 15);

  return (
    <div className="mp-order-modal-overlay" dir="rtl" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`الزبون ${c.name || c.phone}`}
        className="mp-od-sheet mp-cust-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mp-cust-sheet-head">
          <div>
            <h3>
              {c.name || 'بدون اسم'}
              {c.tags.map((t) => (
                <span key={t} className={`mp-cust-tag ${TAG_META[t].cls}`}>
                  {TAG_META[t].label}
                </span>
              ))}
            </h3>
            {c.phone && (
              <div className="mp-cust-sheet-phone tabular-nums" dir="ltr">
                {localPhone(c.phone)}
              </div>
            )}
          </div>
          <button type="button" className="mp-cust-close" aria-label="إغلاق" data-mp-close onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="mp-od-body mp-cust-sheet-body">
          {c.phone && (
            <div className="mp-cust-actions">
              <a
                className="mp-od-action-btn is-wa"
                href={waLink(c.phone, `مرحباً ${c.name || ''}، معك ${restName}`)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={14} />
                <span>واتساب</span>
              </a>
              <a className="mp-od-action-btn" href={`tel:${c.phone}`}>
                <Phone size={14} />
                <span>اتصال</span>
              </a>
            </div>
          )}

          <div className="mp-cust-facts">
            <div>
              <span>الطلبات</span>
              <strong className="tabular-nums">{formatNumber(c.count)}</strong>
            </div>
            <div>
              <span>مجموع الصرف</span>
              <strong className="tabular-nums">
                {formatNumber(c.spent)} <small>{currency}</small>
              </strong>
            </div>
            <div>
              <span>معدل الطلب</span>
              <strong className="tabular-nums">
                {formatNumber(Math.round(c.avg))} <small>{currency}</small>
              </strong>
            </div>
            <div>
              <span>أول طلب</span>
              <strong>{fmtDate(c.first)}</strong>
            </div>
            <div>
              <span>آخر طلب</span>
              <strong>{relDays(c.last, now)}</strong>
            </div>
            <div>
              <span>أكثر صنف يطلبه</span>
              <strong>{c.favItem ? `${c.favItem} (${formatNumber(c.favItemQty)})` : '—'}</strong>
            </div>
          </div>

          <div className="mp-cust-chart-title">الصرف آخر 6 أشهر</div>
          <div className="mp-cust-chart" role="img" aria-label="مخطط الصرف الشهري">
            {months.map((m) => (
              <div key={m.key} className="mp-cust-bar-col" title={`${m.label}: ${formatNumber(m.value)} ${currency}`}>
                <span className="mp-cust-bar-val tabular-nums">{m.value ? formatNumber(Math.round(m.value / 1000)) + 'k' : ''}</span>
                <span className="mp-cust-bar" style={{ height: `max(3px, calc((100% - 36px) * ${(m.value / maxMonth).toFixed(4)}))`, opacity: m.value ? 1 : 0.25 }} />
                <span className="mp-cust-bar-label">{m.label}</span>
              </div>
            ))}
          </div>

          <div className="mp-cust-chart-title">كل الطلبات ({formatNumber(c.orders.length)})</div>
          <div className="mp-cust-orders">
            {orders.map((o) => {
              const st = statusLabel(o);
              const seq = o.orderSeq || o.seq;
              return (
                <div key={o.id} className="mp-cust-order">
                  <div className="mp-cust-order-top">
                    <strong className="tabular-nums">{seq ? `#${seq}` : `#${String(o.id).slice(-6).toUpperCase()}`}</strong>
                    <span className="mp-cust-order-st" style={{ color: st.color }}>
                      {st.text}
                    </span>
                    <span className="mp-cust-order-tot tabular-nums">
                      {formatNumber(o.tot || o.total || 0)} {currency}
                    </span>
                  </div>
                  <div className="mp-cust-order-sub">
                    {fmtDate(orderMs(o))} · {typeLabel(o, isStore)} ·{' '}
                    {(o.items || [])
                      .slice(0, 4)
                      .map((it) => `${it.q}× ${it.n}`)
                      .join('، ')}
                    {(o.items || []).length > 4 ? '…' : ''}
                  </div>
                </div>
              );
            })}
            {c.orders.length > 15 && !showAll && (
              <button type="button" className="mp-stats-quick-chip mp-cust-more" onClick={() => setShowAll(true)}>
                عرض كل الطلبات
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
