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
  Eye,
  EyeOff,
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
import { EASE_APPLE, MenuMascot } from '../components/home/HomePlayful';
import '../styles/auth-playful.css';

/** Cream page with a floating pill bar and one centred column, like the homepage. */
const AuthShell: React.FC<{
  homeHref: string;
  onHome: () => void;
  mascot?: boolean;
  title: string;
  sub?: string;
  wide?: boolean;
  children: React.ReactNode;
}> = ({ homeHref, onHome, mascot, title, sub, wide, children }) => {
  const reduced = useReducedMotion();
  const rise = (delay: number) =>
    reduced
      ? {}
      : {
          initial: { opacity: 0, y: 28 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.9, delay, ease: EASE_APPLE as any },
        };
  return (
    <div dir="rtl" data-home-theme="light" className="home-root theme-light mp-au">
      <header className="mp-au-bar">
        <div className="mp-au-bar-pill">
          <a
            href={homeHref}
            className="mp-au-bar-logo"
            aria-label="Menu Plus"
            onClick={(e) => {
              e.preventDefault();
              onHome();
            }}
          >
            <AppLogo size={34} variant="light" />
          </a>
          <a
            href={homeHref}
            className="mp-au-bar-link"
            onClick={(e) => {
              e.preventDefault();
              onHome();
            }}
          >
            الصفحة الرئيسية
          </a>
        </div>
      </header>
      <main className={`mp-au-main ${wide ? 'is-wide' : ''}`}>
        {mascot ? (
          <motion.div
            className="mp-au-mascot"
            initial={reduced ? false : { opacity: 0, scale: 0.6, rotate: -8 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 220, damping: 14 }}
          >
            <MenuMascot />
          </motion.div>
        ) : null}
        <motion.h1 className="mp-au-title" {...rise(0.08)}>
          {title}
        </motion.h1>
        {sub ? (
          <motion.p className="mp-au-sub" {...rise(0.14)}>
            {sub}
          </motion.p>
        ) : null}
        <motion.div className="mp-au-body" {...rise(0.2)}>
          {children}
        </motion.div>
      </main>
    </div>
  );
};

/** Four-step strength meter under the new password. */
const PasswordMeter: React.FC<{ value: string }> = ({ value }) => {
  const score =
    (value.length >= 8 ? 1 : 0) +
    (value.length >= 12 ? 1 : 0) +
    (/\d/.test(value) && /[a-z\u0600-\u06FF]/i.test(value) ? 1 : 0) +
    (/[^a-z0-9\u0600-\u06FF]/i.test(value) || /[A-Z]/.test(value) ? 1 : 0);
  return (
    <div className="mp-au-meter" data-score={value ? score : 0} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </div>
  );
};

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
  // Auth pages share the homepage's light cream design.
  const homeTheme: 'light' | 'dark' = 'light';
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
      const goHome = () => navigateToMainSite('/', onNavigate, _site);
      return (
        <AuthShell
          homeHref={getMainSiteUrl('/', _site)}
          onHome={goHome}
          title={googlePending ? 'آخر خطوة وحسابك جاهز' : 'سوّي المنيو بدقيقة'}
          sub={
            googlePending
              ? 'اكتب اسمك واختار كلمة مرور، حتى تدخل بعدين بالإيميل أو بـ Google'
              : 'رابط منيو خاص بيك، وQR تحطه على الطاولات، والطلبات توصلك فوراً'
          }
        >
          {renderError()}
          {!googlePending ? (
            <div className="mp-au-stack">
              <GoogleSignInButton text="signup_with" onCredential={handleGoogleCredential} disabled={isSubmitting} />
              {isSubmitting ? <p className="mp-au-hint is-center">جاري التحقق من حساب Google...</p> : null}
              <p className="mp-au-hint is-center">بريد Google مالتك يصير هو حسابك بمنيو بلس</p>
              <p className="mp-au-switch">
                عندك حساب؟{' '}
                <a
                  href="/login"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/login');
                  }}
                >
                  دخول
                </a>
              </p>
            </div>
          ) : (
            <form onSubmit={handleGoogleSignup} className="mp-au-stack">
              <div className="mp-au-field">
                <span className="mp-au-label">إيميلك</span>
                <div className="mp-au-input is-readonly">
                  <input type="email" value={googlePending.email} dir="ltr" readOnly />
                </div>
              </div>
              <label className="mp-au-field">
                <span className="mp-au-label">اسمك</span>
                <div className="mp-au-input">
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
                </div>
              </label>
              <label className="mp-au-field">
                <span className="mp-au-label">كلمة المرور</span>
                <div className="mp-au-input">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    maxLength={128}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError('');
                    }}
                    dir="ltr"
                    autoComplete="new-password"
                    required
                  />
                  <button
                    type="button"
                    className="mp-au-eye"
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                <PasswordMeter value={password} />
                <span className="mp-au-hint">8 حروف أو أكثر. تحمي حسابك ومطعمك</span>
              </label>
              <label className="mp-au-field">
                <span className="mp-au-label">أعد كتابة كلمة المرور</span>
                <div className="mp-au-input">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    maxLength={128}
                    value={passwordConfirm}
                    onChange={(e) => {
                      setPasswordConfirm(e.target.value);
                      setError('');
                    }}
                    dir="ltr"
                    autoComplete="new-password"
                    required
                  />
                </div>
              </label>
              <button
                type="submit"
                className="mp-au-submit"
                disabled={isSubmitting || !ownerName.trim() || !password || !passwordConfirm}
              >
                {isSubmitting ? 'جاري إنشاء الحساب...' : 'سوّي حسابي'}
              </button>
              <p className="mp-au-switch">
                <a
                  href="/signup"
                  onClick={(e) => {
                    e.preventDefault();
                    setGooglePending(null);
                    setError('');
                  }}
                >
                  استخدم حساب Google ثاني
                </a>
              </p>
            </form>
          )}
        </AuthShell>
      );
    }

    return (
      <AuthShell
        homeHref={getMainSiteUrl('/', _site)}
        onHome={() => navigateToMainSite('/', onNavigate, _site)}
        mascot={mode !== 'forgot'}
        title={mode === 'forgot' ? 'نسيت كلمة المرور؟' : 'سجّل دخول'}
        sub={mode === 'forgot' ? 'عندك طريقتين ترجع بيهم لحسابك' : 'ارجع للوحتك وتابع طلباتك'}
      >
        <div className="mp-au-legacy">
          {mode === 'forgot' ? (
            <div>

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

            <form onSubmit={handleLogin}>
              {loginMethod === 'email' ? (
                <label className="f mp-auth-field">
                  <span className="mp-auth-field-label">إيميلك</span>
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
                    placeholder=""
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="eye"
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
              </label>

              {renderError()}

              <button
                type="submit"
                disabled={isSubmitting || !password || (loginMethod === 'email' && !emailInput.trim())}
                className="btn p b mp-auth-submit-btn"
              >
                {isSubmitting ? 'جاري تسجيل الدخول...' : 'دخول'}
              </button>

              <div className="mp-auth-or" aria-hidden="true">
                <span>أو</span>
              </div>
              <GoogleSignInButton text="signin_with" onCredential={handleGoogleCredential} disabled={isSubmitting} />

              <p className="mp-au-switch">
                ما عندك حساب؟{' '}
                <a
                  href="/signup"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('/signup');
                  }}
                >
                  سوّي المنيو
                </a>
              </p>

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
        </div>
      </AuthShell>
  );
};
