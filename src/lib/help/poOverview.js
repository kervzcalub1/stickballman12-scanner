// The "?" guide on the "Purchase Orders" list (PH team / admin at /ph/po-status; site-wide
// guide, docs/context/page-guide.md). One order opened from the list has its own guide
// (poDetail.js). Shown by src/components/PageGuide.jsx:
//   `poOverviewHelpKey(state)` turns what the screen shows into ONE key,
//   `PO_OVERVIEW_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `poOverviewTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/purchase-orders.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The list changes
// nothing: it shows every order and where it stands. The status words quoted here are the
// chip labels of src/lib/postatus.js (the test fails when one is renamed).

export const PO_OVERVIEW_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No order is shown, so none can be opened from here yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the orders.',
    why: 'It reads every purchase order, with its labels and its counts.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'The list was not read again.',
    why: 'The red message says why. The orders on the screen are from the last read that worked, so a status or a count may be out of date.',
    steps: ['Press “↻ Try again”.', 'When the read works, the red message goes away and the list is up to date.'] },
  none: { tone: 'ok', title: 'There is no purchase order yet.',
    why: 'Nobody has opened an order, or every order was deleted.',
    steps: ['Go back to Home and open “New Batch (Purchase Order)” to create the first one.', 'Press “🗑 Deleted POs” to see the orders that were deleted.'] },
  dates_backwards: { tone: 'warn', title: 'The two dates are the wrong way round.',
    why: 'The date in “Purchased from” is later than the date in “to”, so no order can be between them.',
    steps: ['Change one of the two dates, so that the first is the earlier one.', 'Press “Clear filters” to take every filter off.'] },
  empty_search: { tone: 'ok', title: 'No order matches what you typed.',
    why: 'The search looks at the shoe names, the style codes, the UPCs, the tracking numbers, the PO code, the supplier, the tag and the status words of every order. Every word you type must be found on the same order, and the words of one shoe must be on the same line of it.',
    steps: ['Type fewer words, or only a part of the number.', 'When a supplier or a date is also picked, the order must fit those too. Take them off to search every order.', 'Press “Clear filters” to see the whole list again.'],
    tip: 'A label that has no tracking number yet cannot be found by a number.' },
  empty_filters: { tone: 'ok', title: 'No order fits the supplier and the dates picked.',
    why: 'The dates compare the date of purchase of an order. When an order has no date of purchase, the day it was opened is used, in EST.',
    steps: ['Pick “All suppliers”, or change the dates.', 'Press “Clear filters” to see the whole list again.'] },
  labels_wanted: { tone: 'warn', title: 'A supplier is waiting for shipping labels.',
    why: 'The supplier of an order with the chip “Labels requested” has packed and asked us for labels. Boxes of that order have no tracking number yet.',
    steps: ['Open that order.', 'Buy the labels from the courier.', 'On the order, press the button that starts with “Assign labels to” and put one tracking number on each box.'],
    tip: 'Type “labels requested” in the search box to find the orders whose supplier asked for labels.' },
  blind: { tone: 'warn', title: 'An order was received with nothing declared.',
    why: 'An order that shows “0 declared” in a lighter colour next to a received count has pairs in the warehouse, and no list from the supplier to compare them with.',
    steps: ['Open that order.', 'When the supplier has sent their list, enter it on the order. It sets what was expected. It does not change what the warehouse counted.'],
    tip: 'Type “received blind” in the search box to see only those orders.' },
  filtered: { tone: 'ok', title: 'The list is narrowed.',
    why: 'The line under the filters says how many of the orders are shown. The others are hidden by the search, the supplier or the dates.',
    steps: ['Press an order to open it.', 'Press “Clear” to see every order again.'],
    tip: 'The address of the page keeps the filters, so the same link opens the same list.' },
  ready: { tone: 'ok', title: 'Each card is one purchase order.',
    why: 'The list holds every order, the newest first, with where it stands: “Filling”, “Shipped”, “Receiving”, “Reconciled” or “Closed”.',
    steps: ['Press an order to open it on its own page.', 'Type in “Search” to find an order by a shoe, a style code, a tracking number or its PO code.', 'Pick a supplier or two dates to narrow the list.'],
    tip: 'The list reads itself again when an order changes, so a label that ships moves its chip without a refresh.' },
};

/**
 * Which text fits the screen. Order: why nothing is shown (a failed read, a read in progress),
 * then a re-read that failed, then the exact reason the list is empty, then things to do now,
 * then the ordinary states.
 *   s = { loaded, error, all, rows, q, supplier, from, to, labelsWanted, blind }
 */
export function poOverviewHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (!s.all) return 'none';
  if (!s.rows) {
    if (s.from && s.to && s.from > s.to) return 'dates_backwards';
    return s.q ? 'empty_search' : 'empty_filters';
  }
  if (s.labelsWanted) return 'labels_wanted';
  if (s.blind) return 'blind';
  if (s.q || s.supplier || s.from || s.to) return 'filtered';
  return 'ready';
}

const P = {
  error: { sel: '[data-testid="po-list-error"]', hl: 'The red message', title: 'This message says why the list was not read.', points: ['Read it before you go on.'] },
  retry: { sel: '[data-testid="po-list-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="po-list-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The orders appear here when the read is done.'] },
  intro: { sel: '.po-ov-intro', hl: 'The top of the page', title: 'This page lists the purchase orders.', points: ['“🗑 Deleted POs” opens the orders that were deleted. A deleted order can be restored from there.'] },
  none: { sel: '[data-testid="po-list-none"]', hl: 'No orders', title: 'No order exists yet.', points: ['A new order is created with “New Batch (Purchase Order)” on Home.'] },
  empty: { sel: '[data-testid="po-list-empty"]', hl: 'The empty list', title: 'This box says that nothing fits.', points: ['“Clear filters” takes off the search, the supplier and the dates.'] },
  search: { sel: '.po-ov-search', hl: 'Search', title: 'This finds an order.', points: ['Type a shoe name, a style code, a UPC, a tracking number or a PO code. A part of a number is enough.', 'A status word works too, for example “shipped” or “labels requested”.', 'Every word must be found on the same order. The words of one shoe must be on the same line of it.'] },
  filters: { sel: '.po-ov-filters', hl: 'Search, Supplier, dates', title: 'These narrow the list.', points: ['“Supplier” shows the orders of one supplier.', '“Purchased from” and “to” keep the orders bought between two days. Both days are included.', 'When a filter is on, “Clear” takes them all off.'] },
  count: { sel: '[data-testid="po-list-count"]', hl: 'Showing', title: 'This line counts what is shown.', points: ['It says how many orders fit, out of all the orders.'] },
  card: { sel: '.po-list .po-ov', hl: 'One order', title: 'One card is one order.', points: ['Press it to open the order on its own page.', 'The first line has the PO code and the chips.', 'The second line has the supplier, the date, the tag when there is one, and the counts.'] },
  chips: { sel: '.po-list .po-ov-top', hl: 'The chips', title: 'The chips say where the order stands.', points: ['“Filling” means the supplier is still packing. “Shipped” or a count such as “2/5 shipped” means labels have left the supplier.', '“Receiving” means the warehouse is receiving it. “Delivered · to reconcile” means every label was delivered and pairs were counted.', '“Reconciled” and “Closed” are finished orders.', '“Labels requested” means the supplier is waiting for us to buy the labels.', 'The next chip says “Shoes” or “Empty boxes”. “No drop-off receipt” means a label has shipped and no drop-off receipt is on the order. “From supplier” means the supplier opened the order.'] },
  counts: { sel: '.po-list .po-ov-meta', hl: 'The counts', title: 'These are the numbers of the order.', points: ['“labels shipped” is how many labels have left the supplier, out of all the labels.', '“declared” is how many pairs or boxes are listed on the order.', '“received” is how many the warehouse counted. It is shown once something was received.'] },
  hits: { sel: '.po-hits', hl: 'What matched', title: 'This shows what the search found inside the order.', points: ['The shoes, the tracking number or the status word that matched are shown here.'] },
};

const TOURS = {
  load_error: ['error', 'retry'],
  loading: ['loading', 'intro'],
  error: ['error', 'retry', 'card'],
  none: ['none', 'intro'],
  dates_backwards: ['filters', 'empty'],
  empty_search: ['search', 'empty', 'filters'],
  empty_filters: ['filters', 'empty'],
  labels_wanted: ['chips', 'card', 'search'],
  blind: ['counts', 'card', 'search'],
  filtered: ['count', 'filters', 'card', 'hits', 'chips', 'counts'],
  ready: ['card', 'chips', 'counts', 'search', 'filters', 'intro'],
};

export function poOverviewTour(key) {
  return (TOURS[PO_OVERVIEW_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
