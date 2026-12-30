// The order ledger — intake (docs/context/order-ledger.md).
//
//   orders/* webhook ─┐
//   catch-up (5 min) ─┴→ order_ledger_queue → read by id → reconcile → order_ledger_orders / order_units
//
// Built BESIDE shopify_order_index and its hook, which stay as they are: that copy reads 5 lines,
// drops web-store and POIZON orders, is pruned at 75 days and queues in memory. This one reads
// every line of every order and its queue is a table. Read-only on Shopify.
//
// On where the order index worker is on (production); ORDER_LEDGER=on|off overrides. Nothing is
// recorded until an admin sets the go-live cut-off (app_settings.order_ledger_start).
import {
  dbConfigured, getSetting, setSetting, setSettingIf, enqueueOrderLedger, claimOrderLedger, doneOrderLedger,
  failOrderLedger, releaseOrderLedger, knownOrderLedgerIds, applyOrderLedger, ORDER_LEDGER_START_KEY, ORDER_LEDGER_SYNC_KEY,
} from './db.js';
import { shopifyConfigured, shopifyLedgerOrdersByIds, shopifyLedgerChangedPage, styleFromTitle, shopifyWebhookSubs, shopifyEnsureWebhooks } from './shopify.js';
import { shopifyOrdersHookUri } from './shopify-orders-hook.js';
import { orderIndexRow, platformOfShopifyOrder, shopifyOrderIndexWorkerEnabled } from './shopify-order-index.js';
import { ledgerPlatform, intakeFrom } from '../../src/lib/orderLedger.js';

const BATCH = 50;
const MAX_BATCHES = 200;            // one pass: a stop, not a target
const MAX_PAGES = 40;               // one catch-up run: 10,000 orders, then it saves where it was
const OVERLAP_MS = 10 * 60_000;
const EVERY_MS = 5 * 60_000;
const DRAIN_MS = 60_000;
const KICK_MS = 3000;
// Not the order's fault: end the pass and count no try.
const STOPS = ['throttled', 'unauthorized', 'denied', 'config'];

/**
 * Does Scan Out tie each pair to its order? Where the ledger records orders (and only once its
 * start is set: api/scan-out.js asks that). ORDER_LEDGER_MATCH=on|off overrides, so the tests can
 * match against rows they make themselves without the intake running.
 */
export function orderLedgerMatching(env = process.env) {
  const flag = String(env.ORDER_LEDGER_MATCH || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return orderLedgerEnabled(env);
}

export function orderLedgerEnabled(env = process.env) {
  const flag = String(env.ORDER_LEDGER || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return shopifyOrderIndexWorkerEnabled(env);
}

const tail = (gid) => String(gid || '').split('/').pop();
const gidOf = (id) => `gid://shopify/Order/${id}`;

/** A read order (GraphQL node, every line) → what the rules and the table take. Pure. */
export function snapshotOf(node) {
  const platform = ledgerPlatform(node, platformOfShopifyOrder(node));
  const attrTracking = (node.customAttributes || []).find((a) => String(a?.key || '').toLowerCase() === 'tracking number')?.value;
  const trackings = [...new Set([...(node.fulfillments || []).flatMap((f) => (f.trackingInfo || []).map((t) => t.number)), attrTracking]
    .map((t) => String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')).filter((t) => t.length >= 8))];
  // An Alias order's own number is read straight off its attribute: the order index drops any number
  // of 4 to 6 digits as "our own #33938", and Alias has order numbers that short (730791, seen
  // 2026-12-29), which would otherwise never be read on Alias.
  const aliasNo = platform === 'alias' ? String((node.customAttributes || []).find((a) => a?.key === 'g_order_number')?.value ?? '').trim() : '';
  const platformOrderNo = aliasNo || orderIndexRow(node)?.number_texts?.[0]
    || (platform === 'poizon' ? String(node.name || '').replace(/^#/, '').trim() : null) || null;
  return {
    id: tail(node.id), name: String(node.name || '').trim(), platform, platformOrderNo, trackings,
    createdAt: node.createdAt || null, updatedAt: node.updatedAt || null, cancelledAt: node.cancelledAt || null,
    // Shopify's fulfilled mark (every pair of the order): reliable for the channels that write it,
    // never set for Alias / StockX orders (the platform read settles those).
    fulfillment: node.displayFulfillmentStatus || null, fulfilled: node.displayFulfillmentStatus === 'FULFILLED',
    carrier: (node.fulfillments || []).flatMap((f) => (f.trackingInfo || []).map((t) => t.company)).find(Boolean) || null,
    lines: (node.lineItems?.edges || []).map(({ node: l }) => ({
      id: tail(l.id), title: l.title, variantTitle: l.variantTitle, sku: l.sku, quantity: l.quantity, currentQuantity: l.currentQuantity,
    })),
  };
}

export async function orderLedgerStart() {
  const v = String((await getSetting(ORDER_LEDGER_START_KEY)) || '').trim();
  return v && !Number.isNaN(Date.parse(v)) ? v : null;
}

export async function readOrderLedgerSync() {
  try { return JSON.parse((await getSetting(ORDER_LEDGER_SYNC_KEY)) || 'null'); } catch { return null; }
}

/**
 * Set the cut-off. Not more than 24 hours in the past; once set, only with `replace`.
 * -> { ok, start } | { error, status }
 */
export async function setOrderLedgerStart({ start, replace = false, by = null, now = Date.now() }) {
  const text = String(start || '').trim();
  const t = Date.parse(text);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text) || Number.isNaN(t))
    return { status: 400, error: 'Send the start as a full date and time with its time zone, for example 2026-12-29T14:00:00Z.' };
  if (t < now - 24 * 60 * 60_000) return { status: 400, error: 'The start cannot be more than 24 hours in the past.' };
  const value = new Date(t).toISOString();
  if (replace) await setSetting(ORDER_LEDGER_START_KEY, value, by);
  else if (!(await setSettingIf(ORDER_LEDGER_START_KEY, value, null, by)))
    return { status: 409, error: 'The start is already set. To change it, send replace: true with the new start.' };
  return { ok: true, start: value };
}

// What the drain and the catch-up touch — swappable in tests (e2e/order-ledger.spec.js).
export const IO = {
  enabled: () => orderLedgerEnabled() && shopifyConfigured() && dbConfigured(),
  getStart: orderLedgerStart,
  enqueue: enqueueOrderLedger,
  claim: claimOrderLedger,
  done: doneOrderLedger,
  fail: failOrderLedger,
  release: releaseOrderLedger,
  read: shopifyLedgerOrdersByIds,
  apply: applyOrderLedger,
  known: knownOrderLedgerIds,
  page: shopifyLedgerChangedPage,
  getState: readOrderLedgerSync,
  setState: (s) => setSetting(ORDER_LEDGER_SYNC_KEY, JSON.stringify(s), 'auto'),
};

/** A webhook body → the order's number, or null. orders/edited nests it under order_edit. */
export function webhookOrderId(body) {
  const g = /^gid:\/\/shopify\/Order\/(\d+)$/.exec(String(body?.admin_graphql_api_id || '').trim());
  if (g) return g[1];
  const n = String(body?.order_edit?.order_id ?? body?.id ?? '').trim();
  return /^\d+$/.test(n) ? n : null;
}

let kickTimer = null;
/** Called by the webhook for every orders/* topic. Never throws, never waits. */
export function queueOrderLedger(topic, body, io = IO) {
  try {
    const id = webhookOrderId(body);
    if (!id || !io.enabled()) return false;
    Promise.resolve(io.enqueue([{ id, kind: topic === 'orders/delete' ? 'deleted' : 'changed' }]))
      .then((n) => {
        if (!n || io !== IO || kickTimer) return;
        kickTimer = setTimeout(() => { kickTimer = null; drainOrderLedger().catch((e) => console.error('[order-ledger]', e.message)); }, KICK_MS);
        kickTimer.unref?.();
      })
      .catch((e) => console.error('[order-ledger] queue', e.message));
    return true;
  } catch (e) { console.error('[order-ledger] queue', e.message); return false; }
}

// One claimed batch. → false when the pass must stop (Shopify busy / refused).
async function drainBatch(rows, start, io, out) {
  const apply = async (row, snapshot) => {
    try {
      await io.apply({ id: row.shopify_order_id, snapshot, start, styleOf: styleFromTitle });
      await io.done(row);
      out.saved += 1;
    } catch (e) {
      out.failed += 1;
      console.error('[order-ledger]', row.shopify_order_id, e.message);
      await io.fail(row, e.message);
    }
  };
  for (const row of rows.filter((r) => r.kind === 'deleted')) await apply(row, { deleted: true });

  const changed = rows.filter((r) => r.kind !== 'deleted');
  if (!changed.length) return true;
  let got;
  try { got = await io.read(changed.map((r) => gidOf(r.shopify_order_id))); } catch (e) { got = { error: e.message, code: 'error' }; }
  if (got.error) {
    out.error = got.error;
    if (STOPS.includes(got.code)) { await io.release(changed, got.error); return false; }
    for (const row of changed) { await io.fail(row, got.error); out.failed += 1; }
    return true;
  }
  const byId = new Map((got.orders || []).map((n) => [tail(n.id), n]));
  const broken = new Map((got.incomplete || []).map((x) => [tail(x.id), x.error]));
  const gone = changed.filter((r) => !byId.has(r.shopify_order_id) && !broken.has(r.shopify_order_id));
  // Shopify did not return it. For an order we hold that is NOT proof it was deleted: keep the
  // row and try again later, never free its pairs on a guess. One we never held has nothing to free.
  const held = new Set(gone.length ? await io.known(gone.map((r) => r.shopify_order_id)) : []);
  for (const row of changed) {
    const node = byId.get(row.shopify_order_id);
    if (node) await apply(row, snapshotOf(node));
    else if (broken.has(row.shopify_order_id)) { await io.fail(row, broken.get(row.shopify_order_id)); out.failed += 1; }
    else if (held.has(row.shopify_order_id)) { await io.fail(row, 'Shopify did not return this order.'); out.failed += 1; }
    else await io.done(row);
  }
  return true;
}

let draining = null;
/** Work the queue to empty. One run at a time in this process; other processes are kept out by the claim. */
export function drainOrderLedger(io = IO) {
  if (draining) return draining;
  draining = (async () => {
    const out = { saved: 0, failed: 0 };
    const start = await io.getStart();
    if (!start) return { ...out, skipped: 'no_start' };
    for (let i = 0; i < MAX_BATCHES; i += 1) {
      const rows = await io.claim(BATCH);
      if (!rows.length) break;
      if (!(await drainBatch(rows, start, io, out))) break;
    }
    return out;
  })().finally(() => { draining = null; });
  return draining;
}

/**
 * Queue every order changed since the cursor (less 10 minutes), to the last page. The cursor moves
 * only after a complete run; a run cut at the page cap, or stopped by an error, saves where it was.
 */
export async function catchUpOrderLedger(io = IO, { maxPages = MAX_PAGES, now = () => new Date().toISOString() } = {}) {
  const start = await io.getStart();
  if (!start) return { skipped: 'no_start' };
  const saved = (await io.getState()) || {};
  const prev = saved.start === start ? saved : {};   // a replaced cut-off starts over
  const resume = prev.resume || null;
  // Orders made up to LOOKBACK_DAYS before the start are taken in too: they may still be waiting to ship.
  const from = intakeFrom(start);
  const since = resume?.since || (prev.cursor ? new Date(Math.max(Date.parse(prev.cursor) - OVERLAP_MS, Date.parse(from))).toISOString() : from);
  const runAt = resume?.runAt || now();
  let after = resume?.after || null;
  let queued = 0; let pages = 0; let error = null; let code = null; let done = false;
  try {
    while (pages < maxPages && !done) {
      const r = await io.page(since, after);
      if (r.error) { error = r.error; code = r.code; break; }
      pages += 1;
      // Orders made before the look-back are ignored, unless already held (the start was moved later).
      const early = r.orders.filter((o) => !(Date.parse(o.createdAt) >= Date.parse(from))).map((o) => tail(o.id));
      const held = new Set(early.length ? await io.known(early) : []);
      const entries = r.orders.filter((o) => Date.parse(o.createdAt) >= Date.parse(from) || held.has(tail(o.id)))
        .map((o) => ({ id: tail(o.id), kind: 'changed' }));
      if (entries.length) queued += await io.enqueue(entries);
      after = r.next;
      done = !after;
    }
  } catch (e) { error = e.message; code = 'error'; }
  // A saved page position that Shopify will not take any more is dropped: the next run starts
  // again from the cursor. A busy or refused answer keeps it.
  const keepPlace = !done && after && (!error || STOPS.includes(code));
  await io.setState({
    start,
    cursor: done ? runAt : prev.cursor || null,
    lastAt: now(),
    complete: done,
    resume: keepPlace ? { since, after, runAt } : null,
    lastError: error,
  });
  return { ok: !error, queued, pages, complete: done, ...(error ? { error } : {}) };
}

// ── The deletion subscription ──
// A deleted order can no longer be read, so the catch-up never sees it: only Shopify's orders/delete
// push can release its pairs. orders/create + orders/updated are subscribed by shopify-orders-hook.js;
// this adds the one topic only the ledger needs, to the same address, and is checked again every
// 6 hours (Shopify drops a subscription whose endpoint kept failing).
export const LEDGER_TOPICS = ['ORDERS_DELETE'];
export async function ensureOrderLedgerHook(io = { subs: shopifyWebhookSubs, ensure: shopifyEnsureWebhooks }) {
  const where = await shopifyOrdersHookUri({ subs: io.subs });
  if (where.error) return { error: where.error };
  const hook = await io.ensure(where.uri, LEDGER_TOPICS);
  if (hook.error) return { error: hook.error };
  return { ok: true, uri: where.uri, created: hook.created || [] };
}

let started = false;
export function startOrderLedgerWorker() {
  if (started || !orderLedgerEnabled()) return;
  started = true;
  console.log('[order-ledger] on: Shopify orders are recorded as reservations (once the start is set)');
  const ready = () => shopifyConfigured() && dbConfigured();
  const drain = async () => {
    try { if (ready()) await drainOrderLedger(); } catch (e) { console.error('[order-ledger] drain', e.message); }
  };
  const catchUp = async () => {
    try {
      if (!ready()) return;
      const out = await catchUpOrderLedger();
      if (out.error) console.error('[order-ledger] catch-up', out.error);
      await drain();
    } catch (e) { console.error('[order-ledger] catch-up', e.message); }
  };
  const subscribe = async () => {
    try {
      if (!ready()) return;
      const out = await ensureOrderLedgerHook();
      if (out.error) console.error('[order-ledger] delete subscription:', out.error);
      else if (out.created.length) console.log(`[order-ledger] subscribed ${out.created.join(', ')} → ${out.uri}`);
    } catch (e) { console.error('[order-ledger] delete subscription:', e.message); }
  };
  setTimeout(() => { subscribe(); setInterval(subscribe, 6 * 60 * 60 * 1000).unref?.(); }, 150_000).unref?.();
  let running = false;
  const tick = async () => { if (running) return; running = true; try { await catchUp(); } finally { running = false; } };
  setTimeout(() => { tick(); setInterval(tick, EVERY_MS).unref?.(); setInterval(drain, DRAIN_MS).unref?.(); }, 100_000).unref?.();
}
