// POST /api/inbound-issues/order-search
//   { id, orderNumber, merchant? }            start a search → { ok, started, row }
//   { id, action: 'use', key, on }            tick one email in / out → { ok, row }
//   { id, action: 'received' }                read again what we scanned in → { ok, row }
// A person types the order number on a case (and may pick the merchant); the connected
// mailboxes are searched IN THE BACKGROUND (it follows the order's tracking numbers, so it does
// not fit in one request) and the order file is saved on the case
// (`inbound_issues.order_lookup`), which every open page then re-reads by itself.
// Read-only towards stock, costs and orders. PH + admin (they work the claim); everyone who
// sees the case sees the file.
import { send, applySecurity, rateLimit, requireRole, getJsonBody } from '../_lib/util.js';
import { dbConfigured, getInboundIssue } from '../_lib/db.js';
import { startOrderSearch, setEmailUsed, refreshReceived, cleanOrderNumber, cleanMerchant, ORDER_NO_MIN } from '../_lib/issue-order-search.js';
import { VIEW_ROLES, canWork, actorOf, idOf } from './_shared.js';

// The tests put stand-ins here (a mailbox that answers from memory).
export const IO = {};

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, VIEW_ROLES);
  if (!user) return;
  if (!canWork(user)) return send(res, 403, { ok: false, error: 'The PH team searches the order emails — ask them to look this one up.' });
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Too many requests — wait a minute.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const b = await getJsonBody(req);
  const id = idOf(b.id);
  if (!id) return send(res, 400, { ok: false, error: 'Which case?' });
  const actor = actorOf(user);
  try {
    if (b.action === 'use') {
      const r = await setEmailUsed(id, String(b.key || '').slice(0, 60), b.on === true, { actor, io: IO });
      if (!r.ok) return send(res, 409, { ok: false, error: r.why === 'email' ? 'That email is no longer in the file — it was searched again.' : r.why === 'busy' ? 'The file was changing — try that again.' : 'There is no finished search on this case.' });
      return send(res, 200, { ok: true, row: r.row });
    }
    if (b.action === 'received') {
      const r = await refreshReceived(id, { io: IO });
      if (!r.ok) return send(res, 409, { ok: false, error: 'There is no finished search on this case.' });
      return send(res, 200, { ok: true, row: r.row });
    }
    const orderNumber = cleanOrderNumber(b.orderNumber);
    if (!orderNumber) return send(res, 400, { ok: false, error: `Type the order number: at least ${ORDER_NO_MIN} letters or digits.` });
    // The merchant only ranks what is found. It joins the shared list through "+ Add a merchant…"
    // (api/inbound-issues/merchants.js), never by being sent here.
    const merchant = cleanMerchant(b.merchant);
    const r = await startOrderSearch(id, orderNumber, merchant, { actor, io: IO, wait: IO.wait === true });
    if (!r.started && r.why === 'gone') return send(res, 404, { ok: false, error: 'That case no longer exists.' });
    if (!r.started) return send(res, 409, { ok: false, error: 'A search is already running on this case. It fills in by itself when it is done.' });
    return send(res, 200, { ok: true, started: true, row: await getInboundIssue(id) });
  } catch (e) {
    console.error('[inbound-issues/order-search]', e.message);
    return send(res, 500, { ok: false, error: 'Could not search the mailboxes.' });
  }
}
