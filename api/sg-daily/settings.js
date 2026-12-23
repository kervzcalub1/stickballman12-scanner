// POST /api/sg-daily/settings { on?, chatId?, hour?, sendNow? }  ->  { ok, settings, sent? }
//
// The daily Stadium Goods file (docs/context/sg-daily.md): which Telegram chat gets it, from
// which hour (EST), and the switch. Admins only. `sendNow` builds the file for "since the last
// one" and sends it to the saved chat at once (it then counts as the last file).
import { send, applySecurity, rateLimit, requireAdmin, getJsonBody } from '../_lib/util.js';
import { dbConfigured } from '../_lib/db.js';
import { saveSgSettings, readSgSettings, sendSgDaily } from '../_lib/sg-daily.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireAdmin(req, res);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 10 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  let body;
  try { body = (await getJsonBody(req)) || {}; } catch { return send(res, 400, { ok: false, error: 'The request could not be read.' }); }
  const by = user.name || user.username || 'admin';
  try {
    if (body.sendNow === true) {
      const r = await sendSgDaily({ by });
      if (!r.sent) return send(res, 400, { ok: false, error: r.why });
      return send(res, 200, { ok: true, sent: true, counts: r.counts, settings: await readSgSettings() });
    }
    const r = await saveSgSettings({ on: body.on, chatId: body.chatId, hour: body.hour }, by);
    if (r.error) return send(res, 400, { ok: false, error: r.error });
    return send(res, 200, { ok: true, settings: r.settings });
  } catch (e) {
    console.error('[sg-daily/settings]', e.message);
    return send(res, 500, { ok: false, error: body.sendNow ? `The file could not be sent: ${e.message}` : 'The settings could not be saved.' });
  }
}
