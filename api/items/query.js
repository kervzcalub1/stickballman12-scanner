// GET /api/items/query?q=&from=&to=&supplier=&status=&ledger=  ->  { ok, rows, totals, capped, limit, ledger? }
// `ledger` = committed | oversold (only where the order ledger is on; ignored otherwise). The answer
// carries `ledger: { on: true, filter, notListed }` ONLY where the ledger is on: off = as it always was.
// No from/to = every date ("All time"). `capped` = more than `limit` pairs matched; only the first `limit` are here.
// Unified inventory list for the merged Inventory page (search + date/supplier/
// status filters + totals for the daily-report view).
import { send, applySecurity, requireRole } from '../_lib/util.js';
import { queryItems, ledgerFilterStyles, stylesOfOriginalSku, dbConfigured } from '../_lib/db.js';
import { orderLedgerMatching, orderLedgerStart } from '../_lib/order-ledger.js';
import { styleKeyOf } from '../../src/lib/orderLedger.js';
import { skuCodes } from '../../src/lib/sku.js';

const MAX_ROWS = 2000;
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  // PH team browses the same page (read-only — the write endpoints this page uses
  // stay warehouse-only; see docs/context/inventory.md).
  if (!requireRole(req, res, ['warehouse', 'ph_team'])) return;
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const p = new URL(req.url, 'http://x').searchParams;
  const q = (p.get('q') || '').trim() || null;
  const from = isDate(p.get('from')) ? p.get('from') : null;
  const to = isDate(p.get('to')) ? p.get('to') : null;
  const supplier = p.get('supplier') || null;
  const status = p.get('status') || null;
  // A saved location key, or '__unknown' (held, no location on record). Checked in the query by value.
  const site = (p.get('site') || '').slice(0, 60) || null;
  const kindParam = p.get('kind');
  const kind = ['receiving', 'rescale', 'instore', 'existing'].includes(kindParam) ? kindParam : null;

  try {
    // One more than we show, so "there is more" is known rather than guessed. With "All
    // time" on the page (2026-11-21) an unfiltered list really can be longer than this,
    // and a list that silently stops at 2,000 reads as the whole inventory.
    // The order ledger's numbers and filters (docs/context/inventory.md): only where Scan Out
    // matches pairs to orders AND the start is set. The filter becomes a list of style codes that
    // the list's own query takes, so it is applied BEFORE the list is cut at MAX_ROWS.
    const ledgerOn = orderLedgerMatching() && !!(await orderLedgerStart());
    const filter = ledgerOn && ['committed', 'oversold'].includes(p.get('ledger')) ? p.get('ledger') : null;
    const styles = filter ? await ledgerFilterStyles(filter) : null;
    const found = await queryItems({ q, from, to, supplier, status, kind, site, styles, limit: MAX_ROWS + 1 });
    const capped = found.length > MAX_ROWS;
    const rows = capped ? found.slice(0, MAX_ROWS) : found;
    const totals = { count: rows.length, totalCost: 0, byStatus: {} };
    for (const r of rows) {
      // Every held pair reads In Stock: the stored `needs_shelf` goes out as `in_stock`, so a
      // SKU's pairs are one group and one total (shelving retired 2026-12-18).
      if (r.status === 'needs_shelf') r.status = 'in_stock';
      totals.totalCost += Number(r.cost) || 0;
      totals.byStatus[r.status] = (totals.byStatus[r.status] || 0) + 1;
    }
    if (!ledgerOn) return send(res, 200, { ok: true, rows, totals, capped, limit: MAX_ROWS });
    // Shoes the filter means that have no pair in this list (never received, or outside the other
    // filters): named, so that an order for a shoe we do not hold at all is not invisible here.
    let notListed = [];
    if (styles && !capped) {
      const seen = new Set(rows.flatMap((r) => skuCodes(r.sku).map(styleKeyOf)));
      notListed = styles.filter((k) => !seen.has(k));
      // A pair received as men's answers to its original (GS) code too, which the list does not carry.
      if (notListed.length) { const gs = new Set(await stylesOfOriginalSku(notListed)); notListed = notListed.filter((k) => !gs.has(k)); }
    }
    return send(res, 200, { ok: true, rows, totals, capped, limit: MAX_ROWS, ledger: { on: true, filter, notListed: notListed.slice(0, 30), notListedCount: notListed.length } });
  } catch (e) {
    console.error('[items/query]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load inventory.' });
  }
}
