// The "?" guide on the Duplicate Tracking page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `dupTrackingHelpKey(state)` turns what the screen shows into ONE key,
//   `DUP_TRACKING_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `dupTrackingTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/receiving.md
// ("Duplicate tracking numbers").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). Two readers: an ADMIN
// closes and reopens an entry; the warehouse and the PH team only read. A text never promises
// a button its reader does not have. The "Close this duplicate" dialog has no key.

export const DUP_TRACKING_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No entry is shown yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the entries.',
    why: 'It reads the entries of the tab, the supplier and the search that are picked.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'Something did not go through.',
    why: 'The red message says what was not done: the list was not read again, or an entry was not reopened.',
    steps: ['Read the red message.', 'Do the step again.'] },
  focus_gone: { tone: 'warn', title: 'The entry from the link is not in the list.',
    why: 'You came here from a link to one entry. That entry is not on this tab, or the supplier or the search hides it. The red message gives its number.',
    steps: ['Press “All” to see the entries of every status.', 'If “All suppliers” is shown, press it, and clear the search box.', 'The entry from the link has a light blue background when it is in the list.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'No entry on this tab has the words you typed.',
    steps: ['Clear the search box.', 'Press “All” to search the entries of every status.', 'The search reads the tracking number, the two batch codes and the supplier.'] },
  empty_supplier: { tone: 'ok', title: 'This supplier has no entry on this tab.',
    why: 'You picked one supplier. The number on its button counts its entries of every status, so they can be on another tab.',
    steps: ['Press “All” to see this supplier’s entries of every status.', 'Or press “All suppliers”.'] },
  empty_open: { tone: 'ok', title: 'No duplicate is waiting on a decision.',
    why: 'Every entry in the log was closed by an admin, or none was ever logged.',
    steps: ['Press “Handled” to see what was decided on the closed ones.'] },
  empty_handled: { tone: 'ok', title: 'No entry was closed yet.',
    why: '“Handled” lists the entries an admin closed with a note.',
    steps: ['Press “Open” to see the entries that wait on a decision.'] },
  empty_all: { tone: 'ok', title: 'No duplicate was ever logged.',
    why: 'An entry is made by itself when a box is submitted under a tracking number that we had already received.',
    steps: ['Nothing is to be done here.'] },
  capped: { tone: 'warn', title: 'This list shows up to 500 entries.',
    why: 'The list reached its limit of 500 entries. It holds the newest ones. When there are more, the older ones are not on the screen.',
    steps: ['Press a supplier’s button to see only that supplier.', 'Or type a tracking number or a batch in the search box. The search also looks through the entries that are not shown.'] },
  to_close: { tone: 'warn', title: 'Entries are waiting for your decision.',
    why: 'Each entry with the “Open” label is a package that came under a tracking number we had already received. Somebody has to decide what to do about it.',
    steps: ['Read the two batches on the line. Press a batch to open it and see what was received.',
      'Decide: tell the supplier, or leave it.',
      'Press “Close…” on the line and type what was decided. The entry then reads “Handled” with your note, your name and the day.'],
    tip: 'Closing an entry changes nothing on the batch or on its pairs. It only records the decision.' },
  waiting: { tone: 'ok', title: 'These entries wait for an admin’s decision.',
    why: 'Each entry with the “Open” label is a package that came under a tracking number we had already received. Only an admin can close an entry.',
    steps: ['Read the two batches on the line. Press a batch to open it and see what was received.',
      'Tell an admin what you know about the package, for example that it was a second parcel with one pair.',
      'When an admin closes the entry, it reads “Handled” with what was decided.'],
    tip: 'The entry is made by itself when the box is submitted. Nobody has to report it.' },
  handled: { tone: 'ok', title: 'These entries were closed with a decision.',
    why: 'Under “Handled” each line shows what was decided, who closed it and on which day.',
    steps: ['Read the note to see what was decided.', 'An admin has a “Reopen” button on the line. It asks first, then clears the note and puts the entry back to “Open”.',
      'Press “Open” to see the entries that still wait.'] },
};

/**
 * Which text fits the screen. Order: nothing read yet, then an error, then the entry the
 * person came for, then the exact reason the list is empty, then a list that is cut, then
 * what is to do (by reader), then the ordinary state.
 *   s = { loaded, error, rows, open, status, q, supplier, isAdmin, focusGone, capped }
 */
export function dupTrackingHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.focusGone) return 'focus_gone';
  if (!s.rows) {
    if (s.q) return 'empty_search';
    if (s.supplier) return 'empty_supplier';
    return s.status === 'open' ? 'empty_open' : s.status === 'handled' ? 'empty_handled' : 'empty_all';
  }
  if (s.capped) return 'capped';
  if (s.open) return s.isAdmin ? 'to_close' : 'waiting';
  return 'handled';
}

const P = {
  failed: { sel: '.dup-page [data-testid="dup-load-failed"]', hl: 'The list was not loaded', title: 'The list could not be read.', points: ['Press “↻ Try again” to read it once more.'] },
  error: { sel: '.dup-page [data-testid="dup-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It stays until the list is read again.'] },
  gone: { sel: '.dup-page [data-testid="dup-focus-gone"]', hl: 'The red message', title: 'The entry from the link is not shown.', points: ['It gives the number of the entry you came for.'] },
  capped: { sel: '.dup-page [data-testid="dup-capped"]', hl: 'The red message', title: 'The list reached its limit of 500 entries.', points: ['One list shows up to 500 entries, the newest first.', 'Older entries may be missing.'] },
  suppliers: { sel: '.dup-suppliers', hl: 'The supplier buttons', title: 'These count the duplicates of each supplier.', points: ['The bold number is every entry of that supplier, open and handled together.', 'The words after it say how many of them are still open.',
    'Press a supplier to see only its entries. Press it again, or press “All suppliers”, to see everyone.'] },
  filters: { sel: '.dup-filters', hl: 'The tabs and the search', title: 'These choose which entries are listed.', points: ['“Open” lists the entries that wait on a decision.', '“Handled” lists the closed ones.', '“All” lists both.', 'The search box finds a tracking number, a batch or a supplier.'] },
  list: { sel: '.dup-table', hl: 'The entries', title: 'One line is one package that came under a number we already had.', points: ['“Received” is when this entry was logged, in EST.', 'The line under it says who received the package, with the word “by” and a name, or it says “found in past batches”.', 'The tracking number is a link to the courier’s page.',
    '“This package” is the batch and box it went into. “Already received as” is the earlier batch and box with the same number.', 'The words “same batch” mean both boxes are in one batch.', 'The words “found in past batches” mean the entry was found in old records, not at a receive.'] },
  close: { sel: '.dup-table [data-guide="dup-close"]', hl: '“Close…”', title: 'This records the decision.', points: ['A box asks what was decided. It must be filled in.', 'The entry then reads “Handled” with the note, your name and the day.'] },
  reopen: { sel: '.dup-table [data-guide="dup-reopen"]', hl: '“Reopen”', title: 'This puts a closed entry back to “Open”.', points: ['It asks first.', 'The note, the name and the day of the closing are cleared.'] },
  empty: { sel: '.dup-page [data-testid="dup-empty"]', hl: 'The empty list', title: 'No entry is shown.', points: ['The words here say why: the search, the supplier, or the tab.'] },
};

export function dupTrackingTour(key) {
  const k = DUP_TRACKING_HELP[key] ? key : 'handled';
  const order = k.startsWith('empty') ? ['empty', 'filters', 'suppliers']
    : k === 'focus_gone' ? ['gone', 'filters', 'suppliers', 'list']
    : k === 'to_close' ? ['list', 'close', 'suppliers', 'filters', 'reopen']
    : k === 'handled' ? ['list', 'reopen', 'filters', 'suppliers']
    : ['failed', 'error', 'capped', 'suppliers', 'filters', 'list', 'close', 'reopen'];
  return order.map((p) => P[p]);
}
