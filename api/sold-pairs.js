// GET /api/sold-pairs?from=YYYY-MM-DD&to=YYYY-MM-DD   (warehouse + PH team + admin; the days are EST, both included)
//   -> { ok, from, to, rows: [{ name, sku, size, inboundedAt, inboundedBy, shelf, vin, status, onHand,
//        batch, supplier, order, channel, orderedAt, shipped, found, note }],
//        orders, cancelled, removed, cut, complete, at }
//
// Sold Pairs (docs/context/sold-pairs.md): the Shopify orders of a day (every channel lands in
// Shopify) → one row per sold pair, with the pair we hold in that style code + size: when it
// was inbounded, who inbounded it, its shelf. Read LIVE from Shopify on every press; nothing is
// written, here or there. The pairing rule is src/lib/soldPairs.js (matchSold).
import { send, applySecurity, rateLimit, requireRole } from './_lib/util.js';
import { dbConfigured, listItemsForStyleKeys, shopifyCopyForSkus } from './_lib/db.js';
import { shopifyOrdersForDays, styleFromTitle } from './_lib/shopify.js';
import { dayRange, soldPairs, matchSold, codeKey } from '../src/lib/soldPairs.js';
import { estToday } from '../src/lib/format.js';

// Tests hand in the three reads; production uses the real ones.
export const io = { orders: shopifyOrdersForDays, copy: shopifyCopyForSkus, items: listItemsForStyleKeys };

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  // PH too (owner, 2026-12-10): they already see every pair in /ph/inventory, so nothing new is shown.
  if (!requireRole(req, res, ['warehouse', 'ph_team'])) return;
  // Each press pages Shopify's orders for the days asked: not something to poll.
  if (!rateLimit(req, { windowMs: 60_000, max: 10 }))
    return send(res, 429, { ok: false, error: 'Too many reads in a minute. Wait a moment and press again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const today = estToday();
  const sp = new URL(req.url, 'http://x').searchParams;
  const range = dayRange(sp.get('from') || today, sp.get('to') || sp.get('from') || today, today);
  if (range.error) return send(res, 400, { ok: false, error: range.error });
  try {
    const got = await io.orders(range.from, range.to);
    if (!got.ok) return send(res, got.code === 'config' ? 503 : 502, { ok: false, error: got.error || 'Shopify could not be read.' });
    // A title with no style code in it: our copy of the Shopify catalogue knows the variant.
    const lines = got.orders.flatMap((o) => (o.lineItems?.edges || []).map((e) => e?.node).filter(Boolean));
    const blind = [...new Set(lines.filter((l) => !styleFromTitle(l.title) && l.sku).map((l) => String(l.sku).trim()))];
    const copy = blind.length ? await io.copy(blind) : new Map();
    const sold = soldPairs(got.orders, (l) => styleFromTitle(l.title) || copy.get(String(l.sku || '').trim())?.style || '');
    const items = await io.items([...new Set(sold.pairs.map((p) => codeKey(p.sku)).filter(Boolean))]);
    return send(res, 200, {
      ok: true, from: range.from, to: range.to, rows: matchSold(sold.pairs, items),
      orders: sold.orders, cancelled: sold.cancelled, removed: sold.removed, cut: sold.cut,
      complete: got.complete !== false, at: new Date().toISOString(),
    });
  } catch (e) {
    console.error('[sold-pairs]', e.message);
    return send(res, 500, { ok: false, error: 'Could not build the sold pairs list.' });
  }
}
