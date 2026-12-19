/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// «تنظيف قاعدة البيانات»: removes only data nothing can use any more.
//  - sign-in sessions that already expired (the server refuses them anyway)
//  - Telegram one-time leftovers: message locks, old link tokens, unused legacy keys
//  - categories / items / orders / loyalty / reviews / customers whose restaurant
//    record no longer exists at all (no dashboard or menu can reach them)
// Restaurants (even soft-deleted ones), accounts, settings, images, the change
// log, push subscriptions and backups are never touched.
// Everything is read straight from the database first; if a read fails the
// cleanup stops and deletes nothing.

import {
  deleteInternalStoreItem,
  deleteRecordPhysicallyFromStore,
  readPrefixFromStore,
} from './db/store.ts';

const DAY = 24 * 60 * 60 * 1000;

export interface DbCleanupGroup {
  id: string;
  label: string;
  count: number;
}

export interface DbCleanupResult {
  ok: boolean;
  error?: string;
  groups: DbCleanupGroup[];
  total: number;
  removed?: number;
  failed?: number;
}

const ORPHAN_PREFIXES: Array<{ prefix: string; label: string }> = [
  { prefix: 'cats/', label: 'أقسام لمطاعم محذوفة نهائياً' },
  { prefix: 'items/', label: 'أصناف لمطاعم محذوفة نهائياً' },
  { prefix: 'orders/', label: 'طلبات لمطاعم محذوفة نهائياً' },
  { prefix: 'loyalty/', label: 'نقاط ولاء لمطاعم محذوفة نهائياً' },
  { prefix: 'reviews/', label: 'تقييمات لمطاعم محذوفة نهائياً' },
  { prefix: 'customers/', label: 'زبائن لمطاعم محذوفة نهائياً' },
  { prefix: 'customer_profiles/', label: 'ملفات زبائن لمطاعم محذوفة نهائياً' },
];

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Collects what can go; with `run` it also deletes it. */
export async function runDbCleanup(run: boolean): Promise<DbCleanupResult> {
  const now = Date.now();
  const internalKeys: Array<{ group: string; key: string }> = [];
  const coreKeys: Array<{ group: string; key: string }> = [];
  const groups = new Map<string, DbCleanupGroup>();
  const add = (id: string, label: string, list: typeof internalKeys, key: string) => {
    const g = groups.get(id) || { id, label, count: 0 };
    g.count += 1;
    groups.set(id, g);
    list.push({ group: id, key });
  };

  const read = async (prefix: string) => {
    const res = await readPrefixFromStore<Record<string, unknown>>(prefix, { force: true });
    if (res.error) throw new Error(`تعذر قراءة ${prefix} من قاعدة البيانات، ولم يُحذف أي شيء.`);
    return res.items;
  };

  try {
    // 1. Expired sign-in sessions (kept one extra hour as a margin).
    for (const s of await read('user_sessions/')) {
      const exp = num(s.expiresAt) || num((s.session as Record<string, unknown> | undefined)?.expiresAt);
      if (exp > 0 && exp < now - 60 * 60 * 1000) {
        add('sessions', 'جلسات دخول منتهية', internalKeys, `user_sessions/${s.id}`);
      }
    }

    // 2. Telegram leftovers.
    for (const l of await read('telegram_msg_lock/')) {
      if (num(l.claimedAt) > 0 && num(l.claimedAt) < now - DAY) {
        add('tg_locks', 'أقفال رسائل تيليجرام قديمة', internalKeys, `telegram_msg_lock/${l.id}`);
      }
    }
    for (const l of await read('telegram_pending_chat_link/')) {
      if (num(l.requestedAt) > 0 && num(l.requestedAt) < now - 7 * DAY) {
        add('tg_links', 'روابط ربط تيليجرام منتهية', internalKeys, `telegram_pending_chat_link/${l.id}`);
      }
    }
    for (const l of await read('telegram_order_links/')) {
      if (num(l.createdAt) > 0 && num(l.createdAt) < now - 30 * DAY) {
        add('tg_links', 'روابط ربط تيليجرام منتهية', internalKeys, `telegram_order_links/${l.id}`);
      }
    }
    // No code writes or reads these two any more.
    for (const prefix of ['telegram_otp_sessions/', 'telegram_pending_start/']) {
      for (const l of await read(prefix)) {
        add('tg_legacy', 'بقايا تيليجرام قديمة غير مستخدمة', internalKeys, `${prefix}${l.id}`);
      }
    }

    // 3. Restaurant data whose restaurant record is gone completely.
    const rests = await read('restaurants/');
    if (rests.length === 0) {
      throw new Error('لم يتم العثور على أي مطعم في قاعدة البيانات، فتوقف التنظيف حتى لا يُحذف شيء بالخطأ.');
    }
    const liveRids = new Set<string>(['demo']);
    for (const r of rests) {
      const id = String(r.id || '').trim();
      if (id && !id.includes('/')) liveRids.add(id);
    }
    for (const { prefix, label } of ORPHAN_PREFIXES) {
      for (const rec of await read(prefix)) {
        const rid = String(rec.rid || '').trim();
        if (!rid || liveRids.has(rid)) continue;
        add(`orphan_${prefix.slice(0, -1)}`, label, coreKeys, `${prefix}${rec.id}`);
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر فحص قاعدة البيانات',
      groups: [],
      total: 0,
    };
  }

  const list = Array.from(groups.values()).sort((a, b) => b.count - a.count);
  const total = internalKeys.length + coreKeys.length;
  if (!run) return { ok: true, groups: list, total };

  let removed = 0;
  let failed = 0;
  for (const { key } of internalKeys) {
    try {
      await deleteInternalStoreItem(key);
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  for (const { key } of coreKeys) {
    const res = await deleteRecordPhysicallyFromStore(key).catch(() => ({ ok: false }));
    if (res.ok) removed += 1;
    else failed += 1;
  }
  return { ok: true, groups: list, total, removed, failed };
}
