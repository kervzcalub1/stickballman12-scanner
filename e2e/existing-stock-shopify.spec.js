// Count Existing Stock → "Counted old stock" → Check against Shopify
// (docs/context/existing-stock.md). Every old-stock pair grouped by SKU, tick → check → one
// answer per size, with "Not listed" the loudest; CSV; never for the PH team.
// SHOPIFY IS A FAKE here: playwright.config.js points the check at 127.0.0.1:5192, which this
// file serves - the suite never asks the real store. Everything after the read (holdings,
// matching, verdicts, the run, what is saved) is the real code.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { shopifyHoldings } from '../src/lib/shopifyCheck.js';
import { sizeVerdict, skuVerdict, existingCheckCsv, EXISTING_CHECK_MAX, EXISTING_CHECK_CSV_HEAD } from '../src/lib/existingCheck.js';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const P = `E2E-EXS-${stamp}`;
const S = { match: `${P}-MATCH`, more: `${P}-MORE`, fewer: `${P}-FEWER`, none: `${P}-NONE`, size: `${P}-SIZE`, zero: `${P}-ZERO`, draft: `${P}-DRAFT`, err: `${P}-ERR` };
const hdr = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-exs-${role}`, username: `e2e_exs_${role}`, name: `E2E EXS ${role}`, role })}` });
const WH = hdr('warehouse'); const PH = hdr('ph_team');

// What the fake Shopify holds, per style code (the shape shopifyLiveForStyle answers).
const v = (code, status, size, qty) => ({ productId: `gid://p/${code}-${status}`, productTitle: `E2E Shoe (${code})`, status, sku: code, size, qty, price: '100.00' });
const SHOP = {
  [S.match]: [v(S.match, 'ACTIVE', '9', 3), v(S.match, 'ACTIVE', '10', 1)],
  [S.more]: [v(S.more, 'ACTIVE', '9', 5)],
  [S.fewer]: [v(S.fewer, 'ACTIVE', '9', 1)],
  [S.none]: [],
  [S.size]: [v(S.size, 'ACTIVE', '11', 4)],
  [S.zero]: [v(S.zero, 'ACTIVE', '9', 0)],
  [S.draft]: [v(S.draft, 'DRAFT', '9', 2)],
};
let server; const asked = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const code = new URL(req.url, 'http://x').searchParams.get('code') || '';
    asked.push(code);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (code === S.err) return res.end(JSON.stringify({ error: 'Shopify answered 503' }));
    return res.end(JSON.stringify({ variants: SHOP[code] || [] }));
  });
  await new Promise((r) => server.listen(5192, '127.0.0.1', r));

  // Old stock (kind 'existing') at two locations, and ONE received pair of the "match" shoe:
  // Shopify's number covers both, so the answer has to count it.
  const db = await import('../api/_lib/db.js');
  const old = async (sku, sizes, site) => {
    const b = await db.createBatch({ kind: 'existing', origin: 'E2E exs', inboundSite: site }, 'E2E EXS Counter');
    const rows = await db.insertItems(b.id, sizes.map((size) => ({ sku, size, name: `E2E Shoe ${sku.slice(-5)}`, withBox: true, status: 'needs_shelf', inboundSite: site })), 'E2E EXS Counter', null);
    await db.insertIntakeEvents(rows.map((r) => r.id), 'E2E EXS Counter', 'existing');
    return rows;
  };
  await old(S.match, ['9', '9', '10'], 'manheim');
  await old(S.more, ['9'], 'manheim');
  await old(S.fewer, ['9', '9', '9'], 'up_to_hill');
  await old(S.none, ['9', '10'], 'up_to_hill');
  await old(S.size, ['9'], 'manheim');
  await old(S.zero, ['9'], 'manheim');
  await old(S.draft, ['9'], 'manheim');
  await old(S.err, ['9'], 'manheim');
  const rb = await db.createBatch({ kind: 'receiving', supplier: 'S', tracking: `E2EEXS${stamp}` }, 'e2e');
  await db.insertItems(rb.id, [
    { sku: S.match, size: '9', name: 'E2E Shoe MATCH', withBox: true, status: 'in_stock' },
    // A SOLD pair is not "held": it must not be counted on either side.
    { sku: S.match, size: '10', name: 'E2E Shoe MATCH', withBox: true, status: 'sold' },
  ], 'e2e', null);
});

test.afterAll(async () => {
  await new Promise((r) => server.close(r));
  const items = await q('SELECT id, batch_id FROM items WHERE sku LIKE $1', [`${P}%`]);
  await q('DELETE FROM item_events WHERE item_id = ANY($1)', [items.map((i) => i.id)]);
  await q('DELETE FROM items WHERE sku LIKE $1', [`${P}%`]);
  for (const id of [...new Set(items.map((i) => i.batch_id))]) await q('DELETE FROM batches WHERE id = $1', [id]);
  await q('DELETE FROM existing_shopify_checks WHERE sku_key LIKE $1', [`${P}%`]);
  await q(`DELETE FROM existing_check_runs WHERE started_by LIKE 'E2E EXS%' OR started_by = 'E2E Warehouse'`);
  await pool.end();
});

test('the answer for a size, every kind (pure) — and "could not read" is never "not listed"', () => {
  const act = (sizes) => shopifyHoldings(sizes.map(([size, qty]) => ({ productId: 'a', productTitle: 'Shoe (X1)', status: 'ACTIVE', size, qty })));
  const draft = shopifyHoldings([{ productId: 'd', productTitle: 'Shoe (X1)', status: 'DRAFT', size: '9', qty: 4 }]);
  const arch = shopifyHoldings([{ productId: 'old', productTitle: 'Shoe (X1)', status: 'ARCHIVED', size: '9', qty: 4 }]);
  expect(sizeVerdict({ all: 3 }, act([['9', 3]]), '9')).toMatchObject({ code: 'match', family: 'match', shopify: 3, text: 'Match' });
  expect(sizeVerdict({ all: 1 }, act([['US 9', 5]]), '9')).toMatchObject({ code: 'more', family: 'mismatch', text: 'Shopify has more (by 4)' });
  expect(sizeVerdict({ all: 3 }, act([['9', 1]]), '9')).toMatchObject({ code: 'fewer', family: 'mismatch', text: 'Shopify has fewer (by 2)' });
  expect(sizeVerdict({ all: 1 }, [], '9')).toMatchObject({ code: 'no_listing', family: 'not_listed', shopify: 0 });
  expect(sizeVerdict({ all: 1 }, act([['11', 4]]), '9')).toMatchObject({ code: 'size_missing', family: 'not_listed' });
  expect(sizeVerdict({ all: 1 }, act([['9', 0]]), '9')).toMatchObject({ code: 'zero', family: 'not_listed' });
  expect(sizeVerdict({ all: 1 }, act([['9', -2]]), '9')).toMatchObject({ code: 'zero', shopify: 0 });   // oversold is not stock
  expect(sizeVerdict({ all: 1 }, draft, '9')).toMatchObject({ code: 'inactive', family: 'not_listed', shopify: 0 });
  expect(sizeVerdict({ all: 1 }, arch, '9')).toMatchObject({ code: 'inactive' });
  // An archived copy beside an active listing that lacks the size: the size is on a copy that is not for sale.
  expect(sizeVerdict({ all: 1 }, [...act([['11', 1]]), ...arch], '9')).toMatchObject({ code: 'inactive' });
  expect(sizeVerdict({ all: 1 }, act([['7.5W', 1]]), '7.5')).toMatchObject({ code: 'size_missing' });   // 7.5 is not 7.5W

  // The roll-up: not listed is the loudest, then a mismatch, then a match.
  const counts = [{ size: '10', old: 1, all: 1 }, { size: '9', old: 2, all: 3 }];
  const r = skuVerdict(counts, { products: act([['9', 3]]) });
  expect(r.rollup).toBe('not_listed');
  expect(r.sizes.map((z) => [z.size, z.code])).toEqual([['9', 'match'], ['10', 'size_missing']]);   // in shoe order
  expect(skuVerdict(counts, { products: act([['9', 3], ['10', 4]]) })).toMatchObject({ rollup: 'mismatch', text: 'Mismatch on 1 of 2 sizes' });
  expect(skuVerdict(counts, { products: act([['9', 3], ['10', 1]]) })).toMatchObject({ rollup: 'match', text: 'Match on every size' });
  // Shopify unreadable: "could not check", with no number - never a false "not listed".
  const e = skuVerdict(counts, { products: [], error: 'Shopify answered 503' });
  expect(e).toMatchObject({ rollup: 'error', text: 'Could not check', error: 'Shopify answered 503' });
  expect(e.sizes.every((z) => z.shopify === null && z.family === 'error')).toBe(true);

  // CSV: one line per size, formula-leading text made safe, a failed check has no Shopify number.
  const csv = existingCheckCsv([
    { sku: 'X1', name: '=HYPERLINK("http://x")', location: '+Annex / Manheim (Main)', checked: '12/16 3:00 PM EST', by: '@nikki', rollup: 'mismatch',
      sizes: [{ size: '9', old: 2, all: 3, shopify: 1, text: 'Shopify has fewer (by 2)' }, { size: '-1', old: 1, all: 1, shopify: 0, text: 'Match' }] },
    { sku: 'X2', name: 'Plain, with a comma', location: 'Up to Hill', checked: '', by: '', rollup: 'error', sizes: [{ size: '9', old: 1, all: 1, shopify: null, text: 'Could not check' }] },
  ]);
  const lines = csv.replace(/^﻿/, '').trimEnd().split('\r\n');
  expect(lines[0]).toBe(EXISTING_CHECK_CSV_HEAD.join(','));
  expect(lines[1]).toBe(`X1,"'=HYPERLINK(""http://x"")",9,2,3,1,Shopify has fewer (by 2),'+Annex / Manheim (Main),12/16 3:00 PM EST,'@nikki`);
  expect(lines[2].startsWith('X1,')).toBe(true);
  expect(lines[2].split(',')[2]).toBe('-1');            // a plain number is left alone
  expect(lines[3]).toBe('X2,"Plain, with a comma",9,1,1,,Could not check,Up to Hill,,');
});

test('the list: old stock grouped by SKU with per-size counts, location, who counted; filters; never PH', async ({ request }) => {
  const r = await request.get(`/api/existing-stock/list?q=${P}`, { headers: WH });
  expect(r.status()).toBe(200);
  const d = await r.json();
  expect(d.total).toBe(8);
  expect(d.totalPairs).toBe(13);          // old stock only: the received pair is not in this list
  const m = d.groups.find((g) => g.sku === S.match);
  expect(m).toMatchObject({ pairs: 3, sites: ['manheim'], last_by: 'E2E EXS Counter', check: null });
  expect([...m.sizes].sort((a, b) => a.size.localeCompare(b.size))).toEqual([{ size: '10', n: 1 }, { size: '9', n: 2 }]);
  expect(Object.keys(m).some((k) => /cost|price/i.test(k))).toBe(false);          // no money on this list
  // By location: only the pairs AT that location.
  const up = await (await request.get(`/api/existing-stock/list?q=${P}&site=up_to_hill`, { headers: WH })).json();
  expect(up.groups.map((g) => g.sku).sort()).toEqual([S.fewer, S.none].sort());
  expect(up.totalPairs).toBe(5);
  expect((await request.get(`/api/existing-stock/list?site=e2e_never_saved`, { headers: WH })).status()).toBe(400);
  // Paging.
  const page2 = await (await request.get(`/api/existing-stock/list?q=${P}&limit=3&offset=6`, { headers: WH })).json();
  expect(page2.groups).toHaveLength(2);
  expect(page2.total).toBe(8);

  // `existing` is PH-excluded: the PH team gets none of it.
  expect((await request.get(`/api/existing-stock/list?q=${P}`, { headers: PH })).status()).toBe(403);
  expect((await request.get('/api/existing-stock/check', { headers: PH })).status()).toBe(403);
  expect((await request.post('/api/existing-stock/check', { headers: PH, data: { skus: [S.match] } })).status()).toBe(403);
  expect((await request.get('/api/existing-stock/check?export=1', { headers: PH })).status()).toBe(403);
  // Nothing ticked / too many at once: refused before anything is asked of Shopify.
  expect((await request.post('/api/existing-stock/check', { headers: WH, data: { skus: [] } })).status()).toBe(400);
  const many = await request.post('/api/existing-stock/check', { headers: WH, data: { skus: Array.from({ length: EXISTING_CHECK_MAX + 1 }, (_, i) => `${P}-N${i}`) } });
  expect(many.status()).toBe(400);
  expect((await many.json()).error).toContain(`Check ${EXISTING_CHECK_MAX} at a time`);
  expect(asked).toHaveLength(0);
});

test('tick → Check against Shopify → one answer per size, "Not listed" the loudest; filter; CSV; survives a refresh', async ({ page }) => {
  await loginAs(page, 'warehouse');
  await page.goto(`/existing-stock?tab=counted&q=${P}`);
  const list = page.getByTestId('exl');
  await expect(list.locator('.exl-row')).toHaveCount(8);
  await expect(page.getByTestId('exl-total')).toHaveText('8 shoes · 13 pairs');
  await expect(page.getByTestId('exl-rule')).toContainText('all the pairs we hold');
  const row = (sku) => list.locator(`.exl-row[data-sku="${sku}"]`);
  await expect(row(S.match).getByTestId('exl-pairs')).toHaveText('3');
  await expect(row(S.match)).toContainText('US 9 × 2');
  await expect(row(S.match)).toContainText('US 10 × 1');
  await expect(row(S.match)).toContainText('Manheim (Main)');
  await expect(row(S.fewer)).toContainText('Up to Hill');
  await expect(row(S.match)).toContainText(/Last counted .* EST by E2E EXS Counter/);
  await expect(row(S.match)).toContainText('Not checked yet');

  // One tick, then all of them.
  await expect(page.getByTestId('exl-check')).toBeDisabled();
  await row(S.match).locator('input[type="checkbox"]').check();
  await expect(page.getByTestId('exl-ticked')).toHaveText('1 ticked');
  await page.getByTestId('exl-all').check();
  await expect(page.getByTestId('exl-ticked')).toHaveText('8 ticked');
  await page.getByTestId('exl-check').click();

  // The server does the run; the answers fill in live.
  const chip = (sku) => row(sku).getByTestId('exl-rollup');
  await expect(chip(S.err)).toHaveText('Could not check', { timeout: 30_000 });
  for (const sku of Object.values(S)) await expect(chip(sku)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('exl-run')).toHaveCount(0, { timeout: 15_000 });    // finished
  const answer = (sku, size) => row(sku).locator('.exl-table tbody tr', { has: page.locator('td', { hasText: new RegExp(`^US ${size}$`) }) });
  const cells = async (sku, size) => (await answer(sku, size).locator('td').allTextContents());

  // Match: 2 old + 1 received = 3 we hold; Shopify has 3. The SOLD pair of size 10 is not counted.
  await expect(chip(S.match)).toHaveText('Match on every size');
  expect(await cells(S.match, '9')).toEqual(['US 9', '2', '3', '3', 'Match']);
  expect(await cells(S.match, '10')).toEqual(['US 10', '1', '1', '1', 'Match']);
  await expect(chip(S.more)).toHaveText('Mismatch on 1 of 1 size');
  expect(await cells(S.more, '9')).toEqual(['US 9', '1', '1', '5', 'Shopify has more (by 4)']);
  expect(await cells(S.fewer, '9')).toEqual(['US 9', '3', '3', '1', 'Shopify has fewer (by 2)']);
  // Not listed, four ways - each said apart.
  await expect(chip(S.none)).toHaveText('Not listed: 2 of 2 sizes');
  expect((await cells(S.none, '9'))[4]).toBe('Not listed on Shopify: no listing for this shoe');
  expect((await cells(S.size, '9'))[4]).toBe('Not listed on Shopify: the listing does not have this size');
  expect((await cells(S.zero, '9'))[4]).toBe('Not listed on Shopify: this size is listed with 0 stock');
  expect((await cells(S.draft, '9'))[4]).toBe('Not listed on Shopify: the listing is draft or archived');
  for (const sku of [S.none, S.size, S.zero, S.draft]) {
    await expect(row(sku)).toHaveClass(/v-not_listed/);
    await expect(chip(sku)).toHaveClass(/bad/);
  }
  await expect(chip(S.match)).toHaveClass(/ok/);
  await expect(chip(S.more)).toHaveClass(/warn/);
  // Could not check: said so, with no table and no number - not "not listed".
  await expect(row(S.err)).toContainText('Shopify could not be read for this shoe');
  await expect(row(S.err).locator('.exl-table')).toHaveCount(0);
  await expect(row(S.err)).not.toHaveClass(/v-not_listed/);
  await expect(row(S.match)).toContainText(/checked .* EST by E2E Warehouse/);
  // Each style code was asked once, of the FAKE.
  expect([...asked].sort()).toEqual(Object.values(S).sort());

  // The filter after a check.
  await page.getByRole('tab', { name: 'Not listed', exact: true }).click();
  await expect(list.locator('.exl-row')).toHaveCount(4);
  await expect(page).toHaveURL(/v=not_listed/);
  await page.getByRole('tab', { name: 'Mismatch', exact: true }).click();
  await expect(list.locator('.exl-row')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Could not check', exact: true }).click();
  await expect(list.locator('.exl-row')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Match', exact: true }).click();
  await expect(list.locator('.exl-row')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Not checked yet', exact: true }).click();
  await expect(list.locator('.exl-row')).toHaveCount(0);

  // A refresh keeps the tab, the search, the filter and the saved answers.
  await page.getByRole('tab', { name: 'Not listed', exact: true }).click();
  await page.reload();
  await expect(page.getByTestId('exl').locator('.exl-row')).toHaveCount(4);
  await expect(page.getByRole('tab', { name: 'Counted old stock' })).toHaveAttribute('aria-selected', 'true');

  // CSV of everything checked (filter All).
  await page.getByRole('tab', { name: 'All', exact: true }).click();
  await expect(page.getByTestId('exl').locator('.exl-row')).toHaveCount(8);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  const file = await (await dl).path();
  const lines = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').trimEnd().split('\r\n');
  expect(lines[0]).toBe('SKU,Name,Size,Old stock,All we hold,Shopify,Verdict,Location,Checked (EST),Checked by');
  expect(lines).toHaveLength(1 + 10);        // one line per SKU + size that has old stock
  const line = (sku, size) => lines.find((l) => l.startsWith(`${sku},`) && l.split(',')[2] === size).split(',');
  expect(line(S.match, '9').slice(2, 8)).toEqual(['9', '2', '3', '3', 'Match', 'Manheim (Main)']);
  expect(line(S.fewer, '9').slice(2, 8)).toEqual(['9', '3', '3', '1', 'Shopify has fewer (by 2)', 'Up to Hill']);
  expect(line(S.none, '10').slice(5, 7)).toEqual(['0', 'Not listed on Shopify: no listing for this shoe']);
  expect(line(S.err, '9').slice(5, 7)).toEqual(['', 'Could not check']);          // blank, never 0
  expect(line(S.match, '9').at(-1)).toBe('E2E Warehouse');
});

test('the count tab keeps a part-counted list while the other tab is open', async ({ page }) => {
  await page.route('**/api/sku-search', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, product: { name: 'Stub Shoe', sku: `${P}-TAB`, sizes: ['9'], scannedSize: '9', image: '', upc: '' } }),
  }));
  await loginAs(page, 'warehouse');
  await page.goto('/existing-stock?site=up_to_hill');
  await page.getByPlaceholder(/Scan a box UPC/i).fill('TABCODE');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.dcard')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Counted old stock' }).click();
  await expect(page).toHaveURL(/tab=counted/);
  await expect(page.getByTestId('exl')).toBeVisible();
  await expect(page.locator('.dcard')).toBeHidden();
  await page.getByRole('tab', { name: 'Count', exact: true }).click();
  await expect(page.locator('.dcard')).toHaveCount(1);
  await expect(page.getByTestId('exist-site')).toHaveValue('up_to_hill');
});
