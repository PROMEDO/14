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

import { localPhone } from '../utils/localPhone';
import QRCode from 'qrcode';
import type { Order, Restaurant } from '../types';

export const TICKET_WIDTH = 384;
const PAD = 6;
const FONT = '"Noto Sans Arabic", "Noto Naskh Arabic", Tahoma, Arial, sans-serif';

type Block =
  | { t: 'text'; s: string; size: number; bold?: boolean; center?: boolean; muted?: boolean }
  | { t: 'row'; l: string; r: string; size: number }
  | { t: 'total'; l: string; r: string; size: number }
  | { t: 'kv'; k: string; v: string; size: number }
  | { t: 'item'; q: string; name: string; price: string; details: string; note: string; big?: boolean }
  | { t: 'note'; s: string; size: number; center?: boolean }
  | { t: 'section'; s: string }
  | { t: 'logo' }
  | { t: 'line'; heavy?: boolean; dotted?: boolean }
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
  return localPhone(o.phone || o.cu?.ph || '');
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

// Platform logo (black on white, made for thermal paper). Loaded once; tickets fall back to text until it is ready.
let logo: HTMLImageElement | null = null;
if (typeof Image !== 'undefined') {
  const img = new Image();
  img.onload = () => (logo = img);
  img.src = '/pos/ticket-logo.png';
}

/**
 * One calm type scale for both tickets (the kitchen one is a bit larger so it reads from a distance).
 * Regular weight for labels/details, bold only for what matters: number, items, prices, total.
 */
function scale(big: boolean) {
  return big
    ? { title: 22, name: 22, num: 44, type: 20, meta: 21, item: 25, detail: 20, note: 20, row: 21, total: 28, label: 18 }
    : { title: 21, name: 21, num: 40, type: 19, meta: 20, item: 22, detail: 19, note: 19, row: 21, total: 27, label: 18 };
}

/** Part 1 — logo, ticket name, restaurant · type · number, then time | date. */
function headerBlocks(order: Order, rest: Restaurant, isStore: boolean, title: string, big: boolean): Block[] {
  const z = scale(big);
  return [
    { t: 'logo' },
    { t: 'text', s: title, size: z.title, center: true, muted: true },
    { t: 'line', heavy: true },
    {
      t: 'head3',
      name: rest.n || '',
      branch: rest.branchName || '',
      type: orderTypeLabel(order, isStore),
      number: orderNumber(order),
      big,
    },
    { t: 'pair', right: orderClock(order), left: orderDate(order), size: z.meta },
    { t: 'line', heavy: true },
  ];
}

/** Part 2 — items with prices, notes, delivery, discounts and total. */
function orderBlocks(order: Order, rest: Restaurant, big: boolean): Block[] {
  const z = scale(big);
  const cur = rest.currency || 'د.ع';
  const b: Block[] = [];
  const items = (order.items || []) as any[];
  items.forEach((it, i) => {
    const unit = Number(it.pr || it.p || 0);
    b.push({
      t: 'item',
      q: `${it.q || 1}×`,
      name: String(it.n || ''),
      price: num(unit * Number(it.q || 1)),
      details: itemDetails(it).join(' · '),
      note: String(it.notes || ''),
      big,
    });
    if (i < items.length - 1) b.push({ t: 'line', dotted: true });
  });
  if (order.freeGiftName) b.push({ t: 'row', l: `هدية: ${order.freeGiftName}`, r: 'مجاناً', size: z.row });
  const notes = orderNotes(order);
  if (notes) b.push({ t: 'note', s: `ملاحظة الطلب: ${notes}`, size: z.note });
  if (typeof order.needCutlery === 'boolean') {
    b.push({ t: 'text', s: `أدوات الطعام: ${order.needCutlery ? 'نعم' : 'لا'}`, size: z.detail });
  }
  b.push({ t: 'line' });
  const add = (label: string, v: unknown, neg = false) => {
    if (Number(v || 0) > 0) b.push({ t: 'row', l: label, r: `${neg ? '-' : ''}${num(v)}`, size: z.row });
  };
  if (orderKind(order) === 'delivery') {
    const zone = String(order.cu?.area || order.area || '').trim();
    const fee = deliveryFee(order);
    b.push({ t: 'row', l: `التوصيل${zone ? ` — ${zone}` : ''}`, r: fee > 0 ? num(fee) : 'مجاني', size: z.row });
  }
  add('الخدمة والتغليف', order.serviceFee);
  add('إكرامية', order.tipAmount);
  add(`خصم الأصناف${order.menuDiscountLabel ? ` (${order.menuDiscountLabel})` : ''}`, order.itemsDiscountTotal, true);
  add(`خصم${order.couponCode ? ` (${order.couponCode})` : ''}`, order.discount, true);
  add('خصم الطلب الأول', order.firstOrderDiscount, true);
  add(order.spinRewardLabel || 'خصم عجلة الحظ', order.spinDiscount, true);
  add(order.pickupDiscountLabel || 'خصم الاستلام', order.pickupDiscount, true);
  add(order.dineInDiscountLabel || 'خصم الصالة', order.dineInDiscount, true);
  b.push({ t: 'total', l: 'المجموع', r: `${num(order.tot || order.total || 0)} ${cur}`, size: z.total });
  return b;
}

function footerBlocks(): Block[] {
  return [
    { t: 'gap', h: 14 },
    { t: 'text', s: `بواسطة منيو بلس · ${SITE}`, size: 18, center: true, muted: true },
    { t: 'gap', h: 18 },
  ];
}

function kitchenBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const z = scale(true);
  const b: Block[] = [...headerBlocks(order, rest, isStore, 'وصل المطبخ', true)];
  if (order.scheduledSlot) b.push({ t: 'note', s: `الموعد: ${order.scheduledSlot}`, size: z.note, center: true });
  b.push(...orderBlocks(order, rest, true));
  // Part 3 — customer: name, phone, area only
  const name = customerName(order);
  const phone = customerPhone(order);
  const area = customerArea(order);
  if (name || phone || area) {
    b.push({ t: 'line', heavy: true });
    b.push({ t: 'section', s: 'الزبون' });
    if (name) b.push({ t: 'kv', k: 'الاسم', v: name, size: z.row });
    if (phone) b.push({ t: 'kv', k: 'الهاتف', v: phone, size: z.row });
    if (area) b.push({ t: 'kv', k: 'المنطقة', v: area, size: z.row });
  }
  b.push(...footerBlocks());
  return b;
}

function receiptBlocks(order: Order, rest: Restaurant, isStore: boolean): Block[] {
  const z = scale(false);
  const kind = orderKind(order);
  const b: Block[] = [...headerBlocks(order, rest, isStore, kind === 'delivery' ? 'وصل الدليفري' : 'وصل الكاشير', false)];
  b.push(...orderBlocks(order, rest, false));
  // Part 3 — everything the driver needs
  const name = customerName(order);
  const phone = customerPhone(order);
  const area = customerArea(order);
  const addr = customerAddress(order);
  b.push({ t: 'line', heavy: true });
  b.push({ t: 'section', s: kind === 'delivery' ? 'معلومات التوصيل' : 'الزبون' });
  if (name) b.push({ t: 'kv', k: 'الاسم', v: name, size: z.row });
  if (phone) b.push({ t: 'kv', k: 'الهاتف', v: phone, size: 23 });
  if (area) b.push({ t: 'kv', k: 'المنطقة', v: area, size: z.row });
  if (addr) b.push({ t: 'kv', k: 'العنوان', v: addr, size: z.row });
  const codes = driverCodes(order);
  if (codes.length) {
    b.push({ t: 'gap', h: 10 });
    b.push({ t: 'qr', codes });
  }
  b.push(...footerBlocks());
  return b;
}

// ---------------------------------------------------------------------------
// Canvas
// ---------------------------------------------------------------------------

const INK = '#000';
// Thermal paper cannot print grey (it comes out faint and broken), so every text is pure black.
const SOFT = '#000';

let fontIsBold = false;
function font(size: number, bold?: boolean): string {
  fontIsBold = Boolean(bold);
  return `${bold ? '700' : '400'} ${size}px ${FONT}`;
}

/**
 * Regular-weight text prints too thin on the SUNMI thermal head, so it gets a thin outline of the same
 * colour: thicker and clearer, but still visibly lighter than the bold lines (keeps the visual hierarchy).
 */
function thickenRegularText(ctx: CanvasRenderingContext2D): void {
  const fill = ctx.fillText.bind(ctx);
  ctx.fillText = (text: string, x: number, y: number, maxWidth?: number) => {
    if (maxWidth === undefined) fill(text, x, y);
    else fill(text, x, y, maxWidth);
    if (fontIsBold) return;
    ctx.save();
    ctx.lineWidth = 0.9;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle;
    if (maxWidth === undefined) ctx.strokeText(text, x, y);
    else ctx.strokeText(text, x, y, maxWidth);
    ctx.restore();
  };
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

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawQr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number): void {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const quiet = 2;
  const cell = Math.floor(size / (n + quiet * 2));
  const off = Math.floor((size - cell * n) / 2);
  ctx.fillStyle = INK;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) ctx.fillRect(x + off + c * cell, y + off + r * cell, cell, cell);
    }
  }
}

/** Lays out (and, with draw=true, paints) the blocks; returns the height used. */
function layout(ctx: CanvasRenderingContext2D, blocks: Block[], draw: boolean): number {
  let y = PAD + 4;
  const R = TICKET_WIDTH - PAD; // right edge (RTL start)
  const inner = TICKET_WIDTH - PAD * 2;
  ctx.direction = 'rtl';
  ctx.fillStyle = INK;
  for (const bl of blocks) {
    switch (bl.t) {
      case 'gap':
        y += bl.h;
        break;
      case 'logo': {
        const w = 150;
        const h = logo ? Math.round((logo.height * w) / logo.width) : 34;
        if (draw) {
          if (logo) ctx.drawImage(logo, (TICKET_WIDTH - w) / 2, y, w, h);
          else {
            ctx.font = font(30, true);
            ctx.textAlign = 'center';
            ctx.fillText('منيو بلس', TICKET_WIDTH / 2, y + 28);
          }
        }
        y += h + 6;
        break;
      }
      case 'line': {
        const h = bl.heavy ? 18 : 14;
        if (draw) {
          ctx.save();
          ctx.strokeStyle = INK;
          ctx.lineWidth = bl.heavy ? 2.5 : 1.5;
          if (bl.dotted) ctx.setLineDash([2, 5]);
          else if (!bl.heavy) ctx.setLineDash([8, 5]);
          ctx.beginPath();
          ctx.moveTo(PAD, y + h / 2);
          ctx.lineTo(R, y + h / 2);
          ctx.stroke();
          ctx.restore();
        }
        y += h;
        break;
      }
      case 'section': {
        if (draw) {
          ctx.font = font(19, true);
          ctx.textAlign = 'right';
          ctx.fillStyle = SOFT;
          ctx.fillText(bl.s, R, y + 20);
          ctx.fillStyle = INK;
        }
        y += 30;
        break;
      }
      case 'head3': {
        const z = scale(Boolean(bl.big));
        const rightW = inner * 0.42;
        const midW = inner * 0.28;
        const leftW = inner - rightW - midW;
        ctx.font = font(z.name, true);
        const nameLines = wrap(ctx, bl.name, rightW - 4);
        const nameLh = Math.round(z.name * 1.3);
        const branchH = bl.branch ? 25 : 0;
        ctx.font = font(z.type, true);
        const typeLines = wrap(ctx, bl.type, midW - 16);
        const typeLh = Math.round(z.type * 1.3);
        const h = Math.max(nameLines.length * nameLh + branchH, typeLines.length * typeLh + 14, z.num * 1.15) + 6;
        if (draw) {
          ctx.fillStyle = INK;
          ctx.textAlign = 'right';
          ctx.font = font(z.name, true);
          const nameTop = y + (h - (nameLines.length * nameLh + branchH)) / 2;
          nameLines.forEach((ln, i) => ctx.fillText(ln, R, nameTop + nameLh * (i + 1) - 6));
          if (bl.branch) {
            ctx.font = font(18, false);
            ctx.fillStyle = SOFT;
            ctx.fillText(bl.branch, R, nameTop + nameLines.length * nameLh + 15, rightW);
            ctx.fillStyle = INK;
          }
          const midX = PAD + leftW;
          const boxH = typeLines.length * typeLh + 12;
          const boxY = y + (h - boxH) / 2;
          ctx.lineWidth = 2;
          ctx.strokeStyle = INK;
          roundRect(ctx, midX + 4, boxY, midW - 8, boxH, 10);
          ctx.stroke();
          ctx.font = font(z.type, true);
          ctx.textAlign = 'center';
          typeLines.forEach((ln, i) => ctx.fillText(ln, midX + midW / 2, boxY + 6 + typeLh * (i + 1) - 6));
          ctx.font = font(z.num, true);
          ctx.textAlign = 'left';
          ctx.fillText(bl.number, PAD, y + h / 2 + z.num * 0.36, leftW - 4);
        }
        y += h;
        break;
      }
      case 'pair': {
        // Time in a solid black box (white text, same shape as the order-type box) + date, centred as one group.
        const boxH = Math.round(bl.size * 1.3) + 12;
        const h = boxH + 10;
        if (draw) {
          ctx.font = font(bl.size, true);
          const timeW = ctx.measureText(bl.right).width + 32;
          ctx.font = font(bl.size, false);
          const dateW = ctx.measureText(bl.left).width;
          const gap = 18;
          const left = (TICKET_WIDTH - (dateW + gap + timeW)) / 2;
          const boxX = left + dateW + gap;
          const boxY = y + 5;
          const baseY = boxY + boxH / 2 + bl.size * 0.36;
          ctx.fillStyle = INK;
          ctx.textAlign = 'left';
          ctx.fillText(bl.left, left, baseY);
          roundRect(ctx, boxX, boxY, timeW, boxH, 10);
          ctx.fill();
          ctx.font = font(bl.size, true);
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.fillText(bl.right, boxX + timeW / 2, baseY);
          ctx.fillStyle = INK;
        }
        y += h;
        break;
      }
      case 'item': {
        const z = scale(Boolean(bl.big));
        const qW = bl.big ? 44 : 38; // quantity column on the right
        ctx.font = font(z.item, true);
        const priceW = ctx.measureText(bl.price).width;
        const nameW = inner - qW - priceW - 14;
        const lines = wrap(ctx, bl.name, nameW);
        const lh = Math.round(z.item * 1.38);
        ctx.font = font(z.detail, false);
        const det = bl.details ? wrap(ctx, bl.details, nameW) : [];
        const dlh = Math.round(z.detail * 1.4);
        ctx.font = font(z.note, true);
        const noteLines = bl.note ? wrap(ctx, `ملاحظة: ${bl.note}`, nameW - 16) : [];
        const nlh = Math.round(z.note * 1.4);
        const noteH = noteLines.length ? noteLines.length * nlh + 10 : 0;
        if (draw) {
          ctx.fillStyle = INK;
          ctx.font = font(z.item, true);
          ctx.textAlign = 'right';
          ctx.fillText(bl.q, R, y + lh - lh * 0.28);
          lines.forEach((ln, i) => ctx.fillText(ln, R - qW, y + lh * (i + 1) - lh * 0.28));
          ctx.textAlign = 'left';
          ctx.fillText(bl.price, PAD, y + lh - lh * 0.28);
          let yy = y + lh * lines.length;
          ctx.font = font(z.detail, false);
          ctx.textAlign = 'right';
          ctx.fillStyle = SOFT;
          det.forEach((ln, i) => ctx.fillText(ln, R - qW, yy + dlh * (i + 1) - dlh * 0.3));
          ctx.fillStyle = INK;
          yy += det.length * dlh;
          if (noteLines.length) {
            yy += 4;
            const bx = PAD + priceW + 14;
            const bw = R - qW - bx;
            ctx.lineWidth = 1.8;
            roundRect(ctx, bx, yy, bw, noteH - 4, 8);
            ctx.stroke();
            ctx.font = font(z.note, true);
            noteLines.forEach((ln, i) => ctx.fillText(ln, R - qW - 8, yy + 4 + nlh * (i + 1) - nlh * 0.3));
          }
        }
        y += lh * lines.length + det.length * dlh + (noteH ? noteH + 4 : 0) + 2;
        break;
      }
      case 'note': {
        ctx.font = font(bl.size, true);
        const lines = wrap(ctx, bl.s, inner - 20);
        const lh = Math.round(bl.size * 1.4);
        const h = lines.length * lh + 12;
        if (draw) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = INK;
          roundRect(ctx, PAD + 1, y + 4, inner - 2, h, 10);
          ctx.stroke();
          ctx.fillStyle = INK;
          ctx.textAlign = bl.center ? 'center' : 'right';
          lines.forEach((ln, i) =>
            ctx.fillText(ln, bl.center ? TICKET_WIDTH / 2 : R - 10, y + 10 + lh * (i + 1) - lh * 0.3)
          );
        }
        y += h + 10;
        break;
      }
      case 'row':
      case 'total':
      case 'kv': {
        const isTotal = bl.t === 'total';
        const label = bl.t === 'kv' ? bl.k : bl.l;
        const value = bl.t === 'kv' ? bl.v : bl.r;
        const lh = Math.round(bl.size * 1.45);
        ctx.font = font(bl.size, true);
        const vW = Math.min(ctx.measureText(value).width, inner * 0.62);
        ctx.font = font(bl.size, isTotal);
        const lines = wrap(ctx, label, inner - vW - 14);
        const pad = isTotal ? 6 : 0;
        if (draw) {
          ctx.fillStyle = INK;
          ctx.textAlign = 'right';
          ctx.font = font(bl.size, isTotal);
          lines.forEach((ln, i) => ctx.fillText(ln, R, y + pad + lh * (i + 1) - lh * 0.28));
          ctx.font = font(bl.size, true);
          ctx.textAlign = 'left';
          ctx.fillText(value, PAD, y + pad + lh - lh * 0.28, inner * 0.62);
        }
        y += lh * lines.length + pad * 2;
        break;
      }
      case 'qr': {
        const count = bl.codes.length;
        const size = count > 1 ? 170 : 220;
        const labelH = 30;
        if (draw) {
          bl.codes.forEach((code, i) => {
            const slot = inner / count;
            const x = R - slot * (i + 1) + (slot - size) / 2;
            drawQr(ctx, code.url, x, y, size);
            ctx.font = font(18, true);
            ctx.textAlign = 'center';
            ctx.fillStyle = INK;
            ctx.fillText(code.label, x + size / 2, y + size + 22);
          });
        }
        y += size + labelH;
        break;
      }
      case 'text': {
        const lh = Math.round(bl.size * 1.42);
        ctx.font = font(bl.size, bl.bold);
        const lines = wrap(ctx, bl.s, inner);
        if (draw) {
          ctx.fillStyle = bl.muted ? SOFT : INK;
          ctx.textAlign = bl.center ? 'center' : 'right';
          lines.forEach((ln, i) => ctx.fillText(ln, bl.center ? TICKET_WIDTH / 2 : R, y + lh * (i + 1) - lh * 0.28));
          ctx.fillStyle = INK;
        }
        y += lh * lines.length;
        break;
      }
    }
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
  thickenRegularText(ctx);
  layout(ctx, blocks, true);
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
}

export function kitchenTicketPng(order: Order, rest: Restaurant, isStore = false): string {
  return renderTicketPng(kitchenBlocks(order, rest, isStore));
}

export function receiptTicketPng(order: Order, rest: Restaurant, isStore = false): string {
  return renderTicketPng(receiptBlocks(order, rest, isStore));
}


/** End-of-day report: orders count, sales, and top 5 items of one business day. */
export function dailyReportPng(
  rest: Restaurant,
  dayLabel: string,
  title: string,
  stats: { orders: number; sales: number; cancelled: number; top: Array<{ name: string; qty: number }> }
): string {
  const z = scale(true);
  const cur = rest.currency || 'د.ع';
  const b: Block[] = [
    { t: 'logo' },
    { t: 'gap', h: 10 },
    { t: 'text', s: title || 'تقرير نهاية الدوام', size: 36, center: true, bold: true },
    { t: 'gap', h: 6 },
    { t: 'text', s: [rest.n || '', rest.branchName || ''].filter(Boolean).join(' — '), size: z.name, center: true },
    { t: 'gap', h: 8 },
    { t: 'text', s: dayLabel, size: 34, center: true, bold: true },
    { t: 'gap', h: 10 },
    { t: 'line', heavy: true },
    { t: 'gap', h: 10 },
    { t: 'total', l: 'عدد الطلبات', r: num(stats.orders), size: 32 },
    { t: 'gap', h: 10 },
    { t: 'total', l: 'المبيعات', r: `${num(stats.sales)} ${cur}`, size: 32 },
    { t: 'gap', h: 10 },
  ];
  if (stats.cancelled > 0) b.push({ t: 'row', l: 'طلبات ملغاة (غير محسوبة)', r: num(stats.cancelled), size: z.row });
  b.push({ t: 'line', heavy: true }, { t: 'gap', h: 8 }, { t: 'section', s: 'أكثر 5 أصناف مبيعاً' }, { t: 'gap', h: 6 });
  if (!stats.top.length) b.push({ t: 'note', s: 'لا توجد مبيعات', size: z.note, center: true });
  stats.top.forEach((it, i) => b.push({ t: 'row', l: `${i + 1}. ${it.name}`, r: `${num(it.qty)}×`, size: 24 }, { t: 'gap', h: 8 }));
  b.push({ t: 'gap', h: 6 }, { t: 'line', heavy: true }, { t: 'gap', h: 8 }, { t: 'text', s: 'بواسطة منيو بلس · menuplus.io', size: z.label, center: true }, { t: 'gap', h: 30 });
  return renderTicketPng(b);
}


/** Reminder slip: the restaurant's MenuPlus subscription ends soon. */
export function subscriptionReminderPng(rest: Restaurant, endDate: string, daysLeft: number): string {
  const z = scale(true);
  const when = daysLeft <= 1 ? 'ينتهي باچر' : `ينتهي بعد ${daysLeft} أيام`;
  const b: Block[] = [
    { t: 'logo' },
    { t: 'text', s: 'تنبيه الاشتراك', size: z.title, center: true, bold: true },
    { t: 'line', heavy: true },
    { t: 'text', s: rest.n || '', size: z.name, center: true, bold: true },
    { t: 'gap', h: 6 },
    { t: 'text', s: `اشتراكك بمنيو بلس ${when}`, size: z.total, center: true, bold: true },
    { t: 'kv', k: 'تاريخ الانتهاء', v: endDate, size: z.row },
    { t: 'line', heavy: true },
    { t: 'note', s: 'جدّد الاشتراك حتى يبقى المنيو واستلام الطلبات شغّال بدون توقف.', size: z.note, center: true },
    { t: 'text', s: 'menuplus.io', size: z.label, center: true },
  ];
  return renderTicketPng(b);
}
