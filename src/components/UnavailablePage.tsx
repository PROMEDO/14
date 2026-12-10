/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { ArrowRight, Compass, Home } from 'lucide-react';
import { AppLogo } from './AppLogo';
import { getMainSiteUrl } from '../utils/businessDefaults';
import { isAdminHostname } from '../utils/router';
import type { SiteSettings } from '../types';

interface UnavailablePageProps {
  site?: SiteSettings;
  onNavigate?: (path: string) => void;
  title?: string;
  description?: string;
}

export const UnavailablePage: React.FC<UnavailablePageProps> = ({
  site,
  onNavigate,
  title = 'عذراً، هذه الصفحة غير متوفرة',
  description = 'الرابط الذي تحاول الوصول إليه غير متاح حالياً، قد يكون غير صحيح أو لا تملك صلاحية لعرضه.',
}) => {
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = 'الصفحة غير متوفرة | Menu Plus';
    }
  }, []);

  const homeHref = getMainSiteUrl('/', site);

  // On admin.<domain>, "/" is the admin panel itself, so "home" must leave for the main site.
  const onAdminHost = isAdminHostname();

  const handleGoHome = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    if (onNavigate && !onAdminHost) {
      onNavigate('/');
    } else {
      window.location.assign(homeHref);
    }
  };

  const handleGoBack = () => {
    if (typeof window === 'undefined') return;
    const startUrl = window.location.href;
    const fallback = () => {
      if (onNavigate && !onAdminHost) onNavigate('/');
      else window.location.assign(homeHref);
    };
    if (window.history.length > 1) {
      window.history.back();
      // Nothing to go back to (e.g. the page was opened in a new tab): go home instead of doing nothing.
      window.setTimeout(() => {
        if (window.location.href === startUrl) fallback();
      }, 400);
      return;
    }
    fallback();
  };

  return (
    <main className="mp-unavailable-page" dir="rtl" aria-labelledby="mp-unavail-title">
      <div className="mp-unavailable-shell">
        <section className="mp-unavailable-card">
          <div className="mp-unavailable-emblem" aria-hidden="true">
            <svg
              width="34"
              height="34"
              viewBox="0 0 36 36"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M18 4.5L28.5 8.8V17.4C28.5 24.1 23.9 29.5 18 31.5C12.1 29.5 7.5 24.1 7.5 17.4V8.8L18 4.5Z"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M14.2 14.2L21.8 21.8M21.8 14.2L14.2 21.8"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
            </svg>
          </div>

          <div className="mp-unavailable-meta">
            <span>404</span>
            <span aria-hidden="true">·</span>
            <span>الصفحة غير متوفرة</span>
          </div>

          <h1 id="mp-unavail-title" className="mp-unavailable-title">
            {title}
          </h1>

          <p className="mp-unavailable-desc">{description}</p>

          <div className="mp-unavailable-divider" aria-hidden="true" />

          <div className="mp-unavailable-actions">
            <a
              href={homeHref}
              onClick={handleGoHome}
              className="btn p mp-unavailable-btn-primary"
            >
              <Home size={17} aria-hidden="true" />
              <span>العودة إلى الرئيسية</span>
            </a>

            <button
              type="button"
              onClick={handleGoBack}
              className="btn mp-unavailable-btn-secondary"
            >
              <ArrowRight size={17} aria-hidden="true" />
              <span>الرجوع للصفحة السابقة</span>
            </button>
          </div>
        </section>

        <a
          href={homeHref}
          onClick={handleGoHome}
          className="mp-unavailable-brand"
          aria-label="Menu Plus الرئيسية"
        >
          <AppLogo size={24} />
          <span className="mp-unavailable-brand-sep" aria-hidden="true">·</span>
          <span className="mp-unavailable-brand-sub">
            <Compass size={14} aria-hidden="true" />
            <span>Menu Plus</span>
          </span>
        </a>
      </div>
    </main>
  );
};
