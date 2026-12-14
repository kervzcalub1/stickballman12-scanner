// Cost per SHOE at receiving.
//
// Receiving used to carry one "Default cost" for the whole batch and stamp it on every
// pair — fifteen SKUs at fifteen prices meant fifteen corrections on the Costs page
// afterwards, and a box received against a PO ignored the cost the supplier had
// already typed for every size. What has to hold now, most specific first:
//   typed on the shoe's card  →  the PO line for that SKU + size  →  the batch default
// and a blank at every level lands as NULL ("not known"), never as $0 — a typed 0 is
// the only way to record a free pair.
import { test, expect } from '@playwright/test';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);

const SKU_A = `E2E-COST-A-${stamp}`;
const SKU_B = `E2E-COST-B-${stamp}`;
const SKU_C = `E2E-COST-C-${stamp}`;
const SKU_X = `E2E-COST-X-${stamp}`;   // PO: priced 80 / 90 by size
const SKU_Y = `E2E-COST-Y-${stamp}`;   // PO: no cost declared
const SKU_Z = `E2E-COST-Z-${stamp}`;   // PO: 60, overridden on the card
const SKU_P = `E2E-COST-P-${stamp}`;   // preset PO: shelf 150, no line tip
const SKU_Q = `E2E-COST-Q-${stamp}`;   // preset PO: shelf 100, line tip 7 — IGNORED, the preset's 5 prices it
const SKU_N = `E2E-COST-N-${stamp}`;   // no-preset PO: shelf 70 → cost left BLANK
const SKU_R = `E2E-COST-R-${stamp}`;   // buying request: shelf 100, receipt 90, 3 labels, 30 pairs
const ALL = [SKU_A, SKU_B, SKU_C, SKU_X, SKU_Y, SKU_Z, SKU_P, SKU_Q, SKU_N, SKU_R];
let requestPoId = null;
let requestCartId = null;
let requestBuyerId = null;
// A zero-cost stack for the per-size test: with it, landed = shelf exactly, so that test
// stays about the PO's per-size prices. (With NO preset a pair's cost is not known —
// the declared figure is only the shelf price — and it lands blank; its own test below.)
const COST_SUPPLIER = `E2E Cost Supplier ${stamp}`;
const NOPRESET_SUPPLIER = `E2E NoPreset Supplier ${stamp}`;
const NOPRESET_PO_CODE = `PO-COSTN-${stamp}`;
let noPresetPoId;
const PO_CODE = `PO-COST-${stamp}`;
const PRESET_PO_CODE = `PO-COSTP-${stamp}`;
const PRESET_SUPPLIER = `E2E Preset Supplier ${stamp}`;
let poId = null;
let presetPoId = null;

test.describe.configure({ mode: 'serial' });

test.afterAll(async () => {
  const items = await q('SELECT id, batch_id FROM items WHERE sku = ANY($1)', [ALL]);
  for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
  await q('DELETE FROM items WHERE sku = ANY($1)', [ALL]);
  const batchIds = [...new Set(items.map((i) => i.batch_id).filter(Boolean))];
  if (requestCartId) await q('DELETE FROM buy_carts WHERE id = $1', [requestCartId]);
  for (const id of [poId, presetPoId, noPresetPoId, requestPoId].filter((x) => x != null)) {
    await q('UPDATE purchase_orders SET received_batch_id = NULL WHERE id = $1', [id]);
    await q('DELETE FROM batch_boxes WHERE batch_id IN (SELECT id FROM batches WHERE po_id = $1)', [id]);
    await q('DELETE FROM batches WHERE po_id = $1', [id]);
  }
  for (const id of batchIds) {
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [id]);
    await q('DELETE FROM batches WHERE id = $1', [id]);
  }
  for (const id of [poId, presetPoId, noPresetPoId, requestPoId].filter((x) => x != null)) {
    await q('DELETE FROM po_lines WHERE po_id = $1', [id]);
    await q('DELETE FROM po_boxes WHERE po_id = $1', [id]);
    await q('DELETE FROM purchase_orders WHERE id = $1', [id]);
  }
  await q('DELETE FROM payout_presets WHERE supplier_name = ANY($1)', [[PRESET_SUPPLIER, COST_SUPPLIER]]);
  if (requestBuyerId) await q('DELETE FROM users WHERE id = $1', [requestBuyerId]);
  await pool.end();
});

// The catalogue is stubbed so this tests our flow, not a third party.
async function stubCatalogue(page) {
  await page.route('**/api/sku-search', async (route) => {
    const sku = String(route.request().postDataJSON()?.sku || '').toUpperCase();
    if (!ALL.includes(sku)) return route.fulfill({ status: 404, json: { ok: false, error: 'No product found' } });
    return route.fulfill({ json: { ok: true, product: { name: `E2E Cost ${sku.slice(-8)}`, sku, image: '', source: 'manual', scannedSize: '9', sizes: ['9', '10'] } } });
  });
}

const scan = async (page, code) => {
  await page.locator('.scanbar input').first().fill(code);
  await page.locator('.scanbar').getByRole('button', { name: 'Add' }).click();
  const line = page.locator(`.recv-item[data-sku="${code}"]`);
  await expect(line).toBeVisible({ timeout: 10_000 });
  return line;
};
const costBox = (line) => line.locator('.recv-item-cost input');
const costSrc = (line) => line.locator('.recv-item-cost-src');

const costsOnFile = async (sku) => (await q('SELECT size, cost FROM items WHERE sku = $1 ORDER BY size', [sku]))
  .map((r) => ({ size: r.size, cost: r.cost == null ? null : Number(r.cost) }));

test('each shoe carries its own cost; blank stays blank and 0 is a real 0', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await stubCatalogue(page);
  await page.goto('/receiving');
  await expect(page.getByText('Shipment details')).toBeVisible();
  await page.locator('label:has-text("Supplier") select').selectOption({ index: 1 });
  await page.locator('.track-field input').first().fill(`E2E-COST-${stamp}`);
  await page.locator('.manifest-q').getByRole('button', { name: 'Yes' }).click(); // the manifest question is required
  // No batch default on purpose — the card has to say so.
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.scanbar')).toBeVisible();

  const a = await scan(page, SKU_A);
  const b = await scan(page, SKU_B);
  const c = await scan(page, SKU_C);

  // Nothing typed, nothing to fall back on: the card says the pair will land uncosted.
  await expect(costSrc(a)).toContainText('no cost');
  await expect(costBox(a)).toHaveAttribute('placeholder', '—');

  await costBox(a).fill('55');
  await expect(costSrc(a)).toHaveText('typed');
  await costBox(c).fill('0');
  await expect(costSrc(c)).toHaveText('typed');

  // The Review card shows the same box with the same answer.
  await page.getByRole('button', { name: 'Review →' }).click();
  const ra = page.locator(`.recv-items.review .recv-item[data-sku="${SKU_A}"]`);
  await expect(costBox(ra)).toHaveValue('55');
  await expect(costSrc(page.locator(`.recv-items.review .recv-item[data-sku="${SKU_B}"]`))).toContainText('no cost');

  // The confirm says out loud which pairs are about to land with no cost.
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Finish batch' }).click();
  await expect(page.getByText('Commit this batch?')).toBeVisible();
  await expect(page.locator('.confirm-summary')).toContainText('total $55.00');
  await expect(page.locator('.confirm-summary .warn-line')).toContainText('1 pair with no cost');
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.getByText(/^Batch .* saved$/)).toBeVisible({ timeout: 15_000 });

  expect(await costsOnFile(SKU_A)).toEqual([{ size: '9', cost: 55 }]);
  expect(await costsOnFile(SKU_B)).toEqual([{ size: '9', cost: null }]);
  expect(await costsOnFile(SKU_C)).toEqual([{ size: '9', cost: 0 }]);
});

// A blank cost used to print as "$0.00" on the pair's own page, and the only way to
// fix a figure from there was to know the Costs page existed and retype the SKU.
test('Inventory shows "no cost" rather than $0.00, and the pencil lands on the Costs page with the SKU searched', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/inventory');
  await page.getByPlaceholder(/Scan a VIN or shelf/i).fill(SKU_B);
  await page.getByRole('button', { name: 'Go', exact: true }).click();
  await page.locator('.inv-caret, .dcard-main').first().click();
  const cost = page.locator('.inv-metrics dd').filter({ has: page.locator('.inv-cost-edit') }).first();
  await expect(cost).toContainText('no cost');
  await cost.locator('.inv-cost-edit').click();

  await expect(page).toHaveURL(new RegExp(`/costs\\?q=${SKU_B}`));
  await expect(page.locator('.cost-search-input')).toHaveValue(SKU_B);
  const card = page.locator('.cost-card').filter({ hasText: SKU_B });
  await expect(card).toBeVisible();
  await expect(card).toContainText('1 pair still without a cost');

  // …and the fix is one save away, written per size to the pairs themselves.
  await card.locator('.cost-size input').first().fill('42');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.ok')).toContainText('Saved 1 size');
  expect(await costsOnFile(SKU_B)).toEqual([{ size: '9', cost: 42 }]);
});

test('a box received against a PO inherits the cost the supplier declared per size', async ({ page }) => {
  await q(`INSERT INTO payout_presets (name, tip_amt, shipping_amt, tax_pct, gift_pct, supplier_name)
           VALUES ($1, 0, 0, 0, 0, $1)`, [COST_SUPPLIER]);
  const po = (await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1, $2, 'shipped', 1, 'box') RETURNING id`, [PO_CODE, COST_SUPPLIER]))[0];
  poId = Number(po.id);
  const box = (await q(
    `INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, 1, $2, 'shipped') RETURNING id`,
    [poId, `COST${stamp}A`]))[0];
  const line = (sku, size, cost) => q(
    `INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, unit_cost, entered_on_behalf)
     VALUES ($1, $2, $3, $4, $5, 1, $6, true)`, [poId, box.id, sku, size, `E2E Cost ${sku.slice(-8)}`, cost]);
  await line(SKU_X, '9', 80);
  await line(SKU_X, '10W', 90);   // "10W" on the manifest, "10" on the shoe: numeric match
  await line(SKU_Y, '9', null);
  await line(SKU_Z, '9', 60);

  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Buyer") input').fill('e2e');
  await page.locator('label:has-text("Default cost") input').fill('40');
  await page.getByRole('button', { name: /Receive against a purchase order/i }).click();
  await page.locator('.po-picker input').fill(PO_CODE);
  await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
  await expect(page.locator('.po-receive-banner')).toContainText(PO_CODE);
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Add items' }).first().click();
  await expect(page.locator('.po-manifest')).toBeVisible();

  for (const row of await page.locator('.po-manifest-size').all()) await row.locator('input[type="checkbox"]').check();

  await page.getByRole('button', { name: /Review →/ }).click();
  await expect(page.locator('.recv-items.review')).toBeVisible();
  const card = (sku) => page.locator(`.recv-items.review .recv-item[data-sku="${sku}"]`);

  // X: two sizes at two prices → a range, so nobody reads one size's price as both.
  await expect(costSrc(card(SKU_X))).toContainText('from PO · $80.00–$90.00 by size');
  // Y: the supplier skipped it → the batch default steps in.
  await expect(costSrc(card(SKU_Y))).toContainText('batch default');
  await expect(costBox(card(SKU_Y))).toHaveAttribute('placeholder', '40.00');
  // Z: the PO said 60; the person unpacking knows better.
  await expect(costBox(card(SKU_Z))).toHaveAttribute('placeholder', '60.00');
  await costBox(card(SKU_Z)).fill('65');

  await page.getByRole('button', { name: /Next →/ }).click();
  await page.getByRole('button', { name: 'Submit box' }).click();
  await expect(page.locator('.confirm-summary')).toContainText('total $275.00'); // 80 + 90 + 40 + 65
  await expect(page.locator('.confirm-summary .warn-line')).toHaveCount(0);
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.locator('.modal.success, .modal')).toContainText(/Box saved/i);

  expect(await costsOnFile(SKU_X)).toEqual([{ size: '10W', cost: 90 }, { size: '9', cost: 80 }]);
  expect(await costsOnFile(SKU_Y)).toEqual([{ size: '9', cost: 40 }]);
  expect(await costsOnFile(SKU_Z)).toEqual([{ size: '9', cost: 65 }]);
});

// A pair from a buying request costs what THAT request says, not the supplier's preset:
// shelf − gift card + tax + tip + (per label × labels ÷ pairs).
test('a pair from a buying request lands at the request’s costs, with shipping shared by label', async ({ page }) => {
  const code = `PO-COSTR-${stamp}`;
  const po = (await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1, 'E2E Request Supplier', 'shipped', 3, 'box') RETURNING id`, [code]))[0];
  requestPoId = Number(po.id);
  const boxes = [];
  for (const n of [1, 2, 3]) {
    boxes.push((await q(`INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, $2, $3, 'shipped') RETURNING id`,
      [requestPoId, n, `COSTR${stamp}${n}`]))[0]);
  }
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, unit_cost, entered_on_behalf)
           VALUES ($1, $2, $3, '9', 'E2E Request Shoe', 1, 90, true)`, [requestPoId, boxes[0].id, SKU_R]);
  requestBuyerId = Number((await q(
    `INSERT INTO users (name, username, pass_hash, role, status) VALUES ('E2E Request Buyer', $1, 'x', 'supplier', 'approved') RETURNING id`,
    [`e2e_cost_req_${stamp}`]))[0].id);
  const cart = (await q(
    `INSERT INTO buy_carts (gc_merchant, buyer_user_id, buyer_name, retailer, status, po_id, cost_stack)
     VALUES ('nike', $1, 'E2E', 'E2E Store', 'receipted', $2, $3) RETURNING id, cart_code`,
    [requestBuyerId, requestPoId, JSON.stringify({ taxPct: 8.25, tipAmt: 5, giftPct: 8, shippingAmt: 8.25 })]))[0];
  requestCartId = Number(cart.id);
  await q(`INSERT INTO buy_cart_lines (cart_id, sku, size, qty, shelf_price, status) VALUES ($1, $2, '9', 30, 100, 'approved')`, [requestCartId, SKU_R]);
  await q(`INSERT INTO buy_cart_receipt_lines (cart_id, sku, size, qty, unit_price, total_price) VALUES ($1, $2, '9', 30, 90, 2700)`, [requestCartId, SKU_R]);

  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Buyer") input').fill('e2e');
  await page.getByRole('button', { name: /Receive against a purchase order/i }).click();
  await page.locator('.po-picker input').fill(code);
  await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
  await expect(page.locator('.po-receive-banner')).toContainText(code);
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Add items' }).first().click();
  await expect(page.locator('.po-manifest')).toBeVisible();
  for (const row of await page.locator('.po-manifest-size').all()) await row.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: /Review →/ }).click();
  const card = page.locator(`.recv-items.review .recv-item[data-sku="${SKU_R}"]`);

  // 100 − 8% = 92, + 8.25% tax = 99.59, + $5 tip + (3 × $8.25 ÷ 30 = $0.825) = 105.42
  await expect(costSrc(card)).toContainText(`shelf + ${cart.cart_code}’s costs`);
  await expect(costBox(card)).toHaveAttribute('placeholder', '105.42');

  await page.getByRole('button', { name: /Next →/ }).click();
  await page.getByRole('button', { name: 'Submit box' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.locator('.modal.success, .modal')).toContainText(/Box saved/i);
  expect(await costsOnFile(SKU_R)).toEqual([{ size: '9', cost: 105.42 }]);
});

// 2026-09-29: the PO line is the SHELF price, and the supplier's cost preset (linked to
// the receiving supplier name) turns it into the landed cost — the Payout Calculator's
// register maths, so a received pair and a calculator line agree to the cent.
test('a PO shelf price lands as shelf + the supplier preset’s costs', async ({ page }) => {
  await q(`INSERT INTO payout_presets (name, tip_amt, shipping_amt, tax_pct, gift_pct, supplier_name)
           VALUES ($1, 5, 8.25, 8.25, 8, $1)`, [PRESET_SUPPLIER]);
  const po = (await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1, $2, 'shipped', 1, 'box') RETURNING id`, [PRESET_PO_CODE, PRESET_SUPPLIER]))[0];
  presetPoId = Number(po.id);
  const box = (await q(
    `INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, 1, $2, 'shipped') RETURNING id`,
    [presetPoId, `COSTP${stamp}A`]))[0];
  const line = (sku, shelf, tip) => q(
    `INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, unit_cost, tip, entered_on_behalf)
     VALUES ($1, $2, $3, '9', $4, 1, $5, $6, true)`, [presetPoId, box.id, sku, `E2E Cost ${sku.slice(-8)}`, shelf, tip]);
  await line(SKU_P, 150, null);
  await line(SKU_Q, 100, 7);

  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Buyer") input').fill('e2e');
  await page.getByRole('button', { name: /Receive against a purchase order/i }).click();
  await page.locator('.po-picker input').fill(PRESET_PO_CODE);
  await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
  await expect(page.locator('.po-receive-banner')).toContainText(PRESET_PO_CODE);
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Add items' }).first().click();
  await expect(page.locator('.po-manifest')).toBeVisible();
  for (const row of await page.locator('.po-manifest-size').all()) await row.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: /Review →/ }).click();
  const card = (sku) => page.locator(`.recv-items.review .recv-item[data-sku="${sku}"]`);

  // 150 − 8% gift card = 138, + 8.25% tax = 149.39, + $5 tip + $8.25 shipping = 162.64
  await expect(costSrc(card(SKU_P))).toContainText(`shelf + ${PRESET_SUPPLIER}’s costs`);
  await expect(costBox(card(SKU_P))).toHaveAttribute('placeholder', '162.64');
  // The line's $7 tip is ignored — always the preset's $5 (owner, 2026-10-08):
  // 92 + 7.59 + 5 + 8.25 = 112.84
  await expect(costBox(card(SKU_Q))).toHaveAttribute('placeholder', '112.84');

  await page.getByRole('button', { name: /Next →/ }).click();
  await page.getByRole('button', { name: 'Submit box' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.locator('.modal.success, .modal')).toContainText(/Box saved/i);

  expect(await costsOnFile(SKU_P)).toEqual([{ size: '9', cost: 162.64 }]);
  expect(await costsOnFile(SKU_Q)).toEqual([{ size: '9', cost: 112.84 }]);
  const shelf = await q('SELECT sku, shelf_price FROM items WHERE sku = ANY($1) ORDER BY sku', [[SKU_P, SKU_Q]]);
  expect(shelf.map((r) => Number(r.shelf_price))).toEqual([150, 100]);
});

// 2026-09-30 (owner's rule): what the supplier declares is ONLY the shelf price; the actual
// cost is shelf + the supplier's preset. A supplier with no preset therefore has no known
// cost — the pair lands BLANK (never at shelf + tip, which looks landed but is short by
// the tax and shipping), the shelf price is still kept, and the card says what fixes it.
test('with no supplier preset the cost is left blank, and the shelf price is still kept', async ({ page }) => {
  const po = (await q(
    `INSERT INTO purchase_orders (po_code, supplier_name, status, expected_boxes, manifest_scope)
     VALUES ($1, $2, 'shipped', 1, 'box') RETURNING id`, [NOPRESET_PO_CODE, NOPRESET_SUPPLIER]))[0];
  noPresetPoId = Number(po.id);
  const box = (await q(
    `INSERT INTO po_boxes (po_id, box_number, tracking_number, status) VALUES ($1, 1, $2, 'shipped') RETURNING id`,
    [noPresetPoId, `COSTN${stamp}A`]))[0];
  await q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, name, qty_expected, unit_cost, tip, entered_on_behalf)
           VALUES ($1, $2, $3, '9', 'E2E Cost NoPreset', 1, 70, 5, true)`, [noPresetPoId, box.id, SKU_N]);

  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Buyer") input').fill('e2e');
  await page.getByRole('button', { name: /Receive against a purchase order/i }).click();
  await page.locator('.po-picker input').fill(NOPRESET_PO_CODE);
  await page.locator('.po-picker').getByRole('button', { name: 'Find' }).click();
  await expect(page.locator('.po-receive-banner')).toContainText(NOPRESET_PO_CODE);
  await page.getByTestId('inbound-site').selectOption('manheim');
  await page.getByRole('button', { name: 'Add items' }).first().click();
  await expect(page.locator('.po-manifest')).toBeVisible();
  for (const row of await page.locator('.po-manifest-size').all()) await row.locator('input[type="checkbox"]').check();
  await page.getByRole('button', { name: /Review →/ }).click();
  const card = page.locator(`.recv-items.review .recv-item[data-sku="${SKU_N}"]`);

  await expect(costSrc(card)).toContainText('no supplier preset — cost left blank');
  await expect(costBox(card)).toHaveAttribute('placeholder', '—');

  await page.getByRole('button', { name: /Next →/ }).click();
  await page.getByRole('button', { name: 'Submit box' }).click();
  await page.getByRole('button', { name: 'Yes, commit' }).click();
  await expect(page.locator('.modal.success, .modal')).toContainText(/Box saved/i);

  const [row] = await q('SELECT cost, shelf_price FROM items WHERE sku = $1', [SKU_N]);
  expect(row.cost).toBeNull();
  expect(Number(row.shelf_price)).toBe(70);
});
