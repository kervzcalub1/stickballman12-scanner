// The "?" guide on the Receipts page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `receiptsHelpKey(state)` turns what the screen shows into ONE key,
//   `RECEIPTS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `receiptsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/receipts.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). Two readers: an admin
// (the "Purchase emails" button, and the Buyer box inside a receipt) and everybody else (PH
// team, warehouse), who read. The "Check mailboxes" box is hidden on a server where mailbox
// checks are not set up, so no text promises it without saying "when it is shown". The receipt
// dialog has no key: its own words are its guide.

// The server sends at most this many receipts per read (`listEmailReceipts`, api/_lib/db.js).
export const RECEIPTS_CAP = 300;

export const RECEIPTS_HELP = {
  picking_date: { tone: 'ok', title: 'You are picking the day a check starts from.',
    why: 'A normal check carries on from the last one. A date makes the check look further back, for receipts that came in while nobody checked.',
    steps: ['Pick a day in the date box. It can be today or up to 60 days back.', 'Press “Check from this date”. When the check starts, the date box closes and a line under the buttons says so.', 'Press “Cancel” to close the date box without checking.'] },
  emails_open: { tone: 'ok', title: 'The purchase emails are open.',
    why: 'A receipt sent to one of these addresses is filed as that person’s purchase. One address belongs to one person.',
    steps: ['To add one, pick the person in “Whose address…”, type the address, and press “Add”.', 'Receipts already sent to that address that have no buyer yet are then filed under that person. A line under the box says how many.',
      'Press “Remove” next to an address to stop matching new receipts to it. Receipts already filed keep their buyer.', 'Press “Hide purchase emails” to close this box.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No receipt is shown.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the receipts.',
    why: 'It reads the receipts that fit the buyer, the store, the state, the dates and the search.',
    steps: ['Wait until the receipts appear.'] },
  error: { tone: 'stop', title: 'The list could not be read again.',
    why: 'The red message says why. The receipts under it are from the last read that worked, so they may not fit the filters you see now.',
    steps: ['Press “↻ Try again” in the red message.', 'Do not rely on the list or its total while the red message is shown.'] },
  check_error: { tone: 'stop', title: 'The check was not started.',
    why: 'The red line under the check button says why.',
    steps: ['When it says somebody started a check a moment ago, wait a few minutes before you press again.', 'When it is about the date, press “From a date…” and pick a day that is today or up to 60 days back.', 'Otherwise press the check button again, and tell an admin when it keeps failing.'] },
  check_failed: { tone: 'warn', title: 'The mailbox check was not loaded.',
    why: 'The page could not read when the mailboxes were last checked, so the check button is not shown. The receipts in the list are not affected.',
    steps: ['Press “↻ Try again” next to the red words.', 'You can still read and search the receipts below.'] },
  rejected: { tone: 'stop', title: 'The last check filed nothing.',
    why: 'The red line says the emails from the last check were turned away, so none of them became a receipt.',
    steps: ['Tell the developer, as the red line says.', 'Do not rely on this list for recent buys until that is fixed.'] },
  mail_error: { tone: 'warn', title: 'The last check could not read every mailbox.',
    why: 'The red line under the check button says so. Receipts from a mailbox that was not read may be missing from the list.',
    steps: ['Tell an admin. An admin fixes the mailbox in Settings → Mailboxes.', 'After it is fixed, press “From a date…” and check again from the day the problem started.'] },
  empty_filters: { tone: 'ok', title: 'No receipt matches these filters.',
    why: 'The buyer, the store, the state, the two dates and the search all count together.',
    steps: ['Press “Everyone” to show every buyer.', 'Set the store box to “All stores” and the state box to “All states”.', 'Clear the From and To dates, and the search box.'] },
  checking: { tone: 'ok', title: 'A mailbox check is running.',
    why: 'The lines under the check button say that the mailboxes are being read, or that some emails are still being read.',
    steps: ['Wait. A filed receipt appears here when it matches the filters.', 'You do not need to press the check button again.'] },
  empty_no_check: { tone: 'warn', title: 'No receipt has been filed, and this server cannot check the mailboxes.',
    why: 'Mailbox checks are not set up on this server, so the check button is not shown.',
    steps: ['Tell an admin or the developer.'] },
  empty: { tone: 'ok', title: 'No receipt has been filed yet.',
    why: 'A receipt gets here when somebody checks the mailboxes and a store receipt is found in them.',
    steps: ['When “↻ Check mailboxes” is shown, press it.', 'A filed receipt appears here when it matches the filters.'] },
  capped: { tone: 'warn', title: 'This list shows up to 300 receipts.',
    why: 'The newest 300 that fit the filters are shown. Older ones may be missing, and the total above the list counts only the ones shown.',
    steps: ['Press a buyer’s name to see only that buyer.', 'Pick a store, a state, or a From and a To date.', 'Or type an order number, a store, a city or an email address in the search box.'] },
  early: { tone: 'warn', title: 'The last check may have stopped early.',
    why: 'A line under the check button names the folder. The check may not have reached the newest emails in it.',
    steps: ['Press “↻ Check mailboxes” again. The next check picks up from where the last one stopped.'] },
  unassigned_admin: { tone: 'warn', title: 'Some receipts have no buyer.',
    why: 'The word “Unassigned” in the Buyer column means the receipt has no buyer. No registered address matched the address it was sent to, or an admin cleared the buyer.',
    steps: ['Press the line to open the receipt.', 'Read “Sent to”, and pick the person in the “Buyer” box. It is saved at once, and the receipt then says who set it.',
      'When that person will buy with this address again, press “Purchase emails” and add the address to them. That is how a receipt sent to it is filed under that person.'] },
  unassigned: { tone: 'warn', title: 'Some receipts have no buyer.',
    why: 'The word “Unassigned” in the Buyer column means the receipt has no buyer. No registered address matched the address it was sent to, or an admin cleared the buyer.',
    steps: ['Press the line to open the receipt and read “Sent to”.', 'Tell an admin whose address that is. Only an admin can set the buyer of a receipt.', 'A buyer can add their own address on their Buying Requests page.'] },
  ready: { tone: 'ok', title: 'Each line is one store receipt found in our mailboxes.',
    why: 'A check reads our order mailboxes, spam folders included, and files each store receipt it finds. The buyer is matched by the address the receipt was sent to.',
    steps: ['When “↻ Check mailboxes” is shown, press it to look for new mail. A filed receipt appears here when it matches the filters.',
      'Press a buyer’s name to see only that buyer. Press it again, or “Everyone”, to see all.', 'Pick a store, a state or dates, or type in the search box, to make the list shorter.',
      'Press a line to open the receipt: its shoes, its totals, the address it was sent to and the email itself.', 'A link in the Request column opens the buying request this receipt was filed on, or an online order with the same order number.'],
    tip: 'Nothing on this page changes a pair or an order.' },
};

/**
 * Which text fits the screen. Order: what the person is doing (the date box of a check, the
 * purchase emails box), then why nothing is shown, then what was refused or went wrong, then the
 * exact reason the list is empty, then things to notice, then the ordinary list.
 *   s = { loaded, error, check: { box: 'on'|'off'|'failed'|'reading', picking, pressErr, rejected,
 *         mailErr, checking, early }, emails, rows, filtered, capped, unassigned, isAdmin }
 */
export function receiptsHelpKey(s = {}) {
  const c = s.check || {};
  if (c.picking) return 'picking_date';
  if (s.emails) return 'emails_open';
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (c.pressErr) return 'check_error';
  if (c.rejected) return 'rejected';
  if (c.mailErr) return 'mail_error';
  if (c.box === 'failed') return 'check_failed';
  if (!s.rows && s.filtered) return 'empty_filters';
  if (c.checking) return 'checking';
  if (!s.rows) return c.box === 'off' ? 'empty_no_check' : 'empty';
  if (s.capped) return 'capped';
  if (c.early) return 'early';
  if (s.unassigned) return s.isAdmin ? 'unassigned_admin' : 'unassigned';
  return 'ready';
}

const P = {
  lede: { sel: '.rc-lede', hl: 'What this page is', title: 'These are the store receipts from our mailboxes.', points: ['Each receipt is filed with the store, the place, the order number, the total and the buyer.', 'The buyer is the person who registered the address the receipt was sent to.'] },
  check: { sel: '[data-guide="rc-check"]', hl: 'The mailbox check', title: 'This looks for new receipts.', points: ['The first button starts a check. It reads “↻ Check mailboxes”, or “Check from this date” while the date box is open.', 'When “From a date…” is shown, it opens a date box, to check from an earlier day.', 'The words next to the buttons say when the mailboxes were last checked.', 'A check pressed within a minute and a half of the last one is refused, and a red line says so.'] },
  date: { sel: '[data-guide="rc-check"] input[type="date"]', hl: 'The date box', title: 'This is the day the check starts from.', points: ['Pick today or a day up to 60 days back.', 'Then press “Check from this date”, or “Cancel”.'] },
  checkErr: { sel: '[data-testid="rc-check-error"]', hl: 'The red line', title: 'This says why the check was not started.', points: ['Read it before you press the button again.'] },
  checkFailed: { sel: '[data-testid="rc-check-failed"]', hl: 'The mailbox check', title: 'The mailbox check was not loaded.', points: ['Press “↻ Try again” to read it again.'] },
  problem: { sel: '[data-guide="rc-check-problem"]', hl: 'The red line', title: 'This says what went wrong in the last check.', points: ['Receipts may be missing from the list until it is fixed.'] },
  running: { sel: '[data-guide="rc-check-running"]', hl: 'Reading the mailboxes now', title: 'A check is running.', points: ['A filed receipt appears here when it matches the filters.'] },
  result: { sel: '[data-guide="rc-check-result"]', hl: 'What the last check read', title: 'This line counts the emails of the last check.', points: ['It says how many became a receipt, how many were already filed, and how many were not receipts.', 'When some are still being read, it says so and counts down by itself.', 'A number that failed, or that arrived with no text, is in bold.'] },
  early: { sel: '[data-guide="rc-check-early"]', hl: 'Stopped early', title: 'The last check may not have reached the newest mail.', points: ['The line names the folder.', 'The next check picks up from there.'] },
  buyers: { sel: '.rc-buyers', hl: 'The buyers', title: 'These pick whose receipts you see.', points: ['Each button has a buyer’s name, the number of receipts and their total.', 'Those numbers count every receipt on file. They do not change with the store, state, date or search filters.', 'When there is an “Unassigned” button, it shows the receipts with no buyer.', '“Everyone” shows all buyers again.'] },
  filters: { sel: '.rc-filters', hl: 'Store, state, dates and search', title: 'These make the list shorter.', points: ['The From and To dates are the days the receipt arrived, in EST.', 'The search reads the order number, the store, the city, the subject of the email, and the addresses it came from and was sent to.'] },
  error: { sel: '[data-testid="rc-error"]', hl: 'The red message', title: 'The list could not be read again.', points: ['The receipts below are from the last read that worked.', 'Press “↻ Try again”.'] },
  failed: { sel: '[data-testid="rc-load-failed"]', hl: 'The list was not loaded', title: 'No receipt is shown.', points: ['The red message says why.', 'Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="rc-loading"]', hl: 'Loading', title: 'The receipts are being read.', points: ['Wait until they appear.'] },
  empty: { sel: '[data-testid="rc-empty"]', hl: 'The empty list', title: 'This line says why no receipt is shown.', points: ['Change the buyer, the filters or the search to see other receipts.'] },
  count: { sel: '[data-testid="rc-count"]', hl: 'The count and the total', title: 'These are for the receipts that are shown.', points: ['The total adds the Total column of the lines below it.'] },
  capped: { sel: '[data-testid="rc-capped"]', hl: 'Up to 300 receipts', title: 'The list stops at 300 receipts.', points: ['The newest ones are shown, and older ones may be missing.', 'Narrow the list with a buyer, a store, a state, dates or the search.'] },
  table: { sel: '.rc-table', hl: 'The receipts', title: 'One line is one receipt.', points: ['“Received” is when the email arrived, in EST. A small “spam” next to it means it was found in a spam folder.', '“Store” is the store and the place on the receipt.', '“Pairs” adds the quantities of the lines on the receipt.', '“Request” links to the buying request the receipt was filed on, or to an online order with the same order number. A dash means there is neither.', 'Press a line to open the whole receipt.'] },
  unassigned: { sel: '.rc-unassigned', hl: 'Unassigned', title: 'This receipt has no buyer.', points: ['No registered address matched the address it was sent to, or an admin cleared the buyer.', 'An admin sets the buyer inside the receipt.'] },
  emailsToggle: { sel: '[data-guide="rc-emails-toggle"]', hl: 'Purchase emails', title: 'This opens and closes the list of buyers’ addresses.', points: ['Only an admin has this button.'] },
  emails: { sel: '.pe-card', hl: 'Purchase emails', title: 'These are the addresses buyers purchase with.', points: ['Each line is one address and the person it belongs to.', '“Remove” stops matching new receipts to that address, after it asks you.', 'To add one, pick the person, type the address and press “Add”.'] },
};

const TOURS = {
  picking_date: ['date', 'check'],
  emails_open: ['emails', 'emailsToggle'],
  load_error: ['failed', 'check'],
  loading: ['loading', 'filters'],
  error: ['error', 'filters'],
  check_error: ['checkErr', 'check'],
  check_failed: ['checkFailed', 'table'],
  rejected: ['problem', 'check'],
  mail_error: ['problem', 'check', 'result'],
  empty_filters: ['empty', 'buyers', 'filters'],
  checking: ['running', 'result', 'check', 'table'],
  empty_no_check: ['empty', 'lede'],
  empty: ['empty', 'check', 'lede'],
  capped: ['capped', 'count', 'buyers', 'filters'],
  early: ['early', 'check', 'result'],
  unassigned_admin: ['unassigned', 'table', 'emailsToggle', 'buyers'],
  unassigned: ['unassigned', 'table', 'buyers'],
  ready: ['lede', 'check', 'result', 'buyers', 'filters', 'count', 'table', 'emailsToggle'],
};

export function receiptsTour(key) {
  return (TOURS[RECEIPTS_HELP[key] ? key : 'ready']).map((p) => P[p]);
}

// ONE HELP OBJECT PER READER. “Every situation” lists every key of the object the mount is given,
// so a reader who is not an admin never gets the admin's texts (the purchase emails, setting a buyer).
const ADMIN_ONLY = ['emails_open', 'unassigned_admin'];
const ADMIN_PARTS = [P.emails.sel, P.emailsToggle.sel];
const RECEIPTS_HELP_STAFF = Object.fromEntries(Object.entries(RECEIPTS_HELP).filter(([k]) => !ADMIN_ONLY.includes(k)));
const RECEIPTS_HELP_ADMIN = Object.fromEntries(Object.entries(RECEIPTS_HELP).filter(([k]) => k !== 'unassigned'));
export const receiptsHelpFor = (isAdmin) => (isAdmin ? RECEIPTS_HELP_ADMIN : RECEIPTS_HELP_STAFF);
export const receiptsTourFor = (isAdmin) => (key) => {
  const help = receiptsHelpFor(isAdmin);
  return receiptsTour(help[key] ? key : 'ready').filter((x) => isAdmin || !ADMIN_PARTS.includes(x.sel));
};
