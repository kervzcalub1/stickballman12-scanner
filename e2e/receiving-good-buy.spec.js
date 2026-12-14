// "Was this a good buy?" on the receiving screen itself (owner, 2026-12-09;
// docs/context/inbound-payout.md "On the Review step"). The arrival record is written a
// minute or two after the box is submitted, so the person receiving never saw a verdict.
// The Review step now answers while the box is still open: today's prices for every shoe +
// size in it, against the cost each pair is about to be saved with. Nothing is committed here.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';

const stamp = `${Date.now()}`.slice(-6);
const A = `E2E-GB-A-${stamp}`;   // cost 100 · StockX 180 → we get 162.00 → +62.00 Good buy
const B = `E2E-GB-B-${stamp}`;   // no cost → "we get … · no cost entered"
const C = `E2E-GB-C-${stamp}`;   // not read first, then Alias 100 / StockX 105 → 94.50 → −5.50 Bad buy
const ALL = [A, B, C];

const scan = async (page, code) => {
  await page.locator('.scanbar input').first().fill(code);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  const line = page.locator(`.recv-item[data-sku="${code}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  return line;
};
const review = (page, sku) => page.locator(`.recv-items.review .recv-item[data-sku="${sku}"]`);

test('the Review step rates every pair in the box: good buy, no cost, prices not read → check again', async ({ page }) => {
  const asked = [];
  let cReadable = false;
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, saved: true, by: 'E2E' } }));
  await page.route('**/api/sku-search', (route) => {
    const sku = String(route.request().postDataJSON()?.sku || '').toUpperCase();
    if (!ALL.includes(sku)) return route.fulfill({ status: 404, json: { ok: false, error: 'No product found' } });
    return route.fulfill({ json: { ok: true, product: { name: `E2E Good Buy ${sku.slice(-8)}`, sku, image: '', source: 'manual', scannedSize: '9', sizes: ['9', '10'] } } });
  });
  await page.route('**/api/payout/today', (route) => {
    const pairs = route.request().postDataJSON()?.pairs || [];
    asked.push(pairs);
    const at = new Date().toISOString();
    const book = {
      [A]: { alias: 92, stockx: 180 },
      [B]: { alias: 140, stockx: 120 },
      ...(cReadable ? { [C]: { alias: 100, stockx: 105 } } : {}),
    };
    const quotes = pairs.filter((p) => book[p.sku]).map((p) => ({ sku: p.sku, size: p.size, ...book[p.sku], stockxInexact: false, at, cached: false }));
    const failed = pairs.filter((p) => !book[p.sku]).map((p) => ({ sku: p.sku, sizes: [p.size], why: 'The price check failed.' }));
    return route.fulfill({ json: { ok: true, quotes, failed } });
  });

  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await expect(page.getByText('Shipment details')).toBeVisible();
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(`E2E-GB-${stamp}`);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.scanbar')).toBeVisible();

  const a = await scan(page, A);
  await scan(page, B);
  const c = await scan(page, C);
  await a.locator('.recv-item-cost input').fill('100');
  await c.locator('.recv-item-cost input').fill('100');
  // Scanning is never slowed by a market: nothing is asked before Review.
  expect(asked).toHaveLength(0);

  await page.getByRole('button', { name: 'Review →' }).click();
  const card = page.locator('[data-payout-card]');
  await expect(card).toContainText('Was this a good buy?');
  await expect(card).toContainText('at today’s prices');
  await expect(review(page, A).locator('.pr-chip')).toHaveText('Good buy +$62.00');
  await expect(review(page, A).locator('.pr-chip')).toHaveClass(/\bbuy\b/);
  await expect(review(page, B).locator('.pr-chip')).toHaveText('we get $126.14 · no cost entered');
  await expect(review(page, C).locator('.pr-chip')).toHaveText('prices not read');
  // One request for the whole box, each shoe + size once.
  expect(asked).toHaveLength(1);
  expect(asked[0].map((p) => p.sku).sort()).toEqual([...ALL].sort());
  await expect(card.locator('.pr-tally')).toContainText('1 Good buy');
  await expect(card.locator('.pr-tally')).toContainText('1 no cost entered');
  await expect(card.locator('.pr-tally')).toContainText('1 prices not read');

  // A failed read is not a verdict, and can be asked again — only for what was not read.
  cReadable = true;
  await card.getByRole('button', { name: 'Check again' }).click();
  await expect(review(page, C).locator('.pr-chip')).toHaveText('Bad buy −$5.50');
  await expect(review(page, C).locator('.pr-chip')).toHaveClass(/\bpass\b/);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toEqual([{ sku: C, size: '9' }]);

  // Typing the missing cost on the card rates the pair at once, with no new request.
  await review(page, B).locator('.recv-item-cost input').fill('100');
  await expect(review(page, B).locator('.pr-chip')).toHaveText('Good buy +$26.14');
  await expect(card.locator('.pr-tally')).toContainText('2 Good buy');
  await expect(card.locator('.pr-tally')).toContainText('1 Bad buy');
  // A second pair of a rated size counts twice in the card.
  await review(page, A).locator('.qty-stepper .step').last().click();
  await expect(card).toContainText('4 pairs');
  await expect(card.locator('.pr-tally')).toContainText('3 Good buy');
  expect(asked).toHaveLength(2);
});
