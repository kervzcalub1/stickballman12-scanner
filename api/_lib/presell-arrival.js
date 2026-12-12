// In-transit pre-sell: what happens when the pairs ARRIVE (docs/context/presell-listings.md →
// "In transit"). Alex, 2026-10-10: list a shipment on Alias + StockX while it's on the truck.
//
// BY THE PAIR (owner, 2026-10-11). The first build took ANY receive of the SKU + size as
// "arrived" and deleted every unsold listing — Brent received the first 37 of 213 Jordan 1
// Royal pairs and 162 pairs' listings came down. Now a receive only COUNTS:
//   · arrived pairs first cover pairs already SOLD in transit → set aside for those buyers;
//   · the rest are RELEASED to normal inventory for PH / Nikki to list;
//   · NOTHING is deleted here. A pre-sell listing comes down on a platform once PH has listed
//     a released pair there (AL / SX in the PH grid) or it sold — one for one (phTookOver),
//     checked right after each PH save (onPhSaved) and every 15 min (checkReleased). So a
//     pair is never unlisted in between.
// "Arrived" = received in any batch except Existing Stock and a recount / rescale (stock we
// already hold, counted again — the Nov 20 recount was posted as 18 pairs arriving).
// A pre-sell whose orders are all done is CLOSED first (closeFinishedPresell), so a later buy of
// the same shoe + size is plain stock, never "set aside for buyers" (2026-12-10).
// Runs ONLY where PRESELL_WATCH=on — the one environment allowed to act on the shared accounts.
import {
  presellTransitMatches, claimPresellArrival, batchKindAndCode, getPresellStock, insertPresellArrival,
  presellRowsForPh, presellRowsWithReleased, presellLinkedPoIds, presellPoStatus, setPresellAtRiskAlerted,
  trackingForBatchBoxes, closeFinishedPresell, presellFinishedCandidates,
  presellShippedStatuses, reopenPresellSalesByStatus, reopenPresellSalesNoStatus,
} from './db.js';
import { PLATFORM_LABEL, reconcileStock } from './presell.js';
import { sendPresellSale } from './telegram.js';
import { arrivalSplit, pairsOwed } from '../../src/lib/presellDetails.js';
import { statusKnownDone } from '../../src/lib/presellFulfill.js';

export const arrivalsEnabled = (env = process.env) => String(env.PRESELL_WATCH || '').trim().toLowerCase() === 'on';

const norm = (sku, size) => `${String(sku || '').toUpperCase()}|${String(size || '').replace(/[^0-9.]/g, '')}`;
const pairs = (n) => `${n} pair${n === 1 ? '' : 's'}`;

// n pairs of one in-transit row arrived: count them, post one message. Returns what happened.
// `tracks` = the tracking numbers of the boxes these pairs came out of (BY BOX — the plan in
// docs/presell-box-tracking-plan.md), named on the post when known.
export async function countArrival(stock, n, batchCode, { notify = sendPresellSale, tracks = [] } = {}) {
  let row = stock; let claimed = null; let split = null;
  for (let attempt = 0; attempt < 3 && !claimed; attempt++) {
    split = arrivalSplit(row, n);
    if (!split.n) return null;   // every pair of this shipment had already arrived
    claimed = await claimPresellArrival(row.id, batchCode, { prevArrived: Number(row.arrived_qty || 0), n: split.n, release: split.release });
    if (!claimed) { row = await getPresellStock(row.id); if (!row?.in_transit || row.arrived_at) return null; }
  }
  if (!claimed) return null;
  await insertPresellArrival({ stock_id: claimed.id, batch_code: batchCode, pairs: split.n, set_aside: split.aside, released: split.release });
  const qty = Number(claimed.qty); const arrived = Number(claimed.arrived_qty); const sold = Number(claimed.sold);
  const RULE = '━━━━━━━━━━━━━━━━';
  const lines = [
    { b: split.full ? '📦 ALL ARRIVED — in-transit pre-sell' : `📦 ${pairs(split.n).toUpperCase()} ARRIVED — in-transit pre-sell` },
    '',
    { b: claimed.name || claimed.sku },
    `${claimed.sku} · size ${claimed.size}${batchCode ? ` · received in ${batchCode}` : ''}`,
    ...(claimed.supplier ? [{ b: 'Supplier:', t: ` ${claimed.supplier}` }] : []),
    ...(claimed.po_code ? [{ b: 'PO:', t: ` ${claimed.po_code}` }] : []),
    ...(tracks.length ? [{ b: tracks.length === 1 ? 'Box:' : 'Boxes:', t: ` ${tracks.join(', ')}` }] : []),
    { b: 'Arrived so far:', t: ` ${arrived} of ${qty}${split.full ? '' : ` · still on the way: ${qty - arrived}`}` },
    RULE,
    { b: split.aside ? '⚠️ WAREHOUSE' : '📦 WAREHOUSE' },
    split.aside
      ? `Set ${pairs(split.aside)} aside for buyers who bought in transit — don't inbound ${split.aside === 1 ? 'it' : 'them'}. Inbound and list ${split.release}.`
      : `Nothing owed to buyers from these — inbound and list all ${split.n}.`,
    ...(pairsOwed(claimed) ? [`Still owed to buyers from the next arrivals: ${pairs(pairsOwed(claimed))} (sold in transit: ${sold}).`] : []),
    RULE,
    { b: 'Listings:', t: ` the pre-sell listings stay up — each one comes down when PH / Nikki lists one of these ${split.release} pair${split.release === 1 ? '' : 's'} on that platform.` },
  ];
  let notified = true;
  try { await notify(lines); } catch (e) { notified = false; console.error('[presell-arrival] message failed:', e.message); }
  return { stockId: claimed.id, ...split, arrived, notified };
}

// Called by insertItems after every receive commit (fire-and-forget).
export async function onItemsReceived(batchId, items, opts = {}) {
  if (!(opts.enabled ?? arrivalsEnabled())) return [];
  // A GS pair RECEIVED AS MEN'S (receiving.md) is stored under the men's code, with what the
  // box says in originalSku / originalSize — and the pre-sell was listed under what the box
  // says. So each pair is offered under both codes, the box's first, and counted ONCE, for
  // the first one a waiting pre-sell row carries (2026-12-13: it matched the men's code only,
  // so a GS pre-sell that landed was never seen to arrive).
  const pairs = [];
  for (const it of items || []) {
    if (!it?.sku || !it?.size) continue;
    const keys = [];
    if (it.originalSku) keys.push(norm(it.originalSku, it.originalSize || it.size));
    keys.push(norm(it.sku, it.size));
    pairs.push({ keys: [...new Set(keys)], boxId: it.boxId });
  }
  if (!pairs.length) return [];
  await closeFinished(opts);
  const asked = [...new Set(pairs.flatMap((p) => p.keys))];
  const matches = await presellTransitMatches(asked.map((k) => { const [sku, size] = k.split('|'); return { sku, size }; }));
  if (!matches.length) return [];
  const waiting = new Set(matches.map((m) => norm(m.sku, m.size)));
  const counts = new Map();
  const boxesOf = new Map();   // key → receiving box ids the pairs came out of
  for (const p of pairs) {
    const k = p.keys.find((x) => waiting.has(x));
    if (!k) continue;
    counts.set(k, (counts.get(k) || 0) + 1);
    if (p.boxId != null) boxesOf.set(k, new Set([...(boxesOf.get(k) || []), Number(p.boxId)]));
  }
  const batch = batchId ? await batchKindAndCode(batchId) : null;
  if (batch?.kind === 'existing' || batch?.kind === 'rescale') return [];
  let trackOf = new Map();
  try { trackOf = await trackingForBatchBoxes([...boxesOf.values()].flatMap((x) => [...x])); }
  catch (e) { console.error('[presell-arrival] box tracking:', e.message); }
  const done = [];
  for (const m of matches) {
    const k = norm(m.sku, m.size);
    const tracks = [...new Set([...(boxesOf.get(k) || [])].map((id) => trackOf.get(id)).filter(Boolean))];
    const r = await countArrival(m, counts.get(k) || 0, batch?.batch_code, { ...opts, tracks });
    if (r) done.push(r);
  }
  return done;
}

// Close every in-transit row whose orders are all shipped or cancelled and that has nothing
// listed any more. Before each arrival count, and every 15 min so the Stock tab stops saying
// "still on the way". Silent — nothing for anyone to do. Never throws into a receive.
const heldSaid = new Set();
export async function closeFinished(opts = {}) {
  if (!(opts.enabled ?? arrivalsEnabled())) return [];
  try {
    // Only an order status we KNOW means shipped or cancelled may close a row. A status
    // nobody has seen before keeps it open (said once in the log, with the status).
    // First put right any order stored as "shipped" on a status we do not know means shipped
    // (rows from before the allowlist): it waits again, so it is owed a pair and re-read.
    for (const r of await presellShippedStatuses()) {
      if (statusKnownDone(r.platform, r.order_status)) continue;
      const back = await reopenPresellSalesByStatus(r.platform, r.order_status);
      if (back.length) console.warn(`[presell-arrival] ${back.length} ${r.platform} order(s) with status "${r.order_status}" were stored as shipped — back to To ship (unrecognised status)`);
    }
    const blank = await reopenPresellSalesNoStatus();
    if (blank.length) console.warn(`[presell-arrival] ${blank.length} order(s) stored as shipped with no status — to be read again`);
    const ok = [];
    for (const c of await presellFinishedCandidates()) {
      const odd = (c.orders || []).filter((o) => !statusKnownDone(o.platform, o.status));
      if (!odd.length) { ok.push(c.id); continue; }
      const key = `${c.id}|${odd.map((o) => o.status).sort().join(',')}`;
      if (!heldSaid.has(key)) {
        if (heldSaid.size > 500) heldSaid.clear();
        heldSaid.add(key);
        console.warn(`[presell-arrival] ${c.sku} ${c.size} not closed: no known shipped/cancelled status on ${odd.map((o) => `${o.platform} ${o.order} "${o.status ?? ''}"`).join(', ')}`);
      }
    }
    const closed = await closeFinishedPresell(ok);
    if (closed.length) console.log(`[presell-arrival] closed ${closed.length} finished in-transit row(s): ${closed.map((r) => `${r.sku} ${r.size}`).join(', ')}`);
    return closed;
  } catch (e) { console.error('[presell-arrival] close finished:', e.message); return []; }
}

// PH listed (or sold) released pairs → take the same number of pre-sell listings down on that
// platform. After a PH save for these SKU + sizes, and every 15 min for every such row.
async function release(ids, opts) {
  const out = [];
  for (const id of ids) {
    const removed = await reconcileStock(id, 'ph-listed', 'ph_listed');
    if (removed.length) out.push({ stockId: id, removed });
  }
  if (out.length && opts.notify !== false) {
    const lines = [{ b: '🔄 PH LISTED ARRIVED PAIRS — pre-sell listings taken down' }];
    for (const r of out) {
      const st = await getPresellStock(r.stockId);
      const ok = (p) => r.removed.filter((x) => x.ok && x.platform === p).length;
      lines.push(`${st?.sku} · size ${st?.size}: ${['alias', 'stockx'].filter(ok).map((p) => `${PLATFORM_LABEL[p]} ${ok(p)}`).join(', ') || 'none'}`);
      const bad = r.removed.filter((x) => !x.ok);
      if (bad.length) lines.push(`   ⚠️ couldn't take down ${bad.length}: ${bad.map((x) => `${PLATFORM_LABEL[x.platform]}: ${x.error}`).join('; ')}`);
    }
    try { await (opts.send || sendPresellSale)(lines); } catch (e) { console.error('[presell-arrival] release message failed:', e.message); }
  }
  return out;
}
export async function onPhSaved(pairsList, opts = {}) {
  if (!(opts.enabled ?? arrivalsEnabled())) return [];
  const ids = (await presellRowsForPh(pairsList)).map((r) => Number(r.id));
  return ids.length ? release(ids, opts) : [];
}
export async function checkReleased(opts = {}) {
  if (!(opts.enabled ?? arrivalsEnabled())) return [];
  return release(await presellRowsWithReleased(), opts);
}

// ORDERS AT RISK (store-orders-plan §4.9 b). Once a PO has landed, a pair sold against it
// that never arrived on it is an order we can't fill — say so in the pre-sell group, once
// per change of the number (presell_stock.at_risk_alerted), and again when it clears.
// The row's CURRENT PO is checked, and — for a size split over several orders — every other
// order that still has pairs listed against it (owner, 2026-12-12: the older order lands
// first, and it is not the current one). A row's number is the sum over its landed orders;
// a link left at 0 pairs (re-pointed long ago) stays out, as before.
export async function checkAtRisk(opts = {}) {
  if (!(opts.enabled ?? arrivalsEnabled())) return [];
  const status = (await presellPoStatus(await presellLinkedPoIds())).filter((x) => (x.current || x.listed > 0) && x.landed);
  const total = new Map();
  for (const x of status) total.set(x.stock_id, (total.get(x.stock_id) || 0) + x.at_risk);
  const split = new Set(status.filter((x) => !x.current).map((x) => x.stock_id));
  // One order: as before. Several: every landed order of a row whose total changed that has
  // something to say (at risk, or the row is now fully covered).
  const changed = status.filter((x) => total.get(x.stock_id) !== (x.at_risk_alerted ?? 0)
    && (!split.has(x.stock_id) || x.at_risk > 0 || total.get(x.stock_id) === 0));
  if (!changed.length) return [];
  const RULE = '━━━━━━━━━━━━━━━━';
  const lines = [{ b: '⚠️ PRE-SOLD ORDERS AT RISK — the shipment came in short' }, ''];
  for (const x of changed) {
    lines.push({ b: x.name || x.sku });
    lines.push(`${x.sku} · size ${x.size} · ${x.po_code}`);
    lines.push(x.at_risk
      ? `Sold ${x.sold}, arrived on ${x.po_code} ${x.received} → ${pairs(x.at_risk)} at risk${x.arrived_any !== x.received ? ` (arrived on any shipment: ${x.arrived_any})` : ''}`
      : `✅ Covered now — sold ${x.sold}, arrived ${x.received}.`);
    lines.push(RULE);
  }
  lines.push('Find the pairs, or cancel / refund those orders before the ship-by date.');
  let sent = true;
  try { await (opts.send || sendPresellSale)(lines); } catch (e) { sent = false; console.error('[presell-arrival] at-risk message failed:', e.message); }
  if (sent) for (const x of changed) await setPresellAtRiskAlerted(x.stock_id, total.get(x.stock_id));
  return changed;
}
