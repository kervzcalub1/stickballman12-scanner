// Rescale Stock, scanning 1ID stickers (docs/context/rescale.md "Rescale by 1ID").
// The floor scanned a whole run of stickers and was then stopped at Finish: every pair
// wanted its status picked by hand. Now each pair starts with the status it has, one
// picker sets them all, a pair that can't be rescaled is refused at the scan, a refresh
// keeps the list, and Finish saves the whole list in one go.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990404-7${N}${n}`;
const SKU = `ERS${N}-001`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const item = async (vin) => (await q('SELECT * FROM items WHERE vin = $1', [vin]))[0];
const events = (vin, type) => q('SELECT e.details FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.type = $2 ORDER BY e.id', [vin, type]);
const UNKNOWN = `SBM-990405-7${N}1`;    // a sticker on a pair, but not in the system
const UNKNOWN2 = `SBM-990405-7${N}2`;
const UPC = `19${N}000017`.slice(0, 12);
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
let batchId; let oldBatchId; let storeBatchId;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E rescale stock', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: oldBatchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('existing', 'E2E rescale old stock', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: storeBatchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('instore', 'E2E rescale in-store', 'committed', 'e2e', now()) RETURNING id`);
  const mk = (n, size, status, batch = batchId) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,true,'manual','e2e')`, [V(n), batch, `E2E Rescale Shoe ${N}`, SKU, size, status]);
  await mk(1, '9', 'in_stock');
  await mk(2, '9.5', 'needs_shelf');
  await mk(3, '10', 'missing');          // "Probably Sold", and here it is in a hand
  await mk(4, '10.5', 'sold');           // refused at the scan
  await mk(5, '11', 'in_stock', oldBatchId);     // old stock: rescaled like any pair (2026-12-18)
  await mk(6, '11.5', 'in_stock', storeBatchId); // in-store: the same
  await mk(7, '12', 'in_stock');
  await mk(8, '13', 'in_stock');         // sold while it sat in the list
});
test.afterAll(async () => {
  const made = await q(`SELECT DISTINCT batch_id FROM items WHERE vin = ANY($1)`, [[UNKNOWN, UNKNOWN2]]);
  const ids = [batchId, oldBatchId, storeBatchId, ...made.map((r) => r.batch_id)];
  await q(`DELETE FROM scan_failures WHERE screen = 'rescale' AND (code LIKE $1 OR code = ANY($2))`, [`SBM-990404-7${N}%`, [UNKNOWN, UNKNOWN2]]);
  await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  await pool.end();
});

const scan = async (page, code) => {
  const box = page.getByPlaceholder('Scan or type VIN / UPC / SKU').first();
  await box.fill(code);
  await box.press('Enter');
};
const row = (page, n) => page.locator('.rescan-row', { hasText: V(n) });

test('scan stickers → each keeps its status, one picker sets all, Finish saves the list', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/rescale');
  await page.getByRole('button', { name: 'Next →' }).click();

  await scan(page, V(1));
  await expect(row(page, 1)).toContainText('Now: In Stock');
  await expect(row(page, 1).locator('select')).toHaveValue('in_stock');
  await scan(page, V(2));
  await expect(row(page, 2).locator('select')).toHaveValue('needs_shelf');
  // Probably Sold, but it is in a hand: it comes back as Needs Shelf.
  await scan(page, V(3));
  await expect(row(page, 3)).toContainText('Now: Probably Sold');
  await expect(row(page, 3).locator('select')).toHaveValue('needs_shelf');

  // Pairs that can't be rescaled are refused AT THE SCAN, with what to do.
  await scan(page, V(4));
  await expect(page.locator('.scan-flash.refused')).toContainText('is marked Sold');
  // It stays beside the scan field until the next scan (the usual message goes after 2 seconds).
  await page.waitForTimeout(2500);
  await expect(page.locator('.scan-flash.refused')).toBeVisible();
  // Counted-in old stock and in-store pairs ARE rescaled: they used to be refused here.
  await scan(page, V(5));
  await expect(row(page, 5)).toContainText('Now: In Stock');
  await scan(page, V(6));
  await expect(row(page, 6).locator('select')).toHaveValue('in_stock');
  await expect(page.locator('.rescan-row')).toHaveCount(5);
  await expect.poll(async () => (await q(`SELECT count(*)::int AS n FROM scan_failures WHERE screen = 'rescale' AND reason = 'rescale_refused' AND code LIKE $1`, [`SBM-990404-7${N}%`]))[0].n).toBe(1);

  // The same sticker twice is one row.
  await scan(page, V(1));
  await expect(page.locator('.rescan-row')).toHaveCount(5);

  await scan(page, V(7));
  await scan(page, V(8));
  await expect(page.locator('.rescan-row')).toHaveCount(7);
  // A good scan replaces the last refusal.
  await expect(page.locator('.scan-flash.refused')).toHaveCount(0);

  // A refresh keeps the list (it used to be lost).
  page.once('dialog', (d) => d.accept());
  await page.reload();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.rescan-row')).toHaveCount(7);
  await expect(row(page, 3).locator('select')).toHaveValue('needs_shelf');

  // No "Sold" / "Shipped" on offer: a pair that leaves goes through Scan Out.
  await expect(row(page, 1).locator('select option', { hasText: /^Sold$/ })).toHaveCount(0);
  await expect(row(page, 1).locator('select option', { hasText: /^Shipped$/ })).toHaveCount(0);

  // One picker for the whole list, then one row changed back by hand.
  await page.getByLabel('Set every pair to').selectOption('needs_shelf');
  for (const n of [1, 2, 3, 5, 6, 7, 8]) await expect(row(page, n).locator('select')).toHaveValue('needs_shelf');
  await row(page, 7).locator('select').selectOption('in_stock');

  // A row with no status stops Finish, and the message says how to fill it.
  await row(page, 2).locator('select').selectOption('');
  await page.getByRole('button', { name: 'Finish rescale' }).click();
  await expect(page.locator('.error')).toContainText('1 rescanned pair has no status');
  await row(page, 2).locator('select').selectOption('needs_shelf');

  // Pair 8 is sold while it waits in the list: Finish saves the others and keeps it, with the reason.
  await q(`UPDATE items SET status = 'sold' WHERE vin = $1`, [V(8)]);
  await page.getByRole('button', { name: 'Finish rescale' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.getByText('6 existing unit(s) rescanned & updated.')).toBeVisible();
  await expect(page.getByText('1 pair could NOT be rescaled')).toBeVisible();

  for (const [n, status] of [[1, 'needs_shelf'], [2, 'needs_shelf'], [3, 'needs_shelf'], [5, 'needs_shelf'], [6, 'needs_shelf'], [7, 'in_stock']]) {
    const it = await item(V(n));
    expect(it.status, V(n)).toBe(status);
    expect(it.restock_pending, V(n)).toBe(true);
    const ev = await events(V(n), 'rescaled');
    expect(ev).toHaveLength(1);
    expect(ev[0].details.reason).toBe('Returned');
  }
  const sold = await item(V(8));
  expect(sold.status).toBe('sold');
  expect(sold.restock_pending).toBe(false);
  expect(await events(V(8), 'rescaled')).toHaveLength(0);

  // PH's Rescale list shows the old-stock and in-store pairs with the rest, and PH can save on them.
  const list = await page.request.get('/api/ph/list?kind=rescale', { headers: auth(PH) });
  const vins = JSON.stringify(await list.json());
  for (const n of [1, 5, 6]) expect(vins, V(n)).toContain(V(n));
  // New Inventory still never shows them.
  const fresh = JSON.stringify(await (await page.request.get('/api/ph/list?kind=receiving', { headers: auth(PH) })).json());
  expect(fresh).not.toContain(V(5));
  expect(fresh).not.toContain(V(6));

  // The refused pair is the only one left on the list, with its reason.
  await page.getByRole('button', { name: 'Start another' }).click();
  await expect(page.locator('.rescan-row')).toHaveCount(1);
  await expect(row(page, 8)).toContainText("can't be rescaled back into stock");
  await row(page, 8).getByTitle('Remove').click();
  await expect(page.locator('.rescan-row')).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sbm.rescale.rescanned')).length)).toBe(0);
});

test('rescale-bulk: each pair on its own, the same sticker once, never to Sold', async ({ request }) => {
  await q(`UPDATE items SET status = 'in_stock', restock_pending = false WHERE vin = ANY($1)`, [[V(1), V(2)]]);
  const r = await request.post('/api/items/rescale-bulk', { headers: auth(WH), data: {
    reason: 'Recount / found stock',
    units: [{ vin: V(1), status: 'in_stock' }, { vin: V(1), status: 'in_stock' }, { vin: V(2), status: 'sold' },
      { vin: V(5), status: 'in_stock' }, { vin: 'SBM-990404-0000000', status: 'in_stock' }, { vin: V(7), status: '' }],
  } });
  expect(r.status()).toBe(200);
  const body = await r.json();
  expect(body.done).toEqual([V(1), V(5)]);
  expect(body.failed.map((f) => f.vin)).toEqual([V(2), 'SBM-990404-0000000', V(7)]);
  expect(body.failed[0].error).toContain('Scan Out');
  expect(body.failed[1].error).toContain('No item found');
  expect(await events(V(1), 'rescaled')).toHaveLength(2);   // the UI run + this one, not three
  expect((await item(V(2))).status).toBe('in_stock');

  const none = await request.post('/api/items/rescale-bulk', { headers: auth(WH), data: { units: [] } });
  expect(none.status()).toBe(400);
  const many = await request.post('/api/items/rescale-bulk', { headers: auth(WH), data: { units: Array.from({ length: 201 }, (_, i) => ({ vin: `SBM-990404-${i}`, status: 'in_stock' })) } });
  expect(many.status()).toBe(400);
  const ph = await request.post('/api/items/rescale-bulk', { headers: auth({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' }), data: { units: [{ vin: V(1), status: 'in_stock' }] } });
  expect(ph.status()).toBe(403);
});

// A 1ID the system does not know (2026-12-18). The pair is in a hand: it is recorded off its
// box barcode, wearing the sticker it has, on PH's Rescale list and NOT on New Inventory.
test('an unknown 1ID asks for the box barcode, then the pair is recorded with that 1ID', async ({ page }) => {
  await page.route('**/api/upc-search', (route) => route.fulfill({ json: { ok: true, product: { name: `E2E Unknown Pair ${N}`, sku: `${SKU}-U`, image: '', source: 'nike', scannedSize: '10', sizes: [] } } }));
  await loginAs(page, 'warehouse');
  await page.goto('/rescale');
  await page.getByRole('button', { name: 'Next →' }).click();

  await scan(page, UNKNOWN);
  const ask = page.locator('[data-worn-vin]');
  await expect(ask).toContainText(UNKNOWN);
  await expect(ask).toContainText('Scan the barcode on its box');
  await expect(page.locator('.rescan-row')).toHaveCount(0);
  // One pair at a time: another sticker waits until this one has its box (or is skipped).
  await scan(page, V(7));
  await expect(page.locator('.scan-flash.refused')).toContainText(`First finish ${UNKNOWN}`);
  await expect(page.locator('.rescan-row')).toHaveCount(0);
  // Skip drops it, and nothing is recorded for it.
  await ask.getByRole('button', { name: 'Skip this 1ID' }).click();
  await expect(ask).toHaveCount(0);

  await scan(page, UNKNOWN2);
  await expect(ask).toContainText(UNKNOWN2);
  await scan(page, UPC);
  await expect(ask).toHaveCount(0);
  const line = page.locator(`.recv-item[data-sku="${SKU}-U"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });

  await page.getByRole('button', { name: 'Finish rescale' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect.poll(async () => (await item(UNKNOWN2))?.sku).toBe(`${SKU}-U`);
  const it = await item(UNKNOWN2);
  expect(it.size).toBe('10');
  expect(it.restock_pending).toBe(true);
  expect((await q('SELECT kind FROM batches WHERE id = $1', [it.batch_id]))[0].kind).toBe('rescale');
  expect(await item(UNKNOWN)).toBeUndefined();
  // On PH's Rescale list, never on New Inventory.
  expect(JSON.stringify(await (await page.request.get('/api/ph/list?kind=rescale', { headers: auth(PH) })).json())).toContain(UNKNOWN2);
  expect(JSON.stringify(await (await page.request.get('/api/ph/list?kind=receiving', { headers: auth(PH) })).json())).not.toContain(UNKNOWN2);
  expect((await q(`SELECT count(*)::int AS n FROM scan_failures WHERE reason = 'rescale_unknown_vin' AND code = ANY($1)`, [[UNKNOWN, UNKNOWN2]]))[0].n).toBe(2);
});
