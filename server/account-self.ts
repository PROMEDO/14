/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * «حسابي» — every signed-in person (platform owner, admin staff, restaurant owner) edits
 * their own account here: name, phone, photo, password (or creates one after a Google
 * sign-up), and the Google account linked to it.
 *
 * Only the record behind the current session is ever read or written.
 */

import { Router, type Request, type Response } from 'express';
import {
  formatStoreError,
  readPrefixFromStore,
  recordChangeLog,
  upsertRecordInStore,
} from './db/store.ts';
import { checkMysqlWriteReady, getLastMysqlError } from './db/mysql.ts';
import {
  hashPasswordScrypt,
  updateServerAuthSession,
  verifyStoredCredentialWithStatus,
  type ServerAuthSession,
} from './auth.ts';
import { verifyGoogleIdToken } from './google-auth.ts';
import { getPlatformOwnerGoogleEmail } from './owner-bootstrap.ts';
import { normalizePhoneKeys } from './telegram-otp.ts';

type AnyRecord = Record<string, any>;

const OWNER_ACCOUNT_ID = 'acc_admin_owner';
const MIN_PASSWORD_LENGTH = 8;
/** How long after a Google sign-in the password can be reset without the old one. */
const GOOGLE_RESET_WINDOW_MS = 30 * 60_000;
const MAX_NAME_LENGTH = 120;

/** Wrong current-password attempts per session: 8 per 15 minutes. */
const PASSWORD_FAIL_LIMIT = 8;
const PASSWORD_FAIL_WINDOW_MS = 15 * 60 * 1000;
const passwordFailures = new Map<string, number[]>();

function recentFailures(sid: string): number[] {
  const now = Date.now();
  const list = (passwordFailures.get(sid) || []).filter((t) => now - t < PASSWORD_FAIL_WINDOW_MS);
  passwordFailures.set(sid, list);
  return list;
}

interface SelfTarget {
  kind: 'owner' | 'partner' | 'staff';
  key: string;
  id: string;
  record: AnyRecord;
  all: AnyRecord[];
}

async function loadSelf(ses: ServerAuthSession): Promise<SelfTarget | null> {
  if (ses.role === 'staff' && ses.staffId) {
    const res = await readPrefixFromStore<AnyRecord>('staff/', { force: true });
    const record = res.items.find((s) => s.id === ses.staffId);
    if (!record) return null;
    return { kind: 'staff', key: `staff/${ses.staffId}`, id: ses.staffId, record, all: res.items };
  }
  const accountId = String(ses.accountId || '').trim();
  if (!accountId) return null;
  const res = await readPrefixFromStore<AnyRecord>('accounts/', { force: true });
  const record = res.items.find((a) => a.id === accountId);
  if (!record) return null;
  return {
    kind: ses.role === 'owner' ? 'owner' : 'partner',
    key: `accounts/${accountId}`,
    id: accountId,
    record,
    all: res.items,
  };
}

function storedPasswordHash(t: SelfTarget): string {
  return String(
    t.kind === 'staff' ? t.record.passwordHash || t.record.pw || '' : t.record.pw || t.record.passwordHash || ''
  );
}

/** Google sign-ups get a random unusable hash; they have no password until they create one. */
function hasUsablePassword(t: SelfTarget): boolean {
  if (!storedPasswordHash(t)) return false;
  if (t.kind === 'staff') return true;
  if (t.record.passwordSet === true) return true;
  return t.record.authProvider !== 'google';
}

function recordPhone(t: SelfTarget): string {
  return String(t.record.phone || t.record.ph || '').trim();
}

function linkedGoogleEmail(t: SelfTarget): string {
  if (t.kind === 'staff') return '';
  return String(t.record.googleEmail || '').trim().toLowerCase();
}

function displayEmail(t: SelfTarget): string {
  const google = linkedGoogleEmail(t);
  if (google) return google;
  const candidates = [t.record.email, t.record.em, t.record.e];
  const found = candidates.find((x) => typeof x === 'string' && x.includes('@'));
  return found ? String(found).trim().toLowerCase() : '';
}

/** The owner's Google email is fixed by PLATFORM_OWNER_GOOGLE_EMAIL when that is set. */
function ownerGoogleLocked(t: SelfTarget): boolean {
  return t.id === OWNER_ACCOUNT_ID && Boolean(getPlatformOwnerGoogleEmail());
}

/** Google sign-in only opens partner accounts and the platform owner. */
function canUseGoogle(t: SelfTarget): boolean {
  if (t.kind === 'partner') return true;
  return t.id === OWNER_ACCOUNT_ID;
}

function cleanAvatar(raw: unknown): string | null {
  const val = String(raw ?? '').trim();
  if (!val) return '';
  if (val.length > 500) return null;
  if (/^\/uploads\/media\/[A-Za-z0-9_.-]+$/.test(val)) return val;
  if (/^\/api\/media\/file\/[A-Za-z0-9_.-]+$/.test(val)) return val;
  if (/^https:\/\/lh\d\.googleusercontent\.com\/[^\s"'<>]+$/.test(val)) return val;
  return null;
}

function cleanPhone(raw: unknown): string {
  const val = String(raw ?? '').trim();
  if (!val) return '';
  const digits = val.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return '';
  return val.startsWith('+') ? `+${digits}` : digits.startsWith('00') ? `+${digits.slice(2)}` : val.replace(/[^\d+]/g, '');
}

function phonesOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  const keysA = new Set(normalizePhoneKeys(a));
  return normalizePhoneKeys(b).some((k) => keysA.has(k));
}

function publicProfile(t: SelfTarget) {
  const record = t.record;
  const createdRaw = record.createdAt || record.created || record.at || '';
  return {
    kind: t.kind,
    name: String(record.name || record.n || '').trim(),
    phone: recordPhone(t),
    email: displayEmail(t),
    googleEmail: linkedGoogleEmail(t),
    googleLinked: Boolean(linkedGoogleEmail(t)),
    googleAllowed: canUseGoogle(t),
    googleLocked: ownerGoogleLocked(t),
    hasPassword: hasUsablePassword(t),
    avatar: String(record.avatar || '').trim(),
    roleTitle: String(record.roleTitle || '').trim(),
    createdAt: typeof createdRaw === 'number' ? new Date(createdRaw).toISOString().slice(0, 10) : String(createdRaw).slice(0, 10),
  };
}

async function saveSelf(t: SelfTarget, next: AnyRecord): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const dbGuard = await checkMysqlWriteReady();
  if (!dbGuard.ok) return { ok: false, status: dbGuard.status, error: dbGuard.error };
  const saved = await upsertRecordInStore(t.key, { ...next, updatedAt: new Date().toISOString() });
  if (!saved.ok || (dbGuard.configured && !saved.persisted)) {
    return {
      ok: false,
      status: 502,
      error: saved.error || getLastMysqlError() || 'تعذر حفظ التعديلات في قاعدة البيانات.',
    };
  }
  t.record = { ...next };
  return { ok: true };
}

async function refreshSession(req: Request, t: SelfTarget): Promise<void> {
  const ses = req.authSession;
  if (!ses) return;
  const profile = publicProfile(t);
  const updated: ServerAuthSession = {
    ...ses,
    name: profile.name || ses.name,
    phone: profile.phone,
    email: profile.email || profile.phone || ses.email,
  };
  req.authSession = updated;
  await updateServerAuthSession(ses.sid, updated).catch(() => {});
}

function actorOf(req: Request): string {
  const ses = req.authSession;
  return String(ses?.phone || ses?.email || ses?.accountId || ses?.staffId || '').slice(0, 64);
}

function requireSession(req: Request, res: Response): ServerAuthSession | null {
  res.setHeader('Cache-Control', 'no-store');
  const ses = req.authSession;
  if (!ses) {
    res.status(401).json({ ok: false, error: 'يرجى تسجيل الدخول للمتابعة.' });
    return null;
  }
  return ses;
}

export function createAccountSelfRouter(): Router {
  const router = Router();

  router.get('/api/account/me', async (req, res) => {
    const ses = requireSession(req, res);
    if (!ses) return;
    try {
      const t = await loadSelf(ses);
      if (!t) return res.status(404).json({ ok: false, error: 'لم يتم العثور على حسابك.' });
      const resetWithoutCurrent =
        hasUsablePassword(t) &&
        ses.signedInWith === 'google' &&
        Date.now() - Number(ses.createdAt || 0) < GOOGLE_RESET_WINDOW_MS;
      return res.json({ ok: true, profile: { ...publicProfile(t), resetWithoutCurrent } });
    } catch (err) {
      console.error('[GET /api/account/me]', formatStoreError(err));
      return res.status(500).json({ ok: false, error: 'تعذر جلب بيانات حسابك.' });
    }
  });

  // Name, phone and photo.
  router.put('/api/account/me', async (req, res) => {
    const ses = requireSession(req, res);
    if (!ses) return;
    try {
      const t = await loadSelf(ses);
      if (!t) return res.status(404).json({ ok: false, error: 'لم يتم العثور على حسابك.' });
      const body = (req.body || {}) as AnyRecord;
      const next: AnyRecord = { ...t.record };

      if (body.name !== undefined) {
        const name = String(body.name || '').trim().slice(0, MAX_NAME_LENGTH);
        if (!name) return res.status(400).json({ ok: false, error: 'الاسم مطلوب.' });
        if (t.kind === 'staff') next.name = name;
        else next.n = name;
      }

      if (body.phone !== undefined) {
        const rawPhone = String(body.phone || '').trim();
        const phone = rawPhone ? cleanPhone(rawPhone) : '';
        if (rawPhone && !phone) {
          return res.status(400).json({ ok: false, error: 'رقم الهاتف غير صحيح.' });
        }
        if (!phone && hasUsablePassword(t) && !linkedGoogleEmail(t)) {
          return res.status(400).json({
            ok: false,
            error: 'لا يمكن حذف رقم الهاتف: هو طريقتك الوحيدة لتسجيل الدخول.',
          });
        }
        if (phone && !phonesOverlap(phone, recordPhone(t))) {
          const taken = t.all.some((other) => {
            if (other.id === t.id) return false;
            return [other.phone, other.ph].some((p) => phonesOverlap(phone, String(p || '')));
          });
          if (taken) {
            return res.status(409).json({ ok: false, error: 'رقم الهاتف هذا مسجّل بحساب آخر.' });
          }
        }
        next.phone = phone;
        if (t.kind !== 'staff') next.ph = phone;
      }

      if (body.avatar !== undefined) {
        const avatar = cleanAvatar(body.avatar);
        if (avatar === null) return res.status(400).json({ ok: false, error: 'رابط الصورة غير مقبول.' });
        next.avatar = avatar;
      }

      const saved = await saveSelf(t, next);
      if (!saved.ok) return res.status(saved.status).json({ ok: false, error: saved.error });
      await refreshSession(req, t);
      await recordChangeLog({
        action: 'تعديل بيانات الحساب الشخصي',
        entityType: t.kind === 'staff' ? 'staff' : 'accounts',
        entityId: t.id,
        actor: actorOf(req),
        details: 'الاسم / الهاتف / الصورة',
        ip: req.ip || undefined,
        type: 'auth',
      }).catch(() => {});
      return res.json({ ok: true, profile: publicProfile(t) });
    } catch (err) {
      console.error('[PUT /api/account/me]', formatStoreError(err));
      return res.status(500).json({ ok: false, error: 'تعذر حفظ بيانات حسابك.' });
    }
  });

  // Change the password, or create the first one (Google sign-ups).
  router.post('/api/account/password', async (req, res) => {
    const ses = requireSession(req, res);
    if (!ses) return;
    try {
      const t = await loadSelf(ses);
      if (!t) return res.status(404).json({ ok: false, error: 'لم يتم العثور على حسابك.' });
      const body = (req.body || {}) as AnyRecord;
      const newPassword = String(body.newPassword || '').trim();
      const currentPassword = String(body.currentPassword || '').trim();

      if (newPassword.length < MIN_PASSWORD_LENGTH) {
        return res
          .status(400)
          .json({ ok: false, error: `كلمة المرور يجب أن تكون ${MIN_PASSWORD_LENGTH} خانات على الأقل.` });
      }
      if (newPassword.length > 128) {
        return res.status(400).json({ ok: false, error: 'كلمة المرور طويلة جداً.' });
      }

      const creating = !hasUsablePassword(t);
      // «نسيت كلمة المرور»: a fresh Google sign-in already proves who this is, so no current password is needed.
      const recentGoogleSignIn =
        ses.signedInWith === 'google' && Date.now() - Number(ses.createdAt || 0) < GOOGLE_RESET_WINDOW_MS;
      // «نسيت كلمة المرور» from the popup: the person confirms their linked Google email right there.
      let googleConfirmed = false;
      const googleCredential = String(body.googleCredential || '').trim();
      if (!creating && !recentGoogleSignIn && googleCredential) {
        if (recentFailures(ses.sid).length >= PASSWORD_FAIL_LIMIT) {
          return res.status(429).json({ ok: false, error: 'محاولات كثيرة. حاول بعد ربع ساعة.' });
        }
        if (!canUseGoogle(t)) {
          return res.status(403).json({
            ok: false,
            error: 'حسابات فريق الإدارة ما تستخدم Google. اطلب من مالك المنصة يغيّر كلمة مرورك.',
          });
        }
        const verified = await verifyGoogleIdToken(googleCredential);
        if (!verified.ok) return res.status(401).json({ ok: false, error: verified.error });
        const gEmail = verified.profile.email.trim().toLowerCase();
        const gSub = String(verified.profile.sub || '');
        const linked = linkedGoogleEmail(t);
        const matches =
          (Boolean(gSub) && String(t.record.googleSub || '') === gSub) ||
          (Boolean(linked) && gEmail === linked) ||
          (ownerGoogleLocked(t) && gEmail === getPlatformOwnerGoogleEmail());
        if (!matches) {
          recentFailures(ses.sid).push(Date.now());
          return res.status(403).json({
            ok: false,
            error: linked
              ? 'هذا مو حساب Google المربوط بحسابك. اختر نفس البريد المربوط.'
              : 'ما عندك حساب Google مربوط. اربطه أولاً من قسم البريد الإلكتروني.',
          });
        }
        googleConfirmed = true;
      }
      if (!creating && !recentGoogleSignIn && !googleConfirmed) {
        if (recentFailures(ses.sid).length >= PASSWORD_FAIL_LIMIT) {
          return res
            .status(429)
            .json({ ok: false, error: 'محاولات كثيرة بكلمة مرور خاطئة. حاول بعد ربع ساعة.' });
        }
        const check = verifyStoredCredentialWithStatus(
          storedPasswordHash(t),
          [recordPhone(t), t.record.email, t.record.em, t.record.username, t.record.u, t.record.e],
          currentPassword,
          false
        );
        if (!currentPassword || !check.ok) {
          recentFailures(ses.sid).push(Date.now());
          return res.status(400).json({ ok: false, error: 'كلمة المرور الحالية غير صحيحة.' });
        }
        passwordFailures.delete(ses.sid);
      }

      if (creating && !recordPhone(t) && !displayEmail(t)) {
        return res.status(400).json({
          ok: false,
          error: 'أضف رقم هاتفك أولاً حتى تقدر تدخل به مع كلمة المرور.',
        });
      }

      const hash = hashPasswordScrypt(newPassword);
      const next: AnyRecord = { ...t.record };
      if (t.kind === 'staff') {
        next.passwordHash = hash;
        delete next.pw;
      } else {
        next.pw = hash;
        next.passwordHash = hash;
        next.passwordSet = true;
      }

      const saved = await saveSelf(t, next);
      if (!saved.ok) return res.status(saved.status).json({ ok: false, error: saved.error });
      await recordChangeLog({
        action: creating
          ? 'إنشاء كلمة مرور للحساب'
          : recentGoogleSignIn || googleConfirmed
          ? 'إعادة تعيين كلمة المرور بالتحقق من Google'
          : 'تغيير كلمة مرور الحساب',
        entityType: t.kind === 'staff' ? 'staff' : 'accounts',
        entityId: t.id,
        actor: actorOf(req),
        details: creating ? 'أول كلمة مرور للحساب' : 'تغيير من صفحة حسابي',
        ip: req.ip || undefined,
        type: 'auth',
      }).catch(() => {});
      return res.json({ ok: true, created: creating, profile: publicProfile(t) });
    } catch (err) {
      console.error('[POST /api/account/password]', formatStoreError(err));
      return res.status(500).json({ ok: false, error: 'تعذر حفظ كلمة المرور.' });
    }
  });

  // Link (or replace) the Google account: the email always comes from Google itself.
  router.post('/api/account/google', async (req, res) => {
    const ses = requireSession(req, res);
    if (!ses) return;
    try {
      const t = await loadSelf(ses);
      if (!t) return res.status(404).json({ ok: false, error: 'لم يتم العثور على حسابك.' });
      if (!canUseGoogle(t)) {
        return res
          .status(403)
          .json({ ok: false, error: 'حسابات الإدارة تدخل برقم الهاتف وكلمة المرور فقط.' });
      }
      const verified = await verifyGoogleIdToken(String((req.body as AnyRecord)?.credential || ''));
      if (!verified.ok) return res.status(401).json({ ok: false, error: verified.error });
      const { email, sub, picture } = verified.profile;
      const cleanEmail = email.trim().toLowerCase();

      if (ownerGoogleLocked(t) && cleanEmail !== getPlatformOwnerGoogleEmail()) {
        return res.status(403).json({
          ok: false,
          error: 'بريد مالك المنصة محدد من إعدادات الخادم (PLATFORM_OWNER_GOOGLE_EMAIL)، ويتغيّر من هناك فقط.',
        });
      }

      const accounts =
        t.kind === 'staff' ? [] : t.all;
      const conflict = accounts.some((other) => {
        if (other.id === t.id) return false;
        if (sub && String(other.googleSub || '') === sub) return true;
        return [other.googleEmail, other.email, other.em, other.e, other.username, other.u]
          .filter((x): x is string => typeof x === 'string' && x.includes('@'))
          .some((x) => x.trim().toLowerCase() === cleanEmail);
      });
      if (conflict) {
        return res.status(409).json({ ok: false, error: 'حساب Google هذا مربوط بحساب ثاني في المنصة.' });
      }

      const previous = linkedGoogleEmail(t);
      const next: AnyRecord = { ...t.record, googleSub: sub, googleEmail: cleanEmail, email: cleanEmail, em: cleanEmail };
      if (previous && String(next.e || '').toLowerCase() === previous) next.e = cleanEmail;
      if (previous && String(next.username || '').toLowerCase() === previous) next.username = cleanEmail;
      if (previous && String(next.u || '').toLowerCase() === previous) next.u = cleanEmail;
      if (!String(next.avatar || '').trim() && picture && cleanAvatar(picture)) next.avatar = picture;

      const saved = await saveSelf(t, next);
      if (!saved.ok) return res.status(saved.status).json({ ok: false, error: saved.error });
      await refreshSession(req, t);
      await recordChangeLog({
        action: previous ? 'تغيير حساب Google المرتبط' : 'ربط حساب Google',
        entityType: 'accounts',
        entityId: t.id,
        actor: actorOf(req),
        details: 'من صفحة حسابي',
        ip: req.ip || undefined,
        type: 'auth',
      }).catch(() => {});
      return res.json({ ok: true, profile: publicProfile(t) });
    } catch (err) {
      console.error('[POST /api/account/google]', formatStoreError(err));
      return res.status(500).json({ ok: false, error: 'تعذر ربط حساب Google.' });
    }
  });

  router.delete('/api/account/google', async (req, res) => {
    const ses = requireSession(req, res);
    if (!ses) return;
    try {
      const t = await loadSelf(ses);
      if (!t) return res.status(404).json({ ok: false, error: 'لم يتم العثور على حسابك.' });
      const linked = linkedGoogleEmail(t);
      if (!linked) return res.json({ ok: true, profile: publicProfile(t) });
      if (ownerGoogleLocked(t)) {
        return res.status(403).json({
          ok: false,
          error: 'بريد مالك المنصة محدد من إعدادات الخادم ولا يُفصل من هنا.',
        });
      }
      if (!hasUsablePassword(t) || !recordPhone(t)) {
        return res.status(400).json({
          ok: false,
          error: 'أضف رقم هاتف وكلمة مرور أولاً، وإلا ما راح تقدر تدخل لحسابك.',
        });
      }
      const phone = recordPhone(t);
      const next: AnyRecord = { ...t.record };
      delete next.googleSub;
      delete next.googleEmail;
      for (const field of ['email', 'em', 'e']) {
        if (String(next[field] || '').toLowerCase() === linked) next[field] = '';
      }
      for (const field of ['username', 'u']) {
        if (String(next[field] || '').toLowerCase() === linked) next[field] = phone;
      }
      const saved = await saveSelf(t, next);
      if (!saved.ok) return res.status(saved.status).json({ ok: false, error: saved.error });
      await refreshSession(req, t);
      await recordChangeLog({
        action: 'فصل حساب Google',
        entityType: 'accounts',
        entityId: t.id,
        actor: actorOf(req),
        details: 'من صفحة حسابي',
        ip: req.ip || undefined,
        type: 'auth',
      }).catch(() => {});
      return res.json({ ok: true, profile: publicProfile(t) });
    } catch (err) {
      console.error('[DELETE /api/account/google]', formatStoreError(err));
      return res.status(500).json({ ok: false, error: 'تعذر فصل حساب Google.' });
    }
  });

  return router;
}
