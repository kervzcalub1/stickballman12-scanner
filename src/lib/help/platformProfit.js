// The "?" guide on the PH Platform Profit page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `platformProfitHelpKey(state)` turns what the screen shows into ONE key,
//   `PLATFORM_PROFIT_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `platformProfitTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/payout-calculator.md
// ("Platform Profit").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only READS:
// our stock and its cost from our records, the market from Alias and StockX. It changes no
// pair, no price and no listing. No fee or price is written here as a fact: the page prints
// the fees it uses in its first paragraph. One reader: the PH team (a superadmin in the PH
// workspace sees the same buttons).

export const PLATFORM_PROFIT_HELP = {
  load_error: { tone: 'stop', title: 'The stock list was not loaded.',
    why: 'The red message says why. Nothing can be priced until the list of pairs on hand is read.',
    steps: ['Press “↻ Try again”.', 'If it fails again, wait a moment and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is reading the pairs on hand.',
    why: 'The stock and its cost come from our own records. No market price is asked yet.',
    steps: ['Wait until the numbers appear.'] },
  error: { tone: 'stop', title: 'The last pricing request failed.',
    why: 'The red message says why. The styles of that request were not priced, and the styles priced before keep their tables.',
    steps: ['If the message asks you to give the last batch a moment, wait a minute.', 'Press the button that starts with “Price next”, or “Price” on one style, again.'] },
  empty: { tone: 'ok', title: 'No pair on hand is in this report right now.',
    why: 'The report lists pairs that are waiting for a shelf, in stock or returned, including pairs on the waitlist. Pairs bought in-store, old stock that was counted in, and pre-sell pairs are left out.',
    steps: ['Come back when new pairs have been received.'] },
  nothing_matches: { tone: 'ok', title: 'No style fits the search and the filter together.',
    why: 'The page shows the line “Nothing matches.” Styles are on hand, but none fits the words typed and the filter chosen.',
    steps: ['Clear the search box.', 'Press “All”.', 'Remember that “Best on Alias”, “Best on StockX” and “Losing money” show only styles that were priced in this visit.'] },
  retry: { tone: 'warn', title: 'A platform did not answer for some styles.',
    why: 'Those styles have a “Price again” button. Until it is pressed, some or all of their sizes can show “no ask” on the side that did not answer, and that is not a real answer from the market.',
    steps: ['Wait a minute.', 'Press “Price again” on each of those styles.', 'Do not choose a platform for those sizes until both sides have answered.'] },
  capped: { tone: 'warn', title: 'The stock list may be cut.',
    why: 'The line above the list says how many shoe-and-size lines the page shows at most. The page received exactly that many, so styles late in style-code order may be missing, and the totals count only the lines shown.',
    steps: ['Do not read the totals at the top as the whole warehouse.', 'Tell an admin that the Platform Profit list reached its limit.'] },
  start: { tone: 'ok', title: 'The stock is loaded. No style is priced yet.',
    why: 'Market prices are asked only when you press a button, a few styles at a time, because each size is a request to StockX and to Alias.',
    steps: ['Press the button that starts with “Price next” to price the first unpriced styles in the list. The button says how many.',
      'Press “Price” on one style to price only that style.', 'Type in the search box, or press a filter, to choose which styles come first.'],
    tip: 'The styles with the most pairs are at the top of the list.' },
  losing: { tone: 'warn', title: 'Some priced sizes lose money even on their better platform.',
    why: 'For those sizes the cost on our records is higher than what the better platform pays after its fee. Their better platform has an outline and no green.',
    steps: ['Press “Losing money” to see only the styles that have such a size.', 'Check the cost of those sizes on the Costs page first: a wrong cost on our records gives a wrong profit.', 'Decide with a lead what to do with those sizes. Nothing on this page changes a price or a listing.'] },
  ready: { tone: 'ok', title: 'Each priced style shows, size by size, where a pair earns more.',
    why: 'For every size on hand the page compares what Alias and StockX pay after their fee with what the pairs cost us. The first paragraph of the page names the fees it uses.',
    steps: ['Read “Sell on” at the end of a size’s line: it names the platform that pays more, and the amount after the “+” is how much more.',
      'Press the button that starts with “Price next” to price more styles. When it says “All shown styles priced”, change the search or the filter.',
      'Press “Best on Alias” or “Best on StockX” to see the styles with a size that is better there.',
      'Press “CSV” to save every style priced in this visit as a file.',
      'List or reprice the pairs on the other pages. Nothing on this page changes a pair, a price or a listing.'],
    tip: 'The table is emptied by a refresh. The server keeps the prices it read, and the New Inventory page uses them for its platform chip.' },
};

/**
 * Which text fits the screen. Order: the list itself (not read / being read), a failed
 * pricing request, the exact reason nothing is listed, things to do now, the ordinary states.
 *   s = { loaded, loadError, error, styles, shown, retry, capped, priced, loss }
 */
export function platformProfitHelpKey(s = {}) {
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (!s.styles) return 'empty';
  if (!s.shown) return 'nothing_matches';
  if (s.retry) return 'retry';
  if (s.capped) return 'capped';
  if (!s.priced) return 'start';
  if (s.loss) return 'losing';
  return 'ready';
}

const P = {
  loadFailed: { sel: '[data-testid="pp-load-failed"]', hl: 'The red message', title: 'The stock list was not read.', points: ['The message says why.', '“↻ Try again” reads the list once more.'] },
  loading: { sel: '[data-testid="pp-loading"]', hl: 'Loading stock…', title: 'The page is reading our own records.', points: ['The list appears here when it is read.'] },
  error: { sel: '[data-testid="pp-error"]', hl: 'The red message', title: 'This message is about the last pricing request.', points: ['It says why the styles were not priced.', 'It goes away when the next pricing request starts.'] },
  notice: { sel: '[data-testid="pp-notice"]', hl: 'The yellow message', title: 'This message is about the last pricing request.', points: ['It says which platform did not answer, and for how many styles.'] },
  again: { sel: '[data-testid="pp-again"]', hl: 'Price again', title: 'This button asks both platforms again for this style.', points: ['It is shown on a style when Alias or StockX did not answer for it.', 'It goes away when both have answered.'] },
  capped: { sel: '[data-testid="pp-capped"]', hl: 'The limit of the list', title: 'This line says the list may be cut.', points: ['The page shows at most the number of lines written here.', 'Styles late in style-code order may be missing.'] },
  empty: { sel: '[data-testid="pp-empty"]', hl: 'The empty list', title: 'This line says why no style is shown.', points: ['“Nothing matches.” means the search and the filter leave nothing.', 'The other line means no pair on hand is in the report.'] },
  stats: { sel: '.pp-stats', hl: 'The numbers', title: 'These numbers are for all the stock in the report.', points: ['“On hand” counts the pairs and the styles.', '“No cost yet” counts the pairs with no cost on our records. For them the page can show what a platform pays, and no profit.', '“Priced” says how many styles were priced in this visit.',
    'When “Best per size” is shown, it is the profit if every pair went to its better platform, next to the profit if all went to Alias or all to StockX. It counts only pairs that have a cost and a price on both platforms.'] },
  controls: { sel: '.pp-controls', hl: 'Search, price, CSV', title: 'These choose and price the styles.', points: ['The search box looks in the style code and the name.', 'The button that starts with “Price next” prices the first unpriced styles that are shown. Its label says how many.', 'While it says “Pricing…”, wait.', '“CSV” saves every style priced in this visit, also those the filter hides. It is off until one style is priced.'] },
  filters: { sel: '.pc-batch-filters', hl: 'The filters', title: 'These choose which styles are shown.', points: ['“All” shows every style.', '“Best on Alias” and “Best on StockX” show the priced styles with a size that pays more there.', '“Losing money” shows the priced styles with a size that loses money on its better platform.', '“Not priced yet” shows the styles with no prices in this visit.', '“Missing cost” shows the styles with a pair that has no cost.'] },
  style: { sel: '.pp-style', hl: 'One style', title: 'One box is one style on hand.', points: ['The first line is the name. Under it are the style code, the number of pairs, and the suppliers when our records name them.', 'A note after them says how many of its pairs have no cost.', 'Before it is priced, the box lists each size, its number of pairs and its cost. “Price” asks Alias and StockX for this style only.'] },
  table: { sel: '.pc-bysize-table', hl: 'The sizes of a priced style', title: 'One line is one size on hand.', points: ['The number after “×” is how many pairs of the size we hold.', 'Under “Alias” and “StockX” the first figure is the market price used, and the second is the profit and the return on the cost.', 'When the size has no cost, the second figure starts with “pays” and is what the platform pays after its fee.', '“no ask” means the platform gave no price for the size.', 'A “≈” next to a StockX price means StockX matched a different listing for this style.', '“Sell on” names the platform that pays more. “Either” means they pay the same.', 'When only one platform gave a price, it is named with no amount after it.'] },
  cut: { sel: '[data-testid="pp-cut"]', hl: 'The first 200', title: 'The page draws 200 styles at most.', points: ['The line says how many styles fit the search and the filter.', 'Search or filter to see the others.'] },
};

const TOURS = {
  load_error: ['loadFailed'],
  loading: ['loading'],
  error: ['error', 'controls', 'style'],
  empty: ['empty', 'stats'],
  nothing_matches: ['empty', 'controls', 'filters'],
  retry: ['again', 'notice', 'table', 'controls'],
  capped: ['capped', 'stats', 'controls', 'filters', 'style', 'table'],
  start: ['controls', 'style', 'filters', 'stats', 'cut'],
  losing: ['filters', 'table', 'stats', 'controls', 'style', 'cut'],
  ready: ['table', 'style', 'controls', 'filters', 'stats', 'cut'],
};

export function platformProfitTour(key) {
  return (TOURS[PLATFORM_PROFIT_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
