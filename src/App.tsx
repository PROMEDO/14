/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */



import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { HomeSettings, PricingPlan, Restaurant, Session, SiteSettings, StaffPermissions, ThemeSettings } from './types';
import {
  applyPlatformTypography,
  applyScopedTheme,
  fetchAuthMe,
  fetchDashboardBootstrapFast,
  fetchPublicHomeFast,
  fetchPublicMenuFast,
  getCollection,
  getHome,
  getItem,
  getPlans,
  getSession,
  getSite,
  getSlugForRestaurantId,
  getTheme,
  logoutFromServer,
  resolveRestaurantByIdOrSlug,
  seedInitialData,
  subscribeServerRealtime,
  switchMenuWithServer,
  syncFromServer,
} from './utils/storage';
import { syncDashboardMotionFromSite } from './utils/dashboardMotion';
import {
  AdminTabId,
  ParsedRoute,
  getAdminHostTabPath,
  getAdminTabPath,
  getDashboardTabPath,
  isAdminHostname,
  isDashboardPath,
  migrateLegacyHashToPath,
  normalizeRouteTarget,
  parsePathRoute,
  getStoreNotFoundSlug,
} from './utils/router';
import { detectClientSubdomain, getSubdomainBaseDomain, sanitizeSlug } from './utils/businessDefaults';
import { checkAndNotifyPendingOrders, playBellTone, unlockBellAudio } from './utils/orderBell';
import {
  getLocalPushRids,
  installPushClientResponder,
  isPushActiveForRid,
  setPushClientContext,
} from './utils/pwaPush';
import { buildDefaultAddons } from './data/addonsCatalog';
import { isRunningStandalone } from './hooks/usePWAInstall';
import { OfflineIndicator } from './components/DashboardPWAInstallPrompt';
import { UnavailablePage } from './components/UnavailablePage';
import { trackPublicVisit } from './utils/visitorTracker';

const HomeView = lazy(() => import('./pages/Home').then((m) => ({ default: m.HomeView })));
const AuthView = lazy(() => import('./pages/Login').then((m) => ({ default: m.AuthView })));
const OnboardingView = lazy(() => import('./pages/Onboard').then((m) => ({ default: m.OnboardingView })));
const DashboardPage = lazy(() => import('./pages/dashboard').then((m) => ({ default: m.DashboardPage })));
const AdminView = lazy(() => import('./pages/Admin').then((m) => ({ default: m.AdminView })));
const PublicMenuView = lazy(() => import('./pages/CustomerMenu').then((m) => ({ default: m.PublicMenuView })));

const RouteSuspenseFallback = () => (
  <div
    style={{
      minHeight: '100dvh',
      display: 'grid',
      placeItems: 'center',
      background: 'var(--bg, #f8fafc)',
    }}
    aria-hidden="true"
  >
    <div
      style={{
        width: '32px',
        height: '32px',
        borderRadius: '50%',
        border: '3px solid var(--line, rgba(15, 23, 42, 0.12))',
        borderTopColor: 'var(--brand, #059669)',
        animation: 'spin 0.7s linear infinite',
      }}
    />
  </div>
);

declare global {
  interface Window {
    __MENUPLUS_SUBDOMAIN__?: {
      subdomain: string;
      restaurantId: string;
      name: string;
      baseDomain: string;
    };
    __MENUPLUS_NOT_FOUND__?: boolean;
  }
}

const isAdminHost = (): boolean => isAdminHostname();

function isAdminHostPage(page: ParsedRoute['page']): boolean {
  return page === 'admin' || page === 'login' || page === 'forgot' || page === 'not_found';
}

/** The live main domain (menuplus.io / www), where the admin panel must not be shown. */
function isMainProductionHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'menuplus.io' || host === 'www.menuplus.io';
}

/**
 * Keeps the admin panel on admin.menuplus.io and everything else on the main domain.
 * Returns true when it started a full-page move to the other host.
 */
function leaveAdminHostIfNeeded(parsed: ParsedRoute, search: string): boolean {
  if (typeof window === 'undefined') return false;
  if (isAdminHost()) {
    if (isAdminHostPage(parsed.page)) return false;
    const mainHost = window.location.hostname.replace(/^admin\./i, '');
    window.location.assign(`${window.location.protocol}//${mainHost}${parsed.path}${search || ''}`);
    return true;
  }
  if (parsed.page === 'admin' && isMainProductionHost()) {
    window.location.assign(`https://admin.menuplus.io${getAdminHostTabPath(parsed.tab)}${search || ''}`);
    return true;
  }
  return false;
}

function adminHomeRoute(): ParsedRoute {
  return { page: 'admin', tab: 'home', path: getAdminTabPath('home') };
}

function routesEqual(a: ParsedRoute, b: ParsedRoute): boolean {
  if (a === b) return true;
  if (a.page !== b.page || a.path !== b.path) return false;
  switch (a.page) {
    case 'home':
      return b.page === 'home' && a.scrollSection === b.scrollSection && a.infoPage === b.infoPage && a.lang === b.lang;
    case 'dashboard':
      return (
        b.page === 'dashboard' &&
        a.tab === b.tab &&
        a.branchId === b.branchId &&
        a.menuSlug === b.menuSlug
      );
    case 'admin':
      return b.page === 'admin' && a.tab === b.tab;
    case 'menu':
      return b.page === 'menu' && a.restaurantId === b.restaurantId && a.isSlug === b.isSlug;
    default:
      return true;
  }
}

function isMenuRouteOnActiveSubdomain(restaurantIdOrSlug: string, activeSubRidState: string | null): boolean {
  if (typeof window === 'undefined') return false;
  const bootSub = window.__MENUPLUS_SUBDOMAIN__;
  const hostSub = sanitizeSlug(bootSub?.subdomain || detectClientSubdomain(getSite()) || '');
  const activeRid = activeSubRidState || bootSub?.restaurantId || (hostSub ? resolveRestaurantByIdOrSlug(hostSub)?.id : '');
  if (!hostSub && !activeRid) return false;

  const cleanTarget = sanitizeSlug(restaurantIdOrSlug);
  if (hostSub && cleanTarget && cleanTarget === hostSub) return true;
  if (activeRid && restaurantIdOrSlug === activeRid) return true;

  const targetRest = resolveRestaurantByIdOrSlug(restaurantIdOrSlug);
  const subRest = activeRid ? getItem<Restaurant>(`restaurants/${activeRid}`) : undefined;
  if (targetRest) {
    if (activeRid && targetRest.id === activeRid) return true;
    const targetRoot = targetRest.parentRid || targetRest.id;
    const subRoot = subRest?.parentRid || activeRid;
    if (subRoot && targetRoot === subRoot) return true;
    const targetSub = sanitizeSlug(targetRest.subdomain || '');
    const targetSlug = sanitizeSlug(targetRest.slug || '');
    if (hostSub && ((targetSub && targetSub === hostSub) || (targetSlug && targetSlug === hostSub))) {
      return true;
    }
  }
  return false;
}

function canClientSessionAccessAdminTab(ses: Session | null | undefined, tab: AdminTabId): boolean {
  if (!ses || !ses.admin) return false;
  if (!ses.staffId) return true;
  const rawPerms: StaffPermissions = ses.permissions || {};
  const canPartners = Boolean(rawPerms.canManageRestaurants || rawPerms.canManageUsers);
  const canPlans = Boolean(rawPerms.canManagePlans);
  const canSettings = Boolean(rawPerms.canManageSettings ?? canPlans);
  switch (tab) {
    case 'database':
    case 'dev':
      return false;
    case 'home':
      return rawPerms.canViewHome !== false;
    case 'add_menu':
      return Boolean(rawPerms.canCreatePartner || canPartners);
    case 'notes':
      return rawPerms.canUseNotes !== false;
    case 'partners':
      return Boolean(
        canPartners ||
          rawPerms.canEditPartnerPlan ||
          rawPerms.canExtendSubscription ||
          rawPerms.canDeletePartner ||
          rawPerms.canImpersonatePartner
      );
    case 'staff':
      return Boolean(rawPerms.canManageStaff);
    case 'home_editor':
      return Boolean(rawPerms.canEditHomePage || canPlans);
    case 'reports':
      return rawPerms.canViewReports !== false;
    case 'settings':
      return canSettings;
    case 'account':
    case 'identity':
      return true;
    default:
      return false;
  }
}

function isPartnerOwnedRestaurant(ses: Session, targetRid: string): boolean {
  const mainRid = ses.personalRid || ses.rid || '';
  if (!targetRid) return false;
  if (ses.rid && targetRid === ses.rid) return true;
  if (mainRid && targetRid === mainRid) return true;
  if (Array.isArray(ses.allowedBranchIds) && ses.allowedBranchIds.includes(targetRid)) return true;
  const r = getItem<Restaurant>(`restaurants/${targetRid}`);
  if (r && ((mainRid && r.parentRid === mainRid) || (ses.rid && r.parentRid === ses.rid))) {
    return true;
  }
  if (ses.accountId && r && String((r as unknown as { accountId?: string }).accountId || '') === ses.accountId) {
    return true;
  }
  return false;
}

export default function App() {
  const [route, setRoute] = useState<ParsedRoute>(() => {
    if (typeof window !== 'undefined' && window.__MENUPLUS_NOT_FOUND__) {
      return { page: 'not_found', path: window.location.pathname || '/' };
    }
    migrateLegacyHashToPath();
    return parsePathRoute(window.location.pathname);
  });
  const setRouteIfChanged = useCallback((next: ParsedRoute) => {
    setRoute((prev) => (routesEqual(prev, next) ? prev : next));
  }, []);
  const [session, setSessionState] = useState<Session | null>(() => getSession());
  const [site, setSite] = useState<SiteSettings>(getSite());
  const [home, setHome] = useState<HomeSettings>(getHome());
  const [plans, setPlans] = useState<PricingPlan[]>(getPlans());
  const [theme, setTheme] = useState<ThemeSettings>(getTheme());
  const [selectedPlanIndex, setSelectedPlanIndex] = useState<number>(0);
  const [subdomainRestaurantId, setSubdomainRestaurantId] = useState<string | null>(() => {
    return window.__MENUPLUS_SUBDOMAIN__?.restaurantId || null;
  });
  const [toastState, setToastState] = useState<{
    id: number;
    text: string;
    isError: boolean;
    topOffset: number | null;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [dataVersion, setDataVersion] = useState<number>(0);

  const computeToastTopOffset = useCallback((): number | null => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    const modalSelectors = [
      '[role="dialog"][aria-modal="true"]',
      '.ajax-backdrop',
      '.modal-backdrop',
      '.mp-modal-backdrop',
      '.mp-order-modal-overlay',
      '.mp-addon-modal-overlay',
      '.mp-act-backdrop',
    ].join(', ');
    const modals = document.querySelectorAll<HTMLElement>(modalSelectors);
    for (let i = 0; i < modals.length; i += 1) {
      const m = modals[i];
      if (m.closest('[aria-hidden="true"]')) continue;
      const style = window.getComputedStyle(m);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      if (m.getClientRects().length > 0) {
        return null;
      }
    }

    const headers = document.querySelectorAll<HTMLElement>(
      '.app-topbar, .pm-topbar, .ios-notes-topbar, header.nav'
    );
    let clearBottom = 0;
    for (let i = 0; i < headers.length; i += 1) {
      const h = headers[i];
      const style = window.getComputedStyle(h);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
      const rect = h.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 16) continue;
      if (rect.top >= -8 && rect.top <= 40 && rect.bottom > 24 && rect.bottom <= 110) {
        if (rect.bottom > clearBottom) clearBottom = rect.bottom;
      }
    }
    return clearBottom > 0 ? Math.ceil(clearBottom + 8) : null;
  }, []);

  const showToast = useCallback(
    (msg: string) => {
      const cleanText = String(msg || '').replace(/\s*[✓✔️]+\s*$/g, '').trim();
      if (!cleanText) return;
      const isError = /🔒|تعذر|يرجى|ليست|ليس لديك|وصلت|يتجاوز|مستخدم بالفعل|يجب إكمال|توجد مشكلة|غير متاح|Unable|Error|Please|Invalid|Required|Forbidden|Limit|Already|Incomplete|Unavailable|نەتوانرا|تکایە|هەڵە|ڕێگەپێنەدراو|پڕنەکراوە|ناگونجێت/i.test(cleanText);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      const toastId = Date.now();
      const topOffset = computeToastTopOffset();
      setToastState({ id: toastId, text: cleanText, isError, topOffset });
      const durationMs = /طلب جديد|طلبات جديدة/.test(cleanText) ? 4500 : 3000;
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToastState((cur) => (cur && cur.id === toastId ? null : cur));
      }, durationMs);
    },
    [computeToastTopOffset]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const refreshData = useCallback(() => {
    setSite(getSite());
    setHome(getHome());
    setPlans(getPlans());
    setTheme(getTheme());
    setDataVersion((v) => v + 1);
  }, []);

  const initialSyncDoneRef = useRef(false);
  const [initialSyncDone, setInitialSyncDone] = useState(false);

  const applyGuardedRoute = useCallback(
    (pathname: string, search: string, options: { isInitial?: boolean; replaceUrl?: boolean } = {}) => {
      const parsed = parsePathRoute(pathname);
      if (leaveAdminHostIfNeeded(parsed, search)) return;
      if (parsed.page === 'menu' && isMenuRouteOnActiveSubdomain(parsed.restaurantId, subdomainRestaurantId)) {
        if (typeof window !== 'undefined') window.__MENUPLUS_NOT_FOUND__ = false;
        const rootUrl = `/${search || ''}`;
        if (typeof window !== 'undefined' && `${window.location.pathname}${window.location.search}` !== rootUrl) {
          window.history.replaceState(null, '', rootUrl);
        }
        setRouteIfChanged({ page: 'home', path: '/' });
        if (!options.isInitial) {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
        return;
      }
      if (options.isInitial && typeof window !== 'undefined' && window.__MENUPLUS_NOT_FOUND__) {
        setRouteIfChanged({ page: 'not_found', path: pathname || '/' });
        return;
      }
      if (parsed.page === 'not_found') {
        setRouteIfChanged(parsed);
        return;
      }
      const curSession = getSession();

      if (
        options.isInitial &&
        !initialSyncDoneRef.current &&
        !curSession &&
        (parsed.page === 'admin' || parsed.page === 'dashboard' || parsed.page === 'onboard')
      ) {
        return;
      }

      // An admin opening a store dashboard arrives here from admin.menuplus.io: the session cached on this
      // domain can be stale (no store selected), so wait for the server session before redirecting anywhere.
      if (
        options.isInitial &&
        !initialSyncDoneRef.current &&
        curSession?.admin &&
        (parsed.page === 'dashboard' || parsed.page === 'onboard')
      ) {
        return;
      }

      // PWA standalone launch: send user directly into dashboard (preserving last active branch)
      const isPwaSource =
        typeof window !== 'undefined' &&
        (isRunningStandalone() || new URLSearchParams(search || '').get('source') === 'pwa');

      if (parsed.page === 'home' && !parsed.scrollSection && !parsed.infoPage && !window.__MENUPLUS_SUBDOMAIN__ && isPwaSource) {
        if (curSession?.admin && curSession.menuLoggedOut && !curSession.rid) {
          if (leaveAdminHostIfNeeded(adminHomeRoute(), '')) return;
    window.history.replaceState(null, '', getAdminTabPath('home'));
          setRouteIfChanged(adminHomeRoute());
          return;
        }
        if (curSession?.rid) {
          const rid = curSession.rid;
          const curR = rid === 'demo' ? ({ done: 1 } as Restaurant) : getItem<Restaurant>(`restaurants/${rid}`);
          if (curR && curR.done === 1) {
            let savedBranch = '';
            try {
              savedBranch = window.localStorage.getItem(`mp_active_branch_${rid}`) || '';
            } catch {
              // ignore storage errors
            }
            const validBranch =
              savedBranch &&
              savedBranch !== rid &&
              getItem<Restaurant>(`restaurants/${savedBranch}`)?.parentRid === rid
                ? savedBranch
                : undefined;
            const targetDashRid = validBranch || rid;
            const dashPath = getDashboardTabPath('home', validBranch, getSlugForRestaurantId(targetDashRid));
            window.history.replaceState(null, '', dashPath);
            setRouteIfChanged(parsePathRoute(dashPath));
            return;
          }
          window.history.replaceState(null, '', '/onboard');
          setRouteIfChanged({ page: 'onboard', path: '/onboard' });
          return;
        }
        try {
          window.sessionStorage.setItem('mp_post_login_path', '/dashboard/home');
        } catch {
          // ignore storage errors
        }
        window.history.replaceState(null, '', '/login');
        setRouteIfChanged({ page: 'login', path: '/login' });
        return;
      }

      // Redirect already-authenticated users away from login/signup
      if ((parsed.page === 'login' || parsed.page === 'signup') && (curSession?.rid || curSession?.admin)) {
        let targetDashUrl = '';
        try {
          const pending = window.sessionStorage.getItem('mp_post_login_path') || '';
          if (pending && isDashboardPath(pending)) {
            window.sessionStorage.removeItem('mp_post_login_path');
            targetDashUrl = pending;
          }
        } catch {
          // ignore storage errors
        }
        if (curSession.admin && (!curSession.rid || curSession.menuLoggedOut) && !targetDashUrl) {
          if (leaveAdminHostIfNeeded(adminHomeRoute(), '')) return;
    window.history.replaceState(null, '', getAdminTabPath('home'));
          setRouteIfChanged(adminHomeRoute());
          return;
        }
        const rid = (curSession.rid || curSession.personalRid || '') as string;
        if (curSession.admin && !rid) {
          if (leaveAdminHostIfNeeded(adminHomeRoute(), '')) return;
    window.history.replaceState(null, '', getAdminTabPath('home'));
          setRouteIfChanged(adminHomeRoute());
          return;
        }
        const curR = rid === 'demo' ? ({ done: 1 } as Restaurant) : getItem<Restaurant>(`restaurants/${rid}`);
        if (!curSession.admin && (!curR || curR.done !== 1) && !targetDashUrl) {
          window.history.replaceState(null, '', '/onboard');
          setRouteIfChanged({ page: 'onboard', path: '/onboard' });
          return;
        }
        if (!targetDashUrl) {
          let savedBranch = '';
          try {
            savedBranch = window.localStorage.getItem(`mp_active_branch_${rid}`) || '';
          } catch {
            // ignore storage errors
          }
          const validBranch =
            savedBranch &&
            savedBranch !== rid &&
            getItem<Restaurant>(`restaurants/${savedBranch}`)?.parentRid === rid
              ? savedBranch
              : undefined;
          const targetDashRid = validBranch || rid;
          targetDashUrl = getDashboardTabPath('home', validBranch, getSlugForRestaurantId(targetDashRid));
        }
        const targetParsed = parsePathRoute(targetDashUrl);
        window.history.replaceState(null, '', targetDashUrl);
        if (targetParsed.page === 'dashboard') {
          setRouteIfChanged(targetParsed);
        } else {
          const fallbackPath = getDashboardTabPath('home', undefined, getSlugForRestaurantId(rid));
          window.history.replaceState(null, '', fallbackPath);
          setRouteIfChanged(parsePathRoute(fallbackPath));
        }
        return;
      }

      // Guard dashboard & onboard routes
      if ((parsed.page === 'dashboard' || parsed.page === 'onboard') && !curSession?.rid && !curSession?.admin) {
        if (parsed.page === 'dashboard' && isPwaSource) {
          try {
            window.sessionStorage.setItem('mp_post_login_path', `${parsed.path}${search || ''}`);
          } catch {
            // ignore storage errors
          }
          window.history.replaceState(null, '', '/login');
          setRouteIfChanged({ page: 'login', path: '/login' });
          return;
        }
        setRouteIfChanged({ page: 'not_found', path: parsed.path });
        return;
      }

      if (
        (parsed.page === 'dashboard' || parsed.page === 'onboard') &&
        curSession?.admin &&
        !(parsed.page === 'dashboard' && parsed.menuSlug) &&
        ((curSession.menuLoggedOut && !curSession.rid) || (!curSession.rid && !curSession.personalRid))
      ) {
        if (leaveAdminHostIfNeeded(adminHomeRoute(), '')) return;
    window.history.replaceState(null, '', getAdminTabPath('home'));
        setRouteIfChanged(adminHomeRoute());
        return;
      }

      if (parsed.page === 'dashboard' && curSession?.admin && initialSyncDoneRef.current) {
        if (parsed.menuSlug) {
          const slugTarget = resolveRestaurantByIdOrSlug(parsed.menuSlug);
          if (!slugTarget || Boolean((slugTarget as { deleted?: boolean }).deleted)) {
            setRouteIfChanged({ page: 'not_found', path: parsed.path });
            return;
          }
        }
        if (parsed.branchId) {
          const branchTarget =
            parsed.branchId === 'demo'
              ? ({ id: 'demo' } as Restaurant)
              : getItem<Restaurant>(`restaurants/${parsed.branchId}`);
          if (!branchTarget || Boolean((branchTarget as { deleted?: boolean }).deleted)) {
            setRouteIfChanged({ page: 'not_found', path: parsed.path });
            return;
          }
        }
      }

      if (parsed.page === 'dashboard' && !curSession?.admin) {
        const slugTargetRest = parsed.menuSlug ? resolveRestaurantByIdOrSlug(parsed.menuSlug) : undefined;
        const rid = (slugTargetRest?.id || curSession?.rid) as string;
        if (!curSession?.rid) {
          if (isPwaSource) {
            try {
              window.sessionStorage.setItem('mp_post_login_path', `${parsed.path}${search || ''}`);
            } catch {
              // ignore storage errors
            }
            window.history.replaceState(null, '', '/login');
            setRouteIfChanged({ page: 'login', path: '/login' });
            return;
          }
          setRouteIfChanged({ page: 'not_found', path: parsed.path });
          return;
        }
        if (initialSyncDoneRef.current) {
          if (parsed.menuSlug) {
            if (
              !slugTargetRest ||
              Boolean((slugTargetRest as { deleted?: boolean }).deleted) ||
              !isPartnerOwnedRestaurant(curSession, slugTargetRest.id)
            ) {
              setRouteIfChanged({ page: 'not_found', path: parsed.path });
              return;
            }
          }
          if (parsed.branchId) {
            const branchRest =
              parsed.branchId === 'demo'
                ? ({ id: 'demo' } as Restaurant)
                : getItem<Restaurant>(`restaurants/${parsed.branchId}`);
            if (
              !branchRest ||
              Boolean((branchRest as { deleted?: boolean }).deleted) ||
              !isPartnerOwnedRestaurant(curSession, parsed.branchId)
            ) {
              setRouteIfChanged({ page: 'not_found', path: parsed.path });
              return;
            }
          }
        }
        if (rid && rid !== 'demo') {
          const curR = getItem<Restaurant>(`restaurants/${rid}`);
          if (curR && curR.done !== 1) {
            showToast('يجب إكمال معلومات وإعداد متجرك أولاً لتفعيل لوحة التحكم 🚀');
            window.history.replaceState(null, '', '/onboard');
            setRouteIfChanged({ page: 'onboard', path: '/onboard' });
            return;
          }
          if (!curR && initialSyncDoneRef.current && !parsed.menuSlug) {
            showToast('يجب إكمال معلومات وإعداد متجرك أولاً لتفعيل لوحة التحكم 🚀');
            window.history.replaceState(null, '', '/onboard');
            setRouteIfChanged({ page: 'onboard', path: '/onboard' });
            return;
          }
        }
      }

      if (parsed.page === 'dashboard' && !parsed.menuSlug) {
        const targetRid = parsed.branchId || curSession?.rid;
        const knownSlug = getSlugForRestaurantId(targetRid);
        if (knownSlug) {
          const slugPath = getDashboardTabPath(parsed.tab, undefined, knownSlug);
          const slugParsed = parsePathRoute(slugPath);
          const slugFull = `${slugPath}${search || ''}`;
          if (`${window.location.pathname}${window.location.search}` !== slugFull) {
            window.history.replaceState(null, '', slugFull);
          }
          setRouteIfChanged(slugParsed);
          if (!options.isInitial) {
            window.scrollTo({ top: 0, behavior: 'auto' });
            void fetchDashboardBootstrapFast({ slug: knownSlug, rid: targetRid, onlyIfChanged: true }).then((res) => {
              if (!mountedRef.current) return;
              if (res.forbidden) {
                setRouteIfChanged({ page: 'not_found', path: slugPath });
                return;
              }
              if (res.ok && !res.unchanged) refreshData();
            });
          }
          return;
        }
      }

      if (parsed.page === 'admin') {
        if (!curSession) {
          // Signed out on the admin panel: show the sign-in page, not «الصفحة غير متوفرة».
          window.history.replaceState(null, '', '/login');
          setRouteIfChanged({ page: 'login', path: '/login' });
          return;
        }
        if (!curSession.admin || !canClientSessionAccessAdminTab(curSession, parsed.tab)) {
          setRouteIfChanged({ page: 'not_found', path: parsed.path });
          return;
        }
      }

      if (parsed.page === 'menu') {
        const matched = resolveRestaurantByIdOrSlug(parsed.restaurantId);
        const isMissingOrDeleted = !matched || Boolean((matched as { deleted?: boolean }).deleted);
        if (isMissingOrDeleted) {
          if (initialSyncDoneRef.current) {
            setRouteIfChanged({ page: 'not_found', path: parsed.path });
            return;
          }
        } else if (!parsed.isSlug) {
          const canonicalSlug = matched.slug || (matched.id === 'demo' ? 'cap' : matched.id);
          const targetPath = `/${canonicalSlug}`;
          const targetFull = `${targetPath}${search || ''}`;
          window.history.replaceState(null, '', targetFull);
          setRouteIfChanged({ page: 'menu', restaurantId: canonicalSlug, isSlug: true, path: targetPath });
          if (!options.isInitial) {
            window.scrollTo({ top: 0, behavior: 'auto' });
            void fetchPublicMenuFast(canonicalSlug, { bypassTtl: true }).then((r) => {
              if (r.ok && !r.unchanged && mountedRef.current) refreshData();
            });
          }
          return;
        }
      }

      if (options.replaceUrl) {
        const canonical = `${parsed.path}${search || ''}`;
        const currentFull = `${window.location.pathname}${window.location.search}`;
        if (currentFull !== canonical) {
          window.history.replaceState(null, '', canonical);
        }
      }

      setRouteIfChanged(parsed);

      if (parsed.page === 'home' && parsed.scrollSection) {
        const sectionId = parsed.scrollSection;
        if (!options.isInitial) {
          void fetchPublicHomeFast({ onlyIfChanged: true }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        }
        setTimeout(() => {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }, 80);
        return;
      }

      if (!options.isInitial) {
        window.scrollTo({ top: 0, behavior: 'auto' });
        if (parsed.page === 'menu') {
          void fetchPublicMenuFast(parsed.restaurantId, { bypassTtl: true }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        } else if (parsed.page === 'dashboard') {
          void fetchDashboardBootstrapFast({
            slug: parsed.menuSlug,
            rid: parsed.branchId,
            onlyIfChanged: true,
          }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        } else if (
          parsed.page === 'home' ||
          parsed.page === 'login' ||
          parsed.page === 'forgot'
        ) {
          void fetchPublicHomeFast({ onlyIfChanged: true }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        } else {
          void syncFromServer().then((ok) => {
            if (ok && mountedRef.current) refreshData();
          });
        }
      }
    },
    [refreshData, setRouteIfChanged, showToast, subdomainRestaurantId]
  );

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;

    const initParsed = parsePathRoute(window.location.pathname);
    const subRestId = window.__MENUPLUS_SUBDOMAIN__?.restaurantId;
    const initialClientHostSub = window.__MENUPLUS_SUBDOMAIN__?.subdomain || detectClientSubdomain(getSite());

    const isInitialNotFound = Boolean(window.__MENUPLUS_NOT_FOUND__) || initParsed.page === 'not_found';

    // Preload the active lazy page chunk immediately in parallel with network bootstrap
    if (isInitialNotFound) {
      // Keep 404 view lightweight
    } else if (initParsed.page === 'dashboard') {
      void import('./pages/dashboard');
    } else if (initParsed.page === 'admin') {
      void import('./pages/Admin');
    } else if (initParsed.page === 'login' || initParsed.page === 'signup' || initParsed.page === 'forgot') {
      void import('./pages/Login');
    } else if (initParsed.page === 'onboard') {
      void import('./pages/Onboard');
    } else if (initParsed.page === 'menu' || subRestId || initialClientHostSub) {
      void import('./pages/CustomerMenu');
    } else {
      void import('./pages/Home');
    }

    const bootstrapInitialData = async () => {
      if (isInitialNotFound) {
        await Promise.all([
          fetchAuthMe().catch(() => null),
          seedInitialData({ skipSession: true }).catch(() => {}),
        ]);
        return;
      }

      if (subRestId || initialClientHostSub || initParsed.page === 'menu') {
        let targetLookup = subRestId || (initParsed.page === 'menu' ? initParsed.restaurantId : '');
        if (!targetLookup && initialClientHostSub) {
          try {
            const res = await fetch(
              `/api/resolve-subdomain?subdomain=${encodeURIComponent(initialClientHostSub)}`,
              { cache: 'no-store' }
            );
            const data = (await res.json().catch(() => ({}))) as {
              found?: boolean;
              restaurantId?: string;
            };
            if (res.ok && data.found && data.restaurantId) {
              targetLookup = data.restaurantId;
              if (mountedRef.current) {
                setSubdomainRestaurantId(data.restaurantId);
              }
            } else {
              targetLookup = initialClientHostSub;
            }
          } catch {
            targetLookup = initialClientHostSub;
          }
        }
        const [menuRes] = await Promise.all([
          targetLookup ? fetchPublicMenuFast(targetLookup, { bypassTtl: true }) : Promise.resolve({ ok: false }),
          fetchAuthMe().catch(() => null),
        ]);
        if (!menuRes.ok) {
          await seedInitialData({ skipSession: true }).catch(() => {});
        }
        return;
      }

      if (initParsed.page === 'dashboard') {
        const [, bootRes] = await Promise.all([
          fetchAuthMe().catch(() => null),
          fetchDashboardBootstrapFast({
            slug: initParsed.menuSlug,
            rid: initParsed.branchId,
            onlyIfChanged: true,
          }),
        ]);
        if (bootRes.forbidden) {
          if (typeof window !== 'undefined') window.__MENUPLUS_NOT_FOUND__ = true;
        } else if (bootRes.ok && bootRes.targetRid && initParsed.menuSlug) {
          const curSes = getSession();
          if (curSes && curSes.rid !== bootRes.targetRid) {
            await switchMenuWithServer({ rid: bootRes.targetRid, slug: initParsed.menuSlug }).catch(() => null);
          }
        } else if (!bootRes.ok && !bootRes.unauthorized) {
          await seedInitialData({ skipSession: true }).catch(() => {});
        }
        return;
      }

      if (
        initParsed.page === 'home' ||
        initParsed.page === 'login' ||
        initParsed.page === 'signup' ||
        initParsed.page === 'forgot'
      ) {
        const [, homeRes] = await Promise.all([
          fetchAuthMe().catch(() => null),
          fetchPublicHomeFast().catch(() => ({ ok: false })),
        ]);
        if (!homeRes.ok || !getSite()?.n) {
          await seedInitialData({ skipSession: true }).catch(() => {});
        }
        return;
      }

      await Promise.all([
        fetchAuthMe().catch(() => null),
        seedInitialData({ skipSession: true }).catch(() => {}),
      ]);
    };

    void bootstrapInitialData().then(() => {
      if (!mountedRef.current) return;
      const curSite = getSite();
      setSessionState(getSession());
      refreshData();
      applyScopedTheme(window.location.pathname);
      const hostSub = window.__MENUPLUS_SUBDOMAIN__?.subdomain || detectClientSubdomain(curSite);
      if (hostSub) {
        const matched = window.__MENUPLUS_SUBDOMAIN__?.restaurantId
          ? { id: window.__MENUPLUS_SUBDOMAIN__.restaurantId }
          : resolveRestaurantByIdOrSlug(hostSub);
        if (matched?.id) {
          setSubdomainRestaurantId(matched.id);
        }
      }

      if (!mountedRef.current) return;
      initialSyncDoneRef.current = true;
      setInitialSyncDone(true);
      applyGuardedRoute(window.location.pathname, window.location.search, { isInitial: true, replaceUrl: true });
    });

    const handleThemeEvent = (e: any) => {
      if (e?.detail) {
        setTheme(e.detail);
      }
    };
    const handleSessionEvent = (e: any) => {
      if (mountedRef.current) {
        setSessionState(e?.detail ?? getSession());
      }
    };
    const handleDbUpdated = () => {
      if (mountedRef.current) refreshData();
    };
    const handlePopState = () => {
      if (typeof window !== 'undefined') window.__MENUPLUS_NOT_FOUND__ = false;
      applyGuardedRoute(window.location.pathname, window.location.search, { isInitial: false });
    };

    window.addEventListener('menuplus_theme_changed', handleThemeEvent);
    window.addEventListener('menuplus_session_changed', handleSessionEvent);
    window.addEventListener('menuplus_db_updated', handleDbUpdated);
    window.addEventListener('popstate', handlePopState);

    applyGuardedRoute(window.location.pathname, window.location.search, { isInitial: true, replaceUrl: true });

    return () => {
      mountedRef.current = false;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('menuplus_theme_changed', handleThemeEvent);
      window.removeEventListener('menuplus_session_changed', handleSessionEvent);
      window.removeEventListener('menuplus_db_updated', handleDbUpdated);
    };
  }, [applyGuardedRoute, refreshData, showToast]);

  const activeDashboardThemeMode =
    route.page === 'dashboard' && session?.rid
      ? getItem<Restaurant>(`restaurants/${session.rid}`)?.dashboardThemeMode
      : undefined;

  const activeOwnerRid = session?.rid
    ? session.rid
    : session?.admin && !session?.menuLoggedOut
    ? session.personalRid || ''
    : '';

  useEffect(() => {
    const handleUnlock = () => unlockBellAudio();
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('keydown', handleUnlock, { passive: true });
    window.addEventListener('touchstart', handleUnlock, { passive: true });
    window.addEventListener('click', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('keydown', handleUnlock);
      window.removeEventListener('touchstart', handleUnlock);
      window.removeEventListener('click', handleUnlock);
    };
  }, []);

  // Answer the service worker's "what is this window showing?" (decides sound/silent).
  useEffect(() => {
    installPushClientResponder();
  }, []);

  const isPublicMenuRoute = route.page === 'menu' || Boolean(subdomainRestaurantId && route.page === 'home');
  useEffect(() => {
    if (route.page === 'dashboard') return; // the dashboard reports itself
    if (route.page === 'admin') {
      setPushClientContext({ ctx: 'admin' });
    } else if (isPublicMenuRoute) {
      setPushClientContext({ ctx: 'menu', owner: Boolean(activeOwnerRid) });
    } else {
      setPushClientContext({ ctx: 'other' });
    }
  }, [route.page, isPublicMenuRoute, activeOwnerRid]);

  // Owner looking at a public menu: the service worker asks this page to ring.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'MENUPLUS_PLAY_ORDER_BELL') return;
      // The bell rings only inside that menu's dashboard (which plays its own).
      if (event.data?.type === 'MENUPLUS_PLAY_ORDER_BELL') return;
      const rid = String(event.data.rid || '');
      const rest = rid ? getItem<Restaurant>(`restaurants/${rid}`) : null;
      const bell = buildDefaultAddons(rest || undefined).audioBell;
      if (bell?.mutedByUser || bell?.enabled === false) return;
      playBellTone(bell?.tone || 'bell');
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  useEffect(() => {
    if (!activeOwnerRid || route.page === 'dashboard') return;
    let active = true;
    let lastWakeCheckAt = 0;

    // Only menus whose dashboard was opened on this device (falls back to the owner's own menu).
    const collectTargetRids = (): string[] => {
      const opened = getLocalPushRids();
      return opened.length > 0 ? opened : [activeOwnerRid];
    };

    const evaluateNow = () => {
      if (!active || !initialSyncDoneRef.current) return;
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
      for (const targetRid of collectTargetRids()) {
        const pushActive = isPushActiveForRid(targetRid);
        // With server push active, the service worker already notifies (and asks
        // this page to ring on a public menu). Without it, notify locally:
        // public menu → sound + notification; any other page → silent notification.
        // In-page toast and sound belong to that menu's own dashboard only (the
        // home page, admin panel and public menus stay quiet); the phone's own
        // notification still arrives.
        checkAndNotifyPendingOrders(targetRid, showToast, {
          sound: false,
          toast: false,
          popup: false,
          osNotification: !pushActive,
          osSilent: !isPublicMenuRoute,
        });
      }
    };

    const pollServerOrders = async (forceFetch = false) => {
      if (!active) return;
      try {
        const res = await fetchDashboardBootstrapFast({
          rid: activeOwnerRid,
          ...(forceFetch ? { force: true } : { onlyIfChanged: true, bypassTtl: true }),
        });
        if (res.ok && active && mountedRef.current) {
          evaluateNow();
        }
      } catch {
        // ignore transient background poll errors
      }
    };

    const handleDbOrStorage = () => {
      evaluateNow();
    };

    const handleWake = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastWakeCheckAt < 15_000) return;
      lastWakeCheckAt = now;
      void pollServerOrders(true);
    };

    const handleSwPushMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === 'MENUPLUS_NEW_ORDER_PUSH') {
        void pollServerOrders(true);
      }
    };

    // Immediate evaluation & initial server check on any open page (PC or mobile)
    evaluateNow();
    void pollServerOrders(false);

    const unsubscribeRealtime = subscribeServerRealtime({
      scope: 'dashboard',
      rid: activeOwnerRid,
      onUpdate: () => {
        if (active) void pollServerOrders(true);
      },
    });

    const fallbackTimer = window.setInterval(() => {
      void pollServerOrders(false);
    }, 30_000);

    window.addEventListener('menuplus_db_updated', handleDbOrStorage);
    window.addEventListener('storage', handleDbOrStorage);
    window.addEventListener('focus', handleWake);
    document.addEventListener('visibilitychange', handleWake);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwPushMessage);
    }

    return () => {
      active = false;
      unsubscribeRealtime();
      window.clearInterval(fallbackTimer);
      window.removeEventListener('menuplus_db_updated', handleDbOrStorage);
      window.removeEventListener('storage', handleDbOrStorage);
      window.removeEventListener('focus', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwPushMessage);
      }
    };
  }, [activeOwnerRid, route.page, isPublicMenuRoute, showToast]);

  useEffect(() => {
    const isLandingHome = !subdomainRestaurantId && route.page === 'home';
    if (!isLandingHome && typeof document !== 'undefined') {
      document.documentElement.dir = 'rtl';
      document.documentElement.lang = 'ar';
    }
    const isStorefront = route.page === 'menu' || Boolean(subdomainRestaurantId && route.page === 'home');
    if (isStorefront) {
      applyPlatformTypography(getTheme());
      return;
    }
    applyScopedTheme(window.location.pathname);
    syncDashboardMotionFromSite(site, window.location.pathname);

    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSchemeChange = () => {
      applyScopedTheme(window.location.pathname);
      setDataVersion((v) => v + 1);
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleSchemeChange);
      return () => mq.removeEventListener('change', handleSchemeChange);
    }
    mq.addListener(handleSchemeChange);
    return () => mq.removeListener(handleSchemeChange);
  }, [
    route.page,
    route.path,
    subdomainRestaurantId,
    site.homeThemeMode,
    site.adminThemeMode,
    site.dashboardThemeMode,
    site.adminBackdrop,
    site.dashboardBackdrop,
    site.motionConfig,
    session?.rid,
    activeDashboardThemeMode,
    theme.font,
    theme.typography,
  ]);

  const handleNavigate = useCallback(
    (target: string) => {
      if (typeof window !== 'undefined') window.__MENUPLUS_NOT_FOUND__ = false;
      const normalized = normalizeRouteTarget(target);
      const [nextPathname, nextQuery] = normalized.split('?');
      const parsed = parsePathRoute(nextPathname);
      if (leaveAdminHostIfNeeded(parsed, nextQuery ? `?${nextQuery}` : '')) return;
      if (parsed.page === 'menu' && isMenuRouteOnActiveSubdomain(parsed.restaurantId, subdomainRestaurantId)) {
        const rootUrl = `/${nextQuery ? `?${nextQuery}` : ''}`;
        const currentFull = `${window.location.pathname}${window.location.search}`;
        if (currentFull !== rootUrl) {
          window.history.pushState(null, '', rootUrl);
        }
        applyGuardedRoute('/', nextQuery ? `?${nextQuery}` : '', { isInitial: false });
        return;
      }
      const curSession = getSession();
      const nextUrl = `${parsed.path}${nextQuery ? `?${nextQuery}` : ''}`;

      if ((parsed.page === 'dashboard' || parsed.page === 'onboard') && !curSession?.rid && !curSession?.admin) {
        window.history.pushState(null, '', nextUrl);
        setRouteIfChanged({ page: 'not_found', path: parsed.path });
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }

      if (
        (parsed.page === 'dashboard' || parsed.page === 'onboard') &&
        curSession?.admin &&
        !(parsed.page === 'dashboard' && parsed.menuSlug) &&
        ((curSession.menuLoggedOut && !curSession.rid) || (!curSession.rid && !curSession.personalRid))
      ) {
        if (leaveAdminHostIfNeeded(adminHomeRoute(), '')) return;
        window.history.pushState(null, '', getAdminTabPath('home'));
        setRouteIfChanged(adminHomeRoute());
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }

      // Strictly forbid accessing dashboard if store setup is incomplete or unauthorized
      if (parsed.page === 'dashboard' && !curSession?.admin) {
        const slugTargetRest = parsed.menuSlug ? resolveRestaurantByIdOrSlug(parsed.menuSlug) : undefined;
        const rid = slugTargetRest?.id || curSession?.rid;
        if (!curSession?.rid) {
          window.history.pushState(null, '', nextUrl);
          setRouteIfChanged({ page: 'not_found', path: parsed.path });
          window.scrollTo({ top: 0, behavior: 'auto' });
          return;
        }
        if (parsed.menuSlug && (!slugTargetRest || !isPartnerOwnedRestaurant(curSession, slugTargetRest.id))) {
          window.history.pushState(null, '', nextUrl);
          setRouteIfChanged({ page: 'not_found', path: parsed.path });
          window.scrollTo({ top: 0, behavior: 'auto' });
          return;
        }
        if (rid && rid !== 'demo') {
          const curR = getItem<Restaurant>(`restaurants/${rid}`);
          if (curR && curR.done !== 1) {
            showToast('يجب إكمال معلومات وإعداد متجرك أولاً لتفعيل لوحة التحكم 🚀');
            window.history.pushState(null, '', '/onboard');
            setRouteIfChanged({ page: 'onboard', path: '/onboard' });
            window.scrollTo({ top: 0, behavior: 'auto' });
            return;
          }
        }
      }

      if (parsed.page === 'admin') {
        if (!curSession) {
          window.history.pushState(null, '', '/login');
          setRouteIfChanged({ page: 'login', path: '/login' });
          window.scrollTo({ top: 0, behavior: 'auto' });
          return;
        }
        if (!curSession.admin || !canClientSessionAccessAdminTab(curSession, parsed.tab)) {
          window.history.pushState(null, '', nextUrl);
          setRouteIfChanged({ page: 'not_found', path: parsed.path });
          window.scrollTo({ top: 0, behavior: 'auto' });
          return;
        }
      }

      const currentFull = `${window.location.pathname}${window.location.search}`;

      if (currentFull === nextUrl) {
        if (parsed.page === 'home' && parsed.scrollSection) {
          document.getElementById(parsed.scrollSection)?.scrollIntoView({ behavior: 'smooth' });
        } else {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
        if (parsed.page === 'menu') {
          void fetchPublicMenuFast(parsed.restaurantId, { onlyIfChanged: true }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        } else if (parsed.page === 'dashboard') {
          void fetchDashboardBootstrapFast({
            slug: parsed.menuSlug,
            rid: parsed.branchId,
            onlyIfChanged: true,
          }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        } else if (
          parsed.page === 'home' ||
          parsed.page === 'login' ||
          parsed.page === 'signup' ||
          parsed.page === 'forgot'
        ) {
          void fetchPublicHomeFast({ onlyIfChanged: true }).then((r) => {
            if (r.ok && !r.unchanged && mountedRef.current) refreshData();
          });
        } else {
          void syncFromServer().then((ok) => {
            if (ok && mountedRef.current) refreshData();
          });
        }
        return;
      }

      window.history.pushState(null, '', nextUrl);
      applyGuardedRoute(parsed.path, nextQuery ? `?${nextQuery}` : '', { isInitial: false });
    },
    [applyGuardedRoute, refreshData, setRouteIfChanged, showToast, subdomainRestaurantId]
  );

  useEffect(() => {
    const onOpenOrders = (event: Event) => {
      const detail = (event as CustomEvent<{ rid?: string; url?: string }>).detail;
      const targetUrl = detail?.url || '/dashboard/orders';
      handleNavigate(targetUrl);
    };
    const onSwNavigate = (event: MessageEvent) => {
      if (event.data && event.data.type === 'MENUPLUS_NAVIGATE_ORDERS') {
        const targetUrl = String(event.data.url || '/dashboard/orders').trim() || '/dashboard/orders';
        handleNavigate(targetUrl);
      }
    };
    window.addEventListener('menuplus_open_orders', onOpenOrders);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwNavigate);
    }
    return () => {
      window.removeEventListener('menuplus_open_orders', onOpenOrders);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwNavigate);
      }
    };
  }, [handleNavigate]);

  const handleLogout = useCallback(async (forceFull = true) => {
    const cur = getSession();
    const shouldPartialMenuLogout = Boolean(!forceFull && cur?.admin && !cur.menuLoggedOut);
    if (shouldPartialMenuLogout) {
      const result = await logoutFromServer('menu');
      setSessionState(result.session);
      if (typeof window !== 'undefined') {
        if (window.location.pathname === '/') {
          window.location.reload();
        } else {
          window.location.href = '/';
        }
      }
      return;
    }

    await logoutFromServer('all');
    setSessionState(null);
    if (isAdminHost()) {
      window.location.href = '/login';
      return;
    }
    if (typeof window !== 'undefined') {
      if (window.location.pathname === '/') {
        window.location.reload();
      } else {
        window.location.href = '/';
      }
    }
  }, []);


  useEffect(() => {
    if (typeof document === 'undefined' || route.page === 'dashboard') return;
    const manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (manifestLink && manifestLink.getAttribute('href') !== '/manifest.webmanifest') {
      manifestLink.setAttribute('href', '/manifest.webmanifest');
    }
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle && appleTitle.getAttribute('content') !== 'Menu Plus') {
      appleTitle.setAttribute('content', 'Menu Plus');
    }
    const appleTouchLinks = document.querySelectorAll('link[rel="apple-touch-icon"]');
    appleTouchLinks.forEach((el) => {
      const linkEl = el as HTMLLinkElement;
      linkEl.setAttribute('sizes', '180x180');
      if (linkEl.getAttribute('href') !== '/apple-touch-icon.png?v=2') {
        linkEl.setAttribute('href', '/apple-touch-icon.png?v=2');
      }
    });
    const iconLinks = document.querySelectorAll('link[rel="icon"]');
    iconLinks.forEach((el, idx) => {
      const linkEl = el as HTMLLinkElement;
      const defaultHref = idx === 0 ? '/assets/aistudio/icon_f95f5a07.png?v=2' : '/pwa-192x192.png?v=2';
      linkEl.setAttribute('type', 'image/png');
      linkEl.setAttribute('sizes', idx === 0 ? '300x300' : '192x192');
      if (linkEl.getAttribute('href') !== defaultHref) {
        linkEl.setAttribute('href', defaultHref);
      }
    });
  }, [route.page]);

  useEffect(() => {
    if (!initialSyncDone) return;
    const isMenuRoute =
      route.page === 'menu' || Boolean(subdomainRestaurantId && route.page === 'home');
    const isSiteRoute = !subdomainRestaurantId && route.page === 'home';
    if (isMenuRoute) {
      trackPublicVisit('menu');
    } else if (isSiteRoute) {
      trackPublicVisit('site');
    }
  }, [initialSyncDone, route, subdomainRestaurantId]);

  const dashboardSession = useMemo(() => {
    if (!session) return null;
    if (session.rid) return session;
    const fallbackRid = session.personalRid || 'demo';
    return { ...session, personalRid: fallbackRid, rid: fallbackRid };
  }, [session]);

  // One click signs out completely (admins too): the old first click only left the menu.
  const handleDashboardLogout = useCallback(() => {
    void handleLogout(true);
  }, [handleLogout]);

  const handleAdminLogout = useCallback(() => {
    void handleLogout(true);
  }, [handleLogout]);

  const handleAuthLoginSuccess = useCallback(
    (newSes: Session) => {
      setSessionState(newSes);
      showToast('مرحباً بك!');
    },
    [showToast]
  );

  // Unknown sub-path under a store link → that store renders its own 404 (generic page otherwise).
  const storeNotFoundTarget = useMemo(() => {
    if (route.page !== 'not_found' || isAdminHost()) return '';
    if (subdomainRestaurantId) return subdomainRestaurantId;
    return getStoreNotFoundSlug(window.location.pathname);
  }, [route, subdomainRestaurantId]);

  const resolvedMenuTargetId = useMemo(() => {
    if (route.page !== 'menu') return '';
    return resolveRestaurantByIdOrSlug(route.restaurantId)?.id || route.restaurantId;
  }, [route, dataVersion]);

  // Old path link (menuplus.io/cap) of a menu with an active special link → open the new link.
  // The server does the same for direct visits; this covers in-app navigation.
  useEffect(() => {
    if (route.page !== 'menu' || !resolvedMenuTargetId || subdomainRestaurantId) return;
    if (typeof window === 'undefined') return;
    const base = getSubdomainBaseDomain(site).replace(/^www\./, '');
    const host = window.location.hostname.toLowerCase();
    if (host !== base && host !== `www.${base}`) return;
    const rest = getItem<Restaurant>(`restaurants/${resolvedMenuTargetId}`);
    if (!rest || rest.subdomainCustom !== true || rest.subdomainStatus !== 'active') return;
    const sub = sanitizeSlug(String(rest.subdomain || ''));
    if (!sub) return;
    window.location.replace(`https://${sub}.${base}/${window.location.search}`);
  }, [route.page, resolvedMenuTargetId, subdomainRestaurantId, site, dataVersion]);

  return (
    <div className="min-h-screen">
      <OfflineIndicator />
      {/* Toast popup */}
      {toastState && (
        <div
          key={toastState.id}
          className="toast is-top"
          style={toastState.topOffset !== null ? { top: `${toastState.topOffset}px` } : undefined}
          dir="rtl"
          role="status"
          aria-live="polite"
        >
          <span className="toast-text">{toastState.text}</span>
          {!toastState.isError && (
            <span className="toast-check" aria-hidden="true">
              <Check size={10} strokeWidth={3} />
            </span>
          )}
        </div>
      )}

      <Suspense fallback={<RouteSuspenseFallback />}>
        {/* Subdomain storefront takes precedence on <storename>.menuplus.io/ */}
        {subdomainRestaurantId && route.page === 'home' && (
          !initialSyncDone && !getItem<Restaurant>(`restaurants/${subdomainRestaurantId}`) ? (
            <RouteSuspenseFallback />
          ) : (
            <PublicMenuView
              restaurantId={subdomainRestaurantId}
              session={session}
              onNavigate={handleNavigate}
              showToast={showToast}
            />
          )
        )}

        {/* Clean Path View Routing */}
        {!subdomainRestaurantId && route.page === 'home' && (
          <HomeView
            home={home}
            site={site}
            plans={plans}
            session={session}
            initialScrollSection={route.scrollSection}
            initialInfoPage={route.infoPage}
            routeLang={route.lang === 'en' ? 'en' : undefined}
            onSelectPlan={setSelectedPlanIndex}
            onNavigate={handleNavigate}
            onLogout={handleLogout}
          />
        )}

        {(route.page === 'login' || route.page === 'signup' || route.page === 'forgot') && (
          <AuthView
            mode={route.page}
            site={site}
            plans={plans}
            selectedPlanIndex={selectedPlanIndex}
            onNavigate={handleNavigate}
            onLoginSuccess={handleAuthLoginSuccess}
          />
        )}

        {route.page === 'onboard' && !initialSyncDone && !session && <RouteSuspenseFallback />}

        {route.page === 'onboard' && session?.rid && (
          <OnboardingView
            restaurantId={session.rid}
            site={site}
            onNavigate={handleNavigate}
            onRefresh={refreshData}
          />
        )}

        {route.page === 'dashboard' && !initialSyncDone && !session && <RouteSuspenseFallback />}

        {route.page === 'dashboard' && dashboardSession && (session?.rid || (session?.admin && (!session?.menuLoggedOut || Boolean(route.menuSlug)))) && (
          <DashboardPage
            session={dashboardSession}
            plans={plans}
            site={site}
            initialSubTab={route.tab}
            initialBranchId={route.branchId}
            initialMenuSlug={route.menuSlug}
            onNavigate={handleNavigate}
            onLogout={handleDashboardLogout}
            onRefresh={refreshData}
            showToast={showToast}
          />
        )}

        {route.page === 'admin' && !initialSyncDone && !session && <RouteSuspenseFallback />}

        {route.page === 'admin' && session?.admin && (
          <AdminView
            session={session}
            site={site}
            home={home}
            plans={plans}
            theme={theme}
            initialSubTab={route.tab}
            onNavigate={handleNavigate}
            onLogout={handleAdminLogout}
            onRefresh={refreshData}
            showToast={showToast}
          />
        )}

        {route.page === 'menu' && (
          !initialSyncDone && !resolveRestaurantByIdOrSlug(route.restaurantId) ? (
            <RouteSuspenseFallback />
          ) : (
            <PublicMenuView
              restaurantId={resolvedMenuTargetId}
              session={session}
              onNavigate={handleNavigate}
              showToast={showToast}
            />
          )
        )}

        {route.page === 'not_found' && (
          storeNotFoundTarget ? (
            <PublicMenuView
              restaurantId={resolveRestaurantByIdOrSlug(storeNotFoundTarget)?.id || storeNotFoundTarget}
              storeNotFound
              session={session}
              onNavigate={handleNavigate}
              showToast={showToast}
            />
          ) : (
            <UnavailablePage site={site} onNavigate={handleNavigate} />
          )
        )}
      </Suspense>
    </div>
  );
}
