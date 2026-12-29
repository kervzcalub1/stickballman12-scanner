// The "?" guide on the Rescale Requests page: the list (warehouse / admin at /rescalereq, PH at
// /ph/request) and PH's "Request Rescale" form (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `rescaleReqHelpKey(state)` turns what the screen shows into ONE key,
//   `RESCALE_REQ_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `rescaleReqTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/rescale.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). A request and its count
// change NO pair: they are a question (PH) and its answer (the warehouse), kept on the request.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given, so the page passes `rescaleReqHelpFor({ canAudit, canCreate })` and
// `rescaleReqTourFor(...)`. `RESCALE_REQ_HELP` below is the one source of the texts.
import { pickHelp, withoutSteps, withoutPoints, tourFor } from './readers.js';

// Sentences only one of the two readers gets (kept here so each is written once).
const PRICES_NOT_FILLED = 'When it is about prices, the Global indicator was not filled in. Type it yourself, or press “↻” again later.';
const PH_TABS = 'On PH’s page there are also “Closed” and “Cancelled”.';

export const RESCALE_REQ_HELP = {
  // ---- PH's form ("+ New request") ----
  form_done: { tone: 'ok', title: 'The request was sent.',
    why: 'It is saved as an Open request. The warehouse sees it on its Rescale Requests page.',
    steps: ['Press “New request” to ask about another shoe.', 'Press “← Requests” to go back to the list.'] },
  form_error: { tone: 'stop', title: 'The request was not sent.',
    why: 'The red message says what is missing, or that the shoe could not be looked up.',
    steps: ['If it asks for the SKU, a size or a custom reason, fill that in.', 'If it says “Lookup failed”, the shoe name was not filled in. You can press “Search” again, or type the name yourself.', 'Press “Submit request” again. Nothing was saved the first time.'] },
  form: { tone: 'ok', title: 'This form asks the warehouse to count one shoe.',
    why: 'You say which shoe, which sizes and how many pairs you believe we have. The warehouse then counts the shelf and both teams see the two numbers side by side.',
    steps: ['Type the SKU and press “Search”. The shoe name is filled in.', 'When the shoe has more than one style code, pick which code the warehouse should count, or leave all of them picked.',
      'Pick the Reason. For “Other”, type your own reason.', 'Type each size and how many pairs you believe we have. Press “+ Add size” for another size.',
      'Press “Submit request”. The request is saved as Open.'],
    tip: 'A request does not change any pair, any price or any listing. It only asks for a count.' },

  // ---- the warehouse's count ----
  audit_camera: { tone: 'ok', title: 'The camera is reading barcodes.',
    why: 'You pressed the camera button. The camera reads the barcode on a box, one box after another, and each one is counted.',
    steps: ['Hold the barcode on the box inside the frame.', 'When the camera reads it, one pair is added to that size.', 'Press the camera button again to close the camera.'] },
  audit_error: { tone: 'stop', title: 'The count was not submitted.',
    why: 'The red message at the top of the list says why. Your count is still on the screen.',
    steps: ['Read the red message.', 'If it asks for a count, give at least one size a number. A size with 0 pairs is a real answer and can be sent.', 'Press “Submit audit” again.'] },
  audit_scan_refused: { tone: 'warn', title: 'Some scans were not counted.',
    why: 'The red box “Scans that didn’t count” lists each of them with the reason. Nothing was added to the count for those scans.',
    steps: ['Read the reason next to each code.', 'When it says the code is the 1ID sticker, scan the barcode on the box or the label inside the tongue of that pair.',
      'When it says the box is another shoe, leave that pair where it is. It is not part of this count.', 'When nobody knows the barcode, count that pair by hand: press “+” on its size.',
      'A box “Counted, with a warning” is different: those pairs WERE counted. The warning says our record has another size for that barcode.'] },
  audit_scan: { tone: 'ok', title: 'You are counting a shelf by scanning.',
    why: 'Every size starts at 0. Each box you scan adds one pair to its size, so the numbers are what is really on the shelf.',
    steps: ['Scan the barcode on each box of this shoe, or the label inside the tongue. Do not scan the 1ID sticker: it is refused.', 'A size that is not on the request gets its own line when you scan it.',
      'Press “↶ Undo last scan” to take back the last box you scanned.', 'For a pair with no barcode you can read, press “+” on its size, or “+ Add size”.',
      'When every pair of this shoe is counted, press “Submit audit”. The request becomes Audited and both teams see your count next to the reported one.'],
    tip: 'Nothing is saved until you press “Submit audit”. “Cancel”, another request’s “🔍 Audit shelf” and “Typing” all ask before your count is thrown away. The count changes no pair and no location.' },
  audit_type: { tone: 'ok', title: 'You are counting a shelf by typing the numbers.',
    why: 'Each size starts with the number PH reported. You change each one to what is really on the shelf.',
    steps: ['Count the pairs of each size on the shelf.', 'Set each size to the number you counted with “−” and “+”, or type it. A size with no pairs is 0.',
      'Press “+ Add size” for a size that is on the shelf but not on the request.', 'Press “Submit audit”. The request becomes Audited and both teams see your count next to the reported one.'],
    tip: 'Pressing “Scanning” starts the count again from 0. The page asks first when you have changed a number.' },

  // ---- PH's own edits ----
  editing: { tone: 'ok', title: 'You are correcting a request.',
    why: 'A request can be corrected only while it is Open. After the warehouse has counted, its numbers can no longer be changed.',
    steps: ['Change the sizes, the numbers, the price, the reason or the note.', 'To point the request at another shoe, type the SKU and press “Search”. The name and the style codes are filled in again.',
      'Press “Save changes”. The warehouse sees the corrected request, and the card says who edited it and when.', 'Press “Discard” to close the form and keep the request as it was.'],
    tip: 'When the warehouse counted the request while this form was open, the save is refused, the red message says so, and the list is read again.' },
  cancelling: { tone: 'warn', title: 'You are about to cancel a request.',
    why: 'A cancelled request leaves the warehouse’s Open list. It cannot be opened again, so a new request is needed if you still want the count.',
    steps: ['Type the reason when you want the warehouse to know it. The reason is shown on the card to both teams.', 'Press “Yes, cancel it”. The request becomes Cancelled.', 'Press “Keep request” to leave it Open.'],
    tip: 'When the warehouse counted it in the meantime, the cancel is refused and the list is read again, so you see their count.' },

  // ---- the list ----
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No request is shown, so nothing here can be counted or changed yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the requests.',
    why: 'It reads the requests of the period and the status that are picked.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'Something was not done.',
    why: 'The red message at the top of the list says what was refused, and why. The list under it may be the one from before.',
    steps: ['Read the red message.', 'When it says the request was already counted, cancelled or changed by somebody else, the list has been read again. Look at the card as it is now.', PRICES_NOT_FILLED, 'Otherwise do the step again.'] },
  empty: { tone: 'ok', title: 'No request is in the list for this period and status.',
    why: 'The list holds only the requests that were MADE in the period picked, and that have the status picked. An older request that is still open is not shown until you pick its period.',
    steps: ['Press “Week” or “Month” to see more days, or go back with “‹”.', 'Press “All” to see the requests of every status in that period.', 'Press “Today” to come back to today.'],
    tip: 'The days are EST days. The number on the Home card counts the open requests of every date, so it can be higher than this list.' },
  plan_unsaved: { tone: 'warn', title: 'A listing plan has changes that are not saved.',
    why: 'You changed a price or a Yes / No in a listing plan. The change is on this screen only until you press “Save plan”.',
    steps: ['Press “Save plan” on that request.', '“✓ Rescale done” stays off on every request until the plans are saved.', 'The page asks before a tab, another period or “+ New request” would leave the changes behind.'] },
  capped: { tone: 'warn', title: 'This list shows up to 500 requests.',
    why: 'The page got 500 requests, and that is the most one list holds. The newest ones are shown, so older requests of this period may be missing from the screen.',
    steps: ['Press “Day” or “Week” to see a shorter period.', 'Pick one status, for example “Open”, in place of “All”.'] },
  to_count: { tone: 'warn', title: 'There are requests to count.',
    why: 'PH asked for a count of these shoes. Each Open card shows the sizes and how many pairs PH believes we have, on the “Reported” line.',
    steps: ['Take the first Open request and go to the shelf of that shoe.', 'Press “🔍 Audit shelf” on its card.', 'Count by scanning the barcode on each box, or press “Typing” and enter the numbers.', 'Press “Submit audit”. The card becomes Audited, and the “Actual” line shows your count: green where it is the same as reported, red where it differs.'],
    tip: 'The list shows the requests made in the period picked. Press “Week” or “Month” to see open requests from earlier days. The count changes no pair. It records the shelf numbers on this request.' },
  counted: { tone: 'ok', title: 'These requests are counted.',
    why: 'No request in this list is waiting for a count. A card shows what PH reported and what the warehouse counted, and under it PH’s listing plan.',
    steps: ['Read the “Actual” line: green means the count is the same as reported, red means it differs.', 'Press “Open” to see the requests that still wait for a count.', 'The listing plan on a card is PH’s. It can be read here, not changed.'] },
  ph_plan: { tone: 'warn', title: 'A counted request is waiting for you.',
    why: 'The warehouse counted the shelf. The “Actual” line is their count: green where it is the same as you reported, red where it differs.',
    steps: ['Read the two lines and the audit note, if there is one.', 'In the listing plan, press “↻” beside “Global indicator” to fill the prices from Alias, or type them. The Final price is worked out from it and can be changed.',
      'Set II, AL, SX and SH for each size as you list it.', 'Press “Save plan”.', 'When the pairs are listed and the count is settled, press “✓ Rescale done”. The request becomes Closed.'],
    tip: 'The plan is a record on the request. It does not change the pairs or any store: the real listing is done on New Inventory.' },
  ph_open: { tone: 'ok', title: 'Your requests, and what the warehouse counted.',
    why: 'An Open request is still waiting for the warehouse. Nothing can be listed from it yet.',
    steps: ['Press “Edit request…” to correct an Open request.', 'Press “Cancel request…” when the count is no longer needed.', 'Press “Nudge…” to nudge the warehouse about it on Telegram. A line next to the button then says who was nudged, or that nobody there has Telegram connected.', 'Press “+ New request” to ask about another shoe.'],
    tip: 'The list shows the requests made in the period picked. Press “Week” or “Month” to see older ones.' },
  ready: { tone: 'ok', title: 'Each card is one request to count a shoe.',
    why: 'PH asks, the warehouse counts, and both teams see the two numbers on the card: “Reported” on top and “Actual” under it.',
    steps: ['Pick the period with “Day”, “Week” or “Month”.', 'Pick a status to see only those requests.', 'Read the small line at the bottom of a card for who asked, who counted and when. The times are EST.'] },
};

// ---- one object per reader ------------------------------------------------------------------
// Keys every reader of the list can get.
const LIST_KEYS = ['load_error', 'loading', 'error', 'empty', 'capped', 'ready'];
// The warehouse and admins at /rescalereq (`canAudit`): the count, never PH's form, edits or plan.
const AUDIT_KEYS = [...LIST_KEYS, 'audit_camera', 'audit_error', 'audit_scan_refused', 'audit_scan', 'audit_type', 'to_count', 'counted'];
// The PH team at /ph/request (`canCreate`): the form, its own edits and the listing plan, never the count.
const PH_KEYS = [...LIST_KEYS, 'form_done', 'form_error', 'form', 'editing', 'cancelling', 'plan_unsaved', 'ph_plan', 'ph_open'];
// Only PH fills prices, so the other readers' "Something was not done." leaves that step out.
const NO_PRICES = { error: withoutSteps(RESCALE_REQ_HELP.error, PRICES_NOT_FILLED) };
const HELP_AUDIT = pickHelp(RESCALE_REQ_HELP, AUDIT_KEYS, NO_PRICES);
const HELP_PH = pickHelp(RESCALE_REQ_HELP, PH_KEYS);
const HELP_LOOK = pickHelp(RESCALE_REQ_HELP, LIST_KEYS, NO_PRICES);

/**
 * The texts ONE reader can open. `canAudit` = the warehouse / an admin on Rescale Requests,
 * `canCreate` = the PH team. The page is mounted with one of the two; with both, every text
 * applies, and with neither only the list's own.
 */
export function rescaleReqHelpFor({ canAudit = false, canCreate = false } = {}) {
  if (canAudit && canCreate) return RESCALE_REQ_HELP;
  return canAudit ? HELP_AUDIT : canCreate ? HELP_PH : HELP_LOOK;
}

/**
 * Which text fits the screen. Order: PH's form; then what the person is DOING (a count, an
 * edit, a cancel); then why nothing is shown; then a refusal; then things to notice; then the
 * ordinary states by role.
 *   s = { form: ''|'new'|'done', formError, auditing, auditMode: 'scan'|'type', auditCam, refused,
 *         editing, cancelling, loaded, error, rows, capped, dirty, canAudit, canCreate, open, audited,
 *         counted (a request in the list is Audited or Closed) }
 */
export function rescaleReqHelpKey(s = {}) {
  if (s.form === 'done') return 'form_done';
  if (s.form) return s.formError ? 'form_error' : 'form';
  if (s.auditing) {
    if (s.auditMode !== 'type' && s.auditCam) return 'audit_camera';
    if (s.error) return 'audit_error';
    if (s.auditMode === 'type') return 'audit_type';
    return s.refused ? 'audit_scan_refused' : 'audit_scan';
  }
  if (s.editing) return 'editing';
  if (s.cancelling) return 'cancelling';
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (!s.rows) return 'empty';
  if (s.dirty) return 'plan_unsaved';
  if (s.capped) return 'capped';
  if (s.canAudit) return s.open ? 'to_count' : s.counted ? 'counted' : 'ready';
  if (s.canCreate) return s.audited ? 'ph_plan' : s.open ? 'ph_open' : 'ready';
  return 'ready';
}

const P = {
  // the form
  formFields: { sel: '.batch-form', hl: 'The shoe', title: 'This part says which shoe to count.', points: ['Type the SKU and press “Search”. The shoe name is filled in from the catalogue.', 'The Reason tells the warehouse why you ask.', 'The price and the note are optional.'] },
  formSizes: { sel: '.size-rows', hl: 'Sizes and quantities', title: 'These are the sizes and how many pairs you believe we have.', points: ['Type one size on each line, with its number of pairs.', 'Press “+ Add size” for another line, and “×” to remove a line.', 'The same size on two lines is added together.'] },
  formError: { sel: '.card .error.mt', hl: 'The red message', title: 'This message says why the request was not sent.', points: ['Fix what it names and press “Submit request” again.'] },
  formBar: { sel: '.batch-bar', hl: 'The buttons', title: 'These send the request or go back.', points: ['“Submit request” saves it as Open.', 'The other button goes back without saving. The page asks first when you have typed something.'] },
  formDone: { sel: '.modal-actions', hl: 'The buttons', title: 'The request is saved.', points: ['“New request” opens an empty form.', 'The other button goes back.'] },
  // the list
  error: { sel: '[data-testid="rc-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['Read it before you go on.'] },
  retry: { sel: '[data-testid="rc-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again”.'] },
  dates: { sel: '.cal-bar .cal-modes', hl: 'Day, Week, Month', title: 'These pick the period.', points: ['The list holds the requests that were made in that period, in EST.', 'The arrows next to them go one period back or forward, and “Today” comes back.'] },
  tabs: { sel: '[data-guide="status-tabs"]', hl: 'The status buttons', title: 'These pick which requests are listed.', points: ['“Open” is waiting for the warehouse’s count.', '“Audited” is counted and waiting for PH.', '“All” is every status in the period.', PH_TABS] },
  capped: { sel: '[data-testid="rc-capped"]', hl: 'The note', title: 'This list shows up to 500 requests.', points: ['Older requests of this period may be missing.', 'Pick a shorter period to see them.'] },
  empty: { sel: '[data-testid="rc-empty"]', hl: 'The empty list', title: 'No request was made in this period with this status.', points: ['Pick a longer period, or another status.'] },
  card: { sel: '.rc-item', hl: 'One request', title: 'One card is one request.', points: ['The top line is the shoe. Under it are the style code, the reason and the price PH gave.', 'The label on the right is its status: Open, Audited, Closed or Cancelled.', 'The notes of PH and of the warehouse are under the table.'] },
  compare: { sel: '.rcmp', hl: 'Reported and Actual', title: 'This table compares the two counts.', points: ['“Reported” is how many pairs of each size PH believes we have.', '“Actual” is what the warehouse counted. It shows “—” until the count is in.', 'A green number is the same as reported. A red number differs.'] },
  auditStart: { sel: '[data-guide="audit-start"]', hl: '🔍 Audit shelf', title: 'This button starts the count.', points: ['Press it when you are at the shelf of this shoe.', 'One request is counted at a time.'] },
  auditMode: { sel: '.rc-audit-mode', hl: 'Count by', title: 'This picks how you count.', points: ['“Scanning” starts every size at 0 and adds one pair for each box you scan.', '“Typing” starts from the numbers PH reported, and you correct them.', 'Changing it starts the count again. The page asks first.'] },
  auditScan: { sel: '.rc-audit-scan', hl: 'The scan box', title: 'Scan each box of this shoe here.', points: ['Scan the barcode on the box, or the label inside the tongue.', 'The 1ID sticker is refused: it only repeats the size we have on record.', 'The camera button opens the camera of this device.'] },
  auditCam: { sel: '.rc-audit .scanner', hl: 'The camera', title: 'The camera reads one barcode after another.', points: ['Hold a barcode inside the frame.', 'Press the camera button again to close it.'] },
  auditRows: { sel: '.rc-audit:not(.rc-edit) .size-line', hl: 'One size', title: 'One line is one size and its count.', points: ['“−” and “+” change the number by one pair.', '“N scanned” says how many of them came from a scan.', '“×” removes the line.'] },
  auditFails: { sel: '.rc-audit-fails:not(.rc-audit-warns)', hl: 'Scans that didn’t count', title: 'These scans added nothing.', points: ['Each line has the code and the reason.', 'The list stays until the count is submitted or cancelled.'] },
  auditWarns: { sel: '.rc-audit-warns', hl: 'Counted, with a warning', title: 'These scans were counted.', points: ['The box says one size and our record says another.', 'The pair is counted at the size on the box.'] },
  auditSend: { sel: '.rc-audit:not(.rc-edit) .ph-edit-actions', hl: 'Submit audit', title: 'These finish or leave the count.', points: ['“Submit audit” saves the count and the note. The request becomes Audited.', '“Cancel” closes the count. The page asks first when you have counted something.'] },
  phActions: { sel: '[data-guide="ph-actions"]', hl: 'Edit, Cancel, Nudge', title: 'These are for an Open request.', points: ['“Edit request…” corrects it.', '“Cancel request…” withdraws it.', '“Nudge…” nudges the warehouse on Telegram, once an hour at most. A line next to the button then says who was nudged, or that nobody there has Telegram connected.'] },
  edit: { sel: '.rc-edit', hl: 'The edit form', title: 'This form corrects the request.', points: ['“Save changes” saves it for both teams.', '“Discard” closes the form and changes nothing.'] },
  cancel: { sel: '.rc-cancel', hl: 'Cancel this request?', title: 'This asks you to confirm.', points: ['“Yes, cancel it” makes the request Cancelled.', '“Keep request” leaves it Open.'] },
  plan: { sel: '.rc-listing', hl: 'Listing plan', title: 'This is PH’s plan for the counted sizes.', points: ['Each line is one size and the number the warehouse counted.', 'II, AL, SX and SH say where that size is listed.', 'It is a record on the request. It changes no pair and no store.'] },
  close: { sel: '.rc-listing-close', hl: '✓ Rescale done', title: 'This button ends the request.', points: ['Press it when the pairs are listed and the count is settled.', 'The request becomes Closed.', 'It is off while a listing plan has changes that are not saved.'] },
};

const TOURS = {
  form_done: ['formDone'],
  form_error: ['formError', 'formFields', 'formSizes', 'formBar'],
  form: ['formFields', 'formSizes', 'formBar'],
  audit_camera: ['auditCam', 'auditRows', 'auditFails', 'auditWarns', 'auditSend'],
  audit_error: ['error', 'auditRows', 'auditSend'],
  audit_scan_refused: ['auditFails', 'auditWarns', 'auditScan', 'auditRows', 'auditSend'],
  audit_scan: ['auditMode', 'auditScan', 'auditRows', 'auditWarns', 'auditSend'],
  audit_type: ['auditMode', 'auditRows', 'auditSend'],
  editing: ['edit', 'compare'],
  cancelling: ['cancel'],
  load_error: ['error', 'retry'],
  loading: ['dates', 'tabs'],
  error: ['error', 'card'],
  empty: ['empty', 'dates', 'tabs'],
  plan_unsaved: ['plan', 'close'],
  capped: ['capped', 'dates', 'tabs'],
  to_count: ['auditStart', 'compare', 'card', 'dates', 'tabs'],
  counted: ['compare', 'plan', 'card', 'tabs', 'dates'],
  ph_plan: ['compare', 'plan', 'close', 'tabs', 'dates'],
  ph_open: ['phActions', 'compare', 'card', 'tabs', 'dates'],
  ready: ['card', 'compare', 'plan', 'dates', 'tabs'],
};

export function rescaleReqTour(key) {
  return (TOURS[RESCALE_REQ_HELP[key] ? key : 'ready']).map((p) => P[p]);
}

// A reader who is not PH has no “Closed” and “Cancelled” buttons, so the tour does not name them.
const TOUR_NOT_PH = tourFor(rescaleReqTour, new Map([[P.tabs, withoutPoints(P.tabs, PH_TABS)]]));
/** The walkthrough ONE reader gets (see `rescaleReqHelpFor`). */
export const rescaleReqTourFor = ({ canCreate = false } = {}) => (canCreate ? rescaleReqTour : TOUR_NOT_PH);
