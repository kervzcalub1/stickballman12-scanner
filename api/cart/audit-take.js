// POST /api/cart/audit-take  { cartId, action: 'take' | 'release', takenAt? } -> { ok, take }
// "Take it" on a buying request that needs auditing: one auditor claims it before working
// it, so two people never audit the same request. While it is held, the audit writes
// (`cart/audit`, `cart/audit-extras`, close / write off) refuse anybody else with the
// holder's name. The holder releases it; an admin can release anybody's.
//
// Who may: the audit privilege, checked BEFORE the request is looked up (a caller with no
// session learns nothing about which ids exist). Taking also needs "not the account that
// approved this request" — taking it is saying "I am the one auditing this".
//
// It answers with the claim only, never the request: both screens re-read through
// `cart/get` / `cart/list`, which already decide what this viewer may see of it.
import { getJsonBody, send, applySecurity, rateLimit, isPrivileged } from '../_lib/util.js';
import { getBuyCart, takeBuyCartAudit, releaseBuyCartAudit, dbConfigured } from '../_lib/db.js';
import { requirePrivilege, actorKey, auditTakeFor } from '../_lib/buycart.js';

// "Release it from Ann" means THAT claim. The screen sends back the `audit_taken_at` it was
// showing; if the claim on the row is not that one any more (released and retaken while the
// screen sat there, or a retry after a lost answer), nothing is released. Somebody else's
// claim can only be released this way; your own may also be released without it.
const sameClaim = (row, takenAt) => {
  const shown = Date.parse(String(takenAt || ''));
  return Number.isFinite(shown) && new Date(row.audit_taken_at).getTime() === shown;
};

const takeOf = (cart, user) => {
  const { audit_taken_by = null, audit_taken_at = null, audit_taken_mine = false, audit_taken_can_release = false } = auditTakeFor(cart, user) || {};
  return { audit_taken_by, audit_taken_at, audit_taken_mine, audit_taken_can_release };
};

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = await requirePrivilege(req, res, 'audit_buying',
    'Only somebody with the audit privilege can take or release an audit.');
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const cartId = Number(body.cartId);
  if (!Number.isInteger(cartId) || cartId <= 0) return send(res, 400, { ok: false, error: 'A valid cartId is required.' });
  const action = String(body.action || '');
  if (!['take', 'release'].includes(action)) return send(res, 400, { ok: false, error: 'Unknown action.' });
  const key = actorKey(user);
  if (!key) return send(res, 409, { ok: false, error: 'This login has no account to take it under — sign in as yourself.' });

  try {
    const cart = await getBuyCart(cartId);
    if (!cart) return send(res, 404, { ok: false, error: 'That buying request does not exist.' });

    if (action === 'take') {
      // The audit's own separation rule (requireAuditPrivilege), on the stored account key.
      if (cart.approved_by_key && cart.approved_by_key === key)
        return send(res, 403, { ok: false, error: 'You approved this request, so you can’t also audit it. It needs a second pair of eyes.' });
      if (!['receipted', 'audited'].includes(cart.status))
        return send(res, 409, { ok: false, error: 'There is nothing to audit on this request right now.' });
      // One locked statement takes it AND writes the trail entry, once per acquisition.
      const won = await takeBuyCartAudit(cartId, user);
      if (!won) {
        const now = await getBuyCart(cartId);
        return send(res, 409, {
          ok: false,
          error: now?.audit_taken_by_key && now.audit_taken_by_key !== key
            ? `${now.audit_taken_by || 'Someone else'} already took this audit.`
            : 'This request changed first — refresh and look again.',
          take: takeOf(now, user),
        });
      }
    } else if (cart.audit_taken_by_key) {
      const mine = cart.audit_taken_by_key === key;
      if (!mine && !isPrivileged(user.role))
        return send(res, 403, { ok: false, error: `${cart.audit_taken_by || 'Someone else'} took this audit — only they or an admin can release it.` });
      if (body.takenAt != null ? !sameClaim(cart, body.takenAt) : !mine)
        return send(res, 409, { ok: false, error: `${cart.audit_taken_by || 'Someone else'} has this audit now — refresh and look again.`, take: takeOf(cart, user) });
      // The claim that was READ is the one released (and named in the trail) — if it changed
      // hands since, the new holder keeps it.
      const gone = await releaseBuyCartAudit(cartId, cart.audit_taken_by_key, cart.audit_taken_at, user,
        mine ? null : `was ${cart.audit_taken_by || 'somebody'}’s`);
      if (!gone) {
        const now = await getBuyCart(cartId);
        if (now?.audit_taken_by_key)
          return send(res, 409, { ok: false, error: `${now.audit_taken_by || 'Someone else'} has this audit now — refresh and look again.`, take: takeOf(now, user) });
      }
    }
    return send(res, 200, { ok: true, take: takeOf(await getBuyCart(cartId), user) });
  } catch (e) {
    console.error('[cart/audit-take]', e.message);
    return send(res, 500, { ok: false, error: 'Could not save that.' });
  }
}
