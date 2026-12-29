// The "?" guide on the SHEIN page (docs/context/page-guide.md): Today, Orders, Fix problems, Prices and
// Automatic sync, ONE guide mounted in the shell ("Shoes on SHEIN" mounts its own). Pure rules first,
// then browser passes. EVERY endpoint is answered by the test (page.route): nothing here can reach
// SHEIN or Shopify, and every write is refused or recorded by the test itself.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { buildXlsx } from '../src/lib/xlsx.js';
import { SHEIN_HELP_ADMIN, SHEIN_HELP_PH, SHEIN_HELP_HOLDER, sheinHelpFor, sheinHelpKey, sheinReader, sheinTour } from '../src/lib/help/shein.js';
import { SECTION_WORDS } from '../src/lib/sheinWords.js';
import { SHEIN_ORDER_STATES, SHEIN_AWAITING } from '../src/lib/pickList.js';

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
const everyWord = (reader) => JSON.stringify(sheinHelpFor(reader)) + Object.keys(sheinHelpFor(reader)).map((k) => JSON.stringify(sheinTour(k, reader))).join('');

test('SHEIN guide: who is reading', () => {
  expect(sheinReader({ role: 'admin', canConnect: true })).toBe('admin');
  expect(sheinReader({ role: 'superadmin', canConnect: true })).toBe('admin');
  expect(sheinReader({ role: 'ph_team', canConnect: true })).toBe('admin');
  expect(sheinReader({ role: 'ph_team', canConnect: false })).toBe('ph');
  expect(sheinReader({ role: 'warehouse', canConnect: true })).toBe('holder');
  expect(sheinHelpFor('admin')).toBe(SHEIN_HELP_ADMIN);
  expect(sheinHelpFor('ph')).toBe(SHEIN_HELP_PH);
  expect(sheinHelpFor('holder')).toBe(SHEIN_HELP_HOLDER);
});

test('SHEIN guide: the key follows the section on screen, in priority order', () => {
  const key = (section, state, reader = 'admin') => sheinHelpKey({ section, reader, ...state });
  // Today
  const both = { listLoaded: true, liveLoaded: true };
  expect(key('today', {})).toBe('today_loading');
  expect(key('today', { today: { listLoaded: true } })).toBe('today_loading');
  expect(key('today', { today: { liveErr: true, failing: true } })).toBe('today_unread');
  expect(key('today', { today: { ...both, listErr: true, todo: true } })).toBe('today_unread');
  expect(key('today', { today: { ...both, failing: true, bad: true, todo: true } })).toBe('today_failing');
  expect(key('today', { today: { ...both, bad: true, neverRead: true } })).toBe('today_sync_off');
  expect(key('today', { today: { ...both, neverRead: true } })).toBe('today_never');
  expect(key('today', { today: { ...both, todo: true } })).toBe('today_todo');
  expect(key('today', { today: both })).toBe('today_clear');
  // Orders
  const ord = { loaded: true, orders: 4, shown: 4 };
  expect(key('orders', {})).toBe('orders_loading');
  expect(key('orders', { orders: { err: true } })).toBe('orders_load_error');
  expect(key('orders', { orders: { ...ord, err: true, picked: 2 } })).toBe('orders_stale');
  expect(key('orders', { orders: { loaded: true, orders: 0, shown: 0, syncOff: true } })).toBe('orders_empty');
  expect(key('orders', { orders: { ...ord, shown: 0, picked: 1 } })).toBe('orders_no_match');
  expect(key('orders', { orders: { ...ord, picked: 1, syncOff: true } })).toBe('orders_picked');
  expect(key('orders', { orders: { ...ord, syncOff: true } })).toBe('orders_sync_off');
  expect(key('orders', { orders: ord })).toBe('orders_ready');
  // Fix problems
  const chk = { file: true, checked: true, tab: 'check', products: 3, filter: 'problems' };
  expect(key('check', {})).toBe('check_start');
  expect(key('check', { check: { lost: true } })).toBe('check_file_gone');
  expect(key('check', { check: { err: true, lost: true } })).toBe('check_file_bad');
  expect(key('check', { check: { busy: true, err: true } })).toBe('check_reading');
  expect(key('check', { check: { file: true, err: true } })).toBe('check_shopify_failed');
  expect(key('check', { check: { ...chk, busy: true } })).toBe('check_results');   // reading Shopify again: the results stay
  expect(key('check', { check: { ...chk, err: true } })).toBe('check_warning');
  expect(key('check', { check: { ...chk, products: 0 } })).toBe('check_clean');
  expect(key('check', { check: { ...chk, products: 0, q: true } })).toBe('check_no_match');
  expect(key('check', { check: { ...chk, products: 0, filter: 'wrong_size' } })).toBe('check_no_match');
  expect(key('check', { check: chk })).toBe('check_results');
  // … Match sizes: the open shoe wins over a red message; a stale report of the other tab is not read.
  const mt = { ...chk, tab: 'match' };
  expect(key('check', { check: { ...mt, err: true }, match: { shown: 2, open: true }, fix: { err: true } })).toBe('match_open');
  expect(key('check', { check: { ...mt, err: true }, match: { shown: 2 } })).toBe('check_warning');
  expect(key('check', { check: mt, match: { shown: 0, view: 'needs' } })).toBe('match_none');
  expect(key('check', { check: mt, match: { shown: 0, view: 'needs', q: true } })).toBe('match_no_match');
  expect(key('check', { check: mt, match: { shown: 0, view: 'decided' } })).toBe('match_no_match');
  expect(key('check', { check: mt, match: { shown: 2, view: 'needs' }, fix: { err: true } })).toBe('match_ready');
  // … Fix & download
  const fx = { ...chk, tab: 'fix' };
  expect(key('check', { check: { ...fx, err: true }, fix: { err: true, blocked: true } })).toBe('fix_error');
  expect(key('check', { check: { ...fx, err: true }, fix: { blocked: true } })).toBe('check_warning');
  expect(key('check', { check: fx, fix: { blocked: true }, match: { open: true } })).toBe('fix_not_downloaded');
  expect(key('check', { check: fx, fix: {} })).toBe('fix_ready');
  // Prices
  const pr = { exp: 'ok', jobs: 5, pricesDone: true };
  expect(key('reprice', {})).toBe('price_start');
  expect(key('reprice', { reprice: { tplBad: true } })).toBe('price_start');   // the template's red line is not on screen yet
  expect(key('reprice', { reprice: { exp: 'bad' } })).toBe('price_file_bad');
  expect(key('reprice', { reprice: { exp: 'ok', jobs: 0 } })).toBe('price_nothing_to_price');
  expect(key('reprice', { reprice: { ...pr, pricesDone: false, running: true, unresolved: 2 } })).toBe('price_fetching');
  expect(key('reprice', { reprice: { ...pr, unresolved: 2 } })).toBe('price_lookups_failed');
  expect(key('reprice', { reprice: { ...pr, pricesDone: false } })).toBe('price_fetch');
  expect(key('reprice', { reprice: { ...pr, tplBad: true, markupBad: true } })).toBe('price_template_bad');
  expect(key('reprice', { reprice: { ...pr, markupBad: true, result: 'ok' } })).toBe('price_markup_bad');
  expect(key('reprice', { reprice: { ...pr, result: 'failed' } })).toBe('price_verify_failed');
  expect(key('reprice', { reprice: { ...pr, result: 'none' } })).toBe('price_nothing_to_cut');
  expect(key('reprice', { reprice: { ...pr, result: 'ok' } })).toBe('price_built');
  expect(key('reprice', { reprice: pr })).toBe('price_build');
  // Automatic sync
  const on = { live: { conn: 'connected' } };
  const pn = { loaded: true };
  expect(key('live', {})).toBe('live_loading');
  expect(key('live', { live: { conn: 'refused' } })).toBe('live_refused');
  expect(key('live', { live: { conn: 'error' } })).toBe('live_status_error');
  expect(key('live', { live: { conn: 'not_set_up', connectErr: true } })).toBe('live_not_set_up');
  expect(key('live', { live: { conn: 'not_connected', connectErr: true } })).toBe('live_connect_failed');
  expect(key('live', { live: { conn: 'not_connected', connectErr: true } }, 'ph')).toBe('live_not_connected');
  expect(key('live', { live: { conn: 'not_connected' }, panel: { loaded: true, failing: true } })).toBe('live_not_connected');   // a panel that is gone is not read
  expect(key('live', { ...on })).toBe('live_loading');
  expect(key('live', { ...on, panel: { err: true } })).toBe('live_load_error');
  // What the person is doing first: the open question, then a run, then the red message, then a risky mode.
  expect(key('live', { ...on, panel: { ...pn, asking: true, running: true, err: true } })).toBe('live_turning_on');
  expect(key('live', { ...on, panel: { ...pn, asking: true, failing: true } }, 'ph')).toBe('live_failing');   // PH has no switch, so no question
  expect(key('live', { ...on, panel: { ...pn, running: true, runMode: 'dry', err: true, fixChosen: true, advOpen: true } })).toBe('live_running_preview');
  expect(key('live', { ...on, panel: { ...pn, running: true, runMode: 'fix' } })).toBe('live_running_fix');
  expect(key('live', { ...on, panel: { ...pn, err: true, fixChosen: true, advOpen: true, failing: true } })).toBe('live_error');
  expect(key('live', { ...on, panel: { ...pn, fixChosen: true, advOpen: true, failing: true, ordersOff: true } })).toBe('live_fix_chosen');
  expect(key('live', { ...on, panel: { ...pn, fixChosen: true, failing: true, ordersOff: true } })).toBe('live_failing');   // Advanced is folded: the modes are not on screen
  expect(key('live', { ...on, panel: { ...pn, ordersOff: true, runEnded: true, advOpen: true } })).toBe('live_sync_off');
  expect(key('live', { ...on, panel: { ...pn, runEnded: true, advOpen: true } })).toBe('live_run_ended');
  expect(key('live', { ...on, panel: { ...pn, runEnded: true } })).toBe('live_ready');
  expect(key('live', { ...on, panel: pn })).toBe('live_ready');
  // A warehouse account holding the privilege: two texts, whatever the sections report.
  expect(key('check', { check: chk }, 'holder')).toBe('holder_check');
  expect(key('live', { ...on, panel: { ...pn, failing: true } }, 'holder')).toBe('holder_live');
});

test('SHEIN guide: every text is a complete sentence, every reader has every key it can get, and no reader is handed another reader’s buttons', () => {
  for (const reader of ['admin', 'ph', 'holder']) checkTexts(sheinHelpFor(reader), (k) => sheinTour(k, reader));
  // The same situations for both PH readers, but for the two that need a switch.
  const onlyAdmin = Object.keys(SHEIN_HELP_ADMIN).filter((k) => !SHEIN_HELP_PH[k]);
  expect(onlyAdmin.sort()).toEqual(['live_connect_failed', 'live_turning_on']);
  expect(Object.keys(SHEIN_HELP_PH).filter((k) => !SHEIN_HELP_ADMIN[k])).toEqual([]);
  expect(Object.keys(SHEIN_HELP_HOLDER).sort()).toEqual(['holder_check', 'holder_live']);
  // Every key the rule can return is in the object of the reader it is returned for.
  const flags = (names) => { const out = [{}]; for (const n of names) for (const o of [...out]) out.push({ ...o, [n]: true }); return out; };
  const states = [];
  for (const t of flags(['listLoaded', 'liveLoaded', 'listErr', 'failing', 'bad', 'neverRead', 'todo'])) states.push({ section: 'today', today: t });
  for (const o of flags(['loaded', 'err', 'orders', 'shown', 'picked', 'syncOff'])) states.push({ section: 'orders', orders: o });
  for (const c of flags(['file', 'busy', 'err', 'checked', 'lost', 'products', 'q'])) for (const tab of ['check', 'match', 'fix']) for (const sub of flags(['open', 'shown', 'err', 'blocked', 'q']))
    states.push({ section: 'check', check: { ...c, tab, filter: 'problems' }, match: { ...sub, view: 'needs' }, fix: sub });
  for (const r of flags(['jobs', 'running', 'unresolved', 'pricesDone', 'tplBad', 'markupBad'])) for (const exp of ['', 'ok', 'bad']) for (const result of ['', 'ok', 'none', 'failed'])
    states.push({ section: 'reprice', reprice: { ...r, exp, result } });
  for (const conn of ['', 'loading', 'refused', 'error', 'not_set_up', 'not_connected', 'connected']) for (const p of flags(['loaded', 'err', 'asking', 'running', 'fixChosen', 'advOpen', 'failing', 'ordersOff', 'runEnded']))
    for (const connectErr of [false, true]) states.push({ section: 'live', live: { conn, connectErr }, panel: { ...p, runMode: p.fixChosen ? 'fix' : 'dry' } });
  const seen = { admin: new Set(), ph: new Set(), holder: new Set() };
  const missing = new Set();   // one check at the end: an expect per state made this test take minutes
  for (const s of states) for (const reader of ['admin', 'ph', 'holder']) {
    const k = sheinHelpKey({ ...s, reader });
    if (!sheinHelpFor(reader)[k]) missing.add(`${reader}: ${k}`);
    seen[reader].add(k);
  }
  expect([...missing]).toEqual([]);
  // … and every text can be reached (no dead text in an object).
  for (const reader of ['admin', 'ph', 'holder']) expect([...seen[reader]].sort(), reader).toEqual(Object.keys(sheinHelpFor(reader)).sort());

  // PH without the privilege has no switch, no Connect, no Retry, no Add to Shopify: the words never reach it.
  const SWITCH_WORDS = ['Retry the failed ones', 'Connect SHEIN', 'Turn on SHEIN sales', 'Turn on Shopify', 'Turn on SHEIN orders', 'Stop SHEIN orders', 'Write orders', 'Add to Shopify', '“Turn on”'];
  for (const w of SWITCH_WORDS) { expect(everyWord('ph'), w).not.toContain(w); expect(everyWord('holder'), w).not.toContain(w); }
  for (const w of ['Retry the failed ones', 'Connect SHEIN', 'Turn on SHEIN sales → Shopify…', '“Turn on”', 'Add to Shopify']) expect(everyWord('admin'), w).toContain(w);
  // The warehouse account gets nothing about the checks it cannot run.
  for (const w of ['Fix stock', 'Start:', 'Download', 'Stop', 'Save', 'pick list', 'Preview']) expect(everyWord('holder'), w).not.toContain(w);

  // The guide quotes the screen's own words: a renamed section, mode or status fails here.
  for (const reader of ['admin', 'ph']) {
    const all = everyWord(reader);
    for (const k of ['listings', 'check', 'live']) expect(all, SECTION_WORDS[k]).toContain(`“${SECTION_WORDS[k]}”`);
    for (const mode of ['Preview (changes nothing)', 'Fix stock', 'Fix stock + SKUs']) expect(all, mode).toContain(`“${mode}”`);
    for (const view of ['Changed', 'Needs a person', 'Not changed', 'Errors', 'Every size']) expect(all, view).toContain(`“${view}”`);
    for (const k of SHEIN_AWAITING) expect(all, k).toContain(`“${SHEIN_ORDER_STATES[k][0]}”`);
    // The page's own rule (e2e/shein-page.spec.js): none of the old words.
    for (const re of [/dry[- ]?run/i, /re-?read/i, /snapshot/i, /\bwalk\b/i, /\bSPU\b/, /\bSKC\b/, /goodsId/i, /partialEdit/i, /cut-?over/i, /blocker/i, /seller[- ]sku/i, /webhook/i]) expect(all, String(re)).not.toMatch(re);
    // Which buttons write: the two fixes are said to change the live store, the preview to change nothing.
    expect(sheinHelpFor(reader).live_fix_chosen.why).toContain('delist');
    expect(sheinHelpFor(reader).live_fix_chosen.why).toContain('delete');
    expect(sheinHelpFor(reader).live_running_preview.why).toContain('It changes nothing on SHEIN or Shopify.');
    expect(sheinHelpFor(reader).live_error.steps.join(' ')).toContain('may have gone through');
  }
});

/* ------------------------------ the browser ------------------------------ */
const AT = '2026-12-28T15:00:00Z';
const LISTINGS = (by = {}) => ({
  ok: true, connected: true, configured: true, canWrite: true, isAdmin: true, total: 0, shopifyCounts: { active: 1, inactive: 0 }, products: [],
  summary: { all: 12, off: 0, activeJob: null, latestSnapshot: null, autoPrice: { on: false }, hooks: { on: true, at: AT }, brands: [],
    lastSnapshot: { finished_at: AT, counts: { products: 12, shopify_products: 12, shein_products: 8 } },
    byStatus: { synced: { products: 3, sizes: 20 }, not_on_shein: { products: 0, sizes: 0 }, out_of_date: { products: 0, sizes: 0 }, blocked: { products: 0, sizes: 0 }, error: { products: 0, sizes: 0 }, in_review: { products: 0, sizes: 0 }, ...by },
    topBlockers: [] },
});
const LIVE = (over = {}) => ({
  ok: true, connected: true, configured: true, worker: true, shopifyOrdersReady: true, shopifyOrders: [], shopifyStore: 'x', itemsTotal: 1,
  sync: { orders: 'on', push: 'on', shopifyOrders: 'on', polledAt: AT, since: AT, shopifyOrdersSince: AT }, unitCounts: { last24: 3, failing: 0 },
  units: [{ goods_id: 'g1', order_no: 'GSH1', order_time: AT, seller_sku: '100', title: 'E2E Guide Shoe', unit_status: 2, deducted_at: AT, due: true }],
  run: { id: 9, mode: 'dry', status: 'done', phase: 'Finished', started_at: AT, finished_at: AT, counts: { sizes: 4, products: 1 } },
  items: [{ id: 1, product_name: 'E2E Guide Shoe', spu: 'I0ABC', shein_size: 'US9', seller_sku: '100', shopify_size: '9', shopify_qty: 1, held: 0, before_qty: 2, target_qty: 1, reason: 'ok', result: 'changed', wrote: 'dry', action: 'Set stock' }],
  ...over,
});
const UNITS = [
  { goods_id: 'g1', order_no: 'GSHE2EGUIDE001', unit_status: 1, exchange_tag: 1, stock_mode: 3, seller_sku: '100', title: 'E2E Guide Shoe', order_time: AT, shopify_title: 'E2E Guide Shoe (DD1391-100)', style: 'DD1391-100', shopify_size: '9' },
  { goods_id: 'g2', order_no: 'GSHE2EGUIDE002', unit_status: 4, exchange_tag: 1, stock_mode: 3, seller_sku: '101', title: 'E2E Guide Shoe', order_time: AT, size_attr: 'US10' }];

// Every call the page makes. `s` holds what each one answers now (a test changes it between steps);
// a number is an HTTP error status. No write is ever passed on: POSTs land in `s.posted`.
async function mock(page, s = {}) {
  s.posted = [];
  const fail = (route, status) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ ok: false, error: status === 403 ? 'You do not have access to this feature.' : 'Server is down.' }) });
  const answer = (route, v) => (typeof v === 'number' ? fail(route, v) : route.fulfill({ json: v }));
  await page.route('**/api/shein/**', (route) => {
    const u = new URL(route.request().url());
    if (route.request().method() !== 'GET') {
      s.posted.push(route.request().postDataJSON());
      return answer(route, s.post ?? { ok: true });
    }
    if (u.pathname.endsWith('/shein/status')) return answer(route, s.status ?? { ok: true, configured: true, connected: true, connectedAt: AT, connectedBy: 'Alex' });
    if (u.pathname.endsWith('/shein/live')) return answer(route, s.live ?? LIVE());
    if (u.pathname.endsWith('/shein/links')) return answer(route, { ok: true, links: [] });
    if (u.pathname.endsWith('/shein/orders')) return answer(route, s.orders ?? { ok: true, sync: { orders: 'on', polledAt: AT }, units: UNITS });
    if (u.pathname.endsWith('/shein/listings')) return answer(route, u.searchParams.get('probe') === '1' ? { ok: true, probe: null, canWrite: true } : (s.listings ?? LISTINGS()));
    return route.fulfill({ json: { ok: true, jobs: [], box: { confirmed: false } } });
  });
  await page.route('**/api/shopify-listings/**', (route) => answer(route, s.variants ?? { ok: true, variants: [{ sku: '100', size: '9', qty: 1, status: 'ACTIVE', productTitle: 'E2E Guide Shoe', productId: 'p1' }] }));
  await page.route('**/api/shein-fix/**', (route) => route.fulfill({ json: { ok: true, model: 'test', matches: [] } }));
  await page.route('**/api/ebay-reprice/**', (route) => route.fulfill({ json: { ok: true, results: [] } }));
  return s;
}
const HEAD = ['SPU', 'SKC', 'SKU', 'Secondary Specification Value1', 'brand name', 'Default Product Name(en)', 'sellerSKU', 'Main Image', 'Current inventory', 'link'];
const exportFile = () => ({
  name: 'Export Products_2026-12-28 13_36_02.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  buffer: Buffer.from(buildXlsx({ sheetName: 'Product Information', columns: HEAD.map((label) => ({ label })), rows: [['spu1', 'skc1', 'I1', 'US8', 'Nike', 'E2E Guide Shoe', '100', '', '1', '']] })),
});
const panel = (page, k) => page.locator(`[data-section="${k}"]`);
const tab = (page, name) => page.getByRole('tablist', { name: 'SHEIN sections' }).getByRole('tab', { name, exact: true });

test('SHEIN Today: a part that was not read, work waiting, a sale still in Shopify; and no shell "?" on Shoes on SHEIN', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  const s = await mock(page, { listings: 500 });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/shein');
  const fab = page.getByTestId('page-guide');
  await expect(panel(page, 'today').locator('[data-unread]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'today_unread');
  s.listings = LISTINGS({ not_on_shein: { products: 2, sizes: 7 } });
  await panel(page, 'today').getByRole('button', { name: 'Try again' }).click();
  await expect(panel(page, 'today').locator('[data-today="not_on_shein"]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'today_todo');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('It sends nothing to SHEIN.');
  // "Every situation" lists this reader's texts only: PH without the privilege never reads about a switch.
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await expect(sheet).toContainText('SHEIN sales are not taken off Shopify.');
  await expect(sheet).not.toContainText('You are turning on');
  await page.keyboard.press('Escape');
  // The shell's guide is not shown on "Shoes on SHEIN": that section mounts its own.
  await tab(page, 'Shoes on SHEIN').click();
  await expect(page.locator('[data-testid="page-guide"][data-help^="today_"], [data-testid="page-guide"][data-help^="live_"]')).toHaveCount(0);
  s.live = LIVE({ unitCounts: { last24: 3, failing: 2 } });
  await page.goto('/ph/shein');
  await expect(panel(page, 'today').locator('[data-today="failing"]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'today_failing');
});

test('SHEIN Orders: a read that failed is not "no orders", and the "?" follows the ticks', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  const s = await mock(page, { orders: 500 });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/shein?section=orders');
  const fab = page.getByTestId('page-guide');
  const p = panel(page, 'orders');
  await expect(p.getByTestId('sho-load-failed')).toBeVisible();
  await expect(p).not.toContainText('No SHEIN orders recorded');
  await expect(p.getByTestId('sho-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'orders_load_error');
  s.orders = undefined;
  await p.getByRole('button', { name: /Try again/ }).click();
  await expect(p.locator('[data-order="GSHE2EGUIDE001"]')).toBeVisible();
  await expect(p.getByTestId('sho-error')).toHaveCount(0);   // the red message goes when a later read works
  await expect(fab).toHaveAttribute('data-help', 'orders_ready');
  await p.getByLabel('Pick order GSHE2EGUIDE001').check();
  await expect(fab).toHaveAttribute('data-help', 'orders_picked');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Nothing here changes an order.');
  await page.keyboard.press('Escape');
  await p.getByLabel('Search SHEIN orders').fill('zzzz');
  await expect(fab).toHaveAttribute('data-help', 'orders_no_match');
  // Another section: another text, and the open guide never stays over a screen that is gone.
  await p.getByLabel('Search SHEIN orders').fill('');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  await tab(page, 'Prices').click();
  await expect(fab).toHaveAttribute('data-help', 'price_start');
  expect(s.posted).toEqual([]);
});

test('SHEIN Fix problems: Shopify not read can be read again; the three tabs each have their text; nothing is written', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  const s = await mock(page, { variants: 500 });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/shein?section=check');
  const fab = page.getByTestId('page-guide');
  const p = panel(page, 'check');
  await expect(fab).toHaveAttribute('data-help', 'check_start');
  await page.getByLabel('SHEIN export file').setInputFiles(exportFile());
  await expect(p.getByTestId('chk-error')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'check_shopify_failed');
  // It used to be a dead end: the only way was to choose the file once more.
  s.variants = undefined;
  await p.getByRole('button', { name: '↻ Read Shopify again' }).click();
  await expect(p.locator('[data-guide="chk-tiles"]')).toBeVisible();
  await expect(p.getByTestId('chk-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'check_results');
  await p.getByRole('button', { name: 'Match sizes', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', /^match_(ready|none)$/);
  await p.locator('[data-guide="chk-match"] .seg-btn', { hasText: /^All/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'match_ready');
  await p.locator('.shm-head').first().click();
  await expect(fab).toHaveAttribute('data-help', 'match_open');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('“Should carry” is the box where you choose the right Shopify SKU.');
  await page.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Fix & download', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'fix_ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Neither button sends anything to SHEIN.');
  expect(s.posted).toEqual([]);
});

test('SHEIN Automatic sync (admin): a first read that failed, what the two fixes really do, an error that is not hidden', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  const s = await mock(page, { live: 500 });
  await loginAs(page, 'admin');
  await page.goto('/shein?section=live');
  const fab = page.getByTestId('page-guide');
  const p = panel(page, 'live');
  await expect(p.getByTestId('shv-load-failed')).toBeVisible();
  await expect(p.getByTestId('shv-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'live_load_error');
  s.live = LIVE({ sync: { orders: 'on', push: 'off', shopifyOrders: 'on', polledAt: AT, since: AT, shopifyOrdersSince: AT }, unitCounts: { last24: 3, failing: 2 } });
  await p.getByRole('button', { name: /Try again/ }).click();
  await expect(p.locator('[data-guide="shv-tiles"]')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'live_failing');
  // Retry is refused by the server. The red message is inside "Advanced", which was folded: it opens.
  s.post = 500;
  await expect(p.locator('[data-adv="liveadv"]')).not.toHaveAttribute('open', '');
  await p.getByRole('button', { name: 'Retry the failed ones' }).click();
  await expect(p.getByTestId('shv-error')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'live_error');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('A request to SHEIN or Shopify may still have gone through');
  await page.keyboard.press('Escape');
  expect(s.posted).toEqual([{ action: 'retry' }]);

  // With Shopify → SHEIN off, the tick its button asks for is on the screen even on "Preview".
  s.post = undefined; s.live = LIVE({ sync: { orders: 'on', push: 'off', shopifyOrders: 'on', polledAt: AT, since: AT, shopifyOrdersSince: AT } });
  await page.goto('/shein?section=live&liveadv=1');
  await expect(fab).toHaveAttribute('data-help', 'live_ready');
  await expect(p.getByRole('button', { name: 'Turn on Shopify → SHEIN' })).toBeDisabled();
  await p.getByLabel('4seller’s SHEIN sync is paused', { exact: false }).check();
  await expect(p.getByRole('button', { name: 'Turn on Shopify → SHEIN' })).toBeEnabled();
  // A mode that writes: the screen and the guide both say it also delists and deletes whole shoes.
  await expect(p.getByTestId('shv-mode-help')).not.toContainText('delists');
  await p.getByRole('button', { name: 'Fix stock', exact: true }).click();
  await expect(p.getByTestId('shv-mode-help')).toContainText('delists');
  await expect(p.getByTestId('shv-mode-help')).toContainText('is sent to SHEIN to delete; SHEIN can refuse.');
  await expect(fab).toHaveAttribute('data-help', 'live_fix_chosen');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('It writes nothing to SHEIN and nothing to Shopify.');
  await page.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Preview (changes nothing)', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'live_ready');
  await p.getByRole('button', { name: 'Turn off SHEIN sales → Shopify' }).waitFor();
  // The open question is what the person is doing.
  s.live = LIVE({ sync: { orders: 'off' } });
  await page.goto('/shein?section=live');
  await expect(fab).toHaveAttribute('data-help', 'live_sync_off');
  await p.getByRole('button', { name: 'Turn on SHEIN sales → Shopify…' }).click();
  await expect(fab).toHaveAttribute('data-help', 'live_turning_on');
  await p.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(fab).toHaveAttribute('data-help', 'live_sync_off');
  expect(s.posted).toEqual([{ action: 'retry' }]);
});

test('SHEIN Automatic sync: PH without the privilege, and a warehouse account holding it, read their own text', async ({ page, browser }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await mock(page, { live: LIVE({ unitCounts: { last24: 3, failing: 2 } }) });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/shein?section=live');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'live_failing');
  await expect(panel(page, 'live').getByRole('button', { name: 'Retry the failed ones' })).toHaveCount(0);
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  const sheet = page.getByRole('dialog', { name: 'Every situation' });
  await sheet.getByRole('button', { name: /Some SHEIN sales are still in Shopify’s stock/ }).click();
  await expect(sheet).toContainText('Your account has no button to try again.');
  await expect(sheet).not.toContainText('Retry the failed ones');
  await expect(sheet).not.toContainText('Connect SHEIN');

  // The warehouse account: the server answers 403 to its role, and its guide says who to ask.
  const ctx = await browser.newContext();
  const wh = await ctx.newPage();
  wh.on('pageerror', (err) => { throw err; });
  await mock(wh, { status: 403, live: 403, variants: 403 });
  const u = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
  await wh.addInitScript(([t, j]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', j); }, [signToken(u), JSON.stringify({ ...u, privileges: ['connect_integrations'] })]);
  await wh.goto('/shein?section=live');
  await expect(wh.locator('[data-connect-state="refused"]')).toBeVisible();
  const whFab = wh.getByTestId('page-guide');
  await expect(whFab).toHaveAttribute('data-help', 'holder_live');
  await wh.getByRole('tab', { name: 'Fix problems' }).click();
  await expect(whFab).toHaveAttribute('data-help', 'holder_check');
  await whFab.click();
  await wh.getByTestId('page-guide-all').click();
  const whSheet = wh.getByRole('dialog', { name: 'Every situation' });
  await expect(whSheet.getByRole('button')).toHaveCount(4);   // close, two texts, back
  await expect(whSheet).not.toContainText('Fix stock');
  await ctx.close();
});
