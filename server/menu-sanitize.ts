/**
 * Server-side guard for menu records written through POST /api/db.
 * Clamps prices to a sane non-negative range and caps text lengths so a
 * crafted request cannot store negative prices or huge strings that every
 * customer would then download with the public menu.
 */

const MAX_PRICE = 100_000_000;
const TEXT_LIMITS: Record<string, number> = {
  n: 200,
  d: 3000,
  subtitle: 300,
  emoji: 16,
};

function clampPrice(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return value;
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.min(MAX_PRICE, Math.max(0, num));
}

function capText(rec: Record<string, unknown>, field: string, max: number): void {
  const val = rec[field];
  if (typeof val === 'string' && val.length > max) rec[field] = val.slice(0, max);
}

function sanitizePricedOptions(list: unknown): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((opt) => {
    if (!opt || typeof opt !== 'object' || Array.isArray(opt)) return opt;
    const next = { ...(opt as Record<string, unknown>) };
    if ('p' in next) next.p = clampPrice(next.p);
    if ('pr' in next) next.pr = clampPrice(next.pr);
    capText(next, 'n', TEXT_LIMITS.n);
    return next;
  });
}

export function sanitizeMenuRecord(key: string, value: unknown): unknown {
  const isItem = key.startsWith('items/');
  const isCat = key.startsWith('cats/');
  if ((!isItem && !isCat) || !value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const rec = { ...(value as Record<string, unknown>) };
  for (const [field, max] of Object.entries(TEXT_LIMITS)) capText(rec, field, max);
  if (isItem) {
    if ('pr' in rec) rec.pr = clampPrice(rec.pr);
    if ('beforePrice' in rec) rec.beforePrice = clampPrice(rec.beforePrice);
    if ('sizes' in rec) rec.sizes = sanitizePricedOptions(rec.sizes);
    if ('extras' in rec) rec.extras = sanitizePricedOptions(rec.extras);
  }
  return rec;
}
