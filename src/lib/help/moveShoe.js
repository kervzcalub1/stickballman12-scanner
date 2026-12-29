// The "?" guide on the Move Shoe page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `moveShoeHelpKey(state)` turns what the screen shows into ONE key,
//   `MOVE_SHOE_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `moveShoeTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/move-shoe.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `moveShoeHelpFor(admin)` and `moveShoeTourFor(admin)`. Only an
// admin has the “Everyone” button, so only an admin gets the text about it. `MOVE_SHOE_HELP`
// below is the one source of the texts.
import { pickHelp, withoutPoints, tourFor } from './readers.js';

const ADMIN_EVERYONE = 'An admin sees an “Everyone” button that lists the moves of all people.';

export const MOVE_SHOE_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed the camera button to open the camera. The camera reads the barcode of a 1ID sticker, one pair after another.',
    steps: ['Hold the 1ID sticker of the pair inside the frame.', 'When the camera reads it, the move is saved at once. A green block tells you the pair is at the location shown under “Moving to”.', 'Press the camera button again to stop scanning.'] },
  sites_failed: { tone: 'stop', title: 'The saved locations could not be loaded.',
    why: 'The page needs the list of saved locations to know where the pairs can go. The server did not send it.',
    steps: ['Press “Try again”.', 'If the list still does not load, check the connection of this device.', 'This page cannot move a pair until a saved location is picked.'] },
  to_gone: { tone: 'warn', title: 'The location this page was opened with is not saved any more.',
    why: 'The link or the refresh named a location that is not in the saved list now. No destination is picked.',
    steps: ['Pick where the pairs are going in the box “Step 1 · Where are the pairs going?”.', 'After that, scan the 1ID sticker on each pair you carry to that location.'] },
  sites_loading: { tone: 'ok', title: 'The saved locations are loading.',
    why: 'The page is reading the list of saved locations.',
    steps: ['Wait a moment. The list fills in by itself.', 'Then pick where the pairs are going.'] },
  no_destination: { tone: 'warn', title: 'Pick where the pairs are going first.',
    why: 'The scan box is grey and cannot be used until a location is picked, so that no pair is moved to the wrong place.',
    steps: ['Pick the location in the box “Step 1 · Where are the pairs going?”.', 'The location then stays at the top of the page. It is kept in the page address, so a refresh keeps it while that location is still saved.', 'After that, scan the 1ID sticker of each pair you carry there.'] },
  changing: { tone: 'warn', title: 'You are changing the destination.',
    why: 'You pressed “Change”. The box “Change to” is open, and the old destination is still the one in use.',
    steps: ['Pick the new location in the box “Change to”. A pair you scan after that goes to the new location, unless the scan is refused. A scan you made before it keeps the old one.', 'Press “Keep” to close the box and keep the destination that is shown.', 'Pairs that you already moved stay where they were moved.'] },
  not_moved: { tone: 'stop', title: 'The red block is the answer to your last scan or Undo.',
    why: 'For a scan, the red block says the pair was NOT moved, and why. For an Undo, the block says whether the take-back was refused or its answer did not arrive.',
    steps: ['Read the first line of the red block. It is the reason.', 'When it says “Not a sticker”, you scanned a shelf label or the box barcode. Scan the SBM-… label on the pair.',
      'When it says the pair is already at this location, there is nothing to do for that pair.',
      'When it says Sold, Shipped or Probably Sold, or that the sticker is on an empty shoe box, nothing is moved. Do what the block says, or set the pair aside and tell a lead.',
      'When it says no answer came back for a scan, the move may have been saved. Look at today’s list. If the pair is in it, the move was saved. If it is not, scan the pair again.',
      'When it says the sticker is not in the system, the sticker is not linked to a pair. Set the pair aside and tell a lead.',
      'When it says “Not taken back”, the server refused your Undo and nothing was changed. When it says no answer came back, look at the line of that pair in the list: if it says “taken back”, the take-back worked, and if it does not, press Undo again.',
      'The block stays until your next scan, or until you pick another destination. The scans that were not moved are also kept in the card “scans not moved”, until you clear it or refresh the page.'] },
  taken_back: { tone: 'ok', title: 'The last move was taken back.',
    why: 'You pressed Undo. The pair is back at the location it had before that move.',
    steps: ['Put the pair back at the location the block shows, or scan it again to move it.', 'Keep scanning the other pairs. The destination at the top has not changed.'] },
  load_error: { tone: 'warn', title: 'Today’s list could not be loaded.',
    why: 'The page could not read the list of pairs moved today. Moving still works.',
    steps: ['Keep scanning if you need to. Every move is still saved at once.', 'Press “Try again” to load the list.', 'The Undo buttons are in the list, so wait until the list is back before you take a move back.'] },
  everyone: { tone: 'ok', title: 'The list shows everyone’s moves today.',
    why: 'You are an admin and pressed “Everyone”. Each line shows who moved the pair.',
    steps: ['An admin can press Undo on any line, also on an old one.', 'The server can refuse a take-back. It does so when the move was already taken back, when the pair was moved again or counted after that move, when the pair is not at that location any more, when the pair is no longer in the system, or when the pair is Sold, Shipped or Probably Sold now. The red block says why.', 'Press “Only mine” to see your own moves.'] },
  moved: { tone: 'ok', title: 'The last pair was moved.',
    why: 'The green block shows the shoe, the location it came from and the location it is at now. The move is already saved.',
    steps: ['Scan the next pair. There is no Save button.', 'If that was the wrong pair, press “↶ Undo last”. When the take-back works, the pair goes back to the location it came from.',
      'A move changes only the location of the pair. Its status, its 1ID sticker and its listings stay as they are.'] },
  ready: { tone: 'ok', title: 'Scan each pair you carry to this location.',
    why: 'The location under “Moving to” is where a pair goes when its scan is accepted. Each scan is saved at once, with no Save button.',
    steps: ['Scan the 1ID sticker (SBM-…) on the pair. Do not scan the box barcode or a shelf label.', 'A green block means the pair is moved. A red block means the scan was refused, or that no answer came back. With the sound on, the two have different tones.',
      'When the red block says no answer came back, look at today’s list before you scan the pair again. If the pair is in the list, the move was saved.',
      'Press “Change” to pick another destination.', 'If you scanned the wrong pair, press “↶ Undo last”. You can take back your own move for 30 minutes. After that, ask an admin.',
      'A take-back can be refused, for example when the pair was moved again or counted after that move, is not at that location any more, or is Sold, Shipped or Probably Sold now. The red block says why.'],
    tip: 'You do not have to wait between scans. Scans made quickly are saved one after another, in order.' },
};

// ---- one object per reader ------------------------------------------------------------------
const HELP_FLOOR = pickHelp(MOVE_SHOE_HELP, Object.keys(MOVE_SHOE_HELP).filter((k) => k !== 'everyone'));
/** The texts ONE reader can open: an admin gets all of them, the warehouse all but “Everyone”. */
export const moveShoeHelpFor = (admin) => (admin ? MOVE_SHOE_HELP : HELP_FLOOR);

/**
 * Which text fits the screen. Order: what is open (camera), then why no destination can be
 * picked, then no destination, then what the person is doing (changing), then the answer to
 * the last scan, then the list.
 *   s = { camera, to, toGone, sites: 'loading'|'ok'|'failed', hasSites, changing,
 *         last: 'ok'|'err'|'undo'|null, hasToday, loadError, everyone }
 */
export function moveShoeHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (!s.to) {
    if (s.sites === 'failed') return 'sites_failed';
    if (s.toGone) return 'to_gone';
    if (s.sites === 'loading' && !s.hasSites) return 'sites_loading';
    return 'no_destination';
  }
  if (s.changing) return 'changing';
  if (s.last === 'err') return 'not_moved';
  if (s.last === 'undo') return 'taken_back';
  if (!s.hasToday && s.loadError) return 'load_error';
  if (s.everyone) return 'everyone';
  if (s.last === 'ok') return 'moved';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const P = {
  pick: { sel: '.mv-pick', hl: 'Where the pairs are going', title: 'Pick the destination in this box.', points: ['The list holds the saved locations of the warehouse.', 'A pair you scan after that is moved to the location you pick, unless the scan is refused. The sticker stays on the pair.'] },
  where: { sel: T('move-where'), hl: 'Moving to', title: 'This is where every scanned pair goes.', points: ['The number under the name counts the pairs moved to this location today.', 'Press “Change” to pick another location. Press “Keep” to close the box without a change.'] },
  scan: { sel: '.mv-scan', hl: 'The scan box', title: 'Scan the sticker of the pair here.', points: ['Scan the SBM-… label on the pair, not the box barcode and not a shelf label.', 'The move is saved at once.', 'The camera button uses the camera of the phone to read the sticker.', 'When you type a number, a “Move” button appears. Press it to move that pair.'] },
  hint: { sel: T('move-hint'), hl: 'Ready', title: 'The page is ready for the first scan.', points: ['Scan each pair you carry to the location named here.'] },
  result: { sel: T('move-result'), hl: 'The last scan', title: 'This block is the answer to your last scan.', points: ['Green with “Moved” means the pair is at the new location.', 'Red means the pair was NOT moved, or an Undo was refused or got no answer. The first line says which.', 'A block that says “Taken back” means a move was undone.', 'The block stays until the next scan, or until you pick another destination.'] },
  undoLast: { sel: T('move-undo-last'), hl: '↶ Undo last', title: 'This button takes back your newest move.', points: ['The button names the pair it takes back.', 'When the take-back works, the pair goes back to the location it came from.', 'It works on your own moves for 30 minutes. It is grey when you have no move that new, and while a scan is being saved.'] },
  loadError: { sel: T('move-load-error'), hl: 'The list did not load', title: 'The page could not read today’s list.', points: ['Press “Try again” to load it.', 'Moves are still saved while the list is missing.'] },
  list: { sel: T('move-list'), hl: 'Moved today', title: 'These are the pairs moved today.', points: ['Each line shows the shoe, the location it came from, the location it went to and the time in EST.', 'Press Undo on a line to take that move back. A line shows Undo only while you may take it back.', 'A line marked “taken back” is a move that was undone.', ADMIN_EVERYONE] },
  fails: { sel: T('move-fails'), hl: 'Scans not moved', title: 'These scans were not moved.', points: ['Tap the card to open it. Each line has the sticker number, the reason and the time in EST.', '“Clear the list” empties the card. It changes no pair.', 'The card is kept only on this screen. A refresh empties it.'] },
  sound: { sel: '[data-guide="sound"]', hl: 'Sound', title: 'This button turns the scan tones on or off.', points: ['A move that was saved and a scan that was not moved have different tones.'] },
};
const ORDER = ['pick', 'where', 'scan', 'hint', 'result', 'undoLast', 'loadError', 'list', 'fails', 'sound'];
const FIRST = { not_moved: ['result'], taken_back: ['result'], moved: ['result'], load_error: ['loadError'], everyone: ['list'], changing: ['pick'] };

export function moveShoeTour(key) {
  const k = MOVE_SHOE_HELP[key] ? key : 'ready';
  if (k === 'camera') return [{ sel: '.mv-scan', hl: 'The camera', title: 'The camera is reading stickers.', points: ['Hold the 1ID sticker inside the frame.', 'Each sticker it reads is sent at once. A pair that is accepted is moved to the location under “Moving to”, and a green block says so.', 'Press the camera button again to stop.'] }];
  const first = FIRST[k] || [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}

const TOUR_FLOOR = tourFor(moveShoeTour, new Map([[P.list, withoutPoints(P.list, ADMIN_EVERYONE)]]));
/** The walkthrough ONE reader gets (see `moveShoeHelpFor`). */
export const moveShoeTourFor = (admin) => (admin ? moveShoeTour : TOUR_FLOOR);
