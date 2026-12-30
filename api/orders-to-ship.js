// GET  /api/orders-to-ship                      -> { ok, on, orders: [{ id, name, platform, platform_order_no, ordered_at, ship_by, trackings, carrier, units }] }
// POST /api/orders-to-ship { cancel: id, reason } -> { ok, released, message }
//
// Orders to ship (docs/context/order-ledger.md): every order with a pair still reserved, most
// urgent first, and the "Cancelled order" button. Warehouse + admin - they are the ones who ship.
// Never the PH team, never a supplier. The button gives the order's reserved pairs back with the
// reason, who and when. It changes NO pair: a pair that cannot be found is reported on Inventory,
// a defective one on Inbound Issues (owner, 2026-12-29).
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from './_lib/util.js';
import { dbConfigured, ordersToShip, cancelLedgerOrder } from './_lib/db.js';
import { orderLedgerMatching, orderLedgerStart } from './_lib/order-ledger.js';
import { CANCEL_REASONS, orderWords } from '../src/lib/orderLedger.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: req.method === 'POST' ? 60 : 120 }))
    return send(res, 429, { ok: false, error: 'Too many requests in a minute. Wait a moment and try again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    if (req.method === 'GET') {
      const start = await orderLedgerStart();
      return send(res, 200, { ok: true, on: orderLedgerMatching() && !!start, start, orders: start ? await ordersToShip() : [] });
    }
    const body = await getJsonBody(req);
    const id = String(body.cancel || '').trim();
    const why = CANCEL_REASONS[body.reason];
    if (!/^\d{1,30}$/.test(id)) return send(res, 400, { ok: false, error: 'Choose the order that was cancelled.' });
    if (!why) return send(res, 400, { ok: false, error: 'Choose why the order was cancelled.' });
    const who = { username: user.username || String(user.uid || ''), name: user.name || user.username || '' };
    const r = await cancelLedgerOrder({ id, reason: body.reason, who });
    if (r.missing) return send(res, 404, { ok: false, error: 'That order is not on record any more. Reload the list.' });
    if (r.nothing) return send(res, 409, { ok: false, error: `${orderWords(r.order)} has no pair waiting to ship any more. It was already shipped or cancelled. Reload the list.` });
    const n = r.released;
    const message = [
      `${orderWords(r.order)} is recorded as cancelled. ${n === 1 ? 'Its pair is' : `Its ${n} pairs are`} no longer reserved.`,
      r.afterScan ? `${r.afterScan === 1 ? 'One pair was' : `${r.afterScan} pairs were`} already scanned out for this order: an admin will check ${r.afterScan === 1 ? 'it' : 'them'}.` : '',
      why.next,
    ].filter(Boolean).join(' ');
    return send(res, 200, { ok: true, released: n, afterScan: r.afterScan, message });
  } catch (e) {
    console.error('[orders-to-ship]', e.message);
    // A failed READ must not say "could not be saved": nothing was being saved.
    return send(res, 500, { ok: false, error: req.method === 'GET'
      ? 'The orders to ship could not be read. Try again; if it fails again, tell a lead.'
      : 'That could not be saved. Try again; if it fails again, tell a lead.' });
  }
}
