/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Menu cover banner that slides sideways (right-to-left, like an Arabic carousel):
// a new picture every 3 s with a 0.5 s ease slide, endless loop (clones at both ends),
// finger swipe, pauses while touched/hovered or when the tab is hidden, glass pill dots.

import React, { useCallback, useEffect, useRef, useState } from 'react';

const AUTOPLAY_MS = 3000;
const SLIDE_MS = 500;
const SWIPE_PX = 40;

interface Props {
  images: string[];
  alt: string;
  onImgError?: (url: string) => void;
  /** Extra class for the dots pill (position tweaks per theme). */
  dotsClassName?: string;
}

export const CoverSlideTrack: React.FC<Props> = ({ images, alt, onImgError, dotsClassName = '' }) => {
  const n = images.length;
  // Track order: [last, ...images, first] — real slide i sits at position i + 1.
  const [pos, setPos] = useState(1);
  const [animate, setAnimate] = useState(true);
  const [dragPx, setDragPx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState(0);
  const dragRef = useRef<{ x: number; y: number; id: number; horizontal: boolean | null } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // Keep the position valid if the picture list changes.
  useEffect(() => {
    setAnimate(false);
    setPos(1);
  }, [n]);

  useEffect(() => {
    if (animate) return;
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    return () => cancelAnimationFrame(raf);
  }, [animate]);

  const go = useCallback(
    (next: number) => {
      if (n <= 1) return;
      setAnimate(true);
      setPos(Math.max(0, Math.min(n + 1, next)));
    },
    [n]
  );

  useEffect(() => {
    if (n <= 1 || paused || reduceMotion) return;
    const t = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        setTick((k) => k + 1); // tab hidden: wait and check again
        return;
      }
      go(pos + 1);
    }, AUTOPLAY_MS);
    return () => window.clearTimeout(t);
  }, [pos, paused, n, go, reduceMotion, tick]);

  const onTransitionEnd = () => {
    if (pos === n + 1) {
      setAnimate(false);
      setPos(1);
    } else if (pos === 0) {
      setAnimate(false);
      setPos(n);
    }
  };

  if (n === 0) return null;
  if (n === 1) {
    return (
      <img
        src={images[0]}
        alt={alt}
        className="pm-cover-track-img is-single"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => onImgError?.(images[0])}
      />
    );
  }

  const slides = [images[n - 1], ...images, images[0]];
  const active = ((pos - 1) % n + n) % n;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId, horizontal: null };
    setPaused(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (d.horizontal === null && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
      d.horizontal = Math.abs(dx) > Math.abs(dy);
      if (d.horizontal) boxRef.current?.setPointerCapture?.(e.pointerId);
    }
    if (d.horizontal) {
      setAnimate(false);
      setDragPx(dx);
    }
  };
  const endDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    const dx = dragPx;
    setDragPx(0);
    setAnimate(true);
    if (e.pointerType !== 'mouse') setPaused(false);
    // Right-to-left carousel: dragging toward the right brings the next picture.
    if (dx > SWIPE_PX) go(pos + 1);
    else if (dx < -SWIPE_PX) go(pos - 1);
  };

  return (
    <div
      ref={boxRef}
      className="pm-cover-track"
      dir="rtl"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div
        className="pm-cover-track-rail"
        style={{
          transform: `translate3d(calc(${pos * 100}% + ${dragPx}px), 0, 0)`,
          transition: animate && !dragPx ? `transform ${SLIDE_MS}ms ease` : 'none',
        }}
        onTransitionEnd={onTransitionEnd}
      >
        {slides.map((url, i) => (
          <img
            key={`${url}-${i}`}
            src={url}
            alt={i === pos ? alt : ''}
            aria-hidden={i !== pos}
            className="pm-cover-track-img"
            loading={Math.abs(i - pos) <= 1 ? 'eager' : 'lazy'}
            fetchPriority={i === pos ? 'high' : 'low'}
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => onImgError?.(url)}
          />
        ))}
      </div>
      <div className={`pm-cover-track-dots ${dotsClassName}`} role="tablist" aria-label="صور الغلاف">
        {images.map((_, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === active}
            aria-label={`صورة الغلاف ${i + 1}`}
            className={`pm-cover-track-dot${i === active ? ' is-active' : ''}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => go(i + 1)}
          />
        ))}
      </div>
    </div>
  );
};

export default CoverSlideTrack;
