/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** «حسابي»: the signed-in person's own account (server/account-self.ts). */

export interface SelfProfile {
  kind: 'owner' | 'partner' | 'staff';
  name: string;
  phone: string;
  email: string;
  googleEmail: string;
  googleLinked: boolean;
  googleAllowed: boolean;
  googleLocked: boolean;
  /** Just signed in with Google («نسيت كلمة المرور»): a new password needs no current one. */
  resetWithoutCurrent?: boolean;
  hasPassword: boolean;
  avatar: string;
  roleTitle: string;
  createdAt: string;
}

type ApiResult = { ok: true; profile: SelfProfile; created?: boolean } | { ok: false; error: string };

const PROFILE_EVENT = 'mp:self-profile';

async function call(method: string, url: string, body?: unknown): Promise<ApiResult> {
  try {
    const res = await fetch(url, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; profile?: SelfProfile; created?: boolean };
    if (!res.ok || !data.ok || !data.profile) {
      return { ok: false, error: data.error || 'تعذر الاتصال بالخادم، حاول مرة ثانية.' };
    }
    window.dispatchEvent(new CustomEvent<SelfProfile>(PROFILE_EVENT, { detail: data.profile }));
    return { ok: true, profile: data.profile, created: data.created };
  } catch {
    return { ok: false, error: 'تعذر الاتصال بالخادم، حاول مرة ثانية.' };
  }
}

export const fetchSelfProfile = () => call('GET', '/api/account/me');
export const updateSelfProfile = (patch: { name?: string; phone?: string; avatar?: string }) =>
  call('PUT', '/api/account/me', patch);
export const saveSelfPassword = (newPassword: string, currentPassword?: string, googleCredential?: string) =>
  call('POST', '/api/account/password', {
    newPassword,
    currentPassword: currentPassword || '',
    ...(googleCredential ? { googleCredential } : {}),
  });
export const linkSelfGoogle = (credential: string) => call('POST', '/api/account/google', { credential });
export const unlinkSelfGoogle = () => call('DELETE', '/api/account/google');

/** Keeps every view of the profile (sidebar row, account page) in step after a change. */
export function onSelfProfileChange(listener: (p: SelfProfile) => void): () => void {
  const handler = (e: Event) => listener((e as CustomEvent<SelfProfile>).detail);
  window.addEventListener(PROFILE_EVENT, handler);
  return () => window.removeEventListener(PROFILE_EVENT, handler);
}

/** Uploads an image with the existing media endpoint and returns its URL. */
export async function uploadAvatarImage(file: File): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
    return { ok: false, error: 'الصورة لازم تكون JPG أو PNG أو WebP.' };
  }
  if (file.size > 4 * 1024 * 1024) {
    return { ok: false, error: 'حجم الصورة لازم يكون أقل من 4 ميغابايت.' };
  }
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  }).catch(() => '');
  if (!dataBase64) return { ok: false, error: 'تعذر قراءة الصورة.' };
  try {
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: file.name, dataBase64 }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string };
    if (!res.ok || !data.ok || !data.url) return { ok: false, error: data.error || 'تعذر رفع الصورة.' };
    return { ok: true, url: data.url };
  } catch {
    return { ok: false, error: 'تعذر رفع الصورة.' };
  }
}

export function initialsOf(name: string, fallback = 'م'): string {
  const clean = String(name || '').trim();
  if (!clean) return fallback;
  return Array.from(clean)[0] || fallback;
}
