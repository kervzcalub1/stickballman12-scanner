// Pre-sell Listings — IN TRANSIT (docs/context/presell-listings.md). Alex, 2026-10-10: list a
// shipment while it's on the truck; when the warehouse receives that SKU + size, the unsold
// listings are DELETED and the pre-sell group is told how many sold in transit (set aside,
// inbound only the rest). Marketplaces and Telegram are fakes — nothing leaves the machine.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv } from './helpers/auth.js';

loadEnv();
test.describe.configure({ mode: 'serial' });
const stamp = `${Date.now()}`.slice(-7);
const SKU = `QAIT-${stamp}`;
let db; let S;
const ids = { stock: [], batch: [] };

const fakes = () => {
  const removed = [];
  const sent = [];
  const platform = (name) => ({ remove: async (l) => { removed.push(`${name}:${l.external_id}`); return { ok: true, status: 'deleted' }; } });
  return { removed, sent, opts: { enabled: true, platforms: { alias: platform('alias'), stockx: platform('stockx') }, notify: async (lines) => { sent.push(lines); } } };
};
async function listed(size, { qty = 12, sold = 0, inTransit = true } = {}) {
  const stock = (await S.upsertPresellStock({ sku: SKU, size, name: 'QA In Transit Shoe', addQty: qty, inTransit, transitNote: 'PO 1042', expectedOn: '2026-10-12' }, 'e2e')).id;
  ids.stock.push(stock);
  if (sold) await db.query(`UPDATE presell_stock SET sold = $2 WHERE id = $1`, [stock, sold]);
  for (const [p, n] of [['alias', 2], ['stockx', 2]]) for (let i = 0; i < n; i++) {
    await db.query(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status) VALUES ($1, $2, $3, 20000, 'live')`, [stock, p, `${SKU}-${size}-${p}-${i}`]);
  }
  return stock;
}
async function batch(kind = 'receiving') {
  const { rows } = await db.query(`INSERT INTO batches (batch_code, kind, date_received) VALUES ($1, $2, CURRENT_DATE) RETURNING id, batch_code`, [`QAIT${stamp}${ids.batch.length}`, kind]);
  ids.batch.push(rows[0].id);
  return rows[0];
}

test.beforeAll(async () => {
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  S = await import('../api/_lib/db.js');
});
test.afterAll(async () => {
  if (!db) return;
  await db.query(`DELETE FROM presell_stock WHERE sku = $1`, [SKU]);
  await db.query(`DELETE FROM batches WHERE id = ANY($1)`, [ids.batch]);
  await db.end();
});

test('a receive COUNTS by the pair — arrived pairs cover buyers first, and nothing is deleted', async () => {
  // 12 pairs listed in transit, 2 already sold. 5 arrive: 2 set aside for those buyers, 3 to PH.
  const stock = await listed('8', { qty: 12, sold: 2 });
  const { onItemsReceived } = await import('../api/_lib/presell-arrival.js');
  const b = await batch();
  const f = fakes();
  const items = Array.from({ length: 5 }, () => ({ sku: SKU.toLowerCase(), size: 'US 8' }));
  const out = await onItemsReceived(b.id, [...items, { sku: SKU, size: '9' }], f.opts);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ n: 5, aside: 2, release: 3, full: false });
  expect(f.removed).toHaveLength(0);   // the first build deleted everything here
  const st = (await db.query(`SELECT arrived_qty, released_qty, arrived_at FROM presell_stock WHERE id = $1`, [stock])).rows[0];
  expect(st).toMatchObject({ arrived_qty: 5, released_qty: 3, arrived_at: null });
  const text = f.sent[0].map((l) => (typeof l === 'string' ? l : l.b + (l.t || ''))).join('\n');
  expect(text).toContain('5 PAIRS ARRIVED');
  expect(text).toContain('Arrived so far: 5 of 12 · still on the way: 7');
  expect(text).toContain('Set 2 pairs aside for buyers who bought in transit');
  expect(text).toContain('Inbound and list 3');
});

// 2026-12-13: a Grade School pre-sell is listed under the GS code; the warehouse may receive
// the pair "As men's…" (stored under the men's code, the box's code in originalSku/Size).
test('a GS pair received as men\'s still counts as arrived for its GS pre-sell row — once', async () => {
  const stock = await listed('3.5Y', { qty: 3 });
  const { onItemsReceived } = await import('../api/_lib/presell-arrival.js');
  const f = fakes();
  const asMens = { sku: `${SKU}-MENS`, size: '3.5', originalSku: SKU, originalSize: '3.5Y' };
  const out = await onItemsReceived((await batch()).id, [asMens, asMens], f.opts);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ stockId: stock, n: 2 });
  expect((await db.query(`SELECT arrived_qty FROM presell_stock WHERE id = $1`, [stock])).rows[0].arrived_qty).toBe(2);
});

test('PH taking over: with as many listings as pairs left, each listed arrived pair removes one on ITS platform', async () => {
  const { reconcileStock, presellListable } = await import('../api/_lib/presell.js');
  // qty 4, nothing sold, 4 live per platform; 2 arrived → released 2.
  const stock = (await S.upsertPresellStock({ sku: SKU, size: '7', name: 'QA', addQty: 4, inTransit: true }, 'e2e')).id;
  ids.stock.push(stock);
  for (const p of ['alias', 'stockx']) for (let i = 0; i < 4; i++) await db.query(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status) VALUES ($1, $2, $3, 20000, 'live')`, [stock, p, `${SKU}-7-${p}-${i}`]);
  const b = await batch();
  await db.query(`UPDATE presell_stock SET arrived_qty = 2, released_qty = 2 WHERE id = $1`, [stock]);
  await db.query(`INSERT INTO presell_arrivals (stock_id, batch_code, pairs, set_aside, released) VALUES ($1, $2, 2, 0, 2)`, [stock, b.batch_code]);
  const st = async () => (await db.query(`SELECT * FROM presell_stock WHERE id = $1`, [stock])).rows[0];
  expect((await presellListable(await st())).alias).toBe(4);   // PH hasn't listed any yet → all stay up
  const { rows } = await db.query(`INSERT INTO items (vin, sku, size, name, status, batch_id, synced_alias, synced_stockx)
    VALUES ($1, $2, '7', 'QA', 'received', $3, true, false), ($4, $2, '7', 'QA', 'received', $3, true, true) RETURNING vin`, [`QAIT${stamp}A`, SKU, b.id, `QAIT${stamp}B`]);
  expect(await presellListable(await st())).toMatchObject({ alias: 2, stockx: 3 });
  // reconcile would call the real platforms; check the plan instead and stop there.
  await db.query(`DELETE FROM items WHERE vin = ANY($1)`, [rows.map((r) => r.vin)]);
  expect(typeof reconcileStock).toBe('function');
});

test('Existing Stock counting is not an arrival; a row listed without the tick is never touched', async () => {
  const transit = await listed('10');
  const normal = await listed('11', { inTransit: false });
  const { onItemsReceived } = await import('../api/_lib/presell-arrival.js');
  const f = fakes();
  expect(await onItemsReceived((await batch('existing')).id, [{ sku: SKU, size: '10' }], f.opts)).toEqual([]);
  expect(await onItemsReceived((await batch()).id, [{ sku: SKU, size: '11' }], f.opts)).toEqual([]);
  expect(f.removed).toHaveLength(0);
  const { rows } = await db.query(`SELECT id, arrived_at FROM presell_stock WHERE id = ANY($1)`, [[transit, normal]]);
  expect(rows.every((r) => r.arrived_at === null)).toBe(true);
});

// 2026-12-10 — Bakin 10.5 on prod: 11 sold and 11 shipped by Nov 16, the row still "6 on the
// way"; on Dec 9 a Foot Locker buy of 2 pairs was posted as "set 2 pairs aside for buyers".
const STATUS = { shipped: 'ORDER_STATUS_IN_TRANSIT', cancelled: 'ORDER_STATUS_CANCELED_BY_BUYER', to_ship: 'ORDER_STATUS_LABEL_GENERATED' };
const sale = (stock, n, state) => db.query(
  `INSERT INTO presell_sales (stock_id, platform, order_id, ship_state, order_status) VALUES ($1, 'alias', $2, $3, $4)`, [stock, `${SKU}-${stock}-${n}`, state, STATUS[state] || null]);

test('a pre-sell whose orders are all shipped or cancelled is CLOSED: a later buy of that size is plain stock', async () => {
  const stock = await listed('6', { qty: 3, sold: 3 });
  await db.query(`UPDATE presell_listings SET status = 'sold' WHERE stock_id = $1`, [stock]);
  await db.query(`UPDATE presell_stock SET arrived_qty = 1 WHERE id = $1`, [stock]);
  await sale(stock, 1, 'shipped'); await sale(stock, 2, 'shipped'); await sale(stock, 3, 'cancelled');
  const { onItemsReceived } = await import('../api/_lib/presell-arrival.js');
  const f = fakes();
  expect(await onItemsReceived((await batch()).id, [{ sku: SKU, size: '6' }, { sku: SKU, size: '6' }], f.opts)).toEqual([]);
  expect(f.sent).toHaveLength(0);   // no "set 2 pairs aside"
  const st = (await db.query(`SELECT arrived_at, arrived_qty, released_qty FROM presell_stock WHERE id = $1`, [stock])).rows[0];
  expect(st.arrived_at).not.toBeNull();
  expect(st).toMatchObject({ arrived_qty: 1, released_qty: 0 });   // the true count is kept
  expect((await db.query(`SELECT count(*)::int n FROM presell_arrivals WHERE stock_id = $1`, [stock])).rows[0].n).toBe(0);
  const { closedEarly } = await import('../src/lib/presellDetails.js');
  expect(closedEarly({ in_transit: true, arrived_at: st.arrived_at, arrived_qty: 1, qty: 3 })).toBe(true);
  expect(closedEarly({ in_transit: true, arrived_at: st.arrived_at, arrived_qty: 3, qty: 3 })).toBe(false);
  // Listed again later (＋ Fill missing, or the form without the tick): on the truck again.
  await S.insertPresellListing({ stock_id: stock, platform: 'alias', external_id: `${SKU}-6-again`, price_cents: 20000, status: 'live', actor: 'e2e' });
  expect((await db.query(`SELECT arrived_at FROM presell_stock WHERE id = $1`, [stock])).rows[0].arrived_at).toBeNull();
});

test('it stays OPEN while an order still waits, a listing is still up, or a sold pair has no order row yet', async () => {
  const waiting = await listed('6.5', { qty: 2, sold: 2 });
  await db.query(`UPDATE presell_listings SET status = 'sold' WHERE stock_id = $1`, [waiting]);
  await sale(waiting, 1, 'shipped'); await sale(waiting, 2, 'to_ship');
  const live = await listed('4', { qty: 6, sold: 1 });          // 4 live listings
  await sale(live, 1, 'shipped');
  const noRow = await listed('4.5', { qty: 2, sold: 2 });
  await db.query(`UPDATE presell_listings SET status = 'sold' WHERE stock_id = $1`, [noRow]);
  await sale(noRow, 1, 'shipped');                              // the 2nd sale's order is not read yet
  const { closeFinished } = await import('../api/_lib/presell-arrival.js');
  await closeFinished({ enabled: true });
  const { rows } = await db.query(`SELECT arrived_at FROM presell_stock WHERE id = ANY($1)`, [[waiting, live, noRow]]);
  expect(rows).toHaveLength(3);
  expect(rows.every((r) => r.arrived_at === null)).toBe(true);
});

// QA 2026-12-10 (open items, reviewed by Codex).
test('an order stored as shipped on a status nobody knows waits again: no close, and its pair is still set aside', async () => {
  // Stored under the old catch-all: 2 sold, one really shipped, one "shipped" on an unseen status.
  const stock = await listed('5', { qty: 4, sold: 2 });
  await db.query(`UPDATE presell_listings SET status = 'sold' WHERE stock_id = $1`, [stock]);
  await sale(stock, 1, 'shipped');
  const odd = `${SKU}-${stock}-odd`;
  await db.query(`INSERT INTO presell_sales (stock_id, platform, order_id, ship_state, order_status) VALUES ($1, 'alias', $2, 'shipped', 'ORDER_STATUS_PAYMENT_RECEIVED')`, [stock, odd]);
  const noStatus = await listed('2', { qty: 3, sold: 1 });   // shipped with no status at all: no evidence
  await db.query(`INSERT INTO presell_sales (stock_id, platform, order_id, ship_state) VALUES ($1, 'alias', $2, 'shipped')`, [noStatus, `${SKU}-${noStatus}-none`]);
  const { onItemsReceived, closeFinished } = await import('../api/_lib/presell-arrival.js');
  const f = fakes();
  // A pair lands: the row is still open, the odd order is waiting again, and its pair is set aside.
  const out = await onItemsReceived((await batch()).id, [{ sku: SKU, size: '5' }], f.opts);
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ n: 1, aside: 1, release: 0 });   // it would have been aside 0, release 1
  expect((await db.query(`SELECT ship_state FROM presell_sales WHERE order_id = $1`, [odd])).rows[0].ship_state).toBe('to_ship');
  // The no-status order is "never read" again, so the pair that lands for it is set aside too.
  const out2 = await onItemsReceived((await batch()).id, [{ sku: SKU, size: '2' }], f.opts);
  expect(out2[0]).toMatchObject({ n: 1, aside: 1, release: 0 });
  expect((await db.query(`SELECT ship_state FROM presell_sales WHERE order_id = $1`, [`${SKU}-${noStatus}-none`])).rows[0].ship_state).toBeNull();
  const open = await db.query(`SELECT id, arrived_at FROM presell_stock WHERE id = ANY($1)`, [[stock, noStatus]]);
  expect(open.rows.every((r) => r.arrived_at === null)).toBe(true);
  // The platform moves the order on to a status we know (what the status sync writes): now it closes.
  await db.query(`UPDATE presell_sales SET order_status = 'ORDER_STATUS_IN_TRANSIT', ship_state = 'shipped' WHERE order_id = $1`, [odd]);
  await closeFinished({ enabled: true });
  expect((await db.query(`SELECT arrived_at FROM presell_stock WHERE id = $1`, [stock])).rows[0].arrived_at).not.toBeNull();
  expect((await db.query(`SELECT arrived_at FROM presell_stock WHERE id = $1`, [noStatus])).rows[0].arrived_at).toBeNull();
});

test('a closed pre-sell listed again is announced as IN TRANSIT (the post is built after the row re-opens)', async () => {
  const stock = await listed('5.5', { qty: 4, sold: 1 });
  await db.query(`UPDATE presell_listings SET status = 'sold' WHERE stock_id = $1`, [stock]);
  await sale(stock, 1, 'shipped');
  const { closeFinished } = await import('../api/_lib/presell-arrival.js');
  await closeFinished({ enabled: true });
  expect((await db.query(`SELECT arrived_at FROM presell_stock WHERE id = $1`, [stock])).rows[0].arrived_at).not.toBeNull();
  const since = new Date().toISOString();
  await S.insertPresellListing({ stock_id: stock, platform: 'alias', external_id: `${SKU}-5.5-again`, price_cents: 20000, status: 'live', actor: 'e2e' });
  const { announceLines } = await import('../api/presell-listings/announce.js');
  const text = announceLines(await S.presellAnnounceRows([stock], since), 'e2e').map((l) => (typeof l === 'string' ? l : l.b + (l.t || ''))).join('\n');
  expect(text).toContain('🚚 LISTED — IN-TRANSIT PRE-SELL');
  expect(text).toContain('Shipment: PO 1042');
});

test('Inbound: the note counts pairs a buyer still WAITS for, not every pair that sold', async () => {
  const po = (await db.query(`INSERT INTO purchase_orders (supplier_name) VALUES ('QA Inbound Owed') RETURNING id`)).rows[0].id;
  try {
    const done = await listed('3', { qty: 5, sold: 3 });        // 2 shipped, 1 cancelled → nothing owed
    await sale(done, 1, 'shipped'); await sale(done, 2, 'shipped'); await sale(done, 3, 'cancelled');
    const waits = await listed('3.5', { qty: 5, sold: 2 });     // 1 shipped, 1 waiting → 1 owed
    await sale(waits, 1, 'shipped'); await sale(waits, 2, 'to_ship');
    await db.query(`UPDATE presell_stock SET po_id = $2 WHERE id = ANY($1)`, [[done, waits], po]);
    const rows = await S.presellByPo([po]);
    expect(rows.find((r) => Number(r.id) === Number(done))).toMatchObject({ sold: 3, shipped_n: 2, cancelled_n: 1, released_qty: 0 });
    expect(rows.find((r) => Number(r.id) === Number(waits))).toMatchObject({ sold: 2, shipped_n: 1, cancelled_n: 0 });
    const { owedAcross } = await import('../src/lib/presellDetails.js');
    expect(owedAcross(rows)).toBe(1);                            // it said "set 5 aside"
    expect(owedAcross(rows.filter((r) => Number(r.id) === Number(done)))).toBe(0);
    // A row that is closed or fully arrived owes nothing on this note.
    expect(owedAcross([{ sold: 2, arrived_qty: 0, arrived_at: '2026-12-09T00:00:00Z' }])).toBe(0);
  } finally {
    await db.query(`UPDATE presell_stock SET po_id = NULL WHERE po_id = $1`, [po]);
    await db.query(`DELETE FROM purchase_orders WHERE id = $1`, [po]);
  }
});

test('a shipped or cancelled order is not owed a pair: only the order still waiting is set aside', async () => {
  // 3 sold: one shipped (its pair never counted in), one cancelled, one waiting. 2 arrive.
  const stock = await listed('9', { qty: 12, sold: 3 });
  await sale(stock, 1, 'shipped'); await sale(stock, 2, 'cancelled'); await sale(stock, 3, 'to_ship');
  const { onItemsReceived } = await import('../api/_lib/presell-arrival.js');
  const f = fakes();
  const out = await onItemsReceived((await batch()).id, [{ sku: SKU, size: '9' }, { sku: SKU, size: '9' }], f.opts);
  expect(out[0]).toMatchObject({ n: 2, aside: 1, release: 1 });   // it was aside 2, release 0
  const text = f.sent[0].map((l) => (typeof l === 'string' ? l : l.b + (l.t || ''))).join('\n');
  expect(text).toContain('Set 1 pair aside');
  const { pairsOwed } = await import('../src/lib/presellDetails.js');
  expect(pairsOwed({ sold: 11, arrived_qty: 3, released_qty: 0, shipped_n: 11 })).toBe(0);            // Bakin 10.5
  expect(pairsOwed({ sold: 7, arrived_qty: 4, released_qty: 0, shipped_n: 3, cancelled_n: 4 })).toBe(0);   // Bakin 7
  expect(pairsOwed({ sold: 5, arrived_qty: 2, released_qty: 0 })).toBe(3);                              // no orders read: as before
  expect(pairsOwed({ sold: 5, arrived_qty: 4, released_qty: 0, shipped_n: 2 })).toBe(1);               // 3 wait, 2 set aside still here
});

test('a recount / rescale batch is stock we already hold — never an arrival', async () => {
  const stock = await listed('9.5', { qty: 12, sold: 2 });
  const { onItemsReceived } = await import('../api/_lib/presell-arrival.js');
  const f = fakes();
  expect(await onItemsReceived((await batch('rescale')).id, [{ sku: SKU, size: '9.5' }], f.opts)).toEqual([]);
  expect(f.sent).toHaveLength(0);
  expect((await db.query(`SELECT arrived_qty FROM presell_stock WHERE id = $1`, [stock])).rows[0].arrived_qty).toBe(0);
});

test('only where PRESELL_WATCH=on: anywhere else a receive never reaches a marketplace', async () => {
  await listed('12');
  const { onItemsReceived, arrivalsEnabled } = await import('../api/_lib/presell-arrival.js');
  expect(arrivalsEnabled({})).toBe(false);
  expect(arrivalsEnabled({ PRESELL_WATCH: 'on' })).toBe(true);
  const f = fakes();
  expect(await onItemsReceived((await batch()).id, [{ sku: SKU, size: '12' }], { ...f.opts, enabled: false })).toEqual([]);
  expect(f.removed).toHaveLength(0);
});

test('listing the same SKU + size in transit again re-arms it; listing it plainly leaves the flag', async () => {
  const id = await listed('13');
  await db.query(`UPDATE presell_stock SET arrived_at = now() WHERE id = $1`, [id]);
  await S.upsertPresellStock({ sku: SKU, size: '13', addQty: 1 }, 'e2e');            // plain: arrived stays
  expect((await db.query(`SELECT in_transit, arrived_at FROM presell_stock WHERE id = $1`, [id])).rows[0].arrived_at).not.toBeNull();
  await S.upsertPresellStock({ sku: SKU, size: '13', addQty: 1, inTransit: true, transitNote: 'PO 2' }, 'e2e');
  const r = (await db.query(`SELECT in_transit, arrived_at, transit_note, qty FROM presell_stock WHERE id = $1`, [id])).rows[0];
  expect(r).toMatchObject({ in_transit: true, arrived_at: null, transit_note: 'PO 2', qty: 14 });
});

test('the two kinds of sale read differently: source it vs set it aside on arrival', async () => {
  const { handleSale } = await import('../api/_lib/presell.js');
  const sale = async (inTransit, size) => {
    const stock = (await S.upsertPresellStock({ sku: SKU, size, name: 'QA Sale Shoe', addQty: 12, inTransit, transitNote: inTransit ? 'PO 1042' : null }, 'e2e')).id;
    // One listing — the one that sold — so nothing is left to take down (no marketplace call).
    const { rows } = await db.query(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status) VALUES ($1, 'alias', $2, 20000, 'live') RETURNING *`, [stock, `${SKU}-sale-${size}`]);
    const sent = [];
    await handleSale({ listing: rows[0], platform: 'alias', orderId: `ORD-${size}-${stamp}`, priceCents: 20000, payoutCents: 18000, soldAt: new Date().toISOString(), raw: {} },
      { notify: async (lines) => { sent.push(lines.map((l) => (typeof l === 'string' ? l : l.b + (l.t || ''))).join('\n')); } });
    return sent[0];
  };
  const plain = await sale(false, '14');
  expect(plain).toContain('PRE-SELL SALE — Alias — SOURCE IT');
  expect(plain).toContain('⚠️ SOURCE IT');
  expect(plain).toContain("We don't have this pair");
  expect(plain).not.toContain('IN-TRANSIT');
  const transit = await sale(true, '15');
  expect(transit).toContain('IN-TRANSIT SALE — Alias');
  expect(transit).toContain('Shipment: PO 1042');
  expect(transit).toContain('set 1 pair of size 15 aside');
  expect(transit).toContain('Inbound the other 11');
  expect(transit).not.toContain('SOURCE IT');
});

const ALEX = `JA1091-100
Nike Air Griffey Max 1 'Cincinnati Reds'

8x 12
8.5 x 14
9 x 19
9.5 x 17
10 x 26
10.5 x 14
11 x 18
12 x 13
13 x 12`;

test('paste: Alex\'s message → one shoe, nine sizes, 145 pairs; no-name and multi-shoe messages too', async () => {
  const { parsePresellPaste } = await import('../src/lib/presellPaste.js');
  const r = parsePresellPaste(ALEX);
  expect(r.shoes).toEqual([{ sku: 'JA1091-100', name: "Nike Air Griffey Max 1 'Cincinnati Reds'", sizes: [
    { size: '8', qty: 12 }, { size: '8.5', qty: 14 }, { size: '9', qty: 19 }, { size: '9.5', qty: 17 }, { size: '10', qty: 26 },
    { size: '10.5', qty: 14 }, { size: '11', qty: 18 }, { size: '12', qty: 13 }, { size: '13', qty: 12 }] }]);
  expect(r.pairs).toBe(145);
  expect(r.skipped).toEqual([]);
  const two = parsePresellPaste('dd1391-100\n8 x 2\n9×1\n8*1\nKI6956\n7W x 3\nsee you tomorrow\n8-9 x 2');
  expect(two.shoes).toEqual([
    { sku: 'DD1391-100', name: '', sizes: [{ size: '8', qty: 3 }, { size: '9', qty: 1 }] },   // the same size twice adds up
    { sku: 'KI6956', name: '', sizes: [{ size: '7W', qty: 3 }] },
  ]);
  expect(two.skipped.map((x) => x.line)).toEqual(['see you tomorrow', '8-9 x 2']);   // never guessed at
  // The dash reads like the x: "size-pairs".
  const dash = parsePresellPaste('HQ2037-100\n7.5-5\n8-5\n9.5 - 4\n12.5–1\n10.5-11.5\n7W-2');
  expect(dash.shoes[0].sizes).toEqual([{ size: '7.5', qty: 5 }, { size: '8', qty: 5 }, { size: '9.5', qty: 4 }, { size: '12.5', qty: 1 }, { size: '7W', qty: 2 }]);
  expect(dash.skipped.map((x) => x.line)).toEqual(['10.5-11.5']);
});

test('paste on the page: the cart fills, In transit ticks, and 290 listings go out in batches of ≤100', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const calls = [];
  await page.route('**/api/sku-search**', (r) => r.fulfill({ json: { ok: true, product: { sku: 'JA1091-100', name: 'Air Griffey', image: null, sizes: [] } } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: {} } }));
  await page.route('**/api/presell-listings/create', async (r) => {
    const body = r.request().postDataJSON();
    calls.push(body);
    await r.fulfill({ json: { ok: true, created: body.items.reduce((n, i) => n + i.qty * ((i.alias ? 1 : 0) + (i.stockx ? 1 : 0)), 0), failed: 0,
      lines: body.items.map((i) => ({ sku: i.sku, size: i.size, alias: { results: [] }, stockx: { results: [] } })) } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings');
  await page.getByRole('button', { name: '📋 Paste message' }).click();
  await page.getByLabel('Paste the message').fill(ALEX);
  await page.getByRole('button', { name: 'Add 145 pairs to the list' }).click();
  await expect(page.locator('.ap-cart-line')).toHaveCount(9);
  await expect(page.getByRole('checkbox', { name: /In transit/ })).toBeChecked();
  for (const [label, v] of [['Alias price for every pair', '250'], ['StockX price for every pair', '260']]) {
    await page.getByLabel(label).fill(v);
    await page.getByLabel(label).locator('xpath=following-sibling::button').click();
  }
  await page.getByRole('button', { name: /List 145 pairs on Alias \+ StockX/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await expect(page.getByText('290 listings created')).toBeVisible();
  expect(calls.length).toBeGreaterThanOrEqual(3);
  for (const c of calls) {
    expect(c.inTransit).toBe(true);
    expect(c.items.reduce((n, i) => n + i.qty * 2, 0)).toBeLessThanOrEqual(100);
  }
  expect(calls.flatMap((c) => c.items).reduce((n, i) => n + i.qty, 0)).toBe(145);
});

test('cost: preset + shelf price → landed cost and payout/profit per platform; edit for this purchase only', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const calls = [];
  const saved = [];
  await page.route('**/api/payout/presets', (r) => {
    if (r.request().method() === 'POST') { saved.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { ok: true, presets: [{ id: 7, name: 'QA Supplier', taxPct: 6, giftPct: 0, storePct: 0, promoPct: 0, cashbackPct: 0, tipAmt: 10, shippingAmt: 5 }] } });
  });
  await page.route('**/api/sku-search**', (r) => r.fulfill({ json: { ok: true, product: null } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: {} } }));
  await page.route('**/api/presell-listings/create', async (r) => {
    const body = r.request().postDataJSON(); calls.push(body);
    await r.fulfill({ json: { ok: true, created: 2, failed: 0, lines: body.items.map((i) => ({ sku: i.sku, size: i.size, alias: { results: [] }, stockx: { results: [] } })) } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings');
  await page.getByRole('button', { name: '📋 Paste message' }).click();
  await page.getByLabel('Paste the message').fill('JA1091-100\n8 x 1');
  await page.getByRole('button', { name: 'Add 1 pairs to the list' }).click();
  await page.getByLabel('Supplier preset').selectOption('7');
  await page.getByLabel('Shelf price for every pair').fill('100');
  await page.getByLabel('Shelf price for every pair').locator('xpath=following-sibling::button').click();
  // 100 + 6% tax + $10 tip + $5 shipping = 121.00
  await expect(page.locator('.ap-cost-out')).toContainText('$121.00');
  await page.getByLabel('Line 1 Alias price').fill('200');
  // Alias 9.9% fee: payout 180.20, profit 59.20
  await expect(page.locator('.ap-payout').first()).toContainText('Payout $180.20');
  await expect(page.locator('.ap-payout').first()).toContainText('profit $59.20');
  // Edit tax for THIS purchase: 8% → 123.00; the saved preset is never written.
  await page.getByRole('button', { name: '✎ Edit for this purchase' }).click();
  await page.getByLabel('Sales tax for this purchase').fill('8');
  await expect(page.locator('.ap-cost-out')).toContainText('$123.00');
  await expect(page.getByText('edited for this purchase')).toBeVisible();
  await page.getByLabel('Line 1 StockX price').fill('210');
  await page.getByRole('button', { name: /List 1 pair on Alias \+ StockX/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await expect(page.getByText('2 listings created')).toBeVisible();
  expect(saved).toHaveLength(0);
  expect(calls[0].costStack).toMatchObject({ preset: 'QA Supplier', presetId: 7, edited: true, taxPct: 8, tipAmt: 10, shippingAmt: 5 });
  expect(calls[0].items[0].shelfPrice).toBe(100);
});

test('cost: no fees → the shelf price is the cost; "Our own fees" for a supplier with no preset', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const calls = [];
  await page.route('**/api/payout/presets', (r) => r.fulfill({ json: { ok: true, presets: [{ id: 7, name: 'QA Supplier', taxPct: 6, giftPct: 0, storePct: 0, promoPct: 0, cashbackPct: 0, tipAmt: 10, shippingAmt: 5 }] } }));
  await page.route('**/api/sku-search**', (r) => r.fulfill({ json: { ok: true, product: null } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: {} } }));
  await page.route('**/api/presell-listings/create', async (r) => {
    const body = r.request().postDataJSON(); calls.push(body);
    await r.fulfill({ json: { ok: true, created: 1, failed: 0, lines: body.items.map((i) => ({ sku: i.sku, size: i.size, alias: { results: [] }, stockx: { results: [] } })) } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings');
  await page.getByRole('button', { name: '📋 Paste message' }).click();
  await page.getByLabel('Paste the message').fill('JA1091-100\n8 x 1');
  await page.getByRole('button', { name: 'Add 1 pairs to the list' }).click();
  await page.getByLabel('Shelf price for every pair').fill('100');
  await page.getByLabel('Shelf price for every pair').locator('xpath=following-sibling::button').click();
  // No preset: the shelf price alone is the cost, and the profit is payout − shelf.
  await expect(page.locator('.ap-cost-out')).toContainText('$100.00');
  await page.getByLabel('Line 1 Alias price').fill('200');
  await expect(page.locator('.ap-payout').first()).toContainText('profit $80.20');
  // Our own fees: from zero, typed for this purchase — 100 + 7% tax + $5 shipping = 112.00.
  await page.getByLabel('Supplier preset').selectOption('own');
  await page.getByLabel('Sales tax for this purchase').fill('7');
  await page.getByLabel('Shipping for this purchase').fill('5');
  await expect(page.locator('.ap-cost-out')).toContainText('$112.00');
  await expect(page.getByText('edited for this purchase')).toHaveCount(0);
  await page.getByLabel('Line 1 StockX price').fill('210');
  await page.getByRole('button', { name: /List 1 pair on Alias \+ StockX/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await expect(page.getByText(/listings? created/)).toBeVisible();
  expect(calls[0].costStack).toMatchObject({ own: true, preset: null, presetId: null, taxPct: 7, shippingAmt: 5, tipAmt: 0 });
});

test('cost is stored on the pre-sell row, computed the same way as everywhere', async () => {
  const { landedFromShelf } = await import('../src/lib/costs.js');
  const stack = { taxPct: 8, giftPct: 0, storePct: 0, promoPct: 0, cashbackPct: 0, tipAmt: 10, shippingAmt: 5 };
  const unitCost = landedFromShelf(100, null, stack);
  expect(unitCost).toBe(123);
  const row = await S.upsertPresellStock({ sku: SKU, size: '16', addQty: 1, shelfPrice: 100, unitCost, costStack: { ...stack, preset: 'QA', edited: true } }, 'e2e');
  expect(Number(row.unit_cost)).toBe(123);
  expect(Number(row.shelf_price)).toBe(100);
  // A re-list with no cost keeps the cost we had.
  const again = await S.upsertPresellStock({ sku: SKU, size: '16', addQty: 1 }, 'e2e');
  expect(Number(again.unit_cost)).toBe(123);
  expect(again.cost_stack).toMatchObject({ preset: 'QA', taxPct: 8 });
});

test('after a listing run: ONE "listed" post, built from what went through', async () => {
  const { announceLines } = await import('../api/presell-listings/announce.js');
  const rows = [
    { sku: 'JA1091-100', name: 'Air Griffey', size: '8', in_transit: true, arrived_at: null, transit_note: 'PO 1042', expected_on: '2026-10-12', platform: 'alias', n: 12, live: 12, min_cents: 25000, max_cents: 25000 },
    { sku: 'JA1091-100', name: 'Air Griffey', size: '8', in_transit: true, arrived_at: null, transit_note: 'PO 1042', expected_on: '2026-10-12', platform: 'stockx', n: 12, live: 10, min_cents: 26000, max_cents: 26000 },
    { sku: 'JA1091-100', name: 'Air Griffey', size: '9', in_transit: true, arrived_at: null, transit_note: 'PO 1042', expected_on: '2026-10-12', platform: 'alias', n: 19, live: 19, min_cents: 25500, max_cents: 25500 },
  ];
  const text = announceLines(rows, 'Kervy').map((l) => (typeof l === 'string' ? l : l.b + (l.t || ''))).join('\n');
  expect(text).toContain('🚚 LISTED — IN-TRANSIT PRE-SELL');
  expect(text).toContain('31 pairs · by Kervy');
  expect(text).toContain('JA1091-100 · Air Griffey');
  expect(text).toContain('Shipment: PO 1042 · expected 2026-10-12');
  expect(text).toContain('US 8 — 12 pairs · Alias 12 · StockX 12\nUS 9 — 19 pairs · Alias 19');
  // Sorted by size, not as text: 9.5 before 10.
  const sorted = announceLines([{ ...rows[2], size: '10' }, { ...rows[2], size: '9.5' }, { ...rows[2], size: '8' }], '').filter((l) => typeof l === 'string' && l.startsWith('US '));
  expect(sorted).toEqual(['US 8 — 19 pairs · Alias 19', 'US 9.5 — 19 pairs · Alias 19', 'US 10 — 19 pairs · Alias 19']);
  expect(text).toContain('Alias: 31 listings at $250–$255');
  expect(text).toContain('StockX: 12 listings at $260 (2 not live yet)');
  const plain = announceLines([{ ...rows[0], in_transit: false }], '').map((l) => (typeof l === 'string' ? l : l.b + (l.t || ''))).join('\n');
  expect(plain).toContain('📝 LISTED — PRE-SELL');
});

test('↻ Re-check pending re-reads each pending listing ONE AT A TIME', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const pending = Array.from({ length: 5 }, (_, i) => ({ id: 900 + i, stock_id: 1, platform: 'stockx', external_id: `sx-${i}`, status: 'pending',
    price_cents: 23000, sku: 'JA1091-100', name: 'Air Griffey', size: '10', created_at: new Date().toISOString(), last_error: 'Too Many Requests' }));
  let inFlight = 0; let maxInFlight = 0; let calls = 0;
  await page.route('**/api/presell-listings/list**', (r) => {
    const view = new URL(r.request().url()).searchParams.get('view');
    return r.fulfill({ json: { ok: true, rows: view === 'pending' || view === 'all' ? pending : [], counts: { all: 5, pending: 5 } } });
  });
  await page.route('**/api/presell-listings/action', async (r) => {
    inFlight++; calls++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((res) => setTimeout(res, 150));
    inFlight--;
    await r.fulfill({ json: { ok: true, listing: { ...pending[0], status: 'live' } } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings?tab=listings');
  await page.getByRole('button', { name: /Re-check pending \(5\)/ }).click();
  await expect(page.getByText('Re-checked 5 — 5 settled.')).toBeVisible();
  expect(calls).toBe(5);
  expect(maxInFlight).toBe(1);
});

test('＋ Fill missing listings tops each short size up, ONE size at a time', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const stock = [
    { id: 1, sku: 'JA1091-100', name: 'Air Griffey', size: '9', qty: 19, sold: 0, alias_live: 19, alias_other: 0, stockx_live: 6, stockx_other: 3 },   // 10 missing
    { id: 2, sku: 'JA1091-100', name: 'Air Griffey', size: '10', qty: 26, sold: 0, alias_live: 26, alias_other: 0, stockx_live: 5, stockx_other: 4 },  // 17 missing
    { id: 3, sku: 'JA1091-100', name: 'Air Griffey', size: '11', qty: 2, sold: 0, alias_live: 2, alias_other: 0, stockx_live: 2, stockx_other: 0 },    // full
  ];
  const calls = []; let inFlight = 0; let maxInFlight = 0;
  await page.route('**/api/presell-listings/list**', (r) => r.fulfill({ json: { ok: true, rows: stock } }));
  await page.route('**/api/presell-listings/action', async (r) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    const b = r.request().postDataJSON(); calls.push(b);
    await new Promise((res) => setTimeout(res, 150));
    inFlight--;
    const n = b.stockId === 1 ? 10 : 17;
    await r.fulfill({ json: { ok: true, created: n, results: Array.from({ length: n }, () => ({ ok: true })) } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings?tab=stock');
  await page.getByRole('button', { name: '＋ Fill missing listings' }).click();
  const dlg = page.getByRole('dialog', { name: 'Fill missing listings' });
  await expect(dlg).toContainText('27 StockX listings missing across 2 sizes');
  await dlg.getByLabel('Price for the missing listings').fill('230');
  await dlg.getByRole('button', { name: 'List 27 on StockX' }).click();
  await expect(dlg).toContainText('Done: 27 listed.');
  expect(calls.map((c) => [c.stockId, c.action, c.platform, c.price, c.activate])).toEqual([[1, 'list', 'stockx', 230, true], [2, 'list', 'stockx', 230, true]]);
  expect(maxInFlight).toBe(1);
});

test('Listings: one card per SKU + size with the pair count and per-platform summary; tap for the pairs', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const rows = []; let id = 1;
  const mk = (stock, size, platform, status) => rows.push({ id: id++, stock_id: stock, sku: 'JA1091-100', name: 'Air Griffey', image: null, size, platform, status,
    price_cents: 23000, external_id: `x${id}`, created_at: new Date(Date.now() - id * 1000).toISOString(), created_by: 'Kervy', last_error: null });
  for (let i = 0; i < 26; i++) mk(5, '10', 'alias', 'live');
  for (let i = 0; i < 5; i++) mk(5, '10', 'stockx', 'live');
  for (let i = 0; i < 4; i++) mk(5, '10', 'stockx', 'pending');
  for (let i = 0; i < 2; i++) mk(1, '9.5', 'alias', 'live');
  await page.route('**/api/presell-listings/list**', (r) => r.fulfill({ json: { ok: true, rows, counts: { all: rows.length } } }));
  await loginAs(page, 'ph_team');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ph/presell-listings?tab=listings');
  const cards = page.locator('.ap-group');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('size 9.5');            // sizes smallest first
  const ten = cards.nth(1);
  await expect(ten.locator('.ap-group-count')).toContainText('26');
  await expect(ten).toContainText('5 ON');
  await expect(ten).toContainText('4 PENDING');
  await expect(ten).toContainText('17 —');                         // pairs with no StockX listing
  await expect(ten.locator('.ap-pair')).toHaveCount(0);            // closed until tapped
  await ten.locator('.ap-group-head').click();
  await expect(ten.locator('.ap-pair')).toHaveCount(26);
  // No sideways scroll on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('✎ Edit prices: every open listing of a size, per platform, one at a time; pending skipped', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const rows = []; let id = 1;
  const mk = (platform, status, cents) => rows.push({ id: id++, stock_id: 5, sku: 'JA1091-100', name: 'Air Griffey', image: null, size: '10', platform, status,
    price_cents: cents, external_id: `x${id}`, created_at: new Date(Date.now() - id * 1000).toISOString(), created_by: 'Kervy', last_error: null });
  for (let i = 0; i < 3; i++) mk('alias', 'live', 23000);
  mk('alias', 'live', 24000);           // already at the new price → not touched
  for (let i = 0; i < 2; i++) mk('stockx', 'live', 23000);
  mk('stockx', 'pending', 23000);       // can't take a price yet → skipped
  const calls = []; let inFlight = 0; let maxInFlight = 0;
  await page.route('**/api/presell-listings/list**', (r) => r.fulfill({ json: { ok: true, rows, counts: { all: rows.length } } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: {} } }));
  await page.route('**/api/presell-listings/action', async (r) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    calls.push(r.request().postDataJSON());
    await new Promise((res) => setTimeout(res, 100));
    inFlight--;
    await r.fulfill({ json: { ok: true, listing: {} } });
  });
  await loginAs(page, 'ph_team');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/ph/presell-listings?tab=listings');
  await page.getByRole('button', { name: '✎ Edit prices' }).click();
  const dlg = page.getByRole('dialog', { name: /Prices · JA1091-100 size 10/ });
  await dlg.getByLabel('New Alias price').fill('240');
  await dlg.getByLabel('New StockX price').fill('250');
  await expect(dlg).toContainText('1 listing is still pending on StockX');
  await dlg.getByRole('button', { name: 'Update 5 listings' }).click();
  await expect(dlg).toContainText('Done: 5 updated · 1 pending skipped.');
  expect(calls.map((c) => [c.action, c.price])).toEqual([['update', 240], ['update', 240], ['update', 240], ['update', 250], ['update', 250]]);
  expect(maxInFlight).toBe(1);
});

test('a 524 mid-run: the timed-out batch counts as sent (never re-sent), unsent lines stay with the right pairs', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  const calls = [];
  await page.route('**/api/sku-search**', (r) => r.fulfill({ json: { ok: true, product: null } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: {} } }));
  await page.route('**/api/presell-listings/announce', (r) => r.fulfill({ json: { ok: true } }));
  await page.route('**/api/presell-listings/create', async (r) => {
    const body = r.request().postDataJSON(); calls.push(body);
    if (calls.length === 2) return r.fulfill({ status: 524, contentType: 'text/html', body: '<html>A timeout occurred</html>' });
    await r.fulfill({ json: { ok: true, created: body.items.reduce((n, i) => n + i.qty * 2, 0), failed: 0,
      lines: body.items.map((i, k) => ({ sku: i.sku, size: i.size, stockId: 100 + k, alias: { results: [] }, stockx: { results: [] } })) } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings');
  await page.getByRole('button', { name: '📋 Paste message' }).click();
  await page.getByLabel('Paste the message').fill('IQ5495-005\n8 x 18\n8.5 x 19\n9 x 4');
  await page.getByRole('button', { name: 'Add 41 pairs to the list' }).click();
  for (const [label, v] of [['Alias price for every pair', '250'], ['StockX price for every pair', '260']]) {
    await page.getByLabel(label).fill(v);
    await page.getByLabel(label).locator('xpath=following-sibling::button').click();
  }
  await page.getByRole('button', { name: /List 41 pairs on Alias \+ StockX/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();
  await expect(page.locator('.error')).toContainText("Don't list those again");
  // ≤ 20 listings a call (10 pairs on two platforms); stopped at the 524 (call 2).
  expect(calls).toHaveLength(2);
  for (const c of calls) expect(c.items.reduce((n, i) => n + i.qty * 2, 0)).toBeLessThanOrEqual(20);
  // Calls 1–2 carried size 8: 10 + 8 = 18 → all of it counts as sent; 8.5 and 9 untouched.
  const cart = await page.locator('.ap-cart-line').allInnerTexts();
  expect(cart.map((t) => t.match(/size (\S+)/)?.[1])).toEqual(['8.5', '9']);
  await expect(page.getByLabel('Line 1 quantity')).toHaveValue('19');
});
