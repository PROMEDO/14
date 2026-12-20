/**
 * «اطلب X وخذ هدية» (buy N, get a free item) — shared by the menu, the cart and the server.
 * Gift lines are always derived from the paid lines; the server recomputes them when it
 * prices the order. The only thing the customer decides is which gift to take when the
 * offer lets them choose (several items or a whole category).
 */

export interface BuyGetOffer {
  id: string;
  active?: boolean;
  /** What the customer buys: specific items… */
  buyItemIds?: string[];
  /** …or any item of a whole category. */
  buyCatId?: string;
  /** @deprecated single item (first version) — read as buyItemIds: [buyItemId]. */
  buyItemId?: string;
  /** Optional size label (e.g. «وسط»); empty = any size. */
  buySize?: string;
  buyQty: number;
  /** Gift options: specific items… (one = fixed gift, several = customer picks) */
  giftItemIds?: string[];
  /** …or any item of a category (customer picks). */
  giftCatId?: string;
  /** @deprecated single gift (first version). */
  giftItemId?: string;
  /** Gift size label (e.g. «صغير»); empty = the item's first size. */
  giftSize?: string;
  giftQty?: number;
  maxGifts?: number;
  title?: string;
  days?: number[];
  startHour?: number;
  endHour?: number;
}

export interface BuyGetConfig {
  configured?: boolean;
  enabled?: boolean;
  offers?: BuyGetOffer[];
}

export interface BuyGetPaidLine {
  itemId: string;
  catId?: string;
  size?: string;
  qty: number;
}

export interface BuyGetGiftLine {
  offerId: string;
  itemId: string;
  size?: string;
  qty: number;
  /** All gift items the customer may switch between (length > 1 = choice). */
  options: string[];
}

export interface BuyGetCtx {
  /** Item ids of a category (published / available ones). */
  itemsInCat: (catId: string) => string[];
  isAvailable?: (itemId: string) => boolean;
  /** Size labels of an item (used to keep only gifts that come in the offer's gift size). */
  sizesOf?: (itemId: string) => string[];
  /** The customer's chosen gift for an offer (validated against the options). */
  choiceOf?: (offerId: string) => string | undefined;
}

const IRAQ_OFFSET_MS = 3 * 60 * 60 * 1000;

export const normBgText = (v: unknown) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export function offerBuyIds(o: BuyGetOffer): string[] {
  const ids = Array.isArray(o.buyItemIds) ? o.buyItemIds : [];
  return (ids.length ? ids : o.buyItemId ? [o.buyItemId] : []).map(String);
}

export function offerGiftIds(o: BuyGetOffer): string[] {
  const ids = Array.isArray(o.giftItemIds) ? o.giftItemIds : [];
  return (ids.length ? ids : o.giftItemId ? [o.giftItemId] : []).map(String);
}

export function iraqDayHour(nowMs: number): { day: number; hour: number } {
  const d = new Date(nowMs + IRAQ_OFFSET_MS);
  return { day: d.getUTCDay(), hour: d.getUTCHours() + d.getUTCMinutes() / 60 };
}

export function isBuyGetOfferLive(offer: BuyGetOffer, nowMs = Date.now()): boolean {
  if (!offer || offer.active === false) return false;
  if (!offerBuyIds(offer).length && !offer.buyCatId) return false;
  if (!offerGiftIds(offer).length && !offer.giftCatId) return false;
  if (!(Number(offer.buyQty) >= 1)) return false;
  const { day, hour } = iraqDayHour(nowMs);
  const days = Array.isArray(offer.days) ? offer.days.filter((x) => x >= 0 && x <= 6) : [];
  if (days.length > 0 && days.length < 7 && !days.includes(day)) return false;
  const hasStart = typeof offer.startHour === 'number' && Number.isFinite(offer.startHour);
  const hasEnd = typeof offer.endHour === 'number' && Number.isFinite(offer.endHour);
  if (hasStart && hasEnd && offer.startHour !== offer.endHour) {
    const s = offer.startHour as number;
    const e = offer.endHour as number;
    const inside = s < e ? hour >= s && hour < e : hour >= s || hour < e;
    if (!inside) return false;
  }
  return true;
}

export function getLiveBuyGetOffers(cfg: BuyGetConfig | undefined | null, nowMs = Date.now()): BuyGetOffer[] {
  if (!cfg || !cfg.enabled || !Array.isArray(cfg.offers)) return [];
  return cfg.offers.filter((o) => isBuyGetOfferLive(o, nowMs)).slice(0, 20);
}

/** Does a paid line count toward this offer? */
export function lineMatchesOffer(offer: BuyGetOffer, line: { itemId: string; catId?: string; size?: string }): boolean {
  const ids = offerBuyIds(offer);
  const hit = ids.includes(String(line.itemId)) || (offer.buyCatId && String(line.catId) === String(offer.buyCatId));
  if (!hit) return false;
  const want = normBgText(offer.buySize);
  return !want || normBgText(line.size) === want;
}

/** Gift options of an offer (item ids), filtered by availability. */
export function offerGiftOptions(offer: BuyGetOffer, ctx: BuyGetCtx): string[] {
  const ids = offerGiftIds(offer);
  const fromCat = offer.giftCatId ? ctx.itemsInCat(String(offer.giftCatId)) : [];
  let all = [...new Set([...ids, ...fromCat])];
  if (ctx.isAvailable) all = all.filter((id) => ctx.isAvailable!(id));
  const want = normBgText(offer.giftSize);
  if (want && ctx.sizesOf && all.length > 1) {
    all = all.filter((id) => ctx.sizesOf!(id).some((sz) => normBgText(sz) === want));
  }
  return all;
}

export function computeBuyGetGifts(
  cfg: BuyGetConfig | undefined | null,
  paid: BuyGetPaidLine[],
  nowMs: number,
  ctx: BuyGetCtx
): BuyGetGiftLine[] {
  const out: BuyGetGiftLine[] = [];
  for (const offer of getLiveBuyGetOffers(cfg, nowMs)) {
    const options = offerGiftOptions(offer, ctx);
    if (!options.length) continue;
    const count = paid.reduce(
      (sum, l) => (lineMatchesOffer(offer, l) ? sum + Math.max(0, Math.floor(Number(l.qty) || 0)) : sum),
      0
    );
    const sets = Math.floor(count / Math.max(1, Math.floor(Number(offer.buyQty) || 1)));
    if (sets <= 0) continue;
    let qty = sets * Math.max(1, Math.floor(Number(offer.giftQty) || 1));
    const cap = Math.floor(Number(offer.maxGifts) || 0);
    if (cap > 0) qty = Math.min(qty, cap);
    qty = Math.min(qty, 99);
    const chosen = ctx.choiceOf?.(offer.id);
    const itemId = chosen && options.includes(String(chosen)) ? String(chosen) : options[0];
    out.push({
      offerId: offer.id,
      itemId,
      size: offer.giftSize ? String(offer.giftSize).trim() : undefined,
      qty,
      options,
    });
  }
  return out;
}

/** Short Arabic label for the menu card / dashboard preview. */
export function describeBuyGetOffer(
  offer: BuyGetOffer,
  nameOf: (itemId: string) => string,
  catNameOf: (catId: string) => string = () => ''
): string {
  if (offer.title && offer.title.trim()) return offer.title.trim();
  const n = Math.max(1, Number(offer.buyQty) || 1);
  const g = Math.max(1, Number(offer.giftQty) || 1);
  const buyIds = offerBuyIds(offer);
  const giftIds = offerGiftIds(offer);
  const sizeSuffix = (s?: string) => (s ? ` ${s}` : '');
  const buyName = offer.buyCatId
    ? `من ${catNameOf(offer.buyCatId) || 'القسم'}${sizeSuffix(offer.buySize)}`
    : buyIds.length === 1
    ? `${nameOf(buyIds[0])}${sizeSuffix(offer.buySize)}`
    : `من (${buyIds.map(nameOf).filter(Boolean).join(' أو ')})${sizeSuffix(offer.buySize)}`;
  const giftChoice = Boolean(offer.giftCatId) || giftIds.length > 1;
  const giftName = offer.giftCatId
    ? `${catNameOf(offer.giftCatId) || 'هدية'}${sizeSuffix(offer.giftSize)} من اختيارك`
    : giftIds.length > 1
    ? `${giftIds.map(nameOf).filter(Boolean).join(' أو ')}${sizeSuffix(offer.giftSize)} من اختيارك`
    : `${nameOf(giftIds[0] || '')}${sizeSuffix(offer.giftSize)}`;
  const sameItem =
    !offer.buyCatId && !giftChoice && buyIds.length === 1 && buyIds[0] === giftIds[0] &&
    normBgText(offer.buySize) === normBgText(offer.giftSize);
  if (sameItem && g === 1) {
    const ord = ['', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة'][n] || `رقم ${n + 1}`;
    return `اطلب ${n} ${buyName} و${ord} مجاناً`;
  }
  return `اطلب ${n} ${buyName} وخذ ${g > 1 ? `${g} ` : ''}${giftName} مجاناً`;
}

/** True when the gift is the very same item (and size) as what is bought — «اطلب 2 والثالث مجاناً». */
export function isSameItemOffer(offer: BuyGetOffer): boolean {
  const buyIds = offerBuyIds(offer);
  const giftIds = offerGiftIds(offer);
  return (
    !offer.buyCatId &&
    !offer.giftCatId &&
    buyIds.length === 1 &&
    giftIds.length === 1 &&
    buyIds[0] === giftIds[0] &&
    normBgText(offer.buySize) === normBgText(offer.giftSize)
  );
}

function giftsForPaid(offer: BuyGetOffer, paid: number): number {
  const n = Math.max(1, Math.floor(Number(offer.buyQty) || 1));
  const g = Math.max(1, Math.floor(Number(offer.giftQty) || 1));
  let gifts = Math.floor(paid / n) * g;
  const cap = Math.floor(Number(offer.maxGifts) || 0);
  if (cap > 0) gifts = Math.min(gifts, cap);
  return Math.min(gifts, 99);
}

/**
 * The customer typed a quantity for a same-item offer (e.g. 3 on «اطلب 2 والثالث مجاناً»): they mean
 * 3 pieces in total, not 3 paid + a 4th free. Returns how many PAID pieces to add so that paid + free
 * reaches the quantity they asked for (never fewer pieces than asked).
 */
export function paidQtyToAddForOffer(offer: BuyGetOffer, paidAlready: number, wantedMore: number): number {
  const p0 = Math.max(0, Math.floor(paidAlready));
  const q = Math.max(1, Math.floor(wantedMore));
  const target = p0 + giftsForPaid(offer, p0) + q;
  let p = p0;
  while (p + giftsForPaid(offer, p) < target && p < p0 + q) p += 1;
  return Math.max(1, p - p0);
}
