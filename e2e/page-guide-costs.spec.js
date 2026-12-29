// The "?" guide on the Costs page (docs/context/page-guide.md): its two lists + search, the
// Cost lookup tab and the From emails tab, and the fixes the scenario QA asked for. Pure rules
// first, then browser passes. The browser tests answer the page's calls themselves, so they do
// not depend on the local data.
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import {
  COSTS_HELP, costsHelpKey, costsTour, COST_LOOKUP_HELP, costLookupHelpKey, costLookupTour,
  COST_EMAILS_HELP, costEmailsHelpKey, costEmailsTour,
} from '../src/lib/help/costs.js';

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

test('costs guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, groups: 3 };
  expect(costsHelpKey({})).toBe('loading');
  expect(costsHelpKey({ failed: 'list', error: true })).toBe('load_error');
  expect(costsHelpKey({ failed: 'search', error: true })).toBe('search_error');
  // What the person is doing wins over everything the list says.
  expect(costsHelpKey({ ...list, upload: true, typed: 2, error: true, capped: true })).toBe('upload');
  expect(costsHelpKey({ ...list, typed: 2, error: true, capped: true, searching: true })).toBe('typed');
  expect(costsHelpKey({ ...list, error: true, capped: true })).toBe('error');
  expect(costsHelpKey({ ...list, searching: true, zero: true })).toBe('search');
  expect(costsHelpKey({ loaded: true, groups: 0, searching: true, sup: true })).toBe('search_none');
  // The exact reason the list is empty.
  expect(costsHelpKey({ loaded: true, groups: 0, zero: true, sup: true })).toBe('empty_zero');
  expect(costsHelpKey({ loaded: true, groups: 0, sup: true })).toBe('empty_supplier');
  expect(costsHelpKey({ loaded: true, groups: 0 })).toBe('empty');
  expect(costsHelpKey({ ...list, capped: true, zero: true })).toBe('capped');
  expect(costsHelpKey({ ...list, zero: true })).toBe('zero');
  expect(costsHelpKey(list)).toBe('ready');
});

test('cost lookup + from emails guides: the key follows the screen, in priority order', () => {
  expect(costLookupHelpKey({})).toBe('loading');
  expect(costLookupHelpKey({ loaded: true, failed: true, all: 0 })).toBe('load_error');
  expect(costLookupHelpKey({ loaded: true, all: 0, searched: true })).toBe('none_search');
  expect(costLookupHelpKey({ loaded: true, all: 0 })).toBe('none');
  expect(costLookupHelpKey({ loaded: true, all: 4, shown: 0, cut: true })).toBe('none_source');
  expect(costLookupHelpKey({ loaded: true, all: 4, shown: 4, searched: true, cut: true })).toBe('cut');
  expect(costLookupHelpKey({ loaded: true, all: 4, shown: 4, searched: true })).toBe('search');
  expect(costLookupHelpKey({ loaded: true, all: 4, shown: 4 })).toBe('ready');

  const on = { loaded: true, configured: true };
  expect(costEmailsHelpKey({})).toBe('loading');
  expect(costEmailsHelpKey({ error: true })).toBe('load_error');
  expect(costEmailsHelpKey({ ...on, confirming: true, error: true, status: 'done', priced: 3 })).toBe('confirming');
  expect(costEmailsHelpKey({ ...on, error: true, status: 'running' })).toBe('error');
  // Pairs not loaded: Apply is disabled, so the text is never "apply it", with or without the red message.
  expect(costEmailsHelpKey({ ...on, status: 'done', priced: 3, flags: 1, rowsFailed: true })).toBe('rows_failed');
  expect(costEmailsHelpKey({ ...on, status: 'done', priced: 3, rowsFailed: true, error: true })).toBe('rows_failed');
  expect(costEmailsHelpKey({ ...on, status: 'running', rowsFailed: true })).toBe('running');
  // An applied run's costs ARE saved: it never gets the "nothing was saved" text.
  expect(costEmailsHelpKey({ ...on, status: 'applied', priced: 3, rowsFailed: true })).not.toBe('rows_failed');
  expect(costEmailsHelpKey({ ...on, status: 'running', stalled: true })).toBe('stalled');
  expect(costEmailsHelpKey({ ...on, status: 'running' })).toBe('running');
  expect(costEmailsHelpKey({ ...on, status: 'done', stale: true, priced: 3 })).toBe('stale');
  expect(costEmailsHelpKey({ ...on, status: 'done', priced: 3, flags: 1 })).toBe('done_check');
  expect(costEmailsHelpKey({ ...on, status: 'done', priced: 3 })).toBe('done');
  expect(costEmailsHelpKey({ ...on, status: 'done', priced: 0 })).toBe('done_none');
  // A finished run can still be applied on a server that cannot start a new one.
  expect(costEmailsHelpKey({ loaded: true, status: 'done', priced: 3 })).toBe('done');
  expect(costEmailsHelpKey({ loaded: true, status: 'applied' })).toBe('not_set_up');
  expect(costEmailsHelpKey({ loaded: true })).toBe('not_set_up');
  expect(costEmailsHelpKey({ ...on, status: 'failed' })).toBe('failed');
  expect(costEmailsHelpKey({ ...on, status: 'stopped' })).toBe('stopped');
  expect(costEmailsHelpKey({ ...on, status: 'applied', noPairs: true })).toBe('applied');
  expect(costEmailsHelpKey({ ...on, noPairs: true })).toBe('no_pairs');
  expect(costEmailsHelpKey(on)).toBe('ready');
});

test('the three guides: every text is a complete sentence, and the labels they quote are on the screens', () => {
  checkTexts(COSTS_HELP, costsTour);
  checkTexts(COST_LOOKUP_HELP, costLookupTour);
  checkTexts(COST_EMAILS_HELP, costEmailsTour);
  // The guide quotes the screens' own labels: a renamed label fails here.
  const src = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const texts = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');
  const pairs = [
    [texts(COSTS_HELP, costsTour), src('screens/ItemCosts.jsx') + src('components/CostBackfill.jsx') + src('components/common.jsx'),
      ['Save', 'Save all', 'Undo changes', 'Fill all', 'Only sizes with no cost yet', '← Back to the backlog', '⬆ Upload filled CSV', 'Export CSV', 'Clear filters',
        'No cost on file', '$0 — check these', 'Cost lookup', 'From emails', 'All sizes', '~ mixed', '↻ Try again', 'Find', 'Cancel', 'Check what can be filled', 'Cost per pair', 'CSV upload', 'Today', 'Month']],
    [texts(COST_LOOKUP_HELP, costLookupTour), src('components/CostLookup.jsx'),
      ['Find', 'Clear', 'CSV', 'Cost by size', 'Latest cost', 'Lowest – highest', 'Average ea', 'Pairs bought', 'Price paid ea', 'Actual cost ea', 'more matches than shown', '↻ Try again', 'How “Actual cost ea” is worked out']],
    [texts(COST_EMAILS_HELP, costEmailsTour), src('components/CostsFromEmails.jsx'),
      ['Read the emails', 'Stop', 'Continue', 'Cancel', 'Clear', 'Yes, save', 'Apply', 'Priced', 'Not priced', 'Download the whole preview (CSV)', 'What to read', 'Only this SKU (optional)', '↻ Try again', 'The pairs were not loaded.', 'Paid', 'Listed']],
  ];
  for (const [guide, screen, labels] of pairs) for (const label of labels) {
    expect(guide, `guide: ${label}`).toContain(label);
    expect(screen, `screen: ${label}`).toContain(label);
  }
});

const row = (n, over = {}) => ({ vin: `SBM-261228-99000${n}`, name: 'E2E Guide Runner', sku: 'E2E-GUIDE-C01', size: '9', gender: null, colorway: '', status: 'in_stock',
  cost: null, created_at: '2026-12-28T15:00:00Z', created_by: 'E2E', batch_id: 990001, batch_code: 'B-E2EGUIDE-1', supplier_name: 'E2E Guide Supplier', kind: 'receiving', date_received: '2026-12-28', ...over });
const TWO = [row(1), row(2, { sku: 'E2E-GUIDE-C02', name: 'E2E Guide Trainer', size: '10' })];
const listBody = (rows) => ({ ok: true, rows, suppliers: rows.length ? [{ value: 'E2E Guide Supplier', pairs: rows.length }] : [], total: rows.length });
const isSearch = (route) => new URL(route.request().url()).searchParams.has('q');
const isZero = (route) => new URL(route.request().url()).searchParams.get('mode') === 'zero';

test('Costs: a list that fails says so with a way to read again; typed costs are not thrown away unasked', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let fail = true;
  await page.route('**/api/items/costs?*', (route) => (fail ? route.fulfill(json({ ok: false, error: 'Could not load costs.' }, 500))
    : route.fulfill(json(listBody(isZero(route) ? [] : TWO)))));
  await page.goto('/costs');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('cost-load-failed')).toContainText('The list was not loaded.');
  await expect(page.getByTestId('cost-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.cost-card')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This box finds one shoe, with a cost or without.');
  await page.keyboard.press('Escape');

  // A typed cost: the "?" says it is not saved, and another tab asks first. "Cancel" keeps it.
  const box = page.locator('.cost-card').first().locator('.cost-size input');
  await box.fill('95');
  await expect(fab).toHaveAttribute('data-help', 'typed');
  const asked = [];
  page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.getByRole('tab', { name: /^\$0/ }).click();
  expect(asked[0]).toContain('not saved yet');
  await expect(box).toHaveValue('95');
  await expect(page.getByRole('tab', { name: /^No cost on file/ })).toHaveAttribute('aria-selected', 'true');
  // "OK" leaves. The $0 tab with nothing in it does not say every pair has a cost.
  page.once('dialog', (d) => d.accept());
  await page.getByRole('tab', { name: /^\$0/ }).click();
  await expect(page.getByTestId('cost-empty')).toHaveText('No pair in this range is recorded at $0.');
  await expect(fab).toHaveAttribute('data-help', 'empty_zero');
});

test('Costs: a search that fails can be tried again, and the "?" follows the search', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let search = json({ ok: false, error: 'Could not load costs.' }, 500);
  await page.route('**/api/items/costs?*', (route) => route.fulfill(isSearch(route) ? search : json(listBody(TWO))));
  await page.goto('/ph/costs?q=E2E-GUIDE-C01');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('cost-load-failed')).toContainText('The search was not done.');
  await expect(fab).toHaveAttribute('data-help', 'search_error');
  search = json({ ok: true, rows: [] });
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('cost-empty')).toHaveText('No pairs found.');
  await expect(fab).toHaveAttribute('data-help', 'search_none');
  search = json({ ok: true, rows: [row(1, { cost: 80 }), row(3, { batch_id: 990002, batch_code: 'B-E2EGUIDE-2' })] });
  await page.getByRole('button', { name: 'Find' }).click();
  await expect(page.locator('.cost-card')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'search');
  await page.getByRole('button', { name: /Back to the backlog/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
});

test('Costs: a waiting file is dropped when the filters change, and the export leaves out a pair costed here', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/items/costs?*', (route) => route.fulfill(json(listBody(TWO))));
  await page.route('**/api/items/cost-import', (route) => route.fulfill(json({ ok: true, applied: false, skus: 1, pairs: 1,
    matched: [{ sku: 'E2E-GUIDE-C01', supplier: 'E2E Guide Supplier', cost: 95, pairs: 1 }], unmatched: [] })));
  await page.route('**/api/items/set-cost', (route) => route.fulfill(json({ ok: true, updated: 1, cost: 95 })));
  await page.goto('/costs');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.cost-card')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Export CSV \(2 rows\)/ })).toBeVisible();
  await page.getByLabel('Filled CSV file').setInputFiles({ name: 'filled.csv', mimeType: 'text/csv',
    buffer: Buffer.from('SKU,Supplier,Cost per pair\r\nE2E-GUIDE-C01,E2E Guide Supplier,95\r\n') });
  await expect(page.getByRole('region', { name: 'Upload preview' })).toContainText('1 pair across');
  await expect(fab).toHaveAttribute('data-help', 'upload');
  // The count was made for "All suppliers": picking one drops the file instead of filling under other filters.
  await page.getByLabel('Supplier').selectOption('E2E Guide Supplier');
  await expect(page.getByRole('region', { name: 'Upload preview' })).toHaveCount(0);
  await expect(page.locator('.cost-card')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // Save one card: it stays on screen, but it is no longer a row of the "no cost" file.
  const card = page.locator('.cost-card', { hasText: 'E2E-GUIDE-C01' });
  await card.locator('.cost-size input').fill('95');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('cost-notice')).toContainText('Saved 1 size');
  await expect(card).toContainText('All sizes have a cost');
  await expect(page.getByRole('button', { name: /Export CSV \(1 row\)/ })).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'ready');
});

test('Cost lookup: a list that fails does not say "No purchases on file yet", and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let fail = true;
  await page.route('**/api/items/cost-lookup*', (route) => (fail ? route.fulfill(json({ ok: false, error: 'Could not look up costs.' }, 500))
    : route.fulfill(json({ ok: true, truncated: false, rows: [{ source: 'po', ref: 'PO-E2E-1', party: 'E2E Guide Supplier', bought_on: '2026-12-20', sku: 'E2E-GUIDE-C01',
      name: 'E2E Guide Runner', size: '9', gender: null, qty: 2, paid: 80, cost: 91.5, status: 'Shipped', note: '$80.00 shelf through the “E2E” preset' }] }))));
  await page.goto('/ph/costs?tab=lookup');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('cl-load-failed')).toBeVisible();
  await expect(page.getByTestId('cl-empty')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.cl-sheet tbody tr')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.getByRole('tab', { name: /^Online orders/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'none_source');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These tabs pick where the shoe was bought.');
});

test('From emails: a first read that fails can be tried again, and the "?" follows the run', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let fail = true;
  let run = null;
  let rowsFail = true;
  await page.route('**/api/items/cost-emails*', (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get('scope') === '1') return route.fulfill(json({ ok: true, scope: { pairs: 5, parcels: 2, noTracking: 0, suppliers: [] } }));
    if (fail) return route.fulfill(json({ ok: false, error: 'Could not work with the email run.' }, 500));
    if (q.get('rows') === '1') return rowsFail ? route.fulfill(json({ ok: false, error: 'Could not work with the email run.' }, 500))
      : route.fulfill(json({ ok: true, configured: true, run: { ...run, rows: [{ id: 1, vin: 'SBM-261228-990001', sku: 'E2E-GUIDE-C01', size: '9', name: 'E2E Guide Runner', batch: 'B-E2EGUIDE-1', each: 95, full: 110, how: 'order', store: 'E2E Store', order: 'E2E12345' }] } }));
    return route.fulfill(json({ ok: true, configured: true, run }));
  });
  await page.goto('/costs?tab=emails');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('cfe-load-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  fail = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByRole('button', { name: 'Read the emails' })).toBeEnabled();
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // A finished run whose pairs fail to load says so (it used to say "Loading the pairs…" for ever).
  run = { id: 990001, status: 'done', stalled: false, stale: false, supplier: 'E2E Guide Supplier', created_at: '2026-12-28T15:00:00Z', created_by: 'E2E',
    summary: { priced: 1, pairs: 1, parcels: 1, stores: { 'E2E Store': { pairs: 1, priced: 1 } }, reasons: {} } };
  await page.reload();
  await expect(page.getByTestId('cfe-rows-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'rows_failed');
  rowsFail = false;
  await page.getByTestId('cfe-rows-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.cfe-scroll tbody tr')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'done');
  await page.getByRole('button', { name: /^Apply/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'confirming');
});
