// GET  /api/stockx/listings  -> { ok, rows, pull, queue }      our live StockX listings + market
// POST /api/stockx/listings { pull: true } -> { ok, started }   read them fresh from StockX
//
// StockX Reprice (docs/context/stockx-reprice.md). The pull runs in the background: every
// ACTIVE Direct listing (pages of 100), then the market for each size split by programme
// (Standard / Direct / Flex lowest ask + highest bid) — one call per size, at the shared
// StockX pace (~2.5/s), so ~1,700 listings take several minutes. Progress lives in
// app_settings 'stockx_pull', which the page watches live. READ-ONLY on StockX. PH + admin.
import { send, applySecurity, rateLimit, requireRole, getJsonBody } from '../_lib/util.js';
import { dbConfigured, getSetting, claimStockxPull, putStockxPullIf, saveStockxListings, setStockxMarket, stockxLiveVariants, listStockxListings, stockxQueueSummary } from '../_lib/db.js';
import { stockxConfigured, stockxActiveListingsPage, stockxMarketByProgramme } from '../_lib/stockx.js';
import { recordStockxDay } from '../_lib/stockx-daily.js';
import { pullRunning, PULL_STALE_MS, PULL_HEARTBEAT_MS, PULL_HEARTBEAT_MAX_MS } from '../../src/lib/stockxReprice.js';

export const PULL_KEY = 'stockx_pull';

// The state every pull starts from. Written by the claim itself.
const FIRST = { state: 'running', phase: 'listings', page: 0, listings: 0 };

/**
 * START a pull, atomically: -> its `startedAt` when this caller owns it, null when another pull
 * is alive (claimStockxPull — one SQL statement, the same rule as `pullRunning`). BOTH ways in go
 * through here: the page's button (below) and the daily run (runStockxPull with no claim).
 */
export async function claimPull(by, key = PULL_KEY) {
  const startedAt = new Date().toISOString();
  const won = await claimStockxPull(key, { by, startedAt, ...FIRST, at: startedAt }, PULL_STALE_MS, by);
  return won ? startedAt : null;
}

/**
 * @param by       who started it
 * @param claimed  the `startedAt` of a claim the caller already won (the POST below, which has to
 *                 answer 409 at once). Without it the pull claims for itself, and answers
 *                 `{ ok: false, busy: true }` when another pull is alive — nothing was read.
 */
export async function runStockxPull(by, claimed = null) {
  const startedAt = claimed || await claimPull(by);
  if (!startedAt) return { ok: false, busy: true, error: 'A pull from StockX is already running.' };
  // Every write carries `at` (the last sign of life), and a heartbeat re-writes the last state
  // once a minute, so a slow stretch (StockX making us wait) is never taken for a dead pull and
  // a pull killed by a restart IS, ten minutes after its last write (pullRunning). The heartbeat
  // only speaks while the pull makes progress: PULL_HEARTBEAT_MAX_MS after the last real write
  // it stops, so a call that hangs for ever lets the pull go silent and be replaced. The writes
  // go one after the other, so a late heartbeat can never land on top of "done" / "failed"; and
  // each one is refused once the saved state is another pull's (`lost`), which also stops this one.
  let lastState = FIRST;
  let lastProgress = Date.now();
  let lost = false;
  let chain = Promise.resolve();
  const write = (o) => { chain = chain.then(() => putStockxPullIf(PULL_KEY, startedAt, { by, startedAt, ...o, at: new Date().toISOString() }, by).then((mine) => { if (!mine) lost = true; }).catch(() => {})); return chain; };
  const put = (o) => { lastState = o; lastProgress = Date.now(); return write(o); };
  const mine = () => { if (lost) throw new Error('Another pull took over — this one stopped.'); };
  const beat = setInterval(() => { if (lastState?.state === 'running' && !lost && Date.now() - lastProgress < PULL_HEARTBEAT_MAX_MS) write(lastState); }, PULL_HEARTBEAT_MS);
  beat.unref?.();
  try {
    const rows = [];
    for (let page = 1; page <= 200; page++) {
      const p = await stockxActiveListingsPage(page, 'DIRECT');
      rows.push(...p.listings);
      await put({ state: 'running', phase: 'listings', page, total: p.count, listings: rows.length });
      mine();
      if (!p.hasNext || !p.listings.length) break;
    }
    const { ended } = await saveStockxListings(rows, startedAt);
    const variants = await stockxLiveVariants();
    // THREE reads in flight: each answer takes ~1 s, so one at a time left StockX's 400 ms slots
    // idle (a real pull of 1,736 sizes ran ~40 min). The shared pace in stockx.js still spaces
    // the calls themselves, so this fills the slots without going faster than ~2.5/s.
    let done = 0; let failed = 0; let lastError = null; let next = 0;
    const lane = async () => {
      while (next < variants.length) {
        mine();
        const v = variants[next++];
        try { await setStockxMarket(v.variant_id, await stockxMarketByProgramme(v.product_id, v.variant_id)); }
        catch (e) { failed++; lastError = e.message; }
        done++;
        if (done % 20 === 0 || done === variants.length) await put({ state: 'running', phase: 'market', done, of: variants.length, failed, listings: rows.length });
      }
    };
    await Promise.all([lane(), lane(), lane()]);
    clearInterval(beat);
    // The last answers may have come back AFTER another pull took over: every write so far must
    // have landed before this pull may call itself done (page-guide QA, 2026-12-28).
    await chain; mine();
    await put({ state: 'done', finishedAt: new Date().toISOString(), listings: rows.length, sizes: variants.length, ended, marketFailed: failed, lastError });
    // A "done" that was refused is not a done: the caller (the daily update queues PRICES from
    // this read) must never take a replaced pull for a finished one.
    if (lost) return { ok: false, busy: true, error: 'Another pull took over — this one stopped.' };
    return { ok: true, listings: rows.length, sizes: variants.length, ended, marketFailed: failed };
  } catch (e) {
    console.error('[stockx/pull]', e.message);
    clearInterval(beat);
    // Replaced by another pull: the same answer as losing the claim (`busy`), so the daily update
    // neither queues anything nor counts a failed try. Its "failed" write is refused anyway.
    if (lost) return { ok: false, busy: true, error: e.message };
    await put({ state: 'failed', finishedAt: new Date().toISOString(), error: e.message });
    return { ok: false, error: e.message };
  }
}

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  let last = null;
  try { last = JSON.parse((await getSetting(PULL_KEY)) || 'null'); } catch { /* none */ }
  if (req.method === 'GET') {
    try {
      const [rows, queue] = await Promise.all([listStockxListings(), stockxQueueSummary()]);
      // `pullRunning` is decided HERE, by the server's clock: the page shows "Pulling…" only while it is true.
      return send(res, 200, { ok: true, rows, pull: last, pullRunning: pullRunning(last, Date.now()), queue, configured: stockxConfigured() });
    } catch (e) { console.error('[stockx/listings]', e.message); return send(res, 500, { ok: false, error: 'Could not load the StockX listings.' }); }
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const b = await getJsonBody(req);
  if (!b.pull) return send(res, 400, { ok: false, error: 'Nothing to do.' });
  // (Said first, and without claiming: a server with no StockX account must not flip the state.)
  if (pullRunning(last, Date.now())) return send(res, 409, { ok: false, error: `${last.by || 'Someone'} is pulling from StockX right now.` });
  if (!stockxConfigured()) return send(res, 503, { ok: false, error: 'StockX isn’t set up on this server.' });
  // One pull at a time, claimed in ONE statement (claimStockxPull): refused while the running one
  // gave a sign of life in the last ten minutes (however long ago it STARTED, and whether the
  // button or the daily run started it); won once it has been silent that long (a restart killed it).
  const by = user.name || user.username || '';
  const claimed = await claimPull(by);
  if (!claimed) {
    let now = last;
    try { now = JSON.parse((await getSetting(PULL_KEY)) || 'null') || last; } catch { /* keep */ }
    return send(res, 409, { ok: false, error: `${now?.by || 'Someone'} is pulling from StockX right now.` });
  }
  // A pull by hand also refreshes today's picture (the daily record) — it changes no price.
  runStockxPull(by, claimed).then((r) => (r.ok ? recordStockxDay() : null)).catch((e) => console.error('[stockx/pull] day record', e.message));
  return send(res, 200, { ok: true, started: true });
}
