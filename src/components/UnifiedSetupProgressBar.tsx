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
  const total = UNIFIED_MILESTONES.length;
  const isReady = stage === 'onboard-ready';
  // The line runs between the first and last circle and fills exactly up to the current one.
  const fillPct = (Math.min(meta.activeIndex, total - 1) / (total - 1)) * 100;

  return (
    <div
      className={`mp-setup-progress${integrated ? ' is-integrated' : ''}`}
      style={integrated ? undefined : { marginBottom: '20px' }}
    >
      <div className="mp-setup-head">
        <span className="mp-setup-title">{meta.title}</span>
        <span className="mp-setup-pct">
          {isReady ? 'اكتمل' : `الخطوة ${meta.activeIndex + 1} من ${total}`}
        </span>
      </div>

      <ol className="mp-setup-steps" style={{ ['--mp-setup-cols' as string]: total }}>
        <span className="mp-setup-line" aria-hidden="true">
          <span className="mp-setup-line-fill" style={{ width: `${fillPct}%` }} />
        </span>
        {UNIFIED_MILESTONES.map((m, idx) => {
          const isDone = meta.activeIndex > idx || isReady;
          const isCurrent = meta.activeIndex === idx && !isReady;
          const canClickAccount = idx === 0 && stage === 'signup-verify' && Boolean(onBackToSignupForm);
          const stateClass = isDone ? 'is-done' : isCurrent ? 'is-current' : '';

          return (
            <li key={m.id} className="mp-setup-step" aria-current={isCurrent ? 'step' : undefined}>
              <button
                type="button"
                className="mp-setup-step-btn"
                disabled={!canClickAccount}
                onClick={() => {
                  if (canClickAccount && onBackToSignupForm) onBackToSignupForm();
                }}
              >
                <span className={`mp-setup-dot ${stateClass}`.trim()}>
                  {isDone ? <Check size={12} strokeWidth={3} /> : idx + 1}
                </span>
                <span className={`mp-setup-label ${stateClass}`.trim()}>{m.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
