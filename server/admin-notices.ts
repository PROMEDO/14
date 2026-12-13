/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Telegram notices for the platform admin: a new restaurant signed up, or a
// subscription ended. The config holds a phone/chat id, so it lives in the
// internal store (not in the public settings/site record).

import { getInternalStoreItem, setInternalStoreItem } from './db/store.ts';
import { sendTelegramTestMessage } from './telegram-otp.ts';

const CFG_KEY = 'admin_notices_cfg/main';
const SENT_PREFIX = 'admin_notices_sent/';

export interface AdminNoticesConfig {
  enabled: boolean;
  target: string;
  onSignup: boolean;
  onExpired: boolean;
}

const DEFAULT_CFG: AdminNoticesConfig = { enabled: false, target: '', onSignup: true, onExpired: true };

export function normalizeAdminNoticesConfig(raw: unknown): AdminNoticesConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    enabled: r.enabled === true,
    target: String(r.target || '').trim().slice(0, 40),
    onSignup: r.onSignup !== false,
    onExpired: r.onExpired !== false,
  };
}

export async function getAdminNoticesConfig(): Promise<AdminNoticesConfig> {
  const raw = await getInternalStoreItem<AdminNoticesConfig>(CFG_KEY, { force: true }).catch(() => null);
  return raw ? normalizeAdminNoticesConfig(raw) : { ...DEFAULT_CFG };
}

export async function saveAdminNoticesConfig(raw: unknown): Promise<AdminNoticesConfig> {
  const cfg = normalizeAdminNoticesConfig(raw);
  await setInternalStoreItem(CFG_KEY, cfg);
  return cfg;
}

export async function sendAdminNotice(text: string, target?: string): Promise<{ ok: boolean; message: string }> {
  const cfg = await getAdminNoticesConfig();
  const to = String(target || cfg.target || '').trim();
  if (!to) return { ok: false, message: 'اكتب رقم أو Chat ID الإدارة أولاً.' };
  const r = await sendTelegramTestMessage(to, text);
  return { ok: r.ok, message: r.message };
}

export function notifyAdminNewSignup(rest: Record<string, unknown>, via: string): void {
  void (async () => {
    try {
      const cfg = await getAdminNoticesConfig();
      if (!cfg.enabled || !cfg.onSignup || !cfg.target) return;
      const name = String(rest.n || '').trim() || 'بدون اسم';
      const owner = String(rest.ow || '').trim();
      const plan = String(rest.p || '').trim();
      const exp = String(rest.e || '').slice(0, 10);
      await sendAdminNotice(
        [
          '🆕 تسجيل جديد في منيو بلس',
          `المطعم: ${name}`,
          owner ? `صاحب الحساب: ${owner}` : '',
          plan ? `الباقة: ${plan}${exp ? ` (لغاية ${exp})` : ''}` : '',
          `طريقة التسجيل: ${via}`,
        ]
          .filter(Boolean)
          .join('\n')
      );
    } catch (err) {
      console.warn('[AdminNotices] signup notice failed:', err instanceof Error ? err.message : err);
    }
  })();
}

/** Once per restaurant per expiry date: tell the admin a subscription has ended. */
export async function runAdminExpiredNoticeCheck(restaurants: Array<Record<string, unknown>>): Promise<number> {
  const cfg = await getAdminNoticesConfig();
  if (!cfg.enabled || !cfg.onExpired || !cfg.target) return 0;
  const today = new Date().toISOString().slice(0, 10);
  const ended = restaurants.filter((r) => {
    const exp = String(r?.e || '').slice(0, 10);
    return (
      /^\d{4}-\d{2}-\d{2}$/.test(exp) &&
      exp < today &&
      r.a !== 0 &&
      !r.deleted &&
      !r.isBranch &&
      !r.parentRid &&
      !r.isDemoMenu &&
      r.id !== 'demo'
    );
  });
  let sent = 0;
  for (const r of ended) {
    const rid = String(r.id || '');
    if (!rid) continue;
    const exp = String(r.e).slice(0, 10);
    const key = `${SENT_PREFIX}${rid}`;
    const last = await getInternalStoreItem<{ exp?: string }>(key).catch(() => null);
    if (last?.exp === exp) continue;
    // Only report recent endings, so turning this on does not flood old ones.
    const daysAgo = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${exp}T00:00:00Z`)) / 86_400_000);
    if (daysAgo <= 3) {
      const res = await sendAdminNotice(
        [`⌛ انتهى اشتراك: ${String(r.n || rid).trim()}`, `تاريخ الانتهاء: ${exp}`, String(r.p || '') ? `الباقة: ${r.p}` : '']
          .filter(Boolean)
          .join('\n')
      );
      if (!res.ok) continue;
      sent += 1;
    }
    await setInternalStoreItem(key, { exp, at: Date.now() }).catch(() => {});
  }
  return sent;
}
