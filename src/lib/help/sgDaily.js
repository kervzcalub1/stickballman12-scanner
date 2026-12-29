// The "?" guide on the Stadium Goods Check page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `sgDailyHelpKey(state)` turns what the screen shows into ONE key,
//   `SG_DAILY_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `sgDailyTour(key)` is the walkthrough; a step whose part is not on the screen is skipped
//   (the "Daily file on Telegram" card is only there for an admin).
// Pure: no React, no server. Keep it in step with docs/context/sg-daily.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// orders: nothing on it changes an order, Shopify or Stadium Goods. The verdict words are taken
// from src/lib/sgDaily.js, so a renamed verdict is renamed here too.
import { VERDICT, LOOKBACK_DAYS } from '../sgDaily.js';

const CANNOT = 'The page cannot know whether a GOAT or StockX order was already packed, or whether the pair is on the shelf. An OK means that nothing we can see says otherwise.';

export const SG_DAILY_HELP = {
  loading: { tone: 'ok', title: 'The page is reading the Stadium Goods orders.',
    why: 'It reads the orders of the time in the two boxes at the top, from our own copy of the Shopify orders.',
    steps: ['Wait until the list appears.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. It is either a problem with the two times, or the orders could not be read.',
    steps: ['If it is about the times, correct the two boxes. “until” must be after “Orders from”, and the two can be 14 days apart at most.',
      'Then press “Show”.', 'Or press “Since the last file” to go back to the usual time.', 'If it says too many reads in a minute, wait a moment before you press again.'] },
  stale: { tone: 'stop', title: 'The list below is still the earlier one.',
    why: 'The last read failed, and the red message says why. The orders below were not changed, and the grey line under the red message says which time they cover.',
    steps: ['If the red message is about the times, correct the two boxes. “until” must be after “Orders from”, and the two can be 14 days apart at most.',
      'Then press “Show”.', 'Do not use the list below for the new time until the red message is gone.'] },
  file_error: { tone: 'stop', title: 'The Excel file was not made.',
    why: 'The red message says why. The list on the screen is not changed by this.',
    steps: ['Press “Download Excel” again.', 'If it fails again, press “Show” to read the list again, then download.'] },
  empty: { tone: 'ok', title: 'No Stadium Goods order came in during this time.',
    why: 'Our copy of the Shopify orders holds no Stadium Goods order between the two times at the top.',
    steps: ['Check the two times. They are in EST.', 'Press “Since the last file” later to read again, up to that moment. The page does not read by itself.'] },
  no_match: { tone: 'ok', title: 'No order matches the filter or the search.',
    why: 'Orders were found for this time, but none fits the filter button that is on and the words you typed together.',
    steps: ['Tap “All”.', 'Press “Clear” next to the search box when words are typed there.'] },
  hold: { tone: 'stop', title: 'Some orders must not be packed.',
    why: `An order marked “${VERDICT.hold}” has no pair: Shopify’s count for that size went below zero when the order came in, or is below zero now. One shoe on hold puts the whole order on hold.`,
    steps: ['Tap “Hold” to see only those orders.', 'Take the label and the packing slip of each of those orders out of the batch. Do not pack them.',
      `Then tap “Check by hand” when its number is not 0. Those orders are marked “${VERDICT.check}”.`, 'Press “Download Excel” when you want the list as a file.'],
    tip: 'The orders on hold are at the top of the list, with a red label.' },
  check: { tone: 'warn', title: 'Some orders must be checked by hand before they are packed.',
    why: `For an order marked “${VERDICT.check}” nothing proves that there is a pair. The sentence at the bottom of the order’s card says what was seen.`,
    steps: ['Tap “Check by hand” to see only those orders.', 'For each one, look at the history of that size in Shopify, or count the pairs on the shelf.', 'Pack the order only when a pair is free for it.'],
    tip: CANNOT },
  ready: { tone: 'ok', title: 'Each card is one shoe on a Stadium Goods order, with a verdict.',
    why: 'Stadium Goods sends its orders to Shopify hours late, and the same pair may have sold on another platform in that time. The verdict says whether the order can be packed.',
    steps: [`An order marked “${VERDICT.ok}” or “${VERDICT.shared}” can be packed.`, 'Tap “Shared with other platforms” to see the orders whose shoe and size also sold elsewhere.',
      'On a card, press the button that starts with “Show the” to see those other orders.', 'Press “Download Excel” when you want the list as a file.'],
    tip: CANNOT },
};

/**
 * Which text fits the screen. Order: nothing read yet (failed, or still reading), a read that
 * failed over an earlier list, a file that was not made, the exact reason no card is shown,
 * then orders to act on, then the ordinary state.
 *   s = { hasData, error, stale, all, rows, hold, check }
 */
export function sgDailyHelpKey(s = {}) {
  if (!s.hasData) return s.error ? 'load_error' : 'loading';
  if (s.error) return s.stale ? 'stale' : 'file_error';
  if (!s.all) return 'empty';
  if (!s.rows) return 'no_match';
  if (s.hold) return 'hold';
  if (s.check) return 'check';
  return 'ready';
}

const P = {
  error: { sel: '[data-testid="sgd-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It is about reading the list or making the file. No order was changed.'] },
  stale: { sel: '[data-testid="sgd-stale"]', hl: 'The grey line', title: 'This says which time the list below covers.', points: ['The last read failed, so the orders below are still the ones of the time written here.'] },
  failed: { sel: '[data-testid="sgd-load-failed"]', hl: 'Not loaded', title: 'No list is shown.', points: ['Check the two times at the top, then press “Show”.'] },
  loading: { sel: '[data-testid="sgd-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The orders appear here when they have been read.'] },
  head: { sel: '.sgd-head', hl: 'The time and the buttons', title: 'These pick the time and make the file.', points: ['“Orders from (EST)” and “until (EST)” pick the time the Stadium Goods orders came in. Both are in EST.',
    '“Show” reads the orders of that time. The time can be 14 days long at most.', '“Since the last file” empties both boxes and reads from where the last daily file ended until now. When no file was sent yet, it starts at 3:00 PM EST the day before.',
    '“Download Excel” saves every order of the list that was read, not only the ones the filter shows.', 'The bold line under the buttons says how many orders were read, by verdict.'] },
  note: { sel: '.sgd-note', hl: 'The amber note', title: 'The stock counts are not recorded yet.', points: ['Our server has no record of Shopify’s stock counts yet, so “Shopify right after the order” shows a dash on every card.'] },
  filters: { sel: '.sgd-filters', hl: 'The filter and the search', title: 'These make the list shorter.', points: ['“All”, “Hold”, “Check by hand”, “Shared with other platforms” and “OK” show the orders with that verdict. The number on each is how many there are.',
    'When an order of this time was cancelled, a “Cancelled” button is shown too.', 'The search box looks in the order number, the marketplace number, the slip number, the shoe name and the style code.'] },
  empty: { sel: '[data-testid="sgd-empty"]', hl: 'No orders', title: 'No Stadium Goods order is in this time.', points: ['Check the two times at the top.'] },
  none: { sel: '[data-testid="sgd-none"]', hl: 'Nothing matches', title: 'No order fits the filter and the search.', points: ['Tap “All” or clear the search to see the whole list.'] },
  card: { sel: '[data-testid="sgd-row"]', hl: 'One order line', title: 'One card is one shoe and size on one Stadium Goods order.', points: [`The label at the top is the verdict: “${VERDICT.hold}”, “${VERDICT.check}”, “${VERDICT.shared}”, “${VERDICT.ok}” or “Cancelled on Shopify. Do not pack.”`,
    'Next to it are the Shopify order number, the marketplace number in brackets, and the slip number when there is one.', '“Arrived” is when the order came in, in EST.',
    `“Same shoe and size on other platforms” counts the pairs other platforms sold from ${LOOKBACK_DAYS} days before this order until the end of the time read.`,
    '“Shopify right after the order” is the lowest count Shopify reported for the size just after the order came in. A dash means no count was recorded.',
    '“Shopify now” is the count in our copy of Shopify. “Pairs on our records” is a guide only, not a count of free pairs.', 'The sentence at the bottom says why the order has this verdict.'] },
  more: { sel: '[data-testid="sgd-toggle"]', hl: 'The other orders', title: 'This shows the other platforms’ orders for that shoe and size.', points: ['Each line is one order: the platform, the order number and its time in EST.', '“Before it” means the other order came in before the Stadium Goods order, and “After it” means after.', 'Press “Hide the other orders” to close the list.'] },
  settings: { sel: '[data-testid="sgd-settings"]', hl: 'Daily file on Telegram', title: 'These are the settings of the daily file.', points: ['On the live site, when a chat id is saved and the switch is on, the server sends the Excel file to that Telegram chat once a day, from the hour picked, in EST. A test copy of the site does not send it by itself.',
    'Press “Save” after you change the chat id, the hour or the switch.', '“Send the file now” asks first. Then it sends the file for the orders since the last file, and that file counts as the last one.', 'The line under the buttons says when the last file was sent and which time it covered, or that no file has been sent yet.'] },
};

export function sgDailyTour(key) {
  const k = SG_DAILY_HELP[key] ? key : 'ready';
  if (k === 'loading') return [P.loading, P.head];
  if (k === 'load_error') return [P.error, P.failed, P.head];
  if (k === 'stale') return [P.error, P.stale, P.head, P.filters, P.card];
  if (k === 'file_error') return [P.error, P.head, P.filters, P.card];
  if (k === 'empty') return [P.empty, P.head, P.settings];
  if (k === 'no_match') return [P.none, P.filters, P.head];
  if (k === 'hold' || k === 'check') return [P.filters, P.card, P.more, P.head, P.note, P.settings];
  return [P.head, P.note, P.filters, P.card, P.more, P.settings];
}
