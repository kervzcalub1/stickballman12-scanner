// Move Shoe (docs/context/move-shoe.md) — pairs carried from one saved location to another.
// Pick where they go, scan each sticker; each scan is saved at once and taken back exactly.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990505-8${N}${n}`;
const SKU = `EMV${N}-001`;
const SHELF_M = `E2E-MV-M-${N}`; const SHELF_U = `E2E-MV-U-${N}`;
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const WH2 = { uid: 'e2e-wh2', username: `e2e_wh2_${N}`, name: 'E2E Second Mover', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const item = async (n) => (await q('SELECT * FROM items WHERE vin = $1', [V(n)]))[0];
const post = async (request, u, data) => { const r = await request.post('/api/move-shoe', { headers: auth(u), data }); return { status: r.status(), ...(await r.json()) }; };
let batchId; let boxBatchId; let shelfM; let shelfU;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E move shoe', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: boxBatchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('boxes', 'E2E move shoe boxes', 'committed', 'e2e', now()) RETURNING id`);
  [{ id: shelfM }] = await q(`INSERT INTO locations (code, site_key, warehouse, area, bay, shelf, label) VALUES ($1, 'manheim', 'Manheim (Main)', 'E2E', 'M9', 1, 'M9-01') RETURNING id`, [SHELF_M]);
  [{ id: shelfU }] = await q(`INSERT INTO locations (code, site_key, warehouse, area, bay, shelf, label) VALUES ($1, 'up_to_hill', 'Up to Hill', 'E2E', 'U9', 1, 'U9-01') RETURNING id`, [SHELF_U]);
  const mk = (n, size, status, x = {}) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, inbound_site, recount_site, location_id, location_code)
     VALUES ($1,$2,$3,$4,$5,$6,true,'manual','e2e',$7,$8,$9,$10)`,
    [V(n), x.batch ?? batchId, `E2E Move Shoe ${N}`, SKU, size, status, x.inbound ?? null, x.recount ?? null, x.shelf ?? null, x.code ?? null]);
  await mk(1, '9', 'in_stock', { inbound: 'manheim', shelf: shelfM, code: SHELF_M });      // received at Manheim, on a Manheim shelf
  await mk(2, '9.5', 'needs_shelf', { inbound: 'manheim', recount: 'kreadys_farm' });        // counted at Kready's Farm
  await mk(3, '10', 'sold', { inbound: 'manheim' });
  await mk(4, '10.5', 'missing', { inbound: 'manheim' });
  await mk(5, '11', 'needs_shelf');                                                          // no location on record at all
  await mk(6, '11.5', 'in_stock', { recount: 'manheim', shelf: shelfU, code: SHELF_U });     // counted at Manheim, shelf already at Up to Hill
  await mk(7, '12', 'needs_shelf', { inbound: 'manheim', batch: boxBatchId });               // an empty shoe box
  await mk(8, '13', 'pre_sold', { inbound: 'manheim' });                                     // any live status travels
});
test.afterAll(async () => {
  const ids = [batchId, boxBatchId];
  await q('DELETE FROM shoe_moves WHERE vin LIKE $1', [`SBM-990505-8${N}%`]);
  await q(`DELETE FROM scan_failures WHERE screen = 'move-shoe' AND (code LIKE $1 OR user_name LIKE 'E2E%')`, [`SBM-990505-8${N}%`]);
  await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = ANY($1))', [ids]);
  await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  await q('DELETE FROM locations WHERE id = ANY($1)', [[shelfM, shelfU]]);
  await pool.end();
});

test('the rules: what moves, what the move changes, and what is refused', async ({ request }) => {
  // Not for the PH team; a destination is required and must be a saved one.
  expect((await post(request, PH, { vin: V(1), site: 'up_to_hill' })).status).toBe(403);
  expect((await post(request, WH, { vin: V(1) })).needSite).toBe(true);
  expect((await post(request, WH, { vin: V(1), site: 'nowhere' })).needSite).toBe(true);
  expect((await post(request, WH, { vin: '195866123456', site: 'up_to_hill' })).notVin).toBe(true);
  expect((await post(request, WH, { vin: 'SBM-990505-0000000', site: 'up_to_hill' })).notFound).toBe(true);

  // 1: an In Stock pair with an old shelf on file → Up to Hill. ONLY the location changes:
  // shelving is retired, so the status and the old shelf on file are left exactly as they are.
  let r = await post(request, WH, { vin: V(1), site: 'up_to_hill' });
  expect(r.status).toBe(200);
  expect(r.from).toBe('manheim'); expect(r.shelfCleared).toBe(null);
  let it = await item(1);
  expect([it.inbound_site, it.recount_site, Number(it.location_id), it.location_code, it.status]).toEqual(['up_to_hill', null, Number(shelfM), SHELF_M, 'in_stock']);
  // …and scanning it again there is "already", with nothing written.
  r = await post(request, WH, { vin: V(1), site: 'up_to_hill' });
  expect(r.status).toBe(409); expect(r.already).toBe(true);
  expect(await q('SELECT count(*)::int AS n FROM shoe_moves WHERE vin = $1', [V(1)])).toEqual([{ n: 1 }]);

  // 2: a counted pair: the counted location is what decides where it is, so that is what moves.
  r = await post(request, WH, { vin: V(2), site: 'manheim' });
  expect(r.from).toBe('kreadys_farm');
  it = await item(2);
  expect([it.inbound_site, it.recount_site, it.status]).toEqual(['manheim', 'manheim', 'needs_shelf']);

  // 3, 4, 7: left the building / Probably Sold / an empty box are refused, with what to do.
  r = await post(request, WH, { vin: V(3), site: 'up_to_hill' }); expect(r.status).toBe(409); expect(r.error).toContain('Scan Out');
  r = await post(request, WH, { vin: V(4), site: 'up_to_hill' }); expect(r.status).toBe(409); expect(r.error).toContain('Probably Sold');
  r = await post(request, WH, { vin: V(7), site: 'up_to_hill' }); expect(r.status).toBe(409); expect(r.error).toContain('empty shoe box');
  expect((await item(3)).inbound_site).toBe('manheim');

  // 5: no location on record → it gets one.
  r = await post(request, WH, { vin: V(5), site: 'cristines_section' });
  expect(r.from).toBe(null);
  expect((await item(5)).inbound_site).toBe('cristines_section');

  // 6: counted at Manheim, with an old shelf of another location on file: the shelf says nothing
  // about where it is, so it moves from Manheim and everything else is kept.
  r = await post(request, WH, { vin: V(6), site: 'up_to_hill' });
  expect(r.from).toBe('manheim'); expect(r.shelfCleared).toBe(null);
  it = await item(6);
  expect([it.recount_site, Number(it.location_id), it.location_code, it.status]).toEqual(['up_to_hill', Number(shelfU), SHELF_U, 'in_stock']);

  // 8: a pre-sold pair travels and stays pre-sold.
  r = await post(request, WH, { vin: V(8), site: 'kreadys_farm' });
  expect(r.status).toBe(200);
  it = await item(8); expect([it.inbound_site, it.status]).toEqual(['kreadys_farm', 'pre_sold']);

  // History and the failure log.
  const ev = await q(`SELECT details FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.type = 'moved'`, [V(1)]);
  expect(ev[0].details).toMatchObject({ from: 'manheim', to: 'up_to_hill', toLabel: 'Up to Hill' });
  expect(ev[0].details.offShelf).toBeUndefined();
  expect((await q(`SELECT count(*)::int AS n FROM scan_failures WHERE screen = 'move-shoe' AND code LIKE $1`, [`SBM-990505-8${N}%`]))[0].n).toBeGreaterThanOrEqual(4);
});

test('undo puts the pair back exactly; only the mover (or an admin), only the latest move', async ({ request }) => {
  const [m1] = await q('SELECT id FROM shoe_moves WHERE vin = $1 ORDER BY id DESC LIMIT 1', [V(1)]);
  expect((await post(request, WH2, { undo: m1.id })).status).toBe(409);   // someone else's move
  let r = await post(request, WH, { undo: m1.id });
  expect(r.status).toBe(200); expect(r.restored).toBe('manheim'); expect(r.shelf).toBe(null);
  let it = await item(1);
  expect([it.inbound_site, Number(it.location_id), it.location_code, it.status]).toEqual(['manheim', Number(shelfM), SHELF_M, 'in_stock']);
  expect((await post(request, WH, { undo: m1.id })).status).toBe(409);    // already taken back

  // Moved twice: the older move cannot be taken back before the newer one.
  await post(request, WH, { vin: V(5), site: 'manheim' });
  const moves = await q('SELECT id FROM shoe_moves WHERE vin = $1 ORDER BY id', [V(5)]);
  r = await post(request, ADMIN, { undo: moves[0].id }); expect(r.status).toBe(409); expect(r.error).toContain('newer');
  r = await post(request, ADMIN, { undo: moves[1].id }); expect(r.status).toBe(200);
  expect((await item(5)).inbound_site).toBe('cristines_section');
  // An admin may take back someone else's move.
  r = await post(request, ADMIN, { undo: moves[0].id }); expect(r.status).toBe(200);
  expect((await item(5)).inbound_site).toBe(null);

  // Counted elsewhere since the move → nothing to take back.
  const [m2] = await q('SELECT id FROM shoe_moves WHERE vin = $1 ORDER BY id DESC LIMIT 1', [V(2)]);
  await q(`UPDATE items SET recount_site = 'up_to_hill' WHERE vin = $1`, [V(2)]);
  r = await post(request, WH, { undo: m2.id }); expect(r.status).toBe(409); expect(r.error).toContain('not at that location any more');
});

test('the page: destination first, scan, a result that stays, the list, Undo last', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/move-shoe');
  const box = page.getByTestId('move-input');
  const result = page.getByTestId('move-result');

  // Nothing can be scanned before a destination is picked: the field waits for it.
  await expect(box).toBeDisabled();
  await expect(page.getByText('Step 1 · Where are the pairs going?')).toBeVisible();
  await page.getByTestId('move-site').selectOption('up_to_hill');
  await expect(page.getByTestId('move-where')).toContainText('Up to Hill');
  await expect(page).toHaveURL(/to=up_to_hill/);
  await expect(box).toBeFocused();
  await expect(page.getByTestId('move-hint')).toContainText('Every scan is saved at once');
  // The Move button is for typing only: it is not there until something is typed.
  await expect(page.getByRole('button', { name: 'Move', exact: true })).toHaveCount(0);

  const scan = async (code) => { await box.fill(code); await box.press('Enter'); };
  await scan(V(1));
  await expect(result).toContainText('Moved');
  await expect(result).toContainText(`E2E Move Shoe ${N} · US 9`);
  await expect(result.locator('.mv-route')).toHaveText(/Manheim \(Main\)\s*→\s*Up to Hill/);
  // No shelf talk on this screen: the warehouse works by location.
  await expect(page.locator('.mv')).not.toContainText(/shelf|shelve/i);
  // The result does not go away on its own.
  await page.waitForTimeout(4500);
  await expect(result).toContainText('Moved');
  await expect(box).toBeFocused();
  const list = page.getByTestId('move-list');
  await expect(list.locator('.mv-row').first()).toContainText(V(1));
  await expect(list.locator('.mv-row').first().locator('.mv-route')).toHaveText(/Manheim \(Main\)\s*→\s*Up to Hill/);
  const mine = (await q(`SELECT count(*)::int AS n FROM shoe_moves WHERE username = 'e2e_wh' AND undone_at IS NULL AND (created_at AT TIME ZONE 'America/New_York')::date = (now() AT TIME ZONE 'America/New_York')::date`))[0].n;
  await expect(page.getByTestId('move-count')).toHaveText(`(${mine})`);
  await expect(page.getByTestId('move-undo-last')).toContainText(V(1));

  // A refusal replaces the result, says the action first, names the shoe, and is kept in a closed list.
  await scan(V(3));
  await expect(result.locator('.mv-result-head')).toHaveText('Sold.');
  await expect(result).toContainText('use Scan Out when it leaves');
  await expect(result).toContainText(`E2E Move Shoe ${N} · US 10`);
  await scan('195866123456');
  await expect(result.locator('.mv-result-head')).toHaveText('Not a sticker.');
  await page.waitForTimeout(1300);   // the same code within 1.2 s is taken for a double read
  await scan(V(1));
  await expect(result.locator('.mv-result-head')).toHaveText('Already at Up to Hill.');
  const fails = page.getByTestId('move-fails');
  await expect(fails.locator('summary')).toContainText('3 scans not moved');
  await expect(fails.locator('.scanout-fail').first()).toBeHidden();
  await fails.locator('summary').click();
  await expect(fails.locator('.scanout-fail')).toHaveCount(3);

  // A refresh keeps the destination.
  await page.reload();
  await expect(page.getByTestId('move-where')).toContainText('Up to Hill');

  await page.getByTestId('move-undo-last').click();
  await expect(result).toContainText('Taken back');
  await expect(result).toContainText('Back at Manheim (Main)');
  const it = await item(1);
  expect([it.inbound_site, it.location_code, it.status]).toEqual(['manheim', SHELF_M, 'in_stock']);
  await expect(list.locator('.mv-row').first()).toContainText('taken back');
  await expect(page.getByTestId('move-undo-last')).not.toContainText(V(1));   // it now names the move before that one
  await expect(box).toBeFocused();
});

test('two phones at once: the same pair to two places, and the same move taken back twice', async ({ request }) => {
  await q(`UPDATE items SET inbound_site = 'manheim', recount_site = NULL, location_id = NULL, location_code = NULL, status = 'needs_shelf' WHERE vin = $1`, [V(5)]);
  const [a, b] = await Promise.all([
    post(request, WH, { vin: V(5), site: 'up_to_hill' }),
    post(request, WH2, { vin: V(5), site: 'kreadys_farm' }),
  ]);
  // One after the other, never interleaved: both are saved, the later one starts where the earlier ended.
  expect([a.status, b.status]).toEqual([200, 200]);
  const moves = await q(`SELECT from_site, to_site FROM shoe_moves WHERE vin = $1 AND undone_at IS NULL ORDER BY id DESC LIMIT 2`, [V(5)]);
  expect(moves[1].from_site).toBe('manheim');
  expect(moves[0].from_site).toBe(moves[1].to_site);
  expect((await item(5)).inbound_site).toBe(moves[0].to_site);

  const [{ id }] = await q(`SELECT id FROM shoe_moves WHERE vin = $1 AND undone_at IS NULL ORDER BY id DESC LIMIT 1`, [V(5)]);
  const undone = await Promise.all([post(request, ADMIN, { undo: Number(id) }), post(request, ADMIN, { undo: Number(id) })]);
  expect(undone.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await item(5)).inbound_site).toBe(moves[1].to_site);
});

test('discarding a count keeps a pair where it was moved AFTER it was counted', async ({ request }) => {
  const [open] = await q(`SELECT id FROM recounts WHERE status = 'open' LIMIT 1`);
  test.skip(!!open, 'a count is open in this database');
  const A = { headers: auth(ADMIN) };
  const name = `E2E move ${N}`;
  let r = await request.post('/api/recount', { ...A, data: { action: 'start', name } });
  expect(r.status()).toBe(200);
  const [{ id: rid }] = await q('SELECT id FROM recounts WHERE name = $1', [name]);
  try {
    // Two pairs received at Manheim are counted at Kready's Farm…
    for (const n of [2, 8]) await q(`UPDATE items SET inbound_site = 'manheim', recount_site = NULL, recount_id = NULL, status = 'needs_shelf' WHERE vin = $1`, [V(n)]);
    for (const n of [2, 8]) {
      const s = await (await request.post('/api/recount/scan', { headers: auth(WH), data: { action: 'vin', vin: V(n), site: 'kreadys_farm', noBox: true } })).json();   // no barcode: the look-and-tap check
      expect(s.state, JSON.stringify(s)).toBe('check');
      expect((await request.post('/api/recount/scan', { headers: auth(WH), data: { action: 'count', token: s.token } })).status()).toBe(200);
    }
    expect((await item(2)).recount_site).toBe('kreadys_farm');
    // …then pair 2 is carried to Up to Hill.
    expect((await post(request, WH, { vin: V(2), site: 'up_to_hill' })).status).toBe(200);
    r = await request.post('/api/recount', { ...A, data: { action: 'discard', id: Number(rid), confirm: 'DISCARD' } });
    expect(r.status(), await r.text()).toBe(200);
    // The moved pair stays where it was carried; the other goes back to before the count.
    expect((await item(2)).recount_site).toBe('up_to_hill');
    const eight = await item(8);
    expect([eight.recount_site, eight.inbound_site]).toEqual([null, 'manheim']);
  } finally {
    await q(`DELETE FROM recount_scans WHERE recount_id = $1`, [rid]);
    await q(`DELETE FROM recount_pending WHERE recount_id = $1`, [rid]).catch(() => {});
    await q(`UPDATE items SET recount_id = NULL, recounted_at = NULL, recounted_by = NULL WHERE recount_id = $1`, [rid]);
    await q(`DELETE FROM recounts WHERE id = $1`, [rid]);
  }
});

test('Home has the card, and the pair history says it in words', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/');
  // Move Shoe took Shelve / Put-away's place on Home (2026-12-18): first card of Shelves & Stock,
  // and the middle quick button. Shelve has no card, button or "Needs shelf" chip; its page still opens.
  const section = page.locator('.home-sections .home-section', { has: page.locator('.home-section-title', { hasText: /^Shelves & Stock$/ }) });
  const stock = await section.locator('.home-card-title').allTextContents();
  expect(stock[0]).toBe('Move Shoe');
  expect(stock).not.toContain('Shelve / Put-away');
  expect(await page.locator('.home-quick-btn').allTextContents()).toEqual(['Receive', 'Move shoe', 'Scan out']);
  await expect(page.locator('.home-attention', { hasText: 'Needs shelf' })).toHaveCount(0);
  await page.locator('.home-quick-btn', { hasText: 'Move shoe' }).click();
  await expect(page).toHaveURL(/\/move-shoe/);
  await page.goto('/shelve');
  await expect(page.getByText('Shelve / Put-away')).toBeVisible();
  const { eventLabel } = await import('../src/lib/history.js');
  expect(eventLabel({ type: 'moved', created_by: 'Emma', details: { fromLabel: 'Manheim (Main)', toLabel: 'Up to Hill', offShelf: 'A2-04' } }))
    .toBe('Moved from Manheim (Main) to Up to Hill — taken off shelf A2-04 (by Emma)');
  expect(eventLabel({ type: 'moved', created_by: 'Emma', details: { undo: true, fromLabel: 'Up to Hill', toLabel: 'Manheim (Main)', backOnShelf: 'A2-04' } }))
    .toBe('Move taken back: at Manheim (Main) again, on shelf A2-04 (by Emma)');
});
