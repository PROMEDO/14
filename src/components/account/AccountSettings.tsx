/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * «حسابي» — one page for everyone (platform owner, admin staff, restaurant owner):
 * name, phone, photo, Google email, and the password (create one after a Google sign-up).
 */

import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, KeyRound, Loader2, LogOut, Mail, MessageCircle, Phone, Trash2, User } from 'lucide-react';
import { GoogleSignInButton } from '../GoogleSignInButton';
import {
  fetchSelfProfile,
  initialsOf,
  linkSelfGoogle,
  onSelfProfileChange,
  saveSelfPassword,
  unlinkSelfGoogle,
  updateSelfProfile,
  uploadAvatarImage,
  type SelfProfile,
} from '../../utils/accountApi';
import '../../styles/account.css';

interface AccountSettingsProps {
  pageTitle?: string;
  onLogout: () => void;
  showToast: (msg: string) => void;
  /** WhatsApp link to support; shows the «حذف الحساب» row for restaurant owners. */
  supportHref?: string;
}

const KIND_LABEL: Record<SelfProfile['kind'], string> = {
  owner: 'مالك المنصة',
  staff: 'فريق الإدارة',
  partner: 'صاحب المشروع',
};

export const AccountSettings: React.FC<AccountSettingsProps> = ({ pageTitle, onLogout, showToast, supportHref }) => {
  const [profile, setProfile] = useState<SelfProfile | null>(null);
  const [loadError, setLoadError] = useState('');

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingInfo, setSavingInfo] = useState(false);
  const [infoError, setInfoError] = useState('');

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [savingPw, setSavingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [changingGoogle, setChangingGoogle] = useState(false);

  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const applyProfile = (p: SelfProfile) => {
    setProfile(p);
    setName(p.name);
    setPhone(p.phone);
  };

  useEffect(() => {
    let alive = true;
    void fetchSelfProfile().then((res) => {
      if (!alive) return;
      if (res.ok) applyProfile(res.profile);
      else setLoadError(res.error);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => onSelfProfileChange((p) => setProfile(p)), []);

  if (!profile) {
    return (
      <section className="mp-acct" dir="rtl">
        <h1 className="mp-acct-title">{pageTitle || 'حسابي'}</h1>
        <div className="mp-acct-group mp-acct-loading">
          {loadError ? <span className="mp-acct-error">{loadError}</span> : <Loader2 size={20} className="animate-spin" />}
        </div>
      </section>
    );
  }

  const infoDirty = name.trim() !== profile.name || phone.trim() !== profile.phone;

  const saveInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!infoDirty || savingInfo) return;
    setInfoError('');
    if (!name.trim()) {
      setInfoError('الاسم مطلوب.');
      return;
    }
    setSavingInfo(true);
    const res = await updateSelfProfile({ name: name.trim(), phone: phone.trim() });
    setSavingInfo(false);
    if (!res.ok) {
      setInfoError(res.error);
      return;
    }
    applyProfile(res.profile);
    showToast('تم حفظ معلوماتك');
  };

  const changeAvatar = async (file: File | undefined) => {
    if (!file) return;
    setAvatarBusy(true);
    const up = await uploadAvatarImage(file);
    if (!up.ok) {
      setAvatarBusy(false);
      showToast(up.error);
      return;
    }
    const res = await updateSelfProfile({ avatar: up.url });
    setAvatarBusy(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setProfile(res.profile);
    showToast('تم تغيير الصورة');
  };

  const removeAvatar = async () => {
    setAvatarBusy(true);
    const res = await updateSelfProfile({ avatar: '' });
    setAvatarBusy(false);
    if (!res.ok) {
      showToast(res.error);
      return;
    }
    setProfile(res.profile);
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPw) return;
    setPwError('');
    if (newPw.trim().length < 8) {
      setPwError('كلمة المرور لازم تكون 8 خانات على الأقل.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError('كلمتا المرور غير متطابقتين.');
      return;
    }
    if (profile.hasPassword && !profile.resetWithoutCurrent && !currentPw.trim()) {
      setPwError('اكتب كلمة المرور الحالية.');
      return;
    }
    setSavingPw(true);
    const res = await saveSelfPassword(newPw, currentPw);
    setSavingPw(false);
    if (!res.ok) {
      setPwError(res.error);
      return;
    }
    setProfile(res.profile);
    setCurrentPw('');
    setNewPw('');
    setConfirmPw('');
    showToast(res.created ? 'تم إنشاء كلمة المرور' : 'تم تغيير كلمة المرور');
  };

  const linkGoogle = async (credential: string) => {
    setGoogleBusy(true);
    setGoogleError('');
    const res = await linkSelfGoogle(credential);
    setGoogleBusy(false);
    if (!res.ok) {
      setGoogleError(res.error);
      return;
    }
    setProfile(res.profile);
    setChangingGoogle(false);
    showToast('تم ربط حساب Google');
  };

  const unlinkGoogle = async () => {
    if (!window.confirm('فصل حساب Google؟ بعدها تدخل برقم الهاتف وكلمة المرور فقط.')) return;
    setGoogleBusy(true);
    setGoogleError('');
    const res = await unlinkSelfGoogle();
    setGoogleBusy(false);
    if (!res.ok) {
      setGoogleError(res.error);
      return;
    }
    setProfile(res.profile);
    showToast('تم فصل حساب Google');
  };

  const canUnlinkGoogle = profile.googleLinked && !profile.googleLocked && profile.hasPassword && Boolean(profile.phone);
  const subtitle = profile.email || profile.phone;

  return (
    <section className="mp-acct" dir="rtl">
      <h1 className="mp-acct-title">{pageTitle || 'حسابي'}</h1>

      {/* Header: photo, name, email */}
      <div className="mp-acct-group mp-acct-hero">
        <button
          type="button"
          className="mp-acct-avatar is-lg"
          onClick={() => fileRef.current?.click()}
          disabled={avatarBusy}
          aria-label="تغيير الصورة الشخصية"
        >
          {profile.avatar ? (
            <img src={profile.avatar} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span>{initialsOf(profile.name)}</span>
          )}
          <span className="mp-acct-avatar-badge">
            {avatarBusy ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />}
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={(e) => {
            void changeAvatar(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="mp-acct-hero-text">
          <strong>{profile.name || 'بدون اسم'}</strong>
          {subtitle && (
            <span dir="ltr" className="mp-acct-hero-sub">
              {subtitle}
            </span>
          )}
          <span className="mp-chip">{profile.roleTitle || KIND_LABEL[profile.kind]}</span>
        </div>
        {profile.avatar && (
          <button type="button" className="mp-btn is-quiet is-sm" onClick={() => void removeAvatar()} disabled={avatarBusy}>
            حذف الصورة
          </button>
        )}
      </div>

      {/* Personal info */}
      <h2 className="mp-acct-label">المعلومات الشخصية</h2>
      <form className="mp-acct-group" onSubmit={saveInfo}>
        <label className="mp-acct-row">
          <span className="mp-acct-row-ico">
            <User size={16} />
          </span>
          <span className="mp-acct-row-key">الاسم</span>
          <input
            className="mp-acct-input"
            value={name}
            maxLength={120}
            onChange={(e) => {
              setName(e.target.value);
              setInfoError('');
            }}
            autoComplete="name"
          />
        </label>
        <label className="mp-acct-row">
          <span className="mp-acct-row-ico">
            <Phone size={16} />
          </span>
          <span className="mp-acct-row-key">رقم الهاتف</span>
          <input
            className="mp-acct-input"
            dir="ltr"
            type="tel"
            value={phone}
            placeholder="+9647XXXXXXXXX"
            onChange={(e) => {
              setPhone(e.target.value);
              setInfoError('');
            }}
            autoComplete="tel"
          />
        </label>
        {infoError && <p className="mp-acct-error">{infoError}</p>}
        {infoDirty && (
          <div className="mp-acct-actions">
            <button
              type="button"
              className="mp-btn is-quiet"
              onClick={() => {
                setName(profile.name);
                setPhone(profile.phone);
                setInfoError('');
              }}
            >
              تراجع
            </button>
            <button type="submit" className="mp-btn is-primary" disabled={savingInfo}>
              {savingInfo ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
              <span>حفظ</span>
            </button>
          </div>
        )}
      </form>
      <p className="mp-acct-foot">رقم الهاتف هو اللي تدخل بيه مع كلمة المرور.</p>

      {/* Google email */}
      <h2 className="mp-acct-label">البريد الإلكتروني</h2>
      <div className="mp-acct-group">
        <div className="mp-acct-row">
          <span className="mp-acct-row-ico">
            <Mail size={16} />
          </span>
          <span className="mp-acct-row-key">Google</span>
          <span className="mp-acct-row-val" dir="ltr">
            {profile.googleEmail || (profile.googleAllowed ? 'غير مربوط' : '—')}
          </span>
          {profile.googleLinked && <span className="mp-chip is-ok">مربوط</span>}
        </div>

        {profile.googleAllowed && !profile.googleLocked && (!profile.googleLinked || changingGoogle) && (
          <div className="mp-acct-google">
            <p className="mp-acct-hint">
              {profile.googleLinked
                ? 'اختر حساب Google الجديد. البريد يتغيّر بعد ما Google يأكد إنه مالك.'
                : 'اربط حساب Google حتى تدخل بضغطة وحدة بدون كلمة مرور.'}
            </p>
            <GoogleSignInButton text="continue_with" onCredential={(c) => void linkGoogle(c)} disabled={googleBusy} />
          </div>
        )}

        {profile.googleLinked && !changingGoogle && !profile.googleLocked && (
          <div className="mp-acct-actions">
            {canUnlinkGoogle && (
              <button type="button" className="mp-btn is-quiet" onClick={() => void unlinkGoogle()} disabled={googleBusy}>
                فصل
              </button>
            )}
            <button type="button" className="mp-btn is-secondary" onClick={() => setChangingGoogle(true)}>
              تغيير الحساب
            </button>
          </div>
        )}
        {changingGoogle && (
          <div className="mp-acct-actions">
            <button type="button" className="mp-btn is-quiet" onClick={() => setChangingGoogle(false)}>
              إلغاء
            </button>
          </div>
        )}
        {googleError && <p className="mp-acct-error">{googleError}</p>}
      </div>
      <p className="mp-acct-foot">
        {profile.googleLocked
          ? 'بريد مالك المنصة محدد من إعدادات الخادم (PLATFORM_OWNER_GOOGLE_EMAIL).'
          : !profile.googleAllowed
          ? 'حسابات فريق الإدارة تدخل برقم الهاتف وكلمة المرور.'
          : 'البريد يتغيّر فقط عن طريق Google حتى نضمن إنه بريدك فعلاً.'}
      </p>

      {/* Password */}
      <h2 className="mp-acct-label">كلمة المرور</h2>
      <form className="mp-acct-group" onSubmit={savePassword}>
        {!profile.hasPassword && (
          <p className="mp-acct-hint is-block">
            ما عندك كلمة مرور لأنك سجّلت بـ Google. أنشئ وحدة حتى تقدر تدخل ببريدك الإلكتروني وكلمة المرور أيضاً.
          </p>
        )}
        {profile.hasPassword && profile.resetWithoutCurrent && (
          <p className="mp-acct-hint is-block">
            دخلت بـ Google الآن، فتقدر تكتب كلمة مرور جديدة بدون الحالية.
          </p>
        )}
        {profile.hasPassword && !profile.resetWithoutCurrent && (
          <label className="mp-acct-row">
            <span className="mp-acct-row-ico">
              <KeyRound size={16} />
            </span>
            <span className="mp-acct-row-key">الحالية</span>
            <input
              className="mp-acct-input"
              dir="ltr"
              type={showPw ? 'text' : 'password'}
              value={currentPw}
              onChange={(e) => {
                setCurrentPw(e.target.value);
                setPwError('');
              }}
              autoComplete="current-password"
            />
          </label>
        )}
        <label className="mp-acct-row">
          <span className="mp-acct-row-ico">
            <KeyRound size={16} />
          </span>
          <span className="mp-acct-row-key">الجديدة</span>
          <input
            className="mp-acct-input"
            dir="ltr"
            type={showPw ? 'text' : 'password'}
            value={newPw}
            placeholder="8 خانات أو أكثر"
            onChange={(e) => {
              setNewPw(e.target.value);
              setPwError('');
            }}
            autoComplete="new-password"
          />
        </label>
        <label className="mp-acct-row">
          <span className="mp-acct-row-ico">
            <KeyRound size={16} />
          </span>
          <span className="mp-acct-row-key">تأكيدها</span>
          <input
            className="mp-acct-input"
            dir="ltr"
            type={showPw ? 'text' : 'password'}
            value={confirmPw}
            onChange={(e) => {
              setConfirmPw(e.target.value);
              setPwError('');
            }}
            autoComplete="new-password"
          />
        </label>
        {pwError && <p className="mp-acct-error">{pwError}</p>}
        <div className="mp-acct-actions">
          <button type="button" className="mp-btn is-quiet" onClick={() => setShowPw((v) => !v)}>
            {showPw ? 'إخفاء' : 'إظهار'}
          </button>
          <button type="submit" className="mp-btn is-primary" disabled={savingPw || !newPw}>
            {savingPw ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            <span>{profile.hasPassword ? 'تغيير كلمة المرور' : 'إنشاء كلمة المرور'}</span>
          </button>
        </div>
      </form>

      {/* Session and account */}
      <h2 className="mp-acct-label">الجلسة</h2>
      <div className="mp-acct-group">
        <button type="button" className="mp-acct-row is-button is-danger" onClick={onLogout}>
          <span className="mp-acct-row-ico">
            <LogOut size={16} />
          </span>
          <span className="mp-acct-row-key">تسجيل الخروج من هذا الجهاز</span>
        </button>
        {profile.kind === 'partner' && supportHref && (
          <a className="mp-acct-row is-button" href={supportHref} target="_blank" rel="noopener noreferrer">
            <span className="mp-acct-row-ico">
              <Trash2 size={16} />
            </span>
            <span className="mp-acct-row-key">طلب حذف الحساب</span>
            <span className="mp-acct-row-val">
              <MessageCircle size={14} />
              <span>عبر الدعم</span>
            </span>
          </a>
        )}
      </div>
      {profile.createdAt && <p className="mp-acct-foot">تاريخ إنشاء الحساب: {profile.createdAt}</p>}
    </section>
  );
};

export default AccountSettings;
