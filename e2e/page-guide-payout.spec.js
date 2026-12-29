// The "?" guide on the Payout Calculator (docs/context/page-guide.md), and the fixes the scenario
// QA asked for. Pure rules first, then a browser pass with every endpoint of the page stubbed.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { PAYOUT_HELP, PAYOUT_SUPPLIER_HELP, payoutHelpKey, payoutTour, payoutSupplierTour } from '../src/lib/help/payout.js';
import { LIQUIDITY } from '../src/lib/payout.js';
import { STATUS_LABEL } from '../src/lib/batch.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}
const allText = (HELP, tour) => Object.entries(HELP).flatMap(([k, h]) => [h.title, h.why, ...h.steps, h.tip || '', ...tour(k).flatMap((x) => [x.hl, x.title, ...x.points])]).join('\n');

test('payout guide: the key follows the screen, in priority order', () => {
  const k = payoutHelpKey;
  expect(k({})).toBe('start');
  expect(k({ presets: 'ok', presetCount: 0 })).toBe('start');
  expect(k({ supplier: true, presets: 'ok', presetCount: 0 })).toBe('no_stack');
  expect(k({ supplier: true, presets: 'loading', presetCount: 0 })).toBe('start');
  expect(k({ supplier: true, presets: 'ok', presetCount: 1 })).toBe('start');
  // What the person is doing wins, then the red message.
  const busy = { error: true, call: 'buy', product: true, presets: 'failed' };
  expect(k({ ...busy, camera: true, looking: true, pricing: true })).toBe('camera');
  expect(k({ ...busy, looking: true, pricing: true })).toBe('looking');
  expect(k({ ...busy, pricing: true })).toBe('pricing');
  expect(k(busy)).toBe('error');
  // A call: what moved it, what it waits for, then the call.
  const call = { call: 'watch', criteriaReady: true, product: true, sizes: 4, size: true, hasPrice: true, hasCost: true, presets: 'ok', noAlias: true, list: 'results' };
  // A list that was not read has a button to press: it comes before the call.
  expect(k({ ...call, presets: 'failed', markupMoved: true })).toBe('presets_failed');
  expect(k({ ...call, markupMoved: true, criteriaReady: false, salesUnread: true })).toBe('markup_moved');
  expect(k({ ...call, criteriaReady: false, salesUnread: true })).toBe('criteria_wait');
  expect(k({ ...call, salesUnread: true })).toBe('sales_unread');
  expect(k(call)).toBe('call_watch');
  expect(k({ ...call, call: 'buy' })).toBe('call_buy');
  expect(k({ ...call, call: 'pass' })).toBe('call_pass');
  // No call: what was not read, a pasted list, then what is missing.
  expect(k({ presets: 'failed', noAlias: true, list: 'review' })).toBe('presets_failed');
  expect(k({ noAlias: true, list: 'review' })).toBe('no_alias');
  expect(k({ list: 'review', hasCost: true })).toBe('list_review');
  expect(k({ list: 'results' })).toBe('list_results');
  expect(k({ list: 'results', product: true, sizes: 3 })).toBe('pick_size');
  expect(k({ product: true, sizes: 0 })).toBe('shoe_no_sizes');
  expect(k({ product: true, sizes: 3, hasCost: true })).toBe('pick_size');
  expect(k({ product: true, sizes: 3, size: true })).toBe('size_no_prices');
  expect(k({ product: true, sizes: 3, size: true, hasPrice: true })).toBe('need_cost');
  expect(k({ hasPrice: true })).toBe('need_cost');
  expect(k({ hasCost: true })).toBe('need_price');
  // Every key the rule can give has a text, for both readers.
  for (const key of ['camera', 'looking', 'pricing', 'error', 'markup_moved', 'criteria_wait', 'sales_unread', 'call_buy', 'call_watch', 'call_pass', 'presets_failed', 'no_alias',
    'list_review', 'list_results', 'shoe_no_sizes', 'pick_size', 'size_no_prices', 'need_cost', 'need_price', 'start']) {
    expect(PAYOUT_HELP[key], key).toBeTruthy();
    expect(PAYOUT_SUPPLIER_HELP[key], key).toBeTruthy();
  }
  expect(PAYOUT_SUPPLIER_HELP.no_stack).toBeTruthy();
  expect(PAYOUT_HELP.no_stack).toBeUndefined();
});

test('payout guide: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(PAYOUT_HELP, payoutTour);
  checkTexts(PAYOUT_SUPPLIER_HELP, payoutSupplierTour);
});

test('payout guide: it quotes the labels the screen uses', () => {
  const staff = allText(PAYOUT_HELP, payoutTour);
  for (const l of LIQUIDITY) expect(staff).toContain(`“${l.label}”`);
  for (const key of ['no_cost', 'no_price', 'buy', 'watch', 'pass']) expect(staff).toContain(`“${STATUS_LABEL[key]}”`);
  for (const label of ['Shelf price', 'Store discount', 'Promo / birthday', 'Gift card', 'Coupon', 'Tax', 'Cashback', 'Tip', 'Shipping', 'Final cost', 'Saved off sticker', 'Breakdown',
    'Look up', 'Looking…', 'Scan', 'Close camera', 'Clear', 'With You', 'Consigned', 'Tap the size you’re holding', 'Quick view — all sizes', 'Expected payouts', 'Sale price', 'Fee', 'Markup',
    'Markup changed this call', 'Payout', 'Profit / pair', 'ROI', 'Risk', 'Platform spread', 'Suggested buy', 'How often does it sell?', 'Market sales', 'Try again', '↻ Try again',
    '(Loading the saved criteria…)', 'Change criteria', 'Manage', '＋ Add a supplier', 'Read the list', 'Try the example', 'Start over', '+ Add a row', 'Shelf prices', 'Already my cost', 'The deal',
    'Highest offer', 'Last sold']) expect(staff, label).toContain(`“${label}”`);
});

test('payout guide: a supplier can reach no staff words', () => {
  const sup = allText(PAYOUT_SUPPLIER_HELP, payoutSupplierTour);
  for (const word of ['Manage', 'Add a supplier', 'Change criteria', 'admin', 'privilege', 'Shopify', 'In transit', 'inventory', 'Inventory', 'PH ', 'warehouse', 'supplier names', 'supplier list', '“Supplier”', 'we already have', 'Costs page']) {
    expect(sup, word).not.toContain(word);
  }
  expect(sup).toContain('“Your cost stack”');
  // Same situations for both readers, apart from the supplier's own empty stack.
  expect(Object.keys(PAYOUT_SUPPLIER_HELP).filter((x) => x !== 'no_stack')).toEqual(Object.keys(PAYOUT_HELP));
});

// ---- the browser ----
const PRODUCT = { sku: 'E2E-GUIDE-001', name: 'E2E Guide Runner', colorway: 'Black', image: '', sizes: ['8', '9', '10'] };
const CRITERIA = { ok: true, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0, buySharePct: 0, maxPairsSize: 0 }, saved: true, by: 'E2E' };
const quote = (size, ask) => ({ ok: true, configured: true, consigned: false, results: [{ size, lowest_listing: ask, highest_offer: ask - 10, last_sold: ask - 5, global_indicator: 0 }],
  stockx: { configured: true, results: [{ size, lowest_ask: ask + 4, highest_bid: ask - 12, earn_more: ask + 8, sell_faster: ask + 2 }] }, velocity: null, marketSales: null, criteria: null });
const batchFor = (body) => ({ ok: true, quotes: Object.fromEntries((body.skus || []).map((s) => [s.sku, {
  alias: { configured: true, results: s.sizes.map((z) => ({ size: z, lowest_listing: 200 })) }, stockx: { configured: true, results: s.sizes.map((z) => ({ size: z, lowest_ask: 204 })) } }])) });

async function open(page, role, { presets = [], presetsFail = () => false, quoteFor = (size) => ({ json: quote(size, 200) }) } = {}) {
  page.on('pageerror', (err) => { throw err; });
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: CRITERIA }));
  await page.route('**/api/payout/presets', (r) => (presetsFail() ? r.fulfill({ status: 500, json: { ok: false, error: 'Could not load supplier presets.' } }) : r.fulfill({ json: { ok: true, presets } })));
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/upc-search', (r) => r.fulfill({ status: 404, json: { ok: false, error: 'No product found for that UPC.' } }));
  await page.route('**/api/payout/quote', (r) => r.fulfill(quoteFor(r.request().postDataJSON().sizes[0])));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: batchFor(r.request().postDataJSON()) }));
  await loginAs(page, role);
  await page.goto(role === 'ph_team' ? '/ph/payout' : '/payout');
  await expect(page.locator('.topbar .brand')).toContainText('Payout Calculator');
}
const field = (page, label) => page.locator('[data-guide="pc-cost"] .pc-field', { hasText: label }).first().locator('input');
const saleBox = (page, name) => page.locator('.pc-payout', { hasText: name }).locator('.pc-field', { hasText: 'Sale price' }).locator('input');
const chip = (page, size) => page.locator('.pi-sizegrid .pi-chip', { hasText: new RegExp(`^${size}$`) });

test('Payout Calculator: the "?" follows the screen from the empty page to a call', async ({ page }) => {
  await open(page, 'warehouse');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'start');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Scan or type the shoe here.');
  await page.keyboard.press('Escape');

  await field(page, 'Shelf price').fill('100');
  await expect(fab).toHaveAttribute('data-help', 'need_price');
  await page.locator('.pi-sku-input').fill(PRODUCT.sku);
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(page.locator('.pi-product-name')).toHaveText(PRODUCT.name);
  await expect(fab).toHaveAttribute('data-help', 'pick_size');

  await chip(page, 9).click();
  await expect(saleBox(page, 'Alias')).toHaveValue('200');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
  await expect(fab).toHaveAttribute('data-help', 'call_buy');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('This is the call for the pair.');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.keyboard.press('Escape');

  // A markup that is the only reason for the call: the "?" says so.
  await field(page, 'Shelf price').fill('185');
  await expect(page.locator('.pc-verdict-call')).toHaveText('Pass');
  await expect(fab).toHaveAttribute('data-help', 'call_pass');
  await page.locator('.pc-markup-switch').getByRole('button', { name: 'On' }).click();
  for (const name of ['Alias', 'StockX']) await page.locator('.pc-payout', { hasText: name }).locator('.pc-field', { hasText: 'Markup' }).locator('input').fill('40');
  await expect(page.locator('.pc-markup-alert')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'markup_moved');
});

test('Payout Calculator: a size whose prices were not read does not keep the last size’s prices', async ({ page }) => {
  let fail = false;
  await open(page, 'ph_team', { quoteFor: (size) => (fail ? { status: 500, json: { ok: false, error: 'Could not fetch prices.' } } : { json: quote(size, 200) }) });
  const fab = page.getByTestId('page-guide');
  await field(page, 'Shelf price').fill('100');
  await page.locator('.pi-sku-input').fill(PRODUCT.sku);
  await page.getByRole('button', { name: /Look up/ }).click();
  await chip(page, 9).click();
  await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');

  fail = true;
  await chip(page, 10).click();
  await expect(page.getByTestId('pc-error')).toContainText('The prices of size 10 were not read.');
  await expect(saleBox(page, 'Alias')).toHaveValue('');
  await expect(saleBox(page, 'StockX')).toHaveValue('');
  await expect(page.locator('.pc-verdict')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'error');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('This message says what went wrong.');
  await page.keyboard.press('Escape');

  // "Tap the size again" is a retry, not an un-pick: the same chip reads the prices again.
  fail = false;
  await chip(page, 10).click();
  await expect(saleBox(page, 'Alias')).toHaveValue('200');
  await expect(chip(page, 10)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('pc-error')).toHaveCount(0);
  // …and with a read that worked, a tap on the picked size un-picks it, as before.
  await chip(page, 10).click();
  await expect(chip(page, 10)).toHaveAttribute('aria-pressed', 'false');

  // The next read works: the red line goes, the prices are the new size's.
  await chip(page, 8).click();
  await expect(saleBox(page, 'Alias')).toHaveValue('200');
  await expect(page.getByTestId('pc-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'call_buy');

  // Another shoe: the prices of the size just read do not stay under the new shoe's name.
  await page.locator('.pi-sku-input').fill('E2E-GUIDE-002');
  await page.getByRole('button', { name: /Look up/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'pick_size');
  await expect(saleBox(page, 'Alias')).toHaveValue('');
  await expect(page.locator('.pc-verdict')).toHaveCount(0);
});

test('Payout Calculator: a supplier list that was not read says so, and a scan under the open guide is not taken', async ({ page }) => {
  let fail = true;
  await open(page, 'warehouse', { presets: [{ id: 1, name: 'E2E Andrew', tipAmt: 5, shippingAmt: 8, taxPct: 8, giftPct: 0, storePct: 0, promoPct: 0, cashbackPct: 0, note: '' }], presetsFail: () => fail });
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('pc-presets-error')).toContainText('The supplier list was not loaded.');
  await expect(page.getByRole('button', { name: '＋ Add a supplier' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'presets_failed');
  fail = false;
  await page.getByTestId('pc-presets-error').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.pc-preset-chips .pi-chip', { hasText: 'E2E Andrew' })).toBeVisible();
  await expect(page.getByTestId('pc-presets-error')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Manage' })).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'start');

  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('012345678905');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('pc-error')).toContainText('that scan was not taken');
  await expect(fab).toHaveAttribute('data-help', 'error');
  await expect(page.locator('.pi-sku-input')).toHaveValue('');

  // The suppliers dialog closes an open guide.
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(fab).toHaveAttribute('data-help', 'start');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.getByRole('button', { name: 'Manage' }).dispatchEvent('click');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
});

test('Payout Calculator: a pasted list has its own guide while no shoe is on screen', async ({ page }) => {
  await open(page, 'warehouse');
  const fab = page.getByTestId('page-guide');
  await page.locator('.pc-batch-text').fill('E2E-GUIDE-001 $100\n9 x 2\n10 x 1');
  await page.getByRole('button', { name: 'Read the list' }).click();
  await expect(page.locator('.pc-batch-rows .pc-batch-row:not(.head)')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'list_review');
  await page.getByRole('button', { name: /^Analyse 2 rows/ }).click();
  await expect(page.locator('.pc-batch-result')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'list_results');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('The whole list, added up.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(fab).toHaveAttribute('data-help', 'start');
});

test('Payout Calculator: a supplier gets their own guide, and a stack that was not read is not "none set up"', async ({ page }) => {
  let fail = true;
  await open(page, 'supplier', { presets: [], presetsFail: () => fail });
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('pc-presets-error')).toContainText('Your cost stack was not loaded.');
  await expect(page.getByText('No cost stack set up for you yet')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'presets_failed');
  fail = false;
  await page.getByTestId('pc-presets-error').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByText('No cost stack set up for you yet')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'no_stack');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Your cost stack');
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toContainText('No cost stack is set up for you yet.');
  for (const row of await sheet.locator('.rcn-help-row').all()) await row.click();
  const text = await sheet.innerText();
  for (const word of ['Manage', 'Change criteria', 'admin', 'Shopify']) expect(text, word).not.toContain(word);
});

test('Payout Calculator: a supplier who typed their numbers after a failed read keeps them on “Try again”', async ({ page }) => {
  let fail = true;
  const STACK = [{ id: 7, name: 'E2E Andrew', tipAmt: 5, shippingAmt: 8, taxPct: 8, giftPct: 0, storePct: 0, promoPct: 0, cashbackPct: 0, note: '' }];
  await open(page, 'supplier', { presets: STACK, presetsFail: () => fail });
  await expect(page.getByTestId('pc-presets-error')).toBeVisible();
  await field(page, 'Tip').fill('9');
  fail = false;
  await page.getByTestId('pc-presets-error').getByRole('button', { name: /Try again/ }).click();
  const name = page.locator('.pc-preset-chips .pi-chip', { hasText: 'E2E Andrew' });
  await expect(name).toHaveAttribute('aria-pressed', 'false');
  await expect(field(page, 'Tip')).toHaveValue('9');
  // Their name still fills the boxes when they ask for it.
  await name.click();
  await expect(field(page, 'Tip')).toHaveValue('5');
});

test('Payout Calculator: a supplier who typed nothing gets their stack on “Try again”', async ({ page }) => {
  let fail = true;
  await open(page, 'supplier', { presets: [{ id: 7, name: 'E2E Andrew', tipAmt: 5, shippingAmt: 8, taxPct: 8, giftPct: 0, storePct: 0, promoPct: 0, cashbackPct: 0, note: '' }], presetsFail: () => fail });
  await expect(page.getByTestId('pc-presets-error')).toBeVisible();
  fail = false;
  await page.getByTestId('pc-presets-error').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.pc-preset-chips .pi-chip', { hasText: 'E2E Andrew' })).toHaveAttribute('aria-pressed', 'true');
  await expect(field(page, 'Tip')).toHaveValue('5');
});
