// Business day: when a restaurant closes after midnight (e.g. 11:00 → 02:00),
// sales after midnight still belong to the day the shift started.
// 24-hour restaurants keep the normal calendar day (cutoff 0).

type HoursLike = {
  h?: { m?: string; f?: string; t?: string } | null;
  weeklyHours?: Record<string, { open?: boolean; from?: string; to?: string } | undefined> | null;
} | null | undefined;

function hm(v?: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
  if (!m) return null;
  const n = Number(m[1]) * 60 + Number(m[2]);
  return n >= 0 && n <= 24 * 60 ? n : null;
}

/** Minutes after midnight at which the business day rolls over (0 = normal midnight). */
export function businessCutoffMinutes(rest: HoursLike): number {
  if (!rest || rest.h?.m === '24') return 0;
  const pairs: Array<[number | null, number | null]> = [];
  const weekly = rest.weeklyHours && typeof rest.weeklyHours === 'object' ? rest.weeklyHours : null;
  if (weekly && Object.keys(weekly).length > 0) {
    Object.values(weekly).forEach((d) => {
      if (d && d.open) pairs.push([hm(d.from || '09:00'), hm(d.to || '23:59')]);
    });
  } else if (rest.h) {
    pairs.push([hm(rest.h.f), hm(rest.h.t)]);
  }
  let cutoff = 0;
  pairs.forEach(([from, to]) => {
    if (from === null || to === null) return;
    if (to < from && to <= 12 * 60) cutoff = Math.max(cutoff, to); // overnight shift
  });
  return cutoff;
}

/** A Date whose local calendar day is the business day of `ms`. */
export function businessDate(ms: number, cutoffMin: number): Date {
  return new Date(ms - cutoffMin * 60 * 1000);
}
