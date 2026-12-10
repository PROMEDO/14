/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  KeyRound,
  MessageCircle,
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
import { UnifiedSetupProgressBar } from '../components/UnifiedSetupProgressBar';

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
import { extractDashboardSlugFromPath, getAdminTabPath, getDashboardTabPath, isDashboardPath } from '../utils/router';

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
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [loginMethod, setLoginMethod] = useState<'email' | 'phone'>('email');
  const [emailInput, setEmailInput] = useState('');
  const [ownerName, setOwnerName] = useState('');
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
        if (res.session.admin) {
          // The platform owner can sign in with Google too: straight to the admin panel.
          onNavigate(mode === 'forgot' ? getAdminTabPath('account') : '/admin/home');
          return;
        }
        if (mode === 'forgot' && res.restaurant?.done === 1) {
          // Forgot password: open «حسابي» to set a new one.
          const rid = res.session.rid || res.restaurant.id;
          onNavigate(getDashboardTabPath('account', undefined, getSlugForRestaurantId(rid)));
          return;
        }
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
    if (!cleanName) {
      setError('يرجى إدخال اسمك الشخصي.');
      return;
    }
    if (password.trim().length < 8) {
      setError('كلمة المرور يجب أن تكون 8 خانات على الأقل.');
      return;
    }
    if (password !== passwordConfirm) {
      setError('كلمتا المرور غير متطابقتين، اكتبها مرة ثانية بنفس الشكل.');
      return;
    }
    setIsSubmitting(true);
    try {
      // Project name, type, picture and link are asked once, in the next step (/onboard).
      const res = await googleRegisterWithServer({
        credential: googlePending.credential,
        name: cleanName,
        password: password.trim(),
      });
      if (res.ok && res.session) {
        onLoginSuccess(res.session);
        onNavigate(res.session.admin ? '/admin/home' : '/onboard');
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

    const rawId = loginMethod === 'email' ? emailInput.trim().toLowerCase() : phoneInput.trim();
    const cleanPw = password.trim();

    if (loginMethod === 'email') {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawId)) {
        setError('يرجى إدخال بريد إلكتروني صحيح.');
        return;
      }
    } else if (!rawId || rawId === '07') {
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

    // Signup is step 1 ("الحساب") of the same wizard as /onboard: same shell, card and progress bar.
    if (mode === 'signup') {
      const fieldLabelStyle: React.CSSProperties = {
        display: 'block',
        fontSize: '14px',
        fontWeight: 800,
        marginBottom: '7px',
        color: 'var(--ink)',
      };
      const fieldInputStyle: React.CSSProperties = {
        width: '100%',
        padding: '12px 14px',
        borderRadius: '14px',
        border: '1px solid var(--mp-glass-border)',
        background: 'var(--mp-glass-control)',
        fontSize: '14.5px',
        fontWeight: 600,
      };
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
          <div style={{ textAlign: 'center', marginBottom: '18px' }}>
            <a
              href={getMainSiteUrl('/', _site)}
              onClick={(e) => {
                e.preventDefault();
                navigateToMainSite('/', onNavigate, _site);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', marginBottom: '8px' }}
              aria-label="Menu Plus"
            >
              <AppLogo size={42} />
            </a>
            <h1 style={{ fontSize: '21px', fontWeight: 800, margin: '0 0 4px', color: 'var(--ink)' }}>
              إنشاء حساب جديد
            </h1>
            <p className="muted" style={{ fontSize: '13px', margin: 0 }}>
              أكمل الخطوات السريعة لتجهيز منيوك الإلكتروني
            </p>
          </div>

          <motion.div
            className="card mp-unified-card"
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <UnifiedSetupProgressBar stage={googlePending ? 'signup-verify' : 'signup-form'} integrated />

            <motion.div
              key={googlePending ? 'profile' : 'google'}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
              style={{ padding: '20px 22px 24px' }}
            >
              {renderError()}

              <div style={{ marginBottom: '22px' }}>
                <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 6px', color: 'var(--ink)' }}>
                  {googlePending ? 'بيانات حسابك' : 'إنشاء الحساب'}
                </h2>
                <p className="muted" style={{ fontSize: '13.5px', margin: 0 }}>
                  {googlePending
                    ? 'اكتب اسمك واختر كلمة مرور، حتى تدخل بعدين بالإيميل أو بـ Google'
                    : 'سجّل بحساب Google بضغطة واحدة، وبريدك يصير هو حسابك'}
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
                  <div
                    style={{
                      marginTop: '22px',
                      paddingTop: '16px',
                      borderTop: '1px solid var(--mp-glass-divider)',
                      textAlign: 'center',
                    }}
                  >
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
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                    <div>
                      <span style={fieldLabelStyle}>البريد الإلكتروني</span>
                      <input
                        type="email"
                        value={googlePending.email}
                        dir="ltr"
                        readOnly
                        style={{ ...fieldInputStyle, opacity: 0.75, textAlign: 'start' }}
                      />
                    </div>

                    <label>
                      <span style={fieldLabelStyle}>
                        اسمك الشخصي <span style={{ color: '#ef4444' }}>*</span>
                      </span>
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
                        style={fieldInputStyle}
                      />
                    </label>

                    <label>
                      <span style={fieldLabelStyle}>
                        كلمة المرور <span style={{ color: '#ef4444' }}>*</span>
                      </span>
                      <span className="pw">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          maxLength={128}
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setError('');
                          }}
                          dir="ltr"
                          placeholder="ثمان خانات أو أكثر"
                          autoComplete="new-password"
                          required
                          style={fieldInputStyle}
                        />
                        <button type="button" className="eye" onClick={() => setShowPassword(!showPassword)}>
                          {showPassword ? 'إخفاء' : 'إظهار'}
                        </button>
                      </span>
                    </label>

                    <label>
                      <span style={fieldLabelStyle}>
                        أعد كتابة كلمة المرور <span style={{ color: '#ef4444' }}>*</span>
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        maxLength={128}
                        value={passwordConfirm}
                        onChange={(e) => {
                          setPasswordConfirm(e.target.value);
                          setError('');
                        }}
                        dir="ltr"
                        placeholder="نفس كلمة المرور"
                        autoComplete="new-password"
                        required
                        style={fieldInputStyle}
                      />
                    </label>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      marginTop: '24px',
                      paddingTop: '16px',
                      borderTop: '1px solid var(--mp-glass-divider)',
                    }}
                  >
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
                      <span>حساب Google آخر</span>
                    </a>
                    <button type="submit" disabled={isSubmitting} className="btn p b">
                      {isSubmitting ? 'جاري إنشاء الحساب...' : 'التالي'}
                      {!isSubmitting && <ArrowLeft size={16} />}
                    </button>
                  </div>
                </form>
              )}
            </motion.div>
          </motion.div>
        </div>
      );
    }

    return (
      <div
        dir="rtl"
        data-home-theme={homeTheme}
        className={`home-root theme-${homeTheme} mp-auth-page`}
      >
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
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
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, delay: prefersReducedMotion ? 0 : 0.04, ease: [0.2, 0.8, 0.2, 1] }}
        >
          {mode === 'forgot' ? (
            <div>
              <div className="mp-auth-intro is-forgot">
                <div className="mp-auth-forgot-badge">
                  <KeyRound size={22} />
                </div>
                <h2 className="mp-auth-title is-forgot">نسيت كلمة المرور؟</h2>
                <p className="muted mp-auth-subtitle is-forgot">عندك طريقتين ترجع بيهم لحسابك.</p>
              </div>

              {renderError()}

              <ol className="mp-auth-forgot-steps">
                <li>
                  <b>1</b>
                  <span>
                    ادخل بحساب Google بنفس بريدك الإلكتروني. راح تفتح صفحة «حسابي» وتقدر تحط كلمة مرور جديدة.
                  </span>
                </li>
              </ol>
              <GoogleSignInButton text="signin_with" onCredential={handleGoogleCredential} disabled={isSubmitting} />

              <div className="mp-auth-or" aria-hidden="true">
                <span>أو</span>
              </div>

              <ol className="mp-auth-forgot-steps">
                <li>
                  <b>2</b>
                  <span>اكتب رقم هاتفك المسجّل وراسل الدعم بالواتساب، ويرجعولك الدخول.</span>
                </li>
              </ol>

              <div className="f mp-auth-field">
                <span className="mp-auth-field-label is-sm">رقم الهاتف المسجّل (اختياري)</span>
                {renderPhoneInputGroup(false)}
              </div>

              <a
                href={forgotWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="mp-btn is-secondary is-block mp-auth-wa-btn"
              >
                <MessageCircle size={17} />
                <span>راسل الدعم بالواتساب</span>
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
        ) : (
          <div>
            <div className="mp-auth-intro">
              <h2 className="mp-auth-title">
                تسجيل الدخول
              </h2>
              <p className="muted mp-auth-subtitle">
                {loginMethod === 'email'
                  ? 'ادخل ببريدك الإلكتروني وكلمة المرور'
                  : 'ادخل برقم الهاتف المسجّل وكلمة المرور'}
              </p>
            </div>

            <form onSubmit={handleLogin}>
              {loginMethod === 'email' ? (
                <label className="f mp-auth-field">
                  <span className="mp-auth-field-label">البريد الإلكتروني</span>
                  <input
                    type="email"
                    inputMode="email"
                    dir="ltr"
                    maxLength={120}
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      setError('');
                    }}
                    placeholder="name@gmail.com"
                    autoComplete="email"
                    required
                    autoFocus
                    className="mp-auth-email-input"
                  />
                </label>
              ) : (
                <div className="f mp-auth-field">
                  <span className="mp-auth-field-label">رقم الهاتف</span>
                  {renderPhoneInputGroup(true)}
                </div>
              )}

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

              {renderError()}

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
                className="mp-btn is-secondary is-block mp-auth-secondary-btn"
              >
                إنشاء حساب جديد
              </button>

              <div className="mp-auth-footer mp-auth-footer-split">
                <a
                  href="/forgot"
                  className="muted mp-auth-footer-link"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/forgot');
                  }}
                >
                  نسيت كلمة المرور؟
                </a>
                <button
                  type="button"
                  className="muted mp-auth-footer-link mp-auth-method-switch"
                  onClick={() => {
                    setLoginMethod((m) => (m === 'email' ? 'phone' : 'email'));
                    setError('');
                  }}
                >
                  {loginMethod === 'email' ? 'الدخول برقم الهاتف' : 'الدخول بالبريد الإلكتروني'}
                </button>
              </div>
            </form>
          </div>
        )}
      </motion.div>
    </div>
  );
};
