// Full warehouse recount (docs/context/recount.md). Drives the real screen at phone width:
// pick the location, then scan stickers. What must hold:
//   · nothing scans until a location is picked; it lives in ?site=, shows as a banner, survives
//     a refresh, and leaving a location you have counted at asks first;
//   · a sticker that belongs to a pair is SHOWN, not counted: the counter must tap "Same shoe,
//     same size" (counted) or "Different shoe or size". Another scan while the card waits
//     neither counts nor drops the waiting pair — on the screen AND on the server;
//   · the scan WAITS ON THE SERVER (a token): no count / add / box without it, the action must
//     fit what the scan found, the location recorded is the one the sticker was scanned at, a
//     refresh brings the card back, and a scan never answered is logged;
//   · counting records where (items.recount_site) and leaves the shelf and status alone
//     (Missing → needs a shelf);
//   · a box barcode scanned before any sticker is refused and logged — no shoe lookup;
//   · a blank roll sticker (old stock) makes the screen ASK for the box barcode, and the pair
//     is made on THAT sticker: needs_shelf, no shelf, kind 'existing', cost blank;
//   · "Different shoe or size" retires the old sticker (Deleted archive) and the pair is
//     counted under a NEW one — two phones doing it at once: one wins; a failure half way
//     leaves NOTHING behind (one transaction);
//   · a count or an add that meets a Close writes nothing ("The count was just closed.");
//   · a sold pair is never counted; the PH team cannot reach any of it;
//   · progress is per location, split new stock / old stock; an admin can move one person's
//     pairs to the right location;
//   · closing takes out only what nobody scanned, and Undo puts it back as it was.
//
// THE DATABASE MAY BE A COPY OF PRODUCTION. This spec starts its own count only when none is
// open, touches only its own pairs, and never CLOSES a count with more than 300 pairs in
// scope (a close marks every unscanned pair Missing) — that step runs on an empty database.
// (The close-race test flips ITS OWN count's status by hand, inside a transaction it holds;
// it never runs the close itself.)
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);

const N = String(Date.now()).slice(-6);
const V = (n) => `SBM-990101-9${N}${String(n).padStart(2, '0')}`;
const R = (n) => `SBM-R-9${N}${n}`;
const UPC = (n) => `0977${N}${String(n).padStart(3, '0')}`;   // 13 digits
const SKU = (x) => `E2E-RC-${x}${N}`;
const SHELF = `E2E-RC-${N}`;                    // a shelf code on file for one pair (not a real shelf)
const TRIGGER = `e2e_recount_boom_${N}`;
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };          // the same person as loginAs(page, 'warehouse')
const WH2 = { uid: 'e2e-wh2', username: `e2e_wh2_${N}`, name: 'E2E Second Phone', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const VINS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(V);
const SHELF2 = `E2E-RC2-${N}`;                  // a REAL shelf row, at Kready's Farm (V13 is on it)
const ROLLS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(R);

let batchId = null; let recountId = null; let foreignOpen = false;

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 390, height: 844 } });   // the warehouse counts on phones

test.beforeAll(async () => {
  foreignOpen = (await q(`SELECT 1 FROM recounts WHERE status = 'open'`)).length > 0;
  if (foreignOpen) return;
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('rescale', 'E2E recount', 'committed', 'e2e', now()) RETURNING id`);
  const mk = (n, x, size, status, shelf = null) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, upc, status, with_box, source, created_by, created_at, cost, location_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,true,'manual','e2e', now() - interval '1 day', 50, $8)`,
    [V(n), batchId, `E2E Recount ${x}`, SKU(x), size, UPC(n), status, shelf]);
  await mk(1, 'A', '9', 'in_stock', SHELF);  // new stock, on a shelf
  await mk(2, 'B', '10', 'needs_shelf');     // its sticker is on the wrong shoe
  await mk(3, 'C', '11', 'shipped');         // our record says shipped; its barcode names shoe C
  await mk(4, 'D', '8', 'sold');             // sold, waiting to ship
  await mk(5, 'E', '12', 'in_stock');        // nobody counts this one
  await mk(6, 'F', '7', 'needs_shelf');      // two phones replace its sticker at once
  await mk(7, 'G', '6', 'missing');          // marked Missing, turns up at the count
  // V(8): a dated number no pair wears.
  await mk(9, 'I', '9.5', 'needs_shelf');    // "Same" tapped twice at once
  await mk(10, 'J', '10.5', 'needs_shelf');  // its replacement fails half way, then works
  await mk(11, 'K', '13', 'needs_shelf');    // counted while the count is being closed
  await mk(12, 'L', '9', 'pre_sold');        // sold before it landed: a close never takes it out
  await mk(13, 'M', '10', 'in_stock');       // on a real shelf at Kready's Farm; scanned at Manheim, never counted
  await mk(14, 'O', '11', 'needs_shelf');    // nobody counts it; it is SOLD between the close and the undo
  const [{ id: shelfId }] = await q(`INSERT INTO locations (code, site_key, warehouse, area, bay, shelf, label) VALUES ($1, 'kreadys_farm', 'Kready''s Farm', 'E2E', 'Z9', 1, 'Z9-01') RETURNING id`, [SHELF2]);
  await q('UPDATE items SET location_id = $1, location_code = $2 WHERE vin = $3', [shelfId, SHELF2, V(13)]);
  await q(`INSERT INTO vin_stock (vin, status, printed_by) SELECT unnest($1::text[]), 'available', 'e2e'`, [ROLLS]);
});

test.afterAll(async () => {
  await q(`DROP TRIGGER IF EXISTS ${TRIGGER} ON recount_scans`).catch(() => {});
  await q(`DROP FUNCTION IF EXISTS ${TRIGGER}()`).catch(() => {});
  if (recountId) {
    // Safety net: whatever a close took out goes back, even if a test died half way.
    await q(`UPDATE items i SET status = n.prev_status, recount_missing_id = NULL, location_id = n.prev_location_id
               FROM recount_not_found n WHERE n.recount_id = $1 AND n.restored_at IS NULL AND i.id = n.item_id
                AND i.status = 'missing' AND i.recount_missing_id = $1`, [recountId]);
    const [rc] = await q('SELECT batch_id FROM recounts WHERE id = $1', [recountId]);
    await q('UPDATE items SET recount_id = NULL, recounted_at = NULL, recounted_by = NULL, recount_site = NULL WHERE recount_id = $1', [recountId]);
    if (rc?.batch_id) { await q('DELETE FROM items WHERE batch_id = $1', [rc.batch_id]); await q('DELETE FROM batches WHERE id = $1', [rc.batch_id]); }
    await q('DELETE FROM recounts WHERE id = $1', [recountId]);   // its scans and waiting scans go with it
  }
  if (batchId) { await q('DELETE FROM items WHERE batch_id = $1', [batchId]); await q('DELETE FROM batches WHERE id = $1', [batchId]); }
  await q('DELETE FROM locations WHERE code = $1', [SHELF2]).catch(() => {});
  await q(`DELETE FROM deleted_items WHERE vin = ANY($1)`, [[...VINS, ...ROLLS]]);
  await q(`DELETE FROM vin_stock WHERE vin = ANY($1)`, [ROLLS]);
  await pool.end();
});

const scan = async (page, code) => {
  const box = page.getByLabel('Scan or type a code');
  await box.fill(code);
  await box.press('Enter');
};
const item = async (vin) => (await q('SELECT * FROM items WHERE vin = $1', [vin]))[0];
const post = (request, user, data) => request.post('/api/recount/scan', { headers: auth(user), data });
// One call, as { status, …body }.
const call = async (request, user, data) => { const r = await post(request, user, data); return { status: r.status(), ...(await r.json()) }; };
const waiting = async (username) => (await q(`SELECT vin, state, site FROM recount_pending WHERE recount_id = $1 AND username = $2 AND answered_at IS NULL`, [recountId, username]))[0];
const LABEL = { manheim: 'Manheim (Main)', up_to_hill: 'Up to Hill', kreadys_farm: 'Kready’s Farm', cristines_section: 'Cristine' };
const open = async (page, site) => {
  await page.goto(`/recount${site ? `?site=${site}` : ''}`);
  if (site) await expect(page.getByTestId('recount-where')).toContainText(LABEL[site].slice(0, 6));
  else await expect(page.getByTestId('recount-site')).toHaveValue('');
};

test('nothing to scan until an admin starts the count; PH has no access', async ({ page, request }) => {
  test.skip(foreignOpen, 'a recount is open on this database — not touching it');
  await loginAs(page, 'warehouse');
  await page.goto('/recount');
  await expect(page.locator('.rcn-closed')).toBeVisible();
  await expect(page.getByLabel('Scan or type a code')).toHaveCount(0);

  const ph = await request.get('/api/recount', { headers: auth(PH) });
  expect(ph.status()).toBe(403);
  expect((await post(request, PH, { action: 'vin', vin: V(1), site: 'manheim' })).status()).toBe(403);
  const wh = await request.post('/api/recount', { headers: auth(WH), data: { action: 'start', name: 'E2E' } });
  expect(wh.status()).toBe(403);

  const started = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'start', name: `E2E count ${N}` } });
  expect(started.ok()).toBeTruthy();
  recountId = (await started.json()).recount.id;
  const twice = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'start', name: 'second' } });
  expect(twice.status()).toBe(409);

  // NOTHING COUNTED: the count cannot be closed, whatever is typed (2026-12-15: a count was
  // closed 39 seconds after it started and took 21,438 pairs out).
  const first = await (await request.get('/api/recount', { headers: auth(ADMIN) })).json();
  expect(first.progress.counted).toBe(0);
  expect(first.closing.check.blocked).toMatch(/Nothing has been counted/);
  expect(first.closing.byStatus.some((r) => r.status === 'pre_sold')).toBeFalsy();
  expect(first.closing.byStatus.reduce((n, r) => n + r.n, 0)).toBe(first.progress.remaining);
  expect((await (await request.get('/api/recount', { headers: auth(WH) })).json()).closing).toBeNull();   // admins only
  const empty = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'CLOSE', expectNotFound: first.progress.remaining, confirmNumber: String(first.progress.remaining) } });
  expect(empty.status()).toBe(409);
  expect((await empty.json()).blocked).toBe(true);
  expect((await q('SELECT status FROM recounts WHERE id = $1', [recountId]))[0].status).toBe('open');
  expect((await item(V(5))).status).toBe('in_stock');
  await loginAs(page, 'admin');
  await page.goto('/recount?tab=close');
  await expect(page.getByTestId('rcn-close-blocked')).toContainText('cannot be closed');
  await expect(page.getByRole('button', { name: /Close the count — take/ })).toHaveCount(0);
});

test('nothing is counted or made without a sticker scan of your own: the API cannot skip the flow', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  // A sticker scan needs a location.
  for (const data of [{ action: 'vin', vin: V(1) }, { action: 'vin', vin: V(1), site: 'the-moon' }]) {
    const r = await call(request, WH, data);
    expect(r.status).toBe(400); expect(r.error).toContain('Pick where you are counting first');
  }
  // No token, a made-up token: nothing happens.
  expect((await call(request, WH, { action: 'count', vin: V(1), site: 'manheim' })).status).toBe(409);
  expect((await call(request, WH, { action: 'count', token: 'not-a-token' })).status).toBe(409);
  for (const reason of ['not_in_system', 'old_stock', 'wrong_sticker', 'duplicate_sticker', 'shipped_on_shelf']) {
    const r = await call(request, WH, { action: 'add', reason, vin: V(5), newVin: R(9), site: 'manheim', shoe: { sku: SKU('Z'), size: '9' } });
    expect(r.status, reason).toBe(409);
  }
  // "No sticker" is not a way in any more; the shelf flow's action is gone.
  expect((await call(request, WH, { action: 'add', reason: 'no_sticker', newVin: R(9), site: 'manheim', shoe: { sku: SKU('Z'), size: '9' } })).status).toBe(400);
  expect((await call(request, WH, { action: 'move', vin: V(1), site: 'manheim' })).status).toBe(400);
  expect((await q('SELECT 1 FROM items WHERE sku = $1', [SKU('Z')]))).toHaveLength(0);
  expect((await item(V(1))).recount_id).toBeNull();
  expect((await item(V(5))).recount_id).toBeNull();

  // A scan is the scanner's own: another person cannot answer it.
  const mine = await call(request, WH, { action: 'vin', vin: V(9), site: 'manheim' });
  expect(mine).toMatchObject({ status: 200, state: 'check', vin: V(9), site: 'manheim' });
  expect(mine.token).toBeTruthy();
  expect((await call(request, WH2, { action: 'count', token: mine.token })).status).toBe(409);
  expect((await item(V(9))).recount_id).toBeNull();
  // The action must fit what the scan found: a live pair is not old stock, and is not "shipped".
  expect((await call(request, WH, { action: 'add', token: mine.token, reason: 'old_stock', shoe: { sku: SKU('Z'), size: '9' } })).status).toBe(409);
  expect((await call(request, WH, { action: 'add', token: mine.token, reason: 'shipped_on_shelf', newVin: R(9), shoe: { sku: SKU('Z'), size: '9' } })).status).toBe(409);

  // One waiting scan per person: another sticker is refused BY THE SERVER, and names the waiting one.
  const other = await call(request, WH, { action: 'vin', vin: V(5), site: 'manheim' });
  expect(other).toMatchObject({ status: 409, answerFirst: true });
  expect(other.pending).toMatchObject({ vin: V(9), state: 'check', token: mine.token });
  // The same sticker again is the same waiting scan, not a second one.
  expect(await call(request, WH, { action: 'vin', vin: V(9), site: 'up_to_hill' })).toMatchObject({ status: 200, resumed: true, token: mine.token, site: 'manheim' });

  // "Same" tapped twice at once: counted once. The location is the one it was SCANNED at, whatever the tap says.
  const taps = await Promise.all([1, 2].map(() => call(request, WH, { action: 'count', token: mine.token, site: 'kreadys_farm' })));
  expect(taps.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(9)]))[0].n).toBe(1);
  expect((await item(V(9))).recount_site).toBe('manheim');
  expect(await waiting(WH.username)).toBeUndefined();          // answered: the next sticker can be scanned

  // A scan nobody answers in time: refused when it is used, and written down as never answered.
  const slow = await call(request, WH, { action: 'vin', vin: V(5), site: 'manheim' });
  expect(slow.state).toBe('check');
  await q(`UPDATE recount_pending SET created_at = now() - interval '20 minutes' WHERE token = $1`, [slow.token]);
  expect((await call(request, WH, { action: 'count', token: slow.token })).status).toBe(409);
  expect((await item(V(5))).recount_id).toBeNull();
  expect((await q(`SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'refused' AND note = 'sticker scanned, never answered'`, [recountId, V(5)]))).toHaveLength(1);
  expect(await waiting(WH.username)).toBeUndefined();
});

test('location first; a sticker is shown and must be answered; a refresh brings the card back; its shelf is not touched', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, '');
  await scan(page, V(1));
  await expect(page.locator('.rcn-flash--err')).toContainText('Pick where you are counting first');

  await page.getByLabel('Counting at').selectOption('up_to_hill');   // the first pick asks nothing
  await expect(page).toHaveURL(/site=up_to_hill/);
  const where = page.getByTestId('recount-where');
  await expect(where).toContainText('Up to Hill');                    // the banner: always on screen
  await expect(page.getByLabel('Scan or type a code')).toBeFocused();   // the gun types into the scan field, not the dropdown

  // The sticker is SHOWN. Looking is not counting.
  await scan(page, V(1));
  const card = page.getByLabel('Check this pair');
  await expect(card).toContainText(SKU('A'));
  await expect(card.locator('.rcn-size-num')).toHaveText('9');
  await expect(card.getByRole('button', { name: /Same shoe, same size — count it/ })).toBeVisible();
  await expect(card.getByRole('button', { name: /Different shoe or size/ })).toBeVisible();
  expect((await item(V(1))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toEqual({ vin: V(1), state: 'check', site: 'up_to_hill' });
  // Nothing wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();

  // Another sticker (or a box) while the card waits: neither pair is counted, the card stays.
  await scan(page, V(7));
  await expect(page.locator('.rcn-flash--err')).toContainText('Answer this pair first');
  await scan(page, UPC(1));
  await expect(page.locator('.rcn-flash--err')).toContainText('Answer this pair first');
  await expect(card).toContainText(SKU('A'));
  // The location cannot be changed under a waiting pair.
  await where.getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Counting at').selectOption('manheim');
  await expect(page.locator('.rcn-flash--err')).toContainText('Finish the pair in your hand first');
  await expect(where).toContainText('Up to Hill');
  expect((await item(V(1))).recount_id).toBeNull();
  expect((await item(V(7))).recount_id).toBeNull();

  // A refresh in the middle: the server gives the waiting card back, at the location it was scanned at.
  await page.goto('/recount');
  await expect(card).toContainText(SKU('A'));
  await expect(where).toContainText('Up to Hill');
  await expect(page).toHaveURL(/site=up_to_hill/);

  await card.getByRole('button', { name: /Same shoe, same size — count it/ }).click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('Counted');
  await expect(card).toHaveCount(0);
  const a = await item(V(1));
  expect(Number(a.recount_id)).toBe(recountId);
  expect(a.recount_site).toBe('up_to_hill');
  expect(a.status).toBe('in_stock');
  expect(a.location_code).toBe(SHELF);                       // the shelf it had, untouched
  const [log] = await q(`SELECT site, location_code, checked_by FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(1)]);
  expect(log).toEqual({ site: 'up_to_hill', location_code: null, checked_by: 'eye' });

  // A Missing pair that turns up: back, with no shelf known.
  await scan(page, V(7));
  await expect(card).toContainText(SKU('G'));
  await card.getByRole('button', { name: /Same shoe, same size — count it/ }).click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('it is back In Stock');
  const g = await item(V(7));
  expect(g.status).toBe('needs_shelf'); expect(g.recount_site).toBe('up_to_hill'); expect(g.recount_missing_id).toBeNull();
  await expect(where).toContainText('You counted 2 here');

  // A card closed without an answer: the pair is NOT counted, and that is on record.
  await scan(page, V(5));
  await expect(card).toContainText(SKU('E'));
  await card.getByRole('button', { name: /Cancel/ }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await q(`SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'refused' AND note LIKE '%cancelled without an answer'`, [recountId, V(5)])).length).toBe(1);
  expect((await item(V(5))).recount_id).toBeNull();
  await expect.poll(() => waiting(WH.username)).toBeUndefined();

  // A box barcode with no sticker before it is refused: no shoe lookup, no new-sticker offer — and logged.
  await scan(page, UPC(2));
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan the sticker (VIN) first, then the box');
  await expect(page.getByLabel('New sticker')).toHaveCount(0);
  expect((await q(`SELECT note, site FROM recount_scans WHERE recount_id = $1 AND upc = $2 AND result = 'refused'`, [recountId, UPC(2)]))[0]).toEqual({ note: 'box barcode scanned before the sticker', site: 'up_to_hill' });
  const lone = await call(request, WH, { action: 'box', upc: UPC(2), site: 'manheim' });
  expect(lone.status).toBe(409); expect(lone.needSticker).toBe(true); expect(lone.box).toBeUndefined();

  // Leaving a location you have counted at asks first.
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await where.getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Counting at').selectOption('manheim');
  await expect.poll(() => asked).toContain('You counted 2 pairs at Up to Hill. Switch to Manheim (Main)?');
  await expect(where).toContainText('Up to Hill');           // said no: nothing changed
  await expect(page).toHaveURL(/site=up_to_hill/);
  page.once('dialog', (d) => d.accept());
  await where.getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Counting at').selectOption('manheim');
  await expect(where).toContainText('Manheim (Main)');
  await expect(page).toHaveURL(/site=manheim/);
  await expect(page.getByLabel('Scan or type a code')).toBeFocused();

  // The same sticker again, from another location: said (where, when, who), not counted twice.
  await scan(page, V(1));
  const again = page.getByLabel('Already counted');
  await expect(again).toContainText('at Up to Hill');
  await expect(again.getByRole('button', { name: /this shelf/i })).toHaveCount(0);
  await expect(again.getByRole('button', { name: /A second pair with this sticker/ })).toBeVisible();
  await again.getByRole('button', { name: /Scanned twice — nothing to do/ }).click();
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(1)]))[0].n).toBe(1);
  expect((await item(V(1))).recount_site).toBe('up_to_hill');
  await expect.poll(() => waiting(WH.username)).toBeUndefined();
});

test('old stock: a blank sticker asks for the box barcode, and the pair is made on that sticker', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');

  await scan(page, R(1));
  const ask = page.locator('.rcn-ask');
  await expect(ask).toContainText('This sticker has no shoe yet');
  await expect(ask).toContainText('box barcode (UPC)');
  await expect(ask).toContainText(R(1));
  expect(await item(R(1))).toBeUndefined();                   // nothing made yet
  // Another sticker while this one waits for its box is refused — and not counted.
  await scan(page, V(5));
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan the BOX barcode (UPC)');
  expect((await item(V(5))).recount_id).toBeNull();
  // Old stock goes on the sticker that was scanned, no other.
  const [{ token }] = await q(`SELECT token FROM recount_pending WHERE recount_id = $1 AND username = $2 AND answered_at IS NULL`, [recountId, WH.username]);
  expect((await call(request, WH, { action: 'add', token, reason: 'old_stock', newVin: R(9), shoe: { sku: SKU('A'), size: '9' } })).status).toBe(409);
  expect(await item(R(9))).toBeUndefined();

  await scan(page, UPC(1));                                   // a barcode our own stock knows: shoe A, size 9
  // The box scan only FILLS the card (2026-12-17): the pair is not made until the counter has
  // looked at it and tapped. Another sticker meanwhile is refused.
  const card = page.getByLabel('New sticker');
  await expect(card).toContainText(SKU('A'));
  await expect(page.getByTestId('rcn-old-confirm-note')).toContainText('Nothing is added until you tap');
  expect(await item(R(1))).toBeUndefined();
  await scan(page, V(5));
  await expect(page.locator('.rcn-flash--err')).toContainText('Tap “This is the pair”');
  expect(await item(R(1))).toBeUndefined();
  await page.getByTestId('rcn-old-confirm').click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('Old stock added and counted');
  await expect(page.locator('.rcn-flash--ok')).toContainText(R(1));
  const n = await item(R(1));
  expect(n.sku).toBe(SKU('A')); expect(n.size).toBe('9');
  expect(n.status).toBe('needs_shelf'); expect(n.location_code).toBeNull(); expect(n.location_id).toBeNull();
  expect(n.recount_site).toBe('manheim'); expect(Number(n.recount_id)).toBe(recountId);
  expect(n.cost).toBeNull();
  const [b] = await q('SELECT kind FROM batches WHERE id = $1', [n.batch_id]);
  expect(b.kind).toBe('existing');
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [R(1)]))[0].status).toBe('assigned');
  expect((await q(`SELECT reason, site FROM recount_scans WHERE vin = $1 AND result = 'new_sticker'`, [R(1)]))[0]).toEqual({ reason: 'old_stock', site: 'manheim' });
  expect((await q(`SELECT type FROM item_events WHERE item_id = $1 ORDER BY id`, [n.id])).map((e) => e.type)).toEqual(['scanned', 'counted', 'recounted']);

  // A barcode that names the shoe but not the size: the size is TAPPED, then the pair is confirmed.
  await page.route('**/api/recount/scan', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== 'box') return route.continue();
    return route.fulfill({ json: { ok: true, box: { sku: SKU('H'), size: null, name: 'E2E Recount H', image: null, upc: body.upc, via: 'e2e' } } });
  });
  await scan(page, R(2));
  await expect(ask).toContainText(R(2));
  // A refresh here brings the old-stock card back too.
  await page.goto('/recount');
  await expect(ask).toContainText(R(2));
  await scan(page, UPC(99));
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText(SKU('H'));
  expect(await item(R(2))).toBeUndefined();
  await fresh.getByRole('button', { name: '8', exact: true }).click();
  expect(await item(R(2))).toBeUndefined();                    // the size tap does not make it either
  await page.getByTestId('rcn-old-confirm').click();
  await expect(page.locator('.rcn-flash--ok')).toContainText(`sticker ${R(2)}`);
  const h = await item(R(2));
  expect(h.sku).toBe(SKU('H')); expect(h.size).toBe('8'); expect(h.status).toBe('needs_shelf'); expect(h.recount_site).toBe('manheim');
  await page.unroute('**/api/recount/scan');
  // Nothing in this count is filed as "no sticker" any more.
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND reason = 'no_sticker'`, [recountId]))[0].n).toBe(0);
});

test('half a roll sticker is refused, never taken for a blank one', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  // Every roll number has six digits: "SBM-R-00" is a cut-off read (2026-12-17 QA: it opened an old-stock card).
  const r = await call(request, WH, { action: 'vin', vin: 'SBM-R-00', site: 'manheim' });
  expect(r.status).toBe(400);
  expect((await q(`SELECT count(*)::int AS n FROM recount_pending WHERE recount_id = $1 AND vin = 'SBM-R-00'`, [recountId]))[0].n).toBe(0);
  expect((await q(`SELECT note FROM recount_scans WHERE recount_id = $1 AND vin = 'SBM-R-00' AND result = 'refused'`, [recountId]))[0].note).toContain('part of a roll sticker');
  // The sticker and a box barcode read as one.
  expect((await call(request, WH, { action: 'vin', vin: 'SBM-R-021193145566040', site: 'manheim' })).status).toBe(400);
});

test('"Different shoe or size": the old sticker is retired, the pair is counted once under a new one', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'kreadys_farm');
  await scan(page, V(2));
  const card = page.getByLabel('Check this pair');
  await expect(card).toContainText(SKU('B'));
  await card.getByRole('button', { name: /Different shoe or size/ }).click();
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText('The sticker is on the wrong shoe');
  expect((await item(V(2))).recount_id).toBeNull();           // not counted, not removed yet

  await scan(page, UPC(3));                                   // inside the replacement a box IS accepted: shoe C, size 11
  await expect(fresh).toContainText(SKU('C'));
  await expect(fresh).toContainText(V(2));                    // "peel off or cover the old sticker …"
  expect(await item(V(2))).toBeTruthy();
  await scan(page, V(5));                                     // an old sticker is not a new one
  await expect(page.locator('.rcn-flash--err')).toContainText('NEW 1ID sticker');
  await scan(page, R(1));                                     // a roll sticker that is on a pair already: take another
  await expect(page.locator('.rcn-flash--err')).toContainText('already on another pair');
  await expect(fresh).toContainText(SKU('C'));                // the pair still waits
  await scan(page, R(4));
  await expect(page.locator('.rcn-flash--ok')).toContainText(`New sticker ${R(4)}`);
  await expect(page.locator('.rcn-flash--ok')).toContainText(`old sticker ${V(2)} removed`);

  expect(await item(V(2))).toBeUndefined();
  const [gone] = await q('SELECT reason, status, events FROM deleted_items WHERE vin = $1', [V(2)]);
  expect(gone.reason).toContain('Wrong sticker at recount');
  expect(gone.status).toBe('needs_shelf');                    // archived as it was: never marked counted first
  const n = await item(R(4));
  expect(n.sku).toBe(SKU('C')); expect(n.size).toBe('11'); expect(n.status).toBe('needs_shelf');
  expect(n.location_code).toBeNull(); expect(n.recount_site).toBe('kreadys_farm'); expect(Number(n.recount_id)).toBe(recountId);
  expect(n.cost).toBeNull();                                  // a different shoe: the old cost is not its cost
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'retired'`, [recountId, V(2)]))[0].n).toBe(1);

  // A sticker already counted as right cannot be replaced as "wrong" afterwards.
  const late = await call(request, WH, { action: 'vin', vin: V(1), site: 'kreadys_farm' });
  expect(late.state).toBe('already');
  expect((await call(request, WH, { action: 'add', token: late.token, reason: 'wrong_sticker', newVin: R(9), shoe: { sku: SKU('A'), size: '9.5' } })).status).toBe(409);
  expect((await call(request, WH, { action: 'skip', token: late.token })).status).toBe(200);
  expect(await item(V(1))).toBeTruthy();

  // Two phones replacing the same wrong sticker: one wins, one pair is made; the same shoe keeps its cost.
  const [p1, p2] = await Promise.all([WH, WH2].map((u) => call(request, u, { action: 'vin', vin: V(6), site: 'kreadys_farm' })));
  expect([p1.state, p2.state]).toEqual(['check', 'check']);
  const res = await Promise.all([[WH, p1, R(5)], [WH2, p2, R(6)]].map(([u, p, newVin]) =>
    call(request, u, { action: 'add', token: p.token, reason: 'wrong_sticker', newVin, shoe: { sku: SKU('F'), size: '7.5' } })));
  expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
  const made = await q('SELECT vin, size, cost FROM items WHERE sku = $1', [SKU('F')]);
  expect(made).toHaveLength(1);
  expect(made[0].size).toBe('7.5'); expect(Number(made[0].cost)).toBe(50);
  expect((await q('SELECT count(*)::int AS n FROM deleted_items WHERE vin = $1', [V(6)]))[0].n).toBe(1);
  // Neither phone is left stuck on that sticker.
  expect(await waiting(WH.username)).toBeUndefined();
  expect(await waiting(WH2.username)).toBeUndefined();
  // A size that is not a size is refused, not stored.
  const blank = await call(request, WH, { action: 'vin', vin: R(9), site: 'manheim' });
  expect(blank.state).toBe('blank');
  expect((await call(request, WH, { action: 'add', token: blank.token, reason: 'old_stock', shoe: { sku: SKU('F'), size: 'banana' } })).status).toBe(400);
  expect((await call(request, WH, { action: 'skip', token: blank.token })).status).toBe(200);
  expect(await item(R(9))).toBeUndefined();
});

test('a replacement that fails half way leaves nothing behind, and can be done again', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  // The LAST write of the transaction (the scan log) is made to fail for this one sticker.
  await q(`CREATE FUNCTION ${TRIGGER}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'e2e: scan log down'; END $$`);
  await q(`CREATE TRIGGER ${TRIGGER} BEFORE INSERT ON recount_scans FOR EACH ROW WHEN (NEW.vin = '${R(7)}') EXECUTE FUNCTION ${TRIGGER}()`);
  const p = await call(request, WH, { action: 'vin', vin: V(10), site: 'kreadys_farm' });
  expect(p.state).toBe('check');
  const body = { action: 'add', token: p.token, reason: 'wrong_sticker', newVin: R(7), shoe: { sku: SKU('J'), size: '11' } };
  try {
    expect((await call(request, WH, body)).status).toBe(500);
  } finally {
    await q(`DROP TRIGGER IF EXISTS ${TRIGGER} ON recount_scans`);
    await q(`DROP FUNCTION IF EXISTS ${TRIGGER}()`);
  }
  // Nothing of it stayed: no new pair, the old pair as it was, the sticker still blank, the scan still waiting.
  expect(await item(R(7))).toBeUndefined();
  const old = await item(V(10));
  expect(old.recount_id).toBeNull(); expect(old.status).toBe('needs_shelf');
  expect((await q('SELECT 1 FROM deleted_items WHERE vin = $1', [V(10)]))).toHaveLength(0);
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [R(7)]))[0].status).toBe('available');
  expect((await q('SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = ANY($2)', [recountId, [R(7), V(10)]]))).toHaveLength(0);
  expect(await waiting(WH.username)).toMatchObject({ vin: V(10), state: 'check' });

  // The same answer again goes through, whole.
  expect(await call(request, WH, body)).toMatchObject({ status: 200, vin: R(7), retired: V(10) });
  expect(await item(V(10))).toBeUndefined();
  expect((await item(R(7))).recount_site).toBe('kreadys_farm');
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [R(7)]))[0].status).toBe('assigned');
  expect((await q(`SELECT result FROM recount_scans WHERE recount_id = $1 AND vin = ANY($2) ORDER BY id`, [recountId, [R(7), V(10)]])).map((r) => r.result)).toEqual(['new_sticker', 'retired']);
});

test('a count or an add that meets a Close writes nothing', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  // What Close does first: it takes the count's row FOR UPDATE. Held here, by hand, on THIS
  // spec's own count — the real close (which marks pairs Missing) is never run by this test.
  const meetsClose = async (answer) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT id FROM recounts WHERE id = $1 AND status = 'open' FOR UPDATE`, [recountId]);
      const pending = call(request, WH, answer);              // read the count as open, then waits for the lock
      await new Promise((r) => setTimeout(r, 700));
      await client.query(`UPDATE recounts SET status = 'closed' WHERE id = $1`, [recountId]);
      await client.query('COMMIT');
      return await pending;
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
      await q(`UPDATE recounts SET status = 'open' WHERE id = $1`, [recountId]);
    }
  };
  const p = await call(request, WH, { action: 'vin', vin: V(11), site: 'manheim' });
  expect(p.state).toBe('check');
  const late = await meetsClose({ action: 'count', token: p.token });
  expect(late).toMatchObject({ status: 409, noCount: true, error: 'The count was just closed.' });
  expect((await item(V(11))).recount_id).toBeNull();
  expect((await q(`SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = $2`, [recountId, V(11)]))).toHaveLength(0);
  // The count is open again (as after an Undo): the same waiting scan is answered.
  expect((await call(request, WH, { action: 'count', token: p.token })).status).toBe(200);
  expect((await item(V(11))).recount_site).toBe('manheim');

  const b = await call(request, WH, { action: 'vin', vin: R(8), site: 'manheim' });
  expect(b.state).toBe('blank');
  const lateAdd = await meetsClose({ action: 'add', token: b.token, reason: 'old_stock', shoe: { sku: SKU('K'), size: '13' } });
  expect(lateAdd).toMatchObject({ status: 409, noCount: true, error: 'The count was just closed.' });
  expect(await item(R(8))).toBeUndefined();
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [R(8)]))[0].status).toBe('available');
  expect((await call(request, WH, { action: 'skip', token: b.token })).status).toBe(200);
});

test('sold is not counted; shipped and not-in-the-system stickers ask for a new one', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'cristines_section');
  await scan(page, V(4));
  await expect(page.locator('.rcn-flash--err')).toContainText('SOLD');
  expect((await item(V(4))).recount_id).toBeNull();
  expect((await item(V(4))).status).toBe('sold');

  await scan(page, V(3));
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText('already shipped');
  await fresh.getByRole('button', { name: 'Cancel' }).click();
  expect((await item(V(3))).status).toBe('shipped');

  // A dated number no pair wears is NOT a blank sticker: numbers are never reused.
  await scan(page, V(8));
  await expect(fresh).toContainText('not in the system');
  await expect(page.locator('.rcn-ask')).toHaveCount(0);
  await fresh.getByRole('button', { name: 'Cancel' }).click();
  expect(await item(V(8))).toBeUndefined();
  await expect.poll(() => waiting(WH.username)).toBeUndefined();

  // Nobody scans a shelf any more.
  await scan(page, 'MAN-A-01-01');
  await expect(page.locator('.rcn-flash--err')).toContainText(/No need to scan the shelf|Scan the sticker \(VIN\) on the pair/);
});

test('an old shelf on file at another location is no longer a warning: a shelf does not say where a pair is', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  await scan(page, V(13));   // its old shelf is at Kready's Farm
  await expect(page.getByRole('button', { name: /Same shoe, same size/ })).toBeVisible();
  await expect(page.getByTestId('rcn-shelf-elsewhere')).toHaveCount(0);
  await page.getByRole('button', { name: /Cancel — this pair is not counted/ }).click();
  expect((await item(V(13))).recount_id).toBeNull();
  const same = await call(request, WH, { action: 'vin', vin: V(13), site: 'manheim' });
  expect(same.state).toBe('check'); expect(same.shelfElsewhere).toBeUndefined();
  await call(request, WH, { action: 'skip', token: same.token });
});

test('progress per location with new and old stock, an admin corrects a location, lists, and closing takes out only what nobody scanned — then Undo puts it back', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  // Counted: V1 + V7 (Up to Hill) · V9 + V11 + R1 + R2, the last two old stock (Manheim) ·
  // R4 + one of R5/R6 + R7, three replacements (Kready's Farm).
  const read = async () => (await (await request.get('/api/recount', { headers: auth(ADMIN) })).json()).progress;
  const progress = await read();
  expect(progress.counted).toBe(9);
  expect(progress.old_stock).toBe(2);
  expect(progress.new_stock).toBe(7);
  expect(progress.replaced).toBe(3);
  expect(progress.retired).toBe(3);
  expect(progress.shelves).toBeUndefined();
  const split = (p) => Object.fromEntries(p.sites.map((s) => [s.site, [s.pairs, s.new_stock, s.old_stock]]));
  expect(split(progress)).toEqual({ manheim: [4, 2, 2], up_to_hill: [2, 2, 0], kreadys_farm: [3, 3, 0] });
  // A replaced sticker is one pair, not two, in a person's tally.
  expect(progress.people.reduce((n, p) => n + p.pairs, 0)).toBe(9);
  // Sold, cancelled, never answered, box before the sticker: all on the not-counted list.
  expect(progress.refused).toBeGreaterThanOrEqual(4);
  // Nobody is left with a sticker waiting.
  expect((await q(`SELECT 1 FROM recount_pending WHERE recount_id = $1 AND answered_at IS NULL`, [recountId]))).toHaveLength(0);

  // The warehouse does not get the correction form, and cannot call it.
  const denied = await request.post('/api/recount', { headers: auth(WH), data: { action: 'move_site', id: recountId, username: WH.username, from: 'up_to_hill', to: 'manheim' } });
  expect(denied.status()).toBe(403);
  const bad = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'move_site', id: recountId, username: WH.username, from: 'up_to_hill', to: 'up_to_hill' } });
  expect(bad.status()).toBe(400);

  await loginAs(page, 'admin');
  await page.goto('/recount?tab=progress');
  await expect(page.locator('.rcn-tile.ok .rcn-tile-n').first()).toHaveText('9');
  await expect(page.getByTestId('rcn-new-stock')).toContainText('7');
  await expect(page.getByTestId('rcn-old-stock')).toContainText('2');
  const byLoc = page.getByLabel('By location');
  await expect(byLoc.getByRole('row', { name: /Manheim \(Main\)/ })).toContainText('4');
  await expect(byLoc.getByRole('row', { name: /Up to Hill/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pairs per location' })).toBeVisible();
  await expect(page.getByText(/shelves with a scan/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /per shelf/i })).toHaveCount(0);

  // The warehouse user counted two pairs with "Up to Hill" picked while standing in Cristine's Section.
  const fix = page.getByLabel('Correct a location');
  await fix.getByLabel('Who counted').selectOption(WH.username);
  await fix.getByLabel('Counted at').selectOption('up_to_hill');
  await fix.getByLabel('Move to').selectOption('cristines_section');
  // The pairs that person counted there are listed with a tick box each: move ONE, then the other
  // through the whole-location button (2026-12-17: the time window alone was a minute wide).
  const pickList = fix.getByTestId('rcn-move-list');
  await expect(pickList).toContainText(V(1)); await expect(pickList).toContainText(V(7));
  await expect(pickList).not.toContainText(V(9));                   // counted at another location
  await expect(fix.getByTestId('rcn-move-picked')).toBeDisabled();
  await pickList.getByLabel(`Tick ${V(1)}`).check();
  page.once('dialog', (d) => d.accept());
  await fix.getByTestId('rcn-move-picked').click();
  await expect(fix.locator('.rcn-flash--ok')).toContainText('Moved 1 pair (1 scan)');
  expect((await item(V(1))).recount_site).toBe('cristines_section');
  expect((await item(V(7))).recount_site).toBe('up_to_hill');   // not ticked: still where it was
  await fix.getByTestId('rcn-move-window').click();
  page.once('dialog', (d) => d.accept());
  await fix.getByRole('button', { name: 'Move these pairs' }).click();
  // Everything else that person did there goes with it: the pair, and the scans that were not counted.
  await expect(fix.locator('.rcn-flash--ok')).toContainText(/Moved 1 pair \(\d+ scans?\) to Cristine/);
  expect((await item(V(1))).recount_site).toBe('cristines_section');
  expect((await item(V(7))).recount_site).toBe('cristines_section');
  expect((await item(V(9))).recount_site).toBe('manheim');   // counted elsewhere: not touched
  const movedRows = await q(`SELECT note, site, user_name FROM recount_scans WHERE recount_id = $1 AND result = 'site_moved' ORDER BY id`, [recountId]);
  expect(movedRows).toHaveLength(2);
  const [moved] = movedRows;
  expect(moved.note).toContain('moved 1 pairs'); expect(moved.note).toContain('from Up to Hill to Cristine'); expect(moved.note).toContain('(1 picked pair)'); expect(moved.site).toBe('cristines_section');
  // The picking list is the admin's.
  expect((await request.get(`/api/recount/report?list=person_site&id=${recountId}&username=${WH.username}&site=manheim`, { headers: auth(WH) })).status()).toBe(403);
  const after = await read();
  expect(split(after)).toEqual({ manheim: [4, 2, 2], cristines_section: [2, 2, 0], kreadys_farm: [3, 3, 0] });
  expect(after.people.reduce((n, p) => n + p.pairs, 0)).toBe(9);   // the correction is not a pair
  await expect(byLoc.getByRole('row', { name: /Cristine/ })).toContainText('2');

  const list = async (name, user = ADMIN) => (await (await request.get(`/api/recount/report?list=${name}&id=${recountId}`, { headers: auth(user) })).json()).rows;
  const sites = await list('sites');
  expect(sites.find((r) => r.site === 'manheim')).toMatchObject({ pairs: 4, new_stock: 2, old_stock: 2 });
  const counted = await list('counted');
  expect(counted).toHaveLength(9);
  expect(counted.find((r) => r.vin === R(1))).toMatchObject({ site: 'manheim', old_stock: true });
  expect(counted.find((r) => r.vin === V(1))).toMatchObject({ site: 'cristines_section', old_stock: false, location_code: SHELF });
  expect(Number(counted.find((r) => r.vin === V(1)).cost)).toBe(50);
  expect((await list('counted', WH)).every((r) => r.cost == null)).toBeTruthy();     // cost is for admins
  const changes = await list('changes');
  expect(changes.find((r) => r.vin === R(4) && r.result === 'new_sticker')).toMatchObject({ reason: 'wrong_sticker', site: 'kreadys_farm', replaced_vin: V(2) });
  const refused = await list('refused');
  expect(refused.some((r) => /before the sticker/.test(r.note))).toBeTruthy();
  expect(refused.some((r) => r.note === 'sticker scanned, never answered' && r.vin === V(5))).toBeTruthy();
  expect((await request.get(`/api/recount/report?list=shelves&id=${recountId}`, { headers: auth(ADMIN) })).status()).toBe(400);

  const rem = await (await request.get(`/api/recount/report?list=remaining&id=${recountId}`, { headers: auth(ADMIN) })).json();
  const vins = rem.rows.map((r) => r.vin);
  expect(vins).toContain(V(5));
  for (const v of [V(1), V(3), V(4), V(7), V(9), V(11), R(1), R(2), R(4), R(7)]) expect(vins).not.toContain(v);

  const stale = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'CLOSE', expectNotFound: rem.rows.length + 1 } });
  expect(stale.status()).toBe(409);
  const noWord = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'yes', expectNotFound: rem.rows.length } });
  expect(noWord.status()).toBe(400);

  // A pre-sold pair is never in what a close takes out.
  expect(vins).not.toContain(V(12));
  expect(vins).toEqual(expect.arrayContaining([V(13), V(14)]));

  // On a developer's copy of production this would mark thousands of real pairs Missing.
  test.skip(rem.rows.length > 300, `${rem.rows.length} pairs in scope here — the close itself is exercised on CI's empty database`);
  // Under 90 % counted: CLOSE is not enough, the number of pairs coming out must be typed too.
  const g = await (await request.get('/api/recount', { headers: auth(ADMIN) })).json();
  expect(g.closing.check).toMatchObject({ blocked: null, needNumber: true });
  const noNumber = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'CLOSE', expectNotFound: rem.rows.length } });
  expect(noNumber.status()).toBe(400);
  expect((await noNumber.json()).needNumber).toBe(true);
  const wrongNumber = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'close', id: recountId, confirm: 'CLOSE', expectNotFound: rem.rows.length, confirmNumber: String(rem.rows.length + 5) } });
  expect(wrongNumber.status()).toBe(400);
  expect((await q('SELECT status FROM recounts WHERE id = $1', [recountId]))[0].status).toBe('open');

  await page.goto('/recount?tab=close');
  await expect(page.getByTestId('rcn-close-preview')).toContainText('In Stock');
  await expect(page.getByTestId('rcn-close-low')).toContainText('% of the pairs have been counted');
  await page.getByPlaceholder('CLOSE').fill('close');
  const closeBtn = page.getByRole('button', { name: /Close the count — take/ });
  await expect(closeBtn).toBeDisabled();                       // the number is not typed yet
  await page.getByTestId('rcn-close-number').fill(String(rem.rows.length));
  await closeBtn.click();
  await expect(page.getByLabel('Result')).toContainText('Not found');
  await expect(page.getByLabel('Result')).toContainText('Probably Sold');
  expect((await item(V(12))).status).toBe('pre_sold');          // not scanned, and left alone
  expect((await item(V(13))).status).toBe('missing');
  // While it is closed: V13's shelf is handed to another location, and V14 is sold.
  await q(`UPDATE locations SET site_key = 'manheim' WHERE code = $1`, [SHELF2]);
  await q(`UPDATE items SET status = 'sold' WHERE vin = $1`, [V(14)]);
  const e = await item(V(5));
  expect(e.status).toBe('missing'); expect(Number(e.recount_missing_id)).toBe(recountId);
  const a = await item(V(1));
  expect(a.status).toBe('in_stock'); expect(a.location_code).toBe(SHELF);
  expect((await item(R(1))).status).toBe('needs_shelf');      // counted with no shelf: the close leaves it alone
  expect((await item(V(4))).status).toBe('sold');
  // A scan against the closed count is refused.
  expect((await call(request, WH, { action: 'vin', vin: V(5), site: 'manheim' })).status).toBe(409);

  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Undo the close' }).click();
  await expect(page.getByLabel('Close the count')).toBeVisible();
  const back = await item(V(5));
  // It was "in stock" with no shelf on file; In Stock means on a shelf, so it comes back needing one.
  expect(back.status).toBe('needs_shelf'); expect(back.recount_missing_id).toBeNull();
  // The shelf moved to another location while the count was closed: the pair is back, but not on it.
  const m = await item(V(13));
  expect(m.status).toBe('needs_shelf'); expect(m.location_id).toBeNull();
  // The pair sold since is left as it is, and the admin is told which one.
  expect((await item(V(14))).status).toBe('sold');
  const undone = page.getByTestId('rcn-undone');
  await expect(undone).toContainText('1 pair was NOT put back');
  await expect(undone).toContainText(V(14));
  await expect(undone).toContainText('without the old shelf');
});

test('Discard throws the count away: counted marks cleared, added pairs kept, no current count left', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  const admin = (data) => request.post('/api/recount', { headers: auth(ADMIN), data });
  // Open again after the Undo above, with pairs counted in it.
  expect((await q('SELECT status FROM recounts WHERE id = $1', [recountId]))[0].status).toBe('open');
  const countedBefore = (await q('SELECT count(*)::int AS n FROM items WHERE recount_id = $1', [recountId]))[0].n;
  expect(countedBefore).toBeGreaterThan(0);
  expect((await item(R(1))).recount_site).toBe('manheim');

  // Admins only, and only with the word.
  expect((await request.post('/api/recount', { headers: auth(WH), data: { action: 'discard', id: recountId, confirm: 'DISCARD' } })).status()).toBe(403);
  expect((await admin({ action: 'discard', id: recountId, confirm: 'yes' })).status()).toBe(400);
  expect((await q('SELECT status FROM recounts WHERE id = $1', [recountId]))[0].status).toBe('open');

  await loginAs(page, 'admin');
  await page.goto('/recount?tab=close');
  const card = page.getByTestId('rcn-discard');
  const btn = card.getByRole('button', { name: 'Discard this count' });
  await expect(btn).toBeDisabled();
  await page.getByTestId('rcn-discard-word').fill('discard');
  await btn.click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('The count was discarded');
  // The page is back to "start a count": nothing is open, and the discarded one is not shown.
  await expect(page.getByLabel('Start a count')).toBeVisible();
  await expect(page.getByTestId('rcn-discard')).toHaveCount(0);

  const [rc] = await q('SELECT status, discarded_by, discarded_at FROM recounts WHERE id = $1', [recountId]);
  expect(rc.status).toBe('discarded'); expect(rc.discarded_by).toBe('Alex'); expect(rc.discarded_at).not.toBeNull();
  expect((await q('SELECT count(*)::int AS n FROM items WHERE recount_id = $1', [recountId]))[0].n).toBe(0);
  // What is true whatever happens to the count is kept: the pair made on a blank sticker, where
  // it was seen, and the wrong sticker that was retired.
  const made = await item(R(1));
  expect(made).toBeTruthy(); expect(made.recount_id).toBeNull(); expect(made.recount_site).toBe('manheim');
  expect(await item(V(2))).toBeUndefined();
  // The count is gone from the pairs' HISTORY: a pair it counted, and a pair it took out at the
  // close and put back at the Undo, carry no line about it any more…
  const lines = async (vin) => (await q(`SELECT e.type FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.details->>'recount' = $2`, [vin, String(recountId)])).map((r) => r.type);
  expect(await lines(V(1))).toEqual([]);
  expect(await lines(V(5))).toEqual([]);
  expect(await lines(V(13))).toEqual([]);
  // …except what still explains something true: the pair MADE at the count (it exists because of
  // it), the Probably Sold pair the count found, and the pair the Undo could not put back.
  expect(await lines(R(1))).toEqual(['recounted']);
  expect(await lines(V(7))).toEqual(['recounted']);
  expect(await lines(V(14))).toEqual(['recount_not_found']);
  // Where each counted pair was last seen goes back to what it was BEFORE this count (none, for
  // these): V1 was counted at Up to Hill and then moved to Cristine's Section by the correction.
  expect((await item(V(1))).recount_site).toBeNull();
  expect((await item(V(9))).recount_site).toBeNull();
  // The scan log stays as the record.
  expect((await q('SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1', [recountId]))[0].n).toBeGreaterThan(0);
  // Nothing more can be done with it.
  expect((await admin({ action: 'discard', id: recountId, confirm: 'DISCARD' })).status()).toBe(409);
  expect((await admin({ action: 'reopen', id: recountId })).status()).toBe(409);
  expect((await call(request, WH, { action: 'vin', vin: V(5), site: 'manheim' })).status).toBe(409);
  const cur = await (await request.get('/api/recount', { headers: auth(ADMIN) })).json();
  expect(cur.recount == null || cur.recount.id !== recountId).toBeTruthy();
});
