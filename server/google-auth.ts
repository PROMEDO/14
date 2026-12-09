/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Google Sign-In (Google Identity Services) for partner accounts.
 *
 * The browser gets a signed ID token (JWT) from Google and posts it here. We check it
 * with Google's tokeninfo endpoint, which validates the signature and expiry, then
 * check the audience, issuer and that Google verified the email.
 */

/** OAuth Web Client ID (public, not a secret). GOOGLE_CLIENT_ID in the environment overrides it. */
export const DEFAULT_GOOGLE_CLIENT_ID =
  '1026630643453-4htdjgvnlosgjvo1h7cob84a1apl0gg7.apps.googleusercontent.com';

export function getGoogleClientId(): string {
  return String(process.env.GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID || '').trim();
}

export interface VerifiedGoogleProfile {
  sub: string;
  email: string;
  name: string;
  picture: string;
}

const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export async function verifyGoogleIdToken(
  credential: string
): Promise<{ ok: true; profile: VerifiedGoogleProfile } | { ok: false; error: string }> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    return { ok: false, error: 'تسجيل الدخول بـ Google غير مفعّل حالياً.' };
  }
  const token = String(credential || '').trim();
  if (!token || token.length > 4096 || token.split('.').length !== 3) {
    return { ok: false, error: 'بيانات Google غير صالحة، حاول مرة أخرى.' };
  }

  let data: Record<string, unknown>;
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { ok: false, error: 'انتهت صلاحية تسجيل Google، حاول مرة أخرى.' };
    }
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'تعذر التحقق من حساب Google حالياً، حاول بعد قليل.' };
  }

  const aud = String(data.aud || '');
  const iss = String(data.iss || '');
  const exp = Number(data.exp || 0);
  const email = String(data.email || '').trim().toLowerCase();
  const emailVerified = data.email_verified === true || data.email_verified === 'true';
  const sub = String(data.sub || '').trim();

  if (aud !== clientId || !GOOGLE_ISSUERS.has(iss)) {
    return { ok: false, error: 'بيانات Google غير صالحة لهذا الموقع.' };
  }
  if (!exp || exp * 1000 < Date.now()) {
    return { ok: false, error: 'انتهت صلاحية تسجيل Google، حاول مرة أخرى.' };
  }
  if (!sub || !email || !emailVerified) {
    return { ok: false, error: 'يجب أن يكون بريد حساب Google مؤكداً.' };
  }

  return {
    ok: true,
    profile: {
      sub,
      email,
      name: String(data.name || data.given_name || '').trim().slice(0, 120),
      picture: String(data.picture || '').trim().slice(0, 500),
    },
  };
}
