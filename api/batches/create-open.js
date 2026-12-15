// POST /api/batches/create-open
//   { batch:{ buyer, supplier, dateReceived, defaultCost, notes, specialRules,
//             batchTag, expectedBoxes, noTracking } } -> { ok, batchCode, id }
// Starts an OPEN multi-box receiving batch (no items yet). Boxes are added and
// committed one at a time from the Batch Page (V6 Feature 7).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { createOpenBatch, addSupplier, getPo, getOpenBatchForPo, markPoReceiving, dbConfigured } from '../_lib/db.js';
import { toCost } from '../_lib/intake.js';
import { cleanInboundSite } from '../_lib/inbound-sites.js';

const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded. Slow down a moment.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const h = body.batch || {};
  const supplier = cleanName(h.supplier);
  if (!supplier) return send(res, 400, { ok: false, error: 'Select a supplier.' });
  const expected = Number(h.expectedBoxes);
  const createdBy = user.name || user.username || '';

  // Optional: this open batch is being received against a purchase order.
  const poId = Number.isInteger(Number(h.poId)) && Number(h.poId) > 0 ? Number(h.poId) : null;
  let poKind = 'receiving';
  if (poId) {
    const po = await getPo(poId);
    if (!po) return send(res, 404, { ok: false, error: 'That purchase order was not found.' });
    // Boxes arrive one at a time and often before the supplier marks every label shipped
    // (a multi-label PO stays 'draft' until ALL labels ship), so allow receiving against a
    // draft/shipped/receiving PO — block only already-finished ones.
    if (['reconciled', 'closed'].includes(po.status))
      return send(res, 409, { ok: false, error: `PO ${po.po_code} is already ${po.status} — it can't be received against again.` });
    // A store order's boxes are told apart by their tracking numbers (which store shipped
    // which carton), so "this shipment had no tracking at all" can't be true of one.
    if (po.by_store && h.noTracking === true)
      return send(res, 409, { ok: false, error: `${po.po_code} is an order bought from several stores — each box is received from its own label, so "No tracking number" can't apply.` });
    // Idempotent: reuse the open batch already receiving this PO (no duplicate).
    const existing = await getOpenBatchForPo(poId);
    if (existing) return send(res, 200, { ok: true, batchCode: existing.batch_code, id: existing.id, reused: true });
    poKind = po.order_kind === 'boxes' ? 'boxes' : 'receiving';
  }

  const header = {
    buyer: cleanName(h.buyer) || null,
    supplier,
    dateReceived: h.dateReceived || null,
    defaultCost: toCost(h.defaultCost),
    notes: String(h.notes ?? '').trim().slice(0, 2000) || null,
    specialRules: String(h.specialRules ?? '').trim().slice(0, 2000) || null,
    // Multi-box batches take a tracking # per box rather than one for the batch, so
    // nothing here enforces tracking — but staff can still state that this whole
    // shipment arrived without any, which hides the per-box fields and is recorded.
    noTracking: h.noTracking === true,
    batchTag: String(h.batchTag ?? '').trim().slice(0, 120) || null,
    expectedBoxes: Number.isInteger(expected) && expected > 0 ? Math.min(expected, 999) : null,
    poId,
    // A shipment of EMPTY shoe boxes. Taken from the PO rather than the client, so a
    // batch can never disagree with the order it is being received against.
    kind: poKind,
    preSell: h.preSell === true,
    // Which question was answered at Step 1. A multi-box batch needs this on the BATCH:
    // every later box commit reads it to decide whether it may stamp pre_sell onto
    // everything in that box (pre-sell.md).
    preSellScope: h.preSellScope === 'some' ? 'some' : 'all',
    // "Did this package come with a manifest?" — true / false / undefined (not asked).
    manifestReceived: typeof h.manifestReceived === 'boolean' ? h.manifestReceived : null,
    inboundSite: await cleanInboundSite(h.inboundSite),
  };

  try {
    const batch = await createOpenBatch(header, createdBy);
    if (poId) markPoReceiving(poId, batch.id).catch((e) => console.warn('[create-open] markPoReceiving:', e.message));
    addSupplier(supplier, createdBy).catch(() => {});
    return send(res, 200, { ok: true, batchCode: batch.batch_code, id: batch.id });
  } catch (e) {
    console.error('[batches/create-open]', e.message);
    return send(res, 500, { ok: false, error: 'Could not start the batch.' });
  }
}
