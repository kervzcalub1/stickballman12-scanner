// KicksCrew ↔ Shopify (docs/context/kickscrew.md): the compare rules, the read, what a send
// does, and who may do what. Nothing here can reach the live seller account: the runner AND
// the test server both have a blank CREWSUPPLY_API_KEY (playwright.config.js), and every send
// in this file goes to a fake. Tests marked [QA R1-n / V1-n] pin a Codex QA finding from run
// 2026-11-29-kickscrew.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import { kcCompare, kcSubmitPlan, kcCatalogWanted, kcListingRow, kcStyleKey, kcSizeKey, kcTitleCodes, kcTargetKey, kcUsSizes, kcSendFailure, kcSendStore, kcSendResultOk } from '../src/lib/kicksCrew.js';
import submitHandler, { kcSubmitHandle } from '../api/kickscrew/submit.js';
import { kcWorkerEnabled } from '../api/_lib/kickscrew-worker.js';
import { kcListAllListings, kcConfigured, kcSendEnabled, kcBatchUpdate, kcModelListings } from '../api/_lib/kickscrew.js';
import { shopifyProductListingVariants } from '../api/_lib/shopify.js';
import { runKcSync, readKcSync } from '../api/_lib/kickscrew-sync.js';
import { runKcSubmit, isKcRefusal, kcReadAnswer, kcErrorList } from '../api/_lib/kickscrew-submit.js';
import { replaceKcListings, startKcSubmission, finishKcSubmission, setSetting, claimKcSend, holdKcSend, releaseKcSend, recentKcSendLines, replaceShopifyListingProductHeld } from '../api/_lib/db.js';
import pg from 'pg';
import crypto from 'node:crypto';

loadEnv();
const tok = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });
const now = () => new Date().toISOString();

const sv = (style, size, qty, price = '120.00', extra = {}) => ({ variant_id: `${style}-${size}`, product_id: `p-${style}`, product_title: `Shoe ${style}`, status: 'ACTIVE', sku: `S${style}${size}`, size, price, qty, style, ...extra });
const kl = (id, model, us, qty, price = 100, extra = {}) => kcListingRow({ id, model_no: model, size: us, size_system: 'US', size_values: [{ size: us, size_system: 'US' }], qty, price, is_lowest: true, ...extra });
const ct = (model, sizes, extra = {}) => ({ style_key: kcStyleKey(model), model_no: model, found: true, gender: 'mens', sizes: sizes.map((us) => ({ us })), checked_at: now(), ...extra });
// A size KicksCrew's per-model read shows with nothing listed on it (it returns every size of a model it carries).
const kz = (model, us) => kcListingRow({ model_no: model, size: us, size_system: 'US', size_values: [{ size: us, size_system: 'US' }], qty: 0, price: 0, is_lowest: false });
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

test('[QA V6-2 / R7-1 / V7-1 / V7-2 / R8-1 / V8-1] a men’s and a women’s code in one title is “check by hand”: nothing is paired, judged or sent', () => {
  const mTitle = 'Nike Dunk Low Retro White Black Panda (DD1391-100 / DD1503-101)';
  const wTitle = "Nike Dunk Low White Black Panda (DD1503-101) (Women's)";
  const mens = (size, qty) => sv('DD1391-100', size, qty, '120.00', { variant_id: `m${size}`, product_id: 'pm', product_title: mTitle });
  const womens = (size, qty) => sv('DD1503-101', size, qty, '120.00', { variant_id: `w${size}`, product_id: 'pw', product_title: wTitle });
  const catalog = [ct('DD1391-100', ['9', '9.5'], { gender: 'mens' }), ct('DD1503-101', ['9'], { gender: 'womens' })];
  const both = (shopify, listings, cat = catalog) => [shopify, [...shopify].reverse()].map((sh) => kcCompare({ shopify: sh, listings, catalog: cat }));
  const cases = [
    [[mens('9', 0), womens('9W', 1)], [kl('1', 'DD1391-100', '9', 1)]],     // a men's listing, only the women's pair held
    [[mens('9.5', 0), womens('9W', 1)], [kl('1', 'DD1391-100', '9', 1)]],
    [[mens('9', 1), womens('9W', 0)], [kl('1', 'DD1503-101', '9', 1)]],     // a women's listing written bare, only the men's pair held
    [[mens('9', 0), womens('9', 1)], [kl('1', 'DD1391-100', '9', 1)]],      // [R8-1 / V8-1] the WOMEN'S pair entered as a bare 9
    [[mens('9', 0), womens('9W', 1)], [kl('1', 'DD1503-101', '9', 1)]],
    [[mens('9', 0), womens('9W', 1)], []],
  ];
  for (const [shopify, listings] of cases) for (const o of both(shopify, listings)) {
    // Never "synced", never a judged oversell: every line of the shoe says check by hand…
    expect(o.rows.length).toBeGreaterThan(0);
    expect(o.rows.every((r) => r.status === 'two_codes' && !r.can_send && r.over_by === 0)).toBe(true);
    expect(o.summary).toMatchObject({ synced: 0, oversell: 0, only_kc: 0, not_listed: 0 });
    // …the KicksCrew pairs are counted as unconfirmed exposure…
    expect(o.summary.two_codes_units).toBe(listings.reduce((n, l) => n + l.qty, 0));
    expect(o.summary.unconfirmed_units).toBe(0);                          // [QA R1-11 / V1-12] not counted under “matched by name”
    // …and nothing of it can be previewed or sent.
    expect(kcSubmitPlan(o.rows, o.rows.map((r) => r.key)).items).toHaveLength(0);
  }
  // The catalogue has not answered for one of the two codes yet → also by hand, not a guess.
  for (const o of both([mens('9', 1)], [kl('1', 'DD1391-100', '9', 1)], [catalog[0]])) expect(o.rows.every((r) => r.status === 'two_codes')).toBe(true);
  // …and it is asked about BOTH codes even though the size is already listed.
  expect(kcCatalogWanted({ shopify: [mens('9', 1)], listings: [kl('1', 'DD1391-100', '9', 1)], catalog: [] }).map((w) => w.style_key).sort()).toEqual(['DD1391100', 'DD1503101']);
  // [QA R1-9 / V1-10] …also when the record that names both codes has NO stock and a single-code sibling holds it.
  const sibling = [mens('9', 0), sv('DD1391-100', '9', 1, '120.00', { variant_id: 'sib', product_id: 'ps', product_title: 'Nike Dunk Low Panda (DD1391-100)' })];
  expect(kcCompare({ shopify: sibling, listings: [kl('1', 'DD1391-100', '9', 2)], catalog: [catalog[0]] }).rows.every((r) => r.status === 'two_codes')).toBe(true);
  expect(kcCatalogWanted({ shopify: sibling, listings: [kl('1', 'DD1391-100', '9', 2)], catalog: [catalog[0]] }).map((w) => w.style_key)).toEqual(['DD1503101']);
  // …and once that answer arrives (same scale) the oversell is judged again.
  expect(kcCompare({ shopify: sibling, listings: [kl('1', 'DD1391-100', '9', 2)], catalog: [catalog[0], ct('DD1503-101', ['9'], { gender: 'mens' })] }).summary).toMatchObject({ oversell: 1, oversell_units: 1, two_codes: 0 });
  // [QA V1-11] one code the catalogue does not carry, the other LISTED but not answered for yet → still by hand.
  const dead = { style_key: 'DD1503101', found: false, sizes: [], checked_at: now() };
  expect(kcCompare({ shopify: [mens('9', 1)], listings: [kl('1', 'DD1391-100', '9', 1)], catalog: [dead] }).rows.every((r) => r.status === 'two_codes')).toBe(true);
  expect(kcCompare({ shopify: [mens('9', 1)], listings: [kl('1', 'DD1391-100', '9', 1)], catalog: [dead, catalog[0]] }).summary).toMatchObject({ synced: 1, two_codes: 0 });
  // [QA R8-4] two codes on the same scale that BOTH take the size, nothing listed: the catalogue
  // does carry it — "Not on KicksCrew", listed by hand — not "size not in their catalogue".
  const both9 = kcCompare({ shopify: [mens('9', 1)], listings: [], catalog: [catalog[0], ct('DD1503-101', ['9'], { gender: 'mens' })] });
  expect(both9.rows[0]).toMatchObject({ status: 'not_listed', can_send: false, multi: true, send_size: null });
  // Two codes KicksCrew sizes on the SAME scale (two regional codes of a men's shoe) are judged as before.
  const same = kcCompare({ shopify: [mens('9', 1)], listings: [kl('1', 'DD1391-100', '9', 1)], catalog: [catalog[0], ct('DD1503-101', ['9'], { gender: 'mens' })] });
  expect(same.summary).toMatchObject({ synced: 1, two_codes: 0 });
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
  const a = kcCompare({ shopify: [dual('5', 1), dual('5.5', 1), dual('7', 2)], listings: [kl('1', 'HQ4614-101', '5', 1), kl('2', 'HQ4614-101', '5.5', 1)], catalog: [ct('HQ4614-101', ['5', '5.5', '7']), { style_key: 'HQ4613101', found: false, sizes: [], checked_at: now() }] });
  expect(a.summary).toMatchObject({ synced: 2, only_kc: 0, not_listed: 1 });
  expect(a.rows.find((r) => r.status === 'not_listed')).toMatchObject({ size: '7', model_no: 'HQ4614-101' });   // a new size goes under their code
  // Listings split across the two codes by size: every size is found once, nothing is offered again.
  const b = kcCompare({ shopify: [dual('9', 1), dual('10', 1)], listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '10', 1)], catalog: [ct('HQ4614-101', ['9', '10']), ct('HQ4613-101', ['9', '10'])] });
  expect(b.summary).toMatchObject({ synced: 2, only_kc: 0, not_listed: 0 });
  expect(kcSubmitPlan(b.rows, b.rows.map((r) => r.key)).items).toHaveLength(0);
  // The SAME size listed under both codes: the exposure is the two added together.
  const tatum = [ct('HQ4614-101', ['9']), ct('HQ4613-101', ['9'])];
  const c = kcCompare({ shopify: [dual('9', 1)], listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '9', 1)], catalog: tatum });
  expect(c.rows).toHaveLength(1);
  expect(c.rows[0]).toMatchObject({ status: 'oversell', kc_qty: 2, shop_qty: 1, over_by: 1 });
  // [QA V2-7] a kids' size listed under the shoe's OTHER code pairs with the bare Shopify size…
  const two = (size, qty) => sv('AAA-001', size, qty, '90.00', { variant_id: `two-${size}`, product_title: 'Kids shoe (AAA-001 / BBB-002)' });
  const d = kcCompare({ shopify: [two('5', 1), two('9', 1)], listings: [kl('1', 'AAA-001', '9', 1), kl('2', 'BBB-002', '5C', 1)], catalog: [ct('AAA-001', ['5', '9']), ct('BBB-002', ['5C', '9'])] });
  expect(d.summary).toMatchObject({ synced: 2, only_kc: 0, not_listed: 0 });
  // …and a size only the other code's catalogue carries is sent under THAT code.
  const e = kcCompare({ shopify: [two('9', 1), two('10', 1)], listings: [kl('1', 'AAA-001', '9', 1)], catalog: [ct('AAA-001', ['9']), ct('BBB-002', ['9', '10'])] });
  expect(e.rows.find((r) => r.size === '10')).toMatchObject({ status: 'not_listed', model_no: 'BBB-002', send_size: '10', can_send: false, multi: true });
  // [QA R2-3 / V2-2] …but a shoe with two codes is never SENT from the page: it is listed by hand.
  expect(kcSubmitPlan(e.rows, e.rows.map((r) => r.key))).toMatchObject({ items: [], skipped: expect.arrayContaining([expect.objectContaining({ why: expect.stringMatching(/two style codes/) })]) });
  // [QA R3-7 / V3-7] two Shopify records naming the same two codes in OPPOSITE order are one
  // shoe: one line per size, each listing counted once — whatever the row order.
  const rec = (pid, style, title, qty) => sv(style, '9', qty, '150.00', { variant_id: `${pid}-9`, product_id: pid, product_title: title });
  const recs = [rec('pa', 'HQ4613-101', 'Jordan Tatum 4 (HQ4614-101 / HQ4613-101)', 2), rec('pb', 'HQ4614-101', 'Jordan Tatum 4 (HQ4613-101 / HQ4614-101)', 0)];
  for (const shopify of [recs, [...recs].reverse()]) {
    const o = kcCompare({ shopify, listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '9', 1)], catalog: tatum });
    expect(o.rows).toHaveLength(1);
    expect(o.rows[0]).toMatchObject({ status: 'synced', shop_qty: 2, kc_qty: 2 });
  }
  // [QA R4-2 / V4-3] one record names both codes, another only one of them: still ONE shoe.
  const mixed = [rec('pc', 'HQ4613-101', 'Jordan Tatum 4 (HQ4613-101 / HQ4614-101)', 0), rec('pd', 'HQ4614-101', 'Jordan Tatum 4 (HQ4614-101)', 2)];
  for (const shopify of [mixed, [...mixed].reverse()]) {
    const o = kcCompare({ shopify, listings: [kl('1', 'HQ4613-101', '9', 1), kl('2', 'HQ4614-101', '9', 1)], catalog: tatum });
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
  const oneBare = kcCompare({ shopify: [kid('k3', 'Kids (KDA-001 / KDB-002)', '5', 4)], listings: [kl('1', 'KDA-001', '5C', 1), kl('2', 'KDB-002', '5Y', 4)], catalog: [ct('KDA-001', ['5C'], { gender: 'kids' }), ct('KDB-002', ['5Y'], { gender: 'kids' })] });
  expect(oneBare.summary).toMatchObject({ only_kc: 2, synced: 0 });
  // [QA R3-8] with two codes' catalogues both able to take the size, the target is the same in any order.
  const amb = [sv('HQ4613-101', '5', 1, '90.00', { variant_id: 'm1', product_title: 'Shoe (HQ4614-101 / HQ4613-101)' }), sv('HQ4613-101', '5', 1, '90.00', { variant_id: 'm2', product_title: 'Shoe (HQ4615-101 / HQ4613-101)' })];
  const targets = [amb, [...amb].reverse()].map((shopify) => { const o = kcCompare({ shopify, listings: [], catalog: [ct('HQ4614-101', ['5']), ct('HQ4615-101', ['5'])] }); return o.rows.map((r) => `${r.model_no}/${r.send_size}`).join(); });
  expect(targets[0]).toBe(targets[1]);
  // [QA R3-9] one code answered "no", the other not asked yet → never "not in their catalogue".
  const neg = { style_key: 'HQ4613101', found: false, sizes: [], checked_at: now() };
  expect(kcCompare({ shopify: [dual('5', 1)], listings: [], catalog: [neg] }).rows[0].status).toBe('two_codes');     // [QA V1-11] by hand until the other code is answered for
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
// A fake seller with ONE shared state, so two submits can be run against it at once: what is
// listed, who holds the send claim, the audit rows. Nothing here can reach KicksCrew.
const liveShape = (v) => ({ variantId: v.variant_id, productId: v.product_id, productTitle: v.product_title, status: v.status, sku: v.sku, size: v.size, price: v.price, qty: v.qty, style: v.style });
const ack = (i) => ({ id: `new-${i.model_no}-${i.size}`, model_no: i.model_no, size: i.size, size_system: 'US', size_values: [{ size: i.size, size_system: 'US' }], qty: i.qty, price: i.price });
const okAnswer = (items) => ({ status: 200, ok: true, readable: true, data: items.map(ack), errors: [] });
function fakeIo(over = {}) {
  const calls = { send: [], audit: [], finish: [], claims: 0, released: 0, resync: 0, holds: 0, saved: [], requeued: [], liveModels: [], order: [] };
  const shopify = over.shopify || [sv('AAA-001', '9', 1), sv('AAA-001', '10', 2, '119.20')];
  const io = {
    configured: () => true,
    shopify: async () => shopify, listings: async () => over.listings || [kl('1', 'AAA-001', '9', 1)], catalog: async () => over.catalog || [ct('AAA-001', ['9', '10'])],
    liveProduct: over.liveProduct || (async (id) => ({ variants: shopify.filter((v) => v.product_id === id).map(liveShape) })),
    // Like the real one: the save happens only while the claim is still this sender's (`held`).
    saveProduct: async (id, variants, token) => {
      calls.order.push(`save ${id}`);
      if (over.saveProduct) await over.saveProduct(id, variants, token);
      if (over.heldSave && !(await over.heldSave(id, token))) return { held: false };
      calls.saved.push([id, variants.length]); return { held: true };
    },
    requeueProduct: (id) => { calls.requeued.push(id); },
    liveModel: async (m) => { calls.liveModels.push(m); calls.order.push(`kc ${m}`); return (over.liveModel || (async (x) => (kcStyleKey(x) === 'AAA001' ? [kl('1', 'AAA-001', '9', 1), kz('AAA-001', '10')] : [])))(m); },
    send: async (items) => { calls.send.push(items); return over.send ? over.send(items, calls.send.length) : okAnswer(items); },
    auditStart: over.auditStart || (async (row) => { calls.audit.push({ ...JSON.parse(JSON.stringify(row)), sendsSoFar: calls.send.length }); return calls.audit.length; }),
    auditFinish: async (id, result) => { if (over.auditFinish) await over.auditFinish(id, result, calls.finish.length + 1); calls.finish.push(JSON.parse(JSON.stringify(result))); },
    claim: over.claim || (async () => { calls.claims += 1; return true; }),
    hold: async (t) => { calls.holds += 1; return over.hold ? over.hold(t, calls.holds) : true; },
    release: over.release || (async () => { calls.released += 1; }),
    recent: over.recent || (async () => []),
    resync: () => { calls.resync += 1; },
  };
  return { io, calls };
}
const refusal = async (p) => { try { await p; } catch (e) { expect(isKcRefusal(e)).toBe(true); return e; } throw new Error('expected a refusal'); };

test('a preview sends nothing; a send claims first, writes its audit row before the write, and sends only what is still missing', async () => {
  const p = fakeIo();
  const prev = await runKcSubmit({ user: admin, keys: ['AAA001|10'], io: p.io });
  expect(prev).toMatchObject({ dryRun: true }); expect(prev.items).toHaveLength(1);
  expect(p.calls.send).toHaveLength(0); expect(p.calls.claims).toBe(0);
  expect(p.calls.audit[0]).toMatchObject({ dryRun: true, byId: 'admin' });
  // [QA V2-11] every call is recorded: a preview that cannot be recorded is refused, not given.
  const noRec = fakeIo({ auditStart: async () => { throw new Error('db down'); } });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], io: noRec.io }))).status).toBe(500);

  const s = fakeIo();
  const out = await runKcSubmit({ user: admin, keys: ['AAA001|10', 'AAA001|9'], dryRun: false, io: s.io });
  expect(out).toMatchObject({ dryRun: false, sent: 1, failed: 0, uncertain: 0, notAttempted: 0, stopped: null, auditFailed: false });
  expect(s.calls.send).toEqual([[{ model_no: 'AAA-001', size_system: 'US', size: '10', qty: 2, price: 120 }]]);
  expect(s.calls.audit[0]).toMatchObject({ dryRun: false, byId: 'admin', result: { state: 'sending' }, sendsSoFar: 0 });   // written BEFORE the send
  expect(s.calls.finish.at(-1)).toMatchObject({ state: 'done', lines: [{ key: 'AAA001|10', outcome: 'accepted' }] });
  expect(s.calls.claims).toBe(1); expect(s.calls.released).toBe(1); expect(s.calls.resync).toBe(1);
  expect(s.calls.holds).toBeGreaterThanOrEqual(2);                      // the claim is proven before the audit row and before the write
  expect(s.calls.saved).toEqual([['p-AAA-001', 2]]);                    // our Shopify copy learns what the live read said
});

test('[QA R1-3 / V1-3] the send re-reads LIVE: a size KicksCrew listed since, or a pair that sold, is not sent', async () => {
  // KicksCrew's own app created the listing after our last read.
  const a = fakeIo({ liveModel: async () => [kl('1', 'AAA-001', '9', 1), kl('77', 'AAA-001', '10', 2, 111)] });
  const e1 = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: a.io }));
  expect(e1.status).toBe(409); expect(a.calls.send).toHaveLength(0); expect(a.calls.released).toBe(1); expect(a.calls.audit).toHaveLength(0);
  // The pair sold on Shopify a moment ago.
  const b = fakeIo({ liveProduct: async (id) => ({ variants: [{ variantId: 'AAA-001-10', productId: id, productTitle: 'Shoe AAA-001', status: 'ACTIVE', size: '10', price: '119.20', qty: 0, style: 'AAA-001' }] }) });
  const e2 = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: b.io }));
  expect(e2.status).toBe(409); expect(b.calls.send).toHaveLength(0);
  // The live check cannot be made → nothing goes (fails closed).
  const c = fakeIo({ liveProduct: async () => ({ error: 'throttled' }) });
  const e3 = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: c.io }));
  expect(e3.status).toBe(502); expect(e3.message).toMatch(/Nothing was sent/); expect(c.calls.send).toHaveLength(0); expect(c.calls.released).toBe(1);
  // Someone else's send is running.
  const d = fakeIo({ claim: async () => false });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: d.io }))).status).toBe(409);
  expect(d.calls.send).toHaveLength(0); expect(d.calls.liveModels).toHaveLength(0);     // refused before anything was read live
  // No audit row → no send.
  const f = fakeIo({ auditStart: async (row) => { if (!row.dryRun) throw new Error('db down'); return 1; } });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: f.io }))).status).toBe(500);
  expect(f.calls.send).toHaveLength(0); expect(f.calls.released).toBe(1);
});

test('[QA R2-1 / V2-1] two sends at once write ONCE; a sender whose claim was taken over stops; a size a recent send may have created is held', async () => {
  // One seller, one claim, shared by two submits. A is paused inside its live read.
  const seller = new Map();                    // 'AAA-001|10' → qty
  let owner = null;
  let letAGo; const gate = new Promise((ok) => { letAGo = ok; });
  const shared = (pause) => ({
    claim: async (t) => { if (owner) return false; owner = t; return true; },
    hold: async (t) => owner === t,
    release: async (t) => { if (owner === t) owner = null; },
    liveModel: async (m) => { if (pause) await gate; return [kl('1', 'AAA-001', '9', 1), ...(seller.has(`${m}|10`) ? [kl(`n-${m}-10`, m, '10', seller.get(`${m}|10`))] : [kz(m, '10')])]; },
    send: async (items) => { for (const i of items) seller.set(`${i.model_no}|${i.size}`, (seller.get(`${i.model_no}|${i.size}`) || 0) + i.qty); return okAnswer(items); },
  });
  const A = fakeIo(shared(true)); const B = fakeIo(shared(false));
  const runA = runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: A.io });
  await new Promise((ok) => setTimeout(ok, 30));                        // A holds the claim and is reading
  const eB = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], pct: 200, dryRun: false, io: B.io }));
  expect(eB.status).toBe(409); expect(eB.message).toMatch(/Another send/);
  letAGo();
  expect(await runA).toMatchObject({ sent: 1 });
  expect(A.calls.send.length + B.calls.send.length).toBe(1);            // exactly one write…
  expect([...seller]).toEqual([['AAA-001|10', 2]]);                     // …of one quantity, at A's price
  // B again, now that A is done: the live read shows A's listing → nothing to send.
  const B2 = fakeIo(shared(false));
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], pct: 200, dryRun: false, io: B2.io }))).status).toBe(409);
  expect(B2.calls.send).toHaveLength(0);

  // The claim goes stale during a slow send and another send takes it: no further chunk goes.
  const many = Array.from({ length: 450 }, (_, i) => sv(`BLK-${String(i).padStart(4, '0')}`, '9', 1));
  const big = { shopify: many, listings: [], catalog: many.map((v) => ct(v.style, ['9'])), liveModel: async (m) => [kz(m, '9')] };
  let sends = 0;
  const C = fakeIo({ ...big, send: async (items) => { sends += 1; return okAnswer(items); }, hold: async () => sends < 1 });   // ours until the first chunk has gone
  const outC = await runKcSubmit({ user: admin, keys: many.map((v) => `${kcStyleKey(v.style)}|9`), dryRun: false, io: C.io });
  expect(C.calls.send).toHaveLength(1);
  expect(outC).toMatchObject({ sent: 200, notAttempted: 250, uncertain: 0 }); expect(outC.stopped).toMatch(/taken over/);
  // …and one that lost the claim during the live read writes nothing at all.
  const D = fakeIo({ hold: async () => false });
  const eD = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: D.io }));
  expect(eD.status).toBe(409); expect(D.calls.send).toHaveLength(0); expect(D.calls.audit).toHaveLength(0);

  // A send whose answer was lost: the line is UNCERTAIN. KicksCrew still reads empty, but the
  // next send must not write it again on that — the size is held for the hour.
  const E = fakeIo({ send: async () => { throw new Error('socket hang up'); } });
  const outE = await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: E.io });
  expect(outE).toMatchObject({ sent: 0, uncertain: 1 });
  const recent = E.calls.finish.at(-1).lines;
  expect(recent).toEqual([expect.objectContaining({ outcome: 'uncertain', send: expect.objectContaining({ model_no: 'AAA-001', size: '10' }) })]);
  for (const outcome of ['uncertain', 'pending', 'accepted']) {
    const F = fakeIo({ recent: async () => [{ ...recent[0], outcome }] });
    const eF = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: F.io }));
    expect(eF.status).toBe(409); expect(F.calls.send).toHaveLength(0);
    expect(eF.extra.skipped[0].why).toMatch(/last hour/);
  }
  // A line that was plainly refused, or never attempted, is not held.
  for (const outcome of ['failed', 'not_attempted']) {
    const G = fakeIo({ recent: async () => [{ ...recent[0], outcome }] });
    expect(await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: G.io })).toMatchObject({ sent: 1 });
  }
  // The record of recent sends cannot be read → nothing goes.
  const H = fakeIo({ recent: async () => { throw new Error('db down'); } });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: H.io }))).status).toBe(500);
  expect(H.calls.send).toHaveLength(0); expect(H.calls.released).toBe(1);
});

test('[QA R2-1] the send claim in the real database: one holder, proven and renewed by its own token only', async () => {
  const KEY_OWNER = `e2e-${crypto.randomUUID()}`; const other = `e2e-${crypto.randomUUID()}`;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const before = (await pool.query("SELECT value FROM app_settings WHERE key = 'kc_send_claim'")).rows[0]?.value ?? null;
  test.skip(!!before, 'a real send holds the claim right now');
  try {
    expect(await claimKcSend(KEY_OWNER)).toBe(true);
    expect(await claimKcSend(other)).toBe(false);                       // held
    expect(await holdKcSend(KEY_OWNER)).toBe(true); expect(await holdKcSend(other)).toBe(false);
    // The claim goes stale (as if its sender hung for 4 minutes) and another send takes it.
    await pool.query("UPDATE app_settings SET updated_at = now() - interval '4 minutes' WHERE key = 'kc_send_claim'");
    expect(await claimKcSend(other)).toBe(true);
    expect(await holdKcSend(KEY_OWNER)).toBe(false);                    // the first sender can no longer write
    await releaseKcSend(KEY_OWNER);                                     // …and its release does not free the new holder's claim
    expect(await holdKcSend(other)).toBe(true);
  } finally { await releaseKcSend(other); await releaseKcSend(KEY_OWNER); await pool.end(); }
});

test('[QA R2-5 / V2-3 / R2-6 / V2-2] an answer that cannot be read in full is never authority to write', async () => {
  // KicksCrew's per-model read, through the real adapter with a stand-in transport.
  const row = (o = {}) => ({ id: '5', model_no: 'AAA-001', size: '10', size_system: 'US', size_values: [{ size: '10', size_system: 'US' }], qty: 2, price: 100, ...o });
  const read = (data, status = 200) => kcModelListings('AAA-001', { transport: async () => ({ status, json: data === undefined ? null : { code: 0, data } }) });
  for (const bad of [row({ model_no: undefined }), row({ model_no: 'ZZZ-999' }), row({ qty: null }), row({ qty: '3' }), row({ qty: 1.5 }), row({ qty: -1 }), row({ size: '' }), row({ size: null }), row({ size_system: '' }), null]) {
    await expect(read([row(), bad])).rejects.toThrow(/unreadable/);
  }
  await expect(read(undefined)).rejects.toThrow(); await expect(read({ not: 'a list' })).rejects.toThrow(); await expect(read([row()], 502)).rejects.toThrow();
  // Control: a readable answer, including a size with nothing listed (qty 0, no id), is accepted.
  expect(await read([row(), row({ id: undefined, size: '11', size_values: [{ size: '11', size_system: 'US' }], qty: 0, price: 0 })])).toHaveLength(2);
  expect(await read([])).toEqual([]);

  // Shopify's per-product read, through the real adapter with a stand-in call.
  const node = (n, qty = 1) => ({ node: { id: `gid://shopify/ProductVariant/${n}`, sku: '', title: '9', price: '100.00', inventoryQuantity: qty, selectedOptions: [{ name: 'Size', value: '9' }] } });
  const product = (edges, more = false) => ({ ok: true, data: { product: { id: 'gid://shopify/Product/1', title: 'Shoe AAA-001', status: 'ACTIVE', variants: { pageInfo: { hasNextPage: more, endCursor: 'c' }, edges } } } });
  const shop = (answer) => shopifyProductListingVariants('1', { run: async () => answer });
  expect(await shop(product([node(1)]))).toMatchObject({ variants: [{ qty: 1 }] });
  expect(await shop({ ok: true, data: { product: null } })).toMatchObject({ gone: true });              // Shopify's own word
  for (const unreadable of [{ ok: true, data: null }, { ok: true, data: {} }, { ok: true }, { ok: true, data: { product: 'x' } }, { ok: true, data: { product: { id: '1' } } }]) {
    const r = await shop(unreadable);
    expect(r.error).toBeTruthy(); expect(r.gone).toBeUndefined(); expect(r.variants).toBeUndefined();
  }
  // More pages than the reader's cap: an error, never a partial list.
  let pageNo = 0;
  const capped = await shopifyProductListingVariants('1', { run: async () => product([node(++pageNo)], true) });   // every page says "there is more"
  expect(capped.error).toMatch(/more variants/); expect(capped.variants).toBeUndefined();

  // …and through the send: any of these → zero writes for the whole request.
  const two = { shopify: [sv('AAA-001', '10', 2), sv('CCC-003', '8', 1)], listings: [], catalog: [ct('AAA-001', ['10']), ct('CCC-003', ['8'])], liveModel: async (m) => [kz(m, kcStyleKey(m) === 'AAA001' ? '10' : '8')] };
  const keys = ['AAA001|10', 'CCC003|8'];
  const badReads = [
    { liveProduct: async (id) => (id === 'p-CCC-003' ? {} : { variants: two.shopify.filter((v) => v.product_id === id).map(liveShape) }) },   // neither gone nor a variant list
    { liveProduct: async () => null },
    { liveProduct: async (id) => ({ variants: [{ ...liveShape(two.shopify[0]), productId: id, qty: 'many' }] }) },
    { liveModel: async () => null },
    { liveModel: async (m) => [{ ...kl('9', m, '10', 0), qty: null }] },
    { liveModel: async () => [kl('9', 'OTHER-1', '10', 1)] },             // rows of another model
    { liveModel: async (m) => [{ ...kl('9', m, '10', 1), us_size: null }] },   // [QA R1-2 / V1-2] a held listing with no US size cannot be placed
    { liveProduct: async () => ({ variants: [{ ...liveShape(two.shopify[0]), productId: 'p-OTHER' }] }) },                    // [QA V1-1] an answer about ANOTHER product
    { liveProduct: async (id) => ({ variants: [{ ...liveShape(two.shopify[0]), productId: id }, { ...liveShape(two.shopify[0]), productId: id }] }) },   // the same variant twice
    { liveProduct: async (id) => ({ variants: [{ ...liveShape(two.shopify[0]), productId: id, qty: null }] }) },              // [QA R1-1] no quantity
    { liveProduct: async (id) => ({ variants: [{ ...liveShape(two.shopify[0]), productId: id, qty: true }] }) },
    { liveModel: async () => { throw new Error('KicksCrew listings for AAA-001: a row came back unreadable'); } },
  ];
  for (const over of badReads) {
    const x = fakeIo({ ...two, ...over });
    const e = await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: x.io }));
    expect(e.status).toBe(502); expect(e.message).toMatch(/Nothing was sent/); expect(x.calls.send).toHaveLength(0); expect(x.calls.released).toBe(1);
  }
  // Controls: a real deletion and a real zero are answers — the other line still goes.
  const gone = fakeIo({ ...two, liveProduct: async (id) => (id === 'p-CCC-003' ? { gone: true } : { variants: two.shopify.filter((v) => v.product_id === id).map(liveShape) }) });
  expect(await runKcSubmit({ user: admin, keys, dryRun: false, io: gone.io })).toMatchObject({ sent: 1 });
  expect(gone.calls.send[0].map((i) => i.model_no)).toEqual(['AAA-001']);
  expect(gone.calls.saved).toContainEqual(['p-CCC-003', 0]);            // [QA V2-12] the deleted product leaves our copy
  // [QA V2-12] …also when the deletion leaves nothing to send.
  const allGone = fakeIo({ ...two, liveProduct: async () => ({ gone: true }) });
  expect((await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: allGone.io }))).status).toBe(409);
  expect(allGone.calls.saved.sort()).toEqual([['p-AAA-001', 0], ['p-CCC-003', 0]]); expect(allGone.calls.resync).toBe(1);

  // [QA R2-6 / V2-2] stock with no product id cannot be re-read: its line is never sent, alone or beside a good one.
  const loose = [sv('AAA-001', '10', 1), sv('AAA-001', '10', 7, '120.00', { variant_id: 'nopid', product_id: null }), sv('CCC-003', '8', 2, '120.00', { product_id: null })];
  const cmp = kcCompare({ shopify: loose, listings: [], catalog: two.catalog });
  expect(cmp.rows.every((r) => r.status === 'not_listed' && !r.can_send && r.no_pid_qty > 0)).toBe(true);
  expect(kcSubmitPlan(cmp.rows, keys).items).toHaveLength(0);
  const y = fakeIo({ ...two, shopify: loose });
  expect((await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: y.io }))).status).toBe(409);
  expect(y.calls.send).toHaveLength(0); expect(y.calls.claims).toBe(0);
  // A good line beside it goes with ITS OWN quantity only.
  const z = fakeIo({ ...two, shopify: [sv('AAA-001', '10', 2), sv('CCC-003', '8', 5, '120.00', { product_id: null })] });
  const outZ = await runKcSubmit({ user: admin, keys, dryRun: false, io: z.io });
  expect(z.calls.send).toEqual([[{ model_no: 'AAA-001', size_system: 'US', size: '10', qty: 2, price: 120 }]]);
  expect(outZ.skipped.map((s) => s.key)).toEqual(['CCC003|8']);
  // The live read moves a line onto a product that was NOT re-read → that line is dropped.
  const moved = fakeIo({ ...two, shopify: [sv('AAA-001', '10', 2), sv('DDD-004', '9', 3, '120.00', { product_title: 'Other shoe' })],
    liveProduct: async (id) => ({ variants: [{ ...liveShape(sv('AAA-001', '10', 2)), productId: id, productTitle: 'Shoe DDD-004', style: 'DDD-004' }] }) });
  const eM = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: moved.io }));
  expect(eM.status).toBe(409); expect(moved.calls.send).toHaveLength(0);
});

test('[QA R2-7 / V2-10] each line’s outcome comes from KicksCrew’s answer FOR THAT LINE', async () => {
  const line = (size, model = 'AAA-001') => ({ key: `${kcStyleKey(model)}|${size}`, send: { model_no: model, size_system: 'US', size, qty: 1, price: 100 }, outcome: 'pending' });
  const read = (lines, r) => { const out = kcReadAnswer(lines, r); return [lines.map((l) => l.outcome), out.stop]; };
  const a9 = ack({ model_no: 'AAA-001', size: '9', qty: 1, price: 100 }); const a10 = ack({ model_no: 'AAA-001', size: '10', qty: 1, price: 100 });
  const ok = (data, errors = []) => ({ status: 200, ok: true, readable: true, data, errors });
  expect(read([line('9'), line('10')], ok([a9, a10]))).toEqual([['accepted', 'accepted'], false]);
  expect(read([line('9'), line('10')], ok([a10, a9]))).toEqual([['accepted', 'accepted'], false]);           // any order
  expect(read([line('9'), line('10')], ok([a9, a9]))).toEqual([['accepted', 'uncertain'], true]);            // two answers for one size
  expect(read([line('9'), line('10')], ok([ack({ model_no: 'ZZZ-1', size: '9' }), ack({ model_no: 'AAA-001', size: '12' })]))).toEqual([['uncertain', 'uncertain'], true]);   // unrelated
  expect(read([line('9'), line('10')], ok([a9]))).toEqual([['accepted', 'uncertain'], true]);                // partial, no word on the other
  expect(read([line('9'), line('10')], ok([a9], [{ model_no: 'AAA-001', size: '10', message: 'price too low' }]))).toEqual([['accepted', 'failed'], false]);   // refused BY NAME
  expect(read([line('9'), line('10')], ok([a9], [{ message: 'something failed' }]))).toEqual([['accepted', 'uncertain'], true]);   // an error that names no line settles nothing
  expect(read([line('9')], ok([{ ...a9, size_system: 'UK', size_values: [{ size: '8', size_system: 'UK' }] }]))).toEqual([['uncertain'], true]);   // not our US size
  // Unreadable or ambiguous: never "accepted", never "failed".
  expect(read([line('9'), line('10')], { status: 200, ok: true, readable: false, data: [], errors: [] })).toEqual([['uncertain', 'uncertain'], true]);
  expect(read([line('9')], null)).toEqual([['uncertain'], true]);
  for (const status of [500, 502, 503, 504, 408, 429, 0, undefined]) expect(read([line('9')], { status, ok: false, readable: false, data: [], errors: [] })).toEqual([['uncertain'], true]);
  // A plain refusal wrote nothing.
  for (const status of [400, 401, 403, 404, 422]) expect(read([line('9'), line('10')], { status, ok: false, readable: true, data: [], errors: [{ message: 'no' }] })).toEqual([['failed', 'failed'], true]);

  // The real writer: an unreadable 200 is flagged as such (the switch is off in the suite, so
  // the writer is exercised with it forced on for this one in-memory call).
  const prevSwitch = process.env.KC_SEND; process.env.KC_SEND = 'on';
  try {
    const items = [{ model_no: 'AAA-001', size_system: 'US', size: '9', qty: 1, price: 100 }];
    expect(await kcBatchUpdate(items, { transport: async () => ({ status: 200, json: null }) })).toMatchObject({ ok: true, readable: false, data: [] });
    expect(await kcBatchUpdate(items, { transport: async () => ({ status: 200, json: { code: 0, data: 'yes' } }) })).toMatchObject({ readable: false });
    expect(await kcBatchUpdate(items, { transport: async () => ({ status: 200, json: { code: 0, data: [a9], errors: [] } }) })).toMatchObject({ readable: true, data: [a9] });
  } finally { if (prevSwitch === undefined) delete process.env.KC_SEND; else process.env.KC_SEND = prevSwitch; }

  // Through the send, with another chunk waiting: an unreadable 200 stops it — chunk 2 never goes.
  const many = Array.from({ length: 201 }, (_, i) => sv(`BLK-${String(i).padStart(4, '0')}`, '9', 1));
  const big = { shopify: many, listings: [], catalog: many.map((v) => ct(v.style, ['9'])), liveModel: async (m) => [kz(m, '9')] };
  const keys = many.map((v) => `${kcStyleKey(v.style)}|9`);
  for (const answer of [{ status: 200, ok: true, readable: false, data: [], errors: [] }, { status: 502, ok: false, readable: false, data: [], errors: [] }]) {
    const x = fakeIo({ ...big, send: async () => answer });
    const out = await runKcSubmit({ user: admin, keys, dryRun: false, io: x.io });
    expect(x.calls.send).toHaveLength(1);
    expect(out).toMatchObject({ sent: 0, failed: 0, uncertain: 200, notAttempted: 1 });
    expect(x.calls.finish.at(-1)).toMatchObject({ state: 'stopped' });
    expect(out.lines.filter((l) => l.outcome === 'uncertain')).toHaveLength(200);
  }
  // A definite refusal: failed, and the send stops.
  const r = fakeIo({ ...big, send: async () => ({ status: 400, ok: false, readable: true, data: [], errors: [{ message: 'bad request' }] }) });
  expect(await runKcSubmit({ user: admin, keys, dryRun: false, io: r.io })).toMatchObject({ sent: 0, failed: 200, uncertain: 0, notAttempted: 1 });
  // One unrelated acknowledgement and an error for a single requested line: NOT accepted.
  const u = fakeIo({ send: async () => ({ status: 200, ok: true, readable: true, data: [ack({ model_no: 'ZZZ-9', size: '4' })], errors: [{ message: 'x' }] }) });
  expect(await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: u.io })).toMatchObject({ sent: 0, uncertain: 1 });
});

test('[QA R1-11 / V1-9 / R2-8 / V2-11] a later chunk failing keeps the record of what was accepted, is never retried, and stops — and so does a record that cannot be saved', async () => {
  const many = Array.from({ length: 450 }, (_, i) => sv(`BLK-${String(i).padStart(4, '0')}`, '9', 1));
  const big = { shopify: many, listings: [], catalog: many.map((v) => ct(v.style, ['9'])), liveModel: async (m) => [kz(m, '9')] };
  const keys = many.map((v) => `${kcStyleKey(v.style)}|9`);
  const { io, calls } = fakeIo({ ...big, send: async (items, n) => { if (n === 2) throw new Error('socket hang up'); return okAnswer(items); } });
  const out = await runKcSubmit({ user: admin, keys, dryRun: false, io });
  expect(calls.send).toHaveLength(2);                                   // chunk 2 was NOT retried, chunk 3 never sent
  expect(out).toMatchObject({ sent: 200, uncertain: 200, notAttempted: 50, failed: 0 });
  const rec = calls.finish.at(-1);
  expect(rec.state).toBe('stopped');
  expect(rec.lines.filter((l) => l.outcome === 'accepted')).toHaveLength(200);
  expect(rec.lines.filter((l) => l.outcome === 'uncertain')).toHaveLength(200);
  expect(calls.finish.length).toBeGreaterThanOrEqual(2);                // saved after each chunk, not only at the end
  expect(calls.released).toBe(1);

  // [QA R2-8 / V2-11] the record cannot be saved after the first accepted chunk → no further chunk goes,
  // and the caller is told both what KicksCrew accepted and that the record is incomplete.
  const x = fakeIo({ ...big, auditFinish: async () => { throw new Error('db down'); } });
  const outX = await runKcSubmit({ user: admin, keys, dryRun: false, io: x.io });
  expect(x.calls.send).toHaveLength(1);
  expect(outX).toMatchObject({ sent: 200, notAttempted: 250, uncertain: 0, auditFailed: true });
  expect(outX.stopped).toMatch(/record/);
  expect(outX.lines.filter((l) => l.outcome === 'accepted')).toHaveLength(200);
  expect(outX.lines.filter((l) => l.outcome === 'not_attempted')).toHaveLength(250);
  // The row written BEFORE the send names every line, so what was attempted can be told apart.
  expect(x.calls.audit[0].result.lines).toHaveLength(450);
  // Only the LAST save fails: the send is complete, and the caller still learns the record is not.
  const lastOnly = fakeIo({ auditFinish: async (id, result) => { if (result.state !== 'sending') throw new Error('db down'); } });
  expect(await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: lastOnly.io })).toMatchObject({ sent: 1, auditFailed: true });
});

test('[QA R2-12 / R1-8 / V1-7] the read after a send starts AFTER the write — by order of starts, never by a clock', async () => {
  const KEY = 'kc_sync_e2e_fresh';
  let reads = 0; let release; const gate = new Promise((ok) => { release = ok; });
  let seller = [];                                                      // what KicksCrew holds; each read saves what it saw
  const savedBy = [];
  const io = { configured: () => true, pace: 0, product: async () => null, replace: async (rows) => { savedBy.push(rows.length); return { saved: rows.length, removed: 0 }; },
    list: async () => { reads += 1; const seen = [...seller]; if (reads === 1) await gate; return { rows: seen, total: seen.length }; } };
  try {
    const before = runKcSync({ by: 'page', key: KEY, io });             // a refresh in flight: it has already taken the pre-send answer
    const joined = runKcSync({ by: 'page2', key: KEY, io });            // an ordinary caller joins it
    while (reads < 1) await new Promise((ok) => setTimeout(ok, 5));     // the old read has taken its (pre-write) answer
    seller = [kl('1', 'AAA-001', '9', 1)];                              // the send writes
    // Two sends' reads asked for in the same instant as each other and as the old read began.
    const after1 = runKcSync({ by: 'send', key: KEY, io, fresh: true });
    const after2 = runKcSync({ by: 'send2', key: KEY, io, fresh: true });
    expect(after1).toBe(after2);                                        // ONE successor, shared
    release();
    await before; await joined;
    expect(await after1).toMatchObject({ state: 'ok', lastOk: { listings: 1 } });
    await after2;
    expect(reads).toBe(2);                                              // exactly one read after the write
    expect(savedBy).toEqual([0, 1]);                                    // …and it saved the post-write state last
    // Nothing running: a fresh call simply starts a read.
    expect(await runKcSync({ by: 'send3', key: KEY, io, fresh: true })).toMatchObject({ state: 'ok' }); expect(reads).toBe(3);
  } finally { release(); await setSetting(KEY, '', 'e2e'); }
});

test('[QA R2-1 / V2-1 / R1-5 / V1-5 / V1-6] the record of recent sends (real database): each line is held for an hour from ITS OWN write', async () => {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const ids = []; const model = `E2E-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const T = Date.now(); const ago = (min) => new Date(T - min * 60_000).toISOString();
  const ln = (size, outcome, at) => ({ key: `${kcStyleKey(model)}|${size}`, send: { model_no: model, size: String(size) }, outcome, ...(at ? { at } : {}) });
  const mine = async (now = T) => (await recentKcSendLines(60, now)).filter((l) => l?.send?.model_no === model).map((l) => `${l.send.size}:${l.outcome}`).sort();
  try {
    // A row created 70 minutes ago whose LATER chunk went out 58 minutes ago: that line is still held.
    ids.push(await startKcSubmission({ by: 'E2E', byId: 'admin', dryRun: false, items: [], result: { state: 'done', lines: [ln(5, 'accepted', ago(69)), ln(6, 'accepted', ago(58)), ln(7, 'uncertain', ago(59.9)), ln(8, 'failed', ago(10)), ln(9, 'pending')] } }));
    await pool.query("UPDATE kc_submissions SET created_at = now() - interval '70 minutes' WHERE id = $1", [ids[0]]);
    ids.push(await startKcSubmission({ by: 'E2E', byId: 'admin', dryRun: true, items: [], result: { lines: [ln(99, 'pending')] } }));   // a preview: never counted
    ids.push(await startKcSubmission({ by: 'E2E', byId: 'admin', dryRun: false, items: [], result: { state: 'done', lines: [ln(98, 'accepted', ago(5))] } }));
    await pool.query("UPDATE kc_submissions SET created_at = now() - interval '2 hours' WHERE id = $1", [ids[2]]);   // its row is older than any send can last
    expect(await mine()).toEqual(['6:accepted', '7:uncertain', '8:failed', '9:pending']);     // 5 is past its hour; 9 died with no time of its own
    // 61 seconds on: line 7 has had its hour; line 6 has not.
    expect(await mine(T + 61_000)).toEqual(['6:accepted', '8:failed', '9:pending']);
    expect(kcTargetKey(model, '5.0')).toBe(`${kcStyleKey(model)}|5`);
    // [QA V1-6] a checkpoint that saves NOTHING is a failure, not a success.
    await finishKcSubmission(ids[0], { state: 'done' });
    await expect(finishKcSubmission(-12345, { state: 'done' })).rejects.toThrow(/audit row is gone/);
  } finally { await pool.query('DELETE FROM kc_submissions WHERE id = ANY($1::bigint[])', [ids]); await pool.end(); }
});

test('[QA 12-01 R1-1 / V1-1] Shopify’s live answer, through the REAL reader and the send together: each variant once, of the product asked for, with a real quantity', async () => {
  const gid = 'gid://shopify/Product/1'; const title = 'Shoe (AAA-001)';
  const stock = [sv('AAA-001', '10', 1, '120.00', { product_id: gid, variant_id: 'gid://shopify/ProductVariant/1', product_title: title })];
  const node = (n, qty, size = '10') => ({ node: { id: `gid://shopify/ProductVariant/${n}`, sku: '', title: size, price: '120.00', ...(qty === undefined ? {} : { inventoryQuantity: qty }), selectedOptions: [{ name: 'Size', value: size }] } });
  const product = (edges, more = false, id = gid) => ({ ok: true, data: { product: { id, title, status: 'ACTIVE', variants: { pageInfo: { hasNextPage: more, endCursor: 'c' }, edges } } } });
  const run = async (pages) => {
    let n = 0;
    const x = fakeIo({ shopify: stock, listings: [], catalog: [ct('AAA-001', ['10'])], liveModel: async (m) => [kz(m, '10')],
      liveProduct: (id) => shopifyProductListingVariants(id, { run: async () => pages[Math.min(n++, pages.length - 1)] }) });
    let out = null; let err = null;
    try { out = await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: x.io }); } catch (e) { expect(isKcRefusal(e)).toBe(true); err = e; }
    return { out, err, sends: x.calls.send, saved: x.calls.saved };
  };
  // Controls: one variant with one pair; two DISTINCT variants of the size over two pages; an explicit zero.
  expect((await run([product([node(1, 1)])])).sends).toEqual([[{ model_no: 'AAA-001', size_system: 'US', size: '10', qty: 1, price: 120 }]]);
  expect((await run([product([node(1, 1)], true), product([node(2, 1)])])).sends[0][0].qty).toBe(2);
  const zero = await run([product([node(1, 0)])]); expect(zero.err.status).toBe(409); expect(zero.sends).toHaveLength(0);
  // Not evidence of stock → zero writes for the request, and our copy is left as it was.
  const bad = [
    [product([node(1, undefined), node(2, 1)])],                        // a variant with no inventoryQuantity (its neighbour must not go either)
    [product([node(1, true)])],                                         // `true` is not one pair
    [product([node(1, '1')])], [product([node(1, 1.5)])],
    [product([node(1, 1)], true), product([node(1, 1)])],               // the SAME variant on two pages would count twice
    [product([node(1, 1)], false, 'gid://shopify/Product/2')],          // an answer about another product
    [product([{ node: null }])], [product([{}])],
  ];
  for (const pages of bad) {
    const r = await run(pages);
    expect(r.err.status).toBe(502); expect(r.err.message).toMatch(/Nothing was sent/); expect(r.sends).toHaveLength(0); expect(r.saved).toHaveLength(0);
  }
  // The reader itself (it is also what the listings watcher replaces a product's copy with).
  let n = 0; const twice = [product([node(1, 1)], true), product([node(1, 1)])];
  expect((await shopifyProductListingVariants(gid, { run: async () => twice[n++] })).error).toMatch(/could not be read/);
  const other = await shopifyProductListingVariants(gid, { run: async () => product([node(1, 1)], false, 'gid://shopify/Product/2') });
  expect(other.error).toMatch(/different product/); expect(other.variants).toBeUndefined(); expect(other.gone).toBeUndefined();
  expect((await shopifyProductListingVariants(gid, { run: async () => product([node(1, true)]) })).variants[0].qty).toBeNull();
});

test('[QA 12-01 R1-2 / V1-2 / R1-3 / V1-3] a listing that cannot be placed on ONE US size stops the send; every spelling of the shoe’s code is read live', async () => {
  const row = (o = {}) => ({ id: '5', model_no: 'AAA-001', size: '10', size_system: 'US', size_values: [{ size: '10', size_system: 'US' }, { size: '9', size_system: 'UK' }], qty: 2, price: 100, ...o });
  const read = (data) => kcModelListings('AAA-001', { transport: async () => ({ status: 200, json: { code: 0, data } }) });
  // Its own fields say US 10, its conversions say US 11.
  await expect(read([row({ size_values: [{ size: '11', size_system: 'US' }] })])).rejects.toThrow(/US size/);
  // Two different US entries in the conversions.
  await expect(read([row({ size: '9', size_system: 'UK', size_values: [{ size: '10', size_system: 'US' }, { size: '10.5', size_system: 'US' }] })])).rejects.toThrow(/US size/);
  // A UK listing HOLDING stock with no US conversion: it may be the very size being written.
  await expect(read([row({ size: '9', size_system: 'UK', size_values: [{ size: '9', size_system: 'UK' }] })])).rejects.toThrow(/US size/);
  // Controls: a UK listing WITH its US conversion; the same US size written two ways; an empty UK size.
  expect((await read([row({ size: '9', size_system: 'UK' })]))[0]).toMatchObject({ us_size: '10', qty: 2 });
  expect(await read([row({ size_values: [{ size: '10.0', size_system: 'US' }] })])).toHaveLength(1);
  expect(await read([row({ id: undefined, size: '9', size_system: 'UK', size_values: [{ size: '9', size_system: 'UK' }], qty: 0, price: 0 })])).toHaveLength(1);
  expect(kcUsSizes(row({ size_values: [{ size: '11', size_system: 'US' }] })).sort()).toEqual(['10', '11']);
  // Through the send, with the real reader: zero writes.
  const viaReader = (data) => fakeIo({ liveModel: (m) => kcModelListings(m, { transport: async () => ({ status: 200, json: { code: 0, data } }) }) });
  const open10 = row({ id: undefined, qty: 0, price: 0 });
  for (const data of [[open10, row({ size_values: [{ size: '11', size_system: 'US' }] })], [open10, row({ size: '9', size_system: 'UK', size_values: [{ size: '9', size_system: 'UK' }] })]]) {
    const x = viaReader(data);
    expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: x.io }))).status).toBe(502);
    expect(x.calls.send).toHaveLength(0);
  }
  expect(await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: viaReader([open10]).io })).toMatchObject({ sent: 1 });   // control
  // KicksCrew's live answer must SHOW the size as open: an answer without that size, or with it twice, sends nothing.
  for (const rows of [[], [kz('AAA-001', '9')], [kz('AAA-001', '10'), kz('AAA-001', '10.0')]]) {
    const x = fakeIo({ liveModel: async () => rows });
    const e = await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: x.io }));
    expect(e.status).toBe(409); expect(e.extra.skipped.at(-1).why).toMatch(/did not show this size as open/); expect(x.calls.send).toHaveLength(0);
  }

  // [R1-3 / V1-3] "(924453-405-24)" with our style 924453-405: ONE shoe, one code — and both spellings are read live.
  const year = { shopify: [sv('924453-405', '9', 1, '120.00', { product_title: 'Nike Air VaporMax Plus (924453-405-24)' })], listings: [], catalog: [ct('924453-405', ['9'])] };
  const cmp = kcCompare(year);
  expect(cmp.rows[0]).toMatchObject({ status: 'not_listed', can_send: true, multi: false });
  expect(cmp.rows[0].codes.map(kcStyleKey).sort()).toEqual(['924453405', '92445340524']);
  // The seller already holds size 9 under the SUFFIXED spelling (listed since the preview) → nothing is written.
  const held = fakeIo({ ...year, liveModel: async (m) => (kcStyleKey(m) === '92445340524' ? [kl('5', '924453-405-24', '9', 1)] : [kz(m, '9')]) });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['924453405|9'], dryRun: false, io: held.io }))).status).toBe(409);
  expect(held.calls.send).toHaveLength(0); expect(held.calls.liveModels.map(kcStyleKey).sort()).toEqual(['924453405', '92445340524']);
  // Control: KicksCrew answers the unknown spelling with an empty list (as the real API does) → the size goes, under the real model.
  const free = fakeIo({ ...year, liveModel: async (m) => (kcStyleKey(m) === '92445340524' ? [] : [kz(m, '9')]) });
  expect(await runKcSubmit({ user: admin, keys: ['924453405|9'], dryRun: false, io: free.io })).toMatchObject({ sent: 1 });
  expect(free.calls.send[0][0]).toMatchObject({ model_no: '924453-405', size: '9' });
});

test('[QA 12-01 R1-4 / V1-4 / R1-10] two answers for one line, or an error about another size system, settle nothing — and any error list can be shown', async () => {
  const line = (size) => ({ key: `AAA001|${size}`, send: { model_no: 'AAA-001', size_system: 'US', size, qty: 1, price: 100 }, outcome: 'pending' });
  const a10 = ack({ model_no: 'AAA-001', size: '10', qty: 1, price: 100 }); const a9 = ack({ model_no: 'AAA-001', size: '9', qty: 1, price: 100 });
  const ok = (data, errors = []) => ({ status: 200, ok: true, readable: true, data, errors });
  const read = (lines, r) => { const out = kcReadAnswer(lines, r); return [lines.map((l) => l.outcome), out.stop]; };
  // Acknowledged AND refused: uncertain, and the send stops.
  expect(read([line('9'), line('10')], ok([a9, a10], [{ model_no: 'AAA-001', size: '10', message: 'rejected' }]))).toEqual([['accepted', 'uncertain'], true]);
  // An error naming UK 10 is not about the US 10 that was sent.
  expect(read([line('10')], ok([], [{ model_no: 'AAA-001', size: '10', size_system: 'UK', message: 'no' }]))).toEqual([['uncertain'], true]);
  expect(read([line('10')], ok([], [{ model_no: 'AAA-001', size: '10', size_system: 'us', message: 'no' }]))).toEqual([['failed'], false]);   // the ordinary named refusal
  expect(read([line('10')], ok([], [{ model_no: 'AAA-001', size: '10', message: 'no' }]))).toEqual([['failed'], false]);
  expect(read([line('10')], ok([], [null, 'text', 7, { item: { model_no: 'AAA-001', size: '' } }]))).toEqual([['uncertain'], true]);
  // Through the send, 201 lines: the disputed line stops it — chunk two never goes, and it is HELD next time.
  const many = Array.from({ length: 201 }, (_, i) => sv(`BLK-${String(i).padStart(4, '0')}`, '9', 1));
  const big = { shopify: many, listings: [], catalog: many.map((v) => ct(v.style, ['9'])), liveModel: async (m) => [kz(m, '9')] };
  const keys = many.map((v) => `${kcStyleKey(v.style)}|9`);
  const x = fakeIo({ ...big, send: async (items) => ({ ...okAnswer(items), errors: [{ model_no: items[0].model_no, size: '9', message: 'rejected' }] }) });
  const out = await runKcSubmit({ user: admin, keys, dryRun: false, io: x.io });
  expect(x.calls.send).toHaveLength(1);
  expect(out).toMatchObject({ sent: 199, uncertain: 1, failed: 0, notAttempted: 1 });
  // The UK-named error: uncertain → the next send, on an empty read, does not write it again.
  const first = fakeIo({ send: async () => ok([], [{ model_no: 'AAA-001', size: '10', size_system: 'UK', message: 'no' }]) });
  expect(await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: first.io })).toMatchObject({ sent: 0, failed: 0, uncertain: 1 });
  const lines = first.calls.finish.at(-1).lines;
  expect(Number.isFinite(Date.parse(lines[0].at))).toBe(true);          // [R1-5 / V1-5] each line carries the time of ITS write
  const again = fakeIo({ recent: async () => lines });
  expect((await refusal(runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: again.io }))).status).toBe(409);
  expect(again.calls.send).toHaveLength(0);
  // [R1-10] whatever `errors` holds, the page gets { message } objects it can print.
  expect(kcErrorList([null, undefined, 'plain', 7, { message: 'm' }, { error: 'e' }, { code: 3 }]).every((e) => typeof e.message === 'string' && e.message)).toBe(true);
  expect(kcErrorList(null)).toEqual([]); expect(kcErrorList('x')).toEqual([]);
  const nul = fakeIo({ send: async () => ok([], [null]) });
  const outN = await runKcSubmit({ user: admin, keys: ['AAA001|10'], dryRun: false, io: nul.io });
  expect(outN).toMatchObject({ uncertain: 1 });
  expect(outN.errors.length).toBeGreaterThan(0); expect(outN.errors.every((e) => e && typeof e.message === 'string')).toBe(true);
  expect(() => outN.errors.slice(0, 5).map((e) => (typeof e === 'string' ? e : e?.message || JSON.stringify(e ?? 'error'))).join(' · ')).not.toThrow();   // the page's own expression
});

test('[QA 12-01 R1-6 / V1-9 / R1-7 / V1-8] our Shopify copy: nothing is saved by a send that failed its read, nothing lands after it answered, and a save that fails is not swallowed', async () => {
  const two = { shopify: [sv('AAA-001', '10', 2), sv('CCC-003', '8', 1)], listings: [], catalog: [ct('AAA-001', ['10']), ct('CCC-003', ['8'])], liveModel: async (m) => [kz(m, kcStyleKey(m) === 'AAA001' ? '10' : '8')] };
  const keys = ['AAA001|10', 'CCC003|8'];
  // One product's read fails at once; its sibling's read is still out. The request must not
  // answer until the sibling is back — and must save NEITHER (the claim is released after).
  let letGo; const gate = new Promise((ok) => { letGo = ok; });
  const order = [];
  const x = fakeIo({ ...two,
    liveProduct: async (id) => { if (id === 'p-AAA-001') throw new Error('socket hang up'); await gate; order.push('sibling back'); return { variants: two.shopify.filter((v) => v.product_id === id).map(liveShape) }; },
    release: async () => { order.push('released'); } });
  let settled = false;
  const p = refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: x.io })).then((e) => { settled = true; return e; });
  await new Promise((ok) => setTimeout(ok, 40));
  expect(settled).toBe(false);                                          // still waiting for the sibling
  letGo();
  expect((await p).status).toBe(502);
  expect(order).toEqual(['sibling back', 'released']);                  // the worker finished BEFORE the claim was let go
  expect(x.calls.saved).toHaveLength(0); expect(x.calls.send).toHaveLength(0);
  expect(x.calls.requeued.sort()).toEqual(['p-AAA-001', 'p-CCC-003']);  // [QA 12-01 R2-2] …and both products are queued to be read again
  // A later request that confirms the deletion saves it — and nothing of the first can follow it.
  const y = fakeIo({ ...two, liveProduct: async () => ({ gone: true }) });
  await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: y.io }));
  expect(y.calls.saved.sort()).toEqual([['p-AAA-001', 0], ['p-CCC-003', 0]]);
  await new Promise((ok) => setTimeout(ok, 20)); expect(x.calls.saved).toHaveLength(0);
  // The claim was lost during the read → nothing is saved either (an older answer must not overwrite a newer one).
  const lost = fakeIo({ ...two, hold: async () => false, heldSave: async () => false });
  expect((await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: lost.io }))).status).toBe(409);
  expect(lost.calls.saved).toHaveLength(0); expect(lost.calls.send).toHaveLength(0);

  // [R1-7 / V1-8] Shopify confirms a deletion (or a size's removal) and our copy cannot be updated:
  // the caller is told so in its own words, the product is queued to be read again, nothing is sent.
  for (const live of [async () => ({ gone: true }), async (id) => ({ variants: id === 'p-AAA-001' ? [] : two.shopify.filter((v) => v.product_id === id).map(liveShape) })]) {
    const z = fakeIo({ ...two, liveProduct: live, saveProduct: async (id) => { if (id === 'p-AAA-001') throw new Error('db down'); } });
    const e = await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: z.io }));
    expect(e.status).toBe(500); expect(e.message).toMatch(/our copy of 1 product could not be updated/); expect(e.message).toMatch(/Nothing was sent/);
    expect(e.extra.copyNotUpdated).toEqual(['p-AAA-001']);
    expect(z.calls.requeued).toEqual(['p-AAA-001']); expect(z.calls.send).toHaveLength(0); expect(z.calls.released).toBe(1);
  }
});

test('[QA 12-01 R2-1 / R2-2 / V2-1 / R2-3 / V2-2] KicksCrew is read LAST; what Shopify confirmed is kept even if that read fails; a sender that was taken over saves nothing more', async () => {
  const two = { shopify: [sv('AAA-001', '10', 1), sv('CCC-003', '8', 1)], listings: [], catalog: [ct('AAA-001', ['10']), ct('CCC-003', ['8'])] };
  const keys = ['AAA001|10', 'CCC003|8'];
  const slot = (m) => kz(m, kcStyleKey(m) === 'AAA001' ? '10' : '8');
  // [R2-1] KicksCrew's own app fills the slot WHILE our Shopify copy is being saved: the
  // KicksCrew read comes after the saves, sees it, and the existing listing is not touched.
  const seller = new Map();
  const x = fakeIo({ ...two,
    saveProduct: async (id) => { if (id === 'p-AAA-001') seller.set('AAA-001|10', { qty: 2, price: 155 }); },
    liveModel: async (m) => (seller.has(`${m}|10`) ? [kl('other', m, '10', seller.get(`${m}|10`).qty, seller.get(`${m}|10`).price)] : [slot(m)]) });
  const out = await runKcSubmit({ user: admin, keys, dryRun: false, io: x.io });
  expect(x.calls.send).toEqual([[{ model_no: 'CCC-003', size_system: 'US', size: '8', qty: 1, price: 120 }]]);   // only the size that is still open
  expect(seller.get('AAA-001|10')).toEqual({ qty: 2, price: 155 });
  expect(out.skipped.map((s) => s.key)).toContain('AAA001|10');
  const firstKc = x.calls.order.findIndex((o) => o.startsWith('kc ')); const lastSave = x.calls.order.map((o) => o.startsWith('save ')).lastIndexOf(true);
  expect(lastSave).toBeGreaterThanOrEqual(0); expect(firstKc).toBeGreaterThan(lastSave);       // every save BEFORE the first KicksCrew read

  // [R2-2 / V2-1] Shopify confirms a deletion (or a removed size); then the KicksCrew read fails.
  // Nothing is sent — and the confirmed change has ALREADY reached our copy.
  for (const live of [async (id) => (id === 'p-CCC-003' ? { gone: true } : { variants: two.shopify.filter((v) => v.product_id === id).map(liveShape) }),
    async (id) => ({ variants: id === 'p-CCC-003' ? [] : two.shopify.filter((v) => v.product_id === id).map(liveShape) })]) {
    const y = fakeIo({ ...two, liveProduct: live, liveModel: async () => { throw new Error('KicksCrew listings for AAA-001: 503'); } });
    const e = await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: y.io }));
    expect(e.status).toBe(502); expect(y.calls.send).toHaveLength(0);
    expect(y.calls.saved).toContainEqual(['p-CCC-003', 0]); expect(y.calls.saved).toContainEqual(['p-AAA-001', 1]);
  }

  // [R2-3 / V2-2] A is saving its first product when its claim goes stale and B takes over. B
  // confirms the second product is gone and saves that. A resumes: it must write NOTHING more.
  let owner = null; let expired = false; const store = new Map([['p-AAA-001', 1], ['p-CCC-003', 1]]);
  let letA; const gate = new Promise((ok) => { letA = ok; }); let aBlocked; const blocked = new Promise((ok) => { aBlocked = ok; });
  const shared = (name) => ({
    ...two, liveModel: async (m) => [slot(m)],
    claim: async (t) => { if (owner && !expired) return false; owner = t; expired = false; return true; },
    hold: async (t) => owner === t, release: async (t) => { if (owner === t) owner = null; },
    liveProduct: async (id) => (name === 'B' ? { gone: true } : { variants: two.shopify.filter((v) => v.product_id === id).map(liveShape) }),
    saveProduct: async (id) => { if (name === 'A' && id === 'p-AAA-001') { aBlocked(); await gate; } },
    heldSave: async (id, t) => { if (owner !== t) return false; store.set(id, name === 'B' ? 0 : 1); return true; },   // the check and the write are one step, as in the database
  });
  const A = fakeIo(shared('A')); const B = fakeIo(shared('B'));
  const runA = refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: A.io }));
  await blocked;
  expired = true;                                                       // 181 seconds pass
  const eB = await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: B.io }));   // B: both gone → saved, nothing to send
  expect(eB.status).toBe(409); expect([...store]).toEqual([['p-AAA-001', 0], ['p-CCC-003', 0]]);
  letA();
  const eA = await runA;
  expect(eA.status).toBe(409); expect(eA.message).toMatch(/another send has started/);
  expect([...store]).toEqual([['p-AAA-001', 0], ['p-CCC-003', 0]]);     // B's deletions survive everything A did after
  expect(A.calls.saved).toHaveLength(0); expect(A.calls.send).toHaveLength(0); expect(B.calls.send).toHaveLength(0);
  expect(A.calls.order.filter((o) => o.startsWith('save '))).toEqual(['save p-AAA-001']);   // A never even tried the second product
  // [QA 12-01 R3-1 / V3-1] …and everything A read but could not save is handed to the watcher —
  // B need not have picked the same products.
  expect(A.calls.requeued.sort()).toEqual(['p-AAA-001', 'p-CCC-003']);

  // Disjoint selections: A picked two products Shopify says are gone; it is taken over by a
  // send for something else before it can save either. Zero writes by A, both queued.
  const goneBoth = fakeIo({ ...two, liveProduct: async () => ({ gone: true }), heldSave: async () => false });
  const eG = await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: goneBoth.io }));
  expect(eG.status).toBe(409); expect(goneBoth.calls.saved).toHaveLength(0); expect(goneBoth.calls.send).toHaveLength(0);
  expect(goneBoth.calls.requeued.sort()).toEqual(['p-AAA-001', 'p-CCC-003']);
  // A database error on one save, then "no longer the holder" on the next: both queued.
  let n = 0;
  const errThenLost = fakeIo({ ...two, liveProduct: async () => ({ gone: true }),
    saveProduct: async () => { n += 1; if (n === 1) throw new Error('db down'); }, heldSave: async () => false });
  const eL = await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: errThenLost.io }));
  expect(eL.status).toBe(409); expect(errThenLost.calls.saved).toHaveLength(0);
  expect(errThenLost.calls.requeued.sort()).toEqual(['p-AAA-001', 'p-CCC-003']);
  // One saved, the other failed: only the unsaved one is queued (the saved one is already right).
  const oneFails = fakeIo({ ...two, liveProduct: async () => ({ gone: true }), saveProduct: async (id) => { if (id === 'p-CCC-003') throw new Error('db down'); } });
  expect((await refusal(runKcSubmit({ user: admin, keys, dryRun: false, io: oneFails.io }))).status).toBe(500);
  expect(oneFails.calls.saved).toEqual([['p-AAA-001', 0]]); expect(oneFails.calls.requeued).toEqual(['p-CCC-003']);
  // Everything saved: nothing is queued.
  const clean = fakeIo({ ...two, liveModel: async (m) => [slot(m)] });
  expect(await runKcSubmit({ user: admin, keys, dryRun: false, io: clean.io })).toMatchObject({ sent: 2 }); expect(clean.calls.requeued).toEqual([]);
});

test('[QA 12-01 R2-3 / V2-2] the Shopify copy is replaced only while the send claim is the caller’s (real database, one transaction)', async () => {
  const mine = `e2e-${crypto.randomUUID()}`; const other = `e2e-${crypto.randomUUID()}`; const pid = `e2e-kc-${crypto.randomUUID()}`;
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const before = (await pool.query("SELECT value FROM app_settings WHERE key = 'kc_send_claim'")).rows[0]?.value ?? null;
  test.skip(!!before, 'a real send holds the claim right now');
  const v = (n, qty) => ({ variantId: `${pid}-v${n}`, productId: pid, productTitle: 'E2E shoe (E2E-000)', status: 'ACTIVE', sku: '', size: String(8 + n), price: '100.00', qty, style: 'E2E-000' });
  const stored = async () => (await pool.query('SELECT variant_id, qty FROM shopify_listing_variants WHERE product_id = $1 ORDER BY variant_id', [pid])).rows.map((r) => `${r.variant_id.slice(-2)}:${r.qty}`);
  try {
    expect(await claimKcSend(mine)).toBe(true);
    expect(await replaceShopifyListingProductHeld(mine, pid, [v(1, 1), v(2, 3)])).toMatchObject({ held: true, changed: 2, removed: 0 });
    expect(await stored()).toEqual(['v1:1', 'v2:3']);
    // Not the holder: nothing is written, nothing is removed.
    expect(await replaceShopifyListingProductHeld(other, pid, [])).toEqual({ held: false, changed: 0, removed: 0 });
    expect(await replaceShopifyListingProductHeld(other, pid, [v(1, 9)])).toEqual({ held: false, changed: 0, removed: 0 });
    expect(await stored()).toEqual(['v1:1', 'v2:3']);
    // The holder: a size that is gone leaves the copy; a deleted product leaves it whole.
    expect(await replaceShopifyListingProductHeld(mine, pid, [v(1, 0)])).toMatchObject({ held: true, changed: 1, removed: 1 });
    expect(await stored()).toEqual(['v1:0']);
    expect(await replaceShopifyListingProductHeld(mine, pid, [])).toMatchObject({ held: true, removed: 1 });
    expect(await stored()).toEqual([]);
    // Taken over (the claim went stale): the first sender's save no longer lands.
    await pool.query("UPDATE app_settings SET updated_at = now() - interval '4 minutes' WHERE key = 'kc_send_claim'");
    expect(await claimKcSend(other)).toBe(true);
    expect(await replaceShopifyListingProductHeld(mine, pid, [v(1, 5)])).toEqual({ held: false, changed: 0, removed: 0 });
    expect(await stored()).toEqual([]);
  } finally {
    await pool.query('DELETE FROM shopify_listing_variants WHERE product_id = $1', [pid]);
    await releaseKcSend(other); await releaseKcSend(mine); await pool.end();
  }
});

test('[QA 12-01 R2-4 / V2-3] a read has not ended while one of its catalogue workers is still out — a send’s fresh read cannot be overwritten by it', async () => {
  const KEY = 'kc_sync_e2e_workers';
  const catalogue = new Map(); let active = 0; let most = 0; let run = 0;
  let letOld; const gate = new Promise((ok) => { letOld = ok; }); let oldOut; const out = new Promise((ok) => { oldOut = ok; });
  const io = {
    configured: () => true, pace: 0, list: async () => { run += 1; return { rows: [], total: 0 }; }, replace: async () => ({ saved: 0, removed: 0 }),
    wanted: async () => [{ style_key: 'HQ4614101', model_no: 'HQ4614-101' }, { style_key: 'FAIL001', model_no: 'FAIL-001' }],
    product: async (m) => {
      const mine = run; active += 1; most = Math.max(most, active);
      try {
        if (mine === 1 && m === 'HQ4614-101') { oldOut(); await gate; return { found: true, model_no: m, title: 'old', gender: 'mens', sizes: [{ us: '9' }] }; }   // the OLD read's slow answer
        return { found: true, model_no: m, title: 'new', gender: 'mens', sizes: [{ us: '9' }, { us: '10' }] };
      } finally { active -= 1; }
    },
    saveCatalog: async (row) => { if (run === 1 && row.model_no === 'FAIL-001') throw new Error('db blip'); catalogue.set(row.style_key, row.sizes.map((z) => z.us).join(',')); },
  };
  try {
    const first = runKcSync({ by: 'page', key: KEY, io });              // one worker's save fails while its sibling is still out
    await out;
    const fresh = runKcSync({ by: 'send', key: KEY, io, fresh: true }); // a send asks for its read
    await new Promise((ok) => setTimeout(ok, 40));
    expect(run).toBe(1);                                                // …which has NOT started: the old read is not over
    letOld();
    expect(await first).toMatchObject({ state: 'error' });
    expect(await fresh).toMatchObject({ state: 'ok' });
    expect(run).toBe(2); expect(most).toBeLessThanOrEqual(2);           // never more than two lookups at once
    expect(catalogue.get('HQ4614101')).toBe('9,10');                    // the fresh read's chart is the one that stays
  } finally { letOld(); await setSetting(KEY, '', 'e2e'); }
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
    const body = await r.json();
    expect(r.status()).toBe(503); expect(body.error).toMatch(/switched off/); expect(body.nothingSent).toBe(true);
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

test('[QA 12-01 R3-2 / V3-2 / R2-5] a send whose answer is lost says the outcome is NOT KNOWN; only the server’s own refusal says “Not sent” — and both stay through a refresh', async ({ page }) => {
  // What the page may claim, as a rule.
  expect(kcSendFailure(new TypeError('Failed to fetch'))).toEqual({ sure: false, message: 'Failed to fetch' });
  expect(kcSendFailure(Object.assign(new Error('Request failed (502)'), { status: 502, data: {} })).sure).toBe(false);
  expect(kcSendFailure(Object.assign(new Error('broke part-way'), { status: 502, data: { ok: false, error: 'broke part-way' } })).sure).toBe(false);
  expect(kcSendFailure(Object.assign(new Error('Another send'), { status: 409, data: { ok: false, nothingSent: true } }))).toEqual({ sure: true, message: 'Another send' });
  expect(kcSendFailure(Object.assign(new Error('x'), { data: { nothingSent: 'yes' } })).sure).toBe(false);
  // [QA 12-01 R4-1 / V4-1] an answer cut off after its 200 headers reaches the page as `{}`: not a result.
  for (const cut of [{}, null, undefined, { ok: true }, { ok: true, dryRun: false, items: [] }, { ok: true, dryRun: true, items: [], lines: [], sent: 0, failed: 0, uncertain: 0, notAttempted: 0 }, { ok: true, dryRun: false, items: [], lines: [], sent: '1', failed: 0, uncertain: 0, notAttempted: 0 }]) expect(kcSendResultOk(cut)).toBe(false);
  expect(kcSendResultOk({ ok: true, dryRun: false, items: [{}], lines: [{}], sent: 1, failed: 0, uncertain: 0, notAttempted: 0 })).toBe(true);

  // [QA 12-01 R4-2 / V4-2] every refusal the endpoint makes before the submit service runs is
  // marked — the rate limit included (the real handler and limiter, called in this process).
  expect(process.env.KC_SEND).not.toBe('on');
  const call = async (over = {}) => {
    const out = { status: 0, body: null, headers: {} };
    const res = { statusCode: 200, setHeader(k, v) { out.headers[k] = v; }, end(payload) { out.status = this.statusCode; out.body = JSON.parse(payload); } };
    await submitHandler({ method: 'POST', url: over.url || `/api/kickscrew/submit-e2e-${crypto.randomUUID()}`, headers: over.headers ?? tok('admin'), socket: { remoteAddress: '203.0.113.9' }, body: over.body ?? { dryRun: true, keys: [] }, ...(over.method ? { method: over.method } : {}) }, res);
    return out;
  };
  const lower = (h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  expect(await call({ method: 'GET' })).toMatchObject({ status: 405, body: { ok: false, nothingSent: true } });
  expect(await call({ headers: {} })).toMatchObject({ status: 401, body: { ok: false, nothingSent: true } });
  expect(await call({ headers: lower(tok('warehouse')) })).toMatchObject({ status: 403, body: { ok: false, nothingSent: true } });
  expect(await call({ headers: lower(tok('admin')), body: { dryRun: false, keys: ['AAA001|10'] } })).toMatchObject({ status: 503, body: { nothingSent: true, error: expect.stringMatching(/switched off/) } });
  expect(await call({ headers: lower(tok('admin')), body: { dryRun: true, keys: [] } })).toMatchObject({ status: 400, body: { nothingSent: true } });
  expect(await call({ headers: lower(tok('admin')), body: { dryRun: true, keys: ['A|1'], pct: 9 } })).toMatchObject({ status: 400, body: { nothingSent: true } });
  // Twelve previews use up the route's allowance; the SEND that follows is refused by the limiter, marked.
  const url = `/api/kickscrew/submit-e2e-${crypto.randomUUID()}`;
  for (let i = 0; i < 12; i++) expect((await call({ url, headers: lower(tok('admin')) })).status).toBe(400);
  const limited = await call({ url, headers: lower(tok('admin')), body: { dryRun: false, keys: ['AAA001|10'] } });
  expect(limited).toMatchObject({ status: 429, body: { ok: false, nothingSent: true, error: 'Rate limit exceeded.' } });
  expect(kcSendFailure(Object.assign(new Error(limited.body.error), { status: 429, data: limited.body }))).toEqual({ sure: true, message: 'Rate limit exceeded.' });
  // [QA 12-01 R5-2 / V5-1] the privilege lookup itself fails (the database times out): the
  // service was never entered → a marked refusal, not "it is not known".
  const direct = async (deps, body = { dryRun: false, keys: ['AAA001|10'] }) => {
    const out = { status: 0, body: null }; let entered = 0;
    const res = { statusCode: 200, setHeader() {}, end(payload) { out.status = this.statusCode; out.body = JSON.parse(payload); } };
    await kcSubmitHandle({ method: 'POST', url: `/api/kickscrew/submit-e2e-${crypto.randomUUID()}`, headers: lower(tok('ph_team')), socket: { remoteAddress: '203.0.113.9' }, body }, res,
      { sendOn: () => true, submit: async (a) => { entered += 1; return deps.submit(a); }, privilege: deps.privilege || (async () => true) });
    return { ...out, entered };
  };
  const noLookup = await direct({ privilege: async () => { throw new Error('Connection terminated due to connection timeout'); }, submit: async () => ({ ok: true }) });
  expect(noLookup).toMatchObject({ status: 500, entered: 0, body: { ok: false, nothingSent: true } });
  expect(noLookup.body.error).toMatch(/Nothing was sent/);
  expect(await direct({ privilege: async () => false, submit: async () => ({ ok: true }) })).toMatchObject({ status: 403, entered: 0, body: { nothingSent: true } });
  // Controls. A whole answer is passed on untouched; a failure INSIDE a real send is NOT marked; inside a preview it is.
  expect(await direct({ submit: async () => ({ ok: true, dryRun: false, items: [], lines: [], sent: 0, failed: 0, uncertain: 0, notAttempted: 0 }) })).toMatchObject({ status: 200, entered: 1, body: { ok: true } });
  const broke = await direct({ submit: async () => { throw new Error('socket hang up'); } });
  expect(broke).toMatchObject({ status: 502, entered: 1 }); expect(broke.body.nothingSent).toBeUndefined(); expect(broke.body.error).toMatch(/not known/);
  expect(await direct({ submit: async () => { throw new Error('boom'); } }, { dryRun: true, keys: ['AAA001|10'] })).toMatchObject({ status: 502, body: { nothingSent: true } });

  // The screen, with every KicksCrew endpoint answered by the test (nothing reaches a server).
  const cmp = kcCompare({ shopify: [sv('AAA-001', '9', 1), sv('AAA-001', '10', 2, '119.20')], listings: [kl('1', 'AAA-001', '9', 1)], catalog: [ct('AAA-001', ['9', '10'])] });
  let mode = 'lost'; let listingReads = 0; let sendRequests = 0; let letHeld = null;
  const WHOLE = { ok: true, dryRun: false, pct: 100, items: [{ key: 'AAA001|10' }], skipped: [], sent: 1, failed: 0, uncertain: 0, notAttempted: 0, stopped: null, auditFailed: false, errors: [], lines: [{ key: 'AAA001|10', outcome: 'accepted' }] };
  await page.route('**/api/kickscrew/listings', (route) => {
    if (route.request().method() === 'GET') listingReads += 1;
    return route.fulfill({ json: route.request().method() === 'GET'
      ? { ok: true, rows: cmp.rows, summary: cmp.summary, sync: { state: 'ok', lastOk: { at: now(), by: 'e2e', listings: 1 } }, configured: true, sendEnabled: true, auto: false, shopifyVariants: 2 }
      : { ok: true, started: true } });
  });
  await page.route('**/api/kickscrew/submit', (route) => {
    const body = route.request().postDataJSON();
    if (body.dryRun !== false) return route.fulfill({ json: { ok: true, dryRun: true, pct: 100, ...kcSubmitPlan(cmp.rows, body.keys) } });
    sendRequests += 1;
    if (mode === 'held') return new Promise((ok) => { letHeld = (whole) => { route.fulfill({ status: 200, contentType: 'application/json', body: whole ? JSON.stringify(WHOLE) : '{"ok":true,"dryRun":false,"items":[' }).then(ok); }; });   // the answer is still out
    if (mode === 'lost') return route.abort('connectionreset');         // KicksCrew may well have accepted it; the answer never arrives
    if (mode === 'cut') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"dryRun":false,"items":[{"key":"AAA001|10"' });   // 200, then the body breaks off
    if (mode === 'whole') return route.fulfill({ json: WHOLE });
    return route.fulfill({ status: 409, json: { ok: false, nothingSent: true, error: 'Another send to KicksCrew is running. Wait for it to finish, then preview again.' } });
  });
  page.on('dialog', (d) => d.accept());
  await loginAs(page, 'admin');
  await page.goto('/kickscrew?tab=missing');
  const send = async () => {
    await page.locator('[data-kc-submit] input[type=checkbox]').check();
    await page.getByRole('button', { name: /^Preview/ }).click();
    await page.getByRole('button', { name: /Send 1 to KicksCrew/ }).click();
  };
  await send();
  const alert = page.locator('[data-kc-send-error]');
  await expect(alert).toContainText('It is not known whether this was sent');
  await expect(alert).toContainText('Do not send them again');
  await expect(alert).not.toContainText('Not sent.');
  // A refresh of the page's data does not take the message away.
  const before = listingReads;
  await page.getByRole('button', { name: /Re-read now/ }).click();
  await expect.poll(() => listingReads).toBeGreaterThan(before);
  await expect(alert).toContainText('It is not known whether this was sent');
  // A refusal the server made before any write: its own words, under "Not sent".
  mode = 'refused';
  await send();
  await expect(alert).toContainText('Not sent.'); await expect(alert).toContainText('Another send to KicksCrew is running');
  await expect(alert).not.toContainText('not known');
  await page.getByRole('button', { name: /Re-read now/ }).click();
  await expect(alert).toContainText('Not sent.');
  await alert.getByRole('button', { name: 'Dismiss' }).click();
  await expect(alert).toHaveCount(0);
  // [QA 12-01 R4-1 / V4-1] a 200 whose body breaks off: the page stays up and says the outcome is not known.
  mode = 'cut';
  await send();
  await expect(alert).toContainText('It is not known whether this was sent'); await expect(alert).toContainText('cut off');
  await expect(page.locator('[data-kc-result]')).toHaveCount(0);
  await expect(page.locator('[data-kc-plan]')).toHaveCount(0);          // the preview is closed
  await page.getByRole('button', { name: /Re-read now/ }).click();
  await expect(alert).toContainText('It is not known whether this was sent');
  await expect(page.locator('[data-kc-table]')).toBeVisible();          // the screen is still usable
  // …and a whole answer still shows as the result.
  mode = 'whole';
  await send();
  await expect(page.locator('[data-kc-result]')).toContainText('KicksCrew accepted 1 of 1 listing');
  await expect(alert).toHaveCount(0);
  // [QA 12-01 R5-1] while a send's answer is still out, NOTHING can start a second one: not Send
  // again, and not by way of Re-read or Preview handing the button back.
  mode = 'held'; const sentBefore = sendRequests;
  await send();
  const sendBtn = page.getByRole('button', { name: /Sending…/ });
  await expect(sendBtn).toBeDisabled();
  await expect(page.getByRole('button', { name: /Re-read now/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Preview/ })).toBeDisabled();
  await sendBtn.click({ force: true }).catch(() => {});
  expect(sendRequests).toBe(sentBefore + 1);                            // exactly one request went out
  letHeld();                                                            // …and its answer arrives cut off
  await expect(alert).toContainText('It is not known whether this was sent');
  await expect(page.getByRole('button', { name: /Re-read now/ })).toBeEnabled();
  expect(sendRequests).toBe(sentBefore + 1);

  // [QA 12-01 R7-3 / V7-3] a slow OLDER listings answer arriving after a newer one does not put
  // a line back. (The page is idle here: one read is held, a second is started and answered.)
  {
    let heldRead = null; let gone = false;
    await page.route('**/api/kickscrew/listings', (route) => {
      if (route.request().method() !== 'GET') return route.fulfill({ json: { ok: true, started: true } });
      const body = (rows) => ({ ok: true, rows, summary: cmp.summary, sync: { state: 'ok', lastOk: { at: now(), by: 'e2e', listings: 1 } }, configured: true, sendEnabled: true, auto: false, shopifyVariants: 2 });
      if (!heldRead) return new Promise((ok) => { heldRead = () => route.fulfill({ json: body(cmp.rows) }).then(ok); });   // the older read: still has the size
      gone = true; return route.fulfill({ json: body(cmp.rows.filter((r) => r.status !== 'not_listed')) });               // the newer read: the size has gone
    });
    await page.getByRole('button', { name: /Home/ }).click();
    await page.goBack();                                                // a new screen: its first read is held
    await expect.poll(() => !!heldRead).toBe(true);
    await page.getByRole('button', { name: /Re-read now/ }).click();    // …a newer read is answered first
    await expect.poll(() => gone).toBe(true);
    await expect(page.locator('.kc-empty')).toBeVisible();
    heldRead();                                                         // the older answer lands last
    await page.waitForTimeout(300);
    await expect(page.locator('.kc-empty')).toBeVisible();              // …and changes nothing
    await expect(page.locator('[data-kc-table]')).toHaveCount(0);
    await page.unroute('**/api/kickscrew/listings');
    await page.route('**/api/kickscrew/listings', (route) => route.fulfill({ json: route.request().method() === 'GET'
      ? { ok: true, rows: cmp.rows, summary: cmp.summary, sync: { state: 'ok', lastOk: { at: now(), by: 'e2e', listings: 1 } }, configured: true, sendEnabled: true, auto: false, shopifyVariants: 2 }
      : { ok: true, started: true } }));
    await page.getByRole('button', { name: /Re-read now/ }).click();
    await expect(page.locator('[data-kc-table]')).toBeVisible();
  }

  // [QA 12-01 R6-1 / V6-1] leaving the page (← Home) and coming back while the answer is out
  // makes a NEW screen: it must still know of the send — start nothing, then show ITS outcome.
  const reads = { sync: 0 };
  page.on('request', (r) => { if (r.url().endsWith('/api/kickscrew/listings') && r.method() === 'POST') reads.sync += 1; });
  for (const whole of [true, false]) {
    if (await alert.count()) await alert.getByRole('button', { name: 'Dismiss' }).click();
    await page.locator('[data-kc-submit] input[type=checkbox]').uncheck();   // the returned screen's own tick, from the round before
    mode = 'held'; const n = sendRequests; const syncs = reads.sync;
    await send();
    await expect(page.getByRole('button', { name: /Sending…/ })).toBeDisabled();
    await page.getByRole('button', { name: /Home/ }).click();
    await expect(page.locator('[data-kc-table]')).toHaveCount(0);       // the KicksCrew screen is gone
    await page.goBack();
    await expect(page.locator('[data-kc-table]')).toBeVisible();        // …and a new one is up
    await expect(page.getByRole('button', { name: /Re-read now/ })).toBeDisabled();
    await page.locator('[data-kc-submit] input[type=checkbox]').check();
    const preview = page.getByRole('button', { name: /^Preview/ });
    await expect(preview).toBeDisabled();
    await preview.click({ force: true }).catch(() => {});
    await page.getByRole('button', { name: /Re-read now/ }).click({ force: true }).catch(() => {});
    await expect(page.locator('[data-kc-plan]')).toHaveCount(0);        // no preview, so no Send button either
    expect(sendRequests).toBe(n + 1); expect(reads.sync).toBe(syncs);
    letHeld(whole);                                                     // the first send's answer arrives now
    if (whole) { await expect(page.locator('[data-kc-result]')).toContainText('KicksCrew accepted 1 of 1 listing'); await expect(alert).toHaveCount(0); }
    else { await expect(alert).toContainText('It is not known whether this was sent'); await expect(page.locator('[data-kc-result]')).toHaveCount(0); }
    await expect(page.getByRole('button', { name: /Re-read now/ })).toBeEnabled();
    await expect(preview).toBeEnabled();
    expect(sendRequests).toBe(n + 1);
  }
});

test('[QA 12-01 R7-1 / V7-1 / R7-2 / V7-2] the send in flight is the tab’s; an outcome is its ACCOUNT’s — another account neither sees it nor wipes it', () => {
  const st = kcSendStore(); let pings = 0; const off = st.subscribe(() => { pings += 1; });
  const ok = { ok: true, sent: 1 }; const unknown = { sure: false, message: 'Failed to fetch' };
  expect(st.start('')).toBe(false);                                     // nobody signed in: nothing starts
  expect(st.start('34')).toBe(true); expect(st.get().sending).toBe(true);
  expect(st.start('34')).toBe(false); expect(st.start('admin')).toBe(false);   // one send for the tab, whoever asks
  st.finish({ result: null, sendErr: unknown });
  expect(st.get().sending).toBe(false);
  expect(st.of('34')).toEqual({ result: null, sendErr: unknown });
  // Another account on the same tab: sees nothing, and its Preview / Dismiss touch nothing of 34's.
  expect(st.of('admin')).toEqual({ result: null, sendErr: null });
  st.clear('admin'); st.clear('admin', 'sendErr');
  expect(st.of('34').sendErr).toEqual(unknown);
  // A replacement account with the SAME username has another id: nothing to see. An unreadable id: nothing.
  expect(st.of('89')).toEqual({ result: null, sendErr: null }); expect(st.of('')).toEqual({ result: null, sendErr: null });
  // Admin's own send does not disturb 34's warning; each keeps its own.
  expect(st.start('admin')).toBe(true); st.finish({ result: ok, sendErr: null });
  expect(st.of('admin').result).toEqual(ok); expect(st.of('34').sendErr).toEqual(unknown);
  // The sender, back in a fresh session (same id): still there, and theirs to dismiss or replace.
  st.clear('34', 'sendErr'); expect(st.of('34')).toEqual({ result: null, sendErr: null });
  st.clear('admin'); expect(st.of('admin')).toEqual({ result: null, sendErr: null });
  // A new send clears the sender's old outcome at once; finish with nothing out is a no-op; ids cannot collide with object keys.
  expect(st.start('__proto__')).toBe(true); st.finish({ result: ok }); expect(st.of('__proto__').result).toEqual(ok); expect(st.of('constructor')).toEqual({ result: null, sendErr: null });
  const before = st.get(); st.finish({ result: ok }); expect(st.get()).toBe(before);
  expect(st.get()).toBe(st.get());                                      // a stable snapshot for useSyncExternalStore
  expect(pings).toBeGreaterThan(5); off();
});
