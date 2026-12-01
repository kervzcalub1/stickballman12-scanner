// POST /api/kickscrew/qty
//   { key, check: true }        -> the line's LIVE counts: { shopQty, kcQty, listings, price, status }
//   { key, qty, check: false }  -> set the KicksCrew quantity of that one listing to `qty`
//                                  -> { ok, state: 'accepted' | 'failed' | 'uncertain', from, to, shopQty }
// The Oversell check's "Correct count". Shopify and KicksCrew are both read live on every
// call (our Shopify copy can be 30 minutes old); a count above Shopify's live count is refused;
// the price is not touched; 0 delists the size. api/_lib/kickscrew-qty.js.
// PH + admin read the live counts; the write needs an admin or "Connect integrations", and
// KC_SEND=on — the same rules as Send.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { hasPrivilege } from '../_lib/buycart.js';
import { runKcQty, KcQtyRefused } from '../_lib/kickscrew-qty.js';

export async function kcQtyHandle(req, res, deps = {}) {
  const { privilege = hasPrivilege, run = runKcQty } = deps;
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const body = await getJsonBody(req);
  const key = String(body.key || '').slice(0, 200);
  const check = body.check !== false;
  if (!key) return send(res, 400, { ok: false, error: 'Which line?' });
  let qty = null;
  if (!check) {
    qty = typeof body.qty === 'number' ? body.qty : /^\d{1,4}$/.test(String(body.qty ?? '').trim()) ? Number(body.qty) : NaN;
    if (!Number.isInteger(qty) || qty < 0) return send(res, 400, { ok: false, error: 'The count must be a whole number, 0 or more.' });
    if (!(await privilege(user, 'connect_integrations')))
      return send(res, 403, { ok: false, error: 'Changing a KicksCrew count needs an admin, or the “Connect integrations” privilege.' });
  }
  try {
    const r = await run({ user, key, qty, check });
    if (!check) console.log(`[kickscrew/qty] ${r.style} size ${r.size}: ${r.from} → ${r.to} (${r.state}) by ${user.username || user.uid}`);
    return send(res, 200, r);
  } catch (e) {
    if (e instanceof KcQtyRefused) return send(res, e.status, { ok: false, error: e.message, nothingChanged: true, ...e.extra });
    console.error('[kickscrew/qty]', e.message);
    return send(res, 502, check
      ? { ok: false, error: 'The live counts could not be read. Try again.' }
      : { ok: false, error: 'The change broke part-way, so it is not known whether KicksCrew took it. Check the KicksCrew seller portal before trying again.' });
  }
}
export default function handler(req, res) { return kcQtyHandle(req, res); }
