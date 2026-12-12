import React from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

export interface PanelTabBarItem {
  id: string;
  label: string;
  Icon: LucideIcon;
  href: string;
  badge?: number;
}

interface PanelTabBarProps {
  items: PanelTabBarItem[];
  activeId: string;
  menuOpen: boolean;
  onSelect: (id: string) => void;
  onMore: () => void;
}

/**
 * Bottom tab bar for the admin panel on phones (≤ 900px). It uses the same
 * markup and classes as the restaurant dashboard's dock (.mp-dash-mobile-dock),
 * so both panels look and behave the same: «المزيد» first, then up to four sections.
 */
export const PanelTabBar: React.FC<PanelTabBarProps> = ({ items, activeId, menuOpen, onSelect, onMore }) => {
  if (typeof document === 'undefined') return null;
  const shown = items.slice(0, 4);
  const moreActive = menuOpen || !shown.some((t) => t.id === activeId);
  return createPortal(
    <nav className="mp-dash-mobile-dock" aria-label="شريط التنقل السفلي" dir="rtl">
      <button
        type="button"
        className={`mp-dash-mobile-dock-btn${moreActive ? ' is-active' : ''}`}
        onClick={onMore}
        aria-expanded={menuOpen}
        aria-label="المزيد"
      >
        <span className="mp-dash-mobile-dock-ico">
          <span className="mp-dash-dock-hamburger" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </span>
        <span className="mp-dash-mobile-dock-lbl">المزيد</span>
      </button>
      {shown.map(({ id, label, Icon, href, badge }) => {
        const on = !menuOpen && id === activeId;
        return (
          <a
            key={id}
            href={href}
            className={`mp-dash-mobile-dock-btn${on ? ' is-active' : ''}`}
            aria-current={on ? 'page' : undefined}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onSelect(id);
            }}
          >
            <span className="mp-dash-mobile-dock-ico">
              <Icon size={20} strokeWidth={2.2} />
              {badge ? (
                <span className="mp-dash-mobile-dock-badge tabular-nums">{badge > 99 ? '99+' : badge}</span>
              ) : null}
            </span>
            <span className="mp-dash-mobile-dock-lbl">{label}</span>
          </a>
        );
      })}
    </nav>,
    document.body
  );
};
