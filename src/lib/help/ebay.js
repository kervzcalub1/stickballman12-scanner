// The "?" guide on the eBay page (site-wide guide, docs/context/page-guide.md): the shell
// (account, pull, tab strip, All listings, Not in Shopify — end, Ended) and three of its tabs:
// Orders, Sales report and Coupons. The Reprice and Sync tabs mount their OWN guide inside the
// tab, so the shell's "?" is not drawn with them. Shown by src/components/PageGuide.jsx:
//   `ebayHelpKey(state)` turns what the screen shows into ONE key,
//   `ebayHelpFor(reader)[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `ebayTourFor(reader)(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ebay-listings.md, ebay-orders.md,
// ebay-coupons.md and ebay-packing-slips.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS PAGE TALKS TO A LIVE eBay SELLER ACCOUNT. Each text says whether a button changes
// something ON eBay (ending a listing, making / pausing / deleting a coupon), only READS from
// eBay (pull, sync, packing slips, the sales report), or only changes OUR records (the slip
// settings).
//
// THREE READERS, ONE HELP OBJECT EACH ("Every situation" lists every key of the object):
//   admin    an admin: every tab, "Connect eBay" / "Disconnect" / "Connect eBay again";
//   connect  not an admin, holds "Connect integrations": the connect buttons, no Sales report;
//   ph       the PH team without it: no connect button, no Sales report.

const build = (reader) => {
  const admin = reader === 'admin';
  const can = reader !== 'ph';   // has the connect buttons
  const again = can
    ? 'Press “Connect eBay again”, sign in to eBay as the seller account and approve. eBay sends you back to this page.'
    : 'Ask an admin to open this page and press “Connect eBay again”. You do not have that button.';
  const H = {
    // ---- the page itself ----
    page_error: { tone: 'stop', title: 'The eBay page was not loaded.',
      why: 'The red message says why. Nothing about the eBay account or its listings is shown yet.',
      steps: ['Press “↻ Try again” in the red message.', 'If it fails again, check the connection of this device and press it once more.'] },
    page_loading: { tone: 'ok', title: 'The page is loading.',
      why: 'It reads whether the eBay account is connected, and the listings the last pull saw.',
      steps: ['Wait until the account card says how the account stands.'] },
    page_stale: { tone: 'warn', title: 'The page could not be read again.',
      why: 'The red message at the top says why. What is shown under it is from the last time the page was read, so it may be old.',
      steps: ['Press “↻ Try again” in the red message.', 'Do not rely on the numbers on this page until the red message is gone.'] },
    error: { tone: 'stop', title: 'The last step was refused.',
      why: 'The red message at the top says what was refused, and why.',
      steps: ['Read the red message.', 'When it says somebody is pulling from eBay right now, wait until that pull is finished.',
        can ? 'When it says eBay is not connected, or the approval has ended, connect the account again from the “eBay account” card.'
          : 'When it says eBay is not connected, or the approval has ended, ask an admin to connect the account again.',] },
    not_set_up: { tone: 'stop', title: 'eBay is not set up on this server.',
      why: 'The server does not hold the keys it needs to talk to eBay, so nothing can be connected, pulled or changed from this page.',
      steps: [can ? 'When the “eBay account” card names what is missing, pass that on to the person who looks after the server.' : 'Tell an admin that the “eBay account” card says eBay is not set up.'] },
    not_connected: { tone: 'warn', title: 'The eBay account is not connected.',
      why: 'This app has no approval from the eBay seller account, so it cannot read listings, orders or coupons, and it cannot change anything on eBay.',
      steps: can
        ? ['Press “Connect eBay”. eBay’s own sign-in page opens.', 'Sign in as the seller account and press Agree. eBay sends you back to this page.',
          'Then press “↻ Pull listings from eBay” to read what is live.', 'When “Connect eBay” is off and a red line next to it names a missing key, tell the person who looks after the server.']
        : ['Ask an admin to open this page and connect the eBay account. You do not have that button.', 'Open this page again after they have done it.'],
      tip: 'When a list is still shown under the card, it is what the last pull saw before the account was disconnected. It may be old.' },
    no_tab: { tone: 'ok', title: 'No tab is picked.',
      why: 'The link you used names a tab this page does not have, so nothing is shown under the row of tabs.',
      steps: ['Press “All listings” in the row of tabs.'] },

    // ---- All listings ----
    pull_failed: { tone: 'stop', title: 'The last pull from eBay failed.',
      why: 'The red line next to the pull button says when it failed and what eBay or the server answered. The listings under it are from the pull before, so they may be old.',
      steps: ['Press “↻ Pull listings from eBay” to try again.',
        can ? 'When the red line says the approval has ended or was revoked, press “Disconnect” and then “Connect eBay”, and pull again.'
          : 'When the red line says the approval has ended or was revoked, ask an admin to connect the eBay account again.'] },
    pulling: { tone: 'ok', title: 'A pull from eBay is running.',
      why: 'The server is reading every live listing of the account, page by page. When Shopify can be read, it then checks each Custom label against Shopify. A pull only reads: it changes nothing on eBay.',
      steps: ['Wait. The button shows the page it is on, and “Checking against Shopify…” during that check.', 'Only one pull runs at a time. A second one is refused until this one is finished.', 'The list refreshes by itself when the pull is done.', 'You can use the other tabs while it runs.'] },
    no_listings: { tone: 'warn', title: 'No listing has been pulled yet.',
      why: 'This page shows the copy of the eBay listings that the last pull saved. That copy is empty.',
      steps: ['Press “↻ Pull listings from eBay”. It reads the live listings and changes nothing on eBay.', 'Wait until the button stops showing “Pulling…”. The listings then appear.',
        'The “Reprice” and “Coupons” tabs stay empty until listings have been pulled.'] },
    listings_none_match: { tone: 'ok', title: 'No listing matches.',
      why: 'The search box or the filter that is picked leaves no listing to show.',
      steps: ['Clear the search box.', 'Press “All” next to the search box to drop the filter.'] },
    listings_narrowed: { tone: 'ok', title: 'The list is narrowed.',
      why: 'A search or a filter is on, so only some of the listings are shown.',
      steps: ['“Out of stock on eBay” keeps the listings with 0 available on eBay.', '“No style code” keeps the listings in whose title no style code was found.',
        'Clear the search box and press “All” to see every listing again.', 'Tap a listing with several sizes to see each size with its own Custom label, price and quantity.'] },
    listings: { tone: 'ok', title: 'These are the listings that are live on eBay.',
      why: 'The list is our copy of what eBay reported at the last pull: one line per listing, with its sizes under it. Nothing on this tab changes eBay.',
      steps: ['Type in the search box to find a listing by title, style, Custom label (SKU), item number or size.', 'Tap a listing with several sizes to see each size with its own Custom label, price and quantity.',
        'Press the item number with “↗” to open the listing on eBay in a new tab.', 'Press “↻ Pull listings from eBay” to read the listings again now.',
        'When more than 100 listings are in the list, press the button that starts with “Show all” under the table to see the rest.'],
      tip: 'Prices are changed on the “Reprice” tab, and a listing is ended on the “Not in Shopify — end” tab.' },

    // ---- Not in Shopify — end ----
    orphans_unchecked: { tone: 'warn', title: 'The listings have not been checked against Shopify yet.',
      why: 'This tab lists the eBay listings whose Custom labels are no longer in Shopify. The last pull did not do that check, so the tab cannot say which ones they are.',
      steps: ['Press “↻ Pull listings from eBay”. When Shopify can be read in full, the pull checks each Custom label against Shopify.', 'Open this tab again when the pull is done.',
        'When the line next to the pull button says “Shopify check skipped” or “Shopify check: not done”, the check was not made that time. Pull again later, or tell an admin when it keeps saying so.'] },
    orphans_running: { tone: 'warn', title: 'Listings are being ended on eBay now.',
      why: 'The listings you ticked are ended one at a time. Before each one, the server reads the listing from eBay and looks its Custom labels up in Shopify again. One that is back in Shopify is skipped.',
      steps: ['Wait. The button shows how many are done.', 'Press the button that starts with “Stop” to end no more after the one in progress. The ones already ended stay ended.',
        'Stay on this tab until it is finished. When you leave the tab, no further listing is ended: the one in progress is finished and the rest are not sent.', 'A line then says how many were ended, skipped and failed.'] },
    orphans_failed: { tone: 'stop', title: 'Some listings were not ended.',
      why: 'The red box says how many were ended, skipped and failed, and names the first ones with the reason. A failed or skipped listing is still live on eBay.',
      steps: ['Read the reason next to each listing in the red box.',
        can ? 'When the box says eBay refused with the current approval, press “Connect eBay again” in the box, approve, and then end them again.'
          : 'When the box says eBay refused with the current approval, ask an admin to press “Connect eBay again”, and then end them again.',
        'When a reason says to pull again, press “↻ Pull listings from eBay” first.', 'Tick the listings that are still in the list and end them again.', 'The box stays until the next run, or until you leave the eBay page.'] },
    orphans_done: { tone: 'ok', title: 'The run is finished.',
      why: 'The line says how many listings were ended on eBay and how many were skipped. An ended listing is off eBay and is gone from this list. A skipped one is still live on eBay.',
      steps: ['Read the reason next to each skipped listing. A listing whose Custom label is back in Shopify is skipped on purpose.',
        'When the line says the run stopped when you left this tab, the listings that were not sent are still live on eBay. Tick them and end them again.', 'Press the “Ended” tab to see the listings that were ended, by whom and when.'],
      tip: 'A listing ended here cannot be put back from this page. It is listed again from Shopify.' },
    orphans_none: { tone: 'ok', title: 'No listing needs to be ended.',
      why: 'At the last pull, no eBay listing had every one of its sizes missing from Shopify.',
      steps: ['Nothing is to be done here.', 'Press “All listings” to go back to the list.'] },
    orphans_picked: { tone: 'warn', title: 'You ticked listings to end on eBay.',
      why: 'Ending a listing takes it off eBay with every one of its sizes. This changes the live eBay account, and it cannot be undone from this page.',
      steps: ['Check each ticked card: the title, the sizes with their Custom labels, and the reason in the coloured line.', 'Press the red button that starts with “End”. A box asks you to confirm and says how many pairs stop being offered.',
        'Press “Cancel” in that box to end nothing.', 'Untick a card to leave that listing on eBay.'] },
    orphans: { tone: 'warn', title: 'These eBay listings are no longer in Shopify.',
      why: 'Every size of each listing here has a Custom label that Shopify no longer has, so a sale of it on eBay takes no stock off anywhere. The number on the right of a card is how many pairs eBay still offers.',
      steps: ['Read the coloured line on a card. It says why the listing is not in Shopify, for example a product that was deleted there.', 'Tick the listings to end, or tick “Select all”.',
        'Press the red button that starts with “End”, and confirm. Each listing is checked again on eBay and in Shopify right before it is ended.', 'Leave a listing unticked when it should stay on eBay.'],
      tip: 'A listing that was made again in Shopify under a new SKU shows that new SKU on its card.' },

    // ---- Ended ----
    ended_error: { tone: 'stop', title: 'The list of ended listings was not loaded.',
      why: 'The red message says why. It does not mean that nothing was ended.',
      steps: ['Press “↻ Try again”.'] },
    ended_loading: { tone: 'ok', title: 'The page is loading the ended listings.',
      why: 'It reads the record of the listings that were ended from this app.',
      steps: ['Wait until the list appears.'] },
    ended_none: { tone: 'ok', title: 'This app has ended no listing on eBay.',
      why: 'This tab is the record of the listings that were ended from this app. A listing that was ended on eBay itself is not in it.',
      steps: ['Nothing is to be done here.'] },
    ended: { tone: 'ok', title: 'This is the record of the listings this app ended on eBay.',
      why: 'Each card is one try to end a listing on eBay: “Ended” when eBay ended it, “Failed” when eBay refused. It shows up to the 200 newest; older ones may be missing.',
      steps: ['Read the card: the title, the item number, the time in EST, who or what ended it, the reason and the SKUs.', 'A card that says “Failed” has eBay’s answer in red. That listing may still be live on eBay.',
        'This tab only shows the record. It changes nothing.'] },

    // ---- Orders ----
    orders_load_error: { tone: 'stop', title: 'The orders were not loaded.',
      why: 'The red message at the top says why. No order is shown, so nothing can be picked or printed yet.',
      steps: ['Press “↻ Try again” in the list.', 'If it fails again, check the connection of this device and press it once more.'] },
    orders_loading: { tone: 'ok', title: 'The page is loading the orders.',
      why: 'It reads our copy of the eBay orders for the period in the box.',
      steps: ['Wait until the orders appear.'] },
    orders_permission: { tone: 'stop', title: 'Orders need one more permission from eBay.',
      why: 'The eBay account was approved before orders were added to this page, so eBay does not let this app read them.',
      steps: [again, 'Open the “Orders” tab again after that.'] },
    orders_error: { tone: 'stop', title: 'The last step was refused.',
      why: 'The red message at the top says what was refused, and why. The orders in the list are as they were.',
      steps: ['Read the red message.', 'When it says somebody is syncing eBay orders right now, wait until that sync is finished.', 'Otherwise press the button again.'] },
    orders_picked: { tone: 'ok', title: 'You ticked orders to pick and pack.',
      why: 'The two strips above the list work on the ticked orders. A tick stays when you change the filter or the search, so you can tick from several views.',
      steps: ['Press the button that starts with “Download pick list”. A 4 × 6 in PDF is saved, with one pair per entry. It is made on this device and changes nothing.',
        'Press the button that starts with “Download packing slips”. The server reads the ticked orders from eBay for the buyer’s address, and a PDF with one order per page is saved. Nothing on eBay changes.',
        'When a shoe has no SKU or no size, a form asks you to type it before the slips are made.', 'After the slips are made, a line under the buttons says how many. When a red line appears there, it names the slips to check before they go in a box.',
        'Press “Clear” to untick every order.'],
      tip: 'At most 100 orders go in one packing-slip PDF. A cancelled order cannot be ticked.' },
    orders_syncing: { tone: 'ok', title: 'The orders are being read from eBay.',
      why: 'The server reads the orders, their tracking, their photos, what was delivered and the money records. It only reads: nothing on eBay changes.',
      steps: ['Wait. The line next to the button says which part it is reading.', 'The list refreshes by itself.'] },
    orders_never: { tone: 'warn', title: 'The orders have not been loaded from eBay yet.',
      why: 'This tab shows our copy of the eBay orders, and nothing has been read into it so far.',
      steps: ['Press “Load this year’s orders from eBay”. It reads every order since January 1 with its tracking, and changes nothing on eBay.', 'Wait. The first load can take a few minutes.'] },
    orders_sync_failed: { tone: 'stop', title: 'The last sync with eBay failed.',
      why: 'The red line next to the button says when it failed and what eBay answered. The orders in the list are from the sync before, so new orders may be missing.',
      steps: ['Press “↻ Sync now” to try again.',
        can ? 'When “Connect eBay again” is shown next to the red line, press it and approve. Then press “↻ Sync now”.'
          : 'When the red line says the approval has ended or a permission is missing, ask an admin to connect the eBay account again.'] },
    orders_empty: { tone: 'ok', title: 'No order is in this period.',
      why: 'No order in our copy was placed in the period in the box, and none from the last 60 days is still waiting to ship.',
      steps: ['Pick a longer period in the box next to the search box.', 'Press “↻ Sync now” to read the newest orders from eBay.'] },
    orders_none_match: { tone: 'ok', title: 'No order matches.',
      why: 'The search box or the status that is picked leaves no order to show.',
      steps: ['Clear the search box.', 'Press “All” in the row of statuses.', 'Pick a longer period in the box next to the search box to look further back.'] },
    orders_late: { tone: 'stop', title: 'Some orders are late to ship.',
      why: 'An order marked “Late — not shipped” is past eBay’s ship-by date and is not marked shipped on eBay. Late orders are at the top of the list.',
      steps: ['Press the red “Late — not shipped” button above the list to see only them.', 'Tick them, or press the button that starts with “Select awaiting shipment” to tick every order that still has to ship.',
        'Press the button that starts with “Download pick list”, pick the pairs, and ship them today.', 'An order leaves “Late — not shipped” after it is marked shipped on eBay and the next sync has read it.'] },
    orders_today: { tone: 'warn', title: 'Some orders must ship today.',
      why: 'An order marked “Ship today” has an eBay ship-by date of today, EST, and is not marked shipped on eBay.',
      steps: ['Press the “Ship today” button above the list to see only them.', 'Tick them and press the button that starts with “Download pick list”.', 'Ship them today. Once eBay’s ship-by time has passed, they turn to “Late — not shipped”.'] },
    orders_delivery_late: { tone: 'warn', title: 'Some shipped orders are late to arrive.',
      why: 'An order marked “Delivery late” was shipped, eBay’s latest delivery estimate has passed, and neither eBay nor the carrier has said it was delivered.',
      steps: ['Press the red “Delivery late” button above the list to see only them.', 'Press the tracking number to open the carrier’s page and see where the parcel is.', 'Press the order number with “↗” to open the order on eBay when the buyer has to be told.'] },
    orders: { tone: 'ok', title: 'These are the eBay orders.',
      why: 'One line is one order: the order number, the buyer, each shoe with its SKU and size, the ship-by date, the tracking and where it stands. The late ones are at the top.',
      steps: ['Press a status above the list, such as “To ship”, “Shipped”, “Delivered” or “Cancelled”, to see only those orders.', 'Type in the search box to find an order by its number, buyer, shoe, SKU or tracking number.',
        'Tick orders, then download their pick list or their packing slips from the two strips above the list.', 'Press “↻ Sync now” to read the newest orders from eBay now. It changes nothing on eBay.',
        'Press “Coupon & slip settings” to change what is printed on every packing slip. That is saved in this app only.'],
      tip: 'The list holds the orders placed in the period in the box, plus the orders of the last 60 days that still have to ship.' },

    // ---- Sales report ----
    sales_admin_only: { tone: 'ok', title: 'The sales report is for admins.',
      why: 'The report shows the money of the eBay account, so only an admin can open it.',
      steps: ['Press another tab, for example “Orders”.'] },
    sales_backfilling: { tone: 'ok', title: 'Older orders and money records are being loaded from eBay.',
      why: 'The server is reading the orders and the money records of this period from eBay. It only reads: nothing on eBay changes.',
      steps: ['Wait, and keep this tab open. A long period can take several minutes.', 'The report is worked out again by itself when the loading is done.'] },
    sales_period: { tone: 'warn', title: 'The period is not complete.',
      why: 'The report needs a first day and a last day, and the first day cannot be after the last one. No report is shown until then.',
      steps: ['Set both dates, with the first day on or before the last day.', 'Or pick another period in the box, for example “This month”.'] },
    sales_error: { tone: 'stop', title: 'The report was not loaded.',
      why: 'The red message says why. No number is shown for this period.',
      steps: ['Read the red message. A period longer than 36 months is refused: pick a shorter one.', 'When “↻ Try again” is shown in the red message, press it.', 'Or pick the period again in the box.'] },
    sales_loading: { tone: 'ok', title: 'The report is loading.',
      why: 'It adds up our copy of the orders and money records of the period, and asks eBay for its own totals.',
      steps: ['Wait until the numbers appear.'] },
    sales_permission: { tone: 'stop', title: 'Sales and fees need one more permission from eBay.',
      why: 'The eBay account was approved before the money records were added to this page, so eBay does not let this app read them. The numbers shown may be empty or old.',
      steps: ['Press “Connect eBay again”, sign in to eBay as the seller account and approve. eBay sends you back to this page.', 'Then press “↻ Sync now” on the “Orders” tab, and open this tab again.'] },
    sales_gap: { tone: 'warn', title: 'Part of this period has not been loaded from eBay.',
      why: 'The yellow box says from which day our copy holds orders and money, or that nothing is loaded yet. The totals leave out everything that is not loaded.',
      steps: ['Press the button that starts with “Load from” in the yellow box. The server reads the missing part from eBay, which can take several minutes.', 'Keep this tab open while it loads. The report is worked out again when it is done.',
        'Do not use the totals or the CSV files for this period while the yellow box is shown.'] },
    sales_money_error: { tone: 'warn', title: 'The last sync could not read the money records.',
      why: 'The red line in the top card has eBay’s answer. Sales, fees and refunds that eBay booked since the sync before may be missing from the totals.',
      steps: ['Press “↻ Sync now” on the “Orders” tab, wait until it is done, and open this tab again.', 'When the red line is still there, check the totals against the “eBay’s total” column before you use them.'] },
    sales_empty: { tone: 'ok', title: 'No money record is in this period.',
      why: 'Our copy holds no sale, fee, refund or other charge that eBay booked in the period that is picked.',
      steps: ['Check the two dates next to the period box.', 'Pick another period in the box.'] },
    sales: { tone: 'ok', title: 'This is the eBay statement for the period.',
      why: 'The numbers come from eBay’s money records in our copy, by the day eBay booked each one, in EST. Sales tax that eBay collects is not counted, and payouts to the bank are left out.',
      steps: ['Pick the period in the box: the year to date, a month, last year or your own dates.', '“net to you” is the sales after eBay’s fees, refunds, labels and other charges.',
        'Press “⬇ Sales by order (CSV)”, “⬇ Statement — every transaction (CSV)” or “⬇ Monthly summary (CSV)” to save a file. A button is off when the period has nothing for that file.',
        'In “By type”, compare the “Ours” column with “eBay’s total” when that column is shown.', 'The line “Data as of” says when our copy was last read from eBay.'],
      tip: 'This tab only reads. It changes nothing on eBay.' },

    // ---- Coupons ----
    coupon_form_error: { tone: 'stop', title: 'The form was refused, or the request failed.',
      why: 'The red message above the buttons says what went wrong. When it says the coupon may still have been made, the request failed but eBay may have made the coupon anyway.',
      steps: ['Read the red message.', 'When it says the coupon may still have been made on eBay, press “Cancel”, then “↻ Refresh”, and check the list for the code before you try again.', 'When eBay answers that the code is already used, press “Generate” for a new code, or type another one. A code must be unique across all of eBay.',
        'When it says a picked listing is not in the last pull, press “↻ Pull listings from eBay” above and wait until it is done. Then press “Clear” and tick the listings again.', 'Fix what it names and press the button that starts with “Create coupon” again.'] },
    coupon_form: { tone: 'warn', title: 'You are making a new coupon.',
      why: 'A coupon is a code that a buyer types at checkout to get dollars off each item of the listings you pick. Nothing is made on eBay until you press the button that starts with “Create coupon”.',
      steps: ['Check the code, or press “Generate” for a new one. It needs 8 to 15 letters or digits.', 'Pick the amount off each item, and how many times one buyer can use the code.',
        'Set the first day and the last day. Both are EST days, and the coupon runs to the end of the last day.', 'Tick the listings the coupon is for, at most 500. Use the search box and the filters to find them.',
        'Press the button that starts with “Create coupon”. The coupon is made on the live eBay account, and a yellow line then names its code.', 'Press “Cancel” to close the form without making a coupon. What you typed and ticked is not kept.'],
      tip: 'A coupon that starts today starts about 5 minutes after it is made. One of the ticked listings must have a photo, because eBay needs one for the coupon.' },
    coupons_load_error: { tone: 'stop', title: 'The coupons were not loaded.',
      why: 'The red message at the top says why. It does not mean that the account has no coupon.',
      steps: ['Press “↻ Refresh” to read them again.'] },
    coupons_loading: { tone: 'ok', title: 'The coupons are being read from eBay.',
      why: 'eBay holds the coupons. This app keeps no copy of them, so the tab asks eBay each time it opens.',
      steps: ['Wait until the coupons appear.'] },
    coupons_error: { tone: 'stop', title: 'The last step was refused.',
      why: 'The red message at the top says what eBay or the server refused. The coupon may still have been changed on eBay: a request can fail after eBay has done it. Press “↻ Refresh” and read the coupon’s status before you press the button again.',
      steps: ['Read the red message.',
        can ? 'When it says eBay needs re-approving, press “Disconnect” and then “Connect eBay” in the “eBay account” card, and approve.'
          : 'When it says eBay needs re-approving, ask an admin to connect the eBay account again.',
        'Press “↻ Refresh” to read the coupons again, and do the step once more.'] },
    coupons_permission: { tone: 'stop', title: 'Coupons need one more permission from eBay.',
      why: 'eBay does not let this app read or make coupons with the approval it has now. “＋ New coupon” is off until that is fixed.',
      steps: [again, 'Open the “Coupons” tab again after that.'] },
    coupons_unread: { tone: 'stop', title: 'The coupons could not be read from eBay.',
      why: 'The red line in the card has eBay’s answer. It does not mean that the account has no coupon.',
      steps: ['Press “↻ Refresh” to ask eBay again.', 'Do not make a new coupon to replace one you cannot see. The old one may still be running.'] },
    coupon_open: { tone: 'warn', title: 'A coupon is open.',
      why: 'The buttons under the coupon change it on the live eBay account. When the coupon covers listings, they are listed under the buttons.',
      steps: ['When “Pause” is shown, it stops buyers from using the code until the coupon is resumed. A box asks you to confirm.', 'When “Resume” is shown, it lets buyers use a paused code again.',
        '“Delete” removes the coupon from eBay. Buyers can no longer use the code, and it cannot be undone.', 'When a search box is shown under the buttons, type in it to find a listing in this coupon.', 'Press the coupon’s top line again to close it.'] },
    coupons_none: { tone: 'ok', title: 'No coupon is running or scheduled.',
      why: 'eBay returned no coupon that is running, scheduled, paused or a draft.',
      steps: ['Press “＋ New coupon” to make one.', 'When a line that starts with “Ended” is shown in the card, press it to see the coupons that are over.'] },
    coupons: { tone: 'ok', title: 'These are the coupons on the eBay account.',
      why: 'Each card is one coupon as eBay holds it: the code, its name, whether it is “Running”, “Scheduled”, “Paused” or a “Draft”, what it gives, its dates and how many listings it covers.',
      steps: ['Press a coupon to open it. Its buttons and the listings it covers appear.', 'Press “＋ New coupon” to make a new code for the listings you pick.', 'Press “↻ Refresh” to read the coupons from eBay again.',
        'When a line that starts with “What was done from here” is shown at the bottom, press it to see who made, paused, resumed or deleted a coupon from this page.'],
      tip: 'Making, pausing, resuming and deleting a coupon all change the live eBay account.' },
  };
  if (admin) delete H.sales_admin_only;
  else for (const k of Object.keys(H)) if (k === 'sales' || (k.startsWith('sales_') && k !== 'sales_admin_only')) delete H[k];
  return H;
};

export const EBAY_HELP_ADMIN = build('admin');
export const EBAY_HELP_CONNECT = build('connect');
export const EBAY_HELP_PH = build('ph');
export const ebayHelpFor = (reader) => (reader === 'admin' ? EBAY_HELP_ADMIN : reader === 'connect' ? EBAY_HELP_CONNECT : EBAY_HELP_PH);

/**
 * Which text fits the screen. Order: the page itself not read; an open form (what the person
 * is DOING); a refused step; why nothing can be done (not set up, not connected); then the open
 * tab, each in its own order: errors, the exact reason its list is empty, things to do now,
 * the ordinary state.
 *   s = { reader, loaded, loadError, configured, connected, error, tab, rows, running,
 *         pullFailed, shown, narrowed, t }      t = the facts the open tab reported (or {})
 */
export function ebayHelpKey(s = {}) {
  const t = s.t || {};
  if (!s.loaded) return s.loadError ? 'page_error' : 'page_loading';
  if (s.connected && s.tab === 'coupons' && s.rows && t.form) return t.formError ? 'coupon_form_error' : 'coupon_form';
  if (s.error) return 'error';
  if (!s.configured) return 'not_set_up';
  if (!s.connected) return 'not_connected';
  if (s.loadError) return 'page_stale';
  const tab = s.tab || 'all';
  if (tab === 'orders') {
    if (!t.loaded) return t.error ? 'orders_load_error' : 'orders_loading';
    if (!t.canOrders) return 'orders_permission';
    if (t.error) return 'orders_error';
    if (t.picked) return 'orders_picked';
    if (t.running) return 'orders_syncing';
    if (t.never) return 'orders_never';
    if (t.syncFailed) return 'orders_sync_failed';
    if (!t.orders) return 'orders_empty';
    if (!t.shown) return 'orders_none_match';
    if (t.late) return 'orders_late';
    if (t.today) return 'orders_today';
    if (t.deliveryLate) return 'orders_delivery_late';
    return 'orders';
  }
  if (tab === 'sales') {
    if (s.reader !== 'admin') return 'sales_admin_only';
    if (t.backfilling) return 'sales_backfilling';
    if (t.tab && !t.valid) return 'sales_period';
    if (t.error) return 'sales_error';
    if (!t.hasData) return 'sales_loading';
    if (!t.canFinances) return 'sales_permission';
    if (t.gap) return 'sales_gap';
    if (t.moneyError) return 'sales_money_error';
    if (t.empty) return 'sales_empty';
    return 'sales';
  }
  if (tab === 'orphans') {
    if (t.tab && !t.checked) return 'orphans_unchecked';
    if (t.running) return 'orphans_running';
    if (t.done) return t.bad ? 'orphans_failed' : 'orphans_done';
    if (t.tab && !t.n) return 'orphans_none';
    if (t.picked) return 'orphans_picked';
    return 'orphans';
  }
  if (tab === 'ended') {
    if (t.error) return 'ended_error';
    if (!t.loaded) return 'ended_loading';
    return t.n ? 'ended' : 'ended_none';
  }
  // All listings, Coupons, and Reprice while it has nothing to draw: they all need pulled listings.
  if (tab === 'all' || tab === 'coupons' || tab === 'reprice' || tab === 'sync') {
    if (!s.rows) return s.running ? 'pulling' : s.pullFailed ? 'pull_failed' : 'no_listings';
    if (tab === 'coupons') {
      if (!t.loaded) return t.error ? 'coupons_load_error' : 'coupons_loading';
      if (t.error) return 'coupons_error';
      if (t.needsReconnect) return 'coupons_permission';
      if (t.unread) return 'coupons_unread';
      if (t.open) return 'coupon_open';
      return t.live ? 'coupons' : 'coupons_none';
    }
    if (s.pullFailed) return 'pull_failed';
    if (s.running) return 'pulling';
    if (!s.shown) return 'listings_none_match';
    return s.narrowed ? 'listings_narrowed' : 'listings';
  }
  return 'no_tab';
}

const tourFor = (reader) => {
  const can = reader !== 'ph';
  const admin = reader === 'admin';
  const P = {
    // the page
    loadFailed: { sel: '[data-testid="ebay-load-failed"]', hl: 'The red message', title: 'This message says the page was not read.', points: ['Press “↻ Try again” in it.'] },
    error: { sel: '[data-testid="ebay-error"]', hl: 'The red message', title: 'This message says what was refused.', points: ['Read it before you go on.'] },
    account: { sel: '[data-guide="ebay-account"]', hl: 'eBay account', title: 'This card says how the eBay account stands.',
      points: ['When it says “● Connected”, it names the eBay account, who approved it, and until when the approval is good.',
        can ? 'When “Disconnect” is shown, it makes this app forget the approval. Nothing on eBay changes, but pulling stops until someone connects again.'
          : 'Connecting the eBay account is done by an admin. You do not have that button.',
        ...(can ? ['When “Connect eBay” is shown, it opens eBay’s own sign-in page to approve this app.'] : [])] },
    pull: { sel: '[data-guide="ebay-pull"]', hl: 'Pull listings', title: 'This reads the live listings from eBay.',
      points: ['“↻ Pull listings from eBay” reads every live listing into our copy. It changes nothing on eBay.', 'When Shopify can be read in full, the pull checks each Custom label against Shopify. When it cannot, the line next to the button says “Shopify check skipped” or “Shopify check: not done”.',
        'While a pull runs, the button shows the page it is on.', 'When a pull is done, the line next to the button says when it finished and how many listings and sizes it saw.',
        'A red line says the last pull failed and why, or that it stopped without finishing.'] },
    tabs: { sel: '[data-guide="ebay-tabs"]', hl: 'The tabs', title: 'These open the parts of the eBay page.',
      points: ['“All listings” is every live listing with its sizes.', '“Orders” is every eBay order, with the late ones first.',
        ...(admin ? ['“Sales report” is the statement of sales, fees and refunds for a period.'] : []),
        '“Coupons” makes and manages coupon codes on eBay.', '“Not in Shopify — end” ends the listings that Shopify no longer has, and “Ended” is the record of them.',
        '“Reprice” and “Sync” are separate tools on their own tabs.'] },
    noListings: { sel: '[data-testid="ebay-no-listings"]', hl: 'No listings yet', title: 'Our copy of the listings is empty.', points: ['Press “↻ Pull listings from eBay” above.'] },
    filters: { sel: '[data-guide="ebay-listings"] .ebl-filters', hl: 'Search and filters', title: 'These narrow the list.',
      points: ['The search box reads the title, the style, the Custom label (SKU), the item number and the sizes.', '“Out of stock on eBay” keeps the listings with 0 available.', '“No style code” keeps the listings in whose title no style code was found.', 'The number on each button is how many listings it holds.'] },
    noneMatch: { sel: '[data-testid="ebay-none-match"]', hl: 'Nothing matches', title: 'No listing fits the search and the filter.', points: ['Clear the search box, or press “All”.'] },
    row: { sel: '[data-guide="ebay-listings"] tr.ebl-row', hl: 'One listing', title: 'One line is one eBay listing.',
      points: ['It shows the photo, the title, the style, the Custom label, the price, how many eBay still offers, how many it sold and how many people watch it.', 'A price with a dash is the lowest and the highest price of its sizes.',
        'Tap a listing with several sizes to open them.', 'The item number with “↗” opens the listing on eBay.'] },
    showAll: { sel: '[data-guide="ebay-show-all"]', hl: 'Show all', title: 'Only the first 100 listings are drawn.', points: ['Press this button to draw the rest.'] },
    // not in Shopify
    orphUnchecked: { sel: '[data-testid="ebay-orphans-unchecked"]', hl: 'Not checked yet', title: 'The Shopify check has not been done.', points: ['Press “↻ Pull listings from eBay” above.'] },
    orphCard: { sel: '[data-guide="ebay-orphans"]', hl: 'Not in Shopify', title: 'These listings are live on eBay and gone from Shopify.', points: ['The text says how many pairs eBay still offers across them.', 'Ending one ends every size of it on eBay.'] },
    orphBar: { sel: '[data-guide="ebay-orphans"] .ebl-endbar', hl: 'Select all and End', title: 'These end the ticked listings on eBay.',
      points: ['“Select all” ticks every listing in the list.', 'The red button that starts with “End” asks you to confirm, and then ends the ticked listings one at a time.', 'While it runs, the button that starts with “Stop” ends no more after the one in progress.'] },
    orphResult: { sel: '[data-testid="ebay-end-result"]', hl: 'The result', title: 'This says how the run went.', points: ['It counts the listings that were ended, skipped and failed.', 'When you left the tab during the run, it says how many were ended and how many were not sent.', 'It names up to 8 of the skipped and failed ones, with the reason.'] },
    orphNone: { sel: '[data-testid="ebay-orphans-none"]', hl: 'Nothing to end', title: 'No listing is in this list.', points: ['At the last pull, no listing had every one of its sizes missing from Shopify.'] },
    orphOne: { sel: '[data-guide="ebay-orphans"] .ebl-orphan', hl: 'One listing', title: 'One card is one eBay listing.',
      points: ['Tick the card to end this listing.', 'It shows the title, the item number, and each size with its Custom label.', 'The coloured line says why it is not in Shopify.', 'The number on the right is how many pairs eBay still offers.'] },
    // ended
    endedFailed: { sel: '[data-testid="ebay-ended-failed"]', hl: 'The red message', title: 'The record was not loaded.', points: ['Press “↻ Try again”.'] },
    endedCard: { sel: '[data-guide="ebay-ended"]', hl: 'Ended', title: 'This is the record of what this app ended on eBay.', points: ['When cards are listed, each one is one try: “Ended” or “Failed”, with the time in EST and who or what did it.', 'The newest is first.'] },
    // orders
    oError: { sel: '[data-testid="ebo-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['Read it before you go on.'] },
    oPermission: { sel: '[data-testid="ebo-permission"]', hl: 'One more permission', title: 'eBay does not let this app read orders yet.', points: [againStep(reader)] },
    oRetry: { sel: '[data-testid="ebo-load-failed"]', hl: 'Try again', title: 'This reads the orders again.', points: ['Press “↻ Try again”.'] },
    oLoading: { sel: '[data-testid="ebo-loading"]', hl: 'Loading', title: 'The orders are being read.', points: ['Wait until they appear.'] },
    oSync: { sel: '[data-guide="ebo-sync"]', hl: 'Sync with eBay', title: 'This reads the orders from eBay into our copy.',
      points: ['“↻ Sync now” reads what changed on eBay since the last sync. It changes nothing on eBay.', 'Before the first load, the button says “Load this year’s orders from eBay”.',
        'The line next to it says when the last sync finished.', 'A red line says the last sync failed, or that the delivery status could not be read.'] },
    oSearch: { sel: '[data-guide="ebo-search"]', hl: 'Search and period', title: 'These pick the orders you see.',
      points: ['The search box reads the order number, the buyer, the shoe, the SKU, the style, the size and the tracking number.', 'The box next to it picks how far back the list goes: “Last 7 days”, “Last 30 days”, “Last 90 days” or “This year”.'] },
    oChips: { sel: '.ebo-filters', hl: 'The statuses', title: 'These show the orders of one status.',
      points: ['A status is shown only when at least one order has it. The number is how many.', '“Late — not shipped” is past eBay’s ship-by date and not marked shipped.', '“Ship today” has a ship-by date of today, EST. “To ship” still has time.',
        '“Delivery late” was shipped and is past eBay’s latest delivery estimate.', '“Shipped”, “Delivered” and “Cancelled” need nothing from you.', '“All” shows every order again.'] },
    oPick: { sel: '[data-pick-bar="ebay"]', hl: 'Pick list', title: 'This makes the pick list of the ticked orders.',
      points: ['The button that starts with “Select awaiting shipment” ticks every order that still has to ship, whatever the list shows now.', 'The button that starts with “Download pick list” saves a 4 × 6 in PDF with one pair per entry. It changes nothing.', '“Clear” is shown when orders are ticked, and unticks them all.'] },
    oSlips: { sel: '[data-slip-bar]', hl: 'Packing slips', title: 'This makes the packing slips of the ticked orders.',
      points: ['The button that starts with “Download packing slips” reads the ticked orders from eBay for the address, and saves one PDF. Nothing on eBay changes.', '“Coupon & slip settings” opens the words and the coupon printed on every slip. They are saved in this app only.',
        'After the slips are made, a line says how many, and a red line names the slips to check.'] },
    oEmpty: { sel: '[data-testid="ebo-empty"]', hl: 'The empty list', title: 'This line says why no order is shown.', points: ['Change the search, the status or the period to see other orders.'] },
    oRow: { sel: '.ebo-table tbody tr', hl: 'One order', title: 'One line is one eBay order.',
      points: ['Tick the box to add the order to the pick list and the packing slips.', 'The order number with “↗” opens the order on eBay. Under it are the time in EST and the total.', 'Each shoe has its SKU and its size.',
        'A tracking number opens the carrier’s page.', 'The coloured label says where the order stands. “shipped late” under the ship-by date means it was shipped after that date.'] },
    // sales report
    sPeriod: { sel: '[data-guide="ebs-period-card"]', hl: 'The period', title: 'This picks the period of the report.',
      points: ['The box offers the year to date, this month, last month, one month, last year or your own dates.', 'The two dates next to it are the first and the last day, in EST.', 'The line “Data as of”, when it is shown, says when our copy was last read from eBay.'] },
    sError: { sel: '[data-testid="ebs-error"]', hl: 'The red message', title: 'This message says why the report was not loaded.', points: ['Read it, then press “↻ Try again” when it is shown, or pick another period.'] },
    sPermission: { sel: '[data-testid="ebs-permission"]', hl: 'One more permission', title: 'eBay does not let this app read the money records yet.', points: ['Press “Connect eBay again” and approve.'] },
    sGap: { sel: '[data-testid="ebs-gap"]', hl: 'The yellow box', title: 'Part of the period is not in our copy.', points: ['The button that starts with “Load from” reads the missing part from eBay. It changes nothing on eBay.', 'While it loads, the button says “Loading from eBay…”.'] },
    sLoading: { sel: '[data-testid="ebs-loading"]', hl: 'Loading', title: 'The report is being worked out.', points: ['Wait until the numbers appear.'] },
    sTotals: { sel: '[data-guide="ebs-totals"]', hl: 'The totals', title: 'These are the totals of the period.',
      points: ['“orders sold” counts the sales eBay booked, and “pairs” counts the pairs of the orders placed in the period that were not cancelled.', '“gross sales” is items plus shipping, before fees.', '“eBay selling fees”, “refunds” and “labels, ads & other” are what came off.', '“net to you” is what is left.'] },
    sCsv: { sel: '[data-guide="ebs-csv"]', hl: 'The three files', title: 'These save the report as CSV files.',
      points: ['“⬇ Sales by order (CSV)” has one line per shoe of each order.', '“⬇ Statement — every transaction (CSV)” has every money record of the period.', '“⬇ Monthly summary (CSV)” has the totals month by month.', 'The files are made on this device from the numbers shown.'] },
    sMonths: { sel: '[data-guide="ebs-months"]', hl: 'By month', title: 'These are the same totals, month by month.', points: ['A month is the EST month in which eBay booked the record.'] },
    sTypes: { sel: '[data-guide="ebs-types"]', hl: 'By type', title: 'These are the totals by kind of record.', points: ['“Ours” is what our copy adds up to.', 'When the column “eBay’s total” is shown, it is eBay’s own summary for the same dates, to check ours against.', 'A grey line under the table says so when eBay’s own totals could not be read.'] },
    sAdminOnly: { sel: '[data-testid="ebs-admin-only"]', hl: 'For admins', title: 'This tab is for admins.', points: ['Press another tab.'] },
    // coupons
    cError: { sel: '[data-testid="ebc-error"]', hl: 'The red message', title: 'This message says what was refused.', points: ['Read it before you go on.'] },
    cPermission: { sel: '[data-testid="ebc-permission"]', hl: 'One more permission', title: 'eBay does not let this app read or make coupons yet.', points: [againStep(reader)] },
    cBar: { sel: '[data-guide="ebc-bar"]', hl: 'Refresh and New coupon', title: 'These read the coupons and start a new one.', points: ['“↻ Refresh” asks eBay for the coupons again.', '“＋ New coupon” opens the form for a new code. Nothing is made on eBay until the form is sent.'] },
    cState: { sel: '[data-testid="ebc-load-failed"], [data-testid="ebc-loading"], [data-testid="ebc-unread"], [data-testid="ebc-none"]', hl: 'The list', title: 'This line says why no coupon is listed.', points: ['Press “↻ Refresh” to ask eBay again.'] },
    cCard: { sel: '[data-guide="ebc-list"] > .ebl-orphans .ebc-card', hl: 'One coupon', title: 'One card is one coupon on eBay.',
      points: ['On the left is the code buyers type.', 'Next to it are its name, its status, what it gives, its first and last day, and how many listings it covers.', 'Press the card to open or close it.'] },
    cActions: { sel: '.ebc-actions', hl: 'The buttons of the coupon', title: 'These change the coupon on eBay.',
      points: ['“Pause” is shown on a running coupon, and “Resume” on a paused one.', '“Delete” removes the coupon from eBay for good.', 'Each one asks you to confirm first.'] },
    cEnded: { sel: '[data-guide="ebc-ended"]', hl: 'Ended', title: 'These are the coupons that are over.', points: ['Press the line that starts with “Ended” to open the list.', 'An ended coupon has no buttons.'] },
    cLog: { sel: '[data-guide="ebc-log"]', hl: 'What was done from here', title: 'This is the record of what was done to coupons from this page.', points: ['Press it to open the list.', 'Each line has the step, the code, the time in EST and the person. “✗” means eBay refused it.', 'It shows up to the 200 newest lines.'] },
    fError: { sel: '[data-testid="ebc-form-error"]', hl: 'The red message', title: 'This message says what was refused, or that the request failed.', points: ['When it says the coupon may still have been made on eBay, check the list of coupons before you send the form again.', 'Otherwise fix what it names, then send the form again.'] },
    fFields: { sel: '[data-guide="ebc-fields"]', hl: 'The coupon', title: 'These say what the coupon gives.',
      points: ['“Coupon code (buyers type this)” needs 8 to 15 letters or digits, and at most two dashes. “Generate” makes a new one.', '“Amount off each item” and “Minimum spend (optional)” offer only the values eBay allows.', '“Uses per buyer” is how many times one buyer can use the code.', '“Total budget (optional)” stops the coupon once that many dollars have been discounted. Leave it empty for no limit.',
        '“Who can see the code” is private, where you share the code yourself, or public, where eBay shows it.', '“Starts (EST)” and “Ends (EST, end of day)” are the first and the last day.', '“Name (only you see it)” and “Tag line (buyers see it)” can be left empty. The grey text in each box is what is used then.'] },
    fPicker: { sel: '[data-guide="ebc-picker"]', hl: 'Listings in this coupon', title: 'Below this line you tick the listings the coupon is for.',
      points: ['The search box reads the title, the style code, the Custom label and the item number.', '“Not in a coupon” and “Already in a coupon” show the listings that no live coupon covers, or that one does.', 'The box that starts with “Select all” ticks every listing shown by the search and the filter.', 'A coupon takes at most 500 listings.'] },
    fSubmit: { sel: '.ebc-submit', hl: 'Cancel and Create', title: 'These close the form or make the coupon.',
      points: ['The button that starts with “Create coupon” makes the coupon on the live eBay account.', 'It is off until the form can be sent, for example while no listing is ticked.', '“Cancel” closes the form and makes nothing. When listings are ticked, it asks first.'] },
  };
  const SHELL = ['account', 'pull', 'tabs'];
  const T = {
    page_error: ['loadFailed', 'account'],
    page_loading: ['account'],
    page_stale: ['loadFailed', 'account', 'pull'],
    error: ['error', 'account', 'pull'],
    not_set_up: ['account'],
    not_connected: ['account'],
    no_tab: ['tabs', 'account', 'pull'],
    pull_failed: ['pull', 'account', 'row'],
    pulling: ['pull', 'tabs'],
    no_listings: ['pull', 'noListings', 'tabs'],
    listings_none_match: ['filters', 'noneMatch'],
    listings_narrowed: ['filters', 'row', 'showAll'],
    listings: ['row', 'filters', 'showAll', ...SHELL],
    orphans_unchecked: ['orphUnchecked', 'pull'],
    orphans_running: ['orphBar', 'orphOne'],
    orphans_failed: ['orphResult', 'orphBar', 'orphOne'],
    orphans_done: ['orphResult', 'orphNone', 'tabs'],
    orphans_none: ['orphNone', 'orphCard', 'tabs'],
    orphans_picked: ['orphBar', 'orphOne'],
    orphans: ['orphCard', 'orphOne', 'orphBar', 'tabs'],
    ended_error: ['endedFailed', 'tabs'],
    ended_loading: ['endedCard'],
    ended_none: ['endedCard', 'tabs'],
    ended: ['endedCard', 'tabs'],
    orders_load_error: ['oError', 'oRetry'],
    orders_loading: ['oLoading', 'oSync'],
    orders_permission: ['oPermission', 'account'],
    orders_error: ['oError', 'oSync', 'oRow'],
    orders_picked: ['oPick', 'oSlips', 'oRow'],
    orders_syncing: ['oSync', 'oRow'],
    orders_never: ['oSync', 'oEmpty'],
    orders_sync_failed: ['oSync', 'oRow'],
    orders_empty: ['oEmpty', 'oSearch', 'oSync'],
    orders_none_match: ['oEmpty', 'oSearch', 'oChips'],
    orders_late: ['oChips', 'oRow', 'oPick'],
    orders_today: ['oChips', 'oRow', 'oPick'],
    orders_delivery_late: ['oChips', 'oRow'],
    orders: ['oRow', 'oChips', 'oSearch', 'oPick', 'oSlips', 'oSync', 'tabs'],
    sales_admin_only: ['sAdminOnly', 'tabs'],
    sales_backfilling: ['sGap', 'sPeriod'],
    sales_period: ['sPeriod'],
    sales_error: ['sError', 'sPeriod'],
    sales_loading: ['sLoading', 'sPeriod'],
    sales_permission: ['sPermission', 'sPeriod', 'sTotals'],
    sales_gap: ['sGap', 'sPeriod', 'sTotals'],
    sales_money_error: ['sPeriod', 'sTotals', 'sTypes'],
    sales_empty: ['sPeriod', 'sTotals'],
    sales: ['sPeriod', 'sTotals', 'sCsv', 'sMonths', 'sTypes'],
    coupon_form_error: ['fError', 'fFields', 'fSubmit'],
    coupon_form: ['fFields', 'fPicker', 'fSubmit'],
    coupons_load_error: ['cError', 'cState', 'cBar'],
    coupons_loading: ['cState', 'cBar'],
    coupons_error: ['cError', 'cBar', 'cCard'],
    coupons_permission: ['cPermission', 'account'],
    coupons_unread: ['cState', 'cBar'],
    coupon_open: ['cActions', 'cCard'],
    coupons_none: ['cState', 'cBar', 'cEnded', 'cLog'],
    coupons: ['cCard', 'cBar', 'cEnded', 'cLog', 'tabs'],
  };
  return (key) => (T[key] || T.listings).map((p) => P[p]);
};
function againStep(reader) {
  return reader !== 'ph'
    ? 'Press “Connect eBay again”, sign in to eBay as the seller account and approve.'
    : 'Ask an admin to open this page and press “Connect eBay again”. You do not have that button.';
}

const TOURS = { admin: tourFor('admin'), connect: tourFor('connect'), ph: tourFor('ph') };
export const ebayTourFor = (reader) => TOURS[reader] || TOURS.ph;
