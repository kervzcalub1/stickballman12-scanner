// The order ledger — the pure half (docs/context/order-ledger.md). No I/O, no clock.
//
// A Shopify order knows a shoe and a size, never one of our stickers, so an order RESERVES:
// one unit per pair, and On hand − Committed = Available per style code + size. Everything the
// reservation does when an order changes is decided here; api/_lib/db.js only writes it down.

import { skuCodes } from './sku.js';
import { orderShipInfo } from './presellFulfill.js';

export const MATCHES = ['ok', 'no_style', 'no_size'];
// Orders made up to this many days BEFORE the start are taken in too ("the system is always
// live": what was still waiting to ship at switch-on must be in the ledger).
export const LOOKBACK_DAYS = 7;
export const intakeFrom = (start) => (start ? new Date(new Date(start).getTime() - LOOKBACK_DAYS * 86_400_000).toISOString() : null);
// Shopify never marks these fulfilled or cancelled: only the platform's own answer knows.
export const PLATFORM_READ = ['alias', 'stockx'];
// Their shipping label exists from the sale (Stadium Goods writes its tracking on the order at
// once), so a pair for one of these is matched by its label, never by elimination.
export const LABEL_PLATFORMS = ['alias', 'stockx', 'sg'];
/** A pair is owed to our records: reserved, or gone (the platform says shipped) with no scan. */
export const isCommitted = (u) => u.state === 'open' || (u.state === 'exception' && u.exception_reason === 'shipped_no_scan');
export const COMMITTED_SQL = `(u.state = 'open' OR (u.state = 'exception' AND u.exception_reason = 'shipped_no_scan'))`;
export const UNIT_STATES = ['open', 'shipped', 'released', 'exception', 'unmatched'];

export const styleKeyOf = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * THE OWNER'S SIZE RULE: compare the size NUMBER only. Letters (Y, W, M, "US") are ignored;
 * "10.5" is not "10". "9M/10.5W" and "10 / White" are read from their first part that is a size.
 * A range ("6-12"), a clothing size ("XL", "32") or nothing at all → ''.
 */
export function sizeNumberKey(raw) {
  const text = String(raw ?? '').toUpperCase().replace(/(\d)\s+1\/2\b/g, '$1.5');
  for (const part of text.split('/')) {
    const t = part.replace(/\b(US|SIZE|MEN'?S|WOMEN'?S|YOUTH|KIDS?|WIDE)\b/g, ' ').replace(/^\s*US(?=\s*\d)/, ' ').trim();
    const m = t.match(/^(?:(?:GS|PS|TD|M|W|Y|C|K)[\s-]*)?(\d{1,2}(?:\.\d+)?)(?:[\s-]*(?:GS|PS|TD|M|W|Y|C|K))?$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (n > 0 && n <= 22) return String(n);
  }
  return '';
}

/**
 * Which channel an order came from. `marketplace` = platformOfShopifyOrder(node)
 * (api/_lib/shopify-order-index.js); what it does not know is POIZON, our web store, or other.
 */
export function ledgerPlatform(node, marketplace = null) {
  if (marketplace) return marketplace;
  const app = String(node?.app?.name || '');
  const channel = String(node?.channelInformation?.channelDefinition?.channelName || '');
  if (/poizon/i.test(app)) return 'poizon';
  if (String(node?.sourceName || '').toLowerCase() === 'web' || /online\s*store/i.test(`${app} | ${channel}`)) return 'web';
  return 'other';
}

export const PLATFORM_LABEL = {
  stockx: 'StockX', alias: 'GOAT / Alias', sg: 'Stadium Goods', temu: 'Temu', kc: 'KicksCrew', ebay: 'eBay',
  tiktok: 'TikTok', shein: 'SHEIN', poizon: 'POIZON', web: 'Our web store', other: 'Other',
};

/** One entry per pair the order asks for now. Never drops a pair: what cannot be read says why. */
export function desiredUnits(snapshot, styleOf) {
  const out = [];
  for (const l of snapshot?.lines || []) {
    const qty = Math.max(0, Math.trunc(Number(l.currentQuantity ?? l.quantity) || 0));
    const style = styleKeyOf(styleOf(l.title));
    const size = sizeNumberKey(l.variantTitle);
    const match = !style ? 'no_style' : !size ? 'no_size' : 'ok';
    for (let n = 1; n <= qty; n += 1) {
      out.push({
        line_item_id: String(l.id), unit_no: n, style_key: style || null, size_key: size || null, sku_raw: l.sku || null,
        title: l.title || null, variant_title: l.variantTitle || null, match, state: match === 'ok' ? 'open' : 'unmatched',
      });
    }
  }
  return out;
}

const ms = (v) => (v ? new Date(v).getTime() : NaN);
const keyOf = (u) => `${u.line_item_id}#${u.unit_no}`;
const LIVE = ['open', 'unmatched'];
// Only what an order change released comes back when the order changes again.
const REOPENABLE = ['shopify_cancelled', 'quantity_reduced'];

/**
 * The order to read a pass's due orders in: the platforms TAKE TURNS, each in its own order of
 * urgency, so one platform with a long queue cannot use every place of the pass and leave the
 * other unread. Pure. `due` is already sorted by urgency.
 */
export function takeTurns(due = []) {
  const queues = new Map();
  for (const o of due) { if (!queues.has(o.platform)) queues.set(o.platform, []); queues.get(o.platform).push(o); }
  const lists = [...queues.values()];
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i += 1) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

const set = (u, state, reason = null, more = {}) => ({ op: 'set', line_item_id: u.line_item_id, unit_no: u.unit_no, state, released_reason: reason, ...more });
// A pair that was scanned out for an order that is now cancelled (or whose line is gone): for a
// person. A unit closed as history (`before_start`) has no pair of ours behind it and stays.
const afterScan = (u) => (u.state === 'shipped' && u.matched_by !== 'before_start' ? [set(u, 'exception', null, { exception_reason: 'cancelled_after_scan' })] : []);

// What a cancellation gives back: a reserved or unmatched pair, and one the platform called shipped
// with no scan (no pair of ours is tied to it, so nothing else would ever take it off Committed).
const freedByCancel = (u) => LIVE.includes(u.state) || (u.state === 'exception' && u.exception_reason === 'shipped_no_scan');
// A cancelled (or deleted) order: what was reserved is free; what already left is for a person.
const releaseAll = (units, reason) => units.flatMap((u) => (freedByCancel(u) ? [set(u, 'released', reason)] : afterScan(u)));

/**
 * The order is SHIPPED (the platform says so, or Shopify's fulfilled mark) and this pair is still
 * reserved. Made before the start: history, never ours to scan. Made after: the pair left the
 * building without a scan, and stays owed to our records until a person names it.
 */
export const shippedEffect = (beforeStart) => (beforeStart
  ? { state: 'shipped', matched_by: 'before_start', exception_reason: null }
  : { state: 'exception', exception_reason: 'shipped_no_scan' });

/** Shopify's own word on an order no platform read covers: cancelled | shipped | to_ship. */
export const shopifyShipState = (snapshot) => (snapshot?.cancelledAt ? 'cancelled' : snapshot?.fulfilled ? 'shipped' : 'to_ship');

/**
 * What a new reading of an order does to the units held for it.
 *   existingUnits  the rows held: { line_item_id, unit_no, state, released_reason, exception_reason }
 *   snapshot       { createdAt, updatedAt, cancelledAt, platform, lines: [...] } | { deleted: true }
 *   order          the stored order row { shopify_updated_at, deleted_at } | null when new
 *   start          the go-live cut-off (ISO) · styleOf(title) → style code or null
 * → { apply: false, reason } | { apply: true, ops: [{ op: 'add'|'set', ... }] }
 */
export function reconcile(existingUnits = [], snapshot, { order = null, start = null, styleOf = () => null } = {}) {
  if (snapshot?.deleted) {
    if (!order) return { apply: false, reason: 'unknown' };
    if (order.deleted_at) return { apply: false, reason: 'deleted' };
    return { apply: true, ops: releaseAll(existingUnits, 'shopify_deleted') };
  }
  // The cut-off decides what is taken IN. An order already held keeps being followed (a cut-off
  // moved later must not leave its cancellation unheard and its pairs reserved for ever).
  // Taken in from LOOKBACK_DAYS before the start: those orders may still be waiting to ship.
  if (!order && !(start && ms(snapshot?.createdAt) >= ms(intakeFrom(start)))) return { apply: false, reason: 'before_start' };
  if (order?.deleted_at) return { apply: false, reason: 'deleted' };
  if (order?.shopify_updated_at && !(ms(snapshot.updatedAt) > ms(order.shopify_updated_at))) return { apply: false, reason: 'not_newer' };

  // SHEIN keeps its own ledger (shein_order_units): the order is saved, no pair is reserved here.
  if (snapshot.platform === 'shein') return { apply: true, ops: [] };

  // Cancelled comes before the quantities: Shopify sets currentQuantity to 0 on a restocked cancel.
  if (snapshot.cancelledAt) return { apply: true, ops: releaseAll(existingUnits, 'shopify_cancelled') };

  const wanted = new Map(desiredUnits(snapshot, styleOf).map((u) => [keyOf(u), u]));
  const held = new Set(existingUnits.map(keyOf));
  const ops = [];
  for (const u of existingUnits) {
    const w = wanted.get(keyOf(u));
    if (!w) {
      // Also a pair the platform called shipped with no scan: the line no longer asks for it, and
      // no pair of ours is tied to it, so nothing else would ever take it off Committed.
      if (freedByCancel(u)) ops.push(set(u, 'released', 'quantity_reduced'));
      else ops.push(...afterScan(u));
    } else if (u.state === 'released' && REOPENABLE.includes(u.released_reason)) {
      ops.push(set(u, w.state));
    }
  }
  for (const [k, w] of wanted) if (!held.has(k)) ops.push({ op: 'add', ...w });

  // Shopify's fulfilled mark, for the channels no platform read covers. (Alias and StockX orders
  // are never marked by Shopify: api/_lib/order-ledger-platform.js settles those.)
  // An Alias / StockX order the PLATFORM already settled keeps that answer when Shopify changes the
  // order afterwards (a quantity put back): a pair reserved again on a shipped order is "shipped,
  // no scan" at once, and on a cancelled one it is released. Otherwise it would sit as plainly
  // reserved, because the platform read only acts when the platform's answer changes.
  const byPlatform = PLATFORM_READ.includes(snapshot.platform);
  if (byPlatform && order?.ship_state === 'cancelled') {
    const touched = new Set(ops.map(keyOf));
    // Everything a cancellation frees (reserved, unmatched, shipped-no-scan), whether this reading
    // would have reopened it or it was simply still there.
    for (let i = 0; i < ops.length; i += 1) if (ops[i].op === 'set' && LIVE.includes(ops[i].state)) ops[i] = { ...ops[i], state: 'released', released_reason: 'platform_cancelled' };
    for (const u of existingUnits) if (freedByCancel(u) && !touched.has(keyOf(u))) ops.push(set(u, 'released', 'platform_cancelled'));
    return { apply: true, ops: ops.filter((o) => o.op !== 'add') };
  }
  if (byPlatform ? order?.ship_state === 'shipped' : snapshot.fulfilled) {
    const eff = shippedEffect(!!start && ms(snapshot.createdAt) < ms(start));
    const touched = new Set(ops.map(keyOf));
    for (let i = 0; i < ops.length; i += 1) if (ops[i].state === 'open') ops[i] = { ...ops[i], ...eff };
    for (const u of existingUnits) if (u.state === 'open' && !touched.has(keyOf(u))) ops.push(set(u, eff.state, null, eff));
  }
  return { apply: true, ops };
}

/**
 * What the platform's answer does to an order's units (the same rules as a Shopify reading).
 *   units: [{ id, state, exception_reason, scan_out_id, matched_by }] · shipState: 'cancelled' | 'shipped' | …
 * → [{ id, state, released_reason?, exception_reason?, matched_by? }]
 */
export function shipEffects(units = [], shipState, { beforeStart = false } = {}) {
  if (shipState === 'cancelled') {
    return units.flatMap((u) => (freedByCancel(u) ? [{ id: u.id, state: 'released', released_reason: 'platform_cancelled' }]
      : afterScan(u).map(() => ({ id: u.id, state: 'exception', exception_reason: 'cancelled_after_scan' }))));
  }
  if (shipState === 'shipped') return units.filter((u) => u.state === 'open').map((u) => ({ id: u.id, ...shippedEffect(beforeStart) }));
  return [];
}

// ── Reading Alias / StockX (api/_lib/order-ledger-platform.js) ──
export const trackKey = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A platform's order answer → what the ledger keeps. Statuses are read by shipStateOf (pre-sell fulfilment). */
export function platformReadOf(platform, data) {
  const info = orderShipInfo(platform, platform === 'alias' ? (data?.order || data) : data);
  if (!info || !info.order_status) return null;
  const t = trackKey(info.tracking_number);
  return { platform_status: info.order_status, ship_state: info.ship_state, ship_by: info.ship_by || null, tracking: t.length >= 8 ? t : null, carrier: info.carrier || null };
}

// When an order is read again (which orders are due is chosen in the database: orderLedgerToRead).
export const REREAD_MS = 60 * 60_000;              // still to ship: at most once an hour
// Shipped: once a day for this many days, to hear of a cancellation that comes afterwards.
export const SHIPPED_REREAD_MS = 24 * 60 * 60_000;
export const SHIPPED_WATCH_DAYS = 10;
/** The last moment a shipped order may be read. Half a day of slack: each read runs a little late, and the tenth must still happen. */
export const shippedWatchMs = SHIPPED_WATCH_DAYS * SHIPPED_REREAD_MS + SHIPPED_REREAD_MS / 2;
/** After a good read. -> Date | null (a shipped order: never again; a to-ship one reads null as "now"). */
export function nextReadAt({ shipState, shippedAt = null, now }) {
  if (shipState === 'shipped') {
    const next = now + SHIPPED_REREAD_MS;
    return next <= new Date(shippedAt || now).getTime() + shippedWatchMs ? new Date(next) : null;
  }
  return shipState === 'cancelled' || shipState === 'unknown' ? null : new Date(now + REREAD_MS);
}
/** After `tries` earlier failures in a row: 1, 2, 4 … minutes, 6 hours at most. */
export const backoffMs = (tries) => Math.min(2 ** Math.min(tries, 12), 360) * 60_000;

// ── Scan Out matching (docs/context/scan-out.md) ──
/**
 * What a scanned shipping label may be stored as. Scanners read more than the printed number:
 * UPS and USPS put "420" + the ZIP code in front, FedEx prints a 34-digit code whose END is the
 * tracking number. Every form is tried against the tracking numbers on file.
 */
export function labelKeys(raw) {
  const k = trackKey(raw);
  if (k.length < 8) return [];
  const out = new Set([k]);
  const ups = k.match(/1Z[A-Z0-9]{16}/);
  if (ups) out.add(ups[0]);
  for (const re of [/^420\d{5}(9\d{21,25})$/, /^420\d{9}(9\d{21,25})$/]) { const m = k.match(re); if (m) out.add(m[1]); }
  if (/^\d{34}$/.test(k)) for (const n of [12, 14, 15]) { out.add(k.slice(-n)); out.add(k.slice(-n).replace(/^0+/, '')); }
  if (/^96\d{20}$/.test(k)) { out.add(k.slice(-15)); out.add(k.slice(-12)); }
  return [...out].filter((x) => x.length >= 8);
}

/** The style code + size number(s) one of OUR pairs answers to: every code of its SKU, and its original (GS) code at its original size. */
export function pairKeys(it) {
  const seen = new Set(); const out = [];
  const add = (codes, size) => {
    const s = sizeNumberKey(size);
    for (const c of skuCodes(codes)) {
      const style = styleKeyOf(c);
      if (style && s && !seen.has(`${style}|${s}`)) { seen.add(`${style}|${s}`); out.push({ style, size: s }); }
    }
  };
  add(it?.sku, it?.size);
  add(it?.original_sku, String(it?.original_size || '').trim() || it?.size);
  return out;
}
export const unitFits = (u, keys) => keys.some((k) => k.style === u.style_key && k.size === u.size_key);
export const expectsLabel = (u) => (u.trackings || []).length > 0 || LABEL_PLATFORMS.includes(u.platform);
export const orderNo = (o) => o?.platform_order_no || o?.name || o?.order_no || '';
export const orderWords = (o) => `${PLATFORM_LABEL[o?.platform] || o?.platform || 'an unknown platform'} order ${orderNo(o)}`.trim();
export const unitWords = (u) => `${u?.title || u?.style_key || 'a shoe'}${u?.variant_title || u?.size_key ? `, size ${u.variant_title || u.size_key}` : ''}`;
export const pairWords = (it) => `${it?.name || it?.sku || 'a shoe'}${it?.sku && it?.name ? ` (${it.sku})` : ''}${it?.size ? `, size ${it.size}` : ''}`;

/**
 * A sticker scan against the units it could ship (already locked by the caller).
 *   label rows:    every unit of the order(s) the scanned label belongs to
 *   no-label rows: every committed unit of the pair's style code(s)
 * → { bind: unit, by } | { choose: [units], scanLabel } | { none: true } |
 *   { refuse: kind, ... }   kind: mismatch | already_bound | nothing_to_ship | taken
 */
export function matchScan(rows, keys, { label = false, unitId = null, by = null } = {}) {
  if (label) {
    const committed = rows.filter(isCommitted);
    const fit = committed.find((u) => unitFits(u, keys));
    if (fit) return { bind: fit, by: 'label' };
    if (committed.length) return { refuse: 'mismatch', unit: committed[0] };
    const bound = rows.find((u) => u.state === 'shipped' && u.scan_out_id);
    if (bound) return { refuse: 'already_bound', unit: bound };
    return { refuse: 'nothing_to_ship', unit: rows[0] || null };
  }
  const cands = rows.filter((u) => isCommitted(u) && unitFits(u, keys));
  if (unitId != null) {
    const pick = cands.find((u) => Number(u.id) === Number(unitId));
    return pick ? { bind: pick, by: by || 'picked' } : { refuse: 'taken', choose: cands };
  }
  const free = cands.filter((u) => !expectsLabel(u));
  if (free.length && new Set(free.map((u) => u.shopify_order_id)).size === 1) return { bind: free[0], by: 'elimination' };
  if (free.length) return { choose: free, scanLabel: false };
  if (cands.length) return { choose: cands, scanLabel: true };
  return { none: true };
}

export const CANCEL_REASONS = {
  buyer: { released: 'cancelled_buyer', label: 'The buyer or the platform cancelled it.', next: '' },
  not_found: { released: 'cancelled_not_found', label: 'We could not find the pair.', next: 'No pair was changed. Report the pair that cannot be found on Inventory, so that our count is right.' },
  defective: { released: 'cancelled_defective', label: 'The pair is defective.', next: 'No pair was changed. Report the defective pair on Inbound Issues, so that it is held and not sold again.' },
};
export const EXCEPTION_WORDS = {
  shipped_no_scan: 'The platform says this order shipped, but no pair was scanned out for it.',
  cancelled_after_scan: 'This order was cancelled after its pair was scanned out.',
  platform_unreadable: 'The platform could not find this order, so we do not know if it shipped.',
};

/**
 * On hand − committed per size. `onHand` = [{ size, n }] as our pairs are written (read here by
 * the number-only rule); `committed` = [{ size_key, n }]. A size we cannot read is shown as '?'.
 */
export function availability(onHand = [], committed = []) {
  const by = new Map();
  const at = (size) => { if (!by.has(size)) by.set(size, { size, on_hand: 0, committed: 0 }); return by.get(size); };
  for (const r of onHand) at(sizeNumberKey(r.size) || '?').on_hand += Number(r.n) || 0;
  for (const r of committed) at(r.size_key || '?').committed += Number(r.n) || 0;
  return [...by.values()]
    .map((r) => ({ ...r, available: r.on_hand - r.committed }))
    .sort((a, b) => (a.size === '?') - (b.size === '?') || Number(a.size) - Number(b.size));
}

// ── Inventory: On hand / Committed / Available on a shoe and on each size (docs/context/inventory.md) ──
/**
 * A shoe's three numbers, per size and in all. Available is never negative: a size with more
 * pairs on orders than on hand has Available 0 and `oversold` = how many pairs short.
 */
export function shoeNumbers(onHand = [], committed = []) {
  const sizes = availability(onHand, committed).map((z) => ({ ...z, available: Math.max(0, z.available), oversold: Math.max(0, -z.available) }));
  const sum = (k) => sizes.reduce((n, z) => n + z[k], 0);
  return { sizes, on_hand: sum('on_hand'), committed: sum('committed'), available: sum('available'), oversold: sum('oversold') };
}
/** The numbers of the size a chip shows ("9W" and an order for "9" are one size inside a shoe). */
export const sizeNumbers = (shoe, size) => (shoe?.sizes || []).find((z) => z.size === (sizeNumberKey(size) || '?')) || null;
export const oversoldWords = (n, size = null) => `Oversold by ${n}${size ? ` in size ${size}` : ''}: more pairs are on orders than we hold.`;
// Why a pair we still have is not counted as On hand (`why` from orderLedgerStockMany).
const HELD_WORDS = {
  no_box: 'without a box', issue: 'held by an inbound issue', box_swap: 'waiting for a box swap', returned: 'returned',
  missing: 'Probably Sold', pre_sold: 'pre-sold', pre_sell: 'held for a pre-sell', goat_only: 'GOAT-only', waitlist: 'on the waitlist',
};
/** "2 more pairs are not counted as On hand: 1 without a box, 1 held by an inbound issue." or ''. */
export function heldWords(held = []) {
  const n = held.reduce((t, h) => t + h.n, 0);
  if (!n) return '';
  const parts = [...held].sort((a, b) => b.n - a.n).map((h) => `${h.n} ${HELD_WORDS[h.why] || String(h.why || '').replace(/_/g, ' ')}`);
  return `${n} more pair${n === 1 ? ' is' : 's are'} not counted as On hand: ${parts.join(', ')}.`;
}
