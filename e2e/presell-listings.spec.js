// Pre-sell Listings (docs/context/presell-listings.md): pairs listed straight to Alias +
// StockX from a scan, with their own stock. This suite NEVER creates a real listing —
// every call it makes is refused before a marketplace is reached (validation, role) or
// only reads our own tables.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';

loadEnv();
const as = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e-${role}`, name: `E2E ${role}`, role })}` });
const create = (request, role, data) => request.post('/api/presell-listings/create', { headers: as(role), data });
const line = (over = {}) => ({ sku: 'DO7189-101', size: '13', qty: 1, alias: { price: 170 }, ...over });

test('a bad cart is a 400 with a reason, before any marketplace is called', async ({ request }) => {
  expect((await create(request, 'warehouse', { activate: false, items: [] })).status()).toBe(400);
  const noPrice = await create(request, 'warehouse', { activate: false, items: [line({ alias: {} })] });
  expect(noPrice.status()).toBe(400);
  expect((await noPrice.json()).error).toContain('Alias price');
  const noPlatform = await create(request, 'ph_team', { activate: false, items: [line({ alias: null })] });
  expect(noPlatform.status()).toBe(400);
  expect((await noPlatform.json()).error).toContain('tick Alias, StockX or both');
  expect((await create(request, 'ph_team', { activate: false, items: [line({ size: '' })] })).status()).toBe(400);
  expect((await create(request, 'ph_team', { activate: false, items: [line({ qty: 51 })] })).status()).toBe(400);
  // 2 platforms × 50 pairs + 1 = 101 listings: over the cap.
  expect((await create(request, 'ph_team', { activate: false, items: [line({ qty: 50, stockx: { price: 1 } }), line({ size: '12', qty: 1 })] })).status()).toBe(400);
});

test('stock and listing actions refuse nonsense without reaching a marketplace', async ({ request }) => {
  const act = (data) => request.post('/api/presell-listings/action', { headers: as('warehouse'), data });
  expect((await act({ listingId: 999999999, action: 'update', price: 150 })).status()).toBe(404);
  expect((await act({ listingId: 'x', action: 'refresh' })).status()).toBe(400);
  expect((await act({ stockId: 999999999, action: 'qty', qty: 2 })).status()).toBe(404);
  expect((await request.post('/api/presell-listings/prices', { headers: as('warehouse'), data: { platform: 'stockx', sku: '', sizes: [] } })).status()).toBe(400);
});

test('suppliers can neither list, read nor manage', async ({ request }) => {
  expect((await create(request, 'supplier', { activate: false, items: [line()] })).status()).toBe(403);
  expect((await request.get('/api/presell-listings/list?tab=stock', { headers: as('supplier') })).status()).toBe(403);
  expect((await request.post('/api/presell-listings/action', { headers: as('supplier'), data: { listingId: 1, action: 'delete' } })).status()).toBe(403);
  expect((await request.post('/api/presell-listings/prices', { headers: as('supplier'), data: { platform: 'alias', sku: 'DO7189-101', sizes: ['13'] } })).status()).toBe(403);
});

test('the three read views answer from our own tables', async ({ request }) => {
  const h = { headers: as('ph_team') };
  const listings = await (await request.get('/api/presell-listings/list?tab=listings&view=live&platform=stockx', h)).json();
  expect(listings.counts).toEqual(expect.objectContaining({ all: expect.any(Number), live: expect.any(Number), sold: expect.any(Number) }));
  expect(listings.rows.every((x) => x.status === 'live' && x.platform === 'stockx')).toBeTruthy();
  expect(Array.isArray((await (await request.get('/api/presell-listings/list?tab=stock', h)).json()).rows)).toBeTruthy();
  expect(Array.isArray((await (await request.get('/api/presell-listings/list?tab=sales', h)).json()).rows)).toBeTruthy();
});

test('the page: PH opens it from home and every tab renders', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'ph_team');
  await page.goto('/ph');
  await page.getByRole('button', { name: /Pre-sell Listings/ }).click();
  await expect(page).toHaveURL(/\/ph\/presell-listings/);
  await expect(page.getByLabel('UPC or SKU')).toBeVisible();
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  await expect(page.getByLabel('Search pre-sell stock')).toBeVisible();
  await page.getByRole('button', { name: 'Listings', exact: true }).click();
  await expect(page.getByLabel('Search listings')).toBeVisible();
  await page.getByRole('button', { name: 'Sales', exact: true }).click();
  await expect(page.getByText(/No pre-sell sales yet|Sold/).first()).toBeVisible();
});

// 2026-12-12 on prod: one batch (CT8012-900 size 7 × 9) reached the server TWICE, 13 s apart,
// and both ran — 9 pairs that don't exist were added and listed live on both platforms. Each
// batch now carries its own id; an id seen before adds nothing. Both repeats below are answered
// from our own table, before any stock row or marketplace is touched (the SKU is not a real one
// either, so nothing could be listed even if the guard were gone).
test('a create call that arrives twice runs once: the repeat adds nothing', async ({ request }) => {
  const pg = (await import('pg')).default;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const stamp = `${Date.now()}`.slice(-8);
  const SKU = `E2E-DUP-${stamp}`;
  const body = (callId) => ({ activate: false, callId, items: [line({ sku: SKU, size: '9', qty: 9 })] });
  try {
    // The first copy is still listing → the repeat is refused, and says why.
    await pool.query(`INSERT INTO presell_create_calls (call_id, created_by) VALUES ($1, 'E2E')`, [`dup-run-${stamp}`]);
    const running = await create(request, 'ph_team', body(`dup-run-${stamp}`));
    expect(running.status()).toBe(409);
    expect(await running.json()).toMatchObject({ ok: false, code: 'duplicate_call' });
    // The first copy has answered → the repeat gets that same answer, marked as a repeat.
    const first = { ok: true, lines: [{ sku: SKU, size: '9', stockId: 1 }], created: 18, failed: 0, warnings: [] };
    await pool.query(`INSERT INTO presell_create_calls (call_id, created_by, finished_at, result) VALUES ($1, 'E2E', now(), $2::jsonb)`, [`dup-done-${stamp}`, JSON.stringify(first)]);
    const done = await create(request, 'ph_team', body(`dup-done-${stamp}`));
    expect(done.status()).toBe(200);
    expect(await done.json()).toEqual({ ...first, duplicate: true });
    // Neither repeat added a pair.
    expect((await pool.query('SELECT count(*)::int n FROM presell_stock WHERE sku = $1', [SKU])).rows[0].n).toBe(0);
    // The claim itself: the first taker wins, exactly once.
    const { claimPresellCreateCall, finishPresellCreateCall, releasePresellCreateCall } = await import('../api/_lib/db.js');
    const id = `dup-claim-${stamp}`;
    expect(await claimPresellCreateCall(id, 'E2E')).toEqual({ first: true });
    expect(await claimPresellCreateCall(id, 'E2E')).toEqual({ first: false, finished: false, result: null });
    await finishPresellCreateCall(id, { ok: true, created: 2 });
    expect(await claimPresellCreateCall(id, 'E2E')).toEqual({ first: false, finished: true, result: { ok: true, created: 2 } });
    await releasePresellCreateCall(id);            // a finished call is never released
    expect((await claimPresellCreateCall(id, 'E2E')).first).toBe(false);
    const free = `dup-free-${stamp}`;
    await claimPresellCreateCall(free, 'E2E');
    await releasePresellCreateCall(free);          // refused before it did anything → free again
    expect(await claimPresellCreateCall(free, 'E2E')).toEqual({ first: true });
  } finally {
    await pool.query(`DELETE FROM presell_create_calls WHERE call_id LIKE $1`, [`dup-%-${stamp}`]);
    await pool.query('DELETE FROM presell_stock WHERE sku = $1', [SKU]);
    await pool.end();
  }
});
