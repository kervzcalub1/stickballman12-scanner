// The "?" guide on the Pre-sell Listings page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx — ONE mount for the whole page (PresellListings); each
// tab reports its facts up (useGuideFacts in the screen):
//   `presellListingsHelpKey(state)` turns what the screen shows into ONE key,
//   `PRESELL_LISTINGS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `presellListingsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/presell-listings.md and
// presell-fulfillment.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS PAGE ACTS ON THE LIVE ALIAS AND STOCKX ACCOUNTS. Every text says which buttons list,
// switch, reprice or take down something THERE, and which only read or only change our own
// records. Check a sentence against api/presell-listings/*.js before changing it.
//
// TWO READERS, TWO OBJECTS. “Every situation” lists every key of the object passed to the
// mount, so a supplier (the same screen on the supplier portal, their own rows only) gets
// PRESELL_LISTINGS_SUPPLIER_HELP: no ⚔ Compete, no 📦 Fulfill, and no word about the team's
// buttons (boxes, take over, the Telegram switch). The page's dialogs have no key.

const LIVE = 'This page works on the real Alias and StockX accounts.';

// The texts both readers get. `sup` = written for a supplier.
function common(sup) {
  const records = sup ? 'records' : 'our own records';
  return {
    /* ------------------------------ List new ------------------------------ */
    new_camera: { tone: 'ok', title: 'The camera is open to scan a box.',
      why: 'The camera reads the barcode on the box label, the same as typing it in the box.',
      steps: ['Hold the barcode of the box in front of the camera.', 'When it is read, the camera closes and the shoe is looked up.', 'Press “Close camera” to stop without scanning.'] },
    new_paste: { tone: 'ok', title: 'The box for a pasted message is open.',
      why: 'A message with a style code and lines such as “8 x 12” is read into sizes and pairs. Pasting adds lines to the list on this page only. Nothing is sent to Alias or StockX by pasting.',
      steps: ['Paste the message in the big box. The first line of a shoe is its style code.', 'Read the preview under it. Lines that were not understood are named and left out.',
        'Press the button that starts with “Add” to put every size in the list, or “Cancel” to close the box.', 'A new size is added with Alias and StockX ticked. A size that is already on the list and was not sent yet gets the pairs added and keeps the platform ticks it has. A size whose line was already sent gets a new line.', '“🚚 In transit.” is ticked for the whole list. Set the prices before you list.'],
      tip: 'A size with more than 50 pairs cannot be listed in one go. Lower it to 50 here and list the rest from the “Stock” tab afterwards.' },
    new_error: { tone: 'stop', title: 'The last step did not work.',
      why: 'The red message says what happened: a code that was not found, a scan that was not taken, or a listing run that stopped part of the way.',
      steps: ['Read the red message to the end.', 'When it says a batch did not answer in time, do not list those pairs again. Wait a minute, open the “Stock” tab and use “＋ Fill missing listings” for what is short.',
        'When it says lines were NOT sent, those lines are still in the list below and nothing was listed for them.', 'When it is about a code, scan the box again or type the style code.'] },
    new_code_check: { tone: 'warn', title: 'The style code of this box must be checked first.',
      why: 'Only Alias knew this barcode, and Alias has filed a box under the wrong shoe before. The size buttons stay off until you answer, so that the wrong shoe is not listed.',
      steps: ['Read the style code printed on the box label.', 'When it is the same code, press the button that starts with “✓ Box says”.', 'When it is another code, press “Box says a different code”, type the code from the box and press “Use this code”.', 'After that, tap the sizes to add pairs.'] },
    new_not_listed: { tone: 'stop', title: 'Some listings of the last run did not go through.',
      why: 'Each line left in the list has a red reason. Its pairs ARE in pre-sell stock already. Only the listing on Alias or StockX is missing.',
      steps: ['Do not add these pairs again here. That would count them twice.', 'Open the “Stock” tab and find the size.', 'Press the button that starts with “List” in the Alias or StockX column of that size. It lists only what is still missing.',
        'Then come back and press “×” on the line to take it off this list. That removes the line only.'],
      tip: 'When the reason says it timed out, look on the marketplace first. The listing may have been made there.' },
    new_cart_problem: { tone: 'warn', title: 'The list cannot be sent yet.',
      why: 'The grey line under the list button says what is missing: a line with no number of pairs, a line with no platform ticked, or a ticked platform with no price.',
      steps: ['Give every line a number of pairs: a whole number, 1 or more. A line you do not want is removed, not set to 0.', 'Give every ticked platform a price of at least $1, or untick the platform on that line.', 'Tap a market number on a line to use it as the price.', 'To set one price on every line, type it in “Alias price for all” or “StockX price for all” and press “Apply”.'] },
    new_cart: { tone: 'ok', title: 'The list is ready to be listed on the live accounts.',
      why: `${LIVE} The button that starts with “List” opens a box that asks you to confirm. After you confirm there, the pairs of every line that was not sent yet are added to pre-sell stock and listed on each platform ticked on that line.`,
      steps: ['Check each line: the size, the pairs, the ticked platforms and the prices.', 'Leave “Go live now.” ticked to let buyers purchase at once. Untick it to create the listings switched off.',
        'Tick “🚚 In transit.” when the pairs are still on their way.', 'Press the button that starts with “List”, read the box, and press “List live” or “Create switched off” there.',
        'Changing prices, ticks or pairs in this list sends nothing. Only the confirm box lists.'],
      tip: 'Do not send the same list twice. Each run ADDS its pairs to pre-sell stock.' },
    new_product: { tone: 'ok', title: 'A shoe was found. Pick its sizes.',
      why: 'The shoe under the scan box is the one that pairs are added for. Tapping a size adds one pair of it to the list. Nothing is listed yet.',
      steps: ['Check the name, the photo and the style code against the box.', 'Tap a size once for each pair. Tapping the same size again adds one more pair.', 'Scan the next box, or type another style code, to add another shoe.'] },
    new_start: { tone: 'ok', title: 'Start by scanning a box or typing a style code.',
      why: `${LIVE} On this tab you build a list of pairs and then list them on Alias, on StockX or on both. A pair listed here is not added to inventory and does not go through Shopify.`,
      steps: ['Scan the barcode of a box in the scan box, or type a style code and press “Find”.', 'Press “Camera” to scan with the camera of this device.', 'Press “📋 Paste message” to add many sizes from a message at once.',
        'Nothing is listed until you press the list button under the list and confirm.'] },

    /* -------------------------------- Stock -------------------------------- */
    stock_load_error: { tone: 'stop', title: 'The pre-sell stock was not loaded.',
      why: 'The red message says why. No size is shown, so nothing can be listed or changed from here yet.',
      steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
    stock_loading: { tone: 'ok', title: 'The page is loading the pre-sell stock.',
      why: 'It reads every size in pre-sell stock that fits the search and the two dates.',
      steps: ['Wait until the sizes appear.'] },
    stock_error: { tone: 'stop', title: 'The last step on this tab did not work.',
      why: 'The red message says what was refused or what could not be read. The table under it may be older than the message.',
      steps: ['Read the red message.', 'Do the step again when it was about the connection.', 'The message goes away the next time the list is read without a problem.'] },
    stock_empty_search: { tone: 'ok', title: 'Nothing matches the search.',
      why: 'No size in pre-sell stock has the words you typed.',
      steps: ['Clear the search box to see every size.', 'When two dates are set, press “All dates” as well.'] },
    stock_empty_dates: { tone: 'ok', title: 'Nothing was listed in those dates.',
      why: 'The two dates show only the sizes that were first put in pre-sell stock in that period. The days are in EST.',
      steps: ['Press “All dates” to see every size.'] },
    stock_empty: { tone: 'ok', title: 'There is no pre-sell stock yet.',
      why: 'A size appears here once pairs of it were listed from the “List new” tab.',
      steps: ['Press “List new” to list the first pairs.'] },
    stock_capped: { tone: 'warn', title: 'This list shows up to 2,000 sizes.',
      why: 'The page was given 2,000 sizes, which is the most one read takes. The sizes changed longest ago may be missing from the table and from “＋ Fill missing listings”.',
      steps: ['Type a SKU, a name, a supplier, a purchase order or a tracking number in the search box.', 'Or set the two dates to see the sizes first listed in a period.'] },
    stock_short: { tone: 'warn', title: 'Some pairs have no listing on a platform.',
      why: `A button that starts with “List” in the Alias or StockX column means that platform has fewer listings than the pairs of this size that can still be listed there. ${LIVE}`,
      steps: ['Press the button that starts with “List” on one size. A box asks for the price and whether to go live. The pairs are listed on that platform when you press the list button in that box.',
        'Press “↺ Restore” on a shoe. It opens a box that lists every short size of this shoe that is shown in the Stock table, on both platforms. Clear the search box and the two dates first to see every size.', 'Press “＋ Fill missing listings” to do every size shown on one platform at one price.',
        'These buttons never add pairs. They list only what the size is still missing.'],
      tip: 'A listing that timed out may exist on the marketplace. Check there before you list it again.' },
    stock_no_cost: { tone: 'warn', title: 'Some sizes have no cost yet.',
      why: 'The line above the table says how many. Without a cost, the sales of that size show no cost and no net.',
      steps: ['Press “✎ Cost & shipment” on a size without a cost.', 'Type the shelf price, pick the supplier preset when there is one, and save.', `This changes ${records} only. Nothing is sent to Alias or StockX.`] },

    /* ------------------------------- Listings ------------------------------- */
    listings_load_error: { tone: 'stop', title: 'The listings were not loaded.',
      why: 'The red message says why. No listing is shown, so nothing can be switched or changed from here yet.',
      steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
    listings_loading: { tone: 'ok', title: 'The page is loading the listings.',
      why: 'It reads our record of each Alias and StockX listing for the platform, the status and the search that are picked.',
      steps: ['Wait until the cards appear.'] },
    listings_rechecking: { tone: 'ok', title: 'The page is re-reading the pending listings.',
      why: 'Each pending listing is read again from its marketplace, one after the other. This only reads. It updates our record and changes nothing on Alias or StockX.',
      steps: ['Wait until the count on the button reaches the end.', 'Press the button that starts with “Stop” to stop after the listing being read now.', 'A line next to the button then says how many were re-checked and how many settled.'] },
    listings_error: { tone: 'stop', title: 'A step on a listing did not work.',
      why: 'The red message says what the marketplace or our server answered. For a step on one listing it names the shoe, the size and the platform.',
      steps: ['Read the red message.', 'When it says the marketplace did not answer in time, the change may still have gone through. Open the menu of that listing and press the line that starts with “Re-read from” to see where it stands.',
        'When it says StockX is still working on the last change, wait a few seconds and do it again.', 'Otherwise the listing is as it was. Do the step again.'] },
    listings_empty_search: { tone: 'ok', title: 'Nothing matches the search.',
      why: 'No listing with this platform and this status has the words you typed.',
      steps: ['Clear the search box.', 'Pick another status, for example “Sold” or “Deleted”, to search there.', 'The search reads the SKU, the name and the listing id.'] },
    listings_empty: { tone: 'ok', title: 'No listing has this status.',
      why: 'The list shows the listings of the platform and the status picked above it.',
      steps: ['Pick another status, or “Both” for the two platforms.', 'To list a pair that has no listing, open the “Stock” tab.'] },
    listings_capped: { tone: 'warn', title: 'This list shows up to the newest 1,000 listings.',
      why: 'The page was given 1,000 listings, which is the most one read takes without a search. Older ones may be missing from the cards and from their pair counts.',
      steps: ['Type a SKU or a name in the search box to see every listing of that shoe.', 'Pick one platform or one status to make the list shorter.'] },
    listings_problem: { tone: 'warn', title: 'Some listings have a problem.',
      why: 'A card with a red line “with a problem — open to see” has a listing whose last step failed. The reason is kept on that pair.',
      steps: ['Tap the card to open its pairs.', 'Read the red line under the pair. It names the platform and the reason.', 'Open the pill of that platform and press the line that starts with “Re-read from”. It reads the listing from the marketplace and updates our record.',
        'When the listing is right on the marketplace, the red line goes away after the next step on it that works.'] },
    listings_closed: { tone: 'ok', title: 'These listings are sold or deleted.',
      why: 'A sold or deleted listing is finished. It has no switch, no price edit and no delete.',
      steps: ['Tap a card to see its pairs.', 'Under a deleted pill is the reason it was deleted.', 'Press the line that starts with “Re-read from” in a pill’s menu to read that listing from the marketplace again. That only reads.',
        'To list a pair again, open the “Stock” tab.'] },
    listings: { tone: 'ok', title: 'These are the listings on Alias and StockX.',
      why: `${LIVE} One card is one shoe and size. Tapping a card opens its pairs, and each pair has a pill for StockX and a pill for Alias. The lines in a pill’s menu act on the marketplace AT ONCE, without asking again, except delete.`,
      steps: ['“Go live” puts that listing live, so buyers can purchase it. “Switch off” takes it off sale and keeps the listing.',
        'The line that starts with “Edit price” opens a box. The new price is sent to the marketplace when you save there.',
        'The line that starts with “Delete from” asks first, then removes the listing from the marketplace. The pair stays in pre-sell stock.',
        '“Copy listing id” and the line that starts with “Re-read from” change nothing on the marketplace.',
        '“✎ Edit prices” on a card opens a box to set one price for every open listing of that size.',
        'The “⋯” menu of a pair does the same for both platforms: “Switch both on”, “Switch both off”, and “Delete both” or “Delete listing”.'],
      tip: 'A pill that says “(—)” means the pair has no listing on that platform. List it from the “Stock” tab.' },

    /* --------------------------------- Sales --------------------------------- */
    sales_load_error: { tone: 'stop', title: 'The sales were not loaded.',
      why: 'The red message says why. No sale is shown.',
      steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
    sales_loading: { tone: 'ok', title: 'The page is loading the sales.',
      why: 'It reads the pre-sell sales for the dates and the SKU that are set.',
      steps: ['Wait until the sales appear.'] },
    sales_error: { tone: 'stop', title: 'The last step on this tab did not work.',
      why: 'The red message says what could not be read or saved. The table under it may be older than the message.',
      steps: ['Read the red message.', 'The message goes away the next time the sales are read without a problem.'] },
    sales_empty_filters: { tone: 'ok', title: 'No sale matches the dates and the SKU.',
      why: 'The list shows only the sales of the days and the SKU that are set above it. The days are in EST.',
      steps: ['Press “All dates” to drop the two dates.', 'Clear the SKU box.'] },
    sales_empty: { tone: 'ok', title: 'No pre-sell pair has sold yet.',
      why: 'A sale appears here after the server has seen it on Alias or StockX.',
      steps: ['Come back after a pair has sold.', 'Nothing has to be pressed on this tab for a sale to be recorded.'] },
    sales_capped: { tone: 'warn', title: 'This list shows up to the newest 300 sales.',
      why: 'With no date and no SKU set, one read takes 300 sales at most. Older ones may be missing, and the totals count only what is shown.',
      steps: ['Set a From date and a To date to see every sale of that period. The days are in EST.', 'Or type a SKU in the SKU box.', 'The PDF and the CSV follow the same dates and SKU.'] },
    sales_no_cost: { tone: 'warn', title: 'Some sales have no cost.',
      why: 'The line under the totals says how many sales have no cost, and why. The net counts only the sales that have a cost.',
      steps: ['Open the “Stock” tab and press “✎ Cost & shipment” on that shoe.', 'Type the shelf price and save. The cost of its sales is then worked out from it.', 'A star next to a payout means it was estimated from the default fee.'] },

    /* -------------------------------- History -------------------------------- */
    history_load_error: { tone: 'stop', title: 'The history was not loaded.',
      why: 'The red message says why. No entry is shown.',
      steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
    history_loading: { tone: 'ok', title: 'The page is loading the history.',
      why: 'It reads every time pairs were entered, for the dates and the SKU that are set.',
      steps: ['Wait until the entries appear.'] },
    history_error: { tone: 'stop', title: 'The history could not be read again.',
      why: 'The red message says why. The entries under it may be older than the message.',
      steps: ['Read the red message.', 'The message goes away the next time the history is read without a problem.'] },
    history_empty_filters: { tone: 'ok', title: 'No entry matches the filters.',
      why: 'The list shows only the entries of the days, the SKU and the person that are set above it. The days are in EST.',
      steps: ['Press “All dates” to drop the two dates.', 'Clear the SKU box.', 'When the “Entered by” box is shown, set it to “Everyone”.'] },
    history_empty: { tone: 'ok', title: 'No pairs were entered yet.',
      why: 'An entry is written each time pairs are listed from “List new”, and each time the pairs of a size are raised on the “Stock” tab.',
      steps: ['Press “List new” to list the first pairs.'] },
    history_missing: { tone: 'warn', title: 'Some pairs of an entry are still not listed.',
      why: `An entry with a red block has listings that failed when the pairs were entered, and the size is still short on that platform now. ${LIVE}`,
      steps: ['Read the red block: the platform, the sizes and the line “Why”.', 'When it says it timed out, look on the marketplace first. The listing may have been made there.',
        'Press the button that starts with “↻ Retry”. It lists the missing pairs on that platform AT ONCE, at the price of that entry, live or switched off as that entry was. It does not ask again.',
        'A line under the block then says how many were listed, or why not.'],
      tip: 'Retry never adds pairs to stock. It lists only what the size is still missing on that platform.' },
    history: { tone: 'ok', title: 'This is the record of every time pairs were entered.',
      why: 'One card is one entry: the day and time in EST, who entered it, the shoes, the sizes with their pairs, and the prices at that moment. Later price changes, sales and deletions do not change a card.',
      steps: ['Set the two dates or type a SKU to narrow the list. The days are in EST.', 'Press “⬇ PDF” or “⬇ CSV” to save the entries of those dates and that SKU as a file.',
        'A card marked “rebuilt” is from before the history started. It was worked out from the listing records.', 'Reading this tab changes nothing on Alias or StockX.'],
      tip: 'Without a date or a SKU the page reads the newest entries only, so very old ones may be missing. Set dates to see a period in full.' },
  };
}

/* ---- the texts whose words differ by reader ---- */
const STAFF_ONLY = {
  stock_ticked: { tone: 'ok', title: 'Sizes are ticked for a box.',
    why: 'The bar above the table counts the ticked sizes. It is for a shipment where you know which boxes hold these sizes, but not how many pairs are in each box.',
    steps: ['Press “📦 In boxes (count unknown)…” and tick the boxes in the box that opens.', 'Press “clear” to untick every size.', 'This changes our own records only. Nothing is sent to Alias or StockX.'] },
  stock: { tone: 'ok', title: 'This is the pre-sell stock, size by size.',
    why: `One row is one shoe and size: the pairs we have, how many sold, how many are left, the cost, and what is live on each platform. ${LIVE}`,
    steps: ['“Pairs…” changes how many pairs the size has. It cannot go under the pairs sold. When you LOWER it and save, the listings beyond the pairs left are taken down on Alias and StockX.',
      '“✎ Cost & shipment” changes the cost, the supplier, the purchase order, the tracking numbers and the in-transit details. Those are our own records only.',
      'When “📦 Boxes” is shown, it opens which boxes of the order each size is in. That is our own record too.',
      'Tick sizes to use “📦 In boxes (count unknown)…”.',
      'When a row has a chip with a supplier’s name, that supplier listed the size from their own page. PH or an admin can press “take over” to make it the team’s. The supplier then no longer sees it.',
      'Press “⬇ PDF” or “⬇ CSV” to save the stock as a file.'],
    tip: 'A chip “🚚 In transit” means the pairs are still on their way. No listing is deleted when they are received. A listing comes down when PH lists an arrived pair on that platform.' },
  sales: { tone: 'ok', title: 'These are the pre-sell pairs that sold.',
    why: 'One row is one sale on Alias or StockX: when, the shoe and size, the price, the payout, the cost, the net and the order number. This tab only shows sales. Nothing on it changes a listing.',
    steps: ['Set the two dates or type a SKU to narrow the list. The totals follow. The days are in EST.', 'Press “⬇ PDF” or “⬇ CSV” to save those sales as a file.', 'Tap an order number to copy it.',
      'The column “Telegram” says “Sent” when the sale was posted to the pre-sell group, and “Not sent” when the post failed.',
      'The tick box “Also alert regular Alias + StockX sales (testing).” at the top can be changed by an admin only. It changes which sales are posted, not the sales.'] },

  /* ---- ⚔ Compete ---- */
  compete_load_error: { tone: 'stop', title: 'The competition settings were not loaded.',
    why: 'The red message says why. No switch is shown, so nothing can be changed from here yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  compete_loading: { tone: 'ok', title: 'The page is loading the competition settings.',
    why: 'It reads the switches, each shoe and size, and the last price changes.',
    steps: ['Wait until the switches appear.'] },
  compete_error: { tone: 'stop', title: 'The last change was not saved.',
    why: 'The red message says why. The switches show what is saved now.',
    steps: ['Read the red message.', 'When it says a pass is already running, wait a minute.', 'Otherwise make the change again.'] },
  compete_not_here: { tone: 'warn', title: 'This server does not move prices.',
    why: 'The line next to “▶ Run now” says that only the live server moves prices. The switches can still be changed here, and they are saved.',
    steps: ['Use the live site to run a check or to see prices move.', 'A switch changed here is saved in the database that this server uses.'] },
  compete_on: { tone: 'ok', title: 'Market competition is ON: prices change by themselves.',
    why: `${LIVE} While the first switch is ON, the server checks the market on its own and changes the price of LIVE listings on Alias and StockX for every size that takes part. Nobody has to press anything for that.`,
    steps: ['Read the rules in the grey text: a price goes down to the lowest ask or $1 under it, never more than $5 under the price we set, and it follows the market up.',
      'Untick the first switch to stop prices from following the market. The shoes and sizes keep their settings.', '“All shoes” sets every shoe that has no setting of its own. Each shoe has “Follow all”, “On” and “Off”, and each size has “Shoe”, “On” and “Off”.',
      'Every one of these switches is saved the moment you press it. It does not ask again.', '“▶ Run now” starts a check now, without waiting for the next one. Prices on Alias and StockX can change within minutes.',
      'Press the button with the words “Price changes” to see what was changed, and when.'],
    tip: 'To change a price by hand, do it on the “Listings” tab of this page. That price becomes the new “price we set”.' },
  compete_lock: { tone: 'ok', title: 'The price lock is ON, and market competition is OFF.',
    why: `${LIVE} While “🔒 Lock pre-sell prices” is ON, a price that was changed outside this app is put back at the next check, for every live size. Prices do not follow the market while the first switch is OFF.`,
    steps: ['Change prices on the “Listings” tab of this page, so that the lock holds the new price.', 'Untick the lock switch to stop prices from being put back.', 'Tick the first switch only when prices should follow the market by themselves.',
      'Every switch is saved the moment you press it. It does not ask again.'] },
  compete_empty: { tone: 'ok', title: 'No shoe is listed yet.',
    why: 'A shoe appears here once it has pairs in pre-sell stock.',
    steps: ['Press “List new” to list the first pairs.', 'The switches at the top can still be set. They are saved the moment you press them.'] },
  compete_off: { tone: 'ok', title: 'Market competition and the price lock are OFF.',
    why: `No price is changed by the server while both switches at the top are OFF. ${LIVE} Ticking the first switch lets the server change the price of live listings on Alias and StockX by itself.`,
    steps: ['Read the rules in the grey text before you tick anything.', 'Set which shoes and sizes take part first: “All shoes”, then each shoe and each size.',
      'Tick the first switch to start. It is saved the moment you press it, and prices move from the next check on.', 'Tick “🔒 Lock pre-sell prices” to have a price that was changed outside this app put back.'] },

  /* ---- 📦 Fulfill ---- */
  fulfill_load_error: { tone: 'stop', title: 'The orders were not loaded.',
    why: 'The red message says why. No order is shown.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  fulfill_loading: { tone: 'ok', title: 'The page is loading the orders.',
    why: 'It reads our record of the pre-sell orders with the status that is picked.',
    steps: ['Wait until the orders appear.'] },
  fulfill_error: { tone: 'stop', title: 'The last step on this tab did not work.',
    why: 'The red message says what was not done: a file that was not built, a mark that was not saved, or a status check that failed.',
    steps: ['Read the red message.', 'When it says too many labels, search or filter first. One file holds 300 labels at most.', 'When no label could be downloaded, press “↻ Check status now” and try again.', 'The message goes away the next time the orders are read without a problem.'] },
  fulfill_empty_filters: { tone: 'ok', title: 'No order matches the filters.',
    why: 'The search, the platform, and the coloured buttons under the bar narrow the list.',
    steps: ['Clear the search box.', 'Set the platform to “Both”.', 'Press the coloured button that is switched on once more to switch it off.'] },
  fulfill_empty: { tone: 'ok', title: 'No pre-sell order is waiting to ship.',
    why: 'No order in our records is waiting to ship.',
    steps: ['Press “↻ Check status now” to read the open orders from Alias and StockX again.', 'Press “Shipped” or “Cancelled” to see the orders that are finished.'] },
  fulfill_none: { tone: 'ok', title: 'No order has this status.',
    why: 'The list shows the orders of the status picked in the bar.',
    steps: ['Press “To ship” to see the orders that still have to go out.'] },
  fulfill_ticked: { tone: 'ok', title: 'Orders are ticked.',
    why: 'While orders are ticked, the label files hold only the ticked orders, and the two “Mark” buttons in the bar act on them.',
    steps: ['Press a labels PDF button to get the labels of the ticked orders in one file.', 'Press the button that starts with “🖨 Mark” or “📦 Mark” to note that they are printed or packed. These notes are our own and send nothing to Alias or StockX.',
      'Press the button that starts with “Clear” to untick them all.'],
    tip: 'When a StockX labels PDF is built, the app asks StockX for the shipping document of each order that has none yet, and StockX then shows that order as Packed.' },
  fulfill_late: { tone: 'stop', title: 'Some orders are past their ship-by time.',
    why: 'The red number “late” counts them. An order that is not handed to UPS by its ship-by time can be cancelled by the platform.',
    steps: ['The most urgent orders are at the top. A late one has its “Ship by” line in red.', 'Read where the pair is on the order: set aside, on the shelf, in transit, or to be sourced.',
      'When “🏷 Label” is shown on the order, press it to open the label. Print it, pack the pair and hand it to UPS.', 'Press “🖨 Mark printed” and “📦 Mark packed” as you go. These are our own notes.'] },
  fulfill_to_ship: { tone: 'ok', title: 'These are the pre-sell orders still to ship.',
    why: 'Alias and StockX make the UPS label when a pair sells. One card is one shoe and size, with each order under it: the platform, the order number, where the pair is, and the ship-by time.',
    steps: ['Press “🖨 Pick list PDF” or “⬇ CSV” to get the list of what is shown as a file. That only makes a file.', 'Press a labels PDF button to get every label on screen in one file, or tick orders first to get only those. Downloading marks those orders printed here.',
      'When a StockX labels PDF is built, the app asks StockX for the shipping document of each order that has none yet, and StockX then shows that order as Packed.',
      '“🖨 Mark printed” and “📦 Mark packed” are our own notes. They send nothing to Alias or StockX, and “×” takes a note back.',
      '“↻ Check status now” reads the open orders from Alias and StockX again. It only reads.', 'An order leaves this list once a status check reads from the platform that it is shipped or cancelled.'] },
  fulfill_closed: { tone: 'ok', title: 'These orders are shipped or cancelled.',
    why: 'They need nothing more from the warehouse. The line on each order says what the platform reported, and when we saw it.',
    steps: ['Type in the search box to find an order by SKU, name, order number or tracking number.', 'Press “To ship” to go back to the orders that still have to go out.'],
    tip: 'This list shows up to 500 orders, so some may be missing. Search to find one.' },
  fulfill_unknown: { tone: 'warn', title: 'These orders can no longer be read from the platform.',
    why: 'They are old sales whose status was never read, and the platform no longer returns them. We do not know whether they shipped.',
    steps: ['Check such an order on Alias or StockX itself by its order number.', 'Press “To ship” to go back to the orders that still have to go out.'] },
};

const SUPPLIER_ONLY = {
  stock: { tone: 'ok', title: 'This is your pre-sell stock, size by size.',
    why: `One row is one shoe and size that you listed: the pairs, how many sold, how many are left, the cost, and what is live on each platform. ${LIVE}`,
    steps: ['“Pairs…” changes how many pairs the size has. It cannot go under the pairs sold. When you LOWER it and save, the listings beyond the pairs left are taken down on Alias and StockX.',
      '“✎ Cost & shipment” changes the cost, the purchase order, the tracking numbers and the in-transit details. Those are records only.',
      'Press “⬇ PDF” or “⬇ CSV” to save your stock as a file.'],
    tip: 'A chip “🚚 In transit” means the pairs are still on their way to us.' },
  sales: { tone: 'ok', title: 'These are your pre-sell pairs that sold.',
    why: 'One row is one sale on Alias or StockX: when, the shoe and size, the price, the payout, the cost, the net and the order number. This tab only shows sales. Nothing on it changes a listing.',
    steps: ['Set the two dates or type a SKU to narrow the list. The totals follow. The days are in EST.', 'Press “⬇ PDF” or “⬇ CSV” to save those sales as a file.', 'Tap an order number to copy it.'] },
};

export const PRESELL_LISTINGS_HELP = { ...common(false), ...STAFF_ONLY };
export const PRESELL_LISTINGS_SUPPLIER_HELP = { ...common(true), ...SUPPLIER_ONLY };

/**
 * Which text fits the screen. Per tab, in this order: what the person is DOING (camera,
 * paste box), a read that failed or is running, a red message, the exact reason a list is
 * empty, things to do now, then the ordinary state. A supplier never gets a team-only key.
 *   s = { tab, sup, ...the facts the tab on screen reported (useGuideFacts) }
 */
export function presellListingsHelpKey(s = {}) {
  const tab = s.sup && (s.tab === 'compete' || s.tab === 'fulfill') ? 'new' : s.tab || 'new';
  if (tab === 'new') {
    if (s.camera) return 'new_camera';
    if (s.paste) return 'new_paste';
    if (s.error) return 'new_error';
    if (s.codeCheck) return 'new_code_check';
    if (s.open) return s.problem ? 'new_cart_problem' : 'new_cart';
    if (s.stuck) return 'new_not_listed';
    return s.product ? 'new_product' : 'new_start';
  }
  if (!s.loaded) return `${tab}_${s.error ? 'load_error' : 'loading'}`;
  if (tab === 'stock') {
    if (s.error) return 'stock_error';
    if (!s.rows) return s.q ? 'stock_empty_search' : s.dates ? 'stock_empty_dates' : 'stock_empty';
    if (s.ticked && !s.sup) return 'stock_ticked';
    if (s.capped) return 'stock_capped';
    if (s.short) return 'stock_short';
    return s.noCost ? 'stock_no_cost' : 'stock';
  }
  if (tab === 'listings') {
    if (s.rechecking) return 'listings_rechecking';
    if (s.error) return 'listings_error';
    if (!s.rows) return s.q ? 'listings_empty_search' : 'listings_empty';
    if (s.capped) return 'listings_capped';
    if (s.view === 'sold' || s.view === 'deleted') return 'listings_closed';
    return s.problems ? 'listings_problem' : 'listings';
  }
  if (tab === 'sales') {
    if (s.error) return 'sales_error';
    if (!s.rows) return s.filters ? 'sales_empty_filters' : 'sales_empty';
    if (s.capped) return 'sales_capped';
    return s.noCost ? 'sales_no_cost' : 'sales';
  }
  if (tab === 'history') {
    if (s.error) return 'history_error';
    if (!s.rows) return s.filters ? 'history_empty_filters' : 'history_empty';
    return s.missing ? 'history_missing' : 'history';
  }
  if (tab === 'compete') {
    if (s.error) return 'compete_error';
    if (!s.here) return 'compete_not_here';
    if (s.master) return 'compete_on';
    if (s.lock) return 'compete_lock';
    return s.rows ? 'compete_off' : 'compete_empty';
  }
  // 📦 Fulfill
  if (s.error) return 'fulfill_error';
  if (!s.rows) return s.filters ? 'fulfill_empty_filters' : s.view === 'to_ship' || !s.view ? 'fulfill_empty' : 'fulfill_none';
  if (s.view === 'unknown') return 'fulfill_unknown';
  if (s.view === 'shipped' || s.view === 'cancelled') return 'fulfill_closed';
  if (s.ticked) return 'fulfill_ticked';
  return s.late ? 'fulfill_late' : 'fulfill_to_ship';
}

/* ------------------------------- the tour ------------------------------- */
const P = {
  tabs: { sel: '[data-guide="pl-tabs"]', hl: 'The tabs', title: 'These are the parts of this page.', points: ['“List new” is where pairs are listed.', '“Stock” is the pairs of each size.', '“Listings” is every listing on Alias and StockX.', '“Sales” is what sold, and “🕘 History” is every time pairs were entered.'] },
  error: { sel: '[data-testid="pl-error"]', hl: 'The red message', title: 'This message says what did not work.', points: ['Read it to the end before you go on.'] },
  retry: { sel: '[data-testid="pl-load-failed"]', hl: 'Try again', title: 'This reads the tab again.', points: ['Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="pl-loading"]', hl: 'Loading', title: 'The tab is being read.', points: ['Wait until this line is replaced by the list.'] },
  empty: { sel: '[data-testid="pl-empty"]', hl: 'The empty list', title: 'This line says why nothing is shown.', points: ['Change the search, the dates or the status above it to see other rows.'] },

  scan: { sel: '[data-guide="pl-scan"]', hl: 'The scan box', title: 'This finds the shoe.', points: ['Scan the barcode of a box, or type a style code and press “Find”.', '“Camera” scans with the camera of this device.', '“📋 Paste message” adds many sizes from a message.', 'Finding a shoe lists nothing.'] },
  camera: { sel: '.scanner', hl: 'The camera', title: 'The camera reads the barcode.', points: ['Hold the barcode of the box in front of it.', 'Press “Close camera” to stop.'] },
  paste: { sel: '.ap-paste', hl: 'The pasted message', title: 'This reads a message into sizes and pairs.', points: ['Paste the message in the big box.', 'The preview under it shows what was understood.', 'The button that starts with “Add” puts those sizes in the list. That lists nothing yet.'] },
  product: { sel: '.ap-product', hl: 'The shoe that was found', title: 'This is the shoe that pairs are added for.', points: ['Check the name, the photo and the style code against the box.', 'Tap a size to add one pair of it to the list.'] },
  codeCheck: { sel: '.alias-check', hl: 'The style code check', title: 'Answer this before you pick sizes.', points: ['Read the style code on the box label.', 'Press the button that starts with “✓ Box says” when it is the same, or “Box says a different code” when it is not.'] },
  cost: { sel: '.ap-cost', hl: 'Cost and where the pairs come from', title: 'These are for our records.', points: ['The preset and the shelf price give the cost of each pair.', 'The purchase order and the tracking numbers say which shipment the pairs are in.', 'Nothing in this part is sent to Alias or StockX.'] },
  bulk: { sel: '.ap-bulk', hl: 'One price for every line', title: 'These set the prices of the whole list.', points: ['Type a price and press “Apply” to put it on every line of that platform.', 'The market buttons under it set each size to its own market number, when that number was loaded.', 'This fills in prices once. It sends nothing.'] },
  line: { sel: '.ap-cart-line', hl: 'One line of the list', title: 'One line is one shoe and size.', points: ['“Pairs” is how many pairs of this size are listed.', 'Tick Alias, StockX or both, and give each ticked platform a price.', 'Tap a market number to use it as the price.', 'When a red line is under the size, a listing of the last run failed. Those pairs are already in stock.', '“×” takes the line off this list.'] },
  goLive: { sel: '[data-guide="pl-go-live"]', hl: 'Go live now', title: 'This decides whether buyers can purchase at once.', points: ['Ticked, the listings go live as soon as they are made.', 'Unticked, they are made switched off. Switch them on later from the “Listings” tab.'] },
  transit: { sel: '[data-guide="pl-in-transit"]', hl: 'In transit', title: 'Tick this for pairs that are still on their way.', points: ['The pairs are listed now and counted in when the warehouse receives them.', 'No listing is deleted at receiving.'] },
  go: { sel: '[data-guide="pl-list-go"]', hl: 'The list button', title: 'This lists the pairs on the live accounts.', points: ['The button that starts with “List” opens a box that asks you to confirm.', 'After you confirm there, the pairs are added to pre-sell stock and listed on Alias, on StockX or on both.', '“Clear” empties this list. When it has more than one line it asks first.'] },

  stockBar: { sel: '.ap-stockbar', hl: 'Search, fill and report', title: 'These work on the whole stock list.', points: ['The search box narrows the list.', '“＋ Fill missing listings” opens a box that lists what every size shown is short of, on one platform.', 'The two dates narrow the list, and “⬇ PDF” and “⬇ CSV” save it as a file.'] },
  tickBar: { sel: '.ap-tickbar', hl: 'The ticked sizes', title: 'These sizes are ticked.', points: ['“📦 In boxes (count unknown)…” says which boxes hold them.', '“clear” unticks them.'] },
  noCost: { sel: '[data-guide="pl-no-cost"]', hl: 'Sizes without a cost', title: 'This counts the sizes that have no cost.', points: ['Press “✎ Cost & shipment” on such a size to add it.'] },
  stockTable: { sel: '.ap-tablewrap', hl: 'The stock table', title: 'One row is one shoe and size.', points: ['“Pairs” is how many pairs the size has, sold ones included. “Left” is pairs less sold.', 'The Alias and StockX columns say how many listings are live, and how many others are open.', 'When a size is short on a platform, a button that starts with “List” is shown in that column.'] },
  listMore: { sel: '.ap-list-more', hl: 'The “List” button of a size', title: 'This lists the pairs that have no listing on that platform.', points: ['It opens a box that asks for the price and whether to go live.', 'The pairs are listed on that platform when you press the list button in that box.', 'It never adds pairs to stock.'] },
  stockActions: { sel: '[data-guide="pl-stock-actions"]', hl: 'The buttons of a size', title: 'These act on this size.', points: ['When “↺ Restore” is shown, it opens a box that lists every short size of this shoe that is shown in the Stock table, on both platforms. Clear the search box and the two dates first to see every size.', '“✎ Cost & shipment” changes our records only.', '“Pairs…” changes how many pairs the size has. Lowering it takes listings down on the marketplaces when you save.'] },

  listBar: { sel: '[data-guide="pl-listings-bar"]', hl: 'Platform, status and search', title: 'These pick which listings are shown.', points: ['“Both”, “Alias” and “StockX” pick the platform.', '“Open” is every listing that is not sold and not deleted. The other buttons are one status each: “Live”, “Not live”, “Pending”, “Sold” and “Deleted”.', 'The search reads the SKU, the name and the listing id.', 'The button that starts with “↻ Re-check pending” reads every pending listing from its marketplace again. It only reads.'] },
  group: { sel: '.ap-group-head', hl: 'One shoe and size', title: 'One card is one shoe and size.', points: ['The number on the right is how many pairs it has.', 'Each platform line says how many listings are ON, PENDING or OFF, and “—” counts pairs with no listing there.', 'Tap the card to open its pairs.'] },
  groupBar: { sel: '.ap-group-bar', hl: 'Edit prices', title: 'This sets one price for the whole size.', points: ['“✎ Edit prices” opens a box. The new prices are sent to the marketplace when you save there.', 'It is off when the size has no open listing.'] },
  pairs: { sel: '.ap-group-pairs', hl: 'The pairs of this size', title: 'One line is one pair.', points: ['Each pair has a pill for StockX and a pill for Alias, with the price under it.', 'Press a pill to open the menu of that listing. “Go live” and “Switch off” act on the marketplace at once.', 'The “⋯” menu does both platforms of the pair together.', 'A red line under a pair is the reason its last step failed.'] },
  report: { sel: '.ap-report', hl: 'The report', title: 'This saves what the tab shows as a file.', points: ['Set the two dates to pick the period. The days are in EST.', '“⬇ PDF” and “⬇ CSV” read the list again and save it.', 'Making a file changes nothing.'] },

  salesAlerts: { sel: '[data-guide="pl-sales-alerts"]', hl: 'The alert switch', title: 'This is about which sales are posted to the group.', points: ['Only an admin can change the tick box.', 'It does not change any sale or listing.'] },
  salesTot: { sel: '.ap-sales-tot', hl: 'The totals', title: 'These add up what is shown.', points: ['They count only the rows in the list under them.'] },
  salesWhy: { sel: '.ap-nocost-why', hl: 'Sales without a cost', title: 'This says why some sales have no cost.', points: ['Add the shelf price under “✎ Cost & shipment” on the “Stock” tab.'] },
  salesTable: { sel: '.ap-tablewrap', hl: 'The sales', title: 'One row is one sale.', points: ['“Payout” is what the platform pays. A star means it was estimated.', '“Net” is the payout less the cost, when a cost is known.', 'Tap an order number to copy it.'] },

  histRun: { sel: '.ap-hist-run', hl: 'One entry', title: 'One card is one time pairs were entered.', points: ['The top line has the day and time in EST, who entered it, and the pairs and shoes.', 'Each shoe shows its sizes as size × pairs, and the price on each platform.'] },
  histFail: { sel: '.ap-hist-fail', hl: 'What did not list', title: 'This block names listings that failed.', points: ['It says the platform, the sizes and why.', 'When the size is still short, a button that starts with “↻ Retry” is shown. It lists the missing pairs on that platform at once.', 'A green line says that nothing is left to retry.'] },

  compSwitches: { sel: '.ap-comp-master', hl: 'The main switch', title: 'This switch turns market competition on or off.', points: ['While it is ON, the server changes the price of live listings on Alias and StockX by itself.', 'It is saved the moment you press it.'] },
  compRules: { sel: '.ap-comp-rules', hl: 'The rules', title: 'This is how a price is moved.', points: ['Read it before you switch anything on.'] },
  compAll: { sel: '.ap-comp-all', hl: 'All shoes', title: 'This sets every shoe that has no setting of its own.', points: ['The two buttons next to it pick the mode: “Undercut $1” or “Match lowest ask”.'] },
  compRun: { sel: '[data-guide="pl-comp-run"]', hl: 'Run now', title: 'This starts a check now.', points: ['When it can be pressed, “▶ Run now” checks the market and moves prices without waiting for the next check.', 'A line next to it says so when this server does not move prices.'] },
  compShoe: { sel: '.ap-comp-bar', hl: 'The setting of one shoe', title: 'This sets one shoe.', points: ['“Follow all” uses the “All shoes” setting. “On” and “Off” set this shoe on its own.', 'Tap the shoe above it to set each size.', 'Each press is saved at once.'] },

  ffBar: { sel: '.ff-bar', hl: 'Status, search and files', title: 'These pick the orders and make the pick list.', points: ['“To ship”, “Shipped” and “Cancelled” pick the status.', '“↻ Check status now” reads the open orders from Alias and StockX again. It only reads.', 'When “🖨 Pick list PDF” is shown, it saves the orders on screen as a list to pull from.'] },
  ffLabels: { sel: '.ff-platbar', hl: 'Platform and labels', title: 'These make the label files.', points: ['“Both”, “Alias” and “StockX” pick the platform.', 'When the orders to ship are shown, a labels PDF button puts the labels in one file and marks those orders printed here.', 'When a StockX labels PDF is built, StockX shows the orders it gave a shipping document for as Packed.'] },
  ffTot: { sel: '.ff-tot', hl: 'Where the pairs are', title: 'These count the orders to ship.', points: ['“late” is past the ship-by time.', 'Each coloured button shows only the orders whose pair is in that place. Press it again to show all.'] },
  ffGroup: { sel: '.ff-group', hl: 'One shoe and size', title: 'These orders are for the same shoe and size.', points: ['Each line under the heading is one order.', 'It has the platform, the order number, the ship-by time, the tracking number and the label, when the platform gave one.', 'On an order to ship, “🖨 Mark printed” and “📦 Mark packed” are our own notes.'] },
};

const TOURS = {
  new_camera: ['camera'],
  new_paste: ['paste', 'scan'],
  new_error: ['error', 'scan', 'line'],
  new_code_check: ['codeCheck', 'product'],
  new_not_listed: ['line', 'tabs'],
  new_cart_problem: ['line', 'bulk', 'go'],
  new_cart: ['line', 'cost', 'bulk', 'goLive', 'transit', 'go'],
  new_product: ['product', 'scan'],
  new_start: ['scan', 'tabs'],
  stock_load_error: ['error', 'retry'],
  stock_loading: ['loading'],
  stock_error: ['error', 'stockTable'],
  stock_empty_search: ['stockBar', 'empty'],
  stock_empty_dates: ['report', 'empty'],
  stock_empty: ['empty', 'tabs'],
  stock_ticked: ['tickBar', 'stockTable'],
  stock_capped: ['stockBar', 'stockTable'],
  stock_short: ['listMore', 'stockActions', 'stockBar'],
  stock_no_cost: ['noCost', 'stockActions'],
  stock: ['stockTable', 'stockActions', 'stockBar'],
  listings_load_error: ['error', 'retry'],
  listings_loading: ['loading'],
  listings_rechecking: ['listBar'],
  listings_error: ['error', 'group', 'pairs'],
  listings_empty_search: ['listBar', 'empty'],
  listings_empty: ['listBar', 'empty'],
  listings_capped: ['listBar', 'group'],
  listings_problem: ['group', 'pairs', 'listBar'],
  listings_closed: ['group', 'pairs', 'listBar'],
  listings: ['listBar', 'group', 'groupBar', 'pairs', 'report'],
  sales_load_error: ['error', 'retry'],
  sales_loading: ['loading'],
  sales_error: ['error', 'salesTable'],
  sales_empty_filters: ['report', 'empty'],
  sales_empty: ['empty'],
  sales_capped: ['report', 'salesTot'],
  sales_no_cost: ['salesWhy', 'salesTot', 'salesTable'],
  sales: ['report', 'salesTot', 'salesTable', 'salesAlerts'],
  history_load_error: ['error', 'retry'],
  history_loading: ['loading'],
  history_error: ['error', 'histRun'],
  history_empty_filters: ['report', 'empty'],
  history_empty: ['empty', 'tabs'],
  history_missing: ['histFail', 'histRun'],
  history: ['report', 'histRun'],
  compete_load_error: ['error', 'retry'],
  compete_loading: ['loading'],
  compete_error: ['error', 'compSwitches'],
  compete_not_here: ['compRun', 'compSwitches'],
  compete_on: ['compSwitches', 'compRules', 'compAll', 'compRun', 'compShoe'],
  compete_lock: ['compSwitches', 'compRules', 'compRun'],
  compete_empty: ['compSwitches', 'empty'],
  compete_off: ['compSwitches', 'compRules', 'compAll', 'compShoe'],
  fulfill_load_error: ['error', 'retry'],
  fulfill_loading: ['loading'],
  fulfill_error: ['error', 'ffBar'],
  fulfill_empty_filters: ['ffBar', 'ffLabels', 'empty'],
  fulfill_empty: ['empty', 'ffBar'],
  fulfill_none: ['empty', 'ffBar'],
  fulfill_ticked: ['ffLabels', 'ffGroup'],
  fulfill_late: ['ffTot', 'ffGroup', 'ffLabels'],
  fulfill_to_ship: ['ffBar', 'ffLabels', 'ffTot', 'ffGroup'],
  fulfill_closed: ['ffBar', 'ffGroup'],
  fulfill_unknown: ['ffBar', 'ffGroup'],
};

// The supplier's page has no “⚔ Compete” and no “📦 Fulfill”, and the parts that exist only
// for the team are never in its tour.
const TEAM_PARTS = new Set(['tickBar', 'salesAlerts']);
const SUPPLIER_P = {
  ...P,
  cost: { ...P.cost, title: 'These are for the records.', points: ['The preset and the shelf price give the cost of each pair.', 'The purchase order and the tracking numbers say which shipment the pairs are in.', 'Nothing in this part is sent to Alias or StockX.'] },
  stockActions: { ...P.stockActions, points: ['When “↺ Restore” is shown, it opens a box that lists every short size of this shoe that is shown in the Stock table, on both platforms. Clear the search box and the two dates first to see every size.', '“✎ Cost & shipment” changes records only.', '“Pairs…” changes how many pairs the size has. Lowering it takes listings down on the marketplaces when you save.'] },
};

export function presellListingsTour(key) {
  return (TOURS[PRESELL_LISTINGS_HELP[key] ? key : 'new_start']).map((p) => P[p]);
}
export function presellListingsSupplierTour(key) {
  return (TOURS[PRESELL_LISTINGS_SUPPLIER_HELP[key] ? key : 'new_start']).filter((p) => !TEAM_PARTS.has(p)).map((p) => SUPPLIER_P[p]);
}
