// The "?" guide on the Inbound page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `inboundHelpKey(state)` turns what the screen shows into ONE key,
//   `INBOUND_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `inboundTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. The labels are the ones in src/lib/inbound.js
// (ARRIVAL_BUCKETS, INBOUND_STATES): keep the two in step.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// what is on its way: nothing on it changes an order, a box or a pair.

export const INBOUND_HELP = {
  load_error: { tone: 'stop', title: 'The inbound feed could not be loaded.',
    why: 'The red message says why. Nothing can be shown until the feed loads.',
    steps: ['Press “Refresh”.', 'If the message comes back, check the connection of this device.'] },
  loading: { tone: 'ok', title: 'The page is loading.',
    why: 'The page is reading every box that is still on its way.',
    steps: ['Wait a moment. The numbers appear by themselves.'] },
  nothing: { tone: 'ok', title: 'Nothing is inbound.',
    why: 'Every order is reconciled or closed, so no box is on its way.',
    steps: ['There is nothing to watch on this page now.', 'A box appears here when a supplier ships it on an open order.'] },
  dates_backwards: { tone: 'stop', title: 'The two dates are the wrong way round.',
    why: '“Raised from” is later than “to”, so no shipment can match.',
    steps: ['Change “Raised from” to the earlier day, or change “to” to the later day.', 'Or press “Clear filters” to see every shipment.'] },
  no_match: { tone: 'warn', title: 'No shipment matches the supplier and the dates.',
    why: 'The supplier and the two dates above the list narrow what the whole page shows, the numbers at the top included.',
    steps: ['Press “Clear filters” to see every shipment.', 'Or pick another supplier, or other dates. The dates are the day the order was raised, in EST.'] },
  due_on: { tone: 'warn', title: 'The list shows one arrival day only.',
    why: 'You pressed a tile under “When it lands”. The list shows the shipments that have a box under that tile.',
    steps: ['Press the same tile again to see every open shipment.', 'Press a shipment to see its boxes. The words in colour on a box say when it is due.', '“Clear filters” also takes the tile off.'] },
  state_on: { tone: 'warn', title: 'The list shows one travelling state only.',
    why: 'You pressed a number under “How it is travelling”. The list shows the shipments that have a box in that state.',
    steps: ['Press the same number again to see every open shipment.', 'Press a shipment to see its boxes and the tracking of each one.', '“Clear filters” also takes it off.'] },
  shipment_open: { tone: 'ok', title: 'A shipment is open.',
    why: 'Under the shipment are its boxes that have not landed yet. Each box has its state, its number, when it is due and its tracking number.',
    steps: ['Press the tracking number to open the tracking page of the carrier.', '“No ETA” means the carrier has not said when the box will come.',
      'Press “show … delivered boxes” at the bottom to see the boxes that already landed.', 'A line “Pre-listed on Alias / StockX” says how many pairs of this order were sold before it landed, and how many to set aside for buyers who are waiting.',
      'When your account has the button “Open the order →”, it opens the purchase order.'] },
  stale: { tone: 'warn', title: 'The page could not read the feed again.',
    why: 'The yellow message says so. What you see may be a few minutes old.',
    steps: ['Press “Refresh” to read the feed again.', 'If it keeps failing, check the connection of this device.'] },
  overdue: { tone: 'stop', title: 'Some boxes are past the date the carrier gave.',
    why: 'The headline says how many boxes are past the estimate of the carrier and are not here.',
    steps: ['Press the tile “Overdue” under “When it lands” to see those shipments.', 'Open a shipment and press the tracking number of the box to see where the carrier last scanned it.', 'Tell the person who placed the order about a box that has not moved.'] },
  attention: { tone: 'warn', title: 'Some shipments need somebody to look at them.',
    why: 'A shipment needs a look when one of its boxes is “Investigate”, “Delayed” or “No tracking”.',
    steps: ['Press the number above “Investigate”, “Delayed” or “No tracking” to see those shipments.', 'Open a shipment to see which box it is and where it was last scanned.', 'Tell the person who placed the order.'] },
  ready: { tone: 'ok', title: 'This page shows every box that is on its way.',
    why: 'The top says what is expected today. Under it are the days the boxes land, how they are travelling, and the open shipments.',
    steps: ['Read the headline for today: how many boxes, from how many shipments, and about how many pairs.', 'Press a tile under “When it lands” to see only the shipments for that day.',
      'Press a number under “How it is travelling” to see only the shipments in that state.', 'Press a shipment in the list to see its boxes.', 'Nothing on this page changes an order or a box. Boxes are received on the Receiving page.'],
    tip: 'The numbers count boxes. A box with no list of pairs is shown as “uncounted”, because nobody knows how many pairs are in it.' },
};

/**
 * Which text fits the screen. Order: a feed that cannot be read, then why the list is empty,
 * then the filter that is on, then what the person has open, then what needs doing.
 *   s = { hasRows, error, rows, datesBackwards, narrowed, shipments, due, filter, open,
 *         stale, overdue, attention }
 */
export function inboundHelpKey(s = {}) {
  if (!s.hasRows) return s.error ? 'load_error' : 'loading';
  if (!s.rows) return 'nothing';
  if (s.datesBackwards) return 'dates_backwards';
  if (s.narrowed && !s.shipments) return 'no_match';
  if (s.due) return 'due_on';
  if (s.filter) return 'state_on';
  if (s.open) return 'shipment_open';
  if (s.stale) return 'stale';
  if (s.overdue) return 'overdue';
  if (s.attention) return 'attention';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const P = {
  loadError: { sel: T('inbound-load-error'), hl: 'The feed did not load', title: 'The page could not read the feed.', points: ['Press “Refresh” to try again.'] },
  stale: { sel: T('inbound-stale'), hl: 'The feed may be old', title: 'The page could not read the feed again.', points: ['What you see may be a few minutes old.', 'Press “Refresh” to read it again.'] },
  refresh: { sel: T('inbound-refresh'), hl: 'Refresh', title: 'This button reads the feed again.', points: ['The page also follows changes by itself.'] },
  headline: { sel: '.inb-headline', hl: 'Expected today', title: 'This line is today, in EST.', points: ['It says how many boxes are expected on the floor today, from how many shipments, and about how many pairs.', 'When boxes are past the estimate of the carrier, it says how many.'] },
  progress: { sel: '.inb-progress', hl: 'The bar', title: 'The bar shows how much has landed.', points: ['It compares the boxes that landed with every box of the open orders.', 'The line under it gives the two numbers.'] },
  due: { sel: '.inb-due-strip', hl: 'When it lands', title: 'Each tile is a day, counted in boxes.', points: ['The tiles are “Overdue”, “Today”, “Tomorrow”, “Within a week”, “Later”, “No date” and “Landed”. A tile is shown only when it has boxes.', '“No date” means the carrier has not given a delivery date.', 'Press a tile to see only its shipments. Press it again to see all.'] },
  states: { sel: '.inbound-strip', hl: 'How it is travelling', title: 'Each number counts the boxes in one state.', points: ['The states are “Investigate”, “Delayed”, “No tracking”, “With supplier”, “Out for delivery”, “In transit” and “Delivered”. A state is shown only when it has boxes.', '“With supplier” means the label is made, but the carrier has not scanned the box yet.', 'Press a number to see only its shipments. Press it again to see all.'] },
  filters: { sel: '.inbound-filters', hl: 'Supplier and dates', title: 'These boxes narrow the whole page.', points: ['Pick a supplier, or the days the order was raised.', 'The numbers at the top then count only what matches.', '“Clear filters” is shown when something is narrowed. It puts everything back.'] },
  toggle: { sel: '.inbound-toggle', hl: 'Show fully delivered', title: 'This tick shows the shipments that are all here.', points: ['A shipment whose every box has landed is hidden until you tick this.'] },
  ship: { sel: '.inbound-ship', hl: 'One shipment', title: 'One line is one order from one supplier.', points: ['It shows the worst state among its boxes, the supplier, the order number, how many boxes landed, and the pairs received out of the pairs expected.', 'A red “outstanding” number means fewer pairs were received than the order lists so far.', 'Press the line to see its boxes.'] },
  boxes: { sel: '.inbound-boxes', hl: 'The boxes', title: 'One line is one box that has not landed.', points: ['It shows the state, the box number, the pairs in it, when it is due, the tracking number, and how long since the carrier last scanned it.', 'Press the tracking number to open the tracking page of the carrier.'] },
};
const ORDER = ['loadError', 'stale', 'headline', 'progress', 'due', 'states', 'filters', 'toggle', 'ship', 'boxes', 'refresh'];
const FIRST = { due_on: ['due'], state_on: ['states'], shipment_open: ['boxes'], no_match: ['filters'], dates_backwards: ['filters'], overdue: ['headline', 'due'], attention: ['states'], load_error: ['loadError', 'refresh'], stale: ['stale', 'refresh'] };

export function inboundTour(key) {
  const k = INBOUND_HELP[key] ? key : 'ready';
  const first = FIRST[k] || [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}
