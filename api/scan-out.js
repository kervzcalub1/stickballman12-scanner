// GET  /api/scan-out                 -> { ok, mine, people, outToday, myToday, shopify, undoMinutes }
// POST /api/scan-out { vin }         -> { ok, scan, item }            one pair out (saved at once)
// POST /api/scan-out { undo: id }    -> { ok, scan, restored }        take a scan back
// Where the order ledger is on and its start is set (docs/context/order-ledger.md), a scan is
// also tied to its order:
// POST /api/scan-out { label }                -> { ok, order }   a shipping label: which order it is for
// POST /api/scan-out { vin, label }           -> the pair must fit that order
// POST /api/scan-out { vin }                  -> the one order without a label that fits, or
//                                                409 { choose: [...] } when a person must pick
// POST /api/scan-out { vin, unit }            -> the order the person picked
//
// Scan Out (docs/context/scan-out.md): every pair that leaves the building is scanned, and the
// scan is saved the moment it is made - no list to submit. The pair goes to `shipped`. This is
// what keeps OUR count the master after the recount: receiving adds, this takes away.
// Warehouse + admin. Never the PH team, never a supplier.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from './_lib/util.js';
import { dbConfigured, scanOutPair, undoScanOut, scanOutToday, inboundHoldsByVin, inboundHoldMessage, recordScanFailure, orderLedgerLabel, addLedgerNote } from './_lib/db.js';
import { orderLedgerMatching, orderLedgerStart } from './_lib/order-ledger.js';
import { labelKeys, isCommitted, orderWords, orderNo, unitWords, pairWords, expectsLabel, PLATFORM_LABEL } from '../src/lib/orderLedger.js';
import { PH_DATETIME } from '../src/lib/format.js';

const VIN = /^SBM-[A-Z0-9-]{3,40}$/;
const at = (v) => (v ? `${PH_DATETIME.format(new Date(v))} EST` : '');
const NOT_A_VIN = 'Scan the sticker (VIN, SBM-…) on the pair, not the box barcode.';

// With matching off a scan is answered as it was before the ledger: without its order fields.
const plainScan = ({ order_unit_id, order_state, matched_by, ...scan }) => scan;

// One order unit as the page's dropdown shows it.
const choice = (u) => ({ unit: Number(u.id), platform: u.platform, platformLabel: PLATFORM_LABEL[u.platform] || u.platform || 'Unknown',
  order: orderNo(u), ordered_at: u.ordered_at, ship_by: u.ship_by, tracked: expectsLabel(u) });

/** What a scanned shipping label is for. -> { status, body } (200 = an order with a pair still to scan). */
async function labelAnswer(raw) {
  const keys = labelKeys(raw);
  const orders = keys.length ? await orderLedgerLabel(keys) : [];
  if (!orders.length) {
    return { status: 404, why: 'not_found', body: { ok: false, labelUnknown: true,
      error: `“${String(raw).slice(0, 60)}” is not a sticker, and no order on record has this tracking number. Scan the SBM-… sticker on the pair. If this is a shipping label, scan the pair’s sticker and choose the order from the list.` } };
  }
  const open = orders.find((o) => o.units.some(isCommitted));
  if (open) {
    const left = open.units.filter(isCommitted);
    return { status: 200, body: { ok: true, order: { id: open.id, platform: open.platform, platformLabel: PLATFORM_LABEL[open.platform] || open.platform,
      order: orderNo(open), ship_by: open.ship_by, pairs: left.map((u) => ({ shoe: u.title, size: u.variant_title || u.size_key })), words: left.map(unitWords).join('; ') } } };
  }
  const o = orders[0];
  const scanned = o.units.filter((u) => u.state === 'shipped' && u.vin);
  if (scanned.length) {
    return { status: 409, why: 'already_done', body: { ok: false, labelDone: true,
      error: `This label is for ${orderWords(o)}. Its pair was already scanned out: sticker ${scanned[0].vin}, ${at(scanned[0].scanned_at)}. Do not ship a second pair. Give this label to a lead.` } };
  }
  if (o.cancelled_at || o.ship_state === 'cancelled' || o.units.some((u) => u.state === 'released')) {
    return { status: 409, why: 'refused', body: { ok: false, labelCancelled: true,
      error: `This label is for ${orderWords(o)}, which was cancelled. Do not ship it. Put the pair back on its shelf and give this label to a lead.` } };
  }
  return { status: 409, why: 'refused', body: { ok: false, labelDone: true,
    error: `This label is for ${orderWords(o)}. That order has no pair left to scan out. Give this label to a lead.` } };
}

// A sticker scan the order ledger did not let through: the sentence, and what the page needs.
function ledgerRefusal(m, it, vin) {
  const pair = pairWords(it);
  if (m.choose && !m.refuse) {
    return { failure: null, body: { ok: false, choose: m.choose.map(choice), scanLabel: !!m.scanLabel,
      item: { vin, name: it.name, sku: it.sku, size: it.size },
      error: m.scanLabel
        ? `Scan the shipping label first. ${pair} is on ${m.choose.length === 1 ? 'an order that has' : 'orders that have'} a shipping label: ${m.choose.map(orderWords).join('; ')}. If the label cannot be scanned, choose the order from the list.`
        : `${m.choose.length} orders are waiting for ${pair}. Choose the order this pair is for.` } };
  }
  if (m.refuse === 'taken') {
    return { failure: 'refused', body: { ok: false, refused: true, ...(m.choose?.length ? { choose: m.choose.map(choice) } : {}), item: { vin, name: it.name, sku: it.sku, size: it.size },
      error: m.choose?.length ? 'That order is no longer waiting for this pair (another scan took it, or it was cancelled). Choose another order from the list.'
        : 'That order is no longer waiting for this pair (another scan took it, or it was cancelled). Scan the pair again.' } };
  }
  if (m.refuse === 'mismatch') {
    return { failure: 'refused', body: { ok: false, refused: true, mismatch: true,
      error: `This label is for ${unitWords(m.unit)}. The pair you scanned is ${pair}. Nothing was saved. Scan the right pair, or scan the label that belongs to this pair.` } };
  }
  if (m.refuse === 'already_bound') {
    return { failure: 'refused', note: true, body: { ok: false, refused: true, labelDone: true,
      error: `The pair for this label (${orderWords(m.unit)}) was already scanned out: sticker ${m.scan?.vin || 'unknown'}, ${at(m.scan?.created_at)}${m.scan?.by ? `, by ${m.scan.by}` : ''}. Nothing was saved. Do not ship a second pair: set this pair aside and tell a lead.` } };
  }
  return { failure: 'refused', body: { ok: false, refused: true, labelDone: true,
    error: 'The order for this label has no pair left to scan out (it was cancelled or already shipped). Nothing was saved. Set the pair aside and give the label to a lead.' } };
}

const matchingOn = async () => orderLedgerMatching() && !!(await orderLedgerStart());

export default async function handler(req, res) {
  applySecurity(req, res);
  if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
  if (!user) return;
  // A fast scanner is one pair every second or two: generous, but not unlimited.
  if (!rateLimit(req, req.method === 'POST' ? { windowMs: 60_000, max: 240 } : { windowMs: 60_000, max: 240 }))
    return send(res, 429, { ok: false, error: 'Slow down a moment, then scan again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const who = { username: user.username || String(user.uid || ''), name: user.name || user.username || '' };
  const admin = isPrivileged(user.role);
  // Every scan that is NOT saved leaves a row (scan_failures), written here so it does not
  // depend on the phone getting a second request out. Never lets a refusal turn into a 500.
  const failed = (code, reason, detail) => recordScanFailure({ code: String(code).slice(0, 120), reason, detail: String(detail || '').slice(0, 300) || null, screen: 'scan-out', userName: who.name || who.username })
    .catch((e) => console.error('[scan-out] failure log', e.message));

  try {
    if (req.method === 'GET') {
      const all = admin && new URL(req.url, 'http://x').searchParams.get('all') === '1';
      const ledger = await matchingOn();
      return send(res, 200, { ok: true, ...(await scanOutToday({ username: who.username, all, ledger })), ...(ledger ? { ledger } : {}) });
    }
    const body = await getJsonBody(req);

    if (body.undo != null) {
      const id = Number(body.undo);
      if (!Number.isInteger(id) || id <= 0) return send(res, 400, { ok: false, error: 'Which scan?' });
      const r = await undoScanOut({ id, who, admin });
      if (r.missing) return send(res, 404, { ok: false, error: 'That scan is not on record.' });
      if (r.denied) return send(res, 409, { ok: false, error: r.denied });
      return send(res, 200, { ok: true, scan: (await matchingOn()) ? r.scan : plainScan(r.scan), restored: r.restored, flagsRestored: r.flagsRestored });
    }

    // Tying a pair to its order happens only where the order ledger is on AND its start is set.
    // Otherwise `ledger` stays null and everything below is exactly what it was before the ledger.
    const matching = await matchingOn();
    const labelRaw = String(body.label || '').trim().slice(0, 120);

    // A shipping label on its own: say which order it is for (nothing is saved).
    // With matching off, `label` is ignored: this request is refused below as any bad scan is.
    if (matching && body.vin == null && labelRaw) {
      const a = await labelAnswer(labelRaw);
      if (a.status !== 200) await failed(labelRaw, a.why, a.body.error);
      return send(res, a.status, a.body);
    }

    const vin = String(body.vin || '').trim().toUpperCase();
    if (!VIN.test(vin)) {
      await failed(body.vin || '(empty)', 'not_a_vin', 'scanned something that is not a 1ID');
      return send(res, 400, { ok: false, notVin: true, error: NOT_A_VIN });
    }
    const unitId = Number(body.unit);
    const ledger = !matching ? null
      : Number.isInteger(unitId) && unitId > 0 ? { unitId }
        : labelRaw ? { label: labelKeys(labelRaw) } : {};
    // A pair held by an open inbound issue moves only through its case (inbound-issues.md).
    // This read is for the sentence that names the case; the refusal itself is decided again
    // inside scanOutPair, on the pair's status under its row lock (a hold IS status 'issue').
    const holds = await inboundHoldsByVin([vin]);
    if (Object.keys(holds).length) {
      const msg = inboundHoldMessage(holds); await failed(vin, 'refused', msg);
      return send(res, 409, { ok: false, refused: true, error: msg });
    }
    const r = await scanOutPair({ vin, who, ledger });
    if (r.ledger) {
      const x = ledgerRefusal(r.ledger, r.item, vin);
      if (x.failure) await failed(vin, x.failure, x.body.error);
      // A second pair for a label whose pair already left: an admin should hear of it.
      if (x.note) {
        await addLedgerNote({ orderId: r.ledger.unit.shopify_order_id, unitId: Number(r.ledger.unit.id), kind: 'second_pair_for_label', vin, by: who.name || who.username,
          text: `${who.name || who.username} scanned sticker ${vin} for the label of ${orderWords(r.ledger.unit)}, whose pair was already scanned out (sticker ${r.ledger.scan?.vin || 'unknown'}). The scan was refused.` })
          .catch((e) => console.error('[scan-out] ledger note', e.message));
      }
      return send(res, 409, x.body);
    }
    if (r.notFound) { await failed(vin, 'not_found', 'no pair wears this sticker'); return send(res, 404, { ok: false, notFound: true, error: `No pair wears the sticker ${vin}.` }); }
    if (r.refused) { await failed(vin, 'refused', r.refused); return send(res, 409, { ok: false, refused: true, error: r.refused }); }
    if (r.already) {
      await failed(vin, 'already_done', r.already.viaScan ? `already scanned out by ${r.already.by || '—'}` : 'already Shipped, not by Scan Out');
      return send(res, 409, { ok: false, already: r.already,
        item: { vin: r.item.vin, name: r.item.name, sku: r.item.sku, size: r.item.size },
        error: r.already.viaScan ? `${vin} is already scanned out.` : `${vin} is already marked Shipped.` });
    }
    const it = r.item;
    return send(res, 200, { ok: true, scan: { ...(matching ? r.scan : plainScan(r.scan)), id: Number(r.scan.id) },
      item: { vin: it.vin, name: it.name, sku: it.sku, size: it.size, image: it.image_url || null, was: r.scan.prev_status, shelf: it.location_code || null },
      // Only where the order ledger is on: the order this pair was tied to, or that none was found.
      ...(ledger ? { orderState: r.scan.order_state, matchedBy: r.scan.matched_by, orderLeft: r.orderLeft || 0,
        order: r.order ? { platform: r.order.platform, platformLabel: PLATFORM_LABEL[r.order.platform] || r.order.platform, order: orderNo(r.order) } : null } : {}) });
  } catch (e) {
    console.error('[scan-out]', e.message);
    return send(res, 500, { ok: false, error: 'The scan could not be saved. Scan the pair once more; if it fails again, set the pair aside and tell a lead.' });
  }
}
