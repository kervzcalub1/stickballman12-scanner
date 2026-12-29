// The "?" guide on the Costs page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx. The page has four tabs and three guides, one per component
// that can be on screen alone:
//   COSTS_HELP        the two lists ("No cost on file", "$0 — check these") and the search   (ItemCosts.jsx)
//   COST_LOOKUP_HELP  the "Cost lookup" tab                                                   (CostLookup.jsx)
//   COST_EMAILS_HELP  the "From emails" tab                                                   (CostsFromEmails.jsx)
// Each has its `…HelpKey(state)` (what the screen shows → ONE key) and its `…Tour(key)` (a step
// whose part is not on the screen is skipped, so the admin-only "Fill costs from POs" box is
// never explained to someone who does not have it).
// Pure: no React, no server. Keep it in step with docs/context/costs.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). A cost saved here
// changes the pair's cost and adds a note to its history. Its status, its location and its
// sticker do not change.

export const COSTS_HELP = {
  upload: { tone: 'warn', title: 'A filled file is read and waiting. Nothing is saved yet.',
    why: 'The box under the filters says what the file would fill: how many pairs, on how many SKUs. The count was made for the supplier, the dates and the tab that are shown now.',
    steps: ['Read the first line of the box. It says how many pairs will get a cost.',
      'Read the lines under the list. They name the rows that match no waiting pair, and the rows that were left out and why.',
      'Press the button that starts with “Fill” to save the costs. Only pairs that still have no cost are filled, and each pair’s history gets a note that says “CSV upload”.',
      'Press “Cancel” to drop the file. Nothing is saved.',
      'When no pair can be filled, the button that starts with “Fill” cannot be pressed.'],
    tip: 'Changing the supplier, the dates or the tab drops the file too, because its count was made for the filters shown. On the tab that starts with “$0 — check these”, the pairs recorded at $0 are the ones that are filled.' },
  typed: { tone: 'warn', title: 'Costs are typed but not saved yet.',
    why: 'A typed amount is only on this screen until you save it. The line above the cards says how many sizes are changed.',
    steps: ['Check the amounts you typed. One amount covers every pair of that size in that shipment.',
      'Press “Save” on a card to save that card, or press the button that starts with “Save all” to save every changed size on the screen.',
      'After the save, each pair’s history says the amount that was set, or “Cost cleared” when you emptied the box, and the card stays on the screen so you can check it.',
      'Press “Undo changes” to put every box back to what is saved. Nothing is saved by that.',
      'If a red message appears, read it. It says which amount was refused, and the sizes saved before it stay saved.'],
    tip: 'The page asks before it throws typed costs away when you search, or change the tab, the supplier or the dates. The Home button does not ask, so save first. While costs are typed, the list does not refresh by itself.' },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The page asked the server for the pairs and got no answer. The red message says why. This does not mean that no pair is waiting.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check your connection and wait a minute before you press again.'] },
  search_error: { tone: 'stop', title: 'The search was not done.',
    why: 'The page asked the server for that shoe and got no answer. The red message says why. This does not mean that the shoe is not on our records.',
    steps: ['Press “↻ Try again” to search for the same code again.', 'If it fails again, check your connection and wait a minute before you press again.'] },
  loading: { tone: 'ok', title: 'The page is reading the pairs.',
    why: 'A long period can hold thousands of pairs, so the read can take a moment.',
    steps: ['Wait until the cards appear.'] },
  error: { tone: 'stop', title: 'Something was not done. Read the red message.',
    why: 'The red message is about the last thing you pressed: a save, a file you uploaded, or the export. It says what was refused.',
    steps: ['If it is about an amount, fix that amount and press “Save” again. A cost cannot be negative.',
      'If it is about a file, use the file from the button that starts with “Export CSV”, fill in the “Cost per pair” column, save it as CSV, and upload it again.',
      'If it says “Rate limit exceeded.”, wait a minute and press again.'] },
  search: { tone: 'ok', title: 'These are all the pairs of the shoe you searched for.',
    why: 'A search shows every pair of that shoe, with a cost or without, one card for each shipment. Use it to fix a cost that is already saved but wrong.',
    steps: ['Type the right amount in a size’s box. One amount covers every pair of that size in that shipment.',
      'To give every shipment the same cost, type it in the box at the top and press “Fill all”. Tick “Only sizes with no cost yet” first to leave the saved costs alone.',
      'Check the boxes, then press the button that starts with “Save all”, or “Save” on one card. Filling the boxes saves nothing by itself.',
      'To take a cost off, empty its box and save. The pair then has no cost on our records, which is not the same as $0.',
      'Press “← Back to the backlog” to go back to the list of pairs with no cost.'],
    tip: 'Scanning one pair’s 1ID sticker shows every pair of that shoe, not only that pair. Pairs marked missing and pairs held for an inbound issue are not listed.' },
  search_none: { tone: 'warn', title: 'No pair was found for that code.',
    why: 'The search looks for a 1ID number, a barcode (UPC) or a whole style code (SKU). A part of a style code or a shoe name finds nothing here.',
    steps: ['Check the code and type the whole style code, for example DZ5485-612, then press “Find”.',
      'Press “← Back to the backlog” to go back to the list of pairs with no cost.',
      'To search by a part of the code or by the shoe’s name, open the tab “Cost lookup” after you go back.'] },
  empty_zero: { tone: 'ok', title: 'No pair in this list is recorded at $0.',
    why: 'This tab lists the pairs whose saved cost is exactly $0, for the period and the supplier shown. None fits now. Pairs with no cost at all are on the other tab.',
    steps: ['Check the period, or the From and To dates, above the list. When the period bar is shown, “‹” goes to an older period.', 'If a supplier is picked, press “Clear filters” to see every supplier.',
      'Open the tab that starts with “No cost on file” to see the pairs that still need a cost.'] },
  empty_supplier: { tone: 'ok', title: 'This supplier has no pair without a cost in this period.',
    why: 'The list shows only the supplier picked, and only pairs received in the period shown. None of them is waiting for a cost.',
    steps: ['Press “Clear filters” to see every supplier.', 'Check the period above the list, or the From and To dates.'] },
  empty: { tone: 'ok', title: 'Every pair in this period has a cost.',
    why: 'No pair received in the period shown is waiting for a cost. The period is in EST. Old stock that was counted in, and empty shoe boxes, are never listed here.',
    steps: ['Check the period, or the From and To dates, above the list. When the period bar is shown, “‹” goes to an older period and “Month” shows the whole month.',
      'To fix a cost that is saved but wrong, scan or type the shoe in the search box and press “Find”.',
      'Open the tab that starts with “$0 — check these” to check the pairs recorded as free.'] },
  capped: { tone: 'warn', title: 'This period holds more pairs than the page shows.',
    why: 'The page shows the newest 5,000 pairs. The note above the cards says how many pairs the period really holds.',
    steps: ['Pick a supplier, or set From and To dates, to see the rest.',
      'Press the button that starts with “Export CSV” to get a file of up to 50,000 pairs that match the filters.',
      'The cards that are shown work as usual: type the amount and press “Save”.'] },
  zero: { tone: 'warn', title: 'These pairs are recorded as costing $0. Check them.',
    why: 'A cost of $0 says the pair was free. Most of these were saved as $0 when the cost box was left empty at receiving, and a few may really be free.',
    steps: ['Type the real amount in the size’s box and press “Save” on the card.',
      'Leave a pair that really was free as it is.',
      'If nobody knows the cost, empty the box and press “Save”. The pair then has no cost on our records and is listed on the tab that starts with “No cost on file”.'],
    tip: 'One amount covers every pair of that size in that shipment. The card stays on the screen after you save, so you can check it.' },
  ready: { tone: 'ok', title: 'Each card is one shoe in one shipment that has pairs with no cost.',
    why: 'A pair’s cost is taken at receiving. When the supplier left it off, the pair waits here until someone types it. The list shows pairs received in the period shown, in EST.',
    steps: ['Find the shoe’s card. The small line on it says the shipment, the supplier and the day it was received.',
      'Type what one pair cost in the box of each size. One amount covers every pair of that size in that shipment.',
      'When every size cost the same, type it in the “All sizes” box and press the button that starts with “Fill”. A card with one size does not have that box.',
      'Press “Save” on the card. The cost is saved on those pairs and each pair’s history gets a note with the amount.',
      'Leave a box empty when the cost is not known. Empty means “not known”, which is not the same as $0.'],
    tip: 'To fix a cost that is already saved, scan or type the shoe in the search box. For many shoes at once, press the button that starts with “Export CSV”, fill in the “Cost per pair” column, and bring the file back with “⬆ Upload filled CSV”.' },
};

/**
 * Which text fits the screen. Order: what the person is doing (a file waiting, typed costs),
 * then a read that failed, then a refused action, then why nothing is listed, then the lists.
 *   s = { loaded, failed: ''|'list'|'search', error, upload, typed, searching, groups, zero, sup, capped }
 */
export function costsHelpKey(s = {}) {
  if (s.upload) return 'upload';
  if (s.typed) return 'typed';
  if (!s.loaded) return s.failed === 'search' ? 'search_error' : s.failed ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.searching) return s.groups ? 'search' : 'search_none';
  if (!s.groups) return s.zero ? 'empty_zero' : s.sup ? 'empty_supplier' : 'empty';
  if (s.capped) return 'capped';
  return s.zero ? 'zero' : 'ready';
}

const TABS = { sel: '.cost-tabs', hl: 'The four tabs', title: 'The Costs page has four tabs.',
  points: ['The tab that starts with “No cost on file” lists the pairs that still need a cost.', 'The tab that starts with “$0 — check these” lists the pairs recorded as free.',
    '“Cost lookup” shows what a shoe cost each time we bought it. Nothing is changed there.', '“From emails” reads the price paid from the stores’ own emails.'] };

const P = {
  error: { sel: '[data-testid="cost-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['It is about the last thing you pressed.', 'When it is about a save, it says how many sizes were saved before it. The rest are unchanged.'] },
  failed: { sel: '[data-testid="cost-load-failed"]', hl: 'Try again', title: 'The pairs were not read.', points: ['Press “↻ Try again” to ask the server again.'] },
  notice: { sel: '[data-testid="cost-notice"]', hl: 'The green message', title: 'This message says what was done.', points: ['After a save it says how many sizes and pairs were saved.', 'After a search that found nothing it says so.'] },
  search: { sel: '.cost-search', hl: 'The search box', title: 'This box finds one shoe, with a cost or without.', points: ['Scan a 1ID sticker, or type a barcode (UPC) or a whole style code (SKU), and press “Find”.', 'The page then shows every pair of that shoe, so you can fix a cost that is already saved.', 'After a search, “← Back to the backlog” goes back to the list.'] },
  tabs: TABS,
  zeronote: { sel: '[data-guide="cost-zero-note"]', hl: 'The note', title: 'This note says why these pairs are listed.', points: ['A pair recorded at $0 is not counted in the list of pairs with no cost.', 'Type the real amount, or leave the pairs that really were free.'] },
  dates: { sel: '.cal-bar', hl: 'The period', title: 'This bar picks the period.', points: ['“Day”, “Week” and “Month” set how long the period is. “‹” and “›” move it, and “Today” comes back.', 'The list shows pairs received in that period, in EST.', 'The number on the right is how many pairs the list holds.'] },
  range: { sel: '.cost-range-on', hl: 'The dates typed', title: 'The From and To dates are in use.', points: ['The list shows pairs received between these dates, in EST.', 'An empty To date means until today.', 'Press “Clear filters” to go back to the period bar.'] },
  filters: { sel: '.cost-filters', hl: 'Supplier, dates and files', title: 'These make the list shorter, and take it away as a file.', points: ['“Supplier” shows one supplier’s pairs. The number next to a name is its pairs in the list.', '“From” and “To” set exact dates in place of the period bar.',
    'The button that starts with “Export CSV” saves one row for each SKU and supplier, with an empty “Cost per pair” column to fill in.', '“⬆ Upload filled CSV” reads that file back. You see what it will fill before anything is saved.'] },
  upload: { sel: '.cost-upload', hl: 'The file that is waiting', title: 'This box says what the file would fill.', points: ['The first line is the number of pairs and SKUs that will get a cost.', 'The list shows up to 40 rows of the file that found pairs: the SKU, the cost, and the pairs it fills. A last line says how many more there are.', 'The lines under the list count the rows that match no waiting pair and the rows left out, with a few examples of each.', 'The button that starts with “Fill” saves the costs. “Cancel” drops the file and saves nothing.', 'A row with $0 in the file is always left out.'] },
  capped: { sel: '[data-guide="cost-capped"]', hl: 'The note', title: 'The list is cut.', points: ['The page shows the newest 5,000 pairs of this period.', 'Pick a supplier or set dates to see the rest.'] },
  backfill: { sel: '.cost-backfill', hl: 'Fill costs from POs', title: 'This box fills costs from purchase orders.', points: ['When no check is open, “Check what can be filled” shows how many pairs can take their cost from a purchase order. Checking saves nothing.', 'When a check is open and at least one pair can be filled, the button that starts with “Fill” saves those costs.', 'Pairs that already have a cost, including pairs recorded at $0, are not touched.', 'When a check is open, “Cancel” closes it without saving.'] },
  bulk: { sel: '.cost-bulk', hl: 'One cost for all', title: 'This bar fills every box on the screen.', points: ['Type one amount and press “Fill all”. Every size of every shipment shown gets that amount in its box.', 'Tick “Only sizes with no cost yet” to leave the saved costs alone.', 'Nothing is saved until you press a save button.'] },
  saveall: { sel: '[data-guide="cost-save-all"]', hl: 'Save everything', title: 'This line saves every changed size at once.', points: ['The line says how many sizes are changed and not saved.', 'The button that starts with “Save all” saves them all.', 'When costs are typed, press “Undo changes” to put every box back to what is saved.'] },
  card: { sel: '.cost-card', hl: 'One card', title: 'One card is one shoe in one shipment.', points: ['The top line is the shoe and its style code. The small line is the shipment, the supplier and the day it was received.', 'Each box is one size. The number after “×” is how many pairs of that size came in that shipment.',
    'Type what one pair cost and press “Save”. Every pair of that size in that shipment gets that cost.', '“~ mixed” next to a box means the pairs of that size do not all have the same cost saved. Saving sets them all to one amount.', 'The line at the bottom says what is left to do on the card.'] },
  empty: { sel: '[data-testid="cost-empty"]', hl: 'Nothing listed', title: 'No pair fits what is picked above.', points: ['Check the period, the supplier and the tab.'] },
};

export function costsTour(key) {
  const k = COSTS_HELP[key] ? key : 'ready';
  const order = k === 'upload' ? ['upload', 'error', 'filters', 'card']
    : k === 'typed' ? ['saveall', 'error', 'card', 'bulk', 'search']
    : k === 'load_error' || k === 'search_error' ? ['error', 'failed', 'search', 'tabs', 'dates', 'range', 'filters']
    : k === 'error' ? ['error', 'filters', 'saveall', 'card', 'search']
    : k === 'search' ? ['search', 'notice', 'bulk', 'saveall', 'card']
    : k === 'search_none' ? ['search', 'notice', 'empty']
    : k === 'capped' ? ['capped', 'filters', 'dates', 'range', 'card', 'search', 'tabs', 'backfill']
    : k === 'zero' ? ['zeronote', 'notice', 'card', 'tabs', 'dates', 'range', 'filters', 'search']
    : k === 'empty' || k === 'empty_zero' || k === 'empty_supplier' ? ['empty', 'notice', 'dates', 'range', 'filters', 'tabs', 'zeronote', 'search', 'backfill']
    : ['search', 'tabs', 'dates', 'range', 'filters', 'backfill', 'notice', 'card'];
  return order.map((p) => P[p]);
}

/* ------------------------------- Cost lookup ------------------------------- */

export const COST_LOOKUP_HELP = {
  loading: { tone: 'ok', title: 'The page is reading the purchases.',
    why: 'It reads the purchase orders, the online orders and the costs saved on our pairs.',
    steps: ['Wait until the lines appear.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The page asked the server for the purchases and got no answer. The red message says why. This does not mean that nothing was bought.',
    steps: ['Press “↻ Try again”.', 'If it says “Rate limit exceeded.”, wait a minute before you press again.'] },
  none_search: { tone: 'warn', title: 'Nothing we bought matches the search.',
    why: 'No purchase order line, online order line or costed pair has that style code or that name.',
    steps: ['Check the spelling. A part of the style code or of the shoe’s name is enough.', 'Press “Clear” to see the newest purchases again.'] },
  none: { tone: 'ok', title: 'No purchase is on our records yet.',
    why: 'The list is empty because no purchase order line, no online order line and no costed pair was found.',
    steps: ['Type a style code or a shoe name in the search box and press “Find”.'] },
  none_source: { tone: 'ok', title: 'No line comes from the source picked.',
    why: 'Lines were found, but none of them is from the source picked in the row of tabs under the search box.',
    steps: ['Press the tab that starts with “All” to see every line.'] },
  cut: { tone: 'warn', title: 'More lines match than the page shows.',
    why: 'The search matched more lines than one read takes, so the list and the “Cost by size” table are not complete.',
    steps: ['Type more of the style code and press “Find”.', 'Do not use the numbers as the whole history while the line above the table says “more matches than shown”.'] },
  search: { tone: 'ok', title: 'This is every time we bought the shoe you searched for.',
    why: 'Each line is one purchase: a line of a supplier’s purchase order, a line of an online order, or the cost saved on our own pairs. “Actual cost ea” is what one pair cost us.',
    steps: ['Read the “Cost by size” table first. It gives the latest cost, the lowest and highest, and the average for each size.',
      'Press a cost in the big table to see how it was worked out.', 'Press a column’s name to sort by it. Press it again to turn the order round.',
      'Use the row of tabs under the search box to see only one source.', 'Press “CSV” to save the lines that are shown.'],
    tip: 'Nothing on this tab changes a pair’s cost. A line that says “no cost” means the cost cannot be known yet, and the small text next to it says why. It does not mean $0.' },
  ready: { tone: 'ok', title: 'These are the newest purchases. Search a shoe to see its whole history.',
    why: 'With nothing searched, the page shows only the newest purchase lines from purchase orders, online orders and our own costed pairs.',
    steps: ['Type a style code or a shoe name in the search box and press “Find”.', 'Press a cost in the table to see how it was worked out.',
      'Open “How “Actual cost ea” is worked out” to read the rule for each source.', 'Press “CSV” to save the lines that are shown.'],
    tip: 'Nothing on this tab changes a pair’s cost. To type or fix a cost, open the tab that starts with “No cost on file”.' },
};

/** s = { loaded, failed, all, shown, searched, cut } */
export function costLookupHelpKey(s = {}) {
  if (!s.loaded) return 'loading';
  if (s.failed) return 'load_error';
  if (!s.all) return s.searched ? 'none_search' : 'none';
  if (!s.shown) return 'none_source';
  if (s.cut) return 'cut';
  return s.searched ? 'search' : 'ready';
}

const L = {
  error: { sel: '[data-testid="cl-error"]', hl: 'The red message', title: 'This message says why the list was not loaded.', points: ['Read it, then press “↻ Try again” under it.'] },
  failed: { sel: '[data-testid="cl-load-failed"]', hl: 'Try again', title: 'The purchases were not read.', points: ['Press “↻ Try again” to ask the server again.'] },
  search: { sel: '.cl .cost-search', hl: 'The search box', title: 'This box searches every purchase.', points: ['Type a style code or a shoe name and press “Find”. A part of it is enough.', 'After a search, “Clear” shows the newest purchases again.'] },
  how: { sel: '.cl-how', hl: 'How the cost is worked out', title: 'This line opens the rule for each source.', points: ['Press it to read how a purchase order line, an online order line and our own pairs get their “Actual cost ea”.'] },
  bar: { sel: '.cl-bar', hl: 'The sources and the file', title: 'These tabs pick where the shoe was bought.', points: ['The tab that starts with “All” shows every line. The others show only supplier purchase orders, only online orders, or only our own costed pairs.', 'The number on a tab is how many lines it holds.', '“CSV” saves the lines that are shown.'] },
  empty: { sel: '[data-testid="cl-empty"]', hl: 'Nothing listed', title: 'No line fits the search and the source picked.', points: ['Check the search box and the row of tabs above.'] },
  count: { sel: '.cl-count', hl: 'The count', title: 'This line says what the table holds.', points: ['It gives the number of lines and pairs, and how many lines have no cost.', 'When it says “more matches than shown”, the list is not complete.'] },
  summary: { sel: '.cl-summary', hl: 'Cost by size', title: 'This table sums the lines up for each size.', points: ['“Latest cost” is the newest purchase that has a cost, with its day and its source.', '“Lowest – highest” and “Average ea” count only the pairs that have a cost.', '“Pairs bought” counts every pair, and says how many have no cost.'] },
  sheet: { sel: '.cl-scroll', hl: 'The purchases', title: 'One line is one purchase of one size.', points: ['“Price paid ea” is the price on the order, when there is one. “Actual cost ea” is what one pair cost us.', 'Press a cost to see how it was worked out.', 'Press a column’s name to sort by it.'] },
  tabs: TABS,
};

export function costLookupTour(key) {
  const k = COST_LOOKUP_HELP[key] ? key : 'ready';
  const order = k === 'load_error' ? ['error', 'failed', 'search', 'tabs']
    : k === 'none_source' ? ['bar', 'empty', 'search', 'tabs']
    : k === 'none_search' || k === 'none' ? ['search', 'empty', 'bar', 'tabs']
    : k === 'cut' ? ['count', 'search', 'summary', 'sheet', 'bar', 'tabs']
    : ['search', 'how', 'bar', 'count', 'summary', 'sheet', 'tabs'];
  return order.map((p) => L[p]);
}

/* ------------------------------- From emails ------------------------------- */

export const COST_EMAILS_HELP = {
  loading: { tone: 'ok', title: 'The page is reading the last run.',
    why: 'It asks the server whether a run exists and how far it is.',
    steps: ['Wait until the page appears.'] },
  load_error: { tone: 'stop', title: 'The page was not loaded.',
    why: 'The page asked the server for the last run and got no answer. The red message says why.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check your connection and wait a minute before you press again.'] },
  confirming: { tone: 'warn', title: 'The page is asking before it saves the costs.',
    why: 'Saving writes the price paid on the pairs of this run. Only pairs that still have no cost are filled, so a cost typed by hand is never replaced.',
    steps: ['Read the question. It says how many pairs get a cost and, when there are any, how many prices are marked “check”.',
      'To look at the marked prices first, press “Cancel”. They are listed first in the table below.',
      'Press the button that starts with “Yes, save” to save. Each pair’s history gets a note with the store, the order and the price.'],
    tip: 'A run can be saved only once.' },
  error: { tone: 'stop', title: 'Something was not done. Read the red message.',
    why: 'The red message is about the last thing you pressed, or about a read of the page that failed.',
    steps: ['If it says a run is already reading the emails, wait for that run to finish, or press “Stop” on it.',
      'If it is about the SKU or the order number, fix what you typed and press “Read the emails” again.',
      'If the line “The pairs were not loaded.” is shown under the run, press “↻ Try again” next to it.',
      'If it says the mailbox search is not set up, tell an admin. A run cannot start on this server.'] },
  running: { tone: 'ok', title: 'The server is reading the emails.',
    why: 'A run searches the mailbox one parcel at a time, so it takes a while. The bar shows how far it is. Nothing is saved on any pair while it reads.',
    steps: ['Wait. You can leave this page and come back, and the run goes on.',
      'Press “Stop” to end the run. Nothing was saved, and what it already read is remembered for the next run.'] },
  stalled: { tone: 'stop', title: 'The run stopped part-way.',
    why: 'The run has not moved for a few minutes, usually because the server restarted. Nothing was saved on any pair.',
    steps: ['Press “Continue” to carry on from where it stopped.', 'Press “Stop” to end the run instead.'] },
  stale: { tone: 'stop', title: 'Do not use the prices of this run.',
    why: 'This run was read before a fix to how some stores’ prices are read, so some of its prices are wrong. The page does not let you save it.',
    steps: ['Press the button that starts with “Read” and ends with “again” in the red box. It reads the same pairs again.',
      'If that button is grey, the mailbox search is not set up on this server. Tell an admin.'] },
  done_check: { tone: 'warn', title: 'The run is finished, and some prices need a look before you save.',
    why: 'A price is marked “check” when the email showed no order total, or when it is far above the other pairs of the same shoe. Nothing is saved yet.',
    steps: ['Look at the prices marked “check”. They are listed first, and the small text says why each one is marked.',
      'Open the tab that starts with “Not priced” to see the pairs with no price, and the reason for each.',
      'Press the button that starts with “Apply” when the prices look right. The page asks once more before it saves.',
      'Press “Download the whole preview (CSV)” to check the list in a spreadsheet.'],
    tip: 'Saving fills every priced pair of the run, the marked ones too. If a marked price is wrong, save, then fix that pair’s cost with the search box on the tab that starts with “No cost on file”.' },
  done: { tone: 'warn', title: 'The run is finished. Its prices are not saved yet.',
    why: 'The page shows the price it read for each pair. Nothing is written on a pair until you apply the run.',
    steps: ['Read the numbers: how many pairs were priced, and from which stores.',
      'Open the tab that starts with “Not priced” to see the pairs with no price, and the reason for each.',
      'Press the button that starts with “Apply”. The page asks once more, then saves the price as the cost of each priced pair that still has no cost.',
      'Press “Download the whole preview (CSV)” to check the list in a spreadsheet.'] },
  rows_failed: { tone: 'stop', title: 'The pairs of this run were not loaded.',
    why: 'The run is finished, but the page could not read its list of pairs. The costs cannot be saved until the list is on the screen.',
    steps: ['Press “↻ Try again” next to the line “The pairs were not loaded.” under the run.', 'If it fails again, check your connection and wait a minute before you press again.'] },
  done_none: { tone: 'ok', title: 'The run is finished, and it priced no pair.',
    why: 'No email gave a price for the pairs of this run. The list under the numbers says why, with a count for each reason.',
    steps: ['Read the reasons under the numbers.', 'Try another supplier or other dates, or give the order number when you know it, and press “Read the emails”.',
      'Type the cost by hand on the tab that starts with “No cost on file” when the emails do not have it.'] },
  not_set_up: { tone: 'stop', title: 'A run cannot start on this server.',
    why: 'The red line near the top says what is missing: the mailbox search is not set up here, or the server has not been set up for this tab.',
    steps: ['Tell an admin what the red line says.', 'Until then, type the costs by hand on the tab that starts with “No cost on file”.'] },
  failed: { tone: 'stop', title: 'The last run failed.',
    why: 'The red line under the run says why. Nothing was saved on any pair.',
    steps: ['Press “Read the emails” to start again. What the run already read is remembered.', 'When “Read the emails” is grey, no pair without a cost matches what is picked under “What to read”.'] },
  stopped: { tone: 'ok', title: 'The last run was stopped.',
    why: 'Someone pressed “Stop” before the run finished. Nothing was saved on any pair.',
    steps: ['Press “Read the emails” to start again. What the run already read is remembered.', 'When “Read the emails” is grey, no pair without a cost matches what is picked under “What to read”.'] },
  applied: { tone: 'ok', title: 'The costs of the last run are saved.',
    why: 'The line of numbers says how many costs were saved, when, and by whom. A run is saved only once.',
    steps: ['To read more pairs, pick a supplier and the dates under “What to read”, and press “Read the emails”.',
      'Open the tab that starts with “Not priced” to see the pairs this run could not price.', 'When “Read the emails” is grey, no pair without a cost matches what is picked under “What to read”.'] },
  no_pairs: { tone: 'ok', title: 'No pair without a cost matches what is picked.',
    why: 'A run reads only pairs that have no cost, for the supplier, the dates and the SKU picked. None fits, so “Read the emails” is grey.',
    steps: ['If a supplier or a date is picked, press “Clear” next to the dates, or pick another supplier.', 'Empty the “Only this SKU (optional)” box if you typed one.'] },
  ready: { tone: 'ok', title: 'Pick what to read, then start a run.',
    why: 'A run finds the price paid for each pair in the stores’ own emails, by the parcel’s tracking number. It only reads. Nothing is saved until you apply it.',
    steps: ['Pick a supplier and the dates the pairs were received. The dates are in EST, and empty dates mean any date.',
      'Read the line next to the button. It says how many pairs and parcels the run will read, and about how long it takes.',
      'Press “Read the emails”. The run goes on when you leave the page.',
      'When it is finished, check the prices and press the button that starts with “Apply”.'],
    tip: 'Parcels that are on a purchase order are left out. Only one run can read at a time.' },
};

/**
 * s = { loaded, error, configured, confirming, status, stalled, stale, priced, flags, noPairs, rowsFailed }
 * The open question first, then a refused action, then the run's own state.
 */
export function costEmailsHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.confirming) return 'confirming';
  // A finished run whose pairs did not load: Apply is disabled, so never the "apply it" texts.
  // Only a run that is NOT saved yet: on an applied run the costs are already saved, and the
  // text below ("nothing was saved") would be false.
  if (s.rowsFailed && s.status === 'done') return 'rows_failed';
  if (s.error) return 'error';
  if (s.status === 'running') return s.stalled ? 'stalled' : 'running';
  if (s.stale) return 'stale';
  if (s.status === 'done') return !s.priced ? 'done_none' : s.flags ? 'done_check' : 'done';
  if (!s.configured) return 'not_set_up';
  if (s.status === 'failed') return 'failed';
  if (s.status === 'stopped') return 'stopped';
  if (s.status === 'applied') return 'applied';
  return s.noPairs ? 'no_pairs' : 'ready';
}

const E = {
  error: { sel: '[data-testid="cfe-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['It is about the last thing you pressed, or about a read of the page that failed.'] },
  failed: { sel: '[data-testid="cfe-load-failed"]', hl: 'Try again', title: 'The page was not read.', points: ['Press “↻ Try again” to ask the server again.'] },
  rowsFailed: { sel: '[data-testid="cfe-rows-failed"]', hl: 'Try again', title: 'The list of pairs was not read.', points: ['Press “↻ Try again” to ask the server for the pairs of this run again.', 'Nothing was saved, and the run itself is not lost.'] },
  filters: { sel: '.cfe-filters', hl: 'What to read', title: 'These pick the pairs a run reads.', points: ['“Supplier” picks one supplier. The number next to a name is its pairs with no cost in these dates.', 'The two dates are the days the pairs were received, in EST. Empty dates mean any date.', 'These are this tab’s own filters. They are not the ones on the other tabs.'] },
  narrow: { sel: '.cfe-narrow', hl: 'SKU and order number', title: 'These two boxes are optional.', points: ['“Only this SKU (optional)” reads one shoe only. Type at least 5 letters or digits.', 'Give the order number when you know which order the pairs came from.'] },
  start: { sel: '[data-guide="cfe-start"]', hl: 'The run to start', title: 'This box says what a run will read, and starts it.', points: ['The line counts the pairs with no cost and the parcels to look up.', '“Read the emails” starts the run on the server. It is grey while a run is reading, and when no pair matches.'] },
  run: { sel: '.cfe-run', hl: 'The run', title: 'This is the last run.', points: ['The top line says what it read, when it started, and who started it.', 'While it reads, the bar shows how far it is, and “Stop” ends it.', 'When it is finished, the numbers say how many pairs were priced.'] },
  confirm: { sel: '.cfe-confirm', hl: 'The question', title: 'The page asks before it saves.', points: ['The button that starts with “Yes, save” saves the costs.', '“Cancel” goes back and saves nothing.'] },
  stats: { sel: '.cfe-stats', hl: 'The numbers', title: 'These numbers sum the run up.', points: ['They give the pairs priced out of the pairs read, and the parcels read.', 'After the costs are saved, they also say how many were saved, when, and by whom.'] },
  seg: { sel: '.cfe-seg', hl: 'Priced and Not priced', title: 'These two tabs split the pairs of the run.', points: ['The tab that starts with “Priced” lists the pairs with a price. Prices marked “check” come first.', 'The tab that starts with “Not priced” lists the others, with the reason.'] },
  table: { sel: '.cfe-scroll', hl: 'The pairs', title: 'One line is one pair of the run.', points: ['On the list of priced pairs, “Paid” is the price that will be saved as the pair’s cost. “Listed” is the price before the store’s discount, when it was higher.', '“From” says where the price was read.', 'The table shows the first 300 lines. The CSV file has all of them.'] },
  tabs: TABS,
};

export function costEmailsTour(key) {
  const k = COST_EMAILS_HELP[key] ? key : 'ready';
  const order = k === 'load_error' ? ['error', 'failed', 'tabs']
    : k === 'rows_failed' ? ['rowsFailed', 'error', 'stats', 'run']
    : k === 'confirming' ? ['confirm', 'seg', 'table', 'stats']
    : k === 'error' ? ['error', 'start', 'narrow', 'run', 'filters']
    : k === 'no_pairs' || k === 'ready' || k === 'not_set_up' ? ['filters', 'narrow', 'start', 'error', 'run', 'tabs']
    : k === 'done' || k === 'done_check' || k === 'done_none' || k === 'applied' ? ['stats', 'run', 'seg', 'table', 'filters', 'start', 'tabs']
    : ['run', 'error', 'start', 'filters', 'narrow', 'tabs'];
  return order.map((p) => E[p]);
}
