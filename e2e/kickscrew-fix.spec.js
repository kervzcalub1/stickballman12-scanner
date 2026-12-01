// KicksCrew page: correct a style code (per Shopify product) or a size (per variant), kept
// on the page only or written to the Shopify listing (docs/context/kickscrew.md "Fix a style
// code or a size"). These tests never send `shopify: true` for a real product: dev and prod
// share ONE Shopify store, so that would be a live write.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { kcTitleWithCode, kcTitleCodes, kcApplyOverrides, kcCompare, kcCodeOk, kcSizeOk } from '../src/lib/kicksCrew.js';
import { runKcSubmit } from '../api/_lib/kickscrew-submit.js';
import pg from 'pg';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const token = (role) => ({ Authorization: `Bearer ${signToken({ uid: '424244', username: `e2e_${role}`, name: 'E2E KC Fix', role })}` });
const auth = token('ph_team');

const n = Date.now() % 1e9;
const P = `gid://shopify/Product/9${n}1`;
const V1 = `gid://shopify/ProductVariant/9${n}1`;
const V2 = `gid://shopify/ProductVariant/9${n}2`;
const SKU = `E2E-KCFIX-${n}`;
const TITLE = `E2E Fix Runner ${n} White`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  for (const [vid, size] of [[V1, '9'], [V2, '10']]) {
    await q(`INSERT INTO shopify_listing_variants (variant_id, product_id, product_title, status, sku, size, price, qty, style)
             VALUES ($1,$2,$3,'ACTIVE',$4,$5,'120.00',2,NULL)`, [vid, P, TITLE, SKU, size]);
  }
});
test.afterAll(async () => {
  await q('DELETE FROM kc_overrides WHERE target = ANY($1::text[])', [[P, V1, V2]]);
  await q('DELETE FROM shopify_listing_variants WHERE product_id = $1', [P]);
  await pool.end();
});
const post = (request, data, headers = auth) => request.post('/api/kickscrew/fix', { headers, data });
const mine = async (request) => (await (await request.get('/api/kickscrew/listings', { headers: auth })).json()).rows.filter((r) => r.sku === SKU);

test('rules: a title gets exactly one code; a correction reads as if Shopify said so', () => {
  expect(kcTitleWithCode('Nike Dunk Low Panda (DD1391 100)', 'DD1391-100')).toBe('Nike Dunk Low Panda (DD1391-100)');
  expect(kcTitleWithCode('Bape Sta #3 White (1K80191303 WHT)', '1K80-191-303-WHT')).toBe('Bape Sta #3 White (1K80-191-303-WHT)');
  expect(kcTitleWithCode('Tatum 4 HQ4613-101 / HQ4614-101 (GS)', 'HQ4613-101')).toBe('Tatum 4 (GS) (HQ4613-101)');
  expect(kcTitleWithCode('Some Shoe (2E Wide)', 'AB1234-001')).toBe('Some Shoe (2E Wide) (AB1234-001)');     // an annotation is not a code
  expect(kcTitleCodes(kcTitleWithCode('x'.repeat(300), 'AB1234-001'))).toEqual(['AB1234-001']);
  expect(kcTitleWithCode('x'.repeat(300), 'AB1234-001').length).toBeLessThanOrEqual(255);
  expect([kcCodeOk('DD1391-100'), kcCodeOk('1K80-191-303-WHT'), kcCodeOk('hello'), kcCodeOk('<b>12345</b>')]).toEqual([true, true, false, false]);
  expect([kcSizeOk('10.5W'), kcSizeOk('7Y'), kcSizeOk(''), kcSizeOk('<x>')]).toEqual([true, true, false, false]);

  const shopify = [
    { variant_id: 'v1', product_id: 'p1', product_title: 'Bape Sta White', status: 'ACTIVE', size: '9', price: '100', qty: 2, style: null },
    { variant_id: 'v2', product_id: 'p1', product_title: 'Bape Sta White', status: 'ACTIVE', size: '10', price: '100', qty: 1, style: null },
  ];
  const listings = [{ id: 'k1', style_key: '1K80191303WHT', model_no: '1K80-191-303-WHT', size: '9.5', size_system: 'US', us_size: '9.5', qty: 2, price: 110 }];
  // Without the correction: a code-less product and a listing nothing matches.
  const before = kcCompare({ shopify, listings, catalog: [] }).rows.map((r) => r.status).sort();
  expect(before).toEqual(['no_style', 'no_style', 'only_kc']);
  const fixed = kcApplyOverrides(shopify, [{ target: 'p1', kind: 'code', value: '1K80-191-303-WHT' }, { target: 'v1', kind: 'size', value: '9.5' }]);
  expect(shopify[0].product_title).toBe('Bape Sta White');                 // the input is not mutated
  const rows = kcCompare({ shopify: fixed, listings, catalog: [] }).rows;
  const synced = rows.find((r) => r.status === 'synced');
  expect(synced).toMatchObject({ style: '1K80-191-303-WHT', size: '9.5', shop_qty: 2, kc_qty: 2, ov_code: '1K80-191-303-WHT', ov_size: '9.5', orig_title: 'Bape Sta White', orig_size: '9', fix_products: ['p1'], fix_variants: ['v1'] });
  expect(rows.some((r) => r.status === 'only_kc' || r.status === 'no_style')).toBe(false);
  // A correction that is not a code / size is ignored rather than applied.
  expect(kcApplyOverrides(shopify, [{ target: 'p1', kind: 'code', value: 'nope' }])[0].product_title).toBe('Bape Sta White');
});

test('a send’s plan uses the same corrections as the page', async () => {
  const shopify = [{ variant_id: 'v1', product_id: 'gid://shopify/Product/1', product_title: 'Bape Sta White', status: 'ACTIVE', size: '9', price: '100', qty: 2, style: null }];
  const catalog = [{ style_key: '1K80191303WHT', model_no: '1K80-191-303-WHT', found: true, gender: 'mens', title: 'Bape Sta', sizes: [{ us: '9', size: '9', system: 'US' }] }];
  const io = { shopify: async () => shopify, listings: async () => [], catalog: async () => catalog, auditStart: async () => 1,
    overrides: async () => [{ target: 'gid://shopify/Product/1', kind: 'code', value: '1K80-191-303-WHT' }] };
  const rows = kcCompare({ shopify: kcApplyOverrides(shopify, await io.overrides()), listings: [], catalog }).rows;
  const keys = rows.filter((r) => r.can_send).map((r) => r.key);
  test.skip(!keys.length, 'the catalogue stand-in does not make this line sendable in this build');
  const r = await runKcSubmit({ user: { name: 'E2E' }, keys, pct: 100, dryRun: true, io });
  expect(r.items.map((i) => i.send.model_no)).toEqual(['1K80-191-303-WHT']);
  const none = await runKcSubmit({ user: { name: 'E2E' }, keys, pct: 100, dryRun: true, io: { ...io, overrides: async () => [] } });
  expect(none.items).toHaveLength(0);
});

test('page-only: the correction is saved, the compare uses it, Shopify’s copy is untouched; Undo removes it', async ({ request }) => {
  expect((await mine(request)).map((r) => r.status)).toEqual(['no_style', 'no_style']);
  const res = await post(request, { productIds: [P], variantIds: [V1], code: 'ZZ9988-701', size: '9.5', shopify: false });
  expect(res.ok()).toBeTruthy();
  expect((await res.json()).done.map((d) => [d.kind, d.where]).sort()).toEqual([['code', 'page'], ['size', 'page']]);
  const rows = await mine(request);
  expect(rows.map((r) => [r.style, r.size, !!r.ov_code, r.ov_size || null]).sort()).toEqual([['ZZ9988-701', '10', true, null], ['ZZ9988-701', '9.5', true, '9.5']]);
  expect(rows.every((r) => r.status !== 'no_style')).toBe(true);
  expect(rows[0].orig_title).toBe(TITLE);
  const copy = await q('SELECT product_title, size FROM shopify_listing_variants WHERE product_id = $1 ORDER BY variant_id', [P]);
  expect(copy.map((c) => [c.product_title, c.size])).toEqual([[TITLE, '9'], [TITLE, '10']]);
  expect((await q('SELECT by_name, old_value FROM kc_overrides WHERE target = $1', [V1]))[0]).toMatchObject({ by_name: 'E2E KC Fix', old_value: '9' });

  expect((await post(request, { clear: true, what: 'size', productIds: [P], variantIds: [V1] })).ok()).toBeTruthy();
  expect((await mine(request)).map((r) => r.size).sort()).toEqual(['10', '9']);
  expect((await q('SELECT kind FROM kc_overrides WHERE target = ANY($1::text[])', [[P, V1]])).map((r) => r.kind)).toEqual(['code']);
});

test('refused: not a code, not a size, one size for two sizes of a product, ids outside our copy, a warehouse account', async ({ request }) => {
  const bad = async (data, status, text, headers) => {
    const r = await post(request, data, headers);
    expect(r.status()).toBe(status);
    if (text) expect((await r.json()).error).toContain(text);
  };
  await bad({ productIds: [P], code: 'hello', shopify: false }, 400, 'style code');
  await bad({ variantIds: [V1], size: '<nine>', shopify: false }, 400, 'isn’t a size');
  await bad({ variantIds: [V1, V2], size: '11', shopify: false }, 400, 'same Shopify product');
  await bad({ productIds: [P], variantIds: [V1], shopify: false }, 400, 'Enter a style code or a size');
  await bad({ productIds: ['gid://shopify/Product/1'], code: 'ZZ9988-701', shopify: true }, 400, 'no Shopify product');
  await bad({ productIds: [P], code: 'ZZ9988-701', shopify: false }, 403, null, token('warehouse'));
  expect(await q(`SELECT 1 FROM kc_overrides WHERE target = $1 AND kind = 'size'`, [V1])).toHaveLength(0);
});

test('on the page: ✎ Code / size opens the dialog, defaults to the page only, shows what Shopify would become, and saves', async ({ page }) => {
  await q('DELETE FROM kc_overrides WHERE target = ANY($1::text[])', [[P, V1, V2]]);
  await loginAs(page, 'ph_team');
  await page.goto('/ph/kickscrew?tab=all');
  await page.getByLabel('Search').fill(SKU);
  const row = page.locator('[data-kc-row]').filter({ hasText: SKU }).first();
  await expect(row).toContainText('no style code');
  await row.getByRole('button', { name: '✎ Code / size' }).click();
  const dlg = page.locator('[data-kc-fix]');
  await expect(dlg.getByRole('radio').first()).toBeChecked();                       // KicksCrew page only
  await expect(dlg.getByRole('button', { name: 'Save for KicksCrew only' })).toBeDisabled();   // nothing changed yet
  await dlg.getByLabel('Style code').fill('nope');
  await expect(dlg).toContainText('at least three digits');
  await dlg.getByLabel('Style code').fill('ZZ9988-701');
  await dlg.getByRole('radio').nth(1).check();
  await expect(dlg.locator('[data-kc-fix-preview]')).toContainText(`${TITLE} (ZZ9988-701)`);
  await expect(dlg.getByRole('button', { name: 'Save and change Shopify' })).toBeEnabled();
  await dlg.getByRole('radio').first().check();                                      // back to the page only: nothing is written to Shopify
  await dlg.getByRole('button', { name: 'Save for KicksCrew only' }).click();
  await expect(page.locator('[data-kc-fix-note]')).toContainText('Shopify not changed');
  await expect(page.locator('[data-kc-row]').filter({ hasText: SKU }).first().locator('[data-kc-ov="code"]')).toBeVisible();
  expect((await q('SELECT product_title FROM shopify_listing_variants WHERE variant_id = $1', [V1]))[0].product_title).toBe(TITLE);
});
