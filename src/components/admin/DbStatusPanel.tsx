/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// «الحالة» tab of the admin database page: live charts fed by
// /api/admin/database/live (one sample every 5 s, last 10 minutes) plus the
// heavier /overview (table sizes, errors) refreshed every minute.

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Cpu,
  Database,
  Gauge,
  Globe2,
  Loader2,
  RefreshCw,
  Server,
  Sparkles,
  Timer,
  Zap,
} from 'lucide-react';
import {
  fetchAdminDatabaseLiveApi,
  type AdminDbOverviewResponse,
  type AdminDbTableName,
  type DbLiveResponse,
  type DbLiveSample,
} from '../../utils/adminApi';

interface Props {
  overview: AdminDbOverviewResponse | null;
  loadingOverview: boolean;
  reconnecting: boolean;
  onRefreshOverview: () => void;
  onReconnect: () => void;
  onCleanup: () => void;
  onOpenTable: (t: AdminDbTableName) => void;
}

const LIVE_POLL_MS = 5000;
const OVERVIEW_POLL_MS = 60000;

const fmtBytes = (b: number): string => {
  const n = Number(b || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
};
const fmtNum = (n: number): string => Math.round(n).toLocaleString('en-US');
const fmtClock = (t: number): string =>
  new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtUptime = (sec: number): string => {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} يوم ${h} ساعة`;
  if (h > 0) return `${h} ساعة ${m} دقيقة`;
  return `${m} دقيقة`;
};

/** Smoothly counts to the new value. */
const CountUp: React.FC<{ value: number; decimals?: number }> = ({ value, decimals = 0 }) => {
  const [shown, setShown] = useState(value);
  const fromRef = useRef(value);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) {
      setShown(value);
      return;
    }
    const from = fromRef.current;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 700);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(from + (value - from) * eased);
      if (p < 1) raf = requestAnimationFrame(step);
      else fromRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, reduce]);
  return <span className="tabular-nums">{shown.toFixed(decimals).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}</span>;
};

/** Path for a line through the points (0..w, 0..h, y up). */
function linePath(vals: number[], w: number, h: number, max: number): string {
  if (vals.length === 0) return '';
  const stepX = vals.length > 1 ? w / (vals.length - 1) : w;
  return vals
    .map((v, i) => {
      const x = i * stepX;
      const y = h - (Math.max(0, v) / (max || 1)) * h;
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

const Sparkline: React.FC<{ vals: number[]; color: string }> = ({ vals, color }) => {
  const w = 120;
  const h = 34;
  const max = Math.max(1, ...vals) * 1.15;
  const d = linePath(vals, w, h, max);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mp-dbs-spark" preserveAspectRatio="none" aria-hidden="true">
      {d && (
        <>
          <path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity={0.14} />
          <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
};

interface SeriesDef {
  key: keyof DbLiveSample;
  label: string;
  color: string;
}

/** Main live chart: several series over the last 10 minutes, with a hover read-out. */
const LiveChart: React.FC<{ samples: DbLiveSample[]; series: SeriesDef[]; unit: string; height?: number }> = ({
  samples,
  series,
  unit,
  height = 190,
}) => {
  const w = 600;
  const h = height;
  const [hover, setHover] = useState<number | null>(null);
  const max = useMemo(() => {
    let m = 1;
    for (const s of samples) for (const def of series) m = Math.max(m, Number(s[def.key] || 0));
    return niceCeil(m * 1.1);
  }, [samples, series]);
  const stepX = samples.length > 1 ? w / (samples.length - 1) : w;
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left) / rect.width;
    const idx = Math.round(rel * (samples.length - 1));
    setHover(Math.max(0, Math.min(samples.length - 1, idx)));
  };
  const hs = hover != null ? samples[hover] : null;
  return (
    <div className="mp-dbs-chart">
      <div className="mp-dbs-legend">
        {series.map((d) => (
          <span key={String(d.key)}>
            <i style={{ background: d.color }} />
            {d.label}
            <b className="tabular-nums">{fmtNum(Number((hs || samples[samples.length - 1] || {})[d.key] || 0))}</b>
          </span>
        ))}
        <em>{hs ? fmtClock(hs.t) : 'الآن'}</em>
      </div>
      <div className="mp-dbs-chart-box">
        <div className="mp-dbs-yaxis" aria-hidden="true">
          <span>{fmtNum(max)}</span>
          <span>{fmtNum(max / 2)}</span>
          <span>0</span>
        </div>
        <svg
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          className="mp-dbs-chart-svg"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={series.map((s) => s.label).join('، ')}
        >
          {[0.25, 0.5, 0.75].map((g) => (
            <line key={g} x1={0} x2={w} y1={h * g} y2={h * g} className="mp-dbs-grid" />
          ))}
          {series.map((def) => {
            const vals = samples.map((s) => Number(s[def.key] || 0));
            const d = linePath(vals, w, h, max);
            if (!d) return null;
            return (
              <g key={String(def.key)}>
                <path d={`${d} L${w},${h} L0,${h} Z`} fill={def.color} opacity={0.1} className="mp-dbs-area" />
                <path d={d} fill="none" stroke={def.color} strokeWidth={2.4} strokeLinejoin="round" className="mp-dbs-line" />
              </g>
            );
          })}
          {samples.length > 0 && (
            <circle
              cx={(samples.length - 1) * stepX}
              cy={h - (Number(samples[samples.length - 1][series[0].key] || 0) / max) * h}
              r={4.5}
              fill={series[0].color}
              className="mp-dbs-live-dot"
            />
          )}
          {hover != null && (
            <line x1={hover * stepX} x2={hover * stepX} y1={0} y2={h} className="mp-dbs-cursor" />
          )}
        </svg>
      </div>
      <div className="mp-dbs-xaxis" aria-hidden="true">
        <span>{samples[0] ? fmtClock(samples[0].t) : ''}</span>
        <span>{unit}</span>
        <span>{samples.length ? fmtClock(samples[samples.length - 1].t) : ''}</span>
      </div>
    </div>
  );
};

function niceCeil(n: number): number {
  if (n <= 5) return 5;
  const p = Math.pow(10, Math.floor(Math.log10(n)));
  const f = n / p;
  const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * p;
}

/** Half-circle gauge with an animated needle-like arc. */
const RadialGauge: React.FC<{ value: number; max: number; label: string; sub: string; color: string }> = ({
  value,
  max,
  label,
  sub,
  color,
}) => {
  const pct = Math.max(0, Math.min(1, max > 0 ? value / max : 0));
  const r = 46;
  const len = Math.PI * r;
  return (
    <div className="mp-dbs-gauge">
      <svg viewBox="0 0 120 70" aria-hidden="true">
        <path d="M14,62 A46,46 0 0 1 106,62" className="mp-dbs-gauge-track" />
        <motion.path
          d="M14,62 A46,46 0 0 1 106,62"
          fill="none"
          stroke={color}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={len}
          initial={{ strokeDashoffset: len }}
          animate={{ strokeDashoffset: len * (1 - pct) }}
          transition={{ duration: 0.9, ease: 'easeOut' }}
        />
      </svg>
      <div className="mp-dbs-gauge-val tabular-nums">{Math.round(pct * 100)}%</div>
      <div className="mp-dbs-gauge-label">{label}</div>
      <div className="mp-dbs-gauge-sub">{sub}</div>
    </div>
  );
};

export const DbStatusPanel: React.FC<Props> = ({
  overview,
  loadingOverview,
  reconnecting,
  onRefreshOverview,
  onReconnect,
  onCleanup,
  onOpenTable,
}) => {
  const [live, setLive] = useState<DbLiveResponse | null>(null);
  const [liveError, setLiveError] = useState('');
  const [chartTab, setChartTab] = useState<'traffic' | 'latency' | 'server'>('traffic');

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const r = await fetchAdminDatabaseLiveApi();
        if (alive) {
          setLive(r);
          setLiveError('');
        }
      } catch (err) {
        if (alive) setLiveError(err instanceof Error ? err.message : 'تعذر قراءة المؤشرات الحية');
      }
    };
    void load();
    const t = window.setInterval(load, LIVE_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      onRefreshOverview();
    }, OVERVIEW_POLL_MS);
    return () => window.clearInterval(t);
  }, [onRefreshOverview]);

  const samples = live?.samples || [];
  const last = samples[samples.length - 1];
  const series = (k: keyof DbLiveSample) => samples.map((s) => Number(s[k] || 0));
  const connected = Boolean(overview?.connected);
  const errorsInWindow = samples.reduce((a, s) => a + s.failed + s.errors5xx, 0);
  const slowInWindow = samples.reduce((a, s) => a + s.slow, 0);

  // Overall health: green / amber / red with a plain reason.
  const health = useMemo(() => {
    if (overview && !overview.connected) return { level: 'bad', text: 'MySQL غير متصل — الموقع يشتغل على الذاكرة الاحتياطية' };
    if (!last) return { level: 'wait', text: 'جارٍ جمع القراءات الأولى…' };
    if (last.poolQueued > 2 || (last.pingMs ?? 0) > 400 || errorsInWindow > 10)
      return { level: 'bad', text: 'ضغط عالي أو أخطاء كثيرة بآخر 10 دقائق' };
    if ((last.pingMs ?? 0) > 150 || last.loopLagMs > 80 || errorsInWindow > 0 || slowInWindow > 5)
      return { level: 'warn', text: 'يشتغل، بس أكو بطء أو أخطاء قليلة' };
    return { level: 'ok', text: 'كل شي يشتغل بشكل طبيعي' };
  }, [overview, last, errorsInWindow, slowInWindow]);

  const tables = overview?.tables || [];
  const maxRows = Math.max(1, ...tables.map((t) => t.rowCount));
  const totalBytes = tables.reduce((a, t) => a + t.totalBytes, 0);
  const totalRows = tables.reduce((a, t) => a + t.rowCount, 0);

  const TABLE_COLORS = ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16'];

  return (
    <div className="mp-dbs">
      {/* Health hero */}
      <motion.section
        className={`mp-dbs-hero is-${health.level}`}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        <div className="mp-dbs-hero-main">
          <span className="mp-dbs-pulse" aria-hidden="true">
            <i />
          </span>
          <div>
            <div className="mp-dbs-hero-title">
              {overview ? (connected ? 'متصل بقاعدة بيانات MySQL' : 'الذاكرة الاحتياطية') : 'جارٍ الفحص…'}
            </div>
            <div className="mp-dbs-hero-sub">{health.text}</div>
            {overview && (
              <div className="mp-dbs-hero-meta" dir="ltr">
                {overview.database || '—'} · {overview.strategy}
              </div>
            )}
          </div>
        </div>
        <div className="mp-dbs-hero-side">
          <div className="mp-dbs-hero-chip">
            <Timer size={14} />
            <span>زمن الاستجابة</span>
            <b className="tabular-nums">{last?.pingMs != null ? `${last.pingMs} ms` : '—'}</b>
          </div>
          <div className="mp-dbs-hero-chip">
            <Server size={14} />
            <span>شغّال منذ</span>
            <b>{live ? fmtUptime(live.uptimeSec) : '—'}</b>
          </div>
        </div>
        <div className="mp-dbs-hero-actions">
          <button type="button" className="btn s" onClick={onRefreshOverview} disabled={loadingOverview}>
            <RefreshCw size={14} className={loadingOverview ? 'animate-spin' : ''} />
            <span>تحديث</span>
          </button>
          <button type="button" className="btn s" onClick={onCleanup}>
            <Sparkles size={14} />
            <span>تنظيف قاعدة البيانات</span>
          </button>
          <button type="button" className="btn s p" onClick={onReconnect} disabled={reconnecting}>
            {reconnecting ? <Loader2 size={14} className="animate-spin" /> : <Database size={14} />}
            <span>{reconnecting ? 'جارٍ الفحص…' : 'فحص وإعادة ربط MySQL'}</span>
          </button>
        </div>
      </motion.section>

      {liveError && (
        <div className="mp-dbs-alert">
          <AlertTriangle size={15} />
          <span>{liveError}</span>
        </div>
      )}

      {/* KPI cards with sparklines */}
      <div className="mp-dbs-kpis">
        {[
          { icon: Globe2, label: 'طلبات الموقع / دقيقة', val: last?.reqPerMin || 0, key: 'reqPerMin' as const, color: '#3b82f6' },
          { icon: Database, label: 'استعلامات قاعدة البيانات / دقيقة', val: last?.qPerMin || 0, key: 'qPerMin' as const, color: '#10b981' },
          { icon: Zap, label: 'متوسط زمن الاستعلام (ms)', val: last?.avgQueryMs || 0, key: 'avgQueryMs' as const, color: '#f59e0b', dec: 1 },
          { icon: Cpu, label: 'ذاكرة السيرفر (MB)', val: last?.heapMb || 0, key: 'heapMb' as const, color: '#8b5cf6', dec: 1 },
        ].map((k, i) => (
          <motion.div
            key={k.key}
            className="mp-dbs-kpi"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.05 * i }}
          >
            <div className="mp-dbs-kpi-top">
              <span className="mp-dbs-kpi-ico" style={{ color: k.color, background: `${k.color}1f` }}>
                <k.icon size={15} />
              </span>
              <span className="mp-dbs-kpi-label">{k.label}</span>
            </div>
            <div className="mp-dbs-kpi-val">
              <CountUp value={k.val} decimals={k.dec || 0} />
            </div>
            <Sparkline vals={series(k.key)} color={k.color} />
          </motion.div>
        ))}
      </div>

      {/* Main live chart */}
      <section className="mp-dbs-card">
        <div className="mp-dbs-card-head">
          <div className="mp-dbs-card-title">
            <Activity size={16} />
            <span>المؤشرات الحية — آخر 10 دقائق</span>
            <span className="mp-dbs-live-badge">
              <i /> مباشر
            </span>
          </div>
          <div className="mp-seg mp-dbs-seg" role="tablist" aria-label="نوع المخطط">
            {(
              [
                ['traffic', 'الضغط'],
                ['latency', 'السرعة'],
                ['server', 'السيرفر'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={chartTab === id}
                className={`mp-seg-btn${chartTab === id ? ' is-active' : ''}`}
                onClick={() => setChartTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {samples.length < 2 ? (
          <div className="mp-dbs-empty">
            <Loader2 size={16} className="animate-spin" />
            <span>المخطط يبدأ يرسم خلال ثواني…</span>
          </div>
        ) : chartTab === 'traffic' ? (
          <LiveChart
            samples={samples}
            unit="بالدقيقة"
            series={[
              { key: 'reqPerMin', label: 'طلبات الموقع', color: '#3b82f6' },
              { key: 'qPerMin', label: 'استعلامات MySQL', color: '#10b981' },
            ]}
          />
        ) : chartTab === 'latency' ? (
          <LiveChart
            samples={samples}
            unit="ميلي ثانية"
            series={[
              { key: 'pingMs', label: 'زمن الاستجابة', color: '#f59e0b' },
              { key: 'avgQueryMs', label: 'متوسط الاستعلام', color: '#ef4444' },
            ]}
          />
        ) : (
          <LiveChart
            samples={samples}
            unit="ميغابايت / ميلي ثانية"
            series={[
              { key: 'heapMb', label: 'ذاكرة التشغيل', color: '#8b5cf6' },
              { key: 'loopLagMs', label: 'تأخير المعالج', color: '#06b6d4' },
            ]}
          />
        )}
      </section>

      <div className="mp-dbs-two">
        {/* Gauges */}
        <section className="mp-dbs-card">
          <div className="mp-dbs-card-head">
            <div className="mp-dbs-card-title">
              <Gauge size={16} />
              <span>الاستهلاك الآن</span>
            </div>
          </div>
          <div className="mp-dbs-gauges">
            <RadialGauge
              value={last?.poolActive || 0}
              max={last?.poolLimit || overview?.pool.connectionLimit || 10}
              label="اتصالات قاعدة البيانات"
              sub={`${last?.poolActive ?? 0} شغّالة من ${last?.poolLimit ?? overview?.pool.connectionLimit ?? 10}${last?.poolQueued ? ` · ${last.poolQueued} بالانتظار` : ''}`}
              color="#10b981"
            />
            <RadialGauge
              value={last?.heapMb || 0}
              max={Math.max(last?.rssMb || 0, 1)}
              label="ذاكرة التشغيل"
              sub={`${last?.heapMb ?? 0} من ${last?.rssMb ?? 0} MB`}
              color="#8b5cf6"
            />
            <RadialGauge
              value={Math.min(last?.loopLagMs || 0, 200)}
              max={200}
              label="انشغال المعالج"
              sub={`تأخير ${last?.loopLagMs ?? 0} ms`}
              color={(last?.loopLagMs || 0) > 80 ? '#ef4444' : '#06b6d4'}
            />
          </div>
        </section>

        {/* Errors & slow over time */}
        <section className="mp-dbs-card">
          <div className="mp-dbs-card-head">
            <div className="mp-dbs-card-title">
              <AlertTriangle size={16} />
              <span>الأخطاء والبطء — آخر 10 دقائق</span>
            </div>
          </div>
          <div className="mp-dbs-bars" aria-label="الأخطاء والبطء">
            {errorsInWindow + slowInWindow === 0 && <div className="mp-dbs-bars-ok">ما أكو أخطاء ولا بطء ✅</div>}
            {samples.map((s) => {
              const err = s.failed + s.errors5xx;
              const peak = Math.max(1, ...samples.map((x) => x.failed + x.errors5xx + x.slow));
              return (
                <div key={s.t} className="mp-dbs-bar" title={`${fmtClock(s.t)} — أخطاء ${err} · بطيء ${s.slow}`}>
                  <motion.i
                    className="is-slow"
                    initial={{ height: 0 }}
                    animate={{ height: `${(s.slow / peak) * 100}%` }}
                  />
                  <motion.i
                    className="is-err"
                    initial={{ height: 0 }}
                    animate={{ height: `${(err / peak) * 100}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mp-dbs-bars-foot">
            <span>
              <i className="is-err" /> أخطاء: <b className="tabular-nums">{errorsInWindow}</b>
            </span>
            <span>
              <i className="is-slow" /> استعلامات بطيئة: <b className="tabular-nums">{slowInWindow}</b>
            </span>
            {overview && (
              <span>
                منذ التشغيل: <b className="tabular-nums">{fmtNum(overview.metrics.totalQueries)}</b> استعلام
              </span>
            )}
          </div>
        </section>
      </div>

      {/* Tables */}
      <section className="mp-dbs-card">
        <div className="mp-dbs-card-head">
          <div className="mp-dbs-card-title">
            <Database size={16} />
            <span>الجداول</span>
          </div>
          <div className="mp-dbs-card-note">
            {fmtNum(totalRows)} سجل · {fmtBytes(totalBytes)}
          </div>
        </div>
        {totalBytes > 0 && (
          <div className="mp-dbs-stack" aria-hidden="true">
            {tables.map((t, i) => (
              <motion.i
                key={t.tableName}
                style={{ background: TABLE_COLORS[i % TABLE_COLORS.length] }}
                initial={{ width: 0 }}
                animate={{ width: `${(t.totalBytes / totalBytes) * 100}%` }}
                transition={{ duration: 0.8, delay: 0.04 * i }}
              />
            ))}
          </div>
        )}
        <div className="mp-dbs-tables">
          {tables.map((t, i) => (
            <button key={t.tableName} type="button" className="mp-dbs-trow" onClick={() => onOpenTable(t.tableName)}>
              <span className="mp-dbs-tdot" style={{ background: TABLE_COLORS[i % TABLE_COLORS.length] }} />
              <span className="mp-dbs-tname">
                {t.labelAr}
                <small dir="ltr">{t.tableName}</small>
              </span>
              <span className="mp-dbs-tbar">
                <motion.i
                  style={{ background: TABLE_COLORS[i % TABLE_COLORS.length] }}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(2, (t.rowCount / maxRows) * 100)}%` }}
                  transition={{ duration: 0.7, delay: 0.04 * i }}
                />
              </span>
              <span className="mp-dbs-tnum tabular-nums">{fmtNum(t.rowCount)}</span>
              <span className="mp-dbs-tsize tabular-nums">{fmtBytes(t.totalBytes)}</span>
            </button>
          ))}
          {tables.length === 0 && (
            <div className="mp-dbs-empty">
              <Loader2 size={16} className="animate-spin" />
              <span>جارٍ قراءة الجداول…</span>
            </div>
          )}
        </div>
      </section>

      {/* Recent errors */}
      {overview && (
        <section className="mp-dbs-card">
          <div className="mp-dbs-card-head">
            <div className="mp-dbs-card-title">
              <AlertTriangle size={16} />
              <span>آخر أخطاء قاعدة البيانات</span>
            </div>
          </div>
          {!overview.connected && overview.hostingerFixHint && <div className="mp-dbs-alert">{overview.hostingerFixHint}</div>}
          {overview.recentErrors.length === 0 ? (
            <div className="mp-dbs-ok-line">ما أكو أخطاء مسجلة مؤخراً ✅</div>
          ) : (
            <div className="mp-dbs-errors">
              {overview.recentErrors.slice(0, 8).map((ev, idx) => (
                <div key={`${ev.at}_${idx}`} className="mp-dbs-err">
                  <div>
                    <strong>{ev.context}</strong>
                    <span>{new Date(ev.at).toLocaleString('en-GB')}</span>
                  </div>
                  <code dir="ltr">{ev.message}</code>
                </div>
              ))}
            </div>
          )}
          {overview.idleDrops && overview.idleDrops.count > 0 && (
            <div className="mp-dbs-note">
              خادم قاعدة البيانات سكّر {overview.idleDrops.count} اتصال واكف بدون شغل. هذا طبيعي وما يأثر على الطلبات أو الحفظ.
            </div>
          )}
        </section>
      )}

      {live && (
        <div className="mp-dbs-foot" dir="ltr">
          Node {live.node} · PID {live.pid} · sample every {Math.round(live.sampleMs / 1000)}s
        </div>
      )}
    </div>
  );
};
