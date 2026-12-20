/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * «النسخ الاحتياطي» tab of the admin database page: daily copy settings, the file list
 * (download / restore / delete), «نسخة هسه», and uploading a copy (e.g. the one sent to Telegram).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDriveDownload,
  Loader2,
  RotateCcw,
  Send,
  ShieldAlert,
  Store,
  Trash2,
  Upload,
  Link2,
  MessageCircle,
  X,
} from 'lucide-react';
import {
  type BackupConfig,
  type BackupFileInfo,
  type BackupRestaurantEntry,
  type BackupStatusResponse,
  backupDownloadUrl,
  createBackupTelegramLinkApi,
  sendBackupTelegramTestApi,
  deleteBackupApi,
  fetchBackupRestaurantsApi,
  fetchBackupsApi,
  restoreBackupApi,
  runBackupApi,
  saveBackupConfigApi,
  uploadBackupApi,
} from '../../utils/adminApi';
import { dashModalMotion, dashSectionMotion } from '../../utils/dashboardMotion';

const KIND_LABEL: Record<BackupFileInfo['kind'], string> = {
  auto: 'تلقائية',
  manual: 'يدوية',
  'pre-restore': 'قبل الاسترجاع',
  upload: 'مرفوعة',
};

const TELEGRAM_LABEL: Record<string, string> = {
  sent: 'انرسلت على تيليجرام ✓',
  skipped: 'بدون إرسال لتيليجرام',
  failed: 'فشل الإرسال لتيليجرام',
  too_big: 'أكبر من حد تيليجرام (50MB)',
  no_target: 'ماكو رقم تيليجرام للإرسال',
};

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fmtDate(ms: number): string {
  try {
    return new Date(ms).toLocaleString('ar-IQ', {
      timeZone: 'Asia/Baghdad',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function hourLabel(h: number): string {
  const suffix = h < 12 ? 'صباحاً' : 'مساءً';
  const v = h % 12 === 0 ? 12 : h % 12;
  return `${v}:00 ${suffix}`;
}

const SwitchRow: React.FC<{ label: string; hint?: React.ReactNode; on: boolean; disabled?: boolean; onChange: (v: boolean) => void }> = ({
  label,
  hint,
  on,
  disabled,
  onChange,
}) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ fontWeight: 800, fontSize: 13.5 }}>{label}</span>
      {hint && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{hint}</span>}
    </div>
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

type RestoreTarget = { file: BackupFileInfo; mode: 'full' | 'restaurant' };

export const DbBackupsPanel: React.FC<{ showToast: (msg: string, isError?: boolean) => void }> = ({ showToast }) => {
  const prefersReducedMotion = useReducedMotion();
  const [data, setData] = useState<BackupStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [savingCfg, setSavingCfg] = useState(false);
  const [targetDraft, setTargetDraft] = useState('');
  const [uploading, setUploading] = useState(false);
  const [linking, setLinking] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const linkPollRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [restore, setRestore] = useState<RestoreTarget | null>(null);
  const [restoreRests, setRestoreRests] = useState<BackupRestaurantEntry[] | null>(null);
  const [restoreRid, setRestoreRid] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [restoreDone, setRestoreDone] = useState<{ safetyCopy: string; restored: number; removed: number } | null>(null);
  const [deleting, setDeleting] = useState<BackupFileInfo | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchBackupsApi();
      setData(res);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل النسخ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveConfig = async (patch: Partial<BackupConfig>) => {
    if (!data) return;
    const next = { ...data.config, ...patch };
    setData({ ...data, config: next });
    setSavingCfg(true);
    try {
      const res = await saveBackupConfigApi(next);
      setData((d) => (d ? { ...d, config: res.config, target: res.target } : d));
      showToast('تم حفظ التغيرات');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر الحفظ', true);
      void load(true);
    } finally {
      setSavingCfg(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const res = await runBackupApi(Boolean(data?.config.sendTelegram));
      const tg =
        res.telegram && res.telegram !== 'skipped'
          ? ` — ${TELEGRAM_LABEL[res.telegram] || ''}${res.telegramError ? `: ${res.telegramError}` : ''}`
          : '';
      showToast(`تم إنشاء النسخة (${fmtSize(res.file.size)})${tg}`, res.telegram === 'failed');
      await load(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'فشل إنشاء النسخة', true);
    } finally {
      setRunning(false);
    }
  };

  const onUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadBackupApi(file);
      showToast(`تم رفع النسخة: ${res.file.summary.restaurants} مطعم، ${res.file.summary.orders} طلب`);
      await load(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الملف', true);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  useEffect(
    () => () => {
      if (linkPollRef.current) window.clearInterval(linkPollRef.current);
    },
    []
  );

  const linkTelegram = async () => {
    // open the tab synchronously so phone browsers do not block it
    const win = window.open('about:blank', '_blank');
    setLinking(true);
    try {
      const { url } = await createBackupTelegramLinkApi();
      if (win) win.location.href = url;
      else window.location.href = url;
      const startedAt = Date.now();
      if (linkPollRef.current) window.clearInterval(linkPollRef.current);
      linkPollRef.current = window.setInterval(async () => {
        try {
          const res = await fetchBackupsApi();
          if (res.config.linkedChatId && (res.config.linkedAt || 0) >= startedAt - 5000) {
            setData(res);
            setLinking(false);
            showToast('تم ربط تيليجرامك ✓');
            if (linkPollRef.current) window.clearInterval(linkPollRef.current);
            linkPollRef.current = null;
          }
        } catch {
          /* keep waiting */
        }
        if (Date.now() - startedAt > 5 * 60_000) {
          setLinking(false);
          if (linkPollRef.current) window.clearInterval(linkPollRef.current);
          linkPollRef.current = null;
        }
      }, 3000);
    } catch (err) {
      if (win) win.close();
      setLinking(false);
      showToast(err instanceof Error ? err.message : 'تعذر إنشاء رابط الربط', true);
    }
  };

  const testTelegram = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await sendBackupTelegramTestApi();
      setTestResult({ ok: true, message: res.message });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'فشل الإرسال' });
    } finally {
      setTesting(false);
    }
  };

  const openRestore = async (file: BackupFileInfo, mode: 'full' | 'restaurant') => {
    setRestore({ file, mode });
    setRestoreConfirm('');
    setRestoreError('');
    setRestoreDone(null);
    setRestoreRid('');
    setRestoreRests(null);
    if (mode === 'restaurant') {
      try {
        const res = await fetchBackupRestaurantsApi(file.name);
        setRestoreRests(res.restaurants);
      } catch (err) {
        setRestoreError(err instanceof Error ? err.message : 'تعذر قراءة النسخة');
        setRestoreRests([]);
      }
    }
  };

  const doRestore = async () => {
    if (!restore) return;
    setRestoreBusy(true);
    setRestoreError('');
    try {
      const res = await restoreBackupApi({
        name: restore.file.name,
        mode: restore.mode,
        rid: restore.mode === 'restaurant' ? restoreRid : undefined,
        confirm: restoreConfirm.trim(),
      });
      setRestoreDone(res);
      showToast('تم الاسترجاع بنجاح');
      void load(true);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'تعذر الاسترجاع');
    } finally {
      setRestoreBusy(false);
    }
  };

  const doDelete = async () => {
    if (!deleting) return;
    try {
      await deleteBackupApi(deleting.name);
      showToast('تم حذف النسخة');
      setDeleting(null);
      void load(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر الحذف', true);
    }
  };

  if (loading && !data) {
    return (
      <div className="mp-framed-box" style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center', padding: 30 }}>
        <Loader2 size={16} className="animate-spin" />
        <span>جاري التحميل...</span>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="mp-framed-box" style={{ color: '#ef4444', display: 'flex', gap: 8, alignItems: 'center' }}>
        <AlertTriangle size={16} />
        <span>{error || 'تعذر تحميل النسخ'}</span>
      </div>
    );
  }

  const { config, state, files, durable, target } = data;
  const masked = <bdi dir="ltr">{target.masked}</bdi>;
  const targetText: React.ReactNode =
    target.source === 'linked' ? (
      <>تيليجرامك المربوط ({masked})</>
    ) : target.source === 'backup' ? (
      <>الرقم المحدد هنا ({masked})</>
    ) : target.source === 'notices' ? (
      <>رقم تنبيهات الإدارة ({masked})</>
    ) : target.source === 'owner' ? (
      <>رقم مدير المنصة ({masked})</>
    ) : (
      'ماكو رقم — اكتب رقمك المربوط بالبوت'
    );
  const restoreRest = restoreRests?.find((r) => r.rid === restoreRid);
  const canRestore =
    restoreConfirm.trim() === 'استرجاع' && (restore?.mode === 'full' || Boolean(restoreRid)) && !restoreBusy;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }} className="mp-backups">
      {/* Status + actions */}
      <motion.div className="mp-framed-wrap" {...dashSectionMotion(prefersReducedMotion, 0, true)}>
        <div className="mp-framed-title">
          <HardDriveDownload size={15} />
          <span>آخر نسخة</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {state.lastAt ? (
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
              {state.lastOk ? (
                <CheckCircle2 size={20} style={{ color: '#10b981', flexShrink: 0 }} />
              ) : (
                <AlertTriangle size={20} style={{ color: '#ef4444', flexShrink: 0 }} />
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontWeight: 800 }}>
                  {state.lastOk ? 'نجحت' : 'فشلت'} — {fmtDate(state.lastAt)}
                </span>
                <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                  {state.lastOk
                    ? `${state.lastSize ? fmtSize(state.lastSize) : ''}${state.lastTelegram ? ` · ${TELEGRAM_LABEL[state.lastTelegram] || ''}` : ''}${
                        state.lastTelegram === 'failed' && state.lastTelegramError ? ` — ${state.lastTelegramError}` : ''
                      }`
                    : state.lastError}
                </span>
              </div>
            </div>
          ) : (
            <span style={{ color: 'var(--muted)', fontSize: 13 }}>ما انسوت أي نسخة بعد.</span>
          )}
          {!durable && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#f59e0b', fontSize: 12.5, fontWeight: 700 }}>
              <AlertTriangle size={15} />
              <span>مجلد النسخ داخل نسخة التطبيق وينمسح مع كل تحديث — اعتمد على نسخة تيليجرام.</span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn p" onClick={() => void runNow()} disabled={running}>
              {running ? <Loader2 size={15} className="animate-spin" /> : <HardDriveDownload size={15} />}
              <span>{running ? 'جاري النسخ...' : 'نسخة هسه'}</span>
            </button>
            <button type="button" className="btn" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
              <span>رفع نسخة</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".gz,.json,application/gzip,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void onUpload(e.target.files?.[0])}
            />
          </div>
        </div>
      </motion.div>

      {/* Settings */}
      <motion.div className="mp-framed-wrap" {...dashSectionMotion(prefersReducedMotion, 0.03, true)}>
        <div className="mp-framed-title">
          <Send size={15} />
          <span>النسخ اليومي</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <SwitchRow
            label="نسخة تلقائية كل يوم"
            hint={`بعد الساعة ${hourLabel(config.hour)} بتوقيت بغداد`}
            on={config.enabled}
            disabled={savingCfg}
            onChange={(v) => void saveConfig({ enabled: v })}
          />
          <SwitchRow
            label="إرسال النسخة على تيليجرام"
            hint={<>تنرسل إلى: {targetText}</>}
            on={config.sendTelegram}
            disabled={savingCfg}
            onChange={(v) => void saveConfig({ sendTelegram: v })}
          />
          <div className="mp-backup-tg">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn s p" onClick={() => void linkTelegram()} disabled={linking}>
                {linking ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
                <span>{linking ? 'بانتظار ضغط Start بالبوت...' : config.linkedChatId ? 'إعادة ربط تيليجرامي' : 'ربط تيليجرامي'}</span>
              </button>
              <button type="button" className="btn s" onClick={() => void testTelegram()} disabled={testing}>
                {testing ? <Loader2 size={14} className="animate-spin" /> : <MessageCircle size={14} />}
                <span>إرسال تجربة</span>
              </button>
              {config.linkedChatId && (
                <button type="button" className="btn s" disabled={savingCfg} onClick={() => void saveConfig({ unlinkTelegram: true } as Partial<BackupConfig>)}>
                  فك الربط
                </button>
              )}
            </div>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {config.linkedChatId
                ? 'النسخ تروح لتيليجرامك المربوط مباشرة.'
                : 'اضغط «ربط تيليجرامي» ← ينفتح البوت ← اضغط Start، وتنربط مباشرة بدون رقم.'}
            </span>
            {testResult && (
              <span style={{ fontSize: 12.5, fontWeight: 700, color: testResult.ok ? '#10b981' : '#ef4444' }}>{testResult.message}</span>
            )}
          </div>
          <div className="g2" style={{ gap: 10 }}>
            <label className="f" style={{ margin: 0 }}>
              وقت النسخ
              <select
                className="inp"
                value={config.hour}
                disabled={savingCfg}
                onChange={(e) => void saveConfig({ hour: Number(e.target.value) })}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {hourLabel(h)}
                  </option>
                ))}
              </select>
            </label>
            <label className="f" style={{ margin: 0 }}>
              عدد النسخ المحفوظة
              <select
                className="inp"
                value={config.keep}
                disabled={savingCfg}
                onChange={(e) => void saveConfig({ keep: Number(e.target.value) })}
              >
                {[7, 14, 30, 60].map((n) => (
                  <option key={n} value={n}>
                    آخر {n} نسخة
                  </option>
                ))}
              </select>
            </label>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveConfig({ target: targetDraft.trim() });
              setTargetDraft('');
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <span style={{ fontWeight: 700, fontSize: 13 }}>رقم آخر للإرسال (اختياري)</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input
                className="inp"
                inputMode="tel"
                dir="ltr"
                value={targetDraft}
                onChange={(e) => setTargetDraft(e.target.value)}
                placeholder="رقم مربوط بالبوت أو Chat ID"
                style={{ flex: '1 1 200px' }}
              />
              <button type="submit" className="btn s p" disabled={savingCfg || !targetDraft.trim()}>
                حفظ
              </button>
              {config.target && (
                <button type="button" className="btn s" disabled={savingCfg} onClick={() => void saveConfig({ target: '' })}>
                  رجوع للرقم الافتراضي
                </button>
              )}
            </div>
          </form>
        </div>
      </motion.div>

      {/* Files */}
      <motion.div className="mp-framed-wrap" {...dashSectionMotion(prefersReducedMotion, 0.06, true)}>
        <div className="mp-framed-title">
          <Download size={15} />
          <span>النسخ المحفوظة ({files.length})</span>
        </div>
        <div className="mp-framed-box" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {files.length === 0 && <span style={{ color: 'var(--muted)', fontSize: 13 }}>ماكو نسخ محفوظة.</span>}
          {files.map((f) => (
            <div key={f.name} className="mp-backup-row">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <span style={{ fontWeight: 800, fontSize: 13.5 }}>{fmtDate(f.at)}</span>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {KIND_LABEL[f.kind]} · {fmtSize(f.size)}
                </span>
              </div>
              <div className="mp-backup-actions">
                <a className="btn s" href={backupDownloadUrl(f.name)} download={f.name} aria-label="تنزيل" title="تنزيل">
                  <Download size={14} />
                </a>
                <button type="button" className="btn s" onClick={() => void openRestore(f, 'restaurant')} title="استرجاع مطعم واحد" aria-label="استرجاع مطعم واحد">
                  <Store size={14} />
                </button>
                <button type="button" className="btn s" onClick={() => void openRestore(f, 'full')} title="استرجاع كامل" aria-label="استرجاع كامل">
                  <RotateCcw size={14} />
                </button>
                <button type="button" className="btn s" onClick={() => setDeleting(f)} title="حذف" aria-label="حذف" style={{ color: '#ef4444' }}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </motion.div>

      {/* Restore dialog */}
      {restore &&
        createPortal(
          <div className="mp-act-backdrop" onClick={() => !restoreBusy && setRestore(null)}>
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: 460, width: '94%', padding: 20, display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '88vh', overflowY: 'auto' }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: restore.mode === 'full' ? '#ef4444' : undefined }}>
                  {restore.mode === 'full' ? <ShieldAlert size={18} /> : <Store size={18} />}
                  <span>{restore.mode === 'full' ? 'استرجاع كامل للمنصة' : 'استرجاع مطعم واحد'}</span>
                </div>
                <button type="button" className="btn s" aria-label="إغلاق" data-mp-close onClick={() => !restoreBusy && setRestore(null)}>
                  <X size={15} />
                </button>
              </div>
              <span style={{ fontSize: 13, color: 'var(--muted)' }}>النسخة: {fmtDate(restore.file.at)}</span>

              {restoreDone ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#10b981', fontWeight: 800 }}>
                    <CheckCircle2 size={18} />
                    <span>تم الاسترجاع</span>
                  </div>
                  <span style={{ fontSize: 13 }}>
                    رجعت {restoreDone.restored} سجل{restoreDone.removed ? ` وانحذف ${restoreDone.removed} سجل ما كان موجود بالنسخة` : ''}.
                  </span>
                  <span style={{ fontSize: 12.5, color: 'var(--muted)' }}>
                    انحفظت نسخة «قبل الاسترجاع» بالقائمة، إذا تريد ترجع للوضع السابق.
                  </span>
                  <button type="button" className="btn p" onClick={() => setRestore(null)}>
                    تمام
                  </button>
                </div>
              ) : (
                <>
                  {restore.mode === 'full' ? (
                    <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                      كل بيانات المنصة (المطاعم، المنيوهات، الطلبات، الحسابات، الإعدادات) ترجع مثل ما چانت وقت هاي النسخة.
                      أي شي انضاف بعدها راح ينحذف. قبل الاسترجاع تنحفظ نسخة من الوضع الحالي.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                        بيانات المطعم وفروعه وأقسامه وأصنافه ترجع مثل النسخة. الطلبات وباقي المطاعم ما تتأثر.
                      </div>
                      {restoreRests === null ? (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <Loader2 size={14} className="animate-spin" />
                          <span>جاري قراءة النسخة...</span>
                        </div>
                      ) : (
                        <select className="inp" value={restoreRid} onChange={(e) => setRestoreRid(e.target.value)}>
                          <option value="">اختر المطعم...</option>
                          {restoreRests.map((r) => (
                            <option key={r.rid} value={r.rid}>
                              {r.name}
                              {r.slug ? ` (${r.slug})` : ''} — {r.items} صنف{r.branches ? ` · ${r.branches} فرع` : ''}
                              {r.existsNow ? '' : ' · محذوف حالياً'}
                            </option>
                          ))}
                        </select>
                      )}
                      {restoreRest && !restoreRest.existsNow && (
                        <span style={{ fontSize: 12.5, color: '#10b981', fontWeight: 700 }}>هذا المطعم محذوف حالياً وراح يرجع.</span>
                      )}
                    </div>
                  )}
                  <label className="f" style={{ margin: 0 }}>
                    للتأكيد اكتب «استرجاع»
                    <input className="inp" value={restoreConfirm} onChange={(e) => setRestoreConfirm(e.target.value)} placeholder="استرجاع" />
                  </label>
                  {restoreError && (
                    <div style={{ color: '#ef4444', fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}>
                      <AlertTriangle size={14} />
                      <span>{restoreError}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn p"
                      disabled={!canRestore}
                      onClick={() => void doRestore()}
                      style={restore.mode === 'full' ? { background: '#ef4444', borderColor: '#ef4444' } : undefined}
                    >
                      {restoreBusy ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                      <span>{restoreBusy ? 'جاري الاسترجاع...' : 'استرجاع'}</span>
                    </button>
                    <button type="button" className="btn" disabled={restoreBusy} onClick={() => setRestore(null)}>
                      إلغاء
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          </div>,
          document.body
        )}

      {/* Delete dialog */}
      {deleting &&
        createPortal(
          <div className="mp-act-backdrop" onClick={() => setDeleting(null)}>
            <motion.div
              className="mp-modal-card"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
              role="dialog"
              aria-modal="true"
              style={{ maxWidth: 400, width: '92%', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}
              {...dashModalMotion(prefersReducedMotion)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#ef4444' }}>
                <Trash2 size={18} />
                <span>حذف النسخة؟</span>
              </div>
              <span style={{ fontSize: 13 }}>
                نسخة {fmtDate(deleting.at)} تنحذف من السيرفر نهائياً. النسخة اللي انرسلت على تيليجرام تبقى.
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn p" style={{ background: '#ef4444', borderColor: '#ef4444' }} onClick={() => void doDelete()}>
                  حذف
                </button>
                <button type="button" className="btn" data-mp-close aria-label="إغلاق" onClick={() => setDeleting(null)}>
                  إلغاء
                </button>
              </div>
            </motion.div>
          </div>,
          document.body
        )}
    </div>
  );
};
