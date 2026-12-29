// The "?" guide on the StockX Listings page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `stockxListingsHelpKey(state)` turns what the screen shows into ONE key,
//   `STOCKX_LISTINGS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `stockxListingsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/stockx-reprice.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THIS PAGE CHANGES PRICES ON THE LIVE StockX ACCOUNT, so every text says which kind of button
// it is talking about:
//   · READS ONLY            the Pull button, the files, every filter and rule box
//   · OUR OWN RECORDS ONLY  🔒 / 🔓, "✓ OK →", "Lowest price…", the × on a taught label
//   · SENDS TO StockX       "Reprice N on StockX" + the "Reprice N" answer in its question,
//                           and the daily update when an admin has turned it on
// No text states a floor, a percent or an hour as a fact: those are boxes on the screen.
//
// TWO READERS. The PH page has no buttons on the "Daily price update" card; the admin page has
// three ("Turn it on / off", "Rules…", "Run today’s update now"). "Every situation" lists every
// key of the object it is given, so each reader gets its own object and its own tour:
// STOCKX_LISTINGS_HELP (PH) never names an admin button, STOCKX_LISTINGS_ADMIN_HELP adds them.
// The page's three dialogs have no key: a dialog's own words are its guide.

const COMMON = {
  load_error: { tone: 'stop', title: 'The listings were not loaded.',
    why: 'The red line in the list says why. No listing is shown, so nothing can be picked, kept or repriced yet.',
    steps: ['Press “↻ Try again” in the red line.', 'If it fails again, check the connection of this device and press it once more.', 'Nothing was sent to StockX.'] },
  loading: { tone: 'ok', title: 'The page is loading our StockX listings.',
    why: 'It reads the copy of our listings and of the market that the last pull saved. It does not read StockX itself now.',
    steps: ['Wait until the listings appear.'] },
  error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message says what was refused, and why. That step did not happen.',
    steps: ['Read the red message.', 'When it says that somebody is pulling from StockX right now, wait for that pull to end. The progress bar at the top follows it.',
      'When it says the price changes could not be queued, no price was sent. The listings you picked are still picked, so press the button that starts with “Reprice” again.',
      'The message stays until you do another step.'] },
  stale: { tone: 'warn', title: 'The list could not be read again.',
    why: 'The page reads the list again by itself when something changes. The last read failed, so the numbers on the screen may be old.',
    steps: ['Press “↻ Try again” in the red line.', 'Do not send a reprice from old numbers. The server works out every price again from its own copy, so a line may be skipped or priced differently from what you see.'] },
  not_set_up: { tone: 'stop', title: 'StockX is not set up on this server.',
    why: 'This server has no StockX account to read or to change. The red line under the Pull button says so, and the Pull button is off.',
    steps: ['Tell an admin. Nothing on this page can reach StockX until it is set up.'] },
  pulling: { tone: 'ok', title: 'The server is reading StockX now.',
    why: 'A pull reads every live Direct listing of ours, then the market for each size. The bar at the top says how far it is. A pull only reads: it changes no price.',
    steps: ['Wait until the bar is gone and the line says “Last pulled”. You can leave the page: the pull runs on the server.',
      'The numbers in the list change while the pull runs. Wait for the end before you pick listings to reprice.'] },
  picked: { tone: 'warn', title: 'You have picked listings to reprice.',
    why: 'The number on the button that starts with “Reprice” is how many of the picked listings would go down by the rule that is set. Nothing has been sent yet.',
    steps: ['Check the rule in the “Rule” box and the number in “Min profit $”. They decide the new prices.',
      'Press the button that starts with “Reprice” and ends with “on StockX”. A question opens with the number of listings and the total cut.',
      'Only the answer that starts with “Reprice” in that question sends anything. The server then works out every price again, and puts the changes in a queue that goes to the live StockX account.',
      'When that button is off, none of the picked listings would go down now, or a reprice is being queued.',
      'Press the button that starts with “Clear” to pick nothing. That sends nothing.'],
    tip: 'A reprice from this page only lowers an ask. It never raises one. A locked listing and a Pre-sell listing are left alone.' },
  sending: { tone: 'warn', title: 'Price changes are going to StockX now.',
    why: 'The line that starts with “Sending to StockX:” counts them. “waiting” are not sent yet. “confirming” were sent, and StockX has not confirmed them yet. “done today” and “failed” count the changes that finished in the last 24 hours.',
    steps: ['You can leave the page. The server sends the queue by itself.',
      'A listing with a change on the way shows a label that ends with “on its way”. Its box cannot be ticked until that change is finished.',
      'When “Stop the rest” is shown, it stops every change that is still waiting, also the ones somebody else or the daily update queued. A change that was already sent is not taken back.',
      'When a change fails, its line says “Last change failed:” with the reason, and our record keeps the old ask.'] },
  pull_failed: { tone: 'stop', title: 'The last pull from StockX failed.',
    why: 'The red line next to the Pull button gives the reason. The list shows what the server saved before the pull stopped, so listings or market prices may be old or missing.',
    steps: ['Press “↻ Pull listings + market from StockX” to read StockX again.', 'Wait for the line that starts with “Last pulled” before you reprice.', 'If it fails again, tell an admin the reason in the red line.'] },
  pull_stopped: { tone: 'stop', title: 'The last pull stopped before it finished.',
    why: 'A pull was started, never reported its end, and has given no sign of life for a while. The list may hold old market prices. The red line next to the Pull button says so.',
    steps: ['Press “↻ Pull listings + market from StockX” to read StockX again.', 'Wait for the line that starts with “Last pulled” before you reprice.'] },
  never_pulled: { tone: 'warn', title: 'StockX has not been read yet.',
    why: 'The page shows the listings a pull saved, and no pull has been made on this server.',
    steps: ['Press “↻ Pull listings + market from StockX”. It reads our listings and the market. It changes no price.', 'Wait until the bar is gone. The line next to the button says how long a pull takes.'] },
  no_listings: { tone: 'ok', title: 'The last pull found no live listing.',
    why: 'The list holds the live listings of ours that the last pull saved, and there are none.',
    steps: ['Press “↻ Pull listings + market from StockX” to read StockX again.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'No listing has every word you typed in its shoe name, style code and size. The boxes under the search also narrow the list.',
    steps: ['Clear the search box.', 'Untick “Only ones that would drop” to search every listing, not only the ones the rule would lower.'] },
  nothing_drops: { tone: 'ok', title: 'No listing would go down by this rule.',
    why: '“Only ones that would drop” is ticked, so the list shows only the listings the rule in the “Rule” box would lower. There are none now.',
    steps: ['Read the line of numbers above the list. It says how many are already at or under the rule’s price, how many the floor stops, and how many wait for a person.',
      'Untick “Only ones that would drop” to see every listing.', 'Press “↻ Pull listings + market from StockX” when the market prices are old. The line next to it says when the last pull was.'] },
  empty_filters: { tone: 'ok', title: 'Nothing matches the boxes that are set.',
    why: 'The “Find them” boxes, “🔒 Locked only” and “Show” each make the list shorter, and together they leave no listing.',
    steps: ['Empty the boxes “Over Standard ≥”, “Listed ≥” and “Ask $”.', 'Untick “🔒 Locked only”.', 'Set “Show” back to “By the boxes on the left”.'] },
  look: { tone: 'warn', title: 'These listings wait for a person to decide.',
    why: '“Show” is set to “To look at — big cut, no cost”. Each of these has no cost on file, so no floor can be worked out, and the percent in “No cost: cut up to” does not let the rule’s price through. The grey text on each line gives the numbers. No reprice lowers them until somebody answers.',
    steps: ['Compare “Ours”, “Standard” and “Bid” on the line.',
      'When the cut is fine and the line shows the button that starts with “✓ OK →”, press it. It records your answer for that size at once, with no question. It sends no price. The line then counts as one that would drop.',
      'When there is a price you must not go under, press “Lowest price…” and type it. No reprice then takes that size under it.',
      'When the price must stay, press “🔒” on the line and confirm. No reprice changes a locked listing.',
      'Each answer is kept in our records only. To send a new price, pick the line and reprice it, or leave it to the daily update when that is on.'],
    tip: 'A taught answer shows on the line as a label that says “Lowest” with the price, or “Big cut OK’d”. The “×” on it forgets the answer at once.' },
  floor: { tone: 'ok', title: 'The floor stops these listings.',
    why: '“Show” is set to “Stopped by the floor”. For each of these the rule’s price is under the floor, and the floor itself is not under today’s ask, so the ask is kept as it is.',
    steps: ['Nothing has to be pressed. These listings are not repriced.', 'The grey text on each line gives the rule’s price and the floor.',
      'A smaller number in “Min profit $” lowers the floor for a reprice sent from this page. It does not change the daily update, and it does not lower a lowest price somebody set for the size.'] },
  locked: { tone: 'ok', title: 'These listings are locked.',
    why: '“🔒 Locked only” is ticked. A listing with the label “🔒 Keep price” is left out of every reprice from this page and of the daily update. A lock is kept in our records only: nothing is sent to StockX.',
    steps: ['Press “🔓” on a line and confirm to unlock it. Reprices can change it again.', 'When the button that starts with “🔓 Unlock all” is shown, it unlocks every locked listing in view after you confirm.',
      'Hold the pointer over the label “🔒 Keep price” to read the reason, when one was typed.'],
    tip: 'A lock does not stop a price change that was queued before the lock. Use “Stop the rest” for a change that is still waiting.' },
  daily_failed: { tone: 'warn', title: 'Today’s daily update failed.',
    why: 'The line under “Daily price update” starts with “Today’s run failed:” and gives the reason.',
    steps: ['Read the reason.', 'The server tries again by itself a few times the same day. After that it waits for the next day.', 'You can still reprice by hand: press “↻ Pull listings + market from StockX”, wait for the end, pick the listings and reprice them.', 'If the same reason is back tomorrow, tell an admin.'] },
  to_look: { tone: 'warn', title: 'Some listings wait for a person to decide.',
    why: 'The line of numbers above the list counts the ones “to look at (no cost, big cut)”. They have no cost on file and the rule would cut them by a lot, so no reprice lowers them until somebody answers.',
    steps: ['Set “Show” to “To look at — big cut, no cost”, or press the tile that says “to look at — big cut, no cost” on the “Daily price update” card.', 'On each line press the button that starts with “✓ OK →”, or “Lowest price…”, or “🔒”.',
      'Those three keep your answer in our records only. None of them sends a price.'] },
  ready: { tone: 'ok', title: 'These are our live StockX listings, next to the market.',
    why: 'Each line is one listing with our ask, the Standard lowest ask, the Direct lowest ask, the highest bid and our cost. The list starts with only the listings the rule would lower.',
    steps: ['Press “↻ Pull listings + market from StockX” when the line next to it shows an old time. A pull only reads.',
      'Set the rule: “Match the Standard lowest ask”, “Standard lowest ask − $X” or “Match the highest bid (sell now)”. The rule boxes and the “Find them” boxes only change what this screen shows.',
      'Press “🔒” on a listing whose price must stay. A lock is kept in our records only.',
      'Tick the listings to lower, or tick the box that starts with “Select all”.',
      'Press the button that starts with “Reprice” and ends with “on StockX”, and answer its question. After you confirm, this reprice queues changes to our live StockX asks.',
      'When the daily update is on, the server also changes asks by itself.'],
    tip: 'The “Daily price update” card says whether the server also lowers asks by itself every day.' },
};

/** The PH page: no button on the "Daily price update" card. */
export const STOCKX_LISTINGS_HELP = COMMON;

/** The admin page: the same, plus the three buttons of the "Daily price update" card. */
export const STOCKX_LISTINGS_ADMIN_HELP = {
  rules: { tone: 'warn', title: 'You are changing the rules of the daily update.',
    why: 'The boxes that opened are what the server runs by every day: the least profit a pair must keep, the biggest cut for a pair with no cost on file, and the hour of the run in EST. Nothing is saved until you press “Save the rules”.',
    steps: ['Type the new numbers.', 'Press “Save the rules”. The boxes close, and the text of the card shows the new rules. When the save is refused, a red message says why and the boxes stay open.',
      'Press “Rules…” again to close the boxes without saving.', 'Saving the rules sends no price. They are used from the next run on.'],
    tip: 'These rules are for the daily update only. A reprice by hand uses the boxes above the list.' },
  ...COMMON,
  daily_failed: { ...COMMON.daily_failed,
    steps: ['Read the reason.', 'The server tries again by itself a few times the same day. After that it waits for the next day.', 'When “Run today’s update now” can be pressed, it starts the run again. It reads the market first. Prices go out only when the label says “AUTOMATIC — ON”.',
      'You can also reprice by hand: press “↻ Pull listings + market from StockX”, wait for the end, pick the listings and reprice them.'] },
  ready: { ...COMMON.ready,
    tip: 'On the “Daily price update” card, “Turn it on” lets the server lower live StockX asks every day, where the daily update runs, with nobody pressing anything, after you confirm. “Turn it off” asks nothing. It stops today’s run from queueing prices when that run has not started queueing yet, and it stops every later run. Changes that are already queued are stopped with “Stop the rest”.' },
};

/**
 * Which text fits the screen. Order: what the person is doing (the admin's open rules form),
 * then why nothing is shown, then what was refused, then what the server is doing to the
 * list (a pull), then the person's own pick, then things to notice, then the exact reason
 * the list is empty, then the view that is set, then the ordinary state.
 *   s = { loaded, loadErr, err, rules, configured, pulling, picked, sending, pullFailed,
 *         pullStopped, pulled, rows, shown, q, changesOnly, lockedOnly, stateOnly,
 *         otherFilters, dailyFailed, toLook }
 */
export function stockxListingsHelpKey(s = {}) {
  if (s.rules) return 'rules';
  if (!s.loaded) return s.loadErr ? 'load_error' : 'loading';
  if (s.err) return 'error';
  if (s.loadErr) return 'stale';
  if (s.configured === false) return 'not_set_up';
  if (s.pulling) return 'pulling';
  if (s.picked) return 'picked';
  if (s.sending) return 'sending';
  if (s.pullFailed) return 'pull_failed';
  if (s.pullStopped) return 'pull_stopped';
  if (!s.rows) return s.pulled ? 'no_listings' : 'never_pulled';
  if (!s.shown) {
    if (s.q) return 'empty_search';
    if (s.changesOnly && !s.lockedOnly && !s.stateOnly && !s.otherFilters) return 'nothing_drops';
    return 'empty_filters';
  }
  if (s.stateOnly === 'no_cost') return 'look';
  if (s.stateOnly === 'below_floor') return 'floor';
  if (s.lockedOnly) return 'locked';
  if (s.dailyFailed) return 'daily_failed';
  if (s.toLook) return 'to_look';
  return 'ready';
}

const ROW = '.sx-rows .sx-row';
const P = {
  loadFailed: { sel: '[data-testid="sx-load-failed"]', hl: 'The red line', title: 'This line says why the listings were not loaded.', points: ['Press “↻ Try again” to read them again.'] },
  loadingLine: { sel: '[data-testid="sx-loading"]', hl: 'Loading…', title: 'The listings appear here.', points: ['Wait until they are shown.'] },
  error: { sel: '[data-testid="sx-error"]', hl: 'The red message', title: 'This message says what was refused.', points: ['Read it before you go on.', 'It stays until you do another step.'] },
  reloadFailed: { sel: '[data-testid="sx-reload-failed"]', hl: 'The red line', title: 'This line says the list may be out of date.', points: ['Press “↻ Try again” to read the list again.'] },
  notSetUp: { sel: '[data-testid="sx-not-set-up"]', hl: 'The red line', title: 'This server cannot reach StockX.', points: ['The Pull button is off until an admin sets StockX up.'] },
  pullFailed: { sel: '[data-testid="sx-pull-failed"]', hl: 'The red line', title: 'This is why the last pull failed.', points: ['Press the Pull button next to it to read StockX again.'] },
  pullStopped: { sel: '[data-testid="sx-pull-stopped"]', hl: 'The red line', title: 'The last pull went silent before its end.', points: ['Press the Pull button next to it to read StockX again.'] },
  top: { sel: '[data-guide="sx-top"] .sx-pull', hl: 'The Pull button', title: 'This reads StockX. It changes no price.',
    points: ['“↻ Pull listings + market from StockX” reads every live Direct listing of ours and the market for each size. It runs on the server and takes a while.', 'While a pull runs, the button says “Pulling…” and a bar shows how far it is.', 'After a pull that ended well, the line next to it says when it ended and who started it.', 'One pull runs at a time. When somebody else is pulling, a red message says so.'] },
  queue: { sel: '[data-testid="sx-queue"]', hl: 'Sending to StockX', title: 'These are the price changes on their way.',
    points: ['“waiting” are not sent yet. “confirming” were sent, and StockX has not confirmed them yet.', 'When “Stop the rest” is shown, it stops every change that is still waiting. A change that was already sent is not taken back.'] },
  note: { sel: '[data-testid="sx-note"]', hl: 'The message', title: 'This says what your last step did.', points: ['After a reprice it says how many changes were queued, and how many listings the server skipped, with the reason.', 'After “Stop the rest” it says how many waiting changes were stopped.'] },
  dailyHead: { sel: '.sx-daily-head', hl: 'Daily price update', title: 'This label says whether the server lowers asks by itself.',
    points: ['“AUTOMATIC — ON” means that, where the daily update runs, the server reads the market every day and lowers our asks by the rules in the text below, with nobody pressing anything.', 'The line under the label says whether the daily update runs on this copy of the site. When it says that the daily update does not run by itself on this copy of the site, this copy does not start it by itself.',
      '“AUTOMATIC — OFF” means that no daily run starts queueing price changes. A run that was already queueing when it was turned off finishes that step, and “Stop the rest” stops what it queued.', 'The buttons that change this are on the admin’s page only.'] },
  dailyHeadAdmin: { sel: '.sx-daily-head', hl: 'Daily price update', title: 'These buttons control the daily update.',
    points: ['“AUTOMATIC — ON” means that, where the daily update runs, the server reads the market every day and lowers our live StockX asks by the rules in the text below, with nobody pressing anything.',
      'The line under the label says whether the daily update runs on this copy of the site. When it says that the daily update does not run by itself on this copy of the site, this copy does not start it by itself.',
      '“Turn it on” asks you to confirm first. “Turn it off” asks nothing. It stops today’s run from queueing prices when that run has not started queueing yet, and it stops every later run. Changes that are already queued are stopped with “Stop the rest”.', '“Rules…” opens the boxes for the least profit, the biggest cut with no cost on file, and the hour.',
      '“Run today’s update now” does not wait for the hour. It reads the market first, and it lowers asks only when the label says “AUTOMATIC — ON”. It cannot be pressed on a copy of the site where the daily update does not run, or while a market read runs.'] },
  dailyForm: { sel: '[data-guide="sx-daily-form"]', hl: 'The rules of the daily update', title: 'These boxes are what the daily update runs by.',
    points: ['“Min profit $” is the least profit a pair must keep after StockX’s fee. It sets the floor.', '“No cost: cut up to” is the biggest cut, in percent, that goes for a pair with no cost on file. A bigger cut waits for a person.', '“Hour (EST, 0–23)” is the hour of the day the run starts.', '“Save the rules” saves them. It sends no price.'] },
  dailyStatus: { sel: '.sx-daily-status', hl: 'Today’s run', title: 'This line says where today’s run stands.',
    points: ['It says when the run starts, that the market is being read now, what the run did, or why it failed.', 'While somebody’s pull runs and today’s run has not been made, it also says the market is being read.', 'The text under it gives the rules the daily update runs by.'] },
  tiles: { sel: '[data-guide="sx-tiles"]', hl: 'The four numbers', title: 'These numbers are worked out with the rules of the daily update.',
    points: ['The first is how many listings are priced over the Standard lowest ask, and by how much in all.', 'The second is how many the daily rules would lower. Pressing it sets “Show” back to “By the boxes on the left”.', 'The third is how many wait for a person. Pressing it lists them.', 'The last is how many the floor stops. Pressing it lists them.', 'Pressing a tile only changes what the list shows. The tile numbers can differ from the list when the “Rule” boxes are set differently from the daily rules.'] },
  days: { sel: '.sx-days', hl: 'The last days', title: 'One line is one day, in EST.',
    points: ['“Lowered” and “$ cut” are the price changes of that day that StockX confirmed.', '“To look at” is how many waited for a person at that day’s market read.', '“Left StockX” is how many listings ended that day: sold or taken down.', '“Run” says how that day’s market read went: “auto” when the daily update ran switched on, “read only (off)” when it was off, “read by hand” when somebody pulled, or “failed”.'] },
  rule: { sel: '[data-guide="sx-rule"]', hl: 'The rule', title: 'These boxes set the price each listing would get.',
    points: ['“Rule” is the price to go to: “Match the Standard lowest ask”, “Standard lowest ask − $X” or “Match the highest bid (sell now)”.', '“Min profit $” is the least profit a pair with a cost on file must keep. It sets the floor, and no reprice goes under the floor.',
      'A pair with no cost on file has no floor. “No cost: cut up to” is the biggest cut, in percent, that still goes for such a pair.', '“Reprice ones with no cost (no floor)” also lets the bigger cuts go. Leave it unticked unless you have looked at them.',
      'Changing a box only changes the list on this screen. The boxes are used when you send a reprice, and they are not remembered for your next visit.'] },
  search: { sel: '.sl-search-row', hl: 'The search box', title: 'This finds a listing.', points: ['Type words of the shoe name, the style code or the size. Every word must match.'] },
  find: { sel: '[data-guide="sx-find"]', hl: 'Find them', title: 'These boxes make the list shorter. They send nothing.',
    points: ['“Over Standard ≥” keeps the listings priced at least that many percent over the Standard lowest ask.', '“Listed ≥” keeps the listings that are at least that many days old.', '“Ask $” keeps the listings whose ask is between the two amounts.',
      '“Only ones that would drop” keeps the listings the rule would lower. It is ticked when the page opens.', '“🔒 Locked only” shows the locked listings.', '“Show” lists the ones that wait for a person, or the ones the floor stops.'] },
  counts: { sel: '.sx-counts', hl: 'The numbers', title: 'This line counts every listing by what the rule would do.', points: ['It says how many would drop, how many are already at or under the rule’s price, how many the floor stops, how many wait for a person, and how many are locked or Pre-sell.', 'The numbers follow the rule boxes above.'] },
  bulk: { sel: '[data-guide="sx-bulk"]', hl: 'Keep, unlock and the file', title: 'These act on every listing in view.',
    points: ['When the button that starts with “🔒 Keep all” is shown, it locks every listing in view that is not locked, after you confirm. A lock is kept in our records only.', 'When the button that starts with “🔓 Unlock all” is shown, it unlocks every locked listing in view, after you confirm.', '“⬇ CSV of this view” saves the listings in view as a file, with the price the rule suggests. It is off when no listing is in view.'] },
  send: { sel: '[data-guide="sx-send"]', hl: 'Pick and reprice', title: 'This is where a reprice is sent from.',
    points: ['The box that starts with “Select all” ticks every listing in view that would drop.', 'The button that starts with “Reprice” and ends with “on StockX” opens a question. Nothing is sent before you answer it.',
      'After you confirm, the server works out every price itself from the last pull and queues the changes. They change the live StockX asks.', 'The button is off while nothing that would drop is picked.'] },
  row: { sel: ROW, hl: 'One listing', title: 'When listings are shown, one line is one listing.',
    points: ['The box on the left picks it. It cannot be ticked when the rule would not lower the listing, or when a change is already on its way.', 'Under the shoe name are the style code, the size and the age of the listing.',
      'The label “🔒 Keep price” means it is locked. A label that ends with “on its way” means a price change was queued or sent.', '“Last change failed:” gives the reason. Our record keeps the old ask.', 'The “🔒” or “🔓” button on the right locks or unlocks this listing, after you confirm.'] },
  nums: { sel: `${ROW} .sx-nums`, hl: 'The prices', title: 'These are our ask and the market for this size.',
    points: ['“Ours” is our ask on StockX as of the last pull, or as of the last change StockX confirmed.', '“Standard” is the Standard lowest ask. A red percent says how far our ask is over it.', '“Direct” is the Direct lowest ask, and “Bid” is the highest bid.',
      '“Cost” is what the pair cost us. “—” means that no cost is on file.', 'A “—” in a market column means the last pull has no such price for this size.'] },
  call: { sel: `${ROW} .sx-call`, hl: 'What the rule would do', title: 'This is the new ask the rule gives, or the reason for none.',
    points: ['A green arrow and a price is the new ask, with how much less it is.', 'A grey line that starts with “Held at” means the rule’s price was under the floor, or under the lowest price set for the size, so the listing goes down to that price only.', 'Grey text alone means the listing would not be changed, and says why.',
      'When the buttons that start with “✓ OK →” and “Lowest price…” are shown, the listing waits for a person. Both keep an answer in our records and send no price.'] },
  empty: { sel: '[data-testid="sx-empty"]', hl: 'The empty list', title: 'No listing is shown.', points: ['Change the search or the boxes above to see listings.', 'When it says that there are no listings yet, press the Pull button at the top.'] },
  log: { sel: '[data-guide="sx-log"]', hl: 'Price changes sent from here', title: 'This is the record of the price changes.',
    points: ['Press “Price changes sent from here” to open it.', 'Each line has the time in EST, the shoe, the old and the new ask, the status and who asked for it. The daily update’s changes are in it too.', '“Ended” has a tick and a day when the listing has left StockX since: sold or taken down.',
      'This list shows up to 300 changes, the newest first. Older ones may be missing.', 'When changes are listed, “⬇ CSV” saves them as a file.'] },
};

const TOURS = {
  rules: ['dailyForm', 'dailyHead', 'dailyStatus'],
  load_error: ['loadFailed', 'top'],
  loading: ['loadingLine', 'top'],
  error: ['error', 'queue', 'send', 'top'],
  stale: ['reloadFailed', 'top', 'row'],
  not_set_up: ['notSetUp', 'top'],
  pulling: ['top', 'dailyStatus', 'row'],
  picked: ['send', 'rule', 'row', 'call', 'queue'],
  sending: ['queue', 'note', 'row', 'log'],
  pull_failed: ['pullFailed', 'top', 'row'],
  pull_stopped: ['pullStopped', 'top', 'row'],
  never_pulled: ['top', 'empty'],
  no_listings: ['top', 'empty'],
  empty_search: ['search', 'find', 'empty'],
  nothing_drops: ['find', 'counts', 'empty', 'top'],
  empty_filters: ['find', 'empty', 'counts'],
  look: ['call', 'row', 'nums', 'find', 'bulk'],
  floor: ['call', 'nums', 'rule', 'find'],
  locked: ['row', 'bulk', 'find'],
  daily_failed: ['dailyStatus', 'dailyHead', 'top', 'send'],
  to_look: ['counts', 'find', 'tiles', 'call'],
  ready: ['top', 'dailyHead', 'dailyStatus', 'tiles', 'days', 'rule', 'search', 'find', 'counts', 'bulk', 'send', 'row', 'nums', 'call', 'note', 'log'],
};

/** The PH page's walkthrough. */
export function stockxListingsTour(key) {
  return (TOURS[STOCKX_LISTINGS_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
/** The admin page's walkthrough: the same, with the buttons of the daily card. */
export function stockxListingsAdminTour(key) {
  return (TOURS[STOCKX_LISTINGS_ADMIN_HELP[key] ? key : 'ready']).map((p) => (p === 'dailyHead' ? P.dailyHeadAdmin : P[p]));
}
