// POST /api/restock/run  ->  { ok, started }
//
// Work the restock list out again, now. The run happens on the SERVER and is not waited
// for: the page reads its progress from the run state (app_settings.restock_run) and the
// rows when they land. It never posts to Telegram — only the worker's own runs do.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { runRestock, readRestockRun, restockRunning } from '../_lib/restock.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  // Each run pages the whole sales window from Shopify (cached 30 minutes): not a button to hammer.
  if (!rateLimit(req, { windowMs: 60_000, max: 6 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  if (restockRunning(await readRestockRun())) return send(res, 200, { ok: true, started: false });
  runRestock({ by: user.name || user.username || 'someone' }).catch((e) => console.error('[restock/run]', e.message));
  return send(res, 200, { ok: true, started: true });
}
