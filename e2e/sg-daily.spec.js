// Stadium Goods Check (docs/context/sg-daily.md) — the endpoints and who may use them.
// Seeds its own orders, sizes and stock counts under a made-up style code, and removes them.
// Nothing here calls Shopify or Telegram: the read is from our own tables, and the test never
// saves a chat id or sends a file.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { routeShopifyWebhook } from '../api/shopify/webhook.js';
import { logShopifyStock } from '../api/_lib/db.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const as = (role) => ({ Authorization: `Bearer ${signToken({ uid: role === 'admin' ? 'admin' : `e2e-${role}`, username: `e2e-${role}`, name: `E2E ${role}`, role })}` });
const STYLE = `E2ESG${stamp}`;
const SKU = `e2e-sg-sku-${stamp}`;
const id = (n) => `e2e-sg-${stamp}-${n}`;
// 2026-11-10 (EST = UTC−5): rivals in the afternoon of the 9th, the Stadium Goods orders overnight.
const order = (n, platform, name, at, size, more = {}) => q(`
  INSERT INTO shopify_order_index (shopify_order_id, name, channel, platform, numbers, number_texts, numbers_canon, lines, ordered_at, cancelled_at)
  VALUES ($1, $2, $3, $4, $5, $5, $5, $6::jsonb, $7, $8)`,
[id(n), name, platform === 'sg' ? 'My Store: SGAPP' : 'x', platform, more.numbers || [], JSON.stringify([{ style: STYLE, size, name: 'E2E SG Runner', title: `E2E SG Runner (${STYLE})` }]), at, more.cancelled || null]);

test.beforeAll(async () => {
  await q(`INSERT INTO shopify_listing_variants (variant_id, product_title, status, sku, size, qty, style) VALUES
    ($1, 'E2E SG Runner', 'ACTIVE', $2, '10.5', 2, $4), ($3, 'E2E SG Runner', 'ACTIVE', $5, '9', 0, $4)`, [id('v1'), SKU, id('v2'), STYLE, `${SKU}-9`]);
  await order(1, 'alias', `#G1${stamp}`, '2026-11-09T20:00:00Z', '10.5');
  await order(2, 'stockx', `06-E2E${stamp}`, '2026-11-09T21:00:00Z', '10.5');
  await order(3, 'alias', `#G3${stamp}`, '2026-11-09T21:30:00Z', '10.5', { cancelled: '2026-11-09T22:00:00Z' });
  await order(4, 'sg', `#S4${stamp}`, '2026-11-10T07:49:00Z', '10.5', { numbers: [`CK${stamp}4`] });     // Shopify went to −1 right after it
  await order(5, 'sg', `#S5${stamp}`, '2026-11-10T08:10:00Z', '9');                                        // at zero, a rival before it, no count logged
  await order(6, 'alias', `#G6${stamp}`, '2026-11-10T01:00:00Z', '9');
  await order(7, 'sg', `#S7${stamp}`, '2026-11-10T09:00:00Z', '12');                                       // nobody else sold a 12
  await order(8, 'sg', `#S8${stamp}`, '2026-11-12T09:00:00Z', '10.5');                                     // outside the window
  await q(`INSERT INTO shopify_stock_log (sku, inventory_item_id, available, at) VALUES ($1, 'e2e', -1, '2026-11-10T07:49:30Z'), ($1, 'e2e', 2, '2026-11-10T07:55:00Z')`, [SKU]);
  // A second live listing of the size 9, whose last count (1) is a MONTH old and still stands; the first listing went to −1 after order #S5… at another time, so the size 9 stays a check, not a hold.
  await q(`INSERT INTO shopify_listing_variants (variant_id, product_title, status, sku, size, qty, style) VALUES ($1, 'E2E SG Runner', 'ACTIVE', $2, '13', 0, $3), ($4, 'E2E SG Runner', 'ACTIVE', $5, '13', 1, $3)`, [id('v3'), `${SKU}-13a`, STYLE, id('v4'), `${SKU}-13b`]);
  await order(9, 'sg', `#S9${stamp}`, '2026-11-10T10:00:00Z', '13');
  await q(`INSERT INTO shopify_stock_log (sku, inventory_item_id, location_id, available, at) VALUES ($1, 'e2e', 'L', 1, '2026-10-05T10:00:00Z'), ($1, 'e2e', 'L', 0, '2026-10-06T10:00:00Z'), ($2, 'e2e', 'L', 2, '2026-10-07T10:00:00Z'), ($1, 'e2e', 'L', -1, '2026-11-10T10:00:20Z')`, [`${SKU}-13a`, `${SKU}-13b`]);
});
test.afterAll(async () => {
  await q(`DELETE FROM shopify_order_index WHERE shopify_order_id LIKE $1`, [`e2e-sg-${stamp}-%`]);
  await q(`DELETE FROM shopify_listing_variants WHERE variant_id LIKE $1`, [`e2e-sg-${stamp}-%`]);
  await q(`DELETE FROM shopify_stock_log WHERE sku LIKE $1`, [`${SKU}%`]);
  await pool.end();
});

const WINDOW = 'from=2026-11-09T15:00&to=2026-11-10T08:00';   // EST: Nov 9, 3 PM → Nov 10, 8 AM
const mine = (rows) => rows.filter((r) => r.style === STYLE);

test('the checklist: a hold, a check by hand and an OK, each with its reason and the other platforms’ orders', async ({ request }) => {
  const r = await request.get(`/api/sg-daily?${WINDOW}`, { headers: as('ph_team') });
  expect(r.status()).toBe(200);
  const body = await r.json();
  expect(body.from).toBe('2026-11-09T20:00:00.000Z'); expect(body.to).toBe('2026-11-10T13:00:00.000Z');
  const rows = mine(body.rows);
  expect(rows.map((x) => [x.order, x.verdict])).toEqual([[`#S4${stamp}`, 'hold'], [`#S5${stamp}`, 'check'], [`#S7${stamp}`, 'ok'], [`#S9${stamp}`, 'ok']]);   // the order of Nov 12 is not in it
  // Size 13: listing a went to −1, but listing b has stood at 2 since October — the size is at 1, so no hold.
  expect(rows[3]).toMatchObject({ after: 1, now: 1 });
  expect(rows[0]).toMatchObject({ number: `CK${stamp}4`, size: '10.5', after: -1, now: 2, others: 2, othersBefore: 2, othersText: '1 GOAT, 1 StockX', onShopify: true });   // the cancelled GOAT order is not counted
  expect(rows[0].why).toContain('went to -1 when this order came in');
  expect(rows[1]).toMatchObject({ after: null, now: 0, others: 1, othersBefore: 1 });
  expect(rows[2]).toMatchObject({ onShopify: false, now: null, others: 0 });
  expect(body.matches.filter((m) => m.sgOrder === `#S4${stamp}`).map((m) => [m.platform, m.before])).toEqual([['alias', true], ['stockx', true]]);
  expect(body.logSince).toBeTruthy();
  // Not an admin: no settings in the answer.
  expect(body.canEdit).toBe(false); expect(body.settings).toBeUndefined();
});

test('a count is saved with its shoe and size, so a size deleted from Shopify afterwards is still judged', async ({ request }) => {
  // Size 14: listed when the first count arrives, deleted from Shopify before the count that goes below zero.
  const sku = `${SKU}-14`;
  await q(`INSERT INTO shopify_listing_variants (variant_id, product_title, status, sku, size, qty, style) VALUES ($1, 'E2E SG Runner', 'ACTIVE', $2, '14', 1, $3)`, [id('v5'), sku, STYLE]);
  await logShopifyStock(sku, 'e2e', 1, { locationId: 'L', at: '2026-11-09T12:00:00Z' });
  await q(`DELETE FROM shopify_listing_variants WHERE variant_id = $1`, [id('v5')]);                // the size is deleted
  await logShopifyStock(sku, 'e2e', -1, { locationId: 'L', at: '2026-11-10T11:00:20Z' });           // its shoe + size come from the earlier row
  expect(await q(`SELECT style_key, size, available FROM shopify_stock_log WHERE sku = $1 ORDER BY at`, [sku]))
    .toEqual([{ style_key: STYLE, size: '14', available: 1 }, { style_key: STYLE, size: '14', available: -1 }]);
  // The SKU is then used for ANOTHER size. A late message from before that change is still the old size's count; a new one is the new size's.
  await q(`INSERT INTO shopify_listing_variants (variant_id, product_title, status, sku, size, qty, style, updated_at) VALUES ($1, 'E2E SG Runner', 'ACTIVE', $2, '15', 4, $3, '2026-11-11T00:00:00Z')`, [id('v6'), sku, STYLE]);
  await logShopifyStock(sku, 'e2e', -2, { locationId: 'L', at: '2026-11-10T23:00:00Z' });
  await logShopifyStock(sku, 'e2e', 4, { locationId: 'L', at: '2026-11-11T01:00:00Z' });
  expect((await q(`SELECT size, available FROM shopify_stock_log WHERE sku = $1 ORDER BY at`, [sku])).slice(2)).toEqual([{ size: '14', available: -2 }, { size: '15', available: 4 }]);
  // …and in the other arrival order: another message of the OLD size turns up after the new size's first one.
  await logShopifyStock(sku, 'e2e', -3, { locationId: 'L', at: '2026-11-10T23:30:00Z' });
  expect((await q(`SELECT size FROM shopify_stock_log WHERE sku = $1 AND available = -3`, [sku]))[0].size).toBe('14');
  await logShopifyStock(`${SKU}-nobody`, 'e2e', 3, {});                                              // a SKU we know nothing about is still kept
  expect((await q(`SELECT style_key FROM shopify_stock_log WHERE sku = $1`, [`${SKU}-nobody`]))[0].style_key).toBeNull();
  await order(10, 'sg', `#S10${stamp}`, '2026-11-10T11:00:00Z', '14');
  const body = await (await request.get(`/api/sg-daily?${WINDOW}`, { headers: as('ph_team') })).json();
  const row = body.rows.find((r) => r.order === `#S10${stamp}`);
  expect(row).toMatchObject({ verdict: 'hold', after: -1, now: null, onShopify: false });
  await q(`DELETE FROM shopify_order_index WHERE shopify_order_id = $1`, [id(10)]);
});

test('who may read it and what a bad time answers', async ({ request }) => {
  expect((await request.get(`/api/sg-daily?${WINDOW}`)).status()).toBe(401);
  expect((await request.get(`/api/sg-daily?${WINDOW}`, { headers: as('supplier') })).status()).toBe(403);
  expect((await request.get(`/api/sg-daily?${WINDOW}`, { headers: as('warehouse') })).status()).toBe(200);
  const admin = await (await request.get(`/api/sg-daily?${WINDOW}`, { headers: as('admin') })).json();
  expect(admin.canEdit).toBe(true); expect(admin.settings).toEqual(expect.objectContaining({ on: expect.any(Boolean), hour: expect.any(Number) }));
  for (const bad of ['from=x&to=2026-11-10T08:00', 'from=2026-11-10T08:00&to=2026-11-09T15:00', 'from=2026-10-01T00:00&to=2026-11-10T08:00']) {
    const r = await request.get(`/api/sg-daily?${bad}`, { headers: as('ph_team') });
    expect(r.status()).toBe(400);
    expect((await r.json()).error).toMatch(/\.$/);
  }
  // With no times: since the last file (or 3 PM EST yesterday) until now — an answer, not an error.
  expect((await request.get('/api/sg-daily', { headers: as('ph_team') })).status()).toBe(200);
  expect((await request.post('/api/sg-daily', { headers: as('admin'), data: {} })).status()).toBe(405);
});

test('the daily file’s settings: admins only; the switch needs a chat; nothing is sent by this test', async ({ request }) => {
  const post = (role, data) => request.post('/api/sg-daily/settings', { headers: as(role), data });
  for (const role of ['ph_team', 'warehouse', 'supplier']) expect((await post(role, { hour: 8 })).status()).toBe(403);
  const before = (await q(`SELECT value FROM app_settings WHERE key = 'sg_daily'`))[0]?.value ?? null;
  try {
    await q(`DELETE FROM app_settings WHERE key = 'sg_daily'`);
    const on = await post('admin', { on: true });
    expect(on.status()).toBe(400); expect((await on.json()).error).toContain('Save a Telegram chat id');
    expect((await post('admin', { hour: 24 })).status()).toBe(400);
    expect((await post('admin', { chatId: 'abc' })).status()).toBe(400);
    const ok = await post('admin', { hour: 6 });
    expect(ok.status()).toBe(200); expect((await ok.json()).settings).toEqual({ on: false, chatId: '', hour: 6 });
    // "Send now" with no chat saved is refused before anything is built or sent.
    const now = await post('admin', { sendNow: true });
    expect(now.status()).toBe(400); expect((await now.json()).error).toContain('No Telegram chat is saved');
  } finally {
    await q(`DELETE FROM app_settings WHERE key = 'sg_daily'`);
    if (before != null) await q(`INSERT INTO app_settings (key, value) VALUES ('sg_daily', $1)`, [before]);
  }
});

test('a stock count from Shopify’s webhook is kept, and only a whole number with a known size is', async () => {
  const kept = [];
  const hook = { shopifySkuForInventoryItem: async (i) => (i === 111 ? SKU : null), queuePush: () => {}, ebaySyncQueue: async () => {}, shopifyListing: {}, stockLog: async (...a) => { kept.push(a); } };
  await routeShopifyWebhook('inventory_levels/update', { inventory_item_id: 111, available: -2 }, hook);
  await routeShopifyWebhook('inventory_levels/update', { inventory_item_id: 111, available: null }, hook);   // Shopify sends null for an untracked item
  await routeShopifyWebhook('inventory_levels/update', { inventory_item_id: 222, available: 5 }, hook);      // no size of ours
  // A failing log never fails the webhook.
  const r = await routeShopifyWebhook('inventory_levels/update', { inventory_item_id: 111, available: 1 }, { ...hook, stockLog: async () => { throw new Error('db down'); } });
  expect(kept).toEqual([[SKU, 111, -2, { locationId: undefined, at: undefined }]]);
  expect(r).toEqual({ pushed: SKU });
});

test('the page: opened from home, shows the orders of the time picked with the hold first', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/sg-check?${WINDOW}&q=${STYLE}`);
  await expect(page.getByText('Stadium Goods Check').first()).toBeVisible();
  await expect(page.getByText(`#S4${stamp}`).first()).toBeVisible();
  await expect(page.getByText('Hold. Do not pack.').first()).toBeVisible();
  await expect(page.getByText('Check by hand before packing.').first()).toBeVisible();
  await expect(page.getByText(`#S8${stamp}`)).toHaveCount(0);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Download Excel/ }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^Stadium-Goods-check-2026-11-10-0800-EST\.xlsx$/);
});
