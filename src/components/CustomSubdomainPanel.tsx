/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Custom subdomain picker (`<name>.menuplus.io`).
 * - owner mode: dashboard → Settings (business plan only, server enforces it too)
 * - admin mode: admin → accounts → «اتخذ إجراء» → «إنشاء سب دومين»
 * The menu's existing path link (menuplus.io/<slug>) is never changed.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, Loader2, Lock, RefreshCw, Trash2, X } from 'lucide-react';
import {
  checkCustomSubdomainApi,
  fetchAdminSubdomainApi,
  fetchDashboardSubdomainApi,
  recheckDashboardSubdomainApi,
  removeAdminSubdomainApi,
  retryAdminSubdomainApi,
  saveAdminSubdomainApi,
  saveDashboardSubdomainApi,
  type CustomSubdomainState,
} from '../utils/adminApi';

const MIN_LEN = 2;
const MAX_LEN = 30;

type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'available'; message: string }
  | { kind: 'unavailable'; message: string };

interface Props {
  mode: 'owner' | 'admin';
  rid: string;
  baseDomain: string;
  onUpgrade?: () => void;
  onChanged?: (state: CustomSubdomainState) => void;
  notify?: (msg: string) => void;
}

export function cleanSubdomainInput(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/^-+/, '')
    .replace(/-{2,}/g, '-')
    .slice(0, MAX_LEN);
}

export const CustomSubdomainPanel: React.FC<Props> = ({ mode, rid, baseDomain, onUpgrade, onChanged, notify }) => {
  const [state, setState] = useState<CustomSubdomainState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState('');
  const [check, setCheck] = useState<CheckState>({ kind: 'idle' });
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const checkSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const domain = state?.baseDomain || baseDomain;
  const allowed = mode === 'admin' || state?.allowed === true;
  const current = state?.subdomain || '';
  const status = state?.status || '';
  const isActive = Boolean(current) && status === 'active';

  const load = useCallback(async () => {
    if (!rid) return;
    try {
      const next = mode === 'admin' ? await fetchAdminSubdomainApi(rid) : await fetchDashboardSubdomainApi(rid);
      setState(next);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'تعذر تحميل بيانات السب دومين');
    }
  }, [mode, rid]);

  useEffect(() => {
    setState(null);
    setDraft('');
    setCheck({ kind: 'idle' });
    setSaveError('');
    setConfirmRemove(false);
    void load();
  }, [load]);

  // While the subdomain is being set up, refresh its status quietly.
  useEffect(() => {
    if (!current || isActive) return undefined;
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [current, isActive, load]);

  // Live availability check (debounced)
  useEffect(() => {
    abortRef.current?.abort();
    const value = draft;
    if (!value) {
      setCheck({ kind: 'idle' });
      return undefined;
    }
    if (value.length < MIN_LEN) {
      setCheck({ kind: 'unavailable', message: `الحد الأدنى ${MIN_LEN === 2 ? 'حرفان' : `${MIN_LEN} أحرف`}.` });
      return undefined;
    }
    if (value.endsWith('-')) {
      setCheck({ kind: 'unavailable', message: 'لا يمكن أن ينتهي الاسم بشرطة (-).' });
      return undefined;
    }
    if (value === current) {
      setCheck({ kind: 'unavailable', message: 'هذا هو السب دومين الحالي لمنيوك.' });
      return undefined;
    }
    setCheck({ kind: 'checking' });
    const seq = ++checkSeq.current;
    const controller = new AbortController();
    abortRef.current = controller;
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkCustomSubdomainApi(value, rid, controller.signal);
        if (seq !== checkSeq.current) return;
        if (res.ok && res.available) {
          setCheck({ kind: 'available', message: 'متاح!' });
        } else {
          setCheck({ kind: 'unavailable', message: res.message || 'غير متاح.' });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || seq !== checkSeq.current) return;
        setCheck({ kind: 'unavailable', message: 'تعذر التحقق الآن، حاول مجدداً.' });
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [draft, rid, current]);

  const applyState = (next: CustomSubdomainState) => {
    setState((prev) => ({ ...(prev || next), ...next, allowed: prev?.allowed ?? next.allowed }));
    onChanged?.(next);
  };

  const handleSave = async () => {
    if (check.kind !== 'available' || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const next =
        mode === 'admin' ? await saveAdminSubdomainApi(rid, draft) : await saveDashboardSubdomainApi(rid, draft);
      applyState(next);
      setDraft('');
      setCheck({ kind: 'idle' });
      notify?.('تم حفظ السب دومين، جاري تفعيله');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'تعذر حفظ السب دومين');
    } finally {
      setSaving(false);
    }
  };

  const handleRecheck = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = mode === 'admin' ? await retryAdminSubdomainApi(rid) : await recheckDashboardSubdomainApi(rid);
      applyState(next);
      if (next.status === 'active') notify?.('السب دومين مفعّل ويعمل');
    } catch (err) {
      notify?.(err instanceof Error ? err.message : 'تعذر التحقق الآن');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await removeAdminSubdomainApi(rid);
      applyState(next);
      setConfirmRemove(false);
      notify?.('تم حذف السب دومين، والرابط الأساسي باقٍ كما هو');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'تعذر حذف السب دومين');
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify?.('تم نسخ الرابط');
    } catch {
      /* clipboard unavailable */
    }
  };

  if (loadError && !state) {
    return (
      <div className="mp-set2-alert warn" role="alert">
        <span style={{ fontSize: '12.5px', fontWeight: 700 }}>{loadError}</span>
        <button type="button" className="btn s" onClick={() => void load()}>
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!state) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--muted)', fontSize: '12.5px' }}>
        <Loader2 size={15} className="animate-spin" /> جاري التحميل...
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="mp-set2-alert warn">
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 220px' }}>
          <Lock size={18} style={{ color: '#f59e0b', flexShrink: 0 }} />
          <div>
            <div style={{ fontWeight: 800, fontSize: '13px', color: 'var(--ink)' }}>
              سب دومين خاص باسمك مثل <span dir="ltr">yourname.{domain}</span>
            </div>
            <div style={{ fontSize: '11.5px', color: 'var(--muted)', marginTop: '2px' }}>
              متاح في باقة الأعمال الشاملة.
            </div>
          </div>
        </div>
        {onUpgrade && (
          <button type="button" onClick={onUpgrade} className="btn p s" style={{ fontWeight: 800 }}>
            ترقية الباقة
          </button>
        )}
      </div>
    );
  }

  // Owner sees «قيد التفعيل» for every not-yet-active state; admin sees the detail.
  const statusLabel = isActive
    ? 'مفعّل'
    : mode === 'admin' && status === 'failed'
    ? 'فشل التفعيل'
    : mode === 'admin' && status === 'pending_setup'
    ? 'بانتظار الإعداد'
    : 'قيد التفعيل';
  const statusColor = isActive ? '#10b981' : mode === 'admin' && status === 'failed' ? '#ef4444' : '#f59e0b';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {current && (
        <div
          style={{
            border: '1px solid var(--set-glass-divider, var(--line))',
            borderRadius: '14px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
            <span dir="ltr" style={{ fontWeight: 800, fontSize: '14px', color: 'var(--ink)', wordBreak: 'break-all' }}>
              {current}.{domain}
            </span>
            <span
              data-testid="subdomain-status"
              style={{
                fontSize: '11.5px',
                fontWeight: 800,
                color: statusColor,
                background: `${statusColor}1a`,
                borderRadius: '999px',
                padding: '3px 10px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              {isActive ? <Check size={13} strokeWidth={3} /> : <Loader2 size={13} className="animate-spin" />}
              {statusLabel}
            </span>
          </div>

          {isActive ? (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <a className="btn s" href={state.fullUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} /> فتح
              </a>
              <button type="button" className="btn s" onClick={() => void copy(state.fullUrl)}>
                <Copy size={14} /> نسخ
              </button>
            </div>
          ) : (
            <div style={{ fontSize: '11.5px', color: 'var(--muted)', lineHeight: 1.7 }}>
              نجهّز الرابط وشهادة الأمان (SSL). عادةً يجهز خلال دقائق وقد يستغرق حتى ساعة.
              {mode === 'admin' && state.error ? (
                <div style={{ color: '#ef4444', marginTop: '4px', fontWeight: 700 }}>{state.error}</div>
              ) : null}
              {mode === 'admin' && state.hostingerConfigured === false ? (
                <div style={{ color: '#f59e0b', marginTop: '4px', fontWeight: 700 }}>
                  مفتاح HOSTINGER_API_TOKEN غير مضاف في متغيرات الاستضافة، لذلك لن يُفعَّل تلقائياً.
                </div>
              ) : null}
              <div style={{ marginTop: '6px' }}>
                <button type="button" className="btn s" onClick={() => void handleRecheck()} disabled={busy}>
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  {mode === 'admin' ? 'إعادة محاولة التفعيل' : 'تحقق الآن'}
                </button>
              </div>
            </div>
          )}

          {state.previousSubdomains.length > 0 && (
            <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
              الروابط السابقة تبقى تعمل:{' '}
              <span dir="ltr">{state.previousSubdomains.map((s) => `${s}.${domain}`).join('، ')}</span>
            </div>
          )}

          {mode === 'admin' && (
            <div>
              {confirmRemove ? (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700 }}>حذف السب دومين؟ الرابط الأساسي يبقى كما هو.</span>
                  <button type="button" className="btn s" onClick={() => void handleRemove()} disabled={busy} style={{ color: '#ef4444' }}>
                    تأكيد الحذف
                  </button>
                  <button type="button" className="btn s" onClick={() => setConfirmRemove(false)}>
                    إلغاء
                  </button>
                </div>
              ) : (
                <button type="button" className="btn s" onClick={() => setConfirmRemove(true)} style={{ color: '#ef4444' }}>
                  <Trash2 size={14} /> حذف السب دومين
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <label style={{ fontSize: '12.5px', fontWeight: 800, color: 'var(--ink)' }} htmlFor={`custom-sub-${mode}-${rid}`}>
        {current ? 'تغيير السب دومين' : 'اختر السب دومين الخاص بك'}
      </label>
      <div
        dir="ltr"
        className={`mp-set2-slug-box ${
          check.kind === 'available' ? 'is-valid' : check.kind === 'unavailable' ? 'is-invalid' : ''
        }`}
      >
        <input
          id={`custom-sub-${mode}-${rid}`}
          type="text"
          dir="ltr"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="mp-set2-slug-input"
          value={draft}
          maxLength={MAX_LEN}
          onChange={(e) => {
            setSaveError('');
            setDraft(cleanSubdomainInput(e.target.value));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleSave();
            }
          }}
          placeholder="yourname"
          style={{
            border: 0,
            background: 'transparent',
            outline: 'none',
            padding: '10px 12px',
            fontSize: '14.5px',
            fontWeight: 700,
            color: 'var(--ink)',
            flex: 1,
            minHeight: '46px',
            minWidth: 0,
          }}
        />
        <span
          style={{
            padding: '0 10px',
            fontSize: '12px',
            fontWeight: 800,
            color: 'var(--brand-ink, #34D399)',
            borderInlineStart: '1px solid var(--set-glass-divider, var(--line))',
            whiteSpace: 'nowrap',
          }}
        >
          .{domain}
        </span>
        {draft && (
          <span className="mp-set2-slug-status" aria-live="polite">
            {check.kind === 'checking' ? (
              <Loader2 size={16} className="animate-spin" aria-label="جاري التحقق" />
            ) : check.kind === 'available' ? (
              <Check size={17} strokeWidth={2.8} style={{ color: '#10b981' }} aria-label="متاح" />
            ) : check.kind === 'unavailable' ? (
              <X size={17} strokeWidth={2.8} style={{ color: '#ef4444' }} aria-label="غير متاح" />
            ) : null}
          </span>
        )}
      </div>
      <div
        data-testid="subdomain-check-message"
        style={{
          fontSize: '12px',
          fontWeight: 700,
          minHeight: '18px',
          color:
            check.kind === 'available' ? '#10b981' : check.kind === 'unavailable' ? '#ef4444' : 'var(--muted)',
        }}
      >
        {check.kind === 'available' || check.kind === 'unavailable'
          ? check.message
          : check.kind === 'checking'
          ? 'جاري التحقق من التوفر...'
          : `حرفان على الأقل، أحرف إنجليزية صغيرة وأرقام وشرطة (-).`}
      </div>
      {saveError && (
        <div role="alert" style={{ fontSize: '12px', fontWeight: 700, color: '#ef4444' }}>
          {saveError}
        </div>
      )}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn p s"
          disabled={check.kind !== 'available' || saving}
          onClick={() => void handleSave()}
          style={{ fontWeight: 800 }}
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />}
          {current ? 'حفظ السب دومين الجديد' : 'إنشاء السب دومين'}
        </button>
      </div>
      {state.pathUrl && (
        <div style={{ fontSize: '11.5px', color: 'var(--muted)' }}>
          الرابط الأساسي يبقى يعمل كما هو: <span dir="ltr">{state.pathUrl.replace(/^https?:\/\//, '')}</span>
        </div>
      )}
    </div>
  );
};
