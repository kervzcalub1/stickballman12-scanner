// POST /api/items/stock { skus: [SKU, …] }  ->  { ok, on, shoes: { [SKU]: { sizes, on_hand, committed, available, oversold, holds, held } } }
//
// On hand / Committed / Available for every shoe on the Inventory list, in ONE read
// (docs/context/inventory.md, docs/context/order-ledger.md). The rules are the order ledger's own
// (orderLedgerStockMany + shoeNumbers): nothing is defined a second time here. A read sent as a
// POST only because a list can hold hundreds of SKUs. Nothing here calls Shopify.
// Where the ledger is off, or its start is not set: { on: false, shoes: {} }.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, orderLedgerStockMany } from '../_lib/db.js';
import { orderLedgerMatching, orderLedgerStart } from '../_lib/order-ledger.js';
import { shoeNumbers, styleKeyOf } from '../../src/lib/orderLedger.js';
import { skuCodes } from '../../src/lib/sku.js';

const MAX_SKUS = 2500;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  // Whoever reads Inventory reads its numbers (the PH team's page is the same component).
  if (!requireRole(req, res, ['warehouse', 'ph_team'])) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 }))
    return send(res, 429, { ok: false, error: 'Too many requests in a minute. Wait a moment and try again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    const body = await getJsonBody(req);
    if (!(orderLedgerMatching() && (await orderLedgerStart()))) return send(res, 200, { ok: true, on: false, shoes: {} });
    const skus = [...new Set((Array.isArray(body.skus) ? body.skus : []).map((v) => String(v || '').trim().slice(0, 120)).filter(Boolean))].slice(0, MAX_SKUS);
    const groups = skus.map((sku) => ({ keys: skuCodes(sku).map(styleKeyOf).filter(Boolean) }));
    const stock = await orderLedgerStockMany(groups);
    const shoes = {};
    skus.forEach((sku, n) => {
      const s = stock[n];
      shoes[sku] = { ...shoeNumbers(s.onHand, s.committed), holds: s.holds, held: s.held };
    });
    return send(res, 200, { ok: true, on: true, shoes });
  } catch (e) {
    console.error('[items/stock]', e.message);
    return send(res, 500, { ok: false, error: 'The numbers on hand and on orders could not be read.' });
  }
}
