// POST /api/recount/scan  { action, locationCode, … }
//
// Every scan on the Recount screen (docs/context/recount.md). THE SERVER DECIDES what a
// scan is and whether it counts — the screen only shows what it is told.
//
//   vin    { vin }                       -> { state, item, counted?, sticker? }      read only
//   box    { upc, vin?, locationCode }   -> { verdict, box, item, counted? }
//          with a vin: the sticker is checked against the box, and a MATCH IS COUNTED
//          here, in the same call (one round trip per pair). Without: which shoe is this box.
//   count  { vin, locationCode, checkedBy }   a person confirmed it by eye -> counted
//   move   { vin, locationCode }              already counted, now on another shelf
//   add    { newVin, locationCode, reason, oldVin?, shoe }   a pair gets a NEW sticker
//
// A pair is counted the moment it is scanned: there is no "save shelf" to forget.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, cleanUpc, cleanSku } from '../_lib/util.js';
import {
  dbConfigured, getOpenRecount, getLocationByCode, recountItemByVin, recountBoxFromStock,
  recountCountItem, recountAddPair, recountLogScan, checkVinStock,
} from '../_lib/db.js';
import { resolveUpc } from '../upc-search.js';
import { normalizeLocationCode } from '../_lib/locations.js';
import { VIN_RE, ROLL_VIN_RE, duplicateVin } from '../_lib/vins.js';
import { normalizeSize } from '../../src/lib/codes.js';
import {
  stickerStateForCount, compareStickerToBox, sameUpc, sameSku, NEW_STICKER_REASONS,
} from '../../src/lib/recount.js';

const pub = (it) => (it ? {
  vin: it.vin, name: it.name || null, sku: it.sku || null, size: it.size || null, upc: it.upc || null,
  image: it.image_url || null, status: it.status, noBox: it.with_box === false || it.status === 'no_box',
  held: it.status === 'issue', locationCode: it.location_code || null, locationLabel: it.location_label || null,
} : null);
const cleanText = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Which shoe and size a box is. The pair's own barcode first (no lookup at all), then the
// pairs we already hold with that barcode, and only then the catalogue.
async function readBox(upc, item) {
  if (item && item.sku && sameUpc(item.upc, upc))
    return { sku: item.sku, size: item.size, name: item.name, image: item.image_url || null, upc, via: 'sticker' };
  const own = await recountBoxFromStock(upc).catch(() => null);
  if (own) return { ...own, upc, via: 'stock' };
  try {
    const hit = await resolveUpc(upc, { ownStock: false });
    if (hit?.sku) return { sku: hit.sku, size: hit.scannedSize || null, name: hit.fb?.name || null, image: hit.fb?.image || null, upc, via: hit.via };
  } catch (e) { console.warn('[recount/scan] box lookup:', e.message); }
  return null;
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse']);   // admin auto-allowed
  if (!user) return;
  // The whole floor scans from one Wi-Fi address: four people, two or three calls a pair.
  if (!rateLimit(req, { windowMs: 60_000, max: 1500 }))
    return send(res, 429, { ok: false, error: 'Too many scans at once — wait a moment.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const action = String(body.action || '');
  const who = { username: user.username || String(user.uid || ''), userName: user.name || null };

  try {
    const recount = await getOpenRecount();
    if (!recount) return send(res, 409, { ok: false, noCount: true, error: 'No count is open right now. Ask an admin to start the count.' });
    const log = (row) => recountLogScan({ recountId: recount.id, ...who, ...row });

    // The shelf the person is standing at. Needed for anything that counts.
    const shelfCode = normalizeLocationCode(body.locationCode);
    let location = null;
    const needShelf = async () => {
      if (!shelfCode) { send(res, 400, { ok: false, error: 'Scan the shelf first.' }); return false; }
      location = await getLocationByCode(shelfCode);
      if (!location) { send(res, 404, { ok: false, error: `Unknown shelf “${shelfCode}”.` }); return false; }
      if (!location.active) { send(res, 409, { ok: false, error: `Shelf “${shelfCode}” is switched off. Pick another shelf.` }); return false; }
      return true;
    };
    const shelfOut = () => ({ code: location.code, label: location.label || location.code });

    const vin = String(body.vin || '').trim().toUpperCase();

    // ── a sticker was scanned ──
    if (action === 'vin') {
      if (!VIN_RE.test(vin)) return send(res, 400, { ok: false, error: 'That is not one of our stickers. Scan the SBM- sticker on the box.' });
      const item = await recountItemByVin(vin);
      const state = stickerStateForCount(item, recount.id);
      if (state === 'gone') {
        const sticker = await checkVinStock(vin).catch(() => ({ state: 'unknown' }));
        await log({ result: 'refused', vin, locationCode: shelfCode, note: `no pair wears this sticker (${sticker.state || 'unknown'})` });
        return send(res, 200, { ok: true, state, vin, sticker: sticker.state || 'unknown' });
      }
      if (state === 'sold' || state === 'not_a_pair') {
        await log({ result: 'refused', vin, itemId: item.id, sku: item.sku, size: item.size, name: item.name, locationCode: shelfCode,
          note: state === 'sold' ? 'sold, waiting to ship' : 'not a pair of shoes for this count' });
      }
      return send(res, 200, {
        ok: true, state, item: pub(item),
        counted: state === 'already' ? {
          at: item.recounted_at, by: item.recounted_by, shelf: item.location_label || item.location_code || null,
          sameShelf: !!shelfCode && item.location_code === shelfCode,
        } : null,
      });
    }

    // ── a box was scanned ──
    if (action === 'box') {
      const upc = cleanUpc(body.upc);
      if (!upc) return send(res, 400, { ok: false, error: 'That is not a box barcode.' });
      if (!vin) return send(res, 200, { ok: true, box: await readBox(upc, null) });
      const item = await recountItemByVin(vin);
      const state = stickerStateForCount(item, recount.id);
      if (state !== 'check') return send(res, 409, { ok: false, state, error: 'Scan the sticker again — that pair changed while you were checking it.' });
      const box = await readBox(upc, item);
      const verdict = compareStickerToBox(item, box);
      if (verdict !== 'match') return send(res, 200, { ok: true, verdict, item: pub(item), box });
      if (!(await needShelf())) return;
      const r = await recountCountItem({ recount, item, location, checkedBy: 'box', who, upc });
      if (!r.counted) return send(res, 409, { ok: false, state: 'already', error: 'Somebody else just counted that pair.' });
      return send(res, 200, { ok: true, verdict, item: pub(item), box, counted: { shelf: shelfOut(), shelved: r.shelved, status: r.status } });
    }

    // ── a person confirmed the pair by eye ──
    if (action === 'count' || action === 'move') {
      if (!VIN_RE.test(vin)) return send(res, 400, { ok: false, error: 'Scan the sticker first.' });
      if (!(await needShelf())) return;
      const item = await recountItemByVin(vin);
      const state = stickerStateForCount(item, recount.id);
      const want = action === 'move' ? 'already' : 'check';
      if (state !== want) return send(res, 409, { ok: false, state, error: 'Scan the sticker again — that pair changed while you were checking it.' });
      const checkedBy = action === 'move' ? 'move' : (['eye', 'sticker_kept'].includes(body.checkedBy) ? body.checkedBy : 'eye');
      const r = await recountCountItem({ recount, item, location, checkedBy, who, note: cleanText(body.note, 200) || null, move: action === 'move' });
      if (!r.counted) return send(res, 409, { ok: false, state: 'already', error: 'Somebody else just counted that pair.' });
      return send(res, 200, { ok: true, item: pub(item), counted: { shelf: shelfOut(), shelved: r.shelved, status: r.status } });
    }

    // ── a pair gets a new sticker ──
    if (action === 'add') {
      const reason = Object.prototype.hasOwnProperty.call(NEW_STICKER_REASONS, body.reason) ? body.reason : null;
      if (!reason) return send(res, 400, { ok: false, error: 'Say why this pair needs a new sticker.' });
      const newVin = String(body.newVin || '').trim().toUpperCase();
      if (!ROLL_VIN_RE.test(newVin)) return send(res, 400, { ok: false, error: 'Scan a NEW 1ID sticker from the roll (SBM-R-…).' });
      const s = body.shoe || {};
      const sku = cleanSku(s.sku) ? cleanSku(s.sku).replace(/\s+/g, '-').toUpperCase() : '';
      // One spelling of a size, or none: stock is grouped by SKU + size everywhere.
      const size = normalizeSize(cleanText(s.size, 12));
      if (!sku) return send(res, 400, { ok: false, error: 'Which shoe is it? Scan the box, or type the SKU.' });
      if (!size) return send(res, 400, { ok: false, error: 'Pick the size printed on the box.' });
      if (!(await needShelf())) return;

      let oldItem = null;
      if (reason === 'wrong_sticker' || reason === 'shipped_on_shelf' || reason === 'duplicate_sticker') {
        if (!VIN_RE.test(vin)) return send(res, 400, { ok: false, error: 'Scan the old sticker first.' });
        oldItem = await recountItemByVin(vin);
        const state = stickerStateForCount(oldItem, recount.id);
        const want = { wrong_sticker: 'check', shipped_on_shelf: 'shipped', duplicate_sticker: 'already' }[reason];
        if (state !== want) return send(res, 409, { ok: false, state, error: 'Scan the old sticker again — that pair changed while you were working on it.' });
        // A held pair leaves through its case (inbound-issues.md), not through the count.
        if (reason === 'wrong_sticker' && oldItem.status === 'issue')
          return send(res, 409, { ok: false, error: 'This pair is held for an open issue. Set it aside and tell Alex or Karon.' });
      }
      const sticker = await checkVinStock(newVin).catch(() => null);
      if (sticker?.state === 'assigned')
        return send(res, 409, { ok: false, error: `Sticker ${newVin} is already on another pair${sticker.item?.sku ? ` (${sticker.item.sku} size ${sticker.item.size || '—'})` : ''}. Take a fresh sticker.` });
      if (sticker?.state === 'void')
        return send(res, 409, { ok: false, error: `Sticker ${newVin} was voided. Take a fresh sticker.` });

      const shoe = {
        sku, size, name: cleanText(s.name, 200) || null, upc: cleanUpc(s.upc) || null,
        image: /^https:\/\//.test(String(s.image || '')) ? String(s.image).slice(0, 500) : null,
        sameSkuAsOld: !!oldItem && sameSku(oldItem.sku, sku), oldVin: oldItem ? null : (VIN_RE.test(vin) ? vin : null),
      };
      try {
        const r = await recountAddPair({ recount, location, newVin, shoe, reason, oldItem, who });
        return send(res, 200, { ok: true, vin: r.vin, retired: r.retired, retireBlocked: r.retireBlocked, shelf: shelfOut(),
          shoe: { sku, size, name: shoe.name } });
      } catch (e) {
        if (e.claimed) return send(res, 409, { ok: false, state: 'already', error: 'Somebody else is already handling that pair. Scan its sticker again.' });
        const dupe = duplicateVin(e);
        if (dupe) return send(res, 409, { ok: false, error: `Sticker ${newVin} is already on another pair. Take a fresh sticker.` });
        throw e;
      }
    }

    return send(res, 400, { ok: false, error: 'Unknown scan.' });
  } catch (e) {
    console.error('[recount/scan]', e.message);
    return send(res, 500, { ok: false, error: 'That scan did not go through — scan it again.' });
  }
}
