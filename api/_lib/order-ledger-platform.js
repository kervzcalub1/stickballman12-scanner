// The order ledger — the platform read (docs/context/order-ledger.md, "Platform read").
//
// Shopify never marks an Alias or StockX order fulfilled or cancelled: only the platform knows.
// For every such order whose ship state is unknown or "to ship", ask the platform for the order
// and keep its status, ship-by, label tracking number — and let the answer settle the units
// (cancelled → the pair is free; shipped with no scan → a person names the pair that left).
// READ-ONLY on both platforms (two GETs).
//
//   · which orders are due is chosen in the database (orderLedgerToRead): never read, then to ship
//     (at most hourly, soonest ship-by), then shipped ones (daily for 10 days, to hear of a
//     cancellation); a failed read waits 1, 2, 4 … minutes
//   · at most PER_PASS reads a pass, and STOCKX_DAILY StockX requests an EST day for this worker
//     (one account, 25,000 requests / 24 h shared with repricing and pre-sell); every request,
//     retries included, is reserved in the database before it is sent
//   · a 429 or a refused login stops that platform for the pass
//
// ORDER_LEDGER_PLATFORM=on|off; default = wherever the ledger itself records (production).
import { dbConfigured, orderLedgerToRead, applyPlatformRead, failPlatformRead, sweepLedgerExceptions, reserveStockxRead, stockxReadsUsed } from './db.js';
import { orderLedgerEnabled, orderLedgerStart } from './order-ledger.js';
import { aliasGetOrder } from './alias.js';
import { stockxGetOrder, stockxConfigured } from './stockx.js';
import { platformReadOf, takeTurns } from '../../src/lib/orderLedger.js';
import { estToday } from '../../src/lib/format.js';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 && String(v ?? '').trim() !== '' ? Number(v) : d);
export const stockxDailyCap = (env = process.env) => num(env.ORDER_LEDGER_STOCKX_DAILY, 6000);
export const perPassCap = (env = process.env) => num(env.ORDER_LEDGER_PLATFORM_PASS, 150);
const TICK_MS = 60_000;
const STOP = [401, 403, 429, 503];   // not this order's fault: busy, or the login is refused / missing

export function orderLedgerPlatformEnabled(env = process.env) {
  const flag = String(env.ORDER_LEDGER_PLATFORM || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return orderLedgerEnabled(env);
}

/** How many StockX requests this worker reserved on `day` (EST). */
export const stockxReadsToday = (day) => stockxReadsUsed(day);

// What a pass touches — swappable in tests (e2e/order-ledger.spec.js). No test reads a platform.
export const IO = {
  enabled: () => orderLedgerPlatformEnabled() && dbConfigured(),
  getStart: orderLedgerStart,
  candidates: orderLedgerToRead,
  save: applyPlatformRead,
  fail: failPlatformRead,
  sweep: sweepLedgerExceptions,
  // The number each platform knows the order by: Alias = the order attribute g_order_number
  // (stored as platform_order_no); StockX = the Shopify order name.
  read: {
    alias: (o) => aliasGetOrder(o.platform_order_no || o.name),
    stockx: (o, beforeAttempt) => (stockxConfigured() ? stockxGetOrder(o.name || o.platform_order_no, { beforeAttempt }) : { ok: false, status: 503, data: null }),
  },
  stockxUsed: stockxReadsUsed,
  reserveStockx: reserveStockxRead,
};

let lastPass = null;
export const platformLastPass = () => lastPass;
let running = null;

/** One pass. -> { read, changed, failed, stopped: [platform], capped?, stockxReads, skipped? } */
export function readPlatformOrders(io = IO, { now = Date.now, env = process.env } = {}) {
  if (running && io === IO) return running;
  const run = (async () => {
    const out = { at: new Date(now()).toISOString(), read: 0, changed: 0, failed: 0, stopped: [] };
    const start = await io.getStart();
    if (!start) return { ...out, skipped: 'no_start' };
    const cap = stockxDailyCap(env);
    const perPass = perPassCap(env);
    // Asked before every StockX request; the day is the one the request is sent on.
    const reserve = () => io.reserveStockx(estToday(), cap);
    const due = await io.candidates({ now: now(), limit: perPass, stockxLeft: Math.max(0, cap - await io.stockxUsed(estToday())) });
    let tried = 0;
    // The platforms take turns (takeTurns): the pass's places are shared, not won by the longer queue.
    for (const o of takeTurns(due)) {
      if (tried >= perPass) break;
      if (out.stopped.includes(o.platform) || (o.platform === 'stockx' && out.capped)) continue;
      let r;
      try { r = await io.read[o.platform](o, reserve); } catch (e) { r = { ok: false, status: 0, error: e.message }; }
      if (r.capped) { out.capped = true; continue; }       // today's budget is used up: not this order's fault
      tried += 1;
      if (!r.ok && STOP.includes(r.status)) { out.stopped.push(o.platform); continue; }
      const info = r.ok ? platformReadOf(o.platform, r.data) : null;
      if (!info) {
        out.failed += 1;
        const error = r.ok ? 'The platform answered without a status.' : r.error || `The platform answered HTTP ${r.status}.`;
        await io.fail({ id: o.shopify_order_id, error, unreadable: r.status === 404, now: now() });
        continue;
      }
      out.read += 1;
      const saved = await io.save({ id: o.shopify_order_id, info, start, now: now() });
      if (saved?.changed) out.changed += 1;
    }
    await io.sweep?.();
    out.stockxReads = await io.stockxUsed(estToday());
    return out;
  })();
  if (io !== IO) return run;
  running = run.then((o) => { lastPass = o; return o; }).finally(() => { running = null; });
  return running;
}

let started = false;
export function startOrderLedgerPlatformWorker() {
  if (started || !orderLedgerPlatformEnabled()) return;
  started = true;
  console.log('[order-ledger] platform read on: Alias and StockX orders are asked for their status, ship-by and label');
  const tick = async () => {
    try {
      if (!dbConfigured()) return;
      const out = await readPlatformOrders();
      if (out.stopped?.length) console.error('[order-ledger] platform read stopped for this pass:', out.stopped.join(', '));
    } catch (e) { console.error('[order-ledger] platform read', e.message); }
  };
  setTimeout(() => { tick(); setInterval(tick, TICK_MS).unref?.(); }, 120_000).unref?.();
}
