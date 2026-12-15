/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */



import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  Facebook,
  Instagram,
  Mail,
  Music2,
  Ban,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  UserRound,
  Check,
  Clock,
  Flame,
  GitBranch,
  Heart,
  Home,
  LayoutGrid,
  MapPin,
  Menu,
  MessageCircle,
  Minus,
  Percent,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import type {
  Category,
  LoyaltyCustomer,
  MenuItem,
  OrderType,
  Restaurant,
  RestaurantAddons,
  RestaurantReview,
} from '../../types';
import type { ActiveMenuDiscount } from '../../data/addonsCatalog';
import type { CategoryAvailabilityResult, ItemAvailabilityResult } from '../../utils/availability';
import {
  EstoreAllCatsButton,
  EstoreConfigDrawerBody,
  EstoreConfigFooter,
  EstoreConfigNav,
  EstoreHomeBlocks,
  ProductRow,
  buildCollectionItemsMap,
  readStoreHomeConfig,
  type StoreCollectionDef,
} from './EstoreHomeBlocks';
import { formatNumber, getSite, sanitizeSafeHref, sanitizeTelNumber, submitReviewToServer, waLink } from '../../utils/storage';
import EstoreProductFull from './EstoreProductFull';
import EstoreLiveSearch from './EstoreLiveSearch';
import { PanoAnnounceBar, PanoHeroBanners, PanoWordmark, flyToCart, usePanoFonts } from './EstorePanoBits';
import { navigateToMainSite } from '../../utils/businessDefaults';
import { AppLogo } from '../AppLogo';
import { AppSelect } from '../AppSelect';
import { VerifiedPartnerName } from '../VerifiedPartnerName';
import { WhatsAppIcon } from '../WhatsAppIcon';
import { MenuPromoTickets, type MenuPromoTicketItem } from '../menu/MenuPromoTickets';
import {
  applyNoImagePlaceholderOnError,
  getNoImageBgColor,
  getNoImagePlaceholderUrl,
} from '../../utils/noImagePlaceholder';

export interface EstorePriceInfo {
  main: string;
  min: number;
  rawBefore: number;
  savings: number;
}

export interface EstoreStorefrontProps {
  rest: Restaurant;
  currency: string;
  allCategories: Category[];
  allItems: MenuItem[];
  categoryEvalMap: Map<string, CategoryAvailabilityResult>;
  itemEvalMap: Map<string, ItemAvailabilityResult>;
  getPriceInfo: (it: MenuItem) => EstorePriceInfo;
  formatMoney: (amount: number) => string;
  activeMenuDiscount: ActiveMenuDiscount;
  addons: RestaurantAddons;
  countdownDisplay: string | null;
  coverImages: string[];
  bannerIdx: number;
  setBannerIdx: React.Dispatch<React.SetStateAction<number>>;
  openNow: boolean;
  orderType: OrderType;
  enabledTypes: OrderType[];
  isCatalogViewOnly?: boolean;
  orderTypeMeta: Record<OrderType, { label: string; icon: React.ReactNode }>;
  hasMultipleBranches: boolean;
  branchShortLabel: string;
  onOpenBranchPicker: () => void;
  totalCount: number;
  subtotal: number;
  freeDeliveryEnabled: boolean;
  freeDeliveryMin: number;
  freeDeliveryRemaining: number;
  freeDeliveryPct: number;
  qualifiesFreeDelivery: boolean;
  getItemCartQty: (itemId: string) => number;
  isDisplayOnlyItem?: (it: MenuItem) => boolean;
  openProductModal: (it: MenuItem) => void;
  quickAddOrOpenModal: (it: MenuItem, e?: React.MouseEvent) => void;
  decrementItemFromCart: (itemId: string, e?: React.MouseEvent) => void;
  openCart: () => void;
  openMenuDrawer: () => void;
  openCatsModal: () => void;
  openOrderTypeModal: () => void;
  openWorkModal: () => void;
  openAboutModal: () => void;
  openRateModal: () => void;
  openShareModal: () => void;
  openMoodModal: () => void;
  openSpinModal: () => void;
  spinWonLabel?: string | null;
  reviewsShowOnMenu: boolean;
  reviewsAllowSubmit: boolean;
  restaurantReviews: RestaurantReview[];
  onNavigate: (hash: string) => void;
  selectedCatId?: string;
  onSelectCatId?: (catId: string) => void;
  promoTickets?: MenuPromoTicketItem[];
  onRegisterLoyalty?: (
    name: string,
    phone: string
  ) => Promise<{ ok: boolean; customer?: LoyaltyCustomer; error?: string }>;
  onSwitchToTable?: () => void;
  /** Full-page product view (config-driven stores only). */
  productPage?: EstoreProductPageState | null;
  /** Config stores: the checkout page shown inside the store layout. */
  checkout?: { node: React.ReactNode; onClose: () => void } | null;
  /** Unknown sub-path under the store link: show the store's own 404 until the visitor navigates. */
  notFound?: boolean;
}

export interface EstoreProductPageState {
  product: MenuItem;
  qty: number;
  setQty: React.Dispatch<React.SetStateAction<number>>;
  onAdd: () => void;
  onViewCart?: () => void;
  onClose: () => void;
}

function normalizeArSearch(v: string): string {
  return String(v || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

const NF_BEST_COL = 'الاكثر-مبيعاً';

type StorePageId =
  | 'home'
  | 'all'
  | 'section'
  | 'collections'
  | 'trending'
  | 'recent'
  | 'discounts'
  | 'favorites'
  | 'about'
  | 'policies';

type ProductSortMode =
  | 'featured'
  | 'best'
  | 'name_asc'
  | 'name_desc'
  | 'price_asc'
  | 'price_desc'
  | 'oldest'
  | 'newest';

const SORT_OPTIONS: Array<{ value: ProductSortMode; label: string }> = [
  { value: 'featured', label: 'مميز' },
  { value: 'best', label: 'الأكثر مبيعًا' },
  { value: 'name_asc', label: 'أبجديًا، أ-ي' },
  { value: 'name_desc', label: 'أبجديًا، ي-أ' },
  { value: 'price_asc', label: 'السعر، من الأقل للأعلى' },
  { value: 'price_desc', label: 'السعر، من الأعلى للأقل' },
  { value: 'oldest', label: 'التاريخ، من الأقدم للأحدث' },
  { value: 'newest', label: 'التاريخ، من الأحدث للأقدم' },
];

const DAY_LABELS_AR = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

function computeEstoreCountdown(endHourValue?: number, nowMs = Date.now()): string {
  const endHour = Math.min(23, Math.max(0, Number(endHourValue ?? 23)));
  const target = new Date(nowMs);
  target.setHours(endHour, 59, 59, 999);
  if (target.getTime() <= nowMs) {
    target.setDate(target.getDate() + 1);
  }
  const diffSec = Math.max(0, Math.floor((target.getTime() - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const EstoreLiveCountdown: React.FC<{ endHour?: number }> = React.memo(({ endHour }) => {
  const [tickMs, setTickMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setTickMs(Date.now());
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return <span dir="ltr" className="tabular-nums">{computeEstoreCountdown(endHour, tickMs)}</span>;
});

interface EstoreProductCardProps {
  it: MenuItem;
  qty: number;
  priceInfo: EstorePriceInfo;
  itemEval?: ItemAvailabilityResult;
  displayOnly: boolean;
  isFav: boolean;
  formatMoney: (amount: number) => string;
  onToggleFavorite: (itemId: string, e?: React.MouseEvent) => void;
  onOpenProduct: (it: MenuItem) => void;
  onQuickAdd: (it: MenuItem, e?: React.MouseEvent) => void;
  onDecrement: (itemId: string, e?: React.MouseEvent) => void;
  /** Config stores: fly the product to the cart icon on quick add. */
  fly?: boolean;
}

const MemoEstoreProductCard: React.FC<EstoreProductCardProps> = React.memo(
  ({
    it,
    qty,
    priceInfo,
    itemEval,
    displayOnly,
    isFav,
    formatMoney,
    onToggleFavorite,
    onOpenProduct,
    onQuickAdd,
    onDecrement,
    fly,
  }) => {
    const unavailable = !displayOnly && (itemEval ? !itemEval.available : false);
    const showUnavailableBadge =
      unavailable || Boolean(itemEval && !itemEval.available && !itemEval.outOfSchedule);
    const discountPct =
      priceInfo.rawBefore > priceInfo.min && priceInfo.rawBefore > 0
        ? Math.max(1, Math.round(((priceInfo.rawBefore - priceInfo.min) / priceInfo.rawBefore) * 100))
        : 0;
    const hasRequiredChoices = Boolean(
      (it.sizes && it.sizes.length > 0) ||
        (it.choices && it.choices.length > 0) ||
        (it.extras && it.extras.length > 0)
    );

    return (
      <article
        className={`mp-bg-product-card ${showUnavailableBadge ? 'is-unavailable' : ''}`}
        onClick={() => onOpenProduct(it)}
      >
        <div className="mp-bg-card-media">
          {it.img ? (
            <img
              src={it.img}
              alt={it.n}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={(e) => applyNoImagePlaceholderOnError(e, true)}
            />
          ) : (
            <img
              src={getNoImagePlaceholderUrl(true)}
              alt={it.n}
              loading="lazy"
              decoding="async"
              className="mp-noimg-fallback"
              style={{ background: getNoImageBgColor(true) }}
            />
          )}

          {discountPct > 0 && priceInfo.rawBefore > 0 && (
            <span className="mp-bg-disc-ribbon tabular-nums">-{discountPct}%</span>
          )}

          {showUnavailableBadge && (
            <span className="mp-bg-unavail-ribbon">
              {itemEval?.outOfSchedule ? 'خارج وقت التوفر' : 'نفدت الكمية'}
            </span>
          )}

          {/* Top-end Wishlist Heart Toggle (matching backgroundiraq card UI) */}
          <button
            type="button"
            className={`mp-bg-fav-float ${isFav ? 'is-liked' : ''}`}
            onClick={(e) => onToggleFavorite(it.id, e)}
            aria-label={isFav ? `إزالة ${it.n} من المفضلة` : `حفظ ${it.n} في المفضلة`}
            title={isFav ? 'إزالة من المفضلة' : 'حفظ في المفضلات'}
          >
            <Heart size={16} fill={isFav ? 'currentColor' : 'none'} strokeWidth={2} />
          </button>

          {/* Bottom-start Quick Cart Controls */}
          {!displayOnly && (
            <div className="mp-bg-card-actions" onClick={(e) => e.stopPropagation()}>
              {!unavailable && qty > 0 && !hasRequiredChoices && (
                <button
                  type="button"
                  className="mp-bg-qty-btn"
                  onClick={(e) => onDecrement(it.id, e)}
                  aria-label={qty === 1 ? `حذف ${it.n}` : `إنقاص كمية ${it.n}`}
                >
                  {qty === 1 ? <Trash2 size={14} /> : <Minus size={14} />}
                </button>
              )}

              <button
                type="button"
                className={`mp-bg-cart-btn ${qty > 0 ? 'is-in-cart' : ''}`}
                disabled={unavailable}
                onClick={(e) => {
                  const btn = e.currentTarget;
                  onQuickAdd(it, e);
                  if (fly && !hasRequiredChoices) flyToCart(btn, it.img);
                }}
                aria-label={`أضف ${it.n} للسلة`}
              >
                {unavailable ? (
                  itemEval?.outOfSchedule ? <Clock size={15} /> : <Ban size={15} />
                ) : qty > 0 && !hasRequiredChoices ? (
                  <>
                    <Plus size={14} strokeWidth={2.5} />
                    <span className="tabular-nums">{qty}</span>
                  </>
                ) : (
                  <Plus size={18} strokeWidth={2.4} />
                )}
              </button>
            </div>
          )}
        </div>

        <div className="mp-bg-card-info">
          {(() => {
            const brand = String((it as any).brand || '').trim();
            return brand ? <span className="mp-bg-card-brand">{brand}</span> : null;
          })()}
          <h3 className="mp-bg-card-title">{it.n}</h3>
          {(() => {
            const rating = Number((it as any).rating || 0);
            const ratingCount = Number((it as any).ratingCount || 0);
            const soldCount = Number((it as any).soldCount || 0);
            const hasRating = rating > 0 && ratingCount > 0;
            if (!hasRating && soldCount <= 0) return null;
            return (
              <div className="mp-bg-card-meta">
                {hasRating && (
                  <span className="mp-bg-card-rating">
                    <Star size={12} fill="currentColor" strokeWidth={0} />
                    <span className="tabular-nums">{rating.toFixed(1)}</span>
                    <span className="mp-bg-card-rating-c tabular-nums">({ratingCount})</span>
                  </span>
                )}
                {soldCount > 0 && (
                  <span className="mp-bg-card-sold tabular-nums">تم بيع {formatNumber(soldCount)}</span>
                )}
              </div>
            );
          })()}
          <div className={`mp-bg-card-price-row ${discountPct > 0 ? 'is-sale' : ''}`}>
            <span className="mp-bg-card-price tabular-nums">{priceInfo.main}</span>
            {discountPct > 0 && priceInfo.rawBefore > 0 && (
              <s className="mp-bg-card-old-price tabular-nums">{formatMoney(priceInfo.rawBefore)}</s>
            )}
          </div>
          {showUnavailableBadge && (
            <span className="pm-item-unavailable-label">غير متوفر حالياً</span>
          )}
        </div>
      </article>
    );
  }
);

export const EstoreStorefront: React.FC<EstoreStorefrontProps> = React.memo(({
  rest,
  allCategories,
  allItems,
  currency,
  categoryEvalMap,
  itemEvalMap,
  getPriceInfo,
  formatMoney,
  activeMenuDiscount,
  addons,
  countdownDisplay,
  coverImages,
  bannerIdx,
  setBannerIdx,
  openNow,
  orderType,
  enabledTypes,
  isCatalogViewOnly = false,
  orderTypeMeta,
  hasMultipleBranches,
  branchShortLabel,
  onOpenBranchPicker,
  totalCount,
  subtotal,
  freeDeliveryEnabled,
  freeDeliveryMin,
  freeDeliveryRemaining,
  freeDeliveryPct,
  qualifiesFreeDelivery,
  getItemCartQty,
  promoTickets = [],
  isDisplayOnlyItem,
  openProductModal,
  quickAddOrOpenModal,
  decrementItemFromCart,
  openCart,
  openMenuDrawer,
  openCatsModal,
  openOrderTypeModal,
  openWorkModal,
  openRateModal,
  openShareModal,
  openMoodModal,
  openSpinModal,
  spinWonLabel,
  reviewsShowOnMenu,
  reviewsAllowSubmit,
  restaurantReviews,
  onNavigate,
  selectedCatId: controlledCatId,
  onSelectCatId,
  onRegisterLoyalty,
  onSwitchToTable,
  productPage,
  checkout,
  notFound = false,
}) => {
  const [storePage, setStorePage] = useState<StorePageId>('home');
  const [nfActive, setNfActive] = useState(notFound);
  const leaveNotFound = () => {
    if (!nfActive) return;
    setNfActive(false);
    try {
      const segs = window.location.pathname.split('/').filter(Boolean);
      const base = (window as any).__MENUPLUS_SUBDOMAIN__ ? '/' : `/${segs[0] || ''}`;
      window.history.replaceState(window.history.state, '', base);
    } catch {
      /* ignore */
    }
  };
  const [internalCatId, setInternalCatId] = useState<string>('all');
  const selectedCatId = controlledCatId !== undefined ? controlledCatId : internalCatId;
  const setSelectedCatId = (nextId: string) => {
    setInternalCatId(nextId);
    onSelectCatId?.(nextId);
  };

  const [sortMode, setSortMode] = useState<ProductSortMode>('newest');
  const [onlyDiscounts, setOnlyDiscounts] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  const [stockIn, setStockIn] = useState(false);
  const [stockOut, setStockOut] = useState(false);
  const [priceMin, setPriceMin] = useState<number | null>(null);
  const [priceMax, setPriceMax] = useState<number | null>(null);
  const [inlineQuery, setInlineQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [catsDropdownOpen, setCatsDropdownOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const favStorageKey = `mp_store_favs_${rest.id || 'store'}`;
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(`mp_store_favs_${rest.id || 'store'}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(favStorageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setFavoriteIds(Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []);
    } catch {
      setFavoriteIds([]);
    }
  }, [favStorageKey]);

  const toggleFavorite = useCallback(
    (itemId: string, e?: React.MouseEvent) => {
      e?.stopPropagation();
      setFavoriteIds((prev) => {
        const next = prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [itemId, ...prev];
        try {
          window.localStorage.setItem(favStorageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [favStorageKey]
  );

  const clearFavorites = useCallback(() => {
    setFavoriteIds([]);
    try {
      window.localStorage.removeItem(favStorageKey);
    } catch {
      // Ignore storage errors
    }
  }, [favStorageKey]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const catsDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!catsDropdownOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (catsDropdownRef.current && !catsDropdownRef.current.contains(ev.target as Node)) {
        setCatsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [catsDropdownOpen]);

  const catMap = useMemo(() => new Map(allCategories.map((c) => [c.id, c])), [allCategories]);

  // Optional config-driven homepage + collections (store opts in via rest.storeHome).
  const storeHomeCfg = useMemo(() => readStoreHomeConfig(rest), [rest]);
  usePanoFonts(Boolean(storeHomeCfg));
  const [annClosed, setAnnClosed] = useState(false);
  const pzBrand = storeHomeCfg?.brand?.ar ? storeHomeCfg.brand : null;
  const colItemsMap = useMemo(
    () => (storeHomeCfg ? buildCollectionItemsMap(allItems) : new Map<string, MenuItem[]>()),
    [storeHomeCfg, allItems]
  );
  const colDefMap = useMemo(() => {
    const list: StoreCollectionDef[] = Array.isArray((rest as any).storeCollections)
      ? (rest as any).storeCollections
      : [];
    return new Map(list.filter((c) => c && c.h).map((c) => [c.h, c] as const));
  }, [rest]);
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const itemsByCatMap = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      const arr = map.get(it.cat);
      if (arr) arr.push(it);
      else map.set(it.cat, [it]);
    }
    return map;
  }, [allItems]);

  const priceInfoById = useMemo(() => {
    const map = new Map<string, EstorePriceInfo>();
    for (let i = 0; i < allItems.length; i++) {
      const it = allItems[i];
      map.set(it.id, getPriceInfo(it));
    }
    return map;
  }, [allItems, getPriceInfo]);

  const deferredQuery = useDeferredValue(inlineQuery);
  const trimmedQuery = deferredQuery.trim().toLowerCase();
  // Config stores: every word must match the name / brand / category (Arabic-normalised), like Shopify search.
  const queryTokens = useMemo(
    () => (storeHomeCfg && trimmedQuery ? normalizeArSearch(trimmedQuery).split(/\s+/).filter(Boolean) : []),
    [storeHomeCfg, trimmedQuery]
  );
  const itemMatchesQuery = useCallback(
    (it: MenuItem) => {
      if (!trimmedQuery) return true;
      if (queryTokens.length) {
        const hay = normalizeArSearch(`${it.n} ${(it as any).brand || ''} ${catMap.get(it.cat)?.n || ''}`);
        return queryTokens.every((t) => hay.includes(t));
      }
      return (
        it.n.toLowerCase().includes(trimmedQuery) ||
        (it.d || '').toLowerCase().includes(trimmedQuery) ||
        (catMap.get(it.cat)?.n || '').toLowerCase().includes(trimmedQuery)
      );
    },
    [trimmedQuery, queryTokens, catMap]
  );
  const inlineMatches = useMemo(() => {
    if (!trimmedQuery) return [];
    return allItems.filter(itemMatchesQuery);
  }, [allItems, trimmedQuery, itemMatchesQuery]);

  const searchInspiration = useMemo(() => {
    if (!storeHomeCfg) return [] as MenuItem[];
    return [...allItems]
      .filter((it) => it.img && itemEvalMap.get(it.id)?.available !== false)
      .sort((a, b) => Number((b as any).soldCount || 0) - Number((a as any).soldCount || 0))
      .slice(0, 5);
  }, [storeHomeCfg, allItems, itemEvalMap]);
  const nfBest = useMemo(() => {
    if (!nfActive) return [] as MenuItem[];
    const fromCol = colItemsMap.get(NF_BEST_COL) || [];
    if (fromCol.length) return fromCol.filter((it) => itemEvalMap.get(it.id)?.available !== false).slice(0, 12);
    return [...allItems]
      .filter((it) => it.img && itemEvalMap.get(it.id)?.available !== false)
      .sort((a, b) => Number((b as any).soldCount || 0) - Number((a as any).soldCount || 0))
      .slice(0, 12);
  }, [nfActive, allItems, itemEvalMap, colItemsMap]);
  const searchQuick: string[] = (storeHomeCfg as any)?.search?.quick || [];
  const searchHints: string[] = (storeHomeCfg as any)?.search?.hints || [];

  const discountedItems = useMemo(() => {
    return allItems.filter((it) => {
      const p = priceInfoById.get(it.id) || getPriceInfo(it);
      return p.rawBefore > p.min && p.rawBefore > 0;
    });
  }, [allItems, priceInfoById, getPriceInfo]);

  const newestItems = useMemo(() => {
    return [...allItems].reverse();
  }, [allItems]);

  const trendingItems = useMemo(() => {
    const scored = [...allItems].sort((a, b) => {
      const aBest = a.badges?.some((bd) => /مبيع|الأكثر|مميز|best|hot/i.test(bd.text || '')) ? 1 : 0;
      const bBest = b.badges?.some((bd) => /مبيع|الأكثر|مميز|best|hot/i.test(bd.text || '')) ? 1 : 0;
      if (bBest !== aBest) return bBest - aBest;
      const aDisc = (priceInfoById.get(a.id)?.savings || 0) > 0 ? 1 : 0;
      const bDisc = (priceInfoById.get(b.id)?.savings || 0) > 0 ? 1 : 0;
      return bDisc - aDisc;
    });
    return scored;
  }, [allItems, priceInfoById]);

  const lowestPriceItems = useMemo(() => {
    return [...allItems].sort(
      (a, b) => (priceInfoById.get(a.id)?.min ?? 0) - (priceInfoById.get(b.id)?.min ?? 0)
    );
  }, [allItems, priceInfoById]);

  const favoriteItems = useMemo(() => {
    return allItems.filter((it) => favoriteSet.has(it.id));
  }, [allItems, favoriteSet]);

  // Featured products for the light hero carousel (discounted first, then trending/newest).
  const heroSlides = useMemo(() => {
    const seen = new Set<string>();
    const pick: MenuItem[] = [];
    const pools = [discountedItems, trendingItems, newestItems];
    for (const pool of pools) {
      for (const it of pool) {
        const img = it.img || (Array.isArray((it as any).images) ? (it as any).images[0] : '');
        if (img && !seen.has(it.id) && itemEvalMap.get(it.id)?.available !== false) {
          seen.add(it.id);
          pick.push(it);
        }
        if (pick.length >= 5) break;
      }
      if (pick.length >= 5) break;
    }
    return pick;
  }, [discountedItems, trendingItems, newestItems, itemEvalMap]);

  const shopBaseItems = useMemo(() => {
    let list = selectedCatId.startsWith('col:')
      ? [...(colItemsMap.get(selectedCatId.slice(4)) || [])]
      : selectedCatId !== 'all' && selectedCatId !== 'discounts'
        ? [...(itemsByCatMap.get(selectedCatId) || [])]
        : [...allItems];
    if (onlyDiscounts || selectedCatId === 'discounts') {
      list = list.filter((it) => {
        const p = priceInfoById.get(it.id) || getPriceInfo(it);
        return p.rawBefore > p.min && p.rawBefore > 0;
      });
    }
    if (trimmedQuery) {
      list = list.filter(itemMatchesQuery);
    }
    return list;
  }, [allItems, itemsByCatMap, colItemsMap, selectedCatId, onlyDiscounts, trimmedQuery, itemMatchesQuery, priceInfoById, getPriceInfo]);

  const shopPriceBounds = useMemo(() => {
    let lo = Infinity;
    let hi = 0;
    for (const it of shopBaseItems) {
      const m = priceInfoById.get(it.id)?.min ?? 0;
      if (m < lo) lo = m;
      if (m > hi) hi = m;
    }
    return { lo: Number.isFinite(lo) ? Math.floor(lo) : 0, hi: Math.ceil(hi) };
  }, [shopBaseItems, priceInfoById]);

  const isItemInStock = useCallback(
    (it: MenuItem) => {
      const ev = itemEvalMap.get(it.id);
      return !(ev && !ev.available);
    },
    [itemEvalMap]
  );

  const shopStockCounts = useMemo(() => {
    let inS = 0;
    let out = 0;
    for (const it of shopBaseItems) {
      if (isItemInStock(it)) inS++;
      else out++;
    }
    return { inS, out };
  }, [shopBaseItems, isItemInStock]);

  const shopFilteredItems = useMemo(() => {
    let list = [...shopBaseItems];
    if (stockIn !== stockOut) {
      list = list.filter((it) => (stockIn ? isItemInStock(it) : !isItemInStock(it)));
    }
    if (priceMin != null) list = list.filter((it) => (priceInfoById.get(it.id)?.min ?? 0) >= priceMin);
    if (priceMax != null) list = list.filter((it) => (priceInfoById.get(it.id)?.min ?? 0) <= priceMax);
    const priceOf = (it: MenuItem) => priceInfoById.get(it.id)?.min ?? 0;
    switch (sortMode) {
      case 'featured':
        if (!selectedCatId.startsWith('col:')) list.sort((a, b) => Number(a.o ?? 0) - Number(b.o ?? 0));
        break;
      case 'best': {
        const rank = new Map(trendingItems.map((it, i) => [it.id, i] as const));
        list.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
        break;
      }
      case 'name_asc':
        list.sort((a, b) => a.n.localeCompare(b.n, 'ar'));
        break;
      case 'name_desc':
        list.sort((a, b) => b.n.localeCompare(a.n, 'ar'));
        break;
      case 'price_asc':
        list.sort((a, b) => priceOf(a) - priceOf(b));
        break;
      case 'price_desc':
        list.sort((a, b) => priceOf(b) - priceOf(a));
        break;
      case 'oldest':
        break;
      case 'newest':
      default:
        list.reverse();
    }
    return list;
  }, [shopBaseItems, stockIn, stockOut, priceMin, priceMax, sortMode, priceInfoById, trendingItems, isItemInStock]);

  const activeFilterCount =
    (stockIn ? 1 : 0) + (stockOut ? 1 : 0) + (priceMin != null || priceMax != null ? 1 : 0) + (onlyDiscounts ? 1 : 0);

  const clearShopFilters = () => {
    setStockIn(false);
    setStockOut(false);
    setPriceMin(null);
    setPriceMax(null);
    setOnlyDiscounts(false);
  };

  useEffect(() => {
    if (!filterOpen && !sortOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setFilterOpen(false);
        setSortOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    if (filterOpen) document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [filterOpen, sortOpen]);

  const [visibleGridLimit, setVisibleGridLimit] = useState(48);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleGridLimit(48);
  }, [storePage, selectedCatId, onlyDiscounts, trimmedQuery, sortMode, stockIn, stockOut, priceMin, priceMax]);

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleGridLimit((prev) => prev + 48);
        }
      },
      { rootMargin: '320px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [storePage, shopFilteredItems.length, trendingItems.length, newestItems.length, discountedItems.length, favoriteItems.length]);

  const scrollToTop = () => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const navigateStorePage = (
    nextPage: StorePageId,
    opts?: { catId?: string; sort?: ProductSortMode; discountOnly?: boolean }
  ) => {
    productPage?.onClose();
    checkout?.onClose();
    leaveNotFound();
    setStorePage(nextPage);
    if (opts?.catId !== undefined) {
      setSelectedCatId(opts.catId);
    } else if (nextPage === 'all' || nextPage === 'home') {
      setSelectedCatId('all');
    }
    if (opts?.sort !== undefined) {
      setSortMode(opts.sort);
    } else if (nextPage !== 'all' && nextPage !== 'section') {
      setSortMode('newest');
    }
    if (opts?.discountOnly !== undefined) {
      setOnlyDiscounts(opts.discountOnly);
    } else if (nextPage !== 'discounts') {
      setOnlyDiscounts(false);
    }
    setCatsDropdownOpen(false);
    setMobileNavOpen(false);
    setSearchFocused(false);
    setFilterOpen(false);
    setSortOpen(false);
    setStockIn(false);
    setStockOut(false);
    setPriceMin(null);
    setPriceMax(null);
    scrollToTop();
  };

  const openSearchPanel = () => {
    if (storeHomeCfg) {
      setMobileNavOpen(false);
      setCatsDropdownOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      window.setTimeout(() => searchInputRef.current?.focus(), 120);
      return;
    }
    setSearchOpen(true);
    setMobileNavOpen(false);
    setCatsDropdownOpen(false);
    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 80);
  };

  const renderProductCard = (it: MenuItem, keyPrefix = 'prod') => (
    <MemoEstoreProductCard
      key={`${keyPrefix}_${it.id}`}
      it={it}
      qty={getItemCartQty(it.id)}
      priceInfo={priceInfoById.get(it.id) || getPriceInfo(it)}
      itemEval={itemEvalMap.get(it.id)}
      displayOnly={Boolean(isDisplayOnlyItem?.(it))}
      isFav={favoriteSet.has(it.id)}
      formatMoney={formatMoney}
      onToggleFavorite={toggleFavorite}
      onOpenProduct={openProductModal}
      onQuickAdd={quickAddOrOpenModal}
      onDecrement={decrementItemFromCart}
      fly={Boolean(storeHomeCfg)}
    />
  );

  // ---- Full product page (config stores) ----
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [localReviews, setLocalReviews] = useState<RestaurantReview[]>([]);
  const recentKey = `mp_rv_${rest.id}`;
  const pageProductId = productPage && storeHomeCfg ? productPage.product.id : '';
  useEffect(() => {
    if (!pageProductId || typeof window === 'undefined') return;
    window.scrollTo({ top: 0 });
    try {
      const raw = window.localStorage.getItem(recentKey);
      const prev: string[] = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(prev) ? prev.filter((x) => typeof x === 'string') : [];
      setRecentIds(list.filter((x) => x !== pageProductId));
      const next = [pageProductId, ...list.filter((x) => x !== pageProductId)].slice(0, 16);
      window.localStorage.setItem(recentKey, JSON.stringify(next));
    } catch {
      setRecentIds([]);
    }
  }, [pageProductId, recentKey]);

  const itemById = useMemo(() => new Map(allItems.map((it) => [it.id, it] as const)), [allItems]);


  const renderSectionBreadcrumb = (title: string, subtitle?: string, bgImg?: string) => (
    <div
      className={`mp-bg-page-head is-banner ${bgImg ? 'has-img' : ''}`}
      data-subtitle={subtitle ? '1' : undefined}
      style={bgImg ? ({ ['--mp-ban-img' as any]: `url("${bgImg.replace(/"/g, '%22')}")` } as React.CSSProperties) : undefined}
    >
      <h1>{title}</h1>
      <div className="mp-bg-breadcrumb">
        <button type="button" onClick={() => navigateStorePage('home')}>
          الرئيسية
        </button>
        <ChevronLeft size={13} aria-hidden />
        <span>{title}</span>
      </div>
    </div>
  );

  const waTarget = rest.social?.whatsapp || rest.ph || '';
  const currentCollection = selectedCatId.startsWith('col:') ? colDefMap.get(selectedCatId.slice(4)) : undefined;
  const currentCategory: any = currentCollection
    ? { id: selectedCatId, n: currentCollection.n, img: currentCollection.img }
    : catMap.get(selectedCatId);
  const openCollection = (handle: string) =>
    navigateStorePage('section', { catId: `col:${handle}`, sort: 'featured' });
  const collectionChips = useMemo(() => {
    const chipsCfg = (storeHomeCfg as any)?.chips as Record<string, string[]> | undefined;
    if (!chipsCfg || !currentCollection) return [] as Array<{ t: string; h: string }>;
    const label = (h: string) => colDefMap.get(h)?.n || h;
    const own = chipsCfg[currentCollection.h];
    if (Array.isArray(own) && own.length > 0) return own.map((h) => ({ t: label(h), h }));
    const parent = Object.keys(chipsCfg).find((p) => chipsCfg[p].includes(currentCollection.h));
    if (!parent) return [];
    return [{ t: 'الكل', h: parent }, ...chipsCfg[parent].map((h) => ({ t: label(h), h }))];
  }, [storeHomeCfg, currentCollection, colDefMap]);
  const notFoundNode =
    nfActive && !productPage ? (
      <div className="mp-nf">
        <div className="mp-bg-container mp-nf-in">
          <div className="mp-nf-code">404</div>
          <h1>عذراً! الصفحة التي تبحث عنها غير موجودة.</h1>
          <p>ربما تغيّر الرابط أو تم نقل الصفحة</p>
          <div className="mp-nf-actions">
            <button type="button" className="mp-nf-home" onClick={() => navigateStorePage('home')}>
              العودة إلى الصفحة الرئيسية
            </button>
            <button type="button" className="mp-nf-cats" onClick={() => navigateStorePage('collections')}>
              تصفح كل الفئات
            </button>
          </div>
        </div>
        {nfBest.length > 0 && (
          <section className="mp-sh-section mp-bg-container mp-pfx-row">
            <div className="mp-sh-head">
              <h2>الاكثر مبيعاً</h2>
              <button
                type="button"
                className="mp-sh-viewall"
                onClick={() => (colItemsMap.get(NF_BEST_COL)?.length ? openCollection(NF_BEST_COL) : navigateStorePage('trending'))}
              >
                <span>عرض الكل</span>
                <ChevronLeft size={14} />
              </button>
            </div>
            <ProductRow items={nfBest} keyPrefix="nf_best" renderProductCard={renderProductCard} />
          </section>
        )}
      </div>
    ) : null;

  const productPageNode = (() => {
    if (!productPage || !storeHomeCfg) return null;
    const p = productPage.product;
    const info = priceInfoById.get(p.id) || getPriceInfo(p);
    const ev = itemEvalMap.get(p.id);
    const available = ev ? ev.available : p.available !== false;
    const cols = ((p as any).cols || {}) as Record<string, number>;
    const colHandles = Object.keys(cols);
    const topCols = (storeHomeCfg.allCats || []).map((c) => c.col);
    const topCol = topCols.find((h) => h in cols);
    const brandName = String((p as any).brand || '').trim();
    const crumbs: Array<{ t: string; onClick?: () => void }> = [{ t: 'الرئيسية', onClick: () => navigateStorePage('home') }];
    if (topCol) {
      const def = colDefMap.get(topCol);
      const tile = (storeHomeCfg.allCats || []).find((c) => c.col === topCol);
      crumbs.push({ t: tile?.n || def?.n || topCol, onClick: () => openCollection(topCol) });
    } else if (catMap.get(p.cat)) {
      crumbs.push({ t: catMap.get(p.cat)!.n, onClick: () => navigateStorePage('section', { catId: p.cat }) });
    }
    if (brandName) crumbs.push({ t: brandName });
    // "You may also like": the most specific collection this product belongs to.
    let pool: MenuItem[] = [];
    const ranked = colHandles
      .map((h) => colItemsMap.get(h) || [])
      .filter((arr) => arr.length > 1)
      .sort((a, b) => a.length - b.length);
    for (const arr of ranked) {
      pool = arr.filter((x) => x.id !== p.id && itemEvalMap.get(x.id)?.available !== false);
      if (pool.length >= 4) break;
    }
    if (pool.length < 4) {
      pool = (itemsByCatMap.get(p.cat) || []).filter((x) => x.id !== p.id && itemEvalMap.get(x.id)?.available !== false);
    }
    const recent = recentIds.map((id) => itemById.get(id)).filter(Boolean) as MenuItem[];
    const serverReviews = (rest.reviews || []) as RestaurantReview[];
    const seenRev = new Set(serverReviews.map((r) => `${(r as any).item || ''}|${r.rate}|${r.comment}`));
    const reviews = [
      ...localReviews.filter((r) => !seenRev.has(`${(r as any).item || ''}|${r.rate}|${r.comment}`)),
      ...serverReviews,
    ];
    const tel = sanitizeTelNumber(rest.ph || '');
    return (
      <EstoreProductFull
        product={p}
        crumbs={crumbs}
        formatMoney={formatMoney}
        price={info.min}
        before={info.rawBefore}
        available={available}
        qty={productPage.qty}
        setQty={productPage.setQty}
        onAdd={productPage.onAdd}
        onViewCart={productPage.onViewCart}
        waHref={waTarget ? waLink(waTarget, `مرحباً ${rest.n}، أريد أستفسر عن: ${p.n}`) : undefined}
        phone={rest.ph || undefined}
        phoneHref={tel ? `tel:${tel}` : undefined}
        isFav={favoriteSet.has(p.id)}
        onToggleFav={() => toggleFavorite(p.id)}
        cfg={(storeHomeCfg as any).pdp}
        reviews={reviews}
        onSubmitReview={async (r) => {
          const res = await submitReviewToServer(rest.id, { ...r, item: p.id });
          if (res.ok) {
            setLocalReviews((prev) => [
              { id: `local_${Date.now()}`, name: r.name, rate: r.rate, comment: r.comment, at: Date.now(), item: p.id } as RestaurantReview,
              ...prev,
            ]);
          }
          return res.ok;
        }}
        related={pool.slice(0, 12)}
        recent={recent.slice(0, 12)}
        renderCard={renderProductCard}
      />
    );
  })();

  const openCfgPage = (p: 'home' | 'recent' | 'trending' | 'all') => navigateStorePage(p);

  const navLinks: Array<{ id: StorePageId; label: string }> = [
    { id: 'home', label: 'الرئيسية' },
    { id: 'all', label: 'كل المنتجات' },
    { id: 'collections', label: 'الكولكشنات' },
    { id: 'trending', label: 'الأكثر مبيعاً' },
    { id: 'recent', label: 'وصلنا حديثاً' },
    { id: 'discounts', label: 'التخفيضات' },
    { id: 'about', label: 'من نحن' },
    { id: 'policies', label: 'سياساتنا' },
  ];

  const cleanStoreTagline =
    String(rest.tagline || '').trim() === 'أشهى الأطباق المحضرة يومياً طازجة بجودة عالية'
      ? ''
      : String(rest.tagline || '').trim();

  void countdownDisplay;

  const isHappyHourActive = Boolean(
    addons.happyHour?.enabled &&
      activeMenuDiscount.sourceLabel === (addons.happyHour.title || 'ساعة السعادة')
  );
  const isCountdownActive = Boolean(addons.countdownTimer?.enabled);

  return (
    <div className={`mp-bg-store-root ${storeHomeCfg ? 'is-pano' : ''}`} dir="rtl">
      {/* 1. Dark Top Announcement & Store Controls Bar (#242424 matching backgroundiraq.com) */}
      {storeHomeCfg?.announce?.length ? (
        annClosed ? null : (
          <PanoAnnounceBar
            items={storeHomeCfg.announce}
            onOpen={(col) => (col === 'all' ? navigateStorePage('all', { catId: 'all' }) : openCollection(col))}
            onClose={() => setAnnClosed(true)}
            closeIcon={<X size={16} strokeWidth={1.8} />}
          />
        )
      ) : (
      <div className="mp-bg-announcement-bar">
        <div className="mp-bg-container mp-bg-announcement-inner">
          <div className="mp-bg-announce-left">
            <button
              type="button"
              className={`mp-bg-status-chip ${openNow ? 'is-open' : 'is-closed'}`}
              onClick={openWorkModal}
            >
              <span className="mp-bg-status-dot" />
              <span>{openNow ? 'مفتوح الآن' : 'مغلق حالياً'}</span>
            </button>

            {!isCatalogViewOnly && (
              <button
                type="button"
                className="mp-bg-announce-btn"
                onClick={() => {
                  if (enabledTypes.length > 1) openOrderTypeModal();
                }}
                style={enabledTypes.length <= 1 ? { cursor: 'default' } : undefined}
              >
                {orderTypeMeta[orderType].icon}
                <span>{orderTypeMeta[orderType].label}</span>
                {enabledTypes.length > 1 && <ChevronDown size={12} />}
              </button>
            )}

            {hasMultipleBranches && (
              <button
                type="button"
                className="mp-bg-announce-btn"
                onClick={onOpenBranchPicker}
                title={`تبديل الفرع — الحالي: ${branchShortLabel}`}
                aria-label="تبديل الفرع"
              >
                <GitBranch size={12} />
                <span>تبديل الفرع</span>
                <ChevronDown size={12} />
              </button>
            )}
          </div>

          <div className="mp-bg-announce-center">
            {isHappyHourActive ? (
              `✨ ${addons.happyHour?.title || 'ساعة السعادة'}: خصم ${addons.happyHour?.discountPercent || 15}% تلقائي على جميع المنتجات`
            ) : isCountdownActive ? (
              <>
                ⏳ {addons.countdownTimer?.title || 'عرض لفترة محدودة'} ينتهي خلال{' '}
                <EstoreLiveCountdown endHour={addons.countdownTimer?.endHour} />
              </>
            ) : (
              (() => {
                const msgs: string[] = [
                  cleanStoreTagline || `أهلاً بكم في ${rest.n} — تسوق الآن واستلم طلبك بكل سهولة`,
                ];
                let maxPct = 0;
                for (const it of discountedItems) {
                  const p = priceInfoById.get(it.id);
                  if (p && p.rawBefore > 0 && p.rawBefore > p.min) {
                    maxPct = Math.max(maxPct, Math.round(((p.rawBefore - p.min) / p.rawBefore) * 100));
                  }
                }
                if (maxPct > 0) msgs.push(`خصم يصل إلى ${maxPct}% على منتجات مختارة`);
                if (freeDeliveryEnabled && freeDeliveryMin)
                  msgs.push(`توصيل مجاني للطلبات فوق ${formatNumber(freeDeliveryMin)} ${currency}`);
                if (waTarget) msgs.push('اطلب بسهولة عبر واتساب');
                const loop = [...msgs, ...msgs, ...msgs, ...msgs];
                return (
                  <div className="mp-bg-ticker" aria-label="إعلانات المتجر">
                    <div className="mp-bg-ticker-track">
                      {[0, 1].map((half) => (
                        <div className="mp-bg-ticker-half" key={half} aria-hidden={half === 1}>
                          {loop.map((m, i) => (
                            <span className="mp-bg-ticker-item" key={i}>{m}</span>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            )}
          </div>

          <div className="mp-bg-announce-right mp-bg-hide-sm">
            {waTarget && (
              <a
                href={waLink(waTarget, `مرحباً ${rest.n}، لدي استفسار عن المنتجات`)}
                target="_blank"
                rel="noopener noreferrer"
                className="mp-bg-announce-link"
              >
                <WhatsAppIcon size={14} variant="brand" />
                <span>واتساب</span>
              </a>
            )}
            <button type="button" className="mp-bg-announce-link" onClick={openShareModal}>
              <Share2 size={13} />
              <span>مشاركة المتجر</span>
            </button>
          </div>
        </div>
      </div>
      )}

      {/* 2. Sticky Light Minimalist Header (matching backgroundiraq.com desktop & mobile header) */}
      <header className="mp-bg-header">
        <div className="mp-bg-container mp-bg-header-inner">
          {/* Mobile Trigger + Brand */}
          <div className="mp-bg-header-start">
            <button
              type="button"
              className="mp-bg-mobile-menu-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="قائمة المتجر"
            >
              <Menu size={22} strokeWidth={1.8} />
            </button>

            <button
              type="button"
              className="mp-bg-brand"
              onClick={() => navigateStorePage('home')}
            >
              {pzBrand ? (
                <PanoWordmark name={pzBrand.ar || rest.n} logo={pzBrand.logo} />
              ) : (<>
              <div className="mp-bg-logo-wrap">
                {rest.logo ? (
                  <img src={rest.logo} alt={rest.n} decoding="async" referrerPolicy="no-referrer" />
                ) : (
                  <span>{(rest.n || 'S').slice(0, 2)}</span>
                )}
              </div>
              <div className="mp-bg-brand-meta">
                <strong>
                  <VerifiedPartnerName name={rest.n} verified={Boolean(rest.verifiedPartner)} badgeSize={15} truncate />
                </strong>
                {(() => {
                  const estoreBranch =
                    (rest.branchName || '').trim() ||
                    (hasMultipleBranches
                      ? !rest.isBranch && !rest.parentRid
                        ? 'الفرع الرئيسي'
                        : branchShortLabel && branchShortLabel !== rest.n
                        ? branchShortLabel
                        : ''
                      : '');
                  return estoreBranch ? (
                    <span className="mp-bg-brand-branch">
                      <GitBranch size={11} />
                      <span>{estoreBranch}</span>
                    </span>
                  ) : null;
                })()}
              </div>
              </>)}
            </button>
          </div>

          {/* Prominent header search (panorama parity) */}
          {storeHomeCfg ? (
            <EstoreLiveSearch
              query={inlineQuery}
              setQuery={setInlineQuery}
              hasQuery={Boolean(trimmedQuery)}
              matches={inlineMatches}
              inspiration={searchInspiration}
              quick={searchQuick}
              placeholderHints={searchHints}
              formatMoney={formatMoney}
              getPriceInfo={(it) => priceInfoById.get(it.id) || getPriceInfo(it)}
              onOpenProduct={(it) => openProductModal(it)}
              onSubmit={() => navigateStorePage('all', { catId: 'all' })}
              inputRef={searchInputRef}
            />
          ) : (
          <button
            type="button"
            className="mp-bg-header-search"
            onClick={openSearchPanel}
            aria-label="بحث عن منتج"
          >
            <span className="mp-bg-header-search-ph">
              {inlineQuery ? inlineQuery : `ابحث عن "${allCategories[0]?.n || 'منتج'}"`}
            </span>
            <span className="mp-bg-header-search-btn">
              <Search size={16} strokeWidth={2.2} />
              <span>بحث</span>
            </span>
          </button>
          )}

          {/* End Utility Icons: Search, Wishlist, Cart */}
          <div className="mp-bg-header-actions">
            <button
              type="button"
              className={`mp-bg-icon-btn is-search ${searchOpen ? 'is-active' : ''}`}
              onClick={() => (searchOpen ? setSearchOpen(false) : openSearchPanel())}
              aria-label="بحث عن منتج"
              title="بحث"
            >
              {searchOpen ? <X size={19} strokeWidth={1.8} /> : <Search size={19} strokeWidth={1.8} />}
            </button>

            <button
              type="button"
              className={`mp-bg-icon-btn ${storePage === 'favorites' ? 'is-active' : ''}`}
              onClick={() => navigateStorePage('favorites')}
              aria-label="المفضلات"
              title="المفضلات"
            >
              <Heart size={19} strokeWidth={1.8} />
              {favoriteIds.length > 0 && (
                <span className="mp-bg-icon-badge tabular-nums">{favoriteIds.length}</span>
              )}
            </button>

            {!isCatalogViewOnly && (
              <button
                type="button"
                className="mp-bg-icon-btn is-cart"
                data-pz-cart-target=""
                onClick={openCart}
                aria-label="سلة التسوق"
                title="سلة التسوق"
              >
                <ShoppingBag size={19} strokeWidth={1.8} />
                <span className="mp-bg-icon-badge is-dark tabular-nums">{totalCount}</span>
              </button>
            )}
          </div>
        </div>

        {/* Second header row: كل الفئات + navigation (panorama parity) */}
        <div className="mp-bg-header-row2">
          <div className="mp-bg-container mp-bg-header-row2-inner">
            {storeHomeCfg?.allCats?.length ? (
              <EstoreAllCatsButton
                tiles={storeHomeCfg.allCats}
                openCollection={openCollection}
                icon={<Menu size={18} strokeWidth={2} />}
                chevron={<ChevronDown size={15} />}
              />
            ) : (
            <button type="button" className="mp-bg-allcats-btn" onClick={openCatsModal}>
              <Menu size={18} strokeWidth={2} />
              <span>كل الفئات</span>
              <ChevronDown size={15} />
            </button>
            )}
          {storeHomeCfg?.nav?.length ? (
            <EstoreConfigNav
              nav={storeHomeCfg.nav}
              activeCol={storePage === 'section' && selectedCatId.startsWith('col:') ? selectedCatId.slice(4) : ''}
              storePage={storePage}
              openCollection={openCollection}
              openPage={openCfgPage}
              chevron={<ChevronDown size={13} />}
            />
          ) : (
          <nav className="mp-bg-desktop-nav" aria-label="التنقل الرئيسي">
            <button
              type="button"
              className={`mp-bg-nav-link ${storePage === 'home' ? 'is-active' : ''}`}
              onClick={() => navigateStorePage('home')}
            >
              الرئيسية
            </button>

            <div className="mp-bg-nav-dropdown-wrap" ref={catsDropdownRef}>
              <button
                type="button"
                className={`mp-bg-nav-link ${storePage === 'section' || catsDropdownOpen ? 'is-active' : ''}`}
                onClick={() => setCatsDropdownOpen((o) => !o)}
              >
                <span>الأقسام</span>
                <ChevronDown size={14} className={catsDropdownOpen ? 'is-rotated' : ''} />
              </button>

              {catsDropdownOpen && (
                <div className="mp-bg-cats-dropdown">
                  <div className="mp-bg-cats-dropdown-head">
                    <b>تصفح أقسام {rest.n}</b>
                    <button
                      type="button"
                      onClick={() => {
                        setCatsDropdownOpen(false);
                        openCatsModal();
                      }}
                    >
                      عرض الكل
                    </button>
                  </div>
                  <div className="mp-bg-cats-dropdown-grid">
                    {allCategories.map((cat) => {
                      const count = (itemsByCatMap.get(cat.id) || []).length;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          className="mp-bg-cats-dd-item"
                          onClick={() => navigateStorePage('section', { catId: cat.id })}
                        >
                          <div className="mp-bg-cats-dd-thumb">
                            {cat.img ? (
                              <img src={cat.img} alt={cat.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                            ) : (
                              <LayoutGrid size={18} />
                            )}
                          </div>
                          <div>
                            <b>{cat.n}</b>
                            <span className="tabular-nums">{count} منتج</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {navLinks
              .filter((l) => l.id !== 'home')
              .map((link) => (
                <button
                  key={link.id}
                  type="button"
                  className={`mp-bg-nav-link ${storePage === link.id ? 'is-active' : ''}`}
                  onClick={() => navigateStorePage(link.id)}
                >
                  {link.label}
                </button>
              ))}
          </nav>
          )}
          </div>
        </div>

        {/* Expandable Instant Search Drawer Bar */}
        {searchOpen && !storeHomeCfg && (
          <div className="mp-bg-search-drawer">
            <div className="mp-bg-container">
              <div className="mp-bg-search-field-wrap">
                <Search size={17} className="mp-bg-search-ico" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={inlineQuery}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                  onChange={(e) => {
                    setInlineQuery(e.target.value);
                    setSearchFocused(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && trimmedQuery) {
                      setSearchOpen(false);
                      navigateStorePage('all', { catId: 'all' });
                    }
                  }}
                  placeholder={`ابحث في منتجات ${rest.n}...`}
                />
                {inlineQuery && (
                  <button
                    type="button"
                    className="mp-bg-search-clear"
                    onClick={() => setInlineQuery('')}
                    aria-label="مسح البحث"
                  >
                    <X size={14} />
                  </button>
                )}
                {trimmedQuery && (
                  <button
                    type="button"
                    className="mp-bg-search-submit"
                    onClick={() => {
                      setSearchOpen(false);
                      navigateStorePage('all', { catId: 'all' });
                    }}
                  >
                    عرض كل النتائج ({inlineMatches.length})
                  </button>
                )}
              </div>

              {searchFocused && trimmedQuery && (
                <div className="mp-bg-search-results">
                  {inlineMatches.length === 0 ? (
                    <div className="mp-bg-search-empty">لا توجد منتجات مطابقة لـ "{inlineQuery}"</div>
                  ) : (
                    inlineMatches.slice(0, 6).map((it) => {
                      const p = priceInfoById.get(it.id) || getPriceInfo(it);
                      return (
                        <button
                          key={it.id}
                          type="button"
                          className="mp-bg-search-row"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setSearchFocused(false);
                            setSearchOpen(false);
                            openProductModal(it);
                          }}
                        >
                          <div className="mp-bg-search-thumb">
                            {it.img ? (
                              <img
                                src={it.img}
                                alt={it.n}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                onError={(e) => applyNoImagePlaceholderOnError(e, true)}
                              />
                            ) : (
                              <img
                                src={getNoImagePlaceholderUrl(true)}
                                alt={it.n}
                                loading="lazy"
                                decoding="async"
                                className="mp-noimg-fallback"
                                style={{ background: getNoImageBgColor(true) }}
                              />
                            )}
                          </div>
                          <div className="mp-bg-search-meta">
                            <b>{it.n}</b>
                            <span>{catMap.get(it.cat)?.n || rest.n}</span>
                          </div>
                          <div className="mp-bg-search-price tabular-nums">{p.main}</div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div
          className="mp-bg-drawer-backdrop"
          onClick={() => setMobileNavOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          {storeHomeCfg && (
            <button type="button" className="mp-pz-drawer-x" onClick={() => setMobileNavOpen(false)} aria-label="إغلاق القائمة">
              <X size={22} strokeWidth={1.8} />
            </button>
          )}
          <aside className={`mp-bg-drawer ${storeHomeCfg ? 'is-pano' : ''}`} onClick={(e) => e.stopPropagation()}>
            {!storeHomeCfg && (
            <div className="mp-bg-drawer-head">
              <div className="mp-bg-drawer-brand">
                <div className="mp-bg-logo-wrap is-sm">
                  {rest.logo ? (
                    <img src={rest.logo} alt={rest.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                  ) : (
                    <span>{(rest.n || 'S').slice(0, 2)}</span>
                  )}
                </div>
                <b>
                  <VerifiedPartnerName name={rest.n} verified={Boolean(rest.verifiedPartner)} badgeSize={15} />
                </b>
              </div>
              <button
                type="button"
                className="mp-bg-drawer-close"
                onClick={() => setMobileNavOpen(false)}
                aria-label="إغلاق القائمة"
              >
                <X size={20} />
              </button>
            </div>
            )}

            {storeHomeCfg ? (
              <EstoreConfigDrawerBody
                config={storeHomeCfg}
                openCollection={openCollection}
                openPage={openCfgPage}
                openFavorites={() => navigateStorePage('favorites')}
                favCount={favoriteIds.length}
                phone={rest.ph || ''}
                phoneHref={sanitizeTelNumber(rest.ph || '') ? `tel:${sanitizeTelNumber(rest.ph || '')}` : undefined}
                waHref={waTarget ? waLink(waTarget) : undefined}
                icons={{
                  chevronDown: <ChevronDown size={15} />,
                  chevronLeft: <ChevronLeft size={15} />,
                  heart: <Heart size={15} />,
                  phone: <Phone size={15} />,
                  wa: <MessageCircle size={15} />,
                }}
              />
            ) : (
            <div className="mp-bg-drawer-body">
              <div className="mp-bg-drawer-section-label">الصفحات</div>
              <div className="mp-bg-drawer-links">
                {navLinks.map((link) => (
                  <button
                    key={link.id}
                    type="button"
                    className={`mp-bg-drawer-link ${storePage === link.id ? 'is-active' : ''}`}
                    onClick={() => navigateStorePage(link.id)}
                  >
                    <span>{link.label}</span>
                    <ArrowLeft size={15} />
                  </button>
                ))}
                <button
                  type="button"
                  className={`mp-bg-drawer-link ${storePage === 'favorites' ? 'is-active' : ''}`}
                  onClick={() => navigateStorePage('favorites')}
                >
                  <span>المفضلات ({favoriteIds.length})</span>
                  <Heart size={15} />
                </button>
              </div>

              {allCategories.length > 0 && (
                <>
                  <div className="mp-bg-drawer-section-label">أقسام المتجر</div>
                  <div className="mp-bg-drawer-cats">
                    {allCategories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        className="mp-bg-drawer-cat"
                        onClick={() => navigateStorePage('section', { catId: cat.id })}
                      >
                        <span>{cat.n}</span>
                        <ChevronLeft size={15} />
                      </button>
                    ))}
                  </div>
                </>
              )}

              <div className="mp-bg-drawer-tools">
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    openWorkModal();
                  }}
                >
                  <Clock size={15} />
                  <span>أوقات العمل والدوام</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    openMenuDrawer();
                  }}
                >
                  <Store size={15} />
                  <span>معلومات وتفاصيل المتجر</span>
                </button>
              </div>
            </div>
            )}
          </aside>
        </div>
      )}

      {/* Active Store Addons Bar (Free Delivery / Spin / Mood) */}
      {((totalCount > 0 && freeDeliveryEnabled && freeDeliveryMin > 0 && orderType === 'delivery') ||
        (addons.pickupInstantDiscount?.enabled && orderType === 'pickup') ||
        addons.moodMealFinder?.enabled ||
        addons.spinWheelPromo?.enabled) && (
        <div className="mp-bg-addons-strip">
          <div className="mp-bg-container mp-bg-addons-inner">
            {totalCount > 0 &&
              freeDeliveryEnabled &&
              freeDeliveryMin > 0 &&
              orderType === 'delivery' && (
                <div className={`mp-bg-fd-pill ${qualifiesFreeDelivery ? 'is-ready' : ''}`}>
                  <Truck size={15} />
                  {qualifiesFreeDelivery ? (
                    <b>طلبك مؤهل للتوصيل المجاني!</b>
                  ) : (
                    <span>
                      أضف <b className="tabular-nums">{formatMoney(freeDeliveryRemaining)}</b> للتوصيل المجاني ({freeDeliveryPct}%)
                    </span>
                  )}
                </div>
              )}

            {!isCatalogViewOnly && addons.pickupInstantDiscount?.enabled && orderType === 'pickup' && (
              <span className="mp-bg-addon-chip">
                🏪 {addons.pickupInstantDiscount.title || 'خصم الاستلام الفوري'}:{' '}
                {addons.pickupInstantDiscount.discountPercent || 10}% تلقائي
              </span>
            )}

            <div className="mp-bg-addon-actions">
              {addons.moodMealFinder?.enabled && (
                <button type="button" className="mp-bg-addon-btn" onClick={openMoodModal}>
                  <Smile size={14} />
                  <span>{addons.moodMealFinder.buttonText || 'اقتراحات ذكية لك'}</span>
                </button>
              )}
              {addons.spinWheelPromo?.enabled && (
                <button type="button" className="mp-bg-addon-btn is-dark" onClick={openSpinModal}>
                  <Sparkles size={14} />
                  <span>{spinWonLabel || 'جرّب حظك واربح خصماً'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. Main Page Router */}
      <main className="mp-bg-main">
        {checkout?.node ? checkout.node : productPageNode ? productPageNode : notFoundNode ? notFoundNode : (<>
        {storePage === 'home' && (
          <>
            {/* HERO — light product-forward carousel (panorama parity) */}
            {storeHomeCfg?.hero?.length ? (
              <PanoHeroBanners
                slides={storeHomeCfg.hero}
                onOpen={openCollection}
                prevIcon={<ChevronRight size={18} />}
                nextIcon={<ChevronLeft size={18} />}
              />
            ) : heroSlides.length > 0 ? (
              (() => {
                const active = bannerIdx % heroSlides.length;
                const hp = heroSlides[active];
                const hpImg =
                  hp.img || (Array.isArray((hp as any).images) ? (hp as any).images[0] : '');
                const hpInfo = priceInfoById.get(hp.id);
                return (
                  <section className="mp-bg-hero-section is-lite" aria-label="واجهة المتجر">
                    <div className="mp-bg-hero-wrap mp-bg-hero-lite">
                      <div className="mp-bg-container mp-bg-hero-lite-inner">
                        <div className="mp-bg-hero-lite-text">
                          <span className="mp-bg-hero-eyebrow">{rest.n}</span>
                          <h1 className="mp-bg-hero-title">{hp.n}</h1>
                          {hpInfo && (
                            <div className="mp-bg-hero-price">
                              <span className="mp-bg-hero-price-main tabular-nums">{hpInfo.main}</span>
                              {hpInfo.rawBefore > hpInfo.min && (
                                <span className="mp-bg-hero-price-old tabular-nums">
                                  {formatNumber(hpInfo.rawBefore)} {currency}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="mp-bg-hero-cta-row">
                            <button
                              type="button"
                              className="mp-bg-btn-solid"
                              onClick={() => openProductModal(hp)}
                            >
                              <span>اشتري الآن</span>
                              <ArrowLeft size={16} />
                            </button>
                            {discountedItems.length > 0 ? (
                              <button
                                type="button"
                                className="mp-bg-btn-outline-dark"
                                onClick={() => navigateStorePage('discounts')}
                              >
                                <span>التخفيضات ({discountedItems.length})</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="mp-bg-btn-outline-dark"
                                onClick={() => navigateStorePage('all')}
                              >
                                <span>تصفّح الكل</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mp-bg-hero-lite-visual">
                          <span className="mp-bg-hero-blob" aria-hidden />
                          <span className="mp-bg-hero-deco-dots" aria-hidden />
                          {hpImg ? (
                            <img
                              key={hpImg}
                              src={hpImg}
                              alt={hp.n}
                              className="mp-bg-hero-lite-img"
                              decoding="async"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <ShoppingBag size={88} strokeWidth={1.1} />
                          )}
                        </div>
                      </div>

                      {heroSlides.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="mp-bg-hero-arrow is-next"
                            onClick={() =>
                              setBannerIdx((i) => (i - 1 + heroSlides.length) % heroSlides.length)
                            }
                            aria-label="السابق"
                          >
                            <ChevronRight size={20} />
                          </button>
                          <button
                            type="button"
                            className="mp-bg-hero-arrow is-prev"
                            onClick={() => setBannerIdx((i) => (i + 1) % heroSlides.length)}
                            aria-label="التالي"
                          >
                            <ChevronLeft size={20} />
                          </button>
                          <div className="mp-bg-hero-dots">
                            {heroSlides.map((_, idx) => (
                              <button
                                key={idx}
                                type="button"
                                className={`mp-bg-hero-dot ${idx === active ? 'is-active' : ''}`}
                                onClick={() => setBannerIdx(idx)}
                                aria-label={`عرض ${idx + 1}`}
                              />
                            ))}
                          </div>
                        </>
                      )}
                    </div>
                  </section>
                );
              })()
            ) : coverImages.length > 0 ? (
              <section className="mp-bg-hero-section" aria-label="واجهة المتجر">
                <div className="mp-bg-hero-wrap">
                  {coverImages.map((imgUrl, idx) => (
                    <img
                      key={`${imgUrl}-${idx}`}
                      src={imgUrl}
                      alt={rest.n}
                      className={`mp-bg-hero-img mp-bg-hero-slide ${
                        idx === bannerIdx % coverImages.length ? 'is-active' : ''
                      }`}
                      decoding="async"
                      referrerPolicy="no-referrer"
                    />
                  ))}
                  <div className="mp-bg-hero-scrim" />

                  <div className="mp-bg-container mp-bg-hero-content-layer">
                    <div className="mp-bg-hero-card">
                      {cleanStoreTagline && <span className="mp-bg-hero-eyebrow">{rest.n}</span>}
                      <h1 className="mp-bg-hero-title">{cleanStoreTagline || rest.n}</h1>
                      <div className="mp-bg-hero-cta-row">
                        <button
                          type="button"
                          className="mp-bg-btn-solid"
                          onClick={() => navigateStorePage('all')}
                        >
                          <span>اشتري الآن</span>
                          <ArrowLeft size={16} />
                        </button>
                        {discountedItems.length > 0 && (
                          <button
                            type="button"
                            className="mp-bg-btn-outline-light"
                            onClick={() => navigateStorePage('discounts')}
                          >
                            <span>التخفيضات ({discountedItems.length})</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {coverImages.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="mp-bg-hero-arrow is-next"
                        onClick={() =>
                          setBannerIdx((i) => (i - 1 + coverImages.length) % coverImages.length)
                        }
                        aria-label="السابق"
                      >
                        <ChevronRight size={20} />
                      </button>
                      <button
                        type="button"
                        className="mp-bg-hero-arrow is-prev"
                        onClick={() => setBannerIdx((i) => (i + 1) % coverImages.length)}
                        aria-label="التالي"
                      >
                        <ChevronLeft size={20} />
                      </button>
                      <div className="mp-bg-hero-dots">
                        {coverImages.map((_, idx) => (
                          <button
                            key={idx}
                            type="button"
                            className={`mp-bg-hero-dot ${idx === bannerIdx % coverImages.length ? 'is-active' : ''}`}
                            onClick={() => setBannerIdx(idx)}
                            aria-label={`عرض ${idx + 1}`}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </section>
            ) : null}

            {/* PROMO TICKETS STRIP (Only shown when corresponding addons are active) */}
            {promoTickets.length > 0 && (
              <div className="mp-bg-container" style={{ paddingTop: '14px' }}>
                <MenuPromoTickets
                  tickets={promoTickets}
                  isLightSurface
                  onRegisterLoyalty={onRegisterLoyalty}
                  onSwitchToTable={onSwitchToTable}
                />
              </div>
            )}

            {storeHomeCfg ? (
              <EstoreHomeBlocks
                config={storeHomeCfg}
                colItems={colItemsMap}
                openCollection={openCollection}
                renderProductCard={renderProductCard}
              />
            ) : (
            <>
            {/* CATEGORIES SHOWCASE (الأقسام) */}
            {allCategories.length > 0 && (
              <section className="mp-bg-section mp-bg-container">
                <div className="mp-bg-section-head">
                  <div>
                    <h2>تصفح حسب الفئة</h2>
                    <p>كل ما تحتاجه من {rest.n} مصنّف باحتراف</p>
                  </div>
                  <button
                    type="button"
                    className="mp-bg-view-all-link"
                    onClick={() => navigateStorePage('collections')}
                  >
                    <span>عرض الكل</span>
                    <ChevronLeft size={16} />
                  </button>
                </div>

                <div className="mp-bg-cat-strip">
                  {allCategories.map((cat, i) => {
                    const catItems = itemsByCatMap.get(cat.id) || [];
                    const thumb = cat.img || catItems.find((p) => p.img)?.img || '';
                    const pastels = [
                      '#F3E8FF', '#E0F2FE', '#FEF3C7', '#DCFCE7',
                      '#FCE7F3', '#E0E7FF', '#FFE4E6', '#F0FDFA', '#FEF9C3',
                    ];
                    const bg = pastels[i % pastels.length];
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        className="mp-bg-cat-pill"
                        onClick={() => navigateStorePage('section', { catId: cat.id })}
                      >
                        <span className="mp-bg-cat-pill-media" style={{ background: bg }}>
                          {thumb ? (
                            <img src={thumb} alt={cat.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                          ) : cat.emoji ? (
                            <span className="mp-bg-cat-pill-emoji">{cat.emoji}</span>
                          ) : (
                            <ShoppingBag size={26} strokeWidth={1.4} />
                          )}
                        </span>
                        <b className="mp-bg-cat-pill-label">{cat.n}</b>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* CURATED COLLECTIONS GRID (كولكشنات) */}
            {allCategories.length > 0 && (
              <section className="mp-bg-section-soft">
                <div className="mp-bg-container">
                  <div className="mp-bg-section-head">
                    <div>
                      <h2>كولكشنات {rest.n}</h2>
                      <p>مجموعات مختارة بعناية لتناسب احتياجك</p>
                    </div>
                    <button
                      type="button"
                      className="mp-bg-view-all-link"
                      onClick={() => navigateStorePage('collections')}
                    >
                      <span>عرض الكل</span>
                      <ChevronLeft size={16} />
                    </button>
                  </div>

                  <div className="mp-bg-collections-grid">
                    {allCategories.slice(0, 4).map((cat) => {
                      const catCount = (itemsByCatMap.get(cat.id) || []).length;
                      return (
                        <button
                          key={`col_${cat.id}`}
                          type="button"
                          className="mp-bg-collection-card"
                          onClick={() => navigateStorePage('section', { catId: cat.id })}
                        >
                          <div className="mp-bg-collection-media">
                            {cat.img ? (
                              <img src={cat.img} alt={cat.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                            ) : (
                              <LayoutGrid size={36} strokeWidth={1.3} />
                            )}
                            <div className="mp-bg-collection-scrim" />
                            <div className="mp-bg-collection-overlay">
                              <span className="tabular-nums">{catCount} منتج</span>
                              <h3>{cat.n}</h3>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}

            {/* LATEST PRODUCTS (أحدث المنتجات) */}
            <section className="mp-bg-section mp-bg-container">
              <div className="mp-bg-section-head">
                <div>
                  <h2>أحدث المنتجات</h2>
                  <p>أحدث الإصدارات المضافة إلى {rest.n}</p>
                </div>
                <button
                  type="button"
                  className="mp-bg-view-all-link"
                  onClick={() => navigateStorePage('recent')}
                >
                  <span>عرض كل الجديد</span>
                  <ChevronLeft size={16} />
                </button>
              </div>

              {allItems.length === 0 ? (
                <div className="mp-bg-empty-state">
                  <ShoppingBag size={36} strokeWidth={1.4} />
                  <b>المتجر قيد التجهيز</b>
                  <p>سيتم عرض المنتجات هنا فور إضافتها من لوحة التحكم.</p>
                </div>
              ) : (
                <div className="mp-bg-products-grid">
                  {newestItems.slice(0, 8).map((it) => renderProductCard(it, 'latest'))}
                </div>
              )}

              {allItems.length > 0 && (
                <div className="mp-bg-center-cta">
                  <button
                    type="button"
                    className="mp-bg-btn-outline"
                    onClick={() => navigateStorePage('all')}
                  >
                    <span>عرض جميع المنتجات ({allItems.length})</span>
                    <ArrowLeft size={15} />
                  </button>
                </div>
              )}
            </section>

            {/* DARK FEATURE MARQUEE BAND (#242424 matching backgroundiraq.com announcement-bar-section) */}
            <section className="mp-bg-dark-band" aria-label="مميزات المتجر">
              <div className="mp-bg-container mp-bg-dark-band-grid">
                <div className="mp-bg-dark-feature">
                  <Truck size={22} strokeWidth={1.7} />
                  <div>
                    <b>{enabledTypes.includes('delivery') ? 'توصيل لجميع المناطق' : 'تجهيز سريع'}</b>
                    <span>
                      {rest.deliveryZones && rest.deliveryZones.length > 0
                        ? `متاح إلى ${formatNumber(rest.deliveryZones.length)} مناطق معتمدة`
                        : 'شحن منظم وسريع لباب المنزل'}
                    </span>
                  </div>
                </div>

                <div className="mp-bg-dark-feature">
                  <RefreshCw size={22} strokeWidth={1.7} />
                  <div>
                    <b>سياسة استبدال واضحة</b>
                    <span>مراجعة وتبديل ميسر وفق سياسات {rest.n}</span>
                  </div>
                </div>

                <div className="mp-bg-dark-feature">
                  <ShieldCheck size={22} strokeWidth={1.7} />
                  <div>
                    <b>جودة وضمان حقيقي</b>
                    <span>منتجات منتقاة بأسعار واضحة ومحدثة</span>
                  </div>
                </div>

                <div className="mp-bg-dark-feature">
                  <MessageCircle size={22} strokeWidth={1.7} />
                  <div>
                    <b>دعم وتواصل مباشر</b>
                    <span>تأكيد الطلب فوراً مع فريق {rest.n}</span>
                  </div>
                </div>
              </div>
            </section>

            {/* BEST SELLERS (الأكثر مبيعاً) */}
            {trendingItems.length > 0 && (
              <section className="mp-bg-section mp-bg-container">
                <div className="mp-bg-section-head">
                  <div>
                    <h2>الأكثر مبيعاً</h2>
                    <p>المنتجات الأكثر طلباً وثقة لدى عملائنا</p>
                  </div>
                  <button
                    type="button"
                    className="mp-bg-view-all-link"
                    onClick={() => navigateStorePage('trending')}
                  >
                    <span>عرض الكل</span>
                    <ChevronLeft size={16} />
                  </button>
                </div>

                <div className="mp-bg-products-grid">
                  {trendingItems.slice(0, 4).map((it) => renderProductCard(it, 'best'))}
                </div>
              </section>
            )}

            {/* LOWEST PRICED (الأقل سعراً) */}
            {lowestPriceItems.length > 0 && (
              <section className="mp-bg-section-soft">
                <div className="mp-bg-container">
                  <div className="mp-bg-section-head">
                    <div>
                      <h2>الأقل سعراً</h2>
                      <p>خيارات مميزة بأسعار اقتصادية تناسب الجميع</p>
                    </div>
                    <button
                      type="button"
                      className="mp-bg-view-all-link"
                      onClick={() => navigateStorePage('all', { sort: 'price_asc' })}
                    >
                      <span>ترتيب حسب السعر</span>
                      <ChevronLeft size={16} />
                    </button>
                  </div>

                  <div className="mp-bg-products-grid">
                    {lowestPriceItems.slice(0, 4).map((it) => renderProductCard(it, 'low'))}
                  </div>
                </div>
              </section>
            )}

            {/* CUSTOMER REVIEWS */}
            {reviewsShowOnMenu && (
              <section className="mp-bg-section mp-bg-container">
                <div className="mp-bg-section-head">
                  <div>
                    <h2>تقييمات العملاء ({restaurantReviews.length})</h2>
                    <p>تجارب المتسوقين وآراؤهم في منتجات {rest.n}</p>
                  </div>
                  {reviewsAllowSubmit && (
                    <button type="button" className="mp-bg-btn-solid is-sm" onClick={openRateModal}>
                      <Star size={14} />
                      <span>أضف تقييمك</span>
                    </button>
                  )}
                </div>

                {restaurantReviews.length === 0 ? (
                  <p className="mp-bg-muted-note">كن أول من يشارك رأيه في منتجات {rest.n}!</p>
                ) : (
                  <div className="mp-bg-reviews-grid">
                    {restaurantReviews.slice(0, 6).map((rev) => (
                      <div key={rev.id} className="mp-bg-review-card">
                        <div className="mp-bg-review-head">
                          <b>{rev.name}</b>
                          <span className="mp-bg-stars">
                            {'★'.repeat(rev.rate || rev.stars || 5)}
                          </span>
                        </div>
                        <p>{rev.comment}</p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
            </>
            )}
          </>
        )}

        {/* ALL PRODUCTS & FILTERED CATEGORY PAGE (all / section) */}
        {(storePage === 'all' || storePage === 'section') && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              currentCategory ? currentCategory.n : 'كل المنتجات',
              currentCategory?.subtitle || `تصفح جميع منتجات ${rest.n} المتاحة الآن`,
              currentCollection?.img
            )}

            {currentCollection && collectionChips.length > 0 && (
              <div className="mp-sh-chips" role="list">
                {collectionChips.map((c) => (
                  <button
                    key={c.h + c.t}
                    type="button"
                    role="listitem"
                    className={`mp-sh-chip ${c.h === currentCollection.h && c.t !== 'الكل' ? 'is-active' : ''}`}
                    onClick={() => openCollection(c.h)}
                  >
                    {c.t}
                  </button>
                ))}
              </div>
            )}

            {/* Toolbar: تصفية | count | ترتيب (panorama parity) */}
            <div className="mp-bg-shop-bar">
              <button type="button" className="mp-bg-shop-filter-btn" onClick={() => setFilterOpen(true)}>
                <SlidersHorizontal size={16} />
                <span>تصفية</span>
                {activeFilterCount > 0 && (
                  <span className="mp-bg-shop-filter-count tabular-nums">{activeFilterCount}</span>
                )}
              </button>

              <span className="mp-bg-shop-count">
                <b className="tabular-nums">{formatNumber(shopFilteredItems.length)}</b> منتج
              </span>

              <div className="mp-bg-shop-sort">
                <button
                  type="button"
                  className="mp-bg-shop-sort-btn"
                  onClick={() => setSortOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={sortOpen}
                >
                  <span className="mp-bg-shop-sort-k">ترتيب</span>
                  <span className="mp-bg-shop-sort-v">{SORT_OPTIONS.find((o) => o.value === sortMode)?.label || ''}</span>
                  <ChevronDown size={14} className={sortOpen ? 'is-rotated' : ''} />
                </button>
                {sortOpen && (
                  <>
                    <div className="mp-bg-sheet-overlay is-sort" onClick={() => setSortOpen(false)} />
                    <div className="mp-bg-sort-panel" role="listbox" aria-label="ترتيب حسب">
                      <div className="mp-bg-sort-panel-head">
                        <b>ترتيب حسب</b>
                        <button type="button" onClick={() => setSortOpen(false)} aria-label="إغلاق">
                          <X size={20} />
                        </button>
                      </div>
                      {SORT_OPTIONS.map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          role="option"
                          aria-selected={sortMode === o.value}
                          className={`mp-bg-sort-opt ${sortMode === o.value ? 'is-active' : ''}`}
                          onClick={() => {
                            setSortMode(o.value);
                            setSortOpen(false);
                          }}
                        >
                          <span>{o.label}</span>
                          {sortMode === o.value && <Check size={16} />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {(trimmedQuery || onlyDiscounts) && (
              <div className="mp-bg-shop-active">
                {trimmedQuery && (
                  <button type="button" className="mp-bg-shop-active-chip" onClick={() => setInlineQuery('')}>
                    <span>البحث: «{inlineQuery.trim()}»</span>
                    <X size={13} />
                  </button>
                )}
                {onlyDiscounts && (
                  <button type="button" className="mp-bg-shop-active-chip" onClick={() => setOnlyDiscounts(false)}>
                    <span>التخفيضات فقط</span>
                    <X size={13} />
                  </button>
                )}
              </div>
            )}

            {filterOpen && (
              <div className="mp-bg-filter-layer" role="dialog" aria-modal="true" aria-label="تصفية">
                <div className="mp-bg-sheet-overlay" onClick={() => setFilterOpen(false)} />
                <aside className="mp-bg-filter-drawer">
                  <div className="mp-bg-filter-head">
                    <b>تصفية</b>
                    <button type="button" onClick={() => setFilterOpen(false)} aria-label="إغلاق">
                      <X size={20} />
                    </button>
                  </div>
                  <div className="mp-bg-filter-body">
                    {shopStockCounts.out > 0 && (
                    <div className="mp-bg-filter-group">
                      <h4>المخزون</h4>
                      <label className="mp-bg-filter-check">
                        <input type="checkbox" checked={stockIn} onChange={(e) => setStockIn(e.target.checked)} />
                        <span>
                          متوفر في المخزون (<span className="tabular-nums">{shopStockCounts.inS}</span>)
                        </span>
                      </label>
                      <label className="mp-bg-filter-check">
                        <input type="checkbox" checked={stockOut} onChange={(e) => setStockOut(e.target.checked)} />
                        <span>
                          غير متوفر (<span className="tabular-nums">{shopStockCounts.out}</span>)
                        </span>
                      </label>
                    </div>
                    )}

                    <div className="mp-bg-filter-group">
                      <h4>السعر</h4>
                      {(() => {
                        const { lo, hi } = shopPriceBounds;
                        const span = Math.max(1, hi - lo);
                        const step = span > 20000 ? 250 : 1;
                        const curMin = Math.max(lo, Math.min(priceMin ?? lo, hi));
                        const curMax = Math.min(hi, Math.max(priceMax ?? hi, lo));
                        const pLo = ((curMin - lo) / span) * 100;
                        const pHi = ((curMax - lo) / span) * 100;
                        return (
                          <>
                            <div
                              className="mp-bg-range"
                              style={{ ['--lo' as any]: `${pLo}%`, ['--hi' as any]: `${pHi}%` }}
                            >
                              <span className="mp-bg-range-fill" />
                              <input
                                type="range"
                                min={lo}
                                max={hi}
                                step={step}
                                value={curMin}
                                disabled={hi <= lo}
                                aria-label="أقل سعر"
                                onChange={(e) => {
                                  const v = Math.min(Number(e.target.value), curMax);
                                  setPriceMin(v <= lo ? null : v);
                                }}
                              />
                              <input
                                type="range"
                                min={lo}
                                max={hi}
                                step={step}
                                value={curMax}
                                disabled={hi <= lo}
                                aria-label="أعلى سعر"
                                onChange={(e) => {
                                  const v = Math.max(Number(e.target.value), curMin);
                                  setPriceMax(v >= hi ? null : v);
                                }}
                              />
                            </div>
                            <div className="mp-bg-range-inputs">
                              <label>
                                <span>{currency}</span>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={priceMin ?? ''}
                                  placeholder={String(lo)}
                                  aria-label="من"
                                  onChange={(e) => setPriceMin(e.target.value === '' ? null : Number(e.target.value))}
                                />
                              </label>
                              <span className="mp-bg-range-sep">-</span>
                              <label>
                                <span>{currency}</span>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={priceMax ?? ''}
                                  placeholder={String(hi)}
                                  aria-label="إلى"
                                  onChange={(e) => setPriceMax(e.target.value === '' ? null : Number(e.target.value))}
                                />
                              </label>
                            </div>
                          </>
                        );
                      })()}
                    </div>

                    {discountedItems.length > 0 && (
                      <div className="mp-bg-filter-group">
                        <h4>العروض</h4>
                        <label className="mp-bg-filter-check">
                          <input
                            type="checkbox"
                            checked={onlyDiscounts}
                            onChange={(e) => setOnlyDiscounts(e.target.checked)}
                          />
                          <span>
                            التخفيضات فقط (<span className="tabular-nums">{discountedItems.length}</span>)
                          </span>
                        </label>
                      </div>
                    )}

                    {allCategories.length > 0 && (
                      <div className="mp-bg-filter-group">
                        <h4>القسم</h4>
                        <label className="mp-bg-filter-check">
                          <input
                            type="radio"
                            name="mp-shop-cat"
                            checked={selectedCatId === 'all' || selectedCatId === 'discounts'}
                            onChange={() => setSelectedCatId('all')}
                          />
                          <span>
                            الكل (<span className="tabular-nums">{allItems.length}</span>)
                          </span>
                        </label>
                        {allCategories.map((cat) => (
                          <label key={cat.id} className="mp-bg-filter-check">
                            <input
                              type="radio"
                              name="mp-shop-cat"
                              checked={selectedCatId === cat.id}
                              onChange={() => setSelectedCatId(cat.id)}
                            />
                            <span>
                              {cat.n} (<span className="tabular-nums">{(itemsByCatMap.get(cat.id) || []).length}</span>)
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="mp-bg-filter-foot">
                    <button type="button" className="mp-bg-filter-clear" onClick={clearShopFilters}>
                      مسح الكل
                    </button>
                    <button type="button" className="mp-bg-filter-apply" onClick={() => setFilterOpen(false)}>
                      عرض <span className="tabular-nums">{formatNumber(shopFilteredItems.length)}</span> منتج
                    </button>
                  </div>
                </aside>
              </div>
            )}

            {shopFilteredItems.length === 0 ? (
              <div className="mp-bg-empty-state">
                <Search size={34} strokeWidth={1.4} />
                <b>لا توجد منتجات مطابقة</b>
                <p>جرّب تعديل كلمات البحث أو إزالة فلاتر القسم.</p>
                <button
                  type="button"
                  className="mp-bg-btn-outline"
                  onClick={() => {
                    setInlineQuery('');
                    setSelectedCatId('all');
                    clearShopFilters();
                  }}
                >
                  عرض جميع المنتجات
                </button>
              </div>
            ) : (
              <>
                <div className="mp-bg-products-grid">
                  {shopFilteredItems.slice(0, visibleGridLimit).map((it) => renderProductCard(it, 'shop'))}
                </div>
                {shopFilteredItems.length > visibleGridLimit && <div ref={loadMoreRef} style={{ height: '1px' }} />}
              </>
            )}
          </section>
        )}

        {/* COLLECTIONS PAGE */}
        {storePage === 'collections' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              'الكولكشنات',
              `استكشف جميع الأقسام والمجموعات المتوفرة في ${rest.n}`
            )}

            {allCategories.length === 0 ? (
              <div className="mp-bg-empty-state">
                <LayoutGrid size={34} strokeWidth={1.4} />
                <b>لا توجد كولكشنات بعد</b>
                <p>ستظهر الكولكشنات هنا فور إضافة الأقسام من لوحة التحكم.</p>
              </div>
            ) : (
              <div className="mp-bg-collections-page-grid">
                {allCategories.map((cat) => {
                  const catItems = itemsByCatMap.get(cat.id) || [];
                  return (
                    <div key={`colp_${cat.id}`} className="mp-bg-colpage-card">
                      <div
                        className="mp-bg-colpage-banner"
                        onClick={() => navigateStorePage('section', { catId: cat.id })}
                      >
                        {cat.img ? (
                          <img src={cat.img} alt={cat.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                        ) : (
                          <LayoutGrid size={40} strokeWidth={1.3} />
                        )}
                        <div className="mp-bg-colpage-banner-info">
                          <span className="tabular-nums">{catItems.length} منتج</span>
                          <h2>{cat.n}</h2>
                          {cat.subtitle && <p>{cat.subtitle}</p>}
                        </div>
                      </div>

                      {catItems.length > 0 && (
                        <div className="mp-bg-colpage-previews">
                          {catItems.slice(0, 3).map((it) => (
                            <button
                              key={it.id}
                              type="button"
                              className="mp-bg-colpage-mini-item"
                              onClick={() => openProductModal(it)}
                            >
                              {it.img ? (
                                <img
                                  src={it.img}
                                  alt={it.n}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  onError={(e) => applyNoImagePlaceholderOnError(e, true)}
                                />
                              ) : (
                                <img
                                  src={getNoImagePlaceholderUrl(true)}
                                  alt={it.n}
                                  loading="lazy"
                                  decoding="async"
                                  className="mp-noimg-fallback"
                                  style={{ background: getNoImageBgColor(true) }}
                                />
                              )}
                              <span>{it.n}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        className="mp-bg-btn-outline is-full"
                        onClick={() => navigateStorePage('section', { catId: cat.id })}
                      >
                        <span>تصفح كولكشن {cat.n}</span>
                        <ArrowLeft size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* TRENDING / BEST SELLERS PAGE */}
        {storePage === 'trending' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              'الأكثر مبيعاً',
              `المنتجات الأعلى طلباً وتفضيلاً لدى عملاء ${rest.n}`
            )}
            <div className="mp-bg-products-grid">
              {trendingItems.slice(0, visibleGridLimit).map((it) => renderProductCard(it, 'trend'))}
            </div>
            {trendingItems.length > visibleGridLimit && <div ref={loadMoreRef} style={{ height: '1px' }} />}
          </section>
        )}

        {/* RECENT / NEW ARRIVALS PAGE */}
        {storePage === 'recent' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              'وصلنا حديثاً',
              `أحدث المنتجات والإضافات الجديدة في ${rest.n}`
            )}
            <div className="mp-bg-products-grid">
              {newestItems.slice(0, visibleGridLimit).map((it) => renderProductCard(it, 'recent'))}
            </div>
            {newestItems.length > visibleGridLimit && <div ref={loadMoreRef} style={{ height: '1px' }} />}
          </section>
        )}

        {/* DISCOUNTS PAGE */}
        {storePage === 'discounts' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              'التخفيضات والعروض',
              `أفضل الخصومات والعروض المحدودة المتوفرة الآن في ${rest.n}`
            )}
            {discountedItems.length === 0 ? (
              <div className="mp-bg-empty-state">
                <Tag size={34} strokeWidth={1.4} />
                <b>لا توجد تخفيضات مفعلة حالياً</b>
                <p>تابع هذه الصفحة باستمرار أو تصفح كل المنتجات.</p>
                <button
                  type="button"
                  className="mp-bg-btn-solid"
                  onClick={() => navigateStorePage('all')}
                >
                  تصفح كل المنتجات
                </button>
              </div>
            ) : (
              <>
                <div className="mp-bg-products-grid">
                  {discountedItems.slice(0, visibleGridLimit).map((it) => renderProductCard(it, 'disc'))}
                </div>
                {discountedItems.length > visibleGridLimit && <div ref={loadMoreRef} style={{ height: '1px' }} />}
              </>
            )}
          </section>
        )}

        {/* FAVORITES / WISHLIST PAGE */}
        {storePage === 'favorites' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              'مفضلاتي',
              'المنتجات التي قمت بحفظها للرجوع إليها وطلبها لاحقاً'
            )}

            {favoriteItems.length === 0 ? (
              <div className="mp-bg-empty-state">
                <Heart size={36} strokeWidth={1.4} />
                <b>قائمة المفضلات فارغة</b>
                <p>اضغط على علامة القلب فوق أي منتج لحفظه هنا.</p>
                <button
                  type="button"
                  className="mp-bg-btn-solid"
                  onClick={() => navigateStorePage('all')}
                >
                  <span>تسوق الآن</span>
                  <ArrowLeft size={15} />
                </button>
              </div>
            ) : (
              <>
                <div className="mp-bg-fav-actions-bar">
                  <span className="tabular-nums">لديك {favoriteItems.length} منتج في المفضلة</span>
                  <button type="button" className="mp-bg-text-danger" onClick={clearFavorites}>
                    <Trash2 size={14} />
                    <span>مسح المفضلات</span>
                  </button>
                </div>
                <div className="mp-bg-products-grid">
                  {favoriteItems.slice(0, visibleGridLimit).map((it) => renderProductCard(it, 'fav'))}
                </div>
                {favoriteItems.length > visibleGridLimit && <div ref={loadMoreRef} style={{ height: '1px' }} />}
              </>
            )}
          </section>
        )}

        {/* ABOUT US PAGE (من نحن — Dynamic Merchant Identity) */}
        {storePage === 'about' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb('من نحن', `تعرف على ${rest.n} وقيمنا وتفاصيل التواصل`)}

            <div className="mp-bg-about-grid">
              <div className="mp-bg-about-media">
                {coverImages[0] ? (
                  <img src={coverImages[0]} alt={rest.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                ) : rest.logo ? (
                  <img src={rest.logo} alt={rest.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                ) : (
                  <Store size={48} strokeWidth={1.3} />
                )}
              </div>

              <div className="mp-bg-about-content">
                <div className="mp-bg-about-brand-row">
                  <div className="mp-bg-logo-wrap is-lg">
                    {rest.logo ? (
                      <img src={rest.logo} alt={rest.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                    ) : (
                      <span>{(rest.n || 'S').slice(0, 2)}</span>
                    )}
                  </div>
                  <div>
                    <h2>
                      <VerifiedPartnerName name={rest.n} verified={Boolean(rest.verifiedPartner)} badgeSize={18} />
                    </h2>
                    {cleanStoreTagline && <span>{cleanStoreTagline}</span>}
                  </div>
                </div>

                <p className="mp-bg-about-story">
                  {rest.aboutText ||
                    `مرحباً بكم في ${rest.n}. نحرص على تقديم منتجات منتقاة بعناية وجودة عالية مع تجربة تسوق سلسة، تسعير واضح، وخدمة عملاء سريعة مباشرة.`}
                </p>

                <div className="mp-bg-about-details">
                  {rest.address && (
                    <div className="mp-bg-detail-box">
                      <MapPin size={18} />
                      <div>
                        <b>العنوان</b>
                        <span>{rest.address}</span>
                      </div>
                    </div>
                  )}

                  {rest.ph && (
                    <div className="mp-bg-detail-box">
                      <Phone size={18} />
                      <div>
                        <b>رقم الهاتف</b>
                        <a href={`tel:${sanitizeTelNumber(rest.ph)}`} dir="ltr" className="tabular-nums">
                          {rest.ph}
                        </a>
                      </div>
                    </div>
                  )}

                  <div className="mp-bg-detail-box">
                    <Clock size={18} />
                    <div>
                      <b>حالة المتجر والدوام</b>
                      <span>{openNow ? 'مفتوح الآن لاستقبال الطلبات' : 'مغلق حالياً — يمكنك تصفح المنتجات'}</span>
                    </div>
                  </div>
                </div>

                <div className="mp-bg-about-cta-row">
                  <button
                    type="button"
                    className="mp-bg-btn-solid"
                    onClick={() => navigateStorePage('all')}
                  >
                    <span>تصفح المنتجات</span>
                    <ArrowLeft size={15} />
                  </button>
                  {waTarget && (
                    <a
                      href={waLink(waTarget, `مرحباً ${rest.n}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mp-bg-btn-outline"
                    >
                      <WhatsAppIcon size={16} variant="brand" />
                      <span>تواصل عبر واتساب</span>
                    </a>
                  )}
                  {sanitizeSafeHref(rest.mapUrl) && (
                    <a
                      href={sanitizeSafeHref(rest.mapUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mp-bg-btn-outline"
                    >
                      <MapPin size={15} />
                      <span>الموقع على الخريطة</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* POLICIES PAGE (سياساتنا — Dynamic Delivery Zones, Hours, Order & Return Policy) */}
        {storePage === 'policies' && (
          <section className="mp-bg-section mp-bg-container">
            {renderSectionBreadcrumb(
              'سياسات المتجر',
              `الشروط والأحكام وسياسات الشحن والاستبدال الخاصة بـ ${rest.n}`
            )}

            <div className="mp-bg-policies-grid">
              <div className="mp-bg-policy-card">
                <div className="mp-bg-policy-ico">
                  <ShieldCheck size={22} />
                </div>
                <h3>الطلبات وتأكيد الشراء</h3>
                <p>
                  يتم تأكيد جميع الطلبات مباشرة مع إدارة {rest.n} مع إرسال تفاصيل الفاتورة كاملة قبل التجهيز والشحن. الأسعار المعروضة نهائية ومحدثة لحظياً.
                </p>
              </div>

              <div className="mp-bg-policy-card">
                <div className="mp-bg-policy-ico">
                  <RefreshCw size={22} />
                </div>
                <h3>الاستبدال والاسترجاع</h3>
                <p>
                  نضمن مطابقة المنتجات للمواصفات الموضحة. في حال وجود أي خلل مصنعي أو اختلاف عند الاستلام، يمكنك التواصل معنا مباشرة لترتيب الاستبدال وفق حالته الأصلية.
                </p>
              </div>

              <div className="mp-bg-policy-card">
                <div className="mp-bg-policy-ico">
                  <Truck size={22} />
                </div>
                <h3>الشحن والتوصيل</h3>
                <p>
                  {enabledTypes.includes('delivery')
                    ? `نوفر خدمة توصيل منظمة إلى باب منزلك مع خيار ${enabledTypes.includes('pickup') ? 'الاستلام المباشر من المتجر' : 'المتابعة الفورية'}.`
                    : 'الطلبات متاحة للاستلام المباشر من المتجر فور تأكيدها.'}
                </p>
              </div>

              <div className="mp-bg-policy-card">
                <div className="mp-bg-policy-ico">
                  <Flame size={22} />
                </div>
                <h3>خصوصية البيانات</h3>
                <p>
                  تُستخدم بيانات الاسم ورقم الهاتف والعنوان فقط لتجهيز الطلب وتوصيله إلى موقعك بكل دقة، ولا يتم مشاركتها مع أي طرف خارجي.
                </p>
              </div>
            </div>

            {/* Dynamic Delivery Zones Table if configured */}
            {rest.deliveryZones && rest.deliveryZones.length > 0 && (
              <div className="mp-bg-zones-box">
                <h3>مناطق وأسعار التوصيل المعتمدة</h3>
                <div className="mp-bg-zones-grid">
                  {rest.deliveryZones.map((zone, idx) => (
                    <div key={`${zone.area}_${idx}`} className="mp-bg-zone-row">
                      <span>{zone.area}</span>
                      <b className="tabular-nums">
                        {(zone.fee ?? 0) > 0 ? formatMoney(zone.fee ?? 0) : 'مجاناً'}
                      </b>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Dynamic Working Hours if configured */}
            {rest.h?.m !== '24' && Array.isArray(rest.workHours) && rest.workHours.length > 0 && (
              <div className="mp-bg-zones-box">
                <h3>أوقات العمل الأسبوعية</h3>
                <div className="mp-bg-zones-grid">
                  {rest.workHours.map((wh, idx) => (
                    <div key={idx} className="mp-bg-zone-row">
                      <span>{DAY_LABELS_AR[idx] || `اليوم ${idx + 1}`}</span>
                      <b dir="ltr" className="tabular-nums">
                        {wh.open ? `${wh.from || '09:00'} - ${wh.to || '22:00'}` : 'مغلق'}
                      </b>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
        </>)}
      </main>

      {/* 4. Multi-Column Editorial Footer (matching backgroundiraq.com footer) */}
      {storeHomeCfg ? (
        <EstoreConfigFooter
          config={storeHomeCfg}
          storeName={rest.n}
          logo={
            <span className="mp-bg-logo-wrap is-sm">
              {rest.logo ? (
                <img src={rest.logo} alt={rest.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
              ) : (
                <span>{(rest.n || 'S').slice(0, 2)}</span>
              )}
            </span>
          }
          phone={rest.ph || ''}
          phoneHref={sanitizeTelNumber(rest.ph || '') ? `tel:${sanitizeTelNumber(rest.ph || '')}` : undefined}
          waHref={waTarget ? waLink(waTarget) : undefined}
          socials={[
            { key: 'fb', href: sanitizeSafeHref(rest.social?.facebook) || '', label: 'فيسبوك', icon: <Facebook size={16} /> },
            { key: 'ig', href: sanitizeSafeHref(rest.social?.instagram) || '', label: 'انستغرام', icon: <Instagram size={16} /> },
            { key: 'tt', href: sanitizeSafeHref(rest.social?.tiktok) || '', label: 'تيك توك', icon: <Music2 size={16} /> },
            { key: 'wa', href: rest.social?.whatsapp ? waLink(rest.social.whatsapp) : '', label: 'واتساب', icon: <MessageCircle size={16} /> },
          ].filter((x) => Boolean(x.href))}
          openCollection={openCollection}
          openAbout={() => navigateStorePage('about')}
          openPolicies={() => navigateStorePage('policies')}
          openAll={() => navigateStorePage('all')}
          openFavorites={() => navigateStorePage('favorites')}
          icons={{
            phone: <Phone size={15} />,
            wa: <MessageCircle size={15} />,
            mail: <Mail size={15} />,
            cash: <Banknote size={15} />,
            chevronDown: <ChevronDown size={16} />,
          }}
        />
      ) : (
      <footer className="mp-bg-footer">
        <div className="mp-bg-container mp-bg-footer-grid">
          {/* Col 1: Brand Statement */}
          <div className="mp-bg-footer-col is-brand">
            <div className="mp-bg-footer-brand-head">
              <div className="mp-bg-logo-wrap is-sm">
                {rest.logo ? (
                  <img src={rest.logo} alt={rest.n} loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                ) : (
                  <span>{(rest.n || 'S').slice(0, 2)}</span>
                )}
              </div>
              <div>
                <h3>
                  <VerifiedPartnerName name={rest.n} verified={Boolean(rest.verifiedPartner)} badgeSize={16} />
                </h3>
                {cleanStoreTagline && <span>{cleanStoreTagline}</span>}
              </div>
            </div>
            <p className="mp-bg-footer-about">
              {rest.aboutText ||
                `${rest.n} — متجرك الإلكتروني لمنتجات منتقاة بعناية وتوصيل سريع مباشر.`}
            </p>
            {rest.social && Object.values(rest.social).some(Boolean) && (
              <div className="mp-bg-footer-socials">
                {sanitizeSafeHref(rest.social.instagram) && (
                  <a href={sanitizeSafeHref(rest.social.instagram)} target="_blank" rel="noopener noreferrer">
                    انستغرام
                  </a>
                )}
                {sanitizeSafeHref(rest.social.facebook) && (
                  <a href={sanitizeSafeHref(rest.social.facebook)} target="_blank" rel="noopener noreferrer">
                    فيسبوك
                  </a>
                )}
                {sanitizeSafeHref(rest.social.tiktok) && (
                  <a href={sanitizeSafeHref(rest.social.tiktok)} target="_blank" rel="noopener noreferrer">
                    تيك توك
                  </a>
                )}
                {sanitizeSafeHref(rest.social.x) && (
                  <a href={sanitizeSafeHref(rest.social.x)} target="_blank" rel="noopener noreferrer">
                    منصة X
                  </a>
                )}
                {rest.social.whatsapp && (
                  <a
                    href={waLink(rest.social.whatsapp)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="is-wa"
                  >
                    واتساب
                  </a>
                )}
              </div>
            )}
          </div>

          {/* Col 2: روابط مفيدة */}
          <div className="mp-bg-footer-col">
            <h4>روابط مفيدة</h4>
            <ul>
              <li>
                <button type="button" onClick={() => navigateStorePage('home')}>
                  الرئيسية
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('about')}>
                  من نحن
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('policies')}>
                  سياساتنا
                </button>
              </li>
              <li>
                <button type="button" onClick={openWorkModal}>
                  أوقات العمل والدوام
                </button>
              </li>
              {reviewsAllowSubmit && (
                <li>
                  <button type="button" onClick={openRateModal}>
                    تقييم المتجر
                  </button>
                </li>
              )}
            </ul>
          </div>

          {/* Col 3: المتجر */}
          <div className="mp-bg-footer-col">
            <h4>المتجر</h4>
            <ul>
              <li>
                <button type="button" onClick={() => navigateStorePage('all')}>
                  كل المنتجات ({allItems.length})
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('collections')}>
                  الكولكشنات
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('trending')}>
                  الأكثر مبيعاً
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('recent')}>
                  وصلنا حديثاً
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('discounts')}>
                  التخفيضات ({discountedItems.length})
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigateStorePage('favorites')}>
                  مفضلاتي ({favoriteIds.length})
                </button>
              </li>
            </ul>
          </div>

          {/* Col 4: تواصل معنا */}
          <div className="mp-bg-footer-col">
            <h4>تواصل معنا</h4>
            <div className="mp-bg-footer-contact">
              {rest.ph && (
                <a href={`tel:${sanitizeTelNumber(rest.ph)}`} dir="ltr" className="tabular-nums">
                  <Phone size={14} />
                  <span>{rest.ph}</span>
                </a>
              )}
              {waTarget && (
                <a
                  href={waLink(waTarget, `مرحباً ${rest.n}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <WhatsAppIcon size={15} variant="brand" />
                  <span>مراسلة واتساب</span>
                </a>
              )}
              {rest.address && (
                <div>
                  <MapPin size={14} />
                  <span>{rest.address}</span>
                </div>
              )}
              {sanitizeSafeHref(rest.mapUrl) && (
                <a href={sanitizeSafeHref(rest.mapUrl)} target="_blank" rel="noopener noreferrer" className="is-map">
                  <MapPin size={14} />
                  <span>الموقع على الخريطة</span>
                </a>
              )}
              {rest.deliveryZones && rest.deliveryZones.length > 0 && (
                <div className="mp-bg-footer-zones">
                  <b>مناطق التوصيل:</b>
                  <span>
                    {rest.deliveryZones
                      .slice(0, 4)
                      .map((z) => z.area)
                      .join(' · ')}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Copyright Bar */}
        <div className="mp-bg-footer-bottom">
          <div className="mp-bg-container mp-bg-footer-bottom-inner">
            <span>© {new Date().getFullYear()} {rest.n}. جميع الحقوق محفوظة.</span>
            <div className="mp-bg-powered">
              <span>مدعوم بواسطة</span>
              <button
                type="button"
                className="mp-bg-powered-logo"
                onClick={() => navigateToMainSite('/', onNavigate, getSite())}
                title="الصفحة الرئيسية — Menu Plus"
              >
                <AppLogo size={18} variant="badge" />
              </button>
              <button
                type="button"
                className="mp-bg-own-btn"
                onClick={() => navigateToMainSite('/signup', onNavigate, getSite())}
              >
                أنشئ متجرك الإلكتروني
              </button>
            </div>
          </div>
        </div>
      </footer>
      )}

      {/* 5. Compact Mobile Bottom Utility Navigation Bar */}
      {storeHomeCfg ? (
      <nav className="mp-bg-bottom-nav is-pano" aria-label="التنقل السريع">
        <button
          type="button"
          className={`mp-bg-bnav-btn ${storePage === 'home' && !productPageNode ? 'is-active' : ''}`}
          onClick={() => navigateStorePage('home')}
        >
          <Home size={20} strokeWidth={1.7} />
          <span>الرئيسية</span>
        </button>
        <button
          type="button"
          className={`mp-bg-bnav-btn ${storePage === 'collections' ? 'is-active' : ''}`}
          onClick={() => navigateStorePage('collections')}
        >
          <LayoutGrid size={20} strokeWidth={1.7} />
          <span>الفئات</span>
        </button>
        <button type="button" className="mp-bg-bnav-btn" onClick={openSearchPanel}>
          <Search size={20} strokeWidth={1.7} />
          <span>بحث</span>
        </button>
        {!isCatalogViewOnly && (
          <button
            type="button"
            className={`mp-bg-bnav-btn ${totalCount > 0 ? 'has-items' : ''}`}
            data-pz-cart-target=""
            onClick={openCart}
          >
            <div className="mp-bg-bnav-icon-wrap">
              <ShoppingCart size={20} strokeWidth={1.7} />
              <span className="mp-bg-bnav-badge tabular-nums">{totalCount}</span>
            </div>
            <span>السلة</span>
          </button>
        )}
        <button
          type="button"
          className={`mp-bg-bnav-btn ${storePage === 'favorites' ? 'is-active' : ''}`}
          onClick={() => navigateStorePage('favorites')}
        >
          <UserRound size={20} strokeWidth={1.7} />
          <span>حسابي</span>
        </button>
      </nav>
      ) : (
      <nav className="mp-bg-bottom-nav" aria-label="التنقل السريع">
        <button
          type="button"
          className={`mp-bg-bnav-btn ${storePage === 'home' ? 'is-active' : ''}`}
          onClick={() => navigateStorePage('home')}
        >
          <Home size={18} strokeWidth={1.8} />
          <span>الرئيسية</span>
        </button>

        <button
          type="button"
          className={`mp-bg-bnav-btn ${storePage === 'all' || storePage === 'section' || storePage === 'collections' ? 'is-active' : ''}`}
          onClick={() => navigateStorePage('all')}
        >
          <LayoutGrid size={18} strokeWidth={1.8} />
          <span>المتجر</span>
        </button>

        <button
          type="button"
          className={`mp-bg-bnav-btn ${storePage === 'favorites' ? 'is-active' : ''}`}
          onClick={() => navigateStorePage('favorites')}
        >
          <div className="mp-bg-bnav-icon-wrap">
            <Heart size={18} strokeWidth={1.8} />
            {favoriteIds.length > 0 && (
              <span className="mp-bg-bnav-badge tabular-nums">{favoriteIds.length}</span>
            )}
          </div>
          <span>المفضلات</span>
        </button>

        {!isCatalogViewOnly && (
          <button
            type="button"
            className="mp-bg-bnav-btn"
            onClick={openCart}
          >
            <div className="mp-bg-bnav-icon-wrap">
              <ShoppingCart size={18} strokeWidth={1.8} />
              {totalCount > 0 && (
                <span className="mp-bg-bnav-badge is-dark tabular-nums">{totalCount}</span>
              )}
            </div>
            <span>{totalCount > 0 ? formatMoney(subtotal) : 'السلة'}</span>
          </button>
        )}

        {waTarget ? (
          <a
            href={waLink(waTarget, `مرحباً ${rest.n}`)}
            target="_blank"
            rel="noopener noreferrer"
            className="mp-bg-bnav-btn"
          >
            <WhatsAppIcon size={19} variant="brand" />
            <span>راسلنا</span>
          </a>
        ) : (
          <button
            type="button"
            className={`mp-bg-bnav-btn ${searchOpen ? 'is-active' : ''}`}
            onClick={openSearchPanel}
          >
            <Search size={18} strokeWidth={1.8} />
            <span>بحث</span>
          </button>
        )}
      </nav>
      )}
    </div>
  );
});
