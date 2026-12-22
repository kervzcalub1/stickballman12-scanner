// GET /api/presell-listings/list?tab=stock|listings|sales|history|pos|boxgrid&view=&platform=&q=&stock=&from=&to=&sku=
//   tab=boxgrid&po=&sku=  → the 📦 Box contents grid for one SKU on one PO
//   (docs/presell-box-tracking-plan.md)
// from / to = YYYY-MM-DD (EST): Stock by the day first listed, Listings by the day created,
// Sales by the day sold.
// Pre-sell Listings (docs/context/presell-listings.md) — the three read views.
import { send, applySecurity, rateLimit } from '../_lib/util.js';
import { requirePresellAccess } from '../_lib/presell-access.js';
import { dbConfigured, supplierOwnPoIds, listPresellStock, listPresellListings, listPresellSales, presellPoOptions, presellPoStatus, presellStockLinks,
  presellBoxesFor, presellPoBoxGrid, withPresellCost, listPresellHistory, presellListingsOfStocks } from '../_lib/db.js';
import { presellHistory, pairTable } from '../../src/lib/presellHistory.js';
import { presellShortNow } from '../_lib/presell-create.js';

// What a supplier's copy of a row never carries: the marketplace's raw answer, the buyer's
// label and shipping papers (ours to print), and the engine's pricing state.
const HIDE = ['raw', 'label_url', 'ship_docs', 'comp_state', 'comp_override', 'comp_base_alias_cents', 'comp_base_stockx_cents',
  'lock_alias_cents', 'lock_stockx_cents', 'at_risk_alerted', 'label_printed_by', 'packed_by', 'label_printed_at', 'packed_at',
  'notified_at', 'notify_error', 'created_by', 'updated_by', 'arrived_batch', 'po_supplier',
  // What the warehouse has COUNTED IN is not a supplier's to read before the order is settled
  // (the same rule as hideReceivedUnits on the PO pages).
  'ph_alias_n', 'ph_stockx_n', 'deleted_n'];
function forSupplier(r) {
  const o = { ...r };
  for (const k of HIDE) delete o[k];
  return o;
}

const VIEWS = new Set(['all', 'live', 'off', 'pending', 'sold', 'deleted', 'failed']);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  // A supplier holding "Pre-sell Listings" reads ONLY their own rows (ownerId), and never the
  // box grid; staff read everything (ownerId null). presell-access.js.
  const access = await requirePresellAccess(req, res);
  if (!access) return;
  const { ownerId } = access;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const p = new URL(req.url, 'http://x').searchParams;
  const q = String(p.get('q') || '').trim().slice(0, 80) || null;
  const day = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(String(p.get(k) || '')) ? p.get(k) : null);
  const from = day('from'); const to = day('to');
  try {
    const tab = p.get('tab');
    if (tab === 'stock') {
      // Each row against its order (store-orders-plan §4.9): listed vs what it lists, at risk.
      // Cost resolved the same way as the Sales report (withPresellCost: shelf through the
      // supplier's preset when none was picked by hand).
      const rows = await withPresellCost(await listPresellStock({ q, from, to, ownerId }));
      // A size can be on SEVERAL orders (owner, 2026-12-12): po_links = each one, oldest first.
      const links = await presellStockLinks(rows.map((r) => r.id));
      const all = await presellPoStatus([...rows.map((r) => r.po_id).filter(Boolean), ...links.map((l) => l.po_id)]);
      const st = new Map(all.filter((x) => x.current).map((x) => [x.stock_id, x]));
      const linksOf = new Map();
      for (const x of [...all].sort((a, b) => a.po_id - b.po_id)) {
        if (!linksOf.has(x.stock_id)) linksOf.set(x.stock_id, []);
        linksOf.get(x.stock_id).push({ po_id: x.po_id, po_code: x.po_code, qty: x.listed, listed_all: x.listed_all, expected: x.expected,
          over_cap: x.over_cap, sold: x.sold, received: x.received, landed: x.landed, at_risk: x.at_risk, current: x.current, batches: x.batches });
      }
      // What's in each box (one of our labels), from the PO — docs/presell-box-tracking-plan.md.
      const boxes = await presellBoxesFor(rows);
      // A supplier's row can sit on an order that isn't theirs (the team re-pointed it): they
      // get the order, its boxes and its counts only for their OWN orders.
      const mine = ownerId ? await supplierOwnPoIds(ownerId, [...rows.map((r) => r.po_id), ...all.map((x) => x.po_id)]) : null;
      const own = (poId) => !mine || mine.has(Number(poId));
      return send(res, 200, { ok: true, rows: rows.map((r0) => {
        const r = ownerId ? forSupplier(r0) : r0;
        if (r.po_id && !own(r.po_id)) { r.po_id = null; r.po_code = null; }
        const bx = boxes.get(Number(r.id));
        if (ownerId) {
          // Their orders and their boxes — without the warehouse's received / at-risk counts.
          r.arrived_qty = 0; r.released_qty = 0;
          return { ...r,
            boxes: (bx?.boxes || []).filter((y) => own(y.po_id)).map(({ received, ...y }) => y), box_pos: [],
            po_links: (linksOf.get(Number(r.id)) || []).filter((y) => own(y.po_id))
              .map((y) => ({ po_id: y.po_id, po_code: y.po_code, qty: y.qty, expected: y.expected, listed_all: y.listed_all, over_cap: y.over_cap, sold: y.sold, current: y.current })) };
        }
        const x = st.get(Number(r.id));
        const b = { boxes: bx?.boxes || [], box_pos: bx?.pos || [], po_links: linksOf.get(Number(r.id)) || [] };
        return x ? { ...r, ...b, po_listed: x.listed_all, po_expected: x.expected, over_cap: x.over_cap,
          po_sold: x.sold, po_received: x.received, po_landed: x.landed, at_risk: x.at_risk, arrived_any: x.arrived_any, po_batches: x.batches } : { ...r, ...b };
      }) });
    }
    if (tab === 'boxgrid') {
      if (ownerId) return send(res, 403, { ok: false, error: 'Box contents are filled in by our team.' });
      const poId = Number(p.get('po'));
      const sku = String(p.get('sku') || '').trim().slice(0, 80);
      if (!(poId > 0) || !sku) return send(res, 400, { ok: false, error: 'Which order and shoe?' });
      const grid = await presellPoBoxGrid(poId, sku);
      if (!grid) return send(res, 404, { ok: false, error: 'That purchase order no longer exists.' });
      return send(res, 200, { ok: true, ...grid });
    }
    // A date range is a report: every sale in it, not just the latest 300.
    if (tab === 'sales') {
      // sku = part of a SKU, any case (owner, 2026-10-25) — the totals, list, PDF and CSV all follow it.
      const sku = String(p.get('sku') || '').trim().slice(0, 60) || null;
      const rows = await withPresellCost(await listPresellSales({ from, to, sku, ownerId, limit: from || to || sku ? 5000 : 300 }));
      return send(res, 200, { ok: true, rows: ownerId ? rows.map(forSupplier) : rows });
    }
    // History (owner, 2026-11-13): every time pairs were entered — when, who, shoes, sizes.
    if (tab === 'history') {
      const sku = String(p.get('sku') || '').trim().slice(0, 60) || null;
      const h = await listPresellHistory({ from, to, sku, ownerId, limit: from || to || sku ? 5000 : 500 });
      const runs = presellHistory(h.entries, h.listings);
      // What failed THEN may be listed by NOW (retried from Stock, or here): say which
      // (owner, 2026-12-13). Only sizes that had a failure are read — newest 150 at most.
      const failed = [];
      for (const r of runs) for (const s of r.shoes) for (const z of s.sizes) {
        if (r.source === 'entry' && z.stock_id && (z.alias?.failed > 0 || z.stockx?.failed > 0)) failed.push(z);
      }
      const now = await presellShortNow(failed.map((z) => z.stock_id).slice(0, 150));
      // …and pair by pair (owner, 2026-12-13): "pair #4 listed on Alias, failed on StockX, but
      // it already SOLD on Alias — no need to retry it".
      const ofStock = new Map();
      for (const l of await presellListingsOfStocks([...now.keys()])) {
        const k = Number(l.stock_id);
        if (!ofStock.has(k)) ofStock.set(k, []);
        ofStock.get(k).push(l);
      }
      for (const z of failed) {
        const n = now.get(z.stock_id);
        if (!n) continue;
        if (!n.gone) z.pairs = pairTable(ofStock.get(z.stock_id) || []);
        for (const pl of ['alias', 'stockx']) if (z[pl]?.failed > 0) z[pl].now = n.gone ? { gone: true } : n[pl];
      }
      return send(res, 200, { ok: true, rows: runs });
    }
    if (tab === 'pos') return send(res, 200, { ok: true, pos: await presellPoOptions(ownerId) });
    const platform = ['alias', 'stockx'].includes(p.get('platform')) ? p.get('platform') : null;
    const stockId = Number(p.get('stock')) > 0 ? Number(p.get('stock')) : null;
    const out = await listPresellListings({ view: VIEWS.has(p.get('view')) ? p.get('view') : 'all', platform, q, stockId, from, to, ownerId, limit: from || to || q ? 5000 : 1000 });
    return send(res, 200, { ok: true, ...out, rows: ownerId ? out.rows.map(forSupplier) : out.rows });
  } catch (e) {
    console.error('[presell-listings/list]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the pre-sell listings.' });
  }
}
