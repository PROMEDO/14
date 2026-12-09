/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowRight,
  MessageCircle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { PricingPlan, Restaurant, Session, SiteSettings } from '../types';
import {
  getItem,
  getSlugForRestaurantId,
  googleAuthWithServer,
  googleRegisterWithServer,
  loginWithServer,
  resolveEffectiveThemeMode,
  waLink,
} from '../utils/storage';
import { AppLogo } from '../components/AppLogo';
import { AppSelect } from '../components/AppSelect';
import { GoogleSignInButton } from '../components/GoogleSignInButton';

/** A Google sign-in from the login page with no account yet is carried to the signup form. */
const GOOGLE_PENDING_KEY = 'mp_google_pending';

interface GooglePending {
  credential: string;
  email: string;
  name?: string;
}

function takeGooglePending(): GooglePending | null {
  try {
    const raw = window.sessionStorage.getItem(GOOGLE_PENDING_KEY);
    window.sessionStorage.removeItem(GOOGLE_PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GooglePending>;
    if (!parsed.credential || !parsed.email) return null;
    return { credential: parsed.credential, email: parsed.email, name: parsed.name };
  } catch {
    return null;
  }
}
import { getMainSiteUrl, getSupportWhatsapp, navigateToMainSite } from '../utils/businessDefaults';
import { extractDashboardSlugFromPath, getDashboardTabPath, isDashboardPath } from '../utils/router';

function resolvePostLoginDashboardPath(rid: string): string {
  try {
    const pending = window.sessionStorage.getItem('mp_post_login_path') || '';
    if (pending && isDashboardPath(pending)) {
      window.sessionStorage.removeItem('mp_post_login_path');
      return pending;
    }
    const savedBranch = window.localStorage.getItem(`mp_active_branch_${rid}`) || '';
    if (savedBranch && savedBranch !== rid) {
      const branchRest = getItem<Restaurant>(`restaurants/${savedBranch}`);
      if (branchRest?.parentRid === rid) {
        return getDashboardTabPath('home', savedBranch, getSlugForRestaurantId(savedBranch));
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDashboardTabPath('home', undefined, getSlugForRestaurantId(rid));
}

interface AuthViewProps {
  mode: 'login' | 'signup' | 'forgot';
  site: SiteSettings;
  plans: PricingPlan[];
  selectedPlanIndex: number;
  onNavigate: (hash: string) => void;
  onLoginSuccess: (session: Session) => void;
}

const COUNTRY_CODES = [
  { code: '+964', label: '🇮🇶 +964', name: 'العراق' },
  { code: '+966', label: '🇸🇦 +966', name: 'السعودية' },
  { code: '+971', label: '🇦🇪 +971', name: 'الإمارات' },
  { code: '+965', label: '🇰🇼 +965', name: 'الكويت' },
  { code: '+962', label: '🇯🇴 +962', name: 'الأردن' },
  { code: '+974', label: '🇶🇦 +974', name: 'قطر' },
  { code: '+968', label: '🇴🇲 +968', name: 'عُمان' },
  { code: '+973', label: '🇧🇭 +973', name: 'البحرين' },
  { code: '+20', label: '🇪🇬 +20', name: 'مصر' },
  { code: '+961', label: '🇱🇧 +961', name: 'لبنان' },
  { code: '+963', label: '🇸🇾 +963', name: 'سوريا' },
  { code: '+90', label: '🇹🇷 +90', name: 'تركيا' },
];

function buildFullPhoneNumber(dialCode: string, rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  if (trimmed.startsWith('+')) {
    return `+${trimmed.replace(/\D/g, '')}`;
  }
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
    return `+${digits}`;
  }
  const dialDigits = dialCode.replace(/\D/g, '');
  if (digits.startsWith(dialDigits) && digits.length >= dialDigits.length + 7) {
    return `+${digits}`;
  }
  const localNoZero = digits.replace(/^0+/, '');
  return `+${dialDigits}${localNoZero}`;
}

export const AuthView: React.FC<AuthViewProps> = ({
  mode,
  site: _site,
  plans: _plans,
  onNavigate,
  onLoginSuccess,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const homeTheme = resolveEffectiveThemeMode(_site.homeThemeMode || 'light');
  const [showPassword, setShowPassword] = useState(false);

  const [countryCode, setCountryCode] = useState('+964');
  const [phoneInput, setPhoneInput] = useState(() => (mode === 'login' ? '07' : ''));
  const [password, setPassword] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [projectName, setProjectName] = useState('');
  const [projectType, setProjectType] = useState<'restaurant' | 'store'>('restaurant');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [googlePending, setGooglePending] = useState<GooglePending | null>(null);

  useEffect(() => {
    setError('');
    setPassword('');
    setPhoneInput(mode === 'login' && countryCode === '+964' ? '07' : '');
    setIsSubmitting(false);
  }, [mode, countryCode]);

  // Arriving on /signup after a Google sign-in from the login page: continue with that Google account.
  useEffect(() => {
    if (mode !== 'signup') return;
    const pending = takeGooglePending();
    if (pending) {
      setGooglePending(pending);
      if (pending.name) setOwnerName((prev) => prev || String(pending.name || ''));
    }
  }, [mode]);

  const goAfterPartnerSignIn = (rid: string, restaurant: Restaurant | null | undefined) => {
    if (!restaurant || restaurant.done !== 1) {
      onNavigate('/onboard');
    } else {
      onNavigate(resolvePostLoginDashboardPath(rid || restaurant.id));
    }
  };

  const handleGoogleCredential = async (credential: string) => {
    setError('');
    setIsSubmitting(true);
    try {
      const res = await googleAuthWithServer(credential);
      if (!res.ok) {
        setError(res.error || 'تعذر تسجيل الدخول بـ Google.');
        return;
      }
      if (res.needsProfile) {
        const email = res.profile?.email || '';
        const name = res.profile?.name || '';
        if (mode === 'signup') {
          setGooglePending({ credential, email });
          setOwnerName((prev) => prev || name);
        } else {
          try {
            window.sessionStorage.setItem(GOOGLE_PENDING_KEY, JSON.stringify({ credential, email, name }));
          } catch {
            // ignore storage errors
          }
          onNavigate('/signup');
        }
        return;
      }
      if (res.session) {
        onLoginSuccess(res.session);
        goAfterPartnerSignIn(res.session.rid || '', res.restaurant);
      }
    } catch {
      setError('تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googlePending) return;
    setError('');
    const cleanName = ownerName.trim();
    const cleanProject = projectName.trim();
    if (!cleanName) {
      setError('يرجى إدخال الاسم الكامل.');
      return;
    }
    if (!cleanProject) {
      setError('يرجى إدخال اسم المطعم أو المتجر.');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await googleRegisterWithServer({
        credential: googlePending.credential,
        name: cleanName,
        projectName: cleanProject,
        projectType,
      });
      if (res.ok && res.session) {
        onLoginSuccess(res.session);
        goAfterPartnerSignIn(res.session.rid || '', res.restaurant);
        return;
      }
      if (/انتهت صلاحية/.test(res.error || '')) {
        // The Google sign-in is older than an hour: ask for it again, keep what was typed.
        setGooglePending(null);
      }
      setError(res.error || 'تعذر إنشاء الحساب، يرجى المحاولة مرة أخرى.');
    } catch {
      setError('تعذر الاتصال بالخادم، يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    if (typeof document !== 'undefined') {
      const titleSuffix =
        mode === 'forgot'
          ? 'استعادة كلمة المرور'
          : mode === 'signup'
          ? 'إنشاء حساب'
          : 'تسجيل الدخول';
      document.title = `Menu Plus | ${titleSuffix}`;
    }
  }, [mode]);

  const supportWa = getSupportWhatsapp(_site);
  const cleanPhoneInput = phoneInput.trim();
  const hasTypedPhone = cleanPhoneInput.length > 3 && cleanPhoneInput !== '07';
  const forgotWhatsappHref = waLink(
    supportWa,
    hasTypedPhone ? `نسيت الرمز (${cleanPhoneInput})` : 'نسيت الرمز'
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const rawId = phoneInput.trim();
    const cleanPw = password.trim();

    if (!rawId) {
      setError('يرجى إدخال رقم الهاتف المسجل.');
      return;
    }
    if (!cleanPw) {
      setError('يرجى إدخال كلمة المرور.');
      return;
    }

    const fullPhone = rawId.includes('@') ? rawId.toLowerCase() : buildFullPhoneNumber(countryCode, rawId);
    let pendingTarget = '';
    try {
      pendingTarget = window.sessionStorage.getItem('mp_post_login_path') || '';
    } catch {
      pendingTarget = '';
    }
    const targetSlug = pendingTarget ? extractDashboardSlugFromPath(pendingTarget) : undefined;

    setIsSubmitting(true);
    try {
      const serverRes = await loginWithServer({
        identifier: rawId,
        fullPhone,
        password: cleanPw,
        ...(targetSlug ? { targetSlug } : {}),
      });
      if (serverRes.ok && serverRes.session) {
        onLoginSuccess(serverRes.session);
        if (serverRes.session.admin) {
          try {
            window.sessionStorage.removeItem('mp_post_login_path');
          } catch {
            // ignore
          }
          if (pendingTarget && isDashboardPath(pendingTarget) && serverRes.session.rid) {
            onNavigate(pendingTarget);
          } else {
            onNavigate('/admin/home');
          }
        } else if (!serverRes.restaurant || serverRes.restaurant.done !== 1) {
          onNavigate('/onboard');
        } else {
          onNavigate(resolvePostLoginDashboardPath(serverRes.session.rid || serverRes.restaurant.id));
        }
        return;
      }
      setError(serverRes.error || 'تعذر تسجيل الدخول، يرجى التحقق من البيانات أو اتصال قاعدة البيانات.');
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'تعذر الاتصال بالخادم وقاعدة البيانات، يرجى المحاولة مرة أخرى.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderError = () =>
    error ? (
      <div className="mp-inline-status is-err" role="alert" style={{ marginBottom: '12px' }}>
        <AlertCircle size={17} style={{ flexShrink: 0 }} />
        <span>{error}</span>
      </div>
    ) : null;

  const renderPhoneInputGroup = (autoFocus = false) => (
      <div className="mp-auth-phone-row" dir="ltr">
        <AppSelect
          title="اختر رمز الدولة"
          aria-label="رمز الدولة"
          dir="ltr"
          value={countryCode}
          onChange={(nextCode) => {
            setCountryCode(nextCode);
            if (nextCode === '+964') {
              setPhoneInput((prev) => (prev.trim() === '' ? '07' : prev));
            } else if (phoneInput.trim() === '07') {
              setPhoneInput('');
            }
            setError('');
          }}
          options={COUNTRY_CODES.map((c) => ({
            value: c.code,
            label: c.label,
          }))}
          className="mp-auth-country-select"
        />
        <input
          type="tel"
          inputMode="text"
          dir="ltr"
          maxLength={64}
          value={phoneInput}
          onChange={(e) => {
            let val = e.target.value;
            const isEmailLike = /[a-zA-Z@]/.test(val);
            if (isEmailLike && val.startsWith('07') && /^[0-9]+[a-zA-Z@]/.test(val)) {
              val = val.slice(2);
            }
            setPhoneInput(val);
            setError('');
          }}
          placeholder={countryCode === '+964' ? '07XXXXXXXXX' : 'XXXXXXXXXX'}
          autoComplete="tel"
          required
          autoFocus={autoFocus}
          className="mp-auth-phone-input"
        />
      </div>
    );

    return (
      <div
        dir="rtl"
        data-home-theme={homeTheme}
        className={`home-root theme-${homeTheme} mp-auth-page`}
      >
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.85, ease: [0.16, 1, 0.3, 1] }}
          className="mp-auth-header"
        >
          <a
            href={getMainSiteUrl('/', _site)}
            onClick={(e) => {
              e.preventDefault();
              navigateToMainSite('/', onNavigate, _site);
            }}
            className="mp-auth-brand-link"
          >
            <AppLogo size={56} style={{ marginBottom: '14px' }} />
            <p className="muted mp-auth-tagline">
              نظام المنيو والطلب الإلكتروني الأول والأذكى
            </p>
          </a>
        </motion.div>

        <motion.div
          className="mp-auth-glass-card mp-auth-card"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 20, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.9, delay: prefersReducedMotion ? 0 : 0.08, ease: [0.16, 1, 0.3, 1] }}
        >
          {mode === 'forgot' ? (
            <div>
              <div className="mp-auth-intro is-forgot">
                <div className="mp-auth-forgot-badge">
                  <ShieldCheck size={24} />
                </div>
                <h2 className="mp-auth-title is-forgot">
                  استعادة كلمة المرور
                </h2>
                <p className="muted mp-auth-subtitle is-forgot">
                  أدخل رقم هاتفك المسجل وتواصل مباشرة مع الدعم الفني عبر الواتساب لإعادة تعيين كلمة المرور بسرعة.
                </p>
              </div>

              <div className="f mp-auth-field">
                <span className="mp-auth-field-label is-sm">
                  رقم الهاتف المسجل (اختياري)
                </span>
                {renderPhoneInputGroup(true)}
              </div>

            <a
              href={forgotWhatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn p b mp-auth-wa-btn"
            >
              <MessageCircle size={17} />
              <span>تواصل مع الدعم عبر الواتساب</span>
            </a>

            <div className="mp-auth-footer">
              <a
                href="/login"
                className="muted mp-auth-footer-link"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('/login');
                }}
              >
                <ArrowRight size={14} />
                <span>العودة لتسجيل الدخول</span>
              </a>
            </div>
          </div>
        ) : mode === 'signup' ? (
          <div>
            <div className="mp-auth-intro">
              <h2 className="mp-auth-title">
                إنشاء حساب جديد
              </h2>
              <p className="muted mp-auth-subtitle">
                {googlePending
                  ? 'خطوة أخيرة: أكمل بيانات مشروعك'
                  : 'أنشئ حسابك بحساب Google وأطلق منيو مطعمك أو متجرك خلال دقائق'}
              </p>
            </div>

            {!googlePending ? (
              <div>
                <GoogleSignInButton text="signup_with" onCredential={handleGoogleCredential} disabled={isSubmitting} />
                {isSubmitting && (
                  <p className="muted" style={{ textAlign: 'center', fontSize: '13px', margin: '10px 0 0' }}>
                    جاري التحقق من حساب Google...
                  </p>
                )}
                <div style={{ marginTop: '14px' }}>{renderError()}</div>
                <div className="mp-auth-footer">
                  <a
                    href="/login"
                    className="muted mp-auth-footer-link"
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate('/login');
                    }}
                  >
                    <ArrowRight size={14} />
                    <span>لديك حساب بالفعل؟ تسجيل الدخول</span>
                  </a>
                </div>
              </div>
            ) : (
            <form onSubmit={handleGoogleSignup}>
              <div className="f mp-auth-field">
                <span className="mp-auth-field-label">البريد الإلكتروني (Google)</span>
                <input type="email" value={googlePending.email} dir="ltr" readOnly disabled />
              </div>

              <label className="f mp-auth-field">
                <span className="mp-auth-field-label">الاسم الكامل</span>
                <input
                  type="text"
                  maxLength={120}
                  value={ownerName}
                  onChange={(e) => {
                    setOwnerName(e.target.value);
                    setError('');
                  }}
                  placeholder="مثال: أحمد محمد"
                  autoComplete="name"
                  required
                  autoFocus
                />
              </label>

              <label className="f mp-auth-field">
                <span className="mp-auth-field-label">اسم المطعم أو المتجر</span>
                <input
                  type="text"
                  maxLength={120}
                  value={projectName}
                  onChange={(e) => {
                    setProjectName(e.target.value);
                    setError('');
                  }}
                  placeholder="مثال: مطعم النخيل"
                  required
                />
              </label>

              <div className="f mp-auth-field">
                <span className="mp-auth-field-label">نوع النشاط</span>
                <AppSelect
                  title="اختر نوع النشاط"
                  aria-label="نوع النشاط"
                  value={projectType}
                  onChange={(val) => {
                    setProjectType(val === 'store' ? 'store' : 'restaurant');
                    setError('');
                  }}
                  options={[
                    { value: 'restaurant', label: 'مطعم / كافيه / حلويات' },
                    { value: 'store', label: 'متجر إلكتروني / منتجات' },
                  ]}
                />
              </div>

              {renderError()}

              <button
                type="submit"
                disabled={isSubmitting}
                className="btn p b mp-auth-submit-btn"
              >
                {isSubmitting ? 'جاري إنشاء الحساب...' : 'إنشاء حساب'}
              </button>

              <div className="mp-auth-footer">
                <a
                  href="/signup"
                  className="muted mp-auth-footer-link"
                  onClick={(e) => {
                    e.preventDefault();
                    setGooglePending(null);
                    setError('');
                  }}
                >
                  <ArrowRight size={14} />
                  <span>استخدام حساب Google آخر</span>
                </a>
              </div>
            </form>
            )}
          </div>
        ) : (
          <div>
            <div className="mp-auth-intro">
              <h2 className="mp-auth-title">
                تسجيل الدخول
              </h2>
              <p className="muted mp-auth-subtitle">
                سجّل الدخول برقم الهاتف وكلمة المرور
              </p>
            </div>

            <form onSubmit={handleLogin}>
              <div className="f mp-auth-field">
                <span className="mp-auth-field-label">
                  رقم الهاتف
                </span>
                {renderPhoneInputGroup(true)}
              </div>

              <label className="f mp-auth-field">
                <span className="mp-auth-field-label">كلمة المرور</span>
                <span className="pw">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError('');
                    }}
                    dir="ltr"
                    placeholder="أدخل كلمة المرور"
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="eye"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? 'إخفاء' : 'إظهار'}
                  </button>
                </span>
              </label>

              {error && (
                <div
                  className="mp-inline-status is-err"
                  role="alert"
                  style={{ marginBottom: '12px' }}
                >
                  <AlertCircle size={17} style={{ flexShrink: 0 }} />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="btn p b mp-auth-submit-btn"
              >
                {isSubmitting ? 'جاري تسجيل الدخول...' : 'دخول'}
              </button>

              <div className="mp-auth-or" aria-hidden="true">
                <span>أو</span>
              </div>
              <GoogleSignInButton text="signin_with" onCredential={handleGoogleCredential} disabled={isSubmitting} />

              <button
                type="button"
                onClick={() => onNavigate('/signup')}
                className="mp-magic-create-btn"
              >
                <span>أريد إنشاء حساب</span>
                <Sparkles size={16} className="mp-magic-sparkle" />
              </button>

              <div className="mp-auth-footer">
                <a
                  href={forgotWhatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="muted mp-auth-footer-link"
                >
                  نسيت كلمة المرور؟
                </a>
              </div>
            </form>
          </div>
        )}
      </motion.div>
    </div>
  );
};
