// eBay packing slips — eBay page → Orders → tick orders → "Download packing slips".
// docs/context/ebay-packing-slips.md
//
// One slip per order on a 4 x 6 in page (the same stock as the shipping label), built in the
// browser and saved — nothing opens a print dialog. The basis is the slip eBay itself generates
// (store, ship from / ship to, order #, item, money), plus what eBay's leaves out:
//   · the SIZE and the style code (SKU) of every shoe, large;
//   · the store's coupon (headline, code, QR) — with NO "valid until" date (owner, 2026-12-02).
//
// Thermal rules are the pick list's (src/lib/pickList.js — read its header): Helvetica-Bold
// only, pure black, nothing under 9 pt (thinnest stroke 9 x 0.118 = 1.06 pt = 3.0 dots at
// 203 dpi), rules 1.5 pt or thicker, 0.2 in margins. QR codes are drawn as black squares (vector),
// never as a scaled picture: a module is at least 1.3 pt = 3.7 dots.
//
// The buyer's address is NOT in our database. The server reads the ticked orders from eBay at
// the moment the slips are made (api/ebay/packing-slips.js) and hands them straight to the
// browser — so the address is the one eBay holds right now, and it is never stored here.
import { estDate } from './format.js';
import { orderFromApi } from './ebayOrders.js';
import { PICK, ascii, boldMeasure } from './pickList.js';

export const SLIP = { W: PICK.W, H: PICK.H, M: PICK.M, MIN: 9 };   // 4 x 6 in, 0.2 in margins; nothing printed under 9 pt
// The same slip at two densities. Every size in both is ≥ 9 pt (3.0 dots thinnest stroke); the
// coupon QR is ~53 modules for the coupon's long link, so 66 pt still gives 1.25 pt = 3.5 dots a module.
export const DENSITIES = [
  { name: 'roomy', MIN: 9, STORE: 14, BODY: 10, ADDR: 11, ORDER: 12, KEY: 13, TOTAL: 12, HEADLINE: 17, CODE: 14, RULE: 2, THIN: 1.5, GAP: 3, STORE_QR: 38, COUPON_QR: 80, TITLE_LINES: 3 },
  { name: 'tight', MIN: 9, STORE: 12, BODY: 9, ADDR: 10, ORDER: 11, KEY: 12, TOTAL: 11, HEADLINE: 14, CODE: 12, RULE: 1.5, THIN: 1.5, GAP: 2, STORE_QR: 36, COUPON_QR: 66, TITLE_LINES: 2 },
];
const TO_MAX = 14;            // ship-to lines that fit beside ship-from (a real address is 4-7)
const FROM_BESIDE_MAX = 9;    // ship-from lines that still fit beside it
export const MAX_SLIPS = 100;                                    // orders per PDF (the server refuses more)
export const SLIP_W = SLIP.W - 2 * SLIP.M;                       // 259.2
export const SLIP_TOP = SLIP.M;
export const SLIP_BOTTOM = SLIP.H - SLIP.M;

// What the slip prints that is ours, not the order's. Saved in app_settings 'ebay_packing_slip'
// (edited from the Orders tab); these are the values on the slip the team used by hand until now.
export const SLIP_DEFAULTS = {
  storeName: 'Stickballman12',
  storeUrl: 'https://www.ebay.com/str/stickballman12',
  shipFrom: 'Alex\n1828 Shumaker Rd\nManheim, PA, 17545-8228\nUnited States',
  coupon: {
    on: true,
    headline: 'Extra $10 off',
    code: 'STICKBALLMAN10',
    // What the QR on the hand-made slip holds (read off it with a QR reader, 2026-12-03).
    qrUrl: 'https://www.ebay.com/usr/stickballman12?_soffType=CodedCouponOffer&_soffid=9zFfqph09vsJyHECgDdmEQ%253D%253D&_tab=sales&_trksid=p3311651.m70110.l73461',
    link: 'https://ebay.us/7FfXI0',
    note: 'Valid for Stickballman12, only on eBay.',
  },
};
const str = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
const httpUrl = (v, max = 600) => { const s = String(v ?? '').trim(); return s.length <= max && /^https?:\/\/\S+$/i.test(s) && realUrl(s) ? s : ''; };
// What fits the page. A value over its limit is REFUSED when saved (slipSettingsProblems), never
// shortened on the slip: a coupon code or a link printed with "..." is one a buyer cannot use.
//   · the QR link: 240 characters keeps the code at 61 modules or fewer, so a module is still
//     3 whole dots in the tight layout (66 pt = 186 dots);
//   · the store link: 60 characters keeps the small store QR at 33 modules (3 dots each);
//   · ship-from: 6 lines of 40 — it wraps in a narrow column beside the buyer's address.
export const SLIP_LIMITS = { storeName: 40, storeUrl: 60, shipFromLines: 6, shipFromLine: 40, headline: 40, code: 30, qrUrl: 240, link: 60, note: 80 };
// A link a phone can open: it parses, and its host is a real-looking name (ebay.us:7FfXI0 does not parse).
const realUrl = (t) => { try { const u = new URL(t); return /^https?:$/.test(u.protocol) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname); } catch { return false; } };
const fromLines = (v) => String(v ?? '').replace(/\r/g, '').split('\n').map((x) => x.trim()).filter(Boolean);
// Whatever was saved (or posted) → a full, safe settings object. Unknown keys are dropped.
export function slipSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const c = r.coupon && typeof r.coupon === 'object' ? r.coupon : {};
  const d = SLIP_DEFAULTS; const M = SLIP_LIMITS;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const from = fromLines(has(r, 'shipFrom') ? r.shipFrom : d.shipFrom).slice(0, M.shipFromLines).map((x) => x.slice(0, M.shipFromLine)).join('\n');
  return {
    storeName: str(has(r, 'storeName') ? r.storeName : d.storeName, M.storeName) || d.storeName,
    storeUrl: httpUrl(has(r, 'storeUrl') ? r.storeUrl : d.storeUrl, M.storeUrl) || d.storeUrl,
    shipFrom: from || d.shipFrom,
    coupon: {
      on: has(c, 'on') ? !!c.on : d.coupon.on,
      headline: str(has(c, 'headline') ? c.headline : d.coupon.headline, M.headline),
      code: str(has(c, 'code') ? c.code : d.coupon.code, M.code),
      qrUrl: has(c, 'qrUrl') ? httpUrl(c.qrUrl, M.qrUrl) : d.coupon.qrUrl,
      link: has(c, 'link') ? httpUrl(c.link, M.link) : d.coupon.link,
      note: str(has(c, 'note') ? c.note : d.coupon.note, M.note),
    },
  };
}
// Why a posted settings object can't be saved as it is — in words for the person at the form.
// [] = fine. (slipSettings() would quietly cut or blank these; saving must say so instead.)
export function slipSettingsProblems(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  if (!r) return ['Settings are missing.'];
  // A save carries the WHOLE form: a coupon switch that is really true or false, and a ship-from.
  // Anything less would be filled in from the defaults — and "on": "false" would switch it ON.
  if (!r.coupon || typeof r.coupon !== 'object' || Array.isArray(r.coupon) || typeof r.coupon.on !== 'boolean' || typeof r.shipFrom !== 'string'
    || ['headline', 'code', 'qrUrl', 'link', 'note'].some((k) => typeof r.coupon[k] !== 'string')) return ['Settings are incomplete — open the form again and save it from there.'];
  const c = r.coupon;
  const M = SLIP_LIMITS; const out = [];
  const len = (v) => String(v ?? '').trim().length;
  const long = (v, max, label) => { if (len(v) > max) out.push(`${label} is ${len(v)} characters — at most ${max} fit on the slip.`); };
  const link = (v, max, label) => {
    const t = String(v ?? '').trim();
    if (!t) return;
    if (!/^https?:\/\/\S+$/i.test(t)) out.push(`${label} must start with http:// or https:// and have no spaces.`);
    // Plain characters only: an accent would be printed as a different address, and in a QR code
    // every such character takes several bytes — the size limit below counts on one each.
    else if (!/^[\x21-\x7e]+$/.test(t)) out.push(`${label} can only have plain letters, numbers and symbols (no accents, no emoji).`);
    else if (!realUrl(t)) out.push(`${label} isn’t a web address that opens — check it for a typo.`);
    else long(t, max, label);
  };
  long(r.storeName, M.storeName, 'The store name'); link(r.storeUrl, M.storeUrl, 'The store link');
  if (r.shipFrom !== undefined) {
    const lines = fromLines(r.shipFrom);
    if (!lines.length) out.push('Ship from is needed.');
    if (lines.length > M.shipFromLines) out.push(`Ship from has ${lines.length} lines — at most ${M.shipFromLines} fit on the slip.`);
    const wide = lines.find((x) => x.length > M.shipFromLine);
    if (wide) out.push(`A ship-from line is ${wide.length} characters — at most ${M.shipFromLine} each.`);
  }
  long(c.headline, M.headline, 'The headline'); long(c.code, M.code, 'The coupon code'); long(c.note, M.note, 'The small print');
  if (/\s/.test(String(c.code ?? '').trim())) out.push('The coupon code can’t have a space in it.');
  link(c.qrUrl, M.qrUrl, 'The QR code link'); link(c.link, M.link, 'The coupon link');
  if (c.on && ![c.code, c.qrUrl, c.link].some((v) => String(v ?? '').trim())) out.push('The coupon is switched on but has no code, QR link or short link — add one, or choose No.');
  // Ours must print EXACTLY as typed: "Save €10" would come out "Save 10", a code with an emoji
  // would be a different code. (A buyer's name is different — there an accent folds to its letter.)
  for (const [v, label] of [[r.storeName, 'The store name'], [r.shipFrom, 'Ship from'], [c.headline, 'The headline'], [c.code, 'The coupon code'], [c.note, 'The small print']]) {
    if (v !== undefined && !printsExactly(v)) out.push(`${label} has characters the label printer can’t print exactly as typed — use plain letters, numbers and symbols.`);
  }
  return out;
}
// A coupon is printed only when it is on and there is a way to use it: a code, a QR or a link.
// (Saving refuses "on" with none of the three, so on = printed.)
export const couponShown = (s) => !!(s?.coupon?.on && (s.coupon.code || s.coupon.qrUrl || s.coupon.link));

/* ------------------------------ eBay order → slip ------------------------------ */

const cents = (m) => Math.round(Number(m?.value || 0) * 100);
// "123½ Main St" / size "10½": the font has no ½, and folding it the generic way leaves "1231 2".
// Written out before anything else touches it: "123 1/2 Main St", "10 1/2".
const FRACTIONS = { '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
export const plainFractions = (v) => String(v ?? '').replace(/(\d)\s*([¼½¾⅓⅔⅛⅜⅝⅞])/g, (_, d, fr) => `${d} ${FRACTIONS[fr]}`).replace(/[¼½¾⅓⅔⅛⅜⅝⅞]/g, (fr) => FRACTIONS[fr]).replace(/\u2044/g, '/');
// Can the label font print this whole? ascii() folds accents (José → Jose) but DROPS what
// Helvetica cannot draw at all (Japanese, Cyrillic…) — a name that comes out shorter in letters
// and digits than it went in has lost something.
const lettersIn = (v) => (String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]/gu) || []).length;
export const printable = (v) => lettersIn(ascii(v)) === lettersIn(v);
// Stricter, for our own words: every line comes out of ascii() exactly as it went in.
export const printsExactly = (v) => String(v ?? '').replace(/\r/g, '').split('\n').every((ln) => ascii(ln) === ln.replace(/\s+/g, ' ').trim());
// Was this object written by a save of ours? (Every save stores the whole cleaned object.) A stored
// value that isn't — hand-edited, half-written — must never be read as "use the defaults".
export function slipSettingsSaved(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const c = raw.coupon;
  if (!c || typeof c !== 'object' || Array.isArray(c) || typeof c.on !== 'boolean') return false;
  if (typeof raw.shipFrom !== 'string' || !raw.shipFrom.trim() || typeof raw.storeName !== 'string' || typeof raw.storeUrl !== 'string') return false;
  if (['headline', 'code', 'qrUrl', 'link', 'note'].some((k) => typeof c[k] !== 'string')) return false;
  return slipSettingsProblems(raw).length === 0;
}
const COUNTRIES = { US: 'United States', CA: 'Canada', GB: 'United Kingdom', AU: 'Australia', MX: 'Mexico', DE: 'Germany', FR: 'France', JP: 'Japan', PR: 'Puerto Rico' };
const sentence = (code) => { const s = String(code || '').replace(/_/g, ' ').toLowerCase().trim(); return s ? s[0].toUpperCase() + s.slice(1) : ''; };
// eBay's tax records hold real taxes AND fees a state makes the buyer pay (Colorado's retail
// delivery fee, recycling fees). eBay's own slip prints them on separate rows; so do we.
const isFee = (type) => /FEE|CHARGE/i.test(String(type || ''));
const feeLabel = (type) => (String(type) === 'ADDITIONAL_FEE' ? 'Retail delivery fees' : sentence(type));

// What the slip prints as the SKU has to BE a style code — from any source. These say so.
//   · a shoe size ("10.5W", "9", "6Y", "US 10") is never a code;
//   · a year stuck on the end is not part of it ("CI1694-001 2024" → CI1694-001);
//   · every chunk (split on space - . /) holds a digit — a width ("2E WIDE"), a size note
//     ("SIZE 10") or a word never does — it is 5+ characters, and it is not a bare year.
const SHOE_SIZE = /^(us|uk|eu|men'?s|women'?s|m|w)?\s*\d{1,2}(\.\d{1,2})?(\s?1\/2)?\s?(w|m|y|c|k|gs|ps|td)?(\s*(us|uk|eu))?$/i;
// Is this text a shoe size? Used for Shopify's stand-in ONLY (eBay's own variation is printed as
// it is). Shopify's copy of a product with no size option says "Default Title", a colour-only
// variant "Black (001)", a width-only one "2E Wide" or just "M" — none of them is, and a bare
// letter can't be told from a width, so it is not trusted: the person is asked instead.
export const sizeLike = (v) => { const t = String(v ?? '').trim(); return !!t && !/^\d?e+$/i.test(t) && SHOE_SIZE.test(t); };
// A size written as a pair or a fraction: "10M/11.5W", "M9/W10.5", "42 2/3".
const sizeNote = (c) => /^\d{1,2}\s\d\/\d$/.test(c) || (c.includes('/') && c.split('/').every((x) => SHOE_SIZE.test(x.trim())));
// '' unless `v` is a style code; the code itself otherwise (capitals, as on the box).
export function styleCode(v) {
  const c = String(v ?? '').trim().replace(/\s+(19|20)\d\d$/, '').trim();
  if (c.length < 5 || !/^[A-Za-z0-9]+([ ./-][A-Za-z0-9]+)*$/.test(c)) return '';
  if (SHOE_SIZE.test(c) || sizeNote(c) || /^(19|20)\d\d$/.test(c)) return '';
  // …or a long first chunk with a digit followed by a 2-3 capital colour tag ("1L80191301 BLK").
  const parts = c.split(/[ ./-]/);
  const tagged = parts[0].length >= 6 && /\d/.test(parts[0]) && parts.slice(1).every((x) => /\d/.test(x) || /^[A-Z]{2,3}$/.test(x));
  if (!parts.every((part) => /\d/.test(part)) && !tagged) return '';
  return c.toUpperCase();
}
// The style code written in a listing title — "(HQ4614-700)", "(M990GL6) (2E Wide)", "… - DD1391-100".
// Stricter than styleFromTitle(). A "- CODE" tail counts only with spaces round the dash
// ("Gel-1130" is a model name). '' = the title has none (the listing's own SKU is next).
export function titleStyle(title) {
  const t = String(title || '');
  const found = [...t.matchAll(/\(([^()]+)\)/g)].map((m) => m[1].trim()).reverse();
  const tail = t.trim().match(/\s[-–]\s+([A-Za-z0-9][A-Za-z0-9\- ]{3,})$/);
  if (tail) found.push(tail[1].trim());
  // …and a code written bare in the title ("… Men 9.5 DD1391-100"): only the unmistakable shape,
  // 5+ letters/digits with a digit, a dash, three digits ("Gel-1130" has four and is a model name).
  for (const m of [...t.matchAll(/(?:^|[\s,])([A-Za-z0-9]{5,}-\d{3})(?=$|[\s,.)])/g)].reverse()) if (/\d/.test(m[1].split('-')[0])) found.push(m[1]);
  return found.map(styleCode).find(Boolean) || '';
}

// "Jordan Tatum 4 Bruce Lee (HQ4614-700)" → "Jordan Tatum 4 Bruce Lee": the style code is printed
// on its own line, large.
export function slipTitle(title, style) {
  const t = String(title || '').trim();
  const s = String(style || '').trim();
  if (!s) return t;
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // …wherever its bracket is: "990v6 (M990GL6) (2E Wide)" keeps the width, loses the code.
  return t.replace(new RegExp(`\\s*\\(\\s*${esc}(\\s+(19|20)\\d\\d)?\\s*\\)`, 'i'), (m, yr) => (yr ? ` (${yr.trim()})` : '')).replace(/\s+/g, ' ').trim() || t;
}

// One order as the Fulfillment API returns it (GET /sell/fulfillment/v1/order?orderIds=…&
// fieldGroups=TAX_BREAKDOWN) → what a slip prints. `copy` = Map(sku → { style, size }) from
// Shopify's copy, the same source the pick list uses for the code the warehouse picks by.
export function slipFromApi(o, copy = new Map(), { copyFailed = false } = {}) {
  const base = orderFromApi(o);
  const step = ((o.fulfillmentStartInstructions || []).find((f) => f?.shippingStep?.shipTo) || {}).shippingStep || {};
  const to = step.shipTo || {};
  const a = to.contactAddress || {};
  // Each of eBay's fields is kept whole (bounded per FIELD — the joined city line is never cut,
  // or a long city would lose its state and ZIP).
  const f = (x) => str(plainFractions(x), 200);
  const cityLine = [f(a.city), [f(a.stateOrProvince), f(a.postalCode)].filter(Boolean).join(', ')].filter(Boolean).join(', ');
  // A business address can carry a person AND a company: both are printed (once each).
  const person = f(to.fullName); const company = f(to.companyName);
  const shipTo = {
    name: person || company,
    lines: [person && company && company.toLowerCase() !== person.toLowerCase() ? company : '', f(a.addressLine1), f(a.addressLine2), cityLine, COUNTRIES[a.countryCode] || f(a.countryCode), f(step.shipToReferenceId)].filter(Boolean),
    phone: str(to.primaryPhone?.phoneNumber, 40),
  };
  let tax = 0; let ebayShipping = 0;
  const fees = new Map();
  for (const li of o.lineItems || []) {
    for (const t of li.ebayCollectAndRemitTaxes || []) {
      const c = cents(t.amount);
      if (isFee(t.taxType)) fees.set(feeLabel(t.taxType), (fees.get(feeLabel(t.taxType)) || 0) + c);
      else tax += c;
    }
    ebayShipping += cents(li.ebayCollectedCharges?.ebayShipping);
  }
  const lines = base.lines.map((l) => {
    const c = copy.get(String(l.sku)) || {};
    // Owner, 2026-12-03: the code written in the eBay title first (it is what the buyer ordered —
    // Shopify's copy can hold a shortened code, or the other of two); if the title has none,
    // Shopify's style code; then the listing's own SKU.
    const fromTitle = titleStyle(l.title); const fromShopify = styleCode(c.style);
    const style = String(fromTitle || fromShopify || l.sku || c.style || '').trim();
    return {
      // `sku_unsure`: Shopify's listing could not be read just now and the title has no code, so
      // what is printed is only the listing's own number — a person confirms or types the real one.
      title: slipTitle(l.title, style), sku: style, sku_unsure: !!(copyFailed && !fromTitle && style), size: plainFractions(l.size).trim() || (sizeLike(plainFractions(c.size)) ? plainFractions(c.size).trim() : ''), qty: Math.max(1, l.qty || 1),
      unit_cents: Math.round(l.subtotal_cents / Math.max(1, l.qty || 1)), total_cents: l.subtotal_cents,
    };
  });
  // The rows eBay's slip prints, in its order, each charge ONCE:
  //   · eBay-collected shipping can also be inside pricingSummary.deliveryCost — then it is that
  //     row, not a second one;
  //   · a shipping discount (pricingSummary.deliveryDiscount) is its own row;
  //   · a fee eBay reports per line AND in pricingSummary.fee is printed from the lines; only
  //     what the summary holds beyond them is "Other fees".
  const ps = o.pricingSummary || {};
  const delivery = base.shipping_cents;
  const lineFees = [...fees.values()].reduce((n, c) => n + c, 0);
  const rows = [['Subtotal', base.subtotal_cents]];
  if (base.discount_cents) rows.push(['Discount', -base.discount_cents]);
  if (ebayShipping && delivery >= ebayShipping) {
    rows.push(['eBay shipping (eBay collected)', ebayShipping]);
    if (delivery > ebayShipping) rows.push(['Shipping', delivery - ebayShipping]);
  } else {
    if (delivery) rows.push(['Shipping', delivery]);
    if (ebayShipping) rows.push(['eBay shipping (eBay collected)', ebayShipping]);
  }
  const shipOff = Math.abs(cents(ps.deliveryDiscount));
  if (shipOff) rows.push(['Shipping discount', -shipOff]);
  // pricingSummary.tax is the order's whole tax; what eBay collected is in it and is printed on
  // its own row from the lines — only tax beyond that (the seller's own) is a second row.
  const sellerTax = Math.max(0, cents(ps.tax) - tax);
  if (sellerTax) rows.push(['Sales tax', sellerTax]);
  if (tax) rows.push(['Sales tax (eBay collected)', tax]);
  for (const [label, c] of fees) if (c) rows.push([label, c]);
  const otherFees = Math.max(0, cents(ps.fee) - lineFees);
  if (otherFees) rows.push(['Other fees', otherFees]);
  if (cents(ps.adjustment)) rows.push(['Adjustment', cents(ps.adjustment)]);
  const total = rows.reduce((n, r) => n + r[1], 0);
  // eBay's own total for the order. Whether it counts what eBay collected for itself (tax, fees,
  // its shipping) differs by order, so ours agrees when it matches with or without those — and
  // any other difference is reported, never printed quietly.
  const ebayTotal = cents(ps.total);
  const collectedCents = tax + lineFees;
  const agrees = [total, total - collectedCents, total - ebayShipping, total - collectedCents - ebayShipping].includes(ebayTotal);
  const problems = [];
  let addressOk = true;
  if (!shipTo.name || !f(a.addressLine1)) { addressOk = false; problems.push('eBay sent no full name and street — check the address on eBay'); }
  else if (![shipTo.name, ...shipTo.lines].every(printable)) { addressOk = false; problems.push('the address has characters the label font can’t print — check it on eBay'); }
  const other = [...problems];
  if (ps.total && !agrees) other.push(`our rows add up to ${slipMoney(total, base.currency || 'USD')}, eBay’s order total is ${slipMoney(ebayTotal, base.currency || 'USD')} — check before it goes in the box`);
  return {
    order_id: base.order_id, created_at: base.created_at, buyer: base.buyer, cancelled: base.cancel_state === 'CANCELED',
    ship_to: shipTo, address_ok: addressOk, lines, rows, total_cents: total, ebay_total_cents: ps.total ? ebayTotal : null,
    currency: base.currency || 'USD', collected: !!(tax || lineFees), has_fees: lineFees > 0,
    other_problems: other, problems: [...other.slice(0, problems.length), ...slipLineProblems(lines), ...other.slice(problems.length)],
  };
}

// The size is the reason this slip exists, the SKU is the other half: eBay sends a size only for
// a listing with variations, and a listing can have no style code anywhere. A shoe missing either
// is named — and the Orders tab asks the person to type it before the PDF is made (slipGaps).
export function slipLineProblems(lines) {
  const out = [];
  for (const l of lines || []) {
    const shoe = `“${String(l.title || '').slice(0, 40)}”`;
    if (!l.size && !l.sku) out.push(`no size and no SKU for ${shoe} — write them on the slip`);
    else if (!l.size) out.push(`no size for ${shoe} (SKU ${l.sku}) — write it on the slip`);
    else if (!l.sku) out.push(`no SKU for ${shoe} (size ${l.size}) — write it on the slip`);
    else if (l.sku_unsure) out.push(`Shopify’s listing couldn’t be read, so the SKU for ${shoe} is the listing’s own number (${l.sku}) — check it`);
  }
  return out;
}
// Every shoe a person should look at before the slips are made: [{ order_id, line, title, sku, size, need: { sku, size } }].
export function slipGaps(slips) {
  const out = [];
  for (const s of slips || []) (s.lines || []).forEach((l, line) => {
    const need = { sku: !l.sku || !!l.sku_unsure, size: !l.size };
    if (need.sku || need.size) out.push({ order_id: s.order_id, line, title: l.title, sku: l.sku || '', size: l.size || '', need });
  });
  return out;
}
// What the person typed → the slips. `edits` = { '<order id>:<line>:sku' | '…:size': text }. A typed
// value replaces the printed one (and settles an unsure SKU); a box left blank changes nothing, so
// that shoe keeps its "-" and its warning. Only the fields that were asked for can be set.
// A pasted code often carries a look-alike dash (non-breaking hyphen, en dash) or a hard space,
// which the printer's font would turn into a blank: made plain first.
export const typedValue = (v) => plainFractions(String(v ?? '')).replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-').replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
// Which typed values can't be printed exactly as typed (after that tidy-up) → their keys.
export const unprintableEdits = (edits = {}) => Object.keys(edits).filter((k) => !printsExactly(typedValue(edits[k])));
export function applySlipEdits(slips, edits = {}) {
  const has = (k) => Object.prototype.hasOwnProperty.call(edits, k);
  return (slips || []).map((s) => {
    const lines = (s.lines || []).map((l, i) => {
      const kSku = `${s.order_id}:${i}:sku`; const kSize = `${s.order_id}:${i}:size`;
      const sku = typedValue(edits[kSku]); const size = typedValue(edits[kSize]);
      const next = { ...l };
      if (l.sku_unsure && has(kSku)) {
        // The box came pre-filled with the listing's own number. Left as it is → still unsure,
        // still flagged. Emptied → the slip prints "-" (the person is saying "not this"). Changed → settled.
        if (!sku) { next.sku = ''; next.sku_unsure = false; }
        else if (sku !== l.sku) { next.sku = sku; next.sku_unsure = false; }
      } else if (sku && !l.sku) next.sku = sku;
      if (size && !l.size) next.size = size;
      return next;
    });
    const other = s.other_problems || [];
    return { ...s, lines, problems: [...other, ...slipLineProblems(lines)] };
  });
}

/* ----------------------------------- layout ----------------------------------- */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// An instant → "Nov 30, 2026", the EST day (never the viewer's).
export const slipDay = (iso) => { const [y, m, d] = estDate(iso).split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
export const slipMoney = (c, cur = 'USD') => `${c < 0 ? '-' : ''}${cur === 'USD' ? '$' : `${cur} `}${(Math.abs(c) / 100).toFixed(2)}`;
export const packingSlipFileName = (now = new Date()) => `packing-slips-ebay-${estDate(now)}.pdf`;
// The link as printed: without the scheme, otherwise character for character (a trailing "/" can matter).
const noScheme = (u) => String(u || '').replace(/^https?:\/\//i, '');

// Greedy word wrap at `maxW`; a single word wider than the line is cut by characters. At most
// `maxLines` lines — the last one ends in "..." when text was left over.
export function wrapText(text, size, maxW, widthOf, maxLines = 99) {
  const words = ascii(text).split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  const push = (s) => { lines.push(s); cur = ''; };
  for (let w of words) {
    while (widthOf(w, size) > maxW) {              // one very long word
      if (cur) push(cur);
      let n = w.length;
      while (n > 1 && widthOf(w.slice(0, n), size) > maxW) n--;
      push(w.slice(0, n)); w = w.slice(n);
    }
    if (!w) continue;
    const next = cur ? `${cur} ${w}` : w;
    if (widthOf(next, size) <= maxW) cur = next; else { push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last && widthOf(`${last}...`, size) > maxW) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}...`;
  return kept;
}
// The largest size ≤ `size` (never under `min`) at which `text` fits `maxW` on one line.
const fitSize = (text, size, min, maxW, widthOf) => { let s = size; while (s > min && widthOf(text, s) > maxW) s -= 0.5; return s; };
const lead = (size) => Math.round(size * 1.22 * 100) / 100;
// Baseline of a line whose top is `top` (cap 0.718 + descender 0.207 em centred in the line).
const base = (top, size) => top + (lead(size) - 0.925 * size) / 2 + 0.718 * size;

// How tall the coupon block is, and its drawing ops with the block's top at y = 0.
function couponBlock(s, widthOf, D) {
  const c = s.coupon;
  const ops = [];
  const hasQr = !!c.qrUrl;
  const qr = hasQr ? D.COUPON_QR : 0;
  const leftW = SLIP_W - (hasQr ? qr + 12 : 0);
  let y = 0;
  ops.push({ t: 'rule', x1: SLIP.M, x2: SLIP.W - SLIP.M, y: D.THIN / 2, w: D.THIN, dash: [5, 3], kind: 'coupon-rule' });
  y += D.THIN + 9;                    // a QR needs 4 modules of white round it (6 pt at 80 pt); the rule stays clear
  const top = y;
  // Wraps for as long as it needs — a code or a link cut with "..." is one nobody can type.
  const line = (text, size, kind) => {
    for (const ln of wrapText(text, size, leftW, widthOf)) { ops.push({ t: 'text', text: ln, x: SLIP.M, y: base(y, size), size, kind }); y += lead(size); }
  };
  if (c.headline) { const hs = fitSize(ascii(c.headline), D.HEADLINE, D.ORDER, leftW, widthOf); line(c.headline, hs, 'coupon-headline'); y += 2; }
  if (c.code) {
    line('Coupon code:', D.MIN, 'coupon-label');
    line(c.code, fitSize(ascii(c.code), D.CODE, D.BODY, leftW, widthOf), 'coupon-code');
    y += 2;
  }
  if (c.link) line(noScheme(c.link), D.MIN, 'coupon-link');
  if (c.note) line(c.note, D.MIN, 'coupon-note');
  if (hasQr) {
    const x = SLIP.W - SLIP.M - qr;
    ops.push({ t: 'qr', value: c.qrUrl, x, y: top, size: qr, kind: 'coupon-qr' });
    y = Math.max(y, top + qr);
  }
  return { height: y, ops };
}

// One order → its page(s) of drawing ops. Pure: `widthOf(text, size)` measures Helvetica-Bold.
// The coupon sits at the foot of the order's LAST page; if the order's own content would run into
// it, the slip is laid out again tighter; if that still runs over, the coupon gets its own page.
export function layoutSlip(slip, settings, { widthOf }) {
  const s = slipSettings(settings);
  // Roomy first; the tighter sizes only when that would push the coupon (or an item) off the
  // order's first page. If even the tightest runs over, the roomy one is used and it continues.
  let first = null;
  for (const D of DENSITIES) {
    const pages = layoutAt(slip, s, widthOf, D);
    if (pages.length === 1) return pages;
    first = first || pages;
  }
  return first;
}
function layoutAt(slip, s, widthOf, D) {
  const pages = [];
  let page = null; let y = 0;
  const L = SLIP.M; const R = SLIP.W - SLIP.M;
  const text = (t, x, top, size, kind, align = 'left') => page.ops.push({ t: 'text', text: ascii(t), x, y: base(top, size), size, align, kind });
  const rule = (w = D.RULE, gapBefore = D.GAP, gapAfter = D.GAP + 1) => { y += gapBefore; page.ops.push({ t: 'rule', x1: L, x2: R, y: y + w / 2, w, kind: 'rule' }); y += w + gapAfter; };
  const open = (continued) => {
    page = { ops: [], order_id: slip.order_id, density: D.name }; pages.push(page); y = SLIP_TOP;
    if (continued) { text(`Order: ${slip.order_id} (continued)`, L, y, D.BODY, 'continued'); y += lead(D.BODY); rule(); }
  };
  const need = (h) => { if (y + h > SLIP_BOTTOM) open(true); };

  open(false);
  // ── store ──────────────────────────────────────────────────────────────────
  const qrX = R - D.STORE_QR;
  const headW = SLIP_W - D.STORE_QR - 8;
  let hy = y;
  const nameSize = fitSize(ascii(s.storeName), D.STORE, D.BODY, headW, widthOf);
  for (const ln of wrapText(s.storeName, nameSize, headW, widthOf)) { text(ln, L, hy, nameSize, 'store'); hy += lead(nameSize); }
  const url = noScheme(s.storeUrl);
  for (const ln of wrapText(url, D.MIN, headW, widthOf)) { text(ln, L, hy, D.MIN, 'store-url'); hy += lead(D.MIN); }
  text('PACKING SLIP', L, hy, D.MIN, 'doc-title'); hy += lead(D.MIN);
  page.ops.push({ t: 'qr', value: s.storeUrl, x: qrX, y, size: D.STORE_QR, kind: 'store-qr' });
  y = Math.max(hy, y + D.STORE_QR);
  rule();

  // ── ship to (large, left) · ship from (small, right) ───────────────────────────
  const toW = 164; const fromX = L + toW + 8; const fromW = R - fromX;
  let ty = y; let fy = y;
  text('SHIP TO', L, ty, D.MIN, 'label'); ty += lead(D.MIN) + 1;
  const to = slip.ship_to || {};
  const toLines = [to.name, ...(to.lines || []), to.phone].filter(Boolean);
  if (!toLines.length) toLines.push('No address from eBay');
  // An address is never cut: it wraps for as many lines as it needs; a long one drops to the
  // smallest size, and a freak one is stacked and continues on the next sheet (below).
  const wrapTo = (size) => toLines.map((ln, i) => wrapText(ln, size, toW, widthOf).map((w) => ({ w, name: i === 0 })));
  let addrSize = D.ADDR;
  let wrapped = wrapTo(addrSize).flat();
  if (wrapped.length > 9) { addrSize = D.MIN; wrapped = wrapTo(addrSize).flat(); }
  const warn = slip.address_ok === false ? wrapText('CHECK ADDRESS ON EBAY', D.ADDR, toW, widthOf) : [];
  const fromSrc = s.shipFrom.split('\n').map((x) => x.trim()).filter(Boolean);
  const fromCol = fromSrc.flatMap((ln) => wrapText(ln, D.MIN, fromW, widthOf));
  if (wrapped.length <= TO_MAX && fromCol.length <= FROM_BESIDE_MAX) {
    // The usual slip: the buyer's address on the left, ship-from beside it.
    for (const { w, name } of wrapped) { text(w, L, ty, addrSize, name ? 'ship-to-name' : 'ship-to'); ty += lead(addrSize); }
    // eBay sent less than a full address, or one this font cannot print: say so ON the slip, large.
    if (warn.length) { ty += 2; for (const w of warn) { text(w, L, ty, D.ADDR, 'address-warning'); ty += lead(D.ADDR); } }
    text('SHIP FROM', fromX, fy, D.MIN, 'label'); fy += lead(D.MIN) + 1;
    for (const w of fromCol) { text(w, fromX, fy, D.MIN, 'ship-from'); fy += lead(D.MIN); }
    y = Math.max(ty, fy);
  } else {
    // A freak address (eBay's fields allow one) or a ship-from that wraps into a tall column:
    // one under the other, full width, every line checked against the page — it continues on
    // the next sheet rather than lose a line. Nothing of an address is ever dropped.
    y = ty;
    for (const ln of toLines.flatMap((t, i) => wrapText(t, D.MIN, SLIP_W, widthOf).map((w) => ({ w, name: i === 0 })))) {
      need(lead(D.MIN)); text(ln.w, L, y, D.MIN, ln.name ? 'ship-to-name' : 'ship-to'); y += lead(D.MIN);
    }
    if (warn.length) { need(lead(D.ADDR) + 2); y += 2; text('CHECK ADDRESS ON EBAY', L, y, D.ADDR, 'address-warning'); y += lead(D.ADDR); }
    y += 3;
    need(2 * lead(D.MIN) + 1);
    text('SHIP FROM', L, y, D.MIN, 'label'); y += lead(D.MIN) + 1;
    for (const w of fromSrc.flatMap((ln) => wrapText(ln, D.MIN, SLIP_W, widthOf))) { need(lead(D.MIN)); text(w, L, y, D.MIN, 'ship-from'); y += lead(D.MIN); }
  }
  rule();

  // ── order ─────────────────────────────────────────────────────────────────────
  need(lead(D.ORDER) + 2 * lead(D.MIN) + D.RULE + 2 * D.GAP + 1);
  const orderText = `Order: ${slip.order_id}`;
  text(orderText, L, y, fitSize(orderText, D.ORDER, D.BODY, SLIP_W, widthOf), 'order'); y += lead(D.ORDER);
  const dateText = slip.created_at ? `Order date: ${slipDay(slip.created_at)}` : '';
  if (dateText) text(dateText, L, y, D.MIN, 'order-date');
  const buyerText = slip.buyer ? ascii(`Buyer: ${slip.buyer}`) : '';
  const beside = buyerText && (!dateText || widthOf(dateText, D.MIN) + 8 + widthOf(buyerText, D.MIN) <= SLIP_W);
  if (beside) text(buyerText, R, y, D.MIN, 'buyer', 'right');
  if (dateText || beside) y += lead(D.MIN);
  // A username too long to sit beside the date gets its own line (never "Buyer:...").
  if (buyerText && !beside) { text(wrapText(buyerText, D.MIN, SLIP_W, widthOf, 1)[0], L, y, D.MIN, 'buyer'); y += lead(D.MIN); }
  rule();

  // ── items: name, then SKU + SIZE large, then qty x price = total ───────────────
  (slip.lines || []).forEach((l, i) => {
    const title = wrapText(l.title, D.BODY, SLIP_W, widthOf, D.TITLE_LINES);
    const skuText = ascii(`SKU: ${l.sku || '-'}`); const sizeText = ascii(`Size: ${l.size || '-'}`);
    // SKU left and size right on one line when they fit; otherwise each on its own line(s),
    // wrapped whole — the end of a SKU or of a size is what tells two pairs apart.
    const oneLine = widthOf(skuText, D.KEY) + 12 + widthOf(sizeText, D.KEY) <= SLIP_W;
    const skuLines = oneLine ? [skuText] : wrapText(skuText, D.KEY, SLIP_W, widthOf);
    const sizeLines = oneLine ? [] : wrapText(sizeText, D.KEY, SLIP_W, widthOf);
    const h = title.length * lead(D.BODY) + 1 + (skuLines.length + sizeLines.length) * lead(D.KEY) + lead(D.BODY) + (i ? D.THIN + 8 : 0);
    need(h);
    if (i && y > SLIP_TOP + lead(D.BODY) + 12) rule(D.THIN, 3, 4);
    for (const ln of title) { text(ln, L, y, D.BODY, 'item-title'); y += lead(D.BODY); }
    y += 1;
    for (const ln of skuLines) { text(ln, L, y, D.KEY, 'item-sku'); if (oneLine) text(sizeText, R, y, D.KEY, 'item-size', 'right'); y += lead(D.KEY); }
    for (const ln of sizeLines) { text(ln, L, y, D.KEY, 'item-size'); y += lead(D.KEY); }
    text(`Qty: ${l.qty}   x   ${slipMoney(l.unit_cents, slip.currency)}`, L, y, D.BODY, 'item-qty');
    text(slipMoney(l.total_cents, slip.currency), R, y, D.BODY, 'item-total', 'right');
    y += lead(D.BODY);
  });

  // ── money ─────────────────────────────────────────────────────────────────────
  const rows = slip.rows || [];
  const note = slip.collected ? `**Order total includes eBay collected tax${slip.has_fees ? ' and fees' : ''}.` : '';
  need(D.RULE + 9 + rows.length * lead(D.BODY) + lead(D.TOTAL) + (note ? lead(D.MIN) + 2 : 0));
  rule();
  const amountW = Math.max(...rows.map((r) => widthOf(slipMoney(r[1], slip.currency), D.BODY)), widthOf(slipMoney(slip.total_cents, slip.currency), D.TOTAL)) + 12;
  for (const [label, c] of rows) {
    text(wrapText(label, D.BODY, SLIP_W - amountW, widthOf, 1)[0], R - amountW, y, D.BODY, 'money-label', 'right');
    text(slipMoney(c, slip.currency), R, y, D.BODY, 'money', 'right'); y += lead(D.BODY);
  }
  text(`Order total${slip.collected ? '**' : ''}`, R - amountW, y, D.TOTAL, 'total-label', 'right');
  text(slipMoney(slip.total_cents, slip.currency), R, y, D.TOTAL, 'total', 'right'); y += lead(D.TOTAL);
  if (note) { y += 2; text(note, L, y, D.MIN, 'note'); y += lead(D.MIN); }
  pages[pages.length - 1].contentBottom = y;

  // ── coupon, at the foot of the last page ───────────────────────────────────────
  if (couponShown(s)) {
    const c = couponBlock(s, widthOf, D);
    if (y + 4 + c.height > SLIP_BOTTOM) { page = { ops: [], order_id: slip.order_id, couponOnly: true, density: D.name }; pages.push(page); text(`Order: ${slip.order_id}`, L, SLIP_TOP, D.BODY, 'continued'); }
    const top = SLIP_BOTTOM - c.height;
    page.couponTop = top;
    for (const op of c.ops) page.ops.push({ ...op, y: op.y + top });
  }
  return pages;
}

// [[order id, pages it takes], …] in PDF order — for telling a packer which orders have more
// than one sheet, and how many.
export function slipPageCounts(pages) {
  const by = new Map();
  for (const p of pages || []) if (p.order_id) by.set(p.order_id, (by.get(p.order_id) || 0) + 1);
  return [...by.entries()];
}

/* ------------------------------------- QR ------------------------------------- */

// text → { n, dark(x, y) } (the modules, no quiet zone). @zxing/library is already in the app
// (the scanner); it is loaded only when a slip is made.
export async function qrMatrix(value) {
  const Z = await import('@zxing/library');
  const m = Z.QRCodeEncoder.encode(String(value), Z.QRCodeDecoderErrorCorrectionLevel.M, null).getMatrix();
  const n = m.getWidth();
  return { n, dark: (x, y) => m.get(x, y) === 1 };
}

// Where a QR of `n` modules is drawn inside its box. A thermal head prints whole dots: a module
// of 4.26 dots comes out 4 dots here and 5 there, and a reader has to guess. So the module is
// rounded DOWN to a whole number of 203-dpi dots and the code starts on a dot — every module the
// same size on the printer (at 100 % scale). Right-aligned and top-aligned in the box.
export function qrPlace(op, n, dpi = PICK.DPI) {
  const dot = 72 / dpi;
  const perModule = Math.floor(op.size / dot / n);
  const cell = perModule >= 1 ? perModule * dot : op.size / n;
  const snap = (v) => Math.round(v / dot) * dot;
  return { cell, dots: perModule, size: cell * n, x: snap(op.x + op.size - cell * n), y: snap(op.y) };
}

/* ------------------------------------- PDF ------------------------------------- */

// slips (from /api/ebay/packing-slips) → a jsPDF doc, one order after another. `JsPDF` and `qr`
// are passed in by tests; the page lazy-loads both.
export async function packingSlipPdf(slips, settings, { now = new Date(), JsPDF = null, qr = qrMatrix } = {}) {
  let Ctor = JsPDF;
  if (!Ctor) {
    const { lazyImport } = await import('./chunkLoad.js');
    const mod = await lazyImport(() => import('jspdf'));
    Ctor = mod.jsPDF || mod.default;
  }
  const doc = new Ctor({ unit: 'pt', format: [SLIP.W, SLIP.H], orientation: 'portrait', compress: true });
  doc.setProperties({ title: `eBay packing slips ${estDate(now)}`, creator: 'Stickballman12' });
  const widthOf = boldMeasure(doc);
  const pages = (slips || []).flatMap((sl) => layoutSlip(sl, settings, { widthOf }));
  if (!pages.length) pages.push({ ops: [{ t: 'text', text: 'Nothing selected.', x: SLIP.M, y: SLIP.M + 14, size: 13, kind: 'empty' }] });
  const codes = new Map();
  for (const p of pages) for (const op of p.ops) if (op.t === 'qr' && !codes.has(op.value)) codes.set(op.value, await qr(op.value));
  pages.forEach((p, i) => {
    if (i) doc.addPage([SLIP.W, SLIP.H], 'portrait');
    doc.setTextColor(0, 0, 0); doc.setDrawColor(0, 0, 0); doc.setFillColor(0, 0, 0); doc.setFont('helvetica', 'bold');
    for (const op of p.ops) {
      if (op.t === 'rule') {
        doc.setLineWidth(op.w); doc.setLineCap('butt'); doc.setLineDashPattern(op.dash || [], 0);
        doc.line(op.x1, op.y, op.x2, op.y); doc.setLineDashPattern([], 0);
      } else if (op.t === 'qr') {
        const m = codes.get(op.value); const { cell, x: qx, y: qy } = qrPlace(op, m.n);
        // Each run of dark modules in a row is one rectangle (no hairline gaps between squares).
        for (let yy = 0; yy < m.n; yy++) {
          for (let xx = 0; xx < m.n; xx++) {
            if (!m.dark(xx, yy)) continue;
            let end = xx; while (end + 1 < m.n && m.dark(end + 1, yy)) end++;
            doc.rect(qx + xx * cell, qy + yy * cell, (end - xx + 1) * cell, cell, 'F');
            xx = end;
          }
        }
      } else {
        doc.setFontSize(op.size);
        doc.text(op.text, op.x, op.y, op.align && op.align !== 'left' ? { align: op.align } : undefined);
      }
    }
  });
  return { doc, pages };
}
