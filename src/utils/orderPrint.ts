/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 80mm thermal printing for orders: a kitchen ticket (big text, no prices)
 * and a customer receipt (prices, discounts, total). Printing goes through the
 * browser print dialog to whatever printer is installed on the device.
 */

import { localPhone } from './localPhone';
import type { Order, Restaurant } from '../types';
import { hasPosPrinter, posPrintOrder } from './posPrint';

export interface PrintPrefs {
  kitchen: boolean;
  receipt: boolean;
}

const prefsKey = (rid: string) => `mp_print_prefs_${rid}`;

export function getPrintPrefs(rid: string): PrintPrefs {
  try {
    const raw = window.localStorage.getItem(prefsKey(rid));
    if (raw) {
      const p = JSON.parse(raw) as Partial<PrintPrefs>;
      const kitchen = p.kitchen !== false;
      const receipt = p.receipt !== false;
      if (kitchen || receipt) return { kitchen, receipt };
    }
  } catch {
    // ignore
  }
  return { kitchen: true, receipt: true };
}

export function setPrintPrefs(rid: string, prefs: PrintPrefs) {
  try {
    window.localStorage.setItem(prefsKey(rid), JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const num = (n: unknown) => {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString('en-US');
};

export function orderNumber(order: Order): string {
  const seq = order.orderSeq || order.seq;
  return seq ? `#${seq}` : `#${String(order.id || '').slice(-6).toUpperCase()}`;
}

export function orderTime(order: Order): string {
  const ts = Number(order.at || 0) || (order.createdAt ? Date.parse(order.createdAt) : 0);
  if (!ts) return '';
  try {
    const d = new Date(ts);
    const date = d.toLocaleDateString('ar-IQ-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' });
    const time = d.toLocaleTimeString('ar-IQ-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    return `${date} — ${time}`;
  } catch {
    return '';
  }
}

export function orderType(order: Order, isStore: boolean): string {
  const type = order.type || order.cu?.orderType || 'delivery';
  const table = String(order.table || order.cu?.table || '').trim();
  if (type === 'table') return `${isStore ? 'داخل المعرض' : 'طاولة'}${table ? ` ${table}` : ''}`;
  if (type === 'pickup') return isStore ? 'استلام من المعرض' : 'استلام';
  return 'توصيل';
}

export function itemDetails(it: any): string[] {
  const extras = Array.isArray(it.extras)
    ? it.extras.map((ex: any) => (typeof ex === 'string' ? ex : ex?.n || '')).filter(Boolean)
    : [];
  const choices = Array.isArray(it.choices) ? it.choices.filter(Boolean) : [];
  return [it.size, ...choices, ...extras].filter(Boolean).map(String);
}

const BASE_CSS = `
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  body { width: 80mm; padding: 3mm 4mm 6mm; font-family: Tahoma, Arial, "Segoe UI", sans-serif; direction: rtl; }
  .t { page-break-after: always; }
  .t:last-child { page-break-after: auto; }
  .c { text-align: center; }
  .b { font-weight: 700; }
  .rest { font-size: 17px; font-weight: 800; text-align: center; margin-bottom: 1mm; }
  .tag { display: inline-block; border: 2px solid #000; padding: 1px 8px; font-weight: 800; font-size: 14px; margin: 1mm 0; }
  .num { font-size: 30px; font-weight: 900; text-align: center; letter-spacing: 1px; }
  .meta { font-size: 12px; text-align: center; }
  hr { border: 0; border-top: 1.5px dashed #000; margin: 2.5mm 0; }
  .row { display: flex; justify-content: space-between; gap: 3mm; font-size: 13px; margin: 1mm 0; }
  .row .v { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .k-item { margin: 2mm 0; }
  .k-name { font-size: 19px; font-weight: 800; line-height: 1.35; }
  .k-qty { display: inline-block; min-width: 9mm; font-size: 21px; font-weight: 900; }
  .k-sub { font-size: 15px; margin-inline-start: 9mm; }
  .k-note { font-size: 15px; font-weight: 800; margin-inline-start: 9mm; border: 1.5px solid #000; padding: 0 4px; display: inline-block; margin-top: 1mm; }
  .r-item { margin: 1.5mm 0; font-size: 13px; }
  .r-line { display: flex; justify-content: space-between; gap: 3mm; }
  .r-line .v { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .r-sub { font-size: 11.5px; }
  .total { display: flex; justify-content: space-between; font-size: 19px; font-weight: 900; margin-top: 1.5mm; }
  .box { border: 1.5px solid #000; padding: 1.5mm 2mm; font-size: 14px; font-weight: 700; margin-top: 1.5mm; }
  .foot { font-size: 11.5px; text-align: center; margin-top: 3mm; }
`;

function kitchenTicket(order: Order, rest: Restaurant, isStore: boolean): string {
  const items = order.items || [];
  const notes = order.notes || order.cu?.nt || '';
  const rows = items
    .map((it: any) => {
      const details = itemDetails(it);
      return `<div class="k-item">
        <div class="k-name"><span class="k-qty">${esc(it.q)}×</span>${esc(it.n)}</div>
        ${details.length ? `<div class="k-sub">${details.map(esc).join(' · ')}</div>` : ''}
        ${it.notes ? `<div class="k-note">ملاحظة: ${esc(it.notes)}</div>` : ''}
      </div>`;
    })
    .join('');
  const gift = order.freeGiftName ? `<div class="k-item"><div class="k-name"><span class="k-qty">🎁</span>${esc(order.freeGiftName)} (هدية)</div></div>` : '';
  return `<section class="t">
    <div class="c"><span class="tag">وصل المطبخ</span></div>
    <div class="num">${esc(orderNumber(order))}</div>
    <div class="c"><span class="tag">${esc(orderType(order, isStore))}</span></div>
    <div class="meta">${esc(orderTime(order))}</div>
    ${order.scheduledSlot ? `<div class="meta b">الموعد: ${esc(order.scheduledSlot)}</div>` : ''}
    <hr />
    ${rows}${gift}
    ${notes ? `<hr /><div class="box">ملاحظة الطلب: ${esc(notes)}</div>` : ''}
    ${typeof order.needCutlery === 'boolean' ? `<div class="meta b" style="margin-top:2mm">${isStore ? 'تغليف' : 'أدوات الطعام'}: ${order.needCutlery ? 'نعم' : 'لا'}</div>` : ''}
    <div class="foot">${esc(rest.branchName || rest.n || '')}</div>
  </section>`;
}

function receiptTicket(order: Order, rest: Restaurant, isStore: boolean): string {
  const cur = rest.currency || 'د.ع';
  const items = order.items || [];
  const name = order.name || order.cu?.n || '';
  const phone = localPhone(order.phone || order.cu?.ph || '');
  const addr = [order.cu?.area || order.area, order.cu?.city || order.city].filter(Boolean).join(' - ');
  const fullAddr = [addr, order.address || order.cu?.address].filter(Boolean).join(' — ');
  const deliveryFee = Number(order.cu?.deliveryFee ?? order.deliveryFee ?? 0);
  const lines: Array<[string, number, boolean?]> = [];
  if (deliveryFee > 0) lines.push(['التوصيل', deliveryFee]);
  if (Number(order.serviceFee || 0) > 0) lines.push(['الخدمة والتغليف', Number(order.serviceFee)]);
  if (Number(order.tipAmount || 0) > 0) lines.push(['إكرامية', Number(order.tipAmount)]);
  const disc = (label: string, v: unknown) => {
    if (Number(v || 0) > 0) lines.push([label, Number(v), true]);
  };
  disc(`خصم الأصناف${order.menuDiscountLabel ? ` (${order.menuDiscountLabel})` : ''}`, order.itemsDiscountTotal);
  disc(`خصم${order.couponCode ? ` (${order.couponCode})` : ''}`, order.discount);
  disc('خصم الطلب الأول', order.firstOrderDiscount);
  disc(order.spinRewardLabel || 'خصم عجلة الحظ', order.spinDiscount);
  disc(order.pickupDiscountLabel || 'خصم الاستلام', order.pickupDiscount);
  disc(order.dineInDiscountLabel || 'خصم الصالة', order.dineInDiscount);

  const rows = items
    .map((it: any) => {
      const details = itemDetails(it);
      const unit = Number(it.pr || it.p || 0);
      return `<div class="r-item">
        <div class="r-line"><span>${esc(it.q)}× ${esc(it.n)}</span><span class="v">${num(unit * Number(it.q || 1))}</span></div>
        ${details.length ? `<div class="r-sub">${details.map(esc).join(' · ')}</div>` : ''}
      </div>`;
    })
    .join('');

  return `<section class="t">
    <div class="rest">${esc(rest.n || '')}</div>
    ${rest.branchName ? `<div class="meta">${esc(rest.branchName)}</div>` : ''}
    ${rest.ph ? `<div class="meta">${esc(rest.ph)}</div>` : ''}
    <hr />
    <div class="row b"><span>رقم الطلب</span><span class="v">${esc(orderNumber(order))}</span></div>
    <div class="row"><span>النوع</span><span>${esc(orderType(order, isStore))}</span></div>
    <div class="row"><span>الوقت</span><span class="v">${esc(orderTime(order))}</span></div>
    ${name ? `<div class="row"><span>الزبون</span><span>${esc(name)}</span></div>` : ''}
    ${phone ? `<div class="row"><span>الهاتف</span><span class="v" dir="ltr">${esc(phone)}</span></div>` : ''}
    ${fullAddr ? `<div class="row"><span>العنوان</span><span>${esc(fullAddr)}</span></div>` : ''}
    <hr />
    ${rows}
    ${order.freeGiftName ? `<div class="r-item"><div class="r-line"><span>🎁 ${esc(order.freeGiftName)}</span><span class="v">هدية</span></div></div>` : ''}
    <hr />
    ${lines
      .map(([label, v, neg]) => `<div class="row"><span>${esc(label)}</span><span class="v">${neg ? '-' : ''}${num(v)}</span></div>`)
      .join('')}
    <div class="total"><span>الإجمالي</span><span class="v">${num(order.tot || order.total || 0)} ${esc(cur)}</span></div>
    ${order.notes || order.cu?.nt ? `<div class="box">ملاحظة: ${esc(order.notes || order.cu?.nt)}</div>` : ''}
    <div class="foot">شكراً لطلبكم 🌿</div>
  </section>`;
}

export function buildOrderPrintHtml(
  order: Order,
  rest: Restaurant,
  opts: { kitchen: boolean; receipt: boolean; isStore?: boolean }
): string {
  const isStore = Boolean(opts.isStore);
  const parts: string[] = [];
  if (opts.kitchen) parts.push(kitchenTicket(order, rest, isStore));
  if (opts.receipt) parts.push(receiptTicket(order, rest, isStore));
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>${esc(
    `طلب ${orderNumber(order)}`
  )}</title><style>${BASE_CSS}</style></head><body>${parts.join('')}</body></html>`;
}

/** Print through a hidden iframe (no pop-up window needed). */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
    document.body.appendChild(frame);
    const doc = frame.contentWindow?.document;
    if (!doc || !frame.contentWindow) {
      frame.remove();
      resolve();
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    const win = frame.contentWindow;
    const cleanup = () => {
      window.setTimeout(() => frame.remove(), 1000);
      resolve();
    };
    const go = () => {
      try {
        win.focus();
        win.addEventListener('afterprint', cleanup, { once: true });
        win.print();
      } catch {
        cleanup();
        return;
      }
      // some browsers never fire afterprint
      window.setTimeout(cleanup, 60_000);
    };
    if (doc.readyState === 'complete') window.setTimeout(go, 60);
    else frame.onload = () => window.setTimeout(go, 60);
  });
}

export function printOrder(order: Order, rest: Restaurant, opts: { isStore?: boolean; only?: 'kitchen' | 'receipt' } = {}) {
  const prefs = getPrintPrefs(rest.id);
  const kitchen = opts.only ? opts.only === 'kitchen' : prefs.kitchen;
  const receipt = opts.only ? opts.only === 'receipt' : prefs.receipt;
  // Inside the MenuPlus POS app (SUNMI): print straight to the built-in printer, no dialog.
  if (hasPosPrinter()) {
    return posPrintOrder(order, rest, { kitchen, receipt, isStore: opts.isStore }).then(() => undefined);
  }
  return printHtml(buildOrderPrintHtml(order, rest, { kitchen, receipt, isStore: opts.isStore }));
}
