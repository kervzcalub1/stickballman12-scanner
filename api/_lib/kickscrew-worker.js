// KicksCrew listings kept current by itself (docs/context/kickscrew.md): every 30 minutes, the
// same read as the page's "Re-read now". Read-only on KicksCrew. Production only by default;
// KC_SYNC_WORKER=on|off overrides, KC_SYNC_MIN moves the interval.
import { runKcSync, readKcSync, kcSyncRunning } from './kickscrew-sync.js';
import { kcConfigured } from './kickscrew.js';
import { dbConfigured } from './db.js';

const everyMs = () => Math.max(5, Number(process.env.KC_SYNC_MIN) || 30) * 60_000;

export function kcWorkerEnabled(env = process.env) {
  const flag = String(env.KC_SYNC_WORKER || '').trim().toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'production';
}

export async function kcTick() {
  if (!dbConfigured() || !kcConfigured()) return;
  if (kcSyncRunning(await readKcSync())) return;
  await runKcSync({ by: 'auto' });
}

export function startKcWorker() {
  if (!kcWorkerEnabled()) return;
  const every = everyMs();
  console.log(`[kickscrew] worker on: listings every ${every / 60_000} min`);
  const run = () => kcTick().catch((e) => console.error('[kickscrew] tick', e.message));
  setTimeout(() => { run(); setInterval(run, every); }, 4 * 60_000);
}
