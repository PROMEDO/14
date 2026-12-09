/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Replace,
  Search,
  Sparkles,
  Store,
  Trash2,
  UploadCloud,
  UserCheck,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { PricingPlan, Session } from '../../types';
import { AppSelect } from '../AppSelect';
import { QRCodeView, QrBgPreset } from '../QRCodeView';
import {
  BackgroundImportJob,
  cleanupExpiredDemoMenusApi,
  createMenuImportJobApi,
  deleteDemoMenuApi,
  DemoMenuRecord,
  dismissMenuImportJobApi,
  fetchDemoMenusApi,
  fetchImporterTargetAccountsApi,
  fetchMenuImportJobsApi,
  promoteDemoMenuApi,
  startMenuImportJobApi,
  TargetAccountOption,
  updateDemoMenuSlugApi,
  uploadMenuImportJobChunkApi,
} from '../../utils/adminApi';
import {
  getImpersonationDashboardPath,
  impersonateWithServer,
  isValidUploadImageFile,
  logActivity,
  setSession,
  syncFromServer,
} from '../../utils/storage';

interface AdminMenuImporterSectionProps {
  session: Session;
  plans: PricingPlan[];
  pageTitle?: string;
  onNavigate: (path: string) => void;
  onRefresh: () => void;
  showToast: (msg: string) => void;
}

interface AttachedMenuImage {
  id: string;
  name: string;
  mimeType: string;
  dataBase64: string;
  previewUrl: string;
}

interface DemoOptionToggleState {
  randomItemDiscount: boolean;
  dineInDiscount: boolean;
  welcomePopup: boolean;
  happyHour: boolean;
  announcementBar: boolean;
  countdownTimer: boolean;
  loyaltyAndReviews: boolean;
  workingHoursAndZones: boolean;
  autoFillImages: boolean;
}

const DEFAULT_DEMO_OPTIONS: DemoOptionToggleState = {
  randomItemDiscount: true,
  dineInDiscount: true,
  welcomePopup: true,
  happyHour: true,
  announcementBar: true,
  countdownTimer: true,
  loyaltyAndReviews: true,
  workingHoursAndZones: true,
  autoFillImages: true,
};

const DEMO_OPTION_LIST: Array<{ key: keyof DemoOptionToggleState; label: string }> = [
  { key: 'randomItemDiscount', label: 'خصم تجريبي وعشوائي' },
  { key: 'dineInDiscount', label: 'خصم صالة' },
  { key: 'welcomePopup', label: 'بوب اب ترحيبي' },
  { key: 'happyHour', label: 'ساعة السعادة' },
  { key: 'announcementBar', label: 'شريط إعلان ترحيبي' },
  { key: 'countdownTimer', label: 'عداد تنازلي للخصم' },
  { key: 'loyaltyAndReviews', label: 'نقاط الولاء والتقييمات' },
  { key: 'workingHoursAndZones', label: 'أوقات العمل ومناطق التوصيل' },
  { key: 'autoFillImages', label: 'إكمال صور الأصناف تلقائياً' },
];

const MAX_IMAGES = 100;
const UPLOAD_CHUNK_SIZE = 3;

const PARTNER_DURATION_PRESETS = [
  { value: '30', label: 'شهر (30 يوم)' },
  { value: '90', label: '3 أشهر (90 يوم)' },
  { value: '180', label: '6 أشهر (180 يوم)' },
  { value: '365', label: 'سنة (365 يوم)' },
];

const QR_QUICK_THEMES: Array<{ id: QrBgPreset; label: string }> = [
  { id: 'white', label: 'أبيض نقي' },
  { id: 'emerald', label: 'زمردي أنيق' },
  { id: 'dark', label: 'داكن فاخر' },
  { id: 'obsidian', label: 'أوبسيديان' },
];

function makeUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeSlugTyping(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 48);
}

function finalizeSlugValue(raw: string): string {
  return normalizeSlugTyping(raw).replace(/^-+|-+$/g, '');
}

function generateRandomShortSlug(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

async function compressSingleImageFile(file: File, maxDim = 1600, quality = 0.84): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });

  if (file.type === 'image/gif') return rawDataUrl;

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('img-load-error'));
      el.src = rawDataUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawDataUrl;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return rawDataUrl;
  }
}

async function compressMenuImageFile(file: File): Promise<AttachedMenuImage> {
  const compressedDataUrl = await compressSingleImageFile(file, 1800, 0.86);
  return {
    id: makeUid('img'),
    name: file.name || 'menu.jpg',
    mimeType: file.type === 'image/gif' ? 'image/gif' : 'image/jpeg',
    dataBase64: compressedDataUrl,
    previewUrl: compressedDataUrl,
  };
}

export const AdminMenuImporterSection: React.FC<AdminMenuImporterSectionProps> = ({
  session,
  plans,
  pageTitle,
  onNavigate,
  onRefresh,
  showToast,
}) => {
  const modalFileInputRef = useRef<HTMLInputElement>(null);
  const handledCompletedIdsRef = useRef<Set<string>>(new Set());
  const localUploadingIdsRef = useRef<Set<string>>(new Set());

  // Registry State
  const [pendingJobs, setPendingJobs] = useState<BackgroundImportJob[]>([]);
  const [demos, setDemos] = useState<DemoMenuRecord[]>([]);
  const [demosLoading, setDemosLoading] = useState(true);
  const [newlyCreatedRid, setNewlyCreatedRid] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [demoSearch, setDemoSearch] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [cleaningExpired, setCleaningExpired] = useState(false);
  const [openingDashboardRid, setOpeningDashboardRid] = useState<string | null>(null);

  // Add Menu Modal State
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [sourceChoice, setSourceChoice] = useState<'images' | 'url' | null>(null);
  const [attachedImages, setAttachedImages] = useState<AttachedMenuImage[]>([]);
  const [menuUrlInput, setMenuUrlInput] = useState('');
  const [nameHintInput, setNameHintInput] = useState('');
  const [mandatorySlugInput, setMandatorySlugInput] = useState('');
  const [demoOptions, setDemoOptions] = useState<DemoOptionToggleState>(DEFAULT_DEMO_OPTIONS);
  const [addModalError, setAddModalError] = useState('');
  const [isSubmittingModal, setIsSubmittingModal] = useState(false);
  const [isDraggingInModal, setIsDraggingInModal] = useState(false);

  // Row Actions & Confirm Delete Modals
  const [actionTarget, setActionTarget] = useState<DemoMenuRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DemoMenuRecord | null>(null);
  const [deletingDemoId, setDeletingDemoId] = useState<string | null>(null);

  // QR Code Modal State
  const [qrTarget, setQrTarget] = useState<DemoMenuRecord | null>(null);
  const [qrBgPreset, setQrBgPreset] = useState<QrBgPreset>('white');

  // Custom Short Link Modal State
  const [slugTarget, setSlugTarget] = useState<DemoMenuRecord | null>(null);
  const [slugInput, setSlugInput] = useState('');
  const [slugError, setSlugError] = useState('');
  const [savingSlug, setSavingSlug] = useState(false);

  // Adoption ("اعتماد المنيو") Modal State
  const [adoptTarget, setAdoptTarget] = useState<DemoMenuRecord | null>(null);
  const [adoptionType, setAdoptionType] = useState<'create_new' | 'attach_existing'>('create_new');
  const [adoptOwnerName, setAdoptOwnerName] = useState('');
  const [adoptPhone, setAdoptPhone] = useState('');
  const [adoptPassword, setAdoptPassword] = useState('');
  const [adoptSlug, setAdoptSlug] = useState('');
  const [adoptPlanId, setAdoptPlanId] = useState(() => plans[0]?.id || 'starter');
  const [adoptDurationDays, setAdoptDurationDays] = useState('30');
  const [attachStrategy, setAttachStrategy] = useState<'add_menu' | 'replace_existing_menu'>('add_menu');
  const [targetAccounts, setTargetAccounts] = useState<TargetAccountOption[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountSearch, setAccountSearch] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [adoptError, setAdoptError] = useState('');
  const [isAdopting, setIsAdopting] = useState(false);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const originHost = typeof window !== 'undefined' ? window.location.host : 'menu.plus';

  const loadDemosRegistry = useCallback(async () => {
    setDemosLoading(true);
    try {
      const res = await fetchDemoMenusApi();
      setDemos(res.demos || []);
    } catch {
      // keep current list when offline
    } finally {
      setDemosLoading(false);
    }
  }, []);

  const syncJobsFromServer = useCallback(async () => {
    try {
      const res = await fetchMenuImportJobsApi();
      const serverJobs = res.jobs || [];

      const completedFresh = serverJobs.filter(
        (j) => j.status === 'completed' && !handledCompletedIdsRef.current.has(j.id)
      );

      for (const job of completedFresh) {
        handledCompletedIdsRef.current.add(job.id);
      }

      // Update UI immediately (keep local upload-error cards untouched unless replaced)
      const visibleServerJobs = serverJobs.filter((j) => j.status !== 'completed');
      setPendingJobs((prev) => {
        const localOnlyErrors = prev.filter(
          (p) => p.status === 'error' && !visibleServerJobs.some((s) => s.id === p.id)
        );
        return [...visibleServerJobs, ...localOnlyErrors];
      });

      if (completedFresh.length > 0) {
        await syncFromServer();
        await loadDemosRegistry();
        for (const job of completedFresh) {
          if (job.result?.rid) {
            setNewlyCreatedRid(job.result.rid);
          }
          logActivity(
            session.phone || session.email || 'الإدارة',
            job.sourceType === 'url' ? 'إنشاء منيو ديمو من رابط' : 'إنشاء منيو ديمو من الصور',
            `${job.result?.restaurantName || job.title} (${job.result?.catsCount || 0} أقسام، ${job.result?.itemsCount || 0} صنف)`,
            'partner'
          );
          showToast(`تمت إضافة "${job.result?.restaurantName || job.title}" بنجاح`);
          void dismissMenuImportJobApi(job.id).catch(() => {});
        }
        onRefresh();
      }
    } catch {
      // ignore transient poll failures
    }
  }, [loadDemosRegistry, onRefresh, session.email, session.phone, showToast]);

  useEffect(() => {
    void loadDemosRegistry();
    void syncJobsFromServer();
  }, [loadDemosRegistry, syncJobsFromServer]);

  const hasBackgroundServerJobs = useMemo(
    () =>
      pendingJobs.some(
        (j) =>
          j.status === 'processing' ||
          (j.status === 'uploading' && !localUploadingIdsRef.current.has(j.id))
      ),
    [pendingJobs]
  );

  useEffect(() => {
    if (!hasBackgroundServerJobs) return;
    const timer = window.setInterval(() => {
      void syncJobsFromServer();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasBackgroundServerJobs, syncJobsFromServer]);

  const loadTargetAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      const res = await fetchImporterTargetAccountsApi();
      setTargetAccounts(res.accounts || []);
    } catch (err: unknown) {
      setAdoptError(err instanceof Error ? err.message : 'تعذر تحميل قائمة الحسابات الحالية');
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!adoptTarget && !qrTarget && !slugTarget && !addModalOpen && !actionTarget && !deleteTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget && !deletingDemoId) setDeleteTarget(null);
      else if (adoptTarget && !isAdopting) setAdoptTarget(null);
      else if (slugTarget && !savingSlug) setSlugTarget(null);
      else if (qrTarget) setQrTarget(null);
      else if (actionTarget) setActionTarget(null);
      else if (addModalOpen) setAddModalOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    actionTarget,
    addModalOpen,
    adoptTarget,
    deleteTarget,
    deletingDemoId,
    isAdopting,
    qrTarget,
    savingSlug,
    slugTarget,
  ]);

  const planOptions = useMemo(
    () =>
      (plans || []).map((pl) => ({
        value: pl.id,
        label: pl.n,
        hint: pl.pr > 0 ? `${pl.pr.toLocaleString()} د.ع` : 'مجانية',
      })),
    [plans]
  );

  const filteredDemos = useMemo(() => {
    const q = demoSearch.trim().toLowerCase();
    if (!q) return demos;
    return demos.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.slug.toLowerCase().includes(q) ||
        d.phone.toLowerCase().includes(q)
    );
  }, [demos, demoSearch]);

  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    if (!q) return targetAccounts;
    return targetAccounts.filter((acc) => {
      const menuText = (acc.menus || []).map((m) => `${m.name} ${m.slug}`).join(' ').toLowerCase();
      return (
        acc.name.toLowerCase().includes(q) ||
        acc.phone.toLowerCase().includes(q) ||
        acc.restaurantName.toLowerCase().includes(q) ||
        menuText.includes(q)
      );
    });
  }, [targetAccounts, accountSearch]);

  const selectedExistingAccount = useMemo(
    () => targetAccounts.find((a) => a.id === selectedAccountId) || null,
    [targetAccounts, selectedAccountId]
  );

  const expiredDemosCount = useMemo(
    () => demos.filter((d) => d.isExpired).length,
    [demos]
  );

  const upsertJob = useCallback((nextJob: BackgroundImportJob) => {
    setPendingJobs((prev) => {
      const exists = prev.some((j) => j.id === nextJob.id);
      if (exists) {
        return prev.map((j) => (j.id === nextJob.id ? nextJob : j));
      }
      return [nextJob, ...prev];
    });
  }, []);

  const dismissJob = useCallback((jobId: string) => {
    localUploadingIdsRef.current.delete(jobId);
    setPendingJobs((prev) => prev.filter((j) => j.id !== jobId));
    void dismissMenuImportJobApi(jobId).catch(() => {});
  }, []);

  const openAddMenuModal = useCallback(() => {
    setSourceChoice(null);
    setAttachedImages([]);
    setMenuUrlInput('');
    setNameHintInput('');
    setMandatorySlugInput('');
    setDemoOptions(DEFAULT_DEMO_OPTIONS);
    setAddModalError('');
    setAddModalOpen(true);
  }, []);

  const appendModalImageFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const validFiles: File[] = [];
      for (const f of Array.from(fileList || [])) {
        if (await isValidUploadImageFile(f)) {
          validFiles.push(f);
        }
      }
      if (validFiles.length === 0) {
        setAddModalError('يرجى اختيار صور صالحة (JPG / PNG / WebP).');
        return;
      }

      const remaining = Math.max(0, MAX_IMAGES - attachedImages.length);
      if (remaining === 0) {
        showToast(`الحد الأقصى هو ${MAX_IMAGES} صورة.`);
        return;
      }

      const slice = validFiles.slice(0, remaining);
      setAddModalError('');
      const COMPRESS_CHUNK = 6;
      for (let i = 0; i < slice.length; i += COMPRESS_CHUNK) {
        const chunk = slice.slice(i, i + COMPRESS_CHUNK);
        const compressed = await Promise.all(chunk.map((f) => compressMenuImageFile(f)));
        setAttachedImages((prev) => [...prev, ...compressed].slice(0, MAX_IMAGES));
      }
    },
    [attachedImages.length, showToast]
  );

  const handleModalPaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      if (sourceChoice !== 'images') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const it = items[i];
        if (it.kind === 'file' && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void appendModalImageFiles(files);
      }
    },
    [appendModalImageFiles, sourceChoice]
  );

  const toggleAllDemoOptions = useCallback(() => {
    setDemoOptions((prev) => {
      const allActive = DEMO_OPTION_LIST.every((o) => prev[o.key]);
      const nextState = !allActive;
      return {
        randomItemDiscount: nextState,
        dineInDiscount: nextState,
        welcomePopup: nextState,
        happyHour: nextState,
        announcementBar: nextState,
        countdownTimer: nextState,
        loyaltyAndReviews: nextState,
        workingHoursAndZones: nextState,
        autoFillImages: nextState,
      };
    });
  }, []);

  const handleCreateMenuSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingModal) return;
    setAddModalError('');

    if (!sourceChoice) {
      setAddModalError('يرجى اختيار طريقة الإضافة أولاً (رفع صور للمنيو أو رابط المنيو).');
      return;
    }

    if (sourceChoice === 'images' && attachedImages.length === 0) {
      setAddModalError('يرجى رفع صورة واحدة على الأقل للمنيو.');
      return;
    }

    const trimmedUrl = menuUrlInput.trim();
    if (sourceChoice === 'url') {
      if (!trimmedUrl) {
        setAddModalError('يرجى إدخال رابط المنيو المطلوب.');
        return;
      }
      const normalizedCheck = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmedUrl)
        ? trimmedUrl
        : `https://${trimmedUrl}`;
      try {
        const parsedUrl = new URL(normalizedCheck);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('bad-scheme');
        }
      } catch {
        setAddModalError('يرجى إدخال رابط إنترنت صالح.');
        return;
      }
    }

    const cleanSlug = finalizeSlugValue(mandatorySlugInput);
    if (!cleanSlug || cleanSlug.length < 3) {
      setAddModalError('الرابط المختصر للمنيو إجباري ويجب أن يكون 3 أحرف أو أرقام إنجليزية على الأقل.');
      return;
    }

    // Snapshot form inputs before closing modal
    const chosenMode = sourceChoice;
    const snapshotImages = [...attachedImages];
    const snapshotUrl = trimmedUrl;
    const snapshotNameHint = nameHintInput.trim();
    const snapshotOpts = { ...demoOptions };

    setIsSubmittingModal(true);
    let createdJob: BackgroundImportJob;
    try {
      const createRes = await createMenuImportJobApi({
        sourceType: chosenMode,
        slug: cleanSlug,
        url: chosenMode === 'url' ? snapshotUrl : undefined,
        restaurantNameHint: snapshotNameHint || undefined,
        totalImages: chosenMode === 'images' ? snapshotImages.length : 0,
        planId: 'vip',
        planName: 'باقة الاعمال الشاملة',
        durationDays: 14,
        demoOptions: {
          randomItemDiscount: snapshotOpts.randomItemDiscount,
          dineInDiscount: snapshotOpts.dineInDiscount,
          welcomePopup: snapshotOpts.welcomePopup,
          happyHour: snapshotOpts.happyHour,
          announcementBar: snapshotOpts.announcementBar,
          countdownTimer: snapshotOpts.countdownTimer,
          loyaltyAndReviews: snapshotOpts.loyaltyAndReviews,
          workingHoursAndZones: snapshotOpts.workingHoursAndZones,
          autoFillImages: snapshotOpts.autoFillImages,
        },
      });
      createdJob = createRes.job;
    } catch (err: unknown) {
      setAddModalError(err instanceof Error ? err.message : 'تعذر بدء إنشاء المنيو');
      setIsSubmittingModal(false);
      return;
    }

    setIsSubmittingModal(false);
    setAddModalOpen(false);

    if (chosenMode === 'images') {
      localUploadingIdsRef.current.add(createdJob.id);
    }

    upsertJob({
      ...createdJob,
      ...(chosenMode === 'images' && snapshotImages[0]?.previewUrl
        ? { previewUrl: snapshotImages[0].previewUrl }
        : {}),
    });

    try {
      if (chosenMode === 'images') {
        for (let idx = 0; idx < snapshotImages.length; idx += UPLOAD_CHUNK_SIZE) {
          const chunk = snapshotImages.slice(idx, idx + UPLOAD_CHUNK_SIZE).map((img) => ({
            dataBase64: img.dataBase64,
            mimeType: img.mimeType,
            name: img.name,
          }));

          let chunkRes;
          try {
            chunkRes = await uploadMenuImportJobChunkApi(createdJob.id, chunk);
          } catch {
            // Brief automatic retry for any transient connection hiccup
            await new Promise((r) => setTimeout(r, 600));
            chunkRes = await uploadMenuImportJobChunkApi(createdJob.id, chunk);
          }

          upsertJob({
            ...chunkRes.job,
            previewUrl: chunkRes.job.previewUrl || snapshotImages[0]?.previewUrl,
          });
        }
        localUploadingIdsRef.current.delete(createdJob.id);
      }

      const startRes = await startMenuImportJobApi(createdJob.id);
      upsertJob({
        ...startRes.job,
        ...(chosenMode === 'images' && !startRes.job.previewUrl && snapshotImages[0]?.previewUrl
          ? { previewUrl: snapshotImages[0].previewUrl }
          : {}),
      });
      showToast(
        chosenMode === 'images'
          ? 'تم رفع الصور بنجاح — يمكنك المغادرة أو تحديث الصفحة الآن وسيستمر إنشاء المنيو تلقائياً'
          : 'بدأ سحب المنيو في الخلفية — يمكنك المغادرة أو تحديث الصفحة الآن'
      );
    } catch (err: unknown) {
      localUploadingIdsRef.current.delete(createdJob.id);
      const msg = err instanceof Error ? err.message : 'تعذر رفع الصور أو بدء المعالجة';
      void dismissMenuImportJobApi(createdJob.id).catch(() => {});
      upsertJob({
        ...createdJob,
        status: 'error',
        canLeavePage: false,
        statusText: 'تعذر إكمال إضافة المنيو',
        progressPct: 100,
        error: msg,
        ...(chosenMode === 'images' && snapshotImages[0]?.previewUrl
          ? { previewUrl: snapshotImages[0].previewUrl }
          : {}),
      });
    }
  };

  const openDemoFullDashboard = useCallback(
    async (rid: string) => {
      if (openingDashboardRid) return;
      setOpeningDashboardRid(rid);
      try {
        const res = await impersonateWithServer(rid);
        if (!res.ok) {
          showToast(res.error || 'تعذر فتح لوحة التحكم الكاملة للمنيو');
          return;
        }
        setSession({
          ...session,
          ...(res.session || {}),
          personalRid: res.session?.personalRid ?? session.personalRid,
          rid,
          admin: true,
          impersonating: true,
          menuLoggedOut: false,
        });
        setActionTarget(null);
        onNavigate(getImpersonationDashboardPath(rid));
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : 'تعذر فتح لوحة التحكم الكاملة للمنيو');
      } finally {
        setOpeningDashboardRid(null);
      }
    },
    [onNavigate, openingDashboardRid, session, showToast]
  );

  const openSlugModal = useCallback((demo: DemoMenuRecord) => {
    setActionTarget(null);
    setSlugTarget(demo);
    setSlugInput(demo.slug || '');
    setSlugError('');
  }, []);

  const handleSaveCustomSlug = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slugTarget || savingSlug) return;
    setSlugError('');

    const cleaned = finalizeSlugValue(slugInput);
    if (!cleaned || cleaned.length < 3) {
      setSlugError('الرابط المختصر يجب أن يكون 3 أحرف إنجليزية أو أرقام على الأقل.');
      return;
    }

    setSavingSlug(true);
    try {
      const res = await updateDemoMenuSlugApi(slugTarget.id, cleaned);
      setDemos((prev) =>
        prev.map((d) =>
          d.id === slugTarget.id ? { ...d, slug: res.slug, menuUrl: res.menuUrl } : d
        )
      );
      if (qrTarget && qrTarget.id === slugTarget.id) {
        setQrTarget((prev) =>
          prev ? { ...prev, slug: res.slug, menuUrl: res.menuUrl } : null
        );
      }
      await syncFromServer();
      onRefresh();
      setSlugTarget(null);
      showToast(`تم تحديث الرابط المختصر إلى ${res.menuUrl}`);
    } catch (err: unknown) {
      setSlugError(err instanceof Error ? err.message : 'تعذر تحديث الرابط المختصر');
    } finally {
      setSavingSlug(false);
    }
  };

  const openAdoptModal = useCallback(
    (demo: DemoMenuRecord) => {
      setActionTarget(null);
      setAdoptTarget(demo);
      setAdoptionType('create_new');
      setAdoptOwnerName(demo.name || '');
      setAdoptPhone('');
      setAdoptPassword('');
      setAdoptSlug(demo.slug || '');
      setAdoptPlanId(plans[0]?.id || 'starter');
      setAdoptDurationDays('30');
      setAttachStrategy('add_menu');
      setSelectedAccountId('');
      setAccountSearch('');
      setAdoptError('');
      void loadTargetAccounts();
    },
    [loadTargetAccounts, plans]
  );

  const handleAdoptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adoptTarget || isAdopting) return;
    setAdoptError('');

    if (adoptionType === 'create_new') {
      if (!adoptPhone.trim()) {
        setAdoptError('يرجى إدخال رقم هاتف صاحب المنيو.');
        return;
      }
      if (adoptPassword.trim() && adoptPassword.trim().length < 8) {
        setAdoptError('كلمة المرور يجب أن تكون 8 خانات على الأقل.');
        return;
      }
    } else if (!selectedAccountId) {
      setAdoptError('يرجى اختيار الحساب الموجود المراد ربط المنيو به.');
      return;
    }

    setIsAdopting(true);
    try {
      const cleanAdoptSlug = finalizeSlugValue(adoptSlug);
      const res = await promoteDemoMenuApi(adoptTarget.id, {
        adoptionType,
        ...(adoptionType === 'create_new'
          ? {
              phone: adoptPhone.trim(),
              ownerName: adoptOwnerName.trim() || adoptTarget.name,
              password: adoptPassword.trim() || undefined,
              slug: cleanAdoptSlug || undefined,
            }
          : {
              targetAccountId: selectedAccountId,
              attachStrategy,
            }),
        planId: adoptPlanId,
        durationDays: Math.max(1, Number(adoptDurationDays) || 30),
      });

      await syncFromServer();
      await loadDemosRegistry();
      if (newlyCreatedRid === adoptTarget.id) setNewlyCreatedRid(null);

      logActivity(
        session.phone || session.email || 'الإدارة',
        adoptionType === 'create_new'
          ? 'اعتماد منيو تجريبي وإنشاء حساب شريك'
          : 'اعتماد منيو تجريبي وربطه بحساب موجود',
        `${adoptTarget.name} ← ${res.accountName || adoptPhone.trim() || selectedAccountId}`,
        'partner'
      );

      onRefresh();
      setAdoptTarget(null);
      showToast(`تم اعتماد "${adoptTarget.name}" بنجاح`);
    } catch (err: unknown) {
      setAdoptError(err instanceof Error ? err.message : 'تعذر اعتماد المنيو');
    } finally {
      setIsAdopting(false);
    }
  };

  const handleConfirmDeleteDemo = async () => {
    if (!deleteTarget || deletingDemoId) return;
    const rid = deleteTarget.id;
    setDeletingDemoId(rid);
    try {
      await deleteDemoMenuApi(rid);
      await syncFromServer();
      setDemos((prev) => prev.filter((d) => d.id !== rid));
      if (newlyCreatedRid === rid) setNewlyCreatedRid(null);
      setDeleteTarget(null);
      onRefresh();
      showToast('تم حذف المنيو نهائياً');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف المنيو');
    } finally {
      setDeletingDemoId(null);
    }
  };

  const handleCleanupExpired = async () => {
    setCleaningExpired(true);
    try {
      const res = await cleanupExpiredDemoMenusApi();
      await syncFromServer();
      await loadDemosRegistry();
      onRefresh();
      showToast(
        res.deletedDemos > 0
          ? `تم حذف ${res.deletedDemos} منيو منتهي الصلاحية`
          : 'لا توجد منيوات منتهية الصلاحية'
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'تعذر تنظيف المنيوات المنتهية');
    } finally {
      setCleaningExpired(false);
    }
  };

  const copyMenuPath = async (menuUrl: string, keyId: string) => {
    const fullUrl = `${originUrl}${menuUrl}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedKey(keyId);
      showToast('تم نسخ رابط المنيو');
      setTimeout(() => setCopiedKey((cur) => (cur === keyId ? null : cur)), 2000);
    } catch {
      showToast(fullUrl);
    }
  };

  const cleanSlugLive = finalizeSlugValue(mandatorySlugInput);
  const allDemoOptsChecked = DEMO_OPTION_LIST.every((o) => demoOptions[o.key]);

  // ===========================================================================
  // MODALS (Native .mp-act-* glass system + responsive .mp-mi-*)
  // ===========================================================================

  const addMenuModal =
    addModalOpen && typeof document !== 'undefined'
      ? createPortal(
          <div className="mp-act-backdrop" onClick={() => setAddModalOpen(false)}>
            <div
              className="mp-act-modal-box mp-mi-add-modal"
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              onPaste={handleModalPaste}
              role="dialog"
              aria-modal="true"
              aria-label="إضافة منيو جديد"
            >
              <div className="mp-act-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div className="mp-mi-head-icon">
                    <Sparkles size={19} />
                  </div>
                  <div className="mp-act-modal-title-wrap">
                    <h3>إضافة منيو جديد</h3>
                  </div>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    onClick={() => setAddModalOpen(false)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="mp-act-modal-body">
                {addModalError && (
                  <div className="mp-act-error" role="alert" style={{ marginBottom: '12px' }}>
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{addModalError}</span>
                  </div>
                )}

                <form
                  className="mp-act-subview"
                  autoComplete="off"
                  onSubmit={(e) => void handleCreateMenuSubmit(e)}
                >
                  {/* 1. Required Two Circular Choices: Upload Menu Images vs Menu URL */}
                  <div className="mp-mi-section-label">طريقة إضافة المنيو *</div>
                  <div className="mp-mi-radio-grid" role="radiogroup" aria-label="طريقة إضافة المنيو">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={sourceChoice === 'images'}
                      className={`mp-mi-radio-card${sourceChoice === 'images' ? ' is-selected' : ''}`}
                      onClick={() => {
                        setSourceChoice('images');
                        setAddModalError('');
                      }}
                    >
                      <span className="mp-mi-radio-circle" aria-hidden="true">
                        <span className="mp-mi-radio-dot" />
                      </span>
                      <UploadCloud size={18} className="mp-mi-radio-ico" />
                      <span className="mp-mi-radio-text">رفع صور للمنيو</span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={sourceChoice === 'url'}
                      className={`mp-mi-radio-card${sourceChoice === 'url' ? ' is-selected' : ''}`}
                      onClick={() => {
                        setSourceChoice('url');
                        setAddModalError('');
                      }}
                    >
                      <span className="mp-mi-radio-circle" aria-hidden="true">
                        <span className="mp-mi-radio-dot" />
                      </span>
                      <Globe size={18} className="mp-mi-radio-ico" />
                      <span className="mp-mi-radio-text">رابط المنيو</span>
                    </button>
                  </div>

                  {/* Source Panel A: Upload Images */}
                  {sourceChoice === 'images' && (
                    <div className="mp-mi-source-box">
                      <input
                        ref={modalFileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        multiple
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            void appendModalImageFiles(e.target.files);
                          }
                          e.target.value = '';
                        }}
                      />

                      <div
                        className={`mp-mi-dropzone${isDraggingInModal ? ' is-dragging' : ''}`}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingInModal(true);
                        }}
                        onDragLeave={() => setIsDraggingInModal(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDraggingInModal(false);
                          if (e.dataTransfer?.files?.length) {
                            void appendModalImageFiles(e.dataTransfer.files);
                          }
                        }}
                        onClick={() => modalFileInputRef.current?.click()}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            modalFileInputRef.current?.click();
                          }
                        }}
                      >
                        <ImagePlus size={22} />
                        <span>اختيار صور المنيو ({attachedImages.length}/{MAX_IMAGES})</span>
                      </div>

                      {attachedImages.length > 0 && (
                        <div className="mp-mi-thumbs-grid">
                          {attachedImages.map((img) => (
                            <div key={img.id} className="mp-mi-thumb-item">
                              <img src={img.previewUrl} alt={img.name} />
                              <button
                                type="button"
                                className="mp-mi-thumb-del"
                                onClick={() =>
                                  setAttachedImages((prev) => prev.filter((x) => x.id !== img.id))
                                }
                                aria-label="حذف الصورة"
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Source Panel B: Scrape From URL */}
                  {sourceChoice === 'url' && (
                    <div className="mp-mi-source-box">
                      <label className="f mp-act-field">
                        <span>رابط المنيو الإلكتروني *</span>
                        <input
                          type="url"
                          dir="ltr"
                          value={menuUrlInput}
                          onChange={(e) => {
                            setMenuUrlInput(e.target.value);
                            setAddModalError('');
                          }}
                          placeholder="https://example.com/menu"
                          autoFocus
                        />
                      </label>
                    </div>
                  )}

                  {/* 2. Mandatory Short Link & Optional Store Name */}
                  <div className="mp-mi-fields-grid">
                    <label className="f mp-act-field">
                      <span>رابط مختصر للمنيو *</span>
                      <div className="mp-mi-slug-wrap" dir="ltr">
                        <span className="mp-mi-slug-prefix">{originHost}/</span>
                        <input
                          type="text"
                          dir="ltr"
                          value={mandatorySlugInput}
                          onChange={(e) => {
                            setMandatorySlugInput(normalizeSlugTyping(e.target.value));
                            setAddModalError('');
                          }}
                          placeholder="my-menu"
                        />
                        <button
                          type="button"
                          className="mp-mi-slug-gen"
                          onClick={() => {
                            setMandatorySlugInput(generateRandomShortSlug());
                            setAddModalError('');
                          }}
                          title="توليد رابط"
                        >
                          <Wand2 size={14} />
                        </button>
                      </div>
                    </label>

                    <label className="f mp-act-field">
                      <span>اسم المتجر (اختياري)</span>
                      <input
                        type="text"
                        value={nameHintInput}
                        onChange={(e) => setNameHintInput(e.target.value)}
                        placeholder="يُستخرج تلقائياً"
                      />
                    </label>
                  </div>

                  {/* 3. Optional Demo Showcase Addons */}
                  <div className="mp-mi-addons-head">
                    <span className="mp-mi-section-label">خيارات المنيو التجريبي (اختياري)</span>
                    <button
                      type="button"
                      className="btn s mp-mi-toggle-all-btn"
                      onClick={toggleAllDemoOptions}
                    >
                      {allDemoOptsChecked ? 'إلغاء الكل' : 'تحديد الكل'}
                    </button>
                  </div>

                  <div className="mp-mi-addons-grid">
                    {DEMO_OPTION_LIST.map((opt) => {
                      const active = demoOptions[opt.key];
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={active}
                          className={`mp-mi-addon-chip${active ? ' is-active' : ''}`}
                          onClick={() =>
                            setDemoOptions((prev) => ({
                              ...prev,
                              [opt.key]: !prev[opt.key],
                            }))
                          }
                        >
                          <span className="mp-mi-addon-check">
                            {active ? <Check size={12} /> : <Plus size={12} />}
                          </span>
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mp-act-footer is-split">
                    <button
                      type="button"
                      className="btn s mp-act-submit"
                      onClick={() => setAddModalOpen(false)}
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      className="btn p mp-act-submit"
                      disabled={
                        isSubmittingModal ||
                        !sourceChoice ||
                        cleanSlugLive.length < 3 ||
                        (sourceChoice === 'images' && attachedImages.length === 0) ||
                        (sourceChoice === 'url' && !menuUrlInput.trim())
                      }
                    >
                      {isSubmittingModal ? (
                        <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />
                      ) : (
                        <Plus size={15} />
                      )}
                      <span>{isSubmittingModal ? 'جارٍ البدء...' : 'إضافة المنيو'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const actionModal =
    actionTarget && typeof document !== 'undefined'
      ? createPortal(
          <div className="mp-act-backdrop" onClick={() => setActionTarget(null)}>
            <div
              className="mp-act-modal-box"
              style={{ width: 'min(520px, 100%)', maxHeight: 'min(90dvh, 720px)' }}
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="mp-act-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div className="mp-mi-head-icon">
                    <Store size={19} />
                  </div>
                  <div className="mp-act-modal-title-wrap">
                    <h3>{actionTarget.name}</h3>
                    <div className="mp-act-modal-sub">
                      <span dir="ltr">{actionTarget.menuUrl}</span>
                    </div>
                  </div>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    onClick={() => setActionTarget(null)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="mp-act-modal-body">
                <div className="mp-mi-action-grid">
                  <button
                    type="button"
                    className="mp-act-tile-btn"
                    onClick={() => {
                      const path = actionTarget.menuUrl;
                      setActionTarget(null);
                      onNavigate(path);
                    }}
                  >
                    <span className="mp-act-tile-btn-ico">
                      <ExternalLink size={16} />
                    </span>
                    <span className="mp-mi-action-lbl">معاينة المنيو العام</span>
                  </button>

                  <button
                    type="button"
                    className="mp-act-tile-btn"
                    disabled={Boolean(openingDashboardRid)}
                    onClick={() => void openDemoFullDashboard(actionTarget.id)}
                  >
                    <span className="mp-act-tile-btn-ico">
                      {openingDashboardRid === actionTarget.id ? (
                        <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />
                      ) : (
                        <Pencil size={16} />
                      )}
                    </span>
                    <span className="mp-mi-action-lbl">فتح لوحة تحكم المتجر</span>
                  </button>

                  <button
                    type="button"
                    className="mp-act-tile-btn"
                    onClick={() => {
                      const t = actionTarget;
                      setActionTarget(null);
                      setQrTarget(t);
                    }}
                  >
                    <span className="mp-act-tile-btn-ico">
                      <QrCode size={16} />
                    </span>
                    <span className="mp-mi-action-lbl">عرض وتحميل QR</span>
                  </button>

                  <button
                    type="button"
                    className="mp-act-tile-btn"
                    onClick={() => openSlugModal(actionTarget)}
                  >
                    <span className="mp-act-tile-btn-ico">
                      <Link2 size={16} />
                    </span>
                    <span className="mp-mi-action-lbl">تعديل الرابط المختصر</span>
                  </button>

                  <button
                    type="button"
                    className="mp-act-tile-btn"
                    onClick={() => void copyMenuPath(actionTarget.menuUrl, `act_${actionTarget.id}`)}
                  >
                    <span className="mp-act-tile-btn-ico">
                      {copiedKey === `act_${actionTarget.id}` ? <Check size={16} /> : <Copy size={16} />}
                    </span>
                    <span className="mp-mi-action-lbl">
                      {copiedKey === `act_${actionTarget.id}` ? 'تم نسخ الرابط' : 'نسخ رابط المنيو'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="mp-act-tile-btn mp-mi-action-promote"
                    onClick={() => openAdoptModal(actionTarget)}
                  >
                    <span className="mp-act-tile-btn-ico">
                      <CheckCircle2 size={16} />
                    </span>
                    <span className="mp-mi-action-lbl">اعتماد وربط بحساب شريك</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const confirmDeleteModal =
    deleteTarget && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="mp-act-backdrop"
            onClick={() => {
              if (!deletingDemoId) setDeleteTarget(null);
            }}
          >
            <div
              className="mp-act-modal-box"
              style={{ width: 'min(420px, 100%)' }}
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="mp-act-modal-head">
                <div className="mp-act-modal-title-wrap">
                  <h3>حذف المنيو: {deleteTarget.name}</h3>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    disabled={Boolean(deletingDemoId)}
                    onClick={() => setDeleteTarget(null)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
              <div className="mp-act-modal-body">
                <div className="mp-act-footer is-split">
                  <button
                    type="button"
                    className="btn s mp-act-submit"
                    disabled={Boolean(deletingDemoId)}
                    onClick={() => setDeleteTarget(null)}
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    className="btn p mp-act-submit mp-mi-danger-confirm"
                    disabled={Boolean(deletingDemoId)}
                    onClick={() => void handleConfirmDeleteDemo()}
                  >
                    {deletingDemoId === deleteTarget.id ? (
                      <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />
                    ) : (
                      <Trash2 size={15} />
                    )}
                    <span>{deletingDemoId === deleteTarget.id ? 'جارٍ الحذف...' : 'تأكيد الحذف'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const adoptionModal =
    adoptTarget && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="mp-act-backdrop"
            onClick={() => {
              if (!isAdopting) setAdoptTarget(null);
            }}
          >
            <div
              className="mp-act-modal-box"
              style={{ width: 'min(660px, 100%)', maxHeight: 'min(90dvh, 780px)' }}
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="mp-act-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div className="mp-mi-head-icon">
                    <CheckCircle2 size={20} />
                  </div>
                  <div className="mp-act-modal-title-wrap">
                    <h3>اعتماد المنيو: {adoptTarget.name}</h3>
                    <div className="mp-act-modal-sub">
                      <span dir="ltr">{adoptTarget.menuUrl}</span>
                    </div>
                  </div>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    disabled={isAdopting}
                    onClick={() => setAdoptTarget(null)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="mp-act-modal-body">
                {adoptError && (
                  <div className="mp-act-error" role="alert">
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{adoptError}</span>
                  </div>
                )}

                <form
                  className="mp-act-subview"
                  autoComplete="off"
                  onSubmit={(e) => void handleAdoptSubmit(e)}
                >
                  <div className="mp-act-tile-grid">
                    <button
                      type="button"
                      className="mp-act-tile-btn"
                      onClick={() => {
                        setAdoptionType('create_new');
                        setAdoptError('');
                      }}
                      style={{
                        borderColor: adoptionType === 'create_new' ? 'var(--brand)' : undefined,
                        background:
                          adoptionType === 'create_new'
                            ? 'color-mix(in srgb, var(--brand) 14%, transparent)'
                            : undefined,
                      }}
                    >
                      <span className="mp-act-tile-btn-ico">
                        <UserPlus size={16} />
                      </span>
                      <span className="mp-mi-action-lbl">إنشاء حساب جديد لصاحب المنيو</span>
                    </button>

                    <button
                      type="button"
                      className="mp-act-tile-btn"
                      onClick={() => {
                        setAdoptionType('attach_existing');
                        setAdoptError('');
                        if (targetAccounts.length === 0 && !accountsLoading) {
                          void loadTargetAccounts();
                        }
                      }}
                      style={{
                        borderColor: adoptionType === 'attach_existing' ? 'var(--brand)' : undefined,
                        background:
                          adoptionType === 'attach_existing'
                            ? 'color-mix(in srgb, var(--brand) 14%, transparent)'
                            : undefined,
                      }}
                    >
                      <span className="mp-act-tile-btn-ico">
                        <UserCheck size={16} />
                      </span>
                      <span className="mp-mi-action-lbl">ربط بحساب موجود مسبقاً</span>
                    </button>
                  </div>

                  {adoptionType === 'create_new' && (
                    <div className="mp-mi-source-box">
                      <div className="mp-act-form-grid">
                        <label className="f mp-act-field">
                          <span>اسم صاحب المنيو</span>
                          <input
                            type="text"
                            autoComplete="off"
                            value={adoptOwnerName}
                            onChange={(e) => setAdoptOwnerName(e.target.value)}
                            placeholder={adoptTarget.name}
                          />
                        </label>

                        <label className="f mp-act-field">
                          <span>رقم الهاتف *</span>
                          <input
                            type="tel"
                            dir="ltr"
                            autoComplete="off"
                            value={adoptPhone}
                            onChange={(e) => setAdoptPhone(e.target.value)}
                            placeholder="07xxxxxxxxx"
                            required
                          />
                        </label>

                        <label className="f mp-act-field">
                          <span>كلمة المرور (اختياري)</span>
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={adoptPassword}
                            onChange={(e) => setAdoptPassword(e.target.value)}
                            placeholder="8 خانات فأكثر"
                          />
                        </label>

                        <label className="f mp-act-field">
                          <span>الرابط المختصر</span>
                          <input
                            type="text"
                            dir="ltr"
                            autoComplete="off"
                            value={adoptSlug}
                            onChange={(e) => setAdoptSlug(normalizeSlugTyping(e.target.value))}
                            placeholder={adoptTarget.slug}
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {adoptionType === 'attach_existing' && (
                    <div className="mp-mi-source-box" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <div style={{ position: 'relative', flex: 1 }}>
                          <Search
                            size={14}
                            style={{
                              position: 'absolute',
                              right: '11px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              color: 'var(--muted)',
                              pointerEvents: 'none',
                            }}
                          />
                          <input
                            className="inp"
                            value={accountSearch}
                            onChange={(e) => setAccountSearch(e.target.value)}
                            placeholder="بحث عن حساب..."
                            style={{ paddingRight: '34px', width: '100%' }}
                          />
                        </div>
                        <button
                          type="button"
                          className="btn s"
                          disabled={accountsLoading}
                          onClick={() => void loadTargetAccounts()}
                          style={{ padding: '8px 10px', flexShrink: 0 }}
                        >
                          <RefreshCw
                            size={14}
                            style={accountsLoading ? { animation: 'spin 1s linear infinite' } : undefined}
                          />
                        </button>
                      </div>

                      <div className="mp-mi-acc-list">
                        {accountsLoading && targetAccounts.length === 0 ? (
                          <div className="mp-mi-empty-mini">جارٍ التحميل...</div>
                        ) : filteredAccounts.length === 0 ? (
                          <div className="mp-mi-empty-mini">لا توجد حسابات مطابقة</div>
                        ) : (
                          filteredAccounts.map((acc) => {
                            const selected = selectedAccountId === acc.id;
                            return (
                              <button
                                key={acc.id}
                                type="button"
                                className={`mp-mi-acc-row${selected ? ' is-selected' : ''}`}
                                onClick={() => {
                                  setSelectedAccountId(acc.id);
                                  setAdoptError('');
                                }}
                              >
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 800, fontSize: '13px', color: 'var(--ink)' }}>
                                    {acc.name} {acc.restaurantName ? `— ${acc.restaurantName}` : ''}
                                  </div>
                                  <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
                                    {acc.phone ? <span dir="ltr">{acc.phone}</span> : ''}
                                  </div>
                                </div>
                                {selected && <Check size={16} style={{ color: 'var(--brand)', flexShrink: 0 }} />}
                              </button>
                            );
                          })
                        )}
                      </div>

                      <div className="mp-act-tile-grid">
                        <button
                          type="button"
                          className="mp-act-tile-btn"
                          onClick={() => setAttachStrategy('add_menu')}
                          style={{
                            borderColor: attachStrategy === 'add_menu' ? 'var(--brand)' : undefined,
                            background:
                              attachStrategy === 'add_menu'
                                ? 'color-mix(in srgb, var(--brand) 14%, transparent)'
                                : undefined,
                          }}
                        >
                          <span className="mp-act-tile-btn-ico">
                            <Plus size={15} />
                          </span>
                          <span className="mp-mi-action-lbl">إضافة كمنيو جديد</span>
                        </button>

                        <button
                          type="button"
                          className="mp-act-tile-btn"
                          onClick={() => setAttachStrategy('replace_existing_menu')}
                          style={{
                            borderColor:
                              attachStrategy === 'replace_existing_menu' ? 'var(--brand)' : undefined,
                            background:
                              attachStrategy === 'replace_existing_menu'
                                ? 'color-mix(in srgb, var(--brand) 14%, transparent)'
                                : undefined,
                          }}
                        >
                          <span className="mp-act-tile-btn-ico">
                            <Replace size={15} />
                          </span>
                          <span className="mp-mi-action-lbl">تطبيق واستبدال المنيو</span>
                        </button>
                      </div>

                      {selectedExistingAccount && (
                        <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--brand-ink, var(--brand))' }}>
                          {selectedExistingAccount.name}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="mp-act-form-grid">
                    <div className="f mp-act-field">
                      <span>الباقة</span>
                      <AppSelect
                        title="الباقة"
                        value={adoptPlanId}
                        onChange={setAdoptPlanId}
                        options={planOptions}
                      />
                    </div>
                    <div className="f mp-act-field">
                      <span>مدة الاشتراك</span>
                      <AppSelect
                        title="مدة الاشتراك"
                        value={adoptDurationDays}
                        onChange={setAdoptDurationDays}
                        options={PARTNER_DURATION_PRESETS}
                      />
                    </div>
                  </div>

                  <div className="mp-act-footer is-split">
                    <button
                      type="button"
                      className="btn s mp-act-submit"
                      disabled={isAdopting}
                      onClick={() => setAdoptTarget(null)}
                    >
                      إلغاء
                    </button>
                    <button type="submit" className="btn p mp-act-submit" disabled={isAdopting}>
                      {isAdopting ? (
                        <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />
                      ) : (
                        <CheckCircle2 size={15} />
                      )}
                      <span>{isAdopting ? 'جارٍ الاعتماد...' : 'اعتماد المنيو'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const customSlugModal =
    slugTarget && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="mp-act-backdrop"
            onClick={() => {
              if (!savingSlug) setSlugTarget(null);
            }}
          >
            <div
              className="mp-act-modal-box"
              style={{ width: 'min(480px, 100%)' }}
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="mp-act-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div className="mp-mi-head-icon">
                    <Link2 size={18} />
                  </div>
                  <div className="mp-act-modal-title-wrap">
                    <h3>الرابط المختصر: {slugTarget.name}</h3>
                  </div>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    disabled={savingSlug}
                    onClick={() => setSlugTarget(null)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="mp-act-modal-body">
                {slugError && (
                  <div className="mp-act-error" role="alert">
                    <AlertCircle size={15} style={{ flexShrink: 0 }} />
                    <span>{slugError}</span>
                  </div>
                )}

                <form
                  className="mp-act-subview"
                  autoComplete="off"
                  onSubmit={(e) => void handleSaveCustomSlug(e)}
                >
                  <label className="f mp-act-field">
                    <span>الرابط المختصر *</span>
                    <div className="mp-mi-slug-wrap" dir="ltr">
                      <span className="mp-mi-slug-prefix">{originHost}/</span>
                      <input
                        type="text"
                        autoFocus
                        dir="ltr"
                        value={slugInput}
                        onChange={(e) => {
                          setSlugInput(normalizeSlugTyping(e.target.value));
                          setSlugError('');
                        }}
                        placeholder="my-menu-name"
                      />
                    </div>
                  </label>

                  <div className="mp-act-footer is-split">
                    <button
                      type="button"
                      className="btn s mp-act-submit"
                      disabled={savingSlug}
                      onClick={() => setSlugTarget(null)}
                    >
                      إلغاء
                    </button>
                    <button type="submit" className="btn p mp-act-submit" disabled={savingSlug}>
                      {savingSlug ? (
                        <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} />
                      ) : (
                        <Check size={15} />
                      )}
                      <span>{savingSlug ? 'جارٍ الحفظ...' : 'حفظ الرابط'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const qrModal =
    qrTarget && typeof document !== 'undefined'
      ? createPortal(
          <div className="mp-act-backdrop" onClick={() => setQrTarget(null)}>
            <div
              className="mp-act-modal-box"
              style={{ width: 'min(520px, 100%)', maxHeight: 'min(92dvh, 780px)' }}
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
            >
              <div className="mp-act-modal-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                  <div className="mp-mi-head-icon">
                    <QrCode size={18} />
                  </div>
                  <div className="mp-act-modal-title-wrap">
                    <h3>رمز QR: {qrTarget.name}</h3>
                  </div>
                </div>
                <div className="mp-act-modal-head-btns">
                  <button
                    type="button"
                    className="btn s mp-act-head-close"
                    onClick={() => setQrTarget(null)}
                    aria-label="إغلاق"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="mp-act-modal-body">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                    marginBottom: '14px',
                  }}
                >
                  {QR_QUICK_THEMES.map((th) => {
                    const active = qrBgPreset === th.id;
                    return (
                      <button
                        key={th.id}
                        type="button"
                        className={`mp-act-preset-btn${active ? ' is-active' : ''}`}
                        style={{ padding: '0 12px', height: '30px' }}
                        onClick={() => setQrBgPreset(th.id)}
                      >
                        {th.label}
                      </button>
                    );
                  })}
                </div>

                <div style={{ width: '100%', maxWidth: '400px', margin: '0 auto' }}>
                  <QRCodeView
                    url={`${originUrl}${qrTarget.menuUrl}`}
                    restaurantName={qrTarget.name}
                    logoUrl={qrTarget.logo || undefined}
                    showLogo={Boolean(qrTarget.logo)}
                    centerMode={qrTarget.logo ? 'logo' : 'utensils'}
                    bgPreset={qrBgPreset}
                    showUrlFooter={true}
                    size={210}
                    onCopied={() => showToast('تم نسخ رابط المنيو')}
                  />
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="mp-mi-page">
      {/* Page Title Only */}
      <div className="mp-dash-head" style={{ marginBottom: '12px' }}>
        <div className="mp-dash-head-title-row">
          <h2 className="mp-dash-head-title">{pageTitle || 'إضافة منيو جديد'}</h2>
        </div>
      </div>

      {/* ItemsPage-style Toolbar */}
      <div className="mp-items-toolbar">
        <button
          type="button"
          className="btn p mp-items-add-btn"
          onClick={openAddMenuModal}
        >
          <Plus size={18} />
          <span>إضافة منيو جديد</span>
        </button>

        <div className="mp-mi-toolbar-end">
          {expiredDemosCount > 0 && (
            <button
              type="button"
              className="btn s mp-mi-expired-btn"
              disabled={cleaningExpired}
              onClick={() => void handleCleanupExpired()}
            >
              <Trash2 size={14} />
              <span>حذف المنتهية ({expiredDemosCount})</span>
            </button>
          )}

          <button
            type="button"
            className={`mp-compass-btn${searchOpen || demoSearch ? ' is-active' : ''}`}
            onClick={() => {
              if (searchOpen && demoSearch) setDemoSearch('');
              setSearchOpen((prev) => !prev);
            }}
            aria-label="بحث"
            aria-expanded={searchOpen}
          >
            <Search size={18} />
          </button>

          <button
            type="button"
            className="mp-compass-btn"
            disabled={demosLoading}
            onClick={() => void loadDemosRegistry()}
            aria-label="تحديث"
          >
            <RefreshCw
              size={17}
              style={demosLoading ? { animation: 'spin 1s linear infinite' } : undefined}
            />
          </button>

          <div className="mp-items-count-box" aria-label="سجل المنيوات">
            <span className="mp-items-count-label">السجل</span>
            <span className="mp-items-count-divider" aria-hidden="true" />
            <span className="mp-items-count-num">{demos.length}</span>
          </div>
        </div>
      </div>

      {/* Expandable Search Bar */}
      {(searchOpen || demoSearch.length > 0) && (
        <div className="mp-compass-search-bar">
          <Search size={17} className="mp-compass-search-ico" />
          <input
            type="search"
            className="mp-compass-search-input"
            value={demoSearch}
            onChange={(e) => setDemoSearch(e.target.value)}
            placeholder="بحث باسم المنيو أو الرابط..."
            autoFocus={searchOpen}
          />
          {demoSearch && (
            <button
              type="button"
              className="mp-compass-clear-btn"
              onClick={() => setDemoSearch('')}
              aria-label="مسح البحث"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {/* Registry List */}
      <div className="mp-mi-registry-list">
        {/* Top Active Jobs with Upload Status, Safe-to-Leave Indicator & Server Background Progress */}
        {pendingJobs.map((job) => {
          const isStaleUpload =
            job.status === 'uploading' && !localUploadingIdsRef.current.has(job.id);
          const canDismiss = Boolean(job.error) || isStaleUpload;
          const isReadyToLeave =
            !job.error && !isStaleUpload && (job.canLeavePage || job.status === 'processing');

          return (
            <div
              key={job.id}
              className={`mp-mi-job-card${job.error || isStaleUpload ? ' is-error' : ''}`}
            >
              <div className="mp-mi-job-main">
                <div className="mp-mi-card-avatar">
                  {job.previewUrl ? (
                    <img src={job.previewUrl} alt={job.title} />
                  ) : job.sourceType === 'url' ? (
                    <Globe size={20} style={{ color: 'var(--brand)' }} />
                  ) : (
                    <Store size={20} style={{ color: 'var(--brand)' }} />
                  )}
                </div>

                <div className="mp-mi-job-info">
                  <div className="mp-mi-job-head">
                    {job.error || isStaleUpload ? (
                      <AlertCircle size={15} style={{ color: '#ef4444', flexShrink: 0 }} />
                    ) : (
                      <Loader2
                        size={15}
                        style={{
                          color: 'var(--brand-ink, var(--brand))',
                          animation: 'spin 1s linear infinite',
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <span className="mp-mi-card-title">{job.title}</span>
                    <span className="mp-mi-slug-pill" dir="ltr">
                      /{job.slug}
                    </span>
                    {isReadyToLeave && (
                      <span className="mp-mi-job-leave-badge">
                        <CheckCircle2 size={12} />
                        <span>يمكنك المغادرة الآن</span>
                      </span>
                    )}
                    {job.status === 'uploading' && !isStaleUpload && (
                      <span className="mp-mi-job-uploading-badge">
                        <span>جارٍ رفع الصور...</span>
                      </span>
                    )}
                  </div>

                  {!job.error && !isStaleUpload ? (
                    <>
                      <div className="mp-mi-progress-track">
                        <div
                          className="mp-mi-progress-fill"
                          style={{ width: `${Math.min(100, Math.max(4, job.progressPct))}%` }}
                        />
                      </div>
                      <div className="mp-mi-job-meta">
                        <span>{job.statusText}</span>
                        <strong className="mp-mi-job-pct">{job.progressPct}%</strong>
                      </div>
                      {isReadyToLeave ? (
                        <div className="mp-mi-job-leave-note">
                          <CheckCircle2 size={13} style={{ flexShrink: 0 }} />
                          <span>
                            {job.sourceType === 'images'
                              ? `تم رفع ${job.uploadedCount > 0 ? `(${job.uploadedCount} من ${job.totalImages || job.uploadedCount}) ` : ''}الصور بنجاح — يمكنك إغلاق الصفحة أو تحديثها أو الانتقال لأي قسم، وسيكتمل إنشاء المنيو تلقائياً.`
                              : 'المعالجة مستمرة على الخادم — يمكنك إغلاق الصفحة أو تحديثها الآن، وسيكتمل إنشاء المنيو تلقائياً.'}
                          </span>
                        </div>
                      ) : job.status === 'uploading' ? (
                        <div className="mp-mi-job-upload-note">
                          يرجى الانتظار بضع ثوانٍ حتى يكتمل رفع الصور للخادم قبل مغادرة الصفحة.
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="mp-mi-job-err">
                      {job.error || 'توقف رفع الصور قبل اكتماله بسبب تحديث الصفحة — يمكنك الإلغاء وإعادة المحاولة.'}
                    </div>
                  )}
                </div>
              </div>

              {canDismiss && (
                <button
                  type="button"
                  className="btn s mp-mi-btn"
                  onClick={() => dismissJob(job.id)}
                >
                  {isStaleUpload ? 'إلغاء' : 'إغلاق'}
                </button>
              )}
            </div>
          );
        })}

        {/* Empty State */}
        {!demosLoading && pendingJobs.length === 0 && filteredDemos.length === 0 && (
          <div className="mp-mi-empty-box">
            {demos.length === 0 ? 'السجل فارغ' : 'لا توجد نتائج مطابقة'}
          </div>
        )}

        {/* Existing Demo Menus — Delete (icon only), View (eye icon only), Take Action (text only) */}
        {filteredDemos.map((d) => {
          const isNew = newlyCreatedRid === d.id;
          return (
            <div
              key={d.id}
              className={`mp-mi-card${isNew ? ' is-new' : ''}${d.isExpired ? ' is-expired' : ''}`}
            >
              <div className="mp-mi-card-main">
                <div className="mp-mi-card-avatar">
                  {d.logo ? (
                    <img src={d.logo} alt={d.name} />
                  ) : (
                    <Store size={20} style={{ color: 'var(--muted)' }} />
                  )}
                </div>

                <div className="mp-mi-card-info">
                  <div className="mp-mi-card-title-row">
                    <span className="mp-mi-card-title">{d.name}</span>
                    {isNew && <span className="mp-mi-badge is-brand">جديد</span>}
                    {d.isExpired && <span className="mp-mi-badge is-warn">منتهي</span>}
                  </div>
                  <div className="mp-mi-card-meta">
                    <span className="mp-mi-slug-pill" dir="ltr">
                      {d.menuUrl}
                    </span>
                    <span className="mp-mi-counts">
                      {d.catsCount} قسم · {d.itemsCount} صنف
                    </span>
                  </div>
                </div>
              </div>

              <div className="mp-mi-card-actions">
                <button
                  type="button"
                  className="btn s mp-mi-icon-btn is-danger"
                  onClick={() => setDeleteTarget(d)}
                  aria-label="حذف"
                  title="حذف"
                >
                  <Trash2 size={15} />
                </button>

                <button
                  type="button"
                  className="btn s mp-mi-icon-btn"
                  onClick={() => onNavigate(d.menuUrl)}
                  aria-label="معاينة المنيو"
                  title="معاينة المنيو"
                >
                  <Eye size={15} />
                </button>

                <button
                  type="button"
                  className="btn p mp-mi-btn"
                  onClick={() => setActionTarget(d)}
                >
                  <span>اتخذ إجراء</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {addMenuModal}
      {actionModal}
      {confirmDeleteModal}
      {adoptionModal}
      {customSlugModal}
      {qrModal}
    </div>
  );
};
