// The "?" guide on the SHEIN page (site-wide guide, docs/context/page-guide.md): the sections
// Today, Orders, Fix problems, Prices and Automatic sync. ("Shoes on SHEIN" has its own guide,
// mounted inside SheinListings.) Shown by src/components/PageGuide.jsx, mounted ONCE in the shell
// src/screens/Shein.jsx:
//   `sheinHelpKey(state)` turns what the section on screen shows into ONE key,
//   `sheinHelpFor(reader)[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `sheinTour(key, reader)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/shein-live-fix.md, shein-check.md,
// shein-fix.md and shein-reprice.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS PAGE ACTS ON A LIVE SELLER ACCOUNT. Each text says which button WRITES (to SHEIN, to Shopify),
// which is a preview, which only reads, and which only changes our own records:
//   · Today, Orders: read only. Every button opens a section or saves a file.
//   · Fix problems: reads and downloads. "Save n matches" writes OUR records (shein_links), which the
//     full check in Automatic sync reads. Nothing here writes to SHEIN or Shopify.
//   · Prices: reads market prices and builds a file. SHEIN changes only when a person uploads it.
//   · Automatic sync: the switches change how live Shopify stock and orders move; the full check
//     writes to SHEIN in "Fix stock" and "Fix stock + SKUs" (stock, SKUs, delist, re-list, delete
//     requests) and writes nothing in "Preview (changes nothing)".
//
// THREE READERS, one help object each (the "Every situation" list shows every key of the object
// it is given, so a reader must never be handed another reader's buttons):
//   admin   admin / superadmin, or a PH account holding "Connect integrations": the sync switches,
//           Connect SHEIN, Retry, Add to Shopify.
//   ph      the rest of the PH team: no switch, no Connect, no Retry. It CAN start and stop the
//           STORE-WIDE full check in every mode (api/shein/live.js: `start` and `stop` are open to PH).
//           Fixing ONE shoe from "Shoes on SHEIN" has its own privilege check (`shoe`, mode full) and
//           is not this guide's subject: no text here says it is open to all of PH.
//   holder  a warehouse account holding "Connect integrations": sees Fix problems and Automatic sync,
//           and every endpoint behind them answers 403 to its role.
// The page's only questions are the browser's own confirm boxes; a dialog has no key.

/* ------------------------------- Today ------------------------------- */
const today = (sw) => ({
  today_unread: { tone: 'stop', title: 'A part of this section could not be read.',
    why: 'A line with a question mark names the part that was not read. Its numbers are left out, so that an old number or a 0 is not taken for “nothing to do”.',
    steps: ['Press “Try again” on that line.', 'If it fails again, check the connection of this device and press it once more.', 'Until it is read, do not take this section as the whole list of what needs attention.'] },
  today_loading: { tone: 'ok', title: 'The page is reading what needs attention.',
    why: 'It asks our server for the counts of the shoes on SHEIN and for the state of the automatic sync.',
    steps: ['Wait until the lines appear.'] },
  today_failing: { tone: 'stop', title: 'SHEIN sold pairs that are still in Shopify’s stock.',
    why: 'The red line counts SHEIN sales that the automatic sync could not take off Shopify. Until that is done, another store can sell the same pairs.',
    steps: ['Press “Fix now”. It opens the “Automatic sync” section. The button changes nothing by itself.',
      sw ? 'There, press “Retry the failed ones”. It tries again to take those pairs off Shopify’s stock.' : 'Your account has no button to try again: tell an admin how many sales the red line counts.',
      'When “Latest SHEIN sales” is shown there, open it. The reason is under each red row.'] },
  today_sync_off: { tone: 'stop', title: 'The automatic sync is not working.',
    why: 'The line at the top says why: SHEIN is not connected, or the automatic sync is switched off. While that lasts, a SHEIN sale is not taken off Shopify, so another store can sell the same pair.',
    steps: ['Press the “Automatic sync” tab at the top of the page.',
      sw ? 'When “Connect SHEIN” is shown there, press it. When the first tile says OFF, open “Advanced” and press “Turn on SHEIN sales → Shopify…”.' : 'Your account cannot connect SHEIN or change a sync switch: tell an admin what the line at the top says.'] },
  today_never: { tone: 'warn', title: 'The list of shoes on SHEIN is still empty.',
    why: 'No refresh from SHEIN is on record and the list holds no shoe, so there is nothing to count yet.',
    steps: ['Press “Go to Shoes on SHEIN”. It opens that section and changes nothing.', 'Follow the guide of that section to fill the list.'] },
  today_todo: { tone: 'warn', title: 'These lines are what needs you now.',
    why: 'Each line is a count, what it counts, and a button. Only the lines with a count above 0 are shown. Start at the top and work down.',
    steps: ['When “Sizes not on SHEIN yet” is shown, press “See them”.',
      'When a line about blocked shoes is shown, press “See why”, or press one of the reasons under it to see only the shoes with that reason.',
      'When “Wrong sizes, SKUs or prices to fix” is shown, press “Fix them”.',
      'When a line about shoes SHEIN refused is shown, press “See why”. SHEIN’s reason is on each shoe.',
      'Every button here only opens the “Shoes on SHEIN” section with the right filter. Nothing is sent to SHEIN from this section.'] },
  today_clear: { tone: 'ok', title: 'Nothing needs you right now.',
    why: 'No SHEIN sale is waiting to leave Shopify, and no shoe or size is counted as not listed, blocked, different from Shopify or refused.',
    steps: ['Read the line at the top. It says whether the automatic sync is working.', 'Come back to this section later in the shift.'] },
});

/* ------------------------------- Orders ------------------------------- */
const orders = (sw) => ({
  orders_load_error: { tone: 'stop', title: 'The orders were not loaded.',
    why: 'The red message says why. No order is shown, and that does not mean there are no orders.',
    steps: ['Press “↻ Try again” in the red message.', 'If it fails again, check the connection of this device and press it once more.'] },
  orders_loading: { tone: 'ok', title: 'The page is loading the SHEIN orders.',
    why: 'It reads the orders that our automatic sync has recorded. It does not ask SHEIN.',
    steps: ['Wait until the orders appear.'] },
  orders_stale: { tone: 'warn', title: 'The last read of the orders failed.',
    why: 'The red message says why. The orders below are from the last read that worked, so a new order or a new status may be missing.',
    steps: ['Press “↻ Try again” in the red message.', 'Do not make a pick list from this list until it has been read again.'] },
  orders_empty: { tone: 'ok', title: 'No SHEIN order is recorded for this period.',
    why: 'The list holds the orders sold in the period, plus every order of the last 60 days that is still waiting to go. None is on record.',
    steps: ['Pick a longer period in the box next to the search, for example “Last 90 days”.',
      sw ? 'When a yellow line says the automatic sync is off, new orders are not being recorded. Turn it on in the “Automatic sync” section.' : 'When a yellow line says the automatic sync is off, new orders are not being recorded. Tell an admin.'] },
  orders_no_match: { tone: 'ok', title: 'Nothing matches the search and the status picked.',
    why: 'Orders are recorded for this period, but none fits the words you typed and the status together.',
    steps: ['Clear the search box.', 'Press “All” in the row of statuses.'] },
  orders_picked: { tone: 'ok', title: 'Orders are ticked for the pick list.',
    why: 'The line next to the buttons counts the ticked orders and their pairs. A refunded or swapped-out pair is left out of the pick list.',
    steps: ['Press the button that starts with “Download pick list”. It saves a PDF for the label printer, with one entry for each pair.', 'Press “Clear” to untick every order.',
      'The ticks are kept only on this screen. A pick list changes nothing on SHEIN, on Shopify or in our records.'] },
  orders_sync_off: { tone: 'warn', title: 'The automatic sync is off.',
    why: 'The yellow line says that new SHEIN orders are not being recorded here. The list shows what was recorded before.',
    steps: [sw ? 'Open the “Automatic sync” section, open “Advanced” and press “Turn on SHEIN sales → Shopify…”.' : 'Tell an admin. Your account cannot change a sync switch.',
      'Until it is on, check new orders in SHEIN Seller Center.'] },
  orders_ready: { tone: 'ok', title: 'Each line is one SHEIN order.',
    why: 'The status is SHEIN’s own, as our sync last read it. This section only shows orders and makes a pick list. It changes nothing on SHEIN or Shopify.',
    steps: ['Press a status in the row above the list to see only those orders. The number is how many orders have it.', 'Type an order number, a shoe, a SKU or a size in the search box.',
      'Tick the orders to pick. The button that starts with “Select awaiting shipment” ticks every order whose status is “New order”, “To ship” or “Waiting for pick-up”.',
      'Press the button that starts with “Download pick list”. It saves a PDF with one entry for each pair.',
      'An order whose tick box is greyed out has nothing to pick: every pair is refunded or swapped out, or SHEIN ships it.'],
    tip: 'One read holds up to 5,000 pairs. In a long period with more, the oldest may be missing: pick a shorter period.' },
});

/* ---------------------------- Fix problems ---------------------------- */
const check = () => ({
  check_reading: { tone: 'ok', title: 'The page is reading.',
    why: 'It reads the export file, and then the list of Shopify sizes. The second part can take a while.',
    steps: ['Wait until the counts appear.'] },
  check_file_bad: { tone: 'stop', title: 'The file was not read.',
    why: 'The red message says why. Nothing was checked.',
    steps: ['Export the products again in SHEIN Seller Center: Products, then Export.', 'Press “Choose SHEIN export (.xlsx)” and pick the new file.'] },
  check_file_gone: { tone: 'warn', title: 'The export file has to be chosen again.',
    why: 'The yellow line says so. A file is held only in this tab, so a refresh or a new tab starts without it.',
    steps: ['Press “Choose SHEIN export (.xlsx)” and pick the file again.', 'Matches that were saved before are not lost. They are kept in our records.'] },
  check_start: { tone: 'ok', title: 'Choose SHEIN’s export file to start.',
    why: 'This section compares SHEIN’s own export with the sizes Shopify has. Choosing a file only checks: it changes nothing on SHEIN or Shopify.',
    steps: ['In SHEIN Seller Center, open Products and press Export. Save the file.', 'Press “Choose SHEIN export (.xlsx)” and pick that file.', 'The page then reads the Shopify sizes. Wait until the counts appear.'] },
  check_shopify_failed: { tone: 'stop', title: 'The Shopify sizes were not read.',
    why: 'The file was read, but the check also needs the list of Shopify sizes. The red message says why that list was not read. Nothing is checked yet.',
    steps: ['Press “↻ Read Shopify again”.', 'If it fails again, wait a minute and press it once more.'] },
  match_open: { tone: 'ok', title: 'A shoe is open for matching.',
    why: 'Each row is one SHEIN size. “Should carry” is the Shopify SKU that size must sell. Only Shopify sizes of the same size are offered. For a SHEIN size that cannot be size-checked, every size of the product is offered, marked “(check the size!)”.',
    steps: ['Check the Shopify product named at the top. When it is the wrong one, type in the box under it and press the right product.',
      'For each size, choose the SKU in “Should carry”, or choose “Stop selling this size (delist)”.',
      'Saving “Stop selling this size (delist)” changes our records only. In a later fix that size is set to 0 on SHEIN. The choice does not by itself take the size off SHEIN or change a SKU. When every size of the shoe is at 0, the whole shoe may be taken off sale.',
      'Press the button that starts with “Save”. The matches are saved in our records for the whole team. This button sends nothing to SHEIN.',
      '“Save to SHEIN” is switched off for everyone. It does not work yet.',
      'Saved matches are also read by the full check in the “Automatic sync” section. A run of “Fix stock + SKUs” there can send these SKU changes to SHEIN.'],
    tip: 'A suggestion already filled in a box was worked out by the tool. It is saved only when you press the save button.' },
  check_warning: { tone: 'warn', title: 'The last read has a problem.',
    why: 'The red message says what it is. It can be that Shopify has more sizes than one read takes, so some SKUs may show as “Not in Shopify” by mistake. It can be that reading Shopify again failed, or that a new file could not be read, and the counts are from the read before.',
    steps: ['Press “↻ Read Shopify again”.', 'While the red message is shown, look a SKU up in Shopify before you change it on SHEIN because of a “Not in Shopify” finding.'] },
  match_none: { tone: 'ok', title: 'No shoe needs a match.',
    why: '“Needs a match” lists the shoes with a size the check could not accept as it is, and that nobody has matched yet. There is none.',
    steps: ['Press “Matched” to see the saved matches.', 'Press “All” to see every shoe of the export.'] },
  match_no_match: { tone: 'ok', title: 'No shoe matches.',
    why: 'No shoe fits the words you typed and the choice between “Needs a match”, “Matched” and “All” together.',
    steps: ['Clear the search box.', 'Press “All”.'] },
  match_ready: { tone: 'ok', title: 'Pick the Shopify SKU each SHEIN size should carry.',
    why: 'Each card is one SHEIN shoe. A red label counts its sizes that need a match, a green one those already matched.',
    steps: ['Press a shoe to open its sizes.', 'Use “Needs a match”, “Matched” and “All” to choose which shoes are listed.', 'Type a shoe, a style code or a SKU in the search box.',
      'Opening a shoe changes nothing. A match is saved in our records only when you press the save button inside the shoe.'] },
  fix_error: { tone: 'stop', title: 'A file was not read.',
    why: 'The red message says which file could not be read, and why. The numbers below are worked out without it.',
    steps: ['Open “More options” and choose the right file again.', 'The orders file is SHEIN’s orders export. The template is the one from “batch edit inventory” in SHEIN Seller Center.'] },
  fix_not_downloaded: { tone: 'stop', title: 'The file was not downloaded.',
    why: 'The red line that starts with “✗ Not downloaded” says what the check of the filled template found. A file that fails this check is never saved.',
    steps: ['Open “More options” and choose SHEIN’s inventory template again, freshly downloaded from SHEIN Seller Center.', 'Press the button that starts with “⬇ SHEIN inventory file” again.'] },
  fix_ready: { tone: 'ok', title: 'This makes a stock file for SHEIN Seller Center.',
    why: 'The file sets each SHEIN size to the stock Shopify has for its SKU. Nothing changes on SHEIN until somebody uploads the file in SHEIN Seller Center. Nothing changes on Shopify.',
    steps: ['Read the yellow box first: pause 4seller’s SHEIN inventory sync, or its next sync puts the old numbers back.',
      'Press the button that starts with “⬇ SHEIN inventory file”. The file is saved on this device. The button is off when no size changes.',
      'Upload it in SHEIN Seller Center. That upload is what changes the stock on SHEIN. Without SHEIN’s template chosen under “More options”, the file is a plain sheet to copy into SHEIN’s own template first.',
      'Press “⬇ Fix list — what to change on SHEIN (CSV)” for the SKUs to change and the sizes to add by hand on SHEIN.',
      'Open “More options” to add SHEIN’s orders export or SHEIN’s inventory template, or to ask the AI for suggestions. The AI only suggests links. It never changes stock.'],
    tip: 'A SHEIN size with a wrong or dead SKU gets 0 in the file, so it stops selling until its SKU is changed on SHEIN.' },
  check_clean: { tone: 'ok', title: 'No problem was found.',
    why: 'With “Only problems” on, the list is empty because no SHEIN size of the file has a red or a yellow finding.',
    steps: ['Press “Everything” to see every size with its finding.', 'When a yellow line says the export is from an earlier day, export again for an exact stock check.'] },
  check_no_match: { tone: 'ok', title: 'No size matches.',
    why: 'No size fits the search, the tile that is lit and the choice between “Only problems” and “Everything” together.',
    steps: ['Clear the search box.', 'Press “Everything”.'] },
  check_results: { tone: 'ok', title: 'Each line is one SHEIN size next to its Shopify size.',
    why: 'A SHEIN size is matched to the Shopify size with the same SKU. The last column says what is wrong, or OK. Nothing in this section changes SHEIN or Shopify.',
    steps: ['Press a tile to see only the sizes with that finding. Press it again to go back to the problems.', 'Press “⬇ Fix list (CSV)” to save the findings as a file.',
      'Press “Match sizes” to pick the right Shopify SKU for a SHEIN size.', 'Press “Fix & download” to make a stock file for SHEIN Seller Center.', 'Press “↻ Read Shopify again” after stock changed in Shopify.'],
    tip: 'Hold the pointer on a tile or on a finding to read what it means.' },
});

/* ------------------------------- Prices ------------------------------- */
const prices = () => ({
  price_start: { tone: 'ok', title: 'Choose SHEIN’s export file to start.',
    why: 'This section cuts SHEIN prices that are above today’s market price. It only makes a file. Nothing changes on SHEIN until somebody uploads that file in SHEIN Seller Center.',
    steps: ['In SHEIN Seller Center, open Products and press Export Products. Save the file.', 'Under “SHEIN Export Products file”, choose that file.'] },
  price_file_bad: { tone: 'stop', title: 'The export file was not read.',
    why: 'The red line under the file says why. Nothing was priced.',
    steps: ['Export the products again in SHEIN Seller Center.', 'Under “SHEIN Export Products file”, choose the new file.'] },
  price_nothing_to_price: { tone: 'warn', title: 'No listing in this file can be priced.',
    why: 'Every listing of the file was skipped, so steps 2 and 3 are not shown. The list under the numbers says why.',
    steps: ['Check that the file is SHEIN’s Export Products file.', 'Choose another file.'] },
  price_fetching: { tone: 'ok', title: 'The market prices are being fetched.',
    why: 'Step 2 looks up today’s market price for each style and size. It only reads prices. It changes nothing on SHEIN.',
    steps: ['Wait until the bar is full.', 'Press “Pause” to stop. The prices fetched so far are kept.', 'Keep this tab open. You can move to another section of the SHEIN page, but closing the tab pauses the fetch.'] },
  price_lookups_failed: { tone: 'stop', title: 'Some prices could not be fetched.',
    why: 'The red message counts the lookups that still failed after 10 tries. Step 3 waits until every price is in.',
    steps: ['Press “Retry failed”.', 'If the same ones fail again, wait a few minutes and press it once more.'] },
  price_fetch: { tone: 'ok', title: 'The market prices have to be fetched.',
    why: 'Step 2 looks up today’s market price for each style and size. The prices are saved in this browser for today, so a reload carries on where it stopped.',
    steps: ['Press “Fetch prices”. When some prices were fetched before, the button starts with “Resume”.', 'Keep this tab open while it runs. You can move to another section of the SHEIN page.'] },
  price_template_bad: { tone: 'stop', title: 'SHEIN’s price template could not be used.',
    why: 'The red line in step 3 says why. Without the template no upload file can be built.',
    steps: ['Open “More options” in step 1.', 'Under “Edit+Price template (optional)”, choose SHEIN’s Edit+Price template, downloaded from SHEIN Seller Center.'] },
  price_markup_bad: { tone: 'warn', title: 'The markup is not a number the page can use.',
    why: 'The red words under the box say what is allowed: 0 to 100, with up to 2 decimals. The build button is off until the markup is right.',
    steps: ['Type the markup again, for example 15.'] },
  price_verify_failed: { tone: 'stop', title: 'The file failed its check, so it cannot be downloaded.',
    why: 'The box that starts with “✗ Verification FAILED” lists each check and marks the one that failed with ✗.',
    steps: ['Do not upload anything to SHEIN from this run.', 'Open “More options” in step 1 and choose a fresh Edit+Price template from SHEIN Seller Center. Then press “Build upload file” again.',
      'Press “Download audit report” to keep what this run worked out.'] },
  price_nothing_to_cut: { tone: 'ok', title: 'No price needs to be cut today.',
    why: 'No listing is priced above the market price plus the markup, so there is no file to upload.',
    steps: ['Press “Download audit report” to keep what this run worked out.', 'To try another markup, change the number and press “Build upload file” again.'] },
  price_built: { tone: 'ok', title: 'The upload file is ready.',
    why: 'The box that starts with “✓ Verified” says the file passed its check. It is SHEIN’s own template with only the price cuts in it.',
    steps: ['Press the button that starts with “Download upload file”. The file is saved on this device.', 'Upload it in SHEIN Seller Center. That upload is what changes the prices on SHEIN.',
      'Press “Download audit report” to keep what this run worked out.'],
    tip: 'Changing the markup clears this result. Press “Build upload file” again after a change.' },
  price_build: { tone: 'ok', title: 'Every price is in, so the file can be built.',
    why: 'Each listing priced above the market price plus the markup is cut to it, rounded up to a whole dollar. No price is ever raised.',
    steps: ['Check the number in “Markup over market”. It starts at 15 every time the page is opened.', 'Press “Build upload file”. It works the cuts out and checks the file. It sends nothing to SHEIN.'] },
});

/* ---------------------------- Automatic sync ---------------------------- */
const FIXES = [
  'Neither mode writes to Shopify.',
  '“Fix stock” writes a new stock number to each SHEIN size whose number is wrong. A size with a wrong link gets 0. A size that is stopped on SHEIN is skipped.',
  'It takes a whole shoe off sale on SHEIN (delists it) when every size is at 0.',
  'It lists a shoe again only when this tool delisted it and its stock is back.',
  'SHEIN’s 20-minute gap can delay a delist or a re-list to a later run.',
  'It asks SHEIN to delete a shoe only when every SKU of the shoe is gone from Shopify, the shoe is already off sale on SHEIN, and SHEIN says it can be deleted. SHEIN reviews the request and can refuse it.',
  '“Fix stock + SKUs” does all of that and also changes SKUs on SHEIN, only where the checks allow it. SHEIN reviews those changes.',
  'A product with an edit from “Shoes on SHEIN” still under way gets its stock fixed and no SKU change.',
].join(' ');
const live = (sw) => ({
  live_refused: { tone: 'warn', title: 'Your account cannot open this section’s information.',
    why: 'The yellow line says so: it answers only to the PH team and admins.',
    steps: ['Ask an admin to check SHEIN’s connection or to change a sync switch.'] },
  live_loading: { tone: 'ok', title: 'The page is reading the automatic sync.',
    why: 'It reads whether SHEIN is connected, which switches are on, and the last full check.',
    steps: ['Wait until the tiles appear.'] },
  live_status_error: { tone: 'stop', title: 'The SHEIN connection could not be read.',
    why: 'The red line says why. Until it is read, this screen does not show whether the sync is on.',
    steps: ['Press “Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  live_not_set_up: { tone: 'warn', title: 'SHEIN is not set up on this server.',
    why: 'The grey line says so. Nothing can be switched on from this screen until it is.',
    steps: ['Tell the developer.', 'Until then, stock is fixed with SHEIN’s own upload files, in the “Fix problems” section.'] },
  ...(sw ? {
    live_connect_failed: { tone: 'stop', title: 'SHEIN did not connect.',
      why: 'The red message says what SHEIN or our server answered.',
      steps: ['Press “Connect SHEIN” and try once more.', 'If it fails again, send the red message to the developer.'] },
  } : {}),
  live_not_connected: { tone: 'stop', title: 'SHEIN is not connected.',
    why: 'Without the connection nothing syncs: a SHEIN sale is not taken off Shopify.',
    steps: sw ? ['Press “Connect SHEIN”. The browser goes to SHEIN’s own page.', 'Approve the access there with the seller account. SHEIN then sends you back to this section.', 'A line “SHEIN connected.” confirms it.']
      : ['Tell an admin. Your account has no button to connect SHEIN.'] },
  live_load_error: { tone: 'stop', title: 'The automatic sync was not loaded.',
    why: 'The red line says why. Until it loads, this screen does not show whether the sync is on.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  ...(sw ? {
    live_turning_on: { tone: 'warn', title: 'You are turning on “SHEIN sales → Shopify”.',
      why: 'From then on, each pair SHEIN sells is taken off Shopify’s stock. This changes live Shopify stock.',
      steps: ['Leave the box ticked to also take off the SHEIN orders that are already sold but not shipped yet.',
        'With the box unticked, our server still reads and records those orders, but it does not take them off Shopify. Untick it only when somebody already took them off Shopify by hand.',
        'Press “Turn on”. Our server then reads the last 14 days of SHEIN orders, which can take a while.', 'Press “Cancel” to leave the switch off.'] },
  } : {}),
  live_running_preview: { tone: 'ok', title: 'A preview is running.',
    why: 'The mode is “Preview (changes nothing)”. It reads every SHEIN product and Shopify’s stock, and writes down what a fix would do. It changes nothing on SHEIN or Shopify.',
    steps: ['Watch the bar and the line under it.', 'Press “Stop” to end it after the product it is on.', 'When it has ended, read the tiles and the list “Last full check, size by size”.'] },
  live_running_fix: { tone: 'warn', title: 'A fix is running on the live SHEIN store.',
    why: `The line above the bar names the mode. ${FIXES}`,
    steps: ['Leave it running. It runs on our server, so closing this tab does not stop it.',
      'Press “Stop” only to end it early. It stops after the product it is on. What was already changed on SHEIN stays changed.',
      'When it has ended, press “Errors” and “Needs a person” above the list to see what is left to do.'] },
  live_error: { tone: 'stop', title: 'The last step did not go through.',
    why: 'The red message says what was refused or what failed.',
    steps: ['Read the red message.', 'Do not take it that nothing changed: a request to SHEIN or Shopify may have gone through. Wait a minute, reload the page, and check the tiles and the latest sales.',
      'Then do the step again if it is still needed.'] },
  live_fix_chosen: { tone: 'warn', title: 'A mode that changes the live SHEIN store is picked.',
    why: `The button that starts with “Start:” names the mode. ${FIXES}`,
    steps: ['Run “Preview (changes nothing)” first and read its result, when that has not been done.',
      'Pause 4seller’s SHEIN sync, then tick “4seller’s SHEIN sync is paused”. The start button cannot be pressed while the box is not ticked.',
      'Press the button that starts with “Start:”. A question asks you to confirm. After that the run changes SHEIN, one product at a time.',
      'To be safe again, press “Preview (changes nothing)”.'] },
  live_failing: { tone: 'stop', title: 'Some SHEIN sales are still in Shopify’s stock.',
    why: 'The red tile counts SHEIN sales that could not be taken off Shopify. Another store can sell those pairs.',
    steps: sw ? ['Press “Retry the failed ones”. It tries again to take those pairs off Shopify’s stock.', 'Read the line that appears under it: it says how many went through and how many still fail.',
      'When “Latest SHEIN sales” is shown, open it. The reason is under each red row.']
      : ['When “Latest SHEIN sales” is shown, open it. The reason is under each red row.', 'Tell an admin. Your account has no button to try again.'] },
  live_sync_off: { tone: 'stop', title: 'SHEIN sales are not taken off Shopify.',
    why: 'The first tile says OFF. A pair sold on SHEIN stays in Shopify’s stock, so eBay, StockX or Alias can sell it again.',
    steps: sw ? ['In “Advanced”, press “Turn on SHEIN sales → Shopify…”. A box asks one question before anything is switched.', 'Turn this on before any fix of the stock.']
      : ['Tell an admin. Your account cannot change a sync switch.', 'Do not start “Fix stock” or “Fix stock + SKUs” while the first tile says OFF.'] },
  live_run_ended: { tone: 'warn', title: 'The last full check did not finish.',
    why: 'The line under the start button says whether it was stopped, failed or interrupted. A fix that ended early has already changed the products it got to.',
    steps: ['Read the red message under that line, when there is one.', 'Start the check again when it should cover every product. Pick “Preview (changes nothing)” when you are not sure.'] },
  live_ready: { tone: 'ok', title: 'SHEIN is connected. The tiles say what is on.',
    why: 'There are three switches. “SHEIN sales → Shopify” takes the pairs SHEIN sells, from the time it was turned on, off Shopify’s stock. “Shopify stock → SHEIN” sends a changed Shopify stock number to SHEIN, and it can also delist or list again a whole shoe. “SHEIN orders in Shopify” writes SHEIN orders into Shopify as orders, from the first time it was turned on. Turning it off and on again does not move that date.',
    steps: ['Check the tiles. An OFF tile is a switch that is off.', 'When “Latest SHEIN sales” is shown, open it to see each sale and whether it is off Shopify.',
      sw ? 'Open “Advanced” for the switches and the full check. A switch works at once and changes how live stock or orders move.' : 'Open “Advanced” for the full check. Your account has no sync switch: an admin changes them.',
      'In the full check, “Preview (changes nothing)” is the only mode that writes nothing. “Fix stock” and “Fix stock + SKUs” change the live SHEIN store.',
      'When the button that starts with “⬇ This run” is shown, it saves the last check as a file and changes nothing.'],
    tip: sw ? 'An order is written into Shopify when it ships. After “Write orders at the sale” is pressed, it is written at the sale, and the order itself then takes the pair off Shopify’s stock when it can. When “Add to Shopify” is shown on a shipped sale, it writes that one SHEIN order into Shopify.'
      : 'The tile “SHEIN orders in Shopify” says whether an order is written when it ships or at the sale. Written at the sale, the order itself takes the pair off Shopify’s stock when it can.' },
});

/* ------------------- a warehouse account with the privilege ------------------- */
const HOLDER = {
  holder_check: { tone: 'warn', title: 'This check needs the PH team’s access.',
    why: 'Your account can open this section and choose a file, but it is refused the list of Shopify sizes that the check compares the file with. A red message says so after a file is chosen.',
    steps: ['Ask somebody on the PH team, or an admin, to run the check.'] },
  holder_live: { tone: 'warn', title: 'Your account cannot open this section’s information.',
    why: 'The yellow line says so: it answers only to the PH team and admins.',
    steps: ['Ask an admin to check SHEIN’s connection or to change a sync switch.', 'When a red line says the connection could not be read, press “Try again”.'] },
};

export const SHEIN_HELP_ADMIN = { ...today(true), ...orders(true), ...check(), ...prices(), ...live(true) };
export const SHEIN_HELP_PH = { ...today(false), ...orders(false), ...check(), ...prices(), ...live(false) };
export const SHEIN_HELP_HOLDER = HOLDER;

/** Who is reading: `admin` (switches + Connect), `ph` (the rest of PH), `holder` (a warehouse account with the privilege). */
export function sheinReader({ role, canConnect } = {}) {
  if (role === 'admin' || role === 'superadmin') return 'admin';
  if (role === 'ph_team') return canConnect ? 'admin' : 'ph';
  return 'holder';
}
export const sheinHelpFor = (reader) => (reader === 'admin' ? SHEIN_HELP_ADMIN : reader === 'ph' ? SHEIN_HELP_PH : SHEIN_HELP_HOLDER);

/**
 * Which text fits the section on screen. In every section: what the person is DOING (an open
 * shoe, an open question, a run), then errors, then the exact reason a list is empty, then
 * things to do now, then the ordinary state.
 *   s = { section, reader,
 *         today:   { listLoaded, liveLoaded, listErr, liveErr, failing, bad, neverRead, todo },
 *         orders:  { loaded, err, orders, shown, picked, syncOff },
 *         check:   { file, busy, err, checked, tab, lost, products, filter, q },
 *         match:   { shown, view, q, open },      fix: { err, blocked },
 *         reprice: { exp, tplBad, jobs, running, unresolved, pricesDone, markupBad, result },
 *         live:    { conn, connectErr },
 *         panel:   { loaded, err, asking, running, runMode, fixChosen, advOpen, failing, ordersOff, runEnded } }
 */
export function sheinHelpKey(s = {}) {
  if (s.reader === 'holder') return s.section === 'live' ? 'holder_live' : 'holder_check';
  const sw = s.reader === 'admin';
  if (s.section === 'orders') {
    const o = s.orders || {};
    if (!o.loaded) return o.err ? 'orders_load_error' : 'orders_loading';
    if (o.err) return 'orders_stale';
    if (!o.orders) return 'orders_empty';
    if (!o.shown) return 'orders_no_match';
    if (o.picked) return 'orders_picked';
    if (o.syncOff) return 'orders_sync_off';
    return 'orders_ready';
  }
  if (s.section === 'check') {
    const c = s.check || {};
    if (c.busy && !c.checked) return 'check_reading';
    if (!c.file) return c.err ? 'check_file_bad' : c.lost ? 'check_file_gone' : 'check_start';
    if (!c.checked) return 'check_shopify_failed';
    if (c.tab === 'match') {
      const m = s.match || {};
      if (m.open) return 'match_open';
      if (c.err) return 'check_warning';
      if (!m.shown) return m.view === 'needs' && !m.q ? 'match_none' : 'match_no_match';
      return 'match_ready';
    }
    if (c.tab === 'fix') {
      const f = s.fix || {};
      if (f.err) return 'fix_error';
      if (c.err) return 'check_warning';
      return f.blocked ? 'fix_not_downloaded' : 'fix_ready';
    }
    if (c.err) return 'check_warning';
    if (!c.products) return c.filter === 'problems' && !c.q ? 'check_clean' : 'check_no_match';
    return 'check_results';
  }
  if (s.section === 'reprice') {
    const r = s.reprice || {};
    if (!r.exp) return 'price_start';
    if (r.exp === 'bad') return 'price_file_bad';
    if (!r.jobs) return 'price_nothing_to_price';
    if (r.running) return 'price_fetching';
    if (r.unresolved) return 'price_lookups_failed';
    if (!r.pricesDone) return 'price_fetch';
    if (r.tplBad) return 'price_template_bad';
    if (r.markupBad) return 'price_markup_bad';
    if (r.result === 'failed') return 'price_verify_failed';
    if (r.result === 'none') return 'price_nothing_to_cut';
    return r.result === 'ok' ? 'price_built' : 'price_build';
  }
  if (s.section === 'live') {
    const l = s.live || {};
    const p = s.panel || {};
    if (l.conn === 'refused') return 'live_refused';
    if (!l.conn || l.conn === 'loading') return 'live_loading';
    if (l.conn === 'error') return 'live_status_error';
    if (l.conn === 'not_set_up') return 'live_not_set_up';
    if (l.conn === 'not_connected') return sw && l.connectErr ? 'live_connect_failed' : 'live_not_connected';
    if (!p.loaded) return p.err ? 'live_load_error' : 'live_loading';
    if (sw && p.asking) return 'live_turning_on';
    if (p.running) return p.runMode === 'dry' ? 'live_running_preview' : 'live_running_fix';
    if (p.err) return 'live_error';
    if (p.fixChosen && p.advOpen) return 'live_fix_chosen';
    if (p.failing) return 'live_failing';
    if (p.ordersOff) return 'live_sync_off';
    if (p.runEnded && p.advOpen) return 'live_run_ended';
    return 'live_ready';
  }
  const t = s.today || {};
  if (t.listErr || t.liveErr) return 'today_unread';
  if (!t.listLoaded || !t.liveLoaded) return 'today_loading';
  if (t.failing) return 'today_failing';
  if (t.bad) return 'today_sync_off';
  if (t.neverRead) return 'today_never';
  return t.todo ? 'today_todo' : 'today_clear';
}

/* --------------------------------- the tour --------------------------------- */
const T = '[data-section="today"] ';
const O = '[data-section="orders"] ';
const C = '[data-section="check"] ';
const R = '[data-section="reprice"] ';
const V = '[data-section="live"] ';
const P = {
  sections: { sel: '.shein-sections', hl: 'The sections', title: 'These move between the parts of the SHEIN page.', points: ['Each section keeps what you were doing in it while you look at another one.'] },

  tHealth: { sel: `${T}.shein-today-health`, hl: 'The line at the top', title: 'This line is about the automatic sync.', points: ['It says that the sync is working, that it is off, that SHEIN is not connected, or that SHEIN sales have not reached Shopify.', 'When it could not be read, it says so.'] },
  tUnread: { sel: `${T}[data-unread]`, hl: 'A part that was not read', title: 'This part was not read.', points: ['The line names the part and, under it, the reason.', 'Press “Try again” on the line.'] },
  tFailing: { sel: `${T}[data-today="failing"]`, hl: 'The red line', title: 'These SHEIN sales are still in Shopify’s stock.', points: ['The number is how many sales could not be taken off Shopify.', '“Fix now” opens the “Automatic sync” section. It changes nothing by itself.'] },
  tNever: { sel: `${T}[data-today="never"]`, hl: 'The grey line', title: 'The list of shoes is empty.', points: ['“Go to Shoes on SHEIN” opens that section. It changes nothing.'] },
  tRow: { sel: ['not_on_shein', 'blocked', 'out_of_date', 'error'].map((k) => `${T}[data-today="${k}"]`).join(', '), hl: 'One line', title: 'One line is one kind of work.', points: ['The number is how many sizes or shoes are waiting.', 'The grey words say what is behind the number.', 'The button opens the “Shoes on SHEIN” section with those shoes. It sends nothing to SHEIN.'] },
  tClear: { sel: `${T}[data-today="clear"]`, hl: 'Nothing to do', title: 'No line is waiting.', points: ['This is shown only when both parts were read and every count is 0.'] },
  tCard: { sel: `${T}.shein-today`, hl: 'Today', title: 'This is the list of what needs you.', points: ['The first line is about the automatic sync.', 'Under it comes one line for each kind of work that is waiting.'] },

  oError: { sel: `${O}[data-testid="sho-error"]`, hl: 'The red message', title: 'The orders could not be read.', points: ['It says why.', 'Press “↻ Try again” to read once more.'] },
  oLoading: { sel: `${O}[data-testid="sho-loading"]`, hl: 'Loading', title: 'The orders are being read.', points: ['They come from our own records.'] },
  oSyncOff: { sel: `${O}[data-testid="sho-sync-off"]`, hl: 'The yellow line', title: 'The automatic sync is off.', points: ['While it is off, new SHEIN orders are not recorded here.'] },
  oSearch: { sel: `${O}.ebl-filters`, hl: 'Search and period', title: 'These choose which orders are read and shown.', points: ['Type an order number, a shoe, a SKU or a size.', 'The box next to it picks the period: “Last 7 days”, “Last 30 days”, “Last 90 days” or “This year”.', 'An order still waiting to go is listed in every period.'] },
  oStates: { sel: `${O}.ebo-filters`, hl: 'The statuses', title: 'These show the orders of one status.', points: ['The number is how many orders have that status.', '“All” shows every order again.', 'A status with no order is not shown.'] },
  oPick: { sel: `${O}[data-pick-bar="shein"]`, hl: 'The pick list', title: 'This makes the pick list.', points: ['The button that starts with “Select awaiting shipment” ticks every order that still has to leave.', 'The button that starts with “Download pick list” saves a PDF of the ticked orders, with one entry for each pair.', 'It is off while no order is ticked.', 'Nothing here changes an order.'] },
  oEmpty: { sel: `${O}[data-testid="sho-empty"]`, hl: 'The empty list', title: 'This line says that no order is shown.', points: ['“Nothing matches.” means the search or the status hides every order.', 'The other line means no order is recorded for the period.'] },
  oTable: { sel: `${O}.sho-table`, hl: 'The orders', title: 'One line is one SHEIN order.', points: ['The first column is the tick box for the pick list.', 'Then come the order number, the time it was sold in EST, and its pairs.', 'Each pair shows the shoe, the SKU, the size and its own state.', 'The last column is the status of the order.'] },

  cFile: { sel: `${C}[data-guide="chk-file"]`, hl: 'The export file', title: 'The check starts from SHEIN’s export file.', points: ['The first button chooses the file. Before a file is chosen it says “Choose SHEIN export (.xlsx)”.', 'When “↻ Read Shopify again” is shown, it reads the list of Shopify sizes once more.', 'Choosing a file and reading Shopify change nothing on SHEIN or Shopify.'] },
  cError: { sel: `${C}[data-testid="chk-error"]`, hl: 'The red message', title: 'This message is about the last read.', points: ['It says what could not be read, or what may be missing.'] },
  cGone: { sel: `${C}[data-file-gone]`, hl: 'The yellow line', title: 'The file has to be chosen again.', points: ['A file is held only in this tab.'] },
  cTabs: { sel: `${C}[data-guide="chk-tabs"]`, hl: 'Problems, Match sizes, Fix & download', title: 'These are the three parts of the check.', points: ['“Problems” lists every finding.', '“Match sizes” is where you pick the right Shopify SKU for a SHEIN size.', '“Fix & download” makes a stock file to upload in SHEIN Seller Center.'] },
  cTiles: { sel: `${C}[data-guide="chk-tiles"]`, hl: 'The findings', title: 'Each tile counts one kind of finding.', points: ['Press a tile to see only those sizes. Press it again to go back.', 'The last tile counts the sizes that are OK.'] },
  cList: { sel: `${C}[data-guide="chk-list"]`, hl: 'The sizes', title: 'One line is one SHEIN size.', points: ['It shows the SKU, the size on SHEIN, the size on Shopify, and the stock on each side.', '“Finding” says what is wrong, or OK.', '“Only problems” hides the sizes that are fine. “Everything” shows them all.'] },
  cEmpty: { sel: `${C}[data-testid="chk-empty"]`, hl: 'The empty list', title: 'This line says why no size is shown.', points: ['“No problems found.” means no size has a red or a yellow finding.', '“Nothing matches.” means the search or the tile hides every size.'] },
  mCard: { sel: `${C}[data-guide="chk-match"]`, hl: 'Match sizes', title: 'This lists the SHEIN shoes to match.', points: ['“Needs a match”, “Matched” and “All” choose which shoes are listed.', 'The number is how many shoes each one holds.'] },
  mEmpty: { sel: `${C}[data-testid="shm-empty"]`, hl: 'The empty list', title: 'This line says that no shoe is listed.', points: ['Press “All” to see every shoe of the export.'] },
  mShoe: { sel: `${C}.shm-group`, hl: 'One shoe', title: 'One card is one SHEIN shoe.', points: ['Press it to open its sizes. Press it again to close it.', 'A label counts the sizes that need a match, and those matched.'] },
  mEditor: { sel: `${C}.shm-group.open .shm-editor .ap-tablewrap`, hl: 'The sizes of this shoe', title: 'One row is one SHEIN size.', points: ['“SKU on SHEIN now” is what SHEIN carries today.', '“Should carry” is the box where you choose the right Shopify SKU.', '“Shopify stock” is the stock of the SKU you chose.'] },
  mSave: { sel: `${C}.shm-group.open [data-guide="shm-save"]`, hl: 'Save', title: 'This saves the matches of this shoe.', points: ['The first button saves them in our records, for the whole team. It sends nothing to SHEIN.', '“Save to SHEIN” is switched off for everyone.'] },
  fError: { sel: `${C}[data-testid="shf-error"]`, hl: 'The red message', title: 'A file could not be read.', points: ['It says which one, and why.'] },
  fStats: { sel: `${C}[data-guide="shf-stats"]`, hl: 'The numbers', title: 'These say what the file would change.', points: ['They count the SHEIN sizes whose stock changes, and those set to 0.', 'They also count the SKUs to change and the sizes to add by hand on SHEIN.'] },
  fDownloads: { sel: `${C}[data-guide="shf-downloads"]`, hl: 'The two files', title: 'These save files on this device.', points: ['The first is the stock file for SHEIN Seller Center.', 'The second is the list of what to change by hand on SHEIN.', 'Neither button sends anything to SHEIN.'] },
  fVerify: { sel: `${C}[data-testid="shf-verify"]`, hl: 'The check of the file', title: 'This line says whether the file was saved.', points: ['“✓ Checked” means the filled template passed and was downloaded.', '“✗ Not downloaded” means it failed, and no file was saved.'] },
  fMore: { sel: `${C}[data-adv="fixadv"] > summary`, hl: 'More options', title: 'This opens the optional files and the AI.', points: ['SHEIN’s orders export holds back pairs sold on SHEIN but not shipped yet.', 'SHEIN’s inventory template makes a file that uploads as it is.', 'The AI only suggests links for SKUs Shopify no longer has.'] },

  rFiles: { sel: `${R}[data-guide="sr-files"]`, hl: 'Step 1', title: 'This step takes SHEIN’s export file.', points: ['Your file is only read. It is never changed.', 'When a file is read, the numbers say how many listings can be priced and how many are skipped.', '“More options” holds SHEIN’s price template. One is built in.'] },
  rFileErr: { sel: `${R}.er-file.bad`, hl: 'The file that was not read', title: 'This file could not be used.', points: ['The red line under it says why.'] },
  rPrices: { sel: `${R}[data-guide="sr-prices"]`, hl: 'Step 2', title: 'This step fetches today’s market prices.', points: ['The bar shows how many prices are in.', 'The button fetches, pauses or resumes.', '“Clear saved prices” forgets today’s prices, so they are all fetched again.', 'It only reads prices.'] },
  rBuild: { sel: `${R}[data-guide="sr-build"]`, hl: 'Step 3', title: 'This step builds the file for SHEIN.', points: ['“Markup over market” is the percent added to the market price.', '“Build upload file” works out the cuts and checks the file.', 'It sends nothing to SHEIN.'] },
  rResult: { sel: `${R}[data-guide="sr-result"]`, hl: 'The result', title: 'This is what the run worked out.', points: ['The numbers count the prices lowered and the prices kept, with the reason they were kept.', 'When a file was built, the box under them is the check of the file.', 'The download button for the upload file works only when the check passed.'] },

  vConnect: { sel: `${V}[data-connect]`, hl: 'The connection', title: 'This line says whether SHEIN is connected.', points: ['Without the connection nothing syncs.', 'When it could not be read, a line here says so.'] },
  vLoading: { sel: `${V}[data-testid="shv-loading"]`, hl: 'Loading', title: 'The sync is being read.', points: ['Wait until the tiles appear.'] },
  vFailed: { sel: `${V}[data-testid="shv-load-failed"]`, hl: 'The red line', title: 'The sync was not loaded.', points: ['It says why.', 'Press “↻ Try again”.'] },
  vTiles: { sel: `${V}[data-guide="shv-tiles"]`, hl: 'The tiles', title: 'Each tile is one part of the sync.', points: ['“SHEIN sales → Shopify” takes each pair SHEIN sells off Shopify’s stock.', 'The number tile counts the pairs taken off Shopify in the last 24 hours.', 'When a red tile is shown, it counts SHEIN sales that are not off Shopify yet.', '“Shopify stock → SHEIN” sends a Shopify stock change to SHEIN.', '“SHEIN orders in Shopify” writes each SHEIN order into Shopify.'] },
  vRetry: { sel: `${V}[data-guide="shv-retry"]`, hl: 'Retry', title: 'This tries the failed sales again.', points: ['It tries again to take those pairs off Shopify’s stock.', 'A line under it then says how many went through.'] },
  vSales: { sel: `${V}[data-guide="shv-sales"]`, hl: 'Latest SHEIN sales', title: 'This opens the latest SHEIN sales.', points: ['Each row is one pair SHEIN sold.', 'The “Shopify” column says whether the pair is off Shopify.', 'A red row is a sale that is not off Shopify, with the reason under it.'] },
  vAdv: { sel: `${V}[data-adv="liveadv"] > summary`, hl: 'Advanced', title: 'This opens the full check.', points: ['It stays open while a check runs, while the sales sync is off, and while a red message is shown.'] },
  vSwitches: { sel: `${V}[data-sync-switches]`, hl: 'The sync switches', title: 'Each button turns one part of the sync on or off.', points: ['A switch works at once, on the live store.', '“Turn on SHEIN sales → Shopify…” first asks one question in a box.', '“Turn on Shopify → SHEIN” needs the sales sync on and the box “4seller’s SHEIN sync is paused” ticked.', 'Turning “SHEIN sales → Shopify” off asks you to confirm first.'] },
  vAsk: { sel: `${V}[data-guide="shv-ask"]`, hl: 'The question', title: 'This asks about orders already sold.', points: ['Ticked, the SHEIN orders sold but not shipped yet are also taken off Shopify.', '“Turn on” switches the sync on. “Cancel” leaves it off.'] },
  vModes: { sel: `${V}[data-guide="shv-modes"]`, hl: 'The three modes', title: 'These pick what the full check does.', points: ['“Preview (changes nothing)” reads everything and records in our own records what a fix would do. It writes nothing to SHEIN and nothing to Shopify.', '“Fix stock” writes stock to SHEIN, and can delist, list again or ask SHEIN to delete a whole shoe.', '“Fix stock + SKUs” does the same and also sends SKU changes to SHEIN.', 'Neither fix writes to Shopify.', 'The grey line under them says what the picked mode does.'] },
  vStart: { sel: `${V}[data-guide="shv-start"]`, hl: 'Start and Stop', title: 'These start and stop the full check.', points: ['The button that starts with “Start:” names the mode it will run.', 'For a mode that changes SHEIN it asks you to confirm first.', 'While a check runs, “Stop” ends it after the product it is on.', 'When the button that starts with “⬇ This run” is shown, it saves the last check as a file.'] },
  vError: { sel: `${V}[data-testid="shv-error"]`, hl: 'The red message', title: 'The last step did not go through.', points: ['It says what was refused or what failed.', 'A request to SHEIN or Shopify may still have gone through: reload and check.'] },
  vRun: { sel: `${V}[data-guide="shv-run"]`, hl: 'The last check', title: 'This line is the last full check.', points: ['It names the mode, how the check stands, when it started and who started it.', 'The tiles under it count what it found or changed.'] },
  vItems: { sel: `${V}[data-guide="shv-items"]`, hl: 'Size by size', title: 'This lists the last check, one SHEIN size on each line.', points: ['“Changed”, “Needs a person”, “Not changed”, “Errors” and “Every size” choose which sizes are listed.', 'The “SHEIN” column is the stock before and the stock the check aimed for.', '“What happened” says what the check did, or would do in a preview.', 'The list on the screen holds the first 3,000 sizes of a run. The file has every one.'] },
};

const TOURS = {
  today_unread: ['tUnread', 'tHealth', 'tRow'], today_loading: ['tCard', 'sections'], today_failing: ['tFailing', 'tHealth', 'tRow'],
  today_sync_off: ['tHealth', 'sections', 'tRow'], today_never: ['tNever', 'tHealth'], today_todo: ['tRow', 'tHealth', 'sections'], today_clear: ['tClear', 'tHealth', 'sections'],
  orders_load_error: ['oError', 'oSearch'], orders_loading: ['oLoading', 'oSearch'], orders_stale: ['oError', 'oTable', 'oPick'],
  orders_empty: ['oEmpty', 'oSearch', 'oSyncOff'], orders_no_match: ['oSearch', 'oStates', 'oEmpty'], orders_picked: ['oPick', 'oTable'],
  orders_sync_off: ['oSyncOff', 'oTable', 'oPick'], orders_ready: ['oTable', 'oStates', 'oSearch', 'oPick'],
  check_reading: ['cFile'], check_file_bad: ['cError', 'cFile'], check_file_gone: ['cGone', 'cFile'], check_start: ['cFile', 'sections'],
  check_shopify_failed: ['cError', 'cFile'], check_warning: ['cError', 'cFile', 'cTabs'],
  match_open: ['mEditor', 'mSave', 'mCard'], match_none: ['mEmpty', 'mCard', 'cTabs'], match_no_match: ['mCard', 'mEmpty'], match_ready: ['mShoe', 'mCard', 'cTabs'],
  fix_error: ['fError', 'fMore'], fix_not_downloaded: ['fVerify', 'fMore', 'fDownloads'], fix_ready: ['fDownloads', 'fStats', 'fMore', 'cTabs'],
  check_clean: ['cEmpty', 'cTiles', 'cTabs'], check_no_match: ['cEmpty', 'cTiles', 'cList'], check_results: ['cTiles', 'cList', 'cTabs', 'cFile'],
  price_start: ['rFiles', 'sections'], price_file_bad: ['rFileErr', 'rFiles'], price_nothing_to_price: ['rFiles'],
  price_fetching: ['rPrices', 'rFiles'], price_lookups_failed: ['rPrices'], price_fetch: ['rPrices', 'rFiles', 'rBuild'],
  price_template_bad: ['rBuild', 'rFiles'], price_markup_bad: ['rBuild'], price_verify_failed: ['rResult', 'rBuild', 'rFiles'],
  price_nothing_to_cut: ['rResult', 'rBuild'], price_built: ['rResult', 'rBuild'], price_build: ['rBuild', 'rPrices', 'rFiles'],
  live_refused: ['vConnect'], live_loading: ['vConnect', 'vLoading'], live_status_error: ['vConnect'], live_not_set_up: ['vConnect', 'sections'],
  live_connect_failed: ['vConnect'], live_not_connected: ['vConnect'], live_load_error: ['vFailed', 'vConnect'],
  live_turning_on: ['vAsk', 'vSwitches', 'vTiles'], live_running_preview: ['vStart', 'vRun', 'vItems'], live_running_fix: ['vStart', 'vRun', 'vItems'],
  live_error: ['vError', 'vTiles', 'vSales'], live_fix_chosen: ['vModes', 'vStart', 'vTiles'],
  live_failing: ['vTiles', 'vRetry', 'vSales'], live_sync_off: ['vTiles', 'vSwitches', 'vAdv'], live_run_ended: ['vRun', 'vStart', 'vItems'],
  live_ready: ['vTiles', 'vSales', 'vAdv', 'vSwitches', 'vModes', 'vStart', 'vItems', 'vConnect'],
  holder_check: ['cFile', 'cError', 'sections'], holder_live: ['vConnect', 'sections'],
};
// The parts only an account with the switches has. They are not on the screen for the others, and
// their words (the names of the switch buttons, Retry) must not reach those readers either.
const SWITCH_ONLY = new Set(['vSwitches', 'vRetry', 'vAsk']);

export function sheinTour(key, reader = 'admin') {
  const fallback = reader === 'holder' ? 'holder_check' : 'today_clear';
  const steps = TOURS[sheinHelpFor(reader)[key] ? key : fallback] || TOURS[fallback];
  return steps.filter((p) => reader === 'admin' || !SWITCH_ONLY.has(p)).map((p) => P[p]);
}
