// Sold Pairs — the pure half (docs/context/sold-pairs.md).
//
// Shopify is the sales feed for every channel. This turns a day's Shopify orders into one row
// per SOLD PAIR and puts next to each the pair we hold in that style code + size: when it was
// inbounded, who inbounded it, and where it is (its warehouse location; the shelf for older
// stock) — so the warehouse can find it.
//
// Shopify does not say WHICH of our pairs was sold (it knows a style and a size, not a 1ID), so
// the pair shown is picked by rule, the same way every time:
//   · an order not shipped yet → a pair still on hand, on a shelf first, oldest inbound first;
//   · an order already shipped → a pair already marked Sold / Shipped, the latest change first;
//   · one of our pairs is never given to two sold pairs in the same list.
import { skuCodes } from './sku.js';
import { sizeMatchKey, shoeSize } from './iiExport.js';
import { toCsv } from './manifestCsv.js';
import { estDate, estTime } from './format.js';
import { itemSiteKey, inboundSiteLabel } from './inboundSites.js';

export const MAX_DAYS = 31;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))) / 86400000;

/** The asked-for days, or the reason they cannot be used. Days are EST, both included. */
export function dayRange(from, to, today) {
  const f = String(from || '').trim(); const t = String(to || '').trim() || f;
  if (!YMD.test(f) || !YMD.test(t) || Number.isNaN(dayNumber(f)) || Number.isNaN(dayNumber(t))) return { error: 'Pick a From date and a To date.' };
  if (f > t) return { error: 'The From date is after the To date.' };
  if (today && f > today) return { error: 'That day has not started yet (days are EST).' };
  if (dayNumber(t) - dayNumber(f) + 1 > MAX_DAYS) return { error: `Pick ${MAX_DAYS} days or fewer at a time.` };
  return { from: f, to: t };
}

export const codeKey = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const plainSize = (v) => String(v ?? '').trim().replace(/^us\s*/i, '').replace(/\s+/g, '').toUpperCase();

/** "My Store: GOAT" → "GOAT", "SHEIN via Stickballman12.com" → "SHEIN", "Kicks Crew Stickballman12 " → "Kicks Crew". */
export function channelName(order) {
  const raw = String(order?.channelInformation?.channelDefinition?.channelName || order?.app?.name || '').trim();
  const s = raw.replace(/^My Store:\s*/i, '').replace(/\s+via\s+.*$/i, '').replace(/\s*Stickballman12(\.com)?\s*$/i, '').trim();
  if (/^sgapp$/i.test(s)) return 'Stadium Goods';
  return s || 'Shopify';
}

/**
 * Shopify orders → one entry per sold pair, oldest order first. A line of 2 is two pairs. A
 * pair taken off the order afterwards (Shopify's `currentQuantity`) is not a sold pair; a
 * cancelled order has none. `styleOf(line)` gives a line's style code ('' when Shopify shows
 * none) — the server's reading of the title, then our copy of the Shopify catalogue.
 * @returns { pairs, orders, cancelled, removed, cut } — cut = orders showing only their first lines
 */
export function soldPairs(orders = [], styleOf = () => '') {
  const pairs = []; let cancelled = 0; let removed = 0; let cut = 0; let kept = 0;
  const sorted = [...orders].filter(Boolean).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  for (const o of sorted) {
    if (o.cancelledAt) { cancelled += 1; continue; }
    kept += 1;
    if (o.lineItems?.pageInfo?.hasNextPage) cut += 1;
    for (const e of o.lineItems?.edges || []) {
      const l = e?.node; if (!l) continue;
      const sold = Number(l.quantity) || 0;
      const now = l.currentQuantity == null ? sold : Number(l.currentQuantity) || 0;
      removed += Math.max(0, sold - now);
      const style = String(styleOf(l) || '').trim().toUpperCase();
      for (let i = 0; i < now; i += 1) {
        pairs.push({
          order: o.name || '', channel: channelName(o), orderedAt: o.createdAt,
          shipped: o.displayFulfillmentStatus === 'FULFILLED',
          name: String(l.title || '').trim(), sku: style, size: String(l.variantTitle || '').trim(),
        });
      }
    }
  }
  return { pairs, orders: kept, cancelled, removed, cut };
}

export const GONE = ['sold', 'shipped'];              // left the building
const NOT_HERE = [...GONE, 'missing', 'returned'];
// A pair we hold comes first. (`in_stock` and the legacy `needs_shelf` are one status since
// shelving was retired, 2026-12-18: neither is preferred.)
const rank = (it) => (it.status === 'in_stock' || it.status === 'needs_shelf' ? 0 : 2);
const time = (v) => { const t = new Date(v).getTime(); return Number.isNaN(t) ? 0 : t; };

// Does one of our pairs have the sold size? 'exact' = the same size, whose it is included (a
// women's 9 is "9W" however we stored it); 'number' = the same number with a different letter —
// inside ONE style code that is the same shoe written two ways; '' = another size.
function sizeFit(sold, it) {
  const want = sizeMatchKey(sold.size, { name: sold.name });
  for (const [size, who] of [[it.size, { gender: it.gender, name: it.name }], [it.original_size, { name: it.name }]]) {
    if (size == null || size === '') continue;
    const have = sizeMatchKey(size, who);
    if (want && have) { if (want === have) return 'exact'; continue; }
    if (plainSize(size) && plainSize(size) === plainSize(sold.size)) return 'exact';   // "L", "OS": as written
  }
  const n = shoeSize(sold.size)?.n;
  if (n == null) return '';
  return [it.size, it.original_size].some((s) => shoeSize(s)?.n === n) ? 'number' : '';
}

/**
 * Sold pairs + our pairs of those style codes → the rows of the page and the file.
 * @param items [{ vin, name, sku, size, gender, status, location_code, created_at, created_by,
 *                 updated_at, original_sku, original_size, batch_code, supplier_name }]
 */
export function matchSold(pairs = [], items = []) {
  const byCode = new Map();
  for (const it of items) {
    const keys = new Set([...skuCodes(it.sku), ...skuCodes(it.original_sku)].map(codeKey).filter(Boolean));
    for (const k of keys) { if (!byCode.has(k)) byCode.set(k, []); byCode.get(k).push(it); }
  }
  const used = new Set();
  return pairs.map((p) => {
    const row = { ...p, vin: '', inboundedAt: null, inboundedBy: '', oldestAt: null, oldestBy: '', latestAt: null, latestBy: '', records: 0, shelf: '', site: '', status: '', batch: '', supplier: '', onHand: 0, found: 'none', note: '' };
    if (!p.sku) { row.note = 'Shopify shows no style code for this shoe'; return row; }
    const same = byCode.get(codeKey(p.sku)) || [];
    if (!same.length) { row.note = 'No pair with this SKU in our records'; return row; }
    let fits = same.filter((it) => sizeFit(p, it) === 'exact');
    let loose = false;
    if (!fits.length) { fits = same.filter((it) => sizeFit(p, it) === 'number'); loose = fits.length > 0; }
    if (!fits.length) { row.found = 'size'; row.note = 'We have this SKU, but never in this size'; return row; }
    // The oldest and the latest inbound we have on record for this SKU + size — every pair, whatever
    // became of it (owner, 2026-12-11): the age of the stock, and who to ask about each end of it.
    const byAge = [...fits].sort((a, b) => time(a.created_at) - time(b.created_at));
    const first = byAge[0]; const last = byAge[byAge.length - 1];
    Object.assign(row, { oldestAt: first.created_at, oldestBy: first.created_by || '', latestAt: last.created_at, latestBy: last.created_by || '', records: fits.length });
    const here = fits.filter((it) => !NOT_HERE.includes(it.status));
    row.onHand = here.length;
    const free = (list) => list.filter((it) => !used.has(it.vin));
    const onHand = free(here).sort((a, b) => rank(a) - rank(b) || time(a.created_at) - time(b.created_at));
    const gone = free(fits.filter((it) => GONE.includes(it.status))).sort((a, b) => time(b.updated_at) - time(a.updated_at));
    const pick = (p.shipped ? gone[0] || onHand[0] : onHand[0] || gone[0])
      || free(fits).sort((a, b) => time(b.created_at) - time(a.created_at))[0]
      || null;
    if (!pick) { row.found = 'taken'; row.note = 'Every pair we have in this size is already matched to another order in this list'; return row; }
    used.add(pick.vin);
    Object.assign(row, {
      vin: pick.vin, inboundedAt: pick.created_at, inboundedBy: pick.created_by || '', shelf: pick.location_code || '',
      // The warehouse location KEY: last counted at, else received at (inboundSites.js).
      site: itemSiteKey(pick) || '',
      status: pick.status || '', batch: pick.batch_code || '', supplier: pick.supplier_name || '',
      found: NOT_HERE.includes(pick.status) ? 'gone' : 'here',
    });
    const notes = [];
    if (loose) notes.push(`Our record says size ${pick.size}`);
    if (!p.shipped && GONE.includes(pick.status)) notes.push('No pair on hand: this one is already marked ' + (pick.status === 'sold' ? 'Sold' : 'Shipped'));
    if (!p.shipped && (pick.status === 'missing' || pick.status === 'returned')) notes.push(`No pair on hand: this one is marked ${pick.status === 'missing' ? 'Probably Sold' : 'Returned'}`);
    row.note = notes.join('. ');
    return row;
  });
}

/** Where the pair is, as shown: its warehouse location's name, else the shelf it has (older stock). */
export const soldWhere = (r) => (r?.site ? inboundSiteLabel(r.site) : '') || r?.shelf || '';

export const stamp = (t) => (t ? `${estDate(t)} ${estTime(t)}` : '');

/** Inventory, searched for this SKU with this size picked (the other sizes stay one click away). */
export const inventoryLink = (sku, size, base = '/inventory') => `${base}?${new URLSearchParams({ q: String(sku || '').trim(), ...(String(size || '').trim() ? { size: String(size).trim() } : {}) }).toString()}`;

// The file. The owner's order first: shoe name, SKU, size, inbounded, inbounded by.
export const CSV_COLS = [
  ['name', 'Shoe name'], ['sku', 'SKU'], ['size', 'Size'], ['inbounded', 'Inbounded (EST)'], ['inboundedBy', 'Inbounded by'],
  ['oldest', 'Oldest inbound (EST)'], ['oldestBy', 'Oldest inbound by'], ['latest', 'Latest inbound (EST)'], ['latestBy', 'Latest inbound by'],
  ['where', 'Location'], ['vin', '1ID'], ['statusLabel', 'Pair status'], ['onHand', 'Pairs on hand in this size'],
  ['batch', 'Batch'], ['supplier', 'Supplier'], ['order', 'Shopify order'], ['channel', 'Sold on'],
  ['ordered', 'Ordered (EST)'], ['shippedLabel', 'Order shipped'], ['note', 'Note'],
];
export function soldCsv(rows = [], statusLabel = (s) => s) {
  return toCsv(CSV_COLS, rows.map((r) => ({
    ...r, where: soldWhere(r), inbounded: stamp(r.inboundedAt), oldest: stamp(r.oldestAt), latest: stamp(r.latestAt), ordered: stamp(r.orderedAt),
    statusLabel: r.status ? statusLabel(r.status) : '', shippedLabel: r.shipped ? 'Yes' : 'No',
  })));
}
export const soldCsvName = (from, to) => `sold-pairs-${from}${to && to !== from ? `-to-${to}` : ''}.csv`;

// ── The Excel file: a Summary tab, then one tab per platform (owner, 2026-12-11) ──────
// Same rows and the same column order as the CSV, minus "Sold on" (the tab says it). Built by
// src/lib/xlsx.js: dark header band, frozen, filter on, columns sized to their text.
// A tone is given the row's CELLS (xlsx.js), so these read by position: 9 location · 10 1ID · 11 status · 17 shipped · 18 note.
const sheetName = (s, taken) => {
  const base = String(s || 'Shopify').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || 'Shopify';
  let name = base; let n = 2;
  while (taken.has(name.toLowerCase())) { name = `${base} ${n}`; n += 1; }
  taken.add(name.toLowerCase());
  return name;
};
export function soldSheets(rows = [], statusLabel = (s) => s) {
  const by = new Map();
  for (const r of rows) { const k = r.channel || 'Shopify'; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const groups = [...by.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const count = (list) => [list.length, list.filter((r) => r.vin).length, list.filter((r) => !r.vin).length, list.filter((r) => !r.shipped).length];
  const taken = new Set(['summary']);
  const columns = [
    { label: 'Shoe name', type: 'text', maxWidth: 52 }, { label: 'SKU', type: 'text' }, { label: 'Size', type: 'text' },
    { label: 'Inbounded (EST)', type: 'text' }, { label: 'Inbounded by', type: 'text' },
    { label: 'Oldest inbound (EST)', type: 'text' }, { label: 'Oldest inbound by', type: 'text' },
    { label: 'Latest inbound (EST)', type: 'text' }, { label: 'Latest inbound by', type: 'text' },
    { label: 'Location', type: 'text', tone: (c) => (c[9] ? 'info' : null) }, { label: '1ID', type: 'text' },
    { label: 'Pair status', type: 'text', tone: (c) => (!c[10] ? null : /^(sold|shipped|missing|returned)$/i.test(c[11]) ? 'warn' : 'good') },
    { label: 'Pairs on hand in this size', type: 'int' },
    { label: 'Batch', type: 'text' }, { label: 'Supplier', type: 'text' }, { label: 'Shopify order', type: 'text' },
    { label: 'Ordered (EST)', type: 'text' },
    { label: 'Order shipped', type: 'text', tone: (c) => (c[17] === 'Yes' ? 'muted' : 'warn') },
    { label: 'Note', type: 'text', maxWidth: 60, tone: (c) => (c[18] ? 'bad' : null) },
  ];
  const cells = (r) => [r.name, r.sku, r.size, stamp(r.inboundedAt), r.inboundedBy, stamp(r.oldestAt), r.oldestBy, stamp(r.latestAt), r.latestBy, soldWhere(r), r.vin, r.status ? statusLabel(r.status) : '', r.onHand,
    r.batch, r.supplier, r.order, stamp(r.orderedAt), r.shipped ? 'Yes' : 'No', r.note];
  return [
    {
      sheetName: 'Summary', header: 'fill',
      columns: [{ label: 'Platform', type: 'text' }, { label: 'Sold pairs', type: 'int' }, { label: 'Matched to a pair on our records', type: 'int' },
        { label: 'No pair found', type: 'int' }, { label: 'Not shipped yet', type: 'int' }],
      rows: [...groups.map(([k, list]) => [k, ...count(list)]), ['All platforms', ...count(rows)]],
    },
    ...groups.map(([k, list]) => ({ sheetName: sheetName(k, taken), header: 'fill', columns, rows: list.map(cells) })),
  ];
}
export const soldXlsxName = (from, to) => soldCsvName(from, to).replace(/\.csv$/, '.xlsx');
