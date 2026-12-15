// POST /api/locations/rename-group
//   { match: { siteKey, area?, bay?, bayPrefix? }, patch: { siteKey?, area?, bay?, bayPrefix? },
//     dryRun? }
//   -> { ok, count, liveItems, changes: [{ id, label, from, to }], conflicts?, locations? }
//
// Rename or move a WHOLE NODE of the Locations tree at once — a site, an area, a row, or a
// bay — instead of editing its shelves one at a time. `locations` holds one row per SHELF;
// the folder levels are just its distinct `warehouse`/`area`/`bay` values (and Row is derived
// from the bay's leading letters and stored nowhere), so "rename this area" IS "rewrite `area`
// on all 189 shelves under it". That's the whole reason this endpoint exists: doing it through
// the per-shelf editor meant 189 passes.
//
// How much of the path is pinned in `match` decides the scope:
//   { siteKey }                     → the location (site)
//   { siteKey, area }               → one area  (area: null is the real "(no area)" folder)
//   { siteKey, area, bayPrefix }    → one derived row
//   { siteKey, area, bay }          → one bay
// THE SITE IS A SAVED LOCATION (2026-12-16). `siteKey` is `inbound_sites.key`; null in `match`
// is the "Not matched to a location" folder. A location is NOT renamed here (its name is the
// saved list's, renamed on Receiving, and a rename never touches a shelf code). The only thing
// a site-scope call may do is hand every shelf of the NOT-MATCHED folder to a saved location
// (`patch: { siteKey }`), and that keeps every printed code exactly as it is.
// An area / row / bay may still be moved to another saved location (`patch.siteKey`): those
// shelves take that location's code prefix. A shelf that stays in its location keeps the site
// prefix its code already has, and a row none of whose site / area / bay changed keeps its code.
// `patch` may rename in place or MOVE the node somewhere else (e.g. patch an area onto a bay
// to relocate that bay). `bayPrefix` in the patch substitutes the prefix on every bay in the
// row, so Row A → Row B rewrites A1…A5 as B1…B5.
//
// The site and area segments are baked into the scannable barcode (MNH-WH-A2-04), so any of
// these reissues the `code` on every shelf underneath and every printed label needs
// reprinting. `dryRun` returns exactly what would change so the UI can say so before you
// commit. Warehouse + admin.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import {
  listLocationGroup, findLocationCodeConflicts, countLiveItemsAt, applyLocationMoves, locationSitePrefix, dbConfigured,
} from '../_lib/db.js';
import {
  buildLocationCode, codeSitePrefix, areaPrefixFor, bayCodeFor, bayRowKey, autoLabelFor,
} from '../_lib/locations.js';
import { findInboundSite, inboundSiteKeys } from '../_lib/inbound-sites.js';

const clean = (s, n) => String(s ?? '').trim().slice(0, n);
// Only the keys actually present in `match` narrow the scope, so `undefined` (absent) and
// `null` (the "(no area)" folder) have to stay distinguishable all the way down.
const pick = (obj, key, max) => (key in obj ? (clean(obj[key], max) || null) : undefined);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const m = body.match && typeof body.match === 'object' ? body.match : {};
  const p = body.patch && typeof body.patch === 'object' ? body.patch : {};
  const dryRun = !!body.dryRun;

  if (!('siteKey' in m)) return send(res, 400, { ok: false, error: 'A location is required.' });
  const match = {
    siteKey: typeof m.siteKey === 'string' && m.siteKey.trim() ? m.siteKey.trim() : null,
    ...('area' in m ? { area: pick(m, 'area', 80) } : {}),
    ...('bay' in m ? { bay: clean(m.bay, 40) } : {}),
    ...('bayPrefix' in m ? { bayPrefix: clean(m.bayPrefix, 40) } : {}),
  };
  if ('bay' in match && !match.bay) return send(res, 400, { ok: false, error: 'A bay is required.' });
  if ('bayPrefix' in match && !match.bayPrefix) return send(res, 400, { ok: false, error: 'A row is required.' });

  // A location's name is the saved list's. Typing one here would be a second, unsaved name.
  if ('warehouse' in p) return send(res, 400, { ok: false, error: 'A location is renamed on Receiving (Inbounding from → Rename), not here.' });
  const siteScope = !('area' in match) && !('bay' in match) && !('bayPrefix' in match);
  const nextArea = 'area' in p ? pick(p, 'area', 80) : undefined;
  const nextBay = 'bay' in p ? clean(p.bay, 40) : null;
  const nextPrefix = 'bayPrefix' in p ? clean(p.bayPrefix, 40) : null;
  if ('bay' in p && !nextBay) return send(res, 400, { ok: false, error: 'Enter a bay name.' });
  if ('bayPrefix' in p && !nextPrefix) return send(res, 400, { ok: false, error: 'Enter a row name.' });
  if (!('siteKey' in p) && nextArea === undefined && !('bay' in p) && !('bayPrefix' in p))
    return send(res, 400, { ok: false, error: 'Nothing to change.' });
  if (siteScope) {
    if (match.siteKey != null) return send(res, 400, { ok: false, error: 'A whole location is not moved or renamed here. Rename it on Receiving; move an area, row or bay instead.' });
    if (!('siteKey' in p) || nextArea !== undefined || 'bay' in p || 'bayPrefix' in p)
      return send(res, 400, { ok: false, error: 'Pick the location these shelves belong to.' });
  }
  // Renaming a bay only makes sense one bay at a time — a whole row shares a prefix, not a name.
  if ('bay' in p && !('bay' in match))
    return send(res, 400, { ok: false, error: 'Renaming a bay needs a single bay selected.' });

  try {
    let nextSite = null;
    if ('siteKey' in p) {
      nextSite = await findInboundSite(typeof p.siteKey === 'string' ? p.siteKey.trim() : '');
      if (!nextSite) return send(res, 400, { ok: false, error: 'That location is not in the saved list. Add it on Receiving first.' });
    }
    const rows = await listLocationGroup({ ...match, savedKeys: await inboundSiteKeys() });
    if (!rows.length) return send(res, 404, { ok: false, error: 'No shelves found here — it may have been renamed already.' });
    const nextSitePrefix = nextSite && !siteScope ? await locationSitePrefix(nextSite.key) : null;

    const moves = rows.map((r) => {
      const siteChanged = !!nextSite && nextSite.key !== r.site_key;
      const site_key = nextSite ? nextSite.key : (r.site_key || null);
      const warehouse = nextSite ? nextSite.label : r.warehouse;
      // Matching the not-matched folder to a location: the shelves do not move, so every
      // printed code stays. Only the location they are filed under changes.
      if (siteScope) return { id: Number(r.id), site_key, warehouse, area: r.area, bay: r.bay, code: r.code, label: r.label, from: r.code };
      const area = nextArea !== undefined ? nextArea : r.area;
      let bay = r.bay;
      if (nextBay) bay = nextBay;
      else if (nextPrefix) {
        // Substitute just the row prefix, keeping whatever follows it: A1 → B1, A10 → B10.
        const key = bayRowKey(r.bay);
        bay = `${nextPrefix}${String(r.bay).slice(key.length)}`;
      }
      const same = !siteChanged && (area || null) === (r.area || null) && bay === r.bay;
      const code = same ? r.code : buildLocationCode({
        sitePrefix: siteChanged ? nextSitePrefix : codeSitePrefix(r.code), areaPrefix: areaPrefixFor(area),
        bayCode: bayCodeFor(bay), shelf: r.shelf,
      });
      // A label that still matches the auto default describes the POSITION, so it follows the
      // move; one someone typed is left exactly as it is.
      const label = r.label && r.label !== autoLabelFor(r.bay, r.shelf)
        ? r.label
        : autoLabelFor(bay, r.shelf);
      return { id: Number(r.id), site_key, warehouse, area, bay, code, label, from: r.code };
    });

    // Two shelves landing on one code — e.g. merging two bays that both have a shelf 04.
    const seen = new Map();
    for (const mv of moves) {
      if (seen.has(mv.code)) {
        return send(res, 409, {
          ok: false,
          error: `That would put two shelves on the same barcode (${mv.code}). Give them different bay or shelf numbers first.`,
        });
      }
      seen.set(mv.code, mv.id);
    }
    // ...or colliding with a shelf that isn't part of this move.
    const conflicts = await findLocationCodeConflicts([...seen.keys()], moves.map((x) => x.id));
    if (conflicts.length) {
      return send(res, 409, {
        ok: false,
        error: `${conflicts.length === 1 ? 'A shelf' : `${conflicts.length} shelves`} already use that code (${conflicts.slice(0, 3).map((c) => c.code).join(', ')}${conflicts.length > 3 ? '…' : ''}).`,
        conflicts,
      });
    }

    const changed = moves.filter((mv) => mv.code !== mv.from);
    const liveItems = await countLiveItemsAt(moves.map((x) => x.id));
    const changes = moves.map((mv) => ({ id: mv.id, label: mv.label, from: mv.from, to: mv.code }));

    if (dryRun) {
      return send(res, 200, { ok: true, dryRun: true, count: moves.length, changedCount: changed.length, liveItems, changes });
    }

    await applyLocationMoves(moves);
    return send(res, 200, {
      ok: true, count: moves.length, changedCount: changed.length, liveItems, changes,
      // The moved rows, shaped like `locations` list rows, so the client can reprint the
      // affected labels without another round trip.
      locations: moves.map((mv) => ({
        id: String(mv.id), code: mv.code, site_key: mv.site_key, warehouse: mv.warehouse, area: mv.area,
        bay: mv.bay, label: mv.label,
      })),
    });
  } catch (e) {
    console.error('[locations/rename-group]', e.message);
    if (e.code === '23505') return send(res, 409, { ok: false, error: 'One of those codes is already taken — reload and try again.' });
    return send(res, 500, { ok: false, error: 'Could not rename these shelves.' });
  }
}
