/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Thermal tickets for the SUNMI POS (58mm paper, 384 dots wide).
 * Drawn on a canvas so Arabic is shaped by the browser, then printed as an image.
 *
 *  - Kitchen ticket: big order number, order type, date + time, customer area/address, items, notes. No prices.
 *  - Delivery / customer receipt: name, phone, address, items with prices, delivery fee, total,
 *    and QR codes (Google Maps + Waze) when the customer shared a location.
 */

import QRCode from 'qrcode';
import type { Order, Restaurant } from '../types';

export const TICKET_WIDTH = 384;
const PAD = 6;
const FONT = '"Noto Sans Arabic", "Noto Naskh Arabic", Tahoma, Arial, sans-serif';

type Block =
  | { t: 'text'; s: string; size: number; bold?: boolean; center?: boolean; box?: boolean; invert?: boolean }
  | { t: 'row'; l: string; r: string; size: number; bold?: boolean }
  | { t: 'hr' }
  | { t: 'gap'; h: number }
  | { t: 'qr'; codes: Array<{ url: string; label: string }> };

// ---------------------------------------------------------------------------
// Order helpers
// ---------------------------------------------------------------------------

const BIDI = /[\u200e\u200f\u061c]/g;

export const num = (n: unknown) => Math.round(Number(n) || 0).toLocaleString('en-US');

export function orderNumber(order: Order): string {
  const seq = order.orderSeq || order.seq;
  return seq ? `#${seq}` : `#${String(order.id || '').slice(-6).toUpperCase()}`;
}

export function orderTs(order: Order): number {
  return Number(order.at || 0) || (order.createdAt ? Date.parse(order.createdAt) || 0 : 0);
}

export function orderDate(order: Order): string {
  const ts = orderTs(order);
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

export function orderClock(order: Order): string {
  const ts = orderTs(order);
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).replace(BIDI, '');
  } catch {
    return '';
  }
}

export function orderKind(order: Order): 'delivery' | 'pickup' | 'table' {
  const t = order.type || order.cu?.orderType || 'delivery';
  return t === 'table' ? 'table' : t === 'pickup' ? 'pickup' : 'delivery';
}

export function orderTypeLabel(order: Order, isStore = false): string {
  const kind = orderKind(order);
  const table = String(order.table || order.cu?.table || '').trim();
  if (kind === 'table') return `${isStore ? 'داخل المعرض' : 'طاولة'}${table ? ` ${table}` : ''}`;
  if (kind === 'pickup') return isStore ? 'استلام من المعرض' : 'حجز / استلام';
  return 'توصيل';
}

export function itemDetails(it: any): string[] {
  const extras = Array.isArray(it?.extras)
    ? it.extras.map((ex: any) => (typeof ex === 'string' ? ex : ex?.n || '')).filter(Boolean)
    : [];
  const choices = Array.isArray(it?.choices) ? it.choices.filter(Boolean) : [];
  return [it?.size, ...choices, ...extras].filter(Boolean).map(String);
}

export function customerName(o: Order): string {
  return String(o.name || o.cu?.n || '').trim();
}

export function customerPhone(o: Order): string {
  return String(o.phone || o.cu?.ph || '').trim();
}

/** «بغداد - المهندسين» */
export function customerArea(o: Order): string {
  return [o.cu?.city || o.city, o.cu?.area || o.area].filter(Boolean).join(' - ');
}

export function customerAddress(o: Order): string {
  return String(o.address || o.cu?.address || '').trim();
}

export function orderNotes(o: Order): string {
  return String(o.notes || o.cu?.nt || '').trim();
}

export function deliveryFee(o: Order): number {
  return Number(o.cu?.deliveryFee ?? o.deliveryFee ?? 0) || 0;
}

/** Location codes for the driver: Google Maps + Waze from GPS, or a maps link the customer wrote. */
export function locationCodes(o: Order): Array<{ url: string; label: string }> {
  const lat = Number(o.lat ?? o.cu?.lat);
  const lng = Number(o.lng ?? o.cu?.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return [
      { url: `https://www.google.com/maps?q=${lat},${lng}`, label: 'Google Maps' },
      { url: `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`, label: 'Waze' },
    ];
  }
  const direct = [o.mapUrl, o.locationUrl, o.cu?.mapUrl, o.cu?.locationUrl].find(
    (v) => typeof v === 'string' && /^https?:\/\//i.test(v.trim())
  );
  if (direct) return [{ url: String(direct).trim(), label: 'موقع الزبون' }];
  const pool = [customerAddress(o), orderNotes(o)].join(' ');
  const link = (pool.match(/https?:\/\/[^\s]+/gi) || [])
    .map((u) => u.replace(/[),.;]+$/, ''))
    .find((u) => /maps\.google|google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl|waze\.com/i.test(u));
  return link ? [{ url: link, label: 'موقع الزبون' }] : [];
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

function kitchenBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const kind = orderKind(order);
  const b: Block[] = [
    { t: 'text', s: 'وصل المطبخ', size: 22, bold: true, center: true, invert: true },
    { t: 'gap', h: 4 },
    { t: 'text', s: orderNumber(order), size: 60, bold: true, center: true },
    { t: 'text', s: orderTypeLabel(order, isStore), size: 34, bold: true, center: true, box: true },
    { t: 'gap', h: 4 },
    { t: 'row', l: 'التاريخ', r: orderDate(order), size: 24, bold: true },
    { t: 'row', l: 'الوقت', r: orderClock(order), size: 28, bold: true },
  ];
  if (order.scheduledSlot) b.push({ t: 'text', s: `الموعد: ${order.scheduledSlot}`, size: 24, bold: true, box: true });
  if (rest.branchName) b.push({ t: 'text', s: rest.branchName, size: 18, center: true });

  if (kind === 'delivery') {
    const name = customerName(order);
    const area = customerArea(order);
    const addr = customerAddress(order);
    b.push({ t: 'hr' });
    if (name) b.push({ t: 'text', s: `الزبون: ${name}`, size: 22, bold: true });
    if (area) b.push({ t: 'text', s: `المنطقة: ${area}`, size: 24, bold: true });
    if (addr) b.push({ t: 'text', s: `العنوان: ${addr}`, size: 22, bold: true });
  }

  b.push({ t: 'hr' });
  for (const it of (order.items || []) as any[]) {
    b.push({ t: 'text', s: `${it.q}× ${it.n}`, size: 30, bold: true });
    const details = itemDetails(it);
    if (details.length) b.push({ t: 'text', s: `   ${details.join(' · ')}`, size: 22, bold: true });
    if (it.notes) b.push({ t: 'text', s: `ملاحظة: ${it.notes}`, size: 22, bold: true, box: true });
    b.push({ t: 'gap', h: 6 });
  }
  if (order.freeGiftName) b.push({ t: 'text', s: `هدية: ${order.freeGiftName}`, size: 26, bold: true });
  const notes = orderNotes(order);
  if (notes) {
    b.push({ t: 'hr' });
    b.push({ t: 'text', s: `ملاحظة الطلب: ${notes}`, size: 24, bold: true, box: true });
  }
  if (typeof order.needCutlery === 'boolean') {
    b.push({ t: 'text', s: `${isStore ? 'تغليف' : 'أدوات الطعام'}: ${order.needCutlery ? 'نعم' : 'لا'}`, size: 22, bold: true, center: true });
  }
  b.push({ t: 'gap', h: 10 });
  return b;
}

function receiptBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const cur = rest.currency || 'د.ع';
  const kind = orderKind(order);
  const b: Block[] = [{ t: 'text', s: rest.n || '', size: 28, bold: true, center: true }];
  if (rest.branchName) b.push({ t: 'text', s: rest.branchName, size: 18, center: true });
  if (rest.ph) b.push({ t: 'text', s: String(rest.ph), size: 18, center: true });
  b.push({ t: 'gap', h: 4 });
  b.push({ t: 'text', s: kind === 'delivery' ? 'وصل الدليفري' : 'وصل الزبون', size: 22, bold: true, center: true, invert: true });
  b.push({ t: 'text', s: orderNumber(order), size: 50, bold: true, center: true });
  b.push({ t: 'text', s: orderTypeLabel(order, isStore), size: 26, bold: true, center: true, box: true });
  b.push({ t: 'row', l: 'التاريخ', r: orderDate(order), size: 20 });
  b.push({ t: 'row', l: 'الوقت', r: orderClock(order), size: 20 });
  b.push({ t: 'hr' });

  const name = customerName(order);
  const phone = customerPhone(order);
  const area = customerArea(order);
  const addr = customerAddress(order);
  if (name) b.push({ t: 'text', s: `الاسم: ${name}`, size: 26, bold: true });
  if (phone) b.push({ t: 'row', l: 'الهاتف', r: phone, size: 30, bold: true });
  if (area) b.push({ t: 'text', s: `المنطقة: ${area}`, size: 24, bold: true });
  if (addr) b.push({ t: 'text', s: `العنوان: ${addr}`, size: 23, bold: true });
  const notes = orderNotes(order);
  if (notes) b.push({ t: 'text', s: `ملاحظة: ${notes}`, size: 21, bold: true, box: true });
  if (name || phone || area || addr || notes) b.push({ t: 'hr' });

  for (const it of (order.items || []) as any[]) {
    const unit = Number(it.pr || it.p || 0);
    b.push({ t: 'row', l: `${it.q}× ${it.n}`, r: num(unit * Number(it.q || 1)), size: 21, bold: true });
    const details = itemDetails(it);
    if (details.length) b.push({ t: 'text', s: `   ${details.join(' · ')}`, size: 17 });
  }
  if (order.freeGiftName) b.push({ t: 'row', l: `هدية: ${order.freeGiftName}`, r: 'مجاناً', size: 20 });
  b.push({ t: 'hr' });

  const add = (label: string, v: unknown, neg = false) => {
    if (Number(v || 0) > 0) b.push({ t: 'row', l: label, r: `${neg ? '-' : ''}${num(v)}`, size: 21 });
  };
  add('التوصيل', deliveryFee(order));
  add('الخدمة والتغليف', order.serviceFee);
  add('إكرامية', order.tipAmount);
  add(`خصم الأصناف${order.menuDiscountLabel ? ` (${order.menuDiscountLabel})` : ''}`, order.itemsDiscountTotal, true);
  add(`خصم${order.couponCode ? ` (${order.couponCode})` : ''}`, order.discount, true);
  add('خصم الطلب الأول', order.firstOrderDiscount, true);
  add(order.spinRewardLabel || 'خصم عجلة الحظ', order.spinDiscount, true);
  add(order.pickupDiscountLabel || 'خصم الاستلام', order.pickupDiscount, true);
  add(order.dineInDiscountLabel || 'خصم الصالة', order.dineInDiscount, true);
  b.push({ t: 'text', s: `الإجمالي: ${num(order.tot || order.total || 0)} ${cur}`, size: 32, bold: true, center: true, box: true });

  const codes = locationCodes(order);
  if (codes.length) {
    b.push({ t: 'gap', h: 6 });
    b.push({ t: 'text', s: 'صوّر الكود لفتح موقع الزبون', size: 19, bold: true, center: true });
    b.push({ t: 'qr', codes });
  }
  b.push({ t: 'gap', h: 6 });
  b.push({ t: 'text', s: 'شكراً لطلبكم', size: 18, center: true });
  b.push({ t: 'gap', h: 8 });
  return b;
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

function font(size: number, bold?: boolean): string {
  return `${bold ? '700' : '400'} ${size}px ${FONT}`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [''];
}

function drawQr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number): void {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const quiet = 2;
  const cell = Math.floor(size / (n + quiet * 2));
  const off = Math.floor((size - cell * n) / 2);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) ctx.fillRect(x + off + c * cell, y + off + r * cell, cell, cell);
    }
  }
}

/** Lays out (and, with draw=true, paints) the blocks; returns the height used. */
function layout(ctx: CanvasRenderingContext2D, blocks: Block[], draw: boolean): number {
  let y = PAD;
  const inner = TICKET_WIDTH - PAD * 2;
  ctx.direction = 'rtl';
  for (const bl of blocks) {
    if (bl.t === 'gap') {
      y += bl.h;
      continue;
    }
    if (bl.t === 'hr') {
      if (draw) {
        ctx.save();
        ctx.setLineDash([7, 4]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#000';
        ctx.beginPath();
        ctx.moveTo(PAD, y + 8);
        ctx.lineTo(TICKET_WIDTH - PAD, y + 8);
        ctx.stroke();
        ctx.restore();
      }
      y += 16;
      continue;
    }
    if (bl.t === 'qr') {
      const count = bl.codes.length;
      const size = count > 1 ? 176 : 220;
      const labelH = 26;
      if (draw) {
        bl.codes.forEach((code, i) => {
          const slot = inner / count;
          const x = TICKET_WIDTH - PAD - slot * (i + 1) + (slot - size) / 2;
          drawQr(ctx, code.url, x, y, size);
          ctx.font = font(19, true);
          ctx.textAlign = 'center';
          ctx.fillStyle = '#000';
          ctx.fillText(code.label, x + size / 2, y + size + 20);
        });
      }
      y += size + labelH;
      continue;
    }
    const lh = Math.round(bl.size * 1.42);
    ctx.font = font(bl.size, bl.bold);
    if (bl.t === 'row') {
      const rW = Math.min(ctx.measureText(bl.r).width, inner * 0.6);
      const lines = wrap(ctx, bl.l, inner - rW - 12);
      if (draw) {
        ctx.fillStyle = '#000';
        ctx.textAlign = 'right';
        lines.forEach((ln, i) => ctx.fillText(ln, TICKET_WIDTH - PAD, y + lh * (i + 1) - lh * 0.28));
        ctx.textAlign = 'left';
        ctx.fillText(bl.r, PAD, y + lh - lh * 0.28, inner * 0.6);
      }
      y += lh * lines.length;
      continue;
    }
    const boxPad = bl.box || bl.invert ? 8 : 0;
    const lines = wrap(ctx, bl.s, inner - boxPad * 2);
    const h = lh * lines.length + boxPad;
    if (draw) {
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      const bw = bl.center ? Math.min(inner, widest + boxPad * 2 + 14) : inner;
      const bx = bl.center ? (TICKET_WIDTH - bw) / 2 : PAD;
      if (bl.invert) {
        ctx.fillStyle = '#000';
        ctx.fillRect(bx, y, bw, h);
      } else if (bl.box) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#000';
        ctx.strokeRect(bx + 1.5, y + 1.5, bw - 3, h - 3);
      }
      ctx.fillStyle = bl.invert ? '#fff' : '#000';
      lines.forEach((ln, i) => {
        const by = y + boxPad / 2 + lh * (i + 1) - lh * 0.28;
        if (bl.center) {
          ctx.textAlign = 'center';
          ctx.fillText(ln, TICKET_WIDTH / 2, by);
        } else {
          ctx.textAlign = 'right';
          ctx.fillText(ln, TICKET_WIDTH - PAD - boxPad, by);
        }
      });
    }
    y += h + (boxPad ? 5 : 0);
  }
  return y + PAD;
}

/** Draws one ticket and returns it as a base64 PNG (no data: prefix). */
export function renderTicketPng(blocks: Block[]): string {
  const canvas = document.createElement('canvas');
  canvas.width = TICKET_WIDTH;
  canvas.height = 10;
  let ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  const height = Math.ceil(layout(ctx, blocks, false));
  canvas.height = height;
  ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, TICKET_WIDTH, height);
  ctx.textBaseline = 'alphabetic';
  layout(ctx, blocks, true);
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

export function kitchenTicketPng(order: Order, rest: Restaurant, isStore = false): string {
  return renderTicketPng(kitchenBlocks(order, rest, isStore));
}

export function receiptTicketPng(order: Order, rest: Restaurant, isStore = false): string {
  return renderTicketPng(receiptBlocks(order, rest, isStore));
}
