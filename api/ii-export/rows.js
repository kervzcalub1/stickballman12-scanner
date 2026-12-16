// POST /api/ii-export/rows { vins: [...] }  ->  { ok, rows, asked, leftOut }
//
// New Inventory -> "Export for II" (docs/context/ii-export.md): the pairs of the ticked rows,
// in the shape the II file is built from (src/lib/iiExport.js) - the same query and the same
// rules as the II Export page, narrowed to those stickers. Read-only: nothing is marked and
// nothing is sent to II; the file is made in the browser and uploaded to II by a person.
//
// PH team + admin. PH already sees these pairs and their cost on New Inventory; the query adds
// PH_EXCLUDED_KINDS, so a sticker from an in-store or old-stock batch answers nothing here.
// `leftOut` = stickers asked for that are not in the answer (no box, held for an issue,
// GOAT-only, pre-sold, on the waitlist, sold since the page was read).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { listIiExportItems, dbConfigured } from '../_lib/db.js';

const MAX_VINS = 3000;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireRole(req, res, ['ph_team'])) return;   // admin auto-allowed; warehouse and supplier are not
  if (!rateLimit(req, { windowMs: 60_000, max: 20 }))
    return send(res, 429, { ok: false, error: 'Please wait a moment before exporting again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    const body = await getJsonBody(req);
    const vins = [...new Set((Array.isArray(body.vins) ? body.vins : [])
      .filter((v) => typeof v === 'string').map((v) => v.trim().toUpperCase()).filter((v) => v && v.length <= 40))];
    if (!vins.length) return send(res, 400, { ok: false, error: 'Tick at least one row to export.' });
    if (vins.length > MAX_VINS) return send(res, 400, { ok: false, error: `That is ${vins.length} pairs. Export ${MAX_VINS} at a time.` });
    const { rows } = await listIiExportItems({ vins });
    return send(res, 200, { ok: true, rows, asked: vins.length, leftOut: vins.length - rows.length });
  } catch (e) {
    console.error('[ii-export/rows]', e.message);
    return send(res, 500, { ok: false, error: 'Could not read those pairs for the II file.' });
  }
}
