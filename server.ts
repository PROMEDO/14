/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { logError, allowClientReport } from './server/error-log';
import dotenv from 'dotenv';
import crypto from 'node:crypto';
import net from 'node:net';
import { runDailyBackupCheck } from './server/db-backup.ts';
import { runDailyReports } from './server/daily-report';
import { resolveRestaurantPlan } from './src/utils/plans';
import type { PricingPlan, Restaurant } from './src/types';
import express, { type NextFunction, type Request, type Response } from 'express';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyChanges,
  checkDbHealth,
  commitCoreEntriesToCache,
  createOrderTransaction,
  deleteInternalStoreItem,
  formatClientError,
  formatStoreError,
  getDatabaseAdapter,
  getInternalStoreItem,
  readOrdersPageFromStore,
  getCacheEntry as getStoreCacheEntry,
  bumpAndEmitCacheChanges as bumpStoreCacheChanges,
  getMemoryStoreSnapshot,
  getRealtimeVersion,
  getStoreVersion,
  isReservedInternalKey,
  isSafeStoreKey,
  readAll,
  readPrefixFromStore,
  recordChangeLog,
  setInternalStoreItem,
  subscribeStoreChanges,
  upsertRecordInStore,
} from './server/db/store.ts';
import {
  checkMysqlWriteReady,
  closeMysqlPool,
  ensureMysqlPersistenceReady,
  getLastMysqlError,
  getMysqlConfigSummary,
  initMysqlPersistence,
  inspectMysqlEnvConfig,
  isMysqlConfigured,
  registerPostMysqlConnectHook,
  runMysqlDbCheck,
} from './server/db/mysql.ts';
import {
  readNotesDocument,
  saveNoteToStore,
  deleteNoteFromStore,
  replaceAllNotesInStore,
  type StoredNote,
} from './server/notes-store.ts';
import { searchWebImages, proxyExternalImage } from './server/image-search.ts';
import {
  getTelegramBotStatus,
  getTelegramOrderLinkStatus,
  handleIncomingTelegramMessage,
  initTelegramOrderLink,
  sendOrderNotificationToTelegram,
  sendRestaurantTelegramReport,
  sendPartnerTestOrderNotification,
  startTelegramBotPolling,
  stopTelegramBotPolling,
  toggleTelegramForRestaurant,
  unlinkTelegramForRestaurant,
  verifyTelegramBotLive,
} from './server/telegram-otp.ts';
import {
  attachAuthSession,
  AUTH_COOKIE_NAME,
  createServerAuthSession,
  CSRF_COOKIE_NAME,
  destroyServerAuthSession,
  ensureCsrfCookie,
  extractEffectiveHostname,
  FULL_OWNER_PERMISSIONS,
  getAuthSecret,
  hashPasswordScrypt,
  initAuthSecret,
  isAiStudioPreviewRequest,
  matchesPhoneCandidates,
  normalizeHierarchicalPermissions,
  parseRequestCookies,
  requireAdminOrStaff,
  safeTimingEqual,
  sanitizeAuthSessionForClient,
  updateServerAuthSession,
  verifyCsrfHeaderAgainstCookie,
  verifyStoredCredentialWithStatus,
} from './server/auth.ts';
import {
  CAP_BURGER_ACCOUNT_ID,
  CAP_BURGER_ADMIN_TITLE,
  ensureCapBurgerAdminAccount,
  ensureDemoTotersDefaultInStore,
  ensurePlatformDataPersistedToMysql,
  ensurePrimaryPlatformOwnerAccount,
  getPlatformOwnerGoogleEmail,
  isCapBurgerAdminPhone,
  isPrimaryPlatformOwnerPhone,
  PRIMARY_PLATFORM_OWNER_DISPLAY_NAME,
  PRIMARY_PLATFORM_OWNER_TITLE,
} from './server/owner-bootstrap.ts';
import { createAdminRouter, removeRememberedDeletedUploads } from './server/admin-routes.ts';
import { noteHttpRequest, startLiveMetrics } from './server/live-metrics.ts';
import { createDevAgentRouter } from './server/dev-agent.ts';
import { createAccountSelfRouter } from './server/account-self.ts';
import { getGoogleClientId, verifyGoogleIdToken } from './server/google-auth.ts';
import {
  flushVisitorAnalytics,
  getVisitorAnalyticsStats,
  recordSiteOrMenuVisit,
} from './server/visitor-analytics.ts';
import {
  computePwaLogoVersion,
  getFallbackPwaIcon,
  getRestaurantRecordForPwa,
  resolveRestaurantPwaIcon,
} from './server/pwa-icon.ts';
import {
  addPushSubscriptionRid,
  ensureWebPushVapidKeys,
  getWebPushPublicKey,
  listPushDevicesForRid,
  pushDeviceIdForEndpoint,
  removePushDeviceRid,
  removePushSubscription,
  removePushSubscriptionRid,
  runSubscriptionExpiryPushCheck,
  sendOrderWebPushNotifications,
  sendTestWebPush,
  setPushRidMuted,
} from './server/web-push.ts';
import { notifyAdminNewSignup, runAdminExpiredNoticeCheck } from './server/admin-notices.ts';
import {
  createSubdomainRouter,
  extractPlansList,
  pickNewAccountPlan,
  pickNewAccountTrialDays,
  generateUniqueMenuCode,
  isPaidPlanForRestaurant,
  isValidSixCharCode,
  normalizeSubdomainRules,
  sanitizeSubdomainValue,
  subdomainMiddleware,
  validatePathSlugFormat,
  type StoreRecord,
} from './server/subdomain.ts';
import {
  deleteMediaFile,
  locateMediaFile,
  mergeRestaurantMediaLibrary,
  migrateMediaToPersistentStorage,
  saveMediaFile,
  serveMediaFileMiddleware,
} from './server/media-storage.ts';
import {
  createCustomSubdomainRouter,
  isHostingerProvisioningConfigured,
  resumePendingSubdomainProvisioning,
} from './server/custom-subdomain.ts';
import {
  collectFamilyDescendantRids,
  collectTakenSlugsFromAllData,
  getOrderEpochMs,
  getOwnedPartnerRids,
  getSnapshotBuckets,
  preserveRestaurantOrderNotificationFields,
  resolvePublicHomeRecords,
  resolvePublicMenuFamily,
  resolveRestaurantEntryByIdOrSlug,
  sanitizeRecordSecrets,
  todayIsoDate,
} from './server/snapshot.ts';
import { createSeoAndMcpRouter, createSpaPageHandler } from './server/seo.ts';
import { renderUnavailableHtmlPage } from './server/unavailable-page.ts';
import { getGeminiKeyPoolStatus } from './server/gemini-client.ts';
import { recalculateOrderPricing } from './server/order-pricing.ts';
import { sanitizeMenuRecord } from './server/menu-sanitize.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const envCandidate of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(__dirname, '.env'),
  path.resolve(__dirname, '..', '.env'),
]) {
  if (fs.existsSync(envCandidate)) {
    dotenv.config({ path: envCandidate, override: false });
  }
}

const app = express();
// Live status charts: count finished requests (the charts' own polling is left out).
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/admin/database/live')) {
    res.on('finish', () => noteHttpRequest(res.statusCode));
  }
  next();
});
startLiveMetrics();
const rawPort = String(process.env.PORT || '3000').trim();
const PORT: number | string = /^\d+$/.test(rawPort) ? Number(rawPort) : rawPort;
const isProduction = process.env.NODE_ENV === 'production' || __filename.endsWith('.js');
const BASE_DOMAIN = 'menuplus.io';

function normalizeBlockedRequestPath(rawInput: string): string {
  let candidate = String(rawInput || '').split('?')[0].split('#')[0];
  for (let i = 0; i < 3; i += 1) {
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) break;
      candidate = decoded;
    } catch {
      break;
    }
  }
  return candidate.replace(/\\+/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
}

function isDirectBrowserNavigation(req: Request): boolean {
  const secFetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
  const secFetchMode = String(req.headers['sec-fetch-mode'] || '').trim().toLowerCase();
  const accept = String(req.headers.accept || '').trim().toLowerCase();

  if (
    secFetchDest === 'document' ||
    secFetchDest === 'iframe' ||
    secFetchDest === 'frame' ||
    secFetchDest === 'embed' ||
    secFetchDest === 'object' ||
    secFetchMode === 'navigate'
  ) {
    return true;
  }
  if (!secFetchDest && /^text\/html\b/i.test(accept)) {
    return true;
  }
  return false;
}

function sendUnavailableResponse(req: Request, res: Response, jsonError?: string): Response {
  res.removeHeader('ETag');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method === 'GET' && isDirectBrowserNavigation(req)) {
    return res
      .status(404)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(renderUnavailableHtmlPage({ baseDomain: BASE_DOMAIN }));
  }

  const accept = String(req.headers.accept || '').toLowerCase();
  if ((req.path || '').startsWith('/api/') || accept.includes('application/json')) {
    return res.status(404).json({ ok: false, error: jsonError || 'الصفحة غير متوفرة' });
  }
  return res.status(404).end();
}

const SENSITIVE_FILE_EXTENSIONS_RE = /\.(?:sql|sqlite3?|db|mdb|accdb|bak|backup|old|orig|tmp|swp|swo|dump|dmp|log|env|pem|key|crt|cer|p12|pfx|jks|keystore|ini|conf|cfg|ya?ml|toml|sh|bat|cmd|ps1|php\d*|phtml|asp|aspx|jsp|py|rb|pl|cgi|phar)$/i;
const SENSITIVE_PREFIXES = [
  '/server',
  '/dist',
  '/public',
  '/scripts',
  '/db',
  '/database',
  '/mysql',
  '/sql',
  '/sqlite',
  '/phpmyadmin',
  '/pma',
  '/adminer',
  '/backup',
  '/backups',
  '/dump',
  '/dumps',
  '/config',
  '/configs',
  '/secret',
  '/secrets',
  '/private',
  '/internal',
  '/logs',
  '/cgi-bin',
  '/wp-admin',
  '/wp-login',
  '/wp-content',
  '/wp-includes',
];
const SENSITIVE_EXACT_FILES = new Set([
  '/server.ts',
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/bun.lockb',
  '/yarn.lock',
  '/pnpm-lock.yaml',
  '/tsconfig.json',
  '/vite.config.ts',
  '/vite.config.js',
  '/metadata.json',
  '/drizzle.config.ts',
  '/postcss.config.js',
  '/tailwind.config.js',
  '/eslint.config.js',
  '/index.html',
  '/dev.html',
  '/pos.html',
  '/readme.md',
  '/dockerfile',
  '/docker-compose.yml',
  '/docker-compose.yaml',
  '/xmlrpc.php',
  '/phpinfo',
  '/phpinfo.php',
  '/uploads',
  '/uploads/',
  '/assets',
  '/assets/',
]);
const ALLOWED_WELL_KNOWN_PATHS = new Set([
  '/.well-known/mcp/server-card.json',
  '/.well-known/assetlinks.json',
  '/.well-known/apple-app-site-association',
]);

function isBlockedSensitivePath(rawPath: string): boolean {
  const raw = String(rawPath || '');
  if (/[\x00-\x1f\x7f]/.test(raw)) return true;
  const p = normalizeBlockedRequestPath(raw);
  if (!p) return false;
  if (p.includes('..')) return true;

  if (SENSITIVE_EXACT_FILES.has(p)) {
    return true;
  }

  for (const prefix of SENSITIVE_PREFIXES) {
    if (p === prefix || p.startsWith(`${prefix}/`)) {
      return true;
    }
  }

  if (isProduction) {
    if (
      p === '/src' ||
      p.startsWith('/src/') ||
      p === '/node_modules' ||
      p.startsWith('/node_modules/') ||
      /\.(?:tsx?|map)$/i.test(p)
    ) {
      return true;
    }
  }

  if (SENSITIVE_FILE_EXTENSIONS_RE.test(p)) {
    return true;
  }

  if (!ALLOWED_WELL_KNOWN_PATHS.has(p)) {
    const segments = p.split('/').filter(Boolean);
    const inViteNodeModules = !isProduction && segments[0] === 'node_modules';
    if (
      segments.some((seg, idx) => {
        if (!seg.startsWith('.')) return false;
        if (inViteNodeModules && idx > 0 && seg === '.vite') return false;
        return true;
      })
    ) {
      return true;
    }
  }

  return false;
}

app.set('trust proxy', 1);
app.set('etag', false);
app.disable('x-powered-by');

// The site sits behind Cloudflare, which puts the real visitor IP in CF-Connecting-IP
// and strips any client-supplied copy of that header. `trust proxy=1` only unwraps a
// single hop, so with Cloudflare + the host's own proxy in front, req.ip can collapse to
// a shared upstream address (one shared rate-limit bucket) or be shifted by a spoofed
// X-Forwarded-For. Keying the per-IP rate limiters and login lockouts off CF-Connecting-IP
// (with req.ip as the fallback when the request did not arrive through Cloudflare) fixes both.
function resolveClientIp(req: Request): string {
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  if (cf && net.isIP(cf)) return cf;
  return req.ip || req.socket.remoteAddress || '';
}
app.use((req, _res, next) => {
  if (req.url.startsWith('//')) {
    req.url = req.url.replace(/^\/{2,}/, '/');
  }
  next();
});
/**
 * admin.menuplus.io/database (and /db) is the admin panel's database page, not a file path.
 * Only that exact page address on the admin host skips the block; deeper paths stay blocked.
 */
function isAdminHostDatabasePage(req: Request): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (extractEffectiveHostname(req) !== `admin.${BASE_DOMAIN}`) return false;
  const pathOnly = String(req.originalUrl || '').split('?')[0];
  return /^\/(?:database|db)\/?$/i.test(req.path || '') && /^\/(?:database|db)\/?$/i.test(pathOnly);
}

app.use((req, res, next) => {
  if (isAdminHostDatabasePage(req)) return next();
  if (isBlockedSensitivePath(req.path || '') || isBlockedSensitivePath(req.originalUrl || '')) {
    return sendUnavailableResponse(req, res);
  }
  return next();
});

// Enforce HTTPS in production for non-loopback hosts & detect HTTPS behind reverse proxy
app.use((req, res, next) => {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttpsReq = req.secure || fwdProto === 'https';
  const rawHost = String(req.headers.host || '').trim();
  const hostname = rawHost.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase();
  const isLoopback = hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '::1';

  if (isProduction && !isHttpsReq && !isLoopback && rawHost && req.path !== '/api/health') {
    return res.redirect(301, `https://${rawHost}${req.originalUrl || '/'}`);
  }
  if (isProduction || isHttpsReq) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  return next();
});

// Large bodies (base64 images, bulk menu imports) are only needed on signed-in
// management routes; public routes (login, orders, reviews, analytics…) get a small cap.
const LARGE_BODY_PATH_RE =
  /^\/api\/(db|media\/|admin\/|onboard\/|partners|accounts\/|my-account|staff|maintenance\/|dashboard\/)/;
const parseLargeJson = express.json({ limit: '50mb' });
const parseSmallJson = express.json({ limit: '2mb' });
app.use((req, res, next) => (LARGE_BODY_PATH_RE.test(req.path) ? parseLargeJson : parseSmallJson)(req, res, next));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => {
      if (req.path === '/api/realtime/events') return false;
      return compression.filter(req, res);
    },
  })
);

function isAllowedCorsOrigin(origin: string, req: Request): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const originHost = parsed.hostname.toLowerCase();
    if (originHost === BASE_DOMAIN || originHost.endsWith(`.${BASE_DOMAIN}`)) {
      return true;
    }
    const rawReqHost = String(req.headers.host || '').split(':')[0].replace(/^\[|\]$/g, '').toLowerCase();
    if (rawReqHost && originHost === rawReqHost) {
      return true;
    }
    const effectiveHost = extractEffectiveHostname(req);
    if (effectiveHost && originHost === effectiveHost) {
      return true;
    }
    if (!isProduction && (originHost === 'localhost' || originHost === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

// Baseline HTTP security headers, CSP & tightly scoped CORS headers
app.use((req, res, next) => {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttpsReq = req.secure || fwdProto === 'https';
  const isAiStudioPreviewHost = isAiStudioPreviewRequest(req);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // The microphone stays blocked everywhere except «برمجة الموقع» (dev.<domain>), where voice is turned into text.
  const reqHostname = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();
  const isDevConsoleRequest = reqHostname === `dev.${BASE_DOMAIN}` || reqHostname === 'dev.localhost';
  res.setHeader('Permissions-Policy', isDevConsoleRequest ? 'camera=(), microphone=(self)' : 'camera=(), microphone=()');

  const frameAncestors = isAiStudioPreviewHost
    ? "'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com https://*.usercontent.goog"
    : `'self' https://${BASE_DOMAIN} https://*.${BASE_DOMAIN}`;
  if (!isAiStudioPreviewHost) {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  }

  const scriptSrc = isProduction ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";
  const cspParts = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    `script-src ${scriptSrc} https://accounts.google.com/gsi/client`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
    `frame-src 'self' https://accounts.google.com/gsi/ https://${BASE_DOMAIN} https://*.${BASE_DOMAIN}`,
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https: http:",
    "connect-src 'self' https: wss: ws:",
    "media-src 'self' data: blob: https:",
    "worker-src 'self' blob:",
    `frame-ancestors ${frameAncestors}`,
  ];
  if (isProduction && isHttpsReq) {
    cspParts.push('upgrade-insecure-requests');
  }
  res.setHeader('Content-Security-Policy', cspParts.join('; '));

  const origin = String(req.headers.origin || '').trim();
  if (origin && isAllowedCorsOrigin(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Session-Id, X-Admin-Key, X-CSRF-Token');
  }
  next();
});

const DIRECT_IMAGE_PATH_RE = /\.(?:png|jpe?g|webp|gif|avif|bmp|ico|svg)$/i;
const DIRECT_ASSET_OR_DEV_RE = /\.(?:js|mjs|css|map|png|jpe?g|webp|gif|avif|bmp|ico|svg|woff2?|ttf|otf|eot|json|tsx?)$/i;
const MACHINE_TEXT_PATHS = new Set([
  '/robots.txt',
  '/llms.txt',
  '/sitemap.xml',
  '/.well-known/mcp/server-card.json',
]);

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return next();
  }
  const reqPath = (req.path || '').toLowerCase();
  if (MACHINE_TEXT_PATHS.has(reqPath)) {
    return next();
  }

  const isDirectNav = isDirectBrowserNavigation(req);
  const isProtectedMediaOrApi =
    reqPath.startsWith('/api/') ||
    reqPath.startsWith('/uploads/') ||
    reqPath.startsWith('/assets/') ||
    reqPath.startsWith('/src/') ||
    reqPath.startsWith('/node_modules/') ||
    reqPath.startsWith('/@') ||
    DIRECT_ASSET_OR_DEV_RE.test(reqPath);

  if (isProtectedMediaOrApi) {
    res.vary('Sec-Fetch-Dest');
    res.vary('Sec-Fetch-Mode');
    if (isDirectNav) {
      return sendUnavailableResponse(req, res);
    }
    if (reqPath.startsWith('/api/media/file/') || reqPath.startsWith('/uploads/') || DIRECT_IMAGE_PATH_RE.test(reqPath)) {
      res.setHeader('Content-Disposition', 'inline');
    }
  }

  return next();
});

// Auth & OTP sliding-window rate limiters & failed-login lockout
const otpRateWindowMs = 60_000;
const otpRateMaxRequests = 25;
const otpRateBuckets = new Map<string, number[]>();
const loginRateMaxRequests = 20;
const loginRateBuckets = new Map<string, number[]>();
const LOGIN_FAIL_WINDOW_MS = 10 * 60_000;
const LOGIN_FAIL_MAX = 8;
const LOGIN_LOCKOUT_MS = 5 * 60_000;
const loginFailuresByActor = new Map<string, { fails: number[]; lockedUntil: number }>();

const otpCleanupTimer = setInterval(() => {
  const now = Date.now();
  const cutoff = now - otpRateWindowMs;
  for (const bucket of [otpRateBuckets, loginRateBuckets]) {
    for (const [ip, timestamps] of bucket.entries()) {
      const valid = timestamps.filter((ts) => ts > cutoff);
      if (valid.length === 0) {
        bucket.delete(ip);
      } else {
        bucket.set(ip, valid);
      }
    }
  }
  const failCutoff = now - LOGIN_FAIL_WINDOW_MS;
  for (const [key, entry] of loginFailuresByActor.entries()) {
    const validFails = entry.fails.filter((ts) => ts > failCutoff);
    if (validFails.length === 0 && entry.lockedUntil <= now) {
      loginFailuresByActor.delete(key);
    } else {
      entry.fails = validFails;
    }
  }
}, otpRateWindowMs);
otpCleanupTimer.unref();

function otpRateLimiter(req: Request, res: Response, next: NextFunction) {
  const clientIp = resolveClientIp(req) || 'unknown';
  const now = Date.now();
  const cutoff = now - otpRateWindowMs;
  const recent = (otpRateBuckets.get(clientIp) || []).filter((ts) => ts > cutoff);

  if (recent.length >= otpRateMaxRequests) {
    return res.status(429).json({
      success: false,
      error: 'طلبات كثيرة جداً، يرجى الانتظار دقيقة والمحاولة مرة أخرى.',
    });
  }

  recent.push(now);
  otpRateBuckets.set(clientIp, recent);
  return next();
}

function loginRateLimiter(req: Request, res: Response, next: NextFunction) {
  const clientIp = resolveClientIp(req) || 'unknown';
  const now = Date.now();
  const cutoff = now - otpRateWindowMs;
  const recent = (loginRateBuckets.get(clientIp) || []).filter((ts) => ts > cutoff);

  if (recent.length >= loginRateMaxRequests) {
    return res.status(429).json({
      ok: false,
      error: 'محاولات دخول كثيرة جداً، يرجى الانتظار دقيقة والمحاولة مرة أخرى.',
    });
  }

  recent.push(now);
  loginRateBuckets.set(clientIp, recent);
  return next();
}

function getLoginActorLockKey(req: Request, identifier: string): string {
  const clientIp = resolveClientIp(req) || 'unknown';
  return `${clientIp}::${identifier.trim().toLowerCase()}`;
}

function isLoginActorLocked(lockKey: string): boolean {
  const entry = loginFailuresByActor.get(lockKey);
  if (!entry) return false;
  if (entry.lockedUntil > Date.now()) return true;
  if (entry.lockedUntil > 0 && entry.lockedUntil <= Date.now()) {
    entry.lockedUntil = 0;
  }
  return false;
}

function recordFailedLoginAttempt(lockKey: string): void {
  const now = Date.now();
  const cutoff = now - LOGIN_FAIL_WINDOW_MS;
  const existing = loginFailuresByActor.get(lockKey) || { fails: [], lockedUntil: 0 };
  existing.fails = existing.fails.filter((ts) => ts > cutoff);
  existing.fails.push(now);
  if (existing.fails.length >= LOGIN_FAIL_MAX) {
    existing.lockedUntil = now + LOGIN_LOCKOUT_MS;
  }
  loginFailuresByActor.set(lockKey, existing);
}

function clearFailedLoginAttempts(lockKey: string): void {
  loginFailuresByActor.delete(lockKey);
}

const publicWriteBuckets = new Map<string, number[]>();
const mediaProxyBuckets = new Map<string, number[]>();

const apiBucketCleanupTimer = setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const bucket of [publicWriteBuckets, mediaProxyBuckets]) {
    for (const [key, timestamps] of bucket.entries()) {
      const valid = timestamps.filter((ts) => ts > cutoff);
      if (valid.length === 0) bucket.delete(key);
      else bucket.set(key, valid);
    }
  }
}, 60_000);
apiBucketCleanupTimer.unref();

function publicWriteRateLimiter(req: Request, res: Response, next: NextFunction) {
  const clientIp = resolveClientIp(req) || 'unknown';
  const maxReq = req.authSession ? 160 : 45;
  const key = `${req.authSession ? 'auth' : 'guest'}::${clientIp}`;
  const now = Date.now();
  const cutoff = now - 60_000;
  const recent = (publicWriteBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (recent.length >= maxReq) {
    return res.status(429).json({
      ok: false,
      error: 'طلبات كثيرة جداً، يرجى الانتظار دقيقة والمحاولة مرة أخرى.',
    });
  }
  recent.push(now);
  publicWriteBuckets.set(key, recent);
  return next();
}

function mediaProxyRateLimiter(req: Request, res: Response, next: NextFunction) {
  const clientIp = resolveClientIp(req) || 'unknown';
  const now = Date.now();
  const cutoff = now - 60_000;
  const recent = (mediaProxyBuckets.get(clientIp) || []).filter((ts) => ts > cutoff);
  if (recent.length >= 60) {
    return res.status(429).json({
      ok: false,
      error: 'طلبات صور كثيرة جداً، يرجى المحاولة بعد قليل.',
    });
  }
  recent.push(now);
  mediaProxyBuckets.set(clientIp, recent);
  return next();
}

function sanitizeExternalHttpUrl(raw: unknown, maxLen = 500): string {
  const str = String(raw || '').trim().slice(0, maxLen);
  if (!str) return '';
  try {
    const parsed = new URL(str);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function detectImageFormatAndMimeFromBuffer(buf: Buffer): {
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  mime: string;
} | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  return null;
}

function sanitizeImageOrDataUri(raw: unknown, maxLen = 650_000): string {
  const str = String(raw || '').trim();
  if (!str || str.length > maxLen) return '';
  if (str.startsWith('/uploads/') || str.startsWith('/api/media/file/') || str.startsWith('/assets/')) {
    return str.includes('..') ? '' : str;
  }
  if (/^https?:\/\//i.test(str)) {
    return sanitizeExternalHttpUrl(str, 1000);
  }
  const m = /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(str);
  if (!m) return '';
  const cleanB64 = m[2].replace(/\s+/g, '');
  const buf = Buffer.from(cleanB64, 'base64');
  if (buf.length < 12 || buf.length > 4 * 1024 * 1024) return '';
  const detected = detectImageFormatAndMimeFromBuffer(buf);
  if (!detected) return '';
  return `data:${detected.mime};base64,${cleanB64}`;
}

function sanitizeRestaurantLinksInObject(restObj: Record<string, unknown>): void {
  if ('mapUrl' in restObj) restObj.mapUrl = sanitizeExternalHttpUrl(restObj.mapUrl);
  if ('wazeUrl' in restObj) restObj.wazeUrl = sanitizeExternalHttpUrl(restObj.wazeUrl);
  if ('googleReviewUrl' in restObj) restObj.googleReviewUrl = sanitizeExternalHttpUrl(restObj.googleReviewUrl);
  if (restObj.social && typeof restObj.social === 'object' && !Array.isArray(restObj.social)) {
    const s = restObj.social as Record<string, unknown>;
    const cleanSocialUrl = (v: unknown) => {
      const txt = String(v || '').trim().slice(0, 300);
      if (!txt) return '';
      if (/^(javascript|data|vbscript):/i.test(txt)) return '';
      if (/^https?:\/\//i.test(txt)) return sanitizeExternalHttpUrl(txt, 300);
      return txt.replace(/[<>"'`]/g, '');
    };
    restObj.social = {
      ...s,
      ...(s.instagram !== undefined ? { instagram: cleanSocialUrl(s.instagram) } : {}),
      ...(s.facebook !== undefined ? { facebook: cleanSocialUrl(s.facebook) } : {}),
      ...(s.tiktok !== undefined ? { tiktok: cleanSocialUrl(s.tiktok) } : {}),
      ...(s.x !== undefined ? { x: cleanSocialUrl(s.x) } : {}),
      ...(s.whatsapp !== undefined ? { whatsapp: cleanSocialUrl(s.whatsapp) } : {}),
    };
  }
}

const CUST_PROFILE_COOKIE = 'mp_cust_id';
const CUST_PROFILE_KV_PREFIX = 'customer_profiles/';

function signCustomerProfileCookieValue(custId: string): string {
  const sig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(`cust_profile:${custId}`)
    .digest('base64url');
  return `${custId}.${sig}`;
}

function verifyCustomerProfileCookieValue(cookieVal: string | undefined): string | null {
  const val = String(cookieVal || '').trim();
  if (!val) return null;
  const dotIdx = val.indexOf('.');
  if (dotIdx <= 0) return null;
  const custId = val.slice(0, dotIdx);
  const sig = val.slice(dotIdx + 1);
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(custId) || !sig) return null;
  const expected = crypto
    .createHmac('sha256', getAuthSecret())
    .update(`cust_profile:${custId}`)
    .digest('base64url');
  return safeTimingEqual(sig, expected) ? custId : null;
}

// Attach verified server session from signed HttpOnly cookie BEFORE any API routes
app.use(attachAuthSession);

// CSRF origin, content-type & double-submit cookie protection for mutating /api/* routes
const CSRF_EXEMPT_PATHS = new Set(['/api/telegram/webhook', '/api/client-error']);
const CSRF_MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (
      req.path === '/auth/me' ||
      req.path === '/auth/csrf' ||
      req.path === '/db' ||
      req.path === '/customer-profile' ||
      req.path.startsWith('/dashboard/') ||
      req.path.startsWith('/public/')
    ) {
      ensureCsrfCookie(req, res);
    }
    return next();
  }

  if (!CSRF_MUTATING_METHODS.has(req.method) || CSRF_EXEMPT_PATHS.has(req.originalUrl.split('?')[0])) {
    return next();
  }

  const origin = String(req.headers.origin || '').trim();
  if (origin && !isAllowedCorsOrigin(origin, req)) {
    return res.status(403).json({ ok: false, error: 'طلب مرفوض أمنياً (Origin غير مصرح).' });
  }
  if (!origin) {
    const referer = String(req.headers.referer || '').trim();
    if (referer) {
      try {
        const refOrigin = new URL(referer).origin;
        if (!isAllowedCorsOrigin(refOrigin, req)) {
          return res.status(403).json({ ok: false, error: 'طلب مرفوض أمنياً (Referer غير مصرح).' });
        }
      } catch {
        return res.status(403).json({ ok: false, error: 'طلب مرفوض أمنياً.' });
      }
    }
  }

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return res.status(403).json({ ok: false, error: 'طلب مرفوض أمنياً (Cross-site).' });
  }

  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (
    contentType === 'application/x-www-form-urlencoded' ||
    contentType === 'multipart/form-data' ||
    contentType === 'text/plain'
  ) {
    return res.status(415).json({ ok: false, error: 'نوع المحتوى غير مدعوم لهذا المسار.' });
  }

  const cookies = parseRequestCookies(req.headers.cookie);
  const hasSessionOrCsrfCookie = Boolean(
    req.authSession ||
      cookies[AUTH_COOKIE_NAME] ||
      cookies[CUST_PROFILE_COOKIE] ||
      cookies[CSRF_COOKIE_NAME]
  );
  if (hasSessionOrCsrfCookie && !verifyCsrfHeaderAgainstCookie(req)) {
    return res.status(403).json({
      ok: false,
      error: 'رمز الحماية (CSRF) مفقود أو غير صالح، يرجى تحديث الصفحة والمحاولة مجدداً.',
    });
  }

  return next();
});

app.get('/api/auth/csrf', (req, res) => {
  setNoStoreApiHeaders(res, true);
  const csrfToken = ensureCsrfCookie(req, res);
  return res.json({ ok: true, csrfToken });
});

// 0. Health Check endpoint for Hostinger / reverse proxies
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    env: isProduction ? 'production' : 'development',
    uptime: Math.round(process.uptime()),
  });
});

function getStoreHttpStatus(_err: unknown): number {
  return 500;
}

function buildStoreErrorPayload(err: unknown, fallbackMsg?: string) {
  if (err) {
    console.error('[Store Error]', formatStoreError(err));
  }
  return {
    ok: false as const,
    error: fallbackMsg || 'تعذر تنفيذ العملية حالياً، يرجى المحاولة مجدداً.',
  };
}

function resolveEffectiveAdminPermissions(req: Request) {
  const ses = req.authSession;
  if (ses && (ses.role === 'owner' || !ses.staffId)) {
    return FULL_OWNER_PERMISSIONS;
  }
  return req.authPermissions || normalizeHierarchicalPermissions(ses?.permissions);
}

function canAdminAccessStore(req: Request, targetRid: string, targetIsDemo?: boolean): boolean {
  const ses = req.authSession;
  if (!ses || !ses.admin) return false;
  if (ses.role === 'owner' || !ses.staffId) return true;
  const perms = resolveEffectiveAdminPermissions(req) as Record<string, unknown>;
  if (targetRid === 'demo' || targetIsDemo === true) {
    return Boolean(perms.canEditDemoMenu || perms.canImpersonatePartner || perms.canManageRestaurants || perms.canCreatePartner);
  }
  return Boolean(perms.canImpersonatePartner || perms.canManageRestaurants);
}

let cachedVisitorDbPayload: { version: number; jsonPayload: string } | null = null;

function setNoStoreApiHeaders(res: Response, varySession = false): void {
  res.removeHeader('ETag');
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('CDN-Cache-Control', 'no-store');
  res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
  res.setHeader('Surrogate-Control', 'no-store');
  res.setHeader('Vary', varySession ? 'Cookie, Authorization, Accept-Encoding' : 'Accept-Encoding');
}

// 1. Role-Scoped & Hardened Database Endpoints
app.get('/api/db', async (req, res) => {
  setNoStoreApiHeaders(res, true);
  try {
    const currentVersion = getStoreVersion();
    res.setHeader('X-Store-Version', String(currentVersion));
    const requestedVersion = Number(req.query.v || 0);
    if (Number.isFinite(requestedVersion) && requestedVersion > 0 && requestedVersion === currentVersion) {
      return res.json({ ok: true, unchanged: true, version: currentVersion });
    }

    const ses = req.authSession;
    if (!ses && cachedVisitorDbPayload && cachedVisitorDbPayload.version === currentVersion) {
      return res
        .status(200)
        .setHeader('Content-Type', 'application/json; charset=utf-8')
        .send(cachedVisitorDbPayload.jsonPayload);
    }

    const allData = await readAll(false);
    const buckets = getSnapshotBuckets(allData);
    const out: Record<string, unknown> = {};

    if (ses?.admin) {
      const perms = resolveEffectiveAdminPermissions(req);
      for (const [k, v] of Object.entries(allData)) {
        if (k.startsWith('accounts/')) {
          if (perms.canManageRestaurants || ses.accountId === k.slice('accounts/'.length)) {
            out[k] = sanitizeRecordSecrets(v);
          }
        } else if (k.startsWith('staff/')) {
          if (perms.canManageStaff || ses.staffId === k.slice('staff/'.length)) {
            out[k] = sanitizeRecordSecrets(v);
          }
        } else if (k.startsWith('notes/')) {
          if (perms.canUseNotes) {
            out[k] = v;
          }
        } else if (k.startsWith('reports/')) {
          if (perms.canViewReports) {
            out[k] = v;
          }
        } else if (k.startsWith('orders/') || k.startsWith('loyalty/')) {
          if (perms.canManageRestaurants || perms.canImpersonatePartner || perms.canViewReports) {
            out[k] = sanitizeRecordSecrets(v);
          }
        } else if (k.startsWith('logs/')) {
          if (perms.canManageSettings || perms.canManageStaff || perms.canManageRestaurants) {
            out[k] = sanitizeRecordSecrets(v);
          }
        } else if (k.startsWith('finance_expenses/') || k.startsWith('finance_profits/') || k === 'settings/finance') {
          if (perms.canManageFinance) {
            out[k] = v;
          }
        } else if (
          k.startsWith('custom_font_files/') ||
          k.startsWith('internal_secrets/') ||
          k.startsWith('customer_profiles/') ||
          k.startsWith('media_owners/')
        ) {
          // Server-only records: signing keys, customer contact data, upload ownership
          continue;
        } else {
          out[k] = sanitizeRecordSecrets(v);
        }
      }
      return res.json(out);
    }

    for (const [k, v] of buckets.settingsAndMeta) {
      if (k !== 'settings/finance') {
        out[k] = sanitizeRecordSecrets(v);
      }
    }
    for (const [rid, rec] of buckets.restaurants.entries()) {
      out[`restaurants/${rid}`] = sanitizeRecordSecrets(rec);
    }
    for (const entries of buckets.catsByRid.values()) {
      for (const [k, rec] of entries) {
        out[k] = sanitizeRecordSecrets(rec);
      }
    }
    for (const entries of buckets.itemsByRid.values()) {
      for (const [k, rec] of entries) {
        out[k] = sanitizeRecordSecrets(rec);
      }
    }

    if (ses && ses.role === 'partner') {
      const ownerRid = ses.personalRid || ses.rid;
      const ownedRids = getOwnedPartnerRids(allData, ownerRid, ses);
      for (const ownedRid of ownedRids) {
        const orderList = buckets.ordersByRid.get(ownedRid);
        if (orderList) {
          for (const [k, rec] of orderList) out[k] = sanitizeRecordSecrets(rec);
        }
        const reportList = buckets.reportsByRid.get(ownedRid);
        if (reportList) {
          for (const [k, rec] of reportList) out[k] = sanitizeRecordSecrets(rec);
        }
        const loyaltyList = buckets.loyaltyByRid.get(ownedRid);
        if (loyaltyList) {
          for (const [k, rec] of loyaltyList) out[k] = sanitizeRecordSecrets(rec);
        }
      }
      if (ses.accountId && allData[`accounts/${ses.accountId}`] !== undefined) {
        out[`accounts/${ses.accountId}`] = sanitizeRecordSecrets(allData[`accounts/${ses.accountId}`]);
      }
      return res.json(out);
    }

    // Unauthenticated visitor: cache pre-serialized public storefront catalog & settings payload by store version
    const latestVersion = getStoreVersion();
    const jsonPayload = JSON.stringify(out);
    cachedVisitorDbPayload = { version: latestVersion, jsonPayload };
    return res.status(200).setHeader('Content-Type', 'application/json; charset=utf-8').send(jsonPayload);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json(buildStoreErrorPayload(err));
  }
});

app.post('/api/db', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid database payload' });
    }
    const payload = body as { put?: Record<string, unknown>; del?: string[] };
    const allData = await readAll(false);
    if (!allData['restaurants/demo']) {
      await ensureDemoTotersDefaultInStore().catch(() => false);
      const demoSeed = getMemoryStoreSnapshot(false)['restaurants/demo'];
      if (demoSeed) allData['restaurants/demo'] = demoSeed;
    }
    const ses = req.authSession || null;
    const filteredPut: Record<string, unknown> = {};
    const filteredDel: string[] = [];

    const checkKeyWritable = (key: string, val: unknown, isDelete: boolean): boolean => {
      if (!isSafeStoreKey(key)) return false;

      // Any visitor, guest, partner, or staff can place a NEW pending customer order on any active store
      if (!isDelete && key.startsWith('orders/') && !Object.prototype.hasOwnProperty.call(allData, key)) {
        if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
        const ord = val as Record<string, unknown>;
        const rid = String(ord.rid || '').trim();
        if (!rid || !allData[`restaurants/${rid}`]) return false;
        const tot = Number(ord.tot ?? ord.total ?? 0);
        if (!Number.isFinite(tot) || tot < 0) return false;

        const canManageTarget = Boolean(
          (ses?.admin && resolveEffectiveAdminPermissions(req).canManageRestaurants) ||
            (ses && !ses.admin && getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses).has(rid))
        );
        if (!canManageTarget) {
          filteredPut[key] = {
            ...ord,
            rid,
            st: 'new',
            status: 'pending',
          };
          return false; // handled sanitized new order write
        }
        return true;
      }

      // Guest visitor: only permitted to place new pending customer orders
      if (!ses) {
        return false;
      }

      // Partner user: strictly scoped to own stores + child branches
      if (!ses.admin) {
        const ownerRid = ses.personalRid || ses.rid;
        const ownedRids = getOwnedPartnerRids(allData, ownerRid, ses);

        if (key.startsWith('restaurants/') && !key.slice('restaurants/'.length).includes('/')) {
          const rid = key.slice('restaurants/'.length);
          if (isDelete) {
            const existing = allData[key] as Record<string, unknown> | undefined;
            const isBranchRec = Boolean(existing && (existing.isBranch || existing.parentRid));
            return isBranchRec && rid !== ownerRid && ownedRids.has(rid);
          }
          if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
          const existing = allData[key] as Record<string, unknown> | undefined;
          const nextObj = { ...(val as Record<string, unknown>) };
          const plansList = extractPlansList(allData['settings/plans']);
          const subRules = normalizeSubdomainRules((allData['settings/site'] as Record<string, unknown>) || null);
          const takenSlugs = collectTakenSlugsFromAllData(allData, rid);

          if (existing) {
            if (!ownedRids.has(rid)) return false;
            // Prevent client-side plan escalation, expiry extension, or suspension bypass
            nextObj.planId = existing.planId;
            nextObj.p = existing.p;
            nextObj.e = existing.e;
            nextObj.isPaid = existing.isPaid;
            nextObj.a = existing.a;
            // The verified badge is granted by platform admins only
            if (existing.verifiedPartner !== undefined) nextObj.verifiedPartner = existing.verifiedPartner;
            else delete nextObj.verifiedPartner;
            if (existing.parentRid) nextObj.parentRid = existing.parentRid;
            if (existing.isBranch !== undefined) nextObj.isBranch = existing.isBranch;
            preserveRestaurantOrderNotificationFields(nextObj, existing);
            sanitizeRestaurantLinksInObject(nextObj);

            const { isPaid } = isPaidPlanForRestaurant(existing as StoreRecord, plansList);
            const existingSlug = sanitizeSubdomainValue(String(existing.slug || ''));
            const requestedSlug = sanitizeSubdomainValue(String(nextObj.slug || ''));

            if (!isPaid) {
              nextObj.slug = existingSlug && isValidSixCharCode(existingSlug) && !takenSlugs.has(existingSlug)
                ? existingSlug
                : existingSlug || generateUniqueMenuCode(takenSlugs);
              nextObj.subdomain = '';
            } else if (requestedSlug && requestedSlug !== existingSlug) {
              const check = validatePathSlugFormat(requestedSlug, subRules);
              if (check.valid && !takenSlugs.has(requestedSlug)) {
                nextObj.slug = requestedSlug;
                nextObj.subdomain = subRules.enabled ? requestedSlug : '';
              } else {
                nextObj.slug = existingSlug || generateUniqueMenuCode(takenSlugs);
                nextObj.subdomain = subRules.enabled ? String(nextObj.slug) : '';
              }
            } else {
              nextObj.slug = existingSlug || generateUniqueMenuCode(takenSlugs);
              nextObj.subdomain = subRules.enabled ? String(nextObj.slug) : '';
            }

            filteredPut[key] = nextObj;
            return false; // handled custom sanitized write
          } else {
            // Creating a new branch under any owned primary store
            const targetParentRid = String(nextObj.parentRid || ownerRid || '').trim();
            if (!targetParentRid || !ownedRids.has(targetParentRid)) return false;
            const parentRest = allData[`restaurants/${targetParentRid}`] as Record<string, unknown> | undefined;
            if (!parentRest) return false;
            nextObj.parentRid = targetParentRid;
            nextObj.isBranch = true;
            nextObj.planId = parentRest.planId;
            nextObj.p = parentRest.p;
            nextObj.e = parentRest.e;
            nextObj.isPaid = parentRest.isPaid;
            nextObj.a = parentRest.a === 0 ? 0 : 1;
            if (parentRest.verifiedPartner !== undefined) nextObj.verifiedPartner = parentRest.verifiedPartner;
            else delete nextObj.verifiedPartner;
            // New branches start with independent Telegram linking (never inherited from main branch)
            nextObj.telegramPhone = '';
            nextObj.telegramChatId = '';
            nextObj.telegramUsername = '';
            nextObj.telegramLinked = false;
            nextObj.telegramUnlinkedManually = true;

            const { isPaid } = isPaidPlanForRestaurant(parentRest as StoreRecord, plansList);
            const requestedSlug = sanitizeSubdomainValue(String(nextObj.slug || ''));
            const check = requestedSlug ? validatePathSlugFormat(requestedSlug, subRules) : { valid: false };
            if (isPaid && requestedSlug && check.valid && !takenSlugs.has(requestedSlug)) {
              nextObj.slug = requestedSlug;
              nextObj.subdomain = subRules.enabled ? requestedSlug : '';
            } else {
              nextObj.slug = generateUniqueMenuCode(takenSlugs);
              nextObj.subdomain = '';
            }
            sanitizeRestaurantLinksInObject(nextObj);

            filteredPut[key] = nextObj;
            return false;
          }
        }

        if (key.startsWith('cats/') || key.startsWith('items/') || key.startsWith('orders/') || key.startsWith('loyalty/')) {
          if (isDelete) {
            const existing = allData[key] as Record<string, unknown> | undefined;
            return Boolean(existing && ownedRids.has(String(existing.rid || '')));
          }
          if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
          const rec = val as Record<string, unknown>;
          // Overwriting an existing record requires owning it as it is now, not just the new rid.
          const existingRec = allData[key] as Record<string, unknown> | undefined;
          if (existingRec && !ownedRids.has(String(existingRec.rid || ''))) return false;
          return ownedRids.has(String(rec.rid || ''));
        }

        if (key.startsWith('reports/')) {
          if (isDelete || Object.prototype.hasOwnProperty.call(allData, key)) return false;
          if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
          const rep = val as Record<string, unknown>;
          const rid = String(rep.rid || '').trim();
          const msg = String(rep.message || '').trim();
          return Boolean(rid && ownedRids.has(rid) && msg.length > 0);
        }

        if (key.startsWith('logs/')) {
          if (isDelete || Object.prototype.hasOwnProperty.call(allData, key)) return false;
          if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
          const rawLog = val as Record<string, unknown>;
          filteredPut[key] = {
            id: key.slice('logs/'.length),
            at: Date.now(),
            actor: ses.phone || ses.email || ses.name || 'partner',
            action: String(rawLog.action || '').trim().slice(0, 120),
            details: String(rawLog.details || '').trim().slice(0, 400),
            type: String(rawLog.type || 'store').trim().slice(0, 32),
          };
          return false;
        }
        return false;
      }

      // Admin or Staff: check hierarchical permissions per collection
      const perms = resolveEffectiveAdminPermissions(req);

      if (key === 'settings/finance' || key.startsWith('finance_expenses/') || key.startsWith('finance_profits/')) {
        return Boolean(perms.canManageFinance);
      }
      if (key === 'settings/plans') {
        return Boolean(perms.canManagePlans);
      }
      if (key === 'settings/theme') {
        return Boolean(perms.canManageSettings || perms.canManageThemeMode);
      }
      if (key === 'settings/home') {
        return Boolean(perms.canManageSettings || perms.canEditHomePage);
      }
      if (key === 'settings/tabs') {
        return Boolean(perms.canManageSettings || perms.canReorderTabs || perms.canEditTabLabels);
      }
      if (key === 'settings/tab_labels') {
        return Boolean(perms.canManageSettings || perms.canEditTabLabels);
      }
      if (key === 'settings/site' || key === 'settings/subdomains') {
        return Boolean(perms.canManageSettings || perms.canManageSubdomains);
      }
      if (key.startsWith('settings/')) {
        return Boolean(perms.canManageSettings);
      }
      if (key === 'restaurants/demo') {
        return Boolean(
          perms.canManageRestaurants ||
            perms.canCreatePartner ||
            (perms as Record<string, unknown>).canEditDemoMenu
        );
      }
      if (key.startsWith('restaurants/')) {
        if (isDelete) return Boolean(perms.canDeletePartner);
        if (!perms.canManageRestaurants && !perms.canEditPartnerProfile && !perms.canEditPartnerPlan && !perms.canSuspendPartner && !perms.canEditPartnerLinks) {
          return false;
        }
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          const existing = allData[key] as Record<string, unknown> | undefined;
          const nextObj = { ...(val as Record<string, unknown>) };
          if (existing) {
            preserveRestaurantOrderNotificationFields(nextObj, existing);
            sanitizeRestaurantLinksInObject(nextObj);
          }
          filteredPut[key] = nextObj;
          return false;
        }
        return true;
      }
      if (key.startsWith('cats/') || key.startsWith('items/')) {
        return Boolean(perms.canManageRestaurants);
      }
      if (key.startsWith('orders/') || key.startsWith('loyalty/')) {
        return Boolean(perms.canManageRestaurants);
      }
      if (key.startsWith('accounts/')) {
        if (isDelete) return Boolean(perms.canDeletePartner && ses.role === 'owner');
        if (ses.role !== 'owner') return false;
        // Preserve existing pw if sanitized client omitted it
        const existing = allData[key] as Record<string, unknown> | undefined;
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          const nextObj = { ...(val as Record<string, unknown>) };
          if (!nextObj.pw && existing?.pw) nextObj.pw = existing.pw;
          filteredPut[key] = nextObj;
        }
        return false;
      }
      if (key.startsWith('staff/')) {
        if (!perms.canManageStaff) return false;
        if (!isDelete && val && typeof val === 'object' && !Array.isArray(val)) {
          const existing = allData[key] as Record<string, unknown> | undefined;
          const nextObj = { ...(val as Record<string, unknown>) };
          if (!nextObj.passwordHash && existing?.passwordHash) nextObj.passwordHash = existing.passwordHash;
          filteredPut[key] = nextObj;
          return false;
        }
        return true;
      }
      if (key.startsWith('notes/')) {
        return Boolean(perms.canUseNotes);
      }
      if (key.startsWith('reports/')) {
        return Boolean(perms.canManageRestaurants || perms.canManageSettings);
      }
      if (key.startsWith('logs/')) {
        if (isDelete || Object.prototype.hasOwnProperty.call(allData, key)) return false;
        if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
        const rawLog = val as Record<string, unknown>;
        filteredPut[key] = {
          id: key.slice('logs/'.length),
          at: Date.now(),
          actor: ses.phone || ses.email || ses.name || 'admin',
          action: String(rawLog.action || '').trim().slice(0, 120),
          details: String(rawLog.details || '').trim().slice(0, 400),
          type: String(rawLog.type || 'system').trim().slice(0, 32),
        };
        return false;
      }
      if (key === 'initialized_v6' || key.startsWith('migrations/')) {
        return Boolean(perms.canManageSettings || ses.role === 'owner');
      }
      return false;
    };

    if (payload.put && typeof payload.put === 'object' && !Array.isArray(payload.put)) {
      for (const [k, v] of Object.entries(payload.put)) {
        if (checkKeyWritable(k, v, false)) {
          filteredPut[k] = sanitizeMenuRecord(k, v);
        }
      }
      // Never let a stale device copy of the studio list erase images uploaded from another device
      for (const [k, v] of Object.entries(filteredPut)) {
        if (!k.startsWith('restaurants/') || k.slice('restaurants/'.length).includes('/')) continue;
        if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
        filteredPut[k] = mergeRestaurantMediaLibrary(
          v as Record<string, unknown>,
          allData[k] as Record<string, unknown> | undefined
        );
      }
    }
    if (Array.isArray(payload.del)) {
      for (const k of payload.del) {
        if (typeof k === 'string' && checkKeyWritable(k, undefined, true)) {
          filteredDel.push(k);
        }
      }
    }

    const hasFilteredWrites = Object.keys(filteredPut).length > 0 || filteredDel.length > 0;
    const requestedWrites =
      (payload.put ? Object.keys(payload.put).length : 0) + (Array.isArray(payload.del) ? payload.del.length : 0);

    if (requestedWrites > 0 && !hasFilteredWrites) {
      return res.status(ses ? 403 : 401).json({
        ok: false,
        error: ses ? 'ليست لديك صلاحية لتعديل هذه البيانات.' : 'يرجى تسجيل الدخول لإجراء هذه العملية.',
      });
    }

    const dbGuard = hasFilteredWrites
      ? await checkMysqlWriteReady()
      : ({ ok: true, configured: isMysqlConfigured() } as const);
    if (!dbGuard.ok) {
      console.error('[POST /api/db][MySQL] Write blocked:', dbGuard.error);
      return res.status(dbGuard.status).json({ ok: false, error: dbGuard.error });
    }

    const newOrderDrafts: Array<{
      key: string;
      restKey: string;
      rest: Record<string, unknown>;
      ord: Record<string, unknown>;
      rid: string;
      canManageTarget: boolean;
    }> = [];

    if (hasFilteredWrites) {
      for (const [k, v] of Object.entries(filteredPut)) {
        if (
          k.startsWith('orders/') &&
          !Object.prototype.hasOwnProperty.call(allData, k) &&
          v &&
          typeof v === 'object' &&
          !Array.isArray(v)
        ) {
          const ord = v as Record<string, unknown>;
          const rid = String(ord.rid || '').trim();
          const currentRest = (filteredPut[`restaurants/${rid}`] || allData[`restaurants/${rid}`]) as
            | Record<string, unknown>
            | undefined;
          if (currentRest) {
            const canManageTarget = Boolean(
              (ses?.admin && resolveEffectiveAdminPermissions(req).canManageRestaurants) ||
                (ses && !ses.admin && getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses).has(rid))
            );
            if (!canManageTarget && currentRest.a === 0) {
              return res.status(403).json({
                ok: false,
                error: 'هذا المتجر متوقف حالياً عن استقبال الطلبات.',
              });
            }
            const pricingRes = recalculateOrderPricing({
              order: ord,
              restaurant: currentRest,
              allData,
              isNewOrder: true,
              allowManagerCustomItems: canManageTarget,
            });
            if (!pricingRes.ok) {
              return res.status(pricingRes.status).json({
                ok: false,
                error: pricingRes.error,
              });
            }
            newOrderDrafts.push({
              key: k,
              restKey: `restaurants/${rid}`,
              rest: currentRest,
              ord: pricingRes.order,
              rid,
              canManageTarget,
            });
          }
        }
      }
    }

    const newReportEvents: Array<{ rep: Record<string, unknown> }> = [];
    if (hasFilteredWrites) {
      let maxReportSeq = 0;
      for (const [ak, av] of Object.entries(allData)) {
        if (ak.startsWith('reports/') && av && typeof av === 'object' && !Array.isArray(av)) {
          const rec = av as Record<string, unknown>;
          const s = Number(rec.reportSeq || rec.seq || 0);
          if (Number.isFinite(s) && s > maxReportSeq) maxReportSeq = s;
        }
      }
      const existingReportsCount = Object.keys(allData).filter((ak) => ak.startsWith('reports/')).length;
      let nextReportSeqCursor = Math.max(maxReportSeq, existingReportsCount);

      for (const [k, v] of Object.entries(filteredPut)) {
        if (
          k.startsWith('reports/') &&
          !Object.prototype.hasOwnProperty.call(allData, k) &&
          v &&
          typeof v === 'object' &&
          !Array.isArray(v)
        ) {
          const rep = v as Record<string, unknown>;
          nextReportSeqCursor += 1;
          const updatedReport: Record<string, unknown> = {
            ...rep,
            seq: nextReportSeqCursor,
            reportSeq: nextReportSeqCursor,
          };
          filteredPut[k] = updatedReport;
          newReportEvents.push({ rep: updatedReport });
        }
      }
    }

    const newOrderEvents: Array<{
      rest: Record<string, unknown>;
      ord: Record<string, unknown>;
      rid: string;
      orderSeq: number;
      orderNumber: string;
    }> = [];
    const remainingPut: Record<string, unknown> = { ...filteredPut };
    let orderPersisted = false;

    if (newOrderDrafts.length > 0) {
      const latestRestByRid = new Map<string, Record<string, unknown>>();
      const cacheEntries: Record<string, unknown> = {};
      const actorLabel = ses?.phone || ses?.email || ses?.name || '';
      const clientIp = resolveClientIp(req) || undefined;

      for (const draft of newOrderDrafts) {
        const currentRest = latestRestByRid.get(draft.rid) || draft.rest;
        const txRes = await createOrderTransaction({
          order: draft.ord,
          restaurant: currentRest,
          actor: actorLabel || undefined,
          ip: clientIp,
        });
        orderPersisted = orderPersisted || txRes.persisted;
        latestRestByRid.set(draft.rid, txRes.restaurant);
        cacheEntries[draft.key] = txRes.order;
        cacheEntries[draft.restKey] = txRes.restaurant;
        delete remainingPut[draft.key];
        delete remainingPut[draft.restKey];
        newOrderEvents.push({
          rest: txRes.restaurant,
          ord: txRes.order,
          rid: draft.rid,
          orderSeq: txRes.orderSeq,
          orderNumber: txRes.orderNumber,
        });
      }
      commitCoreEntriesToCache(cacheEntries);
    }

    const loyaltyUpdates: Record<string, { phone: string; name: string; earned: number; points: number }> = {};
    if (newOrderEvents.length > 0) {
      for (const ev of newOrderEvents) {
        const addonsObj = (ev.rest.addons && typeof ev.rest.addons === 'object' ? ev.rest.addons : {}) as Record<string, any>;
        const lpCfg = addonsObj.loyaltyPoints;
        if (lpCfg && lpCfg.enabled) {
          const rawPhone = String(ev.ord.phone || '').trim();
          const digits = rawPhone.replace(/[\s\-()+]/g, '');
          const normPhone = digits.startsWith('964') && digits.length >= 12 ? `0${digits.slice(3)}` : digits;
          if (normPhone.length >= 7) {
            const rate = Math.max(1, Number(lpCfg.pointsPerThousand || 1));
            const amount = Math.max(0, Number(ev.ord.tot ?? ev.ord.total ?? 0));
            const earned = Math.floor(amount / 1000) * rate;
            const loyaltyKey = `loyalty/${ev.rid}__${normPhone}`;
            const existingLoyalty = (remainingPut[loyaltyKey] || allData[loyaltyKey]) as Record<string, unknown> | undefined;
            const prevPoints = Math.max(0, Number(existingLoyalty?.points || 0));
            const newPoints = prevPoints + earned;
            const customerName = String(ev.ord.name || '').trim() || String(existingLoyalty?.name || '').trim() || 'زبون';
            const nowTs = Date.now();
            remainingPut[loyaltyKey] = {
              id: `${ev.rid}__${normPhone}`,
              rid: ev.rid,
              phone: normPhone,
              name: customerName,
              points: newPoints,
              totalOrders: Math.max(0, Number(existingLoyalty?.totalOrders || 0)) + 1,
              totalSpent: Math.max(0, Number(existingLoyalty?.totalSpent || 0)) + amount,
              createdAt: Number(existingLoyalty?.createdAt || nowTs),
              updatedAt: nowTs,
            };
            if (ev.ord.id) {
              loyaltyUpdates[String(ev.ord.id)] = {
                phone: normPhone,
                name: customerName,
                earned,
                points: newPoints,
              };
            }
          }
        }
      }
    }

    const hasRemainingWrites = Object.keys(remainingPut).length > 0 || filteredDel.length > 0;
    const result = hasRemainingWrites
      ? await applyChanges({ put: remainingPut, del: filteredDel }, false)
      : { persisted: orderPersisted };

    const persistedOk = orderPersisted || result.persisted;
    if (
      dbGuard.configured &&
      (hasRemainingWrites || newOrderDrafts.length > 0) &&
      (!persistedOk || getDatabaseAdapter().driver !== 'database')
    ) {
      const mysqlErr = getLastMysqlError();
      console.error('[POST /api/db][MySQL] Failed to persist changes to MySQL:', mysqlErr || 'persisted=false');
      return res.status(500).json({
        ok: false,
        error: 'تعذر حفظ التغييرات في قاعدة البيانات، يرجى المحاولة مجدداً.',
      });
    }

    if (hasRemainingWrites && ses) {
      const changedSettingsKeys = Object.keys(remainingPut).filter((k) => k.startsWith('settings/'));
      if (changedSettingsKeys.length > 0) {
        const actorLabel = ses.phone || ses.email || ses.name || 'admin';
        await recordChangeLog({
          action: 'تحديث إعدادات المنصة',
          entityType: 'settings',
          entityId: changedSettingsKeys[0],
          actor: actorLabel,
          details: `تعديل مفاتيح الإعدادات: ${changedSettingsKeys.join(', ')}`,
          ip: resolveClientIp(req) || undefined,
          type: 'settings',
        }).catch(() => {});
      }
    }

    let telegramDispatch: { sent: boolean; reason?: string } | undefined;
    if (newOrderEvents.length > 0) {
      for (const ev of newOrderEvents) {
        const restPayload = { ...ev.rest, id: ev.rest.id || ev.rid };
        const [tgRes] = await Promise.all([
          sendOrderNotificationToTelegram(restPayload, ev.ord).catch((err) => ({
            sent: false,
            reason: err instanceof Error ? err.message : 'error',
          })),
          sendOrderWebPushNotifications(restPayload, ev.ord).catch((err) => {
            console.warn('[WebPush Order]', err instanceof Error ? err.message : err);
            return { sent: 0, removed: 0 };
          }),
        ]);
        telegramDispatch = tgRes;
        if (
          !tgRes.sent &&
          tgRes.reason &&
          tgRes.reason !== 'channel_whatsapp_only' &&
          tgRes.reason !== 'channel_app_only' &&
          tgRes.reason !== 'store_notifications_disabled'
        ) {
          console.warn(`[Telegram Order] Store ${ev.rid} order #${String(ev.ord.orderSeq || ev.ord.seq || '').trim() || String(ev.ord.id || '').slice(-6)} not sent: ${tgRes.reason}`);
        }
      }
    }

    const assignedOrderSeqs =
      newOrderEvents.length > 0
        ? Object.fromEntries(
            newOrderEvents
              .map((ev): [string, number] => [String(ev.ord.id || ''), Number(ev.orderSeq || 0)])
              .filter(([id, seq]) => Boolean(id) && seq > 0)
          )
        : undefined;

    const assignedOrderNumbers =
      newOrderEvents.length > 0
        ? Object.fromEntries(
            newOrderEvents
              .map((ev): [string, string] => [String(ev.ord.id || ''), String(ev.orderNumber || '')])
              .filter(([id, num]) => Boolean(id) && Boolean(num))
          )
        : undefined;

    const assignedReportSeqs =
      newReportEvents.length > 0
        ? Object.fromEntries(
            newReportEvents
              .map((ev): [string, number] => [String(ev.rep.id || ''), Number(ev.rep.reportSeq || 0)])
              .filter(([id, seq]) => Boolean(id) && seq > 0)
          )
        : undefined;

    return res.json({
      ok: true,
      driver: persistedOk ? 'database' : 'memory',
      persisted: persistedOk,
      ...(assignedOrderSeqs ? { assignedOrderSeqs } : {}),
      ...(assignedOrderNumbers ? { assignedOrderNumbers } : {}),
      ...(assignedReportSeqs ? { assignedReportSeqs } : {}),
      ...(Object.keys(loyaltyUpdates).length > 0 ? { loyaltyUpdates } : {}),
      ...(telegramDispatch ? { telegramDispatch } : {}),
    });
  } catch (err: unknown) {
    console.error('[POST /api/db] Error:', err);
    return res.status(getStoreHttpStatus(err)).json(buildStoreErrorPayload(err));
  }
});

const POPULAR_ITEMS_TTL_MS = 180_000;
const popularItemsCache = new Map<
  string,
  { counts: Record<string, number>; totalOrders: number; cachedAt: number }
>();
const inFlightPopularItems = new Map<
  string,
  Promise<{ counts: Record<string, number>; totalOrders: number }>
>();

subscribeStoreChanges((ev) => {
  if (ev.changedKeys.includes('__full_sync__')) {
    popularItemsCache.clear();
    cachedVisitorDbPayload = null;
    return;
  }
  cachedVisitorDbPayload = null;
  const hasOrderChange = ev.changedKeys.some((k) => k.startsWith('orders/'));
  if (!hasOrderChange) return;
  if (ev.rids.length === 0) {
    popularItemsCache.clear();
  } else {
    for (const rid of ev.rids) {
      popularItemsCache.delete(rid);
    }
  }
});

app.get('/api/public/popular-items/:rid', async (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=60');
  try {
    const rid = String(req.params.rid || '').trim();
    if (!rid) {
      return res.json({ ok: true, counts: {}, totalOrders: 0 });
    }
    const now = Date.now();
    const cached = popularItemsCache.get(rid);
    if (cached && now - cached.cachedAt < POPULAR_ITEMS_TTL_MS) {
      return res.json({ ok: true, counts: cached.counts, totalOrders: cached.totalOrders });
    }

    let pending = inFlightPopularItems.get(rid);
    if (!pending) {
      pending = (async () => {
        const allData = await readAll(false);
        const buckets = getSnapshotBuckets(allData);
        const counts: Record<string, number> = {};
        let totalOrders = 0;

        const ridOrders = buckets.ordersByRid.get(rid) || [];
        for (const [, rec] of ridOrders) {
          if (rec.st === 'cancelled' || rec.status === 'cancelled') continue;
          totalOrders += 1;
          const items = Array.isArray(rec.items) ? rec.items : [];
          for (const rawLine of items) {
            if (!rawLine || typeof rawLine !== 'object') continue;
            const line = rawLine as Record<string, unknown>;
            const nameKey = String(line.n || line.name || '').trim().toLowerCase();
            if (!nameKey) continue;
            const qty = Math.max(1, Number(line.q ?? line.qty ?? 1) || 1);
            counts[nameKey] = (counts[nameKey] || 0) + qty;
          }
        }

        const result = { counts, totalOrders };
        popularItemsCache.set(rid, { ...result, cachedAt: Date.now() });
        return result;
      })().finally(() => {
        inFlightPopularItems.delete(rid);
      });
      inFlightPopularItems.set(rid, pending);
    }

    const result = await pending;
    return res.json({ ok: true, counts: result.counts, totalOrders: result.totalOrders });
  } catch (err: unknown) {
    console.error('[GET /api/public/popular-items] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ...buildStoreErrorPayload(err), counts: {}, totalOrders: 0 });
  }
});

const MAX_SSE_CLIENTS = 40;
const SSE_MAX_LIFETIME_MS = 25_000;
let activeSseClients = 0;

interface CachedPublicMenuEntry {
  menuVer: number;
  rid: string;
  mainRid: string;
  slug: string;
  familyRids: Set<string>;
  jsonPayload: string;
  unchangedMap?: Map<number, string>;
}

const publicMenuResponseCache = new Map<string, CachedPublicMenuEntry>();
let publicHomeResponseCache: { menuVer: number; jsonPayload: string; records: Record<string, unknown> } | null = null;
const MAX_PUBLIC_MENU_CACHE = 300;

function getOrResolvePublicMenuCached(
  allData: Record<string, unknown>,
  slugOrId: string
): CachedPublicMenuEntry | null {
  const cacheKey = slugOrId.toLowerCase();
  const cached = publicMenuResponseCache.get(cacheKey);
  if (cached) {
    const liveMenuVer = getRealtimeVersion('menu', cached.familyRids);
    if (liveMenuVer === cached.menuVer) {
      return cached;
    }
  }

  const family = resolvePublicMenuFamily(allData, slugOrId);
  if (!family) {
    publicMenuResponseCache.delete(cacheKey);
    return null;
  }

  const menuVer = getRealtimeVersion('menu', family.familyRids);
  const jsonPayload = JSON.stringify({
    ok: true,
    version: menuVer,
    buildId: SERVER_BUILD_ID,
    rid: family.rid,
    mainRid: family.mainRid,
    slug: family.slug,
    records: family.records,
  });

  if (publicMenuResponseCache.size >= MAX_PUBLIC_MENU_CACHE) {
    const firstKey = publicMenuResponseCache.keys().next().value;
    if (firstKey) publicMenuResponseCache.delete(firstKey);
  }

  const entry: CachedPublicMenuEntry = {
    menuVer,
    rid: family.rid,
    mainRid: family.mainRid,
    slug: family.slug,
    familyRids: family.familyRids,
    jsonPayload,
  };
  publicMenuResponseCache.set(cacheKey, entry);
  return entry;
}

function getOrResolvePublicHomeCached(allData: Record<string, unknown>): {
  menuVer: number;
  jsonPayload: string;
  records: Record<string, unknown>;
} {
  const menuVer = getRealtimeVersion('menu', ['demo']);
  if (publicHomeResponseCache && publicHomeResponseCache.menuVer === menuVer) {
    return publicHomeResponseCache;
  }
  const records = resolvePublicHomeRecords(allData);
  const jsonPayload = JSON.stringify({
    ok: true,
    version: menuVer,
    buildId: SERVER_BUILD_ID,
    records,
  });
  publicHomeResponseCache = { menuVer, jsonPayload, records };
  return publicHomeResponseCache;
}

// Lightweight version polling endpoint (replaces persistent long-lived SSE connections under high proxy/CDN load)
app.get('/api/realtime/version', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const scope = req.query.scope === 'menu' ? 'menu' : 'dashboard';
  const requestedRid = typeof req.query.rid === 'string' ? req.query.rid.trim() : '';

  if (scope === 'dashboard') {
    const ses = req.authSession;
    if (!ses) {
      return res.status(401).json({ ok: false, error: 'يتطلب تسجيل الدخول.' });
    }
    const allData = getMemoryStoreSnapshot(false);
    let targetRids: Iterable<string> | null = null;
    if (!ses.admin) {
      const ownerRid = ses.personalRid || ses.rid;
      const allowedRids = getOwnedPartnerRids(allData, ownerRid, ses);
      if (requestedRid && !allowedRids.has(requestedRid)) {
        return res.status(403).json({ ok: false, error: 'غير مصرح بالوصول.' });
      }
      targetRids = requestedRid ? [requestedRid] : allowedRids;
    } else {
      const targetCheckRid = requestedRid || String(ses.rid || '').trim();
      if (targetCheckRid) {
        const restRec = allData[`restaurants/${targetCheckRid}`] as { isDemoMenu?: boolean } | undefined;
        if (!canAdminAccessStore(req, targetCheckRid, restRec?.isDemoMenu)) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الوصول.' });
        }
        targetRids = [targetCheckRid];
      } else {
        const perms = resolveEffectiveAdminPermissions(req);
        if (!perms.canManageRestaurants && !perms.canImpersonatePartner) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الوصول.' });
        }
      }
    }
    const version = getRealtimeVersion('dashboard', targetRids);
    return res.json({ ok: true, scope: 'dashboard', version });
  }

  if (!requestedRid) {
    return res.status(400).json({ ok: false, error: 'Menu rid required' });
  }
  const cacheKey = requestedRid.toLowerCase();
  const cached = publicMenuResponseCache.get(cacheKey);
  if (cached) {
    const version = getRealtimeVersion('menu', cached.familyRids);
    return res.json({ ok: true, scope: 'menu', version });
  }
  const allData = getMemoryStoreSnapshot(false);
  const family = resolvePublicMenuFamily(allData, requestedRid);
  const familyRids = family ? family.familyRids : [requestedRid];
  const version = getRealtimeVersion('menu', familyRids);
  return res.json({ ok: true, scope: 'menu', version });
});

// Bounded SSE endpoint kept for backward compatibility (rotates cleanly every 25s to prevent 120s proxy 500s)
app.get('/api/realtime/events', (req, res) => {
  const scope = req.query.scope === 'menu' ? 'menu' : 'dashboard';
  const requestedRid = typeof req.query.rid === 'string' ? req.query.rid.trim() : '';

  const allData = getMemoryStoreSnapshot(false);
  let allowedRids: Set<string> | null = null;

  if (scope === 'dashboard') {
    const ses = req.authSession;
    if (!ses) {
      return res.status(401).json({ ok: false, error: 'يتطلب تسجيل الدخول.' });
    }
    if (!ses.admin) {
      const ownerRid = ses.personalRid || ses.rid;
      allowedRids = getOwnedPartnerRids(allData, ownerRid, ses);
      if (requestedRid && !allowedRids.has(requestedRid)) {
        return res.status(403).json({ ok: false, error: 'غير مصرح بالوصول.' });
      }
    } else {
      const targetCheckRid = requestedRid || String(ses.rid || '').trim();
      if (targetCheckRid) {
        const restRec = allData[`restaurants/${targetCheckRid}`] as { isDemoMenu?: boolean } | undefined;
        if (!canAdminAccessStore(req, targetCheckRid, restRec?.isDemoMenu)) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الوصول.' });
        }
      } else {
        const perms = resolveEffectiveAdminPermissions(req);
        if (!perms.canManageRestaurants && !perms.canImpersonatePartner) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الوصول.' });
        }
      }
    }
  } else {
    if (!requestedRid) {
      return res.status(400).json({ ok: false, error: 'Menu rid required' });
    }
    const family = resolvePublicMenuFamily(allData, requestedRid);
    allowedRids = family ? family.familyRids : new Set([requestedRid]);
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  if (activeSseClients >= MAX_SSE_CLIENTS) {
    try {
      res.write(`event: reconnect\ndata: ${JSON.stringify({ reason: 'busy' })}\n\n`);
      res.end();
    } catch {
      // ignore closed socket
    }
    return;
  }

  activeSseClients += 1;
  let closed = false;

  const writeEvent = (eventName: string, data: unknown) => {
    if (closed || res.writableEnded || res.destroyed) return;
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      cleanup();
    }
  };

  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let maxLifetimeTimer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe = () => {};

  const cleanup = () => {
    if (closed) return;
    closed = true;
    activeSseClients = Math.max(0, activeSseClients - 1);
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    if (maxLifetimeTimer) {
      clearTimeout(maxLifetimeTimer);
      maxLifetimeTimer = null;
    }
    try {
      unsubscribe();
    } catch {
      // ignore
    }
  };

  writeEvent('ready', { version: getRealtimeVersion(scope, allowedRids) });

  heartbeat = setInterval(() => {
    if (closed || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 15_000);
  heartbeat.unref?.();

  maxLifetimeTimer = setTimeout(() => {
    if (closed) return;
    try {
      if (!res.writableEnded && !res.destroyed) {
        res.write(`event: reconnect\ndata: ${JSON.stringify({ reason: 'rotate' })}\n\n`);
        res.end();
      }
    } catch {
      // ignore
    }
    cleanup();
  }, SSE_MAX_LIFETIME_MS);
  maxLifetimeTimer.unref?.();

  unsubscribe = subscribeStoreChanges((ev) => {
    if (closed) return;
    const publicKeys = ev.changedKeys.filter((k) => k === '__full_sync__' || !isReservedInternalKey(k));
    if (publicKeys.length === 0) return;

    const isFullSync = publicKeys.includes('__full_sync__');
    if (scope === 'menu') {
      const hasCatalogChange =
        isFullSync ||
        publicKeys.some(
          (k) =>
            k.startsWith('restaurants/') ||
            k.startsWith('cats/') ||
            k.startsWith('items/') ||
            k.startsWith('settings/')
        );
      if (!hasCatalogChange) return;
      if (
        !isFullSync &&
        allowedRids &&
        ev.rids.length > 0 &&
        !ev.rids.some((r) => allowedRids!.has(r)) &&
        !publicKeys.some((k) => k.startsWith('settings/'))
      ) {
        return;
      }
      writeEvent('update', { version: getRealtimeVersion('menu', allowedRids), scope: 'menu' });
      return;
    }

    // Dashboard / Owner notifications scope
    if (!isFullSync && allowedRids) {
      if (requestedRid) {
        const matchesRequested =
          ev.rids.includes(requestedRid) ||
          publicKeys.some((k) => k.startsWith('settings/'));
        if (!matchesRequested && ev.rids.length > 0) return;
      } else if (ev.rids.length > 0 && !ev.rids.some((r) => allowedRids!.has(r))) {
        return;
      }
    }
    writeEvent('update', { version: ev.version, rids: ev.rids });
  });

  req.on('close', cleanup);
  req.on('aborted', cleanup);
  res.on('close', cleanup);
  res.on('finish', cleanup);
  res.on('error', cleanup);
});

// Fast single-menu public payload (eliminates loading all restaurants/categories/items/orders on customer menu entry)
// Hostinger can run several copies of this app (menuplus.io, admin, store subdomains), each with its own
// in-memory store. A setting saved through one copy (e.g. turning the popup off) was never seen by the
// others, so some customers kept the old menu. The public menu re-reads its restaurant record from MySQL
// at most every 10 s per menu and refreshes this copy when it changed.
const publicMenuRestRefreshAt = new Map<string, number>();
async function refreshPublicRestaurantFromDb(allData: Record<string, unknown>, lookup: string): Promise<boolean> {
  try {
    const target = resolveRestaurantEntryByIdOrSlug(allData, lookup);
    if (!target) return false;
    const key = `restaurants/${target.rid}`;
    const now = Date.now();
    if (now - (publicMenuRestRefreshAt.get(key) || 0) < 10_000) return false;
    publicMenuRestRefreshAt.set(key, now);
    if (publicMenuRestRefreshAt.size > 5000) publicMenuRestRefreshAt.clear();
    const before = JSON.stringify(getStoreCacheEntry(key) ?? null);
    const fresh = await getInternalStoreItem(key, { force: true }).catch(() => null);
    if (fresh && JSON.stringify(fresh) !== before) {
      bumpStoreCacheChanges([key], [target.rid]);
      return true;
    }
  } catch {
    // keep serving the copy in memory
  }
  return false;
}

app.get('/api/public/menu/:slugOrId', async (req, res) => {
  setNoStoreApiHeaders(res, false);
  try {
    const slugOrId = decodeURIComponent(String(req.params.slugOrId || '')).trim();
    if (!slugOrId) {
      return res.status(400).json({ ok: false, error: 'Menu identifier required' });
    }
    let allData = await readAll(false);
    if (await refreshPublicRestaurantFromDb(allData, slugOrId)) {
      allData = await readAll(false);
    }
    const cached = getOrResolvePublicMenuCached(allData, slugOrId);
    if (!cached) {
      return res.status(404).json({ ok: false, error: 'Menu not found' });
    }

    res.setHeader('X-Store-Version', String(cached.menuVer));
    res.setHeader('X-App-Build', SERVER_BUILD_ID);

    const requestedVersion = Number(req.query.v || 0);
    if (Number.isFinite(requestedVersion) && requestedVersion > 0 && requestedVersion === cached.menuVer) {
      return res.json({ ok: true, unchanged: true, version: cached.menuVer });
    }

    return res.status(200).setHeader('Content-Type', 'application/json; charset=utf-8').send(cached.jsonPayload);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر تحميل البيانات، حاول مرة أخرى.') });
  }
});

// Fast lightweight payload for landing home & auth pages (avoids downloading all restaurants/cats/items/orders)
app.get('/api/public/home-bootstrap', async (req, res) => {
  setNoStoreApiHeaders(res, false);
  try {
    const allData = await readAll(false);
    const cached = getOrResolvePublicHomeCached(allData);
    res.setHeader('X-Store-Version', String(cached.menuVer));
    res.setHeader('X-App-Build', SERVER_BUILD_ID);

    const requestedVersion = Number(req.query.v || 0);
    if (Number.isFinite(requestedVersion) && requestedVersion > 0 && requestedVersion === cached.menuVer) {
      return res.json({ ok: true, unchanged: true, version: cached.menuVer });
    }
    return res.status(200).setHeader('Content-Type', 'application/json; charset=utf-8').send(cached.jsonPayload);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر تحميل البيانات، حاول مرة أخرى.') });
  }
});

/** Restaurants the admin picked in «تعديل الرئيسية» → المنيوات المميزة. Public fields only. */
const FEATURED_MENUS_MAX = 12;
const FEATURED_LOGO_MAX_CHARS = 150_000;
app.get('/api/public/featured-menus', async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  try {
    const allData = await readAll(false);
    const home = (allData['settings/home'] || {}) as { featured?: { enabled?: boolean; rids?: unknown } };
    const cfg = home.featured || {};
    const rids = Array.isArray(cfg.rids) ? cfg.rids.map((r) => String(r || '').trim()).filter(Boolean) : [];
    if (cfg.enabled === false || rids.length === 0) return res.json({ ok: true, menus: [] });
    const buckets = getSnapshotBuckets(allData);
    const menus: Array<{ id: string; n: string; slug: string; logo?: string }> = [];
    for (const rid of rids.slice(0, FEATURED_MENUS_MAX)) {
      const rest = buckets.restaurants.get(rid);
      if (!rest || rest.a === 0) continue;
      const slug = sanitizeSubdomainValue(String(rest.slug || rest.subdomain || ''));
      if (!slug) continue;
      const logo = typeof rest.logo === 'string' ? rest.logo : '';
      const safeLogo =
        logo && logo.length <= FEATURED_LOGO_MAX_CHARS && (/^https?:\/\//i.test(logo) || /^data:image\//i.test(logo) || logo.startsWith('/'))
          ? logo
          : undefined;
      menus.push({ id: rid, n: String(rest.n || slug).slice(0, 80), slug, ...(safeLogo ? { logo: safeLogo } : {}) });
    }
    return res.json({ ok: true, menus });
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, menus: [], error: formatClientError(err, 'تعذر تحميل البيانات.') });
  }
});

const BOOTSTRAP_RECENT_ORDER_LIMIT = 150;
const BOOTSTRAP_RECENT_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;

// Fast authenticated dashboard bootstrap payload (scoped only to user's owned stores / target menu family)
app.get('/api/dashboard/bootstrap', async (req, res) => {
  setNoStoreApiHeaders(res, true);
  const ses = req.authSession;
  if (!ses) {
    return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
  }
  try {
    await ensureMysqlPersistenceReady().catch(() => null);
    const currentVersion = getStoreVersion();
    res.setHeader('X-Store-Version', String(currentVersion));

    const requestedRidRaw = typeof req.query.rid === 'string' ? req.query.rid.trim() : '';
    const requestedSlugRaw = typeof req.query.slug === 'string' ? req.query.slug.trim() : '';
    const requestedLookup = requestedSlugRaw || requestedRidRaw;
    const requestedVersion = Number(req.query.v || 0);

    if (
      Number.isFinite(requestedVersion) &&
      requestedVersion > 0 &&
      requestedVersion === currentVersion &&
      (!requestedLookup || requestedLookup === ses.rid)
    ) {
      return res.json({
        ok: true,
        unchanged: true,
        version: currentVersion,
        targetRid: String(ses.rid || ses.personalRid || '').trim(),
        session: sanitizeAuthSessionForClient(ses),
      });
    }

    const allData = await readAll(false);
    const buckets = getSnapshotBuckets(allData);
    const ownerRid = ses.personalRid || ses.rid;
    const partnerOwnedRids = ses.admin ? null : getOwnedPartnerRids(allData, ownerRid, ses);

    let targetRid = String(ses.rid || ownerRid || '').trim();
    if (requestedLookup) {
      const resolved = resolveRestaurantEntryByIdOrSlug(allData, requestedLookup);
      if (resolved) {
        if (!ses.admin && partnerOwnedRids && !partnerOwnedRids.has(resolved.rid)) {
          return res.status(403).json({ ok: false, error: 'غير مصرح بالوصول إلى لوحة هذا المتجر.' });
        }
        targetRid = resolved.rid;
      }
    }

    if (ses.admin && !targetRid) {
      return res.status(403).json({
        ok: false,
        noMenuAccount: true,
        error: 'هذا الحساب مخصص لإدارة المنصة فقط ولا يمتلك منيو.',
      });
    }
    if (ses.admin && targetRid) {
      const resolvedRest = buckets.restaurants.get(targetRid);
      if (!canAdminAccessStore(req, targetRid, Boolean(resolvedRest?.isDemoMenu))) {
        return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الوصول إلى لوحة هذا المتجر.' });
      }
    }

    if (
      Number.isFinite(requestedVersion) &&
      requestedVersion > 0 &&
      requestedVersion === currentVersion
    ) {
      return res.json({
        ok: true,
        unchanged: true,
        version: currentVersion,
        targetRid,
        session: sanitizeAuthSessionForClient(ses),
      });
    }

    const targetRest = buckets.restaurants.get(targetRid);
    const targetMainRid = String(targetRest?.parentRid || targetRid).trim() || targetRid;

    const scopedRids = collectFamilyDescendantRids(buckets, [
      ...(partnerOwnedRids ? partnerOwnedRids : []),
      targetRid,
      targetMainRid,
    ]);

    const includeAllOrders = req.query.ordersScope === 'all';
    const scopedOrders: Array<{ key: string; rec: Record<string, unknown>; ts: number; isActive: boolean }> = [];
    const records: Record<string, unknown> = {};

    for (const [k, v] of buckets.settingsAndMeta) {
      if (k !== 'settings/finance') {
        records[k] = sanitizeRecordSecrets(v);
      }
    }

    for (const entryRid of scopedRids) {
      const restRec = buckets.restaurants.get(entryRid);
      if (restRec) {
        records[`restaurants/${entryRid}`] = sanitizeRecordSecrets(restRec);
      }
      const orders = buckets.ordersByRid.get(entryRid);
      if (orders) {
        for (const [k, rec] of orders) {
          const st = String(rec.st || rec.status || 'new').toLowerCase();
          const isActive = st !== 'completed' && st !== 'cancelled';
          scopedOrders.push({ key: k, rec, ts: getOrderEpochMs(rec), isActive });
        }
      }
      const cats = buckets.catsByRid.get(entryRid);
      if (cats) {
        for (const [k, rec] of cats) records[k] = sanitizeRecordSecrets(rec);
      }
      const items = buckets.itemsByRid.get(entryRid);
      if (items) {
        for (const [k, rec] of items) records[k] = sanitizeRecordSecrets(rec);
      }
      const reports = buckets.reportsByRid.get(entryRid);
      if (reports) {
        for (const [k, rec] of reports) records[k] = sanitizeRecordSecrets(rec);
      }
      const loyalty = buckets.loyaltyByRid.get(entryRid);
      if (loyalty) {
        for (const [k, rec] of loyalty) records[k] = sanitizeRecordSecrets(rec);
      }
    }

    if (ses.accountId && allData[`accounts/${ses.accountId}`] !== undefined) {
      records[`accounts/${ses.accountId}`] = sanitizeRecordSecrets(allData[`accounts/${ses.accountId}`]);
    }

    // Always include active/pending orders + recent 60d/150 orders by default; full archive loads on demand
    let returnedOrdersCount = 0;
    if (includeAllOrders || scopedOrders.length <= BOOTSTRAP_RECENT_ORDER_LIMIT) {
      for (const entry of scopedOrders) {
        records[entry.key] = sanitizeRecordSecrets(entry.rec);
        returnedOrdersCount += 1;
      }
    } else {
      const cutoffMs = Date.now() - BOOTSTRAP_RECENT_WINDOW_MS;
      scopedOrders.sort((a, b) => b.ts - a.ts);
      const picked = new Set<string>();
      for (const entry of scopedOrders) {
        if (entry.isActive) {
          records[entry.key] = sanitizeRecordSecrets(entry.rec);
          picked.add(entry.key);
        }
      }
      for (const entry of scopedOrders) {
        if (picked.has(entry.key)) continue;
        if (picked.size < BOOTSTRAP_RECENT_ORDER_LIMIT || (entry.ts >= cutoffMs && picked.size < 250)) {
          records[entry.key] = sanitizeRecordSecrets(entry.rec);
          picked.add(entry.key);
        }
      }
      returnedOrdersCount = picked.size;
    }

    return res.json({
      ok: true,
      version: currentVersion,
      targetRid,
      session: sanitizeAuthSessionForClient(ses),
      ownedRids: Array.from(scopedRids),
      ordersTruncated: returnedOrdersCount < scopedOrders.length,
      totalOrdersCount: scopedOrders.length,
      returnedOrdersCount,
      records,
    });
  } catch (err: unknown) {
    console.error('[GET /api/dashboard/bootstrap] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json(buildStoreErrorPayload(err));
  }
});

// On-demand bounded/archived orders endpoint for dashboard Stats/Orders history
app.get('/api/dashboard/orders', async (req, res) => {
  setNoStoreApiHeaders(res, true);
  const ses = req.authSession;
  if (!ses) {
    return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
  }
  try {
    await ensureMysqlPersistenceReady().catch(() => null);
    // The full archive (stats) re-reads every order; a single page (orders list) reads only that page below.
    if (req.query.scope === 'all') {
      await readPrefixFromStore('orders/', { force: true }).catch(() => null);
    }
    const allData = await readAll(false);
    const buckets = getSnapshotBuckets(allData);
    const ownerRid = ses.personalRid || ses.rid;
    const partnerOwnedRids = ses.admin ? null : getOwnedPartnerRids(allData, ownerRid, ses);
    const requestedRid = typeof req.query.rid === 'string' ? req.query.rid.trim() : '';
    const targetRid = requestedRid || String(ses.rid || ownerRid || '').trim();

    if (!ses.admin && partnerOwnedRids && targetRid && !partnerOwnedRids.has(targetRid)) {
      return res.status(403).json({ ok: false, error: 'غير مصرح بالوصول إلى طلبات هذا المتجر.' });
    }
    if (ses.admin) {
      if (targetRid) {
        const restRec = buckets.restaurants.get(targetRid);
        if (!canAdminAccessStore(req, targetRid, Boolean(restRec?.isDemoMenu))) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الوصول إلى طلبات هذا المتجر.' });
        }
      } else {
        const perms = resolveEffectiveAdminPermissions(req);
        if (!perms.canManageRestaurants && !perms.canImpersonatePartner) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية عرض طلبات المتاجر.' });
        }
      }
    }

    const seedRids: string[] = partnerOwnedRids ? Array.from(partnerOwnedRids) : [];
    if (targetRid) {
      seedRids.push(targetRid);
      const targetRest = buckets.restaurants.get(targetRid);
      const mainRid = String(targetRest?.parentRid || targetRid).trim() || targetRid;
      seedRids.push(mainRid);
    }
    let scopedRids = collectFamilyDescendantRids(buckets, seedRids);
    // POS app: one branch only (access to targetRid was checked above)
    if (req.query.exact === '1' && targetRid) {
      scopedRids = new Set([targetRid]);
    }

    if (req.query.scope !== 'all' && scopedRids.size > 0) {
      const pageOffset = Math.max(0, Number(req.query.offset || 0) || 0);
      const pageLimit = Math.max(1, Math.min(100, Number(req.query.limit || 25) || 25));
      const pageStatus = req.query.st === 'completed' ? 'completed' : undefined;
      const fromDb = await readOrdersPageFromStore(Array.from(scopedRids), pageOffset, pageLimit, pageStatus).catch((err) => {
        console.warn('[GET /api/dashboard/orders] page read failed:', formatStoreError(err));
        return null;
      });
      if (fromDb) {
        let entries = fromDb.entries;
        // First page: add orders the server already holds in memory but the database write has not
        // caught up with yet, so a brand-new order shows here as fast as on the dashboard.
        if (pageOffset === 0 && !pageStatus) {
          const inPage = new Set(entries.map(([k]) => k));
          const oldestTs = entries.length >= pageLimit ? getOrderEpochMs(entries[entries.length - 1][1]) : 0;
          const extra: Array<[string, Record<string, unknown>]> = [];
          for (const rid of scopedRids) {
            for (const [k, rec] of buckets.ordersByRid.get(rid) || []) {
              if (!inPage.has(k) && getOrderEpochMs(rec) >= oldestTs) extra.push([k, rec]);
            }
          }
          if (extra.length) {
            entries = [...extra, ...entries]
              .sort((a, b) => getOrderEpochMs(b[1]) - getOrderEpochMs(a[1]))
              .slice(0, pageLimit);
          }
        }
        const pageRecords: Record<string, unknown> = {};
        for (const [k, rec] of entries) pageRecords[k] = sanitizeRecordSecrets(rec);
        return res.json({
          ok: true,
          totalCount: Math.max(fromDb.total, entries.length),
          returnedCount: entries.length,
          hasMore: pageOffset + entries.length < fromDb.total,
          orderKeys: entries.map(([k]) => k),
          records: pageRecords,
        });
      }
    }

    const orders: Array<{ key: string; order: Record<string, unknown>; ts: number }> = [];
    const orderGroups =
      scopedRids.size > 0
        ? Array.from(scopedRids).map((id) => buckets.ordersByRid.get(id) || [])
        : Array.from(buckets.ordersByRid.values());
    for (const group of orderGroups) {
      for (const [k, rec] of group) {
        orders.push({
          key: k,
          order: sanitizeRecordSecrets(rec),
          ts: getOrderEpochMs(rec),
        });
      }
    }
    orders.sort((a, b) => b.ts - a.ts);
    if (req.query.scope !== 'all' && req.query.st === 'completed') {
      for (let i = orders.length - 1; i >= 0; i--) {
        const o = orders[i].order;
        if (o.st !== 'completed' && o.status !== 'completed') orders.splice(i, 1);
      }
    }

    const scopeAll = req.query.scope === 'all';
    const offset = Math.max(0, Number(req.query.offset || 0) || 0);
    const limit = scopeAll
      ? orders.length
      : Math.max(1, Math.min(500, Number(req.query.limit || 200) || 200));
    const slice = orders.slice(offset, offset + limit);

    const records: Record<string, unknown> = {};
    for (const entry of slice) {
      records[entry.key] = entry.order;
    }

    return res.json({
      ok: true,
      totalCount: orders.length,
      returnedCount: slice.length,
      hasMore: offset + slice.length < orders.length,
      orderKeys: slice.map((e) => e.key),
      records,
    });
  } catch (err: unknown) {
    console.error('[GET /api/dashboard/orders] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json(buildStoreErrorPayload(err));
  }
});

app.get('/api/db-check', requireAdminOrStaff(), async (req, res) => {
  setNoStoreApiHeaders(res, true);
  const ses = req.authSession;
  const perms = resolveEffectiveAdminPermissions(req);
  if (!ses || (ses.role !== 'owner' && !perms.canManageSettings && !perms.canRunMaintenance)) {
    return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية فحص قاعدة البيانات.' });
  }
  const result = await runMysqlDbCheck();
  return res.status(200).json(result);
});

app.get('/api/db-status', async (req, res) => {
  setNoStoreApiHeaders(res, true);
  const mysqlConfigured = isMysqlConfigured();
  try {
    const health = await checkDbHealth();
    const adapterDriver = getDatabaseAdapter().driver;
    const isDegraded = mysqlConfigured && (health.driver === 'memory' || adapterDriver === 'memory' || !health.connected);
    const lastMysqlErr = getLastMysqlError() || health.error;

    if (!req.authSession?.admin) {
      return res.status(200).json({
        ok: true,
        connected: isDegraded ? false : health.connected,
        configured: mysqlConfigured || health.configured,
        driver: isDegraded ? 'memory' : health.driver,
        status: isDegraded ? 'degraded' : 'operational',
      });
    }

    const count = Object.keys(await readAll(false)).length;
    return res.status(200).json({
      ok: true,
      connected: isDegraded ? false : health.connected,
      configured: mysqlConfigured || health.configured,
      driver: isDegraded ? 'memory' : health.driver,
      driverMode: isDegraded ? 'memory' : health.driver,
      health,
      recordsCount: count,
      status: isDegraded ? 'degraded' : 'operational',
      ...(isDegraded && lastMysqlErr ? { error: lastMysqlErr } : {}),
    });
  } catch (err: unknown) {
    console.error('[GET /api/db-status] Error:', formatStoreError(err));
    return res.status(200).json({
      ok: true,
      connected: !mysqlConfigured,
      configured: mysqlConfigured,
      driver: 'memory',
      status: mysqlConfigured ? 'degraded' : 'operational',
    });
  }
});

// 1.5. Verified Cookie-Backed Authentication Endpoints

app.get('/api/auth/me', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  ensureCsrfCookie(req, res);
  return res.json({
    ok: true,
    authenticated: Boolean(req.authSession),
    session: sanitizeAuthSessionForClient(req.authSession || null),
  });
});

let lastAuthLookupSyncAt = 0;

app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const identifier = String(body.identifier || '').trim();
    const fullPhone = String(body.fullPhone || '').trim();
    const password = String(body.password || '').trim();

    if (!identifier || !password) {
      return res.status(400).json({ ok: false, error: 'يرجى إدخال رقم الهاتف أو المعرف وكلمة المرور.' });
    }

    const lockKey = getLoginActorLockKey(req, fullPhone || identifier);
    if (isLoginActorLocked(lockKey)) {
      await recordChangeLog({
        action: 'حظر مؤقت لمحاولات دخول متكررة',
        entityType: 'auth',
        entityId: identifier.slice(0, 64),
        actor: identifier.slice(0, 64),
        details: 'تجاوز حد المحاولات الفاشلة المتكررة',
        ip: resolveClientIp(req) || undefined,
        type: 'auth',
      }).catch(() => {});
      return res.status(429).json({
        ok: false,
        error: 'تم تقييد محاولات الدخول مؤقتاً لكثرة المحاولات الخاطئة، يرجى المحاولة بعد دقائق.',
      });
    }

    await ensureMysqlPersistenceReady().catch(() => null);
    if (getDatabaseAdapter().driver === 'database') {
      const now = Date.now();
      if (now - lastAuthLookupSyncAt > 15_000) {
        lastAuthLookupSyncAt = now;
        await Promise.all([
          readPrefixFromStore('accounts/', { force: true }).catch(() => null),
          readPrefixFromStore('restaurants/', { force: true }).catch(() => null),
        ]);
      }
    }

    const isPrimaryOwnerLogin =
      isPrimaryPlatformOwnerPhone(identifier) || isPrimaryPlatformOwnerPhone(fullPhone);
    const isCapBurgerLogin =
      isCapBurgerAdminPhone(identifier) || isCapBurgerAdminPhone(fullPhone);
    if (isPrimaryOwnerLogin) {
      await ensurePrimaryPlatformOwnerAccount({ forceRead: false }).catch(() => null);
    }
    if (isCapBurgerLogin) {
      await ensureCapBurgerAdminAccount({ forceRead: false }).catch(() => null);
    }

    const allData = await readAll(false);
    const buckets = getSnapshotBuckets(allData);
    const idCandidates = Array.from(new Set([identifier, fullPhone].filter(Boolean)));
    const matchesAnyId = (val: unknown): boolean => {
      if (typeof val !== 'string' || !val.trim()) return false;
      return idCandidates.some((c) => matchesPhoneCandidates(val, c));
    };

    const targetSlug = String(body.targetSlug || '').trim();
    const targetRidParam = String(body.targetRid || '').trim();

    const resolveInitialSessionRid = (
      defaultRid: string,
      isAdminAcc: boolean,
      accountId?: string,
      phoneVal?: string
    ): string => {
      const lookup = targetSlug || targetRidParam;
      if (!lookup) return defaultRid;
      const target = resolveRestaurantEntryByIdOrSlug(allData, lookup);
      if (!target) return defaultRid;
      if (isAdminAcc) return target.rid;
      const owned = getOwnedPartnerRids(allData, defaultRid, {
        admin: false,
        accountId,
        phone: phoneVal || '',
      });
      return owned.has(target.rid) ? target.rid : defaultRid;
    };

    // 2. Staff accounts in staff/* (skip if primary platform owner or Cap Burger admin is logging in)
    for (const [key, val] of buckets.staff) {
      if (isPrimaryOwnerLogin || isCapBurgerLogin) break;
      const stf = val as Record<string, any>;
      if (!matchesAnyId(stf.phone) && !matchesAnyId(stf.email)) continue;

      const credStatus = verifyStoredCredentialWithStatus(
        stf.passwordHash || stf.pw,
        [stf.email, stf.phone, identifier, fullPhone],
        password,
        false
      );
      if (!credStatus.ok) continue;

      if (stf.active === false) {
        return res.status(403).json({ ok: false, error: 'تم إيقاف هذا الحساب من قبل إدارة المنصة.' });
      }
      clearFailedLoginAttempts(lockKey);

      if (credStatus.needsRehash) {
        const upgradedHash = hashPasswordScrypt(password);
        const nextStaff: Record<string, any> = { ...stf, passwordHash: upgradedHash };
        delete nextStaff.pw;
        void upsertRecordInStore(key, nextStaff).catch(() => {});
      }

      const staffId = key.slice('staff/'.length);
      const perms = stf.permissions || {};
      const effectiveRid = resolveInitialSessionRid('', true, undefined, String(stf.phone || ''));
      const ses = await createServerAuthSession(req, res, {
        role: 'staff',
        admin: true,
        staffId,
        ...(effectiveRid ? { rid: effectiveRid, impersonating: true } : { impersonating: false }),
        name: String(stf.name || 'موظف إدارة'),
        email: String(stf.email || stf.phone || ''),
        phone: String(stf.phone || ''),
        roleTitle: String(stf.roleTitle || 'موظف إدارة'),
        permissions: perms,
      });
      ensureCsrfCookie(req, res);
      await recordChangeLog({
        action: 'تسجيل دخول موظف إدارة',
        entityType: 'staff',
        entityId: staffId,
        actor: String(stf.phone || stf.email || identifier),
        details: effectiveRid ? `دخول موظف إدارة (${effectiveRid})` : 'دخول موظف إلى لوحة الإدارة',
        ip: resolveClientIp(req) || undefined,
        type: 'auth',
      }).catch(() => {});
      return res.json({
        ok: true,
        session: sanitizeAuthSessionForClient(ses),
        restaurant: effectiveRid
          ? sanitizeRecordSecrets(buckets.restaurants.get(effectiveRid) || null)
          : null,
      });
    }

    // 3. Admin & Partner accounts in accounts/* (prioritize admin accounts first)
    const accountEntries = [...buckets.accounts].sort(([kA, vA], [kB, vB]) => {
      const aRec = vA as Record<string, any>;
      const bRec = vB as Record<string, any>;
      const aIsAdmin = aRec.admin === true || aRec.r === 'admin' || kA.startsWith('accounts/acc_admin_') ? 0 : 1;
      const bIsAdmin = bRec.admin === true || bRec.r === 'admin' || kB.startsWith('accounts/acc_admin_') ? 0 : 1;
      return aIsAdmin - bIsAdmin;
    });

    for (const [key, val] of accountEntries) {
      const acc = val as Record<string, any>;
      const accId = key.slice('accounts/'.length);
      if (
        !matchesAnyId(acc.email) &&
        !matchesAnyId(acc.googleEmail) &&
        !matchesAnyId(acc.phone) &&
        !matchesAnyId(acc.ph) &&
        !matchesAnyId(acc.projectPhone) &&
        !matchesAnyId(acc.em) &&
        !matchesAnyId(acc.username) &&
        !matchesAnyId(acc.e) &&
        !matchesAnyId(acc.u)
      ) {
        continue;
      }

      const credStatus = verifyStoredCredentialWithStatus(
        acc.pw || acc.passwordHash,
        [acc.email, acc.googleEmail, acc.username, acc.em, acc.phone, acc.e, acc.u, identifier, fullPhone],
        password,
        false
      );
      if (!credStatus.ok) continue;

      if (acc.active === false || acc.isActive === false || Number(acc.is_active ?? 1) === 0) {
        return res.status(403).json({ ok: false, error: 'تم إيقاف هذا الحساب من قبل إدارة المنصة.' });
      }
      clearFailedLoginAttempts(lockKey);

      if (credStatus.needsRehash) {
        const upgradedHash = hashPasswordScrypt(password);
        void upsertRecordInStore(key, {
          ...acc,
          pw: upgradedHash,
          passwordHash: upgradedHash,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }

      // Admin status comes only from the matched account record, never from the phone typed in the request.
      const isOwnerPhoneMatch =
        accId === 'acc_admin_owner' ||
        isPrimaryPlatformOwnerPhone(acc.phone) ||
        isPrimaryPlatformOwnerPhone(acc.ph);
      const isCapBurgerMatch =
        accId === CAP_BURGER_ACCOUNT_ID ||
        isCapBurgerAdminPhone(acc.phone) ||
        isCapBurgerAdminPhone(acc.ph);
      const isAdmin = Boolean(
        acc.admin === true ||
          acc.r === 'admin' ||
          accId.startsWith('acc_admin_') ||
          isOwnerPhoneMatch ||
          isCapBurgerMatch
      );
      if (isOwnerPhoneMatch && (acc.admin !== true || acc.r !== 'admin' || acc.role !== 'owner' || acc.rid)) {
        await ensurePrimaryPlatformOwnerAccount({ forceRead: false }).catch(() => null);
      }
      if (isCapBurgerMatch && (acc.admin !== true || acc.r !== 'admin' || acc.rid !== 'demo')) {
        await ensureCapBurgerAdminAccount({ forceRead: false }).catch(() => null);
      }
      const baseRid = isOwnerPhoneMatch
        ? ''
        : isCapBurgerMatch
        ? 'demo'
        : String(acc.rid || '').trim();
      const phoneStr = String(acc.phone || acc.ph || acc.projectPhone || '');
      const effectiveRid = resolveInitialSessionRid(baseRid, isAdmin, accId, phoneStr);
      const linkedRest = effectiveRid
        ? (buckets.restaurants.get(effectiveRid) as Record<string, any> | undefined)
        : undefined;

      if (!isAdmin && linkedRest && linkedRest.a === 0) {
        return res.status(403).json({ ok: false, error: 'تم إيقاف هذا المتجر مؤقتاً، يرجى التواصل مع الدعم الفني.' });
      }

      if (isAdmin) {
        const ses = await createServerAuthSession(req, res, {
          role: 'owner',
          admin: true,
          accountId: accId,
          ...(effectiveRid ? { rid: effectiveRid } : {}),
          ...(baseRid ? { personalRid: baseRid } : {}),
          impersonating: Boolean(effectiveRid && effectiveRid !== baseRid),
          name: String(
            isOwnerPhoneMatch && /^1{5,}$/.test(String(acc.n || '').trim())
              ? PRIMARY_PLATFORM_OWNER_DISPLAY_NAME
              : acc.n || (isCapBurgerMatch ? 'كاب برجر' : 'مدير المنصة')
          ),
          email: String(acc.em || acc.phone || identifier),
          phone: phoneStr,
          roleTitle: String(
            acc.roleTitle || (isCapBurgerMatch ? CAP_BURGER_ADMIN_TITLE : PRIMARY_PLATFORM_OWNER_TITLE)
          ),
          permissions: FULL_OWNER_PERMISSIONS,
        });
        ensureCsrfCookie(req, res);
        await recordChangeLog({
          action: 'تسجيل دخول الإدارة',
          entityType: 'accounts',
          entityId: accId,
          actor: phoneStr || identifier,
          details: effectiveRid ? `دخول إلى لوحة الإدارة (${effectiveRid})` : 'دخول إلى لوحة الإدارة فقط',
          ip: resolveClientIp(req) || undefined,
          type: 'auth',
        });
        return res.json({
          ok: true,
          session: sanitizeAuthSessionForClient(ses),
          restaurant: sanitizeRecordSecrets(linkedRest || null),
        });
      }

      const targetRestObj = linkedRest;
      const effectivePersonalRid =
        targetRestObj && !targetRestObj.isBranch && !targetRestObj.parentRid
          ? effectiveRid
          : String(targetRestObj?.parentRid || baseRid);

      const ses = await createServerAuthSession(req, res, {
        role: 'partner',
        admin: false,
        accountId: accId,
        rid: effectiveRid,
        personalRid: effectivePersonalRid,
        name: String(acc.n || acc.projectName || linkedRest?.n || 'شريك'),
        email: String(acc.em || acc.phone || ''),
        phone: phoneStr,
      });
      ensureCsrfCookie(req, res);
      await recordChangeLog({
        action: 'تسجيل دخول شريك',
        entityType: 'accounts',
        entityId: accId,
        actor: phoneStr || identifier,
        details: `دخول إلى لوحة المتجر (${effectiveRid})`,
        ip: resolveClientIp(req) || undefined,
        type: 'auth',
      });
      return res.json({
        ok: true,
        session: sanitizeAuthSessionForClient(ses),
        restaurant: sanitizeRecordSecrets(linkedRest || null),
      });
    }

    recordFailedLoginAttempt(lockKey);
    await recordChangeLog({
      action: 'محاولة تسجيل دخول فاشلة',
      entityType: 'auth',
      entityId: identifier.slice(0, 64),
      actor: identifier.slice(0, 64),
      details: 'محاولة تسجيل دخول ببيانات غير صحيحة',
      ip: resolveClientIp(req) || undefined,
      type: 'auth',
    }).catch(() => {});

    return res.status(401).json({
      ok: false,
      error: 'بيانات تسجيل الدخول غير صحيحة.',
    });
  } catch (err: unknown) {
    console.error('[POST /api/auth/login] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر إتمام تسجيل الدخول حالياً.' });
  }
});

app.post('/api/auth/register', loginRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const name = String(body.name || body.ownerName || '').trim().slice(0, 120);
    const rawPhone = String(body.phone || '').trim().slice(0, 40);
    const fullPhone = String(body.fullPhone || '').trim().slice(0, 40);
    const phone = (fullPhone || rawPhone).trim();
    const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
    const password = String(body.password || '').trim();
    const projectName = String(body.projectName || name || '').trim().slice(0, 120);
    const projectType = body.projectType === 'store' ? 'store' : String(body.projectType || 'restaurant').trim() || 'restaurant';

    if (!phone || phone.replace(/\D/g, '').length < 7) {
      return res.status(400).json({ ok: false, error: 'يرجى إدخال رقم هاتف صحيح للتسجيل.' });
    }
    if (!name && !projectName) {
      return res.status(400).json({ ok: false, error: 'يرجى إدخال الاسم أو اسم المشروع.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ ok: false, error: 'كلمة المرور يجب أن تكون 8 خانات على الأقل.' });
    }

    const dbGuard = await checkMysqlWriteReady();
    if (!dbGuard.ok) {
      return res.status(dbGuard.status).json({ ok: false, error: dbGuard.error });
    }

    if (dbGuard.configured) {
      await Promise.all([
        readPrefixFromStore('accounts/', { force: true }).catch(() => null),
        readPrefixFromStore('restaurants/', { force: true }).catch(() => null),
      ]);
    }
    await ensureCapBurgerAdminAccount({ forceRead: false }).catch(() => null);

    const isPrimaryOwnerRegister =
      isPrimaryPlatformOwnerPhone(phone) || isPrimaryPlatformOwnerPhone(rawPhone);
    const isCapBurgerRegister =
      isCapBurgerAdminPhone(phone) || isCapBurgerAdminPhone(rawPhone);
    if (isPrimaryOwnerRegister || isCapBurgerRegister) {
      return res.status(409).json({
        ok: false,
        error: 'هذا الرقم مخصص لحساب إداري محمي ولا يمكن إنشاء متجر جديد عليه.',
      });
    }

    const allData = await readAll(false);
    const buckets = getSnapshotBuckets(allData);
    for (const [, val] of buckets.accounts) {
      const rec = val as Record<string, unknown>;
      const candidates = [rec.phone, rec.ph, rec.projectPhone, rec.em, rec.username, rec.e, rec.u]
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      if (
        candidates.some((c) => matchesPhoneCandidates(c, phone) || (rawPhone && matchesPhoneCandidates(c, rawPhone))) ||
        (email && candidates.some((c) => c.toLowerCase() === email))
      ) {
        return res.status(409).json({ ok: false, error: 'يوجد حساب مسجل مسبقاً بنفس رقم الهاتف أو البريد الإلكتروني.' });
      }
    }

    const plansList = extractPlansList(allData['settings/plans']);
    const starterPlan = pickNewAccountPlan(plansList, allData['settings/site']);
    const trialDays = pickNewAccountTrialDays(allData['settings/site']);
    const takenSlugs = collectTakenSlugsFromAllData(allData);
    const slug = generateUniqueMenuCode(takenSlugs);
    const rid = `r_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const accId = `acc_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const nowIso = todayIsoDate();
    const expDate = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const passwordHash = hashPasswordScrypt(password);

    const newRest: Record<string, unknown> = {
      id: rid,
      n: projectName || name,
      ow: name || projectName,
      ph: phone,
      projectType,
      p: starterPlan?.n || 'الباقة المجانية',
      planId: starterPlan?.id || 'free',
      e: expDate,
      a: 1,
      o: 0,
      v: 0,
      done: 0,
      lay: 'list',
      themeMode: 'light',
      themePreset: projectType === 'store' ? 'estore' : 'clean-light',
      color: projectType === 'store' ? '#f15a29' : '#059669',
      h: { m: '24' },
      isPaid: Boolean(starterPlan && Number(starterPlan.pr || 0) > 0),
      slug,
      subdomain: '',
      createdAt: nowIso,
    };

    const newAcc: Record<string, unknown> = {
      id: accId,
      n: name || projectName,
      u: phone,
      phone,
      ph: phone,
      ...(email ? { em: email, e: email } : { em: phone, e: phone }),
      username: phone,
      projectName: projectName || name,
      projectType,
      rid,
      r: 'partner',
      role: 'partner',
      admin: false,
      active: true,
      isActive: true,
      pw: passwordHash,
      passwordHash,
      at: nowIso,
      created: nowIso,
      updatedAt: new Date().toISOString(),
    };

    const saveRes = await applyChanges(
      {
        put: {
          [`restaurants/${rid}`]: newRest,
          [`accounts/${accId}`]: newAcc,
        },
      },
      false
    );

    if (dbGuard.configured && (!saveRes.persisted || getDatabaseAdapter().driver !== 'database')) {
      await applyChanges({ del: [`accounts/${accId}`, `restaurants/${rid}`] }, false).catch(() => {});
      console.error(
        '[Auth Register][MySQL] Account persistence failed:',
        getLastMysqlError() || 'adapter did not confirm MySQL persistence'
      );
      return res.status(500).json({
        ok: false,
        error: 'تعذر حفظ الحساب الجديد في قاعدة بيانات MySQL. يرجى التحقق من اتصال قاعدة البيانات والمحاولة مرة أخرى.',
      });
    }

    console.log(
      `[Auth Register] Account ${accId} and restaurant ${rid} persisted (driver=${getDatabaseAdapter().driver}, persisted=${saveRes.persisted}).`
    );

    notifyAdminNewSignup(newRest, 'رقم الهاتف');
    await recordChangeLog({
      action: 'تسجيل حساب شريك جديد',
      entityType: 'accounts',
      entityId: accId,
      actor: phone,
      details: `إنشاء حساب ومتجر: ${String(newRest.n)} (${rid})`,
      ip: resolveClientIp(req) || undefined,
      type: 'auth',
    }).catch((logErr) => {
      console.warn('[Auth Register] Change log warning (account already saved):', formatStoreError(logErr));
    });

    const ses = await createServerAuthSession(req, res, {
      role: 'partner',
      admin: false,
      accountId: accId,
      rid,
      personalRid: rid,
      name: String(newAcc.n),
      email: String(newAcc.em || phone),
      phone,
    });

    ensureCsrfCookie(req, res);
    return res.status(201).json({
      ok: true,
      persisted: saveRes.persisted,
      session: sanitizeAuthSessionForClient(ses),
      restaurant: sanitizeRecordSecrets(newRest),
      account: sanitizeRecordSecrets(newAcc),
    });
  } catch (err: unknown) {
    console.error('[Auth Register] Unexpected error:', err);
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر إنشاء الحساب حالياً.' });
  }
});

// ---------------------------------------------------------------------------
// Google Sign-In for partners: no phone, no password. The Google email is the
// account email; an existing partner account with the same email is signed in.
// ---------------------------------------------------------------------------

function isAdminAccountRecord(accId: string, acc: Record<string, any>): boolean {
  return acc.admin === true || acc.r === 'admin' || accId.startsWith('acc_admin_') || accId === CAP_BURGER_ACCOUNT_ID;
}

function findAccountByGoogleIdentity(
  buckets: ReturnType<typeof getSnapshotBuckets>,
  email: string,
  sub: string
): { key: string; accId: string; acc: Record<string, any> } | null {
  const cleanEmail = email.trim().toLowerCase();
  // The platform owner's Google email always opens the owner account.
  const ownerEmail = getPlatformOwnerGoogleEmail();
  if (ownerEmail && cleanEmail === ownerEmail) {
    for (const [key, val] of buckets.accounts) {
      if (key === 'accounts/acc_admin_owner') return { key, accId: 'acc_admin_owner', acc: val as Record<string, any> };
    }
  }
  let emailMatch: { key: string; accId: string; acc: Record<string, any> } | null = null;
  for (const [key, val] of buckets.accounts) {
    const acc = val as Record<string, any>;
    const accId = key.slice('accounts/'.length);
    if (sub && String(acc.googleSub || '') === sub) {
      return { key, accId, acc };
    }
    if (!emailMatch) {
      const emails = [acc.googleEmail, acc.email, acc.em, acc.e, acc.username, acc.u]
        .filter((x): x is string => typeof x === 'string' && x.includes('@'))
        .map((x) => x.trim().toLowerCase());
      if (emails.includes(cleanEmail)) emailMatch = { key, accId, acc };
    }
  }
  return emailMatch;
}

async function signInGoogleAccount(
  req: Request,
  res: Response,
  buckets: ReturnType<typeof getSnapshotBuckets>,
  match: { key: string; accId: string; acc: Record<string, any> },
  profile: { sub: string; email: string }
): Promise<Response> {
  const { key, accId, acc } = match;
  const ownerEmail = getPlatformOwnerGoogleEmail();
  if (accId === 'acc_admin_owner' && ownerEmail && profile.email.trim().toLowerCase() === ownerEmail) {
    // Once bound, only the same Google identity (sub) may open the owner account.
    const boundSub = String(acc.googleSub || '').trim();
    if (boundSub && boundSub !== profile.sub) {
      return res.status(403).json({ ok: false, error: 'حساب Google هذا غير مرتبط بمالك المنصة.' });
    }
    if (!boundSub || String(acc.googleEmail || '').toLowerCase() !== ownerEmail) {
      await upsertRecordInStore(key, {
        ...acc,
        googleSub: profile.sub,
        googleEmail: ownerEmail,
        updatedAt: new Date().toISOString(),
      }).catch(() => null);
    }
    const ses = await createServerAuthSession(req, res, {
      role: 'owner',
      admin: true,
      accountId: accId,
      name: String(acc.n && !/^1{5,}$/.test(String(acc.n).trim()) ? acc.n : PRIMARY_PLATFORM_OWNER_DISPLAY_NAME),
      email: ownerEmail,
      phone: String(acc.phone || acc.ph || ''),
      roleTitle: String(acc.roleTitle || PRIMARY_PLATFORM_OWNER_TITLE),
      permissions: FULL_OWNER_PERMISSIONS,
      signedInWith: 'google',
    });
    ensureCsrfCookie(req, res);
    await recordChangeLog({
      action: 'تسجيل دخول الإدارة عبر Google',
      entityType: 'accounts',
      entityId: accId,
      actor: ownerEmail,
      details: 'دخول مالك المنصة إلى لوحة الإدارة',
      ip: resolveClientIp(req) || undefined,
      type: 'auth',
    }).catch(() => {});
    return res.json({ ok: true, session: sanitizeAuthSessionForClient(ses), restaurant: null });
  }
  if (isAdminAccountRecord(accId, acc)) {
    return res.status(403).json({
      ok: false,
      error: 'هذا البريد مرتبط بحساب إداري، يرجى الدخول برقم الهاتف وكلمة المرور.',
    });
  }
  if (acc.active === false || acc.isActive === false || Number(acc.is_active ?? 1) === 0) {
    return res.status(403).json({ ok: false, error: 'تم إيقاف هذا الحساب من قبل إدارة المنصة.' });
  }
  const rid = String(acc.rid || '').trim();
  const linkedRest = rid ? (buckets.restaurants.get(rid) as Record<string, any> | undefined) : undefined;
  if (linkedRest && linkedRest.a === 0) {
    return res.status(403).json({ ok: false, error: 'تم إيقاف هذا المتجر مؤقتاً، يرجى التواصل مع الدعم الفني.' });
  }

  // Remember the Google identity on the account the first time it is used.
  if (String(acc.googleSub || '') !== profile.sub || String(acc.googleEmail || '') !== profile.email) {
    void upsertRecordInStore(key, {
      ...acc,
      googleSub: profile.sub,
      googleEmail: profile.email,
      updatedAt: new Date().toISOString(),
    }).catch(() => {});
  }

  const phoneStr = String(acc.phone || acc.ph || acc.projectPhone || '');
  const personalRid =
    linkedRest && (linkedRest.isBranch || linkedRest.parentRid) ? String(linkedRest.parentRid || rid) : rid;
  const ses = await createServerAuthSession(req, res, {
    role: 'partner',
    admin: false,
    accountId: accId,
    rid,
    personalRid,
    name: String(acc.n || acc.projectName || linkedRest?.n || 'شريك'),
    email: profile.email,
    phone: phoneStr,
    signedInWith: 'google',
  });
  ensureCsrfCookie(req, res);
  await recordChangeLog({
    action: 'تسجيل دخول شريك عبر Google',
    entityType: 'accounts',
    entityId: accId,
    actor: profile.email,
    details: `دخول إلى لوحة المتجر (${rid})`,
    ip: resolveClientIp(req) || undefined,
    type: 'auth',
  }).catch(() => {});
  return res.json({
    ok: true,
    session: sanitizeAuthSessionForClient(ses),
    restaurant: sanitizeRecordSecrets(linkedRest || null),
  });
}

async function loadAccountBucketsFresh() {
  await ensureMysqlPersistenceReady().catch(() => null);
  if (getDatabaseAdapter().driver === 'database') {
    await Promise.all([
      readPrefixFromStore('accounts/', { force: true }).catch(() => null),
      readPrefixFromStore('restaurants/', { force: true }).catch(() => null),
    ]);
  }
  const allData = await readAll(false);
  return { allData, buckets: getSnapshotBuckets(allData) };
}

app.get('/api/auth/google/config', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientId = getGoogleClientId();
  return res.json({ ok: true, enabled: Boolean(clientId), clientId });
});

// Step 1: the browser posts the Google credential. Existing account -> signed in.
// New email -> { needsProfile } so the client shows the short signup form.
app.post('/api/auth/google', loginRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const verified = await verifyGoogleIdToken(String((req.body as any)?.credential || ''));
    if (!verified.ok) {
      return res.status(401).json({ ok: false, error: verified.error });
    }
    const { buckets } = await loadAccountBucketsFresh();
    const match = findAccountByGoogleIdentity(buckets, verified.profile.email, verified.profile.sub);
    if (match) {
      return await signInGoogleAccount(req, res, buckets, match, verified.profile);
    }
    return res.json({
      ok: true,
      needsProfile: true,
      profile: { name: verified.profile.name, email: verified.profile.email },
    });
  } catch (err: unknown) {
    console.error('[POST /api/auth/google] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر تسجيل الدخول بـ Google حالياً.' });
  }
});

// Step 2: create the partner account + store from the Google identity and the short form.
app.post('/api/auth/google/register', loginRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const verified = await verifyGoogleIdToken(String(body.credential || ''));
    if (!verified.ok) {
      return res.status(401).json({ ok: false, error: verified.error });
    }
    const { email, sub } = verified.profile;
    const name = String(body.name || verified.profile.name || '').trim().slice(0, 120);
    // Project name and type are normally filled in on the next step (/onboard); the placeholder
    // name is the one the onboarding page treats as "not set yet".
    const projectName = String(body.projectName || '').trim().slice(0, 120) || 'مشروعي الجديد';
    const projectType = body.projectType === 'store' ? 'store' : 'restaurant';
    if (!name) {
      return res.status(400).json({ ok: false, error: 'يرجى إدخال الاسم الكامل.' });
    }
    // Optional password so the owner can also sign in with email + password (not only with Google).
    const chosenPassword = String(body.password || '');
    if (chosenPassword && (chosenPassword.trim().length < 8 || chosenPassword.length > 128)) {
      return res.status(400).json({ ok: false, error: 'كلمة المرور يجب أن تكون 8 خانات على الأقل.' });
    }

    const dbGuard = await checkMysqlWriteReady();
    if (!dbGuard.ok) {
      return res.status(dbGuard.status).json({ ok: false, error: dbGuard.error });
    }

    const { allData, buckets } = await loadAccountBucketsFresh();
    const existing = findAccountByGoogleIdentity(buckets, email, sub);
    if (existing) {
      // Already registered (e.g. double submit): just sign in.
      return await signInGoogleAccount(req, res, buckets, existing, verified.profile);
    }

    const plansList = extractPlansList(allData['settings/plans']);
    const starterPlan = pickNewAccountPlan(plansList, allData['settings/site']);
    const trialDays = pickNewAccountTrialDays(allData['settings/site']);
    const slug = generateUniqueMenuCode(collectTakenSlugsFromAllData(allData));
    const rid = `r_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const accId = `acc_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const nowIso = todayIsoDate();
    const expDate = new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    // Without a chosen password, store an unguessable random hash so password login can never match.
    const passwordHash = chosenPassword
      ? hashPasswordScrypt(chosenPassword.trim())
      : hashPasswordScrypt(crypto.randomBytes(32).toString('base64url'));

    const newRest: Record<string, unknown> = {
      id: rid,
      n: projectName,
      ow: name,
      ph: '',
      projectType,
      p: starterPlan?.n || 'الباقة المجانية',
      planId: starterPlan?.id || 'free',
      e: expDate,
      a: 1,
      o: 0,
      v: 0,
      done: 0,
      lay: 'list',
      themeMode: 'light',
      themePreset: projectType === 'store' ? 'estore' : 'clean-light',
      color: projectType === 'store' ? '#f15a29' : '#059669',
      h: { m: '24' },
      isPaid: Boolean(starterPlan && Number(starterPlan.pr || 0) > 0),
      slug,
      subdomain: '',
      createdAt: nowIso,
    };

    const newAcc: Record<string, unknown> = {
      id: accId,
      n: name,
      u: email,
      username: email,
      email,
      em: email,
      e: email,
      phone: '',
      ph: '',
      googleSub: sub,
      googleEmail: email,
      authProvider: 'google',
      projectName,
      projectType,
      rid,
      r: 'partner',
      role: 'partner',
      admin: false,
      active: true,
      isActive: true,
      pw: passwordHash,
      passwordHash,
      ...(chosenPassword ? { passwordSet: true } : {}),
      at: nowIso,
      created: nowIso,
      updatedAt: new Date().toISOString(),
    };

    const saveRes = await applyChanges(
      { put: { [`restaurants/${rid}`]: newRest, [`accounts/${accId}`]: newAcc } },
      false
    );
    if (dbGuard.configured && (!saveRes.persisted || getDatabaseAdapter().driver !== 'database')) {
      await applyChanges({ del: [`accounts/${accId}`, `restaurants/${rid}`] }, false).catch(() => {});
      console.error('[Auth Google Register][MySQL] Account persistence failed:', getLastMysqlError() || 'not confirmed');
      return res.status(500).json({
        ok: false,
        error: 'تعذر حفظ الحساب الجديد في قاعدة البيانات. يرجى المحاولة مرة أخرى.',
      });
    }

    await recordChangeLog({
      action: 'تسجيل حساب شريك جديد عبر Google',
      entityType: 'accounts',
      entityId: accId,
      actor: email,
      details: `إنشاء حساب ومتجر: ${projectName} (${rid})`,
      ip: resolveClientIp(req) || undefined,
      type: 'auth',
    }).catch(() => {});

    const ses = await createServerAuthSession(req, res, {
      role: 'partner',
      admin: false,
      accountId: accId,
      rid,
      personalRid: rid,
      name,
      email,
      phone: '',
    });
    ensureCsrfCookie(req, res);
    notifyAdminNewSignup(newRest, 'Google');
    return res.status(201).json({
      ok: true,
      session: sanitizeAuthSessionForClient(ses),
      restaurant: sanitizeRecordSecrets(newRest),
      account: sanitizeRecordSecrets(newAcc),
    });
  } catch (err: unknown) {
    console.error('[Auth Google Register] Unexpected error:', err);
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر إنشاء الحساب حالياً.' });
  }
});

// List all menus & branches controlled by the signed-in session (multi-menu SSO)
app.get('/api/auth/owned-menus', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ses = req.authSession;
  if (!ses) {
    return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
  }
  try {
    await ensureMysqlPersistenceReady().catch(() => null);
    await Promise.all([
      readPrefixFromStore('accounts/', { force: true }).catch(() => null),
      readPrefixFromStore('restaurants/', { force: true }).catch(() => null),
    ]);
    const allData = await readAll(false);
    const buckets = getSnapshotBuckets(allData);
    const ownedRids = ses.admin
      ? null
      : getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses);

    const menus: Array<{
      id: string;
      name: string;
      slug: string;
      branchName: string;
      isBranch: boolean;
      parentRid: string;
      logo: string;
      done: number;
      projectType: string;
      planId: string;
    }> = [];

    const appendMenu = (rid: string, rec: Record<string, unknown>) => {
      const rawSlug = sanitizeSubdomainValue(String(rec.slug || rec.subdomain || ''));
      const slug =
        (rid === 'demo' && (!rawSlug || rawSlug === 'cap-burger') ? 'cap' : rawSlug) ||
        (rid === 'demo' ? 'cap' : rid);
      menus.push({
        id: rid,
        name: String(rec.n || 'متجر'),
        slug,
        branchName: String(rec.branchName || ''),
        isBranch: Boolean(rec.isBranch || rec.parentRid),
        parentRid: String(rec.parentRid || ''),
        logo: String(rec.logo || ''),
        done: Number(rec.done || 0),
        projectType: String(rec.projectType || 'restaurant'),
        planId: String(rec.planId || 'pro'),
      });
    };

    if (ownedRids) {
      for (const rid of ownedRids) {
        const rec = buckets.restaurants.get(rid);
        if (rec) appendMenu(rid, rec);
      }
    } else {
      for (const [rid, rec] of buckets.restaurants.entries()) {
        appendMenu(rid, rec);
      }
    }

    menus.sort((a, b) => {
      if (a.id === ses.rid) return -1;
      if (b.id === ses.rid) return 1;
      if (a.isBranch !== b.isBranch) return a.isBranch ? 1 : -1;
      return a.name.localeCompare(b.name, 'ar');
    });

    return res.json({ ok: true, menus });
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر تحميل قائمة المنيوهات.') });
  }
});

// Switch active menu/branch within already authenticated SSO session (no re-login needed)
app.post('/api/auth/switch-menu', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ses = req.authSession;
  if (!ses) {
    return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
  }
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const lookup = String(body.slug || body.rid || '').trim();
    if (!lookup) {
      return res.status(400).json({ ok: false, error: 'معرف المنيو مطلوب.' });
    }
    await ensureMysqlPersistenceReady().catch(() => null);
    await Promise.all([
      readPrefixFromStore('accounts/', { force: true }).catch(() => null),
      readPrefixFromStore('restaurants/', { force: true }).catch(() => null),
    ]);
    const allData = await readAll(false);
    const target = resolveRestaurantEntryByIdOrSlug(allData, lookup);
    if (!target) {
      return res.status(404).json({ ok: false, error: 'المنيو المطلوب غير موجود.' });
    }

    if (!ses.admin) {
      const owned = getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses);
      if (!owned.has(target.rid)) {
        return res.status(403).json({ ok: false, error: 'غير مصرح بالوصول إلى لوحة هذا المنيو.' });
      }
      if (target.rest.a === 0) {
        return res.status(403).json({ ok: false, error: 'تم إيقاف هذا المتجر مؤقتاً.' });
      }
    } else if (target.rid !== 'demo') {
      const perms = resolveEffectiveAdminPermissions(req);
      if (!perms.canImpersonatePartner && !perms.canManageRestaurants) {
        return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الدخول للوحة هذا المنيو.' });
      }
    }

    const isBranch = Boolean(target.rest.isBranch || target.rest.parentRid);
    const nextPersonalRid = ses.admin
      ? ses.personalRid
      : !isBranch
      ? target.rid
      : String(target.rest.parentRid || ses.personalRid || target.rid);

    const updated = {
      ...ses,
      rid: target.rid,
      ...(nextPersonalRid ? { personalRid: nextPersonalRid } : {}),
      menuLoggedOut: false,
      ...(ses.admin ? { impersonating: target.rid !== ses.personalRid } : {}),
    };
    await updateServerAuthSession(ses.sid, updated);
    req.authSession = updated;

    return res.json({
      ok: true,
      session: sanitizeAuthSessionForClient(updated),
      restaurant: sanitizeRecordSecrets(target.rest),
    });
  } catch (err: unknown) {
    console.error('[POST /api/auth/switch-menu] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر التبديل إلى المنيو.' });
  }
});

app.post('/api/onboard/profile', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const ses = req.authSession;
    if (!ses) {
      return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const allData = await readAll(false);
    const ownerRid = ses.personalRid || ses.rid;
    const ownedRids = ses.admin ? null : getOwnedPartnerRids(allData, ownerRid, ses);
    const rid = String(body.rid || ses.rid || ownerRid || '').trim();
    if (!rid || (ownedRids && !ownedRids.has(rid))) {
      return res.status(403).json({ ok: false, error: 'غير مصرح بتعديل هذا المشروع.' });
    }

    const existingRest = (allData[`restaurants/${rid}`] as Record<string, any> | undefined) || { id: rid };
    const nextRest: Record<string, any> = { ...existingRest };

    if (typeof body.n === 'string' && body.n.trim()) {
      nextRest.n = body.n.trim().slice(0, 120);
      nextRest.ow = nextRest.n;
    }
    if (body.ph !== undefined) {
      nextRest.ph = String(body.ph || '').trim().slice(0, 32);
    }
    if (body.projectType === 'restaurant' || body.projectType === 'store') {
      nextRest.projectType = body.projectType;
    }
    if (typeof body.logo === 'string' && body.logo.trim()) {
      const safeLogo = sanitizeImageOrDataUri(body.logo, 450_000);
      if (safeLogo) nextRest.logo = safeLogo;
    }
    if (nextRest.projectType !== 'store') {
      nextRest.coverImages = [];
    } else if (Array.isArray(body.coverImages)) {
      nextRest.coverImages = body.coverImages
        .map((x) => sanitizeImageOrDataUri(x, 650_000))
        .filter(Boolean)
        .slice(0, 5);
    }
    if (typeof body.tagline === 'string') {
      nextRest.tagline = body.tagline.trim().slice(0, 220);
    }
    if (typeof body.aboutText === 'string') {
      nextRest.aboutText = body.aboutText.trim().slice(0, 800);
    }
    if (body.themeMode === 'light' || body.themeMode === 'dark' || body.themeMode === 'auto') {
      nextRest.themeMode = body.themeMode;
    }
    if (typeof body.themePreset === 'string' && body.themePreset.trim()) {
      nextRest.themePreset = body.themePreset.trim().slice(0, 48);
    }
    if (typeof body.themeShape === 'string' && body.themeShape.trim()) {
      nextRest.themeShape = body.themeShape.trim().slice(0, 32);
    }
    if (typeof body.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(body.color.trim())) {
      nextRest.color = body.color.trim();
    }
    if (
      body.lay === 'list' ||
      body.lay === 'grid' ||
      body.lay === 'grid3' ||
      body.lay === 'grid4' ||
      body.lay === 'cards'
    ) {
      nextRest.lay = body.lay;
    }
    if (nextRest.projectType === 'store') {
      nextRest.themeMode = 'light';
      nextRest.themePreset = 'estore';
      nextRest.themeShape = 'estore';
      nextRest.color = '#f15a29';
      delete nextRest.bgColor;
      if (String(nextRest.tagline || '').trim() === 'أشهى الأطباق المحضرة يومياً طازجة بجودة عالية') {
        nextRest.tagline = '';
      }
    }
    if (body.h && typeof body.h === 'object' && !Array.isArray(body.h)) {
      nextRest.h = body.h;
    }
    if (body.done === 0 || body.done === 1) {
      nextRest.done = body.done;
    }
    if (body.on === 0 || body.on === 1) {
      nextRest.on = body.on;
    }
    const plansList = extractPlansList(allData['settings/plans']);
    const subRules = normalizeSubdomainRules((allData['settings/site'] as Record<string, unknown>) || null);
    const takenSlugs = collectTakenSlugsFromAllData(allData, rid);
    const { isPaid: restIsPaid } = isPaidPlanForRestaurant(nextRest as StoreRecord, plansList);
    const canUseCustomSlug = Boolean(ses.admin) || restIsPaid;

    if (!canUseCustomSlug) {
      const curSlug = sanitizeSubdomainValue(String(nextRest.slug || ''));
      if (!isValidSixCharCode(curSlug) || takenSlugs.has(curSlug)) {
        nextRest.slug = generateUniqueMenuCode(takenSlugs);
      } else {
        nextRest.slug = curSlug;
      }
      nextRest.subdomain = '';
    } else {
      if (!nextRest.slug || !sanitizeSubdomainValue(String(nextRest.slug))) {
        nextRest.slug = generateUniqueMenuCode(takenSlugs);
      }
      if (typeof body.slug === 'string' && body.slug.trim()) {
        const cleanSlug = sanitizeSubdomainValue(body.slug);
        const validation = validatePathSlugFormat(cleanSlug, subRules);
        if (validation.valid && !takenSlugs.has(cleanSlug)) {
          nextRest.slug = cleanSlug;
          nextRest.subdomain = subRules.enabled ? cleanSlug : '';
        }
      } else if (!subRules.enabled) {
        nextRest.subdomain = '';
      }
    }

    const putMap: Record<string, unknown> = {
      [`restaurants/${rid}`]: nextRest,
    };

    if (ses.accountId && allData[`accounts/${ses.accountId}`]) {
      const existingAcc = allData[`accounts/${ses.accountId}`] as Record<string, any>;
      putMap[`accounts/${ses.accountId}`] = {
        ...existingAcc,
        ...(nextRest.n ? { projectName: nextRest.n, n: nextRest.n } : {}),
        ...(nextRest.projectType ? { projectType: nextRest.projectType } : {}),
        ...(body.ph !== undefined ? { projectPhone: nextRest.ph } : {}),
      };
      if (nextRest.n) {
        await updateServerAuthSession(ses.sid, { ...ses, name: nextRest.n }).catch(() => {});
      }
    }

    putMap[`logs/aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`] = {
      id: `aud_${Date.now().toString(36)}`,
      ts: Date.now(),
      actor: ses.phone || ses.name || nextRest.n || 'شريك',
      action: 'تحديث ملف المشروع والإعداد الأولي',
      details: `المشروع: ${nextRest.n || rid} (${rid})`,
      type: 'restaurant',
    };

    const dbGuard = await checkMysqlWriteReady();
    if (!dbGuard.ok) {
      console.error('[Onboard Profile][MySQL] Write blocked:', dbGuard.error);
      return res.status(dbGuard.status).json({ ok: false, error: dbGuard.error });
    }

    const applyRes = await applyChanges({ put: putMap }, false);
    if (dbGuard.configured && (!applyRes.persisted || getDatabaseAdapter().driver !== 'database')) {
      const mysqlErr = getLastMysqlError();
      console.error('[Onboard Profile][MySQL] Failed to persist onboard profile:', mysqlErr || 'persisted=false');
      return res.status(500).json({
        ok: false,
        error: 'تعذر حفظ بيانات المشروع حالياً.',
      });
    }

    await recordChangeLog({
      action: 'تحديث ملف المشروع والإعداد الأولي',
      entityType: 'restaurants',
      entityId: rid,
      actor: ses.phone || ses.name || nextRest.n || 'شريك',
      details: `المشروع: ${nextRest.n || rid} (${rid})`,
      ip: resolveClientIp(req) || undefined,
      type: 'restaurant',
    }).catch((logErr) => {
      console.warn('[Onboard Profile] Change log warning:', formatStoreError(logErr));
    });
    return res.json({ ok: true, persisted: applyRes.persisted, restaurant: nextRest });
  } catch (err: unknown) {
    console.error('[Onboard Profile] Unexpected error:', err);
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر حفظ بيانات المشروع.') });
  }
});

app.post('/api/auth/impersonate', requireAdminOrStaff(), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const ses = req.authSession!;
    const rawRid = (req.body as Record<string, unknown>)?.rid;
    const requestedRid = rawRid === null || rawRid === undefined ? '' : String(rawRid).trim();
    const exitToOwn = !requestedRid || requestedRid === '__exit__';
    const ownRid = ses.personalRid ? String(ses.personalRid).trim() : undefined;
    const nextRid = exitToOwn ? ownRid : requestedRid;

    if (!exitToOwn && nextRid) {
      const targetRest = (await getInternalStoreItem(`restaurants/${nextRid}`)) as
        | { isDemoMenu?: boolean }
        | null;
      if (!targetRest) {
        return res.status(404).json({ ok: false, error: 'المتجر المستهدف غير موجود.' });
      }

      const perms: Record<string, boolean | undefined> =
        ses.role === 'owner' || !ses.staffId ? FULL_OWNER_PERMISSIONS : (req.authPermissions as Record<string, boolean | undefined>) || {};
      if (nextRid === 'demo' || targetRest.isDemoMenu === true) {
        if (!perms.canEditDemoMenu && !perms.canImpersonatePartner && !perms.canCreatePartner) {
          return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية تعديل المنيو التجريبي.' });
        }
      } else if (!perms.canImpersonatePartner) {
        return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية فتح لوحة تحكم الشركاء.' });
      }
    }

    const updated = {
      ...ses,
      rid: nextRid,
      personalRid: ownRid,
      impersonating: Boolean(!exitToOwn && nextRid && nextRid !== ownRid),
      menuLoggedOut: Boolean(exitToOwn && !ownRid),
    };
    await updateServerAuthSession(ses.sid, updated);
    req.authSession = updated;
    await recordChangeLog({
      action: exitToOwn ? 'إنهاء انتحال المتجر' : 'انتحال جلسة متجر',
      entityType: 'restaurants',
      entityId: String(nextRid || ownRid || 'admin'),
      actor: ses.phone || ses.email || ses.name || 'admin',
      details: exitToOwn ? 'العودة إلى لوحة المنصة' : `فتح لوحة المتجر (${nextRid})`,
      ip: resolveClientIp(req) || undefined,
      type: 'auth',
    }).catch(() => {});
    return res.json({ ok: true, session: sanitizeAuthSessionForClient(updated) });
  } catch (err: unknown) {
    console.error('[POST /api/auth/impersonate] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'تعذر تبديل الجلسة.' });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = (req.body || {}) as Record<string, unknown>;
  const scope = String(body.scope || 'all').trim();
  const ses = req.authSession;
  if (scope === 'menu' && ses && ses.admin && !ses.menuLoggedOut) {
    const updated = {
      ...ses,
      rid: undefined,
      personalRid: undefined,
      impersonating: false,
      menuLoggedOut: true,
    };
    await updateServerAuthSession(ses.sid, updated);
    req.authSession = updated;
    return res.json({
      ok: true,
      partial: true,
      session: sanitizeAuthSessionForClient(updated),
    });
  }
  if (ses) {
    await recordChangeLog({
      action: 'تسجيل خروج',
      entityType: 'auth',
      entityId: String(ses.accountId || ses.staffId || 'session'),
      actor: ses.phone || ses.email || ses.name || 'user',
      details: 'تسجيل خروج كامل من الجلسة',
      ip: resolveClientIp(req) || undefined,
      type: 'auth',
    }).catch(() => {});
  }
  await destroyServerAuthSession(req, res);
  return res.json({ ok: true, partial: false });
});

// Validated public review submission (without granting full write access to restaurants/*)
app.post('/api/reviews', otpRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const rid = String(body.rid || '').trim();
    const name = String(body.name || 'زبون').trim().slice(0, 60) || 'زبون';
    const rate = Math.max(1, Math.min(5, Math.round(Number(body.rate || 5))));
    const comment = String(body.comment || '').trim().slice(0, 500);
    // Optional product id (store product reviews); ids are short slugs like "ls_12".
    const item = String(body.item || '').trim().slice(0, 64);
    const safeItem = /^[A-Za-z0-9_-]+$/.test(item) ? item : '';
    if (!rid || !comment) {
      return res.status(400).json({ ok: false, error: 'يرجى كتابة التقييم قبل الإرسال.' });
    }

    const rest = await getInternalStoreItem<Record<string, any>>(`restaurants/${rid}`);
    if (!rest) {
      return res.status(404).json({ ok: false, error: 'المتجر غير موجود.' });
    }

    const existingReviews = Array.isArray(rest.reviews) ? rest.reviews : [];
    const newReview = {
      id: `rev_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      name,
      rate,
      comment,
      at: Date.now(),
      ...(safeItem ? { item: safeItem } : {}),
    };
    const dbGuard = await checkMysqlWriteReady();
    if (!dbGuard.ok) {
      return res.status(dbGuard.status).json({ ok: false, error: dbGuard.error });
    }
    const nextReviews = [newReview, ...existingReviews].slice(0, 200);
    const applyRes = await applyChanges({ put: { [`restaurants/${rid}`]: { ...rest, reviews: nextReviews } } }, false);
    if (dbGuard.configured && (!applyRes.persisted || getDatabaseAdapter().driver !== 'database')) {
      console.error('[POST /api/reviews][MySQL] Persist failed:', getLastMysqlError());
      return res.status(500).json({
        ok: false,
        error: 'تعذر حفظ التقييم حالياً.',
      });
    }
    return res.json({ ok: true, persisted: applyRes.persisted, reviews: nextReviews });
  } catch (err: unknown) {
    console.error('[POST /api/reviews] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر إرسال التقييم.' });
  }
});

// Backward-compatible /api/session endpoints — strictly read-only or scoped RID switch only (NO privilege escalation)
app.get('/api/session', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    sessionId: req.authSession?.sid || null,
    session: sanitizeAuthSessionForClient(req.authSession || null),
  });
});

app.post('/api/session', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ses = req.authSession;
  if (!ses) {
    return res.status(401).json({ ok: false, error: 'يتطلب تسجيل الدخول عبر /api/auth/login.' });
  }
  const reqSes = (req.body as Record<string, unknown>)?.session as Record<string, unknown> | undefined;
  const targetRid = reqSes?.rid ? String(reqSes.rid).trim() : '';
  if (!targetRid || targetRid === ses.rid) {
    return res.json({ ok: true, sessionId: ses.sid });
  }
  if (ses.admin) {
    const restRec = (await getInternalStoreItem(`restaurants/${targetRid}`)) as { isDemoMenu?: boolean } | null;
    if (!canAdminAccessStore(req, targetRid, restRec?.isDemoMenu)) {
      return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية الدخول للوحة هذا المتجر.' });
    }
    const updated = { ...ses, rid: targetRid, menuLoggedOut: false };
    await updateServerAuthSession(ses.sid, updated);
    req.authSession = updated;
    return res.json({ ok: true, sessionId: ses.sid });
  }
  // Partners can switch between any of their owned menus & branches
  const allData = await readAll(false);
  const owned = getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses);
  if (!owned.has(targetRid)) {
    return res.status(403).json({ ok: false, error: 'غير مصرح بالوصول إلى هذا المتجر.' });
  }
  const updated = { ...ses, rid: targetRid };
  await updateServerAuthSession(ses.sid, updated);
  req.authSession = updated;
  return res.json({ ok: true, sessionId: ses.sid });
});

app.delete('/api/session', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  await destroyServerAuthSession(req, res);
  return res.json({ ok: true });
});

// 2. Telegram Order Notifications Bot endpoints
app.get('/api/telegram-status', (_req, res) => {
  res.json(getTelegramBotStatus());
});

async function resolvePartnerTelegramAccess(req: Request, requestedRid: unknown): Promise<{ ok: true; rid: string } | { ok: false; status: number; error: string }> {
  const ses = req.authSession;
  if (!ses) {
    return { ok: false, status: 401, error: 'يرجى تسجيل الدخول للمتابعة.' };
  }
  const targetRid = String(requestedRid || ses.rid || '').trim();
  if (!targetRid) {
    return { ok: false, status: 400, error: 'معرّف المتجر مطلوب.' };
  }
  if (ses.admin) {
    const perms = resolveEffectiveAdminPermissions(req) as Record<string, unknown>;
    if (!perms.canManageRestaurants && !perms.canImpersonatePartner && !perms.canManageSettings && !(targetRid === 'demo' && perms.canEditDemoMenu)) {
      return { ok: false, status: 403, error: 'ليست لديك صلاحية إدارة إشعارات تيليجرام لهذا المتجر.' };
    }
    return { ok: true, rid: targetRid };
  }
  const allData = await readAll(false);
  const owned = getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses);
  if (!owned.has(targetRid)) {
    return { ok: false, status: 403, error: 'غير مصرح بالوصول إلى هذا المتجر.' };
  }
  return { ok: true, rid: targetRid };
}

app.get('/api/dashboard/telegram/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const auth = await resolvePartnerTelegramAccess(req, req.query.rid);
    if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
    const status = await getTelegramOrderLinkStatus(auth.rid);
    return res.json(status);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر تحميل حالة الربط.') });
  }
});

app.post('/api/dashboard/telegram/link', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const auth = await resolvePartnerTelegramAccess(req, body.rid);
    if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
    const result = await initTelegramOrderLink(auth.rid, String(body.phone || ''));
    return res.status(result.ok ? 200 : 400).json(result);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر بدء ربط تيليجرام.') });
  }
});

app.post('/api/dashboard/telegram/toggle', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const auth = await resolvePartnerTelegramAccess(req, body.rid);
    if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
    const enabled = body.enabled !== false;
    const ok = await toggleTelegramForRestaurant(auth.rid, enabled);
    if (!ok) return res.status(404).json({ ok: false, error: 'المتجر غير موجود.' });
    return res.json({ ok: true, enabled });
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر تحديث التفعيل.') });
  }
});

app.post('/api/dashboard/telegram/unlink', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const auth = await resolvePartnerTelegramAccess(req, body.rid);
    if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
    const ok = await unlinkTelegramForRestaurant(auth.rid);
    if (!ok) return res.status(404).json({ ok: false, error: 'المتجر غير موجود.' });
    return res.json({ ok: true });
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: formatClientError(err, 'تعذر فك الربط.') });
  }
});

app.post('/api/dashboard/telegram/test', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const auth = await resolvePartnerTelegramAccess(req, body.rid);
    if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
    const result = await sendPartnerTestOrderNotification(auth.rid);
    return res.status(result.ok ? 200 : 400).json(result);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({ ok: false, message: formatClientError(err, 'تعذر إرسال الطلب التجريبي.') });
  }
});

app.post('/api/dashboard/telegram/verify', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const auth = await resolvePartnerTelegramAccess(req, body.rid);
    if (!auth.ok) return res.status(auth.status).json({ ok: false, error: auth.error });
    const result = await verifyTelegramBotLive(auth.rid);
    return res.status(200).json(result);
  } catch (err: unknown) {
    return res.status(getStoreHttpStatus(err)).json({
      ok: false,
      diagnosticMessage: formatStoreError(err) || 'تعذر فحص اتصال بوت تيليجرام.',
    });
  }
});

app.post('/api/telegram/webhook', async (req, res) => {
  try {
    const expectedSecret = String(process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    if (expectedSecret) {
      const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '').trim();
      if (!providedSecret || !safeTimingEqual(providedSecret, expectedSecret)) {
        return res.status(401).json({ ok: false });
      }
    } else {
      // No webhook secret configured: a webhook dispatch cannot be authenticated, so it is
      // never processed. If polling is active it owns updates (ignore quietly, 200 so Telegram
      // does not retry); otherwise reject outright instead of acting on an unverified update.
      if (getTelegramBotStatus().pollingActive) {
        return res.json({ ok: true, ignored: 'polling_active' });
      }
      return res.status(401).json({ ok: false, error: 'webhook secret not configured' });
    }
    const body = (req.body || {}) as {
      update_id?: unknown;
      message?: Parameters<typeof handleIncomingTelegramMessage>[0];
    };
    const msg = body?.message;
    if (
      msg &&
      (typeof msg.chat?.id === 'number' || typeof msg.chat?.id === 'string') &&
      !msg.from?.is_bot &&
      (!msg.chat.type || msg.chat.type === 'private')
    ) {
      await handleIncomingTelegramMessage(msg);
    }
    return res.json({ ok: true });
  } catch (err: unknown) {
    console.warn('[Telegram Webhook] Error:', formatStoreError(err));
    return res.json({ ok: true });
  }
});

// 2.5. Cross-Menu Persistent Customer Profile (auto-fills across all menus & subdomains)
function setCustomerProfileCookie(res: Response, req: Request, custId: string): void {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isAiStudioIframe = isAiStudioPreviewRequest(req);
  const rawAppUrl = String(process.env.APP_URL || '').trim();
  const effectiveAppUrl = !rawAppUrl || rawAppUrl === 'MY_APP_URL' ? 'https://menuplus.io' : rawAppUrl;
  const isHttps =
    req.secure ||
    fwdProto === 'https' ||
    (isAiStudioIframe && effectiveAppUrl.toLowerCase().startsWith('https://'));
  const reqHost = extractEffectiveHostname(req);
  const sharesSubdomains =
    BASE_DOMAIN &&
    (reqHost === BASE_DOMAIN || reqHost.endsWith(`.${BASE_DOMAIN}`));
  const signedVal = signCustomerProfileCookieValue(custId);
  const parts = [
    `${CUST_PROFILE_COOKIE}=${encodeURIComponent(signedVal)}`,
    'Path=/',
    'HttpOnly',
    isHttps && isAiStudioIframe ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${365 * 24 * 60 * 60}`,
  ];
  if (sharesSubdomains) parts.push(`Domain=.${BASE_DOMAIN}`);
  if (isHttps) parts.push('Secure');
  if (isHttps && isAiStudioIframe) parts.push('Partitioned');
  res.append('Set-Cookie', parts.join('; '));
}

app.get('/api/customer-profile', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const cookies = parseRequestCookies(req.headers.cookie);
    const custId = verifyCustomerProfileCookieValue(cookies[CUST_PROFILE_COOKIE]);
    if (!custId) {
      return res.json({ ok: true, profile: null });
    }
    const profile = await getInternalStoreItem<{
      name?: string;
      phone?: string;
      address?: string;
      notes?: string;
      updatedAt?: number;
    }>(`${CUST_PROFILE_KV_PREFIX}${custId}`).catch(() => null);
    return res.json({ ok: true, profile: profile || null });
  } catch {
    return res.json({ ok: true, profile: null });
  }
});

app.post('/api/customer-profile', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const cookies = parseRequestCookies(req.headers.cookie);
    let custId = verifyCustomerProfileCookieValue(cookies[CUST_PROFILE_COOKIE]);
    if (!custId) {
      custId = `cust_${crypto.randomBytes(12).toString('hex')}`;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const existing = await getInternalStoreItem<{
      name?: string;
      phone?: string;
      address?: string;
      notes?: string;
      updatedAt?: number;
    }>(`${CUST_PROFILE_KV_PREFIX}${custId}`).catch(() => null);

    const nextProfile = {
      name: String(body.name ?? existing?.name ?? '').trim().slice(0, 120),
      phone: String(body.phone ?? existing?.phone ?? '').trim().slice(0, 40),
      address: String(body.address ?? existing?.address ?? '').trim().slice(0, 400),
      notes: String(body.notes ?? existing?.notes ?? '').trim().slice(0, 400),
      updatedAt: Date.now(),
    };
    await setInternalStoreItem(`${CUST_PROFILE_KV_PREFIX}${custId}`, nextProfile);
    setCustomerProfileCookie(res, req, custId);
    return res.json({ ok: true, profile: nextProfile });
  } catch {
    return res.status(500).json({ ok: false });
  }
});

// 2.6. URL-Backed Media Image Upload, Serving & Cleanup (backed by store adapter, prevents Base64 bloat in core tables)

function detectImageFormatAndMime(buf: Buffer): {
  ext: 'jpg' | 'png' | 'webp' | 'gif';
  mime: string;
} | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  // GIF: GIF87a or GIF89a
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  return null;
}

app.post('/api/media/upload', mediaProxyRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const ses = req.authSession;
    if (!ses) {
      return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول لرفع الصور.' });
    }
    const { dataBase64 } = (req.body || {}) as {
      fileName?: string;
      dataBase64?: string;
    };
    const rawB64 = String(dataBase64 || '')
      .trim()
      .replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, '');
    if (!rawB64) {
      return res.status(400).json({ ok: false, error: 'بيانات الصورة غير صالحة.' });
    }
    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length < 32 || buf.length > 4 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'حجم الصورة يجب أن يكون أقل من 4 ميغابايت.' });
    }
    const detected = detectImageFormatAndMime(buf);
    if (!detected) {
      return res.status(400).json({ ok: false, error: 'صيغة الصورة غير مدعومة (JPG/PNG/WebP/GIF فقط).' });
    }

    const fileId = `img_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
    // Durable folder outside the deploy version + DB backup (see server/media-storage.ts)
    const saved = await saveMediaFile(fileId, detected.ext, buf);
    await setInternalStoreItem(`media_owners/${fileId}`, {
      accountId: ses.accountId || '',
      staffId: ses.staffId || '',
      rid: ses.rid || '',
      personalRid: ses.personalRid || '',
      admin: Boolean(ses.admin),
      at: Date.now(),
    }).catch(() => {});

    return res.json({
      ok: true,
      fileId,
      url: saved.url,
      ext: detected.ext,
      sizeBytes: buf.length,
    });
  } catch (err: unknown) {
    console.error('[POST /api/media/upload] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'فشل رفع الصورة.' });
  }
});

// Uploaded media live outside the app folder (it is replaced on every deploy): serve them first.
app.use('/uploads/media', serveMediaFileMiddleware());

app.get('/api/media/file/:fileParam', async (req, res) => {
  try {
    const rawParam = String(req.params.fileParam || '').trim();
    const match = /^([a-zA-Z0-9_-]+)(?:\.(jpg|jpeg|png|webp|gif))?$/i.exec(rawParam);
    if (!match) {
      return res.status(400).send('Invalid media id');
    }
    const fileId = match[1];
    const requestedExt = match[2]?.toLowerCase();
    const mimeByExt: Record<string, string> = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      gif: 'image/gif',
    };

    const candidateExts = requestedExt ? [requestedExt, 'jpg', 'jpeg', 'png', 'webp', 'gif'] : ['jpg', 'jpeg', 'png', 'webp', 'gif'];
    for (const extCandidate of candidateExts) {
      const diskPath = await locateMediaFile(`${fileId}.${extCandidate}`);
      if (diskPath) {
        res.setHeader('Content-Type', mimeByExt[extCandidate] || 'image/jpeg');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        return res.sendFile(diskPath);
      }
    }

    // Legacy fallback only for older records stored in app_kv
    const stored = (await getInternalStoreItem(`media_files/${fileId}`)) as
      | { ext?: string; mime?: string; dataBase64?: string }
      | undefined;
    if (!stored || !stored.dataBase64) {
      return res.status(404).send('Image not found');
    }
    const buf = Buffer.from(stored.dataBase64, 'base64');
    const ext = stored.ext === 'png' || stored.ext === 'webp' || stored.ext === 'gif' ? stored.ext : 'jpg';
    const mime = stored.mime || mimeByExt[ext];
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.send(buf);
  } catch {
    return res.status(500).send('Failed to load image');
  }
});

app.post('/api/dashboard/media/delete-file', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const ses = req.authSession;
    if (!ses) {
      return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول.' });
    }
    const url = String((req.body || {}).url || '').trim();
    if (!url || (!url.startsWith('/uploads/') && !url.startsWith('/api/media/file/'))) {
      return res.json({ ok: true, deletedFile: false });
    }

    if (ses.admin) {
      const perms = resolveEffectiveAdminPermissions(req);
      if (!perms.canManageRestaurants && !perms.canRunMaintenance) {
        return res.status(403).json({ ok: false, error: 'ليست لديك صلاحية حذف الملفات.' });
      }
    }

    // Extract fileId when targeting uploaded media
    let targetFileId = '';
    if (url.startsWith('/api/media/file/')) {
      const rawParam = url.slice('/api/media/file/'.length);
      const m = /^([a-zA-Z0-9_-]+)(?:\.(jpg|jpeg|png|webp|gif))?$/i.exec(rawParam);
      if (!m) return res.json({ ok: true, deletedFile: false });
      targetFileId = m[1];
    } else if (url.startsWith('/uploads/media/')) {
      const base = path.posix.basename(url);
      const m = /^([a-zA-Z0-9_-]+)\.(jpg|jpeg|png|webp|gif)$/i.exec(base);
      if (!m) return res.json({ ok: true, deletedFile: false });
      targetFileId = m[1];
    }

    const snapshot = getMemoryStoreSnapshot(false);
    if (!ses.admin) {
      if (!targetFileId) {
        return res.status(403).json({ ok: false, error: 'غير مصرح بحذف هذا المسار.' });
      }
      const ownerRid = ses.personalRid || ses.rid;
      const ownedRids = getOwnedPartnerRids(snapshot, ownerRid, ses);
      const mediaOwner = await getInternalStoreItem<{
        accountId?: string;
        rid?: string;
        personalRid?: string;
      }>(`media_owners/${targetFileId}`).catch(() => null);
      if (mediaOwner) {
        const ownerMatches =
          (ses.accountId && mediaOwner.accountId === ses.accountId) ||
          (mediaOwner.rid && ownedRids.has(mediaOwner.rid)) ||
          (mediaOwner.personalRid && ownedRids.has(mediaOwner.personalRid));
        if (!ownerMatches) {
          return res.status(403).json({ ok: false, error: 'غير مصرح بحذف ملف لا يخص متجرك.' });
        }
      }
    }

    // Check only relevant collections from in-memory snapshot without triggering a DB sync
    let stillReferenced = false;
    for (const [k, v] of Object.entries(snapshot)) {
      if (
        !k.startsWith('restaurants/') &&
        !k.startsWith('cats/') &&
        !k.startsWith('items/') &&
        !k.startsWith('reports/') &&
        !k.startsWith('notes/')
      ) {
        continue;
      }
      if (v && JSON.stringify(v).includes(url)) {
        stillReferenced = true;
        break;
      }
    }
    if (stillReferenced) {
      return res.json({ ok: true, deletedFile: false });
    }

    if (targetFileId) {
      // Uploaded media: durable folder, app folder and DB backup
      await deleteMediaFile(targetFileId);
      await deleteInternalStoreItem(`media_owners/${targetFileId}`).catch(() => {});
      return res.json({ ok: true, deletedFile: true });
    }

    const uploadsRoot = path.resolve(process.cwd(), 'public', 'uploads');
    const relPath = url.replace(/^\/uploads\//, '');
    const resolvedTarget = path.resolve(uploadsRoot, relPath);
    if (
      resolvedTarget.startsWith(uploadsRoot + path.sep) &&
      fs.existsSync(resolvedTarget) &&
      fs.statSync(resolvedTarget).isFile()
    ) {
      fs.unlinkSync(resolvedTarget);
      if (targetFileId) {
        await deleteInternalStoreItem(`media_owners/${targetFileId}`).catch(() => {});
      }
      return res.json({ ok: true, deletedFile: true });
    }
    return res.json({ ok: true, deletedFile: false });
  } catch {
    return res.json({ ok: true, deletedFile: false });
  }
});


// 3. Notes endpoints (strictly protected with canUseNotes permission)
app.all('/api/notes', requireAdminOrStaff('canUseNotes'), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const db = await readAll().catch(() => ({} as Record<string, unknown>));
    const seedNotes: StoredNote[] = Object.entries(db)
      .filter(([k]) => k.startsWith('notes/'))
      .map(([, v]) => v as StoredNote)
      .filter((v) => v && typeof v === 'object' && v.id);

    if (req.method === 'GET') {
      const result = readNotesDocument(seedNotes);
      if (seedNotes.length > 0) {
        return res.json({ ...result, notes: seedNotes });
      }
      return res.json(result);
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      if (body.action === 'delete' && body.id) {
        const noteId = String(body.id);
        const result = deleteNoteFromStore(noteId, seedNotes);
        await applyChanges({ del: [`notes/${noteId}`] }, false);
        return res.json({ ok: true, ...result });
      }
      if (body.action === 'replaceAll' && Array.isArray(body.notes)) {
        const result = replaceAllNotesInStore(body.notes);
        const oldNoteKeys = Object.keys(db).filter((k) => k.startsWith('notes/'));
        const putMap: Record<string, unknown> = {};
        for (const n of result.notes) {
          putMap[`notes/${n.id}`] = n;
        }
        const delKeys = oldNoteKeys.filter((k) => !Object.prototype.hasOwnProperty.call(putMap, k));
        await applyChanges({ put: putMap, del: delKeys }, false);
        return res.json({ ok: true, ...result });
      }
      if (body.note && typeof body.note === 'object' && body.note.id) {
        const result = saveNoteToStore(body.note as StoredNote, seedNotes);
        await applyChanges({ put: { [`notes/${result.savedNote.id}`]: result.savedNote } }, false);
        return res.json({ ok: true, ...result });
      }
      return res.status(400).json({ error: 'Invalid notes payload' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err: unknown) {
    console.error('[/api/notes] Error:', formatStoreError(err));
    return res.status(500).json({ error: 'تعذر معالجة الملاحظات حالياً.' });
  }
});

// 4. Image search & proxy
app.get('/api/search-images', mediaProxyRateLimiter, async (req, res) => {
  const q = String(req.query.q || '').slice(0, 120);
  const limit = Math.min(24, Math.max(4, Number(req.query.limit || '16') || 16));
  const offset = Math.max(0, Math.min(80, Number(req.query.offset || '0') || 0));
  const seed = Math.max(0, Math.min(50, Number(req.query.seed || '0') || 0));
  const excludeRaw = String(req.query.exclude || '');
  const exclude = excludeRaw ? excludeRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 48) : [];
  const images = await searchWebImages(q, limit, offset, seed, exclude);
  res.json({ query: q, images });
});

app.get('/api/proxy-image', mediaProxyRateLimiter, async (req, res) => {
  const target = String(req.query.url || '');
  const result = await proxyExternalImage(target);
  res.status(result.status);
  res.setHeader('Content-Type', result.contentType);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (result.status === 200 && result.buffer) {
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(result.buffer);
  }
  return res.json({ error: result.error || 'Proxy error' });
});

// 4.5. Admin persistent Staff CRUD & Accounts management endpoints
app.use(createAdminRouter());

// Browser / POS errors → admin «سجل الأخطاء» (rate-limited, size-capped, no auth needed).
app.post('/api/client-error', express.json({ limit: '16kb' }), (req: Request, res: Response) => {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (allowClientReport(ip)) {
    const b = (req.body || {}) as Record<string, unknown>;
    void logError({
      src: b.src === 'pos' ? 'pos' : 'browser',
      msg: b.msg,
      detail: b.stack,
      host: req.hostname,
      path: b.path,
      ua: req.headers['user-agent'],
    });
  }
  res.status(204).end();
});
// 4.5.1 «برمجة الموقع» — platform-owner Gemini agent (code via GitHub PRs, DB, Hostinger)
app.use(createDevAgentRouter());
// 4.5.2 «حسابي»: each signed-in person edits their own name, phone, photo, password and Google link
app.use(createAccountSelfRouter());

// 4.6. Dynamic subdomain resolution, availability check & admin listing endpoints
app.use(createSubdomainRouter());
// 4.6.1 Custom subdomains (business plan): owner settings + admin create/remove + Hostinger provisioning
app.use(createCustomSubdomainRouter());

// 4.7. Platform font standardized to Google Fonts Zain (custom font uploads removed)

function resolvePwaTargetFromQuery(
  allData: Record<string, unknown>,
  req: Request
): { targetRid: string; resolvedSlug: string; safeBranchId: string } {
  const rawRid = typeof req.query.rid === 'string' ? req.query.rid.trim() : '';
  const rawBranchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
  const rawSlug = typeof req.query.slug === 'string' ? req.query.slug.trim() : '';
  const safeQueryRid = /^[a-zA-Z0-9_-]{1,64}$/.test(rawRid) ? rawRid : '';
  const safeBranchId = /^[a-zA-Z0-9_-]{1,64}$/.test(rawBranchId) ? rawBranchId : '';
  const safeSlug = sanitizeSubdomainValue(rawSlug);
  const sessionRid = typeof req.authSession?.rid === 'string' ? req.authSession.rid.trim() : '';

  let targetRid = safeBranchId || safeQueryRid || '';
  if (!targetRid && safeSlug) {
    const matched = resolveRestaurantEntryByIdOrSlug(allData, safeSlug);
    if (matched) targetRid = matched.rid;
  }
  if (!targetRid) {
    targetRid = sessionRid;
  }

  let resolvedSlug = safeSlug;
  if (targetRid) {
    const restRec = allData[`restaurants/${targetRid}`] as Record<string, unknown> | undefined;
    const dbSlug = sanitizeSubdomainValue(String(restRec?.slug || restRec?.subdomain || ''));
    if (dbSlug) {
      resolvedSlug = targetRid === 'demo' && dbSlug === 'cap-burger' ? 'cap' : dbSlug;
    } else if (targetRid === 'demo' && !resolvedSlug) {
      resolvedSlug = 'cap';
    }
  }

  return { targetRid, resolvedSlug, safeBranchId };
}

app.get('/api/pwa/dashboard-icon', async (req, res) => {
  try {
    const allData = await readAll(false);
    const { targetRid } = resolvePwaTargetFromQuery(allData, req);
    const iconInfo = await resolveRestaurantPwaIcon(allData, targetRid);
    res
      .status(200)
      .setHeader('Content-Type', iconInfo.mimeType)
      .setHeader('Cache-Control', 'public, max-age=3600')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .send(iconInfo.buffer);
  } catch {
    const fallback = getFallbackPwaIcon();
    res
      .status(200)
      .setHeader('Content-Type', fallback.mimeType)
      .setHeader('Cache-Control', 'no-cache')
      .send(fallback.buffer);
  }
});

app.get('/api/pwa/dashboard-manifest.webmanifest', async (req, res) => {
  const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
  const cleanQueryName = rawName.replace(/[\r\n\t<>]/g, '').slice(0, 60);

  let allData: Record<string, unknown> = {};
  try {
    allData = await readAll(false);
  } catch {
    allData = {};
  }

  const { targetRid, resolvedSlug, safeBranchId } = resolvePwaTargetFromQuery(allData, req);
  const { logo, name: dbName } = getRestaurantRecordForPwa(allData, targetRid);
  const cleanName = cleanQueryName || dbName.replace(/[\r\n\t<>]/g, '').slice(0, 60);

  const manifestId = resolvedSlug
    ? `/${resolvedSlug}/dashboard/`
    : safeBranchId
    ? `/dashboard/b/${safeBranchId}/`
    : '/dashboard/';
  const startUrl = resolvedSlug
    ? `/${encodeURIComponent(resolvedSlug)}/dashboard/home?source=pwa`
    : safeBranchId
    ? `/dashboard/b/${encodeURIComponent(safeBranchId)}/home?source=pwa`
    : '/dashboard/home?source=pwa';
  const fullName = cleanName ? `لوحة تحكم ${cleanName}` : 'لوحة تحكم Menu Plus';
  const shortNameSource = cleanName || 'لوحة التحكم';
  const shortName = shortNameSource.length <= 14 ? shortNameSource : `${shortNameSource.slice(0, 13)}…`;

  let icons: Array<{ src: string; sizes: string; type: string; purpose: string }> = [
    {
      src: '/pwa-192x192.png?v=2',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-512x512.png?v=2',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-maskable-512x512.png?v=2',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ];

  if (targetRid && logo) {
    try {
      const iconInfo = await resolveRestaurantPwaIcon(allData, targetRid);
      if (iconInfo.isCustom && iconInfo.buffer.length > 0) {
        const ver = computePwaLogoVersion(logo);
        const iconSrc = `/api/pwa/dashboard-icon?rid=${encodeURIComponent(targetRid)}&v=${encodeURIComponent(ver)}`;
        const hasLargeDimensions = iconInfo.width >= 144 && iconInfo.height >= 144;
        if (hasLargeDimensions) {
          icons = [
            {
              src: iconSrc,
              sizes: `${iconInfo.width}x${iconInfo.height}`,
              type: iconInfo.mimeType,
              purpose: 'any',
            },
          ];
        } else {
          icons = [
            {
              src: iconSrc,
              sizes: iconInfo.width > 0 && iconInfo.height > 0 ? `${iconInfo.width}x${iconInfo.height}` : '192x192',
              type: iconInfo.mimeType,
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png?v=2',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
          ];
        }
      }
    } catch {
      // keep default platform icons
    }
  }

  res
    .status(200)
    .setHeader('Content-Type', 'application/manifest+json; charset=utf-8')
    .setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0')
    .json({
      id: manifestId,
      name: fullName,
      short_name: shortName,
      description: 'لوحة تحكم Menu Plus لإدارة المنيو والفروع والطلبات مباشرة.',
      start_url: startUrl,
      scope: '/',
      display: 'standalone',
      orientation: 'portrait-primary',
      dir: 'rtl',
      lang: 'ar',
      theme_color: '#061c15',
      background_color: '#061c15',
      icons,
    });
});

// ============================================================================
// PUBLIC UNIQUE VISITOR TRACKING & ADMIN VISITOR STATS
// ============================================================================
const visitRateWindowMs = 60_000;
const visitRateMaxRequests = 60;
const visitRateBuckets = new Map<string, number[]>();

app.post('/api/analytics/visit', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rawScope = typeof req.body?.scope === 'string' ? req.body.scope.trim() : '';
    const scope = rawScope === 'menu' ? 'menu' : rawScope === 'site' ? 'site' : '';
    if (!scope) {
      return res.status(400).json({ ok: false, error: 'Invalid visit scope' });
    }

    const clientIp = resolveClientIp(req) || '';
    const now = Date.now();
    const cutoff = now - visitRateWindowMs;
    const recent = (visitRateBuckets.get(clientIp) || []).filter((ts) => ts > cutoff);
    if (recent.length >= visitRateMaxRequests) {
      return res.status(200).json({ ok: true, throttled: true });
    }
    recent.push(now);
    visitRateBuckets.set(clientIp, recent);
    if (visitRateBuckets.size > 5000) {
      for (const [ip, tsList] of visitRateBuckets.entries()) {
        if (!tsList.some((ts) => ts > cutoff)) visitRateBuckets.delete(ip);
      }
    }

    const visitorId = typeof req.body?.visitorId === 'string' ? req.body.visitorId.trim() : '';
    const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';

    await recordSiteOrMenuVisit({
      ip: clientIp,
      visitorId,
      userAgent,
      scope,
    });
    return res.json({ ok: true });
  } catch {
    return res.status(200).json({ ok: false });
  }
});

app.get('/api/admin/visitor-stats', requireAdminOrStaff(), async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const stats = await getVisitorAnalyticsStats();
    return res.json({ ok: true, ...stats });
  } catch (err: unknown) {
    console.error('[GET /api/admin/visitor-stats] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'تعذر جلب إحصائيات الزوار' });
  }
});

// ============================================================================
// PWA WEB PUSH SUBSCRIPTIONS & PUBLIC LOYALTY WALLET ENDPOINTS
// ============================================================================
app.get('/api/pwa/push-public-key', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const publicKey = await getWebPushPublicKey();
    return res.json({ ok: true, publicKey });
  } catch (err: unknown) {
    console.error('[GET /api/pwa/push-public-key] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'Push key unavailable' });
  }
});

app.post('/api/pwa/push-subscribe', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const ses = req.authSession;
    if (!ses) {
      return res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول لتفعيل الإشعارات.' });
    }
    const rid = String(req.body?.rid || '').trim();
    const access = await resolvePushRidAccess(req, rid);
    if (!access.ok) {
      return res.status(access.status).json({ ok: false, error: access.error });
    }

    const sub = req.body?.subscription || {};
    const result = await addPushSubscriptionRid({
      subscription: sub,
      rid,
      accountId: ses.accountId,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
    });

    if (!result.ok) {
      return res.status(400).json({ ok: false, error: result.error || 'بيانات الاشتراك غير صالحة' });
    }
    return res.json({ ok: true, id: result.id, muted: Boolean(result.muted) });
  } catch (err: unknown) {
    console.error('[POST /api/pwa/push-subscribe] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'Push subscribe failed' });
  }
});

/**
 * Removes one menu from this device (logout), or the whole device when no rid
 * is given. Knowing the endpoint is the capability: it never leaves the device.
 */
app.post('/api/pwa/push-unsubscribe', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const endpoint = String(req.body?.endpoint || '').trim();
    const rid = String(req.body?.rid || '').trim();
    if (endpoint && rid) {
      await removePushSubscriptionRid(endpoint, rid);
    } else if (endpoint) {
      await removePushSubscription(endpoint);
    }
    return res.json({ ok: true });
  } catch {
    return res.json({ ok: false });
  }
});

/** Devices receiving this menu's notifications (+ whether this device is one). */
app.post('/api/pwa/push-devices', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rid = String(req.body?.rid || '').trim();
    const access = await resolvePushRidAccess(req, rid);
    if (!access.ok) {
      return res.status(access.status).json({ ok: false, error: access.error });
    }
    const endpoint = String(req.body?.endpoint || '').trim();
    const currentId = endpoint ? pushDeviceIdForEndpoint(endpoint) : '';
    const devices = await listPushDevicesForRid(rid);
    return res.json({
      ok: true,
      devices: devices.map((d) => ({ ...d, current: Boolean(currentId && d.id === currentId) })),
    });
  } catch (err: unknown) {
    console.error('[POST /api/pwa/push-devices] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'تعذر جلب الأجهزة' });
  }
});

app.post('/api/pwa/push-device-remove', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rid = String(req.body?.rid || '').trim();
    const deviceId = String(req.body?.deviceId || '').trim().slice(0, 64);
    const access = await resolvePushRidAccess(req, rid);
    if (!access.ok) {
      return res.status(access.status).json({ ok: false, error: access.error });
    }
    const removed = await removePushDeviceRid(deviceId, rid);
    return res.json({ ok: removed });
  } catch (err: unknown) {
    console.error('[POST /api/pwa/push-device-remove] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'تعذر إزالة الجهاز' });
  }
});

/** Per-device on/off for one menu (the device stays subscribed). */
app.post('/api/pwa/push-mute', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rid = String(req.body?.rid || '').trim();
    const endpoint = String(req.body?.endpoint || '').trim();
    const access = await resolvePushRidAccess(req, rid);
    if (!access.ok) {
      return res.status(access.status).json({ ok: false, error: access.error });
    }
    const result = await setPushRidMuted(endpoint, rid, req.body?.muted === true);
    return res.status(result.ok ? 200 : 400).json(result);
  } catch (err: unknown) {
    console.error('[POST /api/pwa/push-mute] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'تعذر حفظ الإعداد' });
  }
});

/** Sends a real push to this device after a short delay (time to close the app). */
app.post('/api/pwa/push-test', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rid = String(req.body?.rid || '').trim();
    const endpoint = String(req.body?.endpoint || '').trim();
    const access = await resolvePushRidAccess(req, rid);
    if (!access.ok) {
      return res.status(access.status).json({ ok: false, error: access.error });
    }
    const delayMs = Math.min(Math.max(Number(req.body?.delayMs) || 0, 0), 10_000);
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const result = await sendTestWebPush(endpoint, access.rest, rid);
    return res.status(result.ok ? 200 : 400).json(result);
  } catch (err: unknown) {
    console.error('[POST /api/pwa/push-test] Error:', formatStoreError(err));
    return res.status(500).json({ ok: false, error: 'تعذر إرسال الإشعار التجريبي' });
  }
});

async function resolvePushRidAccess(
  req: Request,
  rid: string
): Promise<
  | { ok: true; rest: Record<string, unknown> | undefined }
  | { ok: false; status: number; error: string }
> {
  const ses = req.authSession;
  if (!ses) return { ok: false, status: 401, error: 'يرجى تسجيل الدخول لتفعيل الإشعارات.' };
  if (!rid) return { ok: false, status: 400, error: 'لم يتم تحديد المنيو.' };
  const allData = await readAll(false);
  const rest = allData[`restaurants/${rid}`] as Record<string, unknown> | undefined;
  if (!rest || typeof rest !== 'object') {
    return { ok: false, status: 404, error: 'المنيو غير موجود.' };
  }
  if (!ses.admin) {
    const owned = getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses);
    if (!owned.has(rid)) {
      return { ok: false, status: 403, error: 'غير مصرح بإشعارات هذا المنيو.' };
    }
  }
  return { ok: true, rest: { ...rest, id: rid } };
}

function normalizeCustomerLoyaltyPhone(raw: unknown): string {
  const digits = String(raw || '').replace(/[\s\-()+]/g, '').replace(/[^\d]/g, '');
  if (digits.startsWith('964') && digits.length >= 12) {
    return `0${digits.slice(3)}`;
  }
  return digits;
}

app.get('/api/loyalty/wallet', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rid = String(req.query.rid || '').trim();
    const phone = normalizeCustomerLoyaltyPhone(req.query.phone);
    if (!rid || !/^[a-zA-Z0-9_-]{1,64}$/.test(rid) || phone.length < 7 || phone.length > 20) {
      return res.status(400).json({ ok: false, error: 'رقم الهاتف أو المعرف غير صالح.' });
    }
    const rest = await getInternalStoreItem<Record<string, any>>(`restaurants/${rid}`);
    if (!rest) {
      return res.status(404).json({ ok: false, error: 'المنيو غير موجود.' });
    }
    const loyaltyEnabled = Boolean(rest.addons?.loyaltyPoints?.enabled);
    const ses = req.authSession;
    const isStoreManager = Boolean(
      ses?.admin ||
        (ses && getOwnedPartnerRids(getMemoryStoreSnapshot(false), ses.personalRid || ses.rid, ses).has(rid))
    );
    if (!loyaltyEnabled && !isStoreManager) {
      return res.status(403).json({ ok: false, error: 'برنامج نقاط الولاء غير مفعل لهذا المتجر.' });
    }

    const key = `loyalty/${rid}__${phone}`;
    const existing = await getInternalStoreItem<Record<string, unknown>>(key);
    if (!existing) {
      return res.json({ ok: true, found: false, phone, points: 0, name: '' });
    }
    return res.json({
      ok: true,
      found: true,
      customer: {
        id: existing.id || `${rid}__${phone}`,
        rid,
        phone: String(existing.phone || phone),
        name: String(existing.name || ''),
        points: Math.max(0, Number(existing.points || 0)),
        ...(isStoreManager
          ? {
              totalOrders: Math.max(0, Number(existing.totalOrders || 0)),
              totalSpent: Math.max(0, Number(existing.totalSpent || 0)),
            }
          : {}),
        updatedAt: Number(existing.updatedAt || Date.now()),
      },
    });
  } catch (err: unknown) {
    console.error('[GET /api/loyalty/wallet] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر التحقق من رصيد النقاط.' });
  }
});

app.post('/api/loyalty/register', publicWriteRateLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const rid = String(req.body?.rid || '').trim();
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const phone = normalizeCustomerLoyaltyPhone(req.body?.phone);
    if (!rid || !/^[a-zA-Z0-9_-]{1,64}$/.test(rid) || !name || phone.length < 7 || phone.length > 20) {
      return res.status(400).json({ ok: false, error: 'يرجى كتابة الاسم ورقم الهاتف الصحيح.' });
    }
    const key = `loyalty/${rid}__${phone}`;
    const [rest, existing] = await Promise.all([
      getInternalStoreItem<Record<string, any>>(`restaurants/${rid}`),
      getInternalStoreItem<Record<string, unknown>>(key),
    ]);
    if (!rest) {
      return res.status(404).json({ ok: false, error: 'المنيو غير موجود.' });
    }
    if (!rest.addons?.loyaltyPoints?.enabled) {
      return res.status(403).json({ ok: false, error: 'برنامج نقاط الولاء غير مفعل لهذا المتجر.' });
    }
    const now = Date.now();
    const preservedName = existing && typeof existing.name === 'string' && existing.name.trim()
      ? existing.name.trim()
      : name;
    const customer = {
      id: `${rid}__${phone}`,
      rid,
      phone,
      name: preservedName,
      points: Math.max(0, Number(existing?.points || 0)),
      totalOrders: Math.max(0, Number(existing?.totalOrders || 0)),
      totalSpent: Math.max(0, Number(existing?.totalSpent || 0)),
      createdAt: Number(existing?.createdAt || now),
      updatedAt: now,
    };
    const dbGuard = await checkMysqlWriteReady();
    if (!dbGuard.ok) {
      return res.status(dbGuard.status).json({ ok: false, error: dbGuard.error });
    }
    const applyRes = await applyChanges({ put: { [key]: customer } }, false);
    if (dbGuard.configured && (!applyRes.persisted || getDatabaseAdapter().driver !== 'database')) {
      console.error('[POST /api/loyalty/register][MySQL] Persist failed:', getLastMysqlError());
      return res.status(500).json({
        ok: false,
        error: 'تعذر تسجيل العميل حالياً.',
      });
    }
    return res.json({
      ok: true,
      persisted: applyRes.persisted,
      customer: {
        id: customer.id,
        rid: customer.rid,
        phone: customer.phone,
        name: customer.name,
        points: customer.points,
        updatedAt: customer.updatedAt,
      },
    });
  } catch (err: unknown) {
    console.error('[POST /api/loyalty/register] Error:', formatStoreError(err));
    return res.status(getStoreHttpStatus(err)).json({ ok: false, error: 'تعذر تسجيل بطاقة الولاء.' });
  }
});

app.use(createSeoAndMcpRouter(BASE_DOMAIN));

// 5. Handle OPTIONS preflight and unmatched API routes with JSON 404 instead of index.html
app.options('/api/*', (_req, res) => {
  res.status(204).end();
});

app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Global error handler for malformed JSON or unhandled middleware errors
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: 'Invalid JSON request body' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'حجم الطلب أكبر من المسموح.' });
  }
  console.error('[Server Error]', err?.message || err);
  void logError({ src: 'server', msg: err?.message || err, detail: err?.stack, host: _req.hostname, path: _req.originalUrl, ua: _req.headers['user-agent'] });
  return res.status(500).json({ error: 'Internal server error' });
});

const ASSET_EXTENSION_RE = /\.(?:js|mjs|css|map|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|eot|json|txt|xml)$/i;

// 5.5. Dedicated admin host: admin.menuplus.io serves the platform admin panel only,
// and /admin on the main domain moves there. Cookies are shared on .menuplus.io,
// so an admin session carries across both hosts.
const ADMIN_HOST = `admin.${BASE_DOMAIN}`;
// Admin tabs served at the root of the admin host ('/partners' etc.); '/' is the admin home.
const ADMIN_HOST_TAB_SEGMENTS = new Set([
  'home',
  'add-menu',
  'add_menu',
  'menu-importer',
  'import-menu',
  'partners',
  'accounts',
  'notes',
  'reports',
  'staff',
  'home-editor',
  'home_editor',
  'plans',
  'settings',
  'database',
  'db',
  'dev',
  'account',
  'identity',
  'themes',
  'errors',
]);

// «برمجة الموقع» lives on its own host with its own page (dist/dev.html), owner only.
const DEV_HOST = `dev.${BASE_DOMAIN}`;
const isDevConsoleHost = (host: string): boolean => host === DEV_HOST || host === 'dev.localhost';
/** Light orders page for the SUNMI POS app: dist/pos.html served at /pos-lite. */
function findPosLiteHtml(): string {
  const candidates = [
    path.resolve(__dirname, 'dist', 'pos.html'),
    path.resolve(process.cwd(), 'dist', 'pos.html'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function findDevConsoleHtml(): string {
  const candidates = [
    path.resolve(__dirname, 'dist', 'dev.html'),
    path.resolve(__dirname, 'dev.html'),
    path.resolve(process.cwd(), 'dist', 'dev.html'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || '';
}

/** Clean admin-host path for an old '/admin/<tab>' path: '/admin/home' -> '/', '/admin/partners' -> '/partners'. */
function toAdminHostPath(adminPath: string): string {
  const tab = adminPath.replace(/^\/admin\/?/i, '').replace(/\/+$/, '');
  return !tab || tab.toLowerCase() === 'home' ? '/' : `/${tab}`;
}

app.use((req, res, next) => {
  if (
    (req.method !== 'GET' && req.method !== 'HEAD') ||
    req.path.startsWith('/api/') ||
    req.path.startsWith('/assets/') ||
    req.path.startsWith('/uploads/') ||
    req.path.startsWith('/@') ||
    req.path.startsWith('/node_modules/') ||
    ASSET_EXTENSION_RE.test(req.path)
  ) {
    return next();
  }

  const host = extractEffectiveHostname(req);
  const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';

  if (req.path === '/pos-lite' || req.path === '/pos-lite/') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const htmlPath = isProduction ? findPosLiteHtml() : '';
    if (!htmlPath) {
      req.url = '/pos.html';
      return next();
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.sendFile(htmlPath);
  }

  if (isDevConsoleHost(host)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const ses = req.authSession;
    const isOwner = Boolean(ses?.admin && !ses.staffId && ses.role !== 'staff' && !ses.impersonating);
    if (!isOwner) {
      const localPort = String(req.headers.host || '').split(':')[1];
      return res.redirect(302, host === DEV_HOST ? `https://${ADMIN_HOST}/login` : `http://127.0.0.1${localPort ? `:${localPort}` : ''}/login`);
    }
    const htmlPath = isProduction ? findDevConsoleHtml() : '';
    if (!htmlPath) {
      req.url = '/dev.html';
      return next();
    }
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.sendFile(htmlPath);
  }

  if (host === ADMIN_HOST) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const cleanPath = req.path.replace(/\/+$/, '') || '/';
    const isAdminSession = Boolean(req.authSession?.admin);

    // Old links: /admin/partners -> /partners
    if (/^\/admin(?:\/|$)/i.test(cleanPath)) {
      return res.redirect(301, `${toAdminHostPath(cleanPath)}${query}`);
    }
    if (/^\/(?:login|forgot)$/i.test(cleanPath)) {
      return next();
    }

    const seg = cleanPath === '/' ? 'home' : cleanPath.slice(1).toLowerCase();
    if (seg === 'dev') {
      return res.redirect(302, `https://${DEV_HOST}/`);
    }
    if (!seg.includes('/') && ADMIN_HOST_TAB_SEGMENTS.has(seg)) {
      if (!isAdminSession) {
        return res.redirect(302, '/login');
      }
      if (seg === 'home' && cleanPath !== '/') {
        return res.redirect(301, `/${query}`);
      }
      // Serve the admin page: the SPA handler checks access on the internal /admin/<tab> path.
      req.url = `/admin/${seg}${query}`;
      return next();
    }

    return res.redirect(302, `https://${BASE_DOMAIN}${req.path}${query}`);
  }

  if ((host === BASE_DOMAIN || host === `www.${BASE_DOMAIN}`) && /^\/admin(?:\/|$)/i.test(req.path)) {
    return res.redirect(301, `https://${ADMIN_HOST}${toAdminHostPath(req.path)}${query}`);
  }

  return next();
});

// 6. Subdomain interception + Vite middleware (dev) or static dist/ + SPA fallback (prod)
app.use(subdomainMiddleware());

const DEV_BOOT_BUILD_ID = Date.now().toString(36);
let cachedProdBuildId = '';

function resolveServerBuildId(indexHtmlContent?: string): string {
  if (!isProduction) return DEV_BOOT_BUILD_ID;
  if (cachedProdBuildId) return cachedProdBuildId;
  if (indexHtmlContent) {
    const hash = crypto.createHash('sha1').update(indexHtmlContent).digest('hex').slice(0, 12);
    cachedProdBuildId = hash;
    return hash;
  }
  return DEV_BOOT_BUILD_ID;
}

let SERVER_BUILD_ID = resolveServerBuildId();

function injectBuildFingerprint(html: string, buildId: string): string {
  if (!buildId) return html;
  const tag = `<script>window.__MENUPLUS_BUILD__=${JSON.stringify(buildId)};</script>`;
  if (html.includes('</head>')) {
    return html.replace('</head>', () => `  ${tag}\n  </head>`);
  }
  return `${tag}${html}`;
}

async function enforceZainPlatformFontInDb(): Promise<void> {
  try {
    // Delete any saved custom font files on disk
    const fontsDir = path.resolve(process.cwd(), 'public', 'uploads', 'fonts');
    if (fs.existsSync(fontsDir)) {
      for (const name of fs.readdirSync(fontsDir)) {
        const diskPath = path.resolve(fontsDir, name);
        if (diskPath.startsWith(fontsDir + path.sep) && fs.statSync(diskPath).isFile()) {
          fs.unlinkSync(diskPath);
        }
      }
    }

    // Delete any saved custom_font_files/* records from DB/store
    const allEntries = await readAll(true).catch(() => ({} as Record<string, unknown>));
    const fontKeys = Object.keys(allEntries).filter((k) => k.startsWith('custom_font_files/'));
    for (const k of fontKeys) {
      await deleteInternalStoreItem(k).catch(() => {});
    }

    const theme = (await getInternalStoreItem<Record<string, any>>('settings/theme', { force: true })) || null;
    if (!theme || typeof theme !== 'object') return;

    const typo = theme.typography && typeof theme.typography === 'object' ? { ...theme.typography } : {};
    const hadCustomFonts = Array.isArray(typo.customFonts) && typo.customFonts.length > 0;
    const needsMigration =
      hadCustomFonts ||
      String(theme.font || '').trim() !== 'zain' ||
      String(typo.fontKey || '').trim() !== 'zain' ||
      'separateHeadingFont' in typo ||
      'headingFontKey' in typo ||
      'bodyFontKey' in typo ||
      'customFonts' in typo ||
      'thmanyahFamily' in typo;

    if (needsMigration) {
      const nextTheme = {
        ...theme,
        font: 'zain',
        typography: {
          fontKey: 'zain',
          headingScale: 100,
          bodySize: 16,
          descSize: 14,
          headingWeight: 800,
          subHeadingWeight: 700,
          bodyWeight: 400,
          descWeight: 300,
          headingLineHeight: 1.24,
          bodyLineHeight: 1.65,
          letterSpacing: 0,
        },
      };
      await applyChanges(
        {
          put: {
            'settings/theme': nextTheme,
            'migrations/zain_font_only_v1': true,
          },
        },
        true
      );
      console.log(`[Fonts] Standardized platform typography to Zain (removedSavedFonts=${fontKeys.length})`);
    }
  } catch (err) {
    console.warn('[Fonts] Cleanup warning:', formatStoreError(err));
  }
}

async function startServer() {
  registerPostMysqlConnectHook(async () => {
    await ensurePlatformDataPersistedToMysql({ forceRead: false }).catch((err) => {
      console.warn('[Bootstrap] Post-MySQL connect sync warning:', err);
    });
    await enforceZainPlatformFontInDb();
  });

  const mysqlInit = await initMysqlPersistence().catch((err) => ({
    connected: false,
    configured: true,
    driver: 'memory' as const,
    tables: [] as string[],
    hydratedCount: 0,
    error: formatStoreError(err),
  }));

  await initAuthSecret().catch((err) => {
    console.warn('[Auth] Secret initialization warning:', formatStoreError(err));
  });

  await ensurePlatformDataPersistedToMysql({ forceRead: false }).catch((err) => {
    console.warn('[Bootstrap] Startup data persistence check failed:', err);
  });
  await enforceZainPlatformFontInDb();

  const publicUploadsDir = path.resolve(process.cwd(), 'public/uploads');
  fs.mkdirSync(path.join(publicUploadsDir, 'media'), { recursive: true });

  const setNoStoreHtmlHeaders = (res: Response) => {
    res.removeHeader('ETag');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Vary', 'User-Agent, Accept-Encoding');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    res.setHeader('Surrogate-Control', 'no-store');
  };

  if (isProduction) {
    const localDist = path.resolve(__dirname, 'dist');
    const cwdDist = path.resolve(process.cwd(), 'dist');
    const distDir = fs.existsSync(path.join(localDist, 'index.html'))
      ? localDist
      : fs.existsSync(path.join(__dirname, 'index.html'))
      ? __dirname
      : fs.existsSync(path.join(cwdDist, 'index.html'))
      ? cwdDist
      : localDist;
    const distAssetsDir = path.join(distDir, 'assets');
    const distUploadsDir = path.join(distDir, 'uploads');
    const indexHtmlPath = path.join(distDir, 'index.html');

    // Long immutable cache for hashed Vite JS/CSS bundles
    app.use(
      '/assets',
      express.static(distAssetsDir, {
        maxAge: '1y',
        immutable: true,
        index: false,
      })
    );

    // Always serve runtime disk uploads (media & custom fonts) first with immutable cache
    app.use(
      '/uploads',
      express.static(publicUploadsDir, {
        maxAge: '365d',
        immutable: true,
        index: false,
      })
    );

    if (fs.existsSync(distUploadsDir) && path.resolve(distUploadsDir) !== path.resolve(publicUploadsDir)) {
      app.use(
        '/uploads',
        express.static(distUploadsDir, {
          maxAge: '30d',
          index: false,
        })
      );
    }

    // Static serving for public assets (e.g. favicon, icons) while keeping SW & manifest uncached
    app.use(
      express.static(distDir, {
        cacheControl: false,
        index: false,
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath).toLowerCase();
          if (base === 'sw.js' || base === 'manifest.webmanifest' || base === 'index.html') {
            setNoStoreHtmlHeaders(res);
            if (base === 'manifest.webmanifest') res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=604800');
          }
        },
      })
    );

    // Cache dist/index.html keyed by file mtime so live rebuilds never serve stale CSS/JS hashes
    let cachedProdHtml: string | null = null;
    let cachedProdHtmlMtime = -1;
    const readFreshProdHtml = (): string | null => {
      try {
        const st = fs.statSync(indexHtmlPath);
        if (!cachedProdHtml || st.mtimeMs !== cachedProdHtmlMtime) {
          cachedProdHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
          cachedProdHtmlMtime = st.mtimeMs;
        }
        return cachedProdHtml;
      } catch {
        return cachedProdHtml;
      }
    };

    const bootProdHtml = readFreshProdHtml();
    if (bootProdHtml) {
      SERVER_BUILD_ID = resolveServerBuildId(bootProdHtml);
    }

    app.get(
      '*',
      createSpaPageHandler({
        isProduction: true,
        baseDomain: BASE_DOMAIN,
        shouldSkipRequest: (reqPath) =>
          reqPath.startsWith('/assets/') ||
          reqPath.startsWith('/uploads/') ||
          ASSET_EXTENSION_RE.test(reqPath),
        onAssetSkipped: (res, req) => {
          return sendUnavailableResponse(req, res);
        },
        loadHtmlTemplate: async () => {
          const html = readFreshProdHtml();
          if (html) SERVER_BUILD_ID = resolveServerBuildId(html);
          return html;
        },
        setNoStoreHtmlHeaders,
        getServerBuildId: () => SERVER_BUILD_ID,
        injectBuildFingerprint,
      })
    );
  } else {
    app.use(
      '/uploads',
      express.static(publicUploadsDir, {
        maxAge: '365d',
        immutable: true,
        index: false,
      })
    );

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
      appType: 'custom',
    });

    app.get(
      '*',
      createSpaPageHandler({
        isProduction: false,
        baseDomain: BASE_DOMAIN,
        shouldSkipRequest: (reqPath) =>
          reqPath.startsWith('/@') ||
          reqPath.startsWith('/src/') ||
          reqPath.startsWith('/node_modules/') ||
          reqPath.startsWith('/assets/') ||
          reqPath.startsWith('/uploads/') ||
          ASSET_EXTENSION_RE.test(reqPath),
        loadHtmlTemplate: async (req) => {
          const rawTemplate = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
          return vite.transformIndexHtml(req.originalUrl, rawTemplate);
        },
        setNoStoreHtmlHeaders,
        getServerBuildId: () => SERVER_BUILD_ID,
        injectBuildFingerprint,
      })
    );
    app.use(vite.middlewares);
    app.use((req, res) => {
      return sendUnavailableResponse(req, res);
    });
  }

  const onListening = () => {
    const addr = typeof PORT === 'number' ? `http://0.0.0.0:${PORT}` : String(PORT);
    console.log(`Menu Plus server running on ${addr} (${isProduction ? 'production' : 'development'})`);
    const envDiag = inspectMysqlEnvConfig();
    if (mysqlInit.connected) {
      const summary = getMysqlConfigSummary();
      console.log(
        `[Database] MySQL connected (${summary?.user || 'user'}@${summary?.host || 'localhost'}:${summary?.port || 3306}/${summary?.database || 'db'}) — hydrated ${mysqlInit.hydratedCount} record(s) across ${mysqlInit.tables.length} table(s).`
      );
    } else if (mysqlInit.configured || envDiag.configured) {
      if (envDiag.missingVars.length > 0) {
        console.warn(
          `[Database] MySQL partially configured — missing required env var(s): ${envDiag.missingVars.join(', ')}. Running on in-memory fallback adapter.`
        );
      } else {
        console.warn(
          `[Database] MySQL connection unavailable (${mysqlInit.error || getLastMysqlError() || 'connection failed'}); running on in-memory fallback adapter.`
        );
      }
    } else {
      console.log(
        '[Database] MySQL DB_PASSWORD not configured; running on in-memory adapter.'
      );
    }
    const aiStatus = getGeminiKeyPoolStatus();
    if (aiStatus.configured) {
      const activeSlots = Object.entries(aiStatus.slots)
        .filter(([, ok]) => ok)
        .map(([name]) => name);
      console.log(
        `[Gemini AI] Configured ${aiStatus.totalKeys} key(s) (${activeSlots.join(', ') || 'fallback'}).`
      );
    } else {
      console.log(
        '[Gemini AI] No keys configured yet (set GEMINI_API_KEYS1 … GEMINI_API_KEYS20 to enable AI menu extraction).'
      );
    }
    startTelegramBotPolling().catch((err) => {
      console.warn('[Telegram Bot] Failed to start polling:', err);
    });
    ensureWebPushVapidKeys().catch((err) => {
      console.warn('[WebPush] Failed to initialize VAPID keys:', err);
    });
    const runExpiryPushCheck = async () => {
      try {
        const { items } = await readPrefixFromStore<Record<string, unknown>>('restaurants/');
        const siteCfg = (await getInternalStoreItem<Record<string, unknown>>('settings/site').catch(() => null)) || {};
        await runSubscriptionExpiryPushCheck(items, {
          warnDays: siteCfg.expiryWarnDays === undefined ? 3 : Number(siteCfg.expiryWarnDays),
          body: String(siteCfg.expiryWarnText || ''),
        });
        await runAdminExpiredNoticeCheck(items).catch((e) =>
          console.warn('[AdminNotices] expiry check failed:', e instanceof Error ? e.message : e)
        );
      } catch (err) {
        console.warn('[WebPush expiry] check failed:', err instanceof Error ? err.message : err);
      }
    };
    // Daily sales report to owners on Telegram (30 min after closing, Iraq time).
    let dailyReportRunning = false;
    const runDailyReportCheck = async () => {
      if (dailyReportRunning) return;
      dailyReportRunning = true;
      try {
        const { items } = await readPrefixFromStore<Record<string, unknown>>('restaurants/');
        const storedPlans = await getInternalStoreItem<unknown>('settings/plans').catch(() => null);
        const plansList = extractPlansList(storedPlans) as unknown as PricingPlan[];
        await runDailyReports({
          now: Date.now(),
          restaurants: items as Array<Record<string, any>>,
          isAllowed: (rest) => {
            try {
              return resolveRestaurantPlan(rest as unknown as Restaurant, plansList).perms.dailyReport !== false;
            } catch {
              return true;
            }
          },
          loadOrders: async () => (await readPrefixFromStore<Record<string, unknown>>('orders/')).items as Array<Record<string, any>>,
          getLastSent: async (rid) => (await getInternalStoreItem<{ day?: string }>(`daily_report_sent/${rid}`))?.day || null,
          setLastSent: async (rid, day) => {
            await setInternalStoreItem(`daily_report_sent/${rid}`, { day, at: Date.now() });
          },
          send: (rest, text) => sendRestaurantTelegramReport(rest, text),
        });
      } catch (err) {
        console.warn('[DailyReport] check failed:', err instanceof Error ? err.message : err);
      } finally {
        dailyReportRunning = false;
      }
    };
    setTimeout(() => void runDailyReportCheck(), 90_000).unref?.();
    let dailyBackupRunning = false;
    const runDailyBackup = async () => {
      if (dailyBackupRunning) return;
      dailyBackupRunning = true;
      try {
        await runDailyBackupCheck();
      } catch (err) {
        console.warn('[Backup] daily check failed:', err instanceof Error ? err.message : err);
      } finally {
        dailyBackupRunning = false;
      }
    };
    setTimeout(() => void runDailyBackup(), 2 * 60_000).unref?.();
    setInterval(() => void runDailyBackup(), 10 * 60_000).unref?.();
    setInterval(() => void runDailyReportCheck(), 5 * 60_000).unref?.();
    setTimeout(() => void runExpiryPushCheck(), 5 * 60_000).unref?.();
    setInterval(() => void runExpiryPushCheck(), 60 * 60_000).unref?.();
    // Images the admin deleted as unused come back with each deploy (they ship in the repo): remove them again.
    setTimeout(() => {
      void removeRememberedDeletedUploads()
        .then((n) => {
          if (n > 0) console.log(`[unused-images] removed ${n} previously deleted file(s) after start-up`);
        })
        .catch(() => null);
    }, 15_000).unref?.();
    migrateMediaToPersistentStorage()
      .then(({ copied, backedUp, dir }) =>
        console.log(`[MEDIA] Uploads folder: ${dir} (recovered ${copied} file(s), backed up ${backedUp} to the database)`)
      )
      .catch((err) => console.warn('[MEDIA] Migration failed:', err));
    console.log(
      isHostingerProvisioningConfigured()
        ? '[SUBDOMAIN] Hostinger API token configured; custom subdomains are provisioned automatically.'
        : '[SUBDOMAIN] HOSTINGER_API_TOKEN not set; new custom subdomains wait for manual setup.'
    );
    setTimeout(() => {
      resumePendingSubdomainProvisioning()
        .then((n) => {
          if (n > 0) console.log(`[SUBDOMAIN] Resumed provisioning for ${n} subdomain(s).`);
        })
        .catch((err) => console.warn('[SUBDOMAIN] Failed to resume provisioning:', err));
    }, 15_000);
  };

  const server =
    typeof PORT === 'number'
      ? app.listen(PORT, '0.0.0.0', onListening)
      : app.listen(PORT, onListening);

  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 120_000;

  const shutdown = (signal: string) => {
    console.log(`[Server] Received ${signal}, shutting down gracefully...`);
    stopTelegramBotPolling();
    clearInterval(otpCleanupTimer);
    void flushVisitorAnalytics();
    void closeMysqlPool();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('uncaughtException', (err) => {
    console.error('[uncaughtException]', err);
    void logError({ src: 'server', msg: `تعطل: ${err?.message || err}`, detail: err?.stack }).finally(() => process.exit(1));
    setTimeout(() => process.exit(1), 3000).unref();
  });
  process.on('unhandledRejection', (reason: any) => {
    console.error('[unhandledRejection]', reason);
    void logError({ src: 'server', msg: `وعد غير معالج: ${reason?.message || reason}`, detail: reason?.stack }).finally(() => process.exit(1));
    setTimeout(() => process.exit(1), 3000).unref();
  });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer();
