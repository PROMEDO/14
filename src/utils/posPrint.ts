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
import { getPrintPrefs, itemDetails, num, orderNumber, orderTime, orderType } from './orderPrint';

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

// ---------------------------------------------------------------------------
// Ticket model → canvas
// ---------------------------------------------------------------------------

type Block =
  | { t: 'text'; s: string; size: number; bold?: boolean; center?: boolean; box?: boolean; ltr?: boolean }
  | { t: 'row'; l: string; r: string; size: number; bold?: boolean }
  | { t: 'hr' }
  | { t: 'gap'; h: number };

const WIDTH = 384;
/** Order time without the invisible bidi marks Intl adds (they scramble canvas text). */
const cleanTime = (order: Order) => orderTime(order).replace(/[\u200e\u200f\u061c]/g, '');
const PAD = 6;
const FONT = '"Noto Sans Arabic", "Noto Naskh Arabic", Tahoma, Arial, sans-serif';

function kitchenBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const b: Block[] = [
    { t: 'text', s: 'وصل المطبخ', size: 20, bold: true, center: true, box: true },
    { t: 'text', s: orderNumber(order), size: 40, bold: true, center: true, ltr: true },
    { t: 'text', s: orderType(order, isStore), size: 24, bold: true, center: true, box: true },
    { t: 'text', s: cleanTime(order), size: 17, center: true },
  ];
  if (order.scheduledSlot) b.push({ t: 'text', s: `الموعد: ${order.scheduledSlot}`, size: 19, bold: true, center: true });
  b.push({ t: 'hr' });
  for (const it of (order.items || []) as any[]) {
    b.push({ t: 'text', s: `${it.q}× ${it.n}`, size: 26, bold: true });
    const details = itemDetails(it);
    if (details.length) b.push({ t: 'text', s: `   ${details.join(' · ')}`, size: 20 });
    if (it.notes) b.push({ t: 'text', s: `ملاحظة: ${it.notes}`, size: 21, bold: true, box: true });
    b.push({ t: 'gap', h: 6 });
  }
  if (order.freeGiftName) b.push({ t: 'text', s: `🎁 ${order.freeGiftName} (هدية)`, size: 24, bold: true });
  const notes = order.notes || order.cu?.nt || '';
  if (notes) {
    b.push({ t: 'hr' });
    b.push({ t: 'text', s: `ملاحظة الطلب: ${notes}`, size: 21, bold: true, box: true });
  }
  if (typeof order.needCutlery === 'boolean') {
    b.push({ t: 'text', s: `${isStore ? 'تغليف' : 'أدوات الطعام'}: ${order.needCutlery ? 'نعم' : 'لا'}`, size: 19, bold: true, center: true });
  }
  b.push({ t: 'gap', h: 6 });
  b.push({ t: 'text', s: rest.branchName || rest.n || '', size: 16, center: true });
  return b;
}

function receiptBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const cur = rest.currency || 'د.ع';
  const name = order.name || order.cu?.n || '';
  const phone = order.phone || order.cu?.ph || '';
  const addr = [order.cu?.area || order.area, order.cu?.city || order.city].filter(Boolean).join(' - ');
  const fullAddr = [addr, order.address || order.cu?.address].filter(Boolean).join(' — ');
  const b: Block[] = [{ t: 'text', s: rest.n || '', size: 26, bold: true, center: true }];
  if (rest.branchName) b.push({ t: 'text', s: rest.branchName, size: 17, center: true });
  if (rest.ph) b.push({ t: 'text', s: String(rest.ph), size: 17, center: true, ltr: true });
  b.push({ t: 'hr' });
  b.push({ t: 'row', l: 'رقم الطلب', r: orderNumber(order), size: 20, bold: true });
  b.push({ t: 'row', l: 'النوع', r: orderType(order, isStore), size: 18 });
  b.push({ t: 'row', l: 'الوقت', r: cleanTime(order), size: 17 });
  if (name) b.push({ t: 'row', l: 'الزبون', r: name, size: 18 });
  if (phone) b.push({ t: 'row', l: 'الهاتف', r: String(phone), size: 18 });
  if (fullAddr) b.push({ t: 'text', s: `العنوان: ${fullAddr}`, size: 18 });
  b.push({ t: 'hr' });
  for (const it of (order.items || []) as any[]) {
    const unit = Number(it.pr || it.p || 0);
    b.push({ t: 'row', l: `${it.q}× ${it.n}`, r: num(unit * Number(it.q || 1)), size: 19 });
    const details = itemDetails(it);
    if (details.length) b.push({ t: 'text', s: `   ${details.join(' · ')}`, size: 16 });
  }
  if (order.freeGiftName) b.push({ t: 'row', l: `🎁 ${order.freeGiftName}`, r: 'هدية', size: 19 });
  b.push({ t: 'hr' });
  const add = (label: string, v: unknown, neg = false) => {
    if (Number(v || 0) > 0) b.push({ t: 'row', l: label, r: `${neg ? '-' : ''}${num(v)}`, size: 18 });
  };
  add('التوصيل', order.cu?.deliveryFee ?? order.deliveryFee);
  add('الخدمة والتغليف', order.serviceFee);
  add('إكرامية', order.tipAmount);
  add(`خصم الأصناف${order.menuDiscountLabel ? ` (${order.menuDiscountLabel})` : ''}`, order.itemsDiscountTotal, true);
  add(`خصم${order.couponCode ? ` (${order.couponCode})` : ''}`, order.discount, true);
  add('خصم الطلب الأول', order.firstOrderDiscount, true);
  add(order.spinRewardLabel || 'خصم عجلة الحظ', order.spinDiscount, true);
  add(order.pickupDiscountLabel || 'خصم الاستلام', order.pickupDiscount, true);
  add(order.dineInDiscountLabel || 'خصم الصالة', order.dineInDiscount, true);
  b.push({ t: 'row', l: 'الإجمالي', r: `${num(order.tot || order.total || 0)} ${cur}`, size: 26, bold: true });
  const notes = order.notes || order.cu?.nt || '';
  if (notes) b.push({ t: 'text', s: `ملاحظة: ${notes}`, size: 19, bold: true, box: true });
  b.push({ t: 'gap', h: 8 });
  b.push({ t: 'text', s: 'شكراً لطلبكم', size: 17, center: true });
  return b;
}

function font(size: number, bold?: boolean): string {
  return `${bold ? '700' : '400'} ${size}px ${FONT}`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) {
      cur = next;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

/** Lays out (and, with draw=true, paints) the blocks; returns the height used. */
function layout(ctx: CanvasRenderingContext2D, blocks: Block[], draw: boolean): number {
  let y = PAD;
  const inner = WIDTH - PAD * 2;
  for (const bl of blocks) {
    if (bl.t === 'gap') {
      y += bl.h;
      continue;
    }
    if (bl.t === 'hr') {
      if (draw) {
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(PAD, y + 7);
        ctx.lineTo(WIDTH - PAD, y + 7);
        ctx.stroke();
        ctx.restore();
      }
      y += 14;
      continue;
    }
    const lh = Math.round(bl.size * 1.45);
    ctx.font = font(bl.size, bl.bold);
    if (bl.t === 'row') {
      ctx.direction = 'rtl';
      const rW = Math.min(ctx.measureText(bl.r).width, inner * 0.55);
      const lines = wrap(ctx, bl.l, inner - rW - 10);
      if (draw) {
        ctx.direction = 'rtl';
        ctx.textAlign = 'right';
        lines.forEach((ln, i) => ctx.fillText(ln, WIDTH - PAD, y + lh * (i + 1) - lh * 0.3));
        // rtl + left-aligned keeps mixed Arabic/number values (time, «د.ع») in the right order
        ctx.direction = 'rtl';
        ctx.textAlign = 'left';
        ctx.fillText(bl.r, PAD, y + lh - lh * 0.3, inner * 0.55);
      }
      y += lh * lines.length;
      continue;
    }
    const boxPad = bl.box ? 8 : 0;
    ctx.direction = bl.ltr ? 'ltr' : 'rtl';
    const lines = wrap(ctx, bl.s, inner - boxPad * 2);
    const h = lh * lines.length + boxPad;
    if (draw) {
      if (bl.box) {
        const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
        const bw = bl.center ? Math.min(inner, widest + boxPad * 2 + 8) : inner;
        const bx = bl.center ? (WIDTH - bw) / 2 : PAD;
        ctx.lineWidth = 2.5;
        ctx.strokeRect(bx, y + 1, bw, h - 2);
      }
      lines.forEach((ln, i) => {
        const by = y + boxPad / 2 + lh * (i + 1) - lh * 0.3;
        if (bl.center) {
          ctx.textAlign = 'center';
          ctx.fillText(ln, WIDTH / 2, by);
        } else if (bl.ltr) {
          ctx.textAlign = 'left';
          ctx.fillText(ln, PAD + boxPad, by);
        } else {
          ctx.textAlign = 'right';
          ctx.fillText(ln, WIDTH - PAD - boxPad, by);
        }
      });
    }
    ctx.direction = 'rtl';
    y += h + (bl.box ? 4 : 0);
  }
  return y + PAD;
}

/** Draws one ticket and returns it as a base64 PNG (no data: prefix). */
export function renderTicketPng(blocks: Block[]): string {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = 10;
  let ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  const height = Math.ceil(layout(ctx, blocks, false));
  canvas.height = height;
  ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  layout(ctx, blocks, true);
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

export function buildPosTickets(
  order: Order,
  rest: Restaurant,
  opts: { kitchen: boolean; receipt: boolean; isStore?: boolean }
): string[] {
  const isStore = Boolean(opts.isStore);
  const out: string[] = [];
  if (opts.kitchen) out.push(renderTicketPng(kitchenBlocks(order, rest, isStore)));
  if (opts.receipt) out.push(renderTicketPng(receiptBlocks(order, rest, isStore)));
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
