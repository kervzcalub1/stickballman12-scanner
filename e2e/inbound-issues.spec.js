// Inbound Issues (docs/context/inbound-issues.md).
//
// The owner's ask: a damaged parcel or a wrong pair recorded at receiving sat on a shelf
// until the owner visited. Now each recorded problem is a CASE: PH is told, one person
// takes it, works it with the supplier, and resolves it — and a flagged pair is HELD off
// listing until then. These tests drive the whole loop through the API, then check the
// page renders a case with the facts a refund claim needs.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SKU = `E2E-II-${stamp}`;
const SUPPLIER = `E2E II Supplier ${stamp}`;
const TRACK = `E2EII${stamp}`;
// Numeric uids: a case is owned by a users row id (the env logins can't own one).
const WH_USER = { uid: 990101, username: 'e2e_ii_wh', name: 'E2E II Brent', role: 'warehouse' };
const PH_USER = { uid: 990102, username: 'e2e_ii_ph', name: 'E2E II Ruby', role: 'ph_team' };
const PH2_USER = { uid: 990103, username: 'e2e_ii_ph2', name: 'E2E II Quincy', role: 'ph_team' };
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const WH = auth(WH_USER); const PH = auth(PH_USER); const PH2 = auth(PH2_USER);

test.afterAll(async () => {
  const batches = await q('SELECT id FROM batches WHERE supplier_name = $1', [SUPPLIER]);
  for (const { id } of batches) {
    await q('DELETE FROM inbound_issues WHERE batch_id = $1', [id]);
    const items = await q('SELECT id FROM items WHERE batch_id = $1', [id]);
    for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
    await q('DELETE FROM items WHERE batch_id = $1', [id]);
    await q('DELETE FROM shipment_issues WHERE batch_id = $1', [id]);
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [id]);
    await q('DELETE FROM batches WHERE id = $1', [id]);
  }
  await q(`DELETE FROM inbound_issues WHERE supplier = $1`, [SUPPLIER]);
  await q(`DELETE FROM deleted_items WHERE sku = $1`, [SKU]).catch(() => {});
  await q(`DELETE FROM suppliers WHERE name = $1`, [SUPPLIER]);
  await pool.end();
});

const action = (request, id, act, extra = {}, headers = PH) =>
  request.post('/api/inbound-issues/action', { headers, data: { id, action: act, ...extra } });

test('receiving issues open cases, hold the flagged pairs, and PH works them to resolved', async ({ request, page }) => {
  // The first API call on a fresh dev server compiles the handlers (~10–25 s) — not the feature.
  test.setTimeout(120_000);
  // Two pairs, each flagged; one shipment issue; one key note (not a case); one no-box defect (not a case).
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 3 } })).json();
  expect(vins).toHaveLength(3);
  const [vKeep, vBack, vNoBox] = vins;
  const commit = await request.post('/api/batches/commit', {
    headers: WH,
    data: {
      batch: { supplier: SUPPLIER, tracking: TRACK, manifestReceived: true },
      items: [vKeep, vBack, vNoBox].map((vin, i) => ({ name: 'E2E II Runner', sku: SKU, size: String(9 + i), vin, cost: 100 + i, withBox: true })),
      issues: [
        { type: 'shortfall', description: 'two pairs missing', expectedCount: 5, receivedCount: 3, photos: ['https://example.com/parcel.jpg'] },
        { type: 'note', description: 'carton re-taped' },
      ],
      unitIssues: [
        { vin: vKeep, type: 'crease', note: 'light toe crease', photos: ['https://example.com/crease.jpg'] },
        { vin: vBack, type: 'wrong_item', note: 'left shoe is a 10' },
        { vin: vNoBox, type: 'no_box', note: '' },
      ],
    },
  });
  expect(commit.status()).toBe(200);
  const res = await commit.json();
  expect(res.inboundIssues).toHaveLength(3); // shortfall + crease + wrong item — never the note or the no-box

  const cases = await q('SELECT * FROM inbound_issues WHERE id = ANY($1::bigint[]) ORDER BY id', [res.inboundIssues]);
  const ship = cases.find((c) => c.scope === 'shipment');
  const keep = cases.find((c) => c.vin === vKeep);
  const back = cases.find((c) => c.vin === vBack);
  expect(ship).toMatchObject({ type: 'shortfall', supplier: SUPPLIER, tracking_number: TRACK, expected_count: 5, received_count: 3, status: 'open', reported_by: WH_USER.name });
  expect(ship.photos).toEqual(['https://example.com/parcel.jpg']);
  expect(keep).toMatchObject({ scope: 'pair', type: 'crease', sku: SKU, size: '9', held_from_status: 'needs_shelf' });
  expect(Number(keep.cost)).toBe(100);

  // Flagged pairs are held; the no-box pair follows the No Box rules, not a case.
  const status = async (vin) => (await q('SELECT status FROM items WHERE vin = $1', [vin]))[0]?.status;
  expect(await status(vKeep)).toBe('issue');
  expect(await status(vBack)).toBe('issue');
  expect(await status(vNoBox)).toBe('no_box');

  // The floor can't own a case.
  expect((await action(request, ship.id, 'claim', {}, WH)).status()).toBe(403);

  // One owner: the first to take it gets it; the second is told who has it.
  expect((await action(request, ship.id, 'claim')).status()).toBe(200);
  const second = await action(request, ship.id, 'claim', {}, PH2);
  expect(second.status()).toBe(409);
  expect((await second.json()).error).toContain(PH_USER.name);

  // Waiting on the supplier with their reference, then a job for the warehouse, done by the floor.
  expect((await action(request, ship.id, 'waiting', { supplierRef: 'RMA-77', note: 'emailed for refund' })).status()).toBe(200);
  expect((await action(request, ship.id, 'ask_warehouse', { task: 'keep the carton for the claim' })).status()).toBe(200);
  const listWh = await (await request.get('/api/inbound-issues/list?view=warehouse', { headers: WH })).json();
  expect(listWh.rows.some((r) => r.id === Number(ship.id))).toBe(true);
  expect(listWh.canWork).toBe(false);
  expect((await action(request, ship.id, 'warehouse_done', { note: 'carton kept' }, WH)).status()).toBe(200);

  // Resolve: a refund needs its amount.
  expect((await action(request, ship.id, 'resolve', { outcome: 'refund' })).status()).toBe(400);
  const r1 = await (await action(request, ship.id, 'resolve', { outcome: 'refund', refundAmount: '210.50', note: 'refunded to card' })).json();
  expect(r1.row).toMatchObject({ status: 'resolved', outcome: 'refund', refund_amount: 210.5, supplier_ref: 'RMA-77', owner: PH_USER.name });

  // A pair case must say what becomes of the pair. Keep → back to needs_shelf.
  expect((await action(request, keep.id, 'claim', {}, PH2)).status()).toBe(200);
  expect((await action(request, keep.id, 'resolve', { outcome: 'partial_refund', refundAmount: 20 }, PH2)).status()).toBe(400);
  const r2 = await (await action(request, keep.id, 'resolve', { outcome: 'partial_refund', refundAmount: 20, disposition: 'keep' }, PH2)).json();
  expect(r2.pair).toMatchObject({ released: vKeep, status: 'needs_shelf' });
  expect(await status(vKeep)).toBe('needs_shelf');

  // Returned → the pair leaves the inventory through the Deleted archive.
  const r3 = await (await action(request, back.id, 'resolve', { outcome: 'replacement', disposition: 'returned', note: 'shipped back' })).json();
  expect(r3.pair).toMatchObject({ removed: vBack });
  expect(await status(vBack)).toBeUndefined();
  expect(r3.row.item_id).toBeNull();
  expect(r3.row.vin).toBe(vBack); // the record keeps what it was about

  // The trail says who did what.
  const got = await (await request.get(`/api/inbound-issues/get?id=${ship.id}`, { headers: PH })).json();
  expect(got.row.events.map((e) => e.action)).toEqual(['reported', 'claim', 'waiting', 'warehouse_task', 'warehouse_done', 'resolved']);

  // The page shows a case with the claim facts.
  const t = signToken(PH_USER);
  await page.addInitScript((tok) => {
    sessionStorage.setItem('sb_session_token', tok);
    sessionStorage.setItem('sb_user', JSON.stringify({ username: 'e2e_ii_ph', name: 'E2E II Ruby', role: 'ph_team' }));
  }, t);
  await page.goto(`/ph/inbound-issues?id=${ship.id}`);
  const card = page.locator(`#case-${ship.id}`);
  await expect(card).toBeVisible();
  await expect(card).toContainText('Short count');
  await expect(card).toContainText(SUPPLIER);
  await expect(card).toContainText(TRACK);
  await expect(card).toContainText('Refunded');
  await expect(card).toContainText('$210.50');
});

test('a problem found after receiving is reported by VIN and opens a held case', async ({ request }) => {
  const { vins: [vin] } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 1 } })).json();
  const c = await request.post('/api/batches/commit', {
    headers: WH,
    data: { batch: { supplier: SUPPLIER, tracking: `${TRACK}B`, manifestReceived: true }, items: [{ name: 'E2E II Runner', sku: SKU, size: '12', vin, withBox: true }] },
  });
  expect((await c.json()).inboundIssues).toEqual([]);

  expect((await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'pair', vin: 'NOT-A-VIN', type: 'crease' } })).status()).toBe(400);
  const rep = await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'pair', vin, type: 'glue', description: 'glue stains on the heel' } });
  expect(rep.status()).toBe(200);
  const { row } = await rep.json();
  expect(row).toMatchObject({ scope: 'pair', vin, type: 'glue', status: 'open', supplier: SUPPLIER, tracking_number: `${TRACK}B` });
  expect((await q('SELECT status FROM items WHERE vin = $1', [vin]))[0].status).toBe('issue');
  // …and the pair's own history carries the defect, as if it had been flagged at receiving.
  const ev = await q(`SELECT e.type FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 ORDER BY e.id`, [vin]);
  expect(ev.map((e) => e.type)).toContain('issue');

  // A shipment report finds the delivery by its tracking number.
  const rs = await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'shipment', code: `${TRACK}B`.toLowerCase(), type: 'damaged_package' } });
  expect(rs.status()).toBe(200);
  expect((await rs.json()).row).toMatchObject({ scope: 'shipment', type: 'damaged_package', supplier: SUPPLIER });
});

test('a held pair moves only through its case — every other status path refuses it', async ({ request }) => {
  const { vins: [vin] } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 1 } })).json();
  const c = await (await request.post('/api/batches/commit', {
    headers: WH,
    data: { batch: { supplier: SUPPLIER, tracking: `${TRACK}C`, manifestReceived: true },
      items: [{ name: 'E2E II Runner', sku: SKU, size: '13', vin, cost: 150, withBox: true }],
      unitIssues: [{ vin, type: 'dirty', note: 'stained toe box' }] },
  })).json();
  const [caseId] = c.inboundIssues;
  const refused = async (res) => { expect(res.status()).toBe(409); expect((await res.json()).error).toContain(`case #${caseId}`); };
  await refused(await request.post('/api/items/bulk-status', { headers: WH, data: { vins: [vin], status: 'needs_shelf' } }));
  await refused(await request.post('/api/items/bulk-status', { headers: WH, data: { vins: [vin], status: 'sold' } }));
  await refused(await request.post('/api/items/event', { headers: WH, data: { vin, type: 'status_change', details: { status: 'needs_shelf' } } }));
  await refused(await request.post('/api/items/rescale', { headers: WH, data: { vin, status: 'needs_shelf' } }));
  await refused(await request.post('/api/items/box-found', { headers: WH, data: { vin } }));
  await refused(await request.post('/api/items/delete', { headers: WH, data: { vins: [vin], reason: 'miscount' } }));
  expect((await q('SELECT status, restock_pending FROM items WHERE vin = $1', [vin]))[0]).toMatchObject({ status: 'issue', restock_pending: false });

  // Reporting the same problem again points at the open case instead of opening a twin.
  const dup = await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'pair', vin, type: 'dirty' } });
  expect(dup.status()).toBe(409);
  expect((await dup.json()).caseId).toBe(caseId);

  // Claimed vs came back: a short refund stays visible after it is resolved.
  expect((await action(request, caseId, 'claim')).status()).toBe(200);
  expect((await action(request, caseId, 'waiting', { claimAmount: '150' })).status()).toBe(200);
  const r = await (await action(request, caseId, 'resolve', { outcome: 'partial_refund', refundAmount: 40, disposition: 'keep' })).json();
  expect(r.row).toMatchObject({ claim_amount: 150, refund_amount: 40 });
  expect(r.pair).toMatchObject({ released: vin });
  // …and once resolved, the ordinary paths work on it again.
  expect((await request.post('/api/items/bulk-status', { headers: WH, data: { vins: [vin], status: 'missing' } })).status()).toBe(200);
});

// Owner, 2026-12-09: a pair the warehouse declares NOT SELLABLE must never reach PH for
// listing. The case still goes to PH (the claim), marked; and closing it does not put the
// pair back to stock by itself.
test('a pair ticked "Not sellable" at receiving is marked on its case and never comes back to listing', async ({ request }) => {
  test.setTimeout(120_000);
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 3 } })).json();
  const [vBad, vTwo, vPlain] = vins;
  const commit = await request.post('/api/batches/commit', {
    headers: WH,
    data: {
      batch: { supplier: SUPPLIER, tracking: `${TRACK}N`, manifestReceived: true },
      items: vins.map((vin, i) => ({ name: 'E2E II Runner', sku: SKU, size: String(6 + i), vin, cost: 90, withBox: true })),
      unitIssues: [
        { vin: vBad, type: 'other', note: 'sole torn off', notSellable: true },
        // Two problems on ONE pair, the tick sent on one of them: it is about the pair.
        { vin: vTwo, type: 'dirty', note: 'paint on the upper', notSellable: true },
        { vin: vTwo, type: 'crease', note: 'deep crease' },
        { vin: vPlain, type: 'crease', note: 'light crease' },
      ],
    },
  });
  expect(commit.status()).toBe(200);
  const ids = (await commit.json()).inboundIssues;
  expect(ids).toHaveLength(4);
  const cases = await q('SELECT id, vin, type, not_sellable FROM inbound_issues WHERE id = ANY($1::bigint[]) ORDER BY id', [ids]);
  expect(cases.filter((c) => c.vin === vBad).map((c) => c.not_sellable)).toEqual([true]);
  expect(cases.filter((c) => c.vin === vTwo).map((c) => c.not_sellable)).toEqual([true, true]);
  expect(cases.filter((c) => c.vin === vPlain).map((c) => c.not_sellable)).toEqual([false]);
  const statusOf = async (vin) => (await q('SELECT status FROM items WHERE vin = $1', [vin]))[0].status;
  for (const v of vins) expect(await statusOf(v)).toBe('issue');

  // The list tells PH which is which.
  const list = await (await request.get('/api/inbound-issues/list?view=open', { headers: PH })).json();
  const bad = list.rows.find((r) => r.vin === vBad);
  expect(bad.not_sellable).toBe(true);
  expect(list.rows.find((r) => r.vin === vPlain).not_sellable).toBe(false);

  // PH is never offered it to list (New Inventory = kind=receiving), before or after the case closes.
  expect(JSON.stringify(await (await request.get("/api/ph/list", { headers: PH })).json())).toContain(vBad); // the admin Report still sees it
  const inPh = async () => {
    const r = await (await request.get(`/api/ph/list?kind=receiving`, { headers: PH })).json();
    return JSON.stringify(r).includes(vBad);
  };
  expect(await inPh()).toBe(false);

  // Resolve needs a word about the pair; "unsellable" keeps it with us, off listing.
  expect((await action(request, bad.id, 'resolve', { outcome: 'refund', refundAmount: 90, disposition: 'nonsense' })).status()).toBe(400);
  const res = await action(request, bad.id, 'resolve', { outcome: 'refund', refundAmount: 90, disposition: 'unsellable' });
  expect(res.status()).toBe(200);
  expect((await res.json()).pair).toEqual({ unsellable: vBad });
  expect(await statusOf(vBad)).toBe('issue');
  expect(await inPh()).toBe(false);

  // Two cases on one pair: closing one as "not sellable" is not undone by "keep" on the other.
  const [c1, c2] = cases.filter((c) => c.vin === vTwo);
  expect((await (await action(request, c1.id, 'resolve', { outcome: 'no_remedy', disposition: 'unsellable' })).json()).pair).toEqual({ unsellable: vTwo });
  expect((await (await action(request, c2.id, 'resolve', { outcome: 'no_remedy', disposition: 'keep' })).json()).pair).toEqual({ unsellable: vTwo });
  expect(await statusOf(vTwo)).toBe('issue');

  // A pair that was NOT ticked still goes back to stock on "keep", as before.
  const plain = cases.find((c) => c.vin === vPlain);
  expect((await (await action(request, plain.id, 'resolve', { outcome: 'found', disposition: 'keep' })).json()).pair).toMatchObject({ released: vPlain, status: 'needs_shelf' });
  expect(await statusOf(vPlain)).toBe('needs_shelf');

  // Reported later, from the page, with the tick.
  const { vins: [vLate] } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 1 } })).json();
  await request.post('/api/batches/commit', { headers: WH, data: { batch: { supplier: SUPPLIER, tracking: `${TRACK}L`, manifestReceived: true }, items: [{ name: 'E2E II Runner', sku: SKU, size: '13', vin: vLate, withBox: true }] } });
  const rep = await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'pair', vin: vLate, type: 'wrong_item', description: 'two left shoes', notSellable: true } });
  expect(rep.status()).toBe(200);
  expect((await rep.json()).row.not_sellable).toBe(true);
});

// Owner, 2026-12-09: PH marks a case not sellable too, and the warehouse is told. Prod cases
// #43 / #44 were SHIPMENT issues ("mismatched") — no pair named, so nothing was held.
test('PH marks pairs of a shipment case not sellable: they are held and the warehouse gets the job', async ({ request }) => {
  test.setTimeout(120_000);
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 3 } })).json();
  const [vA, vB, vC] = vins;
  const commit = await request.post('/api/batches/commit', {
    headers: WH,
    data: {
      batch: { supplier: SUPPLIER, tracking: `${TRACK}P`, manifestReceived: true },
      items: vins.map((vin) => ({ name: 'E2E II Runner', sku: SKU, size: '6.5Y', vin, cost: 50, withBox: true })),
      issues: [{ type: 'mismatched', description: 'two right shoes in one box', photos: ['https://example.com/a.jpg', 'https://example.com/b.jpg', 'https://example.com/c.jpg'] }],
      evidence: { label: ['https://example.com/l.jpg'], boxes: ['https://example.com/b.jpg'], slip: ['https://example.com/s.jpg'] },
    },
  });
  expect(commit.status()).toBe(200);
  const [caseId] = (await commit.json()).inboundIssues;
  const statusOf = async (vin) => (await q('SELECT status FROM items WHERE vin = $1', [vin]))[0].status;
  expect(await statusOf(vA)).toBe('needs_shelf');          // a shipment issue holds nothing by itself

  // PH sees the delivery's pairs to pick from.
  const got = await (await request.get(`/api/inbound-issues/get?id=${caseId}&pairs=1`, { headers: PH })).json();
  expect(got.pairs.map((p) => p.vin).sort()).toEqual([...vins].sort());

  // Only PH / admin; only pairs of this delivery.
  expect((await action(request, caseId, 'not_sellable', { vins: [vA] }, WH)).status()).toBe(403);
  expect((await action(request, caseId, 'not_sellable', { vins: ['SBM-000101-000001'] })).status()).toBe(400);

  const res = await action(request, caseId, 'not_sellable', { vins: [vA], note: 'see photo 2' });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.row.not_sellable).toBe(true);
  expect(body.row.warehouse_task).toContain(vA);
  expect(body.row.warehouse_task).toContain('NOT SELLABLE');
  expect(await statusOf(vA)).toBe('issue');
  expect(await statusOf(vB)).toBe('needs_shelf');
  const made = await q(`SELECT id, type, not_sellable, description FROM inbound_issues WHERE vin = $1`, [vA]);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({ type: 'wrong_item', not_sellable: true });
  expect(made[0].description).toContain(`case #${caseId}`);

  // Asked again with the same pair: no twin case.
  expect((await action(request, caseId, 'not_sellable', { vins: [vA] })).status()).toBe(200);
  expect(await q(`SELECT id FROM inbound_issues WHERE vin = $1`, [vA])).toHaveLength(1);

  // No pair named: the warehouse is asked to find them.
  const ask = await (await action(request, caseId, 'not_sellable', {})).json();
  expect(ask.row.warehouse_task).toContain('report it by its VIN');

  // A PAIR case: PH marks it, the warehouse is told; and PH can take it back.
  const rep = await (await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'pair', vin: vB, type: 'dirty' } })).json();
  const on = await (await action(request, rep.row.id, 'not_sellable', { note: 'stain will not come out' })).json();
  expect(on.row.not_sellable).toBe(true);
  expect(on.row.warehouse_task).toContain(vB);
  const off = await (await action(request, rep.row.id, 'not_sellable', { on: false })).json();
  expect(off.row.not_sellable).toBe(false);
  expect(await statusOf(vB)).toBe('issue');                // still held by its open case
  expect(await statusOf(vC)).toBe('needs_shelf');
});

// Owner, 2026-12-09: "Step 4 should be able to select which pair has the problem and which is
// not sellable." A shipment issue that NAMES its pairs holds only those; the rest of the box
// goes to listing, and there is no vague case about the whole delivery.
test('a Step 4 issue that names its pairs holds only those pairs', async ({ request }) => {
  test.setTimeout(120_000);
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 4 } })).json();
  const [bad1, bad2, good1, good2] = vins;
  const commit = await request.post('/api/batches/commit', {
    headers: WH,
    data: {
      batch: { supplier: SUPPLIER, tracking: `${TRACK}S`, manifestReceived: true },
      items: vins.map((vin) => ({ name: 'E2E II Runner', sku: SKU, size: '7Y', vin, cost: 40, withBox: true })),
      issues: [
        { type: 'mismatched', description: 'two left shoes', photos: ['https://example.com/m.jpg'], vins: [bad1, bad2, 'SBM-000101-000001'], notSellable: true },
        { type: 'damaged_package', description: 'carton crushed' },          // about the parcel: one shipment case, nothing held
        { type: 'note', description: 'left with the neighbour' },
      ],
      evidence: { label: ['https://example.com/l.jpg'], boxes: ['https://example.com/b.jpg'], slip: ['https://example.com/s.jpg'] },
    },
  });
  expect(commit.status()).toBe(200);
  const ids = (await commit.json()).inboundIssues;
  const cases = await q('SELECT scope, type, vin, not_sellable, description FROM inbound_issues WHERE id = ANY($1::bigint[]) ORDER BY id', [ids]);
  expect(cases.filter((c) => c.scope === 'shipment').map((c) => c.type)).toEqual(['damaged_package']);
  const pairCases = cases.filter((c) => c.scope === 'pair');
  expect(pairCases.map((c) => c.vin).sort()).toEqual([bad1, bad2].sort());
  for (const c of pairCases) expect(c).toMatchObject({ type: 'wrong_item', not_sellable: true, description: 'two left shoes' });
  const statusOf = async (vin) => (await q('SELECT status FROM items WHERE vin = $1', [vin]))[0].status;
  expect(await statusOf(bad1)).toBe('issue');
  expect(await statusOf(bad2)).toBe('issue');
  expect(await statusOf(good1)).toBe('needs_shelf');
  expect(await statusOf(good2)).toBe('needs_shelf');
  // PH's New Inventory gets the good pairs and not the bad ones.
  const ph = JSON.stringify(await (await request.get('/api/ph/list?kind=receiving', { headers: PH })).json());
  expect(ph).toContain(good1);
  expect(ph).not.toContain(bad1);
  // The pair's own history carries it, as a ＋ Issue would.
  const ev = await q(`SELECT e.details FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.type = 'issue'`, [bad1]);
  expect(ev[0].details).toMatchObject({ defectType: 'wrong_item', notSellable: true });
  // The problem is still on the batch's own record.
  const rec = await q(`SELECT type FROM shipment_issues s JOIN batches b ON b.id = s.batch_id WHERE b.tracking_number = $1 ORDER BY s.id`, [`${TRACK}S`]);
  expect(rec.map((r) => r.type)).toEqual(['mismatched', 'damaged_package', 'note']);
});

// Owner, 2026-12-09: Inventory gets "Not sellable" beside Remove pairs. Unlike a removal the
// pair stays on file (its PO's received count does not move); it is held and PH has a case.
test('marking a pair not sellable by its 1ID holds it without deleting it', async ({ request }) => {
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 2 } })).json();
  const [vNew, vHas] = vins;
  await request.post('/api/batches/commit', { headers: WH, data: {
    batch: { supplier: SUPPLIER, tracking: `${TRACK}U`, manifestReceived: true },
    items: vins.map((vin) => ({ name: 'E2E II Runner', sku: SKU, size: '8', vin, withBox: true })),
    unitIssues: [{ vin: vHas, type: 'crease', note: 'crease' }],
  } });
  expect((await request.post('/api/inbound-issues/unsellable', { headers: WH, data: { vins: [] } })).status()).toBe(400);
  const res = await request.post('/api/inbound-issues/unsellable', { headers: WH, data: { vins: [vNew, vHas, 'SBM-000101-000002'], note: 'two left shoes' } });
  expect(res.status()).toBe(200);
  const { results } = await res.json();
  expect(results.find((r) => r.vin === vNew)).toMatchObject({ ok: true, opened: true });
  expect(results.find((r) => r.vin === vHas)).toMatchObject({ ok: true, opened: false });   // flagged on its open case, no twin
  expect(results.find((r) => r.vin === 'SBM-000101-000002').ok).toBe(false);
  const rows = await q(`SELECT i.vin, i.status, (SELECT count(*)::int FROM inbound_issues ii WHERE ii.item_id = i.id) AS cases,
                               (SELECT bool_and(ii.not_sellable) FROM inbound_issues ii WHERE ii.item_id = i.id) AS flagged
                          FROM items i WHERE i.vin = ANY($1) ORDER BY i.vin`, [vins]);
  for (const r of rows) expect(r).toMatchObject({ status: 'issue', cases: 1, flagged: true });   // still on file, held, one case each
});
