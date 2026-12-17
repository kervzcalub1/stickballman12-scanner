// Fast scanning with pre-printed 1ID stickers: shoe, 1ID, shoe, 1ID … as fast as the gun
// goes (the warehouse's ask, 2026-12-16, to clear the backlog). The rule: a 1ID belongs to
// the shoe scanned JUST BEFORE it, however slow that shoe's catalogue lookup is. Before
// this, a 1ID scanned while the lookup was still out went on an OLDER pair or was refused,
// and every sticker after it was one shoe out of step.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const A = 'ZZZ-FASTSCAN-A';
const B = 'ZZZ-FASTSCAN-B';
const RUN = 9995;
let st = [];

test.beforeAll(async () => {
  await q('DELETE FROM vin_stock WHERE run_id = $1', [RUN]);
  const rows = await q(
    `INSERT INTO vin_stock (vin, run_id, printed_by)
     SELECT 'SBM-R-95' || lpad(g::text, 4, '0'), $1, 'e2e-fastscan' FROM generate_series(1, 6) g RETURNING vin`, [RUN]);
  st = rows.map((r) => r.vin).sort();
});
test.afterAll(async () => {
  await q('DELETE FROM vin_stock WHERE run_id = $1', [RUN]);
  await pool.end();
});

// `delays`: how long each shoe's lookup takes; `sizes`: the size each scan of a SKU answers
// with, in order (so one shoe can be scanned as a 9, then as a 10).
async function open(page, { delays = {}, sizes = {} } = {}) {
  await page.addInitScript(() => {
    const cur = JSON.parse(localStorage.getItem('sb_prefs') || '{}');
    localStorage.setItem('sb_prefs', JSON.stringify({ ...cur, rawVins: true }));
  });
  await loginAs(page, 'warehouse');
  const seen = {};
  await page.route('**/api/sku-search**', async (route) => {
    const req = route.request();
    const hay = `${req.url()} ${req.postData() || ''}`;
    const sku = hay.includes(B) ? B : A;
    seen[sku] = (seen[sku] || 0) + 1;
    const size = (sizes[sku] || ['9'])[Math.min(seen[sku] - 1, (sizes[sku] || ['9']).length - 1)];
    await new Promise((r) => setTimeout(r, delays[sku] ?? 0));
    await route.fulfill({ json: { ok: true, product: { name: `Fast ${sku.slice(-1)}`, sku, image: '', source: 'manual', scannedSize: size, sizes: ['9', '10'] } } });
  });
  await page.goto('/receiving');
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(`E2E-FASTSCAN-${Date.now()}`);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await page.getByTestId('inbound-site').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Next →' }).click();
}
// A gun: the code, then Enter — no waiting for the screen in between.
const gun = async (page, code) => {
  const f = page.locator('.scanbar input').first();
  await f.fill(code);
  await f.press('Enter');
};
const vinsOn = async (page, sku) => {
  const line = page.locator(`.recv-item[data-sku="${sku}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  const rows = line.locator('.recv-size-row');
  const n = await rows.count();
  const out = {};
  for (let i = 0; i < n; i++) {
    if (!(await line.locator('.recv-units').nth(i).isVisible().catch(() => false))) await rows.nth(i).click();
  }
  return line.locator('.recv-unit .vin').allTextContents().then((v) => v.map((x) => x.trim()));
};

test('shoe, 1ID, shoe, 1ID faster than the lookups: each 1ID is on the shoe scanned before it', async ({ page }) => {
  await open(page, { delays: { [A]: 1500, [B]: 1500 } });
  await gun(page, A);
  await gun(page, st[0]);                       // A is still "Scanning…"
  await expect(page.locator('.pendingline')).toContainText(`${st[0]} held for it`);
  await gun(page, B);
  await gun(page, st[1]);
  expect(await vinsOn(page, A)).toEqual([st[0]]);
  expect(await vinsOn(page, B)).toEqual([st[1]]);
  await expect(page.locator('[data-scan-missed]')).toHaveCount(0);
  await expect(page.locator('.recv-item.needs-fix')).toHaveCount(0);
});

test('the second shoe answers first: the 1IDs still follow the scan order', async ({ page }) => {
  await open(page, { delays: { [A]: 1800, [B]: 100 } });
  await gun(page, A);
  await gun(page, st[2]);
  await gun(page, B);
  await gun(page, st[3]);
  expect(await vinsOn(page, B)).toEqual([st[3]]);
  expect(await vinsOn(page, A)).toEqual([st[2]]);
});

test('a second 1ID on one shoe scan, and a 1ID with no shoe, are refused and stay listed', async ({ page }) => {
  await open(page, { delays: { [A]: 1500 } });
  await gun(page, st[4]);                       // nothing scanned yet
  const missed = page.locator('[data-scan-missed]').first();
  await expect(missed).toContainText(st[4]);
  await expect(missed).toContainText('scan the shoe first');
  await gun(page, A);
  await gun(page, st[0]);
  await gun(page, st[1]);                       // the same shoe scan can't take two
  await expect(missed).toContainText(st[1]);
  await expect(missed).toContainText('already has its 1ID');
  expect(await vinsOn(page, A)).toEqual([st[0]]);
  // Still there after more scanning; gone only when dismissed.
  await missed.getByRole('button', { name: 'OK, seen' }).click();
  await expect(page.locator('[data-scan-missed]')).toHaveCount(0);
});

test('the 1ID goes on the size just scanned, not on an older size of that shoe still short one', async ({ page }) => {
  await open(page, { sizes: { [A]: ['9', '10'] } });
  await gun(page, A);                           // size 9 — its sticker is skipped
  const line = page.locator(`.recv-item[data-sku="${A}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  await gun(page, A);                           // size 10
  await expect(line.locator('.recv-size-row')).toHaveCount(2);
  await gun(page, st[5]);
  await expect(line).toHaveClass(/needs-fix/);  // the 9 still needs one
  // Units are listed under their size row, in row order: the 10's unit wears the 1ID and
  // the 9's still reads "1ID?".
  const rowTexts = await line.locator('.recv-size-row').allTextContents();
  const tenFirst = /10/.test(rowTexts[0]);
  const txt = await vinsOn(page, A);
  expect(txt).toEqual(tenFirst ? [st[5], '1ID?'] : ['1ID?', st[5]]);
});
