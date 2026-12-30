// The GOAT-only cross-check (docs/context/order-ledger.md): the verdict rules, a pass with io
// stand-ins, and the database half on rows this spec makes itself. No live Alias or Shopify
// anywhere: the Alias list and the Shopify read are always stand-ins here.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv } from './helpers/auth.js';
import * as G from '../src/lib/ledgerGoat.js';
import * as W from '../api/_lib/ledger-goat.js';
import * as GDB from '../api/_lib/ledger-goat-db.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();
const NOW = Date.parse('2026-12-29T20:00:00Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
// An order the way Alias lists it (shape read live 2026-12-29).
const alias = (over = {}) => ({
  id: '808504698', status: 'ORDER_STATUS_IN_TRANSIT', catalog_name: "Jordan 4 Retro 'Test'", catalog_sku: 'IO2463 102', size: 10,
  price_cents: '9000', sales_channel: 'goat', purchase_order_number: '111', listing_id: 'list-1', sold_at: ago(120), ...over,
});
const order = (over = {}) => G.aliasOrderOf(alias(over));
const pair = (over = {}) => ({ vin: 'SBM-1', sku: 'IO2463-102', size: '10', original_sku: null, original_size: null, status: 'in_stock', goat_only: false, updated_at: ago(60 * 24 * 40), ...over });
const verdict = (o = {}) => G.goatVerdict({ order: order(), shopifyChecked: true, now: NOW, ...o });

test.describe('GOAT-only cross-check rules', () => {
  test('an Alias order is kept by its id, with the ledger style code and size number', () => {
    expect(order()).toEqual({
      id: '808504698', listing_id: 'list-1', sku: 'IO2463-102', name: "Jordan 4 Retro 'Test'", size: '10', status: 'IN_TRANSIT', channel: 'goat',
      price_cents: 9000, sold_at: ago(120), style_key: 'IO2463102', size_key: '10',
    });
    expect(order({ size: 10.5 }).size_key).toBe('10.5');
  });

  test('found in Shopify: a normal sale, whatever else is true', () => {
    const shopify = { id: '1', name: '#41498', by: 'index' };
    expect(verdict({ shopify })).toEqual({ verdict: 'in_shopify', settled: true, pairs: [] });
    expect(verdict({ shopify, order: order({ status: 'ORDER_STATUS_CANCELED' }), known: 'presell' }).verdict).toBe('in_shopify');
  });

  test('too new: waiting, and not flagged until the 30 minutes are over', () => {
    expect(verdict({ order: order({ sold_at: ago(29) }) })).toEqual({ verdict: 'waiting', settled: false, pairs: [] });
    expect(verdict({ order: order({ sold_at: ago(31) }) }).verdict).toBe('no_pair');
    expect(G.GRACE_MS).toBe(30 * 60_000);
  });

  test('cancelled on GOAT: nothing to do', () => {
    for (const status of ['ORDER_STATUS_CANCELED', 'ORDER_STATUS_CANCELED_BY_BUYER']) {
      expect(verdict({ order: order({ status }), pairs: [pair()] })).toEqual({ verdict: 'cancelled', settled: true, pairs: [] });
    }
  });

  test('a Pre-sell or Alias Cross-Listing sale is called what it is', () => {
    expect(verdict({ known: 'presell' })).toEqual({ verdict: 'presell', settled: true, pairs: [] });
    expect(verdict({ known: 'cross', order: order({ sold_at: ago(5) }) })).toEqual({ verdict: 'cross', settled: true, pairs: [] });
  });

  test('not in our copies of Shopify is not enough: Shopify itself must have been read', () => {
    expect(verdict({ shopifyChecked: false, pairs: [pair()] })).toEqual({ verdict: 'unknown', settled: false, pairs: [] });
  });

  test('the GOAT-only mark is there: we hold, or just shipped, a marked pair of that shoe and size', () => {
    const v = verdict({ pairs: [pair({ vin: 'SBM-A' }), pair({ vin: 'SBM-B', goat_only: true, status: 'needs_shelf' })] });
    // Not settled yet: for 30 days it is looked at again, in case the mark is taken off the pair.
    expect(v).toEqual({ verdict: 'goat_only', settled: false, pairs: [{ vin: 'SBM-B', status: 'needs_shelf', goat_only: true, sku: 'IO2463-102', size: '10' }] });
    expect(G.goatVerdict({ order: order(), shopifyChecked: true, now: NOW + 31 * 24 * 3600_000, pairs: [pair({ goat_only: true })] })).toMatchObject({ verdict: 'goat_only', settled: true });
    // A marked pair that left for this sale counts; one that left weeks before it does not.
    expect(verdict({ pairs: [pair({ goat_only: true, status: 'shipped', updated_at: ago(30) })] }).verdict).toBe('goat_only');
    expect(verdict({ pairs: [pair({ goat_only: true, status: 'sold', updated_at: ago(60 * 24 * 20) })] }).verdict).toBe('no_pair');
    expect(verdict({ pairs: [pair({ goat_only: true, status: 'returned', updated_at: ago(30) })] }).verdict).toBe('no_pair');
  });

  test('we have the shoe and size, but no pair is marked: the stickers and statuses are listed', () => {
    const v = verdict({ pairs: [pair({ vin: 'SBM-GONE', status: 'missing', updated_at: ago(10) }), pair({ vin: 'SBM-HELD' }), pair({ vin: 'SBM-OTHER', size: '11' })] });
    expect(v.verdict).toBe('no_mark');
    expect(v.settled).toBe(false);
    expect(v.pairs).toEqual([
      { vin: 'SBM-HELD', status: 'in_stock', goat_only: false, sku: 'IO2463-102', size: '10' },
      { vin: 'SBM-GONE', status: 'missing', goat_only: false, sku: 'IO2463-102', size: '10' },
    ]);
    // It is looked at again for 30 days, then left as it is.
    expect(verdict({ order: order({ sold_at: ago(60 * 24 * 31) }), pairs: [pair()] })).toMatchObject({ verdict: 'no_mark', settled: true });
  });

  test('no pair at all of that shoe and size', () => {
    expect(verdict({ pairs: [] })).toEqual({ verdict: 'no_pair', settled: false, pairs: [] });
    expect(verdict({ pairs: [pair({ sku: 'ZZ9999-001' }), pair({ size: '9' })] }).verdict).toBe('no_pair');
    // A shoe or size Alias gives that cannot be read matches nothing.
    expect(verdict({ order: order({ size: null }), pairs: [pair()] }).verdict).toBe('no_pair');
  });

  test('a two-code SKU matches by either code', () => {
    const two = pair({ sku: 'ZZ9999-001/IO2463-102', goat_only: true });
    expect(verdict({ pairs: [two] }).verdict).toBe('goat_only');
    expect(verdict({ order: order({ catalog_sku: 'ZZ9999 001' }), pairs: [two] }).verdict).toBe('goat_only');
    expect(verdict({ order: order({ catalog_sku: 'ZZ9999 002' }), pairs: [two] }).verdict).toBe('no_pair');
  });

  test('a GS pair received as men\'s answers by its original code at its original size', () => {
    const gs = pair({ sku: 'MEN123-001', size: '7', original_sku: 'IO2463-102', original_size: '10Y', goat_only: true });
    expect(verdict({ pairs: [gs] }).verdict).toBe('goat_only');                                   // GS code, GS size 10
    expect(verdict({ order: order({ catalog_sku: 'MEN123 001', size: 7 }), pairs: [gs] }).verdict).toBe('goat_only');   // men's code, men's size 7
    expect(verdict({ order: order({ size: 7 }), pairs: [gs] }).verdict).toBe('no_pair');           // GS code at the men's size: not this pair
  });

  test('the size is the number only: 10.5 is not 10, and Y or W is ignored', () => {
    expect(verdict({ order: order({ size: 10.5 }), pairs: [pair({ size: '10' })] }).verdict).toBe('no_pair');
    expect(verdict({ order: order({ size: 10 }), pairs: [pair({ size: '10.5' })] }).verdict).toBe('no_pair');
    expect(verdict({ order: order({ size: 10.5 }), pairs: [pair({ size: '10.5' })] }).verdict).toBe('no_mark');
    expect(verdict({ order: order({ size: 7 }), pairs: [pair({ size: '7Y' })] }).verdict).toBe('no_mark');
    expect(verdict({ order: order({ size: 8 }), pairs: [pair({ size: '8W', goat_only: true })] }).verdict).toBe('goat_only');
    expect(verdict({ order: order({ size: 9 }), pairs: [pair({ size: 'US 9M' })] }).verdict).toBe('no_mark');
  });

  test('every verdict has a label and complete sentences', () => {
    for (const v of ['in_shopify', 'cancelled', 'presell', 'cross', 'goat_only', 'no_mark', 'no_pair', 'waiting', 'unknown', 'new']) {
      expect(G.VERDICT_LABEL[v], v).toBeTruthy();
      expect(G.VERDICT_WORDS[v], v).toMatch(/^[A-Z].*\.$/);
    }
  });
});

// ── A pass, with stand-ins for Alias, Shopify and the table ──
function fakeIo({ pages, inShopify = {}, presell = [], cross = [], pairs = [], confirm = async () => ({ ok: true, found: null }), state = null }) {
  const rows = new Map(); const calls = { page: [], confirm: [], pairs: [] }; let saved = state;
  return {
    rows, calls, state: () => saved,
    page: async (token) => { calls.page.push(token); return pages[token || 'first'] || { ok: false, status: 500 }; },
    pause: async () => {},
    upsert: async (orders) => { for (const o of orders) if (!rows.has(o.id)) rows.set(o.id, { alias_order_id: o.id, ...o, alias_status: o.status, verdict: 'new', settled: false, shopify_read_at: null, pairs: [] }); else if (!rows.get(o.id).settled) rows.get(o.id).alias_status = o.status; return orders.length; },
    toCheck: async () => [...rows.values()].filter((r) => !r.settled).map((r) => ({ ...r })),
    inShopify: async (ids) => new Map(ids.filter((i) => inShopify[i]).map((i) => [i, inShopify[i]])),
    presell: async (ids) => presell.filter((x) => ids.includes(x)).map((external_id) => ({ external_id })),
    cross: async (ids) => cross.filter((x) => ids.includes(x)).map((external_id) => ({ external_id })),
    pairs: async (keys) => { calls.pairs.push(keys); return pairs; },
    confirm: async (o) => { calls.confirm.push(o.alias_order_id); return confirm(o); },
    save: async ({ id, verdict: v, settled, pairs: p, shopify, shopifyReadAt }) => { Object.assign(rows.get(id), { verdict: v, settled, pairs: p, found_by: shopify?.by || null, shopify_read_at: shopifyReadAt || rows.get(id).shopify_read_at }); return true; },
    getState: async () => saved,
    setState: async (s) => { saved = s; },
  };
}
const page = (orders, token = null) => ({ ok: true, status: 200, data: { results: orders, pagination: { pagination_token: token, has_more: !!token } } });

test.describe('GOAT-only cross-check: one pass', () => {
  test('every verdict in one pass; Shopify is read once per order, only after the 30 minutes, never for our own listings', async () => {
    const io = fakeIo({
      pages: { first: page([
        alias({ id: '1000001', sold_at: ago(5) }),                                        // too new
        alias({ id: '1000002' }),                                                         // in our copy of Shopify
        alias({ id: '1000003', status: 'ORDER_STATUS_CANCELED_BY_BUYER' }),
        alias({ id: '1000004', listing_id: 'pre-1' }),
        alias({ id: '1000005', listing_id: 'cross-1' }),
        alias({ id: '1000006', catalog_sku: 'GO1111 001' }),                              // a GOAT-only pair
        alias({ id: '1000007', catalog_sku: 'NM2222 001' }),                              // held, no mark
        alias({ id: '1000008', catalog_sku: 'XX0000 001' }),                              // nothing
        alias({ id: '730791' }),                                                          // a 6-digit number: only Shopify itself knows it
      ]) },
      inShopify: { 1000002: { id: 's2', name: '#2', by: 'index' } },
      presell: ['pre-1'], cross: ['cross-1'],
      pairs: [pair({ vin: 'SBM-GO', sku: 'GO1111-001', goat_only: true }), pair({ vin: 'SBM-NM', sku: 'NM2222-001' })],
      confirm: async (o) => ({ ok: true, found: o.alias_order_id === '730791' ? { id: 's9', name: '#41498', by: 'shopify' } : null }),
    });
    const out = await W.goatCheckPass({ io, now: NOW });
    expect(out).toMatchObject({ ok: true, deep: true, read: 9, pages: 1, checked: 9, confirms: 4 });
    const got = Object.fromEntries([...io.rows.values()].map((r) => [r.alias_order_id, r.verdict]));
    expect(got).toEqual({ 1000001: 'waiting', 1000002: 'in_shopify', 1000003: 'cancelled', 1000004: 'presell', 1000005: 'cross', 1000006: 'goat_only', 1000007: 'no_mark', 1000008: 'no_pair', 730791: 'in_shopify' });
    expect(io.calls.confirm.sort()).toEqual(['1000006', '1000007', '1000008', '730791']);
    expect(io.rows.get('730791').found_by).toBe('shopify');
    expect(io.rows.get('1000007').pairs).toEqual([{ vin: 'SBM-NM', status: 'in_stock', goat_only: false, sku: 'NM2222-001', size: '10' }]);
    expect(io.state()).toMatchObject({ state: 'done', read: 9, checked: 9, lastError: null });

    // The next pass: only what can still change is looked at, and Shopify is not read a second time.
    io.calls.confirm.length = 0;
    const again = await W.goatCheckPass({ io, now: NOW + 60_000 });
    expect(again).toMatchObject({ deep: false, checked: 4, confirms: 0 });
    expect(io.calls.confirm).toEqual([]);
  });

  test('the Alias list is read back to 7 days on a full pass, and one page on a short pass', async () => {
    const day = 24 * 60;
    const pages = {
      first: page([alias({ id: '2000001', sold_at: ago(180) }), alias({ id: '2000002', sold_at: ago(2 * day) })], 'p2'),
      p2: page([alias({ id: '2000003', sold_at: ago(5 * day) }), alias({ id: '2000004', sold_at: ago(8 * day) })], 'p3'),
      p3: page([alias({ id: '2000005', sold_at: ago(9 * day) })], 'p4'),
    };
    const io = fakeIo({ pages, inShopify: Object.fromEntries(['2000001', '2000002', '2000003', '2000004', '2000005'].map((i) => [i, { id: i, name: '#x', by: 'ledger' }])) });
    const deep = await W.goatCheckPass({ io, now: NOW });
    expect(deep).toMatchObject({ deep: true, pages: 2, read: 3 });           // stops inside page 2; the order sold 8 days ago is not kept
    expect(io.calls.page).toEqual([null, 'p2']);
    expect([...io.rows.keys()]).toEqual(['2000001', '2000002', '2000003']);
    io.calls.page.length = 0;
    expect(await W.goatCheckPass({ io, now: NOW + 60_000 })).toMatchObject({ deep: false, pages: 1 });
    expect(io.calls.page).toEqual([null]);
    // Six hours later, and on "Check now", the whole look-back is read again.
    expect((await W.goatCheckPass({ io, now: NOW + 7 * 3600_000 })).deep).toBe(true);
    expect((await W.goatCheckPass({ io, now: NOW + 7 * 3600_000 + 1000, deep: true })).deep).toBe(true);
  });

  test('more orders in the 7 days than one check reads: said, and not counted as a full read', async () => {
    const pages = { first: page([alias({ id: '2100001', sold_at: ago(180) })], 'more'), more: page([alias({ id: '2100002', sold_at: ago(200) })], 'more') };
    const io = fakeIo({ pages, inShopify: { 2100001: { id: '1', name: '#x', by: 'ledger' }, 2100002: { id: '2', name: '#y', by: 'ledger' } } });
    const out = await W.goatCheckPass({ io, now: NOW });
    expect(out).toMatchObject({ ok: false, pages: 20 });
    expect(out.error).toMatch(/^GOAT has more orders in the last 7 days than one check reads \(1000\)\. The older ones were not read\.$/);
    expect((await io.getState()).lastDeepAt || null).toBe(null);
  });

  test('Alias or Shopify not answering: said, nothing flagged on a guess, tried again next pass', async () => {
    const io = fakeIo({ pages: { first: page([alias({ id: '3000001', catalog_sku: 'XX0000 001' })]) }, confirm: async () => ({ ok: false, error: 'Shopify is busy.', stop: true }) });
    const out = await W.goatCheckPass({ io, now: NOW });
    expect(out.ok).toBe(false);
    expect(out.error).toContain('Shopify could not be read');
    expect(io.rows.get('3000001')).toMatchObject({ verdict: 'unknown', settled: false, shopify_read_at: null });
    expect(io.state().lastDeepAt).toBeFalsy();                                // a full pass that failed is owed again

    const down = fakeIo({ pages: {}, state: { lastDeepAt: new Date(NOW).toISOString() } });
    const off = await W.goatCheckPass({ io: down, now: NOW + 1000 });
    expect(off.error).toContain('The GOAT order list could not be read');
    expect(down.state()).toMatchObject({ state: 'done', read: 0 });
  });

  test('Shopify around the sale: the order with that Alias number, read-only, by creation time', async () => {
    const asked = [];
    const run = async (query, vars) => {
      asked.push([query, vars]);
      return { ok: true, data: { orders: { edges: [
        { node: { id: 'gid://shopify/Order/11', name: '#41497', customAttributes: [{ key: 'g_order_number', value: '241199255' }] } },
        { node: { id: 'gid://shopify/Order/12', name: '#41498', customAttributes: [{ key: 'g_order_number', value: '730791' }] } },
      ], pageInfo: { hasNextPage: false } } } };
    };
    const o = { alias_order_id: '730791', sold_at: '2026-12-26T20:48:35.098Z' };
    expect(await W.shopifyOrderAround(o, { run, configured: () => true })).toEqual({ ok: true, found: { id: '12', name: '#41498', by: 'shopify' } });
    expect(asked[0][0]).not.toMatch(/mutation/i);
    expect(asked[0][1].q).toBe("created_at:>='2026-12-26T20:46:35.098Z' AND created_at:<='2026-12-26T21:03:35.098Z'");
    expect(await W.shopifyOrderAround({ ...o, alias_order_id: '555' }, { run, configured: () => true })).toEqual({ ok: true, found: null });
    expect(await W.shopifyOrderAround(o, { run: async () => ({ ok: false, throttled: true, status: 429 }), configured: () => true })).toMatchObject({ ok: false, stop: true });
    expect((await W.shopifyOrderAround(o, { run, configured: () => false })).ok).toBe(false);
  });

  test('the switch: production only by default, and off refuses Check now too', () => {
    expect(W.ledgerGoatEnabled({})).toBe(false);
    expect(W.ledgerGoatEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
    expect(W.ledgerGoatEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', LEDGER_GOAT_CHECK: 'off' })).toBe(false);
    expect(W.ledgerGoatEnabled({ LEDGER_GOAT_CHECK: 'on' })).toBe(true);
    expect(W.ledgerGoatAllowed({})).toBe(true);
    expect(W.ledgerGoatAllowed({ LEDGER_GOAT_CHECK: 'off' })).toBe(false);
  });
});

// ── The database half ──
const N = String(Date.now()).slice(-7);
const A = (n) => `88${N}${n}`;                    // this spec's Alias order numbers
const CODE = `GC${N}-001`;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });

test.describe('GOAT-only cross-check in the database', () => {
  test.describe.configure({ mode: 'serial' });
  let batch; let state = null; const confirmed = [];
  const now = Date.now();
  const sold = new Date(now - 2 * 3600_000).toISOString();
  const mine = (o = {}) => alias({ catalog_sku: CODE.replace('-', ' '), sold_at: sold, listing_id: `e2e-${N}`, ...o });
  // The real table and the real look-ups; only Alias, Shopify and the saved state are stand-ins,
  // and only this spec's orders are looked at (the table may hold real ones on a dev machine).
  const io = (orders) => ({
    ...W.IO,
    page: async () => page(orders),
    pause: async () => {},
    toCheck: async () => (await GDB.goatOrdersToCheck(100000)).filter((r) => r.alias_order_id.startsWith(`88${N}`)),
    confirm: async (o) => { confirmed.push(o.alias_order_id); return { ok: true, found: null }; },
    getState: async () => state,
    setState: async (s) => { state = s; },
  });
  const row = async (n) => (await q('SELECT verdict, settled, found_by, shopify_name, pairs, shopify_read_at IS NOT NULL AS read FROM goat_order_checks WHERE alias_order_id = $1', [A(n)]))[0];
  const vin = (n) => `SBM-990505-${N.slice(-5)}${n}`;

  test.beforeAll(async () => {
    [batch] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ('receiving', 'E2E goat check', 'committed', 'e2e', now()) RETURNING id`);
    const mk = (n, size, over = {}) => q(
      `INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, goat_only, original_sku, original_size)
       VALUES ($1,$2,'E2E goat shoe',$3,$4,$5,true,'manual','e2e',$6,$7,$8)`,
      [vin(n), batch.id, over.sku || CODE, size, over.status || 'in_stock', !!over.goat, over.osku || null, over.osize || null]);
    await mk(1, '9', { goat: true });                      // size 9: the mark is there
    await mk(2, '10'); await mk(3, '10W', { status: 'needs_shelf' });   // size 10: held, no mark
    await mk(4, '6', { sku: `MEN${N}`, osku: CODE, osize: '12Y', goat: true });   // a GS pair received as men's
    await q(`INSERT INTO shopify_order_index (shopify_order_id, name, platform, numbers, number_texts, ordered_at) VALUES ($1, '#e2e-index', 'alias', $2, $2, now())`, [`88${N}i`, [A(1)]]);
    await q(`INSERT INTO order_ledger_orders (shopify_order_id, name, platform, platform_order_no, ordered_at) VALUES ($1, '#e2e-ledger', 'alias', $2, now())`, [`88${N}l`, A(2)]);
  });
  test.afterAll(async () => {
    await q('DELETE FROM goat_order_checks WHERE alias_order_id LIKE $1', [`88${N}%`]);
    await q('DELETE FROM shopify_order_index WHERE shopify_order_id = $1', [`88${N}i`]);
    await q('DELETE FROM order_ledger_orders WHERE shopify_order_id = $1', [`88${N}l`]);
    await q('DELETE FROM items WHERE batch_id = $1', [batch.id]);
    await q('DELETE FROM batches WHERE id = $1', [batch.id]);
    await pool.end();
  });

  test('a pass on real tables: both copies of Shopify, our pairs, and nothing else written', async () => {
    const before = await q('SELECT vin, status, goat_only, updated_at FROM items WHERE batch_id = $1 ORDER BY vin', [batch.id]);
    const orders = [
      mine({ id: A(1), size: 9 }),          // in the order index
      mine({ id: A(2), size: 9 }),          // in the order ledger
      mine({ id: A(3), size: 9 }),          // not in Shopify, a GOAT-only pair in size 9
      mine({ id: A(4), size: 10 }),         // not in Shopify, size 10 held without the mark
      mine({ id: A(5), size: 10.5 }),       // not in Shopify, no pair in 10.5
      mine({ id: A(6), size: 12 }),         // the GS pair, by its original code and size
      mine({ id: A(7), size: 9, sold_at: new Date(now - 60_000).toISOString() }),   // too new
    ];
    const out = await W.goatCheckPass({ io: io(orders), now });
    expect(out).toMatchObject({ ok: true, read: 7, checked: 7, changed: 7, confirms: 4 });
    expect(await row(1)).toMatchObject({ verdict: 'in_shopify', settled: true, found_by: 'index', shopify_name: '#e2e-index' });
    expect(await row(2)).toMatchObject({ verdict: 'in_shopify', settled: true, found_by: 'ledger', shopify_name: '#e2e-ledger' });
    expect(await row(3)).toMatchObject({ verdict: 'goat_only', settled: false, read: true, pairs: [{ vin: vin(1), status: 'in_stock', goat_only: true, sku: CODE, size: '9' }] });
    const four = await row(4);
    expect(four).toMatchObject({ verdict: 'no_mark', settled: false, read: true });
    expect(four.pairs.map((p) => [p.vin, p.status, p.goat_only]).sort()).toEqual([[vin(2), 'in_stock', false], [vin(3), 'needs_shelf', false]]);
    expect(await row(5)).toMatchObject({ verdict: 'no_pair', settled: false, pairs: [] });
    expect((await row(6)).pairs.map((p) => p.vin)).toEqual([vin(4)]);
    expect(await row(6)).toMatchObject({ verdict: 'goat_only' });
    expect(await row(7)).toMatchObject({ verdict: 'waiting', settled: false, read: false });
    expect(confirmed.sort()).toEqual([A(3), A(4), A(5), A(6)]);
    // No pair was touched.
    expect(await q('SELECT vin, status, goat_only, updated_at FROM items WHERE batch_id = $1 ORDER BY vin', [batch.id])).toEqual(before);

    // The same pass again writes nothing (the table wakes the page only on a change) and does not read Shopify again.
    confirmed.length = 0;
    expect(await W.goatCheckPass({ io: io(orders), now: now + 1000 })).toMatchObject({ checked: 5, changed: 0, confirms: 0 });
  });

  test('a person puts the mark on: the order leaves the list by itself; a later cancellation is heard', async () => {
    await q('UPDATE items SET goat_only = true WHERE vin = $1', [vin(2)]);
    const orders = [mine({ id: A(4), size: 10 }), mine({ id: A(5), size: 10.5, status: 'ORDER_STATUS_CANCELED_BY_BUYER' })];
    expect(await W.goatCheckPass({ io: io(orders), now: now + 2000 })).toMatchObject({ changed: 2 });
    expect(await row(4)).toMatchObject({ verdict: 'goat_only', settled: false, pairs: [{ vin: vin(2), status: 'in_stock', goat_only: true, sku: CODE, size: '10' }] });
    expect(await row(5)).toMatchObject({ verdict: 'cancelled', settled: true });
    // The mark is taken off the pair again: the order comes back for a person, by itself.
    await q('UPDATE items SET goat_only = false WHERE vin = $1', [vin(2)]);
    await W.goatCheckPass({ io: io([]), now: now + 2500 });
    expect(await row(4)).toMatchObject({ verdict: 'no_mark', settled: false });
  });

  test('an order that was already settled is looked at again when GOAT cancels it afterwards', async () => {
    expect(await row(1)).toMatchObject({ verdict: 'in_shopify', settled: true });
    expect(await row(3)).toMatchObject({ verdict: 'goat_only' });
    const cancelled = { status: 'ORDER_STATUS_CANCELED' };
    // A status that is not a cancellation leaves a settled order alone.
    await W.goatCheckPass({ io: io([mine({ id: A(2), size: 9, status: 'ORDER_STATUS_COMPLETED' })]), now: now + 3000 });
    expect(await q('SELECT alias_status, settled, verdict FROM goat_order_checks WHERE alias_order_id = $1', [A(2)])).toEqual([{ alias_status: 'COMPLETED', settled: true, verdict: 'in_shopify' }]);
    await W.goatCheckPass({ io: io([mine({ id: A(1), size: 9, ...cancelled }), mine({ id: A(3), size: 9, ...cancelled })]), now: now + 4000 });
    // An order that IS in Shopify stays a normal sale; its new status is kept.
    expect(await q('SELECT alias_status, settled, verdict FROM goat_order_checks WHERE alias_order_id = $1', [A(1)])).toEqual([{ alias_status: 'CANCELED', settled: true, verdict: 'in_shopify' }]);
    expect(await row(3)).toMatchObject({ verdict: 'cancelled', settled: true });
    // The other way round: GOAT no longer calls a settled, cancelled order cancelled, so it is looked at again.
    expect(await row(5)).toMatchObject({ verdict: 'cancelled', settled: true });
    await W.goatCheckPass({ io: io([mine({ id: A(5), size: 10.5, status: 'ORDER_STATUS_COMPLETED' })]), now: now + 4500 });
    expect(await row(5)).toMatchObject({ verdict: 'no_pair', settled: false });
    // The tests after this one start from a list of their own.
    await q('DELETE FROM goat_order_checks WHERE alias_order_id = ANY($1)', [[A(4), A(5)]]);
  });

  test('one pass at a time across server processes: the turn is taken in the database', async () => {
    await q(`UPDATE app_settings SET value = 'free' WHERE key = 'ledger_goat_lock'`);
    const one = await GDB.claimGoatPass('one');
    expect(one).toMatch(/^held:/);
    expect(await GDB.claimGoatPass('two')).toBe(null);
    // A pass that cannot take the turn reads nothing.
    let read = 0;
    const out = await W.goatCheckPass({ io: { ...io([]), page: async () => { read += 1; return page([]); } }, now: now + 5000 });
    expect(out).toMatchObject({ ok: true, skipped: 'running' });
    expect(read).toBe(0);
    // A turn left by a process that died is taken over, and the old holder can no longer touch it.
    const three = await GDB.claimGoatPass('three', 0);
    expect(three).toMatch(/^held:/);
    await GDB.releaseGoatPass(one); await GDB.beatGoatPass(one);
    expect(await GDB.claimGoatPass('late')).toBe(null);
    await GDB.releaseGoatPass(three);
    // A finished pass gives its own turn back.
    await W.goatCheckPass({ io: io([]), now: now + 6000 });
    const four = await GDB.claimGoatPass('four');
    expect(four).toMatch(/^held:/);
    await GDB.releaseGoatPass(four);
  });

  test('more orders waiting than one pass takes: the next pass takes the others, none is starved', async () => {
    const ids = [1, 2, 3, 4].map((n) => A(40 + n));
    await q(`INSERT INTO goat_order_checks (alias_order_id, sku, size, sold_at, verdict, settled)
             SELECT x, 'ZZ 000', '9', now() - interval '1 day', 'no_pair', false FROM unnest($1::text[]) x`, [ids]);
    await q(`UPDATE goat_order_checks SET checked_at = now() + interval '1 day' WHERE NOT settled AND NOT (alias_order_id = ANY($1))`, [ids]);
    const a = (await GDB.goatOrdersToCheck(2)).map((r) => r.alias_order_id);
    const b = (await GDB.goatOrdersToCheck(2)).map((r) => r.alias_order_id);
    expect([...a, ...b].sort()).toEqual(ids);
    expect(await GDB.goatOrdersWaiting()).toBeGreaterThanOrEqual(4);
    await q(`UPDATE goat_order_checks SET checked_at = NULL WHERE checked_at > now()`);
    await q('DELETE FROM goat_order_checks WHERE alias_order_id = ANY($1)', [ids]);
  });

  test('the API: admin only; Check now is refused where the check is switched off; looked-at needs a note', async ({ request }) => {
    // One more order that needs a person, for the list and the page.
    await W.goatCheckPass({ io: io([mine({ id: A(8), size: 10 }), mine({ id: A(9), size: 4 })]), now: now + 3000 });
    for (const u of [WH, PH]) {
      expect((await request.get('/api/order-ledger-goat', { headers: auth(u) })).status()).toBe(403);
      expect((await request.post('/api/order-ledger-goat', { headers: auth(u), data: { action: 'check' } })).status()).toBe(403);
    }
    expect((await request.get('/api/order-ledger-goat')).status()).toBe(401);
    const list = await (await request.get('/api/order-ledger-goat', { headers: auth(ADMIN) })).json();
    expect(list).toMatchObject({ ok: true, enabled: false, allowed: false, running: false });
    const needs = list.needs.filter((r) => r.alias_order_id.startsWith(`88${N}`));
    expect(needs.map((r) => [r.alias_order_id, r.verdict]).sort()).toEqual([[A(8), 'no_mark'], [A(9), 'no_pair']]);
    expect(list.pending.some((r) => r.alias_order_id === A(7))).toBe(true);
    expect(list.fine.some((r) => r.alias_order_id === A(1) && r.shopify_name === '#e2e-index')).toBe(true);
    expect(list.counts.find((c) => c.verdict === 'in_shopify').n).toBeGreaterThanOrEqual(2);

    const check = await request.post('/api/order-ledger-goat', { headers: auth(ADMIN), data: { action: 'check' } });
    expect(check.status()).toBe(409);
    expect((await check.json()).error).toBe('This server does not read GOAT orders. The check runs on the production server.');

    const post = (data) => request.post('/api/order-ledger-goat', { headers: auth(ADMIN), data });
    expect((await post({ action: 'reviewed', id: A(9) })).status()).toBe(400);
    expect((await post({ action: 'reviewed', id: A(1), note: 'x' })).status()).toBe(409);       // it never needed a person
    expect((await post({ action: 'reviewed', id: A(9), note: 'Sold from the showroom pair.' })).status()).toBe(200);
    expect((await post({ action: 'reviewed', id: A(9), note: 'again' })).status()).toBe(409);
    expect((await q('SELECT settled, reviewed_by, review_note FROM goat_order_checks WHERE alias_order_id = $1', [A(9)]))[0]).toEqual({ settled: true, reviewed_by: 'Alex', review_note: 'Sold from the showroom pair.' });
    const after = await (await request.get('/api/order-ledger-goat', { headers: auth(ADMIN) })).json();
    expect(after.needs.some((r) => r.alias_order_id === A(9))).toBe(false);
    expect(after.fine.some((r) => r.alias_order_id === A(9))).toBe(true);
  });

  test('the page: an admin sees the section, the order that needs a person and its pairs', async ({ page: pg1 }) => {
    const { loginAs } = await import('./helpers/auth.js');
    await loginAs(pg1, 'admin');
    await pg1.goto('/order-ledger');
    const card = pg1.getByTestId('goat-check');
    await expect(card.getByRole('heading', { name: 'GOAT orders that Shopify does not have' })).toBeVisible();
    await expect(card.getByText('Nothing is changed on GOAT, on Shopify or on any pair.')).toBeVisible();
    await expect(card.getByText('This server does not read GOAT orders. The check runs on the production server.')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Check now' })).toBeDisabled();
    const needs = card.getByTestId('goat-needs-row').filter({ hasText: A(8) });
    await expect(needs).toContainText('No pair is marked GOAT-only');
    await expect(needs).toContainText('Find the pair that was sold and mark it GOAT-only');
    await expect(needs).toContainText(vin(2));
    await expect(needs).toContainText('In Stock · not marked GOAT-only');
    await expect(needs).toContainText(/sold \d{4}-\d{2}-\d{2} .* EST/);
    await expect(needs.getByRole('button', { name: 'I have looked at this order' })).toBeDisabled();
    // The orders that are fine are closed until asked for.
    await expect(card.getByTestId('goat-fine')).toHaveCount(0);
    await card.getByRole('button', { name: 'Show these orders' }).click();
    await expect(card.getByTestId('goat-fine')).toContainText('#e2e-index');
  });
});
