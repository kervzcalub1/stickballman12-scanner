// POST /api/locations/create { siteKey, area?, bay, shelf? } -> { ok, location }
// Add one shelf (manual). The code is built server-side from the parts. Whole-bay
// spots pass no shelf. Warehouse + admin.
// `siteKey` is a SAVED location (`inbound_sites.key`, the list on Receiving): a shelf cannot
// be made under a site that is not in it (400). The row keeps the place's name as text too
// (`warehouse`), for the shelf label; the code prefix goes by the key, not the name.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { createLocation, locationSitePrefix, dbConfigured } from '../_lib/db.js';
import { buildLocationCode, areaPrefixFor, bayCodeFor, pad2 } from '../_lib/locations.js';
import { findInboundSite } from '../_lib/inbound-sites.js';

const clean = (s, n) => String(s ?? '').trim().slice(0, n);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const siteKey = typeof body.siteKey === 'string' ? body.siteKey.trim() : '';
  const area = clean(body.area, 80) || null;
  const bay = clean(body.bay, 40);
  const shelfRaw = body.shelf;
  const shelf = shelfRaw === '' || shelfRaw == null ? null : Math.max(1, Math.min(99, Number(shelfRaw) || 0));
  if (!siteKey) return send(res, 400, { ok: false, error: 'Pick the location from the list.' });
  if (!bay) return send(res, 400, { ok: false, error: 'Bay is required.' });
  if (shelfRaw !== '' && shelfRaw != null && !Number.isInteger(shelf)) return send(res, 400, { ok: false, error: 'Shelf must be a number.' });

  const label = clean(body.label, 40) || (shelf ? `${bay}-${pad2(shelf)}` : bay);

  let code = '';
  try {
    const site = await findInboundSite(siteKey);
    if (!site) return send(res, 400, { ok: false, error: 'That location is not in the saved list. Add it on Receiving first.' });
    code = buildLocationCode({ sitePrefix: await locationSitePrefix(site.key), areaPrefix: areaPrefixFor(area), bayCode: bayCodeFor(bay), shelf });
    const location = await createLocation({ code, site_key: site.key, warehouse: site.label, area, bay, shelf, label }, user.name || user.username || '');
    if (!location) return send(res, 409, { ok: false, error: `A shelf with code “${code}” already exists.` });
    return send(res, 200, { ok: true, location });
  } catch (e) {
    console.error('[locations/create]', e.message);
    return send(res, 500, { ok: false, error: 'Could not add the shelf.' });
  }
}
