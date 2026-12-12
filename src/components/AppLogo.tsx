/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


import React from 'react';
import { SupportedLanguage } from '../types';

interface AppLogoProps {
  size?: number;
  className?: string;
  style?: React.CSSProperties;
  lang?: SupportedLanguage;
  /**
   * auto  = no background; green on light theme, cream on dark (follows html[data-theme]).
   * light = no background, green letters (pages that are always light).
   * dark  = no background, cream letters (surfaces that are always dark).
   * badge = dark-green tile; safe on any background (restaurant storefronts).
   */
  variant?: 'auto' | 'light' | 'dark' | 'badge';
}

const SRC = {
  light: '/assets/logo-plain.png?v=1',
  dark: '/assets/logo-plain-dark.png?v=1',
  badge: '/assets/logo.png?v=2',
} as const;

export const AppLogo: React.FC<AppLogoProps> = React.memo(({
  size = 36,
  className = '',
  style,
  lang = 'ar',
  variant = 'auto',
}) => {
  const appName = 'Menu Plus';
  void lang;
  const isBadge = variant === 'badge';
  // the plain logo has no tile around it, so it is drawn a little taller to read the same
  const height = isBadge ? size : Math.round(size * 1.15);
  const width = Math.round(height * 1.85);
  const imgStyle: React.CSSProperties = {
    height: `${height}px`,
    width: `${width}px`,
    maxWidth: '100%',
    objectFit: 'contain',
    display: 'block',
  };
  const img = (src: string, cls: string, alt: string) => (
    <img src={src} alt={alt} className={cls} decoding="async" style={imgStyle} draggable={false} />
  );

  return (
    <span
      className={`mp-applogo mp-applogo-${variant} inline-flex items-center shrink-0 select-none ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        lineHeight: 0,
        verticalAlign: 'middle',
        ...style,
      }}
      aria-label={appName}
    >
      {variant === 'auto' ? (
        <>
          {img(SRC.light, 'mp-applogo-img-light', appName)}
          {img(SRC.dark, 'mp-applogo-img-dark', '')}
        </>
      ) : (
        img(SRC[variant], '', appName)
      )}
    </span>
  );
});
