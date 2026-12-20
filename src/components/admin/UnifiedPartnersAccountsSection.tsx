/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import { ListPager, usePagedList } from '../ListPager';
import { clearReturnPoint, getNavState, getReturnPoint, saveNavReturnPoint, useNavState } from '../../utils/navHistory';
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  ChevronLeft,
  Lock,
  Mail,
  Phone,
  User,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { PricingPlan, Session } from '../../types';
import { AppSelect } from '../AppSelect';
import { CustomSubdomainPanel } from '../CustomSubdomainPanel';
import { VerifiedPartnerName } from '../VerifiedPartnerName';
import {
  AccountsStats,
  createPartnerApi,
  deleteAccountApi,
  fetchAccountsApi,
  ManagedAccountRecord,
  updateAccountApi,
} from '../../utils/adminApi';
import {
  formatNumber,
  getExpiryDetails,
  getImpersonationDashboardPath,
  impersonateWithServer,
  logActivity,
  setSession,
  syncFromServer,
  today,
} from '../../utils/storage';

interface UnifiedPartnersAccountsSectionProps {
  session: Session;
  plans: PricingPlan[];
  pageTitle?: string;
  canManagePartners: boolean;
  canCreatePartner?: boolean;
  canSuspendPartner?: boolean;
  canEditPartnerProfile?: boolean;
  canEditPartnerLinks?: boolean;
  canDeletePartner: boolean;
  canExtendSubscription: boolean;
  canEditPartnerPlan: boolean;
  canImpersonatePartner: boolean;
  onNavigate: (path: string) => void;
  onRefresh: () => void;
  showToast: (msg: string) => void;
}

type UnifiedFilter = 'all' | 'newest' | 'highest' | 'incomplete' | 'admin' | 'expired';
type ActionModalView = 'menu' | 'plan' | 'login' | 'project' | 'links' | 'subdomain' | 'delete';

const EMPTY_STATS: AccountsStats = {
  total: 0,
  active: 0,
  suspended: 0,
  telegramVerified: 0,
  admins: 0,
  partners: 0,
  paid: 0,
};

const PROJECT_TYPE_OPTIONS = [
  { value: 'restaurant', label: 'مطعم' },
  { value: 'cafe', label: 'كافيه ومشروبات' },
  { value: 'sweets', label: 'حلويات ومخبوزات' },
  { value: 'store', label: 'متجر إلكتروني' },
  { value: 'market', label: 'سوبرماركت' },
  { value: 'other', label: 'مشروع آخر' },
];

const DURATION_PRESETS = [
  { days: 30, label: 'شهر (30 يوم)' },
  { days: 90, label: '3 أشهر (90 يوم)' },
  { days: 180, label: '6 أشهر (180 يوم)' },
  { days: 365, label: 'سنة (365 يوم)' },
];

const CURRENCY_OPTIONS = [
  { value: 'د.ع', label: 'دينار عراقي (د.ع)' },
  { value: 'USD', label: 'دولار أمريكي (USD)' },
  { value: 'SAR', label: 'ريال سعودي (SAR)' },
  { value: 'AED', label: 'درهم إماراتي (AED)' },
  { value: 'JOD', label: 'دينار أردني (JOD)' },
  { value: 'KWD', label: 'دينار كويتي (KWD)' },
];

function arabicCount(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

/** "باقي 6 أشهر و3 أسابيع و4 أيام" — years of 365 days, months of 30, then weeks, then days. */
function describeTimeLeft(expiresAt: string, todayIso: string): { text: string; bad: boolean } {
  const target = new Date(`${expiresAt.slice(0, 10)}T00:00:00`).getTime();
  const now = new Date(`${todayIso.slice(0, 10)}T00:00:00`).getTime();
  if (!Number.isFinite(target) || !Number.isFinite(now)) return { text: 'غير محدد المدة', bad: false };
  const diff = Math.round((target - now) / 86400000);
  if (diff < 0) {
    const ago = Math.abs(diff);
    return { text: `انتهى منذ ${arabicCount(ago, 'يوم', 'يومين', 'أيام', 'يوماً')}`, bad: true };
  }
  if (diff === 0) return { text: 'ينتهي اليوم', bad: true };
  const years = Math.floor(diff / 365);
  const restOfYear = diff % 365;
  const months = Math.floor(restOfYear / 30);
  const weeks = Math.floor((restOfYear % 30) / 7);
  const days = (restOfYear % 30) % 7;
  const parts: string[] = [];
  if (years) parts.push(arabicCount(years, 'سنة', 'سنتين', 'سنوات', 'سنة'));
  if (months) parts.push(arabicCount(months, 'شهر', 'شهرين', 'أشهر', 'شهراً'));
  if (weeks) parts.push(arabicCount(weeks, 'أسبوع', 'أسبوعين', 'أسابيع', 'أسبوعاً'));
  if (days) parts.push(arabicCount(days, 'يوم', 'يومين', 'أيام', 'يوماً'));
  return { text: `باقي ${parts.join(' و')}`, bad: diff <= 7 };
}

function normalizePhoneDigitsForCheck(raw: string): string {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('964') && d.length >= 12) d = '0' + d.slice(3);
  else if (d.startsWith('7') && d.length === 10) d = '0' + d;
  return d;
}

function computeFutureIsoDate(days: number): string {
  const safe = Math.max(1, Math.min(3650, Math.round(days || 30)));
  const dt = new Date();
  dt.setUTCDate(dt.getUTCDate() + safe);
  return dt.toISOString().slice(0, 10);
}

function generateStrongPassword(len = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$%';
  const all = upper + lower + digits + symbols;
  const pick = (pool: string) => pool[Math.floor(Math.random() * pool.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < len) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

let returnFlash: { rid: string; until: number; scrolled: boolean } | null = null;

export const UnifiedPartnersAccountsSection: React.FC<UnifiedPartnersAccountsSectionProps> = ({
  session,
  plans,
  pageTitle,
  canManagePartners,
  canCreatePartner = canManagePartners,
  canSuspendPartner = canManagePartners,
  canEditPartnerProfile = canManagePartners,
  canEditPartnerLinks = canManagePartners,
  canDeletePartner,
  canExtendSubscription,
  canEditPartnerPlan,
  canImpersonatePartner,
  onNavigate,
  onRefresh,
  showToast,
}) => {
  const [records, setRecords] = useState<ManagedAccountRecord[]>([]);
  const [stats, setStats] = useState<AccountsStats>(EMPTY_STATS);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [searchQuery, setSearchQuery] = useNavState<string>('partners:search', '');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [filterType, setFilterType] = useNavState<UnifiedFilter>('partners:filter', 'all');

  // Unified "اتخذ إجراء" modal state
  const [actionTarget, setActionTarget] = useState<ManagedAccountRecord | null>(null);
  const [actionView, setActionView] = useState<ActionModalView>('menu');
  const [modalError, setModalError] = useState('');
  const [isSavingAction, setIsSavingAction] = useState(false);
  const [impersonatingRid, setImpersonatingRid] = useState<string | null>(null);

  // Plan & Duration state inside action modal
  const [grantPlanId, setGrantPlanId] = useState('');
  const [grantDurationDays, setGrantDurationDays] = useState<number>(30);
  const [grantIsPaid, setGrantIsPaid] = useState(true);
  const [grantExtend, setGrantExtend] = useState(true);

  // Edit account & project details inside action modal
  const [editPhone, setEditPhone] = useState('');
  const [editProjectName, setEditProjectName] = useState('');
  const [editProjectType, setEditProjectType] = useState('restaurant');
  const [editOwnerName, setEditOwnerName] = useState('');
  const [editRole, setEditRole] = useState<'admin' | 'partner'>('partner');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);

  // Edit Menu Slug, Subdomain & Socials inside action modal
  const [editSlug, setEditSlug] = useState('');
  const [editInstagram, setEditInstagram] = useState('');
  const [editFacebook, setEditFacebook] = useState('');
  const [editTiktok, setEditTiktok] = useState('');
  const [editX, setEditX] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');

  // Delete confirmation inside action modal
  const [confirmRealOwnerDelete, setConfirmRealOwnerDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Add Account & Project Modal (Overhauled 360°)
  const [showAddModal, setShowAddModal] = useState(false);
  const [newRole, setNewRole] = useState<'partner' | 'admin'>('partner');
  const [newProjectName, setNewProjectName] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newProjectType, setNewProjectType] = useState('restaurant');
  const [newCurrency, setNewCurrency] = useState('د.ع');
  const [newCustomSlug, setNewCustomSlug] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newWhatsapp, setNewWhatsapp] = useState('');
  const [newPlanId, setNewPlanId] = useState(plans[0]?.id || 'starter');
  const [newDurationDays, setNewDurationDays] = useState<number>(30);
  const [newIsPaid, setNewIsPaid] = useState(Boolean(plans[0] ? Number(plans[0].pr || 0) > 0 : true));
  const [newVerifiedPartner, setNewVerifiedPartner] = useState(false);
  const [newActiveImmediately, setNewActiveImmediately] = useState(true);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newAllowOtpOnly, setNewAllowOtpOnly] = useState(false);
  const [addError, setAddError] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [createdResult, setCreatedResult] = useState<{
    account: ManagedAccountRecord;
    phone: string;
    password: string;
    slug: string;
    projectName: string;
    role: 'partner' | 'admin';
    expiresAt?: string;
    copied?: boolean;
  } | null>(null);
  const addModalBodyRef = useRef<HTMLDivElement | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    setErrorMessage('');
    try {
      const res = await fetchAccountsApi();
      setRecords(res.accounts || []);
      setStats(res.stats || EMPTY_STATS);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر تحميل البيانات من الخادم');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openActionModal = (item: ManagedAccountRecord) => {
    const matchedPlan =
      plans.find((pl) => (item.planId && pl.id === item.planId) || (item.planName && pl.n === item.planName)) ||
      plans[0];

    setActionTarget(item);
    setActionView('menu');
    setGrantPlanId(matchedPlan?.id || 'starter');
    setGrantDurationDays(30);
    setGrantIsPaid(Boolean(item.isPaid ?? (matchedPlan ? matchedPlan.pr > 0 : false)));

    setEditPhone(item.phone === '-' ? '' : item.phone);
    setEditProjectName(item.projectName || item.restaurantName || '');
    setEditProjectType(
      item.projectType && PROJECT_TYPE_OPTIONS.some((o) => o.value === item.projectType)
        ? item.projectType
        : 'restaurant'
    );
    setEditOwnerName(item.name || '');
    setEditRole(item.role === 'admin' ? 'admin' : 'partner');
    setEditNewPassword('');
    setEditEmail(item.email && item.email.includes('@') ? item.email : '');
    setShowEditPassword(false);
    setGrantExtend(true);

    setEditSlug(item.slug || '');
    setEditInstagram(item.social?.instagram || '');
    setEditFacebook(item.social?.facebook || '');
    setEditTiktok(item.social?.tiktok || '');
    setEditX(item.social?.x || '');
    setEditWhatsapp(item.social?.whatsapp || '');

    setConfirmRealOwnerDelete(false);
    setModalError('');
  };

  const handleGrantPlanAndDuration = async () => {
    if (!actionTarget) return;
    if (!canEditPartnerPlan && !canExtendSubscription) {
      setModalError('ليس لديك صلاحية تعديل الباقات أو المدد');
      return;
    }
    const safeDays = Math.max(1, Math.min(3650, Number(grantDurationDays) || 30));
    const chosenPlan = plans.find((pl) => pl.id === grantPlanId || pl.n === grantPlanId) || plans[0];

    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, {
        planId: chosenPlan?.id || grantPlanId,
        planName: chosenPlan?.n || 'الباقة المحددة',
        isPaid: grantIsPaid,
        durationDays: safeDays,
        extendFromCurrent: Boolean(grantExtend && actionTarget.expiresAt && actionTarget.expiresAt > today()),
        active: true,
        projectName: editProjectName.trim() || actionTarget.projectName || actionTarget.name,
        projectType: editProjectType,
      });

      logActivity(
        session.phone || session.email || 'المدير',
        'إعطاء باقة وتحديد المدة',
        `تم منح "${chosenPlan?.n || grantPlanId}" لمدة ${safeDays} يوم لـ ${res.account.projectName || res.account.phone}`,
        'plan'
      );

      await syncFromServer();
      await loadData(true);
      onRefresh();
      setActionTarget(res.account);
      setActionView('menu');
      showToast('تم تطبيق التغيرات');
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر حفظ الباقة والمدة');
    } finally {
      setIsSavingAction(false);
    }
  };

  const afterAccountSaved = async (account: ManagedAccountRecord) => {
    await syncFromServer();
    await loadData(true);
    onRefresh();
    setActionTarget(account);
    setActionView('menu');
    showToast('تم تطبيق التغيرات');
  };

  const handleSaveLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget || !canEditPartnerProfile) return;
    const phone = editPhone.trim();
    const email = editEmail.trim().toLowerCase();
    const password = editNewPassword.trim();
    const noAccountYet = actionTarget.source === 'restaurant';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setModalError('صيغة البريد الإلكتروني غير صحيحة');
      return;
    }
    if (password && password.length < 8) {
      setModalError('كلمة المرور لازم تكون 8 خانات على الأقل');
      return;
    }
    if (noAccountYet && !password) {
      setModalError('اكتب كلمة مرور حتى ينربط حساب دخول بهذا المنيو');
      return;
    }
    if (!phone && !email) {
      setModalError('لازم يكون عنده رقم هاتف أو إيميل للدخول');
      return;
    }
    const oldPhone = actionTarget.phone === '-' ? '' : actionTarget.phone || '';
    const oldEmail = (actionTarget.email || '').trim().toLowerCase();
    const payload: Parameters<typeof updateAccountApi>[1] = {};
    if (phone !== oldPhone) payload.phone = phone;
    if (email && (email !== oldEmail || noAccountYet)) payload.email = email;
    if (password) payload.newPassword = password;
    if (!Object.keys(payload).length) {
      setActionView('menu');
      return;
    }
    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, payload);
      logActivity(
        session.phone || session.email || 'المدير',
        'تعديل بيانات الدخول',
        `${res.account.projectName || res.account.phone}${password ? ' (كلمة مرور جديدة)' : ''}`,
        'restaurant'
      );
      setEditNewPassword('');
      await afterAccountSaved(res.account);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الدخول');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget || !canEditPartnerProfile) return;
    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, {
        projectName: editProjectName.trim(),
        projectType: editProjectType,
        name: editOwnerName.trim(),
        ...(actionTarget.isProtected || actionTarget.role === 'telegram_only' || actionTarget.source !== 'account'
          ? {}
          : { role: editRole }),
      });
      logActivity(
        session.phone || session.email || 'المدير',
        'تعديل بيانات المشروع',
        `${res.account.projectName || res.account.phone}`,
        'restaurant'
      );
      await afterAccountSaved(res.account);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر حفظ بيانات المشروع');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleQuickExtend = async (days: number) => {
    if (!actionTarget || (!canEditPartnerPlan && !canExtendSubscription)) return;
    const plan =
      plans.find((pl) => (actionTarget.planId && pl.id === actionTarget.planId) || pl.n === actionTarget.planName) ||
      plans[0];
    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, {
        planId: plan?.id || actionTarget.planId,
        planName: plan?.n || actionTarget.planName,
        isPaid: Boolean(actionTarget.isPaid ?? (plan ? Number(plan.pr || 0) > 0 : false)),
        durationDays: days,
        extendFromCurrent: true,
        active: true,
      });
      logActivity(
        session.phone || session.email || 'المدير',
        'تمديد الاشتراك',
        `+${days} يوم لـ ${res.account.projectName || res.account.phone}`,
        'plan'
      );
      await afterAccountSaved(res.account);
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر تمديد الاشتراك');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleSavePartnerLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionTarget || !canEditPartnerLinks) return;

    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, {
        slug: editSlug.trim(),
        social: {
          instagram: editInstagram.trim(),
          facebook: editFacebook.trim(),
          tiktok: editTiktok.trim(),
          x: editX.trim(),
          whatsapp: editWhatsapp.trim(),
        },
      });

      logActivity(
        session.phone || session.email || 'المدير',
        'تعديل رابط المنيو والسوشيال',
        `${res.account.projectName || res.account.phone} -> /${res.account.slug || res.account.rid || ''}`,
        'restaurant'
      );

      await syncFromServer();
      await loadData(true);
      onRefresh();
      setActionTarget(res.account);
      setActionView('menu');
      showToast('تم تطبيق التغيرات');
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر حفظ رابط المنيو');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleToggleSuspend = async () => {
    if (!actionTarget || actionTarget.isProtected || !canSuspendPartner) return;
    const nextActive = !actionTarget.active;
    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, { active: nextActive });
      logActivity(
        session.phone || session.email || 'المدير',
        nextActive ? 'تفعيل حساب' : 'إيقاف حساب',
        `${actionTarget.projectName || actionTarget.phone}`,
        'restaurant'
      );
      await syncFromServer();
      await loadData(true);
      onRefresh();
      setActionTarget(res.account);
      showToast('تم تطبيق التغيرات');
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر تغيير حالة الحساب');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleToggleVerifyPartner = async () => {
    if (!actionTarget || !actionTarget.rid || (!canEditPartnerProfile && !canManagePartners)) return;
    const nextVerified = !actionTarget.verifiedPartner;
    setIsSavingAction(true);
    setModalError('');
    try {
      const res = await updateAccountApi(actionTarget.id, { verifiedPartner: nextVerified });
      logActivity(
        session.phone || session.email || 'المدير',
        nextVerified ? 'توثيق شريك' : 'إلغاء توثيق شريك',
        `${actionTarget.projectName || actionTarget.phone}`,
        'restaurant'
      );
      await syncFromServer();
      await loadData(true);
      onRefresh();
      setActionTarget(res.account);
      showToast(nextVerified ? 'تم توثيق الشريك بنجاح' : 'تم إلغاء توثيق الشريك');
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر تحديث حالة توثيق الشريك');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleConfirmDelete = async () => {
    const isSelfAccount = Boolean(actionTarget?.isCurrentUser || (session.accountId && actionTarget?.id === session.accountId));
    if (!actionTarget || actionTarget.isProtected || isSelfAccount || !canDeletePartner) return;
    setIsDeleting(true);
    setModalError('');
    try {
      await deleteAccountApi(actionTarget.id, false);
      logActivity(
        session.phone || session.email || 'المدير',
        'حذف حساب ومشروع نهائياً',
        `${actionTarget.projectName || actionTarget.name} (${actionTarget.phone})`,
        'restaurant'
      );
      setActionTarget(null);
      setActionView('menu');
      await syncFromServer();
      await loadData(true);
      onRefresh();
      showToast('تم تطبيق التغيرات');
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'تعذر حذف السجل');
    } finally {
      setIsDeleting(false);
    }
  };

  const canCreateAdminRole = !session.staffId && Boolean(session.admin);

  const resetAddModalForm = useCallback(() => {
    const defaultPlan = plans[0];
    setNewRole('partner');
    setNewProjectName('');
    setNewOwnerName('');
    setNewPhone('');
    setNewEmail('');
    setNewProjectType('restaurant');
    setNewCurrency('د.ع');
    setNewCustomSlug('');
    setNewAddress('');
    setNewWhatsapp('');
    setNewPlanId(defaultPlan?.id || 'starter');
    setNewDurationDays(30);
    setNewIsPaid(Boolean(defaultPlan ? Number(defaultPlan.pr || 0) > 0 : true));
    setNewVerifiedPartner(false);
    setNewActiveImmediately(true);
    setNewPassword('');
    setShowNewPassword(false);
    setNewAllowOtpOnly(false);
    setAddError('');
    setCreatedResult(null);
    window.requestAnimationFrame(() => {
      if (addModalBodyRef.current) {
        addModalBodyRef.current.scrollTop = 0;
      }
    });
  }, [plans]);

  const cleanNewPhoneDigits = normalizePhoneDigitsForCheck(newPhone);
  const duplicatePhoneMatch = useMemo(() => {
    if (cleanNewPhoneDigits.length < 7) return null;
    return (
      records.find((r) => {
        const rd = normalizePhoneDigitsForCheck(r.phone || r.identifier || '');
        return rd && rd === cleanNewPhoneDigits;
      }) || null
    );
  }, [records, cleanNewPhoneDigits]);

  const cleanNewEmail = newEmail.trim().toLowerCase();
  const duplicateEmailMatch = useMemo(() => {
    if (!cleanNewEmail || !cleanNewEmail.includes('@')) return null;
    return (
      records.find((r) => (r.email || '').trim().toLowerCase() === cleanNewEmail) || null
    );
  }, [records, cleanNewEmail]);

  const normalizedCustomSlug = useMemo(
    () => newCustomSlug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, ''),
    [newCustomSlug]
  );

  const duplicateSlugMatch = useMemo(() => {
    if (normalizedCustomSlug.length < 3) return null;
    return (
      records.find(
        (r) =>
          (r.slug || '').toLowerCase() === normalizedCustomSlug ||
          (r.subdomain || '').toLowerCase() === normalizedCustomSlug
      ) || null
    );
  }, [records, normalizedCustomSlug]);

  const handleAddPartnerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreatePartner) return;

    const trimmedPhone = newPhone.trim();
    const digitsCount = trimmedPhone.replace(/\D/g, '').length;
    if (!trimmedPhone || digitsCount < 7) {
      setAddError('يرجى إدخال رقم هاتف صحيح للحساب (7 أرقام فأكثر)');
      return;
    }
    if (duplicatePhoneMatch) {
      setAddError(
        `رقم الهاتف مسجل مسبقاً (${duplicatePhoneMatch.projectName || duplicatePhoneMatch.name})`
      );
      return;
    }
    if (cleanNewEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNewEmail)) {
      setAddError('صيغة البريد الإلكتروني غير صحيحة');
      return;
    }
    if (duplicateEmailMatch) {
      setAddError('البريد الإلكتروني مستخدم في حساب آخر');
      return;
    }

    if (newRole === 'partner' && !newProjectName.trim()) {
      setAddError('يرجى إدخال اسم المشروع أو المطعم');
      return;
    }

    if (newRole === 'partner' && newCustomSlug.trim()) {
      if (normalizedCustomSlug.length < 3) {
        setAddError('الرابط المخصص يجب أن يتكون من 3 أحرف أو أرقام إنجليزية على الأقل');
        return;
      }
      if (duplicateSlugMatch) {
        setAddError(`الرابط "${normalizedCustomSlug}" محجوز لحساب آخر`);
        return;
      }
    }

    const trimmedPassword = newPassword.trim();
    const passwordRequired = newRole === 'admin' || !newAllowOtpOnly;
    if (passwordRequired && trimmedPassword.length < 8) {
      setAddError(
        newRole === 'admin'
          ? 'حساب الإدارة يتطلب كلمة مرور من 8 خانات على الأقل'
          : 'أدخل كلمة مرور من 8 خانات على الأقل (أو فعّل الدخول عبر تيليجرام فقط)'
      );
      return;
    }
    if (trimmedPassword && trimmedPassword.length < 8) {
      setAddError('كلمة المرور يجب أن تكون 8 خانات على الأقل');
      return;
    }

    const chosenPlan = plans.find((pl) => pl.id === newPlanId || pl.n === newPlanId) || plans[0];
    const safeDays = Math.max(1, Math.min(3650, Number(newDurationDays) || 30));

    setIsAdding(true);
    setAddError('');
    try {
      const res = await createPartnerApi({
        role: newRole,
        phone: trimmedPhone,
        ...(cleanNewEmail ? { email: cleanNewEmail } : {}),
        ...(newRole === 'partner'
          ? {
              projectName: newProjectName.trim(),
              ownerName: newOwnerName.trim() || newProjectName.trim(),
              projectType: newProjectType,
              planId: chosenPlan?.id || 'starter',
              planName: chosenPlan?.n || 'الباقة الاقتصادية',
              durationDays: safeDays,
              isPaid: newIsPaid,
              currency: newCurrency,
              ...(normalizedCustomSlug ? { slug: normalizedCustomSlug } : {}),
              ...(newAddress.trim() ? { address: newAddress.trim() } : {}),
              ...(newWhatsapp.trim() ? { whatsapp: newWhatsapp.trim() } : {}),
              verifiedPartner: newVerifiedPartner,
            }
          : {
              ownerName: newOwnerName.trim() || 'مدير النظام',
            }),
        active: newActiveImmediately,
        ...(trimmedPassword ? { password: trimmedPassword } : {}),
      });

      logActivity(
        session.phone || session.email || 'المدير',
        newRole === 'admin' ? 'إضافة حساب إداري' : 'إضافة شريك جديد',
        newRole === 'admin'
          ? `${newOwnerName.trim() || trimmedPhone} (${trimmedPhone})`
          : `${newProjectName.trim()} · ${chosenPlan?.n || 'الباقة الاقتصادية'} (${safeDays} يوم)`,
        newRole === 'admin' ? 'auth' : 'restaurant'
      );

      setCreatedResult({
        account: res.account,
        phone: trimmedPhone,
        password: trimmedPassword,
        slug: res.restaurant?.slug || res.account.slug || res.account.rid || '',
        projectName:
          newRole === 'admin'
            ? newOwnerName.trim() || 'مدير النظام'
            : newProjectName.trim(),
        role: newRole,
        expiresAt: res.account.expiresAt,
        copied: false,
      });

      await syncFromServer();
      await loadData(true);
      onRefresh();
      showToast('تم إنشاء الحساب بنجاح');
    } catch (err: unknown) {
      setAddError(err instanceof Error ? err.message : 'تعذر إضافة الحساب');
    } finally {
      setIsAdding(false);
    }
  };

  const handleImpersonate = async (rid: string) => {
    if (!canImpersonatePartner) {
      showToast('ليس لديك صلاحية الدخول كشريك');
      return;
    }
    if (impersonatingRid) return;
    setImpersonatingRid(rid);
    try {
      const res = await impersonateWithServer(rid);
      // remember this exact spot (section, search, filter, page, scroll) to come back to
      const point = res.ok ? saveNavReturnPoint('admin', { rid }) : null;
      if (!res.ok) {
        showToast(res.error || 'تعذر فتح لوحة الشريك');
        return;
      }
      setSession({
        ...session,
        ...(res.session || {}),
        personalRid: res.session?.personalRid ?? session.personalRid,
        rid,
        admin: true,
        menuLoggedOut: false,
      });
      const knownSlug = records.find((a) => a.rid === rid)?.slug;
      const dashPath = getImpersonationDashboardPath(rid, knownSlug);
      onNavigate(point ? `${dashPath}${dashPath.includes('?') ? '&' : '?'}mpret=${point.idx}` : dashPath);
    } finally {
      setImpersonatingRid(null);
    }
  };

  const todayStr = today();

  const planPriceMap = useMemo(() => {
    const map = new Map<string, number>();
    plans.forEach((p) => {
      if (p.id) map.set(p.id, Number(p.pr || 0));
      if (p.n) map.set(p.n, Number(p.pr || 0));
    });
    return map;
  }, [plans]);

  const isExpiredAccount = useCallback(
    (item: ManagedAccountRecord) =>
      item.role !== 'admin' && Boolean(!item.active || (item.expiresAt && item.expiresAt < todayStr)),
    [todayStr]
  );

  const isIncompleteAccount = useCallback(
    (item: ManagedAccountRecord) =>
      item.role === 'telegram_only' || (item.role === 'partner' && (!item.rid || item.done !== 1)),
    []
  );

  const filteredRecords = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return records
      .filter((item) => {
        if (filterType === 'highest' && !item.isPaid) return false;
        if (filterType === 'incomplete' && !isIncompleteAccount(item)) return false;
        if (filterType === 'admin' && item.role !== 'admin') return false;
        if (filterType === 'expired' && !isExpiredAccount(item)) return false;

        if (!q) return true;
        return (
          item.phone.toLowerCase().includes(q) ||
          (item.email || '').toLowerCase().includes(q) ||
          (item.projectPhone || '').toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          (item.projectName || '').toLowerCase().includes(q) ||
          (item.restaurantName || '').toLowerCase().includes(q) ||
          (item.projectTypeLabel || '').toLowerCase().includes(q) ||
          (item.planName || '').toLowerCase().includes(q) ||
          (item.slug || '').toLowerCase().includes(q) ||
          (item.telegramUsername || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (filterType === 'highest') {
          const pa = planPriceMap.get(a.planId || a.planName || '') || 0;
          const pb = planPriceMap.get(b.planId || b.planName || '') || 0;
          const priceDiff = pb - pa;
          if (priceDiff !== 0) return priceDiff;
        }
        if (filterType === 'newest' || filterType === 'all') {
          const da = a.registrationDate || '';
          const db = b.registrationDate || '';
          if (db !== da) return db.localeCompare(da);
        }
        return 0;
      });
  }, [records, filterType, deferredSearchQuery, planPriceMap, isIncompleteAccount, isExpiredAccount]);

  const { paidCount, incompleteCount, adminCount, expiredCount } = useMemo(
    () => ({
      paidCount: records.filter((r) => r.isPaid && r.rid !== 'demo').length,
      incompleteCount: records.filter(isIncompleteAccount).length,
      adminCount: records.filter((r) => r.role === 'admin').length,
      expiredCount: records.filter(isExpiredAccount).length,
    }),
    [records, isIncompleteAccount, isExpiredAccount]
  );

  const accountsPager = usePagedList(filteredRecords, 'admin_accounts', `${deferredSearchQuery}|${filterType}`);
  const visibleRecords = accountsPager.pageItems;

  // Came back from a partner's dashboard: flash that partner so you see where you were.
  // (kept at module level so a quick re-mount right after returning still shows it)
  const [flashRid, setFlashRid] = useState<string | null>(null);
  const [pageShowTick, setPageShowTick] = useState(0);
  useEffect(() => {
    // browser back-cache restores the page without re-mounting: check again
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPageShowTick((n) => n + 1);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);
  useEffect(() => {
    if (isLoading || records.length === 0) return;
    const now = Date.now();
    if (!returnFlash || returnFlash.until < now) {
      const point = getReturnPoint('admin');
      if (!point?.rid || point.mpk !== getNavState().mpk) return;
      clearReturnPoint('admin');
      returnFlash = { rid: point.rid, until: now + 2800, scrolled: false };
    }
    const flash = returnFlash;
    setFlashRid(flash.rid);
    const scrollTimer = window.setTimeout(() => {
      if (flash.scrolled) return;
      flash.scrolled = true;
      const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-acc-rid="${CSS.escape(flash.rid)}"]`)).find(
        (n) => n.getClientRects().length > 0
      );
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.top < 70 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, 700);
    const endTimer = window.setTimeout(() => setFlashRid(null), Math.max(0, flash.until - now));
    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(endTimer);
    };
  }, [isLoading, records.length, pageShowTick]);

  /** Plan name on top, time left below — plain text, no tags. */
  const renderSubscriptionCell = (item: ManagedAccountRecord) => {
    if (item.role === 'telegram_only') {
      return (
        <div className="mp-acc-sub">
          <b className="mp-acc-sub-plan">لم يكمل التسجيل</b>
          <span className="mp-acc-sub-left">بانتظار إنشاء المنيو</span>
        </div>
      );
    }

    const isStopped = item.role !== 'admin' && !item.active;
    const planLabel =
      item.planName ||
      (item.role === 'admin' && !item.rid ? item.roleLabel || 'مالك المنصة' : 'مجاني');
    const left = isStopped
      ? { text: 'الحساب موقوف', bad: true }
      : item.expiresAt
      ? describeTimeLeft(item.expiresAt, todayStr)
      : { text: item.role === 'admin' ? 'بدون تاريخ انتهاء' : 'غير محدد المدة', bad: false };

    return (
      <div className="mp-acc-sub">
        <b className="mp-acc-sub-plan">{planLabel}</b>
        <span className={`mp-acc-sub-left${left.bad ? ' is-bad' : ''}`}>{left.text}</span>
      </div>
    );
  };

  /** Email on top (or a clear "no email" line), project name below. */
  const renderEmailCell = (item: ManagedAccountRecord) => (
    <div className="mp-acc-email-cell">
      <div className="mp-acc-email-line">
        {item.isProtected && <Crown size={14} style={{ color: '#f59e0b', flexShrink: 0 }} />}
        {item.email ? (
          <b dir="ltr" className="mp-acc-email" title={item.email}>
            {item.email}
          </b>
        ) : (
          <span className="mp-acc-no-email">بدون بريد إلكتروني</span>
        )}
      </div>
      <div className="muted mp-acc-project-line">
        <VerifiedPartnerName
          name={
            item.projectName ||
            item.restaurantName ||
            (item.role === 'admin' ? 'إدارة المنصة' : item.name || 'بدون مشروع')
          }
          verified={Boolean(item.verifiedPartner)}
          badgeSize={13}
        />
      </div>
    </div>
  );

  const phoneOf = (item: ManagedAccountRecord): string => {
    const candidates = [item.projectPhone, item.phone];
    const hit = candidates.find((x) => x && x !== '-' && !x.includes('@'));
    return hit || '';
  };

  const renderRowActions = (item: ManagedAccountRecord, mobile = false) => (
    <>
      {item.rid && canImpersonatePartner && (
        <button
          type="button"
          className="btn s mp-acc-eye-btn mp-acc-login-icon"
          disabled={Boolean(impersonatingRid)}
          onClick={() => handleImpersonate(item.rid!)}
          title="دخول للوحة التحكم"
          aria-label="دخول للوحة التحكم"
        >
          {impersonatingRid === item.rid ? (
            <Loader2 size={mobile ? 15 : 14} className="animate-spin" />
          ) : (
            <Settings size={mobile ? 15 : 14} />
          )}
        </button>
      )}
      {item.rid && (
        <button
          type="button"
          className="btn s mp-acc-eye-btn"
          onClick={() =>
            onNavigate(
              item.rid === 'demo' && (!item.slug || item.slug === 'cap-burger')
                ? '/cap'
                : `/${item.slug || item.rid}`
            )
          }
          title="فتح المنيو"
          aria-label="فتح المنيو"
        >
          <Eye size={mobile ? 15 : 14} />
        </button>
      )}
      <button type="button" className="btn s p mp-acc-do-btn" onClick={() => openActionModal(item)}>
        اتخذ إجراء
      </button>
    </>
  );

  const isSelfTarget = Boolean(
    actionTarget && (actionTarget.isCurrentUser || (session.accountId && actionTarget.id === session.accountId))
  );
  const targetMenuUrl = actionTarget?.rid
    ? actionTarget.subdomain
      ? `https://${actionTarget.subdomain}.menuplus.io`
      : `https://menuplus.io/${
          actionTarget.rid === 'demo' && (!actionTarget.slug || actionTarget.slug === 'cap-burger')
            ? 'cap'
            : actionTarget.slug || actionTarget.rid
        }`
    : '';
  const targetWaPhone = (() => {
    const d = normalizePhoneDigitsForCheck(actionTarget?.projectPhone || actionTarget?.phone || '');
    return d.length >= 10 ? `964${d.replace(/^0/, '')}` : '';
  })();
  const grantBaseIso =
    grantExtend && actionTarget?.expiresAt && actionTarget.expiresAt > todayStr ? actionTarget.expiresAt : todayStr;
  const grantEndIso = (() => {
    const dt = new Date(`${grantBaseIso.slice(0, 10)}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + Math.max(1, Math.min(3650, Number(grantDurationDays) || 30)));
    return dt.toISOString().slice(0, 10);
  })();
  const VIEW_TITLES: Record<ActionModalView, string> = {
    menu: '',
    plan: 'الباقة والمدة',
    login: 'بيانات الدخول',
    project: 'بيانات المشروع',
    links: 'رابط المنيو والسوشيال',
    subdomain: 'السب دومين',
    delete: 'حذف الحساب',
  };

  const renderActRow = (opts: {
    key: string;
    icon: React.ReactNode;
    label: string;
    hint?: string;
    onClick: () => void;
    tone?: 'default' | 'good' | 'danger';
    disabled?: boolean;
    end?: React.ReactNode;
  }) => (
    <button
      key={opts.key}
      type="button"
      className={`mp-ax-row is-${opts.tone || 'default'}`}
      onClick={opts.onClick}
      disabled={opts.disabled}
    >
      <span className="mp-ax-row-ico">{opts.icon}</span>
      <span className="mp-ax-row-txt">
        <b>{opts.label}</b>
        {opts.hint ? <small>{opts.hint}</small> : null}
      </span>
      {opts.end ?? <ChevronLeft size={16} className="mp-ax-row-chev" />}
    </button>
  );

  const actionModalContent =
    actionTarget && typeof document !== 'undefined'
      ? createPortal(
          <div className="mp-act-backdrop" onClick={() => setActionTarget(null)}>
            <div
              className="mp-act-modal-box mp-ax"
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label={`إدارة ${actionTarget.projectName || actionTarget.name}`}
            >
              <div className="mp-ax-head">
                {actionView !== 'menu' ? (
                  <button
                    type="button"
                    className="mp-ax-icon-btn"
                    aria-label="رجوع"
                    onClick={() => {
                      setModalError('');
                      setActionView('menu');
                    }}
                  >
                    <ArrowRight size={17} />
                  </button>
                ) : (
                  <span className="mp-ax-avatar" aria-hidden="true">
                    {(actionTarget.projectName || actionTarget.name || '؟').trim().charAt(0)}
                  </span>
                )}
                <div className="mp-ax-head-txt">
                  {actionView === 'menu' ? (
                    <>
                      <h3>
                        <VerifiedPartnerName
                          name={actionTarget.projectName || actionTarget.name}
                          verified={Boolean(actionTarget.verifiedPartner)}
                          badgeSize={16}
                        />
                      </h3>
                      <div className="mp-ax-head-sub">
                        <span className={`mp-ax-dot ${actionTarget.active ? 'is-on' : 'is-off'}`} />
                        <span>{actionTarget.active ? 'نشط' : 'موقوف'}</span>
                        <span className="mp-ax-sep">·</span>
                        <span className="tabular-nums" dir="ltr">
                          {actionTarget.phone && actionTarget.phone !== '-' ? actionTarget.phone : actionTarget.email || '—'}
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <h3>{VIEW_TITLES[actionView]}</h3>
                      <div className="mp-ax-head-sub">
                        <span>{actionTarget.projectName || actionTarget.name}</span>
                      </div>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="mp-ax-icon-btn"
                  onClick={() => setActionTarget(null)}
                  aria-label="إغلاق"
                >
                  <X size={17} />
                </button>
              </div>

              <div className="mp-act-modal-body mp-ax-body">
                {modalError && (
                  <div className="mp-act-error" role="alert">
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{modalError}</span>
                  </div>
                )}

                {/* MENU */}
                {actionView === 'menu' && (
                  <div className="mp-ax-menu">
                    {actionTarget.role !== 'admin' && (
                      <div className="mp-ax-summary">
                        <div>
                          <small>الباقة</small>
                          <b>{actionTarget.planName || '—'}</b>
                        </div>
                        <div>
                          <small>الاشتراك</small>
                          {actionTarget.expiresAt ? (
                            (() => {
                              const left = describeTimeLeft(actionTarget.expiresAt, todayStr);
                              return <b className={left.bad ? 'is-bad' : ''}>{left.text}</b>;
                            })()
                          ) : (
                            <b>—</b>
                          )}
                        </div>
                        <div>
                          <small>الدخول</small>
                          <b className={actionTarget.hasPassword ? '' : 'is-bad'}>
                            {actionTarget.hasPassword
                              ? 'بكلمة مرور'
                              : actionTarget.source === 'restaurant'
                              ? 'بدون حساب'
                              : 'بدون كلمة مرور'}
                          </b>
                        </div>
                      </div>
                    )}

                    {!actionTarget.isProtected &&
                      actionTarget.role !== 'admin' &&
                      (canEditPartnerPlan || canExtendSubscription) && (
                        <div className="mp-ax-group">
                          <div className="mp-ax-group-title">الاشتراك</div>
                          {renderActRow({
                            key: 'plan',
                            icon: <Crown size={17} />,
                            label: 'تغيير الباقة والمدة',
                            hint: 'اختر الباقة وحدد عدد الأيام',
                            onClick: () => {
                              setModalError('');
                              setActionView('plan');
                            },
                          })}
                          {renderActRow({
                            key: 'extend',
                            icon: <RefreshCw size={17} />,
                            label: 'تمديد 30 يوم على نفس الباقة',
                            hint: actionTarget.expiresAt ? `ينتهي حالياً ${actionTarget.expiresAt}` : undefined,
                            disabled: isSavingAction,
                            onClick: () => void handleQuickExtend(30),
                            end: isSavingAction ? <Loader2 size={15} className="animate-spin" /> : undefined,
                          })}
                        </div>
                      )}

                    {canEditPartnerProfile && (
                      <div className="mp-ax-group">
                        <div className="mp-ax-group-title">الحساب</div>
                        {actionTarget.role !== 'telegram_only' &&
                          renderActRow({
                            key: 'login',
                            icon: <KeyRound size={17} />,
                            label: 'بيانات الدخول',
                            hint: 'الإيميل ورقم الهاتف وكلمة المرور',
                            onClick: () => {
                              setModalError('');
                              setActionView('login');
                            },
                          })}
                        {renderActRow({
                          key: 'project',
                          icon: <Pencil size={17} />,
                          label: 'بيانات المشروع',
                          hint: 'الاسم والنوع وصاحب الحساب',
                          onClick: () => {
                            setModalError('');
                            setActionView('project');
                          },
                        })}
                        {actionTarget.rid &&
                          renderActRow({
                            key: 'verify',
                            icon: <BadgeCheck size={17} />,
                            label: 'توثيق شريك',
                            hint: actionTarget.verifiedPartner
                              ? 'موثّق — اضغط للإلغاء'
                              : 'تظهر علامة التوثيق بجانب الاسم',
                            tone: actionTarget.verifiedPartner ? 'good' : 'default',
                            disabled: isSavingAction,
                            onClick: () => void handleToggleVerifyPartner(),
                            end: (
                              <span
                                className={`mp-ax-switch ${actionTarget.verifiedPartner ? 'is-on' : ''}`}
                                aria-hidden="true"
                              />
                            ),
                          })}
                      </div>
                    )}

                    {actionTarget.rid && (
                      <div className="mp-ax-group">
                        <div className="mp-ax-group-title">المنيو</div>
                        <div className="mp-ax-quick">
                          <button
                            type="button"
                            onClick={() => {
                              const slugOrRid =
                                actionTarget.rid === 'demo' && (!actionTarget.slug || actionTarget.slug === 'cap-burger')
                                  ? 'cap'
                                  : actionTarget.slug || actionTarget.rid!;
                              setActionTarget(null);
                              onNavigate(`/${slugOrRid}`);
                            }}
                          >
                            <Eye size={17} />
                            <span>معاينة</span>
                          </button>
                          {canImpersonatePartner && (
                            <button
                              type="button"
                              onClick={() => {
                                const rid = actionTarget.rid!;
                                setActionTarget(null);
                                void handleImpersonate(rid);
                              }}
                            >
                              <Settings size={17} />
                              <span>لوحة التحكم</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              if (!navigator.clipboard) {
                                showToast(targetMenuUrl);
                                return;
                              }
                              void navigator.clipboard
                                .writeText(targetMenuUrl)
                                .then(() => showToast('تم نسخ رابط المنيو'))
                                .catch(() => showToast(targetMenuUrl));
                            }}
                          >
                            <Copy size={17} />
                            <span>نسخ الرابط</span>
                          </button>
                          {targetWaPhone && (
                            <a href={`https://wa.me/${targetWaPhone}`} target="_blank" rel="noopener noreferrer">
                              <Send size={17} />
                              <span>واتساب</span>
                            </a>
                          )}
                        </div>
                        {canEditPartnerLinks &&
                          renderActRow({
                            key: 'links',
                            icon: <Link2 size={17} />,
                            label: 'رابط المنيو والسوشيال',
                            hint: targetMenuUrl.replace(/^https:\/\//, ''),
                            onClick: () => {
                              setModalError('');
                              setActionView('links');
                            },
                          })}
                        {canEditPartnerLinks &&
                          renderActRow({
                            key: 'subdomain',
                            icon: <Globe size={17} />,
                            label: actionTarget.subdomain ? 'السب دومين' : 'إنشاء سب دومين',
                            hint: actionTarget.subdomain
                              ? `${actionTarget.subdomain}.menuplus.io`
                              : 'رابط خاص مثل name.menuplus.io',
                            onClick: () => {
                              setModalError('');
                              setActionView('subdomain');
                            },
                          })}
                      </div>
                    )}

                    {!actionTarget.isProtected &&
                      ((actionTarget.role !== 'telegram_only' && canSuspendPartner) ||
                        (!isSelfTarget && canDeletePartner)) && (
                        <div className="mp-ax-group">
                          <div className="mp-ax-group-title">منطقة الخطر</div>
                          {actionTarget.role !== 'telegram_only' &&
                            canSuspendPartner &&
                            renderActRow({
                              key: 'suspend',
                              icon: actionTarget.active ? <Ban size={17} /> : <CheckCircle2 size={17} />,
                              label: actionTarget.active ? 'إيقاف الحساب مؤقتاً' : 'تفعيل الحساب',
                              hint: actionTarget.active
                                ? 'يتوقف المنيو والدخول لحد ما تفعّله'
                                : 'يرجع المنيو والدخول يشتغلون',
                              tone: actionTarget.active ? 'danger' : 'good',
                              disabled: isSavingAction,
                              onClick: () => void handleToggleSuspend(),
                            })}
                          {!isSelfTarget &&
                            canDeletePartner &&
                            renderActRow({
                              key: 'delete',
                              icon: <Trash2 size={17} />,
                              label: 'حذف الحساب نهائياً',
                              hint: 'يحذف الحساب والمنيو، وما يرجع',
                              tone: 'danger',
                              onClick: () => {
                                setConfirmRealOwnerDelete(false);
                                setModalError('');
                                setActionView('delete');
                              },
                            })}
                        </div>
                      )}

                    {(actionTarget.isProtected || isSelfTarget) && (
                      <div className="mp-act-protected-note">
                        <Shield size={14} style={{ flexShrink: 0 }} />
                        <span>
                          {actionTarget.isProtected
                            ? 'هذا الحساب الإداري محمي من الإيقاف أو الحذف أو تغيير الصلاحية'
                            : 'هذا حسابك النشط حالياً ولا يمكن حذفه أثناء استخدامه'}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* PLAN */}
                {actionView === 'plan' && (
                  <div className="mp-ax-form">
                    <div className="mp-ax-label">الباقة</div>
                    <div className="mp-ax-plans" role="radiogroup" aria-label="اختر الباقة">
                      {plans.map((pl) => {
                        const on = grantPlanId === pl.id;
                        return (
                          <button
                            key={pl.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            className={`mp-ax-plan ${on ? 'is-on' : ''}`}
                            onClick={() => {
                              setGrantPlanId(pl.id);
                              setGrantIsPaid(Number(pl.pr || 0) > 0);
                            }}
                          >
                            <span className="mp-ax-radio">{on ? <Check size={12} strokeWidth={3} /> : null}</span>
                            <b>{pl.n}</b>
                            <small className="tabular-nums">
                              {Number(pl.pr || 0) > 0 ? `${formatNumber(pl.pr)} د.ع` : 'مجانية'}
                            </small>
                          </button>
                        );
                      })}
                    </div>

                    <div className="mp-ax-label">المدة</div>
                    <div className="mp-ax-chips">
                      {DURATION_PRESETS.map((preset) => (
                        <button
                          key={preset.days}
                          type="button"
                          className={grantDurationDays === preset.days ? 'is-on' : ''}
                          onClick={() => setGrantDurationDays(preset.days)}
                        >
                          {preset.label.replace(/\s*\(.*\)/, '')}
                        </button>
                      ))}
                      <label className="mp-ax-days">
                        <input
                          type="number"
                          min={1}
                          max={3650}
                          dir="ltr"
                          inputMode="numeric"
                          value={grantDurationDays}
                          onChange={(e) =>
                            setGrantDurationDays(Math.max(1, Math.min(3650, Number(e.target.value) || 1)))
                          }
                          aria-label="عدد الأيام"
                        />
                        <span>يوم</span>
                      </label>
                    </div>

                    <div className="mp-ax-toggles">
                      {actionTarget.expiresAt && actionTarget.expiresAt > todayStr && (
                        <label className="mp-ax-toggle">
                          <input
                            type="checkbox"
                            checked={grantExtend}
                            onChange={(e) => setGrantExtend(e.target.checked)}
                          />
                          <span className="mp-ax-switch" aria-hidden="true" />
                          <span>أضف المدة فوق الاشتراك الحالي</span>
                        </label>
                      )}
                      <label className="mp-ax-toggle">
                        <input
                          type="checkbox"
                          checked={grantIsPaid}
                          onChange={(e) => setGrantIsPaid(e.target.checked)}
                        />
                        <span className="mp-ax-switch" aria-hidden="true" />
                        <span>اشتراك مدفوع</span>
                      </label>
                    </div>

                    <div className="mp-ax-note">
                      ينتهي الاشتراك في <b className="tabular-nums">{grantEndIso}</b>
                    </div>

                    <button
                      type="button"
                      className="mp-ax-submit"
                      disabled={isSavingAction || !grantPlanId}
                      onClick={() => void handleGrantPlanAndDuration()}
                    >
                      {isSavingAction ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                      <span>تفعيل الباقة</span>
                    </button>
                  </div>
                )}

                {/* LOGIN */}
                {actionView === 'login' && (
                  <form className="mp-ax-form" onSubmit={(e) => void handleSaveLogin(e)}>
                    {actionTarget.source === 'restaurant' && (
                      <div className="mp-ax-info">
                        هذا المنيو ما عنده حساب دخول. اكتب رقم هاتف أو إيميل مع كلمة مرور، وينربط حساب جديد بهذا المنيو.
                      </div>
                    )}
                    <label className="mp-ax-field">
                      <span>رقم الهاتف</span>
                      <div className="mp-ax-input">
                        <Phone size={16} />
                        <input
                          type="tel"
                          dir="ltr"
                          inputMode="tel"
                          autoComplete="off"
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                          placeholder="07xxxxxxxxx"
                        />
                      </div>
                    </label>
                    <label className="mp-ax-field">
                      <span>البريد الإلكتروني</span>
                      <div className="mp-ax-input">
                        <Mail size={16} />
                        <input
                          type="email"
                          dir="ltr"
                          autoComplete="off"
                          value={editEmail}
                          onChange={(e) => setEditEmail(e.target.value)}
                          placeholder="name@example.com"
                        />
                      </div>
                    </label>
                    <label className="mp-ax-field">
                      <span>
                        {actionTarget.source === 'restaurant' || !actionTarget.hasPassword
                          ? 'كلمة المرور'
                          : 'كلمة مرور جديدة (اتركها فارغة للإبقاء)'}
                      </span>
                      <div className="mp-ax-input">
                        <Lock size={16} />
                        <input
                          type={showEditPassword ? 'text' : 'password'}
                          dir="ltr"
                          autoComplete="new-password"
                          value={editNewPassword}
                          onChange={(e) => setEditNewPassword(e.target.value)}
                          placeholder="8 خانات على الأقل"
                        />
                        <button
                          type="button"
                          className="mp-ax-in-btn"
                          aria-label={showEditPassword ? 'إخفاء' : 'إظهار'}
                          onClick={() => setShowEditPassword((v) => !v)}
                        >
                          {showEditPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                        <button
                          type="button"
                          className="mp-ax-in-btn"
                          aria-label="توليد كلمة مرور"
                          title="توليد كلمة مرور"
                          onClick={() => {
                            setEditNewPassword(generateStrongPassword(10));
                            setShowEditPassword(true);
                          }}
                        >
                          <Wand2 size={15} />
                        </button>
                      </div>
                    </label>
                    <div className="mp-ax-note">يقدر يسجّل دخول بالهاتف أو الإيميل مع كلمة المرور هاي.</div>
                    <button type="submit" className="mp-ax-submit" disabled={isSavingAction}>
                      {isSavingAction ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                      <span>حفظ بيانات الدخول</span>
                    </button>
                  </form>
                )}

                {/* PROJECT */}
                {actionView === 'project' && (
                  <form className="mp-ax-form" onSubmit={(e) => void handleSaveProject(e)}>
                    <label className="mp-ax-field">
                      <span>اسم المشروع</span>
                      <div className="mp-ax-input">
                        <Building2 size={16} />
                        <input
                          type="text"
                          value={editProjectName}
                          onChange={(e) => setEditProjectName(e.target.value)}
                          placeholder="اسم المطعم أو المتجر"
                        />
                      </div>
                    </label>
                    <label className="mp-ax-field">
                      <span>اسم صاحب الحساب</span>
                      <div className="mp-ax-input">
                        <User size={16} />
                        <input
                          type="text"
                          value={editOwnerName}
                          onChange={(e) => setEditOwnerName(e.target.value)}
                          placeholder="الاسم الكامل"
                        />
                      </div>
                    </label>
                    <div className="mp-ax-label">نوع المشروع</div>
                    <div className="mp-ax-chips">
                      {PROJECT_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={editProjectType === opt.value ? 'is-on' : ''}
                          onClick={() => setEditProjectType(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {!actionTarget.isProtected &&
                      actionTarget.role !== 'telegram_only' &&
                      actionTarget.source === 'account' && (
                        <>
                          <div className="mp-ax-label">الصلاحية</div>
                          <div className="mp-ax-chips">
                            <button
                              type="button"
                              className={editRole === 'partner' ? 'is-on' : ''}
                              onClick={() => setEditRole('partner')}
                            >
                              شريك متجر
                            </button>
                            <button
                              type="button"
                              className={editRole === 'admin' ? 'is-on' : ''}
                              onClick={() => setEditRole('admin')}
                            >
                              مدير منصة
                            </button>
                          </div>
                        </>
                      )}
                    <button type="submit" className="mp-ax-submit" disabled={isSavingAction}>
                      {isSavingAction ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                      <span>حفظ</span>
                    </button>
                  </form>
                )}

                {/* LINKS */}
                {actionView === 'links' && (
                  <form className="mp-ax-form" onSubmit={(e) => void handleSavePartnerLinks(e)}>
                    <label className="mp-ax-field">
                      <span>رابط المنيو</span>
                      <div className="mp-ax-input is-prefixed" dir="ltr">
                        <em>menuplus.io/</em>
                        <input
                          type="text"
                          dir="ltr"
                          value={editSlug}
                          onChange={(e) => setEditSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                          placeholder="my-store"
                        />
                      </div>
                    </label>
                    {(
                      [
                        ['انستغرام', editInstagram, setEditInstagram, 'https://instagram.com/...'],
                        ['فيسبوك', editFacebook, setEditFacebook, 'https://facebook.com/...'],
                        ['تيك توك', editTiktok, setEditTiktok, 'https://tiktok.com/@...'],
                        ['إكس', editX, setEditX, 'https://x.com/...'],
                        ['واتساب', editWhatsapp, setEditWhatsapp, '07xxxxxxxxx'],
                      ] as const
                    ).map(([label, val, setter, ph]) => (
                      <label key={label} className="mp-ax-field">
                        <span>{label}</span>
                        <div className="mp-ax-input">
                          <input dir="ltr" value={val} onChange={(e) => setter(e.target.value)} placeholder={ph} />
                        </div>
                      </label>
                    ))}
                    <button type="submit" className="mp-ax-submit" disabled={isSavingAction}>
                      {isSavingAction ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                      <span>حفظ</span>
                    </button>
                  </form>
                )}

                {actionView === 'subdomain' && actionTarget.rid && (
                  <div className="mp-ax-form">
                    <CustomSubdomainPanel
                      mode="admin"
                      rid={actionTarget.rid}
                      baseDomain="menuplus.io"
                      notify={showToast}
                      onChanged={(state) => {
                        logActivity(
                          session.phone || session.email || 'المدير',
                          'سب دومين خاص',
                          `${actionTarget.projectName || actionTarget.phone} -> ${
                            state.subdomain ? `${state.subdomain}.menuplus.io` : 'حذف السب دومين'
                          }`,
                          'restaurant'
                        );
                        setActionTarget((prev) => (prev ? { ...prev, subdomain: state.subdomain } : prev));
                        void loadData(true);
                      }}
                    />
                  </div>
                )}

                {/* DELETE */}
                {actionView === 'delete' &&
                  (() => {
                    const isRealMenuOwner = Boolean(
                      actionTarget.hasOwnedMenu ||
                        (actionTarget.role === 'partner' && actionTarget.rid && actionTarget.rid !== 'demo')
                    );
                    return (
                      <div className="mp-ax-form">
                        <div className="mp-ax-danger">
                          <AlertTriangle size={20} />
                          <div>
                            <b>{isRealMenuOwner ? 'هذا الحساب عنده منيو حقيقي' : 'متأكد تريد تحذف هذا الحساب؟'}</b>
                            <p>
                              {isRealMenuOwner
                                ? 'راح ينحذف الحساب والمنيو وكل الأصناف نهائياً وما يرجعون.'
                                : 'راح ينحذف الحساب من المنصة نهائياً.'}
                            </p>
                          </div>
                        </div>
                        {isRealMenuOwner && (
                          <>
                            <div className="mp-ax-summary">
                              <div>
                                <small>المشروع</small>
                                <b>{actionTarget.projectName || actionTarget.restaurantName || actionTarget.name}</b>
                              </div>
                              <div>
                                <small>الأصناف</small>
                                <b className="tabular-nums">{actionTarget.itemsCount ?? '—'}</b>
                              </div>
                              <div>
                                <small>الطلبات</small>
                                <b className="tabular-nums">{actionTarget.ordersCount ?? '—'}</b>
                              </div>
                            </div>
                            <label className="mp-ax-toggle">
                              <input
                                type="checkbox"
                                checked={confirmRealOwnerDelete}
                                onChange={(e) => setConfirmRealOwnerDelete(e.target.checked)}
                              />
                              <span className="mp-ax-switch" aria-hidden="true" />
                              <span>أؤكد الحذف النهائي للحساب والمنيو</span>
                            </label>
                          </>
                        )}
                        <div className="mp-ax-btns">
                          <button type="button" className="mp-ax-ghost" onClick={() => setActionView('menu')}>
                            إلغاء
                          </button>
                          <button
                            type="button"
                            className="mp-ax-submit is-danger"
                            disabled={isDeleting || (isRealMenuOwner && !confirmRealOwnerDelete)}
                            onClick={() => void handleConfirmDelete()}
                          >
                            {isDeleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                            <span>حذف نهائي</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const handleCopyCreatedCredentials = async () => {
    if (!createdResult) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const lines = [
      `تم تفعيل حسابك بنجاح: ${createdResult.projectName}`,
      `رقم الهاتف: ${createdResult.phone}`,
      createdResult.password
        ? `كلمة المرور: ${createdResult.password}`
        : 'طريقة الدخول: عبر رمز التحقق (تيليجرام)',
      `رابط الدخول للوحة التحكم: ${origin}/login`,
      createdResult.role === 'partner' && createdResult.slug
        ? `رابط المنيو العام: ${origin}/${createdResult.slug}`
        : '',
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCreatedResult((prev) => (prev ? { ...prev, copied: true } : prev));
      showToast('تم نسخ بيانات الحساب والرابط');
    } catch {
      showToast('تعذر النسخ التلقائي');
    }
  };

  const addModalContent =
    showAddModal && typeof document !== 'undefined'
      ? createPortal(
          <div className="mp-act-backdrop" onClick={() => setShowAddModal(false)}>
            <div
              className="mp-act-modal-box mp-add-acc-box"
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="mp-add-account-title"
            >
              <div className="mp-act-modal-head">
                <div className="mp-act-modal-title-wrap">
                  <h3 id="mp-add-account-title">
                    {createdResult ? 'تم إنشاء الحساب بنجاح' : 'إضافة حساب ومشروع جديد'}
                  </h3>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    onClick={() => setShowAddModal(false)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {createdResult ? (
                <>
                  <div className="mp-act-modal-body" ref={addModalBodyRef}>
                    <div className="mp-add-success-card">
                      <div className="mp-add-success-head">
                        <span className="mp-add-success-ico">
                          <CheckCircle2 size={22} />
                        </span>
                        <div>
                          <b>{createdResult.projectName}</b>
                          <span>
                            {createdResult.role === 'admin' ? 'حساب مدير نظام' : 'حساب شريك متكامل'}
                            {createdResult.expiresAt ? ` · ينتهي ${createdResult.expiresAt}` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="mp-add-cred-list">
                        <div className="mp-add-cred-row">
                          <span className="muted">رقم الدخول:</span>
                          <b dir="ltr" className="tabular-nums">{createdResult.phone}</b>
                        </div>
                        <div className="mp-add-cred-row">
                          <span className="muted">كلمة المرور:</span>
                          <b dir="ltr">
                            {createdResult.password || 'عبر تيليجرام OTP فقط'}
                          </b>
                        </div>
                        {createdResult.role === 'partner' && createdResult.slug && (
                          <div className="mp-add-cred-row">
                            <span className="muted">رابط المنيو:</span>
                            <b dir="ltr">/{createdResult.slug}</b>
                          </div>
                        )}
                      </div>

                      <div className="mp-add-success-actions">
                        <button
                          type="button"
                          className="btn s"
                          onClick={() => void handleCopyCreatedCredentials()}
                          style={{ flex: 1, justifyContent: 'center' }}
                        >
                          {createdResult.copied ? <Check size={15} /> : <Copy size={15} />}
                          <span>{createdResult.copied ? 'تم النسخ' : 'نسخ بيانات الدخول'}</span>
                        </button>

                        {createdResult.role === 'partner' && createdResult.account.rid && canImpersonatePartner && (
                          <button
                            type="button"
                            className="btn p"
                            onClick={() => {
                              const ridTarget = createdResult.account.rid!;
                              setShowAddModal(false);
                              void handleImpersonate(ridTarget);
                            }}
                            style={{ flex: 1, justifyContent: 'center' }}
                          >
                            <KeyRound size={15} />
                            <span>دخول للوحة المشروع</span>
                          </button>
                        )}

                        {createdResult.role === 'partner' && createdResult.slug && (
                          <button
                            type="button"
                            className="btn s"
                            onClick={() => {
                              const slugPath = `/${createdResult.slug}`;
                              setShowAddModal(false);
                              onNavigate(slugPath);
                            }}
                          >
                            <Eye size={15} />
                            <span>معاينة المنيو</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="mp-act-modal-foot-bar">
                    <button
                      type="button"
                      className="btn s"
                      onClick={() => resetAddModalForm()}
                    >
                      <Plus size={15} />
                      <span>إضافة حساب آخر</span>
                    </button>
                    <button
                      type="button"
                      className="btn p mp-act-submit"
                      onClick={() => setShowAddModal(false)}
                    >
                      <span>إغلاق</span>
                    </button>
                  </div>
                </>
              ) : (
                <form className="mp-add-acc-form" onSubmit={(e) => void handleAddPartnerSubmit(e)} noValidate>
                  <div className="mp-act-modal-body" ref={addModalBodyRef}>
                    {addError && (
                      <div className="mp-act-error" role="alert">
                        <AlertCircle size={15} style={{ flexShrink: 0 }} />
                        <span>{addError}</span>
                      </div>
                    )}

                    {/* Section 1: Account & Login Credentials */}
                    <div className="mp-add-sec">
                      <div className="mp-add-sec-title">
                        <Shield size={14} />
                        <span>1. بيانات الدخول والحساب</span>
                      </div>

                      {canCreateAdminRole && (
                        <div className="mp-add-role-switch" role="radiogroup" aria-label="نوع الحساب">
                          <button
                            type="button"
                            className={`mp-add-role-btn${newRole === 'partner' ? ' is-active' : ''}`}
                            onClick={() => setNewRole('partner')}
                          >
                            <Building2 size={14} />
                            <span>شريك (مطعم / متجر)</span>
                          </button>
                          <button
                            type="button"
                            className={`mp-add-role-btn${newRole === 'admin' ? ' is-active' : ''}`}
                            onClick={() => {
                              setNewRole('admin');
                              setNewAllowOtpOnly(false);
                            }}
                          >
                            <Crown size={14} />
                            <span>مدير نظام</span>
                          </button>
                        </div>
                      )}

                      <div className="mp-act-form-grid">
                        <label className="f mp-act-field">
                          <span>رقم الهاتف (للدخول) *</span>
                          <input
                            type="tel"
                            dir="ltr"
                            value={newPhone}
                            onChange={(e) => {
                              setNewPhone(e.target.value);
                              if (addError) setAddError('');
                            }}
                            placeholder="07701234567"
                            autoComplete="off"
                            required
                          />
                          {duplicatePhoneMatch && (
                            <small className="mp-add-field-err">
                              مسجل مسبقاً: {duplicatePhoneMatch.projectName || duplicatePhoneMatch.name}
                            </small>
                          )}
                        </label>

                        <label className="f mp-act-field">
                          <span>اسم المسؤول / المالك</span>
                          <input
                            type="text"
                            value={newOwnerName}
                            onChange={(e) => setNewOwnerName(e.target.value)}
                            placeholder="اختياري (يأخذ اسم المشروع تلقائياً)"
                          />
                        </label>

                        <label className="f mp-act-field is-full">
                          <span>البريد الإلكتروني (اختياري)</span>
                          <input
                            type="email"
                            dir="ltr"
                            value={newEmail}
                            onChange={(e) => setNewEmail(e.target.value)}
                            placeholder="owner@example.com"
                            autoComplete="off"
                          />
                          {duplicateEmailMatch && (
                            <small className="mp-add-field-err">البريد الإلكتروني مستخدم مسبقاً</small>
                          )}
                        </label>

                        <div className="f mp-act-field is-full">
                          <div className="mp-add-pw-head">
                            <span>
                              كلمة مرور الدخول {newRole === 'admin' || !newAllowOtpOnly ? '*' : '(اختياري)'}
                            </span>
                            {newRole === 'partner' && (
                              <label className="mp-add-inline-opt">
                                <input
                                  type="checkbox"
                                  checked={newAllowOtpOnly}
                                  onChange={(e) => setNewAllowOtpOnly(e.target.checked)}
                                />
                                <span>بدون كلمة مرور (تيليجرام فقط)</span>
                              </label>
                            )}
                          </div>

                          {(!newAllowOtpOnly || newRole === 'admin') && (
                            <>
                              <div className="mp-add-pw-wrap">
                                <input
                                  type={showNewPassword ? 'text' : 'password'}
                                  dir="ltr"
                                  value={newPassword}
                                  onChange={(e) => {
                                    setNewPassword(e.target.value);
                                    if (addError) setAddError('');
                                  }}
                                  placeholder="••••••••"
                                  autoComplete="new-password"
                                />
                                <button
                                  type="button"
                                  className="mp-add-pw-icon-btn"
                                  onClick={() => setShowNewPassword((p) => !p)}
                                  title={showNewPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                                  aria-label={showNewPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                                >
                                  {showNewPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                                </button>
                                <button
                                  type="button"
                                  className="mp-add-pw-gen-btn"
                                  onClick={() => {
                                    setNewPassword(generateStrongPassword(10));
                                    setShowNewPassword(true);
                                    if (addError) setAddError('');
                                  }}
                                  title="توليد كلمة مرور قوية"
                                >
                                  <Wand2 size={13} />
                                  <span>توليد</span>
                                </button>
                              </div>
                              <small
                                className={
                                  newPassword.trim().length >= 8 ? 'mp-add-field-ok' : 'mp-add-field-hint'
                                }
                              >
                                {newPassword.trim().length >= 8
                                  ? 'كلمة المرور صالحة وجاهزة لتسجيل الدخول ✓'
                                  : `الحد الأدنى 8 خانات (${newPassword.trim().length}/8)`}
                              </small>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Section 2: Project & Menu Details (only for partner) */}
                    {newRole === 'partner' && (
                      <div className="mp-add-sec">
                        <div className="mp-add-sec-title">
                          <Building2 size={14} />
                          <span>2. بيانات المشروع والمنيو</span>
                        </div>

                        <div className="mp-act-form-grid">
                          <label className="f mp-act-field is-full">
                            <span>اسم المشروع (المطعم / المتجر) *</span>
                            <input
                              type="text"
                              value={newProjectName}
                              onChange={(e) => {
                                setNewProjectName(e.target.value);
                                if (addError) setAddError('');
                              }}
                              placeholder="مثال: مطعم البركة"
                              required
                            />
                          </label>

                          <div className="f mp-act-field">
                            <span>نوع المشروع</span>
                            <AppSelect
                              title="نوع المشروع"
                              value={newProjectType}
                              onChange={(val) => setNewProjectType(val)}
                              options={PROJECT_TYPE_OPTIONS.map((opt) => ({
                                value: opt.value,
                                label: opt.label,
                              }))}
                            />
                          </div>

                          <div className="f mp-act-field">
                            <span>العملة</span>
                            <AppSelect
                              title="العملة"
                              value={newCurrency}
                              onChange={(val) => setNewCurrency(val)}
                              options={CURRENCY_OPTIONS}
                            />
                          </div>

                          <label className="f mp-act-field is-full">
                            <span>رابط المنيو المخصص (اختياري)</span>
                            <div className="mp-add-slug-wrap" dir="ltr">
                              <span className="mp-add-slug-prefix">
                                <Link2 size={13} />
                                <span>/</span>
                              </span>
                              <input
                                type="text"
                                dir="ltr"
                                value={newCustomSlug}
                                onChange={(e) => setNewCustomSlug(e.target.value)}
                                placeholder="my-menu (يُولَّد تلقائياً إذا تُرك فارغاً)"
                              />
                            </div>
                            {newCustomSlug.trim() && (
                              <small
                                className={
                                  duplicateSlugMatch || normalizedCustomSlug.length < 3
                                    ? 'mp-add-field-err'
                                    : 'mp-add-field-ok'
                                }
                              >
                                {normalizedCustomSlug.length < 3
                                  ? 'أدخل 3 أحرف إنجليزية أو أرقام على الأقل'
                                  : duplicateSlugMatch
                                  ? `الرابط /${normalizedCustomSlug} مستخدم مسبقاً`
                                  : `الرابط /${normalizedCustomSlug} متاح ✓`}
                              </small>
                            )}
                          </label>

                          <label className="f mp-act-field">
                            <span>العنوان / المنطقة (اختياري)</span>
                            <input
                              type="text"
                              value={newAddress}
                              onChange={(e) => setNewAddress(e.target.value)}
                              placeholder="بغداد - المنصور"
                            />
                          </label>

                          <label className="f mp-act-field">
                            <span>واتساب الطلبات (اختياري)</span>
                            <input
                              type="tel"
                              dir="ltr"
                              value={newWhatsapp}
                              onChange={(e) => setNewWhatsapp(e.target.value)}
                              placeholder="نفس رقم الهاتف أو رقم آخر"
                            />
                          </label>
                        </div>
                      </div>
                    )}

                    {/* Section 3: Plan, Duration & Status */}
                    <div className="mp-add-sec">
                      <div className="mp-add-sec-title">
                        <BadgeCheck size={14} />
                        <span>
                          {newRole === 'partner' ? '3. الباقة والاشتراك والحالة' : '2. حالة الحساب'}
                        </span>
                      </div>

                      {newRole === 'partner' && (
                        <div className="mp-act-form-grid" style={{ marginBottom: '10px' }}>
                          <div className="f mp-act-field">
                            <span>الباقة</span>
                            <AppSelect
                              title="الباقة"
                              value={newPlanId}
                              onChange={(val) => {
                                setNewPlanId(val);
                                const pl = plans.find((x) => x.id === val || x.n === val);
                                if (pl) setNewIsPaid(Number(pl.pr || 0) > 0);
                              }}
                              options={plans.map((pl) => ({
                                value: pl.id,
                                label: pl.n,
                                hint: Number(pl.pr || 0) > 0 ? `${formatNumber(pl.pr)} د.ع` : 'مجانية',
                              }))}
                            />
                          </div>

                          <label className="f mp-act-field">
                            <span>مدة الباقة (أيام)</span>
                            <input
                              type="number"
                              min={1}
                              max={3650}
                              dir="ltr"
                              value={newDurationDays}
                              onChange={(e) =>
                                setNewDurationDays(Math.max(1, Math.min(3650, Number(e.target.value) || 30)))
                              }
                            />
                          </label>

                          <div className="mp-act-field is-full">
                            <div className="mp-act-presets">
                              {DURATION_PRESETS.map((preset) => (
                                <button
                                  key={preset.days}
                                  type="button"
                                  className={`mp-act-preset-btn${newDurationDays === preset.days ? ' is-active' : ''}`}
                                  onClick={() => setNewDurationDays(preset.days)}
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                            <small className="mp-add-field-hint" style={{ marginTop: '4px' }}>
                              تاريخ الانتهاء المتوقع:{' '}
                              <b dir="ltr" className="tabular-nums">
                                {computeFutureIsoDate(newDurationDays)}
                              </b>
                            </small>
                          </div>
                        </div>
                      )}

                      <div className="mp-add-toggles">
                        {newRole === 'partner' && (
                          <>
                            <div className="mp-add-toggle-row">
                              <div>
                                <b>اشتراك مدفوع</b>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={newIsPaid}
                                onClick={() => setNewIsPaid((p) => !p)}
                                className={`ios-switch ${newIsPaid ? 'on' : 'off'}`}
                              >
                                <span className="ios-switch-thumb" />
                              </button>
                            </div>

                            <div className="mp-add-toggle-row">
                              <div>
                                <b>توثيق الشريك (العلامة الخضراء)</b>
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={newVerifiedPartner}
                                onClick={() => setNewVerifiedPartner((p) => !p)}
                                className={`ios-switch ${newVerifiedPartner ? 'on' : 'off'}`}
                              >
                                <span className="ios-switch-thumb" />
                              </button>
                            </div>
                          </>
                        )}

                        <div className="mp-add-toggle-row">
                          <div>
                            <b>تفعيل الحساب فوراً</b>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={newActiveImmediately}
                            onClick={() => setNewActiveImmediately((p) => !p)}
                            className={`ios-switch ${newActiveImmediately ? 'on' : 'off'}`}
                          >
                            <span className="ios-switch-thumb" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mp-act-modal-foot-bar">
                    <button type="button" className="btn s" onClick={() => setShowAddModal(false)}>
                      إلغاء
                    </button>
                    <button type="submit" className="btn p mp-act-submit" disabled={isAdding}>
                      {isAdding ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
                      <span>
                        {newRole === 'admin' ? 'إنشاء حساب الإدارة' : 'حفظ وإضافة الحساب'}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="mp-acc-page">
      {/* Header Row */}
      <div className="mp-acc-head">
        <div className="mp-acc-head-actions">
          {canCreatePartner && (
            <button
              type="button"
              className="btn s p mp-acc-add-btn"
              onClick={() => {
                resetAddModalForm();
                setShowAddModal(true);
              }}
            >
              <Plus size={15} />
              <span>إضافة حساب</span>
            </button>
          )}
          <button
            type="button"
            className="btn s mp-acc-refresh-btn"
            onClick={() => void loadData()}
            disabled={isLoading}
            title="تحديث من قاعدة البيانات"
            aria-label="تحديث البيانات"
          >
            <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Unified Search & Filter Toolbar */}
      <div className="card mp-acc-toolbar">
        <div className="mp-acc-search-wrap">
          <Search size={15} className="mp-acc-search-ico" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث بالبريد الإلكتروني، رقم الهاتف، أو اسم المشروع..."
          />
        </div>

        <div className="mp-acc-filters">
          {([
            { id: 'all', label: `الكل (${records.length})` },
            { id: 'newest', label: 'الأحدث' },
            { id: 'highest', label: `الأكبر اشتراكاً (${paidCount})` },
            { id: 'incomplete', label: `غير مكتمل (${incompleteCount})` },
            { id: 'admin', label: `الإدارة (${adminCount})` },
            { id: 'expired', label: `منتهي (${expiredCount})` },
          ] as const).map((f) => (
            <button
              key={f.id}
              type="button"
              className={`mp-acc-filter-btn${filterType === f.id ? ' is-active' : ''}`}
              onClick={() => setFilterType(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {errorMessage && (
        <div
          className="card"
          style={{
            borderColor: 'rgba(239, 68, 68, 0.45)',
            background: 'rgba(239, 68, 68, 0.08)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            color: '#ef4444',
          }}
        >
          <AlertCircle size={16} />
          <span style={{ fontSize: '13px' }}>{errorMessage}</span>
        </div>
      )}

      {/* Desktop Symmetrical Table */}
      <div className="card tw desktop-only-table mp-acc-table-card">
        {isLoading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--muted)' }}>
            <Loader2 size={22} className="animate-spin" style={{ margin: '0 auto 8px' }} />
            <div>جاري تحميل الحسابات...</div>
          </div>
        ) : (
          <table className="mp-acc-table">
            <thead>
              <tr>
                <th style={{ width: '34%' }}>البريد الإلكتروني</th>
                <th style={{ width: '20%' }}>رقم الهاتف</th>
                <th style={{ width: '26%' }}>نوع الاشتراك</th>
                <th style={{ width: '20%', textAlign: 'end' }}>الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', padding: '28px', color: 'var(--muted)' }}>
                    لا توجد حسابات مطابقة للفلتر أو البحث الحالي.
                  </td>
                </tr>
              ) : (
                visibleRecords.map((item) => {
                  const phone = phoneOf(item);
                  return (
                    <tr
                      key={item.id}
                      data-acc-rid={item.rid || undefined}
                      className={flashRid && item.rid === flashRid ? 'mp-nav-return-flash' : undefined}
                    >
                      <td>{renderEmailCell(item)}</td>
                      <td>
                        {phone ? (
                          <b className="tabular-nums mp-acc-phone" dir="ltr">
                            {phone}
                          </b>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>{renderSubscriptionCell(item)}</td>
                      <td>
                        <div className="mp-acc-actions-cell">{renderRowActions(item)}</div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
        <ListPager pager={accountsPager} label="حساب" />
      </div>

      {/* Mobile Cards */}
      <div className="mobile-cards-only mp-acc-mobile-list">
        {isLoading ? (
          <div className="card" style={{ textAlign: 'center', padding: '24px', color: 'var(--muted)' }}>
            جاري التحميل...
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', padding: '20px', color: 'var(--muted)' }}>
            لا توجد حسابات مطابقة.
          </div>
        ) : (
          visibleRecords.map((item) => {
            const phone = phoneOf(item);
            return (
              <div
                key={item.id}
                data-acc-rid={item.rid || undefined}
                className={`card mp-acc-mobile-card${flashRid && item.rid === flashRid ? ' mp-nav-return-flash' : ''}`}
              >
                <div className="mp-acc-mobile-top">
                  <div style={{ minWidth: 0, flex: 1 }}>{renderEmailCell(item)}</div>
                  {phone && (
                    <span className="tabular-nums mp-acc-phone" dir="ltr">
                      {phone}
                    </span>
                  )}
                </div>
                <div className="mp-acc-mobile-status">{renderSubscriptionCell(item)}</div>
                <div className="mp-acc-mobile-actions">{renderRowActions(item, true)}</div>
              </div>
            );
          })
        )}
        <ListPager pager={accountsPager} label="حساب" />
      </div>

      {actionModalContent}
      {addModalContent}
    </div>
  );
};
