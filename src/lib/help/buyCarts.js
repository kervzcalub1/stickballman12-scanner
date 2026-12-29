// The "?" guide on the Buying Requests LIST (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `buyCartsHelpKey(state)` turns what the screen shows into ONE key,
//   `buyCartsHelpFor(reader)[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `buyCartsTourFor(reader)(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/buy-cart.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// THREE READERS, ONE HELP OBJECT EACH, because "Every situation" lists every key of the object
// the mount is given:
//   the BUYER (a supplier account)  - their own requests, “New request”; no desk piles, no
//                                     buyer box, no word about the desks' buttons or pages;
//   STAFF                           - the four piles, the buyer box, the name badge on an audit;
//   an AUDITOR (staff who audit)    - the same, plus “Take it” / “Release”.
// The one request has its own guide: src/lib/help/buyCart.js.

/** How many rows the server sends at most (`listBuyCarts`, api/_lib/db.js). */
export const BUY_CARTS_CAP = 100;

const SHARED = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No request is shown, so nothing can be opened from the list yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the requests.',
    why: 'It reads the requests of the tab, the search and the filters that are picked.',
    steps: ['Wait until the requests appear.'] },
  error: { tone: 'stop', title: 'The last step was not done.',
    why: 'The red message says what was not done, and why.',
    steps: ['Read the red message.', 'When it says the CSV was not made, no file was downloaded: press the button that starts with “Download CSV” again.', 'Otherwise do the step again.'] },
  selected: { tone: 'ok', title: 'You ticked requests to download.',
    why: 'The ticked requests go into one CSV file, with one row for each shoe and size.',
    steps: ['Press the button that starts with “Download CSV”. The number on it says how many requests go into the file.', 'The page reads each ticked request first, and the button counts them while it does.', 'Only ticked requests that are on the screen go into the file.', 'The button that starts with “Select all” ticks every request in the list. When all are ticked, the same button reads “Select none” and clears the ticks.'] },
  sku_short: { tone: 'warn', title: 'The SKU search is too short to be used.',
    why: 'The search needs at least 3 letters or digits. Until then the list is NOT narrowed by the SKU box.',
    steps: ['Type more of the SKU, for example DD1391-100.', 'Or clear the SKU box.'] },
  empty_sku: { tone: 'ok', title: 'No request has that SKU.',
    why: 'No request on this tab has a pair with the SKU you typed.',
    steps: ['Check the SKU for a typing mistake. Dashes and spaces do not matter.', 'When “Search All” is shown, press it to look through the open and the finished requests together.', 'Clear the SKU box to see the list again.'] },
  empty_done: { tone: 'ok', title: 'No request is finished yet.',
    why: '“Finished” lists the requests that are closed, denied, cancelled or written off.',
    steps: ['Press “Open” to see the requests that are still moving.'] },
  capped: { tone: 'warn', title: `This list shows up to ${BUY_CARTS_CAP} requests.`,
    why: `The page got ${BUY_CARTS_CAP} requests, the most one list holds. The newest are shown, and older ones may be missing.`,
    steps: ['Type a SKU in the search box to find the requests with that shoe. The search also looks through the requests that are not shown.', 'Press “Open” or “Finished” to see one kind only.'] },
  sku: { tone: 'ok', title: 'The list shows the requests with one SKU.',
    why: 'Only the requests that have a pair with the SKU in the search box are listed.',
    steps: ['Press a request to open it.', 'The line beside the box says how many requests were found.', 'Clear the SKU box to see every request again.'] },
};

const ROW_STEPS = ['The label beside the number says where the request stands.', '“Approved” is the shelf price of the approved pairs, “Needed” adds the sales tax, and “Cards” is the gift card money recorded so far.', 'A dash means there is no figure yet.'];

/** The buyer's texts. No desk pile, no buyer box, no “Take it”. */
export const BUY_CARTS_BUYER_HELP = {
  ...SHARED,
  empty_open: { tone: 'ok', title: 'You have no open request.',
    why: '“Open” lists your requests that are still moving.',
    steps: ['Press “New request” when you are heading to a store.', 'Pick the gift cards you need and type the store, then press “Start the request”.', 'Press “Finished” to see your requests that ended.'] },
  empty_all: { tone: 'ok', title: 'You have no request yet.',
    why: 'This tab lists every request you made.',
    steps: ['Press “New request” when you are heading to a store.'] },
  done: { tone: 'ok', title: 'These are your finished requests.',
    why: '“Finished” lists your requests that are closed, denied, cancelled or written off.',
    steps: ['Press a request to open it and read what happened.', ...ROW_STEPS, 'Press “Open” to go back to the requests that are still moving.'] },
  all: { tone: 'ok', title: 'These are all your requests.',
    why: 'This tab lists your open and your finished requests together, newest first.',
    steps: ['Press a request to open it.', ...ROW_STEPS] },
  ready: { tone: 'ok', title: 'These are your open requests.',
    why: 'Each line is one buying request you made. The label says where it stands.',
    steps: ['Press a request to open it. Everything is done inside the request: adding pairs, closing it, the receipt and the packing.', 'Press “New request” to start one for another store.', ...ROW_STEPS] },
};

const QUEUE_STEPS = ['“To approve” lists the requests whose label is “Waiting on approval”.', '“Needs gift cards” lists the approved requests.', '“Waiting on receipts” lists the requests whose cards were released.', '“To audit” lists the requests whose label is “Needs auditing”.'];

/** Staff texts. An auditor gets BUY_CARTS_AUDITOR_HELP, which adds the “Take it” text. */
export const BUY_CARTS_STAFF_HELP = {
  ...SHARED,
  empty_queue: { tone: 'ok', title: 'Nothing is in that pile.',
    why: 'A pile lists the requests waiting for one step. No request is waiting there now, or none from the buyer that is picked.',
    steps: ['Press the pile again, or “Clear filters”, to see the other requests.', 'When a buyer is picked, set the buyer box to “Every buyer”.'] },
  empty_buyer: { tone: 'ok', title: 'That buyer has no request on this tab.',
    why: 'The buyer box shows the requests of one buyer only.',
    steps: ['Set the buyer box to “Every buyer”.', 'Or press “Finished” or “All” to look for this buyer’s requests there.'] },
  empty_open: { tone: 'ok', title: 'No buying request is open.',
    why: '“Open” lists the requests that are still moving. The requests are started by the buyers.',
    steps: ['Press “Finished” to see the requests that ended.'] },
  empty_all: { tone: 'ok', title: 'There is no buying request yet.',
    why: 'This tab lists every request. The requests are started by the buyers.',
    steps: ['Come back when a buyer has started one.'] },
  queue: { tone: 'ok', title: 'The list shows the pile of one step.',
    why: 'The four numbered boxes are piles. Each one lists the requests waiting for one step, whatever tab was picked before.',
    steps: [...QUEUE_STEPS, 'A pile marked “Yours” is one your account works.', 'Press a request to open it.', 'Press the pile again, or “Clear filters”, to leave it.'] },
  buyer: { tone: 'ok', title: 'The list shows the requests of one buyer.',
    why: 'The buyer box is set to one buyer, so the requests of the others are hidden.',
    steps: ['The line beside the box says how many requests are shown.', 'Press a request to open it.', 'Set the box to “Every buyer”, or press “Clear filters”, to see everyone again.'] },
  done: { tone: 'ok', title: 'These are the finished requests.',
    why: '“Finished” lists the requests that are closed, denied, cancelled or written off.',
    steps: ['Press a request to open it and read what happened.', ...ROW_STEPS, 'Press “Open” to go back to the requests that are still moving.'] },
  all: { tone: 'ok', title: 'These are the open and the finished requests together.',
    why: 'This tab lists every request, newest first.',
    steps: ['Press a request to open it.', ...ROW_STEPS, 'Type a SKU in the search box to find the requests with one shoe.'] },
  ready: { tone: 'ok', title: 'These are the open buying requests.',
    why: 'Each line is one request from a buyer. The label says which desk it is waiting for.',
    steps: ['Press a request to open it.', 'Press one of the four numbered boxes to see the pile of one step. A pile marked “Yours” is one your account works.', ...ROW_STEPS,
      'A badge with a name on a request that needs auditing says who took that audit.', 'Tick requests and press the button that starts with “Download CSV” to save them as one file.'] },
};

export const BUY_CARTS_AUDITOR_HELP = {
  ...BUY_CARTS_STAFF_HELP,
  queue_audit: { tone: 'warn', title: 'These requests are waiting for an audit.',
    why: '“To audit” lists the requests whose label is “Needs auditing”.',
    steps: ['Press “Take it” on the request you are going to audit. It goes under your name, so nobody else works on it.', 'A badge with another name means that person took it. Pick another request.', 'Press the request to open it and do the audit there.', 'Press “Release” when you stop before you finish, so somebody else can take it.'],
    tip: 'When the red message says you approved the request, you cannot audit it. Another auditor has to.' },
};

/** The help object of one reader: `{ isBuyer, canAudit }` (canAudit counts for staff only). */
export function buyCartsHelpFor(r = {}) {
  return r.isBuyer ? BUY_CARTS_BUYER_HELP : r.canAudit ? BUY_CARTS_AUDITOR_HELP : BUY_CARTS_STAFF_HELP;
}

/**
 * Which text fits the screen. Order: why nothing is shown (a failed read, a read in progress),
 * then what was not done, then what the person is doing (ticked requests), then a search that
 * is not being used, then the exact reason the list is empty, then the list being cut, then
 * the filter that is on, then the tab.
 *   s = { isBuyer, canAudit, loaded, loadError, error, rows, picked, sku (a search is USED),
 *         skuShort, filter (a pile's status), buyer, view }
 */
export function buyCartsHelpKey(s = {}) {
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.picked) return 'selected';
  if (s.skuShort) return 'sku_short';
  const staff = !s.isBuyer;
  if (!s.rows) {
    if (s.sku) return 'empty_sku';
    if (staff && s.filter) return 'empty_queue';
    if (staff && s.buyer) return 'empty_buyer';
    return s.view === 'done' ? 'empty_done' : s.view === 'all' ? 'empty_all' : 'empty_open';
  }
  if (s.rows >= BUY_CARTS_CAP) return 'capped';
  if (s.sku) return 'sku';
  if (staff && s.filter) return s.filter === 'receipted' && s.canAudit ? 'queue_audit' : 'queue';
  if (staff && s.buyer) return 'buyer';
  return s.view === 'done' ? 'done' : s.view === 'all' ? 'all' : 'ready';
}

const ROW = '.bc-list-cards .bc-card, .bc-table-wrap .bc-row';
const P = {
  loadFailed: { sel: '[data-testid="bc-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['The red message says why the list was not loaded.', 'Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="bc-loading"]', hl: 'Loading', title: 'The requests are being read.', points: ['Wait until they appear.'] },
  error: { sel: '[data-testid="bc-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['Read it before you go on.'] },
  empty: { sel: '[data-testid="bc-empty"]', hl: 'The empty list', title: 'This line says why no request is shown.', points: ['Change the tab, the search or the filters to see other requests.'] },
  views: { sel: '.bc-views', hl: 'Open, Finished, All', title: 'These pick which requests are listed.', points: ['“Open” is the requests that are still moving.', '“Finished” is the requests that are closed, denied, cancelled or written off.', '“All” is both together.'] },
  search: { sel: '.bc-sku-search', hl: 'The SKU box', title: 'This finds the requests with one shoe.', points: ['Type at least 3 letters or digits of the SKU.', 'Dashes and spaces do not matter.', 'The search looks on the tab that is picked.'] },
  pick: { sel: '.bc-pick-bar', hl: 'Select and download', title: 'This saves requests as one CSV file.', points: ['Tick the requests you want, or press the button that starts with “Select all”.', 'Press the button that starts with “Download CSV”.', 'The file has one row for each shoe and size.'] },
  row: { sel: ROW, hl: 'One request', title: 'One line is one buying request.', points: ['It shows the request number, the label that says where it stands, the gift cards asked for and the store.', '“Buyer still adding” or “Still adding” means the buyer has not closed the request yet.', 'Press the line to open the request.'] },
  money: { sel: '.bc-list-cards .bc-card-money, .bc-table-wrap thead', hl: 'Approved, Needed, Cards', title: 'These are the three money figures of a request.', points: ['“Approved” is the shelf price of the approved pairs.', '“Needed” is the shelf price plus the sales tax, which is what the gift cards must cover.', '“Cards” is the gift card money recorded so far.', 'A dash means there is no figure yet.'] },
  // ---- the buyer ----
  newRequest: { sel: '[data-guide="bc-new"]', hl: 'New request', title: 'This starts a request for one store.', points: ['Pick the gift cards you need and type the store.', 'Press “Start the request”. The new request opens, and you add each pair there.'] },
  // ---- staff ----
  queues: { sel: '.bc-queues', hl: 'The four piles', title: 'Each box is the pile of one step.', points: [...QUEUE_STEPS, 'A pile marked “Yours” is one your account works.', 'Press a pile to list it, and press it again to leave it.'] },
  buyerBox: { sel: '[data-guide="bc-buyer"]', hl: 'The buyer box', title: 'This lists the requests of one buyer.', points: ['The number beside each name is how many of that buyer’s requests are still open.', 'Set it to “Every buyer” to see everyone.'] },
  badge: { sel: '.bc-list .presence-badge', hl: 'The name on an audit', title: 'This says who took the audit of this request.', points: ['An auditor takes a request before working on it, so two people never audit the same one.'] },
  // ---- an auditor ----
  take: { sel: '.bc-list .audit-take', hl: 'Take it', title: 'This puts an audit under your name.', points: ['Press “Take it” before you start the audit.', 'A badge with another name means that person took it.', 'Press “Release” to hand it back when you stop.'] },
};

const SHARED_TOURS = {
  load_error: ['loadFailed', 'views'],
  loading: ['loading', 'views'],
  error: ['error', 'pick', 'row'],
  selected: ['pick', 'row'],
  sku_short: ['search', 'views'],
  empty_sku: ['search', 'empty', 'views'],
  empty_done: ['empty', 'views'],
  capped: ['search', 'views', 'row'],
  sku: ['search', 'row', 'money', 'views'],
};
const BUYER_TOURS = {
  ...SHARED_TOURS,
  empty_open: ['empty', 'newRequest', 'views'],
  empty_all: ['empty', 'newRequest', 'views'],
  done: ['row', 'money', 'views', 'pick'],
  all: ['row', 'money', 'views', 'search', 'pick'],
  ready: ['row', 'money', 'newRequest', 'views', 'search', 'pick'],
};
const STAFF_TOURS = {
  ...SHARED_TOURS,
  empty_queue: ['empty', 'queues', 'buyerBox'],
  empty_buyer: ['empty', 'buyerBox', 'views'],
  empty_open: ['empty', 'views'],
  empty_all: ['empty', 'views'],
  queue: ['queues', 'row', 'money', 'badge'],
  buyer: ['buyerBox', 'row', 'money', 'views'],
  done: ['row', 'money', 'views', 'pick'],
  all: ['row', 'money', 'views', 'search', 'pick'],
  ready: ['queues', 'row', 'money', 'badge', 'views', 'search', 'buyerBox', 'pick'],
};
const AUDITOR_TOURS = { ...STAFF_TOURS, queue_audit: ['take', 'row', 'queues'] };

const tourOf = (help, tours) => (key) => (tours[help[key] ? key : 'ready']).map((p) => P[p]);
export const buyCartsBuyerTour = tourOf(BUY_CARTS_BUYER_HELP, BUYER_TOURS);
export const buyCartsStaffTour = tourOf(BUY_CARTS_STAFF_HELP, STAFF_TOURS);
export const buyCartsAuditorTour = tourOf(BUY_CARTS_AUDITOR_HELP, AUDITOR_TOURS);

/** The tour of one reader, the same choice as `buyCartsHelpFor`. */
export function buyCartsTourFor(r = {}) {
  return r.isBuyer ? buyCartsBuyerTour : r.canAudit ? buyCartsAuditorTour : buyCartsStaffTour;
}
