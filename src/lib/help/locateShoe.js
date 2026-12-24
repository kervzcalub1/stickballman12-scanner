// The "?" guide on the Locate Shoe page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `locateHelpKey(state)` turns what the screen shows into ONE key,
//   `LOCATE_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `locateTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/locations.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only LOOKS
// pairs up: nothing on it changes a pair, its status, its location or its 1ID sticker.

export const LOCATE_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed the camera button. The camera reads the barcode of one 1ID sticker and then closes.',
    steps: ['Hold the 1ID sticker inside the frame.', 'When the camera reads it, the page searches for that pair and shows where it is.', 'Press the camera button again to close the camera without a scan.'] },
  searching: { tone: 'ok', title: 'The page is searching.',
    why: 'The page is looking for the pairs that match what you scanned or typed.',
    steps: ['Wait a moment. The answer appears by itself.', 'If pairs are shown under the search box now, they are from the search before.'] },
  search_error: { tone: 'stop', title: 'The search did not work.',
    why: 'The red message says which search failed and why. No pair was changed.',
    steps: ['Press “Locate” to search again.', 'If the red message comes back, check the connection of this device.'] },
  sticker_none: { tone: 'warn', title: 'No pair wears the sticker you scanned.',
    why: 'The yellow message says what the system knows about that sticker.',
    steps: ['Read the yellow message.', 'If the sticker is on a pair in your hand, set the pair aside and tell a lead.', 'To look for the shoe another way, type its style code or part of its name and press “Locate”.'] },
  none: { tone: 'ok', title: 'No pair matches the search.',
    why: 'No pair has the words, the style code or the sticker number that you typed.',
    steps: ['Check the spelling, or type the style code.', 'Press “Clear” to go back to the locations.'] },
  capped: { tone: 'warn', title: 'More pairs match than the page shows.',
    why: 'The yellow message says how many pairs are shown. Other pairs match too, and they are not on the screen.',
    steps: ['Type more of the name, or type the style code, and press “Locate”.', 'Do not read the numbers on the screen as all the pairs of that shoe while the yellow message is shown.'] },
  results_many: { tone: 'ok', title: 'The search found more than one shoe.',
    why: 'Each block is one shoe. The line under the name says how many pairs there are and where they are.',
    steps: ['Press a block to open it and see each pair.', 'Each pair has its 1ID number, its size, its status and its location.', 'Press “Clear” to go back to the locations.'] },
  results_one: { tone: 'ok', title: 'The search found one shoe.',
    why: 'The block shows every pair of that shoe that matches, with the location of each pair.',
    steps: ['Read the location at the end of each line. “Unknown location” means nothing on record says where that pair is.', '“Not on hand” means the pair is not counted as stock, for example because it is Sold or Shipped.', 'Press “Clear” to go back to the locations.'] },
  list_error: { tone: 'stop', title: 'The pairs at this location could not be loaded.',
    why: 'The red message says why. This also happens when the page was opened with a location that is not saved any more.',
    steps: ['Press “Try again”.', 'Or press “← All locations” and pick the location from the tiles.'] },
  list_loading: { tone: 'ok', title: 'The pairs at this location are loading.',
    why: 'The page is reading the pairs that are at the location you opened.',
    steps: ['Wait a moment. The pairs appear by themselves.'] },
  list_empty: { tone: 'ok', title: 'No pair is shown for this location.',
    why: 'Either no pair is at this location, or no pair here matches the words you narrowed the list by.',
    steps: ['If you narrowed the list, clear the box “Narrow by sticker, style code or name” and press “Narrow”.', 'Press “← All locations” to go back to the tiles.'] },
  unknown_open: { tone: 'warn', title: 'These pairs have no location on record.',
    why: '“Unknown location” is not a place. It lists the pairs we hold where nothing on record says where they are.',
    steps: ['To find one of these pairs, look for the shoe in the warehouse.', 'When you find it and carry it to its place, scan it on Move Shoe. The pair then gets that location and leaves this list.',
      'A pair also gets its location when it is counted at the Recount.', 'Type in the box and press “Narrow” to look for one shoe in this list.'] },
  unmatched_open: { tone: 'warn', title: 'These pairs have a location that is not in the saved list.',
    why: 'The record of each pair names a place, but that place is not one of the saved locations.',
    steps: ['Tell a lead about these pairs.', 'Scanning a pair on Move Shoe gives it a saved location, and the pair then leaves this list.'] },
  list_narrowed: { tone: 'ok', title: 'The list is narrowed.',
    why: 'Only the pairs at this location that match your words are shown. The line at the top says how many pairs are here in all.',
    steps: ['Clear the box and press “Narrow” to see every pair at this location again.', 'Press “Show more” at the end of the list when it is there. The list shows 100 pairs at a time.'] },
  list: { tone: 'ok', title: 'These are the pairs at this location.',
    why: 'The list shows the pairs we hold that are recorded at the location named at the top.',
    steps: ['Type a sticker number, a style code or part of a name and press “Narrow” to look for one shoe here.', 'Press “Show more” at the end of the list when it is there. The list shows 100 pairs at a time.',
      'Press “← All locations” to go back to the tiles.', 'This page only shows where pairs are. To change the location of a pair, scan it on Move Shoe.'] },
  counts_error: { tone: 'warn', title: 'The number of pairs at each location could not be loaded.',
    why: 'The tiles are shown without their numbers. Searching and opening a location still work.',
    steps: ['Press “Try again” to load the numbers.', 'Or press a tile to open that location.'] },
  start: { tone: 'ok', title: 'Find where a pair is.',
    why: 'This page answers two questions: where the pairs of one shoe are, and which pairs are at one location.',
    steps: ['To find a shoe, scan its 1ID sticker, or type its style code or part of its name, and press “Locate”.', 'To see the pairs at one location, press the tile of that location.',
      'The tile “Unknown location” lists the pairs we hold with no location on record.', 'This page only shows where pairs are. Nothing here changes a pair.'] },
};

const UNKNOWN = '__unknown';
const UNMATCHED = '__none';

/**
 * Which text fits the screen. Order: the camera, then a search in progress or failed, then the
 * search results (they hide the tiles and the open location), then the open location, then the tiles.
 *   s = { camera, searching, error, hasResults, found, shoes, capped, stickerNote,
 *         at, hasList, listError, listCount, narrowed, countsError }
 */
export function locateHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (s.searching) return 'searching';
  if (s.error) return 'search_error';
  if (s.hasResults) {
    if (!s.found) return s.stickerNote ? 'sticker_none' : 'none';
    if (s.capped) return 'capped';
    return s.shoes > 1 ? 'results_many' : 'results_one';
  }
  if (s.at) {
    if (s.listError && !s.hasList) return 'list_error';
    if (!s.hasList) return 'list_loading';
    if (!s.listCount) return 'list_empty';
    if (s.narrowed) return 'list_narrowed';
    if (s.at === UNKNOWN) return 'unknown_open';
    if (s.at === UNMATCHED) return 'unmatched_open';
    return 'list';
  }
  return s.countsError ? 'counts_error' : 'start';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const P = {
  search: { sel: '[data-guide="locate-search"]', hl: 'The search box', title: 'Scan a sticker here, or type words.', points: ['Scan a 1ID sticker, or type a style code or part of a shoe name, and press “Locate”.', 'The camera button uses the camera of the phone to read a sticker.', '“Clear” is shown after a search. It takes the search away and shows the locations again.'] },
  error: { sel: T('locate-error'), hl: 'The red message', title: 'This search did not work.', points: ['The message says which search failed and why.', 'Press “Locate” to search again.'] },
  results: { sel: T('locate-results'), hl: 'What the search found', title: 'Each block is one shoe.', points: ['The line under the name has the style code, the number of pairs and where they are.', 'When there is more than one shoe, press a block to open it.', 'Each pair has its 1ID number, its size, its status and its location.'] },
  tiles: { sel: T('locate-tiles'), hl: 'The locations', title: 'Each tile is one saved location.', points: ['The number on a tile counts the pairs we hold that are recorded at that location.', 'Press a tile to see those pairs.', '“Unknown location” counts the pairs with no location on record. It is not a place.'] },
  listHead: { sel: '.ls-head', hl: 'The open location', title: 'This line names the location that is open.', points: ['The number is how many pairs are in the list.', '“← All locations” goes back to the tiles.'] },
  narrow: { sel: '[data-guide="locate-narrow"]', hl: 'Narrow this list', title: 'This box makes the list shorter.', points: ['Type a sticker number, a style code or part of a name and press “Narrow”.', 'Clear the box and press “Narrow” to see every pair again.'] },
  listError: { sel: T('locate-list-error'), hl: 'The list did not load', title: 'The page could not read this location.', points: ['Press “Try again”, or press “← All locations”.'] },
  list: { sel: '.ls-items', hl: 'The pairs here', title: 'One line is one pair.', points: ['Each line has the shoe, the size, the status, the 1ID number and the style code.', 'Press the photo to see it larger.'] },
  more: { sel: T('locate-more'), hl: 'Show more', title: 'The list shows 100 pairs at a time.', points: ['Press “Show more” to add the next pairs to the list.'] },
};
const SEARCH_KEYS = new Set(['searching', 'search_error', 'sticker_none', 'none', 'capped', 'results_many', 'results_one']);
const LIST_KEYS = new Set(['list_error', 'list_loading', 'list_empty', 'unknown_open', 'unmatched_open', 'list_narrowed', 'list']);

export function locateTour(key) {
  const k = LOCATE_HELP[key] ? key : 'start';
  if (k === 'camera') return [{ sel: '[data-guide="locate-search"]', hl: 'The camera', title: 'The camera reads one sticker.', points: ['Hold the 1ID sticker inside the frame.', 'The page then searches for that pair.', 'Press the camera button again to close the camera.'] }];
  if (SEARCH_KEYS.has(k)) return [P.error, P.results, P.search];
  if (LIST_KEYS.has(k)) return [P.listError, P.listHead, P.narrow, P.list, P.more, P.search];
  return [P.search, P.tiles];
}
