'use strict';

// Run with: npm test
// Everything here runs against a mock SUNMI server and an in-memory database stand-in (see test/helpers).

process.env.MOYASAR_PUBLISHABLE_KEY = 'pk_test_dummy';
process.env.MOYASAR_SECRET_KEY = 'sk_test_dummy';
process.env.MOYASAR_WEBHOOK_SECRET = 'whsecret';
process.env.PAYMENT_DEBUG = '0';
delete process.env.SUNMI_APP_ID;
delete process.env.SUNMI_APP_KEY;
delete process.env.SUNMI_PRINTER_SN;

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const express = require('express');

const fake = require('./helpers/fake-supabase').install();
const mockSunmi = require('./helpers/mock-sunmi');
const { EscPos, wrapText, textWidth } = require('../db/escpos');
const { buildBill, renderEscPos, renderHtml } = require('../db/bill');
const printer = require('../db/sunmi-printer');

const APP_ID = 'app123';
const APP_KEY = 'secret-key-1234';
const SN = 'N311TEST0001';
let sunmi;

before(async () => {
  sunmi = await mockSunmi.start({ appId: APP_ID, appKey: APP_KEY });
  process.env.SUNMI_API_BASE = sunmi.url;
  printer._setRetryDelays([5, 5]);
});
after(() => sunmi.close());
beforeEach(() => {
  fake.reset();
  sunmi.state.calls.length = 0;
  sunmi.state.mode = 'ok';
  sunmi.state.failFirst = 0;
  printer._resetAutoPrinted();
});

const configure = (extra = {}) => fake.table('site_settings').push({
  key: 'printer', value: { appId: APP_ID, appKey: APP_KEY, sn: SN, autoPrint: 'delivery', copies: 1, paperWidth: 80, ...extra },
});

let orderSeq = 100;
function addOrder(over = {}) {
  orderSeq += 1;
  const order = {
    id: orderSeq, order_number: `RH-261130-${String(orderSeq).padStart(4, '0')}`, created_at: '2026-11-30T09:10:00Z',
    customer_name: 'Ali', customer_phone: '+966500000001', delivery_type: 'delivery', delivery_address: 'Al Hamra, Jeddah',
    payment_status: 'paid', subtotal: 78, discount: 0, total: 98, notes: null, ...over,
  };
  fake.table('orders').push(order);
  fake.table('order_items').push({ id: orderSeq, order_id: order.id, name_snapshot: 'Black Pepper Beef Meal', quantity: 2, unit_price: 39, line_total: 78 });
  return order;
}
const pushes = () => sunmi.state.calls.filter((c) => c.path.endsWith('/pushContent'));
const printed = (call) => Buffer.from(call.body.content, 'hex').toString('utf8');
async function waitFor(fn, ms = 1500) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 10)); }
  return false;
}

describe('ESC/POS builder', () => {
  test('counts CJK as two columns and wraps to the width', () => {
    assert.equal(textWidth('abc'), 3);
    assert.equal(textWidth('你好'), 4);
    for (const line of wrapText('你好世界你好世界', 8)) assert.ok(textWidth(line) <= 8, line);
    const long = wrapText('Supercalifragilisticexpialidocious beef', 10, 3);
    assert.ok(long.every((l) => textWidth(l) <= 10), JSON.stringify(long));
    assert.deepEqual(wrapText('a\n\nb', 10), ['a', '', 'b']);
  });

  test('row() keeps the amount on the right edge of the last line', () => {
    const p = new EscPos({ columns: 32 });
    p.row('2x A very long dish name that has to wrap around', '78.00');
    for (const line of p.plain) assert.ok(textWidth(line) <= 32, line);
    assert.ok(p.plain.at(-1).endsWith('78.00'));
    assert.equal(textWidth(p.plain.at(-1)), 32);
  });

  test('emits init, size and cut commands', () => {
    const buf = new EscPos().init().size(2).raw(0x41).cut().toBuffer();
    assert.deepEqual([...buf.subarray(0, 2)], [0x1b, 0x40]);
    assert.deepEqual([...buf.subarray(2, 5)], [0x1d, 0x21, 0x11]);
    assert.deepEqual([...buf.subarray(-4)], [0x1d, 0x56, 0x42, 0x00]);
  });
});

describe('bill', () => {
  test('derives the delivery fee from the saved totals', () => {
    const bill = buildBill({ ...addOrder({ subtotal: 78, discount: 10, total: 88, promo_code: 'SAVE10' }), order_items: [] });
    assert.equal(bill.deliveryFee, 20);   // 88 paid = 78 food - 10 discount + 20 delivery
    const pickup = buildBill({ delivery_type: 'pickup', subtotal: 78, discount: 0, total: 78, order_items: [] });
    assert.equal(pickup.deliveryFee, 0);
    assert.equal(pickup.mode, 'pickup');
  });

  test('prints order number, mode, customer, items and totals on 80 mm and 58 mm', () => {
    const order = addOrder({ discount: 10, total: 88, promo_code: 'SAVE10', notes: 'No peanuts' });
    const bill = buildBill({ ...order, order_items: fake.table('order_items').filter((i) => i.order_id === order.id) });
    for (const columns of [48, 32]) {
      const { hex, text, buffer } = renderEscPos(bill, { columns });
      assert.ok(hex.startsWith('1b40'));
      assert.ok(hex.endsWith('1d564200'));
      const body = buffer.toString('utf8');
      for (const expected of [order.order_number, '** DELIVERY **', 'Ali', '+966500000001', 'Al Hamra, Jeddah', '2x Black Pepper Beef Meal', '78.00', 'Discount (SAVE10)', '-10.00', 'Delivery fee', 'TOTAL SAR', '88.00', 'PAID ONLINE', 'NOTE: No peanuts']) {
        assert.ok(body.includes(expected), `missing "${expected}" at ${columns} columns`);
      }
      for (const line of text.split('\n')) assert.ok(textWidth(line) <= columns, `too wide at ${columns}: ${line}`);
    }
  });

  test('an unpaid pick-up order shows its payment state and no delivery line', () => {
    const bill = buildBill({ delivery_type: 'pickup', payment_status: 'pending', subtotal: 10, total: 10, order_items: [] });
    const { text } = renderEscPos(bill);
    assert.ok(text.includes('PAYMENT: PENDING'));
    assert.ok(text.includes('** PICK UP **'));
    assert.ok(!text.includes('Delivery fee'));
  });

  test('the HTML bill escapes customer text', () => {
    const bill = buildBill({ delivery_type: 'delivery', customer_name: '<script>alert(1)</script>', notes: '"><img src=x onerror=1>', subtotal: 1, total: 1, order_items: [{ quantity: 1, name_snapshot: '<b>x</b>', unit_price: 1, line_total: 1 }] });
    const html = renderHtml(bill);
    assert.ok(!html.includes('<script>alert'));
    assert.ok(!html.includes('<img src=x'));
    assert.ok(html.includes('&lt;script&gt;'));
  });
});

describe('settings', () => {
  test('validates input and keeps the saved App key when none is typed', () => {
    const good = { appId: APP_ID, appKey: '', sn: SN, autoPrint: 'all', copies: 2, paperWidth: 58 };
    const kept = printer.validate(good, { appKey: 'old-secret-key' });
    assert.equal(kept.ok, true);
    assert.equal(kept.value.appKey, 'old-secret-key');
    assert.equal(printer.validate({ ...good, appKey: 'new-secret-key' }, { appKey: 'old' }).value.appKey, 'new-secret-key');
    for (const bad of [{ appId: 'a b' }, { appKey: 'short' }, { sn: 'bad sn!' }, { autoPrint: 'sometimes' }, { copies: 9 }, { copies: 1.5 }, { paperWidth: 70 }]) {
      assert.equal(printer.validate({ ...good, ...bad }, {}).ok, false, JSON.stringify(bad));
    }
  });

  test('the admin view never contains the App key', async () => {
    configure();
    const view = await printer.getAdminSettings();
    assert.equal(view.hasKey, true);
    assert.equal(view.configured, true);
    assert.ok(!JSON.stringify(view).includes(APP_KEY));
  });

  test('environment values fill whatever is not saved', async () => {
    process.env.SUNMI_APP_ID = 'envapp'; process.env.SUNMI_APP_KEY = 'env-secret-key'; process.env.SUNMI_PRINTER_SN = 'ENVSN123456';
    try {
      const view = await printer.getAdminSettings();
      assert.equal(view.configured, true);
      assert.equal(view.keyFromEnv, true);
      assert.equal(view.autoPrint, 'delivery');   // the default: print deliverable orders
    } finally { delete process.env.SUNMI_APP_ID; delete process.env.SUNMI_APP_KEY; delete process.env.SUNMI_PRINTER_SN; }
  });
});

describe('SUNMI requests', () => {
  test('are signed the way the mock (and our signing rule) expects', async () => {
    configure();
    const result = await printer.checkConnection();
    assert.equal(result.ok, true);
    assert.equal(sunmi.state.calls[0].signed, true);
    assert.match(sunmi.state.calls[0].headers['sunmi-nonce'], /^\d{6}$/);
    assert.match(sunmi.state.calls[0].headers['sunmi-timestamp'], /^\d{10}$/);
    assert.equal(sunmi.state.calls[0].body.sn, SN);
  });

  test('a wrong App key is reported, not hidden', async () => {
    configure({ appKey: 'the-wrong-key-123' });
    const result = await printer.checkConnection();
    assert.equal(result.ok, false);
    assert.match(result.error, /invalid sign/);
  });

  test('check connection tells online from offline and refuses when not set up', async () => {
    assert.equal((await printer.checkConnection()).code, 'NOT_CONFIGURED');
    configure();
    const online = await printer.checkConnection();
    assert.equal(online.online, true);
    sunmi.state.mode = 'offline';
    const offline = await printer.checkConnection();
    assert.equal(offline.ok, true);
    assert.equal(offline.online, false);
    assert.match(offline.message, /offline/);
  });

  test('an unreachable SUNMI is a readable error', async () => {
    configure();
    const saved = process.env.SUNMI_API_BASE;
    process.env.SUNMI_API_BASE = 'http://127.0.0.1:1';
    try {
      const result = await printer.checkConnection();
      assert.equal(result.ok, false);
      assert.match(result.error, /Could not reach/);
    } finally { process.env.SUNMI_API_BASE = saved; }
  });
});

describe('printing', () => {
  test('pushes the bill as hex ESC/POS with the trade number, copies and serial number, and logs the job', async () => {
    configure({ copies: 2 });
    const order = addOrder();
    const result = await printer.printOrder({ column: 'order_number', value: order.order_number }, { source: 'payment' });
    assert.equal(result.ok, true);
    const [call] = pushes();
    assert.equal(call.signed, true);
    assert.equal(call.body.sn, SN);
    assert.equal(call.body.trade_no, order.order_number);
    assert.equal(call.body.count, 2);
    assert.match(call.body.content, /^[0-9a-f]+$/);
    assert.ok(printed(call).includes(order.order_number));
    const [job] = fake.table('print_jobs');
    assert.deepEqual([job.status, job.source, job.kind, job.attempts, job.order_id], ['sent', 'payment', 'order', 1, order.id]);
  });

  test('a re-print gets a new trade number so SUNMI does not treat it as a duplicate', async () => {
    configure();
    const order = addOrder();
    await printer.printOrder({ column: 'id', value: order.id }, { source: 'payment' });
    await new Promise((r) => setTimeout(r, 3));
    await printer.printOrder({ column: 'id', value: order.id }, { source: 'manual' });
    const [first, second] = pushes().map((c) => c.body.trade_no);
    assert.equal(first, order.order_number);
    assert.match(second, new RegExp(`^${order.order_number}-R[0-9a-z]+$`));
  });

  test('a rejection from SUNMI is recorded as a failed job with the reason', async () => {
    configure();
    sunmi.state.mode = 'reject';
    const order = addOrder();
    const result = await printer.printOrder({ column: 'id', value: order.id });
    assert.equal(result.ok, false);
    assert.match(result.error, /device not found/);
    const [job] = fake.table('print_jobs');
    assert.equal(job.status, 'failed');
    assert.match(job.error, /device not found/);
    assert.equal(pushes().length, 1);   // a rejection is not retried
  });

  test('unknown order and missing setup are reported', async () => {
    assert.equal((await printer.printOrder({ column: 'id', value: 1 })).code, 'NOT_CONFIGURED');
    configure();
    assert.equal((await printer.printOrder({ column: 'id', value: 999999 })).code, 'NOT_FOUND');
  });

  test('the test print is a delivery bill with an Arabic / Chinese check line', async () => {
    configure();
    const result = await printer.printTest();
    assert.equal(result.ok, true);
    const body = printed(pushes()[0]);
    assert.ok(body.includes('TEST PRINT'));
    assert.ok(body.includes('مرحبا'));
    assert.ok(body.includes('你好'));
    const [job] = fake.table('print_jobs');
    assert.deepEqual([job.kind, job.source, job.order_id], ['test', 'test', null]);
  });

  test('printing still works when the print_jobs table has not been created yet', async () => {
    configure();
    fake.dropTable('print_jobs');
    const order = addOrder();
    const result = await printer.printOrder({ column: 'id', value: order.id });
    assert.equal(result.ok, true);
    assert.equal(result.jobId, null);
    assert.deepEqual(await printer.listJobs(), { jobs: [], tableMissing: true });
  });

  test('a job can be checked with SUNMI', async () => {
    configure();
    const order = addOrder();
    const { jobId } = await printer.printOrder({ column: 'id', value: order.id });
    const status = await printer.jobStatus(jobId);
    assert.equal(status.ok, true);
    assert.match(status.message, /printed/);
    assert.equal(sunmi.state.calls.at(-1).body.trade_no.startsWith(order.order_number), true);
  });
});

describe('automatic printing after payment', () => {
  test('default mode prints delivery orders only', async () => {
    configure();
    const delivery = addOrder();
    const pickup = addOrder({ delivery_type: 'pickup', delivery_address: null, total: 78 });
    assert.equal((await printer.runAutoPrint(delivery)).ok, true);
    assert.equal((await printer.runAutoPrint(pickup)).skipped, 'pickup');
    assert.equal(pushes().length, 1);
  });

  test('"all" prints pick-up too, "off" and an unconfigured printer print nothing', async () => {
    configure({ autoPrint: 'all' });
    assert.equal((await printer.runAutoPrint(addOrder({ delivery_type: 'pickup', total: 78 }))).ok, true);
    fake.reset(); configure({ autoPrint: 'off' });
    assert.equal((await printer.runAutoPrint(addOrder())).skipped, 'off');
    fake.reset();
    assert.equal((await printer.runAutoPrint(addOrder())).skipped, 'not-configured');
  });

  test('the same order is never printed twice automatically', async () => {
    configure();
    const order = addOrder();
    await printer.runAutoPrint(order);
    assert.equal((await printer.runAutoPrint(order)).skipped, 'duplicate');
    assert.equal(pushes().length, 1);
  });

  test('a temporary outage is retried up to three times', async () => {
    configure();
    sunmi.state.failFirst = 2;
    const result = await printer.runAutoPrint(addOrder());
    assert.equal(result.ok, true);
    assert.equal(pushes().length, 3);
    assert.equal(fake.table('print_jobs')[0].attempts, 3);
  });

  test('a manual print is a single attempt', async () => {
    configure();
    sunmi.state.failFirst = 1;
    const order = addOrder();
    const result = await printer.printOrder({ column: 'id', value: order.id });
    assert.equal(result.ok, false);
    assert.equal(pushes().length, 1);
  });
});

describe('payment webhook triggers the print (real route)', () => {
  let server; let base; let originalFetch;

  before(async () => {
    originalFetch = global.fetch;
    const app = express();
    app.use(express.json());
    app.use('/api', require('../routes/orders'));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => { global.fetch = originalFetch; return new Promise((r) => server.close(r)); });

  function payable(over = {}) {
    const order = addOrder({ payment_status: 'pending', status: 'confirmed', moyasar_reference: crypto.randomUUID(), moyasar_payment_id: null, order_token: crypto.randomUUID(), ...over });
    const payment = { id: crypto.randomUUID(), status: 'paid', amount: Math.round(order.total * 100), currency: 'SAR', description: order.moyasar_reference };
    global.fetch = (url, options) => (String(url).startsWith('https://api.moyasar.com/')
      ? Promise.resolve(new Response(JSON.stringify(payment), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      : originalFetch(url, options));
    return { order, payment };
  }
  const hook = (payment, secret = 'whsecret') => originalFetch(`${base}/api/orders/payment/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'payment_paid', secret_token: secret, data: { id: payment.id } }),
  });

  test('payment_paid on a delivery order prints once, even if Moyasar sends it twice', async () => {
    configure();
    const { order, payment } = payable();
    const first = await hook(payment);
    assert.equal(first.status, 200);
    assert.equal(await waitFor(() => pushes().length === 1), true, 'no print job reached SUNMI');
    assert.equal(fake.table('orders').find((o) => o.id === order.id).payment_status, 'paid');
    assert.ok(printed(pushes()[0]).includes(order.order_number));

    assert.equal((await hook(payment)).status, 200);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(pushes().length, 1, 'the repeated webhook printed again');
  });

  test('a wrong secret token is refused and prints nothing', async () => {
    configure();
    const { order, payment } = payable();
    assert.equal((await hook(payment, 'nope')).status, 401);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(pushes().length, 0);
    assert.equal(fake.table('orders').find((o) => o.id === order.id).payment_status, 'pending');
  });

  test('a printer that is down never fails the payment', async () => {
    configure();
    sunmi.state.mode = 'reject';
    const { order, payment } = payable();
    assert.equal((await hook(payment)).status, 200);
    assert.equal(await waitFor(() => fake.table('print_jobs').some((j) => j.status === 'failed')), true);
    assert.equal(fake.table('orders').find((o) => o.id === order.id).payment_status, 'paid');
  });
});

describe('admin API', () => {
  let server; let base;
  const call = (path, { method = 'GET', body, token = 'admin-token' } = {}) => fetch(`${base}/api/admin${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin', require('../routes/admin'));
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((r) => server.close(r)));
  beforeEach(() => fake.addAdmin('admin-1'));

  test('needs an admin', async () => {
    assert.equal((await call('/printer', { token: '' })).status, 401);
    fake.table('profiles').length = 0;
    assert.equal((await call('/printer')).status, 403);
  });

  test('save, read back (without the key), check, test print, order print and bill', async () => {
    let res = await call('/printer');
    assert.equal(res.status, 200);
    assert.equal((await res.json()).settings.configured, false);

    res = await call('/printer', { method: 'PUT', body: { appId: APP_ID, appKey: APP_KEY, sn: SN, autoPrint: 'delivery', copies: 1, paperWidth: 80 } });
    assert.equal(res.status, 200);
    const saved = await res.text();
    assert.ok(!saved.includes(APP_KEY), 'the App key was sent back to the browser');
    assert.equal(JSON.parse(saved).settings.configured, true);

    // saving again with an empty key keeps the stored one
    res = await call('/printer', { method: 'PUT', body: { appId: APP_ID, appKey: '', sn: SN, autoPrint: 'all', copies: 2, paperWidth: 58 } });
    assert.equal(res.status, 200);
    assert.equal(fake.table('site_settings').find((r) => r.key === 'printer').value.appKey, APP_KEY);

    assert.equal((await call('/printer/check', { method: 'POST' })).status, 200);
    res = await call('/printer/test', { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(pushes().length, 1);

    const order = addOrder({ notes: 'Extra sauce' });
    res = await call(`/orders/${order.order_number}/print`, { method: 'POST' });
    assert.equal(res.status, 200);
    assert.equal(pushes().length, 2);
    assert.equal(pushes()[1].body.count, 2);

    res = await call(`/orders/${order.order_number}/bill`);
    const bill = await res.json();
    assert.equal(bill.bill.billNo, order.order_number);
    assert.ok(bill.text.includes('NOTE: Extra sauce'));
    assert.ok(bill.html.includes('<!doctype html>'));

    res = await call('/printer');
    const overview = await res.json();
    assert.equal(overview.jobs.length, 2);
    assert.equal(overview.jobsTableMissing, false);
  });

  test('problems use 400 / 404 / 409 / 502, never 401 or 403 (those log the admin out)', async () => {
    assert.equal((await call('/printer', { method: 'PUT', body: { appId: 'x y', sn: '', autoPrint: 'off', copies: 1, paperWidth: 80 } })).status, 400);
    assert.equal((await call('/printer/test', { method: 'POST' })).status, 409);
    configure();
    assert.equal((await call('/orders/RH-000000-9999/print', { method: 'POST' })).status, 404);
    assert.equal((await call('/orders/not-an-order/print', { method: 'POST' })).status, 404);
    sunmi.state.mode = 'reject';
    const res = await call('/printer/test', { method: 'POST' });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /device not found/);
  });
});

test('signRequest is HMAC-SHA256 hex over body + appId + timestamp + nonce', () => {
  const expected = crypto.createHmac('sha256', 'k').update('{"a":1}' + 'id' + '1700000000' + '123456').digest('hex');
  assert.equal(printer.signRequest({ body: '{"a":1}', appId: 'id', appKey: 'k', timestamp: '1700000000', nonce: '123456' }), expected);
});
