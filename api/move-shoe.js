// GET  /api/move-shoe                     -> { ok, mine, people, sites, movedToday, myToday, undoMinutes }
// POST /api/move-shoe { vin, site }       -> { ok, move, item, from, shelfCleared }   one pair moved (saved at once)
// POST /api/move-shoe { undo: id }        -> { ok, move, restored, shelf }            take a move back
//
// Move Shoe (docs/context/move-shoe.md): a pair is carried from one saved warehouse location to
// another (after the recount: Manheim → Up to Hill, and so on). Pick where the pairs are going,
// scan each sticker; every scan is saved the moment it is made. Warehouse + admin.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from './_lib/util.js';
import { dbConfigured, moveShoe, undoMoveShoe, moveShoeToday, recordScanFailure } from './_lib/db.js';
import { inboundSites, findInboundSite } from './_lib/inbound-sites.js';

const VIN = /^SBM-[A-Z0-9-]{3,40}$/;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Slow down a moment, then scan again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const who = { username: user.username || String(user.uid || ''), name: user.name || user.username || '' };
  const admin = isPrivileged(user.role);
  // A scan that is NOT saved leaves a row (scan_failures); never lets a refusal turn into a 500.
  const failed = (code, reason, detail) => recordScanFailure({ code: String(code).slice(0, 120), reason, detail: String(detail || '').slice(0, 300) || null, screen: 'move-shoe', userName: who.name || who.username })
    .catch((e) => console.error('[move-shoe] failure log', e.message));

  try {
    if (req.method === 'GET') {
      const all = admin && new URL(req.url, 'http://x').searchParams.get('all') === '1';
      return send(res, 200, { ok: true, ...(await moveShoeToday({ username: who.username, all })) });
    }
    const body = await getJsonBody(req);
    const labels = Object.fromEntries((await inboundSites()).map((s) => [s.key, s.label]));

    if (body.undo != null) {
      const id = Number(body.undo);
      if (!Number.isInteger(id) || id <= 0) return send(res, 400, { ok: false, error: 'Which move?' });
      const r = await undoMoveShoe({ id, labels, who, admin });
      if (r.missing) return send(res, 404, { ok: false, error: 'That move is not on record.' });
      if (r.denied) return send(res, 409, { ok: false, error: r.denied });
      return send(res, 200, { ok: true, move: { ...r.move, id: Number(r.move.id) }, restored: r.restored, shelf: r.shelf });
    }

    const site = await findInboundSite(String(body.site || ''));
    if (!site) {
      await failed(body.vin || '(empty)', 'refused', `no saved location picked (${String(body.site || '').slice(0, 40) || 'none'})`);
      return send(res, 400, { ok: false, needSite: true, error: 'Pick where the pairs are going first.' });
    }
    const vin = String(body.vin || '').trim().toUpperCase();
    if (!VIN.test(vin)) {
      await failed(body.vin || '(empty)', 'not_a_vin', 'scanned something that is not a 1ID');
      return send(res, 400, { ok: false, notVin: true, error: 'Not a sticker. Scan the SBM-… label on the pair.' });
    }
    const r = await moveShoe({ vin, toSite: site.key, labels: { ...labels, [site.key]: site.label }, who });
    if (r.notFound) { await failed(vin, 'not_found', 'no pair wears this sticker'); return send(res, 404, { ok: false, notFound: true, error: `Sticker ${vin} is not in the system. Not moved: set the pair aside and tell a lead.` }); }
    if (r.refused) {
      await failed(vin, 'refused', r.refused);
      const x = r.item;
      return send(res, 409, { ok: false, refused: true, error: r.refused, ...(x ? { item: { vin: x.vin, name: x.name, sku: x.sku, size: x.size } } : {}) });
    }
    const it = r.item;
    const item = { vin: it.vin, name: it.name, sku: it.sku, size: it.size, image: it.image_url || null, status: it.status };
    if (r.already) {
      await failed(vin, 'already_done', `already at ${site.label}`);
      return send(res, 409, { ok: false, already: true, item, error: `Already at ${site.label}. Nothing to move.` });
    }
    return send(res, 200, { ok: true, move: { ...r.move, id: Number(r.move.id) }, item, from: r.from, shelfCleared: r.shelfCleared });
  } catch (e) {
    console.error('[move-shoe]', e.message);
    return send(res, 500, { ok: false, error: 'The move could not be saved. Scan the pair once more; if it fails again, set the pair aside and tell a lead.' });
  }
}
