// GET  /api/scan-out                 -> { ok, mine, people, outToday, myToday, shopify, undoMinutes }
// POST /api/scan-out { vin }         -> { ok, scan, item }            one pair out (saved at once)
// POST /api/scan-out { undo: id }    -> { ok, scan, restored }        take a scan back
//
// Scan Out (docs/context/scan-out.md): every pair that leaves the building is scanned, and the
// scan is saved the moment it is made - no list to submit. The pair goes to `shipped`. This is
// what keeps OUR count the master after the recount: receiving adds, this takes away.
// Warehouse + admin. Never the PH team, never a supplier.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from './_lib/util.js';
import { dbConfigured, scanOutPair, undoScanOut, scanOutToday, inboundHoldsByVin, inboundHoldMessage, recordScanFailure } from './_lib/db.js';

const VIN = /^SBM-[A-Z0-9-]{3,40}$/;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
  if (!user) return;
  // A fast scanner is one pair every second or two: generous, but not unlimited.
  if (!rateLimit(req, req.method === 'POST' ? { windowMs: 60_000, max: 240 } : { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Slow down a moment, then scan again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const who = { username: user.username || String(user.uid || ''), name: user.name || user.username || '' };
  const admin = isPrivileged(user.role);
  // Every scan that is NOT saved leaves a row (scan_failures), written here so it does not
  // depend on the phone getting a second request out. Never lets a refusal turn into a 500.
  const failed = (code, reason, detail) => recordScanFailure({ code: String(code).slice(0, 120), reason, detail: String(detail || '').slice(0, 300) || null, screen: 'scan-out', userName: who.name || who.username })
    .catch((e) => console.error('[scan-out] failure log', e.message));

  try {
    if (req.method === 'GET') {
      const all = admin && new URL(req.url, 'http://x').searchParams.get('all') === '1';
      return send(res, 200, { ok: true, ...(await scanOutToday({ username: who.username, all })) });
    }
    const body = await getJsonBody(req);

    if (body.undo != null) {
      const id = Number(body.undo);
      if (!Number.isInteger(id) || id <= 0) return send(res, 400, { ok: false, error: 'Which scan?' });
      const r = await undoScanOut({ id, who, admin });
      if (r.missing) return send(res, 404, { ok: false, error: 'That scan is not on record.' });
      if (r.denied) return send(res, 409, { ok: false, error: r.denied });
      return send(res, 200, { ok: true, scan: r.scan, restored: r.restored, flagsRestored: r.flagsRestored });
    }

    const vin = String(body.vin || '').trim().toUpperCase();
    if (!VIN.test(vin)) {
      await failed(body.vin || '(empty)', 'not_a_vin', 'scanned something that is not a 1ID');
      return send(res, 400, { ok: false, notVin: true, error: 'Scan the sticker (VIN, SBM-…) on the pair, not the box barcode.' });
    }
    // A pair held by an open inbound issue moves only through its case (inbound-issues.md).
    // This read is for the sentence that names the case; the refusal itself is decided again
    // inside scanOutPair, on the pair's status under its row lock (a hold IS status 'issue').
    const holds = await inboundHoldsByVin([vin]);
    if (Object.keys(holds).length) {
      const msg = inboundHoldMessage(holds); await failed(vin, 'refused', msg);
      return send(res, 409, { ok: false, refused: true, error: msg });
    }
    const r = await scanOutPair({ vin, who });
    if (r.notFound) { await failed(vin, 'not_found', 'no pair wears this sticker'); return send(res, 404, { ok: false, notFound: true, error: `No pair wears the sticker ${vin}.` }); }
    if (r.refused) { await failed(vin, 'refused', r.refused); return send(res, 409, { ok: false, refused: true, error: r.refused }); }
    if (r.already) {
      await failed(vin, 'already_done', r.already.viaScan ? `already scanned out by ${r.already.by || '—'}` : 'already Shipped, not by Scan Out');
      return send(res, 409, { ok: false, already: r.already,
        item: { vin: r.item.vin, name: r.item.name, sku: r.item.sku, size: r.item.size },
        error: r.already.viaScan ? `${vin} is already scanned out.` : `${vin} is already marked Shipped.` });
    }
    const it = r.item;
    return send(res, 200, { ok: true, scan: { ...r.scan, id: Number(r.scan.id) },
      item: { vin: it.vin, name: it.name, sku: it.sku, size: it.size, image: it.image_url || null, was: r.scan.prev_status, shelf: it.location_code || null } });
  } catch (e) {
    console.error('[scan-out]', e.message);
    return send(res, 500, { ok: false, error: 'The scan could not be saved. Scan the pair once more; if it fails again, set the pair aside and tell a lead.' });
  }
}
