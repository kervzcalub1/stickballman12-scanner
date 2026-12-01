// A label removed from an order by mistake can be put back.
//
// 2026-12-02: PH removed a full box (label + declared contents) from PO-100142. Removal
// was a bare DELETE, so there was nothing to restore. Now po/label-remove archives the
// label and its lines first (deleted_po_boxes), and po/label-restore puts them back —
// whole for an archived label, label + tracking # only for one removed before the archive
// (all that survived of those is the note on the order).
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const token = (role) => ({ Authorization: `Bearer ${signToken({ uid: '424242', username: `e2e_${role}`, name: 'E2E Restore', role })}` });
const auth = token('ph_team');

const stamp = `${Date.now()}`;
const CODE = `PO-RESTORE-${stamp.slice(-6)}`;
const TRK = { one: `REST${stamp}A`, two: `REST${stamp}B`, old: `REST${stamp}C`, ui: `REST${stamp}D` };
const SKU = `E2E-RESTORE-${stamp.slice(-6)}`;
let po = null; let boxTwo = null; let lineIds = [];

test.describe.configure({ mode: 'serial' });

const mkBox = async (n, t) => Number((await q(
  `INSERT INTO po_boxes (po_id, box_number, tracking_number, status, label_page) VALUES ($1,$2,$3,'packed',$2) RETURNING id`,
  [po, n, t]))[0].id);

test.beforeAll(async () => {
  po = Number((await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope, date_of_purchase)
     VALUES ($1, 'E2E Restore Supplier', 'shipped', 2, 'box', '2026-12-01') RETURNING id`, [CODE]))[0].id);
  await mkBox(1, TRK.one);
  boxTwo = await mkBox(2, TRK.two);
  lineIds = (await q(
    `INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, unit_cost) VALUES
       ($1,$2,$3,'9','Restore Test Shoe',2,55.5), ($1,$2,$3,'10','Restore Test Shoe',3,55.5) RETURNING id`,
    [po, boxTwo, SKU])).map((r) => Number(r.id));
});

test.afterAll(async () => {
  await q('DELETE FROM deleted_po_boxes WHERE po_id = $1', [po]);
  await q('DELETE FROM po_comments WHERE po_id = $1', [po]);
  await q('DELETE FROM po_lines WHERE po_id = $1', [po]);
  await q('DELETE FROM po_boxes WHERE po_id = $1', [po]);
  await q('DELETE FROM purchase_orders WHERE id = $1', [po]);
  await pool.end();
});

const post = (request, path, data, headers = auth) => request.post(path, { headers, data });
const removed = async (request) => (await (await request.get(`/api/po/label-restore?poId=${po}`, { headers: auth })).json()).removed;

test('a removed label is archived with its contents, and Restore puts it back exactly', async ({ request }) => {
  const rm = await post(request, '/api/po/label-remove', { boxId: boxTwo, confirm: '2' });
  expect(rm.ok()).toBeTruthy();
  expect(await q('SELECT 1 FROM po_boxes WHERE id = $1', [boxTwo])).toHaveLength(0);
  expect(await q('SELECT 1 FROM po_lines WHERE po_box_id = $1', [boxTwo])).toHaveLength(0);

  const list = await removed(request);
  expect(list).toHaveLength(1);                       // the archive row, not also its note
  expect(list[0]).toMatchObject({ source: 'archive', box_number: 2, tracking: TRK.two, lines: 2, units: 5, by: 'E2E Restore' });
  expect(list[0].contents.map((l) => `${l.size}x${l.qty}`).sort()).toEqual(['10x3', '9x2']);

  // Warehouse can see the list but not restore; another order's id gets nowhere.
  expect((await post(request, '/api/po/label-restore', { poId: po, archiveId: list[0].archiveId }, token('warehouse'))).status()).toBe(403);
  expect((await post(request, '/api/po/label-restore', { poId: po + 999999, archiveId: list[0].archiveId })).status()).toBe(404);

  const res = await post(request, '/api/po/label-restore', { poId: po, archiveId: list[0].archiveId });
  expect(res.ok()).toBeTruthy();
  expect(await res.json()).toMatchObject({ boxNumber: 2, linesRestored: 2, unitsRestored: 5, contents: true });

  const box = (await q('SELECT * FROM po_boxes WHERE id = $1', [boxTwo]))[0];
  expect(box).toMatchObject({ box_number: 2, tracking_number: TRK.two, status: 'packed', label_page: 2 });
  const lines = await q('SELECT id, size, qty_expected, unit_cost FROM po_lines WHERE po_box_id = $1 ORDER BY id', [boxTwo]);
  expect(lines.map((l) => Number(l.id))).toEqual(lineIds);          // the same rows, same ids
  expect(lines.map((l) => [l.size, l.qty_expected, Number(l.unit_cost)])).toEqual([['9', 2, 55.5], ['10', 3, 55.5]]);

  expect(await removed(request)).toHaveLength(0);
  // Twice is refused rather than doubled.
  expect((await post(request, '/api/po/label-restore', { poId: po, archiveId: list[0].archiveId })).status()).toBe(404);
  const note = (await q(`SELECT body FROM po_comments WHERE po_id = $1 AND body LIKE '%restored%'`, [po]))[0];
  expect(note.body).toContain('2 line(s) / 5 pair(s)');
});

test('a label removed before the archive comes back from the order’s note — label and tracking # only', async ({ request }) => {
  // What the old code left behind: no row anywhere, just this note.
  await q(
    `INSERT INTO po_comments (po_id, kind, body, author_name, author_role)
     VALUES ($1, 'system', $2, 'Old Remover', 'ph_team')`,
    [po, `Label 7 (${TRK.old}) removed, with the 4 line(s) declared for it.`]);
  const list = await removed(request);
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ source: 'note', box_number: 7, tracking: TRK.old, lines: 4, contents: null, by: 'Old Remover' });

  // A number that isn't on the removed list can't be conjured into a label.
  expect((await post(request, '/api/po/label-restore', { poId: po, boxNumber: 8, tracking: 'MADEUP123' })).status()).toBe(404);

  const res = await post(request, '/api/po/label-restore', { poId: po, boxNumber: 7, tracking: TRK.old });
  expect(res.ok()).toBeTruthy();
  expect(await res.json()).toMatchObject({ boxNumber: 7, contents: false, linesRestored: 0 });
  const box = (await q('SELECT * FROM po_boxes WHERE po_id = $1 AND box_number = 7', [po]))[0];
  expect(box).toMatchObject({ tracking_number: TRK.old, status: 'pending' });
  expect(await removed(request)).toHaveLength(0);
  const note = (await q(`SELECT body FROM po_comments WHERE po_id = $1 AND body LIKE 'Label 7%restored%'`, [po]))[0];
  expect(note.body).toContain('entered again');
});

test('a tracking number that went onto another label blocks the restore, and a settled order refuses it', async ({ request }) => {
  const id = await mkBox(3, TRK.ui);
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1,$2,$3,'11',1)`, [po, id, SKU]);
  expect((await post(request, '/api/po/label-remove', { boxId: id, confirm: '3' })).ok()).toBeTruthy();
  const [row] = await removed(request);

  // Somebody re-added the parcel by hand as a new label in the meantime.
  const dupe = await mkBox(9, TRK.ui);
  let res = await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toContain('already label 9');
  await q('DELETE FROM po_boxes WHERE id = $1', [dupe]);

  await q(`UPDATE purchase_orders SET status = 'reconciled' WHERE id = $1`, [po]);
  res = await post(request, '/api/po/label-restore', { poId: po, archiveId: row.archiveId });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toContain('reconciled');
  await q(`UPDATE purchase_orders SET status = 'shipped' WHERE id = $1`, [po]);
});

test('on the order page: Removed labels lists it, shows its contents, and Restore brings it back', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/po-status?po=${po}`);
  const panel = page.getByTestId('po-removed-labels');
  await expect(panel).toContainText('Removed labels (1)');
  await expect(panel).toContainText(TRK.ui);
  await expect(panel).toContainText('1 line(s), 1 pair(s)');
  await panel.getByRole('button', { name: 'Show contents' }).click();
  await expect(panel).toContainText(SKU);
  await panel.getByRole('button', { name: 'Restore' }).click();
  await expect(panel).toContainText('is back on the order with its 1 line(s) / 1 pair(s)');
  await expect.poll(async () => (await q('SELECT 1 FROM po_boxes WHERE po_id = $1 AND tracking_number = $2', [po, TRK.ui])).length).toBe(1);
});
