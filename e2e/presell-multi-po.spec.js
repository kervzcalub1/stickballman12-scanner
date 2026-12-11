// One size on SEVERAL purchase orders (owner, 2026-12-12): one supplier, the same shoe on
// more than one order, landing on different days. ✎ Cost & shipment sets how many pairs of
// each size are on each order; sales count against the OLDEST order first; each order is
// judged on its own when it lands. No marketplace is called here.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SUPPLIER = `E2E MultiPO ${stamp}`;
const SKU = `E2E-MP-${stamp}`;
const PH = { Authorization: `Bearer ${signToken({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' })}` };

test.describe.configure({ mode: 'serial' });

let A; let B; let row9; let row10; let row11;

test.beforeAll(async () => {
  // A is the older order, B the newer one.
  [A] = await q(`INSERT INTO purchase_orders (supplier_name, status, created_by) VALUES ($1, 'shipped', 'e2e') RETURNING id, po_code`, [SUPPLIER]);
  [B] = await q(`INSERT INTO purchase_orders (supplier_name, status, created_by) VALUES ($1, 'shipped', 'e2e') RETURNING id, po_code`, [SUPPLIER]);
  // Size 9: 10 pairs, all listed against A so far. Size 10: 4 pairs, pointing at the NEWER order.
  [row9] = await q(`INSERT INTO presell_stock (sku, size, name, qty, po_id) VALUES ($1, '9', 'E2E MP Shoe', 10, $2) RETURNING id`, [SKU, A.id]);
  await q('INSERT INTO presell_stock_po (stock_id, po_id, qty) VALUES ($1, $2, 10)', [row9.id, A.id]);
  [row10] = await q(`INSERT INTO presell_stock (sku, size, name, qty, po_id) VALUES ($1, '10', 'E2E MP Shoe', 4, $2) RETURNING id`, [SKU, B.id]);
  await q('INSERT INTO presell_stock_po (stock_id, po_id, qty) VALUES ($1, $2, 4)', [row10.id, B.id]);
  // Size 11: for the screen test.
  [row11] = await q(`INSERT INTO presell_stock (sku, size, name, qty, po_id) VALUES ($1, '11', 'E2E MP Shoe', 5, $2) RETURNING id`, [SKU, A.id]);
  await q('INSERT INTO presell_stock_po (stock_id, po_id, qty) VALUES ($1, $2, 5)', [row11.id, A.id]);
});

test.afterAll(async () => {
  await q('DELETE FROM batches WHERE supplier_name = $1', [SUPPLIER]);
  await q('DELETE FROM presell_sales WHERE stock_id IN (SELECT id FROM presell_stock WHERE sku = $1)', [SKU]);
  await q('DELETE FROM presell_stock WHERE sku = $1', [SKU]);
  await q('DELETE FROM purchase_orders WHERE supplier_name = $1', [SUPPLIER]);
  await pool.end();
});

const details = (request, data) => request.post('/api/presell-listings/action', { headers: PH, data: { action: 'details', ...data } });
const links = async (stockId) => Object.fromEntries((await q('SELECT po_id, qty FROM presell_stock_po WHERE stock_id = $1', [stockId])).map((r) => [Number(r.po_id), r.qty]));
const salesBy = async (stockId) => (await q('SELECT po_id FROM presell_sales WHERE stock_id = $1 ORDER BY sold_at, id', [stockId])).map((r) => Number(r.po_id));
let saleNo = 0;
async function sell(stockId, n) {
  const { recordPresellSale } = await import('../api/_lib/db.js');
  for (let i = 0; i < n; i += 1) {
    saleNo += 1;
    const [l] = await q(`INSERT INTO presell_listings (stock_id, platform, price_cents, status) VALUES ($1, 'alias', 15000, 'live') RETURNING id, stock_id`, [stockId]);
    await recordPresellSale({ listing: l, platform: 'alias', orderId: `E2EMP-${stamp}-${saleNo}`, priceCents: 15000, payoutCents: 13000,
      soldAt: new Date(Date.now() + saleNo * 1000).toISOString(), raw: {} }, 'e2e');
  }
}

test('more pairs on orders than the size has is refused, and nothing changes', async ({ request }) => {
  const r = await details(request, { stockIds: [row9.id], poSplit: { [row9.id]: [{ poId: A.id, qty: 7 }, { poId: B.id, qty: 4 }] } });
  expect(r.status()).toBe(400);
  const b = await r.json();
  expect(b.code).toBe('split_over');
  expect(b.error).toContain('Size 9 has 10 pairs — 11 were put on orders');
  expect(await links(row9.id)).toEqual({ [A.id]: 10 });
});

test('a size is split over two orders; sales already made are re-counted, oldest order first', async ({ request }) => {
  await sell(row9.id, 7);                                  // all 7 sold while only A was linked
  expect(await salesBy(row9.id)).toEqual(Array(7).fill(Number(A.id)));
  const r = await details(request, { stockIds: [row9.id], poSplit: { [row9.id]: [{ poId: A.id, qty: 6 }, { poId: B.id, qty: 4 }] } });
  expect(r.status()).toBe(200);
  expect(await links(row9.id)).toEqual({ [A.id]: 6, [B.id]: 4 });
  // The row still points at the order it was on.
  expect(Number((await q('SELECT po_id FROM presell_stock WHERE id = $1', [row9.id]))[0].po_id)).toBe(Number(A.id));
  // A holds 6, so the 7th sale is B's.
  expect(await salesBy(row9.id)).toEqual([...Array(6).fill(Number(A.id)), Number(B.id)]);
});

test('a new sale goes to the oldest order that still has an unsold pair', async () => {
  await sell(row9.id, 1);
  expect((await salesBy(row9.id)).slice(-1)).toEqual([Number(B.id)]);   // A is sold out
});

test('the Stock list carries every order of the size, oldest first', async ({ request }) => {
  const rows = (await (await request.get(`/api/presell-listings/list?tab=stock&q=${SKU}`, { headers: PH })).json()).rows;
  const r = rows.find((x) => Number(x.id) === Number(row9.id));
  expect(r.po_links.map((l) => [l.po_code, l.qty, l.sold])).toEqual([[A.po_code, 6, 6], [B.po_code, 4, 2]]);
});

test('cutting the size\'s pairs takes them off the newest order', async ({ request }) => {
  const r = await request.post('/api/presell-listings/action', { headers: PH, data: { stockId: row9.id, action: 'qty', qty: 9 } });
  expect(r.status()).toBe(200);
  expect(await links(row9.id)).toEqual({ [A.id]: 6, [B.id]: 3 });
});

test('an older order that is not the current one still raises "at risk" when it lands short', async ({ request }) => {
  const { checkAtRisk } = await import('../api/_lib/presell-arrival.js');
  // Size 10 points at B; 2 of its 4 pairs are really on the older order A.
  const r = await details(request, { stockIds: [row10.id], poSplit: { [row10.id]: [{ poId: A.id, qty: 2 }, { poId: B.id, qty: 2 }] } });
  expect(r.status()).toBe(200);
  expect(Number((await q('SELECT po_id FROM presell_stock WHERE id = $1', [row10.id]))[0].po_id)).toBe(Number(B.id));
  await sell(row10.id, 2);
  expect(await salesBy(row10.id)).toEqual([Number(A.id), Number(A.id)]);
  // A is finished with nothing received on it: both sales are orders we can't fill.
  await q(`UPDATE purchase_orders SET status = 'reconciled' WHERE id = $1`, [A.id]);
  const posts = [];
  const changed = await checkAtRisk({ enabled: true, send: async (lines) => { posts.push(lines); } });
  const mine = changed.filter((x) => x.stock_id === Number(row10.id));
  expect(mine.map((x) => [x.po_code, x.at_risk])).toEqual([[A.po_code, 2]]);
  expect(JSON.stringify(posts[0])).toContain(`Sold 2, arrived on ${A.po_code} 0 → 2 pairs at risk`);
  const again = await checkAtRisk({ enabled: true, send: async () => {} });
  expect(again.find((x) => x.stock_id === Number(row10.id))).toBeUndefined();
  await q(`UPDATE purchase_orders SET status = 'shipped' WHERE id = $1`, [A.id]);
});

test('back to one order: every pair goes on it and the other link is dropped', async ({ request }) => {
  const r = await details(request, { stockIds: [row9.id], poSplit: { [row9.id]: [{ poId: A.id, qty: 9 }] } });
  expect(r.status()).toBe(200);
  expect(await links(row9.id)).toEqual({ [A.id]: 9 });
  expect(await salesBy(row9.id)).toEqual(Array(8).fill(Number(A.id)));
});

test('on screen: add a second order under ✎ Cost & shipment, type the pairs, see both on the Stock tab', async ({ page }) => {
  // No size of this shoe is split to start with, so the grid is not open yet.
  await q('DELETE FROM presell_stock_po WHERE stock_id = $1 AND po_id = $2', [row10.id, A.id]);
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/presell-listings?tab=stock&q=${SKU}`);
  const row = page.locator('tr', { hasText: SKU }).filter({ has: page.locator('td', { hasText: /^11$/ }) });
  await row.getByRole('button', { name: /Cost & shipment/ }).click({ timeout: 15_000 });
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'just this size' }).click();
  await dlg.getByRole('button', { name: /Another purchase order/ }).click();
  await dlg.getByLabel('Purchase order 2').selectOption(String(B.id));
  await dlg.getByLabel(`Size 11 pairs on ${A.po_code}`).fill('5');
  await dlg.getByLabel(`Size 11 pairs on ${B.po_code}`).fill('2');
  // 7 on orders, 5 pairs: said, and Save is held.
  await expect(dlg.locator('.ap-split-over')).toContainText('2 too many');
  await expect(dlg.getByRole('button', { name: /^Save/ })).toBeDisabled();
  await dlg.getByLabel(`Size 11 pairs on ${A.po_code}`).fill('3');
  await expect(dlg.locator('.ap-split-table')).toContainText('5 of 5 ✓');
  await dlg.getByRole('button', { name: /^Save/ }).click();
  await expect(dlg).toBeHidden({ timeout: 15_000 });
  expect(await links(row11.id)).toEqual({ [A.id]: 3, [B.id]: 2 });
  await expect(row.locator('.ap-po-link')).toHaveCount(2);
  await expect(row.locator('.ap-po-link').first()).toContainText(`${A.po_code}: 3 pairs`);
  await expect(row.locator('.ap-po-link').nth(1)).toContainText(`${B.po_code}: 2 pairs`);
  await expect(row.getByRole('button', { name: `📦 ${B.po_code}` })).toBeVisible();
  // The older order is at the warehouse: its line says so, with the batch; the other has no chip.
  const [bt] = await q(`INSERT INTO batches (batch_code, supplier_name, status, kind, po_id, date_received)
                        VALUES ($1, $2, 'committed', 'receiving', $3, current_date) RETURNING id`, [`B-E2EMP-${stamp}`, SUPPLIER, A.id]);
  await page.reload();
  await expect(row.locator('.ap-po-link').first().locator('.ap-batch-chip')).toContainText(`At warehouse · B-E2EMP-${stamp}`, { timeout: 15_000 });
  await expect(row.locator('.ap-po-link').first().locator('.ap-batch-chip a')).toHaveAttribute('href', `/ph/batches?b=${bt.id}`);
  await expect(row.locator('.ap-po-link').nth(1).locator('.ap-batch-chip')).toHaveCount(0);
  if (process.env.MP_SHOT) await page.screenshot({ path: process.env.MP_SHOT, fullPage: true });
  // Opened again, the grid is already there with what was saved.
  await row.getByRole('button', { name: /Cost & shipment/ }).click();
  await expect(dlg.locator('.ap-split-table')).toBeVisible();
  await expect(dlg.getByLabel(`Size 11 pairs on ${B.po_code}`)).toHaveValue('2');
});
