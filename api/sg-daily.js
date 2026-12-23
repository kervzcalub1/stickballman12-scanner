// GET /api/sg-daily?from=2026-12-22T15:00&to=2026-12-23T07:00  ->  { ok, rows, matches, counts, from, to, logSince, last, settings?, canEdit }
//
// The Stadium Goods daily check (docs/context/sg-daily.md): the Stadium Goods orders that came
// in during a time (EST wall-clock values; default = since the last daily file, else since
// 3:00 PM EST yesterday, until now), each with what other platforms sold in that shoe + size
// and a verdict. Read from our own tables; read-only.
import { send, applySecurity, rateLimit, requireRole, isPrivileged } from './_lib/util.js';
import { dbConfigured } from './_lib/db.js';
import { buildSgDaily, readSgLast, readSgSettings } from './_lib/sg-daily.js';
import { estInstant, defaultFrom } from '../src/lib/sgDaily.js';

const MAX_DAYS = 14;
export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 40 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    const u = new URL(req.url, 'http://x');
    const now = new Date();
    const last = await readSgLast();
    const qf = u.searchParams.get('from'); const qt = u.searchParams.get('to');
    const from = qf ? estInstant(qf) : (last?.to || defaultFrom(now));
    const to = qt ? estInstant(qt) : now.toISOString();
    if (!from || !to) return send(res, 400, { ok: false, error: 'The From and To times could not be read. Pick a date and a time for each.' });
    if (new Date(to) <= new Date(from)) return send(res, 400, { ok: false, error: 'The To time must be after the From time.' });
    if (new Date(to) - new Date(from) > MAX_DAYS * 86_400_000) return send(res, 400, { ok: false, error: `Pick a time of ${MAX_DAYS} days or less.` });
    const data = await buildSgDaily({ from, to });
    const canEdit = isPrivileged(user.role);
    const { listed, ...out } = data;
    const lastOut = last ? { from: last.from, to: last.to, at: last.at, by: last.by, counts: last.counts } : null;
    return send(res, 200, { ok: true, ...out, last: lastOut, canEdit, ...(canEdit ? { settings: await readSgSettings() } : {}) });
  } catch (e) {
    console.error('[sg-daily]', e.message);
    return send(res, 500, { ok: false, error: 'Could not load the Stadium Goods check.' });
  }
}
