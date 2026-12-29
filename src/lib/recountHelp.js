// The "?" guide on the Recount page (owner, 2026-12-22): what the screen is showing RIGHT NOW,
// why, and what to do - in the words of the Recount Guidebook. Pure: `recountHelpKey` turns the
// screen's state into one key, `RECOUNT_HELP` holds the text. Keep both in step with
// docs/context/recount.md and the Guidebook when a card changes.
//   { title, why, steps: [..], tip? }   tone: 'ok' (normal) | 'warn' | 'stop'

// EVERY LINE IS A COMPLETE SENTENCE (owner's rule, 2026-12-22): it says what is true, what to
// tap, what happens to the pair AND to its sticker, and whether the pair goes for listing.
export const RECOUNT_HELP = {
  no_count: { tone: 'warn', title: 'No count is open right now.',
    why: 'An admin has not started the count, or the count was closed.',
    steps: ['There is nothing to scan right now.', 'Ask Alex or Karon when the count starts.'] },
  pick_location: { tone: 'ok', title: 'Pick the place where you are counting.',
    why: 'Every pair you count is saved at the location you pick. Nothing can be scanned until you pick one.',
    steps: ['Tap “Counting at” and pick the place you are standing in.', 'After that, scan a box and its sticker to count a pair.'],
    tip: 'If the location is wrong, every pair you count is saved in the wrong place.' },
  ready: { tone: 'ok', title: 'The page is ready. Scan the barcode on the box.',
    why: 'The count always goes in the same order: first the box, then the sticker. The system checks that they match.',
    steps: ['Scan the barcode on the box.', 'Scan the sticker that is on that same box.', 'A green message means the pair is counted and keeps its sticker. Take the next pair.',
      'If the box has no sticker, put a blank sticker from the roll on it. Then scan the box and the sticker.',
      'If the barcode will not scan, type the style code and tap the size.',
      'If the pair has no barcode or no box, use the switches under “This pair”.'] },
  box_held: { tone: 'ok', title: 'The box is scanned. Now scan the sticker.',
    why: 'The box is waiting for its sticker. Nothing is counted until the sticker is scanned.',
    steps: ['Scan the sticker that is on this same box.', 'If you scanned the wrong box, tap “Skip this box”. That pair is not counted and its sticker is not changed. Then start again.'],
    tip: 'Count one pair at a time: scan a box, then scan its own sticker.' },
  box_unknown: { tone: 'warn', title: 'We do not know this barcode.',
    why: 'This barcode is not in our records or in the catalogue. The system cannot compare it with the sticker.',
    steps: ['You can scan the sticker now. You will then check the pair by eye. Nothing is counted until you answer the card.', 'Or tap “Type the style code instead”. Type the style code from the box label and tap the size. Then scan the sticker.'] },
  typed_size: { tone: 'warn', title: 'You typed a style code. The pair is not counted yet.',
    why: 'The barcode could not be used, so you named the shoe by typing its style code. The system also needs the size.',
    steps: ['Tap the size that is printed on the box label.', 'Then scan the sticker that is on that pair.', 'If you typed the wrong style code, tap “Skip this shoe”. No pair is counted and no sticker is changed. Then type the right code.'] },
  typed_ready: { tone: 'ok', title: 'You entered the shoe and the size. The pair is not counted yet.',
    why: 'You typed the style code and tapped the size. A typed code is not proof, so you will still check the pair by eye after the sticker scan.',
    steps: ['Scan the sticker that is on the pair.', 'If the size is wrong, tap “Change size”.', 'If the shoe is wrong, tap “Skip this shoe” and type the style code again.'] },
  no_barcode_on: { tone: 'warn', title: '“No barcode” is ON for this pair.',
    why: 'You told the system that the box has no barcode, or that the barcode will not scan. The system cannot check this pair for you.',
    steps: ['If you can read the style code on the label, type it first. That helps the system find a wrong sticker.', 'Scan the sticker.', 'Compare the shoe and the size on the screen with the pair in your hand.', 'Tap the button that is true.',
      'If you turned the switch on by mistake, tap “No barcode” again to turn it off.'],
    tip: 'The switch turns itself off after one pair.' },
  no_box_on: { tone: 'warn', title: '“No box” is ON for this pair.',
    why: 'You told the system that the pair in your hand has no box. The pair will be recorded as a No Box pair.',
    steps: ['Scan the barcode on the tongue label inside the shoe.', 'If the tongue barcode is not clear, or there is none, type the style code from the tongue label and tap the size.',
      'Scan the sticker. If the pair has no sticker, use a blank one from the roll.', 'Put the sticker on the LEFT shoe. Do not peel the backing.',
      'If you turned the switch on by mistake, tap “No box” again to turn it off.'],
    tip: 'The switch turns itself off after one pair.' },
  check: { tone: 'warn', title: 'Check this pair by eye.',
    why: 'No barcode proved which shoe this is. A missing barcode, an unknown barcode or a typed style code is not proof. So you must look at the pair yourself.',
    steps: ['Read the shoe name and the size on the card.', 'If the pair in your hand is the same shoe and the same size, tap “Same shoe, same size. Count this pair.” The pair is counted and keeps its sticker.',
      'If it is a different shoe or size, tap “Different shoe or size.” The pair is not counted yet, and it gets a new sticker from the roll.', 'If you are not sure, tap Cancel and ask Alex or Karon.'] },
  mismatch: { tone: 'stop', title: 'The box and the sticker do NOT match.',
    why: 'Our record says this sticker belongs to a different shoe or size than the box you scanned. Either the wrong thing was scanned, or our record is wrong, or the sticker was put on the wrong box.',
    steps: ['Open the box and look at the pair. Compare the pair with the label on the box.',
      'If you scanned the wrong box or the wrong sticker, tap “Scan again”. Nothing changes.',
      'If the pair inside is the same shoe and size as the box label, tap “The box is right. Fix our record.” The system corrects our record by itself. The sticker stays on the pair. You do not replace the sticker. The pair is counted.',
      'If the sticker was put on the wrong box, tap “This sticker belongs to another pair.” The pair is not counted yet. Remove the old sticker, put a new sticker from the roll on the box, and scan the new sticker. The pair is then counted.',
      'If the shoes inside do not match their own box either, tap “Scan again”, put the pair aside and ask Alex or Karon.'],
    tip: 'Never guess. If you are not sure, tap “Scan again” and scan both again.' },
  already: { tone: 'warn', title: 'This sticker was already counted.',
    why: 'This sticker was counted earlier in this count. Usually the same pair was scanned twice. Nothing was counted now.',
    steps: ['If you scanned the same pair twice, tap “Scanned twice. There is nothing to do.” The pair stays counted and keeps its sticker.',
      'If this is a different pair that has the same sticker number, tap the second button. That pair is not counted yet. Remove or cover its old sticker, put a new sticker from the roll on it, and scan the new sticker.'] },
  already_box: { tone: 'warn', title: 'This sticker was already counted, and the box is a different shoe.',
    why: 'The sticker was counted earlier on one shoe. Now you scanned it together with the box of another shoe.',
    steps: ['If you picked up the wrong box, tap “Scanned twice. There is nothing to do.” Nothing changes. Then scan the right box and its sticker.',
      'If this really is another pair with the same sticker number, tap the second button. That pair is not counted yet. Remove or cover its old sticker, put a new sticker from the roll on it, and scan the new sticker.'] },
  returned: { tone: 'warn', title: 'Our record says this pair was sold or shipped.',
    why: 'Our record says this pair left the warehouse, but it is in your hand. It may have been returned and put back on the shelf. Orders that still have to ship are taken off the shelves before the count.',
    steps: ['If the pair stays on the shelf, tap “Yes, the pair stays on the shelf. Count it.” The pair is counted and its status becomes Returned. It keeps the sticker that is on it. You do not need a new sticker.',
      'If the pair is an order that still has to ship, tap “No, it is an order waiting to ship.” The pair is NOT counted. Take it off the shelf and give it to Alex or Karon.'] },
  soldother: { tone: 'stop', title: 'This sticker belongs to a sold pair, and the box is a different shoe.',
    why: 'Our record says the pair with this sticker was sold or shipped. The box in your hand is a different shoe. So this sticker is not the right sticker for this pair.',
    steps: ['Check the order status first. Ask Alex or Karon if you do not know. Do not guess.',
      'If the pair is still an order, tap “This pair is still an order.” It is NOT counted. Do not add a sticker. Take it off the shelf and give it to Alex or Karon to be packed.',
      'If you checked and the pair is NOT an order, tap “I checked: this pair is NOT an order.” The pair stays on the shelf, but it is not counted yet. It needs its own new sticker.',
      'Then peel the old sticker off this box, put a new sticker from the roll on the box, and scan the new sticker. The old sticker number stays with the pair that was sold.'] },
  issue: { tone: 'warn', title: 'This pair is held for an issue.',
    why: 'Somebody reported a problem with this pair earlier. The pair is on hold, so it is not listed for sale. Your answer decides whether it can be listed.',
    steps: ['First look at the pair. Is the problem still there?',
      'If the problem is still there, tap “The issue is still there. Count the pair.” The pair is counted. It stays on hold. It is NOT for listing yet.',
      'If you checked and the problem is gone, tap “I checked: the issue is gone. Count the pair.” The pair is counted and released. It will be submitted for listing. The PH team still closes the case.',
      'If you cannot check it now, tap “I cannot check it now. Set this pair aside.” The pair is not counted yet. Put it apart from the shelf.',
      'If the pair should not be counted, tap “Do not count this pair.” Take the pair off the shelf and give it to Alex or Karon.'],
    tip: 'A pair that is marked “not sellable” stays on hold. The “issue is gone” button is not shown for it.' },
  swap: { tone: 'warn', title: 'Our record says this pair is waiting for a box swap.',
    why: 'A box-swap pair came without its own box. The system does not guess whether the swap was done. Your answer decides whether the pair can be listed.',
    steps: ['Look at the pair and the box. Is the pair inside its own box now?',
      'If yes, tap “Yes, the pair has its own box now. Count it.” The box swap is done. The pair will be submitted for listing. This button only shows when you scanned the barcode on the box.',
      'If no, tap “No, it is still waiting for its box. Count it.” The pair is counted. It stays a box-swap pair. It is NOT for listing yet.',
      'If you are not sure, tap Cancel and ask Alex or Karon.'] },
  conflict: { tone: 'warn', title: 'This barcode is saved as different shoes in our system.',
    why: 'Our own records hold this barcode under more than one style code or size. The system cannot tell which one is right.',
    steps: ['Read the label on the box: the style code and the size.', 'Tap the button that says the same as the label.',
      'If the label is different from our record for this sticker, the system corrects our record. The sticker stays on the pair.', 'If you are not sure, tap “I am not sure. Do not count this pair.” and ask Alex or Karon.'] },
  vinfix: { tone: 'warn', title: 'We may already have this pair in our system.',
    why: 'The sticker looks blank to the system. But we hold this same shoe and size under a sticker number that was saved cut off. It may be this very pair.',
    steps: ['If this sticker was already on the pair before today, tap “Yes, it is that pair. Correct its sticker number.” The system corrects the number, the sticker stays on the pair, and the pair is counted.',
      'If you just put this blank sticker on a pair that had none, tap “No, I just put this sticker on. Add it as a new pair.” The pair is added with this sticker and counted.'] },
  gs: { tone: 'warn', title: 'The box is a kids’ (GS) shoe, and our record says men’s.',
    why: 'This kids’ pair was received under the men’s style code and size. The box still shows the kids’ style code. It is the same pair, written in two ways.',
    steps: ['If your team uses the kids’ code, tap “Convert our record to kids’ (GS). Count the pair.” The system changes our record to the code and size from the box. The sticker stays on the pair, and the pair is counted.',
      'If your team keeps the men’s code, tap “Keep our record as men’s. Count the pair.” The pair is counted and keeps its sticker. Nothing is changed on our record.', 'Ask Alex or Karon which one your team uses. Then always tap the same one.'] },
  new_sticker: { tone: 'warn', title: 'This pair needs a new sticker.',
    why: 'The sticker you scanned cannot stay on this pair. It belongs to another pair, or it is not in our system.',
    steps: ['If the card shows no shoe yet, scan the barcode on the box. If it will not scan, type the style code and tap the size.',
      'Peel off the old sticker, or cover it.', 'Put a new sticker from the roll on the box.', 'Scan the new sticker. The pair is then counted under the new sticker.'],
    tip: 'If the size on the card is wrong, tap “Change size” first.' },
  blank_unknown: { tone: 'warn', title: 'You scanned a blank sticker, and we do not know the shoe.',
    why: 'This pair has no sticker in our system, and its barcode is not known. So the system does not know which shoe it is.',
    steps: ['Scan the barcode on the box again, or type the style code that is printed on the box label.', 'Tap the size that is printed on the box label.',
      'Look at the pair. Then tap “This is the pair. Add it and count it.” The pair is added with this sticker and counted.'] },
  blank_size: { tone: 'warn', title: 'Tap the size that is printed on the box.',
    why: 'The system knows the shoe, but it does not know the size yet.',
    steps: ['Tap the size that is printed on the box label.', 'For kids’ or women’s sizes, pick the row first.', 'Then tap “This is the pair. Add it and count it.”'] },
  blank_confirm: { tone: 'warn', title: 'You scanned a blank sticker. Is this the pair?',
    why: 'This pair had no sticker, so it is not in our system yet. It is only added after you look at it.',
    steps: ['Compare the shoe and the size on the card with the pair in your hand.', 'If they are right, tap “This is the pair. Add it and count it.” The pair is added to our system with this sticker, and it is counted.',
      'If the size is wrong, tap “Change size”. If the shoe is wrong, scan the right box or tap Cancel.'] },
  blank_again: { tone: 'warn', title: 'You added a pair with this same barcode a moment ago.',
    why: 'Less than a minute ago you added a pair with this same barcode. The system checks that one box is not added twice by mistake.',
    steps: ['If this really is a second pair, with its own box, tap “This is the pair. Add it and count it.” The pair is added with this sticker and counted.',
      'If you scanned the same box again, tap Cancel. Then throw away the sticker you just used.'] },
  sticker_first: { tone: 'stop', title: 'You scanned the sticker before the box.',
    why: 'The order is always: first the box, then the sticker. The system needs the box first, so that it can check the sticker.',
    steps: ['The pair was not counted, and its sticker is not changed.', 'Scan the barcode on the box. Then scan the sticker. The pair is counted if they match.', 'If the barcode will not scan, type the style code and tap the size. Then scan the sticker.',
      'If the box has no barcode at all, tap “No barcode” under “This pair” first.'],
    tip: 'If you use the phone camera, point it at ONE barcode only. The camera reads every barcode it can see.' },
  two_boxes: { tone: 'stop', title: 'You scanned two boxes in a row.',
    why: 'A box was waiting for its sticker when you scanned another box.',
    steps: ['Scan the sticker of the FIRST box. That is the box shown on the screen.', 'Or tap “Skip this box” to remove it, and start again.'] },
  partial: { tone: 'stop', title: 'The sticker did not read cleanly.',
    why: 'Only a part of the sticker was read, or the sticker and another barcode were read together.',
    steps: ['Scan the sticker again, by itself.', 'Hold the scanner straight, a little further away.'] },
  not_a_code: { tone: 'stop', title: 'That code is not a box barcode and it is not a sticker. Nothing was counted.',
    why: 'The code you scanned is not a shoe barcode and not one of our stickers.',
    steps: ['Scan the barcode on the box. Then scan the sticker. The pair is counted if they match.'] },
  finish_first: { tone: 'stop', title: 'Finish the pair on the screen first.',
    why: 'A card is waiting for your answer. That pair is not counted until you tap a button. The next scan is not accepted until then.',
    steps: ['Scroll to the card and tap one of its buttons.', 'After that, go on with the next pair.'] },
  not_a_pair: { tone: 'stop', title: 'This sticker is on an empty shoe box.',
    why: 'This sticker belongs to an empty shoe box, not to a pair of shoes. Empty boxes are not part of this count.',
    steps: ['It is not counted.', 'Set it aside and scan the next pair.'] },
  aside: { tone: 'warn', title: 'Pairs are set aside and wait for a decision.',
    why: 'A pair that is held for an issue was set aside. The count cannot close until each one is decided.',
    steps: ['Find the pair that was put apart, and check it. It is not counted until you tap a button in the “Set aside” list.', 'In the “Set aside” list, tap “I checked this pair. Count it.” or “Do not count this pair.”'] },
  progress: { tone: 'ok', title: 'This is the Progress tab.',
    why: 'It shows the whole count. It updates by itself.',
    steps: ['The tiles at the top show the pairs counted, the pairs not scanned yet, the pairs added with no sticker, the stickers replaced, and the scans that were not counted.',
      '“By location” shows the pairs counted at each place.', '“By person” shows the pairs that each counter counted. Review a counter whose “Checked by eye” share is more than 15%.',
      '“Lists (CSV)” at the bottom downloads each list as a file.'] },
  close: { tone: 'warn', title: 'This is the Close tab. It is for admins.',
    why: 'Closing takes every pair that nobody scanned out of stock. Those pairs become Probably Sold. It is the only step that removes stock.',
    steps: ['Close the count only when every location is done and the “Set aside” list is empty.', 'Read the preview and download the not-scanned list first.',
      'If the page asks for a number, type it. Then type CLOSE and press the button. Every pair that was not scanned becomes Probably Sold.', 'If you closed too early, “Undo the close” puts the pairs back.',
      'Discard is only for a test count. A discard cannot be undone.'] },
};

// ONE HELP OBJECT PER READER (2026-12-29, page-guide.md): "Every situation" lists every key of
// the object the guide is given. Only an admin has the “Close the count” tab, so only an admin
// gets its text. Wording and keys only: nothing about the count itself changes here.
const HELP_COUNTER = Object.fromEntries(Object.entries(RECOUNT_HELP).filter(([k]) => k !== 'close'));
/** The texts ONE reader can open: an admin gets all of them, a counter all but the Close tab. */
export const recountHelpFor = (admin) => (admin ? RECOUNT_HELP : HELP_COUNTER);

const LAST_FROM = { recount_no_location: 'pick_location', partial_code: 'partial', recount_answer_first: 'finish_first', recount_finish_card: 'finish_first', recount_box_first: 'sticker_first' };
/** The help key for a refusal decided on the screen (`reason` + its text). */
export function refusalHelpKey(reason, text = '') {
  if (LAST_FROM[reason]) return LAST_FROM[reason];
  if (/already scanned a box/i.test(text)) return 'two_boxes';
  if (/not a box barcode/i.test(text)) return 'not_a_code';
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
    if (RECOUNT_HELP[st.kind]) return st.kind;   // check, mismatch, returned, soldother, issue, swap, conflict, vinfix, gs
  }
  if (s.last && RECOUNT_HELP[s.last]) return s.last;
  if (!s.site) return 'pick_location';
  if (s.heldBox?.typed) return s.heldBox.box?.size ? 'typed_ready' : 'typed_size';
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
    { sel: T('rcn-no-count'), hl: 'No count is open', title: 'There is nothing to scan right now.', points: ['An admin has not started the count, or the count was closed.', 'Ask Alex or Karon when the count starts.'] },
  ],
  pick_location: [
    { sel: 'label.rcn-site', hl: 'Counting at', title: 'Pick the place where you are counting.', points: ['Tap here and pick the place you are standing in.', 'Nothing can be scanned until you pick a place.', 'Every pair you count is saved at this location.'] },
  ],
  ready: [
    { sel: T('recount-where'), hl: 'The place where you are counting', title: 'This is your location.', points: ['Every pair you count is saved at this location.', 'It also shows how many pairs you counted here.', 'If you walk to another place, tap “Change”.'] },
    { sel: T('rcn-step-box'), hl: 'What to scan next', title: 'First the box, then the sticker.', points: ['This line always tells you what to scan next.', 'Scan the barcode on the box. Then scan the sticker that is on that same box.', 'If the box has no sticker, put a blank sticker from the roll on it first.'] },
    { sel: SCAN, hl: 'The scan field', title: 'Your scan goes here.', points: ['Scan with the gun. The code lands here by itself.', 'A green message at the top means the pair is counted. There is no save button.'] },
    { sel: '.rcn-tools', hl: 'Type the style code, and Camera', title: 'There are two other ways to enter a code.', points: ['“Type the style code”: use it when the barcode will not scan, or when the barcode and the style code do not match. Type the style code, press Enter, then tap the size.', '“Camera”: scan with the phone camera. Point it at ONE barcode only.'] },
    { sel: T('rcn-thispair'), hl: 'This pair', title: 'Use these when the pair is different.', points: ['Tap “No barcode” when the box has no barcode. You then check the pair by eye.', 'Tap “No box” when the pair has no box. The sticker then goes on the left shoe.', 'Each switch is for one pair only. It turns itself off.'] },
    { sel: T('rcn-aside'), hl: 'The “Set aside” list', title: 'These pairs wait for a decision.', points: ['These pairs were put apart because of an issue.', 'When a pair has been checked, tap “I checked this pair. Count it.” or “Do not count this pair.”', 'The count cannot close while a pair is in this list.'] },
    { sel: 'section[aria-label="My last scans"]', hl: 'My last scans', title: 'Check your work here.', points: ['This list shows everything you scanned. The newest scan is on top.', 'The orange lines were NOT counted.'] },
  ],
  box_held: [
    { sel: T('rcn-held-box'), hl: 'The box you scanned', title: 'The box is scanned. Now scan the sticker.', points: ['This is the shoe and the size of the box in your hand.', 'Nothing is counted yet.', 'Scan the sticker that is on this same box.'] },
    { sel: T('rcn-skip-box'), hl: 'Skip this box', title: 'Did you scan the wrong box?', points: ['Tap here to remove this box, and start again.'] },
    { sel: T('rcn-no-box'), hl: 'No box', title: 'Did the barcode come from the tongue label?', points: ['If the pair has no box, tap “No box” before you scan the sticker.'] },
  ],
  box_unknown: [
    { sel: T('rcn-held-box'), hl: 'The barcode you scanned', title: 'We do not know this barcode.', points: ['This barcode is not in our records or in the catalogue.', 'You can scan the sticker now. You will then check the pair by eye. Nothing is counted until you answer the card.'] },
    { sel: T('rcn-type-instead'), hl: 'Type the style code instead', title: 'You can also type the style code.', points: ['Tap here. Type the style code from the box label and press Enter.', 'Tap the size. Then scan the sticker.'] },
    { sel: T('rcn-skip-box'), hl: 'Skip this box', title: 'Did you scan the wrong thing?', points: ['Tap here to remove it, and start again.'] },
  ],
  typed_size: [
    { sel: T('rcn-held-typed'), hl: 'The shoe you typed', title: 'You typed a style code. Now tap the size.', points: ['Check that this is the shoe in your hand.', 'Tap the size that is printed on the box label.', 'Then scan the sticker.'] },
    { sel: `${T('rcn-held-typed')} ${T('rcn-skip-box')}`, hl: 'Skip this shoe', title: 'Did you type the wrong style code?', points: ['Tap here to remove it. No pair is counted and no sticker is changed.', 'Then type the right style code.'] },
  ],
  typed_ready: [
    { sel: T('rcn-held-typed'), hl: 'The shoe you entered', title: 'Now scan the sticker that is on the pair.', points: ['You typed the style code and tapped the size. The pair is not counted yet.', 'Scan the sticker that is on the pair.', 'A typed code is not proof. You will still check the pair by eye.'] },
  ],
  no_barcode_on: [
    { sel: T('rcn-nobox-next'), hl: '“No barcode” is ON', title: 'This pair has no barcode.', points: ['If you can read the style code on the label, type it first.', 'Then scan the sticker.', 'You will check the shoe and the size by eye.'] },
    { sel: T('rcn-no-barcode'), hl: 'The switch', title: 'Did you turn it on by mistake?', points: ['Tap the switch again to turn it off.'] },
  ],
  no_box_on: [
    { sel: T('rcn-nobox-pair'), hl: '“No box” is ON', title: 'This pair has no box.', points: ['Scan the barcode on the tongue label inside the shoe. If it is not clear, type the style code from the tongue label and tap the size.', 'Scan the sticker. If the pair has no sticker, use a blank one from the roll.', 'Put the sticker on the LEFT shoe. Do not peel the backing.'] },
    { sel: T('rcn-no-barcode'), hl: 'No barcode', title: 'Is there no code on the tongue at all?', points: ['Tap “No barcode” as well. Then scan the sticker and check the pair by eye.'] },
    { sel: T('rcn-no-box'), hl: 'The switch', title: 'Did you turn it on by mistake?', points: ['Tap the switch again to turn it off.'] },
  ],
  check: [
    { sel: `${CARD} .rcn-shoe`, hl: 'The shoe that this sticker belongs to', title: 'Check this pair by eye.', points: ['No barcode proved which shoe this is. So the system cannot check it for you.', 'Read the name and the size here.', 'Compare them with the pair in your hand.'] },
    { sel: `${CARD} .btn.ok`, hl: 'Same shoe, same size', title: 'The pair is the same.', points: ['Tap this button. The pair is counted. It keeps the sticker that is on it.'] },
    { sel: `${CARD} .btn.danger`, hl: 'Different shoe or size', title: 'The pair is NOT the same.', points: ['Tap this button. The pair is not counted yet.', 'The pair gets a new sticker from the roll.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Cancel', title: 'You are not sure.', points: ['Tap Cancel. Nothing is counted. Put the pair aside and ask Alex or Karon.'] },
  ],
  mismatch: [
    { sel: '.rcn-side[data-side="box"]', hl: 'What the BOX says', title: 'The box and the sticker do NOT match.', points: ['This is the shoe and the size of the box that you scanned.'] },
    { sel: '.rcn-side[data-side="sticker"]', hl: 'What the STICKER says', title: 'This is our record for the sticker.', points: ['Our record says the sticker belongs to the shoe that is shown here.', 'That is a DIFFERENT shoe or size from the box you scanned.', 'Open the box and look at the pair. Which one is right?'] },
    { sel: T('rcn-scan-again'), hl: 'Scan again', title: 'You scanned the wrong thing.', points: ['Tap this button if you scanned the wrong box or the wrong sticker.', 'Nothing changes. Start this pair again.'] },
    { sel: T('rcn-fix-record'), hl: 'The box is right. Fix our record.', title: 'Only if the pair matches its box.', points: ['First open the box. Is the pair inside the SAME shoe and size as the box label?', 'If yes, tap this button. The system corrects our record by itself. The sticker stays on this pair. You do NOT remove the sticker, and you do NOT put on a new one. The pair is counted.', 'If the shoes do not match their own box, do NOT tap this button. Tap “Scan again”, put the pair aside and ask Alex or Karon.'] },
    { sel: T('rcn-new-sticker'), hl: 'This sticker belongs to another pair', title: 'The sticker is on the wrong box.', points: ['Tap this button if the sticker was put on the wrong box.', 'This pair then gets a new sticker from the roll. The old sticker is removed from this box.', 'Never guess. If you are not sure, tap “Scan again”.'] },
  ],
  already: [
    { sel: `${CARD} .rcn-bar`, hl: 'Already counted', title: 'This sticker was already counted.', points: ['Nothing was counted now.', 'Usually the same pair was scanned twice.'] },
    { sel: `${CARD} .btn.primary`, hl: 'Scanned twice', title: 'You scanned the same pair twice.', points: ['Tap this button. There is nothing else to do.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'A second pair has this same sticker number', title: 'It is a different pair with the same sticker number.', points: ['Tap this button. That pair gets a new sticker from the roll.'] },
  ],
  already_box: [
    { sel: T('rcn-already-box'), hl: 'The box is a different shoe', title: 'The sticker was counted before, with another shoe.', points: ['This sticker was counted earlier on another shoe.', 'Check: do you have the right box in your hand?'] },
    { sel: `${CARD} .btn.primary`, hl: 'Scanned twice', title: 'You picked up the wrong box.', points: ['Tap this button. Then scan the right box and its sticker.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'A second pair has this same sticker number', title: 'It really is another pair.', points: ['Tap this button. That pair gets a new sticker from the roll.'] },
  ],
  returned: [
    { sel: `${CARD} .rcn-bar`, hl: 'Our record says sold or shipped', title: 'The pair is in your hand.', points: ['Our record says this pair left the warehouse. It may have been returned.', 'Orders that still have to ship are taken off the shelves before the count.'] },
    { sel: T('rcn-returned-yes'), hl: 'Yes, the pair stays on the shelf', title: 'The pair stays on the shelf.', points: ['Tap this button. The pair is counted, and its status becomes Returned.', 'The pair keeps the sticker that is on it. You do not need a new sticker.'] },
    { sel: T('rcn-returned-no'), hl: 'No, it is an order waiting to ship', title: 'The pair is an order.', points: ['Tap this button. The pair is NOT counted.', 'Take the pair off the shelf and give it to Alex or Karon.'] },
  ],
  soldother: [
    { sel: '.rcn-side[data-side="box"]', hl: 'The box in your hand', title: 'This is the shoe in your hand.', points: ['This is the shoe and the size of the box that you scanned.'] },
    { sel: '.rcn-side[data-side="sticker"]', hl: 'The pair this sticker belongs to', title: 'The sticker belongs to a pair that was sold.', points: ['Our record says the pair with this sticker was sold or shipped.', 'It is a different shoe from the box in your hand. So this sticker is not the right sticker for this pair.', 'Check the order status first. Ask Alex or Karon if you do not know.'] },
    { sel: T('rcn-soldother-order'), hl: 'This pair is still an order', title: 'The pair is still an order.', points: ['Tap this button. The pair is NOT counted.', 'Do not add a sticker. Take the pair off the shelf and give it to Alex or Karon to be packed.'] },
    { sel: T('rcn-soldother-new'), hl: 'I checked: this pair is NOT an order', title: 'The pair is not an order.', points: ['Tap this button only after you checked. The pair stays on the shelf.', 'The pair gets its own new sticker. Peel the old sticker off this box, put a new sticker on the box, and scan the new sticker.', 'The old sticker number stays with the pair that was sold.'] },
  ],
  issue: [
    { sel: `${CARD} .rcn-bar`, hl: 'Held for an issue', title: 'Somebody reported a problem with this pair.', points: ['The pair is on hold, so it is not listed for sale.', 'First look at the pair. Is the problem still there?', 'Your answer decides whether the pair can be listed.'] },
    { sel: T('rcn-issue-count'), hl: 'The issue is still there', title: 'The problem is still there.', points: ['Tap this button. The pair is counted.', 'The pair stays on hold. It is NOT for listing yet.'] },
    { sel: T('rcn-issue-gone'), hl: 'I checked: the issue is gone', title: 'The problem is gone.', points: ['Tap this button only after you checked. The pair is counted and released.', 'The pair will be submitted for listing. The PH team still closes the case.'] },
    { sel: T('rcn-issue-locked'), hl: 'This pair stays on hold', title: 'This pair cannot be released here.', points: ['The pair is marked “not sellable”, or its case is about more than this pair.', 'It stays on hold, even if the problem looks fixed.'] },
    { sel: T('rcn-issue-aside'), hl: 'Set this pair aside', title: 'You cannot check it now.', points: ['Tap this button and put the pair apart from the shelf.', 'The pair is not counted yet. Somebody must decide it before the count can close.'] },
    { sel: T('rcn-issue-cancel'), hl: 'Do not count this pair', title: 'The pair should not be counted.', points: ['Tap this button. The pair is NOT counted.', 'Take the pair off the shelf and give it to Alex or Karon.'] },
  ],
  swap: [
    { sel: `${CARD} .rcn-bar`, hl: 'Waiting for a box swap', title: 'This pair came without its own box.', points: ['Our record says this pair is still waiting for its box.', 'The system does not guess. Look at the pair and the box.', 'Your answer decides whether the pair can be listed.'] },
    { sel: T('rcn-swap-done'), hl: 'Yes, the pair has its own box now', title: 'The box swap is done.', points: ['Tap this button if the pair is inside its own box now.', 'The pair is counted. It will be submitted for listing.'] },
    { sel: T('rcn-swap-wait'), hl: 'No, it is still waiting for its box', title: 'The pair still has no proper box.', points: ['Tap this button. The pair is counted.', 'It stays a box-swap pair. It is NOT for listing yet.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Cancel', title: 'You are not sure.', points: ['Tap Cancel. Nothing is counted. Ask Alex or Karon.', 'To confirm a finished box swap, scan the barcode on its box first.'] },
  ],
  conflict: [
    { sel: `${CARD} .rcn-bar`, hl: 'One barcode, different shoes', title: 'Our own records disagree.', points: ['This barcode is saved under more than one style code or size.', 'Read the label on the box: the style code and the size.'] },
    { sel: T('rcn-conflict-pick'), hl: 'The shoes that this barcode is saved as', title: 'Tap the one that is on the box label.', points: ['Tap the button that says the same as the label.', 'If the label is different from our record, the system corrects our record. The sticker stays on the pair.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'I am not sure', title: 'You are not sure.', points: ['Tap this button. Nothing is counted. Ask Alex or Karon.'] },
  ],
  vinfix: [
    { sel: `${CARD} .rcn-bar`, hl: 'We may already have this pair', title: 'A sticker number was saved wrong.', points: ['We hold this same shoe and size under a sticker number that was saved cut off.', 'It may be this very pair.'] },
    { sel: T('rcn-vinfix-yes'), hl: 'Yes, it is that pair', title: 'The sticker was already on the pair.', points: ['Tap this button. The system corrects the sticker number.', 'The sticker stays on the pair. The pair is counted.'] },
    { sel: T('rcn-vinfix-no'), hl: 'No, I just put this sticker on', title: 'You just put this blank sticker on.', points: ['Tap this button. The pair is added to our system as a new pair.'] },
  ],
  gs: [
    { sel: '.rcn-side[data-side="box"]', hl: 'The box (kids’)', title: 'The box is a kids’ (GS) shoe.', points: ['The box shows the kids’ style code and size.'] },
    { sel: '.rcn-side[data-side="sticker"]', hl: 'Our record (men’s)', title: 'Our record says men’s.', points: ['This pair was received under the men’s style code and size.', 'It is the same pair, written in two ways.'] },
    { sel: T('rcn-gs-convert'), hl: 'Convert our record to kids’ (GS)', title: 'Use the kids’ code.', points: ['Tap this button. The system changes our record to the code and size from the box.', 'The sticker stays on the pair. The pair is counted.'] },
    { sel: T('rcn-gs-keep'), hl: 'Keep our record as men’s', title: 'Leave the record as it is.', points: ['Tap this button. The pair is counted. Nothing is changed.', 'Ask Alex or Karon which one your team uses.'] },
  ],
  new_sticker: [
    { sel: `${CARD} .rcn-bar`, hl: 'A new sticker is needed', title: 'This pair needs a new sticker.', points: ['The sticker you scanned cannot stay on this pair.'] },
    { sel: `${CARD} .rcn-shoe`, hl: 'The shoe', title: 'This is the shoe.', points: ['If it is empty, scan the barcode on the box, or type the style code and tap the size.', 'If the size is wrong, tap “Change size”.'] },
    { sel: `${CARD} .rcn-todo`, hl: 'The three steps', title: 'Put the new sticker on.', points: ['Peel off the old sticker, or cover it.', 'Put a new sticker from the roll on the box.', 'Scan the new sticker. The pair is then counted under the new sticker.'] },
    { sel: SCAN, hl: 'The scan field', title: 'Scan the new sticker here.', points: ['The pair is counted the moment you scan the new sticker.'] },
  ],
  blank_unknown: [
    { sel: '.rcn-ask', hl: 'A blank sticker, and an unknown box', title: 'We do not know which shoe this is.', points: ['You scanned a blank sticker, and the barcode is not known to us.'] },
    { sel: '.rcn-tools', hl: 'Type the style code', title: 'Type the style code.', points: ['Tap “Type the style code”. Type the code that is printed on the box label, then press Enter.', 'Then tap the size.'] },
  ],
  blank_size: [
    { sel: `${CARD} .rcn-sizes`, hl: 'The sizes', title: 'Tap the size that is on the box.', points: ['Tap the size that is printed on the box label.', 'For kids’ or women’s sizes, pick the row first.'] },
  ],
  blank_confirm: [
    { sel: `${CARD} .rcn-shoe`, hl: 'The shoe and the size', title: 'You scanned a blank sticker. Is this the pair?', points: ['This pair had no sticker, so it is not in our system yet.', 'Compare the shoe and the size with the pair in your hand.'] },
    { sel: T('rcn-old-confirm'), hl: 'This is the pair', title: 'Add the pair.', points: ['Tap this button. The pair is added to our system with this sticker, and it is counted.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Cancel', title: 'It is the wrong shoe.', points: ['Tap Cancel. Nothing is added. Throw away the sticker you used.'] },
  ],
  blank_again: [
    { sel: T('rcn-again'), hl: 'The same barcode again', title: 'You added a pair with this barcode a moment ago.', points: ['Less than a minute ago you added a pair with this same barcode.', 'Each pair has its own box. Is this a second pair?'] },
    { sel: T('rcn-old-confirm'), hl: 'This is the pair', title: 'It is a second pair.', points: ['Tap this button. The second pair is added and counted.'] },
    { sel: `${CARD} .btn.ghost`, hl: 'Cancel', title: 'It was the same box again.', points: ['Tap Cancel. Then throw away the sticker you just used on it.'] },
  ],
  aside: [
    { sel: T('rcn-aside'), hl: 'The “Set aside” list', title: 'These pairs wait for a decision.', points: ['These pairs were put apart because of an issue.', 'Check the pair. Then tap “I checked this pair. Count it.” or “Do not count this pair.”', 'The count cannot close while a pair is in this list.'] },
  ],
  progress: [
    { sel: '.rcn-tiles', hl: 'The totals', title: 'This is the whole count.', points: ['The tiles show the pairs counted, the pairs not scanned yet, the pairs added with no sticker, the stickers replaced, and the scans not counted.', 'The numbers update by themselves.'] },
    { sel: 'section[aria-label="By location"]', hl: 'By location', title: 'These are the pairs at each place.', points: ['This table shows how many pairs were counted at each location.'] },
    { sel: 'section[aria-label="By person"]', hl: 'By person', title: 'These are the pairs per counter.', points: ['This table shows the pairs that each counter counted.', 'Review a counter whose “Checked by eye” share is more than 15%.'] },
  ],
  close: [
    { sel: T('rcn-close-preview'), hl: 'What closing takes out', title: 'Read this before you close.', points: ['Closing takes every pair that nobody scanned out of stock. Those pairs become Probably Sold.', 'Close only when every location is done and no pair is set aside.'] },
    { sel: T('rcn-close-number'), hl: 'The number', title: 'Type the number if the page asks for it.', points: ['When fewer than 90 in 100 pairs are counted, you must type how many pairs will be taken out.', 'When nothing is counted, or a pair is still set aside, the count will not close at all.'] },
    { sel: T('rcn-discard-word'), hl: 'Discard', title: 'Discard is only for a test count.', points: ['Discard throws the count away. A discard cannot be undone.'] },
  ],
};
/** The walkthrough for a situation: its own steps, else two generic ones built from its text. */
export function recountTour(key) {
  const h = RECOUNT_HELP[key] || RECOUNT_HELP.ready;
  if (TOURS[key]) return TOURS[key].map((s) => ({ title: h.title, ...s }));
  const refusal = h.tone === 'stop' && !['mismatch', 'soldother'].includes(key);
  return [
    { sel: refusal ? TOAST : `${CARD} .rcn-bar`, hl: refusal ? 'The message' : 'This card', title: h.title, points: [h.why] },
    { sel: refusal ? SCAN : `${CARD} .rcn-actions`, hl: refusal ? 'The scan field' : 'The buttons', title: 'This is what you do.', points: h.steps },
  ];
}
