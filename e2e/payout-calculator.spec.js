// Payout Calculator (/payout) — the money math is the point, so the tests assert
// the numbers on screen, not just that the page renders. Hand-checked scenario:
// $150 shelf, 30% store, 10% promo, 5% gift card, $10 coupon, 2% cashback, 8% tax,
// $5 tip → $89.56 final cost; an Alias sale of $180 at 9.9% pays out $162.18.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';

// The rates persist per device (prefs.js). Playwright gives each test its own
// context, so localStorage already starts empty — do NOT clear it via addInitScript,
// which re-runs on every navigation and would wipe the prefs a reload is meant to
// prove survived.
async function openCalc(page, role = 'warehouse') {
  // These tests are about the money maths. The market-sales criterion (purchasing-criteria.spec.js)
  // is switched off here, so a call is the money's alone, as it was when they were written.
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await loginAs(page, role);
  await page.goto('/payout');
  await expect(page.locator('.topbar .brand')).toContainText('Payout Calculator');
}

const field = (page, label) => page.locator('.pc-field', { hasText: label }).first().locator('input');

async function fillScenario(page) {
  await field(page, 'Shelf price').fill('150');
  await field(page, 'Tax').fill('8');
  await field(page, 'Store discount').fill('30');
  await field(page, 'Promo / birthday').fill('10');
  await field(page, 'Gift card').fill('5');
  await field(page, 'Coupon').fill('10');
  await field(page, 'Cashback').fill('2');
  await field(page, 'Tip').fill('5');
}

test('the discount stack compounds, then coupon, then tax', async ({ page }) => {
  await openCalc(page);
  await fillScenario(page);
  // 150 → 105 → 94.50 → 89.775 → −10 coupon = 79.775; +8% tax +$5 tip −2% cashback.
  await expect(page.locator('.pc-stat').filter({ hasText: 'Final cost' }).locator('.pc-stat-val')).toHaveText('$89.56');
  await expect(page.locator('.pc-stat').filter({ hasText: 'Saved off sticker' }).locator('.pc-stat-val')).toHaveText('$71.82');
});

test('a sale price turns into payout, profit and ROI at the default fee', async ({ page }) => {
  await openCalc(page);
  await fillScenario(page);
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('180');
  // 180 − 9.9% = 162.18 payout; 162.18 − 89.5615 cost = 72.62 profit.
  await expect(alias.locator('.pc-break-total', { hasText: 'Payout' }).locator('.pc-break-val')).toHaveText('$162.18');
  await expect(alias.locator('.pc-profit', { hasText: 'Profit' }).locator('.pc-break-val')).toHaveText('$72.62');
});

// The markup box only exists while the switch is on — see below for why.
async function markupOn(page) {
  await page.locator('.pc-markup-switch').getByRole('button', { name: 'On' }).click();
}

test('markup is off by default, and its box is not even there', async ({ page }) => {
  await openCalc(page);
  // A markup box sitting there with a number in it that isn't being applied would be
  // worse than no box: it reads as though it counts.
  await expect(page.locator('.pc-field', { hasText: 'Markup' })).toHaveCount(0);
  await markupOn(page);
  await expect(page.locator('.pc-field', { hasText: 'Markup' })).toHaveCount(2); // one per platform
});

test('a markup rides on top of the sale price, and the fee is a cut of the total', async ({ page }) => {
  await openCalc(page);
  await markupOn(page);
  await field(page, 'Shelf price').fill('89');
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('130');
  // No markup yet: 130 − 9.9% = 117.13, − 89 cost = 28.13.
  await expect(alias.locator('.pc-break-total', { hasText: 'Payout' }).locator('.pc-break-val')).toHaveText('$117.13');

  await alias.locator('.pc-field', { hasText: 'Markup' }).locator('input').fill('10');
  // sale + markup − fees = payout. 130 + 13 = 143; the fee is 9.9% of 143 ($14.16),
  // NOT of the 130 it started from — the platform takes its cut of the real sale.
  await expect(alias.locator('tr', { hasText: 'Markup' }).locator('.pc-break-val')).toHaveText('+$13.00');
  await expect(alias.locator('tr', { hasText: 'Listed at' }).locator('.pc-break-val')).toHaveText('$143.00');
  await expect(alias.locator('tr', { hasText: 'Fees' }).locator('.pc-break-val')).toHaveText('−$14.16');
  await expect(alias.locator('.pc-break-total', { hasText: 'Payout' }).locator('.pc-break-val')).toHaveText('$128.84');
  await expect(alias.locator('.pc-profit', { hasText: 'Profit' }).locator('.pc-break-val')).toHaveText('$39.84');
});

test('the markup is per platform — it does not leak across', async ({ page }) => {
  await openCalc(page);
  await markupOn(page);
  await field(page, 'Shelf price').fill('89');
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  const stockx = page.locator('.pc-payout', { hasText: 'StockX' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('130');
  await stockx.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('130');
  await alias.locator('.pc-field', { hasText: 'Markup' }).locator('input').fill('10');
  await expect(alias.locator('tr', { hasText: 'Listed at' })).toHaveCount(1);
  await expect(stockx.locator('tr', { hasText: 'Listed at' })).toHaveCount(0);
});

test('with markup OFF the call is the market’s, whatever is typed in the box', async ({ page }) => {
  await openCalc(page);
  // $100 cost, $118 sale → 118 − 9.9% = 106.32, profit 6.32, 6.3% ROI → Pass.
  await field(page, 'Shelf price').fill('100');
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('118');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Pass');
  // Type a markup, then switch it off: the number is remembered but not applied, and
  // nothing about the call moves.
  await markupOn(page);
  await alias.locator('.pc-field', { hasText: 'Markup' }).locator('input').fill('40');
  await page.locator('.pc-markup-switch').getByRole('button', { name: 'Off' }).click();
  await expect(page.locator('.pc-verdict-call')).toHaveText('Pass');
  await expect(alias.locator('.pc-profit', { hasText: 'Profit' }).locator('.pc-break-val')).toHaveText('$6.32');
  await expect(page.locator('.pc-markup-alert')).toHaveCount(0);
});

test('with markup ON the call follows it — and says loudly that it did', async ({ page }) => {
  await openCalc(page);
  await field(page, 'Shelf price').fill('100');
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('118');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Pass');

  await markupOn(page);
  await alias.locator('.pc-field', { hasText: 'Markup' }).locator('input').fill('40');
  // 118 × 1.4 = 165.20 → −9.9% = 148.85 payout → 48.85 profit, 48.8% ROI → Buy.
  await expect(alias.locator('.pc-profit', { hasText: 'Profit' }).locator('.pc-break-val')).toHaveText('$48.85');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');

  // …and the screen refuses to let that pass unremarked. A warning that doesn't name
  // what changed just makes people distrust the panel, so it quotes both answers.
  const alert = page.locator('.pc-markup-alert');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Markup changed this call');
  await expect(alert).toContainText('At the market price it’s a');
  await expect(alert).toContainText('$6.32');   // what it pays without the markup
  await expect(alert).toContainText('$48.85');  // what it pays with it
  await expect(page.locator('.pc-verdict.markup-moved')).toHaveCount(1);
});

test('a markup that does NOT change the call gets a quiet line, not the alarm', async ({ page }) => {
  await openCalc(page);
  // $89 cost, $130 sale → $28.13 profit at 31.6% ROI → already a Buy without any markup.
  await field(page, 'Shelf price').fill('89');
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('130');
  await markupOn(page);
  await alias.locator('.pc-field', { hasText: 'Markup' }).locator('input').fill('10');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
  // A note that fires every time is a note nobody reads.
  await expect(page.locator('.pc-markup-alert')).toHaveCount(0);
  await expect(page.locator('.pc-verdict')).toContainText('the call is the same at the market price');
});

test('a blank fee box means the default rate, never 0%', async ({ page }) => {
  await openCalc(page);
  await field(page, 'Shelf price').fill('100');
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('200');
  // Left blank => 9.9%, so fees are $19.80 and the payout is NOT the full $200.
  await expect(alias.locator('tr', { hasText: 'Fees' }).locator('.pc-break-val')).toHaveText('−$19.80');
  await alias.locator('.pc-field', { hasText: 'Fee' }).locator('input').fill('1.5');
  await expect(alias.locator('tr', { hasText: 'Fees' }).locator('.pc-break-val')).toHaveText('−$3.00');
});

test('the call needs BOTH thresholds — profit alone is only a Watch', async ({ page }) => {
  await openCalc(page);
  const alias = page.locator('.pc-payout', { hasText: 'Alias' });
  // $500 cost, $600 sale → $540 payout, $40 profit (clears $15) but only 8% ROI.
  await field(page, 'Shelf price').fill('500');
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('600');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
  // Same $40 profit on a $100 pair is 40% ROI — both thresholds, so it's a Buy.
  await field(page, 'Shelf price').fill('100');
  await alias.locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('155.5');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
});

test('no call at all until there is a cost AND a price', async ({ page }) => {
  await openCalc(page);
  await expect(page.locator('.pc-verdict')).toHaveCount(0);
  await field(page, 'Shelf price').fill('100');
  await expect(page.locator('.pc-verdict')).toHaveCount(0); // cost but no sale price
  await page.locator('.pc-payout', { hasText: 'Alias' }).locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('200');
  await expect(page.locator('.pc-verdict')).toHaveCount(1);
});

test('rates stick per device, per-pair amounts do not', async ({ page }) => {
  await openCalc(page);
  await field(page, 'Tax').fill('8.25');
  await field(page, 'Store discount').fill('40');
  await field(page, 'Shelf price').fill('150');
  await page.reload();
  await expect(field(page, 'Tax')).toHaveValue('8.25');
  await expect(field(page, 'Store discount')).toHaveValue('40');
  await expect(field(page, 'Shelf price')).toHaveValue(''); // per pair — must not carry over
});

test('PH and admin reach the same calculator', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto('/ph/payout');
  await expect(page.locator('.topbar .brand')).toContainText('Payout Calculator');
});

/* ------------------------------------------------------------------ */
/* Live market strips. The quote endpoint is STUBBED here: these tests  */
/* are about what the screen does with an answer, and hanging them off  */
/* the real Alias/StockX APIs would make them fail for reasons that     */
/* have nothing to do with this code.                                   */
/* ------------------------------------------------------------------ */

const PRODUCT = { name: 'Nike Dunk Low Panda', sku: 'DD1391-100', colorway: 'White/Black', sizes: ['9', '10', '10.5'] };

async function stubLookup(page, quote) {
  await page.route('**/api/sku-search', (route) =>
    route.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
  await page.route('**/api/payout/quote', (route) => route.fulfill({ json: quote }));
}

async function pickSize(page, size = '10') {
  await page.locator('.pi-sku-input').fill('DD1391-100');
  await page.getByRole('button', { name: /Look up/ }).click();
  await page.locator('.pi-chip', { hasText: new RegExp(`^${size}$`) }).click();
}

const ALIAS_ROW = { size: '10', global_indicator: 100, price: 120, lowest_listing: 130, highest_offer: 90, last_sold: 118 };

const saleBox = (page, platform) => page.locator('.pc-payout', { hasText: platform })
  .locator('.pc-field', { hasText: 'Sale price' }).locator('input');

test('the lowest ask fills each sale price by itself, per platform', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: true, results: [{ size: '10', lowest_ask: 145, highest_bid: 101, earn_more: 152, sell_faster: 144 }] },
  });
  await pickSize(page);
  // No tap needed: each platform takes ITS OWN lowest ask, so there's a verdict on
  // screen the moment the market lands. Crossing these would price off the wrong market.
  await expect(saleBox(page, 'Alias')).toHaveValue('130');
  await expect(saleBox(page, 'StockX')).toHaveValue('145');
  // And the strip says WHICH number is in play, so an auto-filled price can't read as
  // one somebody typed.
  const strips = page.locator('.pc-market');
  await expect(strips.first().locator('.pc-market-cell.on')).toContainText('Lowest ask');
  await expect(strips.nth(1).locator('.pc-market-cell.on')).toContainText('Lowest ask');
});

test('tapping another cell overrides the default, and moves the highlight', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: true, results: [{ size: '10', lowest_ask: 145, highest_bid: 101, earn_more: 152, sell_faster: 144 }] },
  });
  await pickSize(page);
  const strips = page.locator('.pc-market');
  await strips.first().locator('.pc-market-cell', { hasText: 'Last sold' }).click();
  await expect(saleBox(page, 'Alias')).toHaveValue('118');
  await expect(strips.first().locator('.pc-market-cell.on')).toContainText('Last sold');
  // StockX is untouched — the two strips fill two different boxes.
  await expect(saleBox(page, 'StockX')).toHaveValue('145');
  await strips.nth(1).locator('.pc-market-cell', { hasText: 'Highest bid' }).click();
  await expect(saleBox(page, 'StockX')).toHaveValue('101');
});

test('a typed sale price wins, and no cell claims to be the one in use', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: true, results: [{ size: '10', lowest_ask: 145, highest_bid: 101 }] },
  });
  await pickSize(page);
  // Wait for the quote's auto-fill first: typing before it lands gets overwritten by it,
  // which is the look-up doing its job, not the thing under test (was a 1-in-3 flake).
  await expect(saleBox(page, 'Alias')).toHaveValue('130');
  await saleBox(page, 'Alias').fill('177');
  await expect(page.locator('.pc-market').first().locator('.pc-market-cell.on')).toHaveCount(0);
});

test('with StockX unconfigured the Alias half still works, and the screen says why', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: false, results: [] },
  });
  await pickSize(page);
  await expect(page.locator('.pc-market')).toHaveCount(1); // Alias only
  await expect(page.locator('.pc-payout', { hasText: 'StockX' })).toContainText('aren’t configured');
  await expect(saleBox(page, 'Alias')).toHaveValue('130');
  // Nothing to fill the StockX box from, so it stays empty rather than borrowing Alias's.
  await expect(saleBox(page, 'StockX')).toHaveValue('');
});

test('a StockX outage is reported, not read as "no market"', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: true, results: [], error: 'StockX prices are unavailable right now.' },
  });
  await pickSize(page);
  await expect(page.locator('.notice', { hasText: 'unavailable' })).toBeVisible();
});

test('a catalogue near-miss warns instead of pricing the wrong colourway', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: true, results: [{ size: '10', lowest_ask: 400, highest_bid: 300, inexact: true, title: 'Nike Dunk Low Reverse Panda' }] },
  });
  await pickSize(page);
  await expect(page.locator('.pc-market-note')).toContainText('Reverse Panda');
});

test('StockX with no market for the size says exactly that', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, {
    ok: true, configured: true, results: [ALIAS_ROW],
    stockx: { configured: true, results: [] },
  });
  await pickSize(page);
  await expect(page.getByText('StockX has no market for size 10.')).toBeVisible();
});

/* ------------------------------------------------------------------ */
/* Alias basis. This screen defaults to "With You" while every other    */
/* pricing surface defaults to consigned — the divergence is deliberate */
/* and worth pinning, because the two bases differ by real money        */
/* ($120 vs $105 ask on FZ9033-102 size 11).                            */
/* ------------------------------------------------------------------ */

test('the calculator asks Alias for "With You" pricing by default', async ({ page }) => {
  await openCalc(page);
  const sent = [];
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
  await page.route('**/api/payout/quote', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, configured: true, results: [ALIAS_ROW], stockx: { configured: false, results: [] } } });
  });
  await pickSize(page);
  // consigned:false IS the "With You" basis — the flag the server reads.
  expect(sent[0].consigned).toBe(false);
});

test('switching basis re-prices the size instead of relabelling a stale number', async ({ page }) => {
  await openCalc(page);
  const sent = [];
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
  await page.route('**/api/payout/quote', (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    // Consigned quotes higher than With You, exactly as Alias does in real life.
    const ask = body.consigned ? 120 : 105;
    return route.fulfill({ json: {
      ok: true, configured: true,
      results: [{ ...ALIAS_ROW, lowest_listing: ask }],
      stockx: { configured: false, results: [] },
    } });
  });
  await pickSize(page);
  await expect(page.locator('.pc-market-cell', { hasText: 'Lowest ask' })).toContainText('$105.00');
  await page.locator('.seg-btn', { hasText: 'Consigned' }).click();
  await expect(page.locator('.pc-market-cell', { hasText: 'Lowest ask' })).toContainText('$120.00');
  expect(sent.map((b) => b.consigned)).toEqual([false, true]);
  // The strip names the basis, so a screenshot of it can't be misread later.
  await expect(page.locator('.pc-market-head').first()).toContainText('Consigned');
});

test('the basis survives a refresh, like the shoe does', async ({ page }) => {
  await openCalc(page);
  // The toggle lives with the size chips — it governs what a tap fetches — so it only
  // exists once a shoe is loaded. Look one up first.
  await stubLookup(page, { ok: true, configured: true, results: [ALIAS_ROW], stockx: { configured: false, results: [] } });
  await page.locator('.pi-sku-input').fill('DD1391-100');
  await page.getByRole('button', { name: /Look up/ }).click();
  await page.locator('.seg-btn', { hasText: 'Consigned' }).click();
  await expect(page).toHaveURL(/basis=consigned/);
  await page.reload();
  await page.locator('.pi-sku-input').press('Enter'); // re-resolve the shoe after reload
  await expect(page.locator('.seg-btn', { hasText: 'Consigned' })).toHaveAttribute('aria-pressed', 'true');
});

/* ------------------------------------------------------------------ */
/* Liquidity auto-fill from measured sales velocity.                    */
/* ------------------------------------------------------------------ */

const withVelocity = (velocity) => ({
  ok: true, configured: true, results: [ALIAS_ROW],
  stockx: { configured: false, results: [] }, velocity,
});

test('the liquidity band fills itself from our sales, and says why', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, withVelocity({ sold: 16, days: 30, per_week: 3.7, liquidity: 'weekly', channels: { GOAT: 11, StockX: 5 } }));
  await pickSize(page);
  await expect(page.locator('.seg-btn', { hasText: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
  // A picker that fills itself and doesn't explain why is a number nobody trusts —
  // and this one drives the risk band on the verdict.
  await expect(page.locator('.pc-liq-why')).toContainText('16 sold in 30 days');
  await expect(page.locator('.pc-liq-why')).toContainText('3.7/week');
  // The channel split is the part that tells someone where to list next.
  await expect(page.locator('.pc-liq-why')).toContainText('GOAT 11');
});

test('a deliberate choice survives the next lookup on the same shoe', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, withVelocity({ sold: 16, days: 30, per_week: 3.7, liquidity: 'weekly', channels: { GOAT: 11, StockX: 5 } }));
  await pickSize(page);
  await expect(page.locator('.seg-btn', { hasText: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');

  // Someone who knows this shoe is about to drop overrides the measurement…
  await page.locator('.seg-btn', { hasText: 'Daily' }).click();
  // …and keeps working: another size re-quotes, and must not undo their call.
  await page.locator('.pi-chip', { hasText: /^9$/ }).click();
  await expect(page.locator('.pc-market')).toBeVisible();

  await expect(page.locator('.seg-btn', { hasText: 'Daily' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.seg-btn', { hasText: 'Weekly' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.pc-liq-why')).toContainText('you overrode this');
});

test('but a NEW shoe starts fresh — the last shoe’s override is not evidence', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, withVelocity({ sold: 16, days: 30, per_week: 3.7, liquidity: 'weekly', channels: { GOAT: 11, StockX: 5 } }));
  await pickSize(page);
  await page.locator('.seg-btn', { hasText: 'Daily' }).click();
  // Search again: a different pair, and their call about the last one means nothing here.
  await page.locator('.pi-sku-input').fill('DD1391-100');
  await page.getByRole('button', { name: /Look up/ }).click();
  await page.locator('.pi-chip', { hasText: /^10$/ }).click();
  await expect(page.locator('.seg-btn', { hasText: 'Weekly' })).toHaveAttribute('aria-pressed', 'true');
});

test('no sales on record says so, rather than implying "slow"', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, withVelocity({ sold: 0, days: 30, per_week: 0, liquidity: 'monthly', channels: {} }));
  await pickSize(page);
  // Never sold is not the same as sells monthly — filling in "Monthly" here would put a
  // measurement on the screen that nothing measured.
  await expect(page.locator('.seg-btn', { hasText: 'Monthly' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.pc-liq-why')).toContainText('no sales in the last 30 days');
});

test('with no sales feed the picker stays a question', async ({ page }) => {
  await openCalc(page);
  await stubLookup(page, withVelocity(null));
  await pickSize(page);
  for (const band of ['Daily', 'Weekly', 'Monthly']) {
    await expect(page.locator('.seg-btn', { hasText: band })).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(page.locator('.pc-liq-why')).toHaveCount(0);
});

/* ------------------------------------------------------------------ */
/* Supplier presets. The list is STUBBED — these tests are about what   */
/* applying and editing a preset does to the numbers on the screen, not */
/* about what happens to be seeded in whatever database is running.     */
/* ------------------------------------------------------------------ */

const ANDREW = { id: 1, name: 'Andrew', tipAmt: 5, shippingAmt: 8.25, taxPct: 8.25, giftPct: 8, storePct: 0, promoPct: 0, cashbackPct: 0, note: '' };
const COUNCIL = { id: 5, name: 'Council', tipAmt: 5, shippingAmt: 8.25, taxPct: 0, giftPct: 8, storePct: 0, promoPct: 0, cashbackPct: 0, note: 'No sales tax' };

async function stubPresets(page, presets = [ANDREW, COUNCIL], onSave) {
  await page.route('**/api/payout/presets', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { ok: true, presets } });
    const body = route.request().postDataJSON() || {};
    if (body.deleteId != null) return route.fulfill({ json: { ok: true, deleted: { id: body.deleteId } } });
    const preset = { ...ANDREW, ...body.preset, id: body.preset.id || 99 };
    onSave?.(body.preset);
    return route.fulfill({ json: { ok: true, preset } });
  });
}

test('a supplier fills the whole cost stack in one tap', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await stubPresets(page);
  await page.goto('/payout');
  await page.locator('.pc-preset-chips .pi-chip', { hasText: 'Andrew' }).click();
  await expect(field(page, 'Tax')).toHaveValue('8.25');
  await expect(field(page, 'Gift card')).toHaveValue('8');
  await expect(field(page, 'Tip')).toHaveValue('5');
  await expect(field(page, 'Shipping')).toHaveValue('8.25');
  await expect(page.locator('.pc-preset-why')).toContainText('Andrew: tip $5.00');
});

test('no tax is a fact the preset states, not a blank it leaves behind', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await stubPresets(page);
  await page.goto('/payout');
  // Andrew first, so 8.25% tax is already on screen: switching to a no-tax supplier has
  // to CLEAR it. A preset that only wrote the fields it cared about would quietly tax a
  // Council buy at the last supplier's rate.
  await page.locator('.pc-preset-chips .pi-chip', { hasText: 'Andrew' }).click();
  await page.locator('.pc-preset-chips .pi-chip', { hasText: 'Council' }).click();
  await expect(field(page, 'Tax')).toHaveValue('0');
  await expect(page.locator('.pc-preset-why')).toContainText('No sales tax');
});

test('editing a field by hand stops the chip claiming the supplier', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await stubPresets(page);
  await page.goto('/payout');
  await page.locator('.pc-preset-chips .pi-chip', { hasText: 'Andrew' }).click();
  await field(page, 'Tip').fill('12');
  await expect(page.locator('.pc-preset-why')).toContainText('edited below');
});

test('a new supplier can be added from the calculator', async ({ page }) => {
  let saved = null;
  await loginAs(page, 'warehouse');
  await stubPresets(page, [ANDREW], (p) => { saved = p; });
  await page.goto('/payout');
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.getByRole('button', { name: '＋ New supplier' }).click();
  await page.locator('.pc-preset-form input[type="text"]').first().fill('Marcus');
  await page.locator('.pc-preset-form .pc-field', { hasText: 'Tip fee' }).locator('input').fill('6.5');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => saved?.name).toBe('Marcus');
  expect(Number(saved.tipAmt)).toBe(6.5);
  // It lands in the picker straight away — the buyer added it because they're using it now.
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.pc-preset-chips .pi-chip', { hasText: 'Marcus' })).toBeVisible();
});

test('an edited supplier moves the numbers already on screen', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await stubPresets(page);
  await page.goto('/payout');
  await page.locator('.pc-preset-chips .pi-chip', { hasText: 'Andrew' }).click();
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.locator('.pc-preset-row', { hasText: 'Andrew' }).getByRole('button', { name: 'Edit' }).click();
  await page.locator('.pc-preset-form .pc-field', { hasText: 'Tip fee' }).locator('input').fill('9');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  // Leaving the old $5 on screen under a chip that says "Andrew" is the failure mode.
  await expect(field(page, 'Tip')).toHaveValue('9');
  await expect(page.locator('.pc-preset-why')).toContainText('tip $9.00');
});

test('deleting a supplier drops its chip and its claim on the numbers', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await stubPresets(page);
  await page.goto('/payout');
  await page.locator('.pc-preset-chips .pi-chip', { hasText: 'Andrew' }).click();
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.locator('.pc-preset-row', { hasText: 'Andrew' }).getByRole('button', { name: 'Delete' }).click();
  await page.locator('.pc-preset-confirm').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.pc-preset-chips .pi-chip', { hasText: 'Andrew' })).toHaveCount(0);
  await expect(page.locator('.pc-preset-why')).toContainText('Tap one to fill');
  // The cost stack it filled STAYS — it's what the pair in your hand is being bought at.
  await expect(field(page, 'Tip')).toHaveValue('5');
});

// Scanning the box (Alex, 2026-12-04): "scan the UPC via a scanner or also via camera … if we scan the
// UPC, we get the SKU and the size also." A UPC names one shoe AND one size, so one scan fills both and
// prices the pair. A handheld scanner types the digits into the box and presses Enter; the camera hands the
// same digits to the same lookup.
test.describe('Payout Calculator — scanning a box UPC', () => {
  const SHOE = { sku: 'ID1481', name: 'adidas Samba OG Shoes', colorway: 'White', image: null, sizes: ['8', '9', '10', '10.5'] };
  async function open(page, { upc, quoteSeen = [] } = {}) {
    const asked = { upc: [], sku: [] };
    await page.route('**/api/upc-search', (r) => { const b = r.request().postDataJSON(); asked.upc.push(b.upc); return upc(r, b.upc); });
    await page.route('**/api/sku-search', (r) => { asked.sku.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, product: SHOE } }); });
    await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
    await page.route('**/api/payout/quote', (r) => {
      const b = r.request().postDataJSON(); quoteSeen.push(b);
      return r.fulfill({ json: { ok: true, configured: true, stockx: { configured: false, results: [] },
        results: [{ size: String(b.sizes?.[0] ?? ''), lowest_listing: 120, highest_offer: 100, last_sold: 110, global_indicator: 115 }] } });
    });
    await openCalc(page);
    return asked;
  }
  const box = (page) => page.getByLabel('UPC or SKU');

  test('a scanner types the UPC and presses Enter: the shoe, its size and the prices are all filled', async ({ page }) => {
    const quotes = [];
    const asked = await open(page, { quoteSeen: quotes, upc: (r, upc) => r.fulfill({ json: { ok: true, product: { ...SHOE, scannedSize: upc === '196478217290' ? '10' : '9', upc } } }) });   // `scannedSize`: the resolver's own field (api/upc-search.js)
    await expect(page.getByText('Scanning the barcode on the box fills the shoe')).toBeVisible();
    await box(page).fill('196478217290');
    await box(page).press('Enter');
    await expect(page.locator('.pi-product-sku')).toHaveText('ID1481');
    await expect(box(page)).toHaveValue('ID1481');                                 // the style code, not the digits, is left in the box
    await expect(page.getByRole('status').filter({ hasText: 'Scanned UPC' })).toHaveText('Scanned UPC 196478217290 → ID1481 · size 10');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('10');   // the size the barcode names is the one priced
    expect(asked.upc).toEqual(['196478217290']);
    expect(asked.sku).toEqual([]);                                                  // a UPC never goes to the style-code search
    await expect.poll(() => quotes.length).toBe(1);
    expect(quotes[0]).toMatchObject({ sku: 'ID1481', sizes: ['10'] });
    // The next box: the scanner types straight over what is there (the box is focused with its text selected).
    await expect(box(page)).toBeFocused();
    await page.keyboard.type('196478217306');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Scanned UPC' })).toHaveText('Scanned UPC 196478217306 → ID1481 · size 9');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('9');
    // The SAME box scanned again prices it again — it does not untick the size.
    await expect.poll(() => quotes.length).toBe(2);
    await expect(box(page)).toBeFocused();                                          // the lookup is done: the box takes the next scan
    await page.keyboard.type('196478217306');
    await page.keyboard.press('Enter');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('9');
    await expect.poll(() => quotes.length).toBe(3);
    // Spaces between the digits are still a UPC.
    await box(page).fill('1964 7821 7290');
    await box(page).press('Enter');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('10');
    expect(asked.upc.at(-1)).toBe('196478217290');
  });

  test('a scanned shoe takes ITS OWN measured liquidity, not the one chosen by hand for the shoe before it', async ({ page }) => {
    await page.route('**/api/upc-search', (r) => r.fulfill({ json: { ok: true, product: { ...SHOE, scannedSize: '10' } } }));
    await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: SHOE } }));
    await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
    await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, configured: true, stockx: { configured: false, results: [] },
      velocity: { sold: 16, days: 30, per_week: 4, liquidity: 'weekly', channels: {} },
      results: [{ size: '10', lowest_listing: 120, highest_offer: 100, last_sold: 110, global_indicator: 115 }] } }));
    await openCalc(page);
    const liq = (name) => page.locator('.pc-liq').getByRole('button', { name, exact: true });
    await liq('Monthly').click();                                                   // chosen by hand, for whatever was on screen
    await expect(liq('Monthly')).toHaveAttribute('aria-pressed', 'true');
    await box(page).fill('196478217290');
    await box(page).press('Enter');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('10');
    await expect(liq('Weekly')).toHaveAttribute('aria-pressed', 'true');            // the new shoe's own measurement
  });

  test('a liquidity picked while the scan is still out wins; and the box does not take the focus back from the shelf price', async ({ page }) => {
    let release;
    await page.route('**/api/upc-search', (r) => r.fulfill({ json: { ok: true, product: { ...SHOE, scannedSize: '10' } } }));
    await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
    await page.route('**/api/payout/quote', (r) => new Promise((done) => { release = () => done(r.fulfill({ json: { ok: true, configured: true, stockx: { configured: false, results: [] },
      velocity: { sold: 16, days: 30, per_week: 4, liquidity: 'weekly', channels: {} },
      results: [{ size: '10', lowest_listing: 120, highest_offer: 100, last_sold: 110, global_indicator: 115 }] } })); }));
    await openCalc(page);
    const liq = (name) => page.locator('.pc-liq').getByRole('button', { name, exact: true });
    await box(page).fill('196478217290');
    await box(page).press('Enter');
    await expect.poll(() => typeof release).toBe('function');                      // the quote is out
    await liq('Monthly').click();                                                   // picked by hand, for THIS shoe, before it lands
    await field(page, 'Shelf price').click();
    await page.keyboard.type('1');
    release();
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('10');
    await expect(page.locator('.pc-liq-why')).toContainText('you overrode this');
    await expect(liq('Monthly')).toHaveAttribute('aria-pressed', 'true');           // the person's pick, not the measured Weekly
    await page.keyboard.type('00');                                                 // still typing the shelf price
    await expect(field(page, 'Shelf price')).toHaveValue('100');
    await expect(box(page)).toHaveValue('ID1481');
  });

  test('a UPC that names a size the catalogue does not list still gets its size; one that names none asks for a tap', async ({ page }) => {
    await open(page, { upc: (r, upc) => r.fulfill({ json: { ok: true, product: upc === '196478217375' ? { ...SHOE, scannedSize: '13.5' } : upc === '196478217399' ? { ...SHOE, scannedSize: null, sizes: [] } : { ...SHOE, scannedSize: null } } }) });
    await box(page).fill('196478217375');
    await box(page).press('Enter');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('13.5');
    await expect(page.locator('.pi-sizegrid .pi-chip')).toHaveCount(5);                          // 13.5 joined the four the catalogue lists
    await box(page).fill('196478217382');
    await box(page).press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Scanned UPC' })).toContainText('the barcode did not say the size — tap it below');
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveCount(0);
    await page.locator('.pi-chip', { hasText: /^9$/ }).click();
    await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('9');
    // No size from the barcode AND no sizes listed for the shoe: there is nothing to tap, and the line does not say to.
    await box(page).fill('196478217399');
    await box(page).press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Scanned UPC' })).toContainText('no sizes are listed for this shoe — type the sale price below');
    await expect(page.locator('.pi-sizegrid')).toHaveCount(0);
  });

  test('a UPC nobody knows says what to do next; a style code still goes to the style-code search', async ({ page }) => {
    const asked = await open(page, { upc: (r) => r.fulfill({ status: 404, json: { ok: false, error: 'No product found for that UPC.' } }) });
    await box(page).fill('196478217299');
    await box(page).press('Enter');
    await expect(page.locator('.error')).toHaveText('No shoe found for UPC 196478217299. Type the style code off the box label instead.');
    await expect(page.locator('.pi-product')).toHaveCount(0);
    await expect(box(page)).toBeFocused();
    // The short barcodes the camera also reads (EAN-8 / UPC-E, 8 digits) are barcodes too.
    await box(page).fill('96385074');
    await box(page).press('Enter');
    await expect(page.locator('.error')).toHaveText('No shoe found for UPC 96385074. Type the style code off the box label instead.');
    // A style code — a letter or a dash in it, or a length no barcode has — is never taken for a UPC.
    // All digits and a dash is a style code too (Puma 408719-02, Nike 315121-115) — even though its digits alone count 8 or 9.
    for (const code of ['DZ5485-612', '553558-161', '12345678901', '408719-02', '315121-115']) {
      await box(page).fill(code);
      await box(page).press('Enter');
      await expect(page.locator('.pi-product-sku')).toHaveText('ID1481');
    }
    expect(asked.upc).toEqual(['196478217299', '96385074']);
    expect(asked.sku.map((b) => b.sku)).toEqual(['DZ5485-612', '553558-161', '12345678901', '408719-02', '315121-115']);
  });

  test('the Scan button opens the camera and closes it again; on a phone the row fits', async ({ page, context }) => {
    await context.grantPermissions(['camera']).catch(() => {});
    await open(page, { upc: (r) => r.fulfill({ json: { ok: true, product: { ...SHOE, scannedSize: '10' } } }) });
    await page.setViewportSize({ width: 390, height: 844 });
    const wide = await page.evaluate(() => [...document.querySelectorAll('.pc-lookup, .pc-lookup *, .pc-scan-hint')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).map((el) => el.className));
    expect(wide).toEqual([]);
    await page.getByRole('button', { name: 'Scan', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close camera' })).toBeVisible();
    await page.getByRole('button', { name: 'Close camera' }).click();
    await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeVisible();
    if (process.env.SHOT) {
      await page.getByLabel('UPC or SKU').fill('196478217290'); await page.getByLabel('UPC or SKU').press('Enter');
      await expect(page.locator('.pi-chip[aria-pressed="true"]')).toHaveText('10');
      await page.screenshot({ path: process.env.SHOT });
    }
  });
});
