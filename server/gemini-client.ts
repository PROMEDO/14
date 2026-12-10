/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { GoogleGenAI } from '@google/genai';

/** GEMINI_API_KEYS1 … GEMINI_API_KEYS20 — every filled slot joins the rotation pool. */
export const GEMINI_API_KEY_SLOT_COUNT = 20;
export const GEMINI_API_KEY_SLOTS: readonly string[] = Array.from(
  { length: GEMINI_API_KEY_SLOT_COUNT },
  (_, i) => `GEMINI_API_KEYS${i + 1}`
);

export type GeminiApiKeySlot = string;

export interface ResolvedGeminiKey {
  slot: GeminiApiKeySlot | 'GEMINI_API_KEY';
  apiKey: string;
}

export class GeminiMissingKeyError extends Error {
  constructor(
    message = 'Missing Gemini API key configuration. Set at least one key in GEMINI_API_KEYS1 … GEMINI_API_KEYS20.'
  ) {
    super(message);
    this.name = 'GeminiMissingKeyError';
  }
}

const PLACEHOLDER_KEY_VALUES = new Set(['MY_GEMINI_API_KEY', ...GEMINI_API_KEY_SLOTS.map((s) => `MY_${s}`)]);

const RATE_LIMIT_COOLDOWN_MS = 60_000;
const INVALID_KEY_COOLDOWN_MS = 5 * 60_000;

const keyCooldownUntil = new Map<string, number>();
let rotationCursor = 0;

function parseKeySlotValues(raw: unknown): string[] {
  if (!raw) return [];
  return String(raw)
    .split(/[\s,;]+/)
    .map((part) => part.trim().replace(/^["']|["']$/g, ''))
    .filter((clean) => clean.length > 0 && !PLACEHOLDER_KEY_VALUES.has(clean));
}

export function resolveGeminiApiKeyPool(): ResolvedGeminiKey[] {
  const pool: ResolvedGeminiKey[] = [];
  const seen = new Set<string>();

  for (const slot of GEMINI_API_KEY_SLOTS) {
    for (const apiKey of parseKeySlotValues(process.env[slot])) {
      if (seen.has(apiKey)) continue;
      seen.add(apiKey);
      pool.push({ slot, apiKey });
    }
  }

  // Safe silent fallback if runtime injects standard GEMINI_API_KEY when slots 1-3 are unset
  for (const apiKey of parseKeySlotValues(process.env.GEMINI_API_KEY)) {
    if (seen.has(apiKey)) continue;
    seen.add(apiKey);
    pool.push({ slot: 'GEMINI_API_KEY', apiKey });
  }

  return pool;
}

export interface GeminiSlotReport {
  /** 1 … 20 */
  number: number;
  /** ok: a distinct key; empty: the variable is missing or blank; duplicate: same key as an earlier slot. */
  state: 'ok' | 'empty' | 'duplicate';
  duplicateOf?: number;
}

/**
 * Per-slot view of GEMINI_API_KEYS1…20 for the owner (never exposes key values): which slots are
 * filled, which are blank, and which repeat a key already set in an earlier slot (counted once).
 */
export function getGeminiSlotReport(): { slots: GeminiSlotReport[]; filled: number; distinct: number; plainKeyExtra: boolean } {
  const firstSlotOfKey = new Map<string, number>();
  const slots: GeminiSlotReport[] = [];
  GEMINI_API_KEY_SLOTS.forEach((slot, i) => {
    const number = i + 1;
    const values = parseKeySlotValues(process.env[slot]);
    if (values.length === 0) {
      slots.push({ number, state: 'empty' });
      return;
    }
    const dupOf = values.map((v) => firstSlotOfKey.get(v)).find((n) => n !== undefined);
    const fresh = values.filter((v) => !firstSlotOfKey.has(v));
    for (const v of fresh) firstSlotOfKey.set(v, number);
    slots.push(fresh.length === 0 && dupOf !== undefined ? { number, state: 'duplicate', duplicateOf: dupOf } : { number, state: 'ok' });
  });
  const lastUsed = Math.max(0, ...slots.filter((s) => s.state !== 'empty').map((s) => s.number));
  // GEMINI_API_KEY (no number) also joins the pool when it holds a key not already in a slot.
  const plainKeyExtra = parseKeySlotValues(process.env.GEMINI_API_KEY).some((v) => !firstSlotOfKey.has(v));
  return {
    slots: slots.slice(0, lastUsed),
    filled: slots.filter((s) => s.state !== 'empty').length,
    distinct: firstSlotOfKey.size,
    plainKeyExtra,
  };
}

export function getGeminiKeyPoolStatus(): {
  configured: boolean;
  totalKeys: number;
  slots: Record<GeminiApiKeySlot, boolean>;
} {
  const slots: Record<GeminiApiKeySlot, boolean> = {};
  for (const slot of GEMINI_API_KEY_SLOTS) slots[slot] = parseKeySlotValues(process.env[slot]).length > 0;
  const totalKeys = resolveGeminiApiKeyPool().length;
  return {
    configured: totalKeys > 0,
    totalKeys,
    slots,
  };
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getCooldownMsForError(err: unknown): number {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (
    msg.includes('resource_exhausted') ||
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  ) {
    return RATE_LIMIT_COOLDOWN_MS;
  }
  if (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('403')
  ) {
    return INVALID_KEY_COOLDOWN_MS;
  }
  return 0;
}

function orderKeysForAttempt(pool: ResolvedGeminiKey[]): ResolvedGeminiKey[] {
  if (pool.length <= 1) return pool;
  const start = rotationCursor % pool.length;
  rotationCursor = (rotationCursor + 1) % pool.length;

  const rotated = [...pool.slice(start), ...pool.slice(0, start)];
  const now = Date.now();
  const ready: ResolvedGeminiKey[] = [];
  const cooling: ResolvedGeminiKey[] = [];

  for (const entry of rotated) {
    const until = keyCooldownUntil.get(entry.apiKey) || 0;
    if (until > now) {
      cooling.push(entry);
    } else {
      ready.push(entry);
    }
  }

  return [...ready, ...cooling];
}

// ---------------------------------------------------------------------------
// Sequential mode («برمجة الموقع»): stay on one key until it runs out, then move to the next.
// ---------------------------------------------------------------------------

const DAILY_QUOTA_COOLDOWN_MS = 3 * 60 * 60_000;
let sequentialKey = '';

/** GEMINI_API_KEYS7 → 7 (GEMINI_API_KEY → 0). */
export function geminiSlotNumber(slot: string): number {
  const m = /(\d+)$/.exec(slot);
  return m ? Number(m[1]) : 0;
}

export interface GeminiKeySwitch {
  fromNumber: number;
  toNumber: number;
  total: number;
  /** Why the previous key was left (Arabic, for the owner). */
  reason: string;
}

function failureKind(err: unknown): 'quota' | 'invalid' | 'temporary' | 'fatal' {
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  if (/resource_exhausted|429|quota|rate limit|too many requests/.test(msg)) return 'quota';
  if (/api_key_invalid|api key not valid|permission_denied|403|401|unauthenticated|api key expired/.test(msg)) return 'invalid';
  if (/\b5\d\d\b|unavailable|overloaded|internal error|fetch failed|econn|etimedout|timeout|deadline|socket|network/.test(msg)) return 'temporary';
  return 'fatal';
}

const FAILURE_REASON: Record<string, string> = {
  quota: 'انتهى رصيده',
  invalid: 'المفتاح مرفوض أو غير صالح',
  temporary: 'خطأ مؤقت من Google',
};

export function getSequentialKeyState(): { activeNumber: number; total: number; cooling: number[] } {
  const pool = resolveGeminiApiKeyPool();
  const now = Date.now();
  const active = pool.find((e) => e.apiKey === sequentialKey) || pool[0];
  return {
    activeNumber: active ? geminiSlotNumber(active.slot) : 0,
    total: pool.length,
    cooling: pool.filter((e) => (keyCooldownUntil.get(e.apiKey) || 0) > now).map((e) => geminiSlotNumber(e.slot)),
  };
}

/** Runs `runner` with the current key; on quota/invalid/temporary errors moves on to the next key and reports the switch. */
export async function executeWithGeminiSequential<T>(
  runner: (client: GoogleGenAI, meta: { slot: string; number: number; total: number }) => Promise<T>,
  options?: {
    shouldAbortOnError?: (err: unknown) => boolean;
    onSwitch?: (info: GeminiKeySwitch) => void;
  }
): Promise<T> {
  const pool = resolveGeminiApiKeyPool();
  if (pool.length === 0) throw new GeminiMissingKeyError();

  const start = Math.max(0, pool.findIndex((e) => e.apiKey === sequentialKey));
  const rotated = [...pool.slice(start), ...pool.slice(0, start)];
  const now = Date.now();
  const ordered = [
    ...rotated.filter((e) => (keyCooldownUntil.get(e.apiKey) || 0) <= now),
    ...rotated.filter((e) => (keyCooldownUntil.get(e.apiKey) || 0) > now),
  ];
  const previous = pool.find((e) => e.apiKey === sequentialKey) || pool[0];
  let lastReason = (keyCooldownUntil.get(previous.apiKey) || 0) > now ? FAILURE_REASON.quota : '';
  let lastError: unknown = null;

  for (const entry of ordered) {
    const number = geminiSlotNumber(entry.slot);
    try {
      const result = await runner(createGeminiClient(entry.apiKey), { slot: entry.slot, number, total: pool.length });
      keyCooldownUntil.delete(entry.apiKey);
      if (entry.apiKey !== previous.apiKey) {
        options?.onSwitch?.({
          fromNumber: geminiSlotNumber(previous.slot),
          toNumber: number,
          total: pool.length,
          reason: lastReason || FAILURE_REASON.temporary,
        });
      }
      sequentialKey = entry.apiKey;
      return result;
    } catch (err: unknown) {
      if (options?.shouldAbortOnError?.(err)) throw err;
      const kind = failureKind(err);
      if (kind === 'fatal') throw err; // a bad request fails on every key; do not burn through them
      const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
      const cooldown =
        kind === 'quota'
          ? /per ?day|perday|daily/.test(msg)
            ? DAILY_QUOTA_COOLDOWN_MS
            : RATE_LIMIT_COOLDOWN_MS
          : kind === 'invalid'
            ? INVALID_KEY_COOLDOWN_MS
            : 15_000;
      keyCooldownUntil.set(entry.apiKey, Date.now() + cooldown);
      if (entry.apiKey === previous.apiKey || !lastReason) lastReason = FAILURE_REASON[kind];
      lastError = err;
      console.warn(`[Gemini] key #${number} failed (${kind}); trying the next key`);
    }
  }
  throw lastError;
}

export async function executeWithGeminiRotation<T>(
  runner: (client: GoogleGenAI, meta: { slot: string; attempt: number; total: number }) => Promise<T>,
  options?: {
    shouldAbortOnError?: (err: unknown) => boolean;
    onKeyFailure?: (err: unknown, meta: { slot: string; attempt: number; total: number }) => void;
  }
): Promise<T> {
  const pool = resolveGeminiApiKeyPool();
  if (pool.length === 0) {
    throw new GeminiMissingKeyError();
  }

  const ordered = orderKeysForAttempt(pool);
  let lastError: unknown = null;

  for (let idx = 0; idx < ordered.length; idx += 1) {
    const entry = ordered[idx];
    const client = createGeminiClient(entry.apiKey);
    const meta = { slot: entry.slot, attempt: idx + 1, total: ordered.length };
    try {
      const result = await runner(client, meta);
      keyCooldownUntil.delete(entry.apiKey);
      return result;
    } catch (err: unknown) {
      if (options?.shouldAbortOnError?.(err)) {
        throw err;
      }
      const cooldownMs = getCooldownMsForError(err);
      if (cooldownMs > 0) {
        keyCooldownUntil.set(entry.apiKey, Date.now() + cooldownMs);
      }
      lastError = err;
      options?.onKeyFailure?.(err, meta);
    }
  }

  throw lastError;
}
