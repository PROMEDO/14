/**
 * Playful public homepage sections (cream paper + MenuPlus green, original mascot «مينو»).
 * Texts that the admin «تعديل الرئيسية» editor controls arrive as props; the demo
 * animations are decorative (aria-hidden) and pause when off screen.
 */
import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, QrCode, MessageCircle, Smartphone, Sparkles } from 'lucide-react';
import '../../styles/home-playful.css';

/* ------------------------------------------------------------------ helpers */

function useInView<T extends Element>(rootMargin = "120px"): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [rootMargin]);
  return [ref, inView];
}

const fmt = (n: number) => Math.max(0, Math.round(n)).toLocaleString('en-US');

/** Apple-like easing used for every reveal and the header. */
export const EASE_APPLE = [0.28, 0.11, 0.32, 1] as const;

/** Headings and text: rise 28px and fade in when scrolled into view. */
const reveal = (reduced: boolean | null, delay = 0) =>
  reduced
    ? {}
    : {
        initial: { opacity: 0, y: 28 },
        whileInView: { opacity: 1, y: 0 },
        viewport: { once: true, margin: '-80px' },
        transition: { duration: 0.9, delay, ease: EASE_APPLE as any },
      };

/** Cards and big panels: rise 60px from 94% scale and fade in. */
const revealCard = (reduced: boolean | null, delay = 0) =>
  reduced
    ? {}
    : {
        initial: { opacity: 0, y: 60, scale: 0.94 },
        whileInView: { opacity: 1, y: 0, scale: 1 },
        viewport: { once: true, margin: '-60px' },
        transition: { duration: 1, delay, ease: EASE_APPLE as any },
      };

/** One masked line of a headline: slides up from below its own box. */
const MaskLine: React.FC<{ children: React.ReactNode; delay: number; className?: string }> = ({ children, delay, className }) => {
  const reduced = useReducedMotion();
  return (
    <span className={`mp-hp-mask ${className || ''}`}>
      <motion.span
        className="mp-hp-mask-in"
        initial={reduced ? false : { y: '100%', opacity: 0 }}
        animate={{ y: '0%', opacity: 1 }}
        transition={{ duration: 1.05, delay, ease: EASE_APPLE as any }}
      >
        {children}
      </motion.span>
    </span>
  );
};

/** Mascot that spins and bounces when tapped. */
const TapMascot: React.FC<{ className?: string; variant?: 'green' | 'yellow' }> = ({ className, variant }) => {
  const [spin, setSpin] = useState(0);
  return (
    <button
      type="button"
      className={`mp-hp-mascot-btn ${className || ''}`}
      aria-label="مينو"
      onClick={() => setSpin((n) => n + 1)}
    >
      <span key={spin} className={spin ? 'mp-hp-mascot-tap' : undefined}>
        <MenuMascot className={variant === 'yellow' ? 'is-yellow' : ''} />
      </span>
    </button>
  );
};

/* ------------------------------------------------------------------ mascot */

/** «مينو»: an original MenuPlus menu-card character. Pure SVG, animated with CSS. */
export const MenuMascot: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={`mp-hp-mascot ${className || ''}`} viewBox="0 0 220 220" aria-hidden="true">
    <g className="mp-hp-mascot-burst">
      <polygon
        points={Array.from({ length: 32 }, (_, i) => {
          const r = i % 2 === 0 ? 100 : 82;
          const a = (Math.PI * 2 * i) / 32;
          return `${110 + r * Math.cos(a)},${110 + r * Math.sin(a)}`;
        }).join(' ')}
        className="mp-hp-burst-shape"
      />
    </g>
    <ellipse className="mp-hp-mascot-shadow" cx="110" cy="196" rx="36" ry="6" />
    <g className="mp-hp-mascot-body">
      {/* legs */}
      <path d="M92 168 v14" className="mp-hp-line" />
      <path d="M128 168 v14" className="mp-hp-line" />
      <ellipse cx="88" cy="184" rx="9" ry="5" className="mp-hp-ink-fill" />
      <ellipse cx="132" cy="184" rx="9" ry="5" className="mp-hp-ink-fill" />
      {/* left arm holding a fork */}
      <path d="M62 118 q-16 6 -20 22" className="mp-hp-line" />
      <path d="M40 146 v-22 M35 128 v-8 M40 128 v-8 M45 128 v-8 M35 128 q5 6 10 0" className="mp-hp-line mp-hp-thin" />
      {/* waving right arm */}
      <g className="mp-hp-mascot-wave">
        <path d="M158 112 q18 -8 22 -30" className="mp-hp-line" />
        <circle cx="181" cy="78" r="7" className="mp-hp-hand" />
      </g>
      {/* body = menu card */}
      <rect x="60" y="44" width="100" height="126" rx="24" className="mp-hp-card-body" />
      <rect x="72" y="56" width="76" height="16" rx="8" className="mp-hp-card-top" />
      <text x="110" y="68" textAnchor="middle" className="mp-hp-card-label">MENU</text>
      {/* face */}
      <g className="mp-hp-mascot-eyes">
        <ellipse cx="92" cy="98" rx="7" ry="9" className="mp-hp-ink-fill" />
        <ellipse cx="128" cy="98" rx="7" ry="9" className="mp-hp-ink-fill" />
        <circle cx="94.5" cy="94.5" r="2.4" fill="#fff" />
        <circle cx="130.5" cy="94.5" r="2.4" fill="#fff" />
      </g>
      <circle cx="80" cy="116" r="7" className="mp-hp-cheek" />
      <circle cx="140" cy="116" r="7" className="mp-hp-cheek" />
      <path d="M94 114 q16 20 32 0 z" className="mp-hp-mouth" />
      <path d="M103 121 q7 6 14 0" className="mp-hp-tongue" />
      {/* menu lines on the belly */}
      <path d="M80 140 h40 M80 152 h28" className="mp-hp-line mp-hp-thin mp-hp-soft-line" />
      <circle cx="138" cy="140" r="3" className="mp-hp-dot" />
      <circle cx="138" cy="152" r="3" className="mp-hp-dot" />
    </g>
  </svg>
);

/* ------------------------------------------------------------------ odometer */

const Odometer: React.FC<{ value: number }> = ({ value }) => {
  const chars = fmt(value).split('');
  return (
    <span className="mp-hp-odo" dir="ltr" aria-label={fmt(value)}>
      {chars.map((ch, i) =>
        /\d/.test(ch) ? (
          <span className="mp-hp-odo-col" key={`${chars.length}-${i}`} aria-hidden="true">
            <span className="mp-hp-odo-stack" style={{ transform: `translateY(-${Number(ch) * 10}%)`, transitionDelay: `${i * 60}ms` }}>
              {'0123456789'.split('').map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span className="mp-hp-odo-sep" key={`s${i}`} aria-hidden="true">
            {ch}
          </span>
        )
      )}
    </span>
  );
};

const DEMO_ORDERS = [
  { who: 'طاولة 4', items: '2× برگر كلاسيك + بطاطا', total: 27500, tag: 'صالة' },
  { who: 'توصيل · المنصور', items: 'بيتزا مارگريتا كبيرة', total: 18000, tag: 'توصيل' },
  { who: 'طاولة 9', items: '3× شاي + كيك شوكولا', total: 9750, tag: 'صالة' },
  { who: 'سفري · أحمد', items: 'شاورما عربي + لبن', total: 6500, tag: 'سفري' },
];

const OrderCard: React.FC = () => {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>();
  const [idx, setIdx] = useState(0);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    if (!inView || reduced) return;
    const t = window.setInterval(() => {
      setIdx((i) => (i + 1) % DEMO_ORDERS.length);
      setBurst((b) => b + 1);
    }, 3600);
    return () => window.clearInterval(t);
  }, [inView, reduced]);
  const o = DEMO_ORDERS[idx];
  return (
    <div className="mp-hp-order-wrap" ref={ref} aria-hidden="true">
      <div className="mp-hp-order">
        <div className="mp-hp-order-live">
          <span className="mp-hp-live-dot" />
          <span>طلبات مباشرة</span>
        </div>
        <div className="mp-hp-order-card" key={idx}>
          <span className="mp-hp-coin mp-hp-coin-badge">د.ع</span>
          <div className="mp-hp-order-who">
            طلب جديد من <b>{o.who}</b>!
          </div>
          <div className="mp-hp-order-total">
            <Odometer value={o.total} />
            <span className="mp-hp-order-cur">د.ع</span>
          </div>
          <div className="mp-hp-order-items">{o.items}</div>
          <span className="mp-hp-order-tag">{o.tag}</span>
        </div>
        <div className="mp-hp-coins" key={`c${burst}`}>
          {[0, 1, 2, 3].map((c) => (
            <span key={c} className={`mp-hp-coin mp-hp-coin-fly mp-hp-coin-${c}`}>
              د.ع
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ hero */

interface HeroProps {
  line1: string;
  line2?: string;
  lead: string;
  primaryText: string;
  onPrimary: () => void;
  secondaryText?: string;
  secondaryHref?: string;
  onSecondary?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

export const PlayfulHero: React.FC<HeroProps> = ({
  line1,
  line2,
  lead,
  primaryText,
  onPrimary,
  secondaryText,
  secondaryHref,
  onSecondary,
}) => {
  const reduced = useReducedMotion();
  return (
    <section className="mp-hp mp-hp-hero" id="home">
      <div className="mp-hp-hero-band" aria-hidden="true" />
      <div className="mp-hp-wrap mp-hp-hero-inner">
        <motion.div
          className="mp-hp-mascot-box"
          initial={reduced ? false : { opacity: 0, scale: 0.6, rotate: -8 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          transition={{ type: 'spring', stiffness: 220, damping: 14 }}
        >
          <TapMascot />
        </motion.div>
        <motion.div
          className="mp-hp-side-mascot is-start"
          initial={reduced ? false : { opacity: 0, x: 40, rotate: -12 }}
          animate={{ opacity: 1, x: 0, rotate: -6 }}
          transition={{ duration: 1.1, delay: 0.35, ease: EASE_APPLE as any }}
        >
          <TapMascot />
        </motion.div>
        <motion.div
          className="mp-hp-side-mascot is-end"
          initial={reduced ? false : { opacity: 0, x: -40, rotate: 12 }}
          animate={{ opacity: 1, x: 0, rotate: 7 }}
          transition={{ duration: 1.1, delay: 0.5, ease: EASE_APPLE as any }}
        >
          <TapMascot variant="yellow" />
        </motion.div>
        <motion.span className="mp-hp-pill" {...reveal(reduced, 0.15)}>
          SCAN · ORDER · ENJOY
        </motion.span>
        <h1 className="mp-hp-title">
          <MaskLine delay={0.18}>{line1}</MaskLine>
          {line2 ? (
            <MaskLine delay={0.3} className="mp-hp-title-accent">
              {line2}
            </MaskLine>
          ) : null}
        </h1>
        <motion.p className="mp-hp-lead" {...reveal(reduced, 0.3)}>
          {lead}
        </motion.p>
        <motion.div className="mp-hp-cta-row" {...reveal(reduced, 0.38)}>
          <button type="button" className="mp-hp-btn" onClick={onPrimary}>
            {primaryText}
          </button>
          {secondaryText && secondaryHref ? (
            <a className="mp-hp-link" href={secondaryHref} onClick={onSecondary}>
              {secondaryText}
            </a>
          ) : null}
        </motion.div>
        <motion.div className="mp-hp-chips" {...reveal(reduced, 0.46)}>
          <span className="mp-hp-chip">
            <QrCode size={15} /> QR للطاولات
          </span>
          <span className="mp-hp-chip">
            <MessageCircle size={15} /> طلبات واتساب
          </span>
          <span className="mp-hp-chip">
            <Smartphone size={15} /> بدون تطبيق
          </span>
        </motion.div>
      </div>
      <motion.div className="mp-hp-wrap-wide" {...revealCard(reduced, 0.1)}>
        <OrderCard />
      </motion.div>
    </section>
  );
};

/* ------------------------------------------------------------------ steps */

const SLUGS = ['burger-house', 'cafe-noor', 'al-rafidain'];

const TypingDemo: React.FC = () => {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>();
  const [slugIdx, setSlugIdx] = useState(0);
  const [len, setLen] = useState(reduced ? SLUGS[0].length : 0);
  const [phase, setPhase] = useState<'type' | 'hold' | 'erase'>('type');
  useEffect(() => {
    if (!inView || reduced) return;
    const slug = SLUGS[slugIdx];
    let t: number;
    if (phase === 'type') {
      t = window.setTimeout(() => {
        if (len < slug.length) setLen(len + 1);
        else setPhase('hold');
      }, 95);
    } else if (phase === 'hold') {
      t = window.setTimeout(() => setPhase('erase'), 1700);
    } else {
      t = window.setTimeout(() => {
        if (len > 0) setLen(len - 1);
        else {
          setSlugIdx((slugIdx + 1) % SLUGS.length);
          setPhase('type');
        }
      }, 40);
    }
    return () => window.clearTimeout(t);
  }, [inView, reduced, len, phase, slugIdx]);
  const done = phase === 'hold' || reduced;
  return (
    <div className="mp-hp-demo mp-hp-demo-type" ref={ref} aria-hidden="true">
      <div className="mp-hp-demo-avatar">
        <MenuMascot className="is-mini" />
      </div>
      <div className="mp-hp-url" dir="ltr">
        <span className="mp-hp-url-base">menuplus.io/</span>
        <span className="mp-hp-url-slug">{SLUGS[slugIdx].slice(0, len)}</span>
        <span className="mp-hp-caret" />
      </div>
      <div className={`mp-hp-ok ${done ? 'is-on' : ''}`}>
        <Check size={14} /> الرابط متاح
      </div>
      <span className={`mp-hp-btn mp-hp-btn-sm ${done ? 'is-pulse' : ''}`}>سوّي منيوك</span>
    </div>
  );
};

const ITEMS = [
  { n: 'برگر كلاسيك', p: '8,000', c: '#F59E0B' },
  { n: 'بيتزا مارگريتا', p: '12,000', c: '#EF4444' },
  { n: 'عصير برتقال', p: '3,000', c: '#F97316' },
  { n: 'كيك شوكولا', p: '4,500', c: '#92400E' },
];

const ItemsDemo: React.FC = () => (
  <div className="mp-hp-demo mp-hp-demo-items" aria-hidden="true">
    <div className="mp-hp-demo-head">
      <span>الأصناف</span>
      <span className="mp-hp-mini-add">+ صنف</span>
    </div>
    {ITEMS.map((it, i) => (
      <div className="mp-hp-item-row" key={it.n} style={{ animationDelay: `${i * 0.55}s` }}>
        <span className="mp-hp-item-img" style={{ background: it.c }} />
        <span className="mp-hp-item-name">{it.n}</span>
        <span className="mp-hp-item-price">{it.p} د.ع</span>
      </div>
    ))}
  </div>
);

const OrderFlowDemo: React.FC = () => (
  <div className="mp-hp-demo mp-hp-demo-flow" aria-hidden="true">
    <div className="mp-hp-qr-tent">
      <QrCode size={46} strokeWidth={1.6} />
      <span>طاولة 4</span>
      <i className="mp-hp-scan" />
    </div>
    <div className="mp-hp-phone">
      <div className="mp-hp-phone-row">
        <span className="mp-hp-item-img" style={{ background: '#F59E0B' }} />
        <span>برگر كلاسيك</span>
        <b className="mp-hp-qty">1</b>
      </div>
      <div className="mp-hp-phone-row">
        <span className="mp-hp-item-img" style={{ background: '#EF4444' }} />
        <span>بيتزا</span>
      </div>
      <span className="mp-hp-phone-send">أرسل الطلب · 8,000</span>
      <i className="mp-hp-tap" />
      <span className="mp-hp-toast">
        <Check size={13} /> وصل الطلب للمطعم
      </span>
    </div>
  </div>
);

export const PlayfulSteps: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const reduced = useReducedMotion();
  const steps = [
    {
      t: 'سوّي منيوك',
      d: 'اسم المطعم ورقمك، وبدقيقة يصير عندك رابط منيو خاص بيك',
      demo: <TypingDemo />,
      action: true,
    },
    {
      t: 'ضيف أصنافك',
      d: 'أقسام وصور وأسعار، تعدلها من موبايلك بأي وقت',
      demo: <ItemsDemo />,
    },
    {
      t: 'حط الـ QR على الطاولات',
      d: 'الزبون يصوّر، يختار، يطلب، والطلب يوصلك فوراً',
      demo: <OrderFlowDemo />,
    },
  ];
  return (
    <section className="mp-hp mp-hp-paper2" id="steps">
      <div className="mp-hp-wrap">
        <motion.h2 className="mp-hp-h2" {...reveal(reduced)}>
          ثلاث خطوات ومنيوك يشتغل
        </motion.h2>
        <div className="mp-hp-steps">
          {steps.map((s, i) => (
            <motion.article className="mp-hp-step" key={s.t} {...revealCard(reduced, i * 0.08)}>
              <span className="mp-hp-step-num">{i + 1}</span>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
              {s.action ? (
                <button type="button" className="mp-hp-text-btn" onClick={onStart}>
                  سوّي منيوك
                </button>
              ) : null}
              {s.demo}
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ features (bento) */

type Feature = { i?: string; t: string; d: string };

const FeatureDemo: React.FC<{ icon?: string }> = ({ icon }) => {
  const k = String(icon || '').trim();
  if (k === '💸')
    return (
      <div className="mp-hp-fd mp-hp-fd-profit" aria-hidden="true">
        <div className="mp-hp-fd-row">
          <span>أرباحك</span>
          <b>100%</b>
        </div>
        <div className="mp-hp-bar">
          <i />
        </div>
        <div className="mp-hp-fd-row mp-hp-muted">
          <span>عمولة المنصة</span>
          <b>0 د.ع</b>
        </div>
      </div>
    );
  if (k === '📲')
    return (
      <div className="mp-hp-fd mp-hp-fd-wa" aria-hidden="true">
        <div className="mp-hp-bubble">
          <b>طلب #1043</b>
          <span>2× برگر · 1× بطاطا</span>
          <span>المجموع: 19,000 د.ع</span>
          <span className="mp-hp-muted">📍 الموقع مرفق</span>
        </div>
      </div>
    );
  if (k === '⚡')
    return (
      <div className="mp-hp-fd mp-hp-fd-price" aria-hidden="true">
        <span className="mp-hp-item-img" style={{ background: '#F59E0B' }} />
        <div className="mp-hp-fd-col">
          <b>برگر كلاسيك</b>
          <span className="mp-hp-price-swap">
            <s>8,000</s> <b>7,000 د.ع</b>
          </span>
        </div>
        <span className="mp-hp-switch">
          <i />
        </span>
      </div>
    );
  if (k === '📷')
    return (
      <div className="mp-hp-fd mp-hp-fd-qr" aria-hidden="true">
        <span className="mp-hp-fd-url" dir="ltr">
          menuplus.io/<b>you</b>
        </span>
        <span className="mp-hp-qr-box">
          <QrCode size={40} strokeWidth={1.7} />
          <i className="mp-hp-scan" />
        </span>
      </div>
    );
  if (k === '🎯')
    return (
      <div className="mp-hp-fd mp-hp-fd-wheel" aria-hidden="true">
        <span className="mp-hp-wheel" />
        <span className="mp-hp-coupon">خصم 10%</span>
      </div>
    );
  if (k === '📊')
    return (
      <div className="mp-hp-fd mp-hp-fd-stats" aria-hidden="true">
        {[42, 64, 38, 80, 56, 92, 70].map((h, i) => (
          <i key={i} style={{ height: `${h}%`, animationDelay: `${i * 0.08}s` }} />
        ))}
      </div>
    );
  return (
    <div className="mp-hp-fd mp-hp-fd-emoji" aria-hidden="true">
      <span>{k || '✨'}</span>
    </div>
  );
};

export const PlayfulFeatures: React.FC<{ title: string; sub?: string; list: Feature[] }> = ({ title, sub, list }) => {
  const reduced = useReducedMotion();
  return (
    <section className="mp-hp" id="services">
      <div className="mp-hp-wrap">
        <motion.h2 className="mp-hp-h2" {...reveal(reduced)}>
          {title}
        </motion.h2>
        {sub ? (
          <motion.p className="mp-hp-sub" {...reveal(reduced, 0.08)}>
            {sub}
          </motion.p>
        ) : null}
        <div className="mp-hp-bento">
          {list.map((f, i) => (
            <motion.article className="mp-hp-feature" key={`${f.t}-${i}`} {...revealCard(reduced, (i % 3) * 0.08)}>
              <h3>{f.t}</h3>
              <p>{f.d}</p>
              <FeatureDemo icon={f.i} />
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ themes */

const THEMES = [
  { n: 'نعناعي', a: '#14B8A6', bg: '#ECFDF5' },
  { n: 'برتقالي', a: '#F97316', bg: '#FFF7ED' },
  { n: 'كريمي', a: '#A16207', bg: '#FEFCE8' },
  { n: 'ليلي', a: '#818CF8', bg: '#1E1B4B' },
];

export const PlayfulThemes: React.FC = () => {
  const reduced = useReducedMotion();
  const [ref, inView] = useInView<HTMLDivElement>();
  const [sel, setSel] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto || !inView || reduced) return;
    const t = window.setInterval(() => setSel((s) => (s + 1) % THEMES.length), 2600);
    return () => window.clearInterval(t);
  }, [auto, inView, reduced]);
  const th = THEMES[sel];
  const dark = sel === 3;
  return (
    <section className="mp-hp mp-hp-paper2" id="themes">
      <div className="mp-hp-wrap mp-hp-themes" ref={ref}>
        <motion.div className="mp-hp-themes-text" {...reveal(reduced)}>
          <h2 className="mp-hp-h2 is-start">منيو يشبه مطعمك</h2>
          <p className="mp-hp-sub is-start">
            اختار الألوان والخط والشكل، وحط شعارك وصور أصنافك. الزبون يشوف منيو مرتب وسريع من أول نظرة.
          </p>
          <div className="mp-hp-swatches" role="group" aria-label="أمثلة ألوان المنيو">
            {THEMES.map((t, i) => (
              <button
                type="button"
                key={t.n}
                className={`mp-hp-swatch ${i === sel ? 'is-on' : ''}`}
                aria-pressed={i === sel}
                onClick={() => {
                  setSel(i);
                  setAuto(false);
                }}
              >
                <i style={{ background: t.a }} />
                {t.n}
              </button>
            ))}
          </div>
        </motion.div>
        <motion.div className="mp-hp-menu-preview-wrap" {...revealCard(reduced, 0.1)} aria-hidden="true">
          <div
            className={`mp-hp-menu-preview ${dark ? 'is-dark' : ''}`}
            style={{ ['--th-a' as any]: th.a, ['--th-bg' as any]: th.bg }}
          >
            <div className="mp-hp-mp-head">
              <span className="mp-hp-mp-logo">
                <Sparkles size={14} />
              </span>
              <b>مطعمك</b>
            </div>
            <div className="mp-hp-mp-cats">
              <span className="is-on">برگر</span>
              <span>بيتزا</span>
              <span>مشروبات</span>
            </div>
            {ITEMS.slice(0, 3).map((it) => (
              <div className="mp-hp-mp-item" key={it.n}>
                <span className="mp-hp-item-img" style={{ background: it.c }} />
                <div className="mp-hp-fd-col">
                  <b>{it.n}</b>
                  <span>{it.p} د.ع</span>
                </div>
                <span className="mp-hp-mp-add">+</span>
              </div>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
};

/* ------------------------------------------------------------------ final CTA */

export const PlayfulFinalCta: React.FC<{ onStart: () => void; text?: string }> = ({ onStart, text }) => {
  const reduced = useReducedMotion();
  return (
    <section className="mp-hp mp-hp-final">
      <motion.div className="mp-hp-wrap mp-hp-final-inner" {...reveal(reduced)}>
        <MenuMascot className="is-final" />
        <h2 className="mp-hp-h2">جاهز تستقبل أول طلب؟</h2>
        <button type="button" className="mp-hp-btn" onClick={onStart}>
          {text || 'سوّي منيوك هسه'}
        </button>
      </motion.div>
    </section>
  );
};

/* ------------------------------------------------------------------ header */

interface HeaderLink {
  id: string;
  label: string;
}

/**
 * Floating pill header: roomy at the top of the page, tighter with a frosted
 * background once the page scrolls. On phones the menu drops down under the pill.
 */
export const PlayfulHeader: React.FC<{
  logo: React.ReactNode;
  links: HeaderLink[];
  onLink: (id: string) => void;
  desktopEnd: React.ReactNode;
  mobileEnd: React.ReactNode;
  menuBody: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}> = ({ logo, links, onLink, desktopEnd, mobileEnd, menuBody, open, onOpenChange }) => {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onOpenChange(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);
  return (
    <header className={`mp-hp-header ${scrolled ? 'is-scrolled' : ''} ${open ? 'is-open' : ''}`}>
      <div className="mp-hp-header-pad">
        <div className="mp-hp-hpill">
          <div className="mp-hp-pill-logo">{logo}</div>
          <nav className="mp-hp-pill-nav" aria-label="أقسام الصفحة">
            {links.map((l) => (
              <a
                key={l.id}
                href={`#${l.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  onLink(l.id);
                }}
              >
                {l.label}
              </a>
            ))}
          </nav>
          <div className="mp-hp-pill-end">{desktopEnd}</div>
          <div className="mp-hp-pill-mobile">
            {mobileEnd}
            <button
              type="button"
              className="mp-hp-burger"
              aria-label={open ? 'إغلاق القائمة' : 'القائمة'}
              aria-expanded={open}
              onClick={() => onOpenChange(!open)}
            >
              <span />
              <span />
            </button>
          </div>
        </div>
        <div className="mp-hp-menu" aria-hidden={!open}>
          <div className="mp-hp-menu-inner">{menuBody}</div>
        </div>
      </div>
      {open ? <div className="mp-hp-menu-scrim" onClick={() => onOpenChange(false)} /> : null}
    </header>
  );
};
