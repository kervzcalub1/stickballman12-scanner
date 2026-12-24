// New Inventory counter-check filters (2026-12-25): "Still missing" chips + Supplier.
// The point is that a line with something left to type or tick cannot hide among the
// finished ones — so the rule (phMissing) is tested on its own, then the page.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { phMissing } from '../src/lib/ph.js';
import { customRange, estToday } from '../src/lib/format.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const wh = () => ({ Authorization: `Bearer ${signToken({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E WH', role: 'warehouse' })}` });
const SUP_A = 'E2E MissFilter Supplier A';
const SUP_B = 'E2E MissFilter Supplier B';
const TAG = `E2E-MF-${Date.now().toString(36)}`;

test.afterAll(async () => {
  await q(`DELETE FROM items WHERE batch_id IN (SELECT id FROM batches WHERE supplier_name = ANY($1))`, [[SUP_A, SUP_B]]);
  await q(`DELETE FROM batches WHERE supplier_name = ANY($1)`, [[SUP_A, SUP_B]]);
  await pool.end();
});

async function receive(request, supplier, sku, n) {
  const items = Array.from({ length: n }, () => ({ name: 'E2E MissFilter Runner', sku, size: '9', cost: 90, withBox: true }));
  const r = await request.post('/api/batches/commit', {
    headers: wh(),
    data: { kind: 'receiving', batch: { supplier, tracking: `${TAG}-${Math.random()}` }, items, issues: [] },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
}

test('phMissing: any size blank counts; N/A stores, sold and held rows are missing nothing', () => {
  const all = { added_to_intel_inv: true, synced_alias: true, synced_stockx: true, synced_shopify: true };
  const size = (o) => ({ size: '9', qty: 1, cost: 90, price: 120, global_indicator: 100, ...all, ...o });
  expect([...phMissing({ photo_count: 2, sizes: [size()] })]).toEqual([]);
  // One size of two with no price, and one pair of a size (priceBlank) — both count.
  expect(phMissing({ photo_count: 1, sizes: [size(), size({ price: null })] }).has('noprice')).toBe(true);
  expect(phMissing({ photo_count: 1, sizes: [size({ priceBlank: true })] }).has('noprice')).toBe(true);
  // Blank cost is missing, $0 is an answer.
  expect(phMissing({ photo_count: 1, sizes: [size({ cost: null })] }).has('nocost')).toBe(true);
  expect(phMissing({ photo_count: 1, sizes: [size({ cost: 0 })] }).has('nocost')).toBe(false);
  // GOAT only: Alias is the one store that applies.
  const goat = phMissing({ photo_count: 1, goat_only: true, sizes: [size({ added_to_intel_inv: false, synced_stockx: false, synced_shopify: false, synced_alias: false })] });
  expect([...goat]).toEqual(['noalias']);
  expect(phMissing({ photo_count: 0, sizes: [size()] }).has('nophoto')).toBe(true);
  // Nobody can edit these any more, so nothing is "missing" on them.
  expect(phMissing({ status: 'sold', photo_count: 0, sizes: [size({ price: null })] }).size).toBe(0);
  expect(phMissing({ waitlisted: true, photo_count: 0, sizes: [size({ price: null })] }).size).toBe(0);
});

test('Still missing chips and Supplier narrow the lines, live in the URL, and clear', async ({ page, request }) => {
  page.on('pageerror', (err) => { throw err; });
  const skuA = `${TAG}-A`; const skuB = `${TAG}-B`;
  await receive(request, SUP_A, skuA, 2);   // nothing typed yet
  await receive(request, SUP_B, skuB, 1);   // priced and on II, three stores to go
  await q(`UPDATE items SET price = 120, global_indicator = 100, added_to_intel_inv = true WHERE sku = $1`, [skuB]);

  await loginAs(page, 'ph_team');
  await page.goto(`/ph/new-inventory?st=pending,in_progress&q=${TAG}`);
  const rows = page.locator('.ph-trow');
  await expect(rows).toHaveCount(2);
  const chip = (k) => page.locator(`[data-testid="ph-miss-filter"] [data-miss="${k}"]`);

  await chip('noprice').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(skuA);
  expect(page.url()).toContain('miss=noprice');
  // A refresh keeps the view.
  await page.reload();
  await expect(rows).toHaveCount(1);
  await expect(chip('noprice')).toHaveAttribute('aria-pressed', 'true');

  // Several ticked = a line missing ANY of them: both lines are still off Alias.
  await chip('noalias').click();
  await expect(rows).toHaveCount(2);
  await chip('noalias').click();
  await chip('noprice').click();
  await chip('noii').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(skuA);

  await page.getByTestId('ph-filters-clear').click();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('ph-sup-filter').selectOption(SUP_B);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(skuB);
  // Nothing of this supplier is missing a price: the empty state says so, not "not found".
  await chip('noprice').click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByText('No lines match the filters above')).toBeVisible();
});

test('customRange: ordered, capped, and the end just edited is the one kept', () => {
  expect(customRange('2026-12-20', '2026-12-25')).toEqual(['2026-12-20', '2026-12-25']);
  expect(customRange('2026-12-20', '')).toEqual(['2026-12-20', '2026-12-20']);
  expect(customRange('', 'nope')).toBe(null);
  // The right shape is not enough: an impossible day never reaches the server.
  expect(customRange('2026-99-99', '2026-99-99')).toBe(null);
  expect(customRange('2026-02-30', '2026-03-02')).toEqual(['2026-03-02', '2026-03-02']);
  // Crossed: the end that moved wins.
  expect(customRange('2026-12-28', '2026-12-25', 'from')).toEqual(['2026-12-28', '2026-12-28']);
  expect(customRange('2026-12-28', '2026-12-25', 'to')).toEqual(['2026-12-25', '2026-12-25']);
  // Too long: 92 days inclusive, the other end is pulled in (across a year end).
  expect(customRange('2026-01-01', '2026-12-25', 'to')).toEqual(['2026-09-25', '2026-12-25']);
  expect(customRange('2026-11-15', '2027-06-01', 'from')).toEqual(['2026-11-15', '2027-02-14']);
});

test('Custom date range: From / To pick the days, live in the URL', async ({ page, request }) => {
  page.on('pageerror', (err) => { throw err; });
  const sku = `${TAG}-C`;
  await receive(request, SUP_A, sku, 1);
  const today = estToday();
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/new-inventory?st=pending,in_progress&q=${sku}`);
  const rows = page.locator('.ph-trow');
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: 'Custom', exact: true }).click();
  // Starts from the month that was on screen, so nothing jumps.
  await expect(page.getByTestId('cal-from')).toHaveValue(`${today.slice(0, 8)}01`);
  await expect(rows).toHaveCount(1);
  await page.getByTestId('cal-from').fill(today);
  await page.getByTestId('cal-to').fill(today);
  await expect(rows).toHaveCount(1);
  expect(page.url()).toContain('dm=custom');
  expect(page.url()).toContain(`df=${today}`);
  await page.reload();
  await expect(page.getByTestId('cal-from')).toHaveValue(today);
  await expect(rows).toHaveCount(1);
  // A range that ends before today does not hold a pair received today.
  await page.getByTestId('cal-from').fill('2020-01-01');
  await expect(page.getByTestId('cal-to')).toHaveValue('2020-04-01'); // To followed: 92 days from the From just typed
  await expect(rows).toHaveCount(0);
});
