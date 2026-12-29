// The "?" guide on the Inventory page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `inventoryHelpKey(state)` turns what the screen shows into ONE key,
//   `INVENTORY_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `inventoryTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/inventory.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `inventoryHelpFor(canEditStock)` and
// `inventoryTourFor(canEditStock)`. `INVENTORY_HELP` below is the one source of the texts.
// The PH team's view (`canEditStock` false) has no status controls, no note box and no pencils
// next to SKU and Size. It DOES have the Remove and Not sellable buttons (the server allows both).
import { pickHelp, withoutSteps, withoutPoints, tourFor } from './readers.js';

// Sentences only the reader who can change stock gets (kept here so each is written once).
const EDIT_STATUS_STEP = '“Edit status” changes the status of every ticked pair at once.';
const EDIT_STATUS_POINT = '“Edit status” changes the status of every ticked pair.';
const SET_RETURNED = 'If the pair is in your hand, it may have been returned. Pick the status Returned and press Save.';
const STATUS_BOX = 'If your account can change stock, a Status box and a Save button are here. Save changes the status of every pair that is shown.';
const PENCIL_FIX = 'A pencil next to SKU or Size opens a box to correct it.';
const PENCIL_COST = 'A pencil next to Cost opens the Costs page.';

export const INVENTORY_HELP = {
  // ---- the list ----
  loading: { tone: 'ok', title: 'The list is loading.',
    why: 'The page is reading the pairs for the dates and the filters that are picked.',
    steps: ['Wait a moment. The pairs appear by themselves, and nothing is changed.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something you asked for did not work. The red message says what went wrong.',
    steps: ['Read the red message.', 'If you were saving a change, look at the pair first to see whether it was saved. Then try again.', 'If the message stays, tell Alex or Karon.'] },
  rapid: { tone: 'warn', title: 'Rapid scan is on. Every scan is added to a list.',
    why: 'With Rapid scan on, a scan does not open the pair. It adds the pair to the list under the search box, so you can scan many pairs without stopping.',
    steps: ['Scan a 1ID sticker. The pair appears at the top of the list with its shoe, its size and its status.',
      'Press a line in the list to open that pair.', 'Press “↶ Undo last” to take the newest scan out of the list. Press “Clear” to empty the list.',
      'Rapid scan only looks pairs up. It does not change any pair.', 'Press “Rapid scan · on” again to switch it off. After that a scan opens the pair.'],
    tip: 'A sticker that has no pair shows a coloured note, for example “Sticker not used yet”.' },
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “Scan with camera”. The camera reads the barcode of a 1ID sticker.',
    steps: ['Hold the sticker inside the frame.', 'When the camera reads it, the pair opens.', 'Press “Close camera” to stop.'] },
  capped: { tone: 'warn', title: 'More pairs match than the page can show.',
    why: 'The page shows a limited number of pairs at one time. The yellow message says how many. The totals count only the pairs that are shown.',
    steps: ['Do not read the totals as the whole inventory while the yellow message is shown.', 'Search a SKU or a shoe name, or pick a supplier, a status or shorter dates. The list then gets shorter.'] },
  empty: { tone: 'ok', title: 'No pair matches.',
    why: 'No pair matches the dates, the filters and the words in the search box together.',
    steps: ['Press “Try this month” or “Show all dates” to look at more days.', 'Check the Supplier, Status, Location and Intake boxes. Set them to All and press “Apply filters”.',
      'Or scan the 1ID sticker of the pair. A scan opens the pair whatever dates are picked.'] },
  staged: { tone: 'warn', title: 'You picked a new status, but it is not saved yet.',
    why: 'A status that you pick in an open line is only a choice. It is saved when you press Save in that line.',
    steps: ['Press Save in the open line to change the status of its pairs.', 'If a size is picked, only the pairs of that size are changed.',
      'To keep the old status, pick it again in the Status box.'],
    tip: 'When a pair becomes Sold or Shipped, its listing ticks (II, AL, SX, SH) are cleared.' },
  selection: { tone: 'warn', title: 'Some pairs are ticked.',
    why: 'The buttons above the list work on the ticked pairs. The number on each button is how many pairs it will change.',
    steps: [EDIT_STATUS_STEP, '“Print labels” prints one label for each ticked pair.',
      '“Remove ticked…” deletes exactly the ticked pairs. A removed pair leaves inventory and is filed under Deleted. Its 1ID number is never used again.',
      'Untick a pair to leave it out. The tick box in the header ticks or unticks every pair in the list.'] },
  open_line: { tone: 'ok', title: 'A line is open. You see its pairs.',
    why: 'A line groups the pairs in the list that are the same shoe (one SKU) and have the same status. The open part shows the details and one row for each pair.',
    steps: ['Press a size to see only the pairs of that size. Press the size again to see every size.',
      'Pick a status and press Save to change the status of every pair that is shown.', 'The “Print labels” button prints a label for each pair that is shown. The number on it is how many.',
      'Tick a pair in the Units list to choose it for “Remove ticked” or for “Not sellable”.',
      'With no pair ticked, “Remove pairs…” asks how many pairs to remove. With pairs ticked, the button reads “Remove ticked” and deletes exactly those pairs. A removed pair is filed under Deleted.',
      'The “🚫 Not sellable” button keeps the ticked pairs in inventory, holds them off listing, and opens a case for the PH team. On a line with more than one pair, tick the pairs first.'] },
  view_only: { tone: 'ok', title: 'You can look up pairs here. You cannot change their status.',
    why: 'Your account can search, open pairs, print labels and export the list. It cannot change the status of a pair.',
    steps: ['Type a shoe name, a SKU or a UPC and press Go. Or scan a 1ID sticker to open that pair.', 'Pick dates and filters, then press “Apply filters”.',
      'Press a shoe row to open its pairs. Press “Export CSV” to download the pairs that are shown.'] },
  ready: { tone: 'ok', title: 'This page finds any pair that we hold.',
    why: 'Every pair has a 1ID sticker. The list shows the pairs received on the dates that are picked, grouped by shoe and status.',
    steps: ['Scan a 1ID sticker to open that pair.', 'Or type words (a shoe name, a SKU, a UPC, a batch or a tracking number) and press Go. The page then searches every date. The Supplier, Status, Location and Intake filters still apply.',
      'Pick dates with Day, Week, Month, Custom or “All time”.', 'Pick a Supplier, Status, Location or Intake, then press “Apply filters”.', 'Press a line to open its pairs.'] },
  // ---- one pair open ----
  detail_loading: { tone: 'ok', title: 'The pair is loading.',
    why: 'The page is reading the record of the code that you scanned.', steps: ['Wait a moment. The pair appears, or the page says what it knows about the sticker.'] },
  detail_missing: { tone: 'warn', title: 'No pair was found for this code.',
    why: 'The code was scanned or typed, but no pair in inventory has it. The pair may have been removed.',
    steps: ['Check that you scanned the 1ID sticker and not the box barcode.', 'If the pair was removed, it is filed under Deleted.', 'Press “← Back to list” to keep working.'] },
  sticker_free: { tone: 'warn', title: 'This sticker is not used yet.',
    why: 'The sticker is one of ours, but no pair was received with it. It is still a blank sticker from the roll.',
    steps: ['If the sticker is on the roll, there is nothing to do.', 'If the sticker is on a shoe, that pair was not received with this 1ID. Give the pair to Alex or Karon. It may need to be received on the Receiving page.', 'Press “← Back to list” to keep working.'] },
  sticker_used: { tone: 'ok', title: 'This sticker is on a pair already.',
    why: 'This sticker is on a pair that is still in inventory.',
    steps: ['Press “Open the pair” to see the pair.', 'Press “← Back to list” to keep working.'] },
  sticker_gone: { tone: 'warn', title: 'This sticker was used on a pair that is no longer in inventory.',
    why: 'The sticker was put on a pair, but that pair is no longer found in inventory. It was probably removed. The number is spent.',
    steps: ['Do not put this sticker on another shoe.', 'If the pair is in your hand, it is not in inventory. Give it to Alex or Karon. It must be received again with a new sticker.', 'A pair that was removed is filed under Deleted.'] },
  sticker_void: { tone: 'warn', title: 'This sticker was voided.',
    why: 'The sticker was torn, lost or misprinted, and somebody voided it. A voided number is never used again.',
    steps: ['Throw this sticker away.', 'Take another sticker from the roll.'] },
  sticker_unknown: { tone: 'stop', title: 'This is not one of our stickers.',
    why: 'The code has the shape of a 1ID, but we never printed this number. No pair was received with it.',
    steps: ['Scan the sticker again. The scan may have been read wrong.', 'If it reads the same, do not use this sticker. Take a sticker from the roll.', 'If you are not sure, ask Alex or Karon.'] },
  detail_staged: { tone: 'warn', title: 'You picked a new status for this pair. It is not saved yet.',
    why: 'A status button only picks the status. The page shows “Pending change” until you press Save.',
    steps: ['You can type a reason in the box under the buttons. The reason is saved with the change.', 'Press Save. The status of this pair changes, and the change is added to its History.',
      'Press Cancel to keep the old status.'],
    tip: 'When a pair becomes Sold or Shipped, its listing ticks (II, AL, SX, SH) are cleared.' },
  detail_closed: { tone: 'ok', title: 'This pair was sold or shipped.',
    why: 'Our record says the pair left the warehouse. So this page does not show “Remove this pair…” or “Not sellable” for it.',
    steps: ['Read History at the bottom to see who changed the pair and when.', SET_RETURNED, 'Press “← Back to list” to keep working.'] },
  detail_view_only: { tone: 'ok', title: 'This is one pair. You can read it, but you cannot change its status.',
    why: 'Only the warehouse changes the status of a pair.',
    steps: ['The top part shows the shoe, the size, the status and the location.', 'History at the bottom shows every change to this pair.', 'Press “← Back to list” to keep working.'] },
  detail: { tone: 'ok', title: 'This is one pair.',
    why: 'You opened the pair that has this 1ID sticker. Everything on this page is about this one pair.',
    steps: ['Check the shoe, the SKU and the size against the pair in your hand.', 'Press the pencil next to SKU or Size to correct it. After a size change, print the label again.',
      'To change the status, press a status button and then press Save.', 'Type a note and press Add to write a note on the pair.',
      '“Remove this pair…” deletes the pair and files it under Deleted. Its 1ID number is never used again.',
      'For a pair from a supplier delivery, “🚫 Not sellable…” keeps the pair in inventory, holds it off listing, and opens a case for the PH team.'] },
};

// ---- one object per reader ------------------------------------------------------------------
// Keys both readers can get.
const SHARED_KEYS = ['loading', 'error', 'rapid', 'camera', 'capped', 'empty', 'selection',
  'detail_loading', 'detail_missing', 'sticker_free', 'sticker_used', 'sticker_gone', 'sticker_void', 'sticker_unknown', 'detail_closed'];
// The warehouse and admins change statuses; a picked status that is not saved is theirs only.
const EDIT_KEYS = [...SHARED_KEYS, 'staged', 'open_line', 'ready', 'detail_staged', 'detail'];
const VIEW_KEYS = [...SHARED_KEYS, 'view_only', 'detail_view_only'];
// The PH team's view has no status controls, so its shared texts leave the status steps out.
// (It can still remove a pair: `view_only` and `detail_view_only` say only that it cannot change a status.)
const VIEW_SWAP = {
  selection: withoutSteps(INVENTORY_HELP.selection, EDIT_STATUS_STEP),
  detail_closed: withoutSteps(INVENTORY_HELP.detail_closed, SET_RETURNED),
};
const HELP_EDIT = pickHelp(INVENTORY_HELP, EDIT_KEYS);
const HELP_VIEW = pickHelp(INVENTORY_HELP, VIEW_KEYS, VIEW_SWAP);

/** The texts ONE reader can open: `canEdit` = the warehouse and admins, else the PH team's view. */
export const inventoryHelpFor = (canEdit) => (canEdit ? HELP_EDIT : HELP_VIEW);
/** The text used when the key is not one of this reader's (it never should be). */
export const inventoryFallback = (canEdit) => (canEdit ? 'ready' : 'view_only');

const STICKER_KEYS = { available: 'sticker_free', void: 'sticker_void', unknown: 'sticker_unknown' };

/**
 * What the screen shows -> one key of INVENTORY_HELP.
 * state: { mode: 'list'|'detail', loading, error, canEdit,
 *   list:   hasData, count, capped, rapid, camera, ticked, staged, openLines
 *   detail: sticker: { loading, error, state, item } | null, hasDetail, status, stagedDetail }
 */
export function inventoryHelpKey(s = {}) {
  if (s.mode === 'detail') {
    if (s.sticker) {
      if (s.sticker.loading) return 'detail_loading';
      if (s.sticker.error) return 'error';
      if (s.sticker.state === 'assigned') return s.sticker.item ? 'sticker_used' : 'sticker_gone';
      return STICKER_KEYS[s.sticker.state] || 'detail_missing';
    }
    if (!s.hasDetail) return s.error ? 'detail_missing' : 'detail_loading';
    if (s.stagedDetail) return 'detail_staged';      // what the person is doing wins
    if (s.error) return 'error';
    if (s.status === 'sold' || s.status === 'shipped') return 'detail_closed';
    return s.canEdit ? 'detail' : 'detail_view_only';
  }
  if (s.error) return 'error';
  if (s.camera) return 'camera';
  if (s.rapid) return 'rapid';
  if (!s.hasData) return 'loading';
  if (s.staged) return 'staged';
  if (s.ticked) return 'selection';
  if (!s.count) return 'empty';
  if (s.capped) return 'capped';
  if (!s.canEdit) return 'view_only';
  if (s.openLines) return 'open_line';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const G = (id) => `[data-guide="${id}"]`;
const LINE = '.inv-table tr.inv-trow, .dcards .dcard';
const ERR = '.app .error.mt';

const P = {
  search: { sel: G('inv-search'), hl: 'The search box', title: 'Scan a sticker here, or type words.', points: ['Scan a 1ID sticker to open that pair.', 'Or type a shoe name, a SKU, a UPC, a batch or a tracking number and press Go. The page then searches every date. The filters under the dates still apply.', '“Scan with camera” uses the camera of the phone to read the sticker.', '“Rapid scan” keeps a list of the pairs you scan and does not open each one.'] },
  rapid: { sel: '.scan-session', hl: 'The scanned list', title: 'These are the pairs you scanned.', points: ['The newest scan is at the top.', 'Press a line to open that pair.', '“↶ Undo last” takes the newest scan out. “Clear” empties the list. No pair is changed.'] },
  dates: { sel: '.cal-modes', hl: 'Day, Week, Month, Custom, All time', title: 'These buttons pick the dates.', points: ['The list shows the pairs that were received on these dates.', '“All time” shows every date.', 'With Custom, pick From and To and then press “Apply filters”.', 'The dates are days in EST (New York time).'] },
  filters: { sel: '.report-filters', hl: 'The filters', title: 'These boxes make the list shorter.', points: ['Pick a Supplier, a Status, a Location or an Intake. Then press “Apply filters”. Nothing changes until you press it.', 'The status “In Stock” does not show pairs that are held for a pre-sell order. Pick “Pre-sell (held for an order)” to see those.'] },
  capped: { sel: '[data-inv-capped]', hl: 'The yellow message', title: 'More pairs match than are shown.', points: ['The totals count only the pairs that are shown.', 'Search or filter to make the list shorter.'] },
  totals: { sel: '.batch-totals', hl: 'The totals', title: 'These numbers count the pairs in the list.', points: ['The first number is how many pairs are shown. The amount is what they cost in total.', 'After that comes the number of pairs in each status.'] },
  bar: { sel: '.report-actions', hl: 'The buttons for ticked pairs', title: 'These buttons work on the ticked pairs.', points: ['Tick pairs first. The buttons are grey while nothing is ticked.', EDIT_STATUS_POINT, '“Print labels” prints a label for each ticked pair.', '“Remove ticked…” deletes the ticked pairs and files them under Deleted.', '“Export CSV” downloads the pairs that are shown in the list as a file. It does not need a tick. When the yellow message is shown, the file holds only the pairs that are shown.'] },
  line: { sel: LINE, hl: 'One line', title: 'One line is one shoe with one status.', points: ['Press the line to open its pairs.', 'Tick the box to pick every pair of the line.', 'Press a size to open the line with only that size.', 'Press the shoe name to copy the name. Press the SKU to copy the SKU.'] },
  open: { sel: '.inv-detail', hl: 'The open line', title: 'These are the details of this shoe.', points: ['The top part shows the dates, the location, the cost, the supplier and the batches of the pairs that are shown.', 'The buttons under it change or print the pairs that are shown.', 'The Units list has one row for each pair, with its 1ID number.'] },
  openActions: { sel: '.inv-detail .inv-actions', hl: 'The buttons of the open line', title: 'These buttons work on the pairs that are shown.', points: [STATUS_BOX, 'The “Print labels” button prints a label for each pair that is shown.', 'With no pair ticked, “Remove pairs…” asks how many pairs to remove. Tick pairs in the Units list first to remove exactly those.', 'The “🚫 Not sellable” button keeps the ticked pairs, holds them off listing, and opens a case for the PH team. It is grey until you tick the pairs, unless the line has one pair.'] },
  empty: { sel: '.inv-empty', hl: 'The message', title: 'No pair matches.', points: ['Press “Try this month” or “Show all dates” to look at more days.', 'Or scan the 1ID sticker of the pair.'] },
  // one pair
  pair: { sel: '.card.result .details', hl: 'The pair', title: 'This is the record of the pair.', points: ['Check the shoe, the SKU and the size against the pair in your hand.', `${PENCIL_FIX} ${PENCIL_COST}`, 'Location is the place where the pair was last received or counted.'] },
  status: { sel: '.status-actions', hl: 'Set status / tag', title: 'Press a status to pick it.', points: ['The status is not saved yet. A “Pending change” line appears with a Save button.', 'You can type your own tag in the box under the buttons and press “Use tag”.'] },
  save: { sel: '.status-save-row', hl: 'Pending change', title: 'Press Save to change the status.', points: ['Save changes the status of this pair and writes it in History.', 'Cancel keeps the old status.'] },
  pairActions: { sel: '.detail-pair-actions', hl: 'Remove, or Not sellable', title: 'These two buttons are different.', points: ['“Remove this pair…” deletes the pair. It is filed under Deleted, and its 1ID number is never used again.', 'For a pair from a supplier delivery, “🚫 Not sellable…” keeps the pair in inventory. It is held off listing, and the PH team gets a case.', 'For any other pair the button is grey and reads “🚫 Not sellable — supplier deliveries only”.'] },
  sticker: { sel: '.sticker-result', hl: 'The 1ID sticker', title: 'This is what we know about the sticker.', points: ['The coloured word says whether the sticker is not used yet, in use, voided, or not one of ours.', 'If a pair is shown, press “Open the pair”.'] },
};

const TOURS = {
  loading: [], detail_loading: [],
  error: [{ sel: ERR, hl: 'The message', title: 'Read the red message.', points: ['It says what went wrong.', 'If you were saving a change, check the pair before you try again.'] }],
  rapid: [P.rapid, P.search],
  camera: [P.search],
  capped: [P.capped, P.search, P.filters],
  empty: [P.empty, P.dates, P.filters, P.search],
  staged: [P.openActions],
  selection: [P.bar],
  open_line: [P.open, P.openActions],
  view_only: [], ready: [],
  detail_missing: [], sticker_free: [P.sticker], sticker_used: [P.sticker], sticker_gone: [P.sticker], sticker_void: [P.sticker], sticker_unknown: [P.sticker],
  detail_staged: [P.save, P.status],
  detail_closed: [P.pair], detail_view_only: [P.pair],
  detail: [P.pair, P.status, P.pairActions],
};
// What follows a list situation's own steps: the rest of the page, top to bottom.
const REST = ['search', 'rapid', 'dates', 'filters', 'capped', 'totals', 'bar', 'line', 'open', 'openActions'];
const LIST_KEYS = new Set(['capped', 'empty', 'staged', 'selection', 'open_line', 'view_only', 'ready']);

/** The walkthrough for a situation: its own steps, then (on the list) the parts not yet covered. */
export function inventoryTour(key) {
  const k = INVENTORY_HELP[key] ? key : 'ready';
  const own = TOURS[k] || [];
  if (!LIST_KEYS.has(k)) return own;
  const seen = new Set(own.map((st) => st.sel));
  return [...own, ...REST.map((p) => P[p]).filter((st) => !seen.has(st.sel))];
}

// The PH team's view: the same tour without the status controls and the SKU / Size pencils.
const PAIR_VIEW = { ...P.pair, points: P.pair.points.map((t) => (t === `${PENCIL_FIX} ${PENCIL_COST}` ? PENCIL_COST : t)) };
const TOUR_VIEW = tourFor(inventoryTour, new Map([
  [P.bar, withoutPoints(P.bar, EDIT_STATUS_POINT)],
  [P.openActions, withoutPoints(P.openActions, STATUS_BOX)],
  [P.pair, PAIR_VIEW],
]));
/** The walkthrough ONE reader gets (see `inventoryHelpFor`). */
export const inventoryTourFor = (canEdit) => (canEdit ? inventoryTour : TOUR_VIEW);
