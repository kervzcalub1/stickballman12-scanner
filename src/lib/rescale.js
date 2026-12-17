// Rescale Stock (warehouse): the pure rules for a 1ID scanned on that screen. The server
// has the final word (api/_lib/rescale.js); these are the same rules said at the SCAN, so a
// pair that can't be rescaled is refused in the hand, not at Finish after 200 more scans.
import { STATUSES } from '../statuses.js';

// Left the building (mirrors api/_lib/statuses.js TERMINAL_STATUSES).
const TERMINAL = ['sold', 'shipped', 'used'];

// What a rescanned pair may be set to: every status except the ones that mean "gone" —
// a pair that is leaving goes through Scan Out, never through a rescale.
export const RESCALE_STATUSES = STATUSES.filter((s) => !TERMINAL.includes(s.key));
const KNOWN = new Set(RESCALE_STATUSES.map((s) => s.key));

// Pairs sent to the server per request at Finish (api/items/rescale-bulk.js allows 200).
export const RESCALE_SLICE = 100;

/** Why this pair can't be rescaled, in words to act on — or null when it can. */
export function rescanRefusal(item) {
  if (!item) return 'No item found.';
  const vin = item.vin;
  if (item.kind === 'instore') return `${vin} is an in-store pair — it does not go through Rescale. Put it aside; in-store pairs are listed by hand.`;
  if (item.kind === 'existing') return `${vin} is old stock (already listed) — it does not go through Rescale. To change its shelf use Shelve; nothing else is needed.`;
  if (item.status === 'sold' || item.status === 'shipped')
    return `${vin} is marked ${item.status === 'sold' ? 'Sold' : 'Shipped'} — it can't be rescaled back into stock. If the pair is really here, put it aside and tell your lead.`;
  if (item.status === 'used') return `${vin} is an empty box already used on a pair — it can't be rescaled.`;
  return null;
}

/**
 * The list row for a scanned pair. Its status starts as the one it has NOW, so nothing
 * has to be picked unless something changed. Two exceptions:
 *   Probably Sold (`missing`) — the pair is in a hand, so it is plainly not sold: it comes
 *     back as Needs Shelf (the rule a recount uses for a pair that turns up later);
 *   a custom tag — kept, as the custom tag it is.
 */
export function rescanRow(item) {
  const cur = item.status || '';
  let statusSel = ''; let custom = '';
  if (cur === 'missing') statusSel = 'needs_shelf';
  else if (KNOWN.has(cur)) statusSel = cur;
  else if (cur) { statusSel = '__custom__'; custom = cur; }
  return {
    vin: item.vin, name: item.name || '', sku: item.sku || '', size: item.size || '',
    image: item.image_url || '', cur, shelf: item.location_code || item.location_label || '',
    statusSel, custom,
  };
}

/* The scanned list is kept in this browser until Finish — one list per account. */
const keyFor = (username) => `sbm.rescale.rescanned.${String(username || 'anon').toLowerCase()}`;
const KEEP = ['vin', 'name', 'sku', 'size', 'image', 'cur', 'shelf', 'statusSel', 'custom', 'error'];

export function loadRescanned(username, store = globalThis.localStorage) {
  try {
    const rows = JSON.parse(store?.getItem(keyFor(username)) || '[]');
    if (!Array.isArray(rows)) return [];
    const seen = new Set();
    return rows.filter((r) => r && typeof r.vin === 'string' && r.vin && !seen.has(r.vin) && seen.add(r.vin))
      .map((r) => Object.fromEntries(KEEP.filter((k) => r[k] != null).map((k) => [k, r[k]])));
  } catch { return []; }
}

export function saveRescanned(username, rows, store = globalThis.localStorage) {
  try {
    if (!rows?.length) store?.removeItem(keyFor(username));
    else store?.setItem(keyFor(username), JSON.stringify(rows.map((r) => Object.fromEntries(KEEP.filter((k) => r[k] != null).map((k) => [k, r[k]])))));
  } catch { /* storage full or blocked: the list still lives on the screen */ }
}
