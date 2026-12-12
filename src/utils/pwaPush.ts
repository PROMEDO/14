/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getAuthHeaders } from './storage';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export type PushPermissionState = NotificationPermission | 'unsupported';

export function getDashboardNotificationPermission(): PushPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isWebPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/** True inside the installed app (home-screen / desktop PWA window). */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (
      typeof window.matchMedia === 'function' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: minimal-ui)').matches ||
        window.matchMedia('(display-mode: window-controls-overlay)').matches)
    ) {
      return true;
    }
  } catch {
    // ignore
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export async function requestDashboardNotificationPermission(): Promise<PushPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

/* ----------------------------------------------------------------------- */
/* Local record of which menus this device receives push for.              */
/* ----------------------------------------------------------------------- */

const LOCAL_PUSH_RIDS_KEY = 'mp_push_rids_v2';

type LocalPushState = Record<string, { muted?: boolean; at: number }>;

function readLocalPushState(): LocalPushState {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_PUSH_RIDS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as LocalPushState) : {};
  } catch {
    return {};
  }
}

function writeLocalPushState(next: LocalPushState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_PUSH_RIDS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function setLocalPushRid(rid: string, value: { muted?: boolean } | null): void {
  const state = readLocalPushState();
  if (value) state[rid] = { muted: Boolean(value.muted), at: Date.now() };
  else delete state[rid];
  writeLocalPushState(state);
}

/** Menus this device has opened a dashboard for (and still receives). */
export function getLocalPushRids(): string[] {
  return Object.keys(readLocalPushState());
}

/** Server push will reach this device for `rid` (subscribed and not muted). */
export function isPushActiveForRid(rid: string): boolean {
  const entry = readLocalPushState()[rid];
  return Boolean(entry && !entry.muted && getDashboardNotificationPermission() === 'granted');
}

export function isPushMutedForRid(rid: string): boolean {
  return Boolean(readLocalPushState()[rid]?.muted);
}

/* ----------------------------------------------------------------------- */
/* Local (in-page) system notification — fallback when push is unavailable. */
/* Same tag/data shape as the service worker, so both merge into one.      */
/* ----------------------------------------------------------------------- */

export interface OrderOsNotificationPayload {
  orderId: string;
  rid: string;
  title: string;
  body: string;
  url?: string;
  menuName?: string;
  silent?: boolean;
}

export async function showOrderOsNotification(payload: OrderOsNotificationPayload): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const rid = String(payload.rid || '').trim();
  const orderId = String(payload.orderId || '').trim();
  const tag = `menuplus-orders-${rid}`;
  const targetUrl = payload.url || '/dashboard/orders';
  const icon = rid ? `/api/pwa/dashboard-icon?rid=${encodeURIComponent(rid)}` : '/pwa-192x192.png?v=2';
  const menuName = payload.menuName || 'Menu Plus';

  try {
    if ('serviceWorker' in navigator) {
      let reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
      if (!reg) {
        reg = await Promise.race<ServiceWorkerRegistration | undefined>([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1500)),
        ]);
      }
      if (reg && typeof reg.showNotification === 'function') {
        const existing = await reg.getNotifications({ tag }).catch(() => [] as Notification[]);
        let count = 1;
        const orderIds = orderId ? [orderId] : [];
        for (const n of existing || []) {
          const d = (n?.data || {}) as { orderIds?: string[]; count?: number };
          if (orderId && Array.isArray(d.orderIds) && d.orderIds.includes(orderId)) return true;
          count += Number(d.count || 1);
          if (Array.isArray(d.orderIds)) orderIds.push(...d.orderIds);
        }
        const grouped = count > 1;
        await reg.showNotification(grouped ? `🔔 ${count} طلبات جديدة — ${menuName}` : payload.title, {
          body: grouped ? `آخر طلب: ${payload.body}` : payload.body,
          tag,
          icon,
          badge: '/pwa-192x192.png?v=2',
          requireInteraction: true,
          silent: Boolean(payload.silent),
          dir: 'rtl',
          lang: 'ar',
          ...(payload.silent ? {} : { renotify: true, vibrate: [220, 100, 220] }),
          data: {
            kind: 'order',
            rid,
            menuName,
            count,
            orderIds: orderIds.slice(0, 50),
            url: grouped ? targetUrl.split('?')[0] : targetUrl,
          },
        } as NotificationOptions);
        return true;
      }
    }
  } catch {
    // Fall back to window.Notification on desktop browsers without active SW
  }

  try {
    const notif = new Notification(payload.title, {
      body: payload.body,
      icon,
      tag,
      dir: 'rtl',
      lang: 'ar',
      silent: Boolean(payload.silent),
      requireInteraction: true,
    });
    notif.onclick = () => {
      try {
        window.focus();
        window.dispatchEvent(
          new CustomEvent('menuplus_open_orders', {
            detail: { rid, url: targetUrl },
          })
        );
      } finally {
        notif.close();
      }
    };
    return true;
  } catch {
    return false;
  }
}

/* ----------------------------------------------------------------------- */
/* Push subscription (one per browser; holds a list of menus on the server) */
/* ----------------------------------------------------------------------- */

async function getServiceWorkerRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | undefined> {
  if (!isWebPushSupported()) return undefined;
  return Promise.race<ServiceWorkerRegistration | undefined>([
    navigator.serviceWorker.ready,
    new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), timeoutMs)),
  ]);
}

/** This browser's push endpoint, if it already has a subscription. */
export async function getCurrentPushEndpoint(): Promise<string> {
  try {
    const reg = await getServiceWorkerRegistration(2500);
    const sub = await reg?.pushManager?.getSubscription();
    return sub?.endpoint || '';
  } catch {
    return '';
  }
}

async function postJson<T>(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: T | null }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as T | null;
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

/**
 * Makes sure this browser has a push subscription and that `rid` is in its
 * server-side list. Never removes other menus from the list.
 */
export async function syncDashboardPushSubscription(options: {
  rid: string;
  requestPermission?: boolean;
}): Promise<{
  ok: boolean;
  permission: PushPermissionState;
  subscribed: boolean;
  muted: boolean;
}> {
  const rid = String(options.rid || '').trim();
  const currentPerm = getDashboardNotificationPermission();
  if (!isWebPushSupported() || !rid) {
    return { ok: false, permission: currentPerm, subscribed: false, muted: false };
  }

  let permission = currentPerm;
  if (options.requestPermission && permission === 'default') {
    permission = await requestDashboardNotificationPermission();
  }
  if (permission !== 'granted') {
    return { ok: false, permission, subscribed: false, muted: false };
  }

  try {
    const reg = await getServiceWorkerRegistration(4000);
    if (!reg || !reg.pushManager) {
      return { ok: false, permission, subscribed: false, muted: false };
    }

    const keyRes = await fetch('/api/pwa/push-public-key', {
      credentials: 'include',
      headers: getAuthHeaders(),
      cache: 'no-store',
    });
    if (!keyRes.ok) {
      return { ok: false, permission, subscribed: false, muted: false };
    }
    const keyData = (await keyRes.json()) as { publicKey?: string };
    const publicKey = String(keyData.publicKey || '').trim();
    if (!publicKey) {
      return { ok: false, permission, subscribed: false, muted: false };
    }

    const expectedKeyBytes = urlBase64ToUint8Array(publicKey);
    let subscription = await reg.pushManager.getSubscription();
    if (subscription) {
      const existingKeyBuf = subscription.options?.applicationServerKey;
      if (existingKeyBuf) {
        const existingBytes = new Uint8Array(existingKeyBuf);
        const mismatch =
          existingBytes.length !== expectedKeyBytes.length ||
          existingBytes.some((b, idx) => b !== expectedKeyBytes[idx]);
        if (mismatch) {
          await subscription.unsubscribe().catch(() => false);
          subscription = null;
        }
      }
    }

    if (!subscription) {
      try {
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKeyBytes as unknown as BufferSource,
        });
      } catch {
        const stale = await reg.pushManager.getSubscription().catch(() => null);
        if (stale) {
          await stale.unsubscribe().catch(() => false);
          subscription = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: expectedKeyBytes as unknown as BufferSource,
          });
        }
      }
    }

    if (!subscription) {
      return { ok: false, permission, subscribed: false, muted: false };
    }

    const res = await postJson<{ ok?: boolean; muted?: boolean }>('/api/pwa/push-subscribe', {
      subscription: subscription.toJSON(),
      rid,
    });
    const muted = Boolean(res.data?.muted);
    if (res.ok) setLocalPushRid(rid, { muted });
    return { ok: res.ok, permission, subscribed: res.ok, muted };
  } catch {
    return { ok: false, permission, subscribed: false, muted: false };
  }
}

/** Stops this device receiving `rid` (used on logout). */
export async function removeDashboardPushRid(rid: string): Promise<void> {
  const clean = String(rid || '').trim();
  if (!clean) return;
  setLocalPushRid(clean, null);
  const endpoint = await getCurrentPushEndpoint();
  if (!endpoint) return;
  await postJson('/api/pwa/push-unsubscribe', { endpoint, rid: clean });
}

export interface PushDeviceRow {
  id: string;
  label: string;
  muted: boolean;
  updatedAt: number;
  current: boolean;
}

export async function fetchPushDevices(rid: string): Promise<PushDeviceRow[] | null> {
  const endpoint = await getCurrentPushEndpoint();
  const res = await postJson<{ ok?: boolean; devices?: PushDeviceRow[] }>('/api/pwa/push-devices', {
    rid,
    endpoint,
  });
  if (!res.ok || !Array.isArray(res.data?.devices)) return null;
  const devices = res.data!.devices!;
  const current = devices.find((d) => d.current);
  if (current) setLocalPushRid(rid, { muted: current.muted });
  else setLocalPushRid(rid, null);
  return devices;
}

export async function removePushDevice(rid: string, deviceId: string): Promise<boolean> {
  const res = await postJson<{ ok?: boolean }>('/api/pwa/push-device-remove', { rid, deviceId });
  return Boolean(res.ok && res.data?.ok);
}

export async function setDevicePushMuted(rid: string, muted: boolean): Promise<{ ok: boolean; error?: string }> {
  const endpoint = await getCurrentPushEndpoint();
  if (!endpoint) return { ok: false, error: 'هذا الجهاز غير مشترك بالإشعارات بعد.' };
  const res = await postJson<{ ok?: boolean; error?: string }>('/api/pwa/push-mute', { rid, endpoint, muted });
  if (res.ok) setLocalPushRid(rid, { muted });
  return { ok: res.ok, error: res.data?.error };
}

export async function sendServerTestPush(rid: string, delayMs = 5000): Promise<{ ok: boolean; error?: string }> {
  const endpoint = await getCurrentPushEndpoint();
  if (!endpoint) return { ok: false, error: 'هذا الجهاز غير مشترك بالإشعارات بعد.' };
  const res = await postJson<{ ok?: boolean; error?: string }>('/api/pwa/push-test', { rid, endpoint, delayMs });
  return { ok: res.ok, error: res.data?.error };
}

/* ----------------------------------------------------------------------- */
/* Answering the service worker: "what is this window showing?"            */
/* ----------------------------------------------------------------------- */

export interface PushClientContext {
  ctx: 'dashboard' | 'admin' | 'menu' | 'other';
  rid?: string;
  /** On a public menu page while logged in as an owner. */
  owner?: boolean;
}

let currentClientContext: PushClientContext = { ctx: 'other' };
let responderInstalled = false;

export function setPushClientContext(next: PushClientContext): void {
  currentClientContext = next;
}

export function installPushClientResponder(): void {
  if (responderInstalled || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  responderInstalled = true;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    if (event.data?.type !== 'MENUPLUS_WHO_ARE_YOU') return;
    const port = event.ports && event.ports[0];
    if (!port) return;
    try {
      port.postMessage({
        ...currentClientContext,
        visible: typeof document === 'undefined' || document.visibilityState === 'visible',
      });
    } catch {
      // ignore
    }
  });
}
