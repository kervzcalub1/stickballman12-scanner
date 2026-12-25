// The "?" guide on the Stock Check page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `stockCheckHelpKey(state)` turns what the screen shows into ONE key,
//   `STOCK_CHECK_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `stockCheckTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/inventory.md ("Stock Check")
// and with the texts in src/lib/stockCheck.js.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). A check changes no
// pair. A count is recorded under the person, and it changes no pair either.

const AFTER_SHIP = 'A pair that was sold today and has not shipped yet is still on the shelf, but Shopify no longer counts it. Count after the orders of the day have shipped.';

export const STOCK_CHECK_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “Camera”. The camera reads a box barcode or a 1ID sticker.',
    steps: ['Hold the barcode or the sticker inside the frame.', 'With no count open, the page shows the answer for that code. With a count open, the scan is added to the count.', 'Press “Close camera” to stop.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'A check or a count action did not work, or a count was closed. The red message says which.',
    steps: ['Read the red message.', 'If it says a code could not be checked, nothing is shown for that code. Scan it again.',
      'If it says the count is closed, the count was finished or cancelled. The count is in “My scans”, on the tab “Counts”.',
      'If it says the guide was open, the scan was not taken. Scan it again.'] },
  counting_no_shopify: { tone: 'warn', title: 'A count is open, and Shopify could not be read.',
    why: 'The page could not read how many pairs Shopify has for this size, so there is no number to count against yet.',
    steps: ['You can still count. Scan every pair of this size once.', 'When you press “Finish count”, the page reads Shopify again. If that works, the count is compared with that number.', 'If Shopify still cannot be read, the result says there is nothing to compare.'] },
  counting_vin: { tone: 'warn', title: 'A count is open. Only 1ID stickers are counted.',
    why: 'You ticked “Count by VIN sticker only”. Each pair is counted one time by its own sticker, so no pair can be counted twice.',
    steps: ['Scan the 1ID sticker on every pair of this size that you find.', 'A box barcode is not counted in this count. The page says “Not counted” for it.', 'A sticker that you scan a second time is not counted again.',
      'Press “↶ Undo last” to take the newest counted scan out.', 'Press “Finish count” when you have scanned every pair. The page then compares the count with Shopify.'] },
  counting: { tone: 'warn', title: 'A count is open. Every scan is added to it.',
    why: 'The large number is the pairs counted so far. The small number is what Shopify has for sale for this size.',
    steps: ['Scan every pair of this size that you find, one time each. Scan its box barcode or its 1ID sticker, not both.',
      'A green “+1” means the pair was counted. “Not counted” means it was not, and the words after it say why, for example a different shoe or size.',
      '“+1 · but …” means the pair was counted, and our record says something about it, for example that it is marked Sold.',
      'Press “↶ Undo last” to take the newest counted scan out.', 'Press “Finish count” when you have scanned every pair. Press “Cancel” to stop the count with no result.'],
    tip: 'While a count is open, you cannot check another shoe. Finish or cancel the count first.' },
  result_in: { tone: 'ok', title: 'The count matches Shopify.',
    why: 'The number of pairs you counted is the same as the number Shopify has for sale for this size.',
    steps: ['There is nothing to fix for this size.', 'Press “Done” to check or count another shoe.', 'The count is kept in “My scans”, on the tab “Counts”.'] },
  result_out: { tone: 'stop', title: 'The count is short.',
    why: 'You counted fewer pairs than Shopify has for sale for this size.',
    steps: ['Look again for pairs of this size in other places before you call a pair missing.', AFTER_SHIP, 'Tell a lead about the size and the two numbers. The count is kept in “My scans”, on the tab “Counts”.', 'This page does not change any pair or any number on Shopify.'] },
  result_warn: { tone: 'warn', title: 'The count has extra pairs, or could not be compared.',
    why: 'Either you counted more pairs than Shopify has for sale, or Shopify could not be read. The result line says which.',
    steps: ['If it says “extra”, we hold more pairs of this size than Shopify sells. Tell a lead, so the listing can be checked.', 'If it says Shopify’s number could not be read, count this size again later.', 'The count is kept in “My scans”, on the tab “Counts”.'] },
  resume_error: { tone: 'warn', title: 'The page could not check for a count you left open.',
    why: 'A count that was left open carries on after a refresh. The page could not ask the server whether you have one.',
    steps: ['Press “Look again” in the yellow message.', 'If you start a new count while an old one is open, the old one is closed as cancelled.'] },
  unknown: { tone: 'stop', title: 'The page could not tell which shoe this is.',
    why: 'The barcode is not in the catalogue and not in our stock.',
    steps: ['Type the style code from the box label and press “Check”.', 'If the pair has a 1ID sticker, scan the sticker.'] },
  pair: { tone: 'ok', title: 'This is the answer for one pair.',
    why: 'You scanned a 1ID sticker. The top line says whether our record has this pair in inventory.',
    steps: ['“In inventory” means our record holds the pair. The line under it has its status and where it is.',
      '“Not in inventory” means our record says the pair is Sold or Shipped, or that the sticker is on an empty shoe box that was already used on a pair. If a pair with this sticker is in your hand, set it aside and tell a lead.',
      '“Marked missing” means our record lost this pair and you found it. Tell the office, so it can be set back to In Stock.',
      '“Pre-sold” means it is held for an order. “On hold” means an open Inbound Issue is holding it.',
      'Under that is the shoe, with how many pairs Shopify has for sale for its size.'] },
  sticker: { tone: 'warn', title: 'No pair wears this sticker.',
    why: 'The sticker number is real, but no pair is recorded under it. The line under the answer says what the system knows about the sticker.',
    steps: ['If the sticker is on a pair in your hand, set the pair aside and tell a lead. The pair was not received under this number.', 'To check the shoe itself, scan its box barcode or type its style code.'] },
  shoe_error: { tone: 'stop', title: 'Shopify could not be read.',
    why: 'The page found the shoe, but it could not read the numbers from Shopify. This is not a zero.',
    steps: ['Press “Check again”.', 'Do not read the missing number as “none for sale”.'] },
  shoe_pick_size: { tone: 'warn', title: 'Pick the size.',
    why: 'You typed a style code, so the page knows the shoe but not the size.',
    steps: ['Press the size in the list “Pick a size”. Each button shows how many pairs Shopify has for sale for that size.', 'After that you can press “Count this size”.'] },
  shoe: { tone: 'ok', title: 'This is what Shopify has for this shoe and size.',
    why: 'The large number is how many pairs Shopify has for sale for this size right now.',
    steps: ['Press another size under “Other sizes on Shopify” to see its number.', 'Press “Check again” to read Shopify once more.',
      'Press “Count this size” to count the pairs on the shelf. The pair you just scanned is counted first. If you ticked the 1ID-sticker-only box and you scanned its box barcode, it is not counted: scan its sticker.',
      'Tick “Count by VIN sticker only” first when every pair has a 1ID sticker. Then no pair can be counted twice.'],
    tip: AFTER_SHIP },
  start: { tone: 'ok', title: 'Check a shoe against Shopify, or count a size.',
    why: 'Scan anything: a box barcode, a 1ID sticker, or type a style code. The page gives one answer.',
    steps: ['Scan a box to see its size and how many pairs Shopify has for sale.', 'Scan a 1ID sticker to see whether that pair is still in inventory.',
      'To count a size, scan one pair of it, press “Count this size”, and then scan every pair of that size.', 'A check changes no pair. Every scan is kept under your name in “My scans”.'],
    tip: AFTER_SHIP },
};

/**
 * Which text fits the screen. Order: the camera, a red message, the open count (it takes every
 * scan), the result of a finished count, then the answer that is open.
 *   s = { camera, error, counting, vinOnly, counted, noShopify, result: 'in'|'out'|'warn'|null,
 *         resumeError, answer: 'unknown'|'pair'|'sticker'|'shoe_error'|'shoe_pick_size'|'shoe'|null }
 */
export function stockCheckHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (s.error) return 'error';
  if (s.counting) return s.noShopify ? 'counting_no_shopify' : s.vinOnly ? 'counting_vin' : 'counting';
  if (s.result) return `result_${s.result === 'in' ? 'in' : s.result === 'out' ? 'out' : 'warn'}`;
  if (s.resumeError) return 'resume_error';
  if (s.answer && STOCK_CHECK_HELP[s.answer]) return s.answer;
  return 'start';
}

const P = {
  error: { sel: '[data-testid="stk-error"]', hl: 'The red message', title: 'Something did not work.', points: ['The message says what, and what to do.'] },
  resume: { sel: '[data-testid="stk-resume-error"]', hl: 'A count may be open', title: 'The page could not look for an open count.', points: ['Press “Look again”.'] },
  scan: { sel: '.searchrow', hl: 'The scan box and its buttons', title: 'Scan or type the code here.', points: ['Scan a box barcode or a 1ID sticker, or type a style code.', 'The button says “Check” when no count is open, and “Add” while you count.', '“Camera” uses the camera of the phone.'] },
  count: { sel: '.stkchk-count-head', hl: 'The count', title: 'This is the shoe and the size you are counting.', points: ['The large number is the pairs counted so far.', 'The small number is what Shopify had for sale when the count started.'] },
  actions: { sel: '.stkchk-count .stkchk-actions', hl: 'The buttons of the count', title: 'These buttons work on the open count.', points: ['“↶ Undo last” takes the newest counted scan out. The scan stays in the list, marked “undone”.', '“Cancel” stops the count with no result. It asks first when something is counted.', '“Finish count” reads Shopify again and shows the result.'] },
  log: { sel: '.stkchk-log', hl: 'The scans of this count', title: 'One line is one scan.', points: ['The newest scan is at the top.', 'Each line says whether the scan was counted, and why not when it was not.'] },
  result: { sel: '.stkchk-result', hl: 'The result', title: 'This is the result of the count.', points: ['The top line compares the pairs you counted with what Shopify has for sale.', 'Under it is how the pairs were counted: by 1ID sticker, by box barcode, or typed by hand.', '“Done” closes the result. “My scans” opens the list of your counts.'] },
  pairAnswer: { sel: '.stkchk-pair', hl: 'The pair', title: 'This line is about one pair.', points: ['It says whether our record has the pair in inventory.', 'The small line has the 1ID number, the status, the day in EST and the location.'] },
  shoe: { sel: '.stkchk-shoe', hl: 'The shoe', title: 'This is the shoe the code belongs to.', points: ['Under the name is the style code.', 'When the page says the catalogue was not sure, check the style code on the box label.'] },
  big: { sel: '.stkchk-big', hl: 'The number', title: 'This is what Shopify has for sale for this size.', points: ['It is read from Shopify when you scan.', 'A line under it says when a pair sits on a listing that is not for sale.'] },
  sizes: { sel: '.stkchk-sizes', hl: 'The sizes', title: 'Each button is one size on Shopify.', points: ['The number after × is the pairs for sale in that size.', 'Press a size to see it, and to be able to count it.'] },
  answerActions: { sel: '.stkchk-answer .stkchk-actions', hl: 'Check again and Count this size', title: 'These buttons work on the shoe that is shown.', points: ['“Check again” reads Shopify once more.', '“Count this size” starts a count. It is shown when a size is picked.'] },
  help: { sel: '.stkchk-help', hl: 'What this page does', title: 'Three things can be done here.', points: ['Scan a box, scan a 1ID sticker, or count a size.'] },
};
const ORDER = ['error', 'resume', 'result', 'count', 'actions', 'log', 'pairAnswer', 'shoe', 'big', 'sizes', 'answerActions', 'help', 'scan'];

export function stockCheckTour(key) {
  const k = STOCK_CHECK_HELP[key] ? key : 'start';
  if (k === 'camera') return [{ sel: '.searchrow', hl: 'The camera', title: 'The camera is reading codes.', points: ['Hold a box barcode or a 1ID sticker inside the frame.', 'Press “Close camera” to stop.'] }];
  return ORDER.map((p) => P[p]);
}
