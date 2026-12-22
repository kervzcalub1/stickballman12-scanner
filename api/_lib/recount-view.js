// What the Recount screen is told about a pair and about a sticker that is waiting for its
// answer (docs/context/recount.md). Shared by POST /api/recount/scan (the scan itself) and
// GET /api/recount (a refresh brings the waiting card back).
import { recountItemByVin } from './db.js';
import { inboundSiteLabel } from './inbound-sites.js';
import { RECOUNT_PENDING_MINUTES } from '../../src/lib/recount.js';

const safeJson = (t) => { try { return JSON.parse(t || 'null'); } catch { return null; } };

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
// What a waiting scan remembers: JSON since 2026-12-22, a bare word before.
const D = (p) => { const v = safeJson(p?.detail); return v && typeof v === 'object' ? v : (p?.detail ? { why: p.detail, sticker: p.detail } : {}); };

export async function pendingOut(p, item = undefined) {
  if (!p) return null;
  const it = item === undefined ? await recountItemByVin(p.vin) : item;
  const d = D(p);
  return {
    token: p.token, state: p.state, vin: p.vin, site: p.site, siteLabel: await inboundSiteLabel(p.site),
    expiresAt: new Date(new Date(p.created_at).getTime() + RECOUNT_PENDING_MINUTES * 60_000).toISOString(),
    ...(it ? { item: pubItem(it) } : {}),
    ...(d.nb ? { noBoxPair: true } : {}),
    ...(p.state === 'already' && it ? { counted: {
      at: it.recounted_at, by: it.recounted_by, site: it.recount_site || null,
      siteLabel: (await inboundSiteLabel(it.recount_site)) || null, sameSite: it.recount_site === p.site,
    }, ...(d.box ? { box: d.box } : {}) } : {}),
    ...(p.state === 'gone' ? { sticker: d.sticker || 'not_in_system' } : {}),
    // The box and the sticker disagree: what the BOX says (kept on the waiting scan), beside the pair.
    ...(p.state === 'mismatch' ? { box: d } : {}),
    // An eye check because the barcode could not be compared: why.
    ...((p.state === 'check' || p.state === 'issue_ask') && d.why ? { eyeWhy: d.why } : {}),
    ...(p.state === 'issue_ask' ? { checked: d.checked || 'eye', canRelease: d.rel === true } : {}),
    ...(p.state === 'returned_ask' ? { was: d.was, checked: d.checked || 'eye' } : {}),
    ...(p.state === 'swap_ask' ? { checked: d.checked || 'eye', eyeWhy: d.why || undefined } : {}),
    ...(p.state === 'sold_other' ? { was: d.was, box: d.box || {} } : {}),
    ...(p.state === 'gs_ask' ? { gs: d.gs || {} } : {}),
    ...(p.state === 'conflict' ? { variants: d.variants || [], upc: d.upc } : {}),
    ...(p.state === 'vinfix_ask' ? { cands: d.cands || [], box: d.box || null } : {}),
  };
}
