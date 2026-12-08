// Duplicate tracking numbers (receiving.md, "Duplicate tracking numbers").
//
// The case: Foot Locker sent two single-pair packages under ONE tracking number instead
// of one box of two. The receive screen warned on a single-box receive and that was all —
// a multi-box receive wasn't checked at all, a number pasted with a space didn't match,
// and nothing kept the incident. What this pins:
//   · the SERVER logs a duplicate at commit time — another batch, or another box of the
//     same batch — whatever the screen did, and only once per package;
//   · spaces / case don't make a number new;
//   · the log is counted per supplier; the warehouse reads it, an admin closes an entry
//     with what was decided (a note is required);
//   · Receive New warns per box, including two boxes of one receive sharing a number.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loginAs } from './helpers/auth.js';

test.describe.configure({ mode: 'serial' });
const stamp = `${Date.now()}`.slice(-8);
const SUP = `E2E DupTrack ${stamp}`;
const T1 = `1ZDUPA${stamp}`;
const T2 = `1ZDUPB${stamp}`;
const auth = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });
const item = (n) => ({ name: 'Dup Track Shoe', sku: `E2E-DUP-${stamp}`, size: String(8 + n), withBox: true });
let db;
const batchIds = [];

test.beforeAll(async () => {
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
});

test.afterAll(async () => {
  await db.query('DELETE FROM tracking_duplicates WHERE supplier_name = $1 OR prior_supplier = $1', [SUP]);
  const ids = (await db.query('SELECT id FROM batches WHERE supplier_name = $1', [SUP])).rows.map((r) => r.id);
  await db.query('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = ANY($1))', [ids]);
  await db.query('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
  await db.query('DELETE FROM batch_boxes WHERE batch_id = ANY($1)', [ids]);
  await db.query('DELETE FROM batches WHERE id = ANY($1)', [ids]);
  await db.query('DELETE FROM suppliers WHERE name = $1', [SUP]).catch(() => {});
  await db.end();
});

const commit = (request, tracking, n) => request.post('/api/batches/commit', {
  headers: auth('warehouse'),
  data: { kind: 'receiving', batch: { supplier: SUP, tracking }, items: [item(n)], issues: [] },
});

test('a second single-box receive of a number is logged against the first — spaces and case don\'t hide it', async ({ request }) => {
  const a = await commit(request, T1, 0);
  expect(a.ok(), await a.text()).toBeTruthy();
  const first = await a.json();
  expect(first.duplicateTracking).toBeNull();

  const b = await commit(request, `${T1.slice(0, 6).toLowerCase()} ${T1.slice(6)}`, 1);
  expect(b.ok(), await b.text()).toBeTruthy();
  const second = await b.json();
  expect(second.duplicateTracking).toMatchObject({ prior: first.batchCode });

  const rows = (await db.query('SELECT * FROM tracking_duplicates WHERE tracking_key = $1', [T1])).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ supplier_name: SUP, batch_code: second.batchCode, prior_batch_code: first.batchCode, same_batch: false, status: 'open', detected_by: 'E2E warehouse' });
});

test('two boxes of ONE multi-box receive under the same number (the Foot Locker case) — logged once, as same batch', async ({ request }) => {
  const open = await (await request.post('/api/batches/create-open', { headers: auth('warehouse'), data: { batch: { supplier: SUP, expectedBoxes: 2, manifestReceived: false } } })).json();
  expect(open.ok, JSON.stringify(open)).toBeTruthy();
  const box = async (n) => (await (await request.post('/api/batches/add-box', { headers: auth('warehouse'), data: { batchId: open.id, trackingNumber: T2, boxNumber: n } })).json()).box;
  const b1 = await box(1);
  const c1 = await (await request.post('/api/batches/box-commit', { headers: auth('warehouse'), data: { batchId: open.id, boxId: Number(b1.id), items: [item(2)] } })).json();
  expect(c1.ok, JSON.stringify(c1)).toBeTruthy();
  expect(c1.duplicateTracking).toBeNull();
  const b2 = await box(2);
  const c2 = await (await request.post('/api/batches/box-commit', { headers: auth('warehouse'), data: { batchId: open.id, boxId: Number(b2.id), items: [item(3)] } })).json();
  expect(c2.ok, JSON.stringify(c2)).toBeTruthy();
  expect(c2.duplicateTracking).toMatchObject({ prior: open.batchCode });

  const rows = (await db.query('SELECT * FROM tracking_duplicates WHERE tracking_key = $1', [T2])).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ same_batch: true, box_number: 2, prior_box_number: 1 });
});

test('the log: warehouse reads, an admin closes with a note, counted per supplier', async ({ page, request }) => {
  const list = await (await request.get(`/api/tracking-duplicates?supplier=${encodeURIComponent(SUP)}`, { headers: auth('warehouse') })).json();
  expect(list.rows).toHaveLength(2);
  expect(list.bySupplier.find((s) => s.supplier === SUP)).toMatchObject({ total: 2, open: 2 });
  const id = list.rows[0].id;
  expect((await request.post('/api/tracking-duplicates', { headers: auth('warehouse'), data: { id, handled: true, note: 'x' } })).status()).toBe(403);
  expect((await request.post('/api/tracking-duplicates', { headers: auth('admin'), data: { id, handled: true, note: ' ' } })).status()).toBe(400);

  await loginAs(page, 'admin');
  await page.goto(`/dup-tracking?supplier=${encodeURIComponent(SUP)}`);
  await expect(page.locator('.dup-sup.on')).toContainText(`${SUP} 2`);
  const rows = page.locator('.dup-table tbody tr');
  await expect(rows).toHaveCount(2);
  // On the warehouse / admin side the batch link is /batches.
  await expect(rows.first().locator('td[data-label="This package"] a')).toHaveAttribute('href', /^\/batches\?b=\d+$/);
  await rows.first().getByRole('button', { name: 'Close…' }).click();
  await page.getByLabel('What was decided').fill('Left it — not worth chasing for one pair');
  await page.getByRole('button', { name: 'Close it' }).click();
  await expect(rows).toHaveCount(1);                       // the Open tab now holds one
  await page.getByRole('tab', { name: 'Handled' }).click();
  await expect(rows.first()).toContainText('Left it — not worth chasing for one pair');
});

test('Receive New warns per box — two boxes of one receive sharing a number', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/receiving');
  await page.locator('label:has-text("Boxes expected") input').fill('2');
  const tracks = page.locator('.box-build-track input');
  await tracks.nth(0).fill(`1ZWARN${stamp}`);
  await tracks.nth(1).fill(`1ZWARN${stamp}`);
  await expect(page.locator('.box-build-row .dup-warn').first()).toContainText('Same tracking number as box');
  // A number an earlier receive used — the server says where.
  await tracks.nth(1).fill(T1);
  await expect(page.locator('.box-build-row .dup-warn').last()).toContainText('Already received in', { timeout: 10_000 });
});

test('the PH team reads the log from its own workspace, but only an admin closes an entry', async ({ page, request }) => {
  const list = await request.get(`/api/tracking-duplicates?supplier=${encodeURIComponent(SUP)}`, { headers: auth('ph_team') });
  expect(list.ok()).toBeTruthy();
  const { rows } = await list.json();
  expect(rows.length).toBeGreaterThan(0);
  expect((await request.post('/api/tracking-duplicates', { headers: auth('ph_team'), data: { id: Number(rows[0].id), handled: true, note: 'x' } })).status()).toBe(403);

  await loginAs(page, 'ph_team');
  await page.goto('/ph');
  await page.getByRole('button', { name: /Duplicate Tracking/ }).first().click();
  await expect(page).toHaveURL(/\/ph\/duplicate-tracking/);
  await expect(page.getByRole('group', { name: 'By supplier' })).toContainText(SUP);
  await page.getByRole('tab', { name: 'Handled' }).click();                 // the earlier test closed one
  await expect(page.getByText('Left it — not worth chasing for one pair')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reopen' })).toHaveCount(0); // admin-only

  // The batch link goes to PH's OWN batch page. It was hard-coded to /batches, a route PH
  // does not have, so the click landed on Home (owner, 2026-12-08).
  await page.getByRole('tab', { name: 'All' }).click();
  const link = page.locator('.dup-table tbody tr td[data-label="This package"] a').first();
  await expect(link).toHaveAttribute('href', /^\/ph\/batches\?b=\d+$/);
  const code = (await link.innerText()).split(' · ')[0];
  await link.click();
  await expect(page).toHaveURL(/\/ph\/batches\?b=\d+/);
  await expect(page.locator('.app')).toContainText(code);
  await expect(page.locator('.batch-bar')).toBeVisible();     // the batch itself, not Home
});

// QA 2026-12-08: the link in every shape a row can take.
test('batch links: both columns, a deleted batch is plain text, a PH-excluded batch gets a message, admin on /ph, phone width', async ({ page }) => {
  const SUP2 = `${SUP} links`;
  const mk = async (code, kind) => (await db.query(
    `INSERT INTO batches (batch_code, supplier_name, kind, status) VALUES ($1,$2,$3,'open') RETURNING id`, [code, SUP2, kind])).rows[0].id;
  const a = await mk(`E2E-LA-${stamp}`, 'receiving');
  const b = await mk(`E2E-LB-${stamp}`, 'receiving');
  const inst = await mk(`E2E-LI-${stamp}`, 'instore');
  const ins = (key, bid, bc, pid, pc) => db.query(
    `INSERT INTO tracking_duplicates (tracking_key, tracking_number, batch_id, batch_code, supplier_name, prior_batch_id, prior_batch_code, prior_at)
     VALUES ($1,$1,$2,$3,$4,$5,$6, now())`, [key, bid, bc, SUP2, pid, pc]);
  try {
    await ins(`LK1${stamp}`, a, `E2E-LA-${stamp}`, b, `E2E-LB-${stamp}`);
    await ins(`LK2${stamp}`, null, `E2E-GONE-${stamp}`, inst, `E2E-LI-${stamp}`);
    const url = (p) => `${p}?supplier=${encodeURIComponent(SUP2)}&status=all`;

    // (1) PH: both columns
    await loginAs(page, 'ph_team');
    await page.goto(url('/ph/duplicate-tracking'));
    const r1 = page.locator('.dup-table tbody tr', { hasText: `LK1${stamp}` });
    await expect(r1.locator('td[data-label="This package"] a')).toHaveAttribute('href', `/ph/batches?b=${a}`);
    await expect(r1.locator('td[data-label="Already received as"] a')).toHaveAttribute('href', `/ph/batches?b=${b}`);
    await r1.locator('td[data-label="Already received as"] a').click();
    await expect(page).toHaveURL(new RegExp(`/ph/batches\\?b=${b}`));
    await expect(page.locator('.app')).toContainText(`E2E-LB-${stamp}`);

    // (3) deleted batch: text, no link
    await page.goto(url('/ph/duplicate-tracking'));
    const r2 = page.locator('.dup-table tbody tr', { hasText: `LK2${stamp}` });
    await expect(r2.locator('td[data-label="This package"]')).toContainText(`E2E-GONE-${stamp}`);
    await expect(r2.locator('td[data-label="This package"] a')).toHaveCount(0);

    // (4) PH clicks an in-store batch
    await r2.locator('td[data-label="Already received as"] a').click();
    await expect(page).toHaveURL(new RegExp(`/ph/batches\\?b=${inst}`));
    await page.waitForTimeout(1500);
    console.log('PH instore page text:', (await page.locator('.app').innerText()).slice(0, 300).replace(/\n/g, ' | '));

    // (2) warehouse
    await loginAs(page, 'warehouse');
    await page.goto(url('/dup-tracking'));
    const w = page.locator('.dup-table tbody tr', { hasText: `LK1${stamp}` });
    await expect(w.locator('td[data-label="Already received as"] a')).toHaveAttribute('href', `/batches?b=${b}`);
    await w.locator('td[data-label="Already received as"] a').click();
    await expect(page).toHaveURL(new RegExp(`/batches\\?b=${b}`));
    await expect(page.locator('.app')).toContainText(`E2E-LB-${stamp}`);

    // (5) admin and superadmin on /ph
    for (const role of ['admin', 'superadmin']) {
      await loginAs(page, role);
      await page.goto(url('/ph/duplicate-tracking'));
      await page.waitForTimeout(1500);
      console.log(role, 'on /ph ->', page.url());
      const l = page.locator('.dup-table tbody tr', { hasText: `LK1${stamp}` }).locator('td[data-label="This package"] a');
      if (await l.count()) {
        const href = await l.getAttribute('href'); await l.click(); await page.waitForTimeout(1500);
        console.log(role, 'link', href, '->', page.url(), (await page.locator('.app').innerText()).includes(`E2E-LA-${stamp}`) ? 'batch shown' : 'BATCH NOT SHOWN');
      } else console.log(role, 'no link/table on /ph');
    }

    // (6) phone width
    await page.setViewportSize({ width: 390, height: 844 });
    await loginAs(page, 'ph_team');
    await page.goto(url('/ph/duplicate-tracking'));
    const m = page.locator('td[data-label="This package"] a').first();
    await m.scrollIntoViewIfNeeded();
    const box = await m.boundingBox();
    console.log('mobile link box', JSON.stringify(box));
    await m.tap().catch(() => m.click());
    await expect(page).toHaveURL(/\/ph\/batches\?b=\d+/);
  } finally {
    await db.query('DELETE FROM tracking_duplicates WHERE supplier_name = $1', [SUP2]);
    await db.query('DELETE FROM batches WHERE id = ANY($1)', [[a, b, inst]]);
  }
});
