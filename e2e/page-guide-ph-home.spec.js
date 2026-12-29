// The "?" guide on the PH grid's other pages (Rescale Stock, Listings & Sync), the two home
// pages and SOP & Help (docs/context/page-guide.md), and the fixes the scenario QA asked for.
// Pure rules first, then a browser pass on each page. The browser tests answer the list and
// the counts themselves, so they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loadEnv, loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import pg from 'pg';
import { PH_RESCALE_HELP, phRescaleHelpKey, phRescaleTour } from '../src/lib/help/phRescale.js';
import { LISTINGS_SYNC_HELP, LISTINGS_SYNC_EDIT_HELP, listingsSyncHelpFor, listingsSyncHelpKey, listingsSyncTour } from '../src/lib/help/listingsSync.js';
import { HOME_HELP, homeHelpKey, homeTour } from '../src/lib/help/home.js';
import { PH_HOME_HELP, phHomeHelpKey, phHomeTour } from '../src/lib/help/phHome.js';
import { SOP_HELP, SOP_ADMIN_HELP, sopHelpFor, sopHelpKey, sopTour } from '../src/lib/help/sop.js';
import { HOME_QUICK } from '../src/lib/constants.js';
import { SOP_ARTICLES, SOP_LOCKED_ROLES, visibleTo } from '../src/lib/sop/index.js';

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
const allText = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('rescale stock guide: the key follows the screen, in priority order', () => {
  const list = { total: 4, shown: 4 };
  expect(phRescaleHelpKey({ loading: true })).toBe('loading');
  expect(phRescaleHelpKey({ loading: true, loadFailed: true, error: true })).toBe('load_error');
  // What the person is doing wins over everything the list says.
  expect(phRescaleHelpKey({ ...list, editing: true, error: true, fixed: 2, cut: true })).toBe('editing');
  expect(phRescaleHelpKey({ ...list, error: true, fixed: 2 })).toBe('error');
  expect(phRescaleHelpKey({ total: 0, shown: 0 })).toBe('empty');
  expect(phRescaleHelpKey({ total: 0, shown: 0, q: 'kobe' })).toBe('empty');           // no line at all: the dates, not the words
  expect(phRescaleHelpKey({ total: 4, shown: 0, q: 'kobe', fixed: 1 })).toBe('empty_search');
  expect(phRescaleHelpKey({ ...list, fixed: 1, cut: true })).toBe('fixed');
  expect(phRescaleHelpKey({ ...list, cut: true })).toBe('cut');
  // A sold / shipped line on the list: never the text that says to press Edit on every line.
  expect(phRescaleHelpKey({ ...list, closed: true })).toBe('closed');
  expect(phRescaleHelpKey({ ...list, closed: true, cut: true })).toBe('cut');
  expect(phRescaleHelpKey(list)).toBe('ready');
  expect(phRescaleTour('closed')[0].sel).toBe('[data-guide="line-closed"]');
});

test('listings & sync guide: the key follows the screen, and a reader never gets the editing key', () => {
  const list = { total: 4, shown: 4 };
  expect(listingsSyncHelpKey({ loading: true })).toBe('loading');
  expect(listingsSyncHelpKey({ loading: true, loadFailed: true, error: true })).toBe('load_error');
  expect(listingsSyncHelpKey({ ...list, canEdit: true, editing: true, error: true })).toBe('editing');
  expect(listingsSyncHelpKey({ ...list, editing: true, error: true })).toBe('error');   // not an editor
  expect(listingsSyncHelpKey({ total: 0, shown: 0, q: 'kobe' })).toBe('empty');
  expect(listingsSyncHelpKey({ total: 4, shown: 0, q: 'kobe' })).toBe('empty_search');
  expect(listingsSyncHelpKey({ ...list, cut: true })).toBe('cut');
  expect(listingsSyncHelpKey(list)).toBe('ready');
  // Every key the rule can return has a text in the object of that reader.
  for (const k of ['load_error', 'error', 'loading', 'empty', 'empty_search', 'cut', 'ready']) { expect(LISTINGS_SYNC_HELP[k], k).toBeTruthy(); expect(LISTINGS_SYNC_EDIT_HELP[k], k).toBeTruthy(); }
  expect(LISTINGS_SYNC_HELP.editing).toBeUndefined();
  expect(LISTINGS_SYNC_EDIT_HELP.editing).toBeTruthy();
  expect(listingsSyncHelpFor(false)).toBe(LISTINGS_SYNC_HELP);
  expect(listingsSyncHelpFor(true)).toBe(LISTINGS_SYNC_EDIT_HELP);
  expect(listingsSyncTour('editing', false)).toEqual(listingsSyncTour('ready', false));   // an unknown key for a reader
});

test('home, PH home and SOP guides: the key follows the screen', () => {
  for (const key of [homeHelpKey, phHomeHelpKey]) {
    expect(key({})).toBe('loading');
    expect(key({ loaded: true, now: 2, backlog: 1 })).toBe('attention');
    expect(key({ loaded: true, now: 0, backlog: 1 })).toBe('backlog');
    expect(key({ loaded: true, now: 0, backlog: 0 })).toBe('clear');
  }
  expect(sopHelpKey({})).toBe('index');
  expect(sopHelpKey({ article: true })).toBe('article');
  expect(sopHelpKey({ searching: true, results: 3, article: true })).toBe('results');   // the search wins over an open procedure
  expect(sopHelpKey({ searching: true, results: 0, article: true })).toBe('no_results');
  expect(sopHelpFor(false)).toBe(SOP_HELP);
  expect(sopHelpFor(true)).toBe(SOP_ADMIN_HELP);
});

test('all five guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(PH_RESCALE_HELP, phRescaleTour);
  checkTexts(LISTINGS_SYNC_HELP, (k) => listingsSyncTour(k, false));
  checkTexts(LISTINGS_SYNC_EDIT_HELP, (k) => listingsSyncTour(k, true));
  checkTexts(HOME_HELP, homeTour);
  checkTexts(PH_HOME_HELP, phHomeTour);
  checkTexts(SOP_HELP, (k) => sopTour(k, false));
  checkTexts(SOP_ADMIN_HELP, (k) => sopTour(k, true));
  // An open edit, a failed load and a red message keep the tour on the one thing to do.
  expect(phRescaleTour('editing').map((s) => s.hl)).toEqual(['The line you are editing', 'The sizes', 'Submit and Cancel']);
  expect(phRescaleTour('load_error')[0].sel).toBe('[data-testid="ph-load-failed"]');
  expect(phRescaleTour('fixed')[0].hl).toBe('Record fixed at rescale');
  expect(phRescaleTour('nope')).toEqual(phRescaleTour('ready'));
  // The home guide quotes the daily buttons as the page writes them: a renamed button fails here.
  const home = allText(HOME_HELP, homeTour);
  for (const q of HOME_QUICK) expect(home, q.label).toContain(`“${q.label}”`);
});

test('a reader who cannot edit can open no text about buttons they do not have', () => {
  // Listings & Sync for admin / warehouse: nothing tells them to edit a line.
  const report = allText(LISTINGS_SYNC_HELP, (k) => listingsSyncTour(k, false));
  for (const word of ['Edit', 'Submit', 'Cancel”', 'Remove', 'Restocked', 'Delisted']) expect(report, word).not.toContain(word);
  // The editor's object does say how to edit.
  expect(allText(LISTINGS_SYNC_EDIT_HELP, (k) => listingsSyncTour(k, true))).toContain('“Edit”');
  // SOP & Help for a locked account (a SUPPLIER reads this one): no role buttons, no staff words.
  const sop = allText(SOP_HELP, (k) => sopTour(k, false));
  for (const word of ['All roles', 'role button', 'Warehouse', 'warehouse', 'PH ', 'Admin', 'admin', 'Inventory', 'cost', 'privilege']) expect(sop, word).not.toContain(word);
  expect(allText(SOP_ADMIN_HELP, (k) => sopTour(k, true))).toContain('“All roles”');
  expect(sopTour('index', true).map((s) => s.hl)).toContain('The role buttons');
  expect(sopTour('index', false).map((s) => s.hl)).not.toContain('The role buttons');
  // The data the SOP fix relies on: a locked role has procedures it may not open.
  for (const role of SOP_LOCKED_ROLES) expect(SOP_ARTICLES.some((a) => !visibleTo(a, role)), role).toBeTruthy();
});

// ---- browser ------------------------------------------------------------------------------
const PAIR = { vin: 'SBM-261228-990001', created_at: '2026-12-28T15:00:00Z', created_by: 'E2E Warehouse', name: 'E2E Guide Runner', sku: 'E2E-GUIDE-010', size: '9', gender: 'men',
  status: 'in_stock', cost: 50, price: null, global_indicator: null, gi_basis: null, added_to_intel_inv: false, synced_alias: false, synced_stockx: false, synced_shopify: false,
  goat_only: false, listed_price: null, ph_note: null, first_edit_by: null, first_edit_at: null, last_edit_by: null, last_edit_at: null, pre_sell: false, from_pre_sell: false,
  supplier_name: null, original_sku: null, original_size: null, photo_count: 0, photo_url: null, rescale_fix: null };
const SOLD = { ...PAIR, vin: 'SBM-261228-990002', name: 'E2E Guide Sold Shoe', sku: 'E2E-GUIDE-011', status: 'sold' };
const FIXED = { ...PAIR, vin: 'SBM-261228-990003', name: 'E2E Guide Fixed Shoe', sku: 'E2E-GUIDE-012', size: '10',
  rescale_fix: { sku_from: 'E2E-GUIDE-OLD', sku_to: 'E2E-GUIDE-012', size_from: '9', size_to: '10', listed: true } };
const phList = (rows) => json({ ok: true, rows, truncated: false, limit: 25000 });
const quiet = async (page) => {
  await page.route('**/api/ph/locks*', (route) => (route.request().method() === 'GET' ? route.fulfill(json({ ok: true, locks: [] })) : route.fallback()));
};

test('Rescale Stock: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quiet(page);
  await page.route('**/api/ph/list*', (route) => route.fulfill(json({ ok: false, error: 'Could not load the monthly list.' }, 500)));
  await page.goto('/ph/rescale');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ph-load-failed')).toBeVisible();
  await expect(page.getByTestId('ph-loading')).toHaveCount(0);
  await expect(fab).toHaveCount(1);                                    // never two "?" at once
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Rescale Stock · 1 of 2');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.keyboard.press('Escape');

  // Try again reads the list: a sold pair, a pair fixed from its box, and an ordinary pair.
  // The stub keeps its own list, so a quiet re-read never brings a restocked pair back.
  let restocked = null;
  let onList = [PAIR, SOLD, FIXED];
  await page.unroute('**/api/ph/list*');
  await page.route('**/api/ph/list*', (route) => route.fulfill(phList(onList)));
  await page.route('**/api/items/restock-done', async (route) => {
    restocked = route.request().postDataJSON().vins;
    onList = onList.filter((r) => !restocked.includes(r.vin));
    await route.fulfill(json({ ok: true, updated: restocked.length }));
  });
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('ph-error')).toHaveCount(0);           // the red message of the failed read is gone
  await expect(page.locator('[data-rescale-fixed]')).toContainText('SBM-261228-990003');
  await expect(fab).toHaveAttribute('data-help', 'fixed');
  await fab.click();
  await expect(page.getByTestId('page-guide-hl')).toContainText('Record fixed at rescale');
  await page.getByTestId('page-guide-all').click();
  await expect(page.getByRole('dialog', { name: 'Every situation' })).toContainText(PH_RESCALE_HELP.ready.title);
  await page.keyboard.press('Escape');

  // A sold pair on the worklist had no button at all: it can be taken off now.
  const sold = page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-011' });
  await expect(sold).toContainText('Sold — nothing to list');
  await expect(sold.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await sold.getByRole('button', { name: '✓ Restocked' }).click();
  await expect(sold).toHaveCount(0);
  expect(restocked).toEqual(['SBM-261228-990002']);

  // The fixed pair is restocked: its line and the box go, and the text is the ordinary one.
  await page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-012' }).getByRole('button', { name: '✓ Restocked' }).click();
  await expect(page.locator('[data-rescale-fixed]')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // A search that matches nothing, then a day with nothing.
  await page.locator('.ph-search-input').fill('zzz-no-such-shoe-zzz');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  onList = [];
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'empty');
});

test('Rescale Stock: new dates that fail to load do not keep the old dates\' lines on screen', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quiet(page);
  await page.route('**/api/ph/list*', (route) => route.fulfill(phList([PAIR])));
  await page.goto('/ph/rescale');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-010' })).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.unroute('**/api/ph/list*');
  await page.route('**/api/ph/list*', (route) => route.fulfill(json({ ok: false, error: 'Could not load the monthly list.' }, 500)));
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.getByTestId('ph-load-failed')).toBeVisible();
  await expect(page.locator('.ph-trow, .ph-card')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
});

test('Listings & Sync: a reader gets the reader\'s texts, with no Edit anywhere', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/ph/list*', (route) => route.fulfill(phList([PAIR])));
  await page.goto('/report');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-010' })).toBeVisible();
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Listings & Sync · 1 of');
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toContainText(LISTINGS_SYNC_HELP.ready.title);
  await expect(sheet).not.toContainText('You are editing a line');
  for (const row of await sheet.locator('.rcn-help-row').all()) await row.click();   // open every text, one after the other
  await expect(sheet).not.toContainText('“Edit”');
  await page.keyboard.press('Escape');
  await page.locator('.ph-search-input').fill('zzz-no-such-shoe-zzz');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
});

test('PH app: New Inventory keeps its own "?", and /ph/access without the privilege is the home, not a grid', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quiet(page);
  await page.route('**/api/ph/list*', (route) => route.fulfill(phList([])));
  await page.route('**/api/ph/pulled*', (route) => route.fulfill(json({ ok: true, rows: [] })));
  await page.goto('/ph/new-inventory');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'empty_range');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('New Inventory · 1 of');
  await page.getByTestId('page-guide-all').click();
  // An editor's list has the editing text and not the "you cannot edit" one.
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toContainText('You are editing a line');
  await expect(sheet).not.toContainText('you cannot edit it');
  await page.keyboard.press('Escape');

  await page.route('**/api/items/pending-counts*', (route) => route.fulfill(json({ ok: true, counts: { not_alias: 0, restock_pending: 0, no_box: 3 } })));
  await page.goto('/ph/access');
  await expect(page.locator('.ph-home')).toBeVisible();
  await expect(page.locator('.ph-table, .ph-cards, .ph-search')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'backlog');
});

test('PH home: the "?" follows the counts', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let counts = { not_alias: 12, restock_pending: 2, no_box: 3 };
  await page.route('**/api/items/pending-counts*', (route) => route.fulfill(json({ ok: true, counts })));
  await page.goto('/ph');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.home-attn-grid')).toContainText('Not on Alias yet');
  await expect(fab).toHaveAttribute('data-help', 'attention');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('PH home · 1 of');
  await expect(page.getByTestId('page-guide-hl')).toContainText('Needs attention');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.keyboard.press('Escape');
  counts = {};
  await page.reload();
  await expect(page.locator('.ph-home')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'clear');
  await expect(page.locator('.home-attn-grid')).toHaveCount(0);
});

test('Home: the "?" follows the counts, and says so while they are not loaded', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/items/pending-counts*', (route) => route.fulfill(json({ ok: false, error: 'Server is down.' }, 500)));
  await page.goto('/');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.home-find')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'loading');
  await fab.click();
  await expect(page.getByTestId('page-guide-title')).toHaveText('The numbers on this page are not loaded yet.');
  await page.getByTestId('page-guide-next').click();
  await expect(page.getByTestId('page-guide-hl')).toContainText('The find box');
  await page.keyboard.press('Escape');

  await page.unroute('**/api/items/pending-counts*');
  await page.route('**/api/items/pending-counts*', (route) => route.fulfill(json({ ok: true, counts: { rescale_requests: 4, no_box: 2 } })));
  await page.reload();
  await expect(page.locator('.home-attn-grid')).toContainText('Rescale requests');
  await expect(fab).toHaveAttribute('data-help', 'attention');
  await page.unroute('**/api/items/pending-counts*');
  await page.route('**/api/items/pending-counts*', (route) => route.fulfill(json({ ok: true, counts: { no_box: 2 } })));
  await page.reload();
  await expect(page.locator('.home-backlog')).toContainText('No box');
  await expect(fab).toHaveAttribute('data-help', 'backlog');
});

test('SOP & Help: the "?" follows search and article, and a locked account cannot open another desk\'s procedure by a link', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/sop');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.sop-area').first()).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'index');
  await expect(page.locator('.sop-roles')).toHaveCount(0);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('SOP & Help · 1 of 4');
  await page.keyboard.press('Escape');

  // Nothing found: a locked account is not told to use a role filter it does not have.
  await page.locator('.sop-search').fill('zzzqqq-no-such-thing');
  await expect(page.getByTestId('sop-empty')).toContainText('in the procedures for your role');
  await expect(page.getByTestId('sop-empty')).not.toContainText('All roles');
  await expect(fab).toHaveAttribute('data-help', 'no_results');
  await page.locator('.sop-search').fill('');

  // One of its own procedures opens; one that is not for the warehouse falls back to the list.
  const own = SOP_ARTICLES.find((a) => visibleTo(a, 'warehouse'));
  const other = SOP_ARTICLES.find((a) => !visibleTo(a, 'warehouse'));
  await page.goto(`/sop?a=${own.id}`);
  await expect(page.locator('.sop-title')).toHaveText(own.title);
  await expect(fab).toHaveAttribute('data-help', 'article');
  await page.goto(`/sop?a=${other.id}`);
  await expect(page.locator('.sop-area').first()).toBeVisible();
  await expect(page.locator('.sop-article')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'index');

  // An admin has the role buttons, and the tour has a step for them.
  await loginAs(page, 'admin');
  await page.goto(`/sop?a=${other.id}`);
  await expect(page.locator('.sop-title')).toHaveText(other.title);
  await page.getByRole('button', { name: '← All procedures' }).click();
  await expect(page.locator('.sop-roles')).toBeVisible();
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('SOP & Help · 1 of 5');
});

test('Rescale Stock: changing the dates with a line open asks first', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.route('**/api/ph/locks*', (route) => {
    if (route.request().method() === 'GET') return route.fulfill(json({ ok: true, locks: [] }));
    return route.fulfill(json({ ok: true, held: route.request().postDataJSON().vins, locks: [] }));
  });
  // Reads of a range longer than one day: only the Month button causes one here.
  let reads = 0;
  await page.route('**/api/ph/list*', (route) => {
    const u = new URL(route.request().url()).searchParams;
    if (u.get('from') !== u.get('to')) reads += 1;
    return route.fulfill(phList([PAIR, SOLD]));
  });
  await page.goto('/ph/rescale');
  const fab = page.getByTestId('page-guide');
  const line = page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-010' });
  // A sold line is on the list: the text is about that line, not "press Edit on every line".
  await expect(fab).toHaveAttribute('data-help', 'closed');
  await line.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'editing');
  await page.locator('.ph-note').first().fill('typed and not submitted');

  // "No" keeps the dates and the edit, and reads nothing.
  const asked = [];
  let answer = false;
  page.on('dialog', (d) => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  expect(asked[0]).toContain('A line is being edited and is not submitted.');
  await expect(page.locator('.ph-note').first()).toHaveValue('typed and not submitted');
  await expect(page.locator('.cal-modes .seg-btn.on')).toHaveText('Day');
  expect(reads).toBe(0);

  // "Yes" closes the edit (as Cancel does), then the dates change and the list is read.
  answer = true;
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.locator('.ph-note')).toHaveCount(0);
  await expect(page.locator('.cal-modes .seg-btn.on')).toHaveText('Month');
  await expect(line.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
  expect(reads).toBeGreaterThan(0);
});

test('Rescale Stock: an older read that answers late never replaces the newer one', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await quiet(page);
  let n = 0; let letOlderGo = () => {};
  const held = new Promise((resolve) => { letOlderGo = resolve; });
  // The stub answers by the dates asked for (the page can read its first day twice).
  await page.route('**/api/ph/list*', async (route) => {
    n += 1;
    const u = new URL(route.request().url()).searchParams;
    const days = Math.round((new Date(u.get('to')) - new Date(u.get('from'))) / 86400000);
    if (days === 0) return route.fulfill(phList([PAIR]));                 // Day: the page opens
    if (days === 6) { await held; return route.fulfill(phList([SOLD])); }  // Week: answers LAST
    return route.fulfill(phList([FIXED]));                                 // Month: the newest, answers first
  });
  await page.goto('/ph/rescale');
  await expect(page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-010' })).toBeVisible();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-012' })).toBeVisible();
  const done = page.waitForResponse((r) => r.url().includes('/api/ph/list') && r.url().includes('kind=rescale'));
  letOlderGo();
  await done;
  await page.waitForTimeout(500);
  await expect(page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-012' })).toBeVisible();
  await expect(page.locator('.ph-trow, .ph-card', { hasText: 'E2E-GUIDE-011' })).toHaveCount(0);
  expect(n).toBeGreaterThanOrEqual(3);
});

test('restock-done on a pair that was sold meanwhile takes it off the list with a note that is true', async ({ request }) => {
  loadEnv();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const q = (text, values) => pool.query(text, values).then((r) => r.rows);
  const auth = { Authorization: `Bearer ${signToken({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' })}` };
  const stamp = `${Date.now()}`.slice(-6);
  const vins = { sold: `SBM-RSD-${stamp}-1`, shipped: `SBM-RSD-${stamp}-2`, in_stock: `SBM-RSD-${stamp}-3` };
  const batch = Number((await q(`INSERT INTO batches (batch_code, status, kind) VALUES ($1,'closed','rescale') RETURNING id`, [`B-RSD-${stamp}`]))[0].id);
  try {
    for (const [status, vin] of Object.entries(vins)) await q(`INSERT INTO items (vin, batch_id, name, sku, size, status, restock_pending) VALUES ($1,$2,'E2E Restock Note',$3,'9',$4,true)`, [vin, batch, `E2E-RSD-${stamp}`, status]);
    const res = await request.post('/api/items/restock-done', { headers: auth, data: { vins: Object.values(vins) } });
    expect((await res.json()).updated).toBe(3);
    const notes = await q(`SELECT i.vin, i.status, i.restock_pending, e.details->>'text' AS text FROM items i JOIN item_events e ON e.item_id = i.id AND e.type = 'note' WHERE i.batch_id = $1`, [batch]);
    const by = Object.fromEntries(notes.map((n) => [n.vin, n]));
    expect(by[vins.sold].text).toBe('Taken off the Rescale list — the pair was already Sold');
    expect(by[vins.shipped].text).toBe('Taken off the Rescale list — the pair was already Shipped');
    expect(by[vins.in_stock].text).toBe('Restocked — moved to inventory');     // every other pair: as before
    for (const n of notes) expect(n.restock_pending).toBe(false);
    expect(by[vins.sold].status).toBe('sold');                                  // the status is not touched
  } finally {
    await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [batch]);
    await q('DELETE FROM items WHERE batch_id = $1', [batch]);
    await q('DELETE FROM batches WHERE id = $1', [batch]);
    await pool.end();
  }
});
