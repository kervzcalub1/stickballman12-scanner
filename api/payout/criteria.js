// GET  /api/payout/criteria                     -> { ok, criteria, saved, by, when, defaults, limits }
// POST /api/payout/criteria { criteria: {...} } -> { ok, criteria }            ADMIN only
//
// The purchasing criteria (T-1427): what a product must meet for a green light — minimum market
// sales a month, minimum ROI, minimum profit a pair. Everyone who can use the Payout Calculator
// can READ them (the screen prints the rule under every call; suppliers included — they already
// see the call itself). Only an admin can change them: this is the rule that lets a buy go ahead
// without the owner, so it is the owner's to set. docs/context/payout-calculator.md
import { getJsonBody, send, applySecurity, rateLimit, requireRole, requireAdmin } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { criteriaInfo, saveCriteria } from '../_lib/criteria.js';
import { criteriaProblems, DEFAULT_CRITERIA, CRITERIA_LIMITS } from '../../src/lib/payout.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = req.method === 'GET'
    ? requireRole(req, res, ['warehouse', 'ph_team', 'supplier'])   // admin/superadmin auto-allowed
    : requireAdmin(req, res);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  if (req.method === 'GET') {
    let info;
    try { info = await criteriaInfo(); }
    catch { return send(res, 503, { ok: false, error: 'The purchasing criteria couldn’t be read just now.' }); }
    return send(res, 200, { ok: true, ...info, defaults: DEFAULT_CRITERIA, limits: CRITERIA_LIMITS });
  }
  const body = await getJsonBody(req);
  const problems = criteriaProblems(body.criteria);
  if (problems.length) return send(res, 400, { ok: false, error: problems.join(' ') });
  const criteria = await saveCriteria(body.criteria, user.name || user.username || 'admin');
  return send(res, 200, { ok: true, criteria });
}
