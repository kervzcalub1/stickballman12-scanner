// New Inventory → "Export for II" (docs/context/ii-export.md): tick a row, get it as a CSV in
// Intelligent Inventory's own layout — one row per style code + size, Quantity = pairs.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const N = String(Date.now()).slice(-6);
const SKU = `EII${N}-100`;
const V = (n) => `SBM-990202-7${N}${n}`;
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
let batchId; let storeBatchId;

test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at, date_received) VALUES ('receiving', 'E2E II export', 'committed', 'e2e', now(), (now() AT TIME ZONE 'America/New_York')::date) RETURNING id`);
  [{ id: storeBatchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('instore', 'E2E II export store', 'committed', 'e2e', now()) RETURNING id`);
  const mk = (n, size, extra = {}) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, cost, global_indicator)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'manual','e2e',$8,$9)`,
    [V(n), extra.batch ?? batchId, `Nike E2E Export Runner ${N}`, SKU, size, extra.status ?? 'needs_shelf', extra.withBox ?? true, extra.cost ?? null, extra.gi ?? null]);
  await mk(1, '10', { cost: 80, gi: 200 });
  await mk(2, '10', { cost: 100, gi: 210 });     // same size: one row, Quantity 2, the higher price, the average cost
  await mk(3, '8.5', { gi: 150 });               // no cost of its own
  await mk(4, '9', { status: 'no_box', withBox: false, gi: 150 });   // no box: never goes to II
  await mk(5, '11', { batch: storeBatchId, gi: 150 });               // an in-store pair: not the PH team's
});
test.afterAll(async () => {
  await q('DELETE FROM items WHERE batch_id = ANY($1)', [[batchId, storeBatchId]]);
  await q('DELETE FROM batches WHERE id = ANY($1)', [[batchId, storeBatchId]]);
  await pool.end();
});

test('the endpoint: PH and admin only, only pairs PH may see, nothing without a box', async ({ request }) => {
  const post = (u, vins) => request.post('/api/ii-export/rows', { headers: auth(u), data: { vins } });
  expect((await post(WH, [V(1)])).status()).toBe(403);
  expect((await post(PH, [])).status()).toBe(400);
  const r = await (await post(PH, [1, 2, 3, 4, 5].map(V))).json();
  expect(r.ok).toBe(true);
  expect(r.rows.map((x) => x.vin).sort()).toEqual([V(1), V(2), V(3)]);
  expect(r.asked).toBe(5); expect(r.leftOut).toBe(2);
  // The in-store pair is not handed over even when it is the only one asked for.
  expect((await (await post(PH, [V(5)])).json()).rows).toHaveLength(0);
});

test('tick a row on New Inventory and download it in II’s layout', async ({ page }) => {
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/new-inventory?q=${SKU}&st=pending,in_progress,done`);
  const tick = page.getByTestId('ph-ii-tick');
  await expect(tick).toHaveCount(1);
  const btn = page.getByTestId('ph-ii-export');
  await expect(btn).toBeDisabled();
  await tick.check();
  await expect(page.locator('tr.ph-trow.open')).toHaveCount(0);      // ticking does not open the row
  await expect(btn).toHaveText('Export for II (1)');
  const [dl] = await Promise.all([page.waitForEvent('download'), btn.click()]);
  expect(dl.suggestedFilename()).toMatch(/^ii-upload-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = fs.readFileSync(await dl.path(), 'utf8');
  const lines = text.replace(/^﻿/, '').trimEnd().split('\n');
  expect(text.charCodeAt(0)).toBe(0xFEFF);   // a BOM, as II's own sample
  expect(lines[0]).toBe('Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,Acquisition Date,Acquisition Cost,Quantity,Weight,Weight Unit,Description,Tags');
  expect(lines).toHaveLength(3);
  const cells = lines.slice(1).map((l) => l.split(','));
  // Sizes in shoe order; 8.5 has no cost of its own and takes the newest for this shoe and size (none: 0).
  expect(cells.map((c) => c[7])).toEqual(['8.5', '10']);
  const ten = cells[1];
  expect(ten[0]).toBe(`Nike E2E Export Runner ${N} (${SKU})`); expect(ten[1]).toBe(''); expect(ten[2]).toBe('Nike'); expect(ten[3]).toBe(SKU);
  expect(ten[4]).toBe('Footwear'); expect(ten[5]).toBe('New');
  expect(ten[6]).toBe('235');     // the higher Global Indicator (210) + 12 %, to the whole dollar
  expect(ten[9]).toBe('90');      // the average of 80 and 100
  expect(ten[10]).toBe('2');
  expect(ten[11]).toBe('4'); expect(ten[12]).toBe('Lb');
  // Description and Tags: the same fixed text on every row, II's placeholders left as written.
  for (const l of lines.slice(1)) { expect(l).toContain(',4,Lb,"<p>{STYLE_ID}</p><p><br></p><p><strong>Welcome to Stickballman12</strong></p>'); expect(l.endsWith(',"{STYLE_TAG},GSYNC,stadiumgoods"')).toBe(true); }
  expect(cells[0][6]).toBe('168'); expect(cells[0][10]).toBe('1');
  await expect(page.locator('.notice')).toContainText('II file downloaded: 2 rows, 3 pairs');
  // New Inventory never shows the no-box pair, so it was not ticked; the 8.5 has no cost on file.
  await expect(page.locator('.notice')).toContainText('1 row has no cost, so the cost is 0.');
});
