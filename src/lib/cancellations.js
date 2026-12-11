// Order cancellations — the rules both sides use (docs/context/cancellations.md).
// Pure: the server runs these on what was read off a photo, and the page runs them on what
// a person typed, so the two can't mean different things.
//
// Since 2026-11-12 (owner: "no verification anymore — just record it") a row is simply
// RECORDED: order number + platform + the shoe (name, SKU, size). The reader is still a
// READER, not a decider — it never guesses a number it didn't see, and a detail it can't
// find stays blank. What makes a number certain is OUR OWN order records: a number that
// matches one of our eBay / SHEIN / pre-sell orders is confirmed, and the shoe comes from
// that order (matchOurOrder, detailsFromOrder).
import { toCsv } from './manifestCsv.js';
import { estDate, estTime } from './format.js';
import { digitLookalikes, fixSizeNumber, candidateKeys, styleCode, auditEntry, auditLine } from './ocrNormalize.js';

// `pattern` only where we KNOW the platform's order-number shape — a wrong pattern would
// flag every real number, so an unknown shape is simply not checked.
// `cmd` = the Telegram command that names it (/alias + the photo) — the owner's list,
// 2026-10-20: Stadium Goods is /sg and Kicks Crew is /kc, nothing longer.
export const PLATFORMS = [
  { key: 'alias', label: 'Alias', cmd: 'alias' },
  // StockX has two shapes: the older 12345678-12345678 and the one its Shopify orders carry
  // now, 06-B1P9GP5N4H (two digits, then ten letters and digits — at least two letters, which
  // is what keeps a phone or a date from looking like one). Measured on the live store 2026-11-21.
  { key: 'stockx', label: 'StockX', cmd: 'stockx', pattern: /^(?:\d{8}-\d{8}|\d{2}-(?=[A-Z0-9]*[A-Z][A-Z0-9]*[A-Z])[A-Z0-9]{10})$/, shape: '12345678-12345678 or 06-B1P9GP5N4H' },
  { key: 'ebay', label: 'eBay', cmd: 'ebay', pattern: /^\d{2}-\d{5}-\d{5}$/, shape: '12-34567-89012' },
  // Temu's packing slip prints "Purchase Order ID: PO-211-00591237806711370"; the same order's
  // line number is "211-15609680886391006" — either is that order (both are in Shopify).
  { key: 'temu', label: 'Temu', cmd: 'temu', pattern: /^(?:PO-)?\d{3}-\d{15,19}$/, shape: 'PO-211-00591237806711370' },
  { key: 'tiktok', label: 'TikTok Shop', cmd: 'tiktok' },
  { key: 'shein', label: 'SHEIN', cmd: 'shein' },
  { key: 'sg', label: 'Stadium Goods', cmd: 'sg' },
  // Kicks Crew's slip prints "KS ID: KS2713444" — that IS the order number (owner, 2026-11-29),
  // and the Shopify order's name. All 74 on file: KS + seven digits.
  { key: 'kc', label: 'Kicks Crew', cmd: 'kc', pattern: /^KS\d{7}$/, shape: 'KS2713444' },
];
/** "/alias", "/SG@StickballBot" → its platform key; anything else → null. */
export function platformFromCommand(word) {
  const m = /^\/([a-z]+)(?:@\w+)?$/i.exec(String(word || '').trim());
  return m ? PLATFORMS.find((p) => p.cmd === m[1].toLowerCase())?.key || null : null;
}
const BY_KEY = Object.fromEntries(PLATFORMS.map((p) => [p.key, p]));
export const platformLabel = (k) => BY_KEY[k]?.label || (k ? String(k) : '');
// The picker's buttons (a photo sent with no platform): two rows of four, in the order the
// floor uses them most, with names short enough for four across on a phone.
const SHORT = { tiktok: 'TikTok', sg: 'SG', kc: 'KC' };
export const platformShort = (k) => SHORT[k] || platformLabel(k);
export const PICKER_ROWS = [['alias', 'stockx', 'ebay', 'shein'], ['tiktok', 'temu', 'sg', 'kc']];
/** The "Which platform?" keyboard. One tap = `cxpick:<platform>`; the message tapped says which photos. */
export const pickerKeyboard = () => PICKER_ROWS.map((row) => row.map((k) => ({ text: platformShort(k), callback_data: `cxpick:${k}` })));
/** "/alias wrong size" → { cmd:'/alias', platform:'alias', rest:'wrong size' }; "/alias@Bot" is the same command. No command → cmd null. */
export function splitCommand(text) {
  const m = /^\s*(\/[A-Za-z]+(?:@\w+)?)\s*([\s\S]*)$/.exec(String(text || ''));
  if (!m) return { cmd: null, platform: null, rest: String(text || '').trim() };
  return { cmd: m[1].replace(/@\w+$/, '').toLowerCase(), platform: platformFromCommand(m[1]), rest: m[2].trim() };
}
/**
 * The picture in a Telegram message, at its best: the largest size of a compressed photo, or
 * an image sent with "Send as File" (uncompressed — what the floor uses for small print).
 * → { fileId, uncompressed, width, height, bytes } or null when the message carries no image.
 */
export function extractImageFile(msg) {
  const sizes = Array.isArray(msg?.photo) ? msg.photo.filter((p) => p?.file_id) : [];
  if (sizes.length) {
    // Telegram lists the sizes smallest first; pick by area rather than trust the order.
    const score = (p) => (Number(p.width) || 0) * (Number(p.height) || 0) || Number(p.width) || Number(p.file_size) || 0;
    const best = sizes.reduce((a, b) => (score(b) >= score(a) ? b : a));
    return { fileId: best.file_id, uncompressed: false, width: best.width ?? null, height: best.height ?? null, bytes: best.file_size ?? null };
  }
  const d = msg?.document;
  if (d?.file_id && /^image\//i.test(String(d.mime_type || ''))) {
    return { fileId: d.file_id, uncompressed: true, width: null, height: null, bytes: d.file_size ?? null };
  }
  return null;
}
export const isPlatform = (k) => !!BY_KEY[k];

// The status column no longer drives anything (2026-11-12): new rows keep 'to_review', the
// old rows keep what review gave them, and 'rejected' is a row someone REMOVED (not an
// order to cancel) — never listed, never in a message.
export const STATUSES = {
  to_review: 'Recorded',
  verified: 'Verified — to cancel',
  submitted: 'Cancelled on platform',
  rejected: 'Removed',
};

// What each flag means, said the way the reviewer acts on it.
export const FLAGS = {
  unreadable: 'Photo could not be read — type the number from the picture',
  no_number: 'No order number',
  short_number: 'Order number looks too short',
  format: 'Number does not look like this platform’s order numbers',
  no_platform: 'Platform not recognised',
  low_confidence: 'The reader was not sure — compare with the photo',
  reads_disagree: 'Two reads of the photo gave different numbers — check every digit',
  unchecked: 'Only one read of the photo worked — check every digit',
  not_in_shopify: 'This number is in none of our orders — most often a misread character',
  platform_guess: 'The platform was read off the slip, not named by the sender — check it',
  tie_break: 'The first two reads disagreed and a third decided — check every digit',
  unclear: 'The order number was hard to read on the photo',
  auto_corrected: 'Auto-corrected: look-alike characters were off and exactly one of our records fits — compare with the photo',
  sku_ambiguous: 'The SKU as read is not in our catalogue and more than one look-alike is — check it',
  submit_failed: 'Cancelling on the platform failed — see the note',
};
// Hard flags block Verify; the rest are "look closely", and verifying is that look.
export const BLOCKING = ['unreadable', 'no_number', 'short_number', 'no_platform'];

/** The order number as written, tidied: trimmed, upper-cased, inner spaces and a leading # dropped. */
export function cleanOrderNo(v) {
  return String(v ?? '').trim().toUpperCase().replace(/^#+/, '').replace(/\s+/g, '').slice(0, 60);
}
/** The duplicate key: letters and digits only. "12-34567-89012" and "123456789012" are one order. */
export function orderKey(v) {
  const k = cleanOrderNo(v).replace(/[^A-Z0-9]/g, '');
  return k || null;
}

/**
 * The flags a row's CURRENT fields earn. `ai` adds the reader's own doubts (confidence,
 * fields it said were unclear) — those are dropped as soon as a person edits the row.
 */
// A number whose shape is one platform's own (function declaration below is hoisted).
const shapedPlatform = (num) => platformFromNumber(num);
export function flagsFor(row, ai = null) {
  const f = [];
  const num = cleanOrderNo(row?.order_number);
  const key = orderKey(num);
  if (!key) f.push('no_number');
  else if (key.length < 6) f.push('short_number');
  if (!isPlatform(row?.platform)) f.push('no_platform');
  const p = BY_KEY[row?.platform];
  if (key && p?.pattern && !p.pattern.test(num)) f.push('format');
  // …or it is plainly ANOTHER platform's number (a Temu "PO-211-…" on a row named Stadium
  // Goods, live 2026-12-04) — also where this platform has no known shape of its own.
  else if (key && p && !p.pattern && shapedPlatform(num) && shapedPlatform(num) !== row.platform) f.push('format');
  if (ai) {
    if (ai.unreadable) f.push('unreadable');
    if (Number(ai.confidence) < 0.95 && key) f.push('low_confidence');
    // readTwice: the second, independent read did not find this same number.
    if (key && ai.agreed === false) f.push('reads_disagree');
    if (key && ai.agreed === null) f.push('unchecked');
    // settleWithThird: two of three reads agreed — right far more often than not, still a look.
    if (key && ai.byThird) f.push('tie_break');
    // Only a doubt about what gets CANCELLED counts — a blurred SKU or size on a clear
    // order number is not a reason to make someone re-check the number.
    if (key && Array.isArray(ai.unclear) && ai.unclear.some((x) => /order|number|platform/i.test(x))) f.push('unclear');
  }
  return [...new Set(f)];
}
export const blockingFlags = (flags) => (flags || []).filter((x) => BLOCKING.includes(x));

/** A style code as printed → the usual form: "CZ1884 010" → "CZ1884-010". Anything else, upper-cased. */
export function cleanSku(v) {
  const s = String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return null;
  const m = /^([A-Z0-9]{5,7})[\s-]+([A-Z0-9]{3})$/.exec(s);
  return (m ? `${m[1]}-${m[2]}` : s).slice(0, 40);
}

// ── Reading a photo WITHOUT AI (owner, 2026-11-10) ───────────────────────────────────
// tesseract (api/_lib/cancelOcr.js) turns the picture into lines of text; these rules pick
// the order number(s) out of that text. A READER, never a decider: what it didn't see stays
// blank, and the strongest check comes after — the number against OUR orders (matchOurOrder).
// What counts as an order number, strongest first:
//   1. the platform's own shape where we know it (StockX 12345678-12345678, eBay 12-34567-89012,
//      SHEIN GS + 11-15 letters/digits — read only, never used to flag a typed number);
//   2. a number after "Order #", "Order No.", "Order number", "Order ID" (same line or the next);
//   3. an Alias packing label: the order number is printed large on a line of its OWN, 9-10
//      digits, while the "ORDER #" caption above it is too small to read. Taken only when the
//      picture is a packing label (a style code on it, "alias"/"goat" in it, or /alias sent).
//      A "/" inside that line is a 7 (measured: two of eight preparations of the real label
//      of 2026-10-20 read 176889923 as "1/6889923").
// Never a tracking number (1Z…, 92/93/94… USPS, a "TRK#" or "TRACKING" line), a phone or a ZIP.
const ORDER_WORD = /\b(?:ord\s?er|ord)\s*(?:#|no\.?|number|num|id)?\s*[:#]?\s*/i;
const TRACKING_LINE = /\b(?:trk|tracking|track(?:ing)?\s*#|ups|usps|fedex)\b/i;
const looksLikeTracking = (k) => /^1Z[0-9A-Z]{14,16}$/.test(k) || /^9[2-5]\d{18,24}$/.test(k) || /^\d{20,}$/.test(k);
// OCR's usual misreads INSIDE a number: O→0, I/l/|→1, S→5, B→8 — applied only to a token
// that is already mostly digits, so a word never turns into a number.
function fixDigits(tok) {
  const t = String(tok || '').replace(/[‐-―]/g, '-');
  const digits = (t.match(/\d/g) || []).length;
  if (digits < Math.max(4, t.replace(/-/g, '').length - 2)) return t;
  // A letter prefix ("PO-211-…", "GSH…") is part of the number: only what follows is fixed.
  const pre = /^[A-Za-z]+-?/.exec(t)?.[0] || '';
  // The look-alike table is ocrNormalize's (2026-12-03: Q / D → 0 and Z → 2 joined O, I, l, |, S, B).
  return pre + digitLookalikes(t.slice(pre.length));
}
const STYLE_CODE = /\b([A-Z]{1,3}\d{3,5})[\s-]?(\d{3})\b/;
// A Stadium Goods ORDER number is three letters and eight digits (FAR02077818, AMA00386134) —
// which, run together, is also what a style code looks like ("FAR02077" + "818"). Live
// 2026-11-25: two slips were recorded with their own order number as the shoe's SKU. So a
// style code is one found in the text with that run taken out first.
const SG_ORDER_RUN = /\b[A-Z]{3}\d{8}\b/g;
// Same trap, Kicks Crew (live 2026-11-29): "KS2713444" was recorded as the SKU "KS2713-444"
// on three photos, and no order number at all. The S may read as a 5.
const KC_NO = /\bK[S5]\s?(\d{7})\b/g;
const styleCodeIn = (upper) => STYLE_CODE.exec(String(upper || '').replace(SG_ORDER_RUN, ' ').replace(KC_NO, ' '));
// Every style code in the text, each shaped by position; the value most reads give wins (the
// first on a tie). null when none fits a known shape — the caller falls back to the first match.
function votedStyleCode(upper) {
  const text = String(upper || '').replace(SG_ORDER_RUN, ' ').replace(KC_NO, ' ');
  const raws = [];
  for (const line of text.split('\n')) {
    const m = STYLE_CODE.exec(line);
    // A whole line of six and three with a letter in it: a code whose first letter read as a digit.
    const w = m ? null : /^[^A-Z0-9]*([A-Z0-9]{6})[ -](\d{3})$/.exec(line.trim());
    if (m) raws.push(`${m[1]}-${m[2]}`);
    else if (w && /[A-Z]/.test(w[1]) && /\d/.test(w[1])) raws.push(`${w[1]}-${w[2]}`);
  }
  const votes = new Map();
  for (const r of raws) {
    const v = styleCode(r).value;
    if (v) votes.set(v, { n: (votes.get(v)?.n || 0) + 1, raw: votes.get(v)?.raw === v ? v : r });
  }
  let best = null;
  for (const [value, x] of votes) if (!best || x.n > best.n) best = { value, ...x };
  return best ? { value: best.value, raw: best.raw } : null;
}
const SIZE_RE = /\bUS\s*([MW])?\s*(\d{1,3}(?:[.,]5)?)\s*([MWY])?\b/i;
// OCR drops the point in "9.5" often; no shoe is a size 95, so 95 → 9.5 and 105 → 10.5.
const fixSize = fixSizeNumber;
// Every token that is mostly digits, fixed (fixDigits) — the words around it left alone.
const fixLine = (line) => line.split(' ').map(fixDigits).join(' ');
// A SHEIN order number: "GS" + 11-15 letters and digits (GSON8F44T00000N, GSHNMD35M00HHAC).
// Letters are part of it, so fixDigits never touches it; an OCR "G5" for "GS" is put back.
const SHEIN_NO = /\bG[S5][A-Z0-9]{11,15}\b/g;
const sheinLike = (t) => (t.match(/\d/g) || []).length >= 4 && (t.match(/[A-Z]/g) || []).length >= 3;
// A Temu purchase order: "PO-211-00591237806711370" (the O may read as 0, the digits in pieces).
const TEMU_NO = /(?<![A-Z0-9])P[O0]{1,2}\s?-?\s?(\d{3})\s?-\s?((?:[0-9OILSB]\s?){15,20})(?![0-9])/g;

// ── What the slip itself says about the platform, and the shoe ───────────────────────
// Measured on real slips (2026-11-21): an Alias packing label prints "alias", "GOAT" or
// "Sneakers.com" (16 of 18 read); a Stadium Goods slip its wordmark (3 of 3). Temu and SHEIN
// print no name — their NUMBER is the mark (PO-211-…, GS…). Words are read, never logos.
// Only an unambiguous slip names a platform: two different marketplaces on one photo → null.
const PLATFORM_WORDS = [
  // The new Alias slip (2026-12-10) prints neither GOAT nor Sneakers.com, and its logo reads as
  // "dLids_", "dLias_", "daLlas_" — so it is known by what only it prints: "DROP OFF AT UPS BY",
  // "SNEAKERS SKU", "Failure to drop off by this date will result in an auto cancellation".
  ['alias', /\b(?:alias|goat)\b|sneakers\s*\.\s*com|\bdrop\s*off\s*at\s*ups\s*by\b|\bsneakers\s*sku\b|\bauto\s*cancell?ation\s*of\s*your\b|\bd?[ad]l[il1|][ad]s_/i],
  // The wordmark, or what only its slip prints: "Fulfillment Number" over "SONDSS_CKRS…" (two
  // of eleven real slips came with no wordmark read and needed the buttons, 2026-11-25).
  ['sg', /stadium\s*goods|\bSONDSS|\bfu[a-z]{2,7}ment\s+number\b/i],
  ['stockx', /\bstock\s?x\b/i],
  ['ebay', /\bebay\b/i],
  ['kc', /kicks\s*crew|\bKS\s*ID\b/i],
  ['temu', /\btemu\b/i],
  ['tiktok', /\btik\s?tok\b/i],
  ['shein', /\bshein\b/i],
];
/** The platform the text names — only when it names exactly one. */
export function platformFromText(text) {
  const t = String(text || '');
  const hits = PLATFORM_WORDS.filter(([, re]) => re.test(t)).map(([k]) => k);
  return hits.length === 1 ? hits[0] : null;
}
// "SKU: 151186 003" / "SKU: DH3162-100" and "SIZE: 13C" / "SIZE: 9W" — the big lines a Stadium
// Goods or Temu slip prints. A labelled value beats a style code spotted elsewhere on the page.
const SKU_LINE = /\bSKU\s*[:;.]\s*([A-Z0-9]{5,7})[\s-]{1,2}([A-Z0-9]{3})\b/;
const SKU_ONE = /\bSKU\s*[:;.]\s*([A-Z]{1,3}\d{4,5})\s*(?:\n|$)/;
const SIZE_LINE = /\bSIZE\s*[:;.]?\s*(\d{1,2}(?:[.,]5)?)\s?([CYWM]|GS|PS|TD)?(?![A-Z0-9])/;
/** The shoe as the slip prints it → { sku, size, product } (each null when not read). */
export function slipDetails(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const all = lines.join('\n'); const up = all.toUpperCase();
  const labelled = SKU_LINE.exec(up);
  // An adidas code has no colour part: "SKU: IF6562" on a line of its own (Kicks Crew). A
  // labelled value beats a style code spotted elsewhere (the slip's Stock ID "S001213…" is one).
  const one = labelled ? null : SKU_ONE.exec(up);
  // No label on it (an Alias slip prints the code alone under "SKU"): the code the reads AGREE
  // on, each put right by position first — "1X8180 001" is IX8180-001, and "X8180 001" (the I
  // lost) is no style code at all (row #196, 2026-12-10, was recorded as X8180-001).
  const voted = labelled || one ? null : votedStyleCode(up);
  const s = labelled || (one || voted ? null : styleCodeIn(up));
  // A LABELLED code is put right by position (letters where a style code has letters, digits
  // where it has digits: "SKU: DH3I62 100" → DH3162-100) — only when it can be ONE shape.
  const rawSku = voted ? voted.raw : s ? `${s[1]}-${s[2]}` : one ? one[1] : null;
  const shaped = voted ? voted.value : labelled ? styleCode(rawSku).value : null;
  const sku = shaped || (rawSku ? cleanSku(rawSku) : null);
  const z = SIZE_RE.exec(all);
  const zl = z ? null : SIZE_LINE.exec(up);
  const size = z ? `US ${z[1] ? `${z[1].toUpperCase()} ` : ''}${fixSize(z[2])}${z[3] ? z[3].toUpperCase() : ''}`
    : zl ? `${fixSize(zl[1])}${zl[2] || ''}` : null;
  // What was printed, kept only where the recorded value is not the same characters.
  const rawSize = z ? z[2] : zl ? zl[1] : null;
  const read = { ...(auditEntry(rawSku, sku) ? { sku: rawSku } : {}), ...(rawSize && fixSize(rawSize) !== rawSize ? { size: rawSize } : {}) };
  return { sku, size, product: labelProduct(lines), ...(Object.keys(read).length ? { read } : {}) };
}

// The shoe's NAME on an Alias packing label is the line under the small "ITEM" caption
// ("Nike Free Run 5.0 'Phantom Sail'"). It is the smallest print on the label and a phone
// photo often cuts it ("ke Air Max 90 A"), so a line is taken only when it reads whole:
// right under "ITEM", or carrying a quoted colourway — and starting with a capital, ≥ 3
// words, nothing but name characters. Anything less stays blank (never a half name).
const NAME_CHARS = /^[A-Z][A-Za-z0-9 .'‘’"“”()&/+-]{8,90}$/;
const QUOTED = /['‘’"“”][A-Za-z0-9][^'‘’"“”]{1,40}['‘’"“”]\s*$/;
// Every quote mark → the plain ' Nike writes a colourway in. OCR reads the same ' as ’, ‘ or
// even " depending on the font (Linux CI read 'Anthracite Team Red' as "Anthracite Team Red").
const plainQuotes = (s) => s.replace(/[‘’"“”]/g, "'");
export function labelProduct(lines) {
  const ok = (l) => !!l && NAME_CHARS.test(l) && l.split(' ').length >= 3 && !TRACKING_LINE.test(l) && !/\d{6,}/.test(l);
  for (let i = 0; i < lines.length; i++) {
    const m = /^ITEM\b[:\s]*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    const cand = (m[1] || lines[i + 1] || '').trim();
    if (ok(cand)) return plainQuotes(cand);
  }
  const q = lines.find((l) => ok(l) && QUOTED.test(l));
  return q ? plainQuotes(q) : null;
}

/**
 * Tracking numbers printed on a label → digits/letters only. The order is found by it when
 * the label prints no order number (an eBay FedEx label prints only "TRK# 8790 6081 3551" —
 * eBay keeps that number on the order). UPS 1Z…, a "TRK#" line (FedEx), USPS 92-95….
 */
export function trackingFromText(text) {
  const out = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.toUpperCase();
    for (const m of line.replace(/\s+/g, ' ').matchAll(/\b[1I]Z\s?([0-9A-Z]{16})\b/g)) out.add(`1Z${m[1]}`);
    const trk = /\bTRK\s*#?\s*:?\s*((?:\d\s?){12,22})/.exec(line);
    if (trk) out.add(trk[1].replace(/\s/g, ''));
    for (const m of line.matchAll(/\b(9[2-5](?:\s?\d){18,24})\b/g)) out.add(m[1].replace(/\s/g, ''));
  }
  return [...out];
}

/**
 * OCR text → [{ platform, order_number, sku, size, why }]. `hint` = the platform the sender
 * named. Pure, so the rules are tested without a picture (e2e/cancellations.spec.js).
 */
export function ordersFromText(text, hint = null) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const all = lines.join('\n');
  const found = new Map();   // key → { order_number, platform, why }
  // `raw` = the characters as the reader gave them, kept beside the number when they differ
  // (ocrNormalize: raw vs normalized — what shows a label's recurring misreads).
  const add = (num, platform, why, raw = null) => {
    const n = cleanOrderNo(num);
    const k = orderKey(n);
    // Mostly digits (6 or more) — except a number taken by its platform's own SHAPE, which may
    // be mostly letters (StockX "06-LZQ93WHGEL" has four digits).
    if (!k || (k.match(/\d/g) || []).length < (why === 'shape' ? 2 : 6) || looksLikeTracking(k)) return;
    // Punctuation and spacing around a number are not a misread: only other CHARACTERS count.
    const rawText = raw == null ? '' : String(raw).trim().toUpperCase();
    const differs = rawText && rawText.replace(/[^A-Z0-9|/]/g, '') !== k;
    if (!found.has(k)) found.set(k, { order_number: n, platform, why, ...(differs ? { raw: rawText.slice(0, 80) } : {}) });
  };
  for (const line of lines) {
    if (TRACKING_LINE.test(line)) continue;
    for (const m of line.toUpperCase().matchAll(SHEIN_NO)) {
      const n = `GS${m[0].slice(2)}`;
      if (sheinLike(n)) add(n, 'shein', 'shape', m[0]);
    }
  }
  // Temu: "PO-211-" and 15-19 digits. OCR splits the long run ("…394872 563") and reads the O
  // as a zero; both are put back. On a line of its own or after "Purchase Order ID:".
  for (const line of lines) {
    if (TRACKING_LINE.test(line)) continue;
    for (const m of line.toUpperCase().matchAll(TEMU_NO)) {
      // A word after the number ("… 370 ORDER") is not part of it: letters count only inside.
      const digits = fixDigits(m[2].replace(/\s/g, '').replace(/[^0-9]+$/, '')).replace(/\D/g, '');
      if (digits.length >= 15 && digits.length <= 19) add(`PO-${m[1]}-${digits}`, 'temu', 'shape', m[0].trim());
    }
  }
  // Kicks Crew: "KS ID: KS2713444" (and again in "Trx Ref No.: S001213951 / KS2713444").
  for (const line of lines) {
    if (TRACKING_LINE.test(line)) continue;
    for (const m of line.toUpperCase().matchAll(KC_NO)) add(`KS${m[1]}`, 'kc', 'shape', m[0]);
  }
  for (const p of PLATFORMS.filter((x) => x.pattern)) {
    // A dash on the label may have a space either side — but not the dash inside "[A-Z0-9]".
    const loose = new RegExp(`(?<![A-Z0-9-])(?:${p.pattern.source.replace(/^\^|\$$/g, '').replace(/-(?![^[]*\])/g, '\\s?-\\s?')})(?![A-Z0-9-])`, 'g');
    for (const line of lines) {
      if (TRACKING_LINE.test(line)) continue;
      for (const m of fixLine(line).toUpperCase().matchAll(loose)) {
        const n = m[0].replace(/\s/g, '');
        // Already taken whole as a Temu "PO-211-…": its "211-…" tail is not a second order.
        if (![...found.keys()].some((f) => f !== orderKey(n) && f.endsWith(orderKey(n)))) add(n, p.key, 'shape', line.toUpperCase().slice(m.index, m.index + m[0].length));   // fixLine keeps every position
      }
    }
  }
  lines.forEach((line, i) => {
    const m = ORDER_WORD.exec(line);
    if (!m || TRACKING_LINE.test(line)) return;
    const after = line.slice(m.index + m[0].length).trim();
    const tok = (after || lines[i + 1] || '').split(' ')[0];
    const n = fixDigits(tok).replace(/[^A-Za-z0-9-]/g, '');
    // Already found whole by its shape ("12345678-12345678" with a space in it): not a second order.
    const k = orderKey(n);
    // A Temu "PO-211-…" after "Purchase Order ID:" was taken by its own rule above, O-for-zero
    // misreads put right ("P00-211-…") — the raw token here is not a second order.
    if (/^P[O0]{1,2}-?\d{3}-?\d{12,}/i.test(n)) return;
    if (k && ![...found.keys()].some((f) => f.includes(k))) add(n, null, 'order #', tok);
  });
  // …and ONLY there. Live 2026-11-25 this rule fired on Stadium Goods slips (they carry a style
  // code too) and recorded four numbers that were no order's: a misread of the slip's small SKU
  // column ("026484 052"), a date and a phone. So: never when the sender — or the slip itself —
  // names another marketplace, and never on a slip laid out with "BRAND:" (Stadium Goods and
  // Temu print it, an Alias label doesn't), unless the label says alias / GOAT / Sneakers.com.
  const said = platformFromText(all);
  const aliasWords = said === 'alias';
  const otherPlatform = (hint && hint !== 'alias') || (said && said !== 'alias');
  const otherLayout = /\bBRAND\s*[:;]/i.test(all);
  const packingLabel = !otherPlatform && (hint === 'alias' || aliasWords || (!otherLayout && !!styleCodeIn(all.toUpperCase())));
  if (packingLabel) {
    // The NEW Alias slip (live 2026-12-10, "ORDER #361781952" top left, "SNEAKERS SKU", "DROP OFF
    // AT UPS BY"): the number sits right after a "#", with the logo read onto the same line
    // ("#361781952 dLias_") or the word ORDER cut off it ("ORD ER" / "$#361781952 daLlas_").
    for (const line of lines) {
      if (TRACKING_LINE.test(line)) continue;
      for (const m of line.matchAll(/(?<![A-Za-z0-9])#\s?([0-9OoIlSBQDZ|]{8,10})(?![A-Za-z0-9])/g)) {
        const n = fixDigits(m[1]);
        if (/^\d{8,10}$/.test(n)) add(n, null, 'order #', m[1]);
      }
    }
    // A Nike code of six digits and three ("849559 302", or IO9884 111 read as "109884 111") is
    // nine digits on a line of its own too. Live 2026-12-10: three labels were recorded twice,
    // once under their order number and once under their own SKU. It is the SKU, not a second
    // order, when it sits under the "SKU" caption or the label has already given a number.
    const skuCaption = (l) => /^(?:\S+ )?[S5]KU$/i.test(l || '');
    const spacedCode = (l) => /^[|\s]*\d{6}[ -]\d{3}$/.test(l);
    const cands = [];
    lines.forEach((line, i) => {
      let t = fixDigits(line.replace(/[|.,;:'"`]+$/g, '').replace(/^[|.,;:'"`]+/g, '').trim()).replace(/\s/g, '');
      if (/^\d+\/\d+$/.test(t) && t.length >= 9 && t.length <= 10) t = t.replace('/', '7');
      // An Alias number may be 8 digits (57495138). Alone on a line that is too little to go on —
      // but not right under a caption ending in "#" ("ORDER #" read as "DRDFR #", row #117).
      if (/^\d{8}$/.test(t) && /#\s*$/.test(lines[i - 1] || '')) add(t, null, 'order #', line);
      if (/^\d{9,10}$/.test(t)) cands.push({ t, line, code: spacedCode(fixLine(line)), underSku: skuCaption(lines[i - 1]) || (/^[|=\]\[]+$/.test(lines[i - 1] || '') && skuCaption(lines[i - 2])) });
    });
    const numbered = found.size > 0 || cands.some((c) => !c.code);
    for (const c of cands) if (!(c.code && (c.underSku || numbered))) add(c.t, null, 'label', c.line);
  }
  const orders = [...found.values()].map((o) => ({ ...o, platform: hint || o.platform || null }));
  // A style code, size and name belong to the order only when the picture shows ONE order.
  const { sku, size, product, read } = orders.length === 1 ? slipDetails(all) : { sku: null, size: null, product: null };
  return orders.map((o) => ({ ...o, sku, size, product, ...(read ? { read } : {}) }));
}

// ── Stadium Goods: the slip number, against the slip numbers we hold ──────────────────
// The number under the barcode is small print. Live, 14 days to 2026-12-10: 15 of the 20 photos
// no number was read off were Stadium Goods slips, and on most the number WAS in the text, a
// character or two off: "AMAQ0394016" (Q for 0), "WALO00007826" (an O too many), "FAR02105283"
// (8 for 6). Slip numbers run in sequence, so a near number alone names a neighbour's order as
// often as this one — the SHOE on the slip is what tells them apart.
//   exact   the number as printed is one of ours (only one such number on the photo)
//   alike   only look-alike characters away (Q, O, D for 0 …), and exactly ONE of ours fits
//   near    one or two digits away — or a character too many in the read ("FAR021076156": which
//           one is not known) — and exactly ONE of ours within that distance carries the slip's
//           SKU (and not a different size) — flagged for a person to compare with the photo
// Anything else: no guess.
// Two style codes are "the same shoe" with their look-alikes folded: the slip's "IZ2563 133" reads
// as "122563 133" on every pass (rows #100, #152) and must still agree with our IZ2563-133.
const sgAlnum = (v) => digitLookalikes(String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
const sgSizeNum = (v) => { const m = /(\d{1,2}(?:[.,]5)?)/.exec(String(v || '')); return m ? Number(m[1].replace(',', '.')) : null; };
const hamming = (a, b) => { let d = 0; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) d += 1; return d; };
/** Every way the text prints something that could be a slip number → [{ raw, prefix, digits[], clean }]. */
export function sgSlipReads(text, prefixes) {
  const pre = [...new Set(prefixes || [])].filter((p) => /^[A-Z]{3}$/.test(p));
  if (!pre.length) return [];
  const re = new RegExp(`(?<![A-Z])(${pre.join('|')})((?:\\s?[0-9OQDILSBZ|]){7,10})(?![0-9])`, 'g');
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    // The fulfilment number ("SONDSS_CKRS00003620") is never the slip number; what stands beside it may be.
    const line = raw.toUpperCase().replace(/\S*CKR\S*/g, ' ');
    for (const m of line.matchAll(re)) {
      const run = m[2].replace(/\s/g, '');
      const d = digitLookalikes(run);
      if (!/^\d+$/.test(d)) continue;
      // Eight digits is the number; nine is one character too many (which one is not known).
      const digits = d.length === 8 ? [d] : d.length === 9 ? [...new Set([...d].map((_, i) => d.slice(0, i) + d.slice(i + 1)))] : [];
      if (digits.length) out.push({ raw: `${m[1]}${run}`, prefix: m[1], digits, clean: d.length === 8 && d === run });
    }
  }
  return out;
}
/** index = [{ number, shop, ref, lines:[{ style, size }] }] → { number, raw, how } or null. */
export function matchSgSlip(text, index, shoe = null) {
  const list = (index || []).filter((x) => /^[A-Z]{3}\d{8}$/.test(x.number || ''));
  const onFile = new Map(list.map((x) => [x.number, x]));
  const reads = sgSlipReads(text, list.map((x) => x.number.slice(0, 3)));
  if (!reads.length) return null;
  const exact = [...new Set(reads.filter((r) => r.clean).map((r) => r.prefix + r.digits[0]))];
  const exactHits = exact.filter((n) => onFile.has(n));
  if (exactHits.length === 1) return { number: exactHits[0], raw: exactHits[0], how: 'exact' };
  if (exactHits.length > 1) return null;          // two of our slips on one photo: not chosen between
  const forms = reads.flatMap((r) => r.digits.map((d) => ({ n: r.prefix + d, raw: r.raw, cut: r.digits.length > 1 })));
  const alike = [...new Map(forms.filter((f) => !f.cut && onFile.has(f.n)).map((f) => [f.n, f])).values()];
  if (alike.length > 1) return null;
  const s = shoe || slipDetails(text);
  const sku = sgAlnum(s.sku);
  // A look-alike read can land exactly on a NEIGHBOUR's number ("WALQ0011133" for WAL00011153 is
  // WAL00011133 once Q is a 0): where the slip's shoe was read and is not that order's, it isn't it.
  const sameShoe = (x) => (x.lines || []).some((l) => sgAlnum(l.style) === sku);
  if (alike.length === 1 && (!sku || sameShoe(onFile.get(alike[0].n)))) return { number: alike[0].n, raw: alike[0].raw, how: 'alike' };
  if (!sku) return null;                          // no shoe read: nothing to tell neighbours apart
  const size = sgSizeNum(s.size);
  const near = new Map();
  for (const x of list) {
    const f = forms.filter((y) => y.n.slice(0, 3) === x.number.slice(0, 3)).map((y) => ({ ...y, d: hamming(y.n, x.number) })).sort((a, b) => a.d - b.d)[0];
    if (!f || f.d > 2) continue;
    const lines = (x.lines || []).filter((l) => sgAlnum(l.style) === sku);
    if (!lines.length) continue;
    if (size != null && !lines.some((l) => sgSizeNum(l.size) == null || sgSizeNum(l.size) === size)) continue;
    near.set(x.number, f);
  }
  if (near.size !== 1) return null;
  const [[number, f]] = [...near];
  return { number, raw: f.raw, how: 'near' };
}

/** Guess the platform from the number's shape alone — for a number typed to the bot. */
export function platformFromNumber(v) {
  const n = cleanOrderNo(v);
  const byPattern = PLATFORMS.find((p) => p.pattern && p.pattern.test(n))?.key;
  if (byPattern) return byPattern;
  // SHEIN has no `pattern` (a typed SHEIN number is never flagged for its shape), but GS + 11-15
  // letters and digits is nobody else's.
  return /^GS[A-Z0-9]{11,15}$/.test(n) && sheinLike(n) ? 'shein' : null;
}

// ── Matching a read number to OUR orders (2026-11-12) ────────────────────────────────
// eBay orders (ebay_orders), SHEIN orders (shein_order_units) and pre-sell Alias / StockX
// sales (presell_sales) are ours, number and shoe. A number that matches one is CERTAIN, and
// the shoe comes from it. One that is a single OCR slip away from exactly one of them is put
// right — but only a LETTER read for a DIGIT or back (0/O, 1/I, 1/L, 5/S, 8/B, 2/Z, 6/G).
// Never digit for digit (1/7, 3/8): most Alias orders are not in our records, so a CORRECT
// read of one of those could otherwise be "corrected" onto a neighbouring real order — and
// the wrong order cancelled.
// The pairs and the bounded generator live in ocrNormalize.js (`CONFUSABLE`, `candidateKeys`).
/** Every key one confusable character away from this one (the key itself not included). */
export function confusableKeys(v) {
  const k = orderKey(v);
  return k ? candidateKeys(k, { maxSwaps: 1, cap: 400 }) : [];
}

// A LONG LETTERS-AND-DIGITS number (SHEIN "GSU19K45B000Q2R", StockX "06-B1P9GP5N4H") read off a
// phone photo comes back with several look-alikes swapped at once — measured on a real SHEIN
// slip: "GSUT9K45BO00O2R", three characters off, every one a look-alike. `canonKey` folds each
// family of look-alikes onto one character (0 O Q D → 0 · 1 I L T → 1 · 5 S → 5 · 8 B → 8 ·
// 2 Z → 2 · 6 G → 6), so the read and the real number come out the same. Digits are never
// folded onto each other, so a digits-only number (Alias) is its own canon and nothing changes
// for it — the rule above about never correcting digit for digit still holds.
const CANON = { O: '0', Q: '0', D: '0', I: '1', L: '1', T: '1', S: '5', B: '8', Z: '2', G: '6' };
export function canonKey(v) {
  const k = orderKey(v);
  return k ? k.replace(/[OQDILTSBZG]/g, (c) => CANON[c]) : null;
}

/**
 * The read number against our orders. `known` = [{ key, order_id, platform, source, lines }]
 * (whatever the lookup found for this number and its confusable neighbours). A platform the
 * sender named limits it to that platform's orders. → { order, corrected } or null.
 * Exact beats near; near only when exactly ONE order is that close.
 */
export function matchOurOrder(read, platform, known) {
  const k = orderKey(read);
  if (!k) return null;
  const mine = (known || []).filter((o) => !platform || o.platform === platform);
  const exact = mine.find((o) => o.key === k);
  if (exact) return { order: exact, corrected: false };
  const near = new Set(confusableKeys(k));
  const close = [...new Map(mine.filter((o) => near.has(o.key)).map((o) => [o.key, o])).values()];
  if (close.length === 1) return { order: close[0], corrected: true };
  if (close.length > 1) return null;
  // Several look-alikes off at once: the same number once the look-alikes are folded together.
  // Only a number with letters in it can differ that way; exactly ONE order, or no guess.
  if (!/[A-Z]/.test(k)) return null;
  const ck = canonKey(k);
  const same = [...new Map(mine.filter((o) => canonKey(o.key) === ck).map((o) => [o.key, o])).values()];
  return same.length === 1 ? { order: same[0], corrected: true } : null;
}

const sizeNum = (v) => { const m = /(\d{1,2}(?:\.5)?)/.exec(String(v ?? '').replace(/^US\s*[MW]?\s*/i, '')); return m ? m[1] : ''; };
/**
 * The shoe from one of our orders. One line → that line. Several (an eBay order of two
 * pairs) → the line the photo's SKU / size points at; else every line, joined — never a
 * guess at which one.
 */
export function detailsFromOrder(order, read = {}) {
  const lines = (order?.lines || []).filter((l) => l && (l.name || l.sku || l.size));
  if (!lines.length) return null;
  const pick = (l) => ({ product: l.name || null, sku: l.sku || null, size: l.size || null });
  if (lines.length === 1) return pick(lines[0]);
  const rk = orderKey(read.sku); const rs = sizeNum(read.size);
  const hit = lines.filter((l) => (!rk || orderKey(l.sku) === rk) && (!rs || sizeNum(l.size) === rs));
  if ((rk || rs) && hit.length === 1) return pick(hit[0]);
  const join = (k) => [...new Set(lines.map((l) => l[k]).filter(Boolean))].join(' + ') || null;
  return { product: join('name'), sku: join('sku'), size: join('size') };
}

/** The style code in a SKU or a title ("DD1391-100", "CZ1884 010") → "DD1391-100", else null. */
export function styleIn(v) {
  const s = STYLE_CODE.exec(String(v ?? '').toUpperCase());
  return s ? cleanSku(`${s[1]}-${s[2]}`) : null;
}

/**
 * What follows a typed number: "/alias 206557037 DD1391-100 9.5 customer asked" →
 * { sku: 'DD1391-100', size: '9.5', reason: 'customer asked' }. A size is taken only after a
 * style code, written "size 9.5" / "US 9.5", or standing first ("206557037 9.5") — "called 2
 * times" is not a size 2.
 */
export function typedDetails(rest) {
  let t = ` ${String(rest ?? '').trim()} `;
  let sku = null; let size = null;
  const s = STYLE_CODE.exec(t.toUpperCase());
  if (s) { sku = cleanSku(`${s[1]}-${s[2]}`); t = `${t.slice(0, s.index)} ${t.slice(s.index + s[0].length)}`; }
  const sizeRe = sku || /^\s\d{1,2}(?:\.5)?[MWYC]?(?=[\s,;]|$)/i.test(t)
    ? /\s(?:size\s*)?(?:US\s*)?([MW]\s*)?(\d{1,2}(?:\.5)?)([MWYC])?(?=[\s,;]|$)/i
    : /\s(?:size\s*|US\s*)([MW]\s*)?(\d{1,2}(?:\.5)?)([MWYC])?(?=[\s,;]|$)/i;
  const z = sizeRe.exec(t);
  if (z && Number(z[2]) >= 1 && Number(z[2]) <= 22) {
    size = `${z[1] ? `${z[1].trim().toUpperCase()} ` : ''}${z[2]}${z[3] ? z[3].toUpperCase() : ''}`;
    t = `${t.slice(0, z.index)} ${t.slice(z.index + z[0].length)}`;
  }
  const reason = t.replace(/\s+/g, ' ').trim().replace(/^[-–:,]\s*/, '').replace(/[\s,;:–-]+$/, '').trim() || null;
  return { sku, size, reason };
}

// Where a row's shoe details came from (cancellations.details_from, comma-separated).
export const DETAILS_FROM = {
  ebay: 'our eBay order', shein: 'our SHEIN order', presell: 'our pre-sell sale', shopify: 'our Shopify order',
  label: 'the photo', catalogue: 'our catalogue (by SKU)', typed: 'typed', edited: 'edited by hand',
};
export const detailsFromLabel = (v) => String(v || '').split(',').map((k) => DETAILS_FROM[k.trim()] || k.trim()).filter(Boolean).join(' + ');

// ── The bot's answer: ONE message per batch of photos, as a reply to the first ─────────
// What each row needs from a person (2026-11-20), and how the summary is LAID OUT (2026-11-26):
//   OK      nothing — both reads agreed, or it is one of OUR orders
//   CHECK   compare with the photo — the reads disagreed, a third read decided, only one read
//           worked, a character was put right, or the number doesn't look like the platform's
//   MISSED  no order number came off that photo (or the photo wasn't saved)
// The first live batch (22 photos, 2026-11-25) came back as a wall: the same two-line
// explanation on each of seven missed photos, the rows that needed a person at the bottom,
// and no totals. So now: the totals first, then what needs someone (❌ missed — ONE block per
// reason, listing its photos — then ⚠️ check), then what is fine (✅ per platform). Every
// order number comes first on its line, in <code> (one tap copies it in Telegram — it is
// pasted into a marketplace next), then SKU · size · the name cut short. It is HTML:
// everything that came off a label is escaped (`esc`), and every sender sets parse_mode.
//   18 photos · 9 recorded · 2 to check · 7 need a number
//
//   ❌ <b>No order number · Stadium Goods · 7 photos</b>
//   Photos 1, 2, 3, 4, 5, 7, 9
//   The order number is the barcode, and it can't be read at this size. …
//   Each is sent back below: reply to it with the number.
//
//   ⚠️ <b>Check 2</b>
//   <code>176889923</code> · Alias · DQ4071-001 · 9.5 · reads disagreed
//
//   ✅ <b>Alias · 7</b>
//   <code>732100455</code> · HQ7901-602 · 9.5W · Nike V5 RNR Burgundy Crush…
//
//   Fix on the page: https://…/cancellations
const CHECK_WHY = [
  ['reads_disagree', 'reads disagreed'], ['unchecked', 'only one read worked'], ['tie_break', 'a third read decided'],
  ['unclear', 'hard to read'], ['low_confidence', 'the reader was not sure'],
  ['short_number', 'number looks too short'], ['format', "doesn't look like this platform's numbers"],
  // 'platform_guess' is NOT here: a slip that says GOAT or STADIUM GOODS is that marketplace's
  // (the flag stays on the row, for the record). Owner, 2026-11-25: a clean read is [OK].
  ['not_in_shopify', 'not found in our orders'],
];
/**
 * What a recorded row needs from a person → { tag: 'OK' | 'CHECK' | 'MISSED', why }.
 * A row matched to one of our own orders carries no reader flags (flagsFor is called without
 * the read), so it is OK unless a character had to be put right to match it (`read_as`).
 */
export function rowStatus(r) {
  if (!r?.order_number) return { tag: 'MISSED', why: null };
  if (r.read_as) return { tag: 'CHECK', why: `read as ${r.read_as}` };
  const flags = Array.isArray(r.flags) ? r.flags : [];
  const hit = CHECK_WHY.find(([k]) => flags.includes(k));
  return hit ? { tag: 'CHECK', why: hit[1] } : { tag: 'OK', why: null };
}
/**
 * Raw vs recorded, for the page: one line per field the reader's characters were changed on —
 * "Order number: read “1O6557037” → recorded “106557037” (…)". An entry is shown only while
 * the row still holds the value it explains (a person's later edit retires it).
 */
export function ocrLines(row) {
  const o = row?.ocr;
  if (!o || typeof o !== 'object') return [];
  const same = (a, b) => orderKey(a) === orderKey(b);
  const size = String(row.size || '').replace(/^US\s*[MW]?\s*/i, '').replace(/[A-Z]+$/i, '');
  return [
    o.order_number && same(o.order_number.value, row.order_number) ? auditLine('Order number', o.order_number) : '',
    o.sku && same(o.sku.value, row.sku) ? auditLine('SKU', o.sku) : '',
    o.size && same(o.size.value, size) ? auditLine('Size', o.size) : '',
  ].filter(Boolean);
}
/** The same message with its tags taken out — what is sent if Telegram ever refuses the HTML. */
export const plainFromHtml = (html) => String(html ?? '').replace(/<\/?(?:b|code)>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// ── A Stadium Goods order has three numbers (2026-11-28) ─────────────────────────────
// The slip prints one (FAR02077816 — the row's order number); Shopify has the other two: its
// own order name (#34788) and Stadium Goods' order number (CK5191830247). Stadium Goods tracks
// a cancellation by the Shopify name and the slip number together, so that pair is what is
// shown, copied and sent: "#34788 | FAR02077816". The two Shopify-side numbers are kept on
// the row in `platform_ref` as "shop|ref" (the column the old review flow left unused).
export const refText = (shop, ref) => (shop || ref ? `${shop || ''}|${ref || ''}` : null);
export function refParts(v) {
  const [shop, ref] = String(v || '').split('|');
  return { shop: shop ? (shop.startsWith('#') ? shop : `#${shop}`) : null, ref: ref || null };
}
/** The number as it is told to the platform. Stadium Goods with its Shopify order known: both. */
export function numberShown(r) {
  const n = String(r?.order_number ?? '').replace(/^#+/, '');
  const { shop } = refParts(r?.platform_ref);
  return r?.platform === 'sg' && shop && n ? `${shop} | ${n}` : n;
}
/** Text off a label, a name, a note → safe inside Telegram HTML. */
export const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const NAME_MAX = 28;
const shortName = (v) => { const t = String(v || '').trim(); return t.length > NAME_MAX ? `${t.slice(0, NAME_MAX - 1).trimEnd()}…` : t; };
/** One recorded order: the number (tap to copy), then SKU · size · name. `platform` = say whose it is (the ⚠️ block mixes them). */
export function orderLine(r, { platform = false } = {}) {
  const s = rowStatus(r);
  const shoe = [r.sku, r.size ? shortSize(r.size) : null, r.product ? shortName(r.product) : null].filter(Boolean);
  const bits = [
    `<code>${esc(numberShown(r))}</code>`,
    platform ? (platformLabel(r.platform) || 'No platform') : null,
    ...(shoe.length ? shoe : ['no shoe details']),
    r.by_tracking ? 'found by its tracking number' : null,
    s.why,
  ];
  return bits.filter(Boolean).map((x, i) => (i === 0 ? x : esc(x))).join(' · ');
}
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sentence = (v) => { const t = String(v || '').trim(); return t ? `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : ''; };
/**
 * `photos` = [{ n, rows, dupes:[{ order_number, existing:{ id, sent_by } }], error, why, sentBack }]
 * in the order they were sent (n = 1-based position; null for a typed number; sentBack = the
 * photo is sent back for a reply). `link` = where the Cancellations page is; it is added only
 * when something needs a person. → Telegram HTML. `batchReplyNeedsLook(photos)` says whether
 * anything does.
 */
export function batchReplyNeedsLook(photos) {
  return (photos || []).some((p) => p.error || (p.rows || []).some((r) => rowStatus(r).tag !== 'OK'));
}
export function batchReplyText(photos, { link = null } = {}) {
  const list = photos || [];
  const ok = []; const check = []; const dup = []; const errors = [];
  const missed = new Map();   // "platform|why" → { platform, why, photos: [n], back }
  for (const p of list) {
    const where = p.n ? String(p.n) : null;
    if (p.error) { errors.push({ where, error: p.error }); continue; }
    for (const r of p.rows || []) {
      if (r.order_number) (rowStatus(r).tag === 'OK' ? ok : check).push(r);
      else {
        const k = `${r.platform || ''}|${p.why || ''}`;
        if (!missed.has(k)) missed.set(k, { platform: r.platform || null, why: p.why || null, photos: [], count: 0, back: false });
        const g = missed.get(k);
        g.count += 1; if (where) g.photos.push(where); if (p.sentBack) g.back = true;
      }
    }
    for (const d of p.dupes || []) dup.push(d);
  }
  const nMissed = [...missed.values()].reduce((n, g) => n + g.count, 0);
  const build = (maxOk) => {
    const out = [];
    const block = (lines) => { if (out.length) out.push(''); out.push(...lines); };
    // The totals — once there is more than one photo to total.
    if (list.length > 1) {
      block([[plural(list.length, 'photo'), `${ok.length + check.length} recorded`, check.length ? `${check.length} to check` : null,
        nMissed ? `${nMissed} need${nMissed === 1 ? 's' : ''} a number` : null, errors.length ? `${errors.length} not saved` : null,
        dup.length ? `${dup.length} already logged` : null].filter(Boolean).join(' · ')]);
    }
    for (const g of missed.values()) {
      const lines = [`❌ <b>${esc(['No order number', isPlatform(g.platform) ? platformLabel(g.platform) : null, plural(g.count, 'photo')].filter(Boolean).join(' · '))}</b>`];
      if (g.photos.length) lines.push(`${g.photos.length === 1 ? 'Photo' : 'Photos'} ${g.photos.join(', ')}`);
      if (g.why) lines.push(esc(sentence(g.why)));
      lines.push(g.back ? (g.count === 1 ? 'It is sent back below: reply to it with the number.' : 'Each is sent back below: reply to it with the number.')
        : 'Type the number on the Cancellations page, or send the photo again.');
      block(lines);
    }
    for (const e of errors) block([`❌ <b>Not saved${e.where ? ` · Photo ${e.where}` : ''}</b>`, `${esc(sentence(e.error))} Send it again.`]);
    if (check.length) block([`⚠️ <b>Check ${check.length}</b>`, ...check.map((r) => orderLine(r, { platform: true }))]);
    for (const k of [...PLATFORMS.map((x) => x.key), null]) {
      const mine = ok.filter((r) => (k == null ? !isPlatform(r.platform) : r.platform === k));
      if (!mine.length) continue;
      const shown = mine.slice(0, maxOk);
      block([`✅ <b>${esc(k ? platformLabel(k) : 'No platform')} · ${mine.length}</b>`, ...shown.map((r) => orderLine(r)),
        ...(mine.length > shown.length ? [`…and ${mine.length - shown.length} more, on the page`] : [])]);
    }
    if (!ok.length && !check.length && !nMissed && !errors.length) block([dup.length ? 'Nothing new recorded.' : 'No orders recorded yet.']);
    if (dup.length) {
      block(dup.map((d) => `↩️ <code>${esc(d.order_number)}</code> already logged as #${esc(d.existing?.id)}${d.existing?.sent_by ? ` by ${esc(d.existing.sent_by)}` : ''}`));
    }
    if ([...ok, ...check].some((r) => !isPlatform(r.platform))) block(['Tip: send the platform first — e.g. /alias, then the photos.']);
    if (batchReplyNeedsLook(list)) block([link ? `Fix on the page: ${esc(link)}` : 'Fix on the Cancellations page.']);
    return out.join('\n');
  };
  // Telegram takes 4,096 characters: what is fine is what gets cut short, never what needs someone.
  for (const maxOk of [Infinity, 25, 12, 5, 0]) {
    const text = build(maxOk);
    if (text.length <= 3900) return text;
    if (maxOk !== 0) continue;
    // Still too long with every ✅ row folded away (a hundred rows to check): cut at a LINE —
    // each line closes its own tags, so what is sent is still valid HTML.
    const kept = []; let len = 0;
    for (const line of text.split('\n')) { if (len + line.length + 1 > 3800) break; kept.push(line); len += line.length + 1; }
    return `${kept.join('\n')}\n…the rest is on the page`;
  }
  return '';
}

// ── The page: EST days ───────────────────────────────────────────────────────────────
export const addDaysYmd = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const CX_PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['day', 'Pick a day'], ['range', 'Date range'], ['all', 'All time']];
const isYmd = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
/** A period on the page → the EST days it covers, { from, to } (null = open). `today` = estToday(). */
export function periodDays(period, today, a = '', b = '') {
  if (period === 'yesterday') { const y = addDaysYmd(today, -1); return { from: y, to: y }; }
  if (period === '7' || period === '30') return { from: addDaysYmd(today, -(Number(period) - 1)), to: today };
  if (period === 'day') return isYmd(a) ? { from: a, to: a } : { from: today, to: today };
  if (period === 'range') {
    const f = isYmd(a) ? a : null; const t = isYmd(b) ? b : null;
    return f && t && f > t ? { from: t, to: f } : { from: f, to: t };
  }
  if (period === 'all') return { from: null, to: null };
  return { from: today, to: today };
}

// The export: what was recorded, in the order it was sent.
const when = (t) => (t ? `${estDate(t)} ${estTime(t)}` : '');
const CSV_COLS = [
  ['sent', 'Sent (EST)'], ['platform', 'Platform'], ['order_number', 'Order number'], ['product', 'Shoe'], ['sku', 'SKU'],
  ['size', 'Size'], ['sent_by', 'Sent by'], ['reason', 'Reason'], ['details', 'Details from'], ['note', 'Note'],
  ['submitted', 'Sent to platform (EST)'], ['submitted_by', 'Sent to platform by'],
  ['shop_order', 'Shopify order'], ['platform_order', 'Platform order number'], ['id', 'ID'],
];
export function cancellationsCsv(rows) {
  return toCsv(CSV_COLS, (rows || []).map((r) => ({
    ...r, platform: platformLabel(r.platform), sent: when(r.created_at), submitted: when(r.submitted_at), details: detailsFromLabel(r.details_from),
    shop_order: refParts(r.platform_ref).shop || '', platform_order: refParts(r.platform_ref).ref || '',
  })));
}

// ── The end-of-shift message (Telegram /msg, /msgall) ────────────────────────────────
// What gets pasted to each platform:
//   Alias
//   Please cancel the following order(s):
//   #206557037 - CZ1884-010 size 8.5
// A row with no order number can't be asked for — it's counted, not listed.
const shortSize = (v) => String(v ?? '').trim().replace(/^US\s*/i, '').replace(/^M\s+/i, '').trim();
export function cancelLine(r) {
  const what = [r.sku, r.size ? `size ${shortSize(r.size)}` : ''].filter(Boolean).join(' ');
  const n = numberShown(r);
  return `${n.startsWith('#') ? '' : '#'}${n}${what ? ` - ${what}` : ''}`;
}
export function cancelMessage(platform, rows) {
  const mine = (rows || []).filter((r) => r.platform === platform && r.order_number);
  if (!mine.length) return null;
  return [platformLabel(platform), 'Please cancel the following order(s):', ...mine.map(cancelLine)].join('\n');
}
/** Every platform with rows, in PLATFORMS order, one block each. */
export function cancelMessageAll(rows) {
  return PLATFORMS.map((p) => cancelMessage(p.key, rows)).filter(Boolean).join('\n\n') || null;
}
/** Per platform: how many can be listed, and how many still have no number / no platform. */
export function dayCounts(rows) {
  const by = {};
  for (const p of PLATFORMS) by[p.key] = 0;
  let noNumber = 0; let noPlatform = 0;
  for (const r of rows || []) {
    if (!r.order_number) noNumber += 1;
    else if (!by[r.platform] && by[r.platform] !== 0) noPlatform += 1;
    else by[r.platform] += 1;
  }
  return { by, noNumber, noPlatform };
}
