// Box submit (api/batches/box-commit), two rules:
//   1. A PO label that declared pairs and arrived EMPTY can be submitted with no items,
//      and reads short by the whole label. Any other box with no items is refused.
//   2. The save is one transaction: a failed save leaves the box pending so the retry
//      works, and two submits of one box still give exactly one winner.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-9);
const SUPPLIER = `E2E EmptyBox ${stamp}`;
const SKU = `E2E-EB-${stamp}`;
const auth = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });
const WH = auth('warehouse');
const PH = auth('ph_team');
const NO_ITEMS = 'Add at least one item before submitting the box.';

test.afterAll(async () => {
  const batches = (await q('SELECT id FROM batches WHERE supplier_name = $1', [SUPPLIER])).map((r) => r.id);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = ANY($1))', [batches]);
  await q('DELETE FROM items WHERE batch_id = ANY($1)', [batches]);
  await q('UPDATE purchase_orders SET received_batch_id = NULL WHERE supplier_name = $1', [SUPPLIER]);
  await q('DELETE FROM batch_boxes WHERE batch_id = ANY($1)', [batches]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [batches]);
  await q('DELETE FROM purchase_orders WHERE supplier_name = $1', [SUPPLIER]);
  await pool.end();
});

const pair = (extra = {}) => ({ name: 'E2E EB Shoe', sku: SKU, size: '9', cost: 90, withBox: true, ...extra });
const tracking = (tag) => `E2EEB${stamp}${tag}`;

// A per-box order, seeded with SQL (the order is the setup, not the thing under test).
// `labels` = pairs each label declares.
async function seedPo(tag, labels) {
  const [po] = await q(
    `INSERT INTO purchase_orders (supplier_name, tag_code, status, manifest_scope, expected_boxes, created_by)
     VALUES ($1, $2, 'shipped', 'box', $3, 'e2e') RETURNING id`, [SUPPLIER, `EB${stamp}${tag}`, labels.length]);
  const boxes = [];
  for (const [i, n] of labels.entries()) {
    const [l] = await q(
      `INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, $2, $3, 'shipped') RETURNING id`,
      [po.id, i + 1, tracking(`${tag}${i + 1}`)]);
    if (n) {
      await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected) VALUES ($1, $2, $3, '9', 'E2E EB Shoe', $4)`,
        [po.id, l.id, SKU, n]);
    }
    boxes.push({ labelId: Number(l.id), tracking: tracking(`${tag}${i + 1}`), number: i + 1 });
  }
  return { id: Number(po.id), labels: boxes };
}

async function openBatch(request, { expectedBoxes, poId }) {
  const r = await request.post('/api/batches/create-open', { headers: WH,
    data: { batch: { buyer: 'stickballman12', supplier: SUPPLIER, dateReceived: '2026-12-25', expectedBoxes, poId, ...(poId ? {} : { tracking: tracking('NP') }) } } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return Number((await r.json()).id);
}
async function addBox(request, batchId, data) {
  const r = await request.post('/api/batches/add-box', { headers: WH, data: { batchId, ...data } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return Number((await r.json()).box.id);
}
const addLabelBox = (request, batchId, l) => addBox(request, batchId,
  { boxNumber: l.number, trackingNumber: l.tracking, poBoxId: l.labelId });
const commit = (request, batchId, boxId, items) => request.post('/api/batches/box-commit',
  { headers: WH, data: { batchId, boxId, items } });

const boxRow = async (id) => (await q('SELECT status, received_by, received_at FROM batch_boxes WHERE id = $1', [id]))[0];
const batchStatus = async (id) => (await q('SELECT status FROM batches WHERE id = $1', [id]))[0].status;
const itemCount = async (batchId) => Number((await q('SELECT count(*) AS n FROM items WHERE batch_id = $1', [batchId]))[0].n);

async function expectRefused(request, batchId, boxId, items = []) {
  const r = await commit(request, batchId, boxId, items);
  expect(r.status(), await r.text()).toBe(400);
  expect((await r.json()).error).toBe(NO_ITEMS);
  expect((await boxRow(boxId)).status).toBe('pending');
}

test('an empty PO label box is recorded as received and the whole label counts short', async ({ request }) => {
  const po = await seedPo('A', [1, 2]);
  const batchId = await openBatch(request, { expectedBoxes: 2, poId: po.id });
  const full = await addLabelBox(request, batchId, po.labels[0]);
  expect((await commit(request, batchId, full, [pair()])).status()).toBe(200);
  const empty = await addLabelBox(request, batchId, po.labels[1]);

  // A request with no items list at all is not somebody saying "it was empty".
  const missing = await request.post('/api/batches/box-commit', { headers: WH, data: { batchId, boxId: empty } });
  expect(missing.status()).toBe(400);

  const r = await commit(request, batchId, empty, []);
  expect(r.status(), await r.text()).toBe(200);
  const body = await r.json();
  expect(body).toMatchObject({ count: 0, vins: [], autoCompleted: true });
  expect(body.reconcile).toMatchObject({ shortage: 1, expectedUnits: 3, receivedUnits: 1 });
  expect((await boxRow(empty)).status).toBe('received');
  expect(await batchStatus(batchId)).toBe('committed');
  expect(await itemCount(batchId)).toBe(1);

  const rec = await (await request.get(`/api/po/reconciliation?poId=${po.id}`, { headers: PH })).json();
  expect(rec.summary).toMatchObject({ expected_units: 3, received_units: 1, shortage: 1 });
  expect(rec.intake_done).toBe(true);
  const label2 = rec.box_diffs.find((b) => Number(b.box_number) === 2);
  expect(label2).toMatchObject({ received: true, expected_units: 2, received_units: 0 });
  expect(label2.diffs).toEqual([expect.objectContaining({ kind: 'missing', qty: 2 })]);
  expect(rec.received_boxes.find((b) => Number(b.po_label_id) === po.labels[1].labelId).units).toBe(0);

  const again = await commit(request, batchId, empty, []);
  expect(again.status()).toBe(409);
});

test('no items is still refused: no PO, a label that declared nothing, a box that is no label, a box with pairs', async ({ request }) => {
  const plain = await openBatch(request, { expectedBoxes: 2 });
  await expectRefused(request, plain, await addBox(request, plain, { boxNumber: 1, trackingNumber: tracking('NP1') }));

  const po = await seedPo('B', [1, 0]);
  const batchId = await openBatch(request, { expectedBoxes: 3, poId: po.id });
  await expectRefused(request, batchId, await addLabelBox(request, batchId, po.labels[1]));
  await expectRefused(request, batchId, await addBox(request, batchId, { boxNumber: 3, trackingNumber: tracking('STRAY') }));

  // A reopened box still holding its pair is not an empty box.
  const held = await addLabelBox(request, batchId, po.labels[0]);
  expect((await commit(request, batchId, held, [pair()])).status()).toBe(200);
  await q(`UPDATE batch_boxes SET status = 'pending' WHERE id = $1`, [held]);
  await expectRefused(request, batchId, held);
});

test('a save that fails part-way leaves the box pending, and the retry works', async ({ request }) => {
  const batchId = await openBatch(request, { expectedBoxes: 1 });
  const boxId = await addBox(request, batchId, { boxNumber: 1, trackingNumber: tracking('RB1') });
  // One sticker on two shoes: the second insert violates items.vin, after the first went in.
  const vin = `SBM-000101-${stamp}1`;
  const bad = await commit(request, batchId, boxId, [pair({ vin }), pair({ vin })]);
  expect(bad.status(), await bad.text()).toBe(409);
  expect((await bad.json()).vin).toBe(vin);
  expect(await boxRow(boxId)).toEqual({ status: 'pending', received_by: null, received_at: null });
  expect(await batchStatus(batchId)).toBe('open');
  expect(await itemCount(batchId)).toBe(0);

  const ok = await commit(request, batchId, boxId, [pair({ vin }), pair({ vin: `SBM-000101-${stamp}2` })]);
  expect(ok.status(), await ok.text()).toBe(200);
  expect(await ok.json()).toMatchObject({ count: 2, autoCompleted: true });
  expect((await boxRow(boxId)).status).toBe('received');
  expect(await batchStatus(batchId)).toBe('committed');
  const events = await q(
    `SELECT e.type, count(*)::int AS n FROM item_events e JOIN items i ON i.id = e.item_id
      WHERE i.batch_id = $1 GROUP BY e.type ORDER BY e.type`, [batchId]);
  expect(events).toEqual([{ type: 'received', n: 2 }, { type: 'scanned', n: 2 }]);
});

test('two submits of one box give one winner; two last boxes at once still finish the batch', async ({ request }) => {
  const batchId = await openBatch(request, { expectedBoxes: 1 });
  const boxId = await addBox(request, batchId, { boxNumber: 1, trackingNumber: tracking('C1') });
  const both = await Promise.all([1, 2].map(() => commit(request, batchId, boxId, [pair()])));
  expect(both.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect((await both.find((r) => r.status() === 409).json()).error).toBe('This box was already submitted.');
  expect(await itemCount(batchId)).toBe(1);

  for (let round = 0; round < 3; round++) {
    const id = await openBatch(request, { expectedBoxes: 2 });
    const boxes = [
      await addBox(request, id, { boxNumber: 1, trackingNumber: tracking(`D${round}1`) }),
      await addBox(request, id, { boxNumber: 2, trackingNumber: tracking(`D${round}2`) }),
    ];
    const res = await Promise.all(boxes.map((b) => commit(request, id, b, Array.from({ length: 20 }, () => pair()))));
    expect(res.map((r) => r.status())).toEqual([200, 200]);
    const done = await Promise.all(res.map((r) => r.json()));
    expect(done.filter((d) => d.autoCompleted)).toHaveLength(1);
    expect(await batchStatus(id)).toBe('committed');
  }
});
