// POST /api/items/set-upc { vin, upc, force? } -> { ok, item, events }
//   409 { code: 'upc_other_shoe', other: { sku, size, name } } when that UPC is on file for a
//   different shoe or size; send again with force: true to save it anyway.
// Save a found/entered UPC onto a unit (used by the No Box box-label flow so the
// pair's box label scans normally). Warehouse/admin only.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { getItemByVin, setItemUpc, findUpcOtherShoe, dbConfigured } from '../_lib/db.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const vin = String(body.vin || '').trim().toUpperCase();
  const upc = String(body.upc || '').replace(/\D/g, '');
  if (!vin) return send(res, 400, { ok: false, error: 'Missing VIN.' });
  if (![8, 12, 13].includes(upc.length))
    return send(res, 400, { ok: false, error: 'Enter a valid 8-, 12-, or 13-digit UPC/EAN.' });

  try {
    const found = await getItemByVin(vin);
    if (!found) return send(res, 404, { ok: false, error: `No item found for ${vin}.` });
    if (body.force !== true) {
      const other = await findUpcOtherShoe(found.item, upc);
      if (other) return send(res, 409, { ok: false, code: 'upc_other_shoe',
        other: { sku: other.sku, size: other.size, name: other.name },
        error: `That UPC is already on file for ${other.name || other.sku || 'another shoe'} size ${other.size || '(none)'}. Check the box. If the UPC is right, save it again to confirm.` });
    }
    await setItemUpc(found.item.id, upc);
    const updated = await getItemByVin(vin);
    return send(res, 200, { ok: true, ...updated });
  } catch (e) {
    console.error('[items/set-upc]', e.message);
    return send(res, 500, { ok: false, error: 'Could not save the UPC.' });
  }
}
