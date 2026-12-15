// Count Existing Stock → "Counted old stock" → Check against Shopify
// (docs/context/existing-stock.md). Pure: the verdict for one SKU from what WE hold and what
// Shopify holds, and the CSV of a check. The server (api/_lib/existing-check.js) and the
// screen both use it; nothing here reads a clock, the network or the database.
//
// Shopify's side is `shopifyHoldings(...)` (src/lib/shopifyCheck.js) - the same live read and
// the same matching as Inventory's 🛍 Check Shopify and Stock Check: the style code is the
// variant sku or stands alone in the product TITLE, and sizes match through `sizeKey`.
// A GS pair received as men's is compared as the men's code and size it is filed under
// (`items.sku` / `items.size`), because that is what is listed (receiving.md).
import { sizeKey } from './shopifyCheck.js';

/** Which statuses are "a pair we hold": everything except these. */
export const EXISTING_GONE_STATUSES = ['sold', 'shipped', 'missing', 'used', 'pre_sold'];

/** How many SKUs one press of "Check against Shopify" may take. */
export const EXISTING_CHECK_MAX = 200;

// Every answer a size can get. `family` is what the filter and the per-SKU line go by.
export const VERDICTS = {
  match:        { family: 'match',      tone: 'ok',   label: 'Match' },
  more:         { family: 'mismatch',   tone: 'warn', label: 'Shopify has more' },
  fewer:        { family: 'mismatch',   tone: 'warn', label: 'Shopify has fewer' },
  no_listing:   { family: 'not_listed', tone: 'bad',  label: 'Not listed on Shopify: no listing for this shoe' },
  size_missing: { family: 'not_listed', tone: 'bad',  label: 'Not listed on Shopify: the listing does not have this size' },
  zero:         { family: 'not_listed', tone: 'bad',  label: 'Not listed on Shopify: this size is listed with 0 stock' },
  inactive:     { family: 'not_listed', tone: 'bad',  label: 'Not listed on Shopify: the listing is draft or archived' },
};
export const FAMILIES = {
  not_listed: { tone: 'bad', label: 'Not listed' },
  mismatch: { tone: 'warn', label: 'Mismatch' },
  match: { tone: 'ok', label: 'Match' },
  error: { tone: 'muted', label: 'Could not check' },
};
const plural = (n) => `${n} ${n === 1 ? 'pair' : 'pairs'}`;

/**
 * One size. `all` = every pair we hold of this SKU + size (old stock AND received stock):
 * THIS is the number compared with Shopify, because Shopify's number covers both.
 * `old` = the old-stock pairs among them (shown, never compared on its own).
 * `products` = shopifyHoldings(...) for the SKU.
 * -> { code, family, shopify, diff, text }   shopify = for sale on ACTIVE listings
 */
export function sizeVerdict({ all = 0 }, products = [], size) {
  const k = sizeKey(size);
  let qty = 0; let onActive = false; let onInactive = false;
  const anyActive = products.some((p) => p.status === 'ACTIVE');
  for (const p of products) {
    for (const z of p.sizes || []) {
      if (sizeKey(z.size) !== k) continue;
      if (p.status === 'ACTIVE') { onActive = true; if (z.qty > 0) qty += z.qty; } else onInactive = true;
    }
  }
  const out = (code, text) => ({ code, family: VERDICTS[code].family, shopify: qty, diff: qty - all, text });
  if (!products.length) return out('no_listing', 'Not listed on Shopify: no listing for this shoe');
  if (!onActive) {
    // Nothing for sale carries this size. Say why: only a draft / archived copy has it (or
    // there is no active listing at all), or the active listing simply lacks the size.
    if (!anyActive || onInactive) return out('inactive', 'Not listed on Shopify: the listing is draft or archived');
    return out('size_missing', 'Not listed on Shopify: the listing does not have this size');
  }
  if (qty <= 0 && all > 0) return out('zero', 'Not listed on Shopify: this size is listed with 0 stock');
  if (qty === all) return out('match', 'Match');
  if (qty > all) return out('more', `Shopify has more (by ${qty - all})`);
  return out('fewer', `Shopify has fewer (by ${all - qty})`);
}

const sizeNum = (s) => { const m = String(s).match(/[\d.]+/); return m ? parseFloat(m[0]) : Infinity; };

/**
 * One SKU. `counts` = [{ size, old, all }] for the sizes that HAVE old stock.
 * `shop` = { products } or { error } (Shopify could not be read).
 * -> { rollup, text, sizes: [{ size, old, all, shopify, code, family, text }], error }
 * rollup: 'error' when Shopify could not be read (never "not listed"); else the loudest of
 * its sizes: not_listed, then mismatch, then match.
 */
export function skuVerdict(counts = [], shop = {}) {
  const rows = [...counts].sort((a, b) => sizeNum(a.size) - sizeNum(b.size) || String(a.size).localeCompare(String(b.size)));
  if (shop.error) {
    return { rollup: 'error', text: 'Could not check', error: String(shop.error), sizes: rows.map((c) => ({ size: c.size, old: c.old, all: c.all, shopify: null, code: 'error', family: 'error', text: 'Could not check' })) };
  }
  const sizes = rows.map((c) => ({ size: c.size, old: c.old, all: c.all, ...sizeVerdict(c, shop.products || [], c.size) }));
  const n = (f) => sizes.filter((z) => z.family === f).length;
  const rollup = n('not_listed') ? 'not_listed' : n('mismatch') ? 'mismatch' : 'match';
  const text = rollup === 'not_listed' ? `Not listed: ${n('not_listed')} of ${sizes.length} ${sizes.length === 1 ? 'size' : 'sizes'}`
    : rollup === 'mismatch' ? `Mismatch on ${n('mismatch')} of ${sizes.length} ${sizes.length === 1 ? 'size' : 'sizes'}`
      : sizes.length ? 'Match on every size' : 'No sized pairs to compare';
  return { rollup, text, error: null, sizes };
}

// A cell a spreadsheet would run as a formula gets a leading apostrophe (a plain number does not).
const cell = (v) => {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const EXISTING_CHECK_CSV_HEAD = ['SKU', 'Name', 'Size', 'Old stock', 'All we hold', 'Shopify', 'Verdict', 'Location', 'Checked (EST)', 'Checked by'];
/**
 * rows = [{ sku, name, location, checked, by, sizes: [{ size, old, all, shopify, text }], rollup, error }]
 * (`location` and `checked` already as words). One line per size; a SKU that could not be
 * checked still gets its lines, with Shopify blank - never 0.
 */
export function existingCheckCsv(rows = []) {
  const lines = [EXISTING_CHECK_CSV_HEAD];
  for (const r of rows) {
    const sizes = r.sizes?.length ? r.sizes : [{ size: '', old: '', all: '', shopify: null, text: r.rollup === 'error' ? 'Could not check' : '' }];
    for (const z of sizes) {
      lines.push([r.sku, r.name, z.size, z.old, z.all, z.shopify == null ? '' : z.shopify, z.text, r.location, r.checked, r.by]);
    }
  }
  return `﻿${lines.map((l) => l.map(cell).join(',')).join('\r\n')}\r\n`;
}
export { plural as pairsWord };
