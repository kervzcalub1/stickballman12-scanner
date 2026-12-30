// GET  /api/order-ledger-goat                               -> { ok, enabled, allowed, state, running, needs, pending, fine, counts }
// POST /api/order-ledger-goat { action: 'check' }           start one full check now (it runs on the server)
// POST /api/order-ledger-goat { action: 'reviewed', id, note }   a person looked at an order that needed one
//
// The GOAT-only cross-check (docs/context/order-ledger.md). Admin only. Read-only on Alias and
// Shopify; no pair is changed from here.
import { getJsonBody, send, applySecurity, rateLimit, requireAdmin } from './_lib/util.js';
import { dbConfigured } from './_lib/db.js';
import { goatCheckList, reviewGoatOrder } from './_lib/ledger-goat-db.js';
import { ledgerGoatEnabled, ledgerGoatAllowed, readGoatCheckState, goatCheckRunning, runGoatCheck, IO } from './_lib/ledger-goat.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireAdmin(req, res);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: req.method === 'POST' ? 20 : 120 }))
    return send(res, 429, { ok: false, error: 'Too many requests in a minute. Wait a moment and try again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    if (req.method === 'POST') {
      const body = await getJsonBody(req);
      const who = user.name || user.username || 'admin';
      if (body.action === 'check') {
        if (!ledgerGoatAllowed()) return send(res, 409, { ok: false, error: 'This server does not read GOAT orders. The check runs on the production server.' });
        if (!IO.ready()) return send(res, 409, { ok: false, error: 'The key for GOAT orders is not set on this server, so the check cannot run.' });
        if (goatCheckRunning(await readGoatCheckState())) return send(res, 200, { ok: true, started: false, running: true });
        // It reads several pages from Alias: it runs on the server, and the page reads the result.
        runGoatCheck({ deep: true, by: who }).catch((e) => console.error('[ledger-goat] check now', e.message));
        return send(res, 200, { ok: true, started: true, running: true });
      }
      if (body.action === 'reviewed') {
        const id = String(body.id || '').trim().slice(0, 40);
        const note = String(body.note || '').trim().slice(0, 500);
        if (!id) return send(res, 400, { ok: false, error: 'Choose the order this is about.' });
        if (!note) return send(res, 400, { ok: false, error: 'Write a note that says what you found. It is kept with the order.' });
        return (await reviewGoatOrder({ id, note, who }))
          ? send(res, 200, { ok: true })
          : send(res, 409, { ok: false, error: 'That order does not need a person any more. Reload the list.' });
      }
      return send(res, 400, { ok: false, error: 'Unknown action.' });
    }
    const state = await readGoatCheckState();
    return send(res, 200, { ok: true, enabled: ledgerGoatEnabled(), allowed: ledgerGoatAllowed(), state, running: goatCheckRunning(state), ...(await goatCheckList()) });
  } catch (e) {
    console.error('[order-ledger-goat]', e.message);
    return send(res, 500, { ok: false, error: 'The GOAT order check could not be read.' });
  }
}
