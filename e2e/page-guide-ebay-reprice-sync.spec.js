// The "?" guide on the eBay page's Sync and Reprice tabs and on the PH file tool eBay Reprice
// (docs/context/page-guide.md), and the fixes the scenario QA asked for. Pure rules first, then a
// browser pass on each. EVERY endpoint is answered by the test itself: nothing here can reach
// eBay, Shopify or Alias, and nothing depends on the local data.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { EBAY_SYNC_HELP, EBAY_SYNC_VIEW_HELP, EBAY_SYNC_EDIT_WORDS, ebaySyncHelpKey, ebaySyncTour } from '../src/lib/help/ebaySync.js';
import { EBAY_API_REPRICE_HELP, EBAY_API_REPRICE_NO_CONNECT_HELP, ebayApiRepriceHelpKey, ebayApiRepriceTour } from '../src/lib/help/ebayApiReprice.js';
import { EBAY_REPRICE_HELP, ebayRepriceHelpKey, ebayRepriceTour } from '../src/lib/help/ebayReprice.js';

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
const allTexts = (HELP, tours) => JSON.stringify(HELP) + JSON.stringify(Object.keys(HELP).flatMap(tours));
// Every “quoted” word in a guide must be on the screen it is about: read from the screen's own source.
const SRC = ['src/screens/EbaySync.jsx', 'src/screens/EbayApiReprice.jsx', 'src/screens/EbayReprice.jsx', 'src/screens/EbayListings.jsx', 'src/components/MarketPrices.jsx', 'api/ebay/reprice.js']
  .map((f) => fs.readFileSync(path.join(process.cwd(), f), 'utf8')).join('\n');
const quoted = (text) => [...new Set([...text.matchAll(/“([^”]+)”/g)].map((m) => m[1]))];

test('eBay Sync guide: the key follows the section, in priority order', () => {
  expect(ebaySyncHelpKey({})).toBe('loading');
  expect(ebaySyncHelpKey({ loadError: true })).toBe('load_error');
  const o = { loaded: true, tab: 'overview' };
  expect(ebaySyncHelpKey({ ...o, topError: true, kill: true, aborted: true })).toBe('error');
  expect(ebaySyncHelpKey({ ...o, kill: true, aborted: true, needPerson: true, over: true, passFailed: true })).toBe('kill');
  expect(ebaySyncHelpKey({ ...o, aborted: true, needPerson: true, over: true, passFailed: true })).toBe('aborted');
  expect(ebaySyncHelpKey({ ...o, needPerson: true, over: true, passFailed: true })).toBe('need_person');
  expect(ebaySyncHelpKey({ ...o, over: true, passFailed: true })).toBe('over');
  expect(ebaySyncHelpKey({ ...o, passFailed: true })).toBe('pass_failed');
  expect(ebaySyncHelpKey(o)).toBe('overview');
  const p = { loaded: true, tab: 'products', sub: 'needs_attention', rows: 2 };
  expect(ebaySyncHelpKey({ ...p, actionError: true, topError: true, listError: true })).toBe('action_error');
  expect(ebaySyncHelpKey({ ...p, topError: true, listError: true })).toBe('error');
  expect(ebaySyncHelpKey({ ...p, rows: 0, listError: true, q: true })).toBe('list_error');
  expect(ebaySyncHelpKey({ ...p, rows: 0, listLoading: true })).toBe('list_loading');
  // A search that finds nothing is not "nothing needs attention".
  expect(ebaySyncHelpKey({ ...p, rows: 0, q: true })).toBe('empty_search');
  expect(ebaySyncHelpKey({ ...p, rows: 0 })).toBe('products_empty');
  expect(ebaySyncHelpKey(p)).toBe('needs_attention');
  expect(ebaySyncHelpKey({ ...p, sub: 'not_uploaded' })).toBe('not_uploaded');
  expect(ebaySyncHelpKey({ ...p, sub: 'uploaded', kill: true })).toBe('uploaded');
  const l = { loaded: true, tab: 'listings', rows: 3 };
  for (const [filter, key] of [['all', 'listings'], ['qty_drift', 'listings'], ['price_drift', 'listings'], ['over', 'listings_over'], ['no_shopify', 'listings_no_shopify'], ['price_kept', 'listings_price_kept']])
    expect(ebaySyncHelpKey({ ...l, filter })).toBe(key);
  expect(ebaySyncHelpKey({ ...l, rows: 0, filter: 'over' })).toBe('listings_empty');
  expect(ebaySyncHelpKey({ ...l, rows: 0, q: true })).toBe('empty_search');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'inventory', rows: 1 })).toBe('inventory');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'inventory', rows: 0 })).toBe('inventory_empty');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'profiles', profError: true })).toBe('profiles_error');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'profiles', profLoading: true })).toBe('profiles_loading');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'profiles', profiles: 0 })).toBe('profiles_none');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'profiles', profiles: 1 })).toBe('profiles');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'settings', settingsError: true, kill: true })).toBe('error');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'settings', kill: true })).toBe('settings_kill');
  expect(ebaySyncHelpKey({ loaded: true, tab: 'settings' })).toBe('settings');
});

test('eBay Reprice tab guide: the key follows the tab, in priority order', () => {
  const s = { listings: 4 };
  expect(ebayApiRepriceHelpKey({ ...s, running: true, run: { failed: 2 }, lockError: true })).toBe('running');
  expect(ebayApiRepriceHelpKey({ ...s, run: { reconnect: true, failed: 2, notSent: 3 } })).toBe('run_reconnect');
  expect(ebayApiRepriceHelpKey({ ...s, run: { failed: 2, notSent: 3 } })).toBe('run_failed');
  expect(ebayApiRepriceHelpKey({ ...s, run: { failed: 0, notSent: 3 } })).toBe('run_stopped');
  expect(ebayApiRepriceHelpKey({ ...s, run: { failed: 0, notSent: 0 }, lockError: true })).toBe('run_done');
  expect(ebayApiRepriceHelpKey({ ...s, lockError: true, pricing: true })).toBe('lock_error');
  expect(ebayApiRepriceHelpKey({ ...s, pricing: true, lookupsFailed: true })).toBe('pricing');
  expect(ebayApiRepriceHelpKey({ ...s, lookupsFailed: true, markupBad: true })).toBe('lookups_failed');
  expect(ebayApiRepriceHelpKey({ ...s, markupBad: true, picked: 3 })).toBe('markup_bad');
  expect(ebayApiRepriceHelpKey({ listings: 0, picked: 3 })).toBe('no_match');
  expect(ebayApiRepriceHelpKey({ ...s, picked: 3, needPrices: 2, willChange: 1 })).toBe('picked_need_prices');
  expect(ebayApiRepriceHelpKey({ ...s, picked: 3, willChange: 2, lockedOnly: true })).toBe('picked');
  expect(ebayApiRepriceHelpKey({ ...s, picked: 3, willChange: 0 })).toBe('picked_nothing');
  expect(ebayApiRepriceHelpKey({ ...s, lockedOnly: true })).toBe('locked_only');
  expect(ebayApiRepriceHelpKey(s)).toBe('ready');
});

test('eBay Reprice (file tool) guide: the key follows the page, in priority order', () => {
  expect(ebayRepriceHelpKey({})).toBe('start');
  expect(ebayRepriceHelpKey({ fileError: true, filesRead: true, pending: 2 })).toBe('file_error');
  const s = { filesRead: true };
  expect(ebayRepriceHelpKey({ ...s, pending: 2, canPrice: false })).toBe('styles_pending');
  expect(ebayRepriceHelpKey({ ...s, canPrice: false })).toBe('nothing_to_price');
  const p = { ...s, canPrice: true };
  expect(ebayRepriceHelpKey({ ...p, pricing: true, lookupsFailed: true, markupBad: true })).toBe('pricing');
  expect(ebayRepriceHelpKey({ ...p, lookupsFailed: true, markupBad: true })).toBe('lookups_failed');
  expect(ebayRepriceHelpKey({ ...p, markupBad: true })).toBe('prices_todo');
  expect(ebayRepriceHelpKey({ ...p, pricesDone: true, markupBad: true, result: { verified: true } })).toBe('markup_bad');
  expect(ebayRepriceHelpKey({ ...p, pricesDone: true, result: { dryRun: true, verified: false } })).toBe('result_dry');
  expect(ebayRepriceHelpKey({ ...p, pricesDone: true, result: { verified: false } })).toBe('result_blocked');
  expect(ebayRepriceHelpKey({ ...p, pricesDone: true, result: { verified: true } })).toBe('result');
  expect(ebayRepriceHelpKey({ ...p, pricesDone: true })).toBe('ready');
});

test('the three guides: complete sentences, real labels, and no button a reader does not have', () => {
  checkTexts(EBAY_SYNC_HELP, (k) => ebaySyncTour(k, true));
  checkTexts(EBAY_SYNC_VIEW_HELP, (k) => ebaySyncTour(k, false));
  checkTexts(EBAY_API_REPRICE_HELP, ebayApiRepriceTour);
  checkTexts(EBAY_API_REPRICE_NO_CONNECT_HELP, ebayApiRepriceTour);
  checkTexts(EBAY_REPRICE_HELP, ebayRepriceTour);
  // The two readers of the Sync tab have the same situations, with their own words.
  expect(Object.keys(EBAY_SYNC_VIEW_HELP).sort()).toEqual(Object.keys(EBAY_SYNC_HELP).filter((k) => k !== 'action_error').sort());
  // The read-only reader is never told to press a button it does not have: not in a text, not in a tour.
  const view = allTexts(EBAY_SYNC_VIEW_HELP, (k) => ebaySyncTour(k, false));
  for (const w of EBAY_SYNC_EDIT_WORDS) expect(view, w).not.toContain(w);
  const edit = allTexts(EBAY_SYNC_HELP, (k) => ebaySyncTour(k, true));
  for (const w of EBAY_SYNC_EDIT_WORDS) expect(edit, w).toContain(w);
  // The reader who cannot connect eBay is told to ask, not to press.
  expect(EBAY_API_REPRICE_HELP.run_reconnect.steps[0]).toContain('Press “Connect eBay again”');
  expect(JSON.stringify(EBAY_API_REPRICE_NO_CONNECT_HELP)).not.toContain('Connect eBay again');
  // Every “quoted” label is a word the screens really show: a renamed button fails here.
  const reprice = allTexts(EBAY_API_REPRICE_HELP, ebayApiRepriceTour);
  const file = allTexts(EBAY_REPRICE_HELP, ebayRepriceTour);
  for (const q of quoted(edit + view + reprice + file)) expect(SRC, `“${q}”`).toContain(q);
  // What is sent to eBay is said in plain words where it matters.
  expect(EBAY_API_REPRICE_HELP.pricing.why).toContain('Nothing is sent to eBay.');
  expect(EBAY_API_REPRICE_HELP.locked_only.steps.join(' ')).toContain('send nothing to eBay');
  expect(EBAY_REPRICE_HELP.start.title).toContain('sends nothing to eBay');
  expect(EBAY_REPRICE_HELP.result.steps.join(' ')).toContain('only after that upload');
  // No markup percent is written as a fact.
  expect(reprice + file).not.toMatch(/\b12 ?%/);
});

// ---------- the Sync tab ----------
const syncStatus = () => ({
  ok: true,
  settings: { switches: { stock: 'shadow', price: 'off', content: 'shadow', create: 'live', end: 'off' }, kill: false, blastPct: 10 },
  counts: { linked: 2330 },
  passes: { queue: { at: '2026-12-28T15:00:00Z', ok: true, note: '4 changes checked' }, reconcile: { at: '2026-12-28T14:30:00Z', ok: true, note: 'all read' } },
  budget: { used: 812, limit: 5000, resetAt: '2026-12-29T13:00:00Z' },
  ebay: { connected: true, user: 'e2e-seller' },
  oversell: { sizes: 0, listings: 0, pairs: 0, by: {}, checkedAt: '2026-12-28T14:30:00Z', no_sku_sizes: 0, dup_shared: 0, dup_need_person: [] },
  facts: {}, handover: [{ key: 'orders', label: 'Every eBay order matched for 7 days', ok: true, detail: '185 of 185 matched' }],
});
const PRODUCT = { shopify_product_id: 'gid://shopify/Product/1', title: 'E2E Guide Dunk Low', style: 'DD1391-100', status: 'needs_attention', item_id: null, view_url: null, image: null, sizes: ['8', '9'], qty: 3,
  issues: [{ code: 'title_long', message: 'Title is 87 characters, eBay allows 80.', fix: 'Shorten the title in Shopify to 80 characters or fewer.' }], checked_at: '2026-12-28T14:00:00Z' };

async function mockSync(page, over = {}) {
  const state = { status: over.status || syncStatus(), statusFail: !!over.statusFail, posts: [], profile: { category: '15709', uplift: 0 } };
  await page.route('**/api/ebay/status', (r) => r.fulfill(json({ ok: true, configured: true, missing: [], secrets: true, connected: true, user: 'e2e-seller', pull: { state: 'idle' } })));
  await page.route('**/api/ebay/pull', (r) => r.fulfill(json({ ok: true, rows: [] })));
  await page.route('**/api/ebay/orders**', (r) => r.fulfill(json({ ok: true, rows: [], orders: [] })));
  await page.route('**/api/ebay-sync/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const name = url.pathname.replace('/api/ebay-sync/', '');
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      state.posts.push({ name, body });
      if (name === 'run') return route.fulfill(json({ ok: true, started: false, running: true }));
      if (name === 'profiles') { state.profile = body.config; return route.fulfill(json({ ok: true, profiles: [] })); }
      if (name === 'settings') {
        const s = state.status.settings;
        if (body.kill !== undefined) s.kill = body.kill;
        return route.fulfill(json({ ok: true, settings: s }));
      }
      return route.fulfill(json({ ok: false, error: 'not mocked' }, 400));
    }
    if (name === 'status') return state.statusFail ? route.fulfill(json({ ok: false, error: 'status is down' }, 500)) : route.fulfill(json(state.status));
    if (name === 'products') {
      const rows = url.searchParams.get('tab') === 'needs_attention' && !url.searchParams.get('q') ? [PRODUCT] : [];
      return route.fulfill(json({ ok: true, rows, total: rows.length, tabs: { uploaded: 10, not_uploaded: 0, needs_attention: 1 } }));
    }
    if (name === 'listings') return over.listFail ? route.fulfill(json({ ok: false, error: 'list is down' }, 500))
      : route.fulfill(json({ ok: true, rows: [{ item_id: '111', title: 'E2E Guide Dunk', view_url: null, sku: '1001', size: '9', ebay_qty: 3, shopify_qty: 2, ebay_price: 120, shopify_price: 110, price_rule: 'kept_repriced', state: 'qty_drift', over: true }], total: 1, tabs: { all: 1, over: 1 } }));
    if (name === 'profiles') return route.fulfill(json({ ok: true, profiles: [{ id: 1, name: 'E2E PROFILE', is_default: true, config: state.profile }] }));
    if (name === 'log') return route.fulfill(json({ ok: true, rows: [], total: 0 }));
    if (name === 'inventory') return route.fulfill(json({ ok: true, rows: [], total: 0 }));
    return route.fulfill(json({ ok: false, error: 'not mocked' }, 404));
  });
  return state;
}

test('Sync tab, read-only PH: the "?" follows the section and never names a button this reader lacks', async ({ page }) => {
  test.slow();   // the first page of a run takes ~20 s to compile; a reload doubles it
  page.on('pageerror', (err) => { throw err; });
  const st = await mockSync(page, { statusFail: true });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/ebay-listings?tab=sync');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('esy-load-failed')).toContainText('status is down');
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  st.statusFail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-part="stock"]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'overview');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('does eBay offer more than Shopify holds?');
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toContainText('You can look at the switches, but not change them.');
  await expect(sheet).not.toContainText('The last button did not go through.');
  await page.keyboard.press('Escape');

  // Shopify Products: a search that finds nothing says so; it used to say "Nothing needs attention."
  await page.getByRole('tab', { name: 'Shopify Products' }).click();
  await expect(page.getByText('Title is 87 characters, eBay allows 80.')).toBeVisible();
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'needs_attention');
  await page.getByPlaceholder('Search title, style or SKU').fill('zzzz');
  await expect(page.getByTestId('esy-empty')).toHaveText('No shoe on this list matches the search.');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');

  // eBay Products: the "More than Shopify" filter has its own text; the kill switch on Settings too.
  await page.getByRole('tab', { name: 'eBay Products' }).click();
  await page.getByRole('button', { name: /^More than Shopify/ }).click();
  await expect(page.locator('[data-over]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'listings_over');
  st.status.settings.kill = true;
  await page.getByRole('tab', { name: 'Settings + Log' }).click();
  await page.reload();
  await expect(page.locator('.esy-kill')).toContainText('The Reprice, Coupons and “Not in Shopify — end” tabs are not stopped by it.');
  await expect(page.locator('.esy-killbanner')).toHaveText('Kill switch is ON. The sync starts no new write to eBay. A write already sent may still finish.');
  await expect(fab).toHaveAttribute('data-help', 'settings_kill');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).not.toContainText('Turn the kill switch off');
});

test('Sync tab, admin: "Run now" on a check that is already running does not say Started; a saved profile keeps its "Saved."', async ({ page }) => {
  test.slow();   // the first page of a run takes ~20 s to compile; a reload doubles it
  page.on('pageerror', (err) => { throw err; });
  const status = syncStatus();
  status.passes.reconcile = { at: '2026-12-28T14:30:00Z', ok: false, note: 'Shopify read timed out' };
  const st = await mockSync(page, { status });
  await loginAs(page, 'admin');
  await page.goto('/ebay?tab=sync');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'pass_failed');
  await page.locator('[data-pass="reconcile"]').getByRole('button', { name: 'Run now' }).click();
  await expect(page.getByTestId('esy-notice')).toContainText('already running, so it was not started again');
  expect(st.posts.at(-1)).toEqual({ name: 'run', body: { pass: 'reconcile' } });
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('“Run now” starts that check at once');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Profiles' }).click();
  await expect(fab).toHaveAttribute('data-help', 'profiles');
  const card = page.locator('[data-profile="1"]');
  await card.locator('label', { hasText: 'Uplift' }).locator('input').fill('5');
  await card.getByRole('button', { name: 'Save profile' }).click();
  // The card is re-made with the saved values, and still says it was saved.
  await expect(card.locator('label', { hasText: 'Uplift' }).locator('input')).toHaveValue('5');
  await expect(page.getByTestId('esy-prof-saved')).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('esy-prof-saved')).toBeVisible();

  // A dialog of the page closes the guide (Settings: "Turn … live?").
  await page.getByRole('tab', { name: 'Settings + Log' }).click();
  await expect(fab).toHaveAttribute('data-help', 'settings');
  await expect(page.getByTestId('esy-empty')).toHaveText('Nothing logged yet.');
  await page.getByLabel('Filter log by mode').selectOption('live');
  await expect(page.getByTestId('esy-empty')).toHaveText('Nothing is logged for this part and mode.');
});

test('Sync tab: a list that fails says so with a way to read again', async ({ page }) => {
  test.slow();   // the first page of a run takes ~20 s to compile; a reload doubles it
  page.on('pageerror', (err) => { throw err; });
  await mockSync(page, { listFail: true });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/ebay-listings?tab=sync&sync=listings');
  await expect(page.getByTestId('esy-list-failed')).toContainText('list is down');
  await expect(page.getByTestId('page-guide')).toHaveAttribute('data-help', 'list_error');
});

// ---------- the Reprice tab ----------
const EBAY_STATUS = { ok: true, configured: true, missing: [], secrets: true, connected: true, canMarket: true, user: 'e2e-seller', pull: { state: 'done', listings: 2, rows: 25, inventoryItems: 0 } };
const size = (item, n, price, extra = {}) => ({ item_id: item, variation_key: `v${n}`, title: `E2E Guide Shoe ${item}`, style: 'DD1391-100', item_sku: `P${item}`, sku: `S${item}-${n}`, size: String(n),
  price, qty_available: 1, qty_sold: 0, listing_type: 'FixedPriceItem', image_url: null, ...extra });
// 25 sizes on one listing (two groups of 20 + 5) and one locked listing.
const ROWS = [...Array.from({ length: 25 }, (_, i) => size('1', i + 1, '140.00')), size('2', 9, '300.00', { locked: true, locked_by: 'E2E PH', locked_at: '2026-12-28T15:00:00Z', lock_note: 'held on purpose' })];

async function mockReprice(page, { reprice }) {
  await page.route('**/api/ebay/status', (r) => r.fulfill(json(EBAY_STATUS)));
  await page.route('**/api/ebay/pull', (r) => r.fulfill(json({ ok: true, rows: ROWS })));
  await page.route('**/api/ebay-reprice/prices', (r) => {
    const { jobs } = r.request().postDataJSON();
    return r.fulfill(json({ ok: true, results: jobs.map((j) => ({ ...j, status: 'ok', valueCents: 10000, rank: 1, label: 'GI' })) }));
  });
  await page.route('**/api/ebay/reprice', reprice);
}
const clearPrices = async (page) => { await page.evaluate(() => { try { Object.keys(localStorage).filter((k) => k.startsWith('reprice:')).forEach((k) => localStorage.removeItem(k)); } catch { /* */ } }); await page.reload(); };

test('Reprice tab: the "?" follows the tab; a refused approval tells PH to ask an admin; a log that fails is not "nothing repriced"', async ({ page }) => {
  test.slow();   // the first page of a run takes ~20 s to compile; a reload doubles it
  page.on('pageerror', (err) => { throw err; });
  const sent = [];
  await mockReprice(page, { reprice: (r) => {
    if (r.request().method() === 'GET') return r.fulfill(json({ ok: false, error: 'log is down' }, 500));
    const b = r.request().postDataJSON(); sent.push(b);
    // eBay refuses the approval on the first group: the run stops, the other 5 sizes are never sent.
    return r.fulfill(json({ ok: true, needsReconnect: true, results: b.changes.map((c) => ({ itemId: c.itemId, variationKey: c.variationKey, ok: false, error: 'Auth token is invalid.' })) }));
  } });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/ebay-listings?tab=reprice');
  await clearPrices(page);
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.ebr-listing')).toHaveCount(2);
  await expect(fab).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await page.getByLabel('Markup percent').fill('abc');
  await expect(fab).toHaveAttribute('data-help', 'markup_bad');
  await page.getByLabel('Markup percent').fill('12');
  await page.getByLabel(/Locked only/).check();
  await expect(page.locator('.ebr-listing')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'locked_only');
  await page.getByLabel(/Locked only/).uncheck();

  await page.getByLabel(/Select all 25 sizes in view/).check();   // the locked listing's size cannot be picked
  await expect(fab).toHaveAttribute('data-help', 'picked_need_prices');
  await page.getByRole('button', { name: /Get market prices for the 25 picked sizes/ }).click();
  await expect(page.getByRole('button', { name: 'Reprice 25 on eBay' })).toBeEnabled();
  await expect(fab).toHaveAttribute('data-help', 'picked');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Nothing is sent until you press the button inside it.');
  await page.keyboard.press('Escape');

  // The question is a dialog: it has no key, and it closes an open guide.
  await page.getByRole('button', { name: 'Reprice 25 on eBay' }).click();
  expect(sent.length).toBe(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Reprice 25 on eBay' }).click();
  await expect(page.getByTestId('ebr-run')).toContainText('Some prices did not go through');
  await expect(page.getByTestId('ebr-not-sent')).toHaveText('5 sizes were not sent and keep the price they had');
  expect(sent.length).toBe(1);
  await expect(fab).toHaveAttribute('data-help', 'run_reconnect');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await sheet.getByRole('button', { name: /eBay refused the approval/ }).click();
  await expect(sheet).toContainText('Tell an admin that eBay has to be connected again.');
  await expect(sheet).not.toContainText('Press “Connect eBay again”');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: /Price changes sent from here/ }).click();
  await expect(page.getByTestId('ebr-log-failed')).toContainText('log is down');
  await expect(page.getByText('Nothing repriced from here yet.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');
});

test('Reprice tab: leaving the tab in the middle of a run sends no further group to eBay', async ({ page }) => {
  test.slow();   // the first page of a run takes ~20 s to compile; a reload doubles it
  page.on('pageerror', (err) => { throw err; });
  const sent = [];
  let release;
  const held = new Promise((r) => { release = r; });
  await mockReprice(page, { reprice: async (r) => {
    if (r.request().method() === 'GET') return r.fulfill(json({ ok: true, edits: [] }));
    const b = r.request().postDataJSON(); sent.push(b);
    if (sent.length === 1) await held;
    return r.fulfill(json({ ok: true, results: b.changes.map((c) => ({ itemId: c.itemId, variationKey: c.variationKey, ok: true, price: Number(c.price) })) }));
  } });
  await loginAs(page, 'admin');
  await page.goto('/ebay?tab=reprice');
  await clearPrices(page);
  const fab = page.getByTestId('page-guide');
  await page.getByLabel(/Select all 25 sizes in view/).check();
  await page.getByRole('button', { name: /Get market prices for the 25 picked sizes/ }).click();
  await page.getByRole('button', { name: 'Reprice 25 on eBay' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reprice 25 on eBay' }).click();
  await expect(page.getByText(/Repricing on eBay… 0 of 25/)).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'running');
  expect(sent.length).toBe(1);
  expect(sent[0].changes.length).toBe(20);
  // Another tab of the eBay page: this screen is gone, so the run must not go on unseen.
  await page.getByRole('button', { name: /^All listings/ }).click();
  await expect(page.locator('.ebr-listing')).toHaveCount(0);
  release();
  await page.waitForTimeout(800);
  expect(sent.length).toBe(1);
});

// ---------- the file tool ----------
const HEAD = 'Action,Category name,Item number,Title,Listing site,Currency,Start price,Buy It Now price,Available quantity,Relationship,Relationship details,Custom label (SKU)';
const REVISE = '\uFEFF' + [
  '#INFO,Version=1.0.0,Template= eBay-active-revise-price-quantity-download_US,,,,,,,,,',
  HEAD,
  'Revise,"Athletic Shoes (15709)","327090839752",adidas Retropy E5 (GW0561),US,USD,,,,,Size=9;10,',
  ',,,,,,"85.0",,"1","Variation",Size=9,SKU-A9',
  ',,,,,,150,,2,Variation,Size=10,SKU-A10',
  'Revise,"Athletic Shoes (15709)","327090839754",Mystery Shoe (GS),US,USD,,,,,Size=5Y,',
  ',,,,,,90,,1,Variation,Size=5Y,SKU-UNKNOWN',
].join('\n') + '\n';
const INVENTORY = 'Product Name,Size,Style ID,SKU\n"Retropy, E5",9,GW0561,SKU-A9\n"Retropy, E5",10,GW0561,SKU-A10\n';

test('eBay Reprice (file tool): the "?" follows the four steps, and says the file is uploaded by hand', async ({ page }) => {
  test.slow();   // the first page of a run takes ~20 s to compile; a reload doubles it
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  let posts = 0;
  await page.route('**/api/ebay-reprice/prices', (route) => {
    posts++;
    const { jobs } = route.request().postDataJSON();
    return route.fulfill(json({ ok: true, results: jobs.map((j) => ({ ...j, status: 'ok', valueCents: j.size === '9' ? 7000 : 14400, rank: 1, label: 'GI' })) }));
  });
  // Anything else under /api/ebay* would be a bug on this page: it only builds a file.
  let other = 0;
  await page.route('**/api/ebay/**', (route) => { other++; return route.fulfill(json({ ok: false, error: 'not expected' }, 500)); });
  await page.goto('/ph/ebay-reprice');
  await clearPrices(page);
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'start');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('It sends nothing to eBay.');
  await page.keyboard.press('Escape');

  await page.locator('#er-revise').setInputFiles({ name: 'eBay-edit-price-quantity-template-2026-09-01-1.csv', mimeType: 'text/csv', buffer: Buffer.from(REVISE) });
  await expect(fab).toHaveAttribute('data-help', 'start');
  await page.locator('#er-inv').setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from(REVISE) });
  await expect(page.locator('.er-file.bad')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'file_error');
  await page.locator('#er-inv').setInputFiles({ name: 'StoreInventoryReport.csv', mimeType: 'text/csv', buffer: Buffer.from(INVENTORY) });
  await expect(page.getByText('1 listing needs your call')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'styles_pending');
  await page.getByRole('button', { name: 'Skip all 1 remaining', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'prices_todo');
  await page.getByRole('button', { name: 'Fetch prices' }).click();
  await expect(page.getByText('2 of 2 priced')).toBeVisible({ timeout: 20_000 });
  await expect(fab).toHaveAttribute('data-help', 'ready');
  // The step-3 card is lit by a :has() selector: it must be found.
  await fab.click();
  await page.getByTestId('page-guide-next').click();
  await expect(page.getByTestId('page-guide-hl')).toHaveText('Highlighted: Step 3, Market prices');
  await page.keyboard.press('Escape');

  await page.getByLabel('Markup percent').fill('200');
  await expect(fab).toHaveAttribute('data-help', 'markup_bad');
  await page.getByLabel('Markup percent').fill('12');
  await page.getByLabel('Dry run — audit report only, no upload file').check();
  await page.getByRole('button', { name: 'Run dry run' }).click();
  await expect(fab).toHaveAttribute('data-help', 'result_dry');
  await page.getByLabel('Dry run — audit report only, no upload file').uncheck();
  await page.getByRole('button', { name: 'Build upload file' }).click();
  await expect(page.getByText('✓ Verified — only Start price changed')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'result');
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await sheet.getByRole('button', { name: /The upload file is built and checked/ }).click();
  await expect(sheet).toContainText('The prices change on eBay only after that upload.');
  expect(posts).toBeGreaterThan(0);
  expect(other).toBe(0);
});
