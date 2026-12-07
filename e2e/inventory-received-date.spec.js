// "Received" on Inventory is the pair's OWN scan day (EST), not the batch's date; a batch
// code or a box's tracking number is a search; and an expanded row (every pair of a SKU in
// one status) says which batches / boxes / days it holds.
//
// The browser runs in Asia/Manila: 21:30 EST on Dec 4 is already Dec 5 there (and 02:30 UTC),
// so a screen that used the viewer's or the database's clock would print Dec 5.
import { test, expect } from '@playwright/test';
import { loginAs, loadEnv } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const T = `${Date.now()}`.slice(-6);
const SKU = `E2E-RCVD-${T}`;
const NAME = 'E2E Received Date Runner';
const TRK = `1ZE2ETRK${T}`;
const ORIGIN = `E2E received date ${T}`;
const SCAN_UTC = '2026-12-05T02:30:00Z';      // = Dec 4, 21:30 EST
const SCAN_EST = '2026-12-04';
const BATCH_DAY = '2026-11-20';
const vins = {};
let codeA, codeB;

test.use({ timezoneId: 'Asia/Manila' });
test.beforeEach(async ({ page }) => { page.on('pageerror', (err) => { throw err; }); });

test.beforeAll(async () => {
  const mk = async (day, notes) => (await q(
    `INSERT INTO batches (supplier_name, date_received, kind, status, notes, origin, tracking_number)
     VALUES ('E2E Supplier', $1, 'receiving', 'committed', $2, $3, NULL) RETURNING id, batch_code`, [day, notes, ORIGIN]))[0];
  const a = await mk(BATCH_DAY, 'A'); const b = await mk('2026-12-04', 'B');
  codeA = a.batch_code; codeB = b.batch_code;
  const box = async (batch, n, trk) => (await q(
    `INSERT INTO batch_boxes (batch_id, box_number, tracking_number, status) VALUES ($1,$2,$3,'received') RETURNING id`, [batch, n, trk]))[0].id;
  const boxA = await box(a.id, 3, TRK); const boxB = await box(b.id, 1, TRK);
  const item = async (key, batch, boxId, size, createdAt) => {
    const r = await q(
      `INSERT INTO items (batch_id, box_id, name, sku, size, status, created_at, created_by)
       VALUES ($1,$2,$3,$4,$5,'in_stock',$6,'e2e') RETURNING vin`, [batch, boxId, NAME, SKU, size, createdAt]);
    vins[key] = r[0].vin;
  };
  await item('a1', a.id, boxA, '7W', SCAN_UTC);
  await item('a2', a.id, boxA, '9W', SCAN_UTC);
  await item('b1', b.id, boxB, '7W', '2026-12-04T15:00:00Z');   // 10:00 EST, same day as batch B
  await item('c1', b.id, boxB, '8W', '2026-12-06T15:00:00Z');   // a later day in the same batch
  await item('bare', null, null, '9W', SCAN_UTC);               // no batch, no box
});

test.afterAll(async () => {
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE sku = $1)', [SKU]);
  await q('DELETE FROM items WHERE sku = $1', [SKU]);
  await q('DELETE FROM batch_boxes WHERE tracking_number = $1', [TRK]);
  await q('DELETE FROM batches WHERE origin = $1', [ORIGIN]);
  await pool.end();
});

const search = async (page, text) => {
  await page.getByPlaceholder(/Scan a VIN or shelf/i).fill(text);
  await page.getByRole('button', { name: 'Go', exact: true }).click();
};
const apiQuery = (page, params) => page.evaluate(async (p) => {
  const r = await fetch(`/api/items/query?${new URLSearchParams(p)}`, { headers: { authorization: `Bearer ${sessionStorage.getItem('sb_session_token')}` } });
  return { status: r.status, body: await r.json() };
}, params);

test('API: tracking number lists pairs of BOTH batches, once each; batch code works; no pair dropped', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  const trk = await apiQuery(page, { q: TRK });
  expect(trk.status).toBe(200);
  const rows = (trk.body.items || trk.body.rows || trk.body);
  const got = rows.map((r) => r.vin).sort();
  expect(got).toEqual([vins.a1, vins.a2, vins.b1, vins.c1].sort());
  expect(new Set(rows.map((r) => r.batch_code))).toEqual(new Set([codeA, codeB]));
  expect(rows.find((r) => r.vin === vins.a1)).toMatchObject({ box_number: 3, tracking_number: TRK });

  const byCode = (await apiQuery(page, { q: codeA })).body;
  expect((byCode.items || byCode.rows || byCode).map((r) => r.vin).sort()).toEqual([vins.a1, vins.a2].sort());

  // Every keyword still required: SKU + tracking narrows; SKU + a wrong word finds nothing.
  const both = (await apiQuery(page, { q: `${SKU} ${codeB}` })).body;
  expect((both.items || both.rows || both).map((r) => r.vin)).toEqual([vins.b1, vins.c1].sort());
  const none = (await apiQuery(page, { q: `${SKU} NOSUCHWORD` })).body;
  expect((none.items || none.rows || none)).toHaveLength(0);

  // Pairs with no batch/box are still found by SKU (LEFT JOINs drop nothing).
  const bySku = (await apiQuery(page, { q: SKU })).body;
  expect((bySku.items || bySku.rows || bySku).map((r) => r.vin).sort()).toEqual(Object.values(vins).sort());
});

test('detail shows the pair\'s own EST scan day plus the batch note, in Manila time', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await search(page, vins.a1);
  const recv = page.locator('dl dt', { hasText: /^Received$/ }).locator('xpath=following-sibling::dd').first();
  await expect(recv).toBeVisible();
  await expect(recv).toContainText(SCAN_EST);
  await expect(recv).toContainText(`batch ${codeA} dated ${BATCH_DAY}`);

  // Same day as its batch -> no note.
  await page.goto('/inventory');
  await search(page, vins.b1);
  const recvB = page.locator('dl dt', { hasText: /^Received$/ }).locator('xpath=following-sibling::dd').first();
  await expect(recvB).toContainText('2026-12-04');
  await expect(recvB).not.toContainText('dated');
});

test('expanded row: date span, both batches, per-unit batch · box · day; size chip narrows; bare pair tolerated', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await search(page, `${TRK}`);
  // tracking search: 3 pairs, all with batches
  const row = page.locator('.inv-trow, .dcard').filter({ hasText: SKU }).first();
  await expect(row).toBeVisible();
  await row.click();
  const detail = page.locator('.inv-detail').first();
  await expect(detail).toBeVisible();
  await expect(detail.locator('dt', { hasText: 'Date received' }).locator('xpath=following-sibling::dd')).toContainText('2026-12-04 → 2026-12-06');
  const batches = detail.locator('dt', { hasText: /^Batches$/ }).locator('xpath=following-sibling::dd');
  await expect(batches).toContainText(codeA);
  await expect(batches).toContainText(codeB);
  await expect(detail.locator('.inv-unit-row')).toHaveCount(4);
  await expect(detail.locator('.inv-unit-row').filter({ hasText: vins.a1 })).toContainText(`${codeA} · box 3 · ${SCAN_EST}`);
  await expect(detail.locator('.inv-unit-row').filter({ hasText: vins.b1 })).toContainText(`${codeB} · box 1 · 2026-12-04`);

  // Whole SKU incl. the bare pair (no batch): no crash, no batch text on its line.
  await page.goto('/inventory');
  await search(page, SKU);
  const row2 = page.locator('.inv-trow, .dcard').filter({ hasText: SKU }).first();
  await row2.click();
  const d2 = page.locator('.inv-detail').first();
  await expect(d2.locator('.inv-unit-row')).toHaveCount(5);
  const bare = d2.locator('.inv-unit-row').filter({ hasText: vins.bare });
  await expect(bare).not.toContainText('B-');
  await expect(d2.locator('dt', { hasText: /^Batches$/ }).locator('xpath=following-sibling::dd')).toContainText(codeA);

  // Size chip: 7W only -> A1 + B1, span still reads from those two only.
  await d2.locator('.szq-chip.pick', { hasText: '7W' }).click();
  await expect(d2.locator('.inv-unit-row')).toHaveCount(2);
  const dr = d2.locator('dt', { hasText: 'Date received' }).locator('xpath=following-sibling::dd');
  await expect(dr).toHaveText('2026-12-04');   // 8W (Dec 6) is out of the narrowed set
});

test('PH route (read-only) shows the same received day and batches', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto('/ph/inventory');
  await search(page, TRK);
  const row = page.locator('.inv-trow, .dcard').filter({ hasText: SKU }).first();
  await expect(row).toBeVisible();
  await row.click();
  const detail = page.locator('.inv-detail').first();
  await expect(detail.locator('dt', { hasText: 'Date received' }).locator('xpath=following-sibling::dd')).toContainText('2026-12-04 → 2026-12-06');
  await expect(detail.locator('dt', { hasText: /^Batches$/ }).locator('xpath=following-sibling::dd')).toContainText(codeB);
  await expect(detail.locator('.inv-unit-row').filter({ hasText: vins.a1 })).toContainText(`${codeA} · box 3 · ${SCAN_EST}`);
});
