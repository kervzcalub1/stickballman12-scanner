// The "?" guide on Alias Cross-Listing, II Export, the Lost Package Tracker Tool and the Order
// Email Finder (docs/context/page-guide.md), and the fixes the scenario QA asked for. Pure rules
// first, then a browser pass on each page. The browser tests answer the pages' calls themselves,
// so they depend on no local data, on no marketplace and on no mailbox.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { ALIAS_CROSS_HELP, ALIAS_CROSS_HELP_SETTINGS, aliasCrossHelpKey, aliasCrossTour, SALES_CAP } from '../src/lib/help/aliasCross.js';
import { II_EXPORT_HELP, iiExportHelpKey, iiExportTour } from '../src/lib/help/iiExport.js';
import { LOST_PACKAGES_HELP, lostPackagesHelpKey, lostPackagesTour } from '../src/lib/help/lostPackages.js';
import { ORDER_EMAIL_FINDER_HELP, orderEmailFinderHelpKey, orderEmailFinderTour } from '../src/lib/help/orderEmailFinder.js';
import { COMP_MODES } from '../src/lib/presellCompete.js';
import { MAX_SKUS } from '../src/lib/crossListing.js';
import { CLASSES, P2_LABEL } from '../src/lib/lostPackage.js';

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

test('alias cross-listing guide: the key follows the tab and the screen, in priority order', () => {
  const K = aliasCrossHelpKey;
  // New, step 1.
  expect(K({})).toBe('new_start');
  expect(K({ tab: 'new', loaded: true, n: { step: 'pick', results: null, picked: 0 } })).toBe('new_start');
  expect(K({ tab: 'new', error: true, n: { step: 'pick', searchError: true, results: 0, picked: 2 } })).toBe('new_search_error');
  expect(K({ tab: 'new', error: true, n: { step: 'pick', results: 3 } })).toBe('load_error');
  expect(K({ tab: 'new', loaded: true, error: true, n: { step: 'pick', results: 3 } })).toBe('reload_error');
  expect(K({ tab: 'new', n: { step: 'pick', results: 0, picked: 2 } })).toBe('new_none');
  expect(K({ tab: 'new', n: { step: 'pick', results: 5, picked: 1 } })).toBe('new_one');
  expect(K({ tab: 'new', n: { step: 'pick', results: 5, picked: 3 } })).toBe('new_picked');
  expect(K({ tab: 'new', n: { step: 'pick', results: 5, picked: 0 } })).toBe('new_results');
  // New, step 2: a run and its result win over everything else.
  const z = { step: 'sizes', picked: 2 };
  expect(K({ tab: 'new', error: true, n: { ...z, busy: true, done: 'failed', pricesFailed: true } })).toBe('sizes_listing');
  expect(K({ tab: 'new', error: true, n: { ...z, done: 'failed', ready: true } })).toBe('sizes_failed');
  expect(K({ tab: 'new', n: { ...z, done: 'short' } })).toBe('sizes_short');
  expect(K({ tab: 'new', n: { ...z, done: 'ok', adding: true } })).toBe('sizes_done');
  expect(K({ tab: 'new', loaded: true, error: true, n: { ...z, pricesFailed: true } })).toBe('reload_error');
  expect(K({ tab: 'new', loaded: true, n: { ...z, pricesFailed: true, ready: true } })).toBe('sizes_prices_failed');
  expect(K({ tab: 'new', loaded: true, n: { ...z, ready: true, adding: true } })).toBe('sizes_ready');
  expect(K({ tab: 'new', loaded: true, n: { ...z, adding: true } })).toBe('sizes_add');
  expect(K({ tab: 'new', loaded: true, n: z })).toBe('sizes');
  // Listed.
  expect(K({ tab: 'listed' })).toBe('listed_loading');
  expect(K({ tab: 'listed', error: true })).toBe('load_error');
  expect(K({ tab: 'listed', loaded: true, error: true, listed: { all: 2, rows: 2, editing: true, problem: true } })).toBe('listed_edit');
  expect(K({ tab: 'listed', loaded: true, error: true, listed: { all: 2, rows: 2 } })).toBe('reload_error');
  expect(K({ tab: 'listed', loaded: true, listed: { all: 0, rows: 0 } })).toBe('listed_empty');
  expect(K({ tab: 'listed', loaded: true, listed: { all: 2, rows: 0, problem: true } })).toBe('listed_no_match');
  expect(K({ tab: 'listed', loaded: true, listed: { all: 2, rows: 2, problem: true, short: true } })).toBe('listed_problem');
  expect(K({ tab: 'listed', loaded: true, listed: { all: 2, rows: 2, short: true } })).toBe('listed_short');
  expect(K({ tab: 'listed', loaded: true, listed: { all: 2, rows: 2 } })).toBe('listed');
  // Sales.
  expect(K({ tab: 'sales' })).toBe('sales_loading');
  expect(K({ tab: 'sales', error: true })).toBe('load_error');
  expect(K({ tab: 'sales', loaded: true, sales: 0, notSent: true })).toBe('sales_empty');
  expect(K({ tab: 'sales', loaded: true, sales: SALES_CAP, notSent: true })).toBe('sales_capped');
  expect(K({ tab: 'sales', loaded: true, sales: 3, notSent: true })).toBe('sales_not_sent');
  expect(K({ tab: 'sales', loaded: true, sales: 3 })).toBe('sales');
  // Compete has its own read.
  expect(K({ tab: 'compete', loaded: true })).toBe('compete_loading');
  expect(K({ tab: 'compete', compete: { error: true } })).toBe('compete_load_error');
  expect(K({ tab: 'compete', compete: { loaded: true, error: true, here: true, master: true } })).toBe('compete_error');
  expect(K({ tab: 'compete', compete: { loaded: true, master: true, groups: 2 } })).toBe('compete_not_live');
  expect(K({ tab: 'compete', compete: { loaded: true, here: true, master: true } })).toBe('compete_empty');
  expect(K({ tab: 'compete', compete: { loaded: true, here: true, master: true, lock: true, groups: 2 } })).toBe('compete_on');
  expect(K({ tab: 'compete', compete: { loaded: true, here: true, lock: true, groups: 2 } })).toBe('compete_lock_only');
  expect(K({ tab: 'compete', compete: { loaded: true, here: true, groups: 2 } })).toBe('compete_off');
  // Settings.
  expect(K({ tab: 'settings' })).toBe('settings_loading');
  expect(K({ tab: 'settings', settings: { failed: true } })).toBe('settings_error');
  expect(K({ tab: 'settings', settings: { loaded: true, failed: true } })).toBe('settings_denied');
  expect(K({ tab: 'settings', settings: { loaded: true, canEdit: true, failed: true } })).toBe('settings_failed');
  expect(K({ tab: 'settings', settings: { loaded: true, canEdit: true } })).toBe('settings_no_chat');
  expect(K({ tab: 'settings', settings: { loaded: true, canEdit: true, chat: true } })).toBe('settings');
});

test('II Export, Lost Package Tracker and Order Email Finder guides: the key follows the screen, in priority order', () => {
  const I = iiExportHelpKey;
  const d = { hasData: true, every: 9, lines: 9 };
  expect(I({})).toBe('loading');
  expect(I({ error: true })).toBe('load_error');
  expect(I({ ...d, pricing: true, error: true, markupBad: true })).toBe('pricing');
  expect(I({ ...d, error: true, markupBad: true, waiting: true })).toBe('error');
  expect(I({ ...d, every: 0, lines: 0, markupBad: true, waiting: true })).toBe('markup_bad');
  expect(I({ ...d, every: 0, lines: 0 })).toBe('empty');
  expect(I({ ...d, waiting: true, viewing: true, lines: 0, done: true })).toBe('waiting');
  expect(I({ ...d, viewing: true, lines: 0 })).toBe('left_out');
  expect(I({ ...d, lines: 0, perBad: true })).toBe('no_match');
  expect(I({ ...d, perBad: true, done: true, picked: 2 })).toBe('per_bad');
  expect(I({ ...d, done: true, picked: 2 })).toBe('done');
  expect(I({ ...d, picked: 2 })).toBe('selection');
  expect(I(d)).toBe('ready');

  const L = lostPackagesHelpKey;
  const run = { runId: true, run: true, setupKnown: true, setup: true, lost: 4, p2: 'none' };
  expect(L({})).toBe('runs_loading');
  expect(L({ runsError: true })).toBe('runs_error');
  expect(L({ runsLoaded: true, runs: 0 })).toBe('no_runs');
  expect(L({ runsLoaded: true, runs: 3 })).toBe('ready');
  expect(L({ ...run, scanning: true, error: true, file: true })).toBe('scanning');
  expect(L({ ...run, error: true, file: true })).toBe('error');
  expect(L({ ...run, file: true, incomplete: true })).toBe('file_picked');
  expect(L({ runId: true, runError: true })).toBe('run_error');
  expect(L({ runId: true })).toBe('run_loading');
  // A re-read that failed over older data: the red line wins over the ordinary keys.
  expect(L({ ...run, runError: true, incomplete: true, removedView: true, p2: 'done' })).toBe('run_stale');
  expect(L({ ...run, runError: true, error: true })).toBe('error');
  expect(L({ runsLoaded: true, runs: 3, runsError: true })).toBe('runs_stale');
  expect(L({ runsLoaded: true, runs: 0, runsError: true })).toBe('runs_stale');
  expect(L({ ...run, incomplete: true, removedView: true, p2: 'running' })).toBe('run_incomplete');
  expect(L({ ...run, removedView: true, p2: 'running' })).toBe('removed_view');
  for (const p of ['running', 'paused', 'stopped', 'done']) expect(L({ ...run, p2: p, setup: false })).toBe(`p2_${p}`);
  expect(L({ ...run, setup: false, lost: 0 })).toBe('p2_not_setup');
  // Until the server has said whether Phase 2 is set up, the guide does not say it is not.
  expect(L({ ...run, setupKnown: false, setup: false })).toBe('run_ready');
  expect(L({ ...run, lost: 0 })).toBe('run_no_lost');
  expect(L(run)).toBe('run_ready');

  const O = orderEmailFinderHelpKey;
  const res = { hasRes: true, emails: 3 };
  expect(O({})).toBe('start');
  expect(O({ ...res, camera: true, busy: true, error: true })).toBe('camera');
  expect(O({ ...res, busy: true, error: true })).toBe('searching');
  expect(O({ ...res, error: true, open: true })).toBe('error');
  expect(O({ hasRes: true, off: true, emails: 0 })).toBe('off');
  expect(O({ ...res, open: true, mailboxFailed: true })).toBe('partial');
  expect(O({ ...res, emails: 0, mailboxFailed: true, dates: true })).toBe('partial');
  expect(O({ ...res, emails: 0, dates: true })).toBe('none_dates');
  expect(O({ ...res, emails: 0 })).toBe('none');
  expect(O({ ...res, exact: 1, receipts: 2 })).toBe('exact');
  expect(O({ ...res, receipts: 2 })).toBe('receipts');
  expect(O(res)).toBe('found');
});

test('the four guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(ALIAS_CROSS_HELP_SETTINGS, aliasCrossTour);
  checkTexts(II_EXPORT_HELP, iiExportTour);
  checkTexts(LOST_PACKAGES_HELP, lostPackagesTour);
  checkTexts(ORDER_EMAIL_FINDER_HELP, orderEmailFinderTour);
  // Someone with no Settings tab can open "Every situation": nothing there, and no tour step of
  // theirs, sends them to a tab they do not have.
  const base = JSON.stringify(ALIAS_CROSS_HELP) + JSON.stringify(Object.keys(ALIAS_CROSS_HELP).map((k) => aliasCrossTour(k)));
  expect(base).not.toContain('Settings');
  expect(base).not.toContain('Check Access');
  expect(Object.keys(ALIAS_CROSS_HELP).some((k) => k.startsWith('settings'))).toBe(false);
  expect(Object.keys(ALIAS_CROSS_HELP_SETTINGS).filter((k) => k.startsWith('settings')).length).toBe(6);
  // The guides quote the pages' own labels and limits: a renamed label fails here.
  const alias = JSON.stringify(ALIAS_CROSS_HELP_SETTINGS);
  for (const label of Object.values(COMP_MODES)) expect(alias, label).toContain(`“${label}”`);
  expect(alias).toContain(`at most ${MAX_SKUS} SKUs`);
  expect(alias).toContain(`up to ${SALES_CAP} sales`);
  const lost = JSON.stringify(LOST_PACKAGES_HELP) + JSON.stringify(lostPackagesTour('run_ready'));
  for (const c of CLASSES) expect(lost, c).toContain(c);
  for (const k of ['lost', 'failed']) expect(lost, k).toContain(`“${P2_LABEL[k]}”`);
});

/* ------------------------------ Alias Cross-Listing ------------------------------ */

const LIST = { ok: true, groups: [], sales: [], chatSet: true, canSettings: false };
const nine = Array.from({ length: 9 }, (_, i) => ({ catalogId: `cat-${i}`, sku: `GD${1000 + i}-00${i}`, name: `E2E Guide Shoe ${i}`, image: null, gender: 'men', released: null, sizes: [{ label: '9', value: 9 }] }));

test('Alias Cross-Listing: a list that fails says so with a way to read again, and the "?" follows the tab', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/cross-listing/list', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/ph/alias-cross?tab=listed');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('xl-error')).toContainText('Server is down.');
  await expect(page.getByTestId('xl-loading')).toContainText('The list was not loaded.');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.getByRole('tab', { name: /^Sales/ }).click();
  await expect(page.getByTestId('xl-loading')).toContainText('The list was not loaded.');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.getByRole('tab', { name: /^Listed/ }).click();
  await page.unroute('**/api/cross-listing/list');
  await page.route('**/api/cross-listing/list', (route) => route.fulfill(json(LIST)));
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('xl-listed-empty')).toBeVisible();
  await expect(page.getByTestId('xl-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'listed_empty');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('No group is shown.');
  // "Every situation" for someone with no Settings tab holds no text of that tab.
  await page.getByTestId('page-guide-all').click();
  await expect(page.getByRole('dialog', { name: 'Every situation' })).toContainText('Start by finding the shoe on Alias.');
  await expect(page.getByRole('dialog', { name: 'Every situation' })).not.toContainText('Telegram settings');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: /^Sales/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'sales_empty');
});

test('Alias Cross-Listing: a ninth SKU says why it is not picked, and a run that stopped says to check before listing again', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/cross-listing/list', (route) => route.fulfill(json(LIST)));
  await page.route('**/api/cross-listing/search**', (route) => route.fulfill(json({ ok: true, results: nine })));
  await page.route('**/api/cross-listing/prices', (route) => route.fulfill(json({ ok: true, prices: { 9: { lowestListing: 150, lastSold: 140 } } })));
  await page.route('**/api/cross-listing/create', (route) => route.fulfill(json({ ok: false, error: 'Could not finish listing — check the Listed tab for what went through.' }, 500)));
  await page.goto('/ph/alias-cross');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'new_start');
  await page.getByLabel('Shoe name or SKU').fill('E2E Guide Shoe');
  await page.getByRole('button', { name: 'Search Alias' }).click();
  await expect(fab).toHaveAttribute('data-help', 'new_results');
  const cards = page.locator('.xl-results .xl-card');
  await cards.nth(0).click();
  await expect(fab).toHaveAttribute('data-help', 'new_one');
  for (let i = 1; i < 8; i += 1) await cards.nth(i).click();
  await expect(fab).toHaveAttribute('data-help', 'new_picked');
  await cards.nth(8).click();
  await expect(page.getByTestId('xl-search-error')).toContainText('at most 8 SKUs');
  await expect(page.locator('.xl-picked .xl-chip')).toHaveCount(8);
  await expect(fab).toHaveAttribute('data-help', 'new_search_error');
  // Down to two SKUs, then the sizes.
  for (let i = 2; i < 8; i += 1) await page.getByRole('button', { name: `Remove ${nine[i].sku}` }).click();
  await expect(page.getByTestId('xl-search-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Next: sizes and prices' }).click();
  await expect(fab).toHaveAttribute('data-help', 'sizes');
  await page.getByLabel('Pairs, size 9', { exact: true }).fill('1');
  await page.getByRole('button', { name: 'Price blanks at the lowest ask' }).click();
  await expect(fab).toHaveAttribute('data-help', 'sizes_ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This button lists on the live Alias account.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'List on Alias (2)' }).click();
  await expect(page.locator('.xl-done')).toContainText('check what went through before you list again');
  await expect(fab).toHaveAttribute('data-help', 'sizes_failed');
  // The size is still filled in: it was not confirmed.
  await expect(page.getByLabel('Pairs, size 9', { exact: true })).toHaveValue('1');
});

test('Alias Cross-Listing: the Compete tab that fails to load can be read again', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/cross-listing/list', (route) => route.fulfill(json(LIST)));
  await page.route('**/api/cross-listing/compete', (route) => route.fulfill(json({ ok: false, error: 'Could not update price compete.' }, 500)));
  await page.goto('/alias-cross?tab=compete');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('xc-wait')).toContainText('The switches were not loaded.');
  await expect(fab).toHaveAttribute('data-help', 'compete_load_error');
  await page.unroute('**/api/cross-listing/compete');
  await page.route('**/api/cross-listing/compete', (route) => route.fulfill(json({ ok: true, master: false, lock: false, all: { on: false, mode: 'undercut' }, lastRun: null, running: false,
    here: false, alertChat: true, everyMin: 15, groups: [], log: [] })));
  await page.getByTestId('xc-wait').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByText('This server doesn’t move prices')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'compete_not_live');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This starts a price check at once.');
});

/* ----------------------------------- II Export ----------------------------------- */

const PAIR = { name: 'Nike E2E Guide Shoe', sku: 'GD1000-100', size: '9', upc: null, status: 'in_stock', global_indicator: 100, cost: 50, upc_cost: null, size_cost: null,
  created_at: '2026-11-01T10:00:00.000Z', date_received: '2026-11-01', location_code: 'A1-01', kind: 'receiving', gender: null };

test('II Export: a markup that is not a number is the reason the list is gone, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  let fail = true;
  await page.route('**/api/ii-export', (route) => (fail ? route.fulfill(json({ ok: false, error: 'Could not load the inventory for the II export.' }, 500))
    : route.fulfill(json({ ok: true, rows: [{ ...PAIR, id: 1, vin: 'SBM-T-1' }, { ...PAIR, id: 2, vin: 'SBM-T-2', sku: 'GD2000-100' }], at: '2026-12-28T15:00:00.000Z' }))));
  await page.goto('/ii-export?tab=csv&markup=abc');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('iix-loading')).toHaveText('Not loaded.');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByTestId('iix-error').getByRole('button', { name: 'Try again' }).click();
  // The list used to say "No pairs to upload." here.
  await expect(page.getByTestId('iix-empty')).toContainText('Fix the markup above.');
  await expect(page.getByText('No pairs to upload.')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'markup_bad');
  await page.locator('.iix-settings input').first().fill('12');
  await expect(page.locator('.iix-table tbody tr')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.locator('.iix-table tbody input[type="checkbox"]').first().check();
  await expect(fab).toHaveAttribute('data-help', 'selection');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Each button makes a file. None changes a pair.');
  await page.keyboard.press('Escape');
  await page.getByLabel('Show', { exact: true }).selectOption('notshoe');
  await expect(fab).toHaveAttribute('data-help', 'left_out');
});

/* --------------------------- Lost Package Tracker Tool --------------------------- */

const RUN = { id: 5, month_label: 'November 2026', source_name: 'Make Order Updates Sheet November 2026.xlsx', created_by: 'E2E PH', created_at: '2026-12-28T15:00:00.000Z',
  sheets_scanned: 1, rows_scanned: 2, rows_skipped: 0, counts: { Lost: 1, Delivered: 0, Cancelled: 0, Refunded: 0 }, order_count: 1, uploaded: 1,
  p2_status: 'none', p2_by: null, p2_total: 0, p2_checked: 0, p2_last: null, p2_counts: {} };
const ORDER = { id: 51, key: 'T:123456789012', tracking: '123456789012', order_number: 'E2E-1', tracking_fallback: '', store: 'Nike', product: 'E2E Guide Shoe', sku: 'GD1000-100', qty: '1',
  courier: 'FedEx', order_date: '2026-11-02', eta: '', status_written: 'Shipped', first_sheet: 'Nov 2', evidence: '', p1_class: 'Lost', p2_class: null, p2_state: 'none', removed_at: null };

test('Lost Package Tracker: reads that fail say so with a way to read again, and Phase 2 is not called "not set up" before the server has said', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let runsFail = true; let runFail = true;
  await page.route('**/api/lost-packages/runs', (route) => (runsFail ? route.fulfill(json({ ok: false, error: 'Could not reach the saved runs.' }, 500))
    : route.fulfill(json({ ok: true, runs: [RUN], carriers: { ready: false, missing: ['EASYPOST_API_KEY'] } }))));
  await page.route('**/api/lost-packages/orders**', (route) => (runFail ? route.fulfill(json({ ok: false, error: 'Could not save those orders.' }, 500))
    : route.fulfill(json({ ok: true, run: RUN, orders: [ORDER] }))));
  await page.goto('/ph/lost-packages');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('lp-runs-failed')).toContainText('The saved runs were not read.');
  await expect(page.getByTestId('lp-runs-wait')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'runs_error');
  // A run opened while the list of runs is still not read: the run itself fails first.
  await page.goto('/ph/lost-packages?run=5');
  await expect(page.getByTestId('lp-run-failed')).toContainText('The run was not read.');
  await expect(fab).toHaveAttribute('data-help', 'run_error');
  runFail = false;
  await page.getByTestId('lp-run-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.lp-run')).toContainText('November 2026');
  await expect(page.getByTestId('lp-run-failed')).toHaveCount(0);
  // The server has not said whether Phase 2 is set up (the runs read failed): no yellow line claims it is not.
  await expect(page.getByTestId('lp-nosetup')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Run Phase 2 on these results/ })).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'run_ready');
  runsFail = false;
  await page.getByTestId('lp-runs-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('lp-nosetup')).toContainText('EASYPOST_API_KEY');
  await expect(page.getByTestId('lp-runs-failed')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'p2_not_setup');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Phase 2 is not set up on this server.');
});

/* ------------------------------- Order Email Finder ------------------------------- */

const MAIL = { account: 1, mailbox: 'box@example.com', folder: 'INBOX', uid: 1, subject: 'Your Nike receipt', from: 'Nike <n@example.com>', date: '2026-12-28T15:30:00.000Z',
  receipt: true, hasTerm: true, store: 'Nike', orderNumber: 'T09000000CY7BE8', pairs: 2, total: 200, attachments: [], barcodes: [] };

test('Order Email Finder: the "?" follows the answer, and a scan made while the guide is open is not taken', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  let answer = { ok: true, on: true, searched: 'T09000000CY7BE8', tried: [{ term: 'T09000000CY7BE8', found: 1 }], errors: [], emails: [MAIL] };
  let asked = 0;
  await page.route('**/api/mail/order-find**', (route) => { asked += 1; return route.fulfill(json(answer)); });
  await page.route('**/api/mail/search**', (route) => route.fulfill(json({ ok: true, email: { subject: 'Your Nike receipt', text: 'Order T09000000CY7BE8, thank you' } })));
  await page.goto('/order-email-finder');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'start');
  const box = page.getByLabel('Order number');
  await box.fill('T09000000CY7BE8');
  await box.press('Enter');
  await expect(page.getByText('Receipt for this order')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'exact');
  await page.getByRole('button', { name: /Your Nike receipt/ }).click();
  await expect(page.locator('.oef-text mark')).toHaveText('T09000000CY7BE8');
  await expect(fab).toHaveAttribute('data-help', 'open');
  // The guide is open and a handheld scanner types: nothing is searched, and the page says so.
  const before = asked;
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('T0Y000000E9C7PB');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('oef-error')).toContainText('that scan was not taken');
  expect(asked).toBe(before);
  await expect(fab).toHaveAttribute('data-help', 'error');
  // A mailbox that could not be searched outranks "No email found."
  answer = { ok: true, on: true, searched: 'T09000000CY7BE8', tried: [{ term: 'T09000000CY7BE8', found: 0 }], errors: [{ mailbox: 'box@example.com', error: 'Login failed' }], emails: [] };
  await box.fill('T09000000CY7BE8');
  await box.press('Enter');
  await expect(page.getByTestId('oef-mailbox-failed')).toContainText('could not be searched');
  await expect(fab).toHaveAttribute('data-help', 'partial');
  answer = { ok: true, on: false, searched: null, tried: [], emails: [], errors: [] };
  await box.press('Enter');
  await expect(page.getByTestId('oef-off')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'off');
});
