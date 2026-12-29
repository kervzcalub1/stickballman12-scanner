// The "?" guide on the Receiving page (site-wide guide, docs/context/page-guide.md). One
// component serves three jobs - Receiving a shipment, In-Store Buying and Rescale Stock - so
// the keys cover all three. Shown by src/components/PageGuide.jsx:
//   `receivingHelpKey(state)` turns what the screen shows into ONE key,
//   `RECEIVING_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `receivingTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/receiving.md.
//
// The "?" button sits UNDER the page's dialogs, so a dialog (Add manually, Confirm, Saved…) has
// no key of its own: the dialog says what to do. Short green / amber flashes vanish in under two
// seconds, so they are never a key either - only what stays on the screen is.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.
//
// ONE HELP OBJECT PER READER (2026-12-29): "Every situation" lists every key of the object the
// guide is given. The three jobs are three kinds of reader, each with its own buttons, so the
// page passes `receivingHelpFor(mode)` and `receivingTourFor(mode)` (mode = 'receiving' |
// 'instore' | 'rescale'). `RECEIVING_HELP` below is the one source of the texts.
import { pickHelp, withoutPoints, tourFor } from './readers.js';

// Sentences only some of the three jobs get (kept here so each is written once).
const PROBLEM_WITH_ONE_PAIR = 'If a pair has a problem, type or scan its 1ID under “Problem with one pair?” and describe it.';
const AFTER_THE_BUTTON = 'Then press “Yes, commit”. The pairs are saved, and each pair keeps the 1ID that is on it.';
const TICK_THE_PAIRS = 'If it is about certain pairs, tick them. Only ticked pairs are held off listing.';

export const RECEIVING_HELP = {
  recent: { tone: 'ok', title: 'These are the batches that were received before.',
    why: 'The Recent list is for looking. Nothing here changes a batch.',
    steps: ['Press a batch to see its pairs.', 'Press “Print labels” inside a batch to print its labels again.', 'Press the first tab at the top to go back to what you were receiving. Your scans are kept.'] },

  // ---- Step 1 ----
  batch_finished: { tone: 'stop', title: 'This batch is already finished.',
    why: 'A box cannot be received into a finished batch. The box you have still belongs to this batch.',
    steps: ['Press the “Reopen” button in the red message. The batch opens again.', 'Then scan the box into it.', 'Do not receive the box as a separate new batch. It would be counted twice against the order.'] },
  box_number_taken: { tone: 'stop', title: 'This box number was already received.',
    why: 'Every carton of a batch has its own number. The number that is typed belongs to a box that is already saved.',
    steps: ['Look at the number that is printed on the carton.', 'Type that number in “Box number”.', 'If the saved box is the wrong one, correct that box from the Batches page.'] },
  dup_waiting_box: { tone: 'warn', title: 'This tracking number is a box of a purchase order.',
    why: 'The tracking number belongs to a box that a supplier shipped on a purchase order. That box is not received yet.',
    steps: ['Press “Receive against PO”. The order opens with its list of shoes.', 'Then receive this carton as that box. The pairs are checked against what the supplier declared.'] },
  po_suggested: { tone: 'warn', title: 'This tracking number matches a purchase order.',
    why: 'The tracking number that you typed is on a purchase order from a supplier.',
    steps: ['Press “Receive against …” to receive the carton against that order. The pairs are then checked against the order.', 'Press “No, plain receive” only if this carton is not part of that order.'] },
  box_slot_warning: { tone: 'warn', title: 'A tracking number does not fit its box.',
    why: 'A box in the list has an amber message under its tracking number. The number belongs to another box, to another order, or was already received.',
    steps: ['Read the amber message under that box.', 'Check the tracking number on the carton label and correct it.', 'If the carton is really another box of this order, open that box and scan it there.'] },
  dup_tracking: { tone: 'warn', title: 'This tracking number was already received.',
    why: 'A batch with this tracking number is saved already. The same carton may have been received twice.',
    steps: ['Check that this carton was not received before.', 'If it is a different carton with the same number, you can go on.', 'If you are not sure, ask Alex or Karon before you scan.'] },
  multibox_all_received: { tone: 'warn', title: 'Every box is received. Finish the batch.',
    why: 'All the boxes in the list are saved. The batch stays open until somebody finishes it.',
    steps: ['Check that no more cartons belong to this shipment.', 'Press “Finish batch”. After that the batch takes no more boxes.'] },
  multibox_some: { tone: 'ok', title: 'Some boxes are received. Scan the next box.',
    why: 'This shipment has several cartons. Each carton is scanned and saved on its own.',
    steps: ['Find the next carton. Type or scan its tracking number in its row.', 'Press “Add items” on that row and scan the pairs of that carton.', 'When every carton is saved, press “Finish batch”.'] },
  po_linked: { tone: 'ok', title: 'You are receiving against a purchase order.',
    why: 'The order tells the page what the supplier shipped. Each carton of the order is one box in the list.',
    steps: ['Pick where you are inbounding from.', 'Find the carton in your hands in the box list. Its tracking number is on the carton label.', 'Press “Add items” on that box. The page shows the shoes that the supplier declared for it.',
      'Press “Unlink” only if this shipment is not that order.'] },
  multibox_new: { tone: 'ok', title: 'This shipment has several boxes.',
    why: 'You typed more than one box in “Boxes expected”. Each carton gets its own row, and its pairs are saved carton by carton.',
    steps: ['Fill in the shipment details at the top.', 'Type or scan the tracking number of a carton in its row.', 'Press “Add items” on that row and scan the pairs of that carton.'] },
  box_continue: { tone: 'ok', title: 'You are adding pairs to a box that exists already.',
    why: 'You opened this box from the Batches page. The pairs you scan now are added to the pairs that are already in it.',
    steps: ['Check the box number in the blue message.', 'Press “Next →” and scan the pairs.'] },
  box_add: { tone: 'ok', title: 'You are adding a new box to a batch.',
    why: 'The batch exists already. This carton becomes one more box of it.',
    steps: ['Type the box number that is printed on the carton.', 'Type or scan the tracking number of the carton.', 'Pick where you are inbounding from. Then press “Next →”.'] },
  rescale_details: { tone: 'ok', title: 'Say why these pairs come back into stock.',
    why: 'Rescale Stock is for pairs that we already had: a return, a re-listing, a recount or a transfer.',
    steps: ['Pick the reason.', 'Press “Next →”. Then scan the box barcode and the 1ID sticker of each pair.'] },
  instore_trip: { tone: 'ok', title: 'Start an in-store buying trip.',
    why: 'In-Store Buying records pairs that were bought in a store. These pairs are not listed by the PH team.',
    steps: ['Type the buyer and the store if you know it.', 'Press “Next →” and scan the pairs.'] },
  shipment_start: { tone: 'ok', title: 'Start with the shipment details.',
    why: 'Every pair you scan is saved under this shipment: who sent it, where it was received and which carton it came in.',
    steps: ['Pick where you are inbounding from.', 'Pick the supplier and check the buyer.', 'Type or scan the tracking number. Tick “No tracking number” only when the carton really has none.',
      'Answer whether the package came with a manifest or packing list.', 'If the supplier shipped on a purchase order, press “Receive against a purchase order”.', 'Press “Next →” to scan the pairs.'],
    tip: 'Tick “Pre-sell shipment” only when these pairs were sold before they arrived.' },

  // ---- Step 2, Rescale ----
  rescale_box_held: { tone: 'warn', title: 'The box is scanned. Now scan the 1ID sticker of that pair.',
    why: 'The page is holding the box barcode and waits for the sticker of the same pair. Nothing is added until the sticker is scanned.',
    steps: ['Scan the 1ID sticker that is on this pair.', 'If the pair has no sticker, press “This pair has no 1ID”. The pair is then recorded as new stock.', 'If you scanned the wrong box, press “Skip this box”. Nothing is added.'] },
  rescale_unknown_vin: { tone: 'warn', title: 'We do not know this 1ID. Scan the barcode on its box.',
    why: 'The sticker is not in our records, so the page cannot tell which shoe it is. The box barcode tells it.',
    steps: ['Scan the barcode on the box of this pair. The pair is then recorded with this 1ID.', 'If you scanned the sticker by mistake, press “Skip this 1ID”. Nothing is added.'] },
  rescale_mismatch: { tone: 'stop', title: 'A pair does not match its box.',
    why: 'Our record says the sticker belongs to one shoe or size, and the box barcode says another. The row is marked in red.',
    steps: ['Open the box and look at the pair and the box label.', 'If you scanned the wrong box or sticker, press “Scan again” on the red row and scan both again.',
      'If the box label is right, press “Box is right, fix the record”. Our record is corrected when you finish. The sticker stays on the pair.', 'You cannot finish while a row is red.'] },
  rescale_refused: { tone: 'stop', title: 'The last scan was not added.',
    why: 'The red message on the scan bar says why the scan was refused.',
    steps: ['Read the red message.', 'Do what it says, then scan again.', 'If the message says the sticker is an empty shoe box, that sticker does not go through Rescale.'] },
  rescale_row_problem: { tone: 'stop', title: 'A scanned pair has no status.',
    why: 'Every rescanned pair needs a status before you can finish. The row is marked in red.',
    steps: ['Pick the status on the red row.', 'Or use “Set every pair to…” above the list to give every pair the same status.', 'A row that shows an error was not found. Remove it with “×” and scan the pair again.'] },
  rescale_list: { tone: 'ok', title: 'These pairs are scanned. Nothing is saved until you finish.',
    why: 'The list is kept on this device while you scan. The pairs change in our records only when you press “Finish rescale”.',
    steps: ['For each pair, scan the barcode on the box and then its 1ID sticker.', 'Check the status on each row.', 'Press “Finish rescale” when every pair is scanned.'] },
  rescale_start: { tone: 'ok', title: 'Scan the box barcode, then the 1ID sticker.',
    why: 'The box barcode says which shoe and size it is. The sticker says which pair it is. The page checks that they match.',
    steps: ['Scan the barcode on the box.', 'Scan the 1ID sticker on that pair.', 'A pair with no sticker is added as new stock: scan the box and press “This pair has no 1ID”.'] },

  // ---- Step 2, a shipment or an in-store trip ----
  missed_stickers: { tone: 'stop', title: 'Some 1ID stickers were NOT put on a pair.',
    why: 'The red list shows stickers that you scanned and that the page refused. Those pairs have no 1ID in the system yet.',
    steps: ['Read each line in the red list. It says why the sticker was refused.', 'If the line says the sticker is already used or was voided, take it off the pair. Put on a new sticker from the roll and scan it.',
      'If the line says the sticker had no pair to go on, the sticker is still good. Scan the shoe first and then scan that sticker again.',
      'If the line says the shoe already has its 1ID, scan the next shoe first and then that sticker.', 'Press “OK, seen” when you have dealt with every line. The list then clears.'] },
  sticker_mode_off: { tone: 'warn', title: 'You scanned a 1ID sticker, but sticker mode is off on this device.',
    why: 'This device is set to print labels, so it does not take stickers from the roll.',
    steps: ['Press “Turn on Raw 1ID stickers”. Every pair in the list then takes a sticker.', 'Scan the sticker again.'] },
  line_code_check: { tone: 'stop', title: 'Check the style code that is printed on the box.',
    why: 'The barcode gave a style code that may not be the code on this box. The line is marked and cannot be saved until you answer.',
    steps: ['Read the style code on the box label.', 'If it is the same as on the line, press the “✓ Box says …” button.', 'If it is different, press “Box says a different code”, type the code from the box and press “Use this code”.'] },
  line_pick_style: { tone: 'stop', title: 'This barcode fits more than one style code. Pick the right one.',
    why: 'The same barcode is used for more than one style code. The page cannot choose for you.',
    steps: ['Read the style code on the box label.', 'Press the button on the line that shows that same code.'] },
  line_not_found: { tone: 'stop', title: 'A scanned shoe was not found. Fill in the line.',
    why: 'The catalogue does not know this barcode, so the line has no shoe name. It cannot be saved like this.',
    steps: ['Type the shoe name and the SKU from the box label on the red line.', 'Type the size.', 'If you scanned the wrong thing, press “×” on the line to remove it.'] },
  line_needs_size: { tone: 'stop', title: 'A line has no size. Type the size.',
    why: 'The catalogue found the shoe but not the size. A pair cannot be saved without its size.',
    steps: ['Find the row with the “size?” box.', 'Type the size that is printed on the box label.'] },
  sticker_waiting: { tone: 'warn', title: 'Scan the 1ID sticker for the pair you just scanned.',
    why: 'The highlighted row has a pair with no 1ID yet. On this device every pair takes a sticker from the roll.',
    steps: ['Put a blank sticker from the roll on the box.', 'Scan that sticker. It is saved on the highlighted pair.', 'If you scanned the wrong shoe, press “↶ Undo last scan”.'] },
  presell_optional_sticker: { tone: 'ok', title: 'This pair is pre-sell. It needs no 1ID sticker.',
    why: 'A pre-sell pair was sold before it arrived. It leaves again on its order, so no sticker goes on it and it is not listed.',
    steps: ['If the pair was pre-sold, scan the next shoe. Do not put a sticker on this one.', 'If this pair was NOT pre-sold, scan a 1ID sticker now. The pair then leaves pre-sell, keeps the sticker, and goes to the PH team for listing.'] },
  box_order_counting: { tone: 'ok', title: 'Count the empty shoe boxes against the label.',
    why: 'This order is for empty shoe boxes, not for pairs. The sheet shows how many of each the supplier declared.',
    steps: ['Count each kind and set the number with “−” and “+”.', 'If everything is there, press “Everything arrived as declared”.', 'Press “Review →” when the counts are right.'] },
  po_sheet_empty: { tone: 'ok', title: 'Scan each pair as you take it out of the box.',
    why: 'The sheet lists what the supplier declared for this box. Nothing is ticked yet.',
    steps: ['Scan the barcode of a shoe. Its size is ticked on the sheet.', 'If the scan bar asks for a 1ID, scan the sticker of that pair next.', 'A shoe that is not on the sheet is added as an extra, with “+ Add unexpected” or by scanning it.',
      'A size that is on the sheet but not in the box stays unticked. It is counted as short.'] },
  po_sheet_counting: { tone: 'ok', title: 'Keep scanning. Some declared pairs are not ticked yet.',
    why: 'The sheet shows how many pairs are checked out of how many the supplier declared.',
    steps: ['Scan the next pair.', 'If a declared size is not in this box, leave it unticked or press its “×”. It still counts as short.', 'When the box is empty, press “Review →”.'] },
  po_sheet_done: { tone: 'ok', title: 'Every declared pair is checked.',
    why: 'The count on the sheet is the same as what the supplier declared, or more.',
    steps: ['Check that the box is empty.', 'Press “Review →”.'] },
  po_no_list: { tone: 'warn', title: 'This box has no list of shoes to check against.',
    why: 'The supplier declared nothing for this label, or the order was declared as one whole list, or the carton matches no label.',
    steps: ['Read the amber message at the top of the list.', 'Scan every pair that is in the box. Each scan adds a line.', 'Press “Review →” when the box is empty.'] },
  box_has_pairs: { tone: 'warn', title: 'This box already has saved pairs.',
    why: 'The pairs under “Already in Box” were saved earlier. What you scan now is added to them.',
    steps: ['Scan only the pairs that are not saved yet.', 'The “SKU…” and “Remove…” buttons under “Already in Box” change saved pairs at once. Use them only to correct a mistake.'] },
  items_presell: { tone: 'ok', title: 'This is a pre-sell shipment. Every shoe starts as pre-sell.',
    why: 'Pre-sell pairs were sold before they arrived. They get no 1ID sticker and no label, and they are not listed.',
    steps: ['Scan each shoe.', 'Untick “Pre-sell” on a shoe that was NOT sold before it arrived. Its pairs then need a 1ID sticker and go to the PH team for listing.', 'Press “Review →” when the box is empty.'] },
  items_no_box_mode: { tone: 'warn', title: '“Scanning as” is not set to “With box”.',
    why: 'Every shoe you scan now is saved as “No box” or as “Box swap”. That setting stays on until you change it.',
    steps: ['“No box” saves the pair as Bought Without Box. It goes to the No Box list.', '“Box swap” means the pair waits for its box. It gets no 1ID sticker and no label until its box is ready, and it is not listed.', 'Press “With box” when the next pairs have their own box.'] },
  items_empty: { tone: 'ok', title: 'Scan the first shoe.',
    why: 'The list is empty. Every scan adds a pair to it. Nothing is saved until you submit.',
    steps: ['Scan the barcode on the shoe box. The shoe and its size appear in the list.', 'If the scan bar then asks for a 1ID, put a sticker from the roll on the box and scan it.', 'If a barcode will not scan, press “+ Add manually” and type the shoe.'] },
  items_ready: { tone: 'ok', title: 'These pairs are scanned. Nothing is saved until you submit.',
    why: 'Each line is one shoe with its sizes. The list is only on this screen until you finish all the steps.',
    steps: ['Keep scanning until the box is empty.', 'Use “−” and “+” on a size to correct the count. Press “↶ Undo last scan” to take back the last scan.',
      'Type the cost of a pair in “Cost ea” if you know it.', 'Press “Review →” when every pair is in the list.'] },

  // ---- Step 3 ----
  review_blocked: { tone: 'stop', title: 'A line is not finished. Fix it before you go on.',
    why: 'A highlighted line is missing a name, a size, a style-code answer or a 1ID sticker.',
    steps: ['Find the highlighted line.', 'Fill in what is missing. If it needs a 1ID, press “← Back” and scan the sticker onto that pair.', 'Then press “Next →”.'] },
  review_box_off_label: { tone: 'warn', title: 'This box does not match what was declared.',
    why: 'The summary at the top shows pairs that are missing, short, extra or not on the order.',
    steps: ['Read the summary at the top.', 'If you forgot to scan a pair, press “← Back” and scan it.', 'If the box really is different, press “Next →”. The next step asks for photos, so the PH team can claim it from the supplier.'] },
  review_presell: { tone: 'warn', title: 'Check which shoes are pre-sell.',
    why: 'The yellow line says how many shoes are marked pre-sell. A pre-sell pair is not listed, so a wrong tick hides a pair from the PH team.',
    steps: ['Untick “Pre-sell” on every shoe that was NOT sold before it arrived.', 'Check the names, the sizes and the counts.', 'Press “Next →”.'] },
  review: { tone: 'ok', title: 'Check every shoe before you save.',
    why: 'This is the last look at the names, the sizes and the counts. After the box is saved, a mistake must be corrected on Inventory.',
    steps: ['Check each shoe, each size and each count against the box.', 'Open a size and press “＋ Issue” on a pair that has a problem, for example a crease or a damaged box.', 'Press “Next →”.'] },

  // ---- Step 4 ----
  issues_gone_pair: { tone: 'stop', title: 'An issue names a pair that is no longer in this box.',
    why: 'The pair was removed from the list after the issue was written.',
    steps: ['Find that issue. Press “Take it off”.', 'Then tick the right pair, or remove the issue with “×”.'] },
  issues_claim_photos: { tone: 'stop', title: 'Take the photos for the claim first.',
    why: 'Something is off with this parcel, so the page asks for claim photos. The PH team uses them to contact the supplier. The box cannot be saved until they are taken.',
    steps: ['Take a photo of the shipping label with the tracking number.', 'Take one photo of every shoe box that arrived.', 'Take a photo of the packing slip. If there was none, tick “There was no packing slip in the parcel”.'] },
  issues_pick_pair: { tone: 'stop', title: 'Tick which pair has the problem.',
    why: 'This kind of issue is about a pair. Only the pairs you tick are held off listing, so the page needs to know which ones.',
    steps: ['Open the issue and tick the pair or pairs that have the problem.', 'Tick “Not sellable” only if the pair must not be listed at all.'] },
  issues_box_swap: { tone: 'warn', title: 'Say what is wrong with the box of the box-swap pairs.',
    why: 'A box-swap pair waits for a proper box. The page records what is wrong with the box it came in.',
    steps: ['Pick “No lid”, “Box damaged” or “Box missing”.', 'Type a short note. The note is required.'] },
  issues_ready: { tone: 'ok', title: 'Report any problem, then save.',
    why: 'This is the last step. Problems you record here go to the PH team as cases. A pair that you tick on a problem is held off listing until its case is solved.',
    steps: [PROBLEM_WITH_ONE_PAIR, 'If the whole shipment has a problem, press “+ Add issue”.',
      'If nothing is wrong, leave the issues empty.', `Press the button at the bottom. It reads “Submit box” or “Finish batch”. ${AFTER_THE_BUTTON}`] },
};

// ---- one object per reader ------------------------------------------------------------------
const ALL_KEYS = Object.keys(RECEIVING_HELP);
// Rescale Stock has two steps (Details, Items) and its own scan order: box, then sticker.
const RESCALE_KEYS = ['recent', ...ALL_KEYS.filter((k) => k.startsWith('rescale_'))];
// In-Store Buying has the four steps, but no purchase order, no boxes of a batch, no pre-sell,
// no claim photos and no "which pair" on an issue (an in-store problem opens no case).
const INSTORE_KEYS = ['recent', 'instore_trip', 'missed_stickers', 'sticker_mode_off', 'line_code_check', 'line_pick_style', 'line_not_found', 'line_needs_size',
  'sticker_waiting', 'items_no_box_mode', 'items_empty', 'items_ready', 'review_blocked', 'review', 'issues_box_swap', 'issues_ready'];
// Receiving a shipment: everything that is not one of the two other jobs' own.
const SHIPMENT_KEYS = ALL_KEYS.filter((k) => !k.startsWith('rescale_') && k !== 'instore_trip');
const INSTORE_SWAP = {
  issues_ready: { tone: 'ok', title: RECEIVING_HELP.issues_ready.title,
    why: 'This is the last step. A problem you record here is saved with this trip.',
    steps: ['If something is wrong with what you bought, press “+ Add issue” and describe it.', RECEIVING_HELP.issues_ready.steps[2], `Press “Save trip” at the bottom. ${AFTER_THE_BUTTON}`] },
};
const HELP = {
  receiving: pickHelp(RECEIVING_HELP, SHIPMENT_KEYS),
  instore: pickHelp(RECEIVING_HELP, INSTORE_KEYS, INSTORE_SWAP),
  rescale: pickHelp(RECEIVING_HELP, RESCALE_KEYS),
};
const FALLBACK = { receiving: 'shipment_start', instore: 'instore_trip', rescale: 'rescale_details' };
const modeOf = (mode) => (HELP[mode] ? mode : 'receiving');

/** The texts ONE reader can open: the job the page was opened for ('receiving' | 'instore' | 'rescale'). */
export const receivingHelpFor = (mode) => HELP[modeOf(mode)];
/** The text used when the key is not one of this reader's (it never should be): that job's first step. */
export const receivingFallback = (mode) => FALLBACK[modeOf(mode)];

/**
 * What the screen shows -> one key of RECEIVING_HELP. First match wins.
 * state (all plain values, worked out by the page):
 *   tab 'intake'|'recent', step 1-4, rescale, instore, boxMode, boxTarget, multiBox,
 *   step 1: finished, numberTaken, dupWaiting, poSuggest, slotWarning, dupTracking, activeBatch,
 *           received, slots, po
 *   step 2: heldBox, wornVin, mismatch, refused, rowProblem, rescanned, items, missed, rawOffer,
 *           codeCheck, pickStyle, notFound, needsSize, awaiting, optional, sheet, boxesOrder,
 *           counted, expected, poNoList, boxHasPairs, preSell, withBox
 *   step 3: unresolved, offLabel, preSell      step 4: pairsGone, claimLeft, pairsMissing, boxIssue
 */
export function receivingHelpKey(s = {}) {
  if (s.tab === 'recent') return 'recent';
  const step = Number(s.step) || 1;
  if (step === 4) {
    if (s.pairsGone) return 'issues_gone_pair';
    if (s.claimLeft) return 'issues_claim_photos';
    if (s.pairsMissing) return 'issues_pick_pair';
    if (s.boxIssue) return 'issues_box_swap';
    return 'issues_ready';
  }
  if (step === 3) {
    if (s.unresolved) return 'review_blocked';
    if (s.offLabel) return 'review_box_off_label';
    if (s.preSell) return 'review_presell';
    return 'review';
  }
  if (step === 2 && s.rescale) {
    if (s.heldBox) return 'rescale_box_held';
    if (s.wornVin) return 'rescale_unknown_vin';
    if (s.mismatch) return 'rescale_mismatch';
    if (s.refused) return 'rescale_refused';
    if (s.rowProblem) return 'rescale_row_problem';
    return s.rescanned || s.items ? 'rescale_list' : 'rescale_start';
  }
  if (step === 2) {
    if (s.missed) return 'missed_stickers';
    if (s.rawOffer) return 'sticker_mode_off';
    if (s.codeCheck) return 'line_code_check';
    if (s.pickStyle) return 'line_pick_style';
    if (s.notFound) return 'line_not_found';
    if (s.needsSize) return 'line_needs_size';
    if (s.awaiting) return 'sticker_waiting';
    if (s.optional) return 'presell_optional_sticker';
    if (s.sheet) {
      if (s.boxesOrder) return 'box_order_counting';
      if (!s.counted) return 'po_sheet_empty';
      return s.counted < s.expected ? 'po_sheet_counting' : 'po_sheet_done';
    }
    if (s.poNoList) return 'po_no_list';
    if (s.boxHasPairs) return 'box_has_pairs';
    if (s.preSell) return 'items_presell';
    if (!s.withBox) return 'items_no_box_mode';
    return s.items ? 'items_ready' : 'items_empty';
  }
  // step 1
  if (s.finished) return 'batch_finished';
  if (s.numberTaken) return 'box_number_taken';
  if (s.dupWaiting) return 'dup_waiting_box';
  if (s.poSuggest) return 'po_suggested';
  if (s.slotWarning) return 'box_slot_warning';
  if (s.dupTracking) return 'dup_tracking';
  if (s.multiBox && s.activeBatch && s.slots > 0 && s.received === s.slots) return 'multibox_all_received';
  if (s.multiBox && s.received > 0) return 'multibox_some';
  if (s.po && !s.boxMode) return 'po_linked';
  if (s.multiBox) return 'multibox_new';
  if (s.boxTarget) return 'box_continue';
  if (s.boxMode) return 'box_add';
  if (s.rescale) return 'rescale_details';
  if (s.instore) return 'instore_trip';
  return 'shipment_start';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const T = (id) => `[data-testid="${id}"]`;
const SCAN = '.scanbar .searchrow, .po-scan-bar';
const NEXT = '.batch-bar .btn.primary';
const ERR = '.app > .card .error.mt, .app > .error.mt';

const P = {
  error: { sel: ERR, hl: 'The red message', title: 'Read the red message first.', points: ['It says what stops you from going on.', 'Fix that, then press the button again.'] },
  steps: { sel: '.wizard-steps', hl: 'The steps', title: 'Receiving goes step by step.', points: ['The bright step is the one you are on.', 'Press an earlier step to go back to it.'] },
  site: { sel: T('inbound-site'), hl: 'Inbounding from', title: 'Pick where you are receiving.', points: ['Every pair is saved with this location.', 'If the location is wrong, every pair of this box is saved in the wrong place.'] },
  tracking: { sel: '.track-field', hl: 'Tracking #', title: 'Type or scan the tracking number.', points: ['The camera button scans the barcode on the carton label.', 'The picture button reads the number from a photo of the label.'] },
  noTracking: { sel: '.no-track-check', hl: 'No tracking number', title: 'Tick this only when the carton has no tracking number.', points: ['The tracking number is how a carton is matched to its order. Without it, nobody can match it later.'] },
  presell: { sel: '.presell-field', hl: 'Pre-sell shipment', title: 'Tick this only for pairs that were sold before they arrived.', points: ['Every shoe you scan then starts as pre-sell: no 1ID, no label, not listed.', 'You untick the shoes that were not pre-sold on the next step.'] },
  manifest: { sel: '.manifest-q', hl: 'Manifest or packing list', title: 'Say whether a packing list came with the package.', points: ['Press Yes or No. The page will not go on without an answer.', 'With No, the shipment is flagged for a check against its tracking number.'] },
  poBtn: { sel: '.po-receive-btn', hl: 'Receive against a purchase order', title: 'Use this when the supplier shipped on a purchase order.', points: ['Press it and pick the order, or scan a label of the order.', 'The pairs are then checked against what the supplier declared.'] },
  poBanner: { sel: '.po-receive-banner', hl: 'The purchase order', title: 'You are receiving against this order.', points: ['Press “Unlink” only if this shipment is not that order.'] },
  boxes: { sel: '.box-build-row', hl: 'A box', title: 'Each row is one carton.', points: ['Type or scan the tracking number of the carton in its row.', 'Press “Add items” to scan the pairs of that carton.', 'A row that says “✓ received” is saved.'] },
  finish: { sel: NEXT, hl: 'The button at the bottom', title: 'This button takes you on.', points: ['It goes to the next step, or it saves when you are on the last step.', 'If something is missing, a red message says what.'] },
  finishBatch: { sel: NEXT, hl: 'Finish batch', title: 'This button closes the batch.', points: ['Press it when every carton of the shipment is saved.', 'If a box is not received yet, the page asks you first. A finished batch takes no more boxes.'] },
  finished: { sel: T('batch-finished'), hl: 'The batch is finished', title: 'Reopen the batch first.', points: ['Press the “Reopen” button. The batch opens again.', 'Then scan the box into it.'] },
  context: { sel: '.box-context', hl: 'The box you are working on', title: 'Check the box and the batch.', points: ['This message names the box and the batch that your scans go into.'] },
  scan: { sel: SCAN, hl: 'The scan bar', title: 'Scan here.', points: ['Scan the barcode on the shoe box. The shoe is added to the list.', 'The grey text in the bar says what it expects next: a shoe or a 1ID sticker.', 'The camera button uses the camera of the phone.'] },
  mode: { sel: '.scanbar-mode', hl: 'Scanning as', title: 'This says how the next pairs arrive.', points: ['“With box” is the normal case.', '“No box” saves the pair as Bought Without Box.', '“Box swap” means the pair waits for its box. It gets no 1ID sticker and no label until its box is ready.', 'The setting stays on until you change it.'] },
  undo: { sel: '.scan-undo', hl: 'Undo last scan', title: 'This takes back the last scan.', points: ['It removes the last pair, or the last 1ID sticker you scanned.'] },
  missed: { sel: '[data-scan-missed]', hl: 'Stickers that were NOT put on', title: 'These stickers are not on a pair in the system.', points: ['Each line says why the sticker was refused.', 'Deal with every line, then press “OK, seen”.'] },
  rawOffer: { sel: '.raw-offer', hl: 'Turn on Raw 1ID stickers', title: 'Press this to use stickers from the roll.', points: ['After that, scan the sticker again.'] },
  heldBox: { sel: '[data-held-box]', hl: 'The box that is waiting', title: 'This box waits for its 1ID sticker.', points: ['Scan the sticker of this pair.', '“This pair has no 1ID” records the pair as new stock. “Skip this box” forgets the box.'] },
  wornVin: { sel: '[data-worn-vin]', hl: 'The 1ID that is waiting', title: 'This sticker waits for its box barcode.', points: ['Scan the barcode on the box of this pair.', '“Skip this 1ID” forgets the sticker.'] },
  existing: { sel: '.box-existing', hl: 'Already in this box', title: 'These pairs are saved already.', points: ['What you scan now is added to them.', 'The buttons here change saved pairs at once.'] },
  line: { sel: '.recv-item, .po-manifest-item', hl: 'A shoe in the list', title: 'Each line is one shoe with its sizes.', points: ['Check the name and the SKU against the box.', '“Box”, “No box” and “Box swap” say how this shoe arrived.', '“×” removes the line.'] },
  badLine: { sel: '.recv-item.needs-fix, .po-manifest-item.needs-fix, .recv-size-row.needs-size, .review-size-row.needs-size', hl: 'The line that is not finished', title: 'This line stops you from going on.', points: ['Fill in what is missing on this line.'] },
  sheet: { sel: '.po-manifest', hl: 'What the supplier declared', title: 'This is the list for this box.', points: ['A scan ticks the size it belongs to.', 'A size that stays unticked is counted as short.', '“+ Add unexpected” adds a shoe that is not on the list.'] },
  sheetNote: { sel: '.po-manifest-whole', hl: 'The message', title: 'This box has no list to check against.', points: ['Scan every pair in the box. Each scan adds a line.'] },
  presellTally: { sel: '.presell-tally', hl: 'Pre-sell count', title: 'This says how many shoes are marked pre-sell.', points: ['A pre-sell pair gets no 1ID and is not listed.', 'Untick “Pre-sell” on a shoe that was not sold before it arrived.'] },
  rescanned: { sel: '[data-rescan-row]', hl: 'A rescanned pair', title: 'One row is one pair that you scanned.', points: ['Check its status. The status is saved when you finish.', 'A red row must be fixed before you can finish.'] },
  summary: { sel: '.po-summary', hl: 'The box against its label', title: 'This compares the box with what was declared.', points: ['It shows what is missing, short, extra or not on the order.', 'If a number is wrong because you forgot a pair, go back and scan it.'] },
  flagged: { sel: '.review-flagged', hl: 'Flagged pairs', title: 'These pairs have a problem recorded.', points: ['A flagged pair is held off listing until its case is solved.'] },
  claim: { sel: '[data-claim-left]', hl: 'Photos for the claim', title: 'Take these photos before you save.', points: ['Take a photo of the shipping label with the tracking number.', 'Take a photo of the shoe boxes that arrived.', 'Take a photo of the packing slip. Tick “There was no packing slip in the parcel” if there was none.'] },
  boxIssue: { sel: '#box-issue', hl: 'What is wrong with the box', title: 'Describe the box of the box-swap pairs.', points: ['Pick “No lid”, “Box damaged” or “Box missing”.', 'Type a short note. It is required.'] },
  pairIssue: { sel: '[data-issue-vin-add]', hl: 'Problem with one pair?', title: 'Report a pair that has a problem.', points: ['Type or scan the 1ID of the pair and press “＋ Issue on this pair”.', 'Then pick the problem and describe it.'] },
  issueRow: { sel: '[data-issue-key]', hl: 'An issue', title: 'This is a problem you recorded.', points: ['Pick the type and describe it.', TICK_THE_PAIRS, '“×” removes the issue.'] },
  notes: { sel: '.key-notes', hl: 'Key notes', title: 'Write anything else that is unusual.', points: ['The note is saved with the shipment.'] },
  tabs: { sel: '.auth-tabs', hl: 'New and Recent', title: 'These two tabs switch the view.', points: ['The first tab is what you are receiving now.', '“Recent” shows the batches that were received before.'] },
  recent: { sel: '.batch-item', hl: 'A batch', title: 'Press a batch to see its pairs.', points: ['“Print labels” inside it prints its labels again.'] },
};
const pick = (...names) => names.map((n) => P[n]);

const TOURS = {
  recent: pick('recent', 'tabs'),
  batch_finished: pick('finished'),
  box_number_taken: [{ sel: '.box-num-hint', hl: 'The box number', title: 'This number is taken.', points: ['Type the number that is printed on the carton.'] }],
  dup_waiting_box: [{ sel: '[data-dup-waiting]', hl: 'The message', title: 'This carton belongs to a purchase order.', points: ['Press “Receive against PO” to open the order.'] }],
  po_suggested: [{ sel: '.po-suggest', hl: 'The message', title: 'This tracking number matches an order.', points: ['Press “Receive against …” to receive against the order.', 'Press “No, plain receive” only if the carton is not part of it.'] }],
  box_slot_warning: [{ sel: '.box-build-row .dup-warn', hl: 'The amber message', title: 'This tracking number does not fit this box.', points: ['Read the message and correct the tracking number.', 'If the carton is another box of the order, open that box.'] }, P.boxes, P.finishBatch],
  dup_tracking: [{ sel: '[data-dup-received]', hl: 'The message', title: 'This tracking number was received before.', points: ['Check that the carton was not received twice.'] }, P.tracking],
  multibox_all_received: pick('boxes', 'finishBatch'),
  multibox_some: pick('boxes', 'finishBatch'),
  po_linked: pick('poBanner', 'site', 'boxes', 'finishBatch'),
  multibox_new: pick('site', 'boxes', 'finishBatch'),
  box_continue: pick('context', 'finish'),
  box_add: pick('context', 'tracking', 'site', 'finish'),
  rescale_details: pick('finish'), instore_trip: pick('finish'),
  shipment_start: pick('site', 'tracking', 'noTracking', 'presell', 'manifest', 'poBtn', 'finish'),
  rescale_box_held: pick('heldBox', 'scan'),
  rescale_unknown_vin: pick('wornVin', 'scan'),
  rescale_mismatch: [{ sel: '[data-rescan-row][data-check="mismatch"], [data-fix-record]', hl: 'The red row', title: 'This pair does not match its box.', points: ['“Scan again” takes the pair off the list so that you can scan both again.', '“Box is right, fix the record” corrects our record when you finish. The sticker stays on the pair.'] }, P.scan],
  rescale_refused: [{ sel: '.scan-flash.refused', hl: 'The red message', title: 'The scan was refused.', points: ['Read why, then scan again.'] }, P.scan],
  rescale_row_problem: [{ sel: '.rescan-all', hl: 'Set every pair to…', title: 'Give every pair a status in one tap.', points: ['Or pick the status on the red row.'] }, P.rescanned],
  rescale_list: pick('scan', 'rescanned', 'finish'),
  rescale_start: pick('scan'),
  missed_stickers: pick('missed', 'scan'),
  sticker_mode_off: pick('rawOffer'),
  line_code_check: [{ sel: '.alias-check', hl: 'The style code check', title: 'Compare this code with the box label.', points: ['Press “✓ Box says …” if they are the same.', 'Press “Box says a different code” if they are not, and type the code from the box.'] }],
  line_pick_style: [{ sel: '.recv-sku-pick-opts', hl: 'The style codes', title: 'Press the code that is printed on the box.', points: ['The barcode fits each of these codes. Only the box label can tell which one is right.'] }],
  line_not_found: [{ sel: '.recv-item.needs-fix', hl: 'The red line', title: 'The catalogue does not know this barcode.', points: ['Type the shoe name, the SKU and the size from the box label.', 'Or press “×” to remove the line.'] }],
  line_needs_size: [{ sel: '.recv-size-row.needs-size, .review-size-row.needs-size, .po-manifest-size.needs-fix, input.sz.need', hl: 'The row with no size', title: 'Type the size here.', points: ['Use the size that is printed on the box label.'] }],
  sticker_waiting: [{ sel: '.rawvin-beat.awaiting, .po-manifest-size.awaiting', hl: 'Waiting for a 1ID', title: 'This pair has no 1ID yet.', points: ['Put a blank sticker from the roll on the box and scan it.'] }, P.scan, P.undo],
  presell_optional_sticker: pick('scan', 'presellTally'),
  box_order_counting: pick('sheet', 'finish'),
  po_sheet_empty: pick('scan', 'sheet'),
  po_sheet_counting: pick('sheet', 'scan'),
  po_sheet_done: pick('sheet', 'finish'),
  po_no_list: pick('sheetNote', 'scan'),
  box_has_pairs: pick('existing', 'scan'),
  items_presell: pick('presellTally', 'scan', 'line'),
  items_no_box_mode: pick('mode', 'scan'),
  items_empty: pick('scan', 'mode'),
  items_ready: pick('scan', 'line', 'undo'),
  review_blocked: pick('badLine'),
  review_box_off_label: pick('summary'),
  review_presell: pick('presellTally', 'line'),
  review: pick('line', 'flagged'),
  issues_gone_pair: [{ sel: '[data-issue-gone]', hl: 'Take it off', title: 'This issue names a pair that is gone.', points: ['Press it. Then tick the right pair, or remove the issue.'] }],
  issues_claim_photos: pick('claim'),
  issues_pick_pair: [{ sel: '[data-issue-pairs], .issue-pairs-open', hl: 'Which pair has this problem?', title: 'Tick the pair or pairs.', points: ['Only the pairs you tick are held off listing.'] }],
  issues_box_swap: pick('boxIssue'),
  issues_ready: pick('pairIssue', 'issueRow', 'notes'),
};
const REST = {
  1: ['error', 'steps', 'tabs', 'finish'],
  2: ['error', 'missed', 'existing', 'mode', 'line', 'undo', 'finish'],
  3: ['error', 'summary', 'presellTally', 'line', 'finish'],
  4: ['error', 'claim', 'boxIssue', 'pairIssue', 'issueRow', 'notes', 'finish'],
};
const STEP_OF = (k) => (k.startsWith('issues_') ? 4 : k.startsWith('review') ? 3
  : /^(rescale_(?!details)|missed_|sticker_|line_|presell_|box_order|po_sheet|po_no_list|box_has_pairs|items_)/.test(k) ? 2 : 1);

/** The walkthrough for a situation: its own steps, then the rest of that step of the page. */
export function receivingTour(key) {
  const k = RECEIVING_HELP[key] ? key : 'shipment_start';
  const own = TOURS[k] || [];
  if (k === 'recent') return own;
  const seen = new Set(own.map((st) => st.sel));
  return [...own, ...REST[STEP_OF(k)].map((p) => P[p]).filter((st) => !seen.has(st.sel))];
}

// A job's tour leaves out the parts that job never shows. The page skips a part that is not on
// the screen anyway; this keeps another job's words out of the tour altogether.
const TOUR = {
  receiving: receivingTour,
  instore: tourFor(receivingTour, new Map([[P.existing, null], [P.presellTally, null], [P.summary, null], [P.claim, null], [P.pairIssue, null],
    [P.issueRow, withoutPoints(P.issueRow, TICK_THE_PAIRS)]])),
  rescale: tourFor(receivingTour, new Map([[P.missed, null], [P.existing, null], [P.mode, null]])),
};
/** The walkthrough ONE reader gets (see `receivingHelpFor`). */
export const receivingTourFor = (mode) => TOUR[modeOf(mode)];
