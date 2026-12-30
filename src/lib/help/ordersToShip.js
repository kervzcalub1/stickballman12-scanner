// The "?" guide on the Orders to Ship page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `ordersToShipHelpKey(state)` turns what the screen shows into ONE key,
//   `ordersToShipHelpFor(admin)[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `ordersToShipTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/order-ledger.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
// TWO READERS: the warehouse and an admin. Only an admin can open the Order Ledger page and start
// the recording, so the warehouse object never names that page's buttons ("Every situation" lists
// every key of the object the page is given).
//
// THE ONE SWITCH: until an admin has set the start on Order Ledger, this page lists nothing
// (`not_started`). The texts about the list apply only once it is started.
// "Cancelled order" only RELEASES the order (its pairs stop being reserved). It changes no pair.

const build = (admin) => ({
  cancel_failed: { tone: 'stop', title: 'The cancellation was not recorded.',
    why: 'The red message says why. The page has read the list again, so what you see now is the list as it is.',
    steps: ['Read the red message. When it says that the order has no pair waiting to ship any more, the order was already shipped or cancelled, and there is nothing left to do for it.',
      'When the order is still in the list and it really was cancelled, press “Cancelled order” on its line and try once more.',
      'If it fails again, tell a lead.', 'Press “OK” on the red message to put it away.'] },
  cancelling: { tone: 'warn', title: 'You are recording that an order was cancelled.',
    why: 'The box under the order asks “Why was this order cancelled?”. Recording it only releases the order: its pairs are no longer reserved for it. It does not change the status of any pair.',
    steps: ['Pick the one reason that is true.', 'Press “Record the cancellation”. The order leaves this list and a message says what was recorded.',
      'Press “Keep the order” if you opened this by mistake. Nothing is recorded then.',
      'When the pair could not be found, also report it on Inventory. When the pair is defective, also report it on Inbound Issues. This page does not do that for you.'],
    tip: 'This page has no button that takes a recorded cancellation back. Be sure of the order number before you press “Record the cancellation”.' },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No order is shown, and that does not mean that no order is waiting.',
    steps: ['Press “Try again”.', 'If it fails again, tell a lead.'] },
  loading: { tone: 'ok', title: 'The page is reading the orders.',
    why: 'The list appears as soon as it is read.',
    steps: ['Wait until the list appears.'] },
  not_started: { tone: 'warn', title: 'Orders are not recorded yet.',
    why: admin ? 'The system has not started to record orders, so this page has no order to list. Recording starts when an admin sets the start on the Order Ledger page.'
      : 'The system has not started to record orders, so this page has no order to list. An admin starts the recording.',
    steps: [admin ? 'To start, open “Order Ledger” from Home and press “Start recording from now…”. Press it only when the owner has decided to start.'
      : 'There is nothing to press on this page until an admin has started the recording.',
    'Until then, keep scanning each pair that leaves on an order on Scan Out, as you do now.',
    'Once the recording has started, this page lists the orders that wait for a pair, up to 2,000 at a time.'] },
  refresh_error: { tone: 'stop', title: 'The list could not be read again.',
    why: 'The orders below are from the last good read, so they may be out of date. The red message says why the new read failed.',
    steps: ['Press “Try again” on the red message.', 'Do not rely on the list while the red message is shown.'] },
  done: { tone: 'ok', title: 'The cancellation was recorded.',
    why: 'The message at the top says which order was recorded as cancelled, and that its pairs are no longer reserved. No pair was changed.',
    steps: ['Read the whole message. When it tells you to report the pair on Inventory or on Inbound Issues, do that now.',
      admin ? 'When it says that a pair was already scanned out for this order, find that line under “Orders that need a person” on the Order Ledger page.'
        : 'When it says that a pair was already scanned out for this order, tell an admin, and keep that pair aside until they have checked it.',
      'Press “OK” to put the message away.'] },
  off: { tone: 'warn', title: 'Scan Out does not tie pairs to orders on this server now.',
    why: 'The amber message says so. While it is shown, an order does not leave this list when its pair is scanned out.',
    steps: [admin ? 'This is a setting of the server (ORDER_LEDGER or ORDER_LEDGER_MATCH). It is switched on outside this page.' : 'Tell an admin that this message is shown.',
      'Do not use this list to decide what still has to ship while the message is shown.'] },
  empty: { tone: 'ok', title: 'No order is waiting for a pair.',
    why: 'No recorded order has a pair that still has to leave.',
    steps: ['There is nothing to do here now.', 'When a new order is recorded, it appears on this list. You do not need to refresh the page.'] },
  no_match: { tone: 'ok', title: 'No order matches your search.',
    why: 'Orders are waiting, but none of them holds every word you typed. The line under the search box says how many orders are waiting.',
    steps: ['Clear the search box to see the list without the search again.', 'Search with one thing only: an order number, a style code, a word of the shoe name, or a tracking number.'] },
  capped: { tone: 'warn', title: 'Only the 400 most urgent orders are shown.',
    why: 'More than 400 orders fit, and the page shows the first 400. The others are not on the screen.',
    steps: ['Type an order number, a style code, a shoe name or a tracking number in the search box to find another order.'],
    tip: 'The page reads up to 2,000 waiting orders, the most urgent first. Orders after those may be missing from the list and from the search.' },
  late: { tone: 'stop', title: 'At least one order is past its ship-by time.',
    why: 'An order in red is late: the time under “Ship by” has passed. The late orders are at the top of the list.',
    steps: ['Ship the red orders first. Find the pair, pack it, and scan it out on Scan Out. The order then leaves this list.',
      'If an order was cancelled, press “Cancelled order” on its line and pick the reason.',
      'If you cannot find the pair of a late order, tell a lead at once.'] },
  soon: { tone: 'warn', title: 'At least one order must ship within 24 hours.',
    why: 'An order in amber has less than 24 hours left until its ship-by time.',
    steps: ['Ship the amber orders next. Find the pair, pack it, and scan it out on Scan Out. The order then leaves this list.',
      'If an order was cancelled, press “Cancelled order” on its line and pick the reason.'] },
  ready: { tone: 'ok', title: 'These orders are waiting for their pair.',
    why: 'Each block is one order with a pair that still has to leave. The order with the earliest ship-by time is first, and orders with no ship-by date are last.',
    steps: ['Work from the top. Find the pair, pack it, and scan it out on Scan Out. The order then leaves this list.',
      'Use the search box to find one order by its number, its shoe, its style code or its tracking number.',
      'If an order was cancelled, press “Cancelled order” on its line and pick the reason. That releases the order and changes no pair.'],
    tip: 'Scanning pairs out is done on Scan Out, not here. Shopify or the platform can also change this list. A cancellation releases the pairs that still wait. A shipped report takes off the pairs that were matched to the order. A pair that could not be matched can stay on the list until it is settled.' },
});

export const ORDERS_TO_SHIP_HELP_ADMIN = build(true);
export const ORDERS_TO_SHIP_HELP_WAREHOUSE = build(false);
/** The admin object is the fullest one; tests and docs use it as "the" help object. */
export const ORDERS_TO_SHIP_HELP = ORDERS_TO_SHIP_HELP_ADMIN;
export const ordersToShipHelpFor = (admin) => (admin ? ORDERS_TO_SHIP_HELP_ADMIN : ORDERS_TO_SHIP_HELP_WAREHOUSE);

/**
 * Which text fits the screen. Order: what the person is doing (a cancellation that failed, the
 * open "Cancelled order" box), then a list that is not there and why, then errors on a list that
 * is there, the result of the last cancellation, then why the list is empty, then what to do now.
 *   s = { loaded, error, saveError, started, on, cancelling, done, all, rows, capped, late, soon }
 * (the object OrdersToShipList hands to `onGuide`).
 */
export function ordersToShipHelpKey(s = {}) {
  if (s.loaded && s.started && s.saveError) return 'cancel_failed';
  if (s.loaded && s.started && s.cancelling) return 'cancelling';
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (!s.started) return 'not_started';
  if (s.error) return 'refresh_error';
  if (s.done) return 'done';
  if (!s.on) return 'off';
  if (!s.all) return 'empty';
  if (!s.rows) return 'no_match';
  if (s.capped) return 'capped';
  if (s.late) return 'late';
  if (s.soon) return 'soon';
  return 'ready';
}

// The parts of the list. Exported: the Order Ledger page shows the same list in a card.
export const OTS_PARTS = {
  intro: { sel: '[data-guide="ots-intro"]', hl: 'The line at the top', title: 'This page lists the orders that wait for a pair.', points: ['An order leaves the list when its pair is scanned out on Scan Out, or when it is cancelled.', 'Nothing on this page changes a pair.'] },
  loading: { sel: '[data-testid="ots-loading"]', hl: 'The loading line', title: 'The orders are being read.', points: ['The list appears here as soon as it is read.'] },
  loadError: { sel: '[data-testid="ots-load-error"]', hl: 'The red message', title: 'The list was not loaded.', points: ['The message says why.', '“Try again” reads the list once more.'] },
  notStarted: { sel: '[data-testid="ots-not-started"]', hl: 'The grey line', title: 'Orders are not recorded yet.', points: ['The list stays empty until an admin has started the recording.'] },
  saveError: { sel: '[data-testid="ots-save-error"]', hl: 'The red message', title: 'This cancellation was not recorded.', points: ['The message says why.', 'The list under it was read again after the failure.', '“OK” puts the message away.'] },
  refreshError: { sel: '[data-testid="ots-refresh-error"]', hl: 'The red message', title: 'The last read of the list failed.', points: ['The orders below are from the last good read.', '“Try again” reads the list once more.'] },
  off: { sel: '[data-testid="ots-off"]', hl: 'The amber message', title: 'Scans are not tied to orders on this server now.', points: ['While this is shown, an order stays in the list after its pair is scanned out.'] },
  done: { sel: '[data-testid="ots-done"]', hl: 'The message', title: 'This is what the last cancellation did.', points: ['It names the order and says that its pairs are no longer reserved.', 'When a pair has to be reported somewhere else, the message says where.', '“OK” puts the message away.'] },
  search: { sel: '[data-testid="ots-list"] .iix-filters', hl: 'The search box', title: 'The search makes the list shorter.', points: ['Type an order number, a platform, a shoe name, a style code, a size or a tracking number.', 'An order is shown only when it holds every word you typed.'] },
  count: { sel: '[data-testid="ots-count"]', hl: 'The count', title: 'This line counts the waiting orders.', points: ['It says how many orders are waiting for a pair.', 'While you search, it also says how many of them match.'] },
  row: { sel: '[data-testid="ots-row"]', hl: 'One order', title: 'Each block is one order.', points: ['First come the platform and the order number.', 'Then come the shoes and sizes that still have to leave.',
    'Then come the ship-by time in EST and the tracking number, when they are known. A tracking number that is a link opens the courier’s page.',
    'A red ship-by time is late. An amber one has less than 24 hours left.',
    'When a shoe reads “(the shoe could not be read from the order)”, the system could not read its style code or its size from the order. The order still waits to ship.'] },
  cancelBtn: { sel: '[data-guide="ots-cancel-btn"]', hl: '“Cancelled order”', title: 'Press this when the order was cancelled.', points: ['A box opens and asks for the reason.', 'Recording the cancellation releases the order: its pairs are no longer reserved for it.', 'It changes no pair. A pair that is missing or defective is reported on its own page.'] },
  form: { sel: '[data-testid="ots-cancel-form"]', hl: 'The cancellation box', title: 'Pick the reason, then record it.', points: ['“The buyer or the platform cancelled it.” is for an order that was cancelled on its platform.',
    '“We could not find the pair.” is for a pair that is not where it should be. Report that pair on Inventory as well.',
    '“The pair is defective.” is for a pair that cannot be sold. Report that pair on Inbound Issues as well.',
    '“Record the cancellation” saves it and takes the order off this list.', '“Keep the order” closes the box and records nothing.'] },
  capped: { sel: '[data-testid="ots-capped"]', hl: 'The line under the list', title: 'The list is cut at 400 orders.', points: ['Search to find an order that is not shown.'] },
};

/** The first card of a tour: the situation's own text, lit on the part it is about. */
export const leadPart = (sel, hl, h) => ({ sel, hl, title: h.title, points: [h.why, ...h.steps, ...(h.tip ? [h.tip] : [])] });
// Where each situation's own text is lit. Every one of these is on the screen in that situation.
export const OTS_LEADS = {
  cancel_failed: [OTS_PARTS.saveError.sel, 'The red message'], cancelling: ['[data-testid="ots-cancel-form"] > b', 'The question'],
  load_error: [OTS_PARTS.loadError.sel, 'The red message'], loading: [OTS_PARTS.loading.sel, 'The loading line'], not_started: [OTS_PARTS.notStarted.sel, 'The grey line'],
  refresh_error: [OTS_PARTS.refreshError.sel, 'The red message'], done: [OTS_PARTS.done.sel, 'The message'], off: [OTS_PARTS.off.sel, 'The amber message'],
  empty: [OTS_PARTS.count.sel, 'The count'], no_match: [OTS_PARTS.count.sel, 'The count'], capped: [OTS_PARTS.capped.sel, 'The line under the list'],
  late: ['[data-testid="ots-list"] .ots-late', 'A late order'], soon: ['[data-testid="ots-list"] .ots-soon', 'An order due within 24 hours'], ready: [OTS_PARTS.intro.sel, 'The line at the top'],
};

/**
 * The walkthrough ONE reader gets. It opens with the situation's own text (so it differs per
 * reader, like the help object), then walks the parts of the list that are on the screen.
 */
export const ordersToShipTourFor = (admin) => (key) => {
  const P = OTS_PARTS;
  const help = ordersToShipHelpFor(admin);
  const k = help[key] ? key : 'ready';
  const first = leadPart(...OTS_LEADS[k], help[k]);
  const after = k === 'loading' || k === 'load_error' || k === 'not_started' ? [P.intro]
    : [...(k === 'cancelling' || k === 'cancel_failed' ? [P.form] : []), P.saveError, P.refreshError, P.done, P.off, P.intro, P.count, P.search, P.row, P.cancelBtn, P.capped];
  return [first, ...after.filter((p, i) => p.sel !== first.sel && after.indexOf(p) === i)];
};
export const ordersToShipTour = ordersToShipTourFor(true);
