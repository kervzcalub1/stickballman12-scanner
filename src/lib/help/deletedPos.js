// The "?" guide on the Deleted POs page (site-wide guide, docs/context/page-guide.md). Shown
// by src/components/PageGuide.jsx:
//   `deletedPosHelpKey(state)` turns what the screen shows into ONE key,
//   `DELETED_POS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `deletedPosTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/purchase-orders.md
// ("Deleted POs — the archive") and with restoreDeletedPo in api/_lib/db.js.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). The page is opened
// from Purchase Orders on the PH side, by the PH team and admins. A button that is not on
// every order (“⬇ Labels PDF”, “↩ Restore”, “Open …”) is always named with "when it is shown".
// The Restore question is a dialog: it has no key (`closeSignal`).

export const DELETED_POS_HELP = {
  load_error: { tone: 'stop', title: 'The list was not loaded.',
    why: 'The red message says why. When orders are still shown under it, they are from the last read that worked and may be out of date.',
    steps: ['Press “↻ Try again”.', 'If it fails again, check the connection of this device and press it once more.'] },
  loading: { tone: 'ok', title: 'The page is loading the deleted orders.',
    why: 'It reads the purchase orders that were deleted, the newest first.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'The last step was refused.',
    why: 'The red message says what was not done: a labels file that was not downloaded, or an order that was not restored.',
    steps: ['When it says the order was already restored, somebody else restored it first. Look for the green “Restored” label on its line.',
      'When it says the order exists again, an order with that number is on Purchase Orders now, so this one cannot be put back over it.',
      'When it says no labels file was uploaded, there is no file to download for that order.', 'Otherwise do the step again. The message stays until the next download or restore.'] },
  open_failed: { tone: 'stop', title: 'This order was not opened.',
    why: 'The red line inside the order says why. Its boxes, manifest and comments could not be read.',
    steps: ['Press “↻ Try again” inside the order.', 'Press the order’s line to close it.'] },
  restored: { tone: 'ok', title: 'The order is back on Purchase Orders.',
    why: 'The green message names the order that was restored. It has its old number, labels, boxes, manifest and comments again. Its line stays in this list with the “Restored” label.',
    steps: ['Open its line and press the button that starts with “Open”, when it is shown, to go to the order.', 'A buying request that was linked to the order before it was deleted is not linked again by the restore.',
      'The green message stays until the next restore.'] },
  empty: { tone: 'ok', title: 'No purchase order has been deleted.',
    why: 'The archive holds nothing. An order shows here from the moment it is deleted.',
    steps: ['Press “← All purchase orders” to go back.'] },
  empty_search: { tone: 'ok', title: 'Nothing matches the search.',
    why: 'No deleted order in the list has the words you typed.',
    steps: ['Clear the search box.', 'The search reads the PO code, the supplier, the tag, who created the order, who deleted it and the reason.'] },
  open_loading: { tone: 'ok', title: 'The order is opening.',
    why: 'The page is reading everything the order had when it was deleted.',
    steps: ['Wait until its boxes and manifest appear.'] },
  open_recovered: { tone: 'warn', title: 'This order was deleted before the archive existed.',
    why: 'An order with the “Recovered” label was rebuilt from what survived. The box “What survived” says what is known about it. Its boxes and manifest were not kept, so it cannot be restored.',
    steps: ['Read “What survived”. It may name the order it was most likely raised again as.', 'Press “⬇ Labels PDF”, when it is shown, to save its labels file.', 'To have the order again, raise a new purchase order from that labels file.'] },
  open_restored: { tone: 'ok', title: 'This order was restored.',
    why: 'Its line says who restored it and when. What you see here is the order as it was when it was deleted, not as it is now.',
    steps: ['Press the button that starts with “Open”, when it is shown, to see the order as it is now.', 'An order that was restored cannot be restored a second time from this line.'] },
  open: { tone: 'ok', title: 'This is the order as it was when it was deleted.',
    why: 'The open order shows its facts, its boxes with their tracking numbers, its manifest and its comments, frozen at the moment it was deleted.',
    steps: ['Read who deleted it, when and why on its line.', 'Press “⬇ Labels PDF”, when it is shown, to save the labels file. An order with several files gives them as one PDF.',
      'Press “↩ Restore”, when it is shown, to put the order back. The page asks first.',
      'After the restore the order is on Purchase Orders again with the same number, labels, boxes, manifest and comments.', 'Press the order’s line again to close it.'],
    tip: 'A restore is refused when an order with the same number exists again, and when the order was already restored.' },
  capped: { tone: 'warn', title: 'This list shows up to 300 deleted orders.',
    why: 'The page reads 300 deleted orders at most, the newest first. Older ones may be missing. The search and the CSV cover only the orders that are shown.',
    steps: ['Type in the search box to look through the orders that are shown.', 'Tell the developer when you need an older deleted order that is not in the list.'] },
  ready: { tone: 'ok', title: 'Each line is one purchase order that was deleted.',
    why: 'A deleted order is not lost: it is kept here whole, with who created it, who deleted it, when and why. The newest is at the top.',
    steps: ['Press a line to open the order and see its boxes, manifest and comments.', 'Type in the search box to find an order by its PO code, supplier, tag, a name or the reason.',
      'Press “⬇ CSV” to save the lines that are shown as a file.', 'Open an order and press “↩ Restore”, when it is shown, to put it back on Purchase Orders.', 'Press “← All purchase orders” to go back.'],
    tip: 'Times on this page are in EST. A line with “Recovered” is an order deleted before the archive existed, and a line with “Restored” was put back already.' },
};

/**
 * Which text fits the screen. Order: the list itself, a refused step, an order that did not
 * open, why the list is empty, the order that is open, then the notes about the list.
 *   s = { loaded, loadError, error, restored, all, rows, capped,
 *         open: '' | 'loading' | 'failed' | 'recovered' | 'restored' | 'archived' }
 */
export function deletedPosHelpKey(s = {}) {
  if (s.loadError) return 'load_error';
  if (!s.loaded) return 'loading';
  if (s.error) return 'error';
  if (s.open === 'failed') return 'open_failed';
  if (!s.all) return 'empty';
  if (!s.rows) return 'empty_search';
  if (s.open === 'loading') return 'open_loading';
  if (s.open === 'recovered') return 'open_recovered';
  if (s.open === 'restored') return 'open_restored';
  if (s.open === 'archived') return 'open';
  if (s.restored) return 'restored';
  if (s.capped) return 'capped';
  return 'ready';
}

const P = {
  failed: { sel: '[data-testid="dp-load-failed"]', hl: 'The red message', title: 'The list could not be read.', points: ['Press “↻ Try again” to read it once more.'] },
  loading: { sel: '[data-testid="dp-loading"]', hl: 'Loading…', title: 'The deleted orders are being read.', points: ['Wait until the list appears.'] },
  error: { sel: '[data-testid="dp-error"]', hl: 'The red message', title: 'This message says what was not done.', points: ['It is about a labels file or a restore.', 'It stays until the next download or restore.'] },
  msg: { sel: '[data-testid="dp-msg"]', hl: 'The green message', title: 'An order was restored.', points: ['It names the order that is back on Purchase Orders.'] },
  capped: { sel: '[data-testid="dp-capped"]', hl: 'The yellow note', title: 'The list holds 300 orders at most.', points: ['Older deleted orders may be missing from it.'] },
  tools: { sel: '.dpo-tools', hl: 'Search and CSV', title: 'These find an order and save the list.',
    points: ['The search reads the PO code, the supplier, the tag, who created the order, who deleted it and the reason.', '“⬇ CSV” saves the lines that are shown. It is grey when no line is shown.'] },
  empty: { sel: '[data-testid="dp-empty"]', hl: 'The empty list', title: 'No order is shown.', points: ['The line says whether the archive is empty or the search found nothing.'] },
  row: { sel: '.dpo-head', hl: 'One deleted order', title: 'A line is one deleted purchase order.',
    points: ['It shows the PO code, the supplier and the tag, then the number of boxes and pairs and the status it had.', 'Under that it says who created it, who deleted it, when in EST, and the reason when one was given.',
      '“Recovered” marks an order deleted before the archive existed. “Restored” marks an order that was put back.', 'Press the line to open or close the order.'] },
  detailFailed: { sel: '[data-testid="dp-detail-failed"]', hl: 'The red line', title: 'The order could not be read.', points: ['Press “↻ Try again”.'] },
  acts: { sel: '.dpo-acts', hl: 'The buttons of the order', title: 'These act on the open order.',
    points: ['“⬇ Labels PDF” is shown when the order had a labels file. It saves that file.', '“↩ Restore” is shown on an order that was archived whole and not restored yet. It asks first, then puts the order back.',
      'The button that starts with “Open” is shown on a restored order. It goes to that order.', 'When no button is shown, there is nothing to download or restore for this order.'] },
  rec: { sel: '.dpo-rec', hl: 'What survived', title: 'This is all that is known about a recovered order.', points: ['It can name the order it was most likely raised again as, and what was written on its labels.', 'A recovered order has no boxes or manifest to put back.'] },
  body: { sel: '.dpo-body', hl: 'The open order', title: 'This is the order as it was when it was deleted.',
    points: ['When they were kept, the facts come first: the purchase date, the kind of order, who raised it and the labels file.', 'Then come the boxes with their tracking numbers, the manifest and the comments, when the order had any.', 'Nothing here can be edited.'] },
};
const ORDER = {
  load_error: ['failed', 'row'],
  loading: ['loading'],
  error: ['error', 'acts', 'row'],
  open_failed: ['detailFailed', 'row'],
  restored: ['msg', 'row', 'tools'],
  empty: ['empty'],
  empty_search: ['tools', 'empty'],
  open_loading: ['row'],
  open_recovered: ['rec', 'acts', 'row'],
  open_restored: ['acts', 'body', 'row'],
  open: ['acts', 'body', 'row', 'tools'],
  capped: ['capped', 'tools', 'row'],
  ready: ['row', 'tools', 'capped', 'msg'],
};
export function deletedPosTour(key) { return (ORDER[key] || ORDER.ready).map((p) => P[p]); }
