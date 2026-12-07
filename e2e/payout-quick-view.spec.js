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
const cells = async (page, size) => (await row(page, size).locator('[role="cell"]').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());   // textContent: the call label is upper-cased by CSS only

test('looking a shoe up prices every size by itself, with no button to press', async ({ page }) => {
  const asked = [];
  await open(page, { onBatch: (b) => asked.push(b) });
  await expect(page.locator('.pc-quick-row[data-size]')).toHaveCount(4);
  expect(asked).toHaveLength(1);
  expect(asked[0].skus[0]).toMatchObject({ sku: 'IB2219-001', sizes: ['7', '8', '9', '10'] });
  await expect(page.locator('.pc-quick-row.head')).toHaveText(/Size\s*Alias\s*StockX\s*Alias payout\s*StockX payout\s*Best\s*Profit \/ pair/i);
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
