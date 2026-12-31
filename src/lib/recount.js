// Full warehouse recount — the rules, in one place (docs/context/recount.md).
//
// The count on the floor (owner, 2026-12-15, after the warehouse said scanning the shelf
// does not help them): pick WHERE you are counting, then scan the STICKER on every pair —
// always the sticker first.
//   · NEW STOCK = the sticker already belongs to a pair → the screen shows that shoe and
//     size, and the counter MUST tap "Same shoe, same size" (counted) or "Different shoe or
//     size" (old sticker off, new one on — owner, 2026-11-30). The check is by eye and it is
//     mandatory; no box barcode is asked for.
//   · OLD STOCK = a blank 1ID roll sticker put on an old pair → the screen asks for the box
//     barcode (UPC), and the pair is made on THAT sticker and counted.
// A box barcode scanned before any sticker is refused. When the count is closed, every pair
// nobody scanned comes out of live stock.
//
// Pure functions only — the server (api/_lib/db.js, api/recount/*) and the screen
// (src/screens/Recount.jsx) both read these, so they cannot disagree about a rule.
import { skuCodes } from './sku.js';
import { sizeKey } from './shopifyCheck.js';

// The count never puts a pair on a shelf and never takes one off: it says the pair is HERE
// (items.recount_site). The one status it changes: a Missing pair that turns up is back,
// and nobody knows its shelf yet. Everything else keeps its status (In Stock keeps its
// shelf; pre-sold, held for an issue, no box, a custom tag stay what they were).
export const RECOUNT_STATUS_CHANGE = { missing: 'needs_shelf' };
// A pair made at the count (old stock, or a new sticker) has no shelf yet.
export const RECOUNT_NEW_PAIR_STATUS = 'needs_shelf';

// Closing a count takes out every live pair nobody scanned. These are already not live
// stock, or cannot wear a sticker to scan, so closing leaves them alone.
// `pre_sold` (2026-12-16): a pair sold before it landed is tied to a marketplace order. On
// 2026-12-15 a close took 727 of them out, and a pair that is out drops off the pre-sell
// worklist and its release, so the order stalls. A pre-sold pair that IS scanned is counted
// like any other; one that is not scanned stays pre-sold.
export const RECOUNT_CLOSE_SKIP_STATUSES = ['sold', 'shipped', 'used', 'missing', 'returned', 'box_swap', 'pre_sold'];
/**
 * May this count be closed, and how hard must the admin confirm? (2026-12-16: on 2026-12-15 a
 * count was closed 39 seconds after it started with nothing scanned, and 21,438 pairs went
 * out of stock on typing CLOSE.) Pure - the server enforces it, the screen shows the same.
 *   blocked     a sentence: the close is refused (nothing has been counted)
 *   needNumber  true when the pairs counted are under RECOUNT_CLOSE_SURE_SHARE of everything
 *               in scope: the admin must also TYPE the number of pairs that will come out
 *   share       counted / (counted + not scanned), 0..1
 * No minimum share blocks a close: the owner expects a large part of the system's stock to be
 * gone, so a low share can be the truth. It must only never happen by accident.
 */
export const RECOUNT_CLOSE_SURE_SHARE = 0.9;
export function closeCheck({ counted = 0, remaining = 0 } = {}) {
  const c = Math.max(0, Number(counted) || 0); const r = Math.max(0, Number(remaining) || 0);
  const share = c + r ? c / (c + r) : 1;
  if (c === 0 && r > 0) return { blocked: 'Nothing has been counted yet. A count with no pairs scanned cannot be closed.', needNumber: false, share };
  return { blocked: null, needNumber: r > 0 && share < RECOUNT_CLOSE_SURE_SHARE, share };
}

// Empty shoe boxes are stock rows too (kind 'boxes'). They are not pairs.
export const RECOUNT_SKIP_KINDS = ['boxes'];

// Why a pair got a new sticker. The keys are stored (recount_scans.reason).
export const NEW_STICKER_REASONS = {
  no_sticker: 'No sticker on the pair',   // counts before 2026-12-15 (box scanned first); nothing makes it now
  wrong_sticker: 'Sticker was on the wrong shoe or size',
  duplicate_sticker: 'A second pair wearing the same sticker',
  shipped_on_shelf: 'Our record said shipped, but the pair is on the shelf',
  not_in_system: 'Sticker not in the system',
  old_stock: 'Old stock: sticker had no shoe',
  sold_other: 'The sticker belongs to a sold or shipped pair of another shoe',
};
// "Old stock" on the Progress tab: pairs the system did not hold before this count — a blank
// sticker put on an old pair (`no_sticker` = the same thing in rows from before 2026-12-15).
// Every other counted pair is "new stock": it already wore a sticker of ours.
export const OLD_STOCK_REASONS = ['old_stock', 'no_sticker'];
// A scanned sticker waits on the server for its answer (recount_pending). How long: long
// enough for a slow counter to find the box and a fresh sticker; after that the scan is
// logged as never answered and the sticker has to be scanned again.
export const RECOUNT_PENDING_MINUTES = 15;
// What the sticker scan must have found for a pair to be MADE for this reason. `no_sticker`
// is not here: nothing makes it any more (the key above is kept for old rows).
export const ADD_REASON_NEEDS = {
  old_stock: 'blank', wrong_sticker: 'check', duplicate_sticker: 'already', shipped_on_shelf: 'shipped', not_in_system: 'gone', sold_other: 'sold_other',
};
// Only this one retires the old sticker's record: the others either have no record
// (no sticker, not in the system) or the record belongs to another pair (duplicate, shipped).
export const retiresOldSticker = (reason) => reason === 'wrong_sticker';

const codeKey = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const upcKey = (u) => String(u || '').replace(/\D/g, '').replace(/^0+/, '');

// The same barcode? Leading zeros aside (a UPC-A read as EAN-13 gains one).
export const sameUpc = (a, b) => !!upcKey(a) && upcKey(a) === upcKey(b);

// Do the two SKU strings name the same shoe? Any shared style code counts: a re-released
// shoe carries two codes in one field ("315122-111/CW2288-111") and its box prints one.
export function sameSku(a, b) {
  const A = new Set(skuCodes(a).map(codeKey).filter(Boolean));
  return skuCodes(b).some((c) => A.has(codeKey(c)));
}
// "9", "US 9" and "9 " are one size; "9" and "9W" are not.
export const sameSize = (a, b) => !!sizeKey(a) && sizeKey(a) === sizeKey(b);

/**
 * Which shoe and size a box is, from what each source said (owner, 2026-12-31: the catalogue
 * first, our own records after it).
 *   catalogue  { sku, size, name, image, via }  Nike, then StockX, then our Railway server
 *   own        { sku, size, name, image }       the pairs we hold with this barcode (unanimous)
 *   alias      { sku, name, image }             names the shoe, never the size
 * - The catalogue names shoe AND size: that is the box. When our own pairs have the SAME size
 *   under another style code, our code is kept (one shoe, two codes: the pairs stay together).
 *   When our own pairs have ANOTHER size, the catalogue wins and `ownSays` carries ours.
 * - Otherwise our own pairs; then a catalogue answer with no size; then Alias.
 */
export function boxFromSources({ catalogue = null, own = null, alias = null } = {}) {
  const c = catalogue?.sku ? catalogue : null;
  const o = own?.sku && own?.size ? own : null;
  if (c?.size) {
    const box = { sku: c.sku, size: c.size, name: c.name || o?.name || null, image: c.image || o?.image || null, via: c.via || 'catalogue' };
    if (o && sameSize(o.size, c.size)) return { ...box, sku: o.sku, name: o.name || box.name, image: o.image || box.image, gender: o.gender || null };
    if (o) return { ...box, ownSays: { sku: o.sku, size: o.size } };
    return box;
  }
  if (o) return { sku: o.sku, size: o.size, name: o.name || null, image: o.image || null, gender: o.gender || null, via: 'stock' };
  if (c) return { sku: c.sku, size: null, name: c.name || null, image: c.image || null, via: c.via || 'catalogue' };
  if (alias?.sku) return { sku: alias.sku, size: null, name: alias.name || null, image: alias.image || null, via: 'alias' };
  return null;
}

/**
 * What a scanned sticker is, for this count. `item` = the items row (with `kind` from its
 * batch) or null when no pair wears that number.
 *   check       a live pair not counted yet — show it; a person says same or different
 *   already     counted earlier in this count
 *   sold        sold and waiting to ship — it stays for the picker, it is not counted
 *   shipped     our record says it left; the pair in hand gets a new sticker
 *   not_a_pair  an empty shoe box, or a pair waiting for a box swap
 *   gone        no pair wears this number (see stickerWithNoPair)
 */
export function stickerStateForCount(item, recountId) {
  if (!item) return 'gone';
  // (A box-swap pair IS counted since 2026-12-23: the counter confirms whether its box swap is done.)
  if (RECOUNT_SKIP_KINDS.includes(item.kind) || item.status === 'used') return 'not_a_pair';
  if (item.status === 'sold') return 'sold';
  if (item.status === 'shipped') return 'shipped';
  if (recountId != null && String(item.recount_id ?? '') === String(recountId)) return 'already';
  return 'check';
}

/**
 * A sticker no pair wears. `stock` = its vin_stock state ('available' | 'assigned' | 'void' |
 * 'unknown'), `isRoll` = it is a pre-printed roll number (SBM-R-…).
 *   blank          one of our blank roll stickers: old stock — ask for the box barcode
 *   void           a roll sticker that was voided — take a fresh one
 *   not_in_system  a dated number, or a roll number that was used and removed: numbers are
 *                  never reused, so the pair gets a new roll sticker
 * A roll number vin_stock has never heard of counts as blank, as it does at intake.
 */
export function stickerWithNoPair(stock, isRoll) {
  if (!isRoll) return 'not_in_system';
  if (stock === 'void') return 'void';
  if (stock === 'assigned') return 'not_in_system';
  return 'blank';
}

// What counting does to a pair's status. A pair with no box is counted where it is and its
// place in the No Box queue is kept.
export function statusAfterCount(item) {
  if (item.with_box === false || item.status === 'no_box') return item.status;
  return RECOUNT_STATUS_CHANGE[item.status] || item.status;
}

// One line a person can read for a row of the scan log.
export function scanLine(s) {
  const shoe = [s.name || s.sku, s.size ? `size ${s.size}` : ''].filter(Boolean).join(' · ');
  if (s.result === 'counted' && s.checked_by === 'box_fixed') return `This pair was counted, and the system corrected our record${shoe ? `: ${shoe}` : ''}${s.note ? ` (${String(s.note).replace(/^record fixed from the box( label)?: /, '')})` : ''}`;
  if (s.result === 'counted' && (s.checked_by === 'vin_corrected' || s.checked_by === 'vin_confirmed')) return `This pair was counted, and the system corrected its sticker number${shoe ? `: ${shoe}` : ''}${s.replaced_vin ? ` (it was saved as ${s.replaced_vin})` : ''}.`;
  if (s.result === 'counted' && s.checked_by === 'set_aside') return `This pair was set aside, then checked and counted${shoe ? `: ${shoe}` : ''}.`;
  if (s.result === 'counted' && /counted as returned/.test(s.note || '')) return `This pair was counted, and its status is now Returned${shoe ? `: ${shoe}` : ''}.`;
  // "Wrong shoe?" (My last scans): the shoe on the line is the corrected one; the note says what it was.
  if ((s.result === 'counted' || s.result === 'new_sticker') && /shoe corrected by /.test(s.note || '')) {
    const was = String(s.note).match(/shoe corrected by .*?: (\S+) → /)?.[1];
    const sizeWas = String(s.note).match(/size corrected by .*?: ([^·]*)/)?.[1]?.trim();
    return `This pair was counted, and its shoe was corrected${shoe ? `: ${shoe}` : ''}${was ? ` (it was saved as ${was})` : ''}.${sizeWas ? ` Its size was corrected too (${sizeWas}).` : ''}`;
  }
  if (s.result === 'counted' && /size corrected by /.test(s.note || '')) return `This pair was counted, and its size was corrected${shoe ? `: ${shoe}` : ''} (${String(s.note).match(/size corrected by [^:]*: ([^·]*)/)?.[1].trim() || 'see the note'}).`;
  if (s.result === 'counted') return `This pair was counted${shoe ? `: ${shoe}` : ''}.`;
  if (s.result === 'set_aside') return `This pair is set aside and it is waiting for a decision${shoe ? `: ${shoe}` : ''}.`;
  if (s.result === 'aside_dismissed') return `This pair was set aside, and then it was decided NOT to count it${shoe ? `: ${shoe}` : ''}.`;
  if (s.result === 'moved') return `The recorded place of this pair was changed${shoe ? `: ${shoe}` : ''}.`;   // counts before 2026-12-15
  if (s.result === 'new_sticker' && s.reason === 'old_stock') return `A pair with no sticker was added with a new sticker and counted${shoe ? `: ${shoe}` : ''}.`;
  if (s.result === 'new_sticker') return `This pair was counted under its new sticker${shoe ? `: ${shoe}` : ''}${s.replaced_vin ? ` (the old sticker was ${s.replaced_vin})` : ''}.`;
  if (s.result === 'retired') return `An old sticker was removed from our system${s.note ? `: ${s.note}` : ''}.`;
  if (s.result === 'refused') return `This scan was NOT counted: ${String(s.note || 'see the note').replace(/ — waiting for an answer$/, '')}.`;
  if (s.result === 'site_moved') return `An admin corrected the location of counted pairs: ${s.note || 'the location was changed'}.`;
  return `This scan has the result “${s.result}”. Ask an admin what it means.`;
}

const esc = (v) => {
  const t = v == null ? '' : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
/** Rows → CSV text. `cols` = [[header, key | (row) => value], …]. */
export function toCsv(rows, cols) {
  const head = cols.map(([h]) => esc(h)).join(',');
  const body = (rows || []).map((r) => cols.map(([, k]) => esc(typeof k === 'function' ? k(r) : r[k])).join(','));
  return [head, ...body].join('\r\n');
}
