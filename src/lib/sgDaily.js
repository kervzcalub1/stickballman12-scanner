// Stadium Goods daily check — which Stadium Goods orders are for a shoe + size that other
// platforms sold too (docs/context/sg-daily.md).
//
// Stadium Goods holds a sale on its side for hours before it reaches Shopify. In that time the
// same pair can sell on GOAT, StockX or elsewhere; the late order then has no pair, and it must
// not be packed. This file is the checklist for whoever prepares the Stadium Goods labels:
// one row per Stadium Goods order line, what else sold in that shoe + size, what Shopify shows,
// and a verdict in words.
//
// Pure: nothing here reads the clock, the network or the database. Times are passed in.
import { styleKey } from './restock.js';
import { PH_DATETIME } from './format.js';

export const SG_PLATFORM = 'sg';
export const LOOKBACK_DAYS = 7;
// "Right after the order came in": Shopify's own count for the size, as our server heard it,
// from a minute before the order to half an hour after (the order and its stock change do not
// always arrive in order, and II puts stock back within minutes).
export const AFTER_MS = 30 * 60_000;
export const BEFORE_MS = 60_000;
// Two orders for one size closer together than this cannot be told apart by a stock count.
export const CLOSE_MS = 60_000;
export const PLATFORM_NAME = { sg: 'Stadium Goods', alias: 'GOAT', stockx: 'StockX', temu: 'Temu', kc: 'Kicks Crew', ebay: 'eBay', shein: 'SHEIN', tiktok: 'TikTok', poizon: 'POIZON' };
export const platformName = (p) => PLATFORM_NAME[p] || String(p || 'Other');

/** A size as people write it, made comparable: "10.5", "US 10.5", " 10.5 " → "10.5"; "8.5w" → "8.5W". */
export const sizeKey = (v) => String(v ?? '').trim().toUpperCase().replace(/^US\s*/, '').replace(/\s+/g, '').replace(/^(\d+)\.0(?=\D|$)/, '$1');
export const shoeKey = (style, size) => `${styleKey(style)}|${sizeKey(size)}`;

const CIVIL = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** An instant as an EST wall-clock value for a date-time field: "2026-12-23T15:00". */
export function estInput(v) {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(CIVIL.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** An EST wall-clock value ("2026-12-23T15:00") → the instant (ISO), or null. Daylight time is followed. */
export function estInstant(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (Number.isNaN(want)) return null;
  let t = want + 5 * 3600_000;                       // EST is UTC−5; one correction settles daylight time
  for (let i = 0; i < 2; i += 1) {
    const got = estInput(new Date(t)); const g = got.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
    t += want - Date.UTC(+g[1], +g[2] - 1, +g[3], +g[4], +g[5]);
  }
  return estInput(new Date(t)) === v ? new Date(t).toISOString() : null;
}
/** Where a file starts when none was made before: 3:00 PM EST the day before `now`. */
export function defaultFrom(now) {
  const today = estInput(now).slice(0, 10);
  const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return estInstant(`${d.toISOString().slice(0, 10)}T15:00`);
}

export const VERDICT = {
  hold: 'Hold. Do not pack.',
  check: 'Check by hand before packing.',
  shared: 'OK to pack. Other platforms sold this size too.',
  ok: 'OK to pack.',
};
export const VERDICT_TONE = { hold: 'bad', check: 'warn', shared: 'info', ok: 'good' };
const RANK = { hold: 0, check: 1, shared: 2, ok: 3 };

const est = (v) => { const d = new Date(v); return !v || Number.isNaN(d.getTime()) ? '' : `${PH_DATETIME.format(d)} EST`; };
const pairs = (n) => `${n} pair${n === 1 ? '' : 's'}`;

/**
 * The lowest count Shopify reported for a size right after an order came in, or null when our
 * server heard no stock change for it in that time (nothing recorded yet, or the size was
 * deleted). `log` = [{ at, available }] for that size, any order. `until` (ms) ends the time
 * early: the next order for the same size has its own count, and must not lend it to this one.
 */
export function lowestAfter(log, orderedAt, until = Infinity) {
  const t = new Date(orderedAt).getTime();
  if (!Number.isFinite(t)) return null;
  const end = Math.min(t + AFTER_MS, until);
  let low = null;
  for (const e of log || []) {
    const at = new Date(e.at).getTime();
    if (!(at >= t - BEFORE_MS && at <= end)) continue;
    const n = Number(e.available);
    if (Number.isFinite(n) && (low == null || n < low)) low = n;
  }
  return low;
}

/**
 * One verdict for one Stadium Goods order line.
 *   hold   — Shopify's count for the size went below zero when the order came in (the same rule
 *            the hand check uses); or, with no count recorded for this order, it is below zero now.
 *   check  — nothing proves it either way, and it looks doubtful: the count went below zero
 *            while ANOTHER order for the size arrived within the same minute (one of them has
 *            no pair, and a count cannot say which); or the size is at zero or gone from
 *            Shopify now and another platform sold it BEFORE this order arrived.
 *   shared — other platforms sold this size in the look-back, and Shopify still shows a pair.
 *   ok     — nobody else sold this size in the look-back.
 * `close` = other orders for the size within a minute of this one; `qty` = pairs on this line.
 */
export function sgVerdict({ after, now, onShopify, othersBefore, othersAll, close = 0, qty = 1 }) {
  const many = qty > 1 ? ` This order is for ${qty} pairs of this size.` : '';
  if (after != null && after < 0 && close > 0) {
    return { verdict: 'check', why: `Shopify’s count for this size went to ${after}, and ${close === 1 ? 'another order' : `${close} other orders`} for this size arrived within the same minute. At least one of these orders has no pair. Check which one before packing.${many}` };
  }
  if (after != null && after < 0) return { verdict: 'hold', why: `Shopify’s count for this size went to ${after} when this order came in, so there is no pair for it.${many}` };
  // Below zero NOW holds an order only when we have no count of its own: an order whose own
  // count was zero or more had its pair, and a later order is the one that went short.
  if (after == null && now != null && now < 0) return { verdict: 'hold', why: `Shopify’s count for this size is ${now} now, so more pairs are sold than we have.${many}` };
  if (othersBefore > 0 && (!onShopify || now === 0) && after == null) {
    return { verdict: 'check', why: `${!onShopify ? 'This size is no longer on Shopify' : 'This size is at zero on Shopify'}, and ${pairs(othersBefore)} sold on other platforms before this order arrived. Check that a pair is still free.${many}` };
  }
  // A size deleted from Shopify since: its count right after this order is still on record.
  const gone = !onShopify && after != null ? ' This size has been removed from Shopify since, which is normal after it sells out.' : '';
  if (othersAll > 0) return { verdict: 'shared', why: `${pairs(othersAll)} of this size sold on other platforms in the last ${LOOKBACK_DAYS} days. Shopify ${after != null ? `showed ${after} right after this order` : now != null ? `shows ${now} now` : 'has no count for it'}.${gone}${many}` };
  return { verdict: 'ok', why: `No other platform sold this size in the last ${LOOKBACK_DAYS} days.${gone}${many}` };
}

/**
 * The checklist. `sgOrders` = the Stadium Goods orders of the window; `others` = EVERY order
 * (any platform, Stadium Goods too) from the look-back to the end of the window ({ platform,
 * name, numbers, ordered_at, cancelled_at, lines }); `stock` = Map(shoeKey → { qty, skus })
 * from our copy of Shopify; `log` = Map(sku → [{ at, available }]) — the size's TOTAL count
 * over time; `ours` = Map(shoeKey → pairs on our records). → { rows, matches, counts }.
 */
export function sgDailyRows({ sgOrders = [], others = [], stock = new Map(), log = new Map(), ours = new Map(), lookbackDays = LOOKBACK_DAYS } = {}) {
  const byShoe = new Map();
  for (const o of others) {
    if (o.cancelled_at) continue;
    for (const l of o.lines || []) {
      if (!styleKey(l.style)) continue;
      const k = shoeKey(l.style, l.size);
      if (!byShoe.has(k)) byShoe.set(k, []);
      byShoe.get(k).push({ platform: o.platform, name: o.name || '', numbers: o.numbers || [], at: o.ordered_at, t: new Date(o.ordered_at).getTime(), qty: Number(l.qty) > 1 ? Number(l.qty) : 1 });
    }
  }
  const rows = []; const matches = [];
  for (const o of sgOrders) {
    const t = new Date(o.ordered_at).getTime();
    const from = t - lookbackDays * 86_400_000;
    for (const l of o.lines || []) {
      const k = shoeKey(l.style, l.size);
      const qty = Number(l.qty) > 1 ? Number(l.qty) : 1;
      // Everyone else's orders for this shoe + size (this order itself left out).
      const same = (styleKey(l.style) ? byShoe.get(k) || [] : []).filter((x) => !(x.name === (o.name || '') && x.t === t) && x.t >= from).sort((a, b) => a.t - b.t);
      const rivals = same.filter((x) => x.platform !== SG_PLATFORM);
      const before = rivals.filter((x) => x.t <= t);
      const close = same.filter((x) => Math.abs(x.t - t) <= CLOSE_MS).length;
      // This order's count ends where the next order for the size begins.
      const next = same.find((x) => x.t > t + CLOSE_MS);
      const s = stock.get(k) || null;
      const entries = s ? (s.skus || (s.sku ? [s.sku] : [])).flatMap((sku) => log.get(sku) || []) : [];
      const after = lowestAfter(entries, o.ordered_at, next ? next.t - 1 : Infinity);
      const now = s && !s.gone && s.qty != null && Number.isFinite(Number(s.qty)) ? Number(s.qty) : null;
      const listed = !!s && !s.gone;                 // still a listing on Shopify (a deleted size keeps only its history)
      const sum = (a) => a.reduce((n, x) => n + x.qty, 0);
      const v = o.cancelled_at
        ? { verdict: 'ok', why: 'This order is cancelled on Shopify. Do not pack it.' }
        : sgVerdict({ after, now, onShopify: listed, othersBefore: sum(before), othersAll: sum(rivals), close, qty });
      const count = {};
      for (const x of rivals) count[x.platform] = (count[x.platform] || 0) + x.qty;
      const row = {
        order: o.name || '', number: (o.numbers || [])[0] || '', slip: (o.slip_numbers || [])[0] || '', at: o.ordered_at, cancelled: !!o.cancelled_at,
        name: l.name || l.title || '', style: l.style || '', size: l.size || '', qty,
        after, now, onShopify: listed, ours: ours.get(k) ?? null,
        others: sum(rivals), othersBefore: sum(before),
        othersText: Object.entries(count).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${n} ${platformName(p)}`).join(', '),
        verdict: o.cancelled_at ? 'cancelled' : v.verdict, why: v.why,
      };
      rows.push(row);
      for (const x of rivals) matches.push({ sgOrder: row.order, name: row.name, style: row.style, size: row.size, platform: x.platform, order: x.name, number: x.numbers[0] || '', at: x.at, before: x.t <= t });
    }
  }
  // An order is packed whole: one shoe with no pair holds every shoe on that order.
  const held = new Set(rows.filter((r) => r.verdict === 'hold').map((r) => r.order));
  for (const r of rows) {
    if (r.verdict !== 'hold' && r.verdict !== 'cancelled' && held.has(r.order)) { r.verdict = 'hold'; r.why = `Another shoe on this order has no pair, so the whole order is on hold. For this shoe: ${r.why}`; }
  }
  rows.sort((a, b) => (RANK[a.verdict] ?? 4) - (RANK[b.verdict] ?? 4) || new Date(a.at) - new Date(b.at));
  const n = (v) => rows.filter((r) => r.verdict === v).length;
  return { rows, matches, counts: { all: rows.length, hold: n('hold'), check: n('check'), shared: n('shared'), ok: n('ok'), cancelled: n('cancelled') } };
}

/**
 * A size's TOTAL count over time, from the per-location counts Shopify sends: at each message,
 * the sum of every location's latest count. `entries` = [{ at, available, location_id }] in
 * time order. One location = the counts as they came.
 */
export function totalCounts(entries) {
  const lastAt = new Map(); const out = [];
  for (const e of entries || []) {
    lastAt.set(e.location_id == null ? '' : String(e.location_id), Number(e.available) || 0);
    out.push({ at: e.at, available: [...lastAt.values()].reduce((a, b) => a + b, 0) });
  }
  return out;
}

export const verdictLabel = (r) => (r.verdict === 'cancelled' ? 'Cancelled on Shopify. Do not pack.' : VERDICT[r.verdict] || r.verdict);
const toneOf = (r) => (r.verdict === 'cancelled' ? 'muted' : VERDICT_TONE[r.verdict] || 'muted');

/** The workbook's sheets (→ buildXlsxBook). `window` = { from, to } (ISO), `made` = ISO. */
export function sgDailySheets({ rows, matches, counts }, { from, to, made, logSince = null, lookbackDays = LOOKBACK_DAYS } = {}) {
  const orderCell = (r) => `${r.order}${r.number ? ` (${r.number})` : ''}`;
  const check = rows.map((r) => Object.assign([
    verdictLabel(r), orderCell(r), r.slip, String(r.name || '').replace(/\s+/g, ' ').trim(), r.style, r.qty > 1 ? `${r.size} (${r.qty} pairs)` : r.size, est(r.at),
    r.othersText || 'None', r.after, r.now == null ? (r.onShopify ? null : 'Not on Shopify') : r.now, r.ours, r.why,
  ], { tone: toneOf(r) }));
  const guide = [
    Object.assign(['Hold. Do not pack.', 'Shopify’s count for this size went below zero when the order came in, or is below zero now. There is no pair for this order.', 'Take this order’s label and slip out of the batch. Keep it for 24 to 48 hours. If no pair becomes free, ask Stadium Goods to cancel it.'], { tone: 'bad' }),
    Object.assign(['Check by hand before packing.', 'The size is at zero or gone from Shopify, and another platform sold it before this order arrived. Nothing proves there is a pair.', 'Look at the size’s history in Shopify, or count the pairs on the shelf, before you send the label.'], { tone: 'warn' }),
    Object.assign(['OK to pack. Other platforms sold this size too.', 'Other platforms sold this shoe and size in the last days, and Shopify still showed a pair for this order.', 'Pack it. The second sheet lists the other orders, in case a pair is missing at the shelf.'], { tone: 'info' }),
    Object.assign(['OK to pack.', 'No other platform sold this shoe and size in the last days.', 'Pack it.'], { tone: 'good' }),
    Object.assign(['Cancelled on Shopify. Do not pack.', 'The order was cancelled after it came in.', 'Do not send its label.'], { tone: 'muted' }),
  ];
  const about = [
    ['Made', est(made)],
    ['Stadium Goods orders from', est(from)],
    ['Until', est(to)],
    ['Other platforms looked at', `Every GOAT, StockX and other order for the same shoe and size from ${lookbackDays} days before each Stadium Goods order until the end of this file’s time. Cancelled orders are left out.`],
    ['Orders in this file', `${counts.all}: ${counts.hold} to hold, ${counts.check} to check by hand, ${counts.shared} shared with other platforms, ${counts.ok} with no other sale${counts.cancelled ? `, ${counts.cancelled} cancelled` : ''}.`],
    ['Shopify right after the order', logSince ? `The lowest count Shopify reported for the size from one minute before the order to 30 minutes after it, or until the next order for the same size. Our server has recorded these counts since ${est(logSince)}; an order from before that has no number here.` : 'Our server has not recorded any stock count yet, so this column is empty.'],
    ['Shopify now', 'The count for the size in our copy of Shopify when this file was made. Intelligent Inventory can put stock back within minutes, so a number above zero does not prove the order had a pair.'],
    ['Pairs on our records', 'Pairs of this shoe and size that our system holds and has not marked sold or shipped. GOAT and StockX orders are never marked packed in Shopify, so this is a guide, not a count of free pairs.'],
    ['What this file cannot know', 'Whether a GOAT or StockX order was already packed, and whether the pair is on the shelf. A “Hold” is certain. An “OK” means nothing we can see says otherwise.'],
  ];
  return [
    { sheetName: 'Stadium Goods orders', header: 'fill', layout: 'report',
      title: 'Stadium Goods check',
      subtitle: [`Stadium Goods orders that came in from ${est(from)} to ${est(to)}.`, sgDailySummary(counts), 'A row in red is a hold: do not pack that order. A row in amber must be checked by hand before it is packed.'],
      rowTone: (x) => (x.tone === 'bad' || x.tone === 'warn' ? x.tone : null),
      columns: [{ label: 'Verdict', tone: (x) => x.tone, maxWidth: 26 }, { label: 'Stadium Goods order', maxWidth: 28 }, { label: 'Slip number', maxWidth: 16 }, { label: 'Shoe', maxWidth: 40, wrap: true }, { label: 'Style code', maxWidth: 16 }, { label: 'Size', maxWidth: 8 },
        { label: 'Arrived on Shopify', maxWidth: 20 }, { label: 'Same shoe and size on other platforms', maxWidth: 22, wrap: true }, { label: 'Shopify right after the order', type: 'int', maxWidth: 12 }, { label: 'Shopify now', maxWidth: 12 }, { label: 'Pairs on our records', type: 'int', maxWidth: 12 }, { label: 'Why', maxWidth: 64, wrap: true }],
      rows: check },
    { sheetName: 'Other platform orders', header: 'fill', layout: 'report',
      title: 'Orders from other platforms for the same shoe and size',
      subtitle: ['Each line is one GOAT, StockX or other order that shares a shoe and size with the Stadium Goods order named in the first column.'],
      columns: [{ label: 'Stadium Goods order', maxWidth: 18 }, { label: 'Shoe', maxWidth: 46 }, { label: 'Style code', maxWidth: 16 }, { label: 'Size', maxWidth: 8 }, { label: 'Platform', maxWidth: 14 }, { label: 'Order', maxWidth: 22 }, { label: 'Platform’s number', maxWidth: 24 }, { label: 'Ordered', maxWidth: 24 }, { label: 'Before or after the Stadium Goods order', maxWidth: 34 }],
      rows: matches.map((m) => [m.sgOrder, String(m.name || '').replace(/\s+/g, ' ').trim(), m.style, m.size, platformName(m.platform), m.order, m.number, est(m.at), m.before ? 'Before it' : 'After it']) },
    { sheetName: 'What each verdict means', header: 'fill', layout: 'report',
      columns: [{ label: 'Verdict', tone: (x) => x.tone, maxWidth: 44 }, { label: 'What it means', maxWidth: 70, wrap: true }, { label: 'What to do', maxWidth: 60, wrap: true }], rows: guide },
    { sheetName: 'About', header: 'fill', layout: 'report', columns: [{ label: 'About this file', maxWidth: 32 }, { label: '', maxWidth: 110, wrap: true }], rows: about },
  ];
}

/** The Telegram caption / page summary, in sentences. */
export function sgDailySummary(counts) {
  if (!counts.all) return 'No Stadium Goods order came in during this time.';
  const parts = [];
  if (counts.hold) parts.push(`${counts.hold} to HOLD (do not pack)`);
  if (counts.check) parts.push(`${counts.check} to check by hand`);
  if (counts.shared) parts.push(`${counts.shared} shared with other platforms`);
  if (counts.ok) parts.push(`${counts.ok} with no other sale`);
  if (counts.cancelled) parts.push(`${counts.cancelled} cancelled`);
  return `${counts.all} Stadium Goods order${counts.all === 1 ? '' : 's'}: ${parts.join(', ')}.`;
}
