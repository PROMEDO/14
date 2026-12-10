/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** The «حسابي» row above «تسجيل الخروج» in every sidebar: photo, name and email. */

import React, { useEffect, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { fetchSelfProfile, initialsOf, onSelfProfileChange, type SelfProfile } from '../../utils/accountApi';
import '../../styles/account.css';

let cachedProfile: SelfProfile | null = null;
let pending: Promise<void> | null = null;

interface SidebarAccountRowProps {
  href: string;
  active?: boolean;
  fallbackName?: string;
  fallbackSub?: string;
  onOpen: () => void;
}

export const SidebarAccountRow: React.FC<SidebarAccountRowProps> = ({
  href,
  active,
  fallbackName,
  fallbackSub,
  onOpen,
}) => {
  const [profile, setProfile] = useState<SelfProfile | null>(cachedProfile);

  useEffect(() => {
    const off = onSelfProfileChange((p) => {
      cachedProfile = p;
      setProfile(p);
    });
    if (!cachedProfile && !pending) {
      pending = fetchSelfProfile().then((res) => {
        pending = null;
        if (res.ok) cachedProfile = res.profile;
      });
    }
    void pending?.then(() => setProfile(cachedProfile));
    return off;
  }, []);

  const name = profile?.name || fallbackName || 'حسابي';
  const sub = profile?.email || profile?.phone || fallbackSub || '';

  return (
    <a
      href={href}
      className={`sb-footer-item mp-sb-account${active ? ' is-active' : ''}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onOpen();
      }}
      aria-current={active ? 'page' : undefined}
      title="حسابي"
    >
      <span className="mp-acct-avatar">
        {profile?.avatar ? <img src={profile.avatar} alt="" referrerPolicy="no-referrer" /> : <span>{initialsOf(name)}</span>}
      </span>
      <span className="mp-sb-account-text">
        <strong>{name}</strong>
        {sub && <span dir="ltr">{sub}</span>}
      </span>
      <ChevronLeft size={16} className="mp-sb-account-chev" />
    </a>
  );
};
