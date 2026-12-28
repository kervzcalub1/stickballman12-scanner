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
// plus, since 2026-12-26 (owner): Description and Tags filled with one fixed text each (`II_DESCRIPTION`,
// `II_TAGS`, Tags a new last column); and since 2026-12-22 (owner): Weight and Weight Unit before Description — the SAME fixed
// values on every row (`II_WEIGHT`, `II_WEIGHT_UNIT`, as II's own product form shows them) — and
// the Product Name written as name + (style code): "Air Jordan 3 Retro 'World's Best Dad' (IF4396-103)".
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
  ['acquiredAt', 'Acquisition Date'], ['cost', 'Acquisition Cost'], ['quantity', 'Quantity'],
  ['weight', 'Weight'], ['weightUnit', 'Weight Unit'], ['description', 'Description'], ['tags', 'Tags'],
];
export const II_HEADER = II_COLS.map(([, label]) => label).join(',');

// Fixed for every row (owner, 2026-12-22): what II's product form holds for a boxed pair.
export const II_WEIGHT = '4';             // owner, 2026-12-26: the number alone ("4lb" before); the unit is its own column
export const II_WEIGHT_UNIT = 'Lb';

// Description and Tags (owner, 2026-12-26): the SAME text on every row, taken as it is from II's
// own export of our products ("data (2).csv", its Description and Tags columns — one value each
// across the whole file). `{STYLE_ID}` and `{STYLE_TAG}` are II's placeholders: they go up as
// written, and II puts the style code in. Do not fill them in here.
export const II_DESCRIPTION = "<p>{STYLE_ID}</p><p><br></p><p><strong>Welcome to Stickballman12</strong></p><p>Founded in 2007, Stickballman12 is built on integrity, honesty, and taking care of our customers the right way. We understand that when you shop online, trust matters — and our goal is to make every transaction smooth, fast, and stress-free.</p><p>We take pride in:</p><ul><li>✅ Fast shipping and quick handling times</li><li>✅ Honest and accurate listings</li><li>✅ Great communication and customer support</li><li>✅ Treating every customer with respect</li><li>✅ Making sure you are satisfied with your purchase</li></ul><p>Our business has grown through hard work, consistency, and putting customers first. Whether you’re buying your first pair or you’re a longtime supporter, we truly appreciate your business and aim to give you the best experience possible.</p><p>At Stickballman12, we don’t just sell products — we build relationships based on trust and reliability. Thank you for supporting our store since 2007. We look forward to earning your business and serving you with integrity every step of the way.</p>";
export const II_TAGS = "{STYLE_TAG},GSYNC,stadiumgoods";

export const DEFAULT_MARKUP = 12;
const hasGi = (v) => v != null && v !== '' && Number.isFinite(Number(v)) && Number(v) > 0;
export const PAGE_SIZES = [100, 200, 500, 1000];
export const SIZE_FORMATS = [['ours', 'As it is: 10, 7W'], ['ii', 'II sample: 9M/10.5W']];
export const ROW_MODES = [['combined', 'One row per style code + size'], ['pair', 'One row per pair']];
export const DEFAULT_PAGE_SIZE = 1000;      // II: bulk works, in chunks; they suggest 1,500–2,000 — 1,000 to be safe (owner, 2026-12-04)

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
export const COST_SOURCE_LABEL = { pair: '', upc: 'from the same UPC', size: 'from the same shoe + size', none: 'no cost on file', all: '', some: '' };
/** The pricing rule's steps, as words for the screen (the table itself is api/_lib/pricing.js / PRICE_BASES in ph.js). */
export const PRICE_BASIS_LABEL = { gi: '', consigned: 'Global Indicator, consigned', with_you: 'Global Indicator, with you', lowest_consigned: 'lowest ask, consigned', lowest_with_you: 'lowest ask, with you', last_sold_consigned: 'last sold, consigned', last_sold_with_you: 'last sold, with you', highest_consigned: 'highest offer, consigned', highest_with_you: 'highest offer, with you', rule: 'the pricing rule' };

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
 * The size as it goes in the file (owner, 2026-12-04): **as it is — a 10 is "10", and a W only
 * when it is a women's size ("7W")**. No men's-to-women's conversion. Youth / child keep their
 * letter ("6Y", "10C"), a wide size its word ("10.5 Wide"), and the spellings of one size come
 * out as one ("9", "9.0", "US 9", "9 M" → "9"). Whose size it is: the letter on it, then the
 * pair's gender, then the name (`sizeParts`) — so a bare 7 on a women's shoe is "7W".
 * A size we do not understand goes up as written.
 * "ii" is the other spelling, the one in II's sample file ("9M/10.5W", women's "6.5M/8W"), kept
 * as a setting in case II asks for it.
 */
export function iiSize(raw, format = 'ours', who = {}) {
  const kept = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!kept) return kept;
  const z = sizeScale(kept, who);
  if (!z) return kept;
  const { n, scale, wide } = z;
  if (format !== 'ii') return `${half(n)}${scale}${wide ? ' Wide' : ''}`;
  if (wide) return kept;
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
export function iiLine(row, { markup = DEFAULT_MARKUP, sizeFormat = 'ours' } = {}) {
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
    // The pair's own Global Indicator; with none on file, the price the pricing rule gave for its
    // style code + size (`rule_price`, put on the row by the page — api/ii-export/price.js).
    unitPrice: iiUnitPrice(hasGi(row?.global_indicator) ? row.global_indicator : row?.rule_price, markup),
    size: iiSize(row?.size, sizeFormat, { gender: row?.gender, name: row?.name }),
    acquiredAt: iiAcquiredAt(row),
    cost, quantity: 1, description: '',
    // Not in the file: for the screen.
    ourSize: String(row?.size || ''),
    gi: hasGi(row?.global_indicator) ? Number(row.global_indicator) : hasGi(row?.rule_price) ? Number(row.rule_price) : null,
    // Where the price came from: 'gi' (on the pair), a step of the pricing rule ('with_you',
    // 'lowest_consigned' …) when it was worked out for the file, or '' when there is none.
    priceBasis: hasGi(row?.global_indicator) ? 'gi' : hasGi(row?.rule_price) ? (row.rule_basis || 'rule') : '',
    priceKey: `${(codes[0] || '').toUpperCase()}|${String(row?.size ?? '').trim()}`,
    // What makes two pairs "the same style code and size" for one row: the style code as letters and
    // digits ("KI4559" = "KI-4559") and the size as a SIZE (whose it is included: a 7 and a 7W are two).
    // A pair with no style code, or a size we cannot read, is its own row — nothing says it is the
    // same shoe as another one.
    groupKey: (() => {
      const code = (codes[0] || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const z = sizeMatchKey(row?.size, { gender: row?.gender, name: row?.name });
      return code && z ? `${code}|${z}` : `#${row.id}`;
    })(),
    costSource: source, location: row?.location_code || '', locations: row?.location_code ? [row.location_code] : [], status: row?.status || '',
    // ON SCREEN ONLY (never a file column): the pair's warehouse location KEY (last counted at,
    // else received at), and its shelf only when it has no such location (older stock).
    sites: (row?.recount_site || row?.inbound_site) ? [row.recount_site || row.inbound_site] : [],
    shelvesOnly: !(row?.recount_site || row?.inbound_site) && row?.location_code ? [row.location_code] : [],
    // Shoes only (owner, 2026-12-04). There is no category column, so the test is the SIZE: a pair
    // whose size is not a shoe size ("M", "XL", "6-12") is set aside and shown, in no file.
    notShoe: !isShoeSize(row?.size, { gender: row?.gender, name: row?.name }),
  };
}

/**
 * Every pair → the lines to upload.
 * "combined" (the default — owner, 2026-12-04: "the same SKU and size is just one row; the same
 * SKU but a different size is a different row; that's how the quantity works"): one line per
 * style code + size, Quantity = how many pairs. Pairs of one line can differ in price and cost,
 * and a line has one of each:
 *   · Unit Price — the HIGHEST among its pairs (the rule prices a style + size, so they normally
 *     agree; when a stale one is lower, the row is not under-priced because of it);
 *   · Acquisition Cost — the AVERAGE of the pairs that have a cost, 0 when none has one. II holds
 *     one cost per row; `costKnown` says how many pairs it is the average OF (with some unknown,
 *     Quantity × cost is an estimate for the row, not a recorded total);
 *   · Acquisition Date — the earliest.
 * "pair": one line each, Quantity 1.
 */
export function iiLines(rows, opts = {}) {
  const lines = (rows || []).map((r) => iiLine(r, opts));
  if (opts.mode === 'pair') return lines;
  const out = new Map();
  for (const l of lines) {
    const k = l.groupKey;
    let g = out.get(k);
    if (!g) {
      g = { ...l, key: `c${l.ids[0]}`, ids: [], vins: [], locations: [], sites: [], shelvesOnly: [], quantity: 0, costs: [], unitPrice: 0, gi: null, priceBasis: '' };
      out.set(k, g);
    }
    g.ids.push(...l.ids); g.vins.push(...l.vins); g.quantity += 1;
    for (const loc of l.locations) if (!g.locations.includes(loc)) g.locations.push(loc);
    for (const s of l.sites) if (!g.sites.includes(s)) g.sites.push(s);
    for (const s of l.shelvesOnly) if (!g.shelvesOnly.includes(s)) g.shelvesOnly.push(s);
    if (l.costSource !== 'none') g.costs.push(l.cost);
    if (l.unitPrice > g.unitPrice) { g.unitPrice = l.unitPrice; g.gi = l.gi; g.priceBasis = l.priceBasis; }
    if (!g.name && l.name) g.name = l.name;
    if (!g.brand && l.brand) g.brand = l.brand;
    if (l.acquiredAt && (!g.acquiredAt || l.acquiredAt < g.acquiredAt)) g.acquiredAt = l.acquiredAt;
  }
  return [...out.values()].map(({ costs, ...g }) => ({
    ...g,
    location: g.locations.join(', '),
    cost: costs.length ? Math.round((costs.reduce((a, b) => a + b, 0) / costs.length) * 100) / 100 : 0,
    costKnown: costs.length,
    costSource: !costs.length ? 'none' : costs.length < g.quantity ? 'some' : 'all',
  }));
}

/** What is wrong with a line, for the screen's filters and counts. */
export const lineProblems = (l) => [
  !l.styleId && 'no style code', !l.size && 'no size', !l.name && 'no name', !l.brand && 'no brand',
  !(l.unitPrice > 0) && 'no price', l.costSource === 'none' && 'no cost',
].filter(Boolean);

/**
 * The Product Name as it goes in the FILE: the shoe's name + its style code in brackets
 * ("Air Jordan 3 Retro 'World's Best Dad' (IF4396-103)") — owner, 2026-12-22. The style code is
 * the row's Style ID (the first code of a two-code shoe). A name that already ends with that
 * code in brackets is left as it is; with no name or no style code, the name alone.
 * The screen keeps showing the plain name (`line.name`): it has the style code beside it.
 */
export function iiFileName(l) {
  const name = String(l?.name || '').trim();
  const code = String(l?.styleId || '').trim();
  if (!name || !code) return name;
  return name.toUpperCase().endsWith(`(${code.toUpperCase()})`) ? name : `${name} (${code})`;
}

const cell = (v) => {
  const s = v == null ? '' : String(v);
  // A cell that a spreadsheet would run as a formula is quoted with a leading apostrophe-free
  // guard: II reads the file, but people open it in Excel first.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** The file: II's header, one line per row, UTF-8 with a BOM like II's own sample. */
export function iiCsv(lines) {
  const value = (l, k) => (k === 'name' ? iiFileName(l) : k === 'weight' ? II_WEIGHT : k === 'weightUnit' ? II_WEIGHT_UNIT : k === 'description' ? II_DESCRIPTION : k === 'tags' ? II_TAGS : l[k]);
  const body = (lines || []).map((l) => II_COLS.map(([k]) => cell(value(l, k))).join(','));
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

/* ───────── Entering the inventory in II BY HAND (docs/context/ii-export.md, 2026-12-29) ─────────
 * II's bulk upload does not fill its meta fields, so the team types every shoe into II. The unit
 * of work is a SHOE: one style code with all of its sizes. Shared by the page and the server
 * (api/ii-export/entry.js), so both agree on which pairs are one shoe. */

/** The Style ID a pair goes into II under: its first style code, as written, in capitals. */
export function iiStyleId(row) {
  const codes = skuCodes(row?.sku).map((c) => c.replace(/^-+|-+$/g, '')).filter(Boolean);
  return (codes[0] || '').toUpperCase();
}
/** Which shoe a pair belongs to: its Style ID as letters and digits ("KI4559" = "KI-4559").
 *  A pair with no style code is a shoe by itself ('#<id>'): nothing says it is another's. */
export function iiShoeKey(row) {
  return iiStyleId(row).replace(/[^A-Z0-9]/g, '') || `#${row?.id}`;
}
/** The size a price is asked and kept under: the size as it is on the pair. */
export const iiPriceSize = (row) => String(row?.size ?? '').trim();

const sizeOrder = (a, b) => {
  const n = (l) => { const m = /\d+(?:\.\d+)?/.exec(l.ourSize || ''); return m ? Number(m[0]) : Infinity; };
  return n(a) - n(b) || String(a.ourSize).localeCompare(String(b.ourSize));
};
/**
 * Every pair → the ROWS of the hand-entry page. Shoes only (a size that is not a shoe size is
 * left out, as in the file). A style code can have several rows, and they are never merged
 * (owner, 2026-12-29: a person working on a row would overlook pairs added to it, and each
 * piece of finished work has to stay traceable):
 *   · 'working' — the pairs somebody TOOK (a claim's `ids`), still to enter;
 *   · 'todo'    — pairs to enter that nobody has taken. Pairs that arrive while a row of the
 *                 same shoe is being worked on, or after it was done, land HERE, on a new row.
 *                 `waitFor` = who is entering that shoe right now (the row cannot be taken yet);
 *   · 'done'    — one row per finished piece of work (`ii_entry_id`): who entered it and when.
 * `alreadyIn` = how many pairs of the same style code are already in II.
 * `claims` = [{ id, code, ids, username, name }]. Lines are one per size, in shoe order.
 */
export function iiEntryRows(rows, { claims = [], ...opts } = {}) {
  const byCode = new Map((claims || []).map((c) => [c.code, c]));
  const taken = new Map();
  for (const c of claims || []) for (const id of c.ids || []) taken.set(String(id), c);
  const groups = new Map();          // row key -> { code, state, rows, claim, entryId }
  const put = (key, init, r) => { if (!groups.has(key)) groups.set(key, { ...init, rows: [] }); groups.get(key).rows.push(r); };
  const marked = new Map();
  for (const r of rows || []) {
    if (!isShoeSize(r?.size, { gender: r?.gender, name: r?.name })) continue;
    const code = iiShoeKey(r);
    if (r.ii_entered_at) {
      marked.set(code, (marked.get(code) || 0) + 1);
      put(`d:${code}:${r.ii_entry_id ?? ''}`, { code, state: 'done', entryId: r.ii_entry_id ?? null }, r);
    } else {
      const c = taken.get(String(r.id));
      if (c && c.code === code) put(`w:${c.id}`, { code, state: 'working', claim: c }, r);
      else put(`t:${code}`, { code, state: 'todo' }, r);
    }
  }
  const out = [];
  for (const [key, g] of groups) {
    const head = iiLine(g.rows.find((r) => r.name) || g.rows[0], opts);
    const last = g.state === 'done' ? g.rows.reduce((a, r) => (!a || String(r.ii_entered_at) > String(a.ii_entered_at) ? r : a), null) : null;
    const holder = byCode.get(g.code) || null;
    out.push({
      key, code: g.code, state: g.state, styleId: head.styleId, name: head.name, brand: head.brand,
      image: (g.rows.find((r) => r.image_url) || {}).image_url || '',
      pairs: g.rows.length, ids: g.rows.map((r) => r.id),
      lines: iiLines(g.rows, { ...opts, mode: 'combined' }).sort(sizeOrder),
      claim: g.claim || null, entryId: g.entryId ?? null,
      waitFor: g.state === 'todo' && holder ? holder : null,
      enteredAt: last?.ii_entered_at || null, enteredBy: last?.ii_entered_by || '',
      alreadyIn: g.state === 'done' ? 0 : marked.get(g.code) || 0,
    });
  }
  // By style code (a shoe with no style code goes last: it cannot be entered until it has one),
  // then the rows of one shoe in the order they were worked: done (oldest first), working, to do.
  const rank = { done: 0, working: 1, todo: 2 };
  return out.sort((a, b) => (a.styleId ? 0 : 1) - (b.styleId ? 0 : 1) || String(a.styleId).localeCompare(String(b.styleId)) || String(a.code).localeCompare(String(b.code))
    || rank[a.state] - rank[b.state] || String(a.enteredAt || '').localeCompare(String(b.enteredAt || '')));
}

/** One line of a row's History, as a complete sentence. */
export function iiHistoryLine(e) {
  const who = e?.user_name || e?.username || 'Someone';
  const n = Number(e?.pairs) || 0; const pairs = `${n} pair${n === 1 ? '' : 's'}`;
  const tail = e?.note ? ` ${e.note}` : '';
  switch (e?.action) {
    case 'taken': return `${who} took this row to enter it in II (${pairs}).${tail}`;
    case 'done': return `${who} marked ${pairs} as entered in II.${tail}`;
    case 'given_back': return `${who} gave the row back without entering it (${pairs}).${tail}`;
    case 'released': return `${who} released the row so someone else can take it (${pairs}).${tail}`;
    case 'ran_out': return `The hold of ${who} ran out, because their page did not report in for 10 minutes, so the row was free again (${pairs}).${tail}`;
    case 'unmarked': return `${who} put ${pairs} back on To do: not entered in II after all.${tail}`;
    default: return `${who}: ${e?.action || 'a change'}.${tail}`;
  }
}
