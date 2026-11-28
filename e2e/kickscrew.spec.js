// KicksCrew ↔ Shopify (docs/context/kickscrew.md): the compare rules, the read, what a send
// does, and who may do what. Nothing here can reach the live seller account: the runner AND
// the test server both have a blank CREWSUPPLY_API_KEY (playwright.config.js), and every send
// in this file goes to a fake. Tests marked [QA R1-n / V1-n] pin a Codex QA finding from run
// 2026-11-29-kickscrew.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { kcCompare, kcSubmitPlan, kcCatalogWanted, kcListingRow, kcStyleKey, kcSizeKey, kcTitleCodes } from '../src/lib/kicksCrew.js';
import { kcWorkerEnabled } from '../api/_lib/kickscrew-worker.js';
import { kcListAllListings, kcConfigured, kcSendEnabled, kcBatchUpdate } from '../api/_lib/kickscrew.js';
import { runKcSync, readKcSync } from '../api/_lib/kickscrew-sync.js';
import { runKcSubmit, isKcRefusal } from '../api/_lib/kickscrew-submit.js';
import { replaceKcListings, startKcSubmission, finishKcSubmission, setSetting } from '../api/_lib/db.js';
import pg from 'pg';
import crypto from 'node:crypto';

loadEnv();
const tok = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });
const now = () => new Date().toISOString();

const sv = (style, size, qty, price = '120.00', extra = {}) => ({ variant_id: `${style}-${size}`, product_id: `p-${style}`, product_title: `Shoe ${style}`, status: 'ACTIVE', sku: `S${style}${size}`, size, price, qty, style, ...extra });
const kl = (id, model, us, qty, price = 100, extra = {}) => kcListingRow({ id, model_no: model, size: us, size_system: 'US', size_values: [{ size: us, size_system: 'US' }], qty, price, is_lowest: true, ...extra });
const ct = (model, sizes, extra = {}) => ({ style_key: kcStyleKey(model), model_no: model, found: true, sizes: sizes.map((us) => ({ us })), checked_at: now(), ...extra });
const statusOf = (rows) => (style, size) => rows.find((r) => r.style === style && r.size === size)?.status;

test('matching: style codes ignore punctuation, a women’s `7.5W` meets KicksCrew’s bare `7.5`, UK listings match on their US size', () => {
  expect(kcStyleKey('dd1391 100')).toBe(kcStyleKey('DD1391-100'));
  expect(kcSizeKey('7.5W')).toBe('7.5W');             // the letter is part of the size…
  expect(kcSizeKey('5Y')).toBe('5Y');
  const uk = kcListingRow({ id: 1, model_no: 'IF6562', size: '6.5', size_system: 'UK', size_values: [{ size: '8', size_system: 'US' }, { size: '6.5', size_system: 'UK' }], qty: 2, price: 48 });
  expect(uk).toMatchObject({ us_size: '8', size: '6.5', size_system: 'UK', style_key: 'IF6562' });
  const { rows } = kcCompare({ shopify: [sv('IF6562', '8', 2), sv('DZ5200-100', '7.5W', 1)], listings: [uk, kl('2', 'DZ5200 100', '7.5', 1)] });
  expect(rows.map((r) => r.status)).toEqual(['synced', 'synced']);
});

test('one status per size: oversell, only on KicksCrew, not listed, fewer, catalogue gaps, synced', () => {
  const shopify = [
    sv('AAA-001', '9', 1), sv('AAA-001', '10', 0), sv('AAA-001', '11', 3), sv('AAA-001', '12', 2),
    sv('BBB-002', '8', 2),                     // not in their catalogue
    sv('CCC-003', '8', 2), sv('CCC-003', '14', 1),   // in the catalogue; size 14 is not
    sv('DDD-004', '9', 1),                     // catalogue never asked
    sv('', '9', 1, '99.00', { variant_id: 'nostyle', product_id: 'p-nostyle', product_title: 'No code shoe' }),
    sv('EEE-005', '9', 5, '80.00', { status: 'DRAFT' }),   // a draft sells nothing
    sv('FFF-006', '9', 0),                     // nothing in stock, not listed → not a line
  ];
  const listings = [
    kl('1', 'AAA-001', '9', 1), kl('2', 'AAA-001', '10', 2), kl('3', 'AAA-001', '11', 1),
    kl('4', 'ZZZ-999', '9', 4),                // we do not have this at all
    kl('5', 'EEE-005', '9', 1),
  ];
  const catalog = [ct('AAA-001', ['9', '10', '11', '12']), { style_key: 'BBB002', found: false, sizes: [], checked_at: now() }, ct('CCC-003', ['8', '9'])];
  const { rows, summary } = kcCompare({ shopify, listings, catalog });
  const st = statusOf(rows);
  expect(st('AAA-001', '9')).toBe('synced');
  expect(st('AAA-001', '10')).toBe('oversell');            // KicksCrew 2, Shopify 0
  expect(st('AAA-001', '11')).toBe('under');               // KicksCrew 1, Shopify 3
  expect(st('AAA-001', '12')).toBe('not_listed');          // the catalogue confirms size 12
  expect(st('BBB-002', '8')).toBe('not_in_catalog');
  expect(st('CCC-003', '8')).toBe('not_listed');
  expect(st('CCC-003', '14')).toBe('size_not_in_catalog');
  expect(st('DDD-004', '9')).toBe('unchecked');
  expect(st('ZZZ-999', '9')).toBe('only_kc');
  expect(st('EEE-005', '9')).toBe('oversell');             // a draft Shopify product has 0 to sell
  expect(rows.find((r) => r.status === 'no_style')?.title).toBe('No code shoe');
  expect(rows.some((r) => r.style === 'FFF-006')).toBe(false);
  expect(summary).toMatchObject({ oversell: 2, only_kc: 1, not_listed: 2, under: 1, synced: 1, not_in_catalog: 1, size_not_in_catalog: 1, unchecked: 1, no_style: 1 });
  expect(summary.oversell_units).toBe(2 + 1 + 4);
  expect(rows[0].status).toBe('oversell');                 // worst first
  // The catalogue is asked about what the compare cannot place, and about EVERY model we
  // list that it has not answered for (its gender and name are needed): EEE-005, ZZZ-999.
  expect(kcCatalogWanted({ shopify, listings, catalog }).map((w) => w.style_key).sort()).toEqual(['DDD004', 'EEE005', 'ZZZ999']);
});

test('[QA R1-7] “Not on KicksCrew” needs the catalogue’s word on THAT size — a listing in another size is not enough', () => {
  const noCat = kcCompare({ shopify: [sv('AAA-001', '9', 1), sv('AAA-001', '16', 1)], listings: [kl('1', 'AAA-001', '9', 1)] });
  expect(statusOf(noCat.rows)('AAA-001', '16')).toBe('unchecked');
  expect(kcSubmitPlan(noCat.rows, ['AAA001|16']).items).toHaveLength(0);
  const withCat = kcCompare({ shopify: [sv('AAA-001', '9', 1), sv('AAA-001', '16', 1)], listings: [kl('1', 'AAA-001', '9', 1)], catalog: [ct('AAA-001', ['9', '10'])] });
  expect(statusOf(withCat.rows)('AAA-001', '16')).toBe('size_not_in_catalog');
});

test('[QA R1-6 / V1-6] kids’ sizes: 12.5C ↔ bare 12.5 pair; 5C never pairs with 5Y; a UK listing with no US size matches nothing', () => {
  const a = kcCompare({
    shopify: [sv('KID-001', '12.5', 3), sv('KID-002', '5Y', 1), sv('KID-002', '5', 1)],
    listings: [kl('1', 'KID-001', '12.5C', 3), kl('2', 'KID-002', '5Y', 1)],
    catalog: [ct('KID-002', ['5', '5Y'])],
  });
  expect(a.rows.find((r) => r.style === 'KID-001')).toMatchObject({ status: 'synced', kc_qty: 3 });
  expect(statusOf(a.rows)('KID-002', '5Y')).toBe('synced');
  expect(statusOf(a.rows)('KID-002', '5')).toBe('not_listed');      // never steals 5Y's listing
  // Two different kids' letters are two different shoes: the alarm stays.
  const b = kcCompare({ shopify: [sv('KID-003', '5Y', 1)], listings: [kl('1', 'KID-003', '5C', 1)] });
  expect(b.rows.map((r) => r.status).sort()).toEqual(['only_kc', 'unchecked']);
  expect(b.summary.oversell_units).toBe(1);
  // UK 8 with no US conversion must not be read as US 8.
  const uk = kcListingRow({ id: 9, model_no: 'UKX-001', size: '8', size_system: 'UK', size_values: [{ size: '8', size_system: 'UK' }], qty: 2, price: 50 });
  expect(uk.us_size).toBeNull();
  const c = kcCompare({ shopify: [sv('UKX-001', '8', 2)], listings: [uk] });
  expect(c.rows.find((r) => r.status === 'only_kc')).toMatchObject({ kc_qty: 2, no_us_size: true });
  expect(c.rows.some((r) => r.status === 'synced')).toBe(false);
  // [QA R2-4 / V2-6] a bare `5` with BOTH 5C and 5Y listed is ambiguous: nothing pairs, in either order.
  for (const order of [['5C', '5Y'], ['5Y', '5C']]) {
    const e = kcCompare({ shopify: [sv('KID-005', '5', 4)], listings: order.map((z, i) => kl(String(i), 'KID-005', z, z === '5C' ? 1 : 4)) });
    expect(e.summary).toMatchObject({ only_kc: 2, synced: 0, oversell: 0, oversell_units: 5 });
  }
  // Shopify has `5` AND `5C`; KicksCrew lists and carries only `5C`: the bare 5 must not aim at 5C.
  const f = kcCompare({ shopify: [sv('KID-006', '5', 1), sv('KID-006', '5C', 1)], listings: [kl('1', 'KID-006', '5C', 1)], catalog: [ct('KID-006', ['5C'])] });
  expect(statusOf(f.rows)('KID-006', '5C')).toBe('synced');
  expect(f.rows.find((r) => r.size === '5')).toMatchObject({ status: 'size_not_in_catalog', send_size: null, can_send: false });
  // Same, nothing listed yet: only the exact `5C` line may target `5C`.
  const g = kcCompare({ shopify: [sv('KID-007', '5', 1), sv('KID-007', '5C', 1)], listings: [], catalog: [ct('KID-007', ['5C'])] });
  expect(g.rows.filter((r) => r.can_send).map((r) => r.size)).toEqual(['5C']);
  // [QA R3-6 / V3-6] Shopify `5C` and `5Y`, catalogue only a bare `5`: neither may claim it,
  // alone or together, in either order.
  for (const shopify of [[sv('KID-008', '5C', 1), sv('KID-008', '5Y', 7)], [sv('KID-008', '5Y', 7), sv('KID-008', '5C', 1)]]) {
    const h = kcCompare({ shopify, listings: [], catalog: [ct('KID-008', ['5'])] });
    expect(h.rows.map((r) => r.status)).toEqual(['size_not_in_catalog', 'size_not_in_catalog']);
    for (const keys of [['KID008|5C'], ['KID008|5Y'], ['KID008|5C', 'KID008|5Y']]) expect(kcSubmitPlan(h.rows, keys).items).toHaveLength(0);
  }
  // And the plan itself never carries two lines to one KicksCrew size.
  const twin = [{ key: 'a', status: 'not_listed', send_size: '9', model_no: 'TWN-001', style: 'TWN-001', shop_qty: 1, shop_price: 100 }, { key: 'b', status: 'not_listed', send_size: '9', model_no: 'TWN 001', style: 'TWN-001', shop_qty: 2, shop_price: 100 }];
  const tp = kcSubmitPlan(twin, ['a', 'b']);
  expect(tp.items).toHaveLength(1); expect(tp.skipped[0].why).toMatch(/already goes to that KicksCrew size/);
  // The catalogue's `12.5C` accepts Shopify's bare `12.5`, and that is the size that is sent.
  const d = kcCompare({ shopify: [sv('KID-004', '12.5', 1)], listings: [], catalog: [ct('KID-004', ['12C', '12.5C', '13C'])] });
  expect(d.rows[0]).toMatchObject({ status: 'not_listed', send_size: '12.5C' });
  expect(kcSubmitPlan(d.rows, ['KID004|12.5']).items[0].send.size).toBe('12.5C');
});

test('a Shopify title with no readable style code is matched on a model number KicksCrew already holds', () => {
  const noCode = (title, size, qty) => sv('', size, qty, '90.00', { variant_id: `${title}-${size}`, product_id: title, product_title: title });
  const { summary, rows } = kcCompare({
    shopify: [noCode('Converse Chuck 70 Low Polka Dot (157248C)', '11', 2), noCode('adidas Adios Pro 4 White Pulse Teal JR1267', '13', 2),
      noCode('Bapesta #1 M2 Black (1L80191301 BLK)', '8', 1), noCode('adidas Samba OG Clay Shadow Olive', '7', 1), noCode('Air Max 90 size 2024 edition', '9', 1)],
    listings: [kl('1', '157248C', '11', 2), kl('2', 'JR1267', '13', 2), kl('3', '1L80191301 BLK', '8', 1), kl('4', '2024', '9', 1)],
  });
  expect(summary).toMatchObject({ synced: 3, no_style: 2, only_kc: 1 });   // "2024" is too short to trust
  expect(rows.find((r) => r.status === 'no_style' && /Samba/.test(r.title))).toBeTruthy();
});

test('a year suffix in the title’s brackets — “(924453-405-24)” — still matches the listing filed under 924453-405', () => {
  const v = sv('924453-405', '11', 1, '200.00', { product_title: "Nike Air VaporMax Plus 'Midnight Navy' 2024 (924453-405-24)" });
  const { rows, summary } = kcCompare({ shopify: [v], listings: [kl('1', '924453-405', '11', 1)] });
  expect(summary).toMatchObject({ synced: 1, only_kc: 0 });
  expect(rows[0].style).toBe('924453-405');
});

test('[QA R5-1 / V5-1] an annotation in brackets — “(2E Wide)” — is not a style code and never joins two shoes', () => {
  const grey = sv('M990GL6', '9', 0, '185.00', { variant_id: 'grey', product_id: 'pg', product_title: 'New Balance 990v6 Grey (M990GL6) (2E Wide)' });
  const black = sv('M990BK6', '9', 1, '185.00', { variant_id: 'black', product_id: 'pb', product_title: 'New Balance 990v6 Black (M990BK6) (2E Wide)' });
  for (const shopify of [[grey, black], [black, grey]]) {
    const { rows, summary } = kcCompare({ shopify, listings: [kl('1', 'M990GL6', '9', 1)], catalog: [ct('M990BK6', ['9'])] });
    expect(summary).toMatchObject({ oversell: 1, oversell_units: 1, synced: 0 });           // no Grey pair to ship
    expect(rows.find((r) => r.style === 'M990GL6')).toMatchObject({ status: 'oversell', shop_qty: 0, kc_qty: 1 });
    expect(rows.find((r) => r.style === 'M990BK6')).toMatchObject({ status: 'not_listed', shop_qty: 1 });
  }
  expect(kcTitleCodes('Shoe (M990GL6) (2E Wide) (GS) (Women\'s) (2024)')).toEqual(['M990GL6']);
});

test('[QA R5-2 / V5-2] two codes joined by a slash are one shoe — with long dashes, or without brackets', () => {
  for (const title of ['Jordan Tatum 4 (HQ4613–101 / HQ4614–101)', 'Jordan Tatum 4 HQ4613-101 / HQ4614-101', 'Jordan Tatum 4 (HQ4613-101 / HQ4614-101)']) {
    const empty = sv('HQ4613-101', '9', 0, '150.00', { variant_id: 'e', product_id: 'pe', product_title: title });
    const stocked = sv('HQ4613-101', '9', 1, '150.00', { variant_id: 's', product_id: 'ps', product_title: 'Jordan Tatum 4 (HQ4613-101)' });
    for (const shopify of [[empty, stocked], [stocked, empty]]) {
      const { rows } = kcCompare({ shopify, listings: [kl('1', 'HQ4614-101', '9', 1)], catalog: [ct('HQ4613-101', ['9']), ct('HQ4614-101', ['9'])] });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'synced', shop_qty: 1, kc_qty: 1 });
      expect(kcSubmitPlan(rows, rows.map((r) => r.key)).items).toHaveLength(0);
    }
  }
});

test('[QA R6-1 / V6-1] “(DD1391 100)” and “(DD1391 103)”: our parser stores the shared stem DD1391 — two colourways stay two shoes', () => {
  const panda = sv('DD1391', '9', 0, '120.00', { variant_id: 'panda', product_id: 'pp', product_title: 'Nike Dunk Low Retro White Black (DD1391 100)' });
  const fog = sv('DD1391', '9', 1, '120.00', { variant_id: 'fog', product_id: 'pf', product_title: 'Nike Dunk Low Retro Grey Fog (DD1391 103)' });
  for (const shopify of [[panda, fog], [fog, panda]]) {
    const listed = kcCompare({ shopify, listings: [kl('1', 'DD1391-100', '9', 1)], catalog: [ct('DD1391-100', ['9']), ct('DD1391-103', ['9'])] });
    expect(listed.summary).toMatchObject({ oversell: 1, oversell_units: 1, synced: 0 });      // no Panda to ship
    expect(listed.rows.find((r) => r.status === 'oversell')).toMatchObject({ shop_qty: 0, kc_qty: 1 });
    // Nothing listed: the preview offers the Grey Fog we have, under ITS code — never a Panda.
    const none = kcCompare({ shopify, listings: [], catalog: [ct('DD1391-100', ['9']), ct('DD1391-103', ['9'])] });
    const plan = kcSubmitPlan(none.rows, none.rows.map((r) => r.key));
    expect(plan.items.map((i) => i.send.model_no)).toEqual(['DD1391-103']);
  }
});

test('[QA V6-2 / R7-1 / V7-1 / V7-2] a men’s and a women’s code in one title: each listing is read on ITS model’s size scale', () => {
  const mTitle = 'Nike Dunk Low Retro White Black Panda (DD1391-100 / DD1503-101)';
  const wTitle = "Nike Dunk Low White Black Panda (DD1503-101) (Women's)";
  const mens = (size, qty) => sv('DD1391-100', size, qty, '120.00', { variant_id: `m${size}`, product_id: 'pm', product_title: mTitle });
  const womens = (size, qty) => sv('DD1503-101', size, qty, '120.00', { variant_id: `w${size}`, product_id: 'pw', product_title: wTitle });
  // KicksCrew's catalogue says which scale each model is on.
  const catalog = [ct('DD1391-100', ['9', '9.5'], { gender: 'mens' }), ct('DD1503-101', ['9'], { gender: 'womens' })];
  const both = (shopify, listings) => [shopify, [...shopify].reverse()].map((sh) => kcCompare({ shopify: sh, listings, catalog }));
  // A MEN'S listing at 9; we hold only the women's 9W → the men's pair is exposed.
  for (const o of both([mens('9', 0), womens('9W', 1)], [kl('1', 'DD1391-100', '9', 1)])) {
    expect(o.summary).toMatchObject({ oversell: 1, oversell_units: 1, synced: 0 });
    expect(o.rows.find((r) => r.size === '9')).toMatchObject({ status: 'oversell', shop_qty: 0, kc_qty: 1 });
  }
  // The same with NO men's size-9 variant on Shopify at all: the women's 9W still cannot cover it.
  for (const o of both([mens('9.5', 0), womens('9W', 1)], [kl('1', 'DD1391-100', '9', 1)])) {
    expect(o.summary).toMatchObject({ only_kc: 1, synced: 0, oversell_units: 1 });
  }
  // A WOMEN'S listing written as a bare `9` (KicksCrew never writes the W); we hold only a
  // men's 9 → the women's pair is exposed, and the men's 9 is not "synced".
  for (const o of both([mens('9', 1), womens('9W', 0)], [kl('1', 'DD1503-101', '9', 1)])) {
    expect(o.summary).toMatchObject({ oversell: 1, oversell_units: 1, synced: 0 });
    expect(o.rows.find((r) => r.size === '9W')).toMatchObject({ status: 'oversell', shop_qty: 0, kc_qty: 1 });
    expect(o.rows.find((r) => r.size === '9').status).not.toBe('synced');
  }
  // …and when we DO hold the women's pair, that is a match.
  for (const o of both([mens('9', 0), womens('9W', 1)], [kl('1', 'DD1503-101', '9', 1)])) expect(o.summary).toMatchObject({ synced: 1, oversell: 0, only_kc: 0 });
  // Preview: only the women's 9W is in stock and nothing is listed → the WOMEN'S model, size 9.
  for (const o of both([mens('9', 0), womens('9W', 1)], [])) {
    const plan = kcSubmitPlan(o.rows, o.rows.map((r) => r.key));
    expect(plan.items.map((i) => `${i.send.model_no} ${i.send.size} x${i.send.qty}`)).toEqual(['DD1503-101 9 x1']);
  }
  // The ordinary women's shoe: Shopify `7.5W`, KicksCrew `7.5` — matched once the catalogue
  // says it is a women's model, and (single code, no answer yet) by the unique fallback before that.
  const wShoes = [sv('DZ5200-100', '7.5W', 1), sv('DZ5200-100', '8W', 2)]; const wList = [kl('1', 'DZ5200-100', '7.5', 1), kl('2', 'DZ5200-100', '8', 2)];
  // For a shoe with ONE code the plain match stands whatever KicksCrew's gender label says —
  // on real data it files some women's shoes as "mens", and some women's shoes carry bare sizes.
  for (const gender of ['womens', 'mens', undefined]) {
    const cat = gender ? [ct('DZ5200-100', ['7.5', '8'], { gender })] : [];
    expect(kcCompare({ shopify: wShoes, listings: wList, catalog: cat }).summary).toMatchObject({ synced: 2, only_kc: 0 });
  }
  const bare = kcCompare({ shopify: [sv('AR3565-101', '13', 1)], listings: [kl('1', 'AR3565-101', '13', 1)], catalog: [ct('AR3565-101', ['13'], { gender: 'womens' })] });
  expect(bare.summary).toMatchObject({ synced: 1, only_kc: 0 });
});

test('[QA R5-3] the same US size written `9.0` and `9` is one size; `5C` and `5Y` are still two', () => {
  expect(kcSizeKey('9.0')).toBe('9'); expect(kcSizeKey('09')).toBe('9'); expect(kcSizeKey('9.50')).toBe('9.5'); expect(kcSizeKey('7.50W')).toBe('7.5W');
  expect(kcSizeKey('5C')).not.toBe(kcSizeKey('5Y')); expect(kcSizeKey('12.0C')).toBe('12C');
  for (const [shopSize, kcSize] of [['9.0', '9'], ['9', '9.0']]) {
    const { rows, summary } = kcCompare({ shopify: [sv('DD1391-100', shopSize, 1)], listings: [kl('1', 'DD1391-100', kcSize, 1)], catalog: [ct('DD1391-100', ['9'])] });
    expect(summary).toMatchObject({ synced: 1, only_kc: 0, oversell_units: 0 }); expect(rows).toHaveLength(1);
  }
});

test('[QA R1-5] our `style` column can be an internal SKU — the title’s real model still matches', () => {
  const v = sv('BIN0009', '13', 2, '90.00', { product_title: 'adidas Adios Pro 4 White Pulse Teal JR1267' });
  const { rows, summary } = kcCompare({ shopify: [v], listings: [kl('1', 'JR1267', '13', 2)] });
  expect(summary).toMatchObject({ synced: 1, only_kc: 0 });
  expect(rows[0]).toMatchObject({ style: 'JR1267', status: 'synced' });
});

test('[QA R4-1 / V4-1] a code-less Shopify title that LOOKS like a listing is “Matched by name — check”: never Synced, never sendable', () => {
  const noCode = (pid, title, size, qty) => sv('', size, qty, '90.00', { variant_id: `${pid}-${size}`, product_id: pid, product_title: title });
  const named = (model, title) => ({ ...ct(model, ['5', '6', '7', '9', '13']), title });
  const catalog = [
    named('DX2931-600', "(WMNS) Nike Waffle Debut Vintage Shoes 'Adobe Sail'"),
    named('HQ4614-101', "Air Jordan Tatum 4 'White Black University Red'"),
    named('DH4756-001', "Nike Air Max 96 2 'Batman'"),
  ];
  const { rows, summary } = kcCompare({
    shopify: [
      noCode('p1', "Nike Waffle Debut Vintage Adobe Sail Coconut Milk Gum Med Brown (Women's)", '6W', 3),
      noCode('p1', "Nike Waffle Debut Vintage Adobe Sail Coconut Milk Gum Med Brown (Women's)", '5W', 1),
      noCode('p1', "Nike Waffle Debut Vintage Adobe Sail Coconut Milk Gum Med Brown (Women's)", '7W', 2),   // not on KicksCrew
      noCode('p2', 'Nike Air Max 96 II Batman', '13', 1),
      noCode('p3', 'Nike Air Max 96 II Batman', '9', 1),          // same name, but it has no size 13
      noCode('p4', 'Nike Kobe 8 Protro TB Orange', '9', 1),
    ],
    listings: [kl('1', 'DX2931-600', '6', 3), kl('2', 'DX2931-600', '5', 1), kl('3', 'DH4756-001', '13', 1), kl('4', 'HQ4614-101', '5', 1)],
    catalog,
  });
  const row = (style, size) => rows.find((r) => r.style === style && r.size_key === size);
  // The pairing is shown with both quantities — but as its own status, with the KicksCrew
  // pairs counted as UNCONFIRMED exposure. A name cannot prove two shoes are the same.
  expect(row('DX2931-600', '6W')).toMatchObject({ status: 'name_match', shop_qty: 3, kc_qty: 3, matched_by: 'name', unconfirmed: 3 });
  expect(row('DX2931-600', '5W').status).toBe('name_match');
  expect(row('DH4756-001', '13')).toMatchObject({ status: 'name_match', matched_by: 'name' });
  expect(row('HQ4614-101', '5').status).toBe('only_kc');          // nothing on Shopify is called that
  expect(summary).toMatchObject({ synced: 0, name_match: 3, unconfirmed_units: 5, by_name: 4 });
  // The product's OTHER size stays code-less: not "not listed", never sendable.
  expect(row('DX2931-600', '7W')).toMatchObject({ status: 'no_style', matched_by: 'name', can_send: false });
  expect(kcSubmitPlan(rows, ['DX2931600|7W']).items).toHaveLength(0);
  // The High / Low case: every other word agrees, the shoe is different. It is NOT cleared —
  // it stays on the Oversell check as an unconfirmed pair until a human looks.
  for (const [kcName, shopName] of [['Nike Dunk High Retro White Black', 'Nike Dunk Low Retro White Black'], ['Nike Dunk Low Panda', 'Nike Dunk High Panda']]) {
    const hl = kcCompare({ shopify: [noCode('hl', shopName, '9', 1)], listings: [kl('1', 'DNK-00001', '9', 1)], catalog: [{ ...ct('DNK-00001', ['9']), title: kcName }] });
    expect(hl.summary).toMatchObject({ synced: 0, name_match: 1, unconfirmed_units: 1 });
    expect(hl.rows[0]).toMatchObject({ status: 'name_match', kc_qty: 1 });
  }
  expect(kcCatalogWanted({ shopify: [], listings: [kl('9', 'ZZ1234-001', '9', 1)], catalog: [] })).toEqual([{ style_key: 'ZZ1234001', model_no: 'ZZ1234-001' }]);
});

test('[QA R1-4 / V1-4] a different colourway is never a name match, and a tie pairs nothing — the oversell alarm stays', () => {
  const noCode = (pid, title, size, qty) => sv('', size, qty, '90.00', { variant_id: `${pid}-${size}`, product_id: pid, product_title: title });
  // KicksCrew: Triple Red size 9. Shopify: only Triple Black, sizes 9 and 10.
  const a = kcCompare({
    shopify: [noCode('blk', 'Nike Air Max 90 Triple Black', '9', 1), noCode('blk', 'Nike Air Max 90 Triple Black', '10', 1)],
    listings: [kl('1', 'RED-90001', '9', 1)],
    catalog: [{ ...ct('RED-90001', ['9', '10']), title: "Nike Air Max 90 'Triple Red'" }],
  });
  expect(a.summary).toMatchObject({ only_kc: 1, synced: 0, not_listed: 0, no_style: 2, oversell_units: 1 });
  expect(kcSubmitPlan(a.rows, a.rows.map((r) => r.key)).items).toHaveLength(0);
  // [QA R2-9 / V2-8] sharing ONE colour word is not agreement: Black Red is not Black White.
  for (const [kcName, shopName] of [["Nike Air Max 90 'Black Red'", 'Nike Air Max 90 Black White'], ["Nike Dunk Low 'White Red'", 'Nike Dunk Low White Blue']]) {
    const m = kcCompare({ shopify: [noCode('x', shopName, '9', 1)], listings: [kl('1', 'MIX-00001', '9', 1)], catalog: [{ ...ct('MIX-00001', ['9']), title: kcName }] });
    expect(m.summary).toMatchObject({ only_kc: 1, synced: 0, oversell_units: 1 });
  }
  // …while one colour list sitting inside the other still pairs ("White Red" ⊂ "White Black Red").
  const sub = kcCompare({ shopify: [noCode('y', 'Jordan Tatum 4 White University Red', '9', 1)], listings: [kl('1', 'SUB-00001', '9', 1)], catalog: [{ ...ct('SUB-00001', ['9']), title: "Air Jordan Tatum 4 'White Black University Red'" }] });
  expect(sub.summary).toMatchObject({ name_match: 1, synced: 0, only_kc: 0 });
  // [QA R3-5 / V3-5] the numbers in a name are model numbers: 90 is not 95, Jordan 3 is not Jordan 4.
  for (const [kcName, shopName] of [['Nike Air Max 90 Black', 'Nike Air Max 95 Black'], ['Nike Air Jordan 3 Retro Black', 'Nike Air Jordan 4 Retro Black']]) {
    const m = kcCompare({ shopify: [noCode('n', shopName, '9', 1)], listings: [kl('1', 'NUM-00001', '9', 1)], catalog: [{ ...ct('NUM-00001', ['9']), title: kcName }] });
    expect(m.summary).toMatchObject({ only_kc: 1, synced: 0, oversell_units: 1 });
  }
  // A model tied between two products pairs with neither — and does not hand one of them to
  // a weaker model either (mutual best is judged over ALL eligible scores).
  const mb = kcCompare({
    shopify: [noCode('q1', 'Nike Zoom Fly Volt Runner', '9', 1), noCode('q2', 'Nike Zoom Fly Volt Runner', '9', 1)],
    listings: [kl('1', 'STR-00001', '9', 1), kl('2', 'WEA-00001', '9', 1)],
    catalog: [{ ...ct('STR-00001', ['9']), title: 'Nike Zoom Fly Volt Runner' }, { ...ct('WEA-00001', ['9']), title: 'Nike Zoom Fly Volt Trainer Runner' }],
  });
  expect(mb.summary).toMatchObject({ only_kc: 2, synced: 0, no_style: 2 });
  // Two models with the same name both claim one Shopify product: neither gets it, in any order.
  const tie = (order) => kcCompare({
    shopify: [noCode('one', 'Nike Dunk Low Retro', '9', 1)],
    listings: order.map((m, i) => kl(String(i), m, '9', 1)),
    catalog: [{ ...ct('TIE-00001', ['9']), title: 'Nike Dunk Low Retro' }, { ...ct('TIE-00002', ['9']), title: 'Nike Dunk Low Retro' }],
  }).summary;
  for (const s of [tie(['TIE-00001', 'TIE-00002']), tie(['TIE-00002', 'TIE-00001'])]) expect(s).toMatchObject({ only_kc: 2, synced: 0, no_style: 1 });
});

test('[QA R1-5 / V1-5] two codes in one Shopify title: each SIZE goes under the code KicksCrew lists it under', () => {
  const dual = (size, qty) => sv('HQ4613-101', size, qty, '150.00', { variant_id: `dual-${size}`, product_title: 'Jordan Tatum 4 White University Red (HQ4614-101 / HQ4613-101)' });
  const a = kcCompare({ shopify: [dual('5', 1), dual('5.5', 1), dual('7', 2)], listings: [kl('1', 'HQ4614-101', '5', 1), kl('2', 'HQ4614-101', '5.5', 1)], catalog: [ct('HQ4614-101', ['5', '5.5', '7'])] });
  expect(a.summary).toMatchObject({ synced: 2, only_kc: 0, not_listed: 1 });
  expect(a.rows.find((r) => r.status === 'not_listed')).toMatchObject({ size: '7', model_no: 'HQ4614-101' });   // a new size goes under their code
  // Listings split across the two codes by size: every size is found once, nothing is offered again.
  const b = kcCompare({ shopify: [dual('9', 1), dual('10', 1)], listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '10', 1)], catalog: [ct('HQ4614-101', ['9', '10']), ct('HQ4613-101', ['9', '10'])] });
  expect(b.summary).toMatchObject({ synced: 2, only_kc: 0, not_listed: 0 });
  expect(kcSubmitPlan(b.rows, b.rows.map((r) => r.key)).items).toHaveLength(0);
  // The SAME size listed under both codes: the exposure is the two added together.
  const c = kcCompare({ shopify: [dual('9', 1)], listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '9', 1)] });
  expect(c.rows).toHaveLength(1);
  expect(c.rows[0]).toMatchObject({ status: 'oversell', kc_qty: 2, shop_qty: 1, over_by: 1 });
  // [QA V2-7] a kids' size listed under the shoe's OTHER code pairs with the bare Shopify size…
  const two = (size, qty) => sv('AAA-001', size, qty, '90.00', { variant_id: `two-${size}`, product_title: 'Kids shoe (AAA-001 / BBB-002)' });
  const d = kcCompare({ shopify: [two('5', 1), two('9', 1)], listings: [kl('1', 'AAA-001', '9', 1), kl('2', 'BBB-002', '5C', 1)], catalog: [ct('AAA-001', ['5', '9']), ct('BBB-002', ['5C', '9'])] });
  expect(d.summary).toMatchObject({ synced: 2, only_kc: 0, not_listed: 0 });
  // …and a size only the other code's catalogue carries is sent under THAT code.
  const e = kcCompare({ shopify: [two('9', 1), two('10', 1)], listings: [kl('1', 'AAA-001', '9', 1)], catalog: [ct('AAA-001', ['9']), ct('BBB-002', ['9', '10'])] });
  expect(e.rows.find((r) => r.size === '10')).toMatchObject({ status: 'not_listed', model_no: 'BBB-002', send_size: '10' });
  // [QA R3-7 / V3-7] two Shopify records naming the same two codes in OPPOSITE order are one
  // shoe: one line per size, each listing counted once — whatever the row order.
  const rec = (pid, style, title, qty) => sv(style, '9', qty, '150.00', { variant_id: `${pid}-9`, product_id: pid, product_title: title });
  const recs = [rec('pa', 'HQ4613-101', 'Jordan Tatum 4 (HQ4614-101 / HQ4613-101)', 2), rec('pb', 'HQ4614-101', 'Jordan Tatum 4 (HQ4613-101 / HQ4614-101)', 0)];
  for (const shopify of [recs, [...recs].reverse()]) {
    const o = kcCompare({ shopify, listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '9', 1)] });
    expect(o.rows).toHaveLength(1);
    expect(o.rows[0]).toMatchObject({ status: 'synced', shop_qty: 2, kc_qty: 2 });
  }
  // [QA R4-2 / V4-3] one record names both codes, another only one of them: still ONE shoe.
  const mixed = [rec('pc', 'HQ4613-101', 'Jordan Tatum 4 (HQ4613-101 / HQ4614-101)', 0), rec('pd', 'HQ4614-101', 'Jordan Tatum 4 (HQ4614-101)', 2)];
  for (const shopify of [mixed, [...mixed].reverse()]) {
    const o = kcCompare({ shopify, listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '9', 1)] });
    expect(o.rows).toHaveLength(1);
    expect(o.rows[0]).toMatchObject({ status: 'synced', shop_qty: 2, kc_qty: 2, over_by: 0 });
    expect(o.rows[0].kc_ids.sort()).toEqual(['1', '2']);
  }
  // [QA R4-3] kids' sizes across the two codes: `5C` and `5Y` cannot both be the catalogue's bare `5`,
  // and one bare `5` cannot pick between a listed `5C` and a listed `5Y`.
  const kid = (pid, title, size, qty) => sv('', size, qty, '60.00', { variant_id: `${pid}-${size}`, product_id: pid, product_title: title });
  const twoKids = [kid('k1', 'Kids (KDA-001 / KDS-009)', '5C', 1), kid('k2', 'Kids (KDB-002 / KDS-009)', '5Y', 7)];
  for (const shopify of [twoKids, [...twoKids].reverse()]) {
    const o = kcCompare({ shopify, listings: [], catalog: [{ style_key: 'KDA001', found: false, sizes: [], checked_at: now() }, { style_key: 'KDB002', found: false, sizes: [], checked_at: now() }, ct('KDS-009', ['5'])] });
    expect(o.rows.every((r) => r.status === 'size_not_in_catalog' && !r.can_send)).toBe(true);
  }
  const oneBare = kcCompare({ shopify: [kid('k3', 'Kids (KDA-001 / KDB-002)', '5', 4)], listings: [kl('1', 'KDA-001', '5C', 1), kl('2', 'KDB-002', '5Y', 4)] });
  expect(oneBare.summary).toMatchObject({ only_kc: 2, synced: 0 });
  // [QA R3-8] with two codes' catalogues both able to take the size, the target is the same in any order.
  const amb = [sv('HQ4613-101', '5', 1, '90.00', { variant_id: 'm1', product_title: 'Shoe (HQ4614-101 / HQ4613-101)' }), sv('HQ4613-101', '5', 1, '90.00', { variant_id: 'm2', product_title: 'Shoe (HQ4615-101 / HQ4613-101)' })];
  const targets = [amb, [...amb].reverse()].map((shopify) => { const o = kcCompare({ shopify, listings: [], catalog: [ct('HQ4614-101', ['5']), ct('HQ4615-101', ['5'])] }); return o.rows.map((r) => `${r.model_no}/${r.send_size}`).join(); });
  expect(targets[0]).toBe(targets[1]);
  // [QA R3-9] one code answered "no", the other not asked yet → "not checked", not "not in their catalogue".
  const neg = { style_key: 'HQ4613101', found: false, sizes: [], checked_at: now() };
  expect(kcCompare({ shopify: [dual('5', 1)], listings: [], catalog: [neg] }).rows[0].status).toBe('unchecked');
  expect(kcCompare({ shopify: [dual('5', 1)], listings: [], catalog: [neg, { style_key: 'HQ4614101', found: false, sizes: [], checked_at: now() }] }).rows[0].status).toBe('not_in_catalog');
  // Nothing listed yet: the catalogue is asked about BOTH codes, and the one it knows is used.
  expect(kcCatalogWanted({ shopify: [dual('5', 1)], listings: [], catalog: [] }).map((w) => w.style_key).sort()).toEqual(['HQ4613101', 'HQ4614101']);
  const viaCat = kcCompare({ shopify: [dual('5', 1)], listings: [], catalog: [{ style_key: 'HQ4613101', found: false, sizes: [], checked_at: now() }, ct('HQ4614-101', ['5'])] });
  expect(viaCat.rows[0]).toMatchObject({ status: 'not_listed', model_no: 'HQ4614-101' });
});

test('[QA R1-8 / V1-7] the price is the SELLABLE stock’s — an archived variant never sets it, whatever the order', () => {
  const archived = sv('PRC-001', '9', 4, '50.00', { variant_id: 'old', status: 'ARCHIVED' });
  const live = sv('PRC-001', '9', 1, '140.00', { variant_id: 'new' });
  for (const shopify of [[archived, live], [live, archived]]) {
    const { rows } = kcCompare({ shopify, listings: [], catalog: [ct('PRC-001', ['9'])] });
    expect(rows[0]).toMatchObject({ shop_qty: 1, shop_price: 140, status: 'not_listed' });
    expect(kcSubmitPlan(rows, ['PRC001|9']).items[0].send).toMatchObject({ qty: 1, price: 140 });
  }
  // [QA R2-10 / V2-9] stock with no price is not sendable — a sold-out variant's price is not borrowed.
  for (const shopify of [[sv('PRC-003', '9', 1, '0.00', { variant_id: 'stocked' }), sv('PRC-003', '9', 0, '40.00', { variant_id: 'empty' })], [sv('PRC-003', '9', 0, '40.00', { variant_id: 'empty' }), sv('PRC-003', '9', 1, null, { variant_id: 'stocked' })]]) {
    const { rows } = kcCompare({ shopify, listings: [], catalog: [ct('PRC-003', ['9'])] });
    expect(rows[0]).toMatchObject({ shop_qty: 1, shop_price: null });
    const plan = kcSubmitPlan(rows, ['PRC003|9']);
    expect(plan.items).toHaveLength(0); expect(plan.skipped[0].why).toMatch(/no price/);
  }
  // Two sellable variants at different prices: the higher one (never undersell).
  const two = kcCompare({ shopify: [sv('PRC-002', '9', 1, '100.00', { variant_id: 'a' }), sv('PRC-002', '9', 1, '120.00', { variant_id: 'b' })], listings: [], catalog: [ct('PRC-002', ['9'])] });
  expect(two.rows[0]).toMatchObject({ shop_qty: 2, shop_price: 120 });
});

test('[QA R1-15] two variants of one code-less product and size are ONE line', () => {
  const v = (id, pid, qty) => sv('', '9', qty, '80.00', { variant_id: id, product_id: pid, product_title: 'Mystery shoe' });
  const { rows } = kcCompare({ shopify: [v('a', 'p1', 1), v('b', 'p1', 2), v('c', 'p2', 1)], listings: [] });
  expect(rows.map((r) => [r.status, r.shop_qty]).sort()).toEqual([['no_style', 1], ['no_style', 3]]);
});

test('a send plan: only “Not on KicksCrew” lines, at the Shopify quantity, whole dollars rounded up', () => {
  const { rows } = kcCompare({
    shopify: [sv('AAA-001', '9', 1), sv('AAA-001', '10W', 2, '119.20'), sv('BBB-002', '8', 2)],
    listings: [kl('1', 'AAA-001', '9', 1)],
    catalog: [ct('AAA-001', ['9', '10']), { style_key: 'BBB002', found: false, sizes: [], checked_at: now() }],
  });
  const plan = kcSubmitPlan(rows, ['AAA001|10W', 'AAA001|9', 'BBB002|8', 'GONE|1'], { pct: 100 });
  expect(plan.items).toHaveLength(1);
  expect(plan.items[0].send).toEqual({ model_no: 'AAA-001', size_system: 'US', size: '10', qty: 2, price: 120 });
  expect(plan.skipped.map((s) => s.key).sort()).toEqual(['AAA001|9', 'BBB002|8', 'GONE|1']);
  expect(kcSubmitPlan(rows, ['AAA001|10W'], { pct: 90 }).items[0].send.price).toBe(108);   // 107.28 → 108
});

// ── The read ────────────────────────────────────────────────────────────────────────────────
const raw = (id) => ({ id, model_no: 'AAA-001', size: '9', size_system: 'US', size_values: [{ size: '9', size_system: 'US' }], qty: 1, price: 100 });
const pages = (list) => async (n) => list[n] ?? { status: 200, json: { data: [], total: list[0].json.total } };

test('[QA R1-1 / V1-1] a read is only accepted when it is provably complete', async () => {
  // An empty first page that still claims 1,761 listings.
  await expect(kcListAllListings({ page: pages([{ status: 200, json: { data: [], total: 1761 } }]) })).rejects.toThrow(/0 of 1761/);
  // Two rows, then an empty page, total three.
  await expect(kcListAllListings({ pageSize: 2, page: pages([{ status: 200, json: { data: [raw(1), raw(2)], total: 3 } }, { status: 200, json: { data: [], total: 3 } }]) })).rejects.toThrow(/2 of 3/);
  // No total at all → cannot be proven.
  await expect(kcListAllListings({ page: pages([{ status: 200, json: { data: [raw(1)] } }]) })).rejects.toThrow(/no total/);
  // [QA R2-2 / V2-4] null / '' / false / [] are NOT zero: an empty page with any of them is refused.
  for (const total of [null, '', false, [], '0', 1.5, -1]) await expect(kcListAllListings({ page: pages([{ status: 200, json: { data: [], total } }]) })).rejects.toThrow(/no total/);
  // The total moves mid-read.
  await expect(kcListAllListings({ pageSize: 1, page: pages([{ status: 200, json: { data: [raw(1)], total: 2 } }, { status: 200, json: { data: [raw(2)], total: 5 } }]) })).rejects.toThrow(/changed mid-read/);
  // The same id twice does not count as two.
  await expect(kcListAllListings({ pageSize: 2, page: pages([{ status: 200, json: { data: [raw(1), raw(1)], total: 2 } }]) })).rejects.toThrow(/1 of 2/);
  // [QA R3-3 / V3-3] a row we cannot read in full would drop out of the compare and take its
  // alarm with it — one such row rejects the whole read.
  // ([QA R4-4 / V4-2] a punctuation-only model and a blank id are unreadable too.)
  for (const bad of [{ ...raw(1), qty: 'unknown' }, { ...raw(1), qty: 0 }, { ...raw(1), qty: 1.5 }, { ...raw(1), model_no: '' }, { ...raw(1), model_no: undefined }, { ...raw(1), id: null },
    { ...raw(1), model_no: '—' }, { ...raw(1), model_no: '-' }, { ...raw(1), id: '   ' }])
    await expect(kcListAllListings({ page: pages([{ status: 200, json: { data: [bad], total: 1 } }]) })).rejects.toThrow(/unreadable/);
  // Complete reads, including a genuinely empty account.
  expect((await kcListAllListings({ pageSize: 2, page: pages([{ status: 200, json: { data: [raw(1), raw(2)], total: 3 } }, { status: 200, json: { data: [raw(3)], total: 3 } }]) })).rows).toHaveLength(3);
  expect(await kcListAllListings({ page: pages([{ status: 200, json: { data: [], total: 0 } }]) })).toEqual({ rows: [], total: 0 });
});

test('the sync never replaces the stored copy on a failed or incomplete read', async () => {
  const KEY = 'kc_sync_e2e';
  let replaced = 0;
  const io = (list) => ({ configured: () => true, pace: 0, list, product: async () => null, replace: async (rows) => { replaced += 1; return { saved: rows.length, removed: 0 }; } });
  try {
    let s = await runKcSync({ by: 'e2e', key: KEY, io: io(async () => { throw new Error('KicksCrew listings: got 0 of 1761 — incomplete'); }) });
    expect(s).toMatchObject({ state: 'error' }); expect(replaced).toBe(0);
    s = await runKcSync({ by: 'e2e', key: KEY, io: io(async () => ({ rows: [kl('1', 'AAA-001', '9', 1)], total: 3 })) });
    expect(s.state).toBe('error'); expect(s.error).toMatch(/incomplete/); expect(replaced).toBe(0);
    s = await runKcSync({ by: 'e2e', key: KEY, io: io(async () => ({ rows: [], total: null })) });   // [QA R2-2] null is not "empty account"
    expect(s.state).toBe('error'); expect(replaced).toBe(0);
    s = await runKcSync({ by: 'e2e', key: KEY, io: io(async () => ({ rows: [kl('1', 'AAA-001', '9', 1)], total: 1 })) });
    expect(s).toMatchObject({ state: 'ok', lastOk: { listings: 1 } }); expect(replaced).toBe(1);
    expect((await readKcSync(KEY)).state).toBe('ok');
    // [QA V5-5] an older run that fails AFTER a newer one succeeded keeps the newer result on screen.
    let release; const gate = new Promise((ok) => { release = ok; });
    const slow = runKcSync({ by: 'old', key: KEY, io: io(async () => { await gate; throw new Error('timed out'); }) });
    await setSetting(KEY, JSON.stringify({ state: 'ok', lastOk: { at: '2026-11-29T12:00:00.000Z', by: 'newer', listings: 9 } }), 'e2e');
    release();
    expect(await slow).toMatchObject({ state: 'error', lastOk: { by: 'newer', listings: 9 } });
  } finally { await setSetting(KEY, '', 'e2e'); }
});

test('[QA R1-2 / R3-2 / R3-4 / R3-10] the stored copy: a listing is deleted only after TWO reads miss it, an older read never winds it back — in a throwaway schema that cannot fall through to the real table', async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `kc_e2e_${crypto.randomUUID().replace(/-/g, '')}`;
  const realIds = async () => (await pool.query("SELECT coalesce(md5(string_agg(id || ':' || qty || ':' || missed, ',' ORDER BY id)), '') AS h, count(*)::int AS n FROM public.kc_listings")).rows[0];
  const before = await realIds();
  // Live rows only — a row missed twice is a tombstone and is not a listing any more.
  const state = async () => Object.fromEntries((await pool.query(`SELECT id, qty, missed FROM ${schema}.kc_listings WHERE missed < 2 ORDER BY id`)).rows.map((r) => [r.id, `${r.qty}/${r.missed}`]));
  const at = (n) => new Date(Date.UTC(2026, 10, 29, 12, 0, 0) + n * 1000).toISOString();
  const A = kl('A', 'AAA-001', '9', 1); const B = kl('B', 'AAA-001', '10', 1); const C = kl('C', 'AAA-001', '11', 1);
  // A schema that does not exist: the replace FAILS. It must never land in public.kc_listings.
  await expect(replaceKcListings([A], 'x', { schema })).rejects.toThrow();
  await expect(replaceKcListings([A], 'x', { schema: 'bad;name' })).rejects.toThrow(/bad schema/);
  expect(await realIds()).toEqual(before);
  await pool.query(`CREATE SCHEMA ${schema}`);          // a collision throws here, before anything else runs
  try {
    await pool.query(`CREATE TABLE ${schema}.kc_listings (LIKE public.kc_listings INCLUDING ALL)`);
    await pool.query(`CREATE TABLE ${schema}.kc_reads (LIKE public.kc_reads INCLUDING ALL)`);
    await replaceKcListings([A, B], 'r1', { schema, readAt: at(1) });
    expect(await state()).toEqual({ A: '1/0', B: '1/0' });
    // [R3-2] KicksCrew's list changed between pages: the read saw A and C, and skipped B,
    // which was live the whole time. One miss does not delete it.
    let r = await replaceKcListings([A, C], 'r2', { schema, readAt: at(2) });
    expect(r.removed).toBe(0);
    expect(await state()).toEqual({ A: '1/0', B: '1/1', C: '1/0' });
    // The next read sees it again → back to zero.
    await replaceKcListings([A, B, C], 'r3', { schema, readAt: at(3) });
    expect(await state()).toEqual({ A: '1/0', B: '1/0', C: '1/0' });
    // Really gone = missed by two reads in a row.
    await replaceKcListings([A, C], 'r4', { schema, readAt: at(4) });
    r = await replaceKcListings([A, C], 'r5', { schema, readAt: at(5) });
    expect(r.removed).toBe(1);
    expect(await state()).toEqual({ A: '1/0', C: '1/0' });
    // [R3-4] an OLDER read finishing after a newer one: it cannot overwrite the newer rows,
    // and it cannot count a miss against a listing the newer read has just seen.
    await replaceKcListings([{ ...A, qty: 5 }, B, C], 'new', { schema, readAt: at(10) });
    await replaceKcListings([{ ...A, qty: 1 }], 'old', { schema, readAt: at(7) });
    expect(await state()).toEqual({ A: '5/0', B: '1/0', C: '1/0' });
    // [QA R4-5 / V4-4] reads published out of order — 31 misses B, then a DELAYED 30 that saw
    // B, then 32 misses B. The late older read must not undo the newer miss: B is deleted.
    await replaceKcListings([A, B, C], 'r30a', { schema, readAt: at(29) });
    await replaceKcListings([A, C], 'r31', { schema, readAt: at(31) });
    await replaceKcListings([A, B, C], 'r30', { schema, readAt: at(30) });
    expect((await state()).B).toBe('1/1');
    r = await replaceKcListings([A, C], 'r32', { schema, readAt: at(32) });
    expect(r.removed).toBe(1); expect((await state()).B).toBeUndefined();
    // [QA R5-4 / V5-4] …and a read from BEFORE those two misses, finishing only now, cannot bring B back.
    await replaceKcListings([A, B, C], 'r28-late', { schema, readAt: at(28) });
    expect((await state()).B).toBeUndefined();
    // A genuinely newer read that sees B again does restore it.
    await replaceKcListings([A, B, C], 'r33', { schema, readAt: at(33) });
    expect((await state()).B).toBe('1/0');
    // [QA R6-2] the answer must not depend on the ORDER reads finish in. Read 61 misses D,
    // read 62 SEES D, read 63 misses D: only one miss came after the last sighting, so D is
    // live — whether 62 lands in the middle or last. A further miss then removes it.
    const D = kl('D', 'DDD-004', '9', 1);
    for (const [n, order] of [[0, [61, 62, 63]], [1, [61, 63, 62]], [2, [63, 61, 62]], [3, [62, 63, 61]]]) {
      const base = 100 * (n + 1);
      await replaceKcListings([A, C, { ...D, id: `D${n}` }], `d${n}-0`, { schema, readAt: at(base) });
      for (const t of order) await replaceKcListings(t === 62 ? [A, C, { ...D, id: `D${n}` }] : [A, C], `d${n}-${t}`, { schema, readAt: at(base + t) });
      expect((await state())[`D${n}`]).toBe('1/1');
      await replaceKcListings([A, C], `d${n}-64`, { schema, readAt: at(base + 64) });
      expect((await state())[`D${n}`]).toBeUndefined();
    }
    // [V5-3] two misses count as two whichever is published first.
    await replaceKcListings([A, C, { ...D, id: 'E' }], 'e0', { schema, readAt: at(900) });
    await replaceKcListings([A, C], 'e2', { schema, readAt: at(902) }); await replaceKcListings([A, C], 'e1', { schema, readAt: at(901) });
    expect((await state()).E).toBeUndefined();
    // [QA R7-2 / V7-3] a listing SEEN FOR THE FIRST TIME by a slow read that lands after
    // newer reads already missed it: it is hidden all the same, in every order.
    for (const [n, order] of [[0, [1, 2, 3]], [1, [2, 1, 3]], [2, [2, 3, 1]]]) {
      const base = 1000 + 100 * n; const F = { ...D, id: `F${n}` };
      for (const t of order) await replaceKcListings(t === 1 ? [A, C, F] : [A, C], `f${n}-${t}`, { schema, readAt: at(base + t) });
      expect((await state())[`F${n}`]).toBeUndefined();
    }
    // [QA R7-3 / V7-4] a tombstone is swept 14 days after the listing was last seen — routine
    // reads in between do not keep it alive — and `removed` counts it once.
    const day = 86400;
    const G = { ...D, id: 'G' };
    await replaceKcListings([A, C, G], 'g0', { schema, readAt: at(1500) });
    await replaceKcListings([A, C], 'g1', { schema, readAt: at(1501) });
    expect((await replaceKcListings([A, C], 'g2', { schema, readAt: at(1502) })).removed).toBe(1);
    const tomb = async () => (await pool.query(`SELECT count(*)::int AS n FROM ${schema}.kc_listings WHERE id = 'G'`)).rows[0].n;
    for (let d = 1; d <= 13; d++) expect((await replaceKcListings([A, C], `gd${d}`, { schema, readAt: at(1502 + d * day) })).removed).toBe(0);
    expect(await tomb()).toBe(1);                                   // still a tombstone inside the window
    await replaceKcListings([A, C], 'gd15', { schema, readAt: at(1502 + 15 * day) });
    expect(await tomb()).toBe(0);                                   // physically gone
    // Two reads with the SAME start time: the second cannot overwrite the first's quantity.
    await replaceKcListings([{ ...A, qty: 2 }, C], 'eq1', { schema, readAt: at(2000000) });
    await replaceKcListings([{ ...A, qty: 1 }, C], 'eq2', { schema, readAt: at(2000000) });
    expect((await state()).A).toBe('2/0');
    // Two at once: serialised by the lock, no error, and the newer read's rows all stand.
    await Promise.all([replaceKcListings([{ ...A, qty: 3 }, B], 'p1', { schema, readAt: at(3000000) }), replaceKcListings([{ ...A, qty: 4 }, C], 'p2', { schema, readAt: at(3000001) })]);
    const end = await state();
    expect(end.A).toBe('4/0'); expect(end.C).toBe('1/0'); expect(end.B).toMatch(/^1\/[01]$/);
  } finally {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
  }
  expect(await realIds()).toEqual(before);               // the real table: same ids, quantities and miss counts
  await pool.end();
});

test('[QA R2-11] every sync run uses its own marker, even two started in the same millisecond', async () => {
  const KEY = 'kc_sync_e2e2'; const markers = [];
  const io = { configured: () => true, pace: 0, list: async () => ({ rows: [kl('1', 'AAA-001', '9', 1)], total: 1 }), product: async () => null, replace: async (rows, run) => { markers.push(run); return { saved: 1, removed: 0 }; } };
  try { await runKcSync({ by: 'e2e', key: KEY, io }); await runKcSync({ by: 'e2e', key: KEY, io }); }
  finally { await setSetting(KEY, '', 'e2e'); }
  expect(markers).toHaveLength(2);
  expect(markers[0].split('#')[1]).not.toBe(markers[1].split('#')[1]);
  expect(markers[0]).toMatch(/#[0-9a-f-]{36}$/);
});

// ── The send, against fakes ─────────────────────────────────────────────────────────────────
const admin = { uid: 'admin', name: 'Alex', role: 'admin' };
function fakeIo(over = {}) {
  const calls = { send: [], audit: [], finish: [], claims: 0, released: 0, resync: 0 };
  const shopify = over.shopify || [sv('AAA-001', '9', 1), sv('AAA-001', '10', 2, '119.20')];
  const io = {
    configured: () => true,
    shopify: async () => shopify, listings: async () => over.listings || [kl('1', 'AAA-001', '9', 1)], catalog: async () => over.catalog || [ct('AAA-001', ['9', '10'])],
    liveProduct: over.liveProduct || (async (id) => ({ variants: shopify.filter((v) => v.product_id === id).map((v) => ({ variantId: v.variant_id, productId: v.product_id, productTitle: v.product_title, status: v.status, sku: v.sku, size: v.size, price: v.price, qty: v.qty, style: v.style })) })),
    saveShopify: async () => 0,
    liveModel: over.liveModel || (async () => [kl('1', 'AAA-001', '9', 1)]),
    send: over.send || (async (items) => { calls.send.push(items); return { status: 200, ok: true, data: items.map((i) => ({ model_no: i.model_no, size: i.size })), errors: [] }; }),
    auditStart: over.auditStart || (async (row) => { calls.audit.push({ ...JSON.parse(JSON.stringify(row)), sendsSoFar: calls.send.length }); return calls.audit.length; }),
    auditFinish: async (id, result) => { calls.finish.push(JSON.parse(JSON.stringify(result))); },
    claim: over.claim || (async () => { calls.claims += 1; return true; }),
    release: async () => { calls.released += 1; },
    resync: () => { calls.resync += 1; },
  };
  if (over.send) { const real = over.send; io.send = async (items) => { calls.send.push(items); return real(items, calls.send.length); }; }
  return { io, calls };
}
const refusal = async (p) => { try { await p; } catch (e) { expect(isKcRefusal(e)).toBe(true); return e; } throw new Error('expected a refusal'); };

test('a preview sends nothing; a send writes its audit row first and sends only what is still missing', async () => {
  const p = fakeIo();
  const prev = await runKcSubmit({ user: admin, keys: ['AAA001|10'], io: p.io });
  expect(prev).toMatchObject({ dryRun: true }); expect(prev.items).toHaveLength(1);
  expect(p.calls.send).toHaveLength(0); expect(p.calls.claims).toBe(0);
  expect(p.calls.audit[0]).toMatchObject({ dryRun: true, byId: 'admin' });

  const s = fakeIo();
  const out = await runKcSubmit({ user: admin, keys: ['AAA001|10', 'AAA001|9'], dryRun: false, io: s.io });
  expect(out).toMatchObject({ dryRun: false, sent: 1, failed: 0, uncertain: 0 });
  expect(s.calls.send).toEqual([[{ model_no: 'AAA-001', size_system: 'US', size: '10', qty: 2, price: 120 }]]);
  expect(s.calls.audit[0]).toMatchObject({ dryRun: false, byId: 'admin', result: { state: 'sending' }, sendsSoFar: 0 });   // written BEFORE the send
  expect(s.calls.finish.at(-1)).toMatchObject({ state: 'done', lines: [{ key: 'AAA001|10', outcome: 'accepted' }] });
  expect(s.calls.released).toBe(1); expect(s.calls.resync).toBe(1);
});

test('[QA R1-3 / V1-3] the send re-reads LIVE: a size KicksCrew listed since, or a pair that sold, is not sent', async () => {
  // KicksCrew's own app created the listing after our last read.
  const a = fakeIo({ liveModel: async () => [kl('1', 'AAA-001', '9', 1), kl('77', 'AAA-001', '10', 2, 111)] });
  const e1 = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: a.io }));
  expect(e1.status).toBe(409); expect(a.calls.send).toHaveLength(0); expect(a.calls.claims).toBe(0);
  // The pair sold on Shopify a moment ago.
  const b = fakeIo({ liveProduct: async (id) => ({ variants: [{ variantId: 'AAA-001-10', productId: id, productTitle: 'Shoe AAA-001', status: 'ACTIVE', size: '10', price: '119.20', qty: 0, style: 'AAA-001' }] }) });
  const e2 = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: b.io }));
  expect(e2.status).toBe(409); expect(b.calls.send).toHaveLength(0);
  // The live check cannot be made → nothing goes (fails closed).
  const c = fakeIo({ liveProduct: async () => ({ error: 'throttled' }) });
  const e3 = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: c.io }));
  expect(e3.status).toBe(502); expect(e3.message).toMatch(/Nothing was sent/); expect(c.calls.send).toHaveLength(0);
  // Someone else's send is running.
  const d = fakeIo({ claim: async () => false });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: d.io }))).status).toBe(409);
  expect(d.calls.send).toHaveLength(0);
  // No audit row → no send.
  const f = fakeIo({ auditStart: async (row) => { if (!row.dryRun) throw new Error('db down'); return 1; } });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: f.io }))).status).toBe(500);
  expect(f.calls.send).toHaveLength(0); expect(f.calls.released).toBe(1);
});

test('[QA R1-11 / V1-9] a later chunk failing keeps the record of what was accepted, is never retried, and stops', async () => {
  const many = Array.from({ length: 450 }, (_, i) => sv(`BLK-${String(i).padStart(4, '0')}`, '9', 1));
  const over = {
    shopify: many, listings: [], catalog: many.map((v) => ct(v.style, ['9'])),
    liveModel: async () => [],
    send: async (items, n) => { if (n === 2) throw new Error('socket hang up'); return { status: 200, ok: true, data: items.map((i) => ({ model_no: i.model_no, size: i.size })), errors: [] }; },
  };
  const { io, calls } = fakeIo(over);
  const out = await runKcSubmit({ user: admin, keys: many.map((v) => `${kcStyleKey(v.style)}|9`), dryRun: false, io });
  expect(calls.send).toHaveLength(2);                                   // chunk 2 was NOT retried, chunk 3 never sent
  expect(out).toMatchObject({ sent: 200, uncertain: 200, notAttempted: 50, failed: 0 });
  const rec = calls.finish.at(-1);
  expect(rec.state).toBe('stopped');
  expect(rec.lines.filter((l) => l.outcome === 'accepted')).toHaveLength(200);
  expect(rec.lines.filter((l) => l.outcome === 'uncertain')).toHaveLength(200);
  expect(calls.finish.length).toBeGreaterThanOrEqual(2);                // saved after each chunk, not only at the end
  expect(calls.released).toBe(1);
});

test('[QA R1-10] the audit table takes the built-in admins’ text ids (real database)', async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const ids = [];
  try {
    for (const byId of ['admin', 'superadmin', 4242]) {
      const id = await startKcSubmission({ by: 'E2E', byId, dryRun: true, items: [{ key: 'E2E|9' }], result: { state: 'sending' } });
      ids.push(id);
      await finishKcSubmission(id, { state: 'done' });
      const row = (await pool.query('SELECT by_id, result FROM kc_submissions WHERE id = $1', [id])).rows[0];
      expect(row).toMatchObject({ by_id: String(byId), result: { state: 'done' } });
    }
  } finally { await pool.query('DELETE FROM kc_submissions WHERE id = ANY($1::bigint[])', [ids]); await pool.end(); }
});

// ── Over HTTP ───────────────────────────────────────────────────────────────────────────────
test('[QA R1-9 / R1-12] who may do what — and nothing in the suite can sign a KicksCrew request', async ({ request, baseURL }) => {
  expect(kcConfigured()).toBe(false);                                   // the RUNNER has no key
  expect(kcWorkerEnabled({})).toBe(false);
  expect(kcWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
  const res = await request.get(`${baseURL}/api/kickscrew/listings`, { headers: tok('ph_team') });
  expect(res.status()).toBe(200);
  const body = await res.json();
  // The SERVER has no key either. If a hand-started server with real keys were being reused,
  // this fails here — before any request that could send.
  expect(body.configured).toBe(false);
  expect(Array.isArray(body.rows)).toBe(true);
  // Warehouse and supplier are refused for a read, a preview AND a real send.
  for (const role of ['supplier', 'warehouse']) {
    expect((await request.get(`${baseURL}/api/kickscrew/listings`, { headers: tok(role) })).status()).toBe(403);
    for (const dryRun of [true, false]) expect((await request.post(`${baseURL}/api/kickscrew/submit`, { headers: tok(role), data: { keys: ['A|9'], dryRun } })).status()).toBe(403);
  }
  // PH may preview.
  const dry = await request.post(`${baseURL}/api/kickscrew/submit`, { headers: tok('ph_team'), data: { keys: ['NOPE|9'] } });
  expect(await dry.json()).toMatchObject({ ok: true, dryRun: true, items: [] });
  // SEND IS SWITCHED OFF (KC_SEND is not 'on'): nobody can send — not PH, not an admin.
  expect(body.sendEnabled).toBe(false);
  // [QA R3-1 / V3-1] exactly `on` — nothing else turns it on.
  for (const v of [undefined, '', 'off', 'true', '1', 'ON', 'On', ' on', 'on ', ' on ']) expect(kcSendEnabled({ KC_SEND: v })).toBe(false);
  expect(kcSendEnabled({ KC_SEND: 'on' })).toBe(true);
  // …and the WRITER itself refuses while it is off, whoever calls it: the transport is never reached.
  let reached = 0;
  await expect(kcBatchUpdate([{ model_no: 'AAA-001', size_system: 'US', size: '9', qty: 1, price: 100 }], { transport: async () => { reached += 1; return { status: 200, json: { data: [] } }; } })).rejects.toThrow(/switched off/);
  expect(reached).toBe(0);
  for (const role of ['ph_team', 'admin']) {
    const r = await request.post(`${baseURL}/api/kickscrew/submit`, { headers: tok(role), data: { keys: ['NOPE|9'], dryRun: false } });
    expect(r.status()).toBe(503); expect((await r.json()).error).toMatch(/switched off/);
  }
  expect((await request.post(`${baseURL}/api/kickscrew/listings`, { headers: tok('ph_team'), data: {} })).status()).toBe(503);
});

test('the page: tiles, tabs — and [QA R1-13] unticking everything takes the preview (and its Send button) away', async ({ page }) => {
  await loginAs(page, 'admin');
  await page.goto('/kickscrew');
  await expect(page.locator('[data-kc]')).toContainText('live on KicksCrew');
  await page.getByRole('tab', { name: /Oversell check/ }).click();
  await expect(page).toHaveURL(/tab=oversell/);
  await page.getByRole('tab', { name: /Not on KicksCrew/ }).click();
  await expect(page.locator('[data-kc-submit]')).toContainText('Preview');
  const boxes = page.locator('[data-kc-table] tbody input[type=checkbox]:enabled');
  test.skip((await boxes.count()) === 0, 'no sendable line in this database');
  const all = page.locator('[data-kc-submit] input[type=checkbox]');
  await all.check();
  await page.getByRole('button', { name: /^Preview/ }).click();
  await expect(page.locator('[data-kc-plan]')).toContainText('nothing has been sent yet');
  // Send is switched off: the preview says so and offers no Send button at all.
  await expect(page.locator('[data-kc-send-off]')).toContainText('switched off');
  await expect(page.getByRole('button', { name: /Send .* to KicksCrew/ })).toHaveCount(0);
  await all.uncheck();
  await expect(page.locator('[data-kc-plan]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Send .* to KicksCrew/ })).toHaveCount(0);
});
