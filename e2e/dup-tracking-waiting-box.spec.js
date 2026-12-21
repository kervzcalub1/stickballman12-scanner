// The duplicate-tracking warning must not call a box "already received" when it is only
// WAITING (2026-12-19). A PO batch had been opened with its eight labels as box slots; one
// of those boxes was then typed into a plain receive, the warning said "already received in
// B-103507", and the box was received a second way — a plain batch the order could not see.
// Now the warning says which box of which order it is, that it has not been received, and
// offers the way there.
import { test, expect } from '@playwright/test';
import { loadEnv, loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = { authorization: `Bearer ${signToken(WH)}` };

const stamp = `${Date.now()}`.slice(-8);
const PO_CODE = `PO-DTW-${stamp.slice(-5)}`;
const SKU = `E2E-DTW-${stamp}`;
const WAITING = `1ZDTW${stamp}W`;     // a label of the PO, slot opened, nothing received
const DONE = `1ZDTW${stamp}D`;        // a plain batch that really was received
let poId; let poBatchId; let doneBatchId;

test.beforeAll(async () => {
  poId = Number((await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1,'E2E DTW Supplier','receiving',1,'box') RETURNING id`, [PO_CODE]))[0].id);
  const box = (await q(`INSERT INTO po_boxes (po_id,box_number,tracking_number,status) VALUES ($1,2,$2,'shipped') RETURNING id`, [poId, WAITING]))[0];
  await q(`INSERT INTO po_lines (po_id,po_box_id,sku,size,name,qty_expected,entered_on_behalf) VALUES ($1,$2,$3,'9','Waiting Box Shoe',1,true)`, [poId, box.id, SKU]);
  poBatchId = Number((await q(`INSERT INTO batches (kind, status, supplier_name, po_id, created_by) VALUES ('receiving','open','E2E DTW Supplier',$1,'e2e') RETURNING id`, [poId]))[0].id);
  await q(`INSERT INTO batch_boxes (batch_id, box_number, tracking_number, status, po_box_id) VALUES ($1,2,$2,'pending',$3)`, [poBatchId, WAITING, box.id]);
  doneBatchId = Number((await q(`INSERT INTO batches (kind, status, supplier_name, tracking_number, created_by, committed_at) VALUES ('receiving','committed','E2E DTW Supplier',$1,'e2e',now()) RETURNING id`, [DONE]))[0].id);
});

test.afterAll(async () => {
  await q('DELETE FROM batch_boxes WHERE batch_id = ANY($1)', [[poBatchId, doneBatchId]]);
  await q('UPDATE purchase_orders SET received_batch_id = NULL WHERE id = $1', [poId]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [[poBatchId, doneBatchId]]);
  await q('DELETE FROM po_lines WHERE po_id = $1', [poId]);
  await q('DELETE FROM po_boxes WHERE po_id = $1', [poId]);
  await q('DELETE FROM purchase_orders WHERE id = $1', [poId]);
  await pool.end();
});

test('check-tracking says when the number is a box still waiting', async ({ request }) => {
  const w = await (await request.get(`/api/batches/check-tracking?tracking=${WAITING}`, { headers: auth })).json();
  expect(w).toMatchObject({ exists: true, waitingBox: 2, poCode: PO_CODE, batchId: String(poBatchId) });
  const d = await (await request.get(`/api/batches/check-tracking?tracking=${DONE}`, { headers: auth })).json();
  expect(d).toMatchObject({ exists: true, waitingBox: null, poCode: null });
  // A pair received on the box: it is no longer waiting.
  const [{ id: bx }] = await q('SELECT id FROM batch_boxes WHERE batch_id = $1', [poBatchId]);
  await q(`INSERT INTO items (vin, batch_id, box_id, name, sku, size, status, with_box, source, created_by) VALUES ($1,$2,$3,'Waiting Box Shoe',$4,'9','needs_shelf',true,'manual','e2e')`, [`SBM-990406-${stamp}`, poBatchId, bx, SKU]);
  const r = await (await request.get(`/api/batches/check-tracking?tracking=${WAITING}`, { headers: auth })).json();
  expect(r).toMatchObject({ exists: true, waitingBox: null });
  await q('DELETE FROM items WHERE batch_id = $1', [poBatchId]);
});

test('the warning names the box and the order, and opens the order', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  const tracking = page.locator('label:has-text("Tracking #") input').first();

  // A number that really was received keeps the old wording.
  await tracking.fill(DONE);
  await expect(page.locator('[data-dup-received]')).toContainText('was already received in');
  await expect(page.locator('[data-dup-waiting]')).toHaveCount(0);

  // A box that is only waiting: which box, which order, and that it has not been received.
  await tracking.fill(WAITING);
  const warn = page.locator('[data-dup-waiting]');
  await expect(warn).toContainText('box 2');
  await expect(warn).toContainText(PO_CODE);
  await expect(warn).toContainText('not been received yet');
  await expect(page.locator('[data-dup-received]')).toHaveCount(0);

  // The button is still there after the PO suggestion was turned down.
  const no = page.getByRole('button', { name: 'No, plain receive' });
  if (await no.count()) await no.click();
  await warn.locator('[data-dup-open-po]').click();
  // Now receiving against the order: its banner shows, the warning's button is gone.
  await expect(page.getByText(PO_CODE).first()).toBeVisible();
  await expect(page.locator('[data-dup-open-po]')).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dup-waiting.png`, fullPage: true });
});
