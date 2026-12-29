// The "?" guide on the "New Batch (Purchase Order)" form (PH team / admin at
// /ph/purchase-orders; site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `createPoHelpKey(state)` turns what the screen shows into ONE key,
//   `CREATE_PO_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `createPoTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/purchase-orders.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This form changes no
// pair: it opens an order for a supplier, with one label for each box they will ship.

export const CREATE_PO_HELP = {
  // ---- after "Create batch" ----
  created_pdf: { tone: 'warn', title: 'The order was created, but check the labels PDF.',
    why: 'The order and its labels are saved. The line under the list of labels says what happened to the PDF you dropped in: it was not saved, or none of its pages matched a tracking number.',
    steps: ['Read that line.', 'Open the order from “Purchase Orders” on Home.', 'In the part “Shipping labels” of the order, add the PDF again. The supplier prints each box’s label from that file.',
      'Press “Create another” for a new order, or “Done” to go back to Home.'],
    tip: 'Do not create the order a second time. It already exists.' },
  created: { tone: 'ok', title: 'The order was created.',
    why: 'The card shows its PO code, the supplier, how many labels it has and the tracking number of each label. The supplier whose account you picked sees this order when they sign in.',
    steps: ['Send the physical labels to the supplier.', 'Press “Create another” to open the form again, empty.', 'Press “Done” to go back to Home.'],
    tip: 'To change the order later, open it from “Purchase Orders” on Home.' },

  // ---- the form ----
  error: { tone: 'stop', title: 'Something on this form was refused.',
    why: 'The red message at the top says what. No order was created by that press.',
    steps: ['Read the red message.', 'When it asks for a supplier account, pick one in “Supplier account”.', 'When it is about a PDF, drop a PDF file that has one shipping label on each page, or type the tracking numbers yourself.',
      'Press “Create batch” again when the form is right.'] },
  suppliers_failed: { tone: 'stop', title: 'The supplier accounts were not loaded.',
    why: 'The list “Supplier account” is empty because the page could not read the accounts. An order cannot be created without one.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.', 'What you typed on the form stays while you do this.'] },
  no_suppliers: { tone: 'stop', title: 'There is no supplier account yet.',
    why: 'An order is opened for one supplier account, and no approved account has the role supplier. “Create batch” is off until there is one.',
    steps: ['Ask an admin to give the supplier’s account the role supplier in “Check Access”.', 'When the account is approved it appears in “Supplier account” by itself.'] },
  imported: { tone: 'ok', title: 'The labels were read from the PDF. Check them.',
    why: 'Each page of the PDF became one row with its tracking number. The line above the rows says how many were added and which pages were skipped.',
    steps: ['Compare each row with the label it came from. A number can be corrected by typing.', 'Pick the courier on a row where it was not detected.', 'A row left with no tracking number still becomes a label, with no number. Remove a row you do not need with “×”.',
      'Fill in “Supplier account” and the other details when they are still empty.', 'Press “Create batch”. The order is created, and the next screen says whether the PDF was saved with it.'],
    tip: 'A tracking number that is already in the list is not added a second time.' },
  ready: { tone: 'ok', title: 'This form opens a new order for a supplier.',
    why: 'An order has one supplier, and one shipping label for each box they will send. The supplier then says what is inside each box, and the warehouse receives the boxes against the order.',
    steps: ['Pick the supplier in “Supplier account”.', 'Pick what the order is for: “Shoes” or “Empty shoe boxes”.', 'Type a tag and the date of purchase when you have them. The date is filled in with today, in EST.',
      'Add the labels: drop the labels PDF on the dashed box, or type each tracking number and press “+ Add label” for another row.', 'Press “Create batch”. The next screen shows the PO code of the new order.'],
    tip: '“Cancel” leaves the form. The page asks first when you have typed something, because nothing on this form is saved until “Create batch”.' },
};

/**
 * Which text fits the screen. Order: the "created" screen; then what was refused; then why
 * no supplier can be picked; then the labels read from a PDF; then the empty form.
 *   s = { created, pdfNotSaved, error, suppliersFailed, noSuppliers, imported }
 */
export function createPoHelpKey(s = {}) {
  if (s.created) return s.pdfNotSaved ? 'created_pdf' : 'created';
  if (s.error) return 'error';
  if (s.suppliersFailed) return 'suppliers_failed';
  if (s.noSuppliers) return 'no_suppliers';
  if (s.imported) return 'imported';
  return 'ready';
}

const P = {
  created: { sel: '[data-guide="po-created"]', hl: 'The new order', title: 'This card is the order you just created.', points: ['The first line is its PO code.', 'Under it are the supplier, the number of labels and what the order is for.', 'Each label is listed with its tracking number, or “— no tracking #” when it has none.'] },
  createdPdf: { sel: '[data-testid="po-created-pdf"]', hl: 'The labels PDF', title: 'This line says what happened to the labels PDF.', points: ['When it says the PDF was saved, the supplier can print the labels from the order.', 'When it says the PDF could not be saved, or that no page matched, add the PDF again from the order itself.'] },
  createdBar: { sel: '[data-guide="po-created"] .modal-actions', hl: 'Done, Create another', title: 'These leave this screen.', points: ['“Create another” opens the form again, empty.', '“Done” goes back to Home.'] },
  error: { sel: '[data-testid="po-new-error"]', hl: 'The red message', title: 'This message says what was refused.', points: ['Read it before you go on.', 'It goes away the next time you press “Create batch” or add a PDF.'] },
  retry: { sel: '[data-testid="po-suppliers-failed"]', hl: 'Try again', title: 'This reads the supplier accounts again.', points: ['Press “↻ Try again”.'] },
  none: { sel: '[data-testid="po-no-suppliers"]', hl: 'No supplier accounts', title: 'This box says why no supplier can be picked.', points: ['An admin sets the role of a supplier’s account in “Check Access”.'] },
  details: { sel: '[data-guide="po-new-details"]', hl: 'Batch details', title: 'This part says who the order is for.', points: ['“Supplier account” is the account that sees this order when the supplier signs in.', '“Shoes” is an order of pairs. “Empty shoe boxes” is an order of replacement boxes for pairs that arrived crushed or with no box.', 'The tag, the date and the notes can be changed later with “Edit details” on the order, until the order is reconciled or closed.'] },
  drop: { sel: '.po-dropzone', hl: 'The labels PDF', title: 'Drop the labels PDF here.', points: ['The file must have one label on each page. Several files can be dropped at once.', 'Each page becomes one row with its tracking number. Pages with no tracking number, such as packing slips, are skipped.', 'After “Create batch” the page saves the file with the order, and the next screen says whether that worked.'] },
  status: { sel: '.po-pdf-status', hl: 'What was read', title: 'This line says what the PDF gave.', points: ['It counts the labels added and the pages skipped.', 'When it says no tracking number could be read, type the numbers in the rows.'] },
  rows: { sel: '.po-label-rows', hl: 'The label rows', title: 'One row is one shipping label.', points: ['Type the tracking number and pick the courier.', '“×” removes a row. The last row cannot be removed.', 'A row with no tracking number still becomes a label with no number.'] },
  bar: { sel: '.po-submit-bar', hl: 'Cancel, Create batch', title: 'These finish or leave the form.', points: ['“Create batch” creates the order with these labels.', '“Cancel” leaves without creating anything. The page asks first when you have typed something.'] },
};

const TOURS = {
  created_pdf: ['createdPdf', 'created', 'createdBar'],
  created: ['created', 'createdPdf', 'createdBar'],
  error: ['error', 'details', 'drop', 'rows', 'bar'],
  suppliers_failed: ['retry', 'details'],
  no_suppliers: ['none', 'details'],
  imported: ['status', 'rows', 'details', 'bar'],
  ready: ['details', 'drop', 'rows', 'bar'],
};

export function createPoTour(key) {
  return (TOURS[CREATE_PO_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
