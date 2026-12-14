// A pre-sell pair needs NO 1ID (2026-12-01, warehouse request).
//
// A shipment that is mostly pre-sold: the pre-sold pairs are somebody's order and leave
// again, so nothing is stuck on them. Only the pairs that were NOT pre-sold get a 1ID.
// The floor works it either way, and the scan bar has to take both without a mode:
//   A. scan every shoe, untick the ones that weren't pre-sold, then scan their 1IDs;
//   B. scan a shoe, scan its 1ID straight after (that pair wasn't pre-sold), next shoe.
//
// The invariants:
//   1. A shoe ticked Pre-sell never blocks the box for want of a sticker.
//   2. A shoe unticked needs one per pair, exactly as before.
//   3. A 1ID scanned straight after a shoe goes on THAT pair and frees only that pair —
//      and a 1ID with no pair just scanned is refused, never guessed onto a pre-sell pair.
//   4. A pre-sell pair saved without a 1ID is marked (`no_sticker`), gets no label, and
//      cannot be freed for listing until it has one.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const wh = () => ({ Authorization: `Bearer ${signToken({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E WH', role: 'warehouse' })}` });
const SUPPLIER = 'E2E NoId Supplier';
const stamp = Date.now().toString(36).toUpperCase();
const RUN = 9977;
let stickers = [];

// The suite's own stickers: 24 exact numbers (SBM-R-970001…). Everything this file
// creates or cleans up is addressed by THOSE numbers or by its own stamped SKUs — never
// by a run id or a prefix, which could match rows the app or a person made. Never an
// upsert either: a number that already exists belongs to something else, so the setup
// fails loudly instead of resetting it.
const N_STICKERS = 24;
const FIXTURE_VINS = Array.from({ length: N_STICKERS }, (_, i) => `SBM-R-97${String(i + 1).padStart(4, '0')}`);
const startedAt = new Date();
async function dropOwnStickers() {
  // Only rows this file made: pairs under its stamped SKUs / test supplier, and stock rows
  // it printed itself.
  await q(`DELETE FROM vin_stock WHERE vin = ANY($1) AND printed_by = 'e2e-noid'`, [FIXTURE_VINS]);
}
test.beforeAll(async () => {
  const mine = await q(`SELECT vin FROM vin_stock WHERE vin = ANY($1) AND printed_by <> 'e2e-noid'`, [FIXTURE_VINS]);
  const worn = await q(`SELECT vin FROM items WHERE vin = ANY($1)`, [FIXTURE_VINS]);
  if (mine.length || worn.length) throw new Error(`sticker fixtures collide with rows this spec does not own (${[...mine, ...worn].map((r) => r.vin).join(', ')}) — nothing was touched`);
  await dropOwnStickers();
  const rows = await q(
    `INSERT INTO vin_stock (vin, run_id, printed_by)
     SELECT v, $2, 'e2e-noid' FROM unnest($1::text[]) v
     ON CONFLICT (vin) DO NOTHING
     RETURNING vin`, [FIXTURE_VINS, RUN]);
  if (rows.length !== N_STICKERS) throw new Error(`sticker fixtures: ${rows.length}/${N_STICKERS} inserted — nothing was overwritten`);
  stickers = [...FIXTURE_VINS];
});

test.afterAll(async () => {
  // The browser tests receive under a real supplier name, so their batches are found
  // through the pairs they hold — collected BEFORE the pairs are deleted.
  const batchIds = (await q(
    `SELECT DISTINCT batch_id FROM items WHERE sku LIKE $1 AND batch_id IS NOT NULL`, [`E2E-NOID-%-${stamp}`])).map((r) => r.batch_id);
  await q(`DELETE FROM items WHERE sku LIKE $1`, [`E2E-NOID-%-${stamp}`]);
  await q(`DELETE FROM deleted_items WHERE sku LIKE $1`, [`E2E-NOID-%-${stamp}`]);
  await q(`DELETE FROM items WHERE batch_id IN (SELECT id FROM batches WHERE supplier_name = $1)`, [SUPPLIER]);
  await q(`DELETE FROM batches WHERE supplier_name = $1`, [SUPPLIER]);
  if (batchIds.length) await q(`DELETE FROM batches b WHERE b.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM items i WHERE i.batch_id = b.id)`, [batchIds]);
  // Failure rows for the exact fixture numbers, written during this run only.
  await q(`DELETE FROM scan_failures WHERE code = ANY($1) AND created_at >= $2`, [FIXTURE_VINS, startedAt]);
  await dropOwnStickers();
  await pool.end();
});

async function rawMode(page, on = true) {
  await page.addInitScript((v) => {
    const cur = JSON.parse(localStorage.getItem('sb_prefs') || '{}');
    localStorage.setItem('sb_prefs', JSON.stringify({ ...cur, rawVins: v }));
  }, on);
}

// Step 1 of a pre-sell shipment, through to the scan bar.
async function toScanBar(page) {
  await page.route('**/api/sku-search', async (route) => {
    const sku = JSON.parse(route.request().postData() || '{}').sku;
    // A code with SLOW in it answers late — the catalogue does not answer in scan order.
    if (/SLOW/.test(sku)) await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ json: { ok: true, product: { name: `Shoe ${sku}`, sku, source: 'manual', scannedSize: '9', sizes: ['8', '9', '10'] } } });
  });
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('.batch-form label:has-text("Supplier") select').selectOption('Nike');
  await page.locator('.no-track-check input').check();
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click();
  await page.locator('.presell-check input').check();
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.scanbar')).toBeVisible();
}

async function scan(page, code) {
  await page.locator('.scanbar input').first().fill(code);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
}
const line = (page, sku) => page.locator(`.recv-item[data-sku="${sku}"]`);
// One shoe can be on two lines: the pairs still held (ticked Pre-sell) and the pairs that
// got a 1ID (unticked).
const heldLine = (page, sku) => line(page, sku).filter({ has: page.locator('.presell-chip-toggle input:checked') });
const openLine = (page, sku) => line(page, sku).filter({ has: page.locator('.presell-chip-toggle input:not(:checked)') });

async function commit(page) {
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.getByText(/^Batch .* saved$/)).toBeVisible({ timeout: 15_000 });
}

test('B · a 1ID scanned straight after a shoe frees THAT pair; the rest need none', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  const SOLD = `E2E-NOID-SOLD-${stamp}`, OPEN = `E2E-NOID-OPEN-${stamp}`;

  // A pre-sold pair: scanned, and nothing more is asked of it.
  await scan(page, SOLD);
  await expect(line(page, SOLD)).toBeVisible({ timeout: 10_000 });
  await expect(line(page, SOLD)).not.toHaveClass(/needs-fix/);
  await expect(page.locator('.rawvin-beat')).toContainText('not');   // "…if it was not pre-sold, scan a 1ID onto it"

  // The next one was NOT pre-sold: shoe, then its 1ID.
  await scan(page, OPEN);
  await expect(line(page, OPEN)).toBeVisible({ timeout: 10_000 });
  await scan(page, stickers[0]);
  await expect(page.locator('.scan-flash')).toContainText('NOT pre-sell');
  // It is its own unticked line now — the screen says exactly what will be held.
  await expect(page.locator('.presell-tally')).toContainText('1 of 2 shoes marked');
  await expect(openLine(page, OPEN)).toHaveCount(1);

  // That 1ID is spent: a second one has no pair to go on, and must not land on the
  // pre-sold shoe sitting in the list.
  await scan(page, stickers[1]);
  await expect(page.locator('.scan-flash')).toContainText('nothing to go on');

  await commit(page);
  // No label to print: the freed pair wears its sticker, the pre-sold one gets nothing.
  await expect(page.getByRole('button', { name: /Print labels/ })).toHaveCount(0);
  await expect(page.locator('.modal')).toContainText('1 pre-sell pair saved with no 1ID');

  const rows = await q(`SELECT sku, vin, pre_sell, no_sticker FROM items WHERE sku = ANY($1) ORDER BY sku`, [[SOLD, OPEN]]);
  expect(rows[0]).toMatchObject({ sku: OPEN, vin: stickers[0], pre_sell: false, no_sticker: false });
  expect(rows[1]).toMatchObject({ sku: SOLD, pre_sell: true, no_sticker: true });
  expect(rows[1].vin).not.toMatch(/^SBM-R-/);
});

test('A · scan everything, untick one shoe — only that shoe is asked for 1IDs', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  const SOLD = `E2E-NOID-ASOLD-${stamp}`, OPEN = `E2E-NOID-AOPEN-${stamp}`;
  await scan(page, OPEN);
  await expect(line(page, OPEN)).toBeVisible({ timeout: 10_000 });
  await scan(page, SOLD);
  await expect(line(page, SOLD)).toBeVisible({ timeout: 10_000 });

  await line(page, OPEN).locator('.presell-chip-toggle input').uncheck();
  await expect(line(page, OPEN)).toHaveClass(/needs-fix/);
  await expect(line(page, SOLD)).not.toHaveClass(/needs-fix/);
  // Review is refused until the unticked pair has its sticker.
  await page.getByRole('button', { name: 'Review →' }).click();
  await expect(page.locator('.scanbar')).toBeVisible();

  // SOLD was the last shoe scanned — the sticker must still go on the unticked one.
  await scan(page, stickers[2]);
  await expect(line(page, OPEN)).not.toHaveClass(/needs-fix/);
  await commit(page);

  const rows = await q(`SELECT sku, vin, pre_sell, no_sticker FROM items WHERE sku = ANY($1) ORDER BY sku`, [[SOLD, OPEN]]);
  expect(rows[0]).toMatchObject({ sku: OPEN, vin: stickers[2], pre_sell: false, no_sticker: false });
  expect(rows[1]).toMatchObject({ sku: SOLD, pre_sell: true, no_sticker: true });
});

test('ticking Pre-sell by hand wins over a 1ID already on the pair', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  const SKU = `E2E-NOID-TICK-${stamp}`;
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, stickers[3]);
  await expect(page.locator('.scan-flash')).toContainText('NOT pre-sell');
  // The only shoe is unticked now, so nothing would be held — Review says so.
  await expect(page.locator('.presell-tally')).toContainText('0 of 1 shoe marked');
  await page.getByRole('button', { name: 'Review →' }).click();
  await expect(page.locator('.msg.error, .error')).toContainText(/Every shoe is unticked/);

  // Tick it: a deliberate "this shoe IS pre-sold". The sticker stays on.
  await line(page, SKU).locator('.presell-chip-toggle input').check();
  await commit(page);
  const [row] = await q(`SELECT vin, pre_sell, no_sticker FROM items WHERE sku = $1`, [SKU]);
  expect(row).toMatchObject({ vin: stickers[3], pre_sell: true, no_sticker: false });
});

test('printing labels: pre-sell pairs get none, the unticked shoe does', async ({ page }) => {
  await rawMode(page, false);
  await toScanBar(page);
  const SOLD = `E2E-NOID-PSOLD-${stamp}`, OPEN = `E2E-NOID-POPEN-${stamp}`;
  await scan(page, SOLD);
  await expect(line(page, SOLD)).toBeVisible({ timeout: 10_000 });
  await scan(page, OPEN);
  await expect(line(page, OPEN)).toBeVisible({ timeout: 10_000 });
  await line(page, OPEN).locator('.presell-chip-toggle input').uncheck();
  await commit(page);
  await expect(page.locator('.modal')).toContainText('1 pre-sell pair saved with no 1ID');
  const [sold] = await q(`SELECT vin, pre_sell, no_sticker FROM items WHERE sku = $1`, [SOLD]);
  expect(sold).toMatchObject({ pre_sell: true, no_sticker: true });
  // Two pairs saved, ONE label: the unticked shoe's.
  await page.getByRole('button', { name: /Print labels/ }).click();
  await expect(page.getByText('1 label — one per page')).toBeVisible();
});

// ---- After receiving: a bare pair cannot be freed for listing ---------------------------
async function receive(request, sku, n) {
  const r = await request.post('/api/batches/commit', {
    headers: wh(),
    data: {
      kind: 'receiving',
      batch: { supplier: SUPPLIER, tracking: `E2E-NOID-${Date.now()}-${Math.random()}`, preSell: true, preSellScope: 'some' },
      items: Array.from({ length: n }, () => ({ name: 'E2E NoId Runner', sku, size: '9', withBox: true, preSell: true, noSticker: true })),
      issues: [],
    },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const [b] = await q('SELECT * FROM batches WHERE batch_code = $1', [(await r.json()).batchCode]);
  return b;
}

const sticker = (request, data) => request.post('/api/presell/sticker', { headers: wh(), data });

test('a pair with no 1ID cannot be freed; a scanned 1ID or a confirmed label lets it go', async ({ request }) => {
  const sku = `E2E-NOID-API-${stamp}`;
  const b = await receive(request, sku, 3);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1 AND no_sticker', [b.id]))[0].n).toBe(3);

  const list = await (await request.get(`/api/presell/list?batchId=${b.id}`, { headers: wh() })).json();
  expect(list.rows[0]).toMatchObject({ arrived: 3, no_sticker: 3 });

  // Freeing is refused outright — nothing is half-freed.
  const refused = await request.post('/api/presell/release', { headers: wh(), data: { batchId: b.id } });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).needSticker).toBe(3);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1 AND pre_sell', [b.id]))[0].n).toBe(3);

  // The stickerless pairs are the ones an order takes first, so what stays is what is stickered.
  await request.post('/api/presell/mark-sold', { headers: wh(), data: { batchId: b.id, sku, size: '9', qty: 1 } });

  // A dated label is not a sticker for this door — only a pre-printed 1ID is.
  const dated = await sticker(request, { batchId: b.id, sku, size: '9', action: 'scan', vin: 'SBM-260101-000001' });
  expect(dated.status()).toBe(400);

  // One pair takes a scanned sticker and that number.
  const put = await sticker(request, { batchId: b.id, sku, size: '9', action: 'scan', vin: stickers[4] });
  expect(put.ok(), await put.text()).toBeTruthy();
  expect(await put.json()).toMatchObject({ left: 1 });
  expect((await q('SELECT no_sticker FROM items WHERE vin = $1', [stickers[4]]))[0].no_sticker).toBe(false);
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [stickers[4]]))[0].status).toBe('assigned');
  expect((await q(`SELECT count(*)::int AS n FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.details->>'text' LIKE '1ID %put on%'`, [stickers[4]]))[0].n).toBe(1);
  // The same sticker cannot go on a second pair — and the second pair stays bare.
  const again = await sticker(request, { batchId: b.id, sku, size: '9', action: 'scan', vin: stickers[4] });
  expect(again.status()).toBe(409);
  // A voided sticker claims nothing, and the pair is not written.
  await q(`UPDATE vin_stock SET status = 'void' WHERE vin = $1 AND printed_by = 'e2e-noid'`, [stickers[6]]);
  const voided = await sticker(request, { batchId: b.id, sku, size: '9', action: 'scan', vin: stickers[6] });
  expect(voided.status()).toBe(409);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE vin = $1', [stickers[6]]))[0].n).toBe(0);
  // A sticker that was on a pair since removed is spent.
  await q(`INSERT INTO deleted_items (vin, sku, size, item_json) VALUES ($1, $2, '9', '{}'::jsonb)`, [stickers[7], sku]);
  await q(`DELETE FROM vin_stock WHERE vin = $1 AND printed_by = 'e2e-noid'`, [stickers[7]]);
  const archived = await sticker(request, { batchId: b.id, sku, size: '9', action: 'scan', vin: stickers[7] });
  expect(archived.status()).toBe(409);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1 AND no_sticker AND status <> $2', [b.id, 'pre_sold']))[0].n).toBe(1);

  // PRINTING: asking for the labels changes nothing — a cancelled print dialog must
  // leave the pair exactly as bare as it was, and release still refused.
  const labels = await sticker(request, { batchId: b.id, sku, size: '9', action: 'labels' });
  const printed = (await labels.json()).items;
  expect(printed).toHaveLength(1);
  expect((await q('SELECT no_sticker FROM items WHERE vin = $1', [printed[0].vin]))[0].no_sticker).toBe(true);
  expect((await request.post('/api/presell/release', { headers: wh(), data: { batchId: b.id } })).status()).toBe(409);
  // Confirming somebody else's number changes nothing; confirming the printed one does.
  expect((await sticker(request, { batchId: b.id, sku, size: '9', action: 'labelled', vins: ['SBM-260101-000002'] })).status()).toBe(409);
  const on = await sticker(request, { batchId: b.id, sku, size: '9', action: 'labelled', vins: [printed[0].vin] });
  expect(await on.json()).toMatchObject({ confirmed: 1, left: 0 });

  // Now it frees: the two stickered pairs go, the spoken-for one stays held and bare.
  const freed = await request.post('/api/presell/release', { headers: wh(), data: { batchId: b.id } });
  expect(freed.ok(), await freed.text()).toBeTruthy();
  expect((await freed.json()).released).toBe(2);
  const left = await q('SELECT status, pre_sell, no_sticker FROM items WHERE batch_id = $1 AND pre_sell', [b.id]);
  expect(left).toEqual([{ status: 'pre_sold', pre_sell: true, no_sticker: true }]);

  // The sale falls through: the bare pair comes back — and still cannot be freed bare.
  await request.post('/api/presell/mark-sold', { headers: wh(), data: { batchId: b.id, sku, size: '9', qty: 0 } });
  expect((await request.post('/api/presell/release', { headers: wh(), data: { batchId: b.id } })).status()).toBe(409);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1 AND no_sticker AND NOT pre_sell', [b.id]))[0].n).toBe(0);
});

test('the row is addressed exactly: a pair with no style code, and a held box-swap pair', async ({ request }) => {
  const sku = `E2E-NOID-SWAP-${stamp}`;
  const r = await request.post('/api/batches/commit', {
    headers: wh(),
    data: {
      kind: 'receiving',
      batch: { supplier: SUPPLIER, tracking: `E2E-NOID-S-${Date.now()}`, preSell: true, preSellScope: 'some' },
      items: [
        { name: 'E2E NoId No Code', sku: '', size: '9', withBox: true, preSell: true, noSticker: true },
        // Pre-sell AND box swap: no label today either — it is bare, and must be recorded so.
        { name: 'E2E NoId Runner', sku, size: '9', withBox: false, boxSwap: true, preSell: true, noSticker: true },
      ],
      issues: [],
    },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const [b] = await q('SELECT * FROM batches WHERE batch_code = $1', [(await r.json()).batchCode]);
  const rows = await q('SELECT sku, status, no_sticker FROM items WHERE batch_id = $1 ORDER BY sku NULLS FIRST', [b.id]);
  expect(rows).toEqual([{ sku: null, status: 'needs_shelf', no_sticker: true }, { sku, status: 'box_swap', no_sticker: true }]);

  // The pair with no style code is a row too, and its sticker goes on IT.
  const put = await sticker(request, { batchId: b.id, sku: null, size: '9', action: 'scan', vin: stickers[8] });
  expect(put.ok(), await put.text()).toBeTruthy();
  expect((await q('SELECT sku, no_sticker FROM items WHERE vin = $1', [stickers[8]]))[0]).toEqual({ sku: null, no_sticker: false });
  // A code that is too long to be one of ours is refused, never cut short to match another.
  expect((await sticker(request, { batchId: b.id, sku: 'X'.repeat(81), size: '9', action: 'scan', vin: stickers[9] })).status()).toBe(400);
});

test('the flag is only ever on a pre-sell pair without a pre-printed 1ID', async ({ request }) => {
  const sku = `E2E-NOID-FLAG-${stamp}`;
  const r = await request.post('/api/batches/commit', {
    headers: wh(),
    data: {
      kind: 'receiving',
      batch: { supplier: SUPPLIER, tracking: `E2E-NOID-F-${Date.now()}`, preSell: true, preSellScope: 'some' },
      items: [
        { name: 'E2E NoId Runner', sku, size: '8', withBox: true, preSell: true, noSticker: true },
        { name: 'E2E NoId Runner', sku, size: '9', withBox: true, preSell: false, noSticker: true },                    // not pre-sell
        { name: 'E2E NoId Runner', sku, size: '10', withBox: true, preSell: true, noSticker: true, vin: stickers[5] },  // wears a 1ID
      ],
      issues: [],
    },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const rows = await q('SELECT size, no_sticker FROM items WHERE sku = $1 ORDER BY size::numeric', [sku]);
  expect(rows).toEqual([{ size: '8', no_sticker: true }, { size: '9', no_sticker: false }, { size: '10', no_sticker: false }]);
});

// ---- The races Codex QA found in round 1 (R1-1..4, R1-13) -----------------------------

test('[QA R1-1] the catalogue answering out of order cannot move a 1ID to the wrong shoe', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  const SOLD = `E2E-NOID-SLOW-${stamp}`, OPEN = `E2E-NOID-FAST-${stamp}`;
  // Pre-sold A is scanned first but its lookup answers LAST; B is scanned second.
  await scan(page, SOLD);
  await scan(page, OPEN);
  await expect(line(page, OPEN)).toBeVisible({ timeout: 10_000 });
  await expect(line(page, SOLD)).toBeVisible({ timeout: 10_000 });   // A resolved after B
  await scan(page, stickers[10]);
  await expect(page.locator('.scan-flash')).toContainText(`Shoe ${OPEN}`);
  await line(page, OPEN).locator('.recv-size-row').first().click();
  await expect(line(page, OPEN).locator('.recv-unit .vin')).toHaveText(stickers[10]);
  await line(page, SOLD).locator('.recv-size-row').first().click();
  await expect(line(page, SOLD).locator('.recv-unit .vin')).toHaveText('no 1ID · pre-sell');
});

test('[QA R1-1] a 1ID scanned before its shoe has resolved is refused, not put on another pair', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  const SOLD = `E2E-NOID-FIRST-${stamp}`, LATE = `E2E-NOID-SLOW2-${stamp}`;
  await scan(page, SOLD);
  await expect(line(page, SOLD)).toBeVisible({ timeout: 10_000 });
  await scan(page, LATE);                 // still being looked up…
  await scan(page, stickers[11]);         // …when its 1ID arrives
  await expect(page.locator('.scan-flash')).toContainText('Still looking that shoe up');
  await expect(line(page, LATE)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.presell-tally')).toContainText('2 of 2 shoes marked');   // nothing was freed
  // The same sticker, scanned again now, goes on the shoe it was meant for.
  await scan(page, stickers[11]);
  await expect(page.locator('.scan-flash')).toContainText(`Shoe ${LATE}`);
  await expect(heldLine(page, SOLD)).toHaveCount(1);
  await expect(openLine(page, LATE)).toHaveCount(1);
  expect((await q(`SELECT count(*)::int AS n FROM scan_failures WHERE code = $1 AND reason = 'presell_sticker_early'`, [stickers[11]]))[0].n).toBe(1);
});

test('[QA R1-2] one shoe scan buys one 1ID — a second fired during the check frees nothing', async ({ page }) => {
  await rawMode(page);
  await page.route('**/api/vins/check**', async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
  await toScanBar(page);
  const SKU = `E2E-NOID-TWO-${stamp}`;
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, SKU);
  await expect(line(page, SKU).locator('.qty-val')).toHaveText('2');
  await scan(page, stickers[12]);
  await scan(page, stickers[13]);         // before the first check is back
  await expect(page.locator('.scan-flash')).toContainText('nothing to go on');
  await page.waitForTimeout(1500);        // both checks have answered by now
  // ONE pair left the pre-sell line; the other is still held, with no 1ID.
  await expect(heldLine(page, SKU).locator('.qty-val')).toHaveText('1');
  await expect(openLine(page, SKU).locator('.qty-val')).toHaveText('1');
  await openLine(page, SKU).locator('.recv-size-row').first().click();
  await expect(openLine(page, SKU).locator('.recv-unit .vin')).toHaveText(stickers[12]);
});

test('[QA R1-2] a tick made while the 1ID is being checked wins: the pair stays pre-sell', async ({ page }) => {
  await rawMode(page);
  await page.route('**/api/vins/check**', async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
  await toScanBar(page);
  const SKU = `E2E-NOID-RETICK-${stamp}`;
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, stickers[14]);
  // The 1ID is on at once — nothing waits on the network — and the shoe is unticked.
  await expect(page.locator('.presell-tally')).toContainText('0 of 1 shoe marked');
  await line(page, SKU).locator('.presell-chip-toggle input').check();   // "this shoe IS pre-sold", said by hand
  await page.waitForTimeout(1500);        // the check has answered by now — and changes nothing
  await expect(page.locator('.presell-tally')).toContainText('1 of 1 shoe marked');
  await commit(page);
  // Held — and the sticker that is physically on it is still its number.
  const [row] = await q('SELECT vin, pre_sell, no_sticker FROM items WHERE sku = $1', [SKU]);
  expect(row).toMatchObject({ vin: stickers[14], pre_sell: true, no_sticker: false });
});

test('[QA R1-4] Undo takes the 1ID back first, then the shoe — and a merged scan really goes', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  const SKU = `E2E-NOID-UNDO-${stamp}`;
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, SKU);                  // second pair, merged into the same row
  await expect(line(page, SKU).locator('.qty-val')).toHaveText('2');
  await scan(page, stickers[15]);         // pair 2 wasn't pre-sold: it gets its own unticked line
  await expect(openLine(page, SKU)).toHaveCount(1);
  await expect(heldLine(page, SKU).locator('.qty-val')).toHaveText('1');

  await page.locator('.scan-undo').click();   // the sticker: the pair goes back, held again
  await expect(page.locator('.scan-flash')).toContainText('taken back off');
  await expect(openLine(page, SKU)).toHaveCount(0);
  await expect(heldLine(page, SKU).locator('.qty-val')).toHaveText('2');

  await page.locator('.scan-undo').click();   // the merged shoe scan — it used to remove nothing
  await expect(heldLine(page, SKU).locator('.qty-val')).toHaveText('1');
  await heldLine(page, SKU).locator('.recv-size-row').first().click();
  await expect(heldLine(page, SKU).locator('.recv-unit .vin')).toHaveText('no 1ID · pre-sell');
});

test('[QA R1-13] unticking the last held shoe ON Review cannot get past Review', async ({ page }) => {
  await rawMode(page, false);
  await toScanBar(page);
  const SKU = `E2E-NOID-REVIEW-${stamp}`;
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.locator('.presell-chip-toggle input').first().uncheck();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.error')).toContainText('Every shoe is unticked');
  await expect(page.getByRole('button', { name: 'Finish batch' })).toHaveCount(0);
});

// ---- Round 2 (R2-n / V2-n) -------------------------------------------------------------

test('[QA R2-2 / R3-1] taking the stickered pair back leaves the pre-sold pair held — a 1ID never slides onto it', async ({ page }) => {
  await rawMode(page);
  await page.route('**/api/vins/check**', async (route) => { await new Promise((r) => setTimeout(r, 1000)); await route.continue(); });
  await toScanBar(page);
  const SKU = `E2E-NOID-STEP-${stamp}`, KEEP = `E2E-NOID-KEEP-${stamp}`;
  await scan(page, KEEP);                 // another held shoe, so "nothing held" cannot mask the result
  await expect(line(page, KEEP)).toBeVisible({ timeout: 10_000 });
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, SKU);                  // pair 2
  await expect(line(page, SKU).locator('.qty-val')).toHaveText('2');
  await scan(page, stickers[17]);         // …and its 1ID: pair 2 is on its own unticked line
  await expect(openLine(page, SKU)).toHaveCount(1);
  // Take pair 2 back while its check is still out.
  await openLine(page, SKU).getByTitle('Remove item').click();
  await expect(openLine(page, SKU)).toHaveCount(0);
  await page.waitForTimeout(1300);
  await expect(heldLine(page, SKU).locator('.qty-val')).toHaveText('1');
  await heldLine(page, SKU).locator('.recv-size-row').first().click();
  await expect(heldLine(page, SKU).locator('.recv-unit .vin')).toHaveText('no 1ID · pre-sell');
  await commit(page);
  const rows = await q('SELECT vin, pre_sell, no_sticker FROM items WHERE sku = $1', [SKU]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ pre_sell: true, no_sticker: true });
  expect(rows[0].vin).not.toBe(stickers[17]);
});

test('[QA R2-6] a refused 1ID is taken back off, and the replacement goes on the SAME pair', async ({ page }) => {
  await rawMode(page);
  await q(`UPDATE vin_stock SET status = 'void' WHERE vin = $1 AND printed_by = 'e2e-noid'`, [stickers[18]]);
  await toScanBar(page);
  const WAIT = `E2E-NOID-WAIT-${stamp}`, SKU = `E2E-NOID-REPL-${stamp}`;
  // An unticked shoe is waiting for its own sticker — the replacement must not land there.
  await scan(page, WAIT);
  await expect(line(page, WAIT)).toBeVisible({ timeout: 10_000 });
  await line(page, WAIT).locator('.presell-chip-toggle input').uncheck();
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, stickers[18]);         // voided
  await expect(page.locator('.scan-flash')).toContainText('was voided — taken back off');
  await scan(page, stickers[19]);         // the fresh one
  await expect(page.locator('.scan-flash')).toContainText(`Shoe ${SKU}`);
  await line(page, SKU).locator('.recv-size-row').first().click();
  await expect(line(page, SKU).locator('.recv-unit .vin')).toHaveText(stickers[19]);
  await expect(line(page, WAIT)).toHaveClass(/needs-fix/);   // still waiting for its own
});

test('[QA R2-3] ordinary (not pre-sell) raw receiving: one Undo still removes the shoe just stickered', async ({ page }) => {
  await rawMode(page);
  await toScanBar(page);
  // Not a pre-sell shipment: go back and untick it.
  await page.getByRole('button', { name: /Back/ }).first().click();
  await page.locator('.presell-check input').uncheck();
  await page.getByRole('button', { name: 'Next →' }).click();
  const SKU = `E2E-NOID-PLAIN-${stamp}`;
  await scan(page, SKU);
  await expect(line(page, SKU)).toBeVisible({ timeout: 10_000 });
  await scan(page, stickers[20]);
  await expect(line(page, SKU)).not.toHaveClass(/needs-fix/);
  await page.locator('.scan-undo').click();
  await expect(line(page, SKU)).toHaveCount(0);
});

test('[QA R2-1 / R2-10 / R2-11] bare is decided by the server, survives a cancelled box-swap print, and a shoe with no code frees only itself', async ({ request }) => {
  const sku = `E2E-NOID-SRV-${stamp}`;
  const r = await request.post('/api/batches/commit', {
    headers: wh(),
    data: {
      kind: 'receiving',
      batch: { supplier: SUPPLIER, tracking: `E2E-NOID-V-${Date.now()}`, preSell: true, preSellScope: 'some' },
      items: [
        { name: 'E2E NoId Runner', sku, size: '8', withBox: true, preSell: true },                      // flag OMITTED
        { name: 'E2E NoId Runner', sku, size: '9', withBox: true, preSell: true, noSticker: false },    // flag false
        { name: 'E2E NoId Swap', sku, size: '10', withBox: false, boxSwap: true, preSell: true },
        { name: 'E2E NoId No Code', sku: '', size: '9', withBox: true, preSell: true, vin: stickers[21] },   // wears a 1ID
      ],
      issues: [],
    },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const [b] = await q('SELECT * FROM batches WHERE batch_code = $1', [(await r.json()).batchCode]);
  // R2-10: a caller that does not say "bare" cannot save a bare pair as stickered.
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1 AND no_sticker', [b.id]))[0].n).toBe(3);

  // R2-1: the box swap done the "print its VIN" way — and the print never confirmed.
  const swap = (await q(`SELECT id FROM items WHERE batch_id = $1 AND status = 'box_swap'`, [b.id]))[0];
  const sw = await request.post('/api/items/box-swap', { headers: wh(), data: { itemId: Number(swap.id) } });
  expect(sw.ok(), await sw.text()).toBeTruthy();
  expect((await q('SELECT status, no_sticker FROM items WHERE id = $1', [swap.id]))[0]).toEqual({ status: 'needs_shelf', no_sticker: true });
  expect((await request.post('/api/presell/release', { headers: wh(), data: { batchId: b.id } })).status()).toBe(409);

  // R2-11: "Not pre-sell" on the shoe with NO style code frees that shoe only.
  const one = await request.post('/api/presell/release', { headers: wh(), data: { batchId: b.id, sku: null, reason: 'not_presell' } });
  expect(one.ok(), await one.text()).toBeTruthy();
  expect((await one.json()).released).toBe(1);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE batch_id = $1 AND pre_sell', [b.id]))[0].n).toBe(3);
  // …and the count works on a row with no style code too (it has no 1ID to scan instead).
  const nb = await request.post('/api/batches/commit', {
    headers: wh(),
    data: { kind: 'receiving', batch: { supplier: SUPPLIER, tracking: `E2E-NOID-W-${Date.now()}`, preSell: true, preSellScope: 'some' },
      items: [{ name: 'E2E NoId No Code', sku: '', size: '9', withBox: true, preSell: true }], issues: [] },
  });
  const [b2] = await q('SELECT * FROM batches WHERE batch_code = $1', [(await nb.json()).batchCode]);
  const ms = await request.post('/api/presell/mark-sold', { headers: wh(), data: { batchId: b2.id, sku: null, size: '9', qty: 1 } });
  expect(ms.ok(), await ms.text()).toBeTruthy();
  expect((await q('SELECT status FROM items WHERE batch_id = $1', [b2.id]))[0].status).toBe('pre_sold');
});

test('[QA R2-12] confirming more labels than one request may carry is refused whole, never cut short', async ({ request }) => {
  const sku = `E2E-NOID-MANY-${stamp}`;
  const b = await receive(request, sku, 2);
  const many = Array.from({ length: 2001 }, (_, i) => `SBM-260101-${String(i).padStart(6, '0')}`);
  expect((await sticker(request, { batchId: b.id, sku, size: '9', action: 'labelled', vins: many })).status()).toBe(400);
  const printed = (await (await sticker(request, { batchId: b.id, sku, size: '9', action: 'labels' })).json()).items;
  // One of two confirmed: the answer says one is left, so the page keeps asking.
  expect(await (await sticker(request, { batchId: b.id, sku, size: '9', action: 'labelled', vins: [printed[0].vin] })).json()).toMatchObject({ confirmed: 1, left: 1 });
});
