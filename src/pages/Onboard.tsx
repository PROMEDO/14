/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import React, { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Category, MenuItem, Restaurant, SiteSettings } from '../types';
import {
  deleteItemAndSync,
  deleteManyAndSync,
  formatNumber,
  getCollection,
  getItem,
  getPlans,
  getSession,
  getSlugForRestaurantId,
  isValidUploadImageFile,
  putItemAndSync,
  saveOnboardProfileToServer,
  setSession,
  uid,
  uploadCompressedImageToUrl,
  resolveEffectiveThemeMode,
} from '../utils/storage';
import { getDashboardTabPath } from '../utils/router';
import { getLocalizedPlanName, resolveRestaurantPlan } from '../utils/plans';
import { AppSelect } from '../components/AppSelect';
import { TimePickerField } from '../components/TimePickerField';
import {
  UtensilsCrossed,
  ShoppingBag,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Globe,
  Clock,
  Layers,
  Plus,
  Pencil,
  Trash2,
  Sun,
  Moon,
  Eye,
  LayoutDashboard,
  SlidersHorizontal,
  Sparkles,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import { ImageSuggestionPicker } from '../components/ImageSuggestionPicker';
import { AjaxConfirmModal, AjaxDialogState, INITIAL_AJAX_DIALOG } from '../components/AjaxConfirmModal';
import { AppLogo } from '../components/AppLogo';
import '../styles/onboard-simple.css';
import { UnifiedSetupProgressBar, UnifiedSetupStage } from '../components/UnifiedSetupProgressBar';
import {
  DEFAULT_RESTAURANT_TAGLINE,
  ensureRestaurantDefaults,
  getDefaultBusinessMedia,
  getPublicMenuUrlPath,
  getSubdomainBaseDomain,
  isReservedSlug,
  navigateToMainSite,
  sanitizeProjectTagline,
  sanitizeSlug,
} from '../utils/businessDefaults';
import { seedStoreCatalogForAccount } from '../data/storeSeedCatalog';
import {
  applyNoImagePlaceholderOnError,
  getNoImageBgColor,
  getNoImagePlaceholderUrl,
} from '../utils/noImagePlaceholder';

interface OnboardingViewProps {
  restaurantId: string;
  site: SiteSettings;
  onNavigate: (hash: string) => void;
  onRefresh: () => void;
}

export const OnboardingView: React.FC<OnboardingViewProps> = ({
  restaurantId,
  site: _site,
  onNavigate,
  onRefresh,
}) => {
  let initialRest = getItem<Restaurant>(`restaurants/${restaurantId}`);
  if (!initialRest) {
    initialRest = {
      id: restaurantId,
      n: 'مشروعي الجديد',
      ow: '',
      ph: '',
      p: 'الباقة الاقتصادية',
      planId: 'starter',
      sub: 'شهري',
      e: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
      on: 1,
      done: 0,
      lay: 'list',
      themeMode: 'light',
      themePreset: 'clean-light',
      color: '#0F766E',
      projectType: 'restaurant',
      country: 'العراق',
      region: 'بغداد',
      currency: 'د.ع',
      isPaid: true,
    };
  }
  const resolvedPlan = resolveRestaurantPlan(initialRest, getPlans());
  // Same theme as the home, login and signup pages, so the whole signup journey looks like one flow.
  const homeTheme: 'light' | 'dark' = resolveEffectiveThemeMode(_site.homeThemeMode || 'light');
  const isLightOnboard = homeTheme === 'light';
  const prefersReducedMotion = useReducedMotion();

  React.useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = 'Menu Plus | تجهيز مشروعك';
    }
  }, []);

  // Steps: 0 = Project Info, 1 = Hours, 2 = Categories, 3 = Items, 4 = Finish ("مبروك"), 5 = Complete Editing ("أكمل التعديل على المنيو")
  const [step, setStep] = useState<number>(0);
  const [isSavingStep, setIsSavingStep] = useState(false);

  // Step 0: Project Identity (Name, Optional Phone without verification, Type, Logo & Cover)
  const initialDefaultLogo = getDefaultBusinessMedia(initialRest.projectType).logo;
  const initialDefaultBanner = getDefaultBusinessMedia(initialRest.projectType).banner;
  const [projectName, setProjectName] = useState<string>(
    initialRest.n && initialRest.n !== 'مشروعي الجديد' ? initialRest.n : ''
  );
  const [projectPhone, setProjectPhone] = useState<string>(initialRest.ph || '');
  const [projectType, setProjectType] = useState<'restaurant' | 'store'>(
    (initialRest.projectType as 'restaurant' | 'store') || 'restaurant'
  );
  const [logoImg, setLogoImg] = useState<string>(
    initialRest.logo && initialRest.logo !== initialDefaultLogo ? initialRest.logo : ''
  );
  const [coverImg, setCoverImg] = useState<string>(
    initialRest.coverImages?.[0] && initialRest.coverImages[0] !== initialDefaultBanner
      ? initialRest.coverImages[0]
      : ''
  );
  const [customSubdomain, setCustomSubdomain] = useState<string>(initialRest?.slug || '');
  const [subdomainStatus, setSubdomainStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const baseDomain = getSubdomainBaseDomain(_site);
  const subdomainEnabled = _site?.subdomainRules?.enabled === true;

  // Step 1: Working Hours
  const [hoursMode, setHoursMode] = useState<'24' | 'c'>(initialRest?.h?.m || '24');
  const [hoursFrom, setHoursFrom] = useState<string>(initialRest?.h?.f || '09:00');
  const [hoursTo, setHoursTo] = useState<string>(initialRest?.h?.t || '23:00');

  // Step 2: Categories
  const [newCatName, setNewCatName] = useState<string>('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatValue, setEditingCatValue] = useState<string>('');

  // Step 3: Items
  const [itemCat, setItemCat] = useState<string>('');
  const [itemName, setItemName] = useState<string>('');
  const [itemPrice, setItemPrice] = useState<number | ''>('');
  const [itemDesc, setItemDesc] = useState<string>('');
  const [itemImage, setItemImage] = useState<string>('');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string>('');
  const [showItemDesc, setShowItemDesc] = useState(false);

  // Step 5: Complete Menu Customization (Description, Light/Dark mode, Accent color, Layout, Categories, Items)
  const [customizeTab, setCustomizeTab] = useState<'style' | 'cats' | 'items'>('style');
  const [tagline, setTagline] = useState<string>(() =>
    sanitizeProjectTagline(initialRest?.tagline, initialRest?.projectType)
  );
  const [aboutText, setAboutText] = useState<string>(initialRest?.aboutText || '');
  const [menuThemeMode, setMenuThemeMode] = useState<'light' | 'dark'>(
    initialRest?.themeMode === 'dark' ? 'dark' : 'light'
  );
  const [menuColor] = useState<string>(initialRest?.color || '#0F766E');
  const [menuLayout, setMenuLayout] = useState<'list' | 'grid' | 'cards'>(
    initialRest?.lay === 'grid' ? 'grid' : initialRest?.lay === 'cards' ? 'cards' : 'list'
  );

  const [error, setError] = useState<string>('');
  const [ajaxDialog, setAjaxDialog] = useState<AjaxDialogState>(INITIAL_AJAX_DIALOG);
  const itemFormRef = useRef<HTMLFormElement | null>(null);

  React.useEffect(() => {
    const clean = sanitizeSlug(customSubdomain);
    if (!resolvedPlan.perms.customSlug || !clean) {
      setSubdomainStatus('idle');
      return;
    }
    if (clean.length < 3 || isReservedSlug(clean)) {
      setSubdomainStatus('invalid');
      return;
    }
    setSubdomainStatus('checking');
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/subdomains/check?slug=${encodeURIComponent(clean)}&excludeRid=${encodeURIComponent(restaurantId)}`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        setSubdomainStatus(data?.available ? 'available' : 'taken');
      } catch {
        setSubdomainStatus('idle');
      }
    }, 320);
    return () => clearTimeout(timer);
  }, [customSubdomain, restaurantId, resolvedPlan.perms.customSlug]);

  const triggerAjaxConfirm = (
    title: string,
    message: string,
    type: 'warn' | 'danger' | 'info',
    confirmLabel: string,
    action: () => void | Promise<void>,
    successMessage: string
  ) => {
    setAjaxDialog({
      isOpen: true,
      type,
      title,
      message,
      confirmLabel,
      isCompleted: false,
      successMessage,
      onConfirm: async () => {
        try {
          await action();
          setAjaxDialog((prev) => ({ ...prev, isCompleted: true }));
          setTimeout(() => {
            setAjaxDialog((prev) => ({ ...prev, isOpen: false, isCompleted: false }));
          }, 900);
        } catch (err) {
          setAjaxDialog(INITIAL_AJAX_DIALOG);
          setError(
            err instanceof Error && err.message
              ? err.message
              : 'تعذر تنفيذ العملية في قاعدة البيانات.'
          );
        }
      },
    });
  };

  const allCategories = getCollection<Category>('cats')
    .filter((c) => c.rid === restaurantId)
    .sort((a, b) => (a.o ?? 0) - (b.o ?? 0));
  const allItems = getCollection<MenuItem>('items')
    .filter((i) => i.rid === restaurantId)
    .sort((a, b) => (a.o ?? 0) - (b.o ?? 0));

  const isStore = projectType === 'store';
  const storeCatSuggestions = [
    'الهواتف الذكية',
    'اللابتوبات والأجهزة اللوحية',
    'السماعات والصوتيات',
    'الساعات الذكية',
    'الشواحن والإكسسوارات',
    'الألعاب والمنزل الذكي',
  ];
  const restCatSuggestions = [
    'البرجر',
    'البيتزا',
    'المشروبات والعصائر',
    'المقبلات',
    'الشاورما والوجبات',
  ];

  const onboardStageMap: Record<number, UnifiedSetupStage> = {
    0: 'onboard-info',
    1: 'onboard-hours',
    2: 'onboard-cats',
    3: 'onboard-items',
    4: 'onboard-ready',
  };

  // Media upload helpers for Logo & Cover
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !(await isValidUploadImageFile(file))) return;
    try {
      const uploadedUrl = await uploadCompressedImageToUrl(file, 'logo');
      setLogoImg(uploadedUrl);
      setError('');
    } catch {
      // ignore invalid file silently
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !(await isValidUploadImageFile(file))) return;
    try {
      const uploadedUrl = await uploadCompressedImageToUrl(file, 'banner');
      setCoverImg(uploadedUrl);
      setError('');
    } catch {
      // ignore invalid file silently
    }
  };

  // ============================================================================
  // NAVIGATION HANDLERS
  // ============================================================================
  const handleNext = async () => {
    setError('');
    const currentRest = getItem<Restaurant>(`restaurants/${restaurantId}`) || initialRest!;

    // Step 0: Project Name, Optional Phone, Type, Logo & Cover
    if (step === 0) {
      const cleanName = projectName.trim();
      if (!cleanName) {
        setError('يرجى إدخال اسم المشروع للمتابعة.');
        return;
      }

      let cleanSub = '';
      if (resolvedPlan.perms.customSlug && customSubdomain.trim()) {
        cleanSub = sanitizeSlug(customSubdomain);
        if (cleanSub.length < 3 || isReservedSlug(cleanSub) || subdomainStatus === 'taken') {
          setError(
            subdomainStatus === 'taken'
              ? 'هذا الرابط الفرعي محجوز لمتجر آخر، يرجى اختيار اسم مختلف.'
              : 'الدومين الفرعي غير صالح أو محجوز (استخدم 3 أحرف إنجليزية على الأقل).'
          );
          return;
        }
      }

      const phoneDigits = projectPhone.replace(/\D/g, '');
      if (phoneDigits && phoneDigits.length < 7) {
        setError('رقم الهاتف قصير، اكتبه كاملاً أو اتركه فارغاً.');
        return;
      }

      const defaults = getDefaultBusinessMedia(projectType);
      const otherType = projectType === 'store' ? 'restaurant' : 'store';
      const otherDefaults = getDefaultBusinessMedia(otherType);
      const finalLogo = logoImg.trim() || defaults.logo;
      const finalCover = projectType === 'store' ? [coverImg.trim() || defaults.banner] : [];
      const cleanPhone = projectPhone.trim();

      const curTagline = (currentRest.tagline || '').trim();
      const curAbout = (currentRest.aboutText || '').trim();
      const resolvedTagline =
        !curTagline || curTagline === otherDefaults.tagline ? defaults.tagline : curTagline;
      const resolvedAbout =
        !curAbout || curAbout === otherDefaults.aboutText ? defaults.aboutText : curAbout;

      setIsSavingStep(true);
      try {
        const nextRest = ensureRestaurantDefaults({
          ...currentRest,
          n: cleanName,
          ow: currentRest.ow || cleanName,
          ph: cleanPhone,
          projectType,
          logo: finalLogo,
          coverImages: finalCover,
          tagline: resolvedTagline,
          aboutText: resolvedAbout,
          ...(cleanSub
            ? { slug: cleanSub, subdomain: subdomainEnabled ? cleanSub : '' }
            : { subdomain: '' }),
        });
        const saveRes = await saveOnboardProfileToServer({
          rid: restaurantId,
          n: cleanName,
          ph: cleanPhone,
          projectType,
          logo: finalLogo,
          coverImages: finalCover,
          tagline: resolvedTagline,
          aboutText: resolvedAbout,
          ...(cleanSub ? { slug: cleanSub } : {}),
        });
        if (!saveRes.ok) {
          setError(saveRes.error || 'تعذر حفظ بيانات المشروع في قاعدة البيانات.');
          return;
        }
        await putItemAndSync(`restaurants/${restaurantId}`, saveRes.restaurant || nextRest);
        setTagline(resolvedTagline);
        setAboutText(resolvedAbout);
        onRefresh();
        setStep(1);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'تعذر حفظ بيانات المشروع في قاعدة البيانات.'
        );
      } finally {
        setIsSavingStep(false);
      }
      return;
    }

    // Step 1: Working Hours
    if (step === 1) {
      const nextHours: Restaurant['h'] = {
        m: hoursMode,
        f: hoursMode === 'c' ? hoursFrom : undefined,
        t: hoursMode === 'c' ? hoursTo : undefined,
      };
      setIsSavingStep(true);
      try {
        const saveRes = await saveOnboardProfileToServer({
          rid: restaurantId,
          h: nextHours,
        });
        if (!saveRes.ok) {
          setError(saveRes.error || 'تعذر حفظ ساعات العمل في قاعدة البيانات.');
          return;
        }
        await putItemAndSync(`restaurants/${restaurantId}`, saveRes.restaurant || {
          ...currentRest,
          h: nextHours,
        });
        setStep(2);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'تعذر حفظ ساعات العمل في قاعدة البيانات.'
        );
      } finally {
        setIsSavingStep(false);
      }
      return;
    }

    // Step 2: Categories
    if (step === 2) {
      if (allCategories.length === 0) {
        setError('يرجى إضافة قسم واحد على الأقل للمتابعة.');
        return;
      }
      if (!itemCat && allCategories.length > 0) {
        setItemCat(allCategories[0].id);
      }
      setStep(3);
      return;
    }

    // Step 3: Items -> Finish (MUST have at least 1 category AND 1 item)
    if (step === 3) {
      if (allCategories.length === 0) {
        setError('يرجى إضافة قسم واحد على الأقل أولاً.');
        setStep(2);
        return;
      }
      if (allItems.length === 0) {
        setError(
          isStore
            ? 'يرجى إضافة منتج واحد على الأقل للمتجر قبل المتابعة.'
            : 'يرجى إضافة عنصر واحد على الأقل للمنيو قبل المتابعة.'
        );
        return;
      }

      setIsSavingStep(true);
      try {
        const saveRes = await saveOnboardProfileToServer({
          rid: restaurantId,
          done: 1,
          on: 1,
        });
        if (!saveRes.ok) {
          setError(saveRes.error || 'تعذر حفظ حالة الإعداد في قاعدة البيانات.');
          return;
        }
        const finalized = ensureRestaurantDefaults({
          ...(saveRes.restaurant || currentRest),
          done: 1,
          on: 1,
        });
        await putItemAndSync(`restaurants/${restaurantId}`, finalized);
        const curSes = getSession();
        if (!curSes || !curSes.rid) {
          setSession({ email: currentRest.ow || currentRest.n || restaurantId, rid: restaurantId });
        }
        onRefresh();
        setStep(4);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'تعذر إنهاء الإعداد وحفظه في قاعدة البيانات.'
        );
      } finally {
        setIsSavingStep(false);
      }
    }
  };

  const handleBack = () => {
    setError('');
    if (step === 5) {
      setStep(4);
    } else if (step > 0) {
      setStep((s) => s - 1);
    }
  };

  // Category CRUD
  const handleAddCategory = async (nameToAdd?: string) => {
    const n = (nameToAdd || newCatName).trim();
    if (!n) return;

    if (resolvedPlan.maxCats !== -1 && allCategories.length >= resolvedPlan.maxCats) {
      const localizedPlan = getLocalizedPlanName(resolvedPlan.plan, 'ar');
      setError(`وصلت إلى الحد الأقصى للأقسام في ${localizedPlan} (${resolvedPlan.maxCats} أقسام).`);
      return;
    }

    if (allCategories.some((c) => c.n.toLowerCase() === n.toLowerCase())) {
      setError('هذا القسم موجود مسبقاً.');
      return;
    }

    const catId = uid();
    try {
      await putItemAndSync<Category>(`cats/${catId}`, {
        id: catId,
        rid: restaurantId,
        n,
        o: allCategories.length,
      });
      setNewCatName('');
      setError('');
      if (!itemCat) setItemCat(catId);
      onRefresh();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'تعذر حفظ القسم في قاعدة البيانات.'
      );
    }
  };

  const handleSaveCategoryRename = async (cat: Category) => {
    const clean = editingCatValue.trim();
    if (!clean) return;
    try {
      await putItemAndSync<Category>(`cats/${cat.id}`, { ...cat, n: clean });
      setEditingCatId(null);
      setEditingCatValue('');
      setError('');
      onRefresh();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'تعذر تعديل القسم في قاعدة البيانات.'
      );
    }
  };

  const handleDeleteCategory = (catId: string) => {
    const targetCat = allCategories.find((c) => c.id === catId);
    triggerAjaxConfirm(
      'تأكيد حذف القسم',
      `هل أنت متأكد من حذف القسم "${targetCat?.n || ''}" وكافة العناصر المرتبطة به؟`,
      'danger',
      'حذف',
      async () => {
        const pathsToDelete = [
          `cats/${catId}`,
          ...allItems.filter((it) => it.cat === catId).map((it) => `items/${it.id}`),
        ];
        await deleteManyAndSync(pathsToDelete);
        if (itemCat === catId) {
          const remaining = allCategories.filter((c) => c.id !== catId);
          setItemCat(remaining[0]?.id || '');
        }
        onRefresh();
      },
      'تم حذف القسم'
    );
  };

  // Item CRUD
  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const targetCat = itemCat || allCategories[0]?.id;
    if (!targetCat) {
      setError('يرجى إضافة أو اختيار قسم أولاً.');
      return;
    }

    const trimmedName = itemName.trim();
    if (!trimmedName) {
      setError(isStore ? 'يرجى كتابة اسم المنتج.' : 'يرجى كتابة اسم العنصر.');
      return;
    }

    const numericPrice = Number(itemPrice);
    if (itemPrice === '' || isNaN(numericPrice) || numericPrice < 0) {
      setError('يرجى إدخال السعر بشكل صحيح.');
      return;
    }

    if (!editingItemId && resolvedPlan.maxItems !== -1 && allItems.length >= resolvedPlan.maxItems) {
      const localizedPlan = getLocalizedPlanName(resolvedPlan.plan, 'ar');
      setError(`وصلت إلى الحد الأقصى للعناصر في ${localizedPlan} (${resolvedPlan.maxItems} عنصر).`);
      return;
    }

    const existingItem = editingItemId ? allItems.find((x) => x.id === editingItemId) : undefined;
    const itemId = editingItemId || uid();
    try {
      await putItemAndSync<MenuItem>(`items/${itemId}`, {
        ...(existingItem || {}),
        id: itemId,
        rid: restaurantId,
        cat: targetCat,
        n: trimmedName,
        pr: numericPrice,
        d: itemDesc.trim(),
        img: itemImage.trim() || undefined,
        available: existingItem?.available ?? true,
        o: existingItem?.o ?? allItems.length,
      });

      setItemName('');
      setItemPrice('');
      setItemDesc('');
      setItemImage('');
      setEditingItemId(null);
      setSavedBanner(`✓ تم حفظ "${trimmedName}"`);
      setTimeout(() => setSavedBanner(''), 2200);
      onRefresh();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'تعذر حفظ العنصر في قاعدة البيانات.'
      );
    }
  };

  const handleStartEditItem = (it: MenuItem) => {
    setEditingItemId(it.id);
    setItemCat(it.cat);
    setItemName(it.n);
    setItemPrice(it.pr);
    setItemDesc(it.d || '');
    setItemImage(it.img || '');
    setError('');
    itemFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !(await isValidUploadImageFile(file))) return;
    try {
      const uploadedUrl = await uploadCompressedImageToUrl(file, 'item');
      setItemImage(uploadedUrl);
    } catch {
      // ignore invalid file silently
    }
  };

  // Save Customization (Step 5)
  const handleSaveCustomization = async (redirectTarget?: string) => {
    setIsSavingStep(true);
    setError('');
    try {
      const currentRest = getItem<Restaurant>(`restaurants/${restaurantId}`) || initialRest!;
      const defaults = getDefaultBusinessMedia(projectType);
      const finalLogo = logoImg.trim() || currentRest.logo || defaults.logo;
      const finalCover =
        projectType === 'store'
          ? [coverImg.trim() || currentRest.coverImages?.[0] || defaults.banner]
          : [];
      const nextRest = ensureRestaurantDefaults({
        ...currentRest,
        n: projectName.trim() || currentRest.n,
        ph: projectPhone.trim(),
        projectType,
        logo: finalLogo,
        coverImages: finalCover,
        tagline: sanitizeProjectTagline(tagline, projectType),
        aboutText: aboutText.trim(),
        themeMode: isStore ? 'light' : menuThemeMode,
        themePreset: isStore ? 'estore' : menuThemeMode === 'dark' ? 'dark-obsidian' : 'clean-light',
        themeShape: isStore ? 'estore' : 'modern',
        color: isStore ? '#f15a29' : menuColor,
        lay: isStore ? 'grid4' : menuLayout,
        done: 1,
        on: 1,
      });
      const saveRes = await saveOnboardProfileToServer({
        rid: restaurantId,
        n: nextRest.n,
        ph: nextRest.ph,
        projectType,
        logo: finalLogo,
        coverImages: finalCover,
        tagline: sanitizeProjectTagline(tagline, projectType),
        aboutText: aboutText.trim(),
        themeMode: isStore ? 'light' : menuThemeMode,
        themePreset: isStore ? 'estore' : menuThemeMode === 'dark' ? 'dark-obsidian' : 'clean-light',
        themeShape: isStore ? 'estore' : 'modern',
        color: isStore ? '#f15a29' : menuColor,
        lay: isStore ? 'grid4' : menuLayout,
        done: 1,
        on: 1,
      });
      if (!saveRes.ok) {
        setError(saveRes.error || 'تعذر حفظ التعديلات في قاعدة البيانات.');
        return;
      }
      await putItemAndSync(`restaurants/${restaurantId}`, saveRes.restaurant || nextRest);
      onRefresh();
      setSavedBanner('✓ تم حفظ جميع التعديلات بنجاح');
      setTimeout(() => setSavedBanner(''), 2500);
      if (redirectTarget) {
        onNavigate(redirectTarget);
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'تعذر حفظ التعديلات في قاعدة البيانات.'
      );
    } finally {
      setIsSavingStep(false);
    }
  };

  const latestRest = getItem<Restaurant>(`restaurants/${restaurantId}`) || initialRest;
  const previewPath = getPublicMenuUrlPath(latestRest, resolvedPlan);

  return (
    <div
      dir="rtl"
      data-home-theme={homeTheme}
      className={`mp-onboard-shell home-root theme-${homeTheme}`}
      style={{
        minHeight: '100vh',
        color: 'var(--ink)',
        padding: '24px 16px 56px',
        maxWidth: '640px',
        margin: '0 auto',
        position: 'relative',
      }}
    >
      {/* Top Header */}
      <div style={{ textAlign: 'center', marginBottom: '18px' }}>
        <div
          onClick={() => navigateToMainSite('/', onNavigate, _site)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            cursor: 'pointer',
            marginBottom: '8px',
          }}
          aria-label="Menu Plus"
        >
          <AppLogo size={42} />
        </div>
        <h1 style={{ fontSize: '21px', fontWeight: 900, margin: '0 0 4px', color: 'var(--ink)' }}>
          {projectName.trim() || 'تجهيز مشروعك'}
        </h1>
        <p className="muted" style={{ fontSize: '13px', margin: 0 }}>
          {isStore ? 'أكمل الخطوات السريعة لتجهيز متجرك الإلكتروني' : 'أكمل الخطوات السريعة لتجهيز المنيو الإلكتروني'}
        </p>
      </div>

      {/* Single Unified Box: Aurora Progress Bar + Active Step Content + Navigation */}
      <motion.div
        className="card mp-unified-card"
        initial={prefersReducedMotion ? false : { opacity: 0, y: 20, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
      >
        {step < 5 && (
          <UnifiedSetupProgressBar stage={onboardStageMap[step] || 'onboard-info'} integrated isStore={isStore} />
        )}

        <motion.div
          key={step}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1] }}
          style={{ padding: '20px 22px 24px' }}
        >
          {error && (
            <div className="mp-inline-status is-err" role="alert" style={{ marginBottom: '14px' }}>
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          {/* ================================================================ */}
          {/* STEP 0: المشروع — الاسم، النوع، رقم الواتساب، الشعار               */}
          {/* ================================================================ */}
          {step === 0 && (
            <div className="mp-ob">
              <div className="mp-ob-head">
                <h2>{isStore ? 'متجرك' : 'مشروعك'}</h2>
                <p>معلومات بسيطة، وتقدر تغيّرها بعدين من لوحة التحكم.</p>
              </div>

              <label className="mp-ob-field">
                <span className="mp-ob-label">
                  اسم المشروع <em>*</em>
                </span>
                <input
                  className="mp-ob-input"
                  type="text"
                  maxLength={120}
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="مثال: مطعم الباشا"
                  required
                  autoFocus
                />
              </label>

              <div className="mp-ob-field">
                <span className="mp-ob-label">نوع المشروع</span>
                <div className="mp-ob-choice-row">
                  <button
                    type="button"
                    className={`mp-ob-choice${projectType === 'restaurant' ? ' is-on' : ''}`}
                    onClick={() => setProjectType('restaurant')}
                    aria-pressed={projectType === 'restaurant'}
                  >
                    <UtensilsCrossed size={20} />
                    <span>مطعم أو كافيه</span>
                  </button>
                  <button
                    type="button"
                    className={`mp-ob-choice${projectType === 'store' ? ' is-on' : ''}`}
                    onClick={() => {
                      setProjectType('store');
                      if (tagline.trim() === DEFAULT_RESTAURANT_TAGLINE) setTagline('');
                    }}
                    aria-pressed={projectType === 'store'}
                  >
                    <ShoppingBag size={20} />
                    <span>متجر أو محل</span>
                  </button>
                </div>
              </div>

              <label className="mp-ob-field">
                <span className="mp-ob-label">
                  رقم هاتف المشروع (واتساب) <small>اختياري</small>
                </span>
                <input
                  className="mp-ob-input"
                  type="tel"
                  dir="ltr"
                  inputMode="tel"
                  maxLength={20}
                  value={projectPhone}
                  onChange={(e) => setProjectPhone(e.target.value.replace(/[^\d+\s]/g, ''))}
                  placeholder="07XXXXXXXXX"
                  autoComplete="tel"
                />
                <span className="mp-ob-hint">على هذا الرقم توصلك رسائل الطلبات بالواتساب.</span>
              </label>

              <div className="mp-ob-field">
                <span className="mp-ob-label">
                  {isStore ? 'شعار المتجر' : 'شعار المطعم'} <small>اختياري</small>
                </span>
                <div className="mp-ob-media-row">
                  <div className="mp-ob-media">
                    {logoImg ? (
                      <img src={logoImg} alt="الشعار" decoding="async" />
                    ) : (
                      <ImageIcon size={22} />
                    )}
                  </div>
                  <label className="mp-ob-btn is-soft">
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={handleLogoUpload} />
                    <span>{logoImg ? 'تغيير الشعار' : 'رفع شعار'}</span>
                  </label>
                  {logoImg && (
                    <button type="button" className="mp-ob-btn is-ghost" onClick={() => setLogoImg('')}>
                      إزالة
                    </button>
                  )}
                </div>
                {isStore && (
                  <div className="mp-ob-media-row" style={{ marginTop: '10px' }}>
                    <div className="mp-ob-media is-wide">
                      {coverImg ? <img src={coverImg} alt="الغلاف" decoding="async" /> : <ImageIcon size={22} />}
                    </div>
                    <label className="mp-ob-btn is-soft">
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={handleCoverUpload} />
                      <span>{coverImg ? 'تغيير الغلاف' : 'رفع صورة غلاف'}</span>
                    </label>
                    {coverImg && (
                      <button type="button" className="mp-ob-btn is-ghost" onClick={() => setCoverImg('')}>
                        إزالة
                      </button>
                    )}
                  </div>
                )}
              </div>

              {resolvedPlan.perms.customSlug && (
                <div className="mp-ob-field">
                  <span className="mp-ob-label">
                    <Globe size={15} /> {subdomainEnabled ? 'الرابط الفرعي' : 'رابط المنيو'} <small>اختياري</small>
                  </span>
                  <div className="mp-ob-slug" dir="ltr">
                    {!subdomainEnabled && <span>{baseDomain}/</span>}
                    <input
                      className="mp-ob-input"
                      type="text"
                      value={customSubdomain}
                      onChange={(e) => setCustomSubdomain(sanitizeSlug(e.target.value))}
                      placeholder="mystore"
                    />
                    {subdomainEnabled && <span>.{baseDomain}</span>}
                  </div>
                  {subdomainStatus !== 'idle' && (
                    <span className={`mp-ob-hint${subdomainStatus === 'available' ? ' is-ok' : subdomainStatus === 'checking' ? '' : ' is-bad'}`}>
                      {subdomainStatus === 'checking' && 'جاري فحص الرابط...'}
                      {subdomainStatus === 'available' && '✓ الرابط متاح'}
                      {subdomainStatus === 'taken' && '✕ الرابط محجوز'}
                      {subdomainStatus === 'invalid' && '✕ 3 أحرف إنجليزية على الأقل'}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* STEP 1: الأوقات                                                    */}
          {/* ================================================================ */}
          {step === 1 && (
            <div className="mp-ob">
              <div className="mp-ob-head">
                <h2>أوقات العمل</h2>
                <p>حتى يعرف الزبون إذا مشروعك مفتوح أو مغلق.</p>
              </div>

              <div className="mp-ob-choice-col">
                <button
                  type="button"
                  className={`mp-ob-choice is-wide${hoursMode === '24' ? ' is-on' : ''}`}
                  onClick={() => setHoursMode('24')}
                  aria-pressed={hoursMode === '24'}
                >
                  <Clock size={20} />
                  <span>
                    <b>مفتوح 24 ساعة</b>
                    <small>يستقبل الطلبات طول اليوم</small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`mp-ob-choice is-wide${hoursMode === 'c' ? ' is-on' : ''}`}
                  onClick={() => setHoursMode('c')}
                  aria-pressed={hoursMode === 'c'}
                >
                  <Clock size={20} />
                  <span>
                    <b>أوقات محددة</b>
                    <small>يفتح ويغلق بنفس الوقت كل يوم</small>
                  </span>
                </button>
              </div>

              {hoursMode === 'c' && (
                <div className="mp-ob-two">
                  <div className="mp-ob-field">
                    <span className="mp-ob-label">يفتح الساعة</span>
                    <TimePickerField value={hoursFrom} title="يفتح الساعة" onChange={(val) => setHoursFrom(val)} />
                  </div>
                  <div className="mp-ob-field">
                    <span className="mp-ob-label">يغلق الساعة</span>
                    <TimePickerField value={hoursTo} title="يغلق الساعة" onChange={(val) => setHoursTo(val)} />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* STEP 2: الأقسام                                                    */}
          {/* ================================================================ */}
          {step === 2 && (
            <div className="mp-ob">
              <div className="mp-ob-head">
                <h2>الأقسام</h2>
                <p>
                  {isStore
                    ? 'مثل: الهواتف، الإكسسوارات. أضف قسم واحد على الأقل.'
                    : 'مثل: البرجر، المشروبات. أضف قسم واحد على الأقل.'}
                </p>
              </div>

              {savedBanner && <div className="mp-ob-saved">{savedBanner}</div>}

              {isStore && (
                <button
                  type="button"
                  className="mp-ob-btn is-soft is-block"
                  onClick={() => {
                    const added = seedStoreCatalogForAccount(restaurantId, latestRest.currency || 'د.ع', 'append_missing');
                    onRefresh();
                    setSavedBanner(added.catsAdded + added.itemsAdded > 0 ? '✓ أضفنا أقسام ومنتجات جاهزة' : '✓ الأقسام الجاهزة مضافة من قبل');
                    setTimeout(() => setSavedBanner(''), 2500);
                  }}
                >
                  <Sparkles size={15} />
                  <span>أضف أقسام ومنتجات جاهزة</span>
                </button>
              )}

              <div className="mp-ob-add-box">
                <span className="mp-ob-label">اسم القسم الجديد</span>
                <div className="mp-ob-add-row">
                  <input
                    className="mp-ob-input"
                    type="text"
                    maxLength={60}
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddCategory();
                      }
                    }}
                    placeholder={isStore ? 'مثال: الهواتف الذكية' : 'مثال: البرجر'}
                  />
                  <button
                    type="button"
                    className="mp-ob-btn is-primary"
                    onClick={() => void handleAddCategory()}
                  >
                    <Plus size={17} />
                    <span>إضافة قسم</span>
                  </button>
                </div>
                <div className="mp-ob-chips">
                  <span className="mp-ob-hint">أو اختر بضغطة:</span>
                  {(isStore ? storeCatSuggestions : restCatSuggestions)
                    .filter((sug) => !allCategories.some((c) => c.n.toLowerCase() === sug.toLowerCase()))
                    .map((sug) => (
                      <button key={sug} type="button" className="mp-ob-chip" onClick={() => void handleAddCategory(sug)}>
                        + {sug}
                      </button>
                    ))}
                </div>
              </div>

              <div className="mp-ob-list-head">
                <span>أقسامك</span>
                <span className="mp-ob-count" dir="ltr">
                  {allCategories.length}
                  {resolvedPlan.maxCats !== -1 ? ` / ${resolvedPlan.maxCats}` : ''}
                </span>
              </div>
              {allCategories.length === 0 ? (
                <div className="mp-ob-empty">ما أضفت أقسام بعد.</div>
              ) : (
                <ul className="mp-ob-list">
                  {allCategories.map((c, i) => (
                    <li key={c.id} className="mp-ob-row">
                      {editingCatId === c.id ? (
                        <div className="mp-ob-add-row" style={{ flex: 1 }}>
                          <input
                            className="mp-ob-input"
                            type="text"
                            value={editingCatValue}
                            onChange={(e) => setEditingCatValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveCategoryRename(c);
                              }
                            }}
                            autoFocus
                          />
                          <button type="button" className="mp-ob-btn is-primary" onClick={() => void handleSaveCategoryRename(c)}>
                            حفظ
                          </button>
                          <button type="button" className="mp-ob-btn is-ghost" onClick={() => setEditingCatId(null)}>
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="mp-ob-row-num">{i + 1}</span>
                          <b className="mp-ob-row-name">{c.n}</b>
                          <div className="mp-ob-row-actions">
                            <button
                              type="button"
                              className="mp-ob-btn is-ghost is-sm"
                              onClick={() => {
                                setEditingCatId(c.id);
                                setEditingCatValue(c.n);
                              }}
                            >
                              <Pencil size={13} />
                              <span>تعديل</span>
                            </button>
                            <button type="button" className="mp-ob-btn is-danger is-sm" onClick={() => handleDeleteCategory(c.id)}>
                              <Trash2 size={13} />
                              <span>حذف</span>
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* STEP 3: العناصر                                                    */}
          {/* ================================================================ */}
          {step === 3 && (
            <div className="mp-ob">
              <div className="mp-ob-head">
                <h2>{isStore ? 'المنتجات' : 'الأصناف'}</h2>
                <p>
                  {isStore
                    ? 'اختر القسم، اكتب اسم المنتج وسعره، واضغط «إضافة».'
                    : 'اختر القسم، اكتب اسم الصنف وسعره، واضغط «إضافة».'}
                </p>
              </div>

              {isStore && (
                <button
                  type="button"
                  className="mp-ob-btn is-soft is-block"
                  onClick={() => {
                    const added = seedStoreCatalogForAccount(restaurantId, latestRest.currency || 'د.ع', 'append_missing');
                    onRefresh();
                    setSavedBanner(added.catsAdded + added.itemsAdded > 0 ? '✓ أضفنا منتجات جاهزة' : '✓ المنتجات الجاهزة مضافة من قبل');
                    setTimeout(() => setSavedBanner(''), 2500);
                  }}
                >
                  <Sparkles size={15} />
                  <span>أضف منتجات جاهزة بالصور والأسعار</span>
                </button>
              )}

              <form ref={itemFormRef} onSubmit={handleSaveItem} className="mp-ob-add-box">
                <span className="mp-ob-box-title">
                  {editingItemId ? (isStore ? 'تعديل المنتج' : 'تعديل الصنف') : isStore ? 'منتج جديد' : 'صنف جديد'}
                </span>

                <div className="mp-ob-field">
                  <span className="mp-ob-label">القسم</span>
                  <div className="mp-ob-chips">
                    {allCategories.map((c) => {
                      const active = (itemCat || allCategories[0]?.id) === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className={`mp-ob-chip${active ? ' is-on' : ''}`}
                          onClick={() => setItemCat(c.id)}
                          aria-pressed={active}
                        >
                          {c.n}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mp-ob-two">
                  <label className="mp-ob-field">
                    <span className="mp-ob-label">
                      الاسم <em>*</em>
                    </span>
                    <input
                      className="mp-ob-input"
                      type="text"
                      maxLength={120}
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder={isStore ? 'مثال: iPhone 16' : 'مثال: برجر كلاسيك'}
                      required
                    />
                  </label>
                  <label className="mp-ob-field">
                    <span className="mp-ob-label">
                      السعر ({latestRest.currency || 'د.ع'}) <em>*</em>
                    </span>
                    <input
                      className="mp-ob-input"
                      type="number"
                      min="0"
                      step="250"
                      dir="ltr"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value ? Number(e.target.value) : '')}
                      placeholder="7000"
                      required
                    />
                  </label>
                </div>

                <div className="mp-ob-media-row">
                  <div className="mp-ob-media is-sm">
                    {itemImage ? <img src={itemImage} alt="صورة الصنف" decoding="async" /> : <ImageIcon size={18} />}
                  </div>
                  <label className="mp-ob-btn is-soft is-sm">
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={handleImageUpload} />
                    <span>{itemImage ? 'تغيير الصورة' : 'صورة (اختياري)'}</span>
                  </label>
                  {!showItemDesc && !itemDesc && (
                    <button type="button" className="mp-ob-btn is-ghost is-sm" onClick={() => setShowItemDesc(true)}>
                      + وصف (اختياري)
                    </button>
                  )}
                </div>

                {(showItemDesc || itemDesc) && (
                  <label className="mp-ob-field">
                    <span className="mp-ob-label">الوصف</span>
                    <input
                      className="mp-ob-input"
                      type="text"
                      maxLength={300}
                      value={itemDesc}
                      onChange={(e) => setItemDesc(e.target.value)}
                      placeholder={isStore ? 'مواصفات المنتج' : 'المكونات أو الإضافات'}
                    />
                  </label>
                )}

                {itemName.trim() && (
                  <ImageSuggestionPicker
                    productName={itemName}
                    categoryName={allCategories.find((c) => c.id === (itemCat || allCategories[0]?.id))?.n}
                    currentImage={itemImage}
                    onSelect={(imgUrl) => setItemImage(imgUrl)}
                  />
                )}

                {savedBanner && <div className="mp-ob-saved">{savedBanner}</div>}

                <div className="mp-ob-add-row">
                  <button type="submit" className="mp-ob-btn is-primary is-grow">
                    {editingItemId ? <CheckCircle2 size={17} /> : <Plus size={17} />}
                    <span>{editingItemId ? 'حفظ التعديل' : isStore ? 'إضافة المنتج' : 'إضافة الصنف'}</span>
                  </button>
                  {editingItemId && (
                    <button
                      type="button"
                      className="mp-ob-btn is-ghost"
                      onClick={() => {
                        setEditingItemId(null);
                        setItemName('');
                        setItemPrice('');
                        setItemDesc('');
                        setItemImage('');
                      }}
                    >
                      إلغاء
                    </button>
                  )}
                </div>
              </form>

              <div className="mp-ob-list-head">
                <span>{isStore ? 'منتجاتك' : 'أصنافك'}</span>
                <span className="mp-ob-count" dir="ltr">
                  {allItems.length}
                  {resolvedPlan.maxItems !== -1 ? ` / ${resolvedPlan.maxItems}` : ''}
                </span>
              </div>
              {allItems.length === 0 ? (
                <div className="mp-ob-empty">
                  {isStore ? 'أضف منتج واحد على الأقل حتى تكمل.' : 'أضف صنف واحد على الأقل حتى تكمل.'}
                </div>
              ) : (
                allCategories
                  .filter((c) => allItems.some((it) => it.cat === c.id))
                  .map((c) => (
                    <div key={c.id} className="mp-ob-group">
                      <span className="mp-ob-group-title">{c.n}</span>
                      <ul className="mp-ob-list">
                        {allItems
                          .filter((it) => it.cat === c.id)
                          .map((it) => (
                            <li key={it.id} className="mp-ob-row">
                              <img
                                className="mp-ob-row-img"
                                src={it.img || getNoImagePlaceholderUrl(isLightOnboard)}
                                alt={it.n}
                                loading="lazy"
                                decoding="async"
                                onError={(e) => applyNoImagePlaceholderOnError(e, isLightOnboard)}
                                style={it.img ? undefined : { objectFit: 'contain', background: getNoImageBgColor(isLightOnboard) }}
                              />
                              <span className="mp-ob-row-text">
                                <b className="mp-ob-row-name">{it.n}</b>
                                <span className="mp-ob-row-price">
                                  {formatNumber(it.pr)} {latestRest.currency || 'د.ع'}
                                </span>
                              </span>
                              <div className="mp-ob-row-actions">
                                <button type="button" className="mp-ob-btn is-ghost is-sm" onClick={() => handleStartEditItem(it)}>
                                  <Pencil size={13} />
                                  <span>تعديل</span>
                                </button>
                                <button
                                  type="button"
                                  className="mp-ob-btn is-danger is-sm"
                                  onClick={() => {
                                    triggerAjaxConfirm(
                                      'حذف الصنف',
                                      `متأكد تريد تحذف "${it.n}"؟`,
                                      'danger',
                                      'حذف',
                                      async () => {
                                        await deleteItemAndSync(`items/${it.id}`);
                                        onRefresh();
                                      },
                                      'تم الحذف'
                                    );
                                  }}
                                >
                                  <Trash2 size={13} />
                                  <span>حذف</span>
                                </button>
                              </div>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ))
              )}
            </div>
          )}

      {/* ================================================================ */}
      {/* STEP 4: مبروك! المنيو جاهز مع 3 أزرار رئيسية                      */}
      {/* ================================================================ */}
      {step === 4 && (
        <div style={{ padding: '12px 4px', textAlign: 'center' }}>
          <div
            style={{
              width: '72px',
              height: '72px',
              borderRadius: '50%',
              background: 'var(--soft)',
              color: 'var(--brand)',
              border: '1px solid var(--mp-glass-border)',
              margin: '0 auto 16px',
              display: 'grid',
              placeItems: 'center',
              fontSize: '34px',
            }}
          >
            🎉
          </div>

          <h2 style={{ fontSize: '23px', fontWeight: 900, marginBottom: '10px', color: 'var(--ink)' }}>
            {isStore ? 'مبروك! متجرك الإلكتروني جاهز الآن' : 'مبروك! المنيو الخاص بمشروعك جاهز الآن'}
          </h2>

          <p
            style={{
              fontSize: '14.5px',
              color: 'var(--muted)',
              lineHeight: 1.75,
              maxWidth: '520px',
              margin: '0 auto 24px',
            }}
          >
            {isStore
              ? `تم تجهيز متجر ${projectName.trim() || latestRest.n} (${allCategories.length} أقسام • ${allItems.length} منتجات). يمكنك الآن إكمال التعديلات وإضافة المزيد أو معاينة المتجر مباشرة.`
              : `تم تجهيز منيو ${projectName.trim() || latestRest.n} (${allCategories.length} أقسام • ${allItems.length} عناصر). يمكنك الآن إكمال التعديلات وإضافة المزيد أو معاينة المنيو مباشرة.`}
          </p>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              maxWidth: '420px',
              margin: '0 auto',
            }}
          >
            {/* زر 1: أكمل التعديل */}
            <button
              type="button"
              onClick={() => {
                setError('');
                setCustomizeTab('style');
                setStep(5);
              }}
              className="btn p b"
              style={{
                padding: '14px 18px',
                fontSize: '15.5px',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <SlidersHorizontal size={18} />
              <span>{isStore ? 'أكمل التعديل على المتجر' : 'أكمل التعديل على المنيو'}</span>
            </button>

            {/* زر 2: معاينة */}
            <a
              href={previewPath}
              onClick={(e) => {
                e.preventDefault();
                onNavigate(previewPath);
              }}
              className="btn b"
              style={{
                padding: '14px 18px',
                fontSize: '15px',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                textDecoration: 'none',
              }}
            >
              <Eye size={18} />
              <span>{isStore ? 'معاينة شكل المتجر' : 'معاينة شكل المنيو'}</span>
            </a>

            {/* زر 3: لوحة التحكم */}
            <button
              type="button"
              onClick={async () => {
                setError('');
                const currentRest = getItem<Restaurant>(`restaurants/${restaurantId}`) || initialRest!;
                try {
                  const saveRes = await saveOnboardProfileToServer({
                    rid: restaurantId,
                    done: 1,
                    on: 1,
                  });
                  if (!saveRes.ok) {
                    setError(saveRes.error || 'تعذر حفظ حالة المشروع في قاعدة البيانات.');
                    return;
                  }
                  await putItemAndSync(`restaurants/${restaurantId}`, saveRes.restaurant || {
                    ...currentRest,
                    done: 1,
                    on: 1,
                  });
                  const curSes = getSession();
                  if (!curSes || !curSes.rid) {
                    setSession({ email: currentRest.ow || currentRest.n || restaurantId, rid: restaurantId });
                  }
                  const targetSlug = getSlugForRestaurantId(restaurantId) || currentRest.slug;
                  onNavigate(getDashboardTabPath('home', undefined, targetSlug));
                } catch (err) {
                  setError(
                    err instanceof Error && err.message
                      ? err.message
                      : 'تعذر حفظ التغييرات في قاعدة البيانات.'
                  );
                }
              }}
              className="btn b"
              style={{
                padding: '14px 18px',
                fontSize: '15px',
                fontWeight: 800,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <LayoutDashboard size={18} />
              <span>لوحة التحكم</span>
            </button>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* STEP 5: أكمل التعديل على المنيو (وصف، فاتح/غامق، ألوان، أقسام، عناصر) */}
      {/* ================================================================ */}
      {step === 5 && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '18px' }}>
            <div>
              <h2 style={{ fontSize: '20px', fontWeight: 900, margin: '0 0 4px' }}>
                {isStore ? 'إكمال التعديل على المتجر' : 'إكمال التعديل على المنيو'}
              </h2>
              <p className="muted" style={{ fontSize: '13px', margin: 0 }}>
                {isStore
                  ? 'أضف وصف متجرك ونبذته، أو أضف أقساماً ومنتجات جديدة'
                  : 'أضف وصف المشروع، اختر المظهر الفاتح أو الغامق، أو أضف أقساماً وعناصر جديدة'}
              </p>
            </div>
            <button
              type="button"
              className="btn s"
              onClick={() => setStep(4)}
              style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '6px' }}
            >
              <span>السابق</span>
              <ArrowRight size={15} />
            </button>
          </div>

          {savedBanner && (
            <div
              style={{
                marginBottom: '14px',
                padding: '10px 14px',
                borderRadius: '14px',
                background: 'var(--soft)',
                border: '1px solid var(--mp-glass-border)',
                color: 'var(--brand-ink, var(--brand))',
                fontSize: '13px',
                fontWeight: 800,
                textAlign: 'center',
              }}
            >
              {savedBanner}
            </div>
          )}

          {/* Sub-tabs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', marginBottom: '20px' }}>
            <button
              type="button"
              className={`btn s${customizeTab === 'style' ? ' p' : ''}`}
              onClick={() => setCustomizeTab('style')}
              style={{ justifyContent: 'center', fontWeight: 800 }}
            >
              الوصف والمظهر
            </button>
            <button
              type="button"
              className={`btn s${customizeTab === 'cats' ? ' p' : ''}`}
              onClick={() => setCustomizeTab('cats')}
              style={{ justifyContent: 'center', fontWeight: 800 }}
            >
              الأقسام ({allCategories.length})
            </button>
            <button
              type="button"
              className={`btn s${customizeTab === 'items' ? ' p' : ''}`}
              onClick={() => setCustomizeTab('items')}
              style={{ justifyContent: 'center', fontWeight: 800 }}
            >
              {isStore ? 'المنتجات' : 'العناصر'} ({allItems.length})
            </button>
          </div>

          {customizeTab === 'style' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
              {/* نبذة سريعة + وصف المشروع */}
              <div>
                <label style={{ display: 'block', fontSize: '13.5px', fontWeight: 800, marginBottom: '6px' }}>
                  عنوان مختصر أسفل الاسم (نبذة سريعة)
                </label>
                <input
                  type="text"
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder={
                    isStore
                      ? 'مثال: أحدث المنتجات والعروض المختارة بجودة عالية'
                      : 'مثال: أشهى الأطباق الطازجة يومياً'
                  }
                  style={{
                    width: '100%',
                    padding: '11px 13px',
                    borderRadius: '14px',
                    border: '1px solid var(--mp-glass-border)',
                    background: 'var(--mp-glass-control)',
                    fontSize: '14px',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13.5px', fontWeight: 800, marginBottom: '6px' }}>
                  وصف المشروع الكامل
                </label>
                <textarea
                  rows={3}
                  value={aboutText}
                  onChange={(e) => setAboutText(e.target.value)}
                  placeholder={
                    isStore
                      ? 'اكتب وصفاً موجزاً عن متجرك وأبرز المنتجات والخدمات والعنوان...'
                      : 'اكتب وصفاً موجزاً عن مطعمك ومشروعك وأطباقك والخدمات...'
                  }
                  style={{
                    width: '100%',
                    padding: '11px 13px',
                    borderRadius: '14px',
                    border: '1px solid var(--mp-glass-border)',
                    background: 'var(--mp-glass-control)',
                    fontSize: '14px',
                    resize: 'vertical',
                  }}
                />
              </div>

              {isStore ? (
                <div
                  style={{
                    padding: '14px',
                    borderRadius: '16px',
                    background: 'color-mix(in srgb, #f15a29 12%, transparent)',
                    border: '1px solid color-mix(in srgb, #f15a29 34%, var(--mp-glass-border))',
                    fontSize: '13px',
                    fontWeight: 700,
                    color: 'var(--ink)',
                    lineHeight: 1.65,
                  }}
                >
                  تم تفعيل مظهر المتجر الإلكتروني الموحّد تلقائياً لمتجرك ✓ يمكنك حفظ الوصف أدناه أو تعديل الأقسام والمنتجات بحرية.
                </div>
              ) : (
                <>
                  {/* فاتح أو غامق */}
                  <div>
                    <label style={{ display: 'block', fontSize: '13.5px', fontWeight: 800, marginBottom: '8px' }}>
                      مظهر المنيو للزبائن (فاتح أو غامق)
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                      <button
                        type="button"
                        className={`mp-onboard-step-card${menuThemeMode === 'light' ? ' is-selected' : ''}`}
                        onClick={() => setMenuThemeMode('light')}
                        style={{
                          padding: '14px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '8px',
                          fontWeight: 800,
                          fontSize: '14px',
                          color: 'var(--ink)',
                        }}
                      >
                        <Sun size={18} />
                        <span>مظهر فاتح (Light)</span>
                      </button>

                      <button
                        type="button"
                        className={`mp-onboard-step-card${menuThemeMode === 'dark' ? ' is-selected' : ''}`}
                        onClick={() => setMenuThemeMode('dark')}
                        style={{
                          padding: '14px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '8px',
                          fontWeight: 800,
                          fontSize: '14px',
                          color: 'var(--ink)',
                        }}
                      >
                        <Moon size={18} />
                        <span>مظهر غامق (Dark)</span>
                      </button>
                    </div>
                  </div>

                  {/* طريقة عرض العناصر */}
                  <div>
                    <label style={{ display: 'block', fontSize: '13.5px', fontWeight: 800, marginBottom: '8px' }}>
                      شكل عرض العناصر
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                      {[
                        { id: 'list' as const, label: 'قائمة مرتبة' },
                        { id: 'grid' as const, label: 'شبكة مزدوجة' },
                        { id: 'cards' as const, label: 'بطاقات كبيرة' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`btn s${menuLayout === opt.id ? ' p' : ''}`}
                          onClick={() => setMenuLayout(opt.id)}
                          style={{ justifyContent: 'center', fontWeight: 700 }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              <button
                type="button"
                disabled={isSavingStep}
                className="btn p b"
                onClick={() => void handleSaveCustomization()}
                style={{ padding: '12px', fontWeight: 800, fontSize: '14.5px' }}
              >
                {isSavingStep ? 'جاري الحفظ...' : 'حفظ إعدادات المظهر والوصف'}
              </button>
            </div>
          )}

          {customizeTab === 'cats' && (
            <div>
              <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCategory();
                    }
                  }}
                  placeholder="أضف قسماً جديداً..."
                  style={{
                    flex: 1,
                    padding: '11px 13px',
                    borderRadius: '14px',
                    border: '1px solid var(--mp-glass-border)',
                    background: 'var(--mp-glass-control)',
                    fontSize: '14px',
                  }}
                />
                <button
                  type="button"
                  className="btn p"
                  onClick={() => handleAddCategory()}
                  style={{ fontWeight: 800, borderRadius: '999px' }}
                >
                  + إضافة
                </button>
              </div>
              <div style={{ borderTop: '1px solid var(--mp-glass-divider)' }}>
                {allCategories.map((c, idx) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 4px',
                      borderBottom: '1px solid var(--mp-glass-divider)',
                    }}
                  >
                    <b style={{ fontSize: '14px' }}>{idx + 1}. {c.n}</b>
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(c.id)}
                      style={{
                        background: 'rgba(239, 68, 68, 0.08)',
                        border: '1px solid rgba(239, 68, 68, 0.25)',
                        color: '#dc2626',
                        padding: '5px 11px',
                        borderRadius: '999px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      حذف
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {customizeTab === 'items' && (
            <div>
              <form onSubmit={handleSaveItem} style={{ marginBottom: '16px' }}>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                  }}
                >
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
                    <AppSelect
                      title={isStore ? 'اختر القسم' : 'اختر القسم'}
                      value={itemCat || allCategories[0]?.id || ''}
                      onChange={(val) => setItemCat(val)}
                      options={allCategories.map((c) => ({
                        value: c.id,
                        label: c.n,
                      }))}
                    />
                    <input
                      type="text"
                      value={itemName}
                      onChange={(e) => setItemName(e.target.value)}
                      placeholder={isStore ? 'اسم المنتج...' : 'اسم العنصر...'}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '14px',
                        border: '1px solid var(--mp-glass-border)',
                        background: 'var(--mp-glass-control)',
                        fontSize: '13.5px',
                      }}
                      required
                    />
                    <input
                      type="number"
                      min="0"
                      step="250"
                      value={itemPrice}
                      onChange={(e) => setItemPrice(e.target.value ? Number(e.target.value) : '')}
                      placeholder="السعر..."
                      dir="ltr"
                      style={{
                        padding: '10px 12px',
                        borderRadius: '14px',
                        border: '1px solid var(--mp-glass-border)',
                        background: 'var(--mp-glass-control)',
                        fontSize: '13.5px',
                      }}
                      required
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                      type="text"
                      value={itemDesc}
                      onChange={(e) => setItemDesc(e.target.value)}
                      placeholder="وصف مختصر..."
                      style={{
                        flex: 1,
                        padding: '10px 12px',
                        borderRadius: '14px',
                        border: '1px solid var(--mp-glass-border)',
                        background: 'var(--mp-glass-control)',
                        fontSize: '13px',
                      }}
                    />
                    <label
                      style={{
                        padding: '10px 13px',
                        borderRadius: '14px',
                        border: '1px solid var(--mp-glass-border)',
                        background: 'var(--mp-glass-control)',
                        cursor: 'pointer',
                        fontSize: '12.5px',
                        fontWeight: 700,
                      }}
                    >
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={handleImageUpload} />
                      {itemImage ? '✓ صورة' : 'صورة'}
                    </label>
                    <button type="submit" className="btn p" style={{ fontWeight: 800 }}>
                      {editingItemId ? 'حفظ' : '+ إضافة'}
                    </button>
                  </div>
                </div>
              </form>

              <div style={{ borderTop: '1px solid var(--mp-glass-divider)' }}>
                {allItems.map((it) => (
                  <div
                    key={it.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 4px',
                      borderBottom: '1px solid var(--mp-glass-divider)',
                    }}
                  >
                    <div>
                      <b style={{ fontSize: '14px', display: 'block' }}>{it.n}</b>
                      <span style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--brand)' }}>
                        {formatNumber(it.pr)} {latestRest.currency || 'د.ع'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => handleStartEditItem(it)}
                        style={{
                          background: 'var(--mp-glass-control)',
                          border: '1px solid var(--mp-glass-border)',
                          padding: '5px 11px',
                          borderRadius: '999px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await deleteItemAndSync(`items/${it.id}`);
                            onRefresh();
                          } catch (err) {
                            setError(
                              err instanceof Error && err.message
                                ? err.message
                                : 'تعذر حذف العنصر من قاعدة البيانات.'
                            );
                          }
                        }}
                        style={{
                          background: 'rgba(239, 68, 68, 0.08)',
                          border: '1px solid rgba(239, 68, 68, 0.25)',
                          color: '#dc2626',
                          padding: '5px 11px',
                          borderRadius: '999px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer actions */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: '10px',
              marginTop: '22px',
              paddingTop: '18px',
              borderTop: '1px solid var(--line)',
            }}
          >
            <button
              type="button"
              disabled={isSavingStep}
              className="btn p"
              onClick={() => void handleSaveCustomization(previewPath)}
              style={{ justifyContent: 'center', fontWeight: 800, padding: '12px' }}
            >
              <Eye size={17} />
              <span>{isStore ? 'حفظ ومعاينة شكل المتجر' : 'حفظ ومعاينة شكل المنيو'}</span>
            </button>
            <button
              type="button"
              disabled={isSavingStep}
              className="btn"
              onClick={() => {
                const targetSlug = getSlugForRestaurantId(restaurantId) || latestRest?.slug;
                void handleSaveCustomization(getDashboardTabPath('home', undefined, targetSlug));
              }}
              style={{ justifyContent: 'center', fontWeight: 800, padding: '12px' }}
            >
              <LayoutDashboard size={17} />
              <span>لوحة التحكم</span>
            </button>
          </div>
        </div>
      )}

      {/* Navigation Buttons (السابق والتالي) inside the unified card for steps 0 to 3 */}
      {step < 4 && (
        <div className="mp-ob-nav">
          {step > 0 && (
            <button type="button" onClick={handleBack} className="mp-ob-btn is-ghost is-nav">
              <ArrowRight size={17} />
              <span>السابق</span>
            </button>
          )}
          <button
            type="button"
            disabled={isSavingStep}
            onClick={() => void handleNext()}
            className="mp-ob-btn is-primary is-nav is-grow"
          >
            <span>
              {isSavingStep
                ? 'جاري الحفظ...'
                : step === 3
                ? isStore
                  ? 'إنهاء وتجهيز المتجر'
                  : 'إنهاء وتجهيز المنيو'
                : 'التالي'}
            </span>
            {!isSavingStep && <ArrowLeft size={17} />}
          </button>
        </div>
      )}
        </motion.div>
      </motion.div>

      <AjaxConfirmModal
        dialog={ajaxDialog}
        onClose={() => setAjaxDialog((prev) => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
};
