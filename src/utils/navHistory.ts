/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Site-wide back navigation memory.
 *
 * - Every history entry gets a stable key (`mpk`) and an absolute index (`mpIdx`).
 * - The scroll position of each entry is remembered and restored when the user
 *   comes back to it (site back button, phone back gesture, browser back).
 * - In-page "layers" (editors, inner sections, dialogs) are pushed as their own
 *   history entries with the same URL, so the phone back closes them first
 *   instead of leaving the panel. Layers survive a page refresh (history.state).
 * - Small per-entry view state (search, filters, page, sub-tab) can be stored
 *   with `useNavState` and comes back with the entry.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

export interface NavLayer {
  id: string;
  kind: string;
  /** Full-screen inner screen (shows the «رجوع» button). Dialogs are not screens. */
  screen?: boolean;
  data?: unknown;
}

interface MpState {
  mpk: string;
  mpIdx: number;
  mpLayers: NavLayer[];
  /** Layer entries (dialogs, editors) point at the page entry they sit on, so view state survives a refresh. */
  mpBase?: string;
  [key: string]: unknown;
}

interface LayerOwner {
  /** Called when the user went back past this layer. Return false to refuse (layer is pushed again). */
  onPopClose: (layer: NavLayer) => boolean | void;
  /** Called when the entry holding this layer becomes current again (forward / refresh). */
  onRestore?: (layer: NavLayer) => void;
}

const SCROLL_STORE = 'mp:nav:scroll:v1';
const VIEW_STORE = 'mp:nav:view:v1';
const RETURN_STORE = 'mp:nav:return:v1';
const MAX_KEYS = 160;

const isBrowser = typeof window !== 'undefined' && typeof history !== 'undefined';

let installed = false;
let current: MpState = { mpk: 'ssr', mpIdx: 0, mpLayers: [] };
let currentUrl = '';
let rawPush: History['pushState'] | null = null;
let rawReplace: History['replaceState'] | null = null;

const owners = new Map<string, Set<LayerOwner>>();
const listeners = new Set<() => void>();
const silentPops = new Set<string>();
let snapshotVersion = 0;
/** history.back() calls we started and whose popstate has not arrived yet. */
let pendingSilentBack = 0;
let pendingTimer: number | null = null;
const afterPop: Array<() => void> = [];

function silentBack(layerId: string) {
  silentPops.add(layerId);
  pendingSilentBack += 1;
  window.history.back();
  if (pendingTimer !== null) window.clearTimeout(pendingTimer);
  // safety: never block pushes for long if a popstate is lost
  pendingTimer = window.setTimeout(() => {
    pendingTimer = null;
    pendingSilentBack = 0;
    flushAfterPop();
  }, 400);
}

function flushAfterPop() {
  while (afterPop.length && pendingSilentBack === 0) {
    const fn = afterPop.shift();
    try {
      fn?.();
    } catch {
      // ignore
    }
  }
}

let scrollMap: Record<string, number> = {};
let viewMap: Record<string, Record<string, unknown>> = {};
let preAction: { key: string; y: number; t: number } | null = null;

const newKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const newLayerId = () => `L${Math.random().toString(36).slice(2, 9)}`;

function readStore<T>(name: string, fallback: T): T {
  try {
    const raw = window.sessionStorage.getItem(name);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function trimMap<T>(map: Record<string, T>): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= MAX_KEYS) return map;
  const next: Record<string, T> = {};
  for (const k of keys.slice(keys.length - MAX_KEYS)) next[k] = map[k];
  return next;
}

let persistTimer: number | null = null;
function persistSoon() {
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(persistNow, 250);
}
function persistNow() {
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    scrollMap = trimMap(scrollMap);
    viewMap = trimMap(viewMap);
    window.sessionStorage.setItem(SCROLL_STORE, JSON.stringify(scrollMap));
    window.sessionStorage.setItem(VIEW_STORE, JSON.stringify(viewMap));
  } catch {
    // storage full / disabled
  }
}

function urlNow() {
  return `${window.location.pathname}${window.location.search}`;
}

function pathOf(url?: string | URL | null): string {
  if (url == null || url === '') return window.location.pathname;
  try {
    return new URL(String(url), window.location.href).pathname;
  } catch {
    return window.location.pathname;
  }
}

function normalizeState(raw: unknown, fallbackIdx: number): MpState {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    ...obj,
    mpk: typeof obj.mpk === 'string' && obj.mpk ? obj.mpk : newKey(),
    mpIdx: typeof obj.mpIdx === 'number' ? obj.mpIdx : fallbackIdx,
    mpLayers: Array.isArray(obj.mpLayers) ? (obj.mpLayers as NavLayer[]) : [],
  };
}

function notify() {
  snapshotVersion += 1;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

function savedYFor(key: string): number {
  if (preAction && preAction.key === key && Date.now() - preAction.t < 1500) return preAction.y;
  return window.scrollY;
}

function rememberScroll(key: string, y: number) {
  scrollMap[key] = Math.max(0, Math.round(y));
  persistSoon();
}

/* ---------------- scroll restore ---------------- */

let restoreToken = 0;
function scheduleRestore(y: number, maxMs = 2500) {
  const token = ++restoreToken;
  const start = performance.now();
  let reachedAt = 0;
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };
  const opts: AddEventListenerOptions = { passive: true, once: true };
  window.addEventListener('wheel', cancel, opts);
  window.addEventListener('touchstart', cancel, opts);
  window.addEventListener('keydown', cancel, { once: true });
  const cleanup = () => {
    window.removeEventListener('wheel', cancel);
    window.removeEventListener('touchstart', cancel);
    window.removeEventListener('keydown', cancel);
  };
  const step = () => {
    if (token !== restoreToken || cancelled) return cleanup();
    const now = performance.now();
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (max >= y - 2) {
      if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y, left: 0, behavior: 'auto' });
      if (!reachedAt) reachedAt = now;
      // keep it pinned briefly while late content / route code settles
      if (now - reachedAt > 400) return cleanup();
    } else if (now - start > maxMs) {
      window.scrollTo({ top: Math.min(y, max), left: 0, behavior: 'auto' });
      return cleanup();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------------- popstate ---------------- */

function ownersOf(kind: string): LayerOwner[] {
  return Array.from(owners.get(kind) || []);
}

function handlePop(e: PopStateEvent) {
  if (pendingSilentBack > 0) pendingSilentBack -= 1;
  const sameUrl = currentUrl === urlNow();
  handlePopInner();
  // A back step inside the same page (closing an editor / dialog) is not a page change:
  // keep it away from the app router so it does not re-route or jump to the top.
  if (sameUrl) e.stopImmediatePropagation();
  if (pendingSilentBack === 0) {
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    flushAfterPop();
  }
}

function handlePopInner() {
  const prev = current;
  const prevUrl = currentUrl;
  const next = normalizeState(window.history.state, prev.mpIdx);
  if (!window.history.state || (window.history.state as MpState).mpk !== next.mpk) {
    rawReplace?.call(window.history, next, '', urlNow());
  }
  const targetY = scrollMap[next.mpk];
  current = next;
  currentUrl = urlNow();

  const nextIds = new Set(next.mpLayers.map((l) => l.id));
  const prevIds = new Set(prev.mpLayers.map((l) => l.id));
  const removed = prev.mpLayers.filter((l) => !nextIds.has(l.id)).reverse();
  const added = next.mpLayers.filter((l) => !prevIds.has(l.id));
  const routeChanged = prevUrl !== currentUrl;

  for (const layer of removed) {
    if (silentPops.delete(layer.id)) continue;
    for (const owner of ownersOf(layer.kind)) {
      let ok: boolean | void = true;
      try {
        ok = owner.onPopClose(layer);
      } catch {
        ok = true;
      }
      if (ok === false) {
        // refused (e.g. invalid unsaved form): put the layer back on top
        const back: MpState = { ...next, mpk: newKey(), mpBase: next.mpBase || next.mpk, mpIdx: next.mpIdx + 1, mpLayers: [...next.mpLayers, layer] };
        rawPush?.call(window.history, back, '', currentUrl);
        current = back;
        notify();
        return;
      }
    }
  }
  for (const layer of added) {
    for (const owner of ownersOf(layer.kind)) owner.onRestore?.(layer);
  }
  stripDeadDialogs();

  const onlyDialogs = !routeChanged && [...removed, ...added].every((l) => !l.screen);
  if (!onlyDialogs) scheduleRestore(typeof targetY === 'number' ? targetY : 0);
  notify();
}

/* ---------------- install ---------------- */

export function installNavHistory() {
  if (!isBrowser || installed) return;
  installed = true;
  scrollMap = readStore(SCROLL_STORE, {});
  viewMap = readStore(VIEW_STORE, {});
  try {
    window.history.scrollRestoration = 'manual';
  } catch {
    // ignore
  }
  rawPush = window.history.pushState;
  rawReplace = window.history.replaceState;

  current = normalizeState(window.history.state, Math.max(0, window.history.length - 1));
  currentUrl = urlNow();
  rawReplace.call(window.history, current, '', currentUrl);

  window.history.pushState = function patchedPush(state: unknown, unused: string, url?: string | URL | null) {
    if (pendingSilentBack > 0) {
      // a layer is being closed right now: push after its back step lands
      afterPop.push(() => window.history.pushState(state, unused, url));
      return;
    }
    rememberScroll(current.mpk, savedYFor(current.mpk));
    const obj = state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
    const next: MpState = {
      ...obj,
      mpk: newKey(),
      mpBase: undefined,
      mpIdx: current.mpIdx + 1,
      mpLayers: Array.isArray(obj.mpLayers) ? (obj.mpLayers as NavLayer[]) : [],
    };
    rawPush!.call(window.history, next, unused, url);
    current = next;
    currentUrl = urlNow();
    notify();
  };

  window.history.replaceState = function patchedReplace(state: unknown, unused: string, url?: string | URL | null) {
    const obj = state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
    const samePath = pathOf(url) === window.location.pathname;
    const layers: NavLayer[] = Array.isArray(obj.mpLayers)
      ? (obj.mpLayers as NavLayer[])
      : samePath
      ? current.mpLayers
      : [];
    const next: MpState = {
      ...obj,
      mpk: current.mpk,
      mpBase: layers.length ? (typeof obj.mpBase === 'string' ? obj.mpBase : current.mpBase) : undefined,
      mpIdx: current.mpIdx,
      mpLayers: layers,
    };
    rawReplace!.call(window.history, next, unused, url);
    current = next;
    currentUrl = urlNow();
    notify();
  };

  // Registered at startup, so it runs before the app's own popstate handler.
  window.addEventListener('popstate', handlePop);

  const markPre = () => {
    preAction = { key: current.mpk, y: window.scrollY, t: Date.now() };
  };
  document.addEventListener('pointerdown', markPre, true);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') markPre();
  }, true);

  let scrollRaf = 0;
  window.addEventListener(
    'scroll',
    () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        rememberScroll(current.mpk, window.scrollY);
      });
    },
    { passive: true }
  );
  window.addEventListener('pagehide', persistNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistNow();
  });

  // Refresh / coming back from another page: bring the old scroll back.
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const type = nav?.type;
    const saved = scrollMap[current.mpk];
    if ((type === 'reload' || type === 'back_forward') && typeof saved === 'number' && saved > 0) {
      scheduleRestore(saved, 6000);
    }
  } catch {
    // ignore
  }
}

/* ---------------- layers API ---------------- */

export function getNavState(): Readonly<MpState> {
  return current;
}

export function getNavLayers(): NavLayer[] {
  return current.mpLayers;
}

/** Push a new layer entry (same URL). Returns the layer id. */
export function pushNavLayer(kind: string, opts: { screen?: boolean; data?: unknown } = {}): string {
  if (!isBrowser) return '';
  installNavHistory();
  const layer: NavLayer = { id: newLayerId(), kind, screen: Boolean(opts.screen), data: opts.data };
  if (pendingSilentBack > 0) {
    afterPop.push(() => pushLayerNow(layer));
    return layer.id;
  }
  pushLayerNow(layer);
  return layer.id;
}

function pushLayerNow(layer: NavLayer) {
  rememberScroll(current.mpk, savedYFor(current.mpk));
  const next: MpState = { ...current, mpk: newKey(), mpBase: current.mpBase || current.mpk, mpIdx: current.mpIdx + 1, mpLayers: [...current.mpLayers, layer] };
  rawPush!.call(window.history, next, '', currentUrl || urlNow());
  current = next;
  notify();
}

/** Update the data of the top-most layer of `kind` on the current entry. */
export function updateNavLayerData(kind: string, data: unknown) {
  if (!isBrowser || !rawReplace) return;
  const idx = findLastIndex(current.mpLayers, (l) => l.kind === kind);
  if (idx < 0) return;
  const layers = current.mpLayers.slice();
  layers[idx] = { ...layers[idx], data };
  const next: MpState = { ...current, mpLayers: layers };
  rawReplace.call(window.history, next, '', currentUrl || urlNow());
  current = next;
}

/**
 * The UI closed a layer by itself (close button, save…). Keep history in step:
 * if it is the top entry, step back silently; otherwise just drop it from this entry.
 */
export function releaseNavLayer(kind: string) {
  if (!isBrowser) return;
  const layers = current.mpLayers;
  const idx = findLastIndex(layers, (l) => l.kind === kind);
  if (idx < 0) return;
  const layer = layers[idx];
  if (idx === layers.length - 1) {
    silentBack(layer.id);
    return;
  }
  const next: MpState = { ...current, mpLayers: layers.filter((l) => l.id !== layer.id) };
  rawReplace!.call(window.history, next, '', currentUrl || urlNow());
  current = next;
  notify();
}

export function registerNavLayerOwner(kind: string, owner: LayerOwner): () => void {
  let set = owners.get(kind);
  if (!set) {
    set = new Set();
    owners.set(kind, set);
  }
  set.add(owner);
  notify();
  return () => {
    set!.delete(owner);
    notify();
  };
}

function findLastIndex<T>(arr: T[], fn: (v: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i -= 1) if (fn(arr[i])) return i;
  return -1;
}

/** True when the current entry has an inner screen layer whose owner is on the page. */
export function hasActiveScreenLayer(): boolean {
  return current.mpLayers.some((l) => l.screen && (owners.get(l.kind)?.size || 0) > 0);
}

/** Step back one entry if the current entry has any live layer. */
export function navBackLayer(): boolean {
  if (!isBrowser) return false;
  const top = current.mpLayers[current.mpLayers.length - 1];
  if (!top) return false;
  window.history.back();
  return true;
}

export function subscribeNav(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useNavSnapshot(): number {
  return useSyncExternalStore(subscribeNav, () => snapshotVersion, () => 0);
}

/**
 * Tie an in-page layer (editor, inner section, sheet) to the history.
 * - When `open` turns true a history entry is pushed (phone back closes it).
 * - When the user goes back, `onClose` runs (return false to refuse).
 * - When `open` turns false from the UI, the entry is dropped silently.
 * - After a refresh / forward, `onRestore(data)` re-opens it.
 */
export function useNavLayer(
  kind: string,
  open: boolean,
  opts: {
    screen?: boolean;
    data?: unknown;
    onClose: () => boolean | void;
    onRestore?: (data: unknown) => void;
    disabled?: boolean;
  }
) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const openRef = useRef(open);
  openRef.current = open;
  const restoringRef = useRef(false);

  useEffect(() => {
    if (!isBrowser) return;
    installNavHistory();
    const unregister = registerNavLayerOwner(kind, {
      onPopClose: () => {
        if (!openRef.current) return true;
        return optsRef.current.onClose();
      },
      onRestore: (layer) => {
        if (openRef.current || !optsRef.current.onRestore) return;
        restoringRef.current = true;
        optsRef.current.onRestore(layer.data);
      },
    });
    // refresh: the current entry already holds this layer
    const existing = current.mpLayers.find((l) => l.kind === kind);
    if (existing && !openRef.current) {
      if (optsRef.current.onRestore && !optsRef.current.disabled) {
        restoringRef.current = true;
        optsRef.current.onRestore(existing.data);
      } else {
        // nothing to restore into: drop the stale layer from this entry
        const next: MpState = { ...current, mpLayers: current.mpLayers.filter((l) => l.kind !== kind) };
        rawReplace!.call(window.history, next, '', currentUrl || urlNow());
        current = next;
        notify();
      }
    }
    return unregister;
  }, [kind]);

  useEffect(() => {
    if (!isBrowser || opts.disabled) return;
    const has = current.mpLayers.some((l) => l.kind === kind);
    if (open && !has) {
      pushNavLayer(kind, { screen: optsRef.current.screen, data: optsRef.current.data });
    } else if (!open && has && !restoringRef.current) {
      releaseNavLayer(kind);
    }
    if (open) restoringRef.current = false;
  }, [open, kind, opts.disabled]);

  const dataSig = safeSig(opts.data);
  useEffect(() => {
    if (!open || opts.disabled) return;
    updateNavLayerData(kind, optsRef.current.data);
  }, [dataSig, open, kind, opts.disabled]);
}

function safeSig(v: unknown): string {
  try {
    return JSON.stringify(v ?? null);
  } catch {
    return '';
  }
}

/* ---------------- per-entry view state ---------------- */

/**
 * Like useState, but the value is remembered for the history entry the
 * component was mounted on, and comes back when the user returns to it.
 */
export function useNavState<T>(name: string, initial: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
  const keyRef = useRef<string>('');
  if (!keyRef.current) {
    if (isBrowser) installNavHistory();
    keyRef.current = current.mpBase || current.mpk;
  }
  const [value, setValue] = useState<T>(() => {
    const saved = viewMap[keyRef.current]?.[name];
    if (saved !== undefined) return saved as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  const set = useCallback(
    (v: T | ((p: T) => T)) => {
      setValue((prev) => {
        const nextVal = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        const bucket = viewMap[keyRef.current] || (viewMap[keyRef.current] = {});
        bucket[name] = nextVal as unknown;
        persistSoon();
        return nextVal;
      });
    },
    [name]
  );
  return [value, set];
}

/* ---------------- return points (admin → partner dashboard → back) ---------------- */

export interface NavReturnPoint {
  idx: number;
  mpk?: string;
  url?: string;
  rid?: string;
  t: number;
}

export function saveNavReturnPoint(tag: string, extra: { rid?: string } = {}): NavReturnPoint {
  installNavHistory();
  rememberScroll(current.mpk, savedYFor(current.mpk));
  persistNow();
  const point: NavReturnPoint = { idx: current.mpIdx, mpk: current.mpk, url: urlNow(), rid: extra.rid, t: Date.now() };
  setReturnPoint(tag, point);
  return point;
}

export function setReturnPoint(tag: string, point: NavReturnPoint) {
  try {
    const all = readStore<Record<string, NavReturnPoint>>(RETURN_STORE, {});
    all[tag] = point;
    window.sessionStorage.setItem(RETURN_STORE, JSON.stringify(all));
  } catch {
    // ignore
  }
}

export function getReturnPoint(tag: string): NavReturnPoint | null {
  const all = readStore<Record<string, NavReturnPoint>>(RETURN_STORE, {});
  const p = all[tag];
  if (!p || Date.now() - p.t > 12 * 60 * 60 * 1000) return null;
  return p;
}

export function clearReturnPoint(tag: string) {
  try {
    const all = readStore<Record<string, NavReturnPoint>>(RETURN_STORE, {});
    delete all[tag];
    window.sessionStorage.setItem(RETURN_STORE, JSON.stringify(all));
  } catch {
    // ignore
  }
}

/** Go back in history to an absolute entry index. Returns false if not reachable. */
export function goBackToIndex(idx: number): boolean {
  if (!isBrowser) return false;
  const delta = idx - current.mpIdx;
  if (!(delta < 0) || -delta >= window.history.length) return false;
  persistNow();
  window.history.go(delta);
  return true;
}

/* ---------------- dialogs: phone back closes any open dialog ---------------- */

let dialogWatchCount = 0;
let observer: MutationObserver | null = null;
const tracked = new Map<string, Element>();
const elIds = new WeakMap<Element, string>();
const DIALOG_SEL = '[role="dialog"], [aria-modal="true"]';
const CLOSE_SEL =
  '[data-mp-close], [aria-label="إغلاق"], [aria-label="اغلاق"], [aria-label^="إغلاق"], [aria-label="Close" i], [aria-label="close"]';

function isLiveDialog(el: Element): boolean {
  if (!el.isConnected) return false;
  if (el.closest('[data-mp-noback]')) return false;
  const rects = el.getClientRects();
  return rects.length > 0;
}

function scanDialogs() {
  // closed dialogs
  for (const [id, el] of Array.from(tracked.entries())) {
    if (el.isConnected) continue;
    tracked.delete(id);
    const layers = current.mpLayers;
    const idx = findLastIndex(layers, (l) => l.id === id);
    if (idx < 0) continue;
    if (idx === layers.length - 1) {
      silentBack(id);
    } else {
      const next: MpState = { ...current, mpLayers: layers.filter((l) => l.id !== id) };
      rawReplace!.call(window.history, next, '', currentUrl || urlNow());
      current = next;
      notify();
    }
  }
  if (dialogWatchCount <= 0) return;
  if (pendingSilentBack > 0) {
    afterPop.push(scanDialogs);
    return;
  }
  // opened dialogs (outermost only — a dialog inside another tracked dialog is part of it)
  document.querySelectorAll(DIALOG_SEL).forEach((el) => {
    if (elIds.has(el)) return;
    const parentDialog = el.parentElement?.closest(DIALOG_SEL);
    if (parentDialog && elIds.has(parentDialog)) {
      elIds.set(el, elIds.get(parentDialog)!);
      return;
    }
    if (!isLiveDialog(el)) return;
    const id = pushNavLayer('dialog');
    elIds.set(el, id);
    tracked.set(id, el);
  });
}

function closeDialogElement(el: Element) {
  const btn = el.querySelector<HTMLElement>(CLOSE_SEL);
  if (btn) {
    btn.click();
  } else {
    const ev = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true } as KeyboardEventInit;
    (el as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', ev));
    document.dispatchEvent(new KeyboardEvent('keydown', ev));
    window.dispatchEvent(new KeyboardEvent('keydown', ev));
  }
  window.setTimeout(() => {
    if (!el.isConnected) return;
    const op = parseFloat(window.getComputedStyle(el as HTMLElement).opacity || '1');
    if (op < 0.98) return; // exit animation running
    // last resort: a click on the backdrop itself
    (el as HTMLElement).click();
  }, 450);
}

registerNavLayerOwner('dialog', {
  onPopClose: (layer) => {
    const el = tracked.get(layer.id);
    if (!el || !el.isConnected) return true;
    tracked.delete(layer.id);
    closeDialogElement(el);
    return true;
  },
});

function stripDeadDialogs() {
  const dead = current.mpLayers.filter((l) => l.kind === 'dialog' && !tracked.has(l.id));
  if (!dead.length || !rawReplace) return;
  const next: MpState = { ...current, mpLayers: current.mpLayers.filter((l) => !dead.includes(l)) };
  rawReplace.call(window.history, next, '', currentUrl || urlNow());
  current = next;
}

/** While mounted, any dialog that opens gets its own back entry. */
export function useDialogBackWatch(enabled = true) {
  useEffect(() => {
    if (!isBrowser || !enabled) return;
    installNavHistory();
    dialogWatchCount += 1;
    if (!observer) {
      let timer = 0;
      observer = new MutationObserver(() => {
        if (timer) return;
        // a short timer (not rAF): rAF is paused in hidden/background tabs and would miss dialogs
        timer = window.setTimeout(() => {
          timer = 0;
          scanDialogs();
        }, 30);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    scanDialogs();
    return () => {
      dialogWatchCount -= 1;
    };
  }, [enabled]);
}
