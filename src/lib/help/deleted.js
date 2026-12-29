// The "?" guide on the Deleted page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `deletedHelpKey(state)` turns what the screen shows into ONE key,
//   `DELETED_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `deletedTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/inventory.md ("Deleted archive").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// the record of removed pairs: nothing on it removes a pair or brings one back.

// The server sends 500 rows at most (`listDeletedItems`, api/_lib/db.js). The page only knows it GOT that many.
export const DELETED_CAP = 500;

export const DELETED_HELP = {
  loading: { tone: 'ok', title: 'The page is reading the removed pairs.',
    why: 'Each change in the search box or in the two dates reads the list again.',
    steps: ['Wait until the list appears.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No list is shown, so nothing on the screen says whether a pair was removed or not.',
    steps: ['Press “↻ Try again”.', 'If it says too many reads in a minute, wait a moment before you press again.'] },
  history_open: { tone: 'ok', title: 'The history of one removed pair is open.',
    why: 'When a pair is removed, its history is kept with the record. The lines under the pair are that history, as it stood when the pair was removed.',
    steps: ['Read the lines. Each one has its time in EST and what was done to the pair.', 'Press the same button with 🕘 again to close the history.', 'Press the button with 🕘 on another line to open that pair instead.'] },
  dates_backwards: { tone: 'warn', title: 'The two dates are the wrong way round.',
    why: 'The “Removed from” date is after the “to” date, so no day is picked and the list is empty.',
    steps: ['Change one of the two dates, so that “Removed from” is the earlier day.', 'Or press “Clear” to take away the search and both dates.'] },
  empty_search: { tone: 'ok', title: 'No removed pair matches this search.',
    why: 'The record holds no removed pair that fits the search box and the two dates together. That is all it says: the shoe may still be in inventory.',
    steps: ['Check the spelling in the search box. It looks for the letters you typed, in that order, inside the SKU, the VIN or the name.', 'Check the two dates. They are the days the pair was removed, in EST.', 'Press “Clear” to see every removed pair again.'] },
  empty: { tone: 'ok', title: 'No pair has been removed yet.',
    why: 'The record of removed pairs is empty.',
    steps: ['There is nothing to do here.', 'When a pair is removed from inventory, its record is kept on this page.'] },
  capped: { tone: 'warn', title: 'This list shows up to 500 removed pairs.',
    why: 'The page shows 500 removed pairs at most, the newest first. Older ones that fit the search may be missing from the list.',
    steps: ['Type a SKU, a VIN or a name in the search box to make the list shorter.', 'Or pick a “Removed from” date and a “to” date.', 'Do not read the number above the list as the total while it says 500.'] },
  filtered: { tone: 'ok', title: 'The list shows only the removed pairs that match.',
    why: 'A search or a date is set, so removed pairs that do not match are left out.',
    steps: ['Read the line above the list. It says how many removed pairs match.', 'Press the button with 🕘 on a line to see the history of that pair.', 'Press “Clear” to see every removed pair again.'] },
  ready: { tone: 'ok', title: 'Each line is one pair that was removed from inventory.',
    why: 'A removed pair is gone from Inventory. Its record is kept here, with its history, so we can still say what happened to it.',
    steps: ['Type a SKU, a VIN or a name in the search box to find a pair.', 'Pick a “Removed from” date and a “to” date to see the pairs removed on those days. The days are in EST.',
      'Read “Reason” and “By” to see why the pair was removed and who removed it.', 'Press the button with 🕘 on a line to see the history of that pair.'],
    tip: 'Nothing on this page changes a pair. It does not bring a removed pair back.' },
};

/**
 * Which text fits the screen. Order: a read in progress or failed (no list is on the screen
 * then), what the person is doing (an open history), the exact reason the list is empty, a
 * warning about the list itself, then the ordinary states.
 *   s = { loading, error, rows, filtering, backwards, capped, open }
 */
export function deletedHelpKey(s = {}) {
  if (s.loading) return 'loading';
  if (s.error) return 'load_error';
  if (s.open && s.rows) return 'history_open';
  if (!s.rows) return s.backwards ? 'dates_backwards' : s.filtering ? 'empty_search' : 'empty';
  if (s.capped) return 'capped';
  return s.filtering ? 'filtered' : 'ready';
}

const P = {
  error: { sel: '[data-testid="del-error"]', hl: 'The red message', title: 'This message says why the list was not loaded.', points: ['It is about reading the list. No pair was changed.'] },
  failed: { sel: '[data-testid="del-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again” to read the list with the same search and dates.'] },
  loading: { sel: '[data-testid="del-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The list appears here when it has been read.'] },
  filters: { sel: '.del-filters', hl: 'The search box and the dates', title: 'These pick which removed pairs are shown.', points: ['The box “Search SKU, VIN or name” looks for the letters you typed inside the SKU, the VIN or the name. Small and capital letters are the same.',
    '“Removed from” and “to” are the days the pair was removed, in EST. You can fill one of them or both.', 'When something is typed or picked, “Clear” takes the search and both dates away.'] },
  count: { sel: '[data-testid="del-count"]', hl: 'The number', title: 'This is how many removed pairs are in the list.', points: ['It counts the lines shown below, with the search and the dates that are set.'] },
  capped: { sel: '[data-testid="del-capped"]', hl: 'The note about 500', title: 'The list stops at 500 removed pairs.', points: ['The newest are shown first. Older ones that fit may be missing.', 'Search a SKU or pick dates to find an older one.'] },
  empty: { sel: '[data-testid="del-empty"]', hl: 'The empty list', title: 'No removed pair is shown.', points: ['This line says why the list is empty.'] },
  table: { sel: '.del-tbl', hl: 'The removed pairs', title: 'One line is one removed pair.', points: ['“Removed (EST)” is when the pair was removed.', '“Shoe”, “SKU”, “Size” and “VIN” say which pair it was.',
    '“Status then” is the status the pair had when it was removed, and “Batch” is the batch it came in with.', '“Reason” is what was written when it was removed, and “By” is who removed it. A dash means nothing was recorded.'] },
  history: { sel: '[data-guide="del-history"]', hl: 'The history button', title: 'This opens the history of the pair on that line.', points: ['The number next to 🕘 is how many history lines the record holds.', 'A grey button that cannot be pressed means the record holds no history line for that pair.', 'Press it again to close the history.'] },
  hist: { sel: '.del-hist', hl: 'The open history', title: 'This is the history of that pair.', points: ['It is the history as it stood when the pair was removed. Nothing is added to it after that.', 'Each line has its time in EST.'] },
};

export function deletedTour(key) {
  const k = DELETED_HELP[key] ? key : 'ready';
  if (k === 'loading') return [P.loading, P.filters];
  if (k === 'load_error') return [P.error, P.failed, P.filters];
  if (k === 'history_open') return [P.hist, P.history, P.table, P.filters];
  if (k === 'dates_backwards' || k === 'empty_search' || k === 'empty') return [P.empty, P.filters, P.count];
  if (k === 'capped') return [P.capped, P.filters, P.count, P.table, P.history];
  return [P.filters, P.count, P.table, P.history];
}
