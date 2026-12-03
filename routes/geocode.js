const express = require('express');
const rateLimit = require('express-rate-limit');
const { searchPlaces, reverseGeocode, toPoint } = require('../db/geo');
const deliveryZone = require('../db/delivery-zone');

const router = express.Router();

// GET /api/geocode?q=<address text>&lang=en|ar|ur|zh      (public, used by the checkout address search)
// Returns { results: [{ label, lat, lng, inside }] } for places in Saudi Arabia. `inside` says whether that spot
// is inside the delivery zone (null if no zone is loaded). The pin the customer finally confirms is still checked
// again by POST /api/orders, so this endpoint is only a convenience.
//
// OpenStreetMap's Nominatim allows 1 request per second for the whole app and forbids search-as-you-type, so:
//   - the checkout only calls this when the customer presses Search,
//   - db/geo.js already queues calls one per second,
//   - answers are cached here (a repeated search costs nothing), and
//   - each visitor is limited to 15 searches a minute.
const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many searches. Please wait a moment, or tap the map to place the pin.', code: 'SEARCH_RATE_LIMITED' },
});

const CACHE_TTL_MS = 5 * 60 * 1000;   // short, because each result carries an inside/outside flag for the current zone
const CACHE_MAX = 500;
const cache = new Map();   // "lang|text" -> { at, results }
const LANGS = ['en', 'ar', 'ur', 'zh'];

router.get('/geocode', limiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim();
  if (q.length < 3) return res.json({ results: [] });
  if (q.length > 120) return res.status(400).json({ error: 'The search text is too long.', code: 'SEARCH_TOO_LONG' });
  const lang = LANGS.includes(String(req.query.lang)) ? String(req.query.lang) : 'en';

  const key = `${lang}|${q.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return res.json({ results: hit.results });

  try {
    const zone = await deliveryZone.current();
    const found = await searchPlaces(q, { near: zone.center, limit: 5, countrycodes: 'sa', lang });
    // inside is null when there is no zone to test against (switched off, or no restaurant pin yet)
    const results = found.map((place) => ({ ...place, inside: zone.enforced ? zone.contains(place.lat, place.lng) : null }));
    // the zone can move (admin changes the pin), so a cached answer is only reused for a short time
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), results });
    res.json({ results });
  } catch (error) {
    console.error('Address search failed:', error.message);
    res.status(502).json({ error: 'Address search is not available right now. Tap the map to place the pin instead.', code: 'SEARCH_UNAVAILABLE' });
  }
});

// GET /api/reverse-geocode?lat=<n>&lng=<n>                    (public, used by the checkout after the pin is set)
// Returns { street } - a short street / area name for the pin (English, so the bill and admin screens stay readable),
// or '' when the pin is outside the delivery zone or nothing is found. The checkout puts it in the delivery address.
// Same politeness rules as the search: one Nominatim request per second app-wide (db/geo.js), answers cached by
// position (about 11 m), and a per-visitor limit. Street names do not change, so the cache lives a day.
const reverseLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many lookups. Please wait a moment.', code: 'REVERSE_RATE_LIMITED' },
});
const REVERSE_TTL_MS = 24 * 60 * 60 * 1000;
const REVERSE_MAX = 1000;
const reverseCache = new Map();   // "lat,lng" (4 decimals) -> { at, street }

router.get('/reverse-geocode', reverseLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const point = toPoint(req.query.lat, req.query.lng);
  if (!point) return res.status(400).json({ error: 'lat and lng are required.', code: 'BAD_POINT' });

  try {
    // Only look up places inside the delivery zone: that is all the checkout needs, and it stops this
    // endpoint being used as a free worldwide lookup.
    const zone = await deliveryZone.current();
    if (zone.enforced && !zone.contains(point.lat, point.lng)) return res.json({ street: '' });

    const key = `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
    const hit = reverseCache.get(key);
    if (hit && Date.now() - hit.at < REVERSE_TTL_MS) return res.json({ street: hit.street });

    const street = await reverseGeocode(point.lat, point.lng, { lang: 'en' });
    if (reverseCache.size >= REVERSE_MAX) reverseCache.delete(reverseCache.keys().next().value);
    reverseCache.set(key, { at: Date.now(), street });
    res.json({ street });
  } catch (error) {
    console.error('Street name lookup failed:', error.message);
    res.status(502).json({ error: 'Street name lookup is not available right now.', code: 'REVERSE_UNAVAILABLE' });
  }
});

module.exports = router;
