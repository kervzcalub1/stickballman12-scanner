// II Export (docs/context/ii-export.md): every pair we hold, as a CSV in Intelligent
// Inventory's own layout, cut by page / selection / everything.
//
// What has to hold:
//   · the file's heading is II's sample heading, exactly, and each column carries what the owner said:
//     Unit Price = Global Indicator + the markup (12% unless changed), Acquisition Cost = the pair's
//     cost, else the same UPC's, else the same shoe + size's, else 0; Product ID empty;
//   · nothing sold, shipped, missing, held, boxless, pre-sold, waitlisted — and no empty shoe box;
//   · a page of N rows downloads N rows; ticked rows download only those; admin only.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import {
  II_HEADER, iiUnitPrice, iiCost, iiSize, iiBrand, iiAcquiredAt, iiLine, iiLines, iiCsv, pageOf, parseMarkup, parsePageSize, lineProblems,
} from '../src/lib/iiExport.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const ADMIN = auth({ uid: 990301, username: 'e2e_iix_admin', name: 'E2E IIX Admin', role: 'admin' });
const WH = auth({ uid: 990302, username: 'e2e_iix_wh', name: 'E2E IIX Wh', role: 'warehouse' });
const PH = auth({ uid: 990303, username: 'e2e_iix_ph', name: 'E2E IIX Ph', role: 'ph_team' });

test.afterAll(async () => { await pool.end(); });

test('the file is in II’s layout: its heading, and what each column carries', () => {
  expect(II_HEADER).toBe('Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,Acquisition Date,Acquisition Cost,Quantity,Description');

  // Unit Price: Global Indicator + 12%, to the whole dollar; nothing to mark up → 0.
  expect(iiUnitPrice(100)).toBe(112);
  expect(iiUnitPrice('151.79')).toBe(170);
  expect(iiUnitPrice(141.96)).toBe(159);
  expect(iiUnitPrice(100, 15)).toBe(115);
  expect(iiUnitPrice(99.99, 0)).toBe(100);
  for (const none of [null, undefined, '', 0, -5, 'abc']) expect(iiUnitPrice(none)).toBe(0);
  expect(parseMarkup('12')).toBe(12); expect(parseMarkup('12.5')).toBe(12.5); expect(parseMarkup('0')).toBe(0);
  for (const bad of ['', '-1', '201', '12%', 'abc', '1e2']) expect(parseMarkup(bad)).toBeNull();

  // Acquisition Cost: the pair's own, else the same UPC's, else the same shoe + size's, else 0.
  expect(iiCost({ cost: '75.00', upc_cost: 60, size_cost: 50 })).toEqual({ cost: 75, source: 'pair' });
  expect(iiCost({ cost: 0, upc_cost: 60 })).toEqual({ cost: 0, source: 'pair' });                 // a recorded $0 is a cost
  expect(iiCost({ cost: null, upc_cost: '60.5', size_cost: 50 })).toEqual({ cost: 60.5, source: 'upc' });
  expect(iiCost({ cost: null, upc_cost: null, size_cost: 50 })).toEqual({ cost: 50, source: 'size' });
  expect(iiCost({ cost: null })).toEqual({ cost: 0, source: 'none' });

  // Size, the way II's sample writes it — or exactly as we store it.
  expect(iiSize('9')).toBe('9M/10.5W'); expect(iiSize('10.5')).toBe('10.5M/12W'); expect(iiSize('12')).toBe('12M/13.5W');
  expect(iiSize('8W')).toBe('6.5M/8W'); expect(iiSize('7.5 W')).toBe('6M/7.5W'); expect(iiSize('12 M')).toBe('12M/13.5W');
  for (const asIs of ['7Y', '10C', '10.5 Wide', '6-12', 'OS', '']) expect(iiSize(asIs)).toBe(asIs);
  expect(iiSize('2W')).toBe('2W');                                                  // no men's size below 1
  expect(iiSize('9', 'plain')).toBe('9'); expect(iiSize('8W', 'plain')).toBe('8W');

  // Brand: read off the name, never invented.
  expect(iiBrand('Jordan 4 Retro Lakers')).toBe('Jordan'); expect(iiBrand('Air Jordan 1 Low')).toBe('Jordan');
  expect(iiBrand('Nike Air More Uptempo Supreme Suptempo Red')).toBe('Nike'); expect(iiBrand('Wmns Air Max 90')).toBe('Nike');
  expect(iiBrand('adidas Samba OG Shoes')).toBe('adidas'); expect(iiBrand('New Balance 9060')).toBe('New Balance');
  expect(iiBrand('Supreme x Nike Air Force 1 Low')).toBe('Nike'); expect(iiBrand('J. Balvin x Air Jordan 3')).toBe('Jordan');
  expect(iiBrand('Bad Bunny x adidas Gazelle')).toBe('adidas'); expect(iiBrand('YZY YS-01')).toBe('Yeezy');
  expect(iiBrand('PROGRID OMNI 9')).toBe(''); expect(iiBrand('')).toBe('');

  // Acquisition Date: II's ISO shape; the received day when we have it.
  expect(iiAcquiredAt({ date_received: '2026-11-10', created_at: '2026-11-12T03:00:00Z' })).toBe('2026-11-10T12:00:00.000Z');
  expect(iiAcquiredAt({ date_received: null, created_at: '2026-09-02T15:24:35.738Z' })).toBe('2026-09-02T15:24:35.738Z');
  expect(iiAcquiredAt({})).toBe('');
});

test('rows: one per pair or combined, and the CSV is safe to open', () => {
  const pair = (id, more = {}) => ({ id, vin: `SBM-T-${id}`, name: 'Jordan 4 Retro Lakers', sku: 'FV5029-500', size: '12', global_indicator: 300, cost: 190,
    date_received: '2026-03-24', status: 'in_stock', location_code: 'A1-01', ...more });
  const line = iiLine(pair(1));
  expect(line).toMatchObject({ name: 'Jordan 4 Retro Lakers', productId: '', brand: 'Jordan', styleId: 'FV5029-500', category: 'Footwear', condition: 'New',
    unitPrice: 336, size: '12M/13.5W', acquiredAt: '2026-03-24T12:00:00.000Z', cost: 190, quantity: 1, description: '' });
  // A shoe carried under two style codes goes up under the first.
  expect(iiLine(pair(2, { sku: '315122-111/CW2288-111' })).styleId).toBe('315122-111');
  expect(iiLine(pair(3, { sku: 'hv9918-301-/-HV9919-301' })).styleId).toBe('HV9918-301');
  expect(lineProblems(iiLine(pair(4, { global_indicator: null, cost: null, name: 'PROGRID OMNI 9' })))).toEqual(['no brand', 'no price', 'no cost']);

  const rows = [pair(1), pair(2), pair(3, { cost: 200 }), pair(4, { size: '11' }), pair(5, { date_received: '2026-01-05' })];
  expect(iiLines(rows).map((l) => l.quantity)).toEqual([1, 1, 1, 1, 1]);
  const combined = iiLines(rows, { mode: 'combined' });
  // 1, 2 and 5 upload identically → one row of 3 with the EARLIEST date; a different cost or size stays its own row.
  expect(combined.map((l) => [l.size, l.cost, l.quantity])).toEqual([['12M/13.5W', 190, 3], ['12M/13.5W', 200, 1], ['11M/12.5W', 190, 1]]);
  expect(combined[0].acquiredAt).toBe('2026-01-05T12:00:00.000Z');
  expect(combined[0].vins).toEqual(['SBM-T-1', 'SBM-T-2', 'SBM-T-5']);
  expect(combined.reduce((n, l) => n + l.quantity, 0)).toBe(rows.length);         // no pair lost or doubled by combining

  const csv = iiCsv([iiLine(pair(1)), iiLine(pair(6, { name: 'Shoe, "Special" Edition', global_indicator: null, cost: null })), iiLine(pair(7, { name: '=HYPERLINK("x")' }))]);
  expect(csv.charCodeAt(0)).toBe(0xFEFF);                                           // a BOM, like II's own sample
  const out = csv.slice(1).split('\n');
  expect(out[0]).toBe(II_HEADER);
  expect(out[1]).toBe('Jordan 4 Retro Lakers,,Jordan,FV5029-500,Footwear,New,336,12M/13.5W,2026-03-24T12:00:00.000Z,190,1,');
  expect(out[2]).toBe('"Shoe, ""Special"" Edition",,,FV5029-500,Footwear,New,0,12M/13.5W,2026-03-24T12:00:00.000Z,0,1,');
  expect(out[3].startsWith('"\'=HYPERLINK(""x"")"')).toBe(true);                    // never run as a formula by a spreadsheet
  expect(out).toHaveLength(5);                                                      // heading + 3 rows + the final newline

  expect(pageOf(Array.from({ length: 250 }, (_, i) => i), 3, 100)).toMatchObject({ page: 3, pages: 3 });
  expect(pageOf(Array.from({ length: 250 }, (_, i) => i), 3, 100).rows).toHaveLength(50);
  expect(pageOf([], 5, 100)).toEqual({ page: 1, pages: 1, rows: [] });
  expect(pageOf([1, 2, 3], 99, 2).page).toBe(2);
  expect(parsePageSize('200')).toBe(200); expect(parsePageSize('37')).toBe(37);
  for (const bad of ['', '5', '5001', '10.5', 'abc']) expect(parsePageSize(bad)).toBeNull();
});

test('the endpoint: admin only, and only pairs we hold and can sell', async ({ request }) => {
  test.setTimeout(120_000);
  const SKU = `E2E-IIX-${stamp}`;
  const [batch] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'receiving') RETURNING id`, [`E2E-IIX-${stamp}`]);
  const [boxes] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'boxes') RETURNING id`, [`E2E-IIX-B-${stamp}`]);
  const add = (n, more = {}) => {
    const r = { batch: batch.id, name: `Nike E2E IIX ${n}`, size: '9', upc: null, cost: null, gi: 100, status: 'in_stock', with_box: true, pre_sell: false, wait: null, ...more };
    return q(`INSERT INTO items (vin, batch_id, name, sku, size, upc, cost, global_indicator, status, with_box, pre_sell, waitlist_until)
              VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [`E2E-IIX-${stamp}-${n}`, r.batch, r.name, SKU, r.size, r.upc, r.cost, r.gi, r.status, r.with_box, r.pre_sell, r.wait]).then((x) => Number(x[0].id));
  };
  try {
    const own = await add('own', { cost: 75, upc: `99${stamp}001` });
    const byUpc = await add('byupc', { size: '10', upc: `0099${stamp}001` });           // no cost; the same UPC (leading zeros aside) has 75
    const bySize = await add('bysize', { size: '11' });
    await add('bysize-twin', { size: '11', cost: 61, status: 'sold' });                // a SOLD pair still tells us what that shoe + size cost
    const none = await add('none', { size: '12', gi: null, status: 'needs_shelf' });
    const gone = await Promise.all([
      add('sold', { status: 'sold' }), add('shipped', { status: 'shipped' }), add('missing', { status: 'missing' }), add('issue', { status: 'issue' }),
      add('nobox', { status: 'no_box', with_box: false }), add('boxswap', { status: 'box_swap' }), add('returned', { status: 'returned' }),
      add('unboxed', { with_box: false }), add('presold', { pre_sell: true }), add('waitlisted', { wait: new Date(Date.now() + 86_400_000).toISOString() }),
      add('emptybox', { batch: boxes.id }),
    ]);
    const back = await add('waitover', { size: '13', wait: new Date(Date.now() - 86_400_000).toISOString() });   // its waitlist date has passed

    expect((await request.get('/api/ii-export')).status()).toBe(401);
    expect((await request.get('/api/ii-export', { headers: WH })).status()).toBe(403);
    expect((await request.get('/api/ii-export', { headers: PH })).status()).toBe(403);
    expect((await request.post('/api/ii-export', { headers: ADMIN, data: {} })).status()).toBe(405);
    const res = await request.get('/api/ii-export', { headers: ADMIN });
    expect(res.ok(), await res.text()).toBeTruthy();
    const body = await res.json();
    expect(body.capped).toBe(false);
    const mine = body.rows.filter((r) => r.sku === SKU);
    expect(mine.map((r) => Number(r.id)).sort()).toEqual([own, byUpc, bySize, none, back].sort());
    for (const id of gone) expect(body.rows.some((r) => Number(r.id) === id)).toBe(false);
    const line = (id) => iiLine(mine.find((r) => Number(r.id) === id));
    expect(line(own)).toMatchObject({ cost: 75, costSource: 'pair', unitPrice: 112, acquiredAt: '2026-11-10T12:00:00.000Z', brand: 'Nike', styleId: SKU });
    expect(line(byUpc)).toMatchObject({ cost: 75, costSource: 'upc' });
    expect(line(bySize)).toMatchObject({ cost: 61, costSource: 'size' });
    expect(line(none)).toMatchObject({ cost: 0, costSource: 'none', unitPrice: 0 });
  } finally {
    await q(`DELETE FROM items WHERE sku = $1`, [SKU]);
    await q(`DELETE FROM batches WHERE id = ANY($1::bigint[])`, [[batch.id, boxes.id]]);
  }
});

test('the page: a page of N rows downloads N rows, ticked rows download only those, the markup and size settings reach the file', async ({ page }) => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: 1000 + i, vin: `SBM-T-${1000 + i}`, name: `Nike Test Shoe ${i + 1}`, sku: `TS${String(1000 + i)}-100`,
    size: '9', upc: null, status: 'in_stock', global_indicator: 100, cost: i % 2 ? 50 : null, upc_cost: null, size_cost: null,
    created_at: '2026-11-01T10:00:00.000Z', date_received: '2026-11-01', location_code: 'A1-01', kind: 'receiving' }));
  rows[0].global_indicator = null;
  await page.route('**/api/ii-export', (route) => route.fulfill({ json: { ok: true, rows, capped: false, at: '2026-12-04T15:00:00.000Z' } }));
  await loginAs(page, 'admin');
  await page.goto('/ii-export');
  await expect(page.getByRole('status').first()).toContainText('250 pairs · 250 rows');
  await expect(page.getByRole('status').first()).toContainText('1 with no price');
  await expect(page.getByRole('status').first()).toContainText('125 with no cost');
  const trs = page.locator('.iix-table tbody tr');
  await expect(trs).toHaveCount(100);
  await expect(page.locator('.iix-pager')).toContainText('Page 1 of 3 · rows 1–100 of 250');
  const save = async (name) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    return { file: dl.suggestedFilename(), lines: text.replace(/^﻿/, '').trimEnd().split('\n') };
  };

  // This page: the heading + exactly the 100 rows on screen.
  let got = await save(/CSV — this page \(100\)/);
  expect(got.file).toMatch(/^ii-upload-\d{4}-\d{2}-\d{2}-page-1-of-3-100-rows\.csv$/);
  expect(got.lines[0]).toBe(II_HEADER);
  expect(got.lines).toHaveLength(101);
  expect(got.lines[1]).toBe('Nike Test Shoe 1,,Nike,TS1000-100,Footwear,New,0,9M/10.5W,2026-11-01T12:00:00.000Z,0,1,');
  expect(got.lines[2]).toBe('Nike Test Shoe 2,,Nike,TS1001-100,Footwear,New,112,9M/10.5W,2026-11-01T12:00:00.000Z,50,1,');
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('Downloaded 100 rows (100 pairs)');

  // A different page size, the last page: 50 rows on a page → page 5 of 5.
  await page.getByLabel('Rows on a page').fill('50');
  await expect(page.locator('.iix-pager')).toContainText('Page 1 of 5');
  for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.iix-pager')).toContainText('Page 5 of 5 · rows 201–250 of 250');
  await expect(page.getByRole('button', { name: 'Next →' })).toBeDisabled();
  got = await save(/CSV — this page \(50\)/);
  expect(got.lines).toHaveLength(51);
  expect(got.lines[1]).toContain('Nike Test Shoe 201,');
  expect(new URL(page.url()).searchParams.get('per')).toBe('50');                    // the cut survives a refresh
  expect(new URL(page.url()).searchParams.get('page')).toBe('5');

  // Ticked rows only, across two pages.
  await trs.nth(0).getByRole('checkbox').check();
  await page.getByRole('button', { name: '← Previous' }).click();
  await trs.nth(1).getByRole('checkbox').check();
  got = await save(/CSV — selected \(2\)/);
  expect(got.lines).toHaveLength(3);
  expect(got.lines.slice(1).map((l) => l.split(',')[0])).toEqual(['Nike Test Shoe 152', 'Nike Test Shoe 201']);

  // The settings reach the file: 15% markup, sizes as we store them.
  await page.getByLabel(/Markup on the Global Indicator/).fill('15');
  await page.getByLabel('Size is written').selectOption('plain');
  await expect(page.getByRole('button', { name: /CSV — selected \(0\)/ })).toBeDisabled();   // a different cut: the ticks are cleared
  got = await save(/CSV — everything \(250\)/);
  expect(got.lines).toHaveLength(251);
  expect(got.lines[2]).toBe('Nike Test Shoe 2,,Nike,TS1001-100,Footwear,New,115,9,2026-11-01T12:00:00.000Z,50,1,');
  // A markup that is not a number: nothing can be downloaded until it is.
  await page.getByLabel(/Markup on the Global Indicator/).fill('abc');
  await expect(page.locator('.error')).toContainText('The markup must be a number');
  await expect(page.getByRole('button', { name: /CSV — everything/ })).toBeDisabled();
  await page.getByLabel(/Markup on the Global Indicator/).fill('12');
  // The "no price" count is a filter.
  await page.getByRole('button', { name: /with no price/ }).click();
  await expect(trs).toHaveCount(1);
  await expect(trs.first()).toContainText('Nike Test Shoe 1');
  // On a phone nothing outside the table's own scroller runs off the side.
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = await page.evaluate(() => [...document.querySelectorAll('.iix-page *')].filter((el) => !el.closest('.bc-scroll, pre') && el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((el) => `${el.tagName}.${el.className}`));
  expect(wide).toEqual([]);
  if (process.env.SHOT) { await page.setViewportSize({ width: 1440, height: 900 }); await page.getByLabel('Show').selectOption('all'); await page.screenshot({ path: process.env.SHOT }); }
});

test('the warehouse and the PH team have no II Export', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto('/');
  await expect(page.getByText('Inventory', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('II Export')).toHaveCount(0);
});
