// The "?" guide on ONE buying request (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `buyCartHelpKey(state)` turns what the screen shows into ONE key,
//   `buyCartHelpFor(reader)[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `buyCartTourFor(reader)(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/buy-cart.md and with
// `nextStep` in src/lib/buycartRules.js (the "Your turn" line at the top of the request).
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
//
// ONE HELP OBJECT PER READER, because "Every situation" lists every key of the object the
// mount is given, and the readers of this page have very different buttons:
//   the BUYER (a supplier account)   keys `b_*`   - adds pairs, closes the request, uploads the
//                                                   receipt, packs. Never a word about the buy
//                                                   call, the cost stack, the audit or a desk's buttons.
//   STAFF with no buying duty        keys `s_*`   - reads; says who the request is waiting for.
//   an APPROVER  (approve_buying)    adds `a_*`   - decides pairs, raises the purchase order.
//   the GIFT CARD DESK (issue_gift_cards) adds `g_*` - records and releases the cards.
//   an AUDITOR   (audit_buying)      adds `u_*`   - the money audit, the shipment sign-off, closing
//                                                   (`u_company_card`: a request with no gift card audit).
//   `d_receipt_unread` belongs to all three desks (each may read a receipt in).
// An account holding several duties gets the keys of each one it holds, and no other.
// ONE KEY PER STAGE of a request, not one per button. Dialogs have no key.
// NO TEXT HERE QUOTES OR DESCRIBES A GIFT CARD CODE.

const COMMON = {
  load_error: { tone: 'stop', title: 'The request was not loaded.',
    why: 'The red message says why. Nothing of the request is shown.',
    steps: ['Press “↻ Try again”.', 'When the message says the request does not exist, or that you do not have access to it, go back to the list of requests.'] },
  loading: { tone: 'ok', title: 'The page is loading the request.',
    why: 'It reads the request with its pairs, its money and its history.',
    steps: ['Wait until the request appears.'] },
  error: { tone: 'stop', title: 'The last step was not done.',
    why: 'The red message under the buttons at the top says what was not done, and why.',
    steps: ['Read the red message.', 'When somebody else changed the request first, look at the request as it is now.', 'Otherwise do the step again.'] },
};

// ------------------------------------------------------------------ the buyer
export const BUY_CART_BUYER_HELP = {
  ...COMMON,
  b_start: { tone: 'warn', title: 'Add the pairs you found to this request.',
    why: 'A request starts empty. Each pair you add is what the approvers decide on.',
    steps: ['In “Add a pair”, type the SKU and press “Look up”. “Scan” reads a barcode with the camera, and “Paste” takes a list.', 'Pick the size, type the price on the shelf ticket and take a photo of the shoe.', 'Press “Ask the desk about this”. When you picked several sizes, the button starts with “Ask about”.', 'The pair appears in the list under “Waiting for a decision”.'] },
  b_adding: { tone: 'ok', title: 'Your request is open, and you can keep adding pairs.',
    why: 'Each pair you add waits for an approver’s decision. The gift cards cannot be released until you close the request.',
    steps: ['Add each pair you find in “Add a pair”.', 'Read the list: approved pairs are at the top with the quantity to buy, then the pairs that wait, then the pairs that were declined.', 'When “✕ Not buying” is shown on an approved pair, press it for a pair you will not buy. The gift cards will not cover that pair.', 'Press “＋ Found more” on a pair when you found more of that shoe, in the same size or another one.', 'When you found everything, press “Close the request”.'],
    tip: 'When pairs still wait for a decision, “Close the request” asks first, because closing turns those pairs down.' },
  b_closed: { tone: 'ok', title: 'You closed this request, and it is with the desk.',
    why: 'The line under the top card says what it waits for: approval, or the gift cards. Nothing can be added while it is closed.',
    steps: ['Wait for the gift cards. The line “Next” at the top says who the request is waiting for.', 'When you found one more pair, press “Re-open to add more” and confirm. You can add pairs again, and you close the request again when you are done.', 'Press “Nudge…” to remind the people it is waiting for.'] },
  b_denied: { tone: 'warn', title: 'This request was turned down.',
    why: 'No pair on it is approved, so no gift cards are released for it.',
    steps: ['Press the line “Declined or not buying” to open that group. A reason, when one was given, is written on the pair.', 'When “Re-open to add more” is shown and you found another pair, press it and add the pair.', 'For another store, go back to the list and press “New request”.'] },
  b_funded: { tone: 'warn', title: 'The money is released. Buy the approved pairs and upload the receipt.',
    why: 'When the request is paid with gift cards, they are in the gift cards section of this request. The receipt is required: the request cannot move on without it.',
    steps: ['Buy only the pairs under “Approved shoes”, in the quantity shown.', 'After you pay, press “Upload receipt” in the “Receipt” section and pick the photo or the PDF of the receipt.', 'When the page lists the rows it read from the receipt, check them, tick each row and press “Save these lines”.', 'When you found one more pair before paying, add it in “Add a pair” when that section is shown, or press “Re-open to add more”.'],
    tip: 'A red “Short” figure at the top means the cards recorded so far are less than what the approved pairs need.' },
  b_receipt_unread: { tone: 'stop', title: 'The receipt is on file, but its lines are not saved.',
    why: 'The request has the picture of the receipt and no total yet. Nothing can be checked against it until the lines are saved.',
    steps: ['Go to the “Receipt” section.', 'When rows are listed, read them against the paper receipt, correct what was read wrong and tick each row.', 'Check the three figures: goods, tax and total charged.', 'Press “Save these lines”.', 'When no rows are listed, press “Upload receipt” and pick the receipt again, so the page reads it.'] },
  b_pack_start: { tone: 'warn', title: 'The receipt is in. Start packing the shipment.',
    why: 'Every pair on the receipt has to go into a box before the shipment can be sent.',
    steps: ['When “Start packing this shipment” is shown, press it and type how many boxes you are sending. A guess is fine: you can add a box later.', 'The “Packing” section appears on this request.', 'When you already shipped these pairs on an order you made yourself, press “Already shipped — link to a purchase order” and pick that order.'] },
  b_packing: { tone: 'warn', title: 'Some pairs on the receipt are not in a box yet.',
    why: 'The “Packing” section counts the pairs that are still loose. The last box cannot ship until they are packed.',
    steps: ['When the box buttons are shown, press the box you are filling.', 'When “+1” is shown on a pair, press it each time you put one in that box. The button with a bigger number puts in all that are left of that pair.', 'When “+ Another box” is shown, press it when you need one more box.', 'When “−1” is shown on a line of a box, it takes one pair out again.', 'When the boxes are filled on the order itself, press the order number at the top to open it.'] },
  b_shipping: { tone: 'ok', title: 'The receipt is in, and the request is waiting for the shipment and the checks.',
    why: 'The “Closing conditions” at the bottom list what is still open. The request is closed by an auditor when every line there is true.',
    steps: ['Read the line “Next” at the top. It says what the request is waiting for.', 'When the “Packing” section says “Next: ask for labels.”, press “Ask for labels”.', 'Press the button that starts with “Open the order” to print the box papers and see the tracking numbers.', 'Open “Closing conditions” to see which lines are still open.'] },
  b_done: { tone: 'ok', title: 'This request is closed.',
    why: 'The money and the goods were both checked, and an auditor closed the request.',
    steps: ['Nothing is left to do on this request.', 'Press “Download CSV” to save its pairs as a file.'] },
  b_ended: { tone: 'ok', title: 'This request has ended.',
    why: 'The label at the top says how: cancelled or written off. Nothing can be added to it.',
    steps: ['Read “History” at the bottom to see what happened.', 'For anything else, go back to the list and press “New request”.'] },
};

// ------------------------------------------------------------------ staff, every account
const WAIT_STEPS = ['Press “Nudge…” to remind the people the request is waiting for.', 'Type in the box under “History” and press “Post” to leave a note on the request.'];

export const BUY_CART_STAFF_HELP = {
  ...COMMON,
  s_draft: { tone: 'ok', title: 'The buyer has not asked about a pair yet.',
    why: 'The request was started and nothing on it is waiting for a decision. Nothing can be approved until the buyer adds a pair.',
    steps: ['Wait for the buyer.', ...WAIT_STEPS] },
  s_deciding: { tone: 'ok', title: 'Pairs on this request are waiting for an approver.',
    why: 'The buyer adds pairs one by one, and each one waits under “Waiting for a decision” until an approver answers it.',
    steps: ['Read the pairs: press a line to open the working behind its buy call.', 'The line “Next” at the top says how many pairs wait.', ...WAIT_STEPS] },
  s_list_open: { tone: 'ok', title: 'Every pair so far is decided, and the buyer is still adding.',
    why: 'The label “Buyer still adding” means the buyer has not closed the request. The gift cards wait until they close it.',
    steps: ['Wait for the buyer to close the request.', ...WAIT_STEPS] },
  s_denied: { tone: 'ok', title: 'This request was turned down.',
    why: 'No pair on it is approved, and the buyer closed it.',
    steps: ['Press the line “Declined or not buying” to open that group. A reason, when one was given, is written on the pair.', 'Nothing more happens on this request unless the buyer re-opens it to add another pair.'] },
  s_cards: { tone: 'ok', title: 'The request is approved and waits for the gift cards.',
    why: 'The buyer closed the request and every pair is decided, so the amount the cards must cover is final: it is the figure “Gift cards needed” at the top.',
    steps: ['Wait for the gift card desk to record the cards and release them to the buyer.', ...WAIT_STEPS] },
  s_company_card: { tone: 'ok', title: 'This request is paid with the company card, not with gift cards.',
    why: '“Open cases” says “Funded by company card”, so no gift cards section is shown. The request moves on when the card charge is recorded.',
    steps: ['The card charge is recorded with “Funding…” in “Open cases”, by an account that approves requests. It needs a payment reference and the authorised amount.', ...WAIT_STEPS] },
  s_funded: { tone: 'ok', title: 'The money is released, and the request waits for the receipt.',
    why: 'The buyer is buying the approved pairs. The receipt is required before anything else can happen.',
    steps: ['Wait for the buyer’s receipt.', 'When the receipt reached you first, press “Upload receipt” in the “Receipt” section and pick the photo or the PDF.', ...WAIT_STEPS],
    tip: 'A red “Short” figure at the top means the cards recorded so far are less than what the approved pairs need.' },
  s_receipt_unread: { tone: 'warn', title: 'The receipt is on file, but its lines are not saved.',
    why: 'The request has the picture of the receipt and no total yet, so nothing can be checked against it.',
    steps: ['Wait for the buyer or one of the desks to read the receipt in.', ...WAIT_STEPS] },
  s_shipment: { tone: 'ok', title: 'The receipt is in, and the request waits for the audit and the shipment.',
    why: 'Two halves run side by side: the money, which an auditor checks, and the goods, which the buyer packs and the warehouse counts. “Closing conditions” at the bottom lists what is still open.',
    steps: ['Read the line “Next” at the top. It names the first thing the request is waiting for.', 'Open “The money” and “The goods” under “Closing conditions” to see every open line.',
      'When “Already shipped — link to a purchase order” is shown and the buyer shipped these pairs on an order of their own, press it and pick that order.', 'When the “Packing” section is shown, it says how many pairs on the receipt are in a box.', ...WAIT_STEPS] },
  s_done: { tone: 'ok', title: 'This request is closed.',
    why: 'Every closing condition was met, and an auditor closed it.',
    steps: ['Read “Closing conditions” and “History” to see what was checked and by whom.', 'Press “Download CSV” to save its pairs as a file.'] },
  s_ended: { tone: 'ok', title: 'This request has ended.',
    why: 'The label at the top says how: cancelled or written off. A written-off request shows its reason under the progress line.',
    steps: ['Read “History” at the bottom to see who ended it and why.'] },
};

// ------------------------------------------------------------------ an approver
const APPROVER = {
  a_decide: { tone: 'warn', title: 'Pairs are waiting for your decision.',
    why: 'Each pair under “Waiting for a decision” is one the buyer found in the store. The buyer is waiting for the answer.',
    steps: ['Press a line to open the working behind its buy call, the market sales and what we already hold.', 'Type how many to buy in the “Qty” box of the pair. An empty box is approved as 1.', 'Tick the pairs and press “Approve selected” or “Turn down selected”. Turning down asks for the reason, and the buyer reads it.',
      'The button that starts with “Approve all” approves every waiting pair, and “Turn down all” turns them all down.', 'On a shoe marked “Premium” with a proposed tip, press “Approve tip”, “Other amount” or “Decline”.', 'When “Change” is shown on a decided pair, it changes that decision. It is offered until the gift cards go out.'],
    tip: 'When “Cancel” is shown at the top, it cancels the whole request and asks why. The request stays on the record as cancelled.' },
  a_funded_decide: { tone: 'warn', title: 'The cards are out, and pairs added since are waiting for your decision.',
    why: 'The pairs decided before the cards went out are frozen. Only the pairs under “Waiting for a decision” can be decided now.',
    steps: ['Type how many to buy in the “Qty” box, tick the pairs and press “Approve selected” or “Turn down selected”.', 'Press “Change qty” on an approved pair to change how many of it to buy. Its decision stays.', 'The figure “Gift cards needed” at the top follows what is approved. A red “Short” figure says how much the cards recorded so far do not cover.'] },
  a_funded: { tone: 'ok', title: 'The money is released, and the request waits for the receipt.',
    why: 'The decisions are frozen while the buyer is in the store. One thing can still change: how many of an approved pair to buy.',
    steps: ['Press “Change qty” on an approved pair to change how many of it to buy.', 'When the gift cards section shows a button that starts with “Ask for”, the cards are short. Press it to ask the gift card desk for that amount.', 'When the receipt reached you first, press “Upload receipt” in the “Receipt” section.', ...WAIT_STEPS] },
  a_raise_po: { tone: 'warn', title: 'The receipt is in, and no purchase order exists yet.',
    why: 'The shipment is received against a purchase order. The buyer can start it by packing, or you can raise it.',
    steps: ['Press “Raise the purchase order” and type how many boxes the buyer is sending.', 'The “Packing” section then appears on this request.', 'When the buyer already shipped these pairs on an order of their own, press “Already shipped — link to a purchase order” and pick that order.'] },
};

const DESK_RECEIPT = {
  d_receipt_unread: { tone: 'warn', title: 'The receipt is on file, but its lines are not saved.',
    why: 'The request has the picture of the receipt and no total yet, so nothing can be checked against it.',
    steps: ['Go to the “Receipt” section.', 'When rows are listed, read them against the receipt, correct anything read wrong and tick each row.', 'Check the three figures: goods, tax and total charged.', 'Then press “Save these lines”.', 'When no rows are listed, press “Upload receipt” and pick the receipt again, so the page reads it.'] },
};

// ------------------------------------------------------------------ the gift card desk
const ISSUER = {
  g_cards: { tone: 'warn', title: 'This request is waiting for its gift cards.',
    why: 'The buyer closed the request and every pair is decided. The gift cards section says how much the cards must cover: the shelf price of the approved pairs plus the sales tax.',
    steps: ['Read the heading of the gift cards section: it names the merchant whose cards the buyer needs.', 'Record each card with “Record card”.', 'The section says “short” until the recorded cards cover the amount, and then “covered”.', 'Press “Release to the buyer”. It is off while the cards are short.', 'The label of the request then becomes “Cards released — waiting on the receipt”.'],
    tip: 'Press “Withdraw” on a card recorded by mistake. The card stays on the record and no longer counts.' },
  g_short: { tone: 'warn', title: 'The cards released so far do not cover this request.',
    why: 'Pairs were approved, or a quantity was raised, after the cards went out. The gift cards section says how much more to record.',
    steps: ['Record the extra card in the gift cards section with “Record card”.', 'The “short” figure goes down by the balance of the card, and reads “covered” when nothing is missing.'] },
};

// ------------------------------------------------------------------ an auditor
const AUDITOR = {
  u_audit: { tone: 'warn', title: 'This request needs its financial audit.',
    why: 'The receipt is in. The audit records what each gift card was spent and what is left on it, against the receipt total.',
    steps: ['When “Take it” is shown in the line above the audit, press it, so nobody else works on it.', 'In “Financial audit”, type “Spent” and “Left on it” for each card.', 'Press “Record the audit”. A gap between the cards and the receipt is recorded as it is, and it keeps the request open.', 'The label of the request then becomes “Audited — waiting on the shipment”.'],
    tip: 'When a red message says you approved this request, you cannot audit it. Another auditor has to.' },
  u_company_card: { tone: 'ok', title: 'This request was paid with the company card, so it has no gift card audit.',
    why: 'What is checked instead is the card charge against the receipt. “Closing conditions” has the lines “Company card charge was authorised and recorded” and “Card charge matches the receipt”.',
    steps: ['Open “The money” under “Closing conditions” and read those two lines. A line that is not true says why.', 'The payment reference and the authorised amount are under “Open cases”, beside “Funded by”.',
      'Do not press “Record the audit” in “Financial audit”: the page refuses it for a request paid with the company card.', '“Close / reconciled” at the top stays off until every closing condition is true.',
      'When “Sign off the shipment” is shown, it stays off until every line under “The goods” is true.', ...WAIT_STEPS] },
  u_held: { tone: 'warn', title: 'Somebody else took this audit.',
    why: 'The line above the audit names the person. Until they release it, the audit, the sign-off and the closing buttons are off for everyone else.',
    steps: ['Pick another request to audit.', 'When “Release” is shown beside the name, it hands the audit back so somebody else can take it.'] },
  u_goods: { tone: 'warn', title: 'The boxes are in and match. Sign off the shipment.',
    why: 'Every line under “The goods” in “Closing conditions” is true, and nobody has signed off the shipment yet.',
    steps: ['Read “The shipment against the receipt”.', 'Press “Sign off the shipment”.'] },
  u_close: { tone: 'warn', title: 'Every closing condition is met. Close the request.',
    why: 'The money and the goods both agree, so nothing holds the request open.',
    steps: ['Press “Close / reconciled” at the top.', 'The request moves to “Finished” in the list, with the label “Closed / reconciled”.'] },
  u_waiting: { tone: 'ok', title: 'The money audit is recorded, and the request waits for the shipment.',
    why: '“Closing conditions” at the bottom lists what is still open. “Close / reconciled” stays off until every line there is true.',
    steps: ['Open “The money” and “The goods” under “Closing conditions” to see every open line.', 'When a card was read wrong, correct it in “Financial audit” and press “Record it again”.', 'When “Sign off the shipment” is shown, it stays off until every line under “The goods” is true.',
      'When something cannot be recovered, “Write off…” records the request as a loss and asks for the reason.', ...WAIT_STEPS] },
};

/** The help object of one reader: `{ isBuyer, approve, issue, audit }`. Cached per combination. */
const cache = new Map();
const readerId = (r = {}) => (r.isBuyer ? 'buyer' : `staff${r.approve ? 'A' : ''}${r.issue ? 'G' : ''}${r.audit ? 'U' : ''}`);
export function buyCartHelpFor(r = {}) {
  const id = readerId(r);
  if (!cache.has(id)) {
    cache.set(id, r.isBuyer ? BUY_CART_BUYER_HELP : {
      ...BUY_CART_STAFF_HELP,
      ...(r.approve ? APPROVER : {}), ...(r.issue ? ISSUER : {}), ...(r.audit ? AUDITOR : {}),
      ...(r.approve || r.issue || r.audit ? DESK_RECEIPT : {}),
    });
  }
  return cache.get(id);
}

/**
 * Which text fits the screen. Order: why nothing is shown (a failed read, a read in progress),
 * then what was not done, then the STAGE of the request for this reader, with the reader's own
 * job first (the same order as `nextStep`).
 *   s = { isBuyer, approve, issue, audit, loaded, loadError, error, status, pending, listClosed,
 *         hasPo, unpacked, receiptUnread, short (gift cards only), companyCard, heldByOther,
 *         allDone, goodsDone, goodsAudited }
 */
export function buyCartHelpKey(s = {}) {
  if (!s.loaded) return s.loadError ? 'load_error' : 'loading';
  if (s.error) return 'error';
  const st = s.status;
  const early = ['submitted', 'approved', 'denied'].includes(st);
  const late = ['receipted', 'audited'].includes(st);
  if (s.isBuyer) {
    if (st === 'closed') return 'b_done';
    if (st === 'cancelled' || st === 'written_off') return 'b_ended';
    if (early) return !s.listClosed ? 'b_adding' : st === 'denied' ? 'b_denied' : 'b_closed';
    if (st === 'funded') return 'b_funded';
    if (late) {
      if (s.receiptUnread) return 'b_receipt_unread';
      if (!s.hasPo) return 'b_pack_start';
      return s.unpacked > 0 ? 'b_packing' : 'b_shipping';
    }
    return 'b_start';
  }
  if (st === 'closed') return 's_done';
  if (st === 'cancelled' || st === 'written_off') return 's_ended';
  if (early) {
    if (s.pending > 0) return s.approve ? 'a_decide' : 's_deciding';
    if (!s.listClosed) return 's_list_open';
    if (st === 'denied') return 's_denied';
    if (s.companyCard) return 's_company_card';
    return s.issue ? 'g_cards' : 's_cards';
  }
  if (st === 'funded') {
    if (s.approve && s.pending > 0) return 'a_funded_decide';
    if (s.issue && s.short && s.listClosed && !(s.pending > 0)) return 'g_short';
    return s.approve ? 'a_funded' : 's_funded';
  }
  if (late) {
    if (s.receiptUnread) return s.approve || s.issue || s.audit ? 'd_receipt_unread' : 's_receipt_unread';
    if (s.audit) {
      if (s.heldByOther) return 'u_held';
      if (st === 'receipted' && !s.companyCard) return 'u_audit';
      if (s.allDone) return 'u_close';
      if (s.hasPo && s.goodsDone && !s.goodsAudited) return 'u_goods';
    }
    if (s.approve && st === 'receipted' && !s.hasPo) return 'a_raise_po';
    return s.audit ? (s.companyCard ? 'u_company_card' : 'u_waiting') : 's_shipment';
  }
  return 's_draft';
}

// ------------------------------------------------------------------ the tours
// Parts are worded for ONE reader (B = buyer, S = any staff, A / G / U = a desk). A part used
// by several keys is true in all of them: what may be absent is worded with "When …".
const SHARED_PARTS = {
  loadFailed: { sel: '[data-testid="bc1-load-failed"]', hl: 'Try again', title: 'This reads the request again.', points: ['The red message says why the request was not loaded.', 'Press “↻ Try again”.'] },
  loading: { sel: '[data-testid="bc1-loading"]', hl: 'Loading', title: 'The request is being read.', points: ['Wait until it appears.'] },
  error: { sel: '[data-testid="bc1-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['Read it before you go on.'] },
  progress: { sel: '.bc-progress', hl: 'The progress line', title: 'This says how far the request is.', points: ['The filled dots are the steps that are done.', 'The line under the dots says in words where the request is.'] },
  next: { sel: '.bc-next', hl: 'Next / Your turn', title: 'This line says whose turn it is.', points: ['“Your turn” means the next step is yours.', '“Next” means the request is waiting for somebody else, and the line says who.', 'When the line has a button, it jumps to the section where the step is done.'] },
  chips: { sel: '.bc-head-chips', hl: 'The labels of the request', title: 'These labels say where the request stands.', points: ['“Buyer still adding” means the buyer has not closed the request yet.', '“List closed” means the buyer closed it.', 'The label after it says where the request stands.', 'A label that starts with “Shipped on” names the order the request was linked to.'] },
  money: { sel: '.bc-money', hl: 'The money of the request', title: 'These are the money figures of the request.', points: ['“Approved” is the shelf price of the approved pairs.', 'When “Gift cards needed” is shown, it adds the sales tax.', 'When “Cards” is shown, it is the gift card money recorded so far. A red “Short” figure is what is still missing.', '“Receipt” is the total of the receipt once its lines are saved.'] },
  checks: { sel: '.bc-checks', hl: 'Closing conditions', title: 'This lists what must be true before the request is closed.', points: ['“The money” can be answered once the receipt is in.', '“The goods” can be answered once the boxes have landed.', 'Press a group to open it. A tick means that line is true.'] },
  history: { sel: '.bc-thread', hl: 'History', title: 'This is everything that happened on the request.', points: ['Each line says what was done, by whom and when, in EST.', 'Type in the box and press “Post” to leave a note.'] },
  nudge: { sel: '.bc-nudge', hl: 'Nudge…', title: 'This reminds the people the request is waiting for.', points: ['Press “Nudge…” and pick who to remind.', 'A line beside the button then says who was nudged, or that nobody could be.'] },
  csv: { sel: '[data-guide="bc1-csv"]', hl: 'Download CSV', title: 'This saves the pairs of the request as a file.', points: ['The file has one row for each shoe and size.', 'The button is off while the request has no pair.'] },
};

const B = {
  ...SHARED_PARTS,
  add: { sel: '.bc-add', hl: 'Add a pair', title: 'This adds a pair you found in the store.', points: ['Type the SKU and press “Look up”, or press “Scan” or “Paste”.', 'Pick the size, type the shelf price and take a photo of the shoe.', 'The line beside the button says what is still missing.', 'Press “Ask the desk about this”. With several sizes picked, the button starts with “Ask about”.'] },
  lines: { sel: '.bc-lines', hl: 'The pairs of the request', title: 'These are the pairs you asked about.', points: ['Approved pairs are at the top, with the quantity to buy in the “Qty” column.', '“Waiting for a decision” holds the pairs nobody has answered yet.', '“Declined or not buying” is closed at first. Press that line to open it and read the reasons.', 'The buttons at the end of a line are the ones you may use on that pair now.'] },
  close: { sel: '.bc-head-actions', hl: 'The buttons of the request', title: 'These act on the whole request.', points: ['When “Close the request” is shown, it says you found everything. It is off until the request has a pair.', 'When “Re-open to add more” is shown, it opens a closed request again.', '“Download CSV” saves the pairs as a file.', '“Delete…” removes the request and asks why. It is off once gift cards were issued or an order exists.'] },
  listNote: { sel: '.bc-list-note', hl: 'You closed this request', title: 'This line says what the request is waiting for.', points: ['It names the day you closed it.', 'Press “Re-open to add more” at the top when you found one more pair.'] },
  cards: { sel: '.bc-cards', hl: 'The gift cards', title: 'These are the gift cards of this request.', points: ['The first line says how much is on the cards and how much the approved pairs need.', 'Each line under it is one card with its balance.', 'When “Show code” is shown on a card, press it at the till. Each reading is recorded against your name.', 'When the button that starts with “Download all” is shown, it saves the cards as one PDF.'] },
  receipt: { sel: '.bc-receipt', hl: 'Receipt', title: 'The receipt goes here.', points: ['Press “Upload receipt” and pick the photo or the PDF.', 'When the page lists the rows it read, check them against the paper, tick each row and press “Save these lines”.', 'The line at the top of the section says how many files are on file.'] },
  packStart: { sel: '.bc-head-actions', hl: 'The buttons of the request', title: 'The packing starts here.', points: ['When “Start packing this shipment” is shown, press it and type how many boxes you are sending.', '“Already shipped — link to a purchase order” is for pairs you already shipped on an order of your own.'] },
  pack: { sel: '.bc-pack', hl: 'Packing', title: 'This says which pair is in which box.', points: ['The bar and the line under it count the pairs on the receipt that are in a box.', 'When box buttons are shown, press the box you are filling, then “+1” on each pair you put in it.', 'The list at the bottom shows what each box holds.', 'When every pair is in a box and the order is still open, the section says what comes next: the labels, then the box papers from the order.'] },
};

const S = {
  ...SHARED_PARTS,
  lines: { sel: '.bc-lines', hl: 'The pairs of the request', title: 'These are the pairs the buyer asked about.', points: ['Approved pairs are at the top, with the quantity to buy in the “Qty” column.', '“Waiting for a decision” holds the pairs no approver has answered yet.', '“Declined or not buying” is closed at first. Press that line to open it.', 'Press a pair to open the working behind its buy call.'] },
  costs: { sel: '.bc-costs', hl: 'What a pair costs us', title: 'This is how a shelf price becomes the cost of a pair.', points: ['The “Cost / unit” column of the pairs is worked out from these figures.'] },
  cards: { sel: '.bc-cards', hl: 'The gift cards', title: 'These are the gift cards of this request.', points: ['The first line says how much is on the cards and how much the approved pairs need.', 'It says “short” while the cards do not cover that amount, and “covered” when they do.', 'Each line under it is one card with its balance.'] },
  receipt: { sel: '.bc-receipt', hl: 'Receipt', title: 'The receipt of the purchase is here.', points: ['The line at the top says how many files are on file.', 'While the request is not finished, “Upload receipt” adds a photo or a PDF of the receipt.', 'The saved lines of the receipt are listed under the files.'] },
  pack: { sel: '.bc-pack', hl: 'Packing', title: 'This says which pair is in which box.', points: ['The bar and the line under it count the pairs on the receipt that are in a box.', 'The list at the bottom shows what each box holds.'] },
  take: { sel: '.bc-audit-take', hl: 'Whose audit this is', title: 'This line says who took the audit.', points: ['An auditor takes a request before working on it, so two people never audit the same one.'] },
  tasks: { sel: '.bc-tasks', hl: 'Open cases', title: 'This says who holds the shoes and what is still open.', points: ['“Held by” and “Ship by” say where the bought pairs are and when they should ship.', 'An open case is a follow-up or a return that is not finished.'] },
  link: { sel: '.bc-head-actions', hl: 'The buttons of the request', title: 'These act on the whole request.', points: ['“Already shipped — link to a purchase order” is shown from the moment the money is released, while no order is tied to the request.', '“Download CSV” saves the pairs as a file.', '“Delete…” removes the request and asks why. It is off when an order exists, or when gift cards were issued and your account does not approve requests.'] },
};

const A = {
  decide: { sel: '.bc-decide', hl: 'The decision buttons', title: 'These answer the waiting pairs.', points: ['“Approve selected” and “Turn down selected” act on the ticked pairs.', 'The button that starts with “Approve all” approves every waiting pair, and “Turn down all” turns them all down.', 'Turning down asks for the reason.'] },
  linesA: { sel: '.bc-lines', hl: 'The pairs of the request', title: 'These are the pairs the buyer asked about.', points: ['Approved pairs are at the top. “Waiting for a decision” holds the ones to answer.', 'Type how many to buy in the “Qty” box of a waiting pair. An empty box is approved as 1.', 'A red line under the box says the number is more than the buyer counted in the store.', 'Press a pair to open the working behind its buy call.', 'When “Change” or “Change qty” is shown on a decided pair, it changes the decision or the quantity.'] },
  actionsA: { sel: '.bc-head-actions', hl: 'The buttons of the request', title: 'These act on the whole request.', points: ['When “Raise the purchase order” is shown, it opens the order the shipment is received against.', 'When “Cancel” is shown, it cancels the request and asks why.', '“Already shipped — link to a purchase order” ties the request to an order the buyer made.', '“Delete…” removes the request and asks why. It is off when an order exists.'] },
  cardsA: { sel: '.bc-cards', hl: 'The gift cards', title: 'These are the gift cards of this request.', points: ['The first line says how much is on the cards and how much the approved pairs need.', 'When a button that starts with “Ask for” is shown, the cards are short: press it to ask the gift card desk for that amount.'] },
};

const G = {
  cardsG: { sel: '.bc-cards', hl: 'The gift cards', title: 'The cards are recorded and released here.', points: ['The heading names the merchant whose cards the buyer needs.', 'The first line says how much is on the cards and how much they must cover.', 'A yellow line says why no card can be recorded yet, for example that the buyer is still adding.', 'When “Record card” is shown, it records one card on the request.', 'When “Release to the buyer” is shown, it is off while the cards are short.'] },
};

const U = {
  takeU: { sel: '.bc-audit-take', hl: 'Whose audit this is', title: 'This line says who took the audit.', points: ['Press “Take it” before you start, so nobody else works on it.', 'When it is under your name, press “Release” when you stop.', 'When somebody else took it, their name is shown and the audit is theirs.'] },
  audit: { sel: '#bc-sec-audit', hl: 'Financial audit', title: 'The money audit is recorded here.', points: ['Type “Spent” and “Left on it” for each card.', 'The line at the bottom says whether the cards account for the receipt, or how big the gap is.', 'Press “Record the audit”. After the first time the button reads “Record it again”.', 'The button is off while the lines of the receipt are not saved.'] },
  goods: { sel: '#bc-sec-goods', hl: 'The shipment against the receipt', title: 'The shipment is signed off here.', points: ['“Sign off the shipment” is off until every line under “The goods” in “Closing conditions” is true.'] },
  actionsU: { sel: '.bc-head-actions', hl: 'The buttons of the request', title: 'These act on the whole request.', points: ['“Close / reconciled” is off until every closing condition is met.', 'When “Write off…” is shown, it records the request as a loss and asks for the reason.', 'Both are off while somebody else holds the audit.'] },
};

const PARTS = { buyer: B, staff: { ...S, ...A, ...G, ...U } };

const TOURS = {
  load_error: ['loadFailed'],
  loading: ['loading'],
  error: ['error', 'next'],
  // the buyer
  b_start: ['add', 'next', 'progress', 'close'],
  b_adding: ['add', 'lines', 'next', 'close', 'money', 'progress'],
  b_closed: ['listNote', 'next', 'close', 'lines', 'nudge', 'progress'],
  b_denied: ['lines', 'next', 'close'],
  b_funded: ['cards', 'receipt', 'lines', 'money', 'next', 'add'],
  b_receipt_unread: ['receipt', 'next'],
  b_pack_start: ['packStart', 'next', 'receipt', 'progress'],
  b_packing: ['pack', 'next', 'receipt'],
  b_shipping: ['next', 'pack', 'checks', 'progress', 'history'],
  b_done: ['progress', 'checks', 'history', 'csv'],
  b_ended: ['progress', 'history'],
  // staff
  s_draft: ['next', 'progress', 'nudge', 'history'],
  s_deciding: ['lines', 'next', 'costs', 'nudge', 'history'],
  s_list_open: ['chips', 'next', 'lines', 'nudge'],
  s_denied: ['lines', 'next', 'history'],
  s_cards: ['money', 'next', 'cards', 'lines', 'nudge'],
  s_company_card: ['tasks', 'next', 'money', 'lines'],
  s_funded: ['next', 'money', 'cards', 'receipt', 'lines', 'nudge'],
  s_receipt_unread: ['receipt', 'next', 'nudge'],
  s_shipment: ['next', 'checks', 'receipt', 'pack', 'take', 'tasks', 'link', 'history'],
  s_done: ['progress', 'checks', 'history', 'csv'],
  s_ended: ['progress', 'history'],
  // an approver
  a_decide: ['linesA', 'decide', 'costs', 'next', 'actionsA'],
  a_funded_decide: ['linesA', 'decide', 'money', 'cardsA'],
  a_funded: ['linesA', 'cardsA', 'money', 'receipt', 'next'],
  a_raise_po: ['actionsA', 'next', 'receipt', 'checks'],
  d_receipt_unread: ['receipt', 'next'],
  // the gift card desk
  g_cards: ['cardsG', 'money', 'lines', 'next'],
  g_short: ['cardsG', 'money', 'lines'],
  // an auditor
  u_audit: ['takeU', 'audit', 'receipt', 'cards', 'checks', 'actionsU'],
  u_company_card: ['checks', 'tasks', 'receipt', 'actionsU', 'next'],
  u_held: ['takeU', 'checks', 'next'],
  u_goods: ['goods', 'checks', 'pack', 'actionsU'],
  u_close: ['actionsU', 'checks', 'next'],
  u_waiting: ['next', 'checks', 'audit', 'goods', 'pack', 'tasks', 'actionsU'],
};

/** The tour of one reader. A key that is not in the reader's help object gets no tour of another reader. */
export function buyCartTourFor(r = {}) {
  const help = buyCartHelpFor(r);
  const parts = r.isBuyer ? PARTS.buyer : PARTS.staff;
  const fallback = r.isBuyer ? 'b_shipping' : 's_shipment';
  return (key) => TOURS[help[key] ? key : fallback].map((p) => parts[p]);
}

/** The key used when the screen reports one the reader does not have (it never should). */
export const buyCartFallback = (r = {}) => (r.isBuyer ? 'b_shipping' : 's_shipment');
