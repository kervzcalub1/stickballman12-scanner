// GET /api/order-ledger-diff?filter=&q=&all=1
//   -> { ok, start, totals, skipped, shopify, adminStore, count, rows, limit, ms }
//
// Where our count and Shopify's differ (docs/context/order-ledger.md, "Our count against
// Shopify's"). Admin only. READ-ONLY: it reads our pairs, the ledger and the stored copy of
// Shopify's listings. Nothing here calls Shopify, and nothing is written anywhere. The copy is
// refreshed by the Shopify Listings feature (POST /api/shopify-listings/variants = "Check now").
//   filter  all | more | less | not_on_shopify | only_shopify      q  words of a SKU or a name
//   all=1   every row of the filter (the CSV download); otherwise the first LIMIT rows
import { send, applySecurity, rateLimit, requireAdmin } from './_lib/util.js';
import { dbConfigured } from './_lib/db.js';
import { orderLedgerStart } from './_lib/order-ledger.js';
import { shopifyAdminStore, shopifyConfigured } from './_lib/shopify.js';
import { readLedgerShopifyDiff } from './_lib/order-ledger-diff.js';
import { filterDiff, diffFilterOf } from '../src/lib/ledgerShopifyDiff.js';

const LIMIT = 300;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 }))
    return send(res, 429, { ok: false, error: 'Too many requests in a minute. Wait a moment and try again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    const sp = new URL(req.url, 'http://x').searchParams;
    const filter = diffFilterOf(sp.get('filter'));
    const q = String(sp.get('q') || '').trim().slice(0, 120);
    const [start, diff] = await Promise.all([orderLedgerStart(), readLedgerShopifyDiff()]);
    const kept = filterDiff(diff.rows, { filter, q });
    return send(res, 200, {
      ok: true, start, filter, q, totals: diff.totals, skipped: diff.skipped, shopify: diff.shopify,
      adminStore: shopifyConfigured() ? shopifyAdminStore() : '', canRefresh: shopifyConfigured(),
      count: kept.length, pairs: kept.reduce((n, r) => n + Math.abs(r.diff), 0),
      rows: sp.get('all') === '1' ? kept : kept.slice(0, LIMIT), limit: LIMIT, ms: diff.ms,
    });
  } catch (e) {
    console.error('[order-ledger-diff]', e.message);
    return send(res, 500, { ok: false, error: 'Our count and Shopify\u2019s could not be compared.' });
  }
}
