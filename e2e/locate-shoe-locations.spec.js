// Locate Shoe ↔ the saved warehouse locations (docs/context/locations.md, 2026-12-16).
// The page's top level used to be the distinct `locations.warehouse` TEXT ("Manheim Main
// Shed"), a second list of places beside the one the warehouse picks on Receiving. Now:
//   · the top level IS the saved list (`inbound_sites`), by label, in dropdown order;
//   · a rename on Receiving (the API) changes the tile, and never a shelf code;
//   · a location with no shelves still has a tile and shows its pairs;
//   · a shelf cannot be made under a site that is not saved (400), nor a site typed/renamed;
//   · the old /locations/manheim-main-shed/... links still land;
//   · shelving a pair with no location gives it the shelf's, and never overwrites one.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { siteKeyPrefixCandidates, codeSitePrefix, isLocationCode } from '../api/_lib/locations.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const SKU = `E2E-LSL-${stamp}`;
const LABEL = `E2E Annex ${stamp}`;
const KEY = `e2e_annex_${stamp}`;
const hdr = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-lsl-${role}`, username: `e2e_lsl_${role}`, name: `E2E LSL ${role}`, role })}` });
const WH = hdr('warehouse');
const post = (request, url, data) => request.post(url, { headers: WH, data });
const commit = async (request, body) => {
  const r = await post(request, '/api/batches/commit', body);
  expect(r.status(), await r.text()).toBe(200);
  return r.json();
};

test.describe.configure({ mode: 'serial' });

let mnhShelf = null;   // a real Manheim shelf
test.beforeAll(async () => {
  mnhShelf = (await q(`SELECT * FROM locations WHERE site_key = 'manheim' AND active ORDER BY id LIMIT 1`))[0] || null;
});

test.afterAll(async () => {
  const items = await q('SELECT id, batch_id FROM items WHERE sku LIKE $1', [`${SKU}%`]);
  await q('DELETE FROM item_events WHERE item_id = ANY($1)', [items.map((i) => i.id)]);
  await q('DELETE FROM items WHERE sku LIKE $1', [`${SKU}%`]);
  for (const id of [...new Set(items.map((i) => i.batch_id))]) await q('DELETE FROM batches WHERE id = $1', [id]);
  await q(`DELETE FROM locations WHERE site_key LIKE 'e2e_%' OR warehouse LIKE 'E2E %'`);
  await q(`DELETE FROM inbound_sites WHERE key LIKE 'e2e_%'`);
  await pool.end();
});

test('code prefixes go by the KEY: fixed for the two old sites, letters only, never a clash', () => {
  expect(siteKeyPrefixCandidates('manheim')[0]).toBe('MNH');
  expect(siteKeyPrefixCandidates('kreadys_farm')[0]).toBe('KRF');
  expect(siteKeyPrefixCandidates('up_to_hill')[0]).toBe('UPT');
  // Digits are left out: a tag must still read as a shelf code (2-4 letters, then a dash).
  for (const k of ['2nd_floor', 'a', '99', 'e2e_annex_1']) {
    const p = siteKeyPrefixCandidates(k)[0];
    expect(p).toMatch(/^[A-Z]{2,4}$/);
    expect(isLocationCode(`${p}-A1-01`)).toBe(true);
  }
  expect(new Set(siteKeyPrefixCandidates('up_to_hill')).size).toBe(siteKeyPrefixCandidates('up_to_hill').length);
  expect(codeSitePrefix('MNH-WH-A2-04')).toBe('MNH');
});

test('the top level is the saved list, by label, in dropdown order — and no site that is not in it', async ({ page, request }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/locations');
  const names = page.locator('.loc-tile[data-kind="site"] .loc-tile-name');
  const saved = (await (await request.get('/api/inbound-sites', { headers: WH })).json()).sites;
  await expect(names).toHaveText(saved.map((s) => s.label));
  expect(saved.slice(0, 4).map((s) => s.label)).toEqual(['Manheim (Main)', 'Up to Hill', "Kready's Farm", "Cristine's Section (House)"]);
  await expect(page.locator('.loc-level-title')).toContainText('Locations');
  // The old names are gone everywhere on the page, and nothing is unmatched.
  await expect(page.locator('body')).not.toContainText('Manheim Main Shed');
  await expect(page.locator('body')).not.toContainText('Mount Joy');
  await expect(page.locator('.loc-tile[data-kind="unmatched"]')).toHaveCount(0);
  expect(await q(`SELECT 1 FROM locations WHERE site_key IS NULL OR warehouse = 'Manheim Main Shed' LIMIT 1`)).toHaveLength(0);

  // A location with no shelves still has a tile; one with shelves says how many areas.
  await expect(page.locator('.loc-tile[data-site="up_to_hill"] .loc-tile-sub')).toHaveText('no shelves');
  await expect(page.locator('.loc-tile[data-site="manheim"] .loc-tile-sub')).toContainText(/area/);

  // The count on a tile = live pairs whose location is that place (the server's number).
  const d = await (await request.get('/api/locations?counts=1', { headers: WH })).json();
  const manheim = d.sites.find((s) => s.key === 'manheim');
  await expect(page.locator('.loc-tile[data-site="manheim"]').getByTestId('loc-tile-count')).toHaveText(`${manheim.total} item${manheim.total === 1 ? '' : 's'}`);
  const want = (await q(`
    SELECT count(*)::int AS n FROM items i LEFT JOIN locations l ON l.id = i.location_id
     WHERE i.status NOT IN ('sold','shipped','missing')
       AND coalesce(nullif(i.recount_site, ''), nullif(i.inbound_site, ''), l.site_key) = 'manheim'`))[0].n;
  expect(manheim.total).toBe(want);
  // Every row carries the key of its saved location.
  expect(d.locations.every((l) => saved.some((s) => s.key === l.site_key))).toBe(true);
});

test('old links made from the site NAME still land; new ones use the key', async ({ page }) => {
  test.skip(!mnhShelf, 'no Manheim shelves in this database');
  await loginAs(page, 'warehouse');
  await page.goto('/locations/manheim-main-shed/warehouse-rows');
  await expect(page.locator('.loc-crumbs')).toContainText('Manheim (Main)');
  await expect(page.locator('.loc-crumbs')).toContainText('Warehouse Rows');
  await expect(page.locator('.loc-tile').first()).toBeVisible();
  // Drilling from the top goes by the key, so a rename cannot break a saved link.
  await page.goto('/locations');
  await page.locator('.loc-tile[data-site="manheim"] .loc-tile-body').click();
  await expect(page).toHaveURL(/\/locations\/manheim$/);
  await page.reload();
  await expect(page.locator('.loc-crumb.here')).toHaveText('Manheim (Main)');
  await page.goBack();
  await expect(page.locator('.loc-level-title')).toContainText('Locations');
});

test('a new saved location gets a tile at once, shows its pairs with no shelves, and a rename changes the tile', async ({ page, request }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/locations');
  await expect(page.locator('.loc-tile[data-site="manheim"]')).toBeVisible();

  // Added the way Receiving adds it. No reload: the tile arrives on the live event.
  const add = await post(request, '/api/inbound-sites', { label: LABEL });
  expect(add.status()).toBe(200);
  expect((await add.json()).site.key).toBe(KEY);
  const tile = page.locator(`.loc-tile[data-site="${KEY}"]`);
  await expect(tile.locator('.loc-tile-name')).toHaveText(LABEL, { timeout: 20_000 });
  await expect(tile.locator('.loc-tile-sub')).toHaveText('no shelves');
  await expect(tile.getByTestId('loc-tile-count')).toHaveText('0 items');
  await expect(tile.locator('.loc-tile-tools')).toHaveCount(0);   // nothing to print or edit: no shelves

  // Two pairs counted in there, with no shelf (what Count Existing Stock sends).
  const c = await commit(request, { kind: 'existing', batch: { origin: 'E2E lsl', inboundSite: KEY },
    items: [{ name: 'E2E Loose Runner', sku: SKU, size: '9', withBox: true }, { name: 'E2E Loose Runner', sku: SKU, size: '10', withBox: true }] });
  await expect(tile.getByTestId('loc-tile-count')).toHaveText('2 items', { timeout: 20_000 });

  // Opening it shows the pairs straight away: there are no shelves to browse.
  await tile.locator('.loc-tile-body').click();
  await expect(page).toHaveURL(new RegExp(`/locations/${KEY.replace(/_/g, '-')}$`));
  const loose = page.getByTestId('loc-loose');
  await expect(loose.locator('.loc-detail-name')).toHaveText(LABEL);
  await expect(page.getByTestId('loc-loose-count')).toHaveText('· 2 pairs');
  await expect(loose.locator('.loc-item')).toHaveCount(2);
  await expect(loose.locator('.loc-item').first()).toContainText(SKU);
  for (const v of c.vins) await expect(loose.locator('.loc-item', { hasText: v })).toHaveCount(1);
  await expect(loose.locator('.inv-existing-chip').first()).toBeVisible();      // same row as a shelf's contents
  await expect(loose).toContainText('No shelves are set up at');
  // Survives a refresh.
  await page.reload();
  await expect(page.getByTestId('loc-loose').locator('.loc-item')).toHaveCount(2);

  // Renamed (the API Receiving uses): the crumb and the tile change with no reload.
  const NEW = `${LABEL} Renamed`;
  const ren = await post(request, '/api/inbound-sites', { key: KEY, label: NEW });
  expect(ren.status()).toBe(200);
  await expect(page.locator('.loc-crumb.here')).toHaveText(NEW, { timeout: 20_000 });
  await page.locator('.loc-crumb', { hasText: 'All locations' }).click();
  await expect(page.locator(`.loc-tile[data-site="${KEY}"] .loc-tile-name`)).toHaveText(NEW);
  await post(request, '/api/inbound-sites', { key: KEY, label: LABEL });   // back, for the tests below
});

test('a shelf is made only under a SAVED location; a site is never typed or renamed from this page', async ({ request }) => {
  // Not saved: 400, and nothing is written - create, bulk, update and move alike.
  const bad = await post(request, '/api/locations/create', { siteKey: 'e2e_never_saved', area: 'Back', bay: 'A1', shelf: 1 });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error).toMatch(/not in the saved list/);
  // Free text (the old "＋ Custom…" site) is not a site.
  const typed = await post(request, '/api/locations/create', { warehouse: 'E2E Typed Site', bay: 'A1', shelf: 1 });
  expect(typed.status()).toBe(400);
  expect((await post(request, '/api/locations/bulk', { siteKey: 'e2e_never_saved', entries: [{ bay: 'A1', shelves: 2 }] })).status()).toBe(400);
  expect((await post(request, '/api/locations/bulk', { warehouse: 'E2E Typed Site', entries: [{ bay: 'A1', shelves: 2 }] })).status()).toBe(400);
  expect(await q(`SELECT 1 FROM locations WHERE warehouse = 'E2E Typed Site' OR site_key = 'e2e_never_saved'`)).toHaveLength(0);

  // Saved: made, filed under the key, named by the label, with a letters-only prefix no
  // other location's shelves use.
  const ok = await post(request, '/api/locations/create', { siteKey: KEY, area: 'Back', bay: 'A1', shelf: 1 });
  expect(ok.status(), await ok.text()).toBe(200);
  const loc = (await ok.json()).location;
  expect(loc).toMatchObject({ site_key: KEY, warehouse: LABEL, area: 'Back', bay: 'A1', shelf: 1 });
  const prefix = codeSitePrefix(loc.code);
  expect(prefix).toMatch(/^[A-Z]{2,4}$/);
  expect(await q(`SELECT 1 FROM locations WHERE split_part(code, '-', 1) = $1 AND site_key <> $2`, [prefix, KEY])).toHaveLength(0);
  const bulk = await post(request, '/api/locations/bulk', { siteKey: KEY, area: 'Back', entries: [{ bay: 'A2', shelves: 2 }] });
  expect((await bulk.json())).toMatchObject({ ok: true, inserted: 2 });
  const mine = await q('SELECT code, site_key, warehouse FROM locations WHERE site_key = $1 ORDER BY code', [KEY]);
  expect(mine).toHaveLength(3);
  expect(mine.every((r) => codeSitePrefix(r.code) === prefix && r.warehouse === LABEL)).toBe(true);

  // The single-shelf editor: an unsaved site is refused; free text is refused; saving the form
  // with nothing structural changed keeps the printed code exactly as it is.
  expect((await post(request, '/api/locations/update', { id: loc.id, siteKey: 'e2e_never_saved' })).status()).toBe(400);
  expect((await post(request, '/api/locations/update', { id: loc.id, warehouse: 'E2E Typed Site' })).status()).toBe(400);
  const same = await post(request, '/api/locations/update', { id: loc.id, label: 'Front door', siteKey: KEY, area: 'Back', bay: 'A1', shelf: 1 });
  expect(await same.json()).toMatchObject({ ok: true, codeChanged: false, location: { code: loc.code, label: 'Front door', site_key: KEY } });

  // The tree: a site is not renamed (that was `patch.warehouse`) and a whole saved location is
  // not moved; an unsaved target is refused.
  const ren = await post(request, '/api/locations/rename-group', { match: { siteKey: KEY }, patch: { warehouse: 'E2E Renamed Here' }, dryRun: true });
  expect(ren.status()).toBe(400);
  expect((await ren.json()).error).toMatch(/renamed on Receiving/);
  expect((await post(request, '/api/locations/rename-group', { match: { siteKey: KEY }, patch: { siteKey: 'manheim' }, dryRun: true })).status()).toBe(400);
  expect((await post(request, '/api/locations/rename-group', { match: { siteKey: KEY, area: 'Back' }, patch: { siteKey: 'e2e_never_saved' }, dryRun: true })).status()).toBe(400);
  expect((await post(request, '/api/locations/rename-group', { match: { warehouse: LABEL }, patch: { area: 'X' }, dryRun: true })).status()).toBe(400);
  // Renaming an AREA still works, and keeps the site prefix the codes already have.
  const area = await post(request, '/api/locations/rename-group', { match: { siteKey: KEY, area: 'Back' }, patch: { area: 'Loft' }, dryRun: true });
  const prev = await area.json();
  expect(prev).toMatchObject({ ok: true, dryRun: true, count: 3 });
  expect(prev.changes.every((c) => codeSitePrefix(c.to) === prefix)).toBe(true);
});

test('renaming a location (Receiving) renames its shelves’ site text and never touches a shelf code', async ({ request }) => {
  const before = await q('SELECT id, code, label, area, bay, shelf FROM locations WHERE site_key = $1 ORDER BY id', [KEY]);
  expect(before.length).toBe(3);
  const NEW = `${LABEL} Two`;
  expect((await post(request, '/api/inbound-sites', { key: KEY, label: NEW })).status()).toBe(200);
  const after = await q('SELECT id, code, label, area, bay, shelf, warehouse FROM locations WHERE site_key = $1 ORDER BY id', [KEY]);
  expect(after.map(({ warehouse, ...r }) => r)).toEqual(before);
  expect(after.every((r) => r.warehouse === NEW)).toBe(true);
  // A shelf scanned on the Shelve page reads the new name.
  const look = await (await request.get(`/api/locations/lookup?code=${before[0].code}`, { headers: WH })).json();
  expect(look.location).toMatchObject({ warehouse: NEW, site_key: KEY });
  await post(request, '/api/inbound-sites', { key: KEY, label: LABEL });
});

test('shelving: a pair with no location takes its shelf’s; one that has a location keeps it', async ({ request }) => {
  const shelf = (await q('SELECT * FROM locations WHERE site_key = $1 ORDER BY id LIMIT 1', [KEY]))[0];
  // (a) no location on record, (b) received at Up to Hill - both go on a shelf of the e2e place.
  const a = await commit(request, { kind: 'existing', noShelf: true, batch: { origin: 'E2E lsl' }, items: [{ name: 'E2E Shelve A', sku: `${SKU}-A`, size: '9', withBox: true }] });
  const b = await commit(request, { kind: 'existing', batch: { origin: 'E2E lsl', inboundSite: 'up_to_hill' }, items: [{ name: 'E2E Shelve B', sku: `${SKU}-B`, size: '9', withBox: true }] });
  expect((await q('SELECT inbound_site FROM items WHERE vin = $1', [a.vins[0]]))[0].inbound_site).toBeNull();
  const r = await post(request, '/api/items/shelve', { locationCode: shelf.code, units: [{ vin: a.vins[0] }, { vin: b.vins[0] }] });
  expect(await r.json()).toMatchObject({ ok: true, updated: 2 });
  const rows = Object.fromEntries((await q('SELECT vin, inbound_site, recount_site, location_code, status FROM items WHERE vin = ANY($1)', [[a.vins[0], b.vins[0]]])).map((x) => [x.vin, x]));
  expect(rows[a.vins[0]]).toMatchObject({ inbound_site: KEY, location_code: shelf.code, status: 'in_stock' });
  expect(rows[b.vins[0]]).toMatchObject({ inbound_site: 'up_to_hill', location_code: shelf.code, status: 'in_stock' });   // never overwritten

  // One counted somewhere (recount_site) and never received anywhere: also left alone.
  const c = await commit(request, { kind: 'existing', noShelf: true, batch: { origin: 'E2E lsl' }, items: [{ name: 'E2E Shelve C', sku: `${SKU}-C`, size: '9', withBox: true }] });
  await q(`UPDATE items SET recount_site = 'kreadys_farm' WHERE vin = $1`, [c.vins[0]]);
  await post(request, '/api/items/shelve', { locationCode: shelf.code, units: [{ vin: c.vins[0] }] });
  expect((await q('SELECT inbound_site, recount_site FROM items WHERE vin = $1', [c.vins[0]]))[0]).toEqual({ inbound_site: null, recount_site: 'kreadys_farm' });

  // Counts: one pair, one location. The Up to Hill pair sits on the e2e place's shelf, so it
  // is Up to Hill's (and "not on a shelf" THERE); the e2e place counts its own.
  const d = await (await request.get('/api/locations?counts=1', { headers: WH })).json();
  const mine = d.sites.find((s) => s.key === KEY);
  expect(mine).toMatchObject({ total: 3, loose: 2 });   // 2 loose from the earlier test + the pair shelved here
  const up = await (await request.get('/api/locations/items?site=up_to_hill&limit=500', { headers: WH })).json();
  expect(up.items.find((i) => i.vin === b.vins[0])).toMatchObject({ location_code: shelf.code });
  expect(up.total).toBe(d.sites.find((s) => s.key === 'up_to_hill').loose);
  // An unsaved location is refused; PH has no business on this page.
  expect((await request.get('/api/locations/items?site=e2e_never_saved', { headers: WH })).status()).toBe(400);
  expect((await request.get('/api/locations?counts=1', { headers: hdr('ph_team') })).status()).toBe(403);
});

test('a location with shelves: its tree, plus a "Not on a shelf" tile; the search says location and shelf', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto(`/locations/${KEY.replace(/_/g, '-')}`);
  await expect(page.locator('.loc-crumb.here')).toHaveText(LABEL);
  await expect(page.locator('.loc-tile[data-kind="area"] .loc-tile-name')).toHaveText(['Back']);
  const looseTile = page.locator('.loc-tile[data-kind="loose"]');
  await expect(looseTile.locator('.loc-tile-name')).toHaveText('Not on a shelf');
  await expect(looseTile.getByTestId('loc-tile-count')).toHaveText('2 items');
  await expect(looseTile.locator('.loc-tile-tools')).toHaveCount(0);
  await looseTile.locator('.loc-tile-body').click();
  await expect(page).toHaveURL(/_unshelved$/);
  await expect(page.getByTestId('loc-loose').locator('.loc-item')).toHaveCount(2);
  await page.reload();                                   // deep link + refresh
  await expect(page.getByTestId('loc-loose-count')).toHaveText('· 2 pairs');

  // The pencil on a LOCATION tile explains where the name comes from; there is no name field.
  await page.goto('/locations');
  await page.locator(`.loc-tile[data-site="${KEY}"] .loc-tile-edit`).click();
  await expect(page.getByTestId('loc-site-rename-note')).toContainText('Receiving');
  await expect(page.locator('.loc-edit-modal input[type="text"], .loc-edit-modal input:not([type])')).toHaveCount(0);
  await expect(page.locator('.loc-edit-modal').getByRole('button', { name: 'Save' })).toHaveCount(0);
  await page.locator('.loc-edit-modal').getByRole('button', { name: 'Close' }).click();

  // Add shelf: the site is a pick from the saved list - no "Custom…" to type one.
  await page.getByRole('button', { name: '+ Add shelf' }).click();
  const sel = page.getByTestId('loc-site-select');
  await expect(sel.locator('option')).toContainText(['Manheim (Main)', 'Up to Hill']);
  await expect(sel.locator('option', { hasText: 'Custom' })).toHaveCount(0);

  // The search: location (the name Inventory shows) plus the shelf when there is one.
  await page.getByPlaceholder(/Find a shoe/i).fill(`${SKU}-B`);
  await page.keyboard.press('Enter');
  const row = page.locator('.loc-unit-row').first();
  await expect(row.getByTestId('locate-site')).toHaveText('Up to Hill');        // received there; never overwritten
  await expect(row.locator('.loc-locate-chip')).toContainText('Front door');   // the shelf it is on
  const looseVin = (await q(`SELECT vin FROM items WHERE sku = $1 AND size = '10'`, [SKU]))[0].vin;
  await page.getByPlaceholder(/Find a shoe/i).fill(looseVin);
  await page.keyboard.press('Enter');
  const none = page.locator('.loc-unit-row').filter({ hasText: looseVin }).first();
  await expect(none.getByTestId('locate-site')).toHaveText(LABEL);
  await expect(none.locator('.loc-unshelved')).toHaveText('Not shelved yet');
});

test('a shelf not matched to a saved location is shown under its own tile, and can be handed to one without a new code', async ({ page, request }) => {
  // Cannot be made through the API any more; this is a row from before the backfill.
  const CODE = `ZQE-OR-A1-0${stamp.slice(-1)}`;
  await q(`DELETE FROM locations WHERE code = $1`, [CODE]);
  const others = (await q(`SELECT count(*)::int AS n FROM locations l WHERE l.site_key IS NULL OR NOT EXISTS (SELECT 1 FROM inbound_sites s WHERE s.key = l.site_key)`))[0].n;
  test.skip(others > 0, 'this database already has unmatched shelves; the hand-over below would take them too');
  await q(`INSERT INTO locations (code, site_key, warehouse, area, bay, shelf, label) VALUES ($1, NULL, 'E2E Orphan Site', 'Orphans', 'A1', 1, 'A1-01')`, [CODE]);

  await loginAs(page, 'warehouse');
  await page.goto('/locations');
  const tile = page.locator('.loc-tile[data-kind="unmatched"]');
  await expect(tile.locator('.loc-tile-name')).toHaveText('Not matched to a location');
  await expect(page.locator('.loc-tile .loc-tile-name', { hasText: 'E2E Orphan Site' })).toHaveCount(0);   // never a site of its own
  await tile.locator('.loc-tile-body').click();
  await expect(page).toHaveURL(/\/locations\/not-matched$/);
  await expect(page.locator('.loc-tile[data-kind="area"] .loc-tile-name')).toHaveText(['Orphans']);

  // Its pencil: pick the saved location. The preview says no barcode changes.
  await page.goto('/locations');
  await tile.locator('.loc-tile-edit').click();
  const modal = page.locator('.loc-edit-modal');
  await expect(modal.locator('.modal-title')).toHaveText('Match to a location');
  await modal.getByTestId('loc-site-select').selectOption(KEY);
  await expect(modal.locator('.loc-edit-warn')).toContainText('No barcode changes');
  await modal.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.loc-tile[data-kind="unmatched"]')).toHaveCount(0);
  expect((await q('SELECT code, site_key, warehouse, area, bay, shelf, label FROM locations WHERE code = $1', [CODE]))[0])
    .toEqual({ code: CODE, site_key: KEY, warehouse: LABEL, area: 'Orphans', bay: 'A1', shelf: 1, label: 'A1-01' });
  // Nothing left to match: the same call now finds no shelves.
  expect((await post(request, '/api/locations/rename-group', { match: { siteKey: null }, patch: { siteKey: KEY }, dryRun: true })).status()).toBe(404);
});
