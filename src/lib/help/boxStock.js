// The "?" guide on the Empty Box Stock page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `boxStockHelpKey(state)` turns what the screen shows into ONE key,
//   `BOX_STOCK_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `boxStockTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/empty-boxes.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only SHOWS
// the empty boxes we hold: a box is put on a pair from the No Box page, never from here.

export const BOX_STOCK_HELP = {
  loading: { tone: 'ok', title: 'The page is reading the empty boxes.',
    why: 'Each letter typed in the “SKU” box or the “Size” box reads the list again.',
    steps: ['Wait until the list appears.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No list is shown, so nothing on the screen says whether we hold a box or not.',
    steps: ['Press “↻ Try again”.', 'If it says too many reads in a minute, wait a moment before you press again.'] },
  empty: { tone: 'ok', title: 'We hold no empty box.',
    why: 'Our records hold no empty shoe box that is still free. A box that was put on a pair is no longer counted.',
    steps: ['There is no box to pick here.', 'Empty boxes arrive on a purchase order marked “Empty boxes”. They are counted in through “Receive New”, like any other shipment.'] },
  no_match: { tone: 'ok', title: 'No empty box matches what you typed.',
    why: 'The three boxes at the top make the list shorter, and nothing fits all of them together.',
    steps: ['Check the “SKU” box. It needs the whole style code. Capital letters and dashes do not matter.', 'Check the “Size” box. It needs the size exactly as it is written on the box record, for example 10.5.',
      'Press “Clear filters” to see every empty box again.'] },
  filtered: { tone: 'ok', title: 'The list shows only the empty boxes that match.',
    why: 'Something is typed in the boxes at the top, so empty boxes that do not match are left out.',
    steps: ['Read the size, the carton size and the place on each line to find the box.', 'The big number at the end of a line is how many of those boxes we hold.',
      'Press “Clear” to see every empty box again.'],
    tip: 'To put a box on a pair, go to the No Box page and use “Use a box from stock” there. Nothing on this page uses up a box.' },
  ready: { tone: 'ok', title: 'These are the empty shoe boxes we hold.',
    why: 'They are for pairs that arrived crushed or with no box. Each card is one shoe, and each line on it is one size in one carton size.',
    steps: ['Type a name, a style code or a carton size in the “Shoe” box to make the list shorter.', 'Or type the whole style code in “SKU”, and the size in “Size”.',
      'Read the place on the line to find the box. The words “on hand” mean our records hold no place for those boxes.', 'The big number at the end of a line is how many of those boxes we hold.'],
    tip: 'To put a box on a pair, go to the No Box page and use “Use a box from stock” there. Nothing on this page uses up a box.' },
};

/**
 * Which text fits the screen. Order: a read that failed, a read in progress, the exact reason
 * nothing is listed, then what the filters did, then the ordinary state.
 *   s = { loaded, error, rows, shown, filtering }
 */
export function boxStockHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (!s.rows && !s.filtering) return 'empty';
  if (!s.shown) return 'no_match';
  return s.filtering ? 'filtered' : 'ready';
}

const P = {
  error: { sel: '[data-testid="bs-error"]', hl: 'The red message', title: 'This message says why the list was not loaded.', points: ['It is about reading the list. No box was changed.'] },
  failed: { sel: '[data-testid="bs-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again” to read the list with the same SKU and size.'] },
  loading: { sel: '[data-testid="bs-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The list appears here when it has been read.'] },
  filters: { sel: '[data-guide="bs-filters"]', hl: 'Shoe, SKU and Size', title: 'These make the list shorter.', points: ['“Shoe” looks for the letters you typed inside the name, the style code or the carton size of the boxes already listed.',
    '“SKU” asks for one style code. Type the whole code. Capital letters and dashes do not matter.', '“Size” asks for one size. Type it exactly as it is written on the box record, for example 10.5.',
    'When something is typed, “Clear” empties all three boxes.', 'The SKU and the size stay in the address of the page, so the address can be sent to someone who asked for a box.'] },
  empty: { sel: '[data-testid="bs-empty"]', hl: 'No empty boxes', title: 'We hold no empty box.', points: ['This line says how empty boxes come in.'] },
  none: { sel: '[data-testid="bs-none"]', hl: 'Nothing matches', title: 'No empty box fits what you typed.', points: ['Press “Clear filters” to empty the three boxes at the top and see every empty box again.'] },
  count: { sel: '[data-testid="bs-count"]', hl: 'The total', title: 'This is how many empty boxes are in the list.', points: ['It counts the boxes on the lines shown below, with what is typed at the top.', 'One line is one shoe, one size and one carton size.'] },
  shoe: { sel: '.boxstock-shoe', hl: 'One shoe', title: 'One card is the boxes for one shoe.', points: ['The top of the card is the name and the style code of the shoe.', 'Each line starts with the size, then the carton size. The words “no dimensions” mean no carton size was recorded.',
    'After the pin comes each place our records hold for those boxes. The words “on hand” mean our records hold no place for them.', 'The big number is how many of those boxes we hold, whether a place is recorded for each of them or not.'] },
};

export function boxStockTour(key) {
  const k = BOX_STOCK_HELP[key] ? key : 'ready';
  if (k === 'loading') return [P.loading, P.filters];
  if (k === 'load_error') return [P.error, P.failed, P.filters];
  if (k === 'empty') return [P.empty, P.filters];
  if (k === 'no_match') return [P.none, P.filters];
  return [P.filters, P.count, P.shoe];
}
