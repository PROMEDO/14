/* @license SPDX-License-Identifier: Apache-2.0 */
const CACHE_NAME = 'menuplus-shell-v11';
const SHELL_ASSETS = [
  '/manifest.webmanifest',
  '/assets/aistudio/icon_f95f5a07.png?v=2',
  '/apple-touch-icon.png?v=2',
  '/pwa-192x192.png?v=2',
  '/pwa-512x512.png?v=2',
  '/pwa-maskable-512x512.png?v=2',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode === 'navigate') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/@')) return;

  // Never serve stale cached HTML or hashed CSS/JS from SW:
  // only serve cached static icons/manifest when cached in SHELL_ASSETS.
  if (SHELL_ASSETS.includes(url.pathname + url.search)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req))
    );
  }
});

/* ------------------------------------------------------------------------ */
/* Notifications                                                            */
/*                                                                          */
/* What the user sees depends on what is open on this device right now:     */
/*  - this menu's dashboard visible   → no system notification; the page    */
/*                                       rings the bell and shows the order  */
/*  - owner looking at a public menu  → notification with sound + bell       */
/*  - another dashboard / admin panel → silent notification                  */
/*  - nothing visible (closed/locked) → notification with sound + vibration  */
/* Several orders of the same menu are merged into one notification.        */
/* ------------------------------------------------------------------------ */

/** Asks a window what it is showing. Resolves null if it does not answer. */
function askClientContext(client) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 700);
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = (ev) => {
        clearTimeout(timer);
        finish(ev && ev.data && typeof ev.data === 'object' ? ev.data : null);
      };
      client.postMessage({ type: 'MENUPLUS_WHO_ARE_YOU' }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

/** Fallback when a window does not answer (still loading, old version). */
function guessContextFromUrl(rawUrl, data) {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname.toLowerCase();
    if (u.hostname.startsWith('admin.') || path.startsWith('/admin')) {
      return { ctx: 'admin', rid: '' };
    }
    const segs = path.split('/').filter(Boolean);
    const dashIdx = segs.indexOf('dashboard');
    if (dashIdx === 0 || dashIdx === 1) {
      const slug = dashIdx === 1 ? decodeURIComponent(segs[0]) : '';
      const branchRid = segs[1] === 'b' && segs[2] ? decodeURIComponent(segs[2]) : '';
      const matchesSlug = slug && data.slug && slug === String(data.slug).toLowerCase();
      return { ctx: 'dashboard', rid: branchRid || (matchesSlug ? data.rid : '') };
    }
  } catch {
    // ignore bad URLs
  }
  return { ctx: 'other', rid: '' };
}

function notificationIcon(rid) {
  return rid ? `/api/pwa/dashboard-icon?rid=${encodeURIComponent(rid)}` : '/pwa-192x192.png?v=2';
}

async function showOrderNotification(data, silent) {
  const rid = String(data.rid || '');
  const orderId = String(data.orderId || '');
  const tag = `menuplus-orders-${rid}`;
  const existing = await self.registration.getNotifications({ tag }).catch(() => []);

  let count = 1;
  const orderIds = orderId ? [orderId] : [];
  for (const n of existing || []) {
    const d = (n && n.data) || {};
    if (orderId && Array.isArray(d.orderIds) && d.orderIds.includes(orderId)) {
      return; // already shown (page fallback or duplicate push)
    }
    count += Number(d.count || 1);
    if (Array.isArray(d.orderIds)) orderIds.push(...d.orderIds);
  }

  const menuName = String(data.menuName || 'Menu Plus');
  const grouped = count > 1;
  const listUrl = String(data.url || '/dashboard/orders').split('?')[0];

  await self.registration.showNotification(
    grouped ? `🔔 ${count} طلبات جديدة — ${menuName}` : data.title,
    {
      body: grouped ? `آخر طلب: ${data.body || ''}` : data.body,
      tag,
      renotify: !silent,
      silent: Boolean(silent),
      requireInteraction: true,
      ...(silent ? {} : { vibrate: [220, 100, 220, 100, 220] }),
      icon: notificationIcon(rid),
      badge: '/pwa-192x192.png?v=2',
      dir: 'rtl',
      lang: 'ar',
      data: {
        kind: 'order',
        rid,
        menuName,
        count,
        orderIds: orderIds.slice(0, 50),
        url: grouped ? listUrl : data.url || listUrl,
      },
    }
  );
}

self.addEventListener('push', (event) => {
  let data = {
    kind: 'order',
    title: '🔔 طلب جديد',
    body: 'وصلك طلب جديد في لوحة التحكم',
    url: '/dashboard/orders',
    rid: '',
    orderId: '',
    menuName: '',
    slug: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = { ...data, ...parsed };
      }
    } catch {
      const text = event.data.text();
      if (text) data.body = text;
    }
  }

  event.waitUntil(
    (async () => {
      const rid = String(data.rid || '').trim();
      const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });

      // Let every open window refresh its data (each decides by itself what to do).
      for (const client of clientsList) {
        try {
          client.postMessage({
            type: 'MENUPLUS_NEW_ORDER_PUSH',
            kind: data.kind,
            rid,
            orderId: data.orderId || '',
          });
        } catch {
          // ignore
        }
      }

      if (data.kind === 'expiry') {
        await self.registration.showNotification(data.title, {
          body: data.body,
          tag: `menuplus-expiry-${rid}`,
          icon: notificationIcon(rid),
          badge: '/pwa-192x192.png?v=2',
          dir: 'rtl',
          lang: 'ar',
          data: { kind: 'expiry', rid, url: data.url || '/dashboard/home' },
        });
        return;
      }

      const visible = clientsList.filter((c) => c.visibilityState === 'visible');
      const contexts = await Promise.all(
        visible.map(async (client) => ({
          client,
          info: (await askClientContext(client)) || guessContextFromUrl(client.url, data),
        }))
      );

      const sameDashboard = contexts.find((x) => x.info.ctx === 'dashboard' && x.info.rid === rid);
      const ownerOnMenu = contexts.find((x) => x.info.ctx === 'menu' && x.info.owner === true);
      const busyElsewhere = contexts.some((x) => x.info.ctx === 'dashboard' || x.info.ctx === 'admin');

      if (data.kind === 'test') {
        // The test always shows the real system notification.
        await self.registration.showNotification(data.title, {
          body: data.body,
          tag: `menuplus-test-${rid}`,
          renotify: true,
          requireInteraction: false,
          vibrate: [220, 100, 220],
          icon: notificationIcon(rid),
          badge: '/pwa-192x192.png?v=2',
          dir: 'rtl',
          lang: 'ar',
          data: { kind: 'test', rid, url: data.url || '/dashboard/orders' },
        });
        return;
      }

      if (sameDashboard) {
        // The dashboard of this menu is on screen: it rings and shows the order itself.
        return;
      }

      if (ownerOnMenu) {
        try {
          ownerOnMenu.client.postMessage({ type: 'MENUPLUS_PLAY_ORDER_BELL', rid });
        } catch {
          // ignore
        }
      }

      const silent = !ownerOnMenu && busyElsewhere;
      await showOrderNotification(data, silent);
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const targetUrl = String(notifData.url || '/dashboard/orders');
  const targetRid = String(notifData.rid || '').trim();

  event.waitUntil(
    (async () => {
      const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const sameOrigin = clientsList.filter((c) => {
        try {
          return new URL(c.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });

      const isDashboardUrl = (raw) => {
        try {
          const segs = new URL(raw).pathname.toLowerCase().split('/').filter(Boolean);
          return segs[0] === 'dashboard' || segs[1] === 'dashboard';
        } catch {
          return false;
        }
      };

      const preferred =
        sameOrigin.find((c) => c.focused) ||
        sameOrigin.find((c) => isDashboardUrl(c.url)) ||
        sameOrigin[0];

      if (preferred && 'focus' in preferred) {
        try {
          await preferred.focus();
        } catch {
          // focus can fail without user activation on some platforms
        }
        try {
          preferred.postMessage({ type: 'MENUPLUS_NAVIGATE_ORDERS', url: targetUrl, rid: targetRid });
          return;
        } catch {
          // fall through to opening a window
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
