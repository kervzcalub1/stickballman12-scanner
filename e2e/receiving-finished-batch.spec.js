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
});
test.afterAll(async () => {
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
