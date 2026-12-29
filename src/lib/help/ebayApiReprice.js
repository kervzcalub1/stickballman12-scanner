// The "?" guide on the eBay page's Reprice tab (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx, mounted in src/screens/EbayApiReprice.jsx:
//   `ebayApiRepriceHelpKey(state)` turns what the tab shows into ONE key,
//   `EBAY_API_REPRICE_HELP[key]` is the text { tone, title, why, steps: [..], tip? },
//   `ebayApiRepriceTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ebay-api-reprice.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). THIS TAB CHANGES PRICES ON
// THE LIVE eBay ACCOUNT, so every text says which button does what (checked against the screen,
// api/ebay/reprice.js and api/ebay/lock.js):
//   reads only          "Get market prices for …" (today's market prices, through our server)
//   our records only    "🔒 Keep" / "🔒 Keep price" / "🔓 Unlock" / "… all in view" (ebay_price_locks)
//   SENDS TO eBay       the "Reprice N on eBay" button INSIDE the question (the first one only opens it)
// No percent or price is written here as a fact: the markup is whatever the "Markup" box holds.
// Two readers: the one who can connect eBay again, and the one who has to ask an admin.
import { BIG_SWING } from '../shopifyListings.js';

const BIG = `${BIG_SWING * 100}%`;

const HELP = {
  running: { tone: 'warn', title: 'Prices are being sent to eBay now.',
    why: 'The bar counts the sizes sent so far. They go to eBay in groups, and a price changes on eBay as soon as eBay accepts it.',
    steps: ['Stay on this tab until the bar ends.', 'Press “Stop” to send no more groups. The group being sent is still finished, and the prices already sent stay changed.',
      'If you leave this tab, the run stops in the same way and its result is not shown.'] },
  run_reconnect: { tone: 'stop', title: 'eBay refused the approval of our connection.',
    why: 'The run stopped when eBay refused it. The box says how many sizes were updated before that. When some were not sent, it says how many, and they keep the price they had.',
    steps: ['Press “Connect eBay again” in the box, and sign in as the seller account.', 'Then pick the sizes again and send them.', 'Press “Dismiss” to close the box.'] },
  run_failed: { tone: 'stop', title: 'Some prices did not go through.',
    why: 'The box says how many sizes were updated, skipped and failed, and gives the reason for the first ten.',
    steps: ['Read the reason on each line. A skipped size keeps the price it had.', 'For a failed size, open “Price changes sent from here” at the bottom to see what eBay answered, when an answer was recorded. A group that failed before eBay answered has no line there.',
      'When a line says “Not in the last pull”, press “↻ Pull listings from eBay” at the top of the page and try again.', 'Pick the sizes again to send them once more.', 'Press “Dismiss” to close the box.'] },
  run_stopped: { tone: 'warn', title: 'The run was stopped before the end.',
    why: 'The box says how many sizes were updated on eBay and how many were not sent. A size that was not sent keeps the price it had.',
    steps: ['Pick the sizes again and press the button that starts with “Reprice” to send the rest.', 'Press “Dismiss” to close the box.'] },
  run_done: { tone: 'ok', title: 'The run ended with no failure.',
    why: 'The box says how many sizes were updated on eBay. When some were skipped, it says how many and why.',
    steps: ['Read the lines of the box. A skipped size keeps the price it had.', 'Press “Dismiss” to close the box.', 'Open “Price changes sent from here” at the bottom to see each price that was sent.'] },
  lock_error: { tone: 'stop', title: 'The listing was not unlocked.',
    why: 'The red line under the filters says why. The listing is still locked.',
    steps: ['Press “🔓 Unlock” on the listing again.'] },
  pricing: { tone: 'ok', title: 'The page is getting today’s market prices.',
    why: 'It asks our server for the market price of each size, a group at a time. Nothing is sent to eBay.',
    steps: ['Wait for the bar to finish.', 'Press “Stop” to stop asking. The prices already found are kept in this browser for today.', 'No price can be sent to eBay while the bar is running.'] },
  lookups_failed: { tone: 'stop', title: 'Some market prices could not be read.',
    why: 'The red line says how many lookups failed after several tries, and the reason of the first one. A size with no market price is never sent to eBay.',
    steps: ['Press the button that starts with “Get market prices for” again.', 'If the same sizes fail again, reprice the others and try these later.'] },
  markup_bad: { tone: 'stop', title: 'The “Markup” box does not hold a usable number.',
    why: 'The red “0–100” next to the box means the percent must be a number from 0 to 100, with two decimals at most. No new price can be worked out without it.',
    steps: ['Type a percent from 0 to 100 in the “Markup” box.'] },
  no_match: { tone: 'ok', title: 'No listing matches the search and the filters.',
    why: 'The words “No listings match.” are shown in place of the list.',
    steps: ['Clear the search box.', 'Untick “🔒 Locked only” and “Price off market”.', 'Press “Clear” in the row that starts with “Find the ones to keep:” when a percent or a price is typed there.',
      'Untick “In stock on eBay” to see the sizes with no stock on eBay too.', '“Price off market” and “Would drop ≥” need market prices. A size with no market price yet cannot match them.'] },
  picked_need_prices: { tone: 'warn', title: 'Some picked sizes have no market price yet.',
    why: 'A size with no market price is not sent to eBay. The line under the buttons says how many still need one.',
    steps: ['Press the button that starts with “Get market prices for the”. It reads the prices of the picked sizes, and sends nothing to eBay.', 'Wait for the bar to finish, then read the line under the buttons again.'] },
  picked_nothing: { tone: 'ok', title: 'None of the picked sizes will change.',
    why: 'Each picked size is already at market plus markup, is kept by the direction you chose, has no market price, or would move too far.',
    steps: ['Open a listing to read the reason on each size.', 'Choose another direction when the sizes are kept by it.', `Tick “Include big swings” only when a change of more than ${BIG} from today’s price is right.`,
      'The button that starts with “Reprice” cannot be pressed while no size will change.'] },
  picked: { tone: 'warn', title: 'The sizes you picked are ready to be sent to eBay.',
    why: 'The line under the buttons says how many sizes are picked, how many will change, and how many go down and up.',
    steps: ['Check the “Markup” box and the direction first.', 'Open a listing to see each size: today’s price, the new price and the market price.',
      'Press the button that starts with “Reprice”. A question opens with the totals. The prices are sent only when you press the button that starts with “Reprice” inside the question, and they change on eBay straight away.',
      'Press “Cancel” in the question to send nothing.',
      'A size stays picked when you change the search or the filters, even when its listing is no longer shown. The “Clear” button with a number on it, next to the “Reprice” button, unpicks everything.'] },
  locked_only: { tone: 'ok', title: 'Only the locked listings are shown.',
    why: 'A locked listing shows a “🔒 Keep price” label. No run from this tab changes its price, up or down, and our server refuses it too.',
    steps: ['Press “🔓 Unlock” on a listing to let runs change it again. It unlocks at once, with no question.', 'Press the button that starts with “🔓 Unlock all” to unlock every locked listing in view. A question opens first.',
      'Untick “🔒 Locked only” to see every listing again.', 'A lock is kept in our records only. Locking and unlocking send nothing to eBay.'],
    tip: 'The file tool “eBay Reprice” works from an uploaded file and does not read these locks.' },
  ready: { tone: 'ok', title: 'This tab sends new prices straight to eBay.',
    why: 'A new price is the market price of the size plus the percent in the “Markup” box, as a whole dollar. Only the price is sent. Quantities are not touched.',
    steps: ['Tick the sizes to reprice: one size, a whole listing, or the box that starts with “Select all” for every size in view.',
      'Press the button that starts with “Get market prices for”. It only reads today’s market prices, and sends nothing to eBay.', 'Choose “Both ways”, “Only raise” or “Only lower”.',
      'Press the button that starts with “Reprice”. A question opens and says how many prices go down and up. The prices are sent to eBay only when you press the button inside that question.',
      'Press “🔒 Keep” on a listing whose price must not change, and then “🔒 Keep price” in the question. The listing is left out of every run from this tab until someone unlocks it.'],
    tip: 'The listings here are the ones from the last pull. Press “↻ Pull listings from eBay” at the top of the page when a listing is missing.' },
};

/** The reader who can press "Connect eBay again" (an admin, or an account with "Connect integrations"). */
export const EBAY_API_REPRICE_HELP = HELP;
/** The reader who cannot: the same texts, except that the button is an admin's to press. */
export const EBAY_API_REPRICE_NO_CONNECT_HELP = { ...HELP,
  run_reconnect: { ...HELP.run_reconnect, steps: ['Tell an admin that eBay has to be connected again. This account cannot do it.', 'After that, pick the sizes again and send them.', 'Press “Dismiss” to close the box.'] } };

/**
 * Which text fits the tab. Order: a run in progress, the result of the last run (it stays until
 * “Dismiss”), a refused unlock, the market prices being read, what blocks every new price, why no
 * listing is shown, then what is picked, then the ordinary states.
 *   s = { running, run: null | { reconnect, failed, notSent }, lockError, pricing, lookupsFailed,
 *         markupBad, listings, picked, needPrices, willChange, lockedOnly }
 */
export function ebayApiRepriceHelpKey(s = {}) {
  if (s.running) return 'running';
  if (s.run) return s.run.reconnect ? 'run_reconnect' : s.run.failed ? 'run_failed' : s.run.notSent ? 'run_stopped' : 'run_done';
  if (s.lockError) return 'lock_error';
  if (s.pricing) return 'pricing';
  if (s.lookupsFailed) return 'lookups_failed';
  if (s.markupBad) return 'markup_bad';
  if (!s.listings) return 'no_match';
  if (s.picked) return s.needPrices ? 'picked_need_prices' : s.willChange ? 'picked' : 'picked_nothing';
  if (s.lockedOnly) return 'locked_only';
  return 'ready';
}

const P = {
  run: { sel: '[data-testid="ebr-run"]', hl: 'The run', title: 'This box is the run that sends prices to eBay.', points: ['While it runs, a bar counts the sizes sent, and “Stop” sends no more groups.', 'When it has ended, it says how many sizes were updated, skipped, failed or not sent.', '“Dismiss” closes the box.'] },
  lock_error: { sel: '[data-testid="ebr-lock-error"]', hl: 'The red line', title: 'This line says why the listing was not unlocked.', points: ['It goes away the next time a listing is locked or unlocked with its own button.'] },
  lookups: { sel: '[data-testid="ebr-lookups-failed"]', hl: 'The red line', title: 'This line counts the market prices that could not be read.', points: ['Those sizes have no market price, so they are never sent to eBay.'] },
  filters: { sel: '[data-guide="ebr-filters"]', hl: 'Markup, direction and filters', title: 'These decide the new price and what is shown.', points: ['“Markup” is the percent added on top of the market price. It is not remembered between visits.',
    '“Both ways” lowers and raises. “Only raise” never cuts a price. “Only lower” never raises one.', 'When “In stock on eBay” is ticked, the sizes with nothing available on eBay are hidden.', '“Price off market” shows only the listings with a size that would change.',
    `“Include big swings” lets through a change of more than ${BIG} from today’s price. Check the style code of the listing before you tick it.`] },
  find: { sel: '.ebr-find', hl: 'Find the ones to keep', title: 'This row finds the listings to lock.', points: ['“Would drop ≥” shows the listings with a size that would be cut by at least that percent of today’s price. It needs market prices.', '“Price $” shows the listings with a size priced in that range.', '“Clear” empties the three boxes.'] },
  prices: { sel: '.sl-pricing', hl: 'Market prices', title: 'This row reads today’s market prices.', points: ['When prices are missing, a button that starts with “Get market prices for” is shown. It asks our server for them, and sends nothing to eBay.', 'The prices are kept in this browser for today.', 'When the “Markup” box holds a usable number, the grey words show an example of a new price.'] },
  bulk: { sel: '.ebr-bulk', hl: 'Keep or unlock all in view', title: 'These buttons lock or unlock every listing in view.', points: ['The button that starts with “🔒 Keep all” locks every unlocked listing in view. A question opens first.', 'The button that starts with “🔓 Unlock all” unlocks every locked listing in view. A question opens first.', 'Both change our records only. Nothing is sent to eBay.'] },
  send: { sel: '.ebl-endbar', hl: 'Select all and Reprice', title: 'This row picks the sizes and starts the run.', points: ['The box that starts with “Select all” picks every size in view that can be repriced.', 'The button that starts with “Reprice” opens a question. Nothing is sent until you press the button inside it.', 'The number on the button is how many prices will change.'] },
  none: { sel: '[data-testid="ebr-none"]', hl: 'No listings match', title: 'No listing fits the search and the filters.', points: ['Clear the search or untick a filter to see listings again.'] },
  listing: { sel: '.ebr-listing', hl: 'A listing', title: 'Each block is one eBay listing.', points: ['The tick box picks every size of the listing that can be repriced.', 'Press the name to open its sizes. Each size shows today’s price, the new price, the market price and the reason when it will not change.',
    'A size with no Custom label on eBay, an auction, and a size with no style code or no size cannot be picked.', '“🔒 Keep” opens a question, and “🔒 Keep price” in it locks the listing. “🔓 Unlock” unlocks it at once.'] },
  log: { sel: '[data-guide="ebr-log"]', hl: 'Price changes sent from here', title: 'This is the record of the prices sent from this tab.', points: ['Press it to open the list. It shows up to 300 of the newest changes, so older ones may be missing.', 'Each line has the time in EST, the price before and after, the market price, who sent it, and what eBay answered.'] },
};

export function ebayApiRepriceTour(key) {
  const k = HELP[key] ? key : 'ready';
  const order = k.startsWith('run') ? ['run', 'log', 'send', 'listing']
    : k === 'lock_error' ? ['lock_error', 'listing', 'bulk']
      : k === 'pricing' || k === 'lookups_failed' || k === 'picked_need_prices' ? ['lookups', 'prices', 'send', 'listing']
        : k === 'markup_bad' ? ['filters', 'prices']
          : k === 'no_match' ? ['none', 'filters', 'find']
            : k === 'locked_only' ? ['filters', 'bulk', 'listing']
              : k.startsWith('picked') ? ['send', 'filters', 'listing', 'prices']
                : ['filters', 'prices', 'find', 'bulk', 'send', 'listing', 'log'];
  return order.map((p) => P[p]);
}
