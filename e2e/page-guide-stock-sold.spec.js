// The "?" guide on Stock Check and Sold Pairs (docs/context/page-guide.md), and the fixes the
// scenario QA asked for. Pure rules first, then a browser pass on each page.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { STOCK_CHECK_HELP, stockCheckHelpKey, stockCheckTour } from '../src/lib/help/stockCheck.js';
import { SOLD_PAIRS_HELP, soldPairsHelpKey, soldPairsTour } from '../src/lib/help/soldPairs.js';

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

test('stock check guide: the key follows the screen, in priority order', () => {
  expect(stockCheckHelpKey({})).toBe('start');
  expect(stockCheckHelpKey({ camera: true, error: true, counting: true })).toBe('camera');
  expect(stockCheckHelpKey({ error: true, counting: true })).toBe('error');
  expect(stockCheckHelpKey({ counting: true, noShopify: true, vinOnly: true })).toBe('counting_no_shopify');
  expect(stockCheckHelpKey({ counting: true, vinOnly: true })).toBe('counting_vin');
  expect(stockCheckHelpKey({ counting: true, result: 'in', answer: 'shoe' })).toBe('counting');
  expect(stockCheckHelpKey({ result: 'in', answer: 'shoe' })).toBe('result_in');
  expect(stockCheckHelpKey({ result: 'out' })).toBe('result_out');
  expect(stockCheckHelpKey({ result: 'warn' })).toBe('result_warn');
  expect(stockCheckHelpKey({ resumeError: true, answer: 'shoe' })).toBe('resume_error');
  for (const a of ['unknown', 'pair', 'sticker', 'shoe_error', 'shoe_pick_size', 'shoe']) expect(stockCheckHelpKey({ answer: a })).toBe(a);
});

test('sold pairs guide: the key follows the screen, in priority order', () => {
  const s = { hasData: true, all: 20, rows: 20 };
  expect(soldPairsHelpKey(s)).toBe('ready');
  expect(soldPairsHelpKey({ busy: true })).toBe('reading');
  expect(soldPairsHelpKey({})).toBe('pick');
  expect(soldPairsHelpKey({ error: true, busy: true })).toBe('error');
  expect(soldPairsHelpKey({ ...s, incomplete: true, all: 0 })).toBe('incomplete');
  expect(soldPairsHelpKey({ ...s, all: 0, rows: 0 })).toBe('none');
  expect(soldPairsHelpKey({ ...s, rows: 0, cut: 2 })).toBe('nothing_matches');
  expect(soldPairsHelpKey({ ...s, cut: 2, noPair: 3 })).toBe('cut');
  expect(soldPairsHelpKey({ ...s, noPair: 3 })).toBe('no_pair');
});

test('both guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(STOCK_CHECK_HELP, stockCheckTour);
  checkTexts(SOLD_PAIRS_HELP, soldPairsTour);
});

test('Stock Check: a check that fails takes the old answer off the screen, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/stock-check');
  const fab = page.getByTestId('page-guide');
  const box = page.getByLabel('Scan or type a code');
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(start|counting|counting_vin|counting_no_shopify)$/);
  test.skip((await fab.getAttribute('data-help')) !== 'start', 'this account has a count left open in the local data');

  // A sticker no pair wears: an answer, and the "?" explains it.
  await box.fill('SBM-R-999999999'); await box.press('Enter');
  await expect(page.getByRole('region', { name: 'Answer' }).getByText(/Not in inventory —/)).toBeVisible({ timeout: 20_000 });
  await expect(fab).toHaveAttribute('data-help', 'sticker');

  // The next check fails: the old answer must not stay under the red line.
  await page.route('**/api/items/stock-check*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"The check failed — scan again."}' }));
  await box.fill('E2E-NOPE-1'); await box.press('Enter');
  await expect(page.getByTestId('stk-error')).toContainText('could not be checked');
  await expect(page.getByRole('region', { name: 'Answer' })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'error');
  await page.unroute('**/api/items/stock-check*');

  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('SBM-R-999999998');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('stk-error')).toContainText('that scan was not taken');
});

test('Stock Check: an open count that cannot be looked for is said, with a way to look again', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/items/stock-count', (route) => (route.request().method() === 'GET'
    ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }) : route.continue()));
  await page.goto('/stock-check');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('stk-resume-error')).toContainText('left a count open');
  await expect(fab).toHaveAttribute('data-help', 'resume_error');
  await page.unroute('**/api/items/stock-count');
  await page.getByRole('button', { name: 'Look again' }).click();
  await expect(page.getByTestId('stk-resume-error')).toHaveCount(0);
});

test('Sold Pairs: the "?" follows the screen: reading, a date problem, and back', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/sold-pairs*', (route) => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, from: '2026-12-01', to: '2026-12-01', orders: 0, rows: [], complete: true, cut: 0, cancelled: 0, removed: 0 }) }));
  await page.goto('/sold-pairs?from=2026-12-01&to=2026-12-01');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByText('Shopify has no orders for 2026-12-01 (EST).')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'none');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These boxes pick the days.');
  await page.keyboard.press('Escape');
  await page.unroute('**/api/sold-pairs*');
  // The server cannot be read: said, and the "?" turns to it.
  await page.route('**/api/sold-pairs*', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"ok":false,"error":"Shopify could not be read."}' }));
  await page.getByRole('button', { name: /Read again/ }).click();
  await expect(page.getByRole('alert')).toContainText('Shopify could not be read.');
  await expect(fab).toHaveAttribute('data-help', 'error');
});
