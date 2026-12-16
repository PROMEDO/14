/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import { ListPager, usePagedList } from '../../components/ListPager';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  Ban,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Edit,
  EyeOff,
  Image as ImageIcon,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AvailabilitySchedule, Category } from '../../types';
import { AvailabilityScheduleEditor } from '../../components/AvailabilityScheduleEditor';
import { MediaLibraryModal } from '../../components/MediaLibraryModal';
import {
  DEFAULT_AVAILABILITY_SCHEDULE,
  formatManualPauseStatusLabel,
  getActiveManualPause,
  normalizeAvailabilitySchedule,
} from '../../utils/availability';
import {
  SixDotDragHandle,
  useDashboard,
} from './DashboardContext';
import { dashModalMotion, dashSectionMotion } from '../../utils/dashboardMotion';

export const CategoriesPage: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    resolvedPlan,
    terms,
    allCategories,
    filteredCategories,
    searchCatQuery,
    setSearchCatQuery,
    showCatModal,
    setShowCatModal,
    editingCatId,
    catNameInput,
    setCatNameInput,
    catImageInput,
    setCatImageInput,
    openNewCategoryModal,
    handleToggleCategoryVisibility,
    handleSaveCategory,
    handleOpenEditCategory,
    handleDeleteCategory,
    handleReorderCategories,
    handleSaveCategorySchedule,
    handleSeedStoreCatalog,
    mediaLibraryItems,
    usedMediaUrls,
    uploadImagesToLibrary,
    removeMediaLibraryItem,
  } = useDashboard();

  const [showCompassSearch, setShowCompassSearch] = useState(false);
  const compassInputRef = useRef<HTMLInputElement>(null);

  const [showMediaLibrary, setShowMediaLibrary] = useState(false);
  const [scheduleModalCat, setScheduleModalCat] = useState<Category | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<AvailabilitySchedule>(() =>
    normalizeAvailabilitySchedule(DEFAULT_AVAILABILITY_SCHEDULE)
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasTimedPausedCats = useMemo(
    () =>
      allCategories.some(
        (c) => c.manualPause?.paused && typeof c.manualPause.until === 'number'
      ),
    [allCategories]
  );
  useEffect(() => {
    if (!hasTimedPausedCats) return;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        setNowMs(Date.now());
      }
    }, 20000);
    return () => window.clearInterval(timer);
  }, [hasTimedPausedCats]);

  // Smooth touch + mouse pointer-drag reordering via the 6-dot handle + tap quick-move ▲/▼
  const [draggingCatId, setDraggingCatId] = useState<string | null>(null);
  const [dragTranslateY, setDragTranslateY] = useState<number>(0);
  const [dragTargetIdx, setDragTargetIdx] = useState<number>(-1);
  const [quickMoveCatId, setQuickMoveCatId] = useState<string | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragSessionRef = useRef<{
    catId: string;
    pointerId: number;
    startIdx: number;
    targetIdx: number;
    startPageY: number;
    latestClientY: number;
    maxAbsDelta: number;
    startedAt: number;
    stepSize: number;
    slotCentersPageY: number[];
    originalOrder: string[];
  } | null>(null);

  const activeSearchTrimmed = searchCatQuery.trim();
  const displayCategories = activeSearchTrimmed ? filteredCategories : allCategories;
  const listPager = usePagedList(displayCategories, 'cats', activeSearchTrimmed);
  const canReorder = allCategories.length > 1 && !activeSearchTrimmed && listPager.pageCount === 1;


  useEffect(() => {
    if (!quickMoveCatId) return;
    const handleOutsidePointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('.mp-item-drag-wrap')) return;
      setQuickMoveCatId(null);
    };
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setQuickMoveCatId(null);
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown, true);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      window.removeEventListener('keydown', handleKey);
    };
  }, [quickMoveCatId]);

  const moveCategoryByStep = (catId: string, direction: -1 | 1) => {
    if (!canReorder) return;
    const order = allCategories.map((c) => c.id);
    const idx = order.indexOf(catId);
    const nextIdx = idx + direction;
    if (idx === -1 || nextIdx < 0 || nextIdx >= order.length) return;
    const nextOrder = [...order];
    const [moved] = nextOrder.splice(idx, 1);
    nextOrder.splice(nextIdx, 0, moved);
    handleReorderCategories(nextOrder);
  };

  useEffect(() => {
    if (!draggingCatId) return;
    let rafId = 0;

    const updateDisplacement = () => {
      const st = dragSessionRef.current;
      if (!st) return;

      const currentPageY = st.latestClientY + window.scrollY;
      const deltaPageY = currentPageY - st.startPageY;
      if (Math.abs(deltaPageY) > st.maxAbsDelta) {
        st.maxAbsDelta = Math.abs(deltaPageY);
      }

      const currentCenterPageY = st.slotCentersPageY[st.startIdx] + deltaPageY;
      let bestIdx = st.startIdx;
      let bestDist = Infinity;
      st.slotCentersPageY.forEach((sc, idx) => {
        const dist = Math.abs(currentCenterPageY - sc);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });

      if (bestIdx !== st.targetIdx) {
        st.targetIdx = bestIdx;
        setDragTargetIdx(bestIdx);
      }
      setDragTranslateY(deltaPageY);
    };

    const tick = () => {
      rafId = 0;
      const st = dragSessionRef.current;
      if (!st) return;

      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const edgeTop = 88;
      const edgeBottom = Math.max(edgeTop + 40, vh - 96);
      let scrollDelta = 0;
      if (st.latestClientY < edgeTop) {
        scrollDelta = -Math.ceil(((edgeTop - st.latestClientY) / edgeTop) * 14);
      } else if (st.latestClientY > edgeBottom) {
        scrollDelta = Math.ceil(((st.latestClientY - edgeBottom) / 96) * 14);
      }
      if (scrollDelta !== 0) {
        const prevY = window.scrollY;
        window.scrollBy(0, scrollDelta);
        if (window.scrollY !== prevY) {
          rafId = window.requestAnimationFrame(tick);
        }
      }
      updateDisplacement();
    };

    const handlePointerMove = (ev: PointerEvent) => {
      const st = dragSessionRef.current;
      if (!st || (ev.pointerId !== st.pointerId && ev.pointerType === 'touch')) return;
      ev.preventDefault();
      st.latestClientY = ev.clientY;
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const preventTouchScroll = (ev: TouchEvent) => {
      if (dragSessionRef.current) {
        ev.preventDefault();
      }
    };

    const finishDrag = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      const st = dragSessionRef.current;
      if (!st) return;
      dragSessionRef.current = null;
      setDraggingCatId(null);
      setDragTranslateY(0);
      setDragTargetIdx(-1);

      const isTap = st.maxAbsDelta <= 6 && Date.now() - st.startedAt < 380;
      if (isTap) {
        setQuickMoveCatId((prev) => (prev === st.catId ? null : st.catId));
        return;
      }

      if (st.targetIdx !== st.startIdx) {
        const finalOrder = [...st.originalOrder];
        const [moved] = finalOrder.splice(st.startIdx, 1);
        finalOrder.splice(st.targetIdx, 0, moved);
        handleReorderCategories(finalOrder);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('touchmove', preventTouchScroll, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('touchmove', preventTouchScroll);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [draggingCatId, handleReorderCategories]);

  const startHandleDrag = (e: React.PointerEvent<HTMLButtonElement>, catId: string) => {
    if (!canReorder) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const originalOrder = allCategories.map((c) => c.id);
    const startIdx = originalOrder.indexOf(catId);
    if (startIdx === -1) return;

    const scrollY = window.scrollY;
    const measured: Array<{ top: number; height: number; center: number } | null> =
      originalOrder.map((id) => {
        const el = rowRefs.current.get(id);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) return null;
        return {
          top: rect.top + scrollY,
          height: rect.height,
          center: rect.top + scrollY + rect.height / 2,
        };
      });

    const startRect = measured[startIdx];
    if (!startRect) return;

    const firstMeasuredIdx = measured.findIndex((m) => m !== null);
    let detectedGap = 10;
    for (let i = 0; i < measured.length - 1; i++) {
      const a = measured[i];
      const b = measured[i + 1];
      if (a && b) {
        detectedGap = Math.max(0, b.top - (a.top + a.height));
        break;
      }
    }

    const fallbackHeight = startRect.height || 72;
    const slotCentersPageY: number[] = [];
    let runningTop =
      firstMeasuredIdx === 0 && measured[0]
        ? measured[0].top
        : startRect.top - startIdx * (fallbackHeight + detectedGap);

    for (let i = 0; i < originalOrder.length; i++) {
      const m = measured[i];
      if (m) {
        slotCentersPageY.push(m.center);
        runningTop = m.top + m.height + detectedGap;
      } else {
        slotCentersPageY.push(runningTop + fallbackHeight / 2);
        runningTop += fallbackHeight + detectedGap;
      }
    }

    setQuickMoveCatId((prev) => (prev === catId ? prev : null));
    dragSessionRef.current = {
      catId,
      pointerId: e.pointerId,
      startIdx,
      targetIdx: startIdx,
      startPageY: e.clientY + scrollY,
      latestClientY: e.clientY,
      maxAbsDelta: 0,
      startedAt: Date.now(),
      stepSize: startRect.height + detectedGap,
      slotCentersPageY,
      originalOrder,
    };
    setDraggingCatId(catId);
    setDragTranslateY(0);
    setDragTargetIdx(startIdx);
  };

  const openScheduleModal = (cat: Category) => {
    setScheduleModalCat(cat);
    setScheduleDraft(normalizeAvailabilitySchedule(cat.availabilitySchedule));
  };

  const handleSaveScheduleModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleModalCat) return;
    handleSaveCategorySchedule(scheduleModalCat, scheduleDraft);
    setScheduleModalCat(null);
  };

  const atCatLimit = resolvedPlan.maxCats !== -1 && allCategories.length >= resolvedPlan.maxCats;
  const catLimitText =
    resolvedPlan.maxCats === -1
      ? `${allCategories.length}/∞`
      : `${allCategories.length}/${resolvedPlan.maxCats}`;

  return (
    <div className="mp-page-container">
      <motion.div
        className="mp-items-toolbar"
        {...dashSectionMotion(prefersReducedMotion, 0)}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={openNewCategoryModal}
            className={`${atCatLimit ? 'btn s' : 'btn p'} mp-items-add-btn`}
          >
            <span>{atCatLimit ? 'الحد مكتمل 🔒' : terms.isStore ? 'إضافة قسم منتجات' : 'إضافة قسم'}</span>
            <Plus size={17} />
          </button>

          {terms.isStore && (
            <button
              type="button"
              onClick={() => handleSeedStoreCatalog('append_missing')}
              className="btn s"
              style={{
                minHeight: '40px',
                borderRadius: '999px',
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Sparkles size={15} style={{ color: 'var(--brand-ink, #34D399)' }} />
              <span>استيراد أقسام ومنتجات جاهزة</span>
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => {
              setShowCompassSearch((prev) => {
                const next = !prev;
                if (next) {
                  window.setTimeout(() => compassInputRef.current?.focus(), 60);
                } else {
                  setSearchCatQuery('');
                }
                return next;
              });
            }}
            className={`mp-compass-btn ${showCompassSearch || activeSearchTrimmed ? 'is-active' : ''}`}
            aria-label="بحث سريع في الأقسام"
            title="بحث عن قسم"
          >
            <Compass size={18} />
          </button>

          <div
            className={`mp-items-count-box ${atCatLimit ? 'is-limit' : ''}`}
            aria-label={`عدد الأقسام ${catLimitText}`}
          >
            <span className="mp-items-count-label">عدد الأقسام</span>
            <span className="mp-items-count-divider" aria-hidden="true" />
            <span dir="ltr" className="mp-items-count-num tabular-nums">
              {catLimitText}
            </span>
          </div>
        </div>
      </motion.div>

      {(showCompassSearch || Boolean(activeSearchTrimmed)) && (
        <div className="mp-compass-search-bar" dir="rtl">
          <Compass size={17} className="mp-compass-search-ico" />
          <input
            ref={compassInputRef}
            type="search"
            value={searchCatQuery}
            onChange={(e) => setSearchCatQuery(e.target.value)}
            placeholder="ابحث عن اسم القسم..."
            aria-label="ابحث عن قسم"
            className="mp-compass-search-input"
          />
          {searchCatQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchCatQuery('');
                compassInputRef.current?.focus();
              }}
              aria-label="مسح البحث"
              className="mp-compass-clear-btn"
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      <motion.div
        className={`mp-items-list ${draggingCatId ? 'is-reordering' : ''}`}
        {...dashSectionMotion(prefersReducedMotion, 0.12)}
      >
        {displayCategories.length === 0 && activeSearchTrimmed && (
          <div style={{ textAlign: 'center', padding: '28px 16px', color: 'var(--muted)', fontSize: '15.5px', fontWeight: 700 }}>
            لا يوجد قسم يطابق «{searchCatQuery}»
          </div>
        )}
        {listPager.pageItems.map((c, rowIdx) => {
          const nowDate = new Date(nowMs);
          const activePause = getActiveManualPause(c, nowDate);
          const isCatVisible = !activePause;
          const pauseStatusText = activePause ? formatManualPauseStatusLabel(activePause, nowDate) : '';
          const isBadgePause = activePause?.behavior === 'badge';
          const isDragging = draggingCatId === c.id;
          const isQuickMoveOpen = quickMoveCatId === c.id;
          const hasSchedule = Boolean(c.availabilitySchedule?.enabled);
          const session = dragSessionRef.current;
          let rowShiftY = 0;
          if (draggingCatId && session && dragTargetIdx !== -1 && !isDragging) {
            if (dragTargetIdx > session.startIdx && rowIdx > session.startIdx && rowIdx <= dragTargetIdx) {
              rowShiftY = -session.stepSize;
            } else if (dragTargetIdx < session.startIdx && rowIdx >= dragTargetIdx && rowIdx < session.startIdx) {
              rowShiftY = session.stepSize;
            }
          }
          return (
            <div
              key={c.id}
              ref={(el) => {
                if (el) {
                  rowRefs.current.set(c.id, el);
                } else {
                  rowRefs.current.delete(c.id);
                }
              }}
              className={`mp-item-card mp-cat-row-card ${!isCatVisible ? 'is-hidden-item' : ''}`}
              style={
                draggingCatId
                  ? {
                      zIndex: isDragging ? 40 : 1,
                      transform: isDragging
                        ? `translateY(${dragTranslateY}px) scale(1.015)`
                        : rowShiftY !== 0
                        ? `translateY(${rowShiftY}px)`
                        : 'translateY(0px)',
                      border: isDragging ? '1.5px solid var(--brand)' : undefined,
                      boxShadow: isDragging ? '0 14px 32px rgba(0, 0, 0, 0.35)' : undefined,
                      transition: isDragging
                        ? 'box-shadow 0.14s ease, border-color 0.14s ease'
                        : 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)',
                      userSelect: 'none',
                    }
                  : isQuickMoveOpen
                  ? { zIndex: 35 }
                  : undefined
              }
            >
              <div className="mp-item-main">
                {canReorder && (
                  <div className="mp-item-drag-wrap">
                    <button
                      type="button"
                      className="mp-item-drag-btn"
                      onPointerDown={(e) => startHandleDrag(e, c.id)}
                      title="اسحب أو اضغط للتحريك للأعلى أو للأسفل"
                      aria-label={`تحريك قسم ${c.n}`}
                      aria-expanded={isQuickMoveOpen}
                      style={{ cursor: isDragging ? 'grabbing' : 'grab', touchAction: 'none' }}
                    >
                      <SixDotDragHandle />
                    </button>

                    {isQuickMoveOpen && (
                      <div className="mp-drag-quick-move" role="group" aria-label={`ترتيب ${c.n}`}>
                        <button
                          type="button"
                          className="mp-drag-quick-btn"
                          disabled={listPager.start + rowIdx === 0}
                          onClick={() => moveCategoryByStep(c.id, -1)}
                          aria-label="رفع للأعلى"
                        >
                          <ChevronUp size={14} />
                          <span>أعلى</span>
                        </button>
                        <button
                          type="button"
                          className="mp-drag-quick-btn"
                          disabled={listPager.start + rowIdx >= displayCategories.length - 1}
                          onClick={() => moveCategoryByStep(c.id, 1)}
                          aria-label="تنزيل للأسفل"
                        >
                          <ChevronDown size={14} />
                          <span>أسفل</span>
                        </button>
                        <button
                          type="button"
                          className="mp-drag-quick-close"
                          onClick={() => setQuickMoveCatId(null)}
                          aria-label="إغلاق"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {c.img && (
                  <img
                    src={c.img}
                    alt={c.n}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="mp-item-thumb"
                  />
                )}
                <div className="mp-item-info">
                  <div className="mp-item-title">{c.n}</div>
                  {pauseStatusText && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        fontSize: '11px',
                        fontWeight: 700,
                        background: isBadgePause
                          ? 'rgba(245, 158, 11, 0.14)'
                          : 'rgba(239, 68, 68, 0.12)',
                        color: isBadgePause ? '#f59e0b' : '#ef4444',
                        border: isBadgePause
                          ? '1px solid rgba(245, 158, 11, 0.28)'
                          : '1px solid rgba(239, 68, 68, 0.25)',
                      }}
                    >
                      {isBadgePause ? <Ban size={11} /> : <EyeOff size={11} />}
                      <span>{pauseStatusText}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="mp-item-actions">
                <div className="mp-item-visibility-wrap">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isCatVisible}
                    aria-label={
                      isCatVisible
                        ? terms.isStore
                          ? 'إطفاء القسم في المتجر'
                          : 'إطفاء القسم في المنيو'
                        : terms.isStore
                        ? 'تشغيل القسم في المتجر'
                        : 'تشغيل القسم في المنيو'
                    }
                    title={
                      isCatVisible
                        ? terms.isStore
                          ? 'ظاهر في المتجر — اضغط للإطفاء'
                          : 'ظاهر في المنيو — اضغط للإطفاء'
                        : `${pauseStatusText || 'مطفأ'} — اضغط للتشغيل`
                    }
                    onClick={() => handleToggleCategoryVisibility(c)}
                    className={`ios-switch sm ${isCatVisible ? 'on' : 'off'}`}
                  >
                    <span className="ios-switch-thumb" />
                  </button>
                </div>

                <div className="mp-item-action-btns">
                  <button
                    type="button"
                    className={`mp-item-icon-btn ${hasSchedule ? 'is-scheduled' : ''}`}
                    onClick={() => openScheduleModal(c)}
                    title="تعيين وقت توفر القسم"
                    aria-label="تعيين وقت توفر القسم"
                  >
                    <Clock size={15} />
                  </button>

                  <button
                    type="button"
                    className="mp-item-icon-btn"
                    onClick={() => handleOpenEditCategory(c)}
                    title="تعديل القسم"
                    aria-label={`تعديل ${c.n}`}
                  >
                    <Edit size={15} />
                  </button>

                  <button
                    type="button"
                    className="mp-item-icon-btn"
                    onClick={() => handleDeleteCategory(c)}
                    title="حذف القسم"
                    aria-label={`حذف ${c.n}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
        <ListPager pager={listPager} label="قسم" />
      </motion.div>

      {/* Add / Edit Category Modal (clean name + image picker only) */}
      {showCatModal && (() => {
        const catModalNode = (
          <div
            onClick={() => setShowCatModal(false)}
            dir="rtl"
            style={{
              position: 'fixed',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              background: 'rgba(0, 0, 0, 0.64)',
              zIndex: 99999,
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={editingCatId ? 'تعديل القسم' : 'إضافة قسم'}
              onClick={(e) => e.stopPropagation()}
              {...dashModalMotion(prefersReducedMotion)}
              className="mp-modal-card"
              style={{
                width: 'min(500px, 100%)',
                maxHeight: 'calc(100dvh - 32px)',
                overflowY: 'auto',
                padding: '20px 22px 22px',
              }}
            >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '18px',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 900, color: 'var(--ink)' }}>
                {editingCatId ? 'تعديل القسم' : 'إضافة قسم'}
              </h3>
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                aria-label="إغلاق"
                style={{
                  background: 'var(--mp-glass-control)',
                  border: '1px solid var(--mp-glass-border)',
                  borderRadius: '999px',
                  width: '34px',
                  height: '34px',
                  display: 'grid',
                  placeItems: 'center',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                }}
              >
                <X size={20} />
              </button>
            </div>

            <form
              onSubmit={handleSaveCategory}
              style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              <label className="f" style={{ marginBottom: 0 }}>
                اسم القسم
                <input
                  type="text"
                  value={catNameInput}
                  onChange={(e) => setCatNameInput(e.target.value)}
                  placeholder={terms.isStore ? 'مثال: الهواتف الذكية / السماعات / الإكسسوارات' : 'ادخل اسم القسم'}
                  className="mp-themed-input"
                  style={{ marginTop: '6px' }}
                  required
                />
              </label>

              <div
                role="button"
                tabIndex={0}
                onClick={() => setShowMediaLibrary(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setShowMediaLibrary(true);
                  }
                }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  padding: catImageInput ? '16px' : '24px 16px',
                  borderRadius: '18px',
                  border: '1.5px dashed var(--mp-glass-border)',
                  background: 'var(--mp-glass-control)',
                  textAlign: 'center',
                  cursor: 'pointer',
                }}
              >
                {catImageInput ? (
                  <>
                    <img
                      src={catImageInput}
                      alt={catNameInput || 'صورة القسم'}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      style={{
                        width: '86px',
                        height: '86px',
                        borderRadius: '16px',
                        objectFit: 'cover',
                        display: 'block',
                      }}
                    />
                    <div style={{ fontSize: '14.5px', fontWeight: 800, color: 'var(--brand-ink, #34D399)' }}>
                      تغيير الصورة
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCatImageInput('');
                      }}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        padding: '4px 10px',
                        fontSize: '13.5px',
                        fontWeight: 700,
                        color: 'var(--muted)',
                        cursor: 'pointer',
                      }}
                    >
                      إزالة الصورة
                    </button>
                  </>
                ) : (
                  <>
                    <ImageIcon size={30} strokeWidth={1.7} style={{ color: 'var(--muted)' }} />
                    <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--ink)' }}>
                      إضافة صورة (اختياري)
                    </div>
                  </>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'center', marginTop: '4px' }}>
                {editingCatId ? (
                  <button
                    type="button"
                    onClick={() => setShowCatModal(false)}
                    className="btn p"
                    style={{
                      minWidth: '180px',
                      height: '44px',
                      borderRadius: '999px',
                      padding: '0 26px',
                      fontSize: '14.5px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    تم — إغلاق
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="btn p"
                    style={{
                      minWidth: '180px',
                      height: '44px',
                      borderRadius: '999px',
                      padding: '0 26px',
                      fontSize: '14.5px',
                      fontWeight: 800,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {terms.isStore ? 'إضافة قسم للمتجر' : 'إضافة قسم'}
                  </button>
                )}
              </div>
            </form>
            </motion.div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(catModalNode, document.body) : catModalNode;
      })()}

      {/* Dedicated Schedule / Timer Modal opened from the row Clock button */}
      {scheduleModalCat && (() => {
        const schedModalNode = (
          <div
            onClick={() => setScheduleModalCat(null)}
            dir="rtl"
            style={{
              position: 'fixed',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              background: 'rgba(0, 0, 0, 0.64)',
              zIndex: 99999,
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={`توقيت توفر: ${scheduleModalCat.n}`}
              onClick={(e) => e.stopPropagation()}
              {...dashModalMotion(prefersReducedMotion)}
              className="mp-modal-card"
              style={{
                width: 'min(480px, 100%)',
                maxHeight: 'calc(100dvh - 32px)',
                overflowY: 'auto',
                padding: '18px 16px 20px',
              }}
            >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '12px',
              }}
            >
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 900, color: 'var(--ink)' }}>
                {`توقيت توفر: ${scheduleModalCat.n}`}
              </h3>
              <button
                type="button"
                onClick={() => setScheduleModalCat(null)}
                aria-label="إغلاق"
                style={{
                  background: 'var(--mp-glass-control)',
                  border: '1px solid var(--mp-glass-border)',
                  borderRadius: '999px',
                  width: '34px',
                  height: '34px',
                  display: 'grid',
                  placeItems: 'center',
                  color: 'var(--muted)',
                  cursor: 'pointer',
                }}
              >
                <X size={20} />
              </button>
            </div>

            <form
              onSubmit={handleSaveScheduleModal}
              style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
            >
              <AvailabilityScheduleEditor
                value={scheduleDraft}
                onChange={(next) => {
                  setScheduleDraft(next);
                  if (scheduleModalCat) {
                    handleSaveCategorySchedule(scheduleModalCat, next);
                  }
                }}
                targetLabel="القسم"
                flat
              />

              <div style={{ display: 'flex', justifyContent: 'center', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setScheduleModalCat(null)}
                  className="btn p"
                  style={{
                    minWidth: '180px',
                    height: '44px',
                    borderRadius: '999px',
                    padding: '0 26px',
                    fontSize: '14.5px',
                    fontWeight: 800,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  تم — إغلاق
                </button>
              </div>
            </form>
            </motion.div>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(schedModalNode, document.body) : schedModalNode;
      })()}

      <MediaLibraryModal
        isOpen={showMediaLibrary}
        items={mediaLibraryItems}
        usedUrls={usedMediaUrls}
        currentUrl={catImageInput}
        onSelect={(url) => setCatImageInput(url)}
        onUploadFiles={uploadImagesToLibrary}
        onDeleteItem={(mediaId) => {
          const target = mediaLibraryItems.find((m) => m.id === mediaId);
          if (target && target.url === catImageInput) {
            setCatImageInput('');
          }
          removeMediaLibraryItem(mediaId);
        }}
        onClose={() => setShowMediaLibrary(false)}
      />
    </div>
  );
};
