// GET  /api/order-ledger            -> { ok, enabled, start, sync, queue, orders, units, unmatched }
// GET  /api/order-ledger?sku=CODE   -> { ok, sku, start, sizes: [{ size, on_hand, committed, available }] }
// GET  /api/order-ledger?view=desk  -> { ok, exceptions, noOrder, notes, platform }   (admin)
// POST /api/order-ledger { start, replace? }   (admin) set the go-live cut-off
// POST /api/order-ledger { action: 'exception_pair', unit, vin, note }   (admin) name the pair that left
// POST /api/order-ledger { action: 'exception_close', unit, note }        (admin) close with a note
// POST /api/order-ledger { action: 'note_done', id }                      (admin)
//
// The order ledger (docs/context/order-ledger.md). Reading: admin, warehouse, PH team. Nothing
// here calls Shopify.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, requireAdmin, isPrivileged } from './_lib/util.js';
import { dbConfigured, orderLedgerStock, shoeStyleKeys, orderLedgerSummary, orderLedgerDesk, closeLedgerException, doneLedgerNote, scanOutPair } from './_lib/db.js';
import { orderLedgerEnabled, orderLedgerMatching, orderLedgerStart, readOrderLedgerSync, setOrderLedgerStart } from './_lib/order-ledger.js';
import { orderLedgerPlatformEnabled, platformLastPass, stockxReadsToday, stockxDailyCap } from './_lib/order-ledger-platform.js';
import { availability, styleKeyOf } from '../src/lib/orderLedger.js';
import { estToday } from '../src/lib/format.js';

const VIN = /^SBM-[A-Z0-9-]{3,40}$/;

// The admin's actions on an exception. -> [status, body]
async function act(body, user) {
  const who = { username: user.username || String(user.uid || ''), name: user.name || user.username || '' };
  const note = String(body.note || '').trim().slice(0, 500);
  const unit = Number(body.unit);
  if (body.action === 'note_done') {
    return (await doneLedgerNote({ id: Number(body.id), who })) ? [200, { ok: true }] : [404, { ok: false, error: 'That note is not open any more.' }];
  }
  if (!Number.isInteger(unit) || unit <= 0) return [400, { ok: false, error: 'Choose the line this is about.' }];
  if (!note) return [400, { ok: false, error: 'Write a note that says what happened. It is kept with the order.' }];
  if (body.action === 'exception_close') {
    return (await closeLedgerException({ unitId: unit, note, who })) ? [200, { ok: true }] : [409, { ok: false, error: 'That line does not need a person any more. Reload the list.' }];
  }
  if (body.action === 'exception_pair') {
    // The pair that left with no scan is marked Shipped the way every scan-out is (scanOutPair),
    // tied to this unit, with the note.
    const vin = String(body.vin || '').trim().toUpperCase();
    if (!VIN.test(vin)) return [400, { ok: false, error: 'Type or scan the sticker (SBM-…) of the pair that left.' }];
    const r = await scanOutPair({ vin, who, ledger: { unitId: unit, by: 'admin', note } });
    if (r.notFound) return [404, { ok: false, error: `No pair wears the sticker ${vin}.` }];
    if (r.refused) return [409, { ok: false, error: r.refused }];
    if (r.already) return [409, { ok: false, error: `${vin} is already marked Shipped. Choose the pair that left for this order, or close the line with a note.` }];
    if (r.ledger) return [409, { ok: false, error: `${vin} is not the shoe and size of this order, or the order does not need a pair any more. Nothing was saved.` }];
    return [200, { ok: true, scan: Number(r.scan.id) }];
  }
  return [400, { ok: false, error: 'Unknown action.' }];
}
import { skuCodes } from '../src/lib/sku.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = req.method === 'POST' ? requireAdmin(req, res) : requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: req.method === 'POST' ? 10 : 120 }))
    return send(res, 429, { ok: false, error: 'Too many requests in a minute. Wait a moment and try again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  try {
    if (req.method === 'POST') {
      const body = await getJsonBody(req);
      if (body.action) { const [status, out] = await act(body, user); return send(res, status, out); }
      const r = await setOrderLedgerStart({ start: body.start, replace: body.replace === true, by: user.name || user.username || null });
      if (r.error) return send(res, r.status, { ok: false, error: r.error });
      return send(res, 200, { ok: true, start: r.start });
    }
    const sp = new URL(req.url, 'http://x').searchParams;
    const sku = String(sp.get('sku') || '').trim().slice(0, 120);
    const start = await orderLedgerStart();
    if (sp.get('view') === 'desk') {
      if (!isPrivileged(user.role)) return send(res, 403, { ok: false, error: 'Only an admin can open this list.' });
      return send(res, 200, { ok: true, ...(await orderLedgerDesk()),
        platform: { enabled: orderLedgerPlatformEnabled(), lastPass: platformLastPass(), stockxReads: await stockxReadsToday(estToday()), stockxCap: stockxDailyCap() } });
    }
    if (sku) {
      // One code of a two-code shoe answers for the whole shoe (both codes' orders, the same pairs).
      const keys = await shoeStyleKeys(skuCodes(sku).map(styleKeyOf).filter(Boolean));
      const { onHand, committed, holds } = await orderLedgerStock(keys);
      return send(res, 200, { ok: true, sku, start, sizes: availability(onHand, committed), holds });
    }
    return send(res, 200, { ok: true, enabled: orderLedgerEnabled(), matching: orderLedgerMatching(), start, sync: await readOrderLedgerSync(), ...(await orderLedgerSummary()) });
  } catch (e) {
    console.error('[order-ledger]', e.message);
    return send(res, 500, { ok: false, error: 'The order ledger could not be read.' });
  }
}
