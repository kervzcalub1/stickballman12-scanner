// GET /api/locations?warehouse=&area=&active=&q=&counts=1 -> { ok, locations, sites?, unmatched? }
// Browse/search shelf locations for the Locations page. Warehouse + admin.
// Each row carries `site_key` (the saved location the shelf belongs to, `inbound_sites.key`).
// `counts=1` (the Locate Shoe page) adds the saved list with its pairs:
//   sites: [{ key, label, total, loose }]   total = live pairs whose location is that place
//                                            loose = of those, not on one of its own shelves
//   unmatched: { total, loose }              pairs under a location key nobody saved / on a
//                                            shelf that is not matched to a location
import { send, applySecurity, rateLimit, requireRole } from './_lib/util.js';
import { listLocations, locationSiteCounts, dbConfigured } from './_lib/db.js';
import { inboundSites } from './_lib/inbound-sites.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireRole(req, res, ['warehouse'])) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const u = new URL(req.url, 'http://x');
  const activeParam = u.searchParams.get('active');
  try {
    const locations = await listLocations({
      warehouse: u.searchParams.get('warehouse') || null,
      area: u.searchParams.get('area') || null,
      active: activeParam == null || activeParam === '' ? null : activeParam === 'true',
      q: u.searchParams.get('q') || null,
    });
    if (u.searchParams.get('counts') !== '1') return send(res, 200, { ok: true, locations });
    const saved = await inboundSites({ fresh: true });
    const counts = await locationSiteCounts(saved.map((x) => x.key));
    return send(res, 200, {
      ok: true, locations,
      sites: saved.map((x) => ({ key: x.key, label: x.label, total: counts[x.key]?.total || 0, loose: counts[x.key]?.loose || 0 })),
      unmatched: { total: counts['']?.total || 0, loose: counts['']?.loose || 0 },
    });
  } catch (e) {
    console.error('[locations]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load locations.' });
  }
}
