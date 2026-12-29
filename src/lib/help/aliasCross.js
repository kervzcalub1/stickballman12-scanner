// The "?" guide on the Alias Cross-Listing page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `aliasCrossHelpKey(state)` turns what the screen shows into ONE key,
//   `ALIAS_CROSS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `aliasCrossTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/alias-cross-listing.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS PAGE ACTS ON THE LIVE ALIAS ACCOUNT. Every text says which button changes something on
// Alias (makes a listing, changes a price, takes a listing down) and which only reads or only
// fills a box on this page.
//
// TWO READERS. The Settings tab is shown only to an admin or to someone with Check Access, and
// "Every situation" lists every key of the object it is given. So there are two objects:
// ALIAS_CROSS_HELP (no Settings tab: it never tells the reader to open that tab) and
// ALIAS_CROSS_HELP_SETTINGS (the same texts plus the ones of the Settings tab).

// api/_lib/db.js listCrossAll: the newest 500 sales, the newest 300 shoe groups.
export const SALES_CAP = 500;

const BASE = {
  // ── New, step 1: find the shoe ─────────────────────────────────────────────────────────
  new_start: { tone: 'ok', title: 'Start by finding the shoe on Alias.',
    why: 'This page lists one pair on Alias under two or more SKUs that are the same shoe. The first step only searches. Nothing is listed on Alias until you press the button that starts with “List on Alias” in step 2.',
    steps: ['Type the name of the shoe, or a SKU, with at least 3 letters.', 'Press “Search Alias”. The search only reads the Alias catalogue.',
      'Tick every entry that is the same shoe under a different SKU. Check each photo and each SKU yourself.', 'When 2 or more are picked, press “Next: sizes and prices”.'],
    tip: 'Alias checks a sold pair against the SKU it sold under. Only put SKUs in one group when the pair you hold passes as each of them.' },
  new_search_error: { tone: 'stop', title: 'The red line says what went wrong.',
    why: 'Either the search did not work, or you tried to pick more SKUs than a group can hold. Nothing was listed and your picks are kept.',
    steps: ['Read the red line.', 'If it asks for at least 3 letters, type more of the name.', 'If it says Alias took too long or could not be reached, press “Search Alias” again.',
      'If it says a group holds at most 8 SKUs, press “✕” on a picked SKU before you tick another one.'] },
  new_none: { tone: 'ok', title: 'Alias found nothing for those words.',
    why: 'The Alias catalogue has no entry that matches what you typed. Nothing was listed. The SKUs you already picked are kept.',
    steps: ['Type fewer words, for example only the model and the colour.', 'You can also type the SKU itself.', 'Press “Search Alias” again.'] },
  new_results: { tone: 'ok', title: 'Tick the entries that are the same shoe.',
    why: 'Each card is one entry of the Alias catalogue with its photo, its SKU, its release date and how many sizes it has. A tap ticks a card, and a second tap unticks it. Ticking only picks. It does not list anything.',
    steps: ['Tick at least 2 entries that are the same shoe under different SKUs.', 'You can search again with other words. The picks stay.', 'A group holds at most 8 SKUs.'],
    tip: 'Alias sends at most 40 entries for one search. When the shoe is not among them, search with more exact words or with the SKU.' },
  new_one: { tone: 'warn', title: 'One SKU is picked. Pick at least one more.',
    why: 'Cross-listing needs the same pair under 2 or more SKUs. With one SKU, “Next: sizes and prices” stays grey.',
    steps: ['Search again for the other SKU of the same shoe. The pick you have stays.', 'Tick it.', 'Press “✕” on a picked SKU to take it off.'] },
  new_picked: { tone: 'ok', title: 'The SKUs are picked. Go on to the sizes.',
    why: 'The “Picked” card shows the SKUs that will be in the group. Nothing is on Alias yet.',
    steps: ['Check the photo and the SKU of each picked entry once more.', 'Press “✕” on one that does not belong.', 'Press “Next: sizes and prices”.'],
    tip: 'A group holds at most 8 SKUs.' },

  // ── New, step 2: pairs, cost, a price per SKU ──────────────────────────────────────────
  sizes: { tone: 'ok', title: 'Type the pairs you have and a price for each SKU.',
    why: 'Each line of the table is one size. Nothing is on Alias yet. The grey words beside the button say what is still missing.',
    steps: ['Give the shoe group a name, or keep the one that is filled in.', 'In “Pairs”, type how many pairs of that size you really hold. It is a whole number from 1 to 50.',
      'In “Cost / pair”, type what one pair cost. You can leave it empty.', 'Type a price in whole dollars under at least 2 SKUs for every size that has pairs.',
      'When the grey words turn into a count of pairs and listings, read the count before you press the button that starts with “List on Alias”.'],
    tip: 'Every priced SKU gets as many listings as you have pairs of that size. Two pairs under three SKUs is six listings on Alias.' },
  sizes_add: { tone: 'ok', title: 'You are adding pairs to a group that already exists.',
    why: 'The line above the table names the group. The pairs you type here are ADDED to the pairs the group already has for that size. They do not replace them.',
    steps: ['Type only the NEW pairs of a size in “Pairs”.', 'Type a price in whole dollars under at least 2 SKUs for every size that has pairs.',
      'Read the count beside the button before you press the button that starts with “List on Alias”.', 'Press “Start a new group” to drop this and go back to the search.'],
    tip: 'To change the number of pairs of a size that is already listed, use “Edit” on the Listed tab instead.' },
  sizes_prices_failed: { tone: 'warn', title: 'The market prices of a SKU were not loaded.',
    why: 'The heading of that SKU says “prices failed”, and no “ask” line is shown under its price boxes. You can still list.',
    steps: ['Type the price of that SKU by hand in each size.', 'When “← Change the SKUs” is shown, press it and then “Next: sizes and prices” to load the prices again. What you typed is kept.',
      '“Price blanks at the lowest ask” cannot fill the boxes of a SKU whose prices failed.'] },
  sizes_ready: { tone: 'warn', title: 'The button is ready. Pressing it lists on the live Alias account.',
    why: 'The words beside the button count the pairs and the Alias listings that will be made. This is the one button on this tab that changes something on Alias.',
    steps: ['Check every size: the pairs, and each price.', 'Check “Go live now”. Ticked, the listings are on sale at once. Unticked, they are made on Alias switched off.',
      'Press the button that starts with “List on Alias”.', 'Stay on the page until the result is shown under the button.'],
    tip: 'This page has no button that switches a listing on later. A listing made switched off has to be switched on in Alias itself.' },
  sizes_listing: { tone: 'warn', title: 'The listings are being made on Alias.',
    why: 'The button shows which part is being sent. Each listing is one call to Alias, so many pairs take a while.',
    steps: ['Wait. Do not close the page and do not refresh it.', 'The result of each size appears under the button when it is done.'] },
  sizes_failed: { tone: 'stop', title: 'The listing stopped before it finished.',
    why: 'The red line says why. Some sizes may already be on Alias. The lines under it say what was listed for each size that was sent.',
    steps: ['Read the red line and the lines under it.', 'Open the tab that starts with “Listed” and look at what is there.',
      'Do not press the button again for a size that is already under “Listed”. Its pairs would be added a second time.',
      'A size that is still filled in in the table was not confirmed. Check it under “Listed” first, and list it again only when it is not there.'] },
  sizes_short: { tone: 'warn', title: 'Some listings were not made.',
    why: 'The result says, for each size and SKU, how many listings were made out of how many were wanted, and the reason Alias gave for the rest. The pairs of those sizes are saved in the group.',
    steps: ['Read the reason after the SKU that came up short.', 'When the reason says Alias timed out, look in Alias first. The listing may have been made.',
      'Open the tab that starts with “Listed”, press “Edit” on that size, and use the button that starts with “List” and ends with “more” on that SKU.',
      'Do not type the same pairs here again. They would be added a second time.'] },
  sizes_done: { tone: 'ok', title: 'The listings were made on Alias.',
    why: 'The result says how many listings each SKU got for each size. The sizes that were sent are cleared from the table, so a second press cannot add them again.',
    steps: ['Open the tab that starts with “Listed” to see them.', 'To list more sizes of this group, type them here and press the button again.', 'Press “Start a new group” to cross-list another shoe.'] },

  // ── the page's own read ────────────────────────────────────────────────────────────────
  load_error: { tone: 'stop', title: 'The listings and sales were not loaded.',
    why: 'The red line says why. The tabs that start with “Listed” and “Sales” have nothing to show until the read works.',
    steps: ['Press “↻ Try again” on the red line.', 'If it fails again, check your connection and refresh the page.'] },
  reload_error: { tone: 'warn', title: 'The page could not read the newest listings and sales.',
    why: 'The red line says why. What you see was read earlier, so a sale or a change made since then may be missing.',
    steps: ['Press “↻ Try again” on the red line.', 'Do not change pairs or prices from old numbers. Wait until the red line is gone.'] },

  // ── Listed ─────────────────────────────────────────────────────────────────────────────
  listed_loading: { tone: 'ok', title: 'The cross-listed shoes are being read.',
    why: 'The page reads the groups, their sizes and their listings from our own records.',
    steps: ['Wait until the list appears.'] },
  listed_empty: { tone: 'ok', title: 'Nothing is cross-listed yet.',
    why: 'No shoe group has been made on this page.',
    steps: ['Open the “New” tab.', 'Find the shoe, pick its SKUs, and list the pairs.'] },
  listed_no_match: { tone: 'ok', title: 'No group matches the search.',
    why: 'The search box looks in the group names and in their SKUs. Groups exist, but none carries what you typed.',
    steps: ['Clear the search box, or type less.'] },
  listed_edit: { tone: 'warn', title: 'A size is open for editing. Most buttons here change Alias at once.',
    why: 'The open box belongs to the size on the line above it. Each button acts when you press it. There is no second question.',
    steps: ['“Save pairs” sets how many pairs of the size you have. It cannot go under the number sold. When you lower it, the newest extra listings are taken down on Alias, on each SKU that holds more than the pairs left.',
      'When you raise the pairs, nothing is listed by itself. The SKUs then show “short by”. Use the button that starts with “List” and ends with “more” on each SKU.',
      '“Save cost” saves the cost of a pair on our record only. It changes nothing on Alias.',
      '“Change price” changes the price of every open listing of that SKU in this size on Alias, to the price in the box beside it.',
      '“Take down” removes the listings of that one SKU in this size from Alias. “Take every listing down” removes them for every SKU.',
      'Read the line under the buttons after each press. A line that starts with “⚠” says what did not work.', 'Press “Close” on the line of the size when you are done.'],
    tip: 'A price changed with “Change price” becomes the price the ⚔ Compete tab measures its $5 floor from.' },
  listed_problem: { tone: 'stop', title: 'A listing has a problem on Alias.',
    why: 'A cell shows “⚠ problem”. The last take-down or price change of one of those listings did not go through on Alias, so Alias may still show a listing or a price that this page does not expect.',
    steps: ['Read the grey line under “⚠ problem”. It is the reason Alias or the server gave.', 'Press “Edit” on that size.', 'Press “Take down” or “Change price” on that SKU again, and read the line under the buttons.',
      'If it fails again, check the listing in Alias itself.'],
    tip: 'A listing that should be down and is still up can sell a pair you no longer have.' },
  listed_short: { tone: 'warn', title: 'A SKU holds fewer listings than the pairs left.',
    why: 'A cell says “short by” and a number. That SKU has fewer open listings for the size than the pairs still left, so some pairs are not for sale under that SKU.',
    steps: ['Press “Edit” on that size.', 'Check the price in the box of that SKU.', 'Press the button that starts with “List” and ends with “more”. It makes the missing listings on Alias, live, at that price.',
      'When the open size says “not made in this size” for that SKU, nothing can be listed there.', 'If the SKU is short on purpose, leave it.'] },
  listed: { tone: 'ok', title: 'Each card is one shoe group. Each line is one size.',
    why: 'For every size the table shows the pairs, how many sold, how many are left, the cost, and what each SKU holds on Alias: how many listings are live, how many are switched off, and at what price.',
    steps: ['Type in the search box to find a group by its name or by a SKU.', 'Press “Edit” on a size to change its pairs, its cost or its prices, or to take listings down.',
      'Press “＋ Add pairs” to add pairs or sizes to a group. It opens the “New” tab with the SKUs of the group. Nothing changes until you list there.'],
    tip: 'The page shows the newest 300 shoe groups at most.' },

  // ── Sales ──────────────────────────────────────────────────────────────────────────────
  sales_loading: { tone: 'ok', title: 'The sales are being read.',
    why: 'The page reads the recorded sales from our own records.', steps: ['Wait until the list appears.'] },
  sales_empty: { tone: 'ok', title: 'No sale of a cross-listed pair is recorded yet.',
    why: 'A sale appears here after the server has read the order from Alias and matched it to one of these listings.',
    steps: ['Nothing needs to be done.', 'Check the tab that starts with “Listed” to see what is up for sale.'] },
  sales_capped: { tone: 'warn', title: 'This list shows up to 500 sales. Older ones may be missing.',
    why: 'The page reads the newest 500 sales. It cannot tell whether older ones exist.',
    steps: ['Use this list for the recent sales only.', 'Tell an admin when you need a sale that is not in the list.'] },
  sales_not_sent: { tone: 'warn', title: 'A sale was recorded, but its Telegram message was not sent.',
    why: 'The “Telegram” column says “not sent” on that sale. The sale itself is recorded. The pair still has to be shipped.',
    steps: ['When a grey line is shown under “not sent”, it is the reason the message was not sent.', 'Read the “Sold as” column of that sale and ship the pair as that SKU.',
      'Open the tab that starts with “Listed” and check that the other SKUs of that size do not hold more listings than the pairs left.',
      'When the reason is that no chat is set, tell an admin.'] },
  sales: { tone: 'ok', title: 'Each line is one sale of a cross-listed pair.',
    why: 'The line says when it sold in EST, the shoe group, the SKU it sold under, the size, the price, the payout, the cost and the net, the Alias order and whether the Telegram message went out.',
    steps: ['Ship the pair as the SKU in “Sold as”. Alias checks the pair against that SKU, so send the pair whose box label matches it.',
      '“est.” beside a payout means Alias gave no payout, so the page took 9.9 % off the price.', 'Net is the payout less the cost. It is empty when the size has no cost.', 'Nothing on this tab changes anything.'] },

  // ── ⚔ Compete ──────────────────────────────────────────────────────────────────────────
  compete_loading: { tone: 'ok', title: 'The price switches are being read.',
    why: 'The tab reads the switches, the shoes and the last price changes.', steps: ['Wait until the switches appear.'] },
  compete_load_error: { tone: 'stop', title: 'The price switches were not loaded.',
    why: 'The red line says why. No switch is shown, so nothing can be changed from here.',
    steps: ['Press “↻ Try again” on the red line.', 'If it fails again, check your connection and refresh the page.'] },
  compete_error: { tone: 'stop', title: 'The red line under “▶ Run now” says what went wrong.',
    why: 'Either your last press did not go through, or the tab could not read the newest state. The switches still show what was read before.',
    steps: ['Read the red line.', 'Look at the switch you pressed. If it did not move, press it again.', 'If it says a pass is already running, wait a minute.'] },
  compete_not_live: { tone: 'warn', title: 'This server does not move prices.',
    why: 'The grey line beside “▶ Run now” says only the live server moves prices. The switches on this tab are still saved when you press them.',
    steps: ['Use the live site to run a price check.', 'Do not expect a price on Alias to move from this server.'] },
  compete_empty: { tone: 'ok', title: 'No shoe is cross-listed, so there is nothing to compete with.',
    why: 'The switches at the top can be set, but no size takes part until a shoe is listed.',
    steps: ['Open the “New” tab and list a shoe first.'] },
  compete_off: { tone: 'ok', title: 'Price compete and the price lock are both off.',
    why: 'With both switches off, this tab changes no price on Alias. “▶ Run now” is grey.',
    steps: ['Tick “⚔ Price compete is OFF” to let the server follow the market for the sizes that are set to take part.',
      'Tick “🔒 Lock cross-listing prices is OFF” to have a price that was changed outside this app put back at the next check.',
      'Read the rules in the grey text before you switch either one on. They move real prices on Alias.'] },
  compete_lock_only: { tone: 'warn', title: 'The price lock is on. Price compete is off.',
    why: 'At each check, a live price that is not the price this app last set is put back on Alias. No price follows the market while “⚔ Price compete” is off.',
    steps: ['Change prices with “Change price” on the Listed tab, not in Alias. A price changed in Alias is put back.', 'Untick the lock to keep prices that were changed outside this app.',
      '“▶ Run now” starts a check at once when it is not grey.'] },
  compete_on: { tone: 'warn', title: 'Price compete is on. The server moves prices on Alias by itself.',
    why: 'At each check the live server reads the lowest ask of every SKU that takes part, and moves our live listings by the rules in the grey text. Each SKU is priced against its own market.',
    steps: ['“All shoes” and its mode set what every shoe does that is not set on its own.', 'On a shoe, pick the button that starts with “Follow all”, or “On”, or “Off”, and the mode “Undercut $1” or “Match lowest ask”.',
      'Open a shoe to set one size to “Shoe”, “On” or “Off”, and to read each SKU: its price, the market, the price we set and the floor.',
      'A price never goes more than $5 under the price we set. “reset floor” makes the live price the new price we set at the next check.',
      'Untick “⚔ Price compete is ON” to stop the server following the market. With the lock on, a price changed outside this app is still put back.', 'Open the button that starts with “Price changes” to read what was moved and why.'],
    tip: 'Only live listings move. Every switch is saved the moment you press it.' },
};

const SETTINGS = {
  settings_loading: { tone: 'ok', title: 'The Telegram settings are being read.',
    why: 'The tab reads the two chat ids that are saved.', steps: ['Wait until the boxes appear.'] },
  settings_error: { tone: 'stop', title: 'The Telegram settings were not loaded.',
    why: 'The line that starts with “⚠” says why. No box is shown until the read works.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check your connection and refresh the page.'] },
  settings_denied: { tone: 'warn', title: 'You cannot change the Telegram chat.',
    why: 'Only an admin, or someone with Check Access, can set it. The tab is shown only to them, so your access may have changed since the page was opened.',
    steps: ['Ask an admin to set the chat.', 'Refresh the page to see the tabs you have now.'] },
  settings_failed: { tone: 'stop', title: 'The last save or test did not work.',
    why: 'The line that starts with “⚠” under the boxes says why. Nothing was saved by that press.',
    steps: ['Read the line.', 'A chat id is a number such as -1001234567890, or a channel name that starts with @.',
      'If Telegram refused the test, check that the Stickballman12 bot is a member of that group.', 'Press the button again.'] },
  settings_no_chat: { tone: 'warn', title: 'No Telegram chat is set for cross-listing sales.',
    why: 'Sales are still recorded and the other listings still come down, but no message is posted for a sale.',
    steps: ['Make the Telegram group and add the Stickballman12 bot to it.', 'Paste the chat id of the group in the first box and press “Save”.',
      'Press “Send a test”, and look for the test message in the group.'] },
  settings: { tone: 'ok', title: 'These are the two Telegram chats of this page.',
    why: 'The first box is the chat every sale of a cross-listed pair posts to. The second is the chat for the price changes of the ⚔ Compete tab. This tab changes nothing on Alias.',
    steps: ['To change a chat, type the new chat id and press “Save” beside it.', 'Press “Send a test” after a change, and look for the message in the group.',
      'Leave the second box empty to post the price changes in the sales chat.', 'Clear the first box and press “Save” to stop the sale messages.'] },
};

/** For someone with no Settings tab. */
export const ALIAS_CROSS_HELP = BASE;
/** For an admin, or someone with Check Access: the same texts plus the Settings tab. */
export const ALIAS_CROSS_HELP_SETTINGS = { ...BASE,
  sales_not_sent: { ...BASE.sales_not_sent, steps: [...BASE.sales_not_sent.steps.slice(0, 3), 'When the reason is that no chat is set, set one on the “Settings” tab.'] },
  ...SETTINGS };

/**
 * Which text fits the screen. On every tab: what the person is DOING first (a listing run, an
 * open size), then errors, then the exact reason a list is empty, then what needs a look, then
 * the ordinary state.
 *   s = { tab, loaded, error, sales, notSent, salesCap,
 *         n: { step, searchError, results, picked, busy, done, pricesFailed, adding, ready },
 *         listed: { all, rows, editing, problem, short },
 *         compete: { loaded, error, here, master, lock, groups },
 *         settings: { loaded, failed, canEdit, chat } }
 */
export function aliasCrossHelpKey(s = {}) {
  const pageError = s.error ? (s.loaded ? 'reload_error' : 'load_error') : '';
  if (s.tab === 'listed') {
    const l = s.listed || {};
    if (!s.loaded) return pageError || 'listed_loading';
    if (l.editing) return 'listed_edit';
    if (pageError) return pageError;
    if (!l.all) return 'listed_empty';
    if (!l.rows) return 'listed_no_match';
    if (l.problem) return 'listed_problem';
    if (l.short) return 'listed_short';
    return 'listed';
  }
  if (s.tab === 'sales') {
    if (!s.loaded) return pageError || 'sales_loading';
    if (pageError) return pageError;
    if (!s.sales) return 'sales_empty';
    if (s.sales >= (s.salesCap || SALES_CAP)) return 'sales_capped';
    if (s.notSent) return 'sales_not_sent';
    return 'sales';
  }
  if (s.tab === 'compete') {
    const c = s.compete || {};
    if (!c.loaded) return c.error ? 'compete_load_error' : 'compete_loading';
    if (c.error) return 'compete_error';
    if (!c.here) return 'compete_not_live';
    if (!c.groups) return 'compete_empty';
    if (c.master) return 'compete_on';
    if (c.lock) return 'compete_lock_only';
    return 'compete_off';
  }
  if (s.tab === 'settings') {
    const t = s.settings || {};
    if (!t.loaded) return t.failed ? 'settings_error' : 'settings_loading';
    if (!t.canEdit) return 'settings_denied';
    if (t.failed) return 'settings_failed';
    if (!t.chat) return 'settings_no_chat';
    return 'settings';
  }
  const n = s.n || {};
  if (n.step === 'sizes') {
    if (n.busy) return 'sizes_listing';
    if (n.done === 'failed') return 'sizes_failed';
    if (n.done === 'short') return 'sizes_short';
    if (n.done === 'ok') return 'sizes_done';
    if (pageError) return pageError;
    if (n.pricesFailed) return 'sizes_prices_failed';
    if (n.ready) return 'sizes_ready';
    return n.adding ? 'sizes_add' : 'sizes';
  }
  if (n.searchError) return 'new_search_error';
  if (pageError) return pageError;
  if (n.results === 0) return 'new_none';
  if (n.picked === 1) return 'new_one';
  if (n.picked > 1) return 'new_picked';
  if (n.results > 0) return 'new_results';
  return 'new_start';
}

const P = {
  pageError: { sel: '[data-testid="xl-error"]', hl: 'The red line', title: 'The page could not read the listings and sales.', points: ['The red line says why.', '“↻ Try again” reads them again.'] },
  tabs: { sel: '.xl-tabs', hl: 'The tabs', title: 'Each tab is one part of the work.', points: ['“New” finds a shoe and lists its pairs.', 'The tab that starts with “Listed” shows what is on Alias and lets you change it.',
    '“⚔ Compete” holds the switches that let the server move prices.', 'The tab that starts with “Sales” shows every recorded sale.'] },
  nochat: { sel: '[data-testid="xl-nochat"]', hl: 'The yellow line', title: 'No Telegram chat is set for the sales.', points: ['Sales are still recorded, and the other listings still come down.', 'No message is posted for a sale until a chat is set.', 'The line itself says who sets it.'] },
  // New, step 1
  find: { sel: '[data-guide="xl-find"]', hl: 'The search', title: 'This searches the Alias catalogue.', points: ['Type at least 3 letters of the name, or the SKU.', '“Search Alias” only reads. It lists nothing.'] },
  searchError: { sel: '[data-testid="xl-search-error"]', hl: 'The red line', title: 'This line says what went wrong.', points: ['It is about the search, or about picking more than 8 SKUs.', 'Nothing was listed.'] },
  none: { sel: '[data-testid="xl-none"]', hl: 'The answer', title: 'Alias has no entry for those words.', points: ['Search again with fewer words, or with the SKU.'] },
  results: { sel: '.xl-results', hl: 'The entries Alias found', title: 'Each card is one entry of the Alias catalogue.', points: ['A tap ticks a card. A second tap unticks it.', 'Check the photo, the SKU and the release date.', 'Ticking lists nothing.'] },
  picked: { sel: '.xl-picked', hl: 'The picked SKUs', title: 'These SKUs will be in the group.', points: ['“✕” takes one off.', 'The picks stay when you search again.', '“Next: sizes and prices” opens step 2 when 2 or more are picked.'] },
  // New, step 2
  name: { sel: '[data-guide="xl-name"]', hl: 'The group', title: 'This says which group the pairs go to.', points: ['When it is a box, it is the name of the new group. You can change it.', 'When it says “Adding pairs to”, the pairs you type are added to that group.'] },
  tools: { sel: '.xl-tools', hl: 'The helpers', title: 'These fill the table for you. They list nothing.', points: ['“Price blanks at the lowest ask” fills the empty price boxes of the sizes that have pairs with the lowest ask on Alias.',
    'The box “Cost for every size with pairs” types one cost into every size that has pairs.', '“Go live now” decides whether the new listings are on sale at once, or made switched off.'] },
  table: { sel: '.xl-sizes', hl: 'The sizes', title: 'One line is one size.', points: ['“Pairs” is how many pairs of that size you really hold.', 'Each SKU has a price box in whole dollars. “not made” means Alias does not have that SKU in the size.',
    'When “ask” and a price are shown under a box, that is the lowest ask on Alias. Press it to use that price.', 'A size needs a price under at least 2 SKUs.'] },
  submit: { sel: '[data-guide="xl-submit"]', hl: 'The count and the button', title: 'This button lists on the live Alias account.', points: ['The words on the left say what is missing, or count the pairs and the listings.',
    'The button that starts with “List on Alias” makes those listings on Alias.', 'While it works, the button says which part is being sent.'] },
  done: { sel: '.xl-done', hl: 'The result', title: 'This is what happened on Alias.', points: ['Each line is one size. For each SKU it says how many listings were made out of how many were wanted.', 'A reason after a SKU means some of its listings were not made.', 'A red line means the run stopped early.'] },
  // Listed and Sales
  wait: { sel: '[data-testid="xl-loading"]', hl: 'This line', title: 'The list is not here yet.', points: ['“Loading…” means the page is still reading.', 'When it says the list was not loaded, press “↻ Try again” on the red line above.'] },
  listedEmpty: { sel: '[data-testid="xl-listed-empty"]', hl: 'This line', title: 'No group is shown.', points: ['It says whether nothing is cross-listed yet, or nothing matches the search.'] },
  edit: { sel: '.xl-edit', hl: 'The open size', title: 'These buttons act at once.', points: ['The first row holds the pairs, the cost, and “Take every listing down”.', 'Each row under it is one SKU: its price box, and the buttons for that SKU.',
    '“Save cost” is the only button here that never changes Alias.', 'The line at the bottom says what the last press did.'] },
  listedSearch: { sel: 'input[aria-label="Search cross-listed shoes"]', hl: 'The search box', title: 'This finds a group.', points: ['It looks in the group names and in their SKUs.'] },
  group: { sel: '[data-guide="xl-group"]', hl: 'A shoe group', title: 'One card is one shoe under its SKUs.', points: ['Each line is a size: pairs, sold, left and cost.', 'Under each SKU: how many listings are live, how many are off, and the price.',
    '“short by” means that SKU holds fewer listings than the pairs left. “⚠ problem” means a change did not go through on Alias. The grey line under it is the reason.', '“Edit” opens the size. “＋ Add pairs” opens the “New” tab for this group.'] },
  salesEmpty: { sel: '[data-testid="xl-sales-empty"]', hl: 'This line', title: 'No sale is recorded yet.', points: ['Each sale will show here once the server has read it from Alias.'] },
  salesTable: { sel: '[data-guide="xl-sales"]', hl: 'The sales', title: 'One line is one sale.', points: ['“Sold as” is the SKU the pair sold under. Ship the pair as that SKU.', '“est.” beside a payout means the page took 9.9 % off the price.',
    'The last column says “✓” when the Telegram message went out, and “not sent” when it did not. When a reason was saved, it is the grey line under “not sent”.'] },
  // Compete
  cwait: { sel: '[data-testid="xc-wait"]', hl: 'This card', title: 'The switches are not here yet.', points: ['“Loading…” means the tab is still reading.', 'A red line means the read failed. “↻ Try again” reads again.'] },
  cerror: { sel: '[data-testid="xc-error"]', hl: 'The red line', title: 'The last change did not go through.', points: ['It says why.', 'Check the switch you pressed.'] },
  cmaster: { sel: '[data-guide="xc-master"]', hl: 'The main switch', title: 'This switch lets the server move prices on Alias.', points: ['Off, no price follows the market.', 'The grey words say how many sizes take part and how often the server checks. Once a check has run, they also say when the last one was.'] },
  clock: { sel: '[data-guide="xc-lock"]', hl: 'The lock', title: 'This switch puts back prices changed outside this app.', points: ['On, a live price that is not the one this app last set is put back at the next check.', 'Off, such a price is kept.'] },
  cnochat: { sel: '[data-guide="xc-nochat"]', hl: 'The red note', title: 'No Telegram chat is set for the price changes.', points: ['Price changes are still written in the list at the bottom.', 'No message is posted until a chat is set.'] },
  call: { sel: '.ap-comp-all', hl: 'All shoes', title: 'This is the setting for every shoe that has none of its own.', points: ['Tick “All shoes” to let every such shoe take part.', 'The two buttons pick the mode: “Undercut $1” or “Match lowest ask”.'] },
  crun: { sel: '[data-guide="xc-run"]', hl: 'Run now', title: 'This starts a price check at once.', points: ['“▶ Run now” is grey when both switches are off, while a check is running, while a press is being saved, and on a server that does not move prices.', 'A check can move real prices on Alias.'] },
  cgroups: { sel: '[data-guide="xc-groups"]', hl: 'The shoes', title: 'The cross-listed shoes are listed here.', points: ['When no shoe is cross-listed, the card says so.', 'When shoes are listed, the buttons under a shoe set whether it follows “All shoes”, is on, or is off, and its mode.',
    'Press a shoe to open its sizes. Each size can follow the shoe, or be on or off by itself.', 'Under a size, each SKU shows its live price, the market, the price we set and the floor.'] },
  clog: { sel: '[data-guide="xc-log"]', hl: 'Price changes', title: 'This is the list of what the checks did.', points: ['Press the button to open it.', 'It holds up to 150 entries, the newest first.', 'Each entry says the SKU, the size, the old and the new price, and the market.'] },
  // Settings
  swait: { sel: '[data-testid="xl-settings-wait"]', hl: 'This card', title: 'The settings are not here yet.', points: ['“Loading…” means the tab is still reading.', 'When it says the settings were not loaded, press “↻ Try again”.'] },
  sdenied: { sel: '[data-testid="xl-settings-denied"]', hl: 'This card', title: 'You cannot change the chat.', points: ['Only an admin, or someone with Check Access, can.'] },
  smsg: { sel: '[data-testid="xl-settings-msg"]', hl: 'The answer', title: 'This says what the last press did.', points: ['A line that starts with “⚠” means it did not work.'] },
  sform: { sel: '[data-guide="xl-settings"]', hl: 'The two chats', title: 'These are the Telegram chats of this page.', points: ['The first box is the chat for sales. The second is the chat for price changes.', '“Save” saves the box beside it. “Send a test” posts a test message to the saved chat.', 'Nothing here changes Alias.'] },
};

const TOURS = {
  pick: ['pageError', 'searchError', 'find', 'none', 'results', 'picked', 'tabs', 'nochat'],
  sizes: ['pageError', 'name', 'tools', 'table', 'submit', 'done', 'nochat'],
  result: ['done', 'submit', 'table', 'name', 'nochat'],
  press: ['submit', 'table', 'tools', 'name', 'pageError', 'nochat'],
  prices: ['table', 'tools', 'submit', 'name', 'pageError', 'nochat'],
  look: ['pageError', 'group', 'listedSearch', 'tabs', 'nochat'],
  listed: ['pageError', 'wait', 'listedEmpty', 'listedSearch', 'group', 'tabs', 'nochat'],
  edit: ['edit', 'group', 'pageError', 'nochat'],
  sales: ['pageError', 'wait', 'salesEmpty', 'salesTable', 'tabs', 'nochat'],
  compete: ['pageError', 'cwait', 'cerror', 'cmaster', 'clock', 'cnochat', 'call', 'crun', 'cgroups', 'clog'],
  notLive: ['crun', 'cmaster', 'clock', 'cnochat', 'call', 'cgroups', 'clog'],
  settings: ['swait', 'sdenied', 'smsg', 'sform'],
};

export function aliasCrossTour(key) {
  const k = ALIAS_CROSS_HELP_SETTINGS[key] ? key : 'new_start';
  let t = 'pick';
  if (k.startsWith('settings')) t = 'settings';
  else if (k === 'compete_not_live') t = 'notLive';
  else if (k.startsWith('compete')) t = 'compete';
  else if (k.startsWith('sales')) t = 'sales';
  else if (k === 'listed_edit') t = 'edit';
  else if (k === 'listed_problem' || k === 'listed_short') t = 'look';
  else if (k.startsWith('listed')) t = 'listed';
  else if (k === 'sizes_failed' || k === 'sizes_short' || k === 'sizes_done') t = 'result';
  else if (k === 'sizes_ready' || k === 'sizes_listing') t = 'press';
  else if (k === 'sizes_prices_failed') t = 'prices';
  else if (k.startsWith('sizes')) t = 'sizes';
  // The page's own read failed: the tour of the tab that is open is not known here, so every
  // part is offered and the ones not on the screen are skipped.
  else if (k === 'load_error' || k === 'reload_error') return [...new Set([...TOURS.listed, ...TOURS.sales, ...TOURS.pick, ...TOURS.sizes])].map((p) => P[p]);
  return TOURS[t].map((p) => P[p]);
}
