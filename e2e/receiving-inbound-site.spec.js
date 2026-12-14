// "Inbounding from" — every received shipment records WHERE it was inbounded (Manheim,
// Up to Hill, Kready's Farm, Cristine's Section). Step 1 refuses to move on until one is
// picked; the pick is stored on the batch and on every pair; Rescale does not ask.
import { test, expect } from '@playwright/test';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const SKU = `E2E-SITE-${stamp}`;
const TRACK = `E2E-SITE-${stamp}`;

test.afterAll(async () => {
  const items = await q('SELECT id, batch_id FROM items WHERE sku = $1', [SKU]);
  for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
  await q('DELETE FROM items WHERE sku = $1', [SKU]);
  for (const id of [...new Set(items.map((i) => i.batch_id))]) {
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [id]);
    await q('DELETE FROM batches WHERE id = $1', [id]);
  }
  await pool.end();
});

test('Next is refused until a site is picked, then the pick lands on the batch and its pairs', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.route('**/api/sku-search', (route) => route.fulfill({ json: { ok: true, product: { name: 'E2E Site Runner', sku: SKU, image: '', source: 'manual', scannedSize: '9', sizes: ['9'] } } }));
  await page.goto('/receiving');
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(TRACK);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();

  const site = page.getByTestId('inbound-site');
  await expect(site).toHaveValue('');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.error')).toContainText('Pick where you are inbounding from.');
  await expect(page.locator('.scanbar')).toHaveCount(0);

  await site.selectOption('kreadys_farm');
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.locator('.scanbar input').first().fill(SKU);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  await expect(page.locator(`.recv-item[data-sku="${SKU}"]`)).toBeVisible();
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await page.getByRole('button', { name: /Yes, commit/ }).click();
  await expect(page.getByText(/^Batch .* saved$/)).toBeVisible({ timeout: 20_000 });

  const items = await q('SELECT batch_id, inbound_site FROM items WHERE sku = $1', [SKU]);
  expect(items.length).toBeGreaterThan(0);
  expect(items.every((i) => i.inbound_site === 'kreadys_farm')).toBe(true);
  const [b] = await q('SELECT inbound_site FROM batches WHERE id = $1', [items[0].batch_id]);
  expect(b.inbound_site).toBe('kreadys_farm');

  // The Batch page says it.
  await page.goto(`/batches?b=${items[0].batch_id}`);
  await expect(page.locator('body')).toContainText("Inbounded from Kready's Farm");
});

test('Rescale does not ask where it is inbounded from', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/rescale');
  await expect(page.locator('.scanbar, .batch-form').first()).toBeVisible();
  await expect(page.getByTestId('inbound-site')).toHaveCount(0);
});
