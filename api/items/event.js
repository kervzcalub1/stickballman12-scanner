// POST /api/items/event  { vin, type, details, ifStatus? }  ->  { ok, item, events }
//   ifStatus (status_change only, optional): the status the screen showed. If the pair has
//   moved on since, 409 { code: 'status_changed' } and nothing is written.
// Adds a history event to an item (status change, note, or issue).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { getItemByVin, addItemEvent, dbConfigured, inboundHoldsByVin, inboundHoldMessage } from '../_lib/db.js';
import { isTerminalStatus, normalizeStatus } from '../_lib/statuses.js';
import { statusLabel } from '../../src/statuses.js';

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

  // Both held-stock keys read "In Stock", so they are one status here.
  const ifStatus = type === 'status_change' ? normalizeStatus(body.ifStatus) : null;
  const expected = !ifStatus ? null : ['needs_shelf', 'in_stock'].includes(ifStatus) ? ['needs_shelf', 'in_stock'] : [ifStatus];
  const changed = (now) => send(res, 409, { ok: false, code: 'status_changed',
    error: `This pair is ${statusLabel(now)} now, not ${statusLabel(ifStatus)}, so nothing was changed. Refresh the list.` });

  try {
    const found = await getItemByVin(vin);
    if (!found) return send(res, 404, { ok: false, error: `No item found for ${vin}.` });
    // Said before the other refusals: they are about a pair the screen is not looking at.
    // (A held pair still gets the message that names its case.)
    if (expected && !expected.includes(found.item.status)) {
      const holds = await inboundHoldsByVin([found.item.vin]);
      if (Object.keys(holds).length) return send(res, 409, { ok: false, error: inboundHoldMessage(holds) });
      return changed(found.item.status);
    }
    // An empty shoe box that went onto a pair is spent: it never comes back as stock (it would
    // hand one carton to two pairs). The shelf rule used to stop this by accident; it is said
    // outright now that In Stock needs no shelf.
    if (type === 'status_change' && found.item.status === 'used' && details.status !== 'used')
      return send(res, 409, { ok: false, error: 'This empty shoe box was already used on a pair. It cannot go back into stock.' });
    // A Sold or Shipped pair coming BACK into stock (a return, or a wrong mark): this page is
    // the one way to do it by hand, so it must be deliberate and on the record - a reason is
    // required and lands in the pair's history. (Bulk status refuses it outright.) Until
    // 2026-12-18 "In Stock" also needed a shelf, which hid how open this was.
    if (type === 'status_change' && isTerminalStatus(found.item.status) && found.item.status !== 'used'
        && !isTerminalStatus(details.status) && !String(details.note || '').trim())
      return send(res, 409, { ok: false, needReason: true,
        error: `This pair is marked ${found.item.status === 'sold' ? 'Sold' : 'Shipped'}. To bring it back into stock, write why in the reason box (for example “customer return”), then save.` });
    // Held by an open inbound issue: only its case moves it (a note is still fine).
    if (type === 'status_change') {
      const holds = await inboundHoldsByVin([found.item.vin]);
      if (Object.keys(holds).length) return send(res, 409, { ok: false, error: inboundHoldMessage(holds) });
    }
    const r = await addItemEvent({ itemId: found.item.id, type, details, createdBy: user.name || user.username || '', ifStatus: expected });
    if (r.stale) return changed(r.stale);

    const updated = await getItemByVin(vin);
    return send(res, 200, { ok: true, ...updated });
  } catch (e) {
    console.error('[items/event]', e.message);
    return send(res, 500, { ok: false, error: 'Could not record the event.' });
  }
}
