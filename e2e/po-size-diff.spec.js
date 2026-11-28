// T-1286 — the supplier's manifest is wrong about the SIZE (or the box), not about the shoe.
//
// A manifest is still required. What changes is how a wrong one is read:
//   • The same shoe in a different size than listed, the shoe's count intact, is a SIZE
//     DIFFERENCE — shown, not a discrepancy, and the order reconciles with it.
//   • The same shoe one pair light is still short by one, whatever the sizes.
//   • A pair that came in a different box than listed is `moved`, not short + extra.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';
import pg from 'pg';
import { manifestSummary } from '../src/lib/manifestScan.js';
import { autoReconcileIfClean } from '../api/_lib/db.js';
import { reconcileChipOf } from '../src/lib/postatus.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const tok = (role, uid = `e2e-${role}`) => ({ Authorization: `Bearer ${signToken({ uid, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });
const ph = tok('ph_team');

const stamp = `${Date.now()}`;
const VIN = `SBM-SZDIFF-${stamp}`;
const poIds = [];
let v = 0;

const mkPo = async (code, scope = 'box') => {
  const po = (await q(
    "INSERT INTO purchase_orders (po_code, supplier_name, status, manifest_scope) VALUES ($1,'E2E Size','receiving',$2) RETURNING id", [code, scope]))[0];
  poIds.push(Number(po.id));
  return Number(po.id);
};
const mkLabel = async (poId, n) => (await q(
  "INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1,$2,$3,'shipped') RETURNING id", [poId, n, `SZD${stamp}P${poId}B${n}`]))[0];
const mkBatch = async (poId) => {
  const b = (await q("INSERT INTO batches (batch_code, po_id, status, kind) VALUES ($1,$2,'closed','receiving') RETURNING id",
    [`B-SZDIFF-${stamp}-${poId}`, poId]))[0];
  await q('UPDATE purchase_orders SET received_batch_id = $1 WHERE id = $2', [b.id, poId]);
  return b;
};
const mkBox = async (batch, poId, n) => (await q(
  "INSERT INTO batch_boxes (batch_id, box_number, tracking_number, status) VALUES ($1,$2,$3,'received') RETURNING id",
  [batch.id, n, `SZD${stamp}P${poId}B${n}`]))[0];
const item = (batch, box, sku, size) => q(
  "INSERT INTO items (vin, batch_id, box_id, name, sku, size, status) VALUES ($1,$2,$3,$4,$5,$6,'needs_shelf')",
  [`${VIN}-${++v}`, batch.id, box.id, `Shoe ${sku}`, sku, size]);

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  const items = await q('SELECT id FROM items WHERE vin LIKE $1', [`${VIN}%`]);
  for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
  await q('DELETE FROM items WHERE vin LIKE $1', [`${VIN}%`]);
  for (const poId of poIds) {
    await q('UPDATE purchase_orders SET received_batch_id = NULL WHERE id = $1', [poId]);
    await q('DELETE FROM batch_boxes WHERE batch_id IN (SELECT id FROM batches WHERE po_id = $1)', [poId]);
    await q('DELETE FROM batches WHERE po_id = $1', [poId]);
    await q('DELETE FROM po_comments WHERE po_id = $1', [poId]);
    await q('DELETE FROM po_lines WHERE po_id = $1', [poId]);
    await q('DELETE FROM po_boxes WHERE po_id = $1', [poId]);
    await q('DELETE FROM purchase_orders WHERE id = $1', [poId]);
  }
  await pool.end();
});

test('same shoe, different size than the manifest: not a discrepancy, partially reconciled until reviewed', async ({ request, baseURL }) => {
  const poId = await mkPo(`PO-SIZE-${stamp}`);
  const l1 = await mkLabel(poId, 1);
  const line = (sku, size, qty) => q(
    'INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, entered_on_behalf) VALUES ($1,$2,$3,$4,$5,$6,true)',
    [poId, l1.id, sku, size, `Shoe ${sku}`, qty]);
  await line('DD1391-100', '9', 2);     // manifest: two Dunks, both size 9
  await line('CW2288-111', '10', 1);    // …and one AF1 size 10
  const batch = await mkBatch(poId);
  const b1 = await mkBox(batch, poId, 1);
  await item(batch, b1, 'DD1391-100', '9');
  await item(batch, b1, 'DD1391-100', '10');   // really: one of the Dunks is a 10
  await item(batch, b1, 'CW2288-111', '10');

  const r = await (await request.get(`${baseURL}/api/po/reconciliation?poId=${poId}`, { headers: ph })).json();
  expect(r.summary).toMatchObject({
    expected_units: 3, received_units: 3, shortage: 0, overage: 0, wrong_size: 0, wrong_sku: 0,
    size_diff: 2, size_diff_units: 1, clean: true,
  });
  const row = (sku, size) => r.rows.find((x) => x.sku === sku && x.size === size);
  // Expected vs received is still there to read — only the verdict changed.
  expect(row('DD1391-100', '9')).toMatchObject({ expected: 2, received: 1, flag: 'size_diff', size_swap: 1, swap_sizes: ['10'], short: 0 });
  expect(row('DD1391-100', '10')).toMatchObject({ expected: 0, received: 1, flag: 'size_diff', size_swap: 1, swap_sizes: ['9'] });
  expect(row('CW2288-111', '10').flag).toBe('match');
  // The box view says the same thing, once.
  const diffs = r.box_diffs.find((b) => b.box_number === 1);
  expect(diffs.real_diffs).toBe(0);
  expect(diffs.diffs.find((d) => d.kind === 'missing')).toMatchObject({ size: '9', resized: 1, other_sizes: ['10'] });

  // Count exact, sizes differ → PARTIALLY reconciled: never closed by the system, shown
  // as its own state, and closed by a person once the sizes are reviewed.
  expect(await autoReconcileIfClean(poId)).toBeNull();
  expect(r.po.status).toBe('receiving');
  expect(reconcileChipOf('receiving', { ...r.summary, intake_done: true })).toEqual({ cls: 'size-diff', label: 'Partially reconciled · sizes to review' });
  expect(reconcileChipOf('reconciled', r.summary).label).toBe('Reconciled');
});

test('the same shoe one pair light is still short — a size difference never hides a missing pair', async ({ request, baseURL }) => {
  const poId = await mkPo(`PO-SIZE-SHORT-${stamp}`);
  const l1 = await mkLabel(poId, 1);
  await q("INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, entered_on_behalf) VALUES ($1,$2,'DD1391-100','9','Dunk',3,true)", [poId, l1.id]);
  await q("INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, entered_on_behalf) VALUES ($1,$2,'CW2288-111','10','AF1',1,true)", [poId, l1.id]);
  const batch = await mkBatch(poId);
  const b1 = await mkBox(batch, poId, 1);
  await item(batch, b1, 'DD1391-100', '9');
  await item(batch, b1, 'DD1391-100', '10');   // 3 listed in size 9: one came as 9, one as 10, one never came
  await item(batch, b1, 'IQ5338-400', '10');   // a DIFFERENT shoe in the AF1's size is not a size difference

  const r = await (await request.get(`${baseURL}/api/po/reconciliation?poId=${poId}`, { headers: ph })).json();
  const row = (sku, size) => r.rows.find((x) => x.sku === sku && x.size === size);
  expect(row('DD1391-100', '9')).toMatchObject({ expected: 3, received: 1, flag: 'shortage', short: 1, size_swap: 1 });
  expect(row('DD1391-100', '10')).toMatchObject({ flag: 'size_diff', size_swap: 1 });
  expect(row('CW2288-111', '10').flag).toBe('shortage');
  expect(row('IQ5338-400', '10').flag).toBe('wrong_sku');
  expect(r.summary).toMatchObject({ shortage: 2, wrong_sku: 1, size_diff_units: 1, clean: false });
  expect(await autoReconcileIfClean(poId)).toBeNull();
});

test('the box check at receiving: another size of the label’s shoe does not make the box "off"', () => {
  const dunk = (sizes) => ({ key: 'a', expected: true, sku: 'DD1391-100', name: 'Dunk', sizes });
  // Label: 2 × size 9. Out of the box: one 9 and one 10.
  const swapped = manifestSummary([dunk([{ key: '9', size: '9', expectedQty: 2, qty: 1 }, { key: '10', size: '10', qty: 1 }])], { sizeBlind: true });
  expect(swapped.totals).toMatchObject({ expected: 2, received: 2, missing: 0, extra: 0, sizeDiff: 1, clean: true });
  expect(swapped.rows.map((r) => r.state)).toEqual(['size', 'size']);
  // One pair really missing: still not clean.
  const light = manifestSummary([dunk([{ key: '9', size: '9', expectedQty: 3, qty: 1 }, { key: '10', size: '10', qty: 1 }])], { sizeBlind: true });
  expect(light.totals).toMatchObject({ missing: 1, extra: 0, sizeDiff: 1, clean: false });
  // An online order is owed the size that was bought: the rule is off there.
  const online = manifestSummary([dunk([{ key: '9', size: '9', expectedQty: 2, qty: 1 }, { key: '10', size: '10', qty: 1 }])]);
  expect(online.totals).toMatchObject({ missing: 1, extra: 1, sizeDiff: 0, clean: false });
});

test('a pair that came in a different box than listed is moved, not short + extra', async ({ request, baseURL }) => {
  const poId = await mkPo(`PO-SIZE-MOVED-${stamp}`);
  const l1 = await mkLabel(poId, 1); const l2 = await mkLabel(poId, 2);
  const line = (box, sku, size, qty) => q(
    'INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, entered_on_behalf) VALUES ($1,$2,$3,$4,$5,$6,true)',
    [poId, box.id, sku, size, `Shoe ${sku}`, qty]);
  await line(l1, 'DD1391-100', '9', 2);      // slip: both Dunks in box 1
  await line(l2, 'CW2288-111', '10', 1);     // slip: the AF1 in box 2
  await line(l2, 'IQ5338-400', '11', 1);     // slip: a Kobe in box 2 — never arrives
  const batch = await mkBatch(poId);
  const b1 = await mkBox(batch, poId, 1); const b2 = await mkBox(batch, poId, 2);
  await item(batch, b1, 'DD1391-100', '9');  // really: one Dunk + the AF1 in box 1
  await item(batch, b1, 'CW2288-111', '10');
  await item(batch, b2, 'DD1391-100', '9');  // …and the other Dunk in box 2

  const r = await (await request.get(`${baseURL}/api/po/reconciliation?poId=${poId}`, { headers: ph })).json();
  // Order level: the totals are right except the one pair that really is missing.
  expect(r.summary).toMatchObject({ expected_units: 4, received_units: 3, shortage: 1, overage: 0, wrong_sku: 0 });
  const box = (n) => r.box_diffs.find((b) => b.box_number === n);
  const d = (n, sku, kind) => box(n).diffs.find((x) => x.sku === sku && x.kind === kind);
  // Box 1: a Dunk listed here came in box 2; an AF1 that came here was listed for box 2.
  expect(d(1, 'DD1391-100', 'missing')).toMatchObject({ qty: 1, moved: 1, other_boxes: [2] });
  expect(d(1, 'CW2288-111', 'extra')).toMatchObject({ qty: 1, moved: 1, other_boxes: [2] });
  expect(box(1).real_diffs).toBe(0);
  // Box 2: the same two pairs from the other side — and the Kobe, which is REALLY missing.
  expect(d(2, 'DD1391-100', 'extra')).toMatchObject({ moved: 1, other_boxes: [1] });
  expect(d(2, 'CW2288-111', 'missing')).toMatchObject({ moved: 1, other_boxes: [1] });
  expect(d(2, 'IQ5338-400', 'missing')).toMatchObject({ qty: 1, moved: 0 });
  expect(box(2).real_diffs).toBe(1);
});
