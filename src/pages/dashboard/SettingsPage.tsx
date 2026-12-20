/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Dashboard settings (v3) — mobile-first:
 *  - Phone: a main list of sections; tapping one opens it with a back button.
 *  - Desktop: the section list stays on the right and the open section on the left.
 * Every change auto-saves through DashboardContext (no save button needed).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  Printer,
  Bell,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Facebook,
  GitBranch,
  Globe,
  Image as ImageIcon,
  Instagram,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Moon,
  Music2,
  Navigation,
  Pencil,
  Phone,
  Plus,
  Send,
  Settings2,
  Share2,
  Sparkles,
  ShoppingBag,
  Smartphone,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  UserX,
  UtensilsCrossed,
  Volume2,
  X,
  Download,
} from 'lucide-react';
import { CustomSubdomainPanel } from '../../components/CustomSubdomainPanel';
import { MediaLibraryModal } from '../../components/MediaLibraryModal';
import { TimePickerField } from '../../components/TimePickerField';
import {
  fetchDashboardSubdomainApi,
  fetchDashboardTelegramStatusApi,
  type CustomSubdomainState,
} from '../../utils/adminApi';
import {
  MAX_PUBLIC_CUISINE_TAGS,
  RESTAURANT_CUISINE_TAGS,
  STORE_ACTIVITY_TAGS,
  isReservedSlug,
} from '../../utils/businessDefaults';
import { isRestaurantOpenNow } from '../../utils/storage';
import type { Restaurant } from '../../types';
import { SettingsSectionTab, WEEK_DAYS_ORDER, useDashboard } from './DashboardContext';
import { dashSubTabMotion } from '../../utils/dashboardMotion';
import { useNavLayer } from '../../utils/navHistory';
import { TelegramPage } from './TelegramPage';
import { getPrintPrefs, setPrintPrefs, type PrintPrefs } from '../../utils/orderPrint';
import '../../styles/settings-v3.css';
import '../../styles/order-alerts.css';

type SectionId = Exclude<SettingsSectionTab, 'home'>;
type HoursChoice = 'always' | 'daily' | 'custom';
type SocialKey = 'instagram' | 'facebook' | 'tiktok';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const isGoogleMapsUrl = (v: string) =>
  /^https?:\/\/(www\.)?(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(v.trim());
const isWazeUrl = (v: string) => /^https?:\/\/(www\.|ul\.)?waze\.com\//i.test(v.trim());
const isReviewUrl = (v: string) =>
  /^https?:\/\/(g\.page|g\.co|(www\.)?google\.[a-z.]+|search\.google\.com|maps\.app\.goo\.gl)\//i.test(v.trim());

/** Turns a stored social value (full link or bare handle) into what the owner edits: the username. */
function socialHandleFromValue(raw: string): string {
  const v = String(raw || '').trim();
  if (!v) return '';
  const looksLikeUrl = /^https?:\/\//i.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(v);
  if (!looksLikeUrl) return v.replace(/^@+/, '');
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    const seg = u.pathname.split('/').filter(Boolean)[0] || '';
    // Links we cannot reduce to a clean username (profile.php?id=…) stay as they are.
    if (!seg || seg === 'profile.php' || u.search) return v;
    return seg.replace(/^@+/, '');
  } catch {
    return v;
  }
}

/** Stores a full link so every menu template (and the e-store) can use it directly. */
function socialValueFromInput(platform: SocialKey, input: string): string {
  const v = input.trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v) || v.includes('/')) return v;
  const handle = v.replace(/^@+/, '').replace(/\s+/g, '');
  if (!handle) return '';
  if (platform === 'tiktok') return `https://tiktok.com/@${handle}`;
  return `https://${platform}.com/${handle}`;
}

/* ------------------------------------------------------------------ */
/* Sheet (bottom sheet on phones, centred dialog on desktop)           */
/* ------------------------------------------------------------------ */

const Sheet: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}> = ({ open, title, onClose, children, footer, wide }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="mp-s3-sheet-root mp-set2-page"
      dir="rtl"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`mp-s3-sheet${wide ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="mp-s3-sheet-head">
          <h3>{title}</h3>
          <button type="button" className="mp-s3-icon-btn" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>
        <div className="mp-s3-sheet-body">{children}</div>
        {footer && <div className="mp-s3-sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
};

const Switch: React.FC<{ on: boolean; label: string; onToggle: () => void; big?: boolean }> = ({
  on,
  label,
  onToggle,
  big,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    onClick={onToggle}
    className={`ios-switch ${big ? '' : 'sm'} ${on ? 'on' : 'off'}`}
  >
    <span className="ios-switch-thumb" />
  </button>
);

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export const SettingsPage: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const waInputRef = useRef<HTMLInputElement | null>(null);
  const slugDebounceRef = useRef<number | null>(null);

  const {
    settingsSectionTab: sectionTab,
    setSettingsSectionTab: setSectionTab,
    resolvedPlan,
    openUpgradeModal,
    baseDomain,
    fullSubdomainUrl,
    subdomainEnabled,
    publicPath,
    liveMenuUrl,
    onNavigate,
    onLogout,
    supportWaHref,
    copyLink,
    openShareModal,
    restSlug,
    setRestSlug,
    slugCheckState,
    setSlugCheckState,
    checkSubdomainAvailability,
    coverImagesInput,
    setCoverImagesInput,
    logoUrlInput,
    setLogoUrlInput,
    aboutTextInput,
    setAboutTextInput,
    taxNoteInput,
    setTaxNoteInput,
    flushAllPendingSaves,
    mediaLibraryItems,
    usedMediaUrls,
    uploadImagesToLibrary,
    removeMediaLibraryItem,
    restProjectType,
    setRestProjectType,
    restName,
    setRestName,
    restTagline,
    setRestTagline,
    restCuisineTags,
    setRestCuisineTags,
    restPrepTime,
    setRestPrepTime,
    restDeliveryTime,
    setRestDeliveryTime,
    restCurrency,
    viewOnlyMode,
    ordersReceivingActive,
    toggleViewOnlyMode,
    toggleOrderType,
    allowDelivery,
    allowPickup,
    allowTable,
    rest,
    activeRid,
    mainRid,
    mainRest,
    branchesList,
    acceptClosedOrders,
    toggleAcceptClosedOrders,
    whatsappEnabled,
    telegramEnabled,
    toggleOrderDeliveryChannel,
    audioBellEnabled,
    toggleAudioBell,
    testAudioBell,
    pushSupported,
    notificationPermission,
    testDeviceNotification,
    pushDevices,
    pushDevicesLoading,
    removePushDeviceById,
    deviceAppNotificationsOn,
    toggleDeviceAppNotifications,
    pushAutoSubscribeAllowed,
    restPhone,
    setRestPhone,
    restWa,
    setRestWa,
    restAddress,
    setRestAddress,
    restInstagram,
    setRestInstagram,
    restMapUrl,
    setRestMapUrl,
    restWazeUrl,
    setRestWazeUrl,
    restGoogleReviewUrl,
    setRestGoogleReviewUrl,
    restFacebook,
    setRestFacebook,
    restTiktok,
    setRestTiktok,
    workMode,
    setWorkMode,
    workFrom,
    setWorkFrom,
    workTo,
    setWorkTo,
    weeklyHours,
    setWeeklyHours,
    deliveryZonesState,
    hideUnlistedArea,
    toggleHideUnlistedArea,
    setDeliveryZonesState,
    terms,
    showToast,
  } = useDashboard();
  const [printPrefs, setPrintPrefsState] = useState<PrintPrefs>(() => getPrintPrefs(String(rest.id || '')));
  const updatePrintPrefs = (next: PrintPrefs) => {
    if (!next.kitchen && !next.receipt) return; // at least one must stay on
    setPrintPrefs(String(rest.id || ''), next);
    setPrintPrefsState(next);
  };

  /* ---------------- layout: phone list ⇄ section, desktop split ---------------- */

  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 901px)').matches
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 901px)');
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isHome = sectionTab === 'home';
  const activeSection: SectionId = isHome ? 'orders' : sectionTab;

  const scrollToTop = () => {
    window.requestAnimationFrame(() => {
      rootRef.current?.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  };
  const openSection = (id: SectionId) => {
    setSectionTab(id);
    if (!isDesktop) scrollToTop();
  };
  const backToList = () => {
    setSectionTab('home');
    scrollToTop();
  };
  // On phones a settings section is an inner screen: «رجوع» / phone back returns to the list.
  useNavLayer('settings-section', !isDesktop && sectionTab !== 'home', {
    screen: true,
    data: { section: sectionTab },
    onClose: () => {
      setSectionTab('home');
      return true;
    },
    onRestore: (data) => {
      const sec = (data as { section?: SettingsSectionTab } | undefined)?.section;
      if (sec && sec !== 'home') setSectionTab(sec);
    },
  });

  /* ---------------- live clock for the status card ---------------- */

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const isOpenNow = useMemo(
    () =>
      isRestaurantOpenNow(
        { ...rest, h: { ...(rest.h || {}), m: workMode, f: workFrom, t: workTo }, weeklyHours } as Restaurant,
        now
      ),
    [rest, workMode, workFrom, workTo, weeklyHours, now]
  );

  /* ---------------- telegram link status ---------------- */

  const targetTelegramRid = activeRid || mainRid || rest.id;
  const isCurrentSubBranch = Boolean(rest.isBranch || (rest.parentRid && targetTelegramRid !== mainRid));
  const currentBranchLabel = isCurrentSubBranch
    ? rest.branchName?.trim() || rest.n
    : `${mainRest.branchName?.trim() || mainRest.n} (الرئيسي)`;
  const hasLocalTelegram = Boolean(
    rest.telegramLinked ||
      (rest.telegramChatId && String(rest.telegramChatId).trim()) ||
      (rest.telegramPhone && String(rest.telegramPhone).trim() && rest.telegramUnlinkedManually !== true)
  );
  const [serverTelegramLinked, setServerTelegramLinked] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    if (!targetTelegramRid) {
      setServerTelegramLinked(false);
      return;
    }
    setServerTelegramLinked(null);
    void fetchDashboardTelegramStatusApi(targetTelegramRid)
      .then((res) => {
        if (active) setServerTelegramLinked(Boolean(res?.linked));
      })
      .catch(() => {
        if (active) setServerTelegramLinked(hasLocalTelegram);
      });
    return () => {
      active = false;
    };
  }, [targetTelegramRid, rest.telegramPhone, rest.telegramLinked, rest.telegramUnlinkedManually, hasLocalTelegram, telegramEnabled]);

  const isTelegramConnected = serverTelegramLinked === true || (serverTelegramLinked !== false && hasLocalTelegram);
  const missingTelegram = telegramEnabled && !isTelegramConnected && (hasLocalTelegram || serverTelegramLinked !== null);
  const missingWhatsapp = whatsappEnabled && !restWa.trim() && !restPhone.trim();

  const goToWhatsAppInput = () => {
    setSectionTab('links');
    window.setTimeout(() => {
      waInputRef.current?.focus();
      waInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 260);
  };

  /* ---------------- link / slug ---------------- */

  const previewSubdomainHost = subdomainEnabled
    ? `${restSlug || 'your-store'}.${baseDomain}`
    : `${baseDomain}/${restSlug || 'your-store'}`;
  // An active special link (cap.menuplus.io) is THE link everywhere; the old path only forwards to it.
  const menuUrl = fullSubdomainUrl
    ? fullSubdomainUrl
    : resolvedPlan.perms.customSlug && restSlug
    ? `https://${previewSubdomainHost}`
    : liveMenuUrl;
  const menuUrlLabel = menuUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');

  const openPreview = async () => {
    if (fullSubdomainUrl) {
      window.open(fullSubdomainUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    await flushAllPendingSaves({ silent: true }).catch(() => {});
    onNavigate(publicPath);
  };

  const [linkSheetOpen, setLinkSheetOpen] = useState(false);

  // Special link (cap.menuplus.io): the server says if the plan allows it and its state.
  const [subState, setSubState] = useState<CustomSubdomainState | null>(null);
  useEffect(() => {
    if (!activeRid) return undefined;
    let alive = true;
    fetchDashboardSubdomainApi(activeRid)
      .then((s) => alive && setSubState(s))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeRid, linkSheetOpen]);
  const specialLinkActive = Boolean(subState?.subdomain) && subState?.status === 'active';
  const specialLinkPending = Boolean(subState?.subdomain) && subState?.status !== 'active';
  const showMagicLinkButton = subState?.allowed === true && !subState?.subdomain;
  const oldPathLabel = subState?.pathUrl ? subState.pathUrl.replace(/^https?:\/\//i, '') : '';
  const openSpecialLinkSheet = () => {
    setLinkSheetOpen(true);
    window.setTimeout(() => {
      document
        .querySelector('[data-testid="custom-subdomain-panel"]')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 320);
  };
  const [slugDraft, setSlugDraft] = useState(restSlug);
  const [hasTypedSlug, setHasTypedSlug] = useState(false);
  const [slugFormatError, setSlugFormatError] = useState('');
  const [slugDebouncing, setSlugDebouncing] = useState(false);

  useEffect(() => {
    if (slugDebounceRef.current !== null) {
      window.clearTimeout(slugDebounceRef.current);
      slugDebounceRef.current = null;
    }
    setSlugDraft(restSlug);
    setHasTypedSlug(false);
    setSlugFormatError('');
    setSlugDebouncing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRid]);

  useEffect(() => {
    if (!hasTypedSlug) setSlugDraft(restSlug);
  }, [restSlug, hasTypedSlug]);

  useEffect(
    () => () => {
      if (slugDebounceRef.current !== null) window.clearTimeout(slugDebounceRef.current);
    },
    []
  );

  const handleSlugTyping = (rawInput: string) => {
    const rawVal = rawInput.toLowerCase();
    setSlugDraft(rawVal);
    setHasTypedSlug(true);
    if (slugDebounceRef.current !== null) {
      window.clearTimeout(slugDebounceRef.current);
      slugDebounceRef.current = null;
    }
    const fail = (msg: string) => {
      setSlugDebouncing(false);
      setSlugFormatError(msg);
      setSlugCheckState({ checking: false, available: false, message: '' });
    };
    if (!rawVal) return fail('أدخل 3 أحرف إنجليزية أو أرقام على الأقل.');
    const hasInvalidChars = /[^a-z0-9-]/.test(rawVal);
    const hasBadHyphen = rawVal.startsWith('-') || rawVal.endsWith('-') || rawVal.includes('--');
    if (hasInvalidChars) return fail('يُسمح فقط بالأحرف الإنجليزية (a-z) والأرقام والشرطة (-) بدون مسافات.');
    if (hasBadHyphen) return fail('لا يمكن أن يبدأ الرابط أو ينتهي بشرطة (-) أو يحتوي على شرطتين متتاليتين.');
    if (rawVal.length < 3) return fail('يجب أن يتكون الرابط من 3 أحرف إنجليزية أو أرقام على الأقل.');
    if (isReservedSlug(rawVal)) return fail('هذا الاسم محجوز للنظام، يرجى اختيار اسم آخر.');

    setSlugFormatError('');
    setRestSlug(rawVal);
    setSlugDebouncing(true);
    setSlugCheckState({ checking: true, available: null, message: '' });
    slugDebounceRef.current = window.setTimeout(() => {
      slugDebounceRef.current = null;
      setSlugDebouncing(false);
      void checkSubdomainAvailability(rawVal);
    }, 320);
  };

  const isSlugLoading = hasTypedSlug && (slugDebouncing || slugCheckState.checking);
  const isSlugInvalid = hasTypedSlug && !isSlugLoading && (Boolean(slugFormatError) || slugCheckState.available === false);
  const isSlugValid = hasTypedSlug && !isSlugLoading && !slugFormatError && slugCheckState.available === true;
  const slugFeedbackMessage = hasTypedSlug && !isSlugLoading ? slugFormatError || slugCheckState.message : '';

  /* ---------------- orders ---------------- */

  const [confirmViewOnly, setConfirmViewOnly] = useState(false);
  const isViewOnly = !ordersReceivingActive;
  const handleViewOnlySwitch = () => {
    if (isViewOnly) {
      toggleViewOnlyMode();
    } else {
      setConfirmViewOnly(true);
    }
  };

  const orderMethods = [
    {
      id: 'delivery' as const,
      label: 'توصيل',
      Icon: Truck,
      on: allowDelivery,
      allowed: resolvedPlan.perms.deliveryOrders,
      upgradeTo: 'starter',
    },
    {
      id: 'pickup' as const,
      label: terms.isStore ? 'استلام من المعرض' : 'حجز / استلام',
      Icon: ShoppingBag,
      on: allowPickup,
      allowed: resolvedPlan.perms.pickupOrders,
      upgradeTo: 'starter',
    },
    ...(restProjectType !== 'store'
      ? [
          {
            id: 'table' as const,
            label: 'طلبات الطاولات',
            Icon: UtensilsCrossed,
            on: allowTable,
            allowed: resolvedPlan.perms.tableOrders,
            upgradeTo: 'pro',
          },
        ]
      : []),
  ];
  const anyMethodOn = orderMethods.some((m) => m.allowed && m.on);
  const deliveryActive = resolvedPlan.perms.deliveryOrders && allowDelivery;

  /* ---------------- hours ---------------- */

  const deriveHoursChoice = (): HoursChoice => {
    if (workMode === '24') return 'always';
    const allDaily = WEEK_DAYS_ORDER.every(({ key }) => {
      const d = weeklyHours[key];
      return !d || (d.open && (d.from || workFrom) === workFrom && (d.to || workTo) === workTo);
    });
    return allDaily ? 'daily' : 'custom';
  };
  const [hoursChoice, setHoursChoice] = useState<HoursChoice>(deriveHoursChoice);
  useEffect(() => {
    setHoursChoice(deriveHoursChoice());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRid]);

  const setAllDays = (from: string, to: string) => {
    setWeeklyHours((prev) => {
      const next = { ...prev };
      WEEK_DAYS_ORDER.forEach(({ key }) => {
        next[key] = { ...(prev[key] || {}), open: true, from, to };
      });
      return next;
    });
  };

  const chooseHours = (choice: HoursChoice) => {
    setHoursChoice(choice);
    if (choice === 'always') {
      setWorkMode('24');
      return;
    }
    setWorkMode('c');
    if (choice === 'daily') setAllDays(workFrom, workTo);
  };

  const hoursSummary =
    hoursChoice === 'always'
      ? 'مفتوح 24 ساعة'
      : hoursChoice === 'daily'
      ? `يومياً ${workFrom} - ${workTo}`
      : 'جدول أسبوعي مخصص';

  /* ---------------- delivery zones ---------------- */

  type Zone = (typeof deliveryZonesState)[number];
  const [zoneSheet, setZoneSheet] = useState<{ idx: number | null; area: string; fee: string } | null>(null);

  const saveZone = () => {
    if (!zoneSheet) return;
    const area = zoneSheet.area.trim();
    if (!area) {
      showToast('اكتب اسم المنطقة');
      return;
    }
    const fee = Math.max(0, Number(zoneSheet.fee) || 0);
    if (zoneSheet.idx === null) {
      setDeliveryZonesState((prev) => [{ area, fee, cities: [] } as Zone, ...prev]);
    } else {
      const idx = zoneSheet.idx;
      setDeliveryZonesState((prev) => prev.map((z, i) => (i === idx ? { ...z, area, fee } : z)));
    }
    setZoneSheet(null);
  };

  const deleteZone = () => {
    if (!zoneSheet || zoneSheet.idx === null) return;
    const idx = zoneSheet.idx;
    setDeliveryZonesState((prev) => prev.filter((_, i) => i !== idx));
    setZoneSheet(null);
  };

  /* ---------------- store: images & tags ---------------- */

  const [mediaPickerTarget, setMediaPickerTarget] = useState<'logo' | 'cover' | null>(null);
  const [coverPreviewIdx, setCoverPreviewIdx] = useState(0);
  const [showImageLinks, setShowImageLinks] = useState(false);
  const [newCoverLinkInput, setNewCoverLinkInput] = useState('');
  const [customTagInput, setCustomTagInput] = useState('');

  useEffect(() => {
    setCoverPreviewIdx(0);
  }, [activeRid]);

  useEffect(() => {
    if (coverImagesInput.length <= 1) {
      setCoverPreviewIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        setCoverPreviewIdx((i) => (i + 1) % coverImagesInput.length);
      }
    }, 3200);
    return () => window.clearInterval(timer);
  }, [coverImagesInput.length]);

  const activeCoverIdx = coverImagesInput.length > 0 ? coverPreviewIdx % coverImagesInput.length : 0;

  const handleAddCoverLink = () => {
    const clean = newCoverLinkInput.trim();
    if (!clean) return;
    setCoverImagesInput((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCoverPreviewIdx(coverImagesInput.length);
    setNewCoverLinkInput('');
  };

  const availableTagPresets = restProjectType === 'store' ? STORE_ACTIVITY_TAGS : RESTAURANT_CUISINE_TAGS;
  const mergedTagChoices = Array.from(new Set([...availableTagPresets, ...restCuisineTags]));
  const toggleTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean) return;
    setRestCuisineTags((prev) => {
      if (prev.includes(clean)) return prev.filter((t) => t !== clean);
      if (prev.length >= MAX_PUBLIC_CUISINE_TAGS) {
        showToast(`يمكن اختيار ${MAX_PUBLIC_CUISINE_TAGS} تاكات كحد أقصى للعرض للزبائن`);
        return prev;
      }
      return [...prev, clean];
    });
  };
  const addCustomTag = () => {
    const clean = customTagInput.trim();
    if (!clean) return;
    if (!restCuisineTags.includes(clean)) toggleTag(clean);
    setCustomTagInput('');
  };

  /* ---------------- links: location & socials ---------------- */

  const readClipboardUrl = async (): Promise<string> => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      return text.match(/https?:\/\/\S+/)?.[0] || text;
    } catch {
      return '';
    }
  };

  const pasteMapLink = async () => {
    const url = await readClipboardUrl();
    if (!url) {
      showToast('انسخ رابط الموقع من تطبيق الخرائط أولاً، أو الصقه يدوياً في الحقل');
      return;
    }
    if (isWazeUrl(url)) {
      setRestWazeUrl(url);
      showToast('تمت إضافة رابط ويز ✓');
    } else if (isGoogleMapsUrl(url)) {
      setRestMapUrl(url);
      showToast('تمت إضافة رابط خرائط كوكل ✓');
    } else {
      showToast('الرابط المنسوخ ليس رابط خرائط كوكل أو ويز');
    }
  };

  const pasteInto = async (setter: (v: string) => void) => {
    const url = await readClipboardUrl();
    if (!url) {
      showToast('لا يوجد رابط منسوخ — الصقه يدوياً في الحقل');
      return;
    }
    setter(url);
  };

  const locationRows = [
    {
      key: 'map',
      label: 'خرائط كوكل',
      Icon: MapPin,
      value: restMapUrl,
      set: setRestMapUrl,
      valid: isGoogleMapsUrl,
      placeholder: 'https://maps.app.goo.gl/...',
    },
    {
      key: 'waze',
      label: 'ويز (Waze)',
      Icon: Navigation,
      value: restWazeUrl,
      set: setRestWazeUrl,
      valid: isWazeUrl,
      placeholder: 'https://waze.com/ul?ll=...',
    },
    {
      key: 'reviews',
      label: 'رابط التقييمات (اختياري)',
      Icon: Star,
      value: restGoogleReviewUrl,
      set: setRestGoogleReviewUrl,
      valid: isReviewUrl,
      placeholder: 'https://g.page/r/...',
    },
  ];

  const socialRows: Array<{
    key: SocialKey;
    label: string;
    Icon: React.ElementType;
    prefix: string;
    value: string;
    set: (v: string) => void;
  }> = [
    { key: 'instagram', label: 'إنستغرام', Icon: Instagram, prefix: 'instagram.com/', value: restInstagram, set: setRestInstagram },
    { key: 'facebook', label: 'فيسبوك', Icon: Facebook, prefix: 'facebook.com/', value: restFacebook, set: setRestFacebook },
    { key: 'tiktok', label: 'تيك توك', Icon: Music2, prefix: 'tiktok.com/@', value: restTiktok, set: setRestTiktok },
  ];

  /* ---------------- section list ---------------- */

  const enabledMethodNames = orderMethods.filter((m) => m.allowed && m.on).map((m) => m.label);
  const sections: Array<{ id: SectionId; label: string; desc: string; Icon: React.ElementType; alert?: boolean }> = [
    {
      id: 'orders',
      label: 'الطلبات والتنبيهات',
      desc: isViewOnly ? 'وضع العرض فقط' : enabledMethodNames.join(' • ') || 'لا توجد طريقة طلب مفعّلة',
      Icon: ShoppingBag,
      alert: missingWhatsapp || missingTelegram,
    },
    {
      id: 'hours',
      label: 'الدوام والتوصيل',
      desc: deliveryActive ? `${hoursSummary} • ${deliveryZonesState.length} مناطق توصيل` : hoursSummary,
      Icon: Clock,
    },
    {
      id: 'store',
      label: terms.isStore ? 'بيانات المتجر' : 'بيانات المطعم',
      desc: restName.trim() || 'أضف الاسم والشعار',
      Icon: Store,
      alert: !restName.trim(),
    },
    {
      id: 'links',
      label: 'الرابط والتواصل',
      desc: menuUrlLabel,
      Icon: Link2,
      alert: missingWhatsapp,
    },
    {
      id: 'telegram',
      label: 'تيليجرام',
      desc: isTelegramConnected ? 'مربوط ✓' : 'غير مربوط',
      Icon: Send,
      alert: missingTelegram,
    },
  ];
  const activeSectionMeta = sections.find((s) => s.id === activeSection) || sections[0];

  /* ---------------- status card ---------------- */

  const status = isViewOnly
    ? { tone: 'warn', title: 'وضع العرض فقط', sub: 'الزبائن يشاهدون المنيو بدون طلبات' }
    : isOpenNow
    ? { tone: 'ok', title: 'مفتوح ويستقبل الطلبات', sub: hoursSummary }
    : acceptClosedOrders
    ? { tone: 'mute', title: 'مغلق الآن', sub: 'يستقبل طلبات مسبقة خارج الدوام' }
    : { tone: 'mute', title: 'مغلق الآن', sub: 'خارج أوقات الدوام' };

  /* ================================================================== */
  /* Renderers                                                           */
  /* ================================================================== */

  const renderOrders = () => (
    <>
      {/* 8 — big, distinct view-only switch (asks before stopping orders) */}
      <div className={`mp-s3-card mp-s3-viewonly ${isViewOnly ? 'is-on' : ''}`}>
        <div className="mp-s3-row-main">
          <span className="mp-s3-row-ico is-lg">
            <Eye size={22} />
          </span>
          <div>
            <div className="mp-s3-row-title">وضع العرض فقط</div>
            <div className="mp-s3-row-sub">
              {isViewOnly ? 'الطلبات متوقفة — المنيو للعرض فقط' : 'شغّله لإيقاف كل الطلبات مؤقتاً'}
            </div>
          </div>
        </div>
        <Switch big on={isViewOnly} label="وضع العرض فقط" onToggle={handleViewOnlySwitch} />
      </div>

      {/* POS app download: always the latest build (the file is replaced on each app update) */}
      <div className="mp-s3-card mp-s3-pos-app">
        <div className="mp-s3-row-main">
          <span className="mp-s3-row-ico is-lg">
            <Printer size={22} />
          </span>
          <div>
            <div className="mp-s3-row-title">برنامج POS للأجهزة</div>
            <div className="mp-s3-row-sub">لأجهزة SUNMI بطابعة: يعرض الطلبات ويطبعها تلقائياً — دائماً أحدث نسخة</div>
          </div>
        </div>
        <a
          className="mp-s3-pos-dl"
          href={`/pos/menuplus-pos.apk?v=${encodeURIComponent(String((window as { __MENUPLUS_BUILD__?: string }).__MENUPLUS_BUILD__ || Date.now()))}`}
          download="MenuPlus-POS.apk"
        >
          <Download size={18} />
          <span>تنزيل البرنامج</span>
        </a>
      </div>

      {/* 9 — order methods as icon cards */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">طرق الطلب</div>
        <div className={`mp-s3-methods cols-${orderMethods.length}`}>
          {orderMethods.map((m) => {
            const MIcon = m.Icon;
            if (!m.allowed) {
              return (
                <button
                  key={m.id}
                  type="button"
                  className="mp-s3-method is-locked"
                  onClick={() => openUpgradeModal(m.upgradeTo)}
                >
                  <MIcon size={24} />
                  <span className="mp-s3-method-label">{m.label}</span>
                  <span className="mp-s3-upgrade-chip">
                    <Lock size={12} />
                    ترقية
                  </span>
                </button>
              );
            }
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={m.on}
                className={`mp-s3-method ${m.on ? 'is-on' : ''}`}
                onClick={() => toggleOrderType(m.id)}
              >
                {m.on && (
                  <span className="mp-s3-method-check">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
                <MIcon size={24} />
                <span className="mp-s3-method-label">{m.label}</span>
                <span className="mp-s3-method-state">{m.on ? 'مفعّل' : 'متوقف'}</span>
              </button>
            );
          })}
        </div>

        {/* 10 — method details only when something is enabled */}
        {anyMethodOn && (
          <div className="mp-s3-reveal">
            <label className="mp-s3-field">
              <span>مدة التحضير</span>
              <input
                type="text"
                value={restPrepTime}
                onChange={(e) => setRestPrepTime(e.target.value)}
                placeholder="مثال: 15 دقيقة"
              />
            </label>
            <div className="mp-s3-row">
              <div className="mp-s3-row-main">
                <span className="mp-s3-row-ico">
                  <Moon size={18} />
                </span>
                <div>
                  <div className="mp-s3-row-title">طلبات خارج الدوام</div>
                  <div className="mp-s3-row-sub">
                    {acceptClosedOrders ? 'يستقبل طلبات مسبقة عند الإغلاق' : 'عند الإغلاق يتحول المنيو للعرض فقط'}
                  </div>
                </div>
              </div>
              <Switch on={acceptClosedOrders} label="استقبال الطلبات خارج الدوام" onToggle={toggleAcceptClosedOrders} />
            </div>
            {deliveryActive && (
              <button type="button" className="mp-s3-link-row" onClick={() => openSection('hours')}>
                <Truck size={17} />
                <span>مدة ومناطق التوصيل</span>
                <span className="mp-s3-link-row-meta">{deliveryZonesState.length} مناطق</span>
                <ChevronLeft size={17} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* 11 — notifications block */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Bell size={16} />
          <span>التنبيهات — أين تصلك الطلبات؟</span>
        </div>

        <div className="mp-s3-row">
          <div className="mp-s3-row-main">
            <span className="mp-s3-row-ico is-wa">
              <MessageCircle size={18} />
            </span>
            <div>
              <div className="mp-s3-row-title">واتساب</div>
              {whatsappEnabled && (
                <div className={`mp-s3-row-sub ${missingWhatsapp ? 'is-danger' : ''}`}>
                  {missingWhatsapp ? 'لا يوجد رقم واتساب' : restWa.trim() || restPhone.trim()}
                </div>
              )}
            </div>
          </div>
          <div className="mp-s3-row-actions">
            {missingWhatsapp && (
              <button type="button" className="mp-s3-chip-btn is-danger" onClick={goToWhatsAppInput}>
                أضف الرقم
              </button>
            )}
            <Switch on={whatsappEnabled} label="استلام الطلبات على واتساب" onToggle={() => toggleOrderDeliveryChannel('whatsapp')} />
          </div>
        </div>

        <div className="mp-s3-row">
          <div className="mp-s3-row-main">
            <span className="mp-s3-row-ico is-tg">
              <Send size={18} />
            </span>
            <div>
              <div className="mp-s3-row-title">تيليجرام</div>
              {telegramEnabled && (
                <div className={`mp-s3-row-sub ${missingTelegram ? 'is-warn' : ''}`}>
                  {isTelegramConnected ? 'مربوط ✓' : 'غير مربوط بعد'}
                </div>
              )}
            </div>
          </div>
          <div className="mp-s3-row-actions">
            {telegramEnabled && !isTelegramConnected && (
              <button type="button" className="mp-s3-chip-btn is-warn" onClick={() => openSection('telegram')}>
                ربط
              </button>
            )}
            <Switch on={telegramEnabled} label="استلام الطلبات على تيليجرام" onToggle={() => toggleOrderDeliveryChannel('telegram')} />
          </div>
        </div>

        <div className="mp-s3-row">
          <div className="mp-s3-row-main">
            <span className="mp-s3-row-ico">
              <Bell size={18} />
            </span>
            <div>
              <div className="mp-s3-row-title">إشعارات هذا الجهاز</div>
              <div className={`mp-s3-row-sub ${pushSupported && notificationPermission === 'denied' ? 'is-warn' : ''}`}>
                {!pushSupported
                  ? 'المتصفح لا يدعمها — ثبّت اللوحة كتطبيق'
                  : notificationPermission === 'denied'
                  ? 'محظورة من إعدادات المتصفح'
                  : !pushAutoSubscribeAllowed && !deviceAppNotificationsOn
                  ? 'دخول من الإدارة — تُفعَّل تلقائياً داخل التطبيق المثبّت فقط'
                  : 'تصلك حتى والتطبيق مغلق'}
              </div>
            </div>
          </div>
          <div className="mp-s3-row-actions">
            {pushSupported && deviceAppNotificationsOn && (
              <button type="button" className="mp-s3-chip-btn" onClick={() => void testDeviceNotification()}>
                تجربة
              </button>
            )}
            <Switch
              on={deviceAppNotificationsOn}
              label="إشعارات الطلبات على هذا الجهاز"
              onToggle={() => void toggleDeviceAppNotifications()}
            />
          </div>
        </div>

        {pushSupported && (
          <div className="mp-s3-row is-stack">
            <div className="mp-s3-row-main">
              <span className="mp-s3-row-ico">
                <Smartphone size={18} />
              </span>
              <div>
                <div className="mp-s3-row-title">الأجهزة التي تستلم الإشعارات</div>
                <div className={`mp-s3-row-sub ${pushDevices && pushDevices.length === 0 ? 'is-warn' : ''}`}>
                  {pushDevices === null
                    ? pushDevicesLoading
                      ? 'جارِ التحميل…'
                      : 'تعذر التحميل'
                    : pushDevices.length === 0
                    ? 'لا يوجد أي جهاز — لن يصلك إشعار عند وصول طلب'
                    : `${pushDevices.length} ${pushDevices.length === 1 ? 'جهاز' : 'أجهزة'}`}
                </div>
              </div>
            </div>
            {pushDevices && pushDevices.length > 0 && (
              <div className="mp-push-devices">
                {pushDevices.map((d) => (
                  <div key={d.id} className="mp-push-device">
                    <div className="mp-push-device-name">
                      <strong>
                        {d.label}
                        {d.current ? ' (هذا الجهاز)' : ''}
                      </strong>
                      <small>
                        {d.muted ? 'متوقفة على هذا الجهاز • ' : ''}
                        آخر نشاط {new Date(d.updatedAt).toLocaleDateString('ar-IQ-u-nu-latn')}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="mp-push-device-remove"
                      onClick={() => void removePushDeviceById(d.id)}
                    >
                      إزالة
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mp-s3-row">
          <div className="mp-s3-row-main">
            <span className="mp-s3-row-ico">
              <Volume2 size={18} />
            </span>
            <div>
              <div className="mp-s3-row-title">جرس صوتي</div>
              <div className="mp-s3-row-sub">رنين عند وصول طلب جديد</div>
            </div>
          </div>
          <div className="mp-s3-row-actions">
            {audioBellEnabled && (
              <button type="button" className="mp-s3-chip-btn" onClick={testAudioBell}>
                تجربة
              </button>
            )}
            <Switch on={audioBellEnabled} label="الجرس الصوتي للطلبات" onToggle={toggleAudioBell} />
          </div>
        </div>
      </div>

      {resolvedPlan.perms.kitchenPrint !== false && (
        <div className="mp-s3-card">
          <div className="mp-s3-card-title">
            <Printer size={16} />
            <span>طباعة الطلبات</span>
          </div>
          <div className="mp-s3-row-sub" style={{ marginBottom: 6 }}>
            زر «طباعة» بكل طلب يطبع على الطابعة المعرّفة بهذا الجهاز (حرارية 80mm). اختار شنو ينطبع بالضغطة الوحدة:
          </div>
          <div className="mp-s3-row">
            <div className="mp-s3-row-main">
              <div>
                <div className="mp-s3-row-title">وصل المطبخ</div>
                <div className="mp-s3-row-sub">الأصناف والكميات والملاحظات بخط كبير، بدون أسعار</div>
              </div>
            </div>
            <Switch
              on={printPrefs.kitchen}
              label="طباعة وصل المطبخ"
              onToggle={() => updatePrintPrefs({ ...printPrefs, kitchen: !printPrefs.kitchen })}
            />
          </div>
          <div className="mp-s3-row">
            <div className="mp-s3-row-main">
              <div>
                <div className="mp-s3-row-title">وصل الزبون</div>
                <div className="mp-s3-row-sub">الأسعار والخصم والمجموع والعنوان</div>
              </div>
            </div>
            <Switch
              on={printPrefs.receipt}
              label="طباعة وصل الزبون"
              onToggle={() => updatePrintPrefs({ ...printPrefs, receipt: !printPrefs.receipt })}
            />
          </div>
          <div className="mp-s3-row-sub" style={{ marginTop: 6 }}>
            حتى تطبع بدون نافذة الطباعة كل مرة: افتح اللوحة بكروم واضبط الطابعة الحرارية كطابعة افتراضية، وبنافذة الطباعة اختار حجم الورق 80mm والهوامش «بلا».
          </div>
        </div>
      )}
    </>
  );

  const renderHours = () => (
    <>
      {/* 14 — quick choice, then details */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Clock size={16} />
          <span>أوقات الدوام</span>
        </div>
        <div className="mp-s3-seg" role="radiogroup" aria-label="نظام الدوام">
          {(
            [
              ['always', '24 ساعة'],
              ['daily', 'نفس الوقت يومياً'],
              ['custom', 'جدول مخصص'],
            ] as Array<[HoursChoice, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={hoursChoice === id}
              className={hoursChoice === id ? 'is-active' : ''}
              onClick={() => chooseHours(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {hoursChoice === 'always' && <div className="mp-s3-note">المنيو يستقبل الطلبات طوال اليوم وكل الأيام.</div>}

        {hoursChoice === 'daily' && (
          <div className="mp-s3-time-pair">
            <label className="mp-s3-time">
              <span>يفتح</span>
              <TimePickerField
                value={workFrom}
                title="وقت الفتح"
                onChange={(val) => {
                  setWorkFrom(val);
                  setAllDays(val, workTo);
                }}
                className="mp-themed-input"
              />
            </label>
            <label className="mp-s3-time">
              <span>يغلق</span>
              <TimePickerField
                value={workTo}
                title="وقت الإغلاق"
                onChange={(val) => {
                  setWorkTo(val);
                  setAllDays(workFrom, val);
                }}
                className="mp-themed-input"
              />
            </label>
          </div>
        )}

        {hoursChoice === 'custom' && (
          <div className="mp-s3-days">
            {WEEK_DAYS_ORDER.map(({ key, label }) => {
              const dayCfg = weeklyHours[key] || { open: true, from: workFrom, to: workTo };
              const setDay = (patch: Partial<typeof dayCfg>) =>
                setWeeklyHours((prev) => ({ ...prev, [key]: { ...dayCfg, ...patch } }));
              return (
                <div key={key} className={`mp-s3-day ${dayCfg.open ? '' : 'is-closed'}`}>
                  <div className="mp-s3-day-head">
                    <Switch
                      on={dayCfg.open}
                      label={`${label} ${dayCfg.open ? 'مفتوح' : 'مغلق'}`}
                      onToggle={() => setDay({ open: !dayCfg.open })}
                    />
                    <span className="mp-s3-day-name">{label}</span>
                    {!dayCfg.open && <span className="mp-s3-day-closed">مغلق</span>}
                  </div>
                  {dayCfg.open && (
                    <div className="mp-s3-time-pair is-compact">
                      <TimePickerField
                        value={dayCfg.from || workFrom}
                        title={`وقت فتح ${label}`}
                        onChange={(val) => setDay({ from: val })}
                        className="mp-themed-input"
                      />
                      <TimePickerField
                        value={dayCfg.to || workTo}
                        title={`وقت إغلاق ${label}`}
                        onChange={(val) => setDay({ to: val })}
                        className="mp-themed-input"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 10/15/16 — delivery details only when delivery is on; per-zone prices only */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Truck size={16} />
          <span>التوصيل</span>
          {deliveryActive && (
            <button
              type="button"
              className="mp-s3-chip-btn is-brand mp-s3-title-action"
              onClick={() => setZoneSheet({ idx: null, area: '', fee: '' })}
            >
              <Plus size={14} />
              منطقة
            </button>
          )}
        </div>

        {!deliveryActive ? (
          <div className="mp-s3-empty">
            <span>التوصيل متوقف حالياً.</span>
            {resolvedPlan.perms.deliveryOrders ? (
              <button type="button" className="mp-s3-chip-btn is-brand" onClick={() => toggleOrderType('delivery')}>
                تفعيل التوصيل
              </button>
            ) : (
              <button type="button" className="mp-s3-chip-btn is-warn" onClick={() => openUpgradeModal('starter')}>
                <Lock size={12} /> ترقية
              </button>
            )}
          </div>
        ) : (
          <>
            <label className="mp-s3-field">
              <span>مدة التوصيل</span>
              <input
                type="text"
                value={restDeliveryTime}
                onChange={(e) => setRestDeliveryTime(e.target.value)}
                placeholder="مثال: 30 دقيقة"
              />
            </label>

            <div className="mp-s3-row">
              <div className="mp-s3-row-main">
                <div>
                  <div className="mp-s3-row-title">خيار «منطقتي غير موجودة»</div>
                  <div className="mp-s3-row-sub">
                    {hideUnlistedArea ? 'مخفي — الزبون يختار من مناطقك فقط' : 'يطلع آخر القائمة والكاشير يحدد المنطقة لاحقاً'}
                  </div>
                </div>
              </div>
              <Switch on={!hideUnlistedArea} label="إظهار خيار منطقتي غير موجودة" onToggle={toggleHideUnlistedArea} />
            </div>

            {deliveryZonesState.length === 0 ? (
              <button
                type="button"
                className="mp-s3-add-tile"
                onClick={() => setZoneSheet({ idx: null, area: '', fee: '' })}
              >
                <Plus size={18} />
                <span>أضف أول منطقة توصيل وسعرها</span>
              </button>
            ) : (
              <div className="mp-s3-zones">
                {deliveryZonesState.map((zone, idx) => (
                  <button
                    key={`${zone.area}-${idx}`}
                    type="button"
                    className="mp-s3-zone"
                    onClick={() => setZoneSheet({ idx, area: zone.area, fee: String(zone.fee ?? '') })}
                  >
                    <MapPin size={16} />
                    <span className="mp-s3-zone-name">{zone.area || 'منطقة بدون اسم'}</span>
                    <span className="mp-s3-zone-fee" dir="ltr">
                      {Number(zone.fee || 0).toLocaleString('en-US')} {restCurrency}
                    </span>
                    <Pencil size={14} className="mp-s3-zone-edit" />
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );

  const renderStore = () => (
    <>
      {/* 17 — live header preview; tap cover/logo to change */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <ImageIcon size={16} />
          <span>الشعار والغلاف</span>
          <span className="mp-s3-title-hint">اضغط على الصورة لتغييرها</span>
        </div>
        <div className="mp-s3-preview">
          <button
            type="button"
            className="mp-s3-preview-cover"
            onClick={() => setMediaPickerTarget('cover')}
            aria-label="تغيير صورة الغلاف"
          >
            {coverImagesInput.length > 0 ? (
              coverImagesInput.map((imgUrl, idx) => (
                <img
                  key={`${imgUrl}-${idx}`}
                  src={imgUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  style={{ opacity: idx === activeCoverIdx ? 1 : 0 }}
                />
              ))
            ) : (
              <span className="mp-s3-preview-empty">
                <ImageIcon size={20} />
                أضف صورة غلاف
              </span>
            )}
            <span className="mp-s3-preview-badge">
              <Pencil size={12} /> الغلاف
            </span>
          </button>
          <div className="mp-s3-preview-info">
            <button
              type="button"
              className="mp-s3-preview-logo"
              onClick={() => setMediaPickerTarget('logo')}
              aria-label="تغيير الشعار"
            >
              {logoUrlInput ? (
                <img src={logoUrlInput} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
              ) : (
                <ImageIcon size={22} />
              )}
              <span className="mp-s3-preview-logo-pen">
                <Pencil size={11} />
              </span>
            </button>
            <div className="mp-s3-preview-text">
              <strong>{restName.trim() || (terms.isStore ? 'اسم المتجر' : 'اسم المطعم')}</strong>
              <span>{restTagline.trim() || 'الوصف المختصر'}</span>
            </div>
          </div>
        </div>

        {coverImagesInput.length > 1 && (
          <div className="mp-s3-thumbs">
            {coverImagesInput.map((imgUrl, idx) => (
              <div
                key={`${imgUrl}-t-${idx}`}
                className={`mp-s3-thumb ${idx === activeCoverIdx ? 'is-active' : ''}`}
                onClick={() => setCoverPreviewIdx(idx)}
              >
                <img src={imgUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                <button
                  type="button"
                  aria-label={`إزالة صورة الغلاف ${idx + 1}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCoverImagesInput((prev) => prev.filter((_, i) => i !== idx));
                  }}
                >
                  <X size={11} strokeWidth={2.8} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="mp-s3-inline-actions">
          {logoUrlInput && (
            <button type="button" className="mp-s3-chip-btn is-danger" onClick={() => setLogoUrlInput('')}>
              إزالة الشعار
            </button>
          )}
          {coverImagesInput.length > 0 && (
            <button
              type="button"
              className="mp-s3-chip-btn is-danger"
              onClick={() => {
                setCoverImagesInput([]);
                setCoverPreviewIdx(0);
              }}
            >
              {coverImagesInput.length > 1 ? 'إزالة كل الأغلفة' : 'إزالة الغلاف'}
            </button>
          )}
          <button type="button" className="mp-s3-chip-btn" onClick={() => setShowImageLinks((v) => !v)}>
            <Link2 size={12} />
            {showImageLinks ? 'إخفاء الروابط' : 'رابط مباشر'}
          </button>
        </div>

        {showImageLinks && (
          <div className="mp-s3-reveal">
            <label className="mp-s3-field">
              <span>رابط الشعار</span>
              <input
                type="text"
                dir="ltr"
                value={logoUrlInput}
                onChange={(e) => setLogoUrlInput(e.target.value)}
                placeholder="https://example.com/logo.png"
              />
            </label>
            <div className="mp-s3-field">
              <span>إضافة غلاف من رابط</span>
              <div className="mp-s3-input-row">
                <input
                  type="text"
                  dir="ltr"
                  value={newCoverLinkInput}
                  onChange={(e) => setNewCoverLinkInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCoverLink();
                    }
                  }}
                  placeholder="https://example.com/banner.jpg"
                />
                <button
                  type="button"
                  className="mp-s3-chip-btn is-brand"
                  onClick={handleAddCoverLink}
                  disabled={!newCoverLinkInput.trim()}
                >
                  إضافة
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mp-s3-card">
        <label className="mp-s3-field">
          <span>{terms.isStore ? 'اسم المتجر' : 'اسم المطعم'}</span>
          <input
            type="text"
            value={restName}
            onChange={(e) => setRestName(e.target.value)}
            placeholder={terms.isStore ? 'اسم المتجر' : 'اسم المطعم أو المنيو'}
          />
          {!restName.trim() && <em className="mp-s3-field-error">الاسم مطلوب</em>}
        </label>
        <label className="mp-s3-field">
          <span>الوصف المختصر</span>
          <input
            type="text"
            value={restTagline}
            onChange={(e) => setRestTagline(e.target.value)}
            placeholder={terms.isStore ? 'أجهزة وإكسسوارات' : 'برجر سماش • بطاطا مقرمشة'}
          />
        </label>
        <label className="mp-s3-field">
          <span>نبذة</span>
          <textarea
            rows={2}
            value={aboutTextInput}
            onChange={(e) => setAboutTextInput(e.target.value)}
            placeholder="اكتب نبذة مختصرة..."
          />
        </label>
        <label className="mp-s3-field">
          <span>{terms.isStore ? 'ملاحظة الضريبة أو الضمان' : 'ملاحظة الضريبة أو الفاتورة'}</span>
          <input
            type="text"
            value={taxNoteInput}
            onChange={(e) => setTaxNoteInput(e.target.value)}
            placeholder={terms.isStore ? 'الأسعار شاملة الضمان' : 'الأسعار شاملة الضريبة'}
          />
        </label>
      </div>

      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Tag size={16} />
          <span>التاكات</span>
          <span className="mp-s3-count" dir="ltr">
            {restCuisineTags.length}/{MAX_PUBLIC_CUISINE_TAGS}
          </span>
        </div>
        <div className="mp-s3-tags">
          {mergedTagChoices.map((tag) => {
            const active = restCuisineTags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                aria-pressed={active}
                className={`mp-s3-tag ${active ? 'is-on' : ''}`}
                onClick={() => toggleTag(tag)}
              >
                {active && <Check size={13} strokeWidth={2.6} />}
                {tag}
              </button>
            );
          })}
        </div>
        <div className="mp-s3-input-row">
          <input
            type="text"
            value={customTagInput}
            onChange={(e) => setCustomTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomTag();
              }
            }}
            placeholder="تاك مخصص (مثال: كريب)"
          />
          <button type="button" className="mp-s3-chip-btn" onClick={addCustomTag} disabled={!customTagInput.trim()}>
            <Plus size={14} />
            إضافة
          </button>
        </div>
      </div>

      {/* 18 — business type moved to advanced */}
      <details className="mp-s3-card mp-s3-advanced">
        <summary>
          <Settings2 size={16} />
          <span>إعدادات متقدمة</span>
          <ChevronLeft size={16} className="mp-s3-advanced-chev" />
        </summary>
        <div className="mp-s3-advanced-body">
          <div className="mp-s3-row-sub">نوع النشاط — تغييره يغيّر شكل المنيو والقوالب المقترحة.</div>
          <div className="mp-s3-type-grid">
            {(
              [
                ['restaurant', 'مطعم أو مقهى', UtensilsCrossed],
                ['store', 'متجر أو محل', Store],
              ] as Array<['restaurant' | 'store', string, React.ElementType]>
            ).map(([id, label, TIcon]) => (
              <button
                key={id}
                type="button"
                className={`mp-s3-type ${restProjectType === id ? 'is-on' : ''}`}
                onClick={() => restProjectType !== id && setRestProjectType(id)}
              >
                <TIcon size={20} />
                <span>{label}</span>
                {restProjectType === id && <CheckCircle2 size={17} />}
              </button>
            ))}
          </div>
        </div>
      </details>
    </>
  );

  const renderLinks = () => (
    <>
      {/* 20/21 — one card for the menu link; customisation opens a sheet */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Globe size={16} />
          <span>{terms.isStore ? 'رابط المتجر' : 'رابط المنيو'}</span>
        </div>
        <div className="mp-s3-url" dir="ltr">
          {menuUrlLabel}
        </div>
        <div className="mp-s3-url-actions">
          <button type="button" className="mp-s3-chip-btn" onClick={() => copyLink(menuUrl)}>
            <Copy size={14} />
            نسخ
          </button>
          <button type="button" className="mp-s3-chip-btn" onClick={openShareModal}>
            <Share2 size={14} />
            مشاركة
          </button>
          <button type="button" className="mp-s3-chip-btn" onClick={() => void openPreview()}>
            <ExternalLink size={14} />
            معاينة
          </button>
          {resolvedPlan.perms.customSlug ? (
            <button type="button" className="mp-s3-chip-btn is-brand" onClick={() => setLinkSheetOpen(true)}>
              <Pencil size={14} />
              تخصيص الرابط
            </button>
          ) : (
            <button type="button" className="mp-s3-chip-btn is-warn" onClick={() => openUpgradeModal('starter')}>
              <Lock size={13} />
              تخصيص الرابط — ترقية
            </button>
          )}
        </div>

        {specialLinkActive && oldPathLabel && (
          <div className="mp-s3-oldlink" dir="rtl">
            <span>الرابط القديم</span>
            <code dir="ltr">{oldPathLabel}</code>
            <span>يعمل ويحوّل تلقائياً للرابط الجديد</span>
          </div>
        )}
        {specialLinkPending && (
          <div className="mp-s3-oldlink" dir="rtl">
            <Loader2 size={13} className="animate-spin" />
            <span>رابطك المميز {subState?.subdomain}.{subState?.baseDomain || baseDomain} قيد التجهيز…</span>
          </div>
        )}
        {showMagicLinkButton && (
          <button type="button" className="mp-magic-link-btn" onClick={openSpecialLinkSheet}>
            <span className="mp-magic-link-glow" aria-hidden="true" />
            <Sparkles size={17} />
            <span className="mp-magic-link-text">
              <strong>أنشئ رابطك المميز</strong>
              <em dir="ltr">{(restSlug || 'name')}.{baseDomain}</em>
            </span>
          </button>
        )}
      </div>

      {/* 12 — WhatsApp number stays here with the contact info */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Phone size={16} />
          <span>التواصل</span>
        </div>
        <div className="mp-s3-grid-2">
          <label className="mp-s3-field">
            <span>رقم الهاتف</span>
            <input
              type="tel"
              dir="ltr"
              value={restPhone}
              onChange={(e) => setRestPhone(e.target.value)}
              placeholder="07701234567"
            />
          </label>
          <label className="mp-s3-field">
            <span>
              رقم الواتساب {whatsappEnabled ? <b className="mp-s3-req">(تصلك عليه الطلبات)</b> : '(اختياري)'}
            </span>
            <input
              ref={waInputRef}
              type="tel"
              dir="ltr"
              value={restWa}
              onChange={(e) => setRestWa(e.target.value)}
              placeholder="07711448594"
              className={missingWhatsapp ? 'is-invalid' : ''}
            />
            {missingWhatsapp && <em className="mp-s3-field-error">مطلوب لاستلام الطلبات على واتساب</em>}
          </label>
        </div>
        <label className="mp-s3-field">
          <span>العنوان</span>
          <input
            type="text"
            value={restAddress}
            onChange={(e) => setRestAddress(e.target.value)}
            placeholder="بغداد، الكرادة..."
          />
        </label>
      </div>

      {/* 23 — location with quick paste + validation */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <MapPin size={16} />
          <span>الموقع</span>
          <button type="button" className="mp-s3-chip-btn is-brand mp-s3-title-action" onClick={() => void pasteMapLink()}>
            <ClipboardPaste size={14} />
            لصق رابط الخريطة
          </button>
        </div>
        <div className="mp-s3-row-sub">انسخ رابط موقعك من كوكل مابس أو ويز ثم اضغط «لصق» — نتعرّف عليه تلقائياً.</div>
        {locationRows.map((row) => {
          const val = row.value.trim();
          const ok = val ? row.valid(val) : null;
          const RIcon = row.Icon;
          return (
            <div key={row.key} className="mp-s3-field">
              <span className="mp-s3-field-label-row">
                <RIcon size={14} />
                {row.label}
                {ok === true && (
                  <em className="mp-s3-ok">
                    <Check size={12} strokeWidth={3} /> صحيح
                  </em>
                )}
                {ok === false && <em className="mp-s3-bad">تأكد من الرابط</em>}
              </span>
              <div className="mp-s3-input-row">
                <input
                  type="url"
                  dir="ltr"
                  value={row.value}
                  onChange={(e) => row.set(e.target.value)}
                  placeholder={row.placeholder}
                  className={ok === false ? 'is-invalid' : ''}
                />
                <button
                  type="button"
                  className="mp-s3-icon-btn is-boxed"
                  onClick={() => void pasteInto(row.set)}
                  aria-label={`لصق ${row.label}`}
                  title="لصق"
                >
                  <ClipboardPaste size={16} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* 22 — socials: icon + username only */}
      <div className="mp-s3-card">
        <div className="mp-s3-card-title">
          <Share2 size={16} />
          <span>حسابات التواصل الاجتماعي</span>
        </div>
        {socialRows.map((row) => {
          const SIcon = row.Icon;
          const handle = socialHandleFromValue(row.value);
          const isRawLink = handle.includes('/');
          return (
            <label key={row.key} className={`mp-s3-social is-${row.key}`}>
              <span className="mp-s3-social-ico" aria-hidden="true">
                <SIcon size={18} />
              </span>
              <span className="mp-s3-social-box" dir="ltr">
                {!isRawLink && <span className="mp-s3-social-prefix">{row.prefix}</span>}
                <input
                  type="text"
                  dir="ltr"
                  aria-label={`اسم المستخدم في ${row.label}`}
                  value={handle}
                  onChange={(e) => row.set(socialValueFromInput(row.key, e.target.value))}
                  placeholder="username"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </span>
            </label>
          );
        })}
      </div>
    </>
  );

  const renderTelegram = () => (
    <TelegramPage embedded onOpenOrderChannelSettings={() => openSection('orders')} />
  );

  const renderSection = (id: SectionId) => {
    if (id === 'orders') return renderOrders();
    if (id === 'hours') return renderHours();
    if (id === 'store') return renderStore();
    if (id === 'links') return renderLinks();
    return renderTelegram();
  };

  /* ================================================================== */

  return (
    <div ref={rootRef} className="mp-set2-page mp-s3" data-view={isHome ? 'home' : 'detail'}>
      <div className="mp-s3-layout">
        {/* ---------------- NAV (phone: main screen / desktop: right column) ---------------- */}
        <aside className="mp-s3-nav">
          {/* 4 — status card */}
          <div className={`mp-s3-status is-${status.tone}`}>
            <div className="mp-s3-status-top">
              <span className="mp-s3-status-dot" aria-hidden="true" />
              <div className="mp-s3-status-text">
                <strong>{status.title}</strong>
                <span>{status.sub}</span>
              </div>
              {branchesList.length > 0 && (
                <span className="mp-s3-branch">
                  <GitBranch size={12} />
                  {currentBranchLabel}
                </span>
              )}
            </div>
            <div className="mp-s3-status-link">
              <span dir="ltr">{menuUrlLabel}</span>
              <button type="button" className="mp-s3-icon-btn" onClick={() => copyLink(menuUrl)} aria-label="نسخ الرابط">
                <Copy size={16} />
              </button>
              <button type="button" className="mp-s3-status-preview" onClick={() => void openPreview()}>
                <Eye size={15} />
                معاينة
              </button>
            </div>
          </div>

          <nav className="mp-s3-list" aria-label="أقسام الإعدادات">
            {sections.map((s) => {
              const SIcon = s.Icon;
              const selected = isDesktop && activeSection === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  className={`mp-s3-list-item ${selected ? 'is-active' : ''}`}
                  aria-current={selected ? 'page' : undefined}
                  onClick={() => openSection(s.id)}
                >
                  <span className="mp-s3-list-ico">
                    <SIcon size={19} />
                  </span>
                  <span className="mp-s3-list-text">
                    <strong>{s.label}</strong>
                    <span>{s.desc}</span>
                  </span>
                  {s.alert && <span className="mp-s3-alert-dot" aria-label="يحتاج انتباه" />}
                  <ChevronLeft size={18} className="mp-s3-list-chev" />
                </button>
              );
            })}
          </nav>

          {/* 25 — danger zone */}
          <div className="mp-s3-danger">
            <div className="mp-s3-danger-title">منطقة الخطر</div>
            <button type="button" className="mp-s3-danger-item" onClick={onLogout}>
              <LogOut size={17} />
              <span>تسجيل الخروج</span>
            </button>
            <a className="mp-s3-danger-item" href={supportWaHref} target="_blank" rel="noopener noreferrer">
              <UserX size={17} />
              <span>طلب حذف الحساب (عبر الدعم)</span>
            </a>
          </div>
        </aside>

        {/* ---------------- CONTENT ---------------- */}
        <section className="mp-s3-content" aria-label={activeSectionMeta.label}>
          <div className="mp-s3-content-head">
            <h2>{activeSectionMeta.label}</h2>
          </div>

          {activeSection === 'orders' && missingWhatsapp && (
            <div className="mp-s3-banner is-danger">
              <AlertCircle size={16} />
              <span>واتساب مفعّل بدون رقم — أضف الرقم حتى تصلك الطلبات.</span>
              <button type="button" className="mp-s3-chip-btn is-danger" onClick={goToWhatsAppInput}>
                إضافة
              </button>
            </div>
          )}

          <motion.div key={activeSection} className="mp-s3-stack" {...dashSubTabMotion(prefersReducedMotion)}>
            {renderSection(activeSection)}
          </motion.div>
        </section>
      </div>

      {/* ---------------- sheets ---------------- */}

      <Sheet
        open={confirmViewOnly}
        title="إيقاف كل الطلبات؟"
        onClose={() => setConfirmViewOnly(false)}
        footer={
          <>
            <button type="button" className="mp-s3-chip-btn" onClick={() => setConfirmViewOnly(false)}>
              إلغاء
            </button>
            <button
              type="button"
              className="mp-s3-chip-btn is-danger is-solid"
              onClick={() => {
                setConfirmViewOnly(false);
                toggleViewOnlyMode();
              }}
            >
              نعم، أوقف الطلبات
            </button>
          </>
        }
      >
        <p className="mp-s3-sheet-text">
          سيظهر المنيو للزبائن للعرض فقط بدون سلة أو طلبات، حتى تعيد تشغيل الطلبات من هنا.
        </p>
      </Sheet>

      <Sheet
        open={zoneSheet !== null}
        title={zoneSheet?.idx === null ? 'منطقة توصيل جديدة' : 'تعديل المنطقة'}
        onClose={() => setZoneSheet(null)}
        footer={
          <>
            {zoneSheet?.idx !== null && (
              <button type="button" className="mp-s3-chip-btn is-danger mp-s3-foot-start" onClick={deleteZone}>
                <Trash2 size={14} />
                حذف
              </button>
            )}
            <button type="button" className="mp-s3-chip-btn" onClick={() => setZoneSheet(null)}>
              إلغاء
            </button>
            <button type="button" className="mp-s3-chip-btn is-brand is-solid" onClick={saveZone}>
              حفظ
            </button>
          </>
        }
      >
        {zoneSheet && (
          <>
            <label className="mp-s3-field">
              <span>اسم المنطقة</span>
              <input
                type="text"
                autoFocus
                value={zoneSheet.area}
                onChange={(e) => setZoneSheet((z) => (z ? { ...z, area: e.target.value } : z))}
                placeholder="مثال: الكرادة"
                autoComplete="off"
              />
            </label>
            <label className="mp-s3-field">
              <span>سعر التوصيل ({restCurrency})</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                dir="ltr"
                value={zoneSheet.fee}
                onChange={(e) => setZoneSheet((z) => (z ? { ...z, fee: e.target.value } : z))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    saveZone();
                  }
                }}
                placeholder="2000"
              />
            </label>
          </>
        )}
      </Sheet>

      <Sheet open={linkSheetOpen} title="تخصيص الرابط" onClose={() => setLinkSheetOpen(false)} wide>
        <div className="mp-s3-field">
          <span>{terms.isStore ? 'رابط المتجر' : 'رابط المنيو'}</span>
          <div
            dir="ltr"
            className={`mp-set2-slug-box ${isSlugValid ? 'is-valid' : isSlugInvalid ? 'is-invalid' : ''}`}
          >
            {!subdomainEnabled && <span className="mp-s3-slug-affix">https://{baseDomain}/</span>}
            <input
              type="text"
              dir="ltr"
              className="mp-set2-slug-input mp-s3-slug-input"
              aria-label={terms.isStore ? 'رابط المتجر المخصص' : 'رابط المنيو المخصص'}
              value={slugDraft}
              onChange={(e) => handleSlugTyping(e.target.value)}
              placeholder={terms.isStore ? 'your-store' : 'your-restaurant'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            {subdomainEnabled && <span className="mp-s3-slug-affix">.{baseDomain}</span>}
            {hasTypedSlug && (
              <span className="mp-set2-slug-status" aria-live="polite">
                {isSlugLoading ? (
                  <Loader2 size={16} className="animate-spin" aria-label="جاري التحقق" />
                ) : isSlugValid ? (
                  <Check size={17} strokeWidth={2.8} style={{ color: '#10b981' }} aria-label="الرابط متاح" />
                ) : isSlugInvalid ? (
                  <X size={17} strokeWidth={2.8} style={{ color: '#ef4444' }} aria-label="الرابط غير متاح" />
                ) : null}
              </span>
            )}
          </div>
          {slugFeedbackMessage && (
            <em className={isSlugValid ? 'mp-s3-ok-text' : 'mp-s3-field-error'}>{slugFeedbackMessage}</em>
          )}
          <span className="mp-s3-row-sub">يُحفظ تلقائياً عندما يكون الاسم متاحاً.</span>
        </div>

        {activeRid && (
          <div className="mp-s3-sheet-section" data-testid="custom-subdomain-panel">
            <div className="mp-s3-card-title">
              <Globe size={16} />
              <span>سب دومين خاص</span>
            </div>
            <CustomSubdomainPanel
              mode="owner"
              rid={activeRid}
              baseDomain={baseDomain}
              onUpgrade={() => openUpgradeModal('vip')}
              notify={showToast}
            />
          </div>
        )}
      </Sheet>

      <MediaLibraryModal
        isOpen={mediaPickerTarget !== null}
        items={mediaLibraryItems}
        usedUrls={usedMediaUrls}
        currentUrl={mediaPickerTarget === 'logo' ? logoUrlInput : undefined}
        multiSelect={mediaPickerTarget === 'cover'}
        currentUrls={mediaPickerTarget === 'cover' ? coverImagesInput : undefined}
        onSelect={(url) => {
          if (mediaPickerTarget === 'logo') {
            setLogoUrlInput(url);
          } else if (mediaPickerTarget === 'cover') {
            setCoverImagesInput((prev) => (prev.includes(url) ? prev : [...prev, url]));
          }
        }}
        onSelectMultiple={(urls) => {
          if (mediaPickerTarget === 'cover') {
            setCoverImagesInput(urls);
            setCoverPreviewIdx(0);
          }
        }}
        onUploadFiles={uploadImagesToLibrary}
        onDeleteItem={(mediaId) => {
          const target = mediaLibraryItems.find((m) => m.id === mediaId);
          if (target) {
            if (target.url === logoUrlInput) setLogoUrlInput('');
            if (coverImagesInput.includes(target.url)) {
              setCoverImagesInput((prev) => prev.filter((u) => u !== target.url));
            }
          }
          removeMediaLibraryItem(mediaId);
        }}
        onClose={() => setMediaPickerTarget(null)}
      />
    </div>
  );
};
