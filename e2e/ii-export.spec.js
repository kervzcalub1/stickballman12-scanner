// II Export (docs/context/ii-export.md): every pair we hold, as a CSV in Intelligent
// Inventory's own layout, cut by page / selection / everything.
//
// What has to hold:
//   · the file's heading is II's sample heading, exactly, and each column carries what the owner said:
//     Unit Price = Global Indicator + the markup (12% unless changed), Acquisition Cost = the pair's
//     cost, else the same UPC's, else the same shoe + size's, else 0; Product ID empty;
//   · a pair with no Global Indicator on file is priced by the pricing rule (asked for, never written to the pair);
//   · size as it is (10 → "10"; a W only on a women's size), one row per style code + size with its Quantity;
//   · nothing sold, shipped, missing, held, boxless, pre-sold, waitlisted, GOAT-only — and no empty shoe box;
//     in-store buys ARE in (the reset after the recount lists everything on the shelf through II);
//   · a page of N rows (1,000 by default) downloads N rows; ticked rows download only those; admin only.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import {
  II_HEADER, II_DESCRIPTION, II_TAGS, iiUnitPrice, iiCost, iiSize, isShoeSize, sizeMatchKey, iiBrand, iiAcquiredAt, iiLine, iiLines, iiCsv, iiFileName, pageOf, parseMarkup, parsePageSize, lineProblems,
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

// How every row of the file ends: Weight, Weight Unit, Description, Tags — the same on each.
const FILE_TAIL = `,4,Lb,"${II_DESCRIPTION.replace(/"/g, '""')}","${II_TAGS}"`;

test('the file is in II’s layout: its heading, and what each column carries', () => {
  expect(II_HEADER).toBe('Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,Acquisition Date,Acquisition Cost,Quantity,Weight,Weight Unit,Description,Tags');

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

  // Size AS IT IS (owner, 2026-12-04): a 10 is "10"; a W only when it is a women's size; no conversion.
  expect(iiSize('10')).toBe('10'); expect(iiSize('US 10')).toBe('10'); expect(iiSize('10.5')).toBe('10.5');
  expect(iiSize('7W')).toBe('7W'); expect(iiSize('US 7W')).toBe('7W'); expect(iiSize('7.5 W')).toBe('7.5W');
  for (const [a, b] of [['9.0', '9'], ['Size 9', '9'], ['9 M', '9'], ['9-M', '9'], ['9  M', '9'], ['12 M', '12']]) expect(iiSize(a), a).toBe(b);
  expect(iiSize('7Y')).toBe('7Y'); expect(iiSize('5.5GS')).toBe('5.5Y'); expect(iiSize('10C')).toBe('10C'); expect(iiSize('0TD')).toBe('0C');
  expect(iiSize('10.5 Wide')).toBe('10.5 Wide'); expect(iiSize('9 W Wide')).toBe('9W Wide');
  // WHOSE size it is comes from the pair: a bare 7 on a women's shoe is a women's 7.
  expect(iiSize('7', 'ours', { gender: 'Women' })).toBe('7W');
  expect(iiSize('7', 'ours', { name: 'Wmns Air Max 90' })).toBe('7W');
  expect(iiSize('6', 'ours', { gender: 'Youth' })).toBe('6Y');
  expect(iiSize('10', 'ours', { gender: 'Toddler' })).toBe('10C');
  expect(iiSize('9', 'ours', { gender: 'Men' })).toBe('9'); expect(iiSize('9', 'ours', { gender: 'Unisex' })).toBe('9');
  // …and a letter written ON the size wins over the catalogue's gender: "9 M" on a pair filed as Women is a MEN'S 9.
  expect(iiSize('9 M', 'ours', { gender: 'Women' })).toBe('9');
  expect(iiSize('8W', 'ours', { gender: 'Men' })).toBe('8W');
  // A size we do not understand goes up as written (and the pair is set aside).
  for (const asIs of ['6-12', 'OS', 'M', '1-2', '32', '']) expect(iiSize(asIs)).toBe(asIs);
  // The other spelling, II's sample file's, is a setting.
  expect(iiSize('9', 'ii')).toBe('9M/10.5W'); expect(iiSize('8W', 'ii')).toBe('6.5M/8W'); expect(iiSize('8', 'ii', { gender: 'Women' })).toBe('6.5M/8W');
  expect(iiSize('7Y', 'ii')).toBe('7Y'); expect(iiSize('2W', 'ii')).toBe('2W'); expect(iiSize('10.5 Wide', 'ii')).toBe('10.5 Wide');

  // What is a shoe size at all — the only test of "is it a shoe" (there is no category column).
  for (const yes of ['9', '10.5', '8W', '7Y', '10C', '12 M', '10.5 Wide', '5.5GS', '9.0', 'US 9', 'US 9.5', 'US-9', 'Size 9', 'SIZE 9', '9-M', '20', '0C', '0TD', '9  M', '9 W Wide', ' 9 '])
    expect(isShoeSize(yes), yes).toBe(true);
  for (const no of ['M', 'XL', '2XL', '6-12', '1-2', '-9', '9-', '9--M', 'US--9', 'US - 9', 'OS', '', '11191526415918', '9.25', '0', '0.5', '32', '99', '21']) expect(isShoeSize(no), no).toBe(false);
  expect(isShoeSize('0.5', { gender: 'Toddler' })).toBe(true); expect(isShoeSize('0.5', { gender: 'Men' })).toBe(false);
  // One spelling for "the same shoe size" when one pair's cost is matched to another's.
  expect(['9', '9.0', 'US 9', '9 M', '9M', '9-M', 'SIZE 9', 'US-9', '9  M'].map((x) => sizeMatchKey(x))).toEqual(Array(9).fill('9'));
  expect(sizeMatchKey('9', { gender: 'Women' })).toBe('9W'); expect(sizeMatchKey('9W')).toBe('9W'); expect(sizeMatchKey('9 M', { gender: 'Women' })).toBe('9');
  expect(sizeMatchKey('6', { gender: 'Youth' })).toBe('6Y'); expect(sizeMatchKey('10.5 Wide')).toBe('10.5WIDE');
  for (const none of [null, '', 'M', '32', '1-2', '-9']) expect(sizeMatchKey(none)).toBe('');

  // Brand: read off the name, never invented.
  expect(iiBrand('Jordan 4 Retro Lakers')).toBe('Jordan'); expect(iiBrand('Air Jordan 1 Low')).toBe('Jordan');
  expect(iiBrand('Nike Air More Uptempo Supreme Suptempo Red')).toBe('Nike'); expect(iiBrand('Wmns Air Max 90')).toBe('Nike');
  expect(iiBrand('adidas Samba OG Shoes')).toBe('adidas'); expect(iiBrand('New Balance 9060')).toBe('New Balance');
  expect(iiBrand('Supreme x Nike Air Force 1 Low')).toBe('Nike'); expect(iiBrand('J. Balvin x Air Jordan 3')).toBe('Jordan');
  expect(iiBrand('Bad Bunny x adidas Gazelle')).toBe('adidas'); expect(iiBrand('YZY YS-01')).toBe('Yeezy');
  expect(iiBrand('BEAMS x Mizuno Wave Rider')).toBe('Mizuno'); expect(iiBrand('Someone x Brooks Ghost')).toBe('Brooks');
  expect(iiBrand('PROGRID OMNI 9')).toBe(''); expect(iiBrand('')).toBe('');

  // Acquisition Date: II's ISO shape; the received day when we have it.
  expect(iiAcquiredAt({ date_received: '2026-11-10', created_at: '2026-11-12T03:00:00Z' })).toBe('2026-11-10T12:00:00.000Z');
  expect(iiAcquiredAt({ date_received: null, created_at: '2026-09-02T15:24:35.738Z' })).toBe('2026-09-02T15:24:35.738Z');
  expect(iiAcquiredAt({})).toBe('');
});

test('rows: one per style code + size with its Quantity, the pricing rule’s price, and a CSV that is safe to open', () => {
  const pair = (id, more = {}) => ({ id, vin: `SBM-T-${id}`, name: 'Jordan 4 Retro Lakers', sku: 'FV5029-500', size: '12', global_indicator: 300, cost: 190,
    date_received: '2026-03-24', status: 'in_stock', location_code: 'A1-01', ...more });
  const line = iiLine(pair(1));
  expect(line).toMatchObject({ name: 'Jordan 4 Retro Lakers', productId: '', brand: 'Jordan', styleId: 'FV5029-500', category: 'Footwear', condition: 'New',
    unitPrice: 336, size: '12', acquiredAt: '2026-03-24T12:00:00.000Z', cost: 190, quantity: 1, description: '', priceBasis: 'gi' });
  // A shoe carried under two style codes goes up under the first.
  expect(iiLine(pair(2, { sku: '315122-111/CW2288-111' })).styleId).toBe('315122-111');
  expect(iiLine(pair(3, { sku: 'hv9918-301-/-HV9919-301' })).styleId).toBe('HV9918-301');
  expect(lineProblems(iiLine(pair(4, { global_indicator: null, cost: null, name: 'PROGRID OMNI 9' })))).toEqual(['no brand', 'no price', 'no cost']);
  // No Global Indicator on file: the price the pricing rule gave is used, the same markup added — and the row says which step.
  expect(iiLine(pair(5, { global_indicator: null, rule_price: 215, rule_basis: 'with_you' }))).toMatchObject({ unitPrice: 241, priceBasis: 'with_you', gi: 215 });
  expect(iiLine(pair(6, { global_indicator: 0, rule_price: 100, rule_basis: 'last_sold_consigned' }))).toMatchObject({ unitPrice: 112, priceBasis: 'last_sold_consigned' });
  expect(iiLine(pair(7, { global_indicator: 300, rule_price: 100, rule_basis: 'with_you' }))).toMatchObject({ unitPrice: 336, priceBasis: 'gi' });   // its own GI wins
  expect(iiLine(pair(8, { global_indicator: null }))).toMatchObject({ unitPrice: 0, priceBasis: '' });

  // THE DEFAULT (owner): the same style code and size is ONE row, its Quantity the number of pairs; a different size is
  // a different row. Its price is the highest among its pairs, its cost the AVERAGE of the pairs that have one, its date the earliest.
  const rows = [pair(1), pair(2, { cost: 210, date_received: '2026-01-05', location_code: 'B2-02' }), pair(3, { cost: null, global_indicator: 280 }), pair(4, { size: '11' }),
    pair(5, { size: '11', cost: null }), pair(6, { size: '7', gender: 'Women' }), pair(7, { size: '7W', cost: 150 })];
  const lines = iiLines(rows);
  expect(lines.map((l) => [l.size, l.quantity, l.unitPrice, l.cost, l.costSource])).toEqual([['12', 3, 336, 200, 'some'], ['11', 2, 336, 190, 'some'], ['7W', 2, 336, 170, 'all']]);
  expect(lines[0]).toMatchObject({ acquiredAt: '2026-01-05T12:00:00.000Z', costKnown: 2, vins: ['SBM-T-1', 'SBM-T-2', 'SBM-T-3'], locations: ['A1-01', 'B2-02'] });
  expect(lines.reduce((n, l) => n + l.quantity, 0)).toBe(rows.length);              // no pair lost or doubled
  expect(iiLines([pair(1, { cost: null }), pair(2, { cost: null })])[0]).toMatchObject({ quantity: 2, cost: 0, costSource: 'none', costKnown: 0 });
  // The order the pairs come in changes nothing.
  expect(iiLines([...rows].reverse()).map((l) => [l.size, l.quantity, l.unitPrice, l.cost]).sort()).toEqual(lines.map((l) => [l.size, l.quantity, l.unitPrice, l.cost]).sort());
  // What makes a row: the style code as letters and digits, and the size AS A SIZE.
  const same = iiLines([pair(21, { sku: 'KI4559', size: '9' }), pair(22, { sku: 'KI-4559', size: '9.0' }), pair(23, { sku: 'ki4559', size: 'US 9' })]);
  expect(same.map((l) => l.quantity)).toEqual([3]);
  // No style code = nothing says two pairs are the same shoe: each is its own row. The same for an unreadable size.
  expect(iiLines([pair(24, { sku: null, name: 'Nike Dunk Low' }), pair(25, { sku: '', name: 'Brooks Ghost 15' })]).map((l) => [l.name, l.quantity])).toEqual([['Nike Dunk Low', 1], ['Brooks Ghost 15', 1]]);
  expect(iiLines([pair(26, { size: '6-12' }), pair(27, { size: '6-12' })]).map((l) => l.quantity)).toEqual([1, 1]);
  // A men's 7 and a women's 8.5 are two sizes, even where II's sample spelling writes both "7M/8.5W".
  expect(iiLines([pair(28, { size: '7' }), pair(29, { size: '8.5W' })], { sizeFormat: 'ii' }).map((l) => [l.size, l.quantity])).toEqual([['7M/8.5W', 1], ['7M/8.5W', 1]]);
  // One row per pair is the other setting.
  expect(iiLines(rows, { mode: 'pair' }).map((l) => l.quantity)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  // Not a shoe size → set aside (and never combined with a shoe of the same style code).
  expect(iiLine(pair(11, { size: 'M', name: 'Nike x Stussy Hoodie' })).notShoe).toBe(true);
  expect(iiLine(pair(12)).notShoe).toBe(false);
  expect(iiLine(pair(18, { size: '1-2' })).notShoe).toBe(true);
  // "Shoes only" is judged by the size alone: a name is never used to set a pair aside.
  expect(iiLine(pair(17, { size: '9', name: 'Nike Sock Dart' })).notShoe).toBe(false);
  expect(iiLine(pair(19, { size: '9', name: 'Air Jordan 11 Retro Cap and Gown' })).notShoe).toBe(false);

  const csv = iiCsv([...iiLines([pair(1), pair(2)]), iiLine(pair(6, { name: 'Shoe, "Special" Edition', global_indicator: null, cost: null })), iiLine(pair(7, { name: '=HYPERLINK("x")' }))]);
  expect(csv.charCodeAt(0)).toBe(0xFEFF);                                           // a BOM, like II's own sample
  const out = csv.slice(1).split('\n');
  expect(out[0]).toBe(II_HEADER);
  // Description and Tags: one fixed text each on every row (owner, 2026-12-26), II's placeholders left as written.
  const TAIL = `,4,Lb,"${II_DESCRIPTION.replace(/"/g, '""')}","${II_TAGS}"`;
  expect(II_DESCRIPTION.startsWith('<p>{STYLE_ID}</p><p><br></p><p><strong>Welcome to Stickballman12</strong></p>')).toBe(true);
  expect(II_TAGS).toBe('{STYLE_TAG},GSYNC,stadiumgoods');
  expect(II_DESCRIPTION).not.toMatch(/[\r\n]/);                                    // one line: a row of the file stays one line
  expect(out[1]).toBe(`Jordan 4 Retro Lakers (FV5029-500),,Jordan,FV5029-500,Footwear,New,336,12,2026-03-24T12:00:00.000Z,190,2${TAIL}`);
  expect(out[2]).toBe(`"Shoe, ""Special"" Edition (FV5029-500)",,,FV5029-500,Footwear,New,0,12,2026-03-24T12:00:00.000Z,0,1${TAIL}`);
  expect(out[3].startsWith('"\'=HYPERLINK(""x"") (FV5029-500)"')).toBe(true);                    // never run as a formula by a spreadsheet
  // The Product Name in the FILE is name + (style code); the line itself keeps the plain name for the screen.
  expect(iiFileName({ name: "Air Jordan 3 Retro 'World’s Best Dad'", styleId: 'IF4396-103' })).toBe("Air Jordan 3 Retro 'World’s Best Dad' (IF4396-103)");
  expect(iiFileName({ name: 'Nike Dunk Low (if4396-103)', styleId: 'IF4396-103' })).toBe('Nike Dunk Low (if4396-103)');   // already there: not twice
  expect(iiFileName({ name: 'Nike Dunk Low', styleId: '' })).toBe('Nike Dunk Low');
  expect(iiFileName({ name: '', styleId: 'IF4396-103' })).toBe('');
  expect(iiLines([pair(1)])[0].name).toBe('Jordan 4 Retro Lakers');
  expect(out).toHaveLength(5);                                                      // heading + 3 rows + the final newline

  expect(pageOf(Array.from({ length: 2500 }, (_, i) => i), 3, 1000)).toMatchObject({ page: 3, pages: 3 });
  expect(pageOf(Array.from({ length: 2500 }, (_, i) => i), 3, 1000).rows).toHaveLength(500);
  expect(pageOf([], 5, 100)).toEqual({ page: 1, pages: 1, rows: [] });
  expect(pageOf([1, 2, 3], 99, 2).page).toBe(2);
  expect(pageOf(Array.from({ length: 250 }, (_, i) => i), '1.5', 100)).toMatchObject({ page: 1 });
  expect(parsePageSize('200')).toBe(200); expect(parsePageSize('1')).toBe(1); expect(parsePageSize('10000000')).toBe(10000000);
  for (const bad of ['', '0', '10.5', 'abc', '-5', '1e2']) expect(parsePageSize(bad)).toBeNull();
});

test('the endpoint: admin only, and only pairs we hold and can sell', async ({ request }) => {
  test.setTimeout(120_000);
  const SKU = `E2E-IIX-${stamp}`;
  const [batch] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'receiving') RETURNING id`, [`E2E-IIX-${stamp}`]);
  const [boxes] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'boxes') RETURNING id`, [`E2E-IIX-B-${stamp}`]);
  const extraBatches = [];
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
    // Spoken for or never II's: the pre_sold STATUS (set by hand in Inventory, no pre_sell flag), and a GOAT-only pair.
    gone.push(await add('presold-status', { status: 'pre_sold' }));
    const goat = await add('goatonly', { size: '14' });
    await q(`UPDATE items SET goat_only = true WHERE id = $1`, [goat]);
    gone.push(goat);
    // An EMPTY SHOE BOX carries the shoe's SKU, size and UPC and costs $3. Newer than the real pair's cost: it must not be the fallback.
    await add('carton', { batch: boxes.id, size: '10', upc: `99${stamp}001`, cost: 3 });
    await add('carton2', { batch: boxes.id, size: '11', cost: 3 });
    // A shoe stored under two style codes shares its cost with a pair stored under one of them, same size…
    const TWO = `${SKU}/E2E-IIX2-${stamp}`;
    const twin = await q(`INSERT INTO items (vin, batch_id, name, sku, size, cost, global_indicator, status) VALUES ($1,$2,'Nike E2E IIX two-code',$3,'8',44,100,'sold') RETURNING id`,
      [`E2E-IIX-${stamp}-twocode`, batch.id, TWO]);
    const viaCode = await add('viacode', { size: '8' });
    // …and a pair with NO size borrows nothing from another pair with no size.
    await q(`INSERT INTO items (vin, batch_id, name, sku, size, cost, global_indicator, status) VALUES ($1,$2,'Nike E2E IIX nosize',$3,NULL,99,100,'sold')`, [`E2E-IIX-${stamp}-nosize-sold`, batch.id, SKU]);
    const noSize = await add('nosize', { size: null });
    // In-store buys are IN: the reset after the recount lists everything on the shelf through II.
    const [store] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'instore') RETURNING id`, [`E2E-IIX-S-${stamp}`]);
    extraBatches.push(store.id);
    const instore = await add('instore', { batch: store.id, size: '14' });
    // Counted old stock was on II before and comes back the same way.
    const [old] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'existing') RETURNING id`, [`E2E-IIX-X-${stamp}`]);
    extraBatches.push(old.id);
    const existing = await add('existing', { batch: old.id, size: '15' });
    // The NEWEST cost across ALL of a pair's style codes — not the first code that has one. The pair is "A/B";
    // an older $40 is on A, a newer $80 on B.
    const A = `E2E-IIXA-${stamp}`; const B = `E2E-IIXB-${stamp}`;
    const donor = (vin, sku, size, cost, age, gender = null) => q(
      `INSERT INTO items (vin, batch_id, name, sku, size, cost, global_indicator, status, gender, created_at) VALUES ($1,$2,'Nike E2E IIX donor',$3,$4,$5,100,'sold',$6, now() - ($7 || ' days')::interval)`,
      [`E2E-IIX-${stamp}-${vin}`, batch.id, sku, size, cost, gender, String(age)]);
    await donor('oldA', A, '9', 40, 30); await donor('newB', B, '9', 80, 1);
    const [ab] = await q(`INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status) VALUES ($1,$2,'Nike E2E IIX ab',$3,'9',100,'in_stock') RETURNING id`, [`E2E-IIX-${stamp}-ab`, batch.id, `${A}/${B}`]);
    // The same shoe size however it is spelled ("9 M" = "9"), and a women's 8 never takes a men's 8.
    await donor('spelled', A, '10  M', 61, 5);                                          // two spaces, as intake keeps what was typed
    const [spelt] = await q(`INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status) VALUES ($1,$2,'Nike E2E IIX spelt',$3,'10.0',100,'in_stock') RETURNING id`, [`E2E-IIX-${stamp}-spelt`, batch.id, A]);
    await donor('mens8', A, '8', 100, 2, 'Men'); await donor('womens8', A, '8W', 60, 9);
    // "KI4559" and "KI-4559" are one style code.
    const HY = `KX-${stamp}`; await donor('hyphen', HY, '9', 75, 3);
    const [plain] = await q(`INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status) VALUES ($1,$2,'Nike E2E IIX plain',$3,'9',100,'in_stock') RETURNING id`, [`E2E-IIX-${stamp}-plain`, batch.id, HY.replace('-', '')]);
    const [m8] = await q(`INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status, gender) VALUES ($1,$2,'Nike E2E IIX m8',$3,'8 M',100,'in_stock','Women') RETURNING id`, [`E2E-IIX-${stamp}-m8`, batch.id, A]);
    const [w8] = await q(`INSERT INTO items (vin, batch_id, name, sku, size, global_indicator, status, gender) VALUES ($1,$2,'Nike E2E IIX w8',$3,'8',100,'in_stock','Women') RETURNING id`, [`E2E-IIX-${stamp}-w8`, batch.id, A]);
    const women = await add('women', { size: '7' });
    await q(`UPDATE items SET gender = 'Women' WHERE id = $1`, [women]);

    expect((await request.get('/api/ii-export')).status()).toBe(401);
    expect((await request.get('/api/ii-export', { headers: WH })).status()).toBe(403);
    expect((await request.get('/api/ii-export', { headers: PH })).status()).toBe(403);
    expect((await request.post('/api/ii-export', { headers: ADMIN, data: {} })).status()).toBe(405);
    // The pricing-rule endpoint: admin only, and it refuses what it cannot price (no Alias call is made by any of these).
    expect((await request.post('/api/ii-export/price', { data: { skus: [{ sku: 'X', sizes: ['9'] }] } })).status()).toBe(401);
    expect((await request.post('/api/ii-export/price', { headers: WH, data: { skus: [{ sku: 'X', sizes: ['9'] }] } })).status()).toBe(403);
    expect((await request.post('/api/ii-export/price', { headers: PH, data: { skus: [{ sku: 'X', sizes: ['9'] }] } })).status()).toBe(403);
    expect((await request.get('/api/ii-export/price', { headers: ADMIN })).status()).toBe(405);
    expect((await request.post('/api/ii-export/price', { headers: ADMIN, data: { skus: [] } })).status()).toBe(400);
    expect((await request.post('/api/ii-export/price', { headers: ADMIN, data: { skus: [{ sku: '', sizes: ['9'] }, { sku: 'X', sizes: [] }] } })).status()).toBe(400);
    expect((await request.post('/api/ii-export/price', { headers: ADMIN, data: { skus: Array.from({ length: 11 }, (_, i) => ({ sku: `X${i}`, sizes: ['9'] })) } })).status()).toBe(400);
    // Nothing is cut down to fit: too many sizes, or a size / style code too long to be one, is refused whole.
    expect((await request.post('/api/ii-export/price', { headers: ADMIN, data: { skus: [{ sku: 'X', sizes: Array.from({ length: 41 }, (_, i) => `${i}`) }] } })).status()).toBe(400);
    expect((await request.post('/api/ii-export/price', { headers: ADMIN, data: { skus: [{ sku: 'X', sizes: ['9'.repeat(31)] }] } })).status()).toBe(400);
    expect((await request.post('/api/ii-export/price', { headers: ADMIN, data: { skus: [{ sku: 'X'.repeat(61), sizes: ['9'] }] } })).status()).toBe(400);
    const res = await request.get('/api/ii-export', { headers: ADMIN });
    expect(res.ok(), await res.text()).toBeTruthy();
    const body = await res.json();
    const mine = body.rows.filter((r) => r.sku === SKU);
    expect(mine.map((r) => Number(r.id)).sort()).toEqual([own, byUpc, bySize, none, back, viaCode, noSize, women, existing, instore].sort());
    for (const id of gone) expect(body.rows.some((r) => Number(r.id) === id)).toBe(false);
    const line = (id) => iiLine(mine.find((r) => Number(r.id) === id));
    expect(line(own)).toMatchObject({ cost: 75, costSource: 'pair', unitPrice: 112, acquiredAt: '2026-11-10T12:00:00.000Z', brand: 'Nike', styleId: SKU });
    expect(line(byUpc)).toMatchObject({ cost: 75, costSource: 'upc' });
    expect(line(bySize)).toMatchObject({ cost: 61, costSource: 'size' });
    expect(line(none)).toMatchObject({ cost: 0, costSource: 'none', unitPrice: 0 });
    expect(line(viaCode)).toMatchObject({ cost: 44, costSource: 'size' });             // through the shared style code
    expect(line(noSize)).toMatchObject({ cost: 0, costSource: 'none' });                 // two unknown sizes are not "the same size"
    expect(line(women)).toMatchObject({ size: '7W' });                                   // the pair's gender reached the size: a W because it is a women's
    expect(twin).toHaveLength(1);
    const any = (id) => iiLine(body.rows.find((r) => Number(r.id) === Number(id)));
    expect(any(m8.id)).toMatchObject({ cost: 100, costSource: 'size', size: '8' }); // "8 M" written on it: the MEN'S 8's cost, whatever the gender says
    expect(any(ab.id)).toMatchObject({ cost: 80, costSource: 'size' });                  // the newer one, on the SECOND code
    expect(any(plain.id)).toMatchObject({ cost: 75, costSource: 'size' });               // through the hyphen-less spelling
    expect(any(spelt.id)).toMatchObject({ cost: 61, costSource: 'size' });               // "10.0" and "10 M" are the same size
    expect(any(w8.id)).toMatchObject({ cost: 60, costSource: 'size', size: '8W' }); // the women's 8, not the newer men's 8
  } finally {
    await q(`DELETE FROM items WHERE batch_id = ANY($1::bigint[])`, [[batch.id, boxes.id, ...extraBatches]]);
    await q(`DELETE FROM batches WHERE id = ANY($1::bigint[])`, [[batch.id, boxes.id, ...extraBatches]]);
  }
});

test('the page: 1,000 rows a page by default, one row per style code + size, and each download is exactly what it says', async ({ page }) => {
  // 2,300 style codes, one size each, two pairs of every tenth one → 2,300 rows, 2,530 pairs.
  const rows = [];
  for (let i = 0; i < 2300; i += 1) {
    const base = { name: `Nike Test Shoe ${i + 1}`, sku: `TS${String(10000 + i)}-100`, size: '9', upc: null, status: 'in_stock', global_indicator: 100,
      cost: i % 2 ? 50 : null, upc_cost: null, size_cost: null, created_at: '2026-11-01T10:00:00.000Z', date_received: '2026-11-01', location_code: 'A1-01', kind: 'receiving', gender: null };
    rows.push({ ...base, id: 10000 + i, vin: `SBM-T-${10000 + i}` });
    if (i % 10 === 0) rows.push({ ...base, id: 50000 + i, vin: `SBM-T-${50000 + i}`, cost: 70 });
  }
  rows[0].global_indicator = null; rows[1].global_indicator = null;            // style code 1 (both its pairs): no Global Indicator on file
  let serve = rows; let reads = 0; const asked = [];
  await page.route('**/api/ii-export', (route) => { reads += 1; return route.fulfill({ json: { ok: true, rows: serve, at: '2026-12-04T15:00:00.000Z' } }); });
  await page.route('**/api/ii-export/price', (route) => {
    const { skus } = route.request().postDataJSON(); asked.push(skus);
    return route.fulfill({ json: { ok: true, configured: true, prices: skus.flatMap((x) => x.sizes.map((size) => ({ sku: x.sku, size, value: 200, basis: 'with_you' }))) } });
  });
  await loginAs(page, 'admin');
  await page.goto('/ii-export?tab=csv');
  const counts = page.locator('.iix-counts');
  await expect(counts).toContainText('2530 pairs · 2300 rows');
  await expect(counts).toContainText('1 with no price');
  const trs = page.locator('.iix-table tbody tr');
  await expect(trs).toHaveCount(1000);
  await expect(page.locator('.iix-pager')).toContainText('Page 1 of 3 · rows 1–1000 of 2300');
  await expect(trs.first()).toContainText('2 pairs');
  const save = async (name) => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
    const text = fs.readFileSync(await dl.path(), 'utf8');
    return { file: dl.suggestedFilename(), lines: text.replace(/^﻿/, '').trimEnd().split('\n') };
  };

  // No Global Indicator on file → the pricing rule is asked (one style code + size here), and its price goes in the file.
  // Until it has been, NO file can be downloaded: the pair would go up at $0 only because nobody asked.
  await expect(page.locator('.iix-rule')).toContainText('1 style code');
  await expect(page.getByText('No file can be downloaded yet')).toBeVisible();
  for (const name of [/CSV — this page/, /CSV — everything/, /Every page as its own file/]) await expect(page.getByRole('button', { name })).toBeDisabled();
  await page.getByRole('button', { name: 'Price them by the rule' }).click();
  await expect(page.locator('.iix-rule')).toHaveCount(0);
  expect(asked).toEqual([[{ sku: 'TS10000-100', sizes: ['9'] }]]);
  await expect(counts).toContainText('0 with no price');
  await expect(counts).toContainText('1 priced by the pricing rule');
  await expect(trs.first()).toContainText('$224');                                 // 200 + 12 %
  await expect(trs.first()).toContainText('rule: Global Indicator, with you');

  // This page: the heading + exactly the 1,000 rows on screen. Size as it is; Quantity 2 on the first; cost = the pairs' average.
  let got = await save(/CSV — this page \(1000\)/);
  expect(got.file).toMatch(/^ii-upload-\d{4}-\d{2}-\d{2}-page-1-of-3-1000-rows\.csv$/);
  expect(got.lines[0]).toBe(II_HEADER);
  expect(got.lines).toHaveLength(1001);
  expect(got.lines[1]).toBe(`Nike Test Shoe 1 (TS10000-100),,Nike,TS10000-100,Footwear,New,224,9,2026-11-01T12:00:00.000Z,70,2${FILE_TAIL}`);
  expect(got.lines[2]).toBe(`Nike Test Shoe 2 (TS10001-100),,Nike,TS10001-100,Footwear,New,112,9,2026-11-01T12:00:00.000Z,50,1${FILE_TAIL}`);
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('Downloaded 1000 rows (1100 pairs)');
  // EVERY page as its own file, all cut from ONE reading: 3 files of 1000 + 1000 + 300, every row in exactly one —
  // which a page-by-page download cannot promise once a pair sells in between.
  {
    const got3 = []; const onDl = (d) => got3.push(d);
    page.on('download', onDl);
    const before3 = reads;
    await page.getByRole('button', { name: /Every page as its own file \(3 files\)/ }).click();
    await expect.poll(() => got3.length, { timeout: 15_000 }).toBe(3);
    page.off('download', onDl);
    expect(reads).toBe(before3 + 1);                                               // one reading for all three
    const files = await Promise.all(got3.map(async (d) => ({ name: d.suggestedFilename(), lines: fs.readFileSync(await d.path(), 'utf8').replace(/^\uFEFF/, '').trimEnd().split('\n') })));
    files.sort((a, b) => a.name.localeCompare(b.name));
    expect(files.map((f) => f.name.replace(/^ii-upload-\d{4}-\d{2}-\d{2}-\d+[AP]M-/, ''))).toEqual(['part-01-of-03.csv', 'part-02-of-03.csv', 'part-03-of-03.csv']);
    expect(files.map((f) => f.lines.length - 1)).toEqual([1000, 1000, 300]);
    for (const f of files) expect(f.lines[0]).toBe(II_HEADER);
    const styles = files.flatMap((f) => f.lines.slice(1).map((l) => l.split(',')[3]));
    expect(new Set(styles).size).toBe(2300);                                       // every style code once, none twice, none missing
    await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('Downloaded 3 files — 2300 rows (2530 pairs), 1000 a file');
  }
  // The last page is what is left.
  await page.getByRole('button', { name: 'Next →' }).click();
  await page.getByRole('button', { name: 'Next →' }).click();
  await expect(page.locator('.iix-pager')).toContainText('Page 3 of 3 · rows 2001–2300 of 2300');
  await expect(page.getByRole('button', { name: 'Next →' })).toBeDisabled();
  got = await save(/CSV — this page \(300\)/);
  expect(got.lines).toHaveLength(301);
  expect(new URL(page.url()).searchParams.get('page')).toBe('3');                   // the cut survives a refresh
  // The three pages together are every row once.
  // (page 1: 1000, page 2: 1000, page 3: 300.)

  // Another page size: any whole number.
  await page.getByLabel('Rows on a page').fill('7');
  await expect(trs).toHaveCount(7);
  got = await save(/CSV — this page \(7\)/);
  expect(got.lines).toHaveLength(8);
  await page.getByLabel('Rows on a page').fill('0');
  await expect(page.locator('.error')).toContainText('Rows on a page must be a whole number, 1 or more');
  await expect(page.getByRole('button', { name: /CSV — this page/ })).toBeDisabled();
  await page.getByLabel('Rows on a page').fill('5000');                            // larger than the list: one page, all of it
  await expect(page.locator('.iix-pager')).toContainText('Page 1 of 1');
  await page.getByLabel('Rows on a page').fill('1000');

  // Ticked under one search, then under another: both are "selected", and both are in the file.
  await page.getByLabel('Search').fill('TS10010-100');
  await expect(trs).toHaveCount(1);
  await trs.first().getByRole('checkbox').check();
  await page.getByLabel('Search').fill('TS10021-100');
  await trs.first().getByRole('checkbox').check();
  await expect(page.getByRole('button', { name: /CSV — selected \(2\)/ })).toBeEnabled();
  // The list is read again BEFORE the download (the button here; a live update does the same). Style code 11 has two pairs:
  // one has sold and a new one has arrived. What was ticked is the two ORIGINAL pairs — so the row, which now holds a pair
  // that was not ticked, shows unticked, and the file has the one ticked pair that is left: not zero, not two.
  serve = [...rows.filter((r) => r.id !== 10010), { ...rows.find((r) => r.id === 50010), id: 90010, vin: 'SBM-T-90010' }];
  await page.getByRole('button', { name: 'Read again' }).click();
  await page.getByLabel('Search').fill('TS10010-100');
  await expect(trs.first()).toContainText('2 pairs');
  await expect(trs.first().getByRole('checkbox')).not.toBeChecked();
  const before = reads;
  got = await save(/CSV — selected \(2\)/);
  expect(reads).toBe(before + 1);                                                  // and read once more at the download itself
  expect(got.lines.slice(1).map((l) => [l.split(',')[3], l.split(',')[10]])).toEqual([['TS10010-100', '1'], ['TS10021-100', '1']]);
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('1 pair was left out: no longer in stock to sell');
  await page.getByRole('button', { name: 'Clear the selection' }).click();
  await page.getByLabel('Search').fill('');
  serve = rows;
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(counts).toContainText('2530 pairs · 2300 rows');

  // The settings reach the file: 15 % markup, one row per pair.
  await page.getByLabel(/Markup on the Global Indicator/).fill('15');
  await page.locator('.iix-field select').nth(1).selectOption('pair');
  await expect(counts).toContainText('2530 pairs · 2530 rows');
  got = await save(/CSV — everything \(2530\)/);
  expect(got.lines).toHaveLength(2531);
  expect(got.lines[1]).toBe(`Nike Test Shoe 1 (TS10000-100),,Nike,TS10000-100,Footwear,New,230,9,2026-11-01T12:00:00.000Z,0,1${FILE_TAIL}`);
  await page.getByLabel(/Markup on the Global Indicator/).fill('abc');
  await expect(page.locator('.error')).toContainText('The markup must be a number');
  await expect(page.getByRole('button', { name: /CSV — everything/ })).toBeDisabled();
  await page.getByLabel(/Markup on the Global Indicator/).fill('12');
  await page.locator('.iix-field select').nth(1).selectOption('combined');

  // Not a shoe size: counted, shown on its own with the reason, in no file.
  serve = [...rows, { ...rows[5], id: 99001, vin: 'SBM-T-99001', name: 'Nike x Stussy Hoodie', sku: 'HD1000-100', size: 'M' }];
  await page.getByRole('button', { name: 'Read again' }).click();
  await page.getByRole('button', { name: /1 left out: not a shoe size/ }).click();
  await expect(trs).toHaveCount(1);
  await expect(trs.first()).toContainText('Left out: “M” is not a shoe size');
  for (const name of [/CSV — selected/, /CSV — this page/, /CSV — everything/]) await expect(page.getByRole('button', { name })).toBeDisabled();
  await page.getByLabel('Show').selectOption('all');
  got = await save(/CSV — everything \(2300\)/);
  expect(got.lines.some((l) => l.includes('Hoodie'))).toBe(false);

  // On a phone nothing outside the table's own scroller runs off the side.
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = await page.evaluate(() => [...document.querySelectorAll('.iix-page *')].filter((el) => !el.closest('.bc-scroll, pre') && el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((el) => `${el.tagName}.${el.className}`));
  expect(wide).toEqual([]);
  if (process.env.SHOT) { await page.setViewportSize({ width: 1440, height: 900 }); await page.screenshot({ path: process.env.SHOT }); }
});

test('the warehouse has no II Export: no card, and the address itself opens Home', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/ii-export', (route) => { asked += 1; return route.continue(); });
  await loginAs(page, 'warehouse');
  await page.goto('/');
  await expect(page.getByText('Inventory', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('II Export')).toHaveCount(0);
  await page.goto('/ii-export?tab=csv');
  await expect(page.getByText('Receive New')).toBeVisible();                       // Home, not the export page
  await expect(page.locator('.iix-page')).toHaveCount(0);
  expect(asked).toBe(0);
});
