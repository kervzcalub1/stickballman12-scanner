// The "?" guide on the eBay page (docs/context/page-guide.md): the shell, Orders, Sales report
// and Coupons - and the fixes the scenario QA asked for. Pure rules first, then browser passes.
// EVERY eBay endpoint is answered here with page.route: no test reaches eBay.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { EBAY_HELP_ADMIN, EBAY_HELP_CONNECT, EBAY_HELP_PH, ebayHelpFor, ebayHelpKey, ebayTourFor } from '../src/lib/help/ebay.js';
import { SHIP_STATES } from '../src/lib/ebayOrders.js';
import pg from 'pg';
import { claimEbayPull, saveEbayPullState, getSetting } from '../api/_lib/db.js';
import { pullAlive, pullValue, PULL_STALE_MS } from '../src/lib/ebayPull.js';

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
const allText = (HELP, tour) => Object.entries(HELP).flatMap(([k, h]) => [h.title, h.why, ...h.steps, h.tip || '', ...tour(k).flatMap((x) => [x.hl, x.title, ...x.points])]).join('\n');

test('eBay guide: every text is a complete sentence, for each of the three readers', () => {
  for (const r of ['admin', 'connect', 'ph']) checkTexts(ebayHelpFor(r), ebayTourFor(r));
});

test('eBay guide: a reader never gets words about a button or a tab it does not have', () => {
  const ph = allText(EBAY_HELP_PH, ebayTourFor('ph'));
  const connect = allText(EBAY_HELP_CONNECT, ebayTourFor('connect'));
  const admin = allText(EBAY_HELP_ADMIN, ebayTourFor('admin'));
  // PH without "Connect integrations": no connect buttons, nothing about the server's keys.
  for (const w of ['“Disconnect”', 'Press “Connect eBay”', 'Press “Connect eBay again”', 'looks after the server', 'missing key']) expect(ph, w).not.toContain(w);
  expect(ph).toContain('Ask an admin');
  // Only an admin has the Sales report: nobody else gets its texts, its tab or its files.
  for (const txt of [ph, connect]) for (const w of ['“Sales report”', 'CSV', 'net to you', 'statement']) expect(txt, w).not.toContain(w);
  for (const H of [EBAY_HELP_PH, EBAY_HELP_CONNECT]) expect(Object.keys(H).filter((k) => k === 'sales' || k.startsWith('sales_'))).toEqual(['sales_admin_only']);
  expect(EBAY_HELP_ADMIN.sales_admin_only).toBeUndefined();
  expect(EBAY_HELP_ADMIN.sales).toBeTruthy();
  expect(admin).toContain('“Sales report”');
  expect(connect).toContain('Press “Connect eBay”');
  // Every key the rule can return exists for the reader it is returned to (see the next test).
  for (const H of [EBAY_HELP_ADMIN, EBAY_HELP_CONNECT, EBAY_HELP_PH]) expect(H.listings).toBeTruthy();
});

test('eBay guide: it says which buttons change eBay, and quotes the order statuses as the screen shows them', () => {
  const txt = allText(EBAY_HELP_ADMIN, ebayTourFor('admin'));
  for (const [label] of Object.values(SHIP_STATES)) expect(txt, label).toContain(`“${label}”`);
  // Reads only.
  expect(EBAY_HELP_PH.pulling.why).toContain('changes nothing on eBay');
  expect(EBAY_HELP_PH.orders_syncing.why).toContain('nothing on eBay changes');
  expect(EBAY_HELP_PH.orders_picked.steps.join(' ')).toContain('Nothing on eBay changes');
  // Changes the live account.
  expect(EBAY_HELP_PH.orphans_picked.why).toContain('changes the live eBay account');
  expect(EBAY_HELP_PH.coupon_form.steps.join(' ')).toContain('made on the live eBay account');
  expect(EBAY_HELP_PH.coupon_open.why).toContain('live eBay account');
});

test('eBay guide: the key follows the screen, in priority order', () => {
  const on = { reader: 'ph', loaded: true, configured: true, connected: true, tab: 'all', rows: 3, shown: 2 };
  expect(ebayHelpKey({})).toBe('page_loading');
  expect(ebayHelpKey({ loadError: true })).toBe('page_error');
  expect(ebayHelpKey({ ...on, configured: false, connected: false })).toBe('not_set_up');
  expect(ebayHelpKey({ ...on, connected: false, tab: 'orders', t: { tab: 'orders', loaded: true, orders: 2 } })).toBe('not_connected');
  expect(ebayHelpKey({ ...on, connected: false, error: true })).toBe('error');
  expect(ebayHelpKey({ ...on, loadError: true })).toBe('page_stale');
  expect(ebayHelpKey({ ...on, tab: 'nope' })).toBe('no_tab');
  // All listings.
  expect(ebayHelpKey({ ...on, rows: 0, shown: 0 })).toBe('no_listings');
  expect(ebayHelpKey({ ...on, rows: 0, shown: 0, running: true })).toBe('pulling');
  expect(ebayHelpKey({ ...on, rows: 0, tab: 'coupons' })).toBe('no_listings');
  expect(ebayHelpKey({ ...on, rows: 0, tab: 'reprice', pullFailed: true })).toBe('pull_failed');
  expect(ebayHelpKey({ ...on, pullFailed: true, running: true })).toBe('pull_failed');
  expect(ebayHelpKey({ ...on, running: true, shown: 0 })).toBe('pulling');
  expect(ebayHelpKey({ ...on, shown: 0, narrowed: true })).toBe('listings_none_match');
  expect(ebayHelpKey({ ...on, narrowed: true })).toBe('listings_narrowed');
  expect(ebayHelpKey(on)).toBe('listings');
  // Not in Shopify - end.
  const orph = (t) => ebayHelpKey({ ...on, tab: 'orphans', t: { tab: 'orphans', checked: true, n: 2, ...t } });
  expect(orph({ checked: false, picked: 1 })).toBe('orphans_unchecked');
  expect(orph({ running: true, picked: 2, done: false })).toBe('orphans_running');
  expect(orph({ done: true, bad: true, n: 0 })).toBe('orphans_failed');
  expect(orph({ done: true, n: 0 })).toBe('orphans_done');
  expect(orph({ n: 0 })).toBe('orphans_none');
  expect(orph({ picked: 1 })).toBe('orphans_picked');
  expect(orph({})).toBe('orphans');
  // Ended.
  expect(ebayHelpKey({ ...on, tab: 'ended', t: { tab: 'ended', error: true } })).toBe('ended_error');
  expect(ebayHelpKey({ ...on, tab: 'ended', t: {} })).toBe('ended_loading');
  expect(ebayHelpKey({ ...on, tab: 'ended', t: { tab: 'ended', loaded: true, n: 0 } })).toBe('ended_none');
  expect(ebayHelpKey({ ...on, tab: 'ended', t: { tab: 'ended', loaded: true, n: 4 } })).toBe('ended');
  // Orders.
  const ord = (t) => ebayHelpKey({ ...on, tab: 'orders', t: { tab: 'orders', loaded: true, canOrders: true, orders: 5, shown: 5, ...t } });
  expect(ebayHelpKey({ ...on, tab: 'orders', t: {} })).toBe('orders_loading');
  expect(ord({ loaded: false, error: true })).toBe('orders_load_error');
  expect(ord({ canOrders: false, error: true })).toBe('orders_permission');
  expect(ord({ error: true, picked: 2, late: 1 })).toBe('orders_error');
  expect(ord({ picked: 2, running: true, late: 1 })).toBe('orders_picked');
  expect(ord({ running: true, never: false, late: 1 })).toBe('orders_syncing');
  expect(ord({ never: true, orders: 0, shown: 0 })).toBe('orders_never');
  expect(ord({ syncFailed: true, late: 1 })).toBe('orders_sync_failed');
  expect(ord({ orders: 0, shown: 0 })).toBe('orders_empty');
  expect(ord({ shown: 0, late: 1 })).toBe('orders_none_match');
  expect(ord({ late: 1, today: 2, deliveryLate: 3 })).toBe('orders_late');
  expect(ord({ today: 2, deliveryLate: 3 })).toBe('orders_today');
  expect(ord({ deliveryLate: 3 })).toBe('orders_delivery_late');
  expect(ord({})).toBe('orders');
  // Sales report: an admin's.
  const sal = (t, reader = 'admin') => ebayHelpKey({ ...on, reader, tab: 'sales', t: { tab: 'sales', valid: true, hasData: true, canFinances: true, ...t } });
  expect(sal({}, 'ph')).toBe('sales_admin_only');
  expect(sal({}, 'connect')).toBe('sales_admin_only');
  expect(ebayHelpKey({ ...on, reader: 'admin', tab: 'sales', t: {} })).toBe('sales_loading');
  expect(sal({ backfilling: true, error: true })).toBe('sales_backfilling');
  expect(sal({ valid: false, hasData: false })).toBe('sales_period');
  expect(sal({ error: true, hasData: false })).toBe('sales_error');
  expect(sal({ hasData: false, loading: true })).toBe('sales_loading');
  expect(sal({ canFinances: false, gap: true })).toBe('sales_permission');
  expect(sal({ gap: true, moneyError: true })).toBe('sales_gap');
  expect(sal({ moneyError: true, empty: true })).toBe('sales_money_error');
  expect(sal({ empty: true })).toBe('sales_empty');
  expect(sal({})).toBe('sales');
  // Coupons: the open form is what the person is doing, so it wins over a refused step.
  const cou = (t, extra = {}) => ebayHelpKey({ ...on, tab: 'coupons', ...extra, t: { tab: 'coupons', loaded: true, live: 2, ...t } });
  expect(cou({ form: true, formError: true }, { error: true })).toBe('coupon_form_error');
  expect(cou({ form: true })).toBe('coupon_form');
  expect(ebayHelpKey({ ...on, tab: 'coupons', t: {} })).toBe('coupons_loading');
  expect(cou({ loaded: false, error: true })).toBe('coupons_load_error');
  expect(cou({ error: true, needsReconnect: true })).toBe('coupons_error');
  expect(cou({ needsReconnect: true, live: 0 })).toBe('coupons_permission');
  expect(cou({ unread: true, live: 0 })).toBe('coupons_unread');
  expect(cou({ open: true })).toBe('coupon_open');
  expect(cou({ live: 0 })).toBe('coupons_none');
  expect(cou({})).toBe('coupons');
  // The facts of another tab are never read (the shell drops them; a stale object changes nothing here).
  expect(ebayHelpKey({ ...on, tab: 'all', t: { tab: 'orders', late: 3 } })).toBe('listings');
});

// ---- one pull at a time ----
test('eBay pull: running = the state says so AND its last sign of life is younger than the stale window', () => {
  const now = Date.parse('2026-12-28T20:00:00.000Z');
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  expect(pullAlive(null, now)).toBe(false);
  expect(pullAlive({ state: 'done', at: ago(1) }, now)).toBe(false);
  expect(pullAlive({ state: 'running', at: ago(1), startedAt: ago(50) }, now)).toBe(true);    // slow, but its heartbeat is fresh
  expect(pullAlive({ state: 'running', at: ago(16), startedAt: ago(50) }, now)).toBe(false);  // silent past the window
  expect(pullAlive({ state: 'running', startedAt: ago(5) }, now)).toBe(true);                 // saved before `at` existed
  expect(pullAlive({ state: 'running', startedAt: ago(16) }, now)).toBe(false);
  expect(pullAlive({ state: 'running', at: 'yesterday' }, now)).toBe(false);                  // damaged: frees the pull
  expect(pullAlive({ state: 'running', at: new Date(now + 3600_000).toISOString() }, now)).toBe(false);   // a broken clock
  // What is saved starts with the state and the sign of life: the claim reads them as text.
  expect(pullValue({ by: 'x', startedAt: ago(2), state: 'running', page: 1 }, now)).toMatch(/^\{"state":"running","at":"2026-12-28T20:00:00\.000Z","by":"x"/);
});

test('eBay pull: the claim is atomic - the first start wins, the second loses, a silent pull is taken over', async () => {
  // Its OWN key: the real pull state ('ebay_pull') is never touched, and no pull is started.
  const KEY = 'e2e_ebay_pull_claim';
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const wipe = () => pool.query('DELETE FROM app_settings WHERE key = $1', [KEY]);
  try {
    await wipe();
    const now = Date.parse('2026-12-28T20:00:00.000Z');
    const at = (ms) => new Date(ms).toISOString();
    const state = (startedAt, ms) => pullValue({ state: 'running', startedAt, by: 'e2e', page: 0 }, ms);
    // Two starts at the same moment: exactly one owns the pull.
    const both = await Promise.all([claimEbayPull(KEY, state(at(now), now), 'e2e A', PULL_STALE_MS, now), claimEbayPull(KEY, state(at(now + 1), now), 'e2e B', PULL_STALE_MS, now)]);
    expect(both.filter(Boolean).length).toBe(1);
    const owner = JSON.parse(await getSetting(KEY)).startedAt;
    // A start 10 minutes later loses: the pull is alive.
    expect(await claimEbayPull(KEY, state(at(now + 600_000), now + 600_000), 'e2e C', PULL_STALE_MS, now + 600_000)).toBe(false);
    // 20 minutes in it would be stale by its start time - but its heartbeat kept it alive.
    expect(await saveEbayPullState(KEY, state(owner, now + 19 * 60_000), owner, 'e2e')).toBe(true);
    expect(await claimEbayPull(KEY, state(at(now + 20 * 60_000), now + 20 * 60_000), 'e2e C', PULL_STALE_MS, now + 20 * 60_000)).toBe(false);
    expect(JSON.parse(await getSetting(KEY)).startedAt).toBe(owner);
    // Silent past the window: the next start takes it over...
    const late = now + 19 * 60_000 + PULL_STALE_MS + 1000;
    expect(await claimEbayPull(KEY, state(at(late), late), 'e2e D', PULL_STALE_MS, late)).toBe(true);
    // ...and the old pull can no longer write over its successor.
    expect(await saveEbayPullState(KEY, state(owner, late + 1000), owner, 'e2e')).toBe(false);
    expect(JSON.parse(await getSetting(KEY)).startedAt).toBe(at(late));
    // A finished pull, an old-format running one that is stale, and a damaged value are all free to claim.
    for (const [saved, wins] of [
      [JSON.stringify({ state: 'done', at: at(late), startedAt: at(late) }), true],
      [JSON.stringify({ by: 'old', startedAt: at(late - 5 * 60_000), state: 'running', page: 2 }), false],   // before `at` existed: its start time counts
      [JSON.stringify({ by: 'old', startedAt: at(late - 16 * 60_000), state: 'running', page: 2 }), true],
      ['{"state":"running","at":"not a time"', true],
    ]) {
      await pool.query('UPDATE app_settings SET value = $2 WHERE key = $1', [KEY, saved]);
      expect(await claimEbayPull(KEY, state(at(late + 5), late), 'e2e E', PULL_STALE_MS, late), saved).toBe(wins);
    }
  } finally { await wipe(); await pool.end(); }
});

// ---- browser ----
const STATUS = { ok: true, configured: true, missing: [], secrets: true, sandbox: false, connected: true, canMarket: true, canOrders: true, canFinances: true, user: 'stickballman12',
  connectedBy: 'Kervy', connectedAt: '2026-10-10T15:00:00Z', refreshExpiresAt: '2028-04-10T15:00:00Z',
  pull: { state: 'done', by: 'Kervy', finishedAt: '2026-12-28T16:00:00Z', listings: 2, rows: 3, removed: 0, inventoryItems: 0, orphans: 0 } };
const ROWS = [
  { item_id: '1', variation_key: 'a', title: 'Nike Dunk Low (DD1391-100)', style: 'DD1391-100', item_sku: '10077487', sku: '10077481', size: '10', price: '125.00', qty_available: 3, qty_sold: 1, watch_count: 4, image_url: 'https://i.ebayimg.com/x.jpg', in_shopify: true },
  { item_id: '1', variation_key: 'b', title: 'Nike Dunk Low (DD1391-100)', style: 'DD1391-100', item_sku: '10077487', sku: '10077482', size: '10.5', price: '130.00', qty_available: 0, qty_sold: 0, watch_count: 4, image_url: 'https://i.ebayimg.com/x.jpg', in_shopify: true },
  { item_id: '2', variation_key: '', title: 'Mystery Shoe', style: null, item_sku: '10101157', sku: '10101157', size: null, price: '99.00', qty_available: 0, qty_sold: 2, watch_count: null, image_url: 'https://i.ebayimg.com/y.jpg', in_shopify: true },
];
const fail = (r) => r.fulfill({ status: 500, json: { ok: false, error: 'Server is down.' } });
// Nothing in these tests may reach eBay or the real /api/ebay endpoints.
async function base(page, { status = STATUS, rows = ROWS } = {}) {
  await page.route('**/api/ebay/**', (r) => r.fulfill({ status: 500, json: { ok: false, error: 'Not stubbed in this test.' } }));
  await page.route('**/api/ebay-sync/**', (r) => r.fulfill({ status: 500, json: { ok: false, error: 'Not stubbed in this test.' } }));
  await page.route('**/api/ebay/status', (r) => r.fulfill({ json: status }));
  await page.route('**/api/ebay/pull', (r) => r.fulfill({ json: { ok: true, rows } }));
  await page.route('https://i.ebayimg.com/**', (r) => r.fulfill({ status: 404 }));
  await page.route('https://*.ebay.com/**', (r) => r.fulfill({ status: 404 }));
}

test('eBay page: a failed first read says so with a way to read again; then the "?" follows the listings', async ({ page }) => {
  test.slow();   // the first page of a run compiles the app
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await base(page);
  await page.unroute('**/api/ebay/status');
  await page.route('**/api/ebay/status', fail);
  await page.goto('/ph/ebay-listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ebay-load-failed')).toContainText('The eBay page was not loaded');
  await expect(page.getByTestId('ebay-loading')).toHaveCount(0);   // it used to say "Loading…" for ever
  await expect(fab).toHaveAttribute('data-help', 'page_error');
  await page.unroute('**/api/ebay/status');
  await page.route('**/api/ebay/status', (r) => r.fulfill({ json: STATUS }));
  await page.getByTestId('ebay-load-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('tr.ebl-row')).toHaveCount(2);
  await expect(page.getByTestId('ebay-load-failed')).toHaveCount(0);   // the red message goes when a read succeeds
  await expect(fab).toHaveAttribute('data-help', 'listings');
  // The tour lights real parts of the screen, and PH is not told about a Disconnect button.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('One line is one eBay listing.');
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.getByTestId('page-guide-all').click();
  await expect(page.getByRole('dialog', { name: 'Every situation' })).toContainText('The sales report is for admins.');
  await expect(page.getByRole('dialog', { name: 'Every situation' })).not.toContainText('This is the eBay statement for the period.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Out of stock on eBay/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'listings_narrowed');
  await page.getByLabel('Search eBay listings').fill('no such shoe');
  await expect(fab).toHaveAttribute('data-help', 'listings_none_match');
  // The Ended tab: a read that fails is not "Nothing ended from here yet".
  await page.route('**/api/ebay/end', fail);
  await page.getByRole('button', { name: 'Ended', exact: true }).click();
  await expect(page.getByTestId('ebay-ended-failed')).toBeVisible();
  await expect(page.getByTestId('ebay-ended-none')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ended_error');
  await page.unroute('**/api/ebay/end');
  await page.route('**/api/ebay/end', (r) => r.fulfill({ json: { ok: true, ends: [] } }));
  await page.getByTestId('ebay-ended-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'ended_none');
  // Nothing checked against Shopify makes the orphans tab say so.
  await page.getByRole('button', { name: /Not in Shopify/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'orphans_none');
});

test('eBay page: the reader decides the words - not connected, a pull that died, and no second "?" on Reprice and Sync', async ({ page }) => {
  test.slow();   // the first page of a run compiles the app
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await base(page, { status: { ...STATUS, connected: false, user: null, pull: null }, rows: [] });
  await page.goto('/ph/ebay-listings?tab=coupons');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'not_connected');
  // Not connected: the Coupons tab is not drawn (it used to say a permission was missing).
  await expect(page.getByText('Coupons need one more eBay permission')).toHaveCount(0);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('You do not have that button.');
  await page.keyboard.press('Escape');

  // Connected, and the saved pull still says "running" but the SERVER says it is not alive
  // (its process died): the button is not held off, and the page says the pull stopped.
  await page.unroute('**/api/ebay/status');
  await page.route('**/api/ebay/status', (r) => r.fulfill({ json: { ...STATUS, pull: { state: 'running', alive: false, page: 2, pages: 9, startedAt: new Date(Date.now() - 40 * 60_000).toISOString() } } }));
  await page.unroute('**/api/ebay/pull');
  await page.route('**/api/ebay/pull', (r) => r.fulfill({ json: { ok: true, rows: ROWS } }));
  await page.goto('/ph/ebay-listings');
  await expect(page.getByRole('button', { name: '↻ Pull listings from eBay' })).toBeEnabled();
  await expect(page.getByTestId('ebay-pull-died')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'listings');
  // Reprice and Sync mount their own guide, so the shell's "?" is not drawn there.
  await page.locator('[data-guide="ebay-tabs"]').getByRole('button', { name: 'Reprice', exact: true }).click();
  await expect(page.locator('[data-testid="page-guide"][data-help="listings"]')).toHaveCount(0);
  await page.locator('[data-guide="ebay-tabs"]').getByRole('button', { name: /^All listings/ }).click();
  await expect(fab).toHaveAttribute('data-help', 'listings');
});

test('Not in Shopify - end: leaving the tab stops the run after the request in flight, and the result is still there on return', async ({ page }) => {
  test.slow();
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const r = (item) => ({ item_id: item, variation_key: 'a', title: `Shoe ${item}`, sku: `S${item}`, size: '9', price: '100', qty_available: 1, qty_sold: 0, in_shopify: false, shopify_verdict: 'deleted', image_url: null });
  let rows = [r('111'), r('222'), r('333')];
  await base(page, { status: { ...STATUS, pull: { ...STATUS.pull, orphans: 3 } } });
  await page.unroute('**/api/ebay/pull');
  await page.route('**/api/ebay/pull', (x) => x.fulfill({ json: { ok: true, rows } }));
  const ends = []; let release;
  const held = new Promise((res) => { release = res; });
  await page.route('**/api/ebay/end', async (x) => {
    if (x.request().method() === 'GET') return x.fulfill({ json: { ok: true, ends: [] } });
    const b = x.request().postDataJSON(); ends.push(b.itemIds[0]);
    await held;   // the first End request stays in flight until the test lets it go
    rows = rows.filter((row) => row.item_id !== b.itemIds[0]);
    return x.fulfill({ json: { ok: true, results: [{ itemId: b.itemIds[0], ok: true }] } });
  });
  await page.goto('/ph/ebay-listings?tab=orphans');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.ebl-orphan')).toHaveCount(3);
  await page.getByLabel('Select all').check();
  await expect(fab).toHaveAttribute('data-help', 'orphans_picked');
  await page.getByRole('button', { name: 'End 3 on eBay' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'End 3 on eBay' }).click();
  await expect.poll(() => ends.length).toBe(1);
  await expect(fab).toHaveAttribute('data-help', 'orphans_running');
  // Leave the tab while the first request is in flight, then let it finish.
  await page.locator('[data-guide="ebay-tabs"]').getByRole('button', { name: /^All listings/ }).click();
  release();
  await page.waitForTimeout(1500);
  expect(ends).toEqual(['111']);   // no further End request was started
  // Back on the tab: the result of what was ended is still readable, and the two others are still listed.
  await page.locator('[data-guide="ebay-tabs"]').getByRole('button', { name: /Not in Shopify/ }).click();
  await expect(page.getByTestId('ebay-end-left')).toHaveText('The run stopped when you left this tab: 1 ended, 2 not sent.');
  await expect(page.locator('.ebl-orphan')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'orphans_done');
  expect(ends).toEqual(['111']);
});

const ORDER = { order_id: '12-34567-89012', created_at: '2026-12-27T15:00:00.000Z', buyer: 'sneakerfan99', status: 'NOT_STARTED', cancel_state: 'NONE_REQUESTED',
  total_cents: 17250, fulfillments: [], lines: [{ line_item_id: 'L1', item_id: '1', title: 'Nike Dunk Low Panda', sku: '10077481', size: '10', qty: 1, image_url: null }] };
const orders = (list, sync = { state: 'done', lastOrdersAt: '2026-12-28T12:00:00Z', finishedAt: '2026-12-28T12:00:00Z', by: 'auto' }) => ({ ok: true, orders: list, canOrders: true, connected: true, sync });

test('eBay Orders: a failed read says so; late orders turn the "?" red; ticking and a dialog are followed', async ({ page }) => {
  test.slow();   // the first page of a run compiles the app
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await base(page);
  await page.route('**/api/ebay/orders**', fail);
  await page.goto('/ph/ebay-listings?tab=orders');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ebo-load-failed')).toBeVisible();
  await expect(page.getByTestId('ebo-loading')).toHaveCount(0);   // it used to say "Loading…" for ever
  await expect(fab).toHaveAttribute('data-help', 'orders_load_error');
  // Synced before, and no order in the period: it no longer says "load them from eBay".
  await page.unroute('**/api/ebay/orders**');
  await page.route('**/api/ebay/orders**', (r) => r.fulfill({ json: orders([]) }));
  await page.getByTestId('ebo-load-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByTestId('ebo-empty')).toHaveText('No order was placed in this period, and none is waiting to ship.');
  await expect(page.getByTestId('ebo-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'orders_empty');
  // One late order, one shipped.
  const now = Date.now();
  const list = [{ ...ORDER, order_id: 'LATE-1', ship_by: new Date(now - 86400_000).toISOString() },
    { ...ORDER, order_id: 'SHIP-2', status: 'FULFILLED', ship_by: new Date(now - 3 * 86400_000).toISOString(), deliver_by: new Date(now + 3 * 86400_000).toISOString(),
      fulfillments: [{ id: 'F1', number: '1Z999AA10123456784', carrier: 'UPS', shipped_at: new Date(now - 4 * 86400_000).toISOString() }] }];
  await page.unroute('**/api/ebay/orders**');
  await page.route('**/api/ebay/orders**', (r) => r.fulfill({ json: orders(list) }));
  await page.getByLabel('Orders from').selectOption('7');
  await expect(page.locator('.ebo-table tbody tr')).toHaveCount(2);
  await expect(fab).toHaveAttribute('data-help', 'orders_late');
  await expect(fab).toHaveClass(/rcn-help-fab--stop/);
  await page.getByLabel('Search eBay orders').fill('zzzz');
  await expect(fab).toHaveAttribute('data-help', 'orders_none_match');
  await page.getByLabel('Search eBay orders').fill('');
  await page.getByLabel('Pick order LATE-1').check();
  await expect(fab).toHaveAttribute('data-help', 'orders_picked');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This makes the pick list of the ticked orders.');
  await page.keyboard.press('Escape');
  // The slip settings form is a dialog of the page: the key does not change for it.
  await page.route('**/api/ebay/packing-slips', (r) => r.fulfill({ json: { ok: true, damaged: false, version: 'v1',
    settings: { storeName: 'Store', storeUrl: 'store.example', shipFrom: 'Somewhere', coupon: { on: true, headline: 'Extra $10 off', code: 'SBM10', qrUrl: '', link: '', note: '' } } } }));
  await page.getByRole('button', { name: 'Coupon & slip settings' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'orders_picked');
});

test('eBay Sales report (admin): the numbers of another period are never shown under the period that is picked', async ({ page }) => {
  test.slow();   // the first page of a run compiles the app
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  await base(page);
  let down = false;
  await page.route('**/api/ebay/sales-report**', (r) => (down ? fail(r) : r.fulfill({ json: { ok: true, canFinances: true,
    orders: [{ ...ORDER, lines: ORDER.lines }],
    transactions: [{ transaction_id: 'T1', transaction_type: 'SALE', transaction_date: '2026-01-15T15:00:00Z', booking_entry: 'CREDIT', amount_cents: 14060, fee_cents: 2140, fee_basis_cents: 16200, order_id: ORDER.order_id, line_fees: [] }],
    coverage: { from: '2025-01-01T05:00:00.000Z', lastSync: '2026-12-28T12:00:00Z' }, ebaySummary: null } })));
  await page.goto('/ebay?tab=sales');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.er-stat').filter({ hasText: 'net to you' })).toContainText('$140.60');
  await expect(fab).toHaveAttribute('data-help', 'sales');
  // The next period fails: the year-to-date totals and their CSV buttons must go, not stay under "Last month".
  down = true;
  await page.getByLabel('Period').selectOption('last_month');
  await expect(page.getByTestId('ebs-error')).toContainText('Server is down.');
  await expect(page.locator('.er-stat')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Statement — every transaction/ })).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'sales_error');
  down = false;
  await page.getByTestId('ebs-error').getByRole('button', { name: /Try again/ }).click();
  await expect(page.locator('.er-stat').filter({ hasText: 'net to you' })).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'sales');
  // A period with no last day shows no report.
  await page.getByLabel('Period').selectOption('custom');
  await page.getByLabel('To', { exact: true }).fill('');
  await expect(fab).toHaveAttribute('data-help', 'sales_period');
  await expect(page.locator('.er-stat')).toHaveCount(0);
});

test('eBay Sales report: an account that only connects integrations is told it is for admins', async ({ page }) => {
  test.slow();   // the first page of a run compiles the app
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.addInitScript(() => { sessionStorage.setItem('sb_user', JSON.stringify({ username: 'e2e_ph', name: 'E2E PH', role: 'ph_team', privileges: ['connect_integrations'] })); });
  await base(page);
  await page.route('**/api/ebay/sales-report**', (r) => r.fulfill({ status: 403, json: { ok: false, error: 'Admins only.' } }));
  await page.goto('/ph/ebay-listings?tab=sales');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ebs-admin-only')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'sales_admin_only');
  // This reader has the connect buttons.
  await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
  await page.locator('[data-guide="ebay-tabs"]').getByRole('button', { name: /^All listings/ }).click();
  await fab.click();
  await page.getByTestId('page-guide-next').click(); await page.getByTestId('page-guide-next').click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('“Disconnect”');
});

const COUPON = { promotionId: '9001', name: 'Fall sale', couponCode: 'SBMFALL26', promotionStatus: 'RUNNING', startDate: '2026-12-01T05:00:00Z', endDate: '2027-01-01T04:59:59Z',
  listingIds: ['1'], discountRules: [{ discountBenefit: { amountOffItem: { value: '10.0', currency: 'USD' } }, discountSpecification: { minQuantity: 1 } }],
  couponConfiguration: { couponCode: 'SBMFALL26', couponType: 'PRIVATE_SINGLE_SELLER_COUPON', maxCouponRedemptionPerUser: 1 } };

test('eBay Coupons: unread coupons are not "none"; the form is followed, Cancel asks, and a made coupon is named', async ({ page }) => {
  test.slow();   // the first page of a run compiles the app
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await base(page);
  // eBay refused the read, and it is not a missing permission: the card says so.
  let answer = { ok: true, coupons: null, log: [], canMarket: true, error: 'eBay 500: try later', needsReconnect: false };
  const created = [];
  await page.route('**/api/ebay/coupons', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: answer });
    created.push(r.request().postDataJSON());
    return created.length === 1 ? r.fulfill({ status: 502, json: { ok: false, error: 'eBay: the coupon code is already used.' } }) : r.fulfill({ json: { ok: true, promotionId: '9002' } });
  });
  await page.goto('/ph/ebay-listings?tab=coupons');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('ebc-unread')).toContainText('eBay 500: try later');
  await expect(fab).toHaveAttribute('data-help', 'coupons_unread');
  answer = { ok: true, coupons: [COUPON], log: [], canMarket: true };
  await page.getByRole('button', { name: '↻ Refresh' }).click();
  await expect(page.locator('.ebc-card')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'coupons');
  await page.locator('.ebc-head').click();
  await expect(fab).toHaveAttribute('data-help', 'coupon_open');
  // Pause opens a dialog of the page: an open guide closes for it, and the key stays.
  await page.locator('.ebc-actions').getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('dialog')).toContainText('Pause coupon SBMFALL26?');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(created).toEqual([]);   // nothing was sent to eBay

  await page.getByRole('button', { name: '＋ New coupon' }).click();
  await expect(fab).toHaveAttribute('data-help', 'coupon_form');
  await page.getByLabel('Coupon code').fill('SBM-TEST-01');
  await page.getByLabel('Add Mystery Shoe').check();
  // Cancel asks first once a listing is ticked. "No" keeps the form.
  const asked = [];
  page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await page.locator('.ebc-submit').getByRole('button', { name: 'Cancel' }).click();
  expect(asked[0]).toContain('No coupon is made');
  await expect(page.getByLabel('Coupon code')).toHaveValue('SBM-TEST-01');
  // eBay refuses the first try: the form stays, with its red line and its own text.
  await page.getByRole('button', { name: /^Create coupon/ }).click();
  await expect(page.getByTestId('ebc-form-error')).toContainText('already used');
  await expect(fab).toHaveAttribute('data-help', 'coupon_form_error');
  await page.getByLabel('Coupon code').fill('SBM-TEST-02');
  await page.getByRole('button', { name: /^Create coupon/ }).click();
  await expect(page.getByTestId('ebc-notice')).toContainText('Coupon SBM-TEST-02 was made on eBay.');
  expect(created[1]).toMatchObject({ action: 'create', coupon: { code: 'SBM-TEST-02', listingIds: ['2'] } });
  // The coupon that was opened before is still open under the yellow line.
  await expect(fab).toHaveAttribute('data-help', 'coupon_open');
});
