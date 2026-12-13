/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Web Push for dashboards.
 *
 * One browser (per origin) has ONE push subscription, shared by the installed
 * app and the normal browser tabs. Each subscription therefore keeps a list of
 * the menus (rids) whose dashboard was opened on that device; opening another
 * dashboard ADDS to the list instead of replacing it. Logging out of a menu
 * removes only that menu. A menu can be muted per device.
 */

import crypto from 'node:crypto';
import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';
import {
  deleteInternalStoreItem,
  getInternalStoreItem,
  readPrefixFromStore,
  setInternalStoreItem,
} from './db/store.ts';

const VAPID_KEYS_STORE_KEY = 'settings/web_push_vapid_keys';
const PUSH_SUB_PREFIX = 'web_push_subs/';
const EXPIRY_SENT_PREFIX = 'web_push_expiry_sent/';
const MAX_RIDS_PER_DEVICE = 60;

interface StoredVapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
  createdAt: number;
}

export interface StoredPushSubscription {
  id: string;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  /** Menus whose dashboard was opened on this device (v2). */
  rids?: string[];
  /** Menus this device keeps subscribed but does not want alerts for. */
  mutedRids?: string[];
  /** Legacy (v1) list — replaced on every page load; no longer used for sending. */
  ownedRids?: string[];
  accountId?: string;
  userAgent?: string;
  updatedAt: number;
  createdAt: number;
}

export interface PushDeviceInfo {
  id: string;
  label: string;
  muted: boolean;
  updatedAt: number;
}

let cachedVapidKeys: StoredVapidKeys | null = null;
let vapidInitPromise: Promise<StoredVapidKeys> | null = null;

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

export function pushDeviceIdForEndpoint(endpoint: string): string {
  const clean = String(endpoint || '').trim();
  return clean ? hashEndpoint(clean) : '';
}

function cleanRid(raw: unknown): string {
  return String(raw || '').trim().slice(0, 120);
}

export async function ensureWebPushVapidKeys(): Promise<StoredVapidKeys> {
  if (cachedVapidKeys) return cachedVapidKeys;
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    const cleanDomain = 'menuplus.io';
    const defaultSubject = `mailto:support@${cleanDomain}`;

    const existing = await getInternalStoreItem<StoredVapidKeys>(VAPID_KEYS_STORE_KEY);
    if (existing && existing.publicKey && existing.privateKey) {
      cachedVapidKeys = existing;
      setVapidDetails(
        existing.subject || defaultSubject,
        existing.publicKey,
        existing.privateKey
      );
      return existing;
    }

    const generated = generateVAPIDKeys();
    const record: StoredVapidKeys = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject: defaultSubject,
      createdAt: Date.now(),
    };
    await setInternalStoreItem(VAPID_KEYS_STORE_KEY, record);
    cachedVapidKeys = record;
    setVapidDetails(record.subject, record.publicKey, record.privateKey);
    return record;
  })();

  try {
    return await vapidInitPromise;
  } finally {
    vapidInitPromise = null;
  }
}

export async function getWebPushPublicKey(): Promise<string> {
  const keys = await ensureWebPushVapidKeys();
  return keys.publicKey;
}

/** Short human label for a device, from its user agent. */
export function describePushDevice(userAgent?: string): string {
  const ua = String(userAgent || '');
  let device = 'جهاز';
  if (/iPhone/i.test(ua)) device = 'آيفون';
  else if (/iPad/i.test(ua)) device = 'آيباد';
  else if (/Android/i.test(ua)) device = /Mobile/i.test(ua) ? 'هاتف أندرويد' : 'تابلت أندرويد';
  else if (/Windows/i.test(ua)) device = 'كمبيوتر ويندوز';
  else if (/Macintosh|Mac OS X/i.test(ua)) device = 'كمبيوتر ماك';
  else if (/Linux/i.test(ua)) device = 'كمبيوتر لينكس';

  let browser = '';
  if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
  else if (/CriOS|Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  return browser ? `${device} • ${browser}` : device;
}

async function readSubscription(id: string): Promise<StoredPushSubscription | null> {
  if (!id) return null;
  return getInternalStoreItem<StoredPushSubscription>(`${PUSH_SUB_PREFIX}${id}`);
}

async function writeSubscription(record: StoredPushSubscription): Promise<void> {
  await setInternalStoreItem(`${PUSH_SUB_PREFIX}${record.id}`, record);
}

/** Adds `rid` to this device's subscription (creating it if needed). */
export async function addPushSubscriptionRid(params: {
  subscription: {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  rid: string;
  accountId?: string;
  userAgent?: string;
}): Promise<{ ok: boolean; id?: string; muted?: boolean; error?: string }> {
  const endpoint = String(params.subscription?.endpoint || '').trim();
  const p256dh = String(params.subscription?.keys?.p256dh || '').trim();
  const auth = String(params.subscription?.keys?.auth || '').trim();
  const rid = cleanRid(params.rid);

  if (!endpoint || !p256dh || !auth) {
    return { ok: false, error: 'بيانات الاشتراك بالإشعارات غير مكتملة.' };
  }
  if (!rid) {
    return { ok: false, error: 'لم يتم تحديد المنيو.' };
  }

  const id = hashEndpoint(endpoint);
  const existing = await readSubscription(id);
  const now = Date.now();

  const rids = Array.from(new Set([...(existing?.rids || []), rid])).slice(-MAX_RIDS_PER_DEVICE);
  const mutedRids = (existing?.mutedRids || []).filter((r) => rids.includes(r));

  const record: StoredPushSubscription = {
    id,
    endpoint,
    keys: { p256dh, auth },
    rids,
    mutedRids,
    ...(params.accountId ? { accountId: params.accountId } : {}),
    ...(params.userAgent ? { userAgent: params.userAgent.slice(0, 220) } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  await writeSubscription(record);
  return { ok: true, id, muted: mutedRids.includes(rid) };
}

/** Removes `rid` from the device with this endpoint; deletes the record when empty. */
export async function removePushSubscriptionRid(endpoint: string, rid: string): Promise<void> {
  const id = pushDeviceIdForEndpoint(endpoint);
  await removePushDeviceRid(id, rid);
}

export async function removePushDeviceRid(id: string, rid: string): Promise<boolean> {
  const target = cleanRid(rid);
  if (!id || !target) return false;
  const existing = await readSubscription(id);
  if (!existing) return false;
  const rids = (existing.rids || []).filter((r) => r !== target);
  if (rids.length === (existing.rids || []).length) return false;
  if (rids.length === 0) {
    await deleteInternalStoreItem(`${PUSH_SUB_PREFIX}${id}`);
    return true;
  }
  await writeSubscription({
    ...existing,
    rids,
    mutedRids: (existing.mutedRids || []).filter((r) => r !== target),
    updatedAt: Date.now(),
  });
  return true;
}

/** Removes the whole device subscription (browser unsubscribed). */
export async function removePushSubscription(endpoint: string): Promise<void> {
  const id = pushDeviceIdForEndpoint(endpoint);
  if (!id) return;
  await deleteInternalStoreItem(`${PUSH_SUB_PREFIX}${id}`);
}

export async function setPushRidMuted(
  endpoint: string,
  rid: string,
  muted: boolean
): Promise<{ ok: boolean; error?: string }> {
  const id = pushDeviceIdForEndpoint(endpoint);
  const target = cleanRid(rid);
  const existing = id ? await readSubscription(id) : null;
  if (!existing || !target || !(existing.rids || []).includes(target)) {
    return { ok: false, error: 'هذا الجهاز غير مشترك بإشعارات هذا المنيو.' };
  }
  const set = new Set(existing.mutedRids || []);
  if (muted) set.add(target);
  else set.delete(target);
  await writeSubscription({ ...existing, mutedRids: Array.from(set), updatedAt: Date.now() });
  return { ok: true };
}

async function listSubscriptionsForRid(rid: string): Promise<StoredPushSubscription[]> {
  const target = cleanRid(rid);
  if (!target) return [];
  const { items } = await readPrefixFromStore<StoredPushSubscription>(PUSH_SUB_PREFIX);
  return items.filter(
    (sub) =>
      sub &&
      typeof sub === 'object' &&
      sub.endpoint &&
      sub.keys?.p256dh &&
      sub.keys?.auth &&
      Array.isArray(sub.rids) &&
      sub.rids.includes(target)
  ) as StoredPushSubscription[];
}

export async function listPushDevicesForRid(rid: string): Promise<PushDeviceInfo[]> {
  const subs = await listSubscriptionsForRid(rid);
  const target = cleanRid(rid);
  return subs
    .map((sub) => ({
      id: String(sub.id || hashEndpoint(sub.endpoint)),
      label: describePushDevice(sub.userAgent),
      muted: (sub.mutedRids || []).includes(target),
      updatedAt: Number(sub.updatedAt || 0),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface WebPushPayload {
  kind: 'order' | 'test' | 'expiry';
  rid: string;
  title: string;
  body: string;
  url: string;
  orderId?: string;
  menuName?: string;
  slug?: string;
  at?: number;
}

async function deliver(
  subs: StoredPushSubscription[],
  payload: WebPushPayload,
  logTag: string
): Promise<{ sent: number; removed: number; failed: number }> {
  if (subs.length === 0) return { sent: 0, removed: 0, failed: 0 };
  const vapid = await ensureWebPushVapidKeys();
  const body = JSON.stringify({ ...payload, at: payload.at || Date.now() });
  let sent = 0;
  let removed = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
          body,
          {
            TTL: payload.kind === 'order' ? 60 * 60 : 6 * 60 * 60,
            urgency: 'high',
            vapidDetails: {
              subject: vapid.subject,
              publicKey: vapid.publicKey,
              privateKey: vapid.privateKey,
            },
          }
        );
        sent += 1;
      } catch (err: any) {
        const statusCode = Number(err?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          removed += 1;
          await deleteInternalStoreItem(`${PUSH_SUB_PREFIX}${sub.id}`).catch(() => {});
        } else {
          failed += 1;
          let host = '';
          try {
            host = new URL(sub.endpoint).host;
          } catch {
            host = 'unknown';
          }
          console.warn(
            `[WebPush ${logTag}] rid=${payload.rid} device=${String(sub.id).slice(0, 8)} host=${host} status=${statusCode || 'n/a'} ${
              err instanceof Error ? err.message.slice(0, 160) : ''
            }`
          );
        }
      }
    })
  );

  if (removed > 0 || failed > 0) {
    console.warn(`[WebPush ${logTag}] rid=${payload.rid} sent=${sent} removed=${removed} failed=${failed}`);
  }
  return { sent, removed, failed };
}

function formatMoney(raw: unknown, currencyRaw: unknown): string {
  const value = Number(raw ?? 0);
  if (!Number.isFinite(value) || value <= 0) return '';
  const currency = String(currencyRaw || 'IQD').toUpperCase() === 'USD' ? '$' : 'د.ع';
  return `${value.toLocaleString('en-US')} ${currency}`;
}

/** Dashboard orders URL for a menu, opening `orderId` when given. */
export function buildDashboardOrdersUrl(rest: Record<string, unknown> | undefined, orderId?: string): string {
  const slug = String(rest?.slug || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '');
  const base = slug && !slug.includes('/') ? `/${encodeURIComponent(slug)}/dashboard/orders` : '/dashboard/orders';
  return orderId ? `${base}?order=${encodeURIComponent(orderId)}` : base;
}

function summarizeItems(ord: Record<string, unknown>): string {
  const items = Array.isArray(ord.items) ? (ord.items as Array<Record<string, unknown>>) : [];
  const parts: string[] = [];
  for (const it of items.slice(0, 3)) {
    const name = String(it?.n || '').trim();
    if (!name) continue;
    const qty = Number(it?.q || 1);
    parts.push(qty > 1 ? `${name} ×${qty}` : name);
  }
  if (parts.length === 0) return '';
  return items.length > 3 ? `${parts.join('، ')} +${items.length - 3}` : parts.join('، ');
}

export async function sendOrderWebPushNotifications(
  rest: Record<string, unknown> | undefined,
  ord: Record<string, unknown>
): Promise<{ sent: number; removed: number }> {
  const rid = cleanRid(ord.rid || rest?.id);
  if (!rid) return { sent: 0, removed: 0 };

  const targets = (await listSubscriptionsForRid(rid)).filter((sub) => !(sub.mutedRids || []).includes(rid));
  if (targets.length === 0) return { sent: 0, removed: 0 };

  const menuName = String(rest?.n || 'Menu Plus').trim() || 'Menu Plus';
  const seqNum = ord.orderSeq || ord.seq;
  const orderCode = seqNum ? `#${seqNum}` : `#${String(ord.id || '').slice(-5).toUpperCase()}`;
  const orderTypeLabel =
    ord.type === 'table'
      ? `طاولة ${ord.table || ''}`.trim()
      : ord.type === 'pickup'
      ? 'استلام'
      : 'توصيل';
  const total = formatMoney(ord.tot ?? ord.total, rest?.currency);
  const items = summarizeItems(ord);
  const orderId = String(ord.id || '');

  const res = await deliver(
    targets,
    {
      kind: 'order',
      rid,
      orderId,
      menuName,
      slug: String(rest?.slug || ''),
      title: `🔔 طلب ${orderCode} — ${menuName}`,
      body: [orderTypeLabel, total, items].filter(Boolean).join(' • '),
      url: buildDashboardOrdersUrl(rest, orderId),
    },
    'order'
  );
  return { sent: res.sent, removed: res.removed };
}

/** Real end-to-end test: server → push service → this device only. */
export async function sendTestWebPush(
  endpoint: string,
  rest: Record<string, unknown> | undefined,
  rid: string
): Promise<{ ok: boolean; error?: string }> {
  const id = pushDeviceIdForEndpoint(endpoint);
  const sub = id ? await readSubscription(id) : null;
  if (!sub || !(sub.rids || []).includes(rid)) {
    return { ok: false, error: 'هذا الجهاز غير مشترك بإشعارات هذا المنيو بعد.' };
  }
  const menuName = String(rest?.n || 'Menu Plus').trim() || 'Menu Plus';
  const res = await deliver(
    [sub],
    {
      kind: 'test',
      rid,
      menuName,
      slug: String(rest?.slug || ''),
      title: `🔔 طلب تجريبي — ${menuName}`,
      body: 'توصيل • 15,000 د.ع • برجر ×2، بيبسي',
      url: buildDashboardOrdersUrl(rest),
    },
    'test'
  );
  if (res.sent > 0) return { ok: true };
  if (res.removed > 0) return { ok: false, error: 'انتهت صلاحية اشتراك هذا الجهاز — أعد فتح اللوحة لتفعيله.' };
  return { ok: false, error: 'تعذر إرسال الإشعار من السيرفر.' };
}

/**
 * Warns devices of menus whose subscription (`rest.e`, YYYY-MM-DD) ends within
 * 3 days. At most one alert per menu per day.
 */
export async function runSubscriptionExpiryPushCheck(
  restaurants: Array<Record<string, unknown>>,
  opts: { warnDays?: number; body?: string } = {}
): Promise<number> {
  const warnDays = Math.max(0, Math.min(30, Math.round(Number(opts.warnDays ?? 3))));
  const warnBody = String(opts.body || '').trim() || 'جدّد الاشتراك حتى يبقى المنيو والطلبات تعمل بدون توقف.';
  const { items: subs } = await readPrefixFromStore<StoredPushSubscription>(PUSH_SUB_PREFIX);
  const subscribedRids = new Set<string>();
  for (const sub of subs) {
    if (Array.isArray(sub?.rids)) sub.rids.forEach((r) => subscribedRids.add(r));
  }
  if (subscribedRids.size === 0) return 0;

  const todayStr = new Date().toISOString().slice(0, 10);
  let alerts = 0;

  for (const rest of restaurants) {
    const rid = cleanRid(rest?.id);
    if (!rid || !subscribedRids.has(rid)) continue;
    const exp = String(rest?.e || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) continue;
    const daysLeft = Math.round(
      (Date.parse(`${exp}T00:00:00Z`) - Date.parse(`${todayStr}T00:00:00Z`)) / 86_400_000
    );
    if (daysLeft < 0 || daysLeft > warnDays) continue;

    const sentKey = `${EXPIRY_SENT_PREFIX}${rid}`;
    const lastSent = await getInternalStoreItem<{ day?: string }>(sentKey);
    if (lastSent?.day === todayStr) continue;

    const menuName = String(rest?.n || 'Menu Plus').trim() || 'Menu Plus';
    const targets = (await listSubscriptionsForRid(rid)).filter((s) => !(s.mutedRids || []).includes(rid));
    if (targets.length === 0) continue;
    await deliver(
      targets,
      {
        kind: 'expiry',
        rid,
        menuName,
        slug: String(rest?.slug || ''),
        title: `⏳ اشتراك ${menuName} ينتهي ${
          daysLeft === 0 ? 'اليوم' : daysLeft === 1 ? 'غداً' : `بعد ${daysLeft} أيام`
        }`,
        body: warnBody,
        url: buildDashboardOrdersUrl(rest).replace(/\/orders$/, '/home'),
      },
      'expiry'
    );
    await setInternalStoreItem(sentKey, { day: todayStr, at: Date.now() }).catch(() => {});
    alerts += 1;
  }
  return alerts;
}
