// POST /api/recount/scan  { action, … }
//
// Every scan on the Recount screen (docs/context/recount.md). THE SERVER DECIDES what a
// scan is and whether it counts — the screen only shows what it is told.
//
// A STICKER SCAN IS REMEMBERED HERE (recount_pending): what it found, and WHERE the counter
// was. Every later call about that sticker presents the scan's `token`; the server checks it
// is this person's, in this count, unanswered, not older than RECOUNT_PENDING_MINUTES, and
// that the action fits what the scan found. The location recorded is the one stored on the
// scan — never one sent later. One waiting scan per person: the next sticker is refused until
// this one is answered. So nothing can be counted or made that was not scanned first.
//
//   vin    { vin, site }  -> { state, token?, … }   a sticker was scanned — nothing is counted
//            check       { token, item }             a live pair: show it, a person answers
//            already     { token, item, counted }    counted earlier in this count (where / when / who)
//            blank       { token, vin }              a blank roll sticker: OLD STOCK — ask for the box (UPC)
//            gone        { token, vin, sticker }     no pair wears it and it is not a blank one: new sticker
//            shipped     { token, item }             our record says it left: new sticker
//            sold | not_a_pair  { item }             not counted (logged); nothing waits
//          the SAME sticker again while it waits -> the same answer (`resumed`);
//          ANOTHER sticker while one waits       -> 409 { answerFirst, pending }
//   count  { token }            -> { item, counted }   "Same shoe, same size" (scan found: check)
//   skip   { token }            -> { ok }              the card was closed without an answer: logged
//   box    { token, upc }       -> { box | null }      which shoe a box barcode is (read only).
//                                                      No token = no sticker before it: 409, logged.
//   add    { token, reason, shoe, newVin? } -> { vin, shoe, counted, retired }
//            a pair is MADE and counted, with no shelf. reason ← what the scan found:
//            old_stock ← blank           on the sticker that was scanned (newVin is not needed)
//            wrong_sticker ← check       "Different shoe or size": newVin = a fresh roll sticker; old one retired
//            duplicate_sticker ← already a second pair wears the sticker; newVin = a fresh one
//            shipped_on_shelf ← shipped  newVin = a fresh one
//            not_in_system ← gone        newVin = a fresh one
//
// A pair is counted the moment it is answered: there is nothing to save, and no shelf to scan.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, cleanUpc, cleanSku } from '../_lib/util.js';
import {
  dbConfigured, getOpenRecount, recountItemByVin, recountBoxFromStock, recountCountItem, recountAddPair, recountLogScan,
  checkVinStock, recountExpirePending, recountPendingFor, recountPendingByToken, recountOpenPending, recountAnswerPending,
} from '../_lib/db.js';
import { pubItem, pendingOut } from '../_lib/recount-view.js';
import { resolveUpc } from '../upc-search.js';
import { VIN_RE, ROLL_VIN_RE, duplicateVin } from '../_lib/vins.js';
import { normalizeSize } from '../../src/lib/codes.js';
import { cleanInboundSite, inboundSiteLabel } from '../_lib/inbound-sites.js';
import { stickerStateForCount, stickerWithNoPair, statusAfterCount, sameSku, ADD_REASON_NEEDS } from '../../src/lib/recount.js';

const STICKER_FIRST = 'Scan the sticker (VIN) first, then the box.';
const ANSWER_FIRST = 'Answer this pair first: tap “Same shoe, same size” or “Different shoe or size”.';
const FINISH_FIRST = 'Finish the pair in your hand first, or tap Cancel.';
const SCAN_AGAIN = 'Scan the sticker again.';
const CLOSED = 'The count was just closed.';
const cleanText = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Which shoe and size a box is: the pairs we already hold with that barcode (one indexed
// read), and only then the catalogue.
async function readBox(upc) {
  const own = await recountBoxFromStock(upc).catch(() => null);
  if (own) return { ...own, upc, via: 'stock' };
  try {
    const hit = await resolveUpc(upc, { ownStock: false });
    if (hit?.sku) return { sku: hit.sku, size: hit.scannedSize || null, name: hit.fb?.name || null, image: hit.fb?.image || null, upc, via: hit.via };
  } catch (e) { console.warn('[recount/scan] box lookup:', e.message); }
  return null;
}

// A roll sticker that did not read cleanly: fewer than its six digits (cut off), or nine and more
// (the sticker and a box barcode read as one - production has pairs received on such numbers).
const PART_ROLL_RE = /^SBM-R-(?:\d{1,5}|\d{9,})$/i;
const badRead = (v) => `The sticker did not read cleanly (“${v}”). Scan it again, by itself.`;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
  if (!user) return;
  // The whole floor scans from one Wi-Fi address: four people, two or three calls a pair.
  if (!rateLimit(req, { windowMs: 60_000, max: 1500 }))
    return send(res, 429, { ok: false, error: 'Too many scans at once — wait a moment.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const action = String(body.action || '');
  const who = { username: user.username || String(user.uid || ''), userName: user.name || null };

  try {
    const recount = await getOpenRecount();
    if (!recount) return send(res, 409, { ok: false, noCount: true, error: 'No count is open right now. Ask an admin to start the count.' });
    const log = (row) => recountLogScan({ recountId: recount.id, ...who, ...row });
    // Scans nobody answered in time are closed (and written down) before anything else.
    await recountExpirePending(recount.id);

    // The scan this call is about. Refuses (and answers the request) unless the token is this
    // person's unanswered scan in this count and the scan found one of `states`.
    const needPending = async (states) => {
      const p = await recountPendingByToken(String(body.token || ''));
      if (!p || p.recount_id !== recount.id || p.username !== who.username || p.answered_at) {
        send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
        return null;
      }
      if (!states.includes(p.state)) {
        send(res, 409, { ok: false, error: 'That does not fit the sticker you scanned. Scan the sticker again.' });
        return null;
      }
      return p;
    };
    // The pair changed under a waiting scan: close the scan so the counter is not stuck on it.
    const stale = async (p, state) => {
      await recountAnswerPending(p.id, 'stale');
      return send(res, 409, { ok: false, stale: true, state, error: 'Scan the sticker again — that pair changed while you were checking it.' });
    };

    // ── a sticker was scanned ──
    if (action === 'vin') {
      // Where the person is counting. Stored on the scan; the answer is recorded there.
      const site = await cleanInboundSite(body.site);
      if (!site) return send(res, 400, { ok: false, needSite: true, error: 'Pick where you are counting first.' });
      const vin = String(body.vin || '').trim().toUpperCase();
      if (!VIN_RE.test(vin)) return send(res, 400, { ok: false, error: 'That is not one of our stickers. Scan the SBM- sticker on the box.' });
      // HALF a roll sticker (2026-12-17 QA): every roll number has six digits. "SBM-R-0049" is
      // a cut-off read of SBM-R-004905, and it used to be taken for a blank sticker - old stock
      // could be made on a number that was never printed.
      if (PART_ROLL_RE.test(vin)) {
        await log({ result: 'refused', vin, site, note: 'only part of a roll sticker was read, or two barcodes as one' });
        return send(res, 400, { ok: false, partial: true, error: badRead(vin) });
      }

      const waiting = await recountPendingFor(recount.id, who.username);
      if (waiting) {
        // The same sticker again (a double trigger, a second look): the same card.
        if (waiting.vin === vin) return send(res, 200, { ok: true, resumed: true, ...(await pendingOut(waiting)) });
        // Another sticker: the waiting pair is neither counted nor dropped.
        return send(res, 409, { ok: false, answerFirst: true, pending: await pendingOut(waiting),
          error: waiting.state === 'check' ? ANSWER_FIRST : FINISH_FIRST });
      }

      const item = await recountItemByVin(vin);
      const state = stickerStateForCount(item, recount.id);
      if (state === 'sold' || state === 'not_a_pair') {
        await log({ result: 'refused', vin, itemId: item.id, sku: item.sku, size: item.size, name: item.name, site,
          note: state === 'sold' ? 'sold, waiting to ship' : 'not a pair of shoes for this count' });
        return send(res, 200, { ok: true, state, item: pubItem(item) });
      }
      let pState = state; let detail = null;
      if (state === 'gone') {
        const sticker = await checkVinStock(vin).catch(() => ({ state: 'unknown' }));
        const kind = stickerWithNoPair(sticker.state || 'unknown', ROLL_VIN_RE.test(vin));
        // A blank sticker is not a refusal: the next scan (the box) makes the pair on it.
        if (kind === 'blank') pState = 'blank';
        else { detail = kind; await log({ result: 'refused', vin, site, note: `no pair wears this sticker (${sticker.state || 'unknown'})` }); }
      }
      // check / already / shipped / blank / gone: the scan waits for its answer. Nothing is
      // counted here (owner, 2026-12-15: the check against the shoe is physical, and mandatory).
      const p = await recountOpenPending({ recountId: recount.id, who, vin, state: pState, detail, site, itemId: item?.id ?? null });
      if (!p) {   // this person's other phone scanned in the same instant
        const other = await recountPendingFor(recount.id, who.username);
        return send(res, 409, { ok: false, answerFirst: true, pending: await pendingOut(other), error: FINISH_FIRST });
      }
      return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
    }

    // ── "Same shoe, same size": a person checked the pair against the card ──
    if (action === 'count') {
      const p = await needPending(['check']);
      if (!p) return;
      const item = await recountItemByVin(p.vin);
      const state = stickerStateForCount(item, recount.id);
      if (state !== 'check') return stale(p, state);
      const siteLabel = await inboundSiteLabel(p.site);
      const r = await recountCountItem({ recount, item, pending: p, siteLabel, checkedBy: 'eye', who });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
      if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else just counted that pair.' }); }
      return send(res, 200, {
        ok: true, item: pubItem({ ...item, status: statusAfterCount(item), recount_site: p.site }),
        counted: { site: { key: p.site, label: siteLabel }, status: r.status, wasMissing: !!r.wasMissing },
      });
    }

    // ── the card was closed without an answer: nothing is counted, and that is on record ──
    if (action === 'skip') {
      const p = await needPending(['check', 'blank', 'already', 'shipped', 'gone']);
      if (!p) return;
      if (await recountAnswerPending(p.id, 'skipped') && p.state !== 'already') {
        const item = p.state === 'blank' || p.state === 'gone' ? null : await recountItemByVin(p.vin);
        await log({ result: 'refused', vin: p.vin, itemId: item?.id ?? null, sku: item?.sku, size: item?.size, name: item?.name, site: p.site,
          note: p.state === 'check' ? 'sticker scanned, then cancelled without an answer' : 'sticker scanned, then cancelled before the pair was added' });
      }
      return send(res, 200, { ok: true });
    }

    // ── a box was scanned: which shoe is it. Only AFTER a sticker. ──
    if (action === 'box') {
      const upc = cleanUpc(body.upc);
      if (!upc) return send(res, 400, { ok: false, error: 'That is not a box barcode.' });
      if (!body.token) {
        await log({ result: 'refused', upc, site: await cleanInboundSite(body.site), note: 'box barcode scanned before the sticker' });
        return send(res, 409, { ok: false, needSticker: true, error: STICKER_FIRST });
      }
      const p = await needPending(['check', 'blank', 'already', 'shipped', 'gone']);
      if (!p) return;
      return send(res, 200, { ok: true, box: await readBox(upc) });
    }

    // ── a pair is made: old stock on a blank sticker, or a pair that gets a new sticker ──
    if (action === 'add') {
      // `no_sticker` is not accepted any more: a pair with no sticker gets a blank one (old_stock).
      const reason = Object.prototype.hasOwnProperty.call(ADD_REASON_NEEDS, body.reason) ? body.reason : null;
      if (!reason) return send(res, 400, { ok: false, error: 'Say why this pair needs a new sticker.' });
      const s = body.shoe || {};
      const sku = cleanSku(s.sku) ? cleanSku(s.sku).replace(/\s+/g, '-').toUpperCase() : '';
      // One spelling of a size, or none: stock is grouped by SKU + size everywhere.
      const size = normalizeSize(cleanText(s.size, 12));
      if (!sku) return send(res, 400, { ok: false, error: 'Which shoe is it? Scan the box, or type the SKU.' });
      if (!size) return send(res, 400, { ok: false, error: 'Pick the size printed on the box.' });
      const p = await needPending([ADD_REASON_NEEDS[reason]]);
      if (!p) return;

      // Old stock goes on the sticker that was scanned — no other. Everything else gets a fresh one.
      const sent = String(body.newVin || '').trim().toUpperCase();
      const newVin = reason === 'old_stock' ? p.vin : sent;
      if (reason === 'old_stock' && sent && sent !== p.vin)
        return send(res, 409, { ok: false, error: `Old stock goes on the sticker you scanned (${p.vin}).` });
      if (PART_ROLL_RE.test(newVin)) {
        await log({ result: 'refused', vin: newVin, site: p.site, note: 'new sticker: only part of a roll sticker was read, or two barcodes as one' });
        return send(res, 400, { ok: false, partial: true, error: badRead(newVin) });
      }
      if (!ROLL_VIN_RE.test(newVin) || (reason !== 'old_stock' && newVin === p.vin))
        return send(res, 400, { ok: false, error: 'Scan a NEW 1ID sticker from the roll (SBM-R-…).' });

      let oldItem = null;
      if (reason === 'wrong_sticker' || reason === 'shipped_on_shelf' || reason === 'duplicate_sticker') {
        oldItem = await recountItemByVin(p.vin);
        const state = stickerStateForCount(oldItem, recount.id);
        if (state !== ADD_REASON_NEEDS[reason]) return stale(p, state);
        // A held pair leaves through its case (inbound-issues.md), not through the count.
        if (reason === 'wrong_sticker' && oldItem.status === 'issue')
          return send(res, 409, { ok: false, error: 'This pair is held for an open issue. Set it aside and tell Alex or Karon.' });
      } else if (await recountItemByVin(p.vin)) {
        // old_stock / not_in_system: somebody put a pair on that number since it was scanned.
        return stale(p, 'check');
      }
      const sticker = await checkVinStock(newVin).catch(() => null);
      if (sticker?.state === 'assigned')
        return send(res, 409, { ok: false, error: `Sticker ${newVin} is already on another pair${sticker.item?.sku ? ` (${sticker.item.sku} size ${sticker.item.size || '—'})` : ''}. Take a fresh sticker.` });
      if (sticker?.state === 'void')
        return send(res, 409, { ok: false, error: `Sticker ${newVin} was voided. Take a fresh sticker.` });

      const shoe = {
        sku, size, name: cleanText(s.name, 200) || null, upc: cleanUpc(s.upc) || null,
        image: /^https:\/\//.test(String(s.image || '')) ? String(s.image).slice(0, 500) : null,
        sameSkuAsOld: !!oldItem && sameSku(oldItem.sku, sku), oldVin: reason === 'not_in_system' ? p.vin : null,
      };
      const siteLabel = await inboundSiteLabel(p.site);
      try {
        const r = await recountAddPair({ recount, pending: p, siteLabel, newVin, shoe, reason, oldItem, who });
        return send(res, 200, { ok: true, vin: r.vin, retired: r.retired,
          counted: { site: { key: p.site, label: siteLabel }, status: 'needs_shelf' },
          shoe: { sku, size, name: shoe.name, image: shoe.image, upc: shoe.upc } });
      } catch (e) {
        if (e.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
        if (e.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
        if (e.claimed) {
          await recountAnswerPending(p.id, 'stale');
          return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else is already handling that pair. Scan its sticker again.' });
        }
        // The scan still waits: a fresh sticker can be tried.
        if (duplicateVin(e)) return send(res, 409, { ok: false, error: `Sticker ${newVin} is already on another pair. Take a fresh sticker.` });
        throw e;
      }
    }

    return send(res, 400, { ok: false, error: 'Unknown scan.' });
  } catch (e) {
    console.error('[recount/scan]', e.message);
    return send(res, 500, { ok: false, error: 'That scan did not go through — scan it again.' });
  }
}
