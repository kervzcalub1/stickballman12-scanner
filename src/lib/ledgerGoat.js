// The GOAT-only cross-check — the pure half (docs/context/order-ledger.md, "GOAT-only cross-check").
// No I/O, no clock.
//
// Alias is GOAT's seller platform. A normal pair is listed through Shopify, so its Alias sale
// arrives as a Shopify order that carries the Alias order number. A pair marked GOAT-only is
// listed straight on Alias and never reaches Shopify. So an Alias order with NO Shopify order
// should belong to a GOAT-only pair of ours (same style code + size number). When we hold no such
// pair, a person must look. Read-only: nothing here, or in its worker, changes a pair or a platform.
import { styleKeyOf, sizeNumberKey, pairKeys } from './orderLedger.js';

// Measured 2026-12-29 on 560 real orders: Shopify creates the order 0.6–4.3 s after the Alias sale
// (median 2.0 s). The grace also covers our own copies of Shopify's orders (read every 5 minutes).
export const GRACE_MS = 30 * 60_000;
export const LOOKBACK_DAYS = 7;       // how far back the Alias order list is read
export const RECHECK_DAYS = 30;       // an order that needs a person is looked at again this long
const DAY = 86_400_000;
const ms = (v) => (v ? new Date(v).getTime() : NaN);   // an ISO string or a Date (a database row)

export const NEEDS_PERSON = ['no_mark', 'no_pair'];
export const NOT_CHECKED = ['new', 'waiting', 'unknown'];
// A pair that left counts only when it left around this sale; these never count.
const LEFT = ['sold', 'shipped', 'missing'];
const NEVER = ['returned', 'used'];

export const isCancelled = (status) => /CANCEL/i.test(String(status || ''));

/** An order as Alias lists it → what we keep. `id` is the number Shopify stores as g_order_number. */
export function aliasOrderOf(o) {
  const price = Number(o?.price_cents);
  return {
    id: String(o?.id ?? '').trim(),
    listing_id: o?.listing_id ? String(o.listing_id) : null,
    sku: String(o?.catalog_sku || '').trim().replace(/\s+/g, '-') || null,
    name: o?.catalog_name || null,
    size: o?.size == null ? null : String(o.size),
    status: String(o?.status || '').replace(/^ORDER_STATUS_/, '') || null,
    channel: o?.sales_channel || null,
    price_cents: Number.isFinite(price) && price > 0 ? Math.round(price) : null,
    sold_at: o?.sold_at || null,
    style_key: styleKeyOf(o?.catalog_sku) || null,
    size_key: sizeNumberKey(o?.size) || null,
  };
}

/**
 * Our pairs that answer to this order's shoe and size, by the ledger's own rules (`pairKeys`: any
 * code of a two-code SKU; a GS pair received as men's by its original code at its original size;
 * the size NUMBER only). A pair that already left counts only if it left around this sale.
 */
export function pairsForOrder(order, pairs = []) {
  const sold = ms(order?.sold_at);
  return pairs.filter((p) => {
    if (!order?.style_key || !order?.size_key) return false;
    if (!pairKeys(p).some((k) => k.style === order.style_key && k.size === order.size_key)) return false;
    if (NEVER.includes(p.status)) return false;
    if (LEFT.includes(p.status)) return Number.isFinite(sold) && ms(p.updated_at) >= sold - DAY;
    return true;
  });
}

const pairLine = (p) => ({ vin: p.vin, status: p.status, goat_only: !!p.goat_only, sku: p.sku || null, size: p.size || null });

/**
 * The verdict for one Alias order.
 *   order           aliasOrderOf(...) (or the stored row: `alias_status` is read too)
 *   shopify         { id, name, by } when a Shopify order carries this Alias number, else null
 *   shopifyChecked  true once Shopify itself was read around the sale time and had no such order
 *                   (our own copies cannot prove an order is missing: see the worker)
 *   known           'presell' | 'cross' | null — sold from one of our own Alias listings
 *   pairs           our pairs of that style code (any size); filtered here
 * → { verdict, settled, pairs }
 *   in_shopify | cancelled | presell | cross | waiting | unknown | goat_only | no_mark | no_pair
 */
export function goatVerdict({ order, shopify = null, shopifyChecked = false, known = null, pairs = [], now }) {
  const done = (verdict, list = []) => ({ verdict, settled: true, pairs: list });
  const open = (verdict, list = []) => ({ verdict, settled: false, pairs: list });
  if (shopify) return done('in_shopify');
  if (isCancelled(order?.status ?? order?.alias_status)) return done('cancelled');
  if (known === 'presell' || known === 'cross') return done(known);
  const age = now - ms(order?.sold_at);
  if (!(age >= GRACE_MS)) return open('waiting');
  if (!shopifyChecked) return open('unknown');

  const fit = pairsForOrder(order, pairs);
  const marked = fit.filter((p) => p.goat_only);
  // Looked at again for a while, both ways: a person may put the mark on (then it clears by itself),
  // or take the mark off a pair again (then the order comes back for a person).
  const old = age > RECHECK_DAYS * DAY;
  if (marked.length) return { verdict: 'goat_only', settled: old, pairs: marked.slice(0, 12).map(pairLine) };
  const held = [...fit].sort((a, b) => LEFT.includes(a.status) - LEFT.includes(b.status));
  return { verdict: fit.length ? 'no_mark' : 'no_pair', settled: old, pairs: held.slice(0, 12).map(pairLine) };
}

// What each verdict means, and what a person should do. Complete sentences (owner's rule).
export const VERDICT_LABEL = {
  in_shopify: 'In Shopify',
  cancelled: 'Cancelled',
  presell: 'Pre-sell sale',
  cross: 'Alias Cross-Listing sale',
  goat_only: 'GOAT-only pair',
  no_mark: 'No pair is marked GOAT-only',
  no_pair: 'We have no pair',
  waiting: 'Too new to check',
  unknown: 'Not checked yet',
  new: 'Not checked yet',
};
export const VERDICT_WORDS = {
  in_shopify: 'Shopify has this order. It is a normal sale.',
  cancelled: 'This order was cancelled on GOAT. Nothing needs to be done.',
  presell: 'This pair was sold from Pre-sell Listings, which does not use Shopify.',
  cross: 'This pair was sold from Alias Cross-Listing, which does not use Shopify.',
  goat_only: 'Shopify does not have this order, and we have a pair of this shoe and size that is marked GOAT-only. This is what we expect.',
  no_mark: 'Shopify does not have this order. We have this shoe and size, but no pair is marked GOAT-only. Find the pair that was sold and mark it GOAT-only, or find out why Shopify did not get the order.',
  no_pair: 'Shopify does not have this order, and our records show no pair of this shoe and size. Find out which pair was sold and where it is.',
  waiting: 'This order was sold less than 30 minutes ago. It is checked again soon.',
  unknown: 'Shopify could not be read for this order yet. It is checked again on the next run.',
  new: 'This order was not checked yet. It is checked on the next run.',
};
