// The "?" guide on the Sold Pairs page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `soldPairsHelpKey(state)` turns what the screen shows into ONE key,
//   `SOLD_PAIRS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `soldPairsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/sold-pairs.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// orders and pairs: nothing on it marks a pair sold, here or on Shopify.

export const SOLD_PAIRS_HELP = {
  reading: { tone: 'ok', title: 'The page is reading the orders from Shopify.',
    why: 'Each read asks Shopify for the orders of the days picked. It can take a moment.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. It is either a problem with the two dates, or Shopify could not be read.',
    steps: ['If it is about the dates, pick a From date and a To date. From must not be after To, the days must have started, and the two can be 31 days apart at most.',
      'If Shopify could not be read, press “↻ Read again”.', 'If it says too many reads in a minute, wait a moment before you press again.'] },
  pick: { tone: 'ok', title: 'Pick the days.',
    why: 'The page shows the orders Shopify took on the days between From and To. The days are in EST.',
    steps: ['Pick a From date and a To date. The list is read at once.', 'Press “Today” to go back to today.'] },
  none: { tone: 'ok', title: 'No sold pair is in the list for these days.',
    why: 'No sold pair is left to list for the days picked. Cancelled orders and pairs taken off an order are never listed. When there were any, the line of numbers above the list says how many.',
    steps: ['Check the two dates. The days are in EST.', 'Press “↻ Read again” later in the day to see new orders. The page does not read Shopify by itself.'] },
  incomplete: { tone: 'stop', title: 'The list is not complete.',
    why: 'Shopify has more orders for these days than one read takes, so some orders are missing from the list and from the files.',
    steps: ['Pick fewer days, for example one day at a time.', 'Do not use this list or its files as the whole period while the red message is shown.'] },
  cut: { tone: 'warn', title: 'Some large orders are not shown in full.',
    why: 'An order with more than 10 different shoes shows only its first 10 here. The red message says how many orders that is.',
    steps: ['Open those orders in Shopify to see the rest of their shoes.', 'Every other order in the list is complete.'] },
  nothing_matches: { tone: 'ok', title: 'Nothing matches the search and the “Show” box.',
    why: 'Orders were found for these days, but none fits the words you typed and the choice in “Show” together.',
    steps: ['Clear the search box.', 'Set “Show” to “Every sold pair”.'] },
  no_pair: { tone: 'warn', title: 'Some sold pairs have no pair on our records.',
    why: 'Shopify sold a shoe and a size for which our records hold no free pair. Those lines are grey and show no 1ID number.',
    steps: ['Set “Show” to “No pair found” to see only those lines.', 'Read the small note under the shoe name when there is one. It says, for example, that every pair of that size is already matched to another order.',
      'When a line shows a style code, press it to open Inventory for that shoe and size, and look for the pair there.', 'Tell a lead about a sold pair that we cannot find.'] },
  ready: { tone: 'ok', title: 'Each line is one sold pair, next to the pair we hold.',
    why: 'Every sales channel sells through Shopify, so Shopify’s orders are the list of what sold. For each sold pair the page shows one pair of ours in that shoe and size.',
    steps: ['Use the Location and the 1ID number on a line to find the pair in the warehouse.', 'Set “Show” to “Not shipped yet” to see what still has to leave.',
      'Type in the search box to find a shoe, a size, a 1ID number, a location, a name or an order number.', 'Press “⬇ Download Excel” or “⬇ CSV” to save the lines that are shown.',
      'Press “↻ Read again” to read new orders. Nothing on this page changes a pair or an order.'],
    tip: 'Shopify knows the shoe and the size that sold, not which of our pairs it was. The pair on a line is our best match. When no pair has exactly that size, the page may show one with the same size number, and a small note under the shoe name says the size on our record.' },
};

/**
 * Which text fits the screen. Order: a read in progress, then why nothing is shown, then
 * warnings about the list itself, then what the filters did, then lines that need a look.
 *   s = { busy, error, hasData, all, rows, incomplete, cut, noPair, open }
 */
export function soldPairsHelpKey(s = {}) {
  if (s.error) return 'error';
  if (!s.hasData) return s.busy ? 'reading' : 'pick';
  if (s.incomplete) return 'incomplete';
  if (!s.all) return 'none';
  if (!s.rows) return 'nothing_matches';
  if (s.cut) return 'cut';
  if (s.noPair) return 'no_pair';
  return 'ready';
}

const P = {
  error: { sel: '.sp-page .error.mt', hl: 'The red message', title: 'This message is about the list.', points: ['It says why the list was not loaded, or what is missing from it.'] },
  dates: { sel: '.oef-dates', hl: 'From and To', title: 'These boxes pick the days.', points: ['The page shows the orders Shopify took on these days, in EST.', '“Today” goes back to today.', '“↻ Read again” reads Shopify once more. The page does not do that by itself.'] },
  counts: { sel: '.sp-counts', hl: 'The numbers', title: 'These numbers are for all the days picked.', points: ['They count the sold pairs, the orders, the pairs matched to one of ours, the pairs with no pair found, and the pairs not shipped yet.', 'Cancelled orders and pairs taken off an order are left out, and the line says how many.'] },
  filters: { sel: '.iix-filters', hl: 'Search, Show and the files', title: 'These make the list shorter, and save it.', points: ['Type words to search the lines.', '“Show” picks every sold pair, those not shipped yet, those with a pair on our records, or those with no pair found.', 'The Excel file has a Summary tab and one tab for each platform. The CSV is one plain list. Both hold the lines that are shown.'] },
  table: { sel: '.sp-table', hl: 'The sold pairs', title: 'One line is one sold pair.', points: ['The first columns are the shoe, the style code and the size that sold.', 'Then comes our pair: when it was inbounded and by whom, its location, its 1ID number and its status.', '“On hand” is how many pairs of that size we still hold.', 'The last column is the order: its number, its channel, its time in EST, and whether it shipped.', 'A grey line has no pair of ours.'] },
};

export function soldPairsTour(key) {
  const k = SOLD_PAIRS_HELP[key] ? key : 'ready';
  const order = k === 'no_pair' || k === 'nothing_matches' ? ['filters', 'error', 'dates', 'counts', 'table'] : ['error', 'dates', 'counts', 'filters', 'table'];
  return order.map((p) => P[p]);
}
