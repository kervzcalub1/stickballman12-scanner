// POST /api/items/rescale  { vin, status, note, reason }  ->  { ok, item, events }
// Re-scans an EXISTING in-hand unit by its VIN: appends a 'rescaled' event and a
// 'status_change' to the item's OWN history (no new VIN), keeping one continuous
// timeline per physical shoe. The Rescale wizard now sends its whole list through
// items/rescale-bulk.js; this is the one-pair form of the same rules
// (api/_lib/rescale.js). Genuinely new/unlabeled stock (scanned by UPC/SKU) still
// goes through batch commit. Warehouse/admin only.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { getItemByVin, dbConfigured } from '../_lib/db.js';
import { rescaleOne } from '../_lib/rescale.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  try {
    const r = await rescaleOne({
      vin: body.vin, status: body.status,
      note: body.note ? String(body.note).slice(0, 1000) : null,
      reason: body.reason ? String(body.reason).slice(0, 80) : null,
      createdBy: user.name || user.username || '',
    });
    if (!r.ok) return send(res, r.code, { ok: false, error: r.error });
    const updated = await getItemByVin(r.vin);
    return send(res, 200, { ok: true, ...updated });
  } catch (e) {
    console.error('[items/rescale]', e.message);
    return send(res, 500, { ok: false, error: 'Could not rescale the item.' });
  }
}
