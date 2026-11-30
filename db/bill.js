'use strict';

const { EscPos, textWidth } = require('./escpos');

const TIME_ZONE = 'Asia/Riyadh';
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const amount = (n) => round2(n).toFixed(2);

function formatDate(value, timeZone = TIME_ZONE) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(date);
}

// One bill per order, built only from what is saved on the order (never from the browser).
// The delivery fee is not stored on its own, so it is derived: total - (subtotal - discount).
function buildBill(order, { restaurantName = 'RED HOUSE', branchName = '', currency = 'SAR', extraLines = [] } = {}) {
  const lines = (order.order_items || []).map((item) => ({
    qty: Number(item.quantity) || 0,
    name: String(item.name_snapshot == null ? '' : item.name_snapshot),
    unitPrice: round2(item.unit_price),
    lineTotal: round2(item.line_total),
  }));
  const isDelivery = order.delivery_type === 'delivery';
  const subtotal = round2(order.subtotal);
  const discount = Math.max(0, round2(order.discount));
  const total = round2(order.total);
  const deliveryFee = isDelivery ? Math.max(0, round2(total - (subtotal - discount))) : 0;
  const paid = order.payment_status === 'paid';

  return {
    restaurantName,
    branchName,
    billNo: order.order_number || (order.id != null ? `#${order.id}` : ''),
    issuedAt: order.created_at || null,
    issuedAtText: formatDate(order.created_at),
    mode: isDelivery ? 'delivery' : 'pickup',
    customer: {
      name: String(order.customer_name || ''),
      phone: String(order.customer_phone || ''),
      address: isDelivery ? String(order.delivery_address || '') : '',
    },
    lines,
    subtotal,
    discount,
    promoCode: order.promo_code ? String(order.promo_code) : '',
    deliveryFee,
    total,
    currency,
    paid,
    paymentLabel: paid ? 'PAID ONLINE' : `PAYMENT: ${String(order.payment_status || 'unknown').toUpperCase()}`,
    notes: order.notes ? String(order.notes) : '',
    extraLines: extraLines.map(String),
  };
}

// The printed bill: ESC/POS bytes (hex is what the SUNMI Cloud Print API takes) plus the same bill as plain text.
function renderEscPos(bill, { columns = 48 } = {}) {
  const p = new EscPos({ columns });
  p.init();

  p.align('center').bold(true).size(2).line(bill.restaurantName).size(1).bold(false);
  if (bill.branchName) p.line(bill.branchName);
  p.rule('=');

  // order number and mode are the first things the kitchen looks for: as large as fits the paper
  const big = (text) => {
    const fits = textWidth(text) * 2 <= columns;
    p.bold(true).size(fits ? 2 : 1).line(text).size(1).bold(false);
  };
  big(bill.billNo);
  big(bill.mode === 'delivery' ? '** DELIVERY **' : '** PICK UP **');
  p.line(bill.issuedAtText);
  p.align('left').rule('-');

  p.bold(true).line(bill.customer.name || '-').bold(false);
  if (bill.customer.phone) p.line(bill.customer.phone);
  if (bill.customer.address) p.paragraph(bill.customer.address);
  p.rule('-');

  for (const item of bill.lines) {
    p.bold(true).row(`${item.qty}x ${item.name}`, amount(item.lineTotal)).bold(false);
  }
  p.rule('-');

  p.row('Subtotal', amount(bill.subtotal));
  if (bill.discount > 0) p.row(bill.promoCode ? `Discount (${bill.promoCode})` : 'Discount', `-${amount(bill.discount)}`);
  if (bill.mode === 'delivery') p.row('Delivery fee', amount(bill.deliveryFee));
  p.bold(true).size(1).row(`TOTAL ${bill.currency}`, amount(bill.total)).bold(false);
  p.rule('-');

  p.align('center').bold(true).line(bill.paymentLabel).bold(false);
  if (bill.notes) {
    p.align('left').rule('-').bold(true).paragraph(`NOTE: ${bill.notes}`).bold(false);
  }
  for (const extra of bill.extraLines) p.align('left').paragraph(extra);

  p.align('center').rule('-').line('Thank you - Red House');
  p.feed(3).cut();

  return { buffer: p.toBuffer(), hex: p.toHex(), text: p.toText() };
}

const escapeHtml = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

// The same bill as a small 80 mm page for the browser's print dialog. Every customer-supplied value is escaped.
function renderHtml(bill) {
  const e = escapeHtml;
  const items = bill.lines.map((i) => `<tr><td class="q">${i.qty}&times;</td><td>${e(i.name)}</td><td class="a">${amount(i.lineTotal)}</td></tr>`).join('');
  const row = (label, value, cls = '') => `<div class="row ${cls}"><span>${e(label)}</span><span>${e(value)}</span></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(bill.billNo)}</title><style>
    @page{margin:4mm;} body{font:13px/1.35 Arial,Helvetica,sans-serif; color:#000; width:72mm; margin:0 auto;}
    h1{font-size:20px; margin:0 0 2px; text-align:center;} .c{text-align:center;} .small{font-size:12px;}
    .big{font-size:18px; font-weight:700; text-align:center; border:2px solid #000; padding:4px; margin:6px 0;}
    hr{border:0; border-top:1px dashed #000; margin:8px 0;} table{width:100%; border-collapse:collapse;}
    td{padding:3px 0; vertical-align:top; font-size:14px;} td.q{width:34px; font-weight:700;} td.a{text-align:right; white-space:nowrap;}
    .row{display:flex; justify-content:space-between; gap:8px;} .total{font-weight:700; font-size:16px;}
    .notes{border:1px solid #000; padding:4px; margin-top:6px; font-weight:700; white-space:pre-wrap;}
  </style></head><body>
    <h1>${e(bill.restaurantName)}</h1>
    ${bill.branchName ? `<div class="c small">${e(bill.branchName)}</div>` : ''}
    <div class="c small">${e(bill.issuedAtText)}</div>
    <div class="big">${e(bill.billNo)}</div>
    <div class="big">${bill.mode === 'delivery' ? 'DELIVERY' : 'PICK UP'}</div>
    <div><b>${e(bill.customer.name)}</b><br><span dir="ltr">${e(bill.customer.phone)}</span></div>
    ${bill.customer.address ? `<div style="margin-top:4px;">${e(bill.customer.address)}</div>` : ''}
    <hr><table>${items}</table><hr>
    ${row('Subtotal', amount(bill.subtotal), 'small')}
    ${bill.discount > 0 ? row(bill.promoCode ? `Discount (${bill.promoCode})` : 'Discount', `-${amount(bill.discount)}`, 'small') : ''}
    ${bill.mode === 'delivery' ? row('Delivery fee', amount(bill.deliveryFee), 'small') : ''}
    ${row(`Total ${bill.currency}`, amount(bill.total), 'total')}
    <div class="c small" style="margin-top:6px;">${e(bill.paymentLabel)}</div>
    ${bill.notes ? `<div class="notes">NOTE: ${e(bill.notes)}</div>` : ''}
  </body></html>`;
}

module.exports = { buildBill, renderEscPos, renderHtml, formatDate, round2 };
