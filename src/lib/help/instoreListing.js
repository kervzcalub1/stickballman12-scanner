// The "?" guide on the In-Store Listing page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `instoreListingHelpKey(state)` turns what the screen shows into ONE key,
//   `INSTORE_LISTING_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `instoreListingTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/in-store.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The three store buttons
// only RECORD that a shoe was listed by hand: pressing one lists nothing on Alias, StockX or Shopify.

// The server sends 5000 pairs at most (`listInstoreItems`, api/_lib/db.js). The page only knows it GOT that many.
export const INSTORE_CAP = 5000;

const RECORD = 'Pressing a store button only records that you listed the shoe there by hand. It does not list anything on Alias, StockX or Shopify.';

export const INSTORE_LISTING_HELP = {
  loading: { tone: 'ok', title: 'The page is reading the in-store pairs.',
    why: 'Each change of the period at the top reads the list again.',
    steps: ['Wait until the list appears.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No list is shown, so nothing on the screen says which shoes still need listing.',
    steps: ['Press “↻ Try again”.', 'If it says too many reads in a minute, wait a moment before you press again.'] },
  error: { tone: 'stop', title: 'A store tick was not recorded as you pressed it.',
    why: 'The red message says why. The store you pressed may still be unticked.',
    steps: ['Read the red message.', 'Find the shoe again and look at its three store buttons.', 'Press the store again when it is still not ticked and you did list the shoe there.'] },
  empty_range: { tone: 'ok', title: 'No in-store pair is in this period.',
    why: 'The list holds the in-store pairs that were scanned in during the period at the top, in EST. A pair that is sold, shipped, missing, held for an issue or waiting for a box is not listed.',
    steps: ['Press “‹” to go to the period before, or press “Month” for a longer period.', 'Press “Today” to come back to today.'] },
  all_listed: { tone: 'ok', title: 'Every in-store pair in this period is ticked for all three stores.',
    why: '“Needs listing only” is ticked, and no shoe in this period is waiting for a store.',
    steps: ['There is nothing to list in this period.', 'Untick “Needs listing only” to see the shoes of this period with their ticks.', 'Press “‹” to check the period before.'] },
  capped: { tone: 'warn', title: 'This list shows up to 5000 pairs.',
    why: 'The page shows 5000 in-store pairs at most, the newest first. Older pairs in this period may be missing from the list and from the number of SKUs that still need listing.',
    steps: ['Press “Day” or “Week” to pick a shorter period.', 'Then tick the stores as usual.'] },
  needs_only: { tone: 'warn', title: 'These shoes still need listing on at least one store.',
    why: '“Needs listing only” is ticked, so a shoe that is ticked for Alias, StockX and Shopify is left out.',
    steps: ['List the shoe on the store by hand.', 'Then press that store’s button on the shoe’s line. It turns on for every pair of that SKU in the list.',
      'When all three stores are on, the shoe leaves this list.', 'Press a store that is on to take the tick off again.'],
    tip: RECORD },
  to_list: { tone: 'warn', title: 'Some shoes in this period still need listing.',
    why: 'In-store pairs do not go to the PH team. They are listed on the stores by hand, and this page keeps track of which stores are done. The line above the list says how many SKUs still need a store.',
    steps: ['Tick “Needs listing only” to see only the shoes that still need a store.', 'List the shoe on the store by hand.',
      'Then press that store’s button on the shoe’s line. It turns on for every pair of that SKU in the list.', 'Press a store that is on to take the tick off again.'],
    tip: RECORD },
  all_done: { tone: 'ok', title: 'Every shoe in this period is ticked for all three stores.',
    why: 'Each shoe in the list has Alias, StockX and Shopify on. A shoe stays in this list after that, until you tick “Needs listing only”.',
    steps: ['There is nothing to list in this period.', 'Press “‹” to check the period before.', 'Press a store that is on only when the shoe was taken off that store. The tick goes off for every pair of that SKU in the list.'],
    tip: RECORD },
};

/**
 * Which text fits the screen. Order: a read that failed, a read in progress, a tick that was not
 * recorded, the exact reason the list is empty, a warning about the list itself, then the work.
 *   s = { loaded, loadFailed, error, rows, groups, needsOnly, unlisted, capped }
 */
export function instoreListingHelpKey(s = {}) {
  if (s.loadFailed) return 'load_error';
  if (!s.loaded) return 'loading';
  if (s.error) return 'error';
  if (!s.rows) return 'empty_range';
  if (!s.groups) return 'all_listed';
  if (s.capped) return 'capped';
  if (s.needsOnly) return 'needs_only';
  return s.unlisted ? 'to_list' : 'all_done';
}

const P = {
  error: { sel: '[data-testid="istore-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It is about reading the list, or about the store you pressed.', 'It goes away when you press a store again or change the period.'] },
  failed: { sel: '[data-testid="istore-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again” to read the list for the same period.'] },
  loading: { sel: '[data-testid="istore-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The list appears here when it has been read.'] },
  period: { sel: '.cal-bar', hl: 'The period', title: 'This picks which in-store pairs are shown.', points: ['“Day”, “Week” and “Month” set how long the period is.', '“‹” and “›” go to the period before and after. “Today” comes back to today.',
    'A pair belongs to the day it was scanned in, in EST.'] },
  bar: { sel: '.istore-filterbar', hl: 'The count and “Needs listing only”', title: 'This says how much is left, and hides what is done.', points: ['The number is how many SKUs in this period are not ticked for all three stores yet.',
    'Tick “Needs listing only” to hide the shoes that are ticked for all three stores.', 'Untick it to see every shoe of the period with its ticks.'] },
  capped: { sel: '[data-testid="istore-capped"]', hl: 'The note about 5000', title: 'The list stops at 5000 pairs.', points: ['The newest are shown first. Older ones in this period may be missing.', 'Pick a shorter period to see them.'] },
  empty: { sel: '[data-testid="istore-empty"]', hl: 'The empty list', title: 'No shoe is shown.', points: ['This line says why the list is empty.'] },
  row: { sel: '.istore-row', hl: 'One shoe', title: 'One line is one SKU, with all its in-store pairs of this period.', points: ['Under the name are the style code and how many pairs there are.', 'The coloured labels are the statuses those pairs have now.',
    'After them comes each size, with how many pairs of it.', 'A pair that is sold, shipped, missing, held for an issue or waiting for a box is not counted here.'] },
  toggles: { sel: '.istore-toggles', hl: 'Alias, StockX and Shopify', title: 'These record where the shoe is listed.', points: ['Press a store after you listed the shoe there by hand. The button turns on for every pair of that SKU in the list.',
    'A store is shown as on only when every pair of that SKU in the list is ticked for it.', 'Press a store that is on to take the tick off.', RECORD] },
};

export function instoreListingTour(key) {
  const k = INSTORE_LISTING_HELP[key] ? key : 'to_list';
  if (k === 'loading') return [P.loading, P.period];
  if (k === 'load_error') return [P.error, P.failed, P.period];
  if (k === 'error') return [P.error, P.toggles, P.row, P.bar, P.period];
  if (k === 'empty_range' || k === 'all_listed') return [P.empty, P.period, P.bar];
  if (k === 'capped') return [P.capped, P.period, P.bar, P.row, P.toggles];
  if (k === 'needs_only') return [P.bar, P.toggles, P.row, P.period];
  return [P.period, P.bar, P.row, P.toggles];
}
