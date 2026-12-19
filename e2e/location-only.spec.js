// Shelving retired, step 1 (docs/archive/shelving/README.md): the app works by LOCATION on the
// statuses it has. A held pair reads "In Stock" whether its stored key is in_stock or
// needs_shelf; one with no location on record also reads "Unknown location" (worked out, never
// stored); In Stock no longer needs a shelf; Locate Shoe is one list per location.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990606-9${N}${n}`;
const SKU = `ELO${N}-001`;
const NAME = `E2E Location Only ${N}`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const get = async (request, url) => (await request.get(url, { headers: auth(WH) })).json();
const item = async (n) => (await q('SELECT * FROM items WHERE vin = $1', [V(n)]))[0];
let batchId; let shelfId;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E location only', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: shelfId }] = await q(`INSERT INTO locations (code, site_key, warehouse, area, bay, shelf, label) VALUES ($1, 'kreadys_farm', 'Kready''s Farm', 'E2E', 'L9', 1, 'L9-01') RETURNING id`, [`E2E-LO-${N}`]);
  const mk = (n, size, status, x = {}) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, inbound_site, recount_site, location_id, location_code)
     VALUES ($1,$2,$3,$4,$5,$6,true,'manual','e2e',$7,$8,$9,$10)`,
    [V(n), batchId, NAME, SKU, size, status, x.inbound ?? null, x.recount ?? null, x.shelf ?? null, x.code ?? null]);
  await mk(1, '9', 'needs_shelf');                                         // held, nothing says where
  await mk(2, '9.5', 'needs_shelf', { inbound: 'manheim' });               // received at Manheim
  await mk(3, '10', 'in_stock', { inbound: 'manheim', recount: 'up_to_hill' });   // counted at Up to Hill wins
  await mk(4, '10.5', 'needs_shelf', { shelf: shelfId, code: `E2E-LO-${N}` });    // ONLY an old shelf: that is not a location
  await mk(5, '11', 'sold');                                               // left: never "unknown"
  await mk(6, '11.5', 'pre_sold');                                         // keeps its status, and is unknown too
});
test.afterAll(async () => {
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [batchId]);
  await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batches WHERE id = $1', [batchId]);
  await q('DELETE FROM locations WHERE id = $1', [shelfId]);
  await pool.end();
});

test('the rules, in the client helpers', async () => {
  const { locationUnknown, itemPlace, UNKNOWN_LOCATION } = await import('../src/lib/inboundSites.js');
  const { STATUSES, statusLabel, statusPick } = await import('../src/statuses.js');
  expect(statusLabel('needs_shelf')).toBe('In Stock');
  expect(statusLabel('in_stock')).toBe('In Stock');
  expect(STATUSES.map((s) => s.key)).not.toContain('needs_shelf');   // never offered in a picker
  expect(statusPick('needs_shelf')).toBe('in_stock');
  expect(locationUnknown({ status: 'needs_shelf' })).toBe(true);
  expect(locationUnknown({ status: 'needs_shelf', location_code: 'MNH-WH-A2-04' })).toBe(true);   // an old shelf is not a location
  expect(locationUnknown({ status: 'needs_shelf', inbound_site: 'manheim' })).toBe(false);
  expect(locationUnknown({ status: 'pre_sold' })).toBe(true);
  for (const status of ['sold', 'shipped', 'missing', 'used']) expect(locationUnknown({ status })).toBe(false);
  expect(itemPlace({ status: 'in_stock' })).toBe(UNKNOWN_LOCATION);
  expect(itemPlace({ status: 'sold' })).toBe('');
});

test('Inventory query: one In Stock, a Location filter, Unknown location', async ({ request }) => {
  let r = await get(request, `/api/items/query?q=${SKU}`);
  const by = Object.fromEntries(r.rows.map((x) => [x.vin, x]));
  expect(by[V(1)].status).toBe('in_stock');          // stored needs_shelf goes out as In Stock
  expect(r.totals.byStatus.needs_shelf).toBeUndefined();
  expect(r.totals.byStatus.in_stock).toBe(4);
  // "In Stock" finds every held pair, whichever key it is stored under.
  r = await get(request, `/api/items/query?q=${SKU}&status=in_stock`);
  expect(r.rows.map((x) => x.vin).sort()).toEqual([V(1), V(2), V(3), V(4)]);
  r = await get(request, `/api/items/query?q=${SKU}&site=__unknown`);
  expect(r.rows.map((x) => x.vin).sort()).toEqual([V(1), V(4), V(6)]);   // an old shelf does not count; sold is not "unknown"
  r = await get(request, `/api/items/query?q=${SKU}&site=manheim`);
  expect(r.rows.map((x) => x.vin)).toEqual([V(2)]);
  r = await get(request, `/api/items/query?q=${SKU}&site=up_to_hill`);
  expect(r.rows.map((x) => x.vin)).toEqual([V(3)]);
});

test('In Stock is set like any other status: no shelf needed', async ({ request }) => {
  let r = await request.post('/api/items/bulk-status', { headers: auth(WH), data: { vins: [V(1)], status: 'in_stock' } });
  expect(r.status(), await r.text()).toBe(200);
  expect((await item(1)).status).toBe('in_stock');
  await q(`UPDATE items SET status = 'returned' WHERE vin = $1`, [V(2)]);
  r = await request.post('/api/items/event', { headers: auth(WH), data: { vin: V(2), type: 'status_change', details: { status: 'in_stock' } } });
  expect(r.status(), await r.text()).toBe(200);
  expect((await item(2)).status).toBe('in_stock');
});

test('a Sold or Shipped pair comes back only with a written reason; bulk still refuses', async ({ request }) => {
  const ev = (data) => request.post('/api/items/event', { headers: auth(WH), data });
  let r = await ev({ vin: V(5), type: 'status_change', details: { status: 'in_stock' } });
  expect(r.status()).toBe(409);
  expect((await r.json()).needReason).toBe(true);
  expect((await item(5)).status).toBe('sold');
  r = await ev({ vin: V(5), type: 'status_change', details: { status: 'in_stock', note: '   ' } });
  expect(r.status()).toBe(409);
  // Bulk status has never allowed it, with or without a reason.
  r = await request.post('/api/items/bulk-status', { headers: auth(WH), data: { vins: [V(5)], status: 'in_stock' } });
  expect(r.status()).toBe(409);
  // sold → shipped is not "coming back": no reason asked.
  r = await ev({ vin: V(5), type: 'status_change', details: { status: 'shipped' } });
  expect(r.status(), await r.text()).toBe(200);
  // With a reason it goes through, and the reason is on the pair's history.
  r = await ev({ vin: V(5), type: 'status_change', details: { status: 'returned', note: 'customer return, order 24-1' } });
  expect(r.status(), await r.text()).toBe(200);
  expect((await item(5)).status).toBe('returned');
  const [h] = await q(`SELECT details FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.type = 'status_change' ORDER BY e.id DESC LIMIT 1`, [V(5)]);
  expect(h.details.note).toBe('customer return, order 24-1');
  await q(`UPDATE items SET status = 'sold' WHERE vin = $1`, [V(5)]);   // as the tests below expect it
});

test('Unknown location: the server rule and the screen rule agree for every status', async () => {
  const { locationUnknown } = await import('../src/lib/inboundSites.js');
  const { UNKNOWN_SITE_SQL } = await import('../api/_lib/db.js');
  const statuses = ['needs_shelf', 'in_stock', 'pre_sold', 'no_box', 'returned', 'issue', 'box_swap', 'Custom Tag', 'sold', 'shipped', 'missing', 'used'];
  for (const status of statuses) for (const [recount, inbound] of [[null, null], ['', ''], [null, 'manheim'], ['up_to_hill', null], ['up_to_hill', 'manheim']]) {
    const [{ u }] = await q(`SELECT ${UNKNOWN_SITE_SQL} AS u FROM (SELECT $1::text AS status, $2::text AS recount_site, $3::text AS inbound_site) i`, [status, recount, inbound]);
    expect(u, `${status} / ${recount} / ${inbound}`).toBe(locationUnknown({ status, recount_site: recount, inbound_site: inbound }));
  }
});

test('narrowing a location list takes any text literally (%, _, a backslash, a quote)', async ({ request }) => {
  for (const term of ['%', '_', '\\', "'", "'; DROP TABLE items; --", '%%%_', `${SKU}%`]) {
    const r = await request.get(`/api/locations/items?site=__unknown&q=${encodeURIComponent(term)}`, { headers: auth(WH) });
    expect(r.status(), term).toBe(200);
    const d = await r.json();
    expect(d.items.every((x) => `${x.vin} ${x.sku} ${x.name}`.includes(term)), term).toBe(true);   // a wildcard is a character, not "everything"
  }
  const all = await get(request, `/api/locations/items?site=__unknown&q=${SKU}`);
  expect(all.total).toBe(3);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1', [batchId]))[0].n).toBe(6);
});

test('Locate Shoe: counts and lists per location, Unknown location, search', async ({ request, page }) => {
  const c = await get(request, '/api/locations?counts=1');
  expect(c.sites.map((s) => s.key)).toEqual(expect.arrayContaining(['manheim', 'up_to_hill', 'kreadys_farm']));
  expect(c.sites[0].loose).toBeUndefined();
  expect(c.unknown.total).toBeGreaterThanOrEqual(3);
  let l = await get(request, `/api/locations/items?site=__unknown&q=${SKU}`);
  expect(l.items.map((x) => x.vin).sort()).toEqual([V(1), V(4), V(6)]);
  expect(l.total).toBe(3);
  l = await get(request, `/api/locations/items?site=manheim&q=${SKU}`);
  expect(l.items.map((x) => x.vin)).toEqual([V(2)]);
  // The old shelf's location is not the pair's: nothing of ours is at Kready's Farm.
  l = await get(request, `/api/locations/items?site=kreadys_farm&q=${SKU}`);
  expect(l.total).toBe(0);

  await loginAs(page, 'warehouse');
  await page.goto('/locations');
  const tiles = page.getByTestId('locate-tiles');
  await expect(tiles.locator('[data-site="manheim"]')).toContainText('Manheim (Main)');
  await expect(tiles.locator('[data-site="__unknown"]')).toContainText('Unknown location');
  await expect(tiles.locator('[data-site="__unknown"]')).toContainText('no location on record yet');
  await expect(page.locator('.app')).not.toContainText(/shelf|shelve|bulk add/i);

  await tiles.locator('[data-site="__unknown"] .loc-tile-body').click();
  await expect(page).toHaveURL(/at=__unknown/);
  const list = page.getByTestId('locate-list');
  await page.getByTestId('locate-filter').fill(SKU);
  await page.getByTestId('locate-filter').press('Enter');
  await expect(page.getByTestId('locate-total')).toHaveText('3 pairs');
  await expect(page.getByTestId('locate-narrowed')).toContainText(`matching “${SKU}”`);
  await expect(page.getByTestId('locate-narrowed')).toContainText('here');
  await expect(list.locator('.loc-item')).toHaveCount(3);
  await expect(list.locator('.loc-item').first()).toContainText(NAME);
  await list.getByRole('button', { name: '← All locations' }).click();
  await expect(tiles).toBeVisible();

  // Search: each pair with where it is.
  await page.getByTestId('locate-input').fill(SKU);
  await page.getByTestId('locate-input').press('Enter');
  const res = page.getByTestId('locate-results');
  await expect(res).toContainText('6 pairs match');
  await expect(page.getByTestId('locate-capped')).toHaveCount(0);
  await expect(res).toContainText('Up to Hill 1');
  await expect(res.locator('.loc-unit-row', { hasText: V(3) }).getByTestId('locate-site')).toHaveText(/Up to Hill/);
  await expect(res.locator('.loc-unit-row', { hasText: V(4) }).getByTestId('locate-site')).toHaveText('Unknown location');
  await expect(res.locator('.loc-unit-row', { hasText: V(5) })).toContainText('not on hand');
  await expect(res.locator('.loc-unit-row', { hasText: V(1) }).locator('.status-pill')).toHaveText('In Stock');
  await expect(page).toHaveURL(/q=ELO/);

  // A search that stops at the cap says so, instead of passing the cap off as the total.
  await page.route('**/api/items/query?*', async (route) => {
    const r = await route.fetch(); const j = await r.json();
    await route.fulfill({ response: r, json: { ...j, capped: true, limit: 2000 } });
  });
  await page.getByTestId('locate-input').fill(`${SKU} `);
  await page.getByTestId('locate-input').press('Enter');
  await expect(page.getByTestId('locate-capped')).toContainText('Showing the first 2,000 pairs');
});

test('Inventory screen: the chip, the Location filter, no Move to shelf', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto(`/inventory?period=all&q=${SKU}`);
  await expect(page.locator('.app')).toContainText(NAME);
  await expect(page.getByRole('button', { name: /Move to shelf/ })).toHaveCount(0);
  await page.getByTestId('inv-site').selectOption('__unknown');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/site=__unknown/);
  await expect(page.locator('[data-testid="group-site"]').first()).toContainText('Unknown location');
});

test('Home: the Inventory card counts Unknown location, not Needs shelf', async ({ page, request }) => {
  const c = (await get(request, '/api/items/pending-counts')).counts;
  expect(c.unknown_location).toBeGreaterThanOrEqual(3);
  await loginAs(page, 'warehouse');
  await page.goto('/');
  const card = page.locator('.home-sections .home-card-wrap', { hasText: 'Inventory' }).first();
  await expect(card).toContainText('Unknown location');
  await expect(page.locator('.home-sections')).not.toContainText('Needs shelf');
});
