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
  II_HEADER, iiUnitPrice, iiCost, iiSize, isShoeSize, sizeMatchKey, namedNotFootwear, iiBrand, iiAcquiredAt, iiLine, iiLines, iiCsv, pageOf, parseMarkup, parsePageSize, lineProblems,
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
  // WHOSE size it is comes from the pair, not only from a letter on the size: a bare 8 on a women's shoe is a
  // women's 8, and a youth 6 has no men's–women's pair at all.
  expect(iiSize('8', 'ii', { gender: 'Women' })).toBe('6.5M/8W');
  expect(iiSize('8', 'ii', { name: 'Wmns Air Max 90' })).toBe('6.5M/8W');
  expect(iiSize('6', 'ii', { gender: 'Youth' })).toBe('6Y');
  expect(iiSize('5.5', 'ii', { name: 'Nike Dunk Low (GS)' })).toBe('5.5Y');
  expect(iiSize('10', 'ii', { gender: 'Toddler' })).toBe('10C');
  expect(iiSize('9', 'ii', { gender: 'Men' })).toBe('9M/10.5W');
  expect(iiSize('9', 'ii', { gender: 'Unisex' })).toBe('9M/10.5W');
  expect(iiSize('8W', 'ii', { gender: 'Men' })).toBe('6.5M/8W');                      // the size's own letter came off the pair: it wins
  expect(iiSize('8', 'plain', { gender: 'Women' })).toBe('8');
  // What is a shoe size at all: the spellings the app already treats as one size are, a waist or a clothing size is not.
  for (const yes of ['9', '10.5', '8W', '7Y', '10C', '12 M', '10.5 Wide', '5.5GS', '9.0', 'US 9', 'US 9.5', 'US-9', 'Size 9', 'SIZE 9', '9-M', '20', '0C', '0TD', '9  M', '9 W Wide', ' 9 '])
    expect(isShoeSize(yes), yes).toBe(true);
  // A range or a negative is not one size: "1-2" is not 12, "-9" is not 9.
  for (const no of ['M', 'XL', '2XL', '6-12', '1-2', '-9', '9-', '9--M', 'US--9', 'US - 9', 'OS', '', '11191526415918', '9.25', '0', '0.5', '32', '99', '21']) expect(isShoeSize(no), no).toBe(false);
  // What the size column shows and whether the pair is in the file are read from the same parse.
  expect(iiSize('9  M')).toBe('9M/10.5W'); expect(sizeMatchKey('9  M')).toBe('9'); expect(sizeMatchKey('9 W Wide')).toBe('9WWIDE');
  expect(iiSize('1-2')).toBe('1-2'); expect(sizeMatchKey('1-2')).toBe(''); expect(sizeMatchKey('-9')).toBe('');
  expect(iiSize('0C')).toBe('0C'); expect(iiSize('0TD')).toBe('0C');
  // A letter written ON the size wins over the catalogue's gender: "9 M" on a pair filed as Women is a MEN'S 9.
  expect(iiSize('9 M', 'ii', { gender: 'Women' })).toBe('9M/10.5W');
  expect(iiSize('8-M', 'ii', { gender: 'Women', name: 'Wmns Air Max' })).toBe('8M/9.5W');
  expect(sizeMatchKey('9 M', { gender: 'Women' })).toBe('9');
  expect(sizeMatchKey('9', { gender: 'Women' })).toBe('9W');
  // A bare 0.5 is a size on a toddler shoe, and nothing on a men's.
  expect(isShoeSize('0.5', { gender: 'Toddler' })).toBe(true); expect(isShoeSize('0.5', { gender: 'Men' })).toBe(false);
  expect(iiSize('0.5', 'ii', { gender: 'Toddler' })).toBe('0.5C');
  // Clothing carries numeric sizes too: the NAME says it is not a shoe.
  for (const yes of ["Nike Women's Golf Pants", "Nike Women's Golf Pant", 'New Era 59FIFTY Fitted Cap', 'Nike x Stussy Hoodie', 'Jordan Flight Shorts', 'Supreme socks', 'Nike Everyday Crew Socks'])
    expect(namedNotFootwear(yes), yes).toBe(true);
  // …and a name that ALSO names a shoe is a shoe: models and colourways borrow those words.
  for (const no of ['Nike Air Force 1 Low', 'Jordan 4 Retro Bred', 'adidas Samba OG Shoes', 'Nike SB Dunk Low', 'New Balance 9060',
    'Nike Sock Dart', 'Air Jordan 11 Retro Cap and Gown', 'Nike Dunk Low Varsity Jacket', 'Air Jordan 1 Low Jersey', 'Nike SB Dunk Low Pro 90s Backpack']) expect(namedNotFootwear(no), no).toBe(false);
  expect(iiSize('9.0')).toBe('9M/10.5W'); expect(iiSize('US 9.5')).toBe('9.5M/11W');
  expect(iiSize('32')).toBe('32');                                                  // not a shoe size: as written (and the pair is set aside)
  // One spelling for "the same shoe size" when one pair's cost is matched to another's.
  expect(['9', '9.0', 'US 9', '9 M', '9M', '9-M', 'SIZE 9', 'US-9'].map((x) => sizeMatchKey(x))).toEqual(Array(8).fill('9'));
  expect(sizeMatchKey('9', { gender: 'Women' })).toBe('9W'); expect(sizeMatchKey('9W')).toBe('9W'); expect(sizeMatchKey('9 W')).toBe('9W');
  expect(sizeMatchKey('9', { gender: 'Women' })).not.toBe(sizeMatchKey('9', { gender: 'Men' }));
  expect(sizeMatchKey('6', { gender: 'Youth' })).toBe('6Y'); expect(sizeMatchKey('10.5 Wide')).toBe('10.5WIDE');
  for (const none of [null, '', 'M', '32']) expect(sizeMatchKey(none)).toBe('');
  // Brand: read off the name, never invented.
  expect(iiBrand('Jordan 4 Retro Lakers')).toBe('Jordan'); expect(iiBrand('Air Jordan 1 Low')).toBe('Jordan');
  expect(iiBrand('Nike Air More Uptempo Supreme Suptempo Red')).toBe('Nike'); expect(iiBrand('Wmns Air Max 90')).toBe('Nike');
  expect(iiBrand('adidas Samba OG Shoes')).toBe('adidas'); expect(iiBrand('New Balance 9060')).toBe('New Balance');
  expect(iiBrand('Supreme x Nike Air Force 1 Low')).toBe('Nike'); expect(iiBrand('J. Balvin x Air Jordan 3')).toBe('Jordan');
  expect(iiBrand('Bad Bunny x adidas Gazelle')).toBe('adidas'); expect(iiBrand('YZY YS-01')).toBe('Yeezy');
  expect(iiBrand('BEAMS x Mizuno Wave Rider')).toBe('Mizuno'); expect(iiBrand('Someone x Brooks Ghost')).toBe('Brooks');   // every brand, later in the name too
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
  // Combined rows speak for EVERY pair in them: all their shelves, and a pair with no cost is never
  // hidden behind one with a recorded $0 (both upload 0; only one is missing a cost) — whatever the order.
  const two = [pair(8, { cost: 0, location_code: 'A1-01' }), pair(9, { cost: null, location_code: 'B2-02' }), pair(10, { cost: 0, location_code: 'C3-03' })];
  for (const order of [two, [...two].reverse()]) {
    const c = iiLines(order, { mode: 'combined' }).sort((x, y) => x.quantity - y.quantity);
    expect(c.map((l) => [l.quantity, l.costSource, [...l.locations].sort().join(' ')])).toEqual([[1, 'none', 'B2-02'], [2, 'pair', 'A1-01 C3-03']]);
  }
  // Where a cost came from never depends on the order of the pairs: the pair's own $50 and a borrowed $50 stay two rows.
  const mixed = [pair(13, { cost: 50 }), pair(14, { cost: null, size_cost: 50 })];
  for (const order of [mixed, [...mixed].reverse()])
    expect(iiLines(order, { mode: 'combined' }).map((l) => l.costSource).sort()).toEqual(['pair', 'size']);
  // …nor women's golf pants in size 8, a size a shoe also comes in.
  expect(iiLine(pair(16, { size: '8', gender: 'Women', name: "Nike Women's Golf Pants" })).notShoe).toBe(true);
  // Golf pants in waist 32 are not a shoe either.
  expect(iiLine(pair(15, { size: '32', name: 'Nike Golf Pants' })).notShoe).toBe(true);
  // A hoodie in M is not a shoe: marked, so the page keeps it out of the file.
  expect(iiLine(pair(11, { size: 'M', name: 'Nike x Stussy Hoodie' })).notShoe).toBe(true);
  expect(iiLine(pair(12)).notShoe).toBe(false);
  expect(iiLine(pair(17, { size: '9', name: 'Nike Sock Dart' })).notShoe).toBe(false);
  expect(iiLine(pair(18, { size: '1-2' })).notShoe).toBe(true);
  expect(iiLine(pair(19, { size: '9  M' }))).toMatchObject({ notShoe: false, size: '9M/10.5W' });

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
  // Any whole number from 1 up is a page size (a page larger than the list is the whole list).
  expect(parsePageSize('5')).toBe(5); expect(parsePageSize('1')).toBe(1); expect(parsePageSize('5001')).toBe(5001); expect(parsePageSize('10000000')).toBe(10000000);
  for (const bad of ['', '0', '10.5', 'abc', '-5', '1e2']) expect(parsePageSize(bad)).toBeNull();
  expect(pageOf([1, 2, 3], 1, 60001)).toEqual({ page: 1, pages: 1, rows: [1, 2, 3] });
  // A page number is a whole number: a fraction cannot make an overlapping slice.
  expect(pageOf(Array.from({ length: 250 }, (_, i) => i), '1.5', 100)).toMatchObject({ page: 1 });
  expect(pageOf(Array.from({ length: 250 }, (_, i) => i), '1.5', 100).rows[0]).toBe(0);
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
    // In-store buys are listed to the stores by hand, never through II.
    const [store] = await q(`INSERT INTO batches (batch_code, supplier_name, date_received, kind) VALUES ($1, 'E2E IIX', '2026-11-10', 'instore') RETURNING id`, [`E2E-IIX-S-${stamp}`]);
    extraBatches.push(store.id);
    gone.push(await add('instore', { batch: store.id, size: '14' }));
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
    const res = await request.get('/api/ii-export', { headers: ADMIN });
    expect(res.ok(), await res.text()).toBeTruthy();
    const body = await res.json();
    const mine = body.rows.filter((r) => r.sku === SKU);
    expect(mine.map((r) => Number(r.id)).sort()).toEqual([own, byUpc, bySize, none, back, viaCode, noSize, women, existing].sort());
    for (const id of gone) expect(body.rows.some((r) => Number(r.id) === id)).toBe(false);
    const line = (id) => iiLine(mine.find((r) => Number(r.id) === id));
    expect(line(own)).toMatchObject({ cost: 75, costSource: 'pair', unitPrice: 112, acquiredAt: '2026-11-10T12:00:00.000Z', brand: 'Nike', styleId: SKU });
    expect(line(byUpc)).toMatchObject({ cost: 75, costSource: 'upc' });
    expect(line(bySize)).toMatchObject({ cost: 61, costSource: 'size' });
    expect(line(none)).toMatchObject({ cost: 0, costSource: 'none', unitPrice: 0 });
    expect(line(viaCode)).toMatchObject({ cost: 44, costSource: 'size' });             // through the shared style code
    expect(line(noSize)).toMatchObject({ cost: 0, costSource: 'none' });                 // two unknown sizes are not "the same size"
    expect(line(women)).toMatchObject({ size: '5.5M/7W' });                              // the pair's gender reached the size
    expect(twin).toHaveLength(1);
    const any = (id) => iiLine(body.rows.find((r) => Number(r.id) === Number(id)));
    expect(any(m8.id)).toMatchObject({ cost: 100, costSource: 'size', size: '8M/9.5W' }); // "8 M" written on it: the MEN'S 8's cost, whatever the gender says
    expect(any(ab.id)).toMatchObject({ cost: 80, costSource: 'size' });                  // the newer one, on the SECOND code
    expect(any(plain.id)).toMatchObject({ cost: 75, costSource: 'size' });               // through the hyphen-less spelling
    expect(any(spelt.id)).toMatchObject({ cost: 61, costSource: 'size' });               // "10.0" and "10 M" are the same size
    expect(any(w8.id)).toMatchObject({ cost: 60, costSource: 'size', size: '6.5M/8W' }); // the women's 8, not the newer men's 8
  } finally {
    await q(`DELETE FROM items WHERE batch_id = ANY($1::bigint[])`, [[batch.id, boxes.id, ...extraBatches]]);
    await q(`DELETE FROM batches WHERE id = ANY($1::bigint[])`, [[batch.id, boxes.id, ...extraBatches]]);
  }
});

test('the page: a page of N rows downloads N rows, ticked rows download only those, the markup and size settings reach the file', async ({ page }) => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: 1000 + i, vin: `SBM-T-${1000 + i}`, name: `Nike Test Shoe ${i + 1}`, sku: `TS${String(1000 + i)}-100`,
    size: '9', upc: null, status: 'in_stock', global_indicator: 100, cost: i % 2 ? 50 : null, upc_cost: null, size_cost: null,
    created_at: '2026-11-01T10:00:00.000Z', date_received: '2026-11-01', location_code: 'A1-01', kind: 'receiving' }));
  rows[0].global_indicator = null;
  let serve = rows; let reads = 0;
  await page.route('**/api/ii-export', (route) => { reads += 1; return route.fulfill({ json: { ok: true, rows: serve, at: '2026-12-04T15:00:00.000Z' } }); });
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
  await expect(page.getByRole('button', { name: /CSV — selected \(2\)/ })).toBeEnabled();    // the ticks are PAIRS: a setting does not untick them
  await page.getByRole('button', { name: 'Clear the selection' }).click();
  await expect(page.getByRole('button', { name: /CSV — selected \(0\)/ })).toBeDisabled();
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
  await page.getByLabel('Show').selectOption('all');

  // Ticked under one search, then under another: both are in "selected", and both are in the file.
  await page.getByLabel('Search').fill('SBM-T-1010');
  await trs.first().getByRole('checkbox').check();
  await page.getByLabel('Search').fill('SBM-T-1020');
  await trs.first().getByRole('checkbox').check();
  await expect(page.getByRole('button', { name: /CSV — selected \(2\)/ })).toBeEnabled();
  // The list is read again at the moment of the download: a pair sold since the page was opened is not in the file.
  const before = reads;
  serve = rows.filter((r) => r.vin !== 'SBM-T-1010');
  got = await save(/CSV — selected \(2\)/);
  expect(reads).toBe(before + 1);
  expect(got.lines.slice(1).map((l) => l.split(',')[0])).toEqual(['Nike Test Shoe 21']);
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('1 pair was left out: no longer in stock to sell');
  await page.getByLabel('Search').fill('');
  await expect(page.getByRole('status').first()).toContainText('249 pairs');

  // A page size that is not a number: the list still shows, but "this page" is not a file you can trust.
  await page.getByLabel('Rows on a page').fill('0');
  await expect(page.locator('.error')).toContainText('Rows on a page must be a whole number, 1 or more');
  await expect(page.getByRole('button', { name: /CSV — this page/ })).toBeDisabled();
  await page.getByLabel('Rows on a page').fill('7');                             // any whole number is a page size
  await expect(trs).toHaveCount(7);
  got = await save(/CSV — this page \(7\)/);
  expect(got.lines).toHaveLength(8);
  await page.getByLabel('Rows on a page').fill('6000');                          // larger than the list: one page, all of it
  await expect(page.locator('.iix-pager')).toContainText('Page 1 of 1');
  await expect(page.getByRole('button', { name: /CSV — this page \(249\)/ })).toBeEnabled();
  await page.getByLabel('Rows on a page').fill('100');

  // Not a shoe size: counted, shown on its own, in no file.
  serve = [...rows, { ...rows[5], id: 9001, vin: 'SBM-T-9001', name: 'Nike x Stussy Hoodie', size: 'M' }];
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(page.getByRole('status').first()).toContainText('250 pairs · 250 rows');
  await page.getByRole('button', { name: /1 left out: not a shoe/ }).click();
  await expect(trs).toHaveCount(1);
  await expect(trs.first()).toContainText('Nike x Stussy Hoodie');
  await expect(trs.first()).toContainText('Left out: “M” is not a shoe size');
  for (const name of [/CSV — selected/, /CSV — this page/, /CSV — everything/]) await expect(page.getByRole('button', { name })).toBeDisabled();
  await page.getByLabel('Show').selectOption('all');
  got = await save(/CSV — everything \(250\)/);
  expect(got.lines.some((l) => l.includes('Hoodie'))).toBe(false);

  // COMBINED rows and a re-read: the file is the PAIRS that were on the row. Sold pairs drop out without taking
  // the row with them, and a pair that arrived since does not ride along.
  await page.getByRole('button', { name: 'Clear the selection' }).click();       // the ticks from above are still held: start clean
  const twin = (id, more = {}) => ({ ...rows[9], id, vin: `SBM-T-${id}`, name: 'Nike Combined Shoe', sku: 'CMB100-100', ...more });
  serve = [...rows, twin(8001), twin(8002), twin(8003)];
  await page.locator('.iix-field select').nth(1).selectOption('combined');
  await page.getByRole('button', { name: 'Read again' }).click();
  await page.getByLabel('Search').fill('CMB100-100');
  await expect(trs).toHaveCount(1);
  await expect(trs.first()).toContainText('3 pairs');
  await trs.first().getByRole('checkbox').check();
  await expect(page.getByRole('button', { name: /CSV — selected \(1\)/ })).toBeEnabled();
  // The list is read again BEFORE the download (the button here; a live update does the same): 8001 has sold and
  // 8004 has arrived. What was ticked is still pairs 8001–8003: the row of three now holds a pair that was not
  // ticked, so it shows unticked, and "selected" is the two ticked pairs that are left — not zero, not four.
  serve = [...rows, twin(8002), twin(8003), twin(8004)];
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(trs.first()).toContainText('3 pairs');
  await expect(trs.first().getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByRole('button', { name: /CSV — selected \(1\)/ })).toBeEnabled();
  got = await save(/CSV — selected \(1\)/);
  expect(got.lines).toHaveLength(2);
  expect(got.lines[1]).toContain('Nike Combined Shoe,');
  expect(got.lines[1].split(',').at(-2)).toBe('2');                               // Quantity: 8002 + 8003
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('1 pair was left out: no longer in stock to sell');   // 8001, gone before the click
  // And when the change lands only at the download itself: 8002 sells in that moment.
  serve = [...rows, twin(8003), twin(8004)];
  got = await save(/CSV — selected \(1\)/);
  expect(got.lines[1].split(',').at(-2)).toBe('1');
  await expect(page.getByRole('status').filter({ hasText: 'Downloaded' })).toContainText('2 pairs were left out: no longer in stock to sell');
  await page.getByRole('button', { name: 'Clear the selection' }).click();
  await page.getByLabel('Search').fill('');
  await page.locator('.iix-field select').nth(1).selectOption('pair');
  serve = rows;
  await page.getByRole('button', { name: 'Read again' }).click();
  await expect(page.getByRole('status').first()).toContainText('250 pairs · 250 rows');
  await page.getByRole('button', { name: /with no price/ }).click();

  // On a phone nothing outside the table's own scroller runs off the side.
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = await page.evaluate(() => [...document.querySelectorAll('.iix-page *')].filter((el) => !el.closest('.bc-scroll, pre') && el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((el) => `${el.tagName}.${el.className}`));
  expect(wide).toEqual([]);
  if (process.env.SHOT) { await page.setViewportSize({ width: 1440, height: 900 }); await page.getByLabel('Show').selectOption('all'); await page.screenshot({ path: process.env.SHOT }); }
});

test('the warehouse has no II Export: no card, and the address itself opens Home', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/ii-export', (route) => { asked += 1; return route.continue(); });
  await loginAs(page, 'warehouse');
  await page.goto('/');
  await expect(page.getByText('Inventory', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('II Export')).toHaveCount(0);
  await page.goto('/ii-export');
  await expect(page.getByText('Receive New')).toBeVisible();                       // Home, not the export page
  await expect(page.locator('.iix-page')).toHaveCount(0);
  expect(asked).toBe(0);
});
