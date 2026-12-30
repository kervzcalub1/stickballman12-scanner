// The order ledger (docs/context/order-ledger.md): the rules, the drain and catch-up with io
// stand-ins, and the database half on rows this spec makes itself. No live Shopify anywhere.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv } from './helpers/auth.js';
import * as R from '../src/lib/orderLedger.js';
import * as L from '../api/_lib/order-ledger.js';
import * as P from '../api/_lib/order-ledger-platform.js';
import * as SX from '../api/_lib/stockx.js';
import * as DB from '../api/_lib/db.js';
import { styleFromTitle, shopifyLedgerOrdersByIds } from '../api/_lib/shopify.js';
import { platformOfShopifyOrder } from '../api/_lib/shopify-order-index.js';
import { routeShopifyWebhook } from '../api/shopify/webhook.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const START = '2026-12-20T00:00:00Z';
const gid = (n) => `gid://shopify/Order/${n}`;
const line = (over = {}) => ({ id: 'L1', title: 'Jordan 4 Retro (IO2463-102)', variantTitle: '10', sku: '1', quantity: 1, currentQuantity: 1, ...over });
const snap = (over = {}) => ({ createdAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:05Z', cancelledAt: null, platform: 'stockx', lines: [line()], ...over });
const ctx = (order = null) => ({ order, start: START, styleOf: styleFromTitle });
const held = (snapshotTime = '2026-12-21T10:00:05Z', over = {}) => ({ shopify_updated_at: new Date(snapshotTime), deleted_at: null, ...over });
const unit = (n, state = 'open', reason = null) => ({ line_item_id: 'L1', unit_no: n, state, released_reason: reason });
const LATER = '2026-12-21T11:00:00Z';

// What the ops leave behind, as the table would hold it.
const after = (units, plan) => {
  const by = new Map(units.map((u) => [`${u.line_item_id}#${u.unit_no}`, { ...u }]));
  for (const op of plan.ops) {
    const k = `${op.line_item_id}#${op.unit_no}`;
    if (op.op === 'add') by.set(k, { line_item_id: op.line_item_id, unit_no: op.unit_no, state: op.state, released_reason: null });
    else Object.assign(by.get(k), { state: op.state, released_reason: op.released_reason });
  }
  return [...by.values()];
};
const states = (units) => units.map((u) => `${u.unit_no}:${u.state}${u.released_reason ? `:${u.released_reason}` : ''}`);

test.describe('order ledger rules', () => {
  test('the size key is the number only', () => {
    const cases = { 10: '10', '10.5': '10.5', '10.0': '10', '7Y': '7', '8W': '8', 'US 10': '10', 'M 9': '9', 'Y7': '7', '9M/10.5W': '9', '10 / White': '10', 'White / 10': '10', '10 1/2': '10.5', '6.5 Wide': '6.5', '10C': '10' };
    for (const [raw, want] of Object.entries(cases)) expect(R.sizeNumberKey(raw), raw).toBe(want);
    for (const raw of ['', null, 'XL', 'OS', '6-12', 'Default Title', '32', '0']) expect(R.sizeNumberKey(raw), String(raw)).toBe('');
    expect(R.sizeNumberKey('10.5')).not.toBe(R.sizeNumberKey('10'));
  });

  test('platform: the marketplace first, then POIZON, our web store, other', () => {
    const p = (node) => R.ledgerPlatform(node, platformOfShopifyOrder(node));
    expect(p({ app: { name: 'StockX' } })).toBe('stockx');
    expect(p({ app: { name: 'POIZON' } })).toBe('poizon');
    expect(p({ sourceName: 'web', app: { name: 'Online Store' } })).toBe('web');
    expect(p({ sourceName: 'shopify_draft_order' })).toBe('other');
  });

  test('a line of 2 is two pairs; what cannot be read is kept and says why', () => {
    const units = R.desiredUnits(snap({ lines: [line({ quantity: 2, currentQuantity: 2 }), line({ id: 'L2', title: 'Gift card', variantTitle: '10' }), line({ id: 'L3', variantTitle: 'XL' }), line({ id: 'L4', currentQuantity: undefined, quantity: 1 })] }), styleFromTitle);
    expect(units.map((u) => [u.line_item_id, u.unit_no, u.match, u.state])).toEqual([
      ['L1', 1, 'ok', 'open'], ['L1', 2, 'ok', 'open'], ['L2', 1, 'no_style', 'unmatched'], ['L3', 1, 'no_size', 'unmatched'], ['L4', 1, 'ok', 'open'],
    ]);
    expect(units[0]).toMatchObject({ style_key: 'IO2463102', size_key: '10', variant_title: '10' });
  });

  test('the cut-off ignores an order made more than 7 days before the start, unless it is already held', () => {
    const old = snap({ createdAt: '2026-12-12T23:59:59Z' });
    expect(R.intakeFrom(START)).toBe('2026-12-13T00:00:00.000Z');
    expect(R.reconcile([], old, ctx())).toEqual({ apply: false, reason: 'before_start' });
    expect(R.reconcile([], snap(), { order: null, start: null, styleOf: styleFromTitle })).toEqual({ apply: false, reason: 'before_start' });
    expect(R.reconcile([unit(1)], { ...old, updatedAt: LATER, cancelledAt: LATER }, ctx(held())).apply).toBe(true);
  });

  test('an equal or older reading changes nothing', () => {
    expect(R.reconcile([unit(1)], snap({ cancelledAt: LATER }), ctx(held()))).toEqual({ apply: false, reason: 'not_newer' });
    expect(R.reconcile([unit(1)], snap({ updatedAt: '2026-12-21T09:00:00Z', cancelledAt: LATER }), ctx(held()))).toEqual({ apply: false, reason: 'not_newer' });
  });

  test('a pass shares its places: the platforms take turns, each in its own order', () => {
    const o = (platform, n) => ({ platform, shopify_order_id: `${platform}${n}` });
    const due = [o('alias', 1), o('alias', 2), o('alias', 3), o('alias', 4), o('stockx', 1), o('stockx', 2)];
    expect(R.takeTurns(due).map((x) => x.shopify_order_id)).toEqual(['alias1', 'stockx1', 'alias2', 'stockx2', 'alias3', 'alias4']);
    // 150 never-read orders on one platform cannot push the other past the pass's cut.
    const long = [...Array.from({ length: 150 }, (_, i) => o('alias', i)), ...Array.from({ length: 150 }, (_, i) => o('stockx', i))];
    const first = R.takeTurns(long).slice(0, 150);
    expect(first.filter((x) => x.platform === 'stockx')).toHaveLength(75);
    expect(R.takeTurns([])).toEqual([]);
  });

  test('quantity reduced releases; a shipped pair beyond the quantity needs a person; adding it back reserves again', () => {
    const units = [unit(1), unit(2), unit(3, 'shipped')];
    const down = R.reconcile(units, snap({ updatedAt: LATER, lines: [line({ quantity: 3, currentQuantity: 1 })] }), ctx(held()));
    const left = after(units, down);
    expect(states(left)).toEqual(['1:open', '2:released:quantity_reduced', '3:exception']);
    const up = R.reconcile(left, snap({ updatedAt: '2026-12-21T12:00:00Z', lines: [line({ quantity: 3, currentQuantity: 3 })] }), ctx(held(LATER)));
    expect(states(after(left, up))).toEqual(['1:open', '2:open', '3:exception']);
    // A pair the platform called shipped with no scan counts as committed; when the line no longer
    // asks for it, it is released too (Codex QA 2026-12-29), or it would stay committed for good.
    const noScan = [unit(1), { ...unit(2, 'exception'), exception_reason: 'shipped_no_scan' }, { ...unit(3, 'exception'), exception_reason: 'cancelled_after_scan' }];
    const cut = R.reconcile(noScan, snap({ updatedAt: LATER, lines: [line({ quantity: 3, currentQuantity: 1 })] }), ctx(held()));
    expect(states(after(noScan, cut))).toEqual(['1:open', '2:released:quantity_reduced', '3:exception']);
    // Put back on an order the PLATFORM already called shipped: "shipped, no scan" again at once.
    const cutUnits = after(noScan, cut);
    const back = R.reconcile(cutUnits, snap({ updatedAt: '2026-12-21T12:00:00Z', lines: [line({ quantity: 3, currentQuantity: 2 })] }), ctx(held(LATER, { ship_state: 'shipped' })));
    const backUnits = after(cutUnits, back);
    expect(backUnits.find((u) => u.unit_no === 2)).toMatchObject({ state: 'exception', exception_reason: 'shipped_no_scan' });
    // Put back on an order the platform CANCELLED: nothing is reserved again.
    const gone = R.reconcile(cutUnits, snap({ updatedAt: '2026-12-21T12:00:00Z', lines: [line({ quantity: 3, currentQuantity: 2 })] }), ctx(held(LATER, { ship_state: 'cancelled' })));
    expect(after(cutUnits, gone).filter((u) => u.state === 'open')).toEqual([]);
    // … and a pair that could not be read (unmatched) on that cancelled order is released too.
    const odd = [unit(1, 'unmatched'), unit(2)];
    const oddPlan = R.reconcile(odd, snap({ updatedAt: LATER, lines: [line({ quantity: 2, currentQuantity: 2 })] }), ctx(held(undefined, { ship_state: 'cancelled' })));
    expect(states(after(odd, oddPlan))).toEqual(['1:released:platform_cancelled', '2:released:platform_cancelled']);
    // A line that is gone altogether is released the same way.
    expect(states(after([unit(1)], R.reconcile([unit(1)], snap({ updatedAt: LATER, lines: [] }), ctx(held()))))).toEqual(['1:released:quantity_reduced']);
  });

  test('cancel then un-cancel: only what the cancel released comes back, a shipped pair never', () => {
    const units = [unit(1), unit(2, 'shipped'), unit(3, 'released', 'by_hand')];
    // Shopify writes currentQuantity 0 on a restocked cancel: the reason is still the cancel.
    const c = R.reconcile(units, snap({ updatedAt: LATER, cancelledAt: LATER, lines: [line({ quantity: 3, currentQuantity: 0 })] }), ctx(held()));
    const gone = after(units, c);
    expect(states(gone)).toEqual(['1:released:shopify_cancelled', '2:exception', '3:released:by_hand']);
    const u = R.reconcile(gone, snap({ updatedAt: '2026-12-21T12:00:00Z', lines: [line({ quantity: 3, currentQuantity: 3 })] }), ctx(held(LATER)));
    expect(u.ops.filter((o) => o.op === 'add')).toEqual([]);
    expect(states(after(gone, u))).toEqual(['1:open', '2:exception', '3:released:by_hand']);
    // A shipped pair is not recreated by a plain reading either.
    expect(R.reconcile([unit(1, 'shipped')], snap({ updatedAt: LATER }), ctx(held())).ops).toEqual([]);
    // An order first seen cancelled holds nothing.
    expect(R.reconcile([], snap({ cancelledAt: LATER }), ctx()).ops).toEqual([]);
  });

  test('deleted: released as deleted, and nothing brings it back', () => {
    const units = [unit(1), { ...unit(2, 'unmatched') }, unit(3, 'shipped')];
    expect(states(after(units, R.reconcile(units, { deleted: true }, ctx(held()))))).toEqual(['1:released:shopify_deleted', '2:released:shopify_deleted', '3:exception']);
    expect(R.reconcile([], { deleted: true }, ctx())).toEqual({ apply: false, reason: 'unknown' });
    expect(R.reconcile(units, snap({ updatedAt: LATER }), ctx(held(undefined, { deleted_at: new Date() })))).toEqual({ apply: false, reason: 'deleted' });
  });

  test('SHEIN: the order is saved and no pair is reserved', () => {
    expect(R.reconcile([], snap({ platform: 'shein' }), ctx())).toEqual({ apply: true, ops: [] });
  });

  test('orders already waiting at switch-on: the 7 days before the start', () => {
    const before = { createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-21T10:00:05Z' };
    const add = (s) => R.reconcile([], s, ctx()).ops.map((o) => [o.op, o.state, o.matched_by || null, o.exception_reason || null]);
    // Another channel, already fulfilled on Shopify: history, never committed.
    expect(add(snap({ ...before, platform: 'sg', fulfilled: true }))).toEqual([['add', 'shipped', 'before_start', null]]);
    // Another channel, still to ship: reserved.
    expect(add(snap({ ...before, platform: 'temu', fulfilled: false }))).toEqual([['add', 'open', null, null]]);
    // Alias / StockX: Shopify never marks them, so they come in open and the platform read settles them.
    expect(add(snap({ ...before, platform: 'alias', fulfilled: true }))).toEqual([['add', 'open', null, null]]);
    // Made AFTER the start and Shopify says fulfilled while the pair is still reserved: it left with no scan.
    expect(add(snap({ platform: 'sg', fulfilled: true }))).toEqual([['add', 'exception', null, 'shipped_no_scan']]);
    const later = R.reconcile([unit(1)], snap({ platform: 'ebay', fulfilled: true, updatedAt: LATER }), ctx(held()));
    expect(later.ops).toMatchObject([{ op: 'set', unit_no: 1, state: 'exception', exception_reason: 'shipped_no_scan' }]);
    // The same reading of a held order made before the start closes it as history.
    const hist = R.reconcile([unit(1)], snap({ ...before, platform: 'ebay', fulfilled: true, updatedAt: LATER }), ctx(held()));
    expect(hist.ops).toMatchObject([{ op: 'set', state: 'shipped', matched_by: 'before_start' }]);
    // A pair already scanned out is not touched by the fulfilled mark.
    expect(R.reconcile([{ ...unit(1, 'shipped'), scan_out_id: 5, matched_by: 'label' }], snap({ platform: 'ebay', fulfilled: true, updatedAt: LATER }), ctx(held())).ops).toEqual([]);
    // A unit closed as history has no pair of ours behind it: a later cancel leaves it alone.
    expect(R.reconcile([{ ...unit(1, 'shipped'), matched_by: 'before_start' }], snap({ updatedAt: LATER, cancelledAt: LATER }), ctx(held())).ops).toEqual([]);
    expect(R.shopifyShipState({ cancelledAt: LATER, fulfilled: true })).toBe('cancelled');
    expect(R.shopifyShipState({ fulfilled: true })).toBe('shipped');
    expect(R.shopifyShipState({})).toBe('to_ship');
  });

  test('what the platform says does to the units; committed = reserved + left with no scan', () => {
    const units = [{ id: 1, state: 'open' }, { id: 2, state: 'unmatched' }, { id: 3, state: 'shipped', scan_out_id: 9, matched_by: 'label' }, { id: 4, state: 'released' }, { id: 5, state: 'shipped', matched_by: 'before_start' }];
    expect(R.shipEffects(units, 'cancelled')).toEqual([
      { id: 1, state: 'released', released_reason: 'platform_cancelled' }, { id: 2, state: 'released', released_reason: 'platform_cancelled' },
      { id: 3, state: 'exception', exception_reason: 'cancelled_after_scan' },
    ]);
    expect(R.shipEffects(units, 'shipped')).toEqual([{ id: 1, state: 'exception', exception_reason: 'shipped_no_scan' }]);
    expect(R.shipEffects(units, 'shipped', { beforeStart: true })).toEqual([{ id: 1, state: 'shipped', matched_by: 'before_start', exception_reason: null }]);
    expect(R.shipEffects(units, 'to_ship')).toEqual([]);
    // "Left with no scan" holds no pair of ours: a cancellation gives it back.
    const noScan = [{ id: 6, state: 'exception', exception_reason: 'shipped_no_scan' }];
    expect(R.shipEffects(noScan, 'cancelled')).toEqual([{ id: 6, state: 'released', released_reason: 'platform_cancelled' }]);
    expect(R.shipEffects(noScan, 'shipped')).toEqual([]);
    expect([{ state: 'open' }, { state: 'exception', exception_reason: 'shipped_no_scan' }, { state: 'exception', exception_reason: 'cancelled_after_scan' }, { state: 'shipped' }, { state: 'released' }].map(R.isCommitted))
      .toEqual([true, true, false, false, false]);
  });

  test('a platform answer becomes status, ship state, ship-by and the label tracking number', () => {
    expect(R.platformReadOf('alias', { order: { status: 'ORDER_STATUS_LABEL_GENERATED', label_tracking_number: '1Z 999 AA1 0123', label_courier: 'ups', cancels_at: '2026-12-24T05:00:00Z' } }))
      .toEqual({ platform_status: 'ORDER_STATUS_LABEL_GENERATED', ship_state: 'to_ship', ship_by: '2026-12-24T05:00:00Z', tracking: '1Z999AA10123', carrier: 'UPS' });
    expect(R.platformReadOf('alias', { order: { status: 'ORDER_STATUS_IN_TRANSIT' } }).ship_state).toBe('shipped');
    expect(R.platformReadOf('stockx', { status: 'CANCELED', shipment: { trackingNumber: '1Z999AA10999', shipByDate: '2026-12-25T00:00:00Z' } }))
      .toMatchObject({ ship_state: 'cancelled', tracking: '1Z999AA10999', ship_by: '2026-12-25T00:00:00Z' });
    expect(R.platformReadOf('stockx', { status: 'CREATED', shipment: {} })).toMatchObject({ ship_state: 'to_ship', tracking: null });
    expect(R.platformReadOf('stockx', {})).toBe(null);          // no status: not an answer
  });

  test('when an order is read next: hourly while to ship, daily for 10 days once shipped, then never', () => {
    const now = Date.parse('2026-12-22T12:00:00Z'); const h = 3600_000; const d = 24 * h;
    const at = (over) => R.nextReadAt({ now, ...over })?.getTime() ?? null;
    expect(at({ shipState: null })).toBe(now + h);
    expect(at({ shipState: 'to_ship' })).toBe(now + h);
    expect(at({ shipState: 'shipped', shippedAt: new Date(now) })).toBe(now + d);
    expect(at({ shipState: 'shipped', shippedAt: new Date(now - 9 * d - 60_000) })).toBe(now + d);
    expect(at({ shipState: 'shipped', shippedAt: new Date(now - 10 * d) })).toBe(null);
    expect(at({ shipState: 'cancelled' })).toBe(null);
    expect([0, 1, 2, 8, 9, 40].map((n) => R.backoffMs(n) / 60_000)).toEqual([1, 2, 4, 256, 360, 360]);
  });

  test('a scanned label is tried in every form a scanner reads it', () => {
    expect(R.labelKeys('1z 999 aa1 0123 4567 84')).toEqual(['1Z999AA10123456784']);
    expect(R.labelKeys('420175451Z999AA10123456784')).toContain('1Z999AA10123456784');           // UPS with 420 + ZIP in front
    expect(R.labelKeys('420175459400111899223344556677')).toContain('9400111899223344556677');   // USPS with 420 + ZIP in front
    expect(R.labelKeys('1001901234500000000000794612345678')).toContain('794612345678');         // FedEx 34 digits: the end is the number
    expect(R.labelKeys('12345')).toEqual([]);
    expect(R.pairKeys({ sku: 'ZZ-999/IO2463-102', size: '10M', original_sku: 'AB1-2', original_size: '7Y' })).toEqual([
      { style: 'ZZ999', size: '10' }, { style: 'IO2463102', size: '10' }, { style: 'AB12', size: '7' }]);
  });

  test('matching a sticker: label, elimination, a choice of two, label-first, no order', () => {
    const keys = [{ style: 'AA1', size: '10' }];
    const u = (id, over = {}) => ({ id, shopify_order_id: `o${id}`, state: 'open', style_key: 'AA1', size_key: '10', platform: 'kc', trackings: [], ...over });
    expect(R.matchScan([u(1)], keys)).toMatchObject({ bind: { id: 1 }, by: 'elimination' });
    expect(R.matchScan([u(1), u(2, { platform: 'poizon' })], keys)).toMatchObject({ choose: [{ id: 1 }, { id: 2 }], scanLabel: false });
    expect(R.matchScan([u(1), u(2, { shopify_order_id: 'o1' })], keys)).toMatchObject({ bind: { id: 1 }, by: 'elimination' });   // two pairs of ONE order
    // An order that has a label is never taken by elimination: the one without is.
    expect(R.matchScan([u(1, { trackings: ['1Z1'] }), u(2)], keys)).toMatchObject({ bind: { id: 2 }, by: 'elimination' });
    expect(R.matchScan([u(1, { trackings: ['1Z1'] }), u(2, { platform: 'stockx' })], keys)).toMatchObject({ choose: [{ id: 1 }, { id: 2 }], scanLabel: true });
    expect(R.matchScan([u(1, { size_key: '9' }), u(2, { state: 'released' })], keys)).toEqual({ none: true });
    expect(R.matchScan([u(1), u(2)], keys, { unitId: 2 })).toMatchObject({ bind: { id: 2 }, by: 'picked' });
    expect(R.matchScan([u(1)], keys, { unitId: 2 })).toMatchObject({ refuse: 'taken' });
    // With a label: the pair must fit an open unit of THAT order.
    expect(R.matchScan([u(1, { size_key: '9' }), u(2)], keys, { label: true })).toMatchObject({ bind: { id: 2 }, by: 'label' });
    expect(R.matchScan([u(1, { size_key: '9' })], keys, { label: true })).toMatchObject({ refuse: 'mismatch', unit: { id: 1 } });
    expect(R.matchScan([u(1, { state: 'shipped', scan_out_id: 7 })], keys, { label: true })).toMatchObject({ refuse: 'already_bound', unit: { id: 1 } });
    expect(R.matchScan([u(1, { state: 'released' })], keys, { label: true })).toMatchObject({ refuse: 'nothing_to_ship' });
    // A pair the platform says left with no scan is still owed: the scan settles it.
    expect(R.matchScan([u(1, { state: 'exception', exception_reason: 'shipped_no_scan' })], keys)).toMatchObject({ bind: { id: 1 } });
  });

  test('on hand less committed, per size', () => {
    expect(R.availability([{ size: '10', n: 2 }, { size: '10M', n: 1 }, { size: '10.5', n: 1 }, { size: 'XL', n: 1 }], [{ size_key: '10', n: 4 }, { size_key: '8', n: 1 }])).toEqual([
      { size: '8', on_hand: 0, committed: 1, available: -1 }, { size: '10', on_hand: 3, committed: 4, available: -1 },
      { size: '10.5', on_hand: 1, committed: 0, available: 1 }, { size: '?', on_hand: 1, committed: 0, available: 1 },
    ]);
  });
});

const node = (n, over = {}) => ({
  id: gid(n), name: `06-B1P9GP5N4${n}`, createdAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:05Z', cancelledAt: null,
  app: { name: 'StockX' }, customAttributes: [{ key: 'StockX Order Number', value: `06-B1P9GP5N4${n}` }],
  lineItems: { edges: [{ node: { ...line(), id: 'gid://shopify/LineItem/77' } }] }, fulfillments: [{ trackingInfo: [{ number: '1Z 999 AA1 0123' }] }], ...over,
});
const row = (id, kind = 'changed') => ({ shopify_order_id: String(id), kind, version: 0 });

// A queue that behaves like the table: claimed rows are not claimed again in the same pass.
function fakeIO(rows, over = {}) {
  const queue = [...rows];
  const calls = { done: [], failed: [], released: [], applied: [], read: [] };
  const io = {
    enabled: () => true,
    getStart: async () => START,
    claim: async (n) => queue.splice(0, n),
    done: async (r) => { calls.done.push(r.shopify_order_id); },
    fail: async (r, msg) => { calls.failed.push([r.shopify_order_id, msg]); },
    release: async (rs) => { calls.released.push(...rs.map((r) => r.shopify_order_id)); },
    read: async (ids) => { calls.read.push(ids); return { ok: true, orders: ids.map((i) => node(i.split('/').pop())), incomplete: [] }; },
    apply: async (a) => { calls.applied.push(a); return { applied: true }; },
    known: async () => [],
    ...over,
  };
  return { io, calls };
}

test.describe('order ledger intake', () => {
  test('a read order becomes a snapshot', () => {
    expect(L.snapshotOf(node(5))).toMatchObject({ id: '5', platform: 'stockx', platformOrderNo: '06-B1P9GP5N45', trackings: ['1Z999AA10123'], fulfilled: false, lines: [{ id: '77', variantTitle: '10' }] });
    expect(L.snapshotOf(node(5, { displayFulfillmentStatus: 'FULFILLED' })).fulfilled).toBe(true);
    // An Alias order number of six digits is still the order's number (the order index drops it).
    const goat = (no) => L.snapshotOf(node(6, { name: '#41498', app: { name: 'GOAT' }, customAttributes: [{ key: 'g_order_number', value: no }, { key: 'g_platform', value: 'goat' }] }));
    expect(goat('730791')).toMatchObject({ platform: 'alias', platformOrderNo: '730791' });
    expect(goat('637973365').platformOrderNo).toBe('637973365');
    expect(L.snapshotOf(node(5, { displayFulfillmentStatus: 'PARTIALLY_FULFILLED' })).fulfilled).toBe(false);
  });

  test('off unless the order index worker is on, or ORDER_LEDGER says so', () => {
    expect(L.orderLedgerEnabled({})).toBe(false);
    expect(L.orderLedgerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
    expect(L.orderLedgerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', ORDER_LEDGER: 'off' })).toBe(false);
    expect(L.orderLedgerEnabled({ ORDER_LEDGER: 'on' })).toBe(true);
  });

  test('every orders/* topic is queued beside the old hook, and its errors stay out of it', async () => {
    const seen = [];
    const hook = { orderChanged: () => true, orderLedger: (t, b) => seen.push([t, b.id]) };
    expect(await routeShopifyWebhook('orders/create', { id: 1 }, hook)).toEqual({ order: 'queued' });
    expect(await routeShopifyWebhook('orders/delete', { id: 2 }, hook)).toEqual({ ignored: true });
    expect(seen).toEqual([['orders/create', 1], ['orders/delete', 2]]);
    expect(await routeShopifyWebhook('orders/create', { id: 1 }, { orderChanged: () => true, orderLedger: () => { throw new Error('x'); } })).toEqual({ order: 'queued' });
    const entries = [];
    const io = { enabled: () => true, enqueue: async (e) => { entries.push(...e); return e.length; } };
    L.queueOrderLedger('orders/delete', { id: 3 }, io);
    L.queueOrderLedger('orders/edited', { order_edit: { order_id: 4 } }, io);
    expect(entries).toEqual([{ id: '3', kind: 'deleted' }, { id: '4', kind: 'changed' }]);
    expect(L.queueOrderLedger('orders/create', { id: 'x' }, io)).toBe(false);
    expect(L.queueOrderLedger('orders/create', { id: 5 }, { enabled: () => false })).toBe(false);
  });

  test('success removes the row; a deleted order needs no read', async () => {
    const { io, calls } = fakeIO([row(1), row(2, 'deleted')]);
    expect(await L.drainOrderLedger(io)).toEqual({ saved: 2, failed: 0 });
    expect(calls.done.sort()).toEqual(['1', '2']);
    expect(calls.read).toEqual([[gid(1)]]);
    expect(calls.applied.find((a) => a.id === '2').snapshot).toEqual({ deleted: true });
  });

  test('a failure keeps the row, for that order only', async () => {
    const { io, calls } = fakeIO([row(1), row(2)], { apply: async (a) => { if (a.id === '1') throw new Error('boom'); } });
    expect(await L.drainOrderLedger(io)).toEqual({ saved: 1, failed: 1 });
    expect(calls.failed).toEqual([['1', 'boom']]);
    expect(calls.done).toEqual(['2']);
    const down = fakeIO([row(3)], { read: async () => ({ error: 'Shopify answered 502', code: 'error' }) });
    await L.drainOrderLedger(down.io);
    expect(down.calls.failed).toEqual([['3', 'Shopify answered 502']]);
    expect(down.calls.done).toEqual([]);
  });

  test('throttled or unauthorized ends the pass and counts no try', async () => {
    for (const code of ['throttled', 'unauthorized']) {
      const rows = Array.from({ length: 60 }, (_, i) => row(i + 1));
      let reads = 0;
      const { io, calls } = fakeIO(rows, { read: async () => { reads += 1; return { error: 'no', code }; } });
      await L.drainOrderLedger(io);
      expect(reads).toBe(1);
      expect(calls.released).toHaveLength(50);
      expect(calls.failed).toEqual([]);
      expect(calls.done).toEqual([]);
    }
  });

  test('an order Shopify does not return: kept when we hold it, dropped when we never did', async () => {
    const { io, calls } = fakeIO([row(1), row(2), row(3)], {
      read: async () => ({ ok: true, orders: [], incomplete: [{ id: gid(3), error: 'lines not read' }] }),
      known: async () => ['1'],
    });
    await L.drainOrderLedger(io);
    expect(calls.failed).toEqual([['1', 'Shopify did not return this order.'], ['3', 'lines not read']]);
    expect(calls.done).toEqual(['2']);
  });

  test('every line of a long order is read, and a part-read order is never used', async () => {
    const page = (ids, next) => ({ pageInfo: { hasNextPage: !!next, endCursor: next }, edges: ids.map((i) => ({ node: { id: i } })) });
    const run = async (q) => (q.includes('LedgerOrders')
      ? { ok: true, data: { nodes: [{ id: gid(1), lineItems: page(['a'], 'c1') }, null] } }
      : { ok: true, data: { node: { lineItems: page(['b'], null) } } });
    const got = await shopifyLedgerOrdersByIds([gid(1)], { run });
    expect(got.orders[0].lineItems.edges.map((e) => e.node.id)).toEqual(['a', 'b']);
    const bad = await shopifyLedgerOrdersByIds([gid(1)], { run: async (q) => (q.includes('LedgerOrders') ? run(q) : { ok: false, errors: [{ message: 'broke' }] }) });
    expect(bad).toMatchObject({ orders: [], incomplete: [{ id: gid(1), error: 'broke' }] });
  });

  test('the catch-up: starts at the cut-off, saves its place, moves the cursor only when complete', async () => {
    let state = null;
    const asked = []; const queued = [];
    const o = (n, createdAt = '2026-12-21T10:00:00Z') => ({ id: gid(n), createdAt, updatedAt: createdAt });
    const pages = { null: { orders: [o(1), o(9, '2026-12-01T00:00:00Z')], next: 'p2' }, p2: { orders: [o(2)], next: null } };
    const io = {
      getStart: async () => START, getState: async () => state, setState: async (s) => { state = s; },
      known: async () => [], enqueue: async (e) => { queued.push(...e.map((x) => x.id)); return e.length; },
      page: async (since, cursor) => { asked.push([since, cursor]); return pages[cursor]; },
    };
    expect(await L.catchUpOrderLedger(io, { maxPages: 1, now: () => '2026-12-22T00:00:00.000Z' })).toMatchObject({ complete: false, queued: 1 });
    // The first run starts 7 days before the start: orders still waiting to ship are taken in.
    expect(state).toMatchObject({ cursor: null, complete: false, resume: { after: 'p2', since: '2026-12-13T00:00:00.000Z' } });
    expect(await L.catchUpOrderLedger(io, { now: () => '2026-12-22T00:05:00.000Z' })).toMatchObject({ complete: true });
    expect(state).toMatchObject({ cursor: '2026-12-22T00:00:00.000Z', complete: true, resume: null, lastError: null });
    expect(queued).toEqual(['1', '2']);
    await L.catchUpOrderLedger({ ...io, page: async (since) => { asked.push([since]); return { error: 'busy', code: 'throttled' }; } });
    expect(asked.at(-1)).toEqual(['2026-12-21T23:50:00.000Z']);
    expect(state).toMatchObject({ cursor: '2026-12-22T00:00:00.000Z', complete: false, lastError: 'busy' });
    expect(await L.catchUpOrderLedger({ ...io, getStart: async () => null })).toEqual({ skipped: 'no_start' });
  });
});

test.describe('order ledger: the platform read (stand-ins, no platform is asked)', () => {
  const now = () => Date.parse('2026-12-22T12:00:00Z');
  const o = (id, platform) => ({ shopify_order_id: id, platform, name: id, platform_order_no: id, platform_read_at: null, platform_next_read_at: null, ship_by: null, ordered_at: '2026-12-22T10:00:00Z' });
  function fake(orders, answers, over = {}) {
    const calls = { read: [], saved: [], failed: [], asked: null, count: over.used || 0 };
    const answer = (x) => { calls.read.push(x.shopify_order_id); return answers[x.shopify_order_id]; };
    const io = {
      getStart: async () => START, candidates: async (a) => { calls.asked = a; return orders; },
      read: {
        alias: async (x) => answer(x),
        // As stockxGetOrder does it: reserve, then send.
        stockx: async (x, beforeAttempt) => ((await beforeAttempt()) ? answer(x) : { ok: false, status: 0, capped: true }),
      },
      save: async (a) => { calls.saved.push(a); return { changed: true }; }, fail: async (a) => { calls.failed.push(a); },
      stockxUsed: async () => calls.count, reserveStockx: async (day, cap) => (calls.count < cap ? (calls.count += 1, true) : false),
    };
    return { io, calls };
  }
  const run = (io, env = {}) => P.readPlatformOrders(io, { now, env });

  test('on only where the ledger records, or when ORDER_LEDGER_PLATFORM says so', () => {
    expect(P.orderLedgerPlatformEnabled({})).toBe(false);
    expect(P.orderLedgerPlatformEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
    expect(P.orderLedgerPlatformEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', ORDER_LEDGER_PLATFORM: 'off' })).toBe(false);
    expect(P.orderLedgerPlatformEnabled({ ORDER_LEDGER_PLATFORM: 'on' })).toBe(true);
    expect(L.orderLedgerMatching({})).toBe(false);
    expect(L.orderLedgerMatching({ ORDER_LEDGER_MATCH: 'on' })).toBe(true);
    expect(L.orderLedgerMatching({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
    expect(P.stockxDailyCap({})).toBe(6000);
    expect(P.stockxDailyCap({ ORDER_LEDGER_STOCKX_DAILY: '50' })).toBe(50);
  });

  test('an answer is saved, a 404 stays not read, and StockX reads are counted', async () => {
    const { io, calls } = fake([o('a1', 'alias'), o('s1', 'stockx'), o('s2', 'stockx')], {
      a1: { ok: true, status: 200, data: { order: { status: 'ORDER_STATUS_LABEL_GENERATED', label_tracking_number: '1Z999AA10123', cancels_at: '2026-12-24T05:00:00Z' } } },
      s1: { ok: false, status: 404, data: null },
      s2: { ok: true, status: 200, data: { status: 'SHIPPED', shipment: { trackingNumber: '1Z999AA10456' } } },
    });
    expect(await run(io)).toMatchObject({ read: 2, changed: 2, failed: 1, stopped: [], stockxReads: 2 });
    expect(calls.saved.map((x) => [x.id, x.info.ship_state, x.info.tracking])).toEqual([['a1', 'to_ship', '1Z999AA10123'], ['s2', 'shipped', '1Z999AA10456']]);
    expect(calls.failed).toEqual([{ id: 's1', error: 'The platform answered HTTP 404.', unreadable: true, now: now() }]);
    expect(calls.count).toBe(2);
  });

  test('a 429 or a refused login stops that platform for the pass; the other one is still read', async () => {
    for (const status of [429, 401]) {
      const { io, calls } = fake([o('s1', 'stockx'), o('s2', 'stockx'), o('a1', 'alias')], {
        s1: { ok: false, status, data: null }, s2: { ok: true, status: 200, data: { status: 'CREATED' } }, a1: { ok: true, status: 200, data: { order: { status: 'ORDER_STATUS_IN_TRANSIT' } } },
      });
      expect(await run(io)).toMatchObject({ read: 1, failed: 0, stopped: ['stockx'] });
      expect(calls.read).toEqual(['s1', 'a1']);
      expect(calls.failed).toEqual([]);          // not the order's fault: no try is counted
    }
  });

  test('the day cap on StockX reads, counted from what the day already used', async () => {
    const orders = [o('s1', 'stockx'), o('s2', 'stockx'), o('s3', 'stockx'), o('a1', 'alias')];
    const ok = { ok: true, status: 200, data: { status: 'CREATED' } };
    const al = { ok: true, status: 200, data: { order: { status: 'ORDER_STATUS_NEW' } } };
    const { io, calls } = fake(orders, { s1: ok, s2: ok, s3: ok, a1: al }, { used: 48 });
    expect(await run(io, { ORDER_LEDGER_STOCKX_DAILY: '50' })).toMatchObject({ read: 3, stockxReads: 50, capped: true, failed: 0, stopped: [] });
    expect(calls.read).toEqual(['s1', 'a1', 's2']);      // the platforms take turns; the third StockX one was refused its place: not sent
    expect(calls.asked).toMatchObject({ stockxLeft: 2, limit: 150 });
    expect(calls.count).toBe(50);
    // The pass cap counts reads made.
    const few = fake(orders, { s1: ok, s2: ok, s3: ok, a1: al });
    await run(few.io, { ORDER_LEDGER_PLATFORM_PASS: '2' });
    expect(few.calls.read).toEqual(['s1', 'a1']);        // two places, one each
    expect(await P.readPlatformOrders({ ...few.io, getStart: async () => null }, { now })).toMatchObject({ skipped: 'no_start' });
  });

  test('every StockX request is counted before it is sent: the retries after 401 and 429 too', async () => {
    const keys = ['STOCKX_API_KEY', 'STOCKX_CLIENT_ID', 'STOCKX_CLIENT_SECRET', 'STOCKX_REFRESH_TOKEN', 'STOCKX_MIN_GAP_MS'];
    const env = keys.map((k) => [k, process.env[k]]);
    const real = globalThis.fetch;
    const log = [];
    let answers = [];
    // Nothing leaves this process: fetch itself is replaced.
    globalThis.fetch = async (url) => {
      if (String(url).includes('oauth/token')) return new Response(JSON.stringify({ access_token: 'fake', expires_in: 3600 }), { status: 200 });
      const status = answers.shift() ?? 500;
      log.push(`send ${status}`);
      return new Response('{}', { status, headers: status === 429 ? { 'retry-after': '0.001' } : {} });
    };
    try {
      for (const k of keys) process.env[k] = 'e2e-fake';
      process.env.STOCKX_MIN_GAP_MS = '1';
      SX.clearStockxToken();
      answers = [401, 429, 200];
      const r = await SX.stockxGetOrder('E2E-1', { beforeAttempt: async () => { log.push('reserve'); return true; } });
      expect(r).toMatchObject({ ok: true, status: 200 });
      expect(log).toEqual(['reserve', 'send 401', 'reserve', 'send 429', 'reserve', 'send 200']);
      // No place left for the retry: it is not sent.
      log.length = 0; answers = [429, 200]; let left = 1;
      expect(await SX.stockxGetOrder('E2E-2', { beforeAttempt: async () => { left -= 1; return left >= 0; } })).toMatchObject({ ok: false, capped: true });
      expect(log).toEqual(['send 429']);
      // Other callers pass nothing and are as they were.
      log.length = 0; answers = [200];
      expect(await SX.stockxGetOrder('E2E-3')).toEqual({ ok: true, status: 200, data: {} });
    } finally {
      globalThis.fetch = real;
      SX.clearStockxToken();
      for (const [k, v] of env) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });
});

// ── The database half ──
const N = String(Date.now()).slice(-7);
const CODE = `OL${N}-001`;
const KEY = `OL${N}001`;
const OID = `99${N}`;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });

test.describe('order ledger: what only Shopify can tell us', () => {
  test('order deletions are subscribed at the address the other order pushes use', async () => {
    const uri = 'https://app.example/api/shopify/webhook';
    const made = [];
    const io = {
      subs: async () => ({ subs: [{ uri }], mine: {} }),
      ensure: async (u, topics) => { made.push([u, topics]); return { ok: true, ids: { ORDERS_DELETE: 'd' }, created: ['ORDERS_DELETE'] }; },
    };
    expect(await L.ensureOrderLedgerHook(io)).toEqual({ ok: true, uri, created: ['ORDERS_DELETE'] });
    expect(made).toEqual([[uri, ['ORDERS_DELETE']]]);
    // No address to send to, or Shopify refusing: said, never thrown.
    expect((await L.ensureOrderLedgerHook({ subs: async () => ({ error: 'down' }), ensure: io.ensure })).error).toBe('down');
    expect((await L.ensureOrderLedgerHook({ subs: io.subs, ensure: async () => ({ error: 'rejected' }) })).error).toBe('rejected');
  });

  test('the SHEIN order our own app makes in Shopify is read as SHEIN (shape read live 2026-12-28)', () => {
    const node = { app: { name: 'SHEIN via Stickballman12.com' }, channelInformation: null, sourceName: '444555558913', customAttributes: [] };
    expect(R.ledgerPlatform(node, platformOfShopifyOrder(node))).toBe('shein');
    const pz = { app: { name: 'POIZON' }, channelInformation: null, sourceName: '433260920833', customAttributes: [] };
    expect(R.ledgerPlatform(pz, platformOfShopifyOrder(pz))).toBe('poizon');
  });
});

test.describe('order ledger in the database', () => {
  test.describe.configure({ mode: 'serial' });
  let prevStart; const batches = {};
  test.beforeAll(async () => {
    [prevStart] = await q(`SELECT value, updated_by FROM app_settings WHERE key = 'order_ledger_start'`);
    await q(`DELETE FROM app_settings WHERE key = 'order_ledger_start'`);
    for (const kind of ['receiving', 'instore', 'existing', 'boxes']) {
      [batches[kind]] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ($1, 'E2E order ledger', 'committed', 'e2e', now()) RETURNING id`, [kind]);
    }
    let n = 0;
    const mk = (over = {}) => {
      const it = { kind: 'receiving', sku: CODE, size: '10', status: 'in_stock', pre: false, wait: null, goat: false, osku: null, osize: null, ...over };
      n += 1;
      return q(`INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, pre_sell, waitlist_until, goat_only, original_sku, original_size)
                VALUES ($1,$2,'E2E ledger shoe',$3,$4,$5,true,'manual','e2e',$6,$7,$8,$9,$10)`,
        [`SBM-990404-${N.slice(-5)}${String(n).padStart(2, '0')}`, batches[it.kind].id, it.sku, it.size, it.status, it.pre, it.wait, it.goat, it.osku, it.osize]);
    };
    // Counted (5): the plain pair, in-store, old stock written "10M", the second code of two, a GS pair by its original code.
    await mk(); await mk({ kind: 'instore', status: 'needs_shelf' }); await mk({ kind: 'existing', size: '10M' });
    await mk({ sku: `ZZ-999/${CODE}` }); await mk({ sku: `MEN${N}`, size: '7', osku: CODE, osize: '10Y' });
    // Not counted.
    // A shoe held under two codes of its own (the two-code test below).
    await mk({ sku: `TW${N}-101 / TW${N}-202`, size: '9' });
    await mk({ kind: 'boxes' }); await mk({ pre: true }); await mk({ wait: '2099-01-01T00:00:00Z' }); await mk({ goat: true }); await mk({ status: 'sold' });
  });
  test.afterAll(async () => {
    await q('DELETE FROM order_ledger_orders WHERE shopify_order_id LIKE $1', [`${OID}%`]);
    await q('DELETE FROM order_ledger_queue WHERE shopify_order_id LIKE $1', [`${OID}%`]);
    const ids = Object.values(batches).map((b) => b.id);
    await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
    await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
    await q(`DELETE FROM app_settings WHERE key = 'order_ledger_start'`);
    if (prevStart) await q(`INSERT INTO app_settings (key, value, updated_by) VALUES ('order_ledger_start', $1, $2)`, [prevStart.value, prevStart.updated_by]);
    await pool.end();
  });

  test('the start: nothing is queued without it, only an admin sets it, once', async ({ request }) => {
    expect(await DB.enqueueOrderLedger([{ id: `${OID}1`, kind: 'changed' }])).toBe(0);
    const post = async (u, data) => (await request.post('/api/order-ledger', { headers: auth(u), data })).status();
    expect(await post(WH, { start: new Date().toISOString() })).toBe(403);
    expect(await post(ADMIN, { start: '2020-01-01T00:00:00Z' })).toBe(400);
    expect(await post(ADMIN, { start: 'tomorrow' })).toBe(400);
    const first = new Date(Date.now() - 3600_000).toISOString();
    expect(await post(ADMIN, { start: first })).toBe(200);
    expect(await post(ADMIN, { start: new Date().toISOString() })).toBe(409);
    expect(await post(ADMIN, { start: first, replace: true })).toBe(200);
  });

  test('the queue: a claim is held, a change during the read keeps the row, a failure backs off', async () => {
    const id = `${OID}1`;
    const mine = async () => (await DB.claimOrderLedger(500)).filter((r) => r.shopify_order_id.startsWith(OID));
    expect(await DB.enqueueOrderLedger([{ id, kind: 'changed' }, { id, kind: 'changed' }])).toBe(1);
    const [claimed] = await mine();
    expect(await mine()).toEqual([]);
    await DB.enqueueOrderLedger([{ id, kind: 'deleted' }]);
    await DB.doneOrderLedger(claimed);                      // the version moved: the row stays
    const [again] = await mine();
    expect(again).toMatchObject({ kind: 'deleted' });
    await DB.failOrderLedger(again, 'boom');
    expect((await q('SELECT tries, last_error, next_try_at > now() AS waits FROM order_ledger_queue WHERE shopify_order_id = $1', [id]))[0]).toEqual({ tries: 1, last_error: 'boom', waits: true });
    await q(`UPDATE order_ledger_queue SET claimed_at = now() - interval '6 minutes', next_try_at = now() WHERE shopify_order_id = $1`, [id]);
    const [stale] = await mine();                            // a dead worker's claim is taken again
    await DB.releaseOrderLedger([stale], 'busy');
    expect((await q('SELECT tries FROM order_ledger_queue WHERE shopify_order_id = $1', [id]))[0].tries).toBe(1);
    await DB.doneOrderLedger(stale);
    expect(await q('SELECT 1 FROM order_ledger_queue WHERE shopify_order_id = $1', [id])).toEqual([]);
  });

  test('an order is saved in one piece, and the number is on hand less committed', async ({ request }) => {
    const id = `${OID}2`;
    const lines = [line({ title: `E2E Shoe (${CODE})`, quantity: 2, currentQuantity: 2 }), line({ id: 'L2', title: 'No code here' })];
    const s = { ...snap({ lines }), id, name: '#e2e', platformOrderNo: 'E2E-1', trackings: ['1ZE2E000001'] };
    const save = (snapshot) => DB.applyOrderLedger({ id, snapshot, start: START, styleOf: styleFromTitle });
    expect((await save(s)).applied).toBe(true);
    expect(await save(s)).toEqual({ applied: false, reason: 'not_newer' });
    const read = async () => (await request.get(`/api/order-ledger?sku=${CODE}`, { headers: auth(WH) })).json();
    expect((await read()).sizes).toEqual([{ size: '10', on_hand: 5, committed: 2, available: 3 }]);
    const status = await (await request.get('/api/order-ledger', { headers: auth(ADMIN) })).json();
    expect(status.unmatched.filter((u) => u.name === '#e2e').map((u) => u.match)).toEqual(['no_style']);
    await save({ ...s, updatedAt: LATER, cancelledAt: LATER });
    expect((await read()).sizes[0]).toMatchObject({ committed: 0, available: 5 });
    await save({ ...s, updatedAt: '2026-12-21T12:00:00Z' });
    await save({ deleted: true });
    expect((await q('SELECT DISTINCT state, released_reason FROM order_units WHERE shopify_order_id = $1', [id]))).toEqual([{ state: 'released', released_reason: 'shopify_deleted' }]);
    expect((await q('SELECT deleted_at IS NOT NULL AS gone, trackings FROM order_ledger_orders WHERE shopify_order_id = $1', [id]))[0]).toEqual({ gone: true, trackings: ['1ZE2E000001'] });
    expect(await DB.applyOrderLedger({ id: `${OID}3`, snapshot: snap({ createdAt: '2026-12-01T00:00:00Z' }), start: START, styleOf: styleFromTitle })).toEqual({ applied: false, reason: 'before_start' });
    expect(await q('SELECT 1 FROM order_ledger_orders WHERE shopify_order_id = $1', [`${OID}3`])).toEqual([]);
    expect(KEY).toBe(R.styleKeyOf(CODE));
  });

  test('a shoe held under two codes is one shoe: either code answers with both codes\' orders', async ({ request }) => {
    const id = `${OID}4`;
    const s = { ...snap({ lines: [line({ title: `E2E Two Codes (TW${N}-202)`, variantTitle: '9' })] }), id, name: '#e2e-two' };
    expect((await DB.applyOrderLedger({ id, snapshot: s, start: START, styleOf: styleFromTitle })).applied).toBe(true);
    expect((await DB.shoeStyleKeys([`TW${N}101`])).sort()).toEqual([`TW${N}101`, `TW${N}202`]);
    for (const code of [`TW${N}-101`, `TW${N}-202`, `TW${N}-101/TW${N}-202`]) {
      const r = await (await request.get(`/api/order-ledger?sku=${encodeURIComponent(code)}`, { headers: auth(WH) })).json();
      expect(r.sizes, code).toEqual([{ size: '9', on_hand: 1, committed: 1, available: 0 }]);
    }
    expect(await DB.shoeStyleKeys([KEY])).toContain('ZZ999');
    expect(await DB.shoeStyleKeys([`NOPE${N}`])).toEqual([`NOPE${N}`]);
    // Codes that chain ("101 / 202" and "202 / 303") are followed to the end, so the pairs the
    // number counts and the orders it counts are the same shoe's.
    await q(`INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by) VALUES ($1,$2,'E2E ledger shoe',$3,'9','in_stock',true,'manual','e2e')`,
      [`SBM-990404-${N.slice(-5)}99`, batches.receiving.id, `TW${N}-202 / TW${N}-303`]);
    expect((await DB.shoeStyleKeys([`TW${N}101`])).sort()).toEqual([`TW${N}101`, `TW${N}202`, `TW${N}303`]);
    const id3 = `${OID}5`;
    await DB.applyOrderLedger({ id: id3, snapshot: { ...snap({ lines: [line({ title: `E2E Two Codes (TW${N}-303)`, variantTitle: '9' })] }), id: id3, name: '#e2e-three' }, start: START, styleOf: styleFromTitle });
    const chained = await (await request.get(`/api/order-ledger?sku=TW${N}-101`, { headers: auth(WH) })).json();
    expect(chained.sizes).toEqual([{ size: '9', on_hand: 2, committed: 2, available: 0 }]);
  });

  test('the page: admins see the sentence, the sizes and the unmatched list', async ({ page }) => {
    const { loginAs } = await import('./helpers/auth.js');
    await loginAs(page, 'admin');
    await page.goto(`/order-ledger?sku=${CODE}`);
    await expect(page.getByText('A pair is Committed from its order until it is scanned out or its order is cancelled.')).toBeVisible();
    await expect(page.getByText('Orders that need a person')).toBeVisible();
    await expect(page.getByText('Left with no order')).toBeVisible();
    await expect(page.getByTestId('ol-sizes')).toContainText('10');
    await expect(page.getByText('Pairs that could not be matched')).toBeVisible();
  });
});
