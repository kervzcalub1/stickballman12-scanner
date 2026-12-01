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

// Every refusal this handler makes BEFORE the submit service has run — wrong method, not
// signed in, wrong role, rate limit, no database, the switch, the privilege, a bad body — and
// every refusal the service raises (all of them come before its first write) is marked
// `nothingSent: true`, whoever wrote the answer (requireRole sends its own). The page says
// "Not sent" on that mark only; an answer without it means the outcome is not known.
const marked = (res) => new Proxy(res, {
  get(target, key) {
    if (key === 'end') return (payload, ...rest) => {
      let out = payload;
      try { const o = JSON.parse(String(payload)); if (o && typeof o === 'object' && o.ok === false) out = JSON.stringify({ ...o, nothingSent: true }); } catch { /* not JSON: sent as it is */ }
      return target.end(out, ...rest);
    };
    const v = target[key];
    return typeof v === 'function' ? v.bind(target) : v;
  },
  set(target, key, value) { target[key] = value; return true; },
});

// `deps` stands in for the privilege lookup, the service and the switch in a test.
export async function kcSubmitHandle(req, rawRes, deps = {}) {
  const { privilege = hasPrivilege, submit = runKcSubmit, sendOn = kcSendEnabled } = deps;
  const res = marked(rawRes);          // until the service is entered, a refusal = nothing sent
  let user; let keys; let pct; let dryRun;
  try {
    applySecurity(req, res);
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
    user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed; warehouse + supplier → 403
    if (!user) return;
    if (!rateLimit(req, { windowMs: 60_000, max: 12 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
    if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

    const body = await getJsonBody(req);
    dryRun = body.dryRun !== false;
    // Switched off by default (KC_SEND=on turns it on). Checked before anything else a send does.
    if (!dryRun && !sendOn())
      return send(res, 503, { ok: false, error: 'Sending listings to KicksCrew is switched off for now. Preview still works; nothing can be sent.' });
    if (!dryRun && !(await privilege(user, 'connect_integrations')))
      return send(res, 403, { ok: false, error: 'Sending listings to KicksCrew needs an admin, or the “Connect integrations” privilege.' });

    keys = Array.isArray(body.keys) ? [...new Set(body.keys.map(String))] : [];
    if (!keys.length) return send(res, 400, { ok: false, error: 'Pick at least one size.' });
    if (keys.length > KC_SEND_MAX) return send(res, 400, { ok: false, error: `At most ${KC_SEND_MAX} sizes at a time.` });
    pct = Number(body.pct ?? 100);
    if (!Number.isFinite(pct) || pct < 50 || pct > 300) return send(res, 400, { ok: false, error: 'The price must be 50 % to 300 % of the Shopify price.' });
  } catch (e) {
    // Anything that breaks UP TO HERE (the privilege lookup failing, say) broke before the
    // service was entered: it is still a refusal with nothing sent, and is marked as one.
    console.error('[kickscrew/submit] before the service:', e.message);
    return send(res, 500, { ok: false, error: 'The request could not be checked, so it was not started. Nothing was sent. Try again.' });
  }

  try {
    return send(rawRes, 200, await submit({ user, keys, pct, dryRun }));
  } catch (e) {
    // A refusal is raised BEFORE the first write, always → marked. Anything else broke
    // somewhere unknown: for a real send the page must not claim "not sent" (a preview never
    // writes, so its failure is marked).
    if (isKcRefusal(e)) return send(res, e.status, { ok: false, error: e.message, ...e.extra });
    console.error('[kickscrew/submit]', e.message);
    if (dryRun) return send(res, 502, { ok: false, error: 'The preview could not be worked out. Try again.' });
    return send(rawRes, 502, { ok: false, error: 'The send broke part-way, so it is not known what reached KicksCrew. Check the KicksCrew seller portal before trying again.' });
  }
}
export default function handler(req, res) { return kcSubmitHandle(req, res); }
