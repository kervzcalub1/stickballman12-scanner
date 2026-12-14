// Continuing a multi-box batch from the Batch page.
//
// Reported from the floor: "How do I continue a batch? I go into Batches, click the
// batch, and there's no obvious way to continue or add items to any of the boxes
// marked 'pending'." He was right — a pending row was a dead end. The only visible
// action was "+ Add box", which creates box N+1 rather than filling the box in front
// of him, so following it would have quietly built a batch of empty boxes.
//
// A pending box now carries its own "Add items", and the scans land in THAT box —
// same row, same number, same tracking.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const authHeaders = () => ({
  Authorization: `Bearer ${signToken({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' })}`,
});

const SUPPLIER = 'E2E Continue-Box Supplier';
const SKU = 'E2E-CONTBOX-A';
let batchId = null;
let batchCode = null;

// An open 3-box batch whose boxes are all recorded but empty — exactly the screen
// that prompted the report.
test.beforeAll(async ({ request }) => {
  const created = await request.post('/api/batches/create-open', {
    headers: authHeaders(),
    data: { batch: { buyer: 'stickballman12', supplier: SUPPLIER, dateReceived: '2026-08-13', expectedBoxes: 3 } },
  });
  expect(created.status()).toBe(200);
  ({ id: batchId, batchCode } = await created.json());
  const synced = await request.post('/api/batches/sync-boxes', {
    headers: authHeaders(),
    data: {
      batchId,
      boxes: [1, 2, 3].map((n) => ({ boxNumber: n, trackingNumber: `E2E-CONT-${n}` })),
    },
  });
  expect(synced.status()).toBe(200);
});

test.afterAll(async () => {
  await q("DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE sku LIKE 'E2E-CONTBOX-%')");
  await q("DELETE FROM items WHERE sku LIKE 'E2E-CONTBOX-%'");
  await q("DELETE FROM deleted_items WHERE sku LIKE 'E2E-CONTBOX-%'");
  // Sweep the supplier, not just this run's batch — a spec that fails midway would
  // otherwise leave an open batch behind in the dev DB on every attempt.
  await q('DELETE FROM batch_boxes WHERE batch_id IN (SELECT id FROM batches WHERE supplier_name = $1)', [SUPPLIER]);
  await q('DELETE FROM batches WHERE supplier_name = $1', [SUPPLIER]);
  await pool.end();
});

// /batches has no deep link — the batch is reached the way staff reach it.
async function openBatch(page) {
  await page.goto('/batches');
  await page.locator('.batch-nav-row').filter({ hasText: batchCode }).first().click();
  await expect(page.locator('.batch-page-code')).toContainText(batchCode);
}

test('a pending box offers "Add items", and scans land in THAT box', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await openBatch(page);

  const row2 = page.locator('.box-row-wrap').filter({ hasText: 'Box 2' });
  await expect(row2).toContainText('pending');
  // The dead end this fixes: every pending row must offer the way forward.
  await expect(page.locator('.box-row-add')).toHaveCount(3);

  await row2.getByRole('button', { name: 'Add items' }).click();

  // Box mode, aimed at box 2 — not "Add a box", which is the other thing entirely.
  await expect(page.locator('.box-context')).toContainText('Box 2');
  await expect(page.locator('.rows-title').first()).toContainText('Continue box 2');
  // Its tracking comes along, so re-typing it isn't the price of continuing.
  await expect(page.locator('.track-field input').first()).toHaveValue('E2E-CONT-2');

  // Stub the catalogue so this spec tests the box plumbing, not a third party.
  await page.route('**/api/items/find*', (r) => r.fulfill({ json: { ok: true, product: null, units: [] } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({
    json: { ok: true, product: { name: 'E2E Continue Runner', sku: SKU, upc: null, image: null, brand: 'Nike', colorway: 'Black/White', sizes: ['9', '9.5'], gender: 'Men', source: 'alias' } },
  }));
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  // Rapid scan: the code goes straight into the cart, no dialog in between.
  await page.locator('.scanbar input').first().fill(SKU);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  const line = page.locator(`.recv-item[data-sku="${SKU}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  // The stub returns no scanned size, so the line lands needing one — fill it in
  // rather than losing the scan.
  await line.locator('.sz.need').fill('9.5');

  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: /Submit box/i }).click();
  await page.getByRole('button', { name: /Yes, (commit|submit)/i }).click();
  await expect(page.locator('.modal')).toContainText(/saved|received/i, { timeout: 15_000 });

  // The real assertion: the pair is in box 2 — the batch still has THREE boxes, and
  // no box 4 was quietly opened beside it.
  const boxes = await q('SELECT box_number, status, (SELECT count(*)::int FROM items i WHERE i.box_id = bx.id) AS n FROM batch_boxes bx WHERE batch_id = $1 ORDER BY box_number', [batchId]);
  expect(boxes.map((b) => b.box_number)).toEqual([1, 2, 3]);
  expect(boxes.find((b) => b.box_number === 2).n).toBe(1);
  expect(boxes.find((b) => b.box_number === 2).status).toBe('received');
  expect(boxes.filter((b) => b.box_number !== 2).every((b) => b.n === 0)).toBe(true);
});

test('a received box has no "Add items" — it offers "Edit box" instead', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await openBatch(page);
  const row2 = page.locator('.box-row-wrap').filter({ hasText: 'Box 2' });
  await expect(row2).toContainText('received');
  await expect(row2.getByRole('button', { name: 'Add items' })).toHaveCount(0);
  await expect(row2.getByRole('button', { name: 'Edit box' })).toHaveCount(1);
  // …while the ones still waiting keep theirs, and don't get a reopen.
  await expect(page.locator('.box-row-add')).toHaveCount(2);
  await expect(page.locator('.box-row-reopen')).toHaveCount(1);
});

// "I submitted box 3, then found two more pairs in it." Before this the only route was
// "+ Add box", which files those pairs as a box 4 that isn't on any carton. The batch is
// FINISHED by then in the worst case (the box that gets reopened was the last one in),
// so the reopen has to bring the batch back with it.
test('a submitted box can be reopened, and the extra pairs land in THAT box', async ({ page, request }) => {
  // Finish the batch first — the pairs are found after it says Done.
  const done = await request.post('/api/batches/set-status', { headers: authHeaders(), data: { id: batchId, status: 'done' } });
  expect(done.status()).toBe(200);
  const before = await q('SELECT id, received_by, received_at FROM batch_boxes WHERE batch_id = $1 AND box_number = 2', [batchId]);

  await loginAs(page, 'warehouse');
  await openBatch(page);
  await expect(page.locator('.batch-page-code')).toContainText('Done');
  const row2 = page.locator('.box-row-wrap').filter({ hasText: 'Box 2' });
  await row2.getByRole('button', { name: 'Edit box' }).click();
  await expect(page.locator('.modal')).toContainText(/submitted with 1 pair/);
  await expect(page.locator('.modal')).toContainText(/batch opens again/);
  await page.getByRole('button', { name: 'Reopen & edit' }).click();

  // Straight into scanning box 2 — no second tap on "Add items".
  await expect(page.locator('.box-context')).toContainText('Box 2');
  await expect(page.locator('.rows-title').first()).toContainText('Continue box 2');
  await expect(page.locator('.track-field input').first()).toHaveValue('E2E-CONT-2');
  // The reopen itself is already recorded: box pending, batch open again.
  const mid = await q('SELECT bx.status, b.status AS batch_status FROM batch_boxes bx JOIN batches b ON b.id = bx.batch_id WHERE bx.batch_id = $1 AND bx.box_number = 2', [batchId]);
  expect(mid[0]).toEqual({ status: 'pending', batch_status: 'open' });

  await page.route('**/api/items/find*', (r) => r.fulfill({ json: { ok: true, product: null, units: [] } }));
  await page.route('**/api/sku-search', (r) => r.fulfill({
    json: { ok: true, product: { name: 'E2E Continue Runner', sku: SKU, upc: null, image: null, brand: 'Nike', colorway: 'Black/White', sizes: ['9', '9.5', '10'], gender: 'Men', source: 'alias' } },
  }));
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  // Two pairs: each unsized scan lands as its own "size?" row, then both are sized.
  const needSize = page.locator(`.recv-item[data-sku="${SKU}"] .sz.need`);
  for (let i = 0; i < 2; i++) {
    await page.locator('.scanbar input').first().fill(SKU);
    await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
    await expect(needSize).toHaveCount(i + 1, { timeout: 10_000 });
  }
  // One at a time: a sized row leaves the "size?" set on blur, so the next unsized
  // row is always first.
  for (const size of ['9', '10']) {
    await needSize.first().fill(size);
    await needSize.first().press('Tab');
    await expect(page.locator(`.recv-item[data-sku="${SKU}"] .recv-size-name`).filter({ hasText: size })).toHaveCount(1);
  }
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: /Submit box/i }).click();
  await page.getByRole('button', { name: /Yes, (commit|submit)/i }).click();
  await expect(page.locator('.modal')).toContainText(/saved|received/i, { timeout: 15_000 });

  // Three pairs in box 2 — the first one still there — no box 4, and the box is
  // received again under the person who FIRST received it.
  const boxes = await q('SELECT id, box_number, status, received_by, received_at, (SELECT count(*)::int FROM items i WHERE i.box_id = bx.id) AS n FROM batch_boxes bx WHERE batch_id = $1 ORDER BY box_number', [batchId]);
  expect(boxes.map((b) => b.box_number)).toEqual([1, 2, 3]);
  const b2 = boxes.find((b) => b.box_number === 2);
  expect(b2.n).toBe(3);
  expect(b2.status).toBe('received');
  expect(b2.received_by).toBe(before[0].received_by);
  expect(String(b2.received_at)).toBe(String(before[0].received_at));
  expect(boxes.filter((b) => b.box_number !== 2).every((b) => b.n === 0)).toBe(true);
});

test('reopening a box that is not submitted is refused', async ({ request }) => {
  const box1 = (await q('SELECT id FROM batch_boxes WHERE batch_id = $1 AND box_number = 1', [batchId]))[0];
  const r = await request.post('/api/batches/reopen-box', { headers: authHeaders(), data: { batchId, boxId: Number(box1.id) } });
  expect(r.status()).toBe(409);
  expect((await r.json()).error).toMatch(/already open/);
});

// "I reopened the box — it says 11 items — but adding items shows nothing in there."
//
// The pairs were never gone: commitBoxItems only ever appends. But this step opened
// EMPTY, so a box row reading "11 items" led straight to a cart reading "0 units". That
// reads as "reopening wiped the box", and it leaves nothing to check the pair in your
// hand against — so the same pair gets scanned twice, or skipped because somebody
// assumed it was already in.
test('continuing a box shows what is already in it', async ({ page, request }) => {
  // Box 2 is received with 3 pairs by now (2 sizes). Reopen it through the UI, the way
  // it was reported.
  await loginAs(page, 'warehouse');
  await openBatch(page);
  const row2 = page.locator('.box-row-wrap').filter({ hasText: 'Box 2' });
  await row2.getByRole('button', { name: 'Edit box' }).click();
  await page.getByRole('button', { name: 'Reopen & edit' }).click();
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();

  // The three pairs that are already in the box, named and counted per size.
  const panel = page.locator('.box-existing');
  await expect(panel).toContainText('Already in Box 2');
  await expect(panel).toContainText('3 pairs');
  await expect(panel).toContainText(SKU);
  await expect(panel.locator('.box-existing-size')).toHaveCount(3);   // 9, 9.5, 10 — one each
  // Said out loud, because "adds to them" is the bit that decides whether you re-scan.
  await expect(panel).toContainText(/adds/i);

  // The cart is still empty — these are existing units with their own VINs and must not
  // be re-committed — and the count now says what it is counting.
  await expect(page.locator('.recv-item')).toHaveCount(0);
  await expect(page.locator('.step-head .rows-title').first()).toContainText('0 new units');
  // And the screen says which box you are in, rather than "Add box".
  await expect(page.locator('.topbar')).toContainText('Box 2');

  // Collapsible, for a box with a lot in it.
  await panel.getByRole('button', { name: 'Hide' }).click();
  await expect(panel.locator('.box-existing-rows')).toHaveCount(0);

  // Put the box back as it was.
  const box2 = (await q('SELECT id FROM batch_boxes WHERE batch_id = $1 AND box_number = 2', [batchId]))[0];
  const back = await request.post('/api/batches/box-commit', {
    headers: authHeaders(), data: { batchId, boxId: Number(box2.id), items: [] },
  });
  expect([200, 400]).toContain(back.status());
});

// EDIT BOX: "re-opening a batch does not allow the user to edit the contents". The pairs
// already in the box are fixable straight off its list — a size from its chip, the style
// code for the whole shoe, a pair removed — each through the same endpoint Inventory uses.
test('Edit box: a size, the style code and a pair too many are fixed off the box list', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await openBatch(page);
  const row2 = page.locator('.box-row-wrap').filter({ hasText: 'Box 2' });
  await row2.getByRole('button', { name: 'Edit box' }).click();
  // A received box confirms the reopen first; a pending one goes straight in.
  const reopen = page.getByRole('button', { name: 'Reopen & edit' });
  if (await reopen.count()) await reopen.click();
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  const panel = page.locator('.box-existing');
  await expect(panel.locator('.box-existing-size')).toHaveCount(3);   // 9, 9.5, 10

  // 1. The 9.5 is really an 11 — tap its chip.
  await panel.locator('.box-existing-size').filter({ hasText: '9.5' }).click();
  await page.locator('.modal').getByPlaceholder('e.g. 9.5').fill('11');
  await page.locator('.modal').getByRole('button', { name: /to 11$/ }).click();
  await expect(panel.locator('.notice')).toContainText('changed to size 11');
  await expect(panel.locator('.box-existing-size').filter({ hasText: '11' })).toHaveCount(1);

  // 2. The whole shoe went in under the wrong code — every size of it in this box.
  const NEW = 'E2E-CONTBOX-B';
  await panel.getByRole('button', { name: 'SKU…' }).click();
  await page.locator('.modal').getByPlaceholder('e.g. 553558-136').fill(NEW);
  await page.locator('.modal').getByRole('button', { name: `Change 3 pairs to ${NEW}` }).click();
  await expect(panel.locator('.notice')).toContainText(`3 pairs changed to ${NEW}`);
  await expect(panel).toContainText(NEW);

  // 3. One pair too many in size 10.
  await panel.getByRole('button', { name: 'Remove…' }).click();
  const rm = page.locator('.rm-sizes .rm-size').filter({ hasText: 'US 10' });
  await rm.locator('input[type=number]').fill('0');
  await page.locator('.rm-reason input').fill('E2E miscount');
  await page.getByRole('button', { name: /^Remove 1 pair$/ }).click();
  await expect(panel.locator('.notice')).toContainText('1 pair removed');

  const left = await q(`SELECT i.sku, i.size FROM items i JOIN batch_boxes bx ON bx.id = i.box_id
                         WHERE bx.batch_id = $1 AND bx.box_number = 2 ORDER BY i.size`, [batchId]);
  expect(left).toEqual([{ sku: NEW, size: '11' }, { sku: NEW, size: '9' }]);
  const gone = await q(`SELECT size FROM deleted_items WHERE sku = $1`, [NEW]);
  expect(gone.map((r) => r.size)).toEqual(['10']);
});
