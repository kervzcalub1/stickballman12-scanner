// The "?" guide on the Box swap page, /no-box/box-swap (site-wide guide,
// docs/context/page-guide.md). Shown by src/components/PageGuide.jsx:
//   `boxSwapHelpKey(state)` turns what the screen shows into ONE key,
//   `BOX_SWAP_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `boxSwapTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/no-box.md ("Box swap").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.

export const BOX_SWAP_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “Camera”. The camera reads the box barcode of the shoe, and after that the 1ID sticker.',
    steps: ['Hold the barcode on the shoe box inside the frame to pick the shoe and its size.', 'Then hold the 1ID sticker inside the frame. That sticker number goes on the pair.', 'Press “Close camera” to stop.'] },
  load_error: { tone: 'stop', title: 'The list of pairs waiting for a box could not be loaded.',
    why: 'The red message says why. Without the list the page cannot tell which pair a scan belongs to.',
    steps: ['Press “Try again”.', 'If the list still does not load, check the connection of this device.'] },
  loading: { tone: 'ok', title: 'The list is loading.',
    why: 'The page is reading the pairs that were set aside at inbound until their box is ready.',
    steps: ['Wait a moment. The list appears by itself.'] },
  problem: { tone: 'stop', title: 'The last scan did not go through.',
    why: 'The yellow message under the top text says why. Read it before you scan again.',
    steps: ['If it says to scan the shoe first, scan the barcode on the shoe box or press the shoe in the list. Then scan the 1ID sticker.',
      'If it says nothing waiting has that UPC, check the size on the box, or type the style code to find the shoe in the list.',
      'If it says the sticker is already on another pair, already used or voided, take a fresh sticker and scan that one.',
      'If it says no answer came back, look at the number waiting for that size in the list. If the number went down by one, the swap was saved. If it did not, do the swap again.',
      'If it says someone else just swapped that pair, scan the next pair.'] },
  target: { tone: 'warn', title: 'A shoe is picked. Scan the 1ID sticker that goes on it.',
    why: 'The box “Next sticker goes on” names the shoe and the size. The next sticker you scan goes on one pair of that size.',
    steps: ['Put the pair in its box and stick a 1ID sticker on it. Then scan that sticker. The pair takes that number, is marked With Box and In Stock, and the PH team can now see it.',
      'Press “Box label” to print a box label with the barcode of the shoe for this pair.',
      'If you have no roll sticker, press “No sticker? Print its VIN”. The page asks you to confirm. The pair is then boxed and In Stock under its own system number, and that number prints as a label to stick on the shoe.',
      'If no box will come for this pair, press “No box coming”. The page asks you to confirm. One pair moves to the No Box queue, and its label prints so the shoe has a sticker.',
      'Press “Cancel” to pick another shoe. Nothing is changed.'],
    tip: 'Pairs of one shoe and one size are the same for this page. The pair that has waited longest is taken first.' },
  narrowed_none: { tone: 'ok', title: 'Nothing waiting matches what you typed.',
    why: 'No pair that waits for a box has that style code.',
    steps: ['Press “Show all” to see every pair that waits.', 'Check the style code on the box and type it again.'] },
  empty: { tone: 'ok', title: 'No pair is waiting for a box swap.',
    why: 'Every pair that was set aside at inbound has its box, or was moved to the No Box queue.',
    steps: ['There is nothing to do on this page now.', 'A pair appears here when it is received with the answer “Box swap” at inbound.'] },
  narrowed: { tone: 'ok', title: 'The list is narrowed to what you typed.',
    why: 'Only the shoes whose style code matches are shown.',
    steps: ['Press the size you have in your hand. Then scan the 1ID sticker that goes on it.', 'Press “Show all” to see every pair that waits.'] },
  ready: { tone: 'ok', title: 'Give each waiting pair its box and its sticker.',
    why: 'These pairs came without a box and were set aside. They are on their order, but they are not listed and the PH team does not see them yet.',
    steps: ['When the box of a pair is ready, scan the barcode on the shoe box. You can also type the style code, or press the shoe in the list.',
      'Then put a 1ID sticker on the pair and scan that sticker. The pair takes that number, is marked With Box and In Stock, and the PH team can now see it.',
      'The button at the end of a line prints box labels for every pair of that size.'],
    tip: 'You do not have to wait between scans. Scans made quickly are handled one after another, in order.' },
};

/**
 * Which text fits the screen. Order: the camera, then a list that cannot be read, then a scan
 * that did not go through (the message stays until the next action), then what the person is
 * doing (a picked shoe), then the list.
 *   s = { camera, hasRows, loadError, total, shown, filter, target, problem }
 */
export function boxSwapHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (!s.hasRows) return s.loadError ? 'load_error' : 'loading';
  if (s.problem) return 'problem';
  if (s.target) return 'target';
  if (!s.total) return 'empty';
  if (s.filter) return s.shown ? 'narrowed' : 'narrowed_none';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const P = {
  flash: { sel: '.scan-flash', hl: 'The answer to your last action', title: 'This message is the answer to the last scan or button.', points: ['A green message means it worked.', 'A yellow message means the scan did not go through. It says why and what to do.', 'The message stays until your next action.'] },
  target: { sel: '.boxswap-target', hl: 'Next sticker goes on', title: 'This is the shoe and the size that is picked.', points: ['The next 1ID sticker you scan goes on one pair of this size.', '“Box label” prints a box label for it.', '“No sticker? Print its VIN” boxes the pair under its own system number and prints that number. It asks you to confirm first.', '“No box coming” moves one pair to the No Box queue. It asks you to confirm first.', '“Cancel” unpicks the shoe and changes nothing.'] },
  scan: { sel: '.searchrow', hl: 'The scan box and its buttons', title: 'One box takes every scan.', points: ['A box barcode picks the shoe and its size.', 'A typed style code narrows the list. When only one size matches, it is picked.', 'A 1ID sticker goes on the picked shoe. A sticker scanned before a shoe is picked is not used.', '“Camera” uses the camera of the phone.'] },
  loadError: { sel: '[data-testid="boxswap-load-error"]', hl: 'The list did not load', title: 'The page could not read the waiting list.', points: ['Press “Try again”.'] },
  head: { sel: '.boxswap-head', hl: 'Waiting for a box', title: 'This line counts the pairs that wait.', points: ['The number counts every waiting pair, also when the list is narrowed.', '“Show all” is shown when the list is narrowed. It shows every pair again.'] },
  list: { sel: '[data-guide="boxswap-list"]', hl: 'The waiting pairs', title: 'One line is one shoe in one size.', points: ['The number after × is how many pairs of that size wait.', 'The small line has the barcode number on file, the order and the day the oldest pair came in, in EST.', 'Press a line to pick that shoe and size.', 'The button at the end of the line prints box labels for every pair of that size.'] },
};

export function boxSwapTour(key) {
  const k = BOX_SWAP_HELP[key] ? key : 'ready';
  if (k === 'camera') return [{ sel: '.searchrow', hl: 'The camera', title: 'The camera reads the box barcode, then the sticker.', points: ['Hold the barcode on the shoe box inside the frame to pick the shoe.', 'Then hold the 1ID sticker inside the frame.', 'Press “Close camera” to stop.'] }];
  const first = k === 'problem' ? ['flash'] : k === 'target' ? ['target'] : k === 'load_error' ? ['loadError'] : [];
  const order = ['flash', 'target', 'scan', 'loadError', 'head', 'list'];
  return [...first, ...order.filter((p) => !first.includes(p))].map((p) => P[p]);
}
