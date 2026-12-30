// Where our count and Shopify's differ — the reads (docs/context/order-ledger.md, "Our count
// against Shopify's"). READ-ONLY: nothing here writes to Shopify, to a pair or to the ledger.
//
// Our side is the order ledger's own function (orderLedgerStockMany: one definition of On hand and
// of Committed), asked ONCE for every shoe. Shopify's side is the copy the Shopify Listings
// feature already keeps (shopify_listing_variants; api/_lib/listings-watch.js: a full re-read
// every 30 min + Shopify's webhooks, production only), so this list costs no Shopify call.
import { ledgerReadQuery, orderLedgerStockMany } from './db.js';
import { lastShopifyCheck } from './listings-watch.js';
import { listingsWatchEnabled } from './listings-watch-worker.js';
import { COMMITTED_SQL } from '../../src/lib/orderLedger.js';
import { diffShoes, ledgerShopifyDiff } from '../../src/lib/ledgerShopifyDiff.js';

const RUNNING_MS = 20 * 60_000;   // a "running" re-read older than this died with its process (listings-watch.js)

/** How old Shopify's figures are, from the Shopify Listings re-read's own record. */
export function shopifyAge(check, newest = null, now = Date.now()) {
  const running = check?.state === 'running' && now - Date.parse(check.startedAt) < RUNNING_MS;
  const readAt = check?.state === 'done' ? check.at : (check?.lastGood || check?.prev?.at || null);
  return {
    readAt: readAt || null, running, newest: newest || null, watching: listingsWatchEnabled(),
    failed: check?.state === 'failed' ? (check.error || 'The last reading of Shopify failed.') : null,
    truncated: check?.state === 'done' ? !!check.truncated : false,
  };
}

/** Every shoe + size where Shopify's quantity is not our Available. → { rows, totals, skipped, shopify, ms } */
export async function readLedgerShopifyDiff() {
  const t0 = Date.now();
  const [skuRows, variants, committed, check] = await Promise.all([
    // The SKUs we still hold a pair of (not what is on hand: that is the ledger's to say).
    ledgerReadQuery(
      `SELECT coalesce(i.sku, '') AS sku, coalesce(i.original_sku, '') AS osku, max(i.name) AS name, count(*)::int AS n
         FROM items i LEFT JOIN batches b ON b.id = i.batch_id
        WHERE i.status NOT IN ('sold', 'shipped', 'used') AND (b.kind IS NULL OR b.kind <> 'boxes')
        GROUP BY 1, 2`),
    ledgerReadQuery('SELECT product_id, product_title, status, size, qty, style, updated_at FROM shopify_listing_variants'),
    ledgerReadQuery(`SELECT DISTINCT u.style_key FROM order_units u WHERE ${COMMITTED_SQL} AND u.style_key IS NOT NULL`),
    lastShopifyCheck(),
  ]);
  const shoes = diffShoes(skuRows, variants, committed.map((r) => r.style_key));
  const stock = await orderLedgerStockMany(shoes.map((s) => ({ keys: s.keys })));
  const out = ledgerShopifyDiff({ shoes, stock, variants });
  let newest = null;
  for (const v of variants) if (v.updated_at && (!newest || v.updated_at > newest)) newest = v.updated_at;
  return { ...out, variants: variants.length, shoes: shoes.length, shopify: shopifyAge(check, newest), ms: Date.now() - t0 };
}
