// GET  /api/inbound-sites          -> { ok, sites:[{ key, label }] }   (warehouse + PH team; admin auto-allowed)
// POST /api/inbound-sites { label } -> { ok, site:{ key, label }, existed, sites }   (warehouse; admin auto-allowed)
// POST /api/inbound-sites { key, label } -> { ok, site, renamed:true, was, sites }   rename (any warehouse account);
//      the key stays, so every batch and pair filed under it shows the new name. 409 = another place has that name.
//
// The places a shipment is received at ("Inbounding from", Receiving Step 1) and a pair is
// counted at (Recount). The warehouse adds one from Receiving, the way a supplier is added.
// The KEY is what is stored on batches / items; it never changes once made. A name that is
// already saved (any letter case) gives back the saved place instead of a second one.
import { send, applySecurity, rateLimit, requireRole, getJsonBody } from './_lib/util.js';
import { addInboundSite, renameInboundSite, dbConfigured } from './_lib/db.js';
import { inboundSites, forgetInboundSites } from './_lib/inbound-sites.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, req.method === 'POST' ? ['warehouse'] : ['warehouse', 'ph_team']);
  if (!user) return;
  if (!rateLimit(req, req.method === 'POST' ? { windowMs: 60_000, max: 20 } : { windowMs: 60_000, max: 120 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  try {
    if (req.method === 'GET') return send(res, 200, { ok: true, sites: await inboundSites() });

    const body = await getJsonBody(req);
    if (typeof body?.label !== 'string') return send(res, 400, { ok: false, error: 'Type the name of the location.' });
    const label = body.label.replace(/\s+/g, ' ').trim();
    if (label.length < 2) return send(res, 400, { ok: false, error: 'Type the name of the location (at least 2 letters).' });
    if (label.length > 60) return send(res, 400, { ok: false, error: 'That name is too long. Keep it to 60 letters.' });
    if (!/[a-z0-9]/i.test(label)) return send(res, 400, { ok: false, error: 'The name needs at least one letter or number.' });
    // A name ends up in CSV / Excel downloads, where a cell that starts with one of these is
    // run as a formula by the spreadsheet. A place name never needs to start with one.
    if (/^[=+\-@]/.test(label)) return send(res, 400, { ok: false, error: 'Start the name with a letter or a number.' });
    if (body.key != null) {
      if (typeof body.key !== 'string' || !body.key) return send(res, 400, { ok: false, error: 'Pick the location to rename.' });
      const r = await renameInboundSite(body.key, label, user.name || user.username || null);
      if (r.missing) return send(res, 404, { ok: false, error: 'That location is no longer in the list.' });
      if (r.taken) return send(res, 409, { ok: false, error: `There is already a location called "${r.taken.label}".` });
      forgetInboundSites();
      return send(res, 200, { ok: true, site: { key: r.key, label: r.label }, renamed: true, was: r.was, sites: await inboundSites({ fresh: true }) });
    }
    const site = await addInboundSite(label, user.name || user.username || null);
    forgetInboundSites();
    return send(res, 200, { ok: true, site: { key: site.key, label: site.label }, existed: site.existed, sites: await inboundSites({ fresh: true }) });
  } catch (e) {
    console.error('[inbound-sites]', e.message);
    return send(res, 500, { ok: false, error: req.method === 'POST' ? 'Could not save the location. Try again.' : 'Could not load the locations.' });
  }
}
