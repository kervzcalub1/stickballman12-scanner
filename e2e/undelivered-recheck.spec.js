// Undelivered → "Re-check with 17TRACK": which numbers count as stalled, and who may run it.
// The pull itself talks to the live 17TRACK account, which the suite must never reach
// (playwright.config.js), so it is measured by hand with `dryRun` — see undelivered.md.
import { test, expect } from '@playwright/test';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';
import { isStalled } from '../src/lib/undelivered.js';
import { trackingRecheckTick, trackingRecheckWorkerEnabled, RECHECK_LAST_KEY } from '../api/_lib/tracking-recheck-worker.js';
import { getSetting, setSetting } from '../api/_lib/db.js';

loadEnv();
const DAY = 86400000;
const now = Date.parse('2026-11-28T15:00:00Z');
const at = (d) => new Date(now - d * DAY).toISOString();

test('stalled = the newest scan is older than N days, or there never was one and it was added that long ago', () => {
  expect(isStalled({ last_move_at: at(6), added_at: at(20) }, 5, now)).toBe(true);
  expect(isStalled({ last_move_at: at(4), added_at: at(20) }, 5, now)).toBe(false);   // moved 4 days ago
  expect(isStalled({ last_move_at: null, added_at: at(9) }, 5, now)).toBe(true);      // never scanned, added 9 days ago
  expect(isStalled({ last_move_at: null, added_at: at(2) }, 5, now)).toBe(false);     // just added
  expect(isStalled({ last_move_at: at(6), added_at: at(20) }, 7, now)).toBe(false);   // the days are adjustable
  expect(isStalled({}, 5, now)).toBe(false);
});

test('only staff can run it', async ({ request, baseURL }) => {
  const as = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: 'E2E', role })}` });
  const supplier = await request.post(`${baseURL}/api/undelivered/recheck`, { headers: as('supplier'), data: { stalledDays: 5 } });
  expect(supplier.status()).toBe(403);
  const anon = await request.post(`${baseURL}/api/undelivered/recheck`, { data: { stalledDays: 5 } });
  expect(anon.status()).toBe(401);
});

test('the daily run happens once per EST day, and a restart does not repeat it', async ({ request, baseURL }) => {
  // On only in production unless forced: the run sends delivery alerts through the real bot.
  expect(trackingRecheckWorkerEnabled({})).toBe(false);
  expect(trackingRecheckWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true);
  expect(trackingRecheckWorkerEnabled({ RAILWAY_ENVIRONMENT_NAME: 'production', TRACKING_RECHECK_WORKER: 'off' })).toBe(false);

  const keyWas = process.env.TRACKING_API_KEY;
  const saved = await getSetting(RECHECK_LAST_KEY);
  process.env.TRACKING_API_KEY = 'e2e-not-a-real-key';   // the fake `run` below never calls 17TRACK
  try {
    await setSetting(RECHECK_LAST_KEY, '', 'e2e');
    let runs = 0;
    const run = async ({ days, max }) => {
      runs++;
      expect(days).toBe(5); expect(max).toBeGreaterThan(800);
      return { days, stalled: 12, checked: 10, notTracked: 2, moved: 4, delivered: 3, still: 6, left: 0, quota: { spent: 0, remain: 4785 } };
    };
    // 00:02 EST on Nov 29 (05:02 UTC) -> runs.
    const first = await trackingRecheckTick(new Date('2026-11-29T05:02:00Z'), run);
    expect(first).toMatchObject({ ran: true, day: '2026-11-29', checked: 10, delivered: 3, quotaSpent: 0 });
    // The same EST day, hours later (a deploy restarted the server) -> does not run again.
    expect((await trackingRecheckTick(new Date('2026-11-29T19:00:00Z'), run)).ran).toBe(false);
    // 23:58 EST is still Nov 29 even though UTC is already Nov 30.
    expect((await trackingRecheckTick(new Date('2026-11-30T04:58:00Z'), run)).ran).toBe(false);
    // 00:03 EST on Nov 30 -> runs.
    expect((await trackingRecheckTick(new Date('2026-11-30T05:03:00Z'), run)).ran).toBe(true);
    expect(runs).toBe(2);
    // A run that throws is recorded, and not retried every few minutes.
    const bad = await trackingRecheckTick(new Date('2026-12-01T05:01:00Z'), async () => { throw new Error('17TRACK down'); });
    expect(bad).toMatchObject({ ran: true, error: '17TRACK down' });
    expect((await trackingRecheckTick(new Date('2026-12-01T05:06:00Z'), run)).ran).toBe(false);

    // The page reads the last run.
    const tok = signToken({ uid: 'e2e-warehouse', username: 'e2e_warehouse', name: 'E2E', role: 'warehouse' });
    const res = await request.get(`${baseURL}/api/undelivered/recheck`, { headers: { Authorization: `Bearer ${tok}` } });
    expect((await res.json()).last).toMatchObject({ day: '2026-12-01', error: '17TRACK down' });
  } finally {
    await setSetting(RECHECK_LAST_KEY, saved || '', 'e2e');
    if (keyWas === undefined) delete process.env.TRACKING_API_KEY; else process.env.TRACKING_API_KEY = keyWas;
  }
});
