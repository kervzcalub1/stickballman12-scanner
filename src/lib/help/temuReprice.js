// The "?" guide on the Temu Reprice page (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `temuRepriceHelpKey(state)` turns what the screen shows into ONE key,
//   `TEMU_REPRICE_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `temuRepriceTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/temu-reprice.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22).
// WHAT REACHES A LIVE ACCOUNT FROM THIS PAGE: nothing. It reads two files, looks market prices
// up through our own server, and builds Temu's file filled in. A person uploads that file to
// Temu by hand. No markup percent or price is written here as a fact: the reader is sent to the
// box on the page.

export const TEMU_REPRICE_HELP = {
  file_error: { tone: 'stop', title: 'A file could not be read.',
    why: 'The red line in the file’s box says what is wrong with it, for example that it is not an Excel file.',
    steps: ['Check that Temu’s file is in “Temu pricing template” and the store’s CSV in “Store inventory report”.', 'Choose the right file in that box again. The new file replaces the old one.'] },
  start: { tone: 'ok', title: 'This page fills in Temu’s price recommendations.',
    why: 'Temu recommends a lower base price for each SKU. The page compares that price with today’s market price plus the markup you set, and writes our answer for each SKU in Temu’s own file. Nothing changes on Temu until you upload the file yourself.',
    steps: ['In Temu Seller Center open Pricing health and download the batch template.', 'Put that file in “Temu pricing template”.',
      'Put the store inventory report, the CSV with SKU and Style ID, in “Store inventory report”.', 'The next steps appear when both files are read.'],
    tip: 'Your files are only read. This page sends nothing to Temu.' },
  one_file: { tone: 'ok', title: 'One of the two files is still missing.',
    why: 'The page needs both Temu’s pricing template and the store inventory report to know which shoe each SKU is.',
    steps: ['Put the missing file in its box. A box that shows a line starting with “✓” is done.', 'The next steps appear when both files are read.'] },
  nothing_to_price: { tone: 'warn', title: 'No SKU in this file can be priced.',
    why: 'Both files were read, but every SKU was skipped. The list under the numbers gives the reasons, for example that a variation has no single US size or that the row is already answered in the file.',
    steps: ['Read the reasons under the numbers.', 'Check that the two files are the newest ones.', 'Untick the box that starts with “Only answer Active products” if it is ticked.'] },
  result_blocked: { tone: 'stop', title: 'A file failed its check, so every download is blocked.',
    why: 'Before a download the page checks that each file is Temu’s own file with only our answers added. A line marked “✗” is a check that failed. While one file fails, none of the files of this run is offered.',
    steps: ['Do not upload anything from this run.', 'Choose both files again and build once more.', 'If it fails again, tell a lead which line is marked “✗”. “Download audit report” still works.'] },
  result_nothing: { tone: 'ok', title: 'There is nothing to answer today.',
    why: 'The result says that no SKU can be accepted or countered at this markup today, so no file was made.',
    steps: ['Nothing has to be uploaded to Temu.', 'Read the numbers to see why: a row is left blank, for example, when our price is not lower than today’s base price, or when there is no price data for it.',
      'Press “Download audit report” to save the list of every row and what was decided for it.'] },
  result_parts: { tone: 'warn', title: 'The answers are split over several files.',
    why: 'One Temu file takes a limited number of answered lines, and this run has more. The note in the result says how many files there are. Each file is Temu’s whole template with its share of the answers.',
    steps: ['Press every button that starts with “Download —”, one after the other.', 'Upload each of those files to Temu. An answer is in one file only, so a file you leave out is a set of SKUs that is not answered.',
      'Press “Download audit report” to save the list of every row and what was decided for it.'] },
  result: { tone: 'ok', title: 'Temu’s file is filled in and checked.',
    why: 'The box that starts with “✓ Verified” lists the checks the file passed. Only the answer cells of the answered rows were changed.',
    steps: ['Read the numbers: how many rows are accepted, how many get our price, and how many are left blank.', 'Press the button that starts with “Download —” to save the file.',
      'Press “Download audit report” to save the list of every row and what was decided for it.', 'Upload the file yourself in Temu Seller Center, under Pricing health, where the template came from.'],
    tip: 'A price changes on Temu only when you upload the file there and Temu takes the answer. When you change a file, the markup, the reason or a tick box here, the result is cleared and you build again.' },
  prices_running: { tone: 'ok', title: 'The market prices are being looked up.',
    why: 'The bar in step 2 shows how many are done. Every answer is saved in this browser for today, so nothing is lost when the lookup stops.',
    steps: ['Keep this tab open and wait. Closing the tab pauses the lookup.', 'Press “Pause” to stop for now, and the button under the bar to go on later.',
      'When the bar reads “server busy”, the page waits and then goes on by itself.'] },
  prices_failed: { tone: 'stop', title: 'Some prices could not be looked up.',
    why: 'The red message in step 2 says how many lookups still failed after several tries. The file cannot be built while a price is missing, so a shoe with no answer is never treated as a shoe with no market.',
    steps: ['Press “Retry failed”.', 'If it fails again, wait a few minutes and press it once more.', 'If it keeps failing, tell a lead what the red message says.'] },
  markup_bad: { tone: 'stop', title: 'The markup is not a usable number.',
    why: 'The red line next to the box reads “0 to 100, up to 2 decimals”. “Build Temu file” stays off until the markup is a number like that.',
    steps: ['Type the markup in percent in “Markup over market”.', 'Check the examples next to the box: they show what a market price becomes with that markup.'] },
  prices_needed: { tone: 'ok', title: 'Step 2 needs today’s market prices.',
    why: 'The files are read. The page now looks up today’s market price for every shoe and size. Prices that were looked up today in this browser are reused.',
    steps: ['In step 2 press “Fetch prices”. When some prices are already saved, the button starts with “Resume” instead.', 'Keep this tab open while it runs. Closing the tab pauses it.',
      'Step 3 builds the file only when every price is in.'] },
  ready_to_build: { tone: 'ok', title: 'Every price is in, so Temu’s file can be filled in.',
    why: 'Our price for a shoe is today’s market price plus the markup, rounded up to the cent. Where Temu’s price is at or above ours, the answer is Accept. Where it is under ours, the answer is our own price when the row can take one. A row is left blank when our price is not lower than today’s base price, so no price is ever raised.',
    steps: ['Check the number in “Markup over market”. The page does not remember the one you used last time.',
      'Leave “Propose our price where Temu’s is too low” ticked to counter with our price. When it is ticked, pick the reason Temu is given in the box under it.',
      'Press “Build Temu file”. It makes the file in this browser and sends nothing to Temu.', 'Read the result that appears under the button.'] },
};

/**
 * Which text fits the screen. Order: a file that could not be read, then the files still
 * missing, then a built result (the newest thing on the page), then the price lookup, then
 * what keeps step 3 from building.
 *   s = { fileError, hasTemu, hasInv, jobs, running, failed, pricesDone, markupBad, result,
 *         blocked, nothing, parts }
 */
export function temuRepriceHelpKey(s = {}) {
  if (s.fileError) return 'file_error';
  if (!s.hasTemu && !s.hasInv) return 'start';
  if (!s.hasTemu || !s.hasInv) return 'one_file';
  if (!s.jobs) return 'nothing_to_price';
  if (s.result) return s.blocked ? 'result_blocked' : s.nothing ? 'result_nothing' : s.parts > 1 ? 'result_parts' : 'result';
  if (s.running) return 'prices_running';
  if (s.failed) return 'prices_failed';
  if (s.markupBad) return 'markup_bad';
  return s.pricesDone ? 'ready_to_build' : 'prices_needed';
}

const P = {
  files: { sel: '[data-guide="tr-files"]', hl: 'Step 1 · Files', title: 'The two files go in here.',
    points: ['“Temu pricing template” takes the Excel file from Temu’s Pricing health page.', '“Store inventory report” takes the store’s CSV with SKU and Style ID.',
      'A red line in a box means that file could not be read.', 'When both are read, the numbers show how many SKUs can be priced and how many are skipped, with the reasons.',
      'The box that starts with “Only answer Active products” leaves the SKUs of products that are not active blank.'] },
  prices: { sel: '[data-guide="tr-prices"]', hl: 'Step 2 · Market prices', title: 'This step looks up today’s market prices.',
    points: ['It asks our server for the market price of every shoe and size in the file. It changes nothing on Temu.', 'The bar shows how many are done.',
      'The button under the bar starts, pauses, resumes or retries the lookups.', '“Clear saved prices”, when it is shown, forgets today’s saved prices so that all of them are fetched again.'] },
  answer: { sel: '[data-guide="tr-answer"]', hl: 'Step 3 · Answer Temu', title: 'This step fills in Temu’s file.',
    points: ['“Markup over market” is the percent added on top of the market price.', 'The line next to it shows the multiplier and two examples.',
      '“Propose our price where Temu’s is too low” decides whether a row gets our price or is left blank when Temu’s price is under ours.',
      '“Build Temu file” makes the file in this browser. It is off until every price is in and the markup is a usable number.'] },
  result: { sel: '[data-guide="tr-result"]', hl: 'The result', title: 'This is what the last build did.',
    points: ['The numbers say what was decided for the rows.', 'When a file was made, a box for each file lists the checks it went through.',
      'The download buttons save files on this device. They send nothing to Temu.'] },
};

export function temuRepriceTour(key) {
  const k = TEMU_REPRICE_HELP[key] ? key : 'start';
  const order = k.startsWith('result') ? ['result', 'answer', 'prices', 'files']
    : ['prices_running', 'prices_failed', 'prices_needed'].includes(k) ? ['prices', 'answer', 'files']
    : ['markup_bad', 'ready_to_build'].includes(k) ? ['answer', 'prices', 'files']
    : ['files', 'prices', 'answer'];
  return order.map((p) => P[p]);
}
