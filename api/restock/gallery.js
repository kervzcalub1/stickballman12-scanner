// GET  /api/restock/gallery?days=30  ->  { ok, cards, days, asked, windows, counts, at, salesAt, canRefresh }
// POST /api/restock/gallery          ->  { ok, started }        (staff only: read the sales by window again)
//
// The Low Stock gallery (docs/context/restock.md → "Low Stock gallery for suppliers"): the
// Restock list's low and sold-out good sellers as photo cards — picture, name, style code,
// status and the sizes to look for — the most sold in the chosen window first.
//
// WHO: a SUPPLIER switched on for it (`see_restock`, read fresh from the database) and every
// staff role (the same list they have on /restock). What a card carries is decided in ONE
// place (`galleryCards`): no stock, sales, cost or pairs-on-the-way number leaves the server.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, readRestockGallery } from '../_lib/db.js';
import { hasPrivilege } from '../_lib/buycart.js';
import { jobRow, snapshotOf } from '../_lib/restock.js';
import { runRestockWindows } from '../_lib/restock-windows.js';
import { GALLERY_WINDOWS, galleryDays, galleryCards } from '../../src/lib/restockGallery.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team', 'supplier']); // admin/superadmin auto-allowed
  if (!user) return;
  const supplier = user.role === 'supplier';
  if (supplier && !(await hasPrivilege(user, 'see_restock'))) {
    return send(res, 403, { ok: false, error: 'The Low Stock gallery isn’t switched on for your account. Ask an admin to enable “Low Stock gallery”.' });
  }
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  if (req.method === 'POST') {
    if (supplier) return send(res, 403, { ok: false, error: 'Only staff can read the sales again.' });
    // One read pages about 90 days of orders from Shopify: not a button to hammer.
    if (!rateLimit(req, { windowMs: 60_000, max: 3 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
    runRestockWindows().then((r) => { if (r.error) console.error('[restock/gallery]', r.error); }).catch((e) => console.error('[restock/gallery]', e.message));
    return send(res, 200, { ok: true, started: true });
  }

  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  try {
    const asked = galleryDays(new URL(req.url, 'http://x').searchParams.get('days'));
    const view = await readRestockGallery();
    const snapshot = snapshotOf(view.snapshot);
    let note = null;
    try { note = JSON.parse(view.windowsNote || 'null'); } catch { note = null; }
    const whole = (Array.isArray(note?.whole) ? note.whole : []).map(Number).filter((w) => GALLERY_WINDOWS.includes(w));
    // The list's own window is always answered (its `sold` is on the row), even before the
    // first read by window has run. Any other window needs that read to hold it in full.
    const own = GALLERY_WINDOWS.includes(Number(snapshot?.windowDays)) ? Number(snapshot.windowDays) : null;
    const windows = GALLERY_WINDOWS.filter((w) => whole.includes(w) || w === own);
    const days = windows.includes(asked) ? asked : (windows.includes(own) ? own : windows[0] ?? asked);
    const counts = whole.includes(days)
      ? new Map(view.windows.map((w) => [w.key, { 7: w.d7, 15: w.d15, 30: w.d30, 60: w.d60, 90: w.d90 }]))
      : null;
    const photos = new Map((view.photos || []).map((p) => [p.k, p.image_url]));
    const cards = galleryCards(view.jobs.map(jobRow), counts, days, photos);
    const n = (s) => cards.filter((c) => c.state === s).length;
    return send(res, 200, {
      ok: true, cards, days, asked, windows,
      counts: { all: cards.length, sold_out: n('sold_out'), low: n('low'), sizes_out: n('sizes_out') },
      at: snapshot?.at || null, salesAt: whole.includes(days) ? note?.at || null : snapshot?.at || null,
      // true = the order on screen comes from the saved sales by window (read at `salesAt`), not from the list's own count.
      salesSaved: whole.includes(days),
      canRefresh: !supplier,
    });
  } catch (e) {
    console.error('[restock/gallery]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the low stock list.' });
  }
}
