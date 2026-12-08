// Payout at receiving — the worker (docs/context/inbound-payout.md).
//
// Alex's ticket: "whenever we're scanning product … get StockX and GOAT payout to attach to
// the finalized submission, and evaluate the purchase if we did good". So every pair that is
// scanned in gets, a minute or two later, the market of that day written beside it: PH's
// Alias listing price (the pricing hierarchy — the number PH lists at) and the StockX lowest
// ask. Payout, profit against the pair's cost and the Buy / Watch / Pass grade are worked
// out from those on read (src/lib/payout.js `purchaseGrade`), so a cost that turns up later
// grades the pair without this worker running again.
//
// Why a worker and not the commit: one StockX call per shoe + size, plus up to two Alias
// calls. A receiver with a box open must never wait on that, and a market that is down must
// never fail a scan. The pairs are found by query (received in the last 48 hours, no row
// yet), not queued by the commit — so every way a pair is received is covered, and a
// restart loses nothing.
//
// What bounds it:
//  · MAX_SKUS styles a tick, 24 sizes a style — the same caps as api/payout/batch.js, whose
//    pricing routine this calls (`quoteOne`, hierarchy on, consigned), so a pair priced here
//    and the same pair priced on PH's grid can never disagree about how.
//  · A lookup that FAILED is not "no market": the row is marked `retry` and tried again
//    (3 times, 10 minutes apart), then `failed` — said on the page, never shown as $0.
//  · What it learns also goes into `platform_quotes`, the cache PH's New Inventory chip
//    reads, so PH's "where to sell" is already answered for a pair that has just arrived.
//
// Production only by default (the StockX quota is shared, and a dev machine on a copy of
// prod would spend it on yesterday's pairs); PAYOUT_SNAPSHOT_WORKER=on / =off overrides.
import { listItemsNeedingPayoutSnapshot, savePayoutSnapshots, savePlatformQuotes } from './db.js';

const TICK_MS = 2 * 60 * 1000;
const MAX_SKUS = 12;
const MAX_SIZES = 24;
const MAX_ATTEMPTS = 3;
const CONSIGNED = true;   // PH's basis: GI consigned first, With You when it is empty

export function payoutSnapshotWorkerEnabled(env = process.env) {
  const flag = String(env.PAYOUT_SNAPSHOT_WORKER || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'production';
}

const ask = (v) => (v == null || !(Number(v) > 0) ? null : Number(v));

/**
 * One pass. `quote(style, consigned, hierarchy)` is injectable so the tests price nothing
 * for real; it defaults to the calculator's own routine.
 * → { pairs, priced, retry, failed, styles }
 */
export async function payoutSnapshotTick({ quote = null, sinceHours = 48, limit = 400 } = {}) {
  const pending = await listItemsNeedingPayoutSnapshot({ sinceHours, limit });
  if (!pending.length) return { pairs: 0, priced: 0, retry: 0, failed: 0, styles: 0 };
  const price = quote || (await import('../payout/batch.js')).quoteOne;

  // style → size → [pairs]. Many pairs of one shoe + size cost ONE lookup.
  const styles = new Map();
  for (const p of pending) {
    if (!styles.has(p.sku)) { if (styles.size >= MAX_SKUS) continue; styles.set(p.sku, new Map()); }
    const sizes = styles.get(p.sku);
    if (!sizes.has(p.size)) { if (sizes.size >= MAX_SIZES) continue; sizes.set(p.size, []); }
    sizes.get(p.size).push(p);
  }

  const out = { pairs: 0, priced: 0, retry: 0, failed: 0, styles: styles.size };
  for (const [sku, sizes] of styles) {
    let q = null;
    try { q = await price({ sku, sizes: [...sizes.keys()] }, CONSIGNED, true); } catch { q = null; }
    // Both sources must have ANSWERED for this to be a statement about the market. "Alias
    // failed" or "StockX is down / not set up here" written down as "no ask" would outlive
    // the outage and grade a good pair as a Pass.
    const answered = !!q && !q.alias?.error && !q.stockx?.error && !!q.alias?.configured && !!q.stockx?.configured;
    const why = !q ? 'The lookup failed.'
      : q.alias?.error || q.stockx?.error
        || (!q.alias?.configured ? 'Alias prices are not configured on this server.' : '')
        || (!q.stockx?.configured ? 'StockX prices are not configured on this server.' : '');
    const al = new Map((q?.alias?.results || []).map((r) => [String(r.size), r]));
    const sx = new Map((q?.stockx?.results || []).map((r) => [String(r.size), r]));
    const rows = [];
    const remember = [];
    for (const [size, pairs] of sizes) {
      const a = al.get(size);
      const s = sx.get(size);
      for (const p of pairs) {
        const tries = Number(p.attempts) + 1;
        // Alias answering with NOTHING for a size is ambiguous: its lookup skips a size on
        // any error as quietly as on "no data". Written down at once it would stand for
        // good (a priced row is never re-priced), so it is asked again first and only
        // accepted as "Alias has no price" on the last try.
        const aliasSilent = answered && !a && tries < MAX_ATTEMPTS;
        const status = answered && !aliasSilent ? 'priced' : !answered && tries >= MAX_ATTEMPTS ? 'failed' : 'retry';
        rows.push({
          itemId: p.id, sku, size,
          alias: status === 'priced' ? ask(a?.alias_price) : null,
          aliasBasis: status === 'priced' ? a?.alias_basis || null : null,
          stockx: status === 'priced' ? ask(s?.lowest_ask) : null,
          stockxInexact: status === 'priced' && s?.inexact === true,
          status, note: answered ? (aliasSilent ? 'Alias gave no price for this size — asking again.' : null) : why,
        });
        out.pairs += 1; out[status] += 1;
      }
      if (answered && a) remember.push({ sku, size, alias: a?.alias_price, stockx: s?.lowest_ask, stockxInexact: s?.inexact === true });
    }
    await savePayoutSnapshots(rows);
    if (remember.length) await savePlatformQuotes(remember, CONSIGNED).catch((e) => console.warn('[payout-snapshot-worker] quote cache:', e.message));
  }
  return out;
}

let started = false;
export function startPayoutSnapshotWorker() {
  if (started) return;
  if (!payoutSnapshotWorkerEnabled()) {
    console.log('[payout-snapshot-worker] off (production only; PAYOUT_SNAPSHOT_WORKER=on to force)');
    return;
  }
  started = true;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await payoutSnapshotTick();
      if (r.pairs) console.log(`[payout-snapshot-worker] ${r.pairs} pairs over ${r.styles} styles — ${r.priced} priced, ${r.retry} to retry, ${r.failed} failed`);
    } catch (e) { console.error('[payout-snapshot-worker]', e.message); } finally { busy = false; }
  };
  setTimeout(tick, 45_000);
  setInterval(tick, TICK_MS);
  console.log('[payout-snapshot-worker] on — prices newly received pairs every 2 min');
}
