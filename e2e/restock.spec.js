// Restock (docs/context/restock.md): good sellers that are low or sold out, per size, with
// what is already ours or on the way — and the Telegram group that is told.
//
// What has to hold:
//   · STOCK is Shopify's (an oversold size is 0, an archived listing is not stock); SALES are
//     the window's, every channel; a shoe is a job when it sold the "sells well" number and is
//     sold out, under the low-days line, or has a size that sold at zero;
//   · pairs here-but-unlisted, on pre-sell and on order COVER a shoe (no alert, hidden by default),
//     each physical pair counted ONCE (an order's two lists; a pre-sell row listed against an order);
//     approved-to-buy pairs are shown and never counted; held / PH-excluded pairs are not cover;
//   · the decisions use the exact pace, not the rounded number on screen; a size with no quantity
//     on Shopify is unknown, not zero; sales and stock of one size meet whatever the label's shape;
//   · the group hears of a sellout ONCE, again only after stock came back; the first run ever
//     posts nothing; one daily list per EST day; no chat = nothing sent and no backlog later;
//   · a failed or PARTIAL Shopify read, or an empty stock copy, never replaces the list, and a
//     save that fails half-way leaves the old list whole;
//   · the page reads the saved list; suppliers get nothing; only an admin changes settings.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv, loginAs } from './helpers/auth.js';
import {
  buildRestock, fastSellerSheets, restockedSince, reportMemo, reportCaption, cleanMemo, alertedToday, lowMessage, introMessage, restockSettings, exactSettings, daysLeft, paceDays, lastsUnder, netSupply, codesOf, codeGroups, isSizeLabel, needsRestock, restockPaste, buyListNote, soldOutMessage, dailyMessage, tgLength, TG_LIMIT, styleKey, RESTOCK_DEFAULTS,
} from '../src/lib/restock.js';
import { buildRestockReport, restockReportPass, sendRestockReportNow, dailyListOn, sendRestockIntro, pinProblem } from '../api/_lib/restock.js';
import { runRestock, restockAlertPass, isNewForDaily, restockWorkerEnabled, jobRow, snapshotOf, stockCopyComplete, claimRestockDay, releaseRestockDay, readRestockSettings, SETTINGS_KEY } from '../api/_lib/restock.js';

import { prevFullRead, lastGoodFullRead } from '../api/_lib/listings-watch.js';
import { parsePoPaste } from '../src/lib/poPaste.js';
import { estDate as estDateOf } from '../src/lib/format.js';
import { buildXlsxBook } from '../src/lib/xlsx.js';
import { unzipSync, strFromU8 } from 'fflate';
import fs from 'node:fs';

loadEnv();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-6);
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const ADMIN = auth({ uid: 990401, username: 'e2e_rs_admin', name: 'E2E RS Admin', role: 'admin' });
const WH = auth({ uid: 990402, username: 'e2e_rs_wh', name: 'E2E RS Wh', role: 'warehouse' });
const SUP = auth({ uid: 990403, username: 'e2e_rs_sup', name: 'E2E RS Sup', role: 'supplier' });
// A carries a hyphen on purpose: a scan resolves to the code WITHOUT it, and must still open the row.
const A = `E2ERS-${stamp}-A`; const B = `E2ERS${stamp}B`; const C = `E2ERS${stamp}C`;
// D is all digits and a hyphen (like 315122-111): typed without the hyphen it LOOKS like a barcode.
const D = `9${stamp}-111`;
// E sold, but none of its sales has a size, and Shopify does not list it.
const E = `E2ERS${stamp}E`;

const v = (style, size, qty, extra = {}) => ({ style, size, qty, product_title: `Shoe ${style} (${style})`, image: null, status: 'ACTIVE', ...extra });
const sale = (style, sizes, extra = {}) => ({ style_id: style, name: `Shoe ${style}`, sold: Object.values(sizes).reduce((a, b) => a + b, 0), sizes, last_sold: '2026-12-01', ...extra });
const one = (rows, style) => rows.find((r) => styleKey(r.style) === styleKey(style));

test.afterAll(async () => {
  await pool.query(`DELETE FROM restock_rows WHERE style LIKE 'E2ERS%' OR name LIKE 'E2ERS%'`);
  // A note with no list under it (an empty database: only our rows were ever there) goes too.
  await pool.query(`DELETE FROM app_settings WHERE key = 'restock_snapshot' AND NOT EXISTS (SELECT 1 FROM restock_rows)`);
  await pool.query(`DELETE FROM restock_alerted WHERE style LIKE 'E2ERS%'`);
  await pool.query(`DELETE FROM app_settings WHERE key = 'restock_daily_day_e2e'`);
  await pool.query(`DELETE FROM presell_sales WHERE order_id LIKE 'E2ERS-%'`);
  await pool.query(`DELETE FROM presell_stock WHERE sku LIKE 'E2ERS%'`);
  await pool.query(`DELETE FROM purchase_orders WHERE supplier_name = 'E2E Restock'`);
  await pool.query(`DELETE FROM items WHERE vin LIKE 'E2ERS-%'`);
  await pool.query(`DELETE FROM batches WHERE batch_code LIKE 'E2ERS-%'`);
  await pool.end();
});

test('settings: the starting numbers, and anything unusable falls back to them', () => {
  expect(RESTOCK_DEFAULTS).toEqual({ minSold: 10, windowDays: 30, lowDays: 7 });
  expect(restockSettings(null)).toEqual(RESTOCK_DEFAULTS);
  expect(restockSettings({ minSold: '25', windowDays: 14, lowDays: '3' })).toEqual({ minSold: 25, windowDays: 14, lowDays: 3 });
  expect(restockSettings({ minSold: 0, windowDays: 45, lowDays: -2 })).toEqual(RESTOCK_DEFAULTS);
  expect(restockSettings({ minSold: 'abc', windowDays: null, lowDays: 9999 })).toEqual(RESTOCK_DEFAULTS);
});

test('days of stock left: stock over the window’s pace; no sale = no pace', () => {
  expect(daysLeft(10, 30, 30)).toBe(10);
  expect(daysLeft(1, 27, 30)).toBe(1.1);
  expect(daysLeft(0, 5, 30)).toBe(0);
  expect(daysLeft(-1, 5, 30)).toBe(0);
  expect(daysLeft(12, 0, 30)).toBeNull();
  expect(paceDays(10, 43, 30)).toBeCloseTo(6.9767, 3);      // the decision's number: not rounded
  expect(daysLeft(10, 43, 30)).toBe(7);                     // the number a person reads
});

test('the line is drawn on the exact pace, not on the rounded number shown', () => {
  const at = (stock, sold, extra = {}) => one(buildRestock({ variants: [v('TH-1', '9', stock)], sales: [sale('TH-1', { 9: sold })], ...extra }), 'TH-1');
  expect(at(10, 43)).toMatchObject({ state: 'low', days_left: 7 });           // 6.98 days: under 7, though it reads "7"
  expect(at(7, 30)).toMatchObject({ state: 'ok', days_left: 7 });             // exactly 7: not under
  expect(at(10, 42)).toMatchObject({ state: 'ok' });                          // 7.14
  // The same for cover: 0 in stock, 43 a month — 10 pairs coming is 6.98 days (not covered), 11 is 7.7.
  expect(at(0, 43, { incoming: [{ sku: 'TH-1', size: '9', qty: 10 }] })).toMatchObject({ state: 'sold_out', covered: false });
  expect(at(0, 43, { incoming: [{ sku: 'TH-1', size: '9', qty: 11 }] })).toMatchObject({ state: 'sold_out', covered: true });

  // EXACTLY the line, in a window where the division does not come out even: 18 pairs at 18 a
  // week is 7 days — and 18 / (18 / 7) is 6.999999999999999. Seven days is not "under 7".
  expect(18 / (18 / 7)).toBeLessThan(7);
  expect(lastsUnder(18, 18, 7, 7)).toBe(false);
  expect(lastsUnder(17, 18, 7, 7)).toBe(true);
  expect(lastsUnder(19, 18, 7, 7)).toBe(false);
  expect(lastsUnder(5, 0, 7, 7)).toBe(false);                                // no sale, no pace
  const wk = (stock, extra = {}) => one(buildRestock({ variants: [v('TH-7', '9', stock)], sales: [sale('TH-7', { 9: 18 })], settings: { windowDays: 7 }, ...extra }), 'TH-7');
  expect(wk(18)).toMatchObject({ state: 'ok', days_left: 7 });
  expect(wk(17)).toMatchObject({ state: 'low' });
  expect(wk(19)).toMatchObject({ state: 'ok' });
  expect(wk(0, { incoming: [{ sku: 'TH-7', size: '9', qty: 18 }] })).toMatchObject({ state: 'sold_out', covered: true });
  expect(wk(0, { incoming: [{ sku: 'TH-7', size: '9', qty: 17 }] })).toMatchObject({ state: 'sold_out', covered: false });
});

test('sales and stock of one size meet: "9 / Red" is size 9; no-size sales and stock stay in the totals', () => {
  // A sale is named by the variant's whole title, a listing by its size option.
  const multi = one(buildRestock({ variants: [v('SZ-9', '9', 12)], sales: [sale('SZ-9', { '9 / Red': 12 })] }), 'SZ-9');
  expect(multi).toMatchObject({ state: 'ok', sold: 12, stock: 12, suggest: 0 });
  expect(multi.sizes).toHaveLength(1);
  // Stock on a "Default Title" listing beside a sized one is still stock.
  const dflt = one(buildRestock({ variants: [v('DF-1', 'Default Title', 8), v('DF-1', '9', 0)], sales: [sale('DF-1', { 9: 10 })] }), 'DF-1');
  expect(dflt).toMatchObject({ stock: 8, sold: 10, state: 'sizes_out' });
  expect(dflt.sizes_out).toEqual(['9']);
  // Sales with no size beside sales with one: both count for the shoe, sizes add up to it.
  const mixed = one(buildRestock({ variants: [v('DF-2', '9', 30)], sales: [sale('DF-2', { 'Default Title': 10, 9: 2 })] }), 'DF-2');
  expect(mixed).toMatchObject({ sold: 12, good: true, state: 'ok' });
  expect(mixed.sizes.reduce((n, z) => n + z.sold, 0)).toBe(12);
  expect(mixed.sizes.find((z) => z.size === '')).toMatchObject({ sold: 10, out: false, suggest: 0 });   // nothing to buy in "no size"
  // A sale with NO variant title at all (the feed leaves it out of `sizes`): 12 sold, 2 of them a size 9.
  const bare = one(buildRestock({ variants: [v('DF-3', '9', 2)], sales: [{ style_id: 'DF-3', name: 'x', sold: 12, sizes: { 9: 2 } }] }), 'DF-3');
  expect(bare).toMatchObject({ sold: 12, state: 'low' });
  expect(bare.sizes.map((z) => [z.size, z.sold])).toEqual([['9', 2], ['', 10]]);                        // the detail adds up to the shoe
  // Pairs on an order with no size on the line: they count for the SHOE (it is covered), for no one size.
  const loose = one(buildRestock({ variants: [v('DF-4', '9', 0)], sales: [sale('DF-4', { 9: 30 })], incoming: [{ sku: 'DF-4', size: '', qty: 10 }] }), 'DF-4');
  expect(loose).toMatchObject({ state: 'sold_out', incoming: 10, covered: true });
  expect(loose.sizes.find((z) => z.size === '')).toMatchObject({ incoming: 10, suggest: 0 });
  expect(loose.sizes.find((z) => z.size === '9')).toMatchObject({ incoming: 0, suggest: 30 });
  expect(loose.sizes.reduce((n, z) => n + z.incoming, 0)).toBe(loose.incoming);
});

test('a size with NO quantity on Shopify is unknown — not zero, not a job, nothing to buy', () => {
  const rows = buildRestock({
    variants: [v('UK-1', '9', null), v('UK-2', '9', 0), v('UK-3', '9', -2), v('UK-4', '9', null), v('UK-4', '10', 500)],
    sales: [sale('UK-1', { 9: 30 }), sale('UK-2', { 9: 30 }), sale('UK-3', { 9: 30 }), sale('NO-ROW', { 9: 30 }), sale('UK-4', { 9: 5, 10: 5 })],
  });
  const u = one(rows, 'UK-1');
  expect(u).toMatchObject({ state: 'unknown', good: true, suggest: 0, covered: false });
  expect(u.sizes[0]).toMatchObject({ unknown: true, out: false, days_left: null });
  expect(needsRestock(u)).toBe(false);
  expect(one(rows, 'UK-2')).toMatchObject({ state: 'sold_out', suggest: 30 });      // a confirmed zero
  expect(one(rows, 'UK-3')).toMatchObject({ state: 'sold_out', stock: 0 });          // oversold
  expect(one(rows, 'NO-ROW')).toMatchObject({ state: 'sold_out', on_shopify: false }); // no listing at all
  expect(one(rows, 'UK-4')).toMatchObject({ state: 'ok', stock: 500 });              // plenty that we CAN see
  // Mixed: one size at a confirmed zero, another with no quantity. Unknown — and NO buy list at all.
  for (const mix of [
    { variants: [v('UK-5', '9', 0), v('UK-5', '10', null)], sales: [sale('UK-5', { 9: 30 })] },
    { variants: [v('UK-5', '9', null), v('UK-5', '10', 0)], sales: [sale('UK-5', { 9: 5, 10: 10 })] },
  ]) {
    const m = one(buildRestock(mix), 'UK-5');
    expect(m).toMatchObject({ state: 'unknown', suggest: 0, sizes_out: [] });
    expect(m.sizes.every((z) => z.suggest === 0 && z.out === false)).toBe(true);
    expect(restockPaste(m)).toBe('');
  }
});

// The supply half of netSupply's answer (it also hands on which codes are one shoe).
const supply = (...a) => { const { incoming, presell } = netSupply(...a); return { incoming, presell }; };

test('one pair is one pair: pre-sell stock listed against an order still on its way, order by order', () => {
  const inc = [{ po_id: 1, sku: 'NS-1', size: '9', qty: 4 }];
  const pre = (o) => [{ sku: 'NS-1', size: '9', remaining: 0, unattributed: 0, links: [], ...o }];
  const out = (qty) => [{ sku: 'NS1', size: '9', qty }];          // named by the shoe's code(s), punctuation gone
  // Four unsold pre-sell pairs listed against that four-pair order ARE those four pairs.
  expect(supply(inc, pre({ remaining: 4, links: [{ po_id: 1, qty: 4, sold: 0 }] }))).toEqual({ incoming: out(4), presell: [] });
  // One of them already sold to a pre-sell buyer (the sale names this order): spoken for, three left.
  expect(supply(inc, pre({ sku: 'ns-1', remaining: 3, links: [{ po_id: 1, qty: 4, sold: 1 }] }))).toEqual({ incoming: out(3), presell: [] });
  // Pre-sell stock with no order behind it is its own supply.
  expect(supply(inc, pre({ remaining: 4, unattributed: 2 }))).toEqual({ incoming: out(4), presell: out(4) });
  // Six for sale, four of them on the order: two more are already here.
  expect(supply(inc, pre({ remaining: 6, links: [{ po_id: 1, qty: 4, sold: 0 }] })).presell).toEqual(out(2));
  // All four sold before they landed: nothing of that order covers a new need.
  expect(supply(inc, pre({ links: [{ po_id: 1, qty: 4, sold: 4 }] }))).toEqual({ incoming: [], presell: [] });

  // The order has NO list yet (allowed): it lists nothing, so its eight pre-sell pairs stay supply.
  expect(supply([], pre({ remaining: 8, links: [{ po_id: 1, qty: 8, sold: 0 }] }))).toEqual({ incoming: [], presell: out(8) });
  // …and an order that lists OTHER sizes only is the same for this size.
  expect(supply([{ po_id: 1, sku: 'NS-1', size: '12', qty: 8 }], pre({ remaining: 8, links: [{ po_id: 1, qty: 8, sold: 0 }] })).presell).toEqual(out(8));
  // A SECOND order for the same size keeps its own pairs: 8 linked (order 1) + 8 more (order 2) = 16.
  const two = [{ po_id: 1, sku: 'NS-1', size: '9', qty: 8 }, { po_id: 2, sku: 'NS-1', size: '9', qty: 8 }];
  expect(supply(two, pre({ remaining: 8, links: [{ po_id: 1, qty: 8, sold: 0 }] }))).toEqual({ incoming: out(16), presell: [] });
  // …and when order 1's eight are all sold to buyers, order 2's eight are still free.
  expect(supply(two, pre({ links: [{ po_id: 1, qty: 8, sold: 8 }] }))).toEqual({ incoming: out(8), presell: [] });

  // A SALE NAMES ITS ORDER. Eight sales belong to an order that has already arrived (so it is
  // not among the links); eight unsold pairs are on a second order still on its way, which
  // lists eight. Those eight are free — nothing of the old order's sales comes off them.
  expect(supply([{ po_id: 2, sku: 'NS-1', size: '9', qty: 8 }], pre({ remaining: 8, unattributed: 0, links: [{ po_id: 2, qty: 8, sold: 0 }] }))).toEqual({ incoming: out(8), presell: [] });
  // Only a sale with NO order on record is guessed, and then against the orders on their way.
  expect(supply([{ po_id: 2, sku: 'NS-1', size: '9', qty: 8 }], pre({ remaining: 5, unattributed: 3, links: [{ po_id: 2, qty: 8, sold: 0 }] }))).toEqual({ incoming: out(5), presell: [] });
  // Never more than the order's linked pairs, known and guessed together.
  expect(supply([{ po_id: 2, sku: 'NS-1', size: '9', qty: 8 }], pre({ remaining: 0, unattributed: 50, links: [{ po_id: 2, qty: 3, sold: 2 }] }))).toEqual({ incoming: out(5), presell: [] });

  // THE ORDER SAYS "9", THE PRE-SELL ROW "9W" (the guard that linked them matched on the digits):
  // eight pairs, once — eight on the way, none extra on pre-sell.
  const nine = supply([{ po_id: 1, sku: 'NS-1', size: '9', qty: 8 }], [{ sku: 'NS-1', size: '9W', remaining: 8, unattributed: 0, links: [{ po_id: 1, qty: 8, sold: 0 }] }]);
  expect(nine).toEqual({ incoming: out(8), presell: [] });
  // 45 sold in 30 days: eight pairs last 5.3 days — NOT covered. And they sit on the listed size (9W), one row.
  const w = one(buildRestock({ variants: [v('NS-1', '9W', 0)], sales: [sale('NS-1', { '9W': 45 })], ...nine }), 'NS-1');
  expect(w).toMatchObject({ state: 'sold_out', covered: false, incoming: 8, presell: 0, suggest: 37 });
  expect(w.sizes.map((z) => [z.size, z.incoming])).toEqual([['9W', 8]]);
  // Two lines of that order with those digits (a 9 and a 9W): no guess is made between them.
  expect(supply([{ po_id: 1, sku: 'NS-1', size: '9', qty: 8 }, { po_id: 1, sku: 'NS-1', size: '9Y', qty: 2 }], [{ sku: 'NS-1', size: '9W', remaining: 8, unattributed: 0, links: [{ po_id: 1, qty: 8, sold: 0 }] }]).presell).toEqual([{ sku: 'NS1', size: '9W', qty: 8 }]);
});

test('two codes of one shoe: one row, and its pairs reach it whichever code each source uses', () => {
  expect(codesOf('315122-111 / cw2288-111')).toEqual(['315122111', 'CW2288111']);
  const A1 = '315122-111'; const B1 = 'CW2288-111'; const both = `${A1}/${B1}`;
  const shoeUnder = (code, more) => one(buildRestock({ variants: [v(code, '9', 0)], sales: [sale(code, { 9: 30 })], ...more }), code);
  const named = '315122111/CW2288111';
  const g = codeGroups([both, 'X-1']);
  expect([g.of('cw2288-111'), g.first(A1), g.all(B1), g.multi(), g.of('NEVER-SEEN')]).toEqual([g.of(A1), g.of(B1), named, [named], 'NEVERSEEN']);

  // The order names both codes, the pre-sell row the second; all eight sold → nothing free.
  expect(supply([{ po_id: 7, sku: both, size: '9', qty: 8 }], [{ sku: B1, size: '9', remaining: 0, unattributed: 0, links: [{ po_id: 7, qty: 8, sold: 8 }] }])).toEqual({ incoming: [], presell: [] });
  // Four of eight sold → four free; the shoe (listed under the SECOND code) is not covered, Buy 26.
  const half = netSupply([{ po_id: 7, sku: both, size: '9', qty: 8 }], [{ sku: B1, size: '9', remaining: 4, unattributed: 0, links: [{ po_id: 7, qty: 8, sold: 4 }] }]);
  expect(half).toEqual({ incoming: [{ sku: named, size: '9', qty: 4 }], presell: [], aliases: [named] });
  expect(shoeUnder(B1, half)).toMatchObject({ state: 'sold_out', covered: false, incoming: 4, presell: 0, suggest: 26 });

  // Whichever way round the codes are written, the same eight unsold pairs give the same answer.
  const pre8 = (sku) => [{ sku, size: '9', remaining: 8, unattributed: 0, links: [{ po_id: 7, qty: 8, sold: 0 }] }];
  for (const [poSku, preSku] of [[A1, both], [both, B1], [both, both], [B1, both]]) {
    const net = netSupply([{ po_id: 7, sku: poSku, size: '9', qty: 8 }], pre8(preSku));
    expect(net, `${poSku} | ${preSku}`).toEqual({ incoming: [{ sku: named, size: '9', qty: 8 }], presell: [], aliases: [named] });
    expect(shoeUnder(B1, net), `${poSku} | ${preSku}`).toMatchObject({ covered: true, incoming: 8, presell: 0, suggest: 22 });
    expect(needsRestock(shoeUnder(B1, net))).toBe(false);
  }
  // Two orders: the first (both codes) all pre-sold under the second code; the second has eight
  // FREE pairs under the first code only. Still this shoe's: eight, covered, Buy 22.
  const twoPos = netSupply(
    [{ po_id: 1, sku: both, size: '9', qty: 8 }, { po_id: 2, sku: A1, size: '9', qty: 8 }],
    [{ sku: B1, size: '9', remaining: 0, unattributed: 0, links: [{ po_id: 1, qty: 8, sold: 8 }] }],
  );
  expect(twoPos.incoming).toEqual([{ sku: named, size: '9', qty: 8 }]);
  expect(shoeUnder(B1, twoPos)).toMatchObject({ state: 'sold_out', covered: true, incoming: 8, suggest: 22 });

  // ONE ROW PER SHOE. An order said the two codes are one shoe; Shopify holds 20 pairs under
  // the first, the sales are under the second. Not "20 in stock" beside a separate "sold out".
  const said = netSupply([{ po_id: 1, sku: both, size: '9', qty: 8 }], [{ sku: B1, size: '9', remaining: 0, unattributed: 0, links: [{ po_id: 1, qty: 8, sold: 8 }] }]);
  expect(said).toEqual({ incoming: [], presell: [], aliases: [named] });      // nothing free is left of that order — the alias still is
  const merged = buildRestock({ variants: [v(A1, '9', 20)], sales: [sale(B1, { 9: 30 })], ...said });
  expect(merged).toHaveLength(1);
  expect(merged[0]).toMatchObject({ style: A1, codes: ['315122111', 'CW2288111'], stock: 20, sold: 30, state: 'ok', good: true });
  // Without that knowledge they are two shoes (nothing says otherwise).
  expect(buildRestock({ variants: [v(A1, '9', 20)], sales: [sale(B1, { 9: 30 })] })).toHaveLength(2);
  // Our own unlisted pairs under the OTHER code count too: 1 on the way + 7 here = 8, covered, Buy 22.
  const mix = one(buildRestock({ variants: [v(B1, '9', 0)], sales: [sale(B1, { 9: 30 })], aliases: [both], incoming: [{ sku: named, size: '9', qty: 1 }], notListed: [{ sku: A1, size: '9', qty: 7 }] }), B1);
  expect(mix).toMatchObject({ style: B1, incoming: 1, not_listed: 7, covered: true, suggest: 22 });
  // …and a pre-sell row naming both codes is itself the statement that they are one shoe.
  const viaRow = netSupply([], [{ sku: both, size: '9', remaining: 0, unattributed: 0, links: [] }]);
  expect(one(buildRestock({ variants: [v(B1, '9', 0)], sales: [sale(B1, { 9: 30 })], ...viaRow, notListed: [{ sku: A1, size: '9', qty: 8 }] }), B1)).toMatchObject({ not_listed: 8, covered: true, suggest: 22 });
  // The row is shown under the code Shopify lists it by, whichever source was read first.
  expect(buildRestock({ variants: [v(B1, '9', 3)], sales: [sale(A1, { 9: 30 })], aliases: [both] })[0].style).toBe(B1);
});

test('the list to copy is one the buying screens can read', () => {
  // The listing is gone, so a sale's "9 / Red" has no listed size to meet: it is size 9 all the same.
  const gone = one(buildRestock({ variants: [], sales: [sale('IO2463-102', { '9 / Red': 7, '9 / Blue': 5, '10.5 / Red': 4 })] }), 'IO2463-102');
  expect(gone.sizes.map((z) => [z.size, z.sold])).toEqual([['9', 12], ['10.5', 4]]);
  const paste = restockPaste(gone);
  expect(paste).toBe('IO2463-102\n9 x 12\n10.5 x 4');
  // …and the purchase-order paste reads every pair of it (the whole variant title, it read none of).
  const read = parsePoPaste(paste);
  expect(read).toMatchObject({ pairs: 16, skipped: [] });
  expect(read.shoes).toEqual([expect.objectContaining({ sku: 'IO2463-102', sizes: [{ size: '9', qty: 12 }, { size: '10.5', qty: 4 }] })]);
  expect(parsePoPaste('IO2463-102\n9 / Red x 12').pairs).toBe(0);
  expect(['9', '10.5', '9W', '7Y', '10C', '5.5GS', ' 12 '].every(isSizeLabel)).toBe(true);
  expect(['', 'Red', '9 / Red', 'One Size', 'Default Title', 'M'].some(isSizeLabel)).toBe(false);
  // A label that is not a size at all never reaches the list; its pairs are still in the need.
  const odd = one(buildRestock({ variants: [], sales: [sale('PA-2', { 'One Size': 12, 9: 3 })] }), 'PA-2');
  expect(restockPaste(odd)).toBe('PA-2\n9 x 3');
  const onlyOdd = one(buildRestock({ variants: [], sales: [sale('PA-3', { 'One Size': 12 })] }), 'PA-3');
  expect(restockPaste(onlyOdd)).toBe('');
  expect(buyListNote(onlyOdd)).toEqual({ kind: 'no_size', need: 12, unsized: 12 });
});

test('why there is no list to copy: unknown stock, no size on the sales, or really covered', () => {
  const none = (o) => one(buildRestock(o), 'BN-1');
  // Every sale lacks a size, nothing in stock, nothing coming: pairs ARE needed — only the sizes are not known.
  const bare = none({ variants: [], sales: [{ style_id: 'BN-1', name: 'x', sold: 12, sizes: {} }] });
  expect(bare).toMatchObject({ state: 'sold_out', covered: false, sold: 12 });
  expect(bare.sizes.map((z) => [z.size, z.sold])).toEqual([['', 12]]);
  expect(restockPaste(bare)).toBe('');
  expect(buyListNote(bare)).toEqual({ kind: 'no_size', need: 12, unsized: 12 });
  // Mixed: 2 of 12 sales have a size and those are in stock; ten more pairs are still needed.
  const mixed = none({ variants: [v('BN-1', '9', 2)], sales: [{ style_id: 'BN-1', name: 'x', sold: 12, sizes: { 9: 2 } }] });
  expect(buyListNote(mixed)).toEqual({ kind: 'no_size', need: 10, unsized: 10 });
  // Really covered: nothing to buy.
  expect(buyListNote(none({ variants: [v('BN-1', '9', 50)], sales: [sale('BN-1', { 9: 10 })] }))).toEqual({ kind: 'covered' });
  expect(buyListNote(none({ variants: [v('BN-1', '9', 0), v('BN-1', '10', null)], sales: [sale('BN-1', { 9: 30 })] }))).toEqual({ kind: 'unknown' });
  // There IS a list: no note.
  expect(buyListNote(none({ variants: [v('BN-1', '9', 0)], sales: [sale('BN-1', { 9: 10 })] }))).toBeNull();
});

test('the four states, per shoe and per size', () => {
  const rows = buildRestock({
    variants: [
      v('SOLD-OUT', '9', 0), v('SOLD-OUT', '10', -1),                      // oversold is none left, not minus one
      v('LOW-1', '9', 1), v('LOW-1', '10', 1),
      v('SIZE-OUT', '9', 0), v('SIZE-OUT', '10', 40), v('SIZE-OUT', '11', 0),
      v('FINE-1', '9', 30), v('FINE-1', '10', 30),
      v('SLOW-1', '9', 0),
      v('NEVER-SOLD', '9', 5),
    ],
    sales: [
      sale('SOLD-OUT', { 9: 8, 10: 8 }), sale('LOW-1', { 9: 10, 10: 10 }),
      sale('SIZE-OUT', { 9: 6, 10: 6 }), sale('FINE-1', { 9: 6, 10: 6 }), sale('SLOW-1', { 9: 2 }),
    ],
  });
  const so = one(rows, 'SOLD-OUT');
  expect(so).toMatchObject({ state: 'sold_out', good: true, stock: 0, sold: 16, days_left: 0, covered: false, suggest: 16 });
  expect(so.sizes_out).toEqual(['9', '10']);

  const low = one(rows, 'LOW-1');
  expect(low).toMatchObject({ state: 'low', good: true, stock: 2, sold: 20, days_left: 3 });   // 2 pairs at 20 a month
  expect(low.sizes_out).toEqual([]);

  const sz = one(rows, 'SIZE-OUT');
  expect(sz).toMatchObject({ state: 'sizes_out', good: true, stock: 40 });
  expect(sz.sizes_out).toEqual(['9']);                                     // 11 is at zero but never sold: not "out"
  expect(sz.sizes.map((z) => [z.size, z.stock, z.sold, z.out, z.suggest])).toEqual([['9', 0, 6, true, 6], ['10', 40, 6, false, 0], ['11', 0, 0, false, 0]]);

  expect(one(rows, 'FINE-1')).toMatchObject({ state: 'ok', good: true });
  expect(one(rows, 'SLOW-1')).toMatchObject({ state: 'sold_out', good: false });   // sold out, but not a good seller
  expect(one(rows, 'NEVER-SOLD')).toMatchObject({ state: 'ok', good: false, sold: 0, days_left: null });

  expect(rows.filter(needsRestock).map((r) => r.style)).toEqual(['SOLD-OUT', 'LOW-1', 'SIZE-OUT']);   // worst first
});

test('the "sells well" and "running low" numbers move the line', () => {
  const input = { variants: [v('AA-1', '9', 5)], sales: [sale('AA-1', { 9: 15 })] };
  expect(one(buildRestock(input), 'AA-1')).toMatchObject({ good: true, state: 'ok', days_left: 10 });
  expect(one(buildRestock({ ...input, settings: { minSold: 20 } }), 'AA-1').good).toBe(false);
  expect(one(buildRestock({ ...input, settings: { lowDays: 14 } }), 'AA-1').state).toBe('low');
  // The pace is the window's: 15 pairs in 7 days empties 5 pairs in 2.3 days.
  expect(one(buildRestock({ ...input, settings: { windowDays: 7 } }), 'AA-1')).toMatchObject({ state: 'low', days_left: 2.3 });
});

test('style codes meet without their punctuation; a sold shoe with no listing is sold out; archived is not stock', () => {
  const rows = buildRestock({
    variants: [v('IO2463-102', '10', 3), v('GONE-1', '9', 4, { status: 'ARCHIVED' })],
    sales: [sale('io2463 102', { 10: 12 }), sale('GONE-1', { 9: 11 }), sale('NO-LISTING', { 9: 12 }), sale('NOSIZE-1', {}, { sold: 13 })],
  });
  expect(rows).toHaveLength(4);
  expect(one(rows, 'IO2463102')).toMatchObject({ sold: 12, stock: 3, on_shopify: true });
  expect(one(rows, 'GONE-1')).toMatchObject({ state: 'sold_out', stock: 0, on_shopify: false });
  expect(one(rows, 'NO-LISTING')).toMatchObject({ state: 'sold_out', good: true, on_shopify: false });
  expect(one(rows, 'NOSIZE-1')).toMatchObject({ sold: 13, good: true, state: 'sold_out' });   // a sale with no size still counts
});

test('covered: pairs here unlisted or on the way take a shoe off the job list; approved pairs never do', () => {
  const base = { variants: [v('CV-1', '9', 0), v('CV-1', '10', 0)], sales: [sale('CV-1', { 9: 15, 10: 15 })] };
  const plain = one(buildRestock(base), 'CV-1');
  expect(plain).toMatchObject({ state: 'sold_out', covered: false, suggest: 30 });

  const unlisted = one(buildRestock({ ...base, notListed: [{ sku: 'CV-1', size: '9', qty: 12 }] }), 'CV-1');
  expect(unlisted).toMatchObject({ state: 'sold_out', covered: true, not_listed: 12, suggest: 18 });   // still sold out on Shopify — but 12 days are in the building
  expect(needsRestock(unlisted)).toBe(false);

  const coming = one(buildRestock({ ...base, incoming: [{ sku: 'cv-1 / OTHER', size: '10', qty: 20 }] }), 'CV-1');   // a two-code pair lands on the code we know
  expect(coming).toMatchObject({ covered: true, incoming: 20 });
  expect(coming.sizes.find((z) => z.size === '10')).toMatchObject({ incoming: 20, suggest: 0 });

  const thin = one(buildRestock({ ...base, incoming: [{ sku: 'CV-1', size: '9', qty: 2 }] }), 'CV-1');   // 2 pairs = 2 days: under the 7-day line
  expect(thin).toMatchObject({ covered: false, incoming: 2 });

  // A shoe being pre-sold is never on Shopify: its pre-sell stock is what says it is not sold out.
  const pre = one(buildRestock({ variants: [], sales: [sale('PRE-1', { 9: 15 })], presell: [{ sku: 'PRE-1', size: '9', qty: 47 }] }), 'PRE-1');
  expect(pre).toMatchObject({ state: 'sold_out', on_shopify: false, covered: true, presell: 47, suggest: 0 });

  const approved = one(buildRestock({ ...base, approved: [{ sku: 'CV-1', size: '9', qty: 50 }] }), 'CV-1');
  expect(approved).toMatchObject({ covered: false, approved: 50, suggest: 30 });   // a plan, not stock

  // Sizes out: the shoe has weeks of stock, so the test is per size — every size that is out needs a pair.
  const so = { variants: [v('SZ-1', '9', 0), v('SZ-1', '10', 0), v('SZ-1', '11', 60)], sales: [sale('SZ-1', { 9: 5, 10: 5, 11: 5 })] };
  expect(one(buildRestock({ ...so, incoming: [{ sku: 'SZ-1', size: '9', qty: 3 }] }), 'SZ-1')).toMatchObject({ state: 'sizes_out', covered: false });
  expect(one(buildRestock({ ...so, incoming: [{ sku: 'SZ-1', size: '9', qty: 3 }], notListed: [{ sku: 'SZ-1', size: '10', qty: 1 }] }), 'SZ-1')).toMatchObject({ state: 'sizes_out', covered: true });

  // Pairs for a shoe that neither sells nor is listed add no row.
  expect(buildRestock({ ...base, incoming: [{ sku: 'UNKNOWN-9', size: '9', qty: 5 }] })).toHaveLength(1);
});

test('the list to buy, and the two Telegram messages', () => {
  const rows = buildRestock({
    variants: [v('MSG-1', '9', 0), v('MSG-1', '10', 2), v('MSG-2', '9', 0)],
    sales: [sale('MSG-1', { 9: 9, 10: 6 }), sale('MSG-2', { 9: 20 })],
    notListed: [{ sku: 'MSG-1', size: '9', qty: 1 }],
  });
  const m1 = one(rows, 'MSG-1'); const m2 = one(rows, 'MSG-2');
  expect(restockPaste(m1)).toBe('MSG-1\n9 x 8\n10 x 4');
  expect(restockPaste(one(buildRestock({ variants: [v('OK-1', '9', 50)], sales: [sale('OK-1', { 9: 10 })] }), 'OK-1'))).toBe('');

  const out = text(soldOutMessage([m2], { windowDays: 30, url: 'https://x.test/restock' }));
  expect(out).toContain('Sold out — restock?');
  expect(out).toContain('MSG-2 Shoe MSG-2 (MSG-2)');
  expect(out).toContain('SOLD OUT · sold 20 in 30 days');
  expect(out).toContain('https://x.test/restock');

  const daily = text(dailyMessage([m1, m2], { windowDays: 30, day: '2026-12-05', isNew: (r) => r.style === 'MSG-1' }));
  expect(daily).toContain('Restock list — 2026-12-05');
  expect(daily).toContain('2 good sellers low or out: 1 sold out · 1 running low · 0 with sizes out');
  expect(daily).toContain('2 pairs left, about 4 days · sold 15 in 30 days · sizes out: 9 · 1 here, not listed');
  expect(daily.indexOf('🆕 MSG-1')).toBeGreaterThan(-1);
  expect(daily.indexOf('🆕 MSG-1')).toBeLessThan(daily.indexOf('MSG-2'));           // new ones first
  // Capped to one message.
  const many = Array.from({ length: 60 }, (_, i) => ({ ...m2, style: `MANY-${i}`, name: 'A fairly long shoe name that takes up room (MANY)' }));
  const capped = text(dailyMessage(many, { windowDays: 30, day: '2026-12-05' }));
  expect(capped).toContain('…and 40 more on the Restock page');
  expect(tgLength(dailyMessage(many, { windowDays: 30, day: '2026-12-05' }))).toBeLessThan(TG_LIMIT);

  // Long names, long runs of sizes, characters Telegram needs escaped, a link: still ONE message,
  // and the count of what was left out is right.
  const sizes = Array.from({ length: 30 }, (_, i) => `${i + 4}.5W`);
  const long = Array.from({ length: 20 }, (_, i) => ({ ...m1, style: `LONG-${i}`, state: 'low', sizes_out: sizes, name: `${'<&> '.repeat(45)}end` }));
  for (const lines of [dailyMessage(long, { windowDays: 30, day: '2026-12-05', url: 'https://x.test/restock', isNew: () => true }), soldOutMessage(long.map((r) => ({ ...r, state: 'sold_out' })), { windowDays: 30, url: 'https://x.test/restock' })]) {
    expect(tgLength(lines)).toBeLessThan(TG_LIMIT);
    const shown = lines.filter((l) => typeof l !== 'string' && /LONG-/.test(l.b)).length;
    expect(shown).toBeGreaterThan(0);
    if (shown < 20) expect(text(lines)).toContain(`…and ${20 - shown} more on the Restock page`);
    expect(text(lines)).toContain('https://x.test/restock');
  }
});

test('the server run: one whole list or none — a failed, partial or empty read keeps the last one', async () => {
  const states = []; let saved = null;
  const io = (over = {}) => ({
    configured: () => true, settings: async () => ({ ...RESTOCK_DEFAULTS }),
    sales: async () => ({ orders: 3, units: 31, unmatched_units: 2, truncated: false, complete: true, styles: [sale('RUN-1', { 9: 20 }), sale('RUN-2', { 9: 11 })] }),
    variants: async () => [v('RUN-1', '9', 0), v('RUN-2', '9', 90), v('RUN-3', '9', 4)],
    notListed: async () => [], approved: async () => [],
    // Four pairs coming, the same four pre-listed against that order: four of supply.
    incoming: async () => [{ po_id: 1, sku: 'RUN-1', size: '9', qty: 4 }],
    presell: async () => [{ sku: 'RUN-1', size: '9', remaining: 4, unattributed: 0, links: [{ po_id: 1, qty: 4, sold: 0 }] }],
    stockCheck: async () => ({ state: 'done', at: '2026-12-05T00:00:00Z', truncated: false }),
    save: async (rows, at, snapshot) => { saved = { rows, at, snapshot }; return { saved: true }; },
    state: async (o) => { states.push(o); },
    ...over,
  });
  expect(await runRestock({ by: 'test', io: io() })).toEqual({ ok: true, shoes: 3, jobs: 1 });
  // A listed shoe that has not sold is kept too (a scan must find it); it is just not a job.
  expect(saved.rows.map((r) => r.style)).toEqual(['RUN-1', 'RUN-2', 'RUN-3']);
  expect(one(saved.rows, 'RUN-3')).toMatchObject({ sold: 0, stock: 4, state: 'ok', good: false });
  expect(one(saved.rows, 'RUN-1')).toMatchObject({ incoming: 4, presell: 0, covered: false });
  expect(states[0]).toMatchObject({ state: 'running', by: 'test', windowDays: 30 });
  expect(states.at(-1)).toMatchObject({ state: 'done', shoes: 3, jobs: 1, orders: 3, units: 31, unmatched: 2 });
  expect(saved.at).toBe(states[0].startedAt);
  // The list is saved WITH the numbers it was made from.
  expect(saved.snapshot).toMatchObject({ windowDays: 30, minSold: 10, lowDays: 7, shoes: 3, jobs: 1 });
  expect(saved.snapshot.gen).toMatch(/^[0-9a-f-]{36}$/);                            // each publication has its own id
  expect(states.every((x) => x.runId === saved.snapshot.gen)).toBe(true);            // …and its status carries the same one

  for (const [over, say] of [
    [{ configured: () => false }, /Shopify isn’t set up/],
    [{ sales: async () => ({ error: 'Shopify sales lookup failed' }) }, /Shopify sales lookup failed/],
    [{ sales: async () => ({ error: 'not permitted' }) }, /read_orders/],
    // Shopify stopped part-way: even with shoes in hand, an incomplete window is not a list.
    [{ sales: async () => ({ orders: 15000, units: 15000, truncated: true, styles: [sale('RUN-1', { 9: 20 })] }) }, /sales are incomplete.*last good list was kept/],
    [{ sales: async () => ({ orders: 15000, units: 15000, truncated: true, styles: [] }) }, /sales are incomplete/],
    // Shopify answered 200 but a page could not be read: what came back is PART of the sales (or none).
    [{ sales: async () => ({ orders: 0, units: 0, truncated: false, complete: false, styles: [] }) }, /could not be read to the end.*last good list was kept/],
    [{ sales: async () => ({ orders: 250, units: 260, truncated: false, complete: false, styles: [sale('RUN-1', { 9: 20 })] }) }, /could not be read to the end/],
    [{ sales: async () => ({ orders: 3, units: 31, truncated: false, styles: [sale('RUN-1', { 9: 20 })] }) }, /could not be read to the end/],   // not said = not known
    [{ variants: async () => [] }, /copy of Shopify’s stock is empty/],
    // The stock copy has rows but never finished a full read (a webhook wrote one product), or
    // its only full read was cut short: a shoe missing from it is NOT sold out.
    [{ stockCheck: async () => null }, /has not finished a full read/],
    [{ stockCheck: async () => ({ state: 'running', prev: null }) }, /has not finished a full read/],
    [{ stockCheck: async () => ({ state: 'done', truncated: true }) }, /has not finished a full read/],
    [{ stockCheck: async () => ({ state: 'failed', lastGood: null }) }, /has not finished a full read/],
    // The owner's numbers could not be read: the starting numbers are NOT used in their place.
    [{ settings: async () => { throw new Error('connection reset'); } }, /settings could not be read.*last good list was kept/],
    [{ save: async () => { throw new Error('db down'); } }, /could not be worked out/],
  ]) {
    saved = null; states.length = 0;
    const r = await runRestock({ by: 'test', io: io(over) });
    expect(r.error).toMatch(say);
    expect(r.ok).toBeUndefined();                                                  // so the worker runs no alert pass
    if (!over.save) expect(saved).toBeNull();                                      // nothing replaced the last good list
    expect(states.at(-1)).toMatchObject({ state: 'error' });
  }
  // A copy KNOWN to be complete, mid re-read or after a failed re-read, is still complete.
  for (const check of [{ state: 'running', prev: { at: 'x', variants: 4000, truncated: false } }, { state: 'failed', lastGood: 'x', lastGoodTruncated: false }]) {
    expect(await runRestock({ by: 'test', io: io({ stockCheck: async () => check }) })).toMatchObject({ ok: true });
  }
  // Records written before the worker kept that flag do not say whether their last read was
  // whole (it may have been cut short): not proof, so the last list stays until a read finishes.
  for (const legacy of [{ state: 'running', prev: { at: 'x', variants: 4000 } }, { state: 'failed', lastGood: 'x' }, { state: 'failed', lastGood: 'x', lastGoodTruncated: null }, { state: 'done', at: 'x' }]) {
    saved = null;
    expect(stockCopyComplete(legacy)).toBe(false);
    expect((await runRestock({ by: 'test', io: io({ stockCheck: async () => legacy }) })).error).toMatch(/has not finished a full read/);
    expect(saved).toBeNull();
  }
  // An empty window that WAS read to its end is a real answer: the list is saved, with no sales on it.
  expect(await runRestock({ by: 'test', io: io({ sales: async () => ({ orders: 0, units: 0, truncated: false, complete: true, styles: [] }) }) })).toMatchObject({ ok: true, jobs: 0 });
  saved = null;
  expect([null, {}, { state: 'done', truncated: true }, { state: 'running' }, { state: 'failed' }, 'done'].map(stockCopyComplete)).toEqual([false, false, false, false, false, false]);
  // The read before the one now running (or the one that just failed) was itself cut short: still not complete.
  expect(stockCopyComplete({ state: 'running', prev: { at: 'x', variants: 900, truncated: true } })).toBe(false);
  expect(stockCopyComplete({ state: 'failed', lastGood: 'x', lastGoodTruncated: true })).toBe(false);
  expect(stockCopyComplete({ state: 'done', truncated: false })).toBe(true);

  // A newer run saved first (the settings changed while this one was reading Shopify): this
  // one's list is turned away, and it does not write "done" over the newer run's state.
  states.length = 0;
  expect(await runRestock({ by: 'old', io: io({ save: async () => ({ superseded: true, by: 'newer' }) }) })).toEqual({ superseded: true });
  expect(states.map((x) => x.state)).toEqual(['running']);
});

const text = (lines) => lines.map((l) => (typeof l === 'string' ? l : `${l.b}${l.t || ''}`)).join('\n');
const job = (style, state, sizes_out = []) => jobRow({ style, name: `Shoe ${style}`, state, sold: 20, stock: state === 'sold_out' ? 0 : 3, days_left: state === 'sold_out' ? 0 : 4.5, not_listed: 0, incoming: 0, sizes: sizes_out.map((z) => ({ size: z, out: true })) });
// A stand-in for restock_alerted + the settings + Telegram + the pass lock, with the SAME rules
// as the real ones:
//   upsert        state every pass; daily_state and sizes_out only with a daily list
//   claimSoldOut  takes only where sold_out_sent_at is empty
//   forget/clear  only the shoes named, and (with a gen) only while that list is the saved one
//   claimDay      refuses a day already taken OR earlier than the one taken
//   send          asks for the chat AT DISPATCH (after any wait in the queue); no chat then =
//                 an error marked noChat; a refusal carries Telegram's status; a "lost answer"
//                 delivers and THEN throws with no status
//   lock          one pass at a time; never expires; a second caller is told it is busy
function alertWorld({ seeded = true, chat = '-100123' } = {}) {
  const db = { rows: new Map(), seeded, day: '', sent: [], jobs: [], chat, chatFails: false, lowSeeded: true, log: [], logFails: false, sendFails: 0, lostAnswers: 0, gate: null, gen: 'g1', snapshot: { ...RESTOCK_DEFAULTS }, upsertFails: 0, locked: false };
  const blank = (style) => ({ style, state: null, daily_state: null, sizes_out: [], sold_out_sent_at: null, daily_at: null });
  const io = {
    lock: async (fn) => { if (db.locked) return { busy: true }; db.locked = true; try { return await fn(); } finally { db.locked = false; } },
    view: async () => ({ jobs: db.jobs, snapshot: db.snapshot ? { ...db.snapshot, gen: db.gen } : null }),
    known: async () => [...db.rows.values()].map((r) => ({ ...r })),
    chat: async () => { if (db.chatFails) throw new Error('settings unreadable'); return db.chat; },
    upsert: async (rows) => {
      if (rows.some((r) => r.daily) && db.upsertFails > 0) { db.upsertFails -= 1; throw new Error('db write failed'); }
      for (const r of rows) {
        const p = db.rows.get(r.style) || blank(r.style);
        db.rows.set(r.style, { ...p, state: r.state, daily_state: r.daily ? r.state : p.daily_state, sizes_out: r.daily ? r.sizes_out : p.sizes_out, sold_out_sent_at: r.sold_out_sent ? 'now' : p.sold_out_sent_at, daily_at: r.daily ? 'now' : p.daily_at });
      }
    },
    claimSoldOut: async (rows) => {
      const got = [];
      for (const r of rows) { const p = db.rows.get(r.style) || blank(r.style); if (p.sold_out_sent_at) continue; db.rows.set(r.style, { ...p, state: r.state, sold_out_sent_at: 'now' }); got.push(r.style); }
      return got;
    },
    claimLow: async (rows, { quiet = false } = {}) => {
      const got = [];
      for (const r of rows) { const p = db.rows.get(r.style) || blank(r.style); if (p.low_sent_at) continue; db.rows.set(r.style, { ...p, state: r.state, low_sent_at: quiet ? 'quiet' : 'now' }); got.push(r.style); }
      return got;
    },
    clearLow: async (styles, gen = null) => { if (gen != null && gen !== db.gen) return; for (const z of styles) if (db.rows.has(z)) db.rows.get(z).low_sent_at = null; },
    lowSeeded: async () => db.lowSeeded, setLowSeeded: async () => { db.lowSeeded = true; },
    logSent: async (kind, rows) => { if (db.logFails) throw new Error('log down'); for (const r of rows) db.log.push({ kind, style: r.key }); },
    prune: async (keep) => { for (const k of [...db.rows.keys()]) if (!keep.includes(k)) db.rows.delete(k); },
    forget: async (styles, gen) => { if (gen !== db.gen) return; for (const k of styles) db.rows.delete(k); },
    clear: async (styles, gen = null) => { if (gen != null && gen !== db.gen) return; for (const z of styles) if (db.rows.has(z)) db.rows.get(z).sold_out_sent_at = null; },
    send: async (getChat, lines) => {
      if (db.gate) await db.gate;                                  // waiting its turn in Telegram's queue
      let to;                                                      // …and only THEN: where does it go?
      try { to = await getChat(); } catch (e) { throw Object.assign(e, { notSent: true }); }
      if (!to) throw Object.assign(new Error('No Telegram chat is set'), { notSent: true });
      if (db.sendFails > 0) { db.sendFails -= 1; throw Object.assign(new Error('sendMessage: Bad Request: chat not found'), { status: 400 }); }
      db.sent.push({ chat: to, text: text(lines) });
      if (db.lostAnswers > 0) { db.lostAnswers -= 1; throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); }
    },
    seeded: async () => db.seeded, setSeeded: async () => { db.seeded = true; },
    claimDay: async (day) => { if (db.day && db.day >= day) return null; const prev = db.day; db.day = day; return { prev }; },
    releaseDay: async (day, claim) => { if (db.day === day) db.day = claim.prev; },
  };
  return { db, io };
}
const early = new Date('2026-12-05T11:00:00Z');   // 06:00 EST — before the daily list
const late = new Date('2026-12-05T15:00:00Z');    // 10:00 EST
const nextDay = new Date('2026-12-06T15:00:00Z');
const told = (style, extra = {}) => ({ style, state: 'sold_out', daily_state: null, sizes_out: [], sold_out_sent_at: 'now', daily_at: null, ...extra });
const hold = (db) => { let open; db.gate = new Promise((r) => { open = r; }); return () => { db.gate = null; open(); }; };
const tick = () => new Promise((r) => setTimeout(r, 20));

test('alerts: a sellout once, again after stock came back; a refused send is tried again; no chat, no backlog', async () => {
  const { db, io } = alertWorld();

  // AL-1 was already told. AL-2 sells out: posted once. A second pass with nothing changed posts nothing.
  db.rows.set('AL1', told('AL1'));
  db.jobs = [job('AL-1', 'sold_out'), job('AL-2', 'sold_out')];
  expect(await restockAlertPass({ now: early, io })).toMatchObject({ sold_out: 1, daily: 0 });
  expect(db.sent).toHaveLength(1);
  expect(db.sent[0]).toMatchObject({ chat: '-100123' });
  expect(db.sent[0].text).toContain('AL-2');
  expect(db.sent[0].text).not.toContain('AL-1');
  await restockAlertPass({ now: early, io });
  expect(db.sent).toHaveLength(1);

  // The SAME shoe under another spelling (its listing went, so its sales name it): still told. Silence.
  db.jobs = [job('AL1', 'sold_out'), job('AL2', 'sold_out')];
  await restockAlertPass({ now: early, io });
  db.jobs = [job('al-1', 'sold_out'), job('AL-2', 'sold_out')];
  await restockAlertPass({ now: early, io });
  expect(db.sent).toHaveLength(1);
  expect([...db.rows.keys()].sort()).toEqual(['AL1', 'AL2']);
  // …and a shoe that goes by two codes is one shoe whichever it is shown under.
  expect(jobRow({ style: 'CW2288-111', codes: '315122111/CW2288111' }).key).toBe(jobRow({ style: '315122-111', codes: ['CW2288111', '315122111'] }).key);

  // AL-2 gets stock back (still low), then sells out again: that is news again.
  db.gen = 'g2'; db.jobs = [job('AL-1', 'sold_out'), job('AL-2', 'low')];
  await restockAlertPass({ now: early, io });
  expect(db.rows.get('AL2').sold_out_sent_at).toBeNull();
  db.gen = 'g3'; db.jobs = [job('AL-1', 'sold_out'), job('AL2', 'sold_out')];            // …whatever it is spelled as now
  await restockAlertPass({ now: early, io });
  expect(db.sent).toHaveLength(2);

  // A shoe that leaves the list is forgotten; when it comes back sold out it is posted.
  db.gen = 'g4'; db.jobs = [job('AL-2', 'sold_out')];
  await restockAlertPass({ now: early, io });
  expect(db.rows.has('AL1')).toBe(false);
  db.gen = 'g5'; db.jobs = [job('AL-1', 'sold_out'), job('AL-2', 'sold_out')];
  await restockAlertPass({ now: early, io });
  expect(db.sent).toHaveLength(3);
  expect(db.sent[2].text).toContain('AL-1');

  // A send Telegram REFUSES is not left recorded as sent: the next pass tries again, once.
  db.jobs = [...db.jobs, job('AL-3', 'sold_out')];
  db.sendFails = 1;
  await restockAlertPass({ now: early, io });
  expect(db.rows.get('AL3').sold_out_sent_at).toBeNull();
  await restockAlertPass({ now: early, io });
  expect(db.sent.at(-1).text).toContain('AL-3');
  await restockAlertPass({ now: early, io });
  expect(db.sent).toHaveLength(4);

  // The message WENT but the answer was lost (a timeout): delivery is not known, so it is not
  // given back — the group does not get it a second time.
  db.jobs = [...db.jobs, job('AL-6', 'sold_out')];
  db.lostAnswers = 1;
  expect(await restockAlertPass({ now: early, io })).toMatchObject({ sold_out: 0 });
  expect(db.rows.get('AL6').sold_out_sent_at).toBe('now');
  for (let i = 0; i < 3; i += 1) await restockAlertPass({ now: early, io });
  expect(db.sent.filter((m) => m.text.includes('AL-6'))).toHaveLength(1);

  // No chat: nothing is sent, but it is remembered — setting a chat later releases no backlog.
  db.chat = null;
  db.jobs = [...db.jobs, job('AL-4', 'sold_out')];
  await restockAlertPass({ now: late, io });
  expect(db.sent).toHaveLength(5);
  expect(db.day).toBe('');                           // and no daily list was "sent" to nobody
  db.chat = '-100123';
  await restockAlertPass({ now: early, io });
  expect(db.sent).toHaveLength(5);

  // The chat setting cannot be read: nothing goes anywhere and nothing is recorded.
  db.chatFails = true;
  db.jobs = [...db.jobs, job('AL-5', 'sold_out')];
  await expect(restockAlertPass({ now: early, io })).rejects.toThrow('settings unreadable');
  expect(db.sent).toHaveLength(5);
  expect(db.rows.has('AL5')).toBe(false);
  expect(db.locked).toBe(false);                     // the pass lock is given back even then
  db.chatFails = false;
  // The list's note (its sales window) cannot be read: the same — no "sold 20 in ?? days".
  db.snapshot = null;
  await expect(restockAlertPass({ now: late, io })).rejects.toThrow('no note of its sales window');
  expect(db.sent).toHaveLength(5);
  expect(db.rows.has('AL5')).toBe(false);
  db.snapshot = { ...RESTOCK_DEFAULTS, windowDays: 14 };
  await restockAlertPass({ now: early, io });
  expect(db.sent.at(-1).text).toContain('AL-5');
  expect(db.sent.at(-1).text).toContain('sold 20 in 14 days');           // the LIST's window, not a default
});

test('alerts: the first pass ever posts NOTHING — before the daily hour or after it', async () => {
  for (const now of [early, late]) {
    const { db, io } = alertWorld({ seeded: false });
    db.jobs = [job('FR-1', 'sold_out'), job('FR-2', 'low', ['9'])];
    expect(await restockAlertPass({ now, io })).toEqual({ sold_out: 0, low: 0, daily: 0, seeded: true });
    expect(db.sent).toHaveLength(0);
    expect(db.day).toBe('');
    expect(db.rows.get('FR1').sold_out_sent_at).toBe('now');           // remembered, so it is not "news" next pass
    // The NEXT pass after the hour sends the one daily list, and no sellout message.
    expect(await restockAlertPass({ now: late, io })).toMatchObject({ sold_out: 0, daily: 2 });
    expect(db.sent).toHaveLength(1);
    expect(db.sent[0].text).toContain('Restock list — 2026-12-05');
  }
});

test('alerts: one daily list a day; a refused one is sent on the next pass, exactly once; the calendar never goes back', async () => {
  const { db, io } = alertWorld();
  db.jobs = [job('DL-1', 'sold_out'), job('DL-2', 'low')];
  for (const r of db.jobs) db.rows.set(r.key, told(r.key, { state: r.state }));

  expect(await restockAlertPass({ now: early, io })).toMatchObject({ daily: 0 });      // not yet 09:00 EST
  db.sendFails = 1;                                                                    // Telegram refuses the list
  expect(await restockAlertPass({ now: late, io })).toMatchObject({ daily: 0 });
  expect(db.sent).toHaveLength(0);
  expect(db.day).toBe('');                                                             // the day is given back
  expect(db.rows.get('DL1').daily_at).toBeNull();
  expect(await restockAlertPass({ now: late, io })).toMatchObject({ daily: 2 });        // recovered: sent
  expect(db.sent).toHaveLength(1);
  expect(db.sent[0].text).toContain('Restock list — 2026-12-05');
  for (let i = 0; i < 3; i += 1) await restockAlertPass({ now: late, io });             // and never again that day
  expect(db.sent).toHaveLength(1);
  expect(db.rows.get('DL1')).toMatchObject({ daily_at: 'now', daily_state: 'sold_out' });
  expect(await restockAlertPass({ now: nextDay, io })).toMatchObject({ daily: 2 });     // tomorrow: one more
  expect(db.sent).toHaveLength(2);
  expect(db.sent[1].text).toContain('Restock list — 2026-12-06');
  // A pass still carrying YESTERDAY's date (it began before midnight) does not send yesterday's
  // list after today's, nor hand today back.
  expect(await restockAlertPass({ now: late, io })).toMatchObject({ daily: 0 });
  expect(db.day).toBe('2026-12-06');
  expect(await restockAlertPass({ now: nextDay, io })).toMatchObject({ daily: 0 });
  expect(db.sent).toHaveLength(2);

  // The list WENT but the answer was lost: the day stays taken — no second list.
  const w2 = alertWorld();
  w2.db.jobs = [job('DL-1', 'sold_out')]; w2.db.rows.set('DL1', told('DL1'));
  w2.db.lostAnswers = 1;
  expect(await restockAlertPass({ now: late, io: w2.io })).toMatchObject({ daily: 0 });
  expect(w2.db.day).toBe('2026-12-05');
  await restockAlertPass({ now: late, io: w2.io });
  expect(w2.db.sent.filter((m) => m.text.includes('Restock list'))).toHaveLength(1);
});

test('alerts: one pass at a time — a second one waits its turn, however long the first is stuck in a send', async () => {
  const { db, io } = alertWorld();
  // Pass 1 takes the sellout and its send hangs (Telegram's queue, a retry-after). The lock it
  // holds has no lease to run out: passes that arrive meanwhile do nothing at all.
  let open = hold(db);
  db.jobs = [job('OV-1', 'sold_out')];
  const first = restockAlertPass({ now: early, io });
  await tick();
  for (let i = 0; i < 3; i += 1) expect(await restockAlertPass({ now: early, io })).toEqual({ skipped: 'another pass is running', sold_out: 0, low: 0, daily: 0, seeded: false });
  expect(db.sent).toHaveLength(0);
  open();
  expect(await first).toMatchObject({ sold_out: 1 });
  expect(db.sent).toHaveLength(1);
  expect(db.locked).toBe(false);

  // Truly simultaneous: one runs, one is told it is busy.
  db.jobs = [job('OV-1', 'sold_out'), job('OV-2', 'sold_out')];
  const both = await Promise.all([restockAlertPass({ now: early, io }), restockAlertPass({ now: early, io })]);
  expect(both.filter((x) => x.skipped)).toHaveLength(1);
  expect(db.sent.filter((m) => m.text.includes('OV-2'))).toHaveLength(1);

  // WHILE pass A is stuck in a send, a refresh saves a NEWER list (C has sold out too). Nothing
  // else runs until A is done; the next pass then reads the newer list and tells C — once.
  open = hold(db);
  db.jobs = [job('OV-1', 'sold_out'), job('OV-2', 'sold_out'), job('OV-3', 'sold_out')];
  const stuck = restockAlertPass({ now: early, io });
  await tick();
  db.gen = 'g2'; db.jobs = [...db.jobs, job('OV-4', 'sold_out')];
  expect((await restockAlertPass({ now: early, io })).skipped).toBeTruthy();
  open(); await stuck;
  await restockAlertPass({ now: early, io });
  await restockAlertPass({ now: early, io });
  for (const k of ['OV-1', 'OV-2', 'OV-3', 'OV-4']) expect(db.sent.filter((m) => m.text.includes(k)), k).toHaveLength(1);

  // A stuck pass whose list was REPLACED while it waited does not clean up against the old one:
  // on its list B had stock again; on the saved one B is sold out and already told.
  open = hold(db);
  db.gen = 'g3'; db.jobs = [job('OV-1', 'sold_out'), job('OV-2', 'low'), job('OV-5', 'sold_out')];   // OV-5 holds it in a send
  const stale = restockAlertPass({ now: early, io });
  await tick();
  db.gen = 'g4'; db.jobs = [job('OV-1', 'sold_out'), job('OV-2', 'sold_out'), job('OV-5', 'sold_out')];
  open(); await stale;
  expect(db.rows.get('OV2').sold_out_sent_at).toBe('now');                 // not cleared on the strength of an old list
  await restockAlertPass({ now: early, io });
  expect(db.sent.filter((m) => m.text.includes('OV-2'))).toHaveLength(1);
  // A genuine restock on the SAVED list still re-arms it.
  db.gen = 'g5'; db.jobs = [job('OV-1', 'sold_out'), job('OV-2', 'low')];
  await restockAlertPass({ now: early, io });
  expect(db.rows.get('OV2').sold_out_sent_at).toBeNull();
  expect([...db.rows.keys()].sort()).toEqual(['OV1', 'OV2']);              // …and the shoes that left it are forgotten
  db.gen = 'g6'; db.jobs = [job('OV-1', 'sold_out'), job('OV-2', 'sold_out')];
  await restockAlertPass({ now: early, io });
  expect(db.sent.filter((m) => m.text.includes('OV-2'))).toHaveLength(2);
});

test('alerts: the group is the one saved when the message is DISPATCHED; a delivered daily list is never sent twice', async () => {
  // 1. Telegram takes the daily list, then the database write of "what was on it" fails (twice).
  let { db, io } = alertWorld();
  db.jobs = [job('DD-1', 'sold_out'), job('DD-2', 'low')];
  for (const r of db.jobs) db.rows.set(r.key, told(r.key, { state: r.state }));
  db.upsertFails = 2;
  expect(await restockAlertPass({ now: late, io })).toMatchObject({ daily: 2 });
  expect(db.sent).toHaveLength(1);
  expect(db.day).toBe('2026-12-05');                                        // the day stays taken
  for (let i = 0; i < 3; i += 1) await restockAlertPass({ now: late, io });
  expect(db.sent).toHaveLength(1);                                          // no second list today
  // One failed write is retried at once and the record is made.
  ({ db, io } = alertWorld());
  db.jobs = [job('DD-1', 'sold_out')]; db.rows.set('DD1', told('DD1'));
  db.upsertFails = 1;
  await restockAlertPass({ now: late, io });
  expect(db.rows.get('DD1')).toMatchObject({ daily_at: 'now', daily_state: 'sold_out' });

  // 2. The admin REMOVES the group while the sellout message is waiting its turn: it is not
  //    sent to the group that was removed, the shoe is given back, and the daily list that
  //    follows goes nowhere either — its day is not used up.
  ({ db, io } = alertWorld());
  let open = hold(db);
  db.jobs = [job('DG-1', 'sold_out')];
  let pass = restockAlertPass({ now: late, io });
  await tick();
  db.chat = null; open();
  expect(await pass).toMatchObject({ sold_out: 0, daily: 0 });
  expect(db.sent).toHaveLength(0);
  expect(db.rows.get('DG1').sold_out_sent_at).toBeNull();
  expect(db.day).toBe('');
  // …and when the group is CHANGED instead, both go to the new one — none to the old.
  ({ db, io } = alertWorld());
  open = hold(db);
  db.jobs = [job('DG-1', 'sold_out')];
  pass = restockAlertPass({ now: late, io });
  await tick();
  db.chat = '-100999'; open();
  expect(await pass).toMatchObject({ sold_out: 1, daily: 1 });
  expect(db.sent.map((m) => m.chat)).toEqual(['-100999', '-100999']);
  // …and when the setting cannot be read at that moment: nothing was sent (it never left), so
  // the shoe and the day are given back and a later pass sends them — once.
  ({ db, io } = alertWorld());
  open = hold(db);
  db.jobs = [job('DG-1', 'sold_out')];
  pass = restockAlertPass({ now: late, io });
  await tick();
  db.chatFails = true; open();
  expect(await pass).toMatchObject({ sold_out: 0, daily: 0 });
  expect(db.sent).toHaveLength(0);
  expect(db.rows.get('DG1').sold_out_sent_at).toBeNull();
  expect(db.day).toBe('');
  db.chatFails = false;
  expect(await restockAlertPass({ now: late, io })).toMatchObject({ sold_out: 1, daily: 1 });
  await restockAlertPass({ now: late, io });
  expect(db.sent).toHaveLength(2);
});

test('alerts: "new" is measured against the LAST DAILY LIST, whatever the passes in between saw', async () => {
  const { db, io } = alertWorld();
  db.jobs = [job('NW-1', 'sizes_out', ['9']), job('NW-2', 'low')];
  await restockAlertPass({ now: late, io });                                            // day 1 list: both new
  expect(db.sent.at(-1).text).toContain('🆕 NW-1');
  // That afternoon NW-1 gets worse (running low, same size out). A pass sees it — no daily list.
  db.jobs = [job('NW-1', 'low', ['9']), job('NW-2', 'low')];
  await restockAlertPass({ now: new Date('2026-12-05T20:00:00Z'), io });
  expect(db.rows.get('NW1')).toMatchObject({ state: 'low', daily_state: 'sizes_out' });
  // Day 2: NW-1 is marked new (it got worse since the last list) and sorts first; NW-2 is not.
  await restockAlertPass({ now: nextDay, io });
  const day2 = db.sent.at(-1).text;
  expect(day2).toContain('Restock list — 2026-12-06');
  expect(day2).toContain('🆕 NW-1');
  expect(day2).not.toContain('🆕 NW-2');
  expect(day2.indexOf('NW-1')).toBeLessThan(day2.indexOf('NW-2'));
  // Day 3, nothing changed: nothing is new.
  await restockAlertPass({ now: new Date('2026-12-07T15:00:00Z'), io });
  expect(db.sent.at(-1).text).not.toContain('🆕');
});

test('alerts, the real statements: one pass at a time; a sellout and a day are each taken by ONE caller', async () => {
  const { claimRestockSoldOut, clearRestockSoldOut, listRestockAlerted, withRestockAlertLock } = await import('../api/_lib/db.js');
  // The pass lock: held for as long as the work runs (no lease), refused to a second caller,
  // free again afterwards — and after a failure.
  let release; const gate = new Promise((r) => { release = r; });
  let inside; const holding = new Promise((r) => { inside = r; });
  const holder = withRestockAlertLock(async () => { inside(); await gate; return 'done'; });
  await holding;                                                                       // it HAS the lock now (not "probably, after 20 ms")
  expect(await withRestockAlertLock(async () => 'ran')).toEqual({ busy: true });
  expect(await withRestockAlertLock(async () => 'ran')).toEqual({ busy: true });
  release();
  expect(await holder).toBe('done');
  expect(await withRestockAlertLock(async () => 'ran')).toBe('ran');
  await expect(withRestockAlertLock(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
  expect(await withRestockAlertLock(async () => 'ran again')).toBe('ran again');

  const k1 = `E2ERS${stamp}K1`; const k2 = `E2ERS${stamp}K2`;
  const rows = [{ style: k1, state: 'sold_out' }, { style: k2, state: 'sold_out' }];
  // Two callers at the same moment: every shoe goes to exactly one of them.
  const [a, b] = await Promise.all([claimRestockSoldOut(rows), claimRestockSoldOut(rows)]);
  expect([...a, ...b].sort()).toEqual([k1, k2]);
  expect(await claimRestockSoldOut(rows)).toEqual([]);                                  // already taken
  expect((await listRestockAlerted()).filter((r) => r.style === k1)[0].sold_out_sent_at).not.toBeNull();
  await clearRestockSoldOut([k1]);                                                     // a refused send gives it back
  expect(await claimRestockSoldOut(rows)).toEqual([k1]);
  expect(await claimRestockSoldOut([])).toEqual([]);

  const key = 'restock_daily_day_e2e';
  const claims = await Promise.all([claimRestockDay('2026-12-05', key), claimRestockDay('2026-12-05', key), claimRestockDay('2026-12-05', key)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await claimRestockDay('2026-12-05', key)).toBeNull();                          // taken for the day
  await releaseRestockDay('2026-12-05', claims.find(Boolean), key);                     // a refused list gives it back
  const again = await claimRestockDay('2026-12-05', key);
  expect(again).toEqual({ prev: '' });
  expect(await claimRestockDay('2026-12-06', key)).toEqual({ prev: '2026-12-05' });     // tomorrow is a new day
  await releaseRestockDay('2026-12-05', again, key);                                    // a stale release changes nothing
  expect((await q(`SELECT value FROM app_settings WHERE key = $1`, [key]))[0].value).toBe('2026-12-06');
  // The calendar does not go back: a pass still carrying an earlier date takes nothing.
  expect(await claimRestockDay('2026-12-05', key)).toBeNull();
  expect(await claimRestockDay('2026-12-04', key)).toBeNull();
  expect((await q(`SELECT value FROM app_settings WHERE key = $1`, [key]))[0].value).toBe('2026-12-06');
  expect(await claimRestockDay('2026-12-07', key)).toEqual({ prev: '2026-12-06' });
});

test('what is new on the daily list; the worker posts from production only', () => {
  const row = { state: 'low', sizes_out: ['9', '10'] };
  expect(isNewForDaily(row, null)).toBe(true);
  expect(isNewForDaily(row, { daily_state: null, sizes_out: [], daily_at: null })).toBe(true);
  expect(isNewForDaily(row, { daily_state: 'low', sizes_out: ['9', '10'], daily_at: 'x' })).toBe(false);
  expect(isNewForDaily(row, { daily_state: 'low', sizes_out: ['9'], daily_at: 'x' })).toBe(true);            // another size went out
  expect(isNewForDaily({ state: 'sold_out', sizes_out: [] }, { daily_state: 'low', sizes_out: [], daily_at: 'x' })).toBe(true);
  expect(isNewForDaily({ state: 'sizes_out', sizes_out: ['9'] }, { daily_state: 'low', sizes_out: ['9'], daily_at: 'x' })).toBe(false);
  // `state` (the last pass) is NOT what it is measured against.
  expect(isNewForDaily({ state: 'low', sizes_out: [] }, { state: 'low', daily_state: 'sizes_out', sizes_out: [], daily_at: 'x' })).toBe(true);

  expect(restockWorkerEnabled({})).toBe(false);
  expect(restockWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
  expect(restockWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'staging' })).toBe(false);
  expect(restockWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', RESTOCK_WORKER: 'off' })).toBe(false);
  // Nothing forces it on outside production: a laptop or staging never posts by itself.
  expect(restockWorkerEnabled({ RESTOCK_WORKER: 'on' })).toBe(false);
  expect(restockWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'staging', RESTOCK_WORKER: 'on' })).toBe(false);
});

/* ── The queries, against real rows ───────────────────────────────────────────────── */
const qty = (rows, sku, size) => rows.filter((r) => r.sku === sku.toUpperCase() && r.size === size).reduce((n, r) => n + r.qty, 0);

test('on the way: each pair on an order is counted once, whichever of its two lists says so', async () => {
  const { restockIncoming } = await import('../api/_lib/db.js');
  const sku = `E2ERS${stamp}PO`;
  const po = async (status, extra = '') => (await q(`INSERT INTO purchase_orders (supplier_name, status ${extra ? ', created_at' : ''}) VALUES ('E2E Restock', $1 ${extra ? `, ${extra}` : ''}) RETURNING id`, [status]))[0].id;
  const box = async (poId, n, kind = 'original') => (await q(`INSERT INTO po_boxes (po_id, box_number, kind) VALUES ($1, $2, $3) RETURNING id`, [poId, n, kind]))[0].id;
  const line = (poId, boxId, size, n) => q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1, $2, $3, $4, $5)`, [poId, boxId, sku, size, n]);

  // 1. order + box: the receipt says 4 of size 9, and the buyer packed those same 4 into a carton.
  const both = await po('shipped');
  await line(both, null, '9', 4);
  await line(both, await box(both, 1), '9', 4);
  // 2. box only: 3 of size 10 on a label, and a REPLACEMENT label for the same carton.
  const boxOnly = await po('shipped');
  await line(boxOnly, await box(boxOnly, 1), '10', 3);
  await line(boxOnly, await box(boxOnly, 2, 'replacement'), '10', 3);
  // 3. a fresh draft counts; a draft nobody finished (60 days old) and a received order do not.
  await line(await po('draft'), null, '11', 2);
  await line(await po('draft', `now() - interval '60 days'`), null, '11', 50);
  await line(await po('receiving'), null, '11', 50);
  await line(await po('reconciled'), null, '11', 50);

  const rows = await restockIncoming();
  expect(qty(rows, sku, '9')).toBe(4);          // not 8
  expect(qty(rows, sku, '10')).toBe(3);         // not 6
  expect(qty(rows, sku, '11')).toBe(2);
});

test('pre-sell and orders through the real queries: released pairs, sales by order, an order with no list, two codes, a second order, 9 vs 9W', async () => {
  const { restockPresell, restockIncoming } = await import('../api/_lib/db.js');
  const po = async (status = 'shipped') => (await q(`INSERT INTO purchase_orders (supplier_name, status) VALUES ('E2E Restock', $1) RETURNING id`, [status]))[0].id;
  const line = (poId, sku, size, n) => q(`INSERT INTO po_lines (po_id, po_box_id, sku, size, qty_expected) VALUES ($1, NULL, $2, $3, $4)`, [poId, sku, size, n]);
  const stock = async (sku, size, n, sold, released = 0) => (await q(`INSERT INTO presell_stock (sku, size, qty, sold, released_qty, arrived_qty) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id`, [sku, size, n, sold, released]))[0].id;
  const link = (stockId, poId, n) => q(`INSERT INTO presell_stock_po (stock_id, po_id, qty) VALUES ($1, $2, $3)`, [stockId, poId, n]);
  let orderNo = 0;
  const sell = async (stockId, poId, n, extra = {}) => { for (let i = 0; i < n; i += 1) await q(`INSERT INTO presell_sales (stock_id, platform, order_id, po_id, ship_state) VALUES ($1, 'alias', $2, $3, $4)`, [stockId, `E2ERS-${stamp}-${orderNo += 1}`, poId, extra.ship_state || null]); };
  const mine = (rows, sku) => rows.filter((r) => r.sku.includes(sku.toUpperCase()));
  const net = async (sku) => {
    const n = netSupply(mine(await restockIncoming(), sku), mine(await restockPresell(), sku));
    const by = (list) => Object.fromEntries(list.map((r) => [r.size, r.qty]));
    return { incoming: by(n.incoming), presell: by(n.presell) };
  };

  // 1. The plain shapes, one size each.
  const s1 = `E2ERS${stamp}PS`;
  const coming = await po(); const landed = await po('reconciled');
  await line(coming, s1, '9', 4);
  const nine = await stock(s1, '9', 4, 1);
  await link(nine, coming, 4); await sell(nine, coming, 1);        // listed against the order on its way; one sold, the sale names that order
  await link(await stock(s1, '10', 5, 0), landed, 5);             // its order already arrived
  await stock(s1, '11', 6, 6);                                    // all sold, no order on record
  const rows = mine(await restockPresell(), s1);
  const row = (size) => rows.find((r) => r.size === size);
  expect(row('9')).toMatchObject({ remaining: 3, unattributed: 0, links: [{ po_id: Number(coming), qty: 4, sold: 1 }] });
  expect(row('10')).toMatchObject({ remaining: 5, unattributed: 0, links: [] });   // an arrived order is not "on its way"
  expect(row('11')).toMatchObject({ remaining: 0, unattributed: 6, links: [] });
  expect(await net(s1)).toEqual({ incoming: { 9: 3 }, presell: { 10: 5 } });       // size 9: three free pairs coming, none extra

  // 2. RELEASED pairs are ordinary inventory from then on (in "here, not listed" or in Shopify's
  //    stock, gone when they sell) — they are not pre-sell supply. Eight arrived and were
  //    released, none sold on pre-sell: nothing left of this row.
  const s2 = `E2ERS${stamp}RL`;
  await stock(s2, '9', 8, 0, 8);
  await stock(s2, '10', 8, 2, 5);                                   // 8 listed, 2 sold, 5 released → 1 still pre-sell's
  expect(mine(await restockPresell(), s2).map((r) => [r.size, r.remaining])).toEqual(expect.arrayContaining([['9', 0], ['10', 1]]));
  expect(await net(s2)).toEqual({ incoming: {}, presell: { 10: 1 } });
  // With 30 sales, no stock and no order, that released-and-gone shoe is NOT covered: Buy 30.
  const supply2 = netSupply(mine(await restockIncoming(), s2), mine(await restockPresell(), s2).filter((r) => r.size === '9'));
  expect(one(buildRestock({ variants: [v(s2, '9', 0)], sales: [sale(s2, { 9: 30 })], ...supply2 }), s2)).toMatchObject({ state: 'sold_out', covered: false, presell: 0, suggest: 30 });

  // 3. A SALE NAMES ITS ORDER. Eight sales of this row belong to an order that has arrived;
  //    its eight unsold pairs are on a second order, still on its way, which lists eight.
  const s3 = `E2ERS${stamp}SA`;
  const closed = await po('reconciled'); const open = await po();
  await line(open, s3, '9', 8);
  const st3 = await stock(s3, '9', 16, 8);
  await link(st3, closed, 8); await link(st3, open, 8);
  await sell(st3, closed, 8);
  await sell(st3, open, 2, { ship_state: 'cancelled' });           // a cancelled sale took nothing
  expect(mine(await restockPresell(), s3)[0]).toMatchObject({ remaining: 8, unattributed: 0, links: [{ po_id: Number(open), qty: 8, sold: 0 }] });
  expect(await net(s3)).toEqual({ incoming: { 9: 8 }, presell: {} });              // all eight on the way are free

  // 4. An order with NO list yet: its eight pre-sell pairs are still supply (not dropped).
  const s4 = `E2ERS${stamp}NM`;
  await link(await stock(s4, '9', 8, 0), await po('draft'), 8);
  expect(await net(s4)).toEqual({ incoming: {}, presell: { 9: 8 } });

  // 5. The order names the shoe by BOTH codes, the pre-sell row by the second; four of eight sold.
  const first = `E2ERS${stamp}DA`; const second = `E2ERS${stamp}DB`;
  const dual = await po();
  await line(dual, `${first}/${second}`, '9', 8);
  const st5 = await stock(second, '9', 8, 4);
  await link(st5, dual, 8); await sell(st5, dual, 4);
  expect(await net(second)).toEqual({ incoming: { 9: 4 }, presell: {} });          // four spoken for, four free — not eight
  const half = netSupply(mine(await restockIncoming(), second), mine(await restockPresell(), second));
  expect(one(buildRestock({ variants: [v(second, '9', 0)], sales: [sale(second, { 9: 30 })], ...half }), second))
    .toMatchObject({ state: 'sold_out', covered: false, incoming: 4, suggest: 26 });
  // …and a second order with eight FREE pairs under the first code only is still this shoe's.
  await line(await po(), first, '9', 8);
  const more = netSupply(mine(await restockIncoming(), first), mine(await restockPresell(), second));
  expect(one(buildRestock({ variants: [v(second, '9', 0)], sales: [sale(second, { 9: 30 })], ...more }), second))
    .toMatchObject({ covered: true, incoming: 12, suggest: 18 });

  // 6. A second, separate order for the same size keeps its own pairs.
  const s6 = `E2ERS${stamp}SO`;
  const one8 = await po(); const two8 = await po();
  await line(one8, s6, '9', 8); await line(two8, s6, '9', 8);
  const st6 = await stock(s6, '9', 8, 8);
  await link(st6, one8, 8); await sell(st6, one8, 8);              // order 1: all eight sold to buyers
  expect(await net(s6)).toEqual({ incoming: { 9: 8 }, presell: {} });              // order 2's eight are free

  // 7. The order says "9", the pre-sell row "9W": the same eight pairs, once.
  const s7 = `E2ERS${stamp}NW`;
  const w = await po();
  await line(w, s7, '9', 8);
  await link(await stock(s7, '9W', 8, 0), w, 8);
  expect(await net(s7)).toEqual({ incoming: { 9: 8 }, presell: {} });
});

test('here, not listed: only pairs the PH team will list — never an excluded kind or a held pair', async () => {
  const { restockNotListed } = await import('../api/_lib/db.js');
  const sku = `E2ERS${stamp}NL`;
  const batch = async (kind) => (await q(`INSERT INTO batches (batch_code, kind) VALUES ($1, $2) RETURNING id`, [`E2ERS-${stamp}-${kind}`, kind]))[0].id;
  let n = 0;
  const item = (size, batchId, extra = {}) => {
    const cols = { vin: `E2ERS-${stamp}-${n += 1}`, sku, size, batch_id: batchId, ...extra };
    const keys = Object.keys(cols);
    return q(`INSERT INTO items (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(cols));
  };
  const recv = await batch('receiving');
  // Counted: an ordinary received pair, a rescaled one, and a pair with no batch at all (the LEFT JOIN's NULL half).
  await item('9', recv); await item('9', await batch('rescale')); await item('9', null);
  // A waitlist hold that has ENDED counts again.
  await item('9', recv, { waitlist_until: new Date(Date.now() - 86_400_000) });
  // Not counted, one of each — all under size 10 so any leak shows as a number.
  await item('10', await batch('instore'));
  await item('10', await batch('existing'));
  await item('10', await batch('boxes'));
  await item('10', recv, { pre_sell: true });
  await item('10', recv, { waitlist_until: new Date(Date.now() + 86_400_000) });
  for (const status of ['no_box', 'box_swap', 'issue', 'sold', 'shipped', 'missing', 'pre_sold']) await item('10', recv, { status });
  await item('10', recv, { synced_shopify: true });                      // already on Shopify: it is in Shopify's count
  const rows = await restockNotListed();
  expect(qty(rows, sku, '9')).toBe(4);
  expect(qty(rows, sku, '10')).toBe(0);
});

async function seed() {
  const rows = buildRestock({
    variants: [v(A, '9', 0), v(A, '10', 2), v(A, '11', 3), v(B, '9', 0), v(C, '9', 6), v(D, '9', 3, { product_title: `E2ERS numeric shoe (${D})` })],
    sales: [sale(A, { 9: 9, 10: 6, 11: 15 }), sale(B, { 9: 4 }), sale(D, { 9: 1 }), { style_id: E, name: `Shoe ${E}`, sold: 12, sizes: {}, last_sold: '2026-12-01' }],
    incoming: [{ sku: A, size: '9', qty: 1 }],
    // A goes by a second code too (an order named both): it is found by either.
    aliases: [`${A}/E2ALT${stamp}`],
  });
  const { saveRestockRows } = await import('../api/_lib/db.js');
  // Saved as PART OF the publication the table already holds (its stamp, its id, its note), so on
  // a dev machine the real list is neither pruned nor relabelled.
  const [{ at }] = await q(`SELECT max(computed_at) AS at FROM restock_rows WHERE style NOT LIKE 'E2ERS%' AND name NOT LIKE 'E2ERS%'`);
  const note = JSON.parse((await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`))[0]?.value || 'null');
  const stampAt = at ? new Date(at).toISOString() : (note?.at || new Date().toISOString());
  // A list saved before publications had an id (rows with no `gen`, a note with none): give
  // it one first — its own stamp — so that saving beside it does not prune it.
  if (note && !note.gen) {
    await q(`UPDATE restock_rows SET gen = $1 WHERE gen IS NULL`, [stampAt]);
    await q(`UPDATE app_settings SET value = $1 WHERE key = 'restock_snapshot'`, [JSON.stringify({ ...note, gen: stampAt })]);
    note.gen = stampAt;
  }
  const snap = snapshotOf(note) || { ...RESTOCK_DEFAULTS };
  expect(await saveRestockRows(rows, stampAt, snap)).toEqual({ saved: true });
  return { at: stampAt, snap };
}

test('the fixture keeps a list that was saved before publications had an id', async () => {
  await withListKept(async () => {
    // A round-3 database: rows with no gen, a note with none.
    const at = new Date().toISOString();
    await q(`DELETE FROM restock_rows`);
    await q(`INSERT INTO restock_rows (style, name, sold, state, good, computed_at, gen) VALUES ($1, 'kept', 20, 'sold_out', true, $2, NULL)`, [`E2ERS${stamp}OLD`, at]);
    await q(`INSERT INTO app_settings (key, value) VALUES ('restock_snapshot', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify({ at, windowDays: 30, minSold: 10, lowDays: 7, shoes: 1 })]);
    await q(`UPDATE restock_rows SET style = style`);                        // (no-op: the row is as an old save left it)
    await q(`UPDATE restock_rows SET style = $1 WHERE style = $2`, ['KEPT-0001', `E2ERS${stamp}OLD`]);   // a "real" shoe, not a fixture one
    await seed();
    expect((await q(`SELECT style FROM restock_rows WHERE style = 'KEPT-0001'`))).toHaveLength(1);
    expect((await q(`SELECT count(DISTINCT gen)::int AS n FROM restock_rows`))[0].n).toBe(1);
    await q(`DELETE FROM restock_rows WHERE style = 'KEPT-0001'`);
  });
});

// For the tests that REPLACE the whole list: the list and its note as they were, put back after.
async function withListKept(fn) {
  const rows = await q(`SELECT * FROM restock_rows`);
  const note = (await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`))[0]?.value ?? null;
  try { return await fn(); } finally {
    await q(`DELETE FROM restock_rows`);
    if (rows.length) await q(`INSERT INTO restock_rows SELECT * FROM jsonb_populate_recordset(NULL::restock_rows, $1::jsonb)`, [JSON.stringify(rows)]);
    if (note == null) await q(`DELETE FROM app_settings WHERE key = 'restock_snapshot'`);
    else await q(`INSERT INTO app_settings (key, value) VALUES ('restock_snapshot', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [note]);
  }
}
const row1 = (style, extra = {}) => ({ style, name: `Shoe ${style}`, sold: 20, stock: 0, days_left: 0, state: 'sold_out', good: true, covered: false, not_listed: 0, presell: 0, incoming: 0, approved: 0, suggest: 20, on_shopify: true, sizes: [], ...extra });

test('the save is all or nothing: a failure half-way leaves the old list and its note whole', async () => {
  await seed();
  const { saveRestockRows } = await import('../api/_lib/db.js');
  const before = await q(`SELECT style, sold, stock, state, computed_at FROM restock_rows ORDER BY style`);
  const [noteBefore] = await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`);
  expect(before.length).toBeGreaterThan(2);
  // 401 new rows = two chunks. The LAST row breaks (a state cannot be null), after the first
  // 400 have been written inside the transaction — and after the row for A was overwritten.
  const rows = Array.from({ length: 401 }, (_, i) => ({ style: i === 0 ? A : `E2ERSX${stamp}-${i}`, name: 'x', sold: 999, stock: 999, days_left: 1, state: i === 400 ? null : 'low', good: true, covered: false, not_listed: 0, presell: 0, incoming: 0, approved: 0, suggest: 0, on_shopify: true, sizes: [] }));
  await expect(saveRestockRows(rows, new Date().toISOString(), { windowDays: 7, minSold: 1, lowDays: 1 })).rejects.toThrow();
  expect(await q(`SELECT style, sold, stock, state, computed_at FROM restock_rows ORDER BY style`)).toEqual(before);
  expect((await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`))[0]).toEqual(noteBefore);
});

test('the settings: never saved = the starting numbers; saved = those; unreadable = an error, never the starting numbers', async () => {
  const before = (await q(`SELECT value FROM app_settings WHERE key = $1`, [SETTINGS_KEY]))[0]?.value;
  try {
    await q(`DELETE FROM app_settings WHERE key = $1`, [SETTINGS_KEY]);
    expect(await readRestockSettings()).toEqual(RESTOCK_DEFAULTS);                    // first use
    await q(`INSERT INTO app_settings (key, value) VALUES ($1, $2)`, [SETTINGS_KEY, JSON.stringify({ minSold: 25, windowDays: 14, lowDays: 3 })]);
    expect(await readRestockSettings()).toEqual({ minSold: 25, windowDays: 14, lowDays: 3 });
    await q(`UPDATE app_settings SET value = '{"minSold":' WHERE key = $1`, [SETTINGS_KEY]);
    await expect(readRestockSettings()).rejects.toThrow();                            // what was saved cannot be read
  } finally {
    await q(`DELETE FROM app_settings WHERE key = $1`, [SETTINGS_KEY]);
    if (before != null) await q(`INSERT INTO app_settings (key, value) VALUES ($1, $2)`, [SETTINGS_KEY, before]);
  }
});

test('an older run finishing late does not put its list back over a newer one', async () => {
  const { at } = await seed();
  const { saveRestockRows } = await import('../api/_lib/db.js');
  const before = await q(`SELECT style, sold, computed_at FROM restock_rows ORDER BY style`);
  const [noteBefore] = await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`);
  // A run that STARTED an hour before the list now saved (say, on the 30-day window the owner
  // has since changed) reaches its save: turned away, nothing touched.
  const older = new Date(Date.parse(at) - 3_600_000).toISOString();
  const stale = [{ style: A, name: 'stale', sold: 1, stock: 1, days_left: 1, state: 'ok', good: false, covered: false, not_listed: 0, presell: 0, incoming: 0, approved: 0, suggest: 0, on_shopify: true, sizes: [] }];
  expect(await saveRestockRows(stale, older, { windowDays: 30, minSold: 10, lowDays: 7 })).toEqual({ superseded: true, by: at });
  expect(await q(`SELECT style, sold, computed_at FROM restock_rows ORDER BY style`)).toEqual(before);
  expect((await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`))[0]).toEqual(noteBefore);
});

test('two runs that start in the SAME millisecond: the list is one of them, whole — and a damaged note does not block the next save', async () => {
  const { saveRestockRows, readRestockView } = await import('../api/_lib/db.js');
  await withListKept(async () => {
    const at = new Date().toISOString();
    const x = `E2ERS${stamp}GX`; const y = `E2ERS${stamp}GY`;
    // Same start time, different runs, different windows, no shoe in common.
    expect(await saveRestockRows([row1(x)], at, { windowDays: 30, minSold: 10, lowDays: 7, gen: 'run-one' })).toEqual({ saved: true });
    expect(await saveRestockRows([row1(y)], at, { windowDays: 7, minSold: 10, lowDays: 7, gen: 'run-two' })).toEqual({ saved: true });
    const all = await q(`SELECT style, gen FROM restock_rows`);
    expect(all).toEqual([{ style: y, gen: 'run-two' }]);                         // not [x, y] under a 7-day note
    const view = await readRestockView({ q: `E2ERS${stamp}G` });
    expect(view.rows.map((r) => r.style)).toEqual([y]);
    expect(snapshotOf(view.snapshot)).toMatchObject({ windowDays: 7, gen: 'run-two' });
    // ONE order for every run — start time, then the run's id — so the same start is not a tie:
    // "run-one" is earlier in it than the list now saved, and is turned away.
    expect(await saveRestockRows([row1(x)], at, { windowDays: 30, minSold: 10, lowDays: 7, gen: 'run-one' })).toEqual({ superseded: true, by: at });
    expect((await q(`SELECT style, gen FROM restock_rows`))).toEqual([{ style: y, gen: 'run-two' }]);
    // The same run saving again (a retry) is the same publication: nothing of it is pruned.
    expect(await saveRestockRows([row1(y), row1(x)], at, { windowDays: 7, minSold: 10, lowDays: 7, gen: 'run-two' })).toEqual({ saved: true });
    expect((await q(`SELECT style FROM restock_rows ORDER BY style`)).map((r) => r.style)).toEqual([x, y]);

    // The note is damaged (not JSON): readers refuse it — and the next good run REPLACES it.
    await q(`UPDATE app_settings SET value = 'not json' WHERE key = 'restock_snapshot'`);
    await expect(readRestockView({ q: `E2ERS${stamp}G` })).rejects.toThrow();
    const later = new Date(Date.now() + 5).toISOString();
    expect(await saveRestockRows([row1(x)], later, { windowDays: 14, minSold: 10, lowDays: 7, gen: 'run-three' })).toEqual({ saved: true });
    const healed = await readRestockView({ q: `E2ERS${stamp}G` });
    expect(healed.rows.map((r) => r.style)).toEqual([x]);
    expect(snapshotOf(healed.snapshot)).toMatchObject({ windowDays: 14, gen: 'run-three', at: later });
    // …and the order of publications still holds after the repair: an older run is turned away.
    expect(await saveRestockRows([row1(y)], at, { windowDays: 30, minSold: 10, lowDays: 7, gen: 'run-old' })).toEqual({ superseded: true, by: later });
  });
});

test('the run status is the latest run’s: an older run reporting late does not overwrite it', async () => {
  const { setRestockRun } = await import('../api/_lib/db.js');
  const before = (await q(`SELECT value FROM app_settings WHERE key = 'restock_run'`))[0]?.value ?? null;
  const read = async () => JSON.parse((await q(`SELECT value FROM app_settings WHERE key = 'restock_run'`))[0].value);
  const t = Date.now() + 86_400_000;                                              // later than anything really there
  const older = new Date(t).toISOString(); const newer = new Date(t + 1000).toISOString();
  try {
    expect(await setRestockRun({ state: 'running', startedAt: older, by: 'older' }, 'older')).toBe(true);
    expect(await setRestockRun({ state: 'running', startedAt: newer, by: 'newer' }, 'newer')).toBe(true);
    expect(await setRestockRun({ state: 'done', startedAt: newer, by: 'newer', shoes: 5 }, 'newer')).toBe(true);
    // The older run now fails (or only now gets round to saying it is running): not written.
    expect(await setRestockRun({ state: 'error', startedAt: older, by: 'older', error: 'x' }, 'older')).toBe(false);
    expect(await setRestockRun({ state: 'running', startedAt: older, by: 'older' }, 'older')).toBe(false);
    expect(await read()).toMatchObject({ state: 'done', by: 'newer', shoes: 5 });
    // Two runs that started in the SAME millisecond are ordered by their id — the same order the
    // saved list uses, so the status names the run whose list is the one saved.
    const { restockRunOrder, saveRestockRows } = await import('../api/_lib/db.js');
    const same = new Date(t + 5000).toISOString();
    expect(restockRunOrder(same, 'run-b') > restockRunOrder(same, 'run-a')).toBe(true);
    expect(restockRunOrder(newer, 'zzz') < restockRunOrder(same, 'aaa')).toBe(true);       // the time comes first
    expect(await setRestockRun({ state: 'running', startedAt: same, runId: 'run-a' }, 'a')).toBe(true);
    expect(await setRestockRun({ state: 'running', startedAt: same, runId: 'run-b' }, 'b')).toBe(true);
    expect(await setRestockRun({ state: 'done', startedAt: same, runId: 'run-b' }, 'b')).toBe(true);
    expect(await setRestockRun({ state: 'done', startedAt: same, runId: 'run-a' }, 'a')).toBe(false);   // A reports last; B stands
    expect(await setRestockRun({ state: 'error', startedAt: same, runId: 'run-a' }, 'a')).toBe(false);
    expect(await read()).toMatchObject({ state: 'done', runId: 'run-b' });
    // …and the LIST agrees: with both saving at that same start, B's is the one kept, in either order.
    await withListKept(async () => {
      expect(await saveRestockRows([row1(`E2ERS${stamp}TA`)], same, { windowDays: 30, minSold: 10, lowDays: 7, gen: 'run-a' })).toEqual({ saved: true });
      expect(await saveRestockRows([row1(`E2ERS${stamp}TB`)], same, { windowDays: 7, minSold: 10, lowDays: 7, gen: 'run-b' })).toEqual({ saved: true });
      expect(await saveRestockRows([row1(`E2ERS${stamp}TA`)], same, { windowDays: 30, minSold: 10, lowDays: 7, gen: 'run-a' })).toMatchObject({ superseded: true });
      expect((await q(`SELECT gen FROM restock_rows`))).toEqual([{ gen: 'run-b' }]);
    });
    // A damaged status is simply replaced.
    await q(`UPDATE app_settings SET value = 'not json' WHERE key = 'restock_run'`);
    expect(await setRestockRun({ state: 'running', startedAt: older, by: 'older' }, 'older')).toBe(true);
  } finally {
    if (before == null) await q(`DELETE FROM app_settings WHERE key = 'restock_run'`);
    else await q(`UPDATE app_settings SET value = $1 WHERE key = 'restock_run'`, [before]);
  }
});

test('the real clean-up statements act only while the list they were read from is still the saved one', async () => {
  await seed();
  const { claimRestockSoldOut, forgetRestockAlerted, clearRestockSoldOut, listRestockAlerted } = await import('../api/_lib/db.js');
  const gen = JSON.parse((await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`))[0].value).gen;
  const f1 = `E2ERS${stamp}F1`; const f2 = `E2ERS${stamp}F2`;
  const has = async (k) => (await listRestockAlerted()).find((r) => r.style === k);
  await claimRestockSoldOut([{ style: f1, state: 'sold_out' }, { style: f2, state: 'sold_out' }]);
  // A pass that read an OLDER list: its clean-up changes nothing.
  await forgetRestockAlerted([f1], 'some-older-list');
  await clearRestockSoldOut([f2], 'some-older-list');
  await forgetRestockAlerted([f1], null);
  expect((await has(f1)).sold_out_sent_at).not.toBeNull();
  expect((await has(f2)).sold_out_sent_at).not.toBeNull();
  // The pass that read the saved list: it does.
  await clearRestockSoldOut([f2], gen);
  expect((await has(f2)).sold_out_sent_at).toBeNull();
  await forgetRestockAlerted([f1], gen);
  expect(await has(f1)).toBeUndefined();
  expect(await has(f2)).toBeDefined();                                           // only the shoe named went
  // A refused send gives its own claim back whatever list is saved (no gen).
  await claimRestockSoldOut([{ style: f2, state: 'sold_out' }]);
  await clearRestockSoldOut([f2]);
  expect((await has(f2)).sold_out_sent_at).toBeNull();
});

test('the stock copy is "complete" only on a record that SAYS its last full read was whole — through every hand-over of the worker', () => {
  const ok = (rec) => stockCopyComplete(rec);
  const done = { state: 'done', at: 't1', variants: 4000, truncated: false };
  const cut = { state: 'done', at: 't1', variants: 900, truncated: true };
  const legacy = { state: 'done', at: 't1', variants: 4000 };                     // written before the flag existed
  // What the worker writes when a re-read STARTS, and when it FAILS, from each kind of record.
  const running = (last) => ({ state: 'running', prev: prevFullRead(last) });
  const failed = (last) => ({ state: 'failed', ...lastGoodFullRead(last) });
  // After a whole read: complete while re-reading, and after that re-read fails.
  expect([ok(done), ok(running(done)), ok(failed(done))]).toEqual([true, true, true]);
  // After a cut-short read: never.
  expect([ok(cut), ok(running(cut)), ok(failed(cut))]).toEqual([false, false, false]);
  // After a record that does not say: never — "not said" is not turned into "whole".
  expect([ok(legacy), ok(running(legacy)), ok(failed(legacy))]).toEqual([false, false, false]);
  expect(prevFullRead(legacy)).toEqual({ at: 't1', variants: 4000, truncated: null });
  expect(lastGoodFullRead(legacy)).toEqual({ lastGood: 't1', lastGoodTruncated: null });
  // Legacy running / failed records (no flags at all).
  expect([ok({ state: 'running', prev: { at: 't0', variants: 4000 } }), ok({ state: 'failed', lastGood: 't0' })]).toEqual([false, false]);
  // The evidence SURVIVES a chain of failures and retries: done → failed → running → failed → running.
  let rec = failed(done);
  for (let i = 0; i < 3; i += 1) { rec = running(rec); expect(ok(rec), `retry ${i}`).toBe(true); rec = failed(rec); expect(ok(rec), `failure ${i}`).toBe(true); }
  expect(rec).toMatchObject({ lastGood: 't1', lastGoodTruncated: false });
  // …and so does the LACK of it.
  rec = failed(cut);
  for (let i = 0; i < 2; i += 1) { rec = running(rec); expect(ok(rec)).toBe(false); rec = failed(rec); expect(ok(rec)).toBe(false); }
  // Nothing before at all.
  expect([prevFullRead(null), ok(running(null)), ok(failed(null))]).toEqual([null, false, false]);
});

test('the sales reader says when it read EVERYTHING: an unreadable page is not "no sales"', async () => {
  const { shopifySales } = await import('../api/_lib/shopify.js');
  const keep = { fetch: globalThis.fetch, d: process.env.SHOPIFY_STORE_DOMAIN, t: process.env.SHOPIFY_ACCESS_TOKEN };
  const order = (title, size) => ({ node: { name: '#1', createdAt: '2026-12-01T15:00:00Z', channelInformation: null, app: { name: 'GOAT' }, lineItems: { edges: [{ node: { title, quantity: 1, variantTitle: size, originalUnitPriceSet: { shopMoney: { amount: '100.00' } } } }] } } });
  const page = (edges, hasNextPage = false) => ({ data: { orders: { pageInfo: { hasNextPage, endCursor: hasNextPage ? 'c1' : null }, edges } } });
  const answer = (...bodies) => { const left = [...bodies]; globalThis.fetch = async () => new Response(typeof left[0] === 'string' ? left.shift() : JSON.stringify(left.shift()), { status: 200 }); };
  process.env.SHOPIFY_STORE_DOMAIN = 'e2e-restock.myshopify.com'; process.env.SHOPIFY_ACCESS_TOKEN = 'e2e';
  try {
    // (a different `days` each time: the reader caches an answer per window)
    answer(page([order('Shoe One (RS-0001)', '9')]));
    expect(await shopifySales({ days: 2 })).toMatchObject({ orders: 1, units: 1, truncated: false, complete: true });
    answer(page([]));                                                             // a window with no orders, read to its end
    expect(await shopifySales({ days: 3 })).toMatchObject({ orders: 0, complete: true });
    answer('<html>upstream timeout</html>');                                      // 200, body is not JSON
    expect(await shopifySales({ days: 4 })).toMatchObject({ orders: 0, complete: false });
    answer({ data: {} });                                                         // 200, JSON, no orders list
    expect(await shopifySales({ days: 5 })).toMatchObject({ orders: 0, complete: false });
    answer({ data: { orders: { edges: [], pageInfo: {} } } });                     // a page marker that does not say whether there is more
    expect(await shopifySales({ days: 7 })).toMatchObject({ complete: false });
    answer({ data: { orders: { edges: [{ node: { name: '#2', createdAt: '2026-12-01T15:00:00Z' } }], pageInfo: { hasNextPage: false } } } });   // an order whose lines did not come back
    expect(await shopifySales({ days: 8 })).toMatchObject({ orders: 1, units: 0, complete: false });
    answer({ data: { orders: { edges: [{}], pageInfo: { hasNextPage: false } } } });
    expect(await shopifySales({ days: 9 })).toMatchObject({ complete: false });
    answer(page([order('Shoe One (RS-0001)', '9')], true), { data: null });       // a good first page, then an unreadable one
    const part = await shopifySales({ days: 6 });
    expect(part).toMatchObject({ orders: 1, complete: false });
    // …and that is exactly what the restock run refuses to publish.
    let saved = null;
    const r = await runRestock({ by: 'test', io: {
      configured: () => true, settings: async () => ({ ...RESTOCK_DEFAULTS }), sales: async () => part,
      stockCheck: async () => ({ state: 'done', truncated: false }), variants: async () => [v('RS-0001', '9', 0)],
      notListed: async () => [], presell: async () => [], incoming: async () => [], approved: async () => [],
      save: async (...a) => { saved = a; return { saved: true }; }, state: async () => {},
    } });
    expect(r.error).toMatch(/could not be read to the end/);
    expect(saved).toBeNull();
  } finally {
    globalThis.fetch = keep.fetch;
    if (keep.d == null) delete process.env.SHOPIFY_STORE_DOMAIN; else process.env.SHOPIFY_STORE_DOMAIN = keep.d;
    if (keep.t == null) delete process.env.SHOPIFY_ACCESS_TOKEN; else process.env.SHOPIFY_ACCESS_TOKEN = keep.t;
  }
});

test('a read is ONE saved list: rows and the note they were made with, even when a refresh lands in between', async () => {
  const { snap } = await seed();
  const { readRestockView, readRestockJobs } = await import('../api/_lib/db.js');
  const [{ value: noteBefore }] = await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`);
  const other = snap.windowDays === 7 ? 14 : 7;
  try {
    // Between the read of the rows and the read of the note, "another refresh" commits: the
    // note now says a different window and shoe A's sales changed.
    const view = await readRestockView({ q: `E2ERS${stamp}`, _between: async () => {
      await q(`UPDATE app_settings SET value = $1 WHERE key = 'restock_snapshot'`, [JSON.stringify({ ...JSON.parse(noteBefore), windowDays: other })]);
      await q(`UPDATE restock_rows SET sold = 4242 WHERE style = $1`, [A]);
    } });
    expect(view.rows.find((r) => r.style === A).sold).toBe(30);
    expect(view.snapshot.windowDays).toBe(snap.windowDays);                          // the note of the SAME list
    // A read made after it sees the new pair, together.
    const next = await readRestockView({ q: `E2ERS${stamp}` });
    expect(next.rows.find((r) => r.style === A).sold).toBe(4242);
    expect(next.snapshot.windowDays).toBe(other);
    expect((await readRestockJobs()).snapshot.windowDays).toBe(other);
  } finally {
    await q(`UPDATE app_settings SET value = $1 WHERE key = 'restock_snapshot'`, [noteBefore]);
  }
  // A note labels rows only with numbers it really records — nothing is repaired or defaulted.
  expect(snapshotOf(null)).toBeNull();
  expect(snapshotOf({ at: 'x' })).toBeNull();
  expect(snapshotOf({ windowDays: '7', minSold: 10, lowDays: 7 })).toBeNull();
  expect(snapshotOf({ windowDays: 45, minSold: 25, lowDays: 7 })).toBeNull();       // 45 days is not "30"
  expect(snapshotOf({ windowDays: 30, lowDays: 7 })).toBeNull();
  expect(snapshotOf({ windowDays: 30, minSold: 0, lowDays: 7 })).toBeNull();
  expect(snapshotOf({ windowDays: 14, minSold: 3, lowDays: 5, shoes: 9, gen: 'g' })).toEqual({ windowDays: 14, minSold: 3, lowDays: 5, shoes: 9, gen: 'g' });
  expect(exactSettings({ windowDays: 60, minSold: 1, lowDays: 365 })).toEqual({ windowDays: 60, minSold: 1, lowDays: 365 });
});

/* ── The API and the page, against rows saved the way a run saves them ─────────────── */
test('GET /api/restock: a search finds any shoe listed or sold; the list carries its own numbers; roles', async ({ request }) => {
  const { snap } = await seed();
  const r = await (await request.get(`/api/restock?q=E2ERS${stamp}`, { headers: WH })).json();
  expect(r.ok).toBe(true);
  expect(r.rows.map((x) => x.style)).toEqual([E, B, A, C]);                         // worst first: sold out (most sold first), running low, in stock
  expect(r.rows.slice(1, 3).map((x) => x.style)).toEqual([B, A]);
  expect(r.more).toBe(false);
  expect(r.rows[0].key).toBeUndefined();                                            // the alert key is not the page's business
  const a = r.rows.find((x) => x.style === A);
  expect(a).toMatchObject({ state: 'low', good: true, covered: false, sold: 30, stock: 5, days_left: 5, incoming: 1 });
  expect(a.sizes_out).toEqual(['9']);
  expect(a.sizes.find((z) => z.size === '9')).toMatchObject({ stock: 0, sold: 9, out: true, incoming: 1, suggest: 8 });
  expect(r.rows.find((x) => x.style === B)).toMatchObject({ state: 'sold_out', good: false });
  // A listed shoe with no sale in the window is found too: its stock, zero sold, no pace.
  expect(r.rows.find((x) => x.style === C)).toMatchObject({ state: 'ok', good: false, sold: 0, stock: 6, days_left: null });
  // The search matches the code with or without its punctuation.
  expect((await (await request.get(`/api/restock?q=${encodeURIComponent(A)}`, { headers: WH })).json()).rows.map((x) => x.style)).toEqual([A]);
  expect((await (await request.get(`/api/restock?q=${A.replace(/-/g, '')}`, { headers: WH })).json()).rows.map((x) => x.style)).toEqual([A]);
  // Two codes of one shoe ("X / A", what a box scan can answer with): the one on the list is found.
  expect((await (await request.get(`/api/restock?q=${encodeURIComponent(`NOPE-${stamp}-000/${A}`)}`, { headers: WH })).json()).rows.map((x) => x.style)).toEqual([A]);
  // A shoe that goes by a second code is found by that one too, and says which codes it has.
  const alt = await (await request.get(`/api/restock?q=E2ALT${stamp}`, { headers: WH })).json();
  expect(alt.rows.map((x) => x.style)).toEqual([A]);
  expect(alt.rows[0].codes).toEqual([`E2ALT${stamp}`, A.replace(/-/g, '')].sort());
  // A page at a time, and it SAYS when there is more.
  const page1 = await (await request.get(`/api/restock?q=E2ERS${stamp}&limit=2`, { headers: WH })).json();
  expect(page1.rows.map((x) => x.style)).toEqual([E, B]);
  expect(page1.more).toBe(true);
  expect((await (await request.get(`/api/restock?q=E2ERS${stamp}&limit=4`, { headers: WH })).json())).toMatchObject({ more: false });
  // `snapshot` = what the saved rows were made with; it is what the page labels them by.
  expect(r.snapshot).toMatchObject({ windowDays: snap.windowDays, minSold: snap.minSold, lowDays: snap.lowDays });
  expect(r.settings).toMatchObject({ windowDays: expect.any(Number) });
  expect(r.canEdit).toBe(false);
  expect((await (await request.get(`/api/restock?q=E2ERS${stamp}`, { headers: ADMIN })).json()).canEdit).toBe(true);

  // The job list (no search) never carries a shoe that is not a good seller, or one that is fine.
  const list = await (await request.get('/api/restock?covered=1', { headers: WH })).json();
  expect(list.rows.some((x) => x.style === B || x.style === C)).toBe(false);
  expect(list.rows.every((x) => x.good && ['sold_out', 'low', 'sizes_out'].includes(x.state))).toBe(true);

  // A list whose note cannot be read is not served under a guessed window.
  const [{ value: noteBefore }] = await q(`SELECT value FROM app_settings WHERE key = 'restock_snapshot'`);
  try {
    await q(`UPDATE app_settings SET value = '{"at":"x"}' WHERE key = 'restock_snapshot'`);
    const bad = await request.get(`/api/restock?q=E2ERS${stamp}`, { headers: WH });
    expect(bad.status()).toBe(500);
    expect((await bad.json()).error).toMatch(/could not be read with its settings/);
    await q(`UPDATE app_settings SET value = 'not json' WHERE key = 'restock_snapshot'`);
    expect((await request.get(`/api/restock?q=E2ERS${stamp}`, { headers: WH })).status()).toBe(500);
    // A window we do not support is not turned into one we do.
    await q(`UPDATE app_settings SET value = $1 WHERE key = 'restock_snapshot'`, [JSON.stringify({ ...JSON.parse(noteBefore), windowDays: 45 })]);
    expect((await request.get(`/api/restock?q=E2ERS${stamp}`, { headers: WH })).status()).toBe(500);
  } finally {
    await q(`UPDATE app_settings SET value = $1 WHERE key = 'restock_snapshot'`, [noteBefore]);
  }

  expect((await request.get('/api/restock', { headers: SUP })).status()).toBe(403);
  expect((await request.get('/api/restock')).status()).toBe(401);
  expect((await request.post('/api/restock/run', { headers: SUP, data: {} })).status()).toBe(403);

  const s = await (await request.get('/api/restock/settings', { headers: WH })).json();
  expect(s).toMatchObject({ ok: true, canEdit: false, chatId: null });
  expect(s.chatFromEnv).toBeUndefined();                                            // the group comes from the page only
  expect((await request.post('/api/restock/settings', { headers: WH, data: { minSold: 5, lowDays: 5, windowDays: 30 } })).status()).toBe(403);
  expect((await request.post('/api/restock/settings', { headers: WH, data: { test: true } })).status()).toBe(403);
  for (const bad of [{ minSold: 0, lowDays: 7, windowDays: 30 }, { minSold: 10, lowDays: 0, windowDays: 30 }, { minSold: 10, lowDays: 7, windowDays: 45 }, { minSold: 1.5, lowDays: 7, windowDays: 30 }, { chatId: 'not a chat' }]) {
    expect((await request.post('/api/restock/settings', { headers: ADMIN, data: bad })).status(), JSON.stringify(bad)).toBe(400);
  }
});

test('a long list can be browsed to its last shoe: no ceiling that keeps saying "more"', async ({ request }) => {
  const { snap, at } = await seed();
  const { saveRestockRows } = await import('../api/_lib/db.js');
  // 2,001 more shoes in the same publication (the one-time ceiling was 2,000).
  const many = Array.from({ length: 2001 }, (_, i) => row1(`E2ERSBIG${stamp}-${String(i).padStart(4, '0')}`, { sold: 3000 - i, good: false }));
  expect(await saveRestockRows(many, at, snap)).toEqual({ saved: true });
  const get = async (limit) => (await request.get(`/api/restock?q=E2ERSBIG${stamp}&limit=${limit}`, { headers: WH })).json();
  const a = await get(2000);
  expect(a.rows).toHaveLength(2000);
  expect(a.more).toBe(true);
  const b = await get(2200);                                                    // what "Show 200 more" asks for next
  expect(b.rows).toHaveLength(2001);
  expect(b.rows.at(-1).style).toBe(`E2ERSBIG${stamp}-2000`);                      // the last shoe is reached
  expect(b.more).toBe(false);                                                    // and the control goes away
  await q(`DELETE FROM restock_rows WHERE style LIKE $1`, [`E2ERSBIG${stamp}%`]);
});

test('the page: search a shoe, open it, sizes and the list to buy; a refresh keeps it; fits a phone', async ({ page }) => {
  const { snap } = await seed();
  await loginAs(page, 'admin');
  await page.goto(`/restock?q=E2ERS${stamp}`);
  const shoe = page.getByTestId(`rs-shoe-${A}`);
  await expect(shoe).toContainText('Running low');
  await expect(shoe).toContainText('5 pairs left · about 5 days');
  await expect(shoe).toContainText(`Sold 30 in ${snap.windowDays} days`);              // the list's own window
  await expect(shoe).toContainText('Out: 9');
  await expect(shoe).toContainText('1 pair on the way');
  await expect(page.getByTestId(`rs-shoe-${B}`)).toContainText('Not a good seller');
  await expect(page.getByTestId(`rs-shoe-${C}`)).toContainText('No sales in the window');
  // E sold 12 with no size on any sale and has nothing anywhere: it must NOT say "nothing to buy".
  const bare = page.getByTestId(`rs-shoe-${E}`);
  await bare.getByRole('button', { expanded: false }).click();
  await expect(bare.locator('tbody tr')).toHaveCount(1);
  await expect(bare.locator('tbody tr')).toContainText('No size');
  await expect(bare.locator('tbody tr')).toContainText('12');
  await expect(bare.getByTestId('rs-nolist')).toContainText('About 12 pairs more would cover');
  await expect(bare.getByTestId('rs-nolist')).toContainText('12 of the sales have no size recorded');
  await expect(bare.getByTestId('rs-nolist')).not.toContainText('Nothing to buy');
  await expect(bare.locator('.rs-paste')).toHaveCount(0);
  // C has stock and no sales: that one really is "nothing to buy".
  await page.getByTestId(`rs-shoe-${C}`).getByRole('button', { expanded: false }).click();
  await expect(page.getByTestId(`rs-shoe-${C}`).getByTestId('rs-nolist')).toContainText('Nothing to buy');

  await shoe.getByRole('button', { expanded: false }).click();
  await expect(page).toHaveURL(new RegExp(`shoe=${A}`));
  await expect(shoe.locator('tbody tr').first()).toContainText('Sold out');
  await expect(shoe.locator('.rs-paste')).toHaveText(`${A}\n9 x 8\n10 x 4\n11 x 12`);
  await expect(shoe.getByRole('link', { name: 'Open Buying Requests' })).toHaveAttribute('href', '/buy-carts');
  // A refresh keeps the search and the open shoe.
  await page.reload();
  await expect(page.getByTestId(`rs-shoe-${A}`).locator('.rs-paste')).toBeVisible();
  // Admin has the settings tab; with no group saved it says nothing is being posted.
  await page.getByRole('tab', { name: 'Settings & Telegram' }).click();
  await expect(page.getByLabel('Telegram chat id')).toBeVisible();
  await expect(page.getByLabel('Pairs sold to count as a good seller')).toHaveValue(/^\d+$/);

  // Phone width: nothing wider than the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/restock?q=E2ERS${stamp}&shoe=${A}`);
  await expect(page.getByTestId(`rs-shoe-${A}`).locator('.rs-paste')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
});

test('scanning a box: the shoe opens on the scanned size; an unknown barcode says what to do and leaves a row', async ({ page }) => {
  await seed();
  await loginAs(page, 'warehouse');
  const good = '196149780863'; const twoCodes = '196149780870'; const stockPicked = '196149780887'; const slow = '196149780894'; const bad = `00${stamp}0000`;
  const lookups = []; let releaseSlow = null;
  // The resolver spells the code WITHOUT the hyphens our row carries.
  await page.route('**/api/upc-search', async (route) => {
    const upc = route.request().postDataJSON().upc;
    lookups.push(upc);
    if (upc === good) return route.fulfill({ json: { ok: true, product: { sku: A.replace(/-/g, ''), scannedSize: '10' } } });
    // A shoe sold under two codes: the resolver answers with BOTH; only the second is on our list.
    if (upc === twoCodes) return route.fulfill({ json: { ok: true, product: { sku: `NOPE-${stamp}-000/${A}`, skuOptions: [`NOPE-${stamp}-000`, A], scannedSize: '11' } } });
    // Our own stock picked ONE code for `sku` (not the one Shopify lists); both are in skuOptions.
    if (upc === stockPicked) return route.fulfill({ json: { ok: true, product: { sku: `NOPE-${stamp}-000`, skuOptions: [`NOPE-${stamp}-000`, A], skuResolvedFrom: 'stock', scannedSize: '9' } } });
    // A slow answer: released by the test after a LATER scan has finished.
    if (upc === slow) { await new Promise((r) => { releaseSlow = r; }); return route.fulfill({ json: { ok: true, product: { sku: B, scannedSize: '9' } } }); }
    return route.fulfill({ status: 404, json: { ok: false, error: 'No product found for that UPC.' } });
  });
  await page.goto('/restock');
  const box = page.getByLabel('Search a shoe');
  await box.fill(good);
  await box.press('Enter');
  const shoe = page.getByTestId(`rs-shoe-${A}`);
  await expect(shoe.locator('.rs-paste')).toBeVisible();                             // opened by the scan, no click
  await expect(shoe.locator('tr.rs-row-scan')).toHaveCount(1);
  await expect(shoe.locator('tr.rs-row-scan td').first()).toHaveText('10');
  await expect(page.locator('.rs-note')).toContainText('size 10');

  // A two-code box: the shoe listed under the second code opens, on the scanned size.
  await box.fill(twoCodes);
  await box.press('Enter');
  await expect(shoe.locator('tr.rs-row-scan td').first()).toHaveText('11');
  await expect(shoe.locator('.rs-paste')).toBeVisible();

  // The resolver's `sku` is the code our stock picked, the shoe is listed under the OTHER one
  // (named only in skuOptions): still found, opened, on the scanned size.
  await box.fill(B); await box.press('Enter');
  await expect(page.getByTestId(`rs-shoe-${B}`)).toBeVisible();
  await box.fill(stockPicked);
  await box.press('Enter');
  await expect(shoe.locator('tr.rs-row-scan td').first()).toHaveText('9');
  await expect(shoe.locator('.rs-paste')).toBeVisible();

  // Two boxes scanned one after the other; the FIRST answer comes back last. The second box stays.
  await box.fill(slow);
  await box.press('Enter');
  await expect.poll(() => typeof releaseSlow).toBe('function');
  await box.fill(good);
  await box.press('Enter');
  await expect(shoe.locator('tr.rs-row-scan td').first()).toHaveText('10');
  releaseSlow();
  await page.waitForTimeout(400);
  await expect(shoe.locator('tr.rs-row-scan td').first()).toHaveText('10');          // still the second box, size 10
  await expect(page.getByTestId(`rs-shoe-${B}`)).toHaveCount(0);                     // the first box's shoe did not come back
  await expect(box).toHaveValue(A.replace(/-/g, ''));
  // The same when a typed search follows a slow scan.
  releaseSlow = null;
  await box.fill(slow);
  await box.press('Enter');
  await expect.poll(() => typeof releaseSlow).toBe('function');
  await box.fill(C);
  await box.press('Enter');
  await expect(page.getByTestId(`rs-shoe-${C}`)).toBeVisible();
  releaseSlow();
  await page.waitForTimeout(400);
  await expect(page.getByTestId(`rs-shoe-${C}`)).toBeVisible();
  await expect(page.getByTestId(`rs-shoe-${B}`)).toHaveCount(0);

  // Digits only is not always a barcode: a style code typed without its hyphen finds its shoe,
  // and the barcode lookup is never asked.
  const typed = D.replace(/-/g, '');
  expect(typed).toMatch(/^\d{8,14}$/);
  await box.fill(typed);
  await box.press('Enter');
  await expect(page.getByTestId(`rs-shoe-${D}`)).toBeVisible();
  expect(lookups).not.toContain(typed);

  // An unknown barcode: a next step on screen, and one row in scan_failures.
  await box.fill(bad);
  const logged = page.waitForResponse((r) => r.url().includes('/api/items/scan-failure'));
  await box.press('Enter');
  await expect(page.locator('.rs-note')).toContainText('Type the style code printed on the box label');
  // The shoe from the scan before is no longer open under that message: its list to buy is not
  // the answer for the box now in hand.
  await expect(page.locator('.rs-paste')).toHaveCount(0);
  await expect(page.locator('tr.rs-row-scan')).toHaveCount(0);
  await logged;
  expect(lookups).toContain(bad);
  await expect.poll(async () => (await q(`SELECT reason, screen FROM scan_failures WHERE code = $1`, [bad]))).toEqual([{ reason: 'not_found', screen: 'restock' }]);
  await pool.query(`DELETE FROM scan_failures WHERE code = $1`, [bad]);
  // The manual search still works after the miss, even with the audit endpoint dead.
  await page.route('**/api/items/scan-failure', (route) => route.abort());
  await box.fill(`${bad}1`.slice(0, 12));
  await box.press('Enter');
  await expect(page.locator('.rs-note')).toContainText('Type the style code');
  await box.fill(A);
  await box.press('Enter');
  await expect(page.getByTestId(`rs-shoe-${A}`)).toBeVisible();
});

test('PH workspace: /ph/restock opens the same page, without the settings tab', async ({ page }) => {
  await seed();
  await loginAs(page, 'ph_team');
  await page.goto(`/ph/restock?q=E2ERS${stamp}`);
  await expect(page.getByTestId(`rs-shoe-${A}`)).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Settings & Telegram' })).toHaveCount(0);
  // The link in the Telegram messages is /restock for everyone: a PH account lands on its Restock page too.
  await page.goto(`/restock?q=E2ERS${stamp}`);
  await expect(page.getByTestId(`rs-shoe-${A}`)).toBeVisible();
});

test('the Telegram link (/restock) opens the page for warehouse and admin as well', async ({ page }) => {
  await seed();
  for (const role of ['warehouse', 'admin']) {
    await loginAs(page, role);
    await page.goto(`/restock?q=E2ERS${stamp}`);
    await expect(page.getByTestId(`rs-shoe-${A}`)).toBeVisible();
  }
});

// ── Fast sellers (the tab + the Excel report) ─────────────────────────────────────────────
test('Fast sellers report: every good seller ranked by pairs sold, the jobs, the sizes to buy — as one Excel file', () => {
  const rows = buildRestock({
    variants: [v('FS-LOW', '9', 0), v('FS-LOW', '10', 2), v('FS-OK', '9', 40), v('FS-OUT', '9', 0), v('FS-SLOW', '9', 5), v('FS-COV', '9', 0)],
    sales: [sale('FS-LOW', { 9: 9, 10: 6 }), sale('FS-OK', { 9: 20 }), sale('FS-OUT', { 9: 50 }), sale('FS-SLOW', { 9: 2 }), sale('FS-COV', { 9: 12 })],
    incoming: [{ sku: 'FS-COV', size: '9', qty: 30 }],
  }).map(jobRow);
  const [fast, jobs, sizes, guide, about] = fastSellerSheets(rows, { snapshot: { ...RESTOCK_DEFAULTS }, updated: 'Dec 10, 9:00 AM EST', made: 'Dec 10, 9:05 AM EST' });
  // Every good seller, the most sold first — the healthy one included, the slow one not.
  expect(fast.sheetName).toBe('Fast sellers');
  expect(fast.rows.map((r) => [r[0], r[1]])).toEqual([[1, 'FS-OUT'], [2, 'FS-OK'], [3, 'FS-LOW'], [4, 'FS-COV']]);
  expect(fast.columns.map((c) => c.label).slice(0, 7)).toEqual(['#', 'Style code', 'Shoe', 'Sold (30 days)', 'In stock', 'Days of stock left', 'Status']);
  const status = fast.columns.findIndex((c) => c.label === 'Status');
  expect(fast.rows.map((r) => r[status])).toEqual(['Sold out', 'In stock', 'Running low', 'Sold out (covered)']);
  expect(fast.rows.map((r) => fast.columns[status].tone(r))).toEqual(['bad', 'good', 'warn', 'muted']);
  expect(fast.rows[0][fast.columns.findIndex((c) => c.label === 'Sizes sold out')]).toBe('All');
  // The jobs: worst first, and a covered shoe is not one.
  expect(jobs.rows.map((r) => r[0])).toEqual(['FS-OUT', 'FS-LOW']);
  // One row per size worth buying, with the number the page shows.
  expect(sizes.rows.filter((r) => r[0] === 'FS-OUT')).toEqual([expect.arrayContaining(['FS-OUT', '9', 50])]);
  expect(sizes.rows.every((r) => r[5] > 0)).toBe(true);
  expect(about.rows.find((r) => r[0] === 'Fast sellers')[1]).toBe('4 shoes');
  // A number to buy only where buying is the next step: the healthy and the covered shoe have none,
  // so the column adds up to the Buy list by size.
  const buy = fast.columns.findIndex((c) => c.label === 'Suggested buy');
  expect(fast.rows.map((r) => r[buy])).toEqual([50, null, expect.any(Number), null]);
  expect(fast.rows.reduce((a, r) => a + (r[buy] || 0), 0)).toBe(sizes.rows.reduce((a, r) => a + r[5], 0));
  expect(about.rows.find((r) => r[0] === 'Fast seller')[1]).toContain('10 or more pairs in the last 30 days');

  // The file itself: four sheets, a filled header, the status coloured, days with one decimal.
  const zip = unzipSync(buildXlsxBook([fast, jobs, sizes, guide, about]));
  const book = strFromU8(zip['xl/workbook.xml']);
  expect([...book.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])).toEqual(['Fast sellers', 'Need to restock', 'Buy list by size', 'Status guide', 'About']);
  const sheet1 = strFromU8(zip['xl/worksheets/sheet1.xml']);
  expect(sheet1).toContain('<c r="A1" s="5"');                                      // the header band
  expect(sheet1).toMatch(/<c r="G2" s="6" t="inlineStr"><is><t[^>]*>Sold out</);   // red
  expect(sheet1).toMatch(/<c r="G3" s="8" t="inlineStr"><is><t[^>]*>In stock</);   // green
  expect(sheet1).toMatch(/<c r="F3" s="4"><v>\d+(\.\d)?<\/v>/);                    // one decimal, a number
  // The Status guide: every status the file uses, in plain words, coloured as it is elsewhere — with "covered" spelled out.
  expect(guide.rows.map((r) => r[0]).filter(Boolean)).toEqual(['Sold out', 'Running low', 'Sizes sold out', 'In stock', 'Stock unknown', '… (covered)', 'Restocked', 'Still needs restock', 'No longer a fast seller', 'Fast seller', 'Days of stock left', 'Suggested buy']);
  expect(guide.rows.slice(0, 6).map((r) => guide.columns[0].tone(r))).toEqual(['bad', 'warn', 'info', 'good', 'muted', 'muted']);
  const cov = guide.rows.find((r) => r[0] === '… (covered)');
  expect(cov[1]).toContain('pairs in the warehouse not listed yet, pairs on pre-sell, or pairs on a purchase order on the way');
  expect(cov[2]).toContain('Do not buy more');
  expect(guide.rows.find((r) => r[0] === 'Running low')[1]).toContain('less than 7 days');
  for (const st of ['Sold out', 'Running low', 'Sizes sold out', 'In stock', 'Stock unknown']) expect(fast.rows.concat([[null, null, null, null, null, null, st]]).some((r) => r[status] === st) && guide.rows.some((r) => r[0] === st)).toBe(true);
  const guideXml = strFromU8(zip['xl/worksheets/sheet4.xml']);
  expect(guideXml).toMatch(/<row r="7" ht="\d+" customHeight="1">/);                 // the long "covered" row is given its height
  expect(guideXml).toContain('s="11" t="inlineStr"');                              // wrapped text
  // A sheet that asks for nothing new is laid out as it always was (plain bold header).
  const plain = strFromU8(unzipSync(buildXlsxBook([{ sheetName: 'x', columns: [{ label: 'a' }], rows: [['b']] }]))['xl/worksheets/sheet1.xml']);
  expect(plain).toContain('<c r="A1" s="1"');
  expect(plain).toContain('<c r="A2" t="inlineStr">');
});

test('GET /api/restock?view=fast: every good seller, the most sold first; a search narrows that list only', async ({ request }) => {
  await seed();
  const r = await (await request.get(`/api/restock?view=fast&q=E2ERS${stamp}`, { headers: WH })).json();
  expect(r.ok).toBe(true);
  expect(r.rows.map((x) => x.style)).toEqual([A, E]);                               // 30 sold, then 12; B / C / D are not good sellers
  expect(r.rows.every((x) => x.good)).toBe(true);
  const all = await (await request.get('/api/restock?view=fast&limit=100000', { headers: WH })).json();
  expect(all.rows.length).toBe(all.counts.fast);
  expect(all.more).toBe(false);
  expect(all.rows.every((x) => x.good)).toBe(true);
  for (let i = 1; i < all.rows.length; i += 1) expect(all.rows[i - 1].sold).toBeGreaterThanOrEqual(all.rows[i].sold);
  // The code is matched without its punctuation here too.
  expect((await (await request.get(`/api/restock?view=fast&q=${A.replace(/-/g, '')}`, { headers: WH })).json()).rows.map((x) => x.style)).toEqual([A]);
  expect((await (await request.get(`/api/restock?view=fast&q=${C}`, { headers: WH })).json()).rows).toEqual([]);
  // The Restock list is what it was: an unknown `view` changes nothing.
  const list = await (await request.get('/api/restock?view=other', { headers: WH })).json();
  expect(list.rows.every((x) => ['sold_out', 'low', 'sizes_out'].includes(x.state) && !x.covered)).toBe(true);
  expect((await request.get('/api/restock?view=fast', { headers: SUP })).status()).toBe(403);
});

test('Fast sellers tab: the ranked list for every role, and Download Excel hands over the whole report', async ({ page }) => {
  await seed();
  await loginAs(page, 'ph_team');
  await page.goto('/ph/restock');
  await expect(page.getByRole('tab', { name: 'Settings & Telegram' })).toHaveCount(0);
  // Settings is not this account's tab: its link lands on the Restock list, shown as the active tab.
  await page.goto('/ph/restock?tab=settings');
  await expect(page.getByRole('tab', { name: 'Restock list' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Fast sellers' }).click();
  await expect(page).toHaveURL(/tab=fast/);
  await expect(page.locator('.rs-rule')).toContainText('the most sold first');
  await expect(page.locator('.rs-filters')).toHaveCount(0);                         // the job filters belong to the other tab
  await expect(page.locator('.rs-rank').first()).toHaveText('#1');
  // The search narrows the fast sellers; a shoe that is not one says where to look.
  const box = page.getByLabel('Search a shoe');
  await box.fill(`E2ERS${stamp}`);
  await box.press('Enter');
  await expect(page.locator('.rs-shoe')).toHaveCount(2);
  await expect(page.locator('.rs-shoe').first()).toHaveAttribute('data-testid', `rs-shoe-${A}`);
  await box.fill(C);
  await box.press('Enter');
  await expect(page.locator('.card.muted')).toContainText('search it on the Restock list tab');
  // The file is the WHOLE list, not the search on screen.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('rs-export').click()]);
  expect(dl.suggestedFilename()).toMatch(/^Fast-sellers-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const zip = unzipSync(new Uint8Array(fs.readFileSync(await dl.path())));
  expect(Object.keys(zip).filter((k) => k.startsWith('xl/worksheets/')).length).toBe(5);
  const sheet1 = strFromU8(zip['xl/worksheets/sheet1.xml']);
  expect(sheet1).toContain(A);
  expect(sheet1).toContain(E);
  expect(sheet1).not.toContain(`>${C}<`);
  // A refresh keeps the tab.
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Fast sellers' })).toHaveAttribute('aria-selected', 'true');
});

// ── The evening report: the Excel file to the group, with what was restocked since the last one ──
const reportRows = (stock) => buildRestock({
  variants: [v('RP-BACK', '9', stock.back), v('RP-STILL', '9', 0), v('RP-COV', '9', 0), v('RP-NEW', '9', 0), v('RP-GONE', '9', 0), v('RP-OK', '9', 60)],
  sales: [sale('RP-BACK', { 9: 20 }), sale('RP-STILL', { 9: 30 }), sale('RP-COV', { 9: 15 }), ...(stock.newSold ? [sale('RP-NEW', { 9: stock.newSold })] : []),
    sale('RP-GONE', { 9: stock.goneSold }), sale('RP-OK', { 9: 12 })],
  incoming: stock.covered ? [{ sku: 'RP-COV', size: '9', qty: 40 }] : [],
}).map(jobRow);

test('restocked since the last report: back in stock or covered = restocked; still out = still; sales fell away = not a restock', () => {
  const yesterday = reportRows({ back: 0, covered: false, newSold: 0, goneSold: 14 });
  const memo = reportMemo(yesterday, '2026-12-09');
  expect(memo.jobs.map((j) => j.style).sort()).toEqual(['RP-BACK', 'RP-COV', 'RP-GONE', 'RP-STILL']);   // RP-OK was never a job
  const today = reportRows({ back: 50, covered: true, newSold: 25, goneSold: 3 });
  const since = restockedSince(today, memo);
  expect(since.map((x) => [x.style, x.result])).toEqual([['RP-BACK', 'restocked'], ['RP-COV', 'restocked'], ['RP-STILL', 'still'], ['RP-GONE', 'gone']]);
  expect(since[0]).toMatchObject({ was: 'Sold out', was_stock: 0, now: 'In stock', stock: 50 });
  expect(since[1]).toMatchObject({ now: 'Sold out (covered)', stock: 0, cover: 40 });
  expect(since[3]).toMatchObject({ now: 'No longer a fast seller', stock: null });
  expect(restockedSince(today, null)).toEqual([]);
  // A size with no quantity on Shopify now: whether it was restocked is NOT known — never counted as restocked.
  const unk = today.map((r) => (r.style === 'RP-BACK' ? { ...r, state: 'unknown' } : r));
  expect(restockedSince(unk, memo).find((x) => x.style === 'RP-BACK')).toMatchObject({ result: 'unknown', now: 'Stock unknown', stock: null });
  expect(reportCaption(unk, { snapshot: { ...RESTOCK_DEFAULTS }, day: '2026-12-10', previous: memo })).toContain('Since the 2026-12-09 report: 1 restocked · 1 still waiting · 1 new');
  // A damaged memo is read as far as it can be trusted, or not at all — it never throws.
  expect(cleanMemo({ day: '2026-12-09', jobs: [null, 'x', { style: 'AA-1' }], before: { day: 'x', jobs: 'zz' } })).toEqual({ day: '2026-12-09', jobs: [{ style: 'AA-1', key: 'AA1' }], sentAt: null, before: null });
  for (const bad of [null, 'x', { day: '2026-12-09' }, { day: 'soon', jobs: [] }, { jobs: [] }]) expect(cleanMemo(bad)).toBeNull();                                  // the first report ever has nothing to compare with

  const lines = reportCaption(today, { snapshot: { ...RESTOCK_DEFAULTS }, day: '2026-12-10', updated: '12/10, 9:00 PM EST', previous: memo, url: 'https://x.test/restock' });
  expect(lines[0]).toEqual({ b: '📊 Fast sellers report — 2026-12-10' });
  expect(lines).toContain('5 fast sellers (sold 10+ pairs in 30 days)');
  expect(lines).toContain('Need restock: 2 — 2 sold out · 0 running low · 0 with sizes out');
  expect(lines).toContain('Since the 2026-12-09 report: 2 restocked · 1 still waiting · 1 new');
  expect(lines).toContain('Stock checked 12/10, 9:00 PM EST');
  expect(tgLength(lines)).toBeLessThan(1024);                                      // a caption holds 1,024
  expect(reportCaption(today, { snapshot: { ...RESTOCK_DEFAULTS }, day: '2026-12-10' }).some((l) => /Since the/.test(String(l)))).toBe(false);

  const sheets = fastSellerSheets(today, { snapshot: { ...RESTOCK_DEFAULTS }, previous: memo });
  expect(sheets.map((x) => x.sheetName)).toEqual(['Fast sellers', 'Need to restock', 'Buy list by size', 'Restocked since last report', 'Status guide', 'About']);
  const rs = sheets[3];
  expect(rs.rows.map((r) => [r[0], r[2]])).toEqual([['RP-BACK', 'Restocked'], ['RP-COV', 'Restocked'], ['RP-STILL', 'Still needs restock'], ['RP-GONE', 'No longer a fast seller']]);
  expect(rs.rows.map((r) => rs.columns[2].tone(r))).toEqual(['good', 'good', 'warn', 'muted']);
  expect(fastSellerSheets(today, { snapshot: { ...RESTOCK_DEFAULTS } }).map((x) => x.sheetName)).toEqual(['Fast sellers', 'Need to restock', 'Buy list by size', 'Status guide', 'About']);
  expect(() => buildXlsxBook(sheets)).not.toThrow();
});

test('the evening report: once per EST day from 11 PM, only with a chat; a refused send is tried again, a timeout is not; the next day compares with this one', async () => {
  const state = { day: '', last: null, sent: [], chat: '-100123', fail: null, rows: reportRows({ back: 0, covered: false, newSold: 0, goneSold: 14 }) };
  const io = {
    view: async () => ({ rows: state.rows.map((r) => ({ ...r, codes: r.codes.join('/') })), counts: { at: '2026-12-10T01:55:00Z' }, snapshot: { ...RESTOCK_DEFAULTS, at: '2026-12-10T01:55:00Z', gen: 'g' } }),
    chat: async () => state.chat,
    sendFile: async (chat, f) => { if (state.fail) throw state.fail; state.sent.push({ chat, ...f }); },
    last: async () => state.last, remember: async (m) => { state.last = m; },
    claimDay: async (day) => (state.day >= day ? null : (() => { const prev = state.day; state.day = day; return { prev }; })()),
    releaseDay: async (day, claim) => { if (state.day === day) state.day = claim.prev; },
  };
  const at = (iso) => new Date(iso);
  // 10:59 PM EST: not yet. 11:00 PM EST (04:00 UTC): sent, once.
  expect(await restockReportPass({ now: at('2026-12-10T03:59:00Z'), io })).toMatchObject({ sent: false, why: 'before the hour' });
  state.chat = '';
  expect(await restockReportPass({ now: at('2026-12-10T04:00:00Z'), io })).toMatchObject({ sent: false, why: 'no chat' });
  expect(state.day).toBe('');                                                       // no chat takes no day: saving one later the same evening still sends
  state.chat = '-100123';
  // Telegram refuses (a status = it answered no): the day is given back and the next tick sends.
  state.fail = Object.assign(new Error('Forbidden'), { status: 403 });
  expect(await restockReportPass({ now: at('2026-12-10T04:00:00Z'), io })).toMatchObject({ sent: false });
  expect(state.day).toBe('');
  state.fail = null;
  expect(await restockReportPass({ now: at('2026-12-10T04:30:00Z'), io })).toMatchObject({ sent: true, shoes: 5, jobs: 4 });
  expect(state.sent).toHaveLength(1);
  expect(state.sent[0]).toMatchObject({ chat: '-100123', filename: 'Fast-sellers-2026-12-09.xlsx' });   // the EST day, not UTC's
  expect(state.sent[0].lines[0]).toEqual({ b: '📊 Fast sellers report — 2026-12-09' });
  expect(state.sent[0].lines.some((l) => /Since the/.test(String(l)))).toBe(false); // the first report has no earlier one
  expect(Object.keys(unzipSync(state.sent[0].content)).filter((k) => k.startsWith('xl/worksheets/'))).toHaveLength(6);   // with Alerted today and the Status guide; no earlier report to compare
  expect(state.last).toMatchObject({ day: '2026-12-09' });
  expect(await restockReportPass({ now: at('2026-12-10T04:45:00Z'), io })).toMatchObject({ sent: false, why: 'already sent today' });
  expect(state.sent).toHaveLength(1);
  // "Send the Excel report now" the same evening: sent, and it changes nothing that the next evening reads.
  expect(await sendRestockReportNow({ io })).toMatchObject({ ok: true, shoes: 5 });
  expect(state.sent).toHaveLength(2);
  expect(state.last.day).toBe('2026-12-09');

  // The next evening: stock came back on one, pairs are on the way for another.
  state.rows = reportRows({ back: 50, covered: true, newSold: 25, goneSold: 3 });
  // A timeout may have arrived: the day stays taken — never two files in one evening.
  state.fail = new Error('timed out');
  expect(await restockReportPass({ now: at('2026-12-11T04:00:00Z'), io })).toMatchObject({ sent: false });
  expect(state.day).toBe('2026-12-10');
  state.day = '2026-12-09'; state.fail = null;
  expect(await restockReportPass({ now: at('2026-12-11T04:00:00Z'), io })).toMatchObject({ sent: true });
  const second = state.sent[2];
  expect(second.lines).toContain('Since the 2026-12-09 report: 2 restocked · 1 still waiting · 1 new');
  const zip = unzipSync(second.content);
  expect(strFromU8(zip['xl/workbook.xml'])).toContain('Restocked since last report');
  expect(state.last).toMatchObject({ day: '2026-12-10', before: { day: '2026-12-09' } });
  // A manual send later that evening still compares with YESTERDAY's report, not with tonight's.
  const again = await buildRestockReport({ now: at('2026-12-11T04:45:00Z'), io });
  expect(again.lines).toContain('Since the 2026-12-09 report: 2 restocked · 1 still waiting · 1 new');
  // A damaged memo does not stop the report: it goes out with nothing to compare against.
  state.last = { day: '2026-12-10', jobs: [null], before: { jobs: 'zz' } }; state.day = '2026-12-10';
  expect(await restockReportPass({ now: at('2026-12-12T04:00:00Z'), io })).toMatchObject({ sent: true });
  expect(state.sent.at(-1).lines).toContain('Since the 2026-12-10 report: 0 restocked · 0 still waiting · 2 new');
  // No fast seller at all: nothing is sent and the day is not used up.
  state.rows = [];
  expect(await restockReportPass({ now: at('2026-12-13T04:00:00Z'), io })).toMatchObject({ sent: false });
  expect(state.day).toBe('2026-12-11');
});

test('POST /api/restock/settings { sendReport }: admins only, and it needs a saved chat', async ({ request }) => {
  expect((await request.post('/api/restock/settings', { headers: WH, data: { sendReport: true } })).status()).toBe(403);
  const [row] = await q(`SELECT value FROM app_settings WHERE key = 'restock_chat_id'`);
  if (!row?.value) {
    const r = await request.post('/api/restock/settings', { headers: ADMIN, data: { sendReport: true } });
    expect(r.status()).toBe(400);
    expect((await r.json()).error).toBe('Save a chat first.');
  }
});

// ── Running low is told at once (2026-12-10), and the night's report lists what was alerted ──
test('alerts: a fast seller that drops under the low line is told at once, once; again only after it had days of stock again', async () => {
  const { db, io } = alertWorld();
  const pass = (now = early) => restockAlertPass({ now, dailyHour: 99, lowAlerts: true, io });
  // LW-1 runs low: posted now (06:00 EST — nobody waits for a morning list). LW-2 only has a size out: not this message.
  db.jobs = [job('LW-1', 'low'), job('LW-2', 'sizes_out', ['9'])];
  expect(await pass()).toMatchObject({ low: 1, sold_out: 0, daily: 0 });
  expect(db.sent).toHaveLength(1);
  expect(db.sent[0].text).toContain('🟠 Running low — restock?');
  expect(db.sent[0].text).toContain('LW-1');
  expect(db.sent[0].text).not.toContain('LW-2');
  // Nothing changed: nothing more is said, pass after pass.
  expect(await pass()).toMatchObject({ low: 0 });
  expect(db.sent).toHaveLength(1);
  // It sells out: that IS news (the sold-out message), and the low one is not repeated.
  db.jobs = [job('LW-1', 'sold_out')];
  expect(await pass()).toMatchObject({ sold_out: 1, low: 0 });
  expect(db.sent[1].text).toContain('🔴 Sold out');
  // A few pairs come back — still low: it was told it is low, no second message.
  db.jobs = [job('LW-1', 'low')];
  expect(await pass()).toMatchObject({ low: 0 });
  // Days of stock again (only a size out), then low again: news again.
  db.jobs = [job('LW-1', 'sizes_out', ['9'])];
  await pass();
  expect(db.rows.get('LW1').low_sent_at).toBeNull();
  db.jobs = [job('LW-1', 'low')];
  expect(await pass()).toMatchObject({ low: 1 });
  // Fully restocked (off the list), then low again: news again too.
  db.jobs = [];
  await pass();
  expect(db.rows.has('LW1')).toBe(false);
  db.jobs = [job('LW-1', 'low'), job('LW-3', 'low')];
  expect(await pass()).toMatchObject({ low: 2 });
  expect(db.sent.at(-1).text).toContain('🟠 2 shoes running low — restock?');
  // Every message sent is kept on record — it outlives the shoe's place on the list (LW-1 was forgotten above).
  expect(db.log.map((l) => `${l.kind}:${l.style}`)).toEqual(['low:LW1', 'sold_out:LW1', 'low:LW1', 'low:LW1', 'low:LW3']);
  // The record failing to write never fails a pass.
  db.logFails = true; db.jobs.push(job('LW-4', 'low'));
  expect(await pass()).toMatchObject({ low: 1 });
  // The morning list is off (hour 99): none was ever sent, whatever the time of day.
  expect(await pass(late)).toMatchObject({ daily: 0 });
  expect(db.sent.every((m) => !m.text.includes('Restock list'))).toBe(true);
});

test('alerts: the shoes ALREADY low when this goes live are recorded quietly; a refused low message is tried again, a timeout is not; no chat, no backlog', async () => {
  const { db, io } = alertWorld();
  const pass = () => restockAlertPass({ now: early, dailyHour: 99, lowAlerts: true, io });
  db.lowSeeded = false;
  db.jobs = [job('LS-1', 'low'), job('LS-2', 'low'), job('LS-3', 'sold_out')];
  db.rows.set('LS3', told('LS3'));
  expect(await pass()).toMatchObject({ low: 0, low_seeded: true });
  expect(db.sent).toHaveLength(0);                                                  // not 2 messages about shoes low for weeks
  expect(db.rows.get('LS1').low_sent_at).toBe('quiet');
  // From then on a NEW low shoe is told.
  db.jobs.push(job('LS-4', 'low'));
  db.sendFails = 1;                                                                 // Telegram answers no
  expect(await pass()).toMatchObject({ low: 0 });
  expect(db.rows.get('LS4').low_sent_at).toBeNull();                                // given back
  expect(await pass()).toMatchObject({ low: 1 });
  expect(db.sent).toHaveLength(1);
  // A timeout after it was handed over: it may have arrived — never sent twice.
  db.jobs.push(job('LS-5', 'low'));
  db.lostAnswers = 1;
  await pass();
  await pass();
  expect(db.sent.filter((m) => m.text.includes('LS-5'))).toHaveLength(1);
  // No chat: recorded, not sent — and saving a chat later does not release it.
  db.chat = '';
  db.jobs.push(job('LS-6', 'low'));
  expect(await pass()).toMatchObject({ low: 0 });
  db.chat = '-100123';
  expect(await pass()).toMatchObject({ low: 0 });
  expect(db.sent.some((m) => m.text.includes('LS-6'))).toBe(false);
  // On record: what reached the group or MAY have (the timeout) — never a refused send, a quiet one, or one with no chat.
  expect(db.log.map((l) => l.style)).toEqual(['LS4', 'LS5']);
  // The very first pass ever (nothing seeded at all) records the low shoes quietly as well.
  const w = alertWorld({ seeded: false });
  w.db.lowSeeded = false;
  w.db.jobs = [job('LS-7', 'low')];
  expect(await restockAlertPass({ now: early, dailyHour: 99, lowAlerts: true, io: w.io })).toMatchObject({ seeded: true });
  expect(w.db.lowSeeded).toBe(true);
  expect(await restockAlertPass({ now: early, dailyHour: 99, lowAlerts: true, io: w.io })).toMatchObject({ low: 0 });
  expect(w.db.sent).toHaveLength(0);
  // Without the switch (every older caller) the pass is what it was: low shoes are not announced.
  const o = alertWorld();
  o.db.jobs = [job('LS-8', 'low')];
  expect(await restockAlertPass({ now: early, io: o.io })).toMatchObject({ low: 0 });
  expect(o.db.sent).toHaveLength(0);
});

test('running low, the real statements: one caller takes a shoe; quiet claims are not "today"; a clean-up acts only on the saved list', async () => {
  const { claimRestockLow, clearRestockLow, listRestockAlerted } = await import('../api/_lib/db.js');
  const k = (n) => `E2ERSLOW${stamp}${n}`;
  try {
    const rows = [{ style: k(1), state: 'low' }, { style: k(2), state: 'low' }];
    const both = await Promise.all([claimRestockLow(rows), claimRestockLow(rows), claimRestockLow(rows)]);
    expect(both.flat().sort()).toEqual([k(1), k(2)]);                               // each shoe taken exactly once
    expect(await claimRestockLow(rows)).toEqual([]);
    expect(await claimRestockLow([{ style: k(3), state: 'low' }], { quiet: true })).toEqual([k(3)]);
    const told = (await listRestockAlerted()).filter((r) => r.style.startsWith(`E2ERSLOW${stamp}`));
    expect(new Date(told.find((r) => r.style === k(3)).low_sent_at).getUTCFullYear()).toBe(2000);
    expect(Date.now() - new Date(told.find((r) => r.style === k(1)).low_sent_at).getTime()).toBeLessThan(60_000);
    // A clean-up read from a list that is no longer the saved one does nothing; a refusal's own give-back does.
    await clearRestockLow([k(1)], `not-the-saved-list-${stamp}`);
    expect(await claimRestockLow([{ style: k(1), state: 'low' }])).toEqual([]);
    await clearRestockLow([k(1)]);
    expect(await claimRestockLow([{ style: k(1), state: 'low' }])).toEqual([k(1)]);
    // A sold-out claim on the same shoe does not touch its low record, and the other way round.
    const { claimRestockSoldOut } = await import('../api/_lib/db.js');
    expect(await claimRestockSoldOut([{ style: k(1), state: 'sold_out' }])).toEqual([k(1)]);
    expect((await listRestockAlerted()).find((r) => r.style === k(1))).toMatchObject({ state: 'sold_out' });
    expect((await listRestockAlerted()).find((r) => r.style === k(1)).low_sent_at).not.toBeNull();
  } finally {
    await pool.query(`DELETE FROM restock_alerted WHERE style LIKE $1`, [`E2ERSLOW${stamp}%`]);
  }
});

test('the night report lists what was alerted since the last one, as each shoe stands now — restocked or not; the morning list is off unless asked for', async () => {
  const rows = reportRows({ back: 4, covered: false, newSold: 25, goneSold: 14 }).map((r) => (r.style === 'RP-BACK' ? { ...r, state: 'low', days_left: 6 } : r.style === 'RP-OK' ? r : r));
  const day = '2026-12-10';
  const events = [
    { style: 'RPNEW', kind: 'low', name: 'Shoe RP-NEW', code: 'RP-NEW', sent_at: `${day}T14:00:00Z` },       // low in the morning…
    { style: 'RPBACK', kind: 'low', name: 'Shoe RP-BACK', code: 'RP-BACK', sent_at: `${day}T17:00:00Z` },
    { style: 'RPNEW', kind: 'sold_out', name: 'Shoe RP-NEW', code: 'RP-NEW', sent_at: `${day}T20:00:00Z` },  // …sold out by the afternoon
    { style: 'RPOK', kind: 'sold_out', name: 'Shoe RP-OK', code: 'RP-OK', sent_at: `${day}T21:00:00Z` },     // alerted, then restocked the same day
    { style: 'RPLEFT', kind: 'sold_out', name: 'Old name', code: 'RP-LEFT', sent_at: `${day}T22:00:00Z` },   // alerted, and not a fast seller any more
    { style: 'RPX', kind: 'something', sent_at: `${day}T22:30:00Z` },
  ];
  const a = alertedToday(rows, events, { clock: (ts) => String(ts).slice(11, 16) });
  expect(a.map((x) => [x.time, x.kind, x.style])).toEqual([['14:00', 'low', 'RP-NEW'], ['17:00', 'low', 'RP-BACK'], ['20:00', 'sold_out', 'RP-NEW'], ['21:00', 'sold_out', 'RP-OK'], ['22:00', 'sold_out', 'RP-LEFT']]);
  expect(a[1]).toMatchObject({ stock: 4, now: 'Running low' });
  expect(a[3]).toMatchObject({ stock: 60, now: 'In stock', suggest: null });        // restocked since the alert: still listed, and it says so
  expect(a[4]).toMatchObject({ name: 'Old name', now: 'No longer a fast seller', stock: null, suggest: null });
  const sheets = fastSellerSheets(rows, { snapshot: { ...RESTOCK_DEFAULTS }, alerted: a });
  expect(sheets.map((x) => x.sheetName)).toEqual(['Fast sellers', 'Need to restock', 'Buy list by size', 'Alerted today', 'Status guide', 'About']);
  const sh = sheets[3];
  expect(sh.rows.map((r) => [r[0], r[1], r[2]])).toEqual([['14:00', 'Running low', 'RP-NEW'], ['17:00', 'Running low', 'RP-BACK'], ['20:00', 'Sold out', 'RP-NEW'], ['21:00', 'Sold out', 'RP-OK'], ['22:00', 'Sold out', 'RP-LEFT']]);
  expect(sh.rows.map((r) => sh.columns[1].tone(r))).toEqual(['warn', 'warn', 'bad', 'bad', 'bad']);
  expect(() => buildXlsxBook(sheets)).not.toThrow();
  // A day with no alert still has the sheet (empty), so "nothing was alerted" is a statement, not a gap.
  expect(fastSellerSheets(rows, { snapshot: { ...RESTOCK_DEFAULTS }, alerted: [] })[3]).toMatchObject({ sheetName: 'Alerted today', rows: [] });
  expect(reportCaption(rows, { snapshot: { ...RESTOCK_DEFAULTS }, day, alerted: a })).toContain('Alerted today: 3 sold out · 2 running low');
  expect(tgLength(lowMessage(rows.filter((r) => r.state === 'low'), { windowDays: 30, url: 'https://x.test/restock' }))).toBeLessThan(TG_LIMIT);

  // Through the report builder: it asks for this EST day AND anything since the last night report.
  const asked = [];
  const io = {
    view: async () => ({ rows: rows.map((r) => ({ ...r, codes: r.codes.join('/') })), counts: { at: `${day}T03:55:00Z` }, snapshot: { ...RESTOCK_DEFAULTS, at: `${day}T03:55:00Z`, gen: 'g' } }),
    last: async () => ({ day: '2026-12-09', jobs: [], sentAt: '2026-12-10T04:00:12Z' }),
    events: async (d, after) => { asked.push([d, after]); return [events[1]]; },
  };
  const r = await buildRestockReport({ now: new Date('2026-12-11T04:00:00Z'), io });   // 11 PM EST on the 10th
  expect(asked).toEqual([['2026-12-10', '2026-12-10T04:00:12Z']]);
  expect(r.lines).toContain('Alerted today: 0 sold out · 1 running low');
  expect(strFromU8(unzipSync(r.file.content)['xl/workbook.xml'])).toContain('Alerted today');
  expect(r.memo.before).toMatchObject({ day: '2026-12-09', sentAt: '2026-12-10T04:00:12Z' });
  // An unreadable record does not stop the report: it goes out without that sheet.
  const broken = await buildRestockReport({ now: new Date('2026-12-11T04:00:00Z'), io: { ...io, events: async () => { throw new Error('db down'); } } });
  expect(broken.error).toBeUndefined();
  expect(strFromU8(unzipSync(broken.file.content)['xl/workbook.xml'])).not.toContain('Alerted today');

  // The real record: kept by EST day, and from the last report when that reaches further back.
  const { logRestockAlerts, listRestockAlertEvents } = await import('../api/_lib/db.js');
  const key = `E2ERSEV${stamp}`;
  try {
    await logRestockAlerts('low', [{ key, name: 'Shoe ev', style: `E2ERSEV-${stamp}` }]);
    await pool.query(`INSERT INTO restock_alert_events (style, kind, name, code, sent_at) VALUES ($1, 'sold_out', 'late', 'x', now() - interval '26 hours'), ($1, 'sold_out', 'old', 'x', now() - interval '5 days')`, [key]);
    const mine = (list) => list.filter((e) => e.style === key).map((e) => e.name);
    expect(mine(await listRestockAlertEvents(estDateOf(new Date())))).toEqual(['Shoe ev']);
    expect(mine(await listRestockAlertEvents(estDateOf(new Date()), new Date(Date.now() - 30 * 3600_000).toISOString()))).toEqual(['late', 'Shoe ev']);
    expect((await listRestockAlertEvents(estDateOf(new Date()))).find((e) => e.style === key)).toMatchObject({ kind: 'low', code: `E2ERSEV-${stamp}` });
  } finally {
    await pool.query(`DELETE FROM restock_alert_events WHERE style = $1`, [key]);
  }

  expect(dailyListOn({})).toBe(false);
  expect(dailyListOn({ RESTOCK_DAILY_LIST: 'on' })).toBe(true);
  expect(dailyListOn({ RESTOCK_DAILY_LIST: 'off' })).toBe(false);
});

// ── The group's pinned intro ──
test('the pinned intro: what the group is for, with the numbers in force; sent even when the pin is refused, and it says why', async () => {
  const lines = introMessage({ settings: { minSold: 15, windowDays: 14, lowDays: 5 }, reportHour: 23, everyMin: 30, url: 'https://x.test/restock' });
  const body = text(lines);
  expect(lines[0]).toEqual({ b: '📌 Restock alerts: what this group is for' });
  expect(body).toContain('🔴 Sold out, right away: when a fast seller sells its last pair.');
  expect(body).toContain('🟠 Running low, right away: when a fast seller drops under 5 days of stock.');
  expect(body).toContain('📊 Every night, 11:00 PM EST: the Fast sellers Excel report');
  expect(body).toContain('• Fast seller = sold 15 or more pairs in the last 14 days, all sales channels.');
  expect(body).toContain('• Running low = under 5 days of stock left at that pace.');
  expect(body).toContain('checked every 30 minutes');
  expect(body).toContain('https://x.test/restock');
  expect(body).not.toContain('Every morning');                                     // the morning list is off…
  expect(text(introMessage({ morningHour: 9 }))).toContain('📦 Every morning, 9:00 AM EST: ');   // …and named only when it is on
  expect(text(introMessage({ reportHour: 0 }))).toContain('Every night, 12:00 AM EST');
  expect(text(introMessage({ reportHour: 12 }))).toContain('Every night, 12:00 PM EST');
  expect(tgLength(lines)).toBeLessThan(TG_LIMIT);

  const sent = [];
  const io = (answer) => ({ settings: async () => ({ minSold: 15, windowDays: 14, lowDays: 5 }), send: async (chat, l) => { sent.push({ chat, text: text(l) }); return answer; } });
  expect(await sendRestockIntro('-100123', { io: io({ messageId: 7, pinned: true }) })).toEqual({ ok: true, sent: true, pinned: true, note: null });
  expect(sent[0]).toMatchObject({ chat: '-100123' });
  expect(sent[0].text).toContain('sold 15 or more pairs in the last 14 days');      // the saved settings, not the starting numbers
  // Posted, not pinned: the bot is not an admin of the group. Said in words an admin can act on.
  const noPin = await sendRestockIntro('-100123', { io: io({ messageId: 8, pinned: false, pinError: 'pinChatMessage: Bad Request: not enough rights to manage pinned messages in the chat' }) });
  expect(noPin).toMatchObject({ ok: true, sent: true, pinned: false });
  expect(noPin.note).toContain('make the bot an admin of the group with the “Pin messages” permission');
  expect(pinProblem('pinChatMessage: Bad Request: CHAT_ADMIN_REQUIRED')).toContain('make the bot an admin');
  expect(pinProblem('pinChatMessage: HTTP 500')).toBe('The message was sent, but it could not be pinned (pinChatMessage: HTTP 500).');
  expect(await sendRestockIntro('', { io: io({}) })).toEqual({ error: 'Save a chat first.' });
  expect(sent).toHaveLength(2);
  // A send that Telegram refuses is the caller's to report: it throws.
  await expect(sendRestockIntro('-100123', { io: { settings: async () => RESTOCK_DEFAULTS, send: async () => { throw new Error('sendMessage: Bad Request: chat not found'); } } })).rejects.toThrow('chat not found');
});

test('POST /api/restock/settings { intro }: admins only, and it needs a saved chat', async ({ request }) => {
  expect((await request.post('/api/restock/settings', { headers: WH, data: { intro: true } })).status()).toBe(403);
  const [row] = await q(`SELECT value FROM app_settings WHERE key = 'restock_chat_id'`);
  if (!row?.value) {
    const r = await request.post('/api/restock/settings', { headers: ADMIN, data: { intro: true } });
    expect(r.status()).toBe(400);
    expect((await r.json()).error).toBe('Save a chat first.');
  }
});
