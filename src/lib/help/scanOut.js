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
import { pickHelp, withoutPoints, tourFor } from './readers.js';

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
/** The texts ONE reader can open: an admin gets all of them, the warehouse all but “Everyone”. */
export const scanOutHelpFor = (admin) => (admin ? SCAN_OUT_HELP : HELP_FLOOR);

/**
 * Which text fits the screen. Order: what is open (camera), then a take-back that failed, then
 * a list that could not be read, then scans that were not saved, then the ordinary states.
 *   s = { camera, error, hasToday, loadError, fails, everyone, rows, canUndoLast }
 */
export function scanOutHelpKey(s = {}) {
  if (s.camera) return 'camera';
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
/** The walkthrough ONE reader gets (see `scanOutHelpFor`). */
export const scanOutTourFor = (admin) => (admin ? scanOutTour : TOUR_FLOOR);
