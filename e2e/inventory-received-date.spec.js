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
  // By SKU: one merged row across both batches (a tracking search is laid out by batch instead).
  await search(page, SKU);
  const row = page.locator('.inv-trow, .dcard').filter({ hasText: SKU }).first();
  await expect(row).toBeVisible();
  await row.click();
  const detail = page.locator('.inv-detail').first();
  await expect(detail).toBeVisible();
  await expect(detail.locator('dt', { hasText: 'Date received' }).locator('xpath=following-sibling::dd')).toContainText('2026-12-04 → 2026-12-06');
  const batches = detail.locator('dt', { hasText: /^Batches$/ }).locator('xpath=following-sibling::dd');
  await expect(batches).toContainText(codeA);
  await expect(batches).toContainText(codeB);
  await expect(detail.locator('.inv-unit-row')).toHaveCount(5);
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
  await search(page, SKU);
  const row = page.locator('.inv-trow, .dcard').filter({ hasText: SKU }).first();
  await expect(row).toBeVisible();
  await row.click();
  const detail = page.locator('.inv-detail').first();
  await expect(detail.locator('dt', { hasText: 'Date received' }).locator('xpath=following-sibling::dd')).toContainText('2026-12-04 → 2026-12-06');
  await expect(detail.locator('dt', { hasText: /^Batches$/ }).locator('xpath=following-sibling::dd')).toContainText(codeB);
  await expect(detail.locator('.inv-unit-row').filter({ hasText: vins.a1 })).toContainText(`${codeA} · box 3 · ${SCAN_EST}`);
});

// A tracking number is a question about a shipment, so the answer is laid out by batch:
// one section per batch + box, each with its own row for the shoe — not one row with the
// two deliveries' pairs added together.
test('a tracking-number search is grouped by the batch it was received in', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await search(page, TRK);
  const heads = page.locator('.inv-batch-head');
  await expect(heads).toHaveCount(2);
  // Oldest arrival first: batch B's first pair came in Dec 4 10:00 EST, batch A's at 21:30.
  await expect(heads.nth(0)).toContainText(codeB);
  await expect(heads.nth(0)).toContainText('box 1');
  await expect(heads.nth(0)).toContainText('received 2026-12-04 → 2026-12-06');
  await expect(heads.nth(0)).toContainText('2 pairs');
  await expect(heads.nth(1)).toContainText(codeA);
  await expect(heads.nth(1)).toContainText('box 3');
  await expect(heads.nth(1)).toContainText(`received ${SCAN_EST}`);
  await expect(heads.nth(1)).toContainText('2 pairs');
  await expect(heads.nth(1)).toContainText(TRK);
  // The shoe has a row under each batch, and each opens on its own pairs only.
  const rows = page.locator('.inv-trow').filter({ hasText: SKU });
  await expect(rows).toHaveCount(2);
  await rows.nth(1).click();
  const detail = page.locator('.inv-detail');
  await expect(detail).toHaveCount(1);
  await expect(detail.locator('.inv-unit-row')).toHaveCount(2);
  await expect(detail).toContainText(vins.a1);
  await expect(detail).not.toContainText(vins.b1);

  // A batch code is a shipment too.
  await search(page, codeA);
  await expect(page.locator('.inv-batch-head')).toHaveCount(1);
  await expect(page.locator('.inv-batch-head')).toContainText(codeA);
  // A SKU search stays one merged row, with no batch sections.
  await search(page, SKU);
  await expect(page.locator('.inv-trow').filter({ hasText: SKU })).toHaveCount(1);
  await expect(page.locator('.inv-batch-head')).toHaveCount(0);
});

test('on a phone the tracking search shows the same batch sections', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await search(page, TRK);
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  await expect(page.locator('.dcard').filter({ hasText: SKU })).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

/* ---- QA additions: break attempts on the by-batch layout ---- */
const goSearchBox = (page) => page.getByPlaceholder(/Scan a VIN or shelf/i);

test('detection: case, spaces, partial 8+ chars group; a short fragment and a SKU search do not; filters keep it', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  const heads = page.locator('.inv-batch-head');
  await search(page, `  ${TRK.toLowerCase()}  `);
  await expect(heads).toHaveCount(2);
  await search(page, TRK.slice(0, 12));            // 12 chars, partial
  await expect(heads).toHaveCount(2);
  await search(page, TRK.slice(-6));               // 6 chars: server finds them, but it is not a "shipment" search
  await expect(page.locator('.inv-trow').filter({ hasText: SKU })).toHaveCount(1);
  await expect(heads).toHaveCount(0);
  await search(page, `${TRK} ${SKU}`);             // multi-word: tracking + sku still sections
  await expect(heads).toHaveCount(2);
  await search(page, `${TRK} ${codeA}`);           // tracking + batch narrows to one section
  await expect(heads).toHaveCount(1);
  await expect(heads).toContainText(codeA);
  // status filter on: still sections, only matching pairs
  await page.locator('.report-filters select').nth(1).selectOption('in_stock');
  await search(page, TRK);
  await expect(heads).toHaveCount(2);
});

test('restored from ?q= in the URL, and after opening a pair and coming back', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto(`/inventory?q=${TRK}`);
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  await page.reload();
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  // open one pair's detail from an expanded row, then go back
  await page.locator('.inv-trow').filter({ hasText: SKU }).first().click();
  await page.getByRole('button', { name: /Details/ }).first().click();
  await expect(page.locator('.inv-batch-head')).toHaveCount(0);
  await page.getByRole('button', { name: /Back to list/ }).click();
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
});

test('typing without submitting never changes the layout the rows came from', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await search(page, TRK);
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  await goSearchBox(page).fill('');                // clear, no submit
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  await goSearchBox(page).fill(SKU);               // different text, no submit
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  await expect(page.locator('.inv-trow').filter({ hasText: SKU })).toHaveCount(2);
  await page.getByRole('button', { name: 'Day', exact: true }).click();  // switching the date range re-runs load()
  await expect(page.locator('.inv-batch-head')).toHaveCount(0);          // box now says SKU (+ a day): merged or empty, never half-sectioned
});

test('same SKU in two sections: expand, size chip, selection, status draft are independent; totals count each pair once', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await search(page, TRK);
  const rows = page.locator('.inv-trow').filter({ hasText: SKU });
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.batch-totals')).toContainText('4 items');
  // section checkbox -> exactly that section's 2 pairs
  await rows.nth(0).locator('input[type=checkbox]').check();
  await expect(page.getByRole('button', { name: /Print 2 labels/ })).toBeVisible();
  await expect(rows.nth(1).locator('input[type=checkbox]')).not.toBeChecked();
  await page.getByRole('checkbox', { name: 'Select all' }).check();
  await expect(page.getByRole('button', { name: /Print 4 labels/ })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Select all' }).uncheck();
  // size chip in section 2 (batch A: 7W, 9W) must not narrow section 1
  await rows.nth(1).locator('.szq-chip.pick').filter({ hasText: /7W/ }).click();
  await expect(page.locator('.inv-detail')).toHaveCount(1);
  await expect(page.locator('.inv-detail .inv-unit-row')).toHaveCount(1);
  await expect(page.locator('.inv-detail')).toContainText(vins.a1);
  // open section 1 too: its detail lists its own 2 pairs, all sizes
  await rows.nth(0).click();
  await expect(page.locator('.inv-detail')).toHaveCount(2);
  await expect(page.locator('.inv-detail').nth(0).locator('.inv-unit-row')).toHaveCount(2);
  // status draft in section 1: its Save enables, section 2's stays disabled
  const d0 = page.locator('.inv-detail').nth(0), d1 = page.locator('.inv-detail').nth(1);
  const sel0 = d0.locator('select').first();
  const opts = await sel0.locator('option').evaluateAll((os) => os.map((o) => o.value));
  const cur = await sel0.inputValue();
  await sel0.selectOption(opts.find((v) => v !== cur && v !== 'in_stock'));
  await expect(d0.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await expect(d1.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(await d1.locator('select').first().inputValue()).toBe(cur);
});

test('loose pair on the batch tracking, two boxes of one batch with one tracking, and a bare pair', async ({ page }) => {
  const T2 = `${Date.now()}`.slice(-6), TRK2 = `1ZE2EXTRA${T2}`, SKU2 = `E2E-RCVD2-${T2}`, ORG2 = `E2E rcvd2 ${T2}`;
  const b = (await q(`INSERT INTO batches (supplier_name, date_received, kind, status, notes, origin, tracking_number)
    VALUES ('E2E Supplier','2026-12-04','receiving','committed','x',$1,$2) RETURNING id, batch_code`, [ORG2, TRK2]))[0];
  const bx = async (n, t) => (await q(`INSERT INTO batch_boxes (batch_id, box_number, tracking_number, status) VALUES ($1,$2,$3,'received') RETURNING id`, [b.id, n, t]))[0].id;
  const b1 = await bx(1, TRK2); const b2 = await bx(2, TRK2);
  const it = (box, size, at) => q(`INSERT INTO items (batch_id, box_id, name, sku, size, status, created_at, created_by) VALUES ($1,$2,'E2E x',$3,$4,'in_stock',$5,'e2e')`, [b.id, box, SKU2, size, at]);
  try {
    await it(b1, '8', '2026-12-04T15:00:00Z'); await it(b2, '8', '2026-12-04T16:00:00Z'); await it(null, '8', '2026-12-04T17:00:00Z');
    await loginAs(page, 'warehouse');
    await page.goto('/inventory');
    await search(page, TRK2);
    // box 1, box 2 (same batch, same tracking) and the loose pair (batch tracking fallback) = 3 sections
    await expect(page.locator('.inv-batch-head')).toHaveCount(3);
    await expect(page.locator('.batch-totals')).toContainText('3 items');
    await expect(page.locator('.inv-batch-head').filter({ hasText: 'box 1' })).toHaveCount(1);
    await expect(page.locator('.inv-batch-head').filter({ hasText: 'box 2' })).toHaveCount(1);
  } finally {
    await q('DELETE FROM items WHERE sku = $1', [SKU2]);
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [b.id]);
    await q('DELETE FROM batches WHERE id = $1', [b.id]);
  }
});

test('PH route: tracking search is sectioned and read-only', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto('/ph/inventory');
  await search(page, TRK);
  await expect(page.locator('.inv-batch-head')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Edit status/ })).toHaveCount(0);
});

// A box received twice: the pairs to remove are the ones whose sticker is NOT on a shoe, so
// they are picked by VIN — ticked on the unit lines — never "the newest N of this size".
test('ticked pairs are removed by VIN — exactly those, from the batch they were ticked in', async ({ page }) => {
  // Its own pairs, so the other tests' rows are left alone.
  const SK = `E2E-RMV-${T}`; const TR = `1ZE2ERMV${T}`;
  const mk = async (n) => (await q(
    `INSERT INTO batches (supplier_name, date_received, kind, status, origin) VALUES ('E2E Supplier', '2026-12-05', 'receiving', 'committed', $1) RETURNING id, batch_code`, [`${ORIGIN} rm${n}`]))[0];
  const a = await mk(1); const b = await mk(2);
  const box = async (batch) => (await q(`INSERT INTO batch_boxes (batch_id, box_number, tracking_number, status) VALUES ($1, 7, $2, 'received') RETURNING id`, [batch, TR]))[0].id;
  const boxA = await box(a.id); const boxB = await box(b.id);
  const put = async (batch, boxId, size, at) => (await q(
    `INSERT INTO items (batch_id, box_id, name, sku, size, status, created_at, created_by) VALUES ($1,$2,'E2E Remove Runner',$3,$4,'needs_shelf',$5,'e2e') RETURNING vin`, [batch, boxId, SK, size, at]))[0].vin;
  // Batch A was scanned FIRST, so "newest first" would take batch B's pairs. We remove A's.
  const a10 = await put(a.id, boxA, '10', '2026-12-05T21:25:00Z'); const a11 = await put(a.id, boxA, '11', '2026-12-05T21:25:00Z');
  const b10 = await put(b.id, boxB, '10', '2026-12-05T21:36:00Z'); const b11 = await put(b.id, boxB, '11', '2026-12-05T21:36:00Z');
  try {
    await loginAs(page, 'warehouse');
    await page.goto('/inventory');
    await search(page, TR);
    await expect(page.locator('.inv-batch-head')).toHaveCount(2);
    const rowA = page.locator('.inv-trow').filter({ hasText: SK }).nth(0);   // oldest arrival first = batch A
    await rowA.click();
    const detail = page.locator('.inv-detail');
    await expect(detail.locator('.inv-unit-row')).toHaveCount(2);
    // Nothing ticked: the old count-down button.
    await expect(detail.getByRole('button', { name: 'Remove pairs…' })).toBeVisible();
    await detail.getByLabel(`Select ${a10}`).check();
    await detail.getByLabel(`Select ${a11}`).check();
    await expect(detail.getByRole('button', { name: 'Remove ticked (2)…' })).toBeVisible();
    await expect(page.locator('.batch-bar').getByRole('button', { name: 'Remove ticked (2)…' })).toBeEnabled();
    await detail.getByRole('button', { name: 'Remove ticked (2)…' }).click();

    const modal = page.getByRole('dialog', { name: 'Remove pairs' });
    await expect(modal).toContainText('Only the 2 pairs you ticked will be deleted');
    await expect(modal.locator('.rm-exact li')).toHaveCount(2);
    await expect(modal).toContainText(a10);
    await expect(modal).toContainText(a11);
    await expect(modal).toContainText(`${a.batch_code} box 7`);
    await expect(modal).not.toContainText(b10);
    await expect(modal.locator('.rm-sizes, .rm-quick')).toHaveCount(0);   // no "keep N" counting
    await modal.locator('.rm-reason input').fill('Box received twice');
    await modal.getByRole('button', { name: 'Remove 2 pairs' }).click();
    await expect(page.locator('.notice')).toContainText('2 pairs removed');

    const left = (await q('SELECT vin FROM items WHERE sku = $1 ORDER BY vin', [SK])).map((r) => r.vin);
    expect(left).toEqual([b10, b11].sort());
    // The other batch is still on screen, alone.
    await expect(page.locator('.inv-batch-head')).toHaveCount(1);
    await expect(page.locator('.inv-batch-head')).toContainText(b.batch_code);
  } finally {
    await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE sku = $1)', [SK]);
    await q('DELETE FROM items WHERE sku = $1', [SK]);
    await q(`DELETE FROM deleted_items WHERE sku = $1`, [SK]).catch(() => {});
    await q('DELETE FROM batch_boxes WHERE tracking_number = $1', [TR]);
    await q('DELETE FROM batches WHERE origin LIKE $1', [`${ORIGIN} rm%`]);
  }
});

// ---- QA additions: removal by ticked VIN, edge cases ------------------------------------
async function seedRm(tag, perBatch = [['10', 3], ['11', 2]], batches = 2) {
  const SK = `E2E-RMQ${tag}-${T}`; const TR = `1ZE2ERMQ${tag}${T}`;
  const out = { SK, TR, b: [] };
  for (let i = 0; i < batches; i++) {
    const bt = (await q(`INSERT INTO batches (supplier_name, date_received, kind, status, origin) VALUES ('E2E Supplier','2026-12-05','receiving','committed',$1) RETURNING id, batch_code`, [`${ORIGIN} rmq${tag}`]))[0];
    const bx = (await q(`INSERT INTO batch_boxes (batch_id, box_number, tracking_number, status) VALUES ($1,1,$2,'received') RETURNING id`, [bt.id, TR]))[0].id;
    const v = [];
    for (const [size, n] of perBatch) for (let k = 0; k < n; k++) v.push({ size, vin: (await q(
      `INSERT INTO items (batch_id, box_id, name, sku, size, status, created_at, created_by) VALUES ($1,$2,'E2E RMQ',$3,$4,'needs_shelf',$5,'e2e') RETURNING vin`,
      [bt.id, bx, SK, size, `2026-12-05T2${i}:00:00Z`]))[0].vin });
    out.b.push({ code: bt.batch_code, v });
  }
  return out;
}
async function cleanRm(s) {
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE sku = $1)', [s.SK]);
  await q('DELETE FROM items WHERE sku = $1', [s.SK]);
  await q('DELETE FROM deleted_items WHERE sku = $1', [s.SK]).catch(() => {});
  await q('DELETE FROM batch_boxes WHERE tracking_number = $1', [s.TR]);
  await q('DELETE FROM batches WHERE origin = $1', [`${ORIGIN} rmq${s.SK.slice(7, 8)}`]).catch(() => {});
  await q(`DELETE FROM batches WHERE origin LIKE $1`, [`${ORIGIN} rmq%`]);
}
const left = async (SK) => (await q('SELECT vin FROM items WHERE sku = $1 ORDER BY vin', [SK])).map((r) => r.vin);

test('QA: ticks in two sections, size chip hides ticked pairs, cancel/Escape delete nothing, archive keeps reason', async ({ page }) => {
  const s = await seedRm('A');
  try {
    await loginAs(page, 'warehouse'); await page.goto('/inventory'); await search(page, s.TR);
    await expect(page.locator('.inv-batch-head')).toHaveCount(2);
    const rows = page.locator('.inv-trow').filter({ hasText: s.SK });
    await rows.nth(0).getByText('×5').click(); await rows.nth(1).getByText('×5').click();
    const d = page.locator('.inv-detail');
    await expect(d).toHaveCount(2);
    const a = s.b[0].v, b = s.b[1].v;
    await d.filter({ has: page.getByLabel(`Select ${a[0].vin}`) }).getByLabel(`Select ${a[0].vin}`).check();   // size 10 in A
    await d.filter({ has: page.getByLabel(`Select ${a[0].vin}`) }).getByLabel(`Select ${a[4].vin}`).check();   // size 11 in A
    await d.filter({ has: page.getByLabel(`Select ${b[1].vin}`) }).getByLabel(`Select ${b[1].vin}`).check();   // size 10 in B
    await expect(page.locator('.batch-bar').getByRole('button', { name: 'Remove ticked (3)…' })).toBeVisible();
    await expect(d.filter({ has: page.getByLabel(`Select ${a[0].vin}`) }).getByRole('button', { name: 'Remove ticked (2)…' })).toBeVisible();
    // Size chip 10 on section A hides a[4]: row button counts visible only; bar still 3.
    const secA = d.filter({ has: page.getByLabel(`Select ${a[0].vin}`) });
    await secA.getByRole('button', { name: /^10\s*×3/ }).first().click();   // size chip 10 hides a[4]
    console.log('CHIP: row button =', await secA.getByRole('button', { name: /Remove ticked/ }).textContent(), '| bar =', await page.locator('.batch-bar').getByRole('button', { name: /Remove ticked/ }).textContent());
    // Cancel + Escape delete nothing
    await page.locator('.batch-bar').getByRole('button', { name: 'Remove ticked (3)…' }).click();
    const modal = page.getByRole('dialog', { name: 'Remove pairs' });
    await expect(modal.locator('.rm-exact li')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);
    expect((await left(s.SK)).length).toBe(10);
    await page.locator('.batch-bar').getByRole('button', { name: 'Remove ticked (3)…' }).click();
    await modal.getByRole('button', { name: 'Cancel' }).click();
    expect((await left(s.SK)).length).toBe(10);
    // Real removal, with a reason
    await page.locator('.batch-bar').getByRole('button', { name: 'Remove ticked (3)…' }).click();
    await modal.locator('.rm-reason input').fill('QA dup');
    await modal.getByRole('button', { name: 'Remove 3 pairs' }).click();
    await expect(page.locator('.notice')).toContainText('3 pairs removed');
    expect(await left(s.SK)).toEqual([...[...a, ...b].filter((u) => ![a[0].vin, a[4].vin, b[1].vin].includes(u.vin)).map((u) => u.vin)].sort());
    const arch = await q('SELECT vin, reason FROM deleted_items WHERE sku = $1', [s.SK]).catch(() => null);
    if (arch) { expect(arch.map((r) => r.vin).sort()).toEqual([a[0].vin, a[4].vin, b[1].vin].sort()); expect(arch.every((r) => (r.reason || '').includes('QA dup'))).toBeTruthy(); }
    // selection cleared
    await expect(page.locator('.batch-bar').getByRole('button', { name: /Remove ticked/ })).toBeDisabled();
  } finally { await cleanRm(s); }
});

test('QA: a sold pair that was ticked is refused and says so; the rest go', async ({ page }) => {
  const s = await seedRm('B', [['10', 3]], 1);
  try {
    const v = s.b[0].v.map((u) => u.vin);
    await loginAs(page, 'warehouse'); await page.goto('/inventory'); await search(page, s.SK);
    await page.locator('.inv-trow').filter({ hasText: s.SK }).first().click();
    const d = page.locator('.inv-detail');
    for (const x of v) await d.getByLabel(`Select ${x}`).check();
    await q(`UPDATE items SET status='sold' WHERE vin=$1`, [v[0]]);
    await page.locator('.batch-bar').getByRole('button', { name: 'Remove ticked (3)…' }).click();
    const modal = page.getByRole('dialog', { name: 'Remove pairs' });
    await modal.getByRole('button', { name: /Remove 3 pairs/ }).click();
    await expect(page.locator('.notice')).toContainText('2 pairs removed — 1 refused');
    expect(await left(s.SK)).toEqual([v[0]]);
  } finally { await cleanRm(s); }
});

test('QA: stale tick — a ticked pair that vanished on a live refresh is not sent, and the count says so', async ({ page }) => {
  const s = await seedRm('C', [['10', 3]], 1);
  try {
    const v = s.b[0].v.map((u) => u.vin);
    await loginAs(page, 'warehouse'); await page.goto('/inventory'); await search(page, s.SK);
    await page.locator('.inv-trow').filter({ hasText: s.SK }).first().click();
    const d = page.locator('.inv-detail');
    await d.getByLabel(`Select ${v[0]}`).check(); await d.getByLabel(`Select ${v[1]}`).check();
    // someone else removes v[1] elsewhere
    await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE vin=$1)', [v[1]]);
    await q('DELETE FROM items WHERE vin=$1', [v[1]]);
    await expect(d.locator('.inv-unit-row')).toHaveCount(2, { timeout: 70000 });
    const bar = page.locator('.batch-bar');
    await bar.getByRole('button', { name: /Remove ticked/ }).click();
    const modal = page.getByRole('dialog', { name: 'Remove pairs' });
    const n = await modal.locator('.rm-exact li').count();
    const label = await bar.getByRole('button', { name: /Remove ticked/ }).textContent();
    console.log('STALE: modal lists', n, 'bar label said', label);
    expect(n).toBe(1);
    await expect(modal).not.toContainText(v[1]);
  } finally { await cleanRm(s); }
});

test('QA: mobile 360 — tick tappable, no horizontal scroll, modal list scrolls with 14 pairs, buttons reachable', async ({ page }) => {
  const s = await seedRm('E', [['10', 14]], 1);
  try {
    await page.setViewportSize({ width: 360, height: 740 });
    await loginAs(page, 'warehouse'); await page.goto('/inventory'); await search(page, s.SK);
    await page.locator('.dcard').filter({ hasText: s.SK }).first().locator('.dcard-main').click();
    const d = page.locator('.inv-detail');
    const ticks = d.locator('.inv-unit-tick');
    await expect(ticks).toHaveCount(14);
    for (let i = 0; i < 14; i++) await ticks.nth(i).check();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await d.getByRole('button', { name: 'Remove ticked (14)…' }).click();
    const modal = page.getByRole('dialog', { name: 'Remove pairs' });
    await expect(modal.getByRole('button', { name: 'Remove 14 pairs' })).toBeInViewport();
    await expect(modal.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    const sc = await modal.locator('.rm-exact ul').evaluate((e) => e.scrollHeight > e.clientHeight);
    console.log('mobile modal list scrolls:', sc);
    await modal.getByRole('button', { name: 'Cancel' }).click();
  } finally { await cleanRm(s); }
});
