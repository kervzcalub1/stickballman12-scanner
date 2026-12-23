// Stadium Goods daily check — the rules, with no browser and no database (docs/context/sg-daily.md).
//   npx playwright test -c playwright.pure.config.js e2e/sg-daily-pure.spec.js
import { test, expect } from '@playwright/test';
import { sizeKey, shoeKey, lowestAfter, sgVerdict, sgDailyRows, sgDailySheets, sgDailySummary, verdictLabel, estInput, estInstant, defaultFrom, totalCounts } from '../src/lib/sgDaily.js';
import { sendSgDaily, buildSgDaily, OVERLAP_MS } from '../api/_lib/sg-daily.js';
import { buildXlsxBook } from '../src/lib/xlsx.js';

const T = '2026-12-22T07:49:00Z';                       // Dec 22, 2:49 AM EST
const sg = (name, more = {}) => ({ platform: 'sg', name, numbers: ['CK5192995469'], slip_numbers: [], ordered_at: T, cancelled_at: null, lines: [{ style: 'VN000E8VIZQ', size: '10.5', name: 'Vans LX Old Skool 36' }], ...more });
const other = (platform, name, at, more = {}) => ({ platform, name, numbers: [], ordered_at: at, cancelled_at: null, lines: [{ style: 'VN000E8VIZQ', size: '10.5' }], ...more });
const K = shoeKey('VN000E8VIZQ', '10.5');

test('a size is matched however it is written, and a style code with or without its dash', () => {
  expect(sizeKey(' us 10.5 ')).toBe('10.5'); expect(sizeKey('8.5w')).toBe('8.5W'); expect(sizeKey('10.0')).toBe('10'); expect(sizeKey('10.5')).toBe('10.5');
  expect(shoeKey('IF4396-103', '9')).toBe(shoeKey('if4396 103', 'US 9'));
});

test('EST wall-clock values and instants convert both ways, winter and summer', () => {
  expect(estInstant('2026-12-23T15:00')).toBe('2026-12-23T20:00:00.000Z');       // EST = UTC−5
  expect(estInstant('2026-07-01T15:00')).toBe('2026-07-01T19:00:00.000Z');       // EDT = UTC−4
  expect(estInput('2026-12-23T20:00:00Z')).toBe('2026-12-23T15:00');
  expect(estInput('2026-12-24T03:30:00Z')).toBe('2026-12-23T22:30');             // still the 23rd in EST
  for (const bad of ['', '2026-12-23', 'x', '2026-12-23T25:00', null]) expect(estInstant(bad)).toBeNull();
  // With no earlier file, the first one starts at 3:00 PM EST the day before — also just after midnight UTC.
  expect(defaultFrom(new Date('2026-12-24T02:00:00Z'))).toBe('2026-12-22T20:00:00.000Z');   // 9 PM EST on the 23rd → the 22nd, 3 PM
  expect(defaultFrom(new Date('2026-12-24T13:00:00Z'))).toBe('2026-12-23T20:00:00.000Z');
});

test('"right after the order" is the lowest count from one minute before to thirty minutes after', () => {
  const log = [{ at: '2026-12-22T07:40:00Z', available: 3 }, { at: '2026-12-22T07:48:30Z', available: 0 }, { at: '2026-12-22T07:50:00Z', available: -1 }, { at: '2026-12-22T07:55:00Z', available: 2 }, { at: '2026-12-22T08:30:00Z', available: -9 }];
  expect(lowestAfter(log, T)).toBe(-1);                 // II put 2 back five minutes later: the −1 still counts; the −9 is too late
  expect(lowestAfter([{ at: '2026-12-22T07:40:00Z', available: -4 }], T)).toBeNull();
  expect(lowestAfter([], T)).toBeNull(); expect(lowestAfter(undefined, T)).toBeNull(); expect(lowestAfter(log, 'x')).toBeNull();
});

test('the verdict: below zero is a hold; zero with rivals and no proof is a check; rivals with a pair shown is shared', () => {
  expect(sgVerdict({ after: -1, now: 3, onShopify: true, othersBefore: 15, othersAll: 15 }).verdict).toBe('hold');
  expect(sgVerdict({ after: null, now: -1, onShopify: true, othersBefore: 0, othersAll: 0 }).verdict).toBe('hold');
  expect(sgVerdict({ after: 0, now: -1, onShopify: true, othersBefore: 0, othersAll: 0 }).verdict).toBe('ok');     // its own count says it had a pair
  expect(sgVerdict({ after: null, now: 0, onShopify: true, othersBefore: 2, othersAll: 2 }).verdict).toBe('check');
  expect(sgVerdict({ after: null, now: null, onShopify: false, othersBefore: 1, othersAll: 1 }).verdict).toBe('check');
  // Shopify showed 0 right after it: this order took the last pair. That is not a hold and not a check.
  expect(sgVerdict({ after: 0, now: 0, onShopify: true, othersBefore: 14, othersAll: 14 }).verdict).toBe('shared');
  // Rivals only AFTER this order, size at zero: this one had its pair.
  expect(sgVerdict({ after: null, now: 0, onShopify: true, othersBefore: 0, othersAll: 3 }).verdict).toBe('shared');
  expect(sgVerdict({ after: null, now: 4, onShopify: true, othersBefore: 2, othersAll: 2 }).verdict).toBe('shared');
  expect(sgVerdict({ after: null, now: 0, onShopify: true, othersBefore: 0, othersAll: 0 }).verdict).toBe('ok');
  for (const v of [{ after: -1, now: 1, onShopify: true, othersBefore: 1, othersAll: 1 }, { after: null, now: 0, onShopify: true, othersBefore: 1, othersAll: 1 }, { after: null, now: 2, onShopify: true, othersBefore: 0, othersAll: 0 }]) {
    expect(sgVerdict(v).why).toMatch(/^[A-Z].*\.$/);    // a complete sentence
  }
});

test('the Vans case: 15 pairs sold on GOAT and StockX, then a late Stadium Goods order', () => {
  const others = [...Array.from({ length: 14 }, (_, i) => other('alias', `#4060${i}`, `2026-12-${18 + (i % 3)}T15:00:00Z`)), other('stockx', '06-V77UTYBE15', '2026-12-21T19:02:00Z'),
    other('alias', '#49999', '2026-12-21T12:00:00Z', { cancelled_at: '2026-12-21T13:00:00Z' }),                       // cancelled: not counted
    other('alias', '#48888', '2026-12-01T12:00:00Z'),                                                                   // older than the look-back
    other('alias', '#47777', '2026-12-21T12:00:00Z', { lines: [{ style: 'VN000E8VIZQ', size: '11' }] })];              // another size
  const out = sgDailyRows({
    sgOrders: [sg('#40774'), sg('#39977', { numbers: ['SH1'], lines: [{ style: 'VN000E8VIZQ', size: '11', name: 'Vans' }], ordered_at: '2026-12-20T10:00:00Z' }), sg('#40001', { cancelled_at: T })],
    others, stock: new Map([[K, { qty: -1, sku: '10135312' }], [shoeKey('VN000E8VIZQ', '11'), { qty: 4, sku: '10135313' }]]),
    log: new Map([['10135312', [{ at: '2026-12-22T07:49:20Z', available: -1 }]]]), ours: new Map([[K, 14]]),
  });
  expect(out.counts).toEqual({ all: 3, hold: 1, check: 0, shared: 1, ok: 0, cancelled: 1 });
  const hold = out.rows[0];                                // holds come first
  expect(hold).toMatchObject({ order: '#40774', number: 'CK5192995469', verdict: 'hold', after: -1, now: -1, ours: 14, others: 15, othersBefore: 15, othersText: '14 GOAT, 1 StockX' });
  expect(verdictLabel(hold)).toBe('Hold. Do not pack.');
  // Size 11: one GOAT order, a day AFTER the Stadium Goods one, and Shopify still shows 4 — shared, with nothing before it.
  expect(out.rows.find((r) => r.order === '#39977')).toMatchObject({ verdict: 'shared', others: 1, othersBefore: 0, now: 4 });
  expect(verdictLabel(out.rows.find((r) => r.order === '#40001'))).toBe('Cancelled on Shopify. Do not pack.');
  expect(out.matches.filter((m) => m.sgOrder === '#40774')).toHaveLength(15);
  expect(out.matches.filter((m) => m.sgOrder === '#40774').every((m) => m.before)).toBe(true);
  expect(out.matches.find((m) => m.sgOrder === '#39977').before).toBe(false);
  expect(sgDailySummary(out.counts)).toBe('3 Stadium Goods orders: 1 to HOLD (do not pack), 1 shared with other platforms, 1 cancelled.');
  expect(sgDailySummary({ all: 0 })).toBe('No Stadium Goods order came in during this time.');
});

test('the workbook: four sheets, the checklist first, and it builds', () => {
  const data = sgDailyRows({ sgOrders: [sg('#40774')], others: [other('alias', '#40600', '2026-12-21T15:00:00Z')], stock: new Map([[K, { qty: -1, sku: 's' }]]) });
  const sheets = sgDailySheets(data, { from: '2026-12-21T20:00:00Z', to: '2026-12-22T12:00:00Z', made: '2026-12-22T12:00:00Z', logSince: null });
  expect(sheets.map((s) => s.sheetName)).toEqual(['Stadium Goods orders', 'Other platform orders', 'What each verdict means', 'About']);
  expect(sheets[0].columns.map((c) => c.label)).toEqual(['Verdict', 'Stadium Goods order', 'Slip number', 'Shoe', 'Style code', 'Size', 'Arrived on Shopify', 'Same shoe and size on other platforms', 'Shopify right after the order', 'Shopify now', 'Pairs on our records', 'Why']);
  expect(sheets[0].rows[0].slice(0, 2)).toEqual(['Hold. Do not pack.', '#40774 (CK5192995469)']);
  expect(sheets[0].rows[0][6]).toBe('12/22, 2:49 AM EST');
  expect(sheets[1].rows[0].slice(4, 6)).toEqual(['GOAT', '#40600']);
  for (const r of [...sheets[2].rows.flat(), ...sheets[3].rows.map((x) => x[1])]) expect(String(r)).toMatch(/[.:]$|^\d/);   // sentences, or a time
  const file = buildXlsxBook(sheets);
  expect(file.length ?? file.byteLength).toBeGreaterThan(2000);
});

test('each order gets its OWN count: the order that took the last pair is not held for the next one’s minus one', () => {
  const A = sg('#A', { ordered_at: '2026-12-22T07:49:00Z' }); const B = sg('#B', { ordered_at: '2026-12-22T07:55:00Z', numbers: ['CK2'] });
  const log = new Map([['s', [{ at: '2026-12-22T07:49:10Z', available: 0 }, { at: '2026-12-22T07:55:10Z', available: -1 }]]]);
  const out = sgDailyRows({ sgOrders: [A, B], others: [A, B], stock: new Map([[K, { qty: -1, skus: ['s'] }]]), log });
  const row = (n) => out.rows.find((r) => r.order === n);
  expect(row('#A')).toMatchObject({ verdict: 'ok', after: 0 });   // its time ends where #B begins; the size being at −1 NOW is #B's doing
  expect(row('#B')).toMatchObject({ verdict: 'hold', after: -1 });
  // With no count recorded at all, "below zero now" is all there is: both are held.
  const blind = sgDailyRows({ sgOrders: [A, B], others: [A, B], stock: new Map([[K, { qty: -1, skus: ['s'] }]]), log: new Map() });
  expect(blind.rows.map((r) => r.verdict)).toEqual(['hold', 'hold']);
  expect(lowestAfter(log.get('s'), A.ordered_at, new Date(B.ordered_at).getTime() - 1)).toBe(0);
});

test('two orders for one size within the same minute and a count below zero: a count cannot say which, so both are checked by hand', () => {
  const A = sg('#A', { ordered_at: '2026-12-22T07:49:00Z' }); const G = other('alias', '#G', '2026-12-22T07:49:30Z');
  const out = sgDailyRows({ sgOrders: [A], others: [A, G], stock: new Map([[K, { qty: 0, skus: ['s'] }]]), log: new Map([['s', [{ at: '2026-12-22T07:49:40Z', available: -1 }]]]) });
  expect(out.rows[0]).toMatchObject({ verdict: 'check', after: -1 });
  expect(out.rows[0].why).toContain('another order for this size arrived within the same minute');
});

test('pairs are counted, not lines; and one shoe with no pair holds the whole order', () => {
  const two = sg('#T', { lines: [{ style: 'VN000E8VIZQ', size: '10.5', name: 'Vans', qty: 2 }, { style: 'DD1391-100', size: '9', name: 'Dunk' }] });
  const rival = other('alias', '#G', '2026-12-21T12:00:00Z', { lines: [{ style: 'VN000E8VIZQ', size: '10.5', qty: 3 }] });
  const out = sgDailyRows({ sgOrders: [two], others: [two, rival], stock: new Map([[K, { qty: 5, skus: ['s'] }], [shoeKey('DD1391-100', '9'), { qty: 4, skus: ['d'] }]]), log: new Map([['s', [{ at: '2026-12-22T07:49:05Z', available: -1 }]]]) });
  const vans = out.rows.find((r) => r.style === 'VN000E8VIZQ'); const dunk = out.rows.find((r) => r.style === 'DD1391-100');
  expect(vans).toMatchObject({ verdict: 'hold', qty: 2, others: 3, othersText: '3 GOAT' });
  expect(vans.why).toContain('This order is for 2 pairs of this size.');
  expect(dunk.verdict).toBe('hold');
  expect(dunk.why).toMatch(/^Another shoe on this order has no pair, so the whole order is on hold\./);
  expect(out.counts.hold).toBe(2);
  expect(sgDailySheets(out, { from: T, to: T, made: T })[0].rows.find((r) => r[4] === 'VN000E8VIZQ')[5]).toBe('10.5 (2 pairs)');
});

test('a size’s count is the sum of every location’s latest count', () => {
  expect(totalCounts([{ at: 'a', available: 3, location_id: 1 }, { at: 'b', available: 2, location_id: 2 }, { at: 'c', available: -1, location_id: 1 }, { at: 'd', available: 0, location_id: 2 }]))
    .toEqual([{ at: 'a', available: 3 }, { at: 'b', available: 5 }, { at: 'c', available: 1 }, { at: 'd', available: -1 }]);
  expect(totalCounts([{ at: 'a', available: 1, location_id: null }, { at: 'b', available: -1, location_id: null }]).map((x) => x.available)).toEqual([1, -1]);
});

test('the daily file reads a little before where the last one ended, and never lists an order twice or loses a late one', async () => {
  const now = new Date('2026-12-23T12:00:00Z');
  const last = { to: '2026-12-22T12:00:00Z', seen: [{ name: '#OLD', at: '2026-12-22T11:30:00Z' }] };
  const reads = []; let remembered = null; let sentTo = null;
  const io = {
    settings: async () => ({ on: true, chatId: '-100123456', hour: 7 }), last: async () => last,
    read: async (q) => { reads.push(q); return { sg: [sg('#OLD', { ordered_at: '2026-12-22T11:30:00Z' }), sg('#LATE', { ordered_at: '2026-12-22T11:58:00Z' }), sg('#NEW', { ordered_at: '2026-12-23T11:00:00Z' })], others: [], stock: [], log: [], ours: [], logSince: null }; },
    send: async (chat, doc) => { sentTo = [chat, doc.filename, doc.lines[1]]; }, remember: async (v) => { remembered = v; },
  };
  const r = await sendSgDaily({ now, io });
  expect(new Date(reads[0].from).getTime()).toBe(new Date(last.to).getTime() - OVERLAP_MS);     // reads again from two hours before
  expect(r).toMatchObject({ sent: true, counts: { all: 2 } });                                      // #LATE (heard of after the last file) and #NEW; #OLD was listed already
  expect(sentTo).toEqual(['-100123456', 'Stadium-Goods-check-2026-12-23-0700-EST.xlsx', 'Orders that came in from 12/22, 7:00 AM EST to 12/23, 7:00 AM EST.']);
  expect(remembered).toMatchObject({ from: last.to, to: now.toISOString() });
  expect(remembered.seen.map((x) => x.name)).toEqual(['#NEW']);                                     // only what the next file could read again
  // No chat saved: nothing is read, built or sent.
  expect(await sendSgDaily({ now, io: { ...io, settings: async () => ({ on: false, chatId: '', hour: 7 }), read: async () => { throw new Error('must not read'); } } })).toMatchObject({ sent: false });
});

test('two live listings of one size are one stock: one listing at zero does not hold an order while the other has a pair', async () => {
  const A = sg('#A', { ordered_at: '2026-12-22T07:49:00Z' });
  const read = (log) => async () => ({ sg: [A], others: [A], ours: [], logSince: '2026-12-01T00:00:00Z',
    stock: [{ style: 'VN000E8VIZQ', size: '10.5', sku: 'one', qty: 0, status: 'ACTIVE' }, { style: 'VN000E8VIZQ', size: '10.5', sku: 'two', qty: 1, status: 'ACTIVE' }, { style: 'VN000E8VIZQ', size: '10.5', sku: 'old', qty: -5, status: 'ARCHIVED' }],
    log });
  // Before the order each listing held a pair; the order took the pair of listing "one".
  const seen = [{ sku: 'one', location_id: 'L', available: 1, at: '2026-12-21T07:00:00Z' }, { sku: 'two', location_id: 'L', available: 1, at: '2026-12-21T07:00:01Z' }, { sku: 'one', location_id: 'L', available: 0, at: '2026-12-22T07:49:05Z' }];
  const ok = await buildSgDaily({ from: '2026-12-21T20:00:00Z', to: '2026-12-22T12:00:00Z', io: { read: read(seen) } });
  expect(ok.rows[0]).toMatchObject({ verdict: 'ok', after: 1, now: 1 });          // the size went 2 → 1; the archived listing is not counted
  // Both listings emptied and one went below zero: the size is at −1.
  const short = await buildSgDaily({ from: '2026-12-21T20:00:00Z', to: '2026-12-22T12:00:00Z', io: { read: read([...seen, { sku: 'two', location_id: 'L', available: -1, at: '2026-12-22T07:49:06Z' }]) } });
  expect(short.rows[0]).toMatchObject({ verdict: 'hold', after: -1 });
});

test('a size deleted from Shopify after it sold out is still judged from its recorded counts', async () => {
  const A = sg('#A', { ordered_at: '2026-12-22T07:49:00Z' }); const G = other('alias', '#G', '2026-12-21T15:00:00Z');
  const read = (last) => async () => ({ sg: [A], others: [A, G], ours: [], logSince: '2026-12-01T00:00:00Z', stock: [],        // no listing left
    gone: [{ sku: 'dead', style_key: 'VN000E8VIZQ', size: '10.5' }],
    log: [{ sku: 'dead', location_id: 'L', available: 1, at: '2026-12-21T16:00:00Z' }, { sku: 'dead', location_id: 'L', available: last, at: '2026-12-22T07:49:10Z' }] });
  const build = (last) => buildSgDaily({ from: '2026-12-21T20:00:00Z', to: '2026-12-22T12:00:00Z', io: { read: read(last) } });
  // It went to −1 when the order came in, then the size was deleted: a HOLD, where there used to be only "check by hand".
  expect((await build(-1)).rows[0]).toMatchObject({ verdict: 'hold', after: -1, now: null, onShopify: false });
  // It went to 0: this order took the last pair. Not a check any more.
  const last = (await build(0)).rows[0];
  expect(last).toMatchObject({ verdict: 'shared', after: 0, onShopify: false });
  expect(last.why).toContain('This size has been removed from Shopify since, which is normal after it sells out.');
  // Deleted and nothing recorded for it: still a hand check.
  const none = await buildSgDaily({ from: '2026-12-21T20:00:00Z', to: '2026-12-22T12:00:00Z', io: { read: async () => ({ sg: [A], others: [A, G], ours: [], stock: [], gone: [], log: [], logSince: null }) } });
  expect(none.rows[0]).toMatchObject({ verdict: 'check', after: null, onShopify: false });
});

test('a listing code used for another shoe or size keeps its two histories apart', async () => {
  const A = sg('#A', { ordered_at: '2026-12-22T07:49:00Z' });                                   // VN000E8VIZQ 10.5
  const read = async () => ({ sg: [A], others: [A], ours: [], logSince: '2026-12-01T00:00:00Z',
    stock: [{ style: 'VN000E8VIZQ', size: '10.5', sku: 'X', qty: 2, status: 'ACTIVE' }],
    gone: [{ sku: 'X', style_key: 'OLDSHOE1', size: '9' }, { sku: 'X', style_key: 'VN000E8VIZQ', size: '10.5' }],
    // X was another shoe's size 9 a month ago and went to −3 there; today it is the Vans 10.5, at 2 after the order.
    log: [{ sku: 'X', location_id: 'L', available: -3, at: '2026-12-22T07:49:05Z', style_key: 'OLDSHOE1', size: '9' }, { sku: 'X', location_id: 'L', available: 2, at: '2026-12-22T07:49:10Z', style_key: 'VN000E8VIZQ', size: '10.5' }] });
  const out = await buildSgDaily({ from: '2026-12-21T20:00:00Z', to: '2026-12-22T12:00:00Z', io: { read } });
  expect(out.rows[0]).toMatchObject({ verdict: 'ok', after: 2, now: 2, onShopify: true });      // the −3 was the other shoe's
});
