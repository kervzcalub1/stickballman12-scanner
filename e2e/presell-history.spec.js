// Pre-sell Listings → 🕘 History (owner, 2026-11-13: "when did I enter a pre-sale and what kind
// of shoes and sizes?"). Every time pairs were entered, newest first: when, who, shoes, sizes ×
// pairs, prices. Rows are seeded straight into our tables (presell_entries, or presell_listings
// for the rebuilt part) — no marketplace and no Telegram is touched. The one API write here is a
// Pairs… raise on a size with no listings, which never calls a marketplace.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SKU = `E2E-HI-${stamp}`;
const OLD = `E2E-HO-${stamp}`;
const RUN = `e2e-run-${stamp}`;
const PH = { Authorization: `Bearer ${signToken({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' })}` };

test.describe.configure({ mode: 'serial' });
const ids = {};

test.beforeAll(async () => {
  const [a] = await q(`INSERT INTO presell_stock (sku, size, name, qty) VALUES ($1, '9', 'E2E History', 3) RETURNING id`, [SKU]);
  const [b] = await q(`INSERT INTO presell_stock (sku, size, name, qty) VALUES ($1, '10.5', 'E2E History', 2) RETURNING id`, [SKU]);
  ids.a = Number(a.id); ids.b = Number(b.id);
  // One paste sent in TWO create calls (same run_id) → one entry on the tab.
  const line = (id, size, qty, extra = {}) => ({ stock_id: id, sku: SKU, name: 'E2E History', size, qty, shelf: 110,
    alias: { price_cents: 18000, created: qty, failed: 0 }, stockx: { price_cents: 19000, created: qty - (extra.sxFail || 0), failed: extra.sxFail || 0, ...(extra.sxFail ? { errors: ['StockX has no exact match for this size.'] } : {}) } });
  await q(`INSERT INTO presell_entries (run_id, kind, activate, in_transit, transit_note, supplier, lines, created_by, created_at)
           VALUES ($1, 'new', true, true, 'truck 2', 'E2E Supplier', $2::jsonb, 'Alex E2E', '2026-02-01T15:00:00Z'),
                  ($1, 'new', true, true, 'truck 2', 'E2E Supplier', $3::jsonb, 'Alex E2E', '2026-02-01T15:00:20Z')`,
  [RUN, JSON.stringify([line(ids.a, '9', 3)]), JSON.stringify([line(ids.b, '10.5', 2, { sxFail: 1 })])]);
  // From BEFORE the history table: listing rows only. Two minutes apart = one run; 2 h later = another.
  const [o] = await q(`INSERT INTO presell_stock (sku, size, name, qty) VALUES ($1, '8', 'E2E Old', 2) RETURNING id`, [OLD]);
  ids.o = Number(o.id);
  const L = (platform, at, n) => q(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status, created_by, created_at)
    VALUES ($1, $2, $3, 15000, 'live', 'Nikki E2E', $4::timestamptz)`, [ids.o, platform, `E2E-HO-${stamp}-${n}`, at]);
  await L('alias', '2025-01-05T15:00:00Z', 1); await L('alias', '2025-01-05T15:01:00Z', 2); await L('stockx', '2025-01-05T15:02:00Z', 3);
  await L('alias', '2025-01-05T17:30:00Z', 4);
  // The first history row is written when its run ENDS: its own listings are seconds older
  // than it, and must not come back a second time as a rebuilt entry (2026-11-26, 98 for 90).
  await q(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status, created_by, created_at)
    VALUES ($1, 'alias', $2, 18000, 'live', 'Alex E2E', '2026-02-01T14:59:55Z')`, [ids.a, `E2E-HI-${stamp}-own`]);
});

test.afterAll(async () => {
  await q(`DELETE FROM presell_entries WHERE run_id = $1 OR EXISTS (SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'sku' = ANY($2))`, [RUN, [SKU, OLD, `E2E-HP-${stamp}`]]);
  await q('DELETE FROM presell_stock WHERE sku = ANY($1)', [[SKU, OLD, `E2E-HP-${stamp}`]]);
  await pool.end();
});

const history = async (request, params) => {
  const r = await request.get(`/api/presell-listings/list?${new URLSearchParams({ tab: 'history', ...params })}`, { headers: PH });
  expect(r.status()).toBe(200);
  return (await r.json()).rows;
};

test('a paste sent in batches is ONE entry: when, who, sizes × pairs, prices, what failed', async ({ request }) => {
  const runs = await history(request, { sku: SKU });
  expect(runs).toHaveLength(1);
  const [r] = runs;
  expect(r).toMatchObject({ by: 'Alex E2E', kind: 'new', source: 'entry', in_transit: true, supplier: 'E2E Supplier', transit_note: 'truck 2', pairs: 5 });
  expect(new Date(r.at).toISOString()).toBe('2026-02-01T15:00:00.000Z');
  expect(r.shoes).toHaveLength(1);
  expect(r.shoes[0].sizes.map((z) => [z.size, z.qty])).toEqual([['9', 3], ['10.5', 2]]);
  expect(r.shoes[0].sizes[1].stockx).toMatchObject({ min: 19000, max: 19000, created: 1, failed: 1, errors: ['StockX has no exact match for this size.'] });
  // What failed THEN, read against the size TODAY: 2 pairs left, no StockX listing → 2 still missing.
  expect(r.shoes[0].sizes[1]).toMatchObject({ stock_id: ids.b, stockx: { now: { short: 2, open: 0 } } });
  // A platform that didn't fail carries no "now".
  expect(r.shoes[0].sizes[1].alias.now).toBeUndefined();
  // The date filter is the EST day it was entered.
  expect(await history(request, { sku: SKU, from: '2026-02-02' })).toHaveLength(0);
  expect(await history(request, { sku: SKU, from: '2026-02-01', to: '2026-02-01' })).toHaveLength(1);
});

test('before the history started: rebuilt from the listing rows, a gap over 15 min = a new entry', async ({ request }) => {
  const runs = await history(request, { sku: OLD });
  expect(runs.map((r) => [r.source, r.by, r.pairs])).toEqual([['rebuilt', 'Nikki E2E', 1], ['rebuilt', 'Nikki E2E', 2]]);
  // 2 Alias + 1 StockX listing of size 8 in one sitting = 2 pairs.
  expect(runs[1].shoes[0].sizes[0]).toMatchObject({ size: '8', qty: 2 });
});

test('more pairs on a size (Stock → Pairs…) is an entry too; a cut is not', async ({ request }) => {
  const up = await request.post('/api/presell-listings/action', { headers: PH, data: { stockId: ids.a, action: 'qty', qty: 5 } });
  expect(up.status()).toBe(200);
  const down = await request.post('/api/presell-listings/action', { headers: PH, data: { stockId: ids.a, action: 'qty', qty: 4 } });
  expect(down.status()).toBe(200);
  const runs = await history(request, { sku: SKU });
  expect(runs).toHaveLength(2);
  expect(runs[0]).toMatchObject({ kind: 'pairs', by: 'E2E PH', pairs: 2 });
  expect(runs[0].shoes[0].sizes[0]).toMatchObject({ size: '9', qty: 2, from: 3, to: 5 });
});

test('the tab: one card per entry, sizes as chips, filter by who, fits a phone', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await page.setViewportSize({ width: 390, height: 844 });
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/presell-listings?tab=history&sku=${SKU}`);
  const cards = page.locator('.ap-hist-run');
  await expect(cards).toHaveCount(2);
  const paste = cards.filter({ hasText: 'Alex E2E' });
  await expect(paste).toContainText('5 pairs · 1 shoe');
  await expect(paste).toContainText('02/01/26 10:00 AM EST'); // the year shows — history goes back
  await expect(paste).toContainText('🚚 In transit');
  await expect(paste).toContainText('E2E Supplier · truck 2');
  // The size that failed is red and names the platform; what listed says so.
  await expect(paste.locator('.ap-hist-size')).toHaveText(['9 × 3', '10.5 × 2 · ✕ StockX']);
  await expect(paste).toContainText('Alias $180 · ✓ 5 listed');
  await expect(paste).toContainText('StockX $190 · 4 of 5 listed');
  const fail = paste.locator('.ap-hist-fail');
  await expect(fail).toContainText('✕ StockX didn’t list 1 — size 10.5 · the other 4 listed');
  await expect(fail).toContainText('Why: StockX has no exact match for this size.');
  await expect(fail).toContainText('Still missing on StockX now: 10.5 (2)');
  // Retry = the Stock tab's "List" call for that size, at the entry's price. (Answered here —
  // no marketplace is touched.)
  let sent = null;
  await page.route('**/api/presell-listings/action', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true, platform: 'stockx', wanted: 2, created: 2, results: [{ ok: true }, { ok: true }] } });
  });
  await fail.getByRole('button', { name: /Retry/ }).click();
  await expect(fail).toContainText('✓ 2 listed.');
  expect(sent).toEqual({ stockId: ids.b, action: 'list', platform: 'stockx', price: 190, activate: true });
  await page.unroute('**/api/presell-listings/action');
  await expect(cards.filter({ hasText: 'E2E PH' })).toContainText('＋ Pairs added');
  await page.getByLabel('Entered by').selectOption('Alex E2E');
  await expect(cards).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/presell-history-phone.png', fullPage: true });
});

// Owner, 2026-12-13: "add clarity on what listing failed… an option to retry it on the floating
// modal rather than just See them". Every marketplace-facing call is answered here.
test('List new: the result box names what failed, why, and retries it', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  const CODE = `E2ERS${stamp}-001`;
  const actions = [];
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: null } }));
  await page.route('**/api/presell-listings/prices', (r) => r.fulfill({ json: { ok: true, prices: {} } }));
  await page.route('**/api/presell-listings/announce', (r) => r.fulfill({ json: { ok: true } }));
  const created = [];
  await page.route('**/api/presell-listings/create', (r) => { created.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, created: 2, failed: 2, warnings: [], lines: [
    { sku: CODE, size: '9', stockId: 9000001, alias: { wanted: 1, created: 1, results: [{ ok: true }] },
      stockx: { wanted: 1, created: 0, results: [{ ok: false, error: `StockX has no exact match for ${CODE} size 9.` }] } },
    { sku: CODE, size: '10', stockId: 9000002, alias: { wanted: 1, created: 0, results: [{ ok: false, error: 'Timed out — check the marketplace before retrying, it may have been listed.' }] },
      stockx: { wanted: 1, created: 1, results: [{ ok: true }] } },
  ] } }); });
  await page.route('**/api/presell-listings/action', async (r) => {
    actions.push(r.request().postDataJSON());
    await r.fulfill({ json: { ok: true, wanted: 1, created: 1, results: [{ ok: true }] } });
  });
  await loginAs(page, 'ph_team');
  await page.goto('/ph/presell-listings');
  await page.getByRole('button', { name: /Paste message/ }).click();
  await page.getByLabel('Paste the message').fill(`${CODE}\n9 x 1\n10 x 1`);
  await page.getByRole('button', { name: /^Add / }).click();
  for (const n of [1, 2]) { await page.getByLabel(`Line ${n} Alias price`).fill('180'); await page.getByLabel(`Line ${n} StockX price`).fill('190'); }
  await page.getByRole('button', { name: /^List 2 pairs/ }).click();
  await page.getByRole('button', { name: 'List live' }).click();

  const box = page.getByRole('dialog', { name: '2 listed · 2 didn’t list' });
  // Every batch carries its own id (run id + its number), so a repeat of it does nothing.
  expect(created).toHaveLength(1);
  expect(created[0].callId).toBe(`${created[0].runId}-0`);
  await expect(box).toContainText('2 listings went through — Alias 1 · StockX 1');
  const rows = page.locator('.ap-res-row');   // the box's title changes as retries land
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(`${CODE} · size 9 · StockX · 1 listing at $190`);
  await expect(rows.nth(0)).toContainText('StockX has no exact match');
  await expect(rows.nth(1)).toContainText('size 10 · Alias');
  // A timeout may have listed: it is NOT in the one-tap retry, and says to check first.
  await expect(rows.nth(1)).toContainText('Check Alias first');
  await box.getByRole('button', { name: '↻ Retry failed (1)' }).click();
  await expect(rows.nth(0)).toContainText('✓ Listed');
  expect(actions).toEqual([{ stockId: 9000001, action: 'list', platform: 'stockx', price: 190, activate: true }]);
  const after = page.getByRole('dialog', { name: '3 listed · 1 didn’t list' });
  await expect(after).toBeVisible();
  await page.screenshot({ path: 'test-results/presell-list-result.png' });
  // Closing: the size that is fixed leaves the cart, the one still failing stays with its reason.
  await after.getByRole('button', { name: 'Keep listing' }).click();
  const cart = page.locator('.ap-cart-line');
  await expect(cart).toHaveCount(1);
  await expect(cart).toContainText('size 10');
  await expect(cart).toContainText('Alias: Timed out');
});

// Owner, 2026-12-13: 378038-900 (Grade School) size 4 → "StockX has no exact match for
// 378038-900 size 4" — and Retry failed the same way. StockX calls that size "4Y".
test('StockX size lookup: a plain number finds the kid size (4 → 4Y, 11 → 11C), never a guess', async () => {
  const { pickVariantBySize } = await import('../api/_lib/stockx.js');
  const gs = ['3.5Y', '4Y', '4.5Y', '5Y'].map((size, i) => ({ id: `g${i}`, size }));
  const ps = ['10.5C', '11C', '13.5C', '1Y', '2Y', '3Y'].map((size, i) => ({ id: `p${i}`, size }));
  const mens = ['4', '4.5', '10', '10.5'].map((size, i) => ({ id: `m${i}`, size }));
  expect(pickVariantBySize(gs, '4')?.size).toBe('4Y');
  expect(pickVariantBySize(gs, '4.5')?.size).toBe('4.5Y');
  expect(pickVariantBySize(gs, '4Y')?.size).toBe('4Y');
  expect(pickVariantBySize(gs, 'US 4')?.size).toBe('4Y');
  expect(pickVariantBySize(ps, '11')?.size).toBe('11C');
  expect(pickVariantBySize(ps, '2')?.size).toBe('2Y');
  expect(pickVariantBySize(mens, '4')?.size).toBe('4');          // an exact size always wins
  expect(pickVariantBySize(mens, '10.50')?.size).toBe('10.5');   // as before: the same number
  expect(pickVariantBySize(gs, '9')).toBeNull();                 // not a size this shoe has
  expect(pickVariantBySize(gs, '4C')).toBeNull();                // a letter that isn't there is not guessed
  // Two kid sizes with one number: refused rather than picked.
  expect(pickVariantBySize([{ id: 'a', size: '1Y' }, { id: 'b', size: '1C' }], '1')).toBeNull();
});

// Owner, 2026-12-13: "see which ones are already sold and what pair was sold — pair #4 listed to
// Alias but failed on StockX, but pair #4 was already sold on Alias so no need to retry it".
test('a failure, pair by pair: the pair that SOLD on the other platform needs no retry', async ({ request, page }) => {
  const PSKU = `E2E-HP-${stamp}`;
  // 4 pairs: all 4 listed on Alias, only 2 on StockX. Since then pair #3 sold on Alias.
  const [st] = await q(`INSERT INTO presell_stock (sku, size, name, qty, sold) VALUES ($1, '4', 'E2E Pairs', 4, 1) RETURNING id`, [PSKU]);
  const id = Number(st.id);
  const L = (platform, n, status = 'live') => q(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status, sold_at, created_by, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, 'Alex E2E', $7::timestamptz)`,
  [id, platform, `${PSKU}-${platform}-${n}`, platform === 'alias' ? 18000 : 19000, status, status === 'sold' ? '2026-03-02T16:00:00Z' : null, `2026-03-01T15:00:0${n}Z`]);
  await L('alias', 1); await L('alias', 2); await L('alias', 3, 'sold'); await L('alias', 4);
  await L('stockx', 1); await L('stockx', 2);
  await q(`INSERT INTO presell_entries (run_id, kind, activate, lines, created_by, created_at) VALUES ($1, 'new', true, $2::jsonb, 'Alex E2E', '2026-03-01T15:00:10Z')`,
    [`${RUN}-p`, JSON.stringify([{ stock_id: id, sku: PSKU, name: 'E2E Pairs', size: '4', qty: 4,
      alias: { price_cents: 18000, created: 4, failed: 0 }, stockx: { price_cents: 19000, created: 2, failed: 2, errors: ['StockX has no exact match.'] } }])]);

  const [run] = await history(request, { sku: PSKU });
  const z = run.shoes[0].sizes[0];
  // 3 pairs left, 2 open on StockX → ONE to retry, not the two that failed.
  expect(z.stockx.now).toEqual({ short: 1, open: 2 });
  expect(z.pairs.map((p) => [p.n, p.alias?.status ?? null, p.stockx?.status ?? null])).toEqual(
    [[1, 'live', 'live'], [2, 'live', 'live'], [3, 'sold', null], [4, 'live', null]]);

  await loginAs(page, 'ph_team');
  await page.goto(`/ph/presell-listings?tab=history&sku=${PSKU}`);
  const pairs = page.locator('.ap-hist-pairs li');
  await expect(pairs).toHaveCount(2);
  await expect(pairs.nth(0)).toContainText('Size 4 · Pair #3 — SOLD on Alias at $180 · 03/02/26 — no retry needed');
  await expect(pairs.nth(1)).toContainText('Size 4 · Pair #4 — listed on Alias at $180 · not on StockX');
  await expect(page.locator('.ap-hist-fail')).toContainText('Still missing on StockX now: 4');
  await expect(page.getByRole('button', { name: /Retry/ })).toHaveText('↻ Retry — list 1 on StockX');
  await page.screenshot({ path: 'test-results/presell-history-pairs.png', fullPage: true });
});
