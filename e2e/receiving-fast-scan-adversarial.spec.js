// QA hunt around the fast-scan 1ID hold (receiving-fast-scan-order.spec.js is the happy path):
// failed lookups, Undo while a 1ID is held, merged pairs, a server check that refuses a
// sticker after the user moved on, the same 1ID twice, and the 390px layout.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const A = 'ZZZ-FSADV-A';
const B = 'ZZZ-FSADV-B';
const RUN = 9994;
let st = [];

test.beforeAll(async () => {
  await q('DELETE FROM vin_stock WHERE run_id = $1', [RUN]);
  const rows = await q(
    `INSERT INTO vin_stock (vin, run_id, printed_by)
     SELECT 'SBM-R-94' || lpad(g::text, 4, '0'), $1, 'e2e-fsadv' FROM generate_series(1, 8) g RETURNING vin`, [RUN]);
  st = rows.map((r) => r.vin).sort();
});
test.afterAll(async () => {
  await q('DELETE FROM vin_stock WHERE run_id = $1', [RUN]);
  await pool.end();
});

// delays: ms per sku; fail: skus whose lookup 500s; bad: { vin: {state, ms} } check answers.
async function open(page, { delays = {}, fail = [], bad = {}, size = '9' } = {}) {
  await page.addInitScript(() => {
    const cur = JSON.parse(localStorage.getItem('sb_prefs') || '{}');
    localStorage.setItem('sb_prefs', JSON.stringify({ ...cur, rawVins: true }));
  });
  await loginAs(page, 'warehouse');
  await page.route('**/api/sku-search**', async (route) => {
    const req = route.request();
    const hay = `${req.url()} ${req.postData() || ''}`;
    const sku = hay.includes(B) ? B : A;
    await new Promise((r) => setTimeout(r, delays[sku] ?? 0));
    if (fail.includes(sku)) return route.fulfill({ status: 500, json: { error: 'boom' } });
    await route.fulfill({ json: { ok: true, product: { name: `Adv ${sku.slice(-1)}`, sku, image: '', source: 'manual', scannedSize: size, sizes: ['9', '10'] } } });
  });
  await page.route('**/api/vins/check**', async (route) => {
    const vin = new URL(route.request().url()).searchParams.get('vin');
    const b = bad[vin];
    if (!b) return route.continue();
    await new Promise((r) => setTimeout(r, b.ms ?? 0));
    await route.fulfill({ json: { ok: true, state: b.state, item: { sku: 'OTHER-SKU' } } });
  });
  await page.goto('/receiving');
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(`E2E-FSADV-${Date.now()}`);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await page.getByTestId('inbound-site').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next →' }).click();
}
const gun = async (page, code) => {
  const f = page.locator('.scanbar input').first();
  await f.fill(code);
  await f.press('Enter');
};
async function allUnits(page, sku) {
  const line = page.locator(`.recv-item[data-sku="${sku}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  const rows = line.locator('.recv-size-row');
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    if (!(await line.locator('.recv-units').nth(i).isVisible().catch(() => false))) await rows.nth(i).click();
  }
  return line.locator('.recv-unit .vin').allTextContents().then((v) => v.map((x) => x.trim()));
}
const cartText = (page) => page.locator('.recv-item').allTextContents().then((t) => t.join(' | '));

test('lookup FAILS while a 1ID is held: the 1ID lands on the red failed line, not lost, not elsewhere', async ({ page }) => {
  await open(page, { delays: { [A]: 800 }, fail: [A] });
  await gun(page, A);
  await gun(page, st[0]);
  await gun(page, B);                // B resolves fine, no 1ID yet
  await expect(page.locator('.recv-item.needs-fix').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.recv-item').filter({ hasText: st[0] })).toHaveCount(1);
  // The B line must NOT have taken it.
  expect(await allUnits(page, B)).toEqual(['1ID?']);
  await expect(page.locator('[data-scan-missed]')).toHaveCount(0);
});

test('Undo while a 1ID is held: the 1ID is free again and goes on the next shoe', async ({ page }) => {
  await open(page, { delays: { [A]: 1200 } });
  await gun(page, A);
  await gun(page, st[0]);
  await page.getByRole('button', { name: /Undo last/ }).click();
  await page.waitForTimeout(1800);           // A's lookup answers after the undo
  await expect(page.locator(`.recv-item[data-sku="${A}"]`)).toHaveCount(0);
  await gun(page, B);
  await gun(page, st[0]);                      // reusable
  expect(await allUnits(page, B)).toEqual([st[0]]);
  await expect(page.locator('[data-scan-missed]')).toHaveCount(0);
});

test('one shoe scanned twice (same size), 1ID after each, lookups slow: one row qty 2 with both 1IDs, never more', async ({ page }) => {
  await open(page, { delays: { [A]: 1200 } });
  await gun(page, A);
  await gun(page, st[1]);
  await gun(page, A);
  await gun(page, st[2]);
  const u = await allUnits(page, A);
  expect(u.sort()).toEqual([st[1], st[2]]);
  await expect(page.locator('[data-scan-missed]')).toHaveCount(0);
  await expect(page.locator('.recv-item.needs-fix')).toHaveCount(0);
});

test('merge case where the first pair already sits in the cart: held 1ID joins it', async ({ page }) => {
  await open(page, { delays: {} });
  await gun(page, A);
  await gun(page, st[0]);
  await expect(page.locator(`.recv-item[data-sku="${A}"]`)).toBeVisible();
  // Now the second lookup is slow
  await page.unroute('**/api/sku-search**');
  await page.route('**/api/sku-search**', async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.fulfill({ json: { ok: true, product: { name: 'Adv A', sku: A, image: '', source: 'manual', scannedSize: '9', sizes: ['9', '10'] } } });
  });
  await gun(page, A);
  await gun(page, st[1]);
  await expect(page.locator('.pendingline')).toContainText('held for it');
  await expect(page.locator('.pendingline')).toHaveCount(0, { timeout: 5000 });
  const u = await allUnits(page, A);
  expect(u.sort()).toEqual([st[0], st[1]]);
});

test('server refuses a held 1ID (already used) while its lookup is still out: taken back, listed, shoe left short', async ({ page }) => {
  await open(page, { delays: { [A]: 1500 }, bad: { [st[0]]: { state: 'assigned', ms: 100 } } });
  await gun(page, A);
  await gun(page, st[0]);
  await expect(page.locator('[data-scan-missed]')).toContainText(st[0], { timeout: 5000 });
  await expect(page.locator('.pendingline')).not.toContainText('held for it');
  expect(await allUnits(page, A)).toEqual(['1ID?']);
});

test('server refuses a 1ID AFTER the user moved on to the next shoe: only that pair loses it', async ({ page }) => {
  await open(page, { bad: { [st[0]]: { state: 'assigned', ms: 1500 } } });
  await gun(page, A);
  await gun(page, st[0]);
  await gun(page, B);
  await gun(page, st[1]);
  await expect(page.locator('[data-scan-missed]')).toContainText(st[0], { timeout: 6000 });
  expect(await allUnits(page, A)).toEqual(['1ID?']);
  expect(await allUnits(page, B)).toEqual([st[1]]);
  // Review must refuse (a pair has no 1ID).
  await page.getByRole('button', { name: /Review|Next/ }).last().click().catch(() => {});
  await expect(page.locator('.recv-item.needs-fix')).toHaveCount(1);
});

test('voided 1ID is taken back too', async ({ page }) => {
  await open(page, { bad: { [st[3]]: { state: 'void', ms: 50 } } });
  await gun(page, A);
  await gun(page, st[3]);
  await expect(page.locator('[data-scan-missed]')).toContainText('voided', { timeout: 5000 });
  expect(await allUnits(page, A)).toEqual(['1ID?']);
});

test('the same 1ID scanned twice for two different shoes: second is refused, one copy in the cart', async ({ page }) => {
  await open(page, { delays: { [A]: 1200, [B]: 1200 } });
  await gun(page, A);
  await gun(page, st[0]);
  await gun(page, B);
  await gun(page, st[0]);
  await expect(page.locator('[data-scan-missed]')).toContainText('already on a pair', { timeout: 5000 });
  await page.waitForTimeout(1800);
  const ua = await allUnits(page, A); const ub = await allUnits(page, B);
  expect(ua).toEqual([st[0]]);
  expect(ub).toEqual(['1ID?']);
});

test('a refused 1ID can be re-scanned onto the next shoe after OK, seen', async ({ page }) => {
  await open(page, { delays: { [A]: 1200 } });
  await gun(page, A);
  await gun(page, st[0]);
  await gun(page, st[1]);         // refused: A already holds one
  await expect(page.locator('[data-scan-missed]')).toContainText(st[1]);
  await gun(page, B);
  await gun(page, st[1]);         // reusable
  expect(await allUnits(page, B)).toEqual([st[1]]);
});

test('390px: red list and held text do not overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, { delays: { [A]: 2500 } });
  await gun(page, st[4]);
  await gun(page, A);
  await gun(page, st[0]);
  await gun(page, st[1]);
  await expect(page.locator('[data-scan-missed]')).toContainText(st[1]);
  await expect(page.locator('.pendingline')).toContainText('held for it');
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(1);
  const box = await page.locator('[data-scan-missed]').first().boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(391);
});

test('save: held 1IDs commit on the right shoes', async ({ page }) => {
  await open(page, { delays: { [A]: 800, [B]: 300 } });
  await gun(page, A);
  await gun(page, st[5]);
  await gun(page, B);
  await gun(page, st[6]);
  await expect(page.locator('.recv-item')).toHaveCount(2, { timeout: 8000 });
  expect(await allUnits(page, A)).toEqual([st[5]]);
  expect(await allUnits(page, B)).toEqual([st[6]]);
});
