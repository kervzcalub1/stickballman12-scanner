// One buying request as a CSV — the "Download CSV" button on the request page — and
// several ticked on the list as ONE file (`buyCartsCsv`), same columns.
//
// One row = one pair line (a shoe + size), with the request's own facts repeated on every
// row rather than written once as a heading: a sheet with heading rows can't be sorted or
// filtered (the same rule as `manifestCsv.js`).
//
// Built from the cart the page already holds, so it carries exactly what that viewer may
// see. A BUYER's copy arrives from the server with the buy call stripped (`redactCartForViewer`),
// and `buyer: true` leaves those columns out altogether instead of printing them empty.
//
// BLANK IS NOT ZERO: a quantity nobody set, a price nobody read and a line nobody priced
// are empty cells, never 0.
import { toCsv } from './manifestCsv.js';
import { estDate, estToday } from './format.js';
import { PLATFORMS } from './payout.js';

const REQUEST_STATUS = {
  draft: 'Being written', submitted: 'Waiting on approval', approved: 'Approved, needs gift cards',
  denied: 'Denied', funded: 'Cards released, waiting on the receipt', receipted: 'Receipt in, needs auditing',
  audited: 'Audited, waiting on the shipment', closed: 'Closed / reconciled', cancelled: 'Cancelled',
  written_off: 'Written off',
};
const LINE_STATUS = { pending: 'Pending', approved: 'Approved', rejected: 'Declined', skipped: 'Not buying' };

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const money = (v) => (num(v) == null ? '' : num(v).toFixed(2));
const day = (v) => (v ? estDate(v) : '');
const platform = (key) => PLATFORMS.find((p) => p.key === key)?.label || key || '';

const COLS = [
  ['request', 'Request'], ['request_status', 'Request status'], ['buyer', 'Buyer'], ['store', 'Store'],
  ['opened', 'Opened (EST)'], ['po', 'Purchase order'],
  ['sku', 'SKU'], ['name', 'Shoe'], ['size', 'Size'], ['in_store', 'In store'], ['qty', 'Qty'],
  ['shelf', 'Shelf price'], ['line_total', 'Shelf total'],
  ['decision', 'Decision'], ['decided_by', 'Decided by'], ['reason', 'Reason'],
  ['premium', 'Premium'], ['full_box', 'Full box'], ['tip_proposed', 'Tip proposed'], ['tip_approved', 'Tip approved'],
];
// The approver's side: the buy call and its working. Never on a buyer's file.
const CALL_COLS = [
  ['cost', 'Cost'], ['verdict', 'Call'], ['profit', 'Profit'], ['roi', 'ROI %'],
  ['best_platform', 'Best platform'], ['best_payout', 'Best payout'], ['alias', 'Alias price'], ['stockx', 'StockX price'],
];

// One request's rows. A request with NO pairs still gets one row (its own facts, the pair
// cells empty): in a file of many requests, a ticked one that vanished would read as lost.
function rowsOf(cart) {
  const c = cart || {};
  const lines = (c.lines || []).length ? c.lines : [{}];
  return lines.map((l) => {
    const qty = num(l.qty); const shelf = num(l.shelf_price);
    return {
      request: c.cart_code,
      request_status: REQUEST_STATUS[c.status] || c.status,
      buyer: c.buyer_name,
      store: c.retailer,
      opened: day(c.created_at),
      po: c.po?.po_code,
      sku: l.sku, name: l.name, size: l.size,
      in_store: num(l.available_qty),
      qty,
      shelf: money(shelf),
      line_total: qty == null || shelf == null ? '' : (qty * shelf).toFixed(2),
      decision: LINE_STATUS[l.status] || l.status,
      decided_by: l.status === 'skipped' ? (l.skipped_by || l.decided_by) : l.decided_by,
      reason: l.decided_reason,
      premium: l.premium ? 'Yes' : '',
      full_box: l.full_box ? 'Yes' : '',
      tip_proposed: money(l.tip_proposed),
      tip_approved: money(l.tip_approved),
      cost: money(l.final_cost),
      verdict: l.verdict,
      profit: money(l.profit),
      roi: num(l.roi) == null ? '' : num(l.roi).toFixed(1),
      best_platform: platform(l.best_platform),
      best_payout: money(l.best_payout),
      alias: money(l.alias_price),
      stockx: money(l.stockx_price),
    };
  });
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
