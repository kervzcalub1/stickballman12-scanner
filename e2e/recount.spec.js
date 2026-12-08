// Full warehouse recount (docs/context/recount.md). Drives the real screen: shelf, then each
// pair's sticker and box. What must hold:
//   · a sticker that matches its box is counted with no tap, on the shelf scanned;
//   · a sticker on the wrong shoe is retired (Deleted archive) and the pair is counted
//     under a NEW sticker with the box's SKU and size;
//   · a pair with no sticker starts from its box and gets a sticker the same way;
//   · a sold pair is never counted; the PH team cannot reach any of it;
//   · closing takes out only what nobody scanned, and Undo puts it back as it was.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);

const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990101-9${N}${n}`;
const R = (n) => `SBM-R-9${N}${n}`;
const UPC = (n) => `0977${N}00${n}`;           // 13 digits
const SKU = (x) => `E2E-RC-${x}${N}`;
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });

let shelf = null; let shelf2 = null; let batchId = null; let recountId = null; let foreignOpen = false;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  foreignOpen = (await q(`SELECT 1 FROM recounts WHERE status = 'open'`)).length > 0;
  if (foreignOpen) return;
  const shelves = await q('SELECT code, label FROM locations WHERE active = true ORDER BY id LIMIT 2');
  [shelf, shelf2] = shelves;
  if (!shelf) return;
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('rescale', 'E2E recount', 'committed', 'e2e', now()) RETURNING id`);
  const mk = (vin, x, size, upc, status) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, upc, status, with_box, source, created_by, created_at, cost)
     VALUES ($1,$2,$3,$4,$5,$6,$7,true,'manual','e2e', now() - interval '1 day', 50)`,
    [vin, batchId, `E2E Recount ${x}`, SKU(x), size, upc, status]);
  await mk(V(1), 'A', '9', UPC(1), 'needs_shelf');     // right sticker
  await mk(V(2), 'B', '10', UPC(2), 'needs_shelf');    // sticker on the wrong box
  await mk(V(3), 'C', '11', UPC(3), 'shipped');        // our record says shipped; its barcode names shoe C
  await mk(V(4), 'D', '8', UPC(4), 'sold');            // sold, waiting to ship
  await mk(V(5), 'E', '12', UPC(5), 'in_stock');       // nobody scans this one
  await mk(V(6), 'F', '7', UPC(6), 'needs_shelf');     // two phones replace its sticker at once
  await q(`INSERT INTO vin_stock (vin, status, printed_by) VALUES ($1,'available','e2e'), ($2,'available','e2e'), ($3,'available','e2e'), ($4,'available','e2e')`, [R(1), R(2), R(3), R(4)]);
});

test.afterAll(async () => {
  if (recountId) {
    // Safety net: whatever a close took out goes back, even if a test died half way.
    await q(`UPDATE items i SET status = n.prev_status, recount_missing_id = NULL, location_id = n.prev_location_id
               FROM recount_not_found n WHERE n.recount_id = $1 AND n.restored_at IS NULL AND i.id = n.item_id
                AND i.status = 'missing' AND i.recount_missing_id = $1`, [recountId]);
    const [rc] = await q('SELECT batch_id FROM recounts WHERE id = $1', [recountId]);
    await q('UPDATE items SET recount_id = NULL, recounted_at = NULL, recounted_by = NULL WHERE recount_id = $1', [recountId]);
    if (rc?.batch_id) { await q('DELETE FROM items WHERE batch_id = $1', [rc.batch_id]); await q('DELETE FROM batches WHERE id = $1', [rc.batch_id]); }
    await q('DELETE FROM recounts WHERE id = $1', [recountId]);
  }
  if (batchId) { await q('DELETE FROM items WHERE batch_id = $1', [batchId]); await q('DELETE FROM batches WHERE id = $1', [batchId]); }
  await q(`DELETE FROM deleted_items WHERE vin = ANY($1)`, [[V(1), V(2), V(3), V(4), V(5), V(6)]]);
  await q(`DELETE FROM vin_stock WHERE vin = ANY($1)`, [[R(1), R(2), R(3), R(4)]]);
  await pool.end();
});

const scan = async (page, code) => {
  const box = page.getByLabel('Scan or type a code');
  await box.fill(code);
  await box.press('Enter');
};
const item = async (vin) => (await q('SELECT * FROM items WHERE vin = $1', [vin]))[0];

test('nothing to scan until an admin starts the count; PH has no access', async ({ page, request }) => {
  test.skip(foreignOpen, 'a recount is open on this database — not touching it');
  test.skip(!shelf, 'no shelf locations');
  await loginAs(page, 'warehouse');
  await page.goto('/recount');
  await expect(page.locator('.rcn-closed')).toBeVisible();
  await expect(page.getByLabel('Scan or type a code')).toHaveCount(0);

  const ph = await request.get('/api/recount', { headers: auth({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' }) });
  expect(ph.status()).toBe(403);
  const wh = await request.post('/api/recount', { headers: auth({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' }), data: { action: 'start', name: 'E2E' } });
  expect(wh.status()).toBe(403);

  const started = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'start', name: `E2E count ${N}` } });
  expect(started.ok()).toBeTruthy();
  recountId = (await started.json()).recount.id;
  const twice = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'start', name: 'second' } });
  expect(twice.status()).toBe(409);
});

test('shelf, sticker, box: a match is counted with no tap', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await page.goto('/recount');
  await scan(page, V(1));
  await expect(page.locator('.rcn-flash')).toContainText('Scan the shelf first');

  await scan(page, shelf.code);
  await expect(page.locator('.rcn-shelf-name')).toContainText(shelf.label || shelf.code);
  await expect(page).toHaveURL(new RegExp(`shelf=${shelf.code}`));

  await scan(page, V(1));
  const card = page.getByLabel('Check this pair');
  await expect(card).toContainText(SKU('A'));
  await expect(card.locator('.rcn-size-num')).toHaveText('9');
  expect((await item(V(1))).recount_id).toBeNull();          // looking is not counting

  await scan(page, UPC(1));
  await expect(page.locator('.rcn-flash--ok')).toContainText('Counted');
  await expect(card).toHaveCount(0);
  const a = await item(V(1));
  expect(Number(a.recount_id)).toBe(recountId);
  expect(a.status).toBe('in_stock');
  expect(a.location_code).toBe(shelf.code);

  // A refresh keeps the shelf.
  await page.reload();
  await expect(page.locator('.rcn-shelf-name')).toContainText(shelf.label || shelf.code);

  // The same sticker again: said, not counted twice.
  await scan(page, V(1));
  await expect(page.getByLabel('Already counted')).toContainText('Counted at');
  await page.getByRole('button', { name: /scanned twice/i }).click();
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(1)]))[0].n).toBe(1);
});

test('a sticker on the wrong shoe: old one retired, pair counted under a new sticker', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await page.goto(`/recount?shelf=${shelf.code}`);
  await expect(page.locator('.rcn-shelf-name')).toBeVisible();
  await scan(page, V(2));
  await expect(page.getByLabel('Check this pair')).toContainText(SKU('B'));
  await scan(page, UPC(3));                                   // the box is shoe C, size 11
  const differ = page.getByLabel('Sticker and box are different');
  await expect(differ).toContainText(SKU('B'));
  await expect(differ).toContainText(SKU('C'));
  expect(await item(V(2))).toBeTruthy();                      // nothing removed yet

  // Another sticker scanned while this pair is unanswered is refused.
  await scan(page, V(5));
  await expect(page.locator('.rcn-flash')).toContainText('Check the pair in your hand first');

  await differ.getByRole('button', { name: /The box is right/i }).click();
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText(V(2));
  await scan(page, V(5));                                     // an old sticker is not a new one
  await expect(page.locator('.rcn-flash')).toContainText('NEW 1ID sticker');
  await scan(page, R(1));
  await expect(page.locator('.rcn-flash--ok')).toContainText(`New sticker ${R(1)}`);

  expect(await item(V(2))).toBeUndefined();
  const [gone] = await q('SELECT reason FROM deleted_items WHERE vin = $1', [V(2)]);
  expect(gone.reason).toContain('Wrong sticker at recount');
  const n = await item(R(1));
  expect(n.sku).toBe(SKU('C')); expect(n.size).toBe('11'); expect(n.status).toBe('in_stock');
  expect(n.location_code).toBe(shelf.code); expect(Number(n.recount_id)).toBe(recountId);
  expect(n.cost).toBeNull();                                  // a different shoe: the old cost is not its cost
  const [b] = await q('SELECT kind FROM batches WHERE id = $1', [n.batch_id]);
  expect(b.kind).toBe('existing');
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [R(1)]))[0].status).toBe('assigned');

  // That sticker is used now.
  await scan(page, UPC(1));
  await expect(page.getByLabel('New sticker')).toContainText(SKU('A'));
  await page.waitForTimeout(1300);                            // past the double-trigger window: this is a deliberate second scan
  await scan(page, R(1));
  await expect(page.locator('.rcn-flash--err')).toContainText('already on another pair');
  // …and a fresh one works: a pair with no sticker, started from its box.
  await scan(page, R(2));
  await expect(page.locator('.rcn-flash--ok')).toContainText(`New sticker ${R(2)}`);
  const m = await item(R(2));
  expect(m.sku).toBe(SKU('A')); expect(m.size).toBe('9');
  expect((await q(`SELECT reason FROM recount_scans WHERE vin = $1 AND result = 'new_sticker'`, [R(2)]))[0].reason).toBe('no_sticker');
});

test('sold is not counted; shipped-on-the-shelf asks for a new sticker; a moved pair follows its shelf', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await page.goto(`/recount?shelf=${shelf.code}`);
  await expect(page.locator('.rcn-shelf-name')).toBeVisible();
  await scan(page, V(4));
  await expect(page.locator('.rcn-flash--err')).toContainText('SOLD');
  expect((await item(V(4))).recount_id).toBeNull();
  expect((await item(V(4))).status).toBe('sold');

  await scan(page, V(3));
  await expect(page.getByLabel('New sticker')).toContainText('already shipped');
  await page.getByLabel('New sticker').getByRole('button', { name: 'Cancel' }).click();
  expect((await item(V(3))).status).toBe('shipped');

  test.skip(!shelf2, 'only one shelf');
  await page.getByRole('button', { name: 'Next shelf' }).click();
  await scan(page, shelf2.code);
  await expect(page.locator('.rcn-shelf-name')).toContainText(shelf2.label || shelf2.code);
  await scan(page, V(1));
  await page.getByRole('button', { name: /on this shelf now/i }).click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('Moved');
  expect((await item(V(1))).location_code).toBe(shelf2.code);
});

test('two phones replacing the same wrong sticker: one wins, one pair is made', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  const wh = auth({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' });
  const add = (newVin) => request.post('/api/recount/scan', { headers: wh, data: {
    action: 'add', reason: 'wrong_sticker', vin: V(6), newVin, locationCode: shelf.code, shoe: { sku: SKU('G'), size: '7.5' } } });
  const res = await Promise.all([add(R(3)), add(R(4))]);
  expect(res.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE sku = $1', [SKU('G')]))[0].n).toBe(1);
  expect((await q('SELECT count(*)::int AS n FROM deleted_items WHERE vin = $1', [V(6)]))[0].n).toBe(1);
  // A size that is not a size is refused, not stored.
  const bad = await request.post('/api/recount/scan', { headers: wh, data: { action: 'add', reason: 'no_sticker', newVin: R(3), locationCode: shelf.code, shoe: { sku: SKU('G'), size: 'banana' } } });
  expect(bad.status()).toBe(400);
});

test('progress, lists, and closing takes out only what nobody scanned — then Undo puts it back', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'admin');
  await page.goto('/recount?tab=progress');
  await expect(page.locator('.rcn-tile.ok .rcn-tile-n').first()).toHaveText('4');

  const rem = await (await request.get(`/api/recount/report?list=remaining&id=${recountId}`, { headers: auth(ADMIN) })).json();
  const vins = rem.rows.map((r) => r.vin);
  expect(vins).toContain(V(5));
  for (const v of [V(1), V(3), V(4), R(1), R(2)]) expect(vins).not.toContain(v);

  const stale = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'CLOSE', expectNotFound: rem.rows.length + 1 } });
  expect(stale.status()).toBe(409);
  const noWord = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'yes', expectNotFound: rem.rows.length } });
  expect(noWord.status()).toBe(400);

  // On a developer's copy of production this would mark thousands of real pairs Missing.
  test.skip(rem.rows.length > 300, `${rem.rows.length} pairs in scope here — the close itself is exercised on CI's empty database`);
  await page.goto('/recount?tab=close');
  await page.getByPlaceholder('CLOSE').fill('close');
  await page.getByRole('button', { name: /Close the count — take/ }).click();
  await expect(page.getByLabel('Result')).toContainText('Not found');
  const e = await item(V(5));
  expect(e.status).toBe('missing'); expect(Number(e.recount_missing_id)).toBe(recountId);
  expect((await item(V(1))).status).toBe('in_stock');
  expect((await item(V(4))).status).toBe('sold');

  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Undo the close' }).click();
  await expect(page.getByLabel('Close the count')).toBeVisible();
  const back = await item(V(5));
  // It was "in stock" with no shelf on file; In Stock means on a shelf, so it comes back needing one.
  expect(back.status).toBe('needs_shelf'); expect(back.recount_missing_id).toBeNull();
});
