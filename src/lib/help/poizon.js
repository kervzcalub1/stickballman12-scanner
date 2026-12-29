// The "?" guide on the POIZON page (site-wide guide, docs/context/page-guide.md). The page has
// two sections and only one is on screen at a time, so each has its own guide:
//   Orders  `POIZON_ORDERS_HELP`, `poizonOrdersHelpKey(state)`, `poizonOrdersTour(key)`
//   Prices  `POIZON_PRICES_HELP`, `poizonPricesHelpKey(state)`, `poizonPricesTour(key)`
// Shown by src/components/PageGuide.jsx: the key function turns what the screen shows into ONE
// key, the help object holds the text { tone, title, why, steps: [..], tip? }, the tour is the
// walkthrough (a step whose part is not on the screen is skipped).
// Pure: no React, no server. Keep it in step with docs/context/poizon-orders.md and
// docs/context/poizon-reprice.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
// WHAT REACHES A LIVE ACCOUNT FROM THIS PAGE: nothing. Orders only reads (“↻ Check now” asks our
// server to read Shopify's orders) and saves a pick-list PDF. Prices only reads two files, looks
// market prices up, and builds a file a person uploads to POIZON by hand.
// No markup percent or price is written here as a fact: the reader is sent to the box on the page.

// The most orders one read returns (`listPoizonOrders(…, limit = 3000)` in api/_lib/db.js).
export const POIZON_ORDERS_CAP = 3000;
const CAP = POIZON_ORDERS_CAP.toLocaleString('en-US');

/* ------------------------------------ Orders ------------------------------------ */

export const POIZON_ORDERS_HELP = {
  load_error: { tone: 'stop', title: 'The orders were not loaded.',
    why: 'The red message at the top says why. The page knows nothing about the orders until a read works, so it shows no list.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.', 'If it keeps failing, tell a lead what the red message says.'] },
  loading: { tone: 'ok', title: 'The page is reading the orders.',
    why: 'The orders come from the copy our server keeps of Shopify’s POIZON orders.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'A red message is at the top of the page.',
    why: 'The last read of the list, or the last press of “↻ Check now”, did not work. The message says why. The list under it is the last one that was read, so it may be out of date.',
    steps: ['When the message says that someone, or the server, is reading POIZON orders right now, wait for that read to end.',
      'Otherwise press “↻ Check now” again. While the button reads “Reading Shopify…”, a read is already running.',
      'If the message keeps coming back, tell a lead what it says.'] },
  picked: { tone: 'ok', title: 'Orders are ticked for the pick list.',
    why: 'The bar above the list counts the ticked orders and their pairs. Only an order with a pair still to ship can be ticked. The ticks are kept while you search or change the filter. They are lost when you refresh the page or open the “Prices” section.',
    steps: ['Press the button that starts with “Download pick list”. It saves a PDF with one entry for each pair still to ship.',
      'Pick the pairs from that file. The download changes nothing on the orders, on Shopify or on POIZON.',
      'Press “Clear” to untick every order.'],
    tip: 'An order that is shipped or cancelled while it is ticked drops out of the count by itself the next time the list is read.' },
  not_set_up: { tone: 'warn', title: 'Shopify is not set up on this server.',
    why: 'POIZON orders are read from Shopify. The line next to “↻ Check now” says that Shopify is not set up here, so the button is switched off and no new order can be read.',
    steps: ['Tell an admin. It is a setting of the server, and nothing on this page can fix it.', 'Orders that were read before, when there are any, are still listed.'] },
  sync_failed: { tone: 'warn', title: 'The last check of Shopify failed.',
    why: 'The line next to “↻ Check now” says why, and when the last good check was if there was one. The list shows what was read before, so newer orders may be missing.',
    steps: ['Press “↻ Check now” to try again.', 'If it fails again, tell a lead what the line says.'] },
  reading: { tone: 'ok', title: 'The server is reading Shopify’s orders.',
    why: 'The button reads “Reading Shopify…”, and the line next to it counts the orders read so far. The list is the one from before this read.',
    steps: ['Wait. You can keep working in the list while it reads.',
      'If the button still reads “Reading Shopify…” after more than ten minutes, refresh the page and press “↻ Check now”.'] },
  never: { tone: 'warn', title: 'POIZON orders have not been read yet.',
    why: 'This server has not finished a read of Shopify’s orders, so there is nothing to list.',
    steps: ['Press “↻ Check now”.', 'Wait until the line next to the button says when the orders were last checked. A first read takes longer than the later ones.'] },
  empty_period: { tone: 'ok', title: 'No POIZON order is in this period.',
    why: 'No order was sold in the days picked, and no order of the last 60 days is still to ship.',
    steps: ['Pick a longer period in the box next to the search, for example “Last 60 days”.', 'Press “↻ Check now” if you expect a new order.'] },
  nothing_to_ship: { tone: 'ok', title: 'Nothing is waiting to ship.',
    why: 'The “To ship” filter is on, and no order is still to ship. An order counts as shipped once it is marked fulfilled in Shopify.',
    steps: ['Press “All” to see the shipped and the cancelled orders of the period.', 'Press “↻ Check now” if you expect a new order.'] },
  nothing_matches: { tone: 'ok', title: 'Nothing matches the search and the filter.',
    why: 'Orders were read, but none fits the words in the search box and the filter picked together.',
    steps: ['Clear the search box.', 'Press “All” to look in every order of the period.'] },
  capped: { tone: 'warn', title: `This list shows up to ${CAP} orders.`,
    why: `One read returns at most ${CAP} orders, the newest first, so older ones may be missing from the list and from the numbers on the filters.`,
    steps: ['Pick a shorter period in the box next to the search, for example “Last 7 days”.', 'Use the search box to find one order.'] },
  catching_up: { tone: 'warn', title: 'The server is still catching up on older orders.',
    why: 'The line next to “↻ Check now” says so. One check reads a limited number of Shopify’s orders, and the next check goes on from there. Until it is through, some orders may be missing from the list.',
    steps: ['Press “↻ Check now” again to read the next part.', 'Repeat it until the line no longer says that it is catching up.'] },
  to_ship: { tone: 'ok', title: 'These orders are still to ship.',
    why: 'Each line is one POIZON order that is not shipped and not cancelled. The orders are read from Shopify, where POIZON sales arrive as orders.',
    steps: ['Tick the orders you are going to pick. The button that starts with “Select awaiting shipment” ticks every order still to ship.',
      'Press the button that starts with “Download pick list” to save the PDF for the label printer.',
      'Ship the pairs the way you always do. This page only watches: it marks nothing as shipped.',
      'An order leaves this filter once it is marked fulfilled in Shopify and the list is read again.'] },
  ready: { tone: 'ok', title: 'The list shows POIZON orders and where each one stands.',
    why: 'The status of an order is “To ship”, “Shipped” or “Cancelled / refunded”. “Shipped” means the order is marked fulfilled in Shopify.',
    steps: ['Press a filter to see one status. The number on each filter counts its orders.',
      'Type in the search box to find an order number, a shoe, a SKU, a size or a tracking number.',
      'Change the period in the box next to the search.',
      'Only an order with a pair still to ship can be ticked for the pick list.'],
    tip: 'Nothing on this page changes an order, Shopify or POIZON.' },
};

/**
 * Which text fits the Orders section. Order: no list at all, then a red message, then what the
 * person is doing (ticks), then what is wrong with the reading, then the exact reason the list
 * is empty, then warnings about the list, then the ordinary states.
 *   s = { loaded, error, configured, reading, syncError, never, more, orders, shown, filter,
 *         searching, picked, capped }
 */
export function poizonOrdersHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.picked) return 'picked';
  if (s.configured === false) return 'not_set_up';
  if (s.reading) return 'reading';
  if (s.syncError) return 'sync_failed';
  if (s.never) return 'never';
  if (!s.shown) {
    if (!s.orders) return 'empty_period';
    return s.filter === 'to_ship' && !s.searching ? 'nothing_to_ship' : 'nothing_matches';
  }
  if (s.capped) return 'capped';
  if (s.more) return 'catching_up';
  return s.filter === 'to_ship' ? 'to_ship' : 'ready';
}

const SECTIONS = { sel: '[data-guide="pz-sections"]', hl: 'Orders and Prices', title: 'The POIZON page has two sections.',
  points: ['“Orders” shows the POIZON orders and makes the pick list.', '“Prices” builds a file that lowers POIZON prices.', 'Changing the section clears the ticks and the files you chose in the section you leave.'] };

const O = {
  sections: SECTIONS,
  error: { sel: '[data-testid="pzo-error"]', hl: 'The red message', title: 'This message says what did not work.', points: ['It is about reading the orders. It goes away by itself when a later read works.'] },
  failed: { sel: '[data-testid="pzo-load-failed"]', hl: 'Try again', title: 'The orders were not loaded.', points: ['“↻ Try again” reads the orders once more.'] },
  loading: { sel: '[data-testid="pzo-loading"]', hl: 'Loading', title: 'The orders are being read.', points: ['The list appears here when the read is done.'] },
  sync: { sel: '[data-guide="pzo-sync"]', hl: 'Check now', title: 'This is how new orders are read.',
    points: ['The button reads “↻ Check now”, or “Reading Shopify…” while a read is running.', 'Pressing it asks our server to read Shopify’s orders again. It only reads.',
      'The line next to it says when the orders were last checked, or why the last check failed.', 'After a good check it also says whether this server checks by itself.'] },
  filters: { sel: '[data-guide="pzo-filters"]', hl: 'Search and period', title: 'These make the list shorter.',
    points: ['Type words to search the order number, the shoe, the SKU, the size and the tracking number.', 'The box next to it picks the period: the last 7, 30 or 60 days.', 'Orders of the last 60 days that are still to ship are listed whatever the period is, as long as the list is not cut: one list shows up to 3,000 orders.'] },
  states: { sel: '[data-guide="pzo-states"]', hl: 'The filters', title: 'Each filter is one status.',
    points: ['“All” shows every order that was read for the period.', '“To ship” shows the orders with a pair still to ship. The page opens on it.', '“Shipped” shows the orders marked fulfilled in Shopify.', '“Cancelled / refunded” shows the orders that were cancelled, or whose pairs were all refunded.'] },
  bar: { sel: '[data-pick-bar="poizon"]', hl: 'The pick list bar', title: 'This bar makes the pick list.',
    points: ['The button that starts with “Select awaiting shipment” ticks every order still to ship.', '“Clear” is shown once an order is ticked, and unticks all of them.',
      'The button that starts with “Download pick list” saves a 4 × 6 inch PDF: one entry for each pair, with the order number, the shoe, the SKU and the size.',
      'If a red line appears in the bar, the file was not made. Press the button again.'] },
  empty: { sel: '[data-testid="pzo-empty"]', hl: 'The empty list', title: 'No order is shown.', points: ['The line says why: nothing was read yet, nothing is in the period, nothing is to ship, or nothing matches.'] },
  table: { sel: '.sho-table', hl: 'The orders', title: 'One line is one order.',
    points: ['The order column shows POIZON’s order number, the time of the sale in EST, and the number of pairs.', 'The shoe column shows each shoe with its SKU and its size. A refunded line reads “refunded”.',
      'The status column shows the status, and the tracking numbers when the order has any.', 'The tick box of a line is open only when the order has a pair still to ship.',
      'When a tick box is shown above the list, it ticks every order shown that can be ticked.'] },
};

export function poizonOrdersTour(key) {
  const k = POIZON_ORDERS_HELP[key] ? key : 'ready';
  const order = k === 'load_error' ? ['error', 'failed', 'sync', 'sections']
    : k === 'loading' ? ['loading', 'sync', 'sections']
    : k === 'error' ? ['error', 'sync', 'table', 'empty']
    : k === 'picked' ? ['bar', 'table', 'empty', 'states', 'filters', 'sections']
    : ['not_set_up', 'reading', 'sync_failed', 'never', 'catching_up'].includes(k) ? ['sync', 'empty', 'states', 'bar', 'table', 'sections']
    : ['empty_period', 'nothing_to_ship', 'nothing_matches', 'capped'].includes(k) ? ['empty', 'filters', 'states', 'sync', 'bar', 'table', 'sections']
    : ['sync', 'filters', 'states', 'bar', 'table', 'sections'];
  return order.map((p) => O[p]);
}

/* ------------------------------------ Prices ------------------------------------ */

export const POIZON_PRICES_HELP = {
  file_error: { tone: 'stop', title: 'A file could not be read.',
    why: 'The red line in the file’s box says what is wrong with it, for example that it is not an Excel file.',
    steps: ['Check that POIZON’s listing export is in “POIZON listing export” and the store’s CSV in “Store inventory report”.', 'Choose the right file in that box again. The new file replaces the old one.'] },
  start: { tone: 'ok', title: 'This section builds a file that lowers POIZON prices.',
    why: 'It compares each POIZON listing with today’s market price plus the markup you set. A listing priced above that is cut down to it, and no price is ever raised. Nothing changes on POIZON until you upload the file yourself.',
    steps: ['On the POIZON Seller Dashboard open Listing, then Smart Listing, and press Export All to get the listing file.', 'Put that file in “POIZON listing export”.',
      'Put the store inventory report, the CSV with SKU and Style ID, in “Store inventory report”.', 'The next steps appear when both files are read.'],
    tip: 'Your files are only read. This section sends nothing to POIZON.' },
  one_file: { tone: 'ok', title: 'One of the two files is still missing.',
    why: 'The page needs both POIZON’s listing export and the store inventory report to know which shoe each listing is.',
    steps: ['Put the missing file in its box. A box that shows a line starting with “✓” is done.', 'The next steps appear when both files are read.'] },
  nothing_to_price: { tone: 'warn', title: 'No listing in this file can be priced.',
    why: 'Both files were read, but every listing was skipped. The list under the numbers gives the reasons, for example that a listing is not on POIZON yet.',
    steps: ['Read the reasons under the numbers.', 'Check that the two files are the newest ones.', 'Tick the box that starts with “Also reprice Sold Out listings” if it is unticked.'] },
  result_blocked: { tone: 'stop', title: 'The file failed its check, so the download is blocked.',
    why: 'Before a download the page checks that the file is POIZON’s own template with only the price cuts added. A line marked “✗” is a check that failed. A file that fails is not offered, so it cannot be uploaded by mistake.',
    steps: ['Do not upload anything from this run.', 'Choose both files again and build once more.', 'If it fails again, tell a lead which line is marked “✗”. “Download audit report” still works.'] },
  result_nothing: { tone: 'ok', title: 'Nothing needs to be cut today.',
    why: 'The result says that no listing is above market plus the markup today, so no upload file was made.',
    steps: ['Nothing has to be uploaded to POIZON.', 'Look at “no price data” in the numbers: those listings could not be compared with a market price.', 'Press “Download audit report” to save the list of every listing and what was decided for it.'] },
  result_limit: { tone: 'warn', title: 'Some cuts are still above POIZON’s own price limit.',
    why: 'POIZON names a highest price for some listings. The note in the result says how many of the new prices are still above it, so those listings may stay unlisted. The page does not go under market plus the markup to meet that limit.',
    steps: ['Press the button that starts with “Download upload file” and upload the file as usual.', 'Press “Download audit report” to see which listings are still above the limit.', 'Show those listings to a lead, who decides whether to price them lower by hand.'] },
  result: { tone: 'ok', title: 'The upload file is built and checked.',
    why: 'The box that starts with “✓ Verified” lists the checks the file passed. The file is POIZON’s own template with only the price cuts in it. Stock is not touched.',
    steps: ['Read the numbers: how many listings are lowered, kept, without price data, and skipped.', 'Press the button that starts with “Download upload file” to save the file.',
      'Press “Download audit report” to save the list of every listing and what was decided for it.',
      'Upload the file yourself on POIZON: Listing, Smart Listing, Batch Import, then “Import Updated Price & Inventory”.'],
    tip: 'A price changes on POIZON only when you upload the file there. When you change a file, the markup or a tick box here, the result is cleared and you build again.' },
  prices_running: { tone: 'ok', title: 'The market prices are being looked up.',
    why: 'The bar in step 2 shows how many are done. Every answer is saved in this browser for today, so nothing is lost when the lookup stops.',
    steps: ['Keep this tab open and wait. Closing the tab pauses the lookup.', 'Press “Pause” to stop for now, and the button under the bar to go on later.',
      'When the bar reads “server busy”, the page waits and then goes on by itself.'] },
  prices_failed: { tone: 'stop', title: 'Some prices could not be looked up.',
    why: 'The red message in step 2 says how many lookups still failed after several tries. The file cannot be built while a price is missing, so a shoe with no answer is never treated as a shoe with no market.',
    steps: ['Press “Retry failed”.', 'If it fails again, wait a few minutes and press it once more.', 'If it keeps failing, tell a lead what the red message says.'] },
  markup_bad: { tone: 'stop', title: 'The markup is not a usable number.',
    why: 'The red line next to the box reads “0 to 100, up to 2 decimals”. “Build upload file” stays off until the markup is a number like that.',
    steps: ['Type the markup in percent in “Markup over market”.', 'Check the examples next to the box: they show what a market price becomes with that markup.'] },
  template_error: { tone: 'stop', title: 'POIZON’s template could not be used.',
    why: 'The upload file is POIZON’s own Price & Inventory Template with our prices filled in. The red line in step 3 says why the template cannot be used, so “Build upload file” is off.',
    steps: ['Press the line that ends with “More options” under the two files.', 'Put POIZON’s Price & Inventory Template in the box that opens. On POIZON it is under Batch Import.', 'Build the file once the box shows a line starting with “✓”.'] },
  prices_needed: { tone: 'ok', title: 'Step 2 needs today’s market prices.',
    why: 'The files are read. The page now looks up today’s market price for every shoe and size. Prices that were looked up today in this browser are reused.',
    steps: ['In step 2 press “Fetch prices”. When some prices are already saved, the button starts with “Resume” instead.', 'Keep this tab open while it runs. Closing the tab pauses it.',
      'Step 3 builds the file only when every price is in.'] },
  ready_to_build: { tone: 'ok', title: 'Every price is in, so the file can be built.',
    why: 'Step 3 cuts every listing priced above market plus the markup down to that price, rounded up to a whole dollar. A listing at or under it is left alone.',
    steps: ['Check the number in “Markup over market”. The page does not remember the one you used last time.', 'Press “Build upload file”. It makes the file in this browser and sends nothing to POIZON.',
      'Read the result that appears under the button.'] },
};

/**
 * Which text fits the Prices section. Order: a file that could not be read, then the files
 * still missing, then a built result (the newest thing on the page), then the price lookup,
 * then what keeps step 3 from building.
 *   s = { fileError, hasExport, hasInv, jobs, templateError, running, failed, pricesDone,
 *         markupBad, result, blocked, nothing, overLimit }
 */
export function poizonPricesHelpKey(s = {}) {
  if (s.fileError) return 'file_error';
  if (!s.hasExport && !s.hasInv) return 'start';
  if (!s.hasExport || !s.hasInv) return 'one_file';
  if (!s.jobs) return 'nothing_to_price';
  if (s.result) return s.blocked ? 'result_blocked' : s.nothing ? 'result_nothing' : s.overLimit ? 'result_limit' : 'result';
  if (s.running) return 'prices_running';
  if (s.failed) return 'prices_failed';
  if (s.markupBad) return 'markup_bad';
  if (s.templateError) return 'template_error';
  return s.pricesDone ? 'ready_to_build' : 'prices_needed';
}

const R = {
  sections: SECTIONS,
  files: { sel: '[data-guide="pz-files"]', hl: 'Step 1 · Files', title: 'The two files go in here.',
    points: ['“POIZON listing export” takes the Excel file from POIZON’s Smart Listing page.', '“Store inventory report” takes the store’s CSV with SKU and Style ID.',
      'A red line in a box means that file could not be read.', 'When both are read, the numbers show how many listings can be priced and how many are skipped, with the reasons.',
      'The line that ends with “More options” opens a box for a newer POIZON template. It is only needed if POIZON changes its template.'] },
  prices: { sel: '[data-guide="pz-prices"]', hl: 'Step 2 · Market prices', title: 'This step looks up today’s market prices.',
    points: ['It asks our server for the market price of every shoe and size in the file. It changes nothing on POIZON.', 'The bar shows how many are done.',
      'The button under the bar starts, pauses, resumes or retries the lookups.', '“Clear saved prices”, when it is shown, forgets today’s saved prices so that all of them are fetched again.'] },
  build: { sel: '[data-guide="pz-build"]', hl: 'Step 3 · Build the price file', title: 'This step builds the file.',
    points: ['“Markup over market” is the percent added on top of the market price.', 'The line next to it shows the multiplier and two examples.',
      '“Build upload file” makes the file in this browser. It is off until every price is in, the markup is a usable number and the template is read.'] },
  result: { sel: '[data-guide="pz-result"]', hl: 'The result', title: 'This is what the last build did.',
    points: ['The numbers say what was decided for the listings.', 'When a file was made, the box under them lists the checks it went through.',
      'The download buttons save files on this device. They send nothing to POIZON.'] },
};

export function poizonPricesTour(key) {
  const k = POIZON_PRICES_HELP[key] ? key : 'start';
  const order = k.startsWith('result') ? ['result', 'build', 'prices', 'files', 'sections']
    : ['prices_running', 'prices_failed', 'prices_needed'].includes(k) ? ['prices', 'build', 'files', 'sections']
    : ['markup_bad', 'template_error', 'ready_to_build'].includes(k) ? ['build', 'prices', 'files', 'sections']
    : ['files', 'prices', 'build', 'sections'];
  return order.map((p) => R[p]);
}
