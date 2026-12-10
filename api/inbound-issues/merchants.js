// GET  /api/inbound-issues/merchants           -> { ok, merchants:[name,…] }
// POST /api/inbound-issues/merchants { name }  -> { ok, merchants, name }
// The shops an order can come from, for the "Find the order email" dialog on a case: the
// common ones are seeded (Nike, Adidas, Foot Locker, JD Sports, Champs Sports) and anyone
// working a case can add one — it is then on everybody's list. Same idea as the receiving
// supplier names (api/suppliers.js); a separate list because a merchant is a shop we BUY
// from online, not a supplier who ships us boxes.
import { send, applySecurity, rateLimit, requireRole, getJsonBody } from '../_lib/util.js';
import { dbConfigured, listOrderMerchants, addOrderMerchant } from '../_lib/db.js';
import { cleanMerchant } from '../_lib/issue-order-search.js';
import { VIEW_ROLES, canWork, actorOf } from './_shared.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, VIEW_ROLES);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 120 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    if (req.method === 'GET') return send(res, 200, { ok: true, merchants: await listOrderMerchants() });
    if (!canWork(user)) return send(res, 403, { ok: false, error: 'The PH team keeps the merchant list.' });
    const name = cleanMerchant((await getJsonBody(req)).name);
    if (!name) return send(res, 400, { ok: false, error: 'Type the merchant’s name (2 letters or more).' });
    const saved = await addOrderMerchant(name, actorOf(user));
    return send(res, 200, { ok: true, merchants: await listOrderMerchants(), name: saved });
  } catch (e) {
    console.error('[inbound-issues/merchants]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the merchants.' });
  }
}
