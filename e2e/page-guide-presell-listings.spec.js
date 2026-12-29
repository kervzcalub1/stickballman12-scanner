// The "?" guide on Pre-sell Listings (docs/context/page-guide.md), and the fixes the scenario QA
// asked for. Pure rules first, then a browser pass per tab.
//
// THIS PAGE ACTS ON THE LIVE ALIAS / STOCKX ACCOUNTS. Every browser test here answers EVERY
// /api/presell-listings/* call itself (`stubAll`): a call the test did not expect gets a 500
// and is recorded, and the test fails on it. Nothing here can reach a marketplace.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loginAs } from './helpers/auth.js';
import { PRESELL_LISTINGS_HELP as HELP, PRESELL_LISTINGS_SUPPLIER_HELP as SUP_HELP, presellListingsHelpKey as key,
  presellListingsTour as tour, presellListingsSupplierTour as supTour } from '../src/lib/help/presellListings.js';
import { COMP_MODES } from '../src/lib/presellCompete.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(H, tourOf) {
  for (const [k, h] of Object.entries(H)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tourOf(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

test('pre-sell listings guide: the key follows the tab and the screen, in priority order', () => {
  // List new: what the person is doing wins, then the red message.
  expect(key({})).toBe('new_start');
  expect(key({ tab: 'new', camera: true, paste: true, error: true })).toBe('new_camera');
  expect(key({ tab: 'new', paste: true, error: true, open: 2 })).toBe('new_paste');
  expect(key({ tab: 'new', error: true, open: 2, codeCheck: true })).toBe('new_error');
  expect(key({ tab: 'new', codeCheck: true, product: true, open: 1 })).toBe('new_code_check');
  expect(key({ tab: 'new', open: 2, problem: true, stuck: 1 })).toBe('new_cart_problem');
  expect(key({ tab: 'new', open: 2, stuck: 1 })).toBe('new_cart');
  expect(key({ tab: 'new', stuck: 1, product: true })).toBe('new_not_listed');
  expect(key({ tab: 'new', product: true })).toBe('new_product');
  // Every list tab: not loaded = loading, or the failed read.
  for (const tab of ['stock', 'listings', 'sales', 'history', 'compete', 'fulfill']) {
    expect(key({ tab })).toBe(`${tab}_loading`);
    expect(key({ tab, error: true })).toBe(`${tab}_load_error`);
  }
  const on = { loaded: true, rows: 3 };
  expect(key({ tab: 'stock', ...on, error: true, ticked: 1 })).toBe('stock_error');
  expect(key({ tab: 'stock', loaded: true, rows: 0, q: true, dates: true })).toBe('stock_empty_search');
  expect(key({ tab: 'stock', loaded: true, rows: 0, dates: true })).toBe('stock_empty_dates');
  expect(key({ tab: 'stock', loaded: true, rows: 0 })).toBe('stock_empty');
  expect(key({ tab: 'stock', ...on, ticked: 2, short: 1, noCost: 1 })).toBe('stock_ticked');
  expect(key({ tab: 'stock', ...on, capped: true, short: 1 })).toBe('stock_capped');
  expect(key({ tab: 'stock', ...on, short: 1, noCost: 1 })).toBe('stock_short');
  expect(key({ tab: 'stock', ...on, noCost: 1 })).toBe('stock_no_cost');
  expect(key({ tab: 'stock', ...on })).toBe('stock');
  expect(key({ tab: 'listings', ...on, rechecking: true, error: true })).toBe('listings_rechecking');
  expect(key({ tab: 'listings', ...on, error: true, capped: true })).toBe('listings_error');
  expect(key({ tab: 'listings', loaded: true, rows: 0, q: true })).toBe('listings_empty_search');
  expect(key({ tab: 'listings', loaded: true, rows: 0 })).toBe('listings_empty');
  expect(key({ tab: 'listings', ...on, capped: true, view: 'sold', problems: 1 })).toBe('listings_capped');
  expect(key({ tab: 'listings', ...on, view: 'deleted', problems: 1 })).toBe('listings_closed');
  expect(key({ tab: 'listings', ...on, view: 'all', problems: 1 })).toBe('listings_problem');
  expect(key({ tab: 'listings', ...on, view: 'live' })).toBe('listings');
  expect(key({ tab: 'sales', ...on, error: true, capped: true })).toBe('sales_error');
  expect(key({ tab: 'sales', loaded: true, rows: 0, filters: true })).toBe('sales_empty_filters');
  expect(key({ tab: 'sales', loaded: true, rows: 0 })).toBe('sales_empty');
  expect(key({ tab: 'sales', ...on, capped: true, noCost: 2 })).toBe('sales_capped');
  expect(key({ tab: 'sales', ...on, noCost: 2 })).toBe('sales_no_cost');
  expect(key({ tab: 'sales', ...on })).toBe('sales');
  expect(key({ tab: 'history', ...on, error: true, missing: 1 })).toBe('history_error');
  expect(key({ tab: 'history', loaded: true, rows: 0, filters: true })).toBe('history_empty_filters');
  expect(key({ tab: 'history', loaded: true, rows: 0 })).toBe('history_empty');
  expect(key({ tab: 'history', ...on, missing: 1 })).toBe('history_missing');
  expect(key({ tab: 'history', ...on })).toBe('history');
  expect(key({ tab: 'compete', ...on, error: true, master: true, here: true })).toBe('compete_error');
  expect(key({ tab: 'compete', ...on, master: true })).toBe('compete_not_here');
  expect(key({ tab: 'compete', ...on, master: true, lock: true, here: true })).toBe('compete_on');
  expect(key({ tab: 'compete', ...on, lock: true, here: true })).toBe('compete_lock');
  expect(key({ tab: 'compete', ...on, here: true })).toBe('compete_off');
  expect(key({ tab: 'compete', loaded: true, rows: 0, here: true })).toBe('compete_empty');
  expect(key({ tab: 'fulfill', ...on, error: true, late: 2, view: 'to_ship' })).toBe('fulfill_error');
  expect(key({ tab: 'fulfill', loaded: true, rows: 0, filters: true, view: 'to_ship' })).toBe('fulfill_empty_filters');
  expect(key({ tab: 'fulfill', loaded: true, rows: 0, view: 'to_ship' })).toBe('fulfill_empty');
  expect(key({ tab: 'fulfill', loaded: true, rows: 0, view: 'shipped' })).toBe('fulfill_none');
  expect(key({ tab: 'fulfill', ...on, view: 'unknown' })).toBe('fulfill_unknown');
  expect(key({ tab: 'fulfill', ...on, view: 'cancelled' })).toBe('fulfill_closed');
  expect(key({ tab: 'fulfill', ...on, view: 'to_ship', ticked: 1, late: 1 })).toBe('fulfill_ticked');
  expect(key({ tab: 'fulfill', ...on, view: 'to_ship', late: 1 })).toBe('fulfill_late');
  expect(key({ tab: 'fulfill', ...on, view: 'to_ship' })).toBe('fulfill_to_ship');
});

test('pre-sell listings guide: complete sentences, a tour for every key, and a supplier never reaches the team’s words', () => {
  checkTexts(HELP, tour);
  checkTexts(SUP_HELP, supTour);
  // Every key the rule can return has a text for the staff.
  for (const k of ['new_start', 'stock', 'listings', 'sales', 'history', 'compete_on', 'fulfill_to_ship']) expect(HELP[k], k).toBeTruthy();
  // The supplier's object: no Compete / Fulfill / ticked-sizes key, and every key it CAN get exists.
  for (const k of Object.keys(SUP_HELP)) expect(/^(compete|fulfill)_|^stock_ticked$/.test(k), k).toBeFalsy();
  const supKeys = new Set();
  for (const tab of ['new', 'stock', 'listings', 'sales', 'history', 'compete', 'fulfill']) {
    for (const f of [{}, { error: true }, { loaded: true, rows: 0 }, { loaded: true, rows: 0, q: true, filters: true }, { loaded: true, rows: 0, dates: true },
      { loaded: true, rows: 2 }, { loaded: true, rows: 2, ticked: 2 }, { loaded: true, rows: 2, short: 1 }, { loaded: true, rows: 2, noCost: 1 }, { loaded: true, rows: 2, capped: true },
      { loaded: true, rows: 2, error: true }, { loaded: true, rows: 2, missing: 1 }, { loaded: true, rows: 2, problems: 1 }, { loaded: true, rows: 2, view: 'sold' },
      { loaded: true, rows: 2, rechecking: true }, { camera: true }, { paste: true }, { codeCheck: true }, { open: 1 }, { open: 1, problem: true }, { stuck: 1 }, { product: true }]) {
      supKeys.add(key({ ...f, tab, sup: true }));
    }
  }
  for (const k of supKeys) expect(SUP_HELP[k], `supplier key ${k}`).toBeTruthy();
  // …and none of the team's words: the team's tabs and buttons, Telegram, admins, boxes, labels.
  const supText = JSON.stringify(SUP_HELP) + Object.keys(SUP_HELP).map((k) => JSON.stringify(supTour(k))).join('');
  for (const w of ['Compete', 'Fulfill', 'Telegram', 'take over', 'In boxes', 'Boxes', 'admin', 'Admin', 'PH ', 'privilege', 'labels PDF', '🏷', 'Check status', 'Mark printed', 'pre-sell group'])
    expect(supText.includes(w), `supplier text has “${w}”`).toBeFalsy();
  // The guide quotes the competition modes as the screen shows them: a renamed mode fails here.
  const comp = JSON.stringify(tour('compete_on'));
  for (const label of Object.values(COMP_MODES)) expect(comp, label).toContain(label);
  // The live-account warning is in the keys where a press lists or reprices.
  for (const k of ['new_start', 'new_cart', 'stock_short', 'listings', 'history_missing', 'compete_on', 'compete_off']) expect(HELP[k].why, k).toContain('real Alias and StockX accounts');
});

/* ------------------------------ browser passes ------------------------------ */
const STOCK = { id: 990201, sku: 'E2E-PLG-001', name: 'E2E Guide Shoe', image: null, size: '9', qty: 3, sold: 1, unit_cost: 100, shelf_price: 100,
  alias_live: 2, alias_other: 0, stockx_live: 1, stockx_other: 0, in_transit: false, po_links: [], boxes: [], tracking_numbers: [] };
const LISTING = { id: 990301, stock_id: 990201, sku: 'E2E-PLG-001', name: 'E2E Guide Shoe', image: null, size: '9', platform: 'alias', status: 'off',
  price_cents: 18000, external_id: 'e2e-alias-1', created_at: '2026-12-28T15:00:00Z', created_by: 'E2E PH' };

// Answers every call under /api/presell-listings/ (and the two lookups the page makes). `h` maps
// "<METHOD> <last path part>[?tab]" to a function → a fulfill object. Anything else: 599 + recorded.
async function stubAll(page, h = {}) {
  const stray = [];
  await page.route('**/api/payout/presets*', (route) => route.fulfill(json({ ok: true, presets: [] })));
  await page.route('**/api/presell-listings/**', (route) => {
    const req = route.request(); const u = new URL(req.url());
    const name = u.pathname.split('/').pop(); const tab = u.searchParams.get('tab');
    const f = h[`${req.method()} ${name}${tab ? `?${tab}` : ''}`] || h[`${req.method()} ${name}`];
    if (f) return route.fulfill(f(u, req));
    if (req.method() === 'GET' && name === 'list' && tab === 'pos') return route.fulfill(json({ ok: true, pos: [] }));
    if (req.method() === 'GET' && name === 'settings') return route.fulfill(json({ ok: true, groupSet: true, canEdit: false, allSalesSince: null }));
    stray.push(`${req.method()} ${u.pathname}${u.search}`);
    return route.fulfill(json({ ok: false, error: 'e2e: this call is not stubbed.' }, 500));
  });
  return stray;
}

test('Stock: a failed read says so with a way to read again, a search that finds nothing says so, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let stock = () => json({ ok: false, error: 'Could not load the pre-sell listings.' }, 500);
  const stray = await stubAll(page, { 'GET list?stock': (u) => (u.searchParams.get('q') ? json({ ok: true, rows: [] }) : stock()) });
  await page.goto('/presell-listings?tab=stock');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('pl-load-failed')).toBeVisible();
  await expect(page.getByTestId('pl-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'stock_load_error');
  stock = () => json({ ok: true, rows: [STOCK] });
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.ap-tablewrap')).toContainText('E2E-PLG-001');
  await expect(page.getByTestId('pl-error')).toHaveCount(0);
  // 3 pairs, 1 sold, StockX holds 1 listing: one pair is short there.
  await expect(fab).toHaveAttribute('data-help', 'stock_short');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This lists the pairs that have no listing on that platform.');
  await page.keyboard.press('Escape');
  // A dialog of the page closes the guide (and has no key of its own).
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('Search pre-sell stock').fill('nothing-like-this');
  await expect(page.getByTestId('pl-empty')).toHaveText('Nothing matches “nothing-like-this”.');
  await expect(fab).toHaveAttribute('data-help', 'stock_empty_search');
  expect(stray).toEqual([]);
});

test('List new: the "?" follows the list, the in-transit words are true, leaving with unsent lines asks, and a scan under the guide is not taken', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const stray = await stubAll(page, {
    'POST prices': () => json({ ok: true, prices: {} }),
    'GET list?stock': () => json({ ok: true, rows: [] }),
  });
  await page.route('**/api/sku-search', (route) => route.fulfill(json({ ok: true, product: { sku: 'E2E-PLG-001', name: 'E2E Guide Shoe', image: null, sizes: ['9', '10'] } })));
  await page.goto('/ph/presell-listings');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'new_start');
  await page.getByLabel('UPC or SKU').fill('E2E-PLG-001');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'new_product');
  await page.locator('.ap-sizes').getByRole('button', { name: '9', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'new_cart_problem');
  await page.getByLabel('Line 1 Alias price').fill('180');
  await page.getByLabel('Line 1 StockX price').fill('185');
  await expect(fab).toHaveAttribute('data-help', 'new_cart');
  // The words next to the in-transit tick say what the server really does at receiving.
  await expect(page.locator('[data-guide="pl-in-transit"]')).toContainText('No listing is deleted at receiving');
  await expect(page.locator('[data-guide="pl-in-transit"]')).not.toContainText('is deleted and');
  // The guide names the live accounts on this state.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.getByTestId('page-guide-all').click();
  await expect(page.locator('.rcn-help-sheet')).toContainText('The list is ready to be listed on the live accounts.');
  await page.keyboard.press('Escape');
  // Leaving the tab with a line that was not listed asks first. "No" keeps the list.
  const asked = [];
  page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  expect(asked[0]).toContain('not listed yet');
  await expect(page.getByLabel('Line 1 Alias price')).toHaveValue('180');
  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('195866000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('pl-error')).toContainText('that scan was not taken');
  await expect(fab).toHaveAttribute('data-help', 'new_error');
  // "Yes" leaves.
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'stock_empty');
  expect(stray).toEqual([]);
});

test('Listings: the "?" follows the tab, and a step the marketplace did not answer turns it red', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const acted = [];
  const stray = await stubAll(page, {
    'GET list?listings': (u) => json({ ok: true, rows: u.searchParams.get('view') === 'sold' ? [{ ...LISTING, status: 'sold' }] : [LISTING], counts: { all: 1, live: 0, off: 1, pending: 0, sold: 1, deleted: 0 } }),
    'POST action': (u, req) => { acted.push(req.postDataJSON()); return json({ ok: false, error: 'The marketplace didn’t answer in time — it may still have gone through. Press ↻ on the listing to see where it stands.' }, 504); },
  });
  await page.goto('/ph/presell-listings?tab=listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.ap-group')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'listings');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These pick which listings are shown.');
  await page.keyboard.press('Escape');
  await page.locator('.ap-group-head').click();
  await page.getByRole('button', { name: /Alias \(OFF\)/ }).click();
  await page.getByRole('menuitem', { name: 'Go live' }).click();
  await expect(page.getByTestId('pl-error')).toContainText('E2E-PLG-001 9 (Alias)');
  await expect(fab).toHaveAttribute('data-help', 'listings_error');
  expect(acted).toEqual([{ listingId: 990301, action: 'activate' }]);
  await page.getByRole('button', { name: /^Sold/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'listings_closed');
  expect(stray).toEqual([]);
});

test('Compete, Fulfill, Sales and History: a failed first read has “Try again”, and each tab has its own text', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  let ok = false;
  const fail = () => json({ ok: false, error: 'Server is down.' }, 500);
  const comp = { ok: true, master: true, lock: false, all: { on: false, mode: 'undercut' }, running: false, here: true, alertGroup: true, everyMin: 15, lastRun: null, shoes: [], log: [] };
  const stray = await stubAll(page, {
    'GET compete': () => (ok ? json(comp) : fail()),
    'GET fulfill': () => (ok ? json({ ok: true, rows: [], counts: {}, lastPass: null, watching: false }) : fail()),
    'GET list?sales': () => (ok ? json({ ok: true, rows: [] }) : fail()),
    'GET list?history': () => (ok ? json({ ok: true, rows: [] }) : fail()),
  });
  await page.goto('/presell-listings?tab=compete');
  const fab = page.getByTestId('page-guide');
  for (const [name, tab, after] of [[/Compete/, 'compete', 'compete_on'], [/Fulfill/, 'fulfill', 'fulfill_empty'], ['Sales', 'sales', 'sales_empty'], [/History/, 'history', 'history_empty']]) {
    ok = false;
    await page.locator('[data-guide="pl-tabs"]').getByRole('button', { name, exact: typeof name === 'string' }).click();
    await expect(page.getByTestId('pl-load-failed')).toBeVisible();
    await expect(page.getByTestId('pl-loading')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', `${tab}_load_error`);
    ok = true;
    await page.getByRole('button', { name: /Try again/ }).click();
    await expect(page.getByTestId('pl-load-failed')).toHaveCount(0);
    await expect(page.getByTestId('pl-error')).toHaveCount(0);
    await expect(fab).toHaveAttribute('data-help', after);
  }
  // Fulfill says what a StockX labels file does on StockX (it is not "our own note" only).
  await page.locator('[data-guide="pl-tabs"]').getByRole('button', { name: /Fulfill/ }).click();
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  await page.getByRole('button', { name: 'These are the pre-sell orders still to ship.' }).click();
  await expect(page.locator('[data-help="fulfill_to_ship"]')).toContainText('StockX then shows that order as Packed');
  expect(stray).toEqual([]);
});

test('The supplier’s page: its own texts, with no word about the team’s tabs', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  const u = { uid: 990401, username: 'e2e_plg_sup', name: 'E2E Guide Supplier', role: 'supplier', privileges: ['presell_listings'] };
  await page.addInitScript(([t, j]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', j); },
    [signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role }), JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: u.privileges })]);
  const stray = await stubAll(page, { 'GET list?stock': () => json({ ok: true, rows: [{ ...STOCK, stockx_live: 2 }] }) });
  await page.goto('/presell-listings?tab=stock');
  await expect(page.getByTestId('presell-supplier-note')).toBeVisible();
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'stock');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One row is one shoe and size.');
  await page.getByTestId('page-guide-all').click();
  const sheet = page.locator('.rcn-help-sheet');
  await expect(sheet).toContainText('This is your pre-sell stock, size by size.');
  await expect(sheet).toContainText('Start by scanning a box or typing a style code.');
  for (const w of ['Compete', 'Fulfill', 'Telegram', 'ticked']) await expect(sheet).not.toContainText(w);
  expect(stray).toEqual([]);
});

test('List new: a size pasted again after its line was sent gets its own unsent line, and the next run carries it', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const created = [];
  const stray = await stubAll(page, {
    'POST prices': () => json({ ok: true, prices: {} }),
    'POST announce': () => json({ ok: true }),
    // The first run: Alias lists, StockX fails — the line stays on the list, marked sent.
    'POST create': (u, req) => {
      created.push(req.postDataJSON());
      const bad = created.length === 1;
      return json({ ok: true, created: bad ? 1 : 4, failed: bad ? 1 : 0, warnings: [], lines: [{ sku: 'QZ9817-002', size: '9', stockId: 990202,
        alias: { wanted: 1, created: 1, results: [{ ok: true }] },
        stockx: bad ? { wanted: 1, created: 0, results: [{ ok: false, error: 'StockX has no exact match.' }] } : { wanted: 2, created: 2, results: [{ ok: true }, { ok: true }] } }] });
    },
  });
  await page.route('**/api/sku-search', (route) => route.fulfill(json({ ok: true, product: null })));
  await page.goto('/ph/presell-listings');
  const paste = async (text) => {
    await page.getByRole('button', { name: /Paste message/ }).click();
    await page.getByLabel('Paste the message').fill(text);
    await page.getByRole('button', { name: /^Add / }).click();
  };
  await paste('QZ9817-002\n9 x 1');
  await page.getByLabel('Line 1 Alias price').fill('180');
  await page.getByLabel('Line 1 StockX price').fill('185');
  await page.getByRole('button', { name: /^List 1 pair/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep listing' }).click();
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'new_not_listed');
  await expect(page.locator('.ap-cart-line')).toHaveCount(1);
  await expect(page.getByLabel('Line 1 quantity')).toBeDisabled();
  // The same size again: NOT folded into the sent line.
  await paste('QZ9817-002\n9 x 2');
  await expect(page.locator('.ap-cart-line')).toHaveCount(2);
  await expect(page.getByLabel('Line 1 quantity')).toHaveValue('1');
  await expect(page.getByLabel('Line 2 quantity')).toHaveValue('2');
  await expect(page.getByLabel('Line 2 quantity')).toBeEnabled();
  await expect(page.getByLabel('List line 2 on Alias')).toBeChecked();
  await expect(page.getByLabel('List line 2 on StockX')).toBeChecked();
  // …and a third paste folds into the UNSENT line.
  await paste('QZ9817-002\n9 x 1');
  await expect(page.locator('.ap-cart-line')).toHaveCount(2);
  await expect(page.getByLabel('Line 2 quantity')).toHaveValue('3');
  await page.getByLabel('Line 2 quantity').fill('2');
  await page.getByLabel('Line 2 Alias price').fill('180');
  await page.getByLabel('Line 2 StockX price').fill('185');
  await expect(fab).toHaveAttribute('data-help', 'new_cart');
  await page.getByRole('button', { name: /^List 2 pairs/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await expect.poll(() => created.length).toBe(2);
  expect(created[1].items).toEqual([expect.objectContaining({ sku: 'QZ9817-002', size: '9', qty: 2, alias: { price: 180 }, stockx: { price: 185 } })]);
  expect(stray).toEqual([]);
});
