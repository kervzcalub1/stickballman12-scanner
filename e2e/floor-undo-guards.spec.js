// Two take-back guards found in the Scan Out / Move Shoe page-guide QA (2026-12-25):
//  - a scan-out is not taken back when the pair's status was changed again after the scan
//    (it would put back a status and listing marks from before that change);
//  - a move is not taken back when the pair was counted after the move.
// And the scan field: scans made quickly line up, none is lost while one is being saved.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990707-7${N}${n}`;
const SKU = `EUG${N}-001`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = { authorization: `Bearer ${signToken(WH)}`, 'content-type': 'application/json' };
const call = async (request, path, data) => { const r = await request.post(path, { headers: auth, data }); return { status: r.status(), ...(await r.json()) }; };
const item = async (n) => (await q('SELECT * FROM items WHERE vin = $1', [V(n)]))[0];
let batchId; let sites;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  sites = (await q(`SELECT key FROM inbound_sites ORDER BY 1 LIMIT 2`)).map((r) => r.key);
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E undo guards', 'committed', 'e2e', now()) RETURNING id`);
  for (const n of [1, 2, 3, 4, 5]) {
    await q(`INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, inbound_site)
             VALUES ($1,$2,$3,$4,$5,'in_stock',true,'manual','e2e',$6)`, [V(n), batchId, `E2E Undo Guard Shoe ${N}`, SKU, String(7 + n), sites[0]]);
  }
});
test.afterAll(async () => {
  const vins = [1, 2, 3, 4, 5].map(V);
  await q('DELETE FROM scan_outs WHERE vin = ANY($1)', [vins]);
  await q('DELETE FROM shoe_moves WHERE vin = ANY($1)', [vins]);
  await q(`DELETE FROM scan_failures WHERE code = ANY($1)`, [vins]);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [batchId]);
  await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batches WHERE id = $1', [batchId]);
  await pool.end();
});

test('a scan-out is taken back normally, but not after the status was changed again', async ({ request }) => {
  // The ordinary case still works.
  const a = await call(request, '/api/scan-out', { vin: V(1) });
  expect(a.status).toBe(200);
  expect((await call(request, '/api/scan-out', { undo: a.scan.id })).status).toBe(200);
  expect((await item(1)).status).toBe('in_stock');

  // Scanned out, then the status is changed by another road and reads Shipped again.
  const b = await call(request, '/api/scan-out', { vin: V(2) });
  expect(b.status).toBe(200);
  expect((await call(request, '/api/items/bulk-status', { vins: [V(2)], status: 'sold' })).status).toBe(200);
  expect((await call(request, '/api/items/bulk-status', { vins: [V(2)], status: 'shipped' })).status).toBe(200);
  const undo = await call(request, '/api/scan-out', { undo: b.scan.id });
  expect(undo.status).toBe(409);
  expect(undo.error).toContain('changed again after that scan');
  expect((await item(2)).status).toBe('shipped');
});

test('a move is not taken back after the pair was counted', async ({ request }) => {
  test.skip(sites.length < 2, 'needs two saved locations');
  const m = await call(request, '/api/move-shoe', { vin: V(3), site: sites[1] });
  expect(m.status).toBe(200);
  await q(`UPDATE items SET recounted_at = now() + interval '1 second', recount_site = $2 WHERE vin = $1`, [V(3), sites[1]]);
  const undo = await call(request, '/api/move-shoe', { undo: m.move.id });
  expect(undo.status).toBe(409);
  expect(undo.error).toContain('counted after that move');
  expect((await item(3)).recount_site).toBe(sites[1]);
});

test('scans made faster than the server answers all go through, in order', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  // Every scan takes 600 ms to answer; the gun does not wait.
  await page.route('**/api/scan-out', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await new Promise((r) => setTimeout(r, 600));
    return route.continue();
  });
  await page.goto('/scan-out');
  await expect(page.getByTestId('so-mine')).not.toHaveText(/—/);
  const box = page.getByTestId('so-input');
  for (const n of [4, 5]) { await box.fill(V(n)); await box.press('Enter'); }
  await expect(box).toBeEnabled();
  await expect.poll(async () => [(await item(4)).status, (await item(5)).status], { timeout: 15000 }).toEqual(['shipped', 'shipped']);
  await expect(page.getByTestId('so-list')).toContainText(V(4));
  await expect(page.getByTestId('so-list')).toContainText(V(5));
});
