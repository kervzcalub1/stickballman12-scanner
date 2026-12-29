// The eBay listings pull — the pure half (docs/context/ebay-listings.md "Pull: one at a time").
// ONE rule for "is a pull running", used by the server (api/ebay/pull.js, the status the page
// reads) and mirrored, as text, by the atomic claim in api/_lib/db.js (`claimEbayPull`).
//
// A pull is running when its saved state says `running` AND its last sign of life is younger
// than the stale window. The sign of life is `at`: stamped on every progress write and by a
// once-a-minute heartbeat while the pull works. A state saved before 2026-12-28 has no `at`:
// it falls back to `startedAt`. A time that is missing, damaged or in the future frees the
// pull rather than locking it.
export const PULL_STALE_MS = 15 * 60 * 1000;   // silent this long = the pull died with its process
export const PULL_HEARTBEAT_MS = 60 * 1000;    // how often a working pull re-stamps `at`
export const PULL_GIVE_UP_MS = 20 * 60 * 1000; // no REAL progress this long: the heartbeat stops, so a hung call cannot look alive for ever
export const PULL_AHEAD_MS = 10 * 60 * 1000;   // a sign of life further ahead than this is a broken clock, not a live pull

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const pullSign = (p) => (p && typeof p === 'object' ? (p.at || p.startedAt || null) : null);
export function pullAlive(p, now = Date.now(), staleMs = PULL_STALE_MS) {
  if (!p || p.state !== 'running') return false;
  const sign = pullSign(p);
  if (typeof sign !== 'string' || !ISO.test(sign)) return false;
  const t = Date.parse(sign);
  return Number.isFinite(t) && now - t < staleMs && t - now <= PULL_AHEAD_MS;
}
// What is saved. `state` and `at` come FIRST, in that order: the claim reads them as text.
export function pullValue(o, now = Date.now()) {
  const { state, at: _at, ...rest } = o;
  return JSON.stringify({ state, at: new Date(now).toISOString(), ...rest });
}
