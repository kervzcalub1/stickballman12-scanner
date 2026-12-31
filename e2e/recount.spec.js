// Full warehouse recount (docs/context/recount.md). Drives the real screen at phone width:
// pick the location, then scan the BOX barcode, then the STICKER on it (2026-12-18). What must hold:
//   · nothing scans until a location is picked; it lives in ?site=, shows as a banner, survives
//     a refresh, and leaving a location you have counted at asks first;
//   · the order is box, then sticker, and the SYSTEM compares: the box's shoe + size against the
//     sticker's record. A match is counted at once with no tap; a sticker scanned before a box
//     is refused and logged; a second box while one is held is refused; "Skip this box" and a
//     refresh keep or drop the held box; "No barcode" is the way to the eye check for one pair;
//   · a MISMATCH waits (card with both sides): Scan again counts nothing, "The box is right — fix
//     the record" changes sku/size, keeps the sticker and counts, "This sticker belongs to another
//     pair" retires it for a new roll sticker;
//   · an eye check (no barcode, or one nobody knows): the counter must tap "Same shoe, same size"
//     (counted) or "Different shoe or size". Another scan while a card waits neither counts nor
//     drops the waiting pair — on the screen AND on the server;
//   · the scan WAITS ON THE SERVER (a token): no count / add / box / fix without it, the action
//     must fit what the scan found, the location recorded is the one the sticker was scanned at,
//     a refresh brings the card back, and a scan never answered is logged;
//   · counting records where (items.recount_site) and leaves the shelf and status alone
//     (Missing → needs a shelf);
//   · a blank roll sticker (old stock) after a box we can read is added and counted AT ONCE
//     (needs_shelf, no shelf, kind 'existing', cost blank); after a barcode nobody knows the
//     screen ASKS which shoe it is, and the pair is made only when the counter taps;
//   · "Different shoe or size" retires the old sticker (Deleted archive) and the pair is
//     counted under a NEW one — two phones doing it at once: one wins; a failure half way
//     leaves NOTHING behind (one transaction); two phones on one blank sticker: one wins and
//     the loser's scan is closed;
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
const VINS = Array.from({ length: 22 }, (_, i) => V(i + 1));
const SHELF2 = `E2E-RC2-${N}`;                  // a REAL shelf row, at Kready's Farm (V13 is on it)
const ROLLS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(R);
const R2 = (n) => `SBM-R-8${N}${n}`;           // a second run of roll stickers (8 digits, like R)
const ROLLS2 = [1, 2, 3, 4, 5, 6].map(R2);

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
  // Box-first pairs: P is the box every one of these is compared with (shoe P, size 9).
  await mk(15, 'P', '9', 'in_stock', SHELF + '-P');   // box matches its own sticker
  await mk(16, 'Q', '10', 'needs_shelf');             // sticker on shoe Q, box says P: Scan again
  await mk(17, 'S', '8', 'needs_shelf');              // box says P: "the box is right — fix the record"
  await mk(18, 'T', '12', 'needs_shelf');             // box says P: "this sticker belongs to another pair"
  await mk(19, 'P', '9', 'needs_shelf');              // shoe P size 9 by name, but NO barcode on record
  await q(`UPDATE items SET upc = NULL WHERE vin = $1`, [V(19)]);
  await mk(20, 'U', '7', 'needs_shelf');              // the screen's own match / mismatch / refresh rounds
  await mk(21, 'W', '6', 'needs_shelf');              // an unknown barcode, then this sticker: eye check
  await mk(22, 'X', '5', 'needs_shelf');              // API: a mismatch cannot be waved through
  await q(`INSERT INTO vin_stock (vin, status, printed_by) SELECT unnest($1::text[]), 'available', 'e2e'`, [[...ROLLS, ...ROLLS2]]);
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
  await q(`DELETE FROM inbound_issues WHERE sku LIKE $1`, [`E2E-RC-%${N}`]).catch(() => {});   // its events go with it
  await q('DELETE FROM locations WHERE code = $1', [SHELF2]).catch(() => {});
  await q(`DELETE FROM deleted_items WHERE vin = ANY($1) OR vin LIKE $2 OR vin LIKE $3`, [[...VINS, ...ROLLS, ...ROLLS2], `SBM-990101-9${N}%`, `SBM-R-_${N.slice(-5)}%`]);
  await q(`DELETE FROM vin_stock WHERE vin = ANY($1) OR vin LIKE $2 OR vin LIKE $3`, [[...ROLLS, ...ROLLS2], `SBM-R-_${N.slice(-5)}%`, `SBM-R-6__${N.slice(-3)}`]);
  await q(`DELETE FROM deleted_items WHERE vin LIKE $1`, [`SBM-R-6__${N.slice(-3)}`]).catch(() => {});
  await q(`DELETE FROM items WHERE vin LIKE $1`, [`SBM-R-6__${N.slice(-3)}`]).catch(() => {});
  await pool.end();
});

const scan = async (page, code) => {
  const box = page.getByLabel('Scan or type a code');
  await box.fill(code);
  await box.press('Enter');
};
// "No barcode on this box": the one way to the eye check from the screen. Per pair.
const noBarcode = async (page) => { await page.getByTestId('rcn-no-barcode').click(); await expect(page.getByTestId('rcn-nobox-next')).toBeVisible(); };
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

test('a counter adds a new location from the list and counts there at once; the same name again is not saved twice', async ({ page }) => {
  test.skip(!recountId, 'no count of our own is open');
  const NAME = `E2E Pod ${N}`;
  await loginAs(page, 'warehouse');
  await open(page);
  await page.getByTestId('recount-site').selectOption('__add__');
  await expect(page.getByTestId('recount-site-add')).toBeVisible();
  await expect(page.getByTestId('recount-site-name')).toBeFocused();
  await page.getByTestId('recount-site-save').click();                      // an empty name is not saved
  await expect(page.getByTestId('recount-site-add')).toContainText('Type the name of the location');
  await page.getByTestId('recount-site-name').fill(`  ${NAME}  `);
  await page.getByTestId('recount-site-name').press('Enter');
  await expect(page.getByTestId('recount-where')).toContainText(NAME);
  await expect(page.getByTestId('recount-site-add')).toHaveCount(0);
  const saved = await q('SELECT key, label FROM inbound_sites WHERE label = $1', [NAME]);
  expect(saved).toHaveLength(1);
  expect(new URL(page.url()).searchParams.get('site')).toBe(saved[0].key);
  await expect(page.getByLabel('Scan or type a code')).toBeFocused();       // the gun's next barcode lands in the scan field

  // The same name in other letters picks the saved one.
  await page.getByRole('button', { name: 'Change' }).click();
  await page.getByTestId('recount-site').selectOption('__add__');
  await page.getByTestId('recount-site-name').fill(NAME.toUpperCase());
  await page.getByTestId('recount-site-save').click();
  await expect(page.locator('.rcn-scan')).toContainText('is already in the list');
  expect(await q('SELECT 1 FROM inbound_sites WHERE lower(label) = lower($1)', [NAME])).toHaveLength(1);
  await q('DELETE FROM inbound_sites WHERE label = $1', [NAME]);
});

test('nothing is counted or made without a box and a sticker scan of your own: the API cannot skip the flow', async ({ request }) => {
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

  // A sticker with no box before it (and no "No barcode") is refused, and written down.
  const bare = await call(request, WH, { action: 'vin', vin: V(9), site: 'manheim' });
  expect(bare).toMatchObject({ status: 409, needBox: true });
  expect(bare.token).toBeUndefined();
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await q(`SELECT note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'refused'`, [recountId, V(9)])).map((r) => r.note)).toContain('sticker scanned before the box barcode');
  expect((await item(V(9))).recount_id).toBeNull();
  // The first box scan of a pair writes nothing: it is HELD by the screen.
  const heldBox = await call(request, WH, { action: 'box', upc: UPC(9), site: 'manheim' });
  expect(heldBox).toMatchObject({ status: 200, held: true, upc: UPC(9) });
  expect(heldBox.box).toMatchObject({ sku: SKU('I'), size: '9.5' });
  expect(await waiting(WH.username)).toBeUndefined();
  // A second box while one is held: refused by the server, and logged.
  const twoBoxes = await call(request, WH, { action: 'box', upc: UPC(10), site: 'manheim', holding: true });
  expect(twoBoxes).toMatchObject({ status: 409, holdingBox: true });
  expect((await q(`SELECT note FROM recount_scans WHERE recount_id = $1 AND upc = $2 AND result = 'refused'`, [recountId, UPC(10)])).map((r) => r.note)).toContain('a second box barcode scanned before the sticker of the first');

  // A scan is the scanner's own: another person cannot answer it. (No barcode: the eye check.)
  const mine = await call(request, WH, { action: 'vin', vin: V(9), site: 'manheim', noBox: true });
  expect(mine).toMatchObject({ status: 200, state: 'check', vin: V(9), site: 'manheim', eyeWhy: 'no_barcode' });
  expect(mine.token).toBeTruthy();
  expect((await call(request, WH2, { action: 'count', token: mine.token })).status).toBe(409);
  expect((await item(V(9))).recount_id).toBeNull();
  // The action must fit what the scan found: a live pair is not old stock, and is not "shipped".
  expect((await call(request, WH, { action: 'add', token: mine.token, reason: 'old_stock', shoe: { sku: SKU('Z'), size: '9' } })).status).toBe(409);
  expect((await call(request, WH, { action: 'add', token: mine.token, reason: 'shipped_on_shelf', newVin: R(9), shoe: { sku: SKU('Z'), size: '9' } })).status).toBe(409);

  // One waiting scan per person: another sticker is refused BY THE SERVER, and names the waiting one.
  const other = await call(request, WH, { action: 'vin', vin: V(5), site: 'manheim', noBox: true });
  expect(other).toMatchObject({ status: 409, answerFirst: true });
  expect(other.pending).toMatchObject({ vin: V(9), state: 'check', token: mine.token });
  // …and so is a box scanned while a card waits.
  expect(await call(request, WH, { action: 'box', upc: UPC(5), site: 'manheim' })).toMatchObject({ status: 409, answerFirst: true });
  // The same sticker again is the same waiting scan, not a second one.
  expect(await call(request, WH, { action: 'vin', vin: V(9), site: 'up_to_hill' })).toMatchObject({ status: 200, resumed: true, token: mine.token, site: 'manheim' });

  // "Same" tapped twice at once: counted once. The location is the one it was SCANNED at, whatever the tap says.
  const taps = await Promise.all([1, 2].map(() => call(request, WH, { action: 'count', token: mine.token, site: 'kreadys_farm' })));
  expect(taps.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(9)]))[0].n).toBe(1);
  expect((await item(V(9))).recount_site).toBe('manheim');
  expect(await waiting(WH.username)).toBeUndefined();          // answered: the next sticker can be scanned

  // A scan nobody answers in time: refused when it is used, and written down as never answered.
  const slow = await call(request, WH, { action: 'vin', vin: V(5), site: 'manheim', noBox: true });
  expect(slow.state).toBe('check');
  await q(`UPDATE recount_pending SET created_at = now() - interval '20 minutes' WHERE token = $1`, [slow.token]);
  expect((await call(request, WH, { action: 'count', token: slow.token })).status).toBe(409);
  expect((await item(V(5))).recount_id).toBeNull();
  expect((await q(`SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'refused' AND note = 'sticker scanned, never answered'`, [recountId, V(5)]))).toHaveLength(1);
  expect(await waiting(WH.username)).toBeUndefined();
});

test('location first; with no barcode a sticker is shown and must be answered; a refresh brings the card back; its shelf is not touched', async ({ page, request }) => {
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

  // A sticker before its box is refused on the screen; the step text says box first.
  await expect(page.getByTestId('rcn-step-box')).toContainText('barcode on the box');
  await scan(page, V(1));
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan the barcode on the box first');
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await item(V(1))).recount_id).toBeNull();

  // No barcode on the box: the sticker is SHOWN. Looking is not counting.
  await noBarcode(page);
  await scan(page, V(1));
  const card = page.getByLabel('Check this pair');
  await expect(card).toContainText(SKU('A'));
  await expect(card.locator('.rcn-size-num')).toHaveText('9');
  await expect(card.getByRole('button', { name: /Same shoe, same size/ })).toBeVisible();
  await expect(card.getByRole('button', { name: /Different shoe or size/ })).toBeVisible();
  await expect(card.getByTestId('rcn-eye-why')).toContainText('No barcode was scanned');
  expect((await item(V(1))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toEqual({ vin: V(1), state: 'check', site: 'up_to_hill' });
  // Nothing wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();

  // Another sticker (or a box) while the card waits: neither pair is counted, the card stays.
  await scan(page, V(7));
  await expect(page.locator('.rcn-flash--err')).toContainText('Finish this pair first');
  await scan(page, UPC(1));
  await expect(page.locator('.rcn-flash--err')).toContainText('Finish this pair first');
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

  await card.getByRole('button', { name: /Same shoe, same size/ }).click();
  await expect(page.locator('.rcn-flash--ok')).toContainText(/is counted/);
  await expect(card).toHaveCount(0);
  const a = await item(V(1));
  expect(Number(a.recount_id)).toBe(recountId);
  expect(a.recount_site).toBe('up_to_hill');
  expect(a.status).toBe('in_stock');
  expect(a.location_code).toBe(SHELF);                       // the shelf it had, untouched
  const [log] = await q(`SELECT site, location_code, checked_by FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(1)]);
  expect(log).toEqual({ site: 'up_to_hill', location_code: null, checked_by: 'eye' });

  // A Missing pair that turns up: back, with no shelf known.
  await noBarcode(page);
  await scan(page, V(7));
  await expect(card).toContainText(SKU('G'));
  await card.getByRole('button', { name: /Same shoe, same size/ }).click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('it is back in stock now');
  const g = await item(V(7));
  expect(g.status).toBe('needs_shelf'); expect(g.recount_site).toBe('up_to_hill'); expect(g.recount_missing_id).toBeNull();
  await expect(where).toContainText('You counted 2 here');

  // A card closed without an answer: the pair is NOT counted, and that is on record.
  await noBarcode(page);
  await scan(page, V(5));
  await expect(card).toContainText(SKU('E'));
  await card.getByRole('button', { name: /Cancel/ }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await q(`SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'refused' AND note LIKE '%cancelled without an answer'`, [recountId, V(5)])).length).toBe(1);
  expect((await item(V(5))).recount_id).toBeNull();
  await expect.poll(() => waiting(WH.username)).toBeUndefined();

  // A box barcode with no sticker yet is HELD (nothing written, no new-sticker offer); the server
  // writes nothing for it either.
  await scan(page, UPC(2));
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('B'));
  await expect(page.getByLabel('New sticker')).toHaveCount(0);
  expect(await waiting(WH.username)).toBeUndefined();
  await page.getByTestId('rcn-skip-box').click();
  await expect(page.getByTestId('rcn-held-box')).toHaveCount(0);
  await expect(page.getByTestId('rcn-step-box')).toBeVisible();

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
  await noBarcode(page);
  await scan(page, V(1));
  const again = page.getByLabel('Already counted');
  await expect(again).toContainText('at Up to Hill');
  await expect(again.getByRole('button', { name: /this shelf/i })).toHaveCount(0);
  await expect(again.getByRole('button', { name: /A second pair has this same sticker/ })).toBeVisible();
  await again.getByRole('button', { name: /Scanned twice/ }).click();
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(1)]))[0].n).toBe(1);
  expect((await item(V(1))).recount_site).toBe('up_to_hill');
  await expect.poll(() => waiting(WH.username)).toBeUndefined();
});

test('old stock: a blank sticker after a known box is added at once; after an unknown barcode the screen asks which shoe', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');

  // A blank sticker with no box before it is refused: nothing is made.
  await scan(page, R(1));
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan the barcode on the box first');
  expect(await item(R(1))).toBeUndefined();
  expect(await waiting(WH.username)).toBeUndefined();

  // The box first (a barcode our own stock knows: shoe A, size 9), then the blank sticker: the box
  // already said which shoe it is, so the pair is made on THAT sticker and counted at once.
  await scan(page, UPC(1));
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('A'));
  await scan(page, R(1));
  await expect(page.locator('.rcn-flash--ok')).toContainText('had no sticker, so it was added to our system and counted');
  await expect(page.locator('.rcn-flash--ok')).toContainText(R(1));
  expect(await waiting(WH.username)).toBeUndefined();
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

  // A barcode nobody knows: the sticker is blank, the shoe is not known, so the screen ASKS.
  const ask = page.locator('.rcn-ask');
  await scan(page, UPC(99));
  await expect(page.getByTestId('rcn-held-box')).toContainText('We do not know this barcode');
  await scan(page, R(2));
  await expect(ask).toContainText('This sticker is blank');
  await expect(ask).toContainText(R(2));
  expect(await item(R(2))).toBeUndefined();                   // nothing made yet
  // Another sticker while this one waits for its box is refused — and not counted.
  await scan(page, V(5));
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan the barcode on the box for sticker');
  expect((await item(V(5))).recount_id).toBeNull();
  // Old stock goes on the sticker that was scanned, no other.
  const [{ token }] = await q(`SELECT token FROM recount_pending WHERE recount_id = $1 AND username = $2 AND answered_at IS NULL`, [recountId, WH.username]);
  expect((await call(request, WH, { action: 'add', token, reason: 'old_stock', newVin: R(9), shoe: { sku: SKU('A'), size: '9' } })).status).toBe(409);
  expect(await item(R(9))).toBeUndefined();
  // A refresh here brings the old-stock card back too.
  await page.goto('/recount');
  await expect(ask).toContainText(R(2));

  // A barcode that names the shoe but not the size: the size is TAPPED, then the pair is confirmed.
  await page.route('**/api/recount/scan', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== 'box' || !body.token) return route.continue();
    return route.fulfill({ json: { ok: true, box: { sku: SKU('H'), size: null, name: 'E2E Recount H', image: null, upc: body.upc, via: 'e2e' } } });
  });
  await scan(page, UPC(99));
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText(SKU('H'));
  await expect(page.getByTestId('rcn-old-confirm-note')).toHaveCount(0);   // no size yet: nothing to confirm
  expect(await item(R(2))).toBeUndefined();
  await fresh.getByRole('button', { name: '8', exact: true }).click();
  expect(await item(R(2))).toBeUndefined();                    // the size tap does not make it either
  await expect(page.getByTestId('rcn-old-confirm-note')).toContainText('Nothing is added until you tap');
  await scan(page, V(5));
  await expect(page.locator('.rcn-flash--err')).toContainText('Tap “This is the pair”');
  expect(await item(R(2))).toBeUndefined();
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
  await noBarcode(page);
  await scan(page, V(2));
  const card = page.getByLabel('Check this pair');
  await expect(card).toContainText(SKU('B'));
  await card.getByRole('button', { name: /Different shoe or size/ }).click();
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText('This pair needs a new sticker');
  expect((await item(V(2))).recount_id).toBeNull();           // not counted, not removed yet

  await scan(page, UPC(3));                                   // inside the replacement a box IS accepted: shoe C, size 11
  await expect(fresh).toContainText(SKU('C'));
  await expect(fresh).toContainText(V(2));                    // "peel off or cover the old sticker …"
  expect(await item(V(2))).toBeTruthy();
  await scan(page, V(5));                                     // an old sticker is not a new one
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan a fresh sticker from the roll');
  await scan(page, R(1));                                     // a roll sticker that is on a pair already: take another
  await expect(page.locator('.rcn-flash--err')).toContainText('already on another pair');
  await expect(fresh).toContainText(SKU('C'));                // the pair still waits
  await scan(page, R(4));
  await expect(page.locator('.rcn-flash--ok')).toContainText(`new sticker ${R(4)}`);
  await expect(page.locator('.rcn-flash--ok')).toContainText(`old sticker ${V(2)} was removed`);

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
  const late = await call(request, WH, { action: 'vin', vin: V(1), site: 'kreadys_farm', noBox: true });
  expect(late.state).toBe('already');
  expect((await call(request, WH, { action: 'add', token: late.token, reason: 'wrong_sticker', newVin: R(9), shoe: { sku: SKU('A'), size: '9.5' } })).status).toBe(409);
  expect((await call(request, WH, { action: 'skip', token: late.token })).status).toBe(200);
  expect(await item(V(1))).toBeTruthy();

  // Two phones replacing the same wrong sticker: one wins, one pair is made; the same shoe keeps its cost.
  const [p1, p2] = await Promise.all([WH, WH2].map((u) => call(request, u, { action: 'vin', vin: V(6), site: 'kreadys_farm', noBox: true })));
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
  const blank = await call(request, WH, { action: 'vin', vin: R(9), site: 'manheim', noBox: true });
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
  const p = await call(request, WH, { action: 'vin', vin: V(10), site: 'kreadys_farm', noBox: true });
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
  const p = await call(request, WH, { action: 'vin', vin: V(11), site: 'manheim', noBox: true });
  expect(p.state).toBe('check');
  const late = await meetsClose({ action: 'count', token: p.token });
  expect(late).toMatchObject({ status: 409, noCount: true, error: 'The count was just closed.' });
  expect((await item(V(11))).recount_id).toBeNull();
  expect((await q(`SELECT 1 FROM recount_scans WHERE recount_id = $1 AND vin = $2`, [recountId, V(11)]))).toHaveLength(0);
  // The count is open again (as after an Undo): the same waiting scan is answered.
  expect((await call(request, WH, { action: 'count', token: p.token })).status).toBe(200);
  expect((await item(V(11))).recount_site).toBe('manheim');

  const b = await call(request, WH, { action: 'vin', vin: R(8), site: 'manheim', noBox: true });
  expect(b.state).toBe('blank');
  const lateAdd = await meetsClose({ action: 'add', token: b.token, reason: 'old_stock', shoe: { sku: SKU('K'), size: '13' } });
  expect(lateAdd).toMatchObject({ status: 409, noCount: true, error: 'The count was just closed.' });
  expect(await item(R(8))).toBeUndefined();
  expect((await q('SELECT status FROM vin_stock WHERE vin = $1', [R(8)]))[0].status).toBe('available');
  expect((await call(request, WH, { action: 'skip', token: b.token })).status).toBe(200);
});

test('sold / shipped with no barcode: the counter is asked, "No" leaves it and counts nothing; not-in-the-system stickers ask for a new one', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'cristines_section');
  await noBarcode(page);
  await scan(page, V(4));
  await expect(page.getByTestId('rcn-returned')).toBeVisible();
  await page.getByTestId('rcn-returned-no').click();
  await expect(page.locator('.rcn-flash--warn')).toContainText(/Alex or Karon/);   // the counter is told where the pair goes
  expect((await item(V(4))).recount_id).toBeNull();
  expect((await item(V(4))).status).toBe('sold');
  await expect.poll(() => waiting(WH.username)).toBeUndefined();

  await noBarcode(page);
  await scan(page, V(3));
  await expect(page.getByTestId('rcn-returned')).toBeVisible();
  await page.getByTestId('rcn-returned-no').click();
  expect((await item(V(3))).status).toBe('shipped');
  expect((await item(V(3))).recount_id).toBeNull();
  const fresh = page.getByLabel('New sticker');

  // A dated number no pair wears is NOT a blank sticker: numbers are never reused.
  await noBarcode(page);
  await scan(page, V(8));
  await expect(fresh).toContainText('not in our system');
  await expect(page.locator('.rcn-ask')).toHaveCount(0);
  await fresh.getByRole('button', { name: 'Cancel' }).click();
  expect(await item(V(8))).toBeUndefined();
  await expect.poll(() => waiting(WH.username)).toBeUndefined();

  // Nobody scans a shelf any more.
  await scan(page, 'MAN-A-01-01');
  await expect(page.locator('.rcn-flash--err')).toContainText(/not a box barcode and it is not a sticker/);
});

test('an old shelf on file at another location is no longer a warning: a shelf does not say where a pair is', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  await noBarcode(page);
  await scan(page, V(13));   // its old shelf is at Kready's Farm
  await expect(page.getByRole('button', { name: /Same shoe, same size/ })).toBeVisible();
  await expect(page.getByTestId('rcn-shelf-elsewhere')).toHaveCount(0);
  await page.getByRole('button', { name: /Cancel. This pair is NOT counted/i }).click();
  expect((await item(V(13))).recount_id).toBeNull();
  const same = await call(request, WH, { action: 'vin', vin: V(13), site: 'manheim', noBox: true });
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
  expect(refused.some((r) => /before the box barcode/.test(r.note))).toBeTruthy();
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

const bareDigits = (u) => String(u || '').replace(/\D/g, '').replace(/^0+/, '');

test('box first, API: a match counts with no tap; a mismatch cannot be waved through; a blank sticker after a known box is old stock at once', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  const eventsOf = async (vin) => (await q(`SELECT e.type FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 ORDER BY e.id`, [vin])).map((r) => r.type);

  // On an empty database the Close + Undo test above has run: V(15) was taken out and put back
  // (as needs_shelf, its made-up shelf code is not a real shelf). Put it as it was seeded, so
  // this test reads the same whether or not the close ran.
  await q(`UPDATE items SET status = 'in_stock', location_code = $2, recount_missing_id = NULL WHERE vin = $1 AND recount_id IS NULL`, [V(15), `${SHELF}-P`]);
  // MATCH: the very barcode on the record. Counted in the same call, no waiting scan, shelf and status untouched.
  const m = await call(request, WH, { action: 'vin', vin: V(15), site: 'manheim', upc: UPC(15) });
  expect(m).toMatchObject({ status: 200, state: 'counted', checked: 'box', vin: V(15) });
  expect(m.token).toBeUndefined();
  expect(await waiting(WH.username)).toBeUndefined();
  const p15 = await item(V(15));
  expect(Number(p15.recount_id)).toBe(recountId); expect(p15.recount_site).toBe('manheim');
  expect(p15.status).toBe('in_stock'); expect(p15.location_code).toBe(`${SHELF}-P`);
  expect((await q(`SELECT checked_by FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(15)]))[0].checked_by).toBe('box');
  // Counted twice: the second scan says so and counts nothing more.
  const again = await call(request, WH, { action: 'vin', vin: V(15), site: 'manheim', upc: UPC(15) });
  expect(again).toMatchObject({ status: 200, state: 'already' });
  expect(await call(request, WH, { action: 'skip', token: again.token })).toMatchObject({ status: 200 });

  // MATCH by shoe + size (this pair has no barcode on record): counted, and the barcode is kept on it.
  expect((await item(V(19))).upc).toBeNull();
  const m2 = await call(request, WH, { action: 'vin', vin: V(19), site: 'manheim', upc: UPC(15) });
  expect(m2).toMatchObject({ status: 200, state: 'counted', checked: 'box' });
  expect(bareDigits((await item(V(19))).upc)).toBe(bareDigits(UPC(15)));

  // MISMATCH: sticker on shoe X (size 5), box says P (size 9). Nothing counted, the scan waits.
  const mm = await call(request, WH, { action: 'vin', vin: V(22), site: 'manheim', upc: UPC(15) });
  expect(mm).toMatchObject({ status: 200, state: 'mismatch' });
  expect(mm.item).toMatchObject({ sku: SKU('X'), size: '5' });
  expect(mm.box).toMatchObject({ sku: SKU('P'), size: '9' });
  expect((await item(V(22))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toMatchObject({ vin: V(22), state: 'mismatch' });
  expect((await q(`SELECT note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'refused'`, [recountId, V(22)]))[0].note).toContain('do not match');
  // The eye-check tap does not fit a mismatch; neither does making old stock; another person cannot fix it.
  expect((await call(request, WH, { action: 'count', token: mm.token })).status).toBe(409);
  expect((await call(request, WH, { action: 'add', token: mm.token, reason: 'old_stock', shoe: { sku: SKU('P'), size: '9' } })).status).toBe(409);
  expect((await call(request, WH2, { action: 'fix', token: mm.token })).status).toBe(409);
  expect((await item(V(22))).recount_id).toBeNull(); expect((await item(V(22))).sku).toBe(SKU('X'));
  // Another sticker while it waits: refused, the waiting scan is named.
  expect(await call(request, WH, { action: 'vin', vin: V(21), site: 'manheim', upc: UPC(15) })).toMatchObject({ status: 409, answerFirst: true });
  // Scan again: nothing counted, the scan is closed, and no second "not counted" line is written for it.
  expect((await call(request, WH, { action: 'skip', token: mm.token })).status).toBe(200);
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await item(V(22))).recount_id).toBeNull();
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2`, [recountId, V(22)]))[0].n).toBe(1);
  expect((await call(request, WH, { action: 'fix', token: mm.token })).status).toBe(409);   // closed: stale

  // "fix" only answers a mismatch: an eye-check scan cannot be turned into a record change.
  const eye = await call(request, WH, { action: 'vin', vin: V(22), site: 'manheim', noBox: true });
  expect(eye.state).toBe('check');
  expect((await call(request, WH, { action: 'fix', token: eye.token })).status).toBe(409);
  expect((await call(request, WH, { action: 'skip', token: eye.token })).status).toBe(200);

  // BLANK sticker after a box we can read: old stock, added and counted in one call.
  const old = await call(request, WH, { action: 'vin', vin: R2(2), site: 'manheim', upc: UPC(15) });
  expect(old).toMatchObject({ status: 200, state: 'added', vin: R2(2) });
  expect(old.shoe).toMatchObject({ sku: SKU('P'), size: '9' });
  const o = await item(R2(2));
  expect(o.sku).toBe(SKU('P')); expect(o.size).toBe('9'); expect(o.status).toBe('needs_shelf'); expect(Number(o.recount_id)).toBe(recountId);
  expect((await q('SELECT kind FROM batches WHERE id = $1', [o.batch_id]))[0].kind).toBe('existing');
  expect(await waiting(WH.username)).toBeUndefined();
  expect(await eventsOf(R2(2))).toEqual(['scanned', 'counted', 'recounted']);

  // BLANK sticker after a barcode nobody knows: the scan waits and asks which shoe.
  const unk = await call(request, WH, { action: 'vin', vin: R2(3), site: 'manheim', upc: UPC(98) });
  expect(unk).toMatchObject({ status: 200, state: 'blank' });
  expect(await item(R2(3))).toBeUndefined();
  expect((await call(request, WH, { action: 'skip', token: unk.token })).status).toBe(200);

  // An unknown barcode on a pair that has a sticker: the counter checks by eye (Same counts it).
  const eye2 = await call(request, WH, { action: 'vin', vin: V(21), site: 'manheim', upc: UPC(98) });
  expect(eye2).toMatchObject({ status: 200, state: 'check', eyeWhy: 'barcode_unknown' });
  expect((await call(request, WH, { action: 'count', token: eye2.token })).status).toBe(200);
  expect((await q(`SELECT checked_by FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(21)]))[0].checked_by).toBe('eye');

  // Two phones, one blank sticker: one wins; the loser's scan is CLOSED, so it can scan on at once.
  const [w1, w2] = await Promise.all([WH, WH2].map((u) => call(request, u, { action: 'vin', vin: R2(4), site: 'manheim', noBox: true })));
  expect([w1.state, w2.state]).toEqual(['blank', 'blank']);
  const race = await Promise.all([[WH, w1], [WH2, w2]].map(([u, w]) => call(request, u, { action: 'add', token: w.token, reason: 'old_stock', shoe: { sku: SKU('P'), size: '9' } })));
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(race.find((r) => r.status === 409).stale).toBe(true);
  expect((await q('SELECT count(*)::int AS n FROM items WHERE vin = $1', [R2(4)]))[0].n).toBe(1);
  expect(await waiting(WH.username)).toBeUndefined();
  expect(await waiting(WH2.username)).toBeUndefined();
});

test('box first, screen: match counts with no tap, a held box survives a refresh, a second box is refused, a mismatch shows both sides', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');

  // MATCH: box, then its own sticker. Counted at once, no card.
  await scan(page, UPC(20));
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('U'));
  await scan(page, V(20));
  await expect(page.locator('.rcn-flash--ok')).toContainText(/is counted/);
  await expect(page.getByLabel('Check this pair')).toHaveCount(0);
  expect(Number((await item(V(20))).recount_id)).toBe(recountId);
  await expect(page.getByTestId('rcn-held-box')).toHaveCount(0);

  // A held box survives a refresh; a second box is refused and the first stays.
  await scan(page, UPC(15));
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('P'));
  await page.reload();                                                  // (?site= stays in the address)
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('P'));
  await scan(page, UPC(16));
  await expect(page.locator('.rcn-flash--err')).toContainText('already scanned a box');
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('P'));
  await expect(page.getByTestId('rcn-held-box')).not.toContainText(SKU('Q'));

  // MISMATCH: box P, sticker on shoe Q. Both sides are shown, nothing is counted.
  await scan(page, V(16));
  const mm = page.getByTestId('rcn-mismatch');
  await expect(mm).toBeVisible();
  await expect(mm.locator('[data-side="box"]')).toContainText(SKU('P'));
  await expect(mm.locator('[data-side="sticker"]')).toContainText(SKU('Q'));
  await expect(mm.locator('[data-side="sticker"]')).toContainText(V(16));
  expect((await item(V(16))).recount_id).toBeNull();
  // Another scan meanwhile counts nothing, a refresh brings the card back.
  await scan(page, V(21));
  await expect(page.locator('.rcn-flash--err')).toContainText('Finish this pair first');
  await page.goto('/recount');
  await expect(mm).toBeVisible();
  // Scan again: nothing counted, the card is gone, the box is not held any more.
  await mm.getByTestId('rcn-scan-again').click();
  await expect(mm).toHaveCount(0);
  await expect.poll(() => waiting(WH.username)).toBeUndefined();
  expect((await item(V(16))).recount_id).toBeNull(); expect((await item(V(16))).sku).toBe(SKU('Q'));
  await expect(page.getByTestId('rcn-held-box')).toHaveCount(0);

  // Skip this box: dropped, the next scan must be a box again.
  await scan(page, UPC(15));
  await page.getByTestId('rcn-skip-box').click();
  await expect(page.getByTestId('rcn-held-box')).toHaveCount(0);
  await scan(page, V(16));
  await expect(page.locator('.rcn-flash--err')).toContainText('Scan the barcode on the box first');
  expect((await item(V(16))).recount_id).toBeNull();

  // An unknown barcode: held, then the sticker is checked by eye with the reason on the card.
  await page.route('**/api/recount/scan', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action !== 'box' || body.token) return route.continue();
    return route.fulfill({ json: { ok: true, held: true, upc: body.upc, box: null } });
  });
  await scan(page, UPC(98));
  await page.unroute('**/api/recount/scan');
  await expect(page.getByTestId('rcn-held-box')).toContainText('We do not know this barcode');
  await scan(page, V(16));
  await expect(page.getByLabel('Check this pair')).toContainText(SKU('Q'));
  await expect(page.getByTestId('rcn-eye-why')).toContainText('could not tell which shoe');
  await page.getByLabel('Check this pair').getByRole('button', { name: /Cancel/ }).click();
  await expect(page.getByLabel('Check this pair')).toHaveCount(0);
});

test('box first, screen: "the box is right" fixes the record and keeps the sticker; "this sticker belongs to another pair" gives a new one', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  const before = (await q(`SELECT count(*)::int AS n FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1`, [V(17)]))[0].n;

  // FIX THE RECORD: V17 is shoe S size 8; the box says P size 9.
  await scan(page, UPC(15));
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('P'));   // the box is held before the sticker is scanned
  await scan(page, V(17));
  const mm = page.getByTestId('rcn-mismatch');
  await expect(mm.locator('[data-side="sticker"]')).toContainText(SKU('S'));
  await mm.getByTestId('rcn-fix-record').click();
  await expect(page.locator('.rcn-flash--ok')).toContainText('The system corrected our record to the shoe and size on the box');
  await expect(mm).toHaveCount(0);
  const fx = await item(V(17));
  expect(fx.sku).toBe(SKU('P')); expect(fx.size).toBe('9');            // the box's shoe and size
  expect(fx.vin).toBe(V(17));                                           // the sticker stays
  expect(Number(fx.recount_id)).toBe(recountId); expect(fx.recount_site).toBe('manheim');
  expect(fx.status).toBe('needs_shelf');
  expect((await q(`SELECT count(*)::int AS n FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1`, [V(17)]))[0].n).toBeGreaterThan(before + 1);   // the change + the count are on its history
  const [fl] = await q(`SELECT checked_by, note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(17)]);
  expect(fl.checked_by).toBe('box_fixed'); expect(fl.note).toContain('record fixed from the box');
  expect(await waiting(WH.username)).toBeUndefined();

  await page.waitForTimeout(1300);                                      // the same code inside 1.2 s is a double trigger
  // ANOTHER PAIR'S STICKER: V18 is shoe T size 12, the box says P size 9. The pair in hand is P: a new roll sticker.
  await scan(page, UPC(15));
  await expect(page.getByTestId('rcn-held-box')).toContainText(SKU('P'));
  await scan(page, V(18));
  await expect(mm.locator('[data-side="sticker"]')).toContainText(SKU('T'));
  await mm.getByTestId('rcn-new-sticker').click();
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText(SKU('P'));                          // pre-filled from the box
  expect((await item(V(18))).recount_id).toBeNull();                    // nothing yet
  await scan(page, R2(1));
  await expect(page.locator('.rcn-flash--ok')).toContainText(`new sticker ${R2(1)}`);
  expect(await item(V(18))).toBeUndefined();
  const [gone] = await q('SELECT reason, status FROM deleted_items WHERE vin = $1', [V(18)]);
  expect(gone.reason).toContain('Wrong sticker at recount');
  const n = await item(R2(1));
  expect(n.sku).toBe(SKU('P')); expect(n.size).toBe('9'); expect(n.status).toBe('needs_shelf'); expect(Number(n.recount_id)).toBe(recountId);
  expect((await q(`SELECT result, reason FROM recount_scans WHERE recount_id = $1 AND vin = ANY($2) AND result IN ('new_sticker','retired') ORDER BY id`, [recountId, [R2(1), V(18)]])).map((r) => `${r.result}:${r.reason || ''}`))
    .toEqual(['new_sticker:wrong_sticker', 'retired:wrong_sticker']);
  expect(await waiting(WH.username)).toBeUndefined();
});

// ───────────────────────── 2026-12-22 round 2: returned, issue / set aside, conflict, sticker fixes, no box ─────────────────────────
// These run on the count the earlier tests left open. Pairs are seeded here (their own shoes and
// barcodes), so none of the counts asserted above are touched.
const RS = (k) => `SBM-R-${k}${N.slice(-5)}`;                       // a six-digit roll sticker, one per k
const seed2 = async (n, x, size, status, extra = {}) => {
  const vin = extra.vin || V(n); const upc = extra.upc === undefined ? UPC(n) : extra.upc;
  await q(`INSERT INTO items (vin, batch_id, name, sku, size, upc, status, with_box, source, created_by, created_at, cost)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'manual','e2e', coalesce($9::timestamptz, now() - interval '1 day'), 50)`,
  [vin, batchId, `E2E Recount ${x}`, SKU(x), size, upc, status, extra.withBox ?? true, extra.createdAt || null]);
  return vin;
};
const blankStickers = (...vins) => q(`INSERT INTO vin_stock (vin, status, printed_by) SELECT unnest($1::text[]), 'available', 'e2e'`, [vins]);
const scanV = (request, user, vin, extra = {}) => call(request, user, { action: 'vin', vin, site: 'manheim', ...extra });
const lastScan = async (vin, result) => (await q(`SELECT * FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = $3 ORDER BY id DESC LIMIT 1`, [recountId, vin, result]))[0];

test('sold / shipped pair in a hand: wrong box refused, the right box asks, Yes = returned (same VIN), No leaves it; already + another box carries the box', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seed2(31, 'RA', '9', 'sold');
  await seed2(32, 'RB', '10', 'in_stock');
  await seed2(33, 'RC', '8', 'shipped', { upc: null });
  await seed2(34, 'RD', '7', 'sold', { upc: null });

  // sold + a box that is ANOTHER shoe (2026-12-23): a waiting scan 'sold_other'. Nothing fits it but
  // "it is an order" (skip) or a pair made on a fresh sticker; the sold record is never touched.
  const gm = await scanV(request, WH, V(31), { upc: UPC(32) });
  expect(gm).toMatchObject({ status: 200, state: 'sold_other', was: 'sold' });
  expect(gm.box).toMatchObject({ sku: SKU('RB') });
  expect(await waiting(WH.username)).toMatchObject({ vin: V(31), state: 'sold_other' });
  for (const a of ['count', 'returned', 'aside', 'gs_convert'])
    expect((await call(request, WH, { action: a, token: gm.token })).status, a).toBe(409);
  expect((await call(request, WH, { action: 'add', token: gm.token, reason: 'wrong_sticker', newVin: R2(6), shoe: { sku: SKU('RB'), size: '10' } })).status).toBe(409);
  expect((await call(request, WH2, { action: 'skip', token: gm.token })).status).toBe(409);   // not somebody else's
  expect(await waiting(WH.username)).toMatchObject({ vin: V(31), state: 'sold_other' });
  expect((await call(request, WH, { action: 'skip', token: gm.token })).status).toBe(200);
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await lastScan(V(31), 'refused')).note).toContain('it is an order');
  expect((await item(V(31))).status).toBe('sold');
  expect((await item(V(31))).recount_id).toBeNull();

  // the right box: the counter is asked.
  const ask = await scanV(request, WH, V(31), { upc: UPC(31) });
  expect(ask).toMatchObject({ status: 200, state: 'returned_ask', was: 'sold', checked: 'box' });
  expect(await waiting(WH.username)).toMatchObject({ vin: V(31), state: 'returned_ask' });
  // the eye-check tap and the wrong actions do not fit it; nobody else can answer it
  expect((await call(request, WH, { action: 'count', token: ask.token })).status).toBe(409);
  expect((await call(request, WH, { action: 'aside', token: ask.token })).status).toBe(409);
  expect((await call(request, WH2, { action: 'returned', token: ask.token })).status).toBe(409);
  expect((await item(V(31))).status).toBe('sold');
  const yes = await call(request, WH, { action: 'returned', token: ask.token });
  expect(yes).toMatchObject({ status: 200, state: 'counted', returned: 'sold', vin: V(31) });
  const r31 = await item(V(31));
  expect(r31.status).toBe('returned'); expect(Number(r31.recount_id)).toBe(recountId); expect(r31.recount_site).toBe('manheim');
  const row = await lastScan(V(31), 'counted');
  expect(row.checked_by).toBe('box'); expect(row.note).toContain('record said sold');
  expect((await q(`SELECT details FROM item_events WHERE item_id = $1 AND type = 'recounted'`, [r31.id])).some((e) => e.details.returned === true)).toBeTruthy();
  expect(await waiting(WH.username)).toBeUndefined();
  // answering twice counts nothing more
  expect((await call(request, WH, { action: 'returned', token: ask.token })).status).toBe(409);
  expect((await q(`SELECT count(*)::int AS n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, V(31)]))[0].n).toBe(1);

  // ALREADY counted, and this time the box in hand is another shoe: the card carries the box.
  const al = await scanV(request, WH, V(31), { upc: UPC(32) });
  expect(al).toMatchObject({ status: 200, state: 'already' });
  expect(al.box).toMatchObject({ sku: SKU('RB') });
  expect((await call(request, WH, { action: 'skip', token: al.token })).status).toBe(200);

  // shipped, no barcode: asked by eye; "No" leaves it, logs it, counts nothing.
  const ey = await scanV(request, WH, V(33), { noBox: true });
  expect(ey).toMatchObject({ status: 200, state: 'returned_ask', was: 'shipped', checked: 'eye' });
  expect((await call(request, WH, { action: 'skip', token: ey.token })).status).toBe(200);
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await item(V(33))).status).toBe('shipped'); expect((await item(V(33))).recount_id).toBeNull();
  expect((await lastScan(V(33), 'refused')).note).toBe('record says shipped: left where it is, not counted');
  expect((await call(request, WH, { action: 'skip', token: ey.token })).status).toBe(409);   // closed: stale
  // shipped, "Yes": same VIN, back to returned (eye)
  const ey2 = await scanV(request, WH, V(33), { noBox: true });
  expect((await call(request, WH, { action: 'returned', token: ey2.token })).status).toBe(200);
  expect((await item(V(33))).status).toBe('returned');
  expect((await lastScan(V(33), 'counted')).checked_by).toBe('eye');

  // the pair is sold AGAIN under a waiting card: the answer is stale, nothing counted, scan closed
  const ey3 = await scanV(request, WH, V(34), { noBox: true });
  await q(`UPDATE items SET status = 'shipped' WHERE vin = $1`, [V(34)]);
  expect((await call(request, WH, { action: 'returned', token: ey3.token })).status).toBe(409);
  expect((await item(V(34))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toBeUndefined();
});

test('"No box" for one pair: an existing pair is counted as no_box, a returned one too, a pair made on a blank sticker is created no_box', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seed2(35, 'NB', '9', 'needs_shelf');
  await seed2(36, 'NC', '9', 'sold', { upc: null });
  await seed2(37, 'ND', '9', 'needs_shelf');                       // the box barcode names it; matched by box
  await seed2(38, 'NE', '10', 'in_stock', { upc: UPC(38) });       // a blank-sticker pair of this shoe is made below
  await blankStickers(RS(1));

  const a = await scanV(request, WH, V(35), { noBox: true, noBoxPair: true });
  expect(a).toMatchObject({ status: 200, state: 'check', noBoxPair: true });
  const ac = await call(request, WH, { action: 'count', token: a.token });
  expect(ac.status).toBe(200);
  const p35 = await item(V(35));
  expect(p35.status).toBe('no_box'); expect(p35.with_box).toBe(false); expect(Number(p35.recount_id)).toBe(recountId);

  const b = await scanV(request, WH, V(37), { upc: UPC(37), noBoxPair: true });
  expect(b).toMatchObject({ status: 200, state: 'counted', checked: 'box' });
  expect(b.note).toMatch(/LEFT shoe/);
  expect((await item(V(37))).status).toBe('no_box');

  const c = await scanV(request, WH, V(36), { noBox: true, noBoxPair: true });
  expect(c).toMatchObject({ state: 'returned_ask', noBoxPair: true });
  expect((await call(request, WH, { action: 'returned', token: c.token })).status).toBe(200);
  const p36 = await item(V(36));
  expect(p36.status).toBe('no_box'); expect(p36.with_box).toBe(false);

  const d = await scanV(request, WH, RS(1), { upc: UPC(38), noBoxPair: true });
  expect(d).toMatchObject({ status: 200, state: 'added', counted: { status: 'no_box' } });
  expect(d.note).toMatch(/LEFT shoe/);
  const made = await item(RS(1));
  expect(made.status).toBe('no_box'); expect(made.with_box).toBe(false); expect(made.sku).toBe(SKU('NE'));
  // without the switch the same boxed pair is NOT made no_box
  await seed2(39, 'NF', '9', 'needs_shelf');
  expect((await scanV(request, WH, V(39), { upc: UPC(39) })).state).toBe('counted');
  expect((await item(V(39))).status).toBe('needs_shelf'); expect((await item(V(39))).with_box).toBe(true);
});

test('held for an issue: Verified counts and stays held; Set aside is open until decided; Close waits; a normal count also settles it', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  const ids = {};
  for (const [n, x] of [[40, 'I1'], [41, 'I2'], [42, 'I3'], [43, 'I4'], [44, 'I5']]) { await seed2(n, x, '9', 'issue'); ids[n] = V(n); }
  const asideNow = async () => (await (await request.get('/api/recount', { headers: auth(ADMIN) })).json()).progress.aside;

  // box agrees: issue_ask (checked box); Verified = counted, status stays issue
  const a = await scanV(request, WH, V(40), { upc: UPC(40) });
  expect(a).toMatchObject({ status: 200, state: 'issue_ask', checked: 'box' });
  expect((await call(request, WH, { action: 'returned', token: a.token })).status).toBe(409);
  const ac = await call(request, WH, { action: 'count', token: a.token });
  expect(ac.status).toBe(200);
  const p40 = await item(V(40));
  expect(p40.status).toBe('issue'); expect(Number(p40.recount_id)).toBe(recountId);
  expect((await lastScan(V(40), 'counted')).checked_by).toBe('box');

  // eye: set aside, not counted, listed
  const b = await scanV(request, WH, V(41), { noBox: true });
  expect(b).toMatchObject({ state: 'issue_ask', checked: 'eye' });
  const bs = await call(request, WH, { action: 'aside', token: b.token });
  expect(bs).toMatchObject({ status: 200, state: 'set_aside' });
  expect((await item(V(41))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toBeUndefined();
  let aside = await asideNow();
  expect(aside.map((r) => r.vin)).toEqual([V(41)]);
  expect(aside[0]).toMatchObject({ sku: SKU('I2'), size: '9' });

  // it can be scanned again (still not counted) and set aside again: still ONE open row
  const b2 = await scanV(request, WH, V(41), { noBox: true });
  expect(b2.state).toBe('issue_ask');
  expect((await call(request, WH, { action: 'aside', token: b2.token })).status).toBe(200);
  expect((await asideNow()).length).toBe(1);

  // cancel = skip: not counted, not open, logged
  const c = await scanV(request, WH, V(42), { noBox: true });
  expect((await call(request, WH, { action: 'skip', token: c.token })).status).toBe(200);
  expect((await lastScan(V(42), 'refused')).note).toContain('held for an issue');
  expect((await asideNow()).map((r) => r.vin)).toEqual([V(41)]);

  // a second pair set aside, then COUNTED the normal way (scan again, Verified): it is no longer open
  const d = await scanV(request, WH, V(43), { noBox: true });
  await call(request, WH, { action: 'aside', token: d.token });
  expect((await asideNow()).map((r) => r.vin).sort()).toEqual([V(41), V(43)].sort());
  const d2 = await scanV(request, WH, V(43), { noBox: true });
  expect((await call(request, WH, { action: 'count', token: d2.token })).status).toBe(200);
  expect((await asideNow()).map((r) => r.vin)).toEqual([V(41)]);

  // resolve: bad input, a count that was never set aside, then Not counted by ANOTHER user
  aside = await asideNow();                                       // the second set-aside replaced the first row
  const scanId = aside.find((r) => r.vin === V(41)).id;
  expect((await call(request, WH, { action: 'aside_resolve', scanId, decision: 'maybe' })).status).toBe(400);
  expect((await call(request, WH, { action: 'aside_resolve', scanId: 999999999, decision: 'count' })).status).toBe(409);
  expect((await request.post('/api/recount/scan', { headers: auth(PH), data: { action: 'aside_resolve', scanId, decision: 'count' } })).status()).toBe(403);
  const dis = await call(request, WH2, { action: 'aside_resolve', scanId, decision: 'dismiss' });
  expect(dis).toMatchObject({ status: 200, decision: 'dismiss', vin: V(41) });
  expect((await call(request, WH, { action: 'aside_resolve', scanId, decision: 'count' })).status).toBe(409);   // already decided
  expect((await item(V(41))).recount_id).toBeNull();
  expect(await asideNow()).toEqual([]);
  expect((await lastScan(V(41), 'aside_dismissed')).note).toContain('NOT counted');
  // ...and a dismissed pair can be set aside AGAIN by a new scan (open again)
  const e0 = await scanV(request, WH, V(41), { noBox: true });
  await call(request, WH, { action: 'aside', token: e0.token });
  expect((await asideNow()).map((r) => r.vin)).toEqual([V(41)]);

  // Close waits while one is open (the real close, on this small database)
  const rem = await (await request.get(`/api/recount/report?list=remaining&id=${recountId}`, { headers: auth(ADMIN) })).json();
  test.skip(rem.rows.length > 300, `${rem.rows.length} pairs in scope here — the real close runs on the small database only`);
  const closeBody = (n) => ({ action: 'close', id: recountId, confirm: 'CLOSE', expectNotFound: n, confirmNumber: String(n) });
  const blocked = await request.post('/api/recount', { headers: auth(ADMIN), data: closeBody(rem.rows.length) });
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toMatchObject({ blocked: true, asideOpen: 1 });
  expect((await q('SELECT status FROM recounts WHERE id = $1', [recountId]))[0].status).toBe('open');
  // Verified — count it, from the list: counted where it was set aside
  const open1 = (await asideNow())[0];
  const ok = await call(request, WH, { action: 'aside_resolve', scanId: open1.id, decision: 'count' });
  expect(ok).toMatchObject({ status: 200, decision: 'count' });
  const p41 = await item(V(41));
  expect(Number(p41.recount_id)).toBe(recountId); expect(p41.recount_site).toBe('manheim'); expect(p41.status).toBe('issue');
  expect((await lastScan(V(41), 'counted')).checked_by).toBe('set_aside');
  expect(await asideNow()).toEqual([]);
  // nothing open: the close goes through, and Undo puts the count back open for the tests after
  const rem2 = await (await request.get(`/api/recount/report?list=remaining&id=${recountId}`, { headers: auth(ADMIN) })).json();
  const closed = await request.post('/api/recount', { headers: auth(ADMIN), data: closeBody(rem2.rows.length) });
  expect(closed.status()).toBe(200);
  const re = await request.post('/api/recount', { headers: auth(ADMIN), data: { action: 'reopen', id: recountId } });
  expect(re.status()).toBe(200);
  expect((await q('SELECT status FROM recounts WHERE id = $1', [recountId]))[0].status).toBe('open');
});

test('two people decide the same set-aside pair at once: one wins, the pair is counted once', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  for (const [n, d] of [[70, 'count'], [71, 'dismiss'], [72, 'mixed']]) {
    await seed2(n, 'IR', '9', 'issue');
    const w = await scanV(request, WH, V(n), { noBox: true });
    expect((await call(request, WH, { action: 'aside', token: w.token })).status).toBe(200);
    const [{ id }] = await q(`SELECT id FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'set_aside'`, [recountId, V(n)]);
    const pair = d === 'mixed' ? ['count', 'dismiss'] : [d, d];
    const r = await Promise.all([WH, WH2].map((u, i) => call(request, u, { action: 'aside_resolve', scanId: Number(id), decision: pair[i] })));
    expect(r.map((x) => x.status).sort(), d).toEqual([200, 409]);
    const rows = await q(`SELECT result FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result IN ('counted','aside_dismissed')`, [recountId, V(n)]);
    expect(rows, d).toHaveLength(1);
  }
});

test('one barcode saved as two shoes: the counter picks; the same one counts, another one fixes the record and keeps the sticker', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  const U = UPC(45);
  await seed2(45, 'CA', '9', 'needs_shelf', { upc: U });
  await seed2(46, 'CB', '10', 'needs_shelf', { upc: U });
  await seed2(47, 'CA', '9', 'needs_shelf', { upc: U });
  const a = await scanV(request, WH, V(45), { upc: U });
  expect(a).toMatchObject({ status: 200, state: 'conflict' });
  expect(a.variants.map((v) => v.sku).sort()).toEqual([SKU('CA').toUpperCase(), SKU('CB').toUpperCase()].sort());
  const idx = (sku) => a.variants.findIndex((v) => v.sku === sku.toUpperCase());
  expect((await call(request, WH, { action: 'conflict_pick', token: a.token, index: 9 })).status).toBe(400);
  expect((await call(request, WH, { action: 'count', token: a.token })).status).toBe(409);
  const same = await call(request, WH, { action: 'conflict_pick', token: a.token, index: idx(SKU('CA')) });
  expect(same).toMatchObject({ status: 200, state: 'counted' });
  expect((await lastScan(V(45), 'counted')).checked_by).toBe('box_conflict_same');
  expect((await item(V(45))).sku).toBe(SKU('CA'));

  // a pair the record has as CB; the box label says CA size 9 → fixed, sticker kept
  const b = await scanV(request, WH, V(46), { upc: U });
  expect(b.state).toBe('conflict');
  const fixed = await call(request, WH, { action: 'conflict_pick', token: b.token, index: b.variants.findIndex((v) => v.sku === SKU('CA').toUpperCase()) });
  expect(fixed).toMatchObject({ status: 200, state: 'counted', checked: 'box_fixed' });
  const p46 = await item(V(46));
  expect(p46.sku.toUpperCase()).toBe(SKU('CA').toUpperCase()); expect(p46.size).toBe('9'); expect(p46.vin).toBe(V(46));
  expect(Number(p46.recount_id)).toBe(recountId);
  expect((await lastScan(V(46), 'counted')).checked_by).toBe('box_fixed');

  // after the fix only one shoe is left under that barcode: the next pair of it is a plain match
  const c = await scanV(request, WH, V(47), { upc: U });
  expect(c).toMatchObject({ status: 200, state: 'counted', checked: 'box' });
  // a conflict that is cancelled: logged, not counted
  await seed2(48, 'CA', '9', 'needs_shelf', { upc: UPC(48) });
  await seed2(49, 'CB', '10', 'needs_shelf', { upc: UPC(48) });
  const d = await scanV(request, WH, V(48), { upc: UPC(48) });
  expect(d.state).toBe('conflict');
  expect((await call(request, WH, { action: 'skip', token: d.token })).status).toBe(200);
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await item(V(48))).recount_id).toBeNull();
  expect((await lastScan(V(48), 'refused')).note).toContain('barcode saved as two shoes');
});

test('blank roll sticker on a known box: a malformed number is corrected (exact) or asked (prefix), a box-swap pair takes the sticker, a second blank is added at once', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  // ── 5a exact: the stored number is the sticker + the pair's own barcode ──
  const S = { a: RS(2), b: RS(3), c: RS(4), d: RS(5), e: RS(6), f: RS(7), g: RS(8), h: RS(9) };
  await blankStickers(...Object.values(S));
  const malformed = `${S.a}${UPC(50)}`;
  await seed2(50, 'VA', '9', 'needs_shelf', { vin: malformed });
  const ex = await scanV(request, WH, S.a, { upc: UPC(50) });
  expect(ex).toMatchObject({ status: 200, state: 'counted', corrected: { from: malformed } });
  const p50 = await item(S.a);
  expect(p50.sku).toBe(SKU('VA')); expect(Number(p50.recount_id)).toBe(recountId);
  expect(await item(malformed)).toBeUndefined();
  expect((await q(`SELECT status FROM vin_stock WHERE vin = $1`, [S.a]))[0].status).toBe('assigned');
  expect((await lastScan(S.a, 'counted')).checked_by).toBe('vin_corrected');
  expect((await q(`SELECT type FROM item_events WHERE item_id = $1 ORDER BY id`, [p50.id])).map((e) => e.type)).toEqual(expect.arrayContaining(['vin_corrected', 'recounted']));
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await q(`SELECT count(*)::int AS n FROM items WHERE sku = $1`, [SKU('VA')]))[0].n).toBe(1);   // no new pair made

  // ── 5b prefix only: asked; Yes corrects and counts ──
  const cut = S.b.slice(0, S.b.length - 2);                               // cut off: 'SBM-R-xxxx'
  await seed2(51, 'VB', '9', 'needs_shelf', { vin: cut });
  const px = await scanV(request, WH, S.b, { upc: UPC(51) });
  expect(px).toMatchObject({ status: 200, state: 'vinfix_ask' });
  expect(px.cands.map((c) => c.vin)).toEqual([cut]);
  expect(await item(S.b)).toBeUndefined();                                 // nothing made while it asks
  expect((await call(request, WH, { action: 'vinfix', token: px.token, itemId: 999999999 })).status).toBe(400);
  expect((await call(request, WH, { action: 'count', token: px.token })).status).toBe(409);
  const yes = await call(request, WH, { action: 'vinfix', token: px.token, itemId: px.cands[0].id });
  expect(yes).toMatchObject({ status: 200, state: 'counted', corrected: { from: cut } });
  expect((await item(S.b)).sku).toBe(SKU('VB')); expect(await item(cut)).toBeUndefined();
  expect((await lastScan(S.b, 'counted')).checked_by).toBe('vin_confirmed');

  // ── 5b "No": added as a new pair; the malformed one is left alone ──
  const cut2 = S.c.slice(0, S.c.length - 3);
  await seed2(52, 'VC', '9', 'needs_shelf', { vin: cut2 });
  const nx = await scanV(request, WH, S.c, { upc: UPC(52) });
  expect(nx.state).toBe('vinfix_ask');
  const add = await call(request, WH, { action: 'add', token: nx.token, reason: 'old_stock', shoe: { sku: SKU('VC'), size: '9' } });
  expect(add.status).toBe(200);
  expect((await item(S.c)).sku).toBe(SKU('VC')); expect((await item(cut2)).recount_id).toBeNull();
  // skip on a vinfix_ask
  const cut3 = S.d.slice(0, S.d.length - 3);
  await seed2(53, 'VD', '9', 'needs_shelf', { vin: cut3 });
  const sk = await scanV(request, WH, S.d, { upc: UPC(53) });
  expect(sk.state).toBe('vinfix_ask');
  expect((await call(request, WH, { action: 'skip', token: sk.token })).status).toBe(200);
  expect(await waiting(WH.username)).toBeUndefined(); expect(await item(S.d)).toBeUndefined();

  // a SOLD pair saved on a malformed number is not a candidate: the blank sticker is added, never stuck
  await blankStickers(RS(16));
  await seed2(58, 'VS', '9', 'sold', { vin: `${RS(16)}${UPC(58)}`, upc: UPC(58) });
  await seed2(59, 'VS', '9', 'in_stock', { upc: UPC(58) });
  const so = await scanV(request, WH, RS(16), { upc: UPC(58) });
  expect(so).toMatchObject({ status: 200, state: 'added' });
  expect((await item(`${RS(16)}${UPC(58)}`)).status).toBe('sold');

  // ── 5c a box-swap pair takes the sticker (oldest first), stays box_swap / without a box ──
  await q(`UPDATE items SET vin = vin WHERE false`);
  await seed2(54, 'BT', '9', 'box_swap', { upc: UPC(54), withBox: false, createdAt: new Date(Date.now() - 3 * 86400e3).toISOString() });
  await seed2(55, 'BT', '9', 'box_swap', { upc: UPC(54), withBox: false, createdAt: new Date(Date.now() - 2 * 86400e3).toISOString() });
  const t1 = await scanV(request, WH, S.e, { upc: UPC(54) });
  expect(t1).toMatchObject({ status: 200, state: 'counted', boxSwap: { was: V(54) } });
  const bs1 = await item(S.e);
  expect(bs1.status).toBe('box_swap'); expect(bs1.with_box).toBe(false); expect(Number(bs1.recount_id)).toBe(recountId);
  expect((await item(V(55))).vin).toBe(V(55));                             // the younger one still waits
  expect((await q(`SELECT type FROM item_events WHERE item_id = $1`, [bs1.id])).map((e) => e.type)).toContain('box_swap_stickered');
  const t2 = await scanV(request, WH, S.f, { upc: UPC(54) });
  expect(t2).toMatchObject({ state: 'counted', boxSwap: { was: V(55) } });
  const t3 = await scanV(request, WH, S.g, { upc: UPC(54) });              // none left: a new pair
  expect(t3).toMatchObject({ status: 200, state: 'added' });

  // ── 5d same counter, same barcode, a second blank inside a minute: added at once, not asked
  //       (floor, 2026-12-31: a shelf of one shoe asked on every pair) ──
  await blankStickers(RS(10), RS(11));
  await seed2(56, 'DD', '9', 'in_stock', { upc: UPC(56) });
  const f1 = await scanV(request, WH, RS(10), { upc: UPC(56) });
  expect(f1).toMatchObject({ state: 'added' });
  const f2 = await scanV(request, WH, RS(11), { upc: UPC(56) });
  expect(f2).toMatchObject({ status: 200, state: 'added' });
  expect(f2.again).toBeUndefined();
  expect((await item(RS(11))).sku).toBe(SKU('DD'));
  // the same sticker a second time is still caught: nothing is added twice
  const dup = await scanV(request, WH, RS(11), { upc: UPC(56) });
  expect(dup).toMatchObject({ status: 200, state: 'already' });
  expect((await call(request, WH, { action: 'skip', token: dup.token })).status).toBe(200);   // its card is put away, like the other "already" checks here
  await blankStickers(RS(12));
  expect((await scanV(request, WH2, RS(12), { upc: UPC(56) })).state).toBe('added');
});

test('"No box" also holds through "the box is right — fix the record"', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seed2(75, 'FX', '9', 'needs_shelf', { upc: UPC(75) });
  await seed2(76, 'FY', '10', 'needs_shelf', { upc: UPC(76) });
  const m = await scanV(request, WH, V(75), { upc: UPC(76), noBoxPair: true });
  expect(m.state).toBe('mismatch');
  const f = await call(request, WH, { action: 'fix', token: m.token });
  expect(f).toMatchObject({ status: 200, state: 'counted', checked: 'box_fixed' });
  const p = await item(V(75));
  expect(p.sku).toBe(SKU('FY')); expect(p.status).toBe('no_box'); expect(p.with_box).toBe(false);
  expect(f.item.status).toBe('no_box');
});

test('two phones, two blank stickers, ONE box-swap pair: one takes it, the other adds a new pair', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seed2(57, 'BS', '10', 'box_swap', { upc: UPC(57), withBox: false });
  await blankStickers(RS(13), RS(14));
  const [x, y] = await Promise.all([scanV(request, WH, RS(13), { upc: UPC(57) }), scanV(request, WH2, RS(14), { upc: UPC(57) })]);
  expect([x.status, y.status]).toEqual([200, 200]);
  expect([x.state, y.state].sort()).toEqual(['added', 'counted']);
  const took = [x, y].find((r) => r.state === 'counted'); expect(took.boxSwap).toBeTruthy();
  const rows = await q(`SELECT vin, status, with_box FROM items WHERE sku = $1 ORDER BY id`, [SKU('BS')]);
  expect(rows).toHaveLength(2);                                            // the box-swap pair + ONE new pair, never two new
  expect(rows.filter((r) => r.status === 'box_swap')).toHaveLength(1);
  expect(await waiting(WH.username)).toBeUndefined(); expect(await waiting(WH2.username)).toBeUndefined();
});

test('screen at 390px: the returned card, the issue card with Set aside, and the set-aside list', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  await seed2(60, 'SR', '9', 'sold', { upc: UPC(60) });
  await seed2(61, 'SI', '9', 'issue', { upc: UPC(61) });
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  await scan(page, UPC(60)); await scan(page, V(60));
  const card = page.getByTestId('rcn-returned');
  await expect(card).toBeVisible();
  await expect(card.locator('.rcn-bar')).toContainText('SOLD');
  await page.getByTestId('rcn-returned-yes').click();
  await expect.poll(async () => (await item(V(60))).status).toBe('returned');
  await scan(page, UPC(61)); await scan(page, V(61));
  await expect(page.getByTestId('rcn-issue')).toBeVisible();
  await page.getByTestId('rcn-issue-aside').click();
  await expect(page.getByTestId('rcn-aside')).toBeVisible();
  await expect(page.getByTestId('rcn-aside-row')).toContainText(V(61));
  expect((await item(V(61))).recount_id).toBeNull();
  await page.getByTestId('rcn-aside-row').getByRole('button', { name: /Do not count this pair/ }).click();
  await expect(page.getByTestId('rcn-aside')).toHaveCount(0);
  // the No box switch shows a banner and goes with the next pair
  await page.getByTestId('rcn-no-box').click();
  await expect(page.getByTestId('rcn-nobox-pair')).toBeVisible();
  // the vin-fix card
  const cut = RS(15).slice(0, 10);
  await blankStickers(RS(15));
  await seed2(62, 'SV', '9', 'needs_shelf', { vin: cut, upc: UPC(62) });
  await page.getByTestId('rcn-no-box').click();
  await scan(page, UPC(62)); await scan(page, RS(15));
  await expect(page.getByTestId('rcn-vinfix')).toBeVisible();
  await page.getByTestId('rcn-vinfix-yes').click();
  await expect.poll(async () => (await item(RS(15)))?.sku).toBe(SKU('SV'));
  // no horizontal scroll at phone width
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();
});

// ─────────────── 2026-12-23: box-swap pairs, issue release, sold + other box, typed style code ───────────────
const RT = (k) => `SBM-R-6${String(k).padStart(2, '0')}${N.slice(-3)}`;     // a six-digit roll sticker of this run
const mkCase = async (vin, o = {}) => (await q(
  `INSERT INTO inbound_issues (scope, type, description, item_id, vin, sku, held_from_status, not_sellable, disposition, status, source)
   SELECT $2, 'damaged', 'e2e', i.id, i.vin, i.sku, $3, $4, $5, $6, 'e2e' FROM items i WHERE i.vin = $1 RETURNING id`,
  [vin, o.scope || 'pair', o.held ?? null, o.notSellable || false, o.disposition ?? null, o.status || 'open']))[0].id;
const evTypes = async (vin) => (await q(`SELECT e.type, e.details FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 ORDER BY e.id`, [vin]));

test('box-swap pairs are counted: only a BARCODE can confirm the swap is done; the eye or a typed code cannot; a mismatch is a normal mismatch', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seed2(80, 'W1', '9', 'box_swap', { withBox: false });
  await seed2(81, 'W2', '9', 'box_swap', { withBox: false });
  await seed2(82, 'W3', '9', 'box_swap', { withBox: false });
  await seed2(83, 'W4', '9', 'box_swap', { withBox: false });
  await seed2(84, 'W5', '9', 'box_swap', { withBox: false });
  await seed2(85, 'W6', '9', 'used');
  await seed2(86, 'W7', '9', 'needs_shelf');

  // box matches: swap_ask (checked box). Wrong actions do not fit; Done = counted + needs_shelf + with_box
  const a = await scanV(request, WH, V(80), { upc: UPC(80) });
  expect(a).toMatchObject({ status: 200, state: 'swap_ask', checked: 'box' });
  expect(await waiting(WH.username)).toMatchObject({ vin: V(80), state: 'swap_ask' });
  for (const act of ['returned', 'aside', 'gs_convert']) expect((await call(request, WH, { action: act, token: a.token })).status, act).toBe(409);
  expect((await call(request, WH2, { action: 'count', token: a.token, swapDone: true })).status).toBe(409);   // not somebody else's
  expect((await item(V(80))).status).toBe('box_swap');
  const done = await call(request, WH, { action: 'count', token: a.token, swapDone: true });
  expect(done).toMatchObject({ status: 200, release: 'swap_done' });
  expect(done.item.status).toBe('needs_shelf');
  const w1 = await item(V(80));
  expect(w1.status).toBe('needs_shelf'); expect(w1.with_box).toBe(true); expect(Number(w1.recount_id)).toBe(recountId); expect(w1.recount_site).toBe('manheim');
  expect((await evTypes(V(80))).map((e) => e.type)).toEqual(expect.arrayContaining(['box_swapped', 'recounted']));
  expect((await lastScan(V(80), 'counted')).checked_by).toBe('box');
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await call(request, WH, { action: 'count', token: a.token, swapDone: true })).status).toBe(409);   // answered twice

  // by eye: a finished swap is refused (409), the waiting scan stays open, "still waiting" counts it and it stays box_swap
  const b = await scanV(request, WH, V(81), { noBox: true });
  expect(b).toMatchObject({ status: 200, state: 'swap_ask', checked: 'eye' });
  const refused = await call(request, WH, { action: 'count', token: b.token, swapDone: true });
  expect(refused.status).toBe(409); expect(refused.error).toMatch(/barcode/);
  expect(await waiting(WH.username)).toMatchObject({ vin: V(81), state: 'swap_ask' });
  expect((await item(V(81))).status).toBe('box_swap'); expect((await item(V(81))).recount_id).toBeNull();
  expect((await call(request, WH, { action: 'count', token: b.token, swapDone: false })).status).toBe(200);
  const w2 = await item(V(81));
  expect(w2.status).toBe('box_swap'); expect(w2.with_box).toBe(false); expect(Number(w2.recount_id)).toBe(recountId);
  expect((await evTypes(V(81))).map((e) => e.type)).not.toContain('box_swapped');
  expect(await waiting(WH.username)).toBeUndefined();

  // a box that is another shoe: the normal mismatch card, nothing waits as swap_ask
  const m = await scanV(request, WH, V(82), { upc: UPC(80) });
  expect(m.state).toBe('mismatch');
  expect((await call(request, WH, { action: 'skip', token: m.token })).status).toBe(200);

  // a typed style code is the eye, never a barcode
  const t = await scanV(request, WH, V(83), { typed: { sku: SKU('W4'), size: '9' } });
  expect(t).toMatchObject({ status: 200, state: 'swap_ask', checked: 'eye', eyeWhy: 'typed' });
  expect((await call(request, WH, { action: 'count', token: t.token, swapDone: true })).status).toBe(409);
  expect((await call(request, WH, { action: 'skip', token: t.token })).status).toBe(200);
  expect((await lastScan(V(83), 'refused')).note).toMatch(/box swap/);
  expect((await item(V(83))).recount_id).toBeNull();

  // the pair changed under the card: stale, nothing written, the scan is closed
  const s = await scanV(request, WH, V(84), { upc: UPC(84) });
  expect(s.state).toBe('swap_ask');
  await q(`UPDATE items SET status = 'in_stock', with_box = true WHERE vin = $1`, [V(84)]);
  const st = await call(request, WH, { action: 'count', token: s.token, swapDone: true });
  expect(st.status).toBe(409); expect((await item(V(84))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toBeUndefined();

  // an empty-box record is still not a pair; the two switches mean nothing on an ordinary card
  expect(await scanV(request, WH, V(85), { upc: UPC(85) })).toMatchObject({ status: 200, state: 'not_a_pair' });
  const o = await scanV(request, WH, V(86), { noBox: true });
  expect(o.state).toBe('check');
  expect((await call(request, WH, { action: 'count', token: o.token, swapDone: true, issueGone: true })).status).toBe(200);
  expect((await item(V(86))).status).toBe('needs_shelf');
  expect((await evTypes(V(86))).map((e) => e.type)).not.toContain('box_swapped');
});

test('a held pair: "the issue is gone" releases it to the status it was held from and leaves the case OPEN; a not-sellable pair or another kind of case never lets go', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  // 1) a plain pair case: released, the case stays open with a recount_released line
  await seed2(90, 'G1', '9', 'issue');
  const c1 = await mkCase(V(90), { held: 'in_stock' });
  const a = await scanV(request, WH, V(90), { upc: UPC(90) });
  expect(a).toMatchObject({ status: 200, state: 'issue_ask', checked: 'box', canRelease: true });
  const go = await call(request, WH, { action: 'count', token: a.token, issueGone: true });
  expect(go).toMatchObject({ status: 200, release: 'issue_gone' });
  const p1 = await item(V(90));
  expect(p1.status).toBe('in_stock'); expect(Number(p1.recount_id)).toBe(recountId);
  const [cs1] = await q(`SELECT status, resolved_at FROM inbound_issues WHERE id = $1`, [c1]);
  expect(cs1.status).toBe('open'); expect(cs1.resolved_at).toBeNull();
  expect((await q(`SELECT action, actor FROM inbound_issue_events WHERE issue_id = $1`, [c1])).map((e) => e.action)).toContain('recount_released');
  const ev = (await evTypes(V(90))).find((e) => e.type === 'status_change' && e.details.releasedAt === 'recount');
  expect(ev.details).toMatchObject({ from: 'issue', status: 'in_stock', caseStillOpen: true });
  expect(await waiting(WH.username)).toBeUndefined();

  // 2) "still there": counted, stays held, no case line, no release event
  await seed2(91, 'G2', '9', 'issue');
  const c2 = await mkCase(V(91), { held: 'needs_shelf' });
  const b = await scanV(request, WH, V(91), { upc: UPC(91) });
  expect((await call(request, WH, { action: 'count', token: b.token, issueGone: false })).status).toBe(200);
  expect((await item(V(91))).status).toBe('issue'); expect(Number((await item(V(91))).recount_id)).toBe(recountId);
  expect(await q(`SELECT 1 FROM inbound_issue_events WHERE issue_id = $1 AND action = 'recount_released'`, [c2])).toHaveLength(0);

  // 3) NOT SELLABLE: the card cannot offer the release, and the API refuses it; the waiting scan stays open
  await seed2(92, 'G3', '9', 'issue');
  await mkCase(V(92), { held: 'needs_shelf', notSellable: true });
  const c = await scanV(request, WH, V(92), { upc: UPC(92) });
  expect(c).toMatchObject({ state: 'issue_ask', canRelease: false });
  const nope = await call(request, WH, { action: 'count', token: c.token, issueGone: true });
  expect(nope.status).toBe(409);
  expect((await item(V(92))).status).toBe('issue'); expect((await item(V(92))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toMatchObject({ vin: V(92), state: 'issue_ask' });
  expect((await call(request, WH, { action: 'count', token: c.token, issueGone: false })).status).toBe(200);   // the pair can still be counted as held
  expect((await item(V(92))).status).toBe('issue');

  // 4) a case that is about more than this pair (a shipment case), alongside a pair case: held
  await seed2(93, 'G4', '9', 'issue');
  await mkCase(V(93), { held: 'needs_shelf' });
  await mkCase(V(93), { held: 'needs_shelf', scope: 'shipment' });
  const d = await scanV(request, WH, V(93), { noBox: true });
  expect(d).toMatchObject({ state: 'issue_ask', canRelease: false });
  expect((await call(request, WH, { action: 'count', token: d.token, issueGone: true })).status).toBe(409);
  expect((await item(V(93))).status).toBe('issue');
  expect((await call(request, WH, { action: 'skip', token: d.token })).status).toBe(200);

  // 5) PH marked it unsellable (disposition) on a case that is closed: still no release
  await seed2(94, 'G5', '9', 'issue');
  await mkCase(V(94), { held: 'needs_shelf', status: 'resolved', disposition: 'unsellable' });
  const e = await scanV(request, WH, V(94), { upc: UPC(94) });
  expect(e.canRelease).toBe(false);
  expect((await call(request, WH, { action: 'count', token: e.token, issueGone: true })).status).toBe(409);
  expect((await call(request, WH, { action: 'skip', token: e.token })).status).toBe(200);

  // 6) flagged not sellable AFTER the card opened: the server re-reads under a lock, nothing is released
  await seed2(95, 'G6', '9', 'issue');
  const c6 = await mkCase(V(95), { held: 'needs_shelf' });
  const f = await scanV(request, WH, V(95), { upc: UPC(95) });
  expect(f.canRelease).toBe(true);
  await q(`UPDATE inbound_issues SET not_sellable = true WHERE id = $1`, [c6]);
  expect((await call(request, WH, { action: 'count', token: f.token, issueGone: true })).status).toBe(409);
  expect((await item(V(95))).status).toBe('issue'); expect((await item(V(95))).recount_id).toBeNull();
  expect(await q(`SELECT 1 FROM inbound_issue_events WHERE issue_id = $1`, [c6])).toHaveLength(0);
  expect(await waiting(WH.username)).toMatchObject({ vin: V(95) });
  expect((await call(request, WH, { action: 'skip', token: f.token })).status).toBe(200);

  // 7) NO OPEN CASE on file (2026-12-23, Codex QA): there is nothing to release the pair from, so it
  //    stays held - the button is not offered and the server refuses. It can still be counted as held.
  await seed2(96, 'G7', '9', 'issue', { withBox: false });
  const g = await scanV(request, WH, V(96), { noBox: true });
  expect(g.canRelease).toBe(false);
  expect((await call(request, WH, { action: 'count', token: g.token, issueGone: true })).status).toBe(409);
  expect((await item(V(96))).status).toBe('issue'); expect((await item(V(96))).recount_id).toBeNull();
  expect((await call(request, WH, { action: 'count', token: g.token, issueGone: false })).status).toBe(200);
  expect((await item(V(96))).status).toBe('issue');

  // 7b) released, but the counter found the pair WITHOUT its box ("No box" on): it goes to no_box, never to listing
  await seed2(98, 'G9', '9', 'issue');
  await mkCase(V(98), { held: 'in_stock' });
  const nb = await scanV(request, WH, V(98), { upc: UPC(98), noBoxPair: true });
  expect(nb.state).toBe('issue_ask');
  expect((await call(request, WH, { action: 'count', token: nb.token, issueGone: true })).status).toBe(200);
  expect((await item(V(98))).status).toBe('no_box'); expect((await item(V(98))).with_box).toBe(false);

  // 8) the pair changed under the card: stale, the scan closes
  await seed2(97, 'G8', '9', 'issue');
  await mkCase(V(97), { held: 'in_stock' });
  const h = await scanV(request, WH, V(97), { upc: UPC(97) });
  await q(`UPDATE items SET status = 'in_stock' WHERE vin = $1`, [V(97)]);
  expect((await call(request, WH, { action: 'count', token: h.token, issueGone: true })).status).toBe(409);
  expect((await item(V(97))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toBeUndefined();
});

const VX = (k) => `${V(0).slice(0, -2)}1${String(k).padStart(2, '0')}`;   // more numbers than V() has room for
const seedX = (k, x, size, status, extra = {}) => seed2(100 + k, x, size, status, { vin: VX(k), upc: extra.upc === undefined ? UPC(100 + k) : extra.upc, ...extra });

test('a sold / shipped sticker with another shoe\'s box: "this pair is NOT an order" gives the pair in hand a fresh sticker and leaves the sold record alone', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seedX(1, 'SO', '9', 'sold');                  // the sold pair that owns the sticker
  await seedX(2, 'SB', '10', 'in_stock');             // the shoe the box in hand is (UPC 102 = shoe SB, size 10)
  await seedX(3, 'SS', '8', 'shipped');
  await blankStickers(RT(1), RT(2), RT(3));
  const soldOther = (vin, upc) => scanV(request, WH, vin, { upc });

  // the card, then the wrong ways out
  const a = await soldOther(VX(1), UPC(102));
  expect(a).toMatchObject({ status: 200, state: 'sold_other', was: 'sold' });
  expect(a.box).toMatchObject({ sku: SKU('SB'), size: '10' });
  const shoe = { sku: SKU('SB'), size: '10' };
  expect((await call(request, WH, { action: 'add', token: a.token, reason: 'old_stock', newVin: VX(1), shoe })).status).toBe(409);   // wrong reason for this card
  expect((await call(request, WH, { action: 'add', token: a.token, reason: 'sold_other', newVin: VX(1), shoe })).status).toBe(400);   // the sold pair's OWN sticker is not a fresh one
  expect((await call(request, WH, { action: 'add', token: a.token, reason: 'sold_other', newVin: VX(3), shoe })).status).toBe(400);    // not a roll sticker
  const taken = await call(request, WH, { action: 'add', token: a.token, reason: 'sold_other', newVin: R(1), shoe });              // a sticker already on a pair (made in the old-stock test)
  expect(taken.status).toBe(409);
  expect(await waiting(WH.username)).toMatchObject({ vin: VX(1), state: 'sold_other' });                                              // still waiting
  expect((await call(request, WH2, { action: 'add', token: a.token, reason: 'sold_other', newVin: RT(1), shoe })).status).toBe(409);
  expect(await item(RT(1))).toBeUndefined();

  // "NOT an order": a NEW pair on the fresh sticker; the sold record keeps its sticker and its status
  const ok = await call(request, WH, { action: 'add', token: a.token, reason: 'sold_other', newVin: RT(1), shoe: { ...shoe, name: 'E2E Recount SB' } });
  expect(ok).toMatchObject({ status: 200, vin: RT(1) });
  const made = await item(RT(1));
  expect(made.sku).toBe(SKU('SB')); expect(made.size).toBe('10'); expect(Number(made.recount_id)).toBe(recountId); expect(made.recount_site).toBe('manheim');
  const sold = await item(VX(1));
  expect(sold.status).toBe('sold'); expect(sold.recount_id).toBeNull(); expect(sold.sku).toBe(SKU('SO'));
  expect(await item(VX(1))).toBeTruthy();
  const ns = await lastScan(RT(1), 'new_sticker');
  expect(ns.reason).toBe('sold_other'); expect(ns.replaced_vin).toBe(VX(1));
  expect((await q(`SELECT status FROM vin_stock WHERE vin = $1`, [RT(1)]))[0].status).toBe('assigned');
  expect(await q(`SELECT 1 FROM deleted_items WHERE vin = $1`, [VX(1)])).toHaveLength(0);      // the sold pair's sticker is NOT retired
  expect(await waiting(WH.username)).toBeUndefined();
  expect((await call(request, WH, { action: 'add', token: a.token, reason: 'sold_other', newVin: RT(2), shoe })).status).toBe(409);   // answered once

  // a shipped pair works the same; the pair changed under the card (back in stock) = stale, nothing made
  const b = await soldOther(VX(3), UPC(102));
  expect(b).toMatchObject({ state: 'sold_other', was: 'shipped' });
  await q(`UPDATE items SET status = 'in_stock' WHERE vin = $1`, [VX(3)]);
  expect((await call(request, WH, { action: 'add', token: b.token, reason: 'sold_other', newVin: RT(2), shoe })).status).toBe(409);
  expect(await item(RT(2))).toBeUndefined();
  expect(await waiting(WH.username)).toBeUndefined();

  // the SAME box (the right one) is still the normal "Yes / No" question, not sold_other
  await seedX(4, 'SQ', '7', 'sold');
  expect(await soldOther(VX(4), UPC(104))).toMatchObject({ state: 'returned_ask', checked: 'box' });
  await call(request, WH, { action: 'skip', token: (await waiting(WH.username)) && (await q(`SELECT token FROM recount_pending WHERE recount_id = $1 AND username = $2 AND answered_at IS NULL`, [recountId, WH.username]))[0].token });
});

test('a typed style code names the shoe but never counts by itself: a match asks by eye, a mismatch is a mismatch, a blank sticker waits for "This is the pair"', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seedX(10, 'TY', '9', 'needs_shelf', { upc: null });
  await seedX(11, 'TZ', '8', 'needs_shelf', { upc: null });
  await seedX(12, 'TS', '9', 'sold', { upc: null });
  await seedX(13, 'TI', '9', 'issue', { upc: null });
  await blankStickers(RT(10), RT(11), RT(12));
  const typed = (sku, size, extra = {}) => ({ typed: { sku, size, ...extra }, ...extra });

  // nothing typed completely: still needs a box
  expect(await scanV(request, WH, VX(10), { typed: { sku: SKU('TY') } })).toMatchObject({ status: 409, needBox: true });
  expect(await scanV(request, WH, VX(10), { typed: { size: '9' } })).toMatchObject({ status: 409, needBox: true });
  expect((await item(VX(10))).recount_id).toBeNull();

  // typed match: the eye card, nothing counted until the tap (and the tap is a normal 'count')
  const m = await scanV(request, WH, VX(10), typed(SKU('TY'), '9'));
  expect(m).toMatchObject({ status: 200, state: 'check', eyeWhy: 'typed' });
  expect((await item(VX(10))).recount_id).toBeNull();
  expect(await waiting(WH.username)).toMatchObject({ vin: VX(10), state: 'check' });
  expect((await call(request, WH, { action: 'count', token: m.token })).status).toBe(200);
  expect(Number((await item(VX(10))).recount_id)).toBe(recountId);
  expect((await lastScan(VX(10), 'counted')).checked_by).toMatch(/eye|typed/);
  expect((await item(VX(10))).upc).toBeNull();                       // a typed code never writes a barcode on the record

  // size spelled another way (9.0 / lower-case SKU) still matches the same pair
  await seedX(14, 'TY', '9.5', 'needs_shelf', { upc: null });
  const m2 = await scanV(request, WH, VX(14), typed(SKU('TY').toLowerCase(), '9.5'));
  expect(m2).toMatchObject({ state: 'check', eyeWhy: 'typed' });
  expect((await call(request, WH, { action: 'skip', token: m2.token })).status).toBe(200);

  // typed mismatch: the normal mismatch card, with both sides
  const mm = await scanV(request, WH, VX(11), typed(SKU('TY'), '9'));
  expect(mm.state).toBe('mismatch');
  expect(mm.box).toMatchObject({ sku: SKU('TY'), size: '9' }); expect(mm.item).toMatchObject({ sku: SKU('TZ'), size: '8' });
  expect((await item(VX(11))).recount_id).toBeNull();
  expect((await call(request, WH, { action: 'count', token: mm.token })).status).toBe(409);       // a mismatch cannot be waved through
  expect((await call(request, WH, { action: 'skip', token: mm.token })).status).toBe(200);
  // same style, wrong size = mismatch too
  const ms = await scanV(request, WH, VX(11), typed(SKU('TZ'), '9'));
  expect(ms.state).toBe('mismatch');
  expect((await call(request, WH, { action: 'skip', token: ms.token })).status).toBe(200);

  // a held (issue) pair: still the issue card, and a typed code is the eye
  const is = await scanV(request, WH, VX(13), typed(SKU('TI'), '9'));
  expect(is).toMatchObject({ state: 'issue_ask', checked: 'eye' });
  expect((await call(request, WH, { action: 'skip', token: is.token })).status).toBe(200);

  // sold + typed match: the Yes / No question (a tap is still needed)
  const so = await scanV(request, WH, VX(12), typed(SKU('TS'), '9'));
  expect(so).toMatchObject({ state: 'returned_ask', was: 'sold', checked: 'eye' });   // typed is never proof
  expect((await item(VX(12))).recount_id).toBeNull();
  expect((await call(request, WH, { action: 'skip', token: so.token })).status).toBe(200);
  // sold + typed OTHER shoe: sold_other
  const so2 = await scanV(request, WH, VX(12), typed(SKU('TY'), '9'));
  expect(so2).toMatchObject({ state: 'sold_other', was: 'sold' });
  expect((await call(request, WH, { action: 'skip', token: so2.token })).status).toBe(200);

  // blank roll sticker + a typed shoe: the card waits, NOTHING is made until old_stock is confirmed
  const bl = await scanV(request, WH, RT(10), typed(SKU('NEWTYPED'), '10', { name: 'Typed Shoe' }));
  expect(bl).toMatchObject({ status: 200, state: 'blank', typed: true });
  expect(bl.box).toMatchObject({ sku: SKU('NEWTYPED'), size: '10' });
  expect(await item(RT(10))).toBeUndefined();
  expect(await waiting(WH.username)).toMatchObject({ vin: RT(10), state: 'blank' });
  const add = await call(request, WH, { action: 'add', token: bl.token, reason: 'old_stock', shoe: { sku: SKU('NEWTYPED'), size: '10', name: 'Typed Shoe' } });
  expect(add).toMatchObject({ status: 200, vin: RT(10) });
  const nn = await item(RT(10));
  expect(nn.sku).toBe(SKU('NEWTYPED')); expect(nn.status).toBe('needs_shelf'); expect(Number(nn.recount_id)).toBe(recountId);
  expect(await waiting(WH.username)).toBeUndefined();
});

test('an explicit old-stock add lets a waiting box-swap pair of that shoe and size take the sticker, instead of making a new pair', async ({ request }) => {
  test.skip(!recountId, 'count not started');
  await seedX(20, 'XS', '9', 'box_swap', { upc: UPC(120), withBox: false });
  await seedX(21, 'XS', '11', 'box_swap', { upc: UPC(121), withBox: false });
  await blankStickers(RT(20), RT(21), RT(22));
  // a typed shoe on a blank sticker: waits, then the tap adds - and the swap pair takes it
  const bl = await scanV(request, WH, RT(20), { typed: { sku: SKU('XS'), size: '9' } });
  expect(bl).toMatchObject({ state: 'blank', typed: true });
  const add = await call(request, WH, { action: 'add', token: bl.token, reason: 'old_stock', shoe: { sku: SKU('XS'), size: '9' } });
  expect(add).toMatchObject({ status: 200, state: 'counted', boxSwap: { was: VX(20) } });
  const took = await item(RT(20));
  expect(took.status).toBe('box_swap'); expect(took.with_box).toBe(false); expect(Number(took.recount_id)).toBe(recountId);
  expect(await item(VX(20))).toBeUndefined();                                            // it IS that pair: its old number is gone
  expect((await item(VX(21))).vin).toBe(VX(21));                                         // the other size is not touched
  expect((await q(`SELECT count(*)::int AS n FROM items WHERE sku = $1 AND size = '9'`, [SKU('XS')]))[0].n).toBe(1);   // no second pair
  expect((await lastScan(RT(20), 'counted'))).toBeTruthy();
  expect(await waiting(WH.username)).toBeUndefined();
  // no swap pair left in that size: the same tap now makes a new pair
  const bl2 = await scanV(request, WH, RT(21), { typed: { sku: SKU('XS'), size: '9' } });
  const add2 = await call(request, WH, { action: 'add', token: bl2.token, reason: 'old_stock', shoe: { sku: SKU('XS'), size: '9' } });
  expect(add2).toMatchObject({ status: 200, vin: expect.stringContaining('SBM-R-6') });
  // a different size on the tap: the size-11 swap pair is not used for a size-9 shoe
  const bl3 = await scanV(request, WH, RT(22), { typed: { sku: SKU('XS'), size: '10' } });
  const add3 = await call(request, WH, { action: 'add', token: bl3.token, reason: 'old_stock', shoe: { sku: SKU('XS'), size: '10' } });
  expect(add3).toMatchObject({ status: 200, vin: expect.stringContaining('SBM-R-6') });
  expect((await item(VX(21))).vin).toBe(VX(21));
});

test('screen at 390px: a typed style code (size, sticker, eye card, count), the box-swap card, the sold-sticker-on-another-shoe card and its fresh sticker', async ({ page }) => {
  test.skip(!recountId, 'count not started');
  await seedX(30, 'TT', '9', 'needs_shelf', { upc: null });
  await seedX(31, 'WS', '10', 'box_swap', { upc: UPC(131), withBox: false });
  await seedX(32, 'WE', '10', 'box_swap', { upc: UPC(132), withBox: false });
  await seedX(33, 'OS', '9', 'sold', { upc: UPC(133) });
  await seedX(34, 'OB', '11', 'in_stock', { upc: UPC(134) });      // the shoe the box in hand is
  await blankStickers(RT(30));
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  const flat = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy();

  // ── typed: the style code, then the size, then the sticker; the eye card says why; the tap counts ──
  await scan(page, SKU('TT'));
  const typedBox = page.getByTestId('rcn-held-typed');
  await expect(typedBox).toBeVisible();
  await expect(typedBox).toContainText(SKU('TT'));
  await flat();
  await typedBox.getByRole('button', { name: '9', exact: true }).click();
  await expect(typedBox).toContainText('You entered this shoe');
  expect((await item(VX(30))).recount_id).toBeNull();
  await scan(page, VX(30));
  const eye = page.getByLabel('Check this pair');
  await expect(eye).toBeVisible();
  await expect(eye.getByTestId('rcn-eye-why')).toContainText('typed the style code');
  expect((await item(VX(30))).recount_id).toBeNull();                 // a typed code counts nothing by itself
  await flat();
  await eye.getByRole('button', { name: /Same shoe, same size/ }).click();
  await expect(page.locator('.rcn-flash--ok')).toContainText(/is counted/);
  expect(Number((await item(VX(30))).recount_id)).toBe(recountId);

  // ── the box-swap card: with the box scanned both answers; "Yes" releases it for listing ──
  await scan(page, UPC(131)); await scan(page, VX(31));
  const swap = page.getByTestId('rcn-swap');
  await expect(swap).toBeVisible();
  await expect(page.getByTestId('rcn-swap-done')).toBeVisible();
  await flat();
  await page.reload();                                                // a refresh brings the same card back
  await expect(page.getByTestId('rcn-swap-done')).toBeVisible();
  await page.getByTestId('rcn-swap-done').click();
  await expect.poll(async () => (await item(VX(31))).status).toBe('needs_shelf');
  expect((await item(VX(31))).with_box).toBe(true);
  await expect(swap).toHaveCount(0);
  // without a barcode the "done" answer is not offered at all
  await noBarcode(page);
  await scan(page, VX(32));
  await expect(page.getByTestId('rcn-swap')).toBeVisible();
  await expect(page.getByTestId('rcn-swap-done')).toHaveCount(0);
  await page.getByTestId('rcn-swap-wait').click();
  await expect.poll(async () => Number((await item(VX(32))).recount_id)).toBe(recountId);
  expect((await item(VX(32))).status).toBe('box_swap');

  // ── a sold sticker, and the box in hand is another shoe ──
  await scan(page, UPC(134)); await scan(page, VX(33));
  const so = page.getByTestId('rcn-soldother');
  await expect(so).toBeVisible();
  await expect(so.locator('[data-side="box"]')).toContainText(SKU('OB'));
  await expect(so.locator('[data-side="sticker"]')).toContainText(SKU('OS'));
  await flat();
  await page.reload();                                                // a refresh brings the same card back
  await expect(page.getByTestId('rcn-soldother')).toBeVisible();
  await scan(page, RT(30));                                          // another scan while the card waits: refused, the card stays
  await expect(page.locator('.rcn-flash--err')).toContainText('Finish this pair first');
  await expect(so).toBeVisible();
  await page.getByTestId('rcn-soldother-new').click();
  const fresh = page.getByLabel('New sticker');
  await expect(fresh).toContainText(SKU('OB'));
  expect(await item(RT(30))).toBeUndefined();
  await scan(page, RT(30));
  await expect(page.locator('.rcn-flash--ok')).toContainText(`new sticker ${RT(30)}`);
  const nn = await item(RT(30));
  expect(nn.sku).toBe(SKU('OB')); expect(nn.size).toBe('11'); expect(Number(nn.recount_id)).toBe(recountId);
  expect((await item(VX(33))).status).toBe('sold');
  expect((await item(VX(33))).recount_id).toBeNull();
  await expect.poll(() => waiting(WH.username)).toBeUndefined();
  await flat();
});

test('"Wrong size?": a counted pair whose record has the wrong size is corrected from My last scans, stays counted, and the same barcode then asks', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  // Two pairs received under size 12.5 with one barcode; the boxes are really size 12.
  const [A, B] = [V(28), V(29)]; const upc = UPC(28);
  for (const v of [A, B]) await q(
    `INSERT INTO items (vin, batch_id, name, sku, size, upc, status, with_box, source, created_by, created_at, cost)
     VALUES ($1,$2,'E2E Recount Z',$3,'12.5',$4,'needs_shelf',true,'manual','e2e', now() - interval '1 day', 50)`, [v, batchId, SKU('Z'), upc]);
  // The box agrees with its own wrong record: counted at once, no question.
  expect(await call(request, WH, { action: 'vin', vin: A, site: 'manheim', upc })).toMatchObject({ status: 200, state: 'counted', checked: 'box' });

  expect(await call(request, WH, { action: 'size_fix', vin: B, size: '12' })).toMatchObject({ status: 409 });        // not counted yet
  expect(await call(request, WH, { action: 'size_fix', vin: A, size: '12.5' })).toMatchObject({ status: 400 });      // already that size
  expect(await call(request, WH, { action: 'size_fix', vin: A, size: '???' })).toMatchObject({ status: 400 });
  expect((await call(request, PH, { action: 'size_fix', vin: A, size: '12' })).status).toBe(403);
  expect((await item(A)).size).toBe('12.5');

  // It meets a Close (Codex QA): the count's row is held as Close holds it, then closed. Nothing changes.
  {
    const client = await pool.connect();
    let late;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT id FROM recounts WHERE id = $1 AND status = 'open' FOR UPDATE`, [recountId]);
      const pending = call(request, WH, { action: 'size_fix', vin: A, size: '12' });
      await new Promise((r) => setTimeout(r, 700));
      await client.query(`UPDATE recounts SET status = 'closed' WHERE id = $1`, [recountId]);
      await client.query('COMMIT');
      late = await pending;
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
      await q(`UPDATE recounts SET status = 'open' WHERE id = $1`, [recountId]);
    }
    expect(late).toMatchObject({ status: 409, noCount: true, error: 'The count was just closed.' });
    const still = await item(A);
    expect(still.size).toBe('12.5'); expect(still.upc).toBe(upc);
    expect((await q(`SELECT size, note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, A]))[0]).toMatchObject({ size: '12.5', note: null });
    expect(await q(`SELECT 1 FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.details->>'size_to' = '12'`, [A])).toHaveLength(0);
  }
  // Not for a pair that was sold before it arrived, or is held for an issue: someone who can see the order decides.
  for (const st of ['pre_sold', 'issue']) {
    await q(`UPDATE items SET status = $2 WHERE vin = $1`, [A, st]);
    const no = await call(request, WH, { action: 'size_fix', vin: A, size: '12' });
    expect(no.status).toBe(409); expect(no.error).toMatch(/cannot be changed here/);
  }
  await q(`UPDATE items SET status = 'needs_shelf', synced_shopify = true, price = 150 WHERE vin = $1`, [A]);   // listed under the old size
  expect((await item(A)).size).toBe('12.5');

  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  const row = page.locator('.rcn-log li').filter({ hasText: A });
  await row.getByTestId('rcn-size-fix').click();
  await expect(page.getByTestId('rcn-size-input')).toBeFocused();
  await page.getByTestId('rcn-size-save').click();
  await expect(page.getByTestId('rcn-size-form')).toContainText('Type the size');
  await page.getByTestId('rcn-size-input').fill('12');
  await page.getByTestId('rcn-size-input').press('Enter');
  await expect(page.locator('.rcn-scan')).toContainText('it was 12.5, and it is now 12');
  await expect(page.locator('.rcn-scan')).toContainText('listed under the old size');
  await expect(row).toContainText('its size was corrected');
  await expect(row).toContainText('size 12 ');

  const a = await item(A);
  expect(a.size).toBe('12'); expect(a.upc).toBe(upc);                 // keeps the barcode it was counted by
  expect(Number(a.price)).toBe(150);                                  // a listed pair keeps its price, as on Inventory
  expect(await q(`SELECT 1 FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.details->>'size_to' = '12'`, [A])).toHaveLength(1);
  expect(Number(a.recount_id)).toBe(recountId); expect(a.recount_site).toBe('manheim'); expect(a.status).toBe('needs_shelf');
  const [log] = await q(`SELECT size, note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, A]);
  expect(log.size).toBe('12'); expect(log.note).toMatch(/size corrected by .*: 12\.5 → 12/);
  expect((await q(`SELECT count(*)::int n FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, A]))[0].n).toBe(1);

  // The next box with that barcode no longer agrees silently with the wrong record: it is asked.
  const next = await call(request, WH, { action: 'vin', vin: B, site: 'manheim', upc });
  expect(next.status).toBe(200);
  expect(next.state).not.toBe('counted');
  expect((await item(B)).recount_id).toBeNull();
  if (next.token) await call(request, WH, { action: 'skip', token: next.token });
});

test('"Wrong shoe?": a counted pair saved under the wrong style code is corrected from My last scans, stays counted, and keeps its size and sticker', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  // A pair with no sticker was added under the style code of a wrong label on the box.
  const A = V(27); const B = V(26);
  for (const v of [A, B]) await q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, created_at, cost, price)
     VALUES ($1,$2,'E2E Recount Wrong Label',$3,'12','needs_shelf',true,'manual','e2e', now() - interval '1 day', 50, 140)`, [v, batchId, SKU('W')]);
  await q(`UPDATE items SET upc = $2 WHERE vin = $1`, [A, UPC(27)]);
  expect(await call(request, WH, { action: 'vin', vin: A, site: 'manheim', upc: UPC(27) })).toMatchObject({ status: 200, state: 'counted' });
  const RIGHT = `${SKU('W')}-R`;

  expect(await call(request, WH, { action: 'shoe_fix', vin: B, sku: RIGHT, name: 'E2E Right Shoe' })).toMatchObject({ status: 409 });   // not counted yet
  expect(await call(request, WH, { action: 'shoe_fix', vin: A, sku: SKU('W'), name: 'E2E Right Shoe' })).toMatchObject({ status: 400 });   // already that shoe
  expect(await call(request, WH, { action: 'shoe_fix', vin: A, sku: RIGHT })).toMatchObject({ status: 400 });                              // not looked up: no name
  expect((await call(request, PH, { action: 'shoe_fix', vin: A, sku: RIGHT, name: 'E2E Right Shoe' })).status).toBe(403);
  await q(`UPDATE items SET status = 'pre_sold' WHERE vin = $1`, [A]);
  const no = await call(request, WH, { action: 'shoe_fix', vin: A, sku: RIGHT, name: 'E2E Right Shoe' });
  expect(no.status).toBe(409); expect(no.error).toMatch(/its shoe cannot be changed here/);
  expect((await call(request, ADMIN, { action: 'shoe_fix', vin: A, sku: RIGHT, name: 'E2E Right Shoe' })).status).toBe(409);   // no admin exception without the admin card's guards
  // listed under the old style code, with the old shoe's picture, gender and colourway
  await q(`UPDATE items SET status = 'needs_shelf', synced_shopify = true, added_to_intel_inv = true, instore_listed_alias = true, goat_only = true, shelf_price = 60, listed_price = 139, image_url = 'https://example.com/old.png', gender = 'women', colorway = 'Old/Colour' WHERE vin = $1`, [A]);
  // the line showed another code than the record holds now: somebody changed it meanwhile
  expect(await call(request, WH, { action: 'shoe_fix', vin: A, sku: RIGHT, name: 'E2E Right Shoe', from: 'SOME-OTHER-CODE' })).toMatchObject({ status: 409, changed: true });
  expect((await item(A)).sku).toBe(SKU('W'));

  // The page looks the code up first and shows the shoe; a code nobody knows is not saved.
  await page.route('**/api/sku-search', async (route) => {
    const sku = String(route.request().postDataJSON()?.sku || '').toUpperCase();
    if (sku === RIGHT.toUpperCase()) return route.fulfill({ json: { ok: true, product: { sku: RIGHT, name: 'E2E Right Shoe', image: null, gender: 'men', colorway: 'White/Orange', sizes: [] } } });
    return route.fulfill({ status: 404, json: { ok: false, error: 'No product found for that SKU.' } });
  });
  await loginAs(page, 'warehouse');
  await open(page, 'manheim');
  const row = page.locator('.rcn-log li').filter({ hasText: A });
  await row.getByTestId('rcn-shoe-fix').click();
  await expect(page.getByTestId('rcn-shoe-input')).toBeFocused();
  await page.getByTestId('rcn-shoe-find').click();
  await expect(page.getByTestId('rcn-shoe-form')).toContainText('Type the style code');
  await page.getByTestId('rcn-shoe-input').fill('NOT-A-CODE');
  await page.getByTestId('rcn-shoe-input').press('Enter');
  await expect(page.getByTestId('rcn-shoe-form')).toContainText('We do not know the style code');
  await expect(page.getByTestId('rcn-shoe-save')).toHaveCount(0);
  await page.getByTestId('rcn-shoe-input').fill(RIGHT);
  await page.getByTestId('rcn-shoe-input').press('Enter');
  await expect(page.getByTestId('rcn-shoe-found')).toContainText('E2E Right Shoe');
  expect((await item(A)).sku).toBe(SKU('W'));                           // found is not saved
  await page.getByTestId('rcn-shoe-save').click();
  await expect(page.locator('.rcn-scan')).toContainText(`it is now ${RIGHT}`);
  await expect(page.locator('.rcn-scan')).toContainText('must be listed again');
  await expect(row).toContainText('its shoe was corrected');
  await expect(row).toContainText(`it was saved as ${SKU('W')}`);

  const a = await item(A);
  expect(a.sku).toBe(RIGHT); expect(a.name).toBe('E2E Right Shoe'); expect(a.size).toBe('12'); expect(a.upc).toBe(UPC(27));
  expect(a.price).toBeNull(); expect(a.listed_price).toBeNull();       // the old shoe's prices are not kept
  expect([a.synced_shopify, a.added_to_intel_inv, a.synced_alias, a.synced_stockx]).toEqual([false, false, false, false]);   // not a listing of this shoe
  expect([a.instore_listed_alias, a.instore_listed_stockx, a.instore_listed_shopify]).toEqual([false, false, false]);
  expect(a.image_url).toBeNull(); expect(a.gender).toBe('men'); expect(a.colorway).toBe('White/Orange');                    // nothing of the old shoe stays
  expect(Number(a.cost)).toBe(50); expect(Number(a.shelf_price)).toBe(60);   // what was paid for this pair stays
  expect(a.goat_only).toBe(false);                                           // a listing decision made for the old shoe
  expect(Number(a.recount_id)).toBe(recountId); expect(a.recount_site).toBe('manheim'); expect(a.status).toBe('needs_shelf');
  expect(await q(`SELECT 1 FROM item_events e JOIN items i ON i.id = e.item_id WHERE i.vin = $1 AND e.details->>'sku_to' = $2`, [A, RIGHT])).toHaveLength(1);
  const [log] = await q(`SELECT sku, name, size, note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, A]);
  expect(log.sku).toBe(RIGHT); expect(log.name).toBe('E2E Right Shoe'); expect(log.size).toBe('12'); expect(log.note).toMatch(/shoe corrected by /);
});

test('admin: pick a counter, browse the pairs they counted, and correct a size; a pre-sold pair is the admin\'s to correct, not the counter\'s', async ({ page, request }) => {
  test.skip(!recountId, 'count not started');
  const A = V(28);                                   // counted by the warehouse counter in the test above, now size 12
  const list = (user, extra = '') => request.get(`/api/recount/report?list=person_pairs&id=${recountId}&username=${WH.username}${extra}`, { headers: auth(user) });
  expect((await list(WH)).status()).toBe(403);       // the browsing list is the admin's
  expect((await list(PH)).status()).toBe(403);
  const all = (await (await list(ADMIN)).json()).rows;
  expect(all.length).toBeGreaterThan(1);
  expect(new Set(all.map((r) => r.vin)).size).toBe(all.length);                       // one line per pair
  expect(all.find((r) => r.vin === A)).toMatchObject({ size: '12', sku: SKU('Z') });   // the record as it reads NOW
  const found = (await (await list(ADMIN, `&q=${encodeURIComponent(A.slice(-6))}`)).json()).rows;
  expect(found.map((r) => r.vin)).toEqual([A]);
  expect((await (await list(ADMIN, '&q=%25')).json()).rows).toHaveLength(0);          // a % is a character, not a wildcard

  // A pre-sold pair: the counter is refused, the admin is not.
  await q(`UPDATE items SET status = 'pre_sold' WHERE vin = $1`, [A]);
  expect((await call(request, WH, { action: 'size_fix', vin: A, size: '11.5' })).status).toBe(409);
  expect(await call(request, ADMIN, { action: 'size_fix', vin: A, size: '11.5' })).toMatchObject({ status: 200, from: '12', to: '11.5' });
  await q(`UPDATE items SET status = 'sold' WHERE vin = $1`, [A]);
  const sold = await call(request, ADMIN, { action: 'size_fix', vin: A, size: '12' });
  expect(sold.status).toBe(409); expect(sold.error).toMatch(/Inventory page/);
  await q(`UPDATE items SET status = 'needs_shelf' WHERE vin = $1`, [A]);
  // A save that names another count (its list was read before that count ended) is refused.
  const other = await call(request, ADMIN, { action: 'size_fix', vin: A, size: '9', recountId: recountId + 1000 });
  expect(other.status).toBe(409); expect(other.noCount).toBe(true);
  expect((await item(A)).size).toBe('11.5');
  // A save typed against an older reading of the record (the list said 12) overwrites nothing.
  const old = await call(request, ADMIN, { action: 'size_fix', vin: A, size: '9', from: '12' });
  expect(old.status).toBe(409); expect(old.changed).toBe(true); expect(old.error).toMatch(/size 11\.5 now/);
  expect((await item(A)).size).toBe('11.5');
  // The same size as the list showed, but the record was edited since (12 → 13 → 12 would look like this).
  const aba = await call(request, ADMIN, { action: 'size_fix', vin: A, size: '9', from: '11.5', rev: '2020-01-01 00:00:00+00' });
  expect(aba.status).toBe(409); expect(aba.changed).toBe(true);
  expect((await item(A)).size).toBe('11.5');

  // The screen: Progress tab, pick the counter, find the pair, change the size.
  await loginAs(page, 'admin');
  await page.goto('/recount?tab=progress');
  const card = page.getByTestId('rcn-fix-sizes');
  await card.getByLabel('Counter').selectOption(WH.username);
  await expect(card.getByTestId('rcn-fix-row').first()).toBeVisible();
  await card.getByLabel('Find a pair').fill(A.slice(-6));
  await expect(card.getByTestId('rcn-fix-row')).toHaveCount(1);
  await expect(card.getByTestId('rcn-fix-row')).toContainText('size 11.5');
  await card.getByTestId('rcn-fix-open').click();
  await card.getByTestId('rcn-fix-input').fill('12');
  await card.getByTestId('rcn-fix-save').click();
  await expect(card).toContainText('it was 11.5, and it is now 12');
  await expect(card.getByTestId('rcn-fix-row')).toContainText('size 12');
  const a = await item(A);
  expect(a.size).toBe('12'); expect(Number(a.recount_id)).toBe(recountId); expect(a.recount_site).toBe('manheim');
  expect((await q(`SELECT note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, A]))[0].note).toMatch(/size corrected by Alex: 11\.5 → 12/);

  // "Change the shoe": the admin corrects the style code of a pair another person counted.
  {
    const NEW = `${SKU('Z')}-ADM`; const before = await item(A);
    const head = { action: 'shoe_fix', vin: A, sku: NEW, name: 'E2E Admin Shoe' };
    const rev = (await (await list(ADMIN, `&q=${A.slice(-6)}`)).json()).rows[0].rev;
    expect(await call(request, ADMIN, { ...head, recountId: recountId + 1000, from: before.sku, rev })).toMatchObject({ status: 409, noCount: true });
    expect(await call(request, ADMIN, { ...head, recountId, from: 'OTHER-CODE', rev })).toMatchObject({ status: 409, changed: true });
    expect(await call(request, ADMIN, { ...head, recountId, from: before.sku, rev: '2020-01-01 00:00:00+00' })).toMatchObject({ status: 409, changed: true });
    // A pre-sold pair: nobody's here, an admin's neither (its style code ties it to its pre-sell listing).
    await q(`UPDATE items SET status = 'pre_sold' WHERE vin = $1`, [A]);
    const ps = await call(request, ADMIN, { ...head, recountId, from: before.sku, rev });
    expect(ps.status).toBe(409); expect(ps.error).toMatch(/pre-sell listing/);
    // A pair held for an issue: not the counter's, and an admin's only with the card's guards.
    await q(`UPDATE items SET status = 'issue' WHERE vin = $1`, [A]);
    expect((await call(request, WH, { ...head, from: before.sku })).status).toBe(409);
    expect((await call(request, ADMIN, head)).status).toBe(409);
    expect((await item(A)).sku).toBe(before.sku);
    await page.route('**/api/sku-search', async (route) => {
      const sku = String(route.request().postDataJSON()?.sku || '').toUpperCase();
      if (sku === NEW.toUpperCase()) return route.fulfill({ json: { ok: true, product: { sku: NEW, name: 'E2E Admin Shoe', image: null, gender: 'men', colorway: 'Grey', sizes: [] } } });
      return route.fulfill({ status: 404, json: { ok: false, error: 'No product found for that SKU.' } });
    });
    await card.getByTestId('rcn-fix-shoe-open').click();
    await card.getByTestId('rcn-fix-shoe-input').fill('NOPE-1');
    await card.getByTestId('rcn-fix-shoe-save').click();
    await expect(card.getByTestId('rcn-fix-shoe-form')).toContainText('We do not know the style code');
    await card.getByTestId('rcn-fix-shoe-input').fill(NEW);
    await card.getByTestId('rcn-fix-shoe-save').click();
    await expect(card.getByTestId('rcn-fix-shoe-found')).toContainText('E2E Admin Shoe');
    expect((await item(A)).sku).toBe(before.sku);                       // found is not saved
    await card.getByTestId('rcn-fix-shoe-save').click();
    await expect(card).toContainText(`it is now ${NEW}`);
    await expect(card.getByTestId('rcn-fix-row')).toContainText(NEW);
    const after = await item(A);
    expect(after.sku).toBe(NEW); expect(after.name).toBe('E2E Admin Shoe'); expect(after.size).toBe(before.size); expect(after.status).toBe('issue');
    expect(Number(after.recount_id)).toBe(recountId); expect(after.recount_site).toBe('manheim'); expect(after.synced_shopify).toBe(false);
    expect((await q(`SELECT sku, note FROM recount_scans WHERE recount_id = $1 AND vin = $2 AND result = 'counted'`, [recountId, A]))[0]).toMatchObject({ sku: NEW, note: expect.stringMatching(/shoe corrected by Alex: /) });
    await q(`UPDATE items SET status = 'needs_shelf' WHERE vin = $1`, [A]);
  }
  // The count is closed by someone else while the form is open: the save is refused, the card
  // goes, and the reason stays on the page. (The status is put back for the tests after this one.)
  await card.getByTestId('rcn-fix-open').click();
  await card.getByTestId('rcn-fix-input').fill('11');
  await q(`UPDATE recounts SET status = 'closed' WHERE id = $1`, [recountId]);
  try {
    await card.getByTestId('rcn-fix-save').click();
    await expect(page.getByTestId('rcn-fix-refused')).toContainText('The size was not changed.');
    await expect(page.getByTestId('rcn-fix-sizes')).toHaveCount(0);
    // The reason does not follow the admin around: another tab and back, and it is gone.
    await page.goto('/recount?tab=progress');
    await expect(page.getByTestId('rcn-fix-refused')).toHaveCount(0);
  } finally { await q(`UPDATE recounts SET status = 'open' WHERE id = $1`, [recountId]); }
  expect((await item(A)).size).toBe('12');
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
