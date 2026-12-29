// The "?" guide on PH New Inventory (owner, 2026-12-25: a "?" on every page, "just like what
// we did for recount page … adaptive to every scenario found on the screen"). Same shape as
// src/lib/recountHelp.js, shown by the shared src/components/PageGuide.jsx:
//   `newInvHelpKey(state)` turns what the screen shows into ONE key,
//   `NEW_INV_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `newInvTour(key)` is the walkthrough: each step lights one part of the screen. A step whose
//   part is not on the screen is skipped, so the tour only talks about what is really there.
// Pure: no React, no server. Keep it in step with docs/context/ph-report.md when the page changes.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): it says what is true,
// what to press, and what happens to the line after that. tone: 'ok' | 'warn' | 'stop'.

export const NEW_INV_HELP = {
  loading: { tone: 'ok', title: 'The list is loading.',
    why: 'The page is reading the pairs for the dates at the top.',
    steps: ['Wait a moment. The lines appear by themselves.', 'If nothing appears after a while, press “Today” or pick the dates again.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something you asked for did not work. The red message says what went wrong. Nothing was saved by that action.',
    steps: ['Read the red message.', 'If it says that another person is editing the line, wait a moment and press Edit again.',
      'If it says that the line changed, the page has read the line again. Open the line and check it before you edit it again.',
      'If the list says “The list was not loaded.”, press “↻ Try again”. If the message stays, tell your team lead.'] },
  editing: { tone: 'warn', title: 'You are editing a line. Nothing is saved until you press Submit.',
    why: 'The line is open for you only. Nobody else can edit it while you have it open, and you cannot edit a second line at the same time.',
    steps: ['Type the Global indicator for each size. The Global indicator is the market price of that size on Alias. The Final price fills in by itself, and you can type over it.',
      'After you list a size on a store, tick that store for that size. II is Intelligent Inventory, AL is Alias, SX is StockX and SH is Shopify.',
      'Press Submit to save everything on the line. Press Cancel to close the line and keep nothing that you typed.',
      'After Submit, the line moves to In-Progress when some stores are ticked, and to Done when every store is ticked for every size.'],
    tip: 'If you leave the line open for one hour without touching it, the line closes by itself and what you typed is not saved.' },
  empty_range: { tone: 'ok', title: 'There are no pairs for these dates.',
    why: 'The warehouse received no pairs on the dates that are picked at the top, or the pairs are not for listing.',
    steps: ['Check the dates at the top.', 'Press “Today”, or pick Week or Month to see more days.', 'Press Custom to pick a first day and a last day yourself.'] },
  no_tab: { tone: 'warn', title: 'No status is picked, so no line is shown.',
    why: 'The page shows only the lines of the statuses that are switched on. Every status is switched off now.',
    steps: ['Press Pending to see the lines that are not listed yet.', 'You can switch on more than one status at the same time.'] },
  empty_filters: { tone: 'warn', title: 'No line matches the filters.',
    why: 'A “Still missing” button or a Supplier is picked, and no line of the picked status matches it. The lines are not lost.',
    steps: ['Press “Clear filters” to see every line again.', 'Or switch on another status. The number on each button shows how many lines match.',
      'If you were checking for missed input, this is the good result: nothing that you picked is missing.'] },
  empty_search: { tone: 'warn', title: 'Nothing matches the words in the search box.',
    why: 'The search only looks at the lines that are loaded for the dates at the top and that pass the status and the filters. It does not search the whole inventory.',
    steps: ['Check the spelling. You can search a shoe name, a SKU or the number of a 1ID sticker (the VIN).', 'Press Clear to see every line again.',
      'If the pair was received on another day, change the dates at the top.', 'If the pair is listed already, switch on In-Progress or Done.'] },
  empty_tab: { tone: 'ok', title: 'There is no line with this status for these dates.',
    why: 'Pairs were received on these dates, but none of them has the status that is switched on.',
    steps: ['Look at the number on each status button. It shows how many lines that status has.', 'Press a status that has a number above 0.',
      'If Pending shows 0, every pair for these dates is listed or is being listed.'] },
  pulled: { tone: 'stop', title: 'Some pairs must be taken off the platforms.',
    why: 'These pairs were listed, and after that they were removed from inventory or marked not sellable. The platforms still offer them, so a buyer can still order a pair that we cannot ship.',
    steps: ['Read each line in the red box. It shows the SKU, the size, how many pairs, and the platforms the pair was listed on.',
      'Go to each platform that is named and lower the quantity of that size by the red number.',
      'After you have done that on every platform, press “✓ Delisted”. The line leaves the red box.',
      'Pressing “✓ Delisted” changes nothing on any platform. You must lower the quantity yourself first.',
      'If you do not see the “✓ Delisted” button, your account cannot edit this page. Ask a PH team member to do these steps.'] },
  cut: { tone: 'warn', title: 'There are too many pairs for these dates. Some are hidden.',
    why: 'The page can show a limited number of pairs at one time. It shows the newest pairs and hides the older ones.',
    steps: ['Pick fewer days: press Week or Day, or press Custom and pick a shorter range.', 'Do not count the lines as the whole list while the red message is shown.'] },
  filtered: { tone: 'warn', title: 'A filter is on. You do not see every line.',
    why: 'A “Still missing” button or a Supplier is picked. The page shows only the lines that match. The other lines are hidden, not lost.',
    steps: ['A line is shown when at least one of its sizes is missing what you picked.',
      'When several “Still missing” buttons are on, a line is shown when it is missing any one of them.',
      'Open a line and fill in what is missing. After you press Submit, the line leaves this view when nothing that you picked is missing any more.',
      'Press “Clear filters” to see every line again.'],
    tip: 'When a “Still missing” button shows 0, nothing in this view is missing that thing.' },
  view_only: { tone: 'ok', title: 'You can look at this page, but you cannot edit it.',
    why: 'Only the PH team edits prices and listing ticks. Your account can read the page.',
    steps: ['Pick the dates and the status to choose which lines you see.', 'Press a line to open its sizes.', 'Use the search box and the filters to find a line. The dates, the status buttons, the filters and the search box change only what you see.'] },
  waitlist_tab: { tone: 'ok', title: 'These pairs are on the waitlist. They are held off listing.',
    why: 'Somebody put these sizes on hold, usually because the price is too low right now. A held line cannot be edited.',
    steps: ['The line shows the date when the pair comes back.', 'On that date the pair goes back to Pending by itself, and a Telegram message is sent.',
      'Press “▶ Release now” to put the pair back on Pending today. After that you can list it.'],
    tip: 'The waitlist shows every held pair, whatever dates are picked at the top.' },
  rescale_tab: { tone: 'ok', title: 'These lines have a rescale count that is ready.',
    why: 'You asked the warehouse to count these shoes on the shelf. The warehouse has counted them, and the line shows their count next to yours.',
    steps: ['Press the line to open it.', 'Compare the count on file with the count from the warehouse, size by size.',
      'Fix the quantity on each platform so that it matches the shelf.', 'Press “✓ Rescale done” when the platforms are right. The line then leaves this status.'] },
  done_tab: { tone: 'ok', title: 'These lines are done.',
    why: 'Every size on these lines is ticked for every store it must be on, or the pair was sold or shipped.',
    steps: ['Press a line to see its prices and its stores.', 'A sold or shipped pair cannot be edited. The line says “Sold”.',
      'Press Edit on another line if a price or a store must be corrected. Press Submit to save.'] },
  in_progress_tab: { tone: 'ok', title: 'These lines are partly listed.',
    why: 'At least one store is ticked on these lines, but not every store for every size.',
    steps: ['Press a line to see which sizes and which stores still say No.', 'List the missing ones. Then press Edit, tick them and press Submit.',
      'The line moves to Done when every store is ticked for every size.'],
    tip: 'The “Still missing” buttons show which store is missing on how many lines.' },
  ready: { tone: 'ok', title: 'These are the pairs that wait to be listed.',
    why: 'This page shows the pairs for listing that the warehouse received on the dates at the top. One line is one shoe (one SKU) with its sizes. Pending means that the line is on no store yet.',
    steps: ['Press a line to open its sizes.', 'Press Edit. Type the Global indicator for each size, and check the Final price.',
      'List each size on the stores. Then tick II, AL, SX and SH for that size.', 'Press Submit. The line moves to In-Progress or to Done.',
      'When you finish, use the “Still missing” buttons to check that you missed nothing.'] },
};

// ---- one help object PER READER -------------------------------------------------------------
// "Every situation" in the guide lists EVERY key of the object passed to the mount, so a reader
// can open any text in it. A reader who cannot edit (`canEdit` false in PHGrid) must not be able
// to open a text that tells them to press Edit, Submit, Rescale, Waitlist, Release or Remove:
// they get NEW_INV_VIEW_HELP - only the keys `newInvHelpKey` can return for them, with the
// lines about those buttons reworded. An editor gets every key except `view_only`.
// (2026-12-28 EST: today only the PH team and a superadmin reach New Inventory, and both can
// edit - the reader's object is there so that a read-only account never gets the editor's texts.)
const VIEW_KEYS = ['loading', 'error', 'empty_range', 'no_tab', 'empty_filters', 'empty_search', 'empty_tab', 'pulled', 'cut', 'filtered', 'view_only'];
const VIEW_TEXT = {
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something that the page asked for did not work. The red message says what went wrong.',
    steps: ['Read the red message.', 'If the list says “The list was not loaded.”, press “↻ Try again”.', 'If the message stays, tell your team lead what it says.'] },
  pulled: { tone: 'stop', title: 'Some pairs must be taken off the platforms.',
    why: 'These pairs were listed, and after that they were removed from inventory or marked not sellable. The platforms still offer them, so a buyer can still order a pair that we cannot ship.',
    steps: ['Read each line in the red box. It shows the SKU, the size, how many pairs, and the platforms the pair was listed on.',
      'Taking the pairs off the platforms and marking them as delisted is the job of the PH team. Your account cannot do it on this page.',
      'Tell a PH team member that the red box has lines.'] },
  filtered: { tone: 'warn', title: 'A filter is on. You do not see every line.',
    why: 'A “Still missing” button or a Supplier is picked. The page shows only the lines that match. The other lines are hidden, not lost.',
    steps: ['A line is shown when at least one of its sizes is missing what you picked.',
      'When several “Still missing” buttons are on, a line is shown when it is missing any one of them.',
      'Press “Clear filters” to see every line again.'],
    tip: 'When a “Still missing” button shows 0, nothing in this view is missing that thing.' },
};
export const NEW_INV_VIEW_HELP = Object.fromEntries(VIEW_KEYS.map((k) => [k, VIEW_TEXT[k] || NEW_INV_HELP[k]]));
export const NEW_INV_EDIT_HELP = Object.fromEntries(Object.entries(NEW_INV_HELP).filter(([k]) => k !== 'view_only'));
/** The help object for the mount: `canEdit` is PHGrid's own flag. */
export const newInvHelpFor = (canEdit) => (canEdit ? NEW_INV_EDIT_HELP : NEW_INV_VIEW_HELP);

const only = (tabs, k) => tabs.length === 1 && tabs[0] === k;

/**
 * What the screen shows -> one key of NEW_INV_HELP.
 * state: { loading, error, editing, total, tabs: [keys switched on], inTabs, afterFilters, shown,
 *          q, narrowed, pulled, cut, canEdit }
 *   total = lines for the dates · inTabs = after the status tabs · afterFilters = after Supplier
 *   and Still missing · shown = after the search box too.
 */
export function newInvHelpKey(s = {}) {
  const tabs = s.tabs || [];
  if (s.editing) return 'editing';          // what the person is doing wins over everything
  if (s.error) return 'error';
  if (s.loading) return 'loading';
  if (!s.shown) {                            // an empty list: say exactly why
    if (!s.total) return s.pulled ? 'pulled' : 'empty_range';
    if (!tabs.length) return 'no_tab';
    if (!s.inTabs) return 'empty_tab';
    if (s.narrowed && !s.afterFilters) return 'empty_filters';
    if (s.q) return 'empty_search';
    return 'empty_tab';
  }
  if (s.pulled) return 'pulled';
  if (s.cut) return 'cut';
  if (s.narrowed) return 'filtered';
  if (!s.canEdit) return 'view_only';
  if (only(tabs, 'waitlist')) return 'waitlist_tab';
  if (only(tabs, 'rescale')) return 'rescale_tab';
  if (only(tabs, 'done')) return 'done_tab';
  if (only(tabs, 'in_progress')) return 'in_progress_tab';
  return 'ready';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const LINE = '.ph-table tbody tr.ph-trow, .ph-cards .ph-card';
const EDITING = '.ph-table tr.ph-trow.ph-editing, .ph-cards .ph-card.editing';
const SIZES = '.ph-sizetable, .ph-sizedetail';
const EMPTY = T('ph-empty');

// Parts of the page that are the same in every situation. Each is shown only when it is on
// the screen, so a viewer never gets a step about a button that their account does not have.
const P = {
  dates: { sel: '.cal-modes', hl: 'Day, Week, Month, Custom', title: 'These buttons pick the dates.', points: ['The page shows the pairs that the warehouse received on these dates.', 'Day, Week and Month use the arrows to move. “Today” jumps back to today.', 'The dates are days in EST (New York time).'] },
  custom: { sel: T('cal-custom'), hl: 'From and To', title: 'Custom shows the days that you pick.', points: ['Pick the first day in From and the last day in To.', 'The range can be 92 days at most. If you pick more, the date that you just changed stays and the other date moves closer to it.'] },
  search: { sel: '.ph-search', hl: 'The search box', title: 'Search a shoe name, a SKU or a 1ID sticker number.', points: ['The search looks only at the lines that are loaded for the dates at the top.', 'To find a pair from another day, change the dates first.'] },
  pulled: { sel: '[data-pulled]', hl: 'Take these off the platforms', title: 'These pairs must come off the platforms.', points: ['Each line is a pair that was listed and then removed or marked not sellable.', 'Lower the quantity on each platform that is named, by the red number.', 'Then press “✓ Delisted”. The line leaves this box. The button changes nothing on the platforms.', 'If you do not see the button, your account cannot edit this page. Ask a PH team member.'] },
  status: { sel: '.ph-status-filter:not(.ph-miss-filter) .seg', hl: 'Status', title: 'These buttons pick which lines you see.', points: ['Pending is not on any store yet. In-Progress is on some stores. Done is on every store, or sold.', 'Rescale is a shelf count from the warehouse that is ready for you. Waitlist is held off listing until a date.', 'You can switch on more than one. The number is how many lines each one has.'] },
  missing: { sel: `${T('ph-miss-filter')} .seg`, hl: 'Still missing', title: 'These buttons find what was missed.', points: ['Press one to see only the lines where that thing is not filled in on at least one size.', 'The number is how many lines are missing it in this view.', 'Sold lines and waitlist lines are never counted, because nobody can edit them.'] },
  supplier: { sel: '.ph-sup-filter', hl: 'Supplier', title: 'Pick a supplier to check one shipment.', points: ['The page then shows only the lines that hold a pair from that supplier.', 'Pick All to see every supplier again.'] },
  clear: { sel: T('ph-filters-clear'), hl: 'Clear filters', title: 'This button switches the filters off.', points: ['Press it to see every line of the picked status again.'] },
  line: { sel: LINE, hl: 'One line', title: 'One line is one shoe with its sizes.', points: ['Press the line to open its sizes, prices and stores.', 'Press the shoe name to copy the name. Press the SKU to copy the SKU.', 'The small II, AL, SX and SH marks show the stores that every pair of the line is on.'] },
  locked: { sel: '.presence-badge', hl: 'Another person is editing', title: 'Somebody else has this line open.', points: ['The name is the person who is editing the line right now.', 'You cannot edit it until they press Submit or Cancel. Wait a moment. The Edit button comes back by itself.'] },
  actions: { sel: '[data-guide="line-actions"]', hl: 'The buttons of a line', title: 'These buttons work on the whole line.', points: ['Edit opens the line so that you can type prices and set the stores. Nobody else can edit it while you do.', '“⟳ Rescale…” asks the warehouse to count this shoe on the shelf.', '“⏸ Waitlist…” holds a line off listing until a date. It is shown only on a Pending line.', 'If the line has a “Remove…” button, it deletes pairs that are not really there and files them under Deleted.'] },
  refresh: { sel: '.ph-gi-refresh-btn', hl: 'Refresh prices', title: 'This button reads the prices again from Alias.', points: ['It reads the Global indicator again for the pairs of these dates and works out the Final price again.', 'Finish or cancel your edit first. The button does nothing while a line is open.'] },
  ii: { sel: T('ph-ii-export'), hl: 'Export for II', title: 'This button makes the file for Intelligent Inventory.', points: ['Tick the box at the start of each line that you want.', 'Then press this button. A CSV file downloads, with one row for each style code and size.', 'Some pairs are left out of the file: pairs with no box, held pairs, GOAT only pairs, pre-sold pairs and sizes that are not shoe sizes. A message says so when nothing can be exported.'] },
};

const TOURS = {
  loading: [],
  error: [
    { sel: '.app > .error:not([role="alert"])', hl: 'The message', title: 'Read the red message.', points: ['It says what went wrong. Nothing was saved by that action.', 'If another person is editing the line, wait a moment and press Edit again.'] },
  ],
  editing: [
    { sel: EDITING, hl: 'The line you are editing', title: 'This line is open for you only.', points: ['Nobody else can edit it now.', 'Nothing is saved until you press Submit.'] },
    { sel: SIZES, hl: 'The sizes', title: 'Every size has its own price and its own stores.', points: ['Type the Global indicator for each size. The Final price fills in by itself, and you can type over it.', 'Tick II, AL, SX or SH for a size after you list that size on that store.', 'Under each store name in the header, “All” ticks that store for every size at once.', 'N/A means that the shoe is GOAT only. It is listed on Alias and on no other store.'] },
    { sel: `${EDITING} .ph-edit-actions`, hl: 'Submit and Cancel', title: 'Save the line, or close it.', points: ['Press Submit to save every size. The line moves to In-Progress or to Done.', 'If only Pending is switched on, the line leaves the list after Submit. It is under In-Progress or Done.', 'Press Cancel to close the line. What you typed is not saved.'] },
  ],
  empty_range: [{ sel: EMPTY, hl: 'The message', title: 'There are no pairs for these dates.', points: ['The warehouse received no pairs for listing on the dates that are picked.'] }, P.dates, P.custom],
  no_tab: [{ sel: P.status.sel, hl: 'Status', title: 'Every status is switched off.', points: ['Press Pending to see the lines that are not listed yet.', 'You can switch on more than one status.'] }],
  empty_filters: [
    { sel: EMPTY, hl: 'The message', title: 'No line matches the filters.', points: ['The lines are hidden, not lost.', 'If you were checking for missed input, nothing that you picked is missing.'] },
    P.missing, P.supplier, P.clear,
  ],
  empty_search: [
    { sel: P.search.sel, hl: 'The search box', title: 'Nothing matches these words.', points: ['Check the spelling, or press Clear.', 'The search looks only at the lines for the dates at the top that pass the status and the filters.'] },
    P.dates, P.status,
  ],
  empty_tab: [{ sel: P.status.sel, hl: 'Status', title: 'This status has no line for these dates.', points: ['The number on each button is how many lines it has.', 'Press a status that has a number above 0.'] }, P.dates],
  pulled: [P.pulled],
  cut: [{ sel: '.app > .error[role="alert"]', hl: 'The message', title: 'Some pairs are hidden.', points: ['There are too many pairs for these dates. The page shows the newest ones.', 'Pick fewer days to see everything.'] }, P.dates, P.custom],
  filtered: [
    { sel: `${T('ph-miss-filter')}`, hl: 'The filters that are on', title: 'You see only the lines that match.', points: ['A blue button is a filter that is on.', 'A line is shown when at least one of its sizes is missing what you picked.', 'When several buttons are on, a line is shown when it is missing any one of them.'] },
    P.supplier, P.clear,
  ],
  view_only: [], waitlist_tab: [
    { sel: LINE, hl: 'A held line', title: 'This pair is held off listing.', points: ['The line shows the date when the pair comes back to Pending by itself.', 'Press “▶ Release now” to put it back on Pending today.'] },
  ],
  rescale_tab: [
    { sel: LINE, hl: 'A counted line', title: 'The warehouse has counted this shoe.', points: ['Press the line to see the count on file next to the count from the shelf.', 'Fix the quantity on each platform. Then press “✓ Rescale done”.'] },
  ],
  done_tab: [], in_progress_tab: [], ready: [],
};
// What follows a situation's own steps: the rest of the page, top to bottom.
const REST = ['pulled', 'dates', 'custom', 'search', 'status', 'missing', 'supplier', 'clear', 'line', 'actions', 'locked', 'refresh', 'ii'];
const BLOCKING = new Set(['loading', 'error', 'editing']);   // the tour stays on the one thing to do

/**
 * The walkthrough for a situation: its own steps, then the parts of the page not yet covered.
 * `under`: with the red box on screen the key is 'pulled', which says nothing about the list
 * below it. The page passes the key the list would have WITHOUT the box, and its steps follow
 * the box's - so a filter that is on, or an empty list, is still explained.
 */
export function newInvTour(key, under = '', viewer = false) {
  if (viewer) return viewTour(key, under);
  const k = NEW_INV_HELP[key] ? key : 'ready';
  let own = TOURS[k] || [];
  if (BLOCKING.has(k)) return own;
  if (k === 'pulled' && under && under !== 'pulled' && NEW_INV_HELP[under] && !BLOCKING.has(under)) {
    own = [...own, ...(TOURS[under] || []).map((st) => ({ title: NEW_INV_HELP[under].title, ...st }))];
  }
  const seen = new Set(own.map((st) => st.sel));
  return [...own, ...REST.map((p) => P[p]).filter((st) => !seen.has(st.sel))];
}

// The same walkthrough for a reader who cannot edit: the steps about buttons they do not have
// are left out or reworded, so nothing in it says "press Edit".
const VIEW_P = {
  ...P,
  pulled: { ...P.pulled, points: ['Each line is a pair that was listed and then removed or marked not sellable.', 'Taking these pairs off the platforms is the job of the PH team. Tell a PH team member that this box has lines.'] },
  status: { ...P.status, points: ['Pending is not on any store yet. In-Progress is on some stores. Done is on every store, or sold.', 'Rescale is a shelf count from the warehouse that is ready for the PH team. Waitlist is held off listing until a date.', 'You can switch on more than one. The number is how many lines each one has.'] },
  line: { ...P.line, points: ['Press the line to open its sizes, prices and stores.', 'The small II, AL, SX and SH marks show the stores that every pair of the line is on.'] },
  refresh: { ...P.refresh, points: ['It reads the Global indicator again for the pairs of these dates and works out the Final price again.', 'It changes the prices that are saved on those pairs, so press it only when you mean to.'] },
};
const VIEW_TOURS = {
  ...TOURS,
  error: [{ sel: '.app > .error:not([role="alert"])', hl: 'The message', title: 'Read the red message.', points: ['It says what went wrong.', 'If it stays, tell your team lead what it says.'] }],
  pulled: [VIEW_P.pulled],
  filtered: [
    { sel: `${T('ph-miss-filter')}`, hl: 'The filters that are on', title: 'You see only the lines that match.', points: ['A blue button is a filter that is on.', 'A line is shown when at least one of its sizes is missing what you picked.', 'When several buttons are on, a line is shown when it is missing any one of them.'] },
    P.supplier, P.clear,
  ],
};
const VIEW_REST = REST.filter((p) => p !== 'actions' && p !== 'locked');
function viewTour(key, under = '') {
  const k = NEW_INV_VIEW_HELP[key] ? key : 'view_only';
  let own = VIEW_TOURS[k] || [];
  if (BLOCKING.has(k)) return own;
  if (k === 'pulled' && under && under !== 'pulled' && NEW_INV_VIEW_HELP[under] && !BLOCKING.has(under)) {
    own = [...own, ...(VIEW_TOURS[under] || []).map((st) => ({ title: NEW_INV_VIEW_HELP[under].title, ...st }))];
  }
  const seen = new Set(own.map((st) => st.sel));
  return [...own, ...VIEW_REST.map((p) => VIEW_P[p]).filter((st) => !seen.has(st.sel))];
}
