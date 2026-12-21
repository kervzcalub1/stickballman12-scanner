// Pre-sell Listings on the SUPPLIER side (docs/context/presell-listings.md → "Supplier side").
// A supplier an ADMIN gave "Pre-sell Listings" lists their own pairs, and sees only the
// SKU + size rows that are theirs (presell_stock_owners). This suite never reaches a
// marketplace: rows are seeded in our own tables, and every call it makes either only reads
// them, is refused before a marketplace call, or (Pairs… raise, ✎ details) never makes one.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken, hashPassword } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';

loadEnv();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const stamp = `${Date.now()}`.slice(-8);
const SKU = `E2E-PSS-${stamp}`;
const people = {};
const po = {};
const stock = {};
const listing = {};
const tok = (u) => ({ Authorization: `Bearer ${signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role })}` });
const ADMIN = { Authorization: `Bearer ${signToken({ uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' })}` };
const WH = { Authorization: `Bearer ${signToken({ uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' })}` };
const get = (request, who, qs) => request.get(`/api/presell-listings/list?${qs}`, { headers: who });
const act = (request, who, data) => request.post('/api/presell-listings/action', { headers: who, data });
const create = (request, who, data) => request.post('/api/presell-listings/create', { headers: who, data });
const line = (size, over = {}) => ({ sku: SKU, size, qty: 1, alias: { price: 170 }, ...over });
const qtyOf = async (id) => Number((await db.query('SELECT qty FROM presell_stock WHERE id = $1', [id])).rows[0]?.qty);

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  await db.connect();
  for (const [k, u] of Object.entries({
    joey: { name: `E2E PSS Joey ${stamp}`, role: 'supplier', privileges: ['presell_listings'] },
    other: { name: `E2E PSS Other ${stamp}`, role: 'supplier', privileges: ['presell_listings'] },
    plain: { name: `E2E PSS Plain ${stamp}`, role: 'supplier', privileges: [] },
    manager: { name: `E2E PSS Manager ${stamp}`, role: 'ph_team', privileges: ['manage_access'] },
  })) {
    const username = `e2e_pss_${k}_${stamp}`;
    const { rows } = await db.query(`INSERT INTO users (name, username, pass_hash, role, status, privileges) VALUES ($1,$2,$3,$4,'approved',$5) RETURNING id`,
      [u.name, username, hashPassword('e2e-not-used'), u.role, u.privileges]);
    people[k] = { ...u, username, uid: Number(rows[0].id) };
  }
  for (const k of ['joey', 'other']) {
    po[k] = Number((await db.query(`INSERT INTO purchase_orders (po_code, supplier_name, supplier_user_id, status) VALUES ($1,$2,$3,'draft') RETURNING id`,
      [`PO-E2EPSS-${k}-${stamp}`, people[k].name, people[k].uid])).rows[0].id);
  }
  // Size 9 = Joey's row · size 10 = the team's (no owner) · size 11 = the other supplier's.
  for (const [k, size, owner] of [['joey', '9', 'joey'], ['team', '10', null], ['other', '11', 'other']]) {
    stock[k] = Number((await db.query(`INSERT INTO presell_stock (sku, size, name, qty, sold, created_by, shelf_price, unit_cost, supplier)
      VALUES ($1,$2,'E2E PSS Shoe',3,1,'E2E',100,100,$3) RETURNING id`, [SKU, size, `secret-${k}`])).rows[0].id);
    if (owner) await db.query('INSERT INTO presell_stock_owners (stock_id, user_id) VALUES ($1,$2)', [stock[k], people[owner].uid]);
    listing[k] = Number((await db.query(`INSERT INTO presell_listings (stock_id, platform, external_id, price_cents, status, raw, created_by)
      VALUES ($1,'alias',$2,17000,'off','{"secret":"raw"}','E2E') RETURNING id`, [stock[k], `e2e-pss-${k}-${stamp}`])).rows[0].id);
    await db.query(`INSERT INTO presell_sales (stock_id, listing_id, platform, order_id, price_cents, payout_cents, sold_at, raw)
      VALUES ($1,$2,'alias',$3,17000,15000,now(),'{"secret":"raw"}')`, [stock[k], listing[k], `E2E-PSS-${k}-${stamp}`]);
  }
  await db.query(`INSERT INTO presell_entries (kind, lines, created_by, created_by_user_id) VALUES
    ('new', $1::jsonb, $2, $3), ('new', $4::jsonb, 'E2E team', NULL)`,
  [JSON.stringify([{ stock_id: stock.joey, sku: SKU, size: '9', qty: 3, alias: { price_cents: 17000, created: 3, failed: 0 } }]), people.joey.name, people.joey.uid,
    JSON.stringify([{ stock_id: stock.team, sku: SKU, size: '10', qty: 3, alias: { price_cents: 17000, created: 3, failed: 0 } }])]);
});

test.afterAll(async () => {
  await db.query(`DELETE FROM presell_entries WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(lines) x WHERE x->>'sku' = $1)`, [SKU]);
  await db.query('DELETE FROM presell_sales WHERE order_id LIKE $1', [`E2E-PSS-%-${stamp}`]);
  await db.query('DELETE FROM presell_stock WHERE sku = $1', [SKU]);
  await db.query('DELETE FROM purchase_orders WHERE id = ANY($1)', [Object.values(po)]);
  await db.query('DELETE FROM users WHERE id = ANY($1)', [Object.values(people).map((p) => p.uid)]);
  await db.end();
});

test('without the privilege a supplier gets nothing; with it, still none of the team-only parts', async ({ request }) => {
  const plain = tok(people.plain);
  expect((await get(request, plain, 'tab=stock')).status()).toBe(403);
  expect((await create(request, plain, { activate: false, items: [line('12')] })).status()).toBe(403);
  expect((await act(request, plain, { stockId: stock.joey, action: 'qty', qty: 5 })).status()).toBe(403);
  expect((await request.post('/api/presell-listings/prices', { headers: plain, data: { platform: 'alias', sku: SKU, sizes: ['9'] } })).status()).toBe(403);
  const joey = tok(people.joey);
  expect((await request.get('/api/presell-listings/compete', { headers: joey })).status()).toBe(403);
  expect((await request.post('/api/presell-listings/compete', { headers: joey, data: { action: 'master', on: true } })).status()).toBe(403);
  expect((await request.get('/api/presell-listings/fulfill', { headers: joey })).status()).toBe(403);
  expect((await request.post('/api/presell-listings/labels', { headers: joey, data: { platform: 'alias', ids: [1] } })).status()).toBe(403);
  expect((await request.get('/api/presell-listings/settings', { headers: joey })).status()).toBe(403);
  expect((await get(request, joey, `tab=boxgrid&po=${po.joey}&sku=${SKU}`)).status()).toBe(403);
  for (const action of ['boxContents', 'boxUnknown', 'makePo']) expect((await act(request, joey, { action, stockIds: [stock.joey] })).status()).toBe(403);
});

test('a supplier reads only their own rows — stock, listings, counts, sales, history, orders', async ({ request }) => {
  const joey = tok(people.joey);
  const st = (await (await get(request, joey, `tab=stock&q=${SKU}`)).json()).rows;
  expect(st.map((r) => Number(r.id))).toEqual([stock.joey]);
  const all = (await (await get(request, joey, 'tab=stock')).json()).rows;
  expect(all.every((r) => Number(r.id) !== stock.team && Number(r.id) !== stock.other)).toBeTruthy();
  const li = await (await get(request, joey, `tab=listings&q=${SKU}`)).json();
  expect(li.rows.map((r) => Number(r.id))).toEqual([listing.joey]);
  expect(li.rows[0].raw).toBeUndefined();
  expect(li.counts.all).toBe(1);   // the tab counts are theirs too, not the company's
  // Asking for another row's listings by id gives nothing.
  expect((await (await get(request, joey, `tab=listings&stock=${stock.team}`)).json()).rows).toEqual([]);
  const sales = (await (await get(request, joey, `tab=sales&sku=${SKU}`)).json()).rows;
  expect(sales.map((r) => r.order_id)).toEqual([`E2E-PSS-joey-${stamp}`]);
  expect(sales[0].raw).toBeUndefined();
  const hist = (await (await get(request, joey, `tab=history&sku=${SKU}`)).json()).rows;
  expect(hist).toHaveLength(1);
  expect(JSON.stringify(hist)).not.toContain('E2E team');
  const pos = (await (await get(request, joey, 'tab=pos')).json()).pos;
  expect(pos.map((p) => Number(p.id))).toEqual([po.joey]);
  // The team still sees everything, and whose a supplier's row is.
  const team = (await (await get(request, WH, `tab=stock&q=${SKU}`)).json()).rows;
  expect(team).toHaveLength(3);
  expect(team.find((r) => Number(r.id) === stock.joey).owner_name).toBe(people.joey.name);
  expect(team.find((r) => Number(r.id) === stock.team).owner_name).toBeNull();
});

test('a supplier cannot touch a row that is not theirs, nor use an order that is not theirs', async ({ request }) => {
  const joey = tok(people.joey);
  for (const id of [stock.team, stock.other]) {
    expect((await act(request, joey, { stockId: id, action: 'qty', qty: 9 })).status()).toBe(403);
    expect((await act(request, joey, { stockId: id, action: 'list', platform: 'alias', price: 100, activate: true })).status()).toBe(403);
    expect(await qtyOf(id)).toBe(3);
  }
  // Another party's listing reads as "not there" for every action.
  for (const action of ['activate', 'deactivate', 'delete', 'refresh', 'update']) {
    expect((await act(request, joey, { listingId: listing.team, action, price: 50 })).status()).toBe(404);
    expect((await act(request, joey, { listingId: listing.other, action, price: 50 })).status()).toBe(404);
  }
  // One foreign row in the batch refuses the whole call — their own row is not changed either.
  const mixed = await act(request, joey, { action: 'details', stockIds: [stock.joey, stock.team], transitNote: 'hacked', inTransit: true });
  expect(mixed.status()).toBe(403);
  expect((await db.query('SELECT in_transit FROM presell_stock WHERE id = $1', [stock.joey])).rows[0].in_transit).toBe(false);
  // Someone else's purchase order: refused on ✎ details (single + split) and on List new.
  expect((await act(request, joey, { action: 'details', stockIds: [stock.joey], poId: po.other })).status()).toBe(403);
  expect((await act(request, joey, { action: 'details', stockIds: [stock.joey], poSplit: { [stock.joey]: [{ poId: po.other, qty: 1 }] } })).status()).toBe(403);
  expect((await create(request, joey, { activate: false, poId: po.other, items: [line('12')] })).status()).toBe(403);
  // Moving one of their Alias pairs onto a size the team holds is refused before Alias is called.
  const move = await act(request, joey, { listingId: listing.joey, action: 'update', size: '10' });
  expect(move.status()).toBe(409);
  expect((await move.json()).code).toBe('not_yours');
});

test('List new: a size already in our pre-sell stock refuses the WHOLE run, and adds nothing', async ({ request }) => {
  const joey = tok(people.joey);
  // Size 10 is the team's, 11 another supplier's; 12 is new — nothing of the run may land.
  const r = await create(request, joey, { activate: false, items: [line('12'), line('10'), line('11')] });
  expect(r.status()).toBe(409);
  const j = await r.json();
  expect(j.code).toBe('not_yours');
  expect(j.taken).toEqual([`${SKU} size 10`, `${SKU} size 11`]);
  expect(j.error).not.toContain(people.other.name);   // never says whose it is
  expect((await db.query('SELECT 1 FROM presell_stock WHERE sku = $1 AND size = $2', [SKU, '12'])).rowCount).toBe(0);
  expect(await qtyOf(stock.team)).toBe(3);
  expect(await qtyOf(stock.other)).toBe(3);
});

test('on their own row: more pairs and the shipment details go through, under their own name', async ({ request }) => {
  const joey = tok(people.joey);
  const more = await act(request, joey, { stockId: stock.joey, action: 'qty', qty: 4 });
  expect(more.status()).toBe(200);
  expect(await qtyOf(stock.joey)).toBe(4);
  // The raise is in THEIR history, by account — not only by name.
  const e = (await db.query(`SELECT created_by_user_id FROM presell_entries WHERE kind = 'pairs' AND lines->0->>'stock_id' = $1`, [String(stock.joey)])).rows;
  expect(e.map((x) => Number(x.created_by_user_id))).toEqual([people.joey.uid]);
  // A supplier name typed in the request is ignored: the row carries the account's name.
  const d = await act(request, joey, { action: 'details', stockIds: [stock.joey], supplier: 'Somebody Else', poId: po.joey, trackingNumbers: '1Z999AA10123456784' });
  expect(d.status()).toBe(200);
  const row = (await db.query('SELECT supplier, po_id, tracking_numbers FROM presell_stock WHERE id = $1', [stock.joey])).rows[0];
  expect(row.supplier).toBe(people.joey.name);
  expect(Number(row.po_id)).toBe(po.joey);
  expect(row.tracking_numbers).toEqual(['1Z999AA10123456784']);
});

test('only a real admin grants or removes it; unticking stops the supplier at once', async ({ request }) => {
  const review = (who, userId, privileges) => request.post('/api/admin/review', { headers: who, data: { userId, decision: 'privileges', privileges } });
  // A "Manage user access" holder can neither grant nor remove it.
  expect((await review(tok(people.manager), people.plain.uid, ['presell_listings'])).status()).toBe(403);
  expect((await review(tok(people.manager), people.joey.uid, [])).status()).toBe(403);
  // An admin grants it — and a supplier still keeps none of the staff duties.
  const g = await review(ADMIN, people.plain.uid, ['presell_listings', 'approve_buying']);
  expect(g.status()).toBe(200);
  expect((await g.json()).user.privileges).toEqual(['presell_listings']);
  expect((await get(request, tok(people.plain), 'tab=stock')).status()).toBe(200);
  expect((await (await get(request, tok(people.plain), 'tab=stock')).json()).rows).toEqual([]);
  // Removed → the very next call is refused (read from the database, not the token).
  expect((await review(ADMIN, people.plain.uid, [])).status()).toBe(200);
  expect((await get(request, tok(people.plain), 'tab=stock')).status()).toBe(403);
});

test('the supplier page: a card on their home, their tabs only, their rows only', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  const u = people.joey;
  await page.addInitScript(([t, json]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', json); },
    [signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role }), JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: u.privileges })]);
  await page.goto('/');
  await page.getByRole('button', { name: /Pre-sell Listings/ }).click();
  await expect(page).toHaveURL(/\/presell-listings/);
  await expect(page.getByTestId('presell-supplier-note')).toBeVisible();
  await expect(page.getByRole('button', { name: 'List new', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Compete/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Fulfill/ })).toHaveCount(0);
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveCount(0);   // their name is not theirs to type
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  await page.getByLabel('Search pre-sell stock').fill(SKU);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr').first()).toContainText(SKU);
  await expect(page.getByRole('button', { name: /Boxes/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sales', exact: true }).click();
  await expect(page.getByText(`E2E-PSS-joey-${stamp}`)).toBeVisible();
  await expect(page.getByText(/Also alert regular/)).toHaveCount(0);
  // A typed link to a team-only tab lands on List new.
  await page.goto('/presell-listings?tab=compete');
  await expect(page.getByLabel('UPC or SKU')).toBeVisible();
});

test('a supplier without the privilege has no card, and a typed link goes home', async ({ page }) => {
  const u = people.other;
  await page.addInitScript(([t, json]) => { sessionStorage.setItem('sb_session_token', t); sessionStorage.setItem('sb_user', json); },
    [signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role }), JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: [] })]);
  await page.goto('/presell-listings');
  await expect(page.getByRole('button', { name: /Purchase Orders/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Pre-sell Listings/ })).toHaveCount(0);
});

test('the team sees whose row a supplier’s size is', async ({ page }) => {
  const { loginAs } = await import('./helpers/auth.js');
  await loginAs(page, 'warehouse');
  await page.goto(`/presell-listings?tab=stock&q=${SKU}`);
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.getByTestId('presell-owner-chip')).toHaveCount(2);
  await expect(page.getByTestId('presell-owner-chip').first()).toContainText('(supplier)');
});

test('QA pins: odd tokens, odd id shapes and a sold-out size never get past the guard', async ({ request }) => {
  const joey = tok(people.joey);
  // A supplier token whose uid is not a number can't hold the privilege, nor can a junk-suffixed one.
  expect((await get(request, { Authorization: `Bearer ${signToken({ uid: 'e2e-sup', username: 'x', name: 'x', role: 'supplier' })}` }, 'tab=stock')).status()).toBe(403);
  expect((await get(request, { Authorization: `Bearer ${signToken({ uid: `${people.joey.uid}abc`, username: 'x', name: 'x', role: 'supplier' })}` }, 'tab=stock')).status()).toBe(403);
  // Id shapes: strings, duplicates, arrays, poSplit as an array, an order given as a string.
  expect((await act(request, joey, { action: 'details', stockIds: [stock.joey, stock.joey, String(stock.team)], transitNote: 'x' })).status()).toBe(403);
  expect((await act(request, joey, { stockId: [stock.team], action: 'qty', qty: 9 })).status()).toBe(403);
  expect((await act(request, joey, { action: 'details', stockIds: [stock.joey], poSplit: [[{ poId: po.other, qty: 1 }]] })).status()).toBe(403);
  expect((await act(request, joey, { action: 'details', stockIds: [stock.joey], poId: String(po.other) })).status()).toBe(403);
  // A listing id with a stock id: the stock branch wins and checks the stock row.
  expect((await act(request, joey, { stockId: stock.team, listingId: listing.joey, action: 'qty', qty: 9 })).status()).toBe(403);
  // A supplier's raise to the team's size never lands, and the announce for a team row posts nothing.
  const an = await request.post('/api/presell-listings/announce', { headers: joey, data: { stockIds: [stock.team, stock.other], since: new Date(Date.now() - 60_000).toISOString() } });
  expect((await an.json()).sent).toBe(false);
  // EST: a row first listed 22:30 EST on the 21st (03:30 UTC on the 22nd) is the 21st.
  await db.query('UPDATE presell_stock SET created_at = $2 WHERE id = $1', [stock.joey, '2026-12-22T03:30:00Z']);
  const d = async (day) => (await (await get(request, joey, `tab=stock&q=${SKU}&from=${day}&to=${day}`)).json()).rows.length;
  expect([await d('2026-12-21'), await d('2026-12-22')]).toEqual([1, 0]);
});

// Review round (QA + security test + Codex, 2026-12-22).
test('review pins: rejected account, role change, call ids, received counts, caps, take over', async ({ request }) => {
  const joey = tok(people.joey);
  // The warehouse's received counts are not a supplier's to read (hideReceivedUnits' rule).
  const mine = (await (await get(request, joey, `tab=stock&q=${SKU}`)).json()).rows[0];
  for (const k of ['po_received', 'po_batches', 'po_landed', 'at_risk', 'arrived_any', 'created_by', 'updated_by', 'ph_alias_n']) expect(mine[k]).toBeUndefined();
  expect(mine.po_links.every((l) => l.received === undefined && l.batches === undefined)).toBeTruthy();
  // A purchase order id that isn't a whole number is a 400, on both paths.
  expect((await act(request, joey, { action: 'details', stockIds: [stock.joey], poId: 314.5 })).status()).toBe(400);
  expect((await create(request, joey, { activate: false, poId: 314.5, items: [line('12')] })).status()).toBe(400);
  // One size holds at most 200 pairs from a supplier's page.
  expect((await act(request, joey, { stockId: stock.joey, action: 'qty', qty: 201 })).status()).toBe(400);
  // A call id is the account's own: the team's stored answer under the same text is never handed over.
  await db.query(`INSERT INTO presell_create_calls (call_id, created_by, finished_at, result) VALUES ($1, 'E2E', now(), '{"ok":true,"secret":"TEAM"}')`, [`pss-${stamp}`]);
  const rep = await create(request, joey, { activate: false, callId: `pss-${stamp}`, items: [line('10')] });
  expect(rep.status()).toBe(409);
  expect(JSON.stringify(await rep.json())).not.toContain('TEAM');
  await db.query('DELETE FROM presell_create_calls WHERE call_id LIKE $1', [`%pss-${stamp}`]);
  // A rejected account's token stops working at once.
  await db.query(`UPDATE users SET status = 'rejected' WHERE id = $1`, [people.other.uid]);
  expect((await get(request, tok(people.other), 'tab=stock')).status()).toBe(403);
  await db.query(`UPDATE users SET status = 'approved' WHERE id = $1`, [people.other.uid]);
  expect((await get(request, tok(people.other), 'tab=stock')).status()).toBe(200);
  // A role change drops the privilege, so a "Manage user access" holder can't carry it onto a supplier.
  const role = (who, userId, r) => request.post('/api/admin/review', { headers: who, data: { userId, decision: 'role', role: r } });
  expect((await role(ADMIN, people.other.uid, 'warehouse')).status()).toBe(200);
  expect((await role(tok(people.manager), people.other.uid, 'supplier')).status()).toBe(200);
  expect((await db.query('SELECT privileges FROM users WHERE id = $1', [people.other.uid])).rows[0].privileges).toEqual([]);
  expect((await get(request, tok(people.other), 'tab=stock')).status()).toBe(403);
  // …and a staff account can't hold it at all.
  const g = await request.post('/api/admin/review', { headers: ADMIN, data: { userId: people.manager.uid, decision: 'privileges', privileges: ['manage_access', 'presell_listings'] } });
  expect((await g.json()).user.privileges).toEqual(['manage_access']);
  // The team takes a row back: PH or admin only, and the supplier no longer sees it.
  expect((await act(request, joey, { action: 'takeOver', stockIds: [stock.joey] })).status()).toBe(403);
  expect((await act(request, WH, { action: 'takeOver', stockIds: [stock.joey] })).status()).toBe(403);
  expect((await act(request, ADMIN, { action: 'takeOver', stockIds: [stock.joey] })).status()).toBe(200);
  expect((await (await get(request, joey, `tab=stock&q=${SKU}`)).json()).rows).toEqual([]);
  expect((await act(request, joey, { stockId: stock.joey, action: 'qty', qty: 5 })).status()).toBe(403);
});
