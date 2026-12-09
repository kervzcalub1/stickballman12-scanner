// "Take it" — one person claims an audit before working it, so two people never work the
// same record. On a batch received with no manifest, and on a buying request that needs
// auditing. The claim is a HARD gate: while somebody else holds it, every audit write on
// that record is refused with their name; the holder (or an admin) releases it.
import { test, expect } from '@playwright/test';
import { loadEnv } from './helpers/auth.js';
import { signToken, hashPassword } from '../api/_lib/util.js';
import pg from 'pg';

loadEnv();
const stamp = `${Date.now()}`.slice(-6);
const CAST = {
  ann: { username: 'e2e_take_ann', name: 'E2E Take Ann', role: 'warehouse', privileges: ['audit_buying'] },
  bob: { username: 'e2e_take_bob', name: 'E2E Take Bob', role: 'ph_team', privileges: ['audit_buying'] },
  buyer: { username: 'e2e_take_buyer', name: 'E2E Take Buyer', role: 'supplier', privileges: ['request_buying'] },
};
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const SUPER = { uid: 'superadmin', username: 'superadmin', name: 'Super Admin', role: 'superadmin' };

let pool;
const people = {};
let batchId;
let cartId;
const extraCarts = [];
const extraBatches = [];
const extraPos = [];
// A request seeded straight into a state, for the tests that need their own.
async function seedCart(status = 'receipted', extra = {}) {
  const id = Number((await pool.query(
    `INSERT INTO buy_carts (gc_merchant, buyer_user_id, buyer_name, retailer, purpose, status, receipt_total)
     VALUES ('nike', $1, $2, 'E2E Take Store', 'E2E: take the audit', $3, 100) RETURNING id`,
    [people.buyer.uid, people.buyer.name, status])).rows[0].id);
  extraCarts.push(id);
  if (extra.heldBy) await hold('buy_carts', id, extra.heldBy);
  return id;
}
async function seedBatch(kind = 'receiving') {
  const id = Number((await pool.query(
    `INSERT INTO batches (batch_code, status, kind, supplier_name, date_received, manifest_received)
     VALUES ($1,'committed',$2,'E2E Take Co', CURRENT_DATE, false) RETURNING id`,
    [`E2E-TAKE-${stamp}-${extraBatches.length + 2}`, kind])).rows[0].id);
  extraBatches.push(id);
  return id;
}
// Put a claim on a row directly — "somebody took it a moment ago", with no HTTP in between.
const hold = (table, id, who) => pool.query(
  `UPDATE ${table} SET audit_taken_by = $2, audit_taken_by_key = $3, audit_taken_at = now() WHERE id = $1`,
  [id, who.name, String(who.uid)]);
const actorOf = (u) => ({ uid: u.uid, username: u.username, name: u.name, role: u.role });

test.beforeAll(async () => {
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  for (const [key, u] of Object.entries(CAST)) {
    const { rows } = await pool.query(
      `INSERT INTO users (name, username, pass_hash, role, status, privileges)
       VALUES ($1,$2,$3,$4,'approved',$5)
       ON CONFLICT (username) DO UPDATE
         SET role = EXCLUDED.role, status = 'approved', privileges = EXCLUDED.privileges
       RETURNING id`,
      [u.name, u.username, hashPassword('e2e-not-used'), u.role, u.privileges],
    );
    people[key] = { ...u, uid: Number(rows[0].id) };
  }
  batchId = Number((await pool.query(
    `INSERT INTO batches (batch_code, status, kind, supplier_name, tracking_number, date_received, manifest_received)
     VALUES ($1,'committed','receiving','E2E Take Co',$2, CURRENT_DATE, false) RETURNING id`,
    [`E2E-TAKE-${stamp}`, `E2ETAKE${stamp}`])).rows[0].id);
  cartId = Number((await pool.query(
    `INSERT INTO buy_carts (gc_merchant, buyer_user_id, buyer_name, retailer, purpose, status, receipt_total)
     VALUES ('nike', $1, $2, 'E2E Take Store', 'E2E: take the audit', 'receipted', 100) RETURNING id`,
    [people.buyer.uid, people.buyer.name])).rows[0].id);
});

test.afterAll(async () => {
  if (batchId) await pool.query('DELETE FROM batches WHERE id = $1', [batchId]);
  for (const id of [cartId, ...extraCarts].filter(Boolean)) {
    await pool.query('DELETE FROM buy_cart_events WHERE cart_id = $1', [id]);
    await pool.query('DELETE FROM buy_cart_gift_cards WHERE cart_id = $1', [id]);
    await pool.query('DELETE FROM buy_carts WHERE id = $1', [id]);
  }
  for (const id of extraBatches) await pool.query('DELETE FROM batches WHERE id = $1', [id]);
  for (const id of extraPos) await pool.query('DELETE FROM purchase_orders WHERE id = $1', [id]);
  await pool?.end();
});

const tokenOf = (u) => signToken({ uid: u.uid, username: u.username, name: u.name, role: u.role });
const hdr = (u) => ({ Authorization: `Bearer ${tokenOf(u)}` });
const post = async (request, u, path, data) => {
  const res = await request.post(`/api/${path}`, { headers: hdr(u), data });
  return { status: res.status(), body: await res.json() };
};
const getJson = async (request, u, path) => (await request.get(`/api/${path}`, { headers: hdr(u) })).json();
async function as(page, u) {
  await page.addInitScript(([t, j]) => {
    sessionStorage.setItem('sb_session_token', t);
    sessionStorage.setItem('sb_user', j);
  }, [tokenOf(u), JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges: u.privileges || [] })]);
}

test('a no-manifest batch: one person takes the audit, nobody else can sign it until it is released', async ({ request }) => {
  const { ann, bob } = people;
  const take = await post(request, ann, 'batches/audit-take', { batchId, action: 'take' });
  expect(take.status).toBe(200);
  expect(take.body.take).toMatchObject({ audit_taken_by: ann.name, audit_taken_mine: true, audit_taken_can_release: true });
  // Taking what you already hold is a no-op, not an error.
  expect((await post(request, ann, 'batches/audit-take', { batchId, action: 'take' })).status).toBe(200);

  // The second person is told who has it — on the take, and on the sign-off.
  const second = await post(request, bob, 'batches/audit-take', { batchId, action: 'take' });
  expect(second.status).toBe(409);
  expect(second.body.error).toContain(ann.name);
  const sign = await post(request, bob, 'batches/audit', { batchId });
  expect(sign.status).toBe(409);
  expect(sign.body.error).toContain(ann.name);
  // An admin is refused the sign-off too — a claim is released, never walked over.
  expect((await post(request, ADMIN, 'batches/audit', { batchId })).status).toBe(409);
  expect((await pool.query('SELECT audited_at FROM batches WHERE id = $1', [batchId])).rows[0].audited_at).toBeNull();

  // Every reader sees the name; whose it is is answered per viewer, and the key never leaves.
  for (const [who, mine] of [[ann, true], [bob, false]]) {
    const list = await getJson(request, who, 'batches/list?kind=receiving&audit=pending');
    const row = list.batches.find((b) => Number(b.id) === batchId);
    expect(row).toMatchObject({ audit_taken_by: ann.name, audit_taken_mine: mine, audit_taken_can_release: mine });
    expect(row).not.toHaveProperty('audit_taken_by_key');
    const full = await getJson(request, who, `batches/full?id=${batchId}`);
    expect(full.batch).toMatchObject({ audit_taken_by: ann.name, audit_taken_mine: mine });
    expect(full.batch).not.toHaveProperty('audit_taken_by_key');
  }

  // Only the holder or an admin releases it.
  const notYours = await post(request, bob, 'batches/audit-take', { batchId, action: 'release' });
  expect(notYours.status).toBe(403);
  // An admin releases somebody else's by naming the claim on screen (when it was taken);
  // without that it is refused — "whoever has it now" is never released.
  expect((await post(request, ADMIN, 'batches/audit-take', { batchId, action: 'release' })).status).toBe(409);
  const shown = (await getJson(request, ADMIN, `batches/full?id=${batchId}`)).batch.audit_taken_at;
  const adminRelease = await post(request, ADMIN, 'batches/audit-take', { batchId, action: 'release', takenAt: shown });
  expect(adminRelease.status).toBe(200);
  expect(adminRelease.body.take.audit_taken_by).toBeNull();

  // Free again: the other person takes it, signs it, and the claim goes with the audit.
  expect((await post(request, bob, 'batches/audit-take', { batchId, action: 'take' })).status).toBe(200);
  expect((await post(request, bob, 'batches/audit', { batchId, note: 'checked' })).status).toBe(200);
  const row = (await pool.query('SELECT audited_by, audit_taken_by, audit_taken_by_key FROM batches WHERE id = $1', [batchId])).rows[0];
  expect(row).toMatchObject({ audited_by: bob.name, audit_taken_by: null, audit_taken_by_key: null });
  // Nothing left to take once it is signed.
  expect((await post(request, ann, 'batches/audit-take', { batchId, action: 'take' })).status).toBe(409);
});

test('the Batches page: Take it on the row, the name for everybody else', async ({ page, browser }) => {
  const { ann, bob } = people;
  await pool.query('UPDATE batches SET audited_at = NULL, audited_by = NULL, audit_taken_by = NULL, audit_taken_by_key = NULL, audit_taken_at = NULL WHERE id = $1', [batchId]);
  await as(page, ann);
  await page.goto(`/batches?audit=pending&q=E2ETAKE${stamp}`);
  const item = page.locator('.batch-nav-item', { hasText: `E2E-TAKE-${stamp}` }).first();
  await item.getByRole('button', { name: 'Take it' }).click();
  await expect(item.locator('.presence-badge')).toHaveText('You’re on this');
  await expect(item.getByRole('button', { name: 'Release' })).toBeVisible();
  // Taking it did not open the batch.
  await expect(page).toHaveURL(/audit=pending/);

  // Somebody else: the name, no Take it, and Mark audited is off on the batch itself.
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await as(other, bob);
  await other.goto(`/ph/batches?audit=pending&q=E2ETAKE${stamp}`);
  const theirs = other.locator('.batch-nav-item', { hasText: `E2E-TAKE-${stamp}` }).first();
  await expect(theirs.locator('.presence-badge')).toHaveText(`${ann.name} is on this`);
  await expect(theirs.getByRole('button', { name: 'Take it' })).toHaveCount(0);
  await expect(theirs.getByRole('button', { name: 'Release' })).toHaveCount(0);
  await theirs.locator('.batch-nav-row').click();
  await expect(other.getByRole('button', { name: 'Mark audited' })).toBeDisabled();
  await ctx.close();

  await item.getByRole('button', { name: 'Release' }).click();
  await expect(item.getByRole('button', { name: 'Take it' })).toBeVisible();
});

test('a buying request that needs auditing: taken by one auditor, refused to the other', async ({ request }) => {
  const { ann, bob, buyer } = people;
  const take = await post(request, ann, 'cart/audit-take', { cartId, action: 'take' });
  expect(take.status).toBe(200);
  expect(take.body.take).toMatchObject({ audit_taken_by: ann.name, audit_taken_mine: true, audit_taken_can_release: true });
  // The claim only — never the request (the screens re-read it), never the account key.
  expect(take.body).not.toHaveProperty('cart');
  expect(JSON.stringify(take.body)).not.toContain('audit_taken_by_key');

  const second = await post(request, bob, 'cart/audit-take', { cartId, action: 'take' });
  expect(second.status).toBe(409);
  expect(second.body.error).toContain(ann.name);

  // Every audit write is the holder's: the money audit, its notes and cards, the goods
  // sign-off, closing and writing off.
  for (const [path, data] of [
    ['cart/audit', { cartId, scope: 'money', cards: [{ id: 1, spent: 1, remaining: 0 }] }],
    ['cart/audit', { cartId, scope: 'goods' }],
    ['cart/audit-extras', { cartId, action: 'note', note: 'a note from the wrong desk' }],
    ['cart/close', { cartId }],
    ['cart/close', { cartId, writeOff: true, reason: 'lost in the post, nothing to recover' }],
  ]) {
    for (const who of [bob, ADMIN]) {
      const r = await post(request, who, path, data);
      expect(r.status, `${path} as ${who.name}`).toBe(409);
      expect(r.body.error).toContain(ann.name);
    }
  }
  expect((await pool.query('SELECT status FROM buy_carts WHERE id = $1', [cartId])).rows[0].status).toBe('receipted');
  // The holder is not refused on that ground (a note is the one write with nothing else to fail on).
  expect((await post(request, ann, 'cart/audit-extras', { cartId, action: 'note', note: 'mine to write' })).status).toBe(200);

  // The queue: the name for the desk, per-viewer "mine", and nothing for the buyer.
  const mineRow = (await getJson(request, ann, 'cart/list?status=receipted')).carts.find((c) => Number(c.id) === cartId);
  expect(mineRow).toMatchObject({ audit_taken_by: ann.name, audit_taken_mine: true });
  const theirRow = (await getJson(request, bob, 'cart/list?status=receipted')).carts.find((c) => Number(c.id) === cartId);
  expect(theirRow).toMatchObject({ audit_taken_by: ann.name, audit_taken_mine: false, audit_taken_can_release: false });
  expect(theirRow).not.toHaveProperty('audit_taken_by_key');
  const buyerRow = (await getJson(request, buyer, 'cart/list')).carts.find((c) => Number(c.id) === cartId);
  expect(buyerRow.audit_taken_by).toBeNull();
  expect(buyerRow.audit_taken_by_key).toBeUndefined();
  const buyerFull = await getJson(request, buyer, `cart/get?id=${cartId}`);
  expect((buyerFull.cart.events || []).some((e) => /audit_taken|audit_released/.test(e.kind))).toBe(false);

  // A buyer cannot take it; the other auditor cannot release it; the holder can.
  expect((await post(request, buyer, 'cart/audit-take', { cartId, action: 'take' })).status).toBe(403);
  expect((await post(request, bob, 'cart/audit-take', { cartId, action: 'release' })).status).toBe(403);
  const release = await post(request, ann, 'cart/audit-take', { cartId, action: 'release' });
  expect(release.status).toBe(200);
  expect(release.body.take.audit_taken_by).toBeNull();
  expect((await post(request, bob, 'cart/audit-take', { cartId, action: 'take' })).status).toBe(200);
  // An admin releases somebody else's.
  const bobs = (await getJson(request, ADMIN, `cart/get?id=${cartId}`)).cart;
  // What staff see of a take: the name, and no account id on the trail entry either.
  const taken = bobs.events.filter((e) => e.kind === 'audit_taken');
  expect(taken.length).toBe(2);
  expect(taken.every((e) => e.actor_id == null && e.actor_name)).toBe(true);
  expect(JSON.stringify(bobs)).not.toContain('audit_taken_by_key');
  expect((await post(request, ADMIN, 'cart/audit-take', { cartId, action: 'release', takenAt: bobs.audit_taken_at })).status).toBe(200);
  const kinds = (await pool.query('SELECT kind FROM buy_cart_events WHERE cart_id = $1 ORDER BY id', [cartId])).rows.map((r) => r.kind);
  expect(kinds.filter((k) => k === 'audit_taken')).toHaveLength(2);
  expect(kinds.filter((k) => k === 'audit_released')).toHaveLength(2);
});

test('the Buying requests page: Take it on the row, and the audit is off for the other auditor', async ({ page, browser }) => {
  const { ann, bob } = people;
  await pool.query('UPDATE buy_carts SET audit_taken_by = NULL, audit_taken_by_key = NULL, audit_taken_at = NULL WHERE id = $1', [cartId]);
  const code = (await pool.query('SELECT cart_code FROM buy_carts WHERE id = $1', [cartId])).rows[0].cart_code;
  await page.setViewportSize({ width: 1280, height: 900 });
  await as(page, ann);
  await page.goto(`/buy-carts?buyer=${people.buyer.uid}`);
  const row = page.locator('tr.bc-row', { hasText: code });
  await row.getByRole('button', { name: 'Take it' }).click();
  await expect(row.locator('.presence-badge')).toHaveText('You’re on this');
  // The click took it; it did not open the request.
  await expect(page).not.toHaveURL(/request=/);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const other = await ctx.newPage();
  await as(other, bob);
  await other.goto(`/ph/gift-card-buying?buyer=${people.buyer.uid}`);
  const theirs = other.locator('tr.bc-row', { hasText: code });
  await expect(theirs.locator('.presence-badge')).toHaveText(`${ann.name} is on this`);
  await expect(theirs.getByRole('button', { name: 'Take it' })).toHaveCount(0);
  await theirs.click();
  await expect(other.locator('.bc-audit-take')).toContainText(`${ann.name} took this audit`);
  await expect(other.locator('.bc-held-set')).toHaveAttribute('disabled', '');
  await expect(other.locator('.bc-held-set button').first()).toBeDisabled();
  await ctx.close();

  await row.getByRole('button', { name: 'Release' }).click();
  await expect(row.getByRole('button', { name: 'Take it' })).toBeVisible();
});

// ── The gate is in the WRITE, not only in the handler's check ────────────────────────────
// The handlers read the record, check the claim, then write. A take that lands between that
// read and the write must still win — so the write statements carry the claim themselves.
// Called here directly, with the claim already on the row: exactly what a handler that read
// "free" a moment ago would run.
test('a take that lands after the handler’s check still stops the write — batch and request, nothing half-written', async () => {
  const dbm = await import('../api/_lib/db.js');
  const { ann, bob } = people;

  const b = await seedBatch();
  await hold('batches', b, ann);
  expect(await dbm.auditBatch(b, 'late', bob.name, String(bob.uid))).toBeNull();
  expect((await pool.query('SELECT audited_at, audit_taken_by FROM batches WHERE id = $1', [b])).rows[0])
    .toMatchObject({ audited_at: null, audit_taken_by: ann.name });
  // The holder still signs, and the claim goes with it.
  expect(await dbm.auditBatch(b, 'mine', ann.name, String(ann.uid))).toMatchObject({ audited_by: ann.name });

  const c = await seedCart('receipted', { heldBy: ann });
  const card = Number((await pool.query(
    `INSERT INTO buy_cart_gift_cards (cart_id, code_enc, code_last4, balance) VALUES ($1, 'x', '1234', 100) RETURNING id`, [c])).rows[0].id);
  const personal = Number((await pool.query(
    `INSERT INTO buy_cart_gift_cards (cart_id, code_enc, code_last4, balance, personal, remark) VALUES ($1, 'x', '9999', 5, true, 'e2e') RETURNING id`, [c])).rows[0].id);
  const before = async () => ({
    cart: (await pool.query('SELECT status, audited_at, goods_audited_at, closed_at, written_off_at, audit_taken_by FROM buy_carts WHERE id = $1', [c])).rows[0],
    cards: (await pool.query('SELECT id, spent_amount, remaining, voided_at FROM buy_cart_gift_cards WHERE cart_id = $1 ORDER BY id', [c])).rows,
    events: Number((await pool.query('SELECT count(*)::int AS n FROM buy_cart_events WHERE cart_id = $1', [c])).rows[0].n),
  });
  const was = await before();
  const actor = actorOf(bob);
  for (const [name, run] of [
    ['money audit', () => dbm.auditBuyCart({ cartId: c, cards: [{ id: card, spent: 60, remaining: 40 }], actor })],
    ['goods audit', () => dbm.goodsAuditBuyCart({ cartId: c, note: null, actor })],
    ['note', () => dbm.addAuditNote({ cartId: c, note: 'from the wrong desk', actor })],
    ['add card', () => dbm.addAuditGiftCard({ cartId: c, codeEnc: 'x', codeLast4: '0000', spent: 5, personal: true, remark: 'e2e', actor })],
    ['remove card', () => dbm.removeAuditGiftCard({ cartId: c, gcId: personal, reason: null, actor })],
    ['close', () => dbm.closeBuyCart(c, actor)],
    ['write off', () => dbm.writeOffBuyCart({ cartId: c, reason: 'lost in the post, nothing to recover', actor })],
  ]) {
    const err = await run().then(() => null, (e) => e);
    expect(err?.auditHeld, name).toBe(true);
    expect(err.message, name).toContain(ann.name);
    expect(await before(), name).toEqual(was);
  }

  // The holder's own audit goes through the same gate, whole.
  const mine = await dbm.auditBuyCart({ cartId: c, cards: [{ id: card, spent: 60, remaining: 40 }], actor: actorOf(ann) });
  expect(mine.status).toBe('audited');
  expect((await pool.query('SELECT spent_amount::float AS s FROM buy_cart_gift_cards WHERE id = $1', [card])).rows[0].s).toBe(60);
  // Finishing a request ends its claim — there is nothing left to hold, or to release.
  expect((await dbm.closeBuyCart(c, actorOf(ann))).status).toBe('closed');
  expect((await pool.query('SELECT audit_taken_by, audit_taken_by_key FROM buy_carts WHERE id = $1', [c])).rows[0])
    .toEqual({ audit_taken_by: null, audit_taken_by_key: null });
  const w = await seedCart('receipted', { heldBy: ann });
  expect((await dbm.writeOffBuyCart({ cartId: w, reason: 'lost in the post, nothing to recover', actor: actorOf(ann) })).status).toBe('written_off');
  expect((await pool.query('SELECT audit_taken_by_key FROM buy_carts WHERE id = $1', [w])).rows[0].audit_taken_by_key).toBeNull();
});

test('two people at the same instant: one wins; the same person twice is one take in the trail', async ({ request }) => {
  const { ann, bob } = people;
  for (let i = 0; i < 3; i++) {
    const c = await seedCart();
    const both = await Promise.all([ann, bob].map((u) => post(request, u, 'cart/audit-take', { cartId: c, action: 'take' })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = both.find((r) => r.status === 409);
    const winner = both[0].status === 200 ? ann : bob;
    expect(loser.body.error).toContain(winner.name);
    expect((await pool.query('SELECT audit_taken_by FROM buy_carts WHERE id = $1', [c])).rows[0].audit_taken_by).toBe(winner.name);

    const b = await seedBatch();
    const two = await Promise.all([ann, bob].map((u) => post(request, u, 'batches/audit-take', { batchId: b, action: 'take' })));
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
  }
  const c = await seedCart();
  const same = await Promise.all([1, 2, 3, 4].map(() => post(request, ann, 'cart/audit-take', { cartId: c, action: 'take' })));
  expect(same.every((r) => r.status === 200)).toBe(true);
  expect(Number((await pool.query(`SELECT count(*)::int AS n FROM buy_cart_events WHERE cart_id = $1 AND kind = 'audit_taken'`, [c])).rows[0].n)).toBe(1);
});

test('a release only ever releases the claim that was on screen — a stale or retried click keeps the new holder', async ({ request }) => {
  const { ann, bob } = people;
  for (const [route, idKey, table, make, read] of [
    ['batches/audit-take', 'batchId', 'batches', () => seedBatch(), async (id) => (await getJson(request, ADMIN, `batches/full?id=${id}`)).batch],
    ['cart/audit-take', 'cartId', 'buy_carts', () => seedCart(), async (id) => (await getJson(request, ADMIN, `cart/get?id=${id}`)).cart],
  ]) {
    const id = await make();
    expect((await post(request, ann, route, { [idKey]: id, action: 'take' })).status).toBe(200);
    // The admin's screen shows Ann's claim…
    const onScreen = (await read(id)).audit_taken_at;
    expect(onScreen).toBeTruthy();
    // …Ann hands it back and Bob takes it before the admin presses "Release it from Ann".
    expect((await post(request, ann, route, { [idKey]: id, action: 'release', takenAt: onScreen })).status).toBe(200);
    expect((await post(request, bob, route, { [idKey]: id, action: 'take' })).status).toBe(200);
    for (let n = 0; n < 2; n++) {   // the click, and its retry
      const stale = await post(request, ADMIN, route, { [idKey]: id, action: 'release', takenAt: onScreen });
      expect(stale.status, route).toBe(409);
      expect(stale.body.error).toContain(bob.name);
    }
    expect((await pool.query(`SELECT audit_taken_by FROM ${table} WHERE id = $1`, [id])).rows[0].audit_taken_by).toBe(bob.name);
    if (table === 'buy_carts') {
      // One release in the trail: Ann's own. The refused ones wrote nothing.
      expect(Number((await pool.query(`SELECT count(*)::int AS n FROM buy_cart_events WHERE cart_id = $1 AND kind = 'audit_released'`, [id])).rows[0].n)).toBe(1);
    }
    // Ann taking it back and Bob… the same person retaking is still a NEW claim.
    const bobsClaim = (await read(id)).audit_taken_at;
    expect((await post(request, bob, route, { [idKey]: id, action: 'release' })).status).toBe(200);   // your own needs no stamp
    expect((await post(request, bob, route, { [idKey]: id, action: 'take' })).status).toBe(200);
    expect((await post(request, ADMIN, route, { [idKey]: id, action: 'release', takenAt: bobsClaim })).status, 'an older claim by the same person').toBe(409);
    // The claim that IS on screen releases.
    expect((await post(request, ADMIN, route, { [idKey]: id, action: 'release', takenAt: (await read(id)).audit_taken_at })).status).toBe(200);
  }
});

// The orderings the test above cannot reach: the take is IN FLIGHT (it holds the cart row,
// not yet committed) when the other auditor's note / card write starts. That write must wait
// for the take and then be refused whole — not read the row as free and land afterwards.
test('a note or card edit that starts while a take is in flight waits for it, then is refused whole', async () => {
  const dbm = await import('../api/_lib/db.js');
  const { ann, bob } = people;
  const c = await seedCart();
  const personal = Number((await pool.query(
    `INSERT INTO buy_cart_gift_cards (cart_id, code_enc, code_last4, balance, personal, remark) VALUES ($1, 'x', '9999', 5, true, 'e2e') RETURNING id`, [c])).rows[0].id);
  const state = async () => ({
    cart: (await pool.query('SELECT gc_total, balance_remaining, audit_taken_by FROM buy_carts WHERE id = $1', [c])).rows[0],
    cards: (await pool.query('SELECT id, voided_at FROM buy_cart_gift_cards WHERE cart_id = $1 ORDER BY id', [c])).rows,
    events: (await pool.query('SELECT kind FROM buy_cart_events WHERE cart_id = $1 ORDER BY id', [c])).rows.map((r) => r.kind),
  });
  const actor = actorOf(bob);
  for (const [name, write] of [
    ['note', () => dbm.addAuditNote({ cartId: c, note: 'from the wrong desk', actor })],
    ['add card', () => dbm.addAuditGiftCard({ cartId: c, codeEnc: 'x', codeLast4: '0000', spent: 5, personal: true, remark: 'e2e', actor })],
    ['remove card', () => dbm.removeAuditGiftCard({ cartId: c, gcId: personal, reason: null, actor })],
  ]) {
    await pool.query('UPDATE buy_carts SET audit_taken_by = NULL, audit_taken_by_key = NULL, audit_taken_at = NULL WHERE id = $1', [c]);
    const was = await state();
    // Ann's take, held open on its own connection: row locked, claim written, not committed.
    const taker = await pool.connect();
    let settled = null;
    try {
      await taker.query('BEGIN');
      await taker.query('SELECT id FROM buy_carts WHERE id = $1 FOR UPDATE', [c]);
      await taker.query('UPDATE buy_carts SET audit_taken_by = $2, audit_taken_by_key = $3, audit_taken_at = now() WHERE id = $1', [c, ann.name, String(ann.uid)]);
      const running = write().then((v) => { settled = { ok: v }; }, (e) => { settled = { err: e }; });
      await new Promise((r) => setTimeout(r, 400));
      expect(settled, `${name}: must wait for the take`).toBeNull();
      await taker.query('COMMIT');
      await running;
    } finally { taker.release(); }
    expect(settled.err?.auditHeld, name).toBe(true);
    expect(settled.err.message, name).toContain(ann.name);
    expect(await state(), name).toEqual({ ...was, cart: { ...was.cart, audit_taken_by: ann.name } });
  }
  // The other ordering: the write got there first, so ALL of it is in before the take.
  await pool.query('UPDATE buy_carts SET audit_taken_by = NULL, audit_taken_by_key = NULL, audit_taken_at = NULL WHERE id = $1', [c]);
  const added = await dbm.addAuditGiftCard({ cartId: c, codeEnc: 'x', codeLast4: '4321', spent: 7, personal: true, remark: 'e2e first', actor });
  expect(added.code_last4).toBe('4321');
  const after = await state();
  expect(after.events.at(-1)).toBe('gc_personal_added');
  expect(after.cards).toHaveLength(2);
  // …and the holder's own note and card edits go through the same gate.
  await hold('buy_carts', c, ann);
  expect(await dbm.addAuditNote({ cartId: c, note: 'mine to write', actor: actorOf(ann) })).toBeTruthy();
  expect(await dbm.removeAuditGiftCard({ cartId: c, gcId: personal, reason: 'e2e', actor: actorOf(ann) })).toMatchObject({ code_last4: '9999' });
  expect((await pool.query(`SELECT kind, body FROM buy_cart_events WHERE cart_id = $1 ORDER BY id DESC LIMIT 1`, [c])).rows[0])
    .toEqual({ kind: 'gc_personal_removed', body: 'Personal card •••• 9999 taken off: e2e' });
  // The same removal again finds nothing to remove — and leaves the request exactly as it
  // was: no second trail entry, no card touched, totals and `updated_at` not re-stamped.
  const whole = async () => ({
    cart: (await pool.query('SELECT gc_total, balance_remaining, updated_at FROM buy_carts WHERE id = $1', [c])).rows[0],
    cards: (await pool.query('SELECT id, voided_at FROM buy_cart_gift_cards WHERE cart_id = $1 ORDER BY id', [c])).rows,
    events: Number((await pool.query('SELECT count(*)::int AS n FROM buy_cart_events WHERE cart_id = $1', [c])).rows[0].n),
  });
  const settledState = await whole();
  expect(await dbm.removeAuditGiftCard({ cartId: c, gcId: personal, reason: 'e2e', actor: actorOf(ann) })).toBeNull();
  expect(await dbm.removeAuditGiftCard({ cartId: c, gcId: 2147480000, reason: null, actor: actorOf(ann) })).toBeNull();
  expect(await whole()).toEqual(settledState);
});

test('the account key reaches no browser, whatever returns the row', async ({ request }) => {
  const { ann, bob } = people;
  const b = await seedBatch();
  await hold('batches', b, ann);
  const other = await seedBatch();
  await hold('batches', other, bob);
  for (const [who, path] of [
    [ADMIN, `batches/get?id=${b}`], [bob, `batches/full?id=${b}`], [ADMIN, `batches/full?id=${b}`],
    [bob, 'batches/open-list'], [bob, 'batches/list?kind=receiving&audit=pending'],
    // The merge PREVIEW (a GET; superadmin only) hands back both whole rows.
    [SUPER, `admin/merge-batches?source=${b}&target=${other}`],
  ]) {
    const res = await request.get(`/api/${path}`, { headers: hdr(who) });
    expect(res.status(), path).toBe(200);
    expect(await res.text(), path).not.toContain('audit_taken_by_key');
  }
  // The one door every response leaves by.
  const { send } = await import('../api/_lib/util.js');
  let out = '';
  send({ setHeader() {}, end(p) { out = p; } }, 200, { ok: true, rows: [{ id: 1, audit_taken_by: 'A', audit_taken_by_key: '7', nested: { audit_taken_by_key: 'env:admin' } }] });
  expect(JSON.parse(out)).toEqual({ ok: true, rows: [{ id: 1, audit_taken_by: 'A', nested: {} }] });
});

test('the take endpoints: PH never reaches a kind it does not see; no session learns nothing; a no-op release hands back no request', async ({ request }) => {
  const { ann, bob } = people;   // bob is PH team
  // Its own order, so the spec runs on an empty database too.
  const anyPo = Number((await pool.query(
    `INSERT INTO purchase_orders (supplier_name, status) VALUES ('E2E Take Co', 'receiving') RETURNING id`)).rows[0].id);
  extraPos.push(anyPo);
  for (const kind of ['instore', 'existing', 'boxes']) {
    const hidden = await seedBatch(kind);
    for (const action of ['take', 'release']) {
      const r = await post(request, bob, 'batches/audit-take', { batchId: hidden, action });
      expect(r.status, `${kind} ${action}`).toBe(404);
      expect(r.body).toEqual({ ok: false, error: 'Batch not found.' });
    }
    expect((await pool.query('SELECT audit_taken_by_key FROM batches WHERE id = $1', [hidden])).rows[0].audit_taken_by_key).toBeNull();
    // The warehouse does see it, and can take it.
    expect((await post(request, ann, 'batches/audit-take', { batchId: hidden, action: 'take' })).status, kind).toBe(200);
    // Now that it is claimed, PH still learns nothing: the sign-off is the same 404 (not
    // "Ann took this audit"), and the PO link preview — which reads any batch — carries no claim.
    const sign = await post(request, bob, 'batches/audit', { batchId: hidden });
    expect(sign.status, kind).toBe(404);
    expect(JSON.stringify(sign.body)).not.toContain(ann.name);
    const link = await request.get(`/api/po/link-candidates?poId=${anyPo}&batchId=${hidden}`, { headers: hdr(bob) });
    expect(link.status()).toBe(200);
    expect(await link.text(), kind).not.toMatch(/audit_taken|E2E Take Ann/);
    expect((await pool.query('SELECT audit_taken_by, audited_at FROM batches WHERE id = $1', [hidden])).rows[0])
      .toMatchObject({ audit_taken_by: ann.name, audited_at: null });
  }
  // On a batch PH does see, the sign-off still names the holder.
  const seen = await seedBatch();
  await hold('batches', seen, ann);
  const named = await post(request, bob, 'batches/audit', { batchId: seen });
  expect(named.status).toBe(409);
  expect(named.body.error).toContain(ann.name);
  // No session: the same 401 whether the request exists or not.
  for (const id of [cartId, 2147480000]) {
    const res = await request.post('/api/cart/audit-take', { data: { cartId: id, action: 'take' } });
    expect(res.status()).toBe(401);
  }
  // A release with nothing to release answers with the claim only — on any status.
  const approved = await seedCart('approved');
  const noop = await post(request, ann, 'cart/audit-take', { cartId: approved, action: 'release' });
  expect(noop.status).toBe(200);
  expect(Object.keys(noop.body).sort()).toEqual(['ok', 'take']);
  expect(noop.body.take.audit_taken_by).toBeNull();
  // …and there is no audit to take on it yet.
  expect((await post(request, ann, 'cart/audit-take', { cartId: approved, action: 'take' })).status).toBe(409);
});
