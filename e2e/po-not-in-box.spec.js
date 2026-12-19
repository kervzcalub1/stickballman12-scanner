// "Not in this box" on the PO receiving sheet (owner, 2026-12-19).
// The label lists pairs the box does not hold. Until now the only thing to do with such a
// row was to leave it unticked, so a box with half its label missing stayed a wall of
// "to pull" rows. The × takes the row (or the whole shoe) OFF THE SHEET — and never off the
// record: Review still counts it short against the label.
import { test, expect } from '@playwright/test';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);

const stamp = `${Date.now()}`.slice(-8);
const PO_CODE = `PO-NIB-${stamp.slice(-5)}`;
const SKU_A = `E2E-NIBA-${stamp}`;
const SKU_B = `E2E-NIBB-${stamp}`;
const UPC = `7${stamp}001`.slice(0, 12);
let poId;

test.beforeAll(async () => {
  poId = Number((await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1,'E2E NIB Supplier','shipped',1,'box') RETURNING id`, [PO_CODE]))[0].id);
  const box = (await q(`INSERT INTO po_boxes (po_id,box_number,tracking_number,status) VALUES ($1,1,$2,'shipped') RETURNING id`, [poId, `NIB${stamp}`]))[0];
  await q(`INSERT INTO po_lines (po_id,po_box_id,sku,size,name,qty_expected,upc,entered_on_behalf) VALUES
             ($1,$2,$3,'8','Not In Box Shoe A',1,NULL,true),
             ($1,$2,$3,'9','Not In Box Shoe A',1,$5,true),
             ($1,$2,$3,'10','Not In Box Shoe A',1,NULL,true),
             ($1,$2,$4,'12','Not In Box Shoe B',2,NULL,true)`, [poId, box.id, SKU_A, SKU_B, UPC]);
});

test.afterAll(async () => {
  const items = await q('SELECT id FROM items WHERE sku = ANY($1)', [[SKU_A, SKU_B]]);
  for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
  await q('DELETE FROM items WHERE sku = ANY($1)', [[SKU_A, SKU_B]]);
  await q('DELETE FROM batch_boxes WHERE batch_id IN (SELECT id FROM batches WHERE po_id = $1)', [poId]);
  await q('UPDATE purchase_orders SET received_batch_id = NULL WHERE id = $1', [poId]);
  await q('DELETE FROM batches WHERE po_id = $1', [poId]);
  await q('DELETE FROM po_lines WHERE po_id = $1', [poId]);
  await q('DELETE FROM po_boxes WHERE po_id = $1', [poId]);
  await q('DELETE FROM purchase_orders WHERE id = $1', [poId]);
  await pool.end();
});

test('× takes an expected pair or shoe off the sheet, and Review still counts it short', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Buyer") input').fill('e2e');
  await page.getByRole('button', { name: /Receive against a purchase order/i }).click();
  await page.locator('.po-picker input').fill(PO_CODE);
  await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Add items' }).first().click();

  const shoeA = page.locator('.po-manifest-item', { hasText: SKU_A });
  const shoeB = page.locator('.po-manifest-item', { hasText: SKU_B });
  const rowA = (size) => shoeA.locator('.po-manifest-size', { hasText: `size ${size} ·` });
  const gone = page.locator('[data-not-here-list]');
  const bar = page.locator('.po-scan-bar');
  await expect(shoeA.locator('.po-manifest-size')).toHaveCount(3);
  await expect(page.locator('.po-manifest-progress')).toContainText('0 of 5');

  // One pair of a shoe is not in the box: its row goes, the others stay.
  await rowA('8').locator('[data-not-here]').click();
  await expect(shoeA.locator('.po-manifest-size')).toHaveCount(2);
  await expect(gone).toContainText('1 line, 1 pair');
  await expect(gone).toContainText('still counted as short');

  // A row with a pair counted on it has no × (the − and the tick are for that).
  await rowA('10').locator('input[type="checkbox"]').check();
  await expect(rowA('10').locator('[data-not-here]')).toHaveCount(0);
  await expect(rowA('9').locator('[data-not-here]')).toHaveCount(1);

  // The whole shoe is not in the box: the card goes.
  await shoeB.locator('[data-not-here-shoe]').click();
  await expect(shoeB).toHaveCount(0);
  await expect(gone).toContainText('2 lines, 3 pairs');
  // The label still expects five: the sheet does not pretend otherwise.
  await expect(page.locator('.po-manifest-progress')).toContainText('1 of 5');

  // × on a shoe with a counted size only takes the sizes with nothing on them.
  await shoeA.locator('[data-not-here-shoe]').click();
  await expect(shoeA.locator('.po-manifest-size')).toHaveCount(1);
  await expect(rowA('10').locator('input.qty')).toHaveValue('1');
  await expect(gone).toContainText('3 lines, 4 pairs');

  // The pair turns up after all: scanning it brings its row back by itself.
  await bar.locator('input').fill(UPC);
  await bar.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(rowA('9').locator('input.qty')).toHaveValue('1');
  await expect(gone).toContainText('2 lines, 3 pairs');

  // Put back by hand.
  await gone.locator('summary').click();
  await gone.locator('.po-not-here-row', { hasText: 'size 8' }).locator('[data-put-back]').click();
  await expect(rowA('8')).toBeVisible();
  await expect(gone).toContainText('1 line, 2 pairs');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/not-in-box-sheet.png`, fullPage: true });
  await rowA('8').locator('[data-not-here]').click();

  // Review: what was taken off the sheet is still short against the label.
  await page.getByRole('button', { name: 'Review →' }).click();
  const sum = page.locator('.po-summary');
  await expect(sum.locator('.po-summary-totals')).toContainText('5 expected');
  await expect(sum.locator('.po-summary-totals')).toContainText('2 received');
  await expect(sum.locator('.po-summary-totals')).toContainText('3 missing');
  await expect(sum.locator('.po-summary-row', { hasText: SKU_B })).toHaveCount(1);
  await expect(sum.locator('.po-summary-row', { hasText: `${SKU_A}` }).filter({ hasText: 'size 8' })).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/not-in-box-review.png`, fullPage: true });
});
