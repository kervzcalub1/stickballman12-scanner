// POST /api/items/event  { vin, type, details }  ->  { ok, item, events }
// Adds a history event to an item (status change, note, or issue).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { getItemByVin, addItemEvent, dbConfigured, inboundHoldsByVin, inboundHoldMessage } from '../_lib/db.js';
import { normalizeStatus } from '../_lib/statuses.js';

const TYPES = ['status_change', 'note', 'issue', 'moved'];

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const vin = String(body.vin || '').trim().toUpperCase();
  const type = String(body.type || '');
  const details = body.details && typeof body.details === 'object' ? body.details : {};

  if (!vin) return send(res, 400, { ok: false, error: 'Missing VIN.' });
  if (!TYPES.includes(type)) return send(res, 400, { ok: false, error: 'Invalid event type.' });
  if (type === 'status_change') {
    // Accept a preset key OR a sanitized custom tag (free text from the detail view).
    const norm = normalizeStatus(details.status);
    if (!norm) return send(res, 400, { ok: false, error: 'Invalid status.' });
    details.status = norm;
  }
  if (details.text) details.text = String(details.text).slice(0, 1000);
  if (details.note) details.note = String(details.note).slice(0, 1000);

  try {
    const found = await getItemByVin(vin);
    if (!found) return send(res, 404, { ok: false, error: `No item found for ${vin}.` });
    // An empty shoe box that went onto a pair is spent: it never comes back as stock (it would
    // hand one carton to two pairs). The shelf rule used to stop this by accident; it is said
    // outright now that In Stock needs no shelf.
    if (type === 'status_change' && found.item.status === 'used' && details.status !== 'used')
      return send(res, 409, { ok: false, error: 'This empty shoe box was already used on a pair. It cannot go back into stock.' });
    // Held by an open inbound issue: only its case moves it (a note is still fine).
    if (type === 'status_change') {
      const holds = await inboundHoldsByVin([found.item.vin]);
      if (Object.keys(holds).length) return send(res, 409, { ok: false, error: inboundHoldMessage(holds) });
    }
    await addItemEvent({ itemId: found.item.id, type, details, createdBy: user.name || user.username || '' });

    const updated = await getItemByVin(vin);
    return send(res, 200, { ok: true, ...updated });
  } catch (e) {
    console.error('[items/event]', e.message);
    return send(res, 500, { ok: false, error: 'Could not record the event.' });
  }
}
