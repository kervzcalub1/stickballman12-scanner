// Order ledger, part 2 (docs/context/order-ledger.md, docs/context/scan-out.md): Scan Out ties
// each pair to its order, the platform's answer settles the units, orders to ship and the
// "Cancelled order" button. Every order and pair here is made by this spec; no Shopify, Alias or
// StockX call is made (the platform's answers are handed to the database functions directly).
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import * as DB from '../api/_lib/db.js';
import { styleFromTitle } from '../api/_lib/shopify.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-7);
const OID = `98${N}`;
const START = '2026-12-20T00:00:00Z';
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const WH2 = { uid: 'e2e-wh2', username: `e2e_wh2_${N}`, name: 'E2E Second Packer', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const code = (n) => `OS${N}-${100 + n}`;
const VPRE = `SBM-990505-${N.slice(-5)}`;
const TRK = (n) => `1ZE2E${N}${String(n).padStart(6, '0')}`;       // 18 characters, like a UPS number

let batchId; let prevStart; let vinNo = 0; let orderNo = 0;
async function pair(sku, size, over = {}) {
  vinNo += 1;
  const vin = `${VPRE}${String(vinNo).padStart(2, '0')}`;
  await q(`INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, original_sku, original_size)
           VALUES ($1,$2,'E2E ledger scan shoe',$3,$4,$5,true,'manual','e2e',$6,$7)`,
    [vin, batchId, sku, size, over.status || 'in_stock', over.osku || null, over.osize || null]);
  return vin;
}
// An order as the intake saves it: through applyOrderLedger, from a snapshot.
async function order({ platform = 'kc', sku, size = '10', qty = 1, trackings = [], createdAt = '2026-12-21T10:00:00Z', fulfilled = false, lines = null }) {
  orderNo += 1;
  const id = `${OID}${String(orderNo).padStart(2, '0')}`;
  const snapshot = {
    id, name: `#E${id}`, platform, platformOrderNo: `E2E-${platform.toUpperCase()}-${id}`, trackings, createdAt, updatedAt: '2026-12-21T10:00:05Z',
    cancelledAt: null, fulfilled, fulfillment: fulfilled ? 'FULFILLED' : 'UNFULFILLED',
    lines: lines || [{ id: 'L1', title: `E2E Ledger Shoe (${sku})`, variantTitle: size, sku: 'x', quantity: qty, currentQuantity: qty }],
  };
  const r = await DB.applyOrderLedger({ id, snapshot, start: START, styleOf: styleFromTitle });
  expect(r.applied).toBe(true);
  return { id, no: snapshot.platformOrderNo, snapshot };
}
const units = (id) => q('SELECT id::int AS id, state, released_reason, released_by, exception_reason, matched_by, matched_by_user, scan_out_id, item_id FROM order_units WHERE shopify_order_id = $1 ORDER BY id', [id]);
const item = async (vin) => (await q('SELECT id, status FROM items WHERE vin = $1', [vin]))[0];
const so = async (request, u, data) => { const r = await request.post('/api/scan-out', { headers: auth(u), data }); return { status: r.status(), ...(await r.json()) }; };
const stock = async (request, sku) => (await (await request.get(`/api/order-ledger?sku=${sku}`, { headers: auth(WH) })).json());
const fails = (c) => q(`SELECT reason, detail FROM scan_failures WHERE screen = 'scan-out' AND code = $1 ORDER BY id`, [c]);

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [prevStart] = await q(`SELECT value, updated_by FROM app_settings WHERE key = 'order_ledger_start'`);
  await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ('order_ledger_start', $1, 'e2e')
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [START]);
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E ledger scan', 'committed', 'e2e', now()) RETURNING id`);
});
test.afterAll(async () => {
  await q('DELETE FROM scan_outs WHERE vin LIKE $1', [`${VPRE}%`]);
  await q(`DELETE FROM scan_failures WHERE screen = 'scan-out' AND (code LIKE $1 OR code LIKE $2)`, [`${VPRE}%`, `%E2E${N}%`]);
  await q('DELETE FROM order_ledger_notes WHERE shopify_order_id LIKE $1', [`${OID}%`]);
  await q('DELETE FROM order_ledger_orders WHERE shopify_order_id LIKE $1', [`${OID}%`]);
  await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batches WHERE id = $1', [batchId]);
  await q(`DELETE FROM app_settings WHERE key = 'order_ledger_start'`);
  if (prevStart) await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ('order_ledger_start', $1, $2)`, [prevStart.value, prevStart.updated_by]);
  await pool.end();
});

test('a label, then the pair: matched by the label; the wrong pair is refused; a second pair is never bound; undo reopens', async ({ request }) => {
  const sku = code(1);
  const o = await order({ platform: 'stockx', sku, size: '9', trackings: [TRK(1)] });
  const right = await pair(sku, '9'); const wrong = await pair(sku, '10'); const second = await pair(sku, '9');
  expect((await so(request, PH, { label: TRK(1) })).status).toBe(403);

  // The label as a UPS barcode reads it (420 + ZIP in front) names the order and saves nothing.
  const lab = await so(request, WH, { label: `42017545${TRK(1)}` });
  expect(lab.status).toBe(200);
  expect(lab.order).toMatchObject({ platform: 'stockx', platformLabel: 'StockX', order: o.no });
  expect(lab.order.words).toContain('size 9');
  const unknown = await so(request, WH, { label: `1ZE2E${N}999999` });
  expect(unknown.status).toBe(404); expect(unknown.error).toContain('is not a sticker');
  expect((await fails(`1ZE2E${N}999999`)).map((f) => f.reason)).toEqual(['not_found']);

  // The wrong size: refused, nothing saved, and it says both shoes.
  const bad = await so(request, WH, { vin: wrong, label: TRK(1) });
  expect(bad.status).toBe(409); expect(bad.mismatch).toBe(true);
  expect(bad.error).toContain('This label is for E2E Ledger Shoe'); expect(bad.error).toContain('size 9');
  expect(bad.error).toContain('The pair you scanned is'); expect(bad.error).toContain('size 10');
  expect((await item(wrong)).status).toBe('in_stock');
  expect((await units(o.id))[0].state).toBe('open');
  expect((await fails(wrong)).map((f) => f.reason)).toEqual(['refused']);

  const ok = await so(request, WH, { vin: right, label: TRK(1) });
  expect(ok.status).toBe(200);
  expect(ok).toMatchObject({ orderState: 'matched', matchedBy: 'label', orderLeft: 0, order: { platform: 'stockx', order: o.no } });
  const [u] = await units(o.id);
  expect(u).toMatchObject({ state: 'shipped', matched_by: 'label', matched_by_user: null, scan_out_id: String(ok.scan.id) });
  expect((await item(right)).status).toBe('shipped');
  expect((await q('SELECT order_unit_id::int AS u, order_state, matched_by FROM scan_outs WHERE id = $1', [ok.scan.id]))[0]).toEqual({ u: u.id, order_state: 'matched', matched_by: 'label' });

  // The label again: its pair already left. A second pair is never bound to it, and an admin hears of it.
  const again = await so(request, WH, { label: TRK(1) });
  expect(again.status).toBe(409); expect(again.error).toContain(right); expect(again.error).toContain('Do not ship a second pair');
  const two = await so(request, WH2, { vin: second, label: TRK(1) });
  expect(two.status).toBe(409); expect(two.error).toContain(right); expect(two.error).toContain('Nothing was saved');
  expect((await item(second)).status).toBe('in_stock');
  const notes = await q('SELECT kind, vin, text FROM order_ledger_notes WHERE shopify_order_id = $1', [o.id]);
  expect(notes).toHaveLength(1); expect(notes[0]).toMatchObject({ kind: 'second_pair_for_label', vin: second });
  const desk = await (await request.get('/api/order-ledger?view=desk', { headers: auth(ADMIN) })).json();
  expect(desk.notes.some((n) => n.vin === second)).toBe(true);
  expect((await request.get('/api/order-ledger?view=desk', { headers: auth(WH) })).status()).toBe(403);

  // Undo: the pair is back, the unit is open again and holds no binding.
  const undo = await so(request, WH, { undo: ok.scan.id });
  expect(undo.status).toBe(200);
  expect((await units(o.id))[0]).toMatchObject({ state: 'open', matched_by: null, scan_out_id: null, item_id: null });
  expect((await item(right)).status).toBe('in_stock');
  expect((await stock(request, sku)).sizes.find((s) => s.size === '9')).toMatchObject({ on_hand: 2, committed: 1, available: 1 });
});

test('no label: one order without tracking is taken by elimination; two make the packer choose', async ({ request }) => {
  // One order, no tracking, and the pair is written "10M": the size NUMBER is what matches.
  const a = code(2);
  const one = await order({ platform: 'kc', sku: a, size: '10' });
  const p = await pair(a, '10M');
  const r = await so(request, WH, { vin: p });
  expect(r).toMatchObject({ status: 200, orderState: 'matched', matchedBy: 'elimination', order: { order: one.no } });
  expect((await units(one.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'elimination' });

  // A GS pair received under the men's code is found by its original code and size.
  const gs = code(3);
  const kid = await order({ platform: 'poizon', sku: gs, size: '7Y' });
  const gp = await pair(`MEN${N}`, '5.5', { osku: gs, osize: '7Y' });
  expect(await so(request, WH, { vin: gp })).toMatchObject({ status: 200, matchedBy: 'elimination', order: { order: kid.no } });

  // Two orders without tracking for one shoe and size: a dropdown, nothing saved until the pick.
  const b = code(4);
  const o1 = await order({ platform: 'kc', sku: b, size: '8' }); const o2 = await order({ platform: 'poizon', sku: b, size: '8' });
  const p1 = await pair(b, '8'); const p2 = await pair(b, '8'); const p3 = await pair(b, '8');
  const ask = await so(request, WH, { vin: p1 });
  expect(ask.status).toBe(409); expect(ask.scanLabel).toBe(false);
  expect(ask.choose.map((c) => [c.platform, c.order]).sort()).toEqual([['kc', o1.no], ['poizon', o2.no]].sort());
  expect(ask.choose[0]).toHaveProperty('ordered_at'); expect(ask.choose[0]).toHaveProperty('unit');
  expect(ask.error).toContain('Choose the order');
  expect((await item(p1)).status).toBe('in_stock');
  expect(await fails(p1)).toEqual([]);                       // a question is not a failed scan
  const want = ask.choose.find((c) => c.order === o2.no);
  const picked = await so(request, WH, { vin: p1, unit: want.unit });
  expect(picked).toMatchObject({ status: 200, matchedBy: 'picked', order: { platform: 'poizon', order: o2.no } });
  expect((await units(o2.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'picked', matched_by_user: 'E2E Warehouse' });
  // That unit is gone: a second packer who had the same list open is told, and gets what is left.
  const late = await so(request, WH2, { vin: p2, unit: want.unit });
  expect(late.status).toBe(409); expect(late.error).toContain('no longer waiting'); expect(late.choose.map((c) => c.order)).toEqual([o1.no]);
  expect((await item(p2)).status).toBe('in_stock');
  // One order is left, so the next pair is taken by elimination; the one after has no order.
  expect(await so(request, WH, { vin: p2 })).toMatchObject({ status: 200, matchedBy: 'elimination', order: { order: o1.no } });
  const none = await so(request, WH, { vin: p3 });
  expect(none).toMatchObject({ status: 200, orderState: 'no_order', order: null });
  expect((await item(p3)).status).toBe('shipped');             // shipping is never blocked
  const desk = await (await request.get('/api/order-ledger?view=desk', { headers: auth(ADMIN) })).json();
  expect(desk.noOrder.map((x) => x.vin)).toContain(p3);
  expect(desk.noOrder.map((x) => x.vin)).not.toContain(p2);
});

test('an order that has a label is never taken by elimination: label first, or the packer picks it', async ({ request }) => {
  const sku = code(5);
  const tracked = await order({ platform: 'temu', sku, size: '11', trackings: [TRK(5)] });
  const alias = await order({ platform: 'alias', sku, size: '11' });        // its label exists on the platform, not read yet
  const p = await pair(sku, '11');
  const ask = await so(request, WH, { vin: p });
  expect(ask.status).toBe(409); expect(ask.scanLabel).toBe(true);
  expect(ask.error).toContain('Scan the shipping label first');
  expect(ask.error).toContain(tracked.no); expect(ask.error).toContain(alias.no);
  expect(ask.choose).toHaveLength(2); expect(ask.choose.every((c) => c.tracked)).toBe(true);
  expect((await item(p)).status).toBe('in_stock');
  // The label cannot be scanned: the packer picks the order, and that is recorded with their name.
  const r = await so(request, WH, { vin: p, unit: ask.choose.find((c) => c.order === tracked.no).unit });
  expect(r).toMatchObject({ status: 200, matchedBy: 'picked' });
  expect((await units(tracked.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'picked', matched_by_user: 'E2E Warehouse' });
  expect((await units(alias.id))[0].state).toBe('open');
});

test('the platform says cancelled: before the scan the pair is free; after the scan it goes to a person, and clears when the pair is back', async ({ request }) => {
  const sku = code(6);
  const before = await order({ platform: 'stockx', sku, size: '9' });
  const after = await order({ platform: 'alias', sku, size: '9.5', trackings: [TRK(6)] });
  await pair(sku, '9'); const p = await pair(sku, '9.5');
  const size = async (s) => (await stock(request, sku)).sizes.find((x) => x.size === s);
  expect(await size('9')).toMatchObject({ on_hand: 1, committed: 1, available: 0 });

  // The first answer is saved (status, ship-by, the label's tracking number); the same answer again writes nothing.
  const waiting = { platform_status: 'CREATED', ship_state: 'to_ship', ship_by: '2026-12-25T00:00:00.000Z', tracking: TRK(60), carrier: 'UPS' };
  expect(await DB.applyPlatformRead({ id: before.id, info: waiting, start: START })).toMatchObject({ changed: true, ops: [] });
  expect(await DB.applyPlatformRead({ id: before.id, info: waiting, start: START })).toEqual({ changed: false });
  const [row] = await q('SELECT platform_status, ship_state, trackings, carrier, platform_read_at IS NOT NULL AS read FROM order_ledger_orders WHERE shopify_order_id = $1', [before.id]);
  expect(row).toEqual({ platform_status: 'CREATED', ship_state: 'to_ship', trackings: [TRK(60)], carrier: 'UPS', read: true });
  // The label the platform gave now finds the order.
  expect((await so(request, WH, { label: TRK(60) })).order.order).toBe(before.no);

  // Cancelled before any scan: the pair is given back.
  await DB.applyPlatformRead({ id: before.id, info: { ...waiting, platform_status: 'CANCELED', ship_state: 'cancelled' }, start: START });
  expect((await units(before.id))[0]).toMatchObject({ state: 'released', released_reason: 'platform_cancelled', released_by: 'platform' });
  expect(await size('9')).toMatchObject({ on_hand: 1, committed: 0, available: 1 });
  const cancelled = await so(request, WH, { label: TRK(60) });
  expect(cancelled.status).toBe(409); expect(cancelled.error).toContain('was cancelled'); expect(cancelled.error).toContain('Do not ship it');
  // An order that is settled is no longer on the list the platform read works through.
  expect((await DB.orderLedgerToRead()).map((x) => x.shopify_order_id)).not.toContain(before.id);
  expect((await DB.orderLedgerToRead()).map((x) => x.shopify_order_id)).toContain(after.id);

  // Cancelled AFTER the pair was scanned out: for a person, and not counted as committed.
  const scan = await so(request, WH, { vin: p, label: TRK(6) });
  expect(scan.status).toBe(200);
  await DB.applyPlatformRead({ id: after.id, info: { platform_status: 'ORDER_STATUS_CANCELED', ship_state: 'cancelled', ship_by: null, tracking: null, carrier: null }, start: START });
  expect((await units(after.id))[0]).toMatchObject({ state: 'exception', exception_reason: 'cancelled_after_scan' });
  expect(await size('9.5')).toBeUndefined();                  // no pair on hand and nothing committed: the size has no line
  const desk = await (await request.get('/api/order-ledger?view=desk', { headers: auth(ADMIN) })).json();
  expect(desk.exceptions.find((x) => x.platform_order_no === after.no)).toMatchObject({ exception_reason: 'cancelled_after_scan', vin: p });
  // The pair comes back into stock (the scan is taken back): the line clears with its reason.
  expect((await so(request, WH, { undo: scan.scan.id })).status).toBe(200);
  expect((await units(after.id))[0]).toMatchObject({ state: 'released', released_reason: 'cancelled_pair_back', released_by: 'E2E Warehouse', scan_out_id: null });
  expect(await size('9.5')).toMatchObject({ on_hand: 1, committed: 0, available: 1 });
});

test('the platform says shipped and no pair was scanned: it stays committed until an admin names the pair or closes it', async ({ request }) => {
  const sku = code(7);
  const o = await order({ platform: 'alias', sku, size: '12', qty: 2 });
  const left = await pair(sku, '12'); await pair(sku, '12'); const other = await pair(sku, '13');
  const size = async () => (await stock(request, sku)).sizes.find((x) => x.size === '12');
  expect(await size()).toMatchObject({ on_hand: 2, committed: 2, available: 0 });
  const r = await DB.applyPlatformRead({ id: o.id, info: { platform_status: 'ORDER_STATUS_IN_TRANSIT', ship_state: 'shipped', ship_by: null, tracking: TRK(7), carrier: 'UPS' }, start: START });
  expect(r.ops.map((x) => [x.state, x.exception_reason])).toEqual([['exception', 'shipped_no_scan'], ['exception', 'shipped_no_scan']]);
  // Still committed: two pairs are owed to our records.
  expect(await size()).toMatchObject({ on_hand: 2, committed: 2, available: 0 });
  const held = await stock(request, sku);
  expect(held.holds.map((h) => [h.platform_order_no, h.state])).toEqual([[o.no, 'exception'], [o.no, 'exception']]);

  const act = async (u, data) => { const x = await request.post('/api/order-ledger', { headers: auth(u), data }); return { status: x.status(), ...(await x.json()) }; };
  const [u1, u2] = await units(o.id);
  expect((await act(WH, { action: 'exception_close', unit: u1.id, note: 'x' })).status).toBe(403);
  expect((await act(ADMIN, { action: 'exception_pair', unit: u1.id, vin: left })).status).toBe(400);            // a note is required
  expect((await act(ADMIN, { action: 'exception_pair', unit: u1.id, vin: other, note: 'wrong size' })).status).toBe(409);
  expect((await item(other)).status).toBe('in_stock');
  // The admin names the pair that left: it is marked shipped the way a scan-out does it.
  expect((await act(ADMIN, { action: 'exception_pair', unit: u1.id, vin: left, note: 'Packed on the 22nd, the scan was missed.' })).status).toBe(200);
  expect((await item(left)).status).toBe('shipped');
  expect((await units(o.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'admin', matched_by_user: 'Alex', exception_reason: null });
  expect((await q('SELECT note, matched_by, unit_was FROM scan_outs WHERE vin = $1', [left]))[0]).toEqual({ note: 'Packed on the 22nd, the scan was missed.', matched_by: 'admin', unit_was: 'shipped_no_scan' });
  expect(await size()).toMatchObject({ on_hand: 1, committed: 1, available: 0 });
  // The other one is closed with a note: off Committed, no pair changed, reason and who kept.
  expect((await act(ADMIN, { action: 'exception_close', unit: u2.id, note: 'The buyer got one pair only.' })).status).toBe(200);
  const [, closed] = await q('SELECT state, released_reason, released_by, exception_note, exception_reason FROM order_units WHERE shopify_order_id = $1 ORDER BY id', [o.id]);
  expect(closed).toEqual({ state: 'released', released_reason: 'closed_by_admin', released_by: 'Alex', exception_note: 'The buyer got one pair only.', exception_reason: 'shipped_no_scan' });
  expect(await size()).toMatchObject({ on_hand: 1, committed: 0, available: 1 });
  expect((await act(ADMIN, { action: 'exception_close', unit: u2.id, note: 'again' })).status).toBe(409);

  // A pair scanned for an order the platform already called shipped settles it at the scan (no admin needed).
  const sku2 = code(8);
  const o2 = await order({ platform: 'stockx', sku: sku2, size: '9', trackings: [TRK(8)] });
  const p2 = await pair(sku2, '9');
  await DB.applyPlatformRead({ id: o2.id, info: { platform_status: 'SHIPPED', ship_state: 'shipped', ship_by: null, tracking: null, carrier: null }, start: START });
  expect((await units(o2.id))[0]).toMatchObject({ state: 'exception', exception_reason: 'shipped_no_scan' });
  const s = await so(request, WH, { vin: p2, label: TRK(8) });
  expect(s).toMatchObject({ status: 200, matchedBy: 'label' });
  expect((await units(o2.id))[0]).toMatchObject({ state: 'shipped', exception_reason: null });
  // Taken back: the platform still says shipped, so the pair is owed again.
  await so(request, WH, { undo: s.scan.id });
  expect((await units(o2.id))[0]).toMatchObject({ state: 'exception', exception_reason: 'shipped_no_scan', scan_out_id: null });
});

test('orders already waiting at switch-on, and a first read that fails', async () => {
  const sku = code(9);
  const early = '2026-12-18T10:00:00Z';                     // two days before the start
  const sg = await order({ platform: 'sg', sku, size: '9', createdAt: early, fulfilled: true, trackings: [TRK(9)] });
  expect((await units(sg.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'before_start' });
  expect((await q('SELECT ship_state, fulfillment_status FROM order_ledger_orders WHERE shopify_order_id = $1', [sg.id]))[0]).toEqual({ ship_state: 'shipped', fulfillment_status: 'FULFILLED' });
  const temu = await order({ platform: 'temu', sku, size: '9', createdAt: early });
  expect((await units(temu.id))[0].state).toBe('open');
  // Shopify marks it fulfilled later: it was made before the start, so it is history, not a missed scan.
  await DB.applyOrderLedger({ id: temu.id, snapshot: { ...temu.snapshot, updatedAt: '2026-12-22T00:00:00Z', fulfilled: true, fulfillment: 'FULFILLED' }, start: START, styleOf: styleFromTitle });
  expect((await units(temu.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'before_start' });
  // Alias / StockX come in open whatever Shopify says; the platform read settles them.
  const al = await order({ platform: 'alias', sku, size: '10', createdAt: early, fulfilled: true });
  const sx = await order({ platform: 'stockx', sku, size: '10', createdAt: early });
  expect((await units(al.id))[0].state).toBe('open');
  expect((await q('SELECT ship_state FROM order_ledger_orders WHERE shopify_order_id = $1', [al.id]))[0].ship_state).toBe(null);
  await DB.applyPlatformRead({ id: al.id, info: { platform_status: 'ORDER_STATUS_COMPLETED', ship_state: 'shipped', ship_by: null, tracking: null, carrier: null }, start: START });
  expect((await units(al.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'before_start', exception_reason: null });
  await DB.applyPlatformRead({ id: sx.id, info: { platform_status: 'CANCELED', ship_state: 'cancelled', ship_by: null, tracking: null, carrier: null }, start: START });
  expect((await units(sx.id))[0]).toMatchObject({ state: 'released', released_reason: 'platform_cancelled' });
  // More than 7 days before the start: never taken in.
  const old = await DB.applyOrderLedger({ id: `${OID}99`, snapshot: { ...sg.snapshot, id: `${OID}99`, createdAt: '2026-12-12T23:00:00Z' }, start: START, styleOf: styleFromTitle });
  expect(old).toEqual({ applied: false, reason: 'before_start' });
  // A later Shopify reading never wipes the tracking number the platform gave.
  const keep = await order({ platform: 'stockx', sku, size: '11' });
  await DB.applyPlatformRead({ id: keep.id, info: { platform_status: 'CREATED', ship_state: 'to_ship', ship_by: null, tracking: TRK(90), carrier: 'UPS' }, start: START });
  await DB.applyOrderLedger({ id: keep.id, snapshot: { ...keep.snapshot, updatedAt: '2026-12-22T00:00:00Z' }, start: START, styleOf: styleFromTitle });
  expect((await q('SELECT trackings, ship_state FROM order_ledger_orders WHERE shopify_order_id = $1', [keep.id]))[0]).toEqual({ trackings: [TRK(90)], ship_state: 'to_ship' });

  // A first read that fails: the order stays "not read", waits, and is tried again.
  const nf = await order({ platform: 'alias', sku, size: '12' });
  expect(await DB.failPlatformRead({ id: nf.id, error: 'The platform answered HTTP 404.', unreadable: true })).toEqual({ settled: false });
  expect((await q(`SELECT r.tries, o.platform_read_at, o.platform_read_error, r.next_read_at > now() AS waits
                     FROM order_ledger_orders o JOIN order_ledger_reads r USING (shopify_order_id) WHERE shopify_order_id = $1`, [nf.id]))[0])
    .toEqual({ tries: 1, platform_read_at: null, platform_read_error: 'The platform answered HTTP 404.', waits: true });
  expect((await units(nf.id))[0].state).toBe('open');
  // Over a week old and five "no such order" answers: it will not come back, so a person looks at it.
  await q(`UPDATE order_ledger_orders SET ordered_at = now() - interval '9 days' WHERE shopify_order_id = $1`, [nf.id]);
  await q(`UPDATE order_ledger_reads SET not_found = 4 WHERE shopify_order_id = $1`, [nf.id]);
  expect(await DB.failPlatformRead({ id: nf.id, error: 'The platform answered HTTP 404.', unreadable: true })).toEqual({ settled: true });
  expect((await units(nf.id))[0]).toMatchObject({ state: 'exception', exception_reason: 'platform_unreadable' });
});

test('Cancelled order: warehouse and admin, never PH; each reason releases the pairs and changes no pair', async ({ request }) => {
  const sku = code(10);
  const buyer = await order({ platform: 'kc', sku, size: '9', qty: 2 });
  const lost = await order({ platform: 'poizon', sku, size: '10' });
  const bad = await order({ platform: 'ebay', sku, size: '11' });
  const p = await pair(sku, '10'); const d = await pair(sku, '11');
  const get = async (u) => { const r = await request.get('/api/orders-to-ship', { headers: auth(u) }); return { status: r.status(), ...(await r.json()) }; };
  const cancel = async (u, id, reason) => { const r = await request.post('/api/orders-to-ship', { headers: auth(u), data: { cancel: id, reason } }); return { status: r.status(), ...(await r.json()) }; };
  expect((await get(PH)).status).toBe(403);
  expect((await cancel(PH, buyer.id, 'buyer')).status).toBe(403);
  expect((await units(buyer.id)).map((u) => u.state)).toEqual(['open', 'open']);

  const list = await get(WH);
  expect(list.status).toBe(200); expect(list.on).toBe(true);
  const mine = list.orders.filter((o) => o.id.startsWith(OID));
  expect(mine.find((o) => o.id === buyer.id)).toMatchObject({ platform: 'kc', platform_order_no: buyer.no });
  expect(mine.find((o) => o.id === buyer.id).units).toHaveLength(2);
  // Most urgent first: an order with a ship-by date comes before one with none.
  const withDate = mine.findIndex((o) => o.ship_by); const without = mine.findIndex((o) => !o.ship_by);
  if (withDate >= 0 && without >= 0) expect(withDate).toBeLessThan(without);

  expect((await cancel(WH, buyer.id, 'because')).status).toBe(400);
  const a = await cancel(WH, buyer.id, 'buyer');
  expect(a).toMatchObject({ status: 200, released: 2 }); expect(a.message).toContain('Its 2 pairs are no longer reserved.');
  expect((await units(buyer.id)).map((u) => [u.state, u.released_reason, u.released_by])).toEqual([['released', 'cancelled_buyer', 'E2E Warehouse'], ['released', 'cancelled_buyer', 'E2E Warehouse']]);
  expect((await cancel(WH, buyer.id, 'buyer')).status).toBe(409);            // nothing left to cancel

  const b = await cancel(WH, lost.id, 'not_found');
  expect(b.status).toBe(200); expect(b.message).toContain('Report the pair that cannot be found on Inventory');
  expect((await units(lost.id))[0]).toMatchObject({ state: 'released', released_reason: 'cancelled_not_found', released_by: 'E2E Warehouse' });
  const c = await cancel(ADMIN, bad.id, 'defective');
  expect(c.status).toBe(200); expect(c.message).toContain('Report the defective pair on Inbound Issues');
  expect((await units(bad.id))[0]).toMatchObject({ state: 'released', released_reason: 'cancelled_defective', released_by: 'Alex' });
  // No pair was touched by any of them.
  expect((await item(p)).status).toBe('in_stock'); expect((await item(d)).status).toBe('in_stock');
  expect((await q('SELECT count(*)::int AS n FROM scan_outs WHERE vin = ANY($1)', [[p, d]]))[0].n).toBe(0);
  expect((await get(WH)).orders.filter((o) => [buyer.id, lost.id, bad.id].includes(o.id))).toEqual([]);
  // A later Shopify reading does not reserve them again.
  await DB.applyOrderLedger({ id: lost.id, snapshot: { ...lost.snapshot, updatedAt: '2026-12-23T00:00:00Z' }, start: START, styleOf: styleFromTitle });
  expect((await units(lost.id))[0].state).toBe('released');

  // The buyer cancelled an order whose pair was already scanned out: that pair goes to an admin.
  const gone = await order({ platform: 'kc', sku, size: '12', qty: 2 });
  const gp = await pair(sku, '12');
  expect((await so(request, WH, { vin: gp })).status).toBe(200);
  const e = await cancel(WH, gone.id, 'buyer');
  expect(e).toMatchObject({ status: 200, released: 1, afterScan: 1 }); expect(e.message).toContain('already scanned out');
  expect((await units(gone.id)).map((u) => [u.state, u.exception_reason || u.released_reason]).sort()).toEqual([['exception', 'cancelled_after_scan'], ['released', 'cancelled_buyer']]);
});

test('with the start unset, Scan Out is what it was: no matching, no label, nothing recorded about an order', async ({ request }) => {
  const sku = code(11);
  const o = await order({ platform: 'kc', sku, size: '9' });
  const p = await pair(sku, '9');
  await q(`DELETE FROM app_settings WHERE key = 'order_ledger_start'`);
  try {
    // The answer is main's, key for key: no `ledger`, and no order fields on any scan.
    const get = async () => (await request.get('/api/scan-out', { headers: auth(WH) })).json();
    expect(await get()).not.toHaveProperty('ledger');
    const lab = await so(request, WH, { label: TRK(1) });
    expect(lab.status).toBe(400); expect(lab.notVin).toBe(true);
    const r = await so(request, WH, { vin: p });
    expect(r.status).toBe(200); expect(r).not.toHaveProperty('orderState');
    const MAIN = ['id', 'item_id', 'vin', 'sku', 'size', 'name', 'prev_status', 'username', 'user_name', 'created_at', 'undone_at', 'undone_by'];
    expect(Object.keys(r.scan).sort()).toEqual([...MAIN].sort());
    const mine = (await get()).mine.find((x) => x.vin === p);
    expect(Object.keys(mine).sort()).toEqual([...MAIN, 'fresh'].sort());
    expect((await q('SELECT order_unit_id, order_state, matched_by FROM scan_outs WHERE vin = $1', [p]))[0]).toEqual({ order_unit_id: null, order_state: null, matched_by: null });
    expect((await units(o.id))[0].state).toBe('open');
    const undone = await so(request, WH, { undo: r.scan.id });
    expect(Object.keys(undone.scan).sort()).toEqual([...MAIN].sort());
  } finally {
    await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ('order_ledger_start', $1, 'e2e') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [START]);
  }
});

const info = (ship_state, platform_status = ship_state) => ({ platform_status, ship_state, ship_by: null, tracking: null, carrier: null });
const due = async (now) => (await DB.orderLedgerToRead({ now })).map((x) => x.shopify_order_id);
const HOUR = 3600_000; const DAY = 24 * HOUR;

test('a cancellation frees a pair that "left with no scan": platform, Cancelled order, and Shopify cancel or delete', async ({ request }) => {
  const sku = code(20);
  const committed = async () => (await stock(request, sku)).sizes.reduce((n, z) => n + z.committed, 0);
  const shipped = async (platform, qty = 1) => {
    const o = await order({ platform, sku, size: '9', qty });
    await DB.applyPlatformRead({ id: o.id, info: info('shipped'), start: START });
    expect((await units(o.id)).map((u) => u.exception_reason)).toEqual(Array(qty).fill('shipped_no_scan'));
    return o;
  };
  const released = async (o, reason) => expect((await units(o.id))[0]).toMatchObject({ state: 'released', released_reason: reason, exception_reason: null });

  const a = await shipped('alias');
  await DB.applyPlatformRead({ id: a.id, info: info('cancelled'), start: START });
  await released(a, 'platform_cancelled');

  const b = await shipped('stockx');
  const press = (reason) => request.post('/api/orders-to-ship', { headers: auth(WH), data: { cancel: b.id, reason } });
  expect((await press('not_found')).status()).toBe(409);       // only the buyer's cancellation frees it
  expect((await press('buyer')).status()).toBe(200);
  expect((await units(b.id))[0]).toMatchObject({ state: 'released', released_reason: 'cancelled_buyer' });

  const c = await shipped('stockx');
  await DB.applyOrderLedger({ id: c.id, snapshot: { ...c.snapshot, updatedAt: '2026-12-22T00:00:00Z', cancelledAt: '2026-12-22T00:00:00Z' }, start: START, styleOf: styleFromTitle });
  await released(c, 'shopify_cancelled');

  const d = await shipped('alias');
  await DB.applyOrderLedger({ id: d.id, snapshot: { deleted: true }, start: START, styleOf: styleFromTitle });
  await released(d, 'shopify_deleted');
  expect(await committed()).toBe(0);
});

test('a shipped order is read once a day for 10 days, so a cancellation after "shipped" is heard', async () => {
  const sku = code(21);
  const o = await order({ platform: 'stockx', sku, size: '9', qty: 2, trackings: [TRK(21)] });
  const p = await pair(sku, '9');
  const t0 = Date.now();
  await DB.applyPlatformRead({ id: o.id, info: info('shipped'), start: START, now: t0 });
  expect(await due(t0 + HOUR)).not.toContain(o.id);
  expect(await due(t0 + DAY + 1000)).toContain(o.id);
  // The same answer again waits another day; a "to ship" answer never takes "shipped" back.
  await DB.applyPlatformRead({ id: o.id, info: info('to_ship', 'CREATED'), start: START, now: t0 + DAY + 1000 });
  expect((await q('SELECT ship_state FROM order_ledger_orders WHERE shopify_order_id = $1', [o.id]))[0].ship_state).toBe('shipped');
  expect(await due(t0 + DAY + 2 * HOUR)).not.toContain(o.id);
  // One pair is scanned out; then the platform says cancelled.
  const [u1] = await units(o.id);
  await DB.scanOutPair({ vin: p, who: WH, ledger: { unitId: u1.id } });
  await DB.applyPlatformRead({ id: o.id, info: info('cancelled'), start: START, now: t0 + 2 * DAY + 2000 });
  expect((await units(o.id)).map((u) => [u.state, u.exception_reason || u.released_reason])).toEqual([['exception', 'cancelled_after_scan'], ['released', 'platform_cancelled']]);
  expect(await due(t0 + 3 * DAY + 3000)).not.toContain(o.id);

  // Ten daily reads, then no more - however late somebody asks.
  const w = await order({ platform: 'alias', sku, size: '10' });
  let now = t0; let reads = 0;
  await DB.applyPlatformRead({ id: w.id, info: info('shipped'), start: START, now });
  for (let i = 0; i < 15; i += 1) {
    now += DAY + 60_000;
    if (!(await due(now)).includes(w.id)) continue;
    reads += 1;
    await DB.applyPlatformRead({ id: w.id, info: info('shipped'), start: START, now });
  }
  expect(reads).toBe(10);
  // A failed re-read waits a day, not minutes.
  const f = await order({ platform: 'alias', sku, size: '11' });
  await DB.applyPlatformRead({ id: f.id, info: info('shipped'), start: START, now: t0 });
  await DB.failPlatformRead({ id: f.id, error: 'The platform answered HTTP 500.', now: t0 + DAY + 1000 });
  expect(await due(t0 + DAY + 2 * HOUR)).not.toContain(f.id);
  expect(await due(t0 + 2 * DAY + 2000)).toContain(f.id);
});

test('what is read next is chosen in the database: due orders only, and 4,000 older ones starve nobody', async () => {
  const sku = code(22);
  const BULK = `${OID}B`;
  const t0 = Date.now();
  // 4,100 open orders, older than everything, read a moment ago.
  await q(`INSERT INTO order_ledger_orders (shopify_order_id, platform, ordered_at, ship_state, platform_read_at)
           SELECT $1 || g, 'alias', '1990-01-01', 'to_ship', now() FROM generate_series(1, 4100) g`, [BULK]);
  await q(`INSERT INTO order_ledger_reads (shopify_order_id, next_read_at)
           SELECT $1 || g, to_timestamp($2) FROM generate_series(1, 4100) g`, [BULK, (t0 + HOUR) / 1000]);
  try {
    const fresh = await order({ platform: 'alias', sku, size: '9' });
    const later = await order({ platform: 'stockx', sku, size: '9' });
    const soon = await order({ platform: 'alias', sku, size: '9' });
    const gone = await order({ platform: 'alias', sku, size: '9' });
    await DB.applyPlatformRead({ id: later.id, info: { ...info('to_ship'), ship_by: '2027-01-09T00:00:00Z' }, now: t0 - 2 * HOUR });
    await DB.applyPlatformRead({ id: soon.id, info: { ...info('to_ship'), ship_by: '2027-01-02T00:00:00Z' }, now: t0 - 2 * HOUR });
    await DB.applyPlatformRead({ id: gone.id, info: info('shipped'), now: t0 - 2 * DAY });
    const mine = [fresh.id, later.id, soon.id, gone.id];
    const got = await due(t0);
    expect(got.filter((id) => id.startsWith(BULK))).toEqual([]);
    expect(got.filter((id) => mine.includes(id))).toEqual([fresh.id, soon.id, later.id, gone.id]);
    // No StockX reads left today: StockX orders are not selected, so they take nobody's place.
    expect((await DB.orderLedgerToRead({ now: t0, stockxLeft: 0 })).map((x) => x.platform)).not.toContain('stockx');
    expect((await DB.orderLedgerToRead({ now: t0, limit: 1 })).filter((x) => x.platform === 'alias')).toHaveLength(1);

    // A read that changes nothing is still remembered in the database (so a restart does not read
    // everything again), and does not touch the order's own row (which every screen listens to).
    const version = async () => (await q('SELECT xmin::text AS v FROM order_ledger_orders WHERE shopify_order_id = $1', [soon.id]))[0].v;
    const before = await version();
    expect(await DB.applyPlatformRead({ id: soon.id, info: { ...info('to_ship'), ship_by: '2027-01-02T00:00:00Z' }, now: t0 })).toEqual({ changed: false });
    expect(await version()).toBe(before);
    expect(await due(t0 + 60_000)).not.toContain(soon.id);
    expect(await due(t0 + HOUR + 1000)).toContain(soon.id);
  } finally {
    await q('DELETE FROM order_ledger_orders WHERE shopify_order_id LIKE $1', [`${BULK}%`]);
  }
});

test('"unreadable" needs five "no such order" answers, not five failures of any kind', async () => {
  const sku = code(23);
  const o = await order({ platform: 'alias', sku, size: '9' });
  await q(`UPDATE order_ledger_orders SET ordered_at = now() - interval '9 days' WHERE shopify_order_id = $1`, [o.id]);
  const fail = (status) => DB.failPlatformRead({ id: o.id, error: `The platform answered HTTP ${status}.`, unreadable: status === 404 });
  for (const status of [500, 500, 0, 500, 404, 404, 500, 404, 404]) expect(await fail(status)).toEqual({ settled: false });
  expect((await units(o.id))[0].state).toBe('open');
  expect(await fail(404)).toEqual({ settled: true });
  expect((await units(o.id))[0]).toMatchObject({ state: 'exception', exception_reason: 'platform_unreadable' });
});

test('the StockX day cap is reserved in one statement: two servers cannot pass it', async () => {
  const day = '1999-01-01';
  await q('DELETE FROM order_ledger_stockx_days WHERE day = $1', [day]);
  try {
    expect(await DB.reserveStockxRead(day, 0)).toBe(false);
    const got = await Promise.all(Array.from({ length: 20 }, () => DB.reserveStockxRead(day, 7)));
    expect(got.filter(Boolean)).toHaveLength(7);
    expect(await DB.stockxReadsUsed(day)).toBe(7);
  } finally { await q('DELETE FROM order_ledger_stockx_days WHERE day = $1', [day]); }
});

test.describe('on a phone (390 px)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('Scan Out: label then pair; and the dropdown when two orders fit', async ({ page }) => {
    const sku = code(12);
    const lab = await order({ platform: 'stockx', sku, size: '9', trackings: [TRK(12)] });
    const o1 = await order({ platform: 'kc', sku, size: '10' }); const o2 = await order({ platform: 'poizon', sku, size: '10' });
    const p9 = await pair(sku, '9'); const p10 = await pair(sku, '10');
    await loginAs(page, 'warehouse');
    await page.goto('/scan-out');
    const box = page.getByLabel('Scan a sticker');
    await expect(page.getByTestId('so-mine').locator('.scanout-num')).toHaveText(/^\d+$/);
    await box.fill(TRK(12)); await box.press('Enter');
    await expect(page.getByTestId('so-label')).toContainText(`StockX order ${lab.no}`);
    await expect(page.getByTestId('so-label')).toContainText('Now scan the sticker on the pair for this label.');
    await box.fill(p9); await box.press('Enter');
    await expect(page.getByTestId('so-flash')).toContainText(`StockX ${lab.no}`);
    await expect(page.getByTestId('so-label')).toHaveCount(0);
    await expect(page.getByTestId('so-list')).toContainText(lab.no);

    await box.fill(p10); await box.press('Enter');
    const ask = page.getByTestId('so-pick');
    await expect(ask).toContainText('Choose the order this pair is for.');
    expect((await item(p10)).status).toBe('in_stock');
    const dd = ask.getByLabel('Order for this pair');
    await expect(dd.locator('option')).toHaveCount(3);
    await expect(ask.getByRole('button', { name: 'Scan out for this order' })).toBeDisabled();
    await dd.selectOption({ label: await dd.locator('option', { hasText: o2.no }).textContent() });
    await ask.getByRole('button', { name: 'Scan out for this order' }).click();
    await expect(page.getByTestId('so-flash')).toContainText(`POIZON ${o2.no}`);
    await expect(ask).toHaveCount(0);
    expect((await units(o2.id))[0]).toMatchObject({ state: 'shipped', matched_by: 'picked' });
    expect((await units(o1.id))[0].state).toBe('open');
    // Nothing is wider than the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test('Orders to Ship: on Home for the warehouse, the list, search, and Cancelled order', async ({ page }) => {
    const sku = code(13);
    const o = await order({ platform: 'kc', sku, size: '9' });
    await q(`UPDATE order_ledger_orders SET ship_by = now() - interval '3 hours', trackings = $2::text[] WHERE shopify_order_id = $1`, [o.id, [TRK(13)]]);
    await loginAs(page, 'warehouse');
    await page.goto('/');
    await expect(page.getByText('Orders to Ship', { exact: true })).toBeVisible();
    await page.goto('/orders-to-ship');
    await page.getByLabel('Search the orders to ship').fill(o.no);
    const row = page.getByTestId('ots-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('KicksCrew'); await expect(row).toContainText('size 9');
    await expect(row.locator('.ots-late')).toContainText('late');
    await expect(row.locator('.trk-link')).toHaveAttribute('href', /ups\.com/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await row.getByRole('button', { name: 'Cancelled order' }).click();
    await expect(row.getByRole('button', { name: 'Record the cancellation' })).toBeDisabled();
    await row.getByLabel('We could not find the pair.').check();
    await row.getByRole('button', { name: 'Record the cancellation' }).click();
    await expect(page.getByTestId('ots-done')).toContainText('Report the pair that cannot be found on Inventory');
    await expect(page.getByTestId('ots-row')).toHaveCount(0);
    expect((await units(o.id))[0]).toMatchObject({ state: 'released', released_reason: 'cancelled_not_found' });
  });
});

test('Order Ledger (admin): committed shows the orders that hold the pairs; exceptions and pairs with no order are listed', async ({ page }) => {
  const sku = code(14);
  const o = await order({ platform: 'kc', sku, size: '9' });
  await pair(sku, '9');
  await loginAs(page, 'admin');
  await page.goto(`/order-ledger?sku=${sku}`);
  const sizes = page.getByTestId('ol-sizes');
  await expect(sizes).toContainText('show the orders');
  await sizes.getByRole('button', { name: /show the orders/ }).click();
  await expect(page.getByTestId('ol-holds')).toContainText(o.no);
  await expect(page.getByTestId('ol-exception').first()).toBeVisible();      // left by the tests above
  await expect(page.getByTestId('ol-no-order')).toContainText(VPRE);
  await expect(page.getByRole('heading', { name: 'Orders to ship' })).toBeVisible();
});
