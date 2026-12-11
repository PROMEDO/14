/**
 * «تعديل الرئيسية» → المنيوات المميزة: the admin picks which registered menus appear in the
 * homepage grid, and in which order. Saved in settings/home.featured.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import { fetchAccountsApi, ManagedAccountRecord } from '../../utils/adminApi';
import { HomeSettings } from '../../types';

type Featured = NonNullable<HomeSettings['featured']>;

interface MenuOption {
  rid: string;
  name: string;
  slug: string;
  active: boolean;
}

const MAX_FEATURED = 12;

export const HomeFeaturedMenusEditor: React.FC<{
  value: Featured | undefined;
  onChange: (next: Featured) => void;
}> = ({ value, onChange }) => {
  const cfg: Featured = { enabled: value?.enabled !== false, title: value?.title || '', rids: value?.rids || [] };
  const [options, setOptions] = useState<MenuOption[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    fetchAccountsApi()
      .then(({ accounts }) => {
        if (!alive) return;
        const seen = new Set<string>();
        const list: MenuOption[] = [];
        for (const a of accounts as ManagedAccountRecord[]) {
          const rid = String(a.rid || '').trim();
          if (!rid || seen.has(rid)) continue;
          seen.add(rid);
          list.push({
            rid,
            name: String(a.restaurantName || a.projectName || a.name || rid),
            slug: String(a.slug || ''),
            active: a.restaurantActive !== false,
          });
        }
        list.sort((x, y) => x.name.localeCompare(y.name, 'ar'));
        setOptions(list);
      })
      .catch((err: unknown) => {
        if (alive) setLoadError(err instanceof Error ? err.message : 'تعذر تحميل المنيوات');
      });
    return () => {
      alive = false;
    };
  }, []);

  const byRid = useMemo(() => new Map((options || []).map((o) => [o.rid, o])), [options]);
  const selected = cfg.rids || [];
  const set = (patch: Partial<Featured>) => onChange({ ...cfg, ...patch });

  const toggle = (rid: string) => {
    if (selected.includes(rid)) set({ rids: selected.filter((r) => r !== rid) });
    else if (selected.length < MAX_FEATURED) set({ rids: [...selected, rid] });
  };
  const move = (idx: number, dir: -1 | 1) => {
    const next = [...selected];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    set({ rids: next });
  };

  const q = query.trim().toLowerCase();
  const filtered = (options || []).filter(
    (o) => !q || o.name.toLowerCase().includes(q) || o.slug.toLowerCase().includes(q)
  );

  return (
    <div className="mp-he-stage-body">
      <div className="mp-he-group">
        <div className="mp-he-group-head">
          <h3 className="mp-he-group-title">قسم المنيوات بالصفحة الرئيسية</h3>
        </div>
        <label className="f" style={{ display: 'flex', alignItems: 'center', gap: 10, flexDirection: 'row' }}>
          <input
            type="checkbox"
            checked={cfg.enabled !== false}
            onChange={(e) => set({ enabled: e.target.checked })}
            style={{ width: 18, height: 18 }}
          />
          <span>إظهار القسم</span>
        </label>
        <label className="f">
          عنوان القسم (عربي)
          <input
            value={cfg.title || ''}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="مطاعم ومتاجر على منيو بلس"
          />
        </label>
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
          تظهر فقط المنيوات المفعّلة. المنيو الموقوف يختفي من الرئيسية تلقائياً. الحد {MAX_FEATURED} منيو.
        </p>
      </div>

      <div className="mp-he-group">
        <div className="mp-he-group-head">
          <h3 className="mp-he-group-title">
            المختارة ({selected.length}/{MAX_FEATURED})
          </h3>
        </div>
        {selected.length === 0 ? (
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            ما اخترت أي منيو بعد. اختار من القائمة تحت.
          </p>
        ) : (
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
            {selected.map((rid, i) => {
              const o = byRid.get(rid);
              return (
                <li
                  key={rid}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 12,
                    border: '1px solid var(--line)',
                  }}
                >
                  <b style={{ width: 22, textAlign: 'center' }}>{i + 1}</b>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {o ? o.name : rid}
                    {o && !o.active ? <span className="muted"> · موقوف</span> : null}
                  </span>
                  <button type="button" className="btn s" aria-label="لفوق" disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn s"
                    aria-label="لجوه"
                    disabled={i === selected.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button type="button" className="btn s" aria-label="شيل" onClick={() => toggle(rid)}>
                    <X size={15} />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div className="mp-he-group">
        <div className="mp-he-group-head">
          <h3 className="mp-he-group-title">كل المنيوات المسجلة</h3>
        </div>
        <label className="f" style={{ position: 'relative' }}>
          <span className="sr-only">بحث</span>
          <Search size={16} style={{ position: 'absolute', insetInlineStart: 12, top: 14, opacity: 0.5 }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث بالاسم أو الرابط"
            style={{ paddingInlineStart: 36 }}
          />
        </label>
        {loadError ? <p style={{ color: '#ef4444', fontSize: 13 }}>{loadError}</p> : null}
        {options === null && !loadError ? <p className="muted">جاري التحميل...</p> : null}
        <div style={{ display: 'grid', gap: 6, maxHeight: 420, overflowY: 'auto' }} data-lenis-prevent>
          {filtered.map((o) => {
            const on = selected.includes(o.rid);
            return (
              <label
                key={o.rid}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '9px 10px',
                  borderRadius: 12,
                  border: `1px solid ${on ? 'var(--brand, #0F766E)' : 'var(--line)'}`,
                  cursor: on || selected.length < MAX_FEATURED ? 'pointer' : 'not-allowed',
                  opacity: o.active ? 1 : 0.55,
                }}
              >
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && selected.length >= MAX_FEATURED}
                  onChange={() => toggle(o.rid)}
                  style={{ width: 18, height: 18 }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: 'block' }}>{o.name}</b>
                  <span className="muted" dir="ltr" style={{ fontSize: 12 }}>
                    menuplus.io/{o.slug || o.rid}
                  </span>
                </span>
                {!o.active ? <span className="muted" style={{ fontSize: 12 }}>موقوف</span> : null}
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
};
