// The "?" guide on the No Box pages (site-wide guide, docs/context/page-guide.md):
//   NO_BOX_HUB_HELP / noBoxHubTour   the two cards at /no-box
//   NO_BOX_HELP / noBoxHelpKey / noBoxTour   the queue at /no-box/print-box-labels
//     (the page titled "No Box — Not Ready")
// Shown by src/components/PageGuide.jsx. Pure: no React, no server. Keep it in step with
// docs/context/no-box.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.

import { pickHelp, tourFor } from './readers.js';

export const NO_BOX_HUB_HELP = {
  ready: { tone: 'ok', title: 'Pick the job for a pair that came without a box.',
    why: 'There are two jobs. Which one fits depends on what was answered at inbound.',
    steps: ['Press “Box swap” for pairs that were set aside at inbound until their box is ready. Those pairs have no 1ID sticker yet. They get their box and their sticker on that page.',
      'Press “Print box labels” for pairs that were bought without a box. Those pairs already wear their 1ID sticker. On that page you print a box label, mark that a box was found, or use an empty box from stock.',
      'The number on each card counts the pairs that wait for that job.'] },
};
export function noBoxHubTour() {
  return [
    { sel: '[data-guide="nobox-box-swap"]', hl: 'Box swap', title: 'This card opens the Box swap page.', points: ['It is for pairs set aside at inbound until their box is ready.', 'The number counts the pairs that wait.'] },
    { sel: '[data-guide="nobox-print-box-labels"]', hl: 'Print box labels', title: 'This card opens the No Box queue.', points: ['It is for pairs that were bought without a box.', 'The number counts the pairs in the queue, on every date.'] },
  ];
}

export const NO_BOX_HELP = {
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something you pressed did not work. The red message says why.',
    steps: ['Read the red message.', 'If it says the pair is not in the No Box queue any more, somebody else already dealt with it. Nothing was changed by you.',
      'Look at the line of the pair. If the pair is still in the list, try again.'] },
  load_error: { tone: 'stop', title: 'The No Box queue could not be loaded.',
    why: 'The red message says why.',
    steps: ['Press “Try again”.', 'If the queue still does not load, check the connection of this device.'] },
  loading: { tone: 'ok', title: 'The queue is loading.',
    why: 'The page is reading the pairs that have no box.',
    steps: ['Wait a moment. The pairs appear by themselves.'] },
  empty_dates: { tone: 'warn', title: 'No pair in the queue was received on these dates.',
    why: 'The page shows the pairs that were received on the dates picked at the top. Pairs from other dates are still waiting.',
    steps: ['If a yellow message is shown, it says how many pairs of the queue are not in this list. Press “Show all dates” in it to see every pair.', 'Or use Day, Week and Month and the arrows at the top to look at other dates.'] },
  empty: { tone: 'ok', title: 'The No Box queue is empty.',
    why: 'No pair is waiting for a box.',
    steps: ['There is nothing to do on this page now.', 'A pair appears here when it is bought without a box and placed in the No Box queue. A pair set aside at inbound for a box swap is on the Box swap page.'] },
  view_only: { tone: 'ok', title: 'You can look at this queue, but not change it.',
    why: 'These pairs have no box, so they are not ready for listing. The warehouse team gives each pair a box.',
    steps: ['Each line shows the pair and its status.', 'A pair leaves this list when the warehouse marks that it has a box. After that it is In Stock and shows on your pages.',
      'Use the dates at the top, or “Show all dates”, to see pairs from other days.'] },
  hidden: { tone: 'warn', title: 'More pairs are in the queue than this page shows.',
    why: 'The page shows the pairs received on the dates picked at the top. The yellow message says how many other pairs wait.',
    steps: ['Press “Show all dates” to see every pair in the queue.', 'Or use Day, Week and Month and the arrows to pick other dates.'] },
  ready: { tone: 'ok', title: 'Give each pair in the queue a box.',
    why: 'These pairs have no box. A pair without a box is not sold, so it is not listed and the PH team does not see it.',
    steps: ['When you found a box for a pair, press “Box found → With Box” on its line. The pair is marked With Box and In Stock at once, it leaves this list, and the PH team can now see it. Its 1ID sticker stays the same.',
      'To put an empty box from our stock on the pair, press “Use a box from stock”. The page lists the empty boxes that fit this shoe and size. “Use one” puts the box on the pair and takes that box out of stock.',
      'Press “Box label” to print a label like the one on the original box. When the pair has no barcode number on file, the page asks for it first.',
      '“Other status…” is for a pair that leaves the queue for another reason. The page asks you to confirm.',
      '“Print box labels (all …)” prints one box label for every pair in the list.'],
    tip: 'There is no undo for “Box found → With Box”. Press it only when the pair is in a box.' },
};

// ---- one object per reader (2026-12-29) -----------------------------------------------------
// "Every situation" lists every key of the object the guide is given, so the page passes
// `noBoxHelpFor(canEdit)` and `noBoxTourFor(canEdit)`. The PH team only looks at this queue: it
// has the dates and nothing to press on a pair, so it gets no text about the buttons of a pair.
const VIEW_KEYS = ['error', 'load_error', 'loading', 'empty_dates', 'empty', 'view_only'];
const EDIT_KEYS = ['error', 'load_error', 'loading', 'empty_dates', 'empty', 'hidden', 'ready'];
const HELP_VIEW = pickHelp(NO_BOX_HELP, VIEW_KEYS);
const HELP_EDIT = pickHelp(NO_BOX_HELP, EDIT_KEYS);
/** The texts ONE reader can open: `canEdit` = the warehouse and admins, else the PH team. */
export const noBoxHelpFor = (canEdit) => (canEdit ? HELP_EDIT : HELP_VIEW);
/** The text used when the key is not one of this reader's (it never should be). */
export const noBoxFallback = (canEdit) => (canEdit ? 'ready' : 'view_only');

/**
 * Which text fits the screen. Order: a red message from something the person pressed, then a
 * queue that cannot be read, then the exact reason the list is empty, then view-only, then
 * pairs hidden by the dates.
 *   s = { error, hasRows, loadError, count, canEdit, queueEmpty (all dates shown, or Home's count is 0), hidden }
 */
export function noBoxHelpKey(s = {}) {
  if (s.error) return 'error';
  if (!s.hasRows) return s.loadError ? 'load_error' : 'loading';
  if (!s.count) return s.queueEmpty ? 'empty' : 'empty_dates';   // "empty" only when the whole queue is known to be empty
  if (!s.canEdit) return 'view_only';
  if (s.hidden > 0) return 'hidden';
  return 'ready';
}

const T = (id) => `[data-testid="${id}"]`;
const P = {
  error: { sel: '.app .error.mt', hl: 'The red message', title: 'Something you pressed did not work.', points: ['The message says why.', 'Look at the line of the pair before you try again.'] },
  loadError: { sel: T('nobox-load-error'), hl: 'The queue did not load', title: 'The page could not read the queue.', points: ['Press “Try again”.'] },
  dates: { sel: '.cal-modes', hl: 'Day, Week, Month', title: 'These buttons pick the dates.', points: ['The list shows the pairs that were received on these dates, in EST.', 'The arrows next to them go to the dates before and after.'] },
  allDates: { sel: T('nobox-all-dates'), hl: 'All dates', title: 'The list shows every date.', points: ['Press “Pick dates” to choose a day, a week or a month again.'] },
  hidden: { sel: T('nobox-hidden'), hl: 'Pairs on other dates', title: 'These pairs are in the queue but not in the list.', points: ['They were received on other dates, or the list is at its limit of 2,000 pairs.', 'Press “Show all dates” to see the pairs from other dates.'] },
  printAll: { sel: '[data-guide="nobox-print-all"]', hl: 'Print box labels (all)', title: 'This button prints a box label for every pair in the list.', points: ['A box label has the barcode, the style code and the size, like the label on the original box.'] },
  actions: { sel: '.nobox-cell-actions', hl: 'The buttons of one pair', title: 'These buttons work on this pair.', points: ['“Box found → With Box” marks the pair With Box and In Stock at once. There is no undo.', '“Use a box from stock” puts an empty box from our stock on the pair.', '“Box label” prints the box label of this pair.', '“Other status…” gives the pair another status after you confirm. The pair then leaves the queue.'] },
  line: { sel: '.nobox-table tbody tr, .dcards .dcard', hl: 'One pair', title: 'One line is one pair without a box.', points: ['It shows the 1ID number, the shoe, the size, the style code, the day it was received in EST and who received it.'] },
};
const ORDER = ['error', 'loadError', 'hidden', 'dates', 'allDates', 'printAll', 'line', 'actions'];
const FIRST = { hidden: ['hidden'], empty_dates: ['hidden'] };

export function noBoxTour(key) {
  const k = NO_BOX_HELP[key] ? key : 'ready';
  const first = FIRST[k] || [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}

// The PH team's tour has no step about the buttons it does not have.
const TOUR_VIEW = tourFor(noBoxTour, new Map([[P.printAll, null], [P.actions, null]]));
/** The walkthrough ONE reader gets (see `noBoxHelpFor`). */
export const noBoxTourFor = (canEdit) => (canEdit ? noBoxTour : TOUR_VIEW);
