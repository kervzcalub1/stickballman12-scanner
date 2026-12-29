// The "?" guide on the Restock page (docs/context/page-guide.md): the Restock list and Fast
// sellers tabs, the admin's Settings & Telegram tab, and the Gallery tab (the supplier's Low
// Stock page draws the same body) — and the fixes the scenario QA asked for. Pure rules first,
// then a browser pass on each screen. The browser tests answer the page's calls themselves, so
// they do not depend on the local data.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import {
  RESTOCK_HELP, restockHelpKey, restockTour, RESTOCK_SETTINGS_HELP, restockSettingsHelpKey, restockSettingsTour,
  RESTOCK_GALLERY_HELP, RESTOCK_GALLERY_SUPPLIER_HELP, restockGalleryHelpKey, restockGalleryTour, restockGallerySupplierTour,
} from '../src/lib/help/restock.js';
import { STATE_LABEL } from '../src/lib/restock.js';
import { GALLERY_LABEL } from '../src/lib/restockGallery.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(steps.every(Boolean), k).toBeTruthy();
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('restock guide: the key follows the screen, in priority order', () => {
  const list = { loaded: true, rows: 3, worked: true };
  expect(restockHelpKey({})).toBe('loading');
  expect(restockHelpKey({ error: true })).toBe('load_error');
  // The answer to what the person just did wins over what the list says.
  expect(restockHelpKey({ ...list, note: 'lookup_error', error: true, open: true })).toBe('scan_lookup_error');
  expect(restockHelpKey({ ...list, note: 'not_found', running: true })).toBe('scan_not_found');
  expect(restockHelpKey({ ...list, note: 'guide', open: true })).toBe('scan_not_taken');
  // "Looking that up…" is a flash, and a found barcode is an ordinary state: neither has a key.
  expect(restockHelpKey({ ...list, note: 'looking' })).toBe('ready');
  expect(restockHelpKey({ ...list, note: 'found', open: true, openList: true })).toBe('shoe_open');
  expect(restockHelpKey({ ...list, error: true, running: true, runError: true })).toBe('error');
  expect(restockHelpKey({ ...list, running: true, runError: true, open: true })).toBe('running');
  expect(restockHelpKey({ ...list, runError: true, open: true })).toBe('run_error');
  expect(restockHelpKey({ loaded: true, rows: 0, runError: true })).toBe('run_error');
  // Why nothing is listed: the screen's own order.
  expect(restockHelpKey({ loaded: true, rows: 0, q: true, fast: true })).toBe('not_worked');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true, q: true, fast: true })).toBe('fast_search_none');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true, q: true, state: 'low' })).toBe('search_none');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true, fast: true })).toBe('fast_none');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true, state: 'low', coveredCount: 4 })).toBe('group_none');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true, coveredCount: 4 })).toBe('all_covered');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true, covered: true, coveredCount: 4 })).toBe('nothing');
  expect(restockHelpKey({ loaded: true, rows: 0, worked: true })).toBe('nothing');
  expect(restockHelpKey({ ...list, open: true, q: true })).toBe('shoe_open_no_list');
  expect(restockHelpKey({ ...list, q: true, fast: true })).toBe('fast_search');
  expect(restockHelpKey({ ...list, q: true, covered: true })).toBe('search');
  expect(restockHelpKey({ ...list, fast: true, covered: true, state: 'low' })).toBe('fast');
  expect(restockHelpKey({ ...list, covered: true, coveredShown: true, state: 'low' })).toBe('with_covered');
  // The box is ticked but no covered shoe is among the rows: the text about covered shoes would be false.
  expect(restockHelpKey({ ...list, covered: true, state: 'low' })).toBe('group');
  expect(restockHelpKey({ ...list, covered: true })).toBe('ready');
  expect(restockHelpKey({ ...list, state: 'low' })).toBe('group');
  expect(restockHelpKey(list)).toBe('ready');

  expect(restockSettingsHelpKey({})).toBe('loading');
  expect(restockSettingsHelpKey({ error: true })).toBe('load_error');
  expect(restockSettingsHelpKey({ loaded: true, error: true, unsaved: true, noChat: true })).toBe('error');
  expect(restockSettingsHelpKey({ loaded: true, unsaved: true, noChat: true })).toBe('unsaved');
  expect(restockSettingsHelpKey({ loaded: true, noChat: true })).toBe('no_chat');
  expect(restockSettingsHelpKey({ loaded: true })).toBe('ready');

  const g = { loaded: true, worked: true, shown: 5 };
  expect(restockGalleryHelpKey({})).toBe('loading');
  expect(restockGalleryHelpKey({ error: true })).toBe('load_error');
  expect(restockGalleryHelpKey({ ...g, error: true, staff: true, reading: true })).toBe('error');
  expect(restockGalleryHelpKey({ ...g, staff: true, reading: true, readNote: true, fallback: true })).toBe('reading');
  expect(restockGalleryHelpKey({ ...g, staff: true, readNote: true, fallback: true })).toBe('read_unsure');
  expect(restockGalleryHelpKey({ ...g, shown: 0, q: true, state: true })).toBe('search_none');
  expect(restockGalleryHelpKey({ ...g, shown: 0, state: true })).toBe('group_none');
  expect(restockGalleryHelpKey({ loaded: true, shown: 0, staff: true })).toBe('not_worked');
  expect(restockGalleryHelpKey({ ...g, shown: 0 })).toBe('nothing');
  expect(restockGalleryHelpKey({ ...g, fallback: true, staff: true })).toBe('fallback');
  expect(restockGalleryHelpKey({ ...g, staff: true })).toBe('ready_staff');
  // A supplier never gets a text about the button only staff have.
  expect(restockGalleryHelpKey({ ...g, reading: true, readNote: true })).toBe('ready');
  expect(restockGalleryTour('ready').map((x) => x.sel)).not.toContain('[data-testid="lsg-refresh"]');
});

test('the supplier’s guide holds nothing staff-only: not in a text, a tour step, or "Every situation"', () => {
  checkTexts(RESTOCK_GALLERY_SUPPLIER_HELP, restockGallerySupplierTour);
  // Every key the key function can give a supplier (staff: false) has a supplier text.
  const g = { loaded: true, worked: true, shown: 5 };
  for (const st of [{}, { error: true }, { ...g, error: true }, { ...g, reading: true, readNote: true }, { ...g, shown: 0, q: true }, { ...g, shown: 0, state: true }, { loaded: true, shown: 0 }, { ...g, shown: 0 }, { ...g, fallback: true }, g])
    expect(RESTOCK_GALLERY_SUPPLIER_HELP[restockGalleryHelpKey(st)], JSON.stringify(st)).toBeTruthy();
  const all = JSON.stringify(RESTOCK_GALLERY_SUPPLIER_HELP) + JSON.stringify(Object.keys(RESTOCK_GALLERY_HELP).map((k) => restockGallerySupplierTour(k)));
  for (const word of ['Read the sales again', 'Refresh', 'Restock list', 'Settings', 'Telegram', 'cost', 'Cost', 'staff', 'Suppliers', 'supplier', 'lsg-refresh', 'lsg-read-note', 'a lead', 'covered'])
    expect(all, word).not.toContain(word);
});

test('restock guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(RESTOCK_HELP, restockTour);
  checkTexts(RESTOCK_SETTINGS_HELP, restockSettingsTour);
  checkTexts(RESTOCK_GALLERY_HELP, restockGalleryTour);
  // The guides quote the page's own labels: a renamed label fails here.
  const list = JSON.stringify(RESTOCK_HELP) + JSON.stringify(restockTour('ready'));
  for (const label of Object.values(STATE_LABEL)) expect(list, label).toContain(`“${label}”`);
  for (const label of ['Refresh', 'Search', 'Clear', 'All', 'Download Excel', 'Show 200 more', 'Covered', 'Open Buying Requests', 'Copy the list', '↻ Try again']) expect(list, label).toContain(`“${label}`);
  const gallery = JSON.stringify(RESTOCK_GALLERY_HELP) + JSON.stringify(restockGalleryTour('ready_staff'));
  for (const label of Object.values(GALLERY_LABEL)) expect(gallery, label).toContain(`“${label}”`);
  const settings = JSON.stringify(RESTOCK_SETTINGS_HELP) + JSON.stringify(restockSettingsTour('ready'));
  for (const label of ['Save', 'Send a test', 'Send the list now', 'Send the Excel report now', 'Send and pin the intro again']) expect(settings, label).toContain(`“${label}”`);
});

const SNAP = { minSold: 10, windowDays: 30, lowDays: 7, at: '2026-12-28T15:00:00Z' };
const size = (s, stock, sold, extra = {}) => ({ size: s, stock, sold, days_left: null, not_listed: 0, presell: 0, incoming: 0, approved: 0, cover: 0, unknown: false, out: sold > 0 && stock <= 0, suggest: Math.max(0, sold - stock), ...extra });
const SHOE = { style: 'E2EG-001', codes: ['E2EG001'], name: 'E2E Guide Runner', image: null, on_shopify: true, last_sold: '2026-12-27', sold: 14, stock: 2, days_left: 4.3, state: 'low', good: true,
  covered: false, not_listed: 0, presell: 0, incoming: 0, approved: 0, suggest: 12, sizes_out: ['9'], sizes: [size('9', 0, 8), size('10', 2, 6)] };
const COVERED = { ...SHOE, style: 'E2EG-002', codes: ['E2EG002'], name: 'E2E Guide Covered', state: 'sold_out', stock: 0, covered: true, incoming: 20, suggest: 0, sizes_out: [], sizes: [size('9', 0, 14, { incoming: 20, cover: 20, suggest: 0 })] };
const answer = (rows, extra = {}) => ({ ok: true, rows, more: false, counts: { sold_out: 0, low: rows.filter((r) => !r.covered).length, sizes_out: 0, covered: 1, fast: 1, shoes: 2, at: SNAP.at }, snapshot: SNAP, settings: SNAP, run: { state: 'done' }, canEdit: false, ...extra });
const LIST = /\/api\/restock\?/;

test('Restock list: a failed load can be read again, an empty group says the true reason, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let down = true;
  await page.route(LIST, (route) => {
    if (down) return route.fulfill(json({ ok: false, error: 'Could not load the restock list.' }, 500));
    const u = new URL(route.request().url());
    if (u.searchParams.get('q')) return route.fulfill(json(answer([])));
    if (u.searchParams.get('covered') === '1') return route.fulfill(json(answer(u.searchParams.get('state') ? [] : [COVERED])));
    return route.fulfill(json(answer([])));           // every job is covered, and the box is not ticked
  });
  await page.goto('/restock');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('rs-load-failed')).toBeVisible();
  await expect(page.getByTestId('rs-loading')).toHaveCount(0);
  await expect(page.locator('.rs-rule')).not.toContainText('Loading');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  down = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  // Covered jobs exist: "no good seller is low or sold out" would be false.
  await expect(page.getByTestId('rs-empty')).toContainText('already covered by pairs here, on pre-sell or on the way. Tick the box above');
  await expect(page.getByTestId('rs-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'all_covered');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Why nothing is shown');
  await page.getByTestId('page-guide-close').click();
  await page.getByRole('button', { name: /^Sold out/ }).click();
  await expect(page.getByTestId('rs-empty')).toContainText('No shoe is in the “Sold out” group right now.');
  // The covered count is of the whole list, not of this group: it is not quoted under a group.
  await expect(page.getByTestId('rs-empty')).not.toContainText('already covered');
  await expect(fab).toHaveAttribute('data-help', 'group_none');
  await page.getByRole('button', { name: /^All/ }).click();
  await page.getByRole('checkbox').check();
  await expect(page.getByTestId('rs-shoe-E2EG-002')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'with_covered');
});

test('Low Stock (supplier): "Every situation" lists only the supplier’s texts', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  const u = { uid: 990777, username: 'e2e_guide_sup', name: 'E2E Guide Supplier', role: 'supplier', privileges: ['see_restock'] };
  await page.addInitScript(([t, j]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', j); },
    [signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role }), JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: u.privileges })]);
  await page.route('**/api/restock/gallery*', (route) => route.fulfill(json({ ok: true, cards: [{ style: 'E2EG-001', name: 'E2E Guide Runner', image: '/logo.png', state: 'low', label: 'Low stock', sizes: ['9'], rank: 1, sells: true }],
    days: 30, asked: 30, windows: [30], counts: { all: 1, sold_out: 0, low: 1, sizes_out: 0 }, at: '2026-12-28T15:00:00Z', salesAt: '2026-12-28T15:00:00Z', salesSaved: false, canRefresh: false })));
  await page.goto('/low-stock');
  await expect(page.getByTestId('lsg-card')).toHaveCount(1);
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet.locator('.rcn-help-row')).toHaveCount(Object.keys(RESTOCK_GALLERY_SUPPLIER_HELP).length);
  for (const row of await sheet.locator('.rcn-help-row').all()) await row.click();   // open each in turn; the last stays open
  const titles = await sheet.locator('.rcn-help-row').allInnerTexts();
  for (const w of ['Read the sales again', 'Refresh', 'Restock list', 'Telegram']) expect(titles.join(' '), w).not.toContain(w);
  await expect(sheet).not.toContainText('Read the sales again');
});

test('Restock list: an open shoe, a barcode that is not found, a lookup that did not run, and a scan while the guide is open', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route(LIST, (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') || '';
    return route.fulfill(json(answer(/^\d+$/.test(q) ? [] : [SHOE])));
  });
  let upc = json({ ok: false, error: 'Rate limit exceeded. Slow down a moment.' }, 429);
  await page.route('**/api/upc-search', (route) => route.fulfill(upc));
  const failures = [];
  await page.route('**/api/items/scan-failure', (route) => { failures.push(route.request().postDataJSON()); return route.fulfill(json({ ok: true })); });
  await page.goto('/restock');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.getByTestId('rs-shoe-E2EG-001').locator('.rs-shoe-head').click();
  await expect(fab).toHaveAttribute('data-help', 'shoe_open');
  await fab.click();
  await expect(page.getByTestId('page-guide-hl')).toContainText('The sizes of the open shoe');
  await page.getByTestId('page-guide-close').click();

  // The lookup did not run: that is not "a barcode we could not identify", and no failed scan is recorded.
  const box = page.getByLabel('Search a shoe');
  await box.fill('195866000001'); await box.press('Enter');
  await expect(page.getByTestId('rs-note')).toContainText('195866000001 could not be looked up: Rate limit exceeded. Slow down a moment. Scan it again');
  await expect(fab).toHaveAttribute('data-help', 'scan_lookup_error');
  await expect(page.locator('.rs-shoe.open')).toHaveCount(0);
  expect(failures.length).toBe(0);

  // No shoe for the barcode: the page says what to do, and leaves a row.
  upc = json({ ok: false, error: 'No product found for that UPC.' }, 404);
  await box.fill('195866000002'); await box.press('Enter');
  await expect(page.getByTestId('rs-note')).toContainText('not a barcode we could identify');
  await expect(fab).toHaveAttribute('data-help', 'scan_not_found');
  await expect.poll(() => failures.length).toBe(1);
  expect(failures[0]).toMatchObject({ code: '195866000002', reason: 'not_found', screen: 'restock' });

  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('195866000003');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('rs-note')).toContainText('The guide was open, so that search or scan was not taken.');
  await expect(fab).toHaveAttribute('data-help', 'scan_not_taken');
  await expect(box).toHaveValue('195866000002');
});

test('Restock settings: a failed read can be tried again, and the "?" follows the unsaved numbers', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  await page.route(LIST, (route) => route.fulfill(json(answer([SHOE], { canEdit: true }))));
  let down = true;
  await page.route('**/api/restock/settings', (route) => route.fulfill(down ? json({ ok: false, error: 'Could not read the restock settings.' }, 500) : json({ ok: true, settings: SNAP, canEdit: true, chatId: null })));
  await page.goto('/restock?tab=settings');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('rs-set-wait')).toContainText('The settings were not loaded.');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  down = false;
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('rs-no-chat')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'no_chat');
  await page.getByLabel('Days of stock that count as running low').fill('9');
  await expect(fab).toHaveAttribute('data-help', 'unsaved');
  await fab.click();
  await expect(page.getByTestId('page-guide-hl')).toContainText('The three numbers');
});

const CARD = { style: 'E2EG-001', name: 'E2E Guide Runner', image: '/logo.png', state: 'low', label: 'Low stock', sizes: ['9', '10'], rank: 1, sells: true };
const gallery = (extra = {}) => ({ ok: true, cards: [CARD], days: 30, asked: 30, windows: [30], counts: { all: 1, sold_out: 0, low: 1, sizes_out: 0 }, at: SNAP.at, salesAt: SNAP.at, salesSaved: false, canRefresh: true, ...extra });

test('Gallery: a failed load can be read again, a read of the sales that never lands gives the button back, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await page.addInitScript(() => { window.__LSG_READ_WAIT_MS = 1500; });
  await loginAs(page, 'warehouse');
  await page.route(LIST, (route) => route.fulfill(json(answer([SHOE]))));
  let body = null;
  await page.route('**/api/restock/gallery*', (route) => {
    if (route.request().method() === 'POST') return route.fulfill(json({ ok: true, started: true }));
    return route.fulfill(body ? json(body) : json({ ok: false, error: 'Could not load the low stock list.' }, 500));
  });
  await page.goto('/restock?tab=gallery');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveCount(1);                              // the list's own "?" is not also there
  await expect(page.getByTestId('lsg-load-failed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  body = gallery();
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('lsg-card')).toHaveCount(1);
  await expect(page.getByTestId('lsg-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready_staff');

  // The large photo is a dialog: it closes an open guide.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.getByTestId('page-guide-close').click();

  // The server's read fails without a word: the button does not say "Reading…" for ever.
  await page.getByTestId('lsg-refresh').click();
  await expect(page.getByTestId('lsg-refresh')).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'reading');
  await expect(page.getByTestId('lsg-read-note')).toContainText('No newer sales were saved in the last five minutes');
  await expect(page.getByTestId('lsg-refresh')).toBeEnabled();
  await expect(page.getByTestId('lsg-refresh')).toHaveText('Read the sales again');
  await expect(fab).toHaveAttribute('data-help', 'read_unsure');

  // What a supplier gets (no button to read the sales): the text never names it.
  body = gallery({ canRefresh: false });
  await page.reload();
  await expect(page.getByTestId('lsg-card')).toHaveCount(1);
  await expect(page.getByTestId('lsg-refresh')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.getByLabel('Search by the shoe’s name or style code').fill('zzzz');
  await expect(fab).toHaveAttribute('data-help', 'search_none');
});
