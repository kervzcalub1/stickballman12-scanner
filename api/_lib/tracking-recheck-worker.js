// Daily re-check of stalled tracking numbers (docs/context/undelivered.md).
//
// Once per EST day, at the first tick after 00:00 EST, every undelivered number with no
// movement for 5 days is pulled from 17TRACK again — the same run as the button on
// Undelivered Tracking. The pull costs no quota (measured 2026-11-28), and each run stores
// the quota it read before and after, so a change in 17TRACK's pricing shows up the next day.
//
// The day it last ran lives in app_settings, not in memory: a deploy at 14:00 must not run
// it a second time, and a server that was down at midnight runs it when it comes back.
//
// Production only by default (the run sends delivery alerts, and dev and prod share one
// Telegram bot). TRACKING_RECHECK_WORKER=on / =off overrides; TRACKING_RECHECK_DAYS moves
// the 5-day cut-off.
import { getSetting, setSetting, dbConfigured } from './db.js';
import { trackingConfigured } from './tracking.js';
import { recheckStalledTracking } from './tracking-recheck.js';
import { estCivil, ymd } from '../../src/lib/format.js';

export const RECHECK_LAST_KEY = 'tracking_recheck_last';
const TICK_MS = 5 * 60 * 1000;
const MAX = 4000;   // 100 calls to 17TRACK; the nightly run is not held to the button's 800
const stalledDays = () => {
  const d = Number(process.env.TRACKING_RECHECK_DAYS);
  return Number.isInteger(d) && d >= 1 && d <= 365 ? d : 5;
};

export function trackingRecheckWorkerEnabled(env = process.env) {
  const flag = String(env.TRACKING_RECHECK_WORKER || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'production';
}

// `run` is injectable so a test can drive the once-a-day rule without calling 17TRACK.
export async function trackingRecheckTick(now = new Date(), run = recheckStalledTracking) {
  if (!dbConfigured() || !trackingConfigured()) return { ran: false };
  const day = ymd(estCivil(now));
  let last = null;
  try { last = JSON.parse((await getSetting(RECHECK_LAST_KEY)) || 'null'); } catch { last = null; }
  if (last?.day === day) return { ran: false };
  // Claim the day first: a failed run is not retried every 5 minutes against 17TRACK.
  await setSetting(RECHECK_LAST_KEY, JSON.stringify({ day, at: now.toISOString(), running: true }), 'system');
  let out;
  try {
    const r = await run({ days: stalledDays(), max: MAX, by: 'daily 00:00 EST' });
    out = {
      day, at: now.toISOString(), days: r.days ?? stalledDays(), stalled: r.stalled, checked: r.checked,
      notTracked: r.notTracked, moved: r.moved, delivered: r.delivered, still: r.still, left: r.left,
      quotaSpent: r.quota ? r.quota.spent : null, quotaRemain: r.quota ? r.quota.remain : null,
    };
  } catch (e) {
    out = { day, at: now.toISOString(), error: String(e.message || e).slice(0, 200) };
  }
  await setSetting(RECHECK_LAST_KEY, JSON.stringify(out), 'system');
  if (out.quotaSpent > 0) console.warn(`[tracking-recheck-worker] the run SPENT ${out.quotaSpent} of the 17TRACK quota — the pull was free when measured`);
  return { ran: true, ...out };
}

let started = false;
export function startTrackingRecheckWorker() {
  if (started) return;
  if (!trackingRecheckWorkerEnabled()) {
    console.log('[tracking-recheck-worker] off (production only; TRACKING_RECHECK_WORKER=on to force)');
    return;
  }
  started = true;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await trackingRecheckTick(); } catch (e) { console.error('[tracking-recheck-worker]', e.message); } finally { busy = false; }
  };
  setTimeout(tick, 45_000);
  setInterval(tick, TICK_MS);
  console.log(`[tracking-recheck-worker] on — stalled ${stalledDays()} d+ numbers re-checked with 17TRACK daily at 00:00 EST`);
}
