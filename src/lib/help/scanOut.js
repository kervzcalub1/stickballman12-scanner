// The "?" guide on the Scan Out page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `scanOutHelpKey(state)` turns what the screen shows into ONE key,
//   `SCAN_OUT_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `scanOutTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/scan-out.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `scanOutHelpFor(admin)` and `scanOutTourFor(admin)`. Only an
// admin has the “Everyone” button, so only an admin gets the text about it. `SCAN_OUT_HELP`
// below is the one source of the texts.
import { pickHelp, withoutSteps, withoutPoints, tourFor } from './readers.js';

const ADMIN_EVERYONE = 'An admin sees an “Everyone” button that lists the scans of all people.';

export const SCAN_OUT_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “Camera”. The camera reads the barcode of a 1ID sticker, one pair after another.',
    steps: ['Hold the 1ID sticker of the pair inside the frame.', 'When the camera reads it, the scan is saved at once and the pair is marked Shipped.', 'Press “Close camera” to stop.'] },
  error: { tone: 'stop', title: 'A take-back was refused, or its answer did not arrive.',
    why: 'You pressed Undo. The red message names the pair and says what happened.',
    steps: ['Read the red message.',
      'If it says no answer came back, the result is not known. Look at the line of that pair in the list. If the line says “taken back”, the take-back worked. If it does not, press Undo on it again.',
      'If it says the pair was NOT taken back, the server refused it and nothing was changed. The message says why.',
      'If the reason is that the scan is too old or is not yours, ask an admin. An admin can try to take it back.',
      'If the reason is that the status of the pair was changed again after the scan, the scan cannot be taken back. A lead sets the right status on Inventory.'] },
  load_error: { tone: 'warn', title: 'Today’s list could not be loaded.',
    why: 'The page could not read the list of pairs scanned out today, so the numbers at the top show a dash. Scanning still works.',
    steps: ['Keep scanning if you need to. Every scan is still saved at once.', 'Press “Try again” to load the list.', 'The Undo buttons are in the list, so wait until the list is back before you take a scan back.'] },
  loading: { tone: 'ok', title: 'The page is loading.',
    why: 'The page is reading the pairs that were scanned out today.',
    steps: ['You can scan now. Every scan is saved at once.', 'The numbers and the list appear by themselves.'] },
  not_saved: { tone: 'stop', title: 'Some scans were not saved.',
    why: 'The card “scans not saved” lists the scans on this screen that did not get a confirmed save, with the reason for each. A scan that the server refused did not mark its pair Shipped. A pair that was already Shipped before stays Shipped.',
    steps: ['Read the reason next to each sticker number.', 'When the reason says no answer came back, the scan may have been saved. Look at today’s list. If the pair is in it, the scan was saved. If it is not, scan the pair again.', 'When a pair is “already scanned out” or “already marked Shipped”, no second scan was saved. Read who scanned it and when. If that was you a moment ago, the pair is done. If it is another pair that wears the same sticker, set it aside and tell a lead.',
      'When “No pair wears the sticker”, the sticker is not linked to a pair in the system. Set the pair aside and tell a lead. Do not ship it as it is.',
      'When the reason says the pair is not for sale (no box, held by an inbound issue, waiting for a box swap, Returned), do not ship it. Set it aside.',
      'When the reason says “not a sticker”, you scanned the box barcode. Scan the SBM-… label on the pair.',
      'Press “Clear” to empty the card when every pair in it is dealt with. Clearing changes no pair.'],
    tip: 'The card is kept only on this screen, and a refresh empties it. The failed scans are also written to the record of failed scans on the server.' },
  everyone: { tone: 'ok', title: 'The list shows everyone’s scans today.',
    why: 'You are an admin and pressed “Everyone”. Each line shows who scanned the pair out.',
    steps: ['An admin can press Undo on any line, also on an old one. The server refuses the take-back when the status of the pair was changed again after that scan.', 'When an admin takes back a scan that is older than 30 minutes, the pair gets its old status back, but its listing ticks stay cleared. The PH team must list it again.',
      'Press “Only mine” to see your own scans.'] },
  empty: { tone: 'ok', title: 'Nothing is scanned out by you yet today.',
    why: 'Every pair that leaves the building is scanned here, as it is packed.',
    steps: ['Scan the 1ID sticker (SBM-…) on the pair. Do not scan the box barcode.', 'The scan is saved at once. There is no Save button. A green message tells you it is saved.',
      'The pair is marked Shipped. Its listing ticks (II, AL, SX, SH) are cleared, because the pair is gone.', 'If you scanned the wrong pair, press “↶ Undo last”.'] },
  no_undo: { tone: 'ok', title: 'Your scans are too old to take back yourself.',
    why: 'You can take back your own scan for 30 minutes. None of your scans in the list is that new, so “↶ Undo last” is grey.',
    steps: ['Keep scanning the pairs that leave. Every scan is saved at once.', 'If an older scan was wrong, ask an admin. An admin can try to take it back.'] },
  ready: { tone: 'ok', title: 'Scan every pair that leaves.',
    why: 'Each scan is saved at once and marks the pair Shipped. Receiving adds pairs to our count, and this page takes them away.',
    steps: ['Scan the 1ID sticker (SBM-…) on the pair as you pack it.', 'A green message means the pair is out. A red message means the scan was refused, or that no answer came back. With the sound on, the two have different tones.',
      'When the red message says no answer came back, look at today’s list before you scan the pair again. If the pair is in the list, the scan was saved.',
      'If you scanned the wrong pair, press “↶ Undo last”, or press Undo on its line. When the take-back works, the pair goes back to the status it had, and its listing ticks come back.',
      'When an admin takes back a scan that is older than 30 minutes, the status comes back but the listing ticks stay cleared.',
      'You can take back your own scan for 30 minutes. After that, ask an admin.',
      'A take-back is refused when the status of the pair was changed again after the scan. The page then says so in red.'],
    tip: 'You do not have to wait between scans. Scans made quickly are saved one after another, in order.' },
};

// ---- one object per reader ------------------------------------------------------------------
const HELP_FLOOR = pickHelp(SCAN_OUT_HELP, Object.keys(SCAN_OUT_HELP).filter((k) => k !== 'everyone'));

// ---- THE ORDER LEDGER, ONCE IT IS STARTED (2026-12-30 EST, docs/context/order-ledger.md) -----------
// The page learns it from `GET /api/scan-out` (`ledger: true`), or from an answer only a started
// ledger gives. While it is NOT started (or not known yet) the page is what it always was, and the
// reader gets the objects above, untouched. Once it is started a scan is tied to its order, so
// several of the texts above would be false: the reader then gets THESE objects instead. A reader
// on a system where the ledger is not started can never open one of these texts ("Every
// situation" lists only the object the page was given). Each sentence is checked against
// api/scan-out.js, scanOutPair / undoScanOut (api/_lib/db.js) and matchScan (src/lib/orderLedger.js).
const ADMIN_NO_ORDER = 'An admin sees the scans that found no order under “Left with no order” on the Order Ledger page.';
const UNDO_ORDER = 'When the scan was tied to an order, that order waits for a pair again, unless it was cancelled in the meantime.';

export const SCAN_OUT_LEDGER_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “Camera”. The camera reads the barcode of a 1ID sticker, one pair after another.',
    steps: ['Hold the 1ID sticker of the pair inside the frame.',
      'When the camera reads a sticker, the scan is sent at once. The pair is marked Shipped, or a card asks you which order the pair is for.',
      'When the parcel has a shipping label, scan the label with the scan gun, or type its number in the scan box, before you scan the sticker.',
      'Press “Close camera” to stop.'] },
  pick_label: { tone: 'warn', title: 'Scan the shipping label of this parcel first.',
    why: 'You scanned a sticker with no label before it. Every order that waits for this shoe and size has a shipping label on record, or is a GOAT / Alias, StockX or Stadium Goods order. The page does not tie a pair to such an order without its label, so nothing was saved.',
    steps: ['Nothing is saved yet. The pair is not marked Shipped.',
      'Scan the shipping label of the parcel. The page then shows the order of that label.',
      'Then scan the sticker of the pair again. When the pair fits that order, it is marked Shipped and tied to it.',
      'If the label cannot be scanned, pick the order in the list “Choose the order…” and press “Scan out for this order”.',
      'Press “Not now” to close the card. The pair is then not scanned out.'],
    tip: 'The card holds one pair. If another pair needs an answer before you gave this one, this pair is moved to the card “scans not saved” and must be scanned again.' },
  pick_order: { tone: 'warn', title: 'Choose the order this pair is for.',
    why: 'The page cannot tell by itself which order this pair is for. The bold sentence on the card says why. The scan is not saved until you choose.',
    steps: ['Nothing is saved yet. The pair is not marked Shipped.',
      'Find the order number of the parcel that you are packing.',
      'Open the list “Choose the order…”. Each line names the platform and the order number. When the time of the order is known, the line shows it in EST.',
      'Pick the order and press “Scan out for this order”. The pair is marked Shipped and tied to that order.',
      'When the parcel has a shipping label, you can scan the label and then scan the sticker again.',
      'Press “Not now” when you do not know the order. The pair is then not scanned out. Ask a lead before the pair leaves.'],
    tip: 'The card holds one pair. If another pair needs an answer before you gave this one, this pair is moved to the card “scans not saved” and must be scanned again.' },
  label_held: { tone: 'ok', title: 'A shipping label is read. Now scan the pair.',
    why: 'You scanned a shipping label. The card names the order of that label, and the shoe and size the order still waits for. A label alone saves nothing.',
    steps: ['Scan the 1ID sticker of the pair that goes in this parcel.',
      'When the pair is the shoe and size of the order, it is marked Shipped and tied to that order.',
      'The card then closes. When the order waits for more pairs, the card stays for the next pair.',
      'When the pair is another shoe or another size, the scan is refused and nothing is saved. The reason is added to the card “scans not saved”.',
      'Press “Clear the label” if you scanned the wrong label. No pair is changed.'] },
  error: SCAN_OUT_HELP.error,
  load_error: { tone: 'warn', title: 'Today’s list could not be loaded.',
    why: 'The page could not read the list of pairs scanned out today, so the numbers at the top show a dash. Scanning still works.',
    steps: ['Keep scanning if you need to. Each scan is still sent at once, and the page answers it.', 'Press “Try again” to load the list.', 'The Undo buttons are in the list, so wait until the list is back before you take a scan back.'] },
  loading: { tone: 'ok', title: 'The page is loading.',
    why: 'The page is reading the pairs that were scanned out today.',
    steps: ['You can scan now. Each scan is sent at once, and the page answers it.', 'The numbers and the list appear by themselves.'] },
  not_saved: { ...SCAN_OUT_HELP.not_saved,
    steps: [...SCAN_OUT_HELP.not_saved.steps.filter((t) => !t.includes('“not a sticker”') && !t.startsWith('Press “Clear”')),
      'When the reason says that no order on record has this tracking number, the code was not a sticker and not a label we know. If it was the box barcode, scan the SBM-… label on the pair. If it was a shipping label, scan the sticker of the pair. When the page then asks for the order, choose it.',
      'When the reason starts with “This label is for” and names another shoe or size, nothing was saved. Scan the right pair, or scan the label that belongs to the pair in your hand.',
      'When the reason says the pair for the label was already scanned out, or that the order was cancelled or has no pair left, do not ship the pair. The sentence says where the pair and the label go.',
      'When the reason says no order was chosen for a pair, or that the order is no longer waiting for it, scan that pair again.',
      'Press “Clear” to empty the card when every pair in it is dealt with. Clearing changes no pair.'] },
  everyone: SCAN_OUT_HELP.everyone,
  empty: { tone: 'ok', title: 'Nothing is scanned out by you yet today.',
    why: 'Every pair that leaves for an order is scanned here, as it is packed. The scan marks the pair Shipped and ties it to its order.',
    steps: ['When the parcel has a shipping label, scan the label first. Then scan the 1ID sticker (SBM-…) on the pair. Do not scan the box barcode.',
      'With no label, scan the sticker. The page looks for the order that waits for that shoe and size, or asks you to choose it.',
      'There is no Save button. A green message tells you the pair is out. When an order was found for the pair, the message names it.',
      'The pair is marked Shipped. Its listing ticks (II, AL, SX, SH) are cleared, because the pair is gone.', 'If you scanned the wrong pair, press “↶ Undo last”.'] },
  no_undo: SCAN_OUT_HELP.no_undo,
  ready: { tone: 'ok', title: 'Scan every pair that leaves for an order.',
    why: 'An order sets one pair of its shoe and size aside from the moment it comes in. Inventory shows that pair as Committed. The scan here marks the pair Shipped and ties it to that order.',
    steps: ['When the parcel has a shipping label, scan the label first. The page shows the order of that label. Then scan the 1ID sticker (SBM-…) on the pair.',
      'A GOAT / Alias, StockX or Stadium Goods order needs its label. With no label, the page does not pick such an order by itself. The same goes for any order that has a tracking number on record.',
      'With no label, scan the sticker. When exactly one order without a label waits for that shoe and size, the pair is tied to it. When more than one waits, the page asks you to choose the order.',
      'When the line of a pair in today’s list reads “no order found”, the pair is on the list as scanned out, and no order was tied to it. If that pair should not have left, press “Undo” on its line when the line shows that button.',
      ADMIN_NO_ORDER,
      'A pair that is held for a pre-sell is not matched by its shoe and size. When it is scanned with no label, its line says “pre-sell pair”.',
      'A green message means the pair is out. A red message means the scan was refused, that the page needs an answer from you, or that no answer came back. With the sound on, the two have different tones.',
      'When the red message says no answer came back, look at today’s list before you scan the pair again. If the pair is in the list, the scan was saved.',
      'If you scanned the wrong pair, press “↶ Undo last”, or press Undo on its line. When the take-back works, the pair goes back to the status it had, and its listing ticks come back.',
      UNDO_ORDER,
      'When an admin takes back a scan that is older than 30 minutes, the status comes back but the listing ticks stay cleared.',
      'You can take back your own scan for 30 minutes. After that, ask an admin.',
      'A take-back is refused when the status of the pair was changed again after the scan. The page then says so in red.'],
    tip: 'You do not have to wait between scans. Scans made quickly are sent one after another, in order.' },
};
const LEDGER_FLOOR = pickHelp(SCAN_OUT_LEDGER_HELP, Object.keys(SCAN_OUT_LEDGER_HELP).filter((k) => k !== 'everyone'),
  { ready: withoutSteps(SCAN_OUT_LEDGER_HELP.ready, ADMIN_NO_ORDER) });

/**
 * The texts ONE reader can open. `admin`: an admin gets the text about “Everyone”, the warehouse
 * does not. `ledger`: true only once the page KNOWS the order ledger is started; anything else
 * (not started, or not known yet) gives the texts of the page as it was before the ledger.
 */
export const scanOutHelpFor = (admin, ledger = false) => (ledger === true ? (admin ? SCAN_OUT_LEDGER_HELP : LEDGER_FLOOR) : (admin ? SCAN_OUT_HELP : HELP_FLOOR));

/**
 * Which text fits the screen. Order: what is open (camera), then a take-back that failed, then
 * a list that could not be read, then scans that were not saved, then the ordinary states.
 *   s = { camera, error, hasToday, loadError, fails, everyone, rows, canUndoLast,
 *         ledger (true once the order ledger is known to be started), pick: 'label' | 'order' | null, label }
 */
export function scanOutHelpKey(s = {}) {
  if (s.camera) return 'camera';
  // Only once the ledger is started: a question that is open (nothing is saved until it is
  // answered), then a label that waits for its pair. What the person is DOING comes first.
  if (s.ledger === true && s.pick) return s.pick === 'label' ? 'pick_label' : 'pick_order';
  if (s.ledger === true && s.label) return 'label_held';
  if (s.error) return 'error';
  if (!s.hasToday) return s.loadError ? 'load_error' : 'loading';
  if (s.fails) return 'not_saved';
  if (s.everyone) return 'everyone';
  if (!s.rows) return 'empty';
  if (!s.canUndoLast) return 'no_undo';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const P = {
  error: { sel: '.app .error.mt', hl: 'The red message', title: 'This is the answer to your Undo.', points: ['The message names the pair.', 'When it says the pair was NOT taken back, the server refused it and nothing was changed.', 'When it says no answer came back, look at the list to see whether the line says “taken back”.'] },
  scan: { sel: '.searchrow', hl: 'The scan box and its buttons', title: 'Scan the sticker of the pair here.', points: ['Scan the SBM-… label on the pair, not the box barcode.', 'The scan is saved at once and the pair is marked Shipped.', '“Camera” uses the camera of the phone to read the sticker.', 'You can also type the number and press “Scan out”.'] },
  stats: { sel: '.scanout-stats', hl: 'The numbers', title: 'These numbers are for today, in EST.', points: ['“You, today” counts the pairs you scanned out.', '“Everyone, today” counts the pairs scanned out by all people.', '“Pairs ordered today” is the number of pairs in today’s Shopify orders.', '“Errors” counts the scans on this screen that were not saved.'] },
  gap: { sel: T('so-gap'), hl: 'Orders next to scans', title: 'This line compares two totals.', points: ['It puts the pairs ordered today next to the pairs scanned out today.', 'It does not match an order to a pair. A pair that ships today can belong to an order from an earlier day.'] },
  undoLast: { sel: T('so-undo-last'), hl: '↶ Undo last', title: 'This button takes back your newest scan.', points: ['When the take-back works, the pair goes back to the status it had before the scan, and its listing ticks come back.', 'It works on your own scans for 30 minutes. It is grey when you have no scan that new, and while a scan is being saved.'] },
  fails: { sel: T('so-fails'), hl: 'Scans not saved', title: 'These scans did not go through.', points: ['The card shows the newest 25 and counts the older ones. Each line has the sticker number, the reason and the time in EST.', 'A scan that the server refused did not mark its pair Shipped. When the reason says no answer came back, look at today’s list to see whether the pair is in it.', '“Clear” empties the card. It changes no pair.'] },
  loadError: { sel: T('so-load-error'), hl: 'The list did not load', title: 'The page could not read today’s list.', points: ['Press “Try again” to load it.', 'Scans are still saved while the list is missing.'] },
  list: { sel: T('so-list'), hl: 'Scanned out today', title: 'These are the pairs scanned out today.', points: ['The newest scan is at the top, with its time in EST.', 'Press Undo on a line to take that scan back. A line shows Undo only while you may take it back.', 'A line marked “taken back” is a scan that was undone. That pair is not Shipped by that scan.', ADMIN_EVERYONE] },
  sound: { sel: '[data-guide="sound"]', hl: 'Sound', title: 'This button turns the scan tones on or off.', points: ['A saved scan and a scan that was not saved have different tones.', 'Keep the sound on when you watch the box and not the screen.'] },
};
const ORDER = ['error', 'loadError', 'fails', 'scan', 'undoLast', 'stats', 'gap', 'list', 'sound'];
const FIRST = { error: ['error'], load_error: ['loadError'], not_saved: ['fails'], everyone: ['list'], no_undo: ['undoLast'] };

export function scanOutTour(key) {
  const k = SCAN_OUT_HELP[key] ? key : 'ready';
  if (k === 'camera') return [{ sel: '.searchrow', hl: 'The camera', title: 'The camera is reading stickers.', points: ['Hold the 1ID sticker inside the frame.', 'Each sticker it reads is saved at once and the pair is marked Shipped.', 'Press “Close camera” to stop.'] }];
  const first = FIRST[k] || [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}

const TOUR_FLOOR = tourFor(scanOutTour, new Map([[P.list, withoutPoints(P.list, ADMIN_EVERYONE)]]));

// ---- the walkthroughs once the order ledger is started ------------------------------------------
const PL = {
  ...P,
  scan: { sel: '.searchrow', hl: 'The scan box and its buttons', title: 'Scan the label of the parcel here, then the sticker of the pair.', points: ['When the parcel has a shipping label, scan the label first. Then scan the SBM-… label on the pair, not the box barcode.', 'A sticker scan is sent at once. The pair is marked Shipped and tied to its order, or the page asks you for the order.', '“Camera” uses the camera of the phone to read the sticker.', 'You can also type the number and press “Scan out”.'] },
  label: { sel: T('so-label'), hl: 'The label that was read', title: 'This is the order of the label you scanned.', points: ['The card names the platform, the order number, and the shoe and size the order still waits for.', 'When a ship-by time is on record, the card shows it in EST.', 'Scan the sticker of the pair for this parcel now.', '“Clear the label” closes the card. No pair is changed.'] },
  pick: { sel: T('so-pick'), hl: 'Which order?', title: 'The page needs the order of this pair.', points: ['The bold sentence says why the page asks.', 'Nothing is saved until you choose.', 'Pick the order in the list and press “Scan out for this order”. Or scan the shipping label, and then scan the sticker again.', '“Not now” closes the card. The pair is then not scanned out.'] },
  gap: { sel: T('so-gap'), hl: 'Orders next to scans', title: 'This line compares two totals.', points: ['It puts the pairs ordered today next to the pairs scanned out today.', 'The two totals are counted separately. A pair that ships today can belong to an order from an earlier day.', 'When a scan was tied to an order, the order is named on the line of that pair in the list.'] },
  undoLast: { ...P.undoLast, points: [...P.undoLast.points, UNDO_ORDER] },
  loadError: { ...P.loadError, points: ['Press “Try again” to load it.', 'A scan is still sent and answered while the list is missing.'] },
  list: { sel: T('so-list'), hl: 'Scanned out today', title: 'These are the pairs scanned out today.', points: ['The newest scan is at the top, with its time in EST.', 'When the scan was tied to an order, the line names the platform and the order number. A line can say “no order found” or “pre-sell pair” instead.', 'Press Undo on a line to take that scan back. A line shows Undo only while you may take it back.', 'A line marked “taken back” is a scan that was undone. That pair is not Shipped by that scan.', ADMIN_EVERYONE] },
};
const ORDER_L = ['error', 'loadError', 'pick', 'label', 'fails', 'scan', 'undoLast', 'stats', 'gap', 'list', 'sound'];
const FIRST_L = { ...FIRST, pick_label: ['pick'], pick_order: ['pick'], label_held: ['label'] };

export function scanOutLedgerTour(key) {
  const k = SCAN_OUT_LEDGER_HELP[key] ? key : 'ready';
  if (k === 'camera') return [{ sel: '.searchrow', hl: 'The camera', title: 'The camera is reading stickers.', points: ['Hold the 1ID sticker inside the frame.', 'Each sticker it reads is sent at once. The pair is marked Shipped, or a card asks you for its order.', 'Press “Close camera” to stop.'] }];
  const first = FIRST_L[k] || [];
  return [...first, ...ORDER_L.filter((p) => !first.includes(p))].map((p) => PL[p]);
}
const LEDGER_TOUR_FLOOR = tourFor(scanOutLedgerTour, new Map([[PL.list, withoutPoints(PL.list, ADMIN_EVERYONE)]]));

/** The walkthrough ONE reader gets (see `scanOutHelpFor`: the same two questions). */
export const scanOutTourFor = (admin, ledger = false) => (ledger === true ? (admin ? scanOutLedgerTour : LEDGER_TOUR_FLOOR) : (admin ? scanOutTour : TOUR_FLOOR));
