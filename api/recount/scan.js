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
import { getJsonBody, send, applySecurity, rateLimit, requireRole, cleanUpc, cleanSku, isPrivileged } from '../_lib/util.js';
import {
  dbConfigured, getOpenRecount, recountItemByVin, recountSizeFixed, recountShoeFixed, recountBoxFromStock, recountCountItem, recountAddPair, recountLogScan, setItemUpc,
  recountSetAside, recountResolveAside, clearOriginalShoe, recountIssueReleasable, recountMalformedVins, recountBoxSwapWaiting, recountUpcVariants, recountRestick,
  checkVinStock, recountExpirePending, recountPendingFor, recountPendingByToken, recountOpenPending, recountAnswerPending,
} from '../_lib/db.js';
import { pubItem, pendingOut } from '../_lib/recount-view.js';
import { resolveUpc, resolveUpcTrusted } from '../upc-search.js';
import { aliasProductByUpc } from '../_lib/alias.js';
import { VIN_RE, ROLL_VIN_RE, duplicateVin } from '../_lib/vins.js';
import { normalizeSize } from '../../src/lib/codes.js';
import { cleanInboundSite, inboundSiteLabel } from '../_lib/inbound-sites.js';
import { boxFromSources, stickerStateForCount, stickerWithNoPair, statusAfterCount, sameSku, ADD_REASON_NEEDS } from '../../src/lib/recount.js';
import { boxCheck, pairWords } from '../../src/lib/rescale.js';
import { applyBoxFix } from '../_lib/rescale.js';

// THE ORDER (owner + Alex, 2026-12-18): the barcode on the BOX first, then the sticker on it.
// The box says what is in the hand, the sticker says which record: the system compares the two,
// so a match needs no tap and a wrong pair cannot be waved through. Same order as Rescale Stock.
const BOX_FIRST = 'Scan the barcode on the box first, then the sticker. No barcode on the box? Tap “No barcode”.';
const STICKER_NEXT = 'You already scanned a box. Scan the sticker on it, or tap “Skip this box”.';
const ANSWER_FIRST = 'Finish this pair first: tap one of the buttons on its card.';
const FINISH_FIRST = 'Finish the pair in your hand first, or tap Cancel.';
const SCAN_AGAIN = 'Scan the sticker again.';
const CLOSED = 'The count was just closed.';
// "Wrong size?" is not for these pairs: someone who can see the order or the case corrects them.
const SIZE_FIX_REFUSED = {
  pre_sold: 'This pair was sold before it arrived, so its size cannot be changed here. Put the pair aside and tell an admin.',
  issue: 'This pair is held for an issue, so its size cannot be changed here. Tell an admin.',
  sold: 'Our record says this pair is sold, so its size cannot be changed here. Tell an admin.',
  shipped: 'Our record says this pair is shipped, so its size cannot be changed here. Tell an admin.',
};
const cleanText = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Which shoe and size a box is (owner, 2026-12-31): the CATALOGUE first - Nike's own feed,
// then StockX, then our Railway server (`resolveUpcTrusted`) - and the pairs we already hold
// with that barcode only after it (`boxFromSources`). Until then our own pairs answered first,
// so a barcode saved under a wrong size (194500875005: 12.5 for a 12) kept saying it.
// RECOUNT_BOX_ORDER=stock is the old order: the test server sets it, so that the suite's
// made-up barcodes do not each ask Nike and StockX.
const STOCK_FIRST = process.env.RECOUNT_BOX_ORDER === 'stock';
const LATE = Symbol('late');
// Two sizes that are a different NUMBER ("12.5" / "12"). "8.5W" / "8.5" and "11 Wide" / "11" are
// the same number written two ways (3 of 150 barcodes on 12-31), and are never a clash.
const sizeNum = (x) => parseFloat(String(x || '').replace(/[^0-9.]/g, ''));
const otherSizeNumber = (a, b) => Number.isFinite(sizeNum(a)) && Number.isFinite(sizeNum(b)) && sizeNum(a) !== sizeNum(b);
async function readBox(upc) {
  const own = await recountBoxFromStock(upc).catch(() => null);
  if (!STOCK_FIRST) {
    // One deadline for the whole chain (Codex QA): three slow sources in a row must not hold a
    // counter's scan. Late = no catalogue answer for this scan; our own pairs answer instead.
    const hit = await Promise.race([resolveUpcTrusted(upc).catch(() => null), new Promise((r) => setTimeout(() => r(LATE), 5000))]);
    if (hit === LATE) { console.warn('[recount/scan] catalogue was late for', upc); return own ? { ...own, upc, via: 'stock', late: true } : null; }
    const catalogue = hit?.sku ? { sku: hit.sku, size: hit.scannedSize || null, name: hit.fb?.name || null, image: hit.fb?.image || null, via: hit.via } : null;
    let alias = null;
    if (!catalogue && !own) alias = await aliasProductByUpc(upc).catch(() => null);
    const box = boxFromSources({ catalogue, own, alias: alias?.sku ? { sku: String(alias.sku).trim().replace(/\s+/g, '-'), name: alias.name || null, image: alias.image || null } : null });
    return box ? { ...box, upc } : null;
  }
  if (own) return { ...own, upc, via: 'stock' };
  try {
    const hit = await resolveUpc(upc, { ownStock: false });
    if (hit?.sku) return { sku: hit.sku, size: hit.scannedSize || null, name: hit.fb?.name || null, image: hit.fb?.image || null, upc, via: hit.via };
  } catch (e) { console.warn('[recount/scan] box lookup:', e.message); }
  return null;
}

// One counter scans the box, then the sticker: the box is read once and remembered for a few
// minutes, so the sticker scan that follows does not ask the catalogue a second time.
const boxSeen = new Map();
async function readBoxOnce(upc) {
  const hit = boxSeen.get(upc);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.box;
  const box = await readBox(upc);
  if (boxSeen.size > 4000) boxSeen.clear();
  if (!(box?.late) && (box || STOCK_FIRST)) boxSeen.set(upc, { at: Date.now(), box });   // a late or empty catalogue answer is asked again
  return box;
}
const upcBare = (u) => String(u || '').replace(/\D/g, '').replace(/^0+/, '');
// What a waiting scan remembers (recount_pending.detail): JSON since 2026-12-22, a bare word before.
const D = (p) => { try { const v = JSON.parse(p?.detail || 'null'); if (v && typeof v === 'object') return v; } catch { /* a bare word */ } return p?.detail ? { why: p.detail, sticker: p.detail } : {}; };
const J = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== false && v !== '')));
const skuK = (x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sizeK = (x) => normalizeSize(x) || String(x || '').trim().toUpperCase();
const sameShoe = (a, b) => skuK(a.sku) === skuK(b.sku) && sizeK(a.size) === sizeK(b.size);
const LEFT_SHOE = 'Put the sticker on the LEFT shoe. Do not peel the backing.';
const HELD = 'This pair is held for an open issue. Set it aside and tell Alex or Karon.';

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

    // A pair is MADE: old stock on a blank sticker, or a pair that gets a new sticker. `given` =
    // the waiting scan when the caller has just opened it (a blank sticker scanned after its box).
    const addPair = async (src, given = null) => {
      // `no_sticker` is not accepted any more: a pair with no sticker gets a blank one (old_stock).
      const reason = Object.prototype.hasOwnProperty.call(ADD_REASON_NEEDS, src.reason) ? src.reason : null;
      if (!reason) return send(res, 400, { ok: false, error: 'Say why this pair needs a new sticker.' });
      const s = src.shoe || {};
      const sku = cleanSku(s.sku) ? cleanSku(s.sku).replace(/\s+/g, '-').toUpperCase() : '';
      // One spelling of a size, or none: stock is grouped by SKU + size everywhere.
      const size = normalizeSize(cleanText(s.size, 12));
      if (!sku) return send(res, 400, { ok: false, error: 'Which shoe is it? Scan the box, or type the SKU.' });
      if (!size) return send(res, 400, { ok: false, error: 'Pick the size printed on the box.' });
      // A wrong sticker may also be answered from a box/sticker MISMATCH card (same pair, same item).
      const p = given || await needPending(reason === 'wrong_sticker' ? ['check', 'mismatch'] : reason === 'old_stock' ? ['blank', 'vinfix_ask'] : [ADD_REASON_NEEDS[reason]]);
      if (!p) return;

      // Old stock goes on the sticker that was scanned — no other. Everything else gets a fresh one.
      const sent = String(src.newVin || '').trim().toUpperCase();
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
      if (reason === 'sold_other') {
        // The scanned sticker stays with the sold / shipped pair it belongs to: nothing of that
        // record is touched. The pair in hand is made new, on the fresh sticker.
        oldItem = await recountItemByVin(p.vin);
        const state = stickerStateForCount(oldItem, recount.id);
        if (state !== 'sold' && state !== 'shipped') return stale(p, state);
      } else if (reason === 'wrong_sticker' || reason === 'shipped_on_shelf' || reason === 'duplicate_sticker') {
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
      if (sticker?.state === 'assigned') {
        // Two counters, one blank sticker: the other one got it. This scan is closed, so the
        // loser can scan a fresh sticker straight away (it used to wait until they tapped Cancel).
        if (reason === 'old_stock') await recountAnswerPending(p.id, 'stale');
        return send(res, 409, { stale: reason === 'old_stock', ok: false, error: `Sticker ${newVin} is already on another pair${sticker.item?.sku ? ` (${sticker.item.sku} size ${sticker.item.size || '—'})` : ''}. Take a fresh sticker.` });
      }
      if (sticker?.state === 'void')
        return send(res, 409, { ok: false, error: `Sticker ${newVin} was voided. Take a fresh sticker.` });

      const shoe = {
        sku, size, name: cleanText(s.name, 200) || null, upc: cleanUpc(s.upc) || null,
        image: /^https:\/\//.test(String(s.image || '')) ? String(s.image).slice(0, 500) : null,
        sameSkuAsOld: !!oldItem && sameSku(oldItem.sku, sku), oldVin: reason === 'not_in_system' ? p.vin : null,
      };
      const siteLabel = await inboundSiteLabel(p.site);
      if (reason === 'old_stock' && !given) {
        // A box-swap pair of this very shoe and size still wears a system number: IT takes the
        // sticker. (The scan path does this itself; this covers a shoe named by typing or by a tap.)
        const swaps = (await recountBoxSwapWaiting(sku, recount.id)).filter((x) => sizeK(x.size) === sizeK(size));
        if (swaps.length) {
          try {
            const r = await recountRestick({ recount, pending: p, candidates: swaps.map((x) => x.id), newVin, mode: 'box_swap', who, siteLabel, checkedBy: 'eye' });
            if (r) { const src = swaps.find((x) => String(x.id) === String(r.item.id)) || swaps[0];
              return send(res, 200, { ok: true, state: 'counted', vin: newVin, boxSwap: { was: r.oldVin }, note: LEFT_SHOE,
                item: pubItem({ ...src, ...r.item }), shoe: { sku: src.sku, size: src.size, name: src.name, image: src.image_url, upc: src.upc },
                counted: { site: { key: p.site, label: siteLabel }, status: r.item.status } }); }
          } catch (e) {
            if (e.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
            if (e.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
            if (e.claimed || duplicateVin(e)) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, error: `Sticker ${newVin} is already on another pair. Take a fresh sticker.` }); }
            throw e;
          }
        }
      }
      try {
        const noBox = !!D(p).nb;
        const r = await recountAddPair({ recount, pending: p, siteLabel, newVin, shoe, reason, oldItem, who, noBox });
        return send(res, 200, { ok: true, ...(given ? { state: 'added' } : {}), vin: r.vin, retired: r.retired,
          counted: { site: { key: p.site, label: siteLabel }, status: noBox ? 'no_box' : 'needs_shelf' }, ...(noBox ? { note: LEFT_SHOE } : {}),
          shoe: { sku, size, name: shoe.name, image: shoe.image, upc: shoe.upc } });
      } catch (e) {
        if (e.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
        if (e.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
        if (e.claimed) {
          await recountAnswerPending(p.id, 'stale');
          return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else is already handling that pair. Scan its sticker again.' });
        }
        // The scan still waits: a fresh sticker can be tried.
        if (duplicateVin(e)) {
          if (reason === 'old_stock') await recountAnswerPending(p.id, 'stale');
          return send(res, 409, { ok: false, stale: reason === 'old_stock', error: `Sticker ${newVin} is already on another pair. Take a fresh sticker.` });
        }
        throw e;
      }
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

      // The box that was scanned before this sticker (`upc`), or the counter said there is no
      // barcode to scan (`noBox`). A sticker on its own is refused: the order is box, then sticker.
      const upc = cleanUpc(body.upc);
      // TYPED (owner, 2026-12-23): the counter typed the style code and tapped the size - a
      // barcode that will not scan, a tongue label with none, or a barcode that does not match
      // its style code. It names the shoe like a barcode does; it is recorded as checked_by 'typed'.
      const tSku = !upc && body.typed ? cleanSku(body.typed.sku) : '';
      const tSize = tSku ? normalizeSize(cleanText(body.typed.size, 12)) : '';
      const typed = tSku && tSize ? { sku: tSku.replace(/\s+/g, '-').toUpperCase(), size: tSize, name: cleanText(body.typed.name, 200) || null,
        image: /^https:\/\//.test(String(body.typed.image || '')) ? String(body.typed.image).slice(0, 500) : null, via: 'typed' } : null;
      const noBox = body.noBox === true && !upc && !typed;
      if (!upc && !noBox && !typed) {
        await log({ result: 'refused', vin, site, note: 'sticker scanned before the box barcode' });
        return send(res, 409, { ok: false, needBox: true, error: BOX_FIRST });
      }

      // "No box" (one pair): the pair in hand has no box. It is counted as a no-box pair.
      const nb = body.noBoxPair === true;
      const item = await recountItemByVin(vin);
      const state = stickerStateForCount(item, recount.id);
      if (state === 'not_a_pair') {
        await log({ result: 'refused', vin, itemId: item.id, sku: item.sku, size: item.size, name: item.name, site, note: 'not a pair of shoes for this count' });
        return send(res, 200, { ok: true, state, item: pubItem(item) });
      }
      // What the box is. The very barcode on the pair's record needs no look-up at all.
      // ...unless the CATALOGUE says that barcode is another size number than the record (and
      // than the kids' size a GS-as-men's pair came in with): then the record is not proof of
      // itself, and the pair goes through the normal comparison - the mismatch card.
      const onRecord = !!upc && !!item?.upc && upcBare(item.upc) === upcBare(upc);
      const cat = onRecord && !typed && !STOCK_FIRST ? await readBoxOnce(upc) : null;
      const catClash = !!cat?.size && cat.via !== 'stock' && otherSizeNumber(cat.size, item.size)
        && !(item.original_size && !otherSizeNumber(cat.size, item.original_size));
      const sameUpc = onRecord && !catClash;
      const box = typed || (upc && !sameUpc ? await readBoxOnce(upc) : null);
      const product = box ? { sku: box.sku, scannedSize: box.size, name: box.name, image: box.image } : null;
      // (catClash: the code is left out, or boxCheck would call the record's own barcode a match)
      const cmp = (upc || typed) && item ? boxCheck(item, { code: catClash ? '' : upc || '', product }) : null;   // match | mismatch | unread
      const siteLabel = await inboundSiteLabel(site);
      const open = async (pState, detail) => {
        const p = await recountOpenPending({ recountId: recount.id, who, vin, state: pState, detail: detail ? J(detail) : null, site, itemId: item?.id ?? null });
        if (p) return p;
        // this person's other phone scanned in the same instant
        const other = await recountPendingFor(recount.id, who.username);
        send(res, 409, { ok: false, answerFirst: true, pending: await pendingOut(other), error: FINISH_FIRST });
        return null;
      };
      const countedOut = (it, r, extra = {}) => send(res, 200, {
        ok: true, state: 'counted', vin: it.vin, item: pubItem({ ...it, status: r.status ?? it.status, recount_site: site }),
        counted: { site: { key: site, label: siteLabel }, status: r.status ?? it.status, wasMissing: !!r.wasMissing }, ...extra,
      });

      // ── our record says SOLD or SHIPPED, and the pair is in a hand (owner, 2026-12-22: a
      //    returned pair often keeps its sticker and nobody changed the status). Orders are pulled
      //    before the count, so the counter is asked - only once the box agrees with the record. ──
      if (state === 'sold' || state === 'shipped') {
        if (cmp?.check === 'mismatch') {
          // The sticker belongs to a pair that was sold / shipped, and the box in hand is ANOTHER
          // shoe. Owner, 2026-12-23: the counter says whether this pair is an order (not counted)
          // or stays on the shelf - then this sticker is not its own and it gets a fresh one.
          const p = await open('sold_other', { was: state, box: { ...cmp.box, upc: upc || null }, nb });
          if (!p) return;
          await log({ result: 'refused', vin, itemId: item.id, sku: item.sku, size: item.size, name: item.name, upc, site,
            note: `record says ${state}, and the box does not match: sticker ${pairWords(item.sku, item.size)}, box ${pairWords(cmp.box.sku, cmp.box.size)}` });
          return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
        }
        const p = await open('returned_ask', { was: state, checked: cmp?.check === 'match' && !typed ? 'box' : 'eye', nb });
        if (!p) return;
        return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
      }

      // ── no pair wears this sticker ──
      if (state === 'gone') {
        const sticker = await checkVinStock(vin).catch(() => ({ state: 'unknown' }));
        const kind = stickerWithNoPair(sticker.state || 'unknown', ROLL_VIN_RE.test(vin));
        if (kind !== 'blank') {
          await log({ result: 'refused', vin, site, note: `no pair wears this sticker (${sticker.state || 'unknown'})` });
          const p = await open('gone', { sticker: kind, nb });
          if (!p) return;
          return send(res, 200, { ok: true, ...(await pendingOut(p, null)), ...(box ? { box: { ...box, upc } } : upc ? { box: { upc } } : {}) });
        }
        const known = !!(box?.sku && normalizeSize(box.size || ''));
        if (!known) {   // a blank sticker, and we do not know the shoe yet: the card asks for it
          const p = await open('blank', { nb });
          if (!p) return;
          return send(res, 200, { ok: true, ...(await pendingOut(p, null)), ...(box ? { box: { ...box, upc } } : upc ? { box: { upc } } : {}) });
        }
        const shoe = { sku: box.sku, size: box.size, name: box.name, image: box.image, upc };
        if (typed) {   // named by typing: shown on the card, added only by the "This is the pair" tap
          const p = await open('blank', { nb });
          if (!p) return;
          return send(res, 200, { ok: true, ...(await pendingOut(p, null)), box: shoe, typed: true });
        }

        // 1) A pair whose sticker number was SAVED WRONG (a cut-off read, or the sticker and a
        //    barcode read as one). Candidates: the stored digits start like this sticker, the
        //    rest is nothing or a barcode, and it is this very shoe and size.
        const d6 = vin.replace(/\D/g, '');
        const cands = (await recountMalformedVins()).filter((m) => {
          const md = String(m.vin).replace(/^SBM-R-/i, '');
          const fits = [6, 5, 4, 3].some((k) => md.startsWith(d6.slice(0, k)) && [0, 8, 9, 10, 11, 12, 13, 14].includes(md.length - k));
          return fits && String(m.recount_id ?? '') !== String(recount.id) && boxCheck(m, { code: upc, product }).check === 'match';
        });
        // EXACT: the stored number is this sticker followed by that pair's OWN barcode. Nothing is guessed.
        const exact = cands.filter((m) => { const md = String(m.vin).replace(/^SBM-R-/i, ''); const rest = md.slice(6);
          return md.startsWith(d6) && !!rest && !!m.upc && (rest === String(m.upc).replace(/\D/g, '') || rest === upcBare(m.upc)); });
        if (cands.length === 1 && exact.length === 1 && exact[0].status !== 'issue') {
          const p = await open('blank', { nb });
          if (!p) return;
          try {
            const r = await recountRestick({ recount, pending: p, candidates: [exact[0].id], newVin: vin, mode: 'vin_corrected', who, siteLabel, checkedBy: 'vin_corrected', noBox: nb });
            if (r) return countedOut({ ...exact[0], ...r.item }, { status: r.item.status }, { corrected: { from: r.oldVin } });
            await recountAnswerPending(p.id, 'stale');
            return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
          } catch (e) {
            await recountAnswerPending(p.id, 'stale').catch(() => {});
            if (e.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
            if (e.claimed || duplicateVin(e)) return send(res, 409, { ok: false, stale: true, error: `Sticker ${vin} is already on another pair. Take a fresh sticker.` });
            if (e.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
            throw e;
          }
        }
        if (cands.length) {
          const p = await open('vinfix_ask', { nb, box: shoe, cands: cands.slice(0, 3).map((m) => ({ id: Number(m.id), vin: m.vin, sku: m.sku, size: m.size, name: m.name, image: m.image_url })) });
          if (!p) return;
          return send(res, 200, { ok: true, ...(await pendingOut(p, null)) });
        }

        // 2) A BOX-SWAP pair of this shoe and size still wears a system number: it takes this
        //    sticker (and stays a box-swap pair) - never a second record for the same pair.
        const swaps = (await recountBoxSwapWaiting(box.sku, recount.id)).filter((x) => sizeK(x.size) === sizeK(box.size));
        const p = await open('blank', { nb });
        if (!p) return;
        if (swaps.length) {
          try {
            const r = await recountRestick({ recount, pending: p, candidates: swaps.map((x) => x.id), newVin: vin, mode: 'box_swap', who, siteLabel, checkedBy: 'box' });
            if (r) { const src = swaps.find((x) => String(x.id) === String(r.item.id)) || swaps[0];
              return countedOut({ ...src, ...r.item }, { status: r.item.status }, { boxSwap: { was: r.oldVin }, note: LEFT_SHOE }); }
          } catch (e) {
            if (e.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
            if (e.claimed || duplicateVin(e)) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, error: `Sticker ${vin} is already on another pair. Take a fresh sticker.` }); }
            if (e.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
            throw e;
          }
        }
        // 3) A pair with no sticker: added and counted on this sticker, at once. A second blank
        //    sticker on the same barcode is NOT asked about any more (floor, 2026-12-31: a shelf
        //    holds many pairs of one shoe, so it asked on every pair and never caught anything;
        //    the same STICKER scanned twice is already answered by "already counted").
        return addPair({ reason: 'old_stock', shoe, newVin: vin }, p);
      }

      // ── already counted in this count: the card also shows the box, when it is another shoe ──
      if (state === 'already') {
        const p = await open('already', { nb, box: cmp && cmp.check !== 'match' && cmp.box?.sku ? { ...cmp.box, upc } : null });
        if (!p) return;
        return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
      }

      // ── a pair we hold, not counted yet ──
      if (cmp?.check === 'mismatch') {
        const p = await open('mismatch', { ...cmp.box, upc, nb });
        if (!p) return;
        await log({ result: 'refused', vin, itemId: item.id, sku: item.sku, size: item.size, name: item.name, upc, site,
          note: `box and sticker do not match: sticker ${pairWords(item.sku, item.size)}, box ${pairWords(cmp.box.sku, cmp.box.size)}` });
        return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
      }
      // A TYPED style code never counts a pair by itself (a typo or a wrong size tap would count
      // the wrong pair): a typed match still goes to the eye-check card. Only a barcode is proof.
      const checked = cmp?.check === 'match' && !typed ? 'box' : 'eye';
      const why = checked === 'box' ? null : typed ? 'typed' : cmp ? 'barcode_unknown' : 'no_barcode';
      // The very barcode on this record - but our OWN pairs are saved as different shoes under
      // it (164 such barcodes, 2026-12): the counter says which one the box label shows.
      if (sameUpc && item.status !== 'issue') {
        const variants = await recountUpcVariants(upc).catch(() => []);
        if (variants.length > 1) {
          const p = await open('conflict', { upc, nb, variants: variants.map((v) => ({ sku: v.sku, size: v.size, name: v.name, image: v.image, gender: v.gender, pairs: v.pairs })) });
          if (!p) return;
          return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
        }
      }
      // Held for an open issue: the counter decides (verified / set aside / cancel).
      if (item.status === 'issue') {
        const p = await open('issue_ask', { checked, why, nb, rel: await recountIssueReleasable(item.id) });
        if (!p) return;
        return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
      }
      // Waiting for a box swap: never assumed. The counter says whether the pair has its box now.
      if (item.status === 'box_swap') {
        const p = await open('swap_ask', { checked, why, nb });
        if (!p) return;
        return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
      }
      // A KIDS' (GS) pair that was received AS MEN'S (items.original_sku/size hold the box's own
      // code and size). Owner, 2026-12-22: at the count the counter is told and can convert the
      // record back to the kids' code - by a tap, never silently (the men's listing was deliberate).
      if (checked === 'box' && String(item.original_sku || '').trim()) {   // (not for a typed code: the box barcode is the proof here)
        const p = await open('gs_ask', { upc, nb, gs: { sku: item.original_sku, size: item.original_size || item.size } });
        if (!p) return;
        return send(res, 200, { ok: true, ...(await pendingOut(p, item)) });
      }
      const p = await open('check', { why, nb });
      if (!p) return;
      // THE BOX AND THE STICKER AGREE: counted, with no tap.
      if (checked === 'box') {
        const r = await recountCountItem({ recount, item, pending: p, siteLabel, checkedBy: 'box', who, noBox: nb });
        if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
        if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else just counted that pair.' }); }
        // The barcode the pair was just seen with fills a blank one on its record (never replaces one).
        if (upc && !String(item.upc || '').trim()) await setItemUpc(item.id, upc).catch(() => {});
        return countedOut(item, r, { checked: 'box', ...(nb ? { note: LEFT_SHOE } : {}) });
      }
      // No barcode, or one nobody knows: the counter checks by eye.
      return send(res, 200, { ok: true, ...(await pendingOut(p, item)), ...(box ? { box: { ...box, upc } } : upc ? { box: { upc } } : {}) });
    }

    // ── "Same shoe, same size": a person checked the pair against the card ──
    if (action === 'count') {
      const p = await needPending(['check', 'issue_ask', 'gs_ask', 'swap_ask']);
      if (!p) return;
      const item = await recountItemByVin(p.vin);
      const state = stickerStateForCount(item, recount.id);
      if (state !== 'check') return stale(p, state);
      const siteLabel = await inboundSiteLabel(p.site);
      const d = D(p);
      // What the counter confirmed about a held pair / a box-swap pair (the two buttons).
      const release = p.state === 'issue_ask' && body.issueGone === true ? 'issue_gone' : p.state === 'swap_ask' && body.swapDone === true ? 'swap_done' : null;
      // A finished box swap is only taken when a BARCODE proved the box (agreed with Codex).
      if (release === 'swap_done' && d.checked !== 'box')
        return send(res, 409, { ok: false, error: 'Scan the barcode on its box to confirm a finished box swap. Without it, the pair can only be counted as still waiting.' });
      const r = await recountCountItem({ recount, item, pending: p, siteLabel, who, noBox: !!d.nb, release,
        checkedBy: ['issue_ask', 'swap_ask'].includes(p.state) ? (d.checked || 'eye') : p.state === 'gs_ask' ? 'box' : 'eye',
        note: p.state === 'issue_ask' ? (release ? 'held for an issue: the counter confirmed the issue is gone — released for listing' : 'held for an issue: the issue is still there — counted, not for listing yet')
          : p.state === 'swap_ask' ? (release ? 'box swap confirmed done — the pair has its box, released for listing' : 'still waiting for its box swap — counted, not for listing yet')
          : p.state === 'gs_ask' ? 'kids (GS) box, kept as men\'s' : null });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.held) return send(res, 409, { ok: false, error: 'This pair is marked not sellable, or its case is not only about this pair. It stays on hold. Tap “The issue is still there. Count the pair.”, or set the pair aside.' });
      if (r.stale) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN }); }
      if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else just counted that pair.' }); }
      return send(res, 200, {
        ok: true, item: pubItem({ ...item, status: r.status, recount_site: p.site }), release,
        counted: { site: { key: p.site, label: siteLabel }, status: r.status, wasMissing: !!r.wasMissing },
      });
    }

    // ── "Yes, it is back in stock": the record said Sold / Shipped, the pair stays on the shelf ──
    if (action === 'returned') {
      const p = await needPending(['returned_ask']);
      if (!p) return;
      const d = D(p);
      const item = await recountItemByVin(p.vin);
      if (!item || item.status !== d.was) return stale(p, stickerStateForCount(item, recount.id));
      const siteLabel = await inboundSiteLabel(p.site);
      const r = await recountCountItem({ recount, item, pending: p, siteLabel, who, returned: true, noBox: !!d.nb, checkedBy: d.checked || 'eye',
        note: `record said ${d.was}; the pair is on the shelf: counted as returned` });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN }); }
      return send(res, 200, { ok: true, state: 'counted', returned: d.was, vin: p.vin, item: pubItem({ ...item, status: r.status, recount_site: p.site }),
        counted: { site: { key: p.site, label: siteLabel }, status: r.status } });
    }

    // ── a pair held for an issue is SET ASIDE: decided later, and Close waits for it ──
    if (action === 'aside') {
      const p = await needPending(['issue_ask']);
      if (!p) return;
      const item = await recountItemByVin(p.vin);
      if (stickerStateForCount(item, recount.id) !== 'check') return stale(p, stickerStateForCount(item, recount.id));
      const r = await recountSetAside({ recount, pending: p, item, who, note: 'held for an issue: set aside, to verify before the count closes' });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.stale) { await recountAnswerPending(p.id, 'stale').catch(() => {}); return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN }); }
      return send(res, 200, { ok: true, state: 'set_aside', vin: p.vin, item: pubItem(item) });
    }
    // ── …and decided: "Count it" (verified) or "Not counted" ──
    if (action === 'aside_resolve') {
      const decision = body.decision === 'count' ? 'count' : body.decision === 'dismiss' ? 'dismiss' : null;
      const scanId = Number(body.scanId);
      if (!decision || !Number.isInteger(scanId)) return send(res, 400, { ok: false, error: 'Pick Count it or Not counted.' });
      const r = await recountResolveAside({ recount, scanId, decision, who });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.gone) return send(res, 409, { ok: false, error: decision === 'count' ? 'That pair cannot be counted any more: somebody already decided it, or it was sold or shipped since. If it is still on the list, tap Not counted.' : 'Somebody already decided that pair.' });
      return send(res, 200, { ok: true, decision, vin: r.vin });
    }

    // ── "Convert to kids' (GS)": the record takes the box's own code and size back ──
    if (action === 'gs_convert') {
      const p = await needPending(['gs_ask']);
      if (!p) return;
      const d = D(p); const gs = d.gs || {};
      const item = await recountItemByVin(p.vin);
      const state = stickerStateForCount(item, recount.id);
      if (state !== 'check' || !String(item.original_sku || '').trim()) return stale(p, state);
      const by = who.userName || who.username || '';
      // The kids' name and picture, when the barcode is known to the catalogue (never required).
      const cat = d.upc ? await readBoxOnce(d.upc).catch(() => null) : null;
      const known = cat && skuK(cat.sku) === skuK(gs.sku) ? cat : null;
      let fixed;
      try { fixed = await applyBoxFix(item, { sku: gs.sku, size: gs.size, upc: d.upc, product: { name: known?.name || null, image: known?.image || null } }, by); }
      catch (e) { if (e.refusal) return send(res, 409, { ok: false, error: e.refusal }); throw e; }
      await clearOriginalShoe(item.id);
      const fresh = await recountItemByVin(p.vin);
      const siteLabel = await inboundSiteLabel(p.site);
      const note = `converted back to kids' (GS) from the box: was ${pairWords(item.sku, item.size)}, now ${pairWords(fresh.sku, fresh.size)}${fixed?.listed ? ' — it was listed under the men\'s code' : ''}`;
      const r = await recountCountItem({ recount, item: fresh, pending: p, siteLabel, who, noBox: !!d.nb, checkedBy: 'box_fixed', note });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.stale) { await recountAnswerPending(p.id, 'stale').catch(() => {}); return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN }); }
      if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else just counted that pair.' }); }
      return send(res, 200, { ok: true, state: 'counted', checked: 'box_fixed', fixed: fixed || null, vin: p.vin,
        item: pubItem({ ...fresh, status: r.status, recount_site: p.site }), counted: { site: { key: p.site, label: siteLabel }, status: r.status } });
    }

    // ── one barcode, saved as different shoes: the counter tapped the one the box label shows ──
    if (action === 'conflict_pick') {
      const p = await needPending(['conflict']);
      if (!p) return;
      const d = D(p); const v = (d.variants || [])[Number(body.index)];
      if (!v) return send(res, 400, { ok: false, error: 'Tap the shoe printed on the box label.' });
      const item = await recountItemByVin(p.vin);
      const state = stickerStateForCount(item, recount.id);
      if (state !== 'check') return stale(p, state);
      const siteLabel = await inboundSiteLabel(p.site);
      const same = sameShoe(v, item) || (item.original_sku && sameShoe(v, { sku: item.original_sku, size: item.original_size || item.size }));
      let fixed = null; let fresh = item;
      if (!same) {
        if (item.status === 'issue') return send(res, 409, { ok: false, error: HELD });
        try { fixed = await applyBoxFix(item, { sku: v.sku, size: v.size, upc: d.upc, product: { name: v.name, image: v.image, gender: v.gender } }, who.userName || who.username || ''); }
        catch (e) { if (e.refusal) return send(res, 409, { ok: false, error: e.refusal }); throw e; }
        fresh = await recountItemByVin(p.vin);
      }
      const note = fixed ? `record fixed from the box label: was ${pairWords(fixed.sku_from, fixed.size_from)}, now ${pairWords(fixed.sku_to, fixed.size_to)}${fixed.cost_check ? ' — different shoe, check its cost' : ''}` : 'barcode saved as two shoes: the box label is this pair\'s record';
      const r = await recountCountItem({ recount, item: fresh, pending: p, siteLabel, who, noBox: !!d.nb, checkedBy: fixed ? 'box_fixed' : 'box_conflict_same', note });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.stale) { await recountAnswerPending(p.id, 'stale').catch(() => {}); return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN }); }
      if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else just counted that pair.' }); }
      return send(res, 200, { ok: true, state: 'counted', checked: fixed ? 'box_fixed' : 'box', fixed: fixed || null, vin: p.vin,
        item: pubItem({ ...fresh, status: r.status, recount_site: p.site }), counted: { site: { key: p.site, label: siteLabel }, status: r.status } });
    }

    // ── "Yes, it is that pair": a sticker number saved wrong is corrected, confirmed by a person ──
    // ── "Wrong size?" on a pair that is ALREADY counted (My last scans). The box barcode is
    //    looked up in our own records, so a pair received under the wrong size agrees with
    //    itself and is counted with no question. The counter reads the size on the box label
    //    and types it; the pair stays counted, under the same sticker. ──
    if (action === 'size_fix') {
      const vin = String(body.vin || '').trim().toUpperCase();
      // The admin's card says which count its list was read from: a save that was typed against a
      // count that is over is never applied to the NEXT count's record of the same pair.
      if (body.recountId != null && Number(body.recountId) !== Number(recount.id))
        return send(res, 409, { ok: false, noCount: true, error: 'The count this list was read from is over, and another count is open now. Open the page again.' });
      const it = vin ? await recountItemByVin(vin) : null;
      if (!it) return send(res, 404, { ok: false, error: 'That pair is not in the system.' });
      if (Number(it.recount_id) !== Number(recount.id))
        return send(res, 409, { ok: false, error: 'That pair is not counted in this count. Scan its box and its sticker first.' });
      const size = normalizeSize(body.size);
      if (!size) return send(res, 400, { ok: false, error: 'Type the size that is printed on the box label. For example: 9, 10.5, 12, 5Y.' });
      if (size === (normalizeSize(it.size) || String(it.size || '').trim()))
        return send(res, 400, { ok: false, error: `This pair is already saved as size ${size}.` });
      const by = who.userName || who.username || '';
      const admin = isPrivileged(user.role);
      // `from` (the admin's card): the size its list showed. A record that changed since is not overwritten.
      const expect = body.from === undefined || body.from === null ? null : String(body.from);
      const expectRev = body.rev === undefined || body.rev === null ? null : String(body.rev);
      const r = await recountSizeFixed({ recountId: recount.id, itemId: it.id, to: size, by, admin, expect, expectRev });
      if (r.changed !== undefined) return send(res, 409, { ok: false, changed: true, error: `Our record of this pair says ${r.changed ? `size ${r.changed}` : 'no size'} now, and it was changed after this list was read. Nothing was saved. Check the pair in the list, which was read again.` });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.notCounted) return send(res, 409, { ok: false, error: 'That pair is not counted in this count. Scan its box and its sticker first.' });
      if (r.same) return send(res, 400, { ok: false, error: `This pair is already saved as size ${size}.` });
      if (r.refused) return send(res, 409, { ok: false, error: admin ? `Our record says this pair is ${r.refused}, so its size cannot be changed in the count. Correct it on the Inventory page.` : SIZE_FIX_REFUSED[r.refused] || 'The size of this pair cannot be changed here. Tell an admin.' });
      return send(res, 200, { ok: true, state: 'size_fixed', vin, sku: it.sku, name: it.name, from: r.from, to: r.to, listed: r.listed });
    }

    // ── "Wrong shoe?" on a pair that is ALREADY counted (My last scans; floor, 2026-12-31). A pair
    //    added on a blank sticker under the style code of a wrong box label could not be put right
    //    by the counter. The counter types the style code of the shoe that is in the box, the page
    //    looks it up and shows it, and the counter confirms. The pair stays counted, under the
    //    same sticker. Only a style code the catalogue knows is taken (the page sends its name). ──
    if (action === 'shoe_fix') {
      const vin = String(body.vin || '').trim().toUpperCase();
      // The admin's card (Progress → Correct a counter's pairs) says which count its list was read from.
      if (body.recountId != null && Number(body.recountId) !== Number(recount.id))
        return send(res, 409, { ok: false, noCount: true, error: 'The count this list was read from is over, and another count is open now. Open the page again.' });
      const it = vin ? await recountItemByVin(vin) : null;
      if (!it) return send(res, 404, { ok: false, error: 'That pair is not in the system.' });
      if (Number(it.recount_id) !== Number(recount.id))
        return send(res, 409, { ok: false, error: 'That pair is not counted in this count. Scan its box and its sticker first.' });
      const sku = cleanSku(body.sku) ? cleanSku(body.sku).replace(/\s+/g, '-').toUpperCase() : '';
      const name = cleanText(body.name, 200);
      if (!sku || !name) return send(res, 400, { ok: false, error: 'Type the style code of the shoe, and press “Find the shoe” first.' });
      if (sameSku(it.sku, sku)) return send(res, 400, { ok: false, error: `This pair is already saved as ${it.sku}.` });
      const image = /^https:\/\//.test(String(body.image || '')) ? String(body.image).slice(0, 500) : null;
      const gender = cleanText(body.gender, 20) || null; const colorway = cleanText(body.colorway, 120) || null;
      const by = who.userName || who.username || '';
      // `from`: the style code the counter's line showed when the form was opened.
      const expect = body.from === undefined || body.from === null ? null : String(body.from);
      const expectRev = body.rev === undefined || body.rev === null ? null : String(body.rev);
      // An admin's save from the admin card carries all three guards (count, code, edit stamp).
      // Only such a save may correct a pair held for an issue; any other save is a counter's.
      const admin = isPrivileged(user.role) && body.recountId != null && expect != null && expectRev != null;
      const r = await recountShoeFixed({ recountId: recount.id, itemId: it.id, sku, name, image, gender, colorway, by, expect, expectRev, admin });
      if (r.changed !== undefined) return send(res, 409, { ok: false, changed: true, error: `Our record of this pair says ${r.changed || 'no style code'} now, or it was changed after your list was read. Nothing was saved. Look at the pair in the list, which was read again.` });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.notCounted) return send(res, 409, { ok: false, error: 'That pair is not counted in this count. Scan its box and its sticker first.' });
      if (r.same) return send(res, 400, { ok: false, error: `This pair is already saved as ${sku}.` });
      if (r.refused === 'pre_sold' && admin) return send(res, 409, { ok: false, error: 'This pair was sold before it arrived, and its style code ties it to its pre-sell listing. Its shoe cannot be changed in the count. Correct it on the Inventory page, and check its pre-sell listing.' });
      if (r.refused && admin) return send(res, 409, { ok: false, error: `Our record says this pair is ${r.refused}, so its shoe cannot be changed in the count. Correct it on the Inventory page.` });
      if (r.refused) return send(res, 409, { ok: false, error: (SIZE_FIX_REFUSED[r.refused] || 'The size of this pair cannot be changed here. Tell an admin.').replace(/(its|The) size/, (m, w) => `${w} shoe`) });
      return send(res, 200, { ok: true, state: 'shoe_fixed', vin, size: it.size, from: r.from, fromName: r.fromName, to: r.to, name, listed: r.listed });
    }

    if (action === 'vinfix') {
      const p = await needPending(['vinfix_ask']);
      if (!p) return;
      const d = D(p); const c = (d.cands || []).find((x) => Number(x.id) === Number(body.itemId));
      if (!c) return send(res, 400, { ok: false, error: 'Tap the pair it is, or “No — add it as a new pair”.' });
      const siteLabel = await inboundSiteLabel(p.site);
      try {
        const r = await recountRestick({ recount, pending: p, candidates: [c.id], newVin: p.vin, mode: 'vin_corrected', who, siteLabel, checkedBy: 'vin_confirmed', noBox: !!d.nb });
        if (!r) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, error: 'Somebody else is handling that pair. Scan it again.' }); }
        return send(res, 200, { ok: true, state: 'counted', corrected: { from: r.oldVin }, vin: p.vin,
          item: pubItem({ ...c, image_url: c.image, ...r.item }), counted: { site: { key: p.site, label: siteLabel }, status: r.item.status } });
      } catch (e) {
        if (e.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
        if (e.stale) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
        if (e.claimed || duplicateVin(e)) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, error: `Sticker ${p.vin} is already on another pair. Take a fresh sticker.` }); }
        throw e;
      }
    }

    // ── the box and the sticker disagreed, and the counter says the BOX is right: the record
    //    takes the box's shoe and size (the same fix Rescale Stock makes), the sticker stays on
    //    the pair, and the pair is counted. ──
    if (action === 'fix') {
      const p = await needPending(['mismatch']);
      if (!p) return;
      const item = await recountItemByVin(p.vin);
      const state = stickerStateForCount(item, recount.id);
      if (state !== 'check') return stale(p, state);
      if (item.status === 'issue') return send(res, 409, { ok: false, error: 'This pair is held for an open issue. Set it aside and tell Alex or Karon.' });
      let b = null; try { b = JSON.parse(p.detail || 'null'); } catch { /* handled below */ }
      if (!b?.sku) return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN });
      const by = who.userName || who.username || '';
      let fixed;
      try {
        fixed = await applyBoxFix(item, { sku: b.sku, size: b.size, upc: b.upc, product: { name: b.name, image: b.image, gender: b.gender, colorway: b.colorway } }, by);
      } catch (e) {
        if (e.refusal) return send(res, 409, { ok: false, error: e.refusal });
        throw e;
      }
      if (/^\d{8,14}$/.test(String(b.upc || ''))) await setItemUpc(item.id, b.upc).catch(() => {});
      const fresh = await recountItemByVin(p.vin);
      const siteLabel = await inboundSiteLabel(p.site);
      const note = fixed ? `record fixed from the box: was ${pairWords(fixed.sku_from, fixed.size_from)}, now ${pairWords(fixed.sku_to, fixed.size_to)}${fixed.cost_check ? ' — different shoe, check its cost' : ''}` : 'box confirmed';
      const r = await recountCountItem({ recount, item: fresh, pending: p, siteLabel, checkedBy: 'box_fixed', who, note, noBox: !!b.nb });
      if (r.closed) return send(res, 409, { ok: false, noCount: true, error: CLOSED });
      if (r.stale) { await recountAnswerPending(p.id, 'stale').catch(() => {}); return send(res, 409, { ok: false, stale: true, error: SCAN_AGAIN }); }
      if (!r.counted) { await recountAnswerPending(p.id, 'stale'); return send(res, 409, { ok: false, stale: true, state: 'already', error: 'Somebody else just counted that pair.' }); }
      return send(res, 200, {
        ok: true, state: 'counted', checked: 'box_fixed', vin: p.vin, fixed: fixed || null,
        item: pubItem({ ...fresh, status: r.status ?? statusAfterCount(fresh), recount_site: p.site }),
        counted: { site: { key: p.site, label: siteLabel }, status: r.status, wasMissing: !!r.wasMissing },
      });
    }

    // ── the card was closed without an answer: nothing is counted, and that is on record ──
    if (action === 'skip') {
      const p = await needPending(['check', 'mismatch', 'blank', 'already', 'shipped', 'gone', 'returned_ask', 'issue_ask', 'conflict', 'vinfix_ask', 'gs_ask', 'swap_ask', 'sold_other']);
      if (!p) return;
      // (A mismatch was written down when it was found; "Scan again" adds nothing to the list.)
      if (await recountAnswerPending(p.id, 'skipped') && p.state !== 'already' && p.state !== 'mismatch') {
        const item = ['blank', 'gone', 'vinfix_ask'].includes(p.state) ? null : await recountItemByVin(p.vin);
        const SKIP_NOTE = {
          check: 'sticker scanned, then cancelled without an answer',
          gs_ask: "kids' (GS) box, saved as men's: cancelled without an answer",
          returned_ask: `record says ${D(p).was || 'sold'}: left where it is, not counted`,
          issue_ask: 'held for an issue: cancelled, not counted (the pair is taken off the shelf)',
          swap_ask: 'waiting for a box swap: cancelled without an answer, not counted',
          sold_other: `record says ${D(p).was || 'sold'} and the box is another shoe: it is an order — not counted, given to Alex or Karon`,
          conflict: 'barcode saved as two shoes: cancelled without an answer',
        };
        await log({ result: 'refused', vin: p.vin, itemId: item?.id ?? null, sku: item?.sku, size: item?.size, name: item?.name, site: p.site,
          note: SKIP_NOTE[p.state] || 'sticker scanned, then cancelled before the pair was added' });
      }
      return send(res, 200, { ok: true });
    }

    // ── a box was scanned: which shoe is it. Only AFTER a sticker. ──
    if (action === 'box') {
      const upc = cleanUpc(body.upc);
      if (!upc) return send(res, 400, { ok: false, error: 'That is not a box barcode.' });
      if (!body.token) {
        // THE FIRST SCAN OF A PAIR. Nothing is written: the screen holds the box and sends its
        // barcode with the sticker scan that follows. A card still waiting comes first.
        const waiting = await recountPendingFor(recount.id, who.username);
        if (waiting) return send(res, 409, { ok: false, answerFirst: true, pending: await pendingOut(waiting), error: ANSWER_FIRST });
        if (body.holding) {   // a second box while one is held: never guessed, never swapped
          await log({ result: 'refused', upc, site: await cleanInboundSite(body.site), note: 'a second box barcode scanned before the sticker of the first' });
          return send(res, 409, { ok: false, holdingBox: true, error: STICKER_NEXT });
        }
        return send(res, 200, { ok: true, held: true, upc, box: await readBoxOnce(upc) });
      }
      const p = await needPending(['check', 'mismatch', 'blank', 'already', 'shipped', 'gone', 'vinfix_ask', 'sold_other']);
      if (!p) return;
      return send(res, 200, { ok: true, box: await readBoxOnce(upc) });
    }

    // ── a pair is made: old stock on a blank sticker, or a pair that gets a new sticker ──
    if (action === 'add') return addPair(body);

    return send(res, 400, { ok: false, error: 'Unknown scan.' });
  } catch (e) {
    console.error('[recount/scan]', e.message);
    return send(res, 500, { ok: false, error: 'That scan did not go through — scan it again.' });
  }
}
