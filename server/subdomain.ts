/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import {
  getInternalStoreItem,
  getMemoryStoreSnapshot,
  readPrefixFromStore,
  subscribeStoreChanges,
} from './db/store.ts';
import { requireAdminOrStaff } from './auth.ts';
import { renderUnavailableHtmlPage } from './unavailable-page.ts';

export interface SubdomainRules {
  enabled: boolean;
  baseDomain: string;
  maxLength: number;
  blockedKeywords: string[];
  allowHyphens: boolean;
  /** Shortest name allowed for a NEW link (existing links keep working). */
  minLength?: number;
  /** Days a menu keeps working after its subscription date. */
  expiryGraceDays: number;
  /** Text shown to customers on a menu whose subscription has ended. */
  expiredMenuMessage: string;
}

/** True when the subscription date `e` plus the grace days is before today. */
export function isPastSubscriptionEnd(e: unknown, graceDays = 0): boolean {
  const exp = String(e || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) return false;
  const endMs = Date.parse(`${exp}T00:00:00Z`) + Math.max(0, Math.round(graceDays)) * 86_400_000;
  const today = new Date().toISOString().slice(0, 10);
  return new Date(endMs).toISOString().slice(0, 10) < today;
}

export interface StoreRecord {
  id: string;
  n?: string;
  ow?: string;
  ph?: string;
  planId?: string;
  e?: string;
  a?: number;
  slug?: string;
  subdomain?: string;
  logo?: string;
  coverImages?: string[];
  tagline?: string;
  aboutText?: string;
  language?: string;
  isBranch?: boolean;
  parentRid?: string;
  [key: string]: unknown;
}

export interface PlanRecord {
  id: string;
  n?: string;
  pr?: number;
  featuresMap?: {
    customSlug?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ResolvedSubdomainResult {
  subdomain: string;
  rules: SubdomainRules;
  found: boolean;
  reason?: 'disabled' | 'blocked_keyword' | 'invalid_format' | 'not_found' | 'inactive' | 'expired' | 'unpaid_plan';
  restaurant?: StoreRecord;
  plan?: PlanRecord | null;
  /** Set when the host matched an old custom subdomain kept for backwards compatibility. */
  matchedPreviousSubdomain?: boolean;
}

export const SYSTEM_RESERVED_SUBDOMAINS = new Set([
  'en',
  'www',
  'admin',
  'dev',
  'api',
  'app',
  'mail',
  'smtp',
  'ftp',
  'cpanel',
  'webmail',
  'ns1',
  'ns2',
  'cdn',
  'static',
  'assets',
  'public',
  'dashboard',
  'login',
  'signup',
  'forgot',
  'onboard',
  'billing',
  'support',
  'help',
  'status',
  'menu',
  'home',
  'services',
  'steps',
  'demo',
  'pricing',
  'faq',
  'about',
  'root',
  'localhost',
  'autodiscover',
  'autoconfig',
  'ns',
  'mx',
]);

/** Minimum length of a custom subdomain (e.g. `ab.menuplus.io`). Path slugs keep a 3-char minimum. */
export const SUBDOMAIN_MIN_LENGTH = 2;

/** Lower-cased custom/legacy subdomain values that point at this store (current one first). */
export function collectStoreSubdomainNames(rest: StoreRecord): string[] {
  const names: string[] = [];
  const current = sanitizeSubdomainValue(String(rest.subdomain || ''));
  if (current) names.push(current);
  const previous = Array.isArray(rest.previousSubdomains) ? rest.previousSubdomains : [];
  for (const p of previous) {
    const clean = sanitizeSubdomainValue(String(p || ''));
    if (clean && !names.includes(clean)) names.push(clean);
  }
  return names;
}

/** Another active store already using `clean` as its slug, subdomain or a kept previous subdomain. */
export function findSubdomainConflict(
  restaurants: StoreRecord[],
  clean: string,
  currentRid: string
): StoreRecord | undefined {
  return restaurants.find((r) => {
    if (r.deleted === true || (currentRid && r.id === currentRid)) return false;
    if (sanitizeSubdomainValue(String(r.slug || '')) === clean) return true;
    return collectStoreSubdomainNames(r).includes(clean);
  });
}

/**
 * Custom subdomains are a feature of the all-in-one business plan (`vip`).
 * Admins can switch it on/off per plan with `featuresMap.customSubdomain`.
 */
export function planAllowsCustomSubdomain(rest: StoreRecord | undefined | null, plansList: PlanRecord[]): boolean {
  if (!rest) return false;
  if (rest.id === 'demo') return true;
  const { plan } = isPaidPlanForRestaurant(rest, plansList);
  const flag = (plan?.featuresMap as Record<string, unknown> | undefined)?.customSubdomain;
  if (flag !== undefined) return Boolean(flag);
  const planId = String(plan?.id || rest.planId || '').trim().toLowerCase();
  return planId === 'vip';
}

const MENU_CODE_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function isValidSixCharCode(slug: string): boolean {
  return /^[a-z0-9]{6}$/.test(String(slug || '').trim().toLowerCase());
}

export function collectTakenMenuSlugs(restaurants: StoreRecord[]): Set<string> {
  const taken = new Set<string>();
  for (const r of restaurants) {
    const s1 = sanitizeSubdomainValue(String(r.slug || ''));
    if (s1) taken.add(s1);
    for (const s of collectStoreSubdomainNames(r)) taken.add(s);
  }
  return taken;
}

export function generateUniqueMenuCode(takenSlugs: Set<string>): string {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += MENU_CODE_CHARS.charAt(Math.floor(Math.random() * MENU_CODE_CHARS.length));
    }
    if (!SYSTEM_RESERVED_SUBDOMAINS.has(code) && !takenSlugs.has(code)) {
      takenSlugs.add(code);
      return code;
    }
  }
  const fallback = `m${Date.now().toString(36).slice(-5)}`.toLowerCase();
  takenSlugs.add(fallback);
  return fallback;
}

export const DEFAULT_SUBDOMAIN_RULES: SubdomainRules = {
  enabled: false,
  baseDomain: 'menuplus.io',
  maxLength: 32,
  blockedKeywords: [
    'admin',
    'www',
    'api',
    'mail',
    'root',
    'support',
    'menu',
    'app',
    'dashboard',
    'billing',
    'staff',
  ],
  allowHyphens: true,
  expiryGraceDays: 0,
  expiredMenuMessage: '',
};

export function sanitizeSubdomainValue(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function normalizeSubdomainRules(site?: Record<string, unknown> | null): SubdomainRules {
  const raw = (site?.subdomainRules && typeof site.subdomainRules === 'object'
    ? site.subdomainRules
    : {}) as Record<string, unknown>;

  const baseDomain =
    String(raw.baseDomain || DEFAULT_SUBDOMAIN_RULES.baseDomain)
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '') || 'menuplus.io';

  const maxLengthRaw = Number(raw.maxLength);
  const maxLength = Number.isFinite(maxLengthRaw)
    ? Math.min(63, Math.max(6, Math.round(maxLengthRaw)))
    : DEFAULT_SUBDOMAIN_RULES.maxLength;

  const blockedSource = Array.isArray(raw.blockedKeywords)
    ? raw.blockedKeywords
    : typeof raw.blockedKeywords === 'string'
      ? raw.blockedKeywords.split(/[,\n]/)
      : DEFAULT_SUBDOMAIN_RULES.blockedKeywords;

  const blockedKeywords = Array.from(
    new Set(
      blockedSource
        .map((k) => sanitizeSubdomainValue(String(k)))
        .filter(Boolean)
    )
  );

  return {
    enabled: raw.enabled === true,
    baseDomain,
    maxLength,
    blockedKeywords: blockedKeywords.length > 0 ? blockedKeywords : DEFAULT_SUBDOMAIN_RULES.blockedKeywords,
    allowHyphens: raw.allowHyphens !== false,
    ...(Number(raw.minLength) >= 2 ? { minLength: Math.min(20, Math.round(Number(raw.minLength))) } : {}),
    expiryGraceDays: Math.max(0, Math.min(60, Math.round(Number(site?.expiryGraceDays) || 0))),
    expiredMenuMessage: String(site?.expiredMenuMessage || '').trim().slice(0, 300),
  };
}

let cachedSubdomainRules: SubdomainRules | null = null;
let subdomainRuleSubAttached = false;

export async function getSubdomainRulesFromStore(): Promise<SubdomainRules> {
  if (!subdomainRuleSubAttached) {
    subdomainRuleSubAttached = true;
    subscribeStoreChanges((ev) => {
      if (ev.changedKeys.includes('__full_sync__') || ev.changedKeys.includes('settings/site')) {
        cachedSubdomainRules = null;
      }
    });
  }
  if (cachedSubdomainRules) return cachedSubdomainRules;
  const snap = getMemoryStoreSnapshot(false);
  if (snap['settings/site']) {
    cachedSubdomainRules = normalizeSubdomainRules(snap['settings/site'] as Record<string, unknown>);
    return cachedSubdomainRules;
  }
  const site = await getInternalStoreItem<Record<string, unknown>>('settings/site', { ttlMs: 300_000 });
  cachedSubdomainRules = normalizeSubdomainRules(site);
  return cachedSubdomainRules;
}

/** The plan a self-signup gets: the admin's choice, else the first free plan. */
export function pickNewAccountPlan(plansList: PlanRecord[], site: unknown): PlanRecord | undefined {
  const wanted = String((site as Record<string, unknown> | null)?.newAccountPlanId || '').trim();
  return (
    (wanted ? plansList.find((pl) => pl.id === wanted) : undefined) ||
    plansList.find((pl) => Number(pl.pr || 0) === 0) ||
    plansList[0]
  );
}

/** Trial length for a self-signup, in days (default 14). */
export function pickNewAccountTrialDays(site: unknown): number {
  const n = Number((site as Record<string, unknown> | null)?.newAccountTrialDays);
  return Number.isFinite(n) && n >= 1 ? Math.min(3650, Math.round(n)) : 14;
}

export function extractPlansList(storedPlans: unknown): PlanRecord[] {
  if (Array.isArray(storedPlans)) {
    return storedPlans as PlanRecord[];
  }
  if (storedPlans && typeof storedPlans === 'object' && Array.isArray((storedPlans as { list?: unknown }).list)) {
    return (storedPlans as { list: PlanRecord[] }).list;
  }
  return [];
}

export function getRequestHostHeader(req: Request): string {
  return String(
    req.headers['x-forwarded-host'] ||
      req.headers['x-original-host'] ||
      req.headers['x-host'] ||
      req.headers.host ||
      req.hostname ||
      ''
  );
}

/**
 * Extracts the tenant subdomain from `req.headers['x-forwarded-host'] || req.headers.host`.
 * Returns null for bare main domain (`menuplus.io`), `www`, `admin`, `api`, preview hosts, or IP addresses.
 */
export function extractSubdomainFromHost(
  hostHeader: string | undefined,
  baseDomain = DEFAULT_SUBDOMAIN_RULES.baseDomain
): string | null {
  const rawHost = String(hostHeader || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .split(':')[0]
    .replace(/\.+$/, '');

  if (!rawHost) return null;

  // Ignore bare IPv4 / IPv6 addresses
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(rawHost) || rawHost.includes('[')) {
    return null;
  }

  // Ignore platform preview domains (e.g., *.run.app, *.aistudio.google.com, etc.)
  if (
    rawHost === 'localhost' ||
    rawHost === '127.0.0.1' ||
    rawHost.endsWith('.run.app') ||
    rawHost.endsWith('.googleusercontent.com') ||
    rawHost.endsWith('.web.app')
  ) {
    // Support local dev subdomain testing via `<store>.localhost`
    if (rawHost.endsWith('.localhost')) {
      const candidate = rawHost.slice(0, -'.localhost'.length).replace(/^www\./, '');
      if (!candidate || candidate.includes('.') || SYSTEM_RESERVED_SUBDOMAINS.has(candidate)) {
        return null;
      }
      return candidate;
    }
    return null;
  }

  const candidateBases = Array.from(
    new Set([
      baseDomain.toLowerCase().replace(/^www\./, '').replace(/\.+$/, ''),
      'menuplus.io',
    ].filter(Boolean))
  );

  for (const cleanBase of candidateBases) {
    if (rawHost === cleanBase || rawHost === `www.${cleanBase}`) {
      return null;
    }
    const suffix = `.${cleanBase}`;
    if (rawHost.endsWith(suffix)) {
      let sub = rawHost.slice(0, -suffix.length);
      if (sub.startsWith('www.')) {
        sub = sub.slice(4);
      }
      if (!sub || sub.includes('.') || SYSTEM_RESERVED_SUBDOMAINS.has(sub)) {
        return null;
      }
      return sub;
    }
  }

  return null;
}

export function validatePathSlugFormat(
  sub: string,
  rules: SubdomainRules,
  minLength = 3
): { valid: boolean; reason?: 'blocked_keyword' | 'invalid_format'; message?: string } {
  const clean = String(sub || '').trim().toLowerCase();
  minLength = Math.max(minLength, rules.minLength || 0);
  if (!clean || clean.length < minLength || clean.length > rules.maxLength) {
    return {
      valid: false,
      reason: 'invalid_format',
      message: `يجب أن يتكون الاسم من ${minLength} إلى ${rules.maxLength} حرفاً إنجليزياً أو رقماً.`,
    };
  }

  const pattern = rules.allowHyphens ? /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/ : /^[a-z0-9]+$/;
  if (!pattern.test(clean)) {
    return {
      valid: false,
      reason: 'invalid_format',
      message: 'يُسمح فقط بالأحرف الإنجليزية الصغيرة والأرقام والشرطة (-).',
    };
  }

  if (SYSTEM_RESERVED_SUBDOMAINS.has(clean) || rules.blockedKeywords.includes(clean)) {
    return {
      valid: false,
      reason: 'blocked_keyword',
      message: `الاسم "${clean}" محجوز للنظام، يرجى اختيار اسم مختلف.`,
    };
  }

  return { valid: true };
}

/** Format rules for a custom subdomain label: 2+ chars, a-z / 0-9 / inner hyphens, not reserved. */
export function validateSubdomainFormat(sub: string, rules: SubdomainRules) {
  // Resolving existing subdomains must not be affected by the admin's minimum length.
  return validatePathSlugFormat(sub, { ...rules, minLength: undefined }, SUBDOMAIN_MIN_LENGTH);
}

export function isPaidPlanForRestaurant(
  rest: StoreRecord | undefined | null,
  plansList: PlanRecord[]
): { isPaid: boolean; plan: PlanRecord | null } {
  if (!rest) return { isPaid: false, plan: null };
  const planId = String(rest.planId || '').trim();
  const planName = String(rest.p || '').trim();
  const matched =
    plansList.find((p) => planId && p.id === planId) ||
    plansList.find((p) => planName && String(p.n || '').trim() === planName) ||
    plansList.find((p) => planId && String(p.n || '').trim() === planId) ||
    null;

  // Demo account
  if (rest.id === 'demo') {
    return { isPaid: true, plan: matched };
  }

  const explicitlyPaid = rest.isPaid === true;

  if (matched) {
    const customSlugFlag = matched.featuresMap?.customSlug;
    const price = Number(matched.pr || 0);
    const isPaid = explicitlyPaid || (customSlugFlag !== undefined ? Boolean(customSlugFlag) : price > 0);
    return { isPaid, plan: matched };
  }

  // Fallback when plan record not matched
  return {
    isPaid: explicitlyPaid || Boolean(planId),
    plan: null,
  };
}

const SUBDOMAIN_RESOLVE_TTL_MS = 60_000;
const MAX_SUBDOMAIN_RESOLVE_CACHE = 500;
const subdomainResolveCache = new Map<string, { result: ResolvedSubdomainResult; expiresAt: number }>();
const inFlightSubdomainResolve = new Map<string, Promise<ResolvedSubdomainResult>>();
let subdomainResolveListenerAttached = false;

function ensureSubdomainResolveInvalidation(): void {
  if (subdomainResolveListenerAttached) return;
  subdomainResolveListenerAttached = true;
  subscribeStoreChanges((ev) => {
    const shouldClear = ev.changedKeys.some(
      (k) =>
        k === '__full_sync__' ||
        k.startsWith('restaurants/') ||
        k === 'settings/site' ||
        k === 'settings/plans'
    );
    if (shouldClear) {
      subdomainResolveCache.clear();
    }
  });
}

async function resolveStoreBySubdomainUncached(
  subdomain: string,
  rules: SubdomainRules
): Promise<ResolvedSubdomainResult> {
  const [{ items: restaurants }, storedPlans] = await Promise.all([
    readPrefixFromStore<StoreRecord>('restaurants/'),
    getInternalStoreItem<unknown>('settings/plans'),
  ]);
  const plansList = extractPlansList(storedPlans);

  const activeRestaurants = restaurants.filter((r) => r.deleted !== true);

  // 1. Prioritize explicit `subdomain` match, then fallback to `slug` match
  const matchedBySubdomain = activeRestaurants.find(
    (r) => sanitizeSubdomainValue(String(r.subdomain || '')) === subdomain
  );
  const matchedBySlug =
    matchedBySubdomain ||
    activeRestaurants.find((r) => sanitizeSubdomainValue(String(r.slug || '')) === subdomain) ||
    (subdomain === 'cap' || subdomain === 'cap-burger' ? activeRestaurants.find((r) => r.id === 'demo') : undefined);
  // 2. Old custom subdomains keep working after the owner picks a new one
  const matchedByPrevious = matchedBySlug
    ? undefined
    : activeRestaurants.find((r) => collectStoreSubdomainNames(r).slice(1).includes(subdomain));

  const matched = matchedBySlug || matchedByPrevious;
  if (!matched) {
    return { subdomain, rules, found: false, reason: 'not_found' };
  }

  const parentRest = matched.parentRid
    ? activeRestaurants.find((r) => r.id === matched.parentRid)
    : undefined;
  const effectiveForStatus = parentRest || matched;

  if (effectiveForStatus.a === 0) {
    return { subdomain, rules, found: false, reason: 'inactive', restaurant: matched };
  }

  if (effectiveForStatus.e && isPastSubscriptionEnd(effectiveForStatus.e, rules.expiryGraceDays)) {
    return { subdomain, rules, found: false, reason: 'expired', restaurant: matched };
  }

  const { plan } = isPaidPlanForRestaurant(effectiveForStatus, plansList);

  return {
    subdomain,
    rules,
    found: true,
    restaurant: matched,
    plan,
    ...(matchedByPrevious ? { matchedPreviousSubdomain: true } : {}),
  };
}

export async function resolveStoreBySubdomain(subdomainRaw: string): Promise<ResolvedSubdomainResult> {
  ensureSubdomainResolveInvalidation();
  const rules = await getSubdomainRulesFromStore();
  const subdomain = sanitizeSubdomainValue(subdomainRaw);
  const validation = validateSubdomainFormat(subdomain, rules);
  if (!validation.valid) {
    return {
      subdomain,
      rules,
      found: false,
      reason: validation.reason,
    };
  }

  const now = Date.now();
  const cached = subdomainResolveCache.get(subdomain);
  if (cached && now < cached.expiresAt) {
    // Re-check date expiry without hitting DB
    const rest = cached.result.restaurant;
    if (cached.result.found && rest?.e && isPastSubscriptionEnd(rest.e, rules.expiryGraceDays)) {
      return { subdomain, rules, found: false, reason: 'expired', restaurant: rest };
    }
    return cached.result;
  }

  const existing = inFlightSubdomainResolve.get(subdomain);
  if (existing) return existing;

  const task = resolveStoreBySubdomainUncached(subdomain, rules)
    .then((result) => {
      if (subdomainResolveCache.size >= MAX_SUBDOMAIN_RESOLVE_CACHE) {
        const firstKey = subdomainResolveCache.keys().next().value;
        if (firstKey) subdomainResolveCache.delete(firstKey);
      }
      subdomainResolveCache.set(subdomain, {
        result,
        expiresAt: Date.now() + SUBDOMAIN_RESOLVE_TTL_MS,
      });
      return result;
    })
    .finally(() => {
      inFlightSubdomainResolve.delete(subdomain);
    });

  inFlightSubdomainResolve.set(subdomain, task);
  return task;
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderStoreNotFoundHtml(
  _subdomain: string,
  baseDomain = 'menuplus.io',
  reason?: string,
  expiredMessage?: string
): string {
  const cleanBase = String(baseDomain || 'menuplus.io').trim() || 'menuplus.io';
  const mainHomeUrl = /^localhost(?::|$)/i.test(cleanBase) ? `http://${cleanBase}` : `https://${cleanBase}`;
  if (reason === 'expired' && String(expiredMessage || '').trim()) {
    return renderUnavailableHtmlPage({
      baseDomain: cleanBase,
      homeHref: mainHomeUrl,
      title: `المنيو متوقف مؤقتاً | ${cleanBase}`,
      heading: 'هذا المنيو متوقف مؤقتاً',
      description: String(expiredMessage).trim(),
    });
  }
  return renderUnavailableHtmlPage({
    baseDomain: cleanBase,
    homeHref: mainHomeUrl,
    title: `الصفحة غير متوفرة | ${cleanBase}`,
    heading: 'عذراً، هذه الصفحة غير متوفرة',
    description: 'الرابط الذي تحاول الوصول إليه غير متاح حالياً، قد يكون غير صحيح أو لا تملك صلاحية لعرضه.',
  });
}

export function injectSubdomainHtmlMeta(
  html: string,
  resolved: ResolvedSubdomainResult
): string {
  const rest = resolved.restaurant;
  if (!rest) return html;

  const rawStoreName = String(rest.n || resolved.subdomain).trim() || resolved.subdomain;
  const storeName = escapeHtml(rawStoreName);
  const isStore = String(rest.projectType || '').toLowerCase().trim() === 'store';
  const rawTagline = String(rest.tagline || '').trim();
  const cleanTagline =
    isStore && rawTagline === 'أشهى الأطباق المحضرة يومياً طازجة بجودة عالية' ? '' : rawTagline;
  const rawDesc = String(
    cleanTagline || rest.aboutText || `${rawStoreName} – المنيو الإلكتروني الذكي والطلب المباشر على واتساب`
  );
  const tagline = escapeHtml(rawDesc);
  const storeUrl = `https://${resolved.subdomain}.${resolved.rules.baseDomain}`;
  const bootstrapPayload = JSON.stringify({
    subdomain: resolved.subdomain,
    restaurantId: rest.id,
    name: rawStoreName,
    baseDomain: resolved.rules.baseDomain,
  }).replace(/</g, '\\u003c');

  const rawLogo = rest.logo && !String(rest.logo).startsWith('data:') ? String(rest.logo).trim() : '';
  const rawCover =
    isStore && Array.isArray(rest.coverImages) && typeof rest.coverImages[0] === 'string' && !rest.coverImages[0].startsWith('data:')
      ? String(rest.coverImages[0]).trim()
      : '';
  const rawEmbedImg = rawLogo || rawCover;
  const resolvedStoreImg = rawEmbedImg
    ? /^https?:\/\//i.test(rawEmbedImg)
      ? rawEmbedImg
      : `${storeUrl}${rawEmbedImg.startsWith('/') ? rawEmbedImg : `/${rawEmbedImg}`}`
    : `${storeUrl}/pwa-512x512.png?v=2`;

  const ldJson = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        name: `${rawStoreName} | Menu Plus`,
        url: `${storeUrl}/`,
        inLanguage: ['ar', 'en', 'ku'],
      },
      {
        '@type': isStore ? 'Store' : 'Restaurant',
        name: rawStoreName,
        description: rawDesc,
        url: storeUrl,
        ...(rest.ph ? { telephone: String(rest.ph) } : {}),
        image: resolvedStoreImg,
        logo: resolvedStoreImg,
        hasMenu: storeUrl,
        ...(isStore ? {} : { servesCuisine: 'Arabic, Middle Eastern, Fast Food', acceptsReservations: 'False' }),
      },
    ],
  }).replace(/</g, '\\u003c');

  const embedImg = escapeHtml(resolvedStoreImg);
  const pageTitleText = `${storeName} — المنيو الإلكتروني وطلبات الواتساب | Menu Plus`;

  let out = html
    .replace(/<script[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*\/?>/gi, '')
    .replace(/<meta\s+property="og:(?:site_name|title|description|image|image:alt|url)"[^>]*\/?>/gi, '')
    .replace(/<meta\s+name="twitter:(?:title|description|image|image:alt|url)"[^>]*\/?>/gi, '');

  out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${pageTitleText}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    () => `<meta name="description" content="${tagline}" />`
  );

  const extraTags = [
    `<link rel="canonical" href="${escapeHtml(storeUrl)}" />`,
    `<meta property="og:site_name" content="${storeName} | Menu Plus" />`,
    `<meta property="og:title" content="${pageTitleText}" />`,
    `<meta property="og:description" content="${tagline}" />`,
    `<meta property="og:image" content="${embedImg}" />`,
    `<meta property="og:image:alt" content="${storeName}" />`,
    `<meta property="og:url" content="${escapeHtml(storeUrl)}" />`,
    `<meta name="twitter:title" content="${pageTitleText}" />`,
    `<meta name="twitter:description" content="${tagline}" />`,
    `<meta name="twitter:image" content="${embedImg}" />`,
    `<meta name="twitter:image:alt" content="${storeName}" />`,
    `<meta name="twitter:url" content="${escapeHtml(storeUrl)}" />`,
    `<script id="mp-ssr-jsonld" type="application/ld+json">${ldJson}</script>`,
    `<script>window.__MENUPLUS_SUBDOMAIN__=${bootstrapPayload};</script>`,
  ].join('\n  ');

  if (out.includes('</head>')) {
    out = out.replace('</head>', () => `  ${extraTags}\n  </head>`);
  } else {
    out = `${extraTags}\n${out}`;
  }
  return out;
}

const STATIC_EXT_RE = /\.(?:js|mjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|eot|json|txt|xml)$/i;

/**
 * Express middleware that intercepts incoming tenant subdomain requests,
 * validates against MySQL (`restaurants`) + plan tier + admin rules,
 * and either sets `res.locals.subdomainResolved` or immediately returns 404 HTML.
 */
export function subdomainMiddleware() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      // Skip non-GET/HEAD requests, API endpoints, Vite HMR internals, and static media/assets
      if (
        (req.method !== 'GET' && req.method !== 'HEAD') ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/uploads/') ||
        req.path.startsWith('/@') ||
        req.path.startsWith('/node_modules/') ||
        STATIC_EXT_RE.test(req.path)
      ) {
        return next();
      }

      const hostHeader = getRequestHostHeader(req);
      const fastBaseDomain = cachedSubdomainRules?.baseDomain || DEFAULT_SUBDOMAIN_RULES.baseDomain;
      if (cachedSubdomainRules && !extractSubdomainFromHost(hostHeader, fastBaseDomain)) {
        return next();
      }

      const rules = await getSubdomainRulesFromStore();
      const subdomain = extractSubdomainFromHost(hostHeader, rules.baseDomain);

      if (!subdomain) {
        return next();
      }

      const resolved = await resolveStoreBySubdomain(subdomain);
      if (!resolved.found || !resolved.restaurant) {
        return res
          .status(404)
          .setHeader('Content-Type', 'text/html; charset=utf-8')
          .setHeader('Cache-Control', 'no-store')
          .send(renderStoreNotFoundHtml(subdomain, rules.baseDomain, resolved.reason, rules.expiredMenuMessage));
      }

      res.locals.subdomainResolved = resolved;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/**
 * JSON endpoints for frontend domain validation, live subdomain resolution, and Admin dashboard overview.
 */
export function createSubdomainRouter() {
  const router = express.Router();

  // Resolve current host's subdomain dynamically
  router.get('/api/resolve-subdomain', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rules = await getSubdomainRulesFromStore();
      const explicit = String(req.query.subdomain || '').trim();
      const hostHeader = getRequestHostHeader(req);
      const subdomain = explicit ? sanitizeSubdomainValue(explicit) : extractSubdomainFromHost(hostHeader, rules.baseDomain);

      if (!subdomain) {
        return res.json({ isSubdomain: false, found: false, baseDomain: rules.baseDomain });
      }

      const resolved = await resolveStoreBySubdomain(subdomain);
      if (!resolved.found || !resolved.restaurant) {
        return res.status(404).json({
          isSubdomain: true,
          found: false,
          subdomain,
          reason: resolved.reason || 'not_found',
          baseDomain: rules.baseDomain,
        });
      }

      return res.json({
        isSubdomain: true,
        found: true,
        subdomain,
        restaurantId: resolved.restaurant.id,
        restaurantName: resolved.restaurant.n || subdomain,
        baseDomain: rules.baseDomain,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Subdomain resolution failed' });
    }
  });

  // Check custom account handle or subdomain availability, rules compliance & uniqueness
  router.get('/api/subdomains/check', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const mode = String(req.query.mode || '').trim().toLowerCase();
      const rawSlug = String(req.query.subdomain || req.query.slug || '');
      const currentRid = String(req.query.rid || req.query.excludeRid || '').trim();
      const requestedPlanId = String(req.query.planId || '').trim();
      const rules = await getSubdomainRulesFromStore();
      const clean = sanitizeSubdomainValue(rawSlug);

      const [{ items: restaurants }, storedPlans] = await Promise.all([
        readPrefixFromStore<StoreRecord>('restaurants/'),
        getInternalStoreItem<unknown>('settings/plans'),
      ]);
      const plansList = extractPlansList(storedPlans);
      const currentRest = currentRid ? restaurants.find((r) => r.id === currentRid) : undefined;
      const effectivePlanId = requestedPlanId || String(currentRest?.planId || 'starter');
      const { isPaid } = isPaidPlanForRestaurant(
        currentRest ? { ...currentRest, planId: effectivePlanId } : { id: currentRid || 'new', planId: effectivePlanId },
        plansList
      );

      if (mode !== 'subdomain' && !isPaid) {
        return res.json({
          ok: false,
          available: false,
          paidRequired: true,
          subdomainEnabled: rules.enabled,
          slug: clean,
          baseDomain: rules.baseDomain,
          message: 'اختيار اسم حساب مخصص للرابط متاح في الباقات المفعّلة فقط.',
        });
      }

      const validation =
        mode === 'subdomain' ? validateSubdomainFormat(clean, rules) : validatePathSlugFormat(clean, rules);
      if (!validation.valid) {
        return res.json({
          ok: false,
          available: false,
          paidRequired: false,
          reserved: validation.reason === 'blocked_keyword',
          subdomainEnabled: rules.enabled,
          slug: clean,
          baseDomain: rules.baseDomain,
          message:
            validation.reason === 'blocked_keyword'
              ? 'هذا الاسم محجوز ولا يمكن استخدامه، اختر اسماً آخر.'
              : validation.message || 'اسم النطاق الفرعي غير صالح.',
        });
      }

      const conflict = findSubdomainConflict(restaurants, clean, currentRid);

      const resolvedUrl =
        mode === 'subdomain' || rules.enabled
          ? `https://${clean}.${rules.baseDomain}`
          : `https://${rules.baseDomain}/${clean}`;

      return res.json({
        ok: true,
        available: !conflict,
        paidRequired: false,
        subdomainEnabled: rules.enabled,
        slug: clean,
        subdomain: clean,
        baseDomain: rules.baseDomain,
        fullUrl: resolvedUrl,
        publicUrl: `https://${rules.baseDomain}/${clean}`,
        message: conflict ? 'هذا السب دومين مستخدم من قبل منيو آخر، اختر اسماً مختلفاً.' : 'متاح للتفعيل!',
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, available: false, error: err?.message || 'Check failed' });
    }
  });

  // Admin overview: list all registered menu links / subdomains
  router.get('/api/admin/subdomains', requireAdminOrStaff('canManageSubdomains'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const rules = await getSubdomainRulesFromStore();
      const [{ items: restaurants, source }, storedPlans] = await Promise.all([
        readPrefixFromStore<StoreRecord>('restaurants/'),
        getInternalStoreItem<unknown>('settings/plans'),
      ]);
      const plansList = extractPlansList(storedPlans);
      const today = new Date().toISOString().slice(0, 10);

      const entries = restaurants
        .filter((r) => {
          const s = sanitizeSubdomainValue(String(r.subdomain || r.slug || ''));
          return s.length > 0 && r.deleted !== true;
        })
        .map((r) => {
          const explicitSub = sanitizeSubdomainValue(String(r.subdomain || ''));
          const slug = sanitizeSubdomainValue(String(r.slug || explicitSub || ''));
          const { isPaid, plan } = isPaidPlanForRestaurant(r, plansList);
          const isExpired = Boolean(r.e && String(r.e) < today);
          const isActive = r.a !== 0 && !isExpired;
          const activeHostSlug = explicitSub || slug;
          return {
            rid: r.id,
            name: String(r.n || r.id),
            owner: String(r.ow || ''),
            phone: String(r.ph || r.p || ''),
            slug,
            subdomain: explicitSub,
            fullUrl: `https://${activeHostSlug}.${rules.baseDomain}`,
            publicUrl: `https://${rules.baseDomain}/${slug}`,
            planId: String(r.planId || 'starter'),
            planName: String(plan?.n || r.p || r.planId || 'الباقة الاقتصادية'),
            isPaidPlan: isPaid,
            active: isActive,
            subdomainEnabled: true,
            subdomainActive: Boolean(explicitSub) && isActive,
            subdomainCustom: r.subdomainCustom === true,
            subdomainStatus: r.subdomainCustom === true ? String(r.subdomainStatus || 'provisioning') : '',
            suspended: r.a === 0,
            expired: isExpired,
            expiresAt: r.e || null,
          };
        })
        .sort((a, b) => (a.subdomain || a.slug).localeCompare(b.subdomain || b.slug));

      return res.json({ ok: true, source, rules, subdomains: entries });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'Failed to list subdomains' });
    }
  });

  // Admin create/remove of a custom subdomain lives in server/custom-subdomain.ts

  return router;
}
