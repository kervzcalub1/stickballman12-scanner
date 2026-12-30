// Our count against Shopify's (docs/context/order-ledger.md): the comparison as a pure function,
// then the same on rows this spec makes itself (its own SKUs, its own stored Shopify listing rows).
// No live Shopify anywhere, and the ledger's start setting is never touched.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv, loginAs } from './helpers/auth.js';
import * as D from '../src/lib/ledgerShopifyDiff.js';
import * as DB from '../api/_lib/db.js';
import { readLedgerShopifyDiff, shopifyAge } from '../api/_lib/order-ledger-diff.js';
import { styleFromTitle } from '../api/_lib/shopify.js';
import { signToken } from '../api/_lib/util.js';

loadEnv();

// One shoe, as the ledger answers it and as Shopify's copy holds it.
const v = (style, size, qty, over = {}) => ({ style, size, qty, status: 'ACTIVE', product_id: 'gid://shopify/Product/77', product_title: `Test shoe (${style})`, ...over });
const one = ({ sku = 'AB1234-100', onHand = [], committed = [], heldSizes = [], variants = [], osku = '' } = {}) => {
  const shoes = D.diffShoes([{ sku, osku, name: 'Test shoe', n: 1 }], variants, []);
  return D.ledgerShopifyDiff({ shoes, stock: shoes.map(() => ({ onHand, committed, heldSizes })), variants });
};
const brief = (rows) => rows.map((r) => `${r.size}:${r.kind}:${r.diff}`);

test.describe('our count against Shopify: the rules', () => {
  test('the same on both sides makes no row', () => {
    const r = one({ onHand: [{ size: '10', n: 2 }], variants: [v('AB1234-100', '10', 2)] });
    expect(r.rows).toEqual([]);
    expect(r.totals).toMatchObject({ compared: 1, differ: 0 });
  });

  test('Shopify higher: it can oversell, and the row says what to do', () => {
    const r = one({ onHand: [{ size: '10', n: 1 }], variants: [v('AB1234-100', '10', 3)] });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ sku: 'AB1234-100', size: '10', on_hand: 1, committed: 0, available: 1, shopify: 3, diff: 2, kind: 'more', listing: 'active', product: '77' });
    expect(r.rows[0].reason).toBe('Shopify can sell 2 pairs more than we have available. Count this size on the shelf. If our count is right, lower the quantity on Shopify.');
    expect(r.totals.more).toEqual({ sizes: 1, pairs: 2 });
  });

  test('Shopify lower: pairs nobody can buy', () => {
    const r = one({ onHand: [{ size: '10', n: 4 }], variants: [v('AB1234-100', '10', 1)] });
    expect(brief(r.rows)).toEqual(['10:less:-3']);
    expect(r.rows[0].reason).toContain('We have 3 pairs more available than Shopify offers.');
    expect(r.totals.less).toEqual({ sizes: 1, pairs: 3 });
    // A quantity below zero on Shopify sells nothing: it counts as 0, and the row says so.
    const neg = one({ onHand: [{ size: '10', n: 1 }], variants: [v('AB1234-100', '10', -2)] });
    expect(neg.rows[0]).toMatchObject({ shopify: 0, diff: -1, negative: true });
    expect(neg.rows[0].reason).toContain('below zero');
  });

  test('a committed order lowers Available', () => {
    // 3 on hand, 1 on an order: Available 2. Shopify already took the order off: 2. No row.
    expect(one({ onHand: [{ size: '10', n: 3 }], committed: [{ size_key: '10', n: 1 }], variants: [v('AB1234-100', '10', 2)] }).rows).toEqual([]);
    // Shopify still at 3: one pair more than we can sell.
    const r = one({ onHand: [{ size: '10', n: 3 }], committed: [{ size_key: '10', n: 1 }], variants: [v('AB1234-100', '10', 3)] });
    expect(r.rows[0]).toMatchObject({ on_hand: 3, committed: 1, available: 2, shopify: 3, diff: 1, kind: 'more' });
    expect(r.rows[0].reason).toContain('1 pair of this size is already on orders and was not scanned out yet.');
    // More on orders than we hold: Available is 0, never negative, and the row says oversold.
    const over = one({ onHand: [{ size: '10', n: 1 }], committed: [{ size_key: '10', n: 3 }], variants: [v('AB1234-100', '10', 1)] });
    expect(over.rows[0]).toMatchObject({ available: 0, oversold: 2, diff: 1, kind: 'more' });
    expect(over.rows[0].reason).toContain('oversold by 2');
  });

  test('a size that is not on Shopify, and a shoe that is not on Shopify at all', () => {
    const r = one({ onHand: [{ size: '10', n: 1 }, { size: '11', n: 2 }], variants: [v('AB1234-100', '10', 1)] });
    expect(brief(r.rows)).toEqual(['11:not_on_shopify:-2']);
    expect(r.rows[0]).toMatchObject({ listing: 'no_size' });
    expect(r.rows[0].reason).toBe('The Shopify listing of this shoe has no size 11, so no sales channel can sell these 2 pairs. Add the size to the listing.');
    const none = one({ onHand: [{ size: '10', n: 1 }] });
    expect(none.rows[0]).toMatchObject({ kind: 'not_on_shopify', listing: 'no_listing' });
    expect(none.rows[0].reason).toContain('No Shopify listing has this style code in its title');
    expect(none.totals).toMatchObject({ less: { sizes: 1, pairs: 1 }, not_on_shopify: { sizes: 1, pairs: 1 } });
  });

  test('on Shopify only: a size we hold no pair of, and a shoe we hold no pair of', () => {
    const r = one({ onHand: [{ size: '10', n: 1 }], variants: [v('AB1234-100', '10', 1), v('AB1234-100', '12', 2)] });
    expect(brief(r.rows)).toEqual(['12:only_shopify:2']);
    expect(r.rows[0].reason).toContain('Shopify can sell 2 pairs of this size, and we have no pair on hand.');
    expect(r.totals).toMatchObject({ more: { sizes: 1, pairs: 2 }, only_shopify: { sizes: 1, pairs: 2 } });
    // A shoe only Shopify knows is a shoe too, named as Shopify names it.
    const variants = [v('ZZ9999-001', '9', 1, { product_title: 'Only there (ZZ9999-001)' })];
    const shoes = D.diffShoes([], variants, []);
    expect(shoes).toEqual([{ keys: ['ZZ9999001'], sku: 'ZZ9999-001', name: 'Only there (ZZ9999-001)' }]);
    expect(brief(D.ledgerShopifyDiff({ shoes, stock: [{}], variants }).rows)).toEqual(['9:only_shopify:1']);
  });

  test('GOAT-only, pre-sell and waitlisted pairs are not on hand and make no row by themselves', () => {
    // The ledger leaves them out of On hand and names them in heldSizes.
    const heldSizes = [{ why: 'goat_only', size: '10', n: 2 }, { why: 'waitlist', size: '11', n: 1 }];
    expect(one({ heldSizes, variants: [v('AB1234-100', '10', 0)] }).rows).toEqual([]);
    expect(one({ heldSizes }).rows).toEqual([]);
    // When Shopify does offer that size, the row explains the pairs we hold do not cover it.
    const r = one({ heldSizes, variants: [v('AB1234-100', '10', 1)] });
    expect(r.rows[0]).toMatchObject({ kind: 'only_shopify', on_hand: 0, held: [{ why: 'goat_only', n: 2 }] });
    expect(r.rows[0].reason).toContain('We do hold 2 pairs of this size that are kept off Shopify on purpose (2 GOAT-only)');
    // On another kind of row they are one more sentence.
    const less = one({ onHand: [{ size: '11', n: 3 }], heldSizes, variants: [v('AB1234-100', '11', 1)] });
    expect(less.rows[0].reason).toContain('1 more pair of this size is not counted as On hand: 1 on the waitlist.');
  });

  test('a SKU with two codes is one shoe: both codes together', () => {
    const variants = [v('AB1234-100', '10', 1), v('CD5678-200', '10', 1), v('CD5678-200', '11', 1)];
    const shoes = D.diffShoes([{ sku: 'AB1234-100/CD5678-200', osku: '', name: 'Two codes', n: 3 }, { sku: 'CD5678-200', osku: '', name: 'One code', n: 1 }], variants, []);
    expect(shoes).toEqual([{ keys: ['AB1234100', 'CD5678200'], sku: 'AB1234-100/CD5678-200', name: 'Two codes' }]);
    // 2 on hand in size 10 against 1 + 1 on the two listings: the same. Size 11 is on Shopify only.
    const r = D.ledgerShopifyDiff({ shoes, stock: [{ onHand: [{ size: '10', n: 2 }], committed: [] }], variants });
    expect(brief(r.rows)).toEqual(['11:only_shopify:1']);
    // A GS pair received as men's ties its original code to the code it is sold under.
    expect(D.diffShoes([{ sku: 'MEN123-001', osku: 'GS1234-001', name: 'x', n: 1 }], [], [])[0].keys).toEqual(['GS1234001', 'MEN123001']);
    // A style only an order names is a shoe too.
    expect(D.diffShoes([], [], ['QQ1111222'])).toEqual([{ keys: ['QQ1111222'], sku: 'QQ1111222', name: '' }]);
  });

  test('the size is the number only: 10M is 10, 10.5 is not 10', () => {
    expect(one({ onHand: [{ size: '10M', n: 1 }, { size: '9W', n: 1 }], variants: [v('AB1234-100', '10', 1), v('AB1234-100', '9', 1)] }).rows).toEqual([]);
    expect(one({ onHand: [{ size: '7', n: 2 }], variants: [v('AB1234-100', '7Y', 1), v('AB1234-100', '7W', 1)] }).rows).toEqual([]);
    const r = one({ onHand: [{ size: '10', n: 1 }], variants: [v('AB1234-100', '10.5', 1)] });
    expect(brief(r.rows)).toEqual(['10.5:only_shopify:1', '10:not_on_shopify:-1']);
    // What has no size number, or no style code, is counted apart and never compared.
    const odd = one({ onHand: [{ size: 'XL', n: 2 }], variants: [v('AB1234-100', 'Default Title', 5), v(null, '10', 3), v('AB1234-100', '10', 0)] });
    expect(odd.rows).toEqual([]);
    expect(odd.skipped).toEqual({ noStyle: 1, noStylePairs: 3, noSize: 1, noSizePairs: 5, ourNoSize: 2 });
  });

  test('a draft or archived listing sells nothing', () => {
    const r = one({ onHand: [{ size: '10', n: 2 }], variants: [v('AB1234-100', '10', 2, { status: 'DRAFT' })] });
    expect(r.rows[0]).toMatchObject({ kind: 'less', shopify: 0, diff: -2, listing: 'inactive', status: 'DRAFT', inactive_qty: 2 });
    expect(r.rows[0].reason).toContain('The Shopify listing of this shoe is a draft, so nobody can buy this size (the listing holds 2).');
    expect(one({ onHand: [{ size: '10', n: 1 }], variants: [v('AB1234-100', '10', 1, { status: 'ARCHIVED' })] }).rows[0].reason).toContain('is archived');
    // An active listing beside an archived copy: the active one is the quantity.
    expect(one({ onHand: [{ size: '10', n: 1 }], variants: [v('AB1234-100', '10', 5, { status: 'ARCHIVED' }), v('AB1234-100', '10', 1)] }).rows).toEqual([]);
    // A draft we hold no pair of is not a difference.
    expect(one({ variants: [v('AB1234-100', '10', 3, { status: 'DRAFT' })] }).rows).toEqual([]);
  });

  test('order, filters, search and the CSV', () => {
    const variants = [v('AB1234-100', '8', 1), v('AB1234-100', '9', 5), v('AB1234-100', '10', 1), v('AB1234-100', '11', 0)];
    const r = one({ onHand: [{ size: '9', n: 1 }, { size: '10', n: 3 }, { size: '11', n: 9 }, { size: '12', n: 1 }], variants });
    // Shopify higher first, largest first; then Shopify lower, largest first.
    expect(brief(r.rows)).toEqual(['9:more:4', '8:only_shopify:1', '11:less:-9', '10:less:-2', '12:not_on_shopify:-1']);
    expect(r.totals).toEqual({ compared: 5, differ: 5, more: { sizes: 2, pairs: 5 }, less: { sizes: 3, pairs: 12 }, not_on_shopify: { sizes: 1, pairs: 1 }, only_shopify: { sizes: 1, pairs: 1 } });
    const f = (filter, q = '') => brief(D.filterDiff(r.rows, { filter, q }));
    expect(f('more')).toEqual(['9:more:4', '8:only_shopify:1']);
    expect(f('less')).toEqual(['11:less:-9', '10:less:-2', '12:not_on_shopify:-1']);
    expect(f('not_on_shopify')).toEqual(['12:not_on_shopify:-1']);
    expect(f('only_shopify')).toEqual(['8:only_shopify:1']);
    expect(f('nonsense')).toHaveLength(5);
    expect(f('all', 'ab1234 100')).toHaveLength(5);
    expect(f('all', 'AB1234100')).toHaveLength(5);
    expect(f('all', 'test SHOE')).toHaveLength(5);
    expect(f('all', 'CD5678')).toEqual([]);
    const csv = D.diffCsv(D.filterDiff(r.rows, { filter: 'more' })).split('\r\n');
    expect(csv).toHaveLength(3);
    expect(csv[0]).toBe('SKU,Shoe,Size,On hand,Committed,Available,Shopify quantity,Difference (Shopify less Available),What differs,What it means and what to do');
    // The sentence holds a comma, so it is quoted.
    expect(csv[1]).toBe('AB1234-100,Test shoe,9,1,0,1,5,4,Shopify shows more,"Shopify can sell 4 pairs more than we have available. Count this size on the shelf. If our count is right, lower the quantity on Shopify."');
  });

  test('how old Shopify\u2019s figures are comes from the Shopify Listings re-read', () => {
    const now = Date.parse('2026-12-29T12:00:00Z');
    expect(shopifyAge({ state: 'done', at: '2026-12-29T11:40:00Z', truncated: false }, null, now)).toMatchObject({ readAt: '2026-12-29T11:40:00Z', running: false, failed: null, truncated: false });
    expect(shopifyAge({ state: 'running', startedAt: '2026-12-29T11:59:00Z', prev: { at: '2026-12-29T11:30:00Z' } }, null, now)).toMatchObject({ readAt: '2026-12-29T11:30:00Z', running: true });
    // A "running" record from a process that died is not running.
    expect(shopifyAge({ state: 'running', startedAt: '2026-12-29T10:00:00Z', prev: { at: '2026-12-29T09:30:00Z' } }, null, now).running).toBe(false);
    expect(shopifyAge({ state: 'failed', error: 'boom', lastGood: '2026-12-29T09:00:00Z' }, null, now)).toMatchObject({ readAt: '2026-12-29T09:00:00Z', failed: 'boom' });
    expect(shopifyAge(null, null, now)).toMatchObject({ readAt: null, running: false, failed: null });
  });
});

// ── The same on real rows: our pairs through the ledger's own read, Shopify's stored copy ──
const N = String(Date.now()).slice(-7);
const A = `DA${N}-100`; const B1 = `DB${N}-200`; const B2 = `DC${N}-300`; const DR = `DD${N}-400`; const ONLY = `DE${N}-500`;
const NONE = `DF${N}-600`; const MEN = `DG${N}-700`; const GS = `DH${N}-800`;
const OID = `98${N}`;
const VID = `gid://shopify/ProductVariant/e2e-diff-${N}-`;
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const WH = { uid: 'e2e-wh', username: 'e2e_wh', name: 'E2E Warehouse', role: 'warehouse' };
const PH = { uid: 'e2e-ph', username: 'e2e_ph', name: 'E2E PH', role: 'ph_team' };
const ADMIN = { uid: 'admin', username: 'admin', name: 'Alex', role: 'admin' };
const auth = (u) => ({ authorization: `Bearer ${signToken(u)}`, 'content-type': 'application/json' });
const mine = (rows) => rows.filter((r) => r.keys.some((k) => k.includes(N)));

test.describe('our count against Shopify: in the database', () => {
  test.describe.configure({ mode: 'serial' });
  const batches = {};
  test.beforeAll(async () => {
    for (const kind of ['receiving', 'boxes']) {
      [batches[kind]] = await q(`INSERT INTO batches (kind, origin, status, created_by, committed_at) VALUES ($1, 'E2E ledger diff', 'committed', 'e2e', now()) RETURNING id`, [kind]);
    }
    let n = 0;
    const mk = (over = {}) => {
      const it = { kind: 'receiving', sku: A, size: '10', status: 'in_stock', pre: false, wait: null, goat: false, osku: null, osize: null, ...over };
      n += 1;
      return q(`INSERT INTO items (vin, batch_id, name, sku, size, status, with_box, source, created_by, pre_sell, waitlist_until, goat_only, original_sku, original_size)
                VALUES ($1,$2,'E2E diff shoe',$3,$4,$5,true,'manual','e2e',$6,$7,$8,$9,$10)`,
        [`SBM-990505-${N.slice(-5)}${String(n).padStart(2, '0')}`, batches[it.kind].id, it.sku, it.size, it.status, it.pre, it.wait, it.goat, it.osku, it.osize]);
    };
    // Shoe A. Size 10: 2 on hand ("10" and "10M"), and 3 more that are NOT on hand (empty box, pre-sell, waitlist).
    await mk(); await mk({ size: '10M', status: 'needs_shelf' }); await mk({ kind: 'boxes' }); await mk({ pre: true }); await mk({ wait: '2099-01-01T00:00:00Z' });
    await mk({ size: '10.5' });                       // 1 on hand, Shopify says 3
    await mk({ size: '11', goat: true });             // GOAT-only: not on hand, Shopify 0
    await mk({ size: '9' });                          // 1 on hand, 1 on an order
    await mk({ size: '12' }); await mk({ size: '12' }); // the listing has no size 12
    await mk({ size: '8' }); await mk({ size: '8', status: 'sold' });   // Shopify says 0: we show more
    // One shoe under two codes; a draft listing; a shoe with no listing; a GS pair received as men's.
    await mk({ sku: `${B1}/${B2}`, size: '8' }); await mk({ sku: `${B1}/${B2}`, size: '8' });
    await mk({ sku: DR, size: '7' });
    await mk({ sku: NONE, size: '9' });
    await mk({ sku: MEN, size: '7', osku: GS, osize: '7Y' });
    const listing = [
      [A, '10', 2], [A, '10.5', 3], [A, '11', 0], [A, '9', 0], [A, '8', 0], [A, '13', 4],
      [B1, '8', 1], [B2, '8', 1], [DR, '7', 1, 'DRAFT'], [ONLY, '6', 2], [MEN, '7', 1],
    ];
    for (const [i, [style, size, qty, status = 'ACTIVE']] of listing.entries()) {
      await q(`INSERT INTO shopify_listing_variants (variant_id, product_id, product_title, status, sku, size, qty, style)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [`${VID}${i}`, `gid://shopify/Product/e2e-diff-${style}`, `E2E diff shoe (${style})`, status, `9${N}${i}`, size, qty, style]);
    }
    // One pair of A, size 9, on an order that is waiting to ship.
    const START = '2026-12-20T00:00:00Z';
    const snapshot = {
      id: `${OID}1`, name: '#e2e-diff', platformOrderNo: 'E2E-DIFF-1', trackings: [], platform: 'ebay', createdAt: '2026-12-21T10:00:00Z', updatedAt: '2026-12-21T10:00:05Z', cancelledAt: null,
      lines: [{ id: 'L1', title: `E2E diff shoe (${A})`, variantTitle: '9', sku: '1', quantity: 1, currentQuantity: 1 }],
    };
    expect((await DB.applyOrderLedger({ id: `${OID}1`, snapshot, start: START, styleOf: styleFromTitle })).applied).toBe(true);
  });
  test.afterAll(async () => {
    await q('DELETE FROM order_ledger_orders WHERE shopify_order_id LIKE $1', [`${OID}%`]);
    await q('DELETE FROM order_units WHERE shopify_order_id LIKE $1', [`${OID}%`]);
    await q('DELETE FROM shopify_listing_variants WHERE variant_id LIKE $1', [`${VID}%`]);
    const ids = Object.values(batches).map((b) => b.id);
    await q('DELETE FROM items WHERE batch_id = ANY($1)', [ids]);
    await q('DELETE FROM batches WHERE id = ANY($1)', [ids]);
    await pool.end();
  });

  test('one read of the whole store gives the rows, and only the rows that differ', async () => {
    const r = await readLedgerShopifyDiff();
    const rows = mine(r.rows);
    const pick = (sku, size) => rows.find((x) => x.sku === sku && x.size === size);
    expect(rows.map((x) => `${x.sku} ${x.size} ${x.kind} ${x.diff}`).sort()).toEqual([
      `${A} 10.5 more 2`, `${A} 12 not_on_shopify -2`, `${A} 13 only_shopify 4`, `${A} 8 less -1`,
      `${DR} 7 less -1`, `${NONE} 9 not_on_shopify -1`, `${ONLY} 6 only_shopify 2`,
    ].sort());
    // Size 10: "10" and "10M" are 2 on hand; the empty box, the pre-sell and the waitlisted pair are not. Shopify 2: no row.
    expect(pick(A, '10')).toBeUndefined();
    // Size 9: 1 on hand, 1 on an order, Available 0, Shopify 0. Size 11: GOAT-only only. Neither is a row.
    expect(pick(A, '9')).toBeUndefined();
    expect(pick(A, '11')).toBeUndefined();
    expect(pick(A, '10.5')).toMatchObject({ on_hand: 1, committed: 0, available: 1, shopify: 3, name: 'E2E diff shoe' });
    expect(pick(A, '12')).toMatchObject({ on_hand: 2, shopify: 0, listing: 'no_size' });
    expect(pick(DR, '7')).toMatchObject({ listing: 'inactive', status: 'DRAFT', inactive_qty: 1 });
    expect(pick(NONE, '9')).toMatchObject({ listing: 'no_listing' });
    expect(pick(ONLY, '6')).toMatchObject({ on_hand: 0, name: `E2E diff shoe (${ONLY})` });
    // The two-code shoe (2 on hand, 1 + 1 on Shopify) and the GS pair (counted once, under the code it is sold as) are equal.
    expect(rows.some((x) => x.keys.includes(`DB${N}200`) || x.keys.includes(`DG${N}700`) || x.keys.includes(`DH${N}800`))).toBe(false);
    expect(r.shopify).toHaveProperty('readAt');
    expect(r.ms).toBeLessThan(5000);
  });

  test('the ledger says why a pair is not on hand, per size', async () => {
    const [s] = await DB.orderLedgerStockMany([{ keys: [`DA${N}100`] }]);
    const by = (size) => s.heldSizes.filter((h) => h.size === size).map((h) => `${h.why}:${h.n}`).sort();
    expect(by('10')).toEqual(['pre_sell:1', 'waitlist:1']);
    expect(by('11')).toEqual(['goat_only:1']);
    expect(s.held.reduce((n, h) => n + h.n, 0)).toBe(s.heldSizes.reduce((n, h) => n + h.n, 0));
    expect(s.committed).toEqual([{ size_key: '9', n: 1 }]);
  });

  test('the API: admins only, a filter and a search, and it never writes', async ({ request }) => {
    const get = (u, qs = '') => request.get(`/api/order-ledger-diff${qs}`, { headers: auth(u) });
    expect((await get(WH)).status()).toBe(403);
    expect((await get(PH)).status()).toBe(403);
    expect((await request.get('/api/order-ledger-diff')).status()).toBe(401);
    expect((await request.post('/api/order-ledger-diff', { headers: auth(ADMIN), data: {} })).status()).toBe(405);
    const before = await q('SELECT variant_id, qty, updated_at FROM shopify_listing_variants WHERE variant_id LIKE $1 ORDER BY 1', [`${VID}%`]);
    const all = await (await get(ADMIN, `?q=${N}`)).json();
    expect(all).toMatchObject({ ok: true, filter: 'all', q: N, count: 7, pairs: 13, limit: 300 });
    expect(all.totals.differ).toBeGreaterThanOrEqual(7);
    expect(all.rows.map((r) => r.diff)).toEqual([4, 2, 2, -2, -1, -1, -1]);
    const more = await (await get(ADMIN, `?q=${N}&filter=more`)).json();
    expect(more.rows.map((r) => r.kind).sort()).toEqual(['more', 'only_shopify', 'only_shopify']);
    expect((await (await get(ADMIN, `?q=${N}&filter=not_on_shopify`)).json()).count).toBe(2);
    expect((await (await get(ADMIN, `?q=${N}&filter=only_shopify&all=1`)).json()).rows).toHaveLength(2);
    // The search reads one code of a two-code shoe as that shoe (which is equal, so nothing).
    expect((await (await get(ADMIN, `?q=${B2}`)).json()).count).toBe(0);
    expect(await q('SELECT variant_id, qty, updated_at FROM shopify_listing_variants WHERE variant_id LIKE $1 ORDER BY 1', [`${VID}%`])).toEqual(before);
  });

  test('the page: an admin sees the section, a filter narrows it, and a refresh keeps the view', async ({ page }) => {
    await loginAs(page, 'admin');
    await page.goto(`/order-ledger?dq=${N}`);
    const box = page.getByTestId('ledger-shopify-diff');
    await expect(box.getByRole('heading', { name: 'Our count against Shopify\u2019s' })).toBeVisible();
    await expect(box.getByText('Nothing is changed on Shopify, and no pair is changed.')).toBeVisible();
    await expect(box.getByTestId('lsd-age')).toContainText('Shopify');
    await expect(box.getByTestId('lsd-totals')).toContainText('Shopify shows more than we can sell in');
    await expect(box.getByTestId('lsd-row')).toHaveCount(7);
    // Shopify higher comes first.
    await expect(box.getByTestId('lsd-row').first()).toContainText(A);
    await expect(box.getByTestId('lsd-row').first()).toContainText('+4');
    await box.getByTestId('lsd-filter-not_on_shopify').click();
    await expect(box.getByTestId('lsd-row')).toHaveCount(2);
    await expect(box.getByTestId('lsd-table')).toContainText('The Shopify listing of this shoe has no size 12');
    await expect(page).toHaveURL(/diff=not_on_shopify/);
    await page.reload();
    await expect(page.getByTestId('ledger-shopify-diff').getByTestId('lsd-row')).toHaveCount(2);
    await expect(page.getByTestId('lsd-filter-not_on_shopify')).toHaveAttribute('aria-pressed', 'true');
    // The search is a form: a word that matches nothing says so in a sentence.
    await page.getByLabel('Search this list by SKU or shoe name').fill('NOSUCHSHOE99');
    await page.getByTestId('ledger-shopify-diff').getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByTestId('lsd-empty')).toHaveText('No difference matches "NOSUCHSHOE99" with this filter.');
  });

  test('the page says in a sentence that Committed is 0 while the ledger has not started', async ({ page }) => {
    // The start setting is never touched: the answer is changed on its way to the page.
    await page.route('**/api/order-ledger-diff**', async (route) => {
      try {
        const res = await route.fetch();
        const body = await res.json();
        await route.fulfill({ response: res, json: { ...body, start: null, shopify: { ...body.shopify, readAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), running: false } } });
      } catch { /* the page moved on before this answer came back */ }
    });
    await loginAs(page, 'admin');
    await page.goto(`/order-ledger?dq=${N}`);
    const box = page.getByTestId('ledger-shopify-diff');
    await expect(box.getByTestId('lsd-dormant')).toContainText('The order ledger has not started, so Committed is 0 for every shoe.');
    await expect(box.getByText('These figures are 3 days old, so the list below can be wrong.')).toBeVisible();
    await expect(box.getByTestId('lsd-row')).toHaveCount(7);
    // A second read of the list can still be on its way when the test ends; let it go quietly.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });
});
