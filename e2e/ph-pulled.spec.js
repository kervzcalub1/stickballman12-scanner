// Pulled after listing (docs/context/ph-report.md).
//
// Owner, 2026-12-09: a pair removed from inventory, or declared not sellable, AFTER PH had
// ticked it as listed just vanished from New Inventory — the platforms went on offering it.
// Now those pairs are listed on top of New Inventory with a red "−n" on the size, until
// PH says they are off the platforms ("Delisted").
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SKU = `E2E-PULL-${stamp}`;
const SUPPLIER = `E2E Pull Supplier ${stamp}`;
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const WH = auth({ uid: 990201, username: 'e2e_pull_wh', name: 'E2E Pull Brent', role: 'warehouse' });
const PH = auth({ uid: 990202, username: 'e2e_pull_ph', name: 'E2E Pull Ruby', role: 'ph_team' });

test.afterAll(async () => {
  const batches = await q('SELECT id FROM batches WHERE supplier_name = $1', [SUPPLIER]);
  for (const { id } of batches) {
    await q('DELETE FROM inbound_issues WHERE batch_id = $1', [id]);
    await q('DELETE FROM item_events WHERE item_id IN (SELECT id FROM items WHERE batch_id = $1)', [id]);
    await q('DELETE FROM items WHERE batch_id = $1', [id]);
    await q('DELETE FROM shipment_issues WHERE batch_id = $1', [id]);
    await q('DELETE FROM batch_boxes WHERE batch_id = $1', [id]);
    await q('DELETE FROM batches WHERE id = $1', [id]);
  }
  await q('DELETE FROM deleted_items WHERE sku = $1', [SKU]);
  await q('DELETE FROM suppliers WHERE name = $1', [SUPPLIER]);
  await pool.end();
});

test('pairs removed or not sellable after listing are shown to PH with a red −n until Delisted', async ({ request, page }) => {
  test.setTimeout(120_000);
  const { vins } = await (await request.post('/api/vins/reserve', { headers: WH, data: { count: 6 } })).json();
  const [gone1, gone2, bad, kept, neverListed, sibling] = vins;
  const commit = await request.post('/api/batches/commit', { headers: WH, data: {
    batch: { supplier: SUPPLIER, tracking: `E2EPULL${stamp}`, manifestReceived: true },
    items: vins.map((vin) => ({ name: 'E2E Pull Runner', sku: SKU, size: '6', vin, cost: 50, withBox: true })),
  } });
  expect(commit.status()).toBe(200);
  // PH listed five of them (II + Alias); one was never listed.
  await q(`UPDATE items SET added_to_intel_inv = true, synced_alias = true WHERE vin = ANY($1)`, [[gone1, gone2, bad, kept, sibling]]);

  const mine = async () => (await (await request.get('/api/ph/pulled', { headers: PH })).json()).rows.filter((r) => r.sku === SKU);
  expect(await mine()).toEqual([]);
  expect((await request.get('/api/ph/pulled', { headers: WH })).status()).toBe(403);

  // Two listed pairs removed; one listed pair declared not sellable; one UNLISTED pair removed.
  expect((await request.post('/api/items/delete', { headers: WH, data: { vins: [gone1, gone2, neverListed], reason: 'counted twice' } })).status()).toBe(200);
  expect((await request.post('/api/inbound-issues/report', { headers: WH, data: { scope: 'pair', vin: bad, type: 'other', description: 'two left shoes', notSellable: true } })).status()).toBe(200);

  const rows = await mine();
  expect(rows.map((r) => r.vin).sort()).toEqual([gone1, gone2, bad].sort());     // the never-listed one is not PH's problem
  expect(rows.find((r) => r.vin === gone1)).toMatchObject({ why: 'removed', size: '6', added_to_intel_inv: true, synced_alias: true, synced_stockx: false });
  expect(rows.find((r) => r.vin === bad)).toMatchObject({ why: 'not_sellable' });

  // On the page: the list, the −3, and the red −3 on the listed row's size chip.
  await loginAs(page, 'ph_team');
  await page.goto('/ph/new-inventory');
  const box = page.locator('[data-pulled]');
  await expect(box).toBeVisible({ timeout: 20_000 });
  const line = box.locator('.ph-pulled-row').filter({ hasText: SKU });
  await expect(line).toContainText('−3');
  await expect(line).toContainText(gone1);
  await expect(line).toContainText('listed on II, Alias');
  await page.locator('.ph-search-input').fill(SKU);
  await page.locator('.ph-status-filter').getByRole('button', { name: /In-Progress/ }).click();   // the listed pairs' row
  await expect(page.locator('.szq-chip .szq-minus').first()).toHaveText('−3');

  // Delisted: the removed pairs are stamped, the held pair's ticks are cleared, the list is clean.
  await line.getByRole('button', { name: '✓ Delisted (3)' }).click();
  await expect(line).toHaveCount(0);
  expect(await mine()).toEqual([]);
  const del = await q('SELECT vin, delisted_at IS NOT NULL AS done, delisted_by FROM deleted_items WHERE sku = $1 ORDER BY vin', [SKU]);
  expect(del.filter((d) => [gone1, gone2].includes(d.vin)).every((d) => d.done)).toBe(true);
  expect(del.find((d) => d.vin === neverListed).done).toBe(false);
  const held = (await q('SELECT status, added_to_intel_inv, synced_alias FROM items WHERE vin = $1', [bad]))[0];
  expect(held).toEqual({ status: 'issue', added_to_intel_inv: false, synced_alias: false });
  // The pairs that stayed are untouched.
  expect((await q('SELECT added_to_intel_inv FROM items WHERE vin = $1', [kept]))[0].added_to_intel_inv).toBe(true);
});
