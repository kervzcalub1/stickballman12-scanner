// /api/ph/pulled — pairs pulled AFTER they were listed (docs/context/ph-report.md)
//
//   GET                              -> { ok, rows }   removed / not-sellable pairs that were
//                                                      already ticked as listed, not yet delisted
//   POST { action:'delisted', vins } -> { ok, held, removed }
//
// A removed or not-sellable pair is gone from New Inventory, but a platform may still be
// offering it. This is the list of those, until PH says each one is off the platforms.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, listPulledPairs, markPulledDelisted } from '../_lib/db.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireRole(req, res, ['ph_team']); // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    if (req.method === 'GET') return send(res, 200, { ok: true, rows: await listPulledPairs() });
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
    const body = await getJsonBody(req);
    if (body.action !== 'delisted') return send(res, 400, { ok: false, error: 'Unknown action.' });
    const vins = (Array.isArray(body.vins) ? body.vins : []).map((x) => String(x || '').trim().toUpperCase()).filter(Boolean).slice(0, 500);
    if (!vins.length) return send(res, 400, { ok: false, error: 'No pairs specified.' });
    const out = await markPulledDelisted(vins, user.name || user.username || '');
    return send(res, 200, { ok: true, ...out });
  } catch (e) {
    console.error('[ph/pulled]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the pulled pairs.' });
  }
}
