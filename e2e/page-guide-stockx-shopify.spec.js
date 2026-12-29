// The "?" guide on StockX Listings and Shopify Listings (docs/context/page-guide.md), and the
// fixes the scenario QA asked for. Pure rules first, then a browser pass on each page.
//
// BOTH PAGES CHANGE PRICES ON LIVE ACCOUNTS. Every endpoint they call is answered here with
// `page.route`, so no test reaches StockX or Shopify (the test server also runs with
// STOCKX_REPRICE_WORKER=off, playwright.config.js).
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv, loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { runStockxDaily } from '../api/_lib/stockx-daily-worker.js';
import { claimStockxPull, putStockxPullIf } from '../api/_lib/db.js';
import { STOCKX_LISTINGS_HELP, STOCKX_LISTINGS_ADMIN_HELP, stockxListingsHelpKey, stockxListingsTour, stockxListingsAdminTour } from '../src/lib/help/stockxListings.js';
import { SHOPIFY_LISTINGS_HELP, shopifyListingsHelpKey, shopifyListingsTour } from '../src/lib/help/shopifyListings.js';
import { RULES, pullRunning, PULL_STALE_MS, PULL_HEARTBEAT_MS } from '../src/lib/stockxReprice.js';
import { STATUSES, emptyDrafts, draftSuggested, savePayloads, groupProducts } from '../src/lib/shopifyListings.js';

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
const everyText = (HELP, tour) => JSON.stringify(HELP) + Object.keys(HELP).map((k) => JSON.stringify(tour(k))).join('');

test('StockX Listings guide: the key follows the screen, in priority order', () => {
  const k = stockxListingsHelpKey;
  const list = { loaded: true, pulled: true, rows: 9, shown: 4, changesOnly: true };
  expect(k({})).toBe('loading');
  expect(k({ loadErr: true })).toBe('load_error');
  // What the admin is doing wins over everything the list says.
  expect(k({ ...list, rules: true, err: true, pulling: true })).toBe('rules');
  expect(k({ ...list, err: true, loadErr: true, pulling: true, picked: true })).toBe('error');
  expect(k({ ...list, loadErr: true, pulling: true })).toBe('stale');
  expect(k({ ...list, configured: false, pulling: true })).toBe('not_set_up');
  expect(k({ ...list, pulling: true, picked: true, sending: true })).toBe('pulling');
  expect(k({ ...list, picked: true, sending: true, pullFailed: true })).toBe('picked');
  expect(k({ ...list, sending: true, pullFailed: true })).toBe('sending');
  expect(k({ ...list, pullFailed: true, pullStopped: true, rows: 0 })).toBe('pull_failed');
  expect(k({ ...list, pullStopped: true, rows: 0 })).toBe('pull_stopped');
  // The exact reason the list is empty.
  expect(k({ loaded: true, rows: 0 })).toBe('never_pulled');
  expect(k({ loaded: true, rows: 0, pulled: true })).toBe('no_listings');
  expect(k({ ...list, shown: 0, q: true, stateOnly: 'no_cost' })).toBe('empty_search');
  expect(k({ ...list, shown: 0 })).toBe('nothing_drops');
  expect(k({ ...list, shown: 0, otherFilters: true })).toBe('empty_filters');
  expect(k({ ...list, shown: 0, lockedOnly: true })).toBe('empty_filters');
  expect(k({ ...list, shown: 0, changesOnly: false })).toBe('empty_filters');
  // The view that is set, then things to notice, then the ordinary state.
  expect(k({ ...list, stateOnly: 'no_cost', lockedOnly: true, dailyFailed: true })).toBe('look');
  expect(k({ ...list, stateOnly: 'below_floor', dailyFailed: true })).toBe('floor');
  expect(k({ ...list, lockedOnly: true, toLook: true })).toBe('locked');
  expect(k({ ...list, dailyFailed: true, toLook: true })).toBe('daily_failed');
  expect(k({ ...list, toLook: true })).toBe('to_look');
  expect(k(list)).toBe('ready');
});

test('Shopify Listings guide: the key follows the screen, in priority order', () => {
  const k = shopifyListingsHelpKey;
  const list = { loaded: true, variants: 40, shown: 6 };
  expect(k({ loading: true })).toBe('loading');
  expect(k({})).toBe('load_error');
  // A save, and what it left behind, win over everything else.
  expect(k({ ...list, saving: true, dirty: true, saved: true, saveFailed: true })).toBe('saving');
  expect(k({ ...list, saved: true, saveFailed: true, saveCode: 'denied', dirty: true })).toBe('save_refused');
  expect(k({ ...list, saved: true, saveFailed: true, saveCode: 'unauthorized' })).toBe('save_refused');
  expect(k({ ...list, saved: true, saveFailed: true, dirty: true, error: true })).toBe('save_failed');
  expect(k({ ...list, saved: true, dirty: true, error: true, pricing: true })).toBe('editing');
  expect(k({ ...list, error: true, truncated: true, pricing: true })).toBe('error');
  expect(k({ ...list, pricing: true, truncated: true, marketFailed: true })).toBe('pricing');
  expect(k({ ...list, truncated: true, marketFailed: true, shown: 0 })).toBe('cut');
  expect(k({ ...list, marketFailed: true, checkFailed: true, saved: true })).toBe('market_failed');
  expect(k({ ...list, checkFailed: true, saved: true })).toBe('check_failed');
  expect(k({ ...list, saved: true, open: true })).toBe('saved');
  expect(k({ loaded: true, variants: 0, shown: 0, q: true })).toBe('none');
  expect(k({ ...list, shown: 0, q: true, changesOnly: true })).toBe('empty_search');
  expect(k({ ...list, shown: 0, changesOnly: true })).toBe('empty_off_market');
  expect(k({ ...list, shown: 0 })).toBe('empty');
  expect(k({ ...list, open: true, live: true })).toBe('open');
  expect(k({ ...list, live: true })).toBe('first_read');
  expect(k(list)).toBe('ready');
});

test('both guides: complete sentences, the page’s own labels, and no admin button in the PH texts', () => {
  checkTexts(STOCKX_LISTINGS_HELP, stockxListingsTour);
  checkTexts(STOCKX_LISTINGS_ADMIN_HELP, stockxListingsAdminTour);
  checkTexts(SHOPIFY_LISTINGS_HELP, shopifyListingsTour);
  // The guide quotes the page's own labels: a renamed rule or status fails here.
  const sx = everyText(STOCKX_LISTINGS_HELP, stockxListingsTour);
  for (const [, label] of RULES) expect(sx, label).toContain(`“${label}”`);
  const sh = everyText(SHOPIFY_LISTINGS_HELP, shopifyListingsTour);
  for (const [, label] of STATUSES) expect(sh, label).toContain(`“${label}”`);
  // "Every situation" lists every key of the object it is given: the PH page (no buttons on
  // the daily card) must not be able to open a text that tells it to press one.
  expect(Object.keys(STOCKX_LISTINGS_HELP)).not.toContain('rules');
  for (const word of ['“Turn it on”', '“Turn it off”', '“Rules…”', '“Run today’s update now”', '“Save the rules”']) {
    expect(sx, word).not.toContain(word);
    expect(everyText(STOCKX_LISTINGS_ADMIN_HELP, stockxListingsAdminTour), word).toContain(word);
  }
  // Neither guide states a markup, a floor or a cut as a number: those are boxes on the screen.
  // (The fee, the hour and the 20,000 / 300 / 100 list sizes are not prices.)
  for (const all of [sx, sh]) expect(all).not.toMatch(/\d+ ?%/);
  expect(sx.replace(/\$X/g, '')).not.toMatch(/\$\d/);
  expect(sh).not.toMatch(/\$\d/);
});

test('Shopify Listings: a price staged at one markup and saved at another goes as a typed price', () => {
  const V = [{ variantId: 'gid://shopify/ProductVariant/1', productId: 'gid://shopify/Product/1', productTitle: 'Guide Shoe (GD1000-001)', status: 'ACTIVE', sku: '1', size: '9', price: '120.00', compareAt: null, qty: 1, style: 'GD1000-001' }];
  const cache = { 'GD1000-001|9': { status: 'ok', valueCents: 8600 } };
  const byId = new Map(V.map((x) => [x.variantId, x]));
  const prods = new Map(groupProducts(V).map((p) => [p.productId, p]));
  const { drafts } = draftSuggested(emptyDrafts(), V, cache, 1200);
  // Same markup: the audit may say "market".
  expect(savePayloads(drafts, byId, prods, 1200)[0].variants[0]).toMatchObject({ price: '96', source: 'market', marketCents: 8600 });
  // The box was changed after staging: $96 is no longer market + markup, and the server refuses
  // a "market" price that does not add up (with every other change of that call).
  expect(savePayloads(drafts, byId, prods, 1500)[0].variants[0]).toMatchObject({ price: '96', source: 'manual', marketCents: null });
  expect(savePayloads(drafts, byId, prods, null)[0].variants[0]).toMatchObject({ source: 'manual', marketCents: null });
});

// ---- One pull at a time, and the switch read again before queueing (Codex QA) -------------------
test('a pull is "running" while it gives signs of life, however long ago it started (pure)', () => {
  const now = Date.parse('2026-12-28T15:00:00Z');
  const ago = (ms) => new Date(now - ms).toISOString();
  // Started 40 minutes ago (a real pull has taken that long), last write a moment ago: RUNNING.
  expect(pullRunning({ state: 'running', startedAt: ago(40 * 60_000), at: ago(20_000) }, now)).toBe(true);
  // Silent for the whole window: it died with the server, whenever it started.
  expect(pullRunning({ state: 'running', startedAt: ago(12 * 60_000), at: ago(PULL_STALE_MS) }, now)).toBe(false);
  expect(pullRunning({ state: 'running', startedAt: ago(40 * 60_000), at: ago(PULL_STALE_MS - 1000) }, now)).toBe(true);
  // A state saved before the heartbeat existed has only its start; one with no time at all is not running.
  expect(pullRunning({ state: 'running', startedAt: ago(60_000) }, now)).toBe(true);
  expect(pullRunning({ state: 'running', startedAt: ago(PULL_STALE_MS + 1) }, now)).toBe(false);
  expect(pullRunning({ state: 'running' }, now)).toBe(false);
  expect(pullRunning({ state: 'done', at: ago(1000) }, now)).toBe(false);
  expect(pullRunning(null, now)).toBe(false);
  // The heartbeat comes many times inside the window, so one slow write is not a dead pull.
  expect(PULL_STALE_MS).toBeGreaterThanOrEqual(5 * PULL_HEARTBEAT_MS);
});

test('the server refuses a second pull while the first gives signs of life (no pull is started here)', async ({ request }) => {
  loadEnv();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const PH = { Authorization: `Bearer ${signToken({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' })}` };
  const before = (await pool.query(`SELECT value, updated_by FROM app_settings WHERE key = 'stockx_pull'`)).rows[0] || null;
  const set = (o) => pool.query(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('stockx_pull', $1, 'e2e', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(o)]);
  try {
    // A pull that started 40 minutes ago and wrote its progress a moment ago. Under the old rule
    // ("started more than 30 minutes ago") a second pull could start on top of it.
    await set({ state: 'running', phase: 'market', by: 'E2E Other', startedAt: new Date(Date.now() - 40 * 60_000).toISOString(), at: new Date().toISOString(), done: 1500, of: 1700 });
    const refused = await request.post('/api/stockx/listings', { headers: PH, data: { pull: true } });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).error).toContain('E2E Other is pulling from StockX right now.');
    expect((await (await request.get('/api/stockx/listings', { headers: PH })).json()).pullRunning).toBe(true);
    // The same pull, silent for the whole window (a restart killed it): the server says it is not
    // running, which is what lets a new one start. (No POST here: that would start a real pull.)
    await set({ state: 'running', phase: 'market', by: 'E2E Other', startedAt: new Date(Date.now() - 12 * 60_000).toISOString(), at: new Date(Date.now() - PULL_STALE_MS - 5000).toISOString(), done: 20, of: 1700 });
    const read = await (await request.get('/api/stockx/listings', { headers: PH })).json();
    expect(read.pull.state).toBe('running');
    expect(read.pullRunning).toBe(false);
  } finally {
    if (before) await pool.query(`UPDATE app_settings SET value = $1, updated_by = $2 WHERE key = 'stockx_pull'`, [before.value, before.updated_by]);
    else await pool.query(`DELETE FROM app_settings WHERE key = 'stockx_pull'`);
    await pool.end();
  }
});

test('starting a pull is ONE atomic claim: the first wins, the second loses, a silent one is replaced (no pull is started)', async () => {
  loadEnv();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  // A key of its own: the real 'stockx_pull' state is never touched, and no pull runs.
  const KEY = `stockx_pull_e2e_${Date.now()}`;
  const read = async () => JSON.parse((await pool.query('SELECT value FROM app_settings WHERE key = $1', [KEY])).rows[0].value);
  const state = (by, at) => ({ by, startedAt: at, state: 'running', phase: 'listings', page: 0, listings: 0, at });
  const t0 = Date.parse('2026-12-28T15:00:00.000Z');
  const iso = (ms) => new Date(t0 + ms).toISOString();
  try {
    // Two claims in a row (the page's button and the daily run): the first wins, the second loses.
    expect(await claimStockxPull(KEY, state('First', iso(0)), PULL_STALE_MS, 'First', t0)).toBe(true);
    expect(await claimStockxPull(KEY, state('Second', iso(1000)), PULL_STALE_MS, 'Second', t0 + 1000)).toBe(false);
    expect((await read()).by).toBe('First');
    // Two at the very same moment: exactly one wins.
    await pool.query('DELETE FROM app_settings WHERE key = $1', [KEY]);
    const both = await Promise.all(['A', 'B'].map((n) => claimStockxPull(KEY, state(n, iso(0)), PULL_STALE_MS, n, t0)));
    expect(both.filter(Boolean)).toHaveLength(1);
    // The owner's progress keeps it alive 40 minutes after it STARTED: still refused.
    const owner = (await read()).by;
    expect(await putStockxPullIf(KEY, iso(0), { ...state(owner, iso(0)), phase: 'market', at: iso(40 * 60_000) }, owner)).toBe(true);
    expect(await claimStockxPull(KEY, state('Late', iso(40 * 60_000 + 5000)), PULL_STALE_MS, 'Late', t0 + 40 * 60_000 + 5000)).toBe(false);
    // Silent past the window (a restart killed it): the claim wins…
    const later = t0 + 40 * 60_000 + PULL_STALE_MS + 1000;
    expect(await claimStockxPull(KEY, state('New', iso(later - t0)), PULL_STALE_MS, 'New', later)).toBe(true);
    // …and the old pull, should it wake up, can no longer write over the new one.
    expect(await putStockxPullIf(KEY, iso(0), { ...state(owner, iso(0)), state: 'done' }, owner)).toBe(false);
    expect(await read()).toMatchObject({ by: 'New', state: 'running' });
    // A finished pull, a damaged time and a time in the future all free it.
    expect(await putStockxPullIf(KEY, iso(later - t0), { ...state('New', iso(later - t0)), state: 'done' }, 'New')).toBe(true);
    expect(await claimStockxPull(KEY, state('C', iso(later - t0 + 1)), PULL_STALE_MS, 'C', later + 1)).toBe(true);
    await pool.query('UPDATE app_settings SET value = $2 WHERE key = $1', [KEY, JSON.stringify({ state: 'running', startedAt: 'yesterday' })]);
    expect(await claimStockxPull(KEY, state('D', iso(0)), PULL_STALE_MS, 'D', t0)).toBe(true);
    await pool.query('UPDATE app_settings SET value = $2 WHERE key = $1', [KEY, JSON.stringify(state('Future', iso(24 * 3600_000)))]);
    expect(pullRunning(state('Future', iso(24 * 3600_000)), t0)).toBe(false);
    expect(await claimStockxPull(KEY, state('E', iso(0)), PULL_STALE_MS, 'E', t0)).toBe(true);
  } finally {
    await pool.query('DELETE FROM app_settings WHERE key = $1', [KEY]);
    await pool.end();
  }
});

test('the daily run does not count a pull that is already running as a failed try', async () => {
  const saved = [];
  const r = await runStockxDaily('E2E', { getDay: async () => null, saveDay: async (day, o) => { saved.push(o); }, readAuto: async () => ({ on: true, rule: 'standard', offset: 0, minProfit: 5, maxCutNoCost: 30, hour: 6 }),
    pull: async () => ({ ok: false, busy: true, error: 'A pull from StockX is already running.' }), record: async () => { throw new Error('must not record'); }, queue: async () => { throw new Error('must not queue'); }, alert: async () => { throw new Error('must not alert'); } });
  expect(r).toMatchObject({ ok: false, busy: true });
  // Nothing on today's row: today still has no run, so the next tick tries again.
  expect(saved).toHaveLength(0);
});

test('the daily run reads the switch again before queueing: turned off during the market read, it queues nothing', async () => {
  const run = async (switchAfterPull) => {
    const saved = []; const queued = []; let reads = 0;
    const settings = (on) => ({ on, rule: 'standard', offset: 0, minProfit: 5, maxCutNoCost: 30, hour: 6 });
    const r = await runStockxDaily('E2E', {
      getDay: async () => null, saveDay: async (day, o) => { saved.push(o); },
      readAuto: async () => settings(reads++ === 0 ? true : switchAfterPull),
      pull: async () => ({ ok: true, listings: 1, sizes: 1, ended: 0, marketFailed: 0 }),     // never StockX
      record: async () => ({ rows: [{ listing_id: 'x' }], stats: { active: 1, over: 1, overUsd: 1, ready: 1, readyUsd: 1 } }),
      queue: async (rows) => { queued.push(rows); return { at: 'now', by: 'E2E', queued: rows.length, planned: rows.length, cutUsd: 1 }; },
      alert: async () => {},
    });
    return { r, saved, queued, reads };
  };
  // ON at the start, turned OFF while the market was read: nothing is queued, and the day says so.
  const off = await run(false);
  expect(off.reads).toBe(2);
  expect(off.queued).toHaveLength(0);
  expect(off.r.auto).toMatchObject({ off: true, turnedOff: true });
  expect(off.saved.at(-1).auto).toMatchObject({ off: true, turnedOff: true });
  // Still ON right before queueing: it queues.
  const on = await run(true);
  expect(on.queued).toHaveLength(1);
  expect(on.r.auto).toMatchObject({ queued: 1 });
  expect(on.r.auto.off).toBeUndefined();
});

// ---- StockX Listings ---------------------------------------------------------------------------
const SX = (n, over = {}) => ({ listing_id: `e2e-guide-${n}`, variant_id: `e2e-guide-v${n}`, product_id: 'e2e-guide-p', product_name: 'E2E Guide Runner', style_id: 'GD1000-001', size: String(7 + n),
  amount: 170, standard_lowest: 48, direct_lowest: 170, flex_lowest: null, highest_bid: 40, cost: 30, cost_source: 'stock', locked: false, presell: false, big_cut_ok: false, min_price: null,
  sx_created_at: '2026-11-01T12:00:00Z', ended_at: null, last_status: null, ...over });
const PULL_DONE = { state: 'done', by: 'E2E PH', startedAt: '2026-12-29T14:00:00Z', finishedAt: '2026-12-29T14:15:00Z', listings: 3, sizes: 3, ended: 0, marketFailed: 0 };
const DAILY = { ok: true, settings: { on: false, rule: 'standard', offset: 0, minProfit: 5, maxCutNoCost: 30, hour: 6 }, days: [], today: '2026-12-29', running: false, enabledHere: false };
const listings = (rows, pull = PULL_DONE, queue = { queued: 0, sent: 0, done_24h: 0, failed_24h: 0 }) => json({ ok: true, rows, pull, queue, configured: true });

async function stockxRoutes(page, state) {
  await page.route('**/api/stockx/listings', (route) => route.fulfill(state.listings()));
  await page.route('**/api/stockx/daily', (route) => (route.request().method() === 'POST' ? route.fulfill(state.dailyPost()) : route.fulfill(json(DAILY))));
  await page.route('**/api/stockx/reprice', (route) => {
    if (route.request().method() === 'GET') return route.fulfill(state.log());
    state.sent.push(route.request().postDataJSON());
    return route.fulfill(state.reprice());
  });
  await page.route('**/api/stockx/lock', (route) => route.fulfill(json({ ok: true, count: 1 })));
}

test('StockX Listings: a list that fails says so with a way to read again, and the "?" follows the screen', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const rows = [SX(1), SX(2, { cost: null, cost_source: null }), SX(3, { amount: 48 })];
  const state = { sent: [], listings: () => json({ ok: false, error: 'Could not load the StockX listings.' }, 500), dailyPost: () => json({ ok: true, count: 1 }),
    log: () => json({ ok: false, error: 'Could not queue the price changes.' }, 500), reprice: () => json({ ok: true, queued: 0, skipped: [{ listingId: 'e2e-guide-1', state: 'kept', why: 'Already at or under it' }] }) };
  await stockxRoutes(page, state);
  await page.goto('/ph/stockx-listings');
  const fab = page.getByTestId('page-guide');
  // It used to say "Loading…" for ever.
  await expect(page.getByTestId('sx-load-failed')).toBeVisible();
  await expect(page.getByTestId('sx-loading')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  state.listings = () => listings(rows);
  await page.getByTestId('sx-load-failed').getByRole('button', { name: /Try again/ }).click();
  // #1 would drop; #2 has no cost and a big cut, so it waits for a person; #3 is already there.
  await expect(page.locator('.sx-row')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'to_look');
  // The PH page has no button on the daily card, and its guide names none.
  await expect(page.getByRole('button', { name: 'Rules…' })).toHaveCount(0);
  await fab.click();
  await page.getByTestId('page-guide-all').click();
  await expect(page.locator('.rcn-help-row')).toHaveCount(Object.keys(STOCKX_LISTINGS_HELP).length);
  await expect(page.locator('.rcn-help-list')).not.toContainText('rules of the daily update');
  await page.keyboard.press('Escape');

  await page.getByLabel('Which listings').selectOption('no_cost');
  await expect(fab).toHaveAttribute('data-help', 'look');
  await page.getByLabel('Which listings').selectOption('');
  await page.getByLabel('Search StockX listings').fill('zzzz');
  await expect(page.getByTestId('sx-empty')).toHaveText('Nothing matches.');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await page.getByLabel('Search StockX listings').fill('');

  // Picking is what the person is doing; the question of the Reprice button closes the guide.
  await page.getByLabel(/Select all 1 that would drop/).check();
  await expect(fab).toHaveAttribute('data-help', 'picked');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This is where a reprice is sent from.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reprice 1 on StockX' }).click();
  await page.getByRole('button', { name: 'Reprice 1', exact: true }).click();
  // The server queued nothing: the page must not say that prices are on their way.
  await expect(page.getByTestId('sx-note')).toContainText('No price change was queued, so nothing goes to StockX.');
  await expect(page.getByTestId('sx-note')).toContainText('1 skipped (Already at or under it)');
  // The browser sent WHICH listings and which rule, never a price.
  expect(state.sent).toHaveLength(1);
  expect(state.sent[0].listingIds).toEqual(['e2e-guide-1']);
  expect(JSON.stringify(state.sent[0])).not.toContain('"price"');

  // A reprice the server refuses: the red message is not wiped by the next read of the list.
  state.reprice = () => json({ ok: false, error: 'Could not queue the price changes.' }, 500);
  await page.getByLabel(/Select all 1 that would drop/).check();
  await page.getByRole('button', { name: 'Reprice 1 on StockX' }).click();
  await page.getByRole('button', { name: 'Reprice 1', exact: true }).click();
  await expect(page.getByTestId('sx-error')).toContainText('Could not queue the price changes.');
  await expect(fab).toHaveAttribute('data-help', 'error');

  // The record of price changes: a failed read is not "Loading…" for ever either.
  await page.getByRole('button', { name: /Price changes sent from here/ }).click();
  await expect(page.getByTestId('sx-log-failed')).toBeVisible();
  state.log = () => json({ ok: true, edits: [], queue: {} });
  await page.getByTestId('sx-log-failed').getByRole('button', { name: /Try again/ }).click();
  await expect(page.getByText('Nothing repriced from here yet.')).toBeVisible();
  await expect(page.getByTestId('sx-error')).toBeVisible();
});

test('StockX Listings: a pull that died does not say "Pulling…" for ever, and a running one has its own text', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  // "running", and the server says it has been silent too long (`pullRunning: false`).
  const running = (pullRunning, startedAt) => json({ ok: true, rows: [SX(1)], pullRunning, queue: { queued: 0, sent: 0, done_24h: 0, failed_24h: 0 }, configured: true,
    pull: { state: 'running', phase: 'market', by: 'E2E PH', startedAt, at: startedAt, done: 20, of: 300, listings: 300 } });
  const state = { sent: [], listings: () => running(false, new Date(Date.now() - 12 * 60_000).toISOString()),
    dailyPost: () => json({ ok: true }), log: () => json({ ok: true, edits: [] }), reprice: () => json({ ok: true, queued: 0, skipped: [] }) };
  await stockxRoutes(page, state);
  await page.goto('/ph/stockx-listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('sx-pull-stopped')).toBeVisible();
  await expect(page.getByRole('button', { name: '↻ Pull listings + market from StockX' })).toBeEnabled();
  await expect(fab).toHaveAttribute('data-help', 'pull_stopped');
  // A pull that started 40 minutes ago and is still alive is RUNNING: the button stays off
  // (it used to come back on after 30 minutes, on top of the running pull).
  state.listings = () => running(true, new Date(Date.now() - 40 * 60_000).toISOString());
  await page.reload();
  await expect(page.getByRole('button', { name: 'Pulling…' })).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'pulling');
  // Changes on their way.
  state.listings = () => listings([SX(1, { last_status: 'queued', last_amount: 48 })], PULL_DONE, { queued: 1, sent: 0, done_24h: 0, failed_24h: 0 });
  await page.reload();
  await expect(page.getByTestId('sx-queue')).toContainText('1 waiting');
  await expect(fab).toHaveAttribute('data-help', 'sending');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These are the price changes on their way.');
});

test('StockX Listings: the admin page has the daily card’s buttons, and rules that were refused stay open', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  const state = { sent: [], listings: () => listings([SX(1)]), dailyPost: () => json({ ok: false, error: 'Could not reach the daily update.' }, 500),
    log: () => json({ ok: true, edits: [] }), reprice: () => json({ ok: true, queued: 0, skipped: [] }) };
  await stockxRoutes(page, state);
  await page.goto('/stockx-listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.sx-row')).toHaveCount(1);
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await page.getByTestId('page-guide-next').click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These buttons control the daily update.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Rules…' }).click();
  await expect(fab).toHaveAttribute('data-help', 'rules');
  await page.getByLabel('Daily update: minimum profit').fill('9');
  await page.getByRole('button', { name: 'Save the rules' }).click();
  await expect(page.getByTestId('sx-error')).toContainText('Could not reach the daily update.');
  // The typed number is not thrown away with the refusal.
  await expect(page.getByLabel('Daily update: minimum profit')).toHaveValue('9');
  await expect(fab).toHaveAttribute('data-help', 'rules');
  await page.getByRole('button', { name: 'Rules…' }).click();
  await expect(fab).toHaveAttribute('data-help', 'error');
});

// ---- Shopify Listings --------------------------------------------------------------------------
const v = (id, pid, title, style, size, price, qty = 1) => ({ variantId: `gid://shopify/ProductVariant/${id}`, productId: `gid://shopify/Product/${pid}`, productTitle: title,
  status: 'ACTIVE', handle: 'h', image: null, sku: `E2E-${id}`, size, price, compareAt: null, qty, style });
const stored = (variants, market, extra = {}) => json({ ok: true, source: 'stored', variants, adminStore: 'e2e-guide-store', truncated: false,
  check: { state: 'done', at: '2026-12-29T14:00:00Z' }, marketPass: null, market, ...extra });

test('Shopify Listings: the "?" follows the screen, and a save never says Saved for a change that was not made', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  const VARIANTS = [v(9101, 91, 'E2E Guide Runner (GD1000-001)', 'GD1000-001', '9', '120.00'), v(9102, 91, 'E2E Guide Runner (GD1000-001)', 'GD1000-001', '10', '80.00')];
  const MARKET = ['9', '10'].map((size) => ({ sku: 'GD1000-001', size, status: 'ok', valueCents: 8600 }));
  let variants = () => json({ ok: false, error: 'Could not reach Shopify (timeout).' }, 502);
  const saves = [];
  await page.route('**/api/shopify-listings/variants', (route) => route.fulfill(variants()));
  await page.route('**/api/shopify-listings/history', (route) => route.fulfill(json({ ok: true, rows: [] })));
  await page.route('**/api/ebay-reprice/prices', (route) => route.fulfill(json({ ok: true, results: [] })));
  await page.route('**/api/shopify-listings/save', (route) => {
    const body = route.request().postDataJSON();
    saves.push(body);
    return route.fulfill(json({ ok: true, products: [], variants: body.variants.map((x, i) => (i === 0
      ? { variantId: x.variantId, status: 'updated', price: x.price, compareAt: null }
      : { variantId: x.variantId, status: 'missing', error: 'No longer in Shopify.' })) }));
  });
  await page.goto('/ph/shopify-listings');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('sl-list-state')).toHaveText('Couldn’t load the listings.');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  variants = () => stored(VARIANTS, MARKET);
  await page.getByRole('button', { name: '↻ Reload' }).click();
  await expect(page.locator('.sl-product')).toHaveCount(1);
  await expect(page.getByTestId('sl-error')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'ready');

  await page.getByLabel('Search listings').fill('zzzz');
  await expect(page.getByTestId('sl-empty')).toHaveText('No listings match.');
  await expect(fab).toHaveAttribute('data-help', 'empty_search');
  await page.getByLabel('Search listings').fill('');

  await page.locator('.sl-row-main').click();
  await expect(fab).toHaveAttribute('data-help', 'open');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These are the product’s title and status.');
  await page.keyboard.press('Escape');

  // Staging the suggested prices writes nothing: they are drafts.
  await page.getByRole('button', { name: 'Use suggested for 2 sizes' }).click();
  await expect(fab).toHaveAttribute('data-help', 'editing');
  expect(saves).toHaveLength(0);
  // The markup box is changed AFTER staging: the staged $96 goes as a typed price, not as a
  // "market" price the server would refuse (with every other change of the call).
  await page.getByLabel('Markup percent').fill('15');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This bar holds the changes that are not saved yet.');
  // The save question closes the guide.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Review & save' }).click();
  await page.getByRole('button', { name: 'Save 2', exact: true }).click();
  await expect(page.getByTestId('sl-saved')).toContainText('Some changes did not go through');
  await expect(page.getByTestId('sl-saved')).toContainText('1 updated');
  await expect(page.getByTestId('sl-saved')).toContainText('1 not changed — no longer in Shopify');
  await expect(page.getByText('✓ Saved to Shopify')).toHaveCount(0);
  await expect(fab).toHaveAttribute('data-help', 'save_failed');
  expect(saves).toHaveLength(1);
  expect(saves[0].markupPctH).toBe(1500);
  expect(saves[0].variants.map((x) => [x.price, x.source, x.marketCents])).toEqual([['96', 'manual', null], ['96', 'manual', null]]);
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(fab).toHaveAttribute('data-help', 'open');
});

test('Shopify Listings: when Shopify refuses, the edits that were never sent stay in the bar', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  // 120 sizes = two save calls (100 + 20). Shopify refuses the first; the second is never sent.
  const VARIANTS = Array.from({ length: 120 }, (_, i) => v(9200 + i, 92, 'E2E Guide Big (GD2000-002)', 'GD2000-002', String(i + 1), '120.00'));
  const MARKET = VARIANTS.map((x) => ({ sku: 'GD2000-002', size: x.size, status: 'ok', valueCents: 8600 }));
  let calls = 0;
  await page.route('**/api/shopify-listings/variants', (route) => route.fulfill(stored(VARIANTS, MARKET, { truncated: true })));
  await page.route('**/api/shopify-listings/history', (route) => route.fulfill(json({ ok: true, rows: [] })));
  await page.route('**/api/ebay-reprice/prices', (route) => route.fulfill(json({ ok: true, results: [] })));
  await page.route('**/api/shopify-listings/save', (route) => { calls++; return route.fulfill(json({ ok: false, code: 'denied', error: 'Shopify refused the price change: the app needs the write_products scope.' }, 502)); });
  await page.goto('/ph/shopify-listings');
  const fab = page.getByTestId('page-guide');
  // A list Shopify cut short says so.
  await expect(page.getByTestId('sl-truncated')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'cut');
  await page.getByRole('button', { name: 'Use suggested for 120 sizes' }).click();
  await expect(page.locator('.sl-savebar')).toContainText('120 changes');
  await page.getByRole('button', { name: 'Review & save' }).click();
  await page.getByRole('button', { name: 'Save 120', exact: true }).click();
  await expect(page.getByTestId('sl-saved')).toContainText('100 failed');
  await expect(page.getByTestId('sl-saved')).toContainText('20 not sent');
  expect(calls).toBe(1);
  // All 120 edits are still there (the 20 that were never sent used to vanish without a word).
  await expect(page.locator('.sl-savebar')).toContainText('120 changes');
  await expect(fab).toHaveAttribute('data-help', 'save_refused');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This box says what Shopify took.');
});
