/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import React, { Suspense, lazy, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  Eye,
  GitBranch,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageCircle,
  Monitor,
  Moon,
  Save,
  Settings,
  Share2,
  ShoppingBag,
  Store,
  Sun,
  Tags,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { AppLogo } from '../../components/AppLogo';
import { SidebarAccountRow } from '../../components/account/SidebarAccountRow';
import { AjaxConfirmModal } from '../../components/AjaxConfirmModal';
import { OrderArrivalPopup } from '../../components/OrderArrivalPopup';
import { PauseVisibilityModal } from '../../components/PauseVisibilityModal';
import { BranchSwitcherModal } from '../../components/BranchSwitcherModal';
import { NavBackButton } from '../../components/NavBackButton';
import { getNavState, getReturnPoint, goBackToIndex, setReturnPoint, useDialogBackWatch } from '../../utils/navHistory';
import {
  DashboardPWAInstallBanner,
  DashboardPushPermissionBanner,
  DashboardSidebarInstallButton,
} from '../../components/DashboardPWAInstallPrompt';
import { DEFAULT_SITE, getSlugForRestaurantId, impersonateWithServer, setSession } from '../../utils/storage';
import type { Session } from '../../types';
import { getMainSiteUrl, navigateToMainSite, sanitizeSlug } from '../../utils/businessDefaults';
import { getDashboardTabPath } from '../../utils/router';
import { AddEmailPrompt } from '../../components/account/AddEmailPrompt';
import { dashTabMotion } from '../../utils/dashboardMotion';
import {
  DashboardProvider,
  DashboardTab,
  DashboardViewProps,
  useDashboard,
} from './DashboardContext';

const PlanPurchaseModal = lazy(() =>
  import('../../components/PlanPurchaseModal').then((m) => ({ default: m.PlanPurchaseModal }))
);
const ShareMenuModal = lazy(() =>
  import('../../components/ShareMenuModal').then((m) => ({ default: m.ShareMenuModal }))
);
const ReportProblemModal = lazy(() =>
  import('../../components/ReportProblemModal').then((m) => ({ default: m.ReportProblemModal }))
);
const HomePage = lazy(() => import('./HomePage').then((m) => ({ default: m.HomePage })));
const StatsPage = lazy(() => import('./StatsPage').then((m) => ({ default: m.StatsPage })));
const CategoriesPage = lazy(() => import('./CategoriesPage').then((m) => ({ default: m.CategoriesPage })));
const ItemsPage = lazy(() => import('./ItemsPage').then((m) => ({ default: m.ItemsPage })));
const AddonsPage = lazy(() => import('./AddonsPage').then((m) => ({ default: m.AddonsPage })));
const AppearancePage = lazy(() => import('./AppearancePage').then((m) => ({ default: m.AppearancePage })));
const BranchesPage = lazy(() => import('./BranchesPage').then((m) => ({ default: m.BranchesPage })));
const OrdersPage = lazy(() => import('./OrdersPage').then((m) => ({ default: m.OrdersPage })));
const QrPage = lazy(() => import('./QrPage').then((m) => ({ default: m.QrPage })));
const SettingsPage = lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AccountSettings = lazy(() => import('../../components/account/AccountSettings'));

const TAB_PREFETCHERS: Partial<Record<DashboardTab, () => Promise<unknown>>> = {
  home: () => import('./HomePage'),
  cats: () => import('./CategoriesPage'),
  menu: () => import('./ItemsPage'),
  orders: () => import('./OrdersPage'),
  stats: () => import('./StatsPage'),
  appearance: () => import('./AppearancePage'),
  branches: () => import('./BranchesPage'),
  addons: () => import('./AddonsPage'),
  qr: () => import('./QrPage'),
  set: () => import('./SettingsPage'),
};

const TabFallback = () => (
  <div style={{ minHeight: '220px', display: 'grid', placeItems: 'center' }} aria-hidden="true">
    <Loader2 size={24} className="animate-spin" style={{ color: 'var(--brand, #059669)' }} />
  </div>
);

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'color',
  'file',
  'button',
  'submit',
  'reset',
  'hidden',
]);

function isEditableFormField(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.closest('.mp-dash-mobile-dock')) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName === 'INPUT') {
    const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

const MODAL_POPUP_SELECTOR = [
  '[role="dialog"][aria-modal="true"]',
  '.mp-modal-backdrop',
  '.mp-order-modal-overlay',
  '.mp-addon-modal-overlay',
  '.ajax-backdrop',
  '.modal-backdrop',
  '.mp-act-backdrop',
  '.mp-modal-card',
  '.mp-addon-modal-card',
  '.mp-addon-preview-card',
].join(', ');

function hasVisibleModalOrPopup(): boolean {
  if (typeof document === 'undefined') return false;
  const matches = document.querySelectorAll(MODAL_POPUP_SELECTOR);
  for (let i = 0; i < matches.length; i += 1) {
    const el = matches[i] as HTMLElement;
    if (el.closest('[aria-hidden="true"]')) continue;
    if (el.getClientRects().length > 0) return true;
  }
  return false;
}

const DashboardShell: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const [reportModalOpen, setReportModalOpen] = React.useState(false);
  const [isTypingOrKeyboardOpen, setIsTypingOrKeyboardOpen] = React.useState(false);
  const [hasSubpageModal, setHasSubpageModal] = React.useState(false);
  const {
    session,
    navTabs,
    site,
    mainRid,
    activeRid,
    mainRest,
    rest,
    branchesList,
    ownedMenus,
    switchActiveBranch,
    switchOwnedMenu,
    branchModalOpen,
    branchModalIsStartup,
    openBranchSwitcherModal,
    dismissBranchModal,
    resolvedPlan,
    purchaseModalPlan,
    setPurchaseModalPlan,
    terms,
    customTabLabel,
    supportWaHref,
    publicPath,
    liveMenuUrl,
    shareModalOpen,
    setShareModalOpen,
    openShareModal,
    activeTab,
    setActiveTab,
    drawerOpen,
    setDrawerOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    isItemEditorOpen,
    setIsItemEditorOpen,
    editingItemId,
    newOrdersCount,
    newOrdersByRid,
    ajaxDialog,
    setAjaxDialog,
    pauseModalTarget,
    setPauseModalTarget,
    handleConfirmManualPause,
    flushAllPendingSaves,
    unifiedSaving,
    onNavigate,
    onLogout,
    showToast,
    notificationPermission,
    pushSupported,
    enableDashboardPushNotifications,
    dashboardThemeMode,
    handleSelectDashboardThemeMode,
  } = useDashboard();

  const nextDashboardThemeMode =
    dashboardThemeMode === 'light' ? 'dark' : dashboardThemeMode === 'dark' ? 'auto' : 'light';
  const DashboardThemeIcon =
    dashboardThemeMode === 'light' ? Sun : dashboardThemeMode === 'dark' ? Moon : Monitor;
  const dashboardThemeLabel =
    dashboardThemeMode === 'light' ? 'فاتح' : dashboardThemeMode === 'dark' ? 'داكن' : 'تلقائي';

  const [returningToAdmin, setReturningToAdmin] = React.useState(false);
  const canReturnToAdmin = Boolean(session.admin);
  // «رجوع» to admin only when this dashboard was opened from the admin panel
  const cameFromAdmin = Boolean(session.impersonating);

  useEffect(() => {
    if (session.admin && !session.rid && !session.personalRid) {
      onNavigate('/admin/home');
    }
  }, [session.admin, session.rid, session.personalRid, onNavigate]);

  const handleReturnToAdmin = async () => {
    if (returningToAdmin) return;
    setReturningToAdmin(true);
    const backTarget = session.impersonating
      ? rest.isDemoMenu
        ? '/admin/add-menu'
        : '/admin/partners'
      : '/admin/home';
    try {
      await flushAllPendingSaves().catch(() => {});
      let exitedSession: Session | null = null;
      if (session.impersonating) {
        const res = await impersonateWithServer('__exit__').catch(() => ({ ok: false as const }));
        if (res.ok && res.session) {
          exitedSession = { ...session, ...res.session, admin: true, impersonating: false } as Session;
        }
      }
      // Go back to the exact admin entry we came from (same section, search, page, scroll).
      const point = session.impersonating ? getReturnPoint('admin') : null;
      if (point && point.idx < getNavState().mpIdx) {
        if (exitedSession) {
          const next = exitedSession;
          // apply the session only once we are back on the admin entry
          window.addEventListener('popstate', () => setSession(next), { once: true });
        }
        if (goBackToIndex(point.idx)) return;
      }
      if (exitedSession) setSession(exitedSession);
      onNavigate(backTarget);
    } finally {
      setReturningToAdmin(false);
    }
  };

  // Admin opened this dashboard: remember where to return (works across admin.* and main host).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const raw = url.searchParams.get('mpret');
      if (raw === null) return;
      const idx = Number(raw);
      const existing = getReturnPoint('admin');
      if (Number.isFinite(idx) && (!existing || existing.idx !== idx)) {
        setReturnPoint('admin', { idx, t: Date.now() });
      }
      url.searchParams.delete('mpret');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // ignore
    }
  }, []);

  useDialogBackWatch(true);

  const isTabLocked = (tabId: DashboardTab): boolean => {
    if (tabId === 'stats') return !resolvedPlan.perms.analytics;
    if (tabId === 'branches') return resolvedPlan.maxBranches === 0;
    if (tabId === 'qr') return !resolvedPlan.perms.qrCode;
    return false;
  };

  // Respect admin site?.dashboardTabOrder when defined, otherwise keep default navTabs order
  const orderedTabs = (() => {
    const customOrder = site?.dashboardTabOrder;
    if (Array.isArray(customOrder) && customOrder.length > 0) {
      const rank = new Map<string, number>();
      customOrder.forEach((id, idx) => {
        rank.set(id === 'items' ? 'menu' : id === 'ord' ? 'orders' : id, idx);
      });
      return [...navTabs].sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id)! : 999;
        const rb = rank.has(b.id) ? rank.get(b.id)! : 999;
        return ra - rb;
      });
    }
    return [...navTabs];
  })();

  const activeNavTab = navTabs.find((t) => t.id === activeTab);
  const activeTabTitle = activeNavTab
    ? customTabLabel(activeNavTab.id, activeNavTab.label)
    : activeTab === 'account'
    ? 'حسابي'
    : terms.isStore
    ? 'لوحة تحكم المتجر'
    : 'لوحة التحكم';
  const activeBranchDisplayName = (rest.n || mainRest.n || '').trim();
  const activeBranchLabel =
    activeRid === mainRid
      ? (mainRest.branchName || '').trim() || (branchesList.length > 0 ? 'الفرع الرئيسي' : '')
      : (rest.branchName || '').trim() || rest.n;

  const activeMenuSlugForUrl =
    getSlugForRestaurantId(activeRid) || sanitizeSlug(rest.slug || rest.subdomain || '');
  const getTabHref = (tabId: DashboardTab) =>
    getDashboardTabPath(tabId, activeRid === mainRid ? undefined : activeRid, activeMenuSlugForUrl);
  const isModifiedLinkEvent = (e: React.MouseEvent<HTMLAnchorElement>) =>
    e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;

  useEffect(() => {
    document.title = `${activeTabTitle} | ${activeBranchDisplayName || 'Menu Plus'}`;
  }, [activeTabTitle, activeBranchDisplayName]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const prefetchRemainingTabs = () => {
      Object.entries(TAB_PREFETCHERS).forEach(([tabId, loader]) => {
        if (tabId !== activeTab && loader) {
          void loader().catch(() => {});
        }
      });
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const idleId = w.requestIdleCallback(prefetchRemainingTabs, { timeout: 1400 });
      return () => {
        w.cancelIdleCallback?.(idleId);
      };
    }
    const timer = window.setTimeout(prefetchRemainingTabs, 450);
    return () => window.clearTimeout(timer);
  }, []);

  const localizedPlanTitle = resolvedPlan.plan.n;
  const lockedTooltip = 'متاح في الباقات الأعلى';

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let blurTimer: number | undefined;
    let baselineHeight = window.visualViewport?.height || window.innerHeight;
    let lastWidth = window.innerWidth;

    const evaluateInputAndKeyboard = () => {
      const focusedEditable = isEditableFormField(document.activeElement);
      const vv = window.visualViewport;
      const currentWidth = window.innerWidth;
      const currentVvHeight = vv?.height || window.innerHeight;

      if (Math.abs(currentWidth - lastWidth) > 40) {
        lastWidth = currentWidth;
        baselineHeight = currentVvHeight;
      } else if (!focusedEditable && currentVvHeight > baselineHeight) {
        baselineHeight = currentVvHeight;
      }

      const keyboardOpen =
        currentWidth <= 900 &&
        (window.innerHeight - currentVvHeight > 135 || baselineHeight - currentVvHeight > 140);

      setIsTypingOrKeyboardOpen(focusedEditable || keyboardOpen);
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (blurTimer) {
        window.clearTimeout(blurTimer);
        blurTimer = undefined;
      }
      if (isEditableFormField(e.target as Element | null) || isEditableFormField(document.activeElement)) {
        setIsTypingOrKeyboardOpen(true);
      }
    };

    const handleFocusOut = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        evaluateInputAndKeyboard();
      }, 130);
    };

    evaluateInputAndKeyboard();
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);
    window.visualViewport?.addEventListener('resize', evaluateInputAndKeyboard);
    window.addEventListener('resize', evaluateInputAndKeyboard);

    return () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      window.visualViewport?.removeEventListener('resize', evaluateInputAndKeyboard);
      window.removeEventListener('resize', evaluateInputAndKeyboard);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncModalPresence = () => {
      const next = hasVisibleModalOrPopup();
      setHasSubpageModal((prev) => (prev === next ? prev : next));
    };

    syncModalPresence();
    const observer = new MutationObserver(syncModalPresence);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'aria-hidden', 'open'],
    });
    return () => observer.disconnect();
  }, []);

  const isShellModalOrEditorOpen =
    drawerOpen ||
    isItemEditorOpen ||
    ajaxDialog.isOpen ||
    Boolean(pauseModalTarget) ||
    (branchModalOpen && branchesList.length > 0) ||
    Boolean(purchaseModalPlan) ||
    shareModalOpen ||
    reportModalOpen;

  const hideMobileDock = isShellModalOrEditorOpen || isTypingOrKeyboardOpen || hasSubpageModal;

  const mobileMenuTabIcon = navTabs.find((t) => t.id === 'menu')?.Icon || UtensilsCrossed;
  const mobileDockTabs: Array<{
    id: DashboardTab;
    label: string;
    Icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  }> = [
    { id: 'set', label: 'الإعدادات', Icon: Settings },
    { id: 'orders', label: 'الطلبات', Icon: ShoppingBag },
    { id: 'cats', label: 'الأقسام', Icon: Tags },
    {
      id: 'menu',
      label: terms.isStore ? 'المنتجات' : 'العناصر',
      Icon: mobileMenuTabIcon,
    },
  ];
  const isMoreDockActive = drawerOpen || !mobileDockTabs.some((t) => t.id === activeTab);

  // Settings auto-save on every change, so it no longer shows the floating save button.
  const showBottomSaveButton =
    activeTab === 'appearance' ||
    (activeTab === 'qr' && resolvedPlan.perms.qrCode) ||
    (activeTab === 'menu' && isItemEditorOpen && Boolean(editingItemId));

  const renderStoreSummaryCard = (compact?: boolean, closeDrawer?: boolean) => {
    const canSwitchBranches = branchesList.length > 0;
    const triggerSwitch = () => {
      if (!canSwitchBranches) return;
      if (closeDrawer) setDrawerOpen(false);
      openBranchSwitcherModal();
    };
    return (
      <div
        className={`mp-sb-store-card ${compact ? 'is-compact' : ''} ${canSwitchBranches ? 'is-clickable' : ''}`}
        role={canSwitchBranches ? 'button' : undefined}
        tabIndex={canSwitchBranches ? 0 : undefined}
        onClick={canSwitchBranches ? triggerSwitch : undefined}
        onKeyDown={
          canSwitchBranches
            ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  triggerSwitch();
                }
              }
            : undefined
        }
        title={
          canSwitchBranches
            ? `تبديل الفرع — الحالي: ${activeBranchLabel || activeBranchDisplayName}`
            : activeBranchDisplayName
        }
      >
        <div className="mp-sb-store-row">
          <Store size={14} className="mp-sb-store-ico" />
          <span className="mp-sb-store-name" title={activeBranchDisplayName}>
            {activeBranchDisplayName}
          </span>
          {canSwitchBranches && (
            <ChevronDown size={14} className="mp-sb-store-chevron" />
          )}
        </div>
        {canSwitchBranches && activeBranchLabel ? (
          <div className="mp-sb-store-branch" title={`الفرع المفتوح حالياً: ${activeBranchLabel}`}>
            <GitBranch size={11} />
            <span>{activeBranchLabel}</span>
          </div>
        ) : (
          <div className="mp-sb-store-plan">{localizedPlanTitle}</div>
        )}
      </div>
    );
  };

  const renderNavFooter = (closeDrawer?: boolean) => (
    <>
      <div className="sb-nav-divider" />

      <div className="sb-footer-inline">
        {canReturnToAdmin && !cameFromAdmin && (
          <button
            type="button"
            className="sb-footer-item"
            disabled={returningToAdmin}
            onClick={() => {
              if (closeDrawer) setDrawerOpen(false);
              void handleReturnToAdmin();
            }}
          >
            <LayoutDashboard size={17} className="mp-footer-ico-brand" />
            <span>لوحة الإدارة</span>
          </button>
        )}
        {closeDrawer && (
          <DashboardSidebarInstallButton
            restaurantName={rest.n || mainRest.n}
            storageKeyId={activeRid}
            showToast={showToast}
            onAction={() => setDrawerOpen(false)}
          />
        )}

        <button
          type="button"
          className="sb-footer-item"
          onClick={() => void handleSelectDashboardThemeMode(nextDashboardThemeMode)}
          title="تبديل مظهر لوحة التحكم (فاتح / داكن / تلقائي)"
          aria-label={`مظهر اللوحة: ${dashboardThemeLabel} — اضغط للتبديل`}
        >
          <DashboardThemeIcon size={17} className="mp-footer-ico-brand" />
          <span>المظهر: {dashboardThemeLabel}</span>
        </button>

        <button
          type="button"
          className="sb-footer-item"
          onClick={() => {
            if (closeDrawer) setDrawerOpen(false);
            setReportModalOpen(true);
          }}
        >
          <AlertTriangle size={17} className="mp-footer-ico-warn" />
          <span>إبلاغ عن مشكلة</span>
        </button>

        <a
          href={supportWaHref}
          target="_blank"
          rel="noopener noreferrer"
          className="sb-footer-item"
          onClick={() => {
            if (closeDrawer) setDrawerOpen(false);
          }}
        >
          <MessageCircle size={17} className="mp-footer-ico-wa" />
          <span>احصل على مساعدة</span>
        </a>

        <SidebarAccountRow
          href={getTabHref('account')}
          active={activeTab === 'account'}
          fallbackName={session.name}
          fallbackSub={session.email || session.phone}
          onOpen={() => {
            if (closeDrawer) setDrawerOpen(false);
            setActiveTab('account');
            setIsItemEditorOpen(false);
          }}
        />

        <button
          type="button"
          className="sb-footer-item is-danger"
          onClick={() => {
            if (closeDrawer) setDrawerOpen(false);
            onLogout();
          }}
        >
          <LogOut size={17} />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </>
  );

  if (session.admin && !session.rid && !session.personalRid) {
    return null;
  }

  return (
    <div
      className={`shell customer-shell ${sidebarCollapsed ? 'collapsed' : ''}`}
      dir="rtl"
    >
      {/* SLIDE-OVER DRAWER (Mobile Hamburger Menu) */}
      {drawerOpen && (
        <>
          <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />
          <aside className="drawer-panel">
            <div className="mp-drawer-head">
              <a
                href={getMainSiteUrl('/', site)}
                onClick={(e) => {
                  if (isModifiedLinkEvent(e)) {
                    setDrawerOpen(false);
                    return;
                  }
                  e.preventDefault();
                  setDrawerOpen(false);
                  navigateToMainSite('/', onNavigate, site);
                }}
                className="mp-drawer-logo-link"
                title="الصفحة الرئيسية للموقع"
              >
                <AppLogo size={34} />
              </a>
              <button
                type="button"
                className="mp-drawer-close"
                onClick={() => setDrawerOpen(false)}
                aria-label="إغلاق القائمة"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mp-drawer-body">
              <div className="mp-sb-header-stack">
                {renderStoreSummaryCard(true, true)}
              </div>

              <nav>
                {orderedTabs.map((tab) => {
                  const IconComp = tab.Icon;
                  const isActive = activeTab === tab.id;
                  const isLocked = isTabLocked(tab.id);
                  const label = customTabLabel(tab.id, tab.label);
                  return (
                    <a
                      key={tab.id}
                      href={getTabHref(tab.id)}
                      className={`${isActive ? 'on' : ''} ${isLocked ? 'is-locked' : ''}`.trim()}
                      onPointerEnter={() => void TAB_PREFETCHERS[tab.id]?.()}
                      onFocus={() => void TAB_PREFETCHERS[tab.id]?.()}
                      onClick={(e) => {
                        if (isModifiedLinkEvent(e)) {
                          setDrawerOpen(false);
                          return;
                        }
                        e.preventDefault();
                        setActiveTab(tab.id);
                        setIsItemEditorOpen(false);
                        setDrawerOpen(false);
                      }}
                    >
                      <IconComp size={17} />
                      <span className="mp-nav-label">
                        {label}
                      </span>
                      {tab.id === 'orders' && newOrdersCount > 0 && (
                        <span className="bd">{newOrdersCount}</span>
                      )}
                      {isLocked && (
                        <span className="mp-sb-lock-ico" title={lockedTooltip}>
                          🔒
                        </span>
                      )}
                    </a>
                  );
                })}

                {renderNavFooter(true)}
              </nav>
            </div>
          </aside>
        </>
      )}

      {/* DESKTOP SIDEBAR (Matches Admin Sidebar Design) */}
      <aside className="sb desktop-only">
        <div className="lg">
          <a
            href={getMainSiteUrl('/', site)}
            onClick={(e) => {
              if (isModifiedLinkEvent(e)) return;
              e.preventDefault();
              navigateToMainSite('/', onNavigate, site);
            }}
            className="mp-sb-logo-link"
            title="العودة للصفحة الرئيسية"
          >
            <AppLogo size={36} />
          </a>

          <div className="mp-sb-header-stack">
            {renderStoreSummaryCard()}
          </div>
        </div>

        <nav>
          {orderedTabs.map((tab) => {
            const IconComp = tab.Icon;
            const isActive = activeTab === tab.id;
            const isLocked = isTabLocked(tab.id);
            const label = customTabLabel(tab.id, tab.label);
            return (
              <a
                key={tab.id}
                href={getTabHref(tab.id)}
                className={`${isActive ? 'on' : ''} ${isLocked ? 'is-locked' : ''}`.trim()}
                onPointerEnter={() => void TAB_PREFETCHERS[tab.id]?.()}
                onFocus={() => void TAB_PREFETCHERS[tab.id]?.()}
                onClick={(e) => {
                  if (isModifiedLinkEvent(e)) return;
                  e.preventDefault();
                  setActiveTab(tab.id);
                  setIsItemEditorOpen(false);
                }}
              >
                <IconComp size={17} />
                <span className="mp-nav-label">
                  {label}
                </span>
                {tab.id === 'orders' && newOrdersCount > 0 && (
                  <span className="bd">{newOrdersCount}</span>
                )}
                {isLocked && (
                  <span className="mp-sb-lock-ico" title={lockedTooltip}>
                    🔒
                  </span>
                )}
              </a>
            );
          })}

          {renderNavFooter(false)}
        </nav>
      </aside>

      {/* MAIN CONTENT AREA */}
      <main className="mn">
        <header className="app-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
            <button
              type="button"
              className="hamburger-btn"
              onClick={() => {
                if (window.innerWidth <= 900) {
                  setDrawerOpen(true);
                } else {
                  setSidebarCollapsed((prev) => !prev);
                }
              }}
              title={sidebarCollapsed ? 'إظهار القائمة الجانبية' : 'إخفاء / إظهار القائمة'}
              aria-label="القائمة"
            >
              <span></span>
              <span></span>
              <span></span>
            </button>
            <NavBackButton
              fallbackVisible={canReturnToAdmin && cameFromAdmin}
              onFallback={() => void handleReturnToAdmin()}
              busy={returningToAdmin}
              suppressed={activeTab === 'home' && !(canReturnToAdmin && cameFromAdmin)}
            />

            <span style={{ fontWeight: 800, fontSize: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.3 }}>
              {activeTabTitle}
            </span>
          </div>

          <div className="mp-dash-topbar-actions">
            <button
              type="button"
              className="mp-dash-topbar-btn"
              onClick={openShareModal}
              aria-label={terms.isStore ? 'مشاركة المتجر' : 'مشاركة المنيو'}
              title={terms.isStore ? 'مشاركة المتجر' : 'مشاركة المنيو'}
            >
              <Share2 size={18} />
              <span className="mp-dash-topbar-label">{terms.isStore ? 'مشاركة المتجر' : 'مشاركة المنيو'}</span>
            </button>

            <a
              href={publicPath}
              className="mp-dash-topbar-btn is-primary"
              style={{ textDecoration: 'none' }}
              onClick={async (e) => {
                if (isModifiedLinkEvent(e)) return;
                e.preventDefault();
                await flushAllPendingSaves({ silent: true }).catch(() => {});
                onNavigate(publicPath);
              }}
              aria-label={terms.isStore ? 'معاينة المتجر' : 'معاينة المنيو'}
              title={terms.isStore ? 'معاينة المتجر' : 'معاينة المنيو'}
            >
              <Eye size={18} />
              <span className="mp-dash-topbar-label">{terms.isStore ? 'معاينة المتجر' : 'معاينة المنيو'}</span>
            </a>
          </div>
        </header>

        <DashboardPWAInstallBanner
          restaurantName={rest.n || mainRest.n}
          storageKeyId={activeRid}
          showToast={showToast}
        />

        {pushSupported && (
          <DashboardPushPermissionBanner
            permission={notificationPermission}
            onEnable={() => void enableDashboardPushNotifications()}
          />
        )}

        <Suspense fallback={<TabFallback />}>
          <motion.div
            key={activeTab}
            className="mp-dash-tab-stage"
            {...dashTabMotion(prefersReducedMotion)}
          >
            {activeTab === 'home' && <HomePage />}
            {activeTab === 'cats' && <CategoriesPage />}
            {activeTab === 'menu' && <ItemsPage />}
            {activeTab === 'orders' && <OrdersPage />}
            {activeTab === 'stats' && <StatsPage />}
            {activeTab === 'appearance' && <AppearancePage />}
            {activeTab === 'branches' && <BranchesPage />}
            {activeTab === 'addons' && <AddonsPage />}
            {activeTab === 'qr' && <QrPage />}
            {activeTab === 'set' && <SettingsPage />}
            {activeTab === 'account' && (
              <AccountSettings onLogout={onLogout} showToast={showToast} supportHref={supportWaHref} />
            )}
          </motion.div>
        </Suspense>

        {showBottomSaveButton && (
          <div className="mp-floating-save-wrap" dir="rtl">
            <button
              type="button"
              className="mp-floating-save-btn"
              disabled={unifiedSaving}
              onClick={() => void flushAllPendingSaves()}
            >
              {unifiedSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              <span>حفظ التغيرات</span>
            </button>
          </div>
        )}
      </main>

      <OrderArrivalPopup />

      <AjaxConfirmModal
        dialog={ajaxDialog}
        onClose={() => setAjaxDialog((prev) => ({ ...prev, isOpen: false }))}
      />

      <PauseVisibilityModal
        target={pauseModalTarget}
        isStore={terms.isStore}
        onClose={() => setPauseModalTarget(null)}
        onConfirm={handleConfirmManualPause}
      />

      <BranchSwitcherModal
        isOpen={branchModalOpen && branchesList.length > 0}
        isStartupPrompt={branchModalIsStartup}
        mainRid={mainRid}
        activeRid={activeRid}
        mainRest={mainRest}
        branchesList={branchesList}
        newOrdersByRid={newOrdersByRid}
        ownedMenus={ownedMenus}
        isStore={terms.isStore}
        onSelectBranch={(targetRid) => void switchActiveBranch(targetRid)}
        onSelectMenu={(targetRid, targetSlug) => void switchOwnedMenu(targetRid, targetSlug)}
        onClose={dismissBranchModal}
        showToast={showToast}
      />

      {Boolean(purchaseModalPlan) && (
        <Suspense fallback={null}>
          <PlanPurchaseModal
            isOpen={true}
            plan={purchaseModalPlan}
            site={site || DEFAULT_SITE}
            restaurantName={mainRest.n}
            onClose={() => setPurchaseModalPlan(null)}
          />
        </Suspense>
      )}

      {shareModalOpen && (
        <Suspense fallback={null}>
          <ShareMenuModal
            isOpen={true}
            onClose={() => setShareModalOpen(false)}
            menuName={rest.n}
            menuUrl={liveMenuUrl}
            description={rest.tagline}
            isStore={terms.isStore}
            onCopied={showToast}
          />
        </Suspense>
      )}

      <AddEmailPrompt
        skip={Boolean(session.admin || session.impersonating)}
        onOpenAccount={() => setActiveTab('account')}
      />

      {reportModalOpen && (
        <Suspense fallback={null}>
          <ReportProblemModal
            isOpen={true}
            onClose={() => setReportModalOpen(false)}
            rest={rest}
            session={session}
            showToast={showToast}
          />
        </Suspense>
      )}

      {/* MOBILE-ONLY FIXED BOTTOM NAVIGATION DOCK (Portaled to body for cross-browser fixed positioning) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <nav
            className={`mp-dash-mobile-dock${hideMobileDock ? ' is-hidden' : ''}`}
            aria-label="شريط التنقل السفلي"
            aria-hidden={hideMobileDock || undefined}
            dir="rtl"
          >
            <button
              type="button"
              className={`mp-dash-mobile-dock-btn${isMoreDockActive ? ' is-active' : ''}`}
              onClick={() => setDrawerOpen(true)}
              aria-expanded={drawerOpen}
              aria-label="المزيد"
              tabIndex={hideMobileDock ? -1 : 0}
            >
              <span className="mp-dash-mobile-dock-ico">
                <span className="mp-dash-dock-hamburger" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              </span>
              <span className="mp-dash-mobile-dock-lbl">المزيد</span>
            </button>

            {mobileDockTabs.map((tab) => {
              const isActive = !drawerOpen && activeTab === tab.id;
              const isLocked = isTabLocked(tab.id);
              const IconComp = tab.Icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`mp-dash-mobile-dock-btn${isActive ? ' is-active' : ''}${isLocked ? ' is-locked' : ''}`}
                  onPointerEnter={() => void TAB_PREFETCHERS[tab.id]?.()}
                  onFocus={() => void TAB_PREFETCHERS[tab.id]?.()}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setIsItemEditorOpen(false);
                    if (typeof window !== 'undefined') {
                      try {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      } catch {
                        window.scrollTo(0, 0);
                      }
                    }
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={tab.label}
                  tabIndex={hideMobileDock ? -1 : 0}
                >
                  <span className="mp-dash-mobile-dock-ico">
                    <IconComp size={19} strokeWidth={isActive ? 2.2 : 1.8} />
                    {tab.id === 'orders' && newOrdersCount > 0 && (
                      <span
                        className="mp-dash-mobile-dock-badge tabular-nums"
                        aria-label={`${newOrdersCount} طلبات جديدة`}
                      >
                        {newOrdersCount > 99 ? '99+' : newOrdersCount}
                      </span>
                    )}
                  </span>
                  <span className="mp-dash-mobile-dock-lbl">{tab.label}</span>
                </button>
              );
            })}
          </nav>,
          document.body
        )}
    </div>
  );
};

export const DashboardPage: React.FC<DashboardViewProps> = React.memo((props) => (
  <DashboardProvider
    key={`${props.session.rid || ''}:${props.initialMenuSlug || ''}:${props.initialBranchId || ''}`}
    valueProps={props}
  >
    <DashboardShell />
  </DashboardProvider>
));
