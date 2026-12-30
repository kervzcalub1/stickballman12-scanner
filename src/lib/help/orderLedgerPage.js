// The "?" guide on the Order Ledger page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx. NOT the rules file: the ledger's rules are src/lib/orderLedger.js.
//   `orderLedgerHelpKey(state)` turns what the screen shows into ONE key,
//   `ORDER_LEDGER_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `orderLedgerTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/order-ledger.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). One reader: an admin
// (the page is admin only, src/App.jsx).
//
// THE ONE SWITCH: nothing is recorded until the start is set (`not_started`), and nothing is
// recorded on a server where recording is switched off (`off`). Every other text below describes
// the STARTED page and is never chosen before that.
import { OTS_PARTS, OTS_LEADS, leadPart } from './ordersToShip.js';

export const ORDER_LEDGER_HELP = {
  confirm_start: { tone: 'warn', title: 'You are about to start the recording.',
    why: 'The confirmation text next to the two buttons says exactly what starting does. Read it before you press.',
    steps: ['Press “Yes, start now” only when the owner has decided to start.', 'Press “Cancel” to leave the recording off. Nothing is changed then.'],
    tip: 'This page has no button that moves the start or switches the recording off again once it is set.' },
  cancel_failed: { tone: 'stop', title: 'The cancellation was not recorded.',
    why: 'The red message in the “Orders to ship” card says why. The page has read that list again, so it shows the orders as they are now.',
    steps: ['Read the red message. When it says that the order has no pair waiting to ship any more, the order was already shipped or cancelled.',
      'When the order is still in the list and it really was cancelled, press “Cancelled order” on its line and try once more.', 'Press “OK” on the red message to put it away.'] },
  cancelling: { tone: 'warn', title: 'You are recording that an order was cancelled.',
    why: 'The box under the order asks “Why was this order cancelled?”. Recording it only releases the order: its pairs are no longer reserved for it. It does not change the status of any pair.',
    steps: ['Pick the one reason that is true.', 'Press “Record the cancellation”. The order leaves the “Orders to ship” list and a message says what was recorded.',
      'Press “Keep the order” if you opened this by mistake. Nothing is recorded then.'],
    tip: 'The “Cancelled order” button is there for the warehouse, because they ship the order. This page has no button that takes a recorded cancellation back.' },
  act_error: { tone: 'stop', title: 'That was not saved.',
    why: 'The red message under “Orders that need a person” says why the last button did not go through. The page has read the lines again. When the line is still shown, your note and the sticker you typed are still in their boxes.',
    steps: ['Read the red message. It says, for example, that the sticker is not the shoe and size of the order, or that the pair is already marked Shipped.',
      'Correct the sticker or the note and press the button again.', 'Press “OK” on the red message to put it away.'] },
  diff_act_error: { tone: 'stop', title: 'A button in “Our count against Shopify’s” did not go through.',
    why: 'The red message in that section says which one: Shopify was not read again, or the CSV was not made. The page reads the list again after the message, so it may show newer results.',
    steps: ['Read the red message.', 'Press the same button again. If it fails again, tell the developer what the message says.', 'Press “OK” on the red message to put it away.'] },
  goat_act_error: { tone: 'stop', title: 'A button in the GOAT order check did not go through.',
    why: 'The red message in the section “GOAT orders that Shopify does not have” says why. The page tried to read the list again. If a red message says the list may be out of date, press “↻ Try again”.',
    steps: ['Read the red message. When it says that the order does not need a person any more, it has already left the list and nothing is left to do for it.',
      'When it is about the check, read what it says. A server that does not read GOAT orders cannot run the check.',
      'When the order is still shown, the note you typed is still in its box. Press “I have looked at this order” again.', 'Press “OK” on the red message to put it away.'] },
  load_error: { tone: 'stop', title: 'The ledger was not loaded.',
    why: 'The red message at the top says why. The page cannot say whether the recording has started, and the status is not shown.',
    steps: ['Press “↻ Try again” on the red message.', 'If it fails again, tell the developer.'] },
  loading: { tone: 'ok', title: 'The page is reading the ledger.',
    why: 'The status appears as soon as it is read.',
    steps: ['Wait until the status appears.'] },
  off: { tone: 'stop', title: 'This server does not record orders.',
    why: 'The red message at the top says that recording is switched off on this server. While it is off, no order is recorded here, also when the start is set.',
    steps: ['Recording is a setting of the server (ORDER_LEDGER). It is switched on outside this page.',
      'While recording is off, the page does not offer “Start recording from now…”. The recording cannot be started on this server.',
      'The numbers and lists below show only what was recorded before, if anything was.'] },
  not_started: { tone: 'warn', title: 'Recording has not started.',
    why: 'No order is recorded until the start is set, so nothing is Committed and the ledger’s own lists of orders are empty. Scan Out works as it did before: it does not tie a pair to an order yet.',
    steps: ['Press “Start recording from now…” only when the owner has decided to start. The page then asks you to confirm, and says which orders will be recorded.',
      'Until then, the section “Our count against Shopify’s” says in a red box that Committed is 0 for every shoe, and what that means for its rows.',
      'The GOAT order check further down does not depend on the start.',
      'The SKU look-up still works. It shows the pairs we have On hand.'],
    tip: 'The start is the moment you confirm. This page has no button that moves it afterwards.' },
  refresh_error: { tone: 'stop', title: 'The ledger could not be read again.',
    why: 'The status under the red message is from the last good read, so it may be out of date. The red message says why the new read failed.',
    steps: ['Press “↻ Try again” on the red message.', 'Do not rely on the numbers while the red message is shown.'] },
  desk_error: { tone: 'stop', title: 'The orders that need a person were not loaded.',
    why: 'The red message under “Orders that need a person” says why. That card and “Left with no order” could not be read, or they show the last good read. That does not mean there are none.',
    steps: ['Press “↻ Try again” on that red message.', 'If it fails again, tell the developer.'] },
  catchup_stopped: { tone: 'stop', title: 'The last catch-up stopped with a problem.',
    why: 'The catch-up asks Shopify for the orders that changed. The red message in the status says why the last run stopped. Orders that changed since then may be missing, so Committed may be too low or too high.',
    steps: ['Read the red message, and the line that says when the last catch-up ran.', 'When the red message is gone, a later run went through.',
      'If the message stays, tell the developer what it says.'] },
  lookup_error: { tone: 'stop', title: 'The SKU was not looked up.',
    why: 'The red message under the look-up box says why. No size is shown, and that does not mean we hold no pair.',
    steps: ['Press “↻ Try again” on that red message, or press “Look up” again.'] },
  diff_error: { tone: 'stop', title: 'Our count and Shopify’s could not be compared.',
    why: 'The red message in “Our count against Shopify’s” says why. When no list is shown, that does not mean that nothing differs. When a list is shown under the message, it is from the last good read.',
    steps: ['Press “↻ Try again” on that red message.', 'If it fails again, tell the developer what the message says.'] },
  goat_error: { tone: 'stop', title: 'The GOAT order check could not be read.',
    why: 'The red message in “GOAT orders that Shopify does not have” says why. When no list is shown, that does not mean that no order needs a person. When lists are shown under the message, they are from the last good read.',
    steps: ['Press “↻ Try again” on that red message.', 'If it fails again, tell the developer what the message says.'] },
  lookup_empty: { tone: 'ok', title: 'Nothing was found for this SKU.',
    why: 'The line under the look-up box says that we hold no pair and no open order for the code you typed.',
    steps: ['Check the code. Type the style code of the shoe, for example the code printed on the box label.', 'Press “Look up” again.'] },
  oversold: { tone: 'stop', title: 'More pairs of a size are ordered than we hold.',
    why: 'A size with a red Available below zero has more pairs Committed to orders than we have On hand.',
    steps: ['Press the button in the Committed column of that size. It lists the orders that hold its pairs, with their ship-by times.',
      'Tell the owner which size is short and which orders hold it, so that it can be decided which order is cancelled on its platform.',
      'When an order was cancelled, the warehouse presses “Cancelled order” on that order, here under “Orders to ship” or on the Orders to Ship page. That releases the order.'] },
  lookup: { tone: 'ok', title: 'The table shows one shoe, size by size.',
    why: 'On hand is the number of our pairs of that size that are in stock. Committed is the number of pairs on orders that were not scanned out yet. Available is On hand less Committed.',
    steps: ['Read Available to see how many pairs of a size are still free to sell.',
      'When Committed is above zero it is a button. Press it to see the orders that hold those pairs. Press it again to hide them.',
      'Type another SKU and press “Look up” to see another shoe.'],
    tip: 'Scan Out only confirms what is on hand. With 5 pairs On hand and 2 Committed, Available is 3. After those 2 pairs are scanned out, On hand is 3, Committed is 0 and Available is still 3.' },
  goat_checking: { tone: 'ok', title: 'The GOAT order check is running.',
    why: 'The server is reading our GOAT orders and looking for each one in Shopify. The button reads “Checking…” while it runs.',
    steps: ['Wait. The section says when the check has finished, and the lists are read again then.', 'You can keep working on the rest of the page meanwhile.'] },
  diff_reading: { tone: 'ok', title: 'The server is reading Shopify’s quantities.',
    why: 'The section “Our count against Shopify’s” says that the server is reading Shopify now. The list on the screen may still be from the reading before.',
    steps: ['Wait until the line about the reading is gone. The section says it takes about a minute.', 'Do not act on a row until the new reading is in.'] },
  diff_no_match: { tone: 'ok', title: 'No difference fits the filter and the search.',
    why: 'In “Our count against Shopify’s”, the line under the search says that nothing matches. The numbers on the filter buttons still count every difference of each kind.',
    steps: ['Press “Clear the search” when it is shown.', 'Press “Every difference” to see the differences of every kind.'] },
  diff_narrowed: { tone: 'ok', title: 'The list of differences is narrowed.',
    why: 'In “Our count against Shopify’s” you picked one kind of difference, or searched. The line above the table says how many sizes are shown.',
    steps: ['Read the last column of a row. It says what the difference means and what to do.',
      'When the line above the table starts with “The first”, the table shows only the first 300 rows. Press “Download this list as a CSV” to get every row of this filter and search.',
      'Press “Clear the search” when it is shown, and “Every difference”, to see the whole list again.'] },
  exceptions: { tone: 'stop', title: 'Some orders need a person.',
    why: 'Each line under “Orders that need a person” is one pair on an order that the system could not settle by itself. The sentence on the line says what happened.',
    steps: ['For “The platform says this order shipped, but no pair was scanned out for it.”: find out which pair left. Type a note and the sticker of that pair, then press “This pair left: mark it shipped”. The pair becomes Shipped and the line leaves Committed.',
      'When you cannot name the pair, type a note and press “Close with this note”. The line leaves Committed and no pair is changed.',
      'For “This order was cancelled after its pair was scanned out.”: the line clears by itself when that pair is in stock again. You can also close it with a note.',
      'For “The platform could not find this order, so we do not know if it shipped.”: check the order on the platform, then close the line with a note.'],
    tip: 'A note is needed for both buttons. It is kept with the order.' },
  notes: { tone: 'warn', title: 'There are notes from Scan Out to read.',
    why: 'Each line under “Notes from Scan Out” tells you about a scan that needs your eyes, with the order and the time in EST.',
    steps: ['Read each note and check what it describes on the floor.', 'Press “I have read this” on a note to take it off the list. That changes no pair and no order.'] },
  goat_needs: { tone: 'stop', title: 'Some GOAT orders need a person to look.',
    why: 'Under “GOAT orders for a person to look at”, each line is a GOAT order that Shopify does not have, and that no pair marked GOAT-only explains. The column “What we found” says which of two things it is.',
    steps: ['For “No pair is marked GOAT-only”: we have that shoe and size. The column “Our pairs of this shoe and size” lists the stickers. Find the pair that was sold and mark it GOAT-only, or find out why Shopify did not get the order.',
      'For “We have no pair”: our records show no pair of that shoe and size. Find out which pair was sold and where it is.',
      'When you have looked, type a note that says what you found and press “I have looked at this order”. That only takes the order off this list. It changes no pair, and nothing on GOAT or on Shopify.',
      'The button cannot be pressed until a note is typed. The note is kept with the order.'],
    tip: 'An order that reads “GOAT-only pair” is looked at again by later checks for 30 days after its sale. If the GOAT-only mark is taken off that pair in that time, the order comes back onto this list.' },
  goat_problem: { tone: 'warn', title: 'The last GOAT order check had a problem.',
    why: 'The red message in “GOAT orders that Shopify does not have” says what went wrong. The lists under it show what the checks found so far, so an order can be missing or not checked yet.',
    steps: ['Read the red message.', 'When the button “Check now” can be pressed, press it to run the check once more.', 'If the message is still there after that check, tell the developer what it says.'] },
  reading_problem: { tone: 'warn', title: 'Some orders could not be read at the first try.',
    why: 'The status says how many orders are waiting to be read, how many of them failed at least once, and what the last reading problem was. An order that is waiting is not in the numbers yet.',
    steps: ['The system tries those orders again by itself.', 'If the number of waiting orders keeps growing, tell the developer what the last reading problem says.'] },
  no_order: { tone: 'warn', title: 'Some scan-outs were not tied to an order.',
    why: 'Each line of “Left with no order” is a scan-out that was not tied to an order. The line shows the sticker, the shoe, the size, when it was scanned out (time shown in EST), and who scanned it when that name is known.',
    steps: ['Scan Out is for pairs that leave on an order. For each line, ask the person in the “By” column which order the pair was for.',
      'This table has no button. It shows scans of the last 30 days.'] },
  diff_never: { tone: 'warn', title: 'Shopify’s quantities have never been read on this server.',
    why: 'The section “Our count against Shopify’s” says so. Until they are read, the list has nothing from Shopify to compare with.',
    steps: ['When the button “Read Shopify again” is shown, press it. It only reads Shopify and changes nothing there.', 'When that button is not shown, this server cannot read Shopify.'] },
  diff_stale: { tone: 'warn', title: 'Shopify’s figures may be old or incomplete.',
    why: 'A red message in “Our count against Shopify’s” says which: the figures are old, the last reading failed, or the last reading did not reach every listing. The list under it can be wrong or miss sizes.',
    steps: ['When the button “Read Shopify again” is shown, press it and wait for the new reading. It only reads Shopify and changes nothing there.', 'Do not act on a row while a red message is shown in that section.'] },
  diff_differs: { tone: 'warn', title: 'Our count and Shopify’s differ for some sizes.',
    why: 'The section “Our count against Shopify’s” lists each shoe and size where the quantity Shopify offers is not our Available. Where Shopify shows more, a pair can be sold that we do not have. Where it shows less, we hold pairs that nobody can buy.',
    steps: ['Start with the rows where Shopify shows more. They come first in the list.', 'Read the last column of a row. It says what the difference means and what to do.',
      'When the link “Open this listing on Shopify” is shown on a row, it opens that listing. The quantity is corrected there, not on this page.',
      'Use the filter buttons, the search, and “Download this list as a CSV” to work through the list.'],
    tip: 'This section only shows the differences. Nothing on it changes Shopify or a pair.' },
  unmatched: { tone: 'warn', title: 'Some ordered pairs could not be matched to a shoe and size.',
    why: 'The table “Pairs that could not be matched” lists pairs on orders whose title shows no style code, or whose size has no number that can be read. The “Why” column says which. They are not counted in Committed.',
    steps: ['Remember that Available does not include these pairs: the real number free to sell may be lower for those shoes.',
      'These orders still wait to ship, and they are listed under “Orders to ship”.', 'This table has no button.'] },
  ready: { tone: 'ok', title: 'The ledger counts what orders have reserved.',
    why: 'For each style code and size, On hand less Committed is Available. A pair is Committed from its order until it is scanned out on Scan Out, or until its order is cancelled.',
    steps: ['Read the status at the top: since when orders are recorded, how many wait to be read, and how many pairs are committed.',
      'Type a SKU and press “Look up” to see On hand, Committed and Available for each size.',
      'When lines are shown under “Orders that need a person”, settle them there.',
      'When an order was cancelled, the warehouse presses “Cancelled order” on its line under “Orders to ship”. That releases the order and changes no pair.'],
    tip: 'Scan Out only confirms what is on hand. With 5 pairs On hand and 2 Committed, Available is 3. After those 2 pairs are scanned out, On hand is 3, Committed is 0 and Available is still 3.' },
};

// The tabs this guide knows. The page has none today (`tab` is not passed); another branch adds
// some. On a tab this file does not know, only the page-wide states are answered and everything
// else falls back to `ready`, whose sentences are true of the ledger whatever the tab shows.
export const ORDER_LEDGER_GUIDE_TABS = ['', 'overview'];

/**
 * Which text fits the screen. Order: what the admin is DOING (confirming the start, a cancellation,
 * a button that failed), then a page that is not there, then the two dormant states, then errors,
 * then the SKU that is looked up, then the lists that need a person, then the ordinary state.
 *   s = { tab?, loaded, error, enabled, started, confirm, actError, deskError, lookupError,
 *         lookup: null | { sizes, oversold }, catchupStopped, readingProblem,
 *         exceptions, notes, noOrder, unmatched, otsCancelling, otsSaveError,
 *         diff: { loaded, error, actError, running, never, stale, differ, count, narrowed },   “Our count against Shopify’s”
 *         goat: { loaded, error, actError, running, problem, needs } }                         the GOAT-only cross-check
 * The two sections sit low on the page, so page-level states come first. A section's own text is
 * chosen for what the admin is doing there (a failed button, a narrowed list, a read in progress)
 * and, lower down, for what it found.
 */
export function orderLedgerHelpKey(s = {}) {
  const known = ORDER_LEDGER_GUIDE_TABS.includes(s.tab == null ? '' : String(s.tab));
  if (s.loaded && !s.enabled) return 'off';
  if (known && s.loaded && s.confirm && !s.started) return 'confirm_start';
  if (known && s.otsSaveError) return 'cancel_failed';
  if (known && s.otsCancelling) return 'cancelling';
  if (known && s.actError) return 'act_error';
  const d = s.diff || {}; const g = s.goat || {};
  if (known && d.actError) return 'diff_act_error';
  if (known && g.actError) return 'goat_act_error';
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (!s.enabled) return 'off';
  if (!s.started) return 'not_started';
  if (!known) return 'ready';
  if (s.error) return 'refresh_error';
  if (s.deskError) return 'desk_error';
  if (s.catchupStopped) return 'catchup_stopped';
  if (s.lookupError) return 'lookup_error';
  if (d.error) return 'diff_error';
  if (g.error) return 'goat_error';
  if (s.lookup) return !s.lookup.sizes ? 'lookup_empty' : s.lookup.oversold ? 'oversold' : 'lookup';
  if (g.loaded && g.running) return 'goat_checking';
  if (d.loaded && d.running) return 'diff_reading';
  // Old or missing Shopify figures outrank a narrowed list: the warning must not hide behind a search.
  if (d.loaded && d.narrowed && d.never) return 'diff_never';
  if (d.loaded && d.narrowed && d.stale) return 'diff_stale';
  if (d.loaded && d.narrowed) return d.count ? 'diff_narrowed' : 'diff_no_match';
  if (s.exceptions) return 'exceptions';
  if (s.notes) return 'notes';
  // A check that did not finish outranks its own list: orders can be missing from it.
  if (g.loaded && g.problem) return 'goat_problem';
  if (g.loaded && g.needs) return 'goat_needs';
  if (s.readingProblem) return 'reading_problem';
  if (s.noOrder) return 'no_order';
  if (d.loaded && d.never) return 'diff_never';
  if (d.loaded && d.stale) return 'diff_stale';
  if (d.loaded && d.differ) return 'diff_differs';
  if (s.unmatched) return 'unmatched';
  return 'ready';
}

const P = {
  intro: { sel: '[data-guide="ol-intro"]', hl: 'The line at the top', title: 'This page shows what orders have reserved.', points: ['Each pair on an order is reserved by its style code and size.', 'Nothing on this page changes Shopify or a platform.'] },
  loading: { sel: '[data-testid="ol-loading"]', hl: 'The loading line', title: 'The ledger is being read.', points: ['The status appears here as soon as it is read.'] },
  loadError: { sel: '[data-testid="ol-load-error"]', hl: 'The red message', title: 'The ledger could not be read.', points: ['The message says why.', '“↻ Try again” reads it once more.'] },
  off: { sel: '[data-testid="ol-off"]', hl: 'The red message', title: 'Recording is switched off on this server.', points: ['While it is off, no order is recorded here.'] },
  start: { sel: '[data-testid="ol-start"]', hl: 'The start', title: 'Recording has not started.', points: ['No order is recorded until the start is set.', '“Start recording from now…” asks you to confirm first.', 'After “Yes, start now”, the start is that moment. “Cancel” changes nothing.'] },
  recording: { sel: '[data-guide="ol-recording"]', hl: 'The start time', title: 'Orders are recorded since this time.', points: ['The time is in EST.', 'The lines under it say how many orders wait to be read, when the last catch-up ran, and how many pairs are committed, shipped, released, not matched or waiting for a person.'] },
  catchup: { sel: '[data-testid="ol-catchup-error"]', hl: 'The red message', title: 'The last catch-up stopped.', points: ['The message says why.', 'Orders that changed since the last good run may be missing from the numbers.'] },
  readingProblem: { sel: '[data-guide="ol-reading-problem"]', hl: 'The last reading problem', title: 'An order could not be read.', points: ['This line says what went wrong the last time an order could not be read.', 'The system tries such an order again by itself.'] },
  platforms: { sel: '[data-guide="ol-platforms"]', hl: 'The table of platforms', title: 'One line is one sales channel.', points: ['“Orders” is the number of orders recorded for that channel.', 'The other columns count its pairs: “Reserved”, “Shipped”, “Released”, “Needs a person” and “Not matched”.'] },
  lookup: { sel: '[data-guide="ol-lookup"]', hl: 'The SKU look-up', title: 'Look up one shoe here.', points: ['Type a SKU (style code) and press “Look up”.', 'When sizes are found, the table shows On hand, Committed and Available for each size.', 'When Committed is above zero, it is a button that shows the orders holding those pairs.', 'A red Available below zero means more pairs are ordered than we hold.'] },
  lookupError: { sel: '[data-testid="ol-lookup-error"]', hl: 'The red message', title: 'The look-up failed.', points: ['The message says why.', '“↻ Try again” looks the same SKU up once more.'] },
  actError: { sel: '[data-testid="ol-act-error"]', hl: 'The red message', title: 'The last button did not go through.', points: ['The message says why.', '“OK” puts it away.'] },
  deskError: { sel: '[data-testid="ol-desk-error"]', hl: 'The red message', title: 'These lists could not be read.', points: ['The message says why.', '“↻ Try again” reads them once more.'] },
  need: { sel: '[data-guide="ol-need"]', hl: '“Orders that need a person”', title: 'These lines wait for an admin.', points: ['When lines are shown, each one is a pair on an order, with a sentence that says what happened.', 'Each line has a box for a note. A note is needed before a button can be pressed.',
    'When the button “This pair left: mark it shipped” is shown, it also needs the sticker of the pair that left. It marks that pair Shipped.', '“Close with this note” closes the line and changes no pair.', 'When the card says “There are none.”, nothing waits for you here.'] },
  notes: { sel: '[data-guide="ol-notes"]', hl: '“Notes from Scan Out”', title: 'These notes are for you to read.', points: ['“I have read this” takes a note off the list.'] },
  noOrder: { sel: '[data-guide="ol-no-order-card"]', hl: '“Left with no order”', title: 'Scan-outs that were not tied to an order are listed here.', points: ['When pairs are listed, each line shows the sticker, the shoe, the size, when it was scanned out (time shown in EST), and who scanned it when that name is known.', 'The table shows up to 500 pairs of the last 30 days, the newest first.', 'This card has no button.'] },
  ots: { sel: '[data-guide="ol-ots"]', hl: '“Orders to ship”', title: 'This is the list the warehouse works from.', points: ['It is the same list as the Orders to Ship page.', 'When orders are listed, the one with the earliest ship-by time is first.', 'When the “Cancelled order” button is shown on a line, it releases that order and changes no pair.'] },
  unmatched: { sel: '[data-guide="ol-unmatched"]', hl: '“Pairs that could not be matched”', title: 'Pairs the system could not read are listed here.', points: ['When pairs are listed, the “Why” column says whether the style code or the size could not be read.', 'These pairs are not counted in Committed.', 'The table shows up to 200 pairs, the newest orders first.'] },
  diff: { sel: '[data-testid="ledger-shopify-diff"]', hl: '“Our count against Shopify’s”', title: 'This section compares our Available with Shopify’s quantity.', points: ['It lists each shoe and size where the two are not the same.',
    'It says when Shopify’s quantities were last read. When “Read Shopify again” is shown, it starts a new reading and changes nothing on Shopify.',
    'The filter buttons are “Every difference”, “Shopify shows more”, “Shopify shows less”, “Not on Shopify” and “Only on Shopify”. The number on each is its count of sizes.',
    '“Search” narrows the list by SKU or shoe name. “Download this list as a CSV” saves every row of the filter and search. “Load the list again” compares once more.',
    'The table shows up to 300 rows. The last column says what a row means and what to do.', 'Nothing in this section changes Shopify or a pair.'] },
  diffDormant: { sel: '[data-testid="lsd-dormant"]', hl: 'The red box', title: 'The ledger has not started, and that changes how to read this list.', points: ['Committed is 0 for every shoe until recording has started.', 'The box says which rows may need no fixing because of that, and which rows are real either way.'] },
  goat: { sel: '[data-testid="goat-check"]', hl: '“GOAT orders that Shopify does not have”', title: 'This section checks our GOAT orders against Shopify.', points: ['It reads our GOAT orders of the last 7 days and looks for each one in Shopify.',
    'The first lines say when the last check finished, or that a check is running, and whether this server runs the check.', 'When “Check now” can be pressed, it starts one check on the server.',
    'Under “GOAT orders for a person to look at”, each order has a box for a note and the button “I have looked at this order”. That list shows up to 500 orders, the newest first.',
    'Under “GOAT orders that are fine”, “Show these orders” opens up to 300 of the newest ones, and “Hide these orders” closes them.', 'Nothing in this section changes GOAT, Shopify or a pair.'] },
};

// Where each situation's own text is lit. Every one of these is on the screen in that situation.
const LEADS = {
  confirm_start: [P.start.sel, 'The start'], not_started: [P.start.sel, 'The start'], off: [P.off.sel, 'The red message'],
  loading: [P.loading.sel, 'The loading line'], load_error: [P.loadError.sel, 'The red message'], refresh_error: [P.loadError.sel, 'The red message'],
  cancel_failed: OTS_LEADS.cancel_failed, cancelling: OTS_LEADS.cancelling, act_error: [P.actError.sel, 'The red message'], desk_error: [P.deskError.sel, 'The red message'],
  catchup_stopped: [P.catchup.sel, 'The red message'], lookup_error: [P.lookupError.sel, 'The red message'],
  lookup_empty: ['[data-testid="ol-lookup-empty"]', 'The line under the look-up'], oversold: ['[data-testid="ol-sizes"] .iix-bad', 'An Available below zero'], lookup: ['[data-testid="ol-sizes"]', 'The sizes'],
  exceptions: ['[data-testid="ol-exception"]', 'A line that needs a person'], notes: [P.notes.sel, '“Notes from Scan Out”'], reading_problem: ['[data-guide="ol-queue"]', 'The orders waiting to be read'],
  diff_act_error: ['[data-testid="lsd-act-error"]', 'The red message'], goat_act_error: ['[data-testid="lgc-act-error"]', 'The red message'],
  diff_error: ['[data-testid="lsd-error"]', 'The red message'], goat_error: ['[data-testid="lgc-error"]', 'The red message'],
  goat_checking: ['[data-testid="lgc-status"]', 'The line about the check'], diff_reading: ['[data-testid="lsd-age"]', 'The lines about the reading'],
  diff_no_match: ['[data-testid="lsd-empty"]', 'The line under the search'], diff_narrowed: ['[data-testid="lsd-count"]', 'The line above the table'],
  goat_needs: ['[data-testid="goat-needs"]', 'The GOAT orders for a person to look at'], goat_problem: ['[data-testid="lgc-problem"]', 'The red message'],
  diff_never: ['[data-testid="lsd-age"]', 'The lines about the reading'], diff_stale: ['[data-testid="lsd-age"]', 'The lines about the reading'], diff_differs: ['[data-testid="lsd-totals"]', 'The totals'],
  no_order: ['[data-testid="ol-no-order"]', 'The pairs that left with no order'], unmatched: ['[data-testid="ol-unmatched-table"]', 'The pairs that could not be matched'], ready: [P.intro.sel, 'The line at the top'],
};

export function orderLedgerTour(key) {
  const k = ORDER_LEDGER_HELP[key] ? key : 'ready';
  const O = OTS_PARTS;
  const first = leadPart(...LEADS[k], ORDER_LEDGER_HELP[k]);
  // Before the page is read, and before the start, the lists are not there or empty by design:
  // the tour stops at what is true then.
  const after = k === 'loading' || k === 'load_error' ? [P.intro]
    : k === 'confirm_start' ? [P.intro]
      : k === 'not_started' ? [P.intro, P.lookup, P.diffDormant, P.diff, P.goat]
        : [...(k === 'cancelling' || k === 'cancel_failed' ? [O.form] : []), ...(k === 'act_error' || k === 'desk_error' ? [P.need] : []), ...(k === 'oversold' ? [P.lookup, P.ots] : []), ...(k.startsWith('diff_') ? [P.diff] : []), ...(k.startsWith('goat_') ? [P.goat] : []),
          P.intro, P.loadError, P.off, P.start, P.recording, P.catchup, P.readingProblem, P.platforms, P.lookup, P.lookupError, P.actError, P.deskError, P.need, P.notes, P.noOrder, P.ots,
          O.loadError, O.refreshError, O.saveError, O.done, P.diffDormant, P.diff, P.goat, P.unmatched];
  return [first, ...after.filter((p, i) => p.sel !== first.sel && after.indexOf(p) === i)];
}
