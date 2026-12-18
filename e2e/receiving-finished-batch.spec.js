// A box that belongs to a batch somebody already FINISHED (docs/context/receiving.md).
// The floor scanned the whole box and was stopped at Submit: "This batch is already
// finished — reopen it to add a box." — with no way forward on that screen, so the box went
// in as a separate batch, off its order (2026-12-17). Now the finished batch is said on
// step 1 with a Reopen button, and nothing can be scanned into it until it is open.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv, loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const stamp = `${Date.now()}`;
const PO_CODE = `PO-FINB-${stamp.slice(-6)}`;
const SKU = `E2E-FINB-${stamp.slice(-6)}`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = { authorization: `Bearer ${signToken(WH)}`, 'content-type': 'application/json' };
let poId; let batchId; let batchCode;
// A plain two-box batch (no order), for the Batch page → box mode road.
let plainId; let plainCode; let plainBox1; let plainBox2;
const SKU2 = `E2E-FINC-${stamp.slice(-6)}`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [{ id: poId }] = await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1, 'E2E Finished Supplier', 'receiving', 2, 'box') RETURNING id`, [PO_CODE]);
  const [l1] = await q(`INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, 1, $2, 'shipped') RETURNING id`, [poId, `FINB1${stamp}`]);
  const [l2] = await q(`INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, 2, $2, 'shipped') RETURNING id`, [poId, `FINB2${stamp}`]);
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, entered_on_behalf) VALUES
           ($1, $2, $4, '13', 'Finished Batch Shoe', 3, true), ($1, $3, $4, '10', 'Finished Batch Shoe', 1, true)`, [poId, l1.id, l2.id, SKU]);
  // The batch was finished with box 2 received and box 1 never scanned.
  [{ id: batchId, batch_code: batchCode }] = await q(
    `INSERT INTO batches (kind, supplier_name, buyer_name, status, created_by, committed_at, date_received, po_id, expected_boxes, manifest_received)
     VALUES ('receiving', 'E2E Finished Supplier', 'e2e', 'committed', 'e2e', now(), current_date, $1, 2, true) RETURNING id, batch_code`, [poId]);
  await q('UPDATE purchase_orders SET received_batch_id = $2 WHERE id = $1', [poId, batchId]);
  await q(`INSERT INTO batch_boxes (batch_id, box_number, status, tracking_number, po_box_id, created_by) VALUES
           ($1, 1, 'pending', $2, $4, 'e2e'), ($1, 2, 'received', $3, $5, 'e2e')`, [batchId, `FINB1${stamp}`, `FINB2${stamp}`, l1.id, l2.id]);
  [{ id: plainId, batch_code: plainCode }] = await q(
    `INSERT INTO batches (kind, supplier_name, buyer_name, status, created_by, date_received, expected_boxes, manifest_received)
     VALUES ('receiving', 'E2E Finished Supplier', 'e2e', 'open', 'e2e', current_date, 2, true) RETURNING id, batch_code`);
  [{ id: plainBox1 }, { id: plainBox2 }] = await q(`INSERT INTO batch_boxes (batch_id, box_number, status, tracking_number, created_by) VALUES
           ($1, 1, 'pending', $2, 'e2e'), ($1, 2, 'pending', $3, 'e2e') RETURNING id`, [plainId, `FINC1${stamp}`, `FINC2${stamp}`]);
});
test.afterAll(async () => {
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [plainId]);
  await q('DELETE FROM items WHERE batch_id = $1', [plainId]);
  await q('DELETE FROM batch_boxes WHERE batch_id = $1', [plainId]);
  await q('DELETE FROM batches WHERE id = $1', [plainId]);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [batchId]);
  await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batch_boxes WHERE batch_id = $1', [batchId]);
  await q('UPDATE purchase_orders SET received_batch_id = NULL WHERE id = $1', [poId]);
  await q('DELETE FROM batches WHERE id = $1', [batchId]);
  await q('DELETE FROM po_lines WHERE po_id = $1', [poId]);
  await q('DELETE FROM po_boxes WHERE po_id = $1', [poId]);
  await q('DELETE FROM purchase_orders WHERE id = $1', [poId]);
  await pool.end();
});

test('add-box on a finished batch answers 409 with a code the screen can act on', async ({ request }) => {
  const r = await request.post('/api/batches/add-box', { headers: auth, data: { batchId, trackingNumber: `FINB1${stamp}`, boxNumber: 1 } });
  expect(r.status()).toBe(409);
  expect((await r.json()).code).toBe('batch_finished');
});

test('a finished batch is said on step 1, blocks the box, and reopens from there', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Buyer") input').fill('e2e');
  await page.getByRole('button', { name: /Receive against a purchase order/i }).click();
  await page.locator('.po-picker input').fill(PO_CODE);
  await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
  await expect(page.locator('.po-receive-banner')).toContainText(PO_CODE);

  const note = page.getByTestId('batch-finished');
  await expect(note).toContainText(`${batchCode} is already finished`);
  await page.getByTestId('inbound-site').selectOption('manheim');

  // The box that is still to receive cannot be opened: nothing gets scanned into a finished batch.
  await page.getByRole('button', { name: 'Add items' }).first().click();
  await expect(page.locator('.error')).toContainText(`Reopen ${batchCode}`);
  await expect(page.locator('.po-manifest')).toHaveCount(0);
  expect((await q('SELECT status FROM batches WHERE id = $1', [batchId]))[0].status).toBe('committed');

  await note.getByRole('button', { name: `Reopen ${batchCode}` }).click();
  await expect(note).toHaveCount(0);
  await expect.poll(async () => (await q('SELECT status FROM batches WHERE id = $1', [batchId]))[0].status).toBe('open');

  // Now the box opens on its own list.
  await page.getByRole('button', { name: 'Add items' }).first().click();
  await expect(page.locator('.po-manifest')).toBeVisible();
  await expect(page.locator('.po-manifest')).toContainText(SKU);
});

test('Finish batch with a box still to receive asks first (the rule, and the Batch page)', async ({ page }) => {
  const { finishPendingQuestion } = await import('../src/lib/batchFinish.js');
  expect(finishPendingQuestion([{ box_number: 1, status: 'received' }, { box_number: 2, status: 'received' }], 'B-1')).toBe('');
  expect(finishPendingQuestion([{ box_number: 2, status: 'pending' }, { box_number: 1, status: 'received' }], 'B-1')).toContain('Box 2 is not received yet. Finish B-1 anyway?');
  expect(finishPendingQuestion([{ boxNumber: 3, status: 'pending' }, { boxNumber: 1, status: 'pending' }], 'B-1')).toContain('Boxes 1, 3 are not received yet');

  // The batch is open again (previous test) with box 1 still pending.
  expect((await q('SELECT status FROM batches WHERE id = $1', [batchId]))[0].status).toBe('open');
  await loginAs(page, 'warehouse');
  await page.goto('/batches');
  await page.locator('.batch-nav-row').filter({ hasText: batchCode }).first().click();
  await expect(page.locator('.batch-page-code')).toContainText(batchCode);
  const finish = page.getByRole('button', { name: 'Finish batch' });
  await expect(finish).toBeVisible();
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await finish.click();
  expect(asked).toContain('Box 1 is not received yet');
  expect((await q('SELECT status FROM batches WHERE id = $1', [batchId]))[0].status).toBe('open');   // "Cancel" finishes nothing
  page.once('dialog', (d) => d.accept());
  await finish.click();
  await expect.poll(async () => (await q('SELECT status FROM batches WHERE id = $1', [batchId]))[0].status).toBe('committed');
});

test('box-commit refuses a batch finished after the box was added, and saves nothing', async ({ request }) => {
  await q(`UPDATE batches SET status = 'committed', committed_at = now() WHERE id = $1`, [plainId]);
  const r = await request.post('/api/batches/box-commit', { headers: auth, data: {
    batchId: plainId, boxId: Number(plainBox2), inboundSite: 'manheim',
    items: [{ name: 'E2E Finished Runner', sku: SKU2, size: '10', qty: 1, withBox: true, source: 'manual' }],
  } });
  expect(r.status()).toBe(409);
  expect((await r.json()).code).toBe('batch_finished');
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1', [plainId]))[0].n).toBe(0);
  expect((await q('SELECT status FROM batch_boxes WHERE id = $1', [plainBox2]))[0].status).toBe('pending');
  await q(`UPDATE batches SET status = 'open', committed_at = NULL WHERE id = $1`, [plainId]);
});

test('finished by someone else mid-scan: Submit offers reopen-and-submit, and the box is saved once', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/batches');
  await page.locator('.batch-nav-row').filter({ hasText: plainCode }).first().click();
  await expect(page.locator('.batch-page-code')).toContainText(plainCode);
  await page.locator('.box-row-wrap').filter({ hasText: 'Box 1' }).getByRole('button', { name: 'Add items' }).click();
  await expect(page.locator('.box-context')).toContainText('Box 1');
  await expect(page.getByTestId('batch-finished')).toHaveCount(0);   // open when the box was opened

  await page.route('**/api/items/find*', (r) => r.fulfill({ json: { ok: true, product: null, units: [] } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({
    json: { ok: true, product: { name: 'E2E Finished Runner', sku: SKU2, upc: null, image: null, brand: 'Nike', colorway: 'Black', sizes: ['9', '9.5'], gender: 'Men', source: 'alias' } },
  }));
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.locator('.scanbar input').first().fill(SKU2);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  const line = page.locator(`.recv-item[data-sku="${SKU2}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  await line.locator('.sz.need').fill('9.5');
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();

  // Another phone presses Finish batch now.
  await q(`UPDATE batches SET status = 'committed', committed_at = now() WHERE id = $1`, [plainId]);
  await page.getByRole('button', { name: /Submit box/i }).click();
  await page.getByRole('button', { name: /Yes, (commit|submit)/i }).click();
  const ask = page.getByTestId('reopen-ask');
  await expect(ask).toContainText('Nothing you scanned is lost');
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1', [plainId]))[0].n).toBe(0);
  // While the offer is up, the plain "Yes" cannot fire a second commit.
  await expect(page.getByRole('button', { name: /Yes, (commit|submit)/i })).toBeDisabled();

  await ask.getByRole('button', { name: 'Reopen the batch and submit this box' }).click();
  await expect(page.locator('.modal')).toContainText(/saved|received/i, { timeout: 15_000 });
  const boxes = await q('SELECT box_number, status, (SELECT count(*)::int FROM items i WHERE i.box_id = bx.id) AS n FROM batch_boxes bx WHERE batch_id = $1 ORDER BY box_number', [plainId]);
  expect(boxes.map((b) => [b.box_number, b.status, b.n])).toEqual([[1, 'received', 1], [2, 'pending', 0]]);
  expect((await q('SELECT status FROM batches WHERE id = $1', [plainId]))[0].status).toBe('open');   // box 2 still to come
});

test('the Batch page offers no way into a box of a finished batch — only Reopen', async ({ page }) => {
  await q(`UPDATE batches SET status = 'committed', committed_at = now() WHERE id = $1`, [plainId]);
  await loginAs(page, 'warehouse');
  await page.goto('/batches');
  await page.locator('.batch-nav-row').filter({ hasText: plainCode }).first().click();
  await expect(page.locator('.batch-page-code')).toContainText(plainCode);
  await expect(page.locator('.box-row-wrap').filter({ hasText: 'Box 2' })).toBeVisible();
  await expect(page.locator('.box-row-wrap').filter({ hasText: 'Box 2' }).getByRole('button', { name: 'Add items' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ Add box' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible();
});

test('picking another order drops the finished mark of the first one', async ({ page }) => {
  // The first order's batch is finished again (the Finish test left it committed).
  expect((await q('SELECT status FROM batches WHERE id = $1', [batchId]))[0].status).toBe('committed');
  const OTHER = `PO-FINX-${stamp.slice(-6)}`;
  const [o] = await q(`INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope) VALUES ($1, 'E2E Finished Supplier', 'shipped', 1, 'box') RETURNING id`, [OTHER]);
  const [ob] = await q(`INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, 1, $2, 'shipped') RETURNING id`, [o.id, `FINX1${stamp}`]);
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, entered_on_behalf) VALUES ($1, $2, $3, '9', 'Other Order Shoe', 1, true)`, [o.id, ob.id, SKU]);
  try {
    await loginAs(page, 'warehouse');
    await page.goto('/receiving');
    await page.locator('label:has-text("Buyer") input').fill('e2e');
    const pick = async (code) => {
      await page.getByRole('button', { name: /Receive against a purchase order|Change/i }).first().click();
      await page.locator('.po-picker input').fill(code);
      await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
      await expect(page.locator('.po-receive-banner')).toContainText(code);
    };
    await pick(PO_CODE);
    await expect(page.getByTestId('batch-finished')).toBeVisible();
    await page.locator('.po-receive-banner').getByRole('button', { name: 'Unlink' }).click();
    await expect(page.getByTestId('batch-finished')).toHaveCount(0);
    await pick(OTHER);
    await expect(page.getByTestId('batch-finished')).toHaveCount(0);
    await page.getByTestId('inbound-site').selectOption('manheim');
    await page.getByRole('button', { name: 'Add items' }).first().click();
    await expect(page.locator('.po-manifest')).toBeVisible();   // not blocked by the other order's batch
  } finally {
    await q('DELETE FROM po_lines WHERE po_id = $1', [o.id]);
    await q('DELETE FROM po_boxes WHERE po_id = $1', [o.id]);
    await q('DELETE FROM purchase_orders WHERE id = $1', [o.id]);
  }
});
