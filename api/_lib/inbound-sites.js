// The saved list of warehouse places ("Inbounding from" on Receiving, "Counting at" on the
// Recount) — the `inbound_sites` table, read through a short cache. Every server-side check
// of a site key goes through here, not through the four seeded ones in src/lib/inboundSites.js.
//
// The cache is 15 s and is dropped when a place is added on this process. A key that is not
// in the cached list is looked up ONCE more before it is called unknown, so a place added a
// second ago (by another process, or a script) is never refused.
// If the table cannot be read (code deployed before db:setup), the four seeded places are
// used, so receiving keeps working exactly as it did.
import { listInboundSites } from './db.js';
import { INBOUND_SITES } from '../../src/lib/inboundSites.js';

const TTL_MS = 15_000;
let cache = null; let at = 0;

export function forgetInboundSites() { cache = null; at = 0; }

export async function inboundSites({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - at < TTL_MS) return cache;
  try {
    const rows = await listInboundSites();
    cache = rows.map((r) => ({ key: r.key, label: r.label })); at = Date.now();
    return cache;
  } catch (e) {
    console.error('[inbound-sites] could not read the list, using the built-in four:', e.message);
    return INBOUND_SITES;
  }
}

async function findSite(key) {
  if (typeof key !== 'string' || !key) return null;
  let hit = (await inboundSites()).find((s) => s.key === key);
  if (!hit) hit = (await inboundSites({ fresh: true })).find((s) => s.key === key);
  return hit || null;
}

/** The saved place `{ key, label }` for a key, or null. What a SHELF's site is checked against. */
export async function findInboundSite(key) { return findSite(key); }

/** Every saved key, read fresh - what "not matched to a location" is measured against. */
export async function inboundSiteKeys() { return (await inboundSites({ fresh: true })).map((s) => s.key); }

/** A saved key, or null for anything that is not one. */
export async function cleanInboundSite(v) { return (await findSite(v))?.key || null; }

/** The words for a key; the key itself when nobody knows it (never blank for a real key). */
export async function inboundSiteLabel(key) { return key ? ((await findSite(key))?.label || String(key)) : ''; }
