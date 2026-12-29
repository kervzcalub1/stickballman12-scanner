// The "?" guide on the Merge duplicates page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `mergeToolsHelpKey(state)` turns what the screen shows into ONE key,
//   `MERGE_TOOLS_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `mergeToolsTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. One reader: the superadmin. Keep it in step with
// docs/context/merge-tools.md AND with mergeSuppliers / mergeBatches in api/_lib/db.js: the
// sentences about what a merge moves are taken from that code.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). NEITHER MERGE HAS AN
// UNDO, here or on any other page, and the texts say so every time a merge is one press away.
// The batch tool's last question is a dialog: it has no key (`closeSignal`).

const NO_UNDO_SUP = 'A supplier merge has no undo. After it, the records of the two names are one pile and the system cannot tell which came from the old name.';
const NO_UNDO_BAT = 'A batch merge has no undo. No page moves the pairs back to the batch they came from.';

export const MERGE_TOOLS_HELP = {
  bat_merge_failed: { tone: 'stop', title: 'The batch merge did not finish.',
    why: 'The red message in the “Merge batches” card says why. The merge is done in several steps, so some boxes or pairs may already be in the batch you keep.',
    steps: ['When the message says the batch was merged by someone else just now, the merge is done: press “Reset”, and open the batch on the Batches page to see its pairs.',
      'Otherwise press “Reset”, pick the same two batches again in the same order, and read “What moves” again. It counts what is still in the batch to merge away.',
      'Then press the merge button again. The second merge moves the rest.', 'If it fails again, stop and tell the developer the two batch codes.'] },
  sup_merge_failed: { tone: 'stop', title: 'The supplier merge did not finish.',
    why: 'The red message in the “Merge suppliers” card says why. The merge is done in several steps, so some batches or purchase orders may already carry the new name.',
    steps: ['Press “Check” again. “What moves” then counts what is still under the old name.', 'Press the merge button again. The second merge moves the rest.', 'If it fails again, stop and tell the developer the two names.'] },
  bat_preview: { tone: 'warn', title: 'Read what moves before you merge the two batches.',
    why: `Nothing has moved yet. “What moves” lists the pairs and the boxes that leave the batch to merge away. ${NO_UNDO_BAT}`,
    steps: ['Check the two batch codes on the line “Merge away” and “Keep”. The first one ends up empty.', 'Read each line under “What moves”, also the line about pairs with no box when there is one.',
      'Press the button that starts with “Merge”. The page asks one more time.', 'Press “Merge them” to do it, or “Cancel” to change nothing.', 'Press “Reset” to pick other batches.'] },
  sup_preview: { tone: 'warn', title: 'Read what moves before you merge the two names.',
    why: `Nothing has moved yet. “What moves” counts the batches and the purchase orders filed under the first name. ${NO_UNDO_SUP}`,
    steps: ['Check that the name in the first box is the one to lose, and the name in the second box is the one to keep.', 'Read “What moves”, and the grey “Left untouched” line when there is one.',
      'Press the button that starts with “Merge”. There is no second question: the merge is done at once.', 'To change nothing, choose another name in a box. The preview goes away.'] },
  bat_refused: { tone: 'stop', title: 'These two batches cannot be merged, or could not be checked.',
    why: 'The red message in the “Merge batches” card says why. Nothing has moved.',
    steps: ['Two batches that are linked to two different purchase orders are refused.', 'Two batches of different kinds are refused.',
      'A batch that was already merged away is refused, and so is keeping a batch that was itself merged away. Keep the batch that took its pairs.', 'Press “Reset” and pick again.'] },
  sup_error: { tone: 'stop', title: 'The two names could not be checked.',
    why: 'The red message in the “Merge suppliers” card says why. Nothing has moved.',
    steps: ['Read the red message.', 'Choose the two names again and press “Check”.', 'When it says “Rate limit exceeded.”, wait a minute first.'] },
  names_failed: { tone: 'stop', title: 'The supplier names were not loaded.',
    why: 'The red message in the “Merge suppliers” card says why. The two boxes are empty, so no supplier can be merged yet.',
    steps: ['Press “↻ Try again”.', 'The “Merge batches” card still works.'] },
  search_failed: { tone: 'stop', title: 'The batch search did not work.',
    why: 'The red message in the “Merge batches” card says why. No result is shown.',
    steps: ['Press “↻ Search again”, or type in the search box again.'] },
  bat_pick_keep: { tone: 'ok', title: 'Now pick the batch to keep.',
    why: 'The batch to merge away is picked: its code is after “Merge away”. The next batch you press is the one that keeps everything.',
    steps: ['Type the code of the batch to keep, or a tracking number of one of its boxes, in the search box.', 'Press that batch in the results. The page then shows “What moves”. Nothing moves yet.',
      'Press the first batch again, or “Reset”, to start over.'] },
  bat_none: { tone: 'ok', title: 'No batch matches the search.',
    why: 'The search looks through receiving batches by batch code and by the tracking number of their boxes.',
    steps: ['Check what you typed.', 'Type the tracking number that is on the parcel instead of the batch code.'] },
  bat_results: { tone: 'ok', title: 'Pick the batch to merge away first.',
    why: 'Each result shows the batch code, the number of items it holds, its status and its tracking number. The page shows 8 results at most.',
    steps: ['Press the batch that must end up empty. It is marked, and its code shows after “Merge away”.', 'Then press the batch to keep.',
      'When a line under the results says only the first 8 are shown, type more of the code or the tracking number.'] },
  bat_done: { tone: 'ok', title: 'The two batches are one now.',
    why: `The green line says how many pairs and boxes moved. The batch that was merged away keeps its code, holds nothing, and points at the batch that was kept. ${NO_UNDO_BAT}`,
    steps: ['Open the kept batch on the Batches page to check its boxes and pairs.', 'Opening the old batch code on the Batches page leads to the kept batch.'] },
  sup_done: { tone: 'ok', title: 'The two names are one now.',
    why: `The green line says how many batches and purchase orders got the new name. ${NO_UNDO_SUP}`,
    steps: ['The old name is no longer in the two boxes.', 'A login that is named like the old name was not changed. A cost preset keeps its own name, and a preset that was linked to the old supplier name is now linked to the kept name.'] },
  ready: { tone: 'ok', title: 'This page folds two records of one real thing into one.',
    why: 'The first card is for one supplier that was typed two ways. The second card is for one delivery that was received as two batches. Both show what would move before anything moves, and neither merge has an undo.',
    steps: ['For a supplier: choose the name to lose in the first box and the name to keep in the second box, then press “Check”.',
      'For batches: type a batch code or a tracking number in “Find a batch”, press the batch to merge away, then the batch to keep.',
      'Read “What moves” every time before you press the merge button.'],
    tip: 'When you are not sure that two records are the same real thing, do not merge them. Ask first.' },
};

/**
 * Which text fits the screen. Order: a merge that failed half-way (most urgent), then the
 * merge the person is about to do (an open preview), then a refused check and reads that
 * failed, then the step of the batch picking, then what a finished merge left on screen.
 *   s = { sup: { namesError, error, preview, done }, bat: { searchError, error, preview, done, source, hits } }
 *   (`bat.hits` is -1 while no search is on screen.)
 */
export function mergeToolsHelpKey(s = {}) {
  const sup = s.sup || {}; const bat = s.bat || {};
  if (bat.error && bat.preview) return 'bat_merge_failed';
  if (sup.error && sup.preview) return 'sup_merge_failed';
  if (bat.preview) return 'bat_preview';
  if (sup.preview) return 'sup_preview';
  if (bat.error) return 'bat_refused';
  if (sup.error) return 'sup_error';
  if (sup.namesError) return 'names_failed';
  if (bat.searchError) return 'search_failed';
  if (bat.source) return 'bat_pick_keep';
  if (bat.hits === 0) return 'bat_none';
  if (bat.hits > 0) return 'bat_results';
  if (bat.done) return 'bat_done';
  if (sup.done) return 'sup_done';
  return 'ready';
}

const SUP = '[data-guide="merge-suppliers"]';
const BAT = '[data-guide="merge-batches"]';
const P = {
  supError: { sel: '[data-testid="mg-sup-error"]', hl: 'The red message', title: 'This message is about the supplier merge.', points: ['It says what was refused or what did not finish.'] },
  namesFailed: { sel: '[data-testid="mg-names-failed"]', hl: 'The red message', title: 'The supplier names could not be read.', points: ['Press “↻ Try again”.'] },
  batError: { sel: '[data-testid="mg-bat-error"]', hl: 'The red message', title: 'This message is about the batch merge.', points: ['It says what was refused or what did not finish.'] },
  searchFailed: { sel: '[data-testid="mg-search-failed"]', hl: 'The red message', title: 'The search could not be done.', points: ['Press “↻ Search again”.'] },
  supCard: { sel: SUP, hl: 'Merge suppliers', title: 'This card joins two spellings of one supplier.',
    points: ['The first box is the name that goes away. The second box is the name that stays.', '“Check” changes nothing. It shows what the merge would move.',
      'The merge writes the kept name on every batch and every purchase order of the old name, and takes the old name out of the supplier list.',
      'A cost preset that was linked to the old supplier name is linked to the kept name.',
      'The supplier’s login is not changed. A cost preset keeps its own name, and a preset that is linked to the old supplier name is linked to the kept name by the merge.', NO_UNDO_SUP] },
  supPreview: { sel: `${SUP} .merge-preview`, hl: 'What moves', title: 'This is what the supplier merge would do.',
    points: ['The first line is the batches under the old name, and the pairs in them.', 'The second line is the purchase orders under the old name.', 'The third line says whether the old name leaves the supplier list.',
      'The grey “Left untouched” line, when it is there, names a login or a preset that carries the old name as its own name. Those names are not changed. A preset that is linked to the old supplier is still moved to the kept name.', 'The button under it does the merge at once, with no second question.', NO_UNDO_SUP] },
  supDone: { sel: `${SUP} .merge-done`, hl: 'The green line', title: 'The supplier merge is done.', points: ['It counts the batches and the purchase orders that got the new name.', 'It goes away when you choose a name again.'] },
  batCard: { sel: BAT, hl: 'Merge batches', title: 'This card joins two batches of one delivery.',
    points: ['Pick the batch to merge away first, then the batch to keep.', 'The boxes of the first batch move to the kept batch and get new box numbers after the boxes already there.',
      'Every pair of the first batch moves to the kept batch. Shipment problems written on the first batch move too.',
      'When only the first batch was linked to a purchase order, the kept batch gets that link.',
      'The first batch is not deleted: it keeps its code, holds nothing, and points at the kept batch.', NO_UNDO_BAT] },
  picked: { sel: '[data-guide="merge-picked"]', hl: 'Merge away and Keep', title: 'These are the two batches you picked.', points: ['The batch after “Merge away” ends up empty.', 'The batch after “Keep” gets the boxes and the pairs.', '“Reset”, when it is shown, clears both.'] },
  hits: { sel: `${BAT} .merge-hits`, hl: 'The results', title: 'These are the batches that match.', points: ['A line shows the batch code, the number of items, the status and the tracking number.', 'Press a batch to pick it. Press the marked batch again to let it go.', 'The page shows 8 batches at most.'] },
  batPreview: { sel: `${BAT} .merge-preview`, hl: 'What moves', title: 'This is what the batch merge would do.',
    points: ['The first line is the pairs that move, and from which batch into which.', 'The second line is the boxes that move.',
      'A third line, when it is there, is about pairs with no box: they join the box with the same tracking number, or become a new box with that tracking number, or stay without a box when the batch has no tracking number.',
      'The button under it opens one last question. “Merge them” does the merge.', NO_UNDO_BAT] },
  batDone: { sel: `${BAT} .merge-done`, hl: 'The green line', title: 'The batch merge is done.', points: ['It counts the pairs and the boxes that moved.', 'It stays until the next check.'] },
};
const ORDER = {
  bat_merge_failed: ['batError', 'picked', 'batPreview'],
  sup_merge_failed: ['supError', 'supPreview'],
  bat_preview: ['batPreview', 'picked', 'batCard'],
  sup_preview: ['supPreview', 'supCard'],
  bat_refused: ['batError', 'picked', 'hits'],
  sup_error: ['supError', 'supCard'],
  names_failed: ['namesFailed', 'batCard'],
  search_failed: ['searchFailed', 'batCard'],
  bat_pick_keep: ['picked', 'hits', 'batCard'],
  bat_none: ['hits', 'batCard'],
  bat_results: ['hits', 'picked', 'batCard'],
  bat_done: ['batDone', 'batCard', 'supCard'],
  sup_done: ['supDone', 'supCard', 'batCard'],
  ready: ['supCard', 'batCard'],
};
export function mergeToolsTour(key) { return (ORDER[key] || ORDER.ready).map((p) => P[p]); }
