// Sold Pairs (docs/context/sold-pairs.md): a day's Shopify orders → one row per sold pair, each
// next to the pair we hold in that SKU + size (inbounded when, by whom, which shelf) → CSV.
// Shopify is never contacted: the rule is tested as a pure function, and the page test answers
// the API itself.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loginAs } from './helpers/auth.js';
import { estToday } from '../src/lib/format.js';
import { dayRange, channelName, soldPairs, matchSold, soldCsv, soldCsvName, soldSheets, soldXlsxName, inventoryLink, CSV_COLS } from '../src/lib/soldPairs.js';
import { buildXlsxBook } from '../src/lib/xlsx.js';

const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const WH = auth({ uid: 990501, username: 'e2e_sp_wh', name: 'E2E SP WH', role: 'warehouse' });
const PH = auth({ uid: 990502, username: 'e2e_sp_ph', name: 'E2E SP PH', role: 'ph_team' });
const SUP = auth({ uid: 990503, username: 'e2e_sp_sup', name: 'E2E SP SUP', role: 'supplier' });

const order = (name, createdAt, lines, more = {}) => ({
  name, createdAt, cancelledAt: null, displayFulfillmentStatus: 'UNFULFILLED', app: { name: 'My Store: GOAT' }, channelInformation: null,
  lineItems: { pageInfo: { hasNextPage: false }, edges: lines.map((node) => ({ node })) }, ...more,
});
const line = (title, variantTitle, quantity = 1, more = {}) => ({ title, variantTitle, quantity, currentQuantity: quantity, sku: '101', ...more });
const styleOf = (l) => (l.title.match(/\(([A-Z0-9-]+)\)/) || [])[1] || '';
const item = (vin, sku, size, more = {}) => ({ vin, name: 'Shoe', sku, size, gender: 'Men', status: 'in_stock', location_code: 'MNH-WH-A1-01', created_at: '2026-11-01T15:00:00Z', created_by: 'Emma', updated_at: '2026-11-01T15:00:00Z', original_sku: null, original_size: null, batch_code: 'B-1', supplier_name: 'Joey', ...more });

test.describe('the days asked for', () => {
  test('one day, a range, and the refusals', () => {
    expect(dayRange('2026-12-10', '2026-12-10', '2026-12-11')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(dayRange('2026-12-10', '', '2026-12-11')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(dayRange('2026-12-10', '2026-12-09', '2026-12-11').error).toMatch(/after/);
    expect(dayRange('2026-12-12', '2026-12-12', '2026-12-11').error).toMatch(/not started/);
    expect(dayRange('2026-11-01', '2026-12-10', '2026-12-11').error).toMatch(/31 days/);
    expect(dayRange('2026-11-10', '2026-12-10', '2026-12-11').from).toBe('2026-11-10');   // 31 days exactly
    expect(dayRange('yesterday', '', '2026-12-11').error).toBeTruthy();
  });
});

test.describe('Shopify orders → sold pairs', () => {
  test('channel names are the marketplace, not the connector', () => {
    expect(channelName({ app: { name: 'My Store: GOAT' } })).toBe('GOAT');
    expect(channelName({ app: { name: 'My Store: SGAPP' } })).toBe('Stadium Goods');
    expect(channelName({ app: { name: 'SHEIN via Stickballman12.com' } })).toBe('SHEIN');
    expect(channelName({ app: { name: 'Kicks Crew Stickballman12 ' } })).toBe('Kicks Crew');
    expect(channelName({ app: { name: 'x' }, channelInformation: { channelDefinition: { channelName: 'StockX' } } })).toBe('StockX');
    expect(channelName({})).toBe('Shopify');
  });
  test('a line of 2 is two pairs; cancelled orders and pairs taken off are left out and counted', () => {
    const got = soldPairs([
      order('#2', '2026-12-10T12:00:00Z', [line('Dunk (AA1111-001)', '10', 2)]),
      order('#1', '2026-12-10T10:00:00Z', [line('Dunk (AA1111-001)', '9', 2, { currentQuantity: 1 }), line('No code shoe', '8')]),
      order('#3', '2026-12-10T13:00:00Z', [line('Dunk (AA1111-001)', '9')], { cancelledAt: '2026-12-10T14:00:00Z' }),
      order('#4', '2026-12-10T14:00:00Z', [line('Dunk (AA1111-001)', '11')], { displayFulfillmentStatus: 'FULFILLED', lineItems: { pageInfo: { hasNextPage: true }, edges: [{ node: line('Dunk (AA1111-001)', '11') }] } }),
    ], styleOf);
    expect(got.pairs.map((p) => `${p.order} ${p.sku} ${p.size}${p.shipped ? ' shipped' : ''}`)).toEqual([
      '#1 AA1111-001 9', '#1  8', '#2 AA1111-001 10', '#2 AA1111-001 10', '#4 AA1111-001 11 shipped']);
    expect(got).toMatchObject({ orders: 3, cancelled: 1, removed: 1, cut: 1 });
    expect(got.pairs[0].channel).toBe('GOAT');
  });
});

test.describe('which of our pairs is shown', () => {
  const sold = (size, more = {}) => ({ order: '#1', channel: 'GOAT', orderedAt: '2026-12-10T10:00:00Z', shipped: false, name: 'Dunk (AA1111-001)', sku: 'AA1111-001', size, ...more });

  // (Until 2026-12-18 a pair "on a shelf" came first. Shelving is retired: every held pair is the
  // same status, so the rule is simply the oldest inbound first.)
  test('the oldest inbound first, whichever key it is stored under; never the same pair twice', () => {
    const items = [
      item('V-NEW-SHELF', 'AA1111-001', '10', { created_at: '2026-11-20T15:00:00Z' }),
      item('V-OLD-FLOOR', 'AA1111-001', '10', { status: 'needs_shelf', location_code: null, created_at: '2026-10-01T15:00:00Z' }),
      item('V-OLD-SHELF', 'AA1111-001', '10', { created_at: '2026-11-02T15:00:00Z', created_by: 'Brent' }),
      item('V-OTHER', 'AA1111-001', '11'),
    ];
    const rows = matchSold([sold('10'), sold('10'), sold('10'), sold('10')], items);
    expect(rows.map((r) => r.vin)).toEqual(['V-OLD-FLOOR', 'V-OLD-SHELF', 'V-NEW-SHELF', '']);
    expect(rows[1]).toMatchObject({ inboundedBy: 'Brent', inboundedAt: '2026-11-02T15:00:00Z', shelf: 'MNH-WH-A1-01', onHand: 3, found: 'here', batch: 'B-1', supplier: 'Joey' });
    expect(rows[3]).toMatchObject({ found: 'taken', onHand: 3 });
    // The oldest and latest inbound on record for the SKU + size are on every row, the unmatched one too.
    for (const r of rows) expect(r).toMatchObject({ oldestAt: '2026-10-01T15:00:00Z', oldestBy: 'Emma', latestAt: '2026-11-20T15:00:00Z', latestBy: 'Emma', records: 3 });
    expect(rows[3].note).toMatch(/already matched to another order/);
  });
  test('a shipped order takes a pair already marked Sold or Shipped; an open one takes a pair on hand', () => {
    const items = [
      item('V-HERE', 'AA1111-001', '10'),
      item('V-GONE', 'AA1111-001', '10', { status: 'shipped', updated_at: '2026-12-10T18:00:00Z' }),
    ];
    expect(matchSold([sold('10', { shipped: true })], items)[0]).toMatchObject({ vin: 'V-GONE', found: 'gone', note: '' });
    expect(matchSold([sold('10')], items)[0]).toMatchObject({ vin: 'V-HERE', found: 'here' });
    // Nothing on hand: the open order still shows the record, and says the pair is gone.
    const only = matchSold([sold('10')], [items[1]])[0];
    expect(only).toMatchObject({ vin: 'V-GONE', found: 'gone', onHand: 0 });
    expect(only.note).toBe('No pair on hand: this one is already marked Shipped');
  });
  test('the SKU is matched as letters and digits, on any code of a two-code SKU, and on a GS pair received as men’s', () => {
    expect(matchSold([sold('10', { sku: 'aa1111 001' })], [item('V1', 'AA1111-001', '10')])[0].vin).toBe('V1');
    expect(matchSold([sold('10', { sku: 'CW2288-111' })], [item('V2', '315122-111/CW2288-111', '10')])[0].vin).toBe('V2');
    expect(matchSold([sold('7Y', { sku: 'GS0001-100' })], [item('V3', 'MN0001-100', '7', { original_sku: 'GS0001-100', original_size: '7Y' })])[0].vin).toBe('V3');
  });
  test('sizes: a women’s 9 is 9W however we stored it; the same number with another letter is shown with a note; another size is not', () => {
    expect(matchSold([sold('9W')], [item('V1', 'AA1111-001', '9', { gender: 'Women' })])[0]).toMatchObject({ vin: 'V1', note: '' });
    expect(matchSold([sold('US 9')], [item('V1', 'AA1111-001', '9.0')])[0].vin).toBe('V1');
    const loose = matchSold([sold('9W')], [item('V1', 'AA1111-001', '9')])[0];
    expect(loose).toMatchObject({ vin: 'V1', note: 'Our record says size 9' });
    expect(matchSold([sold('9')], [item('V1', 'AA1111-001', '9.5')])[0]).toMatchObject({ vin: '', found: 'size', note: 'We have this SKU, but never in this size' });
    expect(matchSold([sold('L')], [item('V1', 'AA1111-001', 'l')])[0].vin).toBe('V1');      // clothing: as written
  });
  test('oldest and latest inbound count every pair on record, sold ones too, and only this size', () => {
    const items = [
      item('V-SOLD', 'AA1111-001', '10', { status: 'shipped', created_at: '2026-08-01T15:00:00Z', created_by: 'Brent' }),
      item('V-HERE', 'AA1111-001', '10', { created_at: '2026-11-01T15:00:00Z', created_by: 'Emma' }),
      item('V-11', 'AA1111-001', '11', { created_at: '2026-12-01T15:00:00Z', created_by: 'Alex' }),
    ];
    expect(matchSold([sold('10')], items)[0]).toMatchObject({ vin: 'V-HERE', oldestAt: '2026-08-01T15:00:00Z', oldestBy: 'Brent', latestAt: '2026-11-01T15:00:00Z', latestBy: 'Emma', records: 2 });
    expect(matchSold([sold('9')], items)[0]).toMatchObject({ oldestAt: null, latestAt: null, records: 0 });
    expect(inventoryLink('IB6651-001', '10.5W')).toBe('/inventory?q=IB6651-001&size=10.5W');
    expect(inventoryLink('IB6651-001', '')).toBe('/inventory?q=IB6651-001');
  });
  test('no style code, and a SKU we never inbounded, say so', () => {
    expect(matchSold([sold('9', { sku: '' })], [])[0].note).toBe('Shopify shows no style code for this shoe');
    expect(matchSold([sold('9')], [item('V1', 'ZZ9999-001', '9')])[0]).toMatchObject({ vin: '', found: 'none', note: 'No pair with this SKU in our records' });
  });
});

test.describe('the file', () => {
  test('shoe name, SKU, size, inbounded, inbounded by come first; times are EST', () => {
    expect(CSV_COLS.slice(0, 5).map(([, l]) => l)).toEqual(['Shoe name', 'SKU', 'Size', 'Inbounded (EST)', 'Inbounded by']);
    const csv = soldCsv([{ name: 'Dunk, "Panda"', sku: 'AA1111-001', size: '10', inboundedAt: '2026-11-02T03:30:00Z', inboundedBy: 'Brent', oldestAt: '2026-08-02T03:30:00Z', oldestBy: 'Emma', latestAt: '2026-11-02T03:30:00Z', latestBy: 'Brent', shelf: 'A1', vin: 'V1', status: 'in_stock', onHand: 2, batch: 'B-1', supplier: 'Joey', order: '#1', channel: 'GOAT', orderedAt: '2026-12-10T05:15:05Z', shipped: false, note: '' }], () => 'In Stock').split('\n');
    expect(csv[0].startsWith('Shoe name,SKU,Size,Inbounded (EST),Inbounded by,Oldest inbound (EST),Oldest inbound by,Latest inbound (EST),Latest inbound by,Location,1ID,')).toBe(true);
    expect(csv[1]).toContain(',Brent,2026-08-01 11:30');
    expect(csv[1]).toContain(',Emma,2026-11-01 10:30');
    // 03:30 UTC on the 2nd is 10:30 PM on the 1st in New York.
    expect(csv[1]).toContain('"Dunk, ""Panda""",AA1111-001,10,2026-11-01 10:30');
    expect(csv[1]).toContain(',Brent,A1,V1,In Stock,2,B-1,Joey,#1,GOAT,2026-12-10 12:15');   // latest by, then the shelf
    expect(soldCsvName('2026-12-10', '2026-12-10')).toBe('sold-pairs-2026-12-10.csv');
    expect(soldCsvName('2026-12-09', '2026-12-10')).toBe('sold-pairs-2026-12-09-to-2026-12-10.csv');
  });
});

test.describe('the Excel file', () => {
  const r = (channel, more = {}) => ({ name: 'Dunk', sku: 'AA1111-001', size: '10', inboundedAt: '2026-11-02T03:30:00Z', inboundedBy: 'Brent', oldestAt: '2026-08-02T03:30:00Z', oldestBy: 'Emma', latestAt: '2026-11-02T03:30:00Z', latestBy: 'Brent', records: 2, shelf: 'A1', vin: 'V1', status: 'in_stock', onHand: 2, batch: 'B-1', supplier: 'Joey', order: '#1', channel, orderedAt: '2026-12-10T05:15:05Z', shipped: false, note: '', ...more });
  test('a Summary tab, then one tab per platform, biggest first, with the owner’s columns first', () => {
    const sheets = soldSheets([r('StockX'), r('GOAT'), r('GOAT', { vin: '', status: '', note: 'No pair with this SKU in our records' }), r('GOAT', { shipped: true })], () => 'In Stock');
    expect(sheets.map((s) => s.sheetName)).toEqual(['Summary', 'GOAT', 'StockX']);
    expect(sheets[0].rows).toEqual([['GOAT', 3, 2, 1, 2], ['StockX', 1, 1, 0, 1], ['All platforms', 4, 3, 1, 3]]);
    expect(sheets[1].columns.slice(0, 5).map((c) => c.label)).toEqual(['Shoe name', 'SKU', 'Size', 'Inbounded (EST)', 'Inbounded by']);
    expect(sheets[1].rows).toHaveLength(3);
    expect(sheets[1].columns.slice(5, 9).map((c) => c.label)).toEqual(['Oldest inbound (EST)', 'Oldest inbound by', 'Latest inbound (EST)', 'Latest inbound by']);
    expect(sheets[1].rows[0].slice(0, 12)).toEqual(['Dunk', 'AA1111-001', '10', expect.stringContaining('2026-11-01 10:30'), 'Brent', expect.stringContaining('2026-08-01 11:30'), 'Emma', expect.stringContaining('2026-11-01 10:30'), 'Brent', 'A1', 'V1', 'In Stock']);
    const col = (label) => sheets[1].columns.find((c) => c.label === label);
    expect(col('Note').tone(sheets[1].rows[1])).toBe('bad');
    expect(col('Pair status').tone(sheets[1].rows[0])).toBe('good');
    expect(col('Order shipped').tone(sheets[1].rows[2])).toBe('muted');
    expect(buildXlsxBook(sheets).length).toBeGreaterThan(500);          // a real zip comes out
    expect(soldXlsxName('2026-12-10', '2026-12-10')).toBe('sold-pairs-2026-12-10.xlsx');
  });
  test('tab names Excel would refuse are made safe and kept apart', () => {
    const names = soldSheets([r('Summary'), r('A/B: shop'), r('')]).map((s) => s.sheetName);
    expect(names).toEqual(['Summary', 'A B  shop', 'Shopify', 'Summary 2']);
  });
});

test.describe('the endpoint', () => {
  test('signed-in warehouse, PH team or admin only; bad days are refused before Shopify is asked', async ({ request }) => {
    expect((await request.get('/api/sold-pairs')).status()).toBe(401);
    // PH is let in (owner, 2026-12-10): it gets past the gate to the day check, never a 403.
    expect((await request.get('/api/sold-pairs?from=2026-12-10&to=2026-12-01', { headers: PH })).status()).toBe(400);
    expect((await request.get('/api/sold-pairs', { headers: SUP })).status()).toBe(403);
    expect((await request.post('/api/sold-pairs', { headers: WH, data: {} })).status()).toBe(405);
    const bad = await request.get('/api/sold-pairs?from=2026-12-10&to=2026-12-01', { headers: WH });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error).toMatch(/after/);
  });
});

test.describe('the page', () => {
  const row = (more) => ({ name: 'Nike Dunk Low (AA1111-001)', sku: 'AA1111-001', size: '10', inboundedAt: '2026-11-02T03:30:00Z', inboundedBy: 'Brent Hoffmaster', oldestAt: '2026-08-19T14:00:00Z', oldestBy: 'Wynter Ancrum', latestAt: '2026-11-02T03:30:00Z', latestBy: 'Brent Hoffmaster', records: 4, shelf: 'MNH-WH-A2-04', vin: 'SBM-R-000111', status: 'in_stock', onHand: 2, batch: 'B-100333', supplier: 'Joey', order: '#38433', channel: 'GOAT', orderedAt: '2026-12-10T05:15:46Z', shipped: false, found: 'here', note: '', ...more });
  const answer = (from, to) => ({
    ok: true, from, to, orders: 3, cancelled: 1, removed: 0, cut: 0, complete: true, at: '2026-12-10T20:00:00Z',
    rows: [row(), row({ name: 'Jordan 4 Bred (IX8180-001)', sku: 'IX8180-001', size: '5.5', inboundedAt: null, inboundedBy: '', oldestAt: null, oldestBy: '', latestAt: null, latestBy: '', records: 0, shelf: '', vin: '', status: '', onHand: 0, batch: '', supplier: '', order: '#38438', found: 'none', note: 'No pair with this SKU in our records' }),
      row({ order: '06-417RZYJAXV', channel: 'StockX', shipped: true, vin: 'SBM-R-000222', shelf: '' })],
  });

  test('opens on today, lists each sold pair with its inbound record, filters, downloads, and survives a refresh', async ({ page }) => {
    const asked = [];
    await page.route('**/api/sold-pairs**', (r) => { const sp = new URL(r.request().url()).searchParams; asked.push(`${sp.get('from')}|${sp.get('to')}`); return r.fulfill({ json: answer(sp.get('from'), sp.get('to')) }); });
    await loginAs(page, 'warehouse');
    await page.goto('/sold-pairs');
    await expect(page.getByLabel('From date')).toHaveValue(estToday());
    await expect.poll(() => asked[0]).toBe(`${estToday()}|${estToday()}`);
    await expect(page.locator('.sp-counts')).toContainText('3 sold pairs in 3 orders · 2 matched to a pair on our records · 1 with no pair found · 2 not shipped yet · 1 cancelled order left out');
    const first = page.locator('.sp-table tbody tr').first();
    await expect(first).toContainText('Nike Dunk Low (AA1111-001)');
    await expect(first).toContainText('2026-11-01');            // inbounded, EST day (03:30 UTC on the 2nd)
    await expect(first).toContainText('Brent Hoffmaster');
    await expect(first).toContainText('MNH-WH-A2-04');
    await expect(first).toContainText('SBM-R-000111');
    await expect(first).toContainText('Oldest 2026-08-19 · Wynter Ancrum');
    await expect(first).toContainText('Latest 2026-11-01 · Brent Hoffmaster');
    await expect(first).toContainText('4 inbounded in this size');
    // The SKU opens Inventory searched for it, with the size picked.
    await expect(first.getByRole('link', { name: 'AA1111-001' })).toHaveAttribute('href', '/inventory?q=AA1111-001&size=10');
    await expect(page.getByText('No pair with this SKU in our records')).toBeVisible();

    await page.getByLabel('Show').selectOption('none');
    await expect(page.locator('.sp-table tbody tr')).toHaveCount(1);
    await expect(page).toHaveURL(/show=none/);
    await page.getByLabel('Show').selectOption('open');
    await expect(page.locator('.sp-table tbody tr')).toHaveCount(2);
    await page.getByLabel('Show').selectOption('all');
    await page.getByLabel('Search').fill('stockx');
    await expect(page.locator('.sp-table tbody tr')).toHaveCount(1);
    await page.getByLabel('Search').fill('');

    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '⬇ Download Excel (3)' }).click()]);
    expect(file.suggestedFilename()).toBe(`sold-pairs-${estToday()}.xlsx`);
    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '⬇ CSV' }).click()]);
    expect(csv.suggestedFilename()).toBe(`sold-pairs-${estToday()}.csv`);

    await page.getByLabel('From date').fill('2026-12-09');
    await expect.poll(() => asked.at(-1)).toBe(`2026-12-09|${estToday()}`);
    await expect(page).toHaveURL(/from=2026-12-09/);
    await page.reload();
    await expect(page.getByLabel('From date')).toHaveValue('2026-12-09');
    await expect(page.locator('.sp-table tbody tr')).toHaveCount(3);
  });

  test('a Shopify failure is shown as it is, never as an empty day', async ({ page }) => {
    await page.route('**/api/sold-pairs**', (r) => r.fulfill({ status: 502, json: { ok: false, error: 'Shopify is busy (throttled), so the read was stopped. It will be tried again later.' } }));
    await loginAs(page, 'admin');
    await page.goto('/sold-pairs');
    await expect(page.getByRole('alert')).toContainText('Shopify is busy');
    await expect(page.getByText('Shopify has no orders')).toHaveCount(0);
  });

  test('the home page has the card for the warehouse', async ({ page }) => {
    await page.route('**/api/sold-pairs**', (r) => r.fulfill({ json: answer(estToday(), estToday()) }));
    await loginAs(page, 'warehouse');
    await page.goto('/');
    await page.getByText('Sold Pairs', { exact: true }).click();
    await expect(page).toHaveURL(/\/sold-pairs/);
  });

  test('the PH team has the same page at /ph/sold-pairs, and its SKU links stay inside /ph', async ({ page }) => {
    await page.route('**/api/sold-pairs**', (r) => r.fulfill({ json: answer(estToday(), estToday()) }));
    await loginAs(page, 'ph_team');
    await page.goto('/');
    await page.getByText('Sold Pairs', { exact: true }).click();
    await expect(page).toHaveURL(/\/ph\/sold-pairs/);
    const link = page.locator('a.sp-link').first();
    await expect(link).toBeVisible();
    expect(await link.getAttribute('href')).toMatch(/^\/ph\/inventory\?q=/);
  });
});
