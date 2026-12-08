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
  await expect(card).toContainText('Was this a good buy? (6 pairs)');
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
