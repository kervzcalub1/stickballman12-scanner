// POST /api/inbound-issues/action  { id, action, ... } -> { ok, row, pair? }
//   PH + admin (the owners of the work):
//     claim                                   open → in progress, you own it
//     assign   { toUid }                      hand it to someone (PH / admin)
//     release                                 back to New, nobody owns it
//     waiting  { supplierRef?, note? }        in progress → waiting on the supplier
//     working                                 waiting → in progress
//     ask_warehouse { task }                  a job for the floor (ship it back, shelve it)
//     resolve  { outcome, refundAmount?, disposition (pair: keep|unsellable|returned), note? }
//     reopen   { why }                        resolved → in progress
//     not_sellable { on?, vins?, note? }      PH declares it NOT sellable and the warehouse is told:
//                                             a pair case → its flag (on:false takes it back);
//                                             a shipment case → `vins` (pairs of its box / batch)
//                                             each become a held, flagged pair case; with no
//                                             vins the warehouse is asked to find and report them
//   Anyone who can see it (warehouse too):
//     note     { text, supplierRef? }         on the trail
//     photos   { photos:[url] }               more pictures
//     warehouse_done { note?, taskAt? }       the floor did the job it was asked (taskAt = the job's
//                                             warehouse_task_at as shown: a replaced job is refused)
// Every move is a compare-and-set, so two people can't both take one case.
import { send, applySecurity, rateLimit, requireRole, getJsonBody } from '../_lib/util.js';
import {
  dbConfigured, getInboundIssue, moveInboundIssue, noteInboundIssue, addInboundIssuePhotos,
  setInboundWarehouseTask, doneInboundWarehouseTask, resolveInboundIssue, reopenInboundIssue, inboundIssueAssignees,
  setInboundNotSellable, inboundIssuePairs, openInboundIssues, insertIssueEvents,
} from '../_lib/db.js';
import { alertInboundIssueAssigned, alertInboundWarehouseTask, alertInboundIssueResolved } from '../_lib/alerts.js';
import { OUTCOMES, MONEY_OUTCOMES, DISPOSITIONS, typeLabel, pairTypeFor } from '../../src/lib/inboundIssues.js';
import { VIEW_ROLES, canWork, actorOf, uidOf, idOf, text } from './_shared.js';

// A dollar amount from a form: blank = not given (never $0), else ≥ 0, cents.
const amountOf = (v) => {
  if (v === '' || v == null) return { value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return { error: 'The amount must be a number, $0 or more.' };
  return { value: Math.round(n * 100) / 100 };
};

const WORK = ['claim', 'assign', 'release', 'waiting', 'working', 'ask_warehouse', 'resolve', 'reopen', 'not_sellable'];
const ANYONE = ['note', 'photos', 'warehouse_done'];

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, VIEW_ROLES);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const b = await getJsonBody(req);
  const id = idOf(b.id);
  if (!id) return send(res, 400, { ok: false, error: 'Which case?' });
  const action = String(b.action || '');
  if (!WORK.includes(action) && !ANYONE.includes(action)) return send(res, 400, { ok: false, error: 'Unknown action.' });
  if (WORK.includes(action) && !canWork(user))
    return send(res, 403, { ok: false, error: 'The PH team owns inbound issues — ask them to take this one.' });
  const actor = actorOf(user);
  const actorUid = uidOf(user);
  const by = { id: actorUid, name: actor };
  try {
    const cur = await getInboundIssue(id);
    if (!cur) return send(res, 404, { ok: false, error: `Case #${id} does not exist.` });
    let row = null;
    let pair = null;
    if (action === 'claim') {
      // The env logins (admin / superadmin) have no users row to own a case with.
      if (actorUid == null) return send(res, 409, { ok: false, error: 'A shared login can’t own a case — sign in as yourself, or hand it to someone.' });
      row = await moveInboundIssue(id, { action, actor, actorUid });
      if (!row) {
        const now = await getInboundIssue(id);
        return send(res, 409, { ok: false, error: now?.owner ? `${now.owner} already took #${id}.` : 'Someone changed this case first — refresh and look again.' });
      }
    } else if (action === 'assign') {
      const to = (await inboundIssueAssignees()).find((p) => p.id === Number(b.toUid));
      if (!to) return send(res, 400, { ok: false, error: 'Pick someone from the PH team.' });
      row = await moveInboundIssue(id, { action, actor, actorUid, toUid: to.id, toName: to.name, detail: `to ${to.name}` });
      if (row && to.id !== actorUid) alertInboundIssueAssigned(row, to.id, by);
    } else if (action === 'release') {
      row = await moveInboundIssue(id, { action, actor, actorUid, detail: text(b.note, 300) });
    } else if (action === 'waiting') {
      const claim = amountOf(b.claimAmount);
      if (claim.error) return send(res, 400, { ok: false, error: claim.error });
      const words = [text(b.note, 500), claim.value != null ? `claimed $${claim.value.toFixed(2)}` : null].filter(Boolean).join(' · ') || null;
      row = await moveInboundIssue(id, { action, actor, actorUid, supplierRef: text(b.supplierRef, 120), claimAmount: claim.value, detail: words });
    } else if (action === 'working') {
      row = await moveInboundIssue(id, { action, actor, actorUid, detail: text(b.note, 500) });
    } else if (action === 'ask_warehouse') {
      const task = text(b.task, 500);
      if (!task) return send(res, 400, { ok: false, error: 'Say what the warehouse should do.' });
      row = await setInboundWarehouseTask(id, { actor, task });
      if (row) alertInboundWarehouseTask(row, by);
    } else if (action === 'resolve') {
      const outcome = String(b.outcome || '');
      if (!OUTCOMES.some(([k]) => k === outcome)) return send(res, 400, { ok: false, error: 'Pick what the supplier did.' });
      const amt = amountOf(b.refundAmount);
      if (amt.error) return send(res, 400, { ok: false, error: amt.error });
      const refundAmount = amt.value;
      if (MONEY_OUTCOMES.includes(outcome) && refundAmount == null)
        return send(res, 400, { ok: false, error: 'How much came back? Type the amount.' });
      const disposition = cur.scope === 'pair' ? String(b.disposition || '') : null;
      if (cur.scope === 'pair' && cur.item_id && !DISPOSITIONS.some(([k]) => k === disposition))
        return send(res, 400, { ok: false, error: 'Say what happens to the pair — keep it and list it, keep it but not sellable, or it went back to the supplier.' });
      const out = await resolveInboundIssue(id, { actor, actorUid, outcome, refundAmount, disposition: disposition || null, note: text(b.note, 1000) });
      if (out) {
        row = out.row; pair = out.pair;
        alertInboundIssueResolved(row, pair, by);
      }
    } else if (action === 'not_sellable') {
      if (cur.status === 'resolved') return send(res, 409, { ok: false, error: `Case #${id} is resolved — reopen it first.` });
      const why = text(b.note, 300);
      if (cur.scope === 'pair') {
        const on = b.on !== false;
        row = await setInboundNotSellable(id, { actor, on, detail: why });
        // The floor is told to pull it: it may be sitting with the pairs waiting for a shelf.
        if (row && on) {
          const what = [cur.sku, cur.size && `size ${cur.size}`].filter(Boolean).join(' ');
          row = await setInboundWarehouseTask(id, { actor, task: `NOT SELLABLE — pull ${cur.vin || 'this pair'}${what ? ` (${what})` : ''} aside. Do not shelve it, do not ship it.${why ? ` ${why}` : ''}` }) || row;
          alertInboundWarehouseTask(row, by);
        }
      } else {
        if (!cur.batch_id) return send(res, 409, { ok: false, error: 'This case is not on a received delivery yet — there are no pairs to mark.' });
        const asked = [...new Set((Array.isArray(b.vins) ? b.vins : []).map((v) => String(v || '').trim().toUpperCase()).filter(Boolean))].slice(0, 100);
        const all = await inboundIssuePairs(cur);
        const byVin = new Map(all.map((p) => [p.vin, p]));
        const stranger = asked.find((v) => !byVin.has(v));
        if (stranger) return send(res, 400, { ok: false, error: `${stranger} is not a pair of this delivery.` });
        const gone = asked.find((v) => ['sold', 'shipped'].includes(byVin.get(v).status));
        if (gone) return send(res, 409, { ok: false, error: `${gone} is already ${byVin.get(gone).status} — it can’t be held.` });
        const fresh = asked.filter((v) => !byVin.get(v).flagged);
        const type = pairTypeFor(cur.type);
        const noteFor = `From case #${id} (${typeLabel('shipment', cur.type)})${cur.description ? `: ${cur.description}` : ''}${why ? ` — ${why}` : ''}`.slice(0, 500);
        const pairs = fresh.map((v) => ({ itemId: byVin.get(v).id, type, note: noteFor, photos: [], notSellable: true }));
        if (pairs.length) {
          await insertIssueEvents(pairs, actor);
          await openInboundIssues({ batchId: cur.batch_id, boxId: cur.box_id, pairs, by: actor, byUid: actorUid, source: 'page' });
        }
        row = await setInboundNotSellable(id, { actor, on: true, detail: [asked.length ? `pairs: ${asked.join(', ')}` : 'pairs not named — warehouse asked to find them', why].filter(Boolean).join(' · ') });
        if (row) {
          const task = asked.length
            ? `NOT SELLABLE — pull ${asked.length === 1 ? 'this pair' : `these ${asked.length} pairs`} aside, do not shelve or ship: ${asked.join(', ')}.${why ? ` ${why}` : ''}`
            : `This delivery has pairs that are NOT sellable. Find each one and report it by its VIN: Inbound Issues → + Report a problem → One pair → tick “Not sellable”. Until that is done they can still be listed.${why ? ` ${why}` : ''}`;
          row = await setInboundWarehouseTask(id, { actor, task: task.slice(0, 500) }) || row;
          alertInboundWarehouseTask(row, by);
        }
        pair = { marked: asked };
      }
    } else if (action === 'reopen') {
      const why = text(b.why, 300);
      if (!why) return send(res, 400, { ok: false, error: 'Say why it is reopened.' });
      row = await reopenInboundIssue(id, { actor, actorUid, why });
    } else if (action === 'note') {
      const t = text(b.text, 1000);
      const supplierRef = canWork(user) ? text(b.supplierRef, 120) : null;
      const claim = canWork(user) ? amountOf(b.claimAmount) : { value: null };
      if (claim.error) return send(res, 400, { ok: false, error: claim.error });
      if (!t && !supplierRef && claim.value == null) return send(res, 400, { ok: false, error: 'Write the note first.' });
      row = await noteInboundIssue(id, { actor, text: t, supplierRef, claimAmount: claim.value });
    } else if (action === 'photos') {
      row = await addInboundIssuePhotos(id, { actor, photos: b.photos });
    } else if (action === 'warehouse_done') {
      const taskAt = b.taskAt == null || b.taskAt === '' ? null : new Date(b.taskAt);
      if (taskAt && Number.isNaN(taskAt.getTime())) return send(res, 400, { ok: false, error: 'Bad job time.' });
      row = await doneInboundWarehouseTask(id, { actor, note: text(b.note, 500), taskAt: taskAt ? taskAt.toISOString() : null });
      if (!row) return send(res, 409, { ok: false, error: 'The job on this case changed, is already done, or the case was resolved — nothing was marked. Close this and look at the case again.' });
    }
    if (!row) return send(res, 409, { ok: false, error: 'Someone changed this case first — refresh and look again.' });
    return send(res, 200, { ok: true, row, pair });
  } catch (e) {
    console.error('[inbound-issues/action]', action, e.message);
    return send(res, 500, { ok: false, error: 'Could not save that.' });
  }
}
