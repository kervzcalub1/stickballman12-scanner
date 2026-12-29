// The "?" guide on the PO Reconciliation page: the list of orders and one open order
// (site-wide guide, docs/context/page-guide.md). Shown by src/components/PageGuide.jsx:
//   `reconciliationHelpKey(state)` turns what the screen shows into ONE key,
//   `RECONCILIATION_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `reconciliationTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/purchase-orders.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the order after. tone: 'ok' | 'warn' | 'stop'.
// Every account that can open this page (warehouse, PH team, admin) has the same buttons, so
// there is no view-only branch. The page's questions ("Reconcile & close this PO?") are browser
// dialogs: they have no key.

export const RECONCILIATION_HELP = {
  // ---- the list ----
  list_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. No order is shown, so nothing can be opened yet.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  list_loading: { tone: 'ok', title: 'The orders are loading.',
    why: 'The page is reading the purchase orders of the tab that is picked.',
    steps: ['Wait a moment. The orders appear by themselves.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something was not done, or a list could not be read again. The red message at the top says which.',
    steps: ['Read the red message.', 'Look at the order on the list before you try again. The list shows what was saved.', 'Open any order to make the message go away.'] },
  empty_search: { tone: 'warn', title: 'No order on this tab matches the search.',
    why: 'The search looks only at the tab that is picked, and only inside the “Supplier” and “Reconciled?” boxes when they are set.',
    steps: ['Check what you typed. For a tracking number the last few digits are enough.', 'When you type the words of a shoe, they must all be in the name of one shoe. Try fewer words.',
      'Press the other tab, “Active” or “Archived”. The search stays in the box.', 'Press “Clear search” to see the whole tab again.',
      'An order that was not received yet is not on this page. It is on Purchase Orders.'] },
  empty_filter: { tone: 'warn', title: 'No order on this tab fits the two boxes.',
    why: 'The “Supplier” box and the “Reconciled?” box hide every order that does not fit them.',
    steps: ['Press “Clear the filter” to see every order of this tab.', 'Or press the other tab, “Active” or “Archived”, to look there with the same boxes.'] },
  empty_archived: { tone: 'ok', title: 'No order is archived.',
    why: 'An order comes to this tab when somebody presses “Archive” on a reconciled order.',
    steps: ['Press “Active” to see the orders that are being reconciled.'] },
  empty: { tone: 'ok', title: 'No order is waiting here.',
    why: 'An order shows on this page once the warehouse has received a shipment against it. No order is at that point, and none is reconciled.',
    steps: ['Come back after a shipment was received against a purchase order.', 'Press “Archived” to see the orders that were archived.'] },
  archived_capped: { tone: 'warn', title: 'Only the 100 newest archived orders are listed.',
    why: 'This tab holds the 100 archived orders that were reconciled last. An older one is not on the screen, and the search does not find it here.',
    steps: ['Read the grey line under the list.', 'An archived order that is older than these cannot be opened from this tab. Tell your team lead when you need one.'] },
  search: { tone: 'ok', title: 'These orders match the search.',
    why: 'The search reads the shoes, the style codes, the UPCs, the tracking numbers, the PO code, the supplier and the words on the chips. A card may show small lines with the shoes, the tracking number or the chip words that matched. When only the PO code or the supplier matched, those lines can show other shoes of the order, or nothing.',
    steps: ['Press a card to open that order.', 'The numbers next to the search box say how many orders of this tab match.', 'Press “Clear” next to the search box to see the whole tab again.'] },
  supplier: { tone: 'ok', title: 'The page shows the orders of one supplier.',
    why: 'A supplier is picked in the “Supplier” box. The line under the boxes counts this supplier’s orders: not reconciled, reconciled, archived, and not received yet.',
    steps: ['Press a card to open that order.', 'Set “Reconciled?” to “Not reconciled yet” to see only the orders that still need work.',
      'When the count line says “see them”, press it to go to this supplier’s archived orders.', 'Press “Clear” next to the two boxes to see every supplier again.'] },
  filtered: { tone: 'warn', title: 'The “Reconciled?” box is set. Not every order is shown.',
    why: '“Not reconciled yet” shows only the orders that still need work. “Reconciled” shows only the orders that are closed.',
    steps: ['Press a card to open that order.', 'Press “Clear” next to the two boxes to see every order of this tab.'] },
  archived: { tone: 'ok', title: 'These orders are archived.',
    why: 'An archived order is reconciled and put away. Its count is frozen: it is the count of the day the order was reconciled.',
    steps: ['Press a card to read the order.', 'Press “Bring back” under a card to move the order to the “Active” tab again. The page asks first, and the order is “Reconciled” again with the same count.'] },
  to_do: { tone: 'warn', title: 'Some orders are not reconciled yet.',
    why: 'The orders that still need work are at the top of the list. The chip next to the PO code says where each one stands.',
    steps: ['A red chip that ends with “discrepancy” or “discrepancies” means the count does not match what was listed. Open that order first.',
      '“Receiving” means the warehouse is still scanning the shipment. “Boxes still out” means a label has not left the supplier yet. Both can wait.',
      '“Received blind” means no manifest was given, so there is nothing to compare the count with.',
      '“Matched · ready to close” and “Partially reconciled · sizes to review” need one look, and then the close button inside the order.',
      '“To reconcile” means the page could not work out the count of that order. Open the order to see it.',
      'Press a card to open the order.'] },
  list: { tone: 'ok', title: 'Every order on this tab is reconciled.',
    why: 'A green “Reconciled” chip means the order is closed and its count is frozen. The system closes an order by itself only when all of this is true: receiving is finished, no box is still on its way, there is a manifest, every pair arrived, and every shoe and size matches. It never closes an order bought from several stores.',
    steps: ['Press a card to read the order, to write a note to the supplier, or to archive it.', 'To find one order, type a shoe, a style code, a tracking number or a PO code in the search box.', 'Pick a supplier in the “Supplier” box to see only that supplier’s orders, with a count.'] },

  // ---- one order ----
  one_error: { tone: 'stop', title: 'This order was not loaded.',
    why: 'The red message says why. It also shows when the address names an order that does not exist.',
    steps: ['Press “↻ Try again”.', 'Or press “← All orders” to go back to the list.'] },
  one_loading: { tone: 'ok', title: 'The order is loading.',
    why: 'The page is counting what was listed against what was received.',
    steps: ['Wait a moment. The order appears by itself.'] },
  note_unsaved: { tone: 'warn', title: 'The note to the supplier is not saved yet.',
    why: 'You typed in the box “Note to the supplier”, and the button next to it says “Save note”. The supplier sees the note only after it is saved.',
    steps: ['Press “Save note”. The button then says “Saved ✓”, and the supplier can read the note on their side.', 'If a red message is at the top, the note was not saved. Press “Save note” again.',
      '“Copy report” adds the saved note only. Save first when the copied report must carry this text.', 'If you press “← All” before saving, the page asks before it throws the text away.'] },
  one_action_error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message at the top says what was not done, and why.',
    steps: ['Read the red message.', 'The order under it shows what is saved. Look at it before you try again.', 'When the message is about a note you posted, your text is still in the box. Press “Post” again.',
      'When it says the report was not copied, nothing new is on the clipboard. Press “Copy report” again.'] },
  one_archived: { tone: 'ok', title: 'This order is archived.',
    why: 'The order is reconciled and put away. The page still counts what was listed against what is received.',
    steps: ['You can still read the order, write the note to the supplier, and download the reports.', 'Press “Bring back from archive” to move the order to the “Active” tab again. The page asks first, and then goes back to the list.'] },
  one_reconciled_open: { tone: 'warn', title: 'This order is reconciled, but its resolution is not finished.',
    why: 'The count is frozen, and the “Resolution” card still has a step that is not ticked: the refund, the replacement or the write-off is not settled yet.',
    steps: ['Do the next open step on the “Resolution” card when it happens, and tick it.', 'Write what was agreed in “Note to the supplier” and press “Save note”. The supplier can read that note.',
      'You can press “Archive” at any time. The resolution stays on the order.'] },
  one_reconciled: { tone: 'ok', title: 'This order is reconciled.',
    why: 'The order is closed, and the count was frozen on the day shown at the bottom, in EST.',
    steps: ['Press “Copy report” to copy a short text of the result. Paste it in the chat with the supplier.', 'You can still write or change “Note to the supplier”, and press “Save note”.',
      'Press “Archive” to move the order to the “Archived” tab. The page asks first. You can bring it back from there.'] },
  one_store: { tone: 'warn', title: 'This order was bought from several stores. It is not closed here.',
    why: 'A store order is checked store by store. It is closed by its audit, so this page has no close button for it.',
    steps: ['Use this page to read the count and to download the reports.', 'The audit is on the order’s page under Purchase Orders.', 'Only an account with the permission “Audit store orders” can sign it. Ask a person who has it to open that page and press “Mark audited”. The order is then reconciled.'] },
  one_receiving: { tone: 'warn', title: 'The warehouse is still receiving this order.',
    why: 'The page does not show a finished receiving batch for this order, so more pairs may still be scanned in. The count on this page can still change.',
    steps: ['Wait until the warehouse finishes the batch of this order. The chip then stops saying “Receiving”.', 'Do not close the order now unless you are sure nothing more comes. Closing freezes the count as it is.'] },
  one_blind: { tone: 'warn', title: 'This order was received without a manifest.',
    why: 'Nobody listed what the boxes should hold, so the page cannot say what is short or over. The lines are what the warehouse counted.',
    steps: ['Read the lines. They are the only record of this shipment.', 'Press “What we received” to download our count, and send it to the supplier when they ask.',
      'Press “Reconcile & close” when the count is accepted. The page asks first, and the order is then “Reconciled”.'] },
  one_resolving: { tone: 'warn', title: 'This order has a discrepancy, and somebody is working on it.',
    why: 'At least one step on the “Resolution” card is ticked. The order stays open until the count is right or somebody closes it.',
    steps: ['Do the next open step on the “Resolution” card when it happens, and tick it. A step opens only after the step before it.',
      'Write for the staff in “Internal notes”. Suppliers cannot see those.', 'Write for the supplier in “Note to the supplier” and press “Save note”.',
      'Press “Reconcile & close” when nothing more will arrive. The page asks first, and the count is frozen as it is.'] },
  one_settled: { tone: 'warn', title: 'The resolution is settled, and the order is still open.',
    why: 'Every step on the “Resolution” card is ticked, but the count still differs from what was listed.',
    steps: ['Check the lines once more.', 'Press “Reconcile & close” to close the order with the count as it is. The page asks first.'] },
  one_discrepancy: { tone: 'stop', title: 'The count does not match what was listed.',
    why: 'The lines at the top of the table are the problems: pairs that are short, extra, in a size that was not listed, not on the order, or never sent.',
    steps: ['Read the problem lines. The card “By box” says which box each difference is in, when the supplier listed the boxes one by one.',
      'Press “Copy report” and paste the text in the chat with the supplier. Or download “What we received” as the proof.',
      'Tick “Supplier contacted” on the “Resolution” card when you have told them. Then pick what was agreed: “Refund”, “Replacement” or “Write off”.',
      'Press “Reconcile & close” only when nothing more will arrive. The page asks first, and the count is frozen as it is.'] },
  one_boxes_out: { tone: 'ok', title: 'Nothing is wrong so far, and a box has not left the supplier yet.',
    why: 'Nothing is short, extra or wrong so far. At least one label of this order is not shipped yet, so more pairs are still due.',
    steps: ['Wait for the last box. Nothing has to be done now.', 'Do not close the order now unless you are sure the box will never come. Closing freezes the count as it is.'] },
  one_sizes: { tone: 'warn', title: 'The count is right, but some pairs came in another size.',
    why: 'Every shoe arrived in the full number. Some pairs are in a different size than the supplier wrote on the manifest. That is not a discrepancy.',
    steps: ['Read the lines under the note that starts with “Size differs from the manifest”. Each one says how many pairs came in which other size.', 'Check that those sizes are what the warehouse really has.',
      'Press “Sizes reviewed · close”. The page asks first, and the order is then “Reconciled” with these sizes on record.'] },
  one_ready: { tone: 'ok', title: 'Everything matches. The order can be closed.',
    why: 'Nothing is short, extra or wrong. Some orders that match exactly close by themselves, when every check of the system passes. This one is still open.',
    steps: ['Press the fold line that ends with “matched ✓” to see the lines.', 'Press “Confirm & close”. The page asks first, and the order is then “Reconciled” with this count frozen.'] },
  one: { tone: 'ok', title: 'This order is not being received.',
    why: 'The page shows what was listed against what was received. An order can be closed here only while it is being received.',
    steps: ['Read the count.', 'Press “← All” to go back to the list.'] },
};

/**
 * Which text fits the screen. On the list: what cannot be read, a red message, the exact reason
 * the list is empty, then what narrows it, then work to do. On one order: an unsaved note (what
 * the person is doing), a red message, then where the order stands.
 *   list: s = { view:'list', loaded, listFailed, error, archived, q, supplier, rstate, rows, capped, toDo }
 *   one:  s = { view:'one', loaded, loadFailed, error, noteDirty, status, byStore, blind, intakeDone,
 *               awaitingBoxes, clean, sizeOnly, resolution:'none'|'open'|'settled' }
 */
export function reconciliationHelpKey(s = {}) {
  if (s.view === 'one') {
    if (!s.loaded) return s.loadFailed ? 'one_error' : 'one_loading';
    if (s.noteDirty) return 'note_unsaved';
    if (s.error) return 'one_action_error';
    if (s.status === 'closed') return 'one_archived';
    if (s.status === 'reconciled') return s.resolution === 'open' ? 'one_reconciled_open' : 'one_reconciled';
    if (s.status !== 'receiving') return 'one';
    if (s.byStore) return 'one_store';
    if (!s.intakeDone) return 'one_receiving';
    if (s.blind) return 'one_blind';
    if (!s.clean) return s.resolution === 'open' ? 'one_resolving' : s.resolution === 'settled' ? 'one_settled' : 'one_discrepancy';
    if (s.awaitingBoxes) return 'one_boxes_out';
    if (s.sizeOnly) return 'one_sizes';
    return 'one_ready';
  }
  if (!s.loaded) return s.listFailed ? 'list_error' : 'list_loading';
  if (s.error) return 'error';
  if (!s.rows) {
    if (s.q) return 'empty_search';
    if (s.supplier || s.rstate) return 'empty_filter';
    return s.archived ? 'empty_archived' : 'empty';
  }
  if (s.q) return 'search';
  if (s.supplier) return 'supplier';
  if (s.rstate) return 'filtered';
  if (s.capped) return 'archived_capped';
  if (s.archived) return 'archived';
  return s.toDo ? 'to_do' : 'list';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const G = (id) => `[data-guide="${id}"]`;
const LIST = {
  listFailed: { sel: T('rcn-list-failed'), hl: 'The list did not load', title: 'The page could not read the orders.', points: ['Press “↻ Try again”.'] },
  error: { sel: T('rcn-error'), hl: 'The red message', title: 'Something was not done.', points: ['The message says what, and why.'] },
  tabs: { sel: '.rcn-tabs', hl: 'The two tabs', title: 'These tabs pick which orders are listed.', points: ['“Active” holds the orders that are being received and the reconciled ones.', '“Archived” holds the orders that were put away with “Archive”.'] },
  search: { sel: '.rcn-search', hl: 'The search', title: 'This box finds an order on the tab that is picked.', points: ['Type a shoe, a style code, a UPC, a tracking number, a PO code, or the words on a chip.', 'The words of a shoe must all be in the name of one shoe.', 'While you search, the numbers next to the box say how many orders match.'] },
  filters: { sel: '.rcn-filters', hl: 'The two boxes', title: 'These boxes narrow the list.', points: ['“Supplier” shows the orders of one supplier.', '“Reconciled?” shows only the orders that still need work, or only the closed ones.', '“Clear” is shown when one of the boxes is set.'] },
  tally: { sel: T('rcn-tally'), hl: 'The supplier’s count', title: 'This line counts the orders of the supplier that is picked.', points: ['It counts the orders on the “Active” tab: not reconciled, and reconciled.', 'It also counts the archived orders, and the orders that are not received yet. Those are on Purchase Orders.'] },
  empty: { sel: T('rcn-empty'), hl: 'No order to show', title: 'This box says why the list is empty.', points: ['When a search or a filter hides the orders, the button in the box clears it.'] },
  card: { sel: '.po-card-wrap', hl: 'One order', title: 'One card is one purchase order.', points: ['It shows the PO code, a chip that says where the order stands, the supplier, and how many units were received.', 'A line “Resolution open” means a refund, a replacement or a write-off is not settled yet.', 'The last line, when there is one, is the note the supplier can read.', 'Press the card to open the order.'] },
  bringBack: { sel: '.rcn-unarchive', hl: 'Bring back', title: 'This button takes the order out of the archive.', points: ['The page asks first.', 'The order goes to the “Active” tab as “Reconciled”, with the same count.'] },
  capped: { sel: T('rcn-capped'), hl: 'The list is cut', title: 'Only 100 archived orders are listed.', points: ['An older archived order is not on this list.'] },
};
const ONE = {
  error: { sel: T('rcn-error'), hl: 'The red message', title: 'Something was not done.', points: ['The message says what, and why.', 'The order under it shows what is saved.'] },
  loadFailed: { sel: T('rcn-one-failed'), hl: 'The order did not load', title: 'The page could not read this order.', points: ['Press “↻ Try again”, or “← All orders” to go back to the list.'] },
  head: { sel: `${G('rcn-head')} .po-card-top`, hl: 'The order', title: 'This line names the order and says where it stands.', points: ['The chip is the same one as on the list.', 'The line under it says how many units were received.'] },
  blind: { sel: '.rcn-no-manifest', hl: 'No manifest', title: 'Nobody listed what this shipment should hold.', points: ['Every unit that was received is recorded.', 'Nothing is marked as short or over, because there is nothing to compare with.'] },
  summary: { sel: '.rcn-summary', hl: 'The result', title: 'These chips are the result in short.', points: ['Green chips count the lines that match.', '“short”, “over”, “wrong size”, “not on PO” and “never sent” count the lines with a problem.', '“still to come” counts pairs that have not left the supplier yet. They are not a problem.', '“in a different size” counts pairs of the right shoe in another size. They are not a problem.'] },
  reports: { sel: '.mf-print', hl: 'The downloads', title: 'These buttons download the order on paper.', points: ['Pick “PDF” or “CSV” first. The page remembers it on this device.', '“Per box” and “Whole order” are what was listed for the order.', '“What we received” is our own count, box by box. It is shown once something was received.', '“Discrepancies by box” is shown only when a box differs from its list.', 'Tick “Prices” only when the cost and the tip must be on the sheet.'] },
  byBox: { sel: '.rcn-boxdiff', hl: 'By box', title: 'This card says which box each difference is in.', points: ['A red number is pairs missing from that box. An amber number is pairs that were not listed for it.', 'A pair that came in another box, or in another size, is said in its own line. It is not missing.', 'A box that has not arrived is named at the bottom. It is not counted as short.'] },
  received: { sel: '.rcn-received', hl: 'What we received', title: 'This is what the warehouse counted, box by box.', points: ['Each box shows its tracking number and the pairs that came out of it.', 'This is the proof to show a supplier when pairs are short.'] },
  lines: { sel: G('rcn-lines'), hl: 'The lines', title: 'One line is one shoe in one size.', points: ['The big number is how many arrived. The number after the slash is how many were listed. An order without a manifest shows the count only.', 'The lines with a problem are at the top. The matching lines are folded under the line that ends with “matched ✓”.', '“By SKU” puts every size of one shoe on one line. “By size” is one line for each size.',
    '“Short” is pairs that are on the list of a box that was sent, and that did not arrive. The list is what the manifest says, so check who entered it before you tell the supplier. When there is one list for the whole order and not one for each box, the page cannot tell what was sent: “Short” then only means fewer pairs arrived than were listed.', '“Over” is more pairs than listed. “Wrong size” is a size that was not listed for that shoe. “Not on PO” is a shoe the order does not have.',
    'A line that ends with “to come” is still on its way. A line that ends with “never sent” was bought and never put in a box.'] },
  note: { sel: '.rcn-note', hl: 'Note to the supplier', title: 'The supplier can read this note.', points: ['Write what happened and what was agreed, and press “Save note”.', 'An order has one note. Saving again replaces it.', 'The note can be written at any time, also after the order is reconciled or archived.'] },
  resolution: { sel: G('rcn-resolution'), hl: 'Resolution and internal notes', title: 'These two cards are for an order that went wrong.', points: ['Tick “Supplier contacted” when you have told the supplier. Then press “Refund”, “Replacement” or “Write off”.',
    'For a refund, type the credit reference and the amount agreed, and press “Save”. When the money arrives, type the amount received and press “Save”.',
    'For a replacement, type the tracking number and press “Save”. That adds a label to this order, and a reconciled order opens for receiving again.',
    'Press a ticked box to take that step back.', '“Internal notes” are for staff. Suppliers cannot see them. Type a note and press “Post”.', '“Send to supplier” under a note makes that note the note the supplier sees. The page asks before it replaces another one.'] },
  receipts: { sel: '.po-rcpts', hl: 'Receipts', title: 'These boxes hold the receipts of the order.', points: ['One box is for the purchase receipts, and one is for the drop-off receipts.'] },
  store: { sel: T('rcn-store-order'), hl: 'A store order', title: 'This order is closed by its audit.', points: ['The audit is on the order’s page under Purchase Orders.'] },
  actions: { sel: '.rcn-actions', hl: 'The buttons at the bottom', title: 'These buttons work on the whole order.', points: ['“Copy report” copies a short text of the result, with the saved note, to paste in the chat with the supplier.',
    'The close button is shown while the order is being received. An order bought from several stores has no close button here. The button says “Reconcile & close”, “Confirm & close” or “Sizes reviewed · close”. It asks first, and then freezes the count.',
    'A grey line under it warns when more pairs may still come.', 'A reconciled order has “Archive”. An archived order has “Bring back from archive”.'] },
};
const LIST_ORDER = ['listFailed', 'error', 'empty', 'tabs', 'search', 'filters', 'tally', 'card', 'bringBack', 'capped'];
const ONE_ORDER = ['error', 'loadFailed', 'head', 'blind', 'summary', 'reports', 'byBox', 'received', 'lines', 'note', 'resolution', 'receipts', 'store', 'actions'];
const FIRST = {
  search: ['search'], empty_search: ['empty', 'search'], empty_filter: ['empty', 'filters'], supplier: ['tally', 'filters'], filtered: ['filters'],
  archived: ['tabs', 'card', 'bringBack'], archived_capped: ['capped'], empty_archived: ['empty', 'tabs'],
  note_unsaved: ['note'], one_reconciled_open: ['resolution'], one_resolving: ['resolution'], one_settled: ['resolution', 'actions'],
  one_discrepancy: ['summary', 'lines'], one_blind: ['blind'], one_store: ['store'], one_sizes: ['lines', 'actions'],
  one_ready: ['summary', 'actions'], one_receiving: ['actions'], one_boxes_out: ['actions'], one_archived: ['actions'], one_reconciled: ['actions'],
};
const ONE_KEYS = new Set(Object.keys(RECONCILIATION_HELP).filter((k) => k === 'note_unsaved' || k === 'one' || k.startsWith('one_')));

export function reconciliationTour(key) {
  const k = RECONCILIATION_HELP[key] ? key : 'list';
  const first = FIRST[k] || [];
  const [parts, order] = ONE_KEYS.has(k) ? [ONE, ONE_ORDER] : [LIST, LIST_ORDER];
  return [...first, ...order.filter((p) => !first.includes(p))].map((p) => parts[p]);
}
