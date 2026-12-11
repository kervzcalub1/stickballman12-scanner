// Shopify orders in real time (docs/context/shopify.md "Orders in real time"): an orders/* webhook
// queues the order, which is read by id and saved to both stored copies. In-process, no Shopify.
import { test, expect } from '@playwright/test';
import { routeShopifyWebhook } from '../api/shopify/webhook.js';
import * as H from '../api/_lib/shopify-orders-hook.js';

const gid = (n) => `gid://shopify/Order/${n}`;
const stockx = (n) => ({
  id: gid(n), name: `06-B1P9GP5N4${n}`, createdAt: '2026-12-11T15:00:00Z', updatedAt: '2026-12-11T15:00:05Z', cancelledAt: null,
  app: { name: 'StockX' }, customAttributes: [{ key: 'StockX Order Number', value: `06-B1P9GP5N4${n}` }],
  lineItems: { edges: [{ node: { title: 'Jordan 4 Retro (IO2463-102)', variantTitle: '10', sku: '1' } }] }, fulfillments: [],
});
const poizon = (n) => ({ id: gid(n), name: `#5${n}`, createdAt: '2026-12-11T15:00:00Z', updatedAt: '2026-12-11T15:00:05Z', app: { name: 'POIZON' }, lineItems: { edges: [] }, fulfillments: [] });

function fakeIO(orders, over = {}) {
  const calls = { read: [], full: [], index: [], poizon: [] };
  const io = {
    enabled: () => true,
    read: async (ids) => { calls.read.push(ids); return { ok: true, orders: ids.map((i) => orders[i]).filter(Boolean) }; },
    full: async (ids) => { calls.full.push(ids); return { ok: true, orders: ids.map((i) => ({ ...orders[i], lineItems: { edges: [{ node: { title: 'Shoe', quantity: 1, variantTitle: '9', sku: 'S' } }] } })) }; },
    saveIndex: async (rows) => { calls.index.push(...rows); return rows.length; },
    savePoizon: async (rows) => { calls.poizon.push(...rows); return rows.length; },
    ...over,
  };
  return { io, calls };
}

test.describe('Shopify orders webhook', () => {
  test('the order id comes from the body, either way Shopify writes it', () => {
    expect(H.orderGid({ id: 820982911946154500, admin_graphql_api_id: gid(77) })).toBe(gid(77));
    expect(H.orderGid({ id: 55 })).toBe(gid(55));
    expect(H.orderGid({ id: 'abc' })).toBe(null);
    expect(H.orderGid({ admin_graphql_api_id: 'gid://shopify/Product/1' })).toBe(null);
    expect(H.orderGid(null)).toBe(null);
  });

  test('the route queues orders/create and orders/updated, and nothing else', async () => {
    const seen = [];
    const hook = { orderChanged: (b) => { seen.push(b.id); return true; } };
    expect(await routeShopifyWebhook('orders/create', { id: 1 }, hook)).toEqual({ order: 'queued' });
    expect(await routeShopifyWebhook('orders/updated', { id: 1 }, hook)).toEqual({ order: 'queued' });
    expect(await routeShopifyWebhook('orders/delete', { id: 1 }, hook)).toEqual({ ignored: true });
    expect(seen).toEqual([1, 1]);
    // A hook without the order half (the older tests' stand-ins) is untouched, and a throw never escapes.
    expect(await routeShopifyWebhook('orders/create', { id: 1 }, {})).toEqual({ ignored: true });
    expect(await routeShopifyWebhook('orders/create', { id: 1 }, { orderChanged: () => { throw new Error('x'); } })).toEqual({ order: 'ignored' });
  });

  test('off on this machine: the real hook queues nothing', async () => {
    expect(H.shopifyOrdersHookEnabled({})).toBe(false);
    expect(H.shopifyOrdersHookEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
    expect(H.shopifyOrdersHookEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', SHOPIFY_ORDERS_HOOK: 'off' })).toBe(false);
    expect(H.shopifyOrdersHookEnabled({ SHOPIFY_ORDERS_HOOK: 'on' })).toBe(true);
    expect(H.queueShopifyOrder({ id: 9 }, { enabled: () => false })).toBe(false);
  });

  test('queued orders are read once by id and saved to both copies', async () => {
    const orders = { [gid(1)]: stockx(1), [gid(2)]: poizon(2) };
    const { io, calls } = fakeIO(orders);
    // The same order three times in its first seconds (created, paid, attributes) = one read.
    expect(H.queueShopifyOrder({ id: 1 }, io)).toBe(true);
    expect(H.queueShopifyOrder({ admin_graphql_api_id: gid(1) }, io)).toBe(true);
    expect(H.queueShopifyOrder({ id: 1 }, io)).toBe(true);
    expect(H.queueShopifyOrder({ id: 2 }, io)).toBe(true);
    expect(H.queueShopifyOrder({ id: 'nope' }, io)).toBe(false);
    await H.flushShopifyOrders(io);
    expect(calls.read).toEqual([[gid(1), gid(2)]]);
    expect(calls.index.map((r) => [r.shopify_order_id, r.platform])).toEqual([['1', 'stockx']]);   // POIZON is not a bot platform
    expect(calls.full).toEqual([[gid(2)]]);                                                        // only POIZON's are read in full
    expect(calls.poizon.map((r) => r.order_no)).toEqual(['52']);
    expect(H.shopifyOrdersHookStats().queued).toBe(0);
  });

  test('a failed read is logged and dropped: the timed sync is the backstop', async () => {
    const { io, calls } = fakeIO({}, { read: async () => ({ error: 'Shopify is busy', code: 'throttled' }) });
    H.queueShopifyOrder({ id: 3 }, io); H.queueShopifyOrder({ id: 4 }, io);
    await H.flushShopifyOrders(io);
    expect(calls.index).toEqual([]);
    expect(H.shopifyOrdersHookStats().queued).toBe(0);
    expect(H.shopifyOrdersHookStats().lastError).toBe('Shopify is busy');
    expect(await H.saveShopifyOrders([gid(3)], io)).toEqual({ error: 'Shopify is busy', code: 'throttled' });
  });

  test('the subscriptions go to the address Shopify already posts to; only what is missing is made', async () => {
    const uri = 'https://example.test/api/shopify/webhook';
    const saved = [];
    const made = [];
    const io = {
      subs: async () => ({ subs: [{ topic: 'INVENTORY_LEVELS_UPDATE', uri }, { topic: 'PRODUCTS_UPDATE', uri: 'https://other.test/hook' }] }),
      ensure: async (u, topics) => { made.push([u, topics]); return { ok: true, ids: { ORDERS_CREATE: 'a', ORDERS_UPDATED: 'b' }, created: ['ORDERS_UPDATED'] }; },
      save: async (k, v) => { saved.push([k, JSON.parse(v)]); },
    };
    expect(await H.ensureShopifyOrdersHook(io)).toEqual({ ok: true, uri, created: ['ORDERS_UPDATED'] });
    expect(made).toEqual([[uri, ['ORDERS_CREATE', 'ORDERS_UPDATED']]]);
    expect(saved[0][1]).toMatchObject({ on: true, uri, created: ['ORDERS_UPDATED'] });
    // Nothing registered yet: the configured address, https only; none = a plain reason, no subscription.
    const none = { subs: async () => ({ subs: [] }) };
    expect(await H.shopifyOrdersHookUri(none, { APP_URL: 'https://app.test/' })).toEqual({ uri: 'https://app.test/api/shopify/webhook' });
    expect((await H.shopifyOrdersHookUri(none, { APP_URL: 'http://localhost:5173' })).error).toMatch(/No address/);
  });
});
