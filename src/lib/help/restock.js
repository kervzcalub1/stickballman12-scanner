// The "?" guide on the Restock page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx. The page has three screens that are never on screen together,
// so there are three guides here, each with the usual three pure pieces:
//   RESTOCK_HELP          the Restock list tab and the Fast sellers tab   (Restock.jsx)
//   RESTOCK_SETTINGS_HELP the admin's "Settings & Telegram" tab           (Restock.jsx)
//   RESTOCK_GALLERY_HELP  the Gallery tab, and the supplier's Low Stock page (RestockGallery.jsx)
// Pure: no React, no server. Keep it in step with docs/context/restock.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The list and the gallery
// only SHOW: nothing on them changes stock, a listing or an order. The page already says its
// own rule above the list (how many pairs, how many days); the guide points at that text and
// never repeats its numbers.

/* ── The Restock list and the Fast sellers tab ───────────────────────────────────────── */
export const RESTOCK_HELP = {
  loading: { tone: 'ok', title: 'The list is loading.',
    why: 'The page is reading the list the server saved. This read does not ask Shopify again.',
    steps: ['Wait until the shoes appear.'] },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No shoe is shown, and that does not mean nothing needs a restock.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check your connection and tell a lead what the red message says.'] },
  scan_not_found: { tone: 'warn', title: 'That barcode was not turned into a shoe.',
    why: 'The digits did not match a shoe on this tab as a style code, and the barcode lookup did not return a shoe. The line under the search box says so.',
    steps: ['Type the style code printed on the box label into the search box and press “Search”.', 'Or scan the box barcode once more, in case the scan was not read in full.'],
    tip: 'No shoe is opened after a barcode that was not found, so the list below is not the answer for the box in your hand.' },
  scan_lookup_error: { tone: 'stop', title: 'The barcode could not be looked up.',
    why: 'The lookup itself did not work, and the line under the search box says why. This says nothing about the barcode: it may be a good one.',
    steps: ['Scan the barcode again.', 'If it fails again, type the style code printed on the box label and press “Search”.'] },
  scan_not_taken: { tone: 'warn', title: 'The last search or scan was not taken.',
    why: 'This guide was open when the keys came in, so the page did not search. A scan gun types like a keyboard.',
    steps: ['Scan the barcode again, or type the style code again and press “Search”.'] },
  error: { tone: 'stop', title: 'The red message says what did not work.',
    why: 'A refresh, a file or a new read of the list failed. The shoes still on the screen are from the last read that worked.',
    steps: ['Read the red message.', 'Press “Refresh” to work the list out again, or press the button you pressed before once more.', 'If it says “Rate limit exceeded.”, wait a minute first.'] },
  running: { tone: 'ok', title: 'The list is being worked out again.',
    why: 'The server is reading the sales and the stock. It takes about half a minute, and it goes on even when you leave this page.',
    steps: ['Wait until the button says “Refresh” again. The line next to it then says when the list was last worked out.', 'When shoes are already shown, they are from the list before, and you can go on reading them.'] },
  run_error: { tone: 'warn', title: 'The last refresh did not finish.',
    why: 'The red line under the top text says why. When it ends with “The list below is the last good one.”, the shoes shown are from the run before, so they can be out of date.',
    steps: ['Read the reason in the red line, and do what it asks when it asks for something.', 'Press “Refresh” to try again.', 'Look at the time after “Updated” to see how old the list on the screen is.'] },
  not_worked: { tone: 'warn', title: 'The list has not been worked out yet.',
    why: 'No list is saved, so there is nothing to show. An empty page here does not mean that nothing needs a restock.',
    steps: ['Press “Refresh”.', 'Wait about half a minute until the shoes appear.'] },
  search_none: { tone: 'ok', title: 'No shoe matches the search.',
    why: 'A search on this tab looks at every shoe that is listed on Shopify or that sold in the days the message names. No such shoe has these words in its name or its style code.',
    steps: ['Check the style code on the box label and search again.', 'Press “Clear” to go back to the Restock list.'] },
  fast_search_none: { tone: 'ok', title: 'No fast seller matches the search.',
    why: 'This tab holds only the shoes that sold enough pairs to be a fast seller. The message on the screen says how many pairs and how many days.',
    steps: ['Press the “Restock list” tab and search there. That search looks at every shoe that is listed or sold.', 'Or press “Clear” to see all the fast sellers again.'] },
  fast_none: { tone: 'ok', title: 'There is no fast seller.',
    why: 'No shoe sold enough pairs in the sales window. The message on the screen says how many pairs and how many days.',
    steps: ['Press “Refresh” when you think the list is old. The time after “Updated” says how old it is.'] },
  group_none: { tone: 'ok', title: 'No shoe is in this group.',
    why: 'You picked one group with the buttons “Sold out”, “Running low” and “Sizes sold out”, and no shoe on the list is in it now.',
    steps: ['Press “All” to see the whole list.', 'When the box that starts with “Also show the” is not ticked, covered shoes are left out of every group. Tick it to see whether this group has any.'] },
  all_covered: { tone: 'ok', title: 'Every shoe that needs a restock is already covered.',
    why: 'Good sellers are low or sold out, but pairs we hold unlisted, pairs on pre-sell or pairs on the way already cover them. Those shoes are left off the list until you ask for them.',
    steps: ['Tick the box that starts with “Also show the” to see them.', 'Each of them then carries the “Covered” badge.'] },
  nothing: { tone: 'ok', title: 'Nothing needs a restock.',
    why: 'No good seller is low or sold out in the saved list.',
    steps: ['Look at the time after “Updated” to see how old the list is.', 'Press “Refresh” to work it out again from the sales and the stock of now.'] },
  shoe_open: { tone: 'ok', title: 'One shoe is open, with a list to buy.',
    why: 'The table has one line for each size. The “Buy” column is a starting number, not an order: the text under the table says how it is worked out.',
    steps: ['Read the sizes. A size that is sold out says “Sold out” in the “Stock lasts” column.', 'Press the button that starts with “Copy the list” to copy the style code and the sizes to buy.',
      'Paste the list into a buying request or a purchase order. “Open Buying Requests” opens the buying page.', 'Press the top of the card again to close the shoe.'],
    tip: 'Copying the list orders nothing. A pair is bought only when a buying request or a purchase order is made for it.' },
  shoe_open_no_list: { tone: 'ok', title: 'One shoe is open, and it has no list to copy.',
    why: 'The grey text under the table gives the reason. It is one of three: the pairs we have and the pairs coming already cover the sales, Shopify has no quantity for a size, or the sales have no size on them.',
    steps: ['Read the grey text under the table.', 'When it says “Fix the quantity on Shopify, then Refresh.”, the “In stock” column shows “Unknown” for the size that has no quantity.', 'Press the top of the card again to close the shoe.'] },
  search: { tone: 'ok', title: 'These are the shoes that match your search.',
    why: 'A search looks at every shoe that is listed on Shopify or that sold in the sales window, good seller or not. So a shoe here may need no restock at all.',
    steps: ['Read the badge on each card: “Sold out”, “Running low”, “Sizes sold out”, “Stock unknown” or “In stock”.', 'Press a card to see its sizes.', 'Press “Clear” to go back to the Restock list.'] },
  fast_search: { tone: 'ok', title: 'These are the fast sellers that match your search.',
    why: 'The search on this tab looks only at the fast sellers.',
    steps: ['Press a card to see its sizes.', 'Press “Clear” to see all the fast sellers again.', 'To search a shoe that is not a fast seller, press the “Restock list” tab and search there.'] },
  fast: { tone: 'ok', title: 'These are the fast sellers, the most sold first.',
    why: 'The text at the top says how many pairs a shoe must have sold, and in how many days. A fast seller is on this tab whether it is low or not.',
    steps: ['Read the badge on each card to see how its stock is.', 'Press a card to see its sizes.', 'Press “Download Excel” to save every fast seller in one file, not only the ones on the screen.',
      'When “Show 200 more” is shown at the bottom, press it to see more shoes.'] },
  with_covered: { tone: 'ok', title: 'The list also shows the shoes that are already covered.',
    why: 'The box that starts with “Also show the” is ticked. A shoe with the “Covered” badge is sold out, running low or has a size sold out on Shopify, but pairs we hold unlisted, pairs on pre-sell or pairs on the way already cover it.',
    steps: ['Buy for the shoes without the “Covered” badge first.', 'Untick the box to see only the shoes that are not covered.'] },
  group: { tone: 'ok', title: 'The list shows one group only.',
    why: 'One of the buttons “Sold out”, “Running low” and “Sizes sold out” is on, so the other shoes that need a restock are not shown.',
    steps: ['Press “All” to see the whole list.', 'Press a card to see its sizes and what to buy.'] },
  ready: { tone: 'ok', title: 'These good sellers are low or sold out.',
    why: 'The text at the top says the rule a shoe is on this list by. The sold-out shoes come first, then the ones running low, then the ones with a size sold out.',
    steps: ['Press a card to see its sizes and how many pairs to buy.', 'Press the button that starts with “Copy the list” in the open card, then paste the list into a buying request or a purchase order.',
      'Use “Sold out”, “Running low” and “Sizes sold out” to see one group only.', 'Search a name or a style code, or scan a box barcode, to check any shoe.', 'Press “Refresh” to work the list out again.'],
    tip: 'Stock on this page is what Shopify holds. Nothing here changes stock, a listing or an order.' },
};

/**
 * Which text fits the list / Fast sellers screen. Order: the first read, then the answer to
 * what the person just did (a scan or search), then errors, then a run in progress, then the
 * exact reason nothing is listed, then an open shoe, then the ordinary states.
 *   s = { loaded, error, fast, q, rows, worked, running, runError, note, state, covered, coveredCount, coveredShown, open, openList }
 *   coveredShown = a shoe with the “Covered” badge is among the rows on the screen
 *   note = '' | 'looking' | 'found' | 'not_found' | 'lookup_error' | 'guide' (the line under the search box)
 */
export function restockHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.note === 'lookup_error') return 'scan_lookup_error';
  if (s.note === 'not_found') return 'scan_not_found';
  if (s.note === 'guide') return 'scan_not_taken';
  if (s.error) return 'error';
  if (s.running) return 'running';
  if (s.runError) return 'run_error';
  if (!s.rows) {
    if (!s.worked) return 'not_worked';
    if (s.q) return s.fast ? 'fast_search_none' : 'search_none';
    if (s.fast) return 'fast_none';
    if (s.state) return 'group_none';
    return !s.covered && s.coveredCount > 0 ? 'all_covered' : 'nothing';
  }
  if (s.open) return s.openList ? 'shoe_open' : 'shoe_open_no_list';
  if (s.q) return s.fast ? 'fast_search' : 'search';
  if (s.fast) return 'fast';
  if (s.covered && s.coveredShown) return 'with_covered';
  if (s.state) return 'group';
  return 'ready';
}

const L = {
  tabs: { sel: '.app > .tabs', hl: 'The tabs', title: 'These tabs are the views of the page.', points: ['“Restock list” shows the good sellers that are low or sold out.', '“Fast sellers” shows every good seller, the most sold first, low or not.', '“Gallery (supplier view)” shows the low and sold-out shoes as photos, the way a supplier sees them.', 'When a tab named “Settings & Telegram” is shown, it is for admins.'] },
  rule: { sel: '.rs-rule', hl: 'The rule', title: 'This text says which shoes are on the tab.', points: ['It names how many pairs a shoe must have sold and in how many days.', 'These are the numbers the list on the screen was worked out with.', 'Stock is what Shopify holds.'] },
  run: { sel: '.rs-run', hl: 'Updated and Refresh', title: 'This says how old the list is.', points: ['The time after “Updated” is when the list was last worked out, in EST.', '“Refresh” works it out again on the server. It takes about half a minute.', 'While it runs, the button says “Working…” and cannot be pressed.', 'On the Fast sellers tab, “Download Excel” saves every fast seller in one file.'] },
  runerr: { sel: '.rs-err', hl: 'The red line', title: 'The last refresh did not finish.', points: ['This line gives the reason.', 'When it ends with “The list below is the last good one.”, the shoes shown are from the run before.'] },
  search: { sel: '.rs-head .xl-search', hl: 'The search box', title: 'Search a shoe, or scan its box.', points: ['Type part of a name or a style code and press “Search”.', 'A scan gun can scan a box barcode into this box. Press on the box first so the scan lands in it.', 'When the barcode is found, the page searches that shoe, and opens it when it is on this tab.', 'When “Clear” is shown, it takes the search away.'] },
  note: { sel: '[data-testid="rs-note"]', hl: 'The answer to your search or scan', title: 'This line is about the last search or scan.', points: ['After a barcode it names the shoe that was found, and its size when the barcode gives one.', 'When nothing was found or looked up, it says what to do next.'] },
  filters: { sel: '.rs-filters', hl: 'The groups', title: 'These buttons show one group of shoes.', points: ['The number on each button counts the shoes in that group that are not covered yet.', 'The box under them adds the shoes that are already covered by pairs here, on pre-sell or on the way.'] },
  error: { sel: '[data-testid="rs-error"]', hl: 'The red message', title: 'This message says what did not work.', points: ['It goes away when the list is read again without a problem.'] },
  failed: { sel: '[data-testid="rs-load-failed"]', hl: 'Try again', title: 'The list was not loaded.', points: ['Press “↻ Try again” to read the list once more.'] },
  loading: { sel: '[data-testid="rs-loading"]', hl: 'Loading', title: 'The list is loading.', points: ['Wait until the shoes appear.'] },
  empty: { sel: '[data-testid="rs-empty"]', hl: 'Why nothing is shown', title: 'This box says why no shoe is shown.', points: ['Read it: it gives the exact reason, and what to press.'] },
  count: { sel: '.rs-count', hl: 'How many shoes', title: 'This line counts the shoes below.', points: ['After a search it also says what was searched.'] },
  card: { sel: '[data-testid="rs-list"] .rs-shoe', hl: 'One shoe', title: 'Each card is one shoe.', points: ['The badge says how its stock is: “Sold out”, “Running low”, “Sizes sold out”, “Stock unknown” or “In stock”.', 'Next to it are the pairs left on Shopify, the pairs sold in the sales window, and after “Out:” the sizes that are sold out.',
    'A second line, when it is there, counts the pairs we hold that are not listed yet, the pairs on pre-sell, the pairs on the way and the pairs approved to buy.', 'A “Covered” badge means those pairs already cover the shoe.', 'Press the card to open its sizes. Press it again to close them.'] },
  sizes: { sel: '.rs-shoe.open .rs-table-wrap', hl: 'The sizes of the open shoe', title: 'One line is one size.', points: ['“In stock” is what Shopify holds, and “Sold” is what sold in the sales window.', '“Stock lasts” is how long that stock lasts at the same sales.', 'The next four columns are pairs that are ours or coming: here and not listed, on pre-sell, on the way, and approved to buy.',
    '“Buy” is the starting number of pairs to buy for that size. The pairs approved to buy are shown, but they are not taken off it.', 'After a scan of a barcode that gives a size, that size is marked in the table.'] },
  buy: { sel: '.rs-shoe.open [data-guide="rs-buy"]', hl: 'The list to buy', title: 'Copy this list into a request or an order.', points: ['The button that starts with “Copy the list” copies the style code and one line for each size to buy.', 'The page says “Copied.” only when the copy worked. When it says it could not copy, select the list under the buttons and copy it by hand.', '“Open Buying Requests” opens the buying page. Copying orders nothing by itself.'] },
  nolist: { sel: '.rs-shoe.open [data-testid="rs-nolist"]', hl: 'Why there is no list', title: 'This shoe has no list to copy.', points: ['The text gives the reason: the sales are already covered, Shopify has no quantity for a size, or the sales have no size.'] },
  more: { sel: '[data-testid="rs-more"]', hl: 'More shoes', title: 'Only the first part of the list is shown.', points: ['Press “Show 200 more” to add the next shoes to the page.'] },
};

export function restockTour(key) {
  const k = RESTOCK_HELP[key] ? key : 'ready';
  const body = ['count', 'card', 'sizes', 'buy', 'nolist', 'more'];
  const order = {
    loading: ['loading', 'tabs'],
    load_error: ['error', 'failed', 'tabs'],
    scan_not_found: ['note', 'search', 'empty', ...body],
    scan_lookup_error: ['note', 'search', 'empty', ...body],
    scan_not_taken: ['note', 'search', 'empty', ...body],
    error: ['error', 'run', 'runerr', 'search', 'empty', ...body],
    running: ['run', 'rule', 'empty', ...body],
    run_error: ['runerr', 'run', 'empty', ...body],
    not_worked: ['empty', 'run', 'tabs'],
    search_none: ['empty', 'search', 'note', 'tabs'],
    fast_search_none: ['empty', 'search', 'note', 'tabs'],
    fast_none: ['empty', 'rule', 'run', 'tabs'],
    group_none: ['empty', 'filters', 'run'],
    all_covered: ['empty', 'filters', 'run'],
    nothing: ['empty', 'run', 'rule', 'search', 'tabs'],
    shoe_open: ['sizes', 'buy', 'note', 'search', 'card', 'more'],
    shoe_open_no_list: ['sizes', 'nolist', 'note', 'search', 'card', 'more'],
    search: ['count', 'search', 'note', 'card', 'more', 'tabs'],
    fast_search: ['count', 'search', 'note', 'card', 'more', 'tabs'],
    fast: ['rule', 'run', 'search', 'count', 'card', 'more', 'tabs'],
    with_covered: ['filters', 'card', 'count', 'more', 'run'],
    group: ['filters', 'count', 'card', 'more', 'run'],
    ready: ['rule', 'run', 'search', 'filters', 'count', 'card', 'more', 'tabs'],
  }[k];
  return order.map((p) => L[p]);
}

/* ── Settings & Telegram (admins) ────────────────────────────────────────────────────── */
export const RESTOCK_SETTINGS_HELP = {
  loading: { tone: 'ok', title: 'The settings are loading.',
    why: 'The page is reading the three numbers and the saved Telegram group.',
    steps: ['Wait until the boxes appear.'] },
  load_error: { tone: 'stop', title: 'The settings were not loaded.',
    why: 'The line that starts with ⚠ says why. Nothing was changed.',
    steps: ['Press “↻ Try again”.'] },
  error: { tone: 'stop', title: 'The last press did not work.',
    why: 'The line that starts with ⚠ under the buttons says why. It can be a number that is not allowed, a chat id that has the wrong shape, no chat saved yet, or Telegram refusing the message.',
    steps: ['Read the line that starts with ⚠.', 'Correct what it names, then press the same button again.', 'When it asks whether the bot is a member of the chat, add the bot to the Telegram group first.'] },
  unsaved: { tone: 'warn', title: 'The numbers are changed but not saved.',
    why: 'One of the three boxes under “What counts as a restock” differs from what is saved. The list still uses the saved numbers until you press “Save” next to those boxes.',
    steps: ['Press the “Save” button next to the three boxes to keep the new numbers. The list is then worked out again on the server.', 'To keep the old numbers, put the boxes back or leave this tab without saving.'],
    tip: 'The numbers are for everyone: the Restock list, the Fast sellers tab and the Telegram alerts all use them.' },
  no_chat: { tone: 'warn', title: 'No Telegram group is saved.',
    why: 'The yellow line says it: with no group saved, nothing is posted. The list on the other tabs works the same without a group.',
    steps: ['Follow the numbered steps on the screen to make the group and add the bot.', 'Paste the chat id into the box and press the “Save” button next to it.', 'Press “Send a test” and look for the test message in the group.'] },
  ready: { tone: 'ok', title: 'These are the restock numbers and the Telegram group.',
    why: 'The three numbers decide which shoes count as a good seller and as running low. The group is where the restock alerts are posted, and the grey text above the steps says when.',
    steps: ['Change a number and press the “Save” button next to the boxes. The list is then worked out again.', 'To change the group, type the new chat id and press the “Save” button next to it. Empty the box and save to stop the posts.',
      'Press “Send a test” to check that the bot can post to the group.', '“Send the list now”, “Send the Excel report now” and “Send and pin the intro again” each send something to the group when you press them.', 'Read the line under the buttons after each press. It says what happened.'] },
};

/** s = { loaded, error, unsaved, noChat } */
export function restockSettingsHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.unsaved) return 'unsaved';
  if (s.noChat) return 'no_chat';
  return 'ready';
}

const S = {
  wait: { sel: '[data-testid="rs-set-wait"]', hl: 'The settings', title: 'The settings are not on the screen yet.', points: ['While they load, this box says “Loading…”.', 'When the read failed, it says why, and “↻ Try again” reads them once more.'] },
  msg: { sel: '[data-testid="rs-set-msg"]', hl: 'What the last press did', title: 'This line is about the last button you pressed.', points: ['A line that starts with ⚠ means the press did not work, and says why.', 'Any other line says what was saved or sent.'] },
  numbers: { sel: '[data-guide="rs-numbers"]', hl: 'The three numbers', title: 'These decide which shoes are on the list.', points: ['“Sales window” is how many days of sales are counted.', 'The second box is how many pairs a shoe must sell in that window to be a good seller.', 'The third box is the number of days of stock under which a shoe is running low.', 'The “Save” button here can be pressed only after a number was changed. Saving works the list out again.'] },
  nochat: { sel: '[data-testid="rs-no-chat"]', hl: 'No group', title: 'No Telegram group is saved.', points: ['Nothing is posted until a chat id is saved.'] },
  steps: { sel: '[data-guide="rs-tg-steps"]', hl: 'How to set up the group', title: 'These steps set up the Telegram group.', points: ['Do them in order, from making the group to sending a test.'] },
  tg: { sel: '[data-guide="rs-tg"]', hl: 'The chat id and the send buttons', title: 'This is the group, and what to send to it.', points: ['The box holds the chat id of the group. The “Save” button next to it can be pressed after the id was changed.', 'The other buttons can be pressed only when a group is saved.', '“Send a test” posts a short test message.', '“Send the list now” posts the shoes that are low or sold out now.', '“Send the Excel report now” posts the Fast sellers file.', '“Send and pin the intro again” posts the message that says what the group is for.'] },
};

export function restockSettingsTour(key) {
  const k = RESTOCK_SETTINGS_HELP[key] ? key : 'ready';
  const order = { loading: ['wait'], load_error: ['wait'], error: ['msg', 'numbers', 'tg'], unsaved: ['numbers', 'msg', 'nochat', 'tg'], no_chat: ['nochat', 'steps', 'tg', 'numbers'], ready: ['numbers', 'steps', 'tg', 'msg'] }[k];
  return order.map((p) => S[p]);
}

/* ── The gallery: the Gallery tab (staff) and the supplier's Low Stock page ─────────── */
export const RESTOCK_GALLERY_HELP = {
  loading: { tone: 'ok', title: 'The shoes are loading.',
    why: 'The page is reading the saved list of shoes.',
    steps: ['Wait until the photos appear.'] },
  load_error: { tone: 'stop', title: 'The shoes were not loaded.',
    why: 'The red message says why. No shoe is shown, and that does not mean no shoe is needed.',
    steps: ['Press “↻ Try again”.', 'If it fails again, tell a lead or your Stickballman12 contact what the red message says.'] },
  error: { tone: 'stop', title: 'The red message says what did not work.',
    why: 'A new read of the shoes, or of the sales, failed. The shoes on the screen are from the last read that worked.',
    steps: ['Read the red message.', 'Wait a minute. The message goes away when the page reads the shoes again without a problem.'] },
  reading: { tone: 'ok', title: 'The sales are being read again.',
    why: 'You pressed “Read the sales again”. The server reads the sales from Shopify, which takes about two minutes, and it goes on even when you leave this page.',
    steps: ['Wait. You can go on using the list while it reads.', 'When newer sales are saved, the button comes back and the line at the bottom shows the new time.'] },
  read_unsure: { tone: 'warn', title: 'The new read of the sales did not show up.',
    why: 'No newer sales were saved in five minutes, so the read may not have finished. The yellow line says so. The shoes on the screen are the last saved ones.',
    steps: ['Press “Read the sales again” to try once more.', 'Look at the line at the bottom of the page to see when the sales were last read.'] },
  fallback: { tone: 'warn', title: 'The list is sorted by another number of days.',
    why: 'The sales of the days that were asked for are not saved yet. The grey line under the day buttons says which days the list is sorted by.',
    steps: ['Read that grey line.', 'Press a day button that is not greyed out to sort by those days.', 'When the line names the “Read the sales again” button, press that button to save the missing days.'] },
  search_none: { tone: 'ok', title: 'No shoe matches the search.',
    why: 'No shoe on this list has these words in its name or its style code. The search looks only at the shoes on this list.',
    steps: ['Check the name or the style code and type it again.', 'Press “Clear” to see the whole list.'] },
  group_none: { tone: 'ok', title: 'No shoe is in this group.',
    why: 'You picked one group, and no shoe is in it right now.',
    steps: ['Press “All” to see the whole list.'] },
  not_worked: { tone: 'warn', title: 'The list has not been worked out yet.',
    why: 'No list is saved, so there is no shoe to show. That does not mean that no shoe is needed.',
    steps: ['Read the message on the screen. It says what to do.', 'When it names the “Restock list” tab, open that tab and press “Refresh”.', 'When it asks you to message your Stickballman12 contact, do that.'] },
  nothing: { tone: 'ok', title: 'No shoe is needed right now.',
    why: 'No good seller is low or sold out in the saved list. The line at the bottom says when the list was updated.',
    steps: ['Look again later.'] },
  ready_staff: { tone: 'ok', title: 'This is the list the suppliers see, as photos.',
    why: 'The cards are the good sellers that are low or sold out and not covered yet, the best seller first. A supplier sees the same cards. No stock, sales or cost number is on a card.',
    steps: ['Press a day button to sort by the sales of those days.', 'Press a group button to see one group, or type a name or a style code to search.', 'Tap a photo to make it larger.',
      'Press “Read the sales again” when the sales at the bottom of the page are old. It takes about two minutes.'],
    tip: 'Nothing on this tab changes stock, a listing or an order.' },
  ready: { tone: 'ok', title: 'These are the shoes we need.',
    why: 'Each card is a shoe that sells well and is low or sold out in our store. The best seller is first.',
    steps: ['Match the photo and the style code on the card with the shoe in the store.', 'Read “Sizes we need” on the card, when it is there, for the sizes to look for.', 'Tap a photo to make it larger.',
      'Press a day button to sort by the sales of those days, or type a name or a style code to search.'],
    tip: 'This page only shows the shoes. It orders nothing.' },
};

/**
 * Which text fits the gallery. `staff` = the server said this person may read the sales again
 * (every staff role; never a supplier), so the supplier never gets a text about that button.
 * The empty reasons follow the screen's own order: search, group, not worked out, nothing.
 *   s = { loaded, error, staff, reading, readNote, fallback, q, state, worked, shown }
 */
export function restockGalleryHelpKey(s = {}) {
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.staff && s.reading) return 'reading';
  if (s.staff && s.readNote) return 'read_unsure';
  if (!s.shown) {
    if (s.q) return 'search_none';
    if (s.state) return 'group_none';
    return s.worked ? 'nothing' : 'not_worked';
  }
  if (s.fallback) return 'fallback';
  return s.staff ? 'ready_staff' : 'ready';
}

// WHAT A SUPPLIER CAN OPEN (Codex review, 2026-12-28 EST). "Every situation" lists the WHOLE
// help object, so the supplier's page gets its own: only the situations a supplier can be in,
// in words that name nothing staff-only (no staff button, no staff tab, no number we keep in).
export const RESTOCK_GALLERY_SUPPLIER_HELP = {
  loading: RESTOCK_GALLERY_HELP.loading,
  load_error: { tone: 'stop', title: 'The shoes were not loaded.',
    why: 'The red message says why. No shoe is shown, and that does not mean no shoe is needed.',
    steps: ['Press “↻ Try again”.', 'If it fails again, tell your Stickballman12 contact what the red message says.'] },
  error: { tone: 'stop', title: 'The red message says what did not work.',
    why: 'A new read of the shoes failed. The shoes on the screen are from the last read that worked.',
    steps: ['Read the red message.', 'Wait a minute. The message goes away when the page reads the shoes again without a problem.'] },
  fallback: { tone: 'warn', title: 'The list is sorted by another number of days.',
    why: 'The sales of the days that were asked for are not saved yet. The grey line under the day buttons says which days the list is sorted by.',
    steps: ['Read that grey line.', 'Press a day button that is not greyed out to sort by those days.'] },
  search_none: RESTOCK_GALLERY_HELP.search_none,
  group_none: RESTOCK_GALLERY_HELP.group_none,
  not_worked: { tone: 'warn', title: 'The shoe list is not ready yet.',
    why: 'No list is saved, so there is no shoe to show. That does not mean that no shoe is needed.',
    steps: ['Message your Stickballman12 contact, as the text on the screen asks.'] },
  nothing: RESTOCK_GALLERY_HELP.nothing,
  ready: RESTOCK_GALLERY_HELP.ready,
};

const G = {
  intro: { sel: '.lsg-rule', hl: 'What this list is', title: 'These are the shoes we need.', points: ['They sell well and are low or sold out in our store.', 'The best seller is first.'] },
  days: { sel: '[data-guide="lsg-days"]', hl: 'The day buttons', title: 'These buttons pick the days of sales the list is sorted by.', points: ['The shoe that sold the most in those days is first.', 'A greyed-out button has no saved sales yet and cannot be pressed.'] },
  fallback: { sel: '[data-testid="lsg-fallback"]', hl: 'Sorted by other days', title: 'The days asked for are not saved yet.', points: ['This line says which days the list is sorted by, and what to do about it.'] },
  groups: { sel: '.lsg-states', hl: 'The groups', title: 'These buttons show one group of shoes.', points: ['The number on each button counts the shoes in that group.', '“All” shows every shoe again.'] },
  search: { sel: '.lsg-search', hl: 'The search box', title: 'Type here to find a shoe on this list.', points: ['Type part of the name or of the style code. The list gets shorter while you type.', 'When “Clear” is shown, it takes the search away.'] },
  refresh: { sel: '[data-testid="lsg-refresh"]', hl: 'Read the sales again', title: 'This button reads the sales from Shopify again.', points: ['It takes about two minutes, and the button cannot be pressed while it reads.', 'Suppliers do not have this button.'] },
  readnote: { sel: '[data-testid="lsg-read-note"]', hl: 'The yellow line', title: 'The new read did not show up.', points: ['No newer sales were saved in five minutes.', 'Press “Read the sales again” to try once more.'] },
  error: { sel: '[data-testid="lsg-error"]', hl: 'The red message', title: 'This message says what did not work.', points: ['It goes away when the shoes are read again without a problem.'] },
  failed: { sel: '[data-testid="lsg-load-failed"]', hl: 'Try again', title: 'The shoes were not loaded.', points: ['Press “↻ Try again” to read them once more.'] },
  loading: { sel: '[data-testid="lsg-loading"]', hl: 'Loading', title: 'The shoes are loading.', points: ['Wait until the photos appear.'] },
  empty: { sel: '[data-testid="lsg-empty"]', hl: 'Why nothing is shown', title: 'This box says why no shoe is shown.', points: ['Read it: it gives the reason, and what to do.'] },
  count: { sel: '[data-testid="lsg-count"]', hl: 'How many shoes', title: 'This line counts the shoes below.', points: ['It also names the days the list is sorted by.'] },
  card: { sel: '[data-testid="lsg-card"]', hl: 'One shoe', title: 'Each card is one shoe we need.', points: ['The number on the photo is its place in the list: #1 sold the most.', 'The coloured label says “Sold out”, “Low stock” or “Some sizes sold out”.', 'Under it are the name and the style code of the shoe.', '“Sizes we need”, when it is there, lists the sizes to look for.', 'Tap the photo to make it larger. A card that says “No photo” has no photo to open.'] },
  updated: { sel: '[data-testid="lsg-updated"]', hl: 'How old the list is', title: 'This line says when the list was updated.', points: ['The times are in EST.', 'When the sales of the picked days are saved, it also says when they were read.', 'When no list is saved yet, it says so.'] },
};

export function restockGalleryTour(key) {
  const k = RESTOCK_GALLERY_HELP[key] ? key : 'ready';
  const order = {
    loading: ['loading', 'intro'],
    load_error: ['error', 'failed'],
    error: ['error', 'count', 'card', 'updated'],
    reading: ['refresh', 'updated', 'count', 'card'],
    read_unsure: ['readnote', 'refresh', 'updated'],
    fallback: ['fallback', 'days', 'refresh', 'count', 'card', 'updated'],
    search_none: ['empty', 'search'],
    group_none: ['empty', 'groups'],
    not_worked: ['empty', 'updated'],
    nothing: ['empty', 'updated'],
    ready_staff: ['intro', 'days', 'groups', 'search', 'refresh', 'count', 'card', 'updated'],
    ready: ['intro', 'days', 'groups', 'search', 'count', 'card', 'updated'],
  }[k];
  return order.map((p) => G[p]);
}

const SUPPLIER_PARTS = ['intro', 'days', 'fallback', 'groups', 'search', 'error', 'failed', 'loading', 'empty', 'count', 'card', 'updated'];
/** The supplier's tour: the same parts, never the staff button or its yellow line. */
export function restockGallerySupplierTour(key) {
  const k = RESTOCK_GALLERY_SUPPLIER_HELP[key] ? key : 'ready';
  return restockGalleryTour(k).filter((st) => SUPPLIER_PARTS.some((p) => G[p] === st));
}
