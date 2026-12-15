/**
 * Full-page product view for config-driven stores (rest.storeHome).
 * Rendered inside the storefront (header + footer stay), panomobile-style:
 * gallery with vertical thumbs, brand + stock, price + savings pill, add / wishlist / WhatsApp,
 * description with "read more", trust box + shipping & returns popup, ask-about-product,
 * customer reviews with a star popup, "you may also like", "recently viewed" and a sticky buy bar.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Heart,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Star,
  Truck,
  X,
} from 'lucide-react';
import type { MenuItem, RestaurantReview } from '../../types';
import { ProductRow } from './EstoreHomeBlocks';
import { flyToCart } from './EstorePanoBits';

export interface StorePolicyBlock {
  /** heading */
  h?: string;
  /** bold lead shown before the paragraph text */
  b?: string;
  /** paragraph */
  p?: string;
  /** bullet list */
  li?: string[];
}

export interface StorePdpConfig {
  trust?: Array<{ icon?: 'truck' | 'cash' | 'refresh' | 'shield'; t: string; s?: string }>;
  shipping?: StorePolicyBlock[];
  returns?: StorePolicyBlock[];
}

export function StorePolicyBody({ blocks }: { blocks?: StorePolicyBlock[] }) {
  if (!blocks || !blocks.length) return null;
  return (
    <div className="mp-pfx-policy">
      {blocks.map((b, i) => (
        <React.Fragment key={i}>
          {b.h ? <h3>{b.h}</h3> : null}
          {b.b || b.p ? (
            <p>
              {b.b ? <strong>{b.b}</strong> : null}
              {b.b && b.p ? <br /> : null}
              {b.p}
            </p>
          ) : null}
          {b.li && b.li.length ? (
            <ul>
              {b.li.map((x, j) => (
                <li key={j}>{x}</li>
              ))}
            </ul>
          ) : null}
        </React.Fragment>
      ))}
    </div>
  );
}

const TRUST_ICONS = {
  truck: <Truck size={18} />,
  cash: <Banknote size={18} />,
  refresh: <RefreshCw size={18} />,
  shield: <ShieldCheck size={18} />,
};

export interface EstoreProductFullProps {
  product: MenuItem;
  crumbs: Array<{ t: string; onClick?: () => void }>;
  formatMoney: (n: number) => string;
  price: number;
  before: number;
  available: boolean;
  qty: number;
  setQty: React.Dispatch<React.SetStateAction<number>>;
  onAdd: () => void;
  /** Opens the cart drawer (button turns into «عرض السلة» after adding). */
  onViewCart?: () => void;
  waHref?: string;
  phone?: string;
  phoneHref?: string;
  isFav: boolean;
  onToggleFav: () => void;
  cfg?: StorePdpConfig;
  reviews: RestaurantReview[];
  onSubmitReview: (r: { name: string; rate: number; comment: string }) => Promise<boolean>;
  related: MenuItem[];
  recent: MenuItem[];
  renderCard: (it: MenuItem, keyPrefix?: string) => React.ReactNode;
}

function StarRow({ value, size = 14 }: { value: number; size?: number }) {
  const full = Math.round(value);
  return (
    <span className="mp-pfx-stars" aria-label={`التقييم ${value} من 5`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Star key={i} size={size} fill={i < full ? 'currentColor' : 'none'} strokeWidth={1.8} />
      ))}
    </span>
  );
}

function CardRow({
  title,
  items,
  renderCard,
  keyPrefix,
}: {
  title: string;
  items: MenuItem[];
  renderCard: EstoreProductFullProps['renderCard'];
  keyPrefix: string;
}) {
  if (!items.length) return null;
  return (
    <section className="mp-sh-section mp-bg-container mp-pfx-row">
      <div className="mp-sh-head">
        <h2>{title}</h2>
      </div>
      <ProductRow items={items} keyPrefix={keyPrefix} renderProductCard={renderCard} />
    </section>
  );
}

const EstoreProductFull: React.FC<EstoreProductFullProps> = ({
  product,
  crumbs,
  formatMoney,
  price,
  before,
  available,
  qty,
  setQty,
  onAdd,
  onViewCart,
  waHref,
  phone,
  phoneHref,
  isFav,
  onToggleFav,
  cfg,
  reviews,
  onSubmitReview,
  related,
  recent,
  renderCard,
}) => {
  const images = useMemo<string[]>(() => {
    const arr = Array.isArray((product as any).images) ? ((product as any).images as string[]).filter(Boolean) : [];
    if (arr.length) return arr;
    return product.img ? [product.img] : [];
  }, [product]);
  const [active, setActive] = useState(0);
  const [addState, setAddState] = useState<'idle' | 'busy' | 'added'>('idle');
  useEffect(() => setAddState('idle'), [product.id]);
  const [descOpen, setDescOpen] = useState(false);
  const [descLong, setDescLong] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [shipOpen, setShipOpen] = useState(false);
  const [shipTab, setShipTab] = useState<'ship' | 'ret'>('ship');
  const [revOpen, setRevOpen] = useState(false);
  const [revRate, setRevRate] = useState(0);
  const [revName, setRevName] = useState('');
  const [revText, setRevText] = useState('');
  const [revBusy, setRevBusy] = useState(false);
  const [revDone, setRevDone] = useState(false);
  const descRef = useRef<HTMLDivElement>(null);
  const buyRef = useRef<HTMLDivElement>(null);
  const [showBar, setShowBar] = useState(false);

  useEffect(() => {
    setActive(0);
    setDescOpen(false);
    setAskOpen(false);
    setRevOpen(false);
    setRevRate(0);
    setRevDone(false);
  }, [product.id]);

  useEffect(() => {
    const el = descRef.current;
    if (!el) return;
    setDescLong(el.scrollHeight > 150);
  }, [product.id, product.d]);

  useEffect(() => {
    const el = buyRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setShowBar(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, [product.id]);

  const brand = String((product as any).brand || '').trim();
  const savings = before > price ? before - price : 0;
  const pct = savings > 0 ? Math.round((savings / before) * 100) : 0;
  const rating = Number((product as any).rating || 0);
  const ratingCount = Number((product as any).ratingCount || 0);
  const desc = String(product.d || '').trim();
  const trust = cfg?.trust && cfg.trust.length ? cfg.trust : null;
  const hasPolicy = Boolean((cfg?.shipping && cfg.shipping.length) || (cfg?.returns && cfg.returns.length));
  const prodReviews = reviews.filter((r) => String((r as any).item || '') === product.id);
  const avg = prodReviews.length
    ? prodReviews.reduce((s, r) => s + Number(r.rate || r.stars || 0), 0) / prodReviews.length
    : 0;

  const go = (d: 1 | -1) => {
    if (images.length < 2) return;
    setActive((i) => (i + d + images.length) % images.length);
  };

  const submitReview = async () => {
    if (!revRate || !revText.trim() || revBusy) return;
    setRevBusy(true);
    const ok = await onSubmitReview({ name: revName.trim() || 'زبون', rate: revRate, comment: revText.trim() });
    setRevBusy(false);
    if (ok) {
      setRevDone(true);
      setRevName('');
      setRevText('');
    }
  };

  const handleAdd = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (addState === 'added' && onViewCart) {
      onViewCart();
      return;
    }
    if (addState === 'busy') return;
    const btn = e.currentTarget;
    setAddState('busy');
    window.setTimeout(() => {
      onAdd();
      flyToCart(btn, images[0] || product.img);
      window.setTimeout(() => setAddState('added'), 650);
    }, 450);
  };
  const addBtn = (
    <button
      type="button"
      className={`mp-pfx-add ${addState === 'added' ? 'is-added' : ''} ${addState === 'busy' ? 'is-busy' : ''}`}
      onClick={handleAdd}
      disabled={!available}
      aria-busy={addState === 'busy'}
    >
      {addState === 'busy' ? (
        <span className="mp-pfx-spin" aria-hidden />
      ) : addState === 'added' && onViewCart ? (
        <>
          <span>عرض السلة</span>
          <ArrowLeft size={17} />
        </>
      ) : (
        <>
          <ShoppingCart size={17} />
          <span>{available ? 'أضف إلى السلة' : 'نفدت الكمية'}</span>
        </>
      )}
    </button>
  );

  return (
    <div className="mp-pfx">
      <div className="mp-bg-container">
      <nav className="mp-pfx-crumbs" aria-label="مسار الصفحة">
        {crumbs.map((c, i) => (
          <React.Fragment key={i}>
            {i > 0 ? <ChevronLeft size={13} className="mp-pfx-crumb-sep" /> : null}
            {c.onClick ? (
              <button type="button" onClick={c.onClick}>
                {c.t}
              </button>
            ) : (
              <span>{c.t}</span>
            )}
          </React.Fragment>
        ))}
      </nav>

      <div className="mp-pfx-top">
        {/* Gallery */}
        <div className="mp-pfx-gallery">
          {images.length > 1 && (
            <div className="mp-pfx-thumbs">
              {images.map((src, i) => (
                <button
                  key={src + i}
                  type="button"
                  className={i === active ? 'is-active' : ''}
                  onClick={() => setActive(i)}
                  aria-label={`صورة ${i + 1}`}
                >
                  <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                </button>
              ))}
            </div>
          )}
          <div className="mp-pfx-main">
            {images.length ? (
              <img
                src={images[Math.min(active, images.length - 1)]}
                alt={product.n}
                decoding="async"
                referrerPolicy="no-referrer"
              />
            ) : null}
            {pct > 0 ? <span className="mp-pfx-pct">-{pct}%</span> : null}
            {images.length > 1 && (
              <>
                <button type="button" className="mp-pfx-nav is-prev" aria-label="الصورة السابقة" onClick={() => go(-1)}>
                  <ChevronRight size={18} />
                </button>
                <button type="button" className="mp-pfx-nav is-next" aria-label="الصورة التالية" onClick={() => go(1)}>
                  <ChevronLeft size={18} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Info */}
        <div className="mp-pfx-head">
          <div className="mp-pfx-brandrow">
            {brand ? <span className="mp-pfx-brand">{brand}</span> : <span />}
            <span className={`mp-pfx-stock ${available ? 'is-ok' : 'is-out'}`}>
              {available ? <Check size={14} /> : <X size={14} />}
              {available ? 'متوفر' : 'نفدت الكمية'}
            </span>
          </div>
          <h1 className="mp-pfx-title">{product.n}</h1>
          {rating > 0 && ratingCount > 0 ? (
            <div className="mp-pfx-rating">
              <StarRow value={rating} />
              <span>({ratingCount})</span>
            </div>
          ) : null}
        </div>
        <div className="mp-pfx-buy">
          <div className="mp-pfx-price">
            <b className="tabular-nums">{formatMoney(price)}</b>
            {savings > 0 ? (
              <>
                <s className="tabular-nums">{formatMoney(before)}</s>
                <span className="mp-pfx-save tabular-nums">وفر {formatMoney(savings)}</span>
              </>
            ) : null}
          </div>
          <div className="mp-pfx-actions" ref={buyRef}>
            {addBtn}
            <button
              type="button"
              className={`mp-pfx-fav ${isFav ? 'is-on' : ''}`}
              aria-label={isFav ? 'إزالة من المفضلة' : 'أضف للمفضلة'}
              onClick={onToggleFav}
            >
              <Heart size={17} fill={isFav ? 'currentColor' : 'none'} />
            </button>
            {waHref ? (
              <a className="mp-pfx-wa" href={waHref} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={17} />
                <span>اطلب عبر واتساب</span>
              </a>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mp-pfx-body">
        <div className="mp-pfx-main-col">
          {desc ? (
            <section className="mp-pfx-desc">
              <h2>الوصف</h2>
              <div ref={descRef} className={`mp-pfx-desc-text ${descLong && !descOpen ? 'is-clamped' : ''}`}>
                {desc}
              </div>
              {descLong ? (
                <button type="button" className="mp-pfx-more" onClick={() => setDescOpen((v) => !v)}>
                  {descOpen ? 'عرض أقل' : 'اقرأ المزيد'}
                  <ChevronDown size={14} style={descOpen ? { transform: 'rotate(180deg)' } : undefined} />
                </button>
              ) : null}
            </section>
          ) : null}

          {trust ? (
            <div className="mp-pfx-trust">
              <div className="mp-pfx-trust-grid">
                {trust.map((t, i) => (
                  <div key={i} className="mp-pfx-trust-item">
                    <span className="mp-pfx-trust-ic">{TRUST_ICONS[t.icon || 'truck']}</span>
                    <span>
                      <b>{t.t}</b>
                      {t.s ? <small>{t.s}</small> : null}
                    </span>
                  </div>
                ))}
              </div>
              {hasPolicy ? (
                <button type="button" className="mp-pfx-trust-link" onClick={() => setShipOpen(true)}>
                  <span>تفاصيل الشحن والاسترجاع</span>
                  <ChevronLeft size={15} />
                </button>
              ) : null}
            </div>
          ) : null}

          {phone || waHref ? (
            <div className={`mp-pfx-ask ${askOpen ? 'is-open' : ''}`}>
              <button type="button" className="mp-pfx-ask-head" onClick={() => setAskOpen((v) => !v)}>
                <span>اسأل عن المنتج</span>
                <ChevronDown size={16} />
              </button>
              {askOpen ? (
                <div className="mp-pfx-ask-body">
                  {phone && phoneHref ? (
                    <a href={phoneHref} className="mp-pfx-ask-btn" dir="ltr">
                      <Phone size={15} />
                      <span>{phone}</span>
                    </a>
                  ) : null}
                  {waHref ? (
                    <a href={waHref} target="_blank" rel="noopener noreferrer" className="mp-pfx-ask-btn is-wa">
                      <MessageCircle size={15} />
                      <span>واتساب</span>
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <aside className="mp-pfx-reviews">
          <div className="mp-pfx-rev-box">
            <div>
              <h2>مراجعات العملاء</h2>
              {prodReviews.length ? (
                <div className="mp-pfx-rev-sum">
                  <StarRow value={avg} />
                  <span>
                    {avg.toFixed(1)} ({prodReviews.length})
                  </span>
                </div>
              ) : (
                <small>كن أول من يكتب مراجعة</small>
              )}
            </div>
            <button type="button" className="mp-pfx-rev-btn" onClick={() => setRevOpen(true)}>
              كتابة مراجعة
            </button>
          </div>
          {prodReviews.slice(0, 6).map((r) => (
            <div key={r.id} className="mp-pfx-rev-item">
              <div className="mp-pfx-rev-item-head">
                <b>{r.name}</b>
                <StarRow value={Number(r.rate || r.stars || 0)} size={12} />
              </div>
              <p>{r.comment}</p>
            </div>
          ))}
        </aside>
      </div>
      </div>

      <CardRow title="قد يعجبك أيضاً" items={related} renderCard={renderCard} keyPrefix="pf_rel" />
      <CardRow title="المنتج الذي تم عرضه مؤخراً" items={recent} renderCard={renderCard} keyPrefix="pf_rv" />

      {/* Sticky buy bar */}
      <div className={`mp-pfx-bar ${showBar ? 'is-on' : ''}`} aria-hidden={!showBar}>
        <div className="mp-pfx-bar-in">
          <div className="mp-pfx-bar-prod">
            {images[0] ? <img src={images[0]} alt="" referrerPolicy="no-referrer" /> : null}
            <span className="mp-pfx-bar-name">{product.n}</span>
            <b className="tabular-nums">{formatMoney(price)}</b>
          </div>
          <div className="mp-pfx-bar-act">
            <div className="mp-pfx-qty">
              <button type="button" aria-label="زيادة" onClick={() => setQty((q) => q + 1)}>
                <Plus size={15} />
              </button>
              <b className="tabular-nums">{qty}</b>
              <button type="button" aria-label="إنقاص" onClick={() => setQty((q) => Math.max(1, q - 1))}>
                <Minus size={15} />
              </button>
            </div>
            {addBtn}
          </div>
        </div>
      </div>

      {/* Shipping & returns popup */}
      {shipOpen ? (
        <div className="mp-pfx-modal-bg" onClick={() => setShipOpen(false)}>
          <div className="mp-pfx-modal mp-pfx-ship" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="mp-pfx-modal-head">
              <h3>الشحن والاسترجاع</h3>
              <button type="button" className="mp-pfx-x" aria-label="إغلاق" onClick={() => setShipOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="mp-pfx-tabs">
              <button type="button" className={shipTab === 'ship' ? 'is-active' : ''} onClick={() => setShipTab('ship')}>
                الشحن والتوصيل
              </button>
              <button type="button" className={shipTab === 'ret' ? 'is-active' : ''} onClick={() => setShipTab('ret')}>
                الاسترجاع والاستبدال
              </button>
            </div>
            <div className="mp-pfx-modal-scroll">
              <StorePolicyBody blocks={shipTab === 'ship' ? cfg?.shipping : cfg?.returns} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Review popup */}
      {revOpen ? (
        <div className="mp-pfx-modal-bg" onClick={() => setRevOpen(false)}>
          <div className="mp-pfx-modal mp-pfx-rev" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="mp-pfx-x is-corner" aria-label="إغلاق" onClick={() => setRevOpen(false)}>
              <X size={18} />
            </button>
            {revDone ? (
              <div className="mp-pfx-rev-done">
                <Check size={30} />
                <h3>شكراً لتقييمك!</h3>
                <p>تم استلام مراجعتك بنجاح.</p>
              </div>
            ) : (
              <>
                <h3>كيف يمكنك تقييم هذا المنتج؟</h3>
                <p className="mp-pfx-rev-sub">نحن سعداء جدًا إذا قمت بمشاركة بعض الملاحظات الخاصة بك</p>
                {images[0] ? <img className="mp-pfx-rev-img" src={images[0]} alt="" referrerPolicy="no-referrer" /> : null}
                <b className="mp-pfx-rev-name">{product.n}</b>
                <div className="mp-pfx-rev-pick">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-label={`${n} من 5`}
                      className={n <= revRate ? 'is-on' : ''}
                      onClick={() => setRevRate(n)}
                    >
                      <Star size={34} fill={n <= revRate ? 'currentColor' : 'none'} strokeWidth={1.6} />
                    </button>
                  ))}
                </div>
                <div className="mp-pfx-rev-scale">
                  <span>سيء</span>
                  <span>جيد</span>
                </div>
                {revRate > 0 ? (
                  <div className="mp-pfx-rev-form">
                    <input
                      value={revName}
                      onChange={(e) => setRevName(e.target.value)}
                      placeholder="اسمك"
                      maxLength={60}
                    />
                    <textarea
                      value={revText}
                      onChange={(e) => setRevText(e.target.value)}
                      placeholder="اكتب رأيك بالمنتج"
                      rows={3}
                      maxLength={500}
                    />
                    <button type="button" onClick={submitReview} disabled={!revText.trim() || revBusy}>
                      {revBusy ? 'جاري الإرسال…' : 'إرسال المراجعة'}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default EstoreProductFull;
