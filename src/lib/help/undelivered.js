// The "?" guide on the Undelivered Tracking page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `undeliveredHelpKey(state)` turns what the screen shows into ONE key,
//   `UNDELIVERED_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `undeliveredTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/undelivered.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The warehouse, the PH
// team and admins all have the same buttons here. The "Mark delivered" dialog has no key: its
// own words are its guide.

export const UNDELIVERED_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No tracking number is shown, so nothing can be ticked, saved or marked yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the tracking numbers.',
    why: 'It reads the numbers that were added in the period picked in the first box.',
    steps: ['Wait until the list appears.'] },
  rechecking: { tone: 'ok', title: 'The page is asking 17TRACK for news.',
    why: 'You pressed the re-check button. The page asks 17TRACK what it holds now for every number that has not moved for the days you typed.',
    steps: ['Wait until the button stops saying “Asking 17TRACK…”. A green line then says what was found.'] },
  error: { tone: 'stop', title: 'Something did not go through.',
    why: 'The red message says what was not done. It can be the list that was not read again, a re-check, a file or an “Undo”.',
    steps: ['Read the red message.', 'When it says “A re-check just ran — wait a minute.”, wait a minute and press the re-check button again.', 'Otherwise do the step again.'] },
  marked_empty: { tone: 'ok', title: 'Nobody marked a number delivered by hand in this period.',
    why: 'This tab lists the numbers that a person marked delivered, by the day they did it. The first box picks the period.',
    steps: ['If the first box is not “All time”, pick a longer period there to look further back.', 'Press “Not delivered” to go back to the numbers we are waiting on.'] },
  marked: { tone: 'ok', title: 'These numbers were marked delivered by hand.',
    why: 'A person checked the courier’s own page and said the parcel was delivered. Each line shows the day of delivery, who marked it, when, and their note.',
    steps: ['Press “Undo” on a line that was marked by mistake, and confirm. The number goes back to what the courier feed said before.',
      'Press “Not delivered” to go back to the numbers we are waiting on.'],
    tip: 'The search box, the sort buttons, the source buttons and the skip box do not change this tab. Only the period box does.' },
  empty: { tone: 'ok', title: 'No tracking number is waiting in this period.',
    why: 'No number is waiting. A number leaves this list when it was delivered, received or counted in at the warehouse, marked delivered by hand, or when every line of its online order was cancelled.',
    steps: ['If the first box is not “All time”, pick a longer period there to look further back.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'Numbers are waiting in this period, but none fits the words you typed with the other filters as they are.',
    steps: ['Clear the search box.', 'The search reads the tracking number, the PO or order code, the supplier or store, the store’s order number and the courier’s name.'] },
  empty_skip: { tone: 'ok', title: 'Every waiting number is newer than the days you skip.',
    why: 'The second box hides the numbers added in the last few days, and nothing older is waiting with the filters as they are.',
    steps: ['Set the second box to “Show everything”.'] },
  empty_source: { tone: 'ok', title: 'No number of this kind is waiting.',
    why: 'You picked “PO labels” or “Online orders”, and no waiting number in this period is of that kind.',
    steps: ['Press “All” to see both kinds.'] },
  capped: { tone: 'warn', title: 'This list shows up to 2,000 numbers.',
    why: 'The list reached its limit of 2,000 numbers. It holds the newest ones. When the period has more, the older ones are not on the screen and not in the files.',
    steps: ['Pick a shorter period in the first box, until the red message is gone.', 'Do not use this list or its files as the whole period while the red message is shown.'] },
  rechecked: { tone: 'ok', title: 'The re-check is done, and the green line says what it found.',
    why: 'The page asked 17TRACK about the numbers that had not moved. A number that turned out delivered has left the list.',
    steps: ['Read the green line. It says how many numbers were re-checked, how many had news, and how many still have no movement. Or it says that no number has gone that long without movement.',
      'When it says that more are to go, press the re-check button again.',
      'For a number that 17TRACK does not track, press the number to open it on the courier’s own site.'] },
  none_ticked: { tone: 'warn', title: 'No number is ticked.',
    why: 'Only ticked lines go into the PDF, the CSV and the courier links, so “⬇ PDF” and “⬇ CSV” cannot be pressed now.',
    steps: ['Tick the box at the top of the first column to tick every line that is shown.', 'Or tick only the lines you want to chase.'] },
  ready: { tone: 'ok', title: 'Each line is one parcel we are still waiting on.',
    why: 'A line is a tracking number on a purchase order or an online order that the courier feed does not call delivered, and that is on no receiving batch at the warehouse.',
    steps: ['A parcel added a few days ago is usually just on its way. Untick it, or use the second box to skip the newest ones.',
      'Press a tracking number to open it on the courier’s own site. 17TRACK can be behind the courier.',
      'When the courier’s site says Delivered, press “✓ Mark delivered” on that line.',
      'Press “⬇ PDF” or “⬇ CSV” to save the ticked lines as the list to chase.'],
    tip: 'A number leaves this list by itself when the courier feed says Delivered, or when a receiving batch at the warehouse holds that tracking number.' },
};

/**
 * Which text fits the screen. Order: nothing read yet, then what is being done (a re-check
 * that is running), then an error, then the tab that is open, then the exact reason the list
 * is empty, then warnings about the list, then the ordinary states.
 *   s = { loaded, error, view, all, shown, marked, q, skip, source, capped, rechecking, rechecked, picked }
 */
export function undeliveredHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.rechecking) return 'rechecking';
  if (s.error) return 'error';
  if (s.view === 'marked') return s.marked ? 'marked' : 'marked_empty';
  if (!s.shown) {
    if (!s.all) return 'empty';
    if (s.q) return 'empty_search';
    if (s.skip) return 'empty_skip';
    return 'empty_source';
  }
  if (s.capped) return 'capped';
  if (s.rechecked) return 'rechecked';
  if (!s.picked) return 'none_ticked';
  return 'ready';
}

const P = {
  failed: { sel: '.und-page [data-testid="und-load-failed"]', hl: 'The list was not loaded', title: 'The list could not be read.', points: ['Press “↻ Try again” to read it once more.'] },
  error: { sel: '.und-page [data-testid="und-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It stays until the list is read again.'] },
  capped: { sel: '.und-page [data-testid="und-capped"]', hl: 'The red message', title: 'The list reached its limit of 2,000 numbers.', points: ['One list shows up to 2,000 numbers, the newest first.', 'Older numbers of this period may be missing.', 'Pick a shorter period in the first box until this message is gone.'] },
  filters: { sel: '.und-filters', hl: 'The boxes and buttons at the top', title: 'These choose what the list shows.', points: ['The first box is the period in which the number was added.', 'The second box hides the numbers added in the last few days.',
    '“Newest first” and “Oldest first” sort the list by the day the number was added.', '“All”, “PO labels” and “Online orders” pick the kind of order.', 'The search box finds a tracking number, a PO or an order, a supplier or a store.'] },
  view: { sel: '[data-guide="und-view"]', hl: 'The two tabs', title: 'These switch between the two lists.', points: ['“Not delivered” is the list of numbers we are waiting on.', 'The tab that starts with “Marked delivered” lists the numbers a person marked delivered by hand. Its number says how many there are in this period.'] },
  recheck: { sel: '.und-recheck', hl: 'The re-check line', title: 'This asks 17TRACK for news about numbers that stopped moving.', points: ['Type a whole number of days from 1 to 365.', 'Press the button that starts with “Re-check with 17TRACK”. When it shows a number, that is how many such numbers are in the list now.',
    'The re-check covers the numbers of all time, not only the period shown.', 'The small line under it says what the daily run last did, when there was one.'] },
  result: { sel: '[data-testid="und-recheck-result"]', hl: 'The green line', title: 'This is what the last re-check found.', points: ['“Had news” means 17TRACK held something newer than we did.', 'A number found delivered is off the list.', '“Still no movement” means 17TRACK has nothing new for that number.'] },
  bar: { sel: '.und-bar', hl: 'The count and the two files', title: 'These save the ticked lines.', points: ['The count says how many of the lines shown are ticked.', '“⬇ PDF” makes a page to print or send.', '“⬇ CSV” makes a sheet that also has the link to the courier’s page for each number.'] },
  bulk: { sel: '.und-bulk', hl: 'The courier buttons', title: 'These open many numbers at once.', points: ['Each button opens the courier’s own site with the ticked numbers of that courier filled in.', 'A courier with many ticked numbers has more than one button, because its site takes only so many at a time.', 'A number whose courier is not known opens on 17TRACK’s page.'] },
  list: { sel: '[data-guide="und-list"]', hl: 'The list', title: 'One line is one tracking number.', points: ['Every line starts ticked. Untick a parcel that is not missing.', '“Added” is the day the number was put on the order, in EST.', 'The tracking number is a link to the courier’s own page.',
    '“Courier status” is what 17TRACK last said. “No courier feed” means 17TRACK does not follow that number, so the courier’s page is the only status.'] },
  mark: { sel: '.und-table .und-mark', hl: '“✓ Mark delivered”', title: 'This says a parcel was delivered.', points: ['Press it only when the courier’s own page says Delivered.', 'A box asks for the day of delivery and a note.', 'The number then leaves this list.', 'For a PO label, it reads Delivered on the PO and on Inbound.', 'Your name is recorded.'] },
  marked: { sel: '[data-guide="und-marked"]', hl: 'Marked delivered by hand', title: 'These numbers were marked by a person.', points: ['Each line shows the day of delivery, who marked it and when.', '“Undo” puts the number back to what the courier feed said before.'] },
  empty: { sel: '.und-page [data-testid="und-empty"]', hl: 'The empty list', title: 'No line is shown.', points: ['The words here say whether nothing is waiting at all, or whether the filters hide what is waiting.'] },
};

export function undeliveredTour(key) {
  const k = UNDELIVERED_HELP[key] ? key : 'ready';
  const order = k === 'marked' || k === 'marked_empty' ? ['error', 'view', 'marked', 'filters']
    : k === 'rechecking' || k === 'rechecked' ? ['result', 'recheck', 'list', 'mark', 'filters', 'view', 'bar', 'bulk']
    : k === 'none_ticked' ? ['bar', 'list', 'filters', 'view', 'recheck', 'mark']
    : k.startsWith('empty') ? ['empty', 'filters', 'view', 'recheck']
    : ['failed', 'error', 'capped', 'filters', 'view', 'recheck', 'result', 'bar', 'bulk', 'list', 'mark'];
  return order.map((p) => P[p]);
}
