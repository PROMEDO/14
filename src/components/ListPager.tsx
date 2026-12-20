import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavState } from '../utils/navHistory';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Lists longer than this get the pager (page size + page buttons). */
export const PAGER_MIN_ITEMS = 10;
export const PAGER_SIZES = [25, 50, 100] as const;
const DEFAULT_SIZE = 25;

function readSize(storageKey: string): number {
  try {
    const n = Number(window.localStorage.getItem(`mp_pager_${storageKey}`));
    return (PAGER_SIZES as readonly number[]).includes(n) ? n : DEFAULT_SIZE;
  } catch {
    return DEFAULT_SIZE;
  }
}

/**
 * Shows a long list one page at a time. The chosen page size is remembered per list
 * (storageKey). The page goes back to 1 when resetKey changes (filter, search…).
 */
export function usePagedList<T>(
  list: T[],
  storageKey: string,
  resetKey?: unknown,
  opts?: { total?: number }
) {
  const [pageSize, setPageSizeState] = useState<number>(() => readSize(storageKey));
  // remembered per history entry: coming back lands on the same page
  const [page, setPage] = useNavState<number>(`pager:${storageKey}`, 1);
  const lastResetKeyRef = useRef<unknown>(resetKey);
  // total can be larger than the list when the rest is still on the server (read page by page).
  const total = Math.max(list.length, opts?.total || 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);

  useEffect(() => {
    if (Object.is(lastResetKeyRef.current, resetKey)) return;
    lastResetKeyRef.current = resetKey;
    setPage(1);
  }, [resetKey]);

  const start = total > PAGER_MIN_ITEMS ? (safePage - 1) * pageSize : 0;
  const pageItems = useMemo(
    () => (total > PAGER_MIN_ITEMS ? list.slice(start, start + pageSize) : list),
    [list, total, start, pageSize]
  );

  const setPageSize = (n: number) => {
    setPageSizeState(n);
    setPage(1);
    try {
      window.localStorage.setItem(`mp_pager_${storageKey}`, String(n));
    } catch {
      // ignore
    }
  };

  return { pageItems, start, page: safePage, pageCount, pageSize, total, setPage, setPageSize };
}

type PagerState = ReturnType<typeof usePagedList<unknown>>;

function pageButtons(page: number, count: number): Array<number | 'gap'> {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const out: Array<number | 'gap'> = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(count - 1, page + 1);
  if (from > 2) out.push('gap');
  for (let i = from; i <= to; i++) out.push(i);
  if (to < count - 1) out.push('gap');
  out.push(count);
  return out;
}

export function ListPager({
  pager,
  label = 'عنصر',
  onPageChange,
}: {
  pager: Pick<PagerState, 'page' | 'pageCount' | 'pageSize' | 'total' | 'setPage' | 'setPageSize' | 'start'>;
  label?: string;
  onPageChange?: () => void;
}) {
  const { page, pageCount, pageSize, total, setPage, setPageSize, start } = pager;
  if (total <= PAGER_MIN_ITEMS) return null;
  const go = (p: number) => {
    if (p < 1 || p > pageCount || p === page) return;
    setPage(p);
    onPageChange?.();
  };
  const end = Math.min(total, start + pageSize);
  return (
    <nav className="mp-pager" aria-label="تقليب الصفحات">
      <div className="mp-pager-size">
        <span>اعرض</span>
        {PAGER_SIZES.map((n) => (
          <button
            key={n}
            type="button"
            className={n === pageSize ? 'is-active' : ''}
            aria-pressed={n === pageSize}
            onClick={() => {
              setPageSize(n);
              onPageChange?.();
            }}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="mp-pager-info">
        {start + 1}–{end} من {total} {label}
      </div>
      {pageCount > 1 && (
        <div className="mp-pager-pages">
          <button type="button" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="الصفحة السابقة">
            <ChevronLeft size={16} />
          </button>
          {pageButtons(page, pageCount).map((p, i) =>
            p === 'gap' ? (
              <span key={`g${i}`} className="mp-pager-gap">…</span>
            ) : (
              <button
                key={p}
                type="button"
                className={p === page ? 'is-active' : ''}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => go(p)}
              >
                {p}
              </button>
            )
          )}
          <button type="button" onClick={() => go(page + 1)} disabled={page >= pageCount} aria-label="الصفحة التالية">
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </nav>
  );
}
