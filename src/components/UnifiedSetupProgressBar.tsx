/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */



import React from 'react';
import { Check } from 'lucide-react';

export type UnifiedSetupStage =
  | 'signup-form'
  | 'signup-verify'
  | 'onboard-info'
  | 'onboard-hours'
  | 'onboard-cats'
  | 'onboard-items'
  | 'onboard-ready';

interface UnifiedSetupProgressBarProps {
  stage: UnifiedSetupStage;
  onBackToSignupForm?: () => void;
  integrated?: boolean;
  isStore?: boolean;
}

export const UnifiedSetupProgressBar: React.FC<UnifiedSetupProgressBarProps> = ({
  stage,
  onBackToSignupForm,
  integrated = true,
  isStore = false,
}) => {
  const UNIFIED_MILESTONES = [
    { id: 'account', label: 'الحساب' },
    { id: 'project', label: 'المشروع' },
    { id: 'hours', label: 'الأوقات' },
    { id: 'cats', label: 'الأقسام' },
    { id: 'items', label: isStore ? 'المنتجات' : 'العناصر' },
    { id: 'ready', label: 'جاهز' },
  ] as const;

  const STAGE_META: Record<
    UnifiedSetupStage,
    { pct: number; activeIndex: number; title: string }
  > = {
    'signup-form': {
      pct: 16,
      activeIndex: 0,
      title: isStore ? 'إنشاء الحساب وتجهيز المتجر' : 'إنشاء الحساب وتجهيز المنيو',
    },
    'signup-verify': {
      pct: 30,
      activeIndex: 0,
      title: isStore ? 'تأكيد الحساب لتجهيز المتجر' : 'تأكيد الحساب لتجهيز المنيو',
    },
    'onboard-info': {
      pct: 46,
      activeIndex: 1,
      title: 'بيانات المشروع الأساسية',
    },
    'onboard-hours': {
      pct: 62,
      activeIndex: 2,
      title: 'ساعات التواجد والعمل',
    },
    'onboard-cats': {
      pct: 78,
      activeIndex: 3,
      title: isStore ? 'إضافة أقسام المتجر' : 'إضافة أقسام المنيو',
    },
    'onboard-items': {
      pct: 92,
      activeIndex: 4,
      title: isStore ? 'إضافة المنتجات والأسعار' : 'إضافة العناصر والأصناف',
    },
    'onboard-ready': {
      pct: 100,
      activeIndex: 5,
      title: isStore ? 'المتجر جاهز للانطلاق' : 'المنيو جاهز للانطلاق',
    },
  };

  const meta = STAGE_META[stage];

  return (
    <div
      className={`mp-setup-progress${integrated ? ' is-integrated' : ''}`}
      style={integrated ? undefined : { marginBottom: '20px' }}
    >
      <div>
        {/* Header Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            marginBottom: '11px',
          }}
        >
          <span className="mp-setup-title">{meta.title}</span>

          <span dir="ltr" className="mp-setup-pct">
            {meta.pct}%
          </span>
        </div>

        <div className="mp-setup-track" style={{ marginBottom: '14px' }}>
          <div className="mp-setup-fill" style={{ width: `${meta.pct}%` }} />
        </div>

        {/* Unified 6-Stage Milestones */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
            gap: '4px',
            textAlign: 'center',
          }}
        >
          {UNIFIED_MILESTONES.map((m, idx) => {
            const isDone = meta.activeIndex > idx || stage === 'onboard-ready';
            const isCurrent = meta.activeIndex === idx && stage !== 'onboard-ready';
            const canClickAccount = idx === 0 && stage === 'signup-verify' && Boolean(onBackToSignupForm);
            const stateClass = isDone ? 'is-done' : isCurrent ? 'is-current' : '';

            return (
              <button
                key={m.id}
                type="button"
                disabled={!canClickAccount}
                onClick={() => {
                  if (canClickAccount && onBackToSignupForm) {
                    onBackToSignupForm();
                  }
                }}
                style={{
                  border: 0,
                  background: 'none',
                  padding: '2px 0',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: '5px',
                  cursor: canClickAccount ? 'pointer' : 'default',
                }}
              >
                <span className={`mp-setup-dot ${stateClass}`.trim()}>
                  {isDone ? <Check size={11} strokeWidth={3} /> : idx + 1}
                </span>

                <span className={`mp-setup-label ${stateClass}`.trim()}>
                  {m.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
