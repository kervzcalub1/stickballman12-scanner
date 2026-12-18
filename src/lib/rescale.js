// Rescale Stock (warehouse): the pure rules for a 1ID scanned on that screen. The server
// has the final word (api/_lib/rescale.js); these are the same rules said at the SCAN, so a
// pair that can't be rescaled is refused in the hand, not at Finish after 200 more scans.
import { STATUSES } from '../statuses.js';
import { normalizeSize, upcDigits } from './codes.js';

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
  // In-store pairs and counted-in old stock ARE rescaled (2026-12-18): the PH team corrects
  // the listings from its Rescale list, whatever way the pair first came in.
  if (item.kind === 'boxes') return `${vin} is an empty shoe box, not a pair — it does not go through Rescale.`;
  // A Sold / Shipped pair is accepted (2026-12-18): it is in a hand, so it came back.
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
  // Sold or Shipped, and here it is: a customer return. It comes back as Returned (the
  // floor can change it on the row), and the row says so — see `cameBack`.
  else if (cur === 'sold' || cur === 'shipped') statusSel = 'returned';
  else if (KNOWN.has(cur)) statusSel = cur;
  else if (cur) { statusSel = '__custom__'; custom = cur; }
  return {
    vin: item.vin, name: item.name || '', sku: item.sku || '', size: item.size || '',
    image: item.image_url || '', cur, shelf: item.location_code || item.location_label || '',
    statusSel, custom,
    ...(cur === 'sold' || cur === 'shipped' ? { cameBack: true } : {}),
  };
}

/* ---- Box barcode, then 1ID (2026-12-19) --------------------------------------------
   The floor scans the BARCODE ON THE BOX first, then the 1ID sticker. The barcode says what
   the box really is; the 1ID says what our record holds. `boxCheck` compares the two:
     match    — same shoe and size (or the very UPC we have on record);
     mismatch — the box is a different shoe or size: the row goes red until the scanner
                presses "Scan again" or "Box is right, fix the record";
     unread   — the catalogue could not say what this barcode is (or gave no size), so
                nothing was compared. Never a refusal: the pair is rescaled as before. */
const skuKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sizeKey = (s) => normalizeSize(s) || String(s || '').trim().toUpperCase();
const upcKey = (u) => upcDigits(u).replace(/^0+/, '');   // UPC-A and its EAN-13 form are one code

/**
 * @param item     the pair on record (items/lookup)
 * @param box      { code, product } — the barcode scanned and what the catalogue says it is
 * @returns { check, box: { upc, sku, size, name, image, gender, colorway } }
 */
export function boxCheck(item, box) {
  const code = String(box?.code || '').trim();
  const p = box?.product || null;
  const upc = upcDigits(code);
  const out = {
    upc, sku: String(p?.sku || '').trim().toUpperCase(), size: p?.scannedSize ? sizeKey(p.scannedSize) : '',
    name: p?.name || '', image: p?.image || '', gender: p?.gender || '', colorway: p?.colorway || '',
  };
  // The exact barcode we hold for this pair: nothing more to ask.
  if (upc && item?.upc && upcKey(item.upc) === upcKey(upc)) {
    return { check: 'match', box: { ...out, sku: out.sku || String(item.sku || ''), size: out.size || String(item.size || '') } };
  }
  if (!out.sku) return { check: 'unread', box: out };
  // A re-released shoe is sold under several style codes on one barcode: any of them counts.
  const codes = [out.sku, ...((p.skuOptions || []).map((c) => String(c?.sku || c || '')))].map(skuKey).filter(Boolean);
  const isCode = (sku) => !!sku && codes.includes(skuKey(sku));
  // GS received as men's keeps the box's own code and size in original_sku / original_size.
  const sides = [[item?.sku, item?.size], [item?.original_sku, item?.original_size]];
  if (!out.size) {
    // No size from the catalogue: the shoe can be compared, the size cannot.
    if (sides.some(([sku]) => isCode(sku))) return { check: 'unread', box: out };
    return { check: 'mismatch', box: out };
  }
  if (sides.some(([sku, size]) => isCode(sku) && sizeKey(size) === out.size)) return { check: 'match', box: out };
  // Same shoe under another of its codes: the code on record stays, only the size is off.
  if (isCode(item?.sku)) return { check: 'mismatch', box: { ...out, sku: String(item.sku).toUpperCase() } };
  return { check: 'mismatch', box: out };
}

/** The row fields a box check adds (flat, so the list survives a refresh). */
export function boxRowFields(result) {
  if (!result) return {};
  const b = result.box || {};
  return {
    check: result.check, boxUpc: b.upc || '', boxSku: b.sku || '', boxSize: b.size || '',
    boxName: b.name || '', boxImage: b.image || '', boxGender: b.gender || '', boxColorway: b.colorway || '',
  };
}

/** "DD1391-100 · size 9" — one side of a mismatch, in the words the row uses. */
export const pairWords = (sku, size) => `${sku || '—'}${size ? ` · size ${size}` : ''}`;

/** A red row the scanner has not dealt with yet: it stops Finish. */
export const needsBoxFix = (r) => r?.check === 'mismatch' && !r.fixed;

/** What Finish sends for one row: the status, plus the record fix or the barcode to keep. */
export function rescaleUnit(r, status) {
  const u = { vin: r.vin, status };
  if (r.check === 'mismatch' && r.fixed) {
    u.fix = {
      sku: r.boxSku || '', size: r.boxSize || '', upc: r.boxUpc || '',
      product: { name: r.boxName || '', image: r.boxImage || '', gender: r.boxGender || '', colorway: r.boxColorway || '' },
    };
  } else if (r.check === 'match' && r.boxUpc) u.upc = r.boxUpc;   // fills a blank UPC, never replaces one
  return u;
}

/* The scanned list is kept in this browser until Finish — one list per account. */
const keyFor = (username) => `sbm.rescale.rescanned.${String(username || 'anon').toLowerCase()}`;
const KEEP = ['vin', 'name', 'sku', 'size', 'image', 'cur', 'shelf', 'statusSel', 'custom', 'error', 'cameBack',
  'check', 'fixed', 'boxUpc', 'boxSku', 'boxSize', 'boxName', 'boxImage', 'boxGender', 'boxColorway'];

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
