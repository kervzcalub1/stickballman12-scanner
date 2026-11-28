// POST /api/kickscrew/submit  { keys: ['STYLE|SIZE', …], pct?: 100, dryRun?: true }
//   -> preview: { ok, dryRun: true, items, skipped }
//   -> send:    { ok, dryRun: false, items, skipped, sent, failed, uncertain, notAttempted, errors, lines, auditId }
// List Shopify sizes that are not on KicksCrew yet. The work is in api/_lib/kickscrew-submit.js:
// a send re-reads the Shopify products and KicksCrew models involved LIVE and plans again, so
// neither a stale page nor a stale stored copy can list a pair that has sold or overwrite a
// listing that already exists. `dryRun` (the default, "Preview" on the page) sends nothing.
//
// Who: the page's people only — ph_team and admins — for a preview AND a send. A send needs,
// on top of that, an admin or the "Connect integrations" privilege. A warehouse or supplier
// account is refused even if it holds that privilege. Every call is recorded (kc_submissions).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { hasPrivilege } from '../_lib/buycart.js';
import { dbConfigured } from '../_lib/db.js';
import { runKcSubmit, isKcRefusal, KC_SEND_MAX } from '../_lib/kickscrew-submit.js';
import { kcSendEnabled } from '../_lib/kickscrew.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed; warehouse + supplier → 403
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 12 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const dryRun = body.dryRun !== false;
  // Switched off by default (KC_SEND=on turns it on). Checked before anything else a send does.
  if (!dryRun && !kcSendEnabled())
    return send(res, 503, { ok: false, error: 'Sending listings to KicksCrew is switched off for now. Preview still works; nothing can be sent.' });
  if (!dryRun && !(await hasPrivilege(user, 'connect_integrations')))
    return send(res, 403, { ok: false, error: 'Sending listings to KicksCrew needs an admin, or the “Connect integrations” privilege.' });

  const keys = Array.isArray(body.keys) ? [...new Set(body.keys.map(String))] : [];
  if (!keys.length) return send(res, 400, { ok: false, error: 'Pick at least one size.' });
  if (keys.length > KC_SEND_MAX) return send(res, 400, { ok: false, error: `At most ${KC_SEND_MAX} sizes at a time.` });
  const pct = Number(body.pct ?? 100);
  if (!Number.isFinite(pct) || pct < 50 || pct > 300) return send(res, 400, { ok: false, error: 'The price must be 50 % to 300 % of the Shopify price.' });

  try {
    return send(res, 200, await runKcSubmit({ user, keys, pct, dryRun }));
  } catch (e) {
    if (isKcRefusal(e)) return send(res, e.status, { ok: false, error: e.message, ...e.extra });
    console.error('[kickscrew/submit]', e.message);
    return send(res, 502, { ok: false, error: 'The send could not be completed. Check the KicksCrew page before trying again.' });
  }
}
