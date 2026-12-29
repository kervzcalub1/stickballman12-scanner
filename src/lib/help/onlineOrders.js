// The "?" guide on the Online Orders page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `onlineOrdersHelpKey(state)` turns what the screen shows into ONE key,
//   `ONLINE_ORDERS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `onlineOrdersTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/online-orders.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The page is three
// screens (the list, one order, the form) and has two readers: the PH team and admins record,
// edit, cancel and chase refunds (`canEdit`); the warehouse reads and counts a parcel in. A
// text never promises a button its reader does not have: the warehouse keys start with `wh_`.
// The page's dialogs have no key: a dialog's own words are its guide.

// The list endpoint returns at most 200 orders of a tab, newest first (listOnlineOrders, api/_lib/db.js).
export const LIST_CAP = 200;

export const ONLINE_ORDERS_HELP = {
  // ---- the list ----
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No order is shown, so nothing can be opened yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the orders.',
    why: 'It reads the orders of the tab that is picked.',
    steps: ['Wait until the orders appear.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'No order on the picked tab has the words you typed. The search reads the picked tab only.',
    steps: ['Press “All” to search every order.', 'Or clear the search box.', 'The search reads the store, the order number, the tracking number, the SKU and the shoe’s name.'] },
  empty_expected: { tone: 'ok', title: 'No parcel is on its way.',
    why: '“Expected” lists an order from the moment it has a tracking number until it is counted in. No order is like that now.',
    steps: ['Press “No tracking yet” to see the orders that are bought and have no tracking number yet.', 'Press “All” to see every order.'] },
  empty_ordered: { tone: 'ok', title: 'No order is waiting for a tracking number.',
    why: '“No tracking yet” lists the orders that are not counted in and have no tracking number. No order is like that now.',
    steps: ['Press “Expected” to see the parcels that are on their way.', 'Press “All” to see every order.'] },
  empty_followup: { tone: 'ok', title: 'No refund is waiting.',
    why: '“Refund follow-up” lists the orders with a cancelled or not delivered pair whose money is not back yet. No order is like that now.',
    steps: ['Press “All” to see every order.'] },
  empty_partial: { tone: 'ok', title: 'No order is partly cancelled.',
    why: '“Partly cancelled” lists the orders where the store cancelled some pairs and other pairs are still on the order.',
    steps: ['Press “Cancelled” to see the orders where every pair was cancelled.', 'Press “All” to see every order.'] },
  empty_cancelled: { tone: 'ok', title: 'No order is fully cancelled.',
    why: '“Cancelled” lists the orders where every pair was cancelled or not delivered.',
    steps: ['Press “Partly cancelled” to see the orders where only some pairs were cancelled.', 'Press “All” to see every order.'] },
  empty: { tone: 'ok', title: 'No online order is recorded yet.',
    why: 'An order shows here after somebody records it.',
    steps: ['Press “+ New order” to record the first one.'] },
  wh_empty: { tone: 'ok', title: 'No online order is recorded yet.',
    why: 'The PH team records the shoes it buys online. An order shows here after that.',
    steps: ['Come back when a parcel from an online store is expected.'] },
  capped: { tone: 'warn', title: 'This list shows up to 200 orders.',
    why: 'This tab may have older orders that are not on the screen.',
    steps: ['Type in the search box to find an older one. The search also looks through the orders that are not shown.', 'Or press a tab with fewer orders, such as “Expected”.'] },

  // ---- the list: PH and admins ----
  ph_followup: { tone: 'warn', title: 'These orders have a refund to chase.',
    why: 'Each one has a cancelled or not delivered pair whose money is not back yet. The line above the list counts the refunds not asked for yet and the ones asked and waiting.',
    steps: ['Press an order to open it.', 'On a line that says “Needs follow-up”, ask the store for the refund, then press “Mark requested…”.',
      'When the money is back, press “Refund received…” and type the amount that came back.', 'The order leaves this tab when every one of its refunds is marked refunded.'] },
  ph_refunds_waiting: { tone: 'warn', title: 'Some refunds are waiting to be chased.',
    why: 'The number on the “Refund follow-up” tab counts the cancelled and not delivered lines whose money is not back yet.',
    steps: ['Press “Refund follow-up” to see only those orders.', 'Press “+ New order” to record a new buy.', 'Press an order to open it.'] },
  ph_ordered: { tone: 'ok', title: 'These orders have no tracking number yet.',
    why: 'The warehouse does not see them on “Expected” until a tracking number is on the order.',
    steps: ['When the store ships, press the order, then press “Edit · add tracking #”.', 'Type the tracking number and press “Save order”. The order becomes “Shipped” and shows on “Expected”.',
      'When the store cancels instead, open the order and press “Cancel…” on each line.'] },
  ph_expected: { tone: 'ok', title: 'These parcels are on their way to the warehouse.',
    why: 'Each order has a tracking number and is not counted in yet.',
    steps: ['Press an order to see its tracking number and its pairs.', 'A counted-in order leaves this tab and then says “Delivered”.', 'An order with no pairs left also leaves this tab.'] },
  ph_partial: { tone: 'ok', title: 'The store cancelled some pairs of these orders.',
    why: 'The other pairs are still on the order. A pair the warehouse found missing is not a store cancellation, so it does not put an order here.',
    steps: ['Press an order to see which pairs were cancelled and where each refund stands.'] },
  ph_cancelled: { tone: 'ok', title: 'Every pair of these orders was cancelled.',
    why: 'Nothing is coming from them. Each cancelled line keeps its refund until the money is back.',
    steps: ['Press an order to see where each refund stands.', 'A chip that ends with “to chase” means money is not back yet.'] },
  ph_all: { tone: 'ok', title: 'These are the shoes bought from online stores.',
    why: 'Each row is one order, or one parcel of an order. The newest one recorded is on top.',
    steps: ['Press “+ New order” to record a buy.', 'Press an order to open it. There you add the tracking number, cancel pairs and follow a refund.',
      'Type in the search box to find an order by store, order number, tracking number or SKU.', 'Press a tab to see one kind of order only.'],
    tip: 'The label on each row says where the order stands: “Ordered” has no tracking number, “Shipped” has a tracking number, or several, “Delivered” is counted in, and “Cancelled” has no pair left.' },

  // ---- the list: the warehouse ----
  wh_expected: { tone: 'ok', title: 'These parcels are on their way to the warehouse.',
    why: 'The PH team bought these shoes online. Each order has a tracking number and is not counted in yet.',
    steps: ['When a parcel lands, find its order here. You can type the tracking number in the search box.', 'Press the order to open it.', 'Press “Count it in…” on the order and say how many pairs of each shoe arrived.'],
    tip: 'Counting an order in here does not add the pairs to inventory. The parcel is received on the Receiving page. After a parcel is received there, an order with one tracking number can be counted in automatically, when the parcel has no wrong pairs. Pairs that are short are then marked not delivered. A parcel with wrong pairs leaves the order for a person to check.' },
  wh_ordered: { tone: 'ok', title: 'These orders have no tracking number yet.',
    why: 'The PH team bought them, and the store has not given a tracking number, or nobody typed it yet.',
    steps: ['You do not need to do anything here.', 'When a parcel of one of these orders lands anyway, press the order and press “Count it in…”.', 'Press “Expected” to see the parcels that have a tracking number.'] },
  wh_followup: { tone: 'ok', title: 'These orders have a refund for the PH team to follow up.',
    why: 'Each one has a cancelled or not delivered pair whose money is not back yet.',
    steps: ['You do not need to do anything here. The PH team follows up the refund with the store.', 'Press “Expected” to see the parcels that are on their way.'] },
  wh_other: { tone: 'ok', title: 'These orders had pairs cancelled or not delivered.',
    why: '“Partly cancelled” has orders where some pairs were cancelled and others remain. “Cancelled” has orders with no pairs left on them.',
    steps: ['Press an order to see which pairs are still coming.', 'Press “Expected” to see the parcels that are on their way.'] },
  wh_all: { tone: 'ok', title: 'These are the shoes the PH team bought online.',
    why: 'Each row is one order, or one parcel of an order. The label says where it stands.',
    steps: ['Press “Expected” to see only the parcels that are on their way.', 'Press an order to open it.', 'An order that says “Shipped” or “Ordered” has the “Count it in…” button for when its parcel lands.'],
    tip: '“Ordered” has no tracking number, “Shipped” has a tracking number, or several, “Delivered” is counted in, and “Cancelled” has no pair left.' },

  // ---- one order ----
  order_load_error: { tone: 'stop', title: 'This order could not be opened.',
    why: 'The red message says why. The order may have been deleted, or the connection failed.',
    steps: ['Press “← Online orders” to go back to the list.', 'Open the order again from the list.'] },
  order_loading: { tone: 'ok', title: 'The page is opening the order.',
    why: 'It reads the order, its pairs and its history.',
    steps: ['Wait until the order appears.'] },
  order_refused: { tone: 'stop', title: 'Something was not done.',
    why: 'The red message under the buttons says what was refused or what could not be read.',
    steps: ['Read the red message.', 'Press “← Online orders”, then open the order again to see it as it stands now.', 'Do the step again if it is still needed.'] },

  // ---- one order: PH and admins ----
  order_chase: { tone: 'warn', title: 'This order has a refund to chase.',
    why: 'A line under “Cancelled & not delivered” says “Needs follow-up” or “waiting”. Its money is not back yet.',
    steps: ['On a line that says “Needs follow-up”, ask the store for the refund. Then press “Mark requested…” and write how you asked.',
      'The line then says “waiting” and counts the days since you asked.', 'When the money is back, press “Refund received…” and type the amount that came back. The line then says “Refunded”.',
      'Press “Not actually back” when a refund was marked by mistake. The line goes back to “Needs follow-up” at once and its amount is cleared.'],
    tip: 'A line that says “Not delivered” is a pair the count found missing. It has no “Undo cancel” button.' },
  order_receipt_differs: { tone: 'warn', title: 'The pairs entered do not add up to the receipt.',
    why: 'The red words in the “Receipt” box say how many pairs the store’s receipt has. The line before them adds up every entry with this order number, cancelled pairs too.',
    steps: ['Press the receipt’s line to read the receipt.', 'Compare its shoes with the pairs on this order and on the other entries named in the box.',
      'When a shoe is missing here and this order is not counted in, press “Edit order” or “Edit · add tracking #”, add it and press “Save order”.', 'When a parcel of this order number was never recorded, go back and press “+ New order” for it.'] },
  order_parcel_loose: { tone: 'warn', title: 'A parcel of this order is not on an entry yet.',
    why: 'The “Parcels” box lists the parcels from the store’s shipping emails. One says “not on an order yet”, because it could not be matched for sure.',
    steps: ['Read the pairs of that parcel in the box.', 'Open the entry that holds those pairs, press “Edit order” or “Edit · add tracking #” there, and type the parcel’s tracking number.', 'Press “Save order”. The entry then carries that tracking number.'] },
  order_ordered: { tone: 'ok', title: 'This order has no tracking number yet.',
    why: 'It says “Ordered”. The warehouse does not see it on “Expected” until a tracking number is on it.',
    steps: ['When the store ships, press “Edit · add tracking #”, type the tracking number and press “Save order”.', 'When the store cancels a shoe, press “Cancel…” on its line and say whether the money came back.',
      'When “Delete” is shown, use it only for an order recorded by mistake. The page asks first, then the order is gone.', 'When the parcel is already here, press “Count it in…”.'],
    tip: 'The “Delete” button is not there once a refund was asked for or received on the order.' },
  order_shipped: { tone: 'ok', title: 'This order is on its way.',
    why: 'It says “Shipped”: it has a tracking number and is not counted in. The warehouse sees it on “Expected”.',
    steps: ['Press the tracking number to open the courier’s page.', 'Press “Cancel…” on a line when the store cancels that shoe. Say how many pairs, why, and whether the money came back.',
      'Press “Edit order” to correct the store, the numbers, the shoes or the money.', 'Press “Count it in…” when the parcel is here, and say how many pairs of each shoe arrived.'],
    tip: 'When the order has several tracking numbers, count it in only when every parcel is here. The count cannot be corrected on this page. Pairs that are short become “Not delivered” lines with a refund to chase.' },
  order_delivered: { tone: 'ok', title: 'This order is counted in.',
    why: 'It says “Delivered”. The “Counted in” fact says when and by whom. The “Received” card lists the pairs that arrived. When none arrived, every pair is under “Cancelled & not delivered” as “Not delivered”.',
    steps: ['When pairs are listed, read “Actual cost ea” to see what each pair cost.', 'A pair that did not arrive is under “Cancelled & not delivered” with its refund.',
      'Press “Edit order” or “Edit · add tracking #” to correct the store, the numbers or the money. The number of pairs cannot change any more.'],
    tip: 'A counted-in order has no “Cancel…”, no “Undo cancel” and no “Delete” button.' },
  order_cancelled: { tone: 'ok', title: 'Every pair of this order was cancelled.',
    why: 'It says “Cancelled”. Nothing is coming, and no refund is waiting for follow-up.',
    steps: ['Read each line under “Cancelled & not delivered” to see the amount that came back.', 'Press “Undo cancel” on a line when the store ships that shoe after all. The pairs go back under “Coming” at once.',
      'Press “Not actually back” when a refund was marked by mistake.'] },

  // ---- one order: the warehouse ----
  wh_order_shipped: { tone: 'warn', title: 'Count this order in when its parcel lands.',
    why: 'It says “Shipped”: the store sent it and nobody has counted it in yet.',
    steps: ['Check the tracking number on the parcel against the “Tracking” fact.', 'Press “Count it in…”.', 'For each shoe, type how many pairs really arrived. The box starts at the number ordered.',
      'Press “Record the count”. The order becomes “Delivered” and leaves “Expected”.', 'Pairs that are short become “Not delivered” lines, and the PH team follows up their refund.'],
    tip: 'A count is recorded once and cannot be taken back on this page. When the order has several tracking numbers, count it in only when every parcel is here.' },
  wh_order_ordered: { tone: 'ok', title: 'This order has no tracking number yet.',
    why: 'It says “Ordered”. No tracking number is on the order, so it is not on “Expected”.',
    steps: ['You do not need to do anything until its parcel lands.', 'When the parcel is here, press “Count it in…” and type how many pairs of each shoe arrived.', 'Press “Record the count”. The order becomes “Delivered”.'],
    tip: 'A count is recorded once and cannot be taken back on this page.' },
  wh_order_delivered: { tone: 'ok', title: 'This order is counted in.',
    why: 'It says “Delivered”. The “Counted in” fact says when and by whom.',
    steps: ['You do not need to do anything here.', 'A pair that did not arrive is under “Cancelled & not delivered”. The PH team tracks its refund there.', 'When the count was wrong, tell the PH team. It cannot be changed on this page.'] },
  wh_order_cancelled: { tone: 'ok', title: 'Every pair of this order was cancelled.',
    why: 'It says “Cancelled”. No parcel is coming from it.',
    steps: ['You do not need to do anything here.', 'Press “← Online orders” to go back to the list.'] },

  // ---- the form (PH and admins) ----
  form_load_error: { tone: 'stop', title: 'The order could not be opened for editing.',
    why: 'The red message says why. The order may have been deleted, or the connection failed.',
    steps: ['Press “Back”.', 'Open the order again and press “Edit order” or “Edit · add tracking #” once more.'] },
  form_loading: { tone: 'ok', title: 'The page is opening the order for editing.',
    why: 'It reads the order fresh, so you edit it as it stands now.',
    steps: ['Wait until the form appears.'] },
  form_error: { tone: 'stop', title: 'The order was not saved.',
    why: 'The red message above the buttons says what is missing or wrong. Nothing was saved, and what you typed is still in the form.',
    steps: ['Read the red message and correct that field.', 'Press “Save order” again.',
      'When it says somebody changed this order’s lines, press “Back”, press OK when the page asks, open the order again and make your change again.'] },
  form_new: { tone: 'ok', title: 'You are recording a new online order.',
    why: 'Nothing is saved until you press “Save order”.',
    steps: ['Type the store. Type the order number when you have one: the store’s emailed receipt is looked for by it.', 'Type the tracking number when you have one. Leave it empty when the store has not shipped yet.',
      'For each shoe, type the SKU, the size, the quantity and the price paid for one pair. Press “+ Add a shoe” for another shoe.',
      'Type the order’s coupon, tax, shipping, gift card discount and cashback. “Actual ea” shows what each pair really costs as you type.',
      'Press “Save order”. The order opens. With a tracking number it is “Shipped” and on “Expected”. Without one it is “Ordered”.'],
    tip: 'The “Back” button asks before it throws away what you typed. The browser’s own Back does not ask.' },
  form_edit: { tone: 'ok', title: 'You are editing an order.',
    why: 'Nothing changes until you press “Save order”. The change is then written in the order’s history.',
    steps: ['Change the store, the order number, the tracking number, the shoes or the money.', 'For several parcels, type every tracking number in the one box with a comma between them.',
      'Press “Save order”. The order opens again with the new numbers.', 'Press “Back” to leave without saving. It asks first when you have typed something.'],
    tip: 'Cancelled lines are not in this form. They stay on the order with their refunds. On a counted-in order the number of pairs cannot change.' },
};

const PH_LIST = { followup: 'ph_followup', ordered: 'ph_ordered', expected: 'ph_expected', partial: 'ph_partial', cancelled: 'ph_cancelled' };
const WH_LIST = { followup: 'wh_followup', ordered: 'wh_ordered', expected: 'wh_expected', partial: 'wh_other', cancelled: 'wh_other' };
const EMPTY = { expected: 'empty_expected', ordered: 'empty_ordered', followup: 'empty_followup', partial: 'empty_partial', cancelled: 'empty_cancelled' };

/**
 * Which text fits the screen. Order: what the person is DOING (the form), then why nothing is
 * shown (a failed read, a read in progress), then what was refused, then the exact reason the
 * list is empty, then things to do now, then the ordinary state, by reader.
 *   s = { screen: 'list' | 'order' | 'form', canEdit, loaded, error,
 *         list:  rows, q, view, capped, followUps
 *         order: stage, chase, receiptDiffers, parcelLoose
 *         form:  editing }
 */
export function onlineOrdersHelpKey(s = {}) {
  if (s.screen === 'form') {
    if (!s.loaded) return s.error ? 'form_load_error' : 'form_loading';
    if (s.error) return 'form_error';
    return s.editing ? 'form_edit' : 'form_new';
  }
  if (s.screen === 'order') {
    if (!s.loaded) return s.error ? 'order_load_error' : 'order_loading';
    if (s.error) return 'order_refused';
    if (!s.canEdit) return s.stage === 'shipped' ? 'wh_order_shipped' : s.stage === 'ordered' ? 'wh_order_ordered' : s.stage === 'cancelled' ? 'wh_order_cancelled' : 'wh_order_delivered';
    if (s.chase) return 'order_chase';
    if (s.receiptDiffers) return 'order_receipt_differs';
    if (s.parcelLoose) return 'order_parcel_loose';
    return s.stage === 'shipped' ? 'order_shipped' : s.stage === 'ordered' ? 'order_ordered' : s.stage === 'cancelled' ? 'order_cancelled' : 'order_delivered';
  }
  // The list. A failed read shows no order at all, whatever was read before.
  if (s.error) return 'load_error';
  if (!s.loaded) return 'loading';
  if (!s.rows) {
    if (s.q) return 'empty_search';
    return EMPTY[s.view] || (s.canEdit ? 'empty' : 'wh_empty');
  }
  if (s.capped) return 'capped';
  if (!s.canEdit) return WH_LIST[s.view] || 'wh_all';
  if (PH_LIST[s.view]) return PH_LIST[s.view];
  return s.followUps ? 'ph_refunds_waiting' : 'ph_all';
}

const P = {
  // the list
  error: { sel: '[data-testid="oo-error"]', hl: 'The red message', title: 'This message says why the list was not loaded.', points: ['Read it before you go on.'] },
  retry: { sel: '[data-testid="oo-load-failed"]', hl: 'Try again', title: 'This reads the list again.', points: ['Press “↻ Try again”.'] },
  tabs: { sel: '.oo-toolbar .seg', hl: 'The tabs', title: 'These pick which orders you see.', points: ['“All” is every order.', '“Expected” has a tracking number and is not counted in. Its number says how many orders.', '“No tracking yet” is bought and has no tracking number.',
    '“Refund follow-up” has money that is not back yet. Its number counts the lines.', '“Partly cancelled” lost some pairs to a store cancellation, and “Cancelled” lost every pair.'] },
  search: { sel: '.oo-search', hl: 'The search box', title: 'This finds an order on the picked tab.', points: ['Type a store, an order number, a tracking number, a SKU or a shoe’s name.', 'It searches the picked tab only. Press “All” first to search every order.'] },
  add: { sel: '[data-guide="oo-new"]', hl: '+ New order', title: 'This records a new buy.', points: ['It opens an empty form.', 'Nothing is saved until you press “Save order” there.'] },
  followSum: { sel: '[data-guide="oo-followup-sum"]', hl: 'The refund count', title: 'This counts the refunds that are open.', points: ['The first number is the lines nobody has asked the store about yet.', 'The second number is the lines that were asked and are waiting.', 'Both count every order, also when you have typed a search.'] },
  row: { sel: '.oo-list .oo-row', hl: 'One order', title: 'One row is one order.', points: ['The first line has its code, the store, the store’s order number and where it stands.', 'The second line has the tracking number and the day it was ordered.', 'The third line lists the shoes that are still on the order.', 'Press the row to open the order.'] },
  rowSide: { sel: '.oo-list .oo-row .oo-row-side', hl: 'Pairs, cost and chips', title: 'This is the size of the order and what needs attention.', points: ['The first line is the pairs still on the order and their actual cost together.', '“Receipt linked” means the store’s emailed receipt was found. “Receipt differs” means its pairs do not add up to the pairs entered.',
    'A chip that ends with “cancelled” counts the pairs the store cancelled.', 'A chip that ends with “missing” counts the pairs that did not arrive.', 'A chip that ends with “to chase” counts the refunds that are not back yet.'] },
  empty: { sel: '[data-testid="oo-empty"]', hl: 'The empty list', title: 'This line says why no order is shown.', points: ['Change the tab or the search to see other orders.'] },
  capped: { sel: '[data-testid="oo-capped"]', hl: 'The end of the list', title: 'The list stops here.', points: ['This list shows up to 200 orders, the newest first.', 'Type in the search box to find an older one. The search also looks through the orders that are not shown.'] },
  // one order
  oloading: { sel: '[data-testid="oo-order-loading"]', hl: 'Loading', title: 'The order is being read.', points: ['Wait until the order appears.'] },
  floading: { sel: '[data-testid="oo-form-loading"]', hl: 'Loading', title: 'The order is being read for the form.', points: ['Wait until the form appears.'] },
  oerror: { sel: '[data-testid="oo-order-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['Read it before you go on.'] },
  head: { sel: '.oo-title', hl: 'The order', title: 'This is the order’s code, its store and where it stands.', points: ['“Ordered” has no tracking number yet.', '“Shipped” has a tracking number and is not counted in.', '“Delivered” is counted in.', '“Cancelled” has no pair left.'] },
  facts: { sel: '.oo-facts', hl: 'The facts', title: 'These are the facts of the order.', points: ['They are the store’s order number, the day it was ordered, the tracking numbers and who recorded it.', 'Press a tracking number to open the courier’s page.', 'After the count, the facts show when it was counted in and by whom.', 'When “Received in” is shown, its link opens the batch tied to this order by hand.'] },
  receipt: { sel: '[data-guide="oo-receipt"]', hl: 'Receipt', title: 'This is the store’s emailed receipt for the order number.', points: ['It is looked for by the order number, so an order with no number has none.', 'When a receipt is linked, press its line to read it.', 'Red words that start with “the receipt says” mean the pairs entered under this order number do not add up to the receipt.', 'When the box shows “Find the receipt” or “Check again”, the PH team can press it to search the mailbox.'] },
  parcels: { sel: '[data-guide="oo-parcels"]', hl: 'Parcels', title: 'These are the parcels from the store’s shipping emails.', points: ['Each line is one parcel: its tracking number, the pairs when they are listed, and its status from the store’s emails.', '“this entry” means the parcel is this order. A code such as OO-0012 is another entry of the same order number: press it to open that one.', '“not on an order yet” means the parcel could not be matched for sure, and its number must be typed by hand.'] },
  actions: { sel: '[data-guide="oo-order-actions"]', hl: 'The buttons of the order', title: 'These act on the whole order.', points: ['The buttons you see are the ones you may use on this order as it stands now.', '“Edit order” opens the form. The button says “Edit · add tracking #” while the order has no tracking number.', '“Count it in…” records how many pairs arrived. It is there while the order says “Ordered” or “Shipped”.', 'When “Delete” is shown, use it only for an order recorded by mistake. The page asks first, then the order is gone.'] },
  whActions: { sel: '[data-guide="oo-order-actions"]', hl: 'Count it in…', title: 'This records what arrived.', points: ['Press “Count it in…” when the parcel is here.', 'Type how many pairs of each shoe arrived and press “Record the count”.', 'When the button is not there, the order is already counted in or has no pair left.'] },
  pairs: { sel: '[data-guide="oo-pairs"]', hl: 'The pairs', title: 'These are the pairs on the order.', points: ['The heading says “Coming” until the order is counted in, then “Received”.', 'When pairs are listed, “Price ea” is the price paid for one pair.', 'When pairs are listed, “Actual cost ea” is the price less its share of the coupon, plus its share of tax and shipping, less the gift card discount and the cashback.', 'When no pair is left on the order, the card says so and shows no table.', 'The last line of the card adds the order’s money up to its actual cost.'] },
  gone: { sel: '[data-guide="oo-gone"]', hl: 'Cancelled & not delivered', title: 'These pairs are not coming, and this is where their money stands.', points: ['Each line says how many pairs, why, when and who recorded it.', '“Needs follow-up” means nobody has asked the store for the money yet.', '“waiting” means it was asked, and the line counts the days.', '“Refunded” shows the amount that came back.'] },
  history: { sel: '[data-guide="oo-history"]', hl: 'History', title: 'This is every step of the order.', points: ['Each line says when it happened, in EST, who did it and what changed.'] },
  // the form
  ferror: { sel: '[data-testid="oo-form-error"]', hl: 'The red message', title: 'This message says why the order was not saved.', points: ['Correct what it names, then press “Save order” again.'] },
  floadErr: { sel: '[data-testid="oo-form-load-error"]', hl: 'The red message', title: 'This message says why the form did not open.', points: ['Press “Back” under it.'] },
  ftop: { sel: '[data-guide="oo-form-top"]', hl: 'Store, numbers and date', title: 'These say where and when the shoes were bought.', points: ['The store is needed.', 'The order number is how the store’s emailed receipt is found.', 'A tracking number puts an order that is not counted in yet on the warehouse’s “Expected” tab. Several parcels go in the one box with a comma between the numbers.', '“Ordered on” is the day of the buy. On a new order it starts as today in EST.'] },
  flines: { sel: '[data-guide="oo-form-lines"]', hl: 'Shoes', title: 'One row is one shoe in one size.', points: ['The SKU, the size and the price paid for one pair are needed.', '“Actual ea” is what one pair really costs after the order’s money below.', 'When there is more than one row, press × to remove one. Press “+ Add a shoe” under the table for a new row.'] },
  fmoney: { sel: '[data-guide="oo-form-money"]', hl: 'The order’s money', title: 'These are spread over the pairs.', points: ['The coupon is split evenly over the pairs.', 'Tax and shipping are split by price.', 'The gift card discount is a percentage off everything paid.', 'The cashback is a percentage of the shoe price after the coupon.', 'An empty box counts as zero.'] },
  factions: { sel: '[data-guide="oo-form-actions"]', hl: 'Back and Save order', title: 'These end the form.', points: ['“Save order” saves and opens the order.', '“Back” leaves without saving. It asks first when you have typed something.'] },
};

const TOURS = {
  load_error: ['error', 'retry', 'tabs'],
  loading: ['tabs', 'search'],
  empty_search: ['search', 'empty', 'tabs'],
  empty_expected: ['empty', 'tabs'],
  empty_ordered: ['empty', 'tabs'],
  empty_followup: ['empty', 'tabs'],
  empty_partial: ['empty', 'tabs'],
  empty_cancelled: ['empty', 'tabs'],
  empty: ['empty', 'add', 'tabs'],
  wh_empty: ['empty', 'tabs'],
  capped: ['capped', 'search', 'tabs'],
  ph_followup: ['followSum', 'row', 'rowSide', 'tabs'],
  ph_refunds_waiting: ['tabs', 'add', 'row', 'rowSide', 'search'],
  ph_ordered: ['row', 'rowSide', 'tabs', 'add'],
  ph_expected: ['row', 'rowSide', 'tabs', 'search'],
  ph_partial: ['row', 'rowSide', 'tabs'],
  ph_cancelled: ['row', 'rowSide', 'tabs'],
  ph_all: ['add', 'row', 'rowSide', 'search', 'tabs'],
  wh_expected: ['row', 'rowSide', 'search', 'tabs'],
  wh_ordered: ['row', 'tabs'],
  wh_followup: ['row', 'rowSide', 'tabs'],
  wh_other: ['row', 'rowSide', 'tabs'],
  wh_all: ['tabs', 'row', 'rowSide', 'search'],
  order_load_error: ['oerror'],
  order_loading: ['oloading'],
  order_refused: ['oerror', 'head', 'history'],
  order_chase: ['gone', 'head', 'actions', 'pairs', 'history'],
  order_receipt_differs: ['receipt', 'parcels', 'pairs', 'actions'],
  order_parcel_loose: ['parcels', 'actions', 'facts', 'pairs'],
  order_ordered: ['head', 'actions', 'receipt', 'parcels', 'pairs', 'gone', 'history'],
  order_shipped: ['head', 'facts', 'receipt', 'parcels', 'actions', 'pairs', 'gone', 'history'],
  order_delivered: ['head', 'facts', 'pairs', 'gone', 'receipt', 'actions', 'history'],
  order_cancelled: ['head', 'gone', 'facts', 'history'],
  wh_order_shipped: ['whActions', 'facts', 'pairs', 'parcels', 'history'],
  wh_order_ordered: ['head', 'whActions', 'pairs', 'history'],
  wh_order_delivered: ['head', 'facts', 'pairs', 'gone', 'history'],
  wh_order_cancelled: ['head', 'gone', 'history'],
  form_load_error: ['floadErr'],
  form_loading: ['floading'],
  form_error: ['ferror', 'ftop', 'flines', 'fmoney', 'factions'],
  form_new: ['ftop', 'flines', 'fmoney', 'factions'],
  form_edit: ['ftop', 'flines', 'fmoney', 'factions'],
};

export function onlineOrdersTour(key) {
  return (TOURS[ONLINE_ORDERS_HELP[key] ? key : 'ph_all']).map((p) => P[p]);
}
