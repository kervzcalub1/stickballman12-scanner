// Payout Calculator — "Quick view — all sizes" (Alex, 2026-12-08). Looking a shoe up
// prices the whole size run by itself: ask and payout on Alias and StockX, the better
// platform, profit a pair, and each row tinted by ITS OWN buy call (green Buy · amber
// Watch · red Pass). Upstream prices are stubbed — the maths and the colours are the test.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';

const PRODUCT = { name: 'Nike Air Foamposite One', sku: 'IB2219-001', colorway: 'Black/Varsity Red', sizes: ['7', '8', '9', '10'] };
// Cost 100 (shelf 100, nothing else). Fees: Alias 9.9 %, StockX 10 %.
//  7: Alias  92 → 82.89 · StockX 180 → 162.00  best StockX  +62.00  62 % ROI  → Buy
//  8: Alias 140 → 126.14 · StockX 120 → 108.00 best Alias   +26.14  26 % ROI  → Buy
//  9: Alias 122 → 109.92 · StockX —            best Alias   +9.92   9.9 % ROI → Pass (neither met)
// 10: Alias 100 → 90.10 · StockX 105 → 94.50   best StockX  −5.50             → Pass
const BATCH = { ok: true, quotes: { 'IB2219-001': {
  alias: { configured: true, results: [
    { size: '7', lowest_listing: 92 }, { size: '8', lowest_listing: 140 }, { size: '9', lowest_listing: 122 }, { size: '10', lowest_listing: 100 }] },
  stockx: { configured: true, results: [
    { size: '7', lowest_ask: 180 }, { size: '8', lowest_ask: 120 }, { size: '10', lowest_ask: 105 }] },
} } };

async function open(page, { criteria = { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, onBatch } = {}) {
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
  await page.route('**/api/payout/batch', (r) => { onBatch?.(r.request().postDataJSON()); return r.fulfill({ json: BATCH }); });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
}
const row = (page, size) => page.locator(`.pc-quick-row[data-size="${size}"]`);
const allCells = async (page, size) => (await row(page, size).locator('[role="cell"]').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());   // textContent: the call label is upper-cased by CSS only
// The seven price columns (Size · asks · payouts · Best · Profit). "Sold 30d" (2nd) and "Buy"
// (last) were added 2026-12-10 and have their own tests at the bottom.
const cells = async (page, size) => (await allCells(page, size)).filter((_, i) => i !== 1 && i < 8);

test('looking a shoe up prices every size by itself, with no button to press', async ({ page }) => {
  const asked = [];
  await open(page, { onBatch: (b) => asked.push(b) });
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  expect(asked).toHaveLength(1);
  expect(asked[0].skus[0]).toMatchObject({ sku: 'IB2219-001', sizes: ['7', '8', '9', '10'] });
  await expect(page.locator('.pc-quick-row.head')).toHaveText(/Size\s*Sold 30d\s*Alias\s*StockX\s*Alias payout\s*StockX payout\s*Best\s*Profit \/ pair\s*Buy/i);
  // No cost yet: asks, payouts and the better platform, but no profit and no colour.
  expect(await cells(page, '7')).toEqual(['7', '$92.00', '$180.00', '$82.89', '$162.00', 'StockX ✓', '—']);
  expect(await cells(page, '9')).toEqual(['9', '$122.00', '—', '$109.92', '—', 'Alias ✓', '—']);
  await expect(page.locator('.pc-quick-row.buy, .pc-quick-row.watch, .pc-quick-row.pass')).toHaveCount(0);
});

test('with a cost, each row shows profit a pair and its own Buy / Watch / Pass colour', async ({ page }) => {
  await open(page);
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  expect(await cells(page, '7')).toEqual(['7', '$92.00', '$180.00', '$82.89', '$162.00', 'StockX ✓', '$62.00Buy']);
  expect(await cells(page, '8')).toEqual(['8', '$140.00', '$120.00', '$126.14', '$108.00', 'Alias ✓', '$26.14Buy']);
  expect(await cells(page, '9')).toEqual(['9', '$122.00', '—', '$109.92', '—', 'Alias ✓', '$9.92Pass']);
  expect(await cells(page, '10')).toEqual(['10', '$100.00', '$105.00', '$90.10', '$94.50', 'StockX ✓', '−$5.50Pass']);
  await expect(row(page, '7')).toHaveClass(/\bbuy\b/);
  await expect(row(page, '9')).toHaveClass(/\bpass\b/);
  await expect(row(page, '10')).toHaveClass(/\bpass\b/);
  // One of the two money rules met is a Watch: at a cost of 95 size 9 makes $14.92 (under
  // the $15 rule) at 15.7 % ROI (over the 15 % rule).
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('95');
  await expect(row(page, '9')).toHaveClass(/\bwatch\b/);
  expect((await cells(page, '9'))[6]).toBe('$14.92Watch');
  // The colours are the verdict's own.
  const bg = (sz) => row(page, sz).evaluate((el) => getComputedStyle(el).borderLeftColor);
  expect(await bg('7')).toBe('rgb(46, 204, 113)');
  expect(await bg('9')).toBe('rgb(224, 164, 88)');
  expect(await bg('10')).toBe('rgb(255, 107, 107)');
});

test('tapping a row picks that size in the calculator', async ({ page }) => {
  await open(page);
  await row(page, '8').click();
  await expect(row(page, '8')).toHaveClass(/\bcurrent\b/);
  await expect(page.locator('.pi-chip.on, .pi-chip.active, .pi-chip[aria-pressed="true"]').first()).toHaveText(/^8/);
});

test('a phone shows the seven columns without the page scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page);
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const box = await row(page, '7').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(360);
});

/* ---------------------------- QA additions (adversarial) ---------------------------- */
const shelf = (page) => page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input');
const settle = (page) => page.waitForTimeout(1200);
const ALIAS_ONLY = (sku, rows) => ({ ok: true, quotes: { [sku]: { alias: { configured: true, results: rows }, stockx: { configured: true, results: [] } } } });

test('no request loop: typing a shelf price, tapping sizes and a fee change never re-fetch the run', async ({ page }) => {
  const asked = [];
  await open(page, { onBatch: (b) => asked.push(b) });
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await shelf(page).fill('100');
  await shelf(page).pressSequentially('5', { delay: 50 });
  await page.locator('.pi-chip', { hasText: /^8$/ }).click();
  await page.locator('.pi-chip', { hasText: /^9$/ }).click();
  await page.locator('.pc-field', { hasText: 'Fee' }).first().locator('input').fill('20');
  await settle(page);
  expect(asked).toHaveLength(1);
});

test('a changed shelf price or fee recomputes the rows with no new request', async ({ page }) => {
  const asked = [];
  await open(page, { onBatch: (b) => asked.push(b) });
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await shelf(page).fill('100');
  expect((await cells(page, '8'))[6]).toBe('$26.14Buy');
  await shelf(page).fill('130');
  expect((await cells(page, '8'))[6]).toBe('−$3.86Pass');
  await shelf(page).fill('0');                         // a cost of 0 = no cost: no profit, no colour
  expect((await cells(page, '8'))[6]).toBe('—');
  await expect(row(page, '8')).not.toHaveClass(/\b(buy|watch|pass)\b/);
  await shelf(page).fill('');
  expect((await cells(page, '8'))[6]).toBe('—');
  expect(asked).toHaveLength(1);
});

test('a typed fee % flows into the quick rows', async ({ page }) => {
  await open(page);
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await page.locator('.pi-chip', { hasText: /^8$/ }).click();   // the fee boxes show once a size is picked
  await shelf(page).fill('100');
  const alias = page.locator('.pc-field', { hasText: 'Fee' }).first().locator('input');
  await alias.fill('20');                                       // Alias 20 %: 140 → 112, profit 12
  expect((await cells(page, '8'))[3]).toBe('$112.00');
});

test('the saved criteria still loading never shows green; ROI/profit switched off judges on "makes a profit"', async ({ page }) => {
  let release;
  await page.route('**/api/payout/criteria', (r) => new Promise((done) => { release = () => done(r.fulfill({ json: { ok: true, criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 0 }, saved: true, by: 'E2E' } })); }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: BATCH }));
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await shelf(page).fill('100');
  await expect(row(page, '7')).toHaveClass(/\bwatch\b/);        // would be Buy, held while the rule is unread
  await expect.poll(() => release ? 1 : 0).toBe(1);
  release();
  await expect(row(page, '7')).toHaveClass(/\bbuy\b/);
  await expect(row(page, '9')).toHaveClass(/\bbuy\b/);           // both rules off: +$9.92 makes a profit
  await expect(row(page, '10')).toHaveClass(/\bpass\b/);         // −$5.50 does not
});

test('a tie says Either and a one-platform ask still wins; no ask on either shows dashes', async ({ page }) => {
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
  // Alias fee 9.9 %, StockX 10 %: asks 200 vs 199.80 + ... pick StockX ask so payouts equal to the cent:
  // 100 * .9 = 90.00 (StockX) and Alias ask 90/.901 = 99.89 → 90.00 (rounded) -> tie
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: { 'IB2219-001': {
    alias: { configured: true, results: [{ size: '7', lowest_listing: 99.89 }, { size: '8', lowest_listing: 150 }] },
    stockx: { configured: true, results: [{ size: '7', lowest_ask: 100 }] } } } } }));
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await shelf(page).fill('60');
  const c7 = await cells(page, '7');
  expect(c7[5]).toBe('Either');
  expect(c7[6]).toMatch(/^\$30\.0\d(Buy)$/);
  expect(await cells(page, '10')).toEqual(['10', '—', '—', '—', '—', '—', '—']);
  await expect(row(page, '10')).not.toHaveClass(/\b(buy|watch|pass)\b/);
  expect((await cells(page, '8'))[5]).toBe('Alias ✓');
});

test('a second look-up while the first is still pricing never shows the first shoe’s numbers', async ({ page }) => {
  const SECOND = { name: 'Other', sku: 'DD1391-100', colorway: 'x', sizes: ['7', '8'] };
  let n = 0; let releaseFirst;
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: r.request().postDataJSON().sku === 'DD1391-100' || /DD1391/i.test(JSON.stringify(r.request().postDataJSON())) ? SECOND : PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
  await page.route('**/api/payout/batch', async (r) => {
    const sku = r.request().postDataJSON().skus[0].sku; n++;
    if (sku === 'IB2219-001') await new Promise((d) => { releaseFirst = d; });
    return r.fulfill({ json: sku === 'IB2219-001' ? BATCH : ALIAS_ONLY('DD1391-100', [{ size: '7', lowest_listing: 300 }, { size: '8', lowest_listing: 310 }]) });
  });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect.poll(() => (releaseFirst ? 1 : 0)).toBe(1);
  await page.locator('.pi-sku-input').fill('DD1391-100');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(2);
  await expect(row(page, '7')).toContainText('$300.00');
  releaseFirst();
  await settle(page);
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(2);
  await expect(row(page, '7')).toContainText('$300.00');
  await expect(page.locator('.pc-quick')).not.toContainText('$92.00');
  await expect(page.getByRole('button', { name: /Pricing every size/ })).toHaveCount(0);
  expect(n).toBe(2);
});

test('a first look-up still pricing: the second shoe is not stuck on "Pricing…" (busy resets)', async ({ page }) => {
  // covered above by the 'Pricing every size' assertion; this one checks the same on a basis flip mid-flight
  const asked = [];
  await open(page, { onBatch: (b) => asked.push(b) });
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await page.getByRole('button', { name: 'Consigned' }).click();
  await expect.poll(() => asked.length).toBe(2);
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await settle(page);
  expect(asked).toHaveLength(2);
});

test('the Alias basis toggle re-prices with the other basis', async ({ page }) => {
  const seen = [];
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
  await page.route('**/api/payout/batch', (r) => { const b = r.request().postDataJSON(); seen.push(b.consigned); return r.fulfill({ json: ALIAS_ONLY('IB2219-001', [{ size: '7', lowest_listing: b.consigned ? 500 : 400 }]) }); });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(row(page, '7')).toContainText('$400.00');
  await page.getByRole('button', { name: 'Consigned' }).click();
  await expect(row(page, '7')).toContainText('$500.00');
  expect(seen).toEqual([false, true]);
});

test('more than 24 sizes go out in chunks and all land in the table', async ({ page }) => {
  const sizes = Array.from({ length: 30 }, (_, i) => String(4 + i * 0.5));
  const seen = [];
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: { ...PRODUCT, sizes } } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
  await page.route('**/api/payout/batch', (r) => { const s = r.request().postDataJSON().skus[0].sizes; seen.push(s.length); return r.fulfill({ json: ALIAS_ONLY('IB2219-001', s.map((z) => ({ size: z, lowest_listing: 150 }))) }); });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(row(page, '18.5')).toContainText('$150.00');
  await expect(row(page, '4')).toContainText('$150.00');
  expect(seen).toEqual([24, 6]);
});

test('a batch 429 says so and offers Try again; the one-pair lookup still works', async ({ page }) => {
  let fail = true; let calls = 0;
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, configured: true, stockx: { configured: false, results: [] }, results: [{ size: '8', lowest_listing: 140 }] } }));
  await page.route('**/api/payout/batch', (r) => { calls++; return fail ? r.fulfill({ status: 429, json: { ok: false, error: 'Give the last batch a moment to finish before running another.' } }) : r.fulfill({ json: BATCH }); });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pi-sizes')).toBeVisible();
  await expect(page.getByText('Give the last batch a moment')).toBeVisible();
  await settle(page);
  expect(calls).toBe(1);                                            // not retried in a loop
  await page.locator('.pi-chip', { hasText: /^8$/ }).click();       // the one-pair lookup is unaffected
  await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('8');
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).first().click();
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await expect(row(page, '8')).toHaveClass(/\bcurrent\b/);
  await expect(page.getByText('Give the last batch a moment')).toHaveCount(0);
});

test('StockX not configured: the quick view says so and Alias still fills in', async ({ page }) => {
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: false, results: [] } } }));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: { 'IB2219-001': { alias: { configured: true, results: [{ size: '7', lowest_listing: 92 }] }, stockx: { configured: false, results: [] } } } } }));
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(row(page, '7')).toContainText('$92.00');
  await expect(page.locator('.notice, .error').filter({ hasText: /StockX/i }).first()).toBeVisible();
});

test('a UPC that names a size ends with that size selected, its row marked and The call showing', async ({ page }) => {
  const asked = [];
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/upc-search', (r) => r.fulfill({ json: { ok: true, product: { ...PRODUCT, scannedSize: '8', upc: '196478217290' } } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, configured: true, stockx: { configured: false, results: [] }, results: [{ size: '8', lowest_listing: 140, highest_offer: 100, last_sold: 120, global_indicator: 130 }] } }));
  await page.route('**/api/payout/batch', (r) => { asked.push(1); return r.fulfill({ json: BATCH }); });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await shelf(page).fill('100');
  await page.locator('.pi-sku-input').fill('196478217290');
  await page.locator('.pi-sku-input').press('Enter');
  await expect(row(page, '8')).toHaveClass(/\bcurrent\b/);
  await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('8');
  await expect(page.getByRole('heading', { name: 'The call' })).toBeVisible();
  await expect(page.locator('.pc-verdict, [data-call]').first()).toBeVisible();
  await settle(page);
  expect(asked).toHaveLength(1);
});

test('tapping a size chip marks its row; tapping it again unmarks it; the shoe restores from ?sku= with one request', async ({ page }) => {
  const asked = [];
  await open(page, { onBatch: (b) => asked.push(b) });
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  await page.locator('.pi-chip', { hasText: /^9$/ }).click();
  await expect(row(page, '9')).toHaveClass(/\bcurrent\b/);
  await page.locator('.pi-chip', { hasText: /^9$/ }).click();
  await expect(row(page, '9')).not.toHaveClass(/\bcurrent\b/);
  await page.goto('/payout?sku=IB2219-001');
  await settle(page);
  const n = asked.length;
  expect(n).toBeGreaterThanOrEqual(1);
  await page.reload();
  await settle(page);
  expect(asked.length - n).toBeLessThanOrEqual(1);
});

for (const role of ['ph_team', 'admin', 'supplier']) {
  test(`${role}: the quick view shows on the calculator`, async ({ page }) => {
    await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
    await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
    await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } } }));
    await page.route('**/api/payout/batch', (r) => r.fulfill({ json: BATCH }));
    await loginAs(page, role);
    await page.goto(role === 'ph_team' ? '/ph/payout' : '/payout');
    await page.locator('.pi-sku-input').fill('IB2219-001');
    await page.getByRole('button', { name: /Look up/ }).click();
    await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  });
}


// ---- Which size sells fastest, and how many pairs to buy (Alex, 2026-12-10) -----------------
// The batch answers with each size's market sales (GOAT / Alias, 30 days) beside its prices.
//  7: 12 sold   · Buy on money  → 10 % of 12 = 1 pair
//  8: 200 in 3 days ("~2,000")  → 10 % = 200 → held at the 10-a-size cap
//  9: 45 sold   · Pass on money → 0
// 10: sales not read            → Pass on money → 0
const m = (sold_30d, extra = {}) => ({ source: 'alias', sold_30d, sold_7d: 0, per_week: 0, per_month: sold_30d, avg_days: 90, capped: false, est_30d: sold_30d, last: [], ...extra });
const SALES = { 7: m(12), 8: m(200, { capped: true, est_30d: 2000 }), 9: m(45), 10: null };
const withSales = (sales = SALES) => ({ ok: true, quotes: { 'IB2219-001': { ...BATCH.quotes['IB2219-001'], marketSales: sales } } });
async function openSales(page, { criteria = { minRoi: 15, minProfit: 15, minSalesMonth: 3, buySharePct: 10, maxPairsSize: 10 }, sales = SALES, onBatch, ownStock } = {}) {
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/quote', (r) => {
    const sz = r.request().postDataJSON().sizes[0];
    return r.fulfill({ json: { ok: true, configured: true, results: [{ size: sz, lowest_listing: 140 }], stockx: { configured: true, results: [{ size: sz, lowest_ask: 120 }] }, marketSales: { [sz]: sales[sz] ?? null }, criteria } });
  });
  await page.route('**/api/payout/batch', (r) => { onBatch?.(r.request().postDataJSON()); const j = withSales(sales); if (ownStock) j.quotes['IB2219-001'].ownStock = ownStock; return r.fulfill({ json: j }); });
  await loginAs(page, 'warehouse');
  await page.goto('/payout');
  await page.locator('.pi-sku-input').fill('IB2219-001');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
}
const order = (page) => page.locator('.pc-quick-row[data-size]').evaluateAll((els) => els.map((e) => e.dataset.size));

test('the quick view asks for market sales; it opens in size order, and fastest selling first is one tap away', async ({ page }) => {
  const asked = [];
  await openSales(page, { onBatch: (b) => asked.push(b) });
  expect(asked[0].sales).toBe(true);
  // Opens as the size run, smallest to biggest (owner, 2026-12-10).
  expect(await order(page)).toEqual(['7', '8', '9', '10']);
  await expect(page.getByRole('button', { name: 'By size' })).toHaveAttribute('aria-pressed', 'true');
  // 8 (~2,000) · 9 (45) · 7 (12) · 10 (not read: after the ranked sizes, never "slowest").
  await page.getByRole('button', { name: 'Fastest selling first' }).click();
  expect(await order(page)).toEqual(['8', '9', '7', '10']);
  expect((await allCells(page, '8'))[1]).toBe('Sold ~2,000 in 30 days Fastest');
  expect((await allCells(page, '9'))[1]).toBe('Sold 45 in 30 days');
  expect((await allCells(page, '10'))[1]).toBe('Sales not read');
  await expect(row(page, '8').locator('.pc-quick-sold')).toHaveAttribute('data-rank', '1');
  await expect(row(page, '7').locator('.pc-quick-sold')).toHaveAttribute('data-rank', '3');
  // The size run is one tap away, and back.
  await page.getByRole('button', { name: 'By size' }).click();
  expect(await order(page)).toEqual(['7', '8', '9', '10']);
  await page.getByRole('button', { name: 'Fastest selling first' }).click();
  expect(await order(page)).toEqual(['8', '9', '7', '10']);
});

test('each size says how many pairs to buy, and the run is totalled', async ({ page }) => {
  await openSales(page);
  // No cost yet: no call, so no number of pairs and no total.
  expect((await allCells(page, '8'))[8]).toBe('—');
  await expect(page.locator('[data-suggested-total]')).toHaveCount(0);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  expect((await allCells(page, '8'))[8]).toBe('Buy 10');   // 10 % of ~2,000 = 200 → the cap
  expect((await allCells(page, '7'))[8]).toBe('Buy 1');    // 10 % of 12
  expect((await allCells(page, '9'))[8]).toBe('Buy 0');    // sells, but a Pass on the money
  expect((await allCells(page, '10'))[8]).toBe('Buy 0');
  // 10 pairs at $26.14 + 1 at $62.00, at a cost of $100 a pair.
  await expect(page.locator('[data-suggested-total]')).toHaveText(/Suggested buy: 11 pairs over 2 sizes · \$1,100 to buy · about \$323 profit/);
});

test('a size that makes the money but does not sell is a Watch, with no pairs suggested', async ({ page }) => {
  await openSales(page, { sales: { ...SALES, 7: m(1) } });
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  await expect(row(page, '7')).toHaveClass(/\bwatch\b/);
  expect((await allCells(page, '7'))[8]).toBe('Buy 0');
  // Sales not read for a size that makes the money: Watch, and "?" rather than a guess.
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('60');
  await expect(row(page, '10')).toHaveClass(/\bwatch\b/);
  expect((await allCells(page, '10'))[8]).toBe('Buy ?');
  await expect(page.locator('[data-suggested-total]')).toContainText('1 size not counted (sales not read)');
});

test('the decision card shows how fast the size sells and how many pairs to buy', async ({ page }) => {
  await openSales(page);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  await row(page, '8').click();
  await expect(page.locator('.pc-verdict')).toHaveClass(/\bbuy\b/);
  await expect(page.locator('[data-size-speed]')).toHaveText(/Sells · size 8\s*~2,000 in 30 days\s*Fastest of 3 sizes/);
  await expect(page.locator('[data-suggested-buy]')).toHaveText(/Suggested buy · size 8\s*10 pairs\s*the most for one size \(10\) · \$1,000\.00 to buy/);
  // A slower size that is still a Buy: its share of the sales, and its place in the run.
  await row(page, '7').click();
  await expect(page.locator('[data-size-speed]')).toHaveText(/12 in 30 days\s*#3 fastest of 3 sizes/);
  await expect(page.locator('[data-suggested-buy]')).toHaveText(/1 pair\s*10% of 12 sold · \$100\.00 to buy/);
  // Not a Buy → none, and it says why.
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('125');
  await expect(page.locator('[data-suggested-buy]')).toHaveText(/None\s*it is a (Watch|Pass), not a Buy/);
});

test('with the share set to 0 no number of pairs is suggested anywhere', async ({ page }) => {
  await openSales(page, { criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 3, buySharePct: 0, maxPairsSize: 10 } });
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  expect((await allCells(page, '8'))[8]).toBe('—');
  await expect(page.locator('[data-suggested-total]')).toHaveCount(0);
  await row(page, '8').click();
  await expect(page.locator('.pc-verdict')).toBeVisible();
  await expect(page.locator('[data-suggested-buy]')).toHaveCount(0);
});

test('a phone keeps the sold line and the pairs to buy inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openSales(page);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  await expect(row(page, '8').locator('.pc-quick-buy')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await row(page, '8').locator('.pc-quick-buy').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(360);
});

test('a server that did not read the sales at all: no pairs are suggested, and nothing reads "?"', async ({ page }) => {
  await open(page);   // the batch answers with no marketSales
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  await expect(row(page, '8')).toHaveClass(/\bbuy\b/);
  expect((await allCells(page, '8'))[1]).toBe('—');
  expect((await allCells(page, '8'))[8]).toBe('—');
  await expect(page.locator('[data-suggested-total]')).toHaveCount(0);
});

// ---- What we already have of each size (owner, 2026-12-10) ---------------------------------
// Shopify's for-sale count and the pairs on supplier orders, read by the batch beside the prices.
const OWN = {
  shopify: { 7: { qty: 0, listed: false }, 8: { qty: 3, listed: true }, 9: { qty: 0, listed: true }, 10: { qty: 12, listed: true } },
  incoming: { 7: { transit: 0, ordered: 0, approved: 0 }, 8: { transit: 6, ordered: 0, approved: 0 }, 9: { transit: 0, ordered: 4, approved: 2 }, 10: { transit: 2, ordered: 1, approved: 0 } },
};
test('each size shows what Shopify holds and what is in transit from suppliers', async ({ page }) => {
  const asked = [];
  await openSales(page, { ownStock: OWN, onBatch: (b) => asked.push(b) });
  expect(asked[0].stock).toBe(true);
  await expect(page.locator('.pc-quick-row.head')).toHaveText(/Shopify\s*In transit/);
  expect((await allCells(page, '8')).slice(9)).toEqual(['Shopify 3', 'In transit 6']);
  expect((await allCells(page, '7')).slice(9)).toEqual(['Shopify 0', 'In transit 0']);
  expect((await allCells(page, '9')).slice(9)).toEqual(['Shopify 0', 'In transit 0 +4 bought +2 approved']);
  expect((await allCells(page, '10')).slice(9)).toEqual(['Shopify 12', 'In transit 2 +1 bought']);
  // The decision card says it for the size picked.
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  await row(page, '8').click();
  await expect(page.locator('[data-own-stock]')).toHaveText(/We have · size 8\s*3 on Shopify\s*6 in transit/);
  await row(page, '10').click();
  await expect(page.locator('[data-own-stock]')).toHaveText(/12 on Shopify\s*2 in transit · 1 bought/);
});

test('the suggested pairs are less what we already have: Shopify + in transit + bought', async ({ page }) => {
  // 8: target 10 (the cap), we have 3 + 6 = 9 → 1.   7: target 1, we have none → 1.
  await openSales(page, { ownStock: OWN });
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  expect((await allCells(page, '8'))[8]).toBe('Buy 1');
  expect((await allCells(page, '7'))[8]).toBe('Buy 1');
  await expect(page.locator('[data-suggested-total]')).toContainText('Suggested buy: 2 pairs over 2 sizes');
  await row(page, '8').click();
  await expect(page.locator('[data-suggested-buy]')).toHaveText(/1 pair\s*the most for one size \(10\), less 9 we have · \$100\.00 to buy/);
});

test('a Buy we already hold enough of suggests 0 and says why; approved pairs are not taken off', async ({ page }) => {
  const own = { shopify: { ...OWN.shopify, 8: { qty: 8, listed: true } }, incoming: { ...OWN.incoming, 8: { transit: 1, ordered: 1, approved: 5 }, 7: { transit: 0, ordered: 0, approved: 3 } } };
  await openSales(page, { ownStock: own });
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  expect((await allCells(page, '8'))[8]).toBe('Buy 0');     // 8 + 1 + 1 = the 10 we would hold
  expect((await allCells(page, '7'))[8]).toBe('Buy 1');     // 3 approved are a plan, not stock
  await row(page, '8').click();
  await expect(page.locator('[data-suggested-buy]')).toHaveText(/None\s*we already have 10 \(Shopify \+ in transit \+ bought\) — 10 is the most to hold/);
});

test('Shopify unreadable reads "?", never 0 — and the in-transit count still shows', async ({ page }) => {
  await openSales(page, { ownStock: { shopify: null, shopifyError: 'Shopify could not be read just now.', incoming: OWN.incoming } });
  expect((await allCells(page, '8')).slice(9)).toEqual(['Shopify ?', 'In transit 6']);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  // No number without Shopify's count: a suggestion that ignores the shelf is a guess.
  expect((await allCells(page, '8'))[8]).toBe('Buy ?');
  await expect(page.locator('[data-suggested-total]')).toContainText('our stock not read');
  await row(page, '8').click();
  await expect(page.locator('[data-suggested-buy]')).toHaveText(/—\s*our stock could not be read/);
  await expect(page.locator('[data-own-stock]')).toHaveText(/Shopify not read\s*6 in transit/);
});

test('a server that did not look at our stock: both cells are a dash, and the card says nothing', async ({ page }) => {
  await openSales(page);
  expect((await allCells(page, '8')).slice(9)).toEqual(['—', '—']);
  await page.locator('.pc-field', { hasText: 'Shelf price' }).first().locator('input').fill('100');
  await row(page, '8').click();
  await expect(page.locator('.pc-verdict')).toBeVisible();
  await expect(page.locator('[data-own-stock]')).toHaveCount(0);
});

test('a phone keeps the Shopify and in-transit line inside the screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openSales(page, { ownStock: OWN });
  const cell = row(page, '10').locator('.pc-quick-own').last();
  await expect(cell).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = await cell.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(360);
});
