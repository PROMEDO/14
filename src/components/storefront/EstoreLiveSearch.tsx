/**
 * Header live search for config-driven stores (panomobile parity):
 * a real input in the header; focusing shows "بحث سريع" chips + "تحتاج بعض الإلهام؟" products,
 * typing shows "نتائج البحث" (brand, name, price / old price) and Enter opens the full results page.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { MenuItem } from '../../types';

interface PriceInfo {
  min: number;
  rawBefore: number;
}

export interface EstoreLiveSearchProps {
  query: string;
  setQuery: (v: string) => void;
  hasQuery: boolean;
  matches: MenuItem[];
  inspiration: MenuItem[];
  quick: string[];
  placeholderHints: string[];
  formatMoney: (n: number) => string;
  getPriceInfo: (it: MenuItem) => PriceInfo;
  onOpenProduct: (it: MenuItem) => void;
  onSubmit: () => void;
  inputRef: React.MutableRefObject<HTMLInputElement | null>;
}

const EstoreLiveSearch: React.FC<EstoreLiveSearchProps> = ({
  query,
  setQuery,
  hasQuery,
  matches,
  inspiration,
  quick,
  placeholderHints,
  formatMoney,
  getPriceInfo,
  onOpenProduct,
  onSubmit,
  inputRef,
}) => {
  const [open, setOpen] = useState(false);
  const [hintIdx, setHintIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (placeholderHints.length < 2) return;
    const id = window.setInterval(() => setHintIdx((i) => (i + 1) % placeholderHints.length), 2600);
    return () => window.clearInterval(id);
  }, [placeholderHints.length]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const hint = placeholderHints.length ? placeholderHints[hintIdx % placeholderHints.length] : 'منتج';
  const submit = () => {
    if (!query.trim()) return;
    setOpen(false);
    inputRef.current?.blur();
    onSubmit();
  };
  const pick = (it: MenuItem) => {
    setOpen(false);
    inputRef.current?.blur();
    onOpenProduct(it);
  };

  const row = (it: MenuItem) => {
    const p = getPriceInfo(it);
    const sale = p.rawBefore > p.min && p.rawBefore > 0;
    const brand = String((it as any).brand || '').trim();
    return (
      <button key={it.id} type="button" className="mp-shs-row" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)}>
        <span className="mp-shs-thumb">
          {it.img ? <img src={it.img} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" /> : null}
        </span>
        <span className="mp-shs-meta">
          {brand ? <small>{brand}</small> : null}
          <span className="mp-shs-name">{it.n}</span>
          <span className="mp-shs-price">
            <b className={`tabular-nums ${sale ? 'is-sale' : ''}`}>{formatMoney(p.min)}</b>
            {sale ? <s className="tabular-nums">{formatMoney(p.rawBefore)}</s> : null}
          </span>
        </span>
      </button>
    );
  };

  return (
    <div className={`mp-bg-header-search mp-shs ${open ? 'is-open' : ''}`} ref={wrapRef}>
      {open && (
        <div className="mp-shs-mhead">
          <b>ابحث بالموقع</b>
          <button type="button" aria-label="إغلاق البحث" onClick={() => setOpen(false)}>
            <X size={20} />
          </button>
        </div>
      )}
      <form
        className="mp-shs-form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Search className="mp-shs-ico" size={20} strokeWidth={2} aria-hidden />
        <input
          ref={inputRef}
          type="search"
          className="mp-shs-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={`ابحث عن "${hint}"`}
          aria-label="ابحث بالموقع"
          enterKeyHint="search"
          autoComplete="off"
        />
        {query ? (
          <button type="button" className="mp-shs-clear" aria-label="مسح البحث" onClick={() => setQuery('')}>
            <X size={14} />
          </button>
        ) : null}
        <button type="submit" className="mp-bg-header-search-btn">
          <Search size={16} strokeWidth={2.2} />
          <span>بحث</span>
        </button>
      </form>

      {open && (
        <div className="mp-shs-drop" role="listbox">
          {hasQuery ? (
            <>
              <div className="mp-shs-title">نتائج البحث</div>
              {matches.length === 0 ? (
                <div className="mp-shs-empty">لا توجد منتجات مطابقة لـ «{query.trim()}»</div>
              ) : (
                <>
                  <div className="mp-shs-list">{matches.slice(0, 8).map(row)}</div>
                  <button type="button" className="mp-shs-all" onMouseDown={(e) => e.preventDefault()} onClick={submit}>
                    عرض كل النتائج ({matches.length})
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              {quick.length > 0 && (
                <div className="mp-shs-quick">
                  <b>بحث سريع:</b>
                  {quick.map((q, i) => (
                    <React.Fragment key={q}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setQuery(q);
                          inputRef.current?.focus();
                        }}
                      >
                        {q}
                      </button>
                      {i < quick.length - 1 ? <span>,</span> : null}
                    </React.Fragment>
                  ))}
                </div>
              )}
              {inspiration.length > 0 && (
                <>
                  <div className="mp-shs-title is-big">تحتاج بعض الإلهام؟</div>
                  <div className="mp-shs-list">{inspiration.map(row)}</div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default EstoreLiveSearch;
