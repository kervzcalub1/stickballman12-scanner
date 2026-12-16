// Per-scan time: each pair keeps the moment it was SCANNED into the receiving cart
// (`items.scanned_at`), not only the moment its box was saved — so Scan History can show
// when someone was actually scanning. Two pairs scanned seconds apart and saved together
// must come out with two different scan times and one save time.
import { test, expect } from '@playwright/test';
import { loadEnv, loginAs } from './helpers/auth.js';
import { newScanTimes, trackScanTimes, scanTimeFor } from '../src/lib/scanTimes.js';
import { toScannedAt } from '../api/_lib/intake.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const SKU = `E2E-SCANT-${stamp}`;
const TRACK = `E2E-SCANT-${stamp}`;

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

test('the cart stamps each pair when it is counted in, and forgets one taken back', () => {
  const roll = (v) => /^SBM-R-/.test(v);
  const st = newScanTimes();
  trackScanTimes(st, [{ sizes: [{ key: 1, qty: 1, vins: [] }] }], 1000, roll);
  trackScanTimes(st, [{ sizes: [{ key: 1, qty: 2, vins: [] }] }], 2000, roll);
  expect([scanTimeFor(st, 1, 0, null, roll), scanTimeFor(st, 1, 1, null, roll)]).toEqual([1000, 2000]);
  // A pre-printed 1ID put on later is the pair's own moment; a minted number is not a scan.
  trackScanTimes(st, [{ sizes: [{ key: 1, qty: 2, vins: ['SBM-R-000001', 'SBM-261216-000001'] }] }], 3000, roll);
  expect(scanTimeFor(st, 1, 0, 'SBM-R-000001', roll)).toBe(3000);
  expect(scanTimeFor(st, 1, 1, 'SBM-261216-000001', roll)).toBe(2000);
  // Stepped down then up again: the pair taken back loses its time, the new one gets now.
  trackScanTimes(st, [{ sizes: [{ key: 1, qty: 1, vins: ['SBM-R-000001'] }] }], 4000, roll);
  trackScanTimes(st, [{ sizes: [{ key: 1, qty: 2, vins: ['SBM-R-000001'] }] }], 5000, roll);
  expect(scanTimeFor(st, 1, 1, null, roll)).toBe(5000);
  // The sticker moved to another row keeps its time; a removed row is forgotten.
  trackScanTimes(st, [{ sizes: [{ key: 2, qty: 1, vins: ['SBM-R-000001'] }] }], 6000, roll);
  expect(scanTimeFor(st, 2, 0, 'SBM-R-000001', roll)).toBe(3000);
  expect(scanTimeFor(st, 1, 0, null, roll)).toBeNull();
});

test('the server only keeps a scan time that could be true', () => {
  const now = Date.parse('2026-12-16T17:00:00Z');
  expect(toScannedAt(now - 60_000, now)).toBe('2026-12-16T16:59:00.000Z');
  expect(toScannedAt(now + 30_000, now)).toBe('2026-12-16T17:00:00.000Z');   // small drift: clamped to now
  expect(toScannedAt(now + 10 * 60_000, now)).toBeNull();                     // a clock in the future
  expect(toScannedAt(now - 4 * 86_400_000, now)).toBeNull();                  // days old
  expect(toScannedAt('2026-12-16T16:59:00Z', now)).toBeNull();
  expect(toScannedAt(undefined, now)).toBeNull();
});

test('two pairs scanned apart and saved together keep their own scan times, and Scan History shows them', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.route('**/api/sku-search', (route) => route.fulfill({ json: { ok: true, product: { name: 'E2E Scan Time Runner', sku: SKU, image: '', source: 'manual', scannedSize: '9', sizes: ['9'] } } }));
  await page.goto('/receiving');
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(TRACK);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await page.getByTestId('inbound-site').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next →' }).click();

  const scan = async () => {
    await page.locator('.scanbar input').first().fill(SKU);
    await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  };
  await scan();
  await expect(page.locator(`.recv-item[data-sku="${SKU}"]`)).toBeVisible();
  await page.waitForTimeout(3000);
  await scan();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await page.getByRole('button', { name: /Yes, commit/ }).click();
  await expect(page.getByText(/^Batch .* saved$/)).toBeVisible({ timeout: 20_000 });

  const items = await q('SELECT vin, created_at, scanned_at FROM items WHERE sku = $1 ORDER BY scanned_at', [SKU]);
  expect(items.length).toBe(2);
  expect(items.every((i) => i.scanned_at && i.scanned_at <= i.created_at)).toBe(true);
  expect(items[1].scanned_at - items[0].scanned_at).toBeGreaterThanOrEqual(2500);
  expect(+items[0].created_at).toBe(+items[1].created_at);

  // Scan History: each pair says when it was scanned; the log can be read oldest first.
  await page.goto('/my-scans');
  const rows = page.locator('.myscans-row', { hasText: SKU });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(/scanned \d{1,2}:\d{2}:\d{2} [AP]M EST · box saved/);
  await expect(rows.first()).toContainText(items[1].vin);          // newest first
  await page.getByLabel('Order by time').selectOption('old');
  await expect(page).toHaveURL(/order=old/);
  const all = page.locator('.myscans-row');
  const n = await all.count();
  const texts = await all.allTextContents();
  const a = texts.findIndex((t) => t.includes(items[0].vin)); const b = texts.findIndex((t) => t.includes(items[1].vin));
  expect(n).toBeGreaterThanOrEqual(2);
  expect(a).toBeLessThan(b);
});
