// The "?" guide on My Scans / Scan History (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `myScansHelpKey(state)` turns what the screen shows into ONE key,
//   `MY_SCANS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `myScansTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/inventory.md ("My Scans").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// what was scanned: nothing on it changes a pair, a count or a scan.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `myScansHelpFor(canCount)`. The PH team's Scan History has
// no way to Stock Check, so its texts do not send anybody there. `MY_SCANS_HELP` below is the
// one source of the texts. The tour names no button of one reader only, so it is shared.
import { pickHelp, withoutSteps } from './readers.js';

const MAKE_A_COUNT = 'To make a count, open Stock Check, scan a box, and press “Count this size”.';

export const MY_SCANS_HELP = {
  load_error: { tone: 'stop', title: 'The history could not be read.',
    why: 'The red message says why. If lines are still shown under it, they are from the last time the page was read and may be old.',
    steps: ['Press “Try again”.', 'If the message comes back, check the connection of this device.'] },
  loading: { tone: 'ok', title: 'The history is loading.',
    why: 'The page is reading the scans for the dates and the person that are picked.',
    steps: ['Wait a moment. The lines appear by themselves.'] },
  error: { tone: 'stop', title: 'The file could not be made.',
    why: 'You pressed “CSV” or “PDF”, and the file was not built. The red message says why.',
    steps: ['Press the button again.', 'If it fails again, pick a shorter period and try once more.'] },
  capped: { tone: 'warn', title: 'Only the newest 5,000 lines are shown.',
    why: 'This tab holds more lines than the page shows. The numbers at the top, the CSV and the PDF leave the older lines out.',
    steps: ['Pick a shorter period with Day, Week and Month.', 'Or pick one person in the box “Whose”.', 'Do not use the totals on this screen as the whole period while the yellow message is shown.'] },
  received_empty: { tone: 'ok', title: 'No pair was received in this period.',
    why: 'The tab “Received” lists the pairs that were scanned in on Receiving, for the person and the dates picked.',
    steps: ['Check the dates at the top. The days are in EST.', 'Check the box “Whose”. “Everyone” shows the pairs of all people.'] },
  received: { tone: 'ok', title: 'These are the pairs that were received.',
    why: 'One line is one pair that was scanned in on Receiving. The line at the top counts the pairs, the batches and the different shoes.',
    steps: ['Each line has the shoe, the size, the 1ID number, the time it was scanned in EST, the batch, and the status and the location of the pair now.',
      'Use “Order” to read the day from the first scan or from the newest scan.', 'Press “CSV” or “PDF” to download this tab for the dates shown.'] },
  scans_empty: { tone: 'ok', title: 'Nothing was scanned on Stock Check in this period.',
    why: 'The tab “Stock Check” lists the scans that were made on the Stock Check page.',
    steps: ['Check the dates and the box “Whose”.', 'A scan made on Stock Check shows up here by itself.'] },
  scans: { tone: 'ok', title: 'These are the scans made on Stock Check.',
    why: 'One line is one scan, with the code that was scanned, what the page answered, and the time in EST.',
    steps: ['The number on the right is how many pairs Shopify held for that size at the time of the scan.', 'Use “Order” to read from the first scan or from the newest scan.', 'Press “CSV” or “PDF” to download this tab.'] },
  counts_empty: { tone: 'ok', title: 'No count was made in this period.',
    why: 'The tab “Counts” lists the counts that were run on Stock Check.',
    steps: [MAKE_A_COUNT, 'Check the dates and the box “Whose”.'] },
  counts: { tone: 'ok', title: 'These are the counts that were run.',
    why: 'One line is one count of one shoe in one size. The line at the top says how many are finished, and how many matched, were short or had extra pairs.',
    steps: ['The large number is the pairs that were counted. The small number under it is what Shopify held.', 'The result line says whether the count matched, was short or had extra pairs.', 'Press “CSV” or “PDF” to download this tab.'] },
};

// ---- one object per reader ------------------------------------------------------------------
const HELP_NO_COUNT = pickHelp(MY_SCANS_HELP, Object.keys(MY_SCANS_HELP), { counts_empty: withoutSteps(MY_SCANS_HELP.counts_empty, MAKE_A_COUNT) });
/** The texts ONE reader can open: `canCount` = this reader's page links to Stock Check (the warehouse and admins). */
export const myScansHelpFor = (canCount) => (canCount ? MY_SCANS_HELP : HELP_NO_COUNT);

/**
 * Which text fits the screen. Order: a history that cannot be read, then a file that could
 * not be made, then a tab that is cut off, then the tab that is open (empty or not).
 *   s = { hasData, loadError, error, capped, tab: 'received'|'scans'|'counts', rows }
 */
export function myScansHelpKey(s = {}) {
  if (s.loadError) return 'load_error';   // also when older lines are still on the screen
  if (!s.hasData) return 'loading';
  if (s.error) return 'error';
  if (s.capped) return 'capped';
  const tab = s.tab === 'counts' ? 'counts' : s.tab === 'scans' ? 'scans' : 'received';
  return s.rows ? tab : `${tab}_empty`;
}

const T = (id) => `[data-testid="${id}"]`;
const P = {
  loadError: { sel: T('myscans-load-error'), hl: 'The history did not load', title: 'The page could not read the history.', points: ['Press “Try again”.'] },
  capped: { sel: T('myscans-capped'), hl: 'Not every line is shown', title: 'This tab is cut off at 5,000 lines.', points: ['Pick a shorter period or one person to see every line.'] },
  dates: { sel: '.cal-modes', hl: 'Day, Week, Month', title: 'These buttons pick the dates.', points: ['The page shows the scans of these days, in EST.', 'The arrows next to them go to the days before and after.'] },
  tabs: { sel: '.myscans-bar .seg', hl: 'The three tabs', title: 'Each tab is one kind of scan.', points: ['“Received” is the pairs scanned in on Receiving.', '“Stock Check” is the scans made on the Stock Check page.', '“Counts” is the counts run on Stock Check.', 'The number on each tab counts its lines.'] },
  who: { sel: '.myscans-who', hl: 'Whose', title: 'This box picks the person.', points: ['“Everyone” shows the scans of all people, with the name on each line.', 'Pick a name to see the scans of that person.'] },
  dl: { sel: '.myscans-dl', hl: 'CSV and PDF', title: 'These buttons download the open tab.', points: ['The file holds the lines that are shown, in the order that is shown.'] },
  list: { sel: '.myscans-list', hl: 'The lines', title: 'One line is one scan, one pair or one count.', points: ['Nothing on this page can be changed. Every line was recorded when the scan was made.'] },
};

export function myScansTour(key) {
  const k = MY_SCANS_HELP[key] ? key : 'received';
  const first = k === 'capped' ? ['capped'] : [];
  const order = ['loadError', 'capped', 'dates', 'tabs', 'who', 'dl', 'list'];
  return [...first, ...order.filter((p) => !first.includes(p))].map((p) => P[p]);
}
