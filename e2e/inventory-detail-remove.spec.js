// The pair's own page (Inventory → scan / open a 1ID) gets the two choices the list has for a
// row. Owner, 2026-12-19: "I scanned the 1ID, this pair needs to be removed — the list can
// remove it, this page cannot." Remove DELETES the pair (filed under Deleted) and returns to
// the list; Not sellable KEEPS it, held, and the page stays on the pair.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SKU = `E2E-IDR-${stamp}`;
const SUPPLIER = `E2E IDR Supplier ${stamp}`;
const WH_USER = { uid: 990111, username: 'e2e_idr_wh', name: 'E2E IDR Brent', role: 'warehouse' };
const PH_USER = { uid: 990112, username: 'e2e_idr_ph', name: 'E2E IDR Ruby', role: 'ph_team' };
const WH = { Authorization: `Bearer ${signToken(WH_USER)}` };
const signIn = (page, user) => page.addInitScript((tok) => {
  sessionStorage.setItem('sb_session_token', tok.t);
  sessionStorage.setItem('sb_user', JSON.stringify({ username: tok.u.username, name: tok.u.name, role: tok.u.role }));
}, { t: signToken(user), u: user });

test.afterAll(async () => {
  const batches = await q('SELECT id FROM batches WHERE supplier_name = $1', [SUPPLIER]);
  for (const { id } of batches) {
    await q('DELETE FROM inbound_issues WHERE batch_id = $1', [id]);
    const items = await q('SELECT id FROM items WHERE batch_id = $1', [id]);
    for (const i of items) await q('DELETE FROM item_events WHERE item_id = $1', [i.id]);
    await q('DELETE FROM items WHERE batch_id = $1', [id]);
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [id]);
    await q('DELETE FROM batches WHERE id = $1', [id]);
  }
  await q('DELETE FROM inbound_issues WHERE supplier = $1', [SUPPLIER]);
  await q('DELETE FROM deleted_items WHERE sku = $1', [SKU]).catch(() => {});
  await q('DELETE FROM suppliers WHERE name = $1', [SUPPLIER]);
  await pool.end();
});

test('a pair opened by its 1ID can be removed, or marked not sellable, from its own page', async ({ page, request }) => {
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 2 } })).json();
  const [vGone, vHeld] = vins;
  await request.post('/api/batches/commit', { headers: WH, data: {
    batch: { supplier: SUPPLIER, tracking: `E2EIDR${stamp}`, manifestReceived: true },
    items: vins.map((vin) => ({ name: 'E2E IDR Runner', sku: SKU, size: '9', vin, withBox: true })),
  } });

  // PH reads this page too (the owner's screenshot is /ph/inventory) and has both buttons on the list.
  await signIn(page, PH_USER);
  await page.goto(`/ph/inventory?vin=${vGone}`);
  await expect(page.getByText(vGone).first()).toBeVisible();
  await page.getByRole('button', { name: 'Remove this pair…' }).click();
  const modal = page.getByRole('dialog', { name: 'Remove pairs' });
  await expect(modal).toContainText(vGone);
  await expect(modal).not.toContainText(vHeld);          // exactly this pair, not "newest of the size"
  await expect(modal).toContainText('Only this pair will be deleted');   // nothing was ticked on this page
  await modal.getByRole('button', { name: 'Remove 1 pair', exact: true }).click();
  await expect(page.getByText('1 pair removed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove this pair…' })).toHaveCount(0);   // back on the list
  expect(new URL(page.url()).searchParams.get('vin')).toBeNull();                         // a refresh must not reopen a pair that is gone
  expect(await q('SELECT 1 FROM items WHERE vin = $1', [vGone])).toHaveLength(0);
  expect(await q('SELECT 1 FROM deleted_items WHERE vin = $1', [vGone])).toHaveLength(1);
  expect(await q('SELECT 1 FROM items WHERE vin = $1', [vHeld])).toHaveLength(1);
  // Browser Back / an old link to the removed 1ID: no pair page, no buttons, and it says so (a pre-printed SBM-R sticker shows its sticker state instead).
  await page.goto(`/ph/inventory?vin=${vGone}`);
  await expect(page.getByText(`No item found for ${vGone}.`)).toBeVisible();
  await expect(page.getByText('There is no pair with this 1ID in inventory.', { exact: false })).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);                                   // not a spinner that never ends
  await expect(page.getByRole('button', { name: 'Remove this pair…' })).toHaveCount(0);

  await page.goto(`/ph/inventory?vin=${vHeld}`);
  await page.getByRole('button', { name: '🚫 Not sellable…' }).click();
  await page.getByLabel('What is wrong').fill('two left shoes');
  await page.getByRole('button', { name: 'Mark not sellable' }).click();
  await expect(page.getByText(/1 pair marked NOT sellable/)).toBeVisible();
  await expect(page.getByText(vHeld).first()).toBeVisible();                               // still on the pair
  const [row] = await q('SELECT status FROM items WHERE vin = $1', [vHeld]);
  expect(row.status).toBe('issue');

  // A held pair leaves through its case, not through Remove: the server refuses, the window
  // stays open and says why, and the pair is still on file.
  await page.getByRole('button', { name: 'Remove this pair…' }).click();
  const held = page.getByRole('dialog', { name: 'Remove pairs' });
  await held.getByRole('button', { name: 'Remove 1 pair', exact: true }).click();
  await expect(held).toBeVisible();
  await expect(held).toContainText(/case|issue|held/i);
  expect(await q('SELECT 1 FROM items WHERE vin = $1', [vHeld])).toHaveLength(1);
});

// Not sellable opens a claim against a supplier delivery; the endpoint refuses anything else.
test('Not sellable is shown disabled for a pair that is not from a supplier delivery', async ({ page, request }) => {
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 1 } })).json();
  await request.post('/api/batches/commit', { headers: WH, data: {
    batch: { supplier: SUPPLIER, tracking: `E2EIDRX${stamp}`, manifestReceived: true },
    items: [{ name: 'E2E IDR Runner', sku: SKU, size: '10', vin: vins[0], withBox: true }],
  } });
  await q(`UPDATE batches SET kind = 'existing' WHERE id = (SELECT batch_id FROM items WHERE vin = $1)`, [vins[0]]);
  await signIn(page, WH_USER);
  await page.goto(`/inventory?vin=${vins[0]}`);
  await expect(page.getByRole('button', { name: 'Remove this pair…' })).toBeEnabled();
  await expect(page.getByRole('button', { name: '🚫 Not sellable — supplier deliveries only' })).toBeDisabled();
  await expect(page.getByText('Not sellable is only for pairs received from a supplier delivery.')).toBeVisible();   // readable on a phone, not only a tooltip
});
