/**
 * «اطلب X وخذ هدية» (buy N, get a free item) — shared by the menu, the cart and the server.
 * The gift lines are always derived from the paid lines: the client never sends them as
 * priced items, and the server recomputes them when it prices the order.
 */

export interface BuyGetOffer {
  id: string;
  /** Turned off without deleting it. */
  active?: boolean;
  /** Item the customer buys. */
  buyItemId: string;
  /** Optional size label of the bought item (e.g. «وسط»); empty = any size. */
  buySize?: string;
  /** How many to buy to earn the gift (>= 1). */
  buyQty: number;
  /** Gift item (same id as buyItemId = «والثالثة مجاناً»). */
  giftItemId: string;
  /** Optional size label of the gift (e.g. «صغير»). */
  giftSize?: string;
  /** Gift units per completed set (default 1). */
  giftQty?: number;
  /** Maximum gift units per order (0 / empty = no limit). */
  maxGifts?: number;
  /** Optional custom title for the menu card. */
  title?: string;
  /** Optional days (0 = Sunday … 6 = Saturday). Empty = every day. */
  days?: number[];
  /** Optional hours window in Iraq time (0–24). Both empty = all day. */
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
  size?: string;
  qty: number;
}

export interface BuyGetGiftLine {
  offerId: string;
  itemId: string;
  size?: string;
  qty: number;
}

const IRAQ_OFFSET_MS = 3 * 60 * 60 * 1000;

const norm = (v: unknown) =>
  String(v ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

export function iraqDayHour(nowMs: number): { day: number; hour: number } {
  const d = new Date(nowMs + IRAQ_OFFSET_MS);
  return { day: d.getUTCDay(), hour: d.getUTCHours() + d.getUTCMinutes() / 60 };
}

/** Is this offer running now (active flag + optional days / hours, Iraq time)? */
export function isBuyGetOfferLive(offer: BuyGetOffer, nowMs = Date.now()): boolean {
  if (!offer || offer.active === false) return false;
  if (!offer.buyItemId || !offer.giftItemId) return false;
  if (!(Number(offer.buyQty) >= 1)) return false;
  const { day, hour } = iraqDayHour(nowMs);
  const days = Array.isArray(offer.days) ? offer.days.filter((x) => x >= 0 && x <= 6) : [];
  if (days.length > 0 && days.length < 7 && !days.includes(day)) return false;
  const hasStart = typeof offer.startHour === 'number' && Number.isFinite(offer.startHour);
  const hasEnd = typeof offer.endHour === 'number' && Number.isFinite(offer.endHour);
  if (hasStart && hasEnd && offer.startHour !== offer.endHour) {
    const s = offer.startHour as number;
    const e = offer.endHour as number;
    const inside = s < e ? hour >= s && hour < e : hour >= s || hour < e; // overnight window
    if (!inside) return false;
  }
  return true;
}

/** Offers that are switched on and running right now. */
export function getLiveBuyGetOffers(cfg: BuyGetConfig | undefined | null, nowMs = Date.now()): BuyGetOffer[] {
  if (!cfg || !cfg.enabled || !Array.isArray(cfg.offers)) return [];
  return cfg.offers.filter((o) => isBuyGetOfferLive(o, nowMs)).slice(0, 20);
}

/** Gift lines earned by the paid lines. `isAvailable` lets callers drop gifts that are off the menu. */
export function computeBuyGetGifts(
  cfg: BuyGetConfig | undefined | null,
  paid: BuyGetPaidLine[],
  nowMs = Date.now(),
  isAvailable?: (itemId: string) => boolean
): BuyGetGiftLine[] {
  const out: BuyGetGiftLine[] = [];
  for (const offer of getLiveBuyGetOffers(cfg, nowMs)) {
    if (isAvailable && !isAvailable(offer.giftItemId)) continue;
    const wantSize = norm(offer.buySize);
    const count = paid.reduce((sum, l) => {
      if (String(l.itemId) !== String(offer.buyItemId)) return sum;
      if (wantSize && norm(l.size) !== wantSize) return sum;
      return sum + Math.max(0, Math.floor(Number(l.qty) || 0));
    }, 0);
    const sets = Math.floor(count / Math.max(1, Math.floor(Number(offer.buyQty) || 1)));
    if (sets <= 0) continue;
    let qty = sets * Math.max(1, Math.floor(Number(offer.giftQty) || 1));
    const cap = Math.floor(Number(offer.maxGifts) || 0);
    if (cap > 0) qty = Math.min(qty, cap);
    qty = Math.min(qty, 99);
    if (qty > 0) {
      out.push({
        offerId: offer.id,
        itemId: offer.giftItemId,
        size: offer.giftSize ? String(offer.giftSize).trim() : undefined,
        qty,
      });
    }
  }
  return out;
}

/** Short Arabic label: «اطلب 2 فاهيتا والثالثة مجاناً» / «اطلب 2 بيتزا وسط وخذ بيتزا صغير مجاناً». */
export function describeBuyGetOffer(offer: BuyGetOffer, nameOf: (itemId: string) => string): string {
  if (offer.title && offer.title.trim()) return offer.title.trim();
  const buyName = [nameOf(offer.buyItemId), offer.buySize].filter(Boolean).join(' ');
  const giftName = [nameOf(offer.giftItemId), offer.giftSize].filter(Boolean).join(' ');
  const n = Math.max(1, Number(offer.buyQty) || 1);
  const g = Math.max(1, Number(offer.giftQty) || 1);
  const sameItem = offer.buyItemId === offer.giftItemId && norm(offer.buySize) === norm(offer.giftSize);
  if (sameItem && g === 1) {
    const ord = ['', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة'][n] || `رقم ${n + 1}`;
    return `اطلب ${n} ${buyName} و${ord} مجاناً`;
  }
  return `اطلب ${n} ${buyName} وخذ ${g > 1 ? `${g} ` : ''}${giftName} مجاناً`;
}
