/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { hasActiveScreenLayer, navBackLayer, useNavSnapshot } from '../utils/navHistory';

interface NavBackButtonProps {
  /** Extra reason to show the button when no inner screen is open (e.g. admin viewing a partner). */
  fallbackVisible?: boolean;
  /** Runs when there is no inner screen to close. */
  onFallback?: () => void;
  busy?: boolean;
  /** Called before stepping back (e.g. flush pending saves). */
  beforeBack?: () => void;
  /** Hide on main pages (e.g. dashboard home) where going back makes no sense. */
  suppressed?: boolean;
}

/**
 * The one and only «رجوع» button of the panels. It sits at the start (right side)
 * of the top bar and appears only on inner screens.
 */
export const NavBackButton: React.FC<NavBackButtonProps> = ({ fallbackVisible, onFallback, busy, beforeBack, suppressed }) => {
  useNavSnapshot();
  const reduced = useReducedMotion();
  const hasScreen = hasActiveScreenLayer();
  const visible = !suppressed && (hasScreen || Boolean(fallbackVisible));

  const handleClick = () => {
    if (busy) return;
    beforeBack?.();
    if (hasScreen && navBackLayer()) return;
    onFallback?.();
  };

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.button
          key="mp-nav-back"
          type="button"
          className="mp-nav-back"
          onClick={handleClick}
          disabled={busy}
          aria-label="رجوع"
          title="رجوع"
          initial={reduced ? false : { opacity: 0, x: 10, scale: 0.92 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={reduced ? undefined : { opacity: 0, x: 10, scale: 0.92 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          {busy ? <Loader2 size={17} className="animate-spin" /> : <ArrowRight size={17} strokeWidth={2.6} />}
          <span>رجوع</span>
        </motion.button>
      )}
    </AnimatePresence>
  );
};
