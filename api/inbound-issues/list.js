// GET /api/inbound-issues/list?view=open|in_progress|waiting|mine|warehouse|resolved|all&days=30|all&from=supplier|online
//   -> { ok, rows, counts:{open,in_progress,waiting,mine,warehouse}, sources:{supplier,online}, canWork, assignees }
// `from` narrows to supplier orders or online orders (left out = both); `counts` follows it.
// `sup` (with from=supplier): one supplier's cases, filtered before the row limit; `suppliers` =
// the names the picker offers. `q`: the search box, applied before the row limit as well (the page
// still matches exactly what it shows).
// Open work is listed whatever its age; `days` trims resolved cases only.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, listInboundIssues, inboundIssueAssignees } from '../_lib/db.js';
import { VIEW_ROLES, canWork, uidOf } from './_shared.js';
import { typeLabel } from '../../src/lib/inboundIssues.js';

const VIEWS = ['open', 'in_progress', 'waiting', 'mine', 'warehouse', 'resolved', 'all'];

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, VIEW_ROLES);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 90 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const url = new URL(req.url, 'http://x');
  const view = url.searchParams.get('view') || 'open';
  if (!VIEWS.includes(view)) return send(res, 400, { ok: false, error: 'Unknown view.' });
  const raw = url.searchParams.get('days');
  const days = !raw || raw === 'all' ? null : Number(raw);
  if (days != null && !(Number.isInteger(days) && days > 0 && days <= 3650))
    return send(res, 400, { ok: false, error: 'days must be a whole number of days, or "all".' });
  const from = url.searchParams.get('from') || '';
  if (from && !['supplier', 'online'].includes(from)) return send(res, 400, { ok: false, error: 'Unknown order type.' });
  try {
    // Never shortened: a shortened supplier or search text would match MORE cases than the page's
    // own (full-text) filter keeps, and those could fill the list in a real match's place.
    const sup = (url.searchParams.get('sup') || '').trim();
    const q = (url.searchParams.get('q') || '').trim();
    if (sup.length > 1000 || q.length > 1000) return send(res, 400, { ok: false, error: 'That search text is too long (1,000 characters at most).' });
    const out = await listInboundIssues({ view, days, uid: uidOf(user), source: from || null, supplier: sup || null, search: q || null, labelOf: typeLabel });
    const work = canWork(user);
    return send(res, 200, { ok: true, ...out, canWork: work, me: uidOf(user), assignees: work ? await inboundIssueAssignees() : [] });
  } catch (e) {
    console.error('[inbound-issues/list]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load inbound issues.' });
  }
}
