// GET /api/presell-listings/list?tab=stock|listings|sales|history|pos|boxgrid&view=&platform=&q=&stock=&from=&to=&sku=
//   tab=boxgrid&po=&sku=  → the 📦 Box contents grid for one SKU on one PO
//   (docs/presell-box-tracking-plan.md)
// from / to = YYYY-MM-DD (EST): Stock by the day first listed, Listings by the day created,
// Sales by the day sold.
// Pre-sell Listings (docs/context/presell-listings.md) — the three read views.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, listPresellStock, listPresellListings, listPresellSales, presellPoOptions, presellPoStatus, presellStockLinks,
  presellBoxesFor, presellPoBoxGrid, withPresellCost, listPresellHistory, presellListingsOfStocks } from '../_lib/db.js';
import { presellHistory, pairTable } from '../../src/lib/presellHistory.js';
import { presellShortNow } from '../_lib/presell-create.js';

const VIEWS = new Set(['all', 'live', 'off', 'pending', 'sold', 'deleted', 'failed']);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireRole(req, res, ['warehouse', 'ph_team'])) return;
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
      const rows = await withPresellCost(await listPresellStock({ q, from, to }));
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
      return send(res, 200, { ok: true, rows: rows.map((r) => {
        const x = st.get(Number(r.id));
        const bx = boxes.get(Number(r.id));
        const b = { boxes: bx?.boxes || [], box_pos: bx?.pos || [], po_links: linksOf.get(Number(r.id)) || [] };
        return x ? { ...r, ...b, po_listed: x.listed_all, po_expected: x.expected, over_cap: x.over_cap,
          po_sold: x.sold, po_received: x.received, po_landed: x.landed, at_risk: x.at_risk, arrived_any: x.arrived_any, po_batches: x.batches } : { ...r, ...b };
      }) });
    }
    if (tab === 'boxgrid') {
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
      const rows = await listPresellSales({ from, to, sku, limit: from || to || sku ? 5000 : 300 });
      return send(res, 200, { ok: true, rows: await withPresellCost(rows) });
    }
    // History (owner, 2026-11-13): every time pairs were entered — when, who, shoes, sizes.
    if (tab === 'history') {
      const sku = String(p.get('sku') || '').trim().slice(0, 60) || null;
      const h = await listPresellHistory({ from, to, sku, limit: from || to || sku ? 5000 : 500 });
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
    if (tab === 'pos') return send(res, 200, { ok: true, pos: await presellPoOptions() });
    const platform = ['alias', 'stockx'].includes(p.get('platform')) ? p.get('platform') : null;
    const stockId = Number(p.get('stock')) > 0 ? Number(p.get('stock')) : null;
    const out = await listPresellListings({ view: VIEWS.has(p.get('view')) ? p.get('view') : 'all', platform, q, stockId, from, to, limit: from || to || q ? 5000 : 1000 });
    return send(res, 200, { ok: true, ...out });
  } catch (e) {
    console.error('[presell-listings/list]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the pre-sell listings.' });
  }
}
