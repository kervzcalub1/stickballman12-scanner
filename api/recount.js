// GET  /api/recount            -> { ok, recount, progress, pending, closing }   (`closing`: admins, open count only -
//                                 what a close would take out by status / location, and closeCheck)
//                                 the open count (else the newest), with its
//                                 numbers, and the sticker THIS person scanned and has not answered yet
//                                 (so a refresh brings the card back)
// POST /api/recount { action } -> start | close | reopen | discard | move_site   admins only
//        discard { id, confirm: 'DISCARD' }  throw an open or closed count away (docs/context/recount.md)
//        move_site { id, username, from, to, since?, until? }  the pairs one person counted at the wrong
//                  location go to the right one (`since` / `until` = EST 'YYYY-MM-DDTHH:MM', both optional)
//
// Full warehouse recount (docs/context/recount.md). Everyone on the floor reads the
// progress; only an admin starts a count, closes it, or undoes a close. Closing is the one
// step that takes pairs out of live stock, so it asks for the word CLOSE and for the number
// of pairs it is about to take out — a close made from a stale screen is refused. Since
// 2026-12-16 (`closeCheck`): refused outright with nothing counted, and under 90 % counted the
// admin must also type the number of pairs coming out (`confirmNumber`).
import { getJsonBody, send, applySecurity, rateLimit, requireRole, requireAdmin, isPrivileged } from './_lib/util.js';
import { closeCheck } from '../src/lib/recount.js';
import {
  dbConfigured, currentRecount, getRecount, getOpenRecount, startRecount, recountProgress,
  closeRecount, reopenRecount, discardRecount, recountClosePreview, recountExpirePending, recountPendingFor, recountMoveSite,
  recountAsideOpen,
} from './_lib/db.js';
import { pendingOut } from './_lib/recount-view.js';
import { cleanInboundSite, inboundSiteLabel } from './_lib/inbound-sites.js';

const EST_MINUTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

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
      const username = user.username || String(user.uid || '');
      let pending = null;
      if (recount?.status === 'open') {
        await recountExpirePending(recount.id);   // scans nobody answered become "not counted" rows
        pending = await pendingOut(await recountPendingFor(recount.id, username));
      }
      const progress = recount ? await recountProgress(recount, username) : null;
      if (progress) progress.aside = await recountAsideOpen(recount.id);
      // Admins also get what a close would take out, by status and by location, and whether
      // the close is allowed - the Close tab shows it before anyone types anything.
      let closing = null;
      if (recount?.status === 'open' && isPrivileged(user.role))
        closing = { ...(await recountClosePreview(recount)), check: closeCheck(progress) };
      return send(res, 200, { ok: true, recount, progress, pending, closing });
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
      // scanned 200 more pairs since the page was read, or nobody has scanned at all.
      const now = await recountProgress(recount);
      if (Number(body.expectNotFound) !== now.remaining)
        return send(res, 409, { ok: false, remaining: now.remaining,
          error: `The number changed while you were looking: ${now.remaining} pairs have not been scanned. Check the list again, then close.` });
      // The guard (closeCheck): never with nothing counted; and when a large part of the
      // stock would come out, the admin types that number - reading it is the point.
      const chk = closeCheck(now);
      if (chk.blocked) return send(res, 409, { ok: false, blocked: true, error: chk.blocked });
      if (chk.needNumber && String(body.confirmNumber ?? '').replace(/[^\d]/g, '') !== String(now.remaining))
        return send(res, 400, { ok: false, needNumber: true,
          error: `Only ${Math.floor(chk.share * 100)}% of the pairs have been counted. To close, type the number of pairs that will be taken out: ${now.remaining}.` });
      const summary = await closeRecount(recount, by);
      if (!summary) return send(res, 409, { ok: false, error: 'That count is already closed.' });
      if (summary.blocked === 'set_aside') return send(res, 409, { ok: false, blocked: true, asideOpen: summary.asideOpen,
        error: `${summary.asideOpen} ${summary.asideOpen === 1 ? 'pair was' : 'pairs were'} set aside and not decided yet. Open the Count tab, decide each one (Count it / Not counted), then close.` });
      return send(res, 200, { ok: true, summary, recount: await getRecount(recount.id) });
    }

    // The pairs one person counted at the wrong location go to the right one.
    if (body.action === 'move_site') {
      const from = await cleanInboundSite(body.from); const to = await cleanInboundSite(body.to);
      const username = String(body.username || '').trim().slice(0, 80);
      if (!username) return send(res, 400, { ok: false, error: 'Pick whose pairs to move.' });
      if (!from || !to || from === to) return send(res, 400, { ok: false, error: 'Pick the location they were counted at, and a different one to move them to.' });
      const since = body.since ? String(body.since) : null; const until = body.until ? String(body.until) : null;
      if ((since && !EST_MINUTE.test(since)) || (until && !EST_MINUTE.test(until)) || (since && until && since > until))
        return send(res, 400, { ok: false, error: 'The times are not right. Leave them empty to move everything.' });
      // Picked pairs (the list with tick boxes) take over from the time window.
      const vins = Array.isArray(body.vins)
        ? [...new Set(body.vins.filter((v) => typeof v === 'string').map((v) => v.trim().toUpperCase()).filter((v) => v && v.length <= 40))].slice(0, 2000) : [];
      if (Array.isArray(body.vins) && !vins.length) return send(res, 400, { ok: false, error: 'Tick at least one pair to move.' });
      const r = await recountMoveSite({ recount, username, from, to, fromLabel: await inboundSiteLabel(from), toLabel: await inboundSiteLabel(to),
        since, until, vins: vins.length ? vins : null, by: { username: user.username || '', name: by } });
      return send(res, 200, { ok: true, moved: r, progress: await recountProgress(recount, user.username) });
    }

    if (body.action === 'reopen') {
      if (recount.status !== 'closed') return send(res, 409, { ok: false, error: 'That count is not closed.' });
      if (await getOpenRecount()) return send(res, 409, { ok: false, error: 'Another count is open. Close it first.' });
      const r = await reopenRecount(recount, by);
      if (!r) return send(res, 409, { ok: false, error: 'That count could not be opened again. Refresh and look again.' });
      return send(res, 200, { ok: true, restored: r.restored, shelfLost: r.shelfLost, skippedCount: r.skippedCount, skipped: r.skipped, recount: await getRecount(recount.id) });
    }

    // Throw the count away: what it took out goes back, its counted marks are cleared, and
    // the next count starts from zero. Open or closed. The word DISCARD is the confirmation.
    if (body.action === 'discard') {
      if (!['open', 'closed'].includes(recount.status)) return send(res, 409, { ok: false, error: 'That count was already discarded.' });
      if (String(body.confirm || '').trim().toUpperCase() !== 'DISCARD')
        return send(res, 400, { ok: false, error: 'Type DISCARD to discard the count.' });
      const r = await discardRecount(recount, by);
      if (!r) return send(res, 409, { ok: false, error: 'That count could not be discarded. Refresh and look again.' });
      return send(res, 200, { ok: true, discarded: true, ...r, recount: await currentRecount() });
    }

    return send(res, 400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    console.error('[recount]', e.message);
    return send(res, 500, { ok: false, error: 'The recount page could not do that. Try again.' });
  }
}
