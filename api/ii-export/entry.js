// GET  /api/ii-export/entry                 -> { ok, rows, claims, me, markup, claimMinutes, at }
// GET  /api/ii-export/entry?light=1&since=  -> { ok, claims, marks, at }     (what changed, small)
// GET  /api/ii-export/entry?history=CODE    -> { ok, events }                (a shoe's History)
// POST /api/ii-export/entry { action, code, ids?, entry? }
//
// Entering the inventory in Intelligent Inventory BY HAND (docs/context/ii-export.md). II's bulk
// upload does not fill its meta fields, so after the recount the team types every shoe into II.
// This is the worklist: a person TAKES a row (one style code, the pairs on the row at that
// moment), nobody else can enter that shoe meanwhile, today's price for every size is pulled
// from the pricing rule at that moment, and when the row is in II its pairs are MARKED.
//
// A row is THE PAIRS THAT WERE TAKEN. Pairs of the same shoe that arrive later are a new row,
// never added to the one being worked on or to one already done (owner, 2026-12-29).
//
//   take     lock the row for this person (one row a person; 409 when someone is on that shoe)
//   price    pull today's price for each size of the row (the 8-step pricing rule,
//            api/_lib/pricing.js) and keep it on the claim. Nothing is written to the pairs.
//   beat     "I am still here" (the page sends it every minute; a claim not kept alive for
//            II_CLAIM_MINUTES is free again)
//   release  give the row back, nothing marked (an admin can release anybody's)
//   done     mark the pairs in `ids` (of this row, still to enter) and give the row back
//   undo     take the mark off the pairs of one done row (`entry`): they go back to "To do"
// Every one of these but price and beat is written to ii_entry_log (the row's History).
//
// PH team + admin (warehouse and suppliers: 403). The rows carry cost, as New Inventory's
// "Export for II" already does for the PH team.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import {
  listIiExportItems, dbConfigured, II_CLAIM_MINUTES,
  iiEntryClaims, iiEntryMarksSince, iiEntryMarkedItems, iiEntryHistory, iiEntryTake, iiEntryBeat, iiEntrySetPrices, iiEntryRelease, iiEntryDone, iiEntryUnmark,
} from '../_lib/db.js';
import { giForSkuSizes } from '../_lib/intake.js';
import { isShoeSize, iiShoeKey, iiStyleId, iiPriceSize, iiUnitPrice, iiSize, DEFAULT_MARKUP } from '../../src/lib/iiExport.js';

const MAX_SIZES = 60;
const isAdmin = (u) => u.role === 'admin' || u.role === 'superadmin';
const nameOf = (u) => u.userName || u.name || u.username;
const claimOut = (c) => (c ? { id: Number(c.id), code: c.code, holder: c.holder, username: c.username, name: c.user_name || c.username, ids: (c.item_ids || []).map(Number), claimedAt: c.claimed_at, prices: c.prices || null, pricedAt: c.priced_at } : null);
// "8 × 2, 9 × 1" - what a row held, for its History.
const sizesNote = (rows) => {
  const m = new Map();
  for (const r of rows) { const z = iiSize(r.size, 'ours', { gender: r.gender, name: r.name }) || String(r.size || ''); m.set(z, (m.get(z) || 0) + 1); }
  return `Sizes: ${[...m].map(([z, n]) => `${z} × ${n}`).join(', ')}.`.slice(0, 400);
};

// Everything to enter, plus every pair already marked even when it has since left the list
// (sold after the relist): a done row keeps all the pairs it was done with.
async function allRows() {
  const [{ rows }, marked] = await Promise.all([listIiExportItems(), iiEntryMarkedItems()]);
  const have = new Set(rows.map((r) => String(r.id)));
  // `gone` = marked, and no longer ours to list (sold, shipped, held …): kept on its done row only.
  return [...rows, ...marked.filter((m) => !have.has(String(m.id))).map((m) => ({ ...m, gone: true }))];
}
/** The pairs of one shoe: those in the list now, and those already marked. */
async function shoeRows(code) {
  const rows = await allRows();
  return rows.filter((r) => isShoeSize(r.size, { gender: r.gender, name: r.name }) && iiShoeKey(r) === code);
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['ph_team']);     // admin auto-allowed
  if (!user) return;
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  // A holder is the account + the browser (the page's own id, kept in that browser): the env
  // `admin` login is shared, and two people on it must not be one holder.
  const deviceOf = (v) => (/^[A-Za-z0-9-]{8,64}$/.test(String(v || '')) ? String(v) : '');
  let device = req.method === 'GET' ? deviceOf(new URL(req.url, 'http://x').searchParams.get('device')) : '';
  const holderOf = () => (device ? `${user.username}|${device}` : user.username);
  try {
    if (req.method === 'GET') {
      const url = new URL(req.url, 'http://x');
      if (url.searchParams.get('history')) {
        if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
        return send(res, 200, { ok: true, events: await iiEntryHistory(String(url.searchParams.get('history')).trim().toUpperCase().slice(0, 80)) });
      }
      if (url.searchParams.get('light')) {
        if (!rateLimit(req, { windowMs: 60_000, max: 120 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
        const since = url.searchParams.get('since');
        const ok = since && !Number.isNaN(new Date(since).getTime());
        const [claims, marks] = await Promise.all([iiEntryClaims(), ok ? iiEntryMarksSince(since) : []]);
        return send(res, 200, { ok: true, claims: claims.map(claimOut), marks, at: new Date().toISOString() });
      }
      if (!rateLimit(req, { windowMs: 60_000, max: 20 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
      const at = new Date().toISOString();
      const [rows, claims] = await Promise.all([allRows(), iiEntryClaims()]);
      return send(res, 200, { ok: true, rows, claims: claims.map(claimOut), me: { holder: holderOf(), username: user.username, name: nameOf(user), admin: isAdmin(user) }, markup: DEFAULT_MARKUP, claimMinutes: II_CLAIM_MINUTES, at });
    }

    if (!rateLimit(req, { windowMs: 60_000, max: 120 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded. Wait a minute, then carry on.' });
    const body = await getJsonBody(req);
    const action = String(body.action || '');
    device = deviceOf(body.device);
    const holder = holderOf();
    const who = { holder, username: user.username, userName: nameOf(user) };
    const code = String(body.code || '').trim().toUpperCase();
    if (action === 'beat') return send(res, 200, { ok: true, claim: claimOut(await iiEntryBeat(holder)) });
    if (!code || code.length > 80) return send(res, 400, { ok: false, error: 'Which shoe? The request did not say.' });

    if (action === 'take') {
      const rows = await shoeRows(code);
      const todo = rows.filter((r) => !r.ii_entered_at);
      if (!todo.length) return send(res, 409, { ok: false, gone: true, error: 'This row has no pairs left to enter. Someone has finished it, or its pairs are no longer in stock.' });
      const r = await iiEntryTake({ code, ...who, itemIds: todo.map((x) => Number(x.id)), note: sizesNote(todo) });
      if (r.heldBy) return send(res, 409, { ok: false, heldBy: claimOut(r.heldBy), error: `${r.heldBy.user_name || r.heldBy.username} is entering this shoe right now. You can take this row after they finish.` });
      if (r.mineOther) return send(res, 409, { ok: false, mineOther: claimOut(r.mineOther), error: 'You are still working on another row. Finish it or give it back first.' });
      if (!r.claim) return send(res, 409, { ok: false, error: 'The row could not be taken just now. Try again.' });
      return send(res, 200, { ok: true, claim: claimOut(r.claim), rows });
    }

    if (action === 'price') {
      const held = await iiEntryBeat(holder);
      if (!held || held.code !== code) return send(res, 409, { ok: false, lost: true, error: 'You are not holding this row any more. Take it again.' });
      const mine = new Set((held.item_ids || []).map(String));
      const all = await shoeRows(code);
      const rows = all.filter((r) => !r.ii_entered_at && mine.has(String(r.id)));
      const sku = rows.map(iiStyleId).find(Boolean) || '';
      const sizes = [...new Set(rows.map(iiPriceSize).filter(Boolean))].slice(0, MAX_SIZES);
      const prices = {}; let configured = true;
      if (sku && sizes.length) {
        // All the sizes in one go, then each size that came back empty once more by itself: the
        // helper skips a size whose lookup failed exactly as it skips one with no price.
        let r = await giForSkuSizes(sku, sizes);
        configured = r.configured;
        const got = new Map(r.results.map((x) => [String(x.size), x]));
        for (const size of sizes) {
          if (!configured) break;
          let hit = got.get(size);
          if (!hit) { r = await giForSkuSizes(sku, [size]); hit = r.results[0]; }
          prices[size] = hit ? { value: Number(hit.global_indicator), basis: hit.basis || null } : { value: null, basis: null };
        }
      }
      if (!configured) return send(res, 200, { ok: true, configured: false, claim: claimOut(held), rows: all });
      const claim = await iiEntrySetPrices(held.id, holder, prices);
      if (!claim) return send(res, 409, { ok: false, lost: true, error: 'You are not holding this row any more. Take it again.' });
      return send(res, 200, { ok: true, configured: true, claim: claimOut(claim), rows: all });
    }

    if (action === 'release') {
      // An admin frees anybody's row from the list; "give my row back" (`mine`) is only ever the caller's own.
      const byAdmin = isAdmin(user) && !body.mine;
      const claimId = Number(body.claim);
      // An admin releases THE hold they saw (its number), never whatever hold the shoe has by now.
      if (byAdmin && !(Number.isInteger(claimId) && claimId > 0)) return send(res, 400, { ok: false, error: 'Which hold? The request did not say. Read the list again.' });
      const freed = await iiEntryRelease(code, byAdmin ? null : holder, who, byAdmin ? claimId : null);
      return send(res, 200, { ok: true, freed });
    }

    if (action === 'done') {
      const want = new Set((Array.isArray(body.ids) ? body.ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0));
      if (!want.size) return send(res, 400, { ok: false, error: 'Tick at least one size that you entered in II.' });
      const held = (await iiEntryClaims()).find((c) => c.code === code && c.holder === holder);
      if (!held) return send(res, 409, { ok: false, lost: true, error: 'You are not holding this row any more, so nothing was marked. Take it again.' });
      const mine = new Set((held.item_ids || []).map(String));
      const rows = (await shoeRows(code)).filter((r) => !r.ii_entered_at && want.has(Number(r.id)) && mine.has(String(r.id)));
      const marks = rows.map((r) => ({ id: Number(r.id), price: iiUnitPrice(held.prices?.[iiPriceSize(r)]?.value, DEFAULT_MARKUP) }));
      // Nothing of what was sent is on this row (pairs that came in later are another row): the row stays held.
      if (!marks.length) return send(res, 409, { ok: false, error: 'None of those pairs is on the row you are holding, so nothing was marked. Read the list again.' });
      const r = await iiEntryDone({ claimId: held.id, code, ...who, marks, note: sizesNote(rows) });
      if (!r) return send(res, 409, { ok: false, lost: true, error: 'You are not holding this row any more, so nothing was marked. Take it again.' });
      return send(res, 200, { ok: true, marked: r.marked, entryId: r.entryId, notMarked: want.size - r.marked, rows: await shoeRows(code) });
    }

    if (action === 'undo') {
      const entryId = body.entry == null || body.entry === '' ? null : Number(body.entry);
      if (entryId != null && !(Number.isInteger(entryId) && entryId > 0)) return send(res, 400, { ok: false, error: 'Which row? The request did not say.' });
      // Only pairs we still hold to sell can go back to To do. A pair of the row that has since sold
      // (or is held, shipped …) keeps its mark and stays on the done row: there is nothing left to enter.
      const ofRow = (await shoeRows(code)).filter((r) => r.ii_entered_at && String(r.ii_entry_id ?? '') === String(entryId ?? ''));
      const rows = ofRow.filter((r) => !r.gone);
      const n = rows.length ? await iiEntryUnmark({ code, entryId, ids: rows.map((r) => Number(r.id)), ...who }) : 0;
      return send(res, 200, { ok: true, unmarked: n, kept: ofRow.length - rows.length, rows: await shoeRows(code) });
    }
    return send(res, 400, { ok: false, error: 'Unknown action.' });
  } catch (e) {
    console.error('[ii-export/entry]', e.message);
    return send(res, 500, { ok: false, error: 'That did not go through. Nothing was changed. Try again.' });
  }
}
