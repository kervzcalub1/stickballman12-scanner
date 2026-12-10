// The ORDER FILE of an inbound-issues case — the pure half (docs/context/inbound-issues.md,
// "Find the order email", 2026-12-10; designed with Codex, see the doc).
//
// One order number → every email about it → three things a person can check against a box:
//   · the ORDER     what was bought (the shop's confirmation)
//   · the PARCELS   one per tracking number: what the SHOP said is inside, and where the
//                   carrier says it is
//   · the EVIDENCE  every email, what was read from it, and whether it was used
//
// Rules this file holds to:
//   · Each email is read ON ITS OWN by a reader that knows its shape. A reader that does not
//     recognise an email says nothing — no "nearest block of text" guessing.
//   · Only the SHOP's shipment email says what is in a parcel. A carrier notice (FedEx "Your
//     shipment is on the way") gives a tracking number, a status and a reference — never items.
//   · A tracking number is taken only from a LABELLED place ("Tracking Number", "Fedex
//     tracking:", a carrier notice's subject) and only in a shape a carrier uses.
//   · "Delivered" in an email is the carrier's word, not ours. A shoe missing from one
//     shipment email is not cancelled. Nothing here is a verdict.
//   · An email is USED automatically only on strong evidence; the rest is listed for a person.
// Nothing here opens a mailbox or a database: api/_lib/issue-order-search.js does.
import { createHash } from 'node:crypto';
import { parseShopifyShipmentEmail } from './online-order-shipments.js';
import { mentionsOrder } from './online-order-receipts.js';

export const FILE_VERSION = 2;
const cut = (v, n) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return s ? s.slice(0, n) : null; };
const money = (v) => { const m = String(v ?? '').match(/-?\$\s*([\d,]+(?:\.\d{1,2})?)/); return m ? Math.round(Number(m[1].replace(/,/g, '')) * 100) / 100 : null; };
const linesOf = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const alnum = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const trackKey = alnum;
const isoDate = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

// ---- Tracking numbers ------------------------------------------------------------------------
// A number in a carrier's shape. Digits alone are not enough to be one — the caller must have
// found it in a labelled place.
export function carrierOf(n) {
  const s = alnum(n);
  if (/^1Z[0-9A-Z]{16}$/.test(s)) return 'UPS';
  if (/^9[0-9]{19,21}$/.test(s) || /^[A-Z]{2}[0-9]{9}US$/.test(s)) return 'USPS';
  if (/^[0-9]{12}$/.test(s) || /^[0-9]{15}$/.test(s) || /^[0-9]{20}$/.test(s) || /^[0-9]{22}$/.test(s)) return 'FedEx';
  return null;
}
const CARRIER_WORD = [[/fedex/i, 'FedEx'], [/\bups\b/i, 'UPS'], [/usps|postal/i, 'USPS'], [/dhl/i, 'DHL'], [/ontrac/i, 'OnTrac'], [/lasership/i, 'LaserShip']];
const carrierWord = (s) => (CARRIER_WORD.find(([re]) => re.test(String(s || ''))) || [])[1] || null;
// "Fedex tracking: 5439…", "Tracking Number: 1Z…", or the label on one line and the number on the next.
function labelledTracking(lines) {
  const out = [];
  const add = (raw, hint) => {
    const n = alnum(raw);
    const shape = carrierOf(n);
    if (!shape && !(hint && /^[A-Z0-9]{10,30}$/.test(n) && (n.match(/\d/g) || []).length >= 8)) return;
    if (!out.some((t) => t.number === n)) out.push({ number: n, carrier: hint || shape });
  };
  lines.forEach((l, i) => {
    const m = l.match(/^(?:(.{0,24}?)\s+)?tracking(?:\s+(?:number|no\.?|id|#))?\s*[:#]?\s*([A-Z0-9][A-Z0-9 ]{9,34})?$/i);
    if (!m) return;
    const hint = carrierWord(m[1]) || carrierWord(lines[i - 1]) || null;
    if (m[2]) add(m[2], hint);
    else if (lines[i + 1] && /^[A-Z0-9 ]{10,34}$/i.test(lines[i + 1])) add(lines[i + 1], hint);
  });
  return out;
}

// ---- Readers: one per email shape. Each answers null when the email is not its shape. ---------
// -> { reader, kind, orderIds, tracking:[{number, carrier}], status, items, otherItems?, pkg?, shipDate?, pieces?, shipper? }
// kind: confirmation | shipment | carrier | cancel

const STATUS_WORDS = [[/delivered/i, 'delivered'], [/out for delivery/i, 'out_for_delivery'], [/on (?:the|its) way|shipped|ready to go|with its carrier|scheduled for delivery/i, 'on_the_way']];
const statusOf = (...texts) => (STATUS_WORDS.find(([re]) => texts.some((t) => re.test(String(t || '')))) || [])[1] || null;
export const STATUS_RANK = { on_the_way: 1, out_for_delivery: 2, delivered: 3 };

// Is this line a shoe's name? An email's item block sits under the buyer's name and address
// ("SHIPPING TO: / Sam Example / 1 Example Rd , Lancaster, PA 17601"), and a block that is
// missing its name line would otherwise put one of those on the case. Never kept as a name:
// the two lines straight under a shipping / billing heading (`skip`, by index — the name and
// the street), a "City, ST 12345" line, and a line that is WHOLLY one of the emails' own
// labels. Whole labels only: "Track Runner" and "Total 90" are shoes.
const LABEL_LINE = /^(?:shipping to:?|ship to:?|shipping address|billing address|shipping information|billing information|shipping|purchase date:.*|order:.*|order\s*#.*|order number.*|order date.*|order summary|order details:?|delivery|in this package|you.ll get a tracking number.*|estimated (?:arrival|delivery).*|arrives by.*|check for updates|check order status|track (?:your )?(?:order|package|shipment).*|view order.*|manage (?:order|delivery)|payment(?: information| method)?|subtotal|total|tax|qty:?\s*\d*|quantity:?\s*\d*|size:?\s+\S.*|sku:.*|status:.*|package \d+ of \d+.*|united states|items in this shipment:?|other items in this order:?)$/i;
const CITY_LINE = /,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b|\b[A-Z]{2}\s+\d{5}-\d{4}\b/;
// A street, a unit or a phone number with NO heading above it and no city on it ("12 Main St",
// "Apt 4B", "+1 717 555 0100"). A line in the name's place that reads like one is not kept:
// privacy wins over the rare shoe whose shop name starts with a number and ends in "ST" — it
// keeps its size, quantity and price, with a blank name.
const STREET_LINE = /^\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,4}\s+(?:rd|road|st|street|ave|avenue|dr|drive|blvd|boulevard|ln|lane|ct|court|way|pkwy|parkway|hwy|highway|pl|place|ter|terrace|cir|circle|trl|trail)\b\.?(?:\s*,?\s*(?:#|apt|unit|suite|ste)\.?\s*[A-Za-z0-9-]+)?\s*,?$/i;
const UNIT_LINE = /^(?:#|apt|apartment|unit|suite|ste|po box|p\.o\. box)\.?\s*[A-Za-z0-9-]+$/i;
const PHONE_LINE = /^\+?[\d\s().-]{10,20}$/;
function shoeName(lines, i, skip) {
  const l = lines[i];
  if (!l || skip?.has(i) || LABEL_LINE.test(l) || CITY_LINE.test(l) || STREET_LINE.test(l) || UNIT_LINE.test(l) || PHONE_LINE.test(l) || /^-?\$/.test(l) || /@/.test(l)) return null;
  return cut(l, 200);
}
// The two lines under a shipping / billing heading: a person's name and street. (The city line
// and anything else address-shaped is caught by ADDRESS; a shoe can be the very next line.)
function addressLines(lines) {
  const skip = new Set();
  lines.forEach((l, i) => { if (/^(shipping to:?|shipping address|billing address|shipping information|billing information|ship to:?)$/i.test(l)) for (let k = 1; k <= 2; k += 1) skip.add(i + k); });
  return skip;
}

// Rows shaped  NAME / Size X / Qty N / $P   (Foot Locker, Champs, Kids Foot Locker).
function sizeQtyRows(lines, from = 0, to = lines.length) {
  const items = [];
  const skip = addressLines(lines);

  for (let i = from + 1; i < to - 1; i += 1) {
    const s = lines[i].match(/^Size\s+(.{1,12})$/i);
    const q = (lines[i + 1] || '').match(/^Qty\s+(\d{1,3})$/i);
    if (!s || !q) continue;
    const size = s[1].replace(/^0(\d)/, '$1').replace(/\.0$/, '');
    items.push({ name: shoeName(lines, i - 1, skip), size, qty: Number(q[1]), price: money(lines[i + 2]) });
    i += 1;
  }
  return items;
}

/** Foot Locker family: "Thank you for your order" (confirmation) and "Your order is ready to go" (shipment). */
export function readFootLocker({ subject = '', from = '', text = '' }) {
  const lines = linesOf(text);
  const head = lines.slice(0, 4).join('\n');
  const order = head.match(/^Order:\s*([A-Z0-9]{8,30})$/im);
  if (!order || !/purchase date/i.test(lines.slice(0, 6).join(' '))) return null;
  const end = lines.findIndex((l) => /^order summary$/i.test(l));
  const items = sizeQtyRows(lines, 0, end < 0 ? lines.length : end);
  const tracking = labelledTracking(lines);
  const shipped = tracking.length > 0 || /ready to go|in this package/i.test(`${subject}\n${head}\n${lines.slice(0, 14).join('\n')}`);
  return {
    reader: 'footlocker', kind: shipped ? 'shipment' : 'confirmation', orderIds: [order[1].toUpperCase()],
    tracking, status: shipped ? 'on_the_way' : null, items,
  };
}

/** "Order #N … Shipping Carrier / Tracking Number / Status: … / Package i of n / NAME / SKU: / QTY:" (Academy). */
export function readPackageStatus({ subject = '', text = '' }) {
  const lines = linesOf(text);
  const order = lines.map((l) => l.match(/^Order\s*#\s*([A-Z0-9-]{5,30})$/i)).find(Boolean);
  const pk = lines.map((l) => l.match(/^Package\s+(\d{1,2})\s+of\s+(\d{1,2})\b/i)).find(Boolean);
  if (!order || !pk || !lines.some((l) => /^SKU:\s*\S+/i.test(l))) return null;
  const items = [];
  const skip = addressLines(lines);
  lines.forEach((l, i) => {
    const sku = l.match(/^SKU:\s*([A-Z0-9-]{3,30})$/i);
    const q = (lines[i + 1] || '').match(/^QTY:\s*(\d{1,3})$/i);
    if (sku && q) items.push({ name: shoeName(lines, i - 1, skip), storeSku: sku[1], size: null, qty: Number(q[1]), price: money(lines[i + 2]) });
  });
  const st = lines.find((l) => /^Status:/i.test(l)) || '';
  return {
    reader: 'package-status', kind: 'shipment', orderIds: [order[1].toUpperCase()],
    tracking: labelledTracking(lines), status: statusOf(st, subject) || 'on_the_way', items,
    pkg: { i: Number(pk[1]), n: Number(pk[2]) },
  };
}

/** A Shopify shop's "(Package i of n)" email: items in THIS shipment, and the rest of the order. No tracking yet. */
export function readShopifyPackage({ subject = '', text = '' }) {
  const lines = linesOf(text);
  const a = lines.findIndex((l) => /^items in this shipment:?$/i.test(l));
  const order = lines.map((l) => l.match(/^Order(?:\s+number)?:?\s*#\s*([A-Z0-9-]{4,30})$/i)).find(Boolean);
  if (a < 0 || !order || !lines.some((l) => /^Quantity:\s*\d+/i.test(l))) return null;
  const b = lines.findIndex((l) => /^other items in this order:?$/i.test(l));
  const end = lines.findIndex((l, i) => i > a && /^(summary|customer information|order payment details)/i.test(l));
  const skip = addressLines(lines);
  const rows = (from, to) => {
    const out = [];
    for (let i = from + 1; i < to; i += 1) {
      const q = lines[i].match(/^Quantity:\s*(\d{1,3})$/i);
      if (!q) continue;
      // NAME / size / Quantity: n / $P — the size line is optional.
      const prev = lines[i - 1]; const hasSize = prev && prev.length <= 12 && i - 2 > from;
      out.push({ name: shoeName(lines, hasSize ? i - 2 : i - 1, skip), size: hasSize ? prev : null, qty: Number(q[1]), price: money(lines[i + 1]) });
    }
    return out;
  };
  const stop = end < 0 ? lines.length : end;
  const pk = subject.match(/\(Package\s+(\d{1,2})\s+of\s+(\d{1,2})\)/i);
  return {
    reader: 'shopify-package', kind: 'shipment', orderIds: [order[1].toUpperCase()],
    tracking: labelledTracking(lines), status: 'on_the_way',
    items: rows(a, b > a ? b : stop), otherItems: b > a ? rows(b, stop) : [],
    pkg: pk ? { i: Number(pk[1]), n: Number(pk[2]) } : null,
  };
}

/** A Shopify shop's "A shipment from order #… is on the way" (Shoe Palace): tracking + items in this shipment. */
export function readShopifyShipment({ subject = '', text = '' }) {
  const p = parseShopifyShipmentEmail({ subject, text });
  if (!p) return null;
  const order = linesOf(text).map((l) => l.match(/^Order\s*#?\s*([A-Z0-9-]{4,30})$/i)).find(Boolean);
  return {
    reader: 'shopify-shipment', kind: 'shipment', orderIds: order ? [order[1].toUpperCase()] : [],
    tracking: [{ number: alnum(p.tracking), carrier: carrierWord(p.carrier) || p.carrier || carrierOf(p.tracking) }],
    status: p.status, items: (p.items || []).map((i) => ({ name: cut(i.name, 200), size: i.size || null, qty: Number(i.qty) || 1, price: null })),
  };
}

/** Nike.com "We just received your order": Order #: C… and NAME / kind / Size: … / Qty: n / $P. */
export function readNikeOrder({ text = '' }) {
  const lines = linesOf(text);
  const order = lines.slice(0, 4).map((l) => l.match(/^Order\s*#:\s*([A-Z0-9]{6,20})$/i)).find(Boolean);
  if (!order) return null;
  const items = [];
  const skip = addressLines(lines);
  lines.forEach((l, i) => {
    const s = l.match(/^Size:\s*(.{1,24})$/i);
    const q = (lines[i + 1] || '').match(/^Qty:\s*(\d{1,3})$/i);
    if (!s || !q) return;
    // The line above the size is the kind ("Women's Shoes"); the shoe's name is above that.
    const kindLine = /shoes?|sandal|slide|boot|cleat/i.test(lines[i - 1] || '') && shoeName(lines, i - 2, skip);
    const name = kindLine ? cut(`${kindLine} — ${lines[i - 1]}`, 200) : shoeName(lines, i - 1, skip);
    items.push({ name, size: s[1].trim(), qty: Number(q[1]), price: money(lines[i + 2]) });
  });
  if (!items.length) return null;
  return { reader: 'nike-order', kind: 'confirmation', orderIds: [order[1].toUpperCase()], tracking: [], status: null, items };
}

/** A FedEx notice: tracking in the subject, a status, sometimes the shop's reference. NEVER items. */
export function readFedexNotice({ subject = '', text = '' }) {
  const m = subject.match(/^Your shipment (is on the way|is out for delivery today|is scheduled for delivery tomorrow|was delivered)\s+(\d{12,22})\s*$/i);
  if (!m) return null;
  const lines = linesOf(text);
  const after = (label) => { const i = lines.findIndex((l) => new RegExp(`^${label}$`, 'i').test(l)); return i >= 0 ? lines[i + 1] : null; };
  const ref = after('Reference');
  const shipper = (text.match(/Your shipment from\s+(.{2,60}?)\s+(?:is|was)\b/i) || [])[1];
  return {
    reader: 'fedex-notice', kind: 'carrier',
    // A reference is the shop's own number for the parcel: an order id when it looks like one.
    orderIds: ref && /^[A-Z0-9-]{6,30}$/i.test(ref) && !/^track/i.test(ref) ? [ref.toUpperCase()] : [],
    tracking: [{ number: m[2], carrier: 'FedEx' }], status: statusOf(m[1]), items: [],
    shipDate: cut(after('Ship date'), 40), pieces: Number(after('Number of pieces')) || null, weight: cut(after('Total shipment weight'), 20),
    shipper: cut(shipper, 60),
  };
}

const CANCEL_RE = /cancel|refund|no longer available|unable to (?:fulfil|complete|process)/i;
const READERS = [readFedexNotice, readFootLocker, readPackageStatus, readShopifyPackage, readShopifyShipment, readNikeOrder];

/**
 * Read one email. -> { reader, kind, … } — `kind: 'other'` when no reader knows it.
 * A subject that says cancelled / refunded wins over what a reader made of the body: that email
 * is for a person to read, and its items are NOT order lines.
 */
export function readEmail(e) {
  const em = { subject: String(e?.subject || ''), from: String(e?.from || ''), text: String(e?.text || '') };
  let r = null;
  for (const fn of READERS) { try { r = fn(em); } catch { r = null; } if (r) break; }
  if (CANCEL_RE.test(em.subject)) return { reader: r?.reader || null, kind: 'cancel', orderIds: r?.orderIds || [], tracking: [], status: null, items: [] };
  return r || { reader: null, kind: 'other', orderIds: [], tracking: [], status: statusOf(em.subject), items: [] };
}

// ---- Evidence --------------------------------------------------------------------------------
/** A stable name for one email, whether or not the mailbox gave it an id. */
export function emailKey(e) {
  if (e?.account != null && e?.folder && e?.uid != null) return `m${e.account}:${createHash('sha1').update(`${e.folder}|${e.uid}`).digest('hex').slice(0, 14)}`;
  return `h:${createHash('sha1').update([e?.mailbox, e?.date, e?.from, e?.subject, String(e?.text || '').slice(0, 2000)].join('|')).digest('hex').slice(0, 16)}`;
}

// "Foot Locker" = "footlocker" = "FOOTLOCKER.COM". Kids Foot Locker and Champs are Foot Locker's
// own shops and send the same emails, so they answer to each other.
const FAMILY = [['footlocker', 'kidsfootlocker', 'champssports', 'champs', 'footaction'], ['jdsports', 'finishline', 'jd']];
const mkey = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
export function fromMerchant(merchant, ...texts) {
  const m = mkey(merchant);
  if (!m) return true;
  const names = [m, ...(FAMILY.find((f) => f.includes(m)) || [])];
  const hay = texts.map(mkey).join(' ');
  return names.some((n) => n.length >= 3 && hay.includes(n));
}

/** An order number a person could mistake: digits only and short (DTLR's 5878139) sits inside phone and tracking numbers. */
export const weakNumber = (n) => /^\d+$/.test(String(n)) && String(n).length < 10;
// Is the number in the text as a WHOLE number? For an all-digit number a hyphen next to more
// digits is still the same number ("555-1234567890-9" is a phone number, not order 1234567890).
function wholeNumber(order, ...texts) {
  if (!mentionsOrder(order, ...texts)) return false;
  if (!/^\d+$/.test(order)) return true;
  const hay = texts.map((t) => String(t || '')).join('\n').toUpperCase();
  return new RegExp(`(?<![0-9]-)(?<![A-Z0-9])${order}(?![A-Z0-9])(?!-[0-9])`).test(hay);
}

/**
 * One email → one line of evidence. `via` says how it was found:
 *   { hop: 'order' }                     the mailbox search for the order number
 *   { hop: 'tracking', tracking, by }    the search for a tracking number that email `by` gave
 * No body is kept: subject / sender / date and the facts read.
 * A tracking-hop email is NOT settled here: whether it belongs to this order is decided once
 * the whole set is known (settleEvidence).
 */
export function evidenceOf(e, { orderNumber, merchant = null, via }) {
  const key = emailKey(e);
  const r = readEmail(e);
  const order = String(orderNumber).toUpperCase();
  const names = fromMerchant(merchant, e.from, e.subject, r.shipper, String(e.text || '').slice(0, 1500));
  const labelled = r.orderIds.includes(order);
  const mentioned = wholeNumber(order, e.subject, e.text);
  const hasTrack = via.hop === 'tracking' && (r.tracking.some((t) => trackKey(t.number) === trackKey(via.tracking)) || mentionsOrder(trackKey(via.tracking), e.subject, e.text));
  const why = [];
  let strong;
  if (via.hop === 'order') {
    if (labelled) why.push('carries this order number as its order / reference number');
    else if (mentioned) why.push(weakNumber(order) ? 'this short number is in the email, but not as its order number' : 'this order number is in the email');
    else why.push('the mailbox matched it, but the number is not in it as a whole number');
    strong = labelled || (mentioned && !weakNumber(order));
    // The merchant is a check on an email that merely CONTAINS the number. One that carries it
    // as its own order / reference number is this order's, whoever sent it (a FedEx notice).
    if (merchant && !names && !labelled) { why.push(`does not look like it is from ${merchant}`); strong = false; }
  } else {
    if (hasTrack) why.push(`carries tracking number ${via.tracking}, which an email of this order gave`);
    else why.push(`the mailbox matched tracking number ${via.tracking}, but it is not in the email`);
    strong = hasTrack;
  }
  if (r.kind === 'other' && !r.tracking.length) why.push('not a shape the reader knows — nothing was read from it');
  // Another order number printed on an email of this order (Foot Locker's "Order: 0307…" on the
  // parcel email, next to our "P75…"): shown as a second number for a person to confirm.
  const alt = r.orderIds.filter((id) => id !== order);
  return {
    key, mailbox: cut(e.provider || e.mailbox, 40), folder: cut(e.folder, 80),
    subject: cut(e.subject, 200), from: cut(e.from, 120), date: isoDate(e.date) || cut(e.date, 60),
    via, kind: r.kind, reader: r.reader, strong, why, labelled, merchantOk: names,
    facts: {
      orderIds: r.orderIds.slice(0, 4), alt: alt.slice(0, 3),
      tracking: r.tracking.slice(0, 20).map((t) => ({ number: trackKey(t.number), carrier: t.carrier || carrierOf(t.number) })),
      status: r.status || null, pkg: r.pkg || null,
      items: (r.items || []).slice(0, 200).map(cleanItem), otherItems: (r.otherItems || []).slice(0, 200).map(cleanItem),
      shipDate: r.shipDate || null, pieces: r.pieces || null, weight: r.weight || null, shipper: r.shipper || null,
    },
  };
}

// How long after (or shortly before) the order's own emails a carrier notice for one of its
// tracking numbers can still be about this order. Carriers reuse numbers, but not this soon.
export const NOTICE_WINDOW_DAYS = 45;

/**
 * The second look, once every email is in: does an email found by a TRACKING NUMBER belong to
 * this order? The tracking number alone is never enough — a number can be reused, and the
 * search can return another shop's email (designed with Codex, reviews of 2026-12-10):
 *   · it carries THIS order number as its own                       → used
 *   · a CARRIER notice with no order number: no contents, only a status → used when it was sent
 *     within NOTICE_WINDOW_DAYS of this order's own emails; else it waits for a tick
 *   · a SHOP's parcel email with another order number, or none (Foot Locker's "Order: 0307…"
 *     for our "P75…") → used only when its shoes FIT this order's confirmation: every shoe by
 *     name + size, and no more pairs of it than the order still has left once the parcels
 *     already accepted are taken off. Two orders of the same shoe therefore cannot both be
 *     poured into one case. No readable confirmation → never by itself.
 *   · anything else with another order number                        → waits for a tick
 * The tick is the person confirming it is the same order. Mutates and returns the list.
 */
export function settleEvidence(evidence, { merchant = null } = {}) {
  const strong0 = evidence.filter((ev) => ev.via.hop === 'order' && ev.strong);
  const conf = strong0.filter((ev) => ev.kind === 'confirmation' && ev.facts.items.length)
    .sort((a, b) => pairsOf(b.facts.items) - pairsOf(a.facts.items))[0];
  // Pairs of the order not yet spoken for by an accepted parcel, by shoe + size.
  const ikey = (it) => `${mkey(it.name)}|${mkey(it.size)}`;
  const left = new Map();
  for (const it of conf?.facts.items || []) if (it.name) left.set(ikey(it), (left.get(ikey(it)) || 0) + (Number(it.qty) || 0));
  const take = (items) => {
    const need = new Map();
    for (const it of items) { if (!it.name) return false; need.set(ikey(it), (need.get(ikey(it)) || 0) + (Number(it.qty) || 0)); }
    for (const [k, n] of need) if ((left.get(k) || 0) < n) return false;
    for (const [k, n] of need) left.set(k, left.get(k) - n);
    return true;
  };
  const dates = strong0.map((ev) => Date.parse(ev.date)).filter(Number.isFinite);
  const from = dates.length ? Math.min(...dates) - 2 * 86400000 : null;
  const until = dates.length ? Math.max(...dates) + NOTICE_WINDOW_DAYS * 86400000 : null;
  const inWindow = (ev) => { const t = Date.parse(ev.date); return from != null && Number.isFinite(t) && t >= from && t <= until; };
  // The same parcel emailed twice (a re-send) is ONE parcel: its pairs come off the order once.
  const accepted = new Map();   // tracking → the list it was accepted with
  const hop = evidence.filter((ev) => ev.via.hop === 'tracking' && ev.strong && !ev.labelled)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const ev of hop) {
    const f = ev.facts;
    const other = f.orderIds.length > 0;
    if (ev.kind === 'shipment' && f.items.length) {
      const tk = f.tracking.length === 1 ? f.tracking[0].number : null;
      // …a re-send carries the same shoes AND the same order number of its own.
      const lk = `${[...f.orderIds].sort().join(',')}#${listKey(addItems([], f.items))}`;
      const resend = tk && accepted.get(tk) === lk;
      if (merchant && !ev.merchantOk && !other) { ev.strong = false; ev.why.push(`does not look like it is from ${merchant}`); continue; }
      if (resend || (conf && take(f.items))) {
        if (tk) accepted.set(tk, lk);
        ev.why.push(`${other ? `its own order number is ${f.alt.join(', ')}; ` : 'it names no order number; '}its shoes fit what this order still has to ship`);
      } else {
        ev.strong = false;
        ev.why.push(`${other ? `its own order number is ${f.alt.join(', ')}` : 'it names no order number'}, and ${conf ? 'its shoes do not fit this order (another shoe, another size, or more pairs than the order has left)' : 'no order confirmation was read to check its shoes against'} — tick it only if it is this order's parcel`);
      }
      continue;
    }
    if (other) { ev.strong = false; ev.why.push(`it belongs to order number ${f.alt.join(', ')} — tick it only if that is the same order`); continue; }
    // No order number and no contents: a carrier's notice (or an email nothing was read from).
    if (!inWindow(ev)) { ev.strong = false; ev.why.push(`it names no order number and was not sent within ${NOTICE_WINDOW_DAYS} days of this order's emails — the tracking number may have been used again`); }
  }
  return evidence;
}
const cleanItem = (i) => ({
  name: cut(i.name, 200), size: cut(i.size, 24), qty: Math.min(Math.max(Number(i.qty) || 1, 1), 999), price: i.price ?? null,
  ...(i.styleCode ? { styleCode: cut(i.styleCode, 40) } : {}), ...(i.storeSku ? { storeSku: cut(i.storeSku, 40) } : {}),
});

/** Is this email part of the file? A person's tick wins; otherwise strong evidence only. */
export const isUsed = (ev, overrides = {}) => overrides?.[ev.key]?.on ?? ev.strong;

// ---- Assembly --------------------------------------------------------------------------------
const pairsOf = (items) => (items || []).reduce((n, i) => n + (Number(i.qty) || 0), 0);
const sameItem = (a, b) => mkey(a.name) === mkey(b.name) && mkey(a.size) === mkey(b.size);
const listKey = (items) => items.map((i) => `${mkey(i.name)}|${mkey(i.size)}|${i.qty}`).sort().join(';');
const sameList = (a, b) => listKey(a) === listKey(b);
function addItems(into, items) {
  for (const it of items || []) {
    const hit = into.find((x) => sameItem(x, it) && (x.price ?? null) === (it.price ?? null));
    if (hit) hit.qty += Number(it.qty) || 0; else into.push({ ...it });
  }
  return into;
}

/**
 * The used emails → the file. Pure: the same evidence and ticks always give the same file.
 * -> { order:{ lines, pairs, source }, parcels:[…], untracked:[…], cancels:[…], alternates:[…], counts }
 */
export function assembleFile(evidence, overrides = {}) {
  const used = (evidence || []).filter((ev) => isUsed(ev, overrides));
  // THE ORDER: the confirmation that lists the most pairs. A shop's "items in this shipment +
  // other items in this order" email also says the whole order, and is used when no
  // confirmation was read.
  const confs = used.filter((ev) => ev.kind === 'confirmation' && ev.facts.items.length);
  const wholes = used.filter((ev) => ev.kind === 'shipment' && ev.facts.otherItems.length)
    .map((ev) => ({ ev, items: addItems(addItems([], ev.facts.items), ev.facts.otherItems) }));
  const best = [...confs.map((ev) => ({ ev, items: addItems([], ev.facts.items) })), ...(confs.length ? [] : wholes)]
    .sort((a, b) => pairsOf(b.items) - pairsOf(a.items) || String(b.ev.date).localeCompare(String(a.ev.date)))[0] || null;

  // THE PARCELS: one per tracking number. Contents come from the shop's own shipment email
  // only; status is the furthest any email (shop or carrier) has said.
  const by = new Map();
  const untracked = [];
  for (const ev of used) {
    if (ev.kind !== 'shipment' && ev.kind !== 'carrier') continue;
    const f = ev.facts;
    if (!f.tracking.length) {
      if (ev.kind === 'shipment' && f.items.length) untracked.push({ pkg: f.pkg, items: addItems([], f.items), status: f.status, emailedAt: ev.date, sources: [ev.key] });
      continue;
    }
    for (const t of f.tracking) {
      const k = trackKey(t.number);
      if (!by.has(k)) by.set(k, { tracking: k, carrier: null, status: null, items: [], said: false, conflict: false, pkg: null, shipDate: null, pieces: null, weight: null, firstEmail: null, lastEmail: null, alt: [], sources: [] });
      const p = by.get(k);
      p.carrier = p.carrier || t.carrier || carrierOf(k);
      if ((STATUS_RANK[f.status] || 0) > (STATUS_RANK[p.status] || 0)) p.status = f.status;
      // One shipment email naming several tracking numbers cannot say which shoe is in which.
      // Two emails about one parcel (a re-send, a "delivered" copy): the fuller list is kept —
      // never the two added up — and a real disagreement is said.
      if (ev.kind === 'shipment' && f.items.length && f.tracking.length === 1) {
        const mine = addItems([], f.items);
        if (!p.said) { p.items = mine; p.said = true; }
        else if (!sameList(p.items, mine)) { p.conflict = true; if (pairsOf(mine) > pairsOf(p.items)) p.items = mine; }
      }
      p.pkg = p.pkg || f.pkg; p.shipDate = p.shipDate || f.shipDate; p.pieces = p.pieces || f.pieces; p.weight = p.weight || f.weight;
      for (const a of f.alt) if (!p.alt.includes(a)) p.alt.push(a);
      if (ev.date && (!p.firstEmail || ev.date < p.firstEmail)) p.firstEmail = ev.date;
      if (ev.date && (!p.lastEmail || ev.date > p.lastEmail)) p.lastEmail = ev.date;
      p.sources.push(ev.key);
    }
  }
  const parcels = [...by.values()].sort((a, b) => String(a.firstEmail).localeCompare(String(b.firstEmail)));
  const alternates = [...new Set(used.flatMap((ev) => ev.facts.alt))];
  const cancels = used.filter((ev) => ev.kind === 'cancel').map((ev) => ({ subject: ev.subject, date: ev.date, key: ev.key }));
  const shipped = pairsOf(parcels.flatMap((p) => p.items)) + pairsOf(untracked.flatMap((u) => u.items));
  return {
    order: best ? { lines: best.items, pairs: pairsOf(best.items), source: best.ev.key, sourceKind: best.ev.kind } : null,
    parcels, untracked, cancels, alternates,
    counts: {
      emails: (evidence || []).length, used: used.length, review: (evidence || []).length - used.length,
      ordered: best ? pairsOf(best.items) : null, parcels: parcels.length, parcelsWithContents: parcels.filter((p) => p.said).length,
      shippedPairs: shipped,
    },
  };
}

/** One line for the case's history. */
export function fileSummary(l) {
  const head = `Order emails searched: #${l.orderNumber}${l.merchant ? ` (${l.merchant})` : ''}`;
  const c = l.file?.counts;
  if (!c || !c.emails) return `${head} — nothing found${l.coverage?.errors?.length ? ` (${l.coverage.errors.join(' ')})` : ''}`;
  return `${head} — ${c.emails} email${c.emails === 1 ? '' : 's'} (${c.used} used, ${c.review} to review), ${c.ordered ?? '?'} pair${c.ordered === 1 ? '' : 's'} ordered, ${c.parcels} parcel${c.parcels === 1 ? '' : 's'}`;
}
