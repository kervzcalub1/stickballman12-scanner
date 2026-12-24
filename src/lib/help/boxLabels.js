// The "?" guide on the Box Labels page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `boxLabelsHelpKey(state)` turns what the screen shows into ONE key,
//   `BOX_LABELS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `boxLabelsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/no-box.md ("Box Labels tool").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the pair and to its 1ID sticker. tone: 'ok' | 'warn' | 'stop'.

export const BOX_LABELS_HELP = {
  camera: { tone: 'ok', title: 'The camera is open.',
    why: 'You pressed “Scan with camera”. The camera reads one barcode and then closes.',
    steps: ['Hold the 1ID sticker of the pair, or the barcode of its old box, inside the frame.', 'The page then looks that code up.', 'Press “Close camera” to stop without a scan.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'The last scan found nothing, or something could not be checked. The red message says which.',
    steps: ['Read the red message.', 'If it says no pair wears the sticker, the pair is not in the system under that number. Scan the barcode of its old box, or type its style code.',
      'If it says your inventory could not be checked, scan again in a moment. Do not give the pair a new number until that check works, because the pair may already have one.',
      'If it says no product was found, try the other code: the style code when you scanned a barcode, or the barcode when you typed a style code.'] },
  pair_gone: { tone: 'warn', title: 'This pair is marked Sold or Shipped.',
    why: 'On our record this pair is not in the building. The status is shown next to its 1ID number.',
    steps: ['If the pair is in your hand, set it aside and tell a lead before you put it back with the stock.', 'You can still print a label. The page asks you to confirm first. Printing does not change the status of the pair.', 'Press “Next shoe” to scan another pair.'] },
  pair_new: { tone: 'ok', title: 'The pair has its own number now.',
    why: 'You pressed “Give it a VIN + print both”. One new pair was created with its own 1ID number, and it is In Stock.',
    steps: ['Print both labels. The box label goes on the replacement box. The VIN label goes on the shoe.', 'Press “Print box label” or “Print VIN label” to open a label again.',
      'The pair has no location yet. Scan it on Move Shoe when you put it away.', 'The PH team does not see this pair, because it is recorded as existing stock.', 'Press “Next shoe” when both labels are on.'] },
  pair: { tone: 'ok', title: 'This pair is already in the system.',
    why: 'The card shows the pair that wears the 1ID number you scanned, with its status and its size.',
    steps: ['Press “Print box label” to print a label for its replacement box. When the pair has no barcode number on file, the page asks for it first.',
      'Press “Reprint VIN label” when the sticker on the shoe is gone or cannot be read. The pair keeps the same number.', 'Printing changes nothing on the pair.', 'Press “Next shoe” to scan another pair.'] },
  shoe_check: { tone: 'warn', title: 'Check the style code before you print.',
    why: 'Only one source knew this barcode, so the style code on the card is a guess. The print buttons are grey until you check it.',
    steps: ['Read the style code on the tongue label of the shoe, or on its box.', 'If it is the same as on the card, confirm it in the yellow box.', 'If it is different, type the right style code in the yellow box.'] },
  shoe_size: { tone: 'warn', title: 'Pick the size first.',
    why: 'A box label needs the size of the pair in your hand. The print buttons are grey until a size is picked.',
    steps: ['Pick the size in the box “Size”.', 'If the size is not in the list, pick “Other size…” and type it as it is written on the shoe.'] },
  shoe_inventory: { tone: 'warn', title: 'We already hold pairs of this shoe.',
    why: 'The code you scanned names a shoe, not one pair. The card says how many pairs of it are already in inventory.',
    steps: ['If the pair in your hand has a 1ID sticker, scan that sticker. The page then shows that pair, and you reprint its labels.',
      'Press “Show the list” to see the pairs we hold. Press “Use this VIN” on a line when it is the pair in your hand.',
      'Press “Print box label only” to print a box label and record nothing.',
      'Press “Give it a VIN + print both” only when the pair in your hand has no number at all. It creates one new pair, so a pair that already has a number would be counted twice.'] },
  shoe_catalogue: { tone: 'ok', title: 'The shoe was found, and we hold no pair of it under this code.',
    why: 'The card says “From the catalogue”. No pair in our inventory matched the code you scanned.',
    steps: ['Check that the name and the size on the card are the pair in your hand.', 'Press “Print box label only” to print a box label and record nothing.',
      'Press “Give it a VIN + print both” to count the pair into inventory. The page asks you to confirm. One new pair is created with its own number, it is In Stock, and both labels open to print.',
      'Press “Next shoe” to start again.'] },
  start: { tone: 'ok', title: 'Print a replacement box label for a pair with no box.',
    why: 'One scan box does three jobs. What you scan decides which.',
    steps: ['Scan the 1ID sticker of a pair that is in the system to reprint its box label or its VIN label.',
      'For old stock that has no number, scan the barcode of its old box, or type its style code. Then print a label only, or give the pair a number first.',
      '“Scan with camera” uses the camera of the phone to read the code.'] },
};

/**
 * Which text fits the screen. Order: the camera, then a red message, then the card that is
 * open (a pair, or a shoe) with what blocks its buttons first.
 *   s = { camera, error, kind: 'item'|'product'|null, status, justCreated, needCheck, needSize, from, units }
 */
export function boxLabelsHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (s.error) return 'error';
  if (s.kind === 'item') {
    if (s.justCreated) return 'pair_new';
    return s.status === 'sold' || s.status === 'shipped' ? 'pair_gone' : 'pair';
  }
  if (s.kind === 'product') {
    if (s.needCheck) return 'shoe_check';
    if (s.needSize) return 'shoe_size';
    return s.units > 0 ? 'shoe_inventory' : 'shoe_catalogue';
  }
  return 'start';
}

// ---- the walkthroughs ---------------------------------------------------------------------
const G = (id) => `[data-guide="${id}"]`;
const P = {
  error: { sel: '.app .error.mt', hl: 'The red message', title: 'The last scan did not give a pair or a shoe.', points: ['The message says why and what to try.'] },
  scan: { sel: '.searchrow', hl: 'The scan box and its buttons', title: 'Scan or type the code here.', points: ['A 1ID sticker shows the pair that wears it.', 'A box barcode or a typed style code shows the shoe.', '“Scan with camera” uses the camera of the phone.'] },
  pair: { sel: G('boxlbl-pair'), hl: 'The pair', title: 'This is one pair that is in the system.', points: ['The top line has its 1ID number and its status.', 'Under it are the shoe, the size, the style code, the barcode number on file and the location.', 'Press a text to copy it.'] },
  pairActions: { sel: `${G('boxlbl-pair')} .nobox-actions`, hl: 'The buttons of the pair', title: 'These buttons print labels for this pair.', points: ['“Print box label” prints the label for the replacement box.', 'The second button prints the 1ID label of the pair again. The number stays the same.', '“Next shoe” clears the card.'] },
  shoe: { sel: G('boxlbl-shoe'), hl: 'The shoe', title: 'This is a shoe, not one pair.', points: ['The top line says where the answer came from: your inventory or the catalogue.', 'Under it are the style code and the barcode number, when there is one.'] },
  units: { sel: '.boxlbl-units', hl: 'Pairs we already hold', title: 'These pairs of this shoe are already in inventory.', points: ['“Show the list” opens the list, with the 1ID number, the size, the status and the location of each pair.', '“Use this VIN” opens that pair, so you reprint its labels.'] },
  shoeActions: { sel: `${G('boxlbl-shoe')} .nobox-actions`, hl: 'The buttons of the shoe', title: 'These buttons print for the pair in your hand.', points: ['“Print box label only” prints a box label and records nothing.', '“Give it a VIN + print both” creates one new pair after you confirm, and opens both labels.', 'The two buttons are grey until a size is picked and the style code is checked.', '“Next shoe” clears the card.'] },
};
const ORDER = ['error', 'pair', 'pairActions', 'shoe', 'units', 'shoeActions', 'scan'];
const FIRST = { shoe_inventory: ['units'], start: ['scan'] };

export function boxLabelsTour(key) {
  const k = BOX_LABELS_HELP[key] ? key : 'start';
  if (k === 'camera') return [{ sel: '.searchrow', hl: 'The camera', title: 'The camera reads one code.', points: ['Hold the 1ID sticker or the box barcode inside the frame.', 'Press “Close camera” to stop.'] }];
  const first = FIRST[k] || [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}
