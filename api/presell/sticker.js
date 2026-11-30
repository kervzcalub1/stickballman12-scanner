// POST /api/presell/sticker  (warehouse / admin)
//   { batchId, sku, size, action: 'scan', vin }        put that pre-printed 1ID on ONE pair
//   { batchId, sku, size, action: 'labels' }           the bare pairs of the row (to print) — changes nothing
//   { batchId, sku, size, action: 'labelled', vins }   "the labels are on the pairs" — clears the flag
//
// Put a 1ID on a pre-sell pair that was received WITHOUT one (items.no_sticker).
//
// A pre-sell pair is somebody's order and leaves again, so at receiving nothing is stuck
// on it and no label is printed (pre-sell.md "No 1ID on a pre-sell pair"). That stops
// being fine the moment the pair is to be freed for listing: PH would list a pair the
// warehouse cannot scan. So release refuses bare pairs, and this is how they stop being
// bare — one (shipment, shoe, size) row at a time, because its pairs are interchangeable.
//
// Printing is two steps on purpose: asking for the labels changes nothing, because a
// print dialog that was cancelled (or a PDF that failed) leaves the pairs exactly as bare
// as before. Only "the labels are on" clears the flag.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { putPreSellSticker, listBarePreSell, confirmPreSellLabels, dbConfigured } from '../_lib/db.js';

const row = (i) => ({ vin: i.vin, name: i.name, sku: i.sku, size: i.size, upc: i.upc, colorway: i.colorway, gender: i.gender, withBox: i.with_box });

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const batchId = Number(body.batchId);
  if (!Number.isInteger(batchId)) return send(res, 400, { ok: false, error: 'A valid shipment is required.' });
  // The row is named EXACTLY as it is stored — never cut short: a truncated code could
  // match a different shoe. A pair received with no style code has a NULL one, and is a row too.
  const rawSku = body.sku == null ? '' : String(body.sku);
  const rawSize = body.size == null ? '' : String(body.size);
  if (rawSku.length > 80 || rawSize.length > 24) return send(res, 400, { ok: false, error: 'That shoe or size is not one of this shipment’s.' });
  const sku = rawSku || null;
  const size = rawSize || null;
  const action = ['scan', 'labels', 'labelled'].includes(body.action) ? body.action : 'scan';
  const by = user.name || user.username || '';
  try {
    if (action === 'labels') {
      const items = await listBarePreSell({ batchId, sku, size });
      if (!items.length) return send(res, 409, { ok: false, error: 'No pair of that size is waiting for a 1ID — it may already be done.' });
      return send(res, 200, { ok: true, items: items.map(row) });
    }
    if (action === 'labelled') {
      // A box holds up to 2,000 pairs, and one size of it can be all of them. Never a
      // silent cut: more than that is refused, so "confirmed" always means every one sent.
      const vins = Array.isArray(body.vins) ? body.vins : [];
      if (vins.length > 2000) return send(res, 400, { ok: false, error: 'Too many labels in one go — confirm them in two parts.' });
      const r = await confirmPreSellLabels({ batchId, sku, size, vins, by });
      if (!r.items.length) return send(res, 409, { ok: false, error: 'Nothing to confirm there — those pairs already have a 1ID, or were marked sold.' });
      return send(res, 200, { ok: true, confirmed: r.items.length, left: (await listBarePreSell({ batchId, sku, size })).length });
    }
    const vin = String(body.vin ?? '').trim().slice(0, 40);
    if (!vin) return send(res, 400, { ok: false, error: 'Scan the 1ID sticker.' });
    const r = await putPreSellSticker({ batchId, sku, size, vin, by });
    if (r.error) return send(res, r.code || 400, { ok: false, error: r.error });
    return send(res, 200, { ok: true, left: r.left ?? 0, from: r.from || null, items: r.items.map(row) });
  } catch (e) {
    console.error('[presell/sticker]', e.message);
    return send(res, 500, { ok: false, error: 'Could not put the 1ID on that pair.' });
  }
}
