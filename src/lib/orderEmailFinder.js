// Order Email Finder — the pure half (docs/context/order-email-finder.md).
//
// What is typed or scanned → the words to ask the mailboxes for, in the order to try them.
// A handheld scanner and the camera both hand over the barcode's text as it is; a receipt's
// barcode may hold the order number alone or with more around it, so the whole text is asked
// first and a store order number found INSIDE it is asked second.

// Control characters a scanner can send (a GS1 group separator, a trailing CR) and the spaces
// around the text. Inner spaces are kept: a typed search may be several words.
export function cleanScan(raw) {
  // eslint-disable-next-line no-control-regex
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
}

// Nike's store order number: T, 8 digits, 6 letters or digits (T09000000CY7BE8).
const NIKE_ORDER = /T\d{8}[0-9A-Z]{6}/;

/** The terms to search for, most exact first. Never empty unless the input is under 3 characters. */
export function searchTerms(raw) {
  const whole = cleanScan(raw);
  if (whole.length < 3) return [];
  const terms = [whole];
  const nike = whole.toUpperCase().match(NIKE_ORDER);
  if (nike && nike[0] !== whole.toUpperCase()) terms.push(nike[0]);
  return terms;
}

/** An email's text cut at every place `term` appears: [{ text, hit }] (case ignored). */
export function markTerm(text, term) {
  const s = String(text ?? '');
  const t = String(term ?? '');
  if (!t) return [{ text: s, hit: false }];
  const out = [];
  const low = s.toLowerCase();
  const needle = t.toLowerCase();
  let at = 0;
  for (;;) {
    const i = low.indexOf(needle, at);
    if (i < 0) break;
    if (i > at) out.push({ text: s.slice(at, i), hit: false });
    out.push({ text: s.slice(i, i + t.length), hit: true });
    at = i + t.length;
  }
  if (at < s.length || !out.length) out.push({ text: s.slice(at), hit: false });
  return out;
}
