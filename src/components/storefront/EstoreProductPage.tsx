import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Minus,
  Plus,
  Star,
  ShieldCheck,
  Truck,
  RotateCcw,
  BadgeCheck,
  ChevronLeft,
  Store,
  MessageCircle,
  Heart,
} from 'lucide-react';
import type { MenuItem } from '../../types';

/**
 * EstoreProductPage
 * ------------------
 * Full e-commerce product page for STORE-mode storefronts (projectType === 'store').
 * Rendered in place of the simple restaurant item sheet so that the store theme is
 * completely independent from the restaurant layout.
 *
 * Panorama-parity blocks: image gallery, breadcrumb, brand + rating, price with
 * savings & discount %, sold count + stock, variant swatches, qty + add-to-cart +
 * WhatsApp order + favorite, specs table, trust badges, reviews summary, related.
 *
 * It is purely presentational: all cart/price/favorite state is owned by the parent
 * (CustomerMenu) and passed through props, so the existing checkout flow is reused.
 */

export interface EstoreProductVariant {
  n: string;
  p: number;
  /** optional colour swatch (hex) for colour variants */
  swatch?: string;
}

export interface EstoreProductSpec {
  k: string;
  v: string;
}

export interface EstoreProductPageProps {
  product: MenuItem;
  categoryName?: string;
  storeName: string;
  currency: string;
  formatNumber: (n: number) => string;
  /** current (possibly discounted) unit price of the base product */
  basePrice: number;
  /** original price before discount, 0 when there is none */
  beforePrice: number;
  /** total unit price including the selected variant/extras */
  unitPrice: number;

  variants: EstoreProductVariant[];
  selectedVariantName: string | null;
  onSelectVariant: (v: EstoreProductVariant) => void;

  qty: number;
  setQty: React.Dispatch<React.SetStateAction<number>>;
  note: string;
  setNote: (v: string) => void;

  onAddToCart: () => void;
  waHref: string;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;

  brandColor: string;
  brandInk: string;
  isLightMenu: boolean;

  reviewAvg?: number;
  reviewCount?: number;
  onScrollToReviews?: () => void;

  relatedItems: MenuItem[];
  onOpenProduct: (it: MenuItem) => void;

  onClose: () => void;
}

const PLACEHOLDER_GRADIENT =
  'linear-gradient(135deg, rgba(15,118,110,0.10), rgba(15,118,110,0.02))';

function Stars({ value, size = 15 }: { value: number; size?: number }) {
  const full = Math.round(value);
  return (
    <span style={{ display: 'inline-flex', gap: '1px', color: '#f59e0b' }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Star key={i} size={size} fill={i < full ? 'currentColor' : 'none'} strokeWidth={2} />
      ))}
    </span>
  );
}

const EstoreProductPage: React.FC<EstoreProductPageProps> = ({
  product,
  categoryName,
  storeName,
  currency,
  formatNumber,
  basePrice,
  beforePrice,
  unitPrice,
  variants,
  selectedVariantName,
  onSelectVariant,
  qty,
  setQty,
  note,
  setNote,
  onAddToCart,
  waHref,
  isFavorite,
  onToggleFavorite,
  brandColor,
  brandInk,
  isLightMenu,
  reviewAvg,
  reviewCount,
  onScrollToReviews,
  relatedItems,
  onOpenProduct,
  onClose,
}) => {
  const images = useMemo<string[]>(() => {
    const arr = Array.isArray((product as any).images)
      ? ((product as any).images as string[]).filter(Boolean)
      : [];
    if (arr.length) return arr;
    return product.img ? [product.img] : [];
  }, [product]);

  const [activeImg, setActiveImg] = useState(0);
  useEffect(() => {
    setActiveImg(0);
  }, [product.id]);

  const brand = String((product as any).brand || '').trim();
  const soldCount = Number((product as any).soldCount || 0);
  const stock = (product as any).stock;
  const inStock = stock === undefined || stock === null ? true : Number(stock) > 0;
  const specs = (Array.isArray((product as any).specs) ? (product as any).specs : []) as EstoreProductSpec[];

  const savings = beforePrice > basePrice ? beforePrice - basePrice : 0;
  const discountPct = savings > 0 && beforePrice > 0 ? Math.round((savings / beforePrice) * 100) : 0;

  const line = isLightMenu ? 'rgba(2,32,54,0.10)' : 'rgba(255,255,255,0.10)';

  const trust = [
    { icon: <Truck size={18} />, t: 'توصيل لكل محافظات العراق' },
    { icon: <BadgeCheck size={18} />, t: 'الدفع عند الاستلام' },
    { icon: <ShieldCheck size={18} />, t: 'ضمان الوكيل الرسمي' },
    { icon: <RotateCcw size={18} />, t: 'استبدال مجاني خلال 48 ساعة' },
  ];

  return (
    <div className="mp-pdp" onClick={(e) => e.stopPropagation()}>
      {/* ---- Top bar ---- */}
      <div className="mp-pdp-topbar">
        <button type="button" className="mp-pdp-iconbtn" aria-label="رجوع" onClick={onClose}>
          <ChevronLeft size={20} style={{ transform: 'rotate(180deg)' }} />
        </button>
        <div className="mp-pdp-breadcrumb">
          <Store size={14} />
          <span>{storeName}</span>
          {categoryName ? (
            <>
              <span className="mp-pdp-bc-sep">/</span>
              <span>{categoryName}</span>
            </>
          ) : null}
        </div>
        <button type="button" className="mp-pdp-iconbtn" aria-label="إغلاق" onClick={onClose}>
          <X size={20} />
        </button>
      </div>

      <div className="mp-pdp-scroll">
        {/* ---- Gallery ---- */}
        <div className="mp-pdp-gallery">
          <div className="mp-pdp-mainimg" style={{ background: PLACEHOLDER_GRADIENT }}>
            {images.length ? (
              <img
                src={images[Math.min(activeImg, images.length - 1)]}
                alt={product.n}
                decoding="async"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="mp-pdp-noimg">
                <Store size={40} />
              </div>
            )}
            {discountPct > 0 && <span className="mp-pdp-discbadge">-{discountPct}%</span>}
            {onToggleFavorite && (
              <button
                type="button"
                className={`mp-pdp-fav ${isFavorite ? 'is-on' : ''}`}
                aria-label={isFavorite ? 'إزالة من المفضلة' : 'حفظ في المفضلة'}
                onClick={onToggleFavorite}
              >
                <Heart size={18} fill={isFavorite ? 'currentColor' : 'none'} strokeWidth={2} />
              </button>
            )}
          </div>
          {images.length > 1 && (
            <div className="mp-pdp-thumbs">
              {images.map((src, i) => (
                <button
                  key={src + i}
                  type="button"
                  className={`mp-pdp-thumb ${i === activeImg ? 'is-active' : ''}`}
                  onClick={() => setActiveImg(i)}
                  aria-label={`صورة ${i + 1}`}
                >
                  <img src={src} alt="" decoding="async" referrerPolicy="no-referrer" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ---- Info ---- */}
        <div className="mp-pdp-info">
          {brand ? <div className="mp-pdp-brand">البائع: {brand}</div> : null}
          <h1 className="mp-pdp-title">{product.n}</h1>

          <div className="mp-pdp-meta">
            {typeof reviewAvg === 'number' && (reviewCount || 0) > 0 ? (
              <button type="button" className="mp-pdp-rating" onClick={onScrollToReviews}>
                <Stars value={reviewAvg} />
                <span className="mp-pdp-rating-n">
                  {reviewAvg.toFixed(1)} ({reviewCount})
                </span>
              </button>
            ) : null}
            {soldCount > 0 ? <span className="mp-pdp-sold">تم بيع {formatNumber(soldCount)}</span> : null}
            <span className={`mp-pdp-stock ${inStock ? 'ok' : 'out'}`}>
              {inStock ? 'متوفر' : 'غير متوفر'}
            </span>
          </div>

          {/* Price */}
          <div className="mp-pdp-pricebox">
            <div className="mp-pdp-price tabular-nums">
              {formatNumber(basePrice)} <span className="mp-pdp-cur">{currency}</span>
            </div>
            {savings > 0 && (
              <>
                <div className="mp-pdp-oldprice tabular-nums">
                  {formatNumber(beforePrice)} {currency}
                </div>
                <div className="mp-pdp-save tabular-nums">
                  وفّر {formatNumber(savings)} {currency}
                </div>
              </>
            )}
          </div>

          {/* Variants */}
          {variants.length > 0 && (
            <div className="mp-pdp-variants">
              <div className="mp-pdp-section-h">الخيار المتاح</div>
              <div className="mp-pdp-variant-row">
                {variants.map((v, i) => {
                  const active = selectedVariantName === v.n;
                  return (
                    <button
                      key={v.n + i}
                      type="button"
                      className={`mp-pdp-variant ${active ? 'is-active' : ''}`}
                      onClick={() => onSelectVariant(v)}
                    >
                      {v.swatch ? (
                        <span className="mp-pdp-swatch" style={{ background: v.swatch }} />
                      ) : null}
                      <span>{v.n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Description */}
          {product.d ? (
            <div className="mp-pdp-desc">
              <div className="mp-pdp-section-h">الوصف</div>
              <p>{product.d}</p>
            </div>
          ) : null}

          {/* Specs */}
          {specs.length > 0 && (
            <div className="mp-pdp-specs">
              <div className="mp-pdp-section-h">المواصفات</div>
              <table>
                <tbody>
                  {specs.map((s, i) => (
                    <tr key={s.k + i}>
                      <td className="mp-pdp-spec-k">{s.k}</td>
                      <td className="mp-pdp-spec-v">{s.v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Trust badges */}
          <div className="mp-pdp-trust">
            {trust.map((b, i) => (
              <div key={i} className="mp-pdp-trust-item">
                <span className="mp-pdp-trust-ic">{b.icon}</span>
                <span>{b.t}</span>
              </div>
            ))}
          </div>

          {/* Order note */}
          <div className="mp-pdp-note">
            <div className="mp-pdp-section-h">ملاحظة على الطلب (اختياري)</div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="أي ملاحظة أو تفاصيل إضافية؟"
              rows={2}
            />
          </div>

          {/* Related */}
          {relatedItems.length > 0 && (
            <div className="mp-pdp-related">
              <div className="mp-pdp-section-h">قد يعجبك أيضاً</div>
              <div className="mp-pdp-related-row">
                {relatedItems.slice(0, 8).map((it) => (
                  <button
                    key={it.id}
                    type="button"
                    className="mp-pdp-related-card"
                    onClick={() => onOpenProduct(it)}
                  >
                    <div className="mp-pdp-related-img" style={{ background: PLACEHOLDER_GRADIENT }}>
                      {it.img ? (
                        <img src={it.img} alt={it.n} decoding="async" referrerPolicy="no-referrer" />
                      ) : (
                        <Store size={22} />
                      )}
                    </div>
                    <div className="mp-pdp-related-name">{it.n}</div>
                    <div className="mp-pdp-related-price tabular-nums">
                      {formatNumber(Number(it.pr) || 0)} {currency}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ---- Sticky action bar ---- */}
      <div className="mp-pdp-actionbar">
        <div className="mp-pdp-qty">
          <button type="button" aria-label="إنقاص" onClick={() => setQty((q) => Math.max(1, q - 1))}>
            <Minus size={16} />
          </button>
          <b className="tabular-nums">{qty}</b>
          <button type="button" aria-label="زيادة" onClick={() => setQty((q) => q + 1)}>
            <Plus size={16} />
          </button>
        </div>
        {waHref ? (
          <a
            className="mp-pdp-wa"
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="اطلب عبر واتساب"
          >
            <MessageCircle size={18} />
          </a>
        ) : null}
        <button
          type="button"
          className="mp-pdp-add"
          style={{ background: brandColor, color: brandInk }}
          onClick={onAddToCart}
          disabled={!inStock}
        >
          <span>{inStock ? 'أضف للسلة' : 'غير متوفر'}</span>
          <span className="tabular-nums">
            {formatNumber(unitPrice * qty)} {currency}
          </span>
        </button>
      </div>
    </div>
  );
};

export default EstoreProductPage;
