// Full warehouse recount — the rules, in one place (docs/context/recount.md).
//
// The count on the floor is: scan the shelf, then for EVERY pair on it scan the sticker and
// then the box. The sticker must be on the shoe it says it is on (same SKU, same size). When
// it is not, nobody stops to ask: the old sticker comes off, a new one goes on, and the pair
// is counted under the new one (owner, 2026-11-30). A pair with no sticker gets one the same
// way. When the count is closed, every pair nobody scanned comes out of live stock.
//
// Pure functions only — the server (api/_lib/db.js, api/recount/*) and the screen
// (src/screens/Recount.jsx) both read these, so they cannot disagree about a rule.
import { skuCodes } from './sku.js';
import { sizeKey } from './shopifyCheck.js';

// A pair in one of these comes back to "In Stock" on its shelf when it is counted. Any
// other status (pre-sold, held for an issue, a custom tag) is counted and KEEPS its status:
// the count says the pair is here, it does not decide what happens to it next.
export const RECOUNT_TO_STOCK = ['needs_shelf', 'in_stock', 'missing'];

// Closing a count takes out every live pair nobody scanned. These are already not live
// stock, or cannot wear a sticker to scan, so closing leaves them alone.
export const RECOUNT_CLOSE_SKIP_STATUSES = ['sold', 'shipped', 'used', 'missing', 'returned', 'box_swap'];
// Empty shoe boxes are stock rows too (kind 'boxes'). They are not pairs.
export const RECOUNT_SKIP_KINDS = ['boxes'];

// Why a pair got a new sticker. The keys are stored (recount_scans.reason).
export const NEW_STICKER_REASONS = {
  no_sticker: 'No sticker on the pair',
  wrong_sticker: 'Sticker was on the wrong shoe or size',
  duplicate_sticker: 'A second pair wearing the same sticker',
  shipped_on_shelf: 'Our record said shipped, but the pair is on the shelf',
  not_in_system: 'Sticker not in the system',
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
 * Sticker against box. `item` = the pair the sticker belongs to, `box` = what the box's
 * barcode says ({ sku, size }), or null when the barcode could not be read.
 *   'match'    same shoe, same size — counted with no tap
 *   'differ'   the SKU or the size is different — a person decides which one is right
 *   'unsure'   the box could not be read, or it gave no size — check by eye
 */
export function compareStickerToBox(item, box) {
  if (!item || !box || !box.sku) return 'unsure';
  if (!sameSku(item.sku, box.sku)) return 'differ';
  if (!box.size) return 'unsure';
  return sameSize(item.size, box.size) ? 'match' : 'differ';
}

/**
 * What a scanned sticker is, for this count. `item` = the items row (with `kind` from its
 * batch) or null when no pair wears that number.
 *   check       show the pair, then check it against its box
 *   already     counted earlier in this count
 *   sold        sold and waiting to ship — it stays for the picker, it is not counted
 *   shipped     our record says it left; the pair in hand gets a new sticker
 *   not_a_pair  an empty shoe box, or a pair waiting for a box swap
 *   gone        no pair wears this number
 */
export function stickerStateForCount(item, recountId) {
  if (!item) return 'gone';
  if (RECOUNT_SKIP_KINDS.includes(item.kind) || item.status === 'used' || item.status === 'box_swap') return 'not_a_pair';
  if (item.status === 'sold') return 'sold';
  if (item.status === 'shipped') return 'shipped';
  if (recountId != null && String(item.recount_id ?? '') === String(recountId)) return 'already';
  return 'check';
}

// What counting does to a pair's status. No box = it cannot stand on a shelf, so it is
// counted where it is and its place in the No Box queue is kept.
export function statusAfterCount(item) {
  if (item.with_box === false || item.status === 'no_box') return { status: item.status, shelve: false };
  return { status: RECOUNT_TO_STOCK.includes(item.status) ? 'in_stock' : item.status, shelve: true };
}

// One line a person can read for a row of the scan log.
export function scanLine(s) {
  const shoe = [s.name || s.sku, s.size ? `size ${s.size}` : ''].filter(Boolean).join(' · ');
  if (s.result === 'counted') return `Counted${shoe ? ` — ${shoe}` : ''}`;
  if (s.result === 'moved') return `Moved to this shelf${shoe ? ` — ${shoe}` : ''}`;
  if (s.result === 'new_sticker') return `New sticker${shoe ? ` — ${shoe}` : ''}${s.replaced_vin ? ` (was ${s.replaced_vin})` : ''}`;
  if (s.result === 'retired') return `Old sticker removed${s.note ? ` — ${s.note}` : ''}`;
  if (s.result === 'refused') return `Not counted — ${s.note || 'see the note'}`;
  return s.result;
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
