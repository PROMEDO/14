// Smart menu search: runs fully in the browser (no AI service, no cost).
// - Arabic spelling normalisation (أ/إ/آ → ا, ة → ه, ى → ي, tashkeel removed)
// - Typo tolerance (one or two wrong letters)
// - Meaning words: «حار», «بارد», «حلو», «بركر» → related item words

export function normalizeText(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // tashkeel + tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[گ]/g, 'ك')
    .replace(/[چ]/g, 'ج')
    .replace(/[پ]/g, 'ب')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Each group: words that mean the same thing / belong to the same idea.
const GROUPS: string[][] = [
  ['برجر', 'بركر', 'برغر', 'همبركر', 'همبرجر', 'burger', 'hamburger'],
  ['بيتزا', 'بيزا', 'pizza'],
  ['شاورما', 'شاورمه', 'shawarma'],
  ['دجاج', 'جاج', 'فراخ', 'تشكن', 'جكن', 'chicken'],
  ['لحم', 'لحمه', 'meat', 'beef', 'بيف'],
  ['بطاطا', 'بطاطس', 'فرايز', 'fries', 'chips'],
  ['حار', 'حاره', 'حراق', 'سبايسي', 'سبايسى', 'فلفل', 'هالبينو', 'هلابينو', 'بركان', 'spicy', 'hot', 'chili'],
  ['بارد', 'بارده', 'مشروب', 'مشروبات', 'عصير', 'عصاير', 'بيبسي', 'كولا', 'سفن', 'ميرندا', 'ماء', 'ماي', 'موهيتو', 'ايس', 'مثلج', 'شيك', 'ميلك', 'ليموناضه', 'لبن', 'drink', 'juice', 'cold', 'iced', 'soda', 'pepsi', 'cola', 'water', 'shake', 'mojito'],
  ['حلو', 'حلويات', 'حلى', 'كيك', 'كيكه', 'كنافه', 'شوكولا', 'شوكولاته', 'نوتيلا', 'ايس كريم', 'بوظه', 'وافل', 'كريب', 'تشيز', 'sweet', 'dessert', 'cake', 'chocolate', 'waffle', 'crepe'],
  ['قهوه', 'كوفي', 'اسبريسو', 'لاتيه', 'كابتشينو', 'نسكافه', 'coffee', 'latte', 'espresso', 'cappuccino'],
  ['شاي', 'جاي', 'tea'],
  ['سلطه', 'سلطات', 'salad'],
  ['ساندويش', 'سندويش', 'صمون', 'لفه', 'sandwich', 'wrap'],
  ['نباتي', 'خضار', 'vegan', 'veggie', 'vegetarian'],
  ['سمك', 'روبيان', 'fish', 'shrimp'],
  ['فطور', 'بيض', 'breakfast', 'egg'],
];

const GROUP_OF = new Map<string, number>();
GROUPS.forEach((g, i) => g.forEach((w) => GROUP_OF.set(normalizeText(w), i)));
const NORM_GROUPS = GROUPS.map((g) => g.map(normalizeText));

function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function allowedTypos(len: number): number {
  return len >= 7 ? 2 : len >= 4 ? 1 : 0;
}

/** Does query word `q` match word `w` (prefix, contained, or near-spelling)? Returns score 0..1. */
function wordScore(q: string, w: string): number {
  if (w === q) return 1;
  if (w.startsWith(q) || (q.length >= 3 && w.includes(q))) return 0.85;
  const max = allowedTypos(q.length);
  if (max && lev(q, w.slice(0, Math.max(q.length, Math.min(w.length, q.length + 1))), max) <= max) return 0.6;
  if (max && lev(q, w, max) <= max) return 0.6;
  return 0;
}

/** Expand a query word into the words of its meaning group (incl. typo matches of group words). */
function expand(q: string): string[] {
  const out = new Set<string>([q]);
  let gi = GROUP_OF.get(q);
  if (gi === undefined) {
    const max = allowedTypos(q.length);
    if (max) {
      for (const [w, i] of GROUP_OF) {
        if (lev(q, w, max) <= max) { gi = i; break; }
      }
    }
  }
  if (gi !== undefined) NORM_GROUPS[gi].forEach((w) => out.add(w));
  return Array.from(out);
}

// Filler words people type in a question («اريد شي حار») — ignored.
const STOP = new Set(['شي', 'شيء', 'اريد', 'اريد', 'ابي', 'ابغي', 'اكو', 'عندكم', 'عدكم', 'بس', 'جدا', 'كلش', 'يعني', 'لو', 'من', 'في', 'ب', 'some', 'something', 'i', 'want', 'a', 'the'].map(normalizeText));

export type SearchableItem = { n: string; d?: string; en?: string; ku?: string; [k: string]: unknown };

/** Filter + rank items. Every query word must match (directly, by typo, or by meaning). */
export function smartSearch<T extends SearchableItem>(items: T[], query: string, extraText?: (it: T) => string): T[] {
  const all = normalizeText(query).split(' ').filter(Boolean);
  const kept = all.filter((w) => !STOP.has(w));
  const qWords = kept.length ? kept : all;
  if (!qWords.length) return [];
  const expanded = qWords.map(expand);
  const scored: Array<{ it: T; s: number }> = [];
  for (const it of items) {
    const name = normalizeText(it.n);
    const hay = normalizeText([it.n, it.d || '', (it as any).en || '', (it as any).ku || '', extraText ? extraText(it) : ''].join(' '));
    const words = hay.split(' ');
    const nameWords = name.split(' ');
    let total = 0;
    let ok = true;
    for (let i = 0; i < qWords.length; i++) {
      let best = 0;
      for (const qv of expanded[i]) {
        const direct = qv === qWords[i];
        if (qv.includes(' ') ? hay.includes(qv) : false) best = Math.max(best, direct ? 1 : 0.5);
        for (const w of words) {
          const s = wordScore(qv, w) * (direct ? 1 : 0.7);
          if (s > best) best = s;
        }
        if (nameWords.some((w) => wordScore(qv, w) > 0)) best += 0.3; // match in name ranks higher
      }
      if (best <= 0) { ok = false; break; }
      total += best;
    }
    if (ok) scored.push({ it, s: total });
  }
  return scored.sort((a, b) => b.s - a.s).map((x) => x.it);
}
