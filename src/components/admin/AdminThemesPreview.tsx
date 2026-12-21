import React, { useState } from 'react';

// Every menu theme side by side on a phone-sized frame, for spotting layout problems fast.
// Uses ?mp_theme=<shape> on the real menu: visual only, nothing is saved.
const SHAPES = [
  'modern', 'silk', 'editorial', 'velvet', 'luxe', 'toters', 'totersxmas',
  'theme1', 'theme2', 'theme3', 'theme4', 'theme5', 'menux',
  'glass', 'cartoon', 'dreamy', 'pill', 'sharp', 'bordered', 'soft',
  'ramadan', 'eid', 'newyear',
];

function baseDomain(): string {
  const h = window.location.hostname.toLowerCase();
  return h.replace(/^(admin|dev|www)\./, '');
}

export const AdminThemesPreview: React.FC = () => {
  const [slug, setSlug] = useState(() => localStorage.getItem('mp_admin_theme_slug') || '');
  const [draft, setDraft] = useState(slug);
  const [zoom, setZoom] = useState(0.62);
  const domain = baseDomain();
  const urlFor = (shape: string) =>
    domain.includes('localhost') || /^\d+\.\d+\.\d+\.\d+$/.test(domain)
      ? `/${encodeURIComponent(slug)}?mp_theme=${shape}`
      : `https://${slug}.${domain}/?mp_theme=${shape}`;

  return (
    <div style={{ padding: '16px' }}>
      <h2 style={{ margin: '0 0 6px', fontSize: '18px', fontWeight: 900 }}>معاينة الثيمات</h2>
      <p style={{ margin: '0 0 12px', fontSize: '13px', opacity: 0.75 }}>
        اكتب رابط مطعم (مثل hmo) وتطلع كل الثيمات على موبايل جنب بعض. معاينة فقط — ما يتغير شي بالمطعم.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const v = draft.trim().toLowerCase();
          setSlug(v);
          localStorage.setItem('mp_admin_theme_slug', v);
        }}
        style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '16px' }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="رابط المطعم مثل hmo"
          dir="ltr"
          style={{ height: '40px', padding: '0 12px', borderRadius: '10px', border: '1px solid var(--line, #ddd)', minWidth: '200px' }}
        />
        <button type="submit" className="btn" style={{ height: '40px' }}>
          عرض
        </button>
        <label style={{ fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          الحجم
          <input type="range" min={0.4} max={1} step={0.02} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
      </form>

      {slug && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
          {SHAPES.map((shape) => (
            <div key={shape} style={{ width: `${375 * zoom}px` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: 800, marginBottom: '4px' }}>
                <span dir="ltr">{shape}</span>
                <a href={urlFor(shape)} target="_blank" rel="noopener noreferrer">
                  فتح
                </a>
              </div>
              <div
                style={{
                  width: `${375 * zoom}px`,
                  height: `${740 * zoom}px`,
                  overflow: 'hidden',
                  borderRadius: '18px',
                  border: '3px solid #111',
                  background: '#fff',
                }}
              >
                <iframe
                  title={shape}
                  src={urlFor(shape)}
                  loading="lazy"
                  style={{ width: '375px', height: '740px', border: 0, transform: `scale(${zoom})`, transformOrigin: '0 0' }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
