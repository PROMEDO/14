/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ThinkingLevel, Type } from '@google/genai';
import {
  executeWithGeminiRotation,
  GeminiMissingKeyError,
} from './gemini-client.ts';
import { assertSafeExternalHttpUrl } from './image-search.ts';

export interface InputMenuImage {
  dataBase64: string;
  mimeType: string;
  name?: string;
}

export interface NormalizedImageRegion {
  imageIndex: number;
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
}

export interface ExtractedMenuSize {
  name: string;
  price: number;
  calories?: string;
}

export interface ExtractedMenuExtra {
  name: string;
  price: number;
}

export interface ExtractedMenuItem {
  name: string;
  description?: string;
  price: number;
  beforePrice?: number;
  calories?: string;
  sizes?: ExtractedMenuSize[];
  extras?: ExtractedMenuExtra[];
  choices?: string[];
  imageUrl?: string;
  imageRegion?: NormalizedImageRegion;
  imageSearchQuery?: string;
}

export interface ExtractedMenuCategory {
  name: string;
  emoji?: string;
  subtitle?: string;
  items: ExtractedMenuItem[];
}

export interface ExtractedMenuSocial {
  instagram?: string;
  facebook?: string;
  tiktok?: string;
  whatsapp?: string;
}

export interface ExtractedMenuResult {
  restaurantName: string;
  tagline: string;
  aboutText: string;
  currency: string;
  projectType: string;
  brandColor: string;
  cuisineTags: string[];
  phoneDetected: string;
  prepTime: string;
  deliveryTime: string;
  taxNote: string;
  social: ExtractedMenuSocial;
  extractedLogoUrl?: string;
  extractedCoverUrls?: string[];
  logoRegion?: NormalizedImageRegion;
  coverRegion?: NormalizedImageRegion;
  categories: ExtractedMenuCategory[];
}

export class MenuImporterError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'MenuImporterError';
    this.statusCode = statusCode;
  }
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ALLOWED_PROJECT_TYPES = new Set([
  'restaurant',
  'cafe',
  'sweets',
  'store',
  'market',
  'other',
]);



function parseDataUrlOrBase64(img: InputMenuImage): { data: string; mimeType: string } {
  const raw = String(img.dataBase64 || '').trim();
  const dataUrlMatch = /^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/s.exec(raw);
  const rawMime = String(dataUrlMatch ? dataUrlMatch[1] : img.mimeType || 'image/jpeg')
    .trim()
    .toLowerCase();
  const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new MenuImporterError(
      `صيغة الصورة غير مدعومة (${mimeType}). يرجى استخدام صور JPG أو PNG أو WebP.`,
      400
    );
  }
  const base64Data = (dataUrlMatch ? dataUrlMatch[2] : raw).replace(/\s+/g, '');
  if (!base64Data) {
    throw new MenuImporterError('إحدى الصور المرفقة فارغة أو غير صالحة.', 400);
  }
  if (base64Data.length > 11_000_000) {
    throw new MenuImporterError('حجم إحدى الصور كبير جداً (الحد الأقصى 8 ميجابايت لكل صورة).', 400);
  }
  return { data: base64Data, mimeType };
}

function toSafeNumber(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100) / 100;
}

function sanitizeRegion(raw: unknown, imageCount: number): NormalizedImageRegion | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const imageIndex = Math.trunc(Number(r.imageIndex));
  const ymin = Math.round(Number(r.ymin));
  const xmin = Math.round(Number(r.xmin));
  const ymax = Math.round(Number(r.ymax));
  const xmax = Math.round(Number(r.xmax));

  if (!Number.isFinite(imageIndex) || imageIndex < 0 || imageIndex >= imageCount) return undefined;
  if (![ymin, xmin, ymax, xmax].every((n) => Number.isFinite(n))) return undefined;

  const cymin = Math.max(0, Math.min(990, ymin));
  const cxmin = Math.max(0, Math.min(990, xmin));
  const cymax = Math.max(cymin + 20, Math.min(1000, ymax));
  const cxmax = Math.max(cxmin + 20, Math.min(1000, xmax));

  if (cymax - cymin < 20 || cxmax - cxmin < 20) return undefined;
  // Ignore degenerate full-page box if almost 100% of image was marked as small region
  return {
    imageIndex,
    ymin: cymin,
    xmin: cxmin,
    ymax: cymax,
    xmax: cxmax,
  };
}

function sanitizeHexColor(raw: unknown): string {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return '#059669';
}

function sanitizeSafeHttpUrl(raw: unknown, allowedSet?: Set<string>): string | undefined {
  const str = String(raw || '').trim();
  if (!str || str.length > 1000) return undefined;
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    const normalized = parsed.toString();
    if (allowedSet && allowedSet.size > 0 && !allowedSet.has(normalized) && !allowedSet.has(str)) {
      return undefined;
    }
    return normalized;
  } catch {
    return undefined;
  }
}

function normalizeArabicCategoryText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[ى]/g, 'ي')
    .replace(/[ة]/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAnyKeyword(text: string, keywords: string[]): boolean {
  return keywords.some((kw) => {
    const cleanKw = normalizeArabicCategoryText(kw);
    if (!cleanKw) return false;
    const escaped = cleanKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (/^[a-z0-9\s-]+$/i.test(cleanKw)) {
      return new RegExp(`(?:^|[^a-z0-9])${escaped}s?(?:$|[^a-z0-9])`, 'i').test(text);
    }
    const exactShortArabic = cleanKw.length <= 3;
    const prefix = `(?:^|[\\s/\\-_+&()،,])(?:و)?(?:ال)?${escaped}`;
    const pattern = exactShortArabic ? `${prefix}(?:$|[\\s/\\-_+&()،,])` : prefix;
    return new RegExp(pattern, 'i').test(text);
  });
}

export function getMenuCategorySortRank(categoryName: string): number {
  const text = normalizeArabicCategoryText(categoryName);
  if (!text) return 50;

  // 1. Drinks & Beverages — always at the very end (Rank 90)
  if (
    includesAnyKeyword(text, [
      'مشروبات',
      'المشروبات',
      'عصائر',
      'عصير',
      'غازيه',
      'قهوه',
      'كوفي',
      'شاي',
      'ميلك شيك',
      'سموذي',
      'موهيتو',
      'موكا',
      'لاتيه',
      'اسبريسو',
      'كابتشينو',
      'فرابتشينو',
      'مياه',
      'ماء',
      'بيبسي',
      'كولا',
      'drink',
      'beverage',
      'juice',
      'coffee',
      'tea',
      'milkshake',
      'smoothie',
      'mojito',
      'soda',
      'soft drink',
      'mocktail',
      'water',
    ])
  ) {
    return 90;
  }

  // 2. Extras, Add-ons & Sauces — right before Drinks (Rank 80)
  if (
    includesAnyKeyword(text, [
      'اضافات',
      'الاضافات',
      'اضافه',
      'صوص',
      'صوصات',
      'الصوصات',
      'صلصه',
      'صلصات',
      'تغميس',
      'مخللات',
      'خيارات اضافيه',
      'extra',
      'extras',
      'add-on',
      'addon',
      'addons',
      'sauce',
      'sauces',
      'dip',
      'dips',
      'topping',
      'condiment',
    ])
  ) {
    return 80;
  }

  // 3. Hot Appetizers, Fries & Finger Sides — before Extras (Rank 70)
  const hasAppetizerWord = includesAnyKeyword(text, ['مقبلات', 'مقبل', 'مازه', 'مزات', 'appetizer', 'starter', 'mezze']);
  const hasHotOrFryWord = includesAnyKeyword(text, [
    'ساخن',
    'حار',
    'مقلي',
    'مقليات',
    'مقالي',
    'بطاطا',
    'بطاطس',
    'فرايز',
    'ودجز',
    'اصابع',
    'حلقات',
    'كبه',
    'سمبوس',
    'بورك',
    'ناجتس',
    'ناغتس',
    'تندرز',
    'سناك',
    'جانبي',
    'hot',
    'fried',
    'fries',
    'wedges',
    'nugget',
    'mozzarella stick',
    'onion ring',
    'side dish',
    'sides',
    'snack',
    'finger',
  ]);
  if ((hasAppetizerWord && hasHotOrFryWord) || (!hasAppetizerWord && includesAnyKeyword(text, [
    'مقبلات ساخن',
    'مقليات',
    'مقالي',
    'بطاطا',
    'بطاطس',
    'فرايز',
    'ودجز',
    'اصابع جبن',
    'حلقات بصل',
    'اطباق جانبيه',
    'اصناف جانبيه',
    'جانبيه',
    'مقرمشات جانبيه',
    'hot appetizer',
    'hot starter',
    'hot mezze',
    'fries',
    'side dish',
    'sides',
    'finger food',
  ]))) {
    return 70;
  }

  // 4. Cold Appetizers, Salads & Soups — right before Hot Appetizers (Rank 60)
  if (
    hasAppetizerWord ||
    includesAnyKeyword(text, [
      'سلطه',
      'سلطات',
      'شوربه',
      'شوربات',
      'حساء',
      'حمص',
      'متبل',
      'تبوله',
      'فتوش',
      'salad',
      'soup',
    ])
  ) {
    return 60;
  }

  // 5. Desserts & Sweets (Rank 45)
  if (
    includesAnyKeyword(text, [
      'حلويات',
      'حلي',
      'حلا',
      'كيك',
      'وافل',
      'كريب',
      'بانكيك',
      'بان كيك',
      'بقلاوه',
      'كنافه',
      'بوظه',
      'ايس كريم',
      'موطه',
      'دونات',
      'تشيز كيك',
      'تيراميسو',
      'dessert',
      'sweet',
      'cake',
      'waffle',
      'crepe',
      'pancake',
      'ice cream',
      'gelato',
    ])
  ) {
    return 45;
  }

  // 6. Signature Main Dishes at the VERY TOP (Ranks 8..22)
  if (
    includesAnyKeyword(text, [
      'عروض',
      'عرض',
      'اكثر مبيعا',
      'الاكثر',
      'مميز',
      'بوكس',
      'كومبو',
      'offer',
      'best seller',
      'special',
      'combo',
      'box',
      'deal',
    ])
  ) {
    return 8;
  }

  if (includesAnyKeyword(text, ['برجر', 'برغر', 'همبرجر', 'همبرغر', 'سماش', 'burger', 'smash'])) {
    return 10;
  }

  if (
    includesAnyKeyword(text, [
      'ريزو',
      'ريسو',
      'كرسبي',
      'كريسبي',
      'ستربس',
      'زنجر',
      'بروستد',
      'كنتاكي',
      'rizo',
      'risotto',
      'crispy',
      'zinger',
      'broasted',
      'strips',
    ])
  ) {
    return 12;
  }

  if (
    includesAnyKeyword(text, [
      'بيتزا',
      'بتزا',
      'بيزا',
      'بيتسا',
      'كالزوني',
      'فطائر',
      'فطاير',
      'مناقيش',
      'معجنات',
      'pizza',
      'calzone',
      'fatayer',
      'pie',
    ])
  ) {
    return 14;
  }

  if (
    includesAnyKeyword(text, [
      'اطباق رئيسيه',
      'الاطباق الرئيسيه',
      'وجبات رئيسيه',
      'وجبات',
      'مشاوي',
      'مشويات',
      'كباب',
      'تكه',
      'ستيك',
      'لحوم',
      'غربي',
      'شرقي',
      'عراقي',
      'مندي',
      'برياني',
      'قوزي',
      'كبسه',
      'دجاج',
      'سمك',
      'اسماك',
      'بحريه',
      'باستا',
      'معكرونه',
      'سباغيتي',
      'نودلز',
      'تاكو',
      'فاهيتا',
      'كاساديا',
      'ريوق',
      'فطور',
      'main',
      'grill',
      'kebab',
      'steak',
      'pasta',
      'meal',
      'platter',
      'seafood',
      'chicken',
      'beef',
      'rice',
      'biryani',
      'mandi',
    ])
  ) {
    return 16;
  }

  if (
    includesAnyKeyword(text, [
      'شاورما',
      'شاورمه',
      'كص',
      'قص',
      'صاج',
      'سندويش',
      'ساندويش',
      'سندويتش',
      'ساندويتش',
      'سندويجات',
      'لفات',
      'راب',
      'توست',
      'هوت دوغ',
      'كلوب',
      'shawarma',
      'gyro',
      'sandwich',
      'wrap',
      'saj',
      'sub',
      'hotdog',
    ])
  ) {
    return 18;
  }

  // Other unrecognized food categories sit after main categories & before desserts/appetizers/extras/drinks
  return 26;
}

export function sortMenuCategoriesByImportance<T extends { name: string }>(categories: T[]): T[] {
  return categories
    .map((cat, index) => ({
      cat,
      index,
      rank: getMenuCategorySortRank(cat.name),
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.cat);
}

function sanitizeExtractedMenu(
  raw: unknown,
  fallbackCurrency: string,
  fallbackName: string,
  fallbackProjectType: string,
  imageCount: number,
  allowRegions: boolean,
  allowedUrlSet?: Set<string>
): ExtractedMenuResult {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const restaurantName = String(obj.restaurantName || fallbackName || '').trim();
  const tagline = String(obj.tagline || '').trim();
  const aboutText = String(obj.aboutText || '').trim();
  const currency = String(obj.currency || fallbackCurrency || 'د.ع').trim() || 'د.ع';
  const rawType = String(obj.projectType || fallbackProjectType || 'restaurant')
    .trim()
    .toLowerCase();
  const projectType = ALLOWED_PROJECT_TYPES.has(rawType) ? rawType : 'restaurant';
  const brandColor = sanitizeHexColor(obj.brandColor);
  const cuisineTags = Array.isArray(obj.cuisineTags)
    ? obj.cuisineTags.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 8)
    : [];
  const phoneDetected = String(obj.phoneDetected || '').trim();
  const prepTime = String(obj.prepTime || '').trim();
  const deliveryTime = String(obj.deliveryTime || '').trim();
  const taxNote = String(obj.taxNote || '').trim();

  const rawSocial = obj.social && typeof obj.social === 'object' ? (obj.social as Record<string, unknown>) : {};
  const social: ExtractedMenuSocial = {
    ...(rawSocial.instagram ? { instagram: String(rawSocial.instagram).trim() } : {}),
    ...(rawSocial.facebook ? { facebook: String(rawSocial.facebook).trim() } : {}),
    ...(rawSocial.tiktok ? { tiktok: String(rawSocial.tiktok).trim() } : {}),
    ...(rawSocial.whatsapp ? { whatsapp: String(rawSocial.whatsapp).trim() } : {}),
  };

  const extractedLogoUrl = sanitizeSafeHttpUrl(obj.extractedLogoUrl, allowedUrlSet);
  const extractedCoverUrlsRaw = Array.isArray(obj.extractedCoverUrls) ? obj.extractedCoverUrls : [];
  const extractedCoverUrls = Array.from(
    new Set(
      extractedCoverUrlsRaw
        .map((u) => sanitizeSafeHttpUrl(u, allowedUrlSet))
        .filter((u): u is string => Boolean(u))
    )
  ).slice(0, 5);

  const logoRegion = allowRegions ? sanitizeRegion(obj.logoRegion, imageCount) : undefined;
  const coverRegion = allowRegions ? sanitizeRegion(obj.coverRegion, imageCount) : undefined;

  const rawCats = Array.isArray(obj.categories) ? obj.categories : [];
  const categories: ExtractedMenuCategory[] = [];

  for (const catRaw of rawCats) {
    if (!catRaw || typeof catRaw !== 'object') continue;
    const c = catRaw as Record<string, unknown>;
    const catName = String(c.name || '').trim();
    if (!catName) continue;

    const rawItems = Array.isArray(c.items) ? c.items : [];
    const items: ExtractedMenuItem[] = [];

    for (const itemRaw of rawItems) {
      if (!itemRaw || typeof itemRaw !== 'object') continue;
      const it = itemRaw as Record<string, unknown>;
      const itemName = String(it.name || '').trim();
      if (!itemName) continue;

      const sizes: ExtractedMenuSize[] = Array.isArray(it.sizes)
        ? it.sizes
            .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
            .map((s) => ({
              name: String(s.name || '').trim(),
              price: toSafeNumber(s.price),
              ...(s.calories ? { calories: String(s.calories).trim() } : {}),
            }))
            .filter((s) => s.name.length > 0)
        : [];

      const extras: ExtractedMenuExtra[] = Array.isArray(it.extras)
        ? it.extras
            .filter((ex): ex is Record<string, unknown> => Boolean(ex && typeof ex === 'object'))
            .map((ex) => ({
              name: String(ex.name || '').trim(),
              price: toSafeNumber(ex.price),
            }))
            .filter((ex) => ex.name.length > 0)
        : [];

      const choices: string[] = Array.isArray(it.choices)
        ? it.choices.map((ch) => String(ch || '').trim()).filter(Boolean)
        : [];

      let price = toSafeNumber(it.price);
      if (price === 0 && sizes.length > 0) {
        const minSizePrice = Math.min(...sizes.map((s) => s.price).filter((p) => p > 0));
        if (Number.isFinite(minSizePrice) && minSizePrice > 0) {
          price = minSizePrice;
        }
      }

      const beforePrice = toSafeNumber(it.beforePrice);
      const description = String(it.description || '').trim();
      const calories = String(it.calories || '').trim();
      const imageUrl = sanitizeSafeHttpUrl(it.imageUrl, allowedUrlSet);
      const imageRegion = allowRegions ? sanitizeRegion(it.imageRegion, imageCount) : undefined;
      const imageSearchQuery = String(it.imageSearchQuery || '').trim().slice(0, 80);

      items.push({
        name: itemName,
        ...(description ? { description } : {}),
        price,
        ...(beforePrice > price && price > 0 ? { beforePrice } : {}),
        ...(calories ? { calories } : {}),
        ...(imageUrl ? { imageUrl } : {}),
        ...(sizes.length > 0 ? { sizes } : {}),
        ...(extras.length > 0 ? { extras } : {}),
        ...(choices.length > 0 ? { choices } : {}),
        ...(imageRegion ? { imageRegion } : {}),
        ...(imageSearchQuery ? { imageSearchQuery } : {}),
      });
    }

    if (items.length > 0) {
      const emoji = String(c.emoji || '🍽️').trim() || '🍽️';
      const subtitle = String(c.subtitle || '').trim();
      categories.push({
        name: catName,
        emoji,
        ...(subtitle ? { subtitle } : {}),
        items,
      });
    }
  }

  const orderedCategories = sortMenuCategoriesByImportance(categories);

  return {
    restaurantName,
    tagline,
    aboutText,
    currency,
    projectType,
    brandColor,
    cuisineTags,
    phoneDetected,
    prepTime,
    deliveryTime,
    taxNote,
    social,
    ...(extractedLogoUrl ? { extractedLogoUrl } : {}),
    ...(extractedCoverUrls.length > 0 ? { extractedCoverUrls } : {}),
    ...(logoRegion ? { logoRegion } : {}),
    ...(coverRegion ? { coverRegion } : {}),
    categories: orderedCategories,
  };
}

function classifyGeminiError(err: unknown): MenuImporterError {
  if (err instanceof MenuImporterError) return err;
  if (err instanceof GeminiMissingKeyError) {
    return new MenuImporterError(
      'مفاتيح الذكاء الاصطناعي (GEMINI_API_KEYS1 / GEMINI_API_KEYS2 / GEMINI_API_KEYS3) غير مضافة حالياً على الخادم.',
      400
    );
  }
  const msg = err instanceof Error ? err.message : String(err || 'Unknown Gemini API error');
  const lower = msg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return new MenuImporterError(
      'جميع مفاتيح الذكاء الاصطناعي المضافة حالياً غير صالحة أو لا تملك الصلاحية المطلوبة.',
      403
    );
  }
  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new MenuImporterError(
      'تم تجاوز حد الاستخدام المؤقت لجميع المفاتيح المتاحة. يرجى المحاولة بعد قليل.',
      429
    );
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return new MenuImporterError('تعذر الوصول إلى نموذج التحليل المطلوب حالياً.', 502);
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return new MenuImporterError(
      'خادم الذكاء الاصطناعي يواجه ضغطاً مؤقتاً حالياً، يرجى المحاولة مرة أخرى بعد قليل.',
      503
    );
  }
  return new MenuImporterError(`فشل تحليل صور المنيو: ${msg}`, 500);
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('unavailable') ||
        msg.includes('timeout') ||
        msg.includes('econnreset');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 800 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export async function extractMenuFromImagesWithGemini(params: {
  images: InputMenuImage[];
  restaurantNameHint?: string;
  currencyHint?: string;
  projectTypeHint?: string;
  extraNotes?: string;
  generateMissingDescriptions?: boolean;
  detectImages?: boolean;
  allowEmptyCategories?: boolean;
}): Promise<ExtractedMenuResult> {
  const images = Array.isArray(params.images) ? params.images : [];
  if (images.length === 0) {
    throw new MenuImporterError('يرجى إرفاق صورة واحدة على الأقل للمنيو.', 400);
  }
  if (images.length > 50) {
    throw new MenuImporterError('الحد الأقصى للتحليل في الدفعة الواحدة هو 50 صورة.', 400);
  }

  const imageParts = images.map((img) => {
    const parsed = parseDataUrlOrBase64(img);
    return {
      inlineData: {
        mimeType: parsed.mimeType,
        data: parsed.data,
      },
    };
  });

  const nameHint = String(params.restaurantNameHint || '').trim();
  const currencyHint = String(params.currencyHint || 'د.ع').trim() || 'د.ع';
  const projectTypeHint = String(params.projectTypeHint || 'restaurant').trim() || 'restaurant';
  const extraNotes = String(params.extraNotes || '').trim();
  const generateMissingDescriptions = params.generateMissingDescriptions !== false;
  const detectImages = params.detectImages !== false;

  const systemInstruction = `You are a precision menu digitization expert for restaurants, cafes, bakeries, and stores.
Analyze ALL attached menu images (indexed 0 to ${images.length - 1} in order) carefully and extract a complete, well-organized digital menu + brand identity as structured JSON.
Rules:
1. Extract EVERY category and EVERY item visible across all uploaded pages/photos. Merge items into the same category if a category spans across multiple images.
2. Preserve item names, sizes, extras, and choices accurately in the language shown on the menu (Arabic, Kurdish, English, or bilingual if printed).
3. ${
    generateMissingDescriptions
      ? 'If a dish has an explicit description/ingredients on the menu, copy it accurately. If an item has NO printed description, write a brief, appetizing 4-10 word description in Arabic matching the dish.'
      : 'Copy item descriptions only if printed on the menu; leave empty otherwise.'
  }
4. Assign a fitting single food/beverage/product emoji for each category.
5. Prices must be numeric. Keep printed numbers as shown (e.g. "12,000" -> 12000, "12.50" -> 12.5, "12" -> 12) unless extra notes say otherwise.
6. If an item has multiple sizes/variants with different prices (e.g. صغير/وسط/كبير, سنجل/دبل, S/M/L), populate "sizes" and set base "price" to the lowest/first size price.
7. Put paid add-ons in "extras" and free choices in "choices". Put old crossed-out prices in "beforePrice".
8. Brand & Profile extraction:
   - Detect "restaurantName", "tagline", "aboutText" (short welcoming 1-sentence bio for the venue), "currency", "projectType" (restaurant | cafe | sweets | store | market | other), "brandColor" (primary hex color #RRGGBB matching the menu theme/logo), "cuisineTags" (up to 6 short tags), "phoneDetected", "prepTime", "deliveryTime", "taxNote", and any printed "social" handles/URLs.
9. ${
    detectImages
      ? `Visual region cropping (coordinates on 0-1000 normalized scale per imageIndex):
   - "logoRegion": If a visible brand logo/emblem appears on any image, provide { imageIndex, ymin, xmin, ymax, xmax } tightly bounding the logo.
   - "coverRegion": Pick the most visually appealing food banner, header photo, or dish photo across the images for a wide storefront cover banner { imageIndex, ymin, xmin, ymax, xmax }.
   - Item "imageRegion": If an item has a distinct food photograph printed next to/above it on the menu page, provide { imageIndex, ymin, xmin, ymax, xmax } tightly framing ONLY that dish photo (do NOT include text/prices inside imageRegion). Omit imageRegion for text-only items.`
      : 'Omit logoRegion, coverRegion, and item imageRegion.'
  }
10. For every item, also provide a concise 2-4 word English visual search phrase in "imageSearchQuery" describing the dish/drink/product (e.g. "double smash cheeseburger", "chicken shawarma wrap", "iced spanish latte") so missing photos can be looked up accurately.
11. Order the "categories" array starting with signature/main dishes at the top (e.g. Offers, Burgers, Rizo/Crispy, Pizza, Grills, Main Meals, Shawarma/Sandwiches), followed by desserts/other sections, and ending with Appetizers, Hot Appetizers, Extras/Sauces, and finally Drinks/Beverages at the very bottom.
12. Never invent fake dishes or prices that are not present in the images.`;

  const userPrompt = [
    `حلل صور المنيو المرفقة (${images.length} صورة، مفهرسة من 0 إلى ${images.length - 1}) واستخرج الهوية الكاملة للمشروع والمنيو الإلكتروني المنظم بالكامل.`,
    nameHint ? `اسم المشروع المتوقع: ${nameHint}` : '',
    `العملة الافتراضية: ${currencyHint}`,
    `نوع النشاط المقترح: ${projectTypeHint}`,
    extraNotes ? `ملاحظات إضافية من الإدارة: ${extraNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const regionSchema = {
    type: Type.OBJECT,
    properties: {
      imageIndex: { type: Type.INTEGER, description: '0-based index of the uploaded image.' },
      ymin: { type: Type.INTEGER, description: 'Top coordinate 0..1000.' },
      xmin: { type: Type.INTEGER, description: 'Left coordinate 0..1000.' },
      ymax: { type: Type.INTEGER, description: 'Bottom coordinate 0..1000.' },
      xmax: { type: Type.INTEGER, description: 'Right coordinate 0..1000.' },
    },
    required: ['imageIndex', 'ymin', 'xmin', 'ymax', 'xmax'],
  };

  try {
    return await executeWithGeminiRotation(
      async (ai) => {
        const response = await withRetry(
          () =>
            ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: {
                parts: [...imageParts, { text: userPrompt }],
              },
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  restaurantName: { type: Type.STRING },
                  tagline: { type: Type.STRING },
                  aboutText: { type: Type.STRING },
                  currency: { type: Type.STRING },
                  projectType: { type: Type.STRING },
                  brandColor: { type: Type.STRING },
                  cuisineTags: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  phoneDetected: { type: Type.STRING },
                  prepTime: { type: Type.STRING },
                  deliveryTime: { type: Type.STRING },
                  taxNote: { type: Type.STRING },
                  social: {
                    type: Type.OBJECT,
                    properties: {
                      instagram: { type: Type.STRING },
                      facebook: { type: Type.STRING },
                      tiktok: { type: Type.STRING },
                      whatsapp: { type: Type.STRING },
                    },
                  },
                  ...(detectImages ? { logoRegion: regionSchema, coverRegion: regionSchema } : {}),
                  categories: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        emoji: { type: Type.STRING },
                        subtitle: { type: Type.STRING },
                        items: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              name: { type: Type.STRING },
                              description: { type: Type.STRING },
                              price: { type: Type.NUMBER },
                              beforePrice: { type: Type.NUMBER },
                              calories: { type: Type.STRING },
                              imageSearchQuery: { type: Type.STRING },
                              ...(detectImages ? { imageRegion: regionSchema } : {}),
                              sizes: {
                                type: Type.ARRAY,
                                items: {
                                  type: Type.OBJECT,
                                  properties: {
                                    name: { type: Type.STRING },
                                    price: { type: Type.NUMBER },
                                    calories: { type: Type.STRING },
                                  },
                                  required: ['name', 'price'],
                                },
                              },
                              extras: {
                                type: Type.ARRAY,
                                items: {
                                  type: Type.OBJECT,
                                  properties: {
                                    name: { type: Type.STRING },
                                    price: { type: Type.NUMBER },
                                  },
                                  required: ['name', 'price'],
                                },
                              },
                              choices: {
                                type: Type.ARRAY,
                                items: { type: Type.STRING },
                              },
                            },
                            required: ['name', 'price'],
                          },
                        },
                      },
                      required: ['name', 'items'],
                    },
                  },
                },
                required: ['categories'],
              },
            },
          })
        );

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          throw new MenuImporterError(
            'لم يُرجع الذكاء الاصطناعي بيانات للمنيو. تأكد من وضوح الصور وحاول مرة أخرى.',
            502
          );
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
          if (!jsonMatch) {
            throw new MenuImporterError('تعذر قراءة استجابة الذكاء الاصطناعي بصيغة JSON صالحة.', 502);
          }
          parsed = JSON.parse(jsonMatch[0]);
        }

        const sanitized = sanitizeExtractedMenu(
          parsed,
          currencyHint,
          nameHint,
          projectTypeHint,
          images.length,
          detectImages
        );
        if (sanitized.categories.length === 0 && !params.allowEmptyCategories) {
          throw new MenuImporterError(
            'لم يتم العثور على أقسام أو أصناف واضحة داخل الصور المرفقة. يرجى التأكد من وضوح النص والأسعار.',
            422
          );
        }
        return sanitized;
      },
      {
        shouldAbortOnError: (err) =>
          err instanceof MenuImporterError && (err.statusCode === 400 || err.statusCode === 422),
        onKeyFailure: (err, meta) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(
            `[MenuImporter] Key slot ${meta.slot} (${meta.attempt}/${meta.total}) failed, trying fallback if available:`,
            msg.slice(0, 160)
          );
        },
      }
    );
  } catch (err: unknown) {
    throw classifyGeminiError(err);
  }
}

const MAX_URL_FETCH_BYTES = 3.5 * 1024 * 1024;
const URL_FETCH_TIMEOUT_MS = 15000;
const MAX_URL_REDIRECTS = 4;

interface UrlImageCandidate {
  url: string;
  hint: string;
  role?: 'og' | 'icon' | 'img';
}

function decodeHtmlEntitiesQuick(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function readAttrFromTag(tag: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\\\`]+))`, 'i');
  const m = re.exec(tag);
  return decodeHtmlEntitiesQuick(String(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim());
}

function isUsefulCandidateImageUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (!/^https?:\/\//i.test(lower)) return false;
  if (
    lower.includes('.svg') ||
    lower.includes('1x1') ||
    lower.includes('pixel.') ||
    lower.includes('spacer') ||
    lower.includes('doubleclick') ||
    lower.includes('facebook.com/tr') ||
    lower.includes('googletagmanager') ||
    lower.includes('analytics')
  ) {
    return false;
  }
  return true;
}

function extractHtmlSignals(html: string, baseUrl: string) {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const pageTitle = decodeHtmlEntitiesQuick((titleMatch?.[1] || '').replace(/\s+/g, ' ').trim());

  const metaParts: string[] = [];
  const candidateMap = new Map<string, UrlImageCandidate>();
  const addCandidate = (rawSrc: string, hint: string, role: UrlImageCandidate['role'] = 'img') => {
    const cleaned = decodeHtmlEntitiesQuick(String(rawSrc || '').trim());
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('javascript:')) return;
    try {
      const resolved = new URL(cleaned, baseUrl).toString();
      if (!isUsefulCandidateImageUrl(resolved)) return;
      if (!candidateMap.has(resolved)) {
        candidateMap.set(resolved, { url: resolved, hint: hint.slice(0, 120), role });
      }
    } catch {
      // ignore invalid URL
    }
  };

  for (const tagMatch of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = tagMatch[0];
    const name = (readAttrFromTag(tag, 'name') || readAttrFromTag(tag, 'property')).toLowerCase();
    const content = readAttrFromTag(tag, 'content');
    if (!name || !content) continue;
    if (
      name === 'description' ||
      name === 'og:title' ||
      name === 'og:description' ||
      name === 'og:site_name' ||
      name === 'theme-color'
    ) {
      metaParts.push(`${name}: ${content}`);
    } else if (name === 'og:image' || name === 'twitter:image' || name === 'twitter:image:src') {
      addCandidate(content, `${name}`, 'og');
    }
  }

  for (const tagMatch of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = tagMatch[0];
    const rel = readAttrFromTag(tag, 'rel').toLowerCase();
    const href = readAttrFromTag(tag, 'href');
    if (href && (rel.includes('icon') || rel.includes('apple-touch-icon'))) {
      addCandidate(href, `site-icon (${rel})`, 'icon');
    }
  }

  for (const imgMatch of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = imgMatch[0];
    const src =
      readAttrFromTag(tag, 'src') ||
      readAttrFromTag(tag, 'data-src') ||
      readAttrFromTag(tag, 'data-lazy-src') ||
      readAttrFromTag(tag, 'data-original');
    const srcset = readAttrFromTag(tag, 'srcset') || readAttrFromTag(tag, 'data-srcset');
    const chosenSrc =
      src ||
      (srcset
        ? srcset
            .split(',')
            .map((part) => part.trim().split(/\s+/)[0])
            .filter(Boolean)
            .pop() || ''
        : '');
    if (!chosenSrc) continue;
    const alt = readAttrFromTag(tag, 'alt') || readAttrFromTag(tag, 'title') || '';
    addCandidate(chosenSrc, alt || 'menu-image', 'img');
  }

  for (const bgMatch of html.matchAll(/background-image\s*:\s*url\(\s*(['"]?)(https?:\/\/[^'")\s]+|\/[^'")\s]+)\1\s*\)/gi)) {
    addCandidate(bgMatch[2], 'background-banner', 'img');
  }

  const jsonLdBlocks: string[] = [];
  let jsonLdLen = 0;
  for (const ldMatch of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const chunk = (ldMatch[1] || '').trim();
    if (!chunk || jsonLdLen > 16000) continue;
    // Also extract image URLs embedded in JSON-LD
    for (const urlHit of chunk.matchAll(/"https?:\/\/[^"\s]+\.(?:jpg|jpeg|png|webp)(?:\?[^"\s]*)?"/gi)) {
      addCandidate(urlHit[0].slice(1, -1), 'json-ld image', 'img');
    }
    const trimmedChunk = chunk.slice(0, 6000);
    jsonLdBlocks.push(trimmedChunk);
    jsonLdLen += trimmedChunk.length;
  }

  const socialLinks = new Set<string>();
  for (const linkMatch of html.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi)) {
    const href = decodeHtmlEntitiesQuick(String(linkMatch[1] ?? linkMatch[2] ?? '').trim());
    if (!href) continue;
    const lower = href.toLowerCase();
    if (
      lower.includes('instagram.com/') ||
      lower.includes('facebook.com/') ||
      lower.includes('tiktok.com/') ||
      lower.includes('wa.me/') ||
      lower.includes('api.whatsapp.com/') ||
      lower.startsWith('tel:')
    ) {
      socialLinks.add(href.slice(0, 240));
    }
  }

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|br)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const visibleText = decodeHtmlEntitiesQuick(stripped)
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, 30000);

  return {
    pageTitle,
    metaParts,
    candidates: Array.from(candidateMap.values()).slice(0, 90),
    jsonLdBlocks,
    socialLinks: Array.from(socialLinks).slice(0, 12),
    visibleText,
  };
}

export async function extractMenuFromUrlWithGemini(params: {
  url: string;
  restaurantNameHint?: string;
  currencyHint?: string;
  projectTypeHint?: string;
  extraNotes?: string;
  generateMissingDescriptions?: boolean;
}): Promise<ExtractedMenuResult> {
  const rawInput = String(params.url || '').trim();
  if (!rawInput) {
    throw new MenuImporterError('يرجى إدخال رابط المنيو المطلوب.', 400);
  }

  const normalizedInput = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawInput)
    ? rawInput
    : `https://${rawInput}`;

  let currentUrl: URL;
  try {
    currentUrl = await assertSafeExternalHttpUrl(normalizedInput);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Invalid URL';
    throw new MenuImporterError(`رابط المنيو غير صالح أو غير مسموح: ${msg}`, 400);
  }

  let response: Response | null = null;
  try {
    for (let hop = 0; hop <= MAX_URL_REDIRECTS; hop += 1) {
      response = await fetch(currentUrl.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(URL_FETCH_TIMEOUT_MS),
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 13; MenuPlusFetcher/1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/json,image/*;q=0.9,*/*;q=0.5',
          'Accept-Language': 'ar,en;q=0.9',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === MAX_URL_REDIRECTS) {
          throw new MenuImporterError('تجاوز الرابط الحد الأقصى لإعادة التوجيه.', 400);
        }
        const resolved = new URL(location, currentUrl).toString();
        currentUrl = await assertSafeExternalHttpUrl(resolved);
        continue;
      }
      break;
    }
  } catch (err: unknown) {
    if (err instanceof MenuImporterError) throw err;
    throw new MenuImporterError(
      'تعذر الاتصال بالرابط المحدد أو انتهت مهلة الاستجابة. تأكد من أن الرابط متاح للعموم.',
      502
    );
  }

  if (!response || !response.ok) {
    throw new MenuImporterError(
      `فشل جلب صفحة المنيو (رمز الحالة: ${response?.status || 502}).`,
      502
    );
  }

  const contentType = (response.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_URL_FETCH_BYTES) {
    throw new MenuImporterError('حجم الصفحة أكبر من الحد المسموح به.', 413);
  }

  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.byteLength === 0) {
    throw new MenuImporterError('أرجع الرابط صفحة فارغة بدون محتوى.', 422);
  }
  if (buf.byteLength > MAX_URL_FETCH_BYTES) {
    throw new MenuImporterError('حجم الصفحة أكبر من الحد المسموح به.', 413);
  }

  // Direct menu image URL support
  if (contentType.startsWith('image/') && !contentType.includes('svg')) {
    return extractMenuFromImagesWithGemini({
      images: [
        {
          dataBase64: buf.toString('base64'),
          mimeType: contentType === 'image/jpg' ? 'image/jpeg' : contentType,
          name: 'menu-from-url',
        },
      ],
      restaurantNameHint: params.restaurantNameHint,
      currencyHint: params.currencyHint,
      projectTypeHint: params.projectTypeHint,
      extraNotes: params.extraNotes,
      generateMissingDescriptions: params.generateMissingDescriptions,
      detectImages: true,
    });
  }

  const rawTextBody = buf.toString('utf8');
  const isJsonBody =
    contentType.includes('json') ||
    (rawTextBody.trim().startsWith('{') && !rawTextBody.trim().startsWith('<'));

  const nameHint = String(params.restaurantNameHint || '').trim();
  const currencyHint = String(params.currencyHint || 'د.ع').trim() || 'د.ع';
  const projectTypeHint = String(params.projectTypeHint || 'restaurant').trim() || 'restaurant';
  const extraNotes = String(params.extraNotes || '').trim();
  const generateMissingDescriptions = params.generateMissingDescriptions !== false;

  const allowedUrlSet = new Set<string>();
  let promptPayload = '';

  if (isJsonBody) {
    for (const urlHit of rawTextBody.matchAll(/"(https?:\/\/[^"\s]+\.(?:jpg|jpeg|png|webp|gif)(?:\?[^"\s]*)?)"/gi)) {
      if (isUsefulCandidateImageUrl(urlHit[1])) allowedUrlSet.add(urlHit[1]);
    }
    promptPayload = [
      `Source URL: ${currentUrl.toString()}`,
      `Raw JSON Menu Data:\n${rawTextBody.slice(0, 32000)}`,
    ].join('\n\n');
  } else {
    const signals = extractHtmlSignals(rawTextBody, currentUrl.toString());
    for (const c of signals.candidates) {
      allowedUrlSet.add(c.url);
    }

    if (!signals.visibleText && signals.jsonLdBlocks.length === 0 && signals.candidates.length === 0) {
      throw new MenuImporterError(
        'لم يتم العثور على محتوى منيو نصي أو صور واضحة في هذا الرابط (قد يعتمد الموقع كلياً على الحماية أو التفاعل البرمجي). يمكنك رفع صور لقطات الشاشة بدلاً من ذلك.',
        422
      );
    }

    promptPayload = [
      `Source URL: ${currentUrl.toString()}`,
      signals.pageTitle ? `Page Title: ${signals.pageTitle}` : '',
      signals.metaParts.length > 0 ? `Meta Tags:\n${signals.metaParts.join('\n')}` : '',
      signals.socialLinks.length > 0 ? `Detected Social/Contact Links:\n${signals.socialLinks.join('\n')}` : '',
      signals.candidates.length > 0
        ? `Candidate Image URLs from page (index | role | alt/hint | url):\n${signals.candidates
            .map((c, idx) => `${idx + 1}. [${c.role || 'img'}] (${c.hint}) => ${c.url}`)
            .join('\n')}`
        : 'No candidate images detected in HTML.',
      signals.jsonLdBlocks.length > 0 ? `Structured JSON-LD:\n${signals.jsonLdBlocks.join('\n---\n')}` : '',
      signals.visibleText ? `Extracted Page Text:\n${signals.visibleText}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  const systemInstruction = `You are a precision menu scraping and digitization expert for restaurants, cafes, bakeries, and stores.
Analyze the scraped webpage content (HTML text, metadata, JSON-LD, social links, and Candidate Image URLs) and extract the COMPLETE structured digital menu and store brand identity as JSON.
Rules:
1. Extract EVERY visible category and EVERY visible menu item with accurate names, prices, sizes, extras, choices, and descriptions. Do not skip categories.
2. ${
    generateMissingDescriptions
      ? 'Preserve printed item descriptions accurately. If an item lacks a description, write a brief appetizing 4-10 word Arabic description matching the dish.'
      : 'Copy item descriptions only if present on the webpage.'
  }
3. Assign a fitting single emoji per category.
4. Detect "restaurantName", "tagline", "aboutText" (1-sentence welcoming Arabic bio if missing), "currency", "projectType" (restaurant | cafe | sweets | store | market | other), "brandColor" (valid #RRGGBB hex), "cuisineTags" (up to 6), "phoneDetected", "prepTime", "deliveryTime", "taxNote", and "social" (instagram, facebook, tiktok, whatsapp).
5. Image matching rules (CRITICAL):
   - "extractedLogoUrl": Select the exact verbatim URL from the provided Candidate Image URLs that best represents the brand logo or icon. Omit if none fits.
   - "extractedCoverUrls": Select up to 4 exact verbatim URLs from the Candidate Image URLs suitable for wide hero/cover banners.
   - Item "imageUrl": For each item, if one of the provided Candidate Image URLs clearly belongs to that dish/item (by matching alt/hint/filename/context), copy its EXACT verbatim URL into "imageUrl". NEVER invent, modify, or guess URLs — ONLY use verbatim URLs present in the Candidate Image URLs list.
   - Item "imageSearchQuery": ALWAYS provide a concise 2-4 word English visual search phrase describing the dish/drink (e.g. "pepperoni pizza", "beef shawarma", "iced latte") so any missing photos can be retrieved cleanly.
6. Order the "categories" array starting with main signature dishes at the top (e.g. Offers, Burgers, Rizo/Crispy, Pizza, Grills, Main Meals, Shawarma/Sandwiches), followed by desserts/other sections, and ending with Appetizers, Hot Appetizers, Extras/Sauces, and finally Drinks/Beverages at the very bottom.
7. Never fabricate dishes or prices not supported by the webpage content.`;

  const userPrompt = [
    `استخرج المنيو الكامل وهوية المتجر والصور من محتوى رابط المنيو المرفق.`,
    nameHint ? `اسم المشروع المتوقع: ${nameHint}` : '',
    `العملة الافتراضية: ${currencyHint}`,
    `نوع النشاط المقترح: ${projectTypeHint}`,
    extraNotes ? `ملاحظات إضافية: ${extraNotes}` : '',
    '---',
    promptPayload,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    return await executeWithGeminiRotation(
      async (ai) => {
        const responseGen = await withRetry(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: userPrompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  restaurantName: { type: Type.STRING },
                  tagline: { type: Type.STRING },
                  aboutText: { type: Type.STRING },
                  currency: { type: Type.STRING },
                  projectType: { type: Type.STRING },
                  brandColor: { type: Type.STRING },
                  cuisineTags: { type: Type.ARRAY, items: { type: Type.STRING } },
                  phoneDetected: { type: Type.STRING },
                  prepTime: { type: Type.STRING },
                  deliveryTime: { type: Type.STRING },
                  taxNote: { type: Type.STRING },
                  extractedLogoUrl: { type: Type.STRING },
                  extractedCoverUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
                  social: {
                    type: Type.OBJECT,
                    properties: {
                      instagram: { type: Type.STRING },
                      facebook: { type: Type.STRING },
                      tiktok: { type: Type.STRING },
                      whatsapp: { type: Type.STRING },
                    },
                  },
                  categories: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        emoji: { type: Type.STRING },
                        subtitle: { type: Type.STRING },
                        items: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              name: { type: Type.STRING },
                              description: { type: Type.STRING },
                              price: { type: Type.NUMBER },
                              beforePrice: { type: Type.NUMBER },
                              calories: { type: Type.STRING },
                              imageUrl: { type: Type.STRING },
                              imageSearchQuery: { type: Type.STRING },
                              sizes: {
                                type: Type.ARRAY,
                                items: {
                                  type: Type.OBJECT,
                                  properties: {
                                    name: { type: Type.STRING },
                                    price: { type: Type.NUMBER },
                                    calories: { type: Type.STRING },
                                  },
                                  required: ['name', 'price'],
                                },
                              },
                              extras: {
                                type: Type.ARRAY,
                                items: {
                                  type: Type.OBJECT,
                                  properties: {
                                    name: { type: Type.STRING },
                                    price: { type: Type.NUMBER },
                                  },
                                  required: ['name', 'price'],
                                },
                              },
                              choices: { type: Type.ARRAY, items: { type: Type.STRING } },
                            },
                            required: ['name', 'price'],
                          },
                        },
                      },
                      required: ['name', 'items'],
                    },
                  },
                },
                required: ['categories'],
              },
            },
          })
        );

        const rawText = (responseGen.text ?? '').trim();
        if (!rawText) {
          throw new MenuImporterError('لم يُرجع الذكاء الاصطناعي بيانات للمنيو من هذا الرابط.', 502);
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const jsonMatch = /\{[\s\S]*\}/.exec(rawText);
          if (!jsonMatch) {
            throw new MenuImporterError('تعذر قراءة استجابة التحليل بصيغة JSON صالحة.', 502);
          }
          parsed = JSON.parse(jsonMatch[0]);
        }

        const sanitized = sanitizeExtractedMenu(
          parsed,
          currencyHint,
          nameHint || currentUrl.hostname.replace(/^www\./i, ''),
          projectTypeHint,
          0,
          false,
          allowedUrlSet.size > 0 ? allowedUrlSet : undefined
        );

        if (sanitized.categories.length === 0) {
          throw new MenuImporterError(
            'لم يتم العثور على أقسام أو أصناف واضحة في الرابط المحدد. جرب رابط المنيو المباشر أو ارفع صور المنيو.',
            422
          );
        }
        return sanitized;
      },
      {
        shouldAbortOnError: (err) =>
          err instanceof MenuImporterError && (err.statusCode === 400 || err.statusCode === 422),
        onKeyFailure: (err, meta) => {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(
            `[MenuImporterUrl] Key slot ${meta.slot} (${meta.attempt}/${meta.total}) failed:`,
            msg.slice(0, 160)
          );
        },
      }
    );
  } catch (err: unknown) {
    throw classifyGeminiError(err);
  }
}
