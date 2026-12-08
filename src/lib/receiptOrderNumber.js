// The order / transaction number off a receipt (docs/context/buy-cart.md → "The receipt finds its
// own email"). Every reader of an uploaded receipt hands back the number when the receipt prints
// one, and the buying request then looks for the shop's own email by it — an email is exact, a
// photo is a reading.
//
// Only a LABELLED number counts ("Order #", "Transaction ID", "Confirmation Number"): a bare run
// of digits on a receipt is as likely a store number, a barcode or a phone number, and searching
// a mailbox for one of those finds the wrong email.

/** A value that can be an order number, tidied — or null. */
export function cleanOrderNumber(v) {
  const s = String(v ?? '').trim().replace(/^[#:\s]+/, '').replace(/[.,;:)\]]+$/, '').toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{4,39}$/.test(s)) return null;           // 5–40, letters / digits / dashes
  if ((s.match(/\d/g) || []).length < 4) return null;               // "TOTAL", "SUMMARY", "DATE-1"
  if (/^\d{1,2}-\d{1,2}-\d{2,4}$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s)) return null;   // a date
  return s;
}

// Most specific first: an "order" number is what the shop's email is filed under; a till's
// transaction number is the next best thing.
const LABELS = [
  /\border\s*(?:number|num|no|id|#)\s*[.:#]*\s*([A-Z0-9][A-Z0-9-]{4,39})/i,
  /\border\s*[:#]+\s*([A-Z0-9][A-Z0-9-]{4,39})/i,
  /\bconfirmation\s*(?:number|no|code|#)?\s*[.:#]*\s*([A-Z0-9][A-Z0-9-]{4,39})/i,
  /\btrans(?:action)?\.?\s*(?:number|no|id|#)\s*[.:#]*\s*([A-Z0-9][A-Z0-9-]{4,39})/i,
  /\btrans(?:action)?\s*[:#]+\s*([A-Z0-9][A-Z0-9-]{4,39})/i,
];

/** The number a receipt's text prints, or null. `ORDER | x` (the paste format) wins. */
export function orderNumberFromText(text) {
  const t = String(text || '');
  const fmt = t.match(/^[\s>*•\-–]*ORDER(?:\s*(?:NUMBER|NO|#))?\s*\|\s*(.+)$/im);
  if (fmt) { const n = cleanOrderNumber(fmt[1]); if (n) return n; }
  for (const re of LABELS) {
    for (const m of t.matchAll(new RegExp(re.source, 'gi'))) {
      const n = cleanOrderNumber(m[1]);
      if (n) return n;
    }
  }
  return null;
}

// Long enough that it will not match an unrelated email by accident. A shorter number can still
// be typed and searched by hand — the person then sees which email was read.
export const AUTO_FIND_MIN = 6;
