// GET  /api/recount            -> { ok, recount, progress }      the open count (else the newest), with its numbers
// POST /api/recount { action } -> start | close | reopen          admins only
//
// Full warehouse recount (docs/context/recount.md). Everyone on the floor reads the
// progress; only an admin starts a count, closes it, or undoes a close. Closing is the one
// step that takes pairs out of live stock, so it asks for the word CLOSE and for the number
// of pairs it is about to take out — a close made from a stale screen is refused.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, requireAdmin } from './_lib/util.js';
import {
  dbConfigured, currentRecount, getRecount, getOpenRecount, startRecount, recountProgress,
  closeRecount, reopenRecount,
} from './_lib/db.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  try {
    if (req.method === 'GET') {
      const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
      if (!user) return;
      if (!rateLimit(req, { windowMs: 60_000, max: 240 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
      const recount = await currentRecount();
      const progress = recount ? await recountProgress(recount, user.username || String(user.uid || '')) : null;
      return send(res, 200, { ok: true, recount, progress });
    }

    const user = requireAdmin(req, res);
    if (!user) return;
    if (!rateLimit(req, { windowMs: 60_000, max: 20 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
    const body = await getJsonBody(req);
    const by = user.name || user.username || '';

    if (body.action === 'start') {
      const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!name) return send(res, 400, { ok: false, error: 'Give the count a name, for example “Year-end 2026”.' });
      const recount = await startRecount(name, by);
      if (!recount) return send(res, 409, { ok: false, error: 'A count is already open. Close it before starting another.' });
      return send(res, 200, { ok: true, recount, progress: await recountProgress(recount, user.username) });
    }

    const recount = await getRecount(body.id);
    if (!recount) return send(res, 404, { ok: false, error: 'That count was not found.' });

    if (body.action === 'close') {
      if (recount.status !== 'open') return send(res, 409, { ok: false, error: 'That count is already closed.' });
      if (String(body.confirm || '').trim().toUpperCase() !== 'CLOSE')
        return send(res, 400, { ok: false, error: 'Type CLOSE to close the count.' });
      // The number on the admin's screen must still be the number: someone may have
      // scanned 200 more pairs since the page was read, or none of the shelves at all.
      const now = await recountProgress(recount);
      if (Number(body.expectNotFound) !== now.remaining)
        return send(res, 409, { ok: false, remaining: now.remaining,
          error: `The number changed while you were looking: ${now.remaining} pairs have not been scanned. Check the list again, then close.` });
      const summary = await closeRecount(recount, by);
      if (!summary) return send(res, 409, { ok: false, error: 'That count is already closed.' });
      return send(res, 200, { ok: true, summary, recount: await getRecount(recount.id) });
    }

    if (body.action === 'reopen') {
      if (recount.status !== 'closed') return send(res, 409, { ok: false, error: 'That count is not closed.' });
      if (await getOpenRecount()) return send(res, 409, { ok: false, error: 'Another count is open. Close it first.' });
      const r = await reopenRecount(recount, by);
      if (!r) return send(res, 409, { ok: false, error: 'That count could not be opened again. Refresh and look again.' });
      return send(res, 200, { ok: true, restored: r.restored, recount: await getRecount(recount.id) });
    }

    return send(res, 400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    console.error('[recount]', e.message);
    return send(res, 500, { ok: false, error: 'The recount page could not do that. Try again.' });
  }
}
