// The "?" guide on the II Export page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `iiExportHelpKey(state)` turns what the screen shows into ONE key,
//   `II_EXPORT_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `iiExportTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ii-export.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only MAKES
// FILES: it changes no pair, and it sends nothing to Intelligent Inventory. One reader: admins.

export const II_EXPORT_HELP = {
  pricing: { tone: 'warn', title: 'The pricing rule is being asked for the pairs with no Global Indicator.',
    why: 'The yellow box counts the style codes that are done. Ten style codes are asked at a time. No file can be downloaded while this runs.',
    steps: ['Wait until the count reaches the end.', 'Press “Stop” to stop after the style codes that are being asked now. The prices found so far are kept.',
      'After a stop, press “Price them by the rule” again for the rest.'],
    tip: 'The prices are held on this page only. Nothing is written to the pairs.' },
  load_error: { tone: 'stop', title: 'The inventory was not loaded.',
    why: 'The red line says why. The list card says “Not loaded.”, and no file can be made.',
    steps: ['Press “Try again” on the red line.', 'If it fails again, check your connection and refresh the page.'] },
  loading: { tone: 'ok', title: 'The page is reading every pair we hold.',
    why: 'It is the whole warehouse in one read, so it can take a moment.',
    steps: ['Wait until the list appears.'] },
  error: { tone: 'stop', title: 'The red line says what went wrong.',
    why: 'It is about the last thing the page tried: reading the list again, asking the pricing rule, or making a file. When it is about a file, no file was made.',
    steps: ['Read the red line.', 'If it says pairs with no Global Indicator have come in, press “Price them by the rule”, then download again.',
      'If it says none of those pairs is still in stock, the pairs you asked for were sold or moved since the list was read. Pick again.',
      'If it says how many style codes were priced, press “Price them by the rule” again for the rest.', '“Try again” on the red line reads the list again.'] },
  markup_bad: { tone: 'stop', title: 'The markup is not a number the page can use.',
    why: 'The red line under the settings says so. Without a markup no price can be worked out, so the list is not shown and no file can be downloaded.',
    steps: ['Type a number from 0 to 200 in “Markup on the Global Indicator (%)”, like 12 or 12.5.', 'The list comes back as soon as the number is right.'] },
  empty: { tone: 'ok', title: 'There is no pair to upload.',
    why: 'The read found no pair that we hold and can sell. Sold, shipped, missing, held, no-box, pre-sold, waitlisted and GOAT-only pairs are never in this list.',
    steps: ['Press “Read again” after pairs have been received.'] },
  waiting: { tone: 'warn', title: 'Some pairs have no Global Indicator. Price them before you download.',
    why: 'The yellow box says how many style codes that is. The download buttons stay grey until the pricing rule has been asked, so that no pair goes up at 0 only because nobody asked.',
    steps: ['Press “Price them by the rule”.', 'Wait until it is done. It asks Alias for each size, so many style codes take a while.',
      'A size the rule has no price for goes into the file at 0. The line of numbers counts those under “with no price”.'],
    tip: 'Nothing is written to the pairs. The prices are held on this page, and kept for this browser tab until it is closed.' },
  left_out: { tone: 'warn', title: 'You are looking at the pairs that are left out of every file.',
    why: 'The size on these pairs is not a shoe size: clothing, socks, or a size typed wrong. While this view is open the tick boxes and the download buttons are grey.',
    steps: ['If a pair is a shoe, fix its size in Inventory. It then joins the list.', 'Set the second box beside the search back to “Everything” to see the shoes and to download.'] },
  no_match: { tone: 'ok', title: 'Nothing matches the search and the view you picked.',
    why: 'Pairs were read, but none fits the words in the search box and the choice in the box beside it together.',
    steps: ['Clear the search box.', 'Set the box beside it to “Everything”.'] },
  per_bad: { tone: 'warn', title: '“Rows on a page” is not a whole number.',
    why: 'The red line under the settings says so. The list shows 1,000 rows a page until it is fixed, and the two downloads that depend on the page size are grey.',
    steps: ['Type a whole number, 1 or more, in “Rows on a page”. We upload in files of 1,000 rows.', 'The buttons that start with “⬇ CSV — selected” and “⬇ CSV — everything” do not depend on the page size.'] },
  done: { tone: 'ok', title: 'The file was made. Nothing in the app changed.',
    why: 'The green line says how many rows and pairs are in the file and at what time in EST the inventory was read for it. It also says when pairs you asked for were left out because they are no longer in stock to sell.',
    steps: ['Find the file in the Downloads folder of your browser.', 'When you downloaded every page as its own file, count the files against the number in the green line, and upload them in order.',
      'Upload the file in Intelligent Inventory yourself. This page sends nothing there.'],
    tip: 'When the browser asks whether this site may download several files, allow it.' },
  selection: { tone: 'ok', title: 'Rows are ticked.',
    why: 'A tick picks the pairs on that row. The ticks are kept while you search, change the page or change the settings.',
    steps: ['Press the button that starts with “⬇ CSV — selected” to download only the ticked pairs.', 'Press “Clear the selection” to untick everything.',
      'The other download buttons take no notice of the ticks.'] },
  ready: { tone: 'ok', title: 'Every pair we can sell, ready to download for Intelligent Inventory.',
    why: 'Each line is one row of the file, with the number of pairs, the price and the cost. The file is in Intelligent Inventory’s own layout, for a bulk upload.',
    steps: ['Check the markup, how the size is written, and the rows on a page.', 'Read the line of numbers. A red 0 in “Unit price” or “Acquisition cost” goes into the file as 0.',
      'To upload in parts, press the button that starts with “⬇ Every page as its own file”. All the files are cut from one reading, so each row is in exactly one of them.',
      'To try a few rows first, tick them and press the button that starts with “⬇ CSV — selected”.', 'Upload the files in Intelligent Inventory yourself. Downloading changes nothing here.'],
    tip: 'Every download reads the inventory again at that moment, so a pair sold since the page was opened is not in the file.' },
};

/**
 * Which text fits the screen. Order: what is running (the pricing rule), then a list that is
 * not there, then errors, then the exact reason nothing is listed, then what has to be done
 * before a download, then the ordinary states.
 *   s = { hasData, error, pricing, markupBad, perBad, every, waiting, viewing, lines, done, picked }
 */
export function iiExportHelpKey(s = {}) {
  if (s.pricing) return 'pricing';
  if (!s.hasData) return s.error ? 'load_error' : 'loading';
  if (s.error) return 'error';
  if (s.markupBad) return 'markup_bad';
  if (!s.every) return 'empty';
  if (s.waiting) return 'waiting';
  if (s.viewing) return 'left_out';
  if (!s.lines) return 'no_match';
  if (s.perBad) return 'per_bad';
  if (s.done) return 'done';
  if (s.picked) return 'selection';
  return 'ready';
}

const P = {
  error: { sel: '[data-testid="iix-error"]', hl: 'The red line', title: 'This line says what went wrong.', points: ['It is about reading the list, asking the pricing rule, or making a file.', '“Try again” reads the list again.'] },
  markupBad: { sel: '[data-testid="iix-markup-bad"]', hl: 'The red line', title: 'The markup has to be a number.', points: ['Type a number from 0 to 200 in the first box above.'] },
  perBad: { sel: '[data-testid="iix-per-bad"]', hl: 'The red line', title: '“Rows on a page” has to be a whole number.', points: ['Type 1 or more in the last box above.'] },
  settings: { sel: '.iix-settings', hl: 'The settings', title: 'These four boxes decide what goes into the file.', points: ['The markup is added to the Global Indicator of each pair to make its price.', '“Size is written” picks how a size is spelled in the file.',
    '“Rows” picks one row for each style code and size, or one row for each pair.', '“Rows on a page” is how many rows one page, and one file of the parts, holds.'] },
  counts: { sel: '.iix-counts', hl: 'The numbers', title: 'These numbers are for every shoe in the list.', points: ['They count the pairs and the rows.', 'Press “with no price” or “with no cost” to see only those rows. They go into the file as 0.',
    'When pairs are left out because their size is not a shoe size, the line says how many. Press that to see them.', '“Read again” reads the inventory once more.'] },
  rule: { sel: '.iix-rule', hl: 'The yellow box', title: 'Pairs with no Global Indicator are priced here.', points: ['“Price them by the rule” asks the pricing rule for each of them.', 'While it runs, the box counts the style codes and shows “Stop”.', 'No file can be downloaded until this is done.'] },
  filters: { sel: '.iix-filters', hl: 'Search and view', title: 'These make the list shorter.', points: ['Type a shoe, a style code, a brand, a size, a location, a shelf or a 1ID number.', 'The second box shows everything, only the rows with no price, with no cost, or with something missing, or the pairs that are left out.',
    'The button that starts with “⬇ CSV — everything” downloads what these two leave in the list.'] },
  actions: { sel: '.iix-actions', hl: 'The downloads', title: 'Each button makes a file. None changes a pair.', points: ['“selected” is the ticked pairs. “this page” is the rows of the page you are on.', '“everything” is every row in the list, in one file.',
    '“Every page as its own file” cuts the whole list into files of one page each, from one reading.', 'A grey button means there is nothing for it to download, something above has to be fixed or priced first, or the page is busy.'] },
  wait: { sel: '[data-testid="iix-wait"]', hl: 'This note', title: 'No file can be downloaded yet.', points: ['The pairs with no Global Indicator have to be priced by the rule first.'] },
  done: { sel: '[data-testid="iix-done"]', hl: 'The green line', title: 'This says what was downloaded.', points: ['It gives the rows, the pairs and the time in EST of the reading.', 'It says when pairs were left out because they are no longer in stock to sell.'] },
  leftout: { sel: '[data-testid="iix-leftout"]', hl: 'This note', title: 'These pairs are in no file.', points: ['Their size is not a shoe size.', 'Fix the size in Inventory and the pair joins the list.'] },
  preview: { sel: '.iix-preview', hl: 'What the file looks like', title: 'This shows the heading and the first rows of the file.', points: ['Press it to open it.', 'It also says what is the same on every row of the file.'] },
  loading: { sel: '[data-testid="iix-loading"]', hl: 'This line', title: 'The list is not here yet.', points: ['“Loading every pair…” means the page is still reading.', '“Not loaded.” means the read failed. Press “Try again” on the red line above.'] },
  empty: { sel: '[data-testid="iix-empty"]', hl: 'This line', title: 'No row is shown.', points: ['The line says why: no pair to upload, nothing that matches, or a markup that has to be fixed.'] },
  pager: { sel: '.iix-pager', hl: 'The pages', title: 'The list is cut into pages.', points: ['“← Previous” and “Next →” move between them.', 'The middle says which rows are on this page.'] },
  table: { sel: '.iix-table', hl: 'The rows', title: 'One line is one row of the file.', points: ['Tick a row to pick its pairs. The box in the heading ticks the whole page.', 'A red word or a red 0 marks something missing: a name, a brand, a style code, a price or a cost.',
    'Under a price, “rule:” says which step of the pricing rule gave it.', 'Under a cost, grey words say when it was taken from another pair of the same UPC or the same shoe and size, or is an average.'] },
};

export function iiExportTour(key) {
  const k = II_EXPORT_HELP[key] ? key : 'ready';
  const lead = { pricing: ['rule'], waiting: ['rule', 'wait'], markup_bad: ['markupBad', 'settings'], per_bad: ['perBad', 'settings'], done: ['done'], left_out: ['leftout', 'filters'],
    no_match: ['filters', 'empty'], selection: ['actions', 'table'], load_error: ['error', 'loading'], loading: ['loading'], error: ['error'], empty: ['empty', 'counts'] }[k] || [];
  const rest = ['error', 'settings', 'markupBad', 'perBad', 'counts', 'rule', 'filters', 'actions', 'wait', 'done', 'leftout', 'preview', 'loading', 'empty', 'pager', 'table'];
  return [...new Set([...lead, ...rest])].map((p) => P[p]);
}
