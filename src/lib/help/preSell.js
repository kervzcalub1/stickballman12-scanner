// The "?" guide on the Pre-sell page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `preSellHelpKey(state)` turns what the screen shows into ONE key,
//   `PRE_SELL_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `preSellTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/pre-sell.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This is the page
// `/presell` (src/screens/PreSell.jsx), NOT "Pre-sell Listings". Only the warehouse and the
// admins open it, and both have every button, so no text is split by role. The page's
// dialogs (free, not pre-sell, hold a shoe, put a 1ID on) have no key: their own words are
// the guide there, and an open guide closes when one opens.

export const PRE_SELL_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The page asked the server for the pre-sell shipments and got no list back. The red message says what the server answered.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device, then tell a lead.',
      'Do not scan a pair while no list is shown, because you cannot see what the scan changed.'] },
  loading: { tone: 'ok', title: 'The page is reading the pre-sell shipments.',
    why: 'The list comes from the server. It can take a moment.',
    steps: ['Wait until the shipments appear.'] },
  error: { tone: 'stop', title: 'The last action was not done.',
    why: 'The red message says why a scan, a number, or a button was refused.',
    steps: ['Read the red message.',
      'If it says that no unit was found, check that you scanned the 1ID sticker of the pair, not the barcode of the box, and scan it again.',
      'If it says that the pair is not on a pre-sell shipment, that pair is not held as pre-sell, so it cannot be marked sold here.',
      'If it says that the pair is already marked as sold, already sold, or already shipped, there is nothing more to do for that pair.',
      'If it says that a pair has no 1ID yet, press the chip that starts with “no 1ID” beside the size and put a 1ID on the pair first.',
      'The red message goes away when you scan again, save a different “Sold” number, confirm a free, or press “＋ Hold another shoe”.'] },
  reread_failed: { tone: 'warn', title: 'The list was not read again.',
    why: 'The shipments on the screen are from the last read that worked, so their numbers may be old.',
    steps: ['Press “↻ Try again”.', 'Check the numbers of a shipment again before you free its pairs.'] },
  none: { tone: 'ok', title: 'No pre-sell shipment is listed.',
    why: 'This page lists the pairs that are held as pre-sell. A pair whose status is Sold, Shipped, Probably Sold, or Issue is left out. No other pre-sell pair exists now.',
    steps: ['There is nothing to answer here now.',
      'A shipment appears here when its pairs are ticked “Pre-sell” at receiving.'] },
  work_empty: { tone: 'ok', title: 'Nothing is left to work.',
    why: 'Every held pair on every pre-sell shipment is marked sold. Those shipments are under “Done”.',
    steps: ['Press “Done” to see them.', 'If a sale fell through, open “Done” and lower the number in “Sold” for that size.'] },
  done_empty: { tone: 'ok', title: 'No shipment is under “Done” yet.',
    why: 'A shipment moves under “Done” when every pair it still holds as pre-sell is marked sold. No shipment is like that now.',
    steps: ['Press “To work” to go back to the shipments that still need an answer.'] },
  done: { tone: 'ok', title: 'Every pair on these shipments is marked sold.',
    why: 'These shipments have nothing left to free for listing. Each pair here belongs to an order and waits to leave the warehouse.',
    steps: ['When a pair leaves the warehouse through the Scan Out page, it leaves this page.',
      'If a sale fell through, lower the number in “Sold” for that size and press Enter. The pair is no longer Pre-Sold, it counts in “Remains” again, and the shipment moves back under “To work”.',
      'When a shoe that was sold before it landed is missing from a shipment, press “＋ Hold another shoe” on that shipment and pick the shoe.'] },
  no_id: { tone: 'warn', title: 'Some pairs here have no 1ID yet.',
    why: 'A pre-sell pair can be received without a 1ID sticker. Such a pair cannot be freed for listing until it has one. A pair that an order covers does not need one here.',
    steps: ['First type how many pairs of each size are sold in “Sold”. When you mark more pairs sold, the pairs with no 1ID are counted first, so the number on the “no 1ID” chip can go down.',
      'For a size that still shows the chip, press the chip that starts with “no 1ID”.',
      'In the dialog, stick a pre-printed 1ID on each pair and scan it, one pair at a time. Or press “Print labels instead”, stick the labels on, and confirm that they are on the pairs.',
      'The button that starts with “Free the” frees the whole shipment. It is refused while any pair of the shipment that is not marked sold has no 1ID, so put a 1ID on each of those pairs first.'],
    tip: 'While one of its pairs that is not marked sold has no 1ID, a shipment or a shoe is not freed at all: the dialog shows a red message in place of the button that frees.' },
  ready: { tone: 'ok', title: 'Say how many pairs of each size are sold, then free the rest.',
    why: 'These shipments were sold before they arrived, so their pairs are held back from listing. The warehouse says which pairs an order covers. What is left is freed, and it goes to the PH team on New Inventory.',
    steps: ['For each size, type in “Sold” how many pairs an order covers, then press Enter or leave the box. Those pairs become Pre-Sold.',
      'Or scan the 1ID of one pair in the box at the top, then press “Mark sold” or Enter. That pair becomes Pre-Sold.',
      'When every size of a shipment has its number, press the button that starts with “Free the”. The dialog says how many pairs go, and “Free them” sends them to the PH team on New Inventory.',
      'If one shoe was never pre-sell, press “Not pre-sell” on that shoe. Only the pairs of that shoe that are not marked sold are freed.',
      'If a shoe that was sold before it landed is not in its shipment here, press “＋ Hold another shoe” and pick it.'],
    tip: 'Pairs that are still marked sold are not freed, so set “Sold” for every size before you free. A shipment with no pair marked sold leaves this page when all its pairs are freed.' },
};

/**
 * Which text fits the screen. Order: a first read that failed or is running, then a refused
 * action (the red message), then a later read that failed, then the exact reason nothing is
 * listed, then the tab, then pairs that need a 1ID.
 *   s = { loaded, loadError, error, shipments, view: 'work'|'done', shown, bare }
 */
export function preSellHelpKey(s = {}) {
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.loadError) return 'reread_failed';
  if (!s.shipments) return 'none';
  if (!s.shown) return s.view === 'done' ? 'done_empty' : 'work_empty';
  if (s.view === 'done') return 'done';
  if (s.bare) return 'no_id';
  return 'ready';
}

const P = {
  intro: { sel: '[data-guide="presell-intro"]', hl: 'What this page is for', title: 'These pairs were sold before they arrived.',
    points: ['The pairs here are held back from the listing pages of the PH team.', 'You say how many pairs an order covers, and you free the rest for the PH team.'] },
  error: { sel: '[data-testid="presell-error"]', hl: 'The red message', title: 'This message is about your last action.',
    points: ['It says why the scan, the number, or the button was refused.', 'It stays until your next scan, changed number, or button that frees or holds pairs.'] },
  loadFailed: { sel: '[data-testid="presell-load-failed"]', hl: 'The list was not read', title: 'This message is about reading the list.',
    points: ['“↻ Try again” reads the list once more.', 'The message goes away when a read works.'] },
  loading: { sel: '[data-testid="presell-loading"]', hl: 'Loading…', title: 'The list is on its way.', points: ['The shipments appear here when the server has answered.'] },
  scan: { sel: '.presell-scan', hl: 'The scan box', title: 'This box marks one exact pair as sold.',
    points: ['Scan or type the 1ID of the pair, then press “Mark sold” or Enter.', 'The pair becomes Pre-Sold. It stays held, and it is not freed for listing.',
      'A pair that is not held as pre-sell, or that is already marked sold, gets a red message and is not changed.'] },
  tabs: { sel: '.presell-tabs', hl: 'To work and Done', title: 'These two tabs split the shipments.',
    points: ['“To work” holds the shipments that still have pairs not marked sold.', '“Done” holds the shipments where every held pair is marked sold.', 'The number on each tab counts shipments, not pairs.'] },
  empty: { sel: '[data-testid="presell-empty"]', hl: 'Nothing listed', title: 'This says why no shipment is shown.', points: ['It names the reason, and the tab to open when there is one.'] },
  totals: { sel: '.presell-totals', hl: 'The numbers of one shipment', title: 'This line adds up one shipment.',
    points: ['“arrived” counts the pre-sell pairs of this shipment that are on this page.', '“sold” counts the pairs marked sold, and “to list” counts the rest.',
      'When “with no 1ID” is shown, that many pairs still need a 1ID before they can be freed.', 'A pair whose status is Sold, Shipped, Probably Sold, or Issue is not counted here.'] },
  rows: { sel: '.presell-rows', hl: 'The sizes of one shoe', title: 'One line is one size.',
    points: ['“Arrived” is how many pairs of that size are held here.', 'Type in “Sold” how many of them an order covers, then press Enter or leave the box.',
      'A number above “Arrived” is saved as the “Arrived” number. An empty box saves nothing, and the old number comes back.',
      'Lower the number when a sale falls through. The system picks which pairs stop being Pre-Sold.', '“Remains” is how many pairs are not marked sold. Those are the pairs that freeing sends to listing.'] },
  noId: { sel: '.presell-noid', hl: 'no 1ID', title: 'This chip counts pairs with no 1ID sticker.',
    points: ['It counts only pairs that are not marked sold.', 'Press it to put a 1ID on those pairs: scan a pre-printed sticker onto each, or print labels and confirm that they are on.', 'A pair needs its 1ID before it can be freed for listing.'] },
  notPresell: { sel: '.presell-shoe-act', hl: 'Not pre-sell', title: 'This button frees one shoe only.',
    points: ['Use it when this shoe was ticked “Pre-sell” by mistake.', 'A dialog asks first. “Free this shoe” sends the pairs of this shoe that are not marked sold to the PH team on New Inventory.',
      'When a pair of the shoe that is not marked sold has no 1ID, the dialog says so and frees nothing.', 'The other shoes of the shipment stay as they are.', 'When the shoe has no pair left to free, the button is off.'] },
  actions: { sel: '.presell-actions', hl: 'Free, or hold another shoe', title: 'These buttons are for the whole shipment.',
    points: ['The button that starts with “Free the” frees every pair of the shipment that is not marked sold. A dialog asks first.',
      'Freed pairs stop being pre-sell and go to the PH team on New Inventory. Pairs marked sold stay here.',
      'When no pair is left to free, that button is off.',
      '“＋ Hold another shoe” lists the shoes of this shipment. Pick one, and its pairs that are not Sold, Shipped, Probably Sold, or Issue are held as pre-sell.',
      'Holding a shoe does not take a listing down. If the PH team may have listed that shoe already, tell them.'] },
  doneNote: { sel: '[data-guide="presell-done-note"]', hl: 'Every pair is spoken for', title: 'This shipment has nothing to free.',
    points: ['Its pairs leave through the Scan Out page, like any other pair.', 'Lower a number in “Sold” if a sale falls through.'] },
};

const TOURS = {
  load_error: ['loadFailed', 'intro'],
  loading: ['loading', 'intro'],
  error: ['error', 'scan', 'rows', 'noId', 'actions'],
  reread_failed: ['loadFailed', 'totals', 'rows'],
  none: ['empty', 'scan', 'intro'],
  work_empty: ['empty', 'tabs', 'scan'],
  done_empty: ['empty', 'tabs'],
  done: ['tabs', 'totals', 'rows', 'doneNote', 'actions', 'scan'],
  no_id: ['noId', 'totals', 'rows', 'actions', 'notPresell', 'scan', 'tabs'],
  ready: ['intro', 'scan', 'tabs', 'totals', 'rows', 'notPresell', 'actions'],
};

export function preSellTour(key) {
  return (TOURS[PRE_SELL_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
