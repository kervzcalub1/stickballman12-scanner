// Warehouse locations are a SAVED list now (the `inbound_sites` table): the warehouse adds one
// from Receiving ("+ Add new location", like "+ Add new supplier name"), it is saved at once,
// and every screen that shows where a pair is shows that location instead of the shelf.
//   · add from Receiving → picked, saved, still in the dropdown after a reload;
//   · a batch received there says "Inbounded from <label>", and its pairs carry the key;
//   · the same name again in another letter case does not make a second one;
//   · Inventory shows the location for the pair, not "unshelved";
//   · the server still refuses a site key nobody saved (400), and takes none at all.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { estToday } from '../src/lib/format.js';
import { inboundSiteLabel, itemSiteKey, itemSiteLabel, setInboundSites, inboundSites, INBOUND_SITES } from '../src/lib/inboundSites.js';
import { pairVerdict } from '../src/lib/stockCheck.js';
import { matchSold, soldWhere, CSV_COLS } from '../src/lib/soldPairs.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const SKU = `E2E-WHLOC-${stamp}`;
const TRACK = `E2E-WHLOC-${stamp}`;
const LABEL = `E2E Garage ${stamp}`;
const KEY = `e2e_garage_${stamp}`;
const hdr = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-whloc-${role}`, username: `e2e_whloc_${role}`, name: `E2E WhLoc ${role}`, role })}` });
const WH = hdr('warehouse'); const PH = hdr('ph_team'); const SUP = hdr('supplier');

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  const items = await q('SELECT id, batch_id FROM items WHERE sku = $1', [SKU]);
  for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
  await q('DELETE FROM items WHERE sku = $1', [SKU]);
  for (const id of [...new Set(items.map((i) => i.batch_id))]) {
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [id]);
    await q('DELETE FROM batches WHERE id = $1', [id]);
  }
  await q(`DELETE FROM inbound_sites WHERE key LIKE 'e2e_%'`);
  await pool.end();
});

test('labels: a saved name, the key itself for an unknown one, last counted before received', () => {
  const before = inboundSites();
  expect(inboundSiteLabel('kreadys_farm')).toBe("Kready's Farm");
  expect(inboundSiteLabel('nobody_knows_this')).toBe('nobody_knows_this');   // never blank
  expect(inboundSiteLabel(null)).toBe('');
  expect(itemSiteKey({ inbound_site: 'manheim', recount_site: 'up_to_hill' })).toBe('up_to_hill');
  expect(itemSiteKey({ inbound_site: 'manheim', recount_site: null })).toBe('manheim');
  expect(itemSiteKey({ location_code: 'A1-01' })).toBeNull();
  setInboundSites([...INBOUND_SITES, { key: 'garage', label: 'Garage' }]);
  expect(itemSiteLabel({ inbound_site: 'garage' })).toBe('Garage');
  setInboundSites([]);                                   // an empty answer is ignored
  expect(inboundSiteLabel('garage')).toBe('Garage');
  setInboundSites(before);

  // Stock Check: the location key rides with the verdict; the shelf stays for older stock.
  expect(pairVerdict({ status: 'in_stock', location_label: 'A2-04', inbound_site: 'manheim' })).toMatchObject({ shelf: 'A2-04', site: 'manheim' });
  expect(pairVerdict({ status: 'in_stock', location_label: 'A2-04' })).toMatchObject({ shelf: 'A2-04', site: null });

  // Sold Pairs: the location, else the shelf; the column is called Location.
  const item = (more) => ({ vin: 'V1', name: 'Shoe', sku: 'AA1111-001', size: '10', gender: 'Men', status: 'in_stock', location_code: 'MNH-WH-A1-01', created_at: '2026-12-14T15:00:00Z', ...more });
  const sold = { name: 'Shoe', sku: 'AA1111-001', size: '10', shipped: false };
  const withSite = matchSold([sold], [item({ inbound_site: 'manheim', recount_site: 'kreadys_farm' })])[0];
  expect(withSite).toMatchObject({ site: 'kreadys_farm', shelf: 'MNH-WH-A1-01' });
  expect(soldWhere(withSite)).toBe("Kready's Farm");
  expect(soldWhere(matchSold([sold], [item({})])[0])).toBe('MNH-WH-A1-01');
  expect(soldWhere(matchSold([sold], [item({ location_code: null })])[0])).toBe('');
  expect(CSV_COLS.map(([, label]) => label)).toContain('Location');
  expect(CSV_COLS.map(([, label]) => label)).not.toContain('Shelf');
});

test('the list: who may read it, who may add, what a name must be', async ({ request }) => {
  const list = await request.get('/api/inbound-sites', { headers: PH });
  expect(list.status()).toBe(200);
  const { sites } = await list.json();
  // The four first, in their old order; anything added comes after them.
  expect(sites.slice(0, 4)).toEqual(INBOUND_SITES);

  expect((await request.get('/api/inbound-sites', { headers: SUP })).status()).toBe(403);
  expect((await request.get('/api/inbound-sites')).status()).toBe(401);
  expect((await request.post('/api/inbound-sites', { headers: PH, data: { label: 'E2E PH place' } })).status()).toBe(403);
  for (const bad of ['', ' a ', 'x'.repeat(61), '--', 42, null, '=1+1', '+SUM(A1)', '-Back room', '@cmd']) {
    const r = await request.post('/api/inbound-sites', { headers: WH, data: { label: bad } });
    expect(r.status(), JSON.stringify(bad)).toBe(400);
  }
  // A name that is already there (a seeded one, other letter case) gives the saved one back.
  const again = await request.post('/api/inbound-sites', { headers: WH, data: { label: "  kready's   FARM " } });
  expect(again.status()).toBe(200);
  expect(await again.json()).toMatchObject({ existed: true, site: { key: 'kreadys_farm', label: "Kready's Farm" } });

  // A different name whose slug is taken gets its own key.
  const clash = await request.post('/api/inbound-sites', { headers: WH, data: { label: `E2E Clash ${stamp}` } });
  const clash2 = await request.post('/api/inbound-sites', { headers: WH, data: { label: `E2E-Clash-${stamp}` } });
  expect((await clash.json()).site.key).toBe(`e2e_clash_${stamp}`);
  expect(await clash2.json()).toMatchObject({ existed: false, site: { key: `e2e_clash_${stamp}_2`, label: `E2E-Clash-${stamp}` } });
});

test('add a location from Receiving: picked, saved, kept after a reload, on the batch and in Inventory', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.route('**/api/sku-search', (route) => route.fulfill({ json: { ok: true, product: { name: 'E2E Location Runner', sku: SKU, image: '', source: 'manual', scannedSize: '9', sizes: ['9'] } } }));
  await page.goto('/receiving');
  const site = page.getByTestId('inbound-site');
  await expect(site.locator('option').last()).toHaveText('+ Add new location');

  // Cancel leaves the dropdown as it was.
  await site.selectOption('__add__');
  const modal = page.getByRole('dialog', { name: 'Add new location' });
  await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(site).toHaveValue('');

  // The server's own words show in the modal when it refuses.
  await site.selectOption('__add__');
  await page.route('**/api/inbound-sites', (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { ok: false, error: 'That name is too long. Keep it to 60 letters.' } }) : route.fallback()));
  await modal.getByTestId('new-inbound-site').fill(LABEL);
  await modal.getByRole('button', { name: 'Add location' }).click();
  await expect(modal.locator('.error')).toContainText('That name is too long.');
  await page.unroute('**/api/inbound-sites');

  // Saved at once, and picked.
  await modal.getByRole('button', { name: 'Add location' }).click();
  await expect(modal).toHaveCount(0);
  await expect(site).toHaveValue(KEY);
  await expect(site.locator('option:checked')).toHaveText(LABEL);
  expect(await q('SELECT key, label, created_by FROM inbound_sites WHERE key = $1', [KEY])).toEqual([{ key: KEY, label: LABEL, created_by: 'E2E Warehouse' }]);

  // The same name in another letter case: the saved one is picked, no second row.
  await site.selectOption('manheim');
  await site.selectOption('__add__');
  await modal.getByTestId('new-inbound-site').fill(`  ${LABEL.toUpperCase()} `);
  await modal.getByRole('button', { name: 'Add location' }).click();
  await expect(site).toHaveValue(KEY);
  expect((await q('SELECT count(*)::int AS n FROM inbound_sites WHERE lower(label) = lower($1)', [LABEL]))[0].n).toBe(1);
  await expect(site.locator(`option[value="${KEY}"]`)).toHaveCount(1);

  // Still there after a reload (nothing was committed).
  await page.reload();
  await expect(site.locator(`option[value="${KEY}"]`)).toHaveCount(1);
  await expect(site).toHaveValue('');

  // Receive a shipment there.
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(TRACK);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await site.selectOption(KEY);
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.locator('.scanbar input').first().fill(SKU);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  await expect(page.locator(`.recv-item[data-sku="${SKU}"]`)).toBeVisible();
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await page.getByRole('button', { name: /Yes, commit/ }).click();
  await expect(page.getByText(/^Batch .* saved$/)).toBeVisible({ timeout: 20_000 });

  const items = await q('SELECT vin, batch_id, inbound_site, location_code FROM items WHERE sku = $1', [SKU]);
  expect(items.length).toBeGreaterThan(0);
  expect(items.every((i) => i.inbound_site === KEY && i.location_code === null)).toBe(true);
  expect((await q('SELECT inbound_site FROM batches WHERE id = $1', [items[0].batch_id]))[0].inbound_site).toBe(KEY);

  await page.goto(`/batches?b=${items[0].batch_id}`);
  await expect(page.locator('body')).toContainText(`Inbounded from ${LABEL}`);

  // Inventory: the location on the row, on the pair, and on the pair's card — not "unshelved".
  await page.goto(`/inventory?q=${encodeURIComponent(SKU)}`);
  const row = page.locator('.inv-trow, .dcard').filter({ hasText: SKU }).first();
  await expect(row).toBeVisible();
  await expect(row.locator('.loc-chip')).toContainText(LABEL);
  await row.locator('.szq-chip.pick').first().click();
  const detail = page.locator('.inv-detail').first();
  await expect(detail.locator('.inv-unit-row').first().getByTestId('unit-site')).toHaveText(LABEL);
  await expect(detail).not.toContainText('unshelved');
  await expect(detail).not.toContainText('Not shelved');
  await detail.locator('.inv-unit-row').first().getByRole('button', { name: /Details/ }).click();
  await expect(page.getByTestId('item-site')).toHaveText(LABEL);
});

test('the server: an unknown site is a 400 on commit, none at all is accepted, a saved one is stored', async ({ request }) => {
  const body = (inboundSite) => ({
    batch: { buyer: 'stickballman12', supplier: 'E2E WhLoc Supplier', noTracking: true, dateReceived: estToday(), ...(inboundSite === undefined ? {} : { inboundSite }) },
    items: [{ name: 'E2E Location Runner', sku: SKU, size: '10', withBox: true }],
  });
  const bad = await request.post('/api/batches/commit', { headers: WH, data: body('not_a_saved_place') });
  expect(bad.status()).toBe(400);
  expect((await bad.json()).error).toBe('Pick where you are inbounding from.');

  const none = await request.post('/api/batches/commit', { headers: WH, data: body(undefined) });
  expect(none.status(), await none.text()).toBe(200);
  const saved = await request.post('/api/batches/commit', { headers: WH, data: body(KEY) });
  expect(saved.status(), await saved.text()).toBe(200);
  const rows = await q(`SELECT inbound_site FROM items WHERE sku = $1 AND size = '10' ORDER BY id`, [SKU]);
  expect(rows.map((r) => r.inbound_site)).toEqual([null, KEY]);
  await q(`DELETE FROM suppliers WHERE name = 'E2E WhLoc Supplier'`);
});

test('rename a location: any warehouse account, the key stays, every pair filed under it follows', async ({ page, request }) => {
  const NEW = `E2E Garage renamed ${stamp}`;
  // Who may, and what is refused.
  expect((await request.post('/api/inbound-sites', { headers: PH, data: { key: KEY, label: NEW } })).status()).toBe(403);
  expect((await request.post('/api/inbound-sites', { headers: WH, data: { key: 'e2e_nobody_saved_this', label: NEW } })).status()).toBe(404);
  const clash = await request.post('/api/inbound-sites', { headers: WH, data: { key: KEY, label: 'up to hill' } });
  expect(clash.status()).toBe(409);
  expect((await clash.json()).error).toContain('Up to Hill');
  expect((await request.post('/api/inbound-sites', { headers: WH, data: { key: KEY, label: '=HYPERLINK(1)' } })).status()).toBe(400);

  // From Receiving: the option only shows once a place is picked.
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  const site = page.getByTestId('inbound-site');
  await expect(site.locator('option[value="__rename__"]')).toHaveCount(0);
  await site.selectOption(KEY);
  await site.selectOption('__rename__');
  const modal = page.getByRole('dialog', { name: 'Rename location' });
  await expect(modal.getByTestId('new-inbound-site')).toHaveValue(LABEL);
  await modal.getByTestId('new-inbound-site').fill(NEW);
  await modal.getByRole('button', { name: 'Save name' }).click();
  await expect(modal).toHaveCount(0);
  await expect(site).toHaveValue(KEY);                       // same place, still picked
  await expect(site.locator(`option[value="${KEY}"]`)).toHaveText(NEW);

  const [row] = await q('SELECT label, renamed_from, renamed_by FROM inbound_sites WHERE key = $1', [KEY]);
  expect(row).toMatchObject({ label: NEW, renamed_from: LABEL });
  expect(row.renamed_by).toBeTruthy();
  // The pairs received there were not touched: they hold the key, so they read the new name.
  const pairs = await q('SELECT inbound_site FROM items WHERE sku = $1 AND inbound_site = $2', [SKU, KEY]);
  expect(pairs.length).toBeGreaterThan(0);
  await page.reload();
  await expect(site.locator(`option[value="${KEY}"]`)).toHaveText(NEW);
});
