// The "?" guide on the Recount page (owner, 2026-12-22): what the screen is showing RIGHT NOW,
// why, and what to do - in the words of the Recount Guidebook. Pure: `recountHelpKey` turns the
// screen's state into one key, `RECOUNT_HELP` holds the text. Keep both in step with
// docs/context/recount.md and the Guidebook when a card changes.
//   { title, why, steps: [..], tip? }   tone: 'ok' (normal) | 'warn' | 'stop'

export const RECOUNT_HELP = {
  no_count: { tone: 'warn', title: 'No count is open',
    why: 'An admin has not started the count, or it was closed.',
    steps: ['There is nothing to scan right now.', 'Ask Alex or Karon when the count starts.'] },
  pick_location: { tone: 'ok', title: 'Pick where you are counting',
    why: 'Every pair you count is saved at the location you pick. Nothing scans until you pick one.',
    steps: ['Tap “Counting at” and pick the place you are standing in.', 'Then scan.'],
    tip: 'A wrong location puts every pair you count in the wrong place.' },
  ready: { tone: 'ok', title: 'Ready: scan the barcode on the box',
    why: 'The count always goes box first, then sticker. The system checks that they match.',
    steps: ['Scan the barcode on the box.', 'Scan the sticker on that same box.', 'Green message = counted. Take the next pair.',
      'No sticker on the box? Put a blank sticker from the roll on it, then scan box and sticker.',
      'No barcode or no box? Use the switches under “This pair”.'] },
  box_held: { tone: 'ok', title: 'Box scanned: now scan the sticker',
    why: 'The box is waiting. Nothing is counted until its sticker is scanned.',
    steps: ['Scan the sticker on this same box.', 'Wrong box? Tap “Skip this box” and start again.'],
    tip: 'One pair at a time: a box, then its own sticker.' },
  box_unknown: { tone: 'warn', title: 'We do not know this barcode',
    why: 'This barcode is not in our records or the catalogue, so the system cannot compare it with the sticker.',
    steps: ['Scan the sticker anyway.', 'You will then check the pair by eye: read the shoe and size on the screen and compare.'] },
  no_barcode_on: { tone: 'warn', title: '“No barcode” is on for this pair',
    why: 'You said the box has no barcode, or it will not scan. The system cannot check the pair for you.',
    steps: ['Scan the sticker.', 'Compare the shoe and size on the screen with the pair in your hand.', 'Tap Same or Different.',
      'Switched it on by mistake? Tap “No barcode” again to turn it off.'],
    tip: 'It turns itself off after one pair.' },
  no_box_on: { tone: 'warn', title: '“No box” is on for this pair',
    why: 'You said the pair in your hand has no box. It will be recorded as a No Box pair.',
    steps: ['Scan the barcode on the tongue label inside the shoe. If it will not scan, also tap “No barcode”.',
      'Scan the sticker. No sticker? Use a blank one from the roll.', 'Put the sticker on the LEFT shoe. Do not peel the backing.',
      'Switched it on by mistake? Tap “No box” again to turn it off.'],
    tip: 'It turns itself off after one pair.' },
  check: { tone: 'warn', title: 'Check this pair by eye',
    why: 'There was no barcode to compare (unknown barcode, or “No barcode” was on).',
    steps: ['Read the shoe name and the size on the card.', 'Same as the pair in your hand: tap “Same shoe, same size — count it”.',
      'Not the same: tap “Different shoe or size”. The pair gets a fresh sticker.', 'Not sure: tap Cancel and ask.'] },
  mismatch: { tone: 'stop', title: 'The box and the sticker do NOT match',
    why: 'In our records this sticker belongs to a different shoe or size than the box you scanned. Either the wrong thing was scanned, our record is wrong, or the sticker is on the wrong box.',
    steps: ['Look at the pair and at the label on the box.',
      '“Scan again”: you scanned the wrong box or sticker. Nothing changes.',
      '“The box is right — fix the record”: the box label is what you have in your hand. The record is corrected, the sticker stays, the pair is counted.',
      '“This sticker belongs to another pair”: the sticker is on the wrong box. This pair gets a fresh sticker.'],
    tip: 'Never guess. Not sure? Tap “Scan again” and scan both once more.' },
  already: { tone: 'warn', title: 'ALREADY COUNTED',
    why: 'This sticker was counted earlier in this count. Usually the same pair was scanned twice.',
    steps: ['Same pair scanned twice: tap “Scanned twice — nothing to do”.',
      'A different pair that wears the same sticker number: tap “A second pair with this sticker”. It gets a fresh sticker.'] },
  already_box: { tone: 'warn', title: 'ALREADY COUNTED, and the box is a different shoe',
    why: 'The sticker was counted before on one shoe, and now you scanned it with a box of another shoe.',
    steps: ['Wrong box in your hand: tap “Scanned twice — nothing to do”, then scan the right box and its sticker.',
      'It really is another pair with the same sticker number: tap “A second pair with this sticker” and give it a fresh sticker.'] },
  returned: { tone: 'warn', title: 'Our record says SOLD or SHIPPED',
    why: 'Our record says this pair left, but it is in your hand. It may have been returned and put back. Orders waiting to ship are taken off the shelves before the count.',
    steps: ['It is on the shelf to stay: tap “Yes — it is back in stock, count it”. It is counted as Returned, same sticker.',
      'It is an order waiting to ship: tap “No — it is an order waiting to ship”. It is not counted. Leave it.'] },
  issue: { tone: 'warn', title: 'This pair is held for an issue',
    why: 'Somebody reported a problem with this pair earlier. It is on hold until that is solved.',
    steps: ['The pair is here and it is the right shoe: tap “Verified — count it”. It stays on hold.',
      'You cannot check it now: tap “Set this pair aside — verify later” and put it apart.',
      'It should not be counted: tap “Cancel — NOT counted” and take the pair off the shelf to Alex or Karon.'],
    tip: 'A set-aside pair must be decided before the count can close.' },
  conflict: { tone: 'warn', title: 'This barcode is saved as different shoes',
    why: 'Our own records hold this barcode under more than one style code or size. The system cannot tell which is right.',
    steps: ['Read the label on the box: style code and size.', 'Tap the button that says the same.',
      'If it differs from this pair’s record, the record is corrected. The sticker stays.', 'Not sure: cancel and ask.'] },
  vinfix: { tone: 'warn', title: 'We may already have this pair',
    why: 'The sticker looks blank to the system, but we hold a pair of this same shoe and size whose sticker number was saved cut off. It may be this very pair.',
    steps: ['The sticker was already on the pair (not one you just took from the roll): tap “Yes — it is that pair, correct its number”.',
      'You just put this blank sticker on a pair that had none: tap “No — add it as a new pair”.'] },
  gs: { tone: 'warn', title: 'Kids’ (GS) box, saved as men’s',
    why: 'This kids’ pair was received under the men’s style code and size. The box still shows the kids’ code.',
    steps: ['“Convert to kids’ (GS) — count it”: the record takes the kids’ code and size from the box.',
      '“Keep as men’s — count it”: nothing changes on the record.', 'Ask Alex or Karon which one your team uses, then always tap the same.'] },
  new_sticker: { tone: 'warn', title: 'This pair gets a fresh sticker',
    why: 'The old sticker cannot stay on this pair: it belongs to another pair, or it is not in our system.',
    steps: ['If the card has no shoe yet: scan the barcode on the box (or tap Type and enter the style code), then tap the size.',
      'Peel off or cover the old sticker.', 'Put a fresh sticker from the roll on the box.', 'Scan the fresh sticker. Green message = counted.'],
    tip: 'Wrong size on the card? Tap “Change size” first.' },
  blank_unknown: { tone: 'warn', title: 'Blank sticker, and we do not know the shoe',
    why: 'The pair has no sticker in our system and its barcode is unknown, so the system does not know which shoe it is.',
    steps: ['Scan the barcode on the box again, or tap Type and enter the style code printed on the box label.', 'Tap the size printed on the box.',
      'Look at the pair, then tap “This is the pair — add and count it”.'] },
  blank_size: { tone: 'warn', title: 'Tap the size printed on the box',
    why: 'We know the shoe but not the size.',
    steps: ['Tap the size printed on the box label.', 'Kids’ or women’s sizes: pick the row first (Y, C, W).', 'Then tap “This is the pair — add and count it”.'] },
  blank_confirm: { tone: 'warn', title: 'Is this the pair?',
    why: 'A pair with no sticker is only added after you look at it.',
    steps: ['Compare the shoe and size on the card with the pair in your hand.', 'Right: tap “This is the pair — add and count it”.',
      'Wrong size: tap “Change size”. Wrong shoe: scan the right box, or Cancel.'] },
  blank_again: { tone: 'warn', title: 'Another pair of the same shoe?',
    why: 'You added a pair with this same barcode less than a minute ago. The system checks that one box is not added twice by mistake.',
    steps: ['It really is a second pair, with its own box: tap “This is the pair — add and count it”.',
      'It was the same box again: tap Cancel and bin the sticker you just used on it.'] },
  sticker_first: { tone: 'stop', title: 'You scanned the sticker before the box',
    why: 'The order is always box, then sticker. The system needs the box to check the sticker against.',
    steps: ['Nothing was counted.', 'Scan the barcode on the box, then the sticker.', 'No barcode on the box? Tap “No barcode” under “This pair” first.'],
    tip: 'With the phone camera: point it at ONE barcode. It reads any barcode it can see.' },
  two_boxes: { tone: 'stop', title: 'You scanned two boxes in a row',
    why: 'A box was waiting for its sticker when you scanned another box.',
    steps: ['Scan the sticker of the FIRST box (the one on the screen).', 'Or tap “Skip this box” to drop it and start again.'] },
  partial: { tone: 'stop', title: 'The sticker did not read cleanly',
    why: 'Only part of the sticker was read, or the sticker and another barcode were read together.',
    steps: ['Scan the sticker again, by itself.', 'Hold the scanner straight on, a little further away.'] },
  rack: { tone: 'stop', title: 'That label is not used for the count',
    why: 'You scanned a rack or shelf label. The count does not use them.',
    steps: ['Scan the barcode on the box, then the sticker.'] },
  finish_first: { tone: 'stop', title: 'Finish this pair first',
    why: 'A card is waiting for your answer. The next scan is not accepted until you answer it.',
    steps: ['Scroll to the card and tap one of its buttons.', 'Then go on with the next pair.'] },
  stop_gone: { tone: 'stop', title: 'STOP: sold or shipped sticker, different shoe in the box',
    why: 'The sticker belongs to a pair our record says left the building, and the box is a different shoe. A counter cannot fix this.',
    steps: ['Nothing was counted.', 'Set the pair aside.', 'Tell Alex or Karon.'] },
  not_a_pair: { tone: 'stop', title: 'This sticker is not on a pair we count',
    why: 'The sticker belongs to an empty shoe box or a box-swap record, not to a pair in this count.',
    steps: ['Set it aside and scan the next pair.', 'A box-swap pair with no sticker: scan its barcode, then a blank sticker.'] },
  aside: { tone: 'warn', title: 'Pairs are set aside, waiting for a decision',
    why: 'A pair held for an issue was set aside. The count cannot close until each one is decided.',
    steps: ['Find the pair that was put apart and check it.', 'In the SET ASIDE list tap “Verified — count it” or “Not counted”.'] },
  progress: { tone: 'ok', title: 'The Progress tab',
    why: 'It shows the whole count, and updates by itself.',
    steps: ['Top tiles: pairs counted, not scanned yet, added (no sticker), stickers replaced, scans not counted.',
      'By location: pairs counted at each place.', 'By person: pairs per counter. “Checked by eye” above 15% is worth a look.',
      'Lists (CSV) at the bottom download each list as a file.'] },
  close: { tone: 'warn', title: 'Close the count (admins)',
    why: 'Closing takes every pair nobody scanned out of stock (Probably Sold). It is the only step that removes stock.',
    steps: ['Close only when every location is done and the SET ASIDE list is empty.', 'Read the preview and download the not-scanned list first.',
      'Type the number if asked, type CLOSE, press the button.', 'Closed too early? “Undo the close” puts the pairs back.',
      'Discard is for a test count only. It cannot be undone.'] },
};

const LAST_FROM = { recount_no_location: 'pick_location', partial_code: 'partial', recount_answer_first: 'finish_first', recount_finish_card: 'finish_first', recount_box_first: 'sticker_first' };
/** The help key for a refusal decided on the screen (`reason` + its text). */
export function refusalHelpKey(reason, text = '') {
  if (LAST_FROM[reason]) return LAST_FROM[reason];
  if (/already scanned a box/i.test(text)) return 'two_boxes';
  if (/label is not used/i.test(text)) return 'rack';
  return 'sticker_first';
}

/**
 * Which help the "?" shows. `s` = { tab, open, site, stage, heldBox, noBoxNext, noBoxPair, asideOpen, last }
 * `last` = the key of the last refusal, while its message is still on screen.
 */
export function recountHelpKey(s = {}) {
  if (s.tab === 'progress') return 'progress';
  if (s.tab === 'close') return 'close';
  if (!s.open) return 'no_count';
  const st = s.stage;
  if (st) {
    if (st.kind === 'new') {
      if (st.reason !== 'old_stock') return 'new_sticker';
      if (!st.shoe?.sku) return 'blank_unknown';
      if (!st.shoe?.size) return 'blank_size';
      return st.again ? 'blank_again' : 'blank_confirm';
    }
    if (st.kind === 'already') return st.box?.sku ? 'already_box' : 'already';
    if (RECOUNT_HELP[st.kind]) return st.kind;   // check, mismatch, returned, issue, conflict, vinfix, gs
  }
  if (s.last && RECOUNT_HELP[s.last]) return s.last;
  if (!s.site) return 'pick_location';
  if (s.heldBox) return s.heldBox.box?.sku ? 'box_held' : 'box_unknown';
  if (s.noBoxPair) return 'no_box_on';
  if (s.noBoxNext) return 'no_barcode_on';
  if (s.asideOpen) return 'aside';
  return 'ready';
}
