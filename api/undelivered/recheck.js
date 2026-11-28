// GET  /api/undelivered/recheck  -> { ok, last }   the daily 00:00 EST run's last result
// POST /api/undelivered/recheck  { stalledDays?: 5, dryRun?: false }
//   -> { ok, stalled, checked, notTracked, moved, delivered, still, left, quota }
//
// Re-check every undelivered tracking number that has had NO MOVEMENT for N days: pull
// what 17TRACK holds for it right now (/gettrackinfo, 40 per call) and write it exactly
// the way the webhook and a PO's "Refresh tracking" do. This repairs the numbers where
// 17TRACK has the update and its push never reached us — a parcel UPS delivered a week
// ago that still reads "In transit" here.
//
// What it deliberately does NOT do: register, re-register or /retrack anything. Those can
// spend quota (one per number) and a retrack is allowed once per number, so they stay off
// until measured. The pull is free — measured 2026-11-28, 41 numbers, quota unchanged —
// and the response carries the account's quota before and after, so every run proves it.
//
// `dryRun` pulls and counts but writes nothing, alerts nobody and stops nothing — the way
// to measure a run (and its quota) from a dev machine, whose Telegram bot is the real one.
//
// 17TRACK has no "ask the courier now" call: a parcel that is truly sitting still comes
// back unchanged, and that is reported as `still`, not as a failure.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, getSetting } from '../_lib/db.js';
import { trackingConfigured } from '../_lib/tracking.js';
import { recheckStalledTracking } from '../_lib/tracking-recheck.js';
import { RECHECK_LAST_KEY } from '../_lib/tracking-recheck-worker.js';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST' && req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  // GET -> what the daily 00:00 EST run last did (null until it has run once).
  if (req.method === 'GET') {
    let last = null;
    try { last = JSON.parse((await getSetting(RECHECK_LAST_KEY)) || 'null'); } catch { last = null; }
    return send(res, 200, { ok: true, last });
  }
  if (!rateLimit(req, { windowMs: 60_000, max: 4 }))
    return send(res, 429, { ok: false, error: 'A re-check just ran — wait a minute.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  if (!trackingConfigured())
    return send(res, 400, { ok: false, error: 'Shipment tracking is not set up (no TRACKING_API_KEY).' });

  const body = await getJsonBody(req);
  const dryRun = body.dryRun === true;
  const days = Number(body.stalledDays ?? 5);
  if (!Number.isInteger(days) || days < 1 || days > 365)
    return send(res, 400, { ok: false, error: 'Days without movement must be a whole number from 1 to 365.' });

  try {
    return send(res, 200, await recheckStalledTracking({ days, dryRun, by: user.name || user.username }));
  } catch (e) {
    console.error('[undelivered/recheck]', e.message);
    return send(res, 502, { ok: false, error: 'Could not reach the tracking service.' });
  }
}
