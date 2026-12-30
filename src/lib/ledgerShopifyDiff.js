// Where our count and Shopify's differ — the pure half (docs/context/order-ledger.md, "Our count
// against Shopify's"). No I/O, no clock. It only COMPARES: nothing here changes a pair or Shopify.
//
// Our side is the order ledger's own answer (orderLedgerStockMany → shoeNumbers): On hand −
// Committed = Available per shoe + size. Shopify's side is its stored copy of every listing size
// (shopify_listing_variants): the style code read off the product title (styleFromTitle, as the
// ledger reads an order's line), the size by the ledger's number-only rule.
import { skuCodes } from './sku.js';
import { styleKeyOf, sizeNumberKey, shoeNumbers } from './orderLedger.js';

export const DIFF_FILTERS = ['all', 'more', 'less', 'not_on_shopify', 'only_shopify'];
export const DIFF_FILTER_WORDS = {
  all: 'Every difference', more: 'Shopify shows more', less: 'Shopify shows less',
  not_on_shopify: 'Not on Shopify', only_shopify: 'Only on Shopify',
};
// Which rows a filter keeps. "More" holds "only on Shopify" too, and "less" holds "not on Shopify".
const KINDS_OF = { all: null, more: ['more', 'only_shopify'], less: ['less', 'not_on_shopify'], not_on_shopify: ['not_on_shopify'], only_shopify: ['only_shopify'] };
export const diffFilterOf = (v) => (DIFF_FILTERS.includes(v) ? v : 'all');

const codesOf = (raw) => skuCodes(raw).map(styleKeyOf).filter(Boolean);
const pairs = (n) => `${n} pair${n === 1 ? '' : 's'}`;

/**
 * The shoes to compare. A SKU written with two codes is ONE shoe (both codes together), and a GS
 * pair received as men's ties its original code to the code it is sold under, so every pair is
 * counted once. A style Shopify lists that we hold no pair of, and a style only an order names,
 * are shoes too.
 *   skuRows   [{ sku, osku, name, n }]   every SKU we still hold a pair of (any status but gone)
 *   variants  [{ style, product_title }] Shopify's stored copy
 *   committed [style key]                styles an order holds a pair of
 * → [{ keys: [style keys], sku, name }]
 */
export function diffShoes(skuRows = [], variants = [], committed = []) {
  const parent = new Map();
  const find = (k) => { let r = k; while (parent.get(r) !== r) r = parent.get(r); parent.set(k, r); return r; };
  const add = (k) => { if (!parent.has(k)) parent.set(k, k); };
  const label = new Map();   // style key → { sku, name, n } as our pairs write it
  for (const row of skuRows) {
    const keys = [...new Set([...codesOf(row.sku), ...codesOf(row.osku)])];
    keys.forEach(add);
    for (let i = 1; i < keys.length; i += 1) parent.set(find(keys[i]), find(keys[0]));
    for (const k of codesOf(row.sku)) {
      const cur = label.get(k);
      const more = codesOf(row.sku).length;
      // The spelling with the most codes names the shoe; among equals, the one with the most pairs.
      if (!cur || more > cur.codes || (more === cur.codes && (Number(row.n) || 0) > cur.n)) label.set(k, { sku: String(row.sku).trim(), name: row.name || '', n: Number(row.n) || 0, codes: more });
    }
  }
  const listed = new Map();  // style key → { sku, name } as Shopify writes it
  for (const v of variants) {
    const k = styleKeyOf(v.style);
    if (!k) continue;
    add(k);
    if (!listed.has(k)) listed.set(k, { sku: String(v.style).trim().toUpperCase(), name: v.product_title || '' });
  }
  for (const k of committed) if (k) add(String(k));
  const groups = new Map();
  for (const k of parent.keys()) { const r = find(k); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(k); }
  return [...groups.values()].map((keys) => {
    const ours = keys.map((k) => label.get(k)).filter(Boolean).sort((a, b) => b.codes - a.codes || b.n - a.n)[0];
    const theirs = keys.map((k) => listed.get(k)).find(Boolean);
    return { keys: keys.sort(), sku: ours?.sku || theirs?.sku || keys[0], name: ours?.name || theirs?.name || '' };
  });
}

// Why a pair we still have is not on hand, in the words of a reason line.
const HELD = {
  goat_only: 'GOAT-only', pre_sell: 'held for a pre-sell', waitlist: 'on the waitlist', pre_sold: 'pre-sold', no_box: 'without a box',
  issue: 'held by an inbound issue', box_swap: 'waiting for a box swap', returned: 'returned', missing: 'marked Probably Sold',
};
const heldList = (held) => [...held].sort((a, b) => b.n - a.n).map((h) => `${h.n} ${HELD[h.why] || String(h.why || '').replace(/_/g, ' ')}`).join(', ');

/** What a row means and what a person should do about it, in complete sentences. */
export function diffReason(r) {
  const out = [];
  const gap = Math.abs(r.diff);
  const heldN = r.held.reduce((n, h) => n + h.n, 0);
  if (r.kind === 'only_shopify') {
    out.push(`Shopify can sell ${pairs(r.shopify)} of this size, and we have no pair on hand.`);
    if (heldN) out.push(`We do hold ${pairs(heldN)} of this size that ${heldN === 1 ? 'is' : 'are'} kept off Shopify on purpose (${heldList(r.held)}), so ${heldN === 1 ? 'it does' : 'they do'} not cover a Shopify sale.`);
    out.push(r.shopify === 1 ? 'Look for the pair on the shelf. If it is not there, set this size to 0 on Shopify so that it cannot be sold.'
      : 'Look for the pairs on the shelf. If they are not there, set this size to 0 on Shopify so that it cannot be sold.');
  } else if (r.kind === 'more') {
    out.push(`Shopify can sell ${pairs(gap)} more than we have available.`);
    if (r.committed > 0) out.push(`${pairs(r.committed)} of this size ${r.committed === 1 ? 'is' : 'are'} already on orders and ${r.committed === 1 ? 'was' : 'were'} not scanned out yet.`);
    if (r.oversold > 0) out.push(`This size is oversold by ${r.oversold}: more pairs are on orders than we hold.`);
    out.push('Count this size on the shelf. If our count is right, lower the quantity on Shopify.');
  } else if (r.kind === 'not_on_shopify') {
    out.push(r.listing === 'no_listing'
      ? `No Shopify listing has this style code in its title, so no sales channel can sell ${gap === 1 ? 'this pair' : `these ${gap} pairs`}. List the shoe, or correct the title of its listing.`
      : `The Shopify listing of this shoe has no size ${r.size}, so no sales channel can sell ${gap === 1 ? 'this pair' : `these ${gap} pairs`}. Add the size to the listing.`);
  } else {
    if (r.listing === 'inactive') out.push(`The Shopify listing of this shoe is ${r.status === 'DRAFT' ? 'a draft' : r.status === 'ARCHIVED' ? 'archived' : 'not active'}, so nobody can buy this size${r.inactive_qty > 0 ? ` (the listing holds ${r.inactive_qty})` : ''}. Make the listing active if the shoe should be for sale.`);
    else {
      out.push(`We have ${pairs(gap)} more available than Shopify offers.`);
      if (r.negative) out.push('Shopify shows a quantity below zero for this size, which means it sold more than it had.');
      out.push('Count this size on the shelf. If the pairs are there, raise the quantity on Shopify so that they can be sold.');
    }
  }
  if (heldN && r.kind !== 'only_shopify') out.push(`${heldN} more pair${heldN === 1 ? '' : 's'} of this size ${heldN === 1 ? 'is' : 'are'} not counted as On hand: ${heldList(r.held)}.`);
  return out.join(' ');
}

const numericId = (gid) => String(gid || '').split('/').pop() || '';

/**
 * The comparison. `shoes` from diffShoes; `stock[n]` = orderLedgerStockMany's answer for shoe n
 * ({ onHand, committed, heldSizes }); `variants` = Shopify's stored copy ({ style, size, qty,
 * status, product_id, product_title }).
 * → { rows, totals, skipped }. One row per shoe + size where Shopify's quantity for sale is not
 * our Available. Shopify HIGHER first (largest first): those are the ones that can oversell.
 *   Shopify's quantity = the ACTIVE listings' quantities, a negative one counted as 0 (a draft or
 *   archived listing sells nothing). Available is never negative (shoeNumbers).
 *   Pairs held back on purpose (GOAT-only, pre-sell, waitlist) and empty boxes are not On hand, so
 *   they make no row by themselves.
 */
export function ledgerShopifyDiff({ shoes = [], stock = [], variants = [] } = {}) {
  const shoeOf = new Map();
  shoes.forEach((s, n) => { for (const k of s.keys) shoeOf.set(k, n); });
  const skipped = { noStyle: 0, noStylePairs: 0, noSize: 0, noSizePairs: 0, ourNoSize: 0 };
  const listed = shoes.map(() => new Map());   // per shoe: size → Shopify's side
  const anyListing = shoes.map(() => null);
  for (const v of variants) {
    const qty = Math.trunc(Number(v.qty) || 0);
    const active = v.status === 'ACTIVE';
    const n = shoeOf.get(styleKeyOf(v.style));
    if (n === undefined) { skipped.noStyle += 1; if (active && qty > 0) skipped.noStylePairs += qty; continue; }
    if (!anyListing[n] || (active && anyListing[n].status !== 'ACTIVE')) anyListing[n] = { status: v.status, product: numericId(v.product_id), title: v.product_title || '' };
    const size = sizeNumberKey(v.size);
    if (!size) { skipped.noSize += 1; if (active && qty > 0) skipped.noSizePairs += qty; continue; }
    if (!listed[n].has(size)) listed[n].set(size, { qty: 0, inactive_qty: 0, active: false, status: null, negative: false, product: '' });
    const z = listed[n].get(size);
    if (active) { z.qty += Math.max(0, qty); z.active = true; z.status = 'ACTIVE'; z.product = numericId(v.product_id); if (qty < 0) z.negative = true; } else {
      z.inactive_qty += Math.max(0, qty);
      if (!z.status) { z.status = v.status || null; z.product = numericId(v.product_id); }
    }
  }
  const rows = [];
  let compared = 0;
  shoes.forEach((shoe, n) => {
    const ours = new Map(shoeNumbers(stock[n]?.onHand, stock[n]?.committed).sizes.map((z) => [z.size, z]));
    const held = new Map();
    for (const h of stock[n]?.heldSizes || []) {
      const size = sizeNumberKey(h.size);
      if (!size) continue;
      if (!held.has(size)) held.set(size, []);
      const cur = held.get(size).find((x) => x.why === h.why);
      if (cur) cur.n += h.n; else held.get(size).push({ why: h.why, n: h.n });
    }
    if (ours.has('?')) skipped.ourNoSize += ours.get('?').on_hand;
    for (const size of new Set([...ours.keys(), ...listed[n].keys()])) {
      if (size === '?') continue;
      const o = ours.get(size) || { on_hand: 0, committed: 0, available: 0, oversold: 0 };
      const s = listed[n].get(size) || null;
      const shopify = s ? s.qty : 0;
      compared += 1;
      if (shopify === o.available) continue;
      const diff = shopify - o.available;
      const kind = diff > 0 ? (o.on_hand === 0 ? 'only_shopify' : 'more') : (s ? 'less' : 'not_on_shopify');
      const row = {
        id: `${shoe.keys[0]}|${size}`, sku: shoe.sku, name: shoe.name, keys: shoe.keys, size,
        on_hand: o.on_hand, committed: o.committed, available: o.available, oversold: o.oversold,
        shopify, diff, kind, held: held.get(size) || [],
        listing: s ? (s.active ? 'active' : 'inactive') : (anyListing[n] ? 'no_size' : 'no_listing'),
        status: s?.status || anyListing[n]?.status || null, inactive_qty: s?.inactive_qty || 0, negative: !!s?.negative,
        product: s?.product || anyListing[n]?.product || '',
      };
      row.reason = diffReason(row);
      rows.push(row);
    }
  });
  rows.sort((a, b) => (b.diff > 0) - (a.diff > 0) || Math.abs(b.diff) - Math.abs(a.diff) || a.sku.localeCompare(b.sku) || Number(a.size) - Number(b.size));
  return { rows, totals: diffTotals(rows, compared), skipped };
}

/** How many sizes differ each way, and how many pairs. */
export function diffTotals(rows, compared = rows.length) {
  const t = { compared, differ: rows.length };
  for (const f of DIFF_FILTERS.slice(1)) t[f] = { sizes: 0, pairs: 0 };
  for (const r of rows) {
    const n = Math.abs(r.diff);
    const dir = r.diff > 0 ? 'more' : 'less';
    t[dir].sizes += 1; t[dir].pairs += n;
    if (r.kind !== dir) { t[r.kind].sizes += 1; t[r.kind].pairs += n; }
  }
  return t;
}

/** The rows a filter and a search keep. The search reads every word in the SKU, its codes or the name. */
export function filterDiff(rows, { filter = 'all', q = '' } = {}) {
  const kinds = KINDS_OF[diffFilterOf(filter)];
  const words = String(q || '').toUpperCase().split(/\s+/).map((w) => w.trim()).filter(Boolean);
  return rows.filter((r) => {
    if (kinds && !kinds.includes(r.kind)) return false;
    if (!words.length) return true;
    const hay = `${r.sku} ${r.name}`.toUpperCase();
    const keys = `${styleKeyOf(r.sku)} ${r.keys.join(' ')}`;
    return words.every((w) => hay.includes(w) || (styleKeyOf(w) && keys.includes(styleKeyOf(w))));
  });
}

export const DIFF_KIND_WORDS = { more: 'Shopify shows more', only_shopify: 'Only on Shopify', less: 'Shopify shows less', not_on_shopify: 'Not on Shopify' };
const cell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** The list as a CSV (the rows of the current filter). */
export function diffCsv(rows) {
  const head = ['SKU', 'Shoe', 'Size', 'On hand', 'Committed', 'Available', 'Shopify quantity', 'Difference (Shopify less Available)', 'What differs', 'What it means and what to do'];
  const lines = rows.map((r) => [r.sku, r.name, r.size, r.on_hand, r.committed, r.available, r.shopify, r.diff, DIFF_KIND_WORDS[r.kind] || r.kind, r.reason].map(cell).join(','));
  return [head.map(cell).join(','), ...lines].join('\r\n');
}
