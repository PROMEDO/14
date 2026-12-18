/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// Extra platform-wide settings on the admin «الإعدادات» page: contact, Google,
// new accounts and links, subscriptions, and Telegram notices to the admin.
// Everything except the notices lives in settings/site and is auto-saved by
// the Admin page; the notices hold a phone/chat id, so they have their own API.

import React, { useEffect, useState } from 'react';
import { Bell, CalendarClock, Contact, Globe2, Sparkles, UserPlus } from 'lucide-react';
import type { PricingPlan, SiteSettings } from '../../types';
import {
  fetchAdminNoticesConfigApi,
  saveAdminNoticesConfigApi,
  testAdminNoticeApi,
  type AdminNoticesConfig,
} from '../../utils/adminApi';

interface Props {
  editSite: SiteSettings;
  setEditSite: (next: SiteSettings) => void;
  plans: PricingPlan[];
  canEdit: boolean;
  showToast: (msg: string) => void;
  supportPhoneFallback: string;
}

const DEFAULT_WARN_TEXT = 'جدّد الاشتراك حتى يبقى المنيو والطلبات تعمل بدون توقف.';
const DEFAULT_EXPIRED_TEXT = 'هذا المنيو متوقف مؤقتاً. تواصل مع المطعم مباشرة للطلب.';

const iconStyle: React.CSSProperties = { color: 'var(--brand-ink, #34D399)' };
const hintStyle: React.CSSProperties = { fontSize: '12px', opacity: 0.7, fontWeight: 600, margin: 0, lineHeight: 1.6 };
const countStyle = (n: number, max: number): React.CSSProperties => ({
  fontSize: '11px',
  fontWeight: 700,
  opacity: 0.75,
  color: n > max ? '#dc2626' : undefined,
});

const clampInt = (raw: string, min: number, max: number): number | undefined => {
  if (raw.trim() === '') return undefined;
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, n));
};

const Switch: React.FC<{ on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }> = ({
  on,
  disabled,
  onChange,
  label,
}) => (
  <div className="mp-he-switch-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
    <span className="mp-he-switch-label" style={{ fontWeight: 700, fontSize: 13.5 }}>
      {label}
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      className={`ios-switch sm ${on ? 'on' : 'off'}`}
      onClick={() => onChange(!on)}
    >
      <span className="ios-switch-thumb" />
    </button>
  </div>
);

export const AdminPlatformSettings: React.FC<Props> = ({
  editSite,
  setEditSite,
  plans,
  canEdit,
  showToast,
  supportPhoneFallback,
}) => {
  const set = (patch: Partial<SiteSettings>) => setEditSite({ ...editSite, ...patch });
  const rules = editSite.subdomainRules;
  const [reservedText, setReservedText] = useState(() => (rules?.blockedKeywords || []).join('، '));

  // Admin notices (own API, not part of the public site record)
  const [notices, setNotices] = useState<AdminNoticesConfig | null>(null);
  const [noticesBusy, setNoticesBusy] = useState(false);
  const [noticesMsg, setNoticesMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetchAdminNoticesConfigApi()
      .then((r) => {
        if (alive && r.ok && r.config) setNotices(r.config);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const saveNotices = async (next: AdminNoticesConfig) => {
    setNotices(next);
    setNoticesBusy(true);
    try {
      const r = await saveAdminNoticesConfigApi(next);
      if (r.ok && r.config) {
        setNotices(r.config);
        showToast('تم حفظ إشعارات الإدارة');
      } else {
        showToast(r.error || 'تعذر الحفظ');
      }
    } catch {
      showToast('تعذر الحفظ');
    } finally {
      setNoticesBusy(false);
    }
  };

  const testNotices = async () => {
    if (!notices?.target.trim()) {
      setNoticesMsg({ ok: false, text: 'اكتب الرقم أو Chat ID أولاً.' });
      return;
    }
    setNoticesBusy(true);
    setNoticesMsg(null);
    try {
      const r = await testAdminNoticeApi(notices.target.trim());
      setNoticesMsg({ ok: r.ok, text: r.ok ? 'وصلت رسالة التجربة على تيليجرام ✅' : r.message || 'تعذر الإرسال' });
    } catch {
      setNoticesMsg({ ok: false, text: 'تعذر الإرسال' });
    } finally {
      setNoticesBusy(false);
    }
  };

  const seoTitle = editSite.seoTitle || '';
  const seoDesc = editSite.seoDescription || '';
  const previewTitle = seoTitle.trim() || 'Menu Plus — المنيو الإلكتروني الذكي QR وكتالوج واتساب للمطاعم والمتاجر';
  const previewDesc =
    seoDesc.trim() ||
    'أنشئ منيو إلكتروني QR احترافي وكتالوج مبيعات ذكي لمطعمك أو متجرك مع Menu Plus. استقبل طلبات التوصيل والطاولات مباشرة على واتساب بدون أي عمولة.';
  const freePlan = plans.find((p) => Number(p.pr || 0) === 0) || plans[0];

  return (
    <>
      {/* Seasonal home page */}
      <div id="adm-seasonal" className="mp-framed-wrap">
        <div className="mp-framed-title">
          <Sparkles size={15} style={iconStyle} />
          <span>زينة الصفحة الرئيسية</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Switch
            label="تفعيل ثيم رأس السنة على الصفحة الرئيسية 🎄"
            on={Boolean(editSite.homeNewYearTheme)}
            disabled={!canEdit}
            onChange={(v) => set({ homeNewYearTheme: v })}
          />
          <p style={hintStyle}>
            يضيف للصفحة الرئيسية للموقع: ثلج متساقط، أضواء ملونة، وشريط «Merry Christmas &amp; Happy New Year» مع عداد لرأس السنة. طفّيه من هنا بعد انتهاء المناسبة.
          </p>
        </div>
      </div>

      {/* Platform & contact */}
      <div id="adm-contact" className="mp-framed-wrap">
        <div className="mp-framed-title">
          <Contact size={15} style={iconStyle} />
          <span>بيانات المنصة والتواصل</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="g2" style={{ gap: '10px' }}>
            <label className="f" style={{ margin: 0 }}>
              اسم المنصة
              <input
                disabled={!canEdit}
                value={editSite.name || ''}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="منيو بلس"
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              إيميل الدعم
              <input
                dir="ltr"
                type="email"
                disabled={!canEdit}
                value={editSite.em || ''}
                onChange={(e) => set({ em: e.target.value })}
                placeholder="support@menuplus.io"
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              واتساب الدعم
              <input
                dir="ltr"
                disabled={!canEdit}
                value={editSite.supportWhatsapp ?? editSite.wa ?? supportPhoneFallback}
                onChange={(e) => set({ supportWhatsapp: e.target.value, wa: e.target.value })}
                placeholder="07xxxxxxxxx"
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              رابط انستغرام
              <input
                dir="ltr"
                disabled={!canEdit}
                value={editSite.instagramUrl || ''}
                onChange={(e) => set({ instagramUrl: e.target.value })}
                placeholder="https://instagram.com/..."
              />
            </label>
          </div>
          <p style={hintStyle}>الإيميل والانستغرام يطلعون بأسفل الصفحة الرئيسية، وكلهم يطلعون بمعلومات الموقع عند Google.</p>
        </div>
      </div>

      {/* Google */}
      <div id="adm-seo" className="mp-framed-wrap">
        <div className="mp-framed-title">
          <Globe2 size={15} style={iconStyle} />
          <span>الظهور في Google</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label className="f" style={{ margin: 0 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>عنوان الصفحة الرئيسية</span>
              <span style={countStyle(seoTitle.length, 65)}>{seoTitle.length}/65</span>
            </span>
            <input
              disabled={!canEdit}
              value={seoTitle}
              maxLength={140}
              onChange={(e) => set({ seoTitle: e.target.value })}
              placeholder="اتركه فارغ حتى يبقى العنوان الحالي"
            />
          </label>
          <label className="f" style={{ margin: 0 }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span>وصف الموقع</span>
              <span style={countStyle(seoDesc.length, 160)}>{seoDesc.length}/160</span>
            </span>
            <textarea
              disabled={!canEdit}
              rows={3}
              value={seoDesc}
              maxLength={320}
              onChange={(e) => set({ seoDescription: e.target.value })}
              placeholder="اتركه فارغ حتى يبقى الوصف الحالي"
            />
          </label>
          <label className="f" style={{ margin: 0 }}>
            صورة المشاركة (واتساب والسوشل)
            <input
              dir="ltr"
              disabled={!canEdit}
              value={editSite.seoImage || ''}
              onChange={(e) => set({ seoImage: e.target.value })}
              placeholder="https://... أو /assets/..."
            />
          </label>
          <div
            aria-label="معاينة نتيجة Google"
            style={{
              border: '1px solid var(--line, #e5e7eb)',
              borderRadius: 14,
              padding: '12px 14px',
              background: 'var(--card, #fff)',
            }}
          >
            <div style={{ fontSize: 12, opacity: 0.65, direction: 'ltr', textAlign: 'right' }}>menuplus.io</div>
            <div style={{ color: '#1a0dab', fontSize: 17, fontWeight: 700, lineHeight: 1.4, margin: '2px 0' }}>
              {previewTitle.length > 65 ? `${previewTitle.slice(0, 63)}…` : previewTitle}
            </div>
            <div style={{ fontSize: 13, opacity: 0.8, lineHeight: 1.6 }}>
              {previewDesc.length > 160 ? `${previewDesc.slice(0, 158)}…` : previewDesc}
            </div>
          </div>
          <p style={hintStyle}>
            هذا شكل تقريبي. Google يحدّث النتيجة بعد ما يزور الموقع من جديد، وممكن ياخذ أيام.
          </p>
        </div>
      </div>

      {/* New accounts & links */}
      <div id="adm-accounts" className="mp-framed-wrap">
        <div className="mp-framed-title">
          <UserPlus size={15} style={iconStyle} />
          <span>الحسابات الجديدة والروابط</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="g2" style={{ gap: '10px' }}>
            <label className="f" style={{ margin: 0 }}>
              باقة الحساب الجديد
              <select
                disabled={!canEdit}
                value={editSite.newAccountPlanId || ''}
                onChange={(e) => set({ newAccountPlanId: e.target.value || undefined })}
              >
                <option value="">تلقائي ({freePlan?.n || 'الباقة المجانية'})</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.n}
                  </option>
                ))}
              </select>
            </label>
            <label className="f" style={{ margin: 0 }}>
              مدة التجربة (أيام)
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={365}
                disabled={!canEdit}
                value={editSite.newAccountTrialDays ?? ''}
                onChange={(e) => set({ newAccountTrialDays: clampInt(e.target.value, 1, 365) })}
                placeholder="14"
              />
            </label>
          </div>
          <label className="f" style={{ margin: 0 }}>
            أسماء محجوزة للروابط
            <textarea
              dir="ltr"
              rows={3}
              disabled={!canEdit}
              value={reservedText}
              onChange={(e) => {
                setReservedText(e.target.value);
                const list = Array.from(
                  new Set(
                    e.target.value
                      .split(/[,،\s]+/)
                      .map((k) => k.trim().toLowerCase().replace(/[^a-z0-9-]/g, ''))
                      .filter(Boolean)
                  )
                ).slice(0, 300);
                if (rules) set({ subdomainRules: { ...rules, blockedKeywords: list } });
              }}
              placeholder="admin, shop, menu"
            />
          </label>
          <label className="f" style={{ margin: 0, maxWidth: 260 }}>
            أقل طول لاسم الرابط (حروف)
            <input
              type="number"
              inputMode="numeric"
              min={2}
              max={20}
              disabled={!canEdit || !rules}
              value={rules?.minLength ?? ''}
              onChange={(e) => {
                if (!rules) return;
                const v = clampInt(e.target.value, 2, 20);
                const next = { ...rules };
                if (v === undefined) delete next.minLength;
                else next.minLength = v;
                set({ subdomainRules: next });
              }}
              placeholder="3"
            />
          </label>
          <p style={hintStyle}>
            الإعدادات هنا تخص الحسابات اللي تسجّل بنفسها من الموقع. الأسماء المحجوزة وأقل طول تنطبق على الروابط الجديدة
            فقط، والروابط الموجودة تبقى تشتغل.
          </p>
        </div>
      </div>

      {/* Subscriptions */}
      <div id="adm-subscriptions" className="mp-framed-wrap">
        <div className="mp-framed-title">
          <CalendarClock size={15} style={iconStyle} />
          <span>الاشتراكات</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="g2" style={{ gap: '10px' }}>
            <label className="f" style={{ margin: 0 }}>
              التنبيه قبل الانتهاء بـ (أيام)
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={30}
                disabled={!canEdit}
                value={editSite.expiryWarnDays ?? ''}
                onChange={(e) => set({ expiryWarnDays: clampInt(e.target.value, 0, 30) })}
                placeholder="3"
              />
            </label>
            <label className="f" style={{ margin: 0 }}>
              أيام السماح بعد الانتهاء
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={60}
                disabled={!canEdit}
                value={editSite.expiryGraceDays ?? ''}
                onChange={(e) => set({ expiryGraceDays: clampInt(e.target.value, 0, 60) })}
                placeholder="0"
              />
            </label>
          </div>
          <label className="f" style={{ margin: 0 }}>
            نص التنبيه لصاحب المطعم
            <input
              disabled={!canEdit}
              value={editSite.expiryWarnText || ''}
              maxLength={200}
              onChange={(e) => set({ expiryWarnText: e.target.value })}
              placeholder={DEFAULT_WARN_TEXT}
            />
          </label>
          <Switch
            label="إيقاف المنيو على الرابط العادي أيضاً (menuplus.io/الاسم)"
            on={editSite.expiredMenuClose === true}
            disabled={!canEdit}
            onChange={(v) => set({ expiredMenuClose: v })}
          />
          <label className="f" style={{ margin: 0 }}>
            الرسالة اللي يشوفها الزبون لما يتوقف المنيو
            <textarea
              rows={2}
              disabled={!canEdit}
              value={editSite.expiredMenuMessage || ''}
              maxLength={300}
              onChange={(e) => set({ expiredMenuMessage: e.target.value })}
              placeholder={DEFAULT_EXPIRED_TEXT}
            />
          </label>
          <p style={hintStyle}>
            التنبيه يطلع لصاحب المطعم بالصفحة الرئيسية للوحته، ويوصله إشعار على جهازه إذا مفعّل الإشعارات. بعد تاريخ الانتهاء
            وأيام السماح، المنيو يتوقف على الرابط الخاص (الاسم.menuplus.io). على الرابط العادي يتوقف بس إذا شغّلت المفتاح
            أعلاه، وانتبه: هذا يوقف كل حساب انتهت تجربته. صاحب المطعم يبقى يشوف منيوه.
          </p>
        </div>
      </div>

      {/* Admin notices */}
      <div id="adm-admin-notices" className="mp-framed-wrap">
        <div className="mp-framed-title">
          <Bell size={15} style={iconStyle} />
          <span>إشعارات الإدارة</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!notices ? (
            <p style={hintStyle}>جارٍ التحميل...</p>
          ) : (
            <>
              <Switch
                label="إرسال إشعارات للإدارة على تيليجرام"
                on={notices.enabled}
                disabled={!canEdit || noticesBusy}
                onChange={(v) => void saveNotices({ ...notices, enabled: v })}
              />
              <label className="f" style={{ margin: 0 }}>
                رقمك المربوط ببوت تيليجرام أو Chat ID
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    dir="ltr"
                    style={{ flex: 1, minWidth: 0 }}
                    disabled={!canEdit}
                    value={notices.target}
                    onChange={(e) => setNotices({ ...notices, target: e.target.value })}
                    onBlur={() => void saveNotices(notices)}
                    placeholder="07xxxxxxxxx"
                  />
                  <button
                    type="button"
                    className="btn s"
                    disabled={!canEdit || noticesBusy}
                    onClick={() => void testNotices()}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    إرسال تجربة
                  </button>
                </div>
              </label>
              {noticesMsg && (
                <p style={{ ...hintStyle, opacity: 1, color: noticesMsg.ok ? '#059669' : '#dc2626' }}>{noticesMsg.text}</p>
              )}
              <Switch
                label="لما يسجّل مطعم جديد"
                on={notices.onSignup}
                disabled={!canEdit || noticesBusy || !notices.enabled}
                onChange={(v) => void saveNotices({ ...notices, onSignup: v })}
              />
              <Switch
                label="لما ينتهي اشتراك مطعم"
                on={notices.onExpired}
                disabled={!canEdit || noticesBusy || !notices.enabled}
                onChange={(v) => void saveNotices({ ...notices, onExpired: v })}
              />
              <p style={hintStyle}>
                الرقم لازم يكون مربوط ببوت تيليجرام مال المنصة (نفس بوت الطلبات). هذا الرقم ما يطلع لأي أحد.
              </p>
            </>
          )}
        </div>
      </div>
    </>
  );
};
