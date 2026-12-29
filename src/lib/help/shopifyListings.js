// The "?" guide on the Shopify Listings page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `shopifyListingsHelpKey(state)` turns what the screen shows into ONE key,
//   `SHOPIFY_LISTINGS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `shopifyListingsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/shopify-listings.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS PAGE CHANGES THE LIVE SHOPIFY STORE, which every other sales channel takes its listings
// from, so every text says which kind of button it is talking about:
//   · READS ONLY      “↻ Reload”, “Check now”, the "Get market prices…" buttons, every filter
//   · ONLY ON SCREEN  typing in a box, “Use”, the "Use suggested for…" buttons, “Discard”
//                     (an edit is a draft: yellow, counted in the bar at the bottom)
//   · WRITES TO SHOPIFY  “Review & save” + the "Save N" answer in its question. Nothing else.
// No text states the markup as a number: it is a box on the screen.
//
// One reader: the PH team (an admin has the same buttons). The save question is a dialog and
// has no key: its own words are its guide.

export const SHOPIFY_LISTINGS_HELP = {
  saving: { tone: 'warn', title: 'Your changes are being saved to Shopify.',
    why: 'The bar at the bottom counts them as they go. They are being written to the live store.',
    steps: ['Wait until the bar is gone. Do not close or reload the page.', 'A box then says how many changes Shopify took, and which ones it did not.'] },
  save_refused: { tone: 'stop', title: 'Shopify refused to be changed.',
    why: 'The red box gives Shopify’s reason. The save stopped there, so the changes after it were not sent. Your edits are still in the bar at the bottom.',
    steps: ['Read the reason in the red box.', 'When it names a missing permission, tell an admin. The Shopify app of this site must be allowed to change products before any save can work.', 'Saving again does not help until that is fixed.',
      'Press “Discard” to drop your edits, or keep the page open and save them later.'] },
  save_failed: { tone: 'stop', title: 'Some changes did not go through.',
    why: 'The red box counts them. A change that was “updated” is live on Shopify. A change that was skipped or that failed is not, and your edit for it is still in the bar at the bottom.',
    steps: ['“skipped” means the value was changed in Shopify after this page read it. The page now shows Shopify’s value next to your edit. Open the product, check your edit against it, and save again when it is still right.',
      '“failed” gives the first reason. Open a product marked “edited” to read the reason under each size.', '“no longer in Shopify” means the size or the product was deleted there. That edit was dropped.',
      'When the bar at the bottom is still there, press “Review & save” to send the edits that are left, or “Discard” to drop them all.', 'Press “Dismiss” to close the box.'] },
  editing: { tone: 'warn', title: 'You have changes that are not saved.',
    why: 'Every edit is a draft on this screen only. The changed box is marked, and the bar at the bottom counts the drafts. Shopify has not been changed by them.',
    steps: ['Go on editing, in as many products as you need.', 'Press “Review & save”. A question lists what will change. Only the answer that starts with “Save” in that question writes to Shopify.',
      'A saved change is live on the store at once, and the sales channels that take their listings from Shopify get it from there.', 'Press “Discard” to drop every draft at once. It does not ask first.',
      'Typing a box back to its old value removes that draft.'],
    tip: 'While you have drafts, “↻ Reload” is off and the page does not refresh the list by itself. Drafts are not kept when you leave the page.' },
  loading: { tone: 'ok', title: 'The page is loading the listings.',
    why: 'It reads every listing of the store. That can take a moment.',
    steps: ['Wait until the products appear.'] },
  load_error: { tone: 'stop', title: 'The listings were not loaded.',
    why: 'The red line says why. No product is shown, so nothing can be edited.',
    steps: ['Press “↻ Reload”.', 'When the red line says to wait a moment, wait a minute and press it again.', 'If it fails again, tell an admin what the red line says.'] },
  error: { tone: 'stop', title: 'The last read or check was refused.',
    why: 'The red line says why. The list on the screen is the one read before, so it may be out of date.',
    steps: ['When it says the server is re-reading Shopify right now, a check is already running. Wait for it.', 'Otherwise press “↻ Reload”. It is off while you have unsaved edits.',
      'The red line goes away when the list is read again.'] },
  pricing: { tone: 'ok', title: 'The page is getting market prices.',
    why: 'It looks up the market price of each size that has none yet. The bar says how many are done. This only reads prices: it changes nothing in Shopify.',
    steps: ['Wait for the bar to end, or press “Stop” to end it now. The prices found so far are kept.', 'Keep this page open until it ends. The lookups run in this browser.'] },
  cut: { tone: 'stop', title: 'The list is not complete.',
    why: 'Shopify has more listings than one read takes. The red line under the filters says so. The rest are not on the screen and cannot be found by the search.',
    steps: ['Do not take a product that is missing here for one that is missing in Shopify.', 'Tell an admin what the red line says.', 'The products that are shown can be edited and saved as usual.'] },
  market_failed: { tone: 'warn', title: 'Some market prices were not found.',
    why: 'The red line says how many lookups failed after several tries, and the first reason. Those sizes have no suggested price.',
    steps: ['Press the button that starts with “Get market prices for” to try again.', 'A size with no market price can still be priced by typing.'] },
  check_failed: { tone: 'warn', title: 'The server’s last check of Shopify failed.',
    why: 'The grey line under the search says so in red, with the reason. The list is the copy from the check before, so a change made in Shopify since then may be missing.',
    steps: ['Press “Check now” to make the server read Shopify again. It only reads.', 'When the check is done, the line shows the new time. Press “↻ Reload” if the list did not change by itself.',
      'A save is still safe: the server reads Shopify’s current value of each field first, and skips a field that has changed.'] },
  saved: { tone: 'ok', title: 'The save is finished.',
    why: 'The box says how many changes Shopify took. Those are live on the store now.',
    steps: ['Read the numbers in the box.', 'Press “Dismiss” to close it.', 'Open “Recent changes made here” at the bottom to see each field that was changed, with the old and the new value.'] },
  none: { tone: 'warn', title: 'No listing was read from Shopify.',
    why: 'The read worked, and it held no listing at all.',
    steps: ['Press “Check now” to make the server read Shopify again, then “↻ Reload”.', 'If the list stays empty, tell an admin.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'No product has every word you typed in its title, its style code or the SKU of one of its sizes. The buttons and boxes under the search also narrow the list.',
    steps: ['Clear the search box, or type fewer words.', 'Press “All” to search the products of every status.', 'Untick “In stock” to include the products with no pair in stock.'] },
  empty_off_market: { tone: 'ok', title: 'No product is priced off the market.',
    why: '“Price off market” is ticked. It shows only the products with a size whose suggested price differs from its price. A size with no market price yet has no suggested price.',
    steps: ['Untick “Price off market” to see every product.', 'Then press the button that starts with “Get market prices for”, when it is shown, and tick the box again.'] },
  empty: { tone: 'ok', title: 'No product matches the filters.',
    why: 'The status buttons and “In stock” each make the list shorter.',
    steps: ['Press “All” to see the products of every status.', 'Untick “In stock” to include the products with no pair in stock.'] },
  open: { tone: 'ok', title: 'A product is open, with its sizes.',
    why: 'Each line of the table is one size: its stock, its price, its compare-at price, the market price and the suggested price. Everything you type here is a draft until you save.',
    steps: ['Type a price in the “Price” box of a size, or press “Use” to take the suggested price for that size.', 'When the button that starts with “Use suggested for” is shown in the product, it takes the suggested price for the sizes of this product whose suggestion is a real change and is not marked “big swing”.',
      'Change “Title” or “Status” at the top of the product. “Draft” and “Archived” take the product off the store once saved.', 'When “Get market prices” is shown, sizes of this product have no suggested price yet. Press it to look up their market prices.',
      'A bar appears at the bottom with your changes. Press “Review & save” there to write them to Shopify.'],
    tip: 'A suggestion marked “big swing” is very far from today’s price. Check the style code in the title before you press “Use” on it.' },
  first_read: { tone: 'ok', title: 'The list was read straight from Shopify.',
    why: 'The grey line under the search says the server is making its own copy now. Until that is done, the page has no market prices from the server.',
    steps: ['You can search, open a product and edit as usual.', 'Opening a product looks up the market prices of its sizes when they are not known yet.', 'Press “↻ Reload” later to get the server’s copy, with its market prices.'] },
  ready: { tone: 'ok', title: 'These are the listings of the Shopify store.',
    why: 'One line is one product. The store is read by the server, and the grey line under the search says when it was last checked. Nothing on this page changes Shopify until you save.',
    steps: ['Type in the search box to find a product by title, style code or SKU.', 'Press a product to open its sizes. The market prices of its sizes are looked up when they are not known yet.',
      'Edit a price, a compare-at price, the title or the status. Or press the button that starts with “Use suggested for” to take the market price plus the markup for the sizes in view whose suggestion is a real change.',
      'Each edit is a draft. Press “Review & save” in the bar at the bottom, and answer its question, to write the drafts to Shopify.'],
    tip: 'The “Markup” box is the percent added on top of the market price. It is not remembered: it starts at the same number on every visit.' },
};

/**
 * Which text fits the screen. Order: what the person is doing (a save running, a save that
 * was refused or left edits behind, unsaved edits), then why nothing is shown, then errors,
 * then a lookup that is running, then things to notice, then the exact reason the list is
 * empty, then the ordinary states.
 *   s = { saving, saved, saveCode, saveFailed, dirty, loaded, loading, error, truncated,
 *         pricing, marketFailed, checkFailed, variants, shown, q, changesOnly, open, live }
 */
export function shopifyListingsHelpKey(s = {}) {
  if (s.saving) return 'saving';
  if (s.saved && (s.saveCode === 'denied' || s.saveCode === 'unauthorized')) return 'save_refused';
  if (s.saved && s.saveFailed) return 'save_failed';
  if (s.dirty) return 'editing';
  if (!s.loaded) return s.loading ? 'loading' : 'load_error';
  if (s.error) return 'error';
  if (s.pricing) return 'pricing';
  if (s.truncated) return 'cut';
  if (s.marketFailed) return 'market_failed';
  if (s.checkFailed) return 'check_failed';
  if (s.saved) return 'saved';
  if (!s.variants) return 'none';
  if (!s.shown) return s.q ? 'empty_search' : s.changesOnly ? 'empty_off_market' : 'empty';
  if (s.open) return 'open';
  if (s.live) return 'first_read';
  return 'ready';
}

const P = {
  savebar: { sel: '[data-guide="sl-savebar"]', hl: 'Your changes', title: 'This bar holds the changes that are not saved yet.',
    points: ['It counts the drafts: prices, with the total of the cuts and of the raises, compare-at prices, titles and statuses.', '“Review & save” opens a question that lists them. Only the answer that starts with “Save” there writes to Shopify.',
      '“Discard” drops every draft at once, without asking.', 'While a save runs, the bar shows how many changes are done.'] },
  savedBox: { sel: '[data-testid="sl-saved"]', hl: 'The result of the save', title: 'This box says what Shopify took.',
    points: ['“updated” are live on the store.', 'A line about “skipped” counts the values that were changed in Shopify after this page read them. They were not overwritten.', 'A line about “failed” gives the first reason.', '“Dismiss” closes the box.'] },
  error: { sel: '[data-testid="sl-error"]', hl: 'The red line', title: 'This line says what went wrong with the list.', points: ['Read it before you go on.'] },
  truncated: { sel: '[data-testid="sl-truncated"]', hl: 'The red line', title: 'This line says the list is cut short.', points: ['It gives the number of listings one read takes.', 'The listings after that number are not shown.'] },
  marketFailed: { sel: '[data-testid="sl-market-failed"]', hl: 'The red line', title: 'This line counts the market lookups that failed.', points: ['It gives the first reason.', 'The button that starts with “Get market prices for” tries them again.'] },
  listState: { sel: '[data-testid="sl-list-state"]', hl: 'The list', title: 'The products appear here.', points: ['While it says “Loading listings from Shopify…”, wait.', 'When it says the listings could not be loaded, press “↻ Reload” at the top.'] },
  search: { sel: '.sl-search-row', hl: 'Search and reload', title: 'This finds a product.',
    points: ['Type words of the title, the style code or a SKU. Every word must match.', '“↻ Reload” shows the latest list. It only reads. It is off while you have unsaved edits, so that they are not lost.'] },
  check: { sel: '.sl-check', hl: 'How fresh the list is', title: 'This line says where the list comes from.',
    points: ['It says whether the list is the server’s copy or was read straight from Shopify, and when the server last checked the whole store.', '“Check now” makes the server read Shopify and the market prices again. It only reads, and it runs on the server.', 'A red part of the line means the last check failed.'] },
  filters: { sel: '[data-guide="sl-filters"]', hl: 'The filters and the markup', title: 'These make the list shorter. They change nothing in Shopify.',
    points: ['“Active”, “Draft”, “Archived” and “All” pick the status of the products shown. The page opens on “Active”.', '“In stock” shows only the products with a pair in stock, and inside a product only the sizes in stock.',
      '“Price off market” shows only the products with a size whose suggested price differs from its price.', '“Markup” is the percent added on top of the market price to make the suggested price. Changing it changes every suggestion on the screen.', 'When a red “0–100” is next to the box, the markup is not a number from 0 to 100, and no price is suggested.'] },
  pricing: { sel: '.sl-pricing', hl: 'Market prices for the view', title: 'These work on every size the list is showing.',
    points: ['The line counts the products and the sizes in view.', 'When the button that starts with “Get market prices for” is shown, some sizes in view have no market price yet. It looks them up. It only reads.',
      'When the button that starts with “Use suggested for” is shown, it puts the suggested price in the “Price” box of every size in view whose suggestion is a real change and is not marked “big swing”. Those are drafts: nothing is sent.', 'While prices are looked up, a bar and “Stop” are here.'] },
  product: { sel: '.sl-list .sl-product .sl-row', hl: 'One product', title: 'When products are listed, one line is one product.',
    points: ['Press it to open or close its sizes.', 'It shows the title, the style code, the status, the number of sizes and pairs, and the price or the price range.', 'A label with “↓” or “↑” counts the sizes whose suggested price is lower or higher than their price.',
      '“edited” means the product has a draft of yours.', 'When “↗” is shown, it opens the product in Shopify’s own admin in a new tab.'] },
  panel: { sel: '.sl-list .sl-panel .sl-fields', hl: 'Title and status', title: 'These are the product’s title and status.',
    points: ['A change here is a draft until you save.', '“Active” is on the store. “Draft” and “Archived” take the product off the store once saved.', 'When a product has no style code in its title, a line under the title says so. It cannot be priced from the market until a code is added.'] },
  sizes: { sel: '.sl-list .sl-sizes', hl: 'The sizes', title: 'One line is one size.',
    points: ['“Qty” is the stock Shopify holds for the size.', '“Price” and “Compare at” can be typed. A changed box is marked, and under a changed price “was” shows the old one.', '“Market” is the market price that was looked up.',
      '“Suggested” is the lowest market price found for the shoe, plus the markup, rounded to a whole dollar. It can be lower or higher than the price.', '“Use” puts the suggested price in the “Price” box of that size. It is a draft.', 'After a save, a red reason in the line of a size says why that size was not changed.'] },
  empty: { sel: '[data-testid="sl-empty"]', hl: 'The empty list', title: 'No product is shown.', points: ['Change the search or the filters above to see products.'] },
  recent: { sel: '[data-guide="sl-recent"]', hl: 'Recent changes made here', title: 'This is the record of what this page changed in Shopify.',
    points: ['Press it to open the list.', 'Each line is one field of one product or size: the old value, the new value, who changed it and when, in EST.', 'A price taken from a suggestion says “market”, with the market price and the markup used.', 'This list shows up to 100 changes, the newest first. Older ones may be missing.'] },
};

const TOURS = {
  saving: ['savebar'],
  save_refused: ['savedBox', 'savebar'],
  save_failed: ['savedBox', 'savebar', 'product', 'sizes'],
  editing: ['savebar', 'product', 'sizes', 'panel', 'search'],
  loading: ['listState', 'search'],
  load_error: ['error', 'search', 'listState'],
  error: ['error', 'search', 'check'],
  pricing: ['pricing', 'product'],
  cut: ['truncated', 'search', 'product'],
  market_failed: ['marketFailed', 'pricing', 'sizes'],
  check_failed: ['check', 'search', 'product'],
  saved: ['savedBox', 'recent', 'product'],
  none: ['empty', 'check', 'search'],
  empty_search: ['search', 'filters', 'empty'],
  empty_off_market: ['filters', 'pricing', 'empty'],
  empty: ['filters', 'empty'],
  open: ['panel', 'sizes', 'product', 'pricing', 'filters'],
  first_read: ['check', 'search', 'filters', 'pricing', 'product', 'recent'],
  ready: ['search', 'check', 'filters', 'pricing', 'product', 'panel', 'sizes', 'recent'],
};

export function shopifyListingsTour(key) {
  return (TOURS[SHOPIFY_LISTINGS_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
