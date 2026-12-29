// The "?" guide on the Batches page: the list and one open batch (site-wide guide,
// docs/context/page-guide.md). Shown by src/components/PageGuide.jsx:
//   `batchesHelpKey(state)` turns what the screen shows into ONE key,
//   `BATCHES_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `batchesTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/receiving.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the batch, its boxes and its pairs. tone: 'ok' | 'warn' | 'stop'.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `batchesHelpFor({ readOnly, canAudit })` and
// `batchesTourFor(...)`. `BATCHES_HELP` below is the one source of the texts.
import { pickHelp, withoutSteps, withoutPoints, tourFor } from './readers.js';

// Sentences only some readers get (kept here so each is written once).
const RECEIVE_IT = 'If the parcel is in your hand and no batch has it, it was not received yet. Receive it on Receiving.';
const STILL_LINK = 'You can still link a batch to its order';
const EXPECTED_PENCIL = 'The pencil changes how many boxes are expected. Lowering it removes only empty pending boxes above the new number.';
const AUDIT_BUTTONS = 'While the audit waits, it says what to check the contents against, and it has the buttons “Take it” and “Mark audited” for an account that may audit.';
const DELETE_BATCH = 'An account that may change stock also has “Delete batch…”. It removes the batch and all its pairs after you give a reason.';
const BOX_BUTTONS = 'The pencil changes the box number. “Add items” or “Edit box” opens the box for scanning.';
const SIZE_PENCIL = 'The pencil corrects the size when your account may change stock.';
const BAR_BUTTONS = 'An open batch has “Finish batch” and “+ Add box”. A finished batch has “Reopen”.';
const BAR_READ_ONLY = 'An account that can only read sees “← Back” only.';

export const BATCHES_HELP = {
  // ---- the list ----
  list_error: { tone: 'stop', title: 'The batches could not be loaded.',
    why: 'The red message says why. When lists are still shown under it, they are from the last time the page was read and may be old.',
    steps: ['Press “Try again”.', 'If the message comes back, check the connection of this device.'] },
  list_loading: { tone: 'ok', title: 'The batches are loading.',
    why: 'The page is reading the open batches and the recent ones.',
    steps: ['Wait a moment. The lists appear by themselves.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something you pressed did not work. The red message at the top says why.',
    steps: ['Read the red message.', 'If it names another person, that person holds the audit. Ask them, or pick another batch.', 'Look at the batch again before you try once more. The page shows what was saved.'] },
  dates_backwards: { tone: 'stop', title: 'The two dates are the wrong way round.',
    why: '“Received from” is later than “to”, so no batch can match.',
    steps: ['Change one of the two dates.', 'Or press “Clear filters”.'] },
  search_error: { tone: 'stop', title: 'The search could not be run.',
    why: 'The server did not answer the search. This does not mean that no batch has that number.',
    steps: ['Type the search again, or change one character and put it back.', 'If it keeps failing, check the connection of this device.'] },
  search_busy: { tone: 'ok', title: 'The page is searching.',
    why: 'The search looks through every batch, also old ones, inside the filters that are set. It takes a moment.',
    steps: ['Wait for the matches to appear.'] },
  search_none: { tone: 'warn', title: 'No batch matches the search.',
    why: 'No batch that fits the search and the filters above was found.',
    steps: ['Check the digits. For a tracking number the last few digits are enough.', 'A style code, a purchase order or an online order needs at least 3 characters.',
      'If filters are set above the search box, press “Clear filters”. The search only looks inside them.', RECEIVE_IT] },
  search: { tone: 'ok', title: 'These batches match the search.',
    why: 'The search looked through every batch, also old ones, inside the filters that are set. A small line on a row says why it matched, for example by a style code or a purchase order.',
    steps: ['Press a row to open that batch.', 'Press “Clear search” to see the open and the recent batches again.'] },
  filtered: { tone: 'warn', title: 'Filters are on. Not every batch is shown.',
    why: 'The dates, the supplier, the purchase order and the manifest box above the list narrow both lists.',
    steps: ['Press “Clear filters” to see every batch.', 'When a list says no batch matches the filters, the batches are still there. They are only hidden.'] },
  audit_waiting: { tone: 'warn', title: 'Some batches wait for an audit.',
    why: 'A batch with the tag “No manifest · audit pending” was received without a packing list. Somebody has to confirm that everything expected arrived.',
    steps: ['Set the “Manifest” box to “No manifest — needs audit” to see only those batches.', 'Press “Take it” next to a batch to say that you are checking it. Your name then shows on the row for everyone.',
      'Open the batch to check it and to sign it off with “Mark audited”.', 'If the row shows another name, that person has it.'] },
  list_view_only: { tone: 'ok', title: 'You can look up batches here.',
    why: 'This page shows which batch a parcel became and what was in it. Adding boxes, finishing and reopening are done by the warehouse.',
    steps: ['Type a tracking number, a batch code, a style code, a purchase order or an online order in the search box.', 'Press a row to open the batch.', `${STILL_LINK}, and sign off an audit, inside the batch.`] },
  list: { tone: 'ok', title: 'Find a batch, or carry on with an open one.',
    why: '“Open batches” are shipments that are still being received. “Recent batches” are finished ones.',
    steps: ['Press an open batch to add a box to it or to finish it.', 'To find the batch of a parcel, type its tracking number in the search box. The last few digits are enough.',
      'Use the boxes above the search to narrow the lists by date, supplier, purchase order or manifest.', 'A new shipment is started on Receiving, not here.'] },
  // ---- one batch ----
  batch_loading: { tone: 'ok', title: 'The batch is loading.',
    why: 'The page is reading the batch that the address names.',
    steps: ['Wait a moment. The batch appears by itself.'] },
  batch_error: { tone: 'stop', title: 'This batch could not be loaded.',
    why: 'The red message says why. It also shows when the batch was deleted, or when your account may not see it.',
    steps: ['Press “Try again”.', 'Or press “← Batches” to go back to the list.'] },
  batch_merged: { tone: 'ok', title: 'You were taken to the batch this one was merged into.',
    why: 'The batch you opened was merged into another one. Its pairs are in this batch now.',
    steps: ['Carry on in this batch. The old code still finds it.'] },
  batch_audit: { tone: 'warn', title: 'This batch waits for an audit.',
    why: 'It was received without a packing list. Somebody has to confirm that everything expected arrived, and sign for it.',
    steps: ['Read the yellow box. It says what to check the contents against: the purchase order, or the supplier.', 'Press “Take it” to say that you are checking this batch.',
      'When everything is checked, press “Mark audited”. Write what you checked it against, and press “Sign off the audit”. Your name goes on it.',
      'An audit that is signed off cannot be signed again.'] },
  batch_audit_held: { tone: 'warn', title: 'Somebody else is doing this audit.',
    why: 'Another person pressed “Take it” on this batch, so “Mark audited” is grey for you.',
    steps: ['Leave this batch to them, or ask them to release it.', 'You can still read everything on the page.'] },
  batch_audit_view: { tone: 'ok', title: 'This batch waits for an audit.',
    why: 'It was received without a packing list. A person who may audit has to sign it off.',
    steps: ['The yellow box says what the contents are checked against, and who has taken the audit.', 'You can read the batch, but you cannot sign it.'] },
  batch_link_hint: { tone: 'warn', title: 'This batch was probably received without picking its order.',
    why: 'The tracking number of this batch is on a label of a purchase order. The yellow line names the order.',
    steps: ['Press “Link to …” with the order’s code to tie this batch to that order. The order then counts these pairs as received.', 'If it is another order, press “Another order…” and pick it.',
      'If the parcel was bought from an online store, press “Link to an online order”.'] },
  batch_view_only: { tone: 'ok', title: 'You can read this batch.',
    why: 'The page shows what came in: the supplier, the order, the boxes and every pair. Changing boxes and pairs is done by the warehouse.',
    steps: ['Press a box to see the pairs in it.', 'Press “PDF” or “CSV” under “Manifest report” to download the list of pairs.', 'Press “← Batches” to go back to the list.'] },
  batch_open_pending: { tone: 'warn', title: 'This batch is open, and some boxes are not scanned yet.',
    why: 'A box marked “pending” is on the batch, but nothing is scanned into it. A box marked “reopened” has pairs and was opened again.',
    steps: ['Press “Add items” on a pending box to scan pairs into it. Press “Edit box” on a box that already has pairs.', 'Press “+ Add box” only for a box that is not in the list at all.',
      'If a box number is wrong, press the pencil on its row and type the number that is printed on the carton.', 'When every box is in, press “Finish batch”. While boxes are pending the page asks first.'] },
  batch_open: { tone: 'ok', title: 'This batch is open.',
    why: 'More boxes can be added to an open batch. Every box in the list is received.',
    steps: ['Press “+ Add box” to receive another box of this shipment.', 'To fix a box you already submitted, press “Edit box” on its row. It opens with its pairs listed.',
      'When the shipment is complete, press “Finish batch”. The batch is then Done. When it belongs to a purchase order, the order is checked against what arrived, and the office is told about a difference.',
      'Press the pencil next to the box count when the number of boxes expected is wrong.'] },
  batch_done: { tone: 'ok', title: 'This batch is finished.',
    why: 'The batch is Done. Its pairs are recorded in this batch, each with its own status.',
    steps: ['To fix or add to a box, press “Edit box” on its row. The box and the batch open again.', 'To add a whole new box, press “Reopen” first, and then “+ Add box”.',
      'Press the pencil next to a pair’s size to correct the size. Print its label again afterwards.', 'Press “PDF” or “CSV” under “Manifest report” to download the list of pairs.',
      '“Delete batch…” removes the batch and every pair in it. It asks for a reason, and it is refused while a pair is Sold or Shipped.'] },
};

// ---- one object per reader ------------------------------------------------------------------
// Keys every reader can get: what cannot be read, a red message, the search, the filters.
const SHARED_KEYS = ['list_error', 'list_loading', 'error', 'dates_backwards', 'search_error', 'search_busy', 'search_none', 'search', 'filtered',
  'batch_loading', 'batch_error', 'batch_merged', 'batch_link_hint'];
// The warehouse and admins change boxes and pairs; the PH team (`readOnly`) only reads.
const EDIT_KEYS = ['list', 'batch_open_pending', 'batch_open', 'batch_done'];
const READ_KEYS = ['list_view_only', 'batch_view_only'];
// An account that may audit (`canAudit`) takes and signs an audit; any other only reads it.
const AUDIT_KEYS = ['audit_waiting', 'batch_audit', 'batch_audit_held'];
const NO_AUDIT_KEYS = ['batch_audit_view'];
function build(readOnly, canAudit) {
  const swap = {};
  // A reader who cannot receive is not sent to Receiving, and one who cannot audit is not told to sign.
  if (readOnly) swap.search_none = withoutSteps(BATCHES_HELP.search_none, RECEIVE_IT);
  if (readOnly && !canAudit) swap.list_view_only = { ...BATCHES_HELP.list_view_only, steps: [...BATCHES_HELP.list_view_only.steps.slice(0, 2), `${STILL_LINK}, inside the batch.`] };
  return pickHelp(BATCHES_HELP, [...SHARED_KEYS, ...(readOnly ? READ_KEYS : EDIT_KEYS), ...(canAudit ? AUDIT_KEYS : NO_AUDIT_KEYS)], swap);
}
const HELP = { edit: build(false, true), edit_no_audit: build(false, false), read: build(true, true), read_no_audit: build(true, false) };
const reader = ({ readOnly = false, canAudit = !readOnly } = {}) => `${readOnly ? 'read' : 'edit'}${canAudit ? '' : '_no_audit'}`;

/**
 * The texts ONE reader can open. `readOnly` = the PH team's view, `canAudit` = may take and
 * sign a no-manifest audit (the same two props the page itself takes, with the same defaults).
 */
export const batchesHelpFor = (r) => HELP[reader(r)];
/** The text used when the key is not one of this reader's (it never should be). */
export const batchesFallback = ({ readOnly = false } = {}, view = 'list') => (view === 'batch' ? (readOnly ? 'batch_view_only' : 'batch_done') : readOnly ? 'list_view_only' : 'list');

/**
 * Which text fits the screen. On the list: what cannot be read, then a red message, then the
 * search (it replaces the two lists), then the filters, then audits that wait. On a batch: a
 * red message, then the audit, then the missing order, then open / done.
 *   list:  s = { view:'list', error, listError, loaded, readOnly, searching, searchBusy, searchError,
 *                hits, filtering, datesBackwards, open, recent, auditPending, canAudit }
 *   batch: s = { view:'batch', error, readOnly, isOpen, merged, auditPending, canAudit,
 *                auditHeldByOther, unlinked, trackingMatch, boxes, pendingBoxes, items }
 * (A batch tied to no order has no key of its own: most batches are like that. The "link" tour step covers it.)
 */
export function batchesHelpKey(s = {}) {
  if (s.view === 'batch') {
    if (s.error) return 'error';
    if (s.auditPending) return !s.canAudit ? 'batch_audit_view' : s.auditHeldByOther ? 'batch_audit_held' : 'batch_audit';
    if (s.unlinked && s.trackingMatch) return 'batch_link_hint';
    if (s.merged) return 'batch_merged';
    if (s.readOnly) return 'batch_view_only';
    if (s.isOpen) return s.pendingBoxes ? 'batch_open_pending' : 'batch_open';
    return 'batch_done';
  }
  if (s.listError && !s.loaded) return 'list_error';
  if (!s.loaded) return 'list_loading';
  if (s.error) return 'error';
  if (s.listError) return 'list_error';
  if (s.datesBackwards) return 'dates_backwards';
  if (s.searching) {
    if (s.searchError) return 'search_error';
    if (s.hits) return 'search';
    return s.searchBusy ? 'search_busy' : 'search_none';
  }
  if (s.filtering) return 'filtered';
  if (s.auditPending && s.canAudit) return 'audit_waiting';
  return s.readOnly ? 'list_view_only' : 'list';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const LIST = {
  listError: { sel: T('batch-list-error'), hl: 'The lists did not load', title: 'The page could not read the batches.', points: ['Press “Try again”.'] },
  error: { sel: T('batch-error'), hl: 'The red message', title: 'Something you pressed did not work.', points: ['The message says why.'] },
  filters: { sel: '.batch-filters', hl: 'The filters', title: 'These boxes narrow both lists.', points: ['“Received from” and “to” are the days the batch was received, in EST.', '“Purchase order” can also show the batches that were not received against any order.', '“Manifest” shows batches with a packing list, or without one and still to audit.', '“Clear filters” is shown when a filter is on.'] },
  search: { sel: '.batch-search', hl: 'The search', title: 'This box finds the batch of a parcel.', points: ['Type a tracking number, a batch code, a style code, a purchase order or an online order.', 'It looks through every batch, also old ones. When filters are set, it looks only inside them.'] },
  open: { sel: '.batch-nav-item', hl: 'One batch', title: 'One line is one batch.', points: ['It shows the batch code, the supplier, the day it was received, its tracking numbers, and how many boxes and items it has.', 'A tag says when the batch is empty, pre-sell, or waiting for an audit.', 'Press the line to open the batch.'] },
  take: { sel: '.batch-nav-item.has-take', hl: 'An audit that waits', title: 'This batch was received without a packing list.', points: ['“Take it” says that you are checking it. Your name then shows here.', 'Open the batch to sign the audit off.'] },
};
const ONE = {
  error: { sel: T('batch-error'), hl: 'The red message', title: 'Something you pressed did not work.', points: ['The message says why.', 'The page under it shows what was saved.'] },
  loadError: { sel: T('batch-load-error'), hl: 'The batch did not load', title: 'The page could not read this batch.', points: ['Press “Try again”, or go back to the list.'] },
  merged: { sel: '.merge-note', hl: 'A merged batch', title: 'The batch you opened was merged into this one.', points: ['Its pairs are here.'] },
  head: { sel: '.batch-page-code', hl: 'The batch', title: 'This line names the batch.', points: ['“Open” means boxes can still be added. “Done” means it is finished.', 'A tag says when the shipment is pre-sell, or waits for an audit.'] },
  po: { sel: '.batch-po', hl: 'The order', title: 'This line says which order the batch belongs to.', points: ['It names the purchase order or the online order, and how the batch was tied to it.', 'When it says the batch was not received against an order, the buttons under it can link one.'] },
  link: { sel: '.batch-po-link', hl: 'Link to an order', title: 'These buttons tie the batch to its order.', points: ['A purchase order then counts the pairs of this batch as received.', 'An online order fills the cost of pairs that have none.', '“Remove the link” takes an online order off again. The pairs and their costs stay.'] },
  progress: { sel: '.batch-progress', hl: 'The count', title: 'This is how much of the batch is in.', points: ['It shows the boxes received out of the boxes expected, or the number of items when the batch has no boxes.', EXPECTED_PENCIL] },
  audit: { sel: '.batch-audit', hl: 'The audit', title: 'This box is about the missing packing list.', points: [AUDIT_BUTTONS, 'After the audit it shows who signed and on which day, in EST, and has no buttons.'] },
  issues: { sel: '.batch-issues', hl: 'Issues and notes', title: 'This is what the receiver wrote down.', points: ['It lists the problems recorded at receiving, the notes and the special rules.'] },
  report: { sel: '.batch-report', hl: 'Manifest report', title: 'These buttons download the batch on paper.', points: ['“PDF” and “CSV” hold every pair counted into this batch, with the dates and the order.', DELETE_BATCH] },
  boxes: { sel: '.box-list', hl: 'The boxes', title: 'One line is one box of the shipment.', points: ['It shows where the parcel is, the box number, its tracking number, the items in it, and whether it is received, reopened or pending.', 'Press the line to see the pairs in the box.', BOX_BUTTONS] },
  items: { sel: '.box-items', hl: 'The pairs', title: 'One line is one pair.', points: ['It shows the 1ID number, the shoe, the style code, the size and the status.', 'Press the 1ID number to open the pair.', SIZE_PENCIL] },
  bar: { sel: '.batch-bar', hl: 'The buttons at the bottom', title: 'These buttons work on the whole batch.', points: ['“← Back” goes to the list.', BAR_BUTTONS, BAR_READ_ONLY] },
};
const LIST_ORDER = ['listError', 'error', 'search', 'filters', 'take', 'open'];
const ONE_ORDER = ['error', 'loadError', 'merged', 'head', 'po', 'link', 'progress', 'audit', 'issues', 'report', 'boxes', 'items', 'bar'];
const FIRST = { batch_audit: ['audit'], batch_audit_held: ['audit'], batch_audit_view: ['audit'], batch_link_hint: ['link'],
  batch_open_pending: ['boxes'], batch_open: ['bar'], audit_waiting: ['take'], filtered: ['filters'], dates_backwards: ['filters'] };
const ONE_KEYS = new Set(Object.keys(BATCHES_HELP).filter((k) => k.startsWith('batch_')));

export function batchesTour(key) {
  const k = BATCHES_HELP[key] ? key : 'list';
  const first = FIRST[k] || [];
  const [parts, order] = ONE_KEYS.has(k) ? [ONE, ONE_ORDER] : [LIST, LIST_ORDER];
  // "error" is used on both views: its step exists in both sets under the same selector.
  return [...first, ...order.filter((p) => !first.includes(p))].map((p) => parts[p]);
}

// A reader's tour names only that reader's buttons: no pencils, "Edit box", "Delete batch…" or
// "Finish batch" for a reader who only reads, and no "Take it" for one who cannot audit.
function buildTour(readOnly, canAudit) {
  const swap = new Map();
  if (readOnly) {
    swap.set(ONE.progress, withoutPoints(ONE.progress, EXPECTED_PENCIL));
    swap.set(ONE.report, withoutPoints(ONE.report, DELETE_BATCH));
    swap.set(ONE.boxes, withoutPoints(ONE.boxes, BOX_BUTTONS));
    swap.set(ONE.items, withoutPoints(ONE.items, SIZE_PENCIL));
    swap.set(ONE.bar, withoutPoints(ONE.bar, BAR_BUTTONS, BAR_READ_ONLY));
  }
  if (!canAudit) { swap.set(ONE.audit, withoutPoints(ONE.audit, AUDIT_BUTTONS)); swap.set(LIST.take, null); }
  return swap.size ? tourFor(batchesTour, swap) : batchesTour;
}
const TOUR = { edit: buildTour(false, true), edit_no_audit: buildTour(false, false), read: buildTour(true, true), read_no_audit: buildTour(true, false) };
/** The walkthrough ONE reader gets (see `batchesHelpFor`). */
export const batchesTourFor = (r) => TOUR[reader(r)];
