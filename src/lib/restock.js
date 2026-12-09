// Restock — which good sellers are low or sold out (docs/context/restock.md).
//
// Pure: no clock, no database, no network. The server job (api/_lib/restock.js) gathers the
// five inputs and calls buildRestock; the page and the Telegram messages read its rows.
//
//   variants   Shopify's copy, one per size: { style, size, qty, product_title, image, status }
//   sales      shopifySales().styles: { style_id, name, sold, sizes: { '10': 3 }, last_sold }
//   notListed  pairs we hold that Shopify cannot see yet: { sku, size, qty }
//   presell    pairs still for sale on Pre-sell Listings (Alias + StockX only, never on
//              Shopify — so Shopify's zero says nothing about them):   { sku, size, qty }
//   incoming   pairs on purchase orders not received yet:   { sku, size, qty }
//              (presell + incoming go through netSupply first, so a pair pre-listed against
//              an order that is still on its way is counted once)
//   approved   pairs approved on open buying requests:      { sku, size, qty }
//
// STOCK IS SHOPIFY'S, never our items table: a sale on any channel takes the pair off Shopify
// at once, while our own row stays "not sold" until somebody scans it out.

export const RESTOCK_DEFAULTS = { minSold: 10, windowDays: 30, lowDays: 7 };
export const WINDOW_CHOICES = [7, 14, 30, 60];
// `unknown`: Shopify lists a size with NO quantity (inventory not tracked), and what is known
// would otherwise read low or out. Not a job and never an alert — "we cannot see" is not "none left".
export const STATES = ['sold_out', 'low', 'sizes_out', 'unknown', 'ok'];
export const JOB_STATES = ['sold_out', 'low', 'sizes_out'];
export const STATE_LABEL = { sold_out: 'Sold out', low: 'Running low', sizes_out: 'Sizes sold out', unknown: 'Stock unknown', ok: 'In stock' };

const int = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt;
};
/**
 * STRICT: the three numbers exactly as a saved list recorded them, or null when any of them
 * is missing or not one we support. Used to LABEL saved rows — where a wrong window is worse
 * than no window, so nothing is repaired or defaulted (45 days is not "30").
 */
export function exactSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (!WINDOW_CHOICES.includes(s.windowDays) || !whole(s.minSold, 1, 10000) || !whole(s.lowDays, 1, 365)) return null;
  return { minSold: s.minSold, windowDays: s.windowDays, lowDays: s.lowDays };
}
/** Whatever was saved (or typed) → settings that are safe to compute with. */
export function restockSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const w = int(s.windowDays, 1, 90, RESTOCK_DEFAULTS.windowDays);
  return {
    minSold: int(s.minSold, 1, 10000, RESTOCK_DEFAULTS.minSold),
    windowDays: WINDOW_CHOICES.includes(w) ? w : RESTOCK_DEFAULTS.windowDays,
    lowDays: int(s.lowDays, 1, 365, RESTOCK_DEFAULTS.lowDays),
  };
}

/** A style code with its punctuation gone: "KJ7895", "IO2463-102" and "io2463 102" all meet. */
export const styleKey = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Sizes match on the exact label (trimmed, case ignored) and nothing cleverer: "7.5" and
// "7.5W" are different shoes on different feet (the same rule as api/_lib/buyingStock.js).
export const sizeKey = (v) => String(v ?? '').trim().toLowerCase();
// A product with no sizes has one Shopify variant called "Default Title".
const cleanSize = (v) => { const s = String(v ?? '').trim(); return /^default title$/i.test(s) ? '' : s; };

const sizeOrder = (a, b) => {
  const na = parseFloat(a.size); const nb = parseFloat(b.size);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  if (Number.isFinite(na) !== Number.isFinite(nb)) return Number.isFinite(na) ? -1 : 1;
  return String(a.size).localeCompare(String(b.size));
};
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Days of stock left at the window's pace, EXACT — every decision compares this one. null =
 * nothing sold in the window, so there is no pace to divide by ("never runs out" is not a number).
 */
export function paceDays(stock, sold, windowDays) {
  if (!(sold > 0)) return null;
  return Math.max(0, stock) / (sold / windowDays);
}
/**
 * Do `pairs` last FEWER than `days` at the window's pace? Compared as whole-number products
 * (pairs × window against days × sold), never as a division: 18 pairs at 18 a week is
 * exactly 7 days, and 18 / (18 / 7) is 6.999999999999999 in floating point.
 * No sale = no pace = never "under".
 */
export function lastsUnder(pairs, sold, windowDays, days) {
  if (!(sold > 0)) return false;
  return Math.max(0, pairs) * windowDays < days * sold;
}
/** The same, to one decimal — for a person to read. Never compare against this one. */
export function daysLeft(stock, sold, windowDays) {
  const d = paceDays(stock, sold, windowDays);
  return d == null ? null : round1(d);
}

/** Every code in a SKU field: one pair can carry two codes of the same shoe ("A / B"). */
export const codesOf = (v) => String(v ?? '').split(/[/,|]/).map(styleKey).filter(Boolean);

// Codes that appear together in any SKU field are ONE shoe ("315122-111/CW2288-111" on an
// order, "CW2288-111" on the pre-sell row and on Shopify) — the rule the rest of the app
// already follows (PO reconciliation, the UPC resolver). → a lookup with:
//   of(code)    the group's representative for one code (a code never seen is its own group)
//   first(sku)  the group of a SKU field (its first code)
//   all(sku)    every code of that group as one SKU field, sorted ("315122111/CW2288111")
//   multi()     every group that has more than one code, as such fields
export function codeGroups(skus) {
  const parent = new Map();
  const find = (c) => { let r = c; while (parent.get(r) !== r) r = parent.get(r); parent.set(c, r); return r; };
  for (const sku of skus) {
    const codes = codesOf(sku);
    for (const c of codes) if (!parent.has(c)) parent.set(c, c);
    for (let n = 1; n < codes.length; n += 1) parent.set(find(codes[n]), find(codes[0]));
  }
  const of = (code) => { const c = styleKey(code); return c && parent.has(c) ? find(c) : c; };
  const members = (g) => [...parent.keys()].filter((c) => find(c) === g).sort();
  const first = (sku) => of(codesOf(sku)[0] || '');
  return {
    of, first,
    all: (sku) => members(first(sku)).join('/') || codesOf(sku).join('/'),
    multi: () => [...new Set([...parent.keys()].map(find))].map(members).filter((m) => m.length > 1).map((m) => m.join('/')),
  };
}
// A size as the digits in it ("9W" = "9" = "US 9"): how a pre-sell row is matched to its order
// everywhere else (presellTransitMatches, the PO guard) — the style code already says whose
// size it is. Used only where a row is EXPLICITLY tied to an order, or to find the listed size.
const sizeDigits = (v) => String(v ?? '').replace(/[^0-9.]/g, '');

/**
 * Pre-sell stock and incoming orders, with the pairs they SHARE counted once.
 * A pre-sell row can be listed against a purchase order (presell_stock_po): those pairs are
 * the very pairs on that order. Worked out ORDER BY ORDER, per shoe + size:
 *   · pairs already SOLD to a pre-sell buyer come off that order's count (they are spoken for).
 *     A sale records its order (presell_sales.po_id) — `links[].sold`; only sales with no
 *     order on record (`unattributed`) are guessed, and then against the orders still on
 *     their way first, which errs toward showing a need;
 *   · unsold pre-sell pairs are left out of "pre-sell" only as far as that order really lists
 *     them. An order with no list yet lists nothing — its pre-sell pairs stay pre-sell stock —
 *     and another order for the same size keeps its own pairs;
 *   · a row and its order meet on the shoe (any of its codes) and the size — the exact label,
 *     else the same digits (the order says "9", the row "9W": the guard that linked them
 *     matched them that way).
 * @param incoming    [{ po_id, sku, size, qty }]  what each order lists
 * @param presellRows [{ sku, size, remaining, unattributed, links: [{ po_id, qty, sold }] }]
 *                    remaining = for sale and not yet released to ordinary stock; links = orders still on their way
 * @returns {{ incoming: Array, presell: Array, aliases: string[] }} supply as [{ sku, size, qty }]
 */
export function netSupply(incoming = [], presellRows = []) {
  const group = codeGroups([...incoming, ...presellRows].map((r) => r.sku));
  const key = (r) => `${group.first(r.sku)}|${sizeKey(r.size)}`;
  const lines = new Map();           // `${po}#${shoe|size}` → what that order still has free
  for (const r of incoming) {
    const q = Number(r.qty) || 0;
    if (q <= 0) continue;
    const id = `${r.po_id ?? ''}#${key(r)}`;
    // (an id comes back from Postgres as text on one query and as a number inside JSON on another)
    const e = lines.get(id) || { po: String(r.po_id ?? ''), shoe: group.first(r.sku), sku: r.sku, size: r.size, qty: 0 };
    e.qty += q; lines.set(id, e);
  }
  // The order's line for a pre-sell row: the same size label, else the one line of that order
  // and shoe with the same digits.
  const lineFor = (po, r) => {
    const exact = lines.get(`${po ?? ''}#${key(r)}`);
    if (exact) return exact;
    const d = sizeDigits(r.size);
    if (!d) return null;
    const same = [...lines.values()].filter((e) => e.po === String(po ?? '') && e.shoe === group.first(r.sku) && sizeDigits(e.size) === d);
    return same.length === 1 ? same[0] : null;
  };
  const presell = [];
  for (const r of presellRows) {
    const remaining = Math.max(0, Number(r.remaining) || 0);
    let loose = Math.max(0, Number(r.unattributed) || 0);          // sold, order not on record
    let shared = 0;
    for (const l of Array.isArray(r.links) ? r.links : []) {
      const linked = Math.max(0, Number(l.qty) || 0);
      const known = Math.min(linked, Math.max(0, Number(l.sold) || 0));
      const guessed = Math.min(loose, linked - known);
      loose -= guessed;
      const spoken = known + guessed;
      const e = lineFor(l.po_id, r);
      if (!e) continue;                                  // the order lists none of this shoe + size (yet)
      e.qty = Math.max(0, e.qty - spoken);
      shared += Math.min(linked - spoken, e.qty);
    }
    const own = Math.max(0, remaining - shared);
    // Named by EVERY code of the shoe, so it lands on the row whichever code Shopify uses.
    if (own > 0) presell.push({ sku: group.all(r.sku), size: r.size, qty: own });
  }
  const total = new Map();
  for (const e of lines.values()) {
    if (e.qty <= 0) continue;
    const t = total.get(`${e.shoe}|${sizeKey(e.size)}`) || { sku: group.all(e.sku), size: e.size, qty: 0 };
    t.qty += e.qty; total.set(`${e.shoe}|${sizeKey(e.size)}`, t);
  }
  // Which codes are one shoe — handed on, so the list can put a shoe's stock, sales and pairs
  // on ONE row even when nothing free is left of the order that said so.
  return { incoming: [...total.values()], presell, aliases: group.multi() };
}

/**
 * Every style that sold in the window or that Shopify lists, with its sizes.
 * @returns {Array<{style, name, image, sold, stock, days_left, state, good, covered, cover,
 *   not_listed, incoming, approved, suggest, sizes_out: string[], last_sold, on_shopify, sizes: Array}>}
 */
export function buildRestock({ variants = [], sales = [], notListed = [], presell = [], incoming = [], approved = [], aliases = [], settings } = {}) {
  const cfg = restockSettings(settings);
  // ONE row per shoe, whatever code each source uses for it: Shopify may list it under one
  // code while the sales, an order or our own pairs name the other. Two codes are one shoe
  // when any SKU field names both (`aliases`, and the supply lists' own fields).
  const group = codeGroups([...aliases, ...notListed.map((r) => r.sku), ...presell.map((r) => r.sku), ...incoming.map((r) => r.sku), ...approved.map((r) => r.sku)]);
  const shoes = new Map();
  const shoe = (code, { listed = false } = {}) => {
    const c = styleKey(code);
    if (!c) return null;
    const k = group.of(c);
    if (!shoes.has(k)) shoes.set(k, { key: k, style: String(code).trim().toUpperCase(), styleListed: false, codes: new Set(), name: '', image: null, on_shopify: false, last_sold: null, sizes: new Map(), topQty: -Infinity });
    const s = shoes.get(k);
    s.codes.add(c);
    // The row is shown under the code Shopify lists it by; failing that, the first one seen.
    if (listed && !s.styleListed) { s.style = String(code).trim().toUpperCase(); s.styleListed = true; }
    return s;
  };
  const size = (s, label) => {
    const clean = cleanSize(label);
    const k = sizeKey(clean);
    if (!s.sizes.has(k)) s.sizes.set(k, { size: clean, stock: 0, sold: 0, not_listed: 0, presell: 0, incoming: 0, approved: 0, listed: false, unknown: false });
    return s.sizes.get(k);
  };
  // A SALE names its size by the variant's whole title ("9 / Red"), a LISTING by its size
  // option ("9"). So a sale first looks for its exact label, then for the part of it that is
  // a size this shoe lists; failing that (the listing is gone) the part that READS as a shoe
  // size, so "9 / Red" and "9 / Blue" are both size 9 and the list to buy says "9", which the
  // buying screens can read. Only then does the whole label get a row of its own.
  const saleSize = (s, label) => {
    const clean = cleanSize(label);
    if (s.sizes.has(sizeKey(clean))) return s.sizes.get(sizeKey(clean));
    const parts = clean.split('/').map((x) => x.trim()).filter(Boolean);
    const part = parts.find((x) => s.sizes.has(sizeKey(x))) || (parts.length > 1 ? parts.find(isSizeLabel) : null);
    return size(s, part || clean);
  };
  // PAIRS (unlisted, pre-sell, on order, approved) name a size the way a person typed it: the
  // exact label when the shoe has it, else the ONE listed size with the same digits (an order
  // says "9", Shopify lists "9W" — the style code already says whose size it is).
  const pairSize = (s, label) => {
    const clean = cleanSize(label);
    if (s.sizes.has(sizeKey(clean))) return s.sizes.get(sizeKey(clean));
    const d = sizeDigits(clean);
    const same = d ? [...s.sizes.values()].filter((z) => z.listed && sizeDigits(z.size) === d) : [];
    return same.length === 1 ? same[0] : size(s, clean);
  };

  for (const v of variants) {
    // An archived listing is not for sale, whatever quantity it still carries.
    if (v.status && String(v.status).toUpperCase() === 'ARCHIVED') continue;
    const s = shoe(v.style, { listed: true });
    if (!s) continue;
    s.on_shopify = true;
    const z = size(s, v.size);
    z.listed = true;
    // No quantity at all (Shopify is not tracking this size's inventory) is UNKNOWN, never zero.
    const known = v.qty != null && v.qty !== '' && Number.isFinite(Number(v.qty));
    const qty = known ? Number(v.qty) : 0;
    if (!known) z.unknown = true;
    // Shopify lets a size go below zero (oversold). That is "none left", not minus one pair.
    z.stock += Math.max(0, qty);
    // The name and photo come from the listing that holds the most stock (a style can be on
    // two products), so they are the ones a person would recognise.
    if (qty > s.topQty || !s.name) { s.topQty = qty; s.name = String(v.product_title || '').trim() || s.name; s.image = v.image || s.image; }
  }
  for (const r of sales) {
    const s = shoe(r.style_id);
    if (!s) continue;
    if (!s.name) s.name = String(r.name || '').trim();
    if (r.last_sold && (!s.last_sold || r.last_sold > s.last_sold)) s.last_sold = r.last_sold;
    let bySize = 0;
    for (const [label, n] of Object.entries(r.sizes || {})) { const q = Number(n) || 0; saleSize(s, label).sold += q; bySize += q; }
    // A sale whose line carried no size still counts for the shoe — in the no-size row, so
    // the sizes always add up to the shoe's total.
    const unsized = Math.max(0, (Number(r.sold) || 0) - bySize);
    if (unsized > 0) size(s, '').sold += unsized;
  }
  const add = (list, field) => {
    for (const r of list) {
      // Only shoes already on the list: a pair on order for a shoe that neither sells nor is
      // listed is not a restock question.
      // One pair can carry two codes of the same shoe ("A / B"): whichever the list knows.
      const s = codesOf(r.sku).map((c) => shoes.get(group.of(c))).find(Boolean);
      const q = Number(r.qty) || 0;
      if (!s || q <= 0) continue;
      for (const c of codesOf(r.sku)) s.codes.add(c);
      pairSize(s, r.size)[field] += q;
    }
  };
  add(notListed, 'not_listed'); add(presell, 'presell'); add(incoming, 'incoming'); add(approved, 'approved');

  const out = [];
  for (const s of shoes.values()) {
    // Every bucket is kept, so the sizes always add up to the shoe. The one with no size label
    // (a "Default Title" listing, or a sale whose line named no size) goes only when it is empty.
    const all = [...s.sizes.values()];
    const sized = all.some((z) => z.size !== '');
    const holds = (z) => z.stock || z.sold || z.unknown || z.not_listed || z.presell || z.incoming || z.approved;
    const sizes = all.filter((z) => z.size !== '' || !sized || holds(z)).sort(sizeOrder).map((z) => {
      const cover = z.not_listed + z.presell + z.incoming;
      // "Out" and "Buy" need a size to act on: the no-size bucket beside real sizes has neither.
      const actionable = !z.unknown && (z.size !== '' || !sized);
      return {
        size: z.size, stock: z.stock, sold: z.sold, days_left: z.unknown ? null : daysLeft(z.stock, z.sold, cfg.windowDays),
        not_listed: z.not_listed, presell: z.presell, incoming: z.incoming, approved: z.approved, cover,
        unknown: z.unknown,
        // A size that sold in the window and has none left on Shopify.
        out: actionable && z.sold > 0 && z.stock <= 0,
        // What another window of the same sales would need, less what is already ours or coming.
        suggest: actionable ? Math.max(0, z.sold - z.stock - cover) : 0,
      };
    });
    const sum = (f) => sizes.reduce((n, z) => n + z[f], 0);
    const sold = sum('sold');
    const stock = sum('stock');
    const notListedN = sum('not_listed'); const incomingN = sum('incoming'); const presellN = sum('presell');
    const cover = notListedN + presellN + incomingN;
    const exact = paceDays(stock, sold, cfg.windowDays);
    const seen = sold > 0 && stock <= 0 ? 'sold_out'
      : lastsUnder(stock, sold, cfg.windowDays, cfg.lowDays) ? 'low'
        : sizes.some((z) => z.out) ? 'sizes_out' : 'ok';
    // One size Shopify gives no number for: what we CAN see says low or out, but that size
    // may be holding pairs. Not a job.
    const state = seen !== 'ok' && sizes.some((z) => z.unknown) ? 'unknown' : seen;
    // …and so nothing to buy: a Buy number beside "we cannot see the stock" is a guess.
    if (state === 'unknown') for (const z of sizes) { z.suggest = 0; z.out = false; }
    const sizesOut = sizes.filter((z) => z.out).map((z) => z.size);
    // "Covered": buying more is not the next step — listing or receiving what we have is.
    // Sold out / running low: the pairs in the building or on the way last at least the
    // low-stock number of days. Sizes out: EVERY size that is out has a pair here or coming
    // (the shoe as a whole already has days of stock, so days cannot be the test).
    const lasts = !lastsUnder(stock + cover, sold, cfg.windowDays, cfg.lowDays);
    out.push({
      // Every code the shoe goes by — the ones a source used and the ones an alias names.
      style: s.style, codes: [...new Set([...s.codes, ...codesOf(group.all(s.key))])].sort(), name: s.name || s.style, image: s.image, on_shopify: s.on_shopify, last_sold: s.last_sold,
      sold, stock, days_left: exact == null ? null : round1(exact), state, good: sold >= cfg.minSold,
      covered: state === 'sizes_out'
        ? sizes.filter((z) => z.out).every((z) => z.cover > 0)
        : cover > 0 && (state === 'sold_out' || state === 'low') && lasts,
      not_listed: notListedN, presell: presellN, incoming: incomingN, approved: sum('approved'), suggest: sum('suggest'),
      sizes_out: sizesOut, sizes,
    });
  }
  return out.sort(restockOrder);
}

const RANK = { sold_out: 0, low: 1, sizes_out: 2, unknown: 3, ok: 4 };
/** Worst first; inside a state, the faster seller first. */
export function restockOrder(a, b) {
  return (RANK[a.state] - RANK[b.state]) || (b.sold - a.sold) || String(a.style).localeCompare(String(b.style));
}

/** The rows that are a restock job: a good seller, low or out, and not already covered. */
export const needsRestock = (r) => r.good && JOB_STATES.includes(r.state) && !r.covered;

/** Fast sellers = every good seller, the most sold first — low or not. */
export const fastOrder = (a, b) => (b.sold - a.sold) || String(a.style).localeCompare(String(b.style));

const REPORT_TONE = { sold_out: 'bad', low: 'warn', sizes_out: 'info', unknown: 'muted', ok: 'good' };
/** The status as the report words it: a low or sold-out shoe that pairs already cover says so. */
export const reportStatus = (r) => `${STATE_LABEL[r.state] || r.state}${r.covered && JOB_STATES.includes(r.state) ? ' (covered)' : ''}`;
/**
 * The Fast sellers report, as the sheets of one Excel file (src/lib/xlsx.js buildXlsxBook):
 *   Fast sellers      every good seller, ranked by pairs sold;
 *   Need to restock   the ones that are a job now (needsRestock), worst first;
 *   Buy list by size  a row per size worth buying on those jobs;
 *   About             when the numbers were worked out, the rule, the counts, what each column is.
 * Pure: `rows` are the page's rows (every good seller), `snapshot` what they were worked out
 * with, `updated` / `made` text the caller formats in EST.
 */
/** What a report remembers of itself, so the NEXT one can say what was restocked since. */
export const reportMemo = (rows, day) => ({
  day, jobs: rows.filter(needsRestock).map((r) => ({ key: r.key || styleKey(r.style), style: r.style, name: r.name, state: r.state, covered: false, stock: r.stock })),
});
/**
 * The shoes the LAST report said to restock, as they are now — "were they replenished?".
 *   restocked  now a fast seller that is no longer a job: back in stock, or covered by pairs
 *              here / on pre-sell / on the way;
 *   still      still a job (its stock then and now are shown);
 *   gone       no longer a fast seller (its sales fell under the line) — NOT a restock;
 *   unknown    Shopify has no quantity for a size now, so whether it was restocked is not known.
 * `previous` = a reportMemo; none (the first report ever) → [].
 */
export function restockedSince(rows, previous) {
  const now = new Map();
  for (const r of rows) for (const k of [r.key, styleKey(r.style), ...(r.codes || [])].filter(Boolean)) if (!now.has(k)) now.set(k, r);
  return (previous?.jobs || []).map((p) => {
    const r = now.get(p.key) || now.get(styleKey(p.style));
    const good = !!r?.good;
    const result = !good ? 'gone' : r.state === 'unknown' ? 'unknown' : needsRestock(r) ? 'still' : 'restocked';
    return {
      style: r?.style || p.style, name: r?.name || p.name, was: STATE_LABEL[p.state] || p.state, was_stock: p.stock,
      now: !good ? 'No longer a fast seller' : reportStatus(r), stock: good && r.state !== 'unknown' ? r.stock : null,
      cover: good ? (r.not_listed || 0) + (r.presell || 0) + (r.incoming || 0) : null, result,
    };
  }).sort((a, b) => (RESULT_ORDER.indexOf(a.result) - RESULT_ORDER.indexOf(b.result)) || String(a.style).localeCompare(String(b.style)));
}
const RESULT_ORDER = ['restocked', 'still', 'unknown', 'gone'];
const RESULT_LABEL = { restocked: 'Restocked', still: 'Still needs restock', unknown: 'Stock unknown', gone: 'No longer a fast seller' };
const RESULT_TONE = { restocked: 'good', still: 'warn', unknown: 'muted', gone: 'muted' };
/** A saved memo we can trust the shape of, or null: a damaged one must not stop every report after it. */
export function cleanMemo(m) {
  if (!m || typeof m !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(String(m.day)) || !Array.isArray(m.jobs)) return null;
  const jobs = m.jobs.filter((j) => j && typeof j === 'object' && (j.key || j.style)).map((j) => ({ ...j, key: String(j.key || styleKey(j.style)), style: String(j.style || j.key) }));
  const sentAt = typeof m.sentAt === 'string' && !Number.isNaN(Date.parse(m.sentAt)) ? m.sentAt : null;
  return { day: m.day, jobs, sentAt, before: m.before ? cleanMemo({ day: m.before.day, jobs: m.before.jobs, sentAt: m.before.sentAt }) : null };
}

/** The Telegram caption that goes with the file (lines for htmlLines; under the 1,024 a caption holds). */
export function reportCaption(rows, { snapshot = {}, day, updated, previous, alerted = [], url } = {}) {
  const good = rows.filter((r) => r.good);
  const jobs = good.filter(needsRestock);
  const n = (st) => jobs.filter((r) => r.state === st).length;
  const lines = [
    { b: `📊 Fast sellers report — ${day}` },
    `${plural(good.length, 'fast seller')} (sold ${snapshot.minSold}+ pairs in ${snapshot.windowDays} days)`,
    `Need restock: ${jobs.length} — ${n('sold_out')} sold out · ${n('low')} running low · ${n('sizes_out')} with sizes out`,
  ];
  if (previous?.day) {
    const since = restockedSince(rows, previous);
    const c = (k) => since.filter((x) => x.result === k).length;
    const was = new Set(previous.jobs.map((p) => p.key));
    const fresh = jobs.filter((r) => !was.has(r.key || styleKey(r.style))).length;
    lines.push(`Since the ${previous.day} report: ${c('restocked')} restocked · ${c('still')} still waiting · ${fresh} new`);
  }
  if (alerted.length) lines.push(`Alerted today: ${alerted.filter((a) => a.kind === 'sold_out').length} sold out · ${alerted.filter((a) => a.kind === 'low').length} running low`);
  if (updated) lines.push(`Stock checked ${updated}`);
  if (url) lines.push('', url);
  return lines;
}

/**
 * The alerts the group got since the last report, joined to the shoe as it is now — the sheet
 * Alex reviews at the end of the day. `events` = restock_alert_events rows ({ style (the key),
 * kind, name, code, sent_at }), which outlive the shoe's place on the list: a shoe alerted at
 * 2 PM and restocked by 11 PM is still here, as "Restocked / no longer on the list".
 * `clock(ts)` words a time (from the caller: this file has no clock). One row per message.
 */
export function alertedToday(rows, events = [], { clock = () => '' } = {}) {
  const now = new Map();
  for (const r of rows) for (const k of [r.key, styleKey(r.style), ...(r.codes || [])].filter(Boolean)) if (!now.has(k)) now.set(k, r);
  const out = [];
  for (const t of events) {
    if (t.kind !== 'sold_out' && t.kind !== 'low') continue;
    const r = now.get(t.style);
    const fast = !!r?.good;
    out.push({ kind: t.kind, at: new Date(t.sent_at).getTime(), time: clock(t.sent_at), style: r?.style || t.code || t.style, name: r?.name || t.name || '',
      stock: fast && r.state !== 'unknown' ? r.stock : null, days_left: fast && r.state !== 'unknown' ? r.days_left : null,
      now: fast ? reportStatus(r) : 'No longer a fast seller', suggest: fast && needsRestock(r) ? r.suggest || null : null, tone: t.kind === 'sold_out' ? 'bad' : 'warn' });
  }
  return out.sort((a, b) => a.at - b.at || String(a.style).localeCompare(String(b.style)));
}

export function fastSellerSheets(rows, { snapshot = {}, updated = '', made = '', previous = null, alerted = null } = {}) {
  const w = snapshot.windowDays;
  const good = rows.filter((r) => r.good).slice().sort(fastOrder);
  const status = { label: 'Status', tone: (x) => x.tone };
  const shoeCols = [
    { label: 'Style code' }, { label: 'Shoe', maxWidth: 52 }, { label: `Sold (${w} days)`, type: 'int' }, { label: 'In stock', type: 'int' },
    { label: 'Days of stock left', type: 'dec' }, status, { label: 'Sizes sold out', maxWidth: 30 },
    { label: 'Here, not listed', type: 'int' }, { label: 'On pre-sell', type: 'int' }, { label: 'On the way', type: 'int' },
    { label: 'Approved to buy', type: 'int' }, { label: 'Suggested buy', type: 'int' }, { label: 'Last sold' },
  ];
  // A row is an array with a `tone` on it: the Status column reads it, the sheet ignores it.
  const shoeRow = (r, lead = []) => Object.assign([
    ...lead, r.style, String(r.name || '').replace(/\s+/g, ' ').trim(), r.sold, r.state === 'unknown' ? null : r.stock, r.state === 'unknown' ? null : r.days_left, reportStatus(r),
    r.state === 'sold_out' ? 'All' : (r.sizes_out || []).join(', '), r.not_listed || null, r.presell || null, r.incoming || null,
    // A number to buy only where buying IS the next step: not on a healthy shoe, a covered one,
    // or one whose stock is unknown — the same shoes the Buy list by size leaves out.
    r.approved || null, (needsRestock(r) && r.suggest) || null, r.last_sold || '',
  ], { tone: r.covered && JOB_STATES.includes(r.state) ? 'muted' : REPORT_TONE[r.state] });
  const jobs = good.filter(needsRestock).sort(restockOrder);
  const bySize = jobs.flatMap((r) => (r.sizes || []).filter((z) => z.suggest > 0).map((z) => Object.assign(
    [r.style, r.name, z.size || 'No size', z.unknown ? null : z.stock, z.sold, z.suggest, reportStatus(r)], { tone: REPORT_TONE[r.state] },
  )));
  const shoes = (c) => `${c} shoe${c === 1 ? '' : 's'}`;   // words, so the cell is not a number stored as text
  const n = (k) => shoes(good.filter((r) => r.state === k && !r.covered).length);
  const about = [
    ['Fast sellers report', ''],
    ['Report made', made], ['Numbers worked out', updated], ['', ''],
    ['Fast seller', `Sold ${snapshot.minSold} or more pairs in the last ${w} days, every sales channel`],
    ['Running low', `Under ${snapshot.lowDays} days of stock left at the pace of those ${w} days`],
    ['Stock', 'What Shopify holds now'], ['', ''],
    ...(alerted ? [['Alerted today', 'Every message the Telegram group got since the last report: a fast seller that sold out or dropped under the running-low line, with how that shoe stands now'], ['', '']] : []),
    ...(previous?.day ? [['Restocked since last report', `The shoes the ${previous.day} report said to restock, as they are now: restocked (back in stock, or covered by pairs here or on the way), still waiting, or no longer a fast seller`], ['', '']] : []),
    ['Fast sellers', shoes(good.length)], ['Sold out', n('sold_out')], ['Running low', n('low')], ['Sizes sold out', n('sizes_out')],
    ['Low or out, already covered', shoes(good.filter((r) => r.covered && JOB_STATES.includes(r.state)).length)],
    ['In stock', shoes(good.filter((r) => r.state === 'ok').length)], ['Stock unknown', shoes(good.filter((r) => r.state === 'unknown').length)], ['', ''],
    ['Here, not listed', 'Pairs in the warehouse that are not on Shopify yet'],
    ['On pre-sell', 'Pairs still for sale on Pre-sell Listings'],
    ['On the way', 'Pairs on purchase orders that have not arrived'],
    ['Approved to buy', 'Pairs approved on a buying request, no order yet. Shown, not counted as cover'],
    ['Covered', 'Pairs here, on pre-sell or on the way already cover it, so buying more is not the next step'],
    ['Suggested buy', `What another ${w} days of the same sales would need, less stock and cover. Given only for a shoe that needs restocking. A starting number, not an order`],
    ['Stock unknown', 'Shopify has no quantity for a size of this shoe, so no stock or buy number is given'],
  ];
  // What each status means, in the words of the person reading the file — the sheet the owner
  // asked for ("what is sizes sold out… what does covered mean?"). Each row is coloured as the
  // status is everywhere else in the file.
  const lo = snapshot.lowDays;
  const guideRow = (tone, ...cells) => Object.assign(cells, { tone });
  const guide = [
    guideRow('bad', 'Sold out', `Sold in the last ${w} days and there are no pairs left on Shopify.`, 'Buy more. The size-by-size numbers are on the "Buy list by size" sheet.'),
    guideRow('warn', 'Running low', `There is still stock, but at the pace of the last ${w} days it lasts less than ${lo} days. "Days of stock left" shows how long.`, 'Buy more before it runs out.'),
    guideRow('info', 'Sizes sold out', `The shoe as a whole has ${lo} days of stock or more, but at least one size that was selling is at zero. The "Sizes sold out" column names those sizes.`, 'Buy only the missing sizes.'),
    guideRow('good', 'In stock', `${lo} days of stock or more, and no selling size is at zero.`, 'Nothing to do.'),
    guideRow('muted', 'Stock unknown', 'Shopify has no quantity for one of the sizes, so what we hold cannot be worked out. No stock, days or buy number is shown.', 'Fix the quantity on the Shopify listing.'),
    guideRow('muted', '… (covered)', `Added to Sold out, Running low or Sizes sold out, for example "Running low (covered)". Shopify is low or out, but we ALREADY have pairs that fix it: pairs in the warehouse not listed yet, pairs on pre-sell, or pairs on a purchase order on the way. For Sold out and Running low, those pairs bring the shoe back to ${lo} days or more. For Sizes sold out, every missing size has at least one such pair.`, 'Do not buy more. List or receive the pairs we already have. Covered shoes are not alerted on Telegram.'),
    guideRow(null, '', '', ''),
    guideRow('good', 'Restocked', 'On the "Restocked since last report" sheet: the last report said to restock this shoe, and it is now back in stock or covered.', 'Nothing to do.'),
    guideRow('warn', 'Still needs restock', 'The last report said to restock this shoe, and it still needs it.', 'Buy it, or check the order that should bring it.'),
    guideRow('muted', 'No longer a fast seller', `Its sales fell under ${snapshot.minSold} pairs in ${w} days, so it left the list. This is not a restock.`, 'Nothing to do.'),
    guideRow(null, '', '', ''),
    guideRow(null, 'Fast seller', `Sold ${snapshot.minSold} or more pairs in the last ${w} days, every sales channel.`, ''),
    guideRow(null, 'Days of stock left', `Pairs in stock divided by the pairs sold per day over the last ${w} days.`, ''),
    guideRow(null, 'Suggested buy', `What another ${w} days of the same sales would need, less the stock and the pairs that cover it. Shown only for a shoe that needs restocking.`, 'A starting number, not an order.'),
  ];
  return [
    { sheetName: 'Fast sellers', header: 'fill', columns: [{ label: '#', type: 'int' }, ...shoeCols], rows: good.map((r, i) => shoeRow(r, [i + 1])) },
    { sheetName: 'Need to restock', header: 'fill', columns: shoeCols, rows: jobs.map((r) => shoeRow(r)) },
    { sheetName: 'Buy list by size', header: 'fill',
      columns: [{ label: 'Style code' }, { label: 'Shoe', maxWidth: 52 }, { label: 'Size' }, { label: 'In stock', type: 'int' }, { label: `Sold (${w} days)`, type: 'int' }, { label: 'Buy', type: 'int' }, status],
      rows: bySize },
    ...(alerted ? [{
      sheetName: 'Alerted today', header: 'fill',
      columns: [{ label: 'Sent (EST)' }, { label: 'Alert', tone: (x) => x.tone }, { label: 'Style code' }, { label: 'Shoe', maxWidth: 52 }, { label: 'In stock now', type: 'int' },
        { label: 'Days of stock left', type: 'dec' }, { label: 'Status now' }, { label: 'Suggested buy', type: 'int' }],
      rows: alerted.map((a) => Object.assign([a.time, a.kind === 'sold_out' ? 'Sold out' : 'Running low', a.style, String(a.name || '').replace(/\s+/g, ' ').trim(), a.stock, a.days_left, a.now, a.suggest], { tone: a.tone })),
    }] : []),
    ...(previous?.day ? [{
      sheetName: 'Restocked since last report', header: 'fill',
      columns: [{ label: 'Style code' }, { label: 'Shoe', maxWidth: 52 }, { label: 'Result', tone: (x) => x.tone }, { label: `Was (${previous.day})` }, { label: 'In stock then', type: 'int' },
        { label: 'Now' }, { label: 'In stock now', type: 'int' }, { label: 'Here, on pre-sell or on the way', type: 'int' }],
      rows: restockedSince(rows, previous).map((x) => Object.assign([x.style, String(x.name || '').replace(/\s+/g, ' ').trim(), RESULT_LABEL[x.result], x.was, x.was_stock, x.now, x.stock, x.cover || null], { tone: RESULT_TONE[x.result] })),
    }] : []),
    { sheetName: 'Status guide', header: 'fill',
      columns: [{ label: 'Status', tone: (x) => x.tone, maxWidth: 26 }, { label: 'What it means', maxWidth: 70, wrap: true }, { label: 'What to do', maxWidth: 44, wrap: true }], rows: guide },
    { sheetName: 'About', header: 'fill', columns: [{ label: 'About this report', maxWidth: 30 }, { label: '', maxWidth: 110 }], rows: about.slice(1) },
  ];
}

// A label a buying screen reads as a size: 9, 10.5, 9W, 7Y, 10C, 5.5GS …
export const isSizeLabel = (v) => /^\d{1,2}(\.\d)?\s?[A-Za-z]{0,2}$/.test(String(v ?? '').trim());
/**
 * The list to hand a buyer: the style code, then `size x qty` for each size worth buying.
 * Only sizes the buying screens can READ: a label that is not a size (a whole variant title
 * nothing could resolve) is left out of the list — its pairs are still in the shoe's need,
 * and buyListNote says so.
 */
export function restockPaste(row) {
  const lines = (row.sizes || []).filter((z) => z.suggest > 0 && isSizeLabel(z.size)).map((z) => `${String(z.size).trim()} x ${z.suggest}`);
  return lines.length ? [row.style, ...lines].join('\n') : '';
}

/**
 * Why a shoe has no list to copy — three different answers, and mixing them up tells a buyer
 * the opposite of the truth:
 *   unknown  Shopify has no quantity for a size, so what we hold is not known;
 *   no_size  pairs ARE needed (`need`), but the sales carry no size, so which sizes is not known;
 *   covered  stock, unlisted, pre-sell and incoming pairs cover the window.
 * null = there IS a list (restockPaste is not empty).
 */
export function buyListNote(row) {
  if (restockPaste(row)) return null;
  if (row.state === 'unknown') return { kind: 'unknown' };
  const need = Math.max(0, row.sold - row.stock - row.not_listed - row.presell - row.incoming);
  if (need > 0) return { kind: 'no_size', need, unsized: (row.sizes || []).filter((z) => !isSizeLabel(z.size)).reduce((n, z) => n + z.sold, 0) };
  return { kind: 'covered' };
}

/* ── Telegram text ─────────────────────────────────────────────────────────────────── */
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const coverText = (r) => [r.not_listed ? `${r.not_listed} here, not listed` : '', r.presell ? `${r.presell} on pre-sell` : '', r.incoming ? `${r.incoming} on the way` : ''].filter(Boolean).join(' · ');
const clip = (t, n) => { const v = String(t ?? ''); return v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v; };

// Telegram refuses a message over 4,096 characters, and the whole list would be lost with it.
// The count is of what is SENT: the HTML entities and the <b></b> tags included.
export const TG_LIMIT = 4096;
const TG_BUDGET = 3900;
const escLen = (t) => { let n = 0; for (const ch of String(t ?? '')) n += ch === '&' ? 5 : ch === '<' || ch === '>' ? 4 : 1; return n; };
export const tgLength = (lines) => lines.reduce((n, l, i) => n + (i ? 1 : 0) + (typeof l === 'string' ? escLen(l) : 7 + escLen(l.b) + escLen(l.t || '')), 0);

/** One shoe as two plain lines; a long name or a long run of sizes is cut, never the numbers. */
export function restockLine(r, windowDays) {
  const head = { b: `${r.style} `, t: clip(r.name, 70) };
  const what = r.state === 'sold_out' ? 'SOLD OUT'
    : r.state === 'low' ? `${plural(r.stock, 'pair')} left, about ${r.days_left} day${r.days_left === 1 ? '' : 's'}`
      : `${plural(r.stock, 'pair')} left`;
  const outs = r.sizes_out || [];
  const out = r.state !== 'sold_out' && outs.length ? ` · sizes out: ${outs.length > 12 ? `${outs.slice(0, 12).join(', ')} +${outs.length - 12} more` : outs.join(', ')}` : '';
  const cover = coverText(r);
  return [head, `   ${what} · sold ${r.sold} in ${windowDays} days${out}${cover ? ` · ${cover}` : ''}`];
}

// As many shoes as fit in one message (and never more than `max`); the rest is a count.
function fill(head, rows, { windowDays, url, max, mark = () => false, more }) {
  const tail = url ? ['', url] : [];
  const lines = [...head];
  let shown = 0;
  for (const r of rows) {
    if (shown >= max) break;
    const [h, body] = restockLine(r, windowDays);
    const block = [mark(r) ? { b: `🆕 ${h.b}`, t: h.t } : h, body];
    const rest = rows.length - shown - 1;
    if (tgLength([...lines, ...block, ...(rest > 0 ? [more(rest)] : []), ...tail]) > TG_BUDGET) break;
    lines.push(...block); shown += 1;
  }
  if (rows.length > shown) lines.push(more(rows.length - shown));
  return [...lines, ...tail];
}

/** Shoes that just sold out → the message sent at once. */
const clock12 = (h) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'} EST`;
/**
 * The message pinned in the restock group: what the group is for, what posts in it and when,
 * how a shoe gets on the list, what to do. Written from the numbers in force when it is sent
 * (`settings`, the report hour, how often stock is checked; `morningHour` only when the
 * morning list is on) — so it must be sent again when one of them changes.
 */
export function introMessage({ settings = RESTOCK_DEFAULTS, reportHour = 23, morningHour = null, everyMin = 30, url } = {}) {
  const { minSold, windowDays, lowDays } = settings;
  return [
    { b: '📌 Restock alerts: what this group is for' },
    '',
    'This group gets automatic messages from the Stickballman12 inventory system about fast-selling sneakers that are running low or sold out, so we can buy more in time.',
    '',
    { b: 'What posts here' },
    { b: '🔴 Sold out, right away: ', t: 'when a fast seller sells its last pair.' },
    { b: '🟠 Running low, right away: ', t: `when a fast seller drops under ${lowDays} days of stock.` },
    ...(morningHour == null ? [] : [{ b: `📦 Every morning, ${clock12(morningHour)}: `, t: 'one list of every fast seller that is sold out, running low or missing sizes.' }]),
    { b: `📊 Every night, ${clock12(reportHour)}: `, t: 'the Fast sellers Excel report, after a fresh stock check. It lists the shoes alerted that day, what was restocked since the last report, and what still needs buying, by size.' },
    '',
    { b: 'How a shoe gets on the list' },
    `• Fast seller = sold ${minSold} or more pairs in the last ${windowDays} days, all sales channels.`,
    `• Running low = under ${lowDays} days of stock left at that pace.`,
    `• Stock is what Shopify holds now, checked every ${everyMin} minutes.`,
    '• A shoe already covered by pairs in the warehouse, on pre-sell or on the way is left out.',
    '',
    { b: 'What to do' },
    'Open the Restock page to see sizes and the suggested buy, then raise a buying request or purchase order.',
    ...(url ? [url] : []),
    '',
    'Messages here are automatic. Replies in this group are not read by the system.',
  ];
}
/** A fast seller that has just dropped under the low-days line: told at once, like a sellout. */
export function lowMessage(rows, { windowDays, url } = {}) {
  const head = [{ b: rows.length === 1 ? '🟠 Running low — restock?' : `🟠 ${rows.length} shoes running low — restock?` }, ''];
  return fill(head, rows, { windowDays, url, max: 15, more: (n) => `…and ${n} more on the Restock page` });
}
export function soldOutMessage(rows, { windowDays, url } = {}) {
  const head = [{ b: rows.length === 1 ? '🔴 Sold out — restock?' : `🔴 ${rows.length} shoes sold out — restock?` }, ''];
  return fill(head, rows, { windowDays, url, max: 15, more: (n) => `…and ${n} more on the Restock page` });
}

/**
 * The daily summary. `isNew(row)` marks what was not in yesterday's. Capped so it stays one
 * Telegram message; the rest is a count and the page.
 */
export function dailyMessage(rows, { windowDays, day, url, isNew = () => false, max = 20 } = {}) {
  const sorted = [...rows].sort((a, b) => (Number(isNew(b)) - Number(isNew(a))) || restockOrder(a, b));
  const n = (st) => rows.filter((r) => r.state === st).length;
  const head = [
    { b: `📦 Restock list — ${day}` },
    `${plural(rows.length, 'good seller')} low or out: ${n('sold_out')} sold out · ${n('low')} running low · ${n('sizes_out')} with sizes out`,
    '',
  ];
  return fill(head, sorted, { windowDays, url, max, mark: isNew, more: (k) => `…and ${k} more on the Restock page` });
}
