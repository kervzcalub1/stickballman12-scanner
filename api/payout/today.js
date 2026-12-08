// POST /api/payout/today  { pairs: [{ sku, size }] }
//   -> { ok, quotes: [{ sku, size, alias, stockx, stockxInexact, at, cached }], failed: [{ sku, why }] }
//
// TODAY'S market for pairs we already own — the "now" half of "was this a good buy?"
// (docs/context/inbound-payout.md, "Then and now"). A pair is rated once on the day it
// arrived (item_payout_snapshots, never re-priced); weeks later the market may have moved,
// and the person looking the pair up should see BOTH: what it was then, and what it is now.
//
// Same prices as the arrival snapshot — PH's Alias listing price (the pricing hierarchy,
// consigned first) and the StockX lowest ask, through `quoteOne` — so "then" and "now" differ
// only by the market, never by how it was asked.
//
// The quote cache answers first (`platform_quotes`, 12 hours): the same shoe + size looked
// up twice in a shift costs one StockX call, not two. What is asked fresh is written back to
// that cache, which is also what PH's New Inventory chip reads.
//
// Staff only. A supplier never reaches this: it is OUR verdict on a purchase.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, getPlatformQuotes, savePlatformQuotes } from '../_lib/db.js';
import { quoteOne } from './batch.js';

const MAX_SKUS = 12;
const MAX_SIZES = 24;
const CONSIGNED = true;
const ask = (v) => (v == null || !(Number(v) > 0) ? null : Number(v));

// PAYOUT_TODAY_LIVE=off: answer from the cache only and never ask the markets (the test
// suite sets it — playwright.config.js — so opening a pair's card in a spec costs no quota).
export const todayLiveEnabled = (env = process.env) => String(env.PAYOUT_TODAY_LIVE || '').trim().toLowerCase() !== 'off';

// `quote` is injectable for the tests; the handler passes the real one.
export async function todayQuotes(pairs, { quote = quoteOne, maxAgeHours = 12, live = true } = {}) {
  const want = new Map();   // sku → Set(size)
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const sku = String(p?.sku ?? '').trim().toUpperCase();
    const size = String(p?.size ?? '').trim();
    if (!sku || !size) continue;
    if (!want.has(sku)) { if (want.size >= MAX_SKUS) continue; want.set(sku, new Set()); }
    if (want.get(sku).size < MAX_SIZES) want.get(sku).add(size);
  }
  const quotes = [];
  const failed = [];
  if (!want.size) return { quotes, failed };

  const have = new Map((await getPlatformQuotes([...want.keys()], CONSIGNED, maxAgeHours))
    .map((r) => [`${r.sku}|${r.size}`, r]));
  for (const [sku, sizes] of want) {
    const missing = [];
    for (const size of sizes) {
      const c = have.get(`${sku}|${size}`);
      if (c) quotes.push({ sku, size, alias: ask(c.alias_ask), stockx: ask(c.stockx_ask), stockxInexact: !!c.stockx_inexact, at: c.fetched_at, cached: true });
      else missing.push(size);
    }
    if (!missing.length) continue;
    if (!live) { failed.push({ sku, sizes: missing, why: 'Live price checks are switched off on this server.' }); continue; }
    let q = null;
    try { q = await quote({ sku, sizes: missing }, CONSIGNED, true); } catch { q = null; }
    // The same rule as the arrival snapshot: both sources must have ANSWERED. A lookup
    // that failed is not "no market" and must never be shown as a Bad buy.
    const answered = !!q && !q.alias?.error && !q.stockx?.error && !!q.alias?.configured && !!q.stockx?.configured;
    if (!answered) {
      failed.push({ sku, sizes: missing, why: !q ? 'The price check failed.' : q.alias?.error || q.stockx?.error
        || (!q.alias?.configured ? 'Alias prices are not set up on this server.' : 'StockX prices are not set up on this server.') });
      continue;
    }
    const al = new Map((q.alias.results || []).map((r) => [String(r.size), r]));
    const sx = new Map((q.stockx.results || []).map((r) => [String(r.size), r]));
    const now = new Date().toISOString();
    const remember = [];
    for (const size of missing) {
      const a = al.get(size); const s = sx.get(size);
      quotes.push({ sku, size, alias: ask(a?.alias_price), stockx: ask(s?.lowest_ask), stockxInexact: s?.inexact === true, at: now, cached: false });
      // Alias silent for a size is not cached (its lookup skips a size on an error as
      // quietly as on "no data") — the next look-up asks again rather than trusting it.
      if (a) remember.push({ sku, size, alias: a.alias_price, stockx: s?.lowest_ask, stockxInexact: s?.inexact === true });
    }
    if (remember.length) await savePlatformQuotes(remember, CONSIGNED).catch((e) => console.warn('[payout/today] quote cache:', e.message));
  }
  return { quotes, failed };
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);   // admin/superadmin auto-allowed; never a supplier
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 }))
    return send(res, 429, { ok: false, error: 'Too many price checks — give it a minute.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const body = await getJsonBody(req);
  try {
    const out = await todayQuotes(body.pairs, { live: todayLiveEnabled() });
    return send(res, 200, { ok: true, ...out });
  } catch (e) {
    console.error('[payout/today]', e.message);
    return send(res, 500, { ok: false, error: 'Could not check today’s prices.' });
  }
}
