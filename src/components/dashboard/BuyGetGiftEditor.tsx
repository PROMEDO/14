/**
 * Editor for the «اطلب واحصل على هدية» addon. Each offer:
 *   اطلب [عدد] من [أصناف محددة | قسم كامل] [الحجم]  ←  وخذ [عدد] [هدية: صنف/أصناف/قسم] [الحجم] مجاناً
 * Several gift items or a whole gift category = the customer picks the gift in the cart.
 */
import React from 'react';
import { Plus, Trash2, X, Gift, ShoppingBag } from 'lucide-react';
import { AppSelect } from '../AppSelect';
import type { MenuItem } from '../../types';
import { describeBuyGetOffer, offerBuyIds, offerGiftIds, type BuyGetOffer } from '../../utils/buyGetGift';

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const hourLabel = (h: number) => {
  const hh = ((h + 11) % 12) + 1;
  return `${hh}:00 ${h < 12 ? 'صباحاً' : 'مساءً'}`;
};

export function newBuyGetOffer(): BuyGetOffer {
  return {
    id: `bg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    active: true,
    buyItemIds: [],
    buyQty: 2,
    giftItemIds: [],
    giftQty: 1,
  };
}

interface Cat {
  id: string;
  n: string;
}

interface Props {
  offers: BuyGetOffer[];
  onChange: (next: BuyGetOffer[]) => void;
  items: MenuItem[];
  categories?: Cat[];
  isStore?: boolean;
}

/** Normalise an offer from the first version (single ids) to the list form. */
const upgrade = (o: BuyGetOffer): BuyGetOffer => ({
  ...o,
  buyItemIds: offerBuyIds(o),
  giftItemIds: offerGiftIds(o),
  buyItemId: undefined,
  giftItemId: undefined,
});

interface SideProps {
  kind: 'buy' | 'gift';
  qty: number;
  qtyMax: number;
  onQty: (n: number) => void;
  ids: string[];
  catId?: string;
  size?: string;
  onIds: (ids: string[]) => void;
  onCat: (catId: string | undefined) => void;
  onSize: (s: string) => void;
  items: MenuItem[];
  categories: Cat[];
  itemWord: string;
}

const Side: React.FC<SideProps> = ({ kind, qty, qtyMax, onQty, ids, catId, size, onIds, onCat, onSize, items, categories, itemWord }) => {
  const mode: 'items' | 'cat' = catId ? 'cat' : 'items';
  const byId = new Map(items.map((it) => [String(it.id), it] as const));
  const pool = mode === 'cat' ? items.filter((it) => String(it.cat) === String(catId)) : ids.map((id) => byId.get(id)).filter(Boolean) as MenuItem[];
  const sizes = [...new Set(pool.flatMap((it) => (it.sizes || []).map((s) => String(s?.n || '').trim()).filter(Boolean)))];
  const isGift = kind === 'gift';
  const choice = isGift && (mode === 'cat' || ids.length > 1);
  return (
    <div className={`mp-bgx-side is-${kind}`}>
      <div className="mp-bgx-side-head">
        <span className="mp-bgx-side-ico">{isGift ? <Gift size={16} /> : <ShoppingBag size={16} />}</span>
        <strong>{isGift ? 'وخذ مجاناً' : 'لما الزبون يطلب'}</strong>
        <input
          type="number"
          min={1}
          max={qtyMax}
          className="mp-bgx-num"
          aria-label="العدد"
          value={qty}
          onChange={(e) => onQty(Math.min(qtyMax, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
        />
        <div className="mp-bgx-seg" role="tablist">
          <button type="button" className={mode === 'items' ? 'is-on' : ''} onClick={() => onCat(undefined)}>
            {isGift ? 'هدية محددة' : `${itemWord} محددة`}
          </button>
          <button
            type="button"
            className={mode === 'cat' ? 'is-on' : ''}
            onClick={() => onCat(catId || categories[0]?.id || undefined)}
            disabled={!categories.length}
          >
            قسم كامل
          </button>
        </div>
      </div>

      {mode === 'cat' ? (
        <AppSelect
          title="اختر القسم"
          placeholder="اختر القسم"
          value={catId || ''}
          onChange={(v) => onCat(v)}
          options={categories.map((c) => ({ value: c.id, label: c.n }))}
        />
      ) : (
        <>
          {ids.length > 0 && (
            <div className="mp-bgx-chips">
              {ids.map((id) => (
                <span key={id} className="mp-bgx-chip">
                  {byId.get(id)?.n || '…'}
                  <button type="button" aria-label="إزالة" onClick={() => onIds(ids.filter((x) => x !== id))}>
                    <X size={13} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <AppSelect
            title={ids.length ? 'أضف صنف آخر' : `اختر ${isGift ? 'الهدية' : itemWord}`}
            placeholder={ids.length ? '+ أضف صنف آخر' : `اختر ${isGift ? 'الهدية' : itemWord}`}
            searchable
            searchPlaceholder="ابحث بالاسم..."
            value=""
            onChange={(v) => v && !ids.includes(v) && onIds([...ids, v])}
            options={items
              .filter((it) => it && it.id && it.n && !ids.includes(String(it.id)))
              .map((it) => ({ value: String(it.id), label: String(it.n) }))}
          />
        </>
      )}

      {sizes.length > 0 && (
        <div className="mp-bgx-sizes">
          <span>الحجم:</span>
          {!isGift && (
            <button type="button" className={!size ? 'is-on' : ''} onClick={() => onSize('')}>
              أي حجم
            </button>
          )}
          {sizes.map((s) => (
            <button
              key={s}
              type="button"
              className={(size || (isGift ? sizes[0] : '')) === s ? 'is-on' : ''}
              onClick={() => onSize(s)}
            >
              {s}
            </button>
          ))}
        </div>
      )}
      {choice && <p className="mp-bgx-note">🎁 الزبون يختار هديته من هذي الخيارات داخل السلة.</p>}
    </div>
  );
};

export const BuyGetGiftEditor: React.FC<Props> = ({ offers, onChange, items, categories = [], isStore }) => {
  const itemWord = isStore ? 'منتجات' : 'أصناف';
  const list = offers.map(upgrade);
  const nameOf = (id: string) => items.find((it) => String(it.id) === String(id))?.n || '…';
  const catNameOf = (id: string) => categories.find((c) => c.id === id)?.n || '';
  const patch = (idx: number, p: Partial<BuyGetOffer>) =>
    onChange(list.map((o, i) => (i === idx ? { ...o, ...p } : o)));

  return (
    <div className="mp-bgx">
      <p className="mp-bgx-hint">
        مثال: «أي بيتزا وسط من قسم البيتزا ← بيتزا صغير مجاناً يختارها الزبون»، أو «2 فاهيتا والثالثة مجاناً». الهدية
        تنضاف للسلة تلقائياً بسعر صفر وتتكرر كل ما يكمّل العدد.
      </p>

      {list.map((o, idx) => {
        const buyIds = o.buyItemIds || [];
        const giftIds = o.giftItemIds || [];
        const ready = (buyIds.length || o.buyCatId) && (giftIds.length || o.giftCatId);
        const hasSchedule =
          (Array.isArray(o.days) && o.days.length > 0) ||
          (typeof o.startHour === 'number' && typeof o.endHour === 'number');
        return (
          <div key={o.id} className={`mp-bgx-card${o.active === false ? ' is-off' : ''}`}>
            <div className="mp-bgx-card-head">
              <strong>عرض {idx + 1}</strong>
              <label className="mp-bgx-switch">
                <input type="checkbox" checked={o.active !== false} onChange={(e) => patch(idx, { active: e.target.checked })} />
                <span>{o.active !== false ? 'شغّال' : 'متوقف'}</span>
              </label>
              <button type="button" className="mp-bgx-del" aria-label="حذف العرض" onClick={() => onChange(list.filter((_, i) => i !== idx))}>
                <Trash2 size={16} />
              </button>
            </div>

            <Side
              kind="buy"
              qty={o.buyQty}
              qtyMax={20}
              onQty={(n) => patch(idx, { buyQty: n })}
              ids={buyIds}
              catId={o.buyCatId}
              size={o.buySize}
              onIds={(ids) => patch(idx, { buyItemIds: ids, buySize: '' })}
              onCat={(c) => patch(idx, { buyCatId: c, buySize: '' })}
              onSize={(s) => patch(idx, { buySize: s })}
              items={items}
              categories={categories}
              itemWord={itemWord}
            />
            <Side
              kind="gift"
              qty={o.giftQty ?? 1}
              qtyMax={10}
              onQty={(n) => patch(idx, { giftQty: n })}
              ids={giftIds}
              catId={o.giftCatId}
              size={o.giftSize}
              onIds={(ids) => patch(idx, { giftItemIds: ids, giftSize: '' })}
              onCat={(c) => patch(idx, { giftCatId: c, giftSize: '' })}
              onSize={(s) => patch(idx, { giftSize: s })}
              items={items}
              categories={categories}
              itemWord={itemWord}
            />

            {ready && <div className="mp-bgx-preview">🎁 {describeBuyGetOffer(o, nameOf, catNameOf)}</div>}

            <details className="mp-bgx-more" open={hasSchedule || undefined}>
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
              <div className="mp-bgx-days">
                <span>أيام العرض (بدون اختيار = كل الأيام)</span>
                <div>
                  {DAYS.map((d, di) => {
                    const on = Array.isArray(o.days) && o.days.includes(di);
                    return (
                      <button
                        key={d}
                        type="button"
                        className={on ? 'is-on' : ''}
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
                    options={[{ value: '', label: 'طول اليوم' }, ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))]}
                  />
                </div>
                <div className="f">
                  إلى الساعة
                  <AppSelect
                    title="إلى الساعة"
                    value={typeof o.endHour === 'number' ? String(o.endHour) : ''}
                    onChange={(v) => patch(idx, { endHour: v === '' ? undefined : Number(v) })}
                    options={[{ value: '', label: 'طول اليوم' }, ...Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourLabel(h) }))]}
                  />
                </div>
              </div>
            </details>
          </div>
        );
      })}

      {list.length < 20 && (
        <button type="button" className="mp-bgx-add" onClick={() => onChange([...list, newBuyGetOffer()])}>
          <Plus size={16} /> {list.length ? 'أضف عرض جديد' : 'أضف أول عرض'}
        </button>
      )}
    </div>
  );
};

export default BuyGetGiftEditor;
