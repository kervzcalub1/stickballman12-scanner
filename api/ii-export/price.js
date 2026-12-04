// POST /api/ii-export/price  { skus: [{ sku, sizes: ['9', '10.5', '8W'] }] }   (10 style codes a call at most)
//   -> { ok, configured, prices: [{ sku, size, value, basis }] }
//
// For pairs with NO Global Indicator on file (in-store buys and counted old stock are never
// priced by the PH side), the price the II file uses is worked out by THE pricing rule the
// whole app lists by — the 8-step hierarchy in api/_lib/pricing.js, a size taking the first
// step Alias has a real price for:
//   Global Indicator consigned → Global Indicator with you → Lowest consigned → Lowest with you
//   → Last sold consigned → Last sold with you → Highest consigned → Highest with you.
// The markup (12 % unless changed) is added on the page, as for every other row.
//
// READ-ONLY: nothing is written to the pairs. The page holds what comes back and puts it in the
// file; "Refresh prices" on the PH side is still the only thing that stores a Global Indicator.
// Admin only, like the list itself. At most two Alias calls a size, so the batch is small and the
// page asks again for the next ones.
import { getJsonBody, send, applySecurity, rateLimit, requireAdmin } from '../_lib/util.js';
import { giForSkuSizes } from '../_lib/intake.js';

const MAX_SKUS = 10;
const MAX_SIZES = 40;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 40 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded — wait a minute, then carry on.' });
  const body = await getJsonBody(req);
  const asked = (Array.isArray(body.skus) ? body.skus : []).slice(0, MAX_SKUS + 1);
  if (!asked.length) return send(res, 400, { ok: false, error: 'Nothing to price.' });
  if (asked.length > MAX_SKUS) return send(res, 400, { ok: false, error: `At most ${MAX_SKUS} style codes a call.` });
  const want = asked.map((x) => ({
    sku: String(x?.sku || '').trim().toUpperCase().slice(0, 40),
    sizes: [...new Set((Array.isArray(x?.sizes) ? x.sizes : []).map((z) => String(z ?? '').trim().slice(0, 12)).filter(Boolean))].slice(0, MAX_SIZES),
  })).filter((x) => x.sku && x.sizes.length);
  if (!want.length) return send(res, 400, { ok: false, error: 'Nothing to price.' });
  try {
    const prices = []; let configured = true;
    for (const { sku, sizes } of want) {
      const r = await giForSkuSizes(sku, sizes);
      if (!r.configured) { configured = false; break; }
      const got = new Map(r.results.map((x) => [String(x.size), x]));
      // Every size asked for gets an answer — a size the rule has no price for says so (value null),
      // so the page can tell "no price exists" from "not asked yet".
      for (const size of sizes) {
        const hit = got.get(size);
        prices.push({ sku, size, value: hit ? Number(hit.global_indicator) : null, basis: hit?.basis || null });
      }
    }
    return send(res, 200, { ok: true, configured, prices });
  } catch (e) {
    console.error('[ii-export/price]', e.message);
    return send(res, 500, { ok: false, error: 'Could not price those pairs. Try again.' });
  }
}
