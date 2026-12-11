// List new → "follow the market" for ALL (owner, 2026-12-12). Next to "Alias price for all" and
// "StockX price for all": one button per market number (Alias: Global Indicator · Lowest
// Listing · Last Sold · Highest Offer; StockX: Lowest Ask · Highest Bid · Sell Faster · Earn
// More · Beat US). A tap sets every size's price on THAT platform to that size's own number;
// a size with no such number keeps what it had. No marketplace is called here.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';

const ALIAS = { 8: { globalIndicator: 205, lowestListing: 201.4, lastSold: 198, highestOffer: 180 },
  8.5: { globalIndicator: 215, lowestListing: 210, lastSold: 207, highestOffer: 190 },
  9: { globalIndicator: 225, lowestListing: null, lastSold: 222, highestOffer: null } };
const STOCKX = { 8: { lowestAsk: 230, highestBid: 200, sellFaster: 226, earnMore: 240 },
  8.5: { lowestAsk: 241, highestBid: 210, sellFaster: 236, earnMore: 250 },
  9: { lowestAsk: 252, highestBid: 220, sellFaster: 247, earnMore: 260 } };

test('one tap prices every size from its own market number, per platform', async ({ page }) => {
  const calls = [];
  await page.route('**/api/sku-search**', (r) => r.fulfill({ json: { ok: true, product: null } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: r.request().postDataJSON().platform === 'alias' ? ALIAS : STOCKX } }));
  await page.route('**/api/presell-listings/announce', (r) => r.fulfill({ json: { ok: true } }));
  await page.route('**/api/presell-listings/create', async (r) => {
    const body = r.request().postDataJSON(); calls.push(body);
    await r.fulfill({ json: { ok: true, created: body.items.length * 2, failed: 0,
      lines: body.items.map((i, k) => ({ sku: i.sku, size: i.size, stockId: 100 + k, alias: { results: [] }, stockx: { results: [] } })) } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings');
  await page.getByRole('button', { name: '📋 Paste message' }).click();
  await page.getByLabel('Paste the message').fill('IQ5495-005\n8 x 1\n8.5 x 1\n9 x 1');
  await page.getByRole('button', { name: 'Add 3 pairs to the list' }).click();
  await expect(page.locator('.ap-cart-line')).toHaveCount(3);

  const alias = page.getByRole('group', { name: 'Follow the Alias market for every size' });
  const stockx = page.getByRole('group', { name: 'Follow the StockX market for every size' });
  await expect(alias.getByRole('button')).toHaveText(['Global Indicator', 'Lowest Listing', 'Last Sold', 'Highest Offer']);
  await expect(stockx.getByRole('button')).toHaveText(['Lowest Ask', 'Highest Bid', 'Sell Faster', 'Earn More', 'Beat US']);
  await expect(stockx.getByRole('button', { name: 'Beat US' })).toBeDisabled();       // no size has one

  // Global Indicator first (every size has it), then Lowest Listing: size 9 has none, so it keeps 225.
  await alias.getByRole('button', { name: 'Global Indicator' }).click();
  await expect(alias).toContainText('Global Indicator set on 3 sizes');
  await alias.getByRole('button', { name: 'Lowest Listing' }).click();
  await expect(alias).toContainText('Lowest Listing set on 2 sizes · 1 had none, left as they were');
  await stockx.getByRole('button', { name: 'Lowest Ask' }).click();
  await expect(stockx).toContainText('Lowest Ask set on 3 sizes');

  if (process.env.MP_SHOT) await page.locator('.ap-bulk').screenshot({ path: process.env.MP_SHOT });
  await page.getByRole('button', { name: /List 3 pairs on Alias \+ StockX/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await expect(page.getByText('6 listings created')).toBeVisible();
  const items = calls.flatMap((c) => c.items).sort((a, b) => Number(a.size) - Number(b.size));
  expect(items.map((i) => [i.size, i.alias.price, i.stockx.price])).toEqual([['8', 201, 230], ['8.5', 210, 241], ['9', 225, 252]]);
});
