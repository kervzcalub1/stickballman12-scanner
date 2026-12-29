// The "?" guide on the eBay page's Sync tab (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx, mounted once per section in src/screens/EbaySync.jsx:
//   `ebaySyncHelpKey(state)` turns what the section shows into ONE key,
//   `EBAY_SYNC_HELP[key]` / `EBAY_SYNC_VIEW_HELP[key]` is the text { tone, title, why, steps, tip? },
//   `ebaySyncTour(key, canEdit)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ebay-sync.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). TWO READERS:
//   EBAY_SYNC_HELP       an admin, or an account with "Connect integrations": runs checks, lists,
//                        edits, ends, flips the switches. These buttons can change the LIVE eBay account.
//   EBAY_SYNC_VIEW_HELP  everyone else on the PH team: reads only. It never names a button that
//                        reader does not have ("Every situation" lists every key of the object).
// What writes to eBay, and what does not (checked against api/ebay-sync/*.js and api/_lib/ebay-sync.js):
//   reads only        every list, "Check with eBay" (eBay's own dry run), opening a dialog
//   our records only  "Save profile", saving "Edit for eBay" (plus a dry-run check), "Save limits"
//   can write eBay    "Run now" / "Accept the new counts" (the parts set to Live), "Yes, list it" /
//                     "Yes, relist it", the red button of "End the extra listing", a switch set to Live
// The kill switch stops the SYNC only: the Reprice, Coupons and "Not in Shopify — end" tabs never read it.

const SHARED = {
  load_error: { tone: 'stop', title: 'The Sync tab was not loaded.',
    why: 'The red message says why. Nothing about the sync is shown, so nothing can be read or changed yet.',
    steps: ['Press “Try again” in the red message.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The Sync tab is loading.',
    why: 'It reads the switches, the last runs and the counts from our server.',
    steps: ['Wait until the cards appear.'] },
  list_error: { tone: 'stop', title: 'This list was not loaded.',
    why: 'The red message says why. The list is not shown, so an empty space here does not mean that there is nothing to do.',
    steps: ['Press “Try again” in the red message.', 'If it fails again, check the connection of this device and press it once more.'] },
  list_loading: { tone: 'ok', title: 'The list is loading.',
    why: 'It is read from our server each time you change a button of the list or the search.',
    steps: ['Wait until the lines appear.'] },
  empty_search: { tone: 'ok', title: 'Nothing on this list matches the search.',
    why: 'Words are typed in the search box, and no line of this list has them.',
    steps: ['Clear the search box to see the whole list.', 'The grey words in an empty search box say what it searches.',
      'The search box is emptied by itself when you press another tab in the row that starts with “Overview”.'] },
  products_empty: { tone: 'ok', title: 'No shoe is on this list.',
    why: 'The grey line says which list is empty: nothing needs attention, no shoe is waiting to be uploaded, or no shoe is on eBay.',
    steps: ['Press “Uploaded”, “Not Uploaded” or “Needs Attention” to see another list.', 'When a number is on one of those buttons, it is how many shoes that list holds.'] },
  over: { tone: 'warn', title: 'eBay offers more pairs than Shopify holds.',
    why: 'The first card counts the pairs, the sizes and the listings, and lists the reasons. A pair that eBay offers and Shopify does not hold could be sold twice.',
    steps: ['Press “See the sizes” to open the list of those sizes.', 'When the card has smaller lines under the reasons, read them. They say what happens to a SKU that is on more than one listing, and how many sizes have no Custom label.',
      'Listings whose SKUs are no longer in Shopify are ended on the “Not in Shopify — end” tab of the eBay page.'] },
  listings: { tone: 'ok', title: 'Each line is one size of an eBay listing, next to Shopify.',
    why: 'The list compares what eBay offers with what Shopify holds, size by size. Nothing on this list changes eBay or Shopify.',
    steps: ['Read “Qty eBay / Shopify”. The first number is what eBay offers and the second is what Shopify holds.',
      'Read “Price rule”. “Follows Shopify” means the Shopify price goes to eBay once Price is live. A rule that starts with “Kept” means a lock, a reprice or a price set on eBay holds the eBay price.',
      'Press “More than Shopify”, “Stock differs”, “Price kept”, “Price differs” or “Not in Shopify” to see only those sizes. Press “All” to see every size.',
      'Type in the search box to find a title, a SKU or an item number.', 'When the list is longer than one page, press “Next →” and “← Prev” under it.'] },
  listings_over: { tone: 'warn', title: 'These sizes offer more pairs on eBay than Shopify holds.',
    why: 'A pair of one of these sizes could be sold twice. A SKU on two listings is counted across both. A SKU that is not in Shopify, or a size with no Custom label, counts as 0 in Shopify.',
    steps: ['Read the “State” column of each line.', 'This list only shows the sizes. Nothing on it changes eBay.',
      'Press “Overview” to read the first card. It counts these pairs, and it says so when a listing needs a person.'] },
  listings_no_shopify: { tone: 'warn', title: 'These eBay sizes are not matched to anything in Shopify.',
    why: 'Their SKU is not in Shopify, or the size has no Custom label on eBay. This list only shows them.',
    steps: ['Press the “Not in Shopify — end” link in the line above the list. It opens the tab of the eBay page where such listings are ended.'] },
  listings_price_kept: { tone: 'ok', title: 'These sizes keep their own eBay price.',
    why: 'The “Price rule” column says what holds each price: a lock, a reprice, or a price that was set on eBay.',
    steps: ['Press the “Reprice” link in the line above the list. It opens the tab where prices are sent and listings are locked.', 'This list only shows the sizes. Nothing on it changes a price.'] },
  listings_empty: { tone: 'ok', title: 'No eBay size is on this list.',
    why: 'No size fits the button that is pressed in the row that starts with “All”.',
    steps: ['Press “All” to see every size.', 'If “All” is empty too, tell an admin.'] },
  inventory: { tone: 'ok', title: 'Each line is one SKU that links Shopify and eBay.',
    why: 'Shopify and eBay are linked by exact SKU only. The list shows the Shopify stock of each SKU and how many eBay listings share it.',
    steps: ['Read the “Check” column. It says “fine”, or it warns that the SKU is on more than one listing or variant.', 'Type a SKU in the search box to find one.',
      'Nothing on this list changes eBay or Shopify.'] },
  inventory_empty: { tone: 'ok', title: 'No SKU is on this list.',
    why: 'The list has no line, and the search box is empty.',
    steps: ['Tell an admin when you expected linked SKUs here.'] },
  profiles_error: { tone: 'stop', title: 'The profiles were not loaded.',
    why: 'The red message says why. No profile is shown.',
    steps: ['Press “Try again” in the red message.'] },
  profiles_loading: { tone: 'ok', title: 'The profiles are loading.',
    why: 'They are read from our server.',
    steps: ['Wait until the profile appears.'] },
  profiles_none: { tone: 'ok', title: 'No profile has been made yet.',
    why: 'A profile holds the settings the sync uses for eBay listings. None is stored.',
    steps: ['Tell an admin when you expected a profile here.'] },
};

const EDIT = {
  error: { tone: 'stop', title: 'The last step did not go through.',
    why: 'The red message at the top says what failed: a run that did not start, a change that was not saved, or a read of this tab that failed.',
    steps: ['Read the red message.', 'Do the step again.', 'If the message stays after that, reload the page.'] },
  kill: { tone: 'stop', title: 'The kill switch is ON.',
    why: 'The sync starts no new write to eBay while it is on. A write that was already sent to eBay when it was turned on may still finish. The switches keep their choices.',
    steps: ['Press “Settings + Log” to see the kill switch.', 'Press “Turn the kill switch off” there when writing may start again. A question opens first.'],
    tip: 'The kill switch stops the sync only. The Reprice, Coupons and “Not in Shopify — end” tabs of the eBay page are not stopped by it.' },
  aborted: { tone: 'stop', title: 'The full check stopped and changed nothing.',
    why: 'The red box in “Last runs” says why it stopped.',
    steps: ['Read the reason in the red box.',
      'When “Accept the new counts” is shown and the drop is real, for example after a bulk clean-up, press it. The full check then starts again and accepts the new counts for that one run.',
      'When that button is not shown, press “Run now” on the “Full check” line to try again.'] },
  need_person: { tone: 'stop', title: 'A duplicate listing needs a person.',
    why: 'The first card names the listings after the words “Needs a person”. Holding such a duplicate at 0 would end it, and End listings is not Live.',
    steps: ['Press “Shopify Products”, then “Needs Attention”.', 'When the shoe shows “End the extra listing”, press it and pick the listing to end. The other one stays.',
      'Nothing is ended on eBay until you press the red button in that dialog.'] },
  pass_failed: { tone: 'warn', title: 'A check in “Last runs” failed.',
    why: 'Its line shows the word “failed”, the time of the run, and a note about what went wrong.',
    steps: ['Read the note on that line.', 'Press “Run now” on that line to try the check again.', 'If it fails again, pass the words of the note on to the person who looks after the system.'] },
  overview: { tone: 'ok', title: 'This tab shows what our own eBay sync is doing.',
    why: 'The sync can send stock, prices, content, new listings and endings from Shopify to eBay. Each part has its own switch, and the card “Who is writing what today” says where each switch stands.',
    steps: ['Read the first card. It says whether any size on eBay offers more pairs than Shopify holds.', 'Read “Last runs”. Each line says when that check last ran and whether it was ok.',
      'Press “Run now” on a line to start that check at once. On the live site, a run can change eBay: the parts set to “Live” are written for real. A copy of the site that is not the live one writes nothing to eBay, unless it was set up on purpose to write.',
      'Press the tabs in the row that starts with “Overview” to see the shoes, the eBay sizes, the linked SKUs, the profiles and the switches.'],
    tip: 'This tab does not touch orders. DPL brings eBay orders into Shopify.' },
  action_error: { tone: 'stop', title: 'The last button did not go through.',
    why: 'The red message above the list says why. It can say that the kill switch is on, that New listings are switched Off, or what eBay refused.',
    steps: ['Read the red message.', 'Look for the shoe under “Needs Attention”. When eBay said what is wrong, the fix is written next to it.', 'Then press the button again.'] },
  needs_attention: { tone: 'warn', title: 'These shoes cannot go on eBay as they are.',
    why: 'eBay refused them, or we cannot list them yet. The column “What is wrong and how to fix it” says the problem and the fix in plain words.',
    steps: ['Read the fix on the line and do it.',
      'Press “Edit for eBay” to give the shoe a title, a description or photos for eBay only. Shopify keeps its own. Saving checks the shoe with eBay again and does not list it.',
      'Press “Check with eBay” after a fix made in Shopify. It only asks eBay whether it would accept the shoe, and the line then shows the answer.',
      'When a line shows “End the extra listing”, the same SKU is on two of our eBay listings. Press it and pick the one to end.',
      'When a line shows “List on eBay” or “Relist on eBay”, pressing it opens a question. Answer “Yes, list it” or “Yes, relist it” to put the shoe on eBay as a real listing at once.'] },
  not_uploaded: { tone: 'ok', title: 'These shoes are waiting to be uploaded to eBay.',
    why: 'They are in Shopify, and they are not listed on eBay now. The sync lists new shoes by itself only when the part “New listings” is set to “Live”.',
    steps: ['When a line shows “List on eBay” or “Relist on eBay”, press it to put that one shoe on eBay now. A question opens first, and the shoe is listed when you answer “Yes, list it” or “Yes, relist it”. This works while New listings is on “Test” too.',
      'The listing is refused while the kill switch is on or New listings is “Off”, and a red message says so.',
      'Press “Check with eBay” to ask eBay whether it would accept the shoe, without listing it.', 'Press “Edit for eBay” to change the title, the description or the photos for eBay only.'] },
  uploaded: { tone: 'ok', title: 'These shoes are on eBay.',
    why: 'Each line is a Shopify shoe that has an eBay listing. When a link is shown under the name, it opens the listing on eBay.',
    steps: ['Press “Check with eBay” to ask eBay about the shoe again. It changes nothing on the listing.', 'Type in the search box to find a title, a style code or a SKU.',
      'When the list is longer than one page, press “Next →” and “← Prev” under it.'] },
  profiles: { tone: 'ok', title: 'A profile holds the settings the sync uses for eBay listings.',
    why: 'Each box is one setting. Saving changes our own records only, and sends nothing to eBay by itself.',
    steps: ['Change a box, then press “Save profile”. A line that says “Saved.” appears when it is stored.', 'When a box is refused, a red line under the boxes says what is wrong, and nothing is saved.',
      'A box with brackets holds several values. Keep its brackets and quotes as they are.'] },
  settings_kill: { tone: 'stop', title: 'The kill switch is ON.',
    why: 'The sync starts no new write to eBay while it is on. A write that was already sent to eBay when it was turned on may still finish. The switches keep their choices.',
    steps: ['Press “Turn the kill switch off” when writing may start again. A question opens first.', 'When you answer “Yes, allow writes again”, the parts set to “Live” start writing again straight away.',
      'Check each part under “What we write” before you turn it off.'],
    tip: 'The kill switch stops the sync only. The Reprice, Coupons and “Not in Shopify — end” tabs of the eBay page are not stopped by it.' },
  settings: { tone: 'warn', title: 'The switches decide what the sync writes to eBay.',
    why: 'Each part has three choices. “Off” does nothing. “Test” records what we would do and writes nothing, with one exception for Stock. “Live” writes for real.',
    steps: ['Press “Off” or “Test” on a part to change it at once, with no question.', 'Press “Live” to make a part write to eBay. A question opens first, and nothing changes until you press “Yes, go live”.',
      'Press “STOP EVERYTHING NOW” to stop every new write of the sync. It asks no question. A write that was already sent to eBay may still finish.',
      'The exception: when the Stock line says “But Live for the”, the sync still sends stock to the listings it created while Stock is on “Test”. That line is not shown while the kill switch is on.',
      'Type a number in “Blast limit” and press “Save limits” to change how much one run may change.', 'Read “Log of every write” at the bottom to see what was written or recorded, when, and by whom.'],
    tip: 'The kill switch stops the sync only. The Reprice, Coupons and “Not in Shopify — end” tabs of the eBay page are not stopped by it.' },
};

const VIEW = {
  error: { tone: 'stop', title: 'This tab could not be read again.',
    why: 'The red message at the top says why. The cards may show older numbers.',
    steps: ['Reload the page to read it again.', 'If the message comes back, tell an admin what it says.'] },
  kill: { tone: 'stop', title: 'The kill switch is ON.',
    why: 'The sync starts no new write to eBay while it is on. A write that was already sent to eBay when it was turned on may still finish.',
    steps: ['Nothing has to be done by you.', 'An admin turns the kill switch off when writing may start again.'],
    tip: 'The kill switch stops the sync only. The Reprice, Coupons and “Not in Shopify — end” tabs of the eBay page are not stopped by it.' },
  aborted: { tone: 'stop', title: 'The full check stopped and changed nothing.',
    why: 'The red box in “Last runs” says why it stopped.',
    steps: ['Read the reason in the red box.', 'Tell an admin what the red box says.'] },
  need_person: { tone: 'stop', title: 'A duplicate listing needs a person.',
    why: 'The first card names the listings after the words “Needs a person”. Holding such a duplicate at 0 would end it, and End listings is not Live.',
    steps: ['Tell an admin the listing numbers shown after “Needs a person”.'] },
  pass_failed: { tone: 'warn', title: 'A check in “Last runs” failed.',
    why: 'Its line shows the word “failed”, the time of the run, and a note about what went wrong.',
    steps: ['Read the note on that line.', 'Tell an admin what the note says.'] },
  overview: { tone: 'ok', title: 'This tab shows what our own eBay sync is doing.',
    why: 'The sync can send stock, prices, content, new listings and endings from Shopify to eBay. Each part has its own switch, and the card “Who is writing what today” says where each switch stands.',
    steps: ['Read the first card. It says whether any size on eBay offers more pairs than Shopify holds.', 'Read “Last runs”. Each line says when that check last ran and whether it was ok.',
      'Press the tabs in the row that starts with “Overview” to see the shoes, the eBay sizes, the linked SKUs, the profiles and the switches.',
      'You can read everything on this tab. Starting a check or changing a switch needs an admin, or an account with Connect integrations.'],
    tip: 'This tab does not touch orders. DPL brings eBay orders into Shopify.' },
  needs_attention: { tone: 'warn', title: 'These shoes cannot go on eBay as they are.',
    why: 'eBay refused them, or we cannot list them yet. The column “What is wrong and how to fix it” says the problem and the fix in plain words.',
    steps: ['Read the fix on the line.', 'Tell an admin about a shoe that stays on this list. Checking, editing and listing a shoe needs an admin, or an account with Connect integrations.'] },
  not_uploaded: { tone: 'ok', title: 'These shoes are waiting to be uploaded to eBay.',
    why: 'They are in Shopify, and they are not listed on eBay now. The sync lists new shoes by itself only when the part “New listings” is set to “Live”.',
    steps: ['Read the list. Nothing on it can be changed by you.', 'Listing one shoe by hand needs an admin, or an account with Connect integrations.'] },
  uploaded: { tone: 'ok', title: 'These shoes are on eBay.',
    why: 'Each line is a Shopify shoe that has an eBay listing. When a link is shown under the name, it opens the listing on eBay.',
    steps: ['Type in the search box to find a title, a style code or a SKU.', 'When the list is longer than one page, press “Next →” and “← Prev” under it.'] },
  profiles: { tone: 'ok', title: 'A profile holds the settings the sync uses for eBay listings.',
    why: 'Each box is one setting. You can read them. Only an admin, or someone with Connect integrations, can change a profile.',
    steps: ['Read the boxes.', 'Tell an admin when a setting looks wrong.'] },
  settings_kill: { tone: 'stop', title: 'The kill switch is ON.',
    why: 'The sync starts no new write to eBay while it is on. A write that was already sent to eBay when it was turned on may still finish. The switches keep their choices.',
    steps: ['Nothing has to be done by you.', 'An admin turns the kill switch off when writing may start again.'],
    tip: 'The kill switch stops the sync only. The Reprice, Coupons and “Not in Shopify — end” tabs of the eBay page are not stopped by it.' },
  settings: { tone: 'ok', title: 'You can look at the switches, but not change them.',
    why: 'Only an admin, or someone with Connect integrations, can change them. “Off” does nothing, “Test” records what we would do and writes nothing, with one exception for Stock, and “Live” writes for real.',
    steps: ['Read which choice is marked on each part under “What we write”.', 'The exception: when the Stock line says “But Live for the”, the sync still sends stock to the listings it created while Stock is on “Test”. That line is not shown while the kill switch is on.',
      'Read “Log of every write” at the bottom to see what was written or recorded, when, and by whom.'] },
};

/** An admin, or an account with "Connect integrations". */
export const EBAY_SYNC_HELP = { ...SHARED, ...EDIT };
/** Everyone else on the PH team: reads only. */
export const EBAY_SYNC_VIEW_HELP = { ...SHARED, ...VIEW };
/** Words only the first reader may be shown (the test checks the second object has none of them). */
export const EBAY_SYNC_EDIT_WORDS = ['Run now', 'Accept the new counts', 'Check with eBay', 'Edit for eBay', 'List on eBay', 'Relist on eBay', 'End the extra listing',
  'Yes, list it', 'Yes, go live', 'Save profile', 'Save limits', 'STOP EVERYTHING NOW', 'Turn the kill switch off'];

/**
 * Which text fits the section. Order: the tab itself not loaded, then (inside a section) a button
 * that was refused, the red message at the top, the list not loaded, the exact reason it is empty,
 * things to do now, then the ordinary state of that section.
 *   s = { loaded, loadError, topError, kill, tab,
 *         aborted, needPerson, over, passFailed,                         // overview
 *         sub, filter, actionError, listError, listLoading, rows, q,     // products / listings / inventory
 *         profError, profLoading, profiles,                              // profiles
 *         settingsError }                                                // settings
 */
export function ebaySyncHelpKey(s = {}) {
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  const list = () => (s.listError ? 'list_error' : s.listLoading ? 'list_loading' : !s.rows && s.q ? 'empty_search' : '');
  if (s.tab === 'products') {
    if (s.actionError) return 'action_error';
    if (s.topError) return 'error';
    if (list()) return list();
    if (!s.rows) return 'products_empty';
    return s.sub === 'uploaded' ? 'uploaded' : s.sub === 'not_uploaded' ? 'not_uploaded' : 'needs_attention';
  }
  if (s.tab === 'listings') {
    if (s.topError) return 'error';
    if (list()) return list();
    if (!s.rows) return 'listings_empty';
    return s.filter === 'over' ? 'listings_over' : s.filter === 'no_shopify' ? 'listings_no_shopify' : s.filter === 'price_kept' ? 'listings_price_kept' : 'listings';
  }
  if (s.tab === 'inventory') {
    if (s.topError) return 'error';
    if (list()) return list();
    return s.rows ? 'inventory' : 'inventory_empty';
  }
  if (s.tab === 'profiles') {
    if (s.topError) return 'error';
    if (s.profError) return 'profiles_error';
    if (s.profLoading) return 'profiles_loading';
    return s.profiles ? 'profiles' : 'profiles_none';
  }
  if (s.tab === 'settings') {
    if (s.settingsError || s.topError) return 'error';
    return s.kill ? 'settings_kill' : 'settings';
  }
  if (s.topError) return 'error';
  if (s.kill) return 'kill';
  if (s.aborted) return 'aborted';
  if (s.needPerson) return 'need_person';
  if (s.over) return 'over';
  if (s.passFailed) return 'pass_failed';
  return 'overview';
}

// The parts of the screen. `edit` holds the points only the first reader gets.
const P = {
  load_failed: { sel: '[data-testid="esy-load-failed"]', hl: 'The red message', title: 'The Sync tab was not loaded.', points: ['The message says why.', '“Try again” reads the tab once more.'] },
  loading: { sel: '[data-testid="esy-loading"]', hl: 'Loading', title: 'The tab is being read.', points: ['The cards appear when the read is done.'] },
  top_error: { sel: '[data-testid="esy-error"], [data-testid="esy-settings-error"]', hl: 'The red message', title: 'This message says what did not go through.', points: ['It stays until the step works, or until the tab is read again without a problem.'] },
  killbanner: { sel: '.esy-killbanner', hl: 'The red line', title: 'The kill switch is ON.', points: ['The sync starts no new write to eBay while this line is shown. A write that was already sent to eBay may still finish.', 'The Reprice, Coupons and “Not in Shopify — end” tabs are not stopped by it.'] },
  tabs: { sel: '.esy-tabs', hl: 'The sections', title: 'These tabs are the sections of the sync.', points: ['“Overview” is the summary.', '“Shopify Products” lists our shoes, and “eBay Products” lists every eBay size next to Shopify.',
    '“Linked Inventory” lists the SKUs, “Profiles” holds the listing settings, and “Settings + Log” holds the switches and the log.'] },
  oversell: { sel: '.esy-over', hl: 'The first card', title: 'This card answers one question: does eBay offer more than Shopify holds?', points: ['It says “No”, or it counts the pairs, the sizes and the listings.', 'When “See the sizes” is shown, it opens the list of those sizes.'] },
  parts: { sel: '[data-guide="esy-parts"]', hl: 'Who is writing what today', title: 'Each box is one part of the sync.', points: ['“Off” means the sync does nothing for that part.', '“Test mode: recording only, DPL is still writing” means the sync only records what it would do.', 'When the Stock line also says “Live for the”, the sync still sends stock to the listings it created, even on “Test”.', '“Live: we write this” means the sync writes that part to eBay.'] },
  aborted: { sel: '[data-aborted]', hl: 'The red box', title: 'The full check stopped here.', points: ['It changed nothing, and the box says why.'],
    edit: ['When “Accept the new counts” is shown, it starts the full check again with the new counts accepted for that one run.'] },
  runs: { sel: '[data-guide="esy-runs"]', hl: 'Last runs', title: 'Each line is one check of the sync.', points: ['A line says “ok” or “failed”, the time in EST, and a note.', 'A line with no run yet says “has not run yet”, or “nothing waiting” for the queue.'],
    edit: ['“Run now” starts that check at once, in the background. On the live site, a run can change eBay for the parts set to “Live”.', 'When the check is already running, a message says so and it is not started twice.'] },
  handover: { sel: '[data-guide="esy-handover"]', hl: 'Ready to hand over from DPL?', title: 'This is the list of checks before the sync takes over from DPL.', points: ['A ✓ is a check that is met, and a ○ is one that is not met yet.'] },
  subtabs: { sel: '.esy-sub', hl: 'The buttons of the list', title: 'These buttons pick which lines are shown.', points: ['One button is pressed at a time.', 'When a number is on a button, it is how many lines that list holds.'] },
  search: { sel: '.esy-search', hl: 'The search box', title: 'This box searches the list.', points: ['The grey words in the empty box say what it searches.', 'It is emptied when you go to another section.'] },
  action_error: { sel: '[data-testid="esy-action-error"]', hl: 'The red message', title: 'This message is about the last button you pressed.', points: ['It says why the button did not go through.'] },
  list_failed: { sel: '[data-testid="esy-list-failed"]', hl: 'The red message', title: 'The list was not loaded.', points: ['“Try again” reads it once more.'] },
  list_loading: { sel: '[data-testid="esy-list-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['The lines appear when the read is done.'] },
  empty: { sel: '[data-testid="esy-empty"]', hl: 'The grey line', title: 'This line says the list is empty.', points: ['It is shown in place of the lines.'] },
  link_note: { sel: '[data-link-note]', hl: 'The note above the list', title: 'This note explains the lines that are shown.', points: ['When it holds a link, the link opens the tab where the work is done.'] },
  rows: { sel: '.esy-table, .esy-cards', hl: 'The list', title: 'These are the lines of the list.', points: ['On a phone each line is a card.', 'Dates and times are in EST.'] },
  actions: { sel: '.esy-actions', hl: 'The buttons of a shoe', title: 'These buttons act on one shoe.', points: ['“Check with eBay” only asks eBay, and lists nothing.', 'When “Edit for eBay” is shown, it saves a title, a description or photos for eBay only.',
    'When “List on eBay” or “Relist on eBay” is shown, it asks first and then puts the shoe on eBay for real.', 'When “End the extra listing” is shown, it opens a dialog where you pick which listing to end.'] },
  pager: { sel: '.batch-pager', hl: 'The pages', title: 'The list is longer than one page.', points: ['“Next →” and “← Prev” move through it.', 'The middle says which lines are shown, out of how many.'] },
  prof_failed: { sel: '[data-testid="esy-prof-failed"]', hl: 'The red message', title: 'The profiles were not loaded.', points: ['“Try again” reads them once more.'] },
  prof_loading: { sel: '[data-testid="esy-prof-loading"]', hl: 'Loading', title: 'The profiles are being read.', points: ['The profile appears when the read is done.'] },
  prof_none: { sel: '[data-testid="esy-prof-none"]', hl: 'The grey line', title: 'No profile is stored.', points: ['It is shown in place of the profile.'] },
  profile: { sel: '[data-profile]', hl: 'A profile', title: 'Each box is one setting of the profile.', points: ['The name of the profile is at the top of the card.'],
    edit: ['“Save profile” stores the boxes in our records. It sends nothing to eBay by itself.'] },
  readonly: { sel: '[data-testid="esy-readonly"]', hl: 'The notice', title: 'This account can look, not change.', points: ['Only an admin, or someone with Connect integrations, can change the switches.'] },
  killcard: { sel: '.esy-kill', hl: 'Kill switch', title: 'This card is the kill switch of the sync.', points: ['It says whether the kill switch is on.', 'It stops the sync only, not DPL and not the other tabs of the eBay page.'],
    edit: ['“STOP EVERYTHING NOW” turns it on at once, with no question. It stops new writes, and a write already sent to eBay may still finish.', '“Turn the kill switch off” asks first.'] },
  switches: { sel: '[data-guide="esy-switches"]', hl: 'What we write', title: 'Each line is the switch of one part.', points: ['The marked button is the choice in force.', '“Off” does nothing, “Test” records only, and “Live” writes to eBay.', 'The one exception: when the Stock line says “But Live for the”, the sync still sends stock to the listings it created while Stock is on “Test”.'],
    edit: ['“Off” and “Test” change at once. “Live” asks first.'] },
  limits: { sel: '[data-guide="esy-limits"]', hl: 'Safety limits', title: 'This is a limit on how much one run may change.', points: ['“Blast limit” is a percent of the listings.'],
    edit: ['“Save limits” stores the number.'] },
  log: { sel: '[data-guide="esy-log"]', hl: 'Log of every write', title: 'This is the record of what the sync wrote or recorded.', points: ['Each line has the time in EST, the part, what was done, and the result.', 'The two boxes above it show one part only, or “Test only” or “Live only”.', 'When the log is longer than one page, the buttons under it move through it.'] },
};

const OVERVIEW = ['top_error', 'killbanner', 'oversell', 'parts', 'aborted', 'runs', 'handover', 'tabs'];
const LIST = ['action_error', 'top_error', 'killbanner', 'subtabs', 'search', 'link_note', 'list_failed', 'list_loading', 'empty', 'rows', 'actions', 'pager'];
const ORDER = {
  load_error: ['load_failed', 'tabs'], loading: ['loading', 'tabs'],
  kill: ['killbanner', 'parts', 'tabs'], aborted: ['aborted', 'runs', 'tabs'], need_person: ['oversell', 'tabs'], over: ['oversell', 'parts', 'runs', 'tabs'],
  pass_failed: ['runs', 'oversell', 'tabs'], overview: OVERVIEW, error: ['top_error', 'killbanner', 'tabs'],
  action_error: LIST, needs_attention: ['rows', 'actions', 'subtabs', 'search', 'pager', 'top_error', 'killbanner'], not_uploaded: ['rows', 'actions', 'subtabs', 'search', 'pager', 'killbanner'],
  uploaded: ['rows', 'actions', 'subtabs', 'search', 'pager', 'killbanner'], products_empty: ['empty', 'subtabs', 'search'],
  list_error: ['list_failed', 'subtabs', 'search'], list_loading: ['list_loading', 'subtabs', 'search'], empty_search: ['search', 'empty', 'subtabs'],
  listings: ['subtabs', 'rows', 'search', 'pager'], listings_over: ['link_note', 'rows', 'subtabs', 'pager'], listings_no_shopify: ['link_note', 'rows', 'subtabs', 'pager'],
  listings_price_kept: ['link_note', 'rows', 'subtabs', 'pager'], listings_empty: ['empty', 'subtabs', 'search'],
  inventory: ['rows', 'search', 'pager'], inventory_empty: ['empty', 'search'],
  profiles_error: ['prof_failed', 'tabs'], profiles_loading: ['prof_loading', 'tabs'], profiles_none: ['prof_none', 'tabs'], profiles: ['profile', 'tabs'],
  settings_kill: ['killcard', 'switches', 'readonly', 'log'], settings: ['readonly', 'killcard', 'switches', 'limits', 'log'],
};

/** The walkthrough for one key. `canEdit` adds the points about buttons only that reader has. */
export function ebaySyncTour(key, canEdit = false) {
  const order = ORDER[key] || OVERVIEW;
  return order.map((p) => {
    const { edit, ...part } = P[p];
    // The row buttons exist only for the reader who can press them, and so does their step.
    if (p === 'actions' && !canEdit) return null;
    return canEdit && edit ? { ...part, points: [...part.points, ...edit] } : part;
  }).filter(Boolean);
}
