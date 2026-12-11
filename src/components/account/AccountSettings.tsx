/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * «حسابي» — one page for everyone (platform owner, admin staff, restaurant owner):
 * name, phone, photo, Google email, and the password (create one after a Google sign-up).
 */

import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, KeyRound, Loader2, LogOut, Mail, MessageCircle, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { PasswordModal } from './PasswordModal';
import { GoogleSignInButton } from '../GoogleSignInButton';
import {
  fetchSelfProfile,
  initialsOf,
  linkSelfGoogle,
  onSelfProfileChange,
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

export const AccountSettings: React.FC<AccountSettingsProps> = ({ onLogout, showToast, supportHref }) => {
  const [profile, setProfile] = useState<SelfProfile | null>(null);
  const [loadError, setLoadError] = useState('');

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [savingInfo, setSavingInfo] = useState(false);
  const [infoError, setInfoError] = useState('');

  const [pwOpen, setPwOpen] = useState(false);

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
        <div className="mp-acct-card mp-acct-loading">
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
      {/* Header: photo, name, email */}
      <div className="mp-acct-card mp-acct-hero">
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
          <span className="mp-chip is-brand">{profile.roleTitle || KIND_LABEL[profile.kind]}</span>
        </div>
        <div className="mp-acct-hero-actions">
          <button
            type="button"
            className="mp-btn is-secondary is-sm"
            onClick={() => fileRef.current?.click()}
            disabled={avatarBusy}
          >
            <Camera size={14} />
            <span>تغيير الصورة</span>
          </button>
          {profile.avatar && (
            <button type="button" className="mp-btn is-quiet is-sm" onClick={() => void removeAvatar()} disabled={avatarBusy}>
              حذف الصورة
            </button>
          )}
        </div>
      </div>

      <div className="mp-acct-grid">
        {/* Personal info */}
        <form className="mp-acct-card" onSubmit={saveInfo}>
          <div className="mp-acct-card-head">
            <span className="mp-acct-card-ico">
              <UserRound size={17} />
            </span>
            <div>
              <h2>المعلومات الشخصية</h2>
              <p>رقم الهاتف هو اللي تدخل بيه مع كلمة المرور.</p>
            </div>
          </div>
          <div className="mp-acct-card-body">
            <label className="mp-acct-field">
              <span className="mp-acct-field-label">الاسم</span>
              <input
                className="mp-acct-input mp-acct-box"
                value={name}
                maxLength={120}
                onChange={(e) => {
                  setName(e.target.value);
                  setInfoError('');
                }}
                autoComplete="name"
              />
            </label>
            <label className="mp-acct-field">
              <span className="mp-acct-field-label">رقم الهاتف</span>
              <input
                className="mp-acct-input mp-acct-box"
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
          </div>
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

        {/* Sign-in and security */}
        <div className="mp-acct-card">
          <div className="mp-acct-card-head">
            <span className="mp-acct-card-ico">
              <ShieldCheck size={17} />
            </span>
            <div>
              <h2>الدخول والأمان</h2>
              <p>البريد المربوط وكلمة المرور.</p>
            </div>
          </div>

          <div className="mp-acct-item">
            <span className="mp-acct-item-ico">
              <Mail size={16} />
            </span>
            <div className="mp-acct-item-text">
              <span className="mp-acct-item-key">بريد Google</span>
              <span className="mp-acct-item-val" dir="ltr">
                {profile.googleEmail || (profile.googleAllowed ? 'غير مربوط' : '—')}
              </span>
            </div>
            {profile.googleLinked ? (
              <span className="mp-chip is-ok">مربوط</span>
            ) : profile.googleAllowed ? (
              <span className="mp-chip is-warn">غير مربوط</span>
            ) : null}
          </div>

          {profile.googleAllowed && !profile.googleLocked && (!profile.googleLinked || changingGoogle) && (
            <div className="mp-acct-google">
              <p className="mp-acct-hint">
                {profile.googleLinked
                  ? 'اختر حساب Google الجديد. البريد يتغيّر بعد ما Google يأكد إنه مالك.'
                  : 'اربط حساب Google حتى تدخل بضغطة وحدة، وتقدر ترجع كلمة المرور إذا نسيتها.'}
              </p>
              <GoogleSignInButton text="continue_with" onCredential={(c) => void linkGoogle(c)} disabled={googleBusy} />
              {changingGoogle && (
                <button type="button" className="mp-btn is-quiet is-sm" onClick={() => setChangingGoogle(false)}>
                  إلغاء
                </button>
              )}
            </div>
          )}

          {profile.googleLinked && !changingGoogle && !profile.googleLocked && (
            <div className="mp-acct-item-actions">
              {canUnlinkGoogle && (
                <button type="button" className="mp-btn is-quiet is-sm" onClick={() => void unlinkGoogle()} disabled={googleBusy}>
                  فصل
                </button>
              )}
              <button type="button" className="mp-btn is-secondary is-sm" onClick={() => setChangingGoogle(true)}>
                تغيير الحساب
              </button>
            </div>
          )}
          {googleError && <p className="mp-acct-error">{googleError}</p>}

          <div className="mp-acct-item">
            <span className="mp-acct-item-ico">
              <KeyRound size={16} />
            </span>
            <div className="mp-acct-item-text">
              <span className="mp-acct-item-key">كلمة المرور</span>
              <span className="mp-acct-item-val">{profile.hasPassword ? '••••••••' : 'ما عندك كلمة مرور'}</span>
            </div>
            <button type="button" className="mp-btn is-secondary is-sm" onClick={() => setPwOpen(true)}>
              {profile.hasPassword ? 'تغيير' : 'إنشاء'}
            </button>
          </div>

          <p className="mp-acct-card-foot">
            {profile.googleLocked
              ? 'بريد مالك المنصة محدد من إعدادات الخادم (PLATFORM_OWNER_GOOGLE_EMAIL).'
              : !profile.googleAllowed
              ? 'حسابات فريق الإدارة تدخل برقم الهاتف وكلمة المرور.'
              : 'البريد يتغيّر فقط عن طريق Google حتى نضمن إنه بريدك فعلاً.'}
          </p>
        </div>
      </div>

      {/* Session */}
      <div className="mp-acct-card mp-acct-session">
        <button type="button" className="mp-acct-item is-button is-danger" onClick={onLogout}>
          <span className="mp-acct-item-ico">
            <LogOut size={16} />
          </span>
          <span className="mp-acct-item-key">تسجيل الخروج من هذا الجهاز</span>
        </button>
        {profile.kind === 'partner' && supportHref && (
          <a className="mp-acct-item is-button" href={supportHref} target="_blank" rel="noopener noreferrer">
            <span className="mp-acct-item-ico">
              <Trash2 size={16} />
            </span>
            <span className="mp-acct-item-key">طلب حذف الحساب</span>
            <span className="mp-acct-item-end">
              <MessageCircle size={14} />
              <span>عبر الدعم</span>
            </span>
          </a>
        )}
      </div>
      {profile.createdAt && <p className="mp-acct-foot">تاريخ إنشاء الحساب: {profile.createdAt}</p>}

      {pwOpen && (
        <PasswordModal
          profile={profile}
          onClose={() => setPwOpen(false)}
          onSaved={(p, created) => {
            setProfile(p);
            setPwOpen(false);
            showToast(created ? 'تم إنشاء كلمة المرور' : 'تم تغيير كلمة المرور');
          }}
        />
      )}
    </section>
  );
};

export default AccountSettings;
