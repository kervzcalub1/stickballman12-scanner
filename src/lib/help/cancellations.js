// The "?" guide on the Order Cancellations page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `cancellationsHelpKey(state)` turns what the screen shows into ONE key,
//   `CANCELLATIONS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `cancellationsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/cancellations.md ("The page").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page is a RECORD:
// nothing on it cancels an order on a platform. The warehouse, the PH team and admins have the
// same buttons, except “Remove” (the PH team, an admin, or the person who sent the order). The
// page's dialogs have no key: a dialog's own words are its guide.

export const CANCELLATIONS_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No order is shown yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.', 'You can still press “+ Add by hand” to record an order.'] },
  loading: { tone: 'ok', title: 'The page is loading the orders.',
    why: 'It reads the orders that were sent to cancel on the days picked. The days are in EST.',
    steps: ['Wait until the list appears.'] },
  edit_error: { tone: 'stop', title: 'The line was not saved.',
    why: 'The red message on the line says why. What you typed is still in the boxes.',
    steps: ['Read the red message on the line.', 'When it says the order number is already logged, that order is on another line. Press “Cancel” here and look for that line. The message gives its number.',
      'Otherwise correct the boxes and press “Save” again.'] },
  editing: { tone: 'ok', title: 'You are correcting one order.',
    why: 'The boxes hold what was recorded for this order. Nothing is saved until you press “Save”.',
    steps: ['Type the order number as it is printed on the photo.', 'Correct the platform, the size, the shoe name or the SKU when they are wrong.',
      'You can leave the shoe boxes empty. They are filled from our own order with that number, when we have one.',
      'Press “Save”. A green line at the top of the page then says the line was saved.', 'Press “Cancel” to close the boxes without saving. What you typed is thrown away.'] },
  row_error: { tone: 'stop', title: 'A step on one line did not go through.',
    why: 'The red message on that line says what was not done. The line is as it was before.',
    steps: ['Find the line with the red message and read it.', 'When it says the number was not copied, nothing is on the clipboard. Select the number and copy it by hand.', 'Otherwise press the button again.'] },
  error: { tone: 'stop', title: 'The list was not read again.',
    why: 'The red message says why. The lines on the screen are from the last read that worked, so they can be old.',
    steps: ['Check the connection of this device.', 'Load the page again to read the list once more.'] },
  empty: { tone: 'ok', title: 'No order was sent to cancel in this period.',
    why: 'The list shows the orders by the EST day they were sent, and none was sent on the days picked. The page opens on today.',
    steps: ['Pick another period in the first box, or pick a day in the calendar next to it.', 'Press “+ Add by hand” to record an order whose photo did not reach Telegram.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'Orders were recorded in this period, but none fits the words you typed with the other filters as they are.',
    steps: ['Clear the search box.', 'The search reads the order number, the SKU, the shoe name and the name of the sender.', 'Pick a longer period when the order was sent on another day.'] },
  empty_filters: { tone: 'ok', title: 'Nothing matches the buttons that are on.',
    why: 'Orders were recorded in this period, but none fits the platform and the filter buttons that are picked.',
    steps: ['Press the button that starts with “All” in the row of platforms.', 'Press the filter button that is on once more to turn it off.'] },
  capped: { tone: 'warn', title: 'Only the newest orders of this period are shown.',
    why: 'The period has more orders than one list holds. The red message says how many are shown. The older ones are not on the screen and not in the CSV.',
    steps: ['Pick a shorter period, for example one day.'] },
  missing: { tone: 'stop', title: 'A photo gave no order number.',
    why: 'A line with a red edge and the red label “No order # read — type it from the photo” has no order number. It cannot be marked as sent until somebody types the number.',
    steps: ['Press the photo on that line to see it large.', 'Press “✎ Type the order #”, type the number as it is printed on the photo, and press “Save”.',
      'When the photo is not an order to cancel, press “Remove” and say why. That button is there for the PH team, for an admin, and for the person who sent the photo.',
      'Press the button that starts with “No order # read” to see only these lines.'] },
  all_sent: { tone: 'ok', title: 'Every order shown is marked as sent.',
    why: 'Each line has the green label that starts with “✓ Sent to”, with who marked it and when. That mark is our own record that the platform was asked to cancel the order.',
    steps: ['Press “Undo sent” on a line that was marked by mistake. It goes back to not sent.', 'Press the button that starts with “Not sent yet” to check that nothing else is waiting.'] },
  ready: { tone: 'ok', title: 'Each line is one order that somebody sent to cancel.',
    why: 'The floor sends the platform and a photo to the bot on Telegram, and each order is recorded here with its number, shoe, SKU and size. Nothing on this page cancels an order on a platform.',
    steps: ['Compare the order number with the photo. Press the photo to see it large.', 'Press “Copy” to copy the order number.',
      'Ask the platform to cancel the order, on the platform itself.',
      'Then press the button that starts with “✓ Mark sent to” on the line. The line gets a green edge and says who marked it and when.',
      'At the end of a shift, pick one platform and press the button that starts with “✓ Mark all” to mark every line shown at once. A box asks first.',
      'That button works when 200 or fewer lines that can be marked are shown. When there are more, pick one platform or one day first.'],
    tip: 'Marking a line as sent is our own record only. Nothing is sent to the platform.' },
};

/**
 * Which text fits the screen. Order: nothing read yet, then what the person is DOING (an open
 * edit), then a step that was refused, then the exact reason the list is empty, then a list
 * that is cut, then what is to do now, then the ordinary states.
 *   s = { loaded, error, all, rows, editing, rowFailed, q, filtered, capped, missing, toMark }
 */
export function cancellationsHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.editing) return s.rowFailed ? 'edit_error' : 'editing';
  if (s.rowFailed) return 'row_error';
  if (s.error) return 'error';
  if (!s.rows) {
    if (!s.all) return 'empty';
    if (s.q) return 'empty_search';
    return 'empty_filters';
  }
  if (s.capped) return 'capped';
  if (s.missing) return 'missing';
  if (!s.toMark) return 'all_sent';
  return 'ready';
}

const P = {
  failed: { sel: '.cx-page [data-testid="cx-load-failed"]', hl: 'The list was not loaded', title: 'The list could not be read.', points: ['Press “↻ Try again” to read it once more.'] },
  error: { sel: '.cx-page [data-testid="cx-error"]', hl: 'The red message', title: 'This message says why the list was not read.', points: ['It goes away when the list is read again.'] },
  capped: { sel: '.cx-page [data-testid="cx-capped"]', hl: 'The red message', title: 'The list is not complete.', points: ['It says how many orders are shown.', 'Pick a shorter period to see the rest.'] },
  rowError: { sel: '.cx-row [data-testid="cx-row-error"]', hl: 'The red message on the line', title: 'This says what was not done on this line.', points: ['It goes away when you do a step on this line again.'] },
  form: { sel: '.cx-row .cx-form', hl: 'The boxes', title: 'These hold what is recorded for the order.', points: ['“Order number” is the number as it is printed on the photo.', 'An order number that is already on another line is refused.', 'Empty shoe boxes are filled from our own order with that number, when we have one.'] },
  period: { sel: '[data-guide="cx-period"]', hl: 'The period, the calendar and the search', title: 'These choose the days and find an order.', points: ['The first box picks the period. The days are EST days, by the day the order was sent.',
    'The calendar picks one day. The arrows go one day back or forward. The second date, after “to”, makes it a range of days.', 'The search box finds an order number or a SKU.',
    '“+ Add by hand” records an order whose photo did not reach Telegram.', '“⬇ CSV” saves the lines that are shown.'] },
  chips: { sel: '[data-guide="cx-chips"]', hl: 'The platforms and the filter buttons', title: 'These make the list shorter.', points: ['Each platform button shows how many orders it has in the period.', 'The button that starts with “No order # read” shows only the lines that still need a number.',
    'The buttons that start with “Not sent yet” and “✓ Sent to platform” show only the lines without, or with, the sent mark.'] },
  markAll: { sel: '[data-guide="cx-mark-all"]', hl: 'The button that starts with “✓ Mark all”', title: 'This marks every line shown as sent.', points: ['It counts the lines shown that have an order number and are not marked yet.', 'A box asks first and names the first orders.',
    'It cannot be pressed when there is no such line, or when there are more than 200. Pick one platform or one day first.'] },
  missingRow: { sel: '.cx-row.cx-missing', hl: 'A line with no order number', title: 'This photo gave no order number.', points: ['Press “✎ Type the order #” and type the number from the photo.'] },
  row: { sel: '.cx-row', hl: 'One order', title: 'One line is one order to cancel.', points: ['The first line has the platform and the order number.', 'A green label that starts with “✓ our” means the number is one of our own orders.',
    'Then come the shoe name, the SKU and the size.', 'The small line says who sent it, when in EST, and how it came in.'] },
  photo: { sel: '.cx-row .cx-photo', hl: 'The photo', title: 'This is the photo that was sent.', points: ['Press it to see it large. Press anywhere to close it.', '“No photo” means the order was typed in.'] },
  mark: { sel: '.cx-row [data-guide="cx-mark"]', hl: 'The button that starts with “✓ Mark sent to”', title: 'This records that the platform was asked to cancel.', points: ['Press it after the platform was asked to cancel the order.', 'Nothing is sent to the platform by this button.', 'It cannot be pressed on a line with no order number.'] },
  edit: { sel: '.cx-row [data-guide="cx-edit"]', hl: 'The edit button', title: 'This opens the boxes to correct the line.', points: ['Anyone who sees this page can correct a line.'] },
  sent: { sel: '.cx-row .cx-sentline', hl: 'The green label', title: 'This order is marked as sent.', points: ['It says who marked it and when, in EST.', '“Undo sent” on the line takes the mark back.'] },
  empty: { sel: '.cx-page [data-testid="cx-empty"]', hl: 'The empty list', title: 'No line is shown.', points: ['The words here say whether nothing was recorded in the period, or whether the filters hide what was recorded.'] },
};

export function cancellationsTour(key) {
  const k = CANCELLATIONS_HELP[key] ? key : 'ready';
  const order = k === 'editing' || k === 'edit_error' ? ['rowError', 'form']
    : k === 'row_error' ? ['rowError', 'row', 'mark', 'edit']
    : k.startsWith('empty') ? ['empty', 'period', 'chips']
    : k === 'missing' ? ['missingRow', 'photo', 'edit', 'chips', 'period', 'mark', 'markAll']
    : k === 'all_sent' ? ['sent', 'row', 'chips', 'period']
    : ['failed', 'error', 'capped', 'period', 'chips', 'row', 'photo', 'mark', 'edit', 'sent', 'markAll'];
  return order.map((p) => P[p]);
}
