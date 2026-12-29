// The "?" guide on ONE purchase order (opened from the "Purchase Orders" list, PH team / admin
// at /ph/po-status?po=…; site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `poDetailHelpKey(state)` turns what the screen shows into ONE key,
//   `poDetailGuideFor({ canAudit, canUnaudit })` gives { help, tour } for the reader,
//   a tour step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/purchase-orders.md.
//
// THREE READERS, ONE OBJECT EACH. "Every situation" lists every key of the object the page is
// given, so each reader gets only the words for the buttons they have:
//   PO_DETAIL_HELP          PH team without the `audit_po` privilege (no "Mark audited")
//   PO_DETAIL_HELP_AUDITOR  PH team with `audit_po` ("Mark audited", not "Undo the audit")
//   PO_DETAIL_HELP_ADMIN    an admin ("Mark audited" and "Undo the audit")
// Both flags come from the server (po/audit `can`) and are false until it answered.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). Nothing on this page
// changes a pair in the warehouse: the order is the paperwork (what was declared, which
// labels, which receipts), and the warehouse's count is only read here.

const READERS = ['ph', 'auditor', 'admin'];

function build(reader) {
  const canAudit = reader !== 'ph';
  const canUnaudit = reader === 'admin';
  return {
    // ---- an inline form is open ----
    editing_details: { tone: 'ok', title: 'You are changing the details of this order.',
      why: 'The form holds the supplier account, what the order is for, the tag, the date of purchase, the number of boxes expected and the notes. Nothing is saved until you press “Save details”.',
      steps: ['Change what is wrong.', 'Leave “Supplier account” on the line that ends with “(unchanged)” to keep the supplier.', 'Press “Save details”. The order is saved and the form closes.', 'Press “Cancel” to close the form and keep the order as it was.'],
      tip: 'When you switch between “Shoes” and “Empty shoe boxes” on an order that already has lines, the lines are kept, and a note under the two buttons says what each line then still needs.' },
    adding_labels: { tone: 'ok', title: 'You are adding labels to this order.',
      why: 'Each row becomes one new label on the order. Nothing is added until you press “Add to order”.',
      steps: ['Drop the labels PDF on the dashed box, or type each tracking number in a row.', 'Pick the courier of a row when it was not detected.', 'Press “+ Another” for one more row, and “×” to remove a row.',
        'When a PDF was read, leave the tick on to save that PDF with the order, so the supplier can print each label from it.', 'Press “Add to order”. Rows with no tracking number are left out.', 'Press “Cancel” to close the form and add nothing.'],
      tip: 'A tracking number that is already on this order is skipped when a PDF is read.' },
    assigning_labels: { tone: 'ok', title: 'You are putting tracking numbers on the boxes.',
      why: 'Each row is one box of this order that has not shipped yet. The number you give a box becomes the label of that box.',
      steps: ['Drop the labels PDF you bought from the courier, or type each number in its row.', 'The numbers of a PDF are laid onto the boxes in order: page 1 on the first box. Check every row against the real label, because the courier can return the pages in another order.',
        'Press the button that starts with “Assign”. Only the rows that have a number are saved.', 'Press “Cancel” to close the form and change nothing.'] },

    // ---- nothing to show ----
    load_error: { tone: 'stop', title: 'The order was not loaded.',
      why: 'The red message says why. It can be the connection, or the order no longer exists, for example because it was deleted.',
      steps: ['Press “↻ Try again”.', 'If the message says the order was not found, press “← All purchase orders” and look for it in the list, or under “🗑 Deleted POs” there.'] },
    loading: { tone: 'ok', title: 'The page is loading the order.',
      why: 'It reads the order, its labels, what was declared and what the warehouse received.',
      steps: ['Wait until the order appears.'] },
    error: { tone: 'stop', title: 'Something was not done.',
      why: 'The red message at the top of the page says what was refused, or what could not be read. The order under it is shown as it was last read.',
      steps: ['Read the red message.', 'When it says the order is reconciled or closed, its count is frozen and that change cannot be made here.', 'Otherwise do the step again.'],
      tip: 'A form or a panel further down shows its own red message next to its own buttons. Look there when the top of the page is clean and a press did nothing.' },

    // ---- finished orders ----
    store_audited: { tone: 'ok', title: 'This store order is audited and closed.',
      why: 'The audit table was frozen onto the order when it was marked audited. The chip in the audit panel says who did it and on which day, in EST. The store list and the labels can no longer be changed.',
      steps: ['Press a store in the audit table to see its shoes and sizes.', 'Press “CSV” or “PDF” in the audit panel to save the table.',
        canUnaudit ? 'Press “Undo the audit” only when the audit must be done again. The order goes back to Receiving and the frozen table is dropped.' : 'Only an admin can undo an audit. Ask an admin when the audit must be done again.'] },
    reconciled: { tone: 'ok', title: 'This order is reconciled.',
      why: 'The count of the order is frozen. The buttons that change the details of the order, its labels and what is declared on them are not shown any more. A card named “Replacement shipment” can still be filled.',
      steps: ['Read the labels, what was declared and what was received.', 'Use the “Download:” row to save the manifest.', 'The comparison of declared and received is on “PO Reconciliation”, which you open from Home.'] },
    closed: { tone: 'ok', title: 'This order is closed.',
      why: 'It was archived. It can be read here. The buttons that change the order are not shown.',
      steps: ['Read the labels, what was declared and what was received.', 'An archived order is brought back on “PO Reconciliation”, on its “Archived” tab.'] },

    // ---- a store order ----
    store_new: { tone: 'ok', title: 'This store order has no store list yet.',
      why: 'A store order is one supplier buying from several stores. Its list is entered store by store, with the price of each shoe, and that list is the invoice.',
      steps: ['Press “📋 Paste the store list”.', 'Paste the list: a line that starts with “Store:” for each store, then each shoe with its price, then one line “size x qty” for each size.', 'Check the preview and press the button that starts with “Add”.',
        'After that, press “+ Add a box” under a store for each box that store ships.'],
      tip: 'The supplier can enter the same list from their own account. When they did, it appears here.' },
    store_audit_failed: { tone: 'stop', title: 'The audit of this order was not loaded.',
      why: 'The panel under the store list shows a red message in place of the audit table.',
      steps: ['Press “↻ Try again” in that panel.', 'The store list above it is loaded and can be used meanwhile.'] },
    store_untied: { tone: 'warn', title: 'Received boxes are not tied to a store.',
      why: 'The warehouse received boxes that matched no label of this order, so the page does not know which store sent them. Their pairs are counted for the order, and for no store.',
      steps: ['Find the box “Not tied to a store” in the store list.', 'On each line that has “Tie to…”, open it and pick the label the box came under. The label says which store it is.', 'A box that is tied leaves this list.'],
      tip: 'The order cannot be marked audited while pairs are not tied to a store.' },
    labels_wanted: { tone: 'warn', title: 'The supplier is waiting for shipping labels.',
      why: 'The box “Labels requested” at the top of the order says how many boxes are packed with no tracking number.',
      steps: ['Buy the labels from the courier.', 'Press the button that starts with “Assign labels to”.', 'Drop the labels PDF, or type each tracking number, and check every row.', 'Press the button that starts with “Assign”. When every box of the supplier has a number, the box “Labels requested” goes away.'] },
    store_unconfirmed: { tone: 'warn', title: 'The store list is not confirmed yet.',
      why: 'The chip “Not confirmed yet” means the supplier has not said the list is complete. They can still change it, and so can you.',
      steps: ['Check each store: its shoes, sizes, quantities and the price of each.', 'Correct a line in its fields. A typed change is saved when you leave the field.', 'Ask the supplier to confirm the list from their account, or press “Confirm for the supplier” when they told you it is right.'],
      tip: '“Confirm for the supplier” is off while a line has no price. A chip counts the lines without a price.' },
    store_to_audit: { tone: 'warn', title: 'This store order has landed and waits for the audit.',
      why: 'Every box is in, or somebody called it landed. From now on the audit table shows what each store is short and what that is worth.',
      steps: ['Press a store in the audit table to open it.', 'Add the card charges of that store with “+ Charge”, and its receipts with “+ Photo / PDF” or “✉ From email…”.', 'Read the columns “Short”, “Over” and “$ owed”, and the last column, which compares the card with the list.',
        'Record what the supplier agreed to credit with “Edit” on the line “Credit”.',
        canAudit ? 'Press “Mark audited” when the numbers are settled. The table is frozen onto the order and the order becomes Reconciled.' : 'You do not have the button “Mark audited”. Tell the person who audits store orders that this one is ready.'],
      tip: canAudit ? '“Mark audited” is off while the order is not landed, while received pairs are not tied to a store, and while the order is not in Receiving.' : 'The charges, the receipts and the credit you enter are kept on the order for the person who audits it.' },
    store_open: { tone: 'ok', title: 'This is a store order that is still arriving.',
      why: 'The list by store is the invoice. The audit panel under it counts the boxes that are in, and it does not call anything short before the order has landed.',
      steps: ['Open a store to see its shoes and its boxes.', 'Press “+ Add a box” under a store when it ships one more box.', 'When a box will never arrive and “Call it landed…” is shown in the audit panel, press it and say why. The audit then counts that box short.',
        'Card charges and receipts can already be added in the audit table: press a store to open it.'] },

    // ---- an ordinary order ----
    no_labels: { tone: 'warn', title: 'This order has no label.',
      why: 'Every label was removed or moved to another order. The warehouse receives a box against its label, so an order with no label cannot be matched to a parcel.',
      steps: ['Press “+ Add label” and enter the tracking numbers.', 'When a label was removed by mistake, press “Restore” next to it under “Removed labels”.', 'When the order itself is a mistake, press “Delete this purchase order” at the bottom, when that button is shown.'] },
    blind: { tone: 'warn', title: 'Pairs were received, and nothing was declared.',
      why: 'The order shows “0 declared” next to a received count. The warehouse counted the boxes with no list from the supplier to compare with.',
      steps: ['Get the list from the supplier.', 'Enter it on a label with the button that has the words “on their behalf”. When “Add whole-order manifest” is shown, it takes one list for the whole order. When “Import manifest PDF…” is shown, it reads a PDF the supplier sent.', 'The list sets what was expected. It does not change what the warehouse counted.'] },
    unmatched: { tone: 'warn', title: 'Some received pairs are on no label.',
      why: 'The note under the labels counts them. They came in a box with no tracking number, or with a number that is not a label of this order. The reconciliation still counts them.',
      steps: ['Check the tracking number of each label against the parcel.', 'Correct a wrong number with “Tracking #” on that label.', 'When a label is missing, add it with “+ Add label”.'] },
    to_reconcile: { tone: 'warn', title: 'Every label was delivered. The order is ready to compare.',
      why: 'The chip says “Delivered · to reconcile”: the courier delivered every label and the warehouse counted pairs for this order.',
      steps: ['Check that each label shows a received count.', 'Go to Home and open “PO Reconciliation” to compare what was declared with what was received.', 'When the supplier still owes their list or a receipt, add it here first.'] },
    receiving: { tone: 'ok', title: 'The warehouse is receiving this order.',
      why: 'The order is in Receiving. Each label shows what was declared for it and what the warehouse counted into its box so far.',
      steps: ['Read “declared” and “received” on each label.', 'Press “Refresh all tracking” to read the courier status of every label again.', 'When the part “Received into” is shown, it names the batches. “Unlink” takes a batch off this order at once, without asking. The batch and its pairs are not changed.'] },
    shipped: { tone: 'ok', title: 'Labels of this order are on their way.',
      why: 'The chip on each label says where that box is: “Shipped”, “In transit” or “Delivered ✓”.',
      steps: ['Press “Refresh all tracking” to read the courier status of every label again.', 'Press the button that starts with “Tracking history” on a label to see each step of the courier.', 'When the warehouse received a shipment before this order existed, press “Link a received shipment” to join the two.'] },
    ready: { tone: 'ok', title: 'This order is being filled.',
      why: 'The supplier says what is in each box, label by label. Until a label ships, its chip says “Filling”, “Ready to ship” or “With supplier · label made”.',
      steps: ['Read each label: its tracking number, its chip and how many pairs are declared.', 'When the supplier sent their list by message, enter it for them with the button that has the words “on their behalf”.', 'Press “+ Add label” when the supplier bought more labels.', 'Press “Edit details” to correct the supplier, the tag, the date or the notes.'],
      tip: 'The page reads the order again when something on it changes. It waits while you are typing in a field.' },
  };
}

export const PO_DETAIL_HELP = build('ph');
export const PO_DETAIL_HELP_AUDITOR = build('auditor');
export const PO_DETAIL_HELP_ADMIN = build('admin');

/**
 * Which text fits the screen. Order: what the person is DOING (an open form); then why
 * nothing is shown; then what was refused; then a finished order; then things to do now
 * (store orders first: they have their own panels); then the ordinary states.
 *   s = { form: ''|'details'|'labels'|'assign', loaded, loadError, error, status, byStore, stores,
 *         untied, confirmed, audited, auditFailed, landed, labelsWanted, declared, received,
 *         unmatched, labels, delivered, gone }
 */
export function poDetailHelpKey(s = {}) {
  if (s.loaded && s.form === 'details') return 'editing_details';
  if (s.loaded && s.form === 'labels') return 'adding_labels';
  if (s.loaded && s.form === 'assign') return 'assigning_labels';
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.byStore && s.audited) return 'store_audited';
  if (s.status === 'closed') return 'closed';
  if (s.status === 'reconciled') return 'reconciled';
  if (s.byStore) {
    if (!s.stores) return 'store_new';
    if (s.auditFailed) return 'store_audit_failed';
    if (s.untied) return 'store_untied';
    if (s.labelsWanted) return 'labels_wanted';
    if (!s.confirmed) return 'store_unconfirmed';
    if (s.landed && s.status === 'receiving') return 'store_to_audit';
    return 'store_open';
  }
  if (s.labelsWanted) return 'labels_wanted';
  if (!s.labels) return 'no_labels';
  if (!s.declared && s.received > 0) return 'blind';
  if (s.unmatched > 0) return 'unmatched';
  if (s.delivered === s.labels && s.received > 0) return 'to_reconcile';
  if (s.status === 'receiving') return 'receiving';
  if (s.gone > 0) return 'shipped';
  return 'ready';
}

function parts(reader) {
  const canAudit = reader !== 'ph';
  const canUnaudit = reader === 'admin';
  return {
    back: { sel: '.po-back', hl: '← All purchase orders', title: 'This goes back to the list.', points: ['Press “← All purchase orders” to see every order again.'] },
    error: { sel: '[data-testid="po-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['Read it before you go on.'] },
    retry: { sel: '[data-testid="po-load-failed"]', hl: 'Try again', title: 'This reads the order again.', points: ['Press “↻ Try again”.'] },
    loading: { sel: '[data-testid="po-loading"]', hl: 'Loading', title: 'The order is being read.', points: ['The order appears here when the read is done.'] },
    head: { sel: '.po-detail-head', hl: 'The order', title: 'This is the order and where it stands.', points: ['The first line has the PO code and the chips: where the order stands, and whether it is for shoes or for empty boxes.', 'Under it are the supplier, the tag and the date of purchase when they were given, and the number of labels or boxes.', '“declared” is what is listed on the order. “received” is what the warehouse counted, and it is shown once something was received.'] },
    actions: { sel: '.po-detail-actions', hl: 'The buttons of the order', title: 'These act on the whole order.', points: ['“Refresh all tracking” reads the courier status of every label again.', 'When “Link a received shipment” is shown, it joins a batch the warehouse already received to this order.', 'The “Download:” row saves the manifest: pick “PDF” or “CSV”, then press “Per box” or “Whole order”. Tick “Prices” to add the cost and the tip of each line.', 'When “Nudge…” is shown, it opens a form to send the supplier or the warehouse a Telegram message about this order.'] },
    wanted: { sel: '[data-testid="po-labels-wanted"]', hl: 'Labels requested', title: 'The supplier asked for labels.', points: ['The box says how many boxes wait for a tracking number.', 'It goes away when every box of the supplier has a number.'] },
    assignBtn: { sel: '.po-assign-btn', hl: 'Assign labels', title: 'This puts tracking numbers on boxes.', points: ['It opens a form with one row for each box that has not shipped.', 'When every one of those boxes has a number, the button reads “Reassign labels”.'] },
    assignForm: { sel: '.po-assign', hl: 'The assign form', title: 'One row is one box of the supplier.', points: ['Drop the labels PDF, or type the number of each box.', 'Check each row against the real label before you save.', 'The button that starts with “Assign” saves the rows that have a number. “Cancel” closes the form.'] },
    editBtn: { sel: '.po-edit-btn', hl: 'Edit details', title: 'This opens the details of the order.', points: ['The supplier account, what the order is for, the tag, the date, the boxes expected and the notes can be changed there.'] },
    editForm: { sel: '[data-guide="po-details-form"]', hl: 'The details form', title: 'This form changes the order itself.', points: ['“Save details” saves the form and closes it.', '“Cancel” closes it and keeps the order as it was.'] },
    files: { sel: '.po-labels-file', hl: 'Shipping labels', title: 'These are the courier’s label files.', points: ['The supplier prints the label of each box from the PDF that is saved here.', 'When an upload button is shown, it adds a PDF. A file that is already here is not replaced.', 'When “Download all labels” is shown, it saves the labels on file.'] },
    receipts: { sel: '.po-rcpts', hl: 'Receipts', title: 'These are the two kinds of receipt.', points: ['“Purchase receipt” is from the store and shows what was bought and the price paid.', '“Drop-off receipt” is from the courier and proves that the boxes were handed over.', 'A file in the wrong box is moved with the button that starts with “⇄ Move to”.'] },
    batches: { sel: '.po-ov-batches', hl: 'Received into', title: 'These are the receiving batches of this order.', points: ['Each line is one batch, with its number of units, its status and the day it was received.', 'When “Unlink” is shown, it takes the batch off this order at once, without asking. The batch and its pairs stay as they are.', 'A batch is put back with “Link a received shipment”.'] },
    storeList: { sel: '[data-guide="po-store-list"]', hl: 'Order list — by store', title: 'This is the list of the order, store by store.', points: ['The top line counts the stores, the pairs and the money of the whole list.', 'The chips say whether the list is confirmed, and count the lines without a price.', 'Each store opens to its shoes, sizes, quantities and prices, and to the boxes it ships.'] },
    untied: { sel: '.store-untied', hl: 'Not tied to a store', title: 'These received boxes belong to no store yet.', points: ['Each line is one received box, with its batch, its tracking number and its pairs.', 'When “Tie to…” is shown, pick the label the box came under.'] },
    store: { sel: '.store-order-store', hl: 'One store', title: 'One block is one store.', points: ['The line of the store has its pairs, its money and its number of boxes.', 'When the lines have fields, a change is saved when you leave the field.', 'When “+ Add a box” is shown, it adds one box for this store. When “Rename” is shown, it changes the name of the store.', 'A box with no label of ours can take the store’s own tracking number, with the button “Store’s own tracking #” when it is shown.'] },
    storeActions: { sel: '[data-guide="po-store-actions"]', hl: 'The buttons of the list', title: 'These act on the whole list.', points: ['Each button here is shown only when it can be used on the order as it stands.', 'The button with “📋” opens the paste window to add stores and shoes.', '“Confirm for the supplier” confirms the list and locks it for the supplier. It asks first.', '“Reopen the list” takes the confirmation back, and asks you for the reason.', '“Mark invoice checked” puts a chip on the order with your name and the day.', '“Fill costs from this order’s list” gives received pairs with no cost the price their store paid. It asks before it changes anything.'] },
    auditRetry: { sel: '[data-testid="po-audit-load-failed"]', hl: 'Try again', title: 'This reads the audit again.', points: ['Press “↻ Try again”.'] },
    audit: { sel: '[data-guide="po-audit"]', hl: 'Audit — by store', title: 'This compares what arrived with the list and with the card.', points: ['The chip at the top says how many boxes are in, and whether the order has landed.', 'Each line is one store: declared, the receipt, the card, received, short and over.', '“Short” and “$ owed” show “—” until the order has landed, because a box can still be on its way.', '“CSV” and “PDF” save the table.'] },
    auditTable: { sel: '.store-audit-table', hl: 'The audit table', title: 'Press a store to open it.', points: ['An open store lists its shoes. Press a shoe to see its sizes.', 'While the order is not audited, an open store also has its card charges, its receipts and its credit.', '“+ Charge” adds one line of the card statement. “+ Photo / PDF” adds a receipt. When its total can be read, a window asks you to check it.', '“Remove” next to a charge or a receipt removes it at once, without asking.'] },
    auditActions: { sel: '[data-guide="po-audit-actions"]', hl: 'The buttons of the audit', title: 'These decide where the audit stands.', points: [
      'When “Call it landed…” is shown, it is for an order whose last boxes will never arrive. It asks for the reason.',
      'When “Clear “called landed”” is shown, it takes that decision back.',
      canAudit ? 'When “Mark audited” is shown, it freezes the table onto the order and the order becomes Reconciled. It is off until the order has landed, every received pair is tied to a store, and the order is in Receiving.' : 'Marking the order audited is done by the person who audits store orders. You do not have that button.',
      canUnaudit ? 'When “Undo the audit” is shown, it puts an audited order back to Receiving and drops the frozen table.' : 'Only an admin can undo an audit.'] },
    order: { sel: '.po-ov-order', hl: 'Whole-order manifest', title: 'This is one list for the whole order.', points: ['It is used when the supplier gave one list and did not say which pair is in which box.', 'When the lines have fields, a change is saved when you leave the field, and “×” removes a line after you confirm.', 'When a button with the words “order manifest” is shown, it adds shoes to this list.', 'When “Split by store…” is shown, it puts this list under one store and turns the order into a store order.'] },
    importPdf: { sel: '.po-mf-import', hl: 'Import manifest PDF', title: 'This reads the supplier’s manifest PDF.', points: ['The PDF needs one page for each box.', 'Each page is matched to a label by its tracking number, and you see a preview before anything is added.', 'Only labels with nothing declared yet are filled.'] },
    labelsHead: { sel: '.po-labels-head', hl: 'Labels', title: 'The labels of the order start here.', points: ['The number in brackets counts the labels.', 'When “+ Add label” is shown, it opens a form for new tracking numbers.'] },
    addForm: { sel: '[data-guide="po-add-labels-form"]', hl: 'The new labels', title: 'Each row here becomes one label.', points: ['“+ Another” adds a row.', '“Add to order” saves the rows that have a tracking number.', '“Cancel” closes the form and adds nothing.'] },
    removed: { sel: '.po-removed', hl: 'Removed labels', title: 'These labels were removed from this order.', points: ['Each line says who removed the label and when, in EST.', '“Restore” puts the label back on the order. A line then says whether its contents came back with it.'] },
    label: { sel: '.po-lbl', hl: 'One label', title: 'One card is one label, which is one box.', points: ['The top line has the label number, the courier and the tracking number. The tracking number is a link to the courier’s site.', 'The chip says where the box is: “Filling”, “Ready to ship”, “With supplier · label made”, “Shipped”, “In transit” or “Delivered ✓”.', '“declared” is what is listed for this box. “received” is what the warehouse counted into it.', 'A card named “Replacement shipment” is a box sent later to cover a shortage.'] },
    labelTools: { sel: '.po-lbl .po-track-actions', hl: 'The buttons of the label', title: 'These act on this label.', points: ['When “Refresh this label” is shown, it reads the courier status of this label again.', 'The button that starts with “Tracking history” shows each step of the courier.', 'When “Tracking #” is shown, it corrects the tracking number or the courier.', 'When “Move…” is shown, it moves the label, with what was declared and received on it, to another order.', 'When “Remove” is shown, it takes the label off the order after you type its number. A label with received pairs cannot be removed, only moved.'] },
    lines: { sel: '.po-lbl .po-ov-lines', hl: 'What is declared', title: 'These lines are what this box should hold.', points: ['Each line is one shoe and size with its quantity.', 'When the lines have fields, you can correct the size, the quantity, the price and the tip. A change is saved when you leave the field.', '“×” removes a line after you confirm.'] },
    labelFoot: { sel: '.po-lbl .po-lbl-foot .btn', hl: 'Print and fill', title: 'The buttons at the bottom of a label print it or fill it.', points: ['When “Print label” is shown, it saves the courier’s label of this box from the PDF on file.', 'When a button with the words “on their behalf” is shown, it opens the window to enter what the supplier says is in this box.'] },
    unmatched: { sel: '[data-testid="po-unmatched"]', hl: 'Not on a label', title: 'These received pairs are on no label.', points: ['Their box had no tracking number, or a number that is not a label here.'] },
    danger: { sel: '.po-ov-danger', hl: 'Delete', title: 'This is where an order is deleted.', points: ['When “Delete this purchase order” is shown, it asks for the reason and for the PO code before it deletes.', 'A deleted order is kept under “🗑 Deleted POs” on the list and can be restored there.', 'An order with a receiving batch linked cannot be deleted. The note says to unlink first.'] },
  };
}

const TOURS = {
  editing_details: ['editForm'],
  adding_labels: ['addForm', 'labelsHead'],
  assigning_labels: ['assignForm', 'wanted'],
  load_error: ['error', 'retry', 'back'],
  loading: ['loading', 'back'],
  error: ['error', 'head', 'actions'],
  store_audited: ['audit', 'auditTable', 'auditActions', 'storeList', 'head'],
  reconciled: ['head', 'actions', 'storeList', 'audit', 'order', 'label', 'labelTools', 'batches', 'back'],
  closed: ['head', 'actions', 'storeList', 'audit', 'order', 'label', 'batches', 'back'],
  store_new: ['storeList', 'storeActions', 'head', 'actions', 'editBtn'],
  store_audit_failed: ['auditRetry', 'storeList'],
  store_untied: ['untied', 'storeList', 'store', 'audit'],
  labels_wanted: ['wanted', 'assignBtn', 'label'],
  store_unconfirmed: ['storeList', 'store', 'storeActions', 'audit', 'labelsHead'],
  store_to_audit: ['audit', 'auditTable', 'auditActions', 'storeList', 'storeActions'],
  store_open: ['storeList', 'store', 'storeActions', 'audit', 'auditTable', 'auditActions', 'label', 'labelTools'],
  no_labels: ['labelsHead', 'removed', 'danger', 'head'],
  blind: ['head', 'label', 'labelFoot', 'order', 'importPdf', 'batches'],
  unmatched: ['unmatched', 'label', 'labelTools', 'labelsHead'],
  to_reconcile: ['head', 'label', 'batches', 'receipts', 'actions'],
  receiving: ['head', 'batches', 'label', 'labelTools', 'lines', 'actions'],
  shipped: ['head', 'actions', 'label', 'labelTools', 'lines', 'files', 'receipts'],
  ready: ['head', 'actions', 'editBtn', 'files', 'receipts', 'order', 'importPdf', 'labelsHead', 'label', 'labelTools', 'lines', 'labelFoot', 'removed', 'danger'],
};

const HELP = { ph: PO_DETAIL_HELP, auditor: PO_DETAIL_HELP_AUDITOR, admin: PO_DETAIL_HELP_ADMIN };
const PARTS = Object.fromEntries(READERS.map((r) => [r, parts(r)]));
const tourOf = (reader) => (key) => (TOURS[HELP[reader][key] ? key : 'ready']).map((p) => PARTS[reader][p]);
const GUIDES = Object.fromEntries(READERS.map((r) => [r, { help: HELP[r], tour: tourOf(r) }]));

/** The help object and the tour for this reader. Both flags are FALSE until the server answered. */
export function poDetailGuideFor({ canAudit = false, canUnaudit = false } = {}) {
  return GUIDES[canUnaudit ? 'admin' : canAudit ? 'auditor' : 'ph'];
}
export const poDetailTour = (key, who = {}) => poDetailGuideFor(who).tour(key);
