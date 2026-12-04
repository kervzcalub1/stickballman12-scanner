// POST /api/ii-export/price  { skus: [{ sku, sizes: ['9', '10.5', '8W'] }] }   (10 style codes, 40 sizes each, a call at most)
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
// Nothing is written to the PAIRS: the page holds what comes back and puts it in the file
// ("Refresh prices" on the PH side is still the only thing that stores a Global Indicator).
// Like every style lookup in the app it may cache the style's Alias catalogue id (`products`).
// Admin only, like the list itself. At most two Alias calls a size, so a call is small and the
// page asks again for the next ones.
//
// `value: null` means the rule ANSWERED and has no price for that size (or the style is not in
// Alias's catalogue). A size is simply ABSENT from `prices` when it could not be asked — the
// call failed — so the page asks for it again instead of filing it as "no price".
import { getJsonBody, send, applySecurity, rateLimit, requireAdmin } from '../_lib/util.js';
import { giForSkuSizes } from '../_lib/intake.js';

export const MAX_SKUS = 10;
export const MAX_SIZES = 40;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  if (!requireAdmin(req, res)) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 40 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded — wait a minute, then carry on.' });
  const body = await getJsonBody(req);
  const asked = Array.isArray(body.skus) ? body.skus : [];
  if (!asked.length) return send(res, 400, { ok: false, error: 'Nothing to price.' });
  if (asked.length > MAX_SKUS) return send(res, 400, { ok: false, error: `At most ${MAX_SKUS} style codes a call.` });
  // Taken as sent or refused — never cut down: an answer filed under a shortened style code or
  // size would not be found again by the page that asked.
  const want = [];
  for (const x of asked) {
    const sku = String(x?.sku ?? '').trim().toUpperCase();
    const sizes = [...new Set((Array.isArray(x?.sizes) ? x.sizes : []).map((z) => String(z ?? '').trim()).filter(Boolean))];
    if (!sku || !sizes.length) return send(res, 400, { ok: false, error: 'Each entry needs a style code and at least one size.' });
    if (sku.length > 60 || sizes.some((z) => z.length > 30)) return send(res, 400, { ok: false, error: 'A style code or a size is too long to be one.' });
    if (sizes.length > MAX_SIZES) return send(res, 400, { ok: false, error: `At most ${MAX_SIZES} sizes a style code in one call.` });
    want.push({ sku, sizes });
  }
  try {
    const prices = []; let configured = true;
    for (const { sku, sizes } of want) {
      // One size at a time, and asked once more when it comes back empty: the shared helper skips a size
      // whose lookup threw exactly as it skips one with no price, and a passing failure must not be
      // filed as "the rule has no price".
      for (const size of sizes) {
        let r = await giForSkuSizes(sku, [size]);
        if (!r.configured) { configured = false; break; }
        if (!r.results.length) r = await giForSkuSizes(sku, [size]);
        const hit = r.results[0];
        prices.push({ sku, size, value: hit ? Number(hit.global_indicator) : null, basis: hit?.basis || null });
      }
      if (!configured) break;
    }
    return send(res, 200, { ok: true, configured, prices });
  } catch (e) {
    console.error('[ii-export/price]', e.message);
    return send(res, 500, { ok: false, error: 'Could not price those pairs. Try again.' });
  }
}
