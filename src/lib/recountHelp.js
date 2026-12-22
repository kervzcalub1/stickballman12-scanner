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
      '“The box is right — fix the record”: ONLY when the pair inside is the same shoe and size as the box label. The record is corrected, the sticker stays, the pair is counted.',
      'The shoes do not match their own box either: tap “Scan again”, put the pair aside and ask Alex or Karon.',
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

/* ───────── The walkthrough (owner, 2026-12-22: "this is the type of help that I mean") ─────────
   The "?" does not open a page of text: it HIGHLIGHTS one part of the screen at a time, dims the
   rest, and says what that part is and what to do there - Back / Next, "2 of 5".
   A step = { sel, hl, title?, points }.  `sel` = a CSS selector of something on the screen right
   now (a step whose element is not there is skipped); `hl` = what is highlighted, in a few words. */
const T = (id) => `[data-testid="${id}"]`;
const TOAST = '.rcn-toast .rcn-flash';
const SCAN = 'form.rcn-scanrow';
const CARD = '.rcn-pair';
const TOURS = {
  no_count: [
    { sel: T('rcn-no-count'), hl: 'No count is open', title: 'Nothing to scan right now', points: ['An admin has not started the count, or it was closed.', 'Ask Alex or Karon when the count starts.'] },
  ],
  pick_location: [
    { sel: 'label.rcn-site', hl: 'Counting at', title: 'Pick where you are counting', points: ['Tap here and pick the place you are standing in.', 'Nothing scans until you pick one.', 'Every pair you count is saved at this location.'] },
  ],
  ready: [
    { sel: T('recount-where'), hl: 'Where you are counting', title: 'Your location', points: ['Every pair you count is saved here.', 'It also shows how many pairs you counted at this place.', 'Walked somewhere else? Tap Change.'] },
    { sel: T('rcn-step-box'), hl: 'What to scan next', title: 'Box first, then sticker', points: ['This line always tells you the next thing to scan.', 'Scan the barcode on the box, then the sticker on that same box.', 'No sticker on the box? Put a blank sticker from the roll on it first.'] },
    { sel: SCAN, hl: 'The scan field', title: 'Where your scan goes', points: ['Just scan with the gun: the code lands here by itself.', 'A green message at the top means counted. There is no save button.'] },
    { sel: '.rcn-tools', hl: 'Type and Camera', title: 'Two other ways to enter a code', points: ['Type: enter a code by hand when it will not scan.', 'Camera: scan with the phone camera. Point it at ONE barcode only.'] },
    { sel: T('rcn-thispair'), hl: 'This pair', title: 'When the pair is different', points: ['No barcode: the box has no barcode, or it will not scan. You then check the pair by eye.', 'No box: the pair has no box. Barcode from the tongue label, sticker on the left shoe.', 'Each one is for one pair only and turns itself off.'] },
    { sel: T('rcn-aside'), hl: 'Set aside', title: 'Pairs waiting for a decision', points: ['These pairs were put apart because of an issue.', 'When one has been checked, tap “Verified — count it” or “Not counted”.', 'The count cannot close while one is here.'] },
    { sel: 'section[aria-label="My last scans"]', hl: 'My last scans', title: 'Check your work', points: ['Everything you scanned, newest first.', 'Orange lines were NOT counted.'] },
  ],
  box_held: [
    { sel: T('rcn-held-box'), hl: 'The box you scanned', title: 'Box scanned: now the sticker', points: ['This is the shoe and size of the box in your hand.', 'Nothing is counted yet.', 'Scan the sticker on this same box.'] },
    { sel: T('rcn-skip-box'), hl: 'Skip this box', title: 'Wrong box?', points: ['Tap here to drop this box and start again.'] },
    { sel: T('rcn-no-box'), hl: 'No box', title: 'Barcode from the tongue label?', points: ['If the pair has no box, tap this before you scan the sticker.'] },
  ],
  box_unknown: [
    { sel: T('rcn-held-box'), hl: 'The barcode you scanned', title: 'We do not know this barcode', points: ['It is not in our records or the catalogue.', 'Scan the sticker anyway.', 'You will then check the pair by eye.'] },
    { sel: T('rcn-skip-box'), hl: 'Skip this box', title: 'Scanned the wrong thing?', points: ['Tap here to drop it and start again.'] },
  ],
  no_barcode_on: [
    { sel: T('rcn-nobox-next'), hl: 'No barcode is ON', title: 'This pair has no barcode', points: ['Scan the sticker now.', 'You will check the shoe and size by eye.', 'It is for one pair only.'] },
    { sel: T('rcn-no-barcode'), hl: 'The switch', title: 'Switched on by mistake?', points: ['Tap it again to turn it off.'] },
  ],
  no_box_on: [
    { sel: T('rcn-nobox-pair'), hl: 'No box is ON', title: 'This pair has no box', points: ['1. Scan the barcode on the tongue label inside the shoe.', '2. Scan the sticker. No sticker? Use a blank one.', '3. Put the sticker on the LEFT shoe. Do not peel the backing.'] },
    { sel: T('rcn-no-barcode'), hl: 'No barcode', title: 'Tongue label will not scan?', points: ['Tap “No barcode” as well, then scan the sticker.'] },
    { sel: T('rcn-no-box'), hl: 'The switch', title: 'Switched on by mistake?', points: ['Tap it again to turn it off.'] },
  ],
  check: [
    { sel: `${CARD} .rcn-shoe`, hl: 'The shoe this sticker belongs to', title: 'Check this pair by eye', points: ['There was no barcode to compare, so the system cannot check for you.', 'Read the name and the size here.', 'Compare with the pair in your hand.'] },
    { sel: `${CARD} .btn.ok`, hl: 'Same shoe, same size', title: 'It is the same', points: ['Tap this. The pair is counted.'] },
    { sel: `${CARD} .btn.danger`, hl: 'Different shoe or size', title: 'It is not the same', points: ['Tap this. The pair gets a fresh sticker from the roll.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Cancel', title: 'Not sure?', points: ['Tap Cancel. Nothing is counted. Put the pair aside and ask.'] },
  ],
  mismatch: [
    { sel: '.rcn-side[data-side="box"]', hl: 'What the BOX says', title: 'The box and the sticker do NOT match', points: ['This is the shoe and size of the box you scanned.'] },
    { sel: '.rcn-side[data-side="sticker"]', hl: 'What the STICKER says', title: 'Our record for this sticker', points: ['In our records this sticker belongs to this shoe and size.', 'Look at the pair and the label on the box: which one is right?'] },
    { sel: T('rcn-scan-again'), hl: 'Scan again', title: 'You scanned the wrong thing', points: ['Wrong box or wrong sticker: tap this.', 'Nothing changes. Start this pair again.'] },
    { sel: T('rcn-fix-record'), hl: 'The box is right — fix the record', title: 'Only if the pair matches its box', points: ['First open the box: is the pair inside the SAME shoe and size as the box label?', 'Yes: tap this. Our record is corrected, the sticker stays, the pair is counted.', 'No, the shoes do not match their own box: do NOT tap this. Tap “Scan again”, put the pair aside and ask Alex or Karon.'] },
    { sel: T('rcn-new-sticker'), hl: 'This sticker belongs to another pair', title: 'The sticker is on the wrong box', points: ['This pair gets a fresh sticker from the roll.', 'Never guess. Not sure? Tap “Scan again”.'] },
  ],
  already: [
    { sel: `${CARD} .rcn-bar`, hl: 'Already counted', title: 'This sticker was counted before', points: ['Nothing was counted now.', 'Usually the same pair was scanned twice.'] },
    { sel: `${CARD} .btn.primary`, hl: 'Scanned twice', title: 'Same pair, scanned twice', points: ['Tap this. Nothing else to do.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'A second pair with this sticker', title: 'A different pair, same sticker number', points: ['Tap this. That pair gets a fresh sticker.'] },
  ],
  already_box: [
    { sel: T('rcn-already-box'), hl: 'The box is a different shoe', title: 'Already counted, with another box', points: ['This sticker was counted before on another shoe.', 'Check: is the right box in your hand?'] },
    { sel: `${CARD} .btn.primary`, hl: 'Scanned twice', title: 'You picked up the wrong box', points: ['Tap this, then scan the right box and its sticker.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'A second pair with this sticker', title: 'It really is another pair', points: ['Tap this and give it a fresh sticker.'] },
  ],
  returned: [
    { sel: `${CARD} .rcn-bar`, hl: 'Our record says sold or shipped', title: 'The pair is in your hand', points: ['Our record says it left. It may have been returned.', 'Orders waiting to ship are pulled off the shelves before the count.'] },
    { sel: T('rcn-returned-yes'), hl: 'Yes — it is back in stock', title: 'It stays on the shelf', points: ['Tap this. It is counted as Returned, same sticker.'] },
    { sel: T('rcn-returned-no'), hl: 'No — an order waiting to ship', title: 'It is an order', points: ['Tap this. It is NOT counted. Leave it where it is.'] },
  ],
  issue: [
    { sel: `${CARD} .rcn-bar`, hl: 'Held for an issue', title: 'Somebody reported a problem', points: ['This pair is on hold until that problem is solved.', 'Look at the pair before you choose.'] },
    { sel: T('rcn-issue-count'), hl: 'Verified — count it', title: 'It is here and it is right', points: ['Tap this. It is counted and stays on hold.'] },
    { sel: T('rcn-issue-aside'), hl: 'Set this pair aside', title: 'You cannot check it now', points: ['Tap this and put the pair apart.', 'It must be decided before the count can close.'] },
    { sel: T('rcn-issue-cancel'), hl: 'Cancel — NOT counted', title: 'It should not be counted', points: ['Tap this.', 'Take the pair off the shelf to Alex or Karon.'] },
  ],
  conflict: [
    { sel: `${CARD} .rcn-bar`, hl: 'One barcode, different shoes', title: 'Our records disagree', points: ['This barcode is saved under more than one style code or size.', 'Read the label on the box: style code and size.'] },
    { sel: T('rcn-conflict-pick'), hl: 'The shoes it is saved as', title: 'Tap the one on the box label', points: ['Tap the button that says the same as the label.', 'If it differs from this pair’s record, the record is corrected. The sticker stays.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Not sure', title: 'Not sure?', points: ['Cancel. Nothing is counted. Ask Alex or Karon.'] },
  ],
  vinfix: [
    { sel: `${CARD} .rcn-bar`, hl: 'We may already have this pair', title: 'A sticker number saved wrong', points: ['We hold this same shoe and size under a sticker number that was saved cut off.', 'It may be this very pair.'] },
    { sel: T('rcn-vinfix-yes'), hl: 'Yes — it is that pair', title: 'The sticker was already on the pair', points: ['Tap this. Its number is corrected and it is counted.'] },
    { sel: T('rcn-vinfix-no'), hl: 'No — a new pair', title: 'You just put this blank sticker on', points: ['Tap this. The pair is added as a new one.'] },
  ],
  gs: [
    { sel: '.rcn-side[data-side="box"]', hl: 'The box (kids’)', title: 'Kids’ (GS) box, saved as men’s', points: ['The box shows the kids’ style code and size.'] },
    { sel: '.rcn-side[data-side="sticker"]', hl: 'Our record (men’s)', title: 'Same pair, written two ways', points: ['This pair was received under the men’s code and size.'] },
    { sel: T('rcn-gs-convert'), hl: 'Convert to kids’ (GS)', title: 'Use the kids’ code', points: ['The record takes the code and size from the box. The sticker stays.'] },
    { sel: T('rcn-gs-keep'), hl: 'Keep as men’s', title: 'Leave it as it is', points: ['Counted. Nothing changes.', 'Ask Alex or Karon which one your team uses.'] },
  ],
  new_sticker: [
    { sel: `${CARD} .rcn-bar`, hl: 'New sticker', title: 'This pair gets a fresh sticker', points: ['The old sticker cannot stay on this pair.'] },
    { sel: `${CARD} .rcn-shoe`, hl: 'The shoe', title: 'Which shoe it is', points: ['Empty? Scan the barcode on the box, or tap Type and enter the style code.', 'Wrong size? Tap “Change size”.'] },
    { sel: `${CARD} .rcn-todo`, hl: 'The three steps', title: 'Put the fresh sticker on', points: ['Peel off or cover the old sticker.', 'Put a fresh sticker from the roll on the box.', 'Scan the fresh sticker. Green = counted.'] },
    { sel: SCAN, hl: 'The scan field', title: 'Scan the fresh sticker here', points: ['The pair is counted the moment it is scanned.'] },
  ],
  blank_unknown: [
    { sel: '.rcn-ask', hl: 'Blank sticker, unknown box', title: 'We do not know which shoe it is', points: ['The barcode is not known to us.'] },
    { sel: '.rcn-tools', hl: 'Type', title: 'Enter the style code', points: ['Tap Type and enter the style code printed on the box label.', 'Then tap the size.'] },
  ],
  blank_size: [
    { sel: `${CARD} .rcn-sizes`, hl: 'The sizes', title: 'Tap the size on the box', points: ['Tap the size printed on the box label.', 'Kids’ or women’s: pick the row first.'] },
  ],
  blank_confirm: [
    { sel: `${CARD} .rcn-shoe`, hl: 'The shoe and size', title: 'Is this the pair?', points: ['Compare with the pair in your hand.'] },
    { sel: T('rcn-old-confirm'), hl: 'This is the pair', title: 'Add it', points: ['Tap this. The pair is added and counted.'] },
  ],
  blank_again: [
    { sel: T('rcn-again'), hl: 'Another pair of the same shoe?', title: 'You just added this barcode', points: ['Less than a minute ago you added a pair with this same barcode.', 'Each pair needs its own box.'] },
    { sel: T('rcn-old-confirm'), hl: 'This is the pair', title: 'It is a second pair', points: ['Tap this to add it.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Cancel', title: 'It was the same box again', points: ['Tap Cancel and bin the sticker you just used on it.'] },
  ],
  aside: [
    { sel: T('rcn-aside'), hl: 'Set aside', title: 'Pairs waiting for a decision', points: ['These were put apart because of an issue.', 'Check the pair, then tap “Verified — count it” or “Not counted”.', 'The count cannot close while one is here.'] },
  ],
  progress: [
    { sel: '.rcn-tiles', hl: 'The totals', title: 'The whole count', points: ['Pairs counted, not scanned yet, added (no sticker), stickers replaced, scans not counted.', 'It updates by itself.'] },
    { sel: 'section[aria-label="By location"]', hl: 'By location', title: 'Pairs at each place', points: ['How many pairs were counted at each location.'] },
    { sel: 'section[aria-label="By person"]', hl: 'By person', title: 'Pairs per counter', points: ['“Checked by eye” above 15% is worth a look.'] },
  ],
  close: [
    { sel: T('rcn-close-preview'), hl: 'What closing takes out', title: 'Read this before you close', points: ['Closing takes every pair nobody scanned out of stock (Probably Sold).', 'Close only when every location is done and nothing is set aside.'] },
    { sel: T('rcn-close-number'), hl: 'The number', title: 'Type the number if asked', points: ['When fewer than 90 in 100 pairs are counted, you must type how many pairs will be taken out.', 'With nothing counted, or a pair still set aside, the count will not close at all.'] },
    { sel: T('rcn-discard-word'), hl: 'Discard', title: 'For a test count only', points: ['Discard throws the count away. It cannot be undone.'] },
  ],
};
/** The walkthrough for a situation: its own steps, else two generic ones built from its text. */
export function recountTour(key) {
  const h = RECOUNT_HELP[key] || RECOUNT_HELP.ready;
  if (TOURS[key]) return TOURS[key].map((s) => ({ title: h.title, ...s }));
  const refusal = h.tone === 'stop' && !['mismatch'].includes(key);
  return [
    { sel: refusal ? TOAST : `${CARD} .rcn-bar`, hl: refusal ? 'The message' : 'This card', title: h.title, points: [h.why] },
    { sel: refusal ? SCAN : `${CARD} .rcn-actions`, hl: refusal ? 'The scan field' : 'The buttons', title: 'What to do', points: h.steps },
  ];
}
