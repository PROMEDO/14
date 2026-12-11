/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * «تغيير كلمة المرور» popup on the «حسابي» page.
 * Current + new + confirm, each with its own show/hide eye. «نسيت كلمة المرور؟» swaps the
 * current-password field for a Google check of the linked email (the server verifies it).
 */

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Eye, EyeOff, KeyRound, Loader2, MailCheck, X } from 'lucide-react';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { saveSelfPassword, type SelfProfile } from '../../utils/accountApi';

interface PasswordModalProps {
  profile: SelfProfile;
  onClose: () => void;
  onSaved: (profile: SelfProfile, created: boolean) => void;
}

/** Reads the email out of a Google ID token, only to show it. The server does the real check. */
function emailFromCredential(credential: string): string {
  try {
    const part = credential.split('.')[1] || '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const email = (JSON.parse(json) as { email?: unknown }).email;
    return typeof email === 'string' ? email : '';
  } catch {
    return '';
  }
}

interface PwFieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  autoFocus?: boolean;
}

const PwField: React.FC<PwFieldProps> = ({ label, value, onChange, autoComplete, placeholder, autoFocus }) => {
  const [shown, setShown] = useState(false);
  return (
    <label className="mp-pw-field">
      <span className="mp-pw-field-label">{label}</span>
      <span className="mp-pw-field-box">
        <input
          className="mp-acct-input mp-pw-input"
          type={shown ? 'text' : 'password'}
          dir="ltr"
          value={value}
          placeholder={placeholder}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="mp-pw-eye"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
          aria-pressed={shown}
        >
          {shown ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </span>
    </label>
  );
};

export const PasswordModal: React.FC<PasswordModalProps> = ({ profile, onClose, onSaved }) => {
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [forgot, setForgot] = useState(false);
  const [googleCredential, setGoogleCredential] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const creating = !profile.hasPassword;
  const needsCurrent = profile.hasPassword && !profile.resetWithoutCurrent;
  const googleEmail = googleCredential ? emailFromCredential(googleCredential) : '';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    if (needsCurrent && !forgot && !currentPw.trim()) {
      setError('اكتب كلمة المرور الحالية.');
      return;
    }
    if (needsCurrent && forgot && !googleCredential) {
      setError('أكّد بريدك عن طريق Google أولاً.');
      return;
    }
    if (newPw.trim().length < 8) {
      setError('كلمة المرور الجديدة لازم تكون 8 خانات على الأقل.');
      return;
    }
    if (newPw !== confirmPw) {
      setError('كلمتا المرور الجديدتين غير متطابقتين.');
      return;
    }
    setSaving(true);
    const res = await saveSelfPassword(
      newPw,
      needsCurrent && !forgot ? currentPw : '',
      needsCurrent && forgot ? googleCredential : undefined
    );
    setSaving(false);
    if (!res.ok) {
      setError(res.error);
      // A rejected Google check needs a fresh pick.
      if (forgot) setGoogleCredential('');
      return;
    }
    onSaved(res.profile, Boolean(res.created));
  };

  const title = creating ? 'إنشاء كلمة مرور' : 'تغيير كلمة المرور';

  const forgotPanel = () => {
    if (!profile.googleAllowed) {
      return (
        <p className="mp-pw-note">
          حسابات فريق الإدارة ما تستخدم Google. اطلب من مالك المنصة يغيّر كلمة مرورك من صفحة الإدارة.
        </p>
      );
    }
    if (!profile.googleLinked && !profile.googleLocked) {
      return (
        <p className="mp-pw-note">
          ما عندك حساب Google مربوط. سكّر هذي النافذة واربطه من قسم «البريد الإلكتروني»، وبعدها ترجع هنا وتغيّرها بدون الحالية.
        </p>
      );
    }
    if (googleCredential) {
      return (
        <div className="mp-pw-verified">
          <MailCheck size={18} />
          <span>
            تم اختيار <b dir="ltr">{googleEmail || 'حساب Google'}</b>. اكتب كلمة المرور الجديدة.
          </span>
        </div>
      );
    }
    return (
      <div className="mp-pw-google">
        <p className="mp-pw-note">
          أكّد إنك صاحب الحساب بالدخول بنفس بريد Google المربوط
          {profile.googleEmail ? (
            <>
              {' '}(<b dir="ltr">{profile.googleEmail}</b>)
            </>
          ) : null}
          ، وبعدها تكتب كلمة مرور جديدة بدون الحالية.
        </p>
        <GoogleSignInButton
          text="continue_with"
          onCredential={(c) => {
            setGoogleCredential(c);
            setError('');
          }}
          disabled={saving}
        />
      </div>
    );
  };

  return createPortal(
    <div className="mp-pw-backdrop" dir="rtl" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className="mp-pw-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mp-pw-title"
        onSubmit={submit}
        noValidate
      >
        <div className="mp-pw-head">
          <span className="mp-pw-head-ico">
            <KeyRound size={18} />
          </span>
          <h2 id="mp-pw-title">{title}</h2>
          <button type="button" className="mp-pw-close" onClick={onClose} aria-label="إغلاق">
            <X size={18} />
          </button>
        </div>

        <div className="mp-pw-body">
          {creating && (
            <p className="mp-pw-note">
              سجّلت بـ Google فما عندك كلمة مرور. أنشئ وحدة حتى تقدر تدخل برقم هاتفك أو بريدك مع كلمة المرور.
            </p>
          )}
          {profile.hasPassword && profile.resetWithoutCurrent && (
            <p className="mp-pw-note">دخلت بـ Google قبل شوية، فتقدر تكتب كلمة جديدة بدون الحالية.</p>
          )}

          {needsCurrent && !forgot && (
            <>
              <PwField
                label="كلمة المرور الحالية"
                value={currentPw}
                onChange={(v) => {
                  setCurrentPw(v);
                  setError('');
                }}
                autoComplete="current-password"
                autoFocus
              />
              <button
                type="button"
                className="mp-pw-link"
                onClick={() => {
                  setForgot(true);
                  setCurrentPw('');
                  setError('');
                }}
              >
                نسيت كلمة المرور؟
              </button>
            </>
          )}

          {needsCurrent && forgot && (
            <>
              {forgotPanel()}
              <button
                type="button"
                className="mp-pw-link"
                onClick={() => {
                  setForgot(false);
                  setGoogleCredential('');
                  setError('');
                }}
              >
                أتذكرها، أكتب الحالية
              </button>
            </>
          )}

          <PwField
            label="كلمة المرور الجديدة"
            value={newPw}
            onChange={(v) => {
              setNewPw(v);
              setError('');
            }}
            autoComplete="new-password"
            placeholder="ثمان خانات أو أكثر"
            autoFocus={!needsCurrent}
          />
          <PwField
            label="تأكيد كلمة المرور الجديدة"
            value={confirmPw}
            onChange={(v) => {
              setConfirmPw(v);
              setError('');
            }}
            autoComplete="new-password"
          />

          {error && (
            <p className="mp-pw-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <div className="mp-pw-foot">
          <button type="button" className="mp-btn is-quiet" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" className="mp-btn is-primary" disabled={saving || !newPw || !confirmPw}>
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            <span>{creating ? 'إنشاء' : 'حفظ كلمة المرور'}</span>
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
};

export default PasswordModal;
