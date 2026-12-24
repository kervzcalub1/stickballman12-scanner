// The "?" guide on 1ID Stickers, My Scans / Scan History and Expected This Week
// (docs/context/page-guide.md), and the fixes the scenario QA asked for.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loginAs, loadEnv } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { VIN_STOCK_HELP, vinStockHelpKey, vinStockTour } from '../src/lib/help/vinStock.js';
import { MY_SCANS_HELP, myScansHelpKey, myScansTour } from '../src/lib/help/myScans.js';
import { EXPECTED_HELP, expectedHelpKey, expectedTour } from '../src/lib/help/expected.js';
import { EXPECTED_COLUMNS } from '../src/lib/expected.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const auth = { authorization: `Bearer ${signToken(WH)}`, 'content-type': 'application/json' };
const minted = [];   // every sticker this file mints, removed at the end
test.afterAll(async () => {
  if (minted.length) await q('DELETE FROM vin_stock WHERE vin = ANY($1)', [minted]);
  await pool.end();
});

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}

test('the three guides: the key follows the screen, in priority order', () => {
  const v = { hasSummary: true, runs: 3 };
  expect(vinStockHelpKey(v)).toBe('ready');
  expect(vinStockHelpKey({ loading: true })).toBe('loading');
  expect(vinStockHelpKey({})).toBe('load_error');
  expect(vinStockHelpKey({ ...v, error: true, stranded: true })).toBe('error');
  expect(vinStockHelpKey({ ...v, stranded: true, low: true })).toBe('stranded');
  expect(vinStockHelpKey({ ...v, low: true })).toBe('low');
  expect(vinStockHelpKey({ ...v, low: true, runs: 0 })).toBe('empty');

  const m = { hasData: true, tab: 'received', rows: 4 };
  expect(myScansHelpKey(m)).toBe('received');
  expect(myScansHelpKey({})).toBe('loading');
  expect(myScansHelpKey({ loadError: true })).toBe('load_error');
  expect(myScansHelpKey({ ...m, loadError: true })).toBe('load_error');   // a failed re-read, with older lines still shown
  expect(myScansHelpKey({ ...m, error: true, capped: true })).toBe('error');
  expect(myScansHelpKey({ ...m, capped: true })).toBe('capped');
  expect(myScansHelpKey({ ...m, rows: 0 })).toBe('received_empty');
  expect(myScansHelpKey({ ...m, tab: 'scans' })).toBe('scans');
  expect(myScansHelpKey({ ...m, tab: 'counts', rows: 0 })).toBe('counts_empty');

  const e = { hasData: true, groups: 5 };
  expect(expectedHelpKey(e)).toBe('ready');
  expect(expectedHelpKey({})).toBe('loading');
  expect(expectedHelpKey({ error: true })).toBe('load_error');
  expect(expectedHelpKey({ hasData: true, groups: 0, overdue: 2 })).toBe('nothing');
  expect(expectedHelpKey({ ...e, open: true, stale: true })).toBe('row_open');
  expect(expectedHelpKey({ ...e, stale: true, overdue: 1 })).toBe('stale');
  expect(expectedHelpKey({ ...e, overdue: 1, delayed: 1 })).toBe('overdue');
  expect(expectedHelpKey({ ...e, delayed: 1 })).toBe('delayed');
});

test('the three guides: every text is a complete sentence; Expected quotes the column names the table uses', () => {
  checkTexts(VIN_STOCK_HELP, vinStockTour);
  checkTexts(MY_SCANS_HELP, myScansTour);
  checkTexts(EXPECTED_HELP, expectedTour);
  const all = JSON.stringify(expectedTour('ready'));
  for (const c of EXPECTED_COLUMNS) expect(all, c.label).toContain(`“${c.label}”`);
});

test('stickers: two people minting at once get two different runs, and a number must be whole', async ({ request }) => {
  const mint = async (count) => { const r = await request.post('/api/vins/mint', { headers: auth, data: { count } }); return { status: r.status(), ...(await r.json()) }; };
  const answers = await Promise.all([1, 1, 1, 1].map((n) => mint(n)));
  for (const a of answers) { expect(a.status).toBe(200); minted.push(...a.vins); }
  expect(new Set(answers.map((a) => a.runId)).size).toBe(4);
  const bad = await mint(2.5);
  expect(bad.status).toBe(400);
  expect(bad.error).toContain('whole number');
});

test('stickers: void takes an unused sticker only; one already voided is left as it is', async ({ request }) => {
  const m = await (await request.post('/api/vins/mint', { headers: auth, data: { count: 2 } })).json();
  minted.push(...m.vins);
  const v = (vins) => request.post('/api/vins/void', { headers: auth, data: { vins } }).then((r) => r.json());
  expect((await v([m.vins[0]])).voided).toEqual([m.vins[0]]);
  const again = await v([m.vins[0], 'SBM-R-NOT-OURS']);
  expect(again.voided).toEqual([]);
  const [row] = await q('SELECT status FROM vin_stock WHERE vin = $1', [m.vins[1]]);
  expect(row.status).toBe('available');
});

test('1ID Stickers: counts that cannot be read are said, never shown as zero, and minting waits', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.route('**/api/vins/stock*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Could not load the sticker stock."}' }));
  await page.goto('/vin-stock');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('vs-load-error')).toContainText('could not be loaded');
  await expect(page.getByTestId('vs-counts')).toHaveCount(0);
  await expect(page.getByText('Nothing minted yet.')).toHaveCount(0);
  await expect(page.getByTestId('vs-mint')).toBeDisabled();
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/vins/stock*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('vs-counts')).toBeVisible();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(ready|low|stranded|empty)$/);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');
  // Void asks first; saying no changes nothing.
  page.once('dialog', (d) => { expect(d.message()).toContain('cannot be undone'); d.dismiss(); });
  await page.getByLabel('Stickers to void').fill('SBM-R-000001');
  await page.getByRole('button', { name: 'Void' }).click();
  await expect(page.getByLabel('Stickers to void')).toHaveValue('SBM-R-000001');
});

test('My Scans and Expected This Week: a failed load is said with a way to try again, and the "?" follows', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  const fab = page.getByTestId('page-guide');

  await page.route('**/api/items/my-scans*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }));
  await page.goto('/my-scans');
  await expect(page.getByTestId('myscans-load-error')).toContainText('could not be loaded');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/items/my-scans*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('myscans-load-error')).toHaveCount(0);
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^received(_empty)?$/);
  await page.getByRole('tab', { name: /^Counts/ }).click();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^counts(_empty)?$/);

  await page.route('**/api/expected*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }));
  await page.goto('/expected');
  await expect(page.getByTestId('exp-load-error')).toContainText('could not be loaded');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/expected*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.exp-tiles')).toBeVisible();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(ready|nothing|overdue|delayed)$/);
});

test('My Scans for the PH team leaves out pre-sell, waitlisted and box-swap pairs; the warehouse sees them', async ({ request }) => {
  const N = String(Date.now()).slice(-6);
  const SKU = `E2E-PHG-${N}`;
  const V = (n) => `SBM-990909-6${N}${n}`;
  const [{ id: batchId }] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E PH guard', 'committed', 'e2e', now()) RETURNING id`);
  const mk = (n, extra) => q(
    `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, pre_sell, waitlist_until)
     VALUES ($1,$2,'E2E PH Guard Shoe',$3,$4,$5,true,'manual','E2E PH Guard',$6,$7)`,
    [V(n), batchId, SKU, String(8 + n), extra.status || 'needs_shelf', !!extra.preSell, extra.wait || null]);
  try {
    await mk(1, {});
    await mk(2, { preSell: true });
    await mk(3, { wait: new Date(Date.now() + 86400000 * 20) });
    await mk(4, { status: 'box_swap' });
    const day = (await q(`SELECT to_char(now() AT TIME ZONE 'America/New_York', 'YYYY-MM-DD') AS d`))[0].d;
    const get = async (user) => {
      const r = await request.get(`/api/items/my-scans?from=${day}&to=${day}&user=all`, { headers: { authorization: `Bearer ${signToken(user)}` } });
      return ((await r.json()).received || []).filter((x) => x.sku === SKU).map((x) => x.vin).sort();
    };
    expect(await get(WH)).toEqual([V(1), V(2), V(3), V(4)]);
    expect(await get({ uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' })).toEqual([V(1)]);
    // The answer says exactly whether a tab was cut off (the server asks for one row more).
    const r = await request.get(`/api/items/my-scans?from=${day}&to=${day}&user=all`, { headers: { authorization: `Bearer ${signToken(WH)}` } });
    const d = await r.json();
    expect(d.rowCap).toBe(5000);
    expect(d.capped).toEqual({ received: d.received.length > 5000, scans: d.scans.length > 5000 });
  } finally {
    await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
    await q('DELETE FROM batches WHERE id = $1', [batchId]);
  }
});
