/**
 * Editor for the «اطلب واحصل على هدية» addon: a short list of offers, each one
 * «اطلب [عدد] [صنف] ← خذ [هدية] مجاناً» with optional days / hours.
 */
import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { AppSelect } from '../AppSelect';
import type { MenuItem } from '../../types';
import { describeBuyGetOffer, type BuyGetOffer } from '../../utils/buyGetGift';

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const hourLabel = (h: number) => {
  const hh = ((h + 11) % 12) + 1;
  return `${hh}:00 ${h < 12 ? 'صباحاً' : 'مساءً'}`;
};

export function newBuyGetOffer(): BuyGetOffer {
  return {
    id: `bg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    active: true,
    buyItemId: '',
    buyQty: 2,
    giftItemId: '',
    giftQty: 1,
  };
}

interface Props {
  offers: BuyGetOffer[];
  onChange: (next: BuyGetOffer[]) => void;
  items: MenuItem[];
  isStore?: boolean;
}

export const BuyGetGiftEditor: React.FC<Props> = ({ offers, onChange, items, isStore }) => {
  const itemWord = isStore ? 'المنتج' : 'الصنف';
  const itemOptions = items
    .filter((it) => it && it.id && it.n)
    .map((it) => ({ value: String(it.id), label: String(it.n) }));
  const byId = (id: string) => items.find((it) => String(it.id) === String(id));
  const nameOf = (id: string) => byId(id)?.n || '…';
  const sizesOf = (id: string) =>
    (byId(id)?.sizes || []).map((s) => String(s?.n || '').trim()).filter(Boolean);

  const patch = (idx: number, p: Partial<BuyGetOffer>) =>
    onChange(offers.map((o, i) => (i === idx ? { ...o, ...p } : o)));

  return (
    <div className="mp-bg-gift-ed">
      <p className="mp-bg-gift-hint">
        مثال: «اطلب 2 فاهيتا والثالثة مجاناً» أو «اطلب 2 بيتزا وسط وخذ بيتزا صغير مجاناً». الهدية تنضاف لسلة
        الزبون تلقائياً بسعر صفر، وتتكرر كل ما يكمّل العدد.
      </p>

      {offers.map((o, idx) => {
        const buySizes = sizesOf(o.buyItemId);
        const giftSizes = sizesOf(o.giftItemId);
        const hasSchedule =
          (Array.isArray(o.days) && o.days.length > 0) ||
          (typeof o.startHour === 'number' && typeof o.endHour === 'number');
        const ready = o.buyItemId && o.giftItemId;
        return (
          <div key={o.id} className={`mp-bg-gift-card${o.active === false ? ' is-off' : ''}`}>
            <div className="mp-bg-gift-card-head">
              <strong>عرض {idx + 1}</strong>
              <label className="mp-bg-gift-switch">
                <input
                  type="checkbox"
                  checked={o.active !== false}
                  onChange={(e) => patch(idx, { active: e.target.checked })}
                />
                <span>{o.active !== false ? 'شغّال' : 'متوقف'}</span>
              </label>
              <button
                type="button"
                className="mp-bg-gift-del"
                aria-label="حذف العرض"
                onClick={() => onChange(offers.filter((_, i) => i !== idx))}
              >
                <Trash2 size={16} />
              </button>
            </div>

            <div className="mp-bg-gift-row">
              <span className="mp-bg-gift-lbl">اطلب</span>
              <input
                type="number"
                min={1}
                max={20}
                className="mp-addon-modal-input mp-bg-gift-num"
                value={o.buyQty}
                onChange={(e) =>
                  patch(idx, { buyQty: Math.min(20, Math.max(1, Math.floor(Number(e.target.value) || 1))) })
                }
              />
              <div className="mp-bg-gift-pick">
                <AppSelect
                  title={`اختر ${itemWord}`}
                  placeholder={`اختر ${itemWord}`}
                  searchable
                  searchPlaceholder="ابحث بالاسم..."
                  value={o.buyItemId}
                  onChange={(v) =>
                    patch(idx, {
                      buyItemId: v,
                      buySize: '',
                      ...(o.giftItemId ? {} : { giftItemId: v, giftSize: sizesOf(v)[0] || '' }),
                    })
                  }
                  options={itemOptions}
                />
              </div>
              {buySizes.length > 0 && (
                <div className="mp-bg-gift-size">
                  <AppSelect
                    title="الحجم"
                    value={o.buySize || ''}
                    onChange={(v) => patch(idx, { buySize: v })}
                    options={[{ value: '', label: 'أي حجم' }, ...buySizes.map((s) => ({ value: s, label: s }))]}
                  />
                </div>
              )}
            </div>

            <div className="mp-bg-gift-row">
              <span className="mp-bg-gift-lbl">وخذ</span>
              <input
                type="number"
                min={1}
                max={10}
                className="mp-addon-modal-input mp-bg-gift-num"
                value={o.giftQty ?? 1}
                onChange={(e) =>
                  patch(idx, { giftQty: Math.min(10, Math.max(1, Math.floor(Number(e.target.value) || 1))) })
                }
              />
              <div className="mp-bg-gift-pick">
                <AppSelect
                  title="اختر الهدية"
                  placeholder="اختر الهدية"
                  searchable
                  searchPlaceholder="ابحث بالاسم..."
                  value={o.giftItemId}
                  onChange={(v) => patch(idx, { giftItemId: v, giftSize: sizesOf(v)[0] || '' })}
                  options={itemOptions}
                />
              </div>
              {giftSizes.length > 0 && (
                <div className="mp-bg-gift-size">
                  <AppSelect
                    title="حجم الهدية"
                    value={o.giftSize || giftSizes[0]}
                    onChange={(v) => patch(idx, { giftSize: v })}
                    options={giftSizes.map((s) => ({ value: s, label: s }))}
                  />
                </div>
              )}
              <span className="mp-bg-gift-lbl">مجاناً 🎁</span>
            </div>

            {ready && (
              <div className="mp-bg-gift-preview">
                🎁 {describeBuyGetOffer({ ...o, giftSize: o.giftSize || giftSizes[0] || '' }, nameOf)}
              </div>
            )}

            <details className="mp-bg-gift-more" open={hasSchedule || undefined}>
              <summary>خيارات إضافية (اختياري)</summary>
              <label className="f">
                عنوان العرض بالمنيو (اتركه فارغ حتى يُكتب تلقائياً)
                <input
                  type="text"
                  maxLength={70}
                  className="mp-addon-modal-input"
                  value={o.title || ''}
                  onChange={(e) => patch(idx, { title: e.target.value })}
                />
              </label>
              <label className="f">
                أكثر عدد هدايا بالطلب الواحد (0 = بدون حد)
                <input
                  type="number"
                  min={0}
                  max={99}
                  className="mp-addon-modal-input"
                  value={o.maxGifts ?? 0}
                  onChange={(e) => patch(idx, { maxGifts: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                />
              </label>
              <div className="mp-bg-gift-days">
                <span>أيام العرض (بدون اختيار = كل الأيام)</span>
                <div>
                  {DAYS.map((d, di) => {
                    const on = Array.isArray(o.days) && o.days.includes(di);
                    return (
                      <button
                        key={d}
                        type="button"
                        className={`mp-bg-gift-day${on ? ' is-on' : ''}`}
                        onClick={() => {
                          const cur = Array.isArray(o.days) ? o.days : [];
                          patch(idx, { days: on ? cur.filter((x) => x !== di) : [...cur, di].sort() });
                        }}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="mp-addon-two-col">
                <div className="f">
                  من الساعة
                  <AppSelect
                    title="من الساعة"
                    value={typeof o.startHour === 'number' ? String(o.startHour) : ''}
                    onChange={(v) => patch(idx, { startHour: v === '' ? undefined : Number(v) })}
                    options={[
                      { value: '', label: 'طول اليوم' },
                      ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) })),
                    ]}
                  />
                </div>
                <div className="f">
                  إلى الساعة
                  <AppSelect
                    title="إلى الساعة"
                    value={typeof o.endHour === 'number' ? String(o.endHour) : ''}
                    onChange={(v) => patch(idx, { endHour: v === '' ? undefined : Number(v) })}
                    options={[
                      { value: '', label: 'طول اليوم' },
                      ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) })),
                    ]}
                  />
                </div>
              </div>
            </details>
          </div>
        );
      })}

      {offers.length < 20 && (
        <button type="button" className="mp-bg-gift-add" onClick={() => onChange([...offers, newBuyGetOffer()])}>
          <Plus size={16} /> {offers.length ? 'أضف عرض جديد' : 'أضف أول عرض'}
        </button>
      )}
    </div>
  );
};

export default BuyGetGiftEditor;
