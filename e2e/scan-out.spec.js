// Scan Out (docs/context/scan-out.md) — every pair that leaves is scanned; each scan is saved
// at once (no submit), the pair goes to Shipped, and a wrong scan is taken back exactly.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990303-6${N}${n}`;
const SKU = `ESO${N}-001`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const WH2 = { uid: 'e2e-wh2', username: `e2e_wh2_${N}`, name: 'E2E Second Packer', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
let batchId; let boxBatchId;
const item = async (vin) => (await q('SELECT * FROM items WHERE vin = $1', [vin]))[0];
const post = async (request, u, data) => { const r = await request.post('/api/scan-out', { headers: auth(u), data }); return { status: r.status(), ...(await r.json()) }; };

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E scan out', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: boxBatchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('boxes', 'E2E scan out boxes', 'committed', 'e2e', now()) RETURNING id`);
  const mk = (n, size, status, extra = {}) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, added_to_intel_inv, synced_alias, synced_stockx, synced_shopify)
     VALUES ($1,$2,$3,$4,$5,$6,true,'manual','e2e',$7,$7,false,$7)`,
    [V(n), extra.batch ?? batchId, `E2E Scan Out Shoe ${N}`, SKU, size, status, !!extra.listed]);
  await mk(1, '9', 'needs_shelf', { listed: true });   // listed on II, Alias and Shopify
  await mk(2, '10', 'sold');                           // marked sold earlier: now it leaves
  await mk(3, '11', 'issue');                          // held: never by a scan
  await mk(4, '12', 'needs_shelf', { batch: boxBatchId });   // an empty shoe box
  await mk(5, '8', 'needs_shelf');
  await mk(6, '8.5', 'missing');                       // "Probably Sold", but here it is, leaving
  await mk(7, '7', 'returned');                        // back from a buyer, not checked in yet
  await mk(8, '7.5', 'shipped');                       // shipped some other way, never by a scan
});
test.afterAll(async () => {
  await q('DELETE FROM scan_outs WHERE vin = ANY($1)', [[1, 2, 3, 4, 5, 6, 7, 8].map(V)]);
  await q(`DELETE FROM scan_failures WHERE screen = 'scan-out' AND code LIKE $1`, [`SBM-990303-%${N}%`]);
  await q('DELETE FROM items WHERE batch_id = ANY($1)', [[batchId, boxBatchId]]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [[batchId, boxBatchId]]);
  await pool.end();
});

test('the endpoint: who may scan, what is refused, one scan = saved, a second scan says so', async ({ request }) => {
  expect((await post(request, PH, { vin: V(1) })).status).toBe(403);
  expect((await post(request, WH, { vin: '0123456789012' })).status).toBe(400);            // a box barcode
  expect((await post(request, WH, { vin: `SBM-990303-0${N}9` })).notFound).toBe(true);     // no pair wears it
  expect((await post(request, WH, { vin: V(3) })).status).toBe(409);                        // held for an issue
  expect((await post(request, WH, { vin: V(4) })).status).toBe(409);                        // an empty box
  expect((await item(V(3))).status).toBe('issue'); expect((await item(V(4))).status).toBe('needs_shelf');

  const r = await post(request, WH, { vin: V(1) });
  expect(r.status).toBe(200); expect(r.item.was).toBe('needs_shelf');
  const a = await item(V(1));
  expect(a.status).toBe('shipped');
  expect([a.added_to_intel_inv, a.synced_alias, a.synced_shopify]).toEqual([false, false, false]);   // delisted, as Mark Shipped does
  const again = await post(request, WH2, { vin: V(1) });
  expect(again.status).toBe(409); expect(again.already.by).toBe('E2E Warehouse');
  expect((await q('SELECT count(*)::int AS n FROM scan_outs WHERE vin = $1', [V(1)]))[0].n).toBe(1);

  // A returned pair is not shipped by a scan; a pair shipped some other way says so, and both leave a row.
  const ret = await post(request, WH, { vin: V(7) });
  expect(ret.status).toBe(409); expect(ret.error).toContain('Returned'); expect((await item(V(7))).status).toBe('returned');
  const other = await post(request, WH, { vin: V(8) });
  expect(other.status).toBe(409); expect(other.already.viaScan).toBe(false); expect(other.error).toContain('already marked Shipped');
  const logged = await q(`SELECT code, reason FROM scan_failures WHERE screen = 'scan-out' AND code = ANY($1) ORDER BY id`, [[V(3), V(4), V(7), V(8), V(1), `SBM-990303-0${N}9`]]);
  expect(logged.map((x) => x.reason).sort()).toEqual(['already_done', 'already_done', 'not_found', 'refused', 'refused', 'refused']);

  // Sold and Probably Sold pairs can leave too.
  expect((await post(request, WH, { vin: V(2) })).status).toBe(200);
  expect((await post(request, WH, { vin: V(6) })).item.was).toBe('missing');
  const ev = await q(`SELECT details FROM item_events WHERE item_id = $1 AND type = 'status_change' ORDER BY id DESC LIMIT 1`, [a.id]);
  expect(ev[0].details).toMatchObject({ status: 'shipped', from: 'needs_shelf', scanOut: true });
});

test('undo: only your own scan, puts the pair back exactly, and only the latest scan', async ({ request }) => {
  const [mine] = await q('SELECT id FROM scan_outs WHERE vin = $1', [V(1)]);
  // Another packer cannot take it back; an unknown scan is a 404.
  expect((await post(request, WH2, { undo: mine.id })).status).toBe(409);
  expect((await post(request, WH, { undo: 999999999 })).status).toBe(404);
  const u = await post(request, WH, { undo: mine.id });
  expect(u.status).toBe(200); expect(u.restored).toBe('needs_shelf');
  const a = await item(V(1));
  expect(a.status).toBe('needs_shelf');
  expect([a.added_to_intel_inv, a.synced_alias, a.synced_stockx, a.synced_shopify]).toEqual([true, true, false, true]);   // listing flags are back as they were
  expect((await post(request, WH, { undo: mine.id })).status).toBe(409);   // already taken back
  // An old scan is the admin's to take back.
  const [old] = await q('SELECT id FROM scan_outs WHERE vin = $1', [V(2)]);
  await q(`UPDATE scan_outs SET created_at = now() - interval '45 minutes' WHERE id = $1`, [old.id]);
  expect((await post(request, WH, { undo: old.id })).status).toBe(409);
  const late = await post(request, ADMIN, { undo: old.id });
  expect(late.restored).toBe('sold'); expect(late.flagsRestored).toBe(false);   // an old scan: status back, flags left clear
  expect((await item(V(2))).status).toBe('sold');
});

test('the page: scan, see it saved with no submit, undo the last one, and a bad scan is kept', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/scan-out');
  const box = page.getByLabel('Scan a sticker');
  await expect(page.getByTestId('so-mine').locator('.scanout-num')).toHaveText(/^\d+$/);   // today's numbers have loaded
  const before = Number(await page.getByTestId('so-mine').locator('.scanout-num').textContent());
  await box.fill(V(5)); await box.press('Enter');
  await expect(page.getByTestId('so-flash')).toContainText('Out ·');
  await expect(page.getByTestId('so-mine').locator('.scanout-num')).toHaveText(String(before + 1));
  await expect(page.getByTestId('so-list')).toContainText(V(5));
  expect((await item(V(5))).status).toBe('shipped');                 // saved already: there is no submit
  await expect(page.getByRole('button', { name: /^Save/ })).toHaveCount(0);

  // The same pair again, after the gun's double-read window: refused and kept on the list.
  await page.waitForTimeout(1300);
  await box.fill(V(5)); await box.press('Enter');
  await expect(page.getByTestId('so-fails')).toContainText('already scanned out');
  await box.fill('0123456789012'); await box.press('Enter');
  await expect(page.getByTestId('so-fails')).toContainText('is not a sticker');

  await page.getByTestId('so-undo-last').click();
  await expect(page.getByTestId('so-flash')).toContainText('Taken back');
  await expect(page.getByTestId('so-mine').locator('.scanout-num')).toHaveText(String(before));
  expect((await item(V(5))).status).toBe('needs_shelf');
});

test('Home has one Scan Out card in place of Mark Sold and Mark Shipped; the old pages still open', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/');
  await expect(page.getByText('Scan Out', { exact: true })).toBeVisible();
  await expect(page.getByText('Mark Sold', { exact: true })).toHaveCount(0);
  await page.goto('/shipped');
  await expect(page.getByText('Mark Shipped').first()).toBeVisible();
});
