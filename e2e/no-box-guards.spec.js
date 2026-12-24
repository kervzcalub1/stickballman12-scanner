// The server guards behind the No Box pages (docs/context/no-box.md "Page-guide QA"):
// a stale screen or a second request must not spend one box twice, bring back a sold pair,
// or record the same swap as a failure.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990304-7${N}${String(n).padStart(2, '0')}`;
const SKU = `E2E-NBG-${N}`;
const UPC = `98${N}0001`.padEnd(12, '7');
const WH = { authorization: `Bearer ${signToken({ uid: 'e2e-nbg', username: 'e2e_nbg', name: 'E2E Guards', role: 'warehouse' })}` };
let batchId; let boxBatchId;

const item = async (vin) => (await q('SELECT * FROM items WHERE vin = $1', [vin]))[0];
const post = async (request, path, data) => {
  const r = await request.post(`/api/items/${path}`, { headers: WH, data });
  return { code_: r.status(), ...(await r.json()) };
};
const mk = async (n, status, { size = '9', sku = SKU, box = false, upc = null } = {}) => (await q(
  `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, upc)
   VALUES ($1,$2,$3,$4,$5,$6,$7,'manual','e2e',$8) RETURNING id`,
  [V(n), box ? boxBatchId : batchId, `E2E Guard Shoe ${N}`, sku, size, status, box, upc]))[0].id;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E no box guards', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: boxBatchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('boxes', 'E2E no box guards boxes', 'committed', 'e2e', now()) RETURNING id`);
});
test.afterAll(async () => {
  await q(`DELETE FROM scan_failures WHERE screen = 'box-swap' AND user_name = 'E2E Guards'`);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = ANY($1))', [[batchId, boxBatchId]]);
  await q('UPDATE items SET used_on_item_id = NULL WHERE batch_id = ANY($1)', [[batchId, boxBatchId]]);
  await q('DELETE FROM items WHERE batch_id = ANY($1)', [[batchId, boxBatchId]]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [[batchId, boxBatchId]]);
  await pool.end();
});

test('one empty box sent by two requests at once ends on exactly one pair', async ({ request }) => {
  await mk(1, 'no_box'); await mk(2, 'no_box');
  // Several boxes, so the race has more than one chance to show.
  for (let n = 10; n < 15; n += 1) await mk(n, 'needs_shelf', { box: true });
  for (let n = 10; n < 15; n += 1) {
    await q(`UPDATE items SET status = 'no_box', with_box = false WHERE vin = ANY($1)`, [[V(1), V(2)]]);
    const out = await Promise.all([V(1), V(2)].map((vin) => post(request, 'use-box', { vin, boxVin: V(n) })));
    expect(out.map((r) => r.code_).sort()).toEqual([200, 409]);
    expect(out.find((r) => r.code_ === 409).error).toContain('already been used');
    const pairs = await q('SELECT status FROM items WHERE vin = ANY($1)', [[V(1), V(2)]]);
    expect(pairs.map((p) => p.status).sort()).toEqual(['needs_shelf', 'no_box']);
    expect((await item(V(n))).status).toBe('used');
  }
});

test('use-box on a pair that is no longer No Box is refused and the box stays unused', async ({ request }) => {
  await mk(3, 'sold'); await mk(16, 'needs_shelf', { box: true });
  const r = await post(request, 'use-box', { vin: V(3), boxVin: V(16) });
  expect(r.code_).toBe(409);
  expect(r.error).toBe('This pair is not waiting for a box any more (it is Sold now), so no box was used. Refresh the list.');
  expect((await item(V(3))).status).toBe('sold');
  expect(await item(V(16))).toMatchObject({ status: 'needs_shelf', used_on_item_id: null });
});

test('box-found on a sold pair is refused and the pair stays sold', async ({ request }) => {
  const r = await post(request, 'box-found', { vin: V(3) });
  expect(r.code_).toBe(409);
  expect(r.error).toBe('This pair is not in the No Box queue any more (it is Sold now), so nothing was changed. Refresh the list.');
  expect(await item(V(3))).toMatchObject({ status: 'sold', with_box: false });
  await mk(4, 'no_box');
  expect((await post(request, 'box-found', { vin: V(4) })).code_).toBe(200);
  expect((await item(V(4))).status).toBe('needs_shelf');
});

test('box swap: a retry answers repeat, and a refused sticker leaves a row', async ({ request }) => {
  const id = Number(await mk(5, 'box_swap'));
  const bad = await post(request, 'box-swap', { itemId: id, vin: `E2E${N}` });
  expect(bad.code_).toBe(400);
  const taken = await post(request, 'box-swap', { itemId: id, vin: V(3) });
  expect(taken.code_).toBe(409);
  const logged = await q(`SELECT code, reason FROM scan_failures WHERE screen = 'box-swap' AND user_name = 'E2E Guards' ORDER BY id`);
  expect(logged).toEqual([{ code: `E2E${N}`, reason: 'not_a_vin' }, { code: V(3), reason: 'assigned' }]);

  const next = V(20);
  const first = await post(request, 'box-swap', { itemId: id, vin: next });
  expect(first.code_).toBe(200); expect(first.repeat).toBeUndefined();
  const again = await post(request, 'box-swap', { itemId: id, vin: next });
  expect(again).toMatchObject({ code_: 200, ok: true, repeat: true, from: V(5) });
  expect(again.item.vin).toBe(next);
  expect((await q(`SELECT count(*)::int AS n FROM item_events WHERE item_id = $1 AND type = 'box_swapped'`, [id]))[0].n).toBe(1);
  // A different sticker on a pair that is done keeps the old refusal.
  expect((await post(request, 'box-swap', { itemId: id, vin: V(21) })).code_).toBe(404);

  // Two sends of one swap at once: both succeed, one swap.
  const id2 = Number(await mk(6, 'box_swap'));
  const both = await Promise.all([1, 2].map(() => post(request, 'box-swap', { itemId: id2, vin: V(22) })));
  expect(both.map((r) => r.code_)).toEqual([200, 200]);
  expect(both.filter((r) => r.repeat)).toHaveLength(1);
});

test('set-upc: a UPC of another shoe needs force', async ({ request }) => {
  await mk(7, 'needs_shelf', { size: '10', upc: UPC });
  await mk(8, 'no_box', { size: '11' });
  const r = await post(request, 'set-upc', { vin: V(8), upc: UPC });
  expect(r).toMatchObject({ code_: 409, code: 'upc_other_shoe', other: { sku: SKU, size: '10', name: `E2E Guard Shoe ${N}` } });
  expect(r.error).toBe(`That UPC is already on file for E2E Guard Shoe ${N} size 10. Check the box. If the UPC is right, save it again to confirm.`);
  expect((await item(V(8))).upc).toBeNull();
  expect((await post(request, 'set-upc', { vin: V(8), upc: UPC, force: true })).code_).toBe(200);
  expect((await item(V(8))).upc).toBe(UPC);
  // The same shoe and size, with the SKU written differently, needs no confirming.
  await q('UPDATE items SET upc = NULL WHERE vin = $1', [V(8)]);
  await mk(9, 'no_box', { size: '10', sku: SKU.replace(/-/g, ' ').toLowerCase() });
  expect((await post(request, 'set-upc', { vin: V(9), upc: UPC })).code_).toBe(200);
});

test('event: ifStatus refuses a pair that moved on; without it nothing changes', async ({ request }) => {
  await mk(23, 'sold');
  const data = { vin: V(23), type: 'status_change', details: { status: 'needs_shelf', note: 'E2E return' } };
  const r = await post(request, 'event', { ...data, ifStatus: 'no_box' });
  expect(r).toMatchObject({ code_: 409, code: 'status_changed' });
  expect(r.error).toBe('This pair is Sold now, not Bought Without Box, so nothing was changed. Refresh the list.');
  expect((await item(V(23))).status).toBe('sold');
  expect((await post(request, 'event', data)).code_).toBe(200);
  expect((await item(V(23))).status).toBe('needs_shelf');
  expect((await post(request, 'event', { ...data, details: { status: 'no_box' }, ifStatus: 'in_stock' })).code_).toBe(200);
  expect((await item(V(23))).status).toBe('no_box');
});
