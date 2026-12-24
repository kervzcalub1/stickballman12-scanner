// Save once (docs/context/receiving.md "Save once"). A single-batch save whose answer never
// reached the screen used to make a SECOND batch when the person pressed Submit again: the
// server had no way to know it was the same save. Now the screen sends a one-time code, and
// the same code answers with the batch that was already made.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { commitKeyHolder } from '../src/lib/commitKey.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SKU = `E2E-ONCE-${stamp}`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const WH2 = { uid: 'e2e-wh2', username: 'e2e_wh2', name: 'E2E Warehouse Two', role: 'warehouse' };
const hdr = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const item = (size) => ({ name: 'E2E Save Once Shoe', sku: SKU, size, upc: '', withBox: true, source: 'manual' });
const payload = (sizes, extra = {}) => ({
  kind: 'existing', noShelf: true, batch: { origin: 'E2E save once' }, items: sizes.map(item), ...extra,
});
const save = (request, data, u = WH) => request.post('/api/batches/commit', { headers: hdr(u), data });
const batchesOfSku = () => q(
  `SELECT b.id, b.batch_code, count(i.id)::int AS pairs FROM batches b JOIN items i ON i.batch_id = b.id
   WHERE i.sku = $1 GROUP BY b.id ORDER BY b.id`, [SKU]);

test.describe.configure({ mode: 'serial' });
test.afterAll(async () => {
  const ids = (await q('SELECT DISTINCT batch_id FROM items WHERE sku = $1', [SKU])).map((r) => r.batch_id);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE sku = $1)', [SKU]);
  await q('DELETE FROM items WHERE sku = $1', [SKU]);
  if (ids.length) await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  await pool.end();
});

test('the same save sent twice makes ONE batch and answers with the same 1IDs', async ({ request }) => {
  const key = `e2e-once-${stamp}-aaaaaaaa`;
  const a = await save(request, payload(['9', '10'], { commitKey: key }));
  expect(a.status()).toBe(200);
  const first = await a.json();
  expect(first.count).toBe(2);
  expect(first.repeat).toBeUndefined();

  const b = await save(request, payload(['9', '10'], { commitKey: key }));
  expect(b.status()).toBe(200);
  const again = await b.json();
  expect(again.repeat).toBe(true);
  expect(again.batchCode).toBe(first.batchCode);
  expect(again.vins).toEqual(first.vins);

  const rows = await batchesOfSku();
  expect(rows).toHaveLength(1);
  expect(rows[0].pairs).toBe(2);
});

test('two copies of the same save arriving together still make one batch', async ({ request }) => {
  const key = `e2e-once-${stamp}-bbbbbbbb`;
  const before = (await batchesOfSku()).length;
  const answers = await Promise.all([1, 2, 3].map(() => save(request, payload(['11'], { commitKey: key }))));
  const bodies = await Promise.all(answers.map((r) => r.json()));
  // Each copy either saved it, got the saved batch back, or was told to wait: never a second batch.
  for (let i = 0; i < answers.length; i++) {
    if (answers[i].status() === 409) expect(bodies[i].code).toBe('save_in_progress');
    else expect(answers[i].status()).toBe(200);
  }
  expect((await batchesOfSku()).length).toBe(before + 1);
  const codes = new Set(bodies.filter((x) => x.ok).map((x) => x.batchCode));
  expect(codes.size).toBe(1);
});

test('a code that is already used for a different list is refused in words, and saves nothing', async ({ request }) => {
  const key = `e2e-once-${stamp}-aaaaaaaa`; // the first test's code: 2 pairs
  const before = await batchesOfSku();
  const r = await save(request, payload(['9', '10', '12'], { commitKey: key }));
  expect(r.status()).toBe(409);
  const body = await r.json();
  expect(body.code).toBe('already_saved');
  expect(body.error).toContain(before[0].batch_code);
  expect(body.error).toContain('Nothing was saved again');
  expect(await batchesOfSku()).toEqual(before);
});

test('somebody else sending the same code does not get the first person\'s batch', async ({ request }) => {
  const key = `e2e-once-${stamp}-aaaaaaaa`;
  const before = await batchesOfSku();
  const r = await save(request, payload(['9', '10'], { commitKey: key }), WH2);
  expect(r.status()).toBe(409);
  expect((await r.json()).code).toBe('save_key_taken');
  expect(await batchesOfSku()).toEqual(before);
});

test('a save with no code, or a malformed one, still works as before (two saves, two batches)', async ({ request }) => {
  const before = (await batchesOfSku()).length;
  expect((await save(request, payload(['13']))).status()).toBe(200);
  expect((await save(request, payload(['13'], { commitKey: 'short' }))).status()).toBe(200);
  expect((await batchesOfSku()).length).toBe(before + 2);
});

test('the screen keeps one code for a retry and makes a new one when the list changes', () => {
  const h = commitKeyHolder();
  const k1 = h.take({ items: [1, 2] });
  expect(k1).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  expect(h.take({ items: [1, 2] })).toBe(k1);       // same save pressed again
  const k2 = h.take({ items: [1, 2, 3] });           // the list changed: a different save
  expect(k2).not.toBe(k1);
  h.done();                                          // it went through
  expect(h.take({ items: [1, 2, 3] })).not.toBe(k2);
});
