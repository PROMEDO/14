/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { fetchGoogleAuthConfig } from '../utils/storage';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: Record<string, unknown>) => void;
          renderButton: (el: HTMLElement, options: Record<string, unknown>) => void;
        };
      };
    };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
let gisScriptPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;
  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Google script failed to load'));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

interface GoogleSignInButtonProps {
  /** 'signup_with' -> "Sign up with Google", 'signin_with' -> "Sign in with Google". */
  text?: 'signup_with' | 'signin_with' | 'continue_with';
  onCredential: (credential: string) => void;
  disabled?: boolean;
}

/** Google's official "Sign in with Google" button (Google Identity Services, popup mode). */
export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({ text = 'continue_with', onCredential, disabled }) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCredential);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');

  callbackRef.current = onCredential;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const config = await fetchGoogleAuthConfig();
      if (!config.enabled) {
        if (!cancelled) setStatus('unavailable');
        return;
      }
      try {
        await loadGoogleIdentityScript();
      } catch {
        if (!cancelled) setStatus('unavailable');
        return;
      }
      if (cancelled || !hostRef.current || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: config.clientId,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: (resp: { credential?: string }) => {
          if (resp?.credential) callbackRef.current(resp.credential);
        },
      });
      const width = Math.max(220, Math.min(400, Math.round(hostRef.current.getBoundingClientRect().width || 320)));
      window.google.accounts.id.renderButton(hostRef.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'rectangular',
        text,
        locale: 'ar',
        logo_alignment: 'center',
        width,
      });
      setStatus('ready');
    })();
    return () => {
      cancelled = true;
    };
  }, [text]);

  if (status === 'unavailable') {
    return (
      <p className="muted" style={{ textAlign: 'center', fontSize: '13px', margin: '8px 0' }}>
        التسجيل بـ Google غير متاح حالياً، حاول بعد قليل.
      </p>
    );
  }

  return (
    <div
      className="mp-google-btn-wrap"
      style={{
        display: 'flex',
        justifyContent: 'center',
        minHeight: '44px',
        opacity: disabled ? 0.55 : 1,
        pointerEvents: disabled ? 'none' : 'auto',
      }}
      aria-busy={status === 'loading'}
    >
      <div ref={hostRef} style={{ width: '100%', display: 'flex', justifyContent: 'center' }} />
    </div>
  );
};
