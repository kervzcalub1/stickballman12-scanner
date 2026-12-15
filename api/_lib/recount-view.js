// What the Recount screen is told about a pair and about a sticker that is waiting for its
// answer (docs/context/recount.md). Shared by POST /api/recount/scan (the scan itself) and
// GET /api/recount (a refresh brings the waiting card back).
import { recountItemByVin } from './db.js';
import { inboundSiteLabel } from './inbound-sites.js';
import { RECOUNT_PENDING_MINUTES } from '../../src/lib/recount.js';

export const pubItem = (it) => (it ? {
  vin: it.vin, name: it.name || null, sku: it.sku || null, size: it.size || null, upc: it.upc || null,
  image: it.image_url || null, status: it.status, noBox: it.with_box === false || it.status === 'no_box',
  held: it.status === 'issue', locationCode: it.location_code || null, locationLabel: it.location_label || null,
  site: it.recount_site || null,
  // The location the shelf on file belongs to (null = no shelf, or a shelf with no location).
  shelfSite: it.location_id ? (it.shelf_site || null) : null,
} : null);

/**
 * A waiting scan, as the screen needs it to draw (or redraw) the card:
 *   { token, state, vin, site, siteLabel, expiresAt, item?, counted?, sticker? }
 * `site` is where the counter was WHEN THEY SCANNED — the answer is recorded there.
 */
export async function pendingOut(p, item = undefined) {
  if (!p) return null;
  const it = item === undefined ? await recountItemByVin(p.vin) : item;
  return {
    token: p.token, state: p.state, vin: p.vin, site: p.site, siteLabel: await inboundSiteLabel(p.site),
    expiresAt: new Date(new Date(p.created_at).getTime() + RECOUNT_PENDING_MINUTES * 60_000).toISOString(),
    ...(it ? { item: pubItem(it) } : {}),
    // The pair's shelf is on record at ANOTHER location than the one being counted at: the
    // card says so, so a location left on the wrong value is caught at the first such pair.
    ...(it?.location_id && it.shelf_site && it.shelf_site !== p.site
      ? { shelfElsewhere: { site: it.shelf_site, siteLabel: await inboundSiteLabel(it.shelf_site), shelf: it.location_label || it.location_code || null } } : {}),
    ...(p.state === 'already' && it ? { counted: {
      at: it.recounted_at, by: it.recounted_by, site: it.recount_site || null,
      siteLabel: (await inboundSiteLabel(it.recount_site)) || null, sameSite: it.recount_site === p.site,
    } } : {}),
    ...(p.state === 'gone' ? { sticker: p.detail || 'not_in_system' } : {}),
  };
}
