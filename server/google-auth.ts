/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Google Sign-In (Google Identity Services) for partner accounts.
 *
 * The browser gets a signed ID token (JWT) from Google and posts it here. We verify it on
 * this server: the RS256 signature against Google's public keys (fetched from Google and
 * cached for as long as Google allows), then the audience, issuer, expiry, and that Google
 * verified the email. Each sign-in needs no call to Google, so there is no rate limit to hit.
 */

import { createPublicKey, createVerify, type KeyObject, type JsonWebKey } from 'node:crypto';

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

export type GoogleVerifyResult = { ok: true; profile: VerifiedGoogleProfile } | { ok: false; error: string };

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
/** Tolerated clock difference between this server and Google, in seconds. */
const CLOCK_SKEW_SEC = 60;

// The client resets the Google step when it sees "انتهت صلاحية", so keep that wording for expiry.
const ERR_INVALID = 'بيانات Google غير صالحة، حاول مرة أخرى.';
const ERR_EXPIRED = 'انتهت صلاحية تسجيل Google، حاول مرة أخرى.';
const ERR_WRONG_SITE = 'بيانات Google غير صالحة لهذا الموقع.';
const ERR_UNVERIFIED_EMAIL = 'يجب أن يكون بريد حساب Google مؤكداً.';
const ERR_UNAVAILABLE = 'تعذر التحقق من حساب Google حالياً، حاول بعد قليل.';

// ---------------------------------------------------------------------------
// Google public keys (JWKS), cached per Google's Cache-Control max-age
// ---------------------------------------------------------------------------

let cachedKeys: Map<string, KeyObject> = new Map();
let cachedUntil = 0;
let lastFetchAt = 0;
let inflight: Promise<Map<string, KeyObject>> | null = null;

function parseMaxAgeSec(cacheControl: string | null): number {
  const match = /max-age=(\d+)/i.exec(cacheControl || '');
  const sec = match ? Number(match[1]) : 0;
  // Between 5 minutes and 1 day; Google normally sends several hours.
  return Math.min(Math.max(sec || 3600, 300), 86400);
}

async function fetchGoogleKeys(): Promise<Map<string, KeyObject>> {
  const res = await fetch(GOOGLE_CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Google certs HTTP ${res.status}`);
  const body = (await res.json()) as { keys?: Array<JsonWebKey & { kid?: string }> };
  const keys = new Map<string, KeyObject>();
  for (const jwk of body.keys || []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    try {
      keys.set(jwk.kid, createPublicKey({ key: jwk, format: 'jwk' }));
    } catch {
      // skip a key Node cannot read
    }
  }
  if (keys.size === 0) throw new Error('Google certs had no usable keys');
  cachedKeys = keys;
  cachedUntil = Date.now() + parseMaxAgeSec(res.headers.get('cache-control')) * 1000;
  lastFetchAt = Date.now();
  return keys;
}

/** Returns Google's signing key for `kid`, refreshing the cache when it is stale or the key is new. */
async function getGoogleKey(kid: string): Promise<KeyObject | null> {
  const stale = Date.now() >= cachedUntil;
  // Google rotates keys; an unknown kid triggers a refresh, at most once a minute.
  const unknownKid = !cachedKeys.has(kid) && Date.now() - lastFetchAt > 60_000;
  if (stale || unknownKid) {
    if (!inflight) {
      inflight = fetchGoogleKeys().finally(() => {
        inflight = null;
      });
    }
    try {
      await inflight;
    } catch (err) {
      // Keep using the old keys if Google is briefly unreachable.
      if (cachedKeys.size === 0) throw err;
    }
  }
  return cachedKeys.get(kid) || null;
}

// ---------------------------------------------------------------------------
// Token checks
// ---------------------------------------------------------------------------

function decodeJsonPart(part: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Checks a Google ID token against the given key lookup. Pure apart from the lookup, so it
 * can be tested with locally made keys and tokens.
 */
export async function checkGoogleIdToken(
  credential: string,
  clientId: string,
  getKey: (kid: string) => Promise<KeyObject | null>,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<GoogleVerifyResult> {
  const token = String(credential || '').trim();
  const parts = token.split('.');
  if (!token || token.length > 4096 || parts.length !== 3) {
    return { ok: false, error: ERR_INVALID };
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  const header = decodeJsonPart(headerPart);
  const payload = decodeJsonPart(payloadPart);
  if (!header || !payload || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, error: ERR_INVALID };
  }

  let key: KeyObject | null;
  try {
    key = await getKey(header.kid);
  } catch {
    return { ok: false, error: ERR_UNAVAILABLE };
  }
  if (!key) return { ok: false, error: ERR_INVALID };

  let signatureOk = false;
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${headerPart}.${payloadPart}`);
    verifier.end();
    signatureOk = verifier.verify(key, Buffer.from(signaturePart, 'base64url'));
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) return { ok: false, error: ERR_INVALID };

  // From here the payload is known to come from Google.
  const aud = payload.aud;
  const audOk = Array.isArray(aud) ? aud.includes(clientId) : aud === clientId;
  if (!audOk || !GOOGLE_ISSUERS.has(String(payload.iss || ''))) {
    return { ok: false, error: ERR_WRONG_SITE };
  }
  const exp = Number(payload.exp || 0);
  const iat = Number(payload.iat || 0);
  if (!exp || exp + CLOCK_SKEW_SEC < nowSec) {
    return { ok: false, error: ERR_EXPIRED };
  }
  if (iat && iat - CLOCK_SKEW_SEC > nowSec) {
    return { ok: false, error: ERR_INVALID };
  }

  const email = String(payload.email || '').trim().toLowerCase();
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  const sub = String(payload.sub || '').trim();
  if (!sub || !email || !emailVerified) {
    return { ok: false, error: ERR_UNVERIFIED_EMAIL };
  }

  return {
    ok: true,
    profile: {
      sub,
      email,
      name: String(payload.name || payload.given_name || '').trim().slice(0, 120),
      picture: String(payload.picture || '').trim().slice(0, 500),
    },
  };
}

export async function verifyGoogleIdToken(credential: string): Promise<GoogleVerifyResult> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    return { ok: false, error: 'تسجيل الدخول بـ Google غير مفعّل حالياً.' };
  }
  return checkGoogleIdToken(credential, clientId, getGoogleKey);
}
