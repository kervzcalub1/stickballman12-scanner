// POST /api/batches/box-commit
//   { batchId, boxId, items:[…], unitIssues:[…] } -> { ok, count, vins, autoCompleted }
// `items: []` is accepted only for a box that is a PO label which declared pairs (it
// arrived empty: recorded as received with nothing, so the label reads short).
// Commits one box of an open multi-box batch: inserts its items (linked to the
// box), records per-unit defect issues, marks the box received, and auto-completes
// the batch when received == expected. (V6 Feature 7)
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { alertPoDiscrepancy, alertDuplicateTracking } from '../_lib/alerts.js';
import { openCasesForIntake } from '../_lib/inbound-issues.js';
import { MAX_ISSUES_PER_SAVE } from '../../src/lib/inboundIssues.js';
import {
  getBatchWithBoxes, commitBoxItems, insertIssueEvents, insertIssues,
  reconcileOutcomeForIntake, dbConfigured, SHIPMENT_KINDS, logTrackingDuplicate,
  saveReceivingEvidence, getBoxDeclaredUnits,
} from '../_lib/db.js';
import { cleanEvidence } from '../../src/lib/receivingEvidence.js';
import { normalizeItems, parseUnitIssues, enrichGlobalIndicators, toCost } from '../_lib/intake.js';
import { duplicateVin } from '../_lib/vins.js';
import { cleanInboundSite } from '../_lib/inbound-sites.js';

const MAX_ITEMS = 2000;
const NO_ITEMS = 'Add at least one item before submitting the box.';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded. Slow down a moment.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const batchId = Number(body.batchId);
  const boxId = Number(body.boxId);
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!Number.isInteger(batchId) || !Number.isInteger(boxId))
    return send(res, 400, { ok: false, error: 'A valid batchId and boxId are required.' });
  if (!Array.isArray(body.items)) return send(res, 400, { ok: false, error: NO_ITEMS });
  if (rawItems.length > MAX_ITEMS) return send(res, 400, { ok: false, error: `Too many items (max ${MAX_ITEMS}).` });

  const createdBy = user.name || user.username || '';
  const unitIssues = parseUnitIssues(body);
  const noBoxVins = new Set(unitIssues.filter((u) => u.type === 'no_box').map((u) => u.vin));

  try {
    const found = await getBatchWithBoxes(batchId);
    // A shipment of EMPTY shoe boxes ('boxes') arrives box by box on courier labels
    // exactly like a shipment of shoes does, so it uses this same per-box commit.
    if (!found || !SHIPMENT_KINDS.includes(found.batch.kind))
      return send(res, 404, { ok: false, error: 'Batch not found.' });
    // Postgres returns BIGINT ids as strings, so coerce before comparing to the
    // numeric boxId (strict === on "6" vs 6 would never match → "Box not found").
    const box = found.boxes.find((b) => Number(b.id) === boxId);
    if (!box) return send(res, 404, { ok: false, error: 'Box not found in this batch.' });
    if (box.status === 'received') return send(res, 409, { ok: false, error: 'This box was already submitted.' });
    // Said before any VIN is minted; commitBoxItems holds the same rule atomically.
    if (found.batch.status !== 'open')
      return send(res, 409, { ok: false, code: 'batch_finished', error: 'This batch is already finished — reopen it to add a box.' });
    // An EMPTY box is a real outcome only where something was due in it: a PO label that
    // declared pairs, on a box holding none (a reopened box with pairs is not empty).
    if (!rawItems.length && !(found.batch.po_id && Number(box.item_count) === 0
      && await getBoxDeclaredUnits(Number(found.batch.po_id), boxId) > 0))
      return send(res, 400, { ok: false, error: NO_ITEMS });

    const defaultCost = toCost(found.batch.default_cost);
    // The batch decides how MUCH, not the box — but "this shipment is a pre-sell one"
    // is not the same claim as "every pair in it is spoken for". A batch received as
    // 'some' marks its held shoes on the cart, box by box; only 'all' (and every batch
    // raised before the question existed, which is what a NULL scope means) stamps the
    // flag onto everything that lands in the box.
    const preSellAll = found.batch.pre_sell === true && found.batch.pre_sell_scope !== 'some';
    const items = normalizeItems(rawItems, { defaultCost, noBoxVins, preSellAll });
    const { created, vins, autoCompleted } = await commitBoxItems({
      batchId, boxId, items, createdBy, dateReceived: found.batch.date_received,
      // Each box says where IT was received; an older client sends none, so fall back to the batch's.
      inboundSite: (await cleanInboundSite(body.inboundSite)) || found.batch.inbound_site || null,
    });

    // THE BOX AND ITS PAIRS ARE SAVED FROM HERE ON. What follows records the PROBLEMS reported
    // with it. If one of these writes failed, the request used to answer 500 - and the retry was
    // refused "already submitted", so the problems were lost with nobody told (Codex QA,
    // 2026-12-25). Each part is now tried on its own, and the answer says, in words, when
    // something was not recorded: the pairs are safe, and the person reports the problem again.
    const notSaved = [];
    const part = async (what, work, fallback) => {
      try { return await work(); } catch (e) { console.error(`[box-commit] ${what}:`, e.message); notSaved.push(what); return fallback; }
    };
    // Per-unit defect issues → item_events(type='issue') for the matching VINs.
    if (unitIssues.length) {
      const idByVin = new Map(created.map((r) => [r.vin, r.id]));
      const entries = unitIssues.filter((u) => idByVin.has(u.vin))
        .map((u) => ({ itemId: idByVin.get(u.vin), type: u.type, note: u.note, photos: u.photos, notSellable: u.notSellable }));
      if (entries.length) await part('the problems on single pairs', () => insertIssueEvents(entries, createdBy));
    }
    // Batch-level shipment issues (no-box auto-list + manual) — recorded on the batch.
    const issues = (Array.isArray(body.issues) ? body.issues : []).slice(0, MAX_ISSUES_PER_SAVE);
    // The claim photos taken at the bench ride on THIS box (receiving-evidence.md). Best effort.
    const evidence = cleanEvidence(body.evidence);
    if (evidence) await saveReceivingEvidence({ batchId, boxId, evidence, by: createdBy }).catch((e) => console.error('[box-commit] evidence', e.message));
    const recordedIssues = issues.length ? await part('the shipment issues', () => insertIssues(batchId, issues, createdBy), []) : [];
    // Each real problem → a case the PH team owns, flagged pairs held (inbound-issues.md).
    const cases = found.batch.kind === 'receiving'
      ? await part('the cases for the PH team', () => openCasesForIntake({ batchId, boxId, recorded: recordedIssues, unitIssues, created, issuesIn: issues, user }), [])
      : [];

    // Last box in → the batch just auto-completed, so the PO can be settled: clean closes
    // itself, short/over/blind comes back so the "box saved" screen can flag it while the
    // person is still standing over the boxes. No-op while boxes are still outstanding.
    const reconcile = autoCompleted && found.batch.po_id
      ? await reconcileOutcomeForIntake(Number(found.batch.po_id))
        .catch((e) => { console.warn('[box-commit] reconcile outcome:', e.message); return null; })
      : null;
    alertPoDiscrepancy(reconcile, user); // admins on Telegram — someone has to tell the supplier

    // A box received under a number we already received — another batch, or another box
    // of this one — is logged and admins are told (receiving.md, "Duplicate tracking
    // numbers"). Best-effort: the box is saved either way.
    const dup = box.tracking_number
      ? await logTrackingDuplicate({ tracking: box.tracking_number, batchId, boxId, by: createdBy })
        .catch((e) => { console.warn('[box-commit] dup tracking:', e.message); return null; })
      : null;
    alertDuplicateTracking(dup, user);

    send(res, 200, { ok: true, count: created.length, vins, autoCompleted, reconcile, inboundIssues: cases.map((c) => c.id), issuesNotSaved: notSaved, duplicateTracking: dup ? { id: Number(dup.id), prior: dup.prior_batch_code } : null });
    enrichGlobalIndicators(created, items).catch((e) => console.warn('[box-commit] GI enrichment failed:', e.message));
    return;
  } catch (e) {
    if (e.conflict) return send(res, 409, { ok: false, error: e.message, ...(e.code ? { code: e.code } : {}) });
    const dupe = duplicateVin(e);
    if (dupe) return send(res, 409, {
      ok: false, vin: dupe,
      error: `1ID ${dupe} is already on another shoe. Pull that sticker, put a fresh one on, and submit again.`,
    });
    console.error('[batches/box-commit]', e.message);
    return send(res, 500, { ok: false, error: 'Could not submit the box. Please try again.' });
  }
}
