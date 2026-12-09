/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Custom subdomains (`<name>.menuplus.io`) for the all-in-one business plan.
 *
 * - The store's path link (`menuplus.io/<slug>`) is never changed here.
 * - A previously chosen custom subdomain keeps working (`previousSubdomains`).
 * - On Hostinger every new subdomain is provisioned through the public API
 *   (parked domain on the main website + DNS ALIAS to the Hostinger CDN), then
 *   probed over HTTPS until it answers; until then its status is `provisioning`.
 *
 * Env:
 *   HOSTINGER_API_TOKEN        hPanel → API token (required for automatic setup)
 *   HOSTINGER_WEBSITE_DOMAIN   website the subdomains are parked on (default: base domain)
 *   HOSTINGER_HOSTING_USERNAME hosting account username (default: looked up via the API)
 *   HOSTINGER_API_BASE         API origin (default https://developers.hostinger.com)
 *   SUBDOMAIN_PROBE_URL        probe URL template for tests, `{sub}` replaced
 *                              (default https://{sub}.<base>/api/resolve-subdomain)
 */

import express, { type Request, type Response } from 'express';
import {
  getInternalStoreItem,
  markAuthorizedSubdomainWrite,
  readAll,
  readPrefixFromStore,
  upsertRecordInStore,
} from './db/store.ts';
import { getOwnedPartnerRids } from './snapshot.ts';
import {
  FULL_OWNER_PERMISSIONS,
  normalizeHierarchicalPermissions,
} from './auth.ts';
import {
  extractPlansList,
  findSubdomainConflict,
  getSubdomainRulesFromStore,
  planAllowsCustomSubdomain,
  sanitizeSubdomainValue,
  validateSubdomainFormat,
  type StoreRecord,
} from './subdomain.ts';

export type CustomSubdomainStatus = 'provisioning' | 'active' | 'failed' | 'pending_setup';

const MAX_PREVIOUS_SUBDOMAINS = 5;
const PROBE_TIMEOUT_MS = 8_000;
const API_TIMEOUT_MS = 20_000;
// Retry schedule for the HTTPS probe (ms). After the last step it keeps trying every 30 min up to the deadline.
const PROBE_SCHEDULE_MS = [20_000, 60_000, 120_000, 300_000, 600_000, 900_000];
const PROBE_LATE_INTERVAL_MS = 30 * 60_000;
const PROVISION_DEADLINE_MS = 48 * 60 * 60_000;

function nowIso(): string {
  return new Date().toISOString();
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.slice(0, 300) || 'خطأ غير معروف';
}

// ---------------------------------------------------------------------------
// Hostinger public API
// ---------------------------------------------------------------------------

function hostingerToken(): string {
  return String(process.env.HOSTINGER_API_TOKEN || '').trim();
}

export function isHostingerProvisioningConfigured(): boolean {
  return hostingerToken().length > 0;
}

function hostingerApiBase(): string {
  return String(process.env.HOSTINGER_API_BASE || 'https://developers.hostinger.com').replace(/\/+$/, '');
}

async function hostingerRequest<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const res = await fetch(`${hostingerApiBase()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${hostingerToken()}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const apiMsg =
        parsed && typeof parsed === 'object' && 'message' in parsed
          ? String((parsed as { message?: unknown }).message || '')
          : '';
      throw new Error(`Hostinger API ${method} ${path.split('?')[0]} → ${res.status}${apiMsg ? `: ${apiMsg.slice(0, 200)}` : ''}`);
    }
    return parsed as T;
  } finally {
    clearTimeout(timer);
  }
}

function listFrom<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)) {
    return (payload as { data: T[] }).data;
  }
  return [];
}

let cachedHostingUsername: { websiteDomain: string; username: string } | null = null;

async function resolveHostingUsername(websiteDomain: string): Promise<string> {
  const fromEnv = String(process.env.HOSTINGER_HOSTING_USERNAME || '').trim();
  if (fromEnv) return fromEnv;
  if (cachedHostingUsername?.websiteDomain === websiteDomain) return cachedHostingUsername.username;
  for (let page = 1; page <= 10; page += 1) {
    const payload = await hostingerRequest<unknown>('GET', `/api/hosting/v1/websites?page=${page}`);
    const sites = listFrom<{ domain?: string; username?: string }>(payload);
    const match = sites.find((s) => String(s.domain || '').toLowerCase() === websiteDomain);
    if (match?.username) {
      cachedHostingUsername = { websiteDomain, username: String(match.username) };
      return cachedHostingUsername.username;
    }
    if (sites.length === 0) break;
  }
  throw new Error(`لم يتم العثور على الموقع ${websiteDomain} في حساب Hostinger`);
}

/**
 * Parks `<sub>.<base>` on the main website and points its DNS at the Hostinger CDN,
 * the same setup the working subdomains already use. Idempotent.
 */
async function provisionOnHostinger(sub: string, baseDomain: string): Promise<void> {
  const websiteDomain = String(process.env.HOSTINGER_WEBSITE_DOMAIN || baseDomain).trim().toLowerCase();
  const fqdn = `${sub}.${baseDomain}`;
  const username = await resolveHostingUsername(websiteDomain);
  const sitePath = `/api/hosting/v1/accounts/${encodeURIComponent(username)}/websites/${encodeURIComponent(websiteDomain)}`;

  const parked = listFrom<{ domain?: string }>(await hostingerRequest('GET', `${sitePath}/parked-domains`));
  if (!parked.some((p) => String(p.domain || '').toLowerCase() === fqdn)) {
    await hostingerRequest('POST', `${sitePath}/parked-domains`, { parked_domain: fqdn });
  }

  const zone = listFrom<{ name?: string; type?: string; records?: Array<{ content?: string }> }>(
    await hostingerRequest('GET', `/api/dns/v1/zones/${encodeURIComponent(baseDomain)}`)
  );
  const sameName = zone.filter((r) => String(r.name || '').toLowerCase() === sub);
  const cdnTarget = `${fqdn}.cdn.hstgr.net.`;
  const hasAlias = sameName.some(
    (r) => r.type === 'ALIAS' && (r.records || []).some((x) => String(x.content || '').toLowerCase() === cdnTarget)
  );
  if (hasAlias) return;
  const blocking = sameName.filter((r) => r.type === 'A' || r.type === 'AAAA' || r.type === 'CNAME');
  if (blocking.length > 0) {
    throw new Error(`يوجد سجل DNS (${blocking.map((r) => r.type).join('/')}) بنفس الاسم "${sub}" — احذفه من hPanel ثم أعد المحاولة`);
  }
  await hostingerRequest('PUT', `/api/dns/v1/zones/${encodeURIComponent(baseDomain)}`, {
    overwrite: true,
    zone: [{ name: sub, type: 'ALIAS', ttl: 300, records: [{ content: cdnTarget }] }],
  });
}

// ---------------------------------------------------------------------------
// HTTPS probe: the subdomain is "active" only once it really serves this store
// ---------------------------------------------------------------------------

function probeUrlFor(sub: string, baseDomain: string): string {
  const template = String(process.env.SUBDOMAIN_PROBE_URL || '').trim();
  if (template) return template.split('{sub}').join(encodeURIComponent(sub));
  return `https://${sub}.${baseDomain}/api/resolve-subdomain`;
}

export async function probeSubdomain(sub: string, baseDomain: string, rid: string): Promise<{ ok: boolean; detail: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(probeUrlFor(sub, baseDomain), {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, detail: `HTTP ${res.status}` };
    const json = (await res.json().catch(() => null)) as { found?: boolean; restaurantId?: string } | null;
    if (json?.found === true && String(json.restaurantId || '') === rid) return { ok: true, detail: 'ok' };
    return { ok: false, detail: 'الاستجابة لا تخص هذا المنيو بعد' };
  } catch (err) {
    const cause = (err as { cause?: { code?: string } })?.cause?.code;
    return { ok: false, detail: cause || errorText(err) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Record helpers
// ---------------------------------------------------------------------------

async function readRestaurant(rid: string): Promise<StoreRecord | null> {
  const { items } = await readPrefixFromStore<StoreRecord>('restaurants/');
  return items.find((r) => r.id === rid) || (await getInternalStoreItem<StoreRecord>(`restaurants/${rid}`)) || null;
}

async function writeRestaurant(rid: string, record: StoreRecord) {
  return upsertRecordInStore(`restaurants/${rid}`, markAuthorizedSubdomainWrite({ ...record, id: rid }));
}

/** Updates status fields only if the record still carries the subdomain being provisioned. */
async function patchStatus(rid: string, sub: string, status: CustomSubdomainStatus, error = ''): Promise<boolean> {
  const current = await readRestaurant(rid);
  if (!current || sanitizeSubdomainValue(String(current.subdomain || '')) !== sub || current.subdomainCustom !== true) {
    return false;
  }
  if (current.subdomainStatus === status && String(current.subdomainError || '') === error) return true;
  const saved = await writeRestaurant(rid, {
    ...current,
    subdomainStatus: status,
    subdomainError: error,
    subdomainUpdatedAt: nowIso(),
  });
  return saved.ok;
}

export function publicSubdomainState(rest: StoreRecord | null | undefined, baseDomain: string) {
  const sub = rest?.subdomainCustom === true ? sanitizeSubdomainValue(String(rest.subdomain || '')) : '';
  const status = (sub ? String(rest?.subdomainStatus || 'provisioning') : '') as CustomSubdomainStatus | '';
  return {
    subdomain: sub,
    status,
    fullUrl: sub ? `https://${sub}.${baseDomain}` : '',
    previousSubdomains: Array.isArray(rest?.previousSubdomains)
      ? (rest!.previousSubdomains as unknown[]).map((s) => sanitizeSubdomainValue(String(s || ''))).filter(Boolean)
      : [],
    slug: sanitizeSubdomainValue(String(rest?.slug || '')),
    pathUrl: rest?.slug ? `https://${baseDomain}/${sanitizeSubdomainValue(String(rest.slug))}` : '',
  };
}

// ---------------------------------------------------------------------------
// Provisioning loop (one per store)
// ---------------------------------------------------------------------------

const provisionTimers = new Map<string, ReturnType<typeof setTimeout>>();

function cancelProvisioning(rid: string): void {
  const t = provisionTimers.get(rid);
  if (t) clearTimeout(t);
  provisionTimers.delete(rid);
}

async function runProvisionStep(rid: string, sub: string, startedAt: number, attempt: number): Promise<void> {
  provisionTimers.delete(rid);
  const rules = await getSubdomainRulesFromStore();
  const current = await readRestaurant(rid);
  if (!current || current.subdomainCustom !== true || sanitizeSubdomainValue(String(current.subdomain || '')) !== sub) {
    return; // subdomain changed or removed meanwhile
  }

  // 1. Register on Hostinger (only on the first attempt and every 6th retry, the call is idempotent)
  let setupError = '';
  if (isHostingerProvisioningConfigured() && (attempt === 0 || attempt % 6 === 0)) {
    try {
      await provisionOnHostinger(sub, rules.baseDomain);
    } catch (err) {
      setupError = errorText(err);
      console.warn(`[SUBDOMAIN] Hostinger setup failed for ${sub}: ${setupError}`);
    }
  }

  // 2. Probe over HTTPS
  const probe = await probeSubdomain(sub, rules.baseDomain, rid);
  if (probe.ok) {
    await patchStatus(rid, sub, 'active');
    console.log(`[SUBDOMAIN] ${sub}.${rules.baseDomain} is active`);
    return;
  }

  const elapsed = Date.now() - startedAt;
  if (elapsed > PROVISION_DEADLINE_MS) {
    await patchStatus(rid, sub, 'failed', setupError || `لم يستجب السب دومين بعد 48 ساعة (${probe.detail})`);
    return;
  }

  const waiting: CustomSubdomainStatus = isHostingerProvisioningConfigured() ? 'provisioning' : 'pending_setup';
  await patchStatus(
    rid,
    sub,
    waiting,
    setupError || (waiting === 'pending_setup' ? 'HOSTINGER_API_TOKEN غير مضاف في إعدادات الاستضافة' : '')
  );

  const delay = PROBE_SCHEDULE_MS[attempt] ?? PROBE_LATE_INTERVAL_MS;
  provisionTimers.set(
    rid,
    setTimeout(() => {
      void runProvisionStep(rid, sub, startedAt, attempt + 1).catch((err) =>
        console.warn('[SUBDOMAIN] provision step error:', errorText(err))
      );
    }, delay)
  );
}

export function startProvisioning(rid: string, sub: string, startedAt = Date.now()): void {
  cancelProvisioning(rid);
  void runProvisionStep(rid, sub, startedAt, 0).catch((err) =>
    console.warn('[SUBDOMAIN] provision error:', errorText(err))
  );
}

/** Resume unfinished provisioning after a restart. */
export async function resumePendingSubdomainProvisioning(): Promise<number> {
  const { items } = await readPrefixFromStore<StoreRecord>('restaurants/');
  let resumed = 0;
  for (const r of items) {
    if (r.deleted === true || r.subdomainCustom !== true) continue;
    const sub = sanitizeSubdomainValue(String(r.subdomain || ''));
    const status = String(r.subdomainStatus || '');
    if (!sub || status === 'active' || status === 'failed') continue;
    const started = Date.parse(String(r.subdomainUpdatedAt || '')) || Date.now();
    startProvisioning(r.id, sub, Math.max(started, Date.now() - PROVISION_DEADLINE_MS + 60 * 60_000));
    resumed += 1;
  }
  return resumed;
}

// ---------------------------------------------------------------------------
// Assign / remove
// ---------------------------------------------------------------------------

export interface AssignResult {
  ok: boolean;
  status: number;
  error?: string;
  state?: ReturnType<typeof publicSubdomainState>;
}

export async function assignCustomSubdomain(rid: string, rawSub: string): Promise<AssignResult> {
  const rules = await getSubdomainRulesFromStore();
  const sub = sanitizeSubdomainValue(rawSub);
  const validation = validateSubdomainFormat(sub, rules);
  if (!validation.valid) {
    return {
      ok: false,
      status: 400,
      error:
        validation.reason === 'blocked_keyword'
          ? 'هذا الاسم محجوز ولا يمكن استخدامه، اختر اسماً آخر.'
          : validation.message || 'اسم السب دومين غير صالح.',
    };
  }

  const { items: restaurants } = await readPrefixFromStore<StoreRecord>('restaurants/');
  const existing = restaurants.find((r) => r.id === rid) || (await getInternalStoreItem<StoreRecord>(`restaurants/${rid}`));
  if (!existing || existing.deleted === true) {
    return { ok: false, status: 404, error: 'المنيو غير موجود.' };
  }
  const conflict = findSubdomainConflict(restaurants, sub, rid);
  if (conflict) {
    return { ok: false, status: 409, error: 'هذا الاسم مستخدم من قبل منيو آخر، اختر اسماً مختلفاً.' };
  }

  const currentSub = existing.subdomainCustom === true ? sanitizeSubdomainValue(String(existing.subdomain || '')) : '';
  if (currentSub === sub) {
    if (existing.subdomainStatus !== 'active') startProvisioning(rid, sub);
    return { ok: true, status: 200, state: publicSubdomainState(existing, rules.baseDomain) };
  }

  const previous = (Array.isArray(existing.previousSubdomains) ? existing.previousSubdomains : [])
    .map((s) => sanitizeSubdomainValue(String(s || '')))
    .filter((s) => s && s !== sub);
  if (currentSub && !previous.includes(currentSub)) previous.unshift(currentSub);

  const rawSlug = sanitizeSubdomainValue(String(existing.slug || ''));
  const keptSlug = rid === 'demo' && (!rawSlug || rawSlug === 'cap-burger') ? 'cap' : rawSlug;
  const next: StoreRecord = {
    ...existing,
    id: rid,
    ...(keptSlug ? { slug: keptSlug } : {}),
    subdomain: sub,
    subdomainCustom: true,
    subdomainStatus: isHostingerProvisioningConfigured() ? 'provisioning' : 'pending_setup',
    subdomainError: '',
    subdomainUpdatedAt: nowIso(),
    previousSubdomains: previous.slice(0, MAX_PREVIOUS_SUBDOMAINS),
  };
  const saved = await writeRestaurant(rid, next);
  if (!saved.ok) {
    return { ok: false, status: 502, error: saved.error || 'تعذر حفظ السب دومين.' };
  }
  startProvisioning(rid, sub);
  return { ok: true, status: 200, state: publicSubdomainState(next, rules.baseDomain) };
}

export async function removeCustomSubdomain(rid: string): Promise<AssignResult> {
  const rules = await getSubdomainRulesFromStore();
  const existing = await readRestaurant(rid);
  if (!existing || existing.deleted === true) {
    return { ok: false, status: 404, error: 'المنيو غير موجود.' };
  }
  cancelProvisioning(rid);
  const next: StoreRecord = { ...existing, id: rid, subdomain: '' };
  delete next.subdomainCustom;
  delete next.subdomainStatus;
  delete next.subdomainError;
  delete next.subdomainUpdatedAt;
  delete next.previousSubdomains;
  const saved = await writeRestaurant(rid, next);
  if (!saved.ok) return { ok: false, status: 502, error: saved.error || 'تعذر حذف السب دومين.' };
  return { ok: true, status: 200, state: publicSubdomainState(next, rules.baseDomain) };
}

// ---------------------------------------------------------------------------
// Owner endpoints (dashboard → Settings)
// ---------------------------------------------------------------------------

async function resolveOwnerTarget(req: Request, res: Response): Promise<{ rid: string; rest: StoreRecord } | null> {
  const ses = req.authSession;
  if (!ses) {
    res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
    return null;
  }
  const rid = String((req.body as { rid?: unknown })?.rid || req.query.rid || ses.rid || '').trim();
  if (!rid || !/^[a-zA-Z0-9_.-]+$/.test(rid)) {
    res.status(400).json({ ok: false, error: 'معرّف المنيو غير صالح.' });
    return null;
  }
  if (!ses.admin) {
    const allData = await readAll(false);
    const owned = getOwnedPartnerRids(allData, ses.personalRid || ses.rid, ses);
    if (!owned.has(rid)) {
      res.status(403).json({ ok: false, error: 'غير مصرح بتعديل هذا المنيو.' });
      return null;
    }
  }
  const rest = await readRestaurant(rid);
  if (!rest || rest.deleted === true) {
    res.status(404).json({ ok: false, error: 'المنيو غير موجود.' });
    return null;
  }
  return { rid, rest };
}

async function ownerPlanAllows(rest: StoreRecord): Promise<boolean> {
  const { items } = await readPrefixFromStore<StoreRecord>('restaurants/');
  const parent = rest.parentRid ? items.find((r) => r.id === rest.parentRid) : undefined;
  const plansList = extractPlansList(await getInternalStoreItem<unknown>('settings/plans'));
  return planAllowsCustomSubdomain(parent || rest, plansList);
}

const PLAN_REQUIRED_MESSAGE = 'السب دومين الخاص متاح في باقة الأعمال الشاملة فقط.';

function sendAssignResult(res: Response, result: AssignResult) {
  if (!result.ok) return res.status(result.status).json({ ok: false, error: result.error });
  return res.json({ ok: true, ...result.state });
}

export function createCustomSubdomainRouter() {
  const router = express.Router();

  router.get('/api/dashboard/subdomain', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const target = await resolveOwnerTarget(req, res);
      if (!target) return;
      const rules = await getSubdomainRulesFromStore();
      const allowed = await ownerPlanAllows(target.rest);
      return res.json({ ok: true, allowed, baseDomain: rules.baseDomain, ...publicSubdomainState(target.rest, rules.baseDomain) });
    } catch (err) {
      return res.status(500).json({ ok: false, error: errorText(err) });
    }
  });

  router.put('/api/dashboard/subdomain', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const target = await resolveOwnerTarget(req, res);
      if (!target) return;
      if (!req.authSession?.admin && !(await ownerPlanAllows(target.rest))) {
        return res.status(403).json({ ok: false, planRequired: true, error: PLAN_REQUIRED_MESSAGE });
      }
      const raw = String((req.body as { subdomain?: unknown })?.subdomain || '');
      return sendAssignResult(res, await assignCustomSubdomain(target.rid, raw));
    } catch (err) {
      return res.status(500).json({ ok: false, error: errorText(err) });
    }
  });

  // Owner asks to re-check now (e.g. after waiting on «قيد التفعيل»). Rate limited per store.
  const lastManualCheck = new Map<string, number>();
  router.post('/api/dashboard/subdomain/recheck', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const target = await resolveOwnerTarget(req, res);
      if (!target) return;
      const rules = await getSubdomainRulesFromStore();
      const state = publicSubdomainState(target.rest, rules.baseDomain);
      if (!state.subdomain || state.status === 'active') return res.json({ ok: true, ...state });
      const last = lastManualCheck.get(target.rid) || 0;
      if (Date.now() - last < 15_000) return res.json({ ok: true, ...state });
      lastManualCheck.set(target.rid, Date.now());
      const probe = await probeSubdomain(state.subdomain, rules.baseDomain, target.rid);
      if (probe.ok) await patchStatus(target.rid, state.subdomain, 'active');
      const fresh = await readRestaurant(target.rid);
      return res.json({ ok: true, ...publicSubdomainState(fresh, rules.baseDomain) });
    } catch (err) {
      return res.status(500).json({ ok: false, error: errorText(err) });
    }
  });

  // ---- Admin (accounts → «اتخذ إجراء» → «إنشاء سب دومين») ----
  const requireAdmin = (req: Request, res: Response): boolean => {
    if (!req.authSession?.admin) {
      res.status(401).json({ ok: false, success: false, error: 'يتطلب تسجيل الدخول بصلاحية إدارة المنصة' });
      return false;
    }
    if (!sessionCanManageSubdomains(req)) {
      res.status(403).json({ ok: false, success: false, error: 'ليست لديك صلاحية إدارة السب دومين' });
      return false;
    }
    return true;
  };
  const adminRid = (req: Request, res: Response): string | null => {
    const rid = String(req.params.rid || '').trim();
    if (!rid || !/^[a-zA-Z0-9_.-]+$/.test(rid)) {
      res.status(400).json({ ok: false, success: false, error: 'معرّف المنيو غير صالح' });
      return null;
    }
    return rid;
  };
  const sendAdmin = async (res: Response, rid: string, result: AssignResult) => {
    if (!result.ok) return res.status(result.status).json({ ok: false, success: false, error: result.error });
    const rules = await getSubdomainRulesFromStore();
    const fresh = await readRestaurant(rid);
    return res.json({ ok: true, success: true, rid, ...(fresh ? adminSubdomainDetails(fresh, rules.baseDomain) : result.state) });
  };

  router.get('/api/admin/subdomains/:rid', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!requireAdmin(req, res)) return;
      const rid = adminRid(req, res);
      if (!rid) return;
      const rest = await readRestaurant(rid);
      if (!rest || rest.deleted === true) return res.status(404).json({ ok: false, error: 'المنيو غير موجود.' });
      const rules = await getSubdomainRulesFromStore();
      return res.json({ ok: true, rid, baseDomain: rules.baseDomain, ...adminSubdomainDetails(rest, rules.baseDomain) });
    } catch (err) {
      return res.status(500).json({ ok: false, error: errorText(err) });
    }
  });

  router.put('/api/admin/subdomains/:rid', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!requireAdmin(req, res)) return;
      const rid = adminRid(req, res);
      if (!rid) return;
      const raw = String((req.body as { subdomain?: unknown })?.subdomain || '');
      return await sendAdmin(res, rid, await assignCustomSubdomain(rid, raw));
    } catch (err) {
      return res.status(500).json({ ok: false, success: false, error: errorText(err) });
    }
  });

  router.post('/api/admin/subdomains/:rid/retry', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!requireAdmin(req, res)) return;
      const rid = adminRid(req, res);
      if (!rid) return;
      const rest = await readRestaurant(rid);
      const sub = rest?.subdomainCustom === true ? sanitizeSubdomainValue(String(rest.subdomain || '')) : '';
      if (!rest || !sub) return res.status(404).json({ ok: false, success: false, error: 'لا يوجد سب دومين لهذا المنيو.' });
      await patchStatus(rid, sub, isHostingerProvisioningConfigured() ? 'provisioning' : 'pending_setup');
      startProvisioning(rid, sub);
      return await sendAdmin(res, rid, { ok: true, status: 200 });
    } catch (err) {
      return res.status(500).json({ ok: false, success: false, error: errorText(err) });
    }
  });

  router.delete('/api/admin/subdomains/:rid', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!requireAdmin(req, res)) return;
      const rid = adminRid(req, res);
      if (!rid) return;
      return await sendAdmin(res, rid, await removeCustomSubdomain(rid));
    } catch (err) {
      return res.status(500).json({ ok: false, success: false, error: errorText(err) });
    }
  });

  return router;
}

/** Admin: does this session have rights to manage store links/subdomains? */
export function sessionCanManageSubdomains(req: Request): boolean {
  const ses = req.authSession;
  if (!ses || !ses.admin) return false;
  const perms =
    ses.role === 'owner' || !ses.staffId
      ? FULL_OWNER_PERMISSIONS
      : req.authPermissions || normalizeHierarchicalPermissions(ses.permissions);
  return Boolean(perms.canManageSubdomains || perms.canEditPartnerLinks || perms.canManageRestaurants);
}

export function adminSubdomainDetails(rest: StoreRecord, baseDomain: string) {
  return {
    ...publicSubdomainState(rest, baseDomain),
    error: rest.subdomainCustom === true ? String(rest.subdomainError || '') : '',
    hostingerConfigured: isHostingerProvisioningConfigured(),
  };
}
