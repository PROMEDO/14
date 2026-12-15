import React, { useCallback, useEffect, useRef, useState } from 'react';

/* Pieces used only by config-driven stores (panomobile parity): announcement marquee,
   header wordmark, hero banner slider and the add-to-cart "fly" animation. */

/** Loads the two web fonts the panomobile theme uses (Rubik body, Alexandria headings). */
export function usePanoFonts(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const id = 'mp-pano-fonts';
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href =
      'https://fonts.googleapis.com/css2?family=Alexandria:wght@400;500;600;700;800&family=Rubik:wght@400;500;600;700&display=swap';
    document.head.appendChild(link);
  }, [enabled]);
}

export const PanoAnnounceBar: React.FC<{
  items: Array<{ t: string; col?: string }>;
  onOpen: (col: string) => void;
  onClose: () => void;
  closeIcon: React.ReactNode;
}> = ({ items, onOpen, onClose, closeIcon }) => {
  const loop = [...items, ...items, ...items, ...items, ...items, ...items];
  return (
    <div className="mp-bg-announcement-bar mp-pz-ann" role="region" aria-label="إعلانات المتجر">
      <div className="mp-pz-ann-track-wrap">
        <div className="mp-pz-ann-track">
          {[0, 1].map((half) => (
            <div className="mp-pz-ann-half" key={half} aria-hidden={half === 1}>
              {loop.map((m, i) => (
                <button
                  type="button"
                  key={i}
                  className="mp-pz-ann-item"
                  tabIndex={half === 1 ? -1 : 0}
                  onClick={() => onOpen(m.col || 'all')}
                >
                  {m.t}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      <button type="button" className="mp-pz-ann-x" onClick={onClose} aria-label="إغلاق">
        {closeIcon}
      </button>
    </div>
  );
};

/** Round mark + Arabic store name, in the panomobile header style. */
export const PanoWordmark: React.FC<{ name: string; logo?: string; dark?: boolean }> = ({ name, logo, dark }) => (
  <span className={`mp-pz-brand ${dark ? 'is-dark' : ''}`}>
    {logo ? (
      <img className="mp-pz-brand-img" src={logo} alt={name} decoding="async" />
    ) : (
      <>
        <svg className="mp-pz-mark" viewBox="0 0 40 40" aria-hidden>
          <circle cx="20" cy="20" r="18.5" fill="none" stroke="currentColor" strokeWidth="3" />
          <path
            d="M14.5 10.5v15.2c0 2.2 1.6 3.8 3.8 3.8h8.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="26.6" cy="14.6" r="3.1" fill="currentColor" />
        </svg>
        <span className="mp-pz-brand-txt">{name}</span>
      </>
    )}
  </span>
);

/** Full-width hero banners with a sliding track, autoplay, swipe, arrows and pill dots. */
export const PanoHeroBanners: React.FC<{
  slides: Array<{ dk: string; mb?: string; col?: string; alt?: string }>;
  onOpen: (col: string) => void;
  prevIcon: React.ReactNode;
  nextIcon: React.ReactNode;
}> = ({ slides, onOpen, prevIcon, nextIcon }) => {
  const n = slides.length;
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const touch = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const go = useCallback((i: number) => setIdx(((i % n) + n) % n), [n]);

  useEffect(() => {
    if (n < 2 || paused) return;
    const t = window.setTimeout(() => go(idx + 1), 5000);
    return () => window.clearTimeout(t);
  }, [idx, n, paused, go]);

  return (
    <section
      className="mp-pz-hero"
      aria-label="واجهة المتجر"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="mp-bg-container">
        <div
          className="mp-pz-hero-view"
          onTouchStart={(e) => {
            const t = e.touches[0];
            touch.current = { x: t.clientX, y: t.clientY, moved: false };
            setPaused(true);
          }}
          onTouchEnd={(e) => {
            const s = touch.current;
            touch.current = null;
            setPaused(false);
            if (!s) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - s.x;
            if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(t.clientY - s.y)) {
              // RTL: swiping left shows the next banner.
              go(dx < 0 ? idx + 1 : idx - 1);
            }
          }}
        >
          <div className="mp-pz-hero-track" style={{ transform: `translateX(${idx * 100}%)` }}>
            {slides.map((s, i) => (
              <button
                type="button"
                key={i}
                className="mp-pz-hero-slide"
                aria-hidden={i !== idx}
                tabIndex={i === idx ? 0 : -1}
                onClick={() => s.col && onOpen(s.col)}
              >
                <picture>
                  {s.mb ? <source media="(max-width: 767px)" srcSet={s.mb} /> : null}
                  <img
                    src={s.dk}
                    alt={s.alt || ''}
                    loading={i === 0 ? 'eager' : 'lazy'}
                    decoding="async"
                    draggable={false}
                  />
                </picture>
              </button>
            ))}
          </div>
          {n > 1 && (
            <>
              <button type="button" className="mp-pz-hero-arrow is-prev" aria-label="السابق" onClick={() => go(idx - 1)}>
                {prevIcon}
              </button>
              <button type="button" className="mp-pz-hero-arrow is-next" aria-label="التالي" onClick={() => go(idx + 1)}>
                {nextIcon}
              </button>
            </>
          )}
        </div>
        {n > 1 && (
          <div className="mp-pz-hero-dots">
            {slides.map((_, i) => (
              <button
                type="button"
                key={i}
                className={`mp-pz-hero-dot ${i === idx ? 'is-active' : ''}`}
                aria-label={`الانتقال إلى العنصر ${i + 1}`}
                onClick={() => go(i)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

/** Flies a round product thumbnail from `from` to the visible cart icon, then bumps it. */
export function flyToCart(from: Element | null, img?: string) {
  if (typeof document === 'undefined' || !from) return;
  const targets = Array.from(document.querySelectorAll<HTMLElement>('[data-pz-cart-target]')).filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
  const target = targets.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0];
  if (!target) return;
  const a = from.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  const size = 58;
  const ghost = document.createElement('div');
  ghost.className = 'mp-pz-fly';
  if (img) {
    const im = document.createElement('img');
    im.src = img;
    im.alt = '';
    ghost.appendChild(im);
  }
  const x0 = a.left + a.width / 2 - size / 2;
  const y0 = a.top + a.height / 2 - size / 2;
  const x1 = b.left + b.width / 2 - size / 2;
  const y1 = b.top + b.height / 2 - size / 2;
  ghost.style.left = `${x0}px`;
  ghost.style.top = `${y0}px`;
  document.body.appendChild(ghost);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const anim = ghost.animate(
    reduce
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [
          { transform: 'translate(0,0) scale(.6)', opacity: 0 },
          { transform: 'translate(0,-14px) scale(1)', opacity: 1, offset: 0.18 },
          { transform: `translate(${dx * 0.55}px, ${dy * 0.35 - 40}px) scale(.85)`, opacity: 1, offset: 0.6 },
          { transform: `translate(${dx}px, ${dy}px) scale(.3)`, opacity: 0.6 },
        ],
    { duration: reduce ? 200 : 820, easing: 'cubic-bezier(.45,.05,.35,1)', fill: 'forwards' }
  );
  anim.onfinish = () => {
    ghost.remove();
    target.classList.remove('mp-pz-bump');
    void target.offsetWidth;
    target.classList.add('mp-pz-bump');
    window.setTimeout(() => target.classList.remove('mp-pz-bump'), 500);
  };
}
