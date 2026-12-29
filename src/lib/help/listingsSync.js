// The "?" guide on Listings & Sync (`/report`: `PHGrid` with no `kind`, in
// src/screens/PHTeam.jsx) - the staff report of every pair and the stores it is listed on.
// Same shape as src/lib/help/newInventory.js, shown by the shared src/components/PageGuide.jsx.
// Pure: no React, no server.
//
// TWO READERS, TWO OBJECTS ("Every situation" lists every key of the object at the mount):
//   LISTINGS_SYNC_HELP       admin and warehouse. They READ the page. No text here tells them
//                            to edit a line - the page gives them no button for it.
//   LISTINGS_SYNC_EDIT_HELP  superadmin, the one account that can edit a line here.
// The warehouse sees no prices and has no "Refresh prices" button, so every text about those
// starts with "When …".
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). tone: 'ok' | 'warn' | 'stop'.

const SHARED = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The page asked for the pairs of the dates at the top and did not get them. The red message says what went wrong. No line is shown, and that does not mean that the list is empty.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check your internet connection and press “↻ Try again” once more.',
      'If it still fails, tell your team lead. Do not treat the list as empty while this message is shown.'] },
  loading: { tone: 'ok', title: 'The list is loading.',
    why: 'The page is reading the pairs for the dates at the top. A whole month can take a moment.',
    steps: ['Wait a moment. The lines appear by themselves.', 'If nothing appears after a while, press “Today” or pick the dates again.'] },
  empty: { tone: 'ok', title: 'There are no pairs for these dates.',
    why: 'The page shows the pairs that were scanned in on the dates at the top. No pair on this report was scanned in on these dates.',
    steps: ['Check the dates at the top.', 'Press Week or Month to see more days, or use the arrows to go to another period.'] },
  empty_search: { tone: 'warn', title: 'Nothing matches the words in the search box.',
    why: 'The search only looks at the lines that are loaded for the dates at the top. It does not search the whole inventory.',
    steps: ['Check the spelling. You can search a shoe name, a SKU or the number of a 1ID sticker (the VIN).', 'Press “Clear” to see every line again.',
      'If the pair was scanned in on other dates, change the dates at the top.'] },
  cut: { tone: 'warn', title: 'There are too many pairs for these dates. Some are hidden.',
    why: 'The page can show a limited number of pairs at one time. It shows the newest pairs and hides the older ones.',
    steps: ['Pick fewer days: press Week or Day.', 'Do not count the lines as the whole list while the red message is shown.'] },
};

export const LISTINGS_SYNC_HELP = {
  ...SHARED,
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something that you pressed did not work. The red message says what went wrong.',
    steps: ['Read the red message.',
      'When it came after “Refresh prices”, the prices may not have been read again. Wait a moment and press the button again.',
      'When it says that there are too many items to refresh, pick fewer days at the top and press the button again.',
      'Press the button again, or change the dates. The message goes away when a step works.'] },
  ready: { tone: 'ok', title: 'This report shows every pair and the stores it is listed on.',
    why: 'One line is one shoe (one SKU) with its sizes, for the pairs that were scanned in on the dates at the top. Your account reads this page. The PH team does the pricing and the listing on its own pages.',
    steps: ['Pick the dates at the top. The page opens on this month.',
      'Use the search box to find a shoe name, a SKU or a 1ID sticker number in these dates.',
      'Look at the small II, AL, SX and SH marks on a line. They show the stores that every pair of the line is on. II is Intelligent Inventory, AL is Alias, SX is StockX and SH is Shopify.',
      'Press a line to open its sizes. Each size shows “Yes”, “No” or “N/A” for each store, the note and a “🕘 History” button. “N/A” is a GOAT only shoe on a store where it is not listed.',
      'The dates, the search box and the button that starts with “Date” change only what you see. They change no pair.'],
    tip: 'Pairs that were bought in a store, old stock that was counted in, and pairs that are still held for a pre-sell order are not on this report.' },
};

export const LISTINGS_SYNC_EDIT_HELP = {
  editing: { tone: 'warn', title: 'You are editing a line. Nothing is saved until you press “Submit”.',
    why: 'The line is open for you only. Nobody else can edit it while you have it open, and you cannot edit a second line at the same time.',
    steps: ['Type the Global indicator for each size. The Final price fills in by itself, and you can type over it.',
      'Tick a store for a size when that size is listed on that store. II is Intelligent Inventory, AL is Alias, SX is StockX and SH is Shopify.',
      'Press “Submit” to save everything on the line. Press “Cancel” to close the line and keep nothing that you typed.'],
    tip: 'If you leave the line open for one hour without touching it, the line closes by itself and what you typed is not saved.' },
  ...SHARED,
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something that you pressed did not work. The red message says what went wrong.',
    steps: ['Read the red message.',
      'If it says that another person is editing the line, wait a moment and press “Edit” again.',
      'If it says that the item was just updated by somebody, your edit was closed and the page reads the list again. Open the line and check it before you edit it again.',
      'When it says that there are too many items to refresh, pick fewer days at the top and press “Refresh prices” again.',
      'Do the step again, or change the dates. The message goes away when a step works.'] },
  ready: { tone: 'ok', title: 'This report shows every pair and the stores it is listed on.',
    why: 'One line is one shoe (one SKU) with its sizes, for the pairs that were scanned in on the dates at the top. The PH team does the daily pricing and listing on its own pages. Your account can also correct a line here.',
    steps: ['Pick the dates at the top. The page opens on this month.',
      'Use the search box to find a shoe name, a SKU or a 1ID sticker number in these dates.',
      'Press a line to open its sizes. Each size shows “Yes”, “No” or “N/A” for each store, the note and a “🕘 History” button. “N/A” is a GOAT only shoe on a store where it is not listed.',
      'To correct a line, press “Edit” on it, change the prices or the ticks, and press “Submit”. A line that says that the pair is sold or shipped has no “Edit” button.'],
    tip: 'Pairs that were bought in a store, old stock that was counted in, and pairs that are still held for a pre-sell order are not on this report.' },
};

export const listingsSyncHelpFor = (canEdit) => (canEdit ? LISTINGS_SYNC_EDIT_HELP : LISTINGS_SYNC_HELP);

/**
 * What the screen shows -> one key.
 * state: { canEdit, loading, loadFailed, error, editing, total, shown, q, cut }
 *   total = lines for the dates · shown = after the search box.
 */
export function listingsSyncHelpKey(s = {}) {
  if (s.canEdit && s.editing) return 'editing';   // what the person is doing wins over everything
  if (s.loadFailed) return 'load_error';
  if (s.error) return 'error';
  if (s.loading) return 'loading';
  if (!s.shown) {                                  // an empty list: say exactly why
    if (s.total && s.q) return 'empty_search';
    return 'empty';
  }
  if (s.cut) return 'cut';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const LINE = '.ph-table tbody tr.ph-trow, .ph-cards .ph-card';
const EDITING = '.ph-table tr.ph-trow.ph-editing, .ph-cards .ph-card.editing';
const SIZES = '.ph-sizetable, .ph-sizedetail';

// Parts of the page every reader has. Each is shown only when it is on the screen.
const P = {
  dates: { sel: '.cal-modes', hl: 'Day, Week, Month', title: 'These buttons pick the dates.', points: ['The page shows the pairs that were scanned in on these dates.', 'The arrows move one day, one week or one month. “Today” jumps back to today.', 'The dates are days in EST (New York time).'] },
  search: { sel: '.ph-search', hl: 'The search box', title: 'Search a shoe name, a SKU or a 1ID sticker number.', points: ['The search looks only at the lines that are loaded for the dates at the top.', 'To find a pair from other dates, change the dates first.'] },
  cut: { sel: '.app > .error[role="alert"]', hl: 'The message', title: 'Some pairs are hidden.', points: ['There are too many pairs for these dates. The page shows the newest ones.', 'Pick fewer days to see everything.'] },
  line: { sel: LINE, hl: 'One line', title: 'One line is one shoe with its sizes.', points: ['Press the line to open its sizes and the stores of each size.', 'The small II, AL, SX and SH marks show the stores that every pair of the line is on.', 'A mark with two numbers, such as 1/2, means that only some pairs of the line are on that store.'] },
  sizes: { sel: SIZES, hl: 'The sizes of an open line', title: 'Every size has its own stores.', points: ['“Yes” means that the size is ticked as listed on that store. “No” means that it is not.', '“N/A” means that the shoe is GOAT only. It is listed on Alias and on no other store.', 'A size with several pairs can show two numbers, such as 1/2, when only some of its pairs are ticked.', '“🕘 History” shows what was changed on the pairs of that size, and by whom.'] },
};
const VIEW = {
  refresh: { sel: '.ph-gi-refresh-btn', hl: 'Refresh prices', title: 'This button reads the prices again from Alias.', points: ['It reads the Global indicator again for the pairs of these dates and works out the Final price again.', 'It changes the prices that are saved on those pairs, so press it only when you mean to.', 'It refuses more than 2,000 pairs at one time. Pick fewer days first.'] },
};
const EDIT = {
  actions: { sel: '[data-guide="line-actions"]', hl: 'The buttons of a line', title: 'These buttons work on the whole line.', points: ['“Edit” opens the line so that you can type prices and tick the stores. Nobody else can edit it while you do.', 'When the line has a “Remove…” button, it deletes pairs that are not really there and files them under Deleted.'] },
  locked: { sel: '.presence-badge', hl: 'Another person is editing', title: 'Somebody else has this line open.', points: ['The name is the person who is editing the line right now.', 'You cannot edit it until they press “Submit” or “Cancel”. Wait a moment. The “Edit” button comes back by itself.'] },
  refresh: { sel: '.ph-gi-refresh-btn', hl: 'Refresh prices', title: 'This button reads the prices again from Alias.', points: ['It reads the Global indicator again for the pairs of these dates and works out the Final price again.', 'It refuses more than 2,000 pairs at one time. Pick fewer days first.', 'While a line is open for editing, the button only tells you to finish or cancel your edit first.'] },
};

const LOAD_ERROR = [
  { sel: T('ph-load-failed'), hl: 'The list was not loaded', title: 'The list was not loaded.', points: ['Press “↻ Try again” to read the list again.', 'No line is shown until the list loads. That does not mean that the list is empty.'] },
  { sel: T('ph-error'), hl: 'The message', title: 'The red message says what went wrong.', points: ['If it stays after “↻ Try again”, tell your team lead what it says.'] },
];
const TOURS = {
  load_error: LOAD_ERROR,
  loading: [{ sel: T('ph-loading'), hl: 'Loading…', title: 'The list is loading.', points: ['Wait a moment. The lines appear by themselves.'] }],
  empty: [{ sel: T('ph-empty'), hl: 'The message', title: 'There are no pairs for these dates.', points: ['The page shows only the pairs that were scanned in on the dates at the top.', 'Press Week or Month, or use the arrows, to look at other dates.'] }, P.dates],
  empty_search: [{ sel: P.search.sel, hl: 'The search box', title: 'Nothing matches these words.', points: ['Check the spelling, or press “Clear”.', 'The search looks only at the lines for the dates at the top.'] }, P.dates],
  cut: [P.cut, P.dates],
  ready: [],
};
const VIEW_TOURS = {
  ...TOURS,
  error: [{ sel: T('ph-error'), hl: 'The message', title: 'Read the red message.', points: ['It says what went wrong.', 'When it came after “Refresh prices”, wait a moment and press the button again.'] }],
};
const EDIT_TOURS = {
  ...TOURS,
  editing: [
    { sel: EDITING, hl: 'The line you are editing', title: 'This line is open for you only.', points: ['Nobody else can edit it now.', 'Nothing is saved until you press “Submit”.'] },
    { sel: SIZES, hl: 'The sizes', title: 'Every size has its own price and its own stores.', points: ['Type the Global indicator for each size. The Final price fills in by itself, and you can type over it.', 'Tick II, AL, SX or SH for a size when that size is listed on that store.', 'N/A means that the shoe is GOAT only. It is listed on Alias and on no other store.'] },
    { sel: `${EDITING} .ph-edit-actions`, hl: 'Submit and Cancel', title: 'Save the line, or close it.', points: ['Press “Submit” to save every size.', 'Press “Cancel” to close the line. What you typed is not saved.'] },
  ],
  error: [{ sel: T('ph-error'), hl: 'The message', title: 'Read the red message.', points: ['It says what went wrong.', 'If another person is editing the line, wait a moment and press “Edit” again.'] }],
};
const BLOCKING = new Set(['editing', 'load_error', 'error', 'loading']);   // the tour stays on the one thing to do

/**
 * The walkthrough for a situation: its own steps, then the parts of the page not yet covered.
 * `canEdit` picks the reader: the same key has different steps for a reader and for an editor.
 */
export function listingsSyncTour(key, canEdit = false) {
  const help = listingsSyncHelpFor(canEdit);
  const k = help[key] ? key : 'ready';
  const own = (canEdit ? EDIT_TOURS : VIEW_TOURS)[k] || [];
  if (BLOCKING.has(k)) return own;
  const rest = canEdit ? [P.dates, P.search, P.cut, P.line, EDIT.actions, EDIT.locked, P.sizes, EDIT.refresh] : [P.dates, P.search, P.cut, P.line, P.sizes, VIEW.refresh];
  const seen = new Set(own.map((st) => st.sel));
  return [...own, ...rest.filter((st) => !seen.has(st.sel))];
}
