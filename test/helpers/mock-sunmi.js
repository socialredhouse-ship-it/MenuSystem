'use strict';

// A local stand-in for the SUNMI Cloud Print API. It recomputes the HMAC signature of every request the way the
// server is supposed to have made it, so a wrong signature (or wrong headers) is answered like SUNMI would refuse it.
// It can only prove the code is consistent with this signing rule, not that SUNMI's real service uses the same rule:
// that is what Admin -> Printer -> "Check connection" is for.

const http = require('http');
const crypto = require('crypto');

function start({ appId, appKey }) {
  const state = { calls: [], mode: 'ok', failFirst: 0 };

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const h = req.headers;
      const expected = crypto.createHmac('sha256', appKey)
        .update(`${body}${h['sunmi-appid']}${h['sunmi-timestamp']}${h['sunmi-nonce']}`).digest('hex');
      const signed = h['sunmi-appid'] === appId && h['sunmi-sign'] === expected && h.source === 'openapi';
      const payload = body ? JSON.parse(body) : {};
      state.calls.push({ path: req.url, headers: h, body: payload, signed });

      const send = (status, json) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (!signed) return send(200, { code: 5090, msg: 'invalid sign' });
      if (state.failFirst > 0) { state.failFirst -= 1; return send(503, { code: 20000, msg: 'service unavailable' }); }
      if (state.mode === 'reject') return send(200, { code: 10001, msg: 'device not found' });
      if (req.url.endsWith('/onlineStatus')) {
        return send(200, { code: 1, msg: 'success', data: { list: [{ sn: payload.sn, is_online: state.mode === 'offline' ? 0 : 1 }] } });
      }
      if (req.url.endsWith('/printStatus')) return send(200, { code: 1, msg: 'success', data: { trade_no: payload.trade_no, status: 'printed' } });
      return send(200, { code: 1, msg: 'success', data: {} });
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

module.exports = { start };
