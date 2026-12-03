// GET /api/ii-export  ->  { ok, rows, capped, at }
//
// Every pair we hold that could go up for sale, for the bulk upload to Intelligent
// Inventory (docs/context/ii-export.md). Read-only: one query, nothing is marked,
// nothing is sent anywhere. Paging, selection and the CSV are client-side
// (src/lib/iiExport.js), so the file is built from exactly what the screen shows.
//
// ADMIN ONLY. The rows carry every pair's cost, and the file re-lists the whole
// warehouse — neither is a warehouse or PH job.
import { send, applySecurity, rateLimit, requireAdmin } from './_lib/util.js';
import { listIiExportItems, dbConfigured } from './_lib/db.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  // The whole inventory in one answer: not something to poll.
  if (!rateLimit(req, { windowMs: 60_000, max: 12 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    const { rows, capped } = await listIiExportItems();
    return send(res, 200, { ok: true, rows, capped, at: new Date().toISOString() });
  } catch (e) {
    console.error('[ii-export]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the inventory for the II export.' });
  }
}
