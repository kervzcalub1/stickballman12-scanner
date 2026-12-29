// The "?" guide on the SUPPLIER PORTAL (site-wide guide, docs/context/page-guide.md): the three
// screens src/screens/SupplierApp.jsx draws itself — the home, the list "Outbound Shipments",
// and one shipment. The other portal pages (Payout Calculator, Buying Requests, Buy Log, Low
// Stock, Pre-sell Listings) are other components with their own guide.
// Shown by src/components/PageGuide.jsx:
//   `supplier…HelpKey(state)` turns what the screen shows into ONE key,
//   `SUPPLIER_…_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `supplier…Tour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/purchase-orders.md.
//
// THE READER IS ALWAYS A SUPPLIER — an outside person. Every line is a complete sentence in
// plain words (owner's general rule, 2026-12-22), and NOTHING here may speak of our internal
// pages, our teams by name, privileges, costs other than the prices the supplier typed, or
// other suppliers. "Every situation" lists every key of the object passed to the mount, so
// each object holds only texts a supplier may read (the spec has a banned-words test).
// A card or button the supplier may not have is always "When … is shown".
// The windows of the shipment (add items, review a box, the closed box) have no key: a
// window's own words are its guide.

// ---------------------------------------------------------------- the home
export const SUPPLIER_HOME_HELP = {
  home: { tone: 'ok', title: 'This is your home page.',
    why: 'Each card opens one part of the work you do with Stickballman12. You see only the cards that are turned on for your account.',
    steps: ['Press “Purchase Orders” to see your shipments, list what is in each box and ship it.',
      'Press “Payout Calculator” when you stand in a store and want to know what a pair pays out.',
      'When another card is shown, the line under its name says what it is for.',
      'Press “How-to” at the top to read the written steps.'] },
};
export function supplierHomeHelpKey() { return 'home'; }

const HOME_P = {
  orders: { sel: '[data-guide="sup-card-orders"]', hl: 'Purchase Orders', title: 'This card opens your shipments.', points: ['It lists every shipment you send to Stickballman12.', 'There you open a new shipment, list what is in each box, ask for shipping labels and ship.'] },
  payout: { sel: '[data-guide="sup-card-payout"]', hl: 'Payout Calculator', title: 'This card opens the calculator.', points: ['It says what a pair pays out, so you can decide in the store whether to buy it.', 'That page has its own “?” guide.'] },
  buying: { sel: '[data-guide="sup-card-buying"]', hl: 'Buying Requests', title: 'This card opens your buying requests.', points: ['There you list what you want to buy and ask for gift cards.', 'That page has its own “?” guide.'] },
  buylog: { sel: '[data-guide="sup-card-buylog"]', hl: 'Buy Log', title: 'This card opens your buy log.', points: ['There you enter what you bought for Stickballman12: the SKU, the pairs and the cost.'] },
  lowstock: { sel: '[data-guide="sup-card-lowstock"]', hl: 'Low Stock', title: 'This card opens the photos of the shoes to look for.', points: ['They are shoes that are low or sold out at Stickballman12.'] },
  presell: { sel: '[data-guide="sup-card-presell"]', hl: 'Pre-sell Listings', title: 'This card opens your pre-sell listings.', points: ['There you list the pairs you are sending, and see what is listed and what sold.'] },
  howto: { sel: '[data-guide="sup-howto"]', hl: 'How-to', title: 'This opens the written steps.', points: ['Press “How-to” to read how each job is done, step by step.'] },
};
export function supplierHomeTour() {
  return ['orders', 'payout', 'buying', 'buylog', 'lowstock', 'presell', 'howto'].map((p) => HOME_P[p]);
}

// ---------------------------------------------------------------- the list "Outbound Shipments"
export const SUPPLIER_LIST_HELP = {
  new_error: { tone: 'stop', title: 'The shipment was not opened.',
    why: 'The red message says what is wrong. Nothing was created.',
    steps: ['Read the red message.', 'When it asks for the number of boxes, type a whole number from 1 to 100 under “How many boxes?”.', 'Press “Open shipment” again.', 'Press “Cancel” to close the form without opening a shipment.'] },
  new: { tone: 'ok', title: 'You are opening a new shipment of shoes.',
    why: 'You open the shipment first, list what you packed, and then ask Stickballman12 for the shipping labels.',
    steps: ['Leave “Shoes” picked under “What are you sending?”.', 'Type how many boxes you packed under “How many boxes?”.',
      'Type a name under “Tag / name” when you want one. It is optional and is shown next to the shipment’s code.',
      'Press “Open shipment”. The shipment is created and opens, with one empty box for each box you counted.',
      'Press “Cancel” to close the form. Nothing is created.'],
    tip: 'A wrong number of boxes can be corrected on the shipment while it is still being packed.' },
  new_boxes: { tone: 'ok', title: 'You are opening a shipment of empty shoe boxes.',
    why: '“Empty shoe boxes” is picked. These are replacement boxes for pairs that came crushed or with no box.',
    steps: ['Type how many shipping cartons you packed under “How many boxes?”.', 'Type a name under “Tag / name” when you want one.',
      'Press “Open shipment”. The shipment is created and opens.', 'On the shipment, each empty shoe box needs its SKU, its size, its dimensions and its cost.',
      'Press “Shoes” when you are sending pairs and not empty boxes.'] },
  new_stores: { tone: 'ok', title: 'You are opening a shipment that several stores ship.',
    why: 'The box “Bought from several stores” is ticked. Each store ships its own boxes, so the list is written store by store.',
    steps: ['Type a name under “Tag / name” when you want one.', 'Press “Open shipment”. The shipment is created and opens with no boxes.',
      'On the shipment, paste what each store is sending with its price, then add each store’s boxes.',
      'Untick the box when you pack and ship every box yourself.'] },
  load_error: { tone: 'stop', title: 'Your shipments were not loaded.',
    why: 'The red message says why. No shipment is shown, so nothing can be opened from the list yet.',
    steps: ['Press “↻ Try again”.', 'When it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading your shipments.',
    why: 'It reads every shipment of your account.',
    steps: ['Wait until the shipments appear.'] },
  error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message says what was refused, and why.',
    steps: ['Read the red message.', 'Do the step again.', 'When it is refused again, send the message to Stickballman12.'] },
  empty: { tone: 'ok', title: 'You have no shipment yet.',
    why: 'No shipment was opened by you, and none was opened for you.',
    steps: ['Press “+ New shipment” when you have boxes packed.', 'Or wait until Stickballman12 opens one for you. It then appears in this list.'] },
  receipt_due: { tone: 'warn', title: 'A shipment is waiting for its drop-off receipt.',
    why: 'A shipment with the label “Upload drop-off receipt” has a box that shipped, and no drop-off receipt was uploaded for it.',
    steps: ['Press that shipment to open it.', 'Find “Receipts” and the box “Drop-off receipt”.', 'Press “Upload drop-off receipt” and pick the photo or the PDF of the paper the courier gave you.',
      'The label leaves the list once a drop-off receipt is on the shipment.'] },
  open: { tone: 'ok', title: 'These are your shipments.',
    why: 'Each card is one shipment. A shipment that says “Filling” or “Labels requested” is still being packed.',
    steps: ['Press a shipment to open it.', 'On a shipment that says “Filling”, list what is in each box, then ask for labels or ship.',
      'A shipment that says “Labels requested” waits for Stickballman12 to add the tracking numbers.', 'Press “+ New shipment” to start another one.'] },
  ready: { tone: 'ok', title: 'These are your shipments.',
    why: 'Each card is one shipment. None of them is being packed now.',
    steps: ['Press a shipment to see its boxes and where each one is.', 'Press “+ New shipment” when you have boxes packed.'] },
};

/**
 * Which text fits the list. Order: the form the person is filling → a list that was not read →
 * a refused step → the empty list → something to do now → the ordinary list.
 *   s = { loaded, loadError, error, formOpen, formKind, formByStore, rows, receiptDue, open }
 */
export function supplierListHelpKey(s = {}) {
  if (s.formOpen) {
    if (s.error) return 'new_error';
    if (s.formByStore) return 'new_stores';
    return s.formKind === 'boxes' ? 'new_boxes' : 'new';
  }
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (!s.rows) return 'empty';
  if (s.receiptDue) return 'receipt_due';
  return s.open ? 'open' : 'ready';
}

const CARD = '.po-list .po-card';
const LIST_P = {
  error: { sel: '[data-testid="sup-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['Read it before you go on.'] },
  retry: { sel: '[data-testid="sup-load-failed"]', hl: 'Try again', title: 'This reads your shipments again.', points: ['Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="sup-loading"]', hl: 'Loading', title: 'The list is being read.', points: ['Your shipments appear here when it is done.'] },
  newBtn: { sel: '.sup-new-btn', hl: '+ New shipment', title: 'This starts a shipment yourself.', points: ['Press it when you have boxes packed.', 'A form opens that asks what you are sending and how many boxes.'] },
  kind: { sel: '.po-kind-seg', hl: 'What are you sending?', title: 'This says what the boxes hold.', points: ['“Shoes” is a shipment of pairs. Each line is a SKU and a size.', '“Empty shoe boxes” is a shipment of replacement boxes. Each line also needs the box’s dimensions and its cost.'] },
  stores: { sel: '.sup-new-check', hl: 'Bought from several stores', title: 'This is for a buy that the stores ship.', points: ['Tick it when each store ships its own boxes to Stickballman12.', 'The shipment then opens with no boxes, and you add the boxes under each store.', 'It is shown only while “Shoes” is picked.'] },
  count: { sel: '.sup-new-grid', hl: 'Boxes and name', title: 'These are the details of the shipment.', points: ['When “How many boxes?” is shown, type a whole number from 1 to 100.', '“Tag / name” is optional. It is shown next to the shipment’s code.'] },
  formActions: { sel: '.sup-new-actions', hl: 'Cancel and Open shipment', title: 'These finish the form.', points: ['“Open shipment” creates the shipment and opens it.', '“Cancel” closes the form and creates nothing.'] },
  empty: { sel: '[data-testid="sup-empty"]', hl: 'The empty list', title: 'This line says that no shipment exists yet.', points: ['A shipment appears here when you open one, or when Stickballman12 opens one for you.'] },
  card: { sel: CARD, hl: 'One shipment', title: 'One card is one shipment.', points: ['The code at the top is the name of the shipment. Use it when you write to Stickballman12.', 'Press the card to open the shipment.'] },
  chips: { sel: `${CARD} .po-card-top`, hl: 'The labels of a shipment', title: 'These labels say where the shipment stands.', points: ['“Filling” means it is still being packed. “Labels requested” means you asked for shipping labels.',
    'A label such as “2 of 5 shipped” counts the boxes that have shipped. “Shipped” and “On its way to us” mean every box has shipped.',
    '“Receiving” means the warehouse has started on it. “Reconciled” means the count is settled, and “Closed” means the shipment is filed away.',
    '“Shoes” or “Empty boxes” says what the shipment holds.'] },
  dropoff: { sel: `${CARD} .po-chip.dropoff-missing`, hl: 'Upload drop-off receipt', title: 'This shipment has no drop-off receipt yet.', points: ['A box of it has shipped.', 'Open the shipment and upload the courier’s receipt under “Receipts”.'] },
  meta: { sel: `${CARD} .po-card-meta`, hl: 'The counts', title: 'These are the counts of the shipment.', points: ['The first number says how many of its labels have shipped.', 'The second number is how many units are listed on it.', 'When the shipment has a name, it is shown here too.'] },
  note: { sel: `${CARD} .po-note-peek`, hl: 'A note', title: 'This is a note from Stickballman12 about this shipment.', points: ['Open the shipment to read all of it.'] },
  howto: { sel: '[data-guide="sup-howto"]', hl: 'How-to', title: 'This opens the written steps.', points: ['Press “How-to” to read how a shipment is packed and shipped, step by step.'] },
};
const LIST_TOURS = {
  new_error: ['error', 'count', 'formActions'],
  new: ['kind', 'stores', 'count', 'formActions'],
  new_boxes: ['kind', 'count', 'formActions'],
  new_stores: ['stores', 'count', 'formActions', 'kind'],
  load_error: ['error', 'retry', 'newBtn'],
  loading: ['loading', 'newBtn'],
  error: ['error', 'card', 'newBtn'],
  empty: ['empty', 'newBtn', 'howto'],
  receipt_due: ['dropoff', 'card', 'chips', 'meta'],
  open: ['card', 'chips', 'meta', 'note', 'newBtn', 'howto'],
  ready: ['card', 'chips', 'meta', 'note', 'newBtn', 'howto'],
};
export function supplierListTour(key) {
  return (LIST_TOURS[SUPPLIER_LIST_HELP[key] ? key : 'ready']).map((p) => LIST_P[p]);
}

// ---------------------------------------------------------------- one shipment
export const SUPPLIER_ORDER_HELP = {
  order_load_error: { tone: 'stop', title: 'This shipment was not loaded.',
    why: 'The red message says why. Nothing of the shipment is shown, so nothing can be changed yet.',
    steps: ['Press “↻ Try again”.', 'When it fails again, check the connection of this device and press it once more.', 'Press “← Shipments” to go back to your list.'] },
  order_loading: { tone: 'ok', title: 'The page is loading this shipment.',
    why: 'It reads the boxes of the shipment and what is listed on them.',
    steps: ['Wait until the boxes appear.'] },
  error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message says what was refused, and why.',
    steps: ['Read the red message.', 'When it names something that is missing, add it and do the step again.',
      'When it says a scan was not taken, open the window from the box and scan there.', 'When the step is refused again, send the message to Stickballman12 with the code of the shipment.'] },

  // ---- a shipment that several stores ship ----
  store_empty: { tone: 'warn', title: 'This shipment has no store list yet.',
    why: 'Several stores ship the boxes of this shipment. The list says what each store is sending and at what price.',
    steps: ['Press “📋 Paste the store list”.', 'In the window, start each store with a line “Store:” and its name, then each shoe with its price, then one line for each size and quantity.',
      'Press the button at the bottom of the window to add the list.', 'Then press “+ Add a box” under each store, once for each box that store ships.'] },
  store_send: { tone: 'warn', title: 'A shipping label is ready to send to its store.',
    why: 'A box of this shipment has a tracking number now. The store tapes that label on its box and ships it.',
    steps: ['Find the box that says “Send this label to” and the name of its store.', 'When “Print label” is shown on that box, press it to download the label.',
      'When “Shipping labels” is shown near the top, “Download all labels” downloads every label of the shipment.', 'Send each store its own label.',
      'You do not close or ship these boxes on this page. The store ships them.'] },
  store_wait: { tone: 'ok', title: 'You asked for the shipping labels.',
    why: 'Stickballman12 buys the labels. Each tracking number then appears on its box on this page.',
    steps: ['Wait until the boxes show their tracking numbers.', 'When the list is not confirmed yet, check it and press “Confirm the list”.',
      'Press “Cancel the label request” when you asked too early.'] },
  store_confirm: { tone: 'warn', title: 'The store list is not confirmed yet.',
    why: 'The label “Not confirmed yet” means you can still change the list. The list is the invoice of this buy.',
    steps: ['Check every store: its shoes, the sizes, the quantities and the price of each line.', 'Press “+ Add a box” under a store for each box that store ships.',
      'When “Ask for labels” is shown, press it once every box is added.', 'When the list is right, press “Confirm the list”. It asks first.',
      'After you confirm, only Stickballman12 can change the list.'],
    tip: '“Confirm the list” stays off while a line has no price.' },
  store: { tone: 'ok', title: 'The store list is confirmed.',
    why: 'You confirmed what the stores are sending. Only Stickballman12 can change the list now.',
    steps: ['When a store ships one more box, press “+ Add a box” under that store.', 'When “Ask for labels” is shown, press it once every box is added.',
      'When something in the list is wrong, write to Stickballman12.'] },

  // ---- a shipment you pack yourself, still being packed ----
  ship_ready: { tone: 'warn', title: 'A closed box has its shipping label and can ship.',
    why: 'A box that says “Ready to ship” and shows a tracking number has a button “Ship label”.',
    steps: ['When “Print label” is shown on the box, press it and tape the label on the box.', 'Check that the printed manifest is inside the box.',
      'Press “Ship label” when the box goes to the courier. It asks first.', 'After that the box says “Shipped ✓” and its items cannot be changed.',
      'After the drop-off, upload the courier’s paper under “Receipts”, in “Drop-off receipt”.'],
    tip: 'Press “Reopen to edit” before you ship when something in the box is wrong.' },
  labels_wait: { tone: 'ok', title: 'You asked for the shipping labels.',
    why: 'Stickballman12 buys the labels. Each tracking number then appears on its box on this page.',
    steps: ['Wait until the boxes show their tracking numbers.', 'You can still list more in a box that is not closed.',
      'Close each box with “Review & close box”, print its manifest and seal it while you wait.', 'Press “Cancel the label request” when you asked too early.'] },
  ask_labels: { tone: 'warn', title: 'Every box is closed, and none has a shipping label yet.',
    why: 'A box ships under a tracking number. No box of this shipment has one, and no label is requested.',
    steps: ['Press “Ask for labels”.', 'The shipment then says “Labels requested”.', 'When the tracking numbers appear on the boxes, each box gets a button “Ship label”.',
      'Press “Reopen to edit” on a box when its list is wrong.'] },
  fill_boxes: { tone: 'ok', title: 'This shipment is for empty shoe boxes.',
    why: 'Each line is one kind of empty shoe box: the SKU it belongs to, its size, its dimensions and its cost.',
    steps: ['Press “Add boxes” on a carton and list the empty shoe boxes that go in it.', 'Type the dimensions on each line, for example 13 x 9 x 5 in.',
      'When the button that starts with “Set box size for” is shown, it sets one size of box on many lines at once.', 'Press “Review & close box” when the carton is packed.',
      'When a closed carton has no tracking number, press “Ask for labels”.'] },
  fill_whole: { tone: 'ok', title: 'This shipment has one list for the whole order.',
    why: 'The card “Order manifest” holds the list. The boxes carry no list of their own.',
    steps: ['Check the lines in “Order manifest”.', 'When that card shows its two buttons, they add more to the list by scanning or by pasting.',
      'Press “Review & close box” on each box once it is packed, then “Close box for shipment”.', 'When a closed box has no tracking number, press “Ask for labels”.'] },
  fill_choice: { tone: 'warn', title: 'Nothing is listed on this shipment yet.',
    why: 'You can list what is in each box, or give one list for the whole order. Pick one way.',
    steps: ['To list box by box, press “Add items” on a box, then scan each barcode, type a SKU or paste a list.',
      'To give one list, use the card “Order manifest”: press “📷 Scan the whole-order manifest” or “📋 Paste the whole-order manifest”.',
      'When the first line is listed on a box, the card “Order manifest” goes away.', 'When “+ Add a box” is shown, it adds a box you had not counted.'] },
  fill: { tone: 'ok', title: 'This shipment is being packed.',
    why: 'Each box card lists what is in that box. The shipment stays open until every box has shipped.',
    steps: ['Press “Add items” on a box and scan or type what goes in it.', 'Correct a line on the box card: its size, its quantity, its shelf price and its tip.',
      'Press “Review & close box” when the box is packed, then “Close box for shipment”.', 'Print the manifest, put it inside the box and seal the box.',
      'When a closed box has a tracking number, press “Ship label”. When it has none, press “Ask for labels”.'],
    tip: 'A box that is closed and not shipped yet can be opened again with “Reopen to edit”.' },

  // ---- a shipment that is no longer being packed ----
  replacement: { tone: 'warn', title: 'A replacement shipment has nothing listed yet.',
    why: 'The card “Replacement shipment” was added by Stickballman12. It covers pairs that came up short on this shipment.',
    steps: ['Press “List what you’re sending” on that card.', 'Scan or type every pair you are sending back in that box.',
      'You do not close or ship this card. It already carries its tracking number.'] },
  no_boxes: { tone: 'ok', title: 'No boxes are listed on this shipment.',
    why: 'The shipment is no longer being packed, and it has no box of yours on it.',
    steps: ['When a note from Stickballman12 is shown under the name, read it.', 'When this is not what you expect, write to Stickballman12 with the code of the shipment.', 'Press “← Shipments” to go back to your list.'] },
  still_here: { tone: 'warn', title: 'A box of this shipment has not shipped yet.',
    why: 'The line under the name of the shipment says how many of its boxes have not shipped.',
    steps: ['Find the box that does not say “Shipped ✓”, “In transit” or “Delivered ✓”.', 'When it has “Review & close box”, close it, then press “Ship label” when it goes to the courier.',
      'When it says “Waiting for its shipping label”, wait for the tracking number or write to Stickballman12.', 'When it is the box of a store, the store ships it.'] },
  finished: { tone: 'ok', title: 'This shipment is finished.',
    why: 'The label next to the code says “Reconciled” or “Closed”. The count of this shipment is settled.',
    steps: ['When “Print manifest copy” is shown on a box, it downloads a copy of what you sent in it.', 'When a note from Stickballman12 is shown under the name, read it.',
      'Press “← Shipments” to go back to your list.'] },
  receiving: { tone: 'ok', title: 'Every box has shipped, and the warehouse has started on this shipment.',
    why: 'Nothing more is to be packed here.',
    steps: ['When a button that starts with “Tracking history” is shown on a box, it lists where the box has been.', 'When “Please upload it” is shown under “Receipts”, upload the courier’s drop-off receipt.',
      'When a note from Stickballman12 is shown under the name, read it.'] },
  delivered: { tone: 'ok', title: 'Every box of this shipment was delivered.',
    why: 'Each of your boxes says “Delivered ✓”.',
    steps: ['When “Please upload it” is shown under “Receipts”, upload the courier’s drop-off receipt.', 'When “Print manifest copy” is shown on a box, it downloads a copy of what you sent in it.',
      'When a note from Stickballman12 is shown under the name, read it.'] },
  shipped: { tone: 'ok', title: 'Every box of this shipment has shipped.',
    why: 'No box is left to pack. A box card shows the last thing the courier said about it, once the courier has said something.',
    steps: ['Press “Refresh all tracking” to ask for the newest status of every box.', 'When a button that starts with “Tracking history” is shown on a box, it lists each step of its trip.',
      'When “Please upload it” is shown under “Receipts”, upload the courier’s drop-off receipt.', 'When “Print manifest copy” is shown on a box, it downloads a copy of what you sent in it.'] },
};

/**
 * Which text fits the shipment. Order: a shipment that was not read → a refused step → what
 * there is to do now → the ordinary state. A store order comes before the rest while it is
 * being prepared, because its boxes are not closed or shipped on this page.
 *   s = { loaded, loadError, error, status, byStore, boxesOrder, perBox, awaitingLabels,
 *         confirmed, stores, lines, own, stillHere, open, packed, canShip, labelToSend,
 *         delivered, replacementToList, orderedList }
 */
export function supplierOrderHelpKey(s = {}) {
  if (!s.loaded) return s.loadError ? 'order_load_error' : 'order_loading';
  if (s.error) return 'error';
  if (s.status === 'draft') {
    if (s.byStore) {
      if (!s.stores) return 'store_empty';
      if (s.labelToSend) return 'store_send';
      if (s.awaitingLabels) return 'store_wait';
      return s.confirmed ? 'store' : 'store_confirm';
    }
    if (s.canShip) return 'ship_ready';
    if (s.awaitingLabels) return 'labels_wait';
    if (s.own > 0 && s.packed === s.own) return 'ask_labels';
    if (s.boxesOrder) return 'fill_boxes';
    if (!s.perBox) return 'fill_whole';
    // An order that already carries our own list has no “Order manifest” buttons to offer.
    return s.lines || s.orderedList ? 'fill' : 'fill_choice';
  }
  if (s.replacementToList) return 'replacement';
  if (s.status === 'reconciled' || s.status === 'closed') return 'finished';
  // The stores may still be typing the list after their boxes left.
  if (s.byStore && s.stores > 0 && !s.confirmed) return 'store_confirm';
  if (!s.own) return 'no_boxes';
  if (s.stillHere > 0) return 'still_here';
  if (s.status === 'receiving') return 'receiving';
  if (s.own > 0 && s.delivered === s.own) return 'delivered';
  return 'shipped';
}

const OPEN = '[data-guide="sup-box-open"]';
const PACKED = '[data-guide="sup-box-packed"]';
const GONE = '[data-guide="sup-box-gone"]';
const ORDER_P = {
  error: { sel: '[data-testid="sup-order-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['Read it before you go on.'] },
  retry: { sel: '[data-testid="sup-order-load-failed"]', hl: 'Try again', title: 'This reads the shipment again.', points: ['Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="sup-order-loading"]', hl: 'Loading', title: 'The shipment is being read.', points: ['Its boxes appear here when it is done.'] },
  back: { sel: '[data-guide="sup-back"]', hl: '← Shipments', title: 'This goes back to your list of shipments.', points: ['What you listed on this shipment is already saved.'] },
  head: { sel: '[data-guide="sup-order-head"]', hl: 'The shipment', title: 'This card is about the whole shipment.', points: ['The code is the name of the shipment. Use it when you write to Stickballman12.',
    'The label next to it says where the shipment stands, and whether it holds shoes or empty boxes.', 'The line under it says what to do next, or where the shipment stands.'] },
  tools: { sel: '[data-guide="sup-order-tools"]', hl: 'The buttons of the shipment', title: 'These act on the whole shipment.', points: ['When “+ Add a box” is shown, it adds one empty box to the shipment.',
    '“Ask for labels” tells Stickballman12 that the boxes are listed and need their shipping labels. It is refused while nothing is listed, and the red message says what is missing.',
    'After you asked, the button is “Cancel the label request”. It takes the request back.',
    'When “Delete order” is shown, it removes the whole shipment from your list, with its boxes and lists, after you confirm. If you removed one by mistake, ask Stickballman12.',
    'When “Delete order” is not shown, the shipment was not opened by you, or labels were asked for or are on a box. Ask Stickballman12 to delete it then.'] },
  refreshAll: { sel: '.po-track-refresh', hl: 'Refresh all tracking', title: 'This asks for the newest status of every box.', points: ['Press it to check every label of the shipment at once.', 'When it fails, a red message says so and the boxes stay as they were.'] },
  note: { sel: '[data-guide="sup-note"]', hl: 'A note', title: 'This is a note from Stickballman12 about this shipment.', points: ['You can read it here. You cannot change it.', 'Write to Stickballman12 when you have a question about it.'] },
  shipto: { sel: '.po-shipto', hl: 'SHIP TO', title: 'This is where the boxes go.', points: ['Send every box of this shipment to this address.', 'The same address is printed on the manifest.'] },
  labelsFile: { sel: '.po-labels-file', hl: 'Shipping labels', title: 'These are the shipping labels of this shipment.', points: ['“Download all labels” downloads the labels Stickballman12 put on this shipment.', 'When several files are listed, each one has its own “Download”.'] },
  receipts: { sel: '.po-rcpts', hl: 'Receipts', title: 'These two boxes hold the papers of the shipment.', points: ['“Purchase receipt” is the paper from the store: what was bought and the price paid.',
    '“Drop-off receipt” is the paper from the courier: proof that the boxes were handed over.', 'Press the upload button of the right box and pick photos or PDFs. One file can be 15 MB at most.',
    'When a file is in the wrong box, press the button that starts with “⇄ Move to”.', 'When “Remove” is shown on a file, it takes that file off the shipment.'] },
  storePanel: { sel: '.store-order', hl: 'Order list — by store', title: 'This is the list of the buy, store by store.', points: ['The top line counts the stores, the pairs and the money of the whole list.',
    '“Not confirmed yet” means you can still change it. “Confirmed” shows who confirmed it and on which day.', 'A label that ends with “without a price” counts the lines that still need a price.'] },
  storeOne: { sel: '.store-order .store-order-store', hl: 'One store', title: 'This is what one store is sending.', points: ['Press the name of the store to open or close its lines.',
    'Under the lines are the boxes of that store, each with its tracking number or “no label yet”.', 'When “+ Add a box” is shown, it adds one box that this store ships.',
    'When “Store’s own tracking #” is shown on a box and the store shipped it under a label of its own, press it and type that tracking number.', 'When “+ Receipt (photo / PDF)” is shown, it uploads that store’s receipt.',
    'When “Remove store” is shown, it removes the store and its listed lines after asking. It is refused, with a red message, when the store already has a receipt or a charge on it.'] },
  storeActions: { sel: '.store-order > .po-box-actions', hl: 'The buttons of the list', title: 'These act on the whole store list.', points: ['When a button that starts with “📋 Paste” is shown, it opens the window where you paste the list of one or more stores.',
    'When “Confirm the list” is shown, it locks the list. It asks first, and after that only Stickballman12 can change it.', 'When no button is here, the list can no longer be changed on this page.'] },
  invoice: { sel: '.store-order > .mf-print', hl: 'Invoice', title: 'This downloads the list as an invoice.', points: ['Pick “PDF” or “CSV”, then press “Invoice (by store)”.', 'It shows each store’s pairs and subtotal, and the total of the order.'] },
  storeBox: { sel: OPEN, hl: 'A box of a store', title: 'This card is one box that a store ships.', points: ['The name of the store is next to the box number.', 'When “Print label” is shown, it downloads the shipping label of this box. Send it to the store.',
    'The line next to it says one of three things: send this label to the store, the box is waiting for its shipping label, or the store ships the box under its own label.', 'When the store ships under its own label, there is no label for you to send.', 'When “Remove” is shown, it takes the box off the shipment. It asks first.'] },
  boxOpen: { sel: OPEN, hl: 'A box that is open', title: 'This card is one box that is not closed yet.', points: ['It is called “Box” until it has a tracking number, and “Label” after that.',
    'The small line shows the courier and the tracking number once Stickballman12 has added them.', 'The number on the right counts what is listed in the box.',
    'When “Remove” is shown, it takes the box off the shipment together with everything listed on it. It asks first.'] },
  boxLines: { sel: `${OPEN} .po-lines-edit`, hl: 'The list of the box', title: 'These lines are what you listed in this box.', points: ['Each line is one shoe in one size, with its quantity.',
    'Change a size or a price in its field. It is saved when you leave the field or press Enter.', 'Press “−” or “+” to change the quantity, and “×” to remove the line.',
    'When the tick box that starts with “Select all” is shown, tick several lines and press the button that starts with “✕ Remove” to remove them together. It asks first.',
    'A line that says it was entered for you was typed by Stickballman12 for you.'] },
  boxOpenActions: { sel: `${OPEN} .po-box-actions`, hl: 'The buttons of the box', title: 'These fill and close the box.', points: ['When “Add items” or “Add boxes” is shown, it opens the window where you scan a barcode or type a SKU for this box.',
    'When “Review & close box” is shown, it shows the box once more. There, “Close box for shipment” marks it “Ready to ship”.', 'When “Print label” is shown, it downloads the shipping label of this box.'] },
  dims: { sel: '.po-bulk-dims-btn', hl: 'Set box size', title: 'This sets one box size on many lines.', points: ['Press it, type the length, the width and the height, and apply them to every line or only to the blank ones.'] },
  boxPacked: { sel: PACKED, hl: 'A closed box', title: 'This box is closed and has not shipped yet.', points: ['The label “Ready to ship” means its list is final unless you reopen it.', 'Its lines are shown for reading only.'] },
  packedActions: { sel: `${PACKED} .po-box-actions`, hl: 'The buttons of a closed box', title: 'These finish a closed box.', points: ['“Print manifest” downloads the sheet that goes inside the box. “With my prices” is the same sheet with the prices you typed, for your own check.',
    '“Reopen to edit” opens the box again. A manifest printed before that is wrong: print it again after you close the box.',
    'When “Ship label” is shown, press it when the box goes to the courier. It asks first, and after that the items cannot be changed.',
    'When the box says it is waiting for its shipping label, it cannot ship yet.', 'When “Print label” is shown, it downloads the shipping label of this box.'] },
  boxGone: { sel: GONE, hl: 'A box that has shipped', title: 'This box has left.', points: ['Its label says “Shipped ✓”, “In transit” or “Delivered ✓”.', 'Under the name is the last thing the courier said about it, when the courier has said something.',
    'Its lines are shown for reading only.', 'When “Print manifest copy” is shown, it downloads a copy of what you sent in it.'] },
  track: { sel: '.po-track-refresh-one', hl: 'Refresh this label', title: 'This asks for the newest status of one box.', points: ['Press it to check only this label.', 'When a button that starts with “Tracking history” is shown next to it, that button lists each step of the trip.'] },
  replacement: { sel: '[data-guide="sup-box-replacement"]', hl: 'Replacement shipment', title: 'This card is a replacement box.', points: ['Stickballman12 added it to cover pairs that came up short. It carries its own tracking number.',
    'When “List what you’re sending” or “Add more items” is shown, press it and list what is in that box.', 'You do not close or ship this card.'] },
  manifest: { sel: '[data-guide="sup-order-manifest"]', hl: 'Order manifest', title: 'This is one list for the whole order.', points: ['It is not split by box.',
    'When its two buttons are shown, one adds to the list by scanning and the other by pasting.', 'When its lines have fields, you can correct them here. When they have none, the list is for reading only.',
    'The last line counts the SKUs and the units. When lines carry a price, it also adds them up.'] },
};

const ORDER_TOURS = {
  order_load_error: ['error', 'retry', 'back'],
  order_loading: ['loading', 'back'],
  error: ['error', 'head', 'back'],
  store_empty: ['storeActions', 'storePanel', 'head', 'receipts'],
  store_send: ['storeBox', 'labelsFile', 'storeOne', 'storePanel', 'receipts'],
  store_wait: ['head', 'tools', 'storePanel', 'storeOne', 'storeActions', 'storeBox'],
  store_confirm: ['storePanel', 'storeOne', 'storeActions', 'invoice', 'tools', 'storeBox', 'receipts'],
  store: ['storePanel', 'storeOne', 'invoice', 'tools', 'storeBox', 'receipts'],
  ship_ready: ['packedActions', 'boxPacked', 'shipto', 'labelsFile', 'receipts', 'boxOpen', 'boxGone'],
  labels_wait: ['head', 'tools', 'boxOpen', 'boxOpenActions', 'boxPacked', 'packedActions', 'shipto'],
  ask_labels: ['tools', 'boxPacked', 'packedActions', 'shipto', 'head'],
  fill_boxes: ['head', 'boxOpen', 'boxOpenActions', 'boxLines', 'dims', 'tools', 'boxPacked', 'packedActions', 'shipto'],
  fill_whole: ['manifest', 'boxOpen', 'boxOpenActions', 'tools', 'boxPacked', 'packedActions', 'shipto', 'receipts'],
  fill_choice: ['boxOpen', 'boxOpenActions', 'manifest', 'tools', 'shipto', 'head'],
  fill: ['head', 'boxOpen', 'boxOpenActions', 'boxLines', 'tools', 'boxPacked', 'packedActions', 'shipto', 'manifest', 'receipts'],
  replacement: ['replacement', 'head', 'boxGone', 'receipts'],
  no_boxes: ['head', 'note', 'storePanel', 'receipts', 'back'],
  still_here: ['head', 'boxOpen', 'boxOpenActions', 'boxPacked', 'packedActions', 'boxGone', 'receipts'],
  finished: ['head', 'note', 'boxGone', 'back'],
  receiving: ['head', 'note', 'boxGone', 'track', 'receipts', 'replacement'],
  delivered: ['head', 'boxGone', 'receipts', 'note', 'refreshAll'],
  shipped: ['head', 'refreshAll', 'boxGone', 'track', 'receipts', 'note', 'replacement'],
};
export function supplierOrderTour(key) {
  return (ORDER_TOURS[SUPPLIER_ORDER_HELP[key] ? key : 'shipped']).map((p) => ORDER_P[p]);
}
