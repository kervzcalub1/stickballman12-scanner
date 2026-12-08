// Barcode / code parsing: VIN vs UPC vs SKU detection, tracking-number
// extraction, UPC symbology, US size charts, numeric size parsing.

// Code-type detection so a scan/typed code is routed correctly BEFORE any API
// call: a UPC/EAN is 8–14 digits; anything else is treated as a SKU.
//
// TWO VIN series, both ours (mirror of api/_lib/vins.js — keep them in step):
//   SBM-YYMMDD-<seq>  minted at intake, dated with the day it was received
//   SBM-R-<seq>       pre-printed ROLL stock ("1ID"), minted before anyone knows
//                     which shoe it lands on, so it cannot carry a date
export const VIN_RE = /^SBM-(?:\d{6}-\d+|R-\d+)$/i;
export const isVinCode = (s) => VIN_RE.test(String(s || '').trim());
// The roll series alone — the intake flow needs to tell a pre-printed sticker from
// a VIN we minted, e.g. to look it up in vin_stock before binding it to a shoe.
export const ROLL_VIN_RE = /^SBM-R-\d+$/i;
export const isRollVin = (s) => ROLL_VIN_RE.test(String(s || '').trim());
export const isUpcCode = (s) => /^\d{8,14}$/.test(String(s || '').trim());
// A shelf-location barcode: LETTERS-… with a dash (e.g. MNH-WH-A2-04), distinct
// from a VIN (SBM-…) and a UPC (all digits). Mirrors api/_lib/locations.js.
export const isLocationCode = (s) => {
  const v = String(s || '').trim().toUpperCase();
  if (VIN_RE.test(v)) return false;
  if (/^\d+$/.test(v)) return false;
  return /^[A-Z]{2,4}-[A-Z0-9-]+$/.test(v);
};

// Extract a clean carrier tracking number from a scanned shipping barcode.
// UPS 1Z barcodes encode the tracking directly; FedEx Ground "96…" barcodes
// encode 34 digits whose last 12 are the tracking number.
export function parseTrackingNumber(raw) {
  const s = String(raw || '').toUpperCase();

  // FedEx 2D (PDF417) labels encode ISO-15434 "[)>" MH10 data, not a bare number.
  // Its "31Z" element carries the 34-digit Ground "96" barcode whose LAST 12 digits
  // are the tracking number (e.g. 31Z9632…382167272716 → 382167272716). Do this
  // FIRST — the field code "3(1Z…)" would otherwise false-match the UPS pattern.
  if (s.includes('[)>')) {
    const fx = s.match(/31Z(\d{20,40})/) || s.match(/(96\d{18,38})/);
    if (fx) return fx[1].slice(-12);
  }

  const clean = s.replace(/\s+/g, '');
  // FedEx Ground "96" barcode scanned on its own (all digits, starts with 96).
  if (/^\d{20,40}$/.test(clean) && clean.startsWith('96')) return clean.slice(-12);
  // UPS: 1Z + 16 chars, but only as a STANDALONE token so an embedded "…31Z9632…"
  // inside a FedEx blob can't masquerade as a UPS number.
  const ups = clean.match(/(?:^|[^0-9A-Z])(1Z[0-9A-Z]{16})(?![0-9A-Z])/);
  if (ups) return ups[1];
  if (/^\d{12}$/.test(clean)) return clean;         // FedEx Express / bare 12-digit
  return clean;                                     // anything else: as scanned
}

// Standard US shoe-size chart — a last-resort fallback to populate the "add
// another size" dropdown when the API returns only the single scanned size.
// `kind`: 'w' women's (5–12, "W" suffix), 'y' youth/kids (1–7, "Y" suffix),
// '' men's (6–16, no suffix). Half sizes included.
export function usSizeChart(kind) {
  const ranges = { w: [5, 12], y: [1, 7], '': [6, 16] };
  const [lo, hi] = ranges[kind] || ranges[''];
  const out = [];
  for (let h = lo * 2; h <= hi * 2; h++) {
    const n = h / 2;
    const label = Number.isInteger(n) ? String(n) : n.toFixed(1);
    out.push(kind ? `${label}${kind.toUpperCase()}` : label);
  }
  return out;
}

// Product UPC helpers for box-style labels.
export const upcDigits = (u) => String(u || '').replace(/\D/g, '');
export function upcFormat(u) {
  const d = upcDigits(u);
  if (d.length === 12) return 'UPC';
  if (d.length === 13) return 'EAN13';
  if (d.length === 8) return 'EAN8';
  return 'CODE128';
}

// Split a size into the number and the men's/women's marker a shoe box prints
// ("11.5 M", "9 W") — warehouse can't tell a women's 9 from a men's 9 on a
// replacement box otherwise. Three sources, in order of how much we trust them:
//   1. the size string's own suffix — StockX and our own records write "8.5W" /
//      "10Y", and that came off the actual pair;
//   2. `items.gender` / the catalogue's gender (Men/Women/Youth/Toddler/Unisex,
//      per normalizeGender in api/_lib/util.js) — only set when the lookup that
//      created the unit knew it, so plenty of older rows are NULL;
//   3. the product name, which is where the brand puts it when nothing else does
//      ("Nike Wmns Air Force 1", "Dunk Low (GS)") — same heuristics as the
//      server's title branch.
// Unisex and unknown stay BARE — a wrong letter on the box is worse than none.
const SUFFIX_FROM_SIZE = { W: 'W', M: 'M', Y: 'Y', GS: 'Y', K: 'Y', C: 'C', TD: 'C', PS: 'C' };
export function sizeParts(size, gender, name) {
  const raw = String(size ?? '').trim();
  if (!raw) return { num: '', suffix: '' };
  // Anything that isn't "<number><optional suffix>" is a hand-typed custom size —
  // pass it through untouched rather than guessing at it.
  const m = raw.match(/^([\d.]+)\s*(W|M|Y|GS|K|C|TD|PS)?$/i);
  if (!m) return { num: raw, suffix: '' };
  const fromSize = SUFFIX_FROM_SIZE[(m[2] || '').toUpperCase()] || '';
  const g = String(gender || '').trim();
  const fromGender = /^wom/i.test(g) ? 'W'
    : /^men/i.test(g) ? 'M'
      : /^(youth|grade|kid)/i.test(g) ? 'Y'
        : /^(toddler|infant)/i.test(g) ? 'C' : '';
  const t = String(name || '');
  const fromName = /wmns|women|\(w\)/i.test(t) ? 'W'
    : /\(td\)|toddler|\(ps\)/i.test(t) ? 'C'
      : /\(gs\)|grade school|youth|\bkids?\b/i.test(t) ? 'Y'
        : /\bmens?\b/i.test(t) ? 'M' : '';
  return { num: m[1], suffix: fromSize || fromGender || fromName };
}

// The same thing as one string, for on-screen text ("9 W", "11.5 M", "10").
export function sizeLabel(size, gender, name) {
  const { num, suffix } = sizeParts(size, gender, name);
  if (!num) return '';
  return suffix ? `${num} ${suffix}` : num;
}

// A size as the BUYING screens show it: the women's / youth / child letter the box prints
// ("9 W", "6 Y"), and nothing on the men's run — a buyer picking sizes off a shelf needs to see
// that a women's shoe is in women's sizes, and "10 M" on every men's chip is noise. Display
// only: the size that is stored and priced stays as the catalogue gave it ("9").
export function buySizeLabel(size, gender, name) {
  const { num, suffix } = sizeParts(size, gender, name);
  if (!num) return '';
  return suffix && suffix !== 'M' ? `${num} ${suffix}` : num;
}

// Numeric value of a size string ("9.5W" -> 9.5) for sorting; NaN if none.
export const sizeNum = (s) => { const m = String(s).match(/[\d.]+/); return m ? parseFloat(m[0]) : NaN; };

// Apparel sizes have an order that is neither alphabetical nor numeric, and BOTH naive
// readings get it wrong in a way that looks like a bug on screen: alphabetically it is
// L, M, S, XL, XS, and `sizeNum` reads the 2 hiding inside "2XL" and files a garment
// among the toddler shoes. Nike writes them both ways ("XXL" and "2XL"), so both spell
// the same rank here. Returns null for anything that isn't an apparel size.
const APPAREL_RANK = {
  XXXS: -3, '3XS': -3, XXS: -2, '2XS': -2, XS: -1,
  S: 0, M: 1, L: 2,
  XL: 3, XXL: 4, '2XL': 4, XXXL: 5, '3XL': 5, XXXXL: 6, '4XL': 6, XXXXXL: 7, '5XL': 7,
};
export const apparelRank = (s) => {
  const k = String(s ?? '').trim().toUpperCase().replace(/[\s-]+/g, '');
  return Object.prototype.hasOwnProperty.call(APPAREL_RANK, k) ? APPAREL_RANK[k] : null;
};

// The one spelling of a size, for a size a PERSON typed (correcting one that was
// declared wrong at receiving, `docs/context/inventory.md`). Stock is grouped by
// `sku + size` everywhere — the PH grid, the Costs page, the PO reconciliation — so a
// size that is merely *readable* is not good enough: "9 M", "US9" and "9" have to end
// up as the same string or one pair silently becomes its own row that nothing matches.
//   · a trailing **M** is dropped. The bare men's run is written "9", never "9M", and
//     `upcSizeKey` in db.js already reads the two as one size; storing "9M" would split
//     a size in half on every screen that groups by it.
//   · a decimal must be .0 or .5 ("9.0" → "9"). Sneakers have no .3.
//   · apparel sizes (XS … 5XL, both spellings) pass through uppercased, and so does OS.
// Returns null for anything else — the caller refuses it rather than storing a typo,
// because nothing downstream can tell "99" from a size later on.
// GS received as men's (receiving.md): a Grade School size on the men's run — 7Y → 7.
// The men's run is written bare (see normalizeSize).
export const gsToMensSize = (size) => String(size ?? '').trim().replace(/\s*Y$/i, '');

export function normalizeSize(raw) {
  const t = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '').replace(/^(?:US|SIZE)/, '');
  if (!t) return null;
  if (apparelRank(t) !== null) return t;
  if (t === 'OS' || t === 'ONESIZE') return 'OS';
  const m = t.match(/^(\d{1,2})(?:\.(\d))?([WYMC])?$/);
  if (!m) return null;
  const [, whole, dec, suffix] = m;
  if (dec !== undefined && dec !== '0' && dec !== '5') return null;
  const num = Number(whole) + (dec === '5' ? 0.5 : 0);
  if (num <= 0 || num > 30) return null;
  // 'M' is the men's run, which is written bare (see above); W/Y/C stay.
  return `${num}${suffix && suffix !== 'M' ? suffix : ''}`;
}

// Order sizes smallest→largest for display. Apparel sizes go by their own scale;
// otherwise numeric value drives the order (handles "8.5W" / "10Y"), and non-numeric /
// not-yet-typed custom sizes sort last.
export function compareSizes(a, b) {
  const sa = String(a?.size ?? a);
  const sb = String(b?.size ?? b);
  // Apparel first, and checked BEFORE sizeNum — "2XL" parses as 2 and would otherwise
  // sort between a kid's 1.5 and a 3.
  const ra = apparelRank(sa);
  const rb = apparelRank(sb);
  if (ra !== null && rb !== null) return ra - rb;
  // One of each shouldn't happen (a product is a shoe or a garment), but be
  // deterministic rather than order-dependent: letters after numbers, as ever.
  if (ra !== null) return 1;
  if (rb !== null) return -1;
  const na = sizeNum(sa);
  const nb = sizeNum(sb);
  const aNaN = Number.isNaN(na);
  const bNaN = Number.isNaN(nb);
  if (aNaN && bNaN) return sa.localeCompare(sb);
  if (aNaN) return 1;
  if (bNaN) return -1;
  if (na !== nb) return na - nb;
  return sa.localeCompare(sb);
}

// --- Scan de-duplication ---------------------------------------------------
// A live camera re-reads the SAME barcode many times a second, so a repeat inside
// this window is one physical scan, not two pairs. It must NEVER be applied to a
// scanner gun or a typed submit: those are deliberate acts, and six identical
// boxes scanned back to back really are six pairs — silently dropping the fast
// ones is the one failure a rapid, uninterrupted scan flow cannot afford.
// `seen` is a mutable { code -> last-seen ms } map owned by the caller.
export const RESCAN_COOLDOWN_MS = 1200;
export function isCameraReread(seen, code, now, windowMs = RESCAN_COOLDOWN_MS) {
  const last = seen?.[code];
  return last != null && now - last < windowMs;
}
