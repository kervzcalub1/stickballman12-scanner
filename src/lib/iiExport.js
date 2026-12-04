// Intelligent Inventory bulk upload — the rules behind the II Export page
// (docs/context/ii-export.md).
//
// The owner's plan for the Dec 30–31, 2026 recount: every listing comes down, the warehouse
// is counted, and the stores are put back by ONE bulk upload to Intelligent Inventory (II)
// instead of the PH team listing pair by pair. II takes a CSV in its own layout; this file
// turns our pairs into exactly that layout, so the screen and the file can never disagree.
//
// The layout is II's sample file ("data (39).csv", 2026-12-04), byte for byte in its header:
//   Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,
//   Acquisition Date,Acquisition Cost,Quantity,Description
//
// NOT YET CONFIRMED WITH II (owner is asking them) — each is a setting or a single rule
// here, so the answer changes one place:
//   · Product ID: left empty.
//   · Size: II's sample writes "9M/10.5W"; its own screen shows "9". Both are offered.
//   · One row per pair (Quantity 1) or same shoe + size + price + cost combined.
//
// Pure: nothing here reads the clock or the network.
import { skuCodes } from './sku.js';
import { sizeParts } from './codes.js';

export const II_COLS = [
  ['name', 'Product Name'], ['productId', 'Product ID'], ['brand', 'Brand'], ['styleId', 'Style ID'],
  ['category', 'Category'], ['condition', 'Condition'], ['unitPrice', 'Unit Price'], ['size', 'Size'],
  ['acquiredAt', 'Acquisition Date'], ['cost', 'Acquisition Cost'], ['quantity', 'Quantity'], ['description', 'Description'],
];
export const II_HEADER = II_COLS.map(([, label]) => label).join(',');

export const DEFAULT_MARKUP = 12;
export const PAGE_SIZES = [100, 200, 500, 1000];
export const SIZE_FORMATS = [['ii', 'II sample: 9M/10.5W'], ['plain', 'As we store it: 9']];
export const ROW_MODES = [['pair', 'One row per pair'], ['combined', 'Combine same shoe, size, price and cost']];

/** The markup as typed ("12", "12.5") → a number 0–200, or null when it is not one. */
export function parseMarkup(v) {
  const t = String(v ?? '').trim();
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(t)) return null;
  const n = Number(t);
  return n >= 0 && n <= 200 ? n : null;
}

/**
 * Unit Price = the pair's Global Indicator + the markup, to the nearest whole dollar (II's
 * own prices are whole dollars). No Global Indicator → 0, which is what II's sample shows for
 * a pair with no price; the page counts those so they are priced before the upload, not after.
 * Worked in cents so 12% of a .x5 price cannot drift on a float.
 */
export function iiUnitPrice(gi, markupPct = DEFAULT_MARKUP) {
  const g = Number(gi);
  if (gi == null || gi === '' || !Number.isFinite(g) || g <= 0) return 0;
  const cents = Math.round(g * 100) * (10000 + Math.round(markupPct * 100)) / 10000;
  return Math.round(cents / 100);
}

/**
 * Acquisition Cost: the cost on the pair itself; else the newest cost we hold for the same
 * UPC; else for the same style code + size; else 0 (the owner's rule, 2026-12-04).
 * `source` says which, for the screen — it is not in the file.
 */
export function iiCost(row) {
  const pick = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
  const own = pick(row?.cost); if (own != null) return { cost: own, source: 'pair' };
  const upc = pick(row?.upc_cost); if (upc != null) return { cost: upc, source: 'upc' };
  const same = pick(row?.size_cost); if (same != null) return { cost: same, source: 'size' };
  return { cost: 0, source: 'none' };
}
export const COST_SOURCE_LABEL = { pair: '', upc: 'from the same UPC', size: 'from the same shoe + size', none: 'no cost on file' };

const half = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/**
 * A stored size read as a SHOE size: `{ n, mark, wide }` — mark is the letter written ON it (M,
 * W, Y, C; GS / K read as Y, TD / PS as C), '' when there is none; wide = "Wide" follows — or
 * null when it is not one. The spellings the app treats as one size are all read: "9", "9.0", "US 9", "US-9",
 * "Size 9", "9 M", "9-M", "9M". Its own parser on purpose, not `normalizeSize`:
 *   · that one DROPS the "M" (fine for grouping stock, wrong here — an "M" written on the pair
 *     says men's, and must outrank a catalogue gender that says otherwise);
 *   · and it removes every hyphen first, which turns the range "1-2" into 12 and "-9" into 9.
 * Here ONE separator (a space or a hyphen) is allowed in exactly three places: after US / Size,
 * before the letter, and before "Wide". "US--9" is not a size.
 * A clothing size ("M", "XL", "OS", "6-12") is not a shoe size. The RANGE is not judged here —
 * `sizeScale` does, once it knows whose size it is.
 */
const MARKS = { M: 'M', W: 'W', Y: 'Y', GS: 'Y', K: 'Y', C: 'C', TD: 'C', PS: 'C' };
export function shoeSize(raw) {
  // Runs of spaces are one space (intake keeps what was typed: "9  M"); hyphens are NOT touched.
  const t = String(raw ?? '').replace(/\s+/g, ' ').trim().toUpperCase().replace(/^(?:US|SIZE)[ -]?/, '');
  const m = t.match(/^(\d{1,2}(?:\.[05])?)(?:[ -]?(GS|TD|PS|M|W|Y|K|C))?(?:[ -]?(WIDE))?$/);
  if (!m) return null;
  return { n: Number(m[1]), mark: MARKS[m[2]] || '', wide: !!m[3] };
}

/**
 * Whose size it is and whether it can be a shoe's: `{ n, scale, wide }` with scale 'W', 'Y',
 * 'C' or '' (men's, unisex, unknown) — read by `sizeParts`, the same reading the box labels
 * use (the size's own letter, then the pair's gender, then the name) — or null. Adult and
 * youth sizes run 1–20; a child's (toddler / infant) starts at 0, so a bare "0.5" is a size
 * on a toddler shoe and nothing on a men's.
 */
export function sizeScale(raw, { gender, name } = {}) {
  const z = shoeSize(raw);
  if (!z) return null;
  const { suffix } = sizeParts(`${half(z.n)}${z.mark}`, gender, name);
  const scale = suffix === 'M' ? '' : suffix;
  if (z.n > 20 || z.n < (scale === 'C' ? 0 : 1)) return null;
  return { n: z.n, scale, wide: z.wide };
}
/** Is this a shoe size at all (for this pair)? */
export const isShoeSize = (raw, who) => sizeScale(raw, who) != null;

// Clothing and accessories carry numeric sizes too (a pant in 8, a fitted cap in 7). The file is
// for shoes and II's Category is Footwear on every row, so a product whose NAME says it is
// something else is set aside whatever its size. There is no category column, so this is read off
// the name, in two halves:
//   · it names a garment or an accessory ("Golf Pant", "Fitted Cap", "Crew Socks", "Hoodie") …
//   · … and it does NOT also name a shoe. Shoes borrow those words for models and colourways —
//     Sock Dart, Air Jordan 11 "Cap and Gown", Dunk Low "Varsity Jacket", SB Dunk "90s Backpack" —
//     and a shoe set aside is worse than a garment let through.
const GARMENT_RE = /\b(?:pants?|shorts?|hoodie|sweatshirt|sweatpants?|joggers?|t-?shirt|tee|shirt|jersey|jacket|coat|vest|crewneck|leggings|tights|socks?|beanie|hat|cap|backpack|bag|duffel|belt|gloves?|scarf|wallet|sunglasses|keychain|towel)\b/i;
const SHOE_RE = /\b(?:shoes?|sneakers?|boots?|sandals?|slides?|clogs?|trainers?|runners?|cleats?|loafers?|mules?|dunk|air\s+jordan|jordan\s+\d+|air\s+force|af1|air\s+max|retro|yeezy|samba|gazelle|campus|superstar|dart|foamposite|kobe|lebron|kd|sabrina|blazer|cortez|pegasus|vapormax|huarache|\d{3,4}(?:v\d)?|low|mid|high|og|sb)\b/i;
/** Does the name say this is not a shoe? */
export const namedNotFootwear = (name) => { const n = String(name || ''); return GARMENT_RE.test(n) && !SHOE_RE.test(n); };

/**
 * One spelling for "the same shoe size", for matching one pair's cost to another's: "9",
 * "9.0", "US 9" and "9 M" are all `9`; a women's 9 is `9W` however it is stored ("9W", or a
 * bare 9 on a women's shoe) and is NOT a men's 9. '' when the size is unknown or not a shoe size.
 */
export function sizeMatchKey(raw, who) {
  const z = sizeScale(raw, who);
  return z ? `${half(z.n)}${z.scale}${z.wide ? 'WIDE' : ''}` : '';
}

/**
 * Our size → II's. "plain": exactly as stored. "ii": the way II's sample file writes it —
 * a men's N is "NM/(N+1.5)W", a women's N is "(N-1.5)M/NW". A bare "8" on a women's shoe is a
 * WOMEN'S 8 and goes up as "6.5M/8W", never "8M/9.5W". Youth / child sizes have no
 * men's–women's pair and go up with their letter ("6Y", "10C"); a wide size, or one we do not
 * understand, goes up as written.
 */
export function iiSize(raw, format = 'ii', who = {}) {
  const kept = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (format !== 'ii' || !kept) return kept;
  const z = sizeScale(kept, who);
  if (!z || z.wide) return kept;
  const { n, scale } = z;
  if (scale === 'Y' || scale === 'C') return `${half(n)}${scale}`;
  if (scale === 'W') return n - 1.5 >= 1 ? `${half(n - 1.5)}M/${half(n)}W` : `${half(n)}W`;
  return `${half(n)}M/${half(n + 1.5)}W`;
}

// Brand is not a column of ours: it is read off the name. Longest names first, so "New
// Balance" is not "New" and "Air Jordan" is Jordan, not Nike.
const BRANDS = [
  ['Jordan', /^(?:air\s+)?jordan\b/i], ['Nike', /^nike\b/i], ['adidas', /^adidas\b/i], ['Yeezy', /^yeezy\b/i],
  ['New Balance', /^new\s+balance\b/i], ['ASICS', /^asics\b/i], ['Puma', /^puma\b/i], ['Reebok', /^reebok\b/i],
  ['Converse', /^converse\b/i], ['Vans', /^vans\b/i], ['Under Armour', /^under\s+armou?r\b/i], ['Saucony', /^saucony\b/i],
  ['Crocs', /^crocs\b/i], ['UGG', /^ugg\b/i], ['Timberland', /^timberland\b/i], ['Hoka', /^hoka\b/i], ['On', /^on\s+(?:running|cloud)/i],
  ['Salomon', /^salomon\b/i], ['Birkenstock', /^birkenstock\b/i], ['Dr. Martens', /^dr\.?\s*martens\b/i], ['Brooks', /^brooks\b/i],
  ['Mizuno', /^mizuno\b/i], ['Fila', /^fila\b/i], ['Skechers', /^skechers\b/i], ['Li-Ning', /^li-?ning\b/i], ['Anta', /^anta\b/i],
  // Nike lines commonly written without the brand in front.
  ['Nike', /^(?:air\s+(?:max|force|more|foamposite|zoom|trainer|huarache|presto|vapormax)|dunk|kobe|lebron|kd\b|sabrina|ja\s|zoom|blazer|cortez|foamposite|sb\s)/i],
];
// For a brand named LATER in the name: a collaboration is written partner-first ("Supreme x Nike
// Air Force 1", "BEAMS x Mizuno Wave Rider"), and the shoe is still a Nike / a Mizuno. EVERY brand
// the prefix list knows is looked for (its pattern, un-anchored), plus a few spellings of its own.
const BRAND_WORDS = [
  ...BRANDS.filter(([, re]) => !re.source.includes('(?:air\\s+(?:max')).map(([brand, re]) => [brand, new RegExp(re.source.replace(/^\^/, '\\b'), 'i')]),
  ['Yeezy', /\byzy\b/i], ['BAPE', /\b(?:bape|bapesta|bathing\s+ape)\b/i],
  ['Nike', /\bair\s+(?:max|force|more|foamposite|zoom)\b|\bdunk\b|\bkobe\b|\blebron\b/i],
];
/**
 * The brand, read off the shoe's name: what the name starts with (after a "Wmns" / "GS" style
 * prefix), else the first brand named anywhere in it. '' when the name does not say — the
 * page counts those. Never guessed from the style code.
 */
export function iiBrand(name) {
  const n = String(name || '').trim().replace(/^(?:wmns|womens|women's|w|gs|ps|td|mens|men's)\s+/i, '');
  for (const [brand, re] of BRANDS) if (re.test(n)) return brand;
  let best = null;
  for (const [brand, re] of BRAND_WORDS) {
    const m = n.match(re);
    if (m && (best == null || m.index < best.at)) best = { brand, at: m.index };
  }
  return best ? best.brand : '';
}

/** II's "Acquisition Date": an ISO timestamp, as in its sample ("2026-10-02T00:18:06.346Z"). */
export function iiAcquiredAt(row) {
  // The day the pair was received when we have it (a DATE, 'YYYY-MM-DD'), at noon UTC so no
  // time zone can move it to the day before or after; else the moment the pair was created.
  const d = String(row?.date_received || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return `${d}T12:00:00.000Z`;
  const t = row?.created_at ? new Date(row.created_at) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : '';
}

/** One pair of ours → one II line (plus what the screen shows about it). */
export function iiLine(row, { markup = DEFAULT_MARKUP, sizeFormat = 'ii' } = {}) {
  const { cost, source } = iiCost(row);
  // "HV9918-301-/-HV9919-301" is how a two-code shoe is sometimes stored (spaces around the slash
  // became hyphens on the way in): the hyphens left hanging on each code are not part of it.
  const codes = skuCodes(row?.sku).map((c) => c.replace(/^-+|-+$/g, '')).filter(Boolean);
  return {
    key: `p${row.id}`, ids: [row.id], vins: [row.vin],
    name: String(row?.name || '').replace(/\s+/g, ' ').trim(),
    productId: '',
    brand: iiBrand(row?.name),
    // II holds ONE style code. A shoe we carry under two ("315122-111/CW2288-111") goes up under the first.
    styleId: (codes[0] || '').toUpperCase(),
    category: 'Footwear',
    condition: 'New',
    unitPrice: iiUnitPrice(row?.global_indicator, markup),
    size: iiSize(row?.size, sizeFormat, { gender: row?.gender, name: row?.name }),
    acquiredAt: iiAcquiredAt(row),
    cost, quantity: 1, description: '',
    // Not in the file: for the screen.
    ourSize: String(row?.size || ''), gi: row?.global_indicator == null ? null : Number(row.global_indicator),
    costSource: source, location: row?.location_code || '', locations: row?.location_code ? [row.location_code] : [], status: row?.status || '',
    // Not a shoe (a hoodie in "M", socks in "6-12"): the file is for shoes, and II's Category on every row is Footwear.
    notShoe: !isShoeSize(row?.size, { gender: row?.gender, name: row?.name }) || namedNotFootwear(row?.name),
    // Why, for the "Left out" view: the size is not a shoe size, or the name reads as clothing / an accessory.
    notShoeWhy: !isShoeSize(row?.size, { gender: row?.gender, name: row?.name }) ? 'size' : namedNotFootwear(row?.name) ? 'name' : '',
  };
}

/**
 * Every pair → the lines to upload. "pair": one line each. "combined": pairs that would
 * upload identically (style, size, price, cost, name, brand) become one line with their
 * Quantity added up and the EARLIEST acquisition date.
 */
export function iiLines(rows, opts = {}) {
  const lines = (rows || []).map((r) => iiLine(r, opts));
  if (opts.mode !== 'combined') return lines;
  const out = new Map();
  for (const l of lines) {
    // Where the cost came from is part of the key: a pair with a recorded $0 and one with no cost
    // at all both upload 0, but only one is missing a cost; a pair's own $50 and a borrowed $50 are
    // counted differently on the page. Combined, either would depend on which pair came first.
    const k = [l.styleId, l.size, l.unitPrice, l.cost, l.costSource, l.name, l.brand, l.notShoe].join('|');
    const g = out.get(k);
    if (!g) { out.set(k, { ...l, key: `c${l.ids[0]}`, ids: [...l.ids], vins: [...l.vins], locations: [...l.locations] }); continue; }
    g.ids.push(...l.ids); g.vins.push(...l.vins); g.quantity += 1;
    for (const loc of l.locations) if (!g.locations.includes(loc)) g.locations.push(loc);
    g.location = g.locations.join(', ');
    if (l.acquiredAt && (!g.acquiredAt || l.acquiredAt < g.acquiredAt)) g.acquiredAt = l.acquiredAt;
  }
  return [...out.values()];
}

/** What is wrong with a line, for the screen's filters and counts. */
export const lineProblems = (l) => [
  !l.styleId && 'no style code', !l.size && 'no size', !l.name && 'no name', !l.brand && 'no brand',
  !(l.unitPrice > 0) && 'no price', l.costSource === 'none' && 'no cost',
].filter(Boolean);

const cell = (v) => {
  const s = v == null ? '' : String(v);
  // A cell that a spreadsheet would run as a formula is quoted with a leading apostrophe-free
  // guard: II reads the file, but people open it in Excel first.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** The file: II's header, one line per row, UTF-8 with a BOM like II's own sample. */
export function iiCsv(lines) {
  const body = (lines || []).map((l) => II_COLS.map(([k]) => cell(l[k])).join(','));
  return `﻿${[II_HEADER, ...body].join('\n')}\n`;
}

/** Page `page` (1-based, a whole number) of `size` lines, and how many pages there are. */
export function pageOf(lines, page, size) {
  const n = Math.max(1, Math.ceil((lines?.length || 0) / size));
  const asked = Math.floor(Number(page));
  const p = Math.min(Math.max(1, Number.isFinite(asked) ? asked : 1), n);
  return { page: p, pages: n, rows: (lines || []).slice((p - 1) * size, p * size) };
}

/** A page size as typed: any whole number from 1 up, or null. (A page larger than the list is the whole list.) */
export function parsePageSize(v) {
  const t = String(v ?? '').trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}
