import React, { useCallback, useEffect, useState } from 'react';
import { getCsrfTokenFromCookie } from '../../utils/csrf';

// Error log: server crashes / failed requests and errors seen in visitors' browsers and the POS app.
type Row = { id: number; src: string; host: string; path: string; msg: string; detail: string | null; ua: string; n: number; first_at: number; last_at: number };

const SRC: Record<string, { label: string; color: string }> = {
  server: { label: 'السيرفر', color: '#ef4444' },
  browser: { label: 'متصفح زبون', color: '#f59e0b' },
  pos: { label: 'جهاز الكاشير', color: '#3b82f6' },
};

function when(t: number): string {
  const d = new Date(Number(t));
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  const rel = mins < 1 ? 'هسه' : mins < 60 ? `قبل ${mins} دقيقة` : mins < 1440 ? `قبل ${Math.floor(mins / 60)} ساعة` : `قبل ${Math.floor(mins / 1440)} يوم`;
  return `${rel} · ${d.getDate()}/${d.getMonth() + 1} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const AdminErrorLog: React.FC = () => {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState<'all' | 'server' | 'browser' | 'pos'>('all');
  const [open, setOpen] = useState<number | null>(null);

  const load = useCallback(async () => {
    setErr('');
    try {
      const r = await fetch('/api/admin/errors', { credentials: 'include', cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.error || 'تعذر التحميل');
      setRows(d.rows || []);
    } catch (e: any) {
      setErr(e?.message || 'تعذر التحميل');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const clear = async (id?: number) => {
    if (!id && !window.confirm('تمسح كل السجل؟')) return;
    await fetch('/api/admin/errors/clear', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json', 'x-csrf-token': getCsrfTokenFromCookie() },
      body: JSON.stringify(id ? { id } : {}),
    });
    void load();
  };

  const list = (rows || []).filter((r) => filter === 'all' || r.src === filter);
  const count = (s: string) => (rows || []).filter((r) => r.src === s).length;
  const btn = (on: boolean): React.CSSProperties => ({
    padding: '6px 12px', borderRadius: 999, border: '1px solid var(--line, #d1d5db)', fontWeight: 800, fontSize: 13,
    background: on ? 'var(--brand, #14b8a6)' : 'transparent', color: on ? '#fff' : 'inherit', cursor: 'pointer',
  });

  return (
    <div style={{ padding: 16, maxWidth: 900 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900, flex: 1 }}>سجل الأخطاء</h2>
        <button style={btn(false)} onClick={() => void load()}>تحديث</button>
        {!!rows?.length && <button style={{ ...btn(false), color: '#ef4444' }} onClick={() => void clear()}>مسح الكل</button>}
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 13, opacity: 0.75 }}>
        أخطاء السيرفر، وأخطاء صارت بمتصفحات الزباين، وبأجهزة الكاشير. نفس الخطأ ينحسب بسطر واحد ويّه عدد مرات تكراره.
      </p>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        <button style={btn(filter === 'all')} onClick={() => setFilter('all')}>الكل ({rows?.length || 0})</button>
        {Object.entries(SRC).map(([k, v]) => (
          <button key={k} style={btn(filter === k)} onClick={() => setFilter(k as any)}>{v.label} ({count(k)})</button>
        ))}
      </div>
      {err && <p style={{ color: '#ef4444', fontWeight: 800 }}>{err}</p>}
      {rows === null && !err && <p>جاري التحميل…</p>}
      {rows && !list.length && <p style={{ fontWeight: 800, opacity: 0.8 }}>✓ ما أكو أخطاء مسجلة.</p>}
      <div style={{ display: 'grid', gap: 8 }}>
        {list.map((r) => {
          const s = SRC[r.src] || { label: r.src, color: '#64748b' };
          return (
            <div key={r.id} style={{ border: '1px solid var(--line, #e5e7eb)', borderInlineStart: `4px solid ${s.color}`, borderRadius: 12, padding: '10px 12px', background: 'var(--card, transparent)' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12, fontWeight: 800 }}>
                <span style={{ color: s.color }}>{s.label}</span>
                <span style={{ opacity: 0.7 }}>{when(r.last_at)}</span>
                {r.n > 1 && <span style={{ background: s.color, color: '#fff', borderRadius: 999, padding: '1px 8px' }}>×{r.n}</span>}
                <span style={{ flex: 1 }} />
                <button style={{ ...btn(false), padding: '2px 10px', fontSize: 12 }} onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'إخفاء' : 'التفاصيل'}</button>
                <button style={{ ...btn(false), padding: '2px 10px', fontSize: 12 }} onClick={() => void clear(r.id)}>حذف</button>
              </div>
              <div style={{ marginTop: 6, fontWeight: 800, fontSize: 14, direction: 'ltr', textAlign: 'left', wordBreak: 'break-word' }}>{r.msg}</div>
              <div style={{ fontSize: 12, opacity: 0.7, direction: 'ltr', textAlign: 'left', wordBreak: 'break-all' }}>{r.host}{r.path}</div>
              {open === r.id && (
                <pre style={{ marginTop: 8, fontSize: 11, whiteSpace: 'pre-wrap', direction: 'ltr', textAlign: 'left', background: 'rgba(100,116,139,.12)', padding: 8, borderRadius: 8, maxHeight: 300, overflow: 'auto' }}>
                  {`أول مرة: ${when(r.first_at)}\n${r.ua ? `الجهاز: ${r.ua}\n` : ''}\n${r.detail || ''}`}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
