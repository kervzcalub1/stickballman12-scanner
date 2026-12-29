// The "?" guide on the Buy Log page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `buyLogHelpKey(state)` turns what the screen shows into ONE key,
//   `BUY_LOG_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `buyLogTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/buy-log.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). Three readers on ONE
// screen: a supplier (their own orders; a payment needs its screenshot; no “Remove”), the PH
// team and admins (every supplier's orders; everything), and the warehouse (reads only). A
// text never promises a button its reader may not have: it says "when … is shown". Two views:
// the list (`view: 'list'`) and one order (`view: 'order'`), each with its own mount. The
// screenshot viewer is a dialog and has no key.

export const BUY_LOG_HELP = {
  // ---- the list ----
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No order is shown.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the orders.',
    why: 'It reads the orders that fit the search and the two dates.',
    steps: ['Wait until the orders appear.'] },
  error: { tone: 'stop', title: 'The list could not be read again.',
    why: 'The red message says why. The orders under it are from the last read that worked, so they may not fit the search and the dates you see now.',
    steps: ['Press “↻ Try again” in the red message.', 'Do not rely on the list, the totals or the files while the red message is shown.'] },
  empty_filters: { tone: 'ok', title: 'No order matches the search and the dates.',
    why: 'The search and the two dates count together.',
    steps: ['Press “Clear” to empty the search and the dates.', 'Check the spelling of the SKU, the order number or the store.'] },
  empty_read_only: { tone: 'ok', title: 'No order has been entered yet.',
    why: 'A supplier or the PH team enters the orders. This account reads them.',
    steps: ['Come back after an order has been entered. It appears in the list by itself.'] },
  empty: { tone: 'ok', title: 'No order has been entered yet.',
    why: 'This page keeps the orders bought from a store that gives no receipt.',
    steps: ['Press “＋ New order”.', 'Enter the shoes, the pairs and the cost per pair, and save it.'] },
  capped: { tone: 'warn', title: 'The list may not show every order.',
    why: 'One read returns up to 500 orders, or up to 2,000 with a search or dates. The newest are shown. Older ones may be missing from the list, the totals and the files.',
    steps: ['Type a SKU, an order number or a store in the search box.', 'Or pick an “Ordered from” date and a “to” date that are closer together.'] },
  list_read_only: { tone: 'ok', title: 'Each line is one order bought from a store that gives no receipt.',
    why: 'A supplier or the PH team enters the order, what it cost and what was paid. This account can read every order and cannot change one.',
    steps: ['Press a line to open the order.', 'Read the Receiving label to see whether the pairs have arrived.', 'Type a SKU, an order number or a store in the search box to find an order.',
      'Press “⬇ Excel” or “⬇ CSV” to save the orders that are shown.'] },
  list_supplier: { tone: 'ok', title: 'Each line is one of your orders from a store that gives no receipt.',
    why: 'You enter what you bought and what it cost, and record the payments you sent. The page compares that with what the warehouse received.',
    steps: ['Press “＋ New order” to enter an order as you place it.', 'Press a line to open an order. There you change it, record a payment with its screenshot, and link the purchase order it ships on.',
      'Read the Payment label and the Receiving label on each line.', 'Press “⬇ Excel” or “⬇ CSV” to save the orders that are shown.'] },
  list: { tone: 'ok', title: 'Each line is one order a supplier bought from a store that gives no receipt.',
    why: 'The order says what was bought and what it cost. The payments and the linked purchase orders say what was paid and what arrived.',
    steps: ['Press a line to open an order. There you change it, record or remove a payment, and link the purchase order it ships on.', 'Press “＋ New order” to enter an order for a supplier.',
      'Read the Payment label and the Receiving label on each line.', 'Type a SKU, an order number or a store in the search box, or pick dates, to make the list shorter.', 'Press “⬇ Excel” or “⬇ CSV” to save the orders that are shown.'] },

  // ---- one order ----
  order_load_error: { tone: 'stop', title: 'This order was not loaded.',
    why: 'The red message says why. Nothing of the order is shown.',
    steps: ['Press “↻ Try again”.', 'When the message says the order no longer exists, press “← All orders”.'] },
  order_loading: { tone: 'ok', title: 'The page is opening the order.',
    why: 'It reads the order, its payments and its purchase orders.',
    steps: ['Wait until the order appears.'] },
  camera: { tone: 'ok', title: 'The camera is open to scan box barcodes.',
    why: 'Each box barcode that the camera reads and that is found adds one pair of that shoe to the lines.',
    steps: ['Hold the barcode of the box in front of the camera.', 'Read the line under the scan box. It says which shoe was added, or that no shoe was found.', 'Press the camera button again to close the camera.', 'Then type the cost per pair on the new lines, and save.'] },
  proof_open: { tone: 'ok', title: 'You are adding a screenshot to a payment.',
    why: 'The screenshot is how a payment is checked. One payment holds up to 6 pictures.',
    steps: ['Press “Take photo” or “Gallery” and pick the picture of the payment.', 'Press the button that starts with “Save screenshot”. The picture is added to that payment.', 'Press “Cancel” to close this box without adding a picture.'] },
  order_error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message says what was refused, and why. It is in the card where you pressed the button. What you typed is still in the boxes.',
    steps: ['Read the red message.', 'When it names a line, correct the SKU, the pairs or the cost on that line. Empty lines are not counted, so line 1 is the first line with something typed.',
      'When it says a payment or a purchase order was already removed, look at the card as it is now.', 'Then do the step again.'] },
  order_stale: { tone: 'warn', title: 'This order could not be read again.',
    why: 'The red message under the order code says so. The payments and the received pairs that are shown may be old.',
    steps: ['Press “↻ Try again” in the red message.', 'What you typed and did not save is kept.'] },
  scan_bad: { tone: 'warn', title: 'The last scan added nothing.',
    why: 'The line under the scan box says why: no shoe was found for that code, or the guide was open when you scanned.',
    steps: ['Scan the barcode again, or type the SKU in the scan box and press “Add”.', 'When the shoe is still not found, type the SKU, the name, the pairs and the cost straight into a line of the table.'] },
  new_read_only: { tone: 'stop', title: 'This account cannot enter an order.',
    why: 'This account reads the Buy Log. A supplier or the PH team enters the orders.',
    steps: ['Press “← All orders” to go back to the list.'] },
  new_staff: { tone: 'ok', title: 'You are entering a new order for a supplier.',
    why: 'The order is a record of what the supplier bought and what it cost. It is saved under the supplier you pick, and that supplier sees it too.',
    steps: ['Pick the supplier in “Whose order”. Only suppliers with “Keep a buy log” switched on are listed.', 'Type the store, the order number when there is one, and the order date.',
      'Scan a box barcode, or type a SKU in the scan box and press “Add”. You can also type straight into a line of the table.', 'Type the pairs and the cost per pair on every line. Type the size only when you know it.',
      'Press “Save the order”. The order gets a number that starts with BL, and the Payments card and the “Shipped and received” card appear.'] },
  new: { tone: 'ok', title: 'You are entering a new order.',
    why: 'The order is your record of what you bought and what it cost. The team sees it as soon as it is saved.',
    steps: ['Type the store, the order number when there is one, and the order date.', 'Scan a box barcode, or type a SKU in the scan box and press “Add”. You can also type straight into a line of the table.',
      'Type the pairs and the cost per pair on every line. Type the size only when you know it.', 'Press “Save the order”. The order gets a number that starts with BL, and the Payments card and the “Shipped and received” card appear.'] },
  unsaved: { tone: 'warn', title: 'This order has changes that are not saved.',
    why: 'What you changed in the order or its lines is only on this screen until you save it.',
    steps: ['Press “Save changes” to keep them.', 'To drop them, press “← All orders”. The page asks before it leaves.'] },
  order_read_only: { tone: 'ok', title: 'You can read this order, and you cannot change it.',
    why: 'A supplier or the PH team enters the order and its payments. The warehouse reads it to see what is coming.',
    steps: ['Read the two labels next to the order number: the payment and the receiving.', 'Read the “Shipped and received” table to see, for each SKU, how many pairs were ordered, shipped and received.', 'Press “← All orders” to go back to the list.'] },
  overpaid: { tone: 'warn', title: 'More was paid than this order costs.',
    why: 'The Payment label says “Overpaid”. The payments add up to more than the pairs times their cost.',
    steps: ['Check the pairs and the cost per pair on every line. When one is wrong, correct it and press “Save changes”.', 'Check the payments for one that was recorded twice.',
      'Press “Remove” next to a payment that is wrong. It takes that payment off after asking you.'] },
  no_proof: { tone: 'warn', title: 'A payment has no screenshot.',
    why: 'The Screenshot column of that payment says “no screenshot”. The screenshot is how a payment is checked.',
    steps: ['Press “＋ Add” next to it.', 'Press “Take photo” or “Gallery” and pick the picture of the payment.', 'Press the button that starts with “Save screenshot”.'] },
  to_pay: { tone: 'warn', title: 'This order is not fully paid.',
    why: 'The Payment label says “Unpaid” or “Partly paid”. The heading of the Payments card says how much is still to pay.',
    steps: ['When a payment was sent, go to the Payments card. Pick the day it was paid, type the amount, and pick how it was sent.',
      'Add the screenshot of the payment. When the words above the photo buttons end with “(needed)”, the payment cannot be recorded without it.', 'Press “Record payment”. The payment joins the list and the amount still to pay goes down.'] },
  over_received: { tone: 'warn', title: 'More pairs arrived than this order lists.',
    why: 'The Receiving label says “More received than ordered”. For at least one SKU, the warehouse scanned in more pairs on the linked purchase orders than the order lists.',
    steps: ['Look at the “Shipped and received” table. A mark with a plus sign in the Received column says how many more.', 'When the order is missing pairs that were bought, add them to the lines and press “Save changes”.',
      'When a linked purchase order also carries the same SKU for another order, those pairs are counted here too. Check which order they belong to.'] },
  no_po: { tone: 'warn', title: 'No purchase order is linked to this order.',
    why: 'Shipped and received pairs are counted from the purchase orders linked here. With none linked, the Receiving label stays “No PO linked”.',
    steps: ['In the “Shipped and received” card, pick the purchase order in “Pick a purchase order…” and press “Link”.', 'When the card says there is no purchase order to link yet, come back after one has been made for the shipment.'] },
  order: { tone: 'ok', title: 'This is one order: what was bought, what was paid and what arrived.',
    why: 'The two labels next to the order number say where the payment and the receiving stand.',
    steps: ['“Not shipped” means the linked purchase orders do not list these shoes yet.', '“Shipped, not received” means the linked purchase orders list these shoes, and the warehouse has scanned none in.',
      '“Partly received” means some pairs are still to come, or the sizes that arrived are not the sizes on the order.', '“Received” means every pair on the order is in.',
      'To change the order, type in its boxes and press “Save changes”.'] },
};

/**
 * Which text fits the screen. One order: why nothing is shown, then what the person is doing
 * (the camera, a screenshot being added), then what was refused or could not be read, then a
 * scan that added nothing, then the form being filled or changed, then things to do now
 * (money first), then the ordinary order. The list: why nothing is shown, then a failed
 * re-read, then the exact reason it is empty, then a cut list, then the list by reader.
 *   order: s = { view: 'order', loading, loadFailed, camera, proofOpen, error, stale, scanBad,
 *                isNew, dirty, editable, canAll, payState, noProof, receiving }
 *   list:  s = { view: 'list', loaded, error, rows, filtered, capped, canEdit, canAll }
 */
export function buyLogHelpKey(s = {}) {
  if (s.view === 'order') {
    if (s.loadFailed) return 'order_load_error';
    if (s.loading) return 'order_loading';
    if (s.camera) return 'camera';
    if (s.proofOpen) return 'proof_open';
    if (s.error) return 'order_error';
    if (s.stale) return 'order_stale';
    if (s.scanBad) return 'scan_bad';
    if (s.isNew) return !s.editable ? 'new_read_only' : s.canAll ? 'new_staff' : 'new';
    if (s.dirty) return 'unsaved';
    if (!s.editable) return 'order_read_only';
    if (s.payState === 'over') return 'overpaid';
    if (s.noProof) return 'no_proof';
    if (s.payState === 'unpaid' || s.payState === 'part') return 'to_pay';
    if (s.receiving === 'over') return 'over_received';
    if (s.receiving === 'no_po') return 'no_po';
    return 'order';
  }
  if (!s.loaded) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (!s.rows) return s.filtered ? 'empty_filters' : s.canEdit ? 'empty' : 'empty_read_only';
  if (s.capped) return 'capped';
  return !s.canEdit ? 'list_read_only' : s.canAll ? 'list' : 'list_supplier';
}

const P = {
  // the list
  toolbar: { sel: '[data-guide="bl-toolbar"]', hl: 'Search, dates and files', title: 'These find orders and save them.', points: ['The search reads the SKU and the name of the shoes, the order number, the store, the supplier, the tracking numbers and the order code such as BL-12.',
    '“Ordered from” and “to” are the order dates, in EST. An order with no date counts on the day it was entered.', 'When “Clear” is shown, it empties the search and the dates.',
    '“⬇ Excel” and “⬇ CSV” save the orders that are shown, one row for each shoe line. They are off when no order is shown.', '“＋ New order” opens an empty order.'] },
  failed: { sel: '[data-testid="bl-load-failed"]', hl: 'The list was not loaded', title: 'No order is shown.', points: ['The red message says why.', 'Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="bl-loading"]', hl: 'Loading', title: 'The orders are being read.', points: ['Wait until they appear.'] },
  error: { sel: '[data-testid="bl-error"]', hl: 'The red message', title: 'The list could not be read again.', points: ['The orders below are from the last read that worked.', 'Press “↻ Try again”.'] },
  empty: { sel: '[data-testid="bl-empty"]', hl: 'The empty list', title: 'This line says why no order is shown.', points: ['Either nothing fits the search and the dates, or no order has been entered yet.'] },
  capped: { sel: '[data-testid="bl-capped"]', hl: 'The list may be cut', title: 'This line says how many orders one read returns.', points: ['The newest are shown, and older ones may be missing.', 'Search, or pick dates, to narrow the list.'] },
  totals: { sel: '.bl-totals', hl: 'The totals', title: 'These add up the orders that are shown.', points: ['They are the number of orders, the pairs, the money ordered, the money paid and the balance still to pay.', 'They change with the search and the dates.'] },
  list: { sel: '[data-guide="bl-list"]', hl: 'The orders', title: 'One line is one order.', points: ['“Order” is its code and its order date.', '“Shoes” is the first SKU, and how many other SKUs are on the order.',
    '“Payment” is “Unpaid”, “Partly paid”, “Paid” or “Overpaid”. A partly paid order also says how much is left.', '“Receiving” says whether the pairs have arrived. With a purchase order linked, it also says how many pairs are in.', 'Press a line to open the order.'] },
  // one order
  back: { sel: '[data-guide="bl-back"]', hl: '← All orders', title: 'This goes back to the list.', points: ['When something typed is not saved, the page asks before it leaves.'] },
  oFailed: { sel: '[data-testid="bl-order-failed"]', hl: 'The order was not loaded', title: 'Nothing of the order is shown.', points: ['The red message says why.', 'Press “↻ Try again”.'] },
  oLoading: { sel: '[data-testid="bl-order-loading"]', hl: 'Loading', title: 'The order is being read.', points: ['Wait until it appears.'] },
  head: { sel: '.bl-head', hl: 'The order and its two labels', title: 'This says which order is open.', points: ['On a saved order, two labels follow the order code and the supplier.', 'The first is the payment: “Unpaid”, “Partly paid”, “Paid” or “Overpaid”.',
    'The second is the receiving: “No PO linked”, “Not shipped”, “Shipped, not received”, “Partly received”, “Received” or “More received than ordered”.'] },
  stale: { sel: '[data-testid="bl-order-stale"]', hl: 'The red message', title: 'The order could not be read again.', points: ['What is shown may be old.', 'Press “↻ Try again”.'] },
  form: { sel: '[data-guide="bl-form"]', hl: 'Store, order number, date and note', title: 'These say where and when the order was placed.', points: ['On a new order entered by the team, “Whose order” picks the supplier.', 'The order date is in EST.', 'The boxes cannot be changed when this account can only read the order.'] },
  scan: { sel: '[data-guide="bl-scan"]', hl: 'The scan box', title: 'This adds shoes to the lines.', points: ['A box barcode adds the shoe with its size, and one more pair for each scan.', 'A typed SKU and “Add” adds a line for that shoe. You then type the pairs and the cost.', 'The camera button opens and closes the camera, to scan with this device.'] },
  scanNote: { sel: '[data-testid="bl-scan-note"]', hl: 'The answer to the last scan', title: 'This line says what the last code did.', points: ['It names the shoe that was added, or says that nothing was added and why.'] },
  lines: { sel: '[data-guide="bl-lines"]', hl: 'The shoes', title: 'One line is one shoe, or one size of a shoe.', points: ['The SKU, the pairs and the cost per pair are needed. The name and the size are optional.', 'A SKU typed here fills the shoe name when you leave the box, if the shoe is found and the name is empty.',
    'When “✕” is shown at the end of a line, it takes that line off the order once you save.', 'When “＋ Add a shoe” is shown under the table, it adds an empty line.'] },
  oError: { sel: '[data-testid="bl-order-error"]', hl: 'The red message', title: 'This says what was refused.', points: ['Read it before you go on.', 'It goes away when you do the next step.'] },
  save: { sel: '[data-guide="bl-save"]', hl: 'Save and delete', title: 'These keep or delete the order.', points: ['The first button saves. It reads “Save the order” on a new order and “Save changes” on a saved one.', '“Save changes” stays off while nothing on the order has been changed.',
    'When “Delete this order” is shown, it deletes the order with its lines, payments and purchase order links, after asking you.', 'For a supplier, the delete is refused once the order has a payment or a purchase order on it.'] },
  payments: { sel: '[data-guide="bl-payments"]', hl: 'Payments', title: 'This card is the money paid for this order.', points: ['The heading says how much is paid, of how much, and what is still to pay.', 'When payments are listed, each line is one payment: the day, the amount, how it was sent, who sent it and who recorded it.',
    'Press a small picture to see the screenshot. “no screenshot” means the payment has none.', 'When “＋ Add” is shown, it adds a screenshot to that payment.', '“Remove” takes the payment off after asking you.'] },
  addproof: { sel: '[data-guide="bl-addproof"]', hl: 'Adding a screenshot', title: 'This adds a picture to one payment.', points: ['Press “Take photo” or “Gallery”.', 'Then press the button that starts with “Save screenshot”, or “Cancel”.'] },
  pay: { sel: '[data-guide="bl-pay"]', hl: 'A new payment', title: 'This records a payment.', points: ['Pick the day it was paid, in EST, type the amount, and pick how it was sent.', '“Sent by” and the note are optional.',
    'Add the screenshot of the payment. When the words above the photo buttons end with “(needed)”, it must be added first.', 'Press “Record payment”.'] },
  pos: { sel: '[data-guide="bl-pos"]', hl: 'The purchase orders', title: 'These are the purchase orders this order ships on.', points: ['Each linked purchase order shows its code and its status, and the number of labels when it has any.', 'When a list and “Link” are shown, pick a purchase order of this supplier and press “Link”.',
    'When “✕” is shown next to a purchase order, it unlinks it at once. You can link it again.'] },
  received: { sel: '[data-guide="bl-received"]', hl: 'Shipped and received', title: 'This card compares the order with what arrived.', points: ['“Ordered” is the pairs on this order.', '“Shipped” is what the box lists of the linked purchase orders say.', '“Received” is what the warehouse scanned in on those purchase orders.',
    '“Still to come” is the pairs not received yet, or “all in”.', 'A line marked “not on this order” is a shoe on a linked purchase order that this order does not list.', 'Sizes are compared only when every line of that SKU has a size.'] },
};

// The same parts, worded for a reader who lacks some of the buttons (never a button they do not have).
const P_FOR = {
  supplier: {
    form: { ...P.form, points: ['Type the store, the order number when there is one, the order date and a note.', 'The order date is in EST.'] },
    payments: { ...P.payments, points: [...P.payments.points.slice(0, 3), 'When “＋ Add” is shown, it adds a screenshot to that payment.', 'Only the PH team and admins take a payment off.'] },
  },
  read: {
    toolbar: { ...P.toolbar, points: P.toolbar.points.slice(0, 4) },
    form: { ...P.form, points: ['The order date is in EST.', 'This account reads these boxes and cannot change them.'] },
    lines: { ...P.lines, points: ['Each line has the SKU, the pairs and the cost per pair. The name and the size are there when they were entered.', 'This account reads the lines and cannot change them.'] },
    payments: { ...P.payments, points: P.payments.points.slice(0, 3) },
  },
};

const TOURS = {
  load_error: ['failed'],
  loading: ['loading', 'toolbar'],
  error: ['error', 'toolbar'],
  empty_filters: ['empty', 'toolbar'],
  empty_read_only: ['empty', 'toolbar'],
  empty: ['empty', 'toolbar'],
  capped: ['capped', 'toolbar', 'totals'],
  list_read_only: ['list', 'totals', 'toolbar'],
  list_supplier: ['toolbar', 'list', 'totals'],
  list: ['toolbar', 'list', 'totals'],
  order_load_error: ['oFailed', 'back'],
  order_loading: ['oLoading', 'back'],
  camera: ['scan', 'scanNote', 'lines'],
  proof_open: ['addproof', 'payments'],
  order_error: ['oError', 'lines', 'save'],
  order_stale: ['stale', 'head'],
  scan_bad: ['scanNote', 'scan', 'lines'],
  new_read_only: ['back', 'form'],
  new_staff: ['form', 'scan', 'lines', 'save', 'back'],
  new: ['form', 'scan', 'lines', 'save', 'back'],
  unsaved: ['save', 'lines', 'form', 'back'],
  order_read_only: ['head', 'lines', 'payments', 'received', 'back'],
  overpaid: ['payments', 'lines', 'save', 'head'],
  no_proof: ['payments', 'head'],
  to_pay: ['pay', 'payments', 'head'],
  over_received: ['received', 'pos', 'lines', 'head'],
  no_po: ['pos', 'received', 'head'],
  order: ['head', 'form', 'scan', 'lines', 'save', 'payments', 'pay', 'pos', 'received', 'back'],
};

export function buyLogTour(key) {
  return (TOURS[BUY_LOG_HELP[key] ? key : 'order']).map((p) => P[p]);
}

// ONE HELP OBJECT PER READER. “Every situation” lists every key of the object a mount is given,
// so each reader gets only the texts written for them: 'staff' (PH team, admins), 'supplier',
// 'read' (the warehouse), and nothing but the loading / failed texts while the reader is not known.
const COMMON = ['load_error', 'loading', 'error', 'empty_filters', 'capped', 'order_load_error', 'order_loading', 'order_stale'];
const WORK = ['camera', 'proof_open', 'order_error', 'scan_bad', 'unsaved', 'overpaid', 'no_proof', 'to_pay', 'over_received', 'no_po', 'order'];
const KEYS = {
  staff: [...COMMON, 'empty', 'list', 'new_staff', ...WORK],
  supplier: [...COMMON, 'empty', 'list_supplier', 'new', ...WORK],
  read: [...COMMON, 'empty_read_only', 'list_read_only', 'new_read_only', 'order_read_only'],
};
const TEXT_FOR = {
  supplier: {
    load_error: { ...BUY_LOG_HELP.load_error, steps: ['Press “↻ Try again”.', 'When the message says the buy log is not switched on for your account, ask an admin to switch it on.', 'If it fails again, check the connection of this device and press it once more.'] },
    overpaid: { ...BUY_LOG_HELP.overpaid, steps: [...BUY_LOG_HELP.overpaid.steps.slice(0, 2), 'You cannot take a payment off. Ask the PH team to take off one that is wrong.'] },
  },
};
const pick = (reader) => Object.fromEntries((KEYS[reader] || COMMON).map((k) => [k, TEXT_FOR[reader]?.[k] || BUY_LOG_HELP[k]]));
const HELP_FOR = { staff: pick('staff'), supplier: pick('supplier'), read: pick('read'), none: pick('none') };
export const buyLogReader = (isSupplier, can) => (isSupplier ? 'supplier' : !can ? 'none' : can.edit ? 'staff' : 'read');
export const buyLogHelpFor = (reader) => HELP_FOR[reader] || HELP_FOR.none;
export const buyLogTourFor = (reader) => (key) => (TOURS[buyLogHelpFor(reader)[key] ? key : 'order_loading']).map((p) => P_FOR[reader]?.[p] || P[p]);
