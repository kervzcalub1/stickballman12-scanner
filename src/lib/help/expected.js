// The "?" guide on Expected This Week (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `expectedHelpKey(state)` turns what the screen shows into ONE key,
//   `EXPECTED_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `expectedTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. The column names are the ones in src/lib/expected.js
// (EXPECTED_COLUMNS): keep the two in step.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// what is coming: nothing on it changes an order, a box or a parcel.

export const EXPECTED_HELP = {
  load_error: { tone: 'stop', title: 'The page could not be loaded.',
    why: 'The red message says why.',
    steps: ['Press “Try again”.', 'If the message comes back, check the connection of this device.'] },
  loading: { tone: 'ok', title: 'The page is loading.',
    why: 'The page is reading every box and parcel that is on its way.',
    steps: ['Wait a moment. The numbers appear by themselves.'] },
  stale: { tone: 'warn', title: 'The page could not be read again.',
    why: 'The yellow message says so. What you see may be a few minutes old.',
    steps: ['Press “Try again” in the yellow message.', 'If it keeps failing, check the connection of this device.'] },
  nothing: { tone: 'ok', title: 'Nothing is on its way.',
    why: 'No box from a supplier and no parcel from an online store is waiting to arrive.',
    steps: ['There is nothing to plan for on this page now.', 'A box appears here when a supplier ships it, and a parcel when an online order has a tracking number or is still open.'] },
  row_open: { tone: 'ok', title: 'A supplier or a store is open.',
    why: 'Under the open line is every box or parcel of that supplier or store.',
    steps: ['Each line has the order code, the box number, when it is expected, the pairs in it and its tracking number.', 'Press the tracking number to open the tracking page of the carrier.',
      '“No tracking yet” means there is no number to follow.', 'Press the name again to close the line.'] },
  overdue: { tone: 'stop', title: 'Some boxes are past the date the carrier gave.',
    why: 'The tile “Overdue” counts the boxes and parcels whose carrier date has passed and that are not here. They are not counted in “Today” or “This whole week”.',
    steps: ['Look down the column “Overdue” in the two tables to see which supplier or store it is.', 'Press that name to see the box and its tracking number.', 'Tell the person who placed the order.'] },
  delayed: { tone: 'warn', title: 'Some boxes have not moved for 7 days or more.',
    why: 'The tile “Delayed” counts the boxes and parcels with no movement from the carrier in 7 days or more. They are not counted in “Today” or “This whole week”.',
    steps: ['Look down the column “Delayed” in the two tables to see which supplier or store it is.', 'Press that name to see the box, how many days it has not moved, and its tracking number.', 'Tell the person who placed the order.'] },
  ready: { tone: 'ok', title: 'This page shows what is coming today and this week.',
    why: 'The tiles at the top count boxes from suppliers and parcels from online stores. The two tables under them split the same boxes by supplier and by store.',
    steps: ['Read the tile “Today” to plan the day, and “This whole week” to plan the week. The week is today and the next 7 days.',
      'In a table, each column is when the box is expected. The number is boxes or parcels, and the small line under it is pairs.', 'Press a supplier or a store to see its boxes one by one.',
      'Nothing on this page changes an order. Boxes are received on the Receiving page.'],
    tip: '“Pairs not known” and a “+” after a number mean that some boxes have no list of pairs, so the real number is higher.' },
};

/**
 * Which text fits the screen. Order: a page that cannot be read, then nothing coming, then
 * what the person has open, then a page that may be old, then what needs chasing.
 *   s = { hasData, error, stale, open, groups, overdue, delayed }
 */
export function expectedHelpKey(s = {}) {
  if (!s.hasData) return s.error ? 'load_error' : 'loading';
  if (!s.groups) return 'nothing';
  if (s.open) return 'row_open';
  if (s.stale) return 'stale';
  if (s.overdue) return 'overdue';
  if (s.delayed) return 'delayed';
  return 'ready';
}

const T = (id) => `[data-testid="${id}"]`;
const P = {
  loadError: { sel: T('exp-load-error'), hl: 'The page did not load', title: 'The page could not read what is expected.', points: ['Press “Try again”.'] },
  stale: { sel: T('exp-stale'), hl: 'The page may be old', title: 'The page could not be read again.', points: ['What you see may be a few minutes old.', 'Press “Try again”.'] },
  tiles: { sel: '.exp-tiles', hl: 'The tiles', title: 'Each tile counts boxes and parcels.', points: ['“Today” is what is expected today, in EST.', '“This whole week” is today and the next 7 days together.', 'A red tile “Overdue” or “Delayed” is shown only when it has boxes. Those boxes are not counted in the first two tiles.', '“Suppliers” counts boxes. “Online” counts parcels from online stores.'] },
  note: { sel: '.exp-note', hl: 'How the week is counted', title: 'The dates come from the carrier.', points: ['A parcel with no date from the carrier is under “No date yet”. It is not left out.'] },
  suppliers: { sel: '[data-side="supplier"]', hl: 'From suppliers', title: 'One line is one supplier.', points: ['The columns are “Today”, “Rest of the week”, “Later”, “No date yet”, “Overdue”, “Delayed” and “Here, not counted in”.', '“Here, not counted in” means the carrier says the box was delivered, and it has not been received on Receiving yet.', 'Press the name to see the boxes of that supplier.'] },
  stores: { sel: '[data-side="store"]', hl: 'From online stores', title: 'One line is one online store.', points: ['The columns are the same as in the table of suppliers.', 'Press the name to see the parcels of that store.'] },
  detail: { sel: '.exp-detail', hl: 'The boxes', title: 'One line is one box or parcel.', points: ['It shows the order code, the box number, when it is expected, the pairs in it and its tracking number.', 'Press the tracking number to open the tracking page of the carrier.'] },
};
const ORDER = ['loadError', 'stale', 'tiles', 'note', 'suppliers', 'stores', 'detail'];
const FIRST = { row_open: ['detail'] };

export function expectedTour(key) {
  const k = EXPECTED_HELP[key] ? key : 'ready';
  const first = FIRST[k] || [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}
