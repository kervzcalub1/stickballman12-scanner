// POST /api/batches/sync-boxes  { batchId, boxes:[{ boxNumber, trackingNumber }] }
//   -> { ok, boxes }
// Persists a multi-box batch's box slots (box number + tracking) WITHOUT
// committing items, so every expected box — including empty ones and ones with
// only a tracking number scanned — shows on the Batch page. Received boxes are
// left untouched. Warehouse/admin, open receiving batches only. (V6 Feature 7)
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { getBatchWithBoxes, syncBatchBoxes, dbConfigured, SHIPMENT_KINDS, claimForTracking, resolveBoxLabel } from '../_lib/db.js';
import { registerWarehouseTracking } from '../_lib/tracking.js';

const MAX_BOXES = 500;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const batchId = Number(body.batchId);
  const boxes = (Array.isArray(body.boxes) ? body.boxes : [])
    .map((b) => ({
      boxNumber: Number(b?.boxNumber), trackingNumber: String(b?.trackingNumber ?? '').trim().slice(0, 120),
      poBoxId: Number.isInteger(Number(b?.poBoxId)) && Number(b.poBoxId) > 0 ? Number(b.poBoxId) : null,
    }))
    .filter((b) => Number.isInteger(b.boxNumber) && b.boxNumber > 0);
  if (!Number.isInteger(batchId)) return send(res, 400, { ok: false, error: 'A valid batchId is required.' });
  if (boxes.length > MAX_BOXES) return send(res, 400, { ok: false, error: `Too many boxes (max ${MAX_BOXES}).` });

  try {
    const found = await getBatchWithBoxes(batchId);
    if (!found || !SHIPMENT_KINDS.includes(found.batch.kind)) return send(res, 404, { ok: false, error: 'Batch not found.' });
    if (found.batch.status !== 'open') return send(res, 409, { ok: false, code: 'batch_finished', error: 'This batch is already finished — reopen it to change boxes.' });
    // A slot's label tie is kept only when its number agrees with that label
    // (resolveBoxLabel); on no PO there is nothing to tie to.
    for (const b of boxes) {
      if (!found.batch.po_id || b.poBoxId == null) { b.poBoxId = null; continue; }
      const r = await resolveBoxLabel(found.batch.po_id, { poBoxId: b.poBoxId, trackingNumber: b.trackingNumber });
      b.poBoxId = r.code ? null : r.poBoxId;
    }
    const synced = await syncBatchBoxes(batchId, boxes, user.name || user.username || '');
    // Every number on the slot list, claimed once. This runs on each blur of a
    // tracking field, so it is called constantly — the claim is what makes that free
    // after the first time.
    const nums = (synced || []).map((b) => b.tracking_number).filter(Boolean);
    if (nums.length) {
      registerWarehouseTracking(nums, { claim: claimForTracking, label: 'batches/sync-boxes' })
        .catch((e) => console.warn('[batches/sync-boxes] register:', e.message));
    }
    return send(res, 200, { ok: true, boxes: synced });
  } catch (e) {
    console.error('[batches/sync-boxes]', e.message);
    return send(res, 500, { ok: false, error: 'Could not save the boxes.' });
  }
}
