/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// «العرض» tab of the admin database page: read-only browsing of every table
// as friendly cards, with search, paging and a detail sheet. Nothing here can
// change or delete data.

import { useNavState } from '../../utils/navHistory';
import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Copy, Eye, Loader2, Search, X } from 'lucide-react';
import {
  fetchAdminDatabaseTableRowsApi,
  type AdminDbOverviewResponse,
  type AdminDbTableName,
  type AdminDbTableRowItem,
} from '../../utils/adminApi';

const TABLES: Array<{ id: AdminDbTableName; label: string; icon: string }> = [
  { id: 'restaurants', label: 'المتاجر والمطاعم', icon: '🏪' },
  { id: 'menu_items', label: 'أصناف المنيو', icon: '🍔' },
  { id: 'menu_categories', label: 'أقسام المنيو', icon: '🗂️' },
  { id: 'orders', label: 'الطلبات', icon: '🧾' },
  { id: 'accounts', label: 'الحسابات والموظفون', icon: '👤' },
  { id: 'change_logs', label: 'سجل التغييرات', icon: '📝' },
  { id: 'telegram_links', label: 'ربط تيليجرام', icon: '✈️' },
  { id: 'app_kv', label: 'الإعدادات التكميلية', icon: '⚙️' },
];

const LIMIT = 24;

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));
const money = (v: unknown, cur?: unknown): string => {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return '';
  return `${n.toLocaleString('en-US')} ${str(cur) || 'د.ع'}`;
};
const when = (v: unknown): string => {
  const n = Number(v);
  const t = Number.isFinite(n) && n > 0 ? n : Date.parse(str(v));
  if (!t || !Number.isFinite(t)) return '';
  return new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const ORDER_STATUS: Record<string, string> = {
  new: 'جديد',
  pending: 'بالانتظار',
  accepted: 'مقبول',
  preparing: 'قيد التحضير',
  ready: 'جاهز',
  delivering: 'بالتوصيل',
  completed: 'مكتمل',
  done: 'مكتمل',
  cancelled: 'ملغي',
  canceled: 'ملغي',
  rejected: 'مرفوض',
};

interface CardView {
  title: string;
  sub?: string;
  img?: string;
  badges: Array<{ text: string; tone?: 'ok' | 'bad' | 'warn' | 'info' }>;
  facts: Array<[string, string]>;
  link?: string;
}

function toCard(table: AdminDbTableName, row: AdminDbTableRowItem): CardView {
  const r = row.raw || {};
  switch (table) {
    case 'restaurants': {
      const slug = str(r.slug || r.subdomain || row.id);
      const exp = str(r.e || r.expiresAt);
      const expired = exp && exp < new Date().toISOString().slice(0, 10);
      return {
        title: str(r.n || r.name) || row.id,
        sub: slug ? `/${slug}` : undefined,
        img: str(r.logo) || undefined,
        badges: [
          r.deleted === true
            ? { text: 'محذوف', tone: 'bad' }
            : r.a === 0
            ? { text: 'موقوف', tone: 'warn' }
            : expired
            ? { text: 'منتهي', tone: 'warn' }
            : { text: 'فعّال', tone: 'ok' },
          ...(r.parentRid ? [{ text: 'فرع', tone: 'info' as const }] : []),
          ...(r.isDemoMenu ? [{ text: 'تجريبي', tone: 'info' as const }] : []),
        ],
        facts: [
          ['الباقة', str(r.planName || r.plan || r.p)],
          ['ينتهي', exp],
          ['النوع', str(r.projectType || r.type)],
          ['أُنشئ', when(r.createdAt || r.ca)],
        ],
        link: slug ? `/${slug}` : undefined,
      };
    }
    case 'menu_items':
      return {
        title: str(r.n) || row.id,
        sub: str(r.d).slice(0, 90) || undefined,
        img: str(r.img || r.image) || undefined,
        badges: [r.available === false || r.hidden === true ? { text: 'مخفي', tone: 'warn' } : { text: 'متوفر', tone: 'ok' }],
        facts: [
          ['السعر', money(r.pr)],
          ['القسم', str(r.cat)],
          ['المطعم', str(r.rid)],
        ],
      };
    case 'menu_categories':
      return {
        title: str(r.n) || row.id,
        img: str(r.img || r.image) || undefined,
        badges: [r.published === false ? { text: 'مخفي', tone: 'warn' } : { text: 'ظاهر', tone: 'ok' }],
        facts: [
          ['الترتيب', str(r.o)],
          ['المطعم', str(r.rid)],
        ],
      };
    case 'orders': {
      const st = str(r.st || r.status || 'new');
      return {
        title: `طلب #${str(r.orderNumber || r.seq || row.id)}`,
        sub: str(r.cn || r.name) || undefined,
        badges: [
          {
            text: ORDER_STATUS[st] || st,
            tone: /cancel|reject/.test(st) ? 'bad' : /complete|done/.test(st) ? 'ok' : 'info',
          },
          ...(r.type || r.ot ? [{ text: str(r.type || r.ot), tone: 'info' as const }] : []),
        ],
        facts: [
          ['المجموع', money(r.tot ?? r.total)],
          ['الوقت', when(r.at || r.createdAt)],
          ['المطعم', str(r.rid)],
        ],
      };
    }
    case 'accounts':
      return {
        title: str(r.n || r.name) || row.id,
        sub: str(r.email) || undefined,
        badges: [
          r.admin === true || r.r === 'owner' ? { text: 'إدارة', tone: 'info' } : { text: str(r.r || r.role || 'حساب'), tone: 'info' },
          r.active === false ? { text: 'موقوف', tone: 'warn' } : { text: 'فعّال', tone: 'ok' },
        ],
        facts: [
          ['المطعم', str(r.rid)],
          ['أُنشئ', when(r.createdAt || r.ca)],
        ],
      };
    case 'change_logs':
      return {
        title: str(r.action) || row.id,
        sub: str(r.details).slice(0, 120) || undefined,
        badges: [{ text: str(r.entityType || r.type || 'system'), tone: 'info' }],
        facts: [
          ['بواسطة', str(r.actor)],
          ['الوقت', when(r.at)],
        ],
      };
    case 'telegram_links':
      return {
        title: str(r.username ? `@${r.username}` : r.firstName || row.id),
        badges: [{ text: 'مربوط', tone: 'ok' }],
        facts: [
          ['Chat', str(r.chatId)],
          ['منذ', when(r.linkedAt)],
        ],
      };
    default:
      return {
        title: row.id,
        sub: JSON.stringify(r).slice(0, 110),
        badges: [{ text: row.id.split('/')[0] || 'kv', tone: 'info' }],
        facts: [],
      };
  }
}

/** Turns a record into readable key/value lines (nested objects shown compact). */
function flatFacts(raw: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(raw).map(([k, v]) => {
    if (v && typeof v === 'object') {
      const j = JSON.stringify(v);
      return [k, j.length > 400 ? `${j.slice(0, 400)}…` : j];
    }
    return [k, str(v)];
  });
}

export const DbBrowsePanel: React.FC<{
  overview: AdminDbOverviewResponse | null;
  showToast: (m: string) => void;
}> = ({ overview, showToast }) => {
  const [table, setTable] = useNavState<AdminDbTableName>('dbb:table', 'restaurants');
  const [query, setQuery] = useNavState<string>('dbb:query', '');
  const [applied, setApplied] = useNavState<string>('dbb:applied', '');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<AdminDbTableRowItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<AdminDbTableRowItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchAdminDatabaseTableRowsApi(table, { page, limit: LIMIT, search: applied });
      setRows(res.rows || []);
      setTotal(res.total || 0);
    } catch (err) {
      setRows([]);
      setTotal(0);
      setError(err instanceof Error ? err.message : 'تعذر تحميل البيانات');
    } finally {
      setLoading(false);
    }
  }, [table, page, applied]);

  useEffect(() => {
    void load();
  }, [load]);

  const pages = Math.max(1, Math.ceil(total / LIMIT));
  const countOf = (id: AdminDbTableName) => overview?.tables.find((t) => t.tableName === id)?.rowCount;

  return (
    <div className="mp-dbb">
      <div className="mp-dbb-tables" role="tablist" aria-label="الجداول">
        {TABLES.map((t) => {
          const c = countOf(t.id);
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={table === t.id}
              className={`mp-dbb-chip${table === t.id ? ' is-active' : ''}`}
              onClick={() => {
                setTable(t.id);
                setPage(1);
                setApplied('');
                setQuery('');
              }}
            >
              <span aria-hidden="true">{t.icon}</span>
              <span>{t.label}</span>
              {c !== undefined && <b className="tabular-nums">{c.toLocaleString('en-US')}</b>}
            </button>
          );
        })}
      </div>

      <form
        className="mp-dbb-search"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setApplied(query.trim());
        }}
      >
        <Search size={16} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="ابحث بالاسم، الرقم، المعرّف…" />
        {applied && (
          <button
            type="button"
            className="mp-dbb-clear"
            aria-label="مسح البحث"
            onClick={() => {
              setQuery('');
              setApplied('');
              setPage(1);
            }}
          >
            <X size={14} />
          </button>
        )}
        <button type="submit" className="btn s p">
          بحث
        </button>
      </form>

      <div className="mp-dbb-meta">
        <span>
          <Eye size={14} /> للقراءة فقط — ما ينعدل ولا ينحذف شي من هنا
        </span>
        <span className="tabular-nums">{total.toLocaleString('en-US')} سجل</span>
      </div>

      {error && <div className="mp-dbs-alert">{error}</div>}

      {loading && rows.length === 0 ? (
        <div className="mp-dbs-empty">
          <Loader2 size={16} className="animate-spin" />
          <span>جارٍ التحميل…</span>
        </div>
      ) : rows.length === 0 ? (
        <div className="mp-dbs-empty">ما أكو سجلات {applied ? 'تطابق البحث' : 'بهذا الجدول'}.</div>
      ) : (
        <div className={`mp-dbb-grid${loading ? ' is-loading' : ''}`}>
          {rows.map((row, i) => {
            const c = toCard(table, row);
            return (
              <motion.button
                key={row.id}
                type="button"
                className="mp-dbb-card"
                onClick={() => setOpen(row)}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, delay: Math.min(i, 12) * 0.02 }}
              >
                <div className="mp-dbb-card-top">
                  {c.img ? (
                    <img src={c.img} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="mp-dbb-card-ico" aria-hidden="true">
                      {TABLES.find((t) => t.id === table)?.icon}
                    </span>
                  )}
                  <div className="mp-dbb-card-text">
                    <div className="mp-dbb-card-title">{c.title}</div>
                    {c.sub && <div className="mp-dbb-card-sub">{c.sub}</div>}
                  </div>
                </div>
                <div className="mp-dbb-badges">
                  {c.badges
                    .filter((b) => b.text)
                    .map((b, bi) => (
                      <span key={bi} className={`mp-dbb-badge is-${b.tone || 'info'}`}>
                        {b.text}
                      </span>
                    ))}
                </div>
                {c.facts.some(([, v]) => v) && (
                  <dl className="mp-dbb-facts">
                    {c.facts
                      .filter(([, v]) => v)
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                  </dl>
                )}
              </motion.button>
            );
          })}
        </div>
      )}

      {pages > 1 && (
        <div className="mp-dbb-pager">
          <button type="button" className="btn s" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
            السابق
          </button>
          <span className="tabular-nums">
            {page} / {pages}
          </span>
          <button type="button" className="btn s" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
            التالي
          </button>
        </div>
      )}

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                className="mp-act-backdrop"
                onClick={() => setOpen(null)}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <motion.div
                  className="mp-modal-card mp-dbb-sheet"
                  dir="rtl"
                  role="dialog"
                  aria-modal="true"
                  onClick={(e) => e.stopPropagation()}
                  initial={{ y: 24, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 24, opacity: 0 }}
                >
                  <div className="mp-dbb-sheet-head">
                    <div>
                      <div className="mp-dbb-card-title">{toCard(table, open).title}</div>
                      <code dir="ltr">{open.id}</code>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {toCard(table, open).link && (
                        <a className="btn s" href={toCard(table, open).link} target="_blank" rel="noreferrer">
                          فتح المنيو
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn s"
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(JSON.stringify(open.raw, null, 2))
                            .then(() => showToast('تم نسخ البيانات'))
                            .catch(() => showToast('تعذر النسخ'));
                        }}
                      >
                        <Copy size={14} />
                        <span>نسخ</span>
                      </button>
                      <button type="button" className="btn s" onClick={() => setOpen(null)} aria-label="إغلاق">
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                  <dl className="mp-dbb-detail">
                    {flatFacts(open.raw || {}).map(([k, v]) => (
                      <div key={k}>
                        <dt dir="ltr">{k}</dt>
                        <dd>{v || '—'}</dd>
                      </div>
                    ))}
                  </dl>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
