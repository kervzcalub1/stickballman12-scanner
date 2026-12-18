// GET /api/locations/items?id=123 -> { ok, items }
// Everything currently stored on a shelf (excl. sold/shipped) — the shelf-contents
// drawer on the Locations page. Warehouse + admin.
// GET /api/locations/items?site=<key>&limit=&offset= -> { ok, items, total }
// The "Not on a shelf" list of a saved location: live pairs whose location is that place and
// that are not on one of its shelves. `site=__none` = pairs under a location key nobody saved.
// Paged (100 a page, 500 at most).
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { listItemsAtLocation, listItemsAtSite, dbConfigured } from '../_lib/db.js';
import { findInboundSite, inboundSiteKeys } from '../_lib/inbound-sites.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireRole(req, res, ['warehouse'])) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const sp = new URL(req.url, 'http://x').searchParams;
  if (sp.has('site')) {
    try {
      const raw = sp.get('site');
      const none = raw === '__none';
      const unknown = raw === '__unknown';
      if (!none && !unknown && !(await findInboundSite(raw))) return send(res, 400, { ok: false, error: 'That location is not in the saved list.' });
      const r = await listItemsAtSite({
        siteKey: none ? null : raw, savedKeys: await inboundSiteKeys(), q: sp.get('q') || null,
        limit: Number(sp.get('limit')) || 100, offset: Number(sp.get('offset')) || 0,
      });
      return send(res, 200, { ok: true, items: r.items, total: r.total });
    } catch (e) {
      console.error('[locations/items site]', e.message);
      return send(res, 500, { ok: false, error: 'Could not load the pairs at this location.' });
    }
  }
  const id = Number(sp.get('id'));
  if (!sp.get('id') || !Number.isInteger(id)) return send(res, 400, { ok: false, error: 'A valid location id is required.' });
  try {
    const items = await listItemsAtLocation(id);
    return send(res, 200, { ok: true, items });
  } catch (e) {
    console.error('[locations/items]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the shelf contents.' });
  }
}
