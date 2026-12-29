// The "?" guide on four small pages - Deleted, Empty Box Stock, In-Store Listing and Stadium
// Goods Check (docs/context/page-guide.md) - and the fixes the scenario QA asked for. Pure rules
// first, then a browser pass on each page. The browser tests answer the list calls themselves,
// so they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { DELETED_HELP, deletedHelpKey, deletedTour, DELETED_CAP } from '../src/lib/help/deleted.js';
import { BOX_STOCK_HELP, boxStockHelpKey, boxStockTour } from '../src/lib/help/boxStock.js';
import { INSTORE_LISTING_HELP, instoreListingHelpKey, instoreListingTour, INSTORE_CAP } from '../src/lib/help/instoreListing.js';
import { SG_DAILY_HELP, sgDailyHelpKey, sgDailyTour } from '../src/lib/help/sgDaily.js';
import { VERDICT } from '../src/lib/sgDaily.js';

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
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('deleted guide: the key follows the screen, in priority order', () => {
  expect(deletedHelpKey({ loading: true, error: true, rows: 3, open: true })).toBe('loading');
  expect(deletedHelpKey({ error: true, rows: 3, open: true })).toBe('load_error');
  expect(deletedHelpKey({ rows: 3, open: true, capped: true, filtering: true })).toBe('history_open');
  expect(deletedHelpKey({ rows: 0, open: true, backwards: true, filtering: true })).toBe('dates_backwards');
  expect(deletedHelpKey({ rows: 0, filtering: true })).toBe('empty_search');
  expect(deletedHelpKey({ rows: 0 })).toBe('empty');
  expect(deletedHelpKey({ rows: DELETED_CAP, capped: true, filtering: true })).toBe('capped');
  expect(deletedHelpKey({ rows: 3, filtering: true })).toBe('filtered');
  expect(deletedHelpKey({ rows: 3 })).toBe('ready');
});

test('empty box stock guide: the key follows the screen, in priority order', () => {
  expect(boxStockHelpKey({})).toBe('loading');
  expect(boxStockHelpKey({ error: true })).toBe('load_error');
  expect(boxStockHelpKey({ loaded: true, rows: 0, shown: 0 })).toBe('empty');
  expect(boxStockHelpKey({ loaded: true, rows: 0, shown: 0, filtering: true })).toBe('no_match');
  expect(boxStockHelpKey({ loaded: true, rows: 4, shown: 0, filtering: true })).toBe('no_match');
  expect(boxStockHelpKey({ loaded: true, rows: 4, shown: 2, filtering: true })).toBe('filtered');
  expect(boxStockHelpKey({ loaded: true, rows: 4, shown: 4 })).toBe('ready');
});

test('in-store listing guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, rows: 6, groups: 3, unlisted: 2 };
  expect(instoreListingHelpKey({})).toBe('loading');
  expect(instoreListingHelpKey({ loadFailed: true, error: true })).toBe('load_error');
  expect(instoreListingHelpKey({ ...list, error: true, capped: true, needsOnly: true })).toBe('error');
  expect(instoreListingHelpKey({ loaded: true, rows: 0, groups: 0, needsOnly: true })).toBe('empty_range');
  expect(instoreListingHelpKey({ ...list, groups: 0, unlisted: 0, needsOnly: true })).toBe('all_listed');
  expect(instoreListingHelpKey({ ...list, capped: true, needsOnly: true })).toBe('capped');
  expect(instoreListingHelpKey({ ...list, needsOnly: true })).toBe('needs_only');
  expect(instoreListingHelpKey(list)).toBe('to_list');
  expect(instoreListingHelpKey({ ...list, unlisted: 0 })).toBe('all_done');
});

test('stadium goods check guide: the key follows the screen, in priority order', () => {
  const list = { hasData: true, all: 5, rows: 5 };
  expect(sgDailyHelpKey({})).toBe('loading');
  expect(sgDailyHelpKey({ error: true, stale: true })).toBe('load_error');
  expect(sgDailyHelpKey({ ...list, error: true, stale: true, hold: 2 })).toBe('stale');
  expect(sgDailyHelpKey({ ...list, error: true, hold: 2 })).toBe('file_error');
  expect(sgDailyHelpKey({ hasData: true, all: 0, rows: 0 })).toBe('empty');
  expect(sgDailyHelpKey({ ...list, rows: 0, hold: 2 })).toBe('no_match');
  expect(sgDailyHelpKey({ ...list, hold: 1, check: 2 })).toBe('hold');
  expect(sgDailyHelpKey({ ...list, check: 2 })).toBe('check');
  expect(sgDailyHelpKey(list)).toBe('ready');
});

test('the four guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(DELETED_HELP, deletedTour);
  checkTexts(BOX_STOCK_HELP, boxStockTour);
  checkTexts(INSTORE_LISTING_HELP, instoreListingTour);
  checkTexts(SG_DAILY_HELP, sgDailyTour);
  // The guides say the limits the server really has, and quote the page's own verdict words.
  expect(JSON.stringify(DELETED_HELP)).toContain(`up to ${DELETED_CAP} removed pairs`);
  expect(JSON.stringify(INSTORE_LISTING_HELP)).toContain(`up to ${INSTORE_CAP} pairs`);
  const sg = JSON.stringify(SG_DAILY_HELP) + JSON.stringify(sgDailyTour('ready'));
  for (const label of [...Object.values(VERDICT), 'Cancelled on Shopify. Do not pack.']) expect(sg, label).toContain(label);
  for (const label of ['All', 'Hold', 'Check by hand', 'Shared with other platforms', 'OK', 'Cancelled']) expect(sg, label).toContain(`“${label}”`);
});

const GONE = { id: 990201, vin: 'SBM-261228-990201', sku: 'E2E-GUIDE-DEL', name: 'E2E Guide Removed Shoe', size: '9', status: 'in_stock', batch_code: 'B-E2E', reason: 'Counted twice.',
  deleted_by: 'E2E Warehouse', deleted_at: '2026-12-28T15:00:00Z', events: [{ type: 'note', details: { text: 'E2E note' }, created_at: '2026-12-27T15:00:00Z', created_by: 'E2E Warehouse' }] };

test('Deleted: a list that fails never says "nothing has been removed", and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const api = /\/api\/items\/deleted\?/;
  await page.route(api, (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/ph/deleted');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('del-load-failed')).toBeVisible();
  await expect(page.getByTestId('del-error')).toContainText('Server is down.');
  await expect(page.getByTestId('del-empty')).toHaveCount(0);
  await expect(page.getByTestId('del-count')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute(api);
  await page.route(api, (route) => route.fulfill(json({ ok: true, rows: [] })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('del-empty')).toContainText('Nothing has been removed yet.');
  await expect(page.getByTestId('del-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty');

  // One removed pair: the ordinary text, then its history, then a search.
  await page.unroute(api);
  await page.route(api, (route) => route.fulfill(json({ ok: true, rows: new URL(route.request().url()).searchParams.get('q') === 'nothing' ? [] : [GONE] })));
  await page.reload();
  await expect(page.locator('.del-tbl')).toContainText('E2E-GUIDE-DEL');
  await expect(page.locator('.del-tbl th').first()).toHaveText('Removed (EST)');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.locator('[data-guide="del-history"]').click();
  await expect(page.locator('.del-hist')).toContainText('Times are in EST.');
  await expect(fab).toHaveAttribute('data-help', 'history_open');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is the history of that pair.');
  await page.keyboard.press('Escape');
  await page.locator('[data-guide="del-history"]').click();
  await page.locator('.del-search input').fill('nothing');
  await expect(page.getByTestId('del-empty')).toContainText('that matches this search');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await page.locator('.del-search input').fill('E2E');
  await expect(fab).toHaveAttribute('data-help', 'filtered');
});

test('Deleted: 500 rows say "up to 500", and two dates the wrong way round say so', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const many = Array.from({ length: DELETED_CAP }, (_, i) => ({ ...GONE, id: 991000 + i, vin: `SBM-261228-${991000 + i}`, events: [] }));
  await page.route(/\/api\/items\/deleted\?/, (route) => {
    const p = new URL(route.request().url()).searchParams;
    return route.fulfill(json({ ok: true, rows: p.get('from') ? [] : many }));
  });
  await page.goto('/deleted');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('del-capped')).toContainText('up to 500 removed pairs');
  await expect(fab).toHaveAttribute('data-help', 'capped');
  await page.goto('/deleted?from=2026-12-20&to=2026-12-10');
  await expect(page.getByTestId('del-empty')).toContainText('is after the “to” date');
  await expect(fab).toHaveAttribute('data-help', 'dates_backwards');
});

const BOX = { sku: 'E2E-GUIDE-BOX', name: 'E2E Guide Box Shoe', size: '10', dimensions: '13 x 9 x 5', qty: 4, shelved: 4, locations: ['E2E-A1'] };

test('Empty Box Stock: a list that fails says so with a way to read again, and a slow answer never lands under a newer size', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const api = /\/api\/items\/box-stock\?/;
  await page.route(api, (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/box-stock');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('bs-load-failed')).toBeVisible();
  await expect(page.getByTestId('bs-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute(api);
  await page.route(api, async (route) => {
    const size = new URL(route.request().url()).searchParams.get('size') || '';
    if (size === '1') { await new Promise((r) => setTimeout(r, 900)); return route.fulfill(json({ ok: true, rows: [{ ...BOX, size: '1', name: 'E2E Slow Answer' }] })); }
    return route.fulfill(json({ ok: true, rows: size && size !== '10' ? [] : [BOX] }));
  });
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.boxstock-shoe')).toContainText('E2E Guide Box Shoe');
  // The red message of the failed read is gone after a read that worked.
  await expect(page.getByTestId('bs-error')).toHaveCount(0);
  await expect(page.getByTestId('bs-count')).toContainText('4 boxes on hand across 1 line');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These make the list shorter.');
  await page.keyboard.press('Escape');

  // "1" then "0": the answer to "1" comes last, and is thrown away.
  await page.getByPlaceholder('e.g. 10.5').pressSequentially('10', { delay: 30 });
  await expect(page.locator('.boxstock-shoe')).toContainText('E2E Guide Box Shoe');
  await page.waitForTimeout(1200);
  await expect(page.locator('.boxstock-shoe')).toContainText('E2E Guide Box Shoe');
  await expect(page.locator('.app')).not.toContainText('E2E Slow Answer');
  await expect(fab).toHaveAttribute('data-help', 'filtered');
  await page.getByPlaceholder('e.g. 10.5').fill('10.5');
  await expect(page.getByTestId('bs-none')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'no_match');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
});

const PAIR = { vin: 'SBM-261228-990301', name: 'E2E Guide Store Shoe', sku: 'E2E-GUIDE-IS1', size: '9', status: 'in_stock', created_at: '2026-12-28T15:00:00Z',
  instore_listed_alias: false, instore_listed_stockx: false, instore_listed_shopify: false, origin: 'E2E Store', photo_url: null };
const DONE = { ...PAIR, vin: 'SBM-261228-990302', name: 'E2E Guide Listed Shoe', sku: 'E2E-GUIDE-IS2', instore_listed_alias: true, instore_listed_stockx: true, instore_listed_shopify: true };

test('In-Store Listing: a list that fails says so, a tick that was not recorded says so, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const api = /\/api\/items\/instore-list\?/;
  await page.route(api, (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/instore-listing');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('istore-load-failed')).toBeVisible();
  await expect(page.getByTestId('istore-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  let rows = [PAIR, { ...PAIR, vin: 'SBM-261228-990303', size: '10' }, DONE];
  await page.unroute(api);
  await page.route(api, (route) => route.fulfill(json({ ok: true, rows })));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.istore-row')).toHaveCount(2);
  await expect(page.getByTestId('istore-count')).toHaveText('1 SKU still needs listing');
  // The page no longer promises that a ticked shoe "drops off" by itself.
  await expect(page.locator('.app')).toContainText('With Needs listing only ticked, a SKU leaves the list');
  await expect(fab).toHaveAttribute('data-help', 'to_list');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This picks which in-store pairs are shown.');
  await page.keyboard.press('Escape');

  // The server refuses the tick: the store stays off and the page says so.
  const row = page.locator('.istore-row', { hasText: 'E2E-GUIDE-IS1' });
  let answer = json({ ok: false, error: 'Could not update the listing status.' }, 500);
  await page.route('**/api/items/instore-listed', (route) => route.fulfill(answer));
  await row.getByRole('button', { name: 'Alias' }).click();
  await expect(page.getByTestId('istore-error')).toContainText('Could not update the listing status.');
  await expect(row.getByRole('button', { name: 'Alias' })).toHaveAttribute('aria-pressed', 'false');
  await expect(fab).toHaveAttribute('data-help', 'error');
  // The server changed fewer pairs than were sent: the ticks are read again, never guessed.
  answer = json({ ok: true, rows: [{ id: 1, vin: PAIR.vin }] });
  await row.getByRole('button', { name: 'Alias' }).click();
  await expect(page.getByTestId('istore-error')).toContainText('The list was read again.');
  await expect(row.getByRole('button', { name: 'Alias' })).toHaveAttribute('aria-pressed', 'false');
  // A tick that was recorded turns the store on, and the red message goes.
  answer = json({ ok: true, rows: [{ id: 1, vin: PAIR.vin }, { id: 2, vin: 'SBM-261228-990303' }] });
  await row.getByRole('button', { name: 'Alias' }).click();
  await expect(row.getByRole('button', { name: 'Alias' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('istore-error')).toHaveCount(0);

  await page.locator('label.check-pill input').check();
  await expect(page.locator('.istore-row')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'needs_only');
  // Everything ticked + "Needs listing only": says so. No pair at all: never "listed everywhere".
  rows = [DONE];
  await page.reload();
  await expect(page.getByTestId('istore-empty')).toContainText('Every in-store pair in this range is listed on all three stores');
  await expect(fab).toHaveAttribute('data-help', 'all_listed');
  rows = [];
  await page.reload();
  await expect(page.getByTestId('istore-empty')).toHaveText('No in-store pairs in this range.');
  await expect(fab).toHaveAttribute('data-help', 'empty_range');
});

const ORDER = { order: '#E2E9901', number: 'CK990001', slip: '', at: '2026-12-28T15:00:00Z', cancelled: false, name: 'E2E Guide SG Shoe', style: 'E2E-GUIDE-SG', size: '10', qty: 1,
  after: -1, now: 0, onShopify: true, ours: 0, others: 1, othersBefore: 1, othersText: '1 GOAT', verdict: 'hold', why: 'Shopify’s count for this size went to -1 when this order came in, so there is no pair for it.' };
const sg = (rows, extra = {}) => json({ ok: true, rows, matches: rows.map((r) => ({ sgOrder: r.order, name: r.name, style: r.style, size: r.size, platform: 'alias', order: '#E2E9800', number: '', at: '2026-12-28T10:00:00Z', before: true })),
  counts: { all: rows.length, hold: rows.filter((r) => r.verdict === 'hold').length, check: 0, shared: 0, ok: rows.filter((r) => r.verdict === 'ok').length, cancelled: 0 },
  from: '2026-12-27T20:00:00Z', to: '2026-12-28T20:00:00Z', logSince: '2026-12-24T00:00:00Z', last: null, canEdit: false, ...extra });

test('Stadium Goods Check: a read that fails over an earlier list says which list is shown, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const api = /\/api\/sg-daily\?/;
  let answer = json({ ok: false, error: 'Could not load the Stadium Goods check.' }, 500);
  await page.route(api, (route) => route.fulfill(answer));
  await page.goto('/sg-check');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('sgd-load-failed')).toBeVisible();
  await expect(page.getByTestId('sgd-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  answer = sg([ORDER, { ...ORDER, order: '#E2E9902', verdict: 'ok', others: 0, othersText: '', after: 1, now: 1, why: 'No other platform sold this size in the last 7 days.' }]);
  await page.getByTestId('sgd-show').click();
  await expect(page.getByTestId('sgd-row')).toHaveCount(2);
  await expect(page.getByTestId('sgd-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'hold');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These make the list shorter.');
  // A warehouse account has no "Daily file on Telegram" card, so the tour never lights it.
  await expect(page.getByTestId('sgd-settings')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('sgd-toggle').click();
  await expect(page.getByTestId('sgd-matches')).toContainText('Before it');

  await page.getByTestId('sgd-filter-shared').click();
  await expect(page.getByTestId('sgd-none')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'no_match');
  await page.getByTestId('sgd-filter-all').click();

  // A time the server refuses: the earlier list stays, and the page says which time it covers.
  answer = json({ ok: false, error: 'The To time must be after the From time.' }, 400);
  await page.getByTestId('sgd-from').fill('2026-12-28T18:00');
  await page.getByTestId('sgd-to').fill('2026-12-28T09:00');
  await page.getByTestId('sgd-show').click();
  await expect(page.getByTestId('sgd-error')).toContainText('The To time must be after the From time.');
  await expect(page.getByTestId('sgd-stale')).toContainText('The list below was not changed.');
  await expect(page.getByTestId('sgd-stale')).toContainText('12/27');
  await expect(fab).toHaveAttribute('data-help', 'stale');
  answer = sg([]);
  await page.getByTestId('sgd-since').click();
  await expect(page.getByTestId('sgd-empty')).toBeVisible();
  await expect(page.getByTestId('sgd-stale')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'empty');
});

test('Stadium Goods Check: an admin gets the daily-file card in the tour', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  await page.route(/\/api\/sg-daily\?/, (route) => route.fulfill(sg([{ ...ORDER, verdict: 'ok', others: 0, othersText: '' }], { canEdit: true, settings: { on: false, chatId: '', hour: 7 } })));
  await page.goto('/sg-check');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('sgd-settings')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  const tour = page.getByTestId('page-guide-tour');
  for (let i = 0; i < 3; i += 1) await page.getByTestId('page-guide-next').click();
  await expect(tour).toContainText('These are the settings of the daily file.');
});
