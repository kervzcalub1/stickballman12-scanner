// Payout at receiving (docs/context/inbound-payout.md) — Alex's ticket: attach the StockX and
// GOAT payout to a finalized scan-in, and say whether the purchase was a good one.
//
// The worker prices newly received pairs in the background; here it is run by hand with a
// fake market, so nothing reaches Alias or StockX. Fees: Alias 9.9 %, StockX 10 %.
import { test, expect } from '@playwright/test';
import { loginAs, loadEnv } from './helpers/auth.js';
import pg from 'pg';
import { payoutSnapshotTick, payoutSnapshotWorkerEnabled } from '../api/_lib/payout-snapshot-worker.js';
import { purchaseGrade, batchPayoutSummary } from '../src/lib/payout.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const T = `${Date.now()}`.slice(-6);
const SKU = `E2E-PAY-${T}`;        // 200 on Alias / 180 on StockX in size 9; 150 / — in size 10
const SKU_DOWN = `E2E-PAYX-${T}`;  // the lookup fails
const ORIGIN = `E2E inbound payout ${T}`;
const CRITERIA = { minRoi: 15, minProfit: 15, minSalesMonth: 0 };
const ids = {};
let batchId; let rescaleBatch;

// The fake market. Alias answers by the pricing hierarchy (alias_price / alias_basis).
const calls = [];
const market = async ({ sku, sizes }, consigned, hierarchy) => {
  calls.push({ sku, sizes: [...sizes], consigned, hierarchy });
  if (sku === SKU_DOWN) return { alias: { configured: true, results: [], error: 'Alias lookup failed for this style.' }, stockx: { configured: true, results: [] } };
  return {
    alias: { configured: true, results: [{ size: '9', alias_price: 200, alias_basis: 'gi_consigned' }, { size: '10', alias_price: 150, alias_basis: 'gi_with_you' }].filter((r) => sizes.includes(r.size)) },
    stockx: { configured: true, results: [{ size: '9', lowest_ask: 180, inexact: false }].filter((r) => sizes.includes(r.size)) },
  };
};
const only = (sku) => async (s, c, h) => (s.sku === SKU || s.sku === SKU_DOWN ? market(s, c, h) : { alias: { configured: true, results: [] }, stockx: { configured: true, results: [] } });
// Other recently received pairs in a shared local database are none of this test's business:
// the tick is run over the whole window, but only OUR rows are asserted, and the rest get an
// honest "no ask" from the fake market above — then are removed again in afterAll.
const snap = async (key) => (await q('SELECT * FROM item_payout_snapshots WHERE item_id = $1', [ids[key]]))[0] || null;

test.beforeAll(async () => {
  const mk = async (kind) => Number((await q(
    `INSERT INTO batches (supplier_name, date_received, kind, status, origin) VALUES ('E2E Supplier', current_date, $1, 'committed', $2) RETURNING id`, [kind, ORIGIN]))[0].id);
  batchId = await mk('receiving'); rescaleBatch = await mk('rescale');
  const put = async (key, batch, sku, size, cost, age = '0 minutes') => {
    ids[key] = Number((await q(
      `INSERT INTO items (batch_id, name, sku, size, status, cost, created_at, created_by)
       VALUES ($1,'E2E Payout Runner',$2,$3,'needs_shelf',$4, now() - $5::interval, 'e2e') RETURNING id`, [batch, sku, size, cost, age]))[0].id);
  };
  await put('buy', batchId, SKU, '9', 100);        // Alias 200 → 180.20, +80.20, 80.2 %  → Buy
  await put('twin', batchId, SKU, '9', 170);       // 180.20 − 170 = +10.20, 6 %          → Pass
  await put('watch', batchId, SKU, '10', 120);     // Alias 150 → 135.15, +15.15, 12.6 %  → Watch (profit met, ROI not)
  await put('nocost', batchId, SKU, '10', null);   // pays 135.15, no grade
  await put('down', batchId, SKU_DOWN, '9', 100);  // the lookup fails
  await put('old', batchId, SKU, '9', 100, '3 days');          // received before the window
  await put('rescale', rescaleBatch, SKU, '9', 100);            // not a purchase arriving
});

test.afterAll(async () => {
  await q('DELETE FROM items WHERE batch_id = ANY($1::bigint[])', [[batchId, rescaleBatch]]);
  await q('DELETE FROM batches WHERE origin = $1', [ORIGIN]);
  await q('DELETE FROM platform_quotes WHERE sku = ANY($1::text[])', [[SKU, SKU_DOWN]]);
  // Rows this run wrote for OTHER recent local pairs (an honest "no ask" from the fake market).
  await q(`DELETE FROM item_payout_snapshots WHERE updated_at > now() - interval '15 minutes' AND alias_price IS NULL AND stockx_ask IS NULL`);
  await pool.end();
});

test.describe.configure({ mode: 'serial' });

test('the worker is off outside production unless forced, so a dev machine never spends the quota', () => {
  expect(payoutSnapshotWorkerEnabled({})).toBe(false);
  expect(payoutSnapshotWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
  expect(payoutSnapshotWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', PAYOUT_SNAPSHOT_WORKER: 'off' })).toBe(false);
  expect(payoutSnapshotWorkerEnabled({ PAYOUT_SNAPSHOT_WORKER: 'on' })).toBe(true);
});

test('a newly received pair gets the day’s Alias (PH’s listing price) and StockX prices; one lookup per shoe + size', async () => {
  const r = await payoutSnapshotTick({ quote: only(), limit: 2000 });
  expect(r.priced).toBeGreaterThanOrEqual(4);
  // PH's basis: the pricing hierarchy, consigned first.
  const mine = calls.filter((c) => c.sku === SKU);
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ consigned: true, hierarchy: true });
  expect([...mine[0].sizes].sort()).toEqual(['10', '9']);   // two pairs of size 9 = one size asked

  expect(await snap('buy')).toMatchObject({ status: 'priced', sku: SKU, size: '9', alias_price: '200.00', alias_basis: 'gi_consigned', stockx_ask: '180.00', stockx_inexact: false });
  expect((await snap('buy')).priced_at).not.toBeNull();
  expect(await snap('twin')).toMatchObject({ status: 'priced', alias_price: '200.00', stockx_ask: '180.00' });
  // No StockX ask for the size is an ANSWER (null), not a failure.
  expect(await snap('watch')).toMatchObject({ status: 'priced', alias_price: '150.00', alias_basis: 'gi_with_you', stockx_ask: null });
  expect(await snap('nocost')).toMatchObject({ status: 'priced', alias_price: '150.00' });
  // Not a purchase arriving, and outside the window: never priced.
  expect(await snap('rescale')).toBeNull();
  expect(await snap('old')).toBeNull();
  // PH's "where to sell" cache is filled by the same pass.
  const cached = await q('SELECT size, alias_ask, stockx_ask FROM platform_quotes WHERE sku = $1 AND consigned ORDER BY size', [SKU]);
  expect(cached).toEqual([{ size: '10', alias_ask: '150.00', stockx_ask: null }, { size: '9', alias_ask: '200.00', stockx_ask: '180.00' }]);
});

test('a failed lookup is retried, then given up on — never written down as "no market"', async () => {
  expect(await snap('down')).toMatchObject({ status: 'retry', attempts: 1, alias_price: null });
  expect((await snap('down')).note).toMatch(/Alias lookup failed/);
  // Too soon: a retry waits ten minutes.
  let n = calls.length;
  await payoutSnapshotTick({ quote: only(), limit: 2000 });
  expect(calls.slice(n).filter((c) => c.sku === SKU_DOWN)).toHaveLength(0);
  for (const want of [{ status: 'retry', attempts: 2 }, { status: 'failed', attempts: 3 }]) {
    await q(`UPDATE item_payout_snapshots SET updated_at = now() - interval '11 minutes' WHERE item_id = $1`, [ids.down]);
    await payoutSnapshotTick({ quote: only(), limit: 2000 });
    expect(await snap('down')).toMatchObject(want);
  }
  // Given up: not asked again.
  n = calls.length;
  await q(`UPDATE item_payout_snapshots SET updated_at = now() - interval '11 minutes' WHERE item_id = $1`, [ids.down]);
  await payoutSnapshotTick({ quote: only(), limit: 2000 });
  expect(calls.slice(n).filter((c) => c.sku === SKU_DOWN)).toHaveLength(0);
});

test('a priced pair is a record of the day it arrived: a later pass never re-prices it', async () => {
  const before = await snap('buy');
  const n = calls.length;
  await payoutSnapshotTick({ quote: async () => ({ alias: { configured: true, results: [{ size: '9', alias_price: 999 }] }, stockx: { configured: true, results: [] } }), limit: 2000 });
  expect(calls.length).toBe(n);                       // nothing of ours was pending
  expect(await snap('buy')).toMatchObject({ alias_price: before.alias_price, attempts: before.attempts });
});

test('the grade: best platform’s payout against the pair’s cost, by the purchasing criteria', async () => {
  const g = async (key, cost) => purchaseGrade(await snap(key), cost, { criteria: CRITERIA });
  expect(await g('buy', 100)).toMatchObject({ state: 'graded', call: 'buy' });
  const buy = await g('buy', 100);
  expect(buy.row.best).toBe('alias');
  expect(buy.payout).toBeCloseTo(180.2, 2);           // 200 − 9.9 %; StockX 180 − 10 % = 162
  expect(buy.profit).toBeCloseTo(80.2, 2);
  expect(await g('twin', 170)).toMatchObject({ state: 'graded', call: 'pass' });   // +10.20, 6 %
  expect(await g('watch', 120)).toMatchObject({ state: 'graded', call: 'watch' }); // +15.15 met, 12.6 % not
  // No cost — and $0, which is a missing figure, not a free pair — is payout only.
  for (const c of [null, '', 0, '0.00']) expect(await g('nocost', c)).toMatchObject({ state: 'nocost' });
  expect((await g('nocost', null)).payout).toBeCloseTo(135.15, 2);
  // A cost filled in later grades the pair with nothing re-run.
  expect(await g('nocost', 100)).toMatchObject({ state: 'graded', call: 'buy' });
  expect(await g('down', 100)).toEqual({ state: 'failed' });
  expect(purchaseGrade(null, 100)).toEqual({ state: 'pending' });
  expect(purchaseGrade(null, 100, { receivedAt: new Date(Date.now() - 2 * 3600_000) })).toEqual({ state: 'pending' });
  expect(purchaseGrade(null, 100, { receivedAt: new Date(Date.now() - 60 * 3600_000) })).toEqual({ state: 'unpriced' });
  expect(purchaseGrade({ status: 'priced', alias_price: null, stockx_ask: null }, 100)).toMatchObject({ state: 'noask' });

  const items = await q('SELECT id, cost, created_at FROM items WHERE batch_id = $1', [batchId]);
  const snaps = await q('SELECT s.* FROM item_payout_snapshots s JOIN items i ON i.id = s.item_id WHERE i.batch_id = $1', [batchId]);
  const s = batchPayoutSummary(items, snaps, { criteria: CRITERIA });
  expect(s).toMatchObject({ pairs: 6, graded: 3, buy: 1, watch: 1, pass: 1, nocost: 1, failed: 1, unpriced: 1, pending: 0, noask: 0 });
  expect(s.payout).toBeCloseTo(180.2 + 180.2 + 135.15 + 135.15, 2);
  expect(s.cost).toBeCloseTo(390, 2);                 // the three costed pairs only
  expect(s.profit).toBeCloseTo(80.2 + 10.2 + 15.15, 2);
});

test('the Batch page shows the finalized batch’s payout, profit and grades, and a chip on every pair', async ({ page }) => {
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
  await loginAs(page, 'warehouse');
  await page.goto(`/batches?b=${batchId}`);
  const card = page.locator('[data-payout-card]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Was this a good buy? when it arrived (6 pairs)');
  const stat = (label) => card.locator('.pr-stats > div').filter({ hasText: label }).locator('dd');
  await expect(stat('We get')).toContainText('$630.70');
  await expect(stat('We get')).toContainText('4 of 6 pairs');
  await expect(stat('We paid')).toContainText('$390.00');
  await expect(stat('Profit')).toContainText('+$105.55');
  await expect(card.locator('.pr-chip.buy')).toHaveText('1 Good buy');
  await expect(card.locator('.pr-chip.watch')).toHaveText('1 Borderline');
  await expect(card.locator('.pr-chip.pass')).toHaveText('1 Bad buy');
  await expect(card).toContainText('1 no cost entered');
  await expect(card).toContainText('1 not checked');        // the pair received before the window: never "pricing…" for ever
  await expect(card).not.toContainText('checking prices');
  await expect(card).toContainText('1 prices not read');
  // The rule behind the three words, in plain language, for someone who has never seen the calculator.
  await expect(card.locator('.pr-rule')).toHaveText('Good buy = at least $15 profit a pair and at least 15% return on what we paid. Borderline = only one of the two. Bad buy = neither.');
  // Each pair's own chip.
  const rows = page.locator('.batch-detail-row');
  await expect(rows.locator('.pr-chip.buy')).toHaveText('Good buy +$80.20');
  await expect(rows.locator('.pr-chip.pass')).toHaveText('Bad buy +$10.20');
  await expect(rows.locator('.pr-chip.watch')).toHaveText('Borderline +$15.15');
  await expect(rows.locator('.pr-chip', { hasText: 'no cost' })).toHaveText('we get $135.15 · no cost entered');
});

test('a rescale batch has no payout card; the pair’s own card spells the payout out', async ({ page }) => {
  await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
  await loginAs(page, 'warehouse');
  await page.goto(`/batches?b=${rescaleBatch}`);
  await expect(page.locator('.batch-detail-row').first()).toBeVisible();
  await expect(page.locator('[data-payout-card]')).toHaveCount(0);

  const vin = (await q('SELECT vin FROM items WHERE id = $1', [ids.buy]))[0].vin;
  await page.goto(`/inventory?vin=${vin}`);
  const dd = page.locator('dt', { hasText: 'Good buy?' }).locator('xpath=following-sibling::dd');
  await expect(dd).toContainText('Alias: sells at $200.00, we get $180.20');
  await expect(dd).toContainText('StockX: sells at $180.00, we get $162.00');
  await expect(dd.locator('.pr-chip.buy')).toHaveText('Good buy · +$80.20 profit · 80.2% return');

  const bare = (await q('SELECT vin FROM items WHERE id = $1', [ids.nocost]))[0].vin;
  await page.goto(`/inventory?vin=${bare}`);
  await expect(page.locator('dt', { hasText: 'Good buy?' }).locator('xpath=following-sibling::dd')).toContainText('no cost entered — not rated yet');
});

// ---- QA additions: worker selection edges, stale snapshot after an edit, EST date, phone widths ----
test.describe('QA · worker selection and edges', () => {
  test.describe.configure({ mode: 'serial' });
  const QT = `${Date.now()}`.slice(-6);
  const QORIGIN = `E2E payout QA ${QT}`;
  const QSKU = `QA-PAY-${QT}`;
  const qids = {}; let rb; let ib; let eb; let qcalls;
  const fake = async ({ sku, sizes }, c, h) => {
    qcalls.push({ sku, sizes: [...sizes] });
    return { alias: { configured: true, results: sizes.map((s) => ({ size: s, alias_price: 100, alias_basis: 'gi_consigned' })) }, stockx: { configured: true, results: sizes.map((s) => ({ size: s, lowest_ask: 90 })) } };
  };
  const mine = (key) => q('SELECT * FROM item_payout_snapshots WHERE item_id = $1', [qids[key]]).then((r) => r[0] || null);

  test.beforeAll(async () => {
    const mk = async (kind) => Number((await q(`INSERT INTO batches (supplier_name, date_received, kind, status, origin) VALUES ('E2E Supplier', current_date, $1, 'committed', $2) RETURNING id`, [kind, QORIGIN]))[0].id);
    rb = await mk('receiving'); ib = await mk('instore'); eb = await mk('existing');
    const put = async (key, batch, sku, size, { status = 'needs_shelf', age = '0 minutes', preSell = false, cost = 100 } = {}) => {
      qids[key] = Number((await q(`INSERT INTO items (batch_id, name, sku, size, status, cost, pre_sell, created_at, created_by) VALUES ($1,'QA Runner',$2,$3,$4,$5,$6, now() - $7::interval,'e2e') RETURNING id`, [batch, sku, size, status, cost, preSell, age]))[0].id);
    };
    await put('instore', ib, `${QSKU}-I`, '9'); await put('existing', eb, `${QSKU}-E`, '9');
    await put('presell', rb, `${QSKU}-P`, '9', { preSell: true });
    for (const st of ['no_box', 'box_swap', 'issue']) await put(st, rb, `${QSKU}-${st}`, '9', { status: st });
    await put('blanksku', rb, '   ', '9'); await put('blanksize', rb, `${QSKU}-B`, '  ');
    await put('messy', rb, ` ${QSKU.toLowerCase()}-m `, ' 7.5W ');
    await put('in47', rb, `${QSKU}-47`, '9', { age: '47 hours 50 minutes' }); await put('out49', rb, `${QSKU}-49`, '9', { age: '48 hours 10 minutes' });
  });
  test.afterAll(async () => {
    await q('DELETE FROM items WHERE batch_id = ANY($1::bigint[])', [[rb, ib, eb]]);
    await q('DELETE FROM batches WHERE origin = $1', [QORIGIN]);
    await q('DELETE FROM platform_quotes WHERE sku LIKE $1', [`${QSKU}%`]);
    await q(`DELETE FROM item_payout_snapshots WHERE updated_at > now() - interval '15 minutes' AND alias_price IS NULL AND stockx_ask IS NULL`);
  });

  test('selection: in-store and existing never priced; blank sku/size skipped; case/space normalised; 48 h edge; pre-sell and held statuses ARE priced', async () => {
    qcalls = [];
    await payoutSnapshotTick({ quote: fake, limit: 2000 });
    const asked = qcalls.filter((c) => c.sku.startsWith(QSKU)).map((c) => c.sku);
    expect(await mine('instore')).toBeNull(); expect(await mine('existing')).toBeNull();
    expect(await mine('blanksku')).toBeNull(); expect(await mine('blanksize')).toBeNull();
    expect(await mine('out49')).toBeNull();
    expect(await mine('in47')).toMatchObject({ status: 'priced' });
    expect(await mine('messy')).toMatchObject({ sku: `${QSKU}-M`, size: '7.5W', status: 'priced' });
    // Behaviour, not a verdict: these ARE priced today.
    for (const k of ['presell', 'no_box', 'box_swap', 'issue']) expect(await mine(k), k).toMatchObject({ status: 'priced' });
    expect(asked).toContain(`${QSKU}-M`);
  });

  test('a pair whose size is corrected AFTER pricing is priced again as what it now is — never graded on the old size’s market', async () => {
    const before = await mine('messy');
    expect(before).toMatchObject({ size: '7.5W', status: 'priced' });
    await q(`UPDATE items SET size = '13' WHERE id = $1`, [qids.messy]);
    // Until the worker comes round, the screens are told NOTHING for this pair (no stale grade).
    const { payoutSnapshotForItem, payoutSnapshotsForBatch } = await import('../api/_lib/db.js');
    expect(await payoutSnapshotForItem(qids.messy)).toBeNull();
    expect((await payoutSnapshotsForBatch(rb)).some((r) => Number(r.item_id) === qids.messy)).toBe(false);
    qcalls = [];
    await payoutSnapshotTick({ quote: fake, limit: 2000 });
    expect(qcalls.filter((c) => c.sku === `${QSKU}-M`)).toEqual([{ sku: `${QSKU}-M`, sizes: ['13'] }]);
    expect(await mine('messy')).toMatchObject({ size: '13', status: 'priced', attempts: 1 });
    expect(await payoutSnapshotForItem(qids.messy)).toMatchObject({ status: 'priced', alias_price: '100.00' });
  });

  test('Alias saying nothing for a size is asked again before it is taken as "no Alias price"', async () => {
    const SK = `${QSKU}-QUIET`;
    const id = Number((await q(`INSERT INTO items (batch_id,name,sku,size,status,created_at,created_by) VALUES ($1,'QA',$2,'9','needs_shelf', now(),'e2e') RETURNING id`, [rb, SK]))[0].id);
    const row = async () => (await q('SELECT * FROM item_payout_snapshots WHERE item_id = $1', [id]))[0];
    // Alias answers without error but has no row for the size (a skipped lookup looks the same); StockX has one.
    const quiet = async ({ sku, sizes }, c, h) => (sku === SK
      ? { alias: { configured: true, results: [] }, stockx: { configured: true, results: [{ size: '9', lowest_ask: 120 }] } }
      : fake({ sku, sizes }, c, h));
    await payoutSnapshotTick({ quote: quiet, limit: 2000 });
    expect(await row()).toMatchObject({ status: 'retry', attempts: 1, alias_price: null, stockx_ask: null });
    await q(`UPDATE item_payout_snapshots SET updated_at = now() - interval '11 minutes' WHERE item_id = $1`, [id]);
    await payoutSnapshotTick({ quote: quiet, limit: 2000 });
    expect(await row()).toMatchObject({ status: 'retry', attempts: 2 });
    // Third time: taken as the answer — no Alias price, StockX's kept.
    await q(`UPDATE item_payout_snapshots SET updated_at = now() - interval '11 minutes' WHERE item_id = $1`, [id]);
    await payoutSnapshotTick({ quote: quiet, limit: 2000 });
    expect(await row()).toMatchObject({ status: 'priced', attempts: 3, alias_price: null, stockx_ask: '120.00' });
    // And if Alias answers on the retry, that is what is stored.
    const id2 = Number((await q(`INSERT INTO items (batch_id,name,sku,size,status,created_at,created_by) VALUES ($1,'QA',$2,'10','needs_shelf', now(),'e2e') RETURNING id`, [rb, SK]))[0].id);
    await payoutSnapshotTick({ quote: quiet, limit: 2000 });
    await q(`UPDATE item_payout_snapshots SET updated_at = now() - interval '11 minutes' WHERE item_id = $1`, [id2]);
    await payoutSnapshotTick({ quote: fake, limit: 2000 });
    expect((await q('SELECT * FROM item_payout_snapshots WHERE item_id = $1', [id2]))[0]).toMatchObject({ status: 'priced', alias_price: '100.00', stockx_ask: '90.00' });
  });

  test('starvation: 14 styles pending → 12 per tick, the rest next tick; a 30-size style finishes in two ticks; no tick loops', async () => {
    const SK = `${QSKU}-S`;
    const batch = rb;
    for (let i = 0; i < 14; i++) await q(`INSERT INTO items (batch_id,name,sku,size,status,created_at,created_by) VALUES ($1,'QA',$2,'9','needs_shelf', now() - interval '1 minute','e2e')`, [batch, `${SK}${String(i).padStart(2, '0')}`]);
    for (let i = 0; i < 30; i++) await q(`INSERT INTO items (batch_id,name,sku,size,status,created_at,created_by) VALUES ($1,'QA',$2,$3,'needs_shelf', now() - interval '1 minute','e2e')`, [batch, `${QSKU}-BIG`, String(4 + i * 0.5)]);
    const left = async () => Number((await q(`SELECT count(*) c FROM items i LEFT JOIN item_payout_snapshots s ON s.item_id=i.id WHERE i.batch_id=$1 AND i.created_at > now()-interval '1 hour' AND s.item_id IS NULL AND (i.sku LIKE $2 OR i.sku = $3)`, [batch, `${SK}%`, `${QSKU}-BIG`]))[0].c);
    expect(await left()).toBe(44);
    qcalls = []; const t1 = await payoutSnapshotTick({ quote: fake, limit: 2000 });
    expect(t1.styles).toBeLessThanOrEqual(12);
    const l1 = await left(); expect(l1).toBeLessThan(44);
    await payoutSnapshotTick({ quote: fake, limit: 2000 });
    await payoutSnapshotTick({ quote: fake, limit: 2000 });
    expect(await left()).toBe(0);
    await q('DELETE FROM items WHERE batch_id = $1 AND sku LIKE $2', [batch, `${QSKU}-%`]);
  });
});

test.describe('QA · screens', () => {
  test('"prices from" date is the EST day, not the UTC one (viewer in Manila)', async ({ browser }) => {
    const ctx = await browser.newContext({ timezoneId: 'Asia/Manila' });
    const page = await ctx.newPage();
    await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
    // 10 pm EST on Dec 7 = 03:00 UTC on Dec 8.
    await q(`UPDATE item_payout_snapshots SET priced_at = '2026-12-08T03:00:00Z' WHERE item_id = $1`, [ids.buy]);
    await loginAs(page, 'warehouse');
    const vin = (await q('SELECT vin FROM items WHERE id = $1', [ids.buy]))[0].vin;
    await page.goto(`/inventory?vin=${vin}`);
    const dd = page.locator('dt', { hasText: /Good buy\?|Payout at receiving/ }).locator('xpath=following-sibling::dd');
    await expect(dd).toContainText('$180.20');
    await expect(dd).toContainText('prices from 2026-12-07');
    await ctx.close();
  });

  test('criteria not read yet: no verdict word on either screen; phone widths do not scroll sideways', async ({ browser }) => {
    for (const w of [360, 390]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: 800 } });
      const page = await ctx.newPage();
      await page.route('**/api/payout/criteria', () => new Promise(() => {}));   // never answers
      await loginAs(page, 'warehouse');
      await page.goto(`/batches?b=${batchId}`);
      const card = page.locator('[data-payout-card]');
      await expect(card).toBeVisible();
      await expect(card).not.toContainText(/Good buy|Bad buy|Borderline/);
      await expect(page.locator('.batch-detail-row .pr-chip.buy, .batch-detail-row .pr-chip.pass, .batch-detail-row .pr-chip.watch')).toHaveCount(0);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, `width ${w}`).toBeLessThanOrEqual(0);
      await ctx.close();
    }
  });
});

// ---- Then and now (owner, 2026-12-08) -----------------------------------------------------
// "Maybe it was a good buy when it was bought, but the market will change after weeks …
// record the status from the day it was bought, but show a new decision" on the day it is
// looked up. Two ratings: the arrival snapshot never moves; today's comes from today's prices.
test.describe('then and now', () => {
  test.describe.configure({ mode: 'serial' });
  const NT = `${Date.now()}`.slice(-6);
  const NSKU = `E2E-NOW-${NT}`;
  const NORIGIN = `E2E payout now ${NT}`;
  let nb; const nid = {}; const vin = {};

  test.beforeAll(async () => {
    nb = Number((await q(`INSERT INTO batches (supplier_name, date_received, kind, status, origin) VALUES ('E2E Supplier', current_date - 21, 'receiving', 'committed', $1) RETURNING id`, [NORIGIN]))[0].id);
    const put = async (key, size, cost, age) => {
      const r = (await q(`INSERT INTO items (batch_id, name, sku, size, status, cost, created_at, created_by) VALUES ($1,'E2E Now Runner',$2,$3,'in_stock',$4, now() - $5::interval,'e2e') RETURNING id, vin`, [nb, NSKU, size, cost, age]))[0];
      nid[key] = Number(r.id); vin[key] = r.vin;
    };
    await put('old', '9', 100, '21 days');     // arrived three weeks ago: Alias 200 then
    await put('oldbare', '10', 100, '21 days'); // arrived three weeks ago, never priced on arrival
    await put('new', '9', 100, '5 minutes');    // arrived today
    // The arrival record of the old pair: Alias 200 / StockX 180 → we got 180.20 → +80.20, a Good buy.
    await q(`INSERT INTO item_payout_snapshots (item_id, sku, size, alias_price, alias_basis, stockx_ask, status, priced_at) VALUES ($1,$2,'9',200,'gi_consigned',180,'priced', now() - interval '21 days')`, [nid.old, NSKU]);
    await q(`INSERT INTO item_payout_snapshots (item_id, sku, size, alias_price, alias_basis, stockx_ask, status, priced_at) VALUES ($1,$2,'9',200,'gi_consigned',180,'priced', now())`, [nid.new, NSKU]);
  });
  test.afterAll(async () => {
    await q('DELETE FROM items WHERE batch_id = $1', [nb]);
    await q('DELETE FROM batches WHERE origin = $1', [NORIGIN]);
    await q('DELETE FROM platform_quotes WHERE sku = $1', [NSKU]);
  });

  test('today’s prices: the cache answers first, a fresh ask is cached, a failed ask is never "no market", and the suite never asks for real', async () => {
    const { todayQuotes, todayLiveEnabled } = await import('../api/payout/today.js');
    expect(todayLiveEnabled()).toBe(false);                       // playwright.config.js switches it off
    expect(todayLiveEnabled({})).toBe(true);
    const asked = [];
    const market = async ({ sku, sizes }, consigned, hierarchy) => {
      asked.push({ sku, sizes: [...sizes], consigned, hierarchy });
      return { alias: { configured: true, results: sizes.map((s) => ({ size: s, alias_price: 120, alias_basis: 'gi_consigned' })) }, stockx: { configured: true, results: sizes.map((s) => ({ size: s, lowest_ask: 110 })) } };
    };
    // Live asking off and nothing cached: nothing is asked, and the pair is reported as not read.
    let r = await todayQuotes([{ sku: NSKU, size: '9' }], { quote: market, live: false });
    expect(asked).toHaveLength(0);
    expect(r.quotes).toHaveLength(0);
    expect(r.failed[0]).toMatchObject({ sku: NSKU });
    // Asked: PH's basis (consigned, hierarchy), one call for the style, both sizes.
    r = await todayQuotes([{ sku: ` ${NSKU.toLowerCase()} `, size: ' 9 ' }, { sku: NSKU, size: '10' }, { sku: NSKU, size: '9' }, { sku: '', size: '9' }], { quote: market });
    expect(asked).toEqual([{ sku: NSKU, sizes: ['9', '10'], consigned: true, hierarchy: true }]);
    expect(r.quotes.map((x) => [x.size, x.alias, x.stockx, x.cached])).toEqual([['9', 120, 110, false], ['10', 120, 110, false]]);
    // A second look-up of the same shoe + size costs nothing.
    r = await todayQuotes([{ sku: NSKU, size: '9' }], { quote: market });
    expect(asked).toHaveLength(1);
    expect(r.quotes[0]).toMatchObject({ size: '9', alias: 120, stockx: 110, cached: true });
    // A failed ask is reported, not turned into a price of nothing.
    await q('DELETE FROM platform_quotes WHERE sku = $1', [NSKU]);
    r = await todayQuotes([{ sku: NSKU, size: '9' }], { quote: async () => ({ alias: { configured: true, results: [], error: 'Alias lookup failed for this style.' }, stockx: { configured: true, results: [] } }) });
    expect(r.quotes).toHaveLength(0);
    expect(r.failed[0].why).toMatch(/Alias lookup failed/);
    expect(await q('SELECT 1 FROM platform_quotes WHERE sku = $1', [NSKU])).toHaveLength(0);
  });

  test('the endpoint is staff only — a supplier never sees our verdict', async ({ request }) => {
    const { signToken } = await import('../api/_lib/util.js');
    const as = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });
    expect((await request.post('/api/payout/today', { data: { pairs: [] } })).status()).toBe(401);
    expect((await request.post('/api/payout/today', { headers: as('supplier'), data: { pairs: [{ sku: NSKU, size: '9' }] } })).status()).toBe(403);
    for (const role of ['warehouse', 'ph_team', 'admin']) {
      const r = await request.post('/api/payout/today', { headers: as(role), data: { pairs: [{ sku: NSKU, size: '9' }] } });
      expect(r.status(), role).toBe(200);
      expect((await r.json()).quotes).toEqual([]);              // live asking is off in the suite, nothing cached
    }
  });

  test('a pair that arrived weeks ago shows BOTH ratings: Good buy when it arrived, Bad buy today — and says what moved', async ({ page }) => {
    await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
    // Today's market: Alias 120 → we get 108.12; cost 100 → +8.12 (8.1 %) → Bad buy.
    const posts = [];
    await page.route('**/api/payout/today', (r) => { posts.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, quotes: [{ sku: NSKU, size: '9', alias: 120, stockx: 110, stockxInexact: false, at: new Date().toISOString(), cached: false }], failed: [] } }); });
    await loginAs(page, 'warehouse');
    await page.goto(`/inventory?vin=${vin.old}`);
    const then = page.locator('[data-verdict="then"] dd');
    const now = page.locator('[data-verdict="now"] dd');
    await expect(page.locator('[data-verdict="then"] dt')).toHaveText('Good buy? when it arrived');
    await expect(then).toContainText('Alias: sells at $200.00, we get $180.20');
    await expect(then.locator('.pr-chip.buy')).toHaveText('Good buy · +$80.20 profit · 80.2% return');
    await expect(page.locator('[data-verdict="now"] dt')).toHaveText('Good buy? today');
    await expect(now).toContainText('Alias: sells at $120.00, we get $108.12');
    await expect(now.locator('.pr-chip.pass')).toHaveText('Bad buy · +$8.12 profit · 8.1% return');
    await expect(now.locator('.pr-moved')).toHaveText('We would get $72.08 less today than when it arrived. It was a Good buy then; today it is a Bad buy.');
    expect(posts).toEqual([{ pairs: [{ sku: NSKU, size: '9' }] }]);
    // The arrival record itself is untouched by the look-up.
    expect((await q('SELECT alias_price FROM item_payout_snapshots WHERE item_id = $1', [nid.old]))[0].alias_price).toBe('200.00');
  });

  test('a pair that arrived TODAY shows one rating and asks nothing; an old pair with no arrival record still gets today’s; a failed check says so', async ({ page }) => {
    await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
    let n = 0; let fail = false;
    await page.route('**/api/payout/today', (r) => { n += 1; return r.fulfill({ json: fail ? { ok: true, quotes: [], failed: [{ sku: NSKU, why: 'x' }] } : { ok: true, quotes: [{ sku: NSKU, size: '10', alias: 150, stockx: null, stockxInexact: false, at: new Date().toISOString(), cached: true }], failed: [] } }); });
    await loginAs(page, 'warehouse');
    await page.goto(`/inventory?vin=${vin.new}`);
    await expect(page.locator('[data-verdict="then"] .pr-chip.buy')).toBeVisible();
    await expect(page.locator('[data-verdict="now"]')).toHaveCount(0);
    expect(n).toBe(0);

    await page.goto(`/inventory?vin=${vin.oldbare}`);
    await expect(page.locator('[data-verdict="now"] dd')).toContainText('Alias: sells at $150.00, we get $135.15');
    await expect(page.locator('[data-verdict="now"] .pr-chip.buy')).toHaveText('Good buy · +$35.15 profit · 35.2% return');
    await expect(page.locator('[data-verdict="then"]')).toHaveCount(0);     // nothing was recorded on arrival: nothing is invented
    await expect(page.locator('[data-verdict="now"] .pr-moved')).toHaveCount(0);

    fail = true;
    await page.goto(`/inventory?vin=${vin.old}`);
    await expect(page.locator('[data-verdict="now"] dd')).toHaveText('Today’s prices could not be read. The rating from when it arrived still stands.');
    await expect(page.locator('[data-verdict="then"] .pr-chip.buy')).toBeVisible();
  });

  // The owner's own example (SBM-R-026461: received Nov 19, cost $37.65, PH's Alias price $74):
  // a pair from before arrival pricing existed has no record of that day — but it does carry
  // the Alias price PH set, and that is enough to rate it, said for what it is.
  test('an older pair with a cost and PH’s Alias price on it is rated as its first record — Alias only, and labelled so', async ({ page }) => {
    const r = (await q(`INSERT INTO items (batch_id, name, sku, size, status, cost, global_indicator, gi_basis, created_at, created_by)
      VALUES ($1,'E2E Now Runner',$2,'11','needs_shelf',37.65,74,'consigned', now() - interval '18 days','e2e') RETURNING id, vin`, [nb, NSKU]))[0];
    await page.route('**/api/payout/criteria', (x) => x.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
    await page.route('**/api/payout/today', (x) => x.fulfill({ json: { ok: true, quotes: [{ sku: NSKU, size: '11', alias: 85, stockx: 58, stockxInexact: false, at: new Date().toISOString(), cached: false }], failed: [] } }));
    await loginAs(page, 'warehouse');
    await page.goto(`/inventory?vin=${r.vin}`);
    await expect(page.locator('[data-verdict="then"] dt')).toHaveText('Good buy? first record');
    const then = page.locator('[data-verdict="then"] dd');
    await expect(then).toContainText('Alias: sells at $74.00, we get $66.67');
    await expect(then).not.toContainText('StockX:');                       // never recorded: not shown as "no price found"
    await expect(then.locator('.pr-chip.buy')).toHaveText('Good buy · +$29.02 profit · 77.1% return');
    await expect(then).toContainText('from the Alias price on record for this pair — StockX was not recorded then');
    // Today's rating sits beside it, with both platforms; no "since it arrived" claim against a price that is not an arrival record.
    const now = page.locator('[data-verdict="now"] dd');
    await expect(now).toContainText('Alias: sells at $85.00, we get $76.59');
    await expect(now).toContainText('StockX: sells at $58.00, we get $52.20');
    await expect(now.locator('.pr-chip.buy')).toContainText('Good buy · +$38.93 profit');
    await expect(now.locator('.pr-moved')).toHaveCount(0);
    // Nothing was written: the pair still has no arrival record.
    expect(await q('SELECT 1 FROM item_payout_snapshots WHERE item_id = $1', [r.id])).toHaveLength(0);
    await q('DELETE FROM items WHERE id = $1', [r.id]);
  });

  test('the Batch page: the arrival figures stay; "Check today’s prices" adds today’s beside them and says what moved', async ({ page }) => {
    await page.route('**/api/payout/criteria', (r) => r.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
    const posts = [];
    await page.route('**/api/payout/today', (r) => { posts.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, quotes: [
      { sku: NSKU, size: '9', alias: 120, stockx: 110, stockxInexact: false, at: new Date().toISOString(), cached: false },
      { sku: NSKU, size: '10', alias: 150, stockx: null, stockxInexact: false, at: new Date().toISOString(), cached: false }], failed: [] } }); });
    await loginAs(page, 'warehouse');
    await page.goto(`/batches?b=${nb}`);
    const card = page.locator('[data-payout-card]');
    await expect(card).toContainText('Was this a good buy? when it arrived (3 pairs)');
    const today = card.locator('[data-payout-today]');
    await expect(today.locator('.pr-stats')).toHaveCount(0);          // nothing asked until the tap
    expect(posts).toHaveLength(0);
    await today.getByRole('button', { name: 'Check today’s prices' }).click();
    // One request, one line per distinct shoe + size (two pairs of size 9 = one).
    expect(posts).toHaveLength(1);
    expect(posts[0].pairs).toEqual([{ sku: NSKU, size: '9' }, { sku: NSKU, size: '10' }]);
    const stat = (label) => today.locator('.pr-stats > div').filter({ hasText: label }).locator('dd');
    await expect(stat('We get today')).toContainText('$351.39');       // 108.12 + 108.12 + 135.15
    await expect(stat('We get today')).toContainText('3 of 3 pairs');
    await expect(stat('Profit today')).toContainText('+$51.39');
    await expect(today.locator('.pr-chip.buy')).toHaveText('1 Good buy');
    await expect(today.locator('.pr-chip.pass')).toHaveText('2 Bad buy');
    // Arrival: two pairs recorded at 180.20 each = 360.40. Today those plus the third bring 351.39.
    // LIKE FOR LIKE (QA): the third pair has no arrival record, so it is left out of the comparison —
    // the two that do went from 360.40 to 216.24. Adding the third to "today" alone would have read "$9.01 less".
    await expect(today.locator('.pr-moved')).toHaveText('Comparing the 2 pairs priced both times: together they would bring $144.16 less today than when they arrived. 2 pairs have a different rating today.');
    // The arrival figures above are still the arrival figures.
    await expect(card.locator('.pr-stats').first()).toContainText('$360.40');
    await expect(today.getByRole('button', { name: 'Check again' })).toBeVisible();
  });
});

// ---- QA gaps for "then and now" (2026-12-08) ------------------------------------------------
test.describe('then and now · QA', () => {
  test.describe.configure({ mode: 'serial' });
  const QT = `${Date.now()}`.slice(-6);
  const QSKU = `E2E-NQA-${QT}`;
  const QORIGIN = `E2E payout now QA ${QT}`;
  let qb;
  test.beforeAll(async () => {
    qb = Number((await q(`INSERT INTO batches (supplier_name, date_received, kind, status, origin) VALUES ('E2E Supplier', current_date, 'receiving', 'committed', $1) RETURNING id`, [QORIGIN]))[0].id);
  });
  test.afterAll(async () => {
    await q('DELETE FROM items WHERE batch_id = $1', [qb]);
    await q('DELETE FROM batches WHERE origin = $1', [QORIGIN]);
  });

  test('endpoint: odd bodies never crash, never 500, and never leak', async ({ request }) => {
    const { signToken } = await import('../api/_lib/util.js');
    const H = { Authorization: `Bearer ${signToken({ uid: 'e2e-w', username: 'e2e_w', name: 'E2E', role: 'warehouse' })}` };
    const sup = { Authorization: `Bearer ${signToken({ uid: 'e2e-s', username: 'e2e_s', name: 'E2E', role: 'supplier', privileges: ['request_buying'] })}` };
    expect((await request.post('/api/payout/today', { headers: sup, data: { pairs: [] } })).status()).toBe(403);
    expect((await request.get('/api/payout/today', { headers: H })).status()).toBe(405);
    for (const pairs of [null, 'x', 7, {}, [null, 1, 'a', {}], [{ sku: 'a'.repeat(5000), size: 'b'.repeat(5000) }],
      Array.from({ length: 500 }, (_, i) => ({ sku: `E2E-NQA-${QT}-${i}`, size: '9' }))]) {
      const r = await request.post('/api/payout/today', { headers: H, data: { pairs } });
      expect(r.status(), JSON.stringify(pairs).slice(0, 40)).toBe(200);
      const j = await r.json();
      expect(Object.keys(j).sort()).toEqual(['failed', 'ok', 'quotes']);
    }
    expect((await request.post('/api/payout/today', { headers: H, data: { pairs: [{ sku: 'x'.repeat(300_000), size: '9' }] } })).status()).toBeLessThan(500);   // over the 256 KB cap: read as an empty body (200), not an error
  });

  test('endpoint caps: the 13th style is dropped SILENTLY (neither quoted nor failed)', async () => {
    const { todayQuotes } = await import('../api/payout/today.js');
    const asked = [];
    const mk = async ({ sku, sizes }) => { asked.push(sku); return { alias: { configured: true, results: sizes.map((s) => ({ size: s, alias_price: 100 })) }, stockx: { configured: true, results: [] } }; };
    const skus = Array.from({ length: 13 }, (_, i) => `E2E-CAP-${QT}-${i}`);
    const r = await todayQuotes(skus.map((sku) => ({ sku, size: '9' })), { quote: mk });
    await q('DELETE FROM platform_quotes WHERE sku = ANY($1::text[])', [skus]);
    expect(r.quotes).toHaveLength(12);
    expect(r.failed).toHaveLength(0);          // the 13th is just gone: a caller that does not chunk would show "could not be read"
    const r2 = await todayQuotes(Array.from({ length: 30 }, (_, i) => ({ sku: skus[0], size: String(i + 1) })), { quote: mk });
    await q('DELETE FROM platform_quotes WHERE sku = ANY($1::text[])', [skus]);
    expect(r2.quotes).toHaveLength(24);
  });

  test('a pair received TODAY with PH’s price set but no arrival record yet: what does its card say?', async ({ page }) => {
    const r = (await q(`INSERT INTO items (batch_id, name, sku, size, status, cost, global_indicator, gi_basis, created_at, created_by)
      VALUES ($1,'E2E QA Runner',$2,'9','needs_shelf',50,120,'consigned', now() - interval '3 minutes','e2e') RETURNING id, vin`, [qb, QSKU]))[0];
    await page.route('**/api/payout/criteria', (x) => x.fulfill({ json: { ok: true, criteria: CRITERIA, saved: true, by: 'E2E' } }));
    await loginAs(page, 'warehouse');
    await page.goto(`/inventory?vin=${r.vin}`);
    await expect(page.locator('[data-verdict="then"] dt')).toBeVisible();
    // FINDING: with no snapshot and a GI set at commit, the label is "first record" now and flips to
    // "when it arrived" once the worker prices it, instead of "checking prices".
    await expect(page.locator('[data-verdict="then"] dt')).toHaveText('Good buy? when it arrived');
  });

  test('a card left open 10 s asks the server at most once for an older pair', async ({ page }) => {
    const r = (await q(`INSERT INTO items (batch_id, name, sku, size, status, cost, created_at, created_by)
      VALUES ($1,'E2E QA Runner',$2,'8','in_stock',50, now() - interval '9 days','e2e') RETURNING id, vin`, [qb, QSKU]))[0];
    let n = 0;
    await page.route('**/api/payout/today', (x) => { n += 1; return x.fulfill({ json: { ok: true, quotes: [{ sku: QSKU, size: '8', alias: 100, stockx: 100, stockxInexact: false, at: new Date().toISOString(), cached: true }], failed: [] } }); });
    await loginAs(page, 'warehouse');
    await page.goto(`/inventory?vin=${r.vin}`);
    await expect(page.locator('[data-verdict="now"] .pr-chip').first()).toBeVisible();
    await page.waitForTimeout(10_000);
    expect(n).toBe(1);
  });
});
