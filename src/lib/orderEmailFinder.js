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

// Nike's store order number: T0 and 13 letters or digits (T09000000CY7BE8, T0Y000000E9C7PB).
const NIKE_ORDER = /T0[0-9A-Z]{13}/;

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

// ---- date filter: EST days → exact moments -------------------------------------------------
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const EST_HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' });
/** Midnight EST at the start of that day, as a Date (EST or EDT, whichever the day is in). */
export function estMidnight(ymd) {
  if (!YMD.test(String(ymd || ''))) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  for (const h of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, d, h));
    if (EST_HOUR.format(t) === '00') return t;
  }
  return new Date(Date.UTC(y, m - 1, d, 5));
}
/**
 * "From" and "To" days (EST, both included, either may be blank) → { since, before } as Dates:
 * since = midnight EST of From; before = midnight EST of the day AFTER To. A To before From is
 * swapped. Blank or unreadable → null on that side.
 */
export function estDayWindow(from, to) {
  let a = YMD.test(String(from || '')) ? from : '';
  let b = YMD.test(String(to || '')) ? to : '';
  if (a && b && b < a) [a, b] = [b, a];
  let before = null;
  if (b) {
    const [y, m, d] = b.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    before = estMidnight(next.toISOString().slice(0, 10));     // a UTC calendar date, not a clock reading
  }
  return { since: a ? estMidnight(a) : null, before, from: a, to: b };
}
