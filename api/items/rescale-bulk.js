// POST /api/items/rescale-bulk  { units: [{ vin, status, fix?, upc? }], reason }
//   fix = { sku, size, upc, product } — "Box is right, fix the record" (api/_lib/rescale.js)
//   upc = the barcode read off a box that MATCHED: fills a blank UPC, never replaces one
//   ->  { ok, done: [vin], failed: [{ vin, error }] }
// The Rescale wizard's Finish: every 1ID scanned in the session, in ONE request.
// It used to be one items/rescale call per pair, one after another — a long list ran
// into the per-minute limit halfway, and the first pair that could not be rescaled
// stopped the rest with the earlier ones already saved. Here each pair is tried on its
// own: the ones that can be rescaled are saved, the ones that can't come back with the
// reason, and nothing stops the list. Same rules as the single endpoint
// (api/_lib/rescale.js). Warehouse/admin only.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { rescaleOne } from '../_lib/rescale.js';

export const RESCALE_BULK_MAX = 200;   // pairs per request; the screen sends its list in slices

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const units = Array.isArray(body.units) ? body.units : [];
  if (!units.length) return send(res, 400, { ok: false, error: 'No pairs to rescale.' });
  if (units.length > RESCALE_BULK_MAX)
    return send(res, 400, { ok: false, error: `Too many pairs in one request (max ${RESCALE_BULK_MAX}).` });
  const reason = body.reason ? String(body.reason).slice(0, 80) : null;
  const createdBy = user.name || user.username || '';

  const done = []; const failed = []; const seen = new Set();
  for (const u of units) {
    const vin = String(u?.vin || '').trim().toUpperCase();
    if (seen.has(vin)) continue;          // the same sticker twice in one list = one rescale
    seen.add(vin);
    try {
      const r = await rescaleOne({ vin, status: u?.status, reason, createdBy, fix: u?.fix || null, upc: u?.upc || null });
      if (r.ok) done.push(r.vin); else failed.push({ vin: r.vin, error: r.error });
    } catch (e) {
      console.error('[items/rescale-bulk]', vin, e.message);
      failed.push({ vin, error: 'Could not save this pair — try again.' });
    }
  }
  return send(res, 200, { ok: true, done, failed });
}
