/**
 * Christmas & New Year extras for the «توترز الكرسمس ورأس السنة» theme (shape `totersxmas`):
 * falling snow, a string of coloured lights on the cover, a Santa hat on the logo and a greeting
 * strip with a countdown to New Year (Baghdad time).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useReducedMotion } from 'motion/react';

/* ── Falling snow (fixed layer, never blocks taps) ── */
export const XmasSnowOverlay: React.FC = () => {
  const reduce = useReducedMotion();
  const flakes = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => {
        const r = (n: number) => {
          const x = Math.sin((i + 1) * 9301 + n * 49297) * 233280;
          return x - Math.floor(x);
        };
        return {
          left: `${(r(1) * 100).toFixed(2)}%`,
          size: 4 + Math.round(r(2) * 7),
          duration: 9 + r(3) * 9,
          delay: -r(4) * 18,
          drift: Math.round((r(5) - 0.5) * 60),
          opacity: 0.45 + r(6) * 0.45,
        };
      }),
    []
  );
  if (reduce) return null;
  return (
    <div className="pm-xmas-snow" aria-hidden="true">
      {flakes.map((f, i) => (
        <span
          key={i}
          className="pm-xmas-flake"
          style={
            {
              left: f.left,
              width: f.size,
              height: f.size,
              opacity: f.opacity,
              animationDuration: `${f.duration.toFixed(2)}s`,
              animationDelay: `${f.delay.toFixed(2)}s`,
              '--pm-xmas-drift': `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};

/* ── String of coloured lights hanging across the cover ── */
const BULB_COLORS = ['#E23A4E', '#F2C14E', '#2FB36B', '#3BA7F0', '#F2C14E'];
export const XmasLights: React.FC = () => {
  const count = 14;
  return (
    <div className="pm-xmas-lights" aria-hidden="true">
      <svg className="pm-xmas-wire" viewBox="0 0 100 10" preserveAspectRatio="none">
        <path d="M0 1 Q 12.5 9 25 3 T 50 3 T 75 3 T 100 1" fill="none" stroke="rgba(20,40,28,.55)" strokeWidth=".6" />
      </svg>
      {Array.from({ length: count }, (_, i) => {
        const t = (i + 0.5) / count;
        // follows the wire's waves roughly
        const y = 3 + Math.abs(Math.sin(t * Math.PI * 4)) * 5;
        return (
          <span
            key={i}
            className="pm-xmas-bulb"
            style={
              {
                left: `${(t * 100).toFixed(2)}%`,
                top: `${y.toFixed(1)}px`,
                '--pm-bulb': BULB_COLORS[i % BULB_COLORS.length],
                animationDelay: `${(i % 4) * 0.35}s`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </div>
  );
};

/* ── Santa hat that sits on the logo ── */
export const XmasSantaHat: React.FC = () => (
  <svg className="pm-xmas-hat" viewBox="0 0 64 52" aria-hidden="true">
    <path d="M8 40 C 14 18, 34 4, 52 12 C 46 16, 44 24, 48 38 Z" fill="#D21F3C" />
    <path d="M30 9 C 40 6, 48 8, 52 12 C 47 13, 44 16, 43 20 Z" fill="#A5122B" opacity=".55" />
    <rect x="4" y="36" width="50" height="11" rx="5.5" fill="#FFFFFF" />
    <circle cx="54" cy="12" r="6.5" fill="#FFFFFF" />
  </svg>
);

/* ── Greeting strip + countdown to New Year (Baghdad, UTC+3) ── */
const BAGHDAD_OFFSET_MS = 3 * 60 * 60 * 1000;

function newYearState(nowMs: number) {
  const local = new Date(nowMs + BAGHDAD_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();
  // First week of January: celebrate the year that just started.
  if (m === 0 && d <= 7) return { celebrating: true, year: y, msLeft: 0 };
  const target = Date.UTC(y + 1, 0, 1) - BAGHDAD_OFFSET_MS;
  return { celebrating: false, year: y + 1, msLeft: Math.max(0, target - nowMs) };
}

export const XmasGreetingBar: React.FC<{ lang?: 'ar' | 'en' }> = ({ lang = 'ar' }) => {
  const en = lang === 'en';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const st = newYearState(now);
  const totalSec = Math.floor(st.msLeft / 1000);
  const parts = [
    { v: Math.floor(totalSec / 86400), l: en ? 'Days' : 'يوم' },
    { v: Math.floor((totalSec % 86400) / 3600), l: en ? 'Hours' : 'ساعة' },
    { v: Math.floor((totalSec % 3600) / 60), l: en ? 'Minutes' : 'دقيقة' },
    { v: totalSec % 60, l: en ? 'Seconds' : 'ثانية' },
  ];
  return (
    <section className="pm-xmas-greeting" aria-label={en ? 'Christmas and New Year greeting' : 'تهنئة الكرسمس ورأس السنة'}>
      <div className="pm-xmas-greeting-top">
        <span className="pm-xmas-greeting-tree" aria-hidden="true">🎄</span>
        <div className="pm-xmas-greeting-text">
          <b dir="ltr">Merry Christmas &amp; Happy New Year</b>
          <span>{en ? 'Wishing you a wonderful year ahead' : 'كل عام وأنتم بخير'}</span>
        </div>
        <span className="pm-xmas-greeting-gift" aria-hidden="true">🎁</span>
      </div>
      {st.celebrating ? (
        <div className="pm-xmas-celebrate">🎆 {en ? `Happy New Year ${st.year}` : `سنة سعيدة ${st.year}`} 🎆</div>
      ) : (
        <div className="pm-xmas-countdown" role="timer" aria-label={en ? `Countdown to ${st.year}` : `باقي على رأس سنة ${st.year}`}>
          <span className="pm-xmas-countdown-label">{en ? `Countdown to ${st.year}` : `باقي على ${st.year}`}</span>
          <div className="pm-xmas-countdown-cells">
            {parts.map((p) => (
              <span key={p.l} className="pm-xmas-cell">
                <b className="tabular-nums">{String(p.v).padStart(2, '0')}</b>
                <small>{p.l}</small>
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
