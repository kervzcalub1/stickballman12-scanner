// The harder edges of restoring a removed label — each one a QA finding on the first cut
// (2026-12-02, Codex round 1): a reused number, a note used twice, two people pressing
// Restore together, box-contents-only boxes, store orders, a whole-order list, the
// pre-sell cap, and a labels file deleted in the meantime.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const auth = { Authorization: `Bearer ${signToken({ uid: '424243', username: 'e2e_ph', name: 'E2E Restore QA', role: 'ph_team' })}` };

const stamp = `${Date.now()}`;
const tag = stamp.slice(-6);
const SKU = `E2E-RSTQA-${tag}`;
const pos = [];
let seq = 0;
const trk = () => `RQA${stamp}${String.fromCharCode(65 + (seq++ % 26))}${seq}`;

const mkPo = async ({ status = 'shipped', scope = 'box', byStore = false } = {}) => {
  const id = Number((await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope, date_of_purchase, by_store)
     VALUES ($1, 'E2E Restore QA', $2, 1, $3, '2026-12-01', $4) RETURNING id`,
    [`PO-RSTQA${pos.length}-${tag}`, status, scope, byStore]))[0].id);
  pos.push(id);
  return id;
};
const mkBox = async (po, n, t, extra = {}) => Number((await q(
  `INSERT INTO po_boxes (po_id, box_number, tracking_number, status, po_store_id) VALUES ($1,$2,$3,'packed',$4) RETURNING id`,
  [po, n, t, extra.store ?? null]))[0].id);
const note = (po, n, t, lines = 3) => q(
  `INSERT INTO po_comments (po_id, kind, body, author_name, author_role) VALUES ($1,'system',$2,'Old Remover','ph_team')`,
  [po, `Label ${n} (${t || 'no tracking #'}) removed, with the ${lines} line(s) declared for it.`]);
const post = (request, path, data) => request.post(path, { headers: auth, data });
const removed = async (request, po) => (await (await request.get(`/api/po/label-restore?poId=${po}`, { headers: auth })).json()).removed;
const live = (po) => q('SELECT id, box_number, tracking_number, po_store_id, label_file_id, label_page FROM po_boxes WHERE po_id = $1 ORDER BY box_number', [po]);

test.afterAll(async () => {
  for (const id of pos) {
    await q('DELETE FROM deleted_po_boxes WHERE po_id = $1', [id]);
    await q('DELETE FROM po_comments WHERE po_id = $1', [id]);
    await q('DELETE FROM presell_box_lines WHERE po_box_id IN (SELECT id FROM po_boxes WHERE po_id = $1)', [id]);
    await q('DELETE FROM po_lines WHERE po_id = $1', [id]);
    await q('DELETE FROM po_boxes WHERE po_id = $1', [id]);
    await q('DELETE FROM po_label_files WHERE po_id = $1', [id]);
    await q('DELETE FROM po_stores WHERE po_id = $1', [id]);
    await q('DELETE FROM purchase_orders WHERE id = $1', [id]);
  }
  await pool.end();
});

test('an old label whose number is used by another parcel is still listed, and comes back on the end', async ({ request }) => {
  const po = await mkPo();
  const A = trk();
  await mkBox(po, 6, trk());
  await mkBox(po, 7, trk());                      // number 7 reused by a DIFFERENT parcel
  await note(po, 7, A);
  const list = await removed(request, po);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ source: 'note', box_number: 7, tracking: A });
  const res = await post(request, '/api/po/label-restore', { poId: po, boxNumber: 7, tracking: A });
  expect(res.ok()).toBeTruthy();
  expect(await res.json()).toMatchObject({ boxNumber: 8, wasNumber: 7, contents: false });
  const n = (await q(`SELECT body FROM po_comments WHERE po_id = $1 AND body LIKE '%restored%'`, [po]))[0];
  expect(n.body).toContain('as label 8');
});

test('one removal gives one restore — not again after the label is re-tracked and removed', async ({ request }) => {
  const po = await mkPo();
  const A = trk(); const B = trk();
  await mkBox(po, 1, trk());
  await note(po, 7, A);
  expect((await post(request, '/api/po/label-restore', { poId: po, boxNumber: 7, tracking: A })).ok()).toBeTruthy();
  const box = (await live(po)).find((b) => b.box_number === 7);
  await q('UPDATE po_boxes SET tracking_number = $2 WHERE id = $1', [box.id, B]);     // tracking corrected
  expect((await post(request, '/api/po/label-remove', { boxId: Number(box.id), confirm: '7' })).ok()).toBeTruthy();
  const list = await removed(request, po);
  expect(list.map((r) => [r.source, r.tracking])).toEqual([['archive', B]]);         // the old (7, A) note is spent
  expect((await post(request, '/api/po/label-restore', { poId: po, boxNumber: 7, tracking: A })).status()).toBe(404);
});

test('two people pressing Restore together get one label', async ({ request }) => {
  const po = await mkPo();
  const A = trk(); const B = trk();
  await mkBox(po, 1, trk());
  await note(po, 5, A);
  const both = await Promise.all([1, 2].map(() => post(request, '/api/po/label-restore', { poId: po, boxNumber: 5, tracking: A })));
  expect(both.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect((await live(po)).filter((b) => b.tracking_number === A)).toHaveLength(1);

  // And the archive kind, with two different labels after the same free number.
  const id = await mkBox(po, 9, B);
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1,$2,$3,'9',2)`, [po, id, SKU]);
  expect((await post(request, '/api/po/label-remove', { boxId: id, confirm: '9' })).ok()).toBeTruthy();
  const row = (await removed(request, po)).find((r) => r.tracking === B);
  const twice = await Promise.all([1, 2].map(() => post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId })));
  expect(twice.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect((await live(po)).filter((b) => b.tracking_number === B)).toHaveLength(1);
  expect(await q('SELECT 1 FROM po_lines WHERE po_box_id = $1', [id])).toHaveLength(1);
});

test('a parcel that is on the order again is not offered, and asking for it says where it is', async ({ request }) => {
  const po = await mkPo();
  const A = trk();
  await mkBox(po, 9, A);                          // somebody re-added it by hand as label 9
  await note(po, 4, A);
  expect(await removed(request, po)).toHaveLength(0);
  const res = await post(request, '/api/po/label-restore', { poId: po, boxNumber: 4, tracking: A });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toContain('already label 9');
});

test('a box holding only 📦 box-contents entries is listed and restored; an empty draft box is not listed', async ({ request }) => {
  const po = await mkPo({ scope: 'po' });
  await mkBox(po, 1, trk());
  const empty = await mkBox(po, 2, null);
  const full = await mkBox(po, 3, null);
  const ids = (await q(
    `INSERT INTO presell_box_lines (po_box_id, sku, size, qty) VALUES ($1,$2,'9',2), ($1,$2,'10',NULL) RETURNING id`, [full, SKU])).map((r) => Number(r.id));
  expect((await post(request, '/api/po/label-remove', { boxId: empty, confirm: '2' })).ok()).toBeTruthy();
  expect((await post(request, '/api/po/label-remove', { boxId: full, confirm: '3' })).ok()).toBeTruthy();
  const list = await removed(request, po);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ source: 'archive', box_number: 3, lines: 0 });
  expect(list[0].presell.map((l) => `${l.size}x${l.qty}`).sort()).toEqual(['10xnull', '9x2']);
  const res = await post(request, '/api/po/label-restore', { poId: po, archiveId: list[0].archiveId });
  expect(res.ok()).toBeTruthy();
  expect((await q('SELECT id FROM presell_box_lines WHERE po_box_id = $1 ORDER BY id', [full])).map((r) => Number(r.id))).toEqual(ids);
});

test('box contents are not put back past what the order lists for the size', async ({ request }) => {
  const po = await mkPo({ scope: 'po' });
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1,NULL,$2,'9',5)`, [po, SKU]);
  const a = await mkBox(po, 1, trk());
  const b = await mkBox(po, 2, trk());
  await q(`INSERT INTO presell_box_lines (po_box_id, sku, size, qty) VALUES ($1,$2,'9',5)`, [a, SKU]);
  expect((await post(request, '/api/po/label-remove', { boxId: a, confirm: '1' })).ok()).toBeTruthy();
  await q(`INSERT INTO presell_box_lines (po_box_id, sku, size, qty) VALUES ($1,$2,'9',5)`, [b, SKU]);   // the 5 moved to box 2
  const [row] = await removed(request, po);
  const res = await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toContain('10 in boxes but the order lists 5');
  expect(await removed(request, po)).toHaveLength(1);                 // still there to restore later
  await q(`UPDATE presell_box_lines SET qty = 0 + 1 WHERE po_box_id = $1`, [b]);
  await q(`DELETE FROM presell_box_lines WHERE po_box_id = $1`, [b]);
  expect((await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId })).ok()).toBeTruthy();
});

test('a box’s own list is not put back onto an order that now runs on a whole-order list', async ({ request }) => {
  const po = await mkPo({ status: 'draft' });
  await mkBox(po, 1, trk());
  const id = await mkBox(po, 2, trk());
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1,$2,$3,'9',2)`, [po, id, SKU]);
  expect((await post(request, '/api/po/label-remove', { boxId: id, confirm: '2' })).ok()).toBeTruthy();
  await q(`UPDATE purchase_orders SET manifest_scope = 'po' WHERE id = $1`, [po]);
  const [row] = await removed(request, po);
  const res = await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toContain('one list for the whole order');
  expect(await removed(request, po)).toHaveLength(1);
});

test('on a store order a label that lost its store asks for one, and keeps the one it had', async ({ request }) => {
  const po = await mkPo({ byStore: true });
  const [s1, s2] = (await q(`INSERT INTO po_stores (po_id, name) VALUES ($1,'Store A'), ($1,'Store B') RETURNING id`, [po])).map((r) => Number(r.id));
  const A = trk(); const B = trk();
  await note(po, 4, A);
  let res = await post(request, '/api/po/label-restore', { poId: po, boxNumber: 4, tracking: A });
  expect(res.status()).toBe(400);
  expect(await res.json()).toMatchObject({ needStore: true });
  expect(await live(po)).toHaveLength(0);
  res = await post(request, '/api/po/label-restore', { poId: po, boxNumber: 4, tracking: A, poStoreId: s2 });
  expect(res.ok()).toBeTruthy();
  expect(Number((await live(po))[0].po_store_id)).toBe(s2);

  const id = await mkBox(po, 5, B, { store: s1 });
  expect((await post(request, '/api/po/label-remove', { boxId: id, confirm: '5' })).ok()).toBeTruthy();
  const row = (await removed(request, po)).find((r) => r.tracking === B);
  expect((await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId })).ok()).toBeTruthy();
  expect(Number((await live(po)).find((b) => b.tracking_number === B).po_store_id)).toBe(s1);
});

test('a label whose labels file was deleted since is pointed at another file that still carries its page', async ({ request }) => {
  const po = await mkPo();
  const A = trk();
  await mkBox(po, 1, trk());
  const mkFile = async (name, map) => Number((await q(
    `INSERT INTO po_label_files (po_id, key, name, pages, page_map) VALUES ($1,$2,$3,3,$4::jsonb) RETURNING id`,
    [po, `e2e/${name}-${stamp}.pdf`, name, JSON.stringify(map)]))[0].id);
  const f1 = await mkFile('first', [{ tracking: A, page: 1 }]);
  const f2 = await mkFile('second', [{ tracking: 'OTHER', page: 1 }, { tracking: A, page: 2 }]);
  const id = await mkBox(po, 2, A);
  await q('UPDATE po_boxes SET label_file_id = $2, label_page = 1, label_page_end = 1 WHERE id = $1', [id, f1]);
  expect((await post(request, '/api/po/label-remove', { boxId: id, confirm: '2' })).ok()).toBeTruthy();
  await q('DELETE FROM po_label_files WHERE id = $1', [f1]);
  const [row] = await removed(request, po);
  expect((await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId })).ok()).toBeTruthy();
  const box = (await live(po)).find((b) => b.tracking_number === A);
  expect([Number(box.label_file_id), box.label_page]).toEqual([f2, 2]);
});

test('an edit that lands while the label is being removed is in the archive, not lost', async ({ request }) => {
  const po = await mkPo();
  await mkBox(po, 1, trk());
  const id = await mkBox(po, 2, trk());
  const line = Number((await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1,$2,$3,'9',2) RETURNING id`, [po, id, SKU]))[0].id);
  // Hold an uncommitted quantity edit, start the removal (it must wait on the line's
  // lock), then commit the edit: the archive has to carry 7, not the 2 it could read first.
  const c = await pool.connect();
  await c.query('BEGIN');
  await c.query('UPDATE po_lines SET qty_expected = 7 WHERE id = $1', [line]);
  const rm = post(request, '/api/po/label-remove', { boxId: id, confirm: '2' });
  await new Promise((r) => setTimeout(r, 600));
  await c.query('COMMIT');
  c.release();
  expect((await rm).ok()).toBeTruthy();
  const [row] = await removed(request, po);
  expect(row.units).toBe(7);
});
