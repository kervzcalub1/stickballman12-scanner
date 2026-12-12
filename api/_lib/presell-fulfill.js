// Pre-sell fulfilment — the status sync (docs/context/presell-fulfillment.md).
//
// Every pre-sell sale is read back from its platform until it leaves "to ship": status,
// the UPS label the platform made at the sale, tracking, and the ship-by deadline. READ-ONLY
// on both marketplaces (GETs only), so it's safe on any environment; the worker runs it where
// PRESELL_WATCH=on, and the 📦 Fulfill tab's "↻ Check now" runs it anywhere.
//   · Alias:  GET /api/v1/orders/{id}                       → { order }
//   · StockX: GET /selling/orders/{orderNumber}             → shipment (label, tracking, ship by)
//             GET /selling/orders/{orderNumber}/shipping-document (once) → instruction PDFs
// StockX calls go through the shared rate-limited queue (sxFetch); a 429 ends the pass.
import { presellSalesToTrack, updatePresellSaleShip, settlePresellSaleUnreadable, setPresellSaleDocs } from './db.js';
import { aliasGetOrder } from './alias.js';
import { stockxGetOrder, stockxShippingDocument, stockxConfigured } from './stockx.js';
import { orderShipInfo, stockxDocs, unreadable } from '../../src/lib/presellFulfill.js';

// Each order at most once per this, unless never read (a fresh sale is read on the next pass).
const RECHECK_MS = 10 * 60_000;
const lastRead = new Map();   // sale id → ms
let lastPass = null;          // what the tab shows: { at, read, changed, errors, stoppedBy }
let running = null;

export const fulfillLastPass = () => lastPass;

const live = {
  alias: async (sale) => {
    const r = await aliasGetOrder(sale.order_id);
    if (!r.ok) return { ok: false, status: r.status, error: `Alias answered HTTP ${r.status}` };
    return { ok: true, info: orderShipInfo('alias', r.data?.order || r.data) };
  },
  stockx: (sale) => readStockxOrder(sale),
};

// One StockX order → what we keep. Reads the order DETAIL and nothing else (see inside).
export async function readStockxOrder(sale, { getOrder = stockxGetOrder, configured = stockxConfigured } = {}) {
  if (!configured()) return { ok: false, error: 'StockX is not configured.' };
  const r = await getOrder(sale.order_id);
  if (!r.ok) return { ok: false, status: r.status, error: `StockX answered HTTP ${r.status}` };
  // The order DETAIL only. StockX's shipping DOCUMENT is no longer read here: asking for it
  // counts as "Print & Pack" on StockX — the order moves from Pending to Packed in StockX Pro
  // (2026-12-13: of 285 active orders, the 215 Packed ones were the ones this sync had read
  // the document for, none printed by anyone; the three whose detail alone was read stayed
  // Pending). The detail already carries the label (PNG), tracking and ship-by. The document
  // is read when someone actually downloads the labels — stockxDocsOnDemand below.
  return { ok: true, info: orderShipInfo('stockx', r.data) };
}

// StockX's shipping document (label-only PDF + the instruction sheets) for orders that have
// none yet — read only when someone DOWNLOADS labels, which is the moment StockX should show
// them as Packed. One order at a time (StockX rate limit), inside a time budget so the
// download never hangs: an order left without its document still prints from the label
// picture the order detail gave us. Fills `ship_docs` on the rows passed in.
// → { fetched, left, stoppedBy }
export async function stockxDocsOnDemand(sales, { fetchDoc = stockxShippingDocument, save = setPresellSaleDocs, budgetMs = 45_000, now = Date.now } = {}) {
  const todo = (sales || []).filter((s) => s.platform === 'stockx' && !s.ship_docs && s.order_id);
  const out = { fetched: 0, left: 0, stoppedBy: null };
  const start = now();
  for (const [i, s] of todo.entries()) {
    if (now() - start > budgetMs) { out.stoppedBy = 'time'; out.left = todo.length - i; break; }
    let d;
    try { d = await fetchDoc(s.order_id); } catch (e) { d = { ok: false, error: e.message }; }
    if (d?.status === 429) { out.stoppedBy = 'rate limit'; out.left = todo.length - i; break; }
    const docs = d?.ok ? stockxDocs(d.data) : null;
    if (!docs) continue;
    s.ship_docs = docs;
    out.fetched++;
    try { await save(s.id, docs); } catch (e) { console.error('[presell-fulfill] saving the StockX document:', e.message); }
  }
  return out;
}

// One pass. force = re-read everything open now (the button). fetchers = test fakes.
export async function syncFulfillment({ force = false, fetchers = live, now = Date.now } = {}) {
  if (running) return running;   // the button and the worker never overlap
  running = (async () => {
    const out = { at: new Date(now()).toISOString(), read: 0, changed: 0, settled: 0, errors: [], stoppedBy: null };
    const sales = await presellSalesToTrack(400);
    for (const s of sales) {
      if (!force && s.ship_state && now() - (lastRead.get(Number(s.id)) || 0) < RECHECK_MS) continue;
      const f = fetchers[s.platform];
      if (!f) continue;
      let r;
      try { r = await f(s); } catch (e) { r = { ok: false, error: e.message }; }
      lastRead.set(Number(s.id), now());
      if (!r.ok) {
        if (r.status === 429 || /too many|429/i.test(String(r.error || ''))) { out.stoppedBy = `${s.platform} rate limit`; break; }
        // Never read, a week old and the platform says "no such order": it will not come back.
        if (unreadable(s, r.status, now())) { if (await settlePresellSaleUnreadable(s.id)) out.settled++; continue; }
        out.errors.push({ id: Number(s.id), platform: s.platform, order: s.order_id, error: r.error || 'read failed' });
        continue;
      }
      out.read++;
      if (r.info && (await updatePresellSaleShip(s.id, r.info))) out.changed++;
    }
    out.open = sales.length;
    lastPass = out;
    if (out.errors.length) console.error('[presell-fulfill]', out.errors.length, 'orders could not be read; first:', out.errors[0]);
    return out;
  })();
  try { return await running; } finally { running = null; }
}
