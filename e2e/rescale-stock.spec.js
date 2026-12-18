// Rescale Stock, scanning 1ID stickers (docs/context/rescale.md "Rescale by 1ID").
// The floor scanned a whole run of stickers and was then stopped at Finish: every pair
// wanted its status picked by hand. Now each pair starts with the status it has, one
// picker sets them all, a pair that can't be rescaled is refused at the scan, a refresh
// keeps the list, and Finish saves the whole list in one go.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { boxCheck } from '../src/lib/rescale.js';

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
const u12 = (n) => `18${N}000${n}`;   // 12 digits
const [UPC_A, UPC_B, UPC_C, UPC_D, UPC_E, UPC_F] = [1, 2, 3, 4, 5, 6].map(u12);
const SKU2 = `ERT${N}-002`;
const NEWVIN = `SBM-990405-7${N}3`;   // unknown 1ID scanned after its box barcode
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
  await mk(4, '10.5', 'sold');           // a customer return: accepted, comes back as Returned (2026-12-18)
  await mk(9, '14', 'used');             // refused at the scan
  await mk(5, '11', 'in_stock', oldBatchId);     // old stock: rescaled like any pair (2026-12-18)
  await mk(6, '11.5', 'in_stock', storeBatchId); // in-store: the same
  await mk(7, '12', 'in_stock');
  await mk(8, '13', 'in_stock');         // can no longer be rescaled by the time Finish runs
  // Box barcode, then 1ID (2026-12-19)
  await mk(11, '9', 'in_stock');         // holds UPC_A on record
  await q('UPDATE items SET upc = $2 WHERE vin = $1', [V(11), UPC_A]);
  await mk(12, '9.5', 'in_stock');       // no UPC on record: the box fills it in
  await mk(13, '10', 'in_stock');        // the box says size 11
  await q('UPDATE items SET synced_shopify = true, price = 150, cost = 80 WHERE vin = $1', [V(13)]);
  await mk(14, '12', 'in_stock');        // the wrong box is scanned, then "Scan again"
  await mk(15, '8', 'in_stock');         // the box is a different SHOE
});
test.afterAll(async () => {
  const made = await q(`SELECT DISTINCT batch_id FROM items WHERE vin = ANY($1)`, [[UNKNOWN, UNKNOWN2, NEWVIN]]);
  const ids = [batchId, oldBatchId, storeBatchId, ...made.map((r) => r.batch_id)];
  await q(`DELETE FROM scan_failures WHERE screen = 'rescale' AND (code LIKE $1 OR code = ANY($2))`, [`SBM-990404-7${N}%`, [UNKNOWN, UNKNOWN2, NEWVIN]]);
  await q(`DELETE FROM items WHERE batch_id = ANY($1) OR (sku = $2 AND created_by LIKE 'E2E%')`, [ids, SKU2]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  await pool.end();
});

const scan = async (page, code) => {
  const box = page.getByPlaceholder('Scan the box barcode, then the 1ID').first();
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
  await scan(page, V(9));
  await expect(page.locator('.scan-flash.refused')).toContainText('empty box already used');
  // It stays beside the scan field until the next scan (the usual message goes after 2 seconds).
  await page.waitForTimeout(2500);
  await expect(page.locator('.scan-flash.refused')).toBeVisible();
  // Counted-in old stock and in-store pairs ARE rescaled: they used to be refused here.
  await scan(page, V(5));
  await expect(row(page, 5)).toContainText('Now: In Stock');
  await scan(page, V(6));
  await expect(row(page, 6).locator('select')).toHaveValue('in_stock');
  // Marked Sold, and here it is in a hand: a return. Accepted, as Returned, and the row says so.
  await scan(page, V(4));
  await expect(row(page, 4)).toContainText('Now: Sold');
  await expect(row(page, 4).locator('select')).toHaveValue('returned');
  await expect(row(page, 4).locator('[data-came-back]')).toContainText('back in stock as a return');
  await row(page, 4).getByTitle('Remove').click();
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

  // Pair 8 can't be rescaled any more by the time Finish runs: the others are saved and it stays, with the reason.
  await q(`UPDATE items SET status = 'used' WHERE vin = $1`, [V(8)]);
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
  expect(sold.status).toBe('used');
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
  await expect(row(page, 8)).toContainText("can't be rescaled");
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

  // A Sold pair that came back: saved, as the status picked for it, and on PH's Rescale list.
  const back = await request.post('/api/items/rescale-bulk', { headers: auth(WH), data: { reason: 'Returned', units: [{ vin: V(4), status: 'returned' }] } });
  expect((await back.json()).done).toEqual([V(4)]);
  const four = await item(V(4));
  expect(four.status).toBe('returned');
  expect(four.restock_pending).toBe(true);
  expect(JSON.stringify(await (await request.get('/api/ph/list?kind=rescale', { headers: auth(PH) })).json())).toContain(V(4));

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
  // The pair is inserted first and flagged a moment later (insertItems): wait for the flag.
  await expect.poll(async () => (await item(UNKNOWN2))?.restock_pending).toBe(true);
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

// Box barcode, then 1ID (2026-12-19): the barcode says what the box is, the 1ID what our
// record holds. Match = green; no match = red until the scanner fixes it; an unknown 1ID
// = a new pair made from the barcode already in hand.
test('box barcode then 1ID: match, fix a mismatch on the spot, unknown 1ID = new pair', async ({ page }) => {
  const products = {
    [UPC_B]: { sku: SKU, scannedSize: '9.5' },
    [UPC_C]: { sku: SKU, scannedSize: '11' },
    [UPC_D]: { sku: SKU, scannedSize: '7' },
    [UPC_E]: { sku: SKU2, scannedSize: '8', name: `E2E Other Shoe ${N}` },
    [UPC_F]: { sku: SKU2, scannedSize: '10', name: `E2E Other Shoe ${N}` },
  };
  await page.route('**/api/upc-search', (route) => {
    const p = products[route.request().postDataJSON()?.upc];
    return p ? route.fulfill({ json: { ok: true, product: { name: `E2E Rescale Shoe ${N}`, image: '', source: 'nike', sizes: [], ...p } } })
      : route.fulfill({ status: 404, json: { ok: false, error: 'Not found' } });
  });
  await loginAs(page, 'warehouse');
  await page.goto('/rescale');
  await page.getByRole('button', { name: 'Next →' }).click();
  const held = page.locator('[data-held-box]');
  const rowOf = (vin) => page.locator(`[data-rescan-row="${vin}"]`);

  // A · the very barcode we hold for this pair: a match, even though the catalogue can't read it.
  await scan(page, UPC_A);
  await expect(held).toContainText('Scan its 1ID sticker');
  await expect(page.locator('.rescan-row')).toHaveCount(0);
  await scan(page, V(11));
  await expect(held).toHaveCount(0);
  await expect(rowOf(V(11))).toHaveAttribute('data-check', 'match');
  await expect(rowOf(V(11))).toContainText('Box checked');
  await expect(page.locator('.scan-flash.added')).toContainText('Match');

  // A · same shoe and size by the catalogue.
  await scan(page, UPC_B);
  await expect(held).toContainText('size 9.5');
  // A second barcode before the 1ID is never guessed.
  await scan(page, UPC_C);
  await expect(page.locator('.scan-flash.refused')).toContainText('First scan the 1ID sticker');
  await expect(held).toContainText('size 9.5');
  await scan(page, V(12));
  await expect(rowOf(V(12))).toHaveAttribute('data-check', 'match');

  // Skip this box: the barcode is dropped, nothing is added.
  await scan(page, UPC_C);
  await held.locator('[data-held-skip]').click();
  await expect(held).toHaveCount(0);
  await expect(page.locator('.rescan-row')).toHaveCount(2);

  // B · the record says size 10, the box says size 11: a red row with both sides.
  await scan(page, UPC_C);
  await scan(page, V(13));
  await expect(rowOf(V(13))).toHaveAttribute('data-check', 'mismatch');
  await expect(rowOf(V(13))).toContainText(`Our record says: ${SKU} · size 10`);
  await expect(rowOf(V(13))).toContainText(`The box says: ${SKU} · size 11`);
  // Finish is stopped while a row is red.
  await page.getByRole('button', { name: 'Finish rescale' }).click();
  await expect(page.locator('.error')).toContainText('1 pair does not match its box');

  // B · the wrong box was scanned: "Scan again" takes the row off, nothing changes.
  await scan(page, UPC_D);
  await scan(page, V(14));
  await expect(rowOf(V(14))).toHaveAttribute('data-check', 'mismatch');
  await rowOf(V(14)).locator('[data-scan-again]').click();
  await expect(rowOf(V(14))).toHaveCount(0);

  // B · a different SHOE in the box.
  await scan(page, UPC_E);
  await scan(page, V(15));
  await expect(rowOf(V(15))).toContainText(`The box says: ${SKU2} · size 8`);
  await rowOf(V(15)).locator('[data-fix-record]').click();
  await expect(rowOf(V(15))).toHaveAttribute('data-check', 'fixed');
  await expect(rowOf(V(15)).locator('[data-fixed]')).toContainText('cost will be marked to check');

  // "Box is right, fix the record": the row turns yellow and says what changes.
  await rowOf(V(13)).locator('[data-fix-record]').click();
  await expect(rowOf(V(13)).locator('[data-fixed]')).toContainText(`Was ${SKU} · size 10, now ${SKU} · size 11`);

  // A 1ID with no barcode before it: accepted, marked as not checked.
  await scan(page, V(14));
  await expect(rowOf(V(14))).toHaveAttribute('data-check', 'none');
  await expect(rowOf(V(14))).toContainText('Barcode not checked');

  // A refresh keeps the checks and the fix.
  page.once('dialog', (d) => d.accept());
  await page.reload();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(rowOf(V(13))).toHaveAttribute('data-check', 'fixed');
  await expect(rowOf(V(11))).toHaveAttribute('data-check', 'match');

  // "This pair has no 1ID": the held box becomes new stock with a sticker of its own.
  await scan(page, UPC_E);
  await held.locator('[data-held-new]').click();
  await expect(held).toHaveCount(0);
  await expect(page.locator(`.recv-item[data-sku="${SKU2}"]`)).toBeVisible({ timeout: 10_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/rescale-rows.png`, fullPage: true });

  // C · the 1ID has no record: a new pair from the barcode already in hand, no prompt.
  await scan(page, UPC_F);
  await scan(page, NEWVIN);
  await expect(page.locator('[data-worn-vin]')).toHaveCount(0);
  await expect(page.locator(`.recv-item[data-sku="${SKU2}"]`)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.scan-flash.added')).toContainText(`New pair. ${NEWVIN} was not in our records`);

  await page.getByRole('button', { name: 'Finish rescale' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.getByText('5 existing unit(s) rescanned & updated.')).toBeVisible();

  // The match with no UPC on record got the box's barcode; the one that had its own kept it.
  expect((await item(V(12))).upc).toBe(UPC_B);
  expect((await item(V(11))).upc).toBe(UPC_A);
  // The size fix: same 1ID, new size, the box's barcode, and the history says so.
  const fixed = await item(V(13));
  expect(fixed.size).toBe('11');
  expect(fixed.upc).toBe(UPC_C);
  expect(fixed.restock_pending).toBe(true);
  expect(Number(fixed.cost)).toBe(80);
  expect((await events(V(13), 'note')).map((e) => e.details.text).join(' ')).toContain('Size changed 10 → 11');
  const ev13 = (await events(V(13), 'rescaled')).at(-1).details;
  expect(ev13.fix).toMatchObject({ size_from: '10', size_to: '11', listed: true });
  expect(ev13.fix.cost_check).toBeUndefined();
  // The shoe fix: the style code and name follow the box, and the cost is marked to check.
  const other = await item(V(15));
  expect(other.sku).toBe(SKU2);
  expect(other.name).toBe(`E2E Other Shoe ${N}`);
  expect((await events(V(15), 'rescaled')).at(-1).details.fix.cost_check).toBe(true);
  // Scanned alone: nothing about the record changed.
  expect((await item(V(14))).size).toBe('12');

  // The new pair wears the sticker it had, in a rescale batch.
  await expect.poll(async () => (await item(NEWVIN))?.sku).toBe(SKU2);
  await expect.poll(async () => (await item(NEWVIN))?.restock_pending).toBe(true);
  const made = await item(NEWVIN);
  expect(made.size).toBe('10');
  // …and the pair with no 1ID got a new one, in the same rescale.
  const minted = await q('SELECT vin, size FROM items WHERE batch_id = $1 AND vin <> $2', [made.batch_id, NEWVIN]);
  expect(minted).toHaveLength(1);
  expect(minted[0].size).toBe('8');
  expect(made.restock_pending).toBe(true);

  // PH's Rescale list carries what was fixed, so they move the listing.
  const rows = (await (await page.request.get('/api/ph/list?kind=rescale', { headers: auth(PH) })).json()).rows;
  expect(rows.find((r) => r.vin === V(13)).rescale_fix).toMatchObject({ size_from: '10', size_to: '11' });
  expect(rows.find((r) => r.vin === V(12)).rescale_fix).toBeNull();
  expect(JSON.stringify(await (await page.request.get('/api/ph/list?kind=receiving', { headers: auth(PH) })).json())).not.toContain(NEWVIN);
  expect((await q(`SELECT count(*)::int AS n FROM scan_failures WHERE reason = 'rescale_box_mismatch' AND code LIKE $1`, [`SBM-990404-7${N}%`]))[0].n).toBe(3);

  // PH sees the "Record fixed at rescale" strip on the Rescale tab.
  await loginAs(page, 'ph_team');
  await page.goto('/ph/rescale');
  await expect(page.locator(`[data-fixed-vin="${V(13)}"]`)).toContainText('size 10', { timeout: 15_000 });
  await expect(page.locator(`[data-fixed-vin="${V(13)}"]`)).toContainText('was listed under the old one');
});

test('boxCheck: the rules that decide match / no match', () => {
  const it = { vin: 'X', sku: 'DD1391-100', size: '9', upc: '195869000017' };
  const box = (code, product) => ({ code, product });
  // The barcode we hold, as UPC-A or with the EAN-13 leading zero.
  expect(boxCheck(it, box('0195869000017', null)).check).toBe('match');
  // No UPC on record: the catalogue's shoe + size decide; code and size spelling don't matter.
  expect(boxCheck({ ...it, upc: null }, box('111111111111', { sku: 'dd1391 100', scannedSize: 'US 9' })).check).toBe('match');
  expect(boxCheck({ ...it, upc: null }, box('111111111111', { sku: 'DD1391-100', scannedSize: '9.5' })).check).toBe('mismatch');
  // A men's 9 and a women's 9 are different boxes.
  expect(boxCheck({ ...it, upc: null }, box('111111111111', { sku: 'DD1391-100', scannedSize: '9W' })).check).toBe('mismatch');
  // A shoe sold under several codes: any of them is this shoe.
  expect(boxCheck({ ...it, upc: null }, box('111111111111', { sku: '553558-100/DD1391-100', skuOptions: ['553558-100', 'DD1391-100'], scannedSize: '9' })).check).toBe('match');
  // GS received as men's: the box carries the GS code and size.
  const gs = { vin: 'Y', sku: 'DD1391-100', size: '7', original_sku: 'DD1503-101', original_size: '7Y', upc: null };
  expect(boxCheck(gs, box('222222222222', { sku: 'DD1503-101', scannedSize: '7Y' })).check).toBe('match');
  expect(boxCheck(gs, box('222222222222', { sku: 'DD1391-100', scannedSize: '7' })).check).toBe('match');
  // The catalogue can't say, or gives no size: nothing is claimed either way.
  expect(boxCheck({ ...it, upc: null }, box('333333333333', null)).check).toBe('unread');
  expect(boxCheck({ ...it, upc: null }, box('333333333333', { sku: 'DD1391-100' })).check).toBe('unread');
  // A different shoe with no size is still a different shoe.
  const m = boxCheck({ ...it, upc: null }, box('333333333333', { sku: 'FQ8080-133' }));
  expect(m.check).toBe('mismatch');
  expect(m.box.sku).toBe('FQ8080-133');
});
