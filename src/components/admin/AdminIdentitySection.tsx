/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * «الهوية البصرية» — shows the platform's whole visual identity, read live from
 * src/styles/brand.css, plus a sandbox to try another brand colour or radius on the
 * samples only (the site itself never changes from here).
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Moon, RotateCcw, Sun } from 'lucide-react';
import '../../styles/identity.css';

interface AdminIdentitySectionProps {
  pageTitle?: string;
}

const COLOR_GROUPS: Array<{ title: string; items: Array<{ token: string; label: string }> }> = [
  {
    title: 'لون المنصة',
    items: [
      { token: '--mp-color-brand', label: 'الأساسي' },
      { token: '--mp-color-brand-hover', label: 'عند التمرير' },
      { token: '--mp-color-brand-press', label: 'عند الضغط' },
      { token: '--mp-color-brand-soft', label: 'خلفية خفيفة' },
      { token: '--mp-color-brand-text', label: 'نص بلون المنصة' },
    ],
  },
  {
    title: 'الألوان المحايدة',
    items: [
      { token: '--mp-color-bg', label: 'خلفية الصفحة' },
      { token: '--mp-color-surface', label: 'البطاقات' },
      { token: '--mp-color-surface-2', label: 'سطح ثانوي' },
      { token: '--mp-color-ink', label: 'النص' },
      { token: '--mp-color-ink-2', label: 'نص ثانوي' },
      { token: '--mp-color-muted', label: 'نص خافت' },
      { token: '--mp-color-line', label: 'الحدود' },
    ],
  },
  {
    title: 'ألوان الحالة',
    items: [
      { token: '--mp-color-success', label: 'نجاح' },
      { token: '--mp-color-warning', label: 'تنبيه' },
      { token: '--mp-color-danger', label: 'خطأ / حذف' },
      { token: '--mp-color-info', label: 'معلومة' },
    ],
  },
];

const TYPE_SCALE: Array<{ token: string; label: string; weight: number }> = [
  { token: '--mp-fs-3xl', label: 'عنوان كبير', weight: 800 },
  { token: '--mp-fs-2xl', label: 'عنوان صفحة', weight: 800 },
  { token: '--mp-fs-xl', label: 'عنوان قسم', weight: 800 },
  { token: '--mp-fs-lg', label: 'عنوان بطاقة', weight: 700 },
  { token: '--mp-fs-base', label: 'نص أساسي', weight: 400 },
  { token: '--mp-fs-md', label: 'أزرار وقوائم', weight: 700 },
  { token: '--mp-fs-sm', label: 'نص مساعد', weight: 400 },
  { token: '--mp-fs-xs', label: 'تفاصيل صغيرة', weight: 400 },
];

const RADII: Array<{ token: string; label: string }> = [
  { token: '--mp-r-xs', label: 'صغير' },
  { token: '--mp-r-sm', label: 'تبويبات' },
  { token: '--mp-r-control', label: 'أزرار وحقول' },
  { token: '--mp-r-card', label: 'بطاقات' },
  { token: '--mp-r-panel', label: 'لوحات' },
  { token: '--mp-r-modal', label: 'نوافذ' },
];

const SPACES = ['--mp-space-1', '--mp-space-2', '--mp-space-3', '--mp-space-4', '--mp-space-5', '--mp-space-6', '--mp-space-8', '--mp-space-10'];

const SHADOWS: Array<{ token: string; label: string }> = [
  { token: '--mp-shadow-sm', label: 'خفيف — قوائم' },
  { token: '--mp-shadow-md', label: 'متوسط — بطاقات' },
  { token: '--mp-shadow-lg', label: 'عالي — نوافذ' },
];

const MOTION: Array<{ token: string; label: string }> = [
  { token: '--mp-dur-fast', label: 'ضغط وتمرير' },
  { token: '--mp-dur-base', label: 'ظهور العناصر' },
  { token: '--mp-dur-slow', label: 'انتقال الصفحات' },
];

const DEFAULT_TRY_COLOR = '#0f766e';
const DEFAULT_TRY_RADIUS = 12;

function readToken(token: string): string {
  if (typeof window === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const CopyButton: React.FC<{ text: string; label?: string }> = ({ text, label }) => {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="mp-id-copy"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          window.setTimeout(() => setDone(false), 1200);
        }
      }}
      title={`نسخ ${text}`}
      aria-label={`نسخ ${label || text}`}
    >
      {done ? <Check size={13} /> : <Copy size={13} />}
    </button>
  );
};

/** Buttons, fields and cards drawn with the identity tokens (used by both previews). */
const Samples: React.FC = () => {
  const [switchOn, setSwitchOn] = useState(true);
  const [seg, setSeg] = useState(0);
  return (
    <div className="mp-id-samples">
      <div className="mp-id-sample-row">
        <button type="button" className="mp-btn is-primary">
          حفظ
        </button>
        <button type="button" className="mp-btn is-secondary">
          إلغاء
        </button>
        <button type="button" className="mp-btn is-quiet">
          تعديل
        </button>
        <button type="button" className="mp-btn is-danger">
          حذف
        </button>
        <button type="button" className="mp-btn is-primary" disabled>
          معطّل
        </button>
      </div>
      <div className="mp-id-sample-row">
        <input className="mp-id-input" placeholder="اسم المطعم" />
        <div className="mp-id-seg" role="tablist">
          {['اليوم', 'الأسبوع', 'الشهر'].map((t, i) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={seg === i}
              className={seg === i ? 'is-on' : ''}
              onClick={() => setSeg(i)}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={switchOn}
          className={`mp-id-switch${switchOn ? ' is-on' : ''}`}
          onClick={() => setSwitchOn((v) => !v)}
        >
          <span />
        </button>
      </div>
      <div className="mp-id-sample-row">
        <span className="mp-chip is-brand">جديد</span>
        <span className="mp-chip is-ok">مفتوح</span>
        <span className="mp-chip is-warn">ينتهي قريباً</span>
        <span className="mp-chip is-danger">متوقف</span>
        <span className="mp-chip">عادي</span>
      </div>
      <div className="mp-id-card-sample">
        <div>
          <strong>طلب جديد #1024</strong>
          <span>برجر لحم × 2 — 18,000 د.ع</span>
        </div>
        <button type="button" className="mp-btn is-primary is-sm">
          قبول
        </button>
      </div>
    </div>
  );
};

export const AdminIdentitySection: React.FC<AdminIdentitySectionProps> = ({ pageTitle }) => {
  const [values, setValues] = useState<Record<string, string>>({});
  const [tryColor, setTryColor] = useState(DEFAULT_TRY_COLOR);
  const [tryRadius, setTryRadius] = useState(DEFAULT_TRY_RADIUS);
  const [tryDark, setTryDark] = useState(false);

  useEffect(() => {
    const read = () => {
      const tokens = [
        ...COLOR_GROUPS.flatMap((g) => g.items.map((i) => i.token)),
        ...TYPE_SCALE.map((t) => t.token),
        ...RADII.map((r) => r.token),
        ...SPACES,
        ...SHADOWS.map((s) => s.token),
        ...MOTION.map((m) => m.token),
        '--mp-font',
        '--mp-h-control',
        '--mp-ease',
      ];
      const next: Record<string, string> = {};
      tokens.forEach((t) => {
        next[t] = readToken(t);
      });
      setValues(next);
    };
    read();
    // Re-read when the dashboard switches light/dark.
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const tryStyle = useMemo(
    () =>
      ({
        '--mp-color-brand': tryColor,
        '--mp-color-brand-hover': `color-mix(in srgb, ${tryColor} 88%, black)`,
        '--mp-color-brand-press': `color-mix(in srgb, ${tryColor} 78%, black)`,
        '--mp-color-brand-soft': `color-mix(in srgb, ${tryColor} ${tryDark ? 18 : 10}%, transparent)`,
        '--mp-color-brand-text': tryDark ? `color-mix(in srgb, ${tryColor} 55%, white)` : tryColor,
        '--mp-focus-ring': `0 0 0 3px color-mix(in srgb, ${tryColor} 25%, transparent)`,
        '--mp-r-control': `${tryRadius}px`,
        '--mp-r-sm': `${Math.max(4, tryRadius - 2)}px`,
        '--mp-r-card': `${tryRadius + 4}px`,
      }) as React.CSSProperties,
    [tryColor, tryRadius, tryDark]
  );

  const trySnippet = `--mp-color-brand: ${tryColor};\n--mp-r-control: ${tryRadius}px;`;
  const tryChanged = tryColor.toLowerCase() !== DEFAULT_TRY_COLOR || tryRadius !== DEFAULT_TRY_RADIUS;

  return (
    <section className="mp-id" dir="rtl">
      <header className="mp-id-head">
        <h1>{pageTitle || 'الهوية البصرية'}</h1>
        <p>
          كل شكل المنصة يجي من ملف واحد: <code dir="ltr">src/styles/brand.css</code>. القيم بهاي الصفحة تنقرأ منه مباشرة،
          فأي تغيير بالملف يبين هنا وبكل المنصة سوا.
        </p>
      </header>

      {/* Colours */}
      <div className="mp-id-block">
        <h2>الألوان</h2>
        {COLOR_GROUPS.map((group) => (
          <div key={group.title} className="mp-id-color-group">
            <h3>{group.title}</h3>
            <div className="mp-id-swatches">
              {group.items.map((item) => (
                <div key={item.token} className="mp-id-swatch">
                  <span className="mp-id-swatch-chip" style={{ background: `var(${item.token})` }} />
                  <div className="mp-id-swatch-text">
                    <strong>{item.label}</strong>
                    <code dir="ltr">{item.token}</code>
                    <span dir="ltr">{values[item.token] || '…'}</span>
                  </div>
                  <CopyButton text={values[item.token] || ''} label={item.label} />
                </div>
              ))}
            </div>
          </div>
        ))}
        <p className="mp-id-note">
          قاعدة: لون المنصة لون واحد صافي. ممنوع التدرّج والتوهج. الأحمر للحذف والأخطاء فقط، والأخضر للحالات الناجحة.
        </p>
      </div>

      {/* Type */}
      <div className="mp-id-block">
        <h2>الخط</h2>
        <p className="mp-id-note">
          خط واحد للمنصة كلها: <strong>Zain</strong>. ثلاث أوزان بس: عادي 400، عريض 700، أعرض 800.
        </p>
        <div className="mp-id-type">
          {TYPE_SCALE.map((t) => (
            <div key={t.token} className="mp-id-type-row">
              <span className="mp-id-type-sample" style={{ fontSize: `var(${t.token})`, fontWeight: t.weight }}>
                منيو بلس — {t.label}
              </span>
              <code dir="ltr">
                {values[t.token]} · {t.weight}
              </code>
            </div>
          ))}
        </div>
      </div>

      {/* Components */}
      <div className="mp-id-block">
        <h2>الأزرار والحقول والشارات</h2>
        <p className="mp-id-note">
          كل الأزرار بزوايا مدوّرة ناعمة ({values['--mp-r-control']}) وارتفاع {values['--mp-h-control']}. الزر يصغر شوية
          لما تضغطه. أزرار الأيقونة وحدها تبقى دائرية.
        </p>
        <div className="mp-id-two">
          <div className="mp-id-preview" data-home-theme="light">
            <span className="mp-id-preview-tag">
              <Sun size={13} /> فاتح
            </span>
            <Samples />
          </div>
          <div className="mp-id-preview theme-dark" data-home-theme="dark">
            <span className="mp-id-preview-tag">
              <Moon size={13} /> داكن
            </span>
            <Samples />
          </div>
        </div>
      </div>

      {/* Radii, shadows, spacing, motion */}
      <div className="mp-id-block">
        <h2>الزوايا والظلال والمسافات والحركة</h2>
        <h3>الزوايا</h3>
        <div className="mp-id-radii">
          {RADII.map((r) => (
            <div key={r.token} className="mp-id-radius">
              <span style={{ borderRadius: `var(${r.token})` }} />
              <strong>{r.label}</strong>
              <code dir="ltr">{values[r.token]}</code>
            </div>
          ))}
        </div>

        <h3>الظلال</h3>
        <div className="mp-id-shadows">
          {SHADOWS.map((s) => (
            <div key={s.token} className="mp-id-shadow" style={{ boxShadow: `var(${s.token})` }}>
              <strong>{s.label}</strong>
              <code dir="ltr">{s.token}</code>
            </div>
          ))}
        </div>

        <h3>المسافات (كلها من مضاعفات 4)</h3>
        <div className="mp-id-spaces">
          {SPACES.map((s) => (
            <div key={s} className="mp-id-space">
              <span style={{ width: `var(${s})` }} />
              <code dir="ltr">{values[s]}</code>
            </div>
          ))}
        </div>

        <h3>الحركة</h3>
        <div className="mp-id-motion">
          {MOTION.map((m) => (
            <div key={m.token} className="mp-id-motion-row">
              <strong>{m.label}</strong>
              <code dir="ltr">{values[m.token]}</code>
            </div>
          ))}
          <p className="mp-id-note">
            منحنى واحد للحركة: <code dir="ltr">{values['--mp-ease']}</code>. جرّب تضغط أي زر فوق حتى تحس بيها.
          </p>
        </div>
      </div>

      {/* Sandbox */}
      <div className="mp-id-block">
        <h2>تجربة مباشرة</h2>
        <p className="mp-id-note">
          جرّب لون ثاني أو زوايا ثانية وشوفها على العينات. التجربة هنا بس، والموقع ما يتغيّر. إذا عجبك شي، انسخ الكود
          وحطه بملف الهوية (أو اطلبه من «برمجة الموقع»).
        </p>
        <div className="mp-id-try-controls">
          <label className="mp-id-try-field">
            <span>اللون</span>
            <input type="color" value={tryColor} onChange={(e) => setTryColor(e.target.value)} />
            <code dir="ltr">{tryColor}</code>
          </label>
          <label className="mp-id-try-field">
            <span>الزوايا</span>
            <input
              type="range"
              min={4}
              max={22}
              value={tryRadius}
              onChange={(e) => setTryRadius(Number(e.target.value))}
            />
            <code dir="ltr">{tryRadius}px</code>
          </label>
          <div className="mp-id-seg">
            <button type="button" className={!tryDark ? 'is-on' : ''} onClick={() => setTryDark(false)}>
              <Sun size={14} /> فاتح
            </button>
            <button type="button" className={tryDark ? 'is-on' : ''} onClick={() => setTryDark(true)}>
              <Moon size={14} /> داكن
            </button>
          </div>
          {tryChanged && (
            <button
              type="button"
              className="mp-btn is-quiet is-sm"
              onClick={() => {
                setTryColor(DEFAULT_TRY_COLOR);
                setTryRadius(DEFAULT_TRY_RADIUS);
              }}
            >
              <RotateCcw size={14} /> رجوع للأصل
            </button>
          )}
        </div>
        <div
          className={`mp-id-preview is-try${tryDark ? ' theme-dark' : ''}`}
          data-home-theme={tryDark ? 'dark' : 'light'}
          style={tryStyle}
        >
          <Samples />
        </div>
        <div className="mp-id-snippet">
          <pre dir="ltr">{trySnippet}</pre>
          <CopyButton text={trySnippet} label="الكود" />
        </div>
      </div>
    </section>
  );
};
