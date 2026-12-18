// The warehouse's places: where a shipment is received ("Inbounding from" on Receiving,
// Step 1) and where a pair is counted (Recount). The KEY is what is stored
// (batches.inbound_site, items.inbound_site, items.recount_site), the label is what people read.
//
// The list is SAVED in the database (`inbound_sites`, GET/POST /api/inbound-sites): the
// warehouse adds a place from Receiving, the way a supplier is added. The four below are the
// seed (scripts/db-setup.mjs) and what a screen shows until the saved list has loaded.
// In the browser, `useInboundSites()` (src/hooks.js) loads the saved list into this module and
// keeps it fresh; every label lookup here then reads it. The SERVER never checks a key against
// this file: it asks api/_lib/inbound-sites.js (the database).
export const INBOUND_SITES = [
  { key: 'manheim', label: 'Manheim (Main)' },
  { key: 'up_to_hill', label: 'Up to Hill' },
  { key: 'kreadys_farm', label: "Kready's Farm" },
  { key: 'cristines_section', label: "Cristine's Section (House)" },
];

let saved = INBOUND_SITES;
const subs = new Set();

/** The list as this tab knows it now (the saved one once loaded, else the four above). */
export const inboundSites = () => saved;

/** Put the saved list in (from the API). A bad or empty answer is ignored. */
export function setInboundSites(list) {
  const next = (Array.isArray(list) ? list : []).filter((s) => s && s.key && s.label).map((s) => ({ key: String(s.key), label: String(s.label) }));
  if (!next.length || JSON.stringify(next) === JSON.stringify(saved)) return saved;
  saved = next;
  for (const fn of subs) fn(saved);
  return saved;
}
export function onInboundSites(fn) { subs.add(fn); return () => subs.delete(fn); }

/**
 * A location's own colour - the Recount's "Counting at" banner and the location chip on
 * Inventory use the same one, so a place always looks the same. The four seeded places have a
 * fixed colour; a place added later takes the next of ADDED_SITE_COLOURS, by its order in the
 * saved list. None is the green of the In Stock pill: the chip sits right beside it.
 */
export const SITE_COLOURS = { manheim: '#4f7cff', up_to_hill: '#17b8b0', kreadys_farm: '#e0a458', cristines_section: '#c77dff' };
export const ADDED_SITE_COLOURS = ['#ff6b6b', '#f06595', '#ff922b', '#748ffc', '#d6b84a', '#9aa5b8'];
export function siteColour(key, list = saved) {
  if (!key) return null;
  if (SITE_COLOURS[key]) return SITE_COLOURS[key];
  const i = list.filter((x) => !SITE_COLOURS[x.key]).findIndex((x) => x.key === key);
  return ADDED_SITE_COLOURS[(i < 0 ? 0 : i) % ADDED_SITE_COLOURS.length];
}

/** A known key, or null for anything that is not one. */
export const cleanInboundSite = (v) => (saved.some((s) => s.key === v) ? v : null);

/** The words for a key. A key nobody knows shows as the key itself, never blank. */
export const inboundSiteLabel = (key) => (key ? (saved.find((s) => s.key === key)?.label || String(key)) : '');

/**
 * A pair's warehouse location: where it was last SEEN (counted at, items.recount_site), else
 * where it was RECEIVED (items.inbound_site). null = neither is on record (everything received
 * before 2026-12-14) - the screens then fall back to the shelf the pair has.
 */
export const itemSiteKey = (it) => (it && (it.recount_site || it.inbound_site)) || null;
export const itemSiteLabel = (it) => inboundSiteLabel(itemSiteKey(it));
/**
 * "Unknown location": a pair (or empty box) we HOLD with nothing on record saying where it is —
 * never counted at a location, never received with one. Worked out when shown, never stored, so
 * a count, a move or a receive needs no status change. Mirrors UNKNOWN_SITE_SQL (api/_lib/db.js).
 */
export const UNKNOWN_LOCATION = 'Unknown location';
const NOT_HELD = ['sold', 'shipped', 'missing', 'used'];
export const locationUnknown = (it) => !!it && !NOT_HELD.includes(it.status) && !itemSiteKey(it);
/** What to print for where a pair is: its location's name, "Unknown location" when held with none, '' when it left. */
export const itemPlace = (it) => itemSiteLabel(it) || (locationUnknown(it) ? UNKNOWN_LOCATION : '');
