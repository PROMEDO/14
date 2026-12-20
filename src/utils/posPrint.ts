/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Printing inside the MenuPlus POS Android app (SUNMI V2 SE, built-in 58mm printer).
 *
 * The app injects `window.MenuPlusPOS` (a JavaScript bridge to the SUNMI printer service).
 * Tickets are drawn on a 384px-wide canvas (58mm at 203dpi) so Arabic text is shaped by
 * the browser, then sent to the printer as a PNG image — no print dialog.
 *
 * New orders print by themselves when the dashboard runs inside the app and
 * «طباعة تلقائية» is on for this device (on by default).
 */

import type { Order, Restaurant } from '../types';
import { getPrintPrefs } from './orderPrint';
import { kitchenTicketPng, receiptTicketPng } from '../pos/tickets';

interface PosBridge {
  printImage(base64Png: string): boolean | string;
  getPrinterStatus?(): string;
  setMenuUrl?(url: string): void;
  getAppVersion?(): string;
}

declare global {
  interface Window {
    MenuPlusPOS?: PosBridge;
  }
}

export function getPosBridge(): PosBridge | null {
  if (typeof window === 'undefined') return null;
  const b = window.MenuPlusPOS;
  return b && typeof b.printImage === 'function' ? b : null;
}

export function hasPosPrinter(): boolean {
  return getPosBridge() !== null;
}

export function getPosPrinterStatus(): string {
  try {
    return String(getPosBridge()?.getPrinterStatus?.() || '');
  } catch {
    return '';
  }
}

export function getPosAppVersion(): string {
  try {
    return String(getPosBridge()?.getAppVersion?.() || '');
  } catch {
    return '';
  }
}

/** Tells the app which page its «المنيو» tab should open. */
export function setPosMenuUrl(url: string): void {
  try {
    if (url) getPosBridge()?.setMenuUrl?.(url);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Auto-print preference (per device)
// ---------------------------------------------------------------------------

const autoKey = (rid: string) => `mp_pos_autoprint_${rid}`;

export function getPosAutoPrint(rid: string): boolean {
  try {
    return window.localStorage.getItem(autoKey(rid)) !== 'off';
  } catch {
    return true;
  }
}

export function setPosAutoPrint(rid: string, on: boolean): void {
  try {
    window.localStorage.setItem(autoKey(rid), on ? 'on' : 'off');
  } catch {
    // ignore
  }
}

export function buildPosTickets(
  order: Order,
  rest: Restaurant,
  opts: { kitchen: boolean; receipt: boolean; isStore?: boolean }
): string[] {
  const isStore = Boolean(opts.isStore);
  const out: string[] = [];
  if (opts.kitchen) out.push(kitchenTicketPng(order, rest, isStore));
  if (opts.receipt) out.push(receiptTicketPng(order, rest, isStore));
  return out;
}

/** Prints the chosen tickets on the built-in printer. Returns false if the app/printer refused. */
export async function posPrintOrder(
  order: Order,
  rest: Restaurant,
  opts: { kitchen: boolean; receipt: boolean; isStore?: boolean }
): Promise<boolean> {
  const bridge = getPosBridge();
  if (!bridge) return false;
  let ok = true;
  for (const png of buildPosTickets(order, rest, opts)) {
    try {
      const r = bridge.printImage(png);
      if (r === false || r === 'false') ok = false;
    } catch {
      ok = false;
    }
  }
  return ok;
}

const printedKey = (rid: string) => `mp_pos_printed_${rid}`;

function readPrinted(rid: string): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(printedKey(rid)) || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Called for genuinely new orders (the same moment the bell rings). Prints each
 * order once on this device, oldest first, using the device's print preferences.
 */
export function posAutoPrintNewOrders(rest: Restaurant | null | undefined, orders: Order[], isStore = false): void {
  if (!rest?.id || !orders.length || !hasPosPrinter() || !getPosAutoPrint(rest.id)) return;
  const done = readPrinted(rest.id);
  const fresh = orders.filter((o) => o?.id && !done.includes(o.id)).sort((a, b) => (a.at || 0) - (b.at || 0));
  if (!fresh.length) return;
  try {
    window.localStorage.setItem(printedKey(rest.id), JSON.stringify([...done, ...fresh.map((o) => o.id)].slice(-300)));
  } catch {
    // ignore
  }
  const prefs = getPrintPrefs(rest.id);
  void (async () => {
    for (const o of fresh) {
      await posPrintOrder(o, rest, { kitchen: prefs.kitchen, receipt: prefs.receipt, isStore });
    }
  })();
}
