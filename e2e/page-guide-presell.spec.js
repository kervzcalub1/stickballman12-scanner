// The "?" guide on the Pre-sell page (docs/context/page-guide.md), and the fixes the scenario
// QA asked for (docs/context/pre-sell.md "Page-guide QA"). Pure rules first, then the page in a
// browser. The browser tests answer the page's calls themselves, so they do not depend on the
// local data and change no pair.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { PRE_SELL_HELP, preSellHelpKey, preSellTour } from '../src/lib/help/preSell.js';

const sentence = (t) => /[.?!”]$/.test(t);
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('pre-sell guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, shipments: 2, shown: 2, view: 'work' };
  expect(preSellHelpKey({})).toBe('loading');
  expect(preSellHelpKey({ loadError: true, error: true })).toBe('load_error');
  // A refused action wins over everything the list says.
  expect(preSellHelpKey({ ...list, error: true, loadError: true, bare: true })).toBe('error');
  expect(preSellHelpKey({ ...list, loadError: true, bare: true })).toBe('reread_failed');
  // The exact reason nothing is listed.
  expect(preSellHelpKey({ loaded: true, shipments: 0, shown: 0, view: 'done' })).toBe('none');
  expect(preSellHelpKey({ ...list, shown: 0 })).toBe('work_empty');
  expect(preSellHelpKey({ ...list, shown: 0, view: 'done' })).toBe('done_empty');
  expect(preSellHelpKey({ ...list, view: 'done', bare: true })).toBe('done');
  expect(preSellHelpKey({ ...list, bare: true })).toBe('no_id');
  expect(preSellHelpKey(list)).toBe('ready');
});

test('pre-sell guide: every text is a complete sentence, every step names what it lights up', () => {
  for (const [k, h] of Object.entries(PRE_SELL_HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = preSellTour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
  expect(preSellTour('no such key')).toEqual(preSellTour('ready'));
  // The guide quotes the page's own words: a renamed button fails here.
  const all = JSON.stringify(PRE_SELL_HELP) + JSON.stringify(preSellTour('ready')) + JSON.stringify(preSellTour('done')) + JSON.stringify(preSellTour('load_error'));
  for (const label of ['“Mark sold”', '“To work”', '“Done”', '“Not pre-sell”', '“＋ Hold another shoe”', '“Free the”', '“Free them”', '“Free this shoe”',
    '“no 1ID”', '“Print labels instead”', '“↻ Try again”', '“Sold”', '“Arrived”', '“Remains”', '“arrived”', '“to list”', '“with no 1ID”']) expect(all, label).toContain(label);
});

const ROW = { batch_id: 990201, batch_code: 'E2E-GUIDE-PS-1', supplier_name: 'E2E Guide Supplier', date_received: '2026-12-28',
  sku: 'E2E-GUIDE-PS-001', name: 'E2E Guide Runner', size: '9', arrived: 3, sold: 1, remains: 2, no_sticker: 0 };
const FULL = { ...ROW, sku: 'E2E-GUIDE-PS-002', name: 'E2E Guide Sold Out', size: '10', arrived: 2, sold: 2, remains: 0 };

test('Pre-sell: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/presell/list*', (route) => route.fulfill(json({ ok: false, error: 'Could not load the pre-sell list.' }, 500)));
  await page.goto('/presell');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('presell-load-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('presell-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await fab.click();
  await expect(page.getByTestId('page-guide-hl')).toContainText('The list was not read');
  await page.keyboard.press('Escape');

  // The next read works: the red line goes, and a size with no 1ID is what the guide is about.
  await page.unroute('**/api/presell/list*');
  await page.route('**/api/presell/list*', (route) => route.fulfill(json({ ok: true, rows: [{ ...ROW, no_sticker: 2 }, FULL] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.presell-ship')).toHaveCount(1);
  await expect(page.getByTestId('presell-load-failed')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'no_id');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('This chip counts pairs with no 1ID sticker.');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();

  // A scan gun is a keyboard: with the guide open the scan is not taken, and the page says so.
  let marked = 0;
  await page.route('**/api/presell/mark-sold', (route) => { marked += 1; return route.fulfill(json({ ok: true })); });
  await page.keyboard.type('SBM-261228-000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.locator('.scan-flash')).toContainText('that scan was not taken');
  expect(marked).toBe(0);

  // Done: no shipment has every pair sold, and the text says exactly that.
  await page.getByRole('tab', { name: /Done/ }).click();
  await expect(page.getByTestId('presell-empty')).toContainText('No shipment is fully spoken for yet.');
  await expect(fab).toHaveAttribute('data-help', 'done_empty');
});

test('Pre-sell: the tabs, an empty page, and a shipment that is done each get their own text', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  let rows = [];
  await page.route('**/api/presell/list*', (route) => route.fulfill(json({ ok: true, rows })));
  await page.goto('/presell');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('presell-empty')).toContainText('No pre-sell shipments waiting.');
  await expect(fab).toHaveAttribute('data-help', 'none');

  rows = [FULL];
  await page.reload();
  await expect(page.getByTestId('presell-empty')).toContainText('Nothing to work');
  await expect(fab).toHaveAttribute('data-help', 'work_empty');
  await page.getByRole('tab', { name: /Done/ }).click();
  await expect(page.locator('.presell-ship')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'done');
  // Nothing is left to free on that shoe: "Not pre-sell" is off (it used to open a dialog about 0 pairs).
  await expect(page.getByRole('button', { name: 'Not pre-sell' })).toBeDisabled();
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These two tabs split the shipments.');
  await page.keyboard.press('Escape');

  rows = [ROW, FULL];
  await page.goto('/presell');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await expect(page.locator('.presell-shoe', { hasText: 'E2E Guide Runner' }).getByRole('button', { name: 'Not pre-sell' })).toBeEnabled();
  await expect(page.locator('.presell-shoe', { hasText: 'E2E Guide Sold Out' }).getByRole('button', { name: 'Not pre-sell' })).toBeDisabled();
});

test('Pre-sell: the Sold box never keeps a number that was not saved, and an emptied box is not 0', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/presell/list*', (route) => route.fulfill(json({ ok: true, rows: [ROW, FULL] })));
  const sent = [];
  let answer = json({ ok: false, error: 'Could not record that.' }, 500);
  await page.route('**/api/presell/mark-sold', (route) => { sent.push(route.request().postDataJSON()); return route.fulfill(answer); });
  const failures = [];
  await page.route('**/api/items/scan-failure', (route) => { failures.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
  await page.goto('/presell');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  const box = page.locator('.presell-shoe', { hasText: 'E2E Guide Runner' }).locator('.presell-sold input');
  const full = page.locator('.presell-shoe', { hasText: 'E2E Guide Sold Out' }).locator('.presell-sold input');

  // Emptied and left: nothing is sent (it used to send 0 and hand the sold pair back), and 1 is back.
  await box.fill(''); await box.blur();
  await expect(box).toHaveValue('1');
  // A number over Arrived on a row already full: nothing to save, so the box shows the truth again.
  await full.fill('99'); await full.blur();
  await expect(full).toHaveValue('2');
  expect(sent.length).toBe(0);

  // A save the server refuses: the red message, and the box goes back to the saved number.
  await box.fill('3'); await box.press('Enter');
  await expect(page.getByTestId('presell-error')).toContainText('Could not record that.');
  await expect(box).toHaveValue('1');
  expect(sent).toEqual([{ batchId: 990201, sku: 'E2E-GUIDE-PS-001', size: '9', qty: 3 }]);
  await expect(fab).toHaveAttribute('data-help', 'error');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('This message is about your last action.');
  await page.keyboard.press('Escape');

  // A refused scan says why, stays on the screen, and leaves a row in scan_failures.
  answer = json({ ok: false, error: 'No unit found for SBM-261228-999999.' }, 409);
  await page.locator('.presell-scan input').fill('SBM-261228-999999');
  await page.getByRole('button', { name: 'Mark sold' }).click();
  await expect(page.getByTestId('presell-error')).toContainText('No unit found');
  await expect.poll(() => failures.length).toBe(1);
  expect(failures[0]).toMatchObject({ code: 'SBM-261228-999999', reason: 'presell_mark_refused', screen: 'presell' });

  // A dialog of the page is its own guide; the "?" keeps the key of the screen under it.
  await page.locator('.presell-shoe', { hasText: 'E2E Guide Runner' }).getByRole('button', { name: 'Not pre-sell' }).click();
  await expect(page.getByRole('button', { name: 'Free this shoe' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(fab).toHaveAttribute('data-help', 'error');
});
