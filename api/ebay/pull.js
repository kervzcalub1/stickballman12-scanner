// POST /api/ebay/pull -> { ok, started }   read every active eBay listing into ebay_listings
// GET  /api/ebay/pull -> { ok, rows }       what the last pull saw, with our stock per size
// PH + admin. READ-ONLY on eBay. The pull runs in the background (a few pages of 200);
// its progress is app_settings 'ebay_pull', which the page watches live.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, getSetting, saveEbayListings, listEbayListings, claimEbayPull, saveEbayPullState } from '../_lib/db.js';
import { PULL_STALE_MS, PULL_HEARTBEAT_MS, PULL_GIVE_UP_MS, pullValue } from '../../src/lib/ebayPull.js';
import { ebayConfigured, fetchActiveListings, inventoryItemCount, accessToken, PULL_KEY } from '../_lib/ebay.js';
import { styleFromTitle } from '../../src/lib/ebayReprice.js';
import { saveEbayShopifyVerdicts, listEbayListings as _rows } from '../_lib/db.js';
import { shopifyAllVariants, shopifyConfigured } from '../_lib/shopify.js';
import { shopifyVerdicts } from '../_lib/ebay-orphans.js';

// ONE PULL AT A TIME (2026-12-28 EST, docs/context/ebay-listings.md "Pull: one at a time").
// Every entry path - the button (POST below) and the server's own pull (autoPull) - goes
// through `claimPull`: ONE atomic claim on the saved state (db.js `claimEbayPull`). A pull is
// alive while its last sign of life (`at`) is younger than PULL_STALE_MS; a working pull
// re-stamps it once a minute, so a slow stretch (every Shopify variant, a big account) is not
// taken for dead and overlapped.
// -> the claimed start time (ISO), or null when another pull is alive.
export async function claimPull(by, now = Date.now(), key = PULL_KEY) {
  const startedAt = new Date(now).toISOString();
  const won = await claimEbayPull(key, pullValue({ state: 'running', startedAt, by, page: 0, pages: null, listings: 0 }, now), by, PULL_STALE_MS, now);
  return won ? startedAt : null;
}

async function run(by, startedAt) {
  // Every write of this pull goes through ONE chain, in order, and only while the saved state
  // is still this pull's. `last` is the last REAL progress; the heartbeat re-writes it with a
  // new `at`. After `over`, nothing but the final write lands - a late heartbeat cannot sit on
  // top of "done" / "failed".
  let last = { state: 'running', page: 0, pages: null, listings: 0 };
  let lastReal = Date.now();
  let over = false;
  let lost = false;   // the saved state is no longer ours: another pull took over
  let chain = Promise.resolve();
  const write = (o) => saveEbayPullState(PULL_KEY, pullValue({ ...o, startedAt, by }), startedAt, by).then((ok) => { if (!ok) lost = true; }).catch(() => {});
  const put = (o) => { last = o; lastReal = Date.now(); chain = chain.then(() => (over ? null : write(o))); return chain; };
  const beat = setInterval(() => {
    // No real progress for a long time: stop vouching for it. The state then goes stale by itself.
    if (over || lost || Date.now() - lastReal > PULL_GIVE_UP_MS) { clearInterval(beat); return; }
    chain = chain.then(() => (over ? null : write(last)));
  }, PULL_HEARTBEAT_MS);
  beat.unref?.();
  const finish = (o) => { clearInterval(beat); const prev = chain; over = true; chain = prev.then(() => write(o)); return chain; };
  try {
    await put({ state: 'running', page: 0, pages: null, listings: 0 });
    const { rows, listings, reread } = await fetchActiveListings(
      (t) => styleFromTitle(t),
      (page, pages, n) => put({ state: 'running', page, pages, listings: n }),
    );
    const inv = await inventoryItemCount();
    await chain;
    // Taken for dead and replaced while it worked: the newer pull owns the listings now.
    if (lost) { clearInterval(beat); over = true; console.error('[ebay/pull] replaced by a newer pull; nothing saved'); return; }
    const { removed } = await saveEbayListings(rows, startedAt);
    // Which sizes' Custom labels Shopify still has (ebay-orphans.js). A Shopify hiccup never
    // fails the pull — the check just isn't there this time.
    let orphans = null; let shopifyError = null;
    if (shopifyConfigured()) {
      await put({ state: 'running', page: 'shopify', pages: null, listings });
      const sh = await shopifyAllVariants();
      if (sh.error || sh.truncated) shopifyError = sh.error || 'Shopify list came back incomplete';
      else {
        const v = shopifyVerdicts(await _rows(), sh.variants);
        await chain;
        if (lost) { clearInterval(beat); over = true; console.error('[ebay/pull] replaced by a newer pull; Shopify check not saved'); return; }
        await saveEbayShopifyVerdicts(v);
        orphans = v.filter((x) => x.in_shopify === false).length;
      }
    }
    await finish({ state: 'done', finishedAt: new Date().toISOString(), listings, rows: rows.length, removed,
      inventoryItems: inv.count, inventoryError: inv.error || null, orphans, shopifyError,
      noStyle: rows.filter((r) => !r.style).length, noSize: rows.filter((r) => !r.size).length,
      noSku: rows.filter((r) => !r.sku).length, reread });
  } catch (e) {
    console.error('[ebay/pull]', e.message);
    await finish({ state: 'failed', finishedAt: new Date().toISOString(), error: e.message });
  }
}

/**
 * The server's own pull, every 30 min (api/_lib/listings-watch-worker.js — owner, 2026-11-10: "check
 * the listings all the time, not only when I open the page"). Same pull as the button; skipped
 * while one is running or eBay isn't connected. -> { started } | { skipped: why }
 */
export async function autoPull(by = 'auto (every 30 min)') {
  if (!ebayConfigured()) return { skipped: 'eBay is not set up on this server' };
  try { await accessToken(); } catch (e) { return { skipped: e.message }; }
  const startedAt = await claimPull(by);
  if (!startedAt) return { skipped: 'a pull is running' };
  await run(by, startedAt);
  return { started: true };
}

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  if (req.method === 'GET') {
    try { return send(res, 200, { ok: true, rows: await listEbayListings() }); }
    catch (e) { console.error('[ebay/pull] list', e.message); return send(res, 500, { ok: false, error: 'Could not load the eBay listings.' }); }
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!ebayConfigured()) return send(res, 503, { ok: false, error: 'eBay isn’t set up on this server yet.' });
  // Fail fast on the one thing a person can fix (not connected / expired) before going background.
  try { await accessToken(); } catch (e) { return send(res, e.notConnected ? 409 : 502, { ok: false, error: e.message }); }
  // The atomic claim: of two starts at the same moment, one wins and the other is told who is pulling.
  const by = user.name || user.username || '';
  const startedAt = await claimPull(by);
  if (!startedAt) {
    let last = null;
    try { last = JSON.parse((await getSetting(PULL_KEY)) || 'null'); } catch { /* none */ }
    return send(res, 409, { ok: false, error: `${last?.by || 'Someone'} is pulling from eBay right now.` });
  }
  run(by, startedAt);
  return send(res, 200, { ok: true, started: true });
}
