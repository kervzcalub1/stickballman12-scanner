// Inventory: On hand / Committed / Available (docs/context/inventory.md, docs/context/order-ledger.md).
// Every order and pair here is made by this spec, straight in the database; no Shopify, Alias or
// StockX call is made. The ledger's start is set for the run and put back as it was.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import * as DB from '../api/_lib/db.js';
import { styleFromTitle } from '../api/_lib/shopify.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-7);
const OID = `97${N}`;
const START = '2026-12-20T00:00:00Z';
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const SUP = { uid: 'e2e-sup', username: 'e2e_sup', name: 'E2E Supplier', role: 'supplier' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const PRE = `IL${N}`;
const code = (n) => `${PRE}-${100 + n}`;
const key = (n) => code(n).replace('-', '');
const VPRE = `SBM-990606-${N.slice(-5)}`;
const A = code(1); const B = code(2); const C = code(3); const D = code(4); const E = code(5);

let batchId; let prevStart; let vinNo = 0; let orderNo = 0;
async function pair(sku, size, over = {}) {
  vinNo += 1;
  const vin = `${VPRE}${String(vinNo).padStart(2, '0')}`;
  await q(`INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, pre_sell)
           VALUES ($1,$2,$3,$4,$5,$6,true,'manual','e2e',$7)`,
    [vin, batchId, `E2E Inventory Ledger ${sku}`, sku, size, over.status || 'in_stock', !!over.pre_sell]);
  return vin;
}
// An order as the intake saves it: through applyOrderLedger, from a snapshot.
async function order({ platform = 'kc', sku, size = '10', qty = 1 }) {
  orderNo += 1;
  const id = `${OID}${String(orderNo).padStart(2, '0')}`;
  const snapshot = {
    id, name: `#E${id}`, platform, platformOrderNo: `E2E-${platform.toUpperCase()}-${id}`, trackings: [], createdAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:05Z',
    cancelledAt: null, fulfilled: false, fulfillment: 'UNFULFILLED',
    lines: [{ id: 'L1', title: `E2E Ledger Shoe (${sku})`, variantTitle: size, sku: 'x', quantity: qty, currentQuantity: qty }],
  };
  const r = await DB.applyOrderLedger({ id, snapshot, start: START, styleOf: styleFromTitle });
  expect(r.applied).toBe(true);
  return { id, no: snapshot.platformOrderNo };
}
const stock = async (request, u, skus) => { const r = await request.post('/api/items/stock', { headers: auth(u), data: { skus } }); return { status: r.status(), ...(await r.json()) }; };
const setStart = () => q(`INSERT INTO app_settings (key, value, updated_by) VALUES ('order_ledger_start', $1, 'e2e')
                          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [START]);
const row = (page, sku) => page.locator('.inv-trow, .dcard').filter({ hasText: sku }).first();
const nums = async (loc) => ({
  on_hand: await loc.locator('[data-led="on_hand"]').innerText(), committed: await loc.locator('[data-led="committed"]').innerText(), available: await loc.locator('[data-led="available"]').innerText(),
});

const o = {}; const v = {};
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [prevStart] = await q(`SELECT value, updated_by FROM app_settings WHERE key = 'order_ledger_start'`);
  await setStart();
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E inventory ledger', 'committed', 'e2e', now()) RETURNING id`);
  // Shoe A, the owner's example: 5 pairs of size 10 on hand, 2 on orders. Plus a 9W with an order
  // written "9" (one size inside a shoe), and two pairs that are held and never counted.
  v.a10 = []; for (let n = 0; n < 5; n += 1) v.a10.push(await pair(A, '10'));
  v.a9 = await pair(A, '9W');
  await pair(A, '11', { status: 'no_box' }); await pair(A, '11', { status: 'issue' });
  o.a1 = await order({ sku: A, size: '10' }); o.a2 = await order({ platform: 'ebay', sku: A, size: '10' });
  o.a9 = await order({ platform: 'stockx', sku: A, size: '9' });
  await q(`UPDATE order_ledger_orders SET ship_by = now() - interval '2 days' WHERE shopify_order_id = $1`, [o.a1.id]);
  await q(`UPDATE order_ledger_orders SET ship_by = now() + interval '3 days' WHERE shopify_order_id = $1`, [o.a2.id]);
  await q(`UPDATE order_units SET state = 'exception', exception_reason = 'shipped_no_scan' WHERE shopify_order_id = $1`, [o.a9.id]);
  // Shoe B: one pair of size 8, two orders for it. Shoe C: two pairs, no order. Shoe D: an order, no pair at all.
  await pair(B, '8'); await order({ sku: B, size: '8' }); await order({ sku: B, size: '8' });
  await pair(C, '7'); await pair(C, '7');
  await order({ sku: D, size: '12' });
});
test.afterAll(async () => {
  await q('DELETE FROM scan_outs WHERE vin LIKE $1', [`${VPRE}%`]);
  await q('DELETE FROM order_ledger_notes WHERE shopify_order_id LIKE $1', [`${OID}%`]);
  await q('DELETE FROM order_units WHERE shopify_order_id LIKE $1', [`${OID}%`]);
  await q('DELETE FROM order_ledger_orders WHERE shopify_order_id LIKE $1', [`${OID}%`]);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [batchId]);
  await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batches WHERE id = $1', [batchId]);
  await q(`DELETE FROM app_settings WHERE key = 'order_ledger_start'`);
  if (prevStart) await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ('order_ledger_start', $1, $2)`, [prevStart.value, prevStart.updated_by]);
  await pool.end();
});

test('one read gives every shoe its numbers; warehouse and PH may read, a supplier may not', async ({ request }) => {
  const r = await stock(request, WH, [A, B, C, D]);
  expect(r.status).toBe(200); expect(r.on).toBe(true);
  expect(r.shoes[A]).toMatchObject({ on_hand: 6, committed: 3, available: 3, oversold: 0 });
  expect(r.shoes[A].sizes).toEqual([
    { size: '9', on_hand: 1, committed: 1, available: 0, oversold: 0 },
    { size: '10', on_hand: 5, committed: 2, available: 3, oversold: 0 },
  ]);
  expect(r.shoes[A].held.sort((x, y) => x.why.localeCompare(y.why))).toEqual([{ why: 'issue', n: 1 }, { why: 'no_box', n: 1 }]);
  expect(r.shoes[A].holds.map((h) => h.platform).sort()).toEqual(['ebay', 'kc', 'stockx']);
  expect(r.shoes[B]).toMatchObject({ on_hand: 1, committed: 2, available: 0, oversold: 1 });
  expect(r.shoes[B].sizes).toEqual([{ size: '8', on_hand: 1, committed: 2, available: 0, oversold: 1 }]);
  expect(r.shoes[C]).toMatchObject({ on_hand: 2, committed: 0, available: 2, oversold: 0, holds: [] });
  expect(r.shoes[D]).toMatchObject({ on_hand: 0, committed: 1, available: 0, oversold: 1 });
  // The Order Ledger page's own lookup reads the same definition: the two agree.
  const one = await (await request.get(`/api/order-ledger?sku=${A}`, { headers: auth(WH) })).json();
  expect(one.sizes).toEqual([{ size: '9', on_hand: 1, committed: 1, available: 0 }, { size: '10', on_hand: 5, committed: 2, available: 3 }]);
  expect((await stock(request, PH, [A])).shoes[A].committed).toBe(3);
  expect((await stock(request, SUP, [A])).status).toBe(403);
  expect((await request.get('/api/items/stock', { headers: auth(WH) })).status()).toBe(405);
});

// The numbers of each size are a table inside the open line: the row under the shoe's own row.
const under = (r) => r.locator('xpath=following-sibling::tr[1]');

test('a row and a chip show On hand, Committed and Available; Committed opens the orders', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto(`/inventory?q=${PRE}`);
  const a = row(page, A);
  await expect(a.getByTestId('inv-led')).toBeVisible();
  expect(await nums(a.getByTestId('inv-led'))).toEqual({ on_hand: '6', committed: '3', available: '3' });
  await expect(a.getByTestId('inv-led')).toContainText('On hand 6'); await expect(a.getByTestId('inv-led')).toContainText('Committed 3'); await expect(a.getByTestId('inv-led')).toContainText('Available 3');
  await expect(a.getByTestId('inv-led-held')).toContainText('2 more pairs are not counted as On hand:');
  await expect(a.getByTestId('inv-led-held')).toContainText('1 without a box'); await expect(a.getByTestId('inv-led-held')).toContainText('1 held by an inbound issue');
  await expect(a.getByTestId('inv-led-oversold')).toHaveCount(0);
  // The owner's example on the size chip: 5 on hand, 2 committed, 3 available; the size is marked.
  await a.locator('.inv-caret').click();   // the numbers of each size are a table, shown when the line is open
  const ten = under(a).locator('.szq-led[data-size="10"]');
  await expect(ten).toContainText('5 on hand'); await expect(ten).toContainText('2 committed'); await expect(ten).toContainText('3 available');
  await expect(ten).toHaveClass(/committed/);
  // A pair stored as 9W and an order written "9" are one size.
  const nine = under(a).locator('.szq-led[data-size="9W"]');
  await expect(nine).toContainText('1 on hand'); await expect(nine).toContainText('1 committed'); await expect(nine).toContainText('0 available');
  // A shoe with no order: the numbers, and nothing to open.
  const c = row(page, C);
  expect(await nums(c.getByTestId('inv-led'))).toEqual({ on_hand: '2', committed: '0', available: '2' });
  await expect(c.getByTestId('inv-led-committed')).toHaveCount(0);
  await c.locator('.inv-caret').click();
  await expect(under(c).locator('.szq-led[data-size="7"]')).toContainText('2 available');
  await expect(under(c).locator('.szq-led[data-size="7"]')).not.toHaveClass(/committed/);
  // The rows of held-back pairs keep their own labels and plain chips: no pair is "committed".
  await expect(page.locator('.inv-trow').filter({ hasText: A }).filter({ hasText: 'Bought Without Box' }).locator('.szq-led')).toHaveCount(0);

  // Committed on the row: every order that holds a pair of this shoe.
  await a.getByTestId('inv-led-committed').click();
  const panel = page.getByTestId('inv-committed');
  await expect(panel).toContainText('These orders hold 3 pairs of this shoe.');
  await expect(panel.getByTestId('inv-committed-order')).toHaveCount(3);
  const late = panel.getByTestId('inv-committed-order').filter({ hasText: o.a1.no });
  await expect(late).toContainText(`KicksCrew order ${o.a1.no} holds 1 pair of size 10.`);
  await expect(late.locator('.inv-com-late')).toContainText(/It had to ship by .+ EST\. This order is late\./);
  const due = panel.getByTestId('inv-committed-order').filter({ hasText: o.a2.no });
  await expect(due).toContainText(/eBay order .+ It has to ship by .+ EST\./); await expect(due.locator('.inv-com-late')).toHaveCount(0);
  await expect(panel.getByTestId('inv-committed-order').filter({ hasText: o.a9.no })).toContainText('Shipped without a scan.');
  await panel.getByRole('button', { name: 'Close' }).click();
  // Committed on a chip: that size's orders only.
  await nine.locator('.szq-led-com').click();
  await expect(panel).toContainText('This order holds 1 pair of this shoe in size 9.');
  await expect(panel.getByTestId('inv-committed-order')).toHaveCount(1);
  await expect(panel).toContainText(`StockX order ${o.a9.no}`);
  await panel.getByRole('button', { name: 'Close' }).click();

  // Oversold: in red, in words, and never a negative number.
  const b = row(page, B);
  expect(await nums(b.getByTestId('inv-led'))).toEqual({ on_hand: '1', committed: '2', available: '0' });
  await expect(b.getByTestId('inv-led-oversold')).toHaveText('Oversold by 1 in size 8: more pairs are on orders than we hold.');
  await expect(b.getByTestId('inv-led-oversold')).toHaveCSS('color', 'rgb(255, 107, 107)');
  await b.locator('.inv-caret').click();
  const eight = under(b).locator('.szq-led[data-size="8"]');
  await expect(eight).toHaveClass(/oversold/); await expect(eight).toContainText('Oversold by 1'); await expect(eight).toContainText('0 available');
  expect(await b.getByTestId('inv-led').innerText()).not.toMatch(/[-−]\d/);
});

test('the two filters are applied by the server and survive a refresh', async ({ page, request }) => {
  // By the server: the filter narrows the list's own query, before the list is cut off.
  const by = async (ledger) => (await (await request.get(`/api/items/query?q=${PRE}&ledger=${ledger}`, { headers: auth(WH) })).json());
  const com = await by('committed');
  expect([...new Set(com.rows.map((r) => r.sku))].sort()).toEqual([A, B]);
  expect(com.ledger).toMatchObject({ on: true, filter: 'committed' });
  const over = await by('oversold');
  expect([...new Set(over.rows.map((r) => r.sku))]).toEqual([B]);

  await loginAs(page, 'warehouse');
  await page.goto(`/inventory?q=${PRE}`);
  await expect(row(page, C)).toBeVisible();
  await page.getByTestId('inv-ledger-filter').selectOption('committed');
  await expect(row(page, C)).toHaveCount(0);
  await expect(row(page, A)).toBeVisible(); await expect(row(page, B)).toBeVisible();
  await expect(page).toHaveURL(/ledger=committed/); await expect(page).toHaveURL(/period=all/);
  await page.reload();
  await expect(page.getByTestId('inv-ledger-filter')).toHaveValue('committed');
  await expect(row(page, A)).toBeVisible(); await expect(row(page, C)).toHaveCount(0);

  await page.getByTestId('inv-ledger-filter').selectOption('oversold');
  await expect(row(page, A)).toHaveCount(0); await expect(row(page, B)).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('inv-ledger-filter')).toHaveValue('oversold');
  await expect(row(page, B)).toBeVisible(); await expect(row(page, A)).toHaveCount(0);

  // A shoe on an order that we hold no pair of is named, not hidden (shoe D).
  await page.goto('/inventory?period=all&ledger=oversold');
  await expect(page.getByTestId('inv-ledger-notlisted')).toContainText(key(4));
  await page.getByTestId('inv-ledger-filter').selectOption('');
  await expect(page).not.toHaveURL(/ledger=/);
});

test('scanned out for an order: the numbers move, live, and the pair says which order it left for', async ({ page, request }) => {
  test.setTimeout(120_000);
  await loginAs(page, 'warehouse');
  await page.goto(`/inventory?q=${PRE}`);
  const a = row(page, A);
  expect(await nums(a.getByTestId('inv-led'))).toEqual({ on_hand: '6', committed: '3', available: '3' });
  // Two orders hold a size 10, so the packer names the one this pair is for.
  const [unit] = await q(`SELECT id::int AS id FROM order_units WHERE shopify_order_id = $1`, [o.a2.id]);
  const out = await request.post('/api/scan-out', { headers: auth(WH), data: { vin: v.a10[4], unit: unit.id } });
  expect(out.status(), await out.text()).toBe(200);
  // On hand −1, Committed −1, Available unchanged: no refresh.
  await expect(a.locator('[data-led="on_hand"]')).toHaveText('5', { timeout: 75_000 });
  expect(await nums(a.getByTestId('inv-led'))).toEqual({ on_hand: '5', committed: '2', available: '3' });
  await a.locator('.inv-caret').click();
  await expect(under(a).locator('.szq-led[data-size="10"]')).toContainText('4 on hand');
  await expect(under(a).locator('.szq-led[data-size="10"]')).toContainText('1 committed');

  await page.goto(`/inventory?vin=${v.a10[4]}`);
  await expect(page.getByTestId('item-left-for')).toHaveText(new RegExp(`^This pair left for eBay order ${o.a2.no} on .+ EST\\.$`));
  await page.goto(`/inventory?vin=${v.a10[1]}`);
  await expect(page.locator('.vin', { hasText: v.a10[1] }).first()).toBeVisible();
  await expect(page.getByTestId('item-left-for')).toHaveCount(0);
});

test('a pre-sell pair scanned out is "presell", not "left with no order"', async ({ request }) => {
  const sold = await pair(E, '10', { status: 'pre_sold' });
  const held = await pair(E, '10', { pre_sell: true });
  const plain = await pair(E, '6');
  // A Shopify order for the same shoe and size is NOT taken by a pre-sell pair.
  const same = await order({ sku: E, size: '10' });
  for (const vin of [sold, held]) {
    const r = await request.post('/api/scan-out', { headers: auth(WH), data: { vin } });
    expect(r.status(), await r.text()).toBe(200);
    expect((await r.json()).orderState).toBe('presell');
  }
  expect((await request.post('/api/scan-out', { headers: auth(WH), data: { vin: plain } })).status()).toBe(200);
  const rows = await q(`SELECT vin, order_state, order_unit_id FROM scan_outs WHERE vin = ANY($1::text[])`, [[sold, held, plain]]);
  expect(Object.fromEntries(rows.map((r) => [r.vin, r.order_state]))).toEqual({ [sold]: 'presell', [held]: 'presell', [plain]: 'no_order' });
  expect((await q(`SELECT state FROM order_units WHERE shopify_order_id = $1`, [same.id]))[0].state).toBe('open');
  const desk = await (await request.get('/api/order-ledger?view=desk', { headers: auth(ADMIN) })).json();
  const listed = desk.noOrder.map((n) => n.vin);
  expect(listed).toContain(plain); expect(listed).not.toContain(sold); expect(listed).not.toContain(held);
});

test('the PH team sees the same numbers on its own Inventory page', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/inventory?q=${PRE}`);
  const b = row(page, B);
  expect(await nums(b.getByTestId('inv-led'))).toEqual({ on_hand: '1', committed: '2', available: '0' });
  await expect(b.getByTestId('inv-led-oversold')).toContainText('Oversold by 1 in size 8');
  await b.getByTestId('inv-led-committed').click();
  await expect(page.getByTestId('inv-committed').getByTestId('inv-committed-order')).toHaveCount(2);
});

test('on a phone (390 px) the three numbers show with no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, 'warehouse');
  await page.goto(`/inventory?q=${PRE}`);
  const a = page.locator('.dcard').filter({ hasText: A }).filter({ hasText: 'In Stock' }).first();
  await expect(a.getByTestId('inv-led')).toBeVisible();
  await expect(a.getByTestId('inv-led')).toContainText('On hand 5'); await expect(a.getByTestId('inv-led')).toContainText('Committed 2'); await expect(a.getByTestId('inv-led')).toContainText('Available 3');
  await a.getByRole('button', { expanded: false }).first().click();   // open the card: its sizes are a table
  await expect(a.locator('.szq-led[data-size="10"]')).toContainText('4 on hand');
  const box = await a.getByTestId('inv-led').boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await a.getByTestId('inv-led-committed').click();
  await expect(page.getByTestId('inv-committed').getByTestId('inv-committed-order')).toHaveCount(2);
});

test('ledger start not set: the page is what it was, and asks for nothing more', async ({ page, request }) => {
  await q(`DELETE FROM app_settings WHERE key = 'order_ledger_start'`);
  try {
    const res = await (await request.get(`/api/items/query?q=${PRE}&ledger=oversold`, { headers: auth(WH) })).json();
    expect(Object.keys(res).sort()).toEqual(['capped', 'limit', 'ok', 'rows', 'totals']);   // no `ledger`, and the filter is ignored
    expect([...new Set(res.rows.map((r) => r.sku))]).toEqual(expect.arrayContaining([A, B, C]));
    expect(await stock(request, WH, [A])).toMatchObject({ status: 200, on: false, shoes: {} });
    const asked = [];
    page.on('request', (r) => { if (r.url().includes('/api/items/stock') || r.url().includes('/api/order-ledger')) asked.push(r.url()); });
    await loginAs(page, 'warehouse');
    await page.goto(`/inventory?q=${PRE}`);
    await expect(row(page, A)).toBeVisible(); await expect(row(page, C)).toBeVisible();
    await expect(page.getByTestId('inv-led')).toHaveCount(0);
    await expect(page.locator('.szq-led')).toHaveCount(0);
    await expect(page.getByTestId('inv-ledger-filter')).toHaveCount(0);
    await expect(row(page, C).locator('.szq-chip.pick')).toHaveText('7×2');
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
  } finally { await setStart(); }
});
