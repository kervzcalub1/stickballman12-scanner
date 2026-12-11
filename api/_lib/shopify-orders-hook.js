// Shopify orders, the moment they change (docs/context/shopify.md "Orders in real time").
//
// Two stored copies of Shopify orders were kept current only by a timer: the cancellations order
// index (every 5 min) and POIZON orders (every 10 min). Shopify can also TELL us: an orders/create
// or orders/updated webhook lands on api/shopify/webhook.js, which hands the order here.
//
//   webhook → queue the order id → a few seconds later read those orders BY ID → save both copies
//
// - Read by id, not from the webhook body: the body is REST (no channel name, no app name — the
//   two things both copies are keyed on), and a read by id has no search-index lag.
// - Coalesced: one order gets several pushes in its first seconds (created, paid, the connector's
//   attributes), so ids wait FLUSH_MS and are read once, 50 at a time.
// - The timed syncs stay exactly as they were. A webhook is "at least once, usually": a missed or
//   failed one is picked up by the next timed run, and nothing here touches their cursors.
// - Read-only on Shopify, except making the two webhook subscriptions themselves.
//
// On wherever a timed order sync is on (production by default); SHOPIFY_ORDERS_HOOK=on|off overrides.
import { dbConfigured, setSetting, upsertShopifyOrderIndex, upsertPoizonOrders } from './db.js';
import { shopifyConfigured, shopifyOrdersIndexByIds, shopifyOrdersByIds, shopifyWebhookSubs, shopifyEnsureWebhooks } from './shopify.js';
import { orderIndexRow, shopifyOrderIndexWorkerEnabled } from './shopify-order-index.js';
import { isPoizonOrder, poizonOrderRow } from './poizon-orders.js';
import { poizonOrdersWorkerEnabled } from './poizon-orders-worker.js';

export const ORDER_TOPICS = ['ORDERS_CREATE', 'ORDERS_UPDATED'];
const STATE_KEY = 'shopify_orders_hook';
const FLUSH_MS = 3000;
const BATCH = 50;
const MAX_QUEUED = 5000;      // a stop, not a target: past it the timed syncs carry the rest
const RECHECK_MS = 6 * 60 * 60 * 1000;

export function shopifyOrdersHookEnabled(env = process.env) {
  const flag = String(env.SHOPIFY_ORDERS_HOOK || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return shopifyOrderIndexWorkerEnabled(env) || poizonOrdersWorkerEnabled(env);
}

/** A webhook body's order → its GraphQL id, or null. */
export function orderGid(body) {
  const g = String(body?.admin_graphql_api_id || '').trim();
  if (/^gid:\/\/shopify\/Order\/\d+$/.test(g)) return g;
  const n = String(body?.id ?? '').trim();
  return /^\d+$/.test(n) ? `gid://shopify/Order/${n}` : null;
}

export const IO = {
  enabled: () => shopifyOrdersHookEnabled() && shopifyConfigured() && dbConfigured(),
  read: shopifyOrdersIndexByIds, full: shopifyOrdersByIds,
  saveIndex: upsertShopifyOrderIndex, savePoizon: upsertPoizonOrders,
};

/**
 * Read these orders now and save them to both copies. → { ok, read, index, poizon } | { error }
 * Pure but for `io` (tested with stand-ins in e2e/shopify-orders-hook.spec.js).
 */
export async function saveShopifyOrders(ids, io = IO) {
  const r = await io.read(ids);
  if (r.error) return { error: r.error, code: r.code };
  const rows = r.orders.map(orderIndexRow).filter((x) => x && x.shopify_order_id);
  const index = rows.length ? await io.saveIndex(rows) : 0;
  let poizon = 0;
  const pz = r.orders.filter(isPoizonOrder).map((o) => o.id);
  if (pz.length) {
    const f = await io.full(pz);
    if (f.error) return { error: f.error, code: f.code, read: r.orders.length, index };
    const prow = f.orders.filter(isPoizonOrder).map(poizonOrderRow).filter((x) => x.shopify_order_id && x.order_no);
    if (prow.length) poizon = await io.savePoizon(prow);
  }
  return { ok: true, read: r.orders.length, index, poizon };
}

const pending = new Set();
let timer = null;
let flushing = null;
const stats = { received: 0, saved: 0, failed: 0, lastAt: null, lastError: null };
export const shopifyOrdersHookStats = () => ({ ...stats, queued: pending.size });

/** Called by the webhook. Never throws, never waits. → true when the order was queued. */
export function queueShopifyOrder(body, io = IO) {
  const id = orderGid(body);
  if (!id || !io.enabled()) return false;
  stats.received += 1;
  if (pending.size >= MAX_QUEUED && !pending.has(id)) return false;
  pending.add(id);
  if (!timer && !flushing) { timer = setTimeout(() => { timer = null; flushShopifyOrders(io); }, FLUSH_MS); timer.unref?.(); }
  return true;
}

/** Work the queue to empty. One run at a time; ids that arrive meanwhile are taken by the same run. */
export function flushShopifyOrders(io = IO) {
  if (flushing) return flushing;
  flushing = (async () => {
    while (pending.size) {
      const ids = [...pending].slice(0, BATCH);
      for (const id of ids) pending.delete(id);
      try {
        const out = await saveShopifyOrders(ids, io);
        if (out.error) { stats.failed += ids.length; stats.lastError = out.error; console.error('[shopify-orders-hook]', out.error); if (out.code === 'throttled' || out.code === 'unauthorized') { pending.clear(); break; } }
        else { stats.saved += out.read; stats.lastAt = new Date().toISOString(); }
      } catch (e) { stats.failed += ids.length; stats.lastError = e.message; console.error('[shopify-orders-hook]', e.message); }
    }
  })().finally(() => { flushing = null; });
  return flushing;
}

// ── The subscriptions ──
// Made by the server itself, and checked again every 6 hours: Shopify drops a subscription whose
// endpoint kept failing, and nothing else here would put it back. The address is the one Shopify
// already posts our stock / product webhooks to (so no setting to get wrong); APP_URL / PUBLIC_URL /
// APP_BASE_URL only when there is none yet.
const HOOK_PATH = '/api/shopify/webhook';
export async function shopifyOrdersHookUri(io = { subs: shopifyWebhookSubs }, env = process.env) {
  const cur = await io.subs('', ['INVENTORY_LEVELS_UPDATE', 'PRODUCTS_UPDATE', ...ORDER_TOPICS]);
  if (cur.error) return { error: cur.error };
  const known = (cur.subs || []).map((s) => String(s.uri || '')).find((u) => /^https:\/\//.test(u) && u.replace(/\/+$/, '').endsWith(HOOK_PATH));
  if (known) return { uri: known };
  const base = String(env.APP_URL || env.PUBLIC_URL || env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https:\/\//.test(base)) return { uri: `${base}${HOOK_PATH}` };
  return { error: 'No address to send order webhooks to: no Shopify webhook is registered yet and APP_URL is not set.' };
}

export async function ensureShopifyOrdersHook(io = { subs: shopifyWebhookSubs, ensure: shopifyEnsureWebhooks, save: setSetting }) {
  const at = new Date().toISOString();
  const where = await shopifyOrdersHookUri(io);
  if (where.error) { await io.save(STATE_KEY, JSON.stringify({ on: false, error: where.error, at }), 'auto').catch(() => {}); return where; }
  const hook = await io.ensure(where.uri, ORDER_TOPICS);
  if (hook.error) { await io.save(STATE_KEY, JSON.stringify({ on: false, uri: where.uri, error: hook.error, at }), 'auto').catch(() => {}); return { error: hook.error }; }
  // Written only when something was made: app_settings is a live table, and a 6-hourly "still there" is not news.
  if (hook.created.length) await io.save(STATE_KEY, JSON.stringify({ on: true, uri: where.uri, ids: hook.ids, created: hook.created, at }), 'auto').catch(() => {});
  return { ok: true, uri: where.uri, created: hook.created };
}

let started = false;
export function startShopifyOrdersHook() {
  if (started || !shopifyOrdersHookEnabled()) return;
  started = true;
  console.log('[shopify-orders-hook] on: Shopify orders are saved as they change (the timed syncs stay on)');
  const run = async () => {
    try {
      if (!shopifyConfigured() || !dbConfigured()) return;
      const out = await ensureShopifyOrdersHook();
      if (out.error) console.error('[shopify-orders-hook] subscriptions:', out.error);
      else if (out.created.length) console.log(`[shopify-orders-hook] subscribed ${out.created.join(', ')} → ${out.uri}`);
    } catch (e) { console.error('[shopify-orders-hook] subscriptions:', e.message); }
  };
  setTimeout(() => { run(); setInterval(run, RECHECK_MS).unref?.(); }, 2 * 60_000).unref?.();
}
