// GET /api/existing-stock/list?q=&site=&verdict=&limit=&offset=
//   -> { ok, groups, total, totalPairs }
// Count Existing Stock → "Counted old stock": every old-stock pair we hold
// (batches.kind = 'existing'; not sold / shipped / missing / used / pre_sold), grouped by SKU,
// with each size's count, the location(s), who counted last and when, and the latest saved
// check against Shopify. Warehouse + admin. NOT the PH team: `existing` is PH-excluded.
// No cost fields.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { listExistingStock, dbConfigured } from '../_lib/db.js';
import { findInboundSite } from '../_lib/inbound-sites.js';

const VERDICTS = ['not_listed', 'mismatch', 'match', 'error', 'unchecked'];

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireRole(req, res, ['warehouse'])) return;   // admin auto-allowed; PH is refused
  if (!rateLimit(req, { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const sp = new URL(req.url, 'http://x').searchParams;
  try {
    const siteRaw = (sp.get('site') || '').trim();
    if (siteRaw && !(await findInboundSite(siteRaw))) return send(res, 400, { ok: false, error: 'That location is not in the saved list.' });
    const verdict = VERDICTS.includes(sp.get('verdict')) ? sp.get('verdict') : null;
    const r = await listExistingStock({
      q: (sp.get('q') || '').trim().slice(0, 80), site: siteRaw || null, verdict,
      limit: Math.min(200, Number(sp.get('limit')) || 50), offset: Number(sp.get('offset')) || 0,
    });
    return send(res, 200, { ok: true, ...r });
  } catch (e) {
    console.error('[existing-stock/list]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the counted old stock.' });
  }
}
