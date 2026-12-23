// Low Stock gallery (docs/context/restock.md → "Low Stock gallery for suppliers"): the Restock
// list's low / sold-out good sellers as photo cards for SUPPLIERS.
//
// What has to hold:
//   · a supplier switched on (`see_restock`) sees a home card and /low-stock; cards are the
//     good, not-covered sold_out / low / sizes_out shoes, the most sold in the chosen window first
//     (30 days by default); a window the server cannot answer is disabled, and asking for it
//     in the URL falls back and says so;
//   · a supplier WITHOUT it: no card, /low-stock lands on home, the API answers 403;
//   · a supplier's answer holds no stock / sales / cost number (exactly the allowed card keys),
//     and a supplier cannot POST (read the sales again);
//   · staff see the same cards on /restock?tab=gallery, plus the "Read the sales again" button
//     (never pressed here: it reads live Shopify);
//   · an admin can grant "Low Stock gallery" to a supplier on Check Access.
// restock_rows / restock_sold_windows are shared tables: what is there is saved and put back.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken, hashPassword } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { styleKey } from '../src/lib/restock.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const tok = (u) => ({ Authorization: `Bearer ${signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role })}` });
const ADMIN = { Authorization: `Bearer ${signToken({ uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' })}` };
const WH = { Authorization: `Bearer ${signToken({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' })}` };
const people = {};

// Style codes: no hyphen, so a typed search and the style key are the same thing.
const A = `E2EGALA${stamp}`;      // sold out · 30d 50 · 7d 1
const G1 = `E2EGALG${stamp}1`;     // low, goes by two codes: 15 + 20 = 35 in 30d · 0 in 7d
const G2 = `E2EGALG${stamp}2`;
const B = `E2EGALB${stamp}`;      // low · 30d 30 · 7d 20
const C = `E2EGALC${stamp}`;      // sizes_out · 30d 10 · 7d 5
const COVERED = `E2EGALD${stamp}`;
const NOTGOOD = `E2EGALE${stamp}`;
const OK = `E2EGALF${stamp}`;
const NAME = { [A]: 'E2EGAL Alpha Runner', [G1]: 'E2EGAL Gamma Dunk', [B]: 'E2EGAL Beta Court', [C]: 'E2EGAL Cora Slide' };
const sz = (size, out, suggest) => ({ size, out, suggest, stock: 0, sold: 3 });
const win = (d7, d15, d30, d60, d90) => ({ d7, d15, d30, d60, d90 });

let saved;       // what the shared tables held before
const NOTE_AT = '2026-12-20T15:00:00.000Z';

async function seed({ whole = [30, 15, 7], windowDays = 30, windowsNote = undefined } = {}) {
  await pool.query('DELETE FROM restock_rows');
  const row = (style, o) => pool.query(
    `INSERT INTO restock_rows (style, name, image, sold, stock, state, good, covered, suggest, on_shopify, sizes, codes, computed_at, gen)
     VALUES ($1,$2,'/logo.png',$3,0,$4,$5,$6,$7,true,$8::jsonb,$9,$10,NULL)`,
    [style, o.name ?? NAME[style] ?? `E2EGAL ${style}`, o.sold ?? 20, o.state, o.good ?? true, o.covered ?? false, o.suggest ?? 5, JSON.stringify(o.sizes ?? []), o.codes ?? null, NOTE_AT]);
  await row(A, { state: 'sold_out', sold: 50, sizes: [sz('9', true, 0), sz('10', false, 3), sz('11', false, 0)] });
  await row(G1, { state: 'low', sold: 15, codes: `${G1}/${G2}`, sizes: [sz('8', false, 2)] });
  await row(B, { state: 'low', sold: 30, sizes: [sz('7', false, 4), sz('12', false, 0)] });
  await row(C, { state: 'sizes_out', sold: 10, sizes: [sz('13', true, 0)] });
  await row(COVERED, { state: 'sold_out', covered: true, sold: 99 });
  await row(NOTGOOD, { state: 'sold_out', good: false, sold: 98 });
  await row(OK, { state: 'ok', sold: 97 });
  await pool.query(`INSERT INTO app_settings (key, value) VALUES ('restock_snapshot', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify({ at: NOTE_AT, windowDays, minSold: 10, lowDays: 7, shoes: 7 })]);
  await pool.query('DELETE FROM restock_sold_windows');
  const w = (code, v) => pool.query(`INSERT INTO restock_sold_windows (key, d7, d15, d30, d60, d90) VALUES ($1,$2,$3,$4,$5,$6)`, [styleKey(code), v.d7, v.d15, v.d30, v.d60, v.d90]);
  await w(A, win(1, 20, 50, 70, 90)); await w(G1, win(0, 5, 15, 25, 30)); await w(G2, win(0, 8, 20, 30, 40));
  await w(B, win(20, 25, 30, 31, 32)); await w(C, win(5, 8, 10, 12, 14));
  if (windowsNote === null) await pool.query(`DELETE FROM app_settings WHERE key = 'restock_windows_note'`);
  else {
    const v = windowsNote === undefined ? JSON.stringify({ at: NOTE_AT, whole }) : windowsNote;
    await pool.query(`INSERT INTO app_settings (key, value) VALUES ('restock_windows_note', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [v]);
  }
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  saved = {
    rows: await q('SELECT * FROM restock_rows'),
    windows: await q('SELECT * FROM restock_sold_windows'),
    settings: await q(`SELECT key, value FROM app_settings WHERE key IN ('restock_snapshot', 'restock_windows_note')`),
  };
  for (const [k, u] of Object.entries({
    on: { username: `e2e_gal_on_${stamp}`, name: `E2E GAL On ${stamp}`, role: 'supplier', privileges: ['see_restock'] },
    off: { username: `e2e_gal_off_${stamp}`, name: `E2E GAL Off ${stamp}`, role: 'supplier', privileges: [] },
    grant: { username: `e2e_gal_grant_${stamp}`, name: `E2E GAL Grant ${stamp}`, role: 'supplier', privileges: [] },
  })) {
    const { rows } = await pool.query(`INSERT INTO users (name, username, pass_hash, role, status, privileges) VALUES ($1,$2,$3,$4,'approved',$5) RETURNING id`,
      [u.name, u.username, hashPassword('e2e-not-used'), u.role, u.privileges]);
    people[k] = { ...u, uid: Number(rows[0].id) };
  }
  await seed();
});

test.afterAll(async () => {
  try {
    await pool.query('DELETE FROM restock_rows');
    if (saved.rows.length) await pool.query('INSERT INTO restock_rows SELECT * FROM jsonb_populate_recordset(NULL::restock_rows, $1::jsonb)', [JSON.stringify(saved.rows)]);
    await pool.query('DELETE FROM restock_sold_windows');
    if (saved.windows.length) await pool.query('INSERT INTO restock_sold_windows SELECT * FROM jsonb_populate_recordset(NULL::restock_sold_windows, $1::jsonb)', [JSON.stringify(saved.windows)]);
    await pool.query(`DELETE FROM app_settings WHERE key IN ('restock_snapshot', 'restock_windows_note')`);
    for (const s of saved.settings) await pool.query('INSERT INTO app_settings (key, value) VALUES ($1, $2)', [s.key, s.value]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [Object.values(people).map((p) => p.uid)]);
  } finally { await pool.end(); }
});

const asSupplier = async (page, u) => {
  await page.addInitScript(([t, json]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', json); },
    [signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role }), JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: u.privileges })]);
};
const order = async (page) => page.getByTestId('lsg-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-style')));
const get = (request, who, days) => request.get(`/api/restock/gallery${days == null ? '' : `?days=${days}`}`, { headers: who });

test('(a) a supplier with the privilege: home card, cards in 30-day order, 7 days reorders', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await asSupplier(page, people.on);
  await page.goto('/');
  await page.getByRole('button', { name: /Low Stock/ }).click();
  await expect(page).toHaveURL(/\/low-stock/);
  await expect(page.getByTestId('lsg-grid')).toBeVisible();
  // Covered, not-good and ok shoes are not shown; a shoe with two codes sums both (35).
  expect(await order(page)).toEqual([A, G1, B, C]);
  const first = page.getByTestId('lsg-card').first();
  await expect(first.getByTestId('lsg-sku')).toHaveText(A);
  await expect(first).toContainText('E2EGAL Alpha Runner');
  await expect(first.locator('img')).toHaveAttribute('src', '/logo.png');
  await expect(first).toContainText('Sold out');
  await expect(first).toContainText('Sizes we need: 9, 10');       // out, or suggest > 0; size 11 is neither
  await expect(page.getByTestId('lsg-count')).toContainText('4 shoes');
  await expect(page.getByTestId('lsg-fallback')).toHaveCount(0);
  await expect(page.getByTestId('lsg-days-30')).toHaveAttribute('aria-pressed', 'true');
  // 90 and 60 are not saved: disabled. 15 and 7 are.
  await expect(page.getByTestId('lsg-days-90')).toBeDisabled();
  await expect(page.getByTestId('lsg-days-60')).toBeDisabled();
  await expect(page.getByTestId('lsg-days-15')).toBeEnabled();
  // A supplier is never offered the button that reads Shopify.
  await expect(page.getByTestId('lsg-refresh')).toHaveCount(0);

  await page.getByTestId('lsg-days-7').click();
  await expect(page.getByTestId('lsg-days-7')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => order(page)).toEqual([B, C, A, G1]);
  await page.getByTestId('lsg-days-15').click();
  await expect.poll(() => order(page)).toEqual([B, A, G1, C]);            // 15d: B 25, A 20, G 13 (5+8), C 8
});

test('(a) an unavailable window typed in the URL falls back and says so', async ({ page }) => {
  await asSupplier(page, people.on);
  await page.goto('/low-stock?days=90');
  await expect(page.getByTestId('lsg-fallback')).toContainText('last 90 days are not saved yet');
  await expect(page.getByTestId('lsg-fallback')).toContainText('sorted by the last 30 days');
  expect(await order(page)).toEqual([A, G1, B, C]);
  await expect(page.getByTestId('lsg-days-90')).toBeDisabled();
  await expect(page.getByTestId('lsg-days-30')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lsg-fallback')).not.toContainText('Read the sales again');   // a supplier cannot press it
});

test('(a) search by name and by style code, the status filter, and the zoom', async ({ page }) => {
  await asSupplier(page, people.on);
  await page.goto('/low-stock');
  await expect(page.getByTestId('lsg-grid')).toBeVisible();
  const search = page.getByLabel('Search by the shoe’s name or style code');
  await search.fill('alpha');
  await expect.poll(() => order(page)).toEqual([A]);
  await search.fill(`galg${stamp}`);                                       // part of the code, lower case (a card carries ONE code, so only that one is searched)
  await expect.poll(() => order(page)).toEqual([G1]);
  await search.fill(B.toLowerCase());
  await expect.poll(() => order(page)).toEqual([B]);
  await search.fill('nothing like this zzz');
  await expect(page.getByTestId('lsg-empty')).toContainText('No low stock shoe matches');
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByTestId('lsg-card')).toHaveCount(4);

  await page.getByRole('button', { name: /^Low stock/ }).click();
  await expect.poll(() => order(page)).toEqual([G1, B]);
  await page.getByRole('button', { name: /^Sold out/ }).click();
  await expect.poll(() => order(page)).toEqual([A]);
  await page.getByRole('button', { name: /^Some sizes sold out/ }).click();
  await expect.poll(() => order(page)).toEqual([C]);
  await page.getByRole('button', { name: /^All/ }).click();
  await expect(page.getByTestId('lsg-card')).toHaveCount(4);

  // Tap the photo → zoom → Close.
  await expect(page.getByTestId('lsg-zoom')).toHaveCount(0);
  await page.getByTestId('lsg-card').first().locator('button.lsg-photo').click();
  const zoom = page.getByTestId('lsg-zoom');
  await expect(zoom).toBeVisible();
  await expect(zoom).toContainText('E2EGAL Alpha Runner');
  await expect(zoom).toContainText(A);
  await zoom.getByRole('button', { name: 'Close' }).click();
  await expect(zoom).toHaveCount(0);
  // Escape closes it too.
  await page.getByTestId('lsg-card').first().locator('button.lsg-photo').click();
  await expect(page.getByTestId('lsg-zoom')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('lsg-zoom')).toHaveCount(0);
});

test('(b) a supplier without the privilege: no card, /low-stock goes home, the API says 403', async ({ page, request }) => {
  await asSupplier(page, people.off);
  await page.goto('/low-stock');
  await expect(page.getByRole('button', { name: /Purchase Orders/ })).toBeVisible();   // the supplier home
  await expect(page.getByRole('button', { name: /Low Stock/ })).toHaveCount(0);
  await expect(page.getByTestId('lsg-grid')).toHaveCount(0);
  const r = await get(request, tok(people.off));
  expect(r.status()).toBe(403);
  expect((await r.json()).cards).toBeUndefined();
  expect((await request.post('/api/restock/gallery', { headers: tok(people.off), data: {} })).status()).toBe(403);
  expect((await request.get('/api/restock/gallery')).status()).toBe(401);
});

test('(c) the supplier’s answer holds exactly the allowed card keys and no numbers; a supplier cannot POST', async ({ request }) => {
  const r = await get(request, tok(people.on), 30);
  expect(r.status()).toBe(200);
  const body = await r.json();
  expect(body.canRefresh).toBe(false);
  expect(body.cards).toHaveLength(4);
  for (const c of body.cards) {
    expect(Object.keys(c).sort()).toEqual(['image', 'label', 'name', 'rank', 'sells', 'sizes', 'state', 'style']);
    expect(c.sells).toBe(true);
  }
  expect(body.cards.map((c) => c.rank)).toEqual([1, 2, 3, 4]);
  expect(Object.keys(body).sort()).toEqual(['asked', 'at', 'canRefresh', 'cards', 'counts', 'days', 'ok', 'salesAt', 'salesSaved', 'windows']);
  expect(Object.keys(body.counts).sort()).toEqual(['all', 'low', 'sizes_out', 'sold_out']);
  expect(body.counts).toEqual({ all: 4, sold_out: 1, low: 2, sizes_out: 1 });
  const text = JSON.stringify(body);
  for (const word of ['"sold"', '"stock"', '"cost"', '"incoming"', '"suggest"', '"presell"', '"approved"', '"days_left"', '"d30"', '"win"']) expect(text).not.toContain(word);
  // (counts.sold_out is how many CARDS are sold out, not a sales number; the card keys above are exact.)
  // The numbers drive the order only.
  expect((await get(request, tok(people.on), 7).then((x) => x.json())).cards.map((c) => c.style)).toEqual([B, C, A, G1]);
  // The supplier's POST would read live Shopify: refused before anything starts.
  const p = await request.post('/api/restock/gallery', { headers: tok(people.on), data: {} });
  expect(p.status()).toBe(403);
  expect((await p.json()).ok).toBe(false);
  // A method that is neither.
  expect((await request.delete('/api/restock/gallery', { headers: tok(people.on) })).status()).toBe(405);
  // Staff see the same cards with canRefresh.
  const staff = await (await get(request, WH, 30)).json();
  expect(staff.canRefresh).toBe(true);
  expect(staff.cards.map((c) => c.style)).toEqual([A, G1, B, C]);
});

test('(d) which windows are offered: the note plus the list’s own window, and a broken note is safe', async ({ request }) => {
  const sup = tok(people.on);
  const win = async (days) => (await (await get(request, sup, days)).json());
  // Note says 15 + 7 whole; the list's own window is 30.
  let b = await win(15);
  expect(b.windows).toEqual([30, 15, 7]);
  expect(b.days).toBe(15);
  // Ask 60 → not offered → falls back to the list's own (30), `asked` says what was asked.
  b = await win(60);
  expect([b.asked, b.days]).toEqual([60, 30]);
  // Garbage in ?days= is the default.
  b = await win('abc');
  expect([b.asked, b.days]).toEqual([30, 30]);

  // No note at all: only the list's own window, sorted by the list's own `sold` (A 50, B 30, G1 15, C 10).
  await seed({ windowsNote: null });
  b = await win(7);
  expect(b.windows).toEqual([30]);
  expect([b.asked, b.days]).toEqual([7, 30]);
  expect(b.cards.map((c) => c.style)).toEqual([A, B, G1, C]);
  expect(b.salesAt).toBe(NOTE_AT);

  // Own window is 60: it is offered without a note, and the row's `sold` is what orders it.
  await seed({ windowsNote: null, windowDays: 60 });
  b = await win(60);
  expect(b.windows).toEqual([60]);
  expect(b.days).toBe(60);

  // A note that is not JSON, or has a window we do not know (45) or a non-list, offers nothing extra.
  for (const bad of ['not json', JSON.stringify({ at: NOTE_AT, whole: [45, 'x', null] }), JSON.stringify({ at: NOTE_AT, whole: 'all' }), 'null']) {
    await seed({ windowsNote: bad });
    const r = await get(request, sup, 7);
    expect(r.status(), bad).toBe(200);
    expect((await r.json()).windows, bad).toEqual([30]);
  }
  // A note that lists 90 but the list's own window is 30: both are offered.
  await seed({ whole: [90, 30] });
  b = await win(90);
  expect(b.windows).toEqual([90, 30]);
  expect(b.days).toBe(90);
  expect(b.cards.map((c) => c.style)).toEqual([A, G1, B, C]);   // 90d: 90, 70(G 30+40), 32, 14
  await seed();
});

test('(d) the list is empty or missing: the page says so, never an error', async ({ page, request }) => {
  await pool.query('DELETE FROM restock_rows');
  await pool.query(`DELETE FROM app_settings WHERE key = 'restock_snapshot'`);
  const r = await get(request, tok(people.on));
  expect(r.status()).toBe(200);
  const body = await r.json();
  expect(body.cards).toEqual([]);
  expect(body.at).toBeNull();
  await asSupplier(page, people.on);
  await page.goto('/low-stock');
  await expect(page.getByTestId('lsg-empty')).toContainText('The shoe list is not ready yet. Please message your Stickballman12 contact.');
  await seed();
});

test('(e) staff: /restock?tab=gallery shows the same cards and the "Read the sales again" button', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'admin');
  await page.goto('/restock?tab=gallery');
  await expect(page.getByRole('tab', { name: /Gallery \(supplier view\)/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('lsg-grid')).toBeVisible();
  expect(await order(page)).toEqual([A, G1, B, C]);
  await expect(page.getByTestId('lsg-card').first().getByTestId('lsg-sku')).toHaveText(A);
  await expect(page.getByTestId('lsg-refresh')).toBeVisible();
  await expect(page.getByTestId('lsg-refresh')).toHaveText('Read the sales again');   // NOT clicked: it reads live Shopify
  await expect(page.getByTestId('lsg-updated')).toContainText('EST');
  // Unavailable window → the staff note offers the button.
  await page.goto('/restock?tab=gallery&days=60');
  await expect(page.getByTestId('lsg-fallback')).toContainText('Press “Read the sales again”');
  // The plain list tab is still there.
  await page.getByRole('tab', { name: 'Restock list' }).click();
  await expect(page.getByTestId('lsg-grid')).toHaveCount(0);
});

test('(f) Check Access offers "Low Stock gallery" for a supplier, and saving it works (and the supplier then sees the page)', async ({ page, request }) => {
  await loginAs(page, 'admin');
  await page.goto('/access');
  const row = page.locator('tr', { hasText: people.grant.username });
  const box = row.getByLabel('Low Stock gallery');
  await expect(box).toBeVisible();
  await expect(box).not.toBeChecked();
  await expect((await get(request, tok(people.grant))).status()).toBe(403);
  await box.check();
  await expect(box).toBeChecked();
  await expect.poll(async () => (await q('SELECT privileges FROM users WHERE id = $1', [people.grant.uid]))[0].privileges).toEqual(['see_restock']);
  expect((await get(request, tok(people.grant))).status()).toBe(200);        // read from the DB at once, not the token
  await box.uncheck();
  await expect.poll(async () => (await q('SELECT privileges FROM users WHERE id = $1', [people.grant.uid]))[0].privileges).toEqual([]);
  expect((await get(request, tok(people.grant))).status()).toBe(403);
  // Staff accounts are not offered it.
  const manager = (await request.post('/api/admin/review', { headers: ADMIN, data: { userId: people.grant.uid, decision: 'privileges', privileges: ['see_restock', 'approve_buying'] } }));
  expect(manager.status()).toBe(200);
  expect((await manager.json()).user.privileges).toEqual(['see_restock']);   // staff duties stripped, this one kept
});

test('(c) the catalogue’s plain stock photo wins over the list’s image; a non-https one is ignored', async ({ request }) => {
  const url = `https://example.invalid/e2e-gal-${stamp}.jpg`;
  try {
    await pool.query(`INSERT INTO products (sku, name, image_url) VALUES ($1, 'E2E GAL stock', $2), ($3, 'E2E GAL http', $4)`, [B, url, C, `http://example.invalid/e2e-gal-${stamp}.jpg`]);
    const cards = (await (await get(request, tok(people.on), 30)).json()).cards;
    const img = (s) => cards.find((c) => c.style === s).image;
    expect(img(B)).toBe(url);
    expect(img(C)).toBe('/logo.png');           // http:// is not taken; the list's own image stays
    expect(img(A)).toBe('/logo.png');           // no catalogue row at all
    for (const c of cards) expect(Object.keys(c).sort()).toEqual(['image', 'label', 'name', 'rank', 'sells', 'sizes', 'state', 'style']);
  } finally { await pool.query(`DELETE FROM products WHERE sku = ANY($1)`, [[B, C]]); }
});
