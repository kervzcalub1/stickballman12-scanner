// GET /api/recount/report?id=&list=remaining|counted|changes|refused|sites|not_found  -> { ok, rows }
// The lists behind the recount's numbers (docs/context/recount.md), whole — the page turns
// them into CSV files. Warehouse reads them too; what a pair cost is for admins only.
import { send, applySecurity, rateLimit, requireRole, isPrivileged } from '../_lib/util.js';
import { dbConfigured, getRecount, currentRecount, recountReport } from '../_lib/db.js';

const LISTS = ['remaining', 'counted', 'changes', 'refused', 'sites', 'not_found', 'person_site', 'person_pairs'];

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const q = new URL(req.url, 'http://x').searchParams;
  const list = q.get('list') || 'remaining';
  if (!LISTS.includes(list)) return send(res, 400, { ok: false, error: 'Unknown list.' });
  try {
    const recount = q.get('id') ? await getRecount(q.get('id')) : await currentRecount();
    if (!recount) return send(res, 404, { ok: false, error: 'No count has been started yet.' });
    // person_site (the picking list of Correct a location) is the admin's, like the correction itself.
    if ((list === 'person_site' || list === 'person_pairs') && !isPrivileged(user.role)) return send(res, 403, { ok: false, error: 'Admin access required.' });
    const rows = await recountReport(recount, list, { withCost: isPrivileged(user.role),
      username: String(q.get('username') || '').slice(0, 80), site: String(q.get('site') || '').slice(0, 80), q: String(q.get('q') || '').trim().slice(0, 60) || null });
    return send(res, 200, { ok: true, list, recount: { id: recount.id, name: recount.name, status: recount.status }, rows });
  } catch (e) {
    console.error('[recount/report]', e.message);
    return send(res, 500, { ok: false, error: 'Could not read that list. Try again.' });
  }
}
