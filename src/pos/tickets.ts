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
  | { t: 'qr'; codes: Array<{ url: string; label: string }> }
  /** right: restaurant (+ branch under it) · middle: order type · left: order number */
  | { t: 'head3'; name: string; branch: string; type: string; number: string; big?: boolean }
  /** centered pair: right text | left text */
  | { t: 'pair'; right: string; left: string; size: number };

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

/** wa.me number: Arabic digits → latin, 07… → 9647… */
export function waNumber(p: string): string {
  let clean = String(p || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\D/g, '');
  if (clean.startsWith('00')) clean = clean.slice(2);
  else if (clean.startsWith('0')) clean = `964${clean.slice(1)}`;
  else if (!clean.startsWith('964') && /^7[5-9]/.test(clean)) clean = `964${clean}`;
  return clean;
}

export function customerLatLng(o: Order): { lat: number; lng: number } | null {
  const lat = Number(o.lat ?? o.cu?.lat);
  const lng = Number(o.lng ?? o.cu?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) ? { lat, lng } : null;
}

/** A maps link the customer attached or wrote in the address/notes. */
export function customerMapLink(o: Order): string {
  const direct = [o.mapUrl, o.locationUrl, o.cu?.mapUrl, o.cu?.locationUrl].find(
    (v) => typeof v === 'string' && /^https?:\/\//i.test(v.trim())
  );
  if (direct) return String(direct).trim();
  const pool = [customerAddress(o), orderNotes(o)].join(' ');
  return (
    (pool.match(/https?:\/\/[^\s]+/gi) || [])
      .map((u) => u.replace(/[),.;]+$/, ''))
      .find((u) => /maps\.google|google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl|waze\.com/i.test(u)) || ''
  );
}

/** Codes for the driver: Waze (customer location) + WhatsApp (chat with the customer). */
export function driverCodes(o: Order): Array<{ url: string; label: string }> {
  const out: Array<{ url: string; label: string }> = [];
  const ll = customerLatLng(o);
  if (ll) out.push({ url: `https://waze.com/ul?ll=${ll.lat},${ll.lng}&navigate=yes`, label: 'Waze — الموقع' });
  else {
    const link = customerMapLink(o);
    if (link) out.push({ url: link, label: 'الموقع' });
  }
  const phone = waNumber(customerPhone(o));
  if (phone.length >= 10) out.push({ url: `https://wa.me/${phone}`, label: 'واتساب الزبون' });
  return out;
}

/** Links shown on screen (Google Maps / Waze / WhatsApp). */
export function locationCodes(o: Order): Array<{ url: string; label: string }> {
  const ll = customerLatLng(o);
  if (ll) {
    return [
      { url: `https://www.google.com/maps?q=${ll.lat},${ll.lng}`, label: 'Google Maps' },
      { url: `https://waze.com/ul?ll=${ll.lat},${ll.lng}&navigate=yes`, label: 'Waze' },
    ];
  }
  const link = customerMapLink(o);
  return link ? [{ url: link, label: 'الموقع' }] : [];
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------

const SITE = 'menuplus.io';

/** Part 1 — MenuPlus bar, restaurant · type · number, then time | date. */
function headerBlocks(order: Order, rest: Restaurant, isStore: boolean, title: string, big: boolean): Block[] {
  return [
    { t: 'text', s: 'منيو بلس', size: big ? 30 : 26, bold: true, center: true, invert: true },
    { t: 'text', s: title, size: big ? 20 : 18, bold: true, center: true },
    { t: 'gap', h: 4 },
    {
      t: 'head3',
      name: rest.n || '',
      branch: rest.branchName || '',
      type: orderTypeLabel(order, isStore),
      number: orderNumber(order),
      big,
    },
    { t: 'gap', h: 6 },
    { t: 'pair', right: orderClock(order), left: orderDate(order), size: big ? 24 : 21 },
  ];
}

/** Part 2 — items with prices, notes, delivery, discounts and total. */
function orderBlocks(order: Order, rest: Restaurant, big: boolean): Block[] {
  const cur = rest.currency || 'د.ع';
  const b: Block[] = [{ t: 'hr' }];
  for (const it of (order.items || []) as any[]) {
    const unit = Number(it.pr || it.p || 0);
    b.push({ t: 'row', l: `${it.q}× ${it.n}`, r: num(unit * Number(it.q || 1)), size: big ? 27 : 22, bold: true });
    const details = itemDetails(it);
    if (details.length) b.push({ t: 'text', s: `   ${details.join(' · ')}`, size: big ? 21 : 18, bold: big });
    if (it.notes) b.push({ t: 'text', s: `ملاحظة: ${it.notes}`, size: big ? 22 : 19, bold: true, box: true });
    if (big) b.push({ t: 'gap', h: 8 });
  }
  if (order.freeGiftName) b.push({ t: 'row', l: `هدية: ${order.freeGiftName}`, r: 'مجاناً', size: big ? 24 : 20, bold: true });
  const notes = orderNotes(order);
  if (notes) b.push({ t: 'text', s: `ملاحظة الطلب: ${notes}`, size: big ? 23 : 20, bold: true, box: true });
  if (typeof order.needCutlery === 'boolean') {
    b.push({ t: 'text', s: `أدوات الطعام: ${order.needCutlery ? 'نعم' : 'لا'}`, size: big ? 20 : 18, bold: true });
  }
  b.push({ t: 'hr' });
  const add = (label: string, v: unknown, neg = false) => {
    if (Number(v || 0) > 0) b.push({ t: 'row', l: label, r: `${neg ? '-' : ''}${num(v)}`, size: big ? 22 : 20, bold: true });
  };
  if (orderKind(order) === 'delivery') {
    const zone = String(order.cu?.area || order.area || '').trim();
    const fee = deliveryFee(order);
    b.push({ t: 'row', l: `التوصيل${zone ? ` — ${zone}` : ''}`, r: fee > 0 ? num(fee) : 'مجاني', size: big ? 22 : 20, bold: true });
  }
  add('الخدمة والتغليف', order.serviceFee);
  add('إكرامية', order.tipAmount);
  add(`خصم الأصناف${order.menuDiscountLabel ? ` (${order.menuDiscountLabel})` : ''}`, order.itemsDiscountTotal, true);
  add(`خصم${order.couponCode ? ` (${order.couponCode})` : ''}`, order.discount, true);
  add('خصم الطلب الأول', order.firstOrderDiscount, true);
  add(order.spinRewardLabel || 'خصم عجلة الحظ', order.spinDiscount, true);
  add(order.pickupDiscountLabel || 'خصم الاستلام', order.pickupDiscount, true);
  add(order.dineInDiscountLabel || 'خصم الصالة', order.dineInDiscount, true);
  b.push({ t: 'row', l: 'المجموع', r: `${num(order.tot || order.total || 0)} ${cur}`, size: big ? 32 : 30, bold: true });
  return b;
}

function footerBlocks(): Block[] {
  return [
    { t: 'gap', h: 10 },
    { t: 'text', s: `بواسطة منيو بلس — ${SITE}`, size: 17, center: true },
    { t: 'gap', h: 10 },
  ];
}

function kitchenBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const b: Block[] = [...headerBlocks(order, rest, isStore, 'وصل المطبخ', true)];
  if (order.scheduledSlot) b.push({ t: 'text', s: `الموعد: ${order.scheduledSlot}`, size: 24, bold: true, center: true, box: true });
  b.push(...orderBlocks(order, rest, true));
  // Part 3 — customer: name, phone, area only
  const name = customerName(order);
  const phone = customerPhone(order);
  const area = customerArea(order);
  if (name || phone || area) {
    b.push({ t: 'hr' });
    if (name) b.push({ t: 'row', l: 'الزبون', r: name, size: 22, bold: true });
    if (phone) b.push({ t: 'row', l: 'الهاتف', r: phone, size: 22, bold: true });
    if (area) b.push({ t: 'row', l: 'المنطقة', r: area, size: 22, bold: true });
  }
  b.push(...footerBlocks());
  return b;
}

function receiptBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const kind = orderKind(order);
  const b: Block[] = [...headerBlocks(order, rest, isStore, kind === 'delivery' ? 'وصل الدليفري' : 'وصل الزبون', false)];
  b.push(...orderBlocks(order, rest, false));
  // Part 3 — everything the driver needs
  const name = customerName(order);
  const phone = customerPhone(order);
  const area = customerArea(order);
  const addr = customerAddress(order);
  b.push({ t: 'hr' });
  if (name) b.push({ t: 'text', s: `الاسم: ${name}`, size: 26, bold: true });
  if (phone) b.push({ t: 'row', l: 'الهاتف', r: phone, size: 28, bold: true });
  if (area) b.push({ t: 'text', s: `المنطقة: ${area}`, size: 24, bold: true });
  if (addr) b.push({ t: 'text', s: `العنوان: ${addr}`, size: 23, bold: true });
  const codes = driverCodes(order);
  if (codes.length) {
    b.push({ t: 'gap', h: 8 });
    b.push({ t: 'text', s: 'صوّر الكود بالموبايل', size: 19, bold: true, center: true });
    b.push({ t: 'qr', codes });
  }
  b.push(...footerBlocks());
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
    if (bl.t === 'head3') {
      const rightW = inner * 0.4;
      const midW = inner * 0.3;
      const leftW = inner - rightW - midW;
      const nameSize = bl.big ? 24 : 22;
      ctx.font = font(nameSize, true);
      const nameLines = wrap(ctx, bl.name, rightW - 4);
      const nameLh = Math.round(nameSize * 1.3);
      const branchH = bl.branch ? 22 : 0;
      ctx.font = font(bl.big ? 22 : 20, true);
      const typeLines = wrap(ctx, bl.type, midW - 14);
      const typeLh = Math.round((bl.big ? 22 : 20) * 1.3);
      const numSize = bl.big ? 44 : 38;
      const h = Math.max(nameLines.length * nameLh + branchH, typeLines.length * typeLh + 12, numSize * 1.2);
      if (draw) {
        ctx.fillStyle = '#000';
        // right column: restaurant + branch
        ctx.textAlign = 'right';
        ctx.font = font(nameSize, true);
        nameLines.forEach((ln, i) => ctx.fillText(ln, TICKET_WIDTH - PAD, y + nameLh * (i + 1) - 6));
        if (bl.branch) {
          ctx.font = font(16, false);
          ctx.fillText(bl.branch, TICKET_WIDTH - PAD, y + nameLines.length * nameLh + 16, rightW);
        }
        // middle: order type in a box
        const midX = PAD + leftW;
        const boxH = typeLines.length * typeLh + 10;
        const boxY = y + (h - boxH) / 2;
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#000';
        ctx.strokeRect(midX + 2, boxY, midW - 4, boxH);
        ctx.font = font(bl.big ? 22 : 20, true);
        ctx.textAlign = 'center';
        typeLines.forEach((ln, i) => ctx.fillText(ln, midX + midW / 2, boxY + 5 + typeLh * (i + 1) - 6));
        // left: order number
        ctx.font = font(numSize, true);
        ctx.textAlign = 'left';
        ctx.fillText(bl.number, PAD, y + h / 2 + numSize * 0.36, leftW - 4);
      }
      y += h;
      continue;
    }
    if (bl.t === 'pair') {
      const lh = Math.round(bl.size * 1.4);
      if (draw) {
        ctx.font = font(bl.size, true);
        ctx.fillStyle = '#000';
        const cx = TICKET_WIDTH / 2;
        ctx.textAlign = 'left';
        ctx.fillText(bl.right, cx + 14, y + lh - 8);
        ctx.textAlign = 'right';
        ctx.fillText(bl.left, cx - 14, y + lh - 8);
        ctx.fillRect(cx - 1, y + 6, 2, lh - 8);
      }
      y += lh;
      continue;
    }
    if (bl.t === 'qr') {
      const count = bl.codes.length;
      const size = count > 1 ? 176 : 230;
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
