// POST /api/batches/commit
//   { batch:{buyer,supplier,tracking,noTracking,dateReceived,defaultCost,notes,specialRules},
//     items:[{name,sku,size,upc,image,cost,source,notes,withBox}],
//     issues:[{type,description,expectedCount,receivedCount}] }
//   -> { ok, batchCode, count, vins }
//
// Persists a whole receiving batch to the database (one VIN per item, atomic
// inserts) and records shipment issues. The database is the single source of
// truth (V5 — Google Sheets removed). Each item's history starts with
// "Scanned by <user>" then "Received into inventory".

import {
  getJsonBody, send, applySecurity, rateLimit, requireRole, cleanSku,
} from '../_lib/util.js';
import { alertPoDiscrepancy, alertDuplicateTracking } from '../_lib/alerts.js';
import {
  createBatch, getBatchByCommitKey, dropEmptyBatch, insertItems, insertIntakeEvents, insertIssues, insertIssueEvents,
  addSupplier, getPo, markPoReceiving, reconcileOutcomeForIntake, dbConfigured,
  getLocationByCode, shelveItems, PH_EXCLUDED_KINDS, claimForTracking, logTrackingDuplicate, saveReceivingEvidence,
} from '../_lib/db.js';
import { cleanEvidence } from '../../src/lib/receivingEvidence.js';
import { openCasesForIntake } from '../_lib/inbound-issues.js';
import { MAX_ISSUES_PER_SAVE } from '../../src/lib/inboundIssues.js';
import { registerWarehouseTracking } from '../_lib/tracking.js';
import { enrichGlobalIndicators, normalizeItems, toCost, parseUnitIssues } from '../_lib/intake.js';
import { normalizeLocationCode } from '../_lib/locations.js';
import { VIN_RE, duplicateVin } from '../_lib/vins.js';
import { cleanInboundSite, inboundSiteLabel } from '../_lib/inbound-sites.js';

const MAX_ITEMS = 2000;

const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200);
const normSku = (s) => {
  const c = cleanSku(s);
  return c ? c.replace(/\s+/g, '-') : null;
};

// The one-time code the screen sends with a save (src/lib/commitKey.js). Anything else is ignored.
const cleanCommitKey = (v) => (typeof v === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(v) ? v : null);

// The answer to a save that was already recorded under this code. Same shape as a first save,
// plus `repeat: true`. Three ways it is NOT a plain repeat, each said in words:
//  - the first save is still writing its pairs (no pairs on the batch yet);
//  - the code belongs to somebody else's save;
//  - the list changed after the first save (a different number of pairs).
function sendRepeat(res, prior, { createdBy, count }) {
  const vins = prior.vins || [];
  if ((prior.created_by || '') !== (createdBy || ''))
    return send(res, 409, { ok: false, code: 'save_key_taken', error: 'This save could not be matched to your account. Refresh the page and submit again.' });
  if (!vins.length)
    return send(res, 409, { ok: false, code: 'save_in_progress', error: 'This save is still being recorded. Wait a few seconds, then press Submit again. Nothing will be saved twice.' });
  if (vins.length !== count)
    return send(res, 409, {
      ok: false, code: 'already_saved', batchCode: prior.batch_code, count: vins.length,
      error: `This shipment was already saved as ${prior.batch_code} with ${vins.length} pair${vins.length === 1 ? '' : 's'}, before you changed the list. Nothing was saved again. Open ${prior.batch_code} to see which pairs are in it, remove those pairs from this list, then submit the pairs that are left.`,
    });
  return send(res, 200, {
    ok: true, repeat: true, duplicateTracking: null,
    batchCode: prior.batch_code, count: vins.length, vins,
    reconcile: null, shelved: null, inboundIssues: [],
  });
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded. Slow down a moment.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const header = body.batch || {};
  const commitKey = cleanCommitKey(body.commitKey);
  const rawItems = Array.isArray(body.items) ? body.items : [];
  // 'instore' = pairs bought at a retail store: no shipment (like rescale), but
  // it keeps `origin` (store name) and, unlike rescale, lands as fresh received
  // stock. admin/warehouse only — ph_team is already blocked by requireRole below.
  // 'existing' = old stock that predates this system: no shipment, already sitting
  // on a shelf, and already listed to II + the stores. Counted in via the Existing
  // Stock screen, which sends a `locationCode` so each pair is shelved on commit.
  // 'boxes' = a shipment of EMPTY shoe boxes, received against a boxes purchase order.
  // Real stock rows with real VINs (so history, shelves and search all work on them),
  // but never PH's and never listed — `PH_EXCLUDED_KINDS` carries that.
  const KINDS = ['rescale', 'instore', 'existing', 'boxes'];
  let kind = KINDS.includes(body.kind) ? body.kind : 'receiving';
  // Rescale and existing carry no issues; receiving and in-store both can (in-store
  // reuses the full Review + Issues flow — no-box auto-issues, per-unit defect flags).
  const issues = (kind === 'rescale' || kind === 'existing') ? [] : (Array.isArray(body.issues) ? body.issues : []).slice(0, MAX_ISSUES_PER_SAVE);
  // The claim photos taken at the bench (receiving-evidence.md) — supplier deliveries only.
  const evidence = kind === 'receiving' || !kind ? cleanEvidence(body.evidence) : null;
  // Per-unit defect issues flagged on the Review screen (V6 Feature 4):
  // [{ vin, type, note, photos:[https…] }]. Mapped to item ids after insert.
  const unitIssues = parseUnitIssues(body);

  if (!rawItems.length)
    return send(res, 400, { ok: false, error: 'Add at least one item before committing the batch.' });
  if (rawItems.length > MAX_ITEMS)
    return send(res, 400, { ok: false, error: `Too many items (max ${MAX_ITEMS}).` });
  // A receiving batch must be traceable to its shipment — require supplier + tracking.
  // (Rescale and in-store carry no shipment, so they're exempt.)
  //
  // `noTracking` is the one way past the tracking half: some inbounds genuinely
  // arrive without a number (hand-delivered, local pickup, a supplier who never
  // sent one), and the old rule left staff with no honest way to record those.
  // It has to be STATED — the flag is stored on the batch, so "there was no
  // tracking number" reads differently from "someone left the field empty".
  const noTracking = header.noTracking === true;
  // A carton of empty boxes arrives on a courier label from a supplier exactly like a
  // carton of shoes does, so it keeps the whole shipment header — supplier, tracking, the
  // PO link. Only what's INSIDE differs. (Rescale and in-store carry no shipment at all.)
  const isShipment = kind === 'receiving' || kind === 'boxes';
  if (isShipment) {
    if (!cleanName(header.supplier)) return send(res, 400, { ok: false, error: 'Supplier is required.' });
    if (!noTracking && !String(header.tracking ?? '').trim())
      return send(res, 400, { ok: false, error: 'Tracking # is required — or tick “No tracking number”.' });
  }
  // Reject a negative cost outright (a typo like "-5") rather than silently nulling it.
  const isNegCost = (v) => v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) < 0;
  if (isNegCost(header.defaultCost) || rawItems.some((it) => isNegCost(it?.cost)))
    return send(res, 400, { ok: false, error: 'Cost can’t be negative.' });

  // Existing stock is counted shelf by shelf — the pairs are already physically on
  // the shelf, so the location is part of the count, not a later put-away chore.
  // Resolve it BEFORE creating the batch: failing afterwards would leave a committed
  // batch of unshelved pairs with no obvious way to tell they never got placed.
  // The Box Labels tool is the one exception: it mints a single old-stock pair that
  // is IN HAND being re-boxed, not standing on a shelf, so it opts out explicitly
  // (`noShelf`) and lands in the normal needs-shelf queue. Everything else counting
  // existing stock is AT the shelf — keep the guard there, so a dropped locationCode
  // fails loudly instead of silently producing a batch of unshelved pairs.
  //
  // Since 2026-12-16 the count is filed under a WAREHOUSE LOCATION (the saved list,
  // `batch.inboundSite`) and the shelf is optional: the Count Existing Stock screen always
  // sends the location, and a shelf only when one was scanned. So a count is accepted with a
  // shelf, OR with a saved location, OR with `noShelf` (Box Labels) - never with none of the
  // three, so a dropped field still fails loudly. An unknown location key is refused (400).
  // With both, the shelf has to belong to that location (`locations.site_key`).
  let existingLocation = null;
  let existingSite = null;
  if (kind === 'existing') {
    if (header.inboundSite) {
      existingSite = await cleanInboundSite(header.inboundSite);
      if (!existingSite) return send(res, 400, { ok: false, error: 'Pick where you are counting. That location is not in the saved list.' });
    }
    if (body.locationCode || !(existingSite || body.noShelf === true)) {
      const code = normalizeLocationCode(body.locationCode);
      if (!code) return send(res, 400, { ok: false, error: 'Pick where you are counting (or scan a shelf) before counting existing stock.' });
      existingLocation = await getLocationByCode(code);
      if (!existingLocation) return send(res, 404, { ok: false, error: `Unknown shelf “${code}”.` });
      if (!existingLocation.active) return send(res, 409, { ok: false, error: `Shelf “${code}” is inactive.` });
      if (existingSite && existingLocation.site_key !== existingSite) {
        const at = existingLocation.site_key ? await inboundSiteLabel(existingLocation.site_key) : '';
        const want = await inboundSiteLabel(existingSite);
        return send(res, 409, {
          ok: false,
          error: `Shelf ${existingLocation.label || code} is ${at ? `at ${at}` : 'not at any saved location'}, not at ${want}. Change the location, or scan a shelf at ${want}.`,
        });
      }
      // A count sent with a shelf and no location (older callers) takes the shelf's.
      if (!existingSite) existingSite = existingLocation.site_key || null;
    }
  }

  const createdBy = user.name || user.username || '';
  const defaultCost = toCost(header.defaultCost);

  // V6 PO Phase 2: a receiving batch may be received against a purchase order —
  // link it and move the PO into 'receiving'. Validate the PO is open first.
  const poId = isShipment && Number.isInteger(Number(body.poId)) && Number(body.poId) > 0
    ? Number(body.poId) : null;
  if (poId) {
    const po = await getPo(poId);
    if (!po) return send(res, 404, { ok: false, error: 'That purchase order was not found.' });
    // Boxes arrive one at a time and often before the supplier marks every label shipped
    // (a multi-label PO stays 'draft' until ALL labels ship), so allow receiving against a
    // draft/shipped/receiving PO — block only already-finished ones.
    if (['reconciled', 'closed'].includes(po.status))
      return send(res, 409, { ok: false, error: `PO ${po.po_code} is already ${po.status} — it can't be received against again.` });
    // A store order is received box by box, each box tied to its label — that tie is what
    // says which store's pairs these are. A one-shot commit has no box to tie.
    if (po.by_store)
      return send(res, 409, { ok: false, error: `${po.po_code} is an order bought from several stores — receive it box by box, from each box's label.` });
    // What arrived is whatever the ORDER says it is, not whatever the client claimed.
    // A boxes order received as a 'receiving' batch would put empty cartons in front of
    // the PH team as sellable stock, which is the one thing this kind exists to prevent.
    kind = po.order_kind === 'boxes' ? 'boxes' : (kind === 'boxes' ? 'receiving' : kind);
  }

  // A unit flagged with a 'no_box' defect follows the no-box rules too (status
  // no_box / No-Box queue), same end state as the per-shoe box-status toggle.
  const noBoxVins = new Set(unitIssues.filter((u) => u.type === 'no_box').map((u) => u.vin));

  // Normalize items. "With Box" unchecked (toggle) OR a 'no_box' defect → no_box.
  //
  // This used to be a line-for-line COPY of normalizeItems, carrying its own inline
  // VIN pattern — which is how the pre-printed 1ID series got silently dropped here
  // while working everywhere else: an unrecognised VIN is nulled, and insertItems then
  // mints a dated one, so the shoe left the bench wearing a number that wasn't on it.
  // One implementation, shared with box-commit (intake.js).
  // Pre-sell only makes sense on a real inbound — rescale and in-store are stock we
  // already had. `preSellScope` says how much of the shipment it covers: 'all' holds
  // every pair (the old behaviour, and still the common one), 'some' holds only the
  // shoes the warehouse marked on the cart.
  // Where it was received (Receiving, Step 1). The screen requires it; an unknown value is refused.
  // Existing stock has one too since 2026-12-16: where it was counted (checked above).
  const inboundSite = isShipment ? await cleanInboundSite(header.inboundSite) : (kind === 'existing' ? existingSite : null);
  if (isShipment && header.inboundSite && !inboundSite)
    return send(res, 400, { ok: false, error: 'Pick where you are inbounding from.' });
  const preSell = isShipment && header.preSell === true;
  const preSellScope = preSell ? (header.preSellScope === 'some' ? 'some' : 'all') : null;
  const items = normalizeItems(rawItems, { defaultCost, noBoxVins, preSellAll: preSellScope === 'all' }).map((it) => ({ ...it, inboundSite }));
  // Saying "only some of it" and then marking nothing is not a shipment with no pre-sell
  // in it — it is a half-finished answer, and committing it would file the whole thing as
  // ordinary stock and list somebody else's pairs. The client blocks it at Review; this
  // is the same refusal at the door.
  if (preSellScope === 'some' && !items.some((it) => it.preSell)) {
    return send(res, 400, { ok: false, error: 'You said only part of this shipment is pre-sell — mark which shoes before submitting.' });
  }

  // Only a real shipment (receiving) carries buyer/supplier/tracking. Rescale and
  // in-store drop those; in-store keeps `origin` (the store name) like rescale.
  const bh = {
    buyer: !isShipment ? null : cleanName(header.buyer),
    supplier: !isShipment ? null : cleanName(header.supplier),
    // A stated "no tracking number" wins over anything left in the field, so the
    // flag and the column can never disagree about what this shipment had.
    tracking: !isShipment || noTracking ? null : (String(header.tracking ?? '').trim().slice(0, 120) || null),
    noTracking: isShipment && noTracking,
    dateReceived: header.dateReceived || null,
    defaultCost,
    notes: String(header.notes ?? '').trim().slice(0, 2000) || null,
    specialRules: String(header.specialRules ?? '').trim().slice(0, 2000) || null,
    kind,
    origin: !isShipment ? (String(header.origin ?? '').trim().slice(0, 80) || null) : null,
    // Set by the client when staff proceed past the duplicate-tracking warning.
    duplicateOf: !isShipment ? null : (Number.isInteger(header.duplicateOf) ? header.duplicateOf : null),
    // "Did this package come with a manifest?" — only a SHIPMENT is asked; rescale,
    // in-store and existing stock have no manifest to have come with.
    manifestReceived: isShipment && typeof header.manifestReceived === 'boolean' ? header.manifestReceived : null,
    poId,
    preSell,
    preSellScope,
    inboundSite,
    commitKey,
  };

  try {
    // Save once: this exact save was already recorded (the first answer never reached the
    // screen, so the person pressed Submit again). Answer with that batch; make nothing new.
    if (commitKey) {
      const prior = await getBatchByCommitKey(commitKey);
      if (prior) return sendRepeat(res, prior, { createdBy, count: items.length });
    }
    let batch;
    try {
      batch = await createBatch(bh, createdBy);
    } catch (e) {
      // Two copies of the same save arrived together and the other one got there first.
      if (commitKey && e.code === '23505' && String(e.constraint || '').includes('commit_key')) {
        const prior = await getBatchByCommitKey(commitKey);
        if (prior) return sendRepeat(res, prior, { createdBy, count: items.length });
      }
      throw e;
    }
    // The pairs go in as ONE transaction, so a failure here saves none of them — and the
    // batch row above would be left behind with nothing in it. That is where every "Empty"
    // batch came from (2026-11-21: two for one Shoe Palace tracking number, each a retry of
    // the same failed save, plus a false duplicate-tracking alert between them). Take the
    // row back out, then fail as before. Nothing else may touch the batch before this
    // point: the PO link and the courier registration both wait for the pairs.
    let created;
    try {
      created = await insertItems(batch.id, items, createdBy, bh.dateReceived);
    } catch (e) {
      await dropEmptyBatch(batch.id).catch((x) => console.error('[commit] drop empty batch', batch.batch_code, x.message));
      throw e;
    }
    // Link + advance the PO (best-effort — the batch is already saved).
    // Kept as a promise (not fire-and-forget) so the auto-reconcile below runs only
    // after the PO is actually on 'receiving' with its batch linked.
    const poMarked = poId
      ? markPoReceiving(poId, batch.id).catch((e) => { console.warn('[commit] markPoReceiving:', e.message); throw e; })
      : null;
    // Auto-save the supplier name so custom vendors (e.g. "JD Sports") show up in
    // the dropdown next time. Best-effort — never fail the commit over this.
    if (isShipment && bh.supplier) addSupplier(bh.supplier, createdBy).catch(() => {});
    // Register the shipment's own tracking number with the courier feed. A batch
    // committed with a number typed straight into the header (no PO, no box slots)
    // was the last path that left one unregistered. Fire-and-forget, claimed once.
    if (isShipment && bh.tracking) {
      registerWarehouseTracking([bh.tracking], { claim: claimForTracking, label: 'batches/commit' })
        .catch((e) => console.warn('[commit] register:', e.message));
    }
    // First history per item: "Scanned by <user>" then received / rescaled.
    await insertIntakeEvents(created.map((r) => r.id), createdBy, kind);
    // The claim photos taken at the bench ride on the batch (receiving-evidence.md). Best effort.
    if (evidence) await saveReceivingEvidence({ batchId: batch.id, evidence, by: createdBy }).catch((e) => console.error('[commit] evidence', e.message));
    const recordedIssues = await insertIssues(batch.id, issues, createdBy);

    // Existing stock: place every counted pair on the shelf it was scanned against,
    // reusing the normal put-away path so status/location_id/location_code and the
    // 'shelved' event all stay consistent with a hand put-away. No-box pairs are
    // refused by shelveItems (a boxless shoe isn't sellable) and stay in the No-Box
    // queue — surfaced below so the screen can say how many need a box first.
    let shelved = null;
    if (kind === 'existing' && existingLocation) {
      const placed = await shelveItems({
        location: existingLocation,
        units: created.map((r) => ({ vin: r.vin, nowHasBox: false })),
        createdBy,
      });
      shelved = {
        updated: placed.updated,
        noBoxBlocked: placed.results.filter((r) => r.reason === 'no_box').length,
        location: { code: existingLocation.code, label: existingLocation.label },
      };
    }

    // Per-unit defect issues → an 'issue' event on the matching unit (by VIN).
    if (unitIssues.length) {
      const idByVin = new Map(created.map((r) => [r.vin, r.id]));
      const entries = unitIssues
        .filter((u) => idByVin.has(u.vin))
        .map((u) => ({ itemId: idByVin.get(u.vin), type: u.type, note: u.note, photos: u.photos, notSellable: u.notSellable }));
      if (entries.length) await insertIssueEvents(entries, createdBy);
    }

    // Every real problem recorded above becomes a case the PH team owns (inbound-issues.md),
    // and its flagged pairs are held off listing. Only a shipment from a supplier: in-store
    // trips never reach PH (PH_EXCLUDED_KINDS). Best-effort — the batch is saved either way.
    const cases = kind === 'receiving'
      ? await openCasesForIntake({ batchId: batch.id, recorded: recordedIssues, unitIssues, created, issuesIn: issues, user })
      : [];

    // Reconcile BEFORE responding when there's a PO: a clean one closes itself, and a
    // short/over/blind one comes back in the payload so the "batch saved" screen can say
    // so while the person is still standing over the boxes. Best-effort — a failure here
    // must never turn a saved batch into an error.
    const reconcile = poMarked
      ? await poMarked.then(() => reconcileOutcomeForIntake(poId))
        .catch((e) => { console.warn('[commit] reconcile outcome:', e.message); return null; })
      : null;
    alertPoDiscrepancy(reconcile, user); // admins on Telegram — someone has to tell the supplier

    // Received under a number we already received → logged, admins told (receiving.md,
    // "Duplicate tracking numbers"). The server decides, whatever the screen warned.
    const dup = isShipment && bh.tracking
      ? await logTrackingDuplicate({ tracking: bh.tracking, batchId: batch.id, by: createdBy })
        .catch((e) => { console.warn('[commit] dup tracking:', e.message); return null; })
      : null;
    alertDuplicateTracking(dup, user);

    send(res, 200, {
      ok: true,
      duplicateTracking: dup ? { id: Number(dup.id), prior: dup.prior_batch_code } : null,
      batchCode: batch.batch_code,
      count: created.length,
      vins: created.map((r) => r.vin),
      reconcile,
      shelved,
      inboundIssues: cases.map((c) => c.id),
    });

    // Best-effort, AFTER responding (slow/flaky Alias must never delay the
    // commit): pull each unit's global indicator price and seed the final price.
    // A failure just leaves GI null for PH to fill in by hand. Skipped for in-store
    // and existing stock — both bypass PH entirely, and existing stock is already
    // priced on the stores, so re-deriving a GI here would be meaningless noise.
    if (!PH_EXCLUDED_KINDS.includes(kind)) {
      enrichGlobalIndicators(created, items)
        .catch((e) => console.warn('[batches/commit] GI enrichment failed:', e.message));
    }
    return;
  } catch (e) {
    // A 1ID sticker already on another shoe. Retrying can't help, so say which one.
    const dupe = duplicateVin(e);
    if (dupe) return send(res, 409, {
      ok: false, vin: dupe,
      error: `1ID ${dupe} is already on another shoe. Pull that sticker, put a fresh one on, and submit again.`,
    });
    console.error('[batches/commit]', e.message);
    return send(res, 500, { ok: false, error: 'Could not save the batch. Please try again.' });
  }
}
