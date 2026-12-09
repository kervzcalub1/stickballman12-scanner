// One buying request as a CSV — the "Download CSV" button on the request page — and
// several ticked on the list as ONE file (`buyCartsCsv`), same columns.
//
// One row = one pair line (a shoe + size), with the request, buyer and store repeated on
// every row rather than written once as a heading: a sheet with heading rows can't be sorted
// or filtered (the same rule as `manifestCsv.js`).
//
// TWELVE COLUMNS, the owner's list (2026-12-09): the first file had 28 and nobody read past
// the tenth. Within a request the rows run Approved, then Declined, then Not buying, then
// Pending — the shoe + size order of the page is kept inside each group.
//
// Built from the cart the page already holds, so it carries exactly what that viewer may
// see. A BUYER's copy arrives from the server with the buy call stripped (`redactCartForViewer`),
// and `buyer: true` leaves those four columns out altogether instead of printing them empty.
//
// BLANK IS NOT ZERO: a quantity nobody set, a price nobody read and a line nobody priced
// are empty cells, never 0.
import { toCsv } from './manifestCsv.js';
import { estToday } from './format.js';

const LINE_STATUS = { pending: 'Pending', approved: 'Approved', rejected: 'Declined', skipped: 'Not buying' };
// Approved first, then the ones turned down; a status this list doesn't know goes last.
const DECISION_ORDER = ['approved', 'rejected', 'skipped', 'pending'];
const rank = (l) => { const i = DECISION_ORDER.indexOf(l.status); return i < 0 ? DECISION_ORDER.length : i; };
const CALL = { buy: 'Buy', watch: 'Watch', pass: 'Pass' };

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const money = (v) => (num(v) == null ? '' : num(v).toFixed(2));

const COLS = [
  ['request', 'BC Request #'], ['buyer', 'Buyer'], ['store', 'Store'],
  ['sku', 'SKU'], ['size', 'Size'], ['qty', 'Quantity'], ['decision', 'Decision'], ['shelf', 'Shelf Price'],
];
// The approver's side: the buy call and its working. Never on a buyer's file.
const CALL_COLS = [['cost', 'Cost'], ['verdict', 'Call'], ['profit', 'Profit'], ['roi', 'ROI %']];

// One request's rows. A request with NO pairs still gets one row (its own facts, the pair
// cells empty): in a file of many requests, a ticked one that vanished would read as lost.
function rowsOf(cart) {
  const c = cart || {};
  const lines = (c.lines || []).length
    ? c.lines.map((l, i) => [l, i]).sort((x, y) => rank(x[0]) - rank(y[0]) || x[1] - y[1]).map(([l]) => l)
    : [{}];
  return lines.map((l) => ({
    request: c.cart_code,
    buyer: c.buyer_name,
    store: c.retailer,
    sku: l.sku, size: l.size,
    qty: num(l.qty),
    decision: LINE_STATUS[l.status] || l.status,
    shelf: money(l.shelf_price),
    cost: money(l.final_cost),
    verdict: CALL[String(l.verdict || '').toLowerCase()] || l.verdict,
    profit: money(l.profit),
    roi: num(l.roi) == null ? '' : num(l.roi).toFixed(1),
  }));
}

const colsFor = (buyer) => (buyer ? COLS : [...COLS, ...CALL_COLS]);

export function buyCartCsv(cart, { buyer = false } = {}) {
  return toCsv(colsFor(buyer), rowsOf(cart));
}

/** Several requests in ONE file, in the order given: the same columns, each request's rows together. */
export function buyCartsCsv(carts, { buyer = false } = {}) {
  return toCsv(colsFor(buyer), (carts || []).flatMap(rowsOf));
}

export const buyCartCsvName = (cart) => `${String(cart?.cart_code || 'buying-request').replace(/[^\w.-]+/g, '-')}.csv`;
// Named for the EST day it was taken on, and how many requests are in it.
export const buyCartsCsvName = (n, day = estToday()) => `buying-requests-${day}-${n}.csv`;

/**
 * Read every ticked request in full, a few at a time, in the order given. ALL or nothing:
 * one that can't be read throws, because a file short of a request reads as a complete one.
 * `get(id)` → the cart; `onProgress(done, total)` after each.
 */
export async function readCartsForCsv(ids, get, { onProgress = () => {}, concurrency = 4 } = {}) {
  const out = new Array(ids.length);
  let next = 0; let done = 0;
  async function worker() {
    while (next < ids.length) {
      const i = next++;
      out[i] = await get(ids[i]);
      onProgress(++done, ids.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
  return out;
}
