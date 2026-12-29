// The "?" guide on the Inbound Issues page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `inboundIssuesHelpKey(state)` turns what the screen shows into ONE key,
//   `INBOUND_ISSUES_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `inboundIssuesTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/inbound-issues.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). Two readers: the PH
// team and admins WORK a case (`canWork`); the warehouse reports, adds notes and photos, and
// does the jobs. A text never promises a button its reader does not have. The page's dialogs
// have no key: a dialog's own words are its guide.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `inboundIssuesHelpFor(canWork)` and
// `inboundIssuesTourFor(canWork)`. `INBOUND_ISSUES_HELP` below is the one source of the texts.
import { pickHelp, withoutPoints, tourFor } from './readers.js';

// Sentences only one of the two readers gets (kept here so each is written once).
const NOT_TAKEN = 'When it says “Not taken”, somebody else took that case first, or it changed. Look at its card: the Owner line says who has it.';
const PHOTO_NOT_ADDED = 'When it says “Photo NOT added”, the photo is not on the case. Open “＋ Photos” on that case and add it again.';
const REOPEN = 'PH and admins can press “Reopen…”. The case goes back to “In progress”. A pair that went back to stock is not held again.';
const TAKE_ALL = 'The button that starts with “✋ Take all” takes every parcel nobody has. The number on it says how many.';
const RESOLVED_STEPS = ['Pick the period in the box next to the tabs.', 'Press “⬇ CSV” to save the cases that are shown.', 'A red “Still owed” line means less came back than was claimed.'];

export const INBOUND_ISSUES_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No case is shown, so nothing can be taken or changed yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.', 'You can still press “+ Report a problem” or “+ Report a manifest discrepancy”.'] },
  loading: { tone: 'ok', title: 'The page is loading the cases.',
    why: 'It reads the cases of the pile, the tab and the period that are picked.',
    steps: ['Wait until the cases appear.'] },
  one_missing: { tone: 'stop', title: 'This case could not be opened.',
    why: 'The link points at one case, and that case could not be read. The red message says why.',
    steps: ['Check the case number in the message.', 'Press “Show all” to go to the list of cases.'] },
  one_opening: { tone: 'ok', title: 'The page is opening one case.',
    why: 'You came here from a link to one case.',
    steps: ['Wait until the case appears.'] },
  one: { tone: 'ok', title: 'The page shows one case only.',
    why: 'You came here from a link to this case, so the other cases are hidden.',
    steps: ['Read the case and use its buttons as usual.', 'Press “Show all” to see the list of cases again.'] },
  not_done: { tone: 'stop', title: 'Something was not done.',
    why: 'The red message names the case and says what was not done: a case that was not taken, or a photo that was not added.',
    steps: [NOT_TAKEN, PHOTO_NOT_ADDED, 'The message stays until you pick another tab or take another case.'] },
  error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message says what was refused, and why. The case is as it was before.',
    steps: ['Read the red message.', 'When somebody else changed the case first, look at the card as it is now.', 'When it says the details were not copied, nothing is on the clipboard: press “Copy for supplier” again in a browser that allows it.', 'Otherwise do the step again.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'No case on this tab has the words you typed.',
    steps: ['Clear the search box.', 'Press the “All” tab to search the cases of every status.', 'The search reads the supplier, store, PO, order number, tracking number, 1ID, SKU, owner and case number.'] },
  empty_supplier: { tone: 'ok', title: 'This supplier has no case on this tab.',
    why: 'The supplier box shows only the cases of one supplier.',
    steps: ['Set the supplier box to “All suppliers”.', 'Or press another tab to look for this supplier’s cases there.'] },
  empty_new: { tone: 'ok', title: 'No new case is waiting.',
    why: 'Every problem that was reported has an owner.',
    steps: ['Press “In progress” or “Waiting on supplier” to see the cases being worked.', 'Press “+ Report a problem” when you find a new one.'] },
  empty_mine: { tone: 'ok', title: 'You own no open case.',
    why: '“Mine” lists the cases you took, or that were handed to you, and that are not resolved.',
    steps: ['Press “New” to see the cases nobody has taken.'] },
  empty_jobs: { tone: 'ok', title: 'No job is waiting for the warehouse.',
    why: '“Warehouse to-do” lists the cases where the PH team asked the warehouse to do something that is not done yet.',
    steps: ['Press another tab to see the other cases.'] },
  empty: { tone: 'ok', title: 'No case is on this tab.',
    why: 'No case has this status in the pile that is picked. “Resolved” and “All” also show only the period in the period box.',
    steps: ['Press another tab.', 'On “Resolved” or “All”, pick a longer period in the box next to the tabs.', 'Press “All” above the tabs to see both piles.'] },
  capped: { tone: 'warn', title: 'This list shows up to 1,500 cases.',
    why: 'The page got 1,500 cases, and that is the most one list holds. Other cases of this tab may be missing from the screen and from the CSV.',
    steps: ['Pick “Supplier orders” or “Online orders” to see one pile.', 'Pick a shorter period, or type in the search box. The search also looks through the cases that are not shown.'] },

  // ---- PH and admins ----
  urgent: { tone: 'stop', title: 'An urgent case is waiting to be taken.',
    why: 'A card with the red “Urgent” label is a parcel whose paper does not match the box, and nobody has taken it. It is money to claim while the store or the supplier still answers.',
    steps: ['Press “✋ Take it” on the card. The case moves to “In progress” and you are its owner.', 'On an order with several parcels, the button that starts with “✋ Take all” takes every parcel that nobody has. The number on it says how many.',
      'Read the two numbers, the photos and the tracking number.', 'Press “Copy for supplier” and paste the details into your message to the store or the supplier.', 'Press “Waiting on supplier…” once you have asked them.'] },
  take: { tone: 'warn', title: 'New cases are waiting for an owner.',
    why: 'Each card is a problem found in a delivery that nobody has taken yet.',
    steps: ['Press “✋ Take it”. The case moves to “In progress” and you are its owner.', 'When somebody else took it first, a red line says so and the card shows the owner.',
      'Press “Copy for supplier” and paste the details into your message to the supplier or the store.', 'A pair with a case stays off listing while its case is open.'] },
  late: { tone: 'warn', title: 'Some cases have not moved for a long time.',
    why: 'A red label on a card says “No update in 3+ days” or “Nobody has taken it (24 h+)”. The same cases are in the daily summary.',
    steps: ['Open the case and read its “History”.', 'When you are waiting for the supplier, ask them again and press “Note…” to write down that you did.', 'When it is finished, press “✓ Resolve…”.', 'When it should be somebody else’s, press “Hand to…”.'] },
  working: { tone: 'ok', title: 'These cases have an owner and are being worked.',
    why: 'The owner contacts the supplier or the store and brings the case to an end.',
    steps: ['Press “Copy for supplier” to copy the supplier, PO, tracking number, pair, cost and photo links.', 'Press “Waiting on supplier…” once you have asked them. Type the amount you asked for.',
      'Press “Ask the warehouse…” for anything physical, for example to ship a pair back. It shows on their “Warehouse to-do” tab until they press “✓ Done”.',
      'Press “✓ Resolve…” when it is over, and say what the supplier did. For a pair, say what happens to it.', 'Press “Put back” to give up a case you own. It returns to “New” with no owner.'] },
  waiting: { tone: 'ok', title: 'These cases are waiting for the supplier’s answer.',
    why: 'The owner has asked the supplier or the store. The case stays theirs.',
    steps: ['When the supplier answers, press “✓ Resolve…” and say what they did. A refund, a partial refund or a store credit needs the amount that came back.',
      'When there is more to do first, press “Back in progress”.', 'Press “Note…” to write down each time you ask again.'],
    tip: 'When less comes back than the amount claimed, the resolved case says “Still owed” in red.' },
  jobs_ph: { tone: 'ok', title: 'These cases have a job the warehouse has not done yet.',
    why: 'Somebody pressed “Ask the warehouse…” or marked a pair Not sellable. The job is in the box on the card.',
    steps: ['Wait for the warehouse to press “✓ Done”. The card then says who did it and when.', 'Press “Ask the warehouse…” to change what you asked. The new job takes the place of the old one.'] },
  resolved: { tone: 'ok', title: 'These cases are resolved.',
    why: 'The box on each card says what the supplier did, the amount that came back, and what happened to the pair.',
    steps: [...RESOLVED_STEPS, REOPEN] },
  all: { tone: 'ok', title: 'This tab shows the cases of every status.',
    why: 'The label on each card says where the case stands: New, In progress, Waiting on supplier or Resolved.',
    steps: ['Pick the period in the box next to the tabs. It limits this tab and “Resolved” only.', 'Type in the search box to find a case by supplier, PO, tracking number, 1ID, SKU or case number.', 'Press “⬇ CSV” to save the cases that are shown.'] },

  // ---- the warehouse ----
  wh_jobs: { tone: 'warn', title: 'The PH team asked the warehouse to do these jobs.',
    why: 'Each card has a box “Warehouse job” with what to do, who asked and when.',
    steps: ['Read the job, and find the pair or the parcel by the 1ID, the batch and the box on the card.', 'Do the job.', 'Press “✓ Done” in that box, add a note such as the return tracking number, and press “Mark done”.', 'The case leaves this tab. The PH team sees who did the job and when.'],
    tip: 'A job that says NOT SELLABLE means: pull that pair aside. It must not be shelved for sale.' },
  wh: { tone: 'ok', title: 'These are the problems found in deliveries.',
    why: 'Each card is one case. The PH team takes it and sorts it out with the supplier or the store. You report, add what you see, and do the jobs they ask for.',
    steps: ['Press “+ Report a problem” for a damaged, wrong or missing pair or parcel found after receiving.', 'Press “+ Report a manifest discrepancy” when the paper in a parcel does not match what is in the box.',
      'Keep the pair or the parcel aside, marked with its case number.', 'Press “＋ Photos” or “Note…” on a card to add what you see.', 'Press “Warehouse to-do” to see the jobs the PH team asked for.'],
    tip: 'A pair whose card says “held — not listed” must stay aside. It cannot be shelved or sold until its case is resolved.' },
};

// ---- one object per reader ------------------------------------------------------------------
// Keys both readers can get: why nothing is shown, a refusal, the reason a list is empty.
const SHARED_KEYS = ['load_error', 'loading', 'one_missing', 'one_opening', 'one', 'not_done', 'error',
  'empty_search', 'empty_supplier', 'empty_new', 'empty_mine', 'empty_jobs', 'empty', 'capped', 'resolved'];
const WORK_KEYS = [...SHARED_KEYS, 'urgent', 'take', 'late', 'working', 'waiting', 'jobs_ph', 'all'];
const WAREHOUSE_KEYS = [...SHARED_KEYS, 'wh_jobs', 'wh'];
// The warehouse cannot take a case or reopen one, so its two shared texts leave those out.
const WAREHOUSE_SWAP = {
  not_done: { tone: 'stop', title: INBOUND_ISSUES_HELP.not_done.title,
    why: 'The red message names the case and says what was not done: a photo that was not added.',
    steps: [PHOTO_NOT_ADDED, 'The message stays until you pick another tab.'] },
  resolved: { ...INBOUND_ISSUES_HELP.resolved, steps: RESOLVED_STEPS },
};
const HELP_WORK = pickHelp(INBOUND_ISSUES_HELP, WORK_KEYS);
const HELP_WAREHOUSE = pickHelp(INBOUND_ISSUES_HELP, WAREHOUSE_KEYS, WAREHOUSE_SWAP);

/** The texts ONE reader can open: `canWork` = the PH team and admins, else the warehouse. */
export const inboundIssuesHelpFor = (canWork) => (canWork ? HELP_WORK : HELP_WAREHOUSE);
/** The text used when the key is not one of this reader's (it never should be). */
export const inboundIssuesFallback = (canWork) => (canWork ? 'working' : 'wh');

/**
 * Which text fits the screen. Order: why nothing is shown (a failed read, a read in progress,
 * a link to one case), then what was refused, then the exact reason the list is empty, then
 * things to do now, then the ordinary state of the tab, by reader.
 *   s = { loaded, error, claimErr, focus, focusMissing, rows, q, sup, view, canWork, urgent,
 *         late, capped }
 */
export function inboundIssuesHelpKey(s = {}) {
  if (s.focus && s.focusMissing) return 'one_missing';
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.claimErr) return 'not_done';
  if (s.error) return 'error';
  if (s.focus) return s.rows ? 'one' : 'one_opening';
  if (!s.rows) {
    if (s.q) return 'empty_search';
    if (s.sup) return 'empty_supplier';
    return s.view === 'open' ? 'empty_new' : s.view === 'mine' ? 'empty_mine' : s.view === 'warehouse' ? 'empty_jobs' : 'empty';
  }
  if (s.capped) return 'capped';
  if (!s.canWork) return s.view === 'warehouse' ? 'wh_jobs' : s.view === 'resolved' ? 'resolved' : 'wh';
  if (s.view === 'open') return s.urgent ? 'urgent' : 'take';
  if (s.view === 'resolved') return 'resolved';
  if (s.view === 'warehouse') return 'jobs_ph';
  if (s.late) return 'late';
  if (s.view === 'waiting') return 'waiting';
  if (s.view === 'all') return 'all';
  return 'working';
}

const CARD = '.ii-list .ii-case:not(.mr-group), .ii-list .mr-parcel';
const P = {
  error: { sel: '[data-testid="ii-error"]', hl: 'The red message', title: 'This message says what was refused.', points: ['Read it before you go on.'] },
  claimErr: { sel: '[data-testid="ii-claim-error"]', hl: 'The red message', title: 'This message names the case and what was not done.', points: ['It stays through a refresh of the list, so it can be read.'] },
  retry: { sel: '[data-testid="ii-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again”.'] },
  focus: { sel: '.ii-focus', hl: 'Showing one case', title: 'Only one case is shown.', points: ['Press “Show all” to see the list again.'] },
  empty: { sel: '[data-testid="ii-empty"]', hl: 'The empty list', title: 'This line says why no case is shown.', points: ['Change the tab, the pile, the supplier or the search to see other cases.'] },
  report: { sel: '.ii-report', hl: 'The two report buttons', title: 'These report a new problem.', points: ['“+ Report a problem” is for one pair, by its 1ID, or for a delivery, by its tracking number or batch code.', '“+ Report a manifest discrepancy” is for a parcel whose paper does not match what is in the box.', 'Each report becomes a case on the “New” tab.'] },
  piles: { sel: '.ii-piles', hl: 'All, Supplier orders, Online orders', title: 'These pick whose orders you see.', points: ['A supplier order is chased with the supplier. An online order is chased with the store.', 'The number is how many cases of that pile are not resolved.', 'On “All” the two piles are listed under their own headings.'] },
  tabs: { sel: '.ii-tabs', hl: 'The status tabs', title: 'These pick where the cases stand.', points: ['“New” has no owner yet.', '“In progress” has an owner.', '“Waiting on supplier” waits for the supplier’s answer.', '“Mine” is the open cases you own.', '“Warehouse to-do” has a job the warehouse has not done.', '“Resolved” is finished, and “All” is every status.'] },
  search: { sel: '.ii-search', hl: 'The search box', title: 'This finds a case.', points: ['Type a supplier, a store, a PO, an order number, a tracking number, a 1ID, a SKU, an owner or a case number such as #12.'] },
  card: { sel: CARD, hl: 'One case', title: 'One card is one case.', points: ['The top line has its number, its status, whether it is a supplier or an online order, and whether it is about one pair or a whole shipment.', 'A red label says it is urgent, not sellable, or waiting too long.', 'Under it is what is wrong, in the words of the person who reported it.'] },
  facts: { sel: `${CARD.split(', ').map((s) => `${s} .ii-facts`).join(', ')}`, hl: 'The facts', title: 'These are the facts a claim needs.', points: ['They are the supplier or store, the PO, the tracking number, the batch and box, and the day it was received.', 'A pair case also shows the shoe, its 1ID, its cost and where the pair stands now.', '“Owner” is the person working the case.'] },
  job: { sel: '.ii-task', hl: 'Warehouse job', title: 'This is a job for the warehouse.', points: ['It says what to do, who asked and when.', 'The warehouse presses “✓ Done” when it is done.', 'After that the box says who did it and when.'] },
  resolution: { sel: '.ii-resolution', hl: 'The outcome', title: 'This is how the case ended.', points: ['It says what the supplier did and the amount that came back.', 'For a pair it says whether we kept it or returned it.', 'A red line says how much is still owed.'] },
  actions: { sel: `${CARD.split(', ').map((s) => `${s} > .ii-actions`).join(', ')}`, hl: 'The buttons of the case', title: 'These act on this case.', points: ['The buttons you see are the ones you may use on this case as it stands now.', '“Note…” writes a line in its history.', '“＋ Photos” adds pictures while the case is open.', '“Copy for supplier” copies the claim details.', '“History” shows every step, who did it and when.'] },
  group: { sel: '.mr-group > .ii-head', hl: 'One order, several cases', title: 'These cases are about one order.', points: ['Each parcel is its own case under this heading.', 'The line under it adds the parcels together.', TAKE_ALL] },
  csv: { sel: '.ii-filters > .btn', hl: '⬇ CSV', title: 'This saves the cases that are shown.', points: ['The file holds the cases on the screen, with their facts.', 'It is off when no case is shown.'] },
};

const TOURS = {
  load_error: ['error', 'retry', 'report'],
  loading: ['piles', 'tabs', 'report'],
  one_missing: ['error', 'focus'],
  one_opening: ['focus'],
  one: ['focus', 'card', 'facts', 'job', 'resolution', 'actions'],
  not_done: ['claimErr', 'card', 'facts'],
  error: ['error', 'card', 'actions'],
  empty_search: ['search', 'empty', 'tabs'],
  empty_supplier: ['empty', 'tabs', 'piles'],
  empty_new: ['empty', 'tabs', 'report'],
  empty_mine: ['empty', 'tabs'],
  empty_jobs: ['empty', 'tabs'],
  empty: ['empty', 'tabs', 'piles'],
  capped: ['piles', 'search', 'tabs'],
  urgent: ['card', 'group', 'facts', 'actions', 'tabs'],
  take: ['card', 'facts', 'actions', 'tabs', 'piles'],
  late: ['card', 'facts', 'actions', 'tabs'],
  working: ['card', 'facts', 'job', 'actions', 'tabs'],
  waiting: ['card', 'facts', 'actions', 'tabs'],
  jobs_ph: ['job', 'card', 'actions', 'tabs'],
  resolved: ['resolution', 'card', 'csv', 'tabs'],
  all: ['card', 'facts', 'search', 'csv', 'tabs', 'piles'],
  wh_jobs: ['job', 'card', 'facts', 'tabs'],
  wh: ['report', 'card', 'facts', 'actions', 'tabs', 'piles'],
};

export function inboundIssuesTour(key) {
  return (TOURS[INBOUND_ISSUES_HELP[key] ? key : 'wh']).map((p) => P[p]);
}

// The warehouse has no “✋ Take all” button, so its tour does not name it.
const TOUR_WAREHOUSE = tourFor(inboundIssuesTour, new Map([[P.group, withoutPoints(P.group, TAKE_ALL)]]));
/** The walkthrough ONE reader gets (see `inboundIssuesHelpFor`). */
export const inboundIssuesTourFor = (canWork) => (canWork ? inboundIssuesTour : TOUR_WAREHOUSE);
