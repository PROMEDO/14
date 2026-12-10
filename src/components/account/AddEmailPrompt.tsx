/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mail, X } from 'lucide-react';
import { fetchSelfProfile } from '../../utils/accountApi';
import '../../styles/account.css';

interface AddEmailPromptProps {
  /** Admin looking at someone else's dashboard: never ask them. */
  skip: boolean;
  /** Opens «حسابي», where the Google account is linked. */
  onOpenAccount: () => void;
}

/**
 * Shown every time the dashboard opens while the owner's account has no email.
 * The email is now the main way in; linking Google adds it (verified by Google).
 */
export const AddEmailPrompt: React.FC<AddEmailPromptProps> = ({ skip, onOpenAccount }) => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (skip) return;
    let cancelled = false;
    void fetchSelfProfile().then((res) => {
      if (cancelled || !res.ok) return;
      const p = res.profile;
      if (p.kind === 'partner' && p.googleAllowed && !p.email) setOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [skip]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="mp-email-prompt-backdrop" onClick={() => setOpen(false)}>
      <div
        className="mp-email-prompt"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mp-email-prompt-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" className="mp-email-prompt-close" onClick={() => setOpen(false)} aria-label="إغلاق">
          <X size={16} />
        </button>
        <span className="mp-email-prompt-ico" aria-hidden="true">
          <Mail size={24} />
        </span>
        <h2 id="mp-email-prompt-title">أضف بريدك الإلكتروني</h2>
        <p>
          حسابك ما بيه بريد إلكتروني. اربط حسابك بـ Google حتى تقدر تدخل بالبريد، وترجع لحسابك إذا نسيت كلمة
          المرور.
        </p>
        <div className="mp-email-prompt-actions">
          <button
            type="button"
            className="mp-btn is-primary"
            onClick={() => {
              setOpen(false);
              onOpenAccount();
            }}
          >
            ربط الحساب بـ Google
          </button>
          <button type="button" className="mp-btn is-quiet" onClick={() => setOpen(false)}>
            لاحقاً
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
