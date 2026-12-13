/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Subscription end-date helpers shared by the dashboard and the customer menu.

const DAY_MS = 86_400_000;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Whole days from today until the end date (negative once it has passed); null if no valid date. */
export function daysUntilSubscriptionEnd(e: unknown): number | null {
  const exp = String(e || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) return null;
  return Math.round((Date.parse(`${exp}T00:00:00Z`) - Date.parse(`${todayIso()}T00:00:00Z`)) / DAY_MS);
}

/** True when the end date plus the grace days is before today (same rule as the server). */
export function isPastSubscriptionEnd(e: unknown, graceDays = 0): boolean {
  const left = daysUntilSubscriptionEnd(e);
  if (left === null) return false;
  return left + Math.max(0, Math.round(graceDays || 0)) < 0;
}
