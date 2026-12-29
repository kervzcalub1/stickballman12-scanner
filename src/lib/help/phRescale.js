// The "?" guide on PH Rescale Stock (`PHGrid kind='rescale'` in src/screens/PHTeam.jsx): the
// worklist of pairs the warehouse re-scanned, which PH lists again and then marks
// "✓ Restocked". Same shape as src/lib/help/newInventory.js, shown by the shared
// src/components/PageGuide.jsx. Pure: no React, no server.
//
// ONE READER: the page is reached only through the PH app (PH team, or a superadmin in the PH
// workspace), and both can edit. Keep it in step with docs/context/rescale.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): it says what is true,
// what to press, and what happens to the line after that. tone: 'ok' | 'warn' | 'stop'.

export const PH_RESCALE_HELP = {
  editing: { tone: 'warn', title: 'You are editing a line. Nothing is saved until you press “Submit”.',
    why: 'The line is open for you only. Nobody else can edit it while you have it open, and you cannot edit a second line at the same time.',
    steps: ['Type the Global indicator for each size. The Global indicator is the market price of that size on Alias. The Final price fills in by itself, and you can type over it.',
      'After you list a size on a store, tick that store for that size. II is Intelligent Inventory, AL is Alias, SX is StockX and SH is Shopify.',
      'Press “Submit” to save everything on the line. Press “Cancel” to close the line and keep nothing that you typed.',
      'After “Submit” the line stays on this list. It leaves the list only when you press “✓ Restocked” on it.'],
    tip: 'If you leave the line open for one hour without touching it, the line closes by itself and what you typed is not saved.' },
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The page asked for the pairs of the dates at the top and did not get them. The red message says what went wrong. No line is shown, and that does not mean that the list is empty.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check your internet connection and press “↻ Try again” once more.',
      'If it still fails, tell your team lead. Do not treat the list as empty while this message is shown.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something that you pressed did not work. The red message says what went wrong.',
    steps: ['Read the red message.',
      'If it says that another person is editing the line, wait a moment and press “Edit” again.',
      'If it says that the item was just updated by somebody, your edit was closed and the page reads the list again. Open the line and check it before you edit it again.',
      'If the message came after you pressed “✓ Restocked”, the line is still on the list. Check the line, then press “✓ Restocked” again.',
      'Do the step again, or change the dates. The message goes away when a step works.'] },
  loading: { tone: 'ok', title: 'The list is loading.',
    why: 'The page is reading the pairs for the dates at the top.',
    steps: ['Wait a moment. The lines appear by themselves.', 'If nothing appears after a while, press “Today” or pick the dates again.'] },
  empty: { tone: 'ok', title: 'There is no pair to list again for these dates.',
    why: 'This list shows the pairs that the warehouse re-scanned on the dates at the top and that nobody has marked as restocked yet. There is none for these dates.',
    steps: ['Check the dates at the top. Day shows one day only.',
      'Press Week or Month to see more days, or use the arrows to go to another day.',
      'The “Restock” number on the PH home counts the pairs of every date. This list shows only the dates that are picked at the top.',
      'A re-scanned pair that has no box, that waits for a box swap, that is held by an inbound issue or that is on the waitlist is not shown on this list. It is not lost.'] },
  empty_search: { tone: 'warn', title: 'Nothing matches the words in the search box.',
    why: 'The search only looks at the lines that are loaded for the dates at the top. It does not search the whole inventory.',
    steps: ['Check the spelling. You can search a shoe name, a SKU or the number of a 1ID sticker (the VIN).', 'Press “Clear” to see every line again.',
      'If the pair was re-scanned on another day, change the dates at the top.'] },
  fixed: { tone: 'warn', title: 'The warehouse corrected the record of some pairs. Move their listings.',
    why: 'At the rescale the warehouse scanned the barcode on the box, and the box was a different shoe or a different size from our record. The warehouse corrected the record. The box “Record fixed at rescale” lists each of these pairs.',
    steps: ['Read each line of the box. It shows the 1ID of the pair, what the record said before, and what it says now.',
      'When a line says “was listed under the old one”, take one pair off the old shoe or size on the platforms.',
      'List the pair under the shoe and the size that the record says now. Find its line in the list below, press “Edit”, set the prices and tick the stores, then press “Submit”.',
      'When a line says “different shoe: check the cost”, the cost on file is the cost of the old shoe. Check the cost of that pair.',
      'Press “✓ Restocked” on the line of the pair in the list below when it is listed. The pair then leaves the box and the list.'],
    tip: 'There is nothing to investigate here. The warehouse had the box in its hands.' },
  cut: { tone: 'warn', title: 'There are too many pairs for these dates. Some are hidden.',
    why: 'The page can show a limited number of pairs at one time. It shows the newest pairs and hides the older ones.',
    steps: ['Pick fewer days: press Week or Day.', 'Do not count the lines as the whole list while the red message is shown.'] },
  closed: { tone: 'warn', title: 'A line on this list says that its pairs are sold or shipped.',
    why: 'These pairs were sold or shipped after the warehouse re-scanned them and before anybody pressed “✓ Restocked”. Nothing is listed for a sold or shipped pair, so that line has no “Edit” button. It stays on this list until somebody takes it off.',
    steps: ['Find the line that says “Sold — nothing to list” or “Shipped — nothing to list”.',
      'Press “✓ Restocked” on that line. The line leaves this list. The pair stays sold or shipped, and nothing changes on any platform.',
      'The other lines are pairs to list again. Press “Edit” on such a line, set the prices, tick the stores and press “Submit”. Then press “✓ Restocked” on it.'],
    tip: 'A re-scanned pair that has no box, that waits for a box swap, that is held by an inbound issue or that is on the waitlist is not shown on this list. It is not lost.' },
  ready: { tone: 'ok', title: 'These pairs were re-scanned by the warehouse. List them again.',
    why: 'The warehouse re-scans a pair on its Rescale Stock page when it has the pair in its hands again, for example after a return or a recount. Each pair then waits on this list until you say that it is listed again. One line is one shoe (one SKU) with its sizes.',
    steps: ['Press a line to open its sizes.',
      'Press “Edit”. Type the Global indicator for each size, and check the Final price.',
      'List each size on the stores. Then tick II, AL, SX and SH for that size, and press “Submit”.',
      'Press “✓ Restocked” on the line. Every pair of the line leaves this list. The prices and the ticks that you saved stay on the pairs.',
      '“✓ Restocked” does not ask first, it changes nothing on any platform, and this page has no undo for it. Press it only when the line is really listed.'],
    tip: 'The page opens on one day. A pair that was re-scanned on another day is on that day: press Week or Month, or use the arrows. A re-scanned pair that has no box, that waits for a box swap, that is held by an inbound issue or that is on the waitlist is not shown on this list. It is not lost.' },
};

/**
 * What the screen shows -> one key of PH_RESCALE_HELP.
 * state: { loading, loadFailed, error, editing, total, shown, q, cut, fixed, closed }
 *   total = lines for the dates · shown = after the search box · fixed = pairs in the
 *   "Record fixed at rescale" box.
 */
export function phRescaleHelpKey(s = {}) {
  if (s.editing) return 'editing';          // what the person is doing wins over everything
  if (s.loadFailed) return 'load_error';
  if (s.error) return 'error';
  if (s.loading) return 'loading';
  if (!s.shown) {                            // an empty list: say exactly why
    if (s.total && s.q) return 'empty_search';
    return 'empty';
  }
  if (s.fixed) return 'fixed';
  if (s.cut) return 'cut';
  if (s.closed) return 'closed';             // a sold / shipped line: `ready` would say to press Edit on it
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const LINE = '.ph-table tbody tr.ph-trow, .ph-cards .ph-card';
const EDITING = '.ph-table tr.ph-trow.ph-editing, .ph-cards .ph-card.editing';
const SIZES = '.ph-sizetable, .ph-sizedetail';

// Parts of the page. Each is shown only when it is on the screen.
const P = {
  dates: { sel: '.cal-modes', hl: 'Day, Week, Month', title: 'These buttons pick the dates.', points: ['The page shows the pairs that the warehouse re-scanned on these dates.', 'The arrows move one day, one week or one month. “Today” jumps back to today.', 'The dates are days in EST (New York time).'] },
  search: { sel: '.ph-search', hl: 'The search box', title: 'Search a shoe name, a SKU or a 1ID sticker number.', points: ['The search looks only at the lines that are loaded for the dates at the top.', 'To find a pair from another day, change the dates first.'] },
  fixed: { sel: '[data-rescale-fixed]', hl: 'Record fixed at rescale', title: 'The warehouse corrected these pairs from the box.', points: ['Each line is one pair: its 1ID, what the record said before, and what it says now.', 'Move the listing from the old shoe or size to the new one on the platforms.', 'The line leaves this box when you press “✓ Restocked” on the line of that pair in the list below.'] },
  cut: { sel: '.app > .error[role="alert"]', hl: 'The message', title: 'Some pairs are hidden.', points: ['There are too many pairs for these dates. The page shows the newest ones.', 'Pick fewer days to see everything.'] },
  line: { sel: LINE, hl: 'One line', title: 'One line is one shoe with its sizes.', points: ['Press the line to open its sizes, prices and stores.', 'Press the shoe name to copy the name. Press the SKU to copy the SKU.', 'The small II, AL, SX and SH marks show the stores that every pair of the line is on.'] },
  actions: { sel: '[data-guide="line-actions"]', hl: 'The buttons of a line', title: 'These buttons work on the whole line.', points: ['“Edit” opens the line so that you can type prices and tick the stores. Nobody else can edit it while you do.', '“✓ Restocked” takes every pair of the line off this list. It does not ask first, and it changes nothing on any platform.', 'When the line has a “Remove…” button, it deletes pairs that are not really there and files them under Deleted.'] },
  closed: { sel: '[data-guide="line-closed"]', hl: 'A sold line', title: 'This line says that its pairs are sold or shipped.', points: ['There is nothing to list, so the line has no “Edit” button.', 'Press “✓ Restocked” to take the line off this list.'] },
  locked: { sel: '.presence-badge', hl: 'Another person is editing', title: 'Somebody else has this line open.', points: ['The name is the person who is editing the line right now.', 'You cannot edit it until they press “Submit” or “Cancel”. Wait a moment. The “Edit” button comes back by itself.'] },
  goat: { sel: '.goat-chip', hl: 'GOAT only', title: 'This button marks the whole line as GOAT only.', points: ['A GOAT only shoe is listed on Alias and on no other store. II, SX and SH then show N/A for it.', 'Pressing it is saved at once for every pair of the line. It does not wait for “Submit”.', 'Press it again to switch it off.', 'When pairs joined the line while the page was open, the page asks before it changes them.'] },
  refresh: { sel: '.ph-gi-refresh-btn', hl: 'Refresh prices', title: 'This button reads the prices again from Alias.', points: ['It reads the Global indicator again for the pairs of these dates and works out the Final price again.', 'While a line is open for editing, the button only tells you to finish or cancel your edit first.'] },
};

const TOURS = () => ({
  editing: [
    { sel: EDITING, hl: 'The line you are editing', title: 'This line is open for you only.', points: ['Nobody else can edit it now.', 'Nothing is saved until you press “Submit”.'] },
    { sel: SIZES, hl: 'The sizes', title: 'Every size has its own price and its own stores.', points: ['Type the Global indicator for each size. The Final price fills in by itself, and you can type over it.', 'Tick II, AL, SX or SH for a size after you list that size on that store.', 'When the line has more than one size, “All” ticks a store for every size at once.', 'N/A means that the shoe is GOAT only. It is listed on Alias and on no other store.'] },
    { sel: `${EDITING} .ph-edit-actions`, hl: 'Submit and Cancel', title: 'Save the line, or close it.', points: ['Press “Submit” to save every size. The line stays on this list.', 'Press “Cancel” to close the line. What you typed is not saved.', 'After “Submit”, press “✓ Restocked” on the line when its pairs are listed again.'] },
  ],
  load_error: [
    { sel: T('ph-load-failed'), hl: 'The list was not loaded', title: 'The list was not loaded.', points: ['Press “↻ Try again” to read the list again.', 'No line is shown until the list loads. That does not mean that the list is empty.'] },
    { sel: T('ph-error'), hl: 'The message', title: 'The red message says what went wrong.', points: ['If it stays after “↻ Try again”, tell your team lead what it says.'] },
  ],
  error: [
    { sel: T('ph-error'), hl: 'The message', title: 'Read the red message.', points: ['It says what went wrong.', 'If another person is editing the line, wait a moment and press “Edit” again.', 'If it came after “✓ Restocked”, the line is still on the list. Press “✓ Restocked” again.'] },
  ],
  loading: [
    { sel: T('ph-loading'), hl: 'Loading…', title: 'The list is loading.', points: ['Wait a moment. The lines appear by themselves.'] },
  ],
  empty: [{ sel: T('ph-empty'), hl: 'The message', title: 'There is no pair to list again for these dates.', points: ['The list shows only the pairs that were re-scanned on the dates at the top.', 'Press Week or Month, or use the arrows, to look at other days.'] }, P.dates],
  empty_search: [
    { sel: P.search.sel, hl: 'The search box', title: 'Nothing matches these words.', points: ['Check the spelling, or press “Clear”.', 'The search looks only at the lines for the dates at the top.'] },
    P.dates,
  ],
  fixed: [P.fixed],
  cut: [P.cut, P.dates],
  closed: [P.closed],
  ready: [],
});
// What follows a situation's own steps: the rest of the page, top to bottom.
const REST = ['dates', 'search', 'fixed', 'cut', 'line', 'actions', 'closed', 'locked', 'goat', 'refresh'];
const BLOCKING = new Set(['editing', 'load_error', 'error', 'loading']);   // the tour stays on the one thing to do

/** The walkthrough for a situation: its own steps, then the parts of the page not yet covered. */
export function phRescaleTour(key) {
  const k = PH_RESCALE_HELP[key] ? key : 'ready';
  const own = TOURS()[k] || [];
  if (BLOCKING.has(k)) return own;
  const seen = new Set(own.map((st) => st.sel));
  return [...own, ...REST.map((p) => P[p]).filter((st) => !seen.has(st.sel))];
}
