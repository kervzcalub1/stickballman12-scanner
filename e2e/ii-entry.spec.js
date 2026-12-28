// II Export → "Enter in II by hand" (docs/context/ii-export.md).
//
// II's bulk upload does not fill its meta fields, so the relist after the recount is typed into
// II by the team. What has to hold:
//   · the unit of work is a SHOE: one style code ("KI4559" = "KI-4559") with all of its sizes;
//   · a shoe somebody took cannot be taken by anyone else, and one person holds one shoe;
//   · only the person holding a shoe can mark it; the mark is per pair (who, when, price), so a
//     size left unticked stays to do; "not entered after all" takes the mark off;
//   · the PH team and admins only (warehouse: 403); the page shows the lock to everybody.
// (The `price` action asks the live pricing rule, so it is stubbed on the page and not called here.)
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { iiShoeKey, iiStyleId, iiEntryRows, iiHistoryLine } from '../src/lib/iiExport.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const ONE = auth({ uid: 990401, username: `e2e_iie_one_${stamp}`, name: 'E2E IIE One', role: 'ph_team' });
const TWO = auth({ uid: 990402, username: `e2e_iie_two_${stamp}`, name: 'E2E IIE Two', role: 'ph_team' });
const ADMIN = auth({ uid: 990403, username: `e2e_iie_admin_${stamp}`, name: 'E2E IIE Admin', role: 'admin' });
const WH = auth({ uid: 990404, username: `e2e_iie_wh_${stamp}`, name: 'E2E IIE Wh', role: 'warehouse' });
const URL = '/api/ii-export/entry';

test.afterAll(async () => {
  await q(`DELETE FROM ii_entry_claims WHERE username LIKE $1`, [`e2e_iie_%_${stamp}`]);
  await q(`DELETE FROM ii_entry_log WHERE username LIKE $1`, [`e2e_iie_%_${stamp}`]);
  await q(`DELETE FROM items WHERE vin LIKE $1`, [`E2E-IIE-${stamp}-%`]);
  await pool.end();
});

test('rows: one shoe is one style code; pairs taken, pairs that came later and each finished piece of work are separate rows', () => {
  expect(iiStyleId({ sku: 'ki-4559 / HV1-200' })).toBe('KI-4559');
  expect(iiShoeKey({ id: 1, sku: 'KI-4559' })).toBe('KI4559');
  expect(iiShoeKey({ id: 2, sku: 'KI4559' })).toBe('KI4559');
  expect(iiShoeKey({ id: 3, sku: '' })).toBe('#3');
  const rows = [
    { id: 1, vin: 'a', name: 'Nike Test', sku: 'KI-4559', size: '10', global_indicator: 100 },
    { id: 2, vin: 'b', name: 'Nike Test', sku: 'KI4559', size: '9', global_indicator: 100 },
    { id: 3, vin: 'c', name: 'Nike Test', sku: 'KI-4559', size: '9', global_indicator: 100 },                    // came in after the row was taken
    { id: 4, vin: 'd', name: 'Nike Test', sku: 'KI-4559', size: '8', global_indicator: 100, ii_entered_at: '2026-12-29T10:00:00Z', ii_entered_by: 'Ann', ii_entry_id: 7 },
    { id: 8, vin: 'h', name: 'Nike Test', sku: 'KI-4559', size: '8', global_indicator: 100, ii_entered_at: '2026-12-29T12:00:00Z', ii_entered_by: 'Cy', ii_entry_id: 9 },
    { id: 5, vin: 'e', name: 'Nike Hoodie', sku: 'HD-1', size: 'XL' },                         // not a shoe size: on no row
    { id: 6, vin: 'f', name: 'Nike Other', sku: 'AB-1', size: '9', ii_entered_at: '2026-12-29T11:00:00Z', ii_entered_by: 'Bo', ii_entry_id: 8 },
    { id: 7, vin: 'g', name: 'No Code', sku: '', size: '9' },
  ];
  const claim = { id: 12, code: 'KI4559', holder: 'dee', ids: [1, 2], username: 'dee', name: 'Dee' };
  const out = iiEntryRows(rows, { claims: [claim] });
  // By style code, none last; within a shoe: done rows (oldest first), the row being worked on, the new row.
  expect(out.map((r) => r.key)).toEqual(['d:AB1:8', 'd:KI4559:7', 'd:KI4559:9', 'w:12', 't:KI4559', 't:#7']);
  const [, annRow, cyRow, working, later] = out;
  expect(annRow).toMatchObject({ state: 'done', pairs: 1, enteredBy: 'Ann', entryId: 7 });      // two finished pieces of work
  expect(cyRow).toMatchObject({ state: 'done', pairs: 1, enteredBy: 'Cy', entryId: 9 });        // stay two rows
  expect(working).toMatchObject({ state: 'working', pairs: 2, alreadyIn: 2 });
  expect(working.lines.map((l) => [l.size, l.quantity])).toEqual([['9', 1], ['10', 1]]);       // shoe order; only the pairs taken
  expect(later).toMatchObject({ state: 'todo', pairs: 1, alreadyIn: 2 });                      // the late pair is NOT on the taken row
  expect(later.waitFor.name).toBe('Dee');                                                      // and cannot be taken while Dee works
  expect(iiEntryRows(rows).find((r) => r.key === 't:KI4559')).toMatchObject({ pairs: 3, waitFor: null });

  expect(iiHistoryLine({ action: 'taken', user_name: 'Dee', pairs: 2, note: 'Sizes: 9 × 1, 10 × 1.' })).toBe('Dee took this row to enter it in II (2 pairs). Sizes: 9 × 1, 10 × 1.');
  expect(iiHistoryLine({ action: 'done', user_name: 'Dee', pairs: 1 })).toBe('Dee marked 1 pair as entered in II.');
  for (const a of ['given_back', 'released', 'ran_out', 'unmarked']) expect(iiHistoryLine({ action: a, user_name: 'Dee', pairs: 1 })).toMatch(/^.*Dee.*\.$/);
});

test('take locks the shoe, one shoe a person, only the holder marks it, and a mark can be taken off', async ({ request }) => {
  const [batch] = await q(`INSERT INTO batches (kind, origin, status) VALUES ('receiving', 'e2e ii entry', 'committed') RETURNING id`);
  const A = `E2E-IIE${stamp}-A`; const B = `E2E-IIE${stamp}-B`;
  const add = async (tag, sku, size) => (await q(
    `INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status, with_box) VALUES ($1,$2,'Nike E2E IIE',$3,$4,100,'in_stock',true) RETURNING id`,
    [`E2E-IIE-${stamp}-${tag}`, batch.id, sku, size]))[0].id;
  const a9 = await add('a9', A, '9'); const a9b = await add('a9b', A, '9'); const a10 = await add('a10', A, '10');
  await add('b9', B, '9');
  const codeA = iiShoeKey({ sku: A }); const codeB = iiShoeKey({ sku: B });
  const post = (h, data) => request.post(URL, { headers: h, data });

  expect((await request.get(URL)).status()).toBe(401);
  expect((await request.get(URL, { headers: WH })).status()).toBe(403);
  expect((await post(WH, { action: 'take', code: codeA })).status()).toBe(403);
  const full = await (await request.get(URL, { headers: ONE })).json();
  expect(full.me).toMatchObject({ name: 'E2E IIE One', admin: false });
  expect(full.rows.filter((r) => iiShoeKey(r) === codeA)).toHaveLength(3);

  // One takes A. Two cannot; One cannot take a second shoe; taking A again is the same hold.
  const took = await post(ONE, { action: 'take', code: codeA });
  expect(took.status()).toBe(200);
  expect((await took.json()).rows).toHaveLength(3);
  const refused = await post(TWO, { action: 'take', code: codeA });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).heldBy.name).toBe('E2E IIE One');
  const second = await post(ONE, { action: 'take', code: codeB });
  expect(second.status()).toBe(409);
  expect((await second.json()).mineOther.code).toBe(codeA);
  expect((await post(ONE, { action: 'take', code: codeA })).status()).toBe(200);
  const light = await (await request.get(`${URL}?light=1`, { headers: TWO })).json();
  expect(light.claims.find((c) => c.code === codeA)).toMatchObject({ name: 'E2E IIE One' });

  // Two can neither mark nor release One's shoe.
  expect((await post(TWO, { action: 'done', code: codeA, ids: [a9] })).status()).toBe(409);
  expect((await (await post(TWO, { action: 'release', code: codeA })).json()).freed).toBe(false);
  expect((await post(ONE, { action: 'done', code: codeA, ids: [] })).status()).toBe(400);

  // A pair that comes in while One works is NOT part of One's row: One cannot mark it.
  const late = await add('late', A, '11');
  const notMine = await post(ONE, { action: 'done', code: codeA, ids: [late] });
  expect(notMine.status()).toBe(409);
  expect((await notMine.json()).lost).toBeUndefined();                                       // refused, and One still holds the row

  // One marks size 9 only: two pairs marked, size 10 stays to do, and the shoe is free again.
  const before = new Date(Date.now() - 5000).toISOString();
  const done = await (await post(ONE, { action: 'done', code: codeA, ids: [a9, a9b, late, 999999999] })).json();
  expect(done).toMatchObject({ ok: true, marked: 2 });
  const [m9] = await q(`SELECT ii_entered_by, ii_entered_at FROM items WHERE id = $1`, [a9]);
  expect(m9.ii_entered_by).toBe('E2E IIE One'); expect(m9.ii_entered_at).not.toBeNull();
  expect((await q(`SELECT ii_entered_at FROM items WHERE id = $1`, [a10]))[0].ii_entered_at).toBeNull();
  expect((await q(`SELECT ii_entered_at FROM items WHERE id = $1`, [late]))[0].ii_entered_at).toBeNull();      // the late pair: its own row
  const after = await (await request.get(`${URL}?light=1&since=${encodeURIComponent(before)}`, { headers: TWO })).json();
  expect(after.claims.find((c) => c.code === codeA)).toBeUndefined();
  expect(after.marks.map((m) => Number(m.id)).sort()).toEqual([a9, a9b].map(Number).sort());

  // Two takes what is left; an admin frees a shoe left locked; then nothing is left to take.
  const twoTook = await (await post(TWO, { action: 'take', code: codeA })).json();
  // An admin releases THE hold it saw: without its number it is refused, and an old number frees nothing.
  expect((await post(ADMIN, { action: 'release', code: codeA })).status()).toBe(400);
  expect((await (await post(ADMIN, { action: 'release', code: codeA, claim: twoTook.claim.id + 100000 })).json()).freed).toBe(false);
  expect((await (await post(ADMIN, { action: 'release', code: codeA, claim: twoTook.claim.id })).json()).freed).toBe(true);
  expect((await post(TWO, { action: 'take', code: codeA })).status()).toBe(200);
  const second2 = await (await post(TWO, { action: 'done', code: codeA, ids: [a10, late] })).json();
  expect(second2.marked).toBe(2);
  expect(second2.entryId).not.toBe(done.entryId);                                           // a second piece of work: its own done row
  const gone = await post(ONE, { action: 'take', code: codeA });
  expect(gone.status()).toBe(409);
  expect((await gone.json()).gone).toBe(true);

  // "Not entered after all" is for ONE done row: One's two pairs come off, Two's row stays done.
  expect((await (await post(TWO, { action: 'undo', code: codeA, entry: done.entryId })).json()).unmarked).toBe(2);
  expect((await q(`SELECT count(*)::int AS n FROM items WHERE ii_entry_id = $1`, [second2.entryId]))[0].n).toBe(2);
  expect((await post(ONE, { action: 'take', code: codeA })).status()).toBe(200);
  expect((await (await post(ONE, { action: 'release', code: codeA })).json()).freed).toBe(true);

  // The History says who took, marked, released and gave back, in order.
  const { events } = await (await request.get(`${URL}?history=${codeA}`, { headers: TWO })).json();
  expect(events.map((e) => `${e.action}:${e.user_name}`)).toEqual([
    'taken:E2E IIE One', 'done:E2E IIE One', 'taken:E2E IIE Two', 'released:E2E IIE Admin', 'taken:E2E IIE Two', 'done:E2E IIE Two',
    'unmarked:E2E IIE Two', 'taken:E2E IIE One', 'given_back:E2E IIE One']);
  expect(events[1]).toMatchObject({ pairs: 2 });
  expect(events[1].note).toContain('1 pair of the row was not entered');
  expect((await request.get(`${URL}?history=${codeA}`, { headers: WH })).status()).toBe(403);
});

test('Codex QA: a shared login is two holders, a hold that ran out marks nothing, and a done row keeps a pair that sold', async ({ request }) => {
  const [batch] = await q(`INSERT INTO batches (kind, origin, status) VALUES ('receiving', 'e2e ii entry qa', 'committed') RETURNING id`);
  const C = `E2E-IIE${stamp}-C`; const D = `E2E-IIE${stamp}-D`;
  const add = async (tag, sku, size) => Number((await q(
    `INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status, with_box) VALUES ($1,$2,'Nike E2E IIE QA',$3,$4,100,'in_stock',true) RETURNING id`,
    [`E2E-IIE-${stamp}-${tag}`, batch.id, sku, size]))[0].id);
  const c9 = await add('c9', C, '9'); const c10 = await add('c10', C, '10'); await add('d9', D, '9');
  const codeC = iiShoeKey({ sku: C }); const codeD = iiShoeKey({ sku: D });
  // Two people on ONE account (the shared admin login), each in their own browser.
  const SHARED = auth({ uid: 990405, username: `e2e_iie_shared_${stamp}`, name: 'E2E IIE Shared', role: 'admin' });
  const post = (device, data) => request.post(URL, { headers: SHARED, data: { ...data, device } });
  const devA = `e2e-device-a-${stamp}`; const devB = `e2e-device-b-${stamp}`;

  expect((await post(devA, { action: 'take', code: codeC })).status()).toBe(200);
  const other = await post(devB, { action: 'take', code: codeC });
  expect(other.status()).toBe(409);                                                          // not "it is already yours"
  expect((await other.json()).heldBy.holder).toContain(devA);
  expect((await post(devB, { action: 'done', code: codeC, ids: [c9] })).status()).toBe(409);  // B cannot mark A's row
  expect((await (await post(devB, { action: 'release', code: codeC, mine: true })).json()).freed).toBe(false);   // nor give it back as "mine"
  expect((await post(devB, { action: 'take', code: codeD })).status()).toBe(200);            // B holds its own row at the same time
  const full = await (await request.get(`${URL}?device=${devB}`, { headers: SHARED })).json();
  expect(full.me.holder).toContain(devB);
  expect(full.claims.filter((c) => c.username === `e2e_iie_shared_${stamp}`)).toHaveLength(2);
  expect((await (await post(devB, { action: 'release', code: codeD, mine: true })).json()).freed).toBe(true);

  // A's hold runs out (the page was closed for more than 10 minutes): Done marks nothing.
  await q(`UPDATE ii_entry_claims SET heartbeat_at = now() - interval '11 minutes' WHERE code = $1`, [codeC]);
  const late = await post(devA, { action: 'done', code: codeC, ids: [c9, c10] });
  expect(late.status()).toBe(409);
  expect((await late.json()).lost).toBe(true);
  expect((await q(`SELECT count(*)::int AS n FROM items WHERE id = ANY($1::bigint[]) AND ii_entered_at IS NOT NULL`, [[c9, c10]]))[0].n).toBe(0);

  // Taken again and done; then one of the two pairs sells. The done row still holds both pairs.
  expect((await post(devA, { action: 'take', code: codeC })).status()).toBe(200);
  const done = await (await post(devA, { action: 'done', code: codeC, ids: [c9, c10] })).json();
  expect(done.marked).toBe(2);
  await q(`UPDATE items SET status = 'sold' WHERE id = $1`, [c9]);
  const after = await (await request.get(`${URL}?device=${devA}`, { headers: SHARED })).json();
  const row = iiEntryRows(after.rows).find((r) => r.code === codeC && r.state === 'done');
  expect(row.pairs).toBe(2); expect(Number(row.entryId)).toBe(done.entryId);
  const hist = (await (await request.get(`${URL}?history=${codeC}`, { headers: SHARED })).json()).events.map((e) => e.action);
  expect(hist).toEqual(['taken', 'ran_out', 'taken', 'done']);

  // "Not entered after all" on that row: the pair still in stock goes back to To do, the sold one keeps its mark.
  const undone = await (await post(devA, { action: 'undo', code: codeC, entry: done.entryId })).json();
  expect(undone).toMatchObject({ unmarked: 1, kept: 1 });
  expect((await q(`SELECT ii_entered_at FROM items WHERE id = $1`, [c9]))[0].ii_entered_at).not.toBeNull();
  expect((await q(`SELECT ii_entered_at FROM items WHERE id = $1`, [c10]))[0].ii_entered_at).toBeNull();
  const again = iiEntryRows(undone.rows);
  expect(again.find((r) => r.code === codeC && r.state === 'done').pairs).toBe(1);
  expect(again.find((r) => r.code === codeC && r.state === 'todo').pairs).toBe(1);
});

test('the page: take a shoe, see today’s prices, mark it done; a shoe someone else holds cannot be taken', async ({ page }) => {
  const row = (id, sku, size, extra = {}) => ({ id, vin: `V${id}`, name: `Nike Page Shoe ${sku}`, sku, size, global_indicator: 100, cost: 50, status: 'in_stock', created_at: '2026-12-01T12:00:00Z', ...extra });
  let rows = [row(1, 'PG-100', '9'), row(2, 'PG-100', '9'), row(3, 'PG-100', '10'), row(4, 'PG-200', '8')];
  let claims = [{ id: 1, code: 'PG200', holder: 'other', ids: [4], username: 'other', name: 'Karen', claimedAt: '2026-12-29T15:00:00Z', prices: null, pricedAt: null }];
  const me = { holder: 'admin|page', username: 'admin', name: 'E2E Admin', admin: true };
  const acts = [];
  await page.route('**/api/ii-export/entry**', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      if (req.url().includes('history=')) return route.fulfill({ json: { ok: true, events: [{ id: 1, entry_id: 2, action: 'taken', user_name: 'E2E Admin', pairs: 3, note: 'Sizes: 9 × 2, 10 × 1.', created_at: '2026-12-29T15:00:00Z' }] } });
      if (req.url().includes('light=1')) return route.fulfill({ json: { ok: true, claims, marks: [], at: new Date().toISOString() } });
      return route.fulfill({ json: { ok: true, rows, claims, me, markup: 12, claimMinutes: 10, at: new Date().toISOString() } });
    }
    const b = req.postDataJSON(); acts.push(b.action);
    const mine = { id: 2, code: 'PG100', holder: me.holder, ids: [1, 2, 3], username: me.username, name: me.name, claimedAt: new Date().toISOString(), prices: null, pricedAt: null };
    const shoe = rows.filter((r) => r.sku === 'PG-100');
    if (b.action === 'take') { claims = [...claims, mine]; return route.fulfill({ json: { ok: true, claim: mine, rows: shoe } }); }
    if (b.action === 'price') {
      const priced = { ...mine, prices: { 9: { value: 200, basis: 'consigned' }, 10: { value: null, basis: null } }, pricedAt: new Date().toISOString() };
      claims = claims.map((c) => (c.code === 'PG100' ? priced : c));
      return route.fulfill({ json: { ok: true, configured: true, claim: priced, rows: shoe } });
    }
    if (b.action === 'done') {
      rows = rows.map((r) => (b.ids.includes(r.id) ? { ...r, ii_entered_at: new Date().toISOString(), ii_entered_by: me.name, ii_entry_id: 2 } : r));
      claims = claims.filter((c) => c.code !== 'PG100');
      return route.fulfill({ json: { ok: true, marked: b.ids.length, notMarked: 0, rows: rows.filter((r) => r.sku === 'PG-100') } });
    }
    return route.fulfill({ json: { ok: true, claim: mine } });
  });
  await loginAs(page, 'admin');
  await page.goto('/ii-export');
  await expect(page.getByRole('tab', { name: 'To do (1)' })).toBeVisible();
  await page.getByRole('tab', { name: 'Being worked on (1)' }).click();
  await expect(page.getByText(/Karen took this row at .* EST and is working on it\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take this row' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'To do (1)' }).click();
  await page.getByRole('button', { name: 'Take this row' }).click();
  const work = page.getByTestId('iie-work');
  await expect(work.getByText('You are working on this row.')).toBeVisible();
  await expect(work.getByText('Nike Page Shoe PG-100 (PG-100)')).toBeVisible();
  await expect(work.getByText('$224')).toBeVisible();                                  // 200 + 12 %
  await expect(work.getByText('The market has no price for this size.')).toBeVisible();
  await work.getByRole('checkbox', { name: 'I entered size 10 in II' }).uncheck();
  await work.getByRole('button', { name: /Done\. I entered this row in II\./ }).click();
  await expect(page.getByText(/is marked as entered in II: 2 pairs\. 1 pair of this shoe is still to do, on a row of the To do list/)).toBeVisible();
  expect(acts).toEqual(['take', 'price', 'done']);
  await expect(page.getByTestId('iie-work')).toHaveCount(0);
  await expect(page.getByRole('cell', { name: '10 × 1' })).toBeVisible();              // size 10 is still to enter, on its own row
  await expect(page.getByText('To do. These pairs came in after the shoe was entered.')).toBeVisible();
  await page.getByRole('tab', { name: 'Done (1)' }).click();
  await expect(page.getByRole('cell', { name: '9 × 2' })).toBeVisible();
  await page.getByRole('button', { name: '🕘 History' }).click();
  await expect(page.getByRole('dialog', { name: 'History' }).getByText('E2E Admin took this row to enter it in II (3 pairs). Sizes: 9 × 2, 10 × 1.')).toBeVisible();
});
