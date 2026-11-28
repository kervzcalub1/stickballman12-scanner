// The re-check itself: every undelivered tracking number with NO MOVEMENT for N days is
// pulled from 17TRACK (/gettrackinfo, 40 per call) and written exactly the way the webhook
// and a PO's "Refresh tracking" do. Two callers: the button on Undelivered Tracking
// (api/undelivered/recheck.js) and the daily 00:00 EST run (tracking-recheck-worker.js).
//
// It never registers, re-registers or /retracks — those can spend quota. The pull is free
// (measured 2026-11-28) and every run reads the quota before and after to prove it.
// `dryRun` pulls and counts but writes nothing, alerts nobody and stops nothing.
import {
  listUndeliveredTracking, upsertShipmentTracking, setPoBoxTracking, rollupPoShippedFromTracking,
  claimDropoffAlerts, deliveryStateBefore, openOnlineOrdersByTracking,
} from './db.js';
import { alertDeliveries, alertPoDroppedOff } from './alerts.js';
import { fetchTrackInfo, stopTracking, forwardTrackingToSheet, getTrackingQuota, normalizeTrackingNumber } from './tracking.js';
import { isStalled, lastMoveMs } from '../../src/lib/undelivered.js';

export const RECHECK_MAX = 800;   // 20 calls to 17TRACK per run; the rest is reported as `left`
const norm = (n) => String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const word = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '');

export async function recheckStalledTracking({ days = 5, dryRun = false, max = RECHECK_MAX, by = 'system' } = {}) {
  const now = Date.now();
  const rows = (await listUndeliveredTracking({ days: null })).filter((r) => isStalled(r, days, now));
  // One entry per PARCEL: the same number can sit on a PO label and an online order.
  const byNum = new Map();
  for (const r of rows) {
    const k = norm(normalizeTrackingNumber(r.tracking_number));
    if (k.length < 6) continue;
    const cur = byNum.get(k) || { number: r.tracking_number, carrier: r.carrier_key, rows: [] };
    if (!cur.carrier && r.carrier_key) cur.carrier = r.carrier_key;
    cur.rows.push(r);
    byNum.set(k, cur);
  }
  // Longest-quiet first, so a capped run spends itself on the ones most likely lost.
  const all = [...byNum.values()].sort((a, b) =>
    Math.min(...a.rows.map((r) => lastMoveMs(r) ?? 0)) - Math.min(...b.rows.map((r) => lastMoveMs(r) ?? 0)));
  const batch = all.slice(0, max);
  if (!batch.length)
    return { ok: true, days, dryRun, stalled: 0, checked: 0, notTracked: 0, moved: 0, delivered: 0, still: 0, left: 0, quota: null };

  const quotaBefore = await getTrackingQuota().catch(() => null);
  const updates = [];
  for (let i = 0; i < batch.length; i += 40) {
    updates.push(...await fetchTrackInfo(batch.slice(i, i + 40).map((x) => ({ number: x.number, carrier: x.carrier }))));
  }

  const before = dryRun ? null : await deliveryStateBefore(updates.map((u) => u.trackingNumber)).catch(() => null);
  let moved = 0; let delivered = 0;
  const poIds = new Set();
  for (const u of updates) {
    const was = byNum.get(norm(u.trackingNumber));
    const newest = u.events?.[0]?.time ? new Date(u.events[0].time).getTime() : null;
    const oldNewest = was ? Math.max(...was.rows.map((r) => (r.tracking_status ? lastMoveMs(r) ?? 0 : 0))) : 0;
    const statusChanged = was ? was.rows.some((r) => word(r.tracking_status) !== word(u.trackingStatus)) : true;
    const isMoved = statusChanged || (newest != null && newest > oldNewest + 60_000);
    if (isMoved) moved++;
    if (u.boxStatus === 'delivered') delivered++;
    if (dryRun) continue;
    // Same pair of writes as the webhook and po/track-refresh: by number for the
    // warehouse side, then onto the PO's own label.
    await upsertShipmentTracking(u.trackingNumber, {
      carrier: u.carrier, trackingStatus: u.trackingStatus, subStatus: u.subStatus,
      subStatusDescr: u.subStatusDescr, lastCheckpoint: u.lastCheckpoint, events: u.events,
      etaFrom: u.etaFrom, etaTo: u.etaTo,
    }).catch((e) => console.warn('[undelivered/recheck] shipment_tracking:', e.message));
    await setPoBoxTracking(u.trackingNumber, u).catch((e) => console.warn('[undelivered/recheck] po box:', e.message));
    for (const r of was?.rows || []) if (r.source === 'po' && r.order_id) poIds.add(Number(r.order_id));
  }
  for (const id of poIds) await rollupPoShippedFromTracking(id).catch(() => {});
  if (!dryRun) claimDropoffAlerts({ trackingNumbers: updates.map((u) => u.trackingNumber) }).then(alertPoDroppedOff)
    .catch((e) => console.warn('[undelivered/recheck] drop-off alert:', e.message));
  const deliveredNums = updates.filter((u) => u.boxStatus === 'delivered').map((u) => u.trackingNumber);
  if (deliveredNums.length && before)
    alertDeliveries(before, updates, await openOnlineOrdersByTracking(deliveredNums).catch(() => []));
  // A delivered parcel never changes again — stop it, as every other path does. Never
  // from a dev machine: stopping is a write to the live account.
  if (deliveredNums.length && !dryRun && process.env.APP_ENV !== 'dev') {
    for (let i = 0; i < deliveredNums.length; i += 40)
      stopTracking(deliveredNums.slice(i, i + 40)).catch((e) => console.warn('[undelivered/recheck] stoptrack:', e.message));
  }
  if (!dryRun) forwardTrackingToSheet(updates).catch((e) => console.warn('[undelivered/recheck] sheet:', e.message));

  const quotaAfter = await getTrackingQuota().catch(() => null);
  const quota = quotaBefore && quotaAfter
    ? { before: quotaBefore.used, after: quotaAfter.used, spent: quotaAfter.used - quotaBefore.used, remain: quotaAfter.remain }
    : null;
  console.log(`[undelivered/recheck] ${by}: ${batch.length} stalled ${days}d+, ${updates.length} answered, ${moved} moved, ${delivered} delivered, quota spent ${quota ? quota.spent : '?'}`);
  return {
    ok: true, days, dryRun,
    stalled: all.length, checked: updates.length, notTracked: batch.length - updates.length,
    moved, delivered, still: updates.length - moved, left: all.length - batch.length, quota,
  };
}
