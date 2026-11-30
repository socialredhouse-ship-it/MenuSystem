'use strict';

// SUNMI Cloud Print (NT311 kitchen printer): settings, request signing, bill printing and the print-job log.
//
// Flow (see the datasheet): customer pays -> Moyasar tells the server (payment_paid webhook, or the browser's confirm
// call) -> routes/orders.js verifies the payment -> autoPrint() below builds the bill and pushes it to the printer
// through the SUNMI Cloud Print API -> the NT311 prints it within seconds.
//
// Settings are saved in Admin -> Printer (site_settings, key 'printer', server-only). SUNMI_APP_ID, SUNMI_APP_KEY and
// SUNMI_PRINTER_SN in the environment are used for anything left empty there. The App key is never sent to the browser.

const crypto = require('crypto');
const supabase = require('./supabase');
const { CURRENCY } = require('./delivery-settings');
const { buildBill, renderEscPos } = require('./bill');

const SETTINGS_KEY = 'printer';
const DEFAULT_API_BASE = 'https://openapi.sunmi.com';
const PATHS = {
  pushContent: '/v2/printer/open/open/device/pushContent',
  onlineStatus: '/v2/printer/open/open/device/onlineStatus',
  printStatus: '/v2/printer/open/open/ticket/printStatus',
};
// SUNMI answers HTTP 200 with a business code in the body. These are the codes that mean "accepted".
const SUCCESS_CODES = [1, 10000];
const ORDER_TYPE = 1;                 // pushContent order_type: a normal print order
const REQUEST_TIMEOUT_MS = 10000;
const AUTO_MODES = ['off', 'delivery', 'all'];
let retryDelays = [1000, 3000];       // pauses between the (up to) three attempts of an automatic print

const str = (value) => (typeof value === 'string' ? value.trim() : '');
const isMissingTable = (error) => Boolean(error && (error.code === '42P01' || error.code === 'PGRST205'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- settings ----------

function apiBase() {
  const raw = str(process.env.SUNMI_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '');
  try {
    const url = new URL(raw);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && local)) return raw;
  } catch { /* falls through to the default */ }
  console.error('SUNMI_API_BASE must be an https:// URL. Using the default SUNMI address.');
  return DEFAULT_API_BASE;
}

async function load() {
  const { data, error } = await supabase.from('site_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
  if (error) throw error;
  const saved = data && data.value && typeof data.value === 'object' && !Array.isArray(data.value) ? data.value : {};
  const copies = Number(saved.copies);
  const settings = {
    appId: str(saved.appId) || str(process.env.SUNMI_APP_ID),
    appKey: str(saved.appKey) || str(process.env.SUNMI_APP_KEY),
    sn: str(saved.sn) || str(process.env.SUNMI_PRINTER_SN),
    autoPrint: AUTO_MODES.includes(saved.autoPrint) ? saved.autoPrint : 'delivery',
    copies: Number.isInteger(copies) && copies >= 1 && copies <= 5 ? copies : 1,
    paperWidth: Number(saved.paperWidth) === 58 ? 58 : 80,
  };
  settings.configured = Boolean(settings.appId && settings.appKey && settings.sn);
  return { saved, settings };
}

async function getSettings() {
  return (await load()).settings;
}

// What the admin page may see: everything except the App key itself.
async function getAdminSettings() {
  const { saved, settings } = await load();
  return {
    appId: settings.appId,
    hasKey: Boolean(settings.appKey),
    keyFromEnv: !str(saved.appKey) && Boolean(str(process.env.SUNMI_APP_KEY)),
    sn: settings.sn,
    autoPrint: settings.autoPrint,
    copies: settings.copies,
    paperWidth: settings.paperWidth,
    configured: settings.configured,
    apiHost: new URL(apiBase()).host,
    moyasarWebhookSecretSet: Boolean(process.env.MOYASAR_WEBHOOK_SECRET),
  };
}

// Admin input -> the value to save, or { ok:false, message }. An empty App key keeps the saved one.
function validate(body, saved = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const bad = (message) => ({ ok: false, message });

  const appId = str(b.appId);
  if (!/^[A-Za-z0-9_.-]{0,64}$/.test(appId)) return bad('The App ID may only contain letters, numbers and - _ .');

  let appKey = str(saved.appKey);
  if (typeof b.appKey === 'string' && b.appKey.trim() !== '') {
    appKey = b.appKey.trim();
    if (!/^[\x21-\x7e]{8,128}$/.test(appKey)) return bad('The App key looks wrong: 8 to 128 characters without spaces.');
  }

  const sn = str(b.sn);
  if (!/^[A-Za-z0-9]{0,32}$/.test(sn)) return bad('The serial number may only contain letters and numbers (it is printed on the label under the printer).');

  if (!AUTO_MODES.includes(b.autoPrint)) return bad('Choose when to print automatically.');
  const copies = Number(b.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 5) return bad('Copies must be a whole number from 1 to 5.');
  const paperWidth = Number(b.paperWidth);
  if (![58, 80].includes(paperWidth)) return bad('Paper width must be 80 mm or 58 mm.');

  return { ok: true, value: { appId, appKey, sn, autoPrint: b.autoPrint, copies, paperWidth } };
}

async function saveSettings(value) {
  const { error } = await supabase
    .from('site_settings')
    .upsert({ key: SETTINGS_KEY, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

async function getSavedForValidation() {
  return (await load()).saved;
}

// ---------- SUNMI Cloud Print API ----------

// HMAC-SHA256 over body + app id + timestamp + nonce, keyed with the App key, as lowercase hex.
function signRequest({ body, appId, appKey, timestamp, nonce }) {
  return crypto.createHmac('sha256', appKey).update(`${body}${appId}${timestamp}${nonce}`).digest('hex');
}

function describeFailure(result) {
  if (result.network) return result.error;
  if (result.httpStatus === 401 || result.httpStatus === 403) return 'SUNMI rejected the App ID or App key.';
  const detail = result.message || (result.code !== undefined && result.code !== null ? `code ${result.code}` : `HTTP ${result.httpStatus}`);
  return `SUNMI answered: ${detail}`;
}

// One signed POST. Always resolves: { ok, httpStatus, code, message, data, error, network }.
async function request(path, payload, settings) {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = String(crypto.randomInt(100000, 1000000));
  const sign = signRequest({ body, appId: settings.appId, appKey: settings.appKey, timestamp, nonce });

  let response;
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sunmi-Appid': settings.appId,
        'Sunmi-Timestamp': timestamp,
        'Sunmi-Nonce': nonce,
        'Sunmi-Sign': sign,
        Source: 'openapi',
      },
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    const timedOut = cause && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
    return { ok: false, network: true, error: timedOut ? 'SUNMI did not answer in time.' : 'Could not reach the SUNMI Cloud Print service.' };
  }

  const text = await response.text().catch(() => '');
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  const code = json && typeof json === 'object' ? json.code : undefined;
  const ok = response.ok && SUCCESS_CODES.includes(Number(code));
  const result = {
    ok,
    httpStatus: response.status,
    code,
    message: json && typeof json === 'object' ? String(json.msg || json.message || '') : text.slice(0, 200),
    data: json && typeof json === 'object' ? json.data : undefined,
  };
  result.error = ok ? '' : describeFailure(result);
  return result;
}

const summary = (result) => ({
  http: result.httpStatus || null,
  code: result.code === undefined ? null : result.code,
  message: result.network ? result.error : (result.message || '').slice(0, 200),
});

// SUNMI does not document one fixed shape for the online state, so look for the usual field names.
function findOnline(value, depth = 0) {
  if (value == null || typeof value !== 'object' || depth > 4) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findOnline(entry, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }
  for (const key of ['is_online', 'isOnline', 'online', 'online_status', 'onlineStatus']) {
    if (key in value) {
      const v = value[key];
      if (v === true || v === 1 || v === '1' || v === 'online') return true;
      if (v === false || v === 0 || v === '0' || v === 'offline') return false;
    }
  }
  for (const entry of Object.values(value)) {
    const found = findOnline(entry, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

const NOT_CONFIGURED = 'Enter the App ID, App key and printer serial number in Admin -> Printer first.';

// "Check connection": are the credentials accepted, and does SUNMI report the printer online?
async function checkConnection() {
  const settings = await getSettings();
  if (!settings.configured) return { ok: false, code: 'NOT_CONFIGURED', error: NOT_CONFIGURED };
  const result = await request(PATHS.onlineStatus, { sn: settings.sn }, settings);
  if (!result.ok) return { ok: false, error: result.error, response: summary(result) };
  const online = findOnline(result.data);
  let message = 'SUNMI accepted the credentials. It did not say whether the printer is online.';
  if (online === true) message = 'Connected: SUNMI accepted the credentials and the printer is online.';
  if (online === false) message = 'SUNMI accepted the credentials, but the printer is offline. Check its power and network cable, and that the serial number is bound to your SUNMI account.';
  return { ok: true, online, message, response: summary(result) };
}

// ---------- print jobs (log) ----------

let warnedMissingTable = false;

async function createJob(row) {
  const { data, error } = await supabase.from('print_jobs').insert(row).select().single();
  if (error) {
    if (isMissingTable(error)) {
      if (!warnedMissingTable) console.error('print_jobs table is missing: run db/08_printer.sql in the Supabase SQL Editor to keep a print log.');
      warnedMissingTable = true;
    } else {
      console.error('Could not log the print job:', error.message);
    }
    return null;
  }
  return data;
}

async function finishJob(job, values) {
  if (!job) return;
  const { error } = await supabase.from('print_jobs').update({ ...values, updated_at: new Date().toISOString() }).eq('id', job.id);
  if (error) console.error('Could not update the print job:', error.message);
}

async function listJobs(limit = 30) {
  const { data, error } = await supabase.from('print_jobs').select('*').order('created_at', { ascending: false }).limit(limit);
  if (error) {
    if (isMissingTable(error)) return { jobs: [], tableMissing: true };
    throw error;
  }
  return { jobs: data || [], tableMissing: false };
}

// "Check" on a job: ask SUNMI what the printer did with this trade number.
async function jobStatus(jobId) {
  const settings = await getSettings();
  if (!settings.configured) return { ok: false, code: 'NOT_CONFIGURED', error: NOT_CONFIGURED };
  const { data: job, error } = await supabase.from('print_jobs').select('*').eq('id', jobId).maybeSingle();
  if (error) throw error;
  if (!job) return { ok: false, code: 'NOT_FOUND', error: 'Print job not found.' };
  const result = await request(PATHS.printStatus, { trade_no: job.trade_no }, settings);
  if (!result.ok) return { ok: false, error: result.error, response: summary(result) };
  const detail = result.data == null ? '' : JSON.stringify(result.data).slice(0, 300);
  return { ok: true, message: detail ? `SUNMI says: ${detail}` : 'SUNMI knows this job.', response: summary(result) };
}

// ---------- printing ----------

function billFor(order, extra = {}) {
  return buildBill(order, {
    restaurantName: 'RED HOUSE',
    branchName: process.env.BRANCH_NAME || 'Red House Trading',
    currency: CURRENCY,
    ...extra,
  });
}

async function loadOrder(ref) {
  const { data, error } = await supabase.from('orders').select('*, order_items(*)').eq(ref.column, ref.value).maybeSingle();
  if (error) throw error;
  return data || null;
}

// Render the bill, log a job, push it to the printer (retrying automatic prints), and record the outcome.
async function dispatch({ settings, bill, tradeNo, kind, source, orderId, attempts = 1 }) {
  const rendered = renderEscPos(bill, { columns: settings.paperWidth === 58 ? 32 : 48 });
  const job = await createJob({
    order_id: orderId == null ? null : orderId,
    order_number: bill.billNo,
    trade_no: tradeNo,
    kind,
    source,
    status: 'queued',
    copies: settings.copies,
  });

  const payload = { sn: settings.sn, trade_no: tradeNo, content: rendered.hex, count: settings.copies, order_type: ORDER_TYPE };
  let result;
  let used = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    used = attempt;
    result = await request(PATHS.pushContent, payload, settings);
    const worthRetrying = result.network || (result.httpStatus >= 500);
    if (result.ok || !worthRetrying || attempt === attempts) break;
    await sleep(retryDelays[Math.min(attempt - 1, retryDelays.length - 1)]);
  }

  await finishJob(job, {
    status: result.ok ? 'sent' : 'failed',
    attempts: used,
    error: result.ok ? null : result.error,
    response: summary(result),
  });
  return {
    ok: result.ok,
    error: result.ok ? '' : result.error,
    jobId: job ? job.id : null,
    tradeNo,
    orderNumber: bill.billNo,
    response: summary(result),
    text: rendered.text,
  };
}

// Print one order's bill. source 'payment' (automatic) keeps the plain order number as the SUNMI trade number;
// every later print of the same order gets a new one so SUNMI does not treat it as a duplicate.
async function printOrder(ref, { source = 'manual', attempts = 1, settings } = {}) {
  const config = settings || await getSettings();
  if (!config.configured) return { ok: false, code: 'NOT_CONFIGURED', error: NOT_CONFIGURED };
  const order = await loadOrder(ref);
  if (!order) return { ok: false, code: 'NOT_FOUND', error: 'Order not found.' };
  const base = order.order_number || `order-${order.id}`;
  const tradeNo = source === 'payment' ? base : `${base}-R${Date.now().toString(36)}`;
  return dispatch({
    settings: config, bill: billFor(order), tradeNo, kind: 'order', source, orderId: order.id, attempts,
  });
}

// A made-up delivery order, including a line in Arabic and Chinese so you can see how this printer draws them.
async function printTest() {
  const settings = await getSettings();
  if (!settings.configured) return { ok: false, code: 'NOT_CONFIGURED', error: NOT_CONFIGURED };
  const order = {
    id: null,
    order_number: 'RH-TEST-0000',
    created_at: new Date().toISOString(),
    customer_name: 'Test Customer',
    customer_phone: '+966500000000',
    delivery_type: 'delivery',
    delivery_address: 'Test address, Al Hamra, Jeddah',
    payment_status: 'paid',
    subtotal: 78,
    discount: 0,
    total: 98,
    notes: 'TEST PRINT - please ignore',
    order_items: [
      { quantity: 2, name_snapshot: 'Black Pepper Beef Meal', unit_price: 39, line_total: 78 },
    ],
  };
  const bill = billFor(order, { extraLines: ['Language check: مرحبا بكم | 你好'] });
  return dispatch({
    settings, bill, tradeNo: `TEST-${Date.now().toString(36).toUpperCase()}`, kind: 'test', source: 'test', orderId: null, attempts: 1,
  });
}

// ---------- automatic printing after payment ----------

const autoPrinted = new Set();   // order ids already handed to the printer by this process (second guard; the first is that an order turns "paid" only once)

async function runAutoPrint(order) {
  if (!order || order.id == null || autoPrinted.has(order.id)) return { skipped: 'duplicate' };
  const settings = await getSettings();
  if (!settings.configured) return { skipped: 'not-configured' };
  if (settings.autoPrint === 'off') return { skipped: 'off' };
  if (settings.autoPrint === 'delivery' && order.delivery_type !== 'delivery') return { skipped: 'pickup' };

  if (autoPrinted.size >= 500) autoPrinted.delete(autoPrinted.values().next().value);
  autoPrinted.add(order.id);
  const result = await printOrder({ column: 'id', value: order.id }, { source: 'payment', attempts: 3, settings });
  if (result.ok) console.log(`[PRINTER] ${result.orderNumber} sent to the kitchen printer.`);
  else console.error(`[PRINTER] ${result.orderNumber || order.id} was NOT printed: ${result.error} (reprint it from Admin -> Printer).`);
  return result;
}

// Called by routes/orders.js the moment an order becomes paid. Never waits, never throws: the customer's payment
// confirmation must not depend on the printer.
function autoPrint(order) {
  setImmediate(() => {
    runAutoPrint(order).catch((error) => console.error('[PRINTER] Automatic print failed:', error.message));
  });
}

module.exports = {
  PATHS,
  getSettings, getAdminSettings, getSavedForValidation, validate, saveSettings,
  signRequest, request, checkConnection,
  listJobs, jobStatus,
  billFor, loadOrder, printOrder, printTest,
  runAutoPrint, autoPrint,
  // for tests
  _setRetryDelays(delays) { retryDelays = delays; },
  _resetAutoPrinted() { autoPrinted.clear(); },
};
