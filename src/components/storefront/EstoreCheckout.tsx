import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, ChevronDown, X } from 'lucide-react';

/* Config store checkout page (panomobile «معلومات التوصيل» parity): phone, then
   name / governorate / area / nearest landmark / note, then a short review and confirm. */

export interface EstoreCheckoutLine {
  key: string;
  name: string;
  qty: number;
  unitPrice: number;
  img?: string;
}

export interface EstoreCheckoutProps {
  lines: EstoreCheckoutLine[];
  subtotal: number;
  formatMoney: (v: number) => string;
  zones: Array<{ area: string; fee: number }>;
  zoneIdx: number;
  setZoneIdx: (i: number) => void;
  name: string;
  setName: (v: string) => void;
  phone: string;
  setPhone: (v: string) => void;
  area: string;
  setArea: (v: string) => void;
  landmark: string;
  setLandmark: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  submitting: boolean;
  onSubmit: () => void;
  onBackToCart: () => void;
}

const digitsOnly = (v: string) =>
  v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^\d]/g, '');

export const EstoreCheckout: React.FC<EstoreCheckoutProps> = (p) => {
  const [step, setStep] = useState<'form' | 'review'>('form');
  const [govOpen, setGovOpen] = useState(false);
  const [tried, setTried] = useState(false);

  const phoneDigits = digitsOnly(p.phone);
  const phoneOk = /^0?7\d{9}$/.test(phoneDigits);
  const nameOk = p.name.trim().length >= 2;
  const zoneOk = p.zoneIdx >= 0 && p.zoneIdx < p.zones.length;
  const areaOk = p.area.trim().length >= 2;
  const formOk = phoneOk && nameOk && zoneOk && areaOk;
  const fee = zoneOk ? Number(p.zones[p.zoneIdx].fee) || 0 : 0;
  const thumbs = useMemo(() => p.lines.filter((l) => l.img).slice(0, 3), [p.lines]);

  const goReview = () => {
    setTried(true);
    if (!formOk) return;
    setStep('review');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="mp-co">
      <div className="mp-co-wrap">
        <div className="mp-co-top">
          <h1>معلومات التوصيل</h1>
          <button type="button" className="mp-co-back" onClick={p.onBackToCart}>
            عرض السلة
          </button>
        </div>
        <div className="mp-co-lead">
          <CheckCircle2 size={17} />
          <span>اكتب رقمك وعنوانك مرة وحدة بس — نحفظها حتى يكون طلبك القادم أسرع</span>
        </div>

        <div className="mp-co-grid">
          <div className="mp-co-main">
            {step === 'form' ? (
              <>
                <section className="mp-co-step">
                  <div className="mp-co-step-h">
                    <span className="mp-co-n">1</span>
                    <b>رقم الهاتف</b>
                  </div>
                  <label className="mp-co-lbl" htmlFor="mp-co-tel">رقم الهاتف</label>
                  <div className={`mp-co-tel ${tried && !phoneOk ? 'is-bad' : ''}`}>
                    <span className="mp-co-cc" dir="ltr">+964</span>
                    <input
                      id="mp-co-tel"
                      type="tel"
                      inputMode="numeric"
                      dir="ltr"
                      autoComplete="tel-national"
                      placeholder="7XX XXX XXXX"
                      value={p.phone}
                      onChange={(e) => p.setPhone(e.target.value)}
                    />
                  </div>
                  <p className={`mp-co-hint ${tried && !phoneOk ? 'is-bad' : ''}`}>
                    {tried && !phoneOk ? 'رقم الهاتف غير صحيح (مثال: 07XX XXX XXXX)' : 'الرجاء ادخل رقم هاتفك'}
                  </p>
                </section>

                <section className="mp-co-step">
                  <div className="mp-co-step-h">
                    <span className="mp-co-n">2</span>
                    <b>عنوان التوصيل</b>
                  </div>
                  <h3 className="mp-co-h">وين نوصل طلبك؟</h3>

                  <label className="mp-co-lbl" htmlFor="mp-co-name">الاسم</label>
                  <input
                    id="mp-co-name"
                    className={`mp-co-in ${tried && !nameOk ? 'is-bad' : ''}`}
                    placeholder="الاسم الكامل"
                    autoComplete="name"
                    value={p.name}
                    onChange={(e) => p.setName(e.target.value)}
                  />

                  <label className="mp-co-lbl">المحافظة</label>
                  <button
                    type="button"
                    className={`mp-co-in mp-co-pick ${zoneOk ? '' : 'is-empty'} ${tried && !zoneOk ? 'is-bad' : ''}`}
                    onClick={() => setGovOpen(true)}
                  >
                    <span>{zoneOk ? p.zones[p.zoneIdx].area : 'اختر المحافظة'}</span>
                    <ChevronDown size={18} />
                  </button>

                  <label className="mp-co-lbl" htmlFor="mp-co-area">المنطقة</label>
                  <input
                    id="mp-co-area"
                    className={`mp-co-in ${tried && !areaOk ? 'is-bad' : ''}`}
                    placeholder="اكتب اسم المنطقة أو الحي"
                    value={p.area}
                    onChange={(e) => p.setArea(e.target.value)}
                  />

                  <label className="mp-co-lbl" htmlFor="mp-co-lm">
                    أقرب نقطة دالة <small>اختياري</small>
                  </label>
                  <input
                    id="mp-co-lm"
                    className="mp-co-in"
                    placeholder="مثال: قرب جامع الرحمن، مقابل الصيدلية"
                    value={p.landmark}
                    onChange={(e) => p.setLandmark(e.target.value)}
                  />
                </section>

                <section className="mp-co-step is-note">
                  <label className="mp-co-lbl" htmlFor="mp-co-note">
                    ملاحظة على الطلب <small>اختياري</small>
                  </label>
                  <textarea
                    id="mp-co-note"
                    className="mp-co-in mp-co-ta"
                    rows={3}
                    placeholder="مثال: توصيل بعد 3 عصراً، أو تأكيد يشتغل على جهاز ايفون"
                    value={p.notes}
                    onChange={(e) => p.setNotes(e.target.value)}
                  />
                </section>

                <button type="button" className={`mp-co-btn ${formOk ? '' : 'is-soft'}`} onClick={goReview}>
                  حفظ ومتابعة
                </button>
              </>
            ) : (
              <>
                <section className="mp-co-step">
                  <div className="mp-co-step-h">
                    <span className="mp-co-n">✓</span>
                    <b>عنوان التوصيل</b>
                    <button type="button" className="mp-co-edit" onClick={() => setStep('form')}>
                      تعديل
                    </button>
                  </div>
                  <div className="mp-co-addr">
                    <b>{p.name.trim()}</b>
                    <span dir="ltr">+964 {phoneDigits.replace(/^0/, '')}</span>
                    <span>
                      {p.zones[p.zoneIdx]?.area} — {p.area.trim()}
                      {p.landmark.trim() ? ` — ${p.landmark.trim()}` : ''}
                    </span>
                    {p.notes.trim() ? <small>ملاحظة: {p.notes.trim()}</small> : null}
                  </div>
                </section>

                <section className="mp-co-step">
                  <div className="mp-co-step-h">
                    <span className="mp-co-n">3</span>
                    <b>مراجعة الطلب</b>
                  </div>
                  <div className="mp-co-lines">
                    {p.lines.map((l) => (
                      <div className="mp-co-line" key={l.key}>
                        <span className="mp-co-line-img">{l.img ? <img src={l.img} alt="" /> : null}</span>
                        <span className="mp-co-line-n">
                          {l.name}
                          <small>× {l.qty}</small>
                        </span>
                        <b className="tabular-nums">{p.formatMoney(l.unitPrice * l.qty)}</b>
                      </div>
                    ))}
                  </div>
                  <div className="mp-co-tot">
                    <div>
                      <span>المجموع الفرعي</span>
                      <b className="tabular-nums">{p.formatMoney(p.subtotal)}</b>
                    </div>
                    <div>
                      <span>التوصيل</span>
                      <b className="tabular-nums">{p.formatMoney(fee)}</b>
                    </div>
                    <div className="is-grand">
                      <span>الإجمالي</span>
                      <b className="tabular-nums">{p.formatMoney(p.subtotal + fee)}</b>
                    </div>
                  </div>
                  <div className="mp-co-cod">
                    <Banknote size={16} />
                    <span>الدفع عند الاستلام</span>
                  </div>
                </section>

                <button type="button" className="mp-co-btn" disabled={p.submitting} onClick={p.onSubmit}>
                  {p.submitting ? <span className="mp-pfx-spin is-light" aria-hidden /> : 'تأكيد الطلب'}
                </button>
              </>
            )}
          </div>

          <aside className="mp-co-sum">
            <div className="mp-co-sum-items">
              {thumbs.map((l) => (
                <span key={l.key} className="mp-co-sum-img">
                  <img src={l.img} alt="" />
                </span>
              ))}
            </div>
            <div className="mp-co-sum-row">
              <span>المجموع الفرعي</span>
              <b className="tabular-nums">{p.formatMoney(p.subtotal)}</b>
            </div>
            <small>{step === 'review' ? `+ التوصيل ${p.formatMoney(fee)}` : 'غير شامل التوصيل'}</small>
          </aside>
        </div>
      </div>

      {govOpen && (
        <div className="mp-co-gov-bg" onClick={() => setGovOpen(false)} role="dialog" aria-modal="true">
          <div className="mp-co-gov" onClick={(e) => e.stopPropagation()}>
            <div className="mp-co-gov-h">
              <b>اختر المحافظة</b>
              <button type="button" aria-label="إغلاق" onClick={() => setGovOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div className="mp-co-gov-list">
              {p.zones.map((z, i) => (
                <button
                  type="button"
                  key={z.area + i}
                  className={i === p.zoneIdx ? 'is-sel' : ''}
                  onClick={() => {
                    p.setZoneIdx(i);
                    setGovOpen(false);
                  }}
                >
                  {z.area}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EstoreCheckout;
