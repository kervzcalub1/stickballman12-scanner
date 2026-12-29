// The "?" guide on the PH page eBay Reprice, the FILE tool (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx, mounted in src/screens/EbayReprice.jsx:
//   `ebayRepriceHelpKey(state)` turns what the page shows into ONE key,
//   `EBAY_REPRICE_HELP[key]` is the text { tone, title, why, steps: [..], tip? },
//   `ebayRepriceTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ebay-reprice.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). THIS PAGE SENDS NOTHING TO
// eBay: it reads two files, asks OUR server for market prices, and builds a file in the browser.
// The prices change on eBay only when a person uploads that file to eBay. One reader (PH team and
// admins see the same buttons). No percent is written here as a fact: the markup is whatever the
// "Markup over market" box holds.

export const EBAY_REPRICE_HELP = {
  file_error: { tone: 'stop', title: 'A file could not be used.',
    why: 'The red line under the file says why. The steps after step 1 need both files to be read.',
    steps: ['Check that the price file is under “eBay revise-price file” and the inventory report is under “Inventory information report”.', 'Choose the right file again in the box with the red line.'] },
  start: { tone: 'ok', title: 'This page builds a price file for eBay, and sends nothing to eBay.',
    why: 'It reads two files, finds today’s market price of each size, and cuts every price that is above market plus markup. It never raises a price. You upload the finished file to eBay yourself.',
    steps: ['Under “eBay revise-price file”, choose the price file downloaded from eBay Seller Hub.', 'Under “Inventory information report”, choose the store inventory report.',
      'A line that starts with “✓” under a file says it was read. The next steps appear when both files are read.'],
    tip: 'Your two files are only read. They are never changed.' },
  styles_pending: { tone: 'warn', title: 'Some listings need a Style ID from you.',
    why: 'The page could not tell which shoe these listings are, so it cannot look up their market price. No price is fetched until each of them has a Style ID or is skipped.',
    steps: ['Read the “Why” column of each line.', 'Type the Style ID in the box of the line. When choices are shown under the box, you can press one of them.',
      'Or tick the box in the “Skip” column. A skipped listing keeps its prices as they are.', 'Press the button that starts with “Skip all” to skip every listing that is still waiting.',
      'Press “Show me” in step 3 to jump to the first listing that is waiting.'] },
  nothing_to_price: { tone: 'stop', title: 'There is nothing to price in this file.',
    why: 'No size row in the eBay file has both a Style ID and a Start price.',
    steps: ['Check that the right price file was chosen in step 1.', 'When listings are skipped in step 2, untick the ones you want priced.'] },
  pricing: { tone: 'ok', title: 'The page is fetching the market prices.',
    why: 'The bar counts the sizes priced so far. It asks our server, and sends nothing to eBay.',
    steps: ['Keep this tab open until the bar is full.', 'Press “Pause” to stop for now. The prices already fetched are kept, and the button that starts with “Resume” carries on.'] },
  lookups_failed: { tone: 'stop', title: 'Some market prices could not be read.',
    why: 'The red line in step 3 says how many lookups still failed after several tries. The file cannot be built until they are read.',
    steps: ['Press “Retry failed”.', 'If they keep failing, wait a few minutes and press it again.'] },
  prices_todo: { tone: 'warn', title: 'The market prices are not all fetched yet.',
    why: 'Step 3 asks our server for today’s market price of every style and size. The prices are saved in this browser for today, so a reload carries on where it stopped.',
    steps: ['Press “Fetch prices”, or the button that starts with “Resume”.', 'Keep this tab open while it runs.', 'Step 4 can build the file only when every price is fetched.'] },
  markup_bad: { tone: 'stop', title: 'The markup box does not hold a usable number.',
    why: 'The red line under the box says the percent must be from 0 to 100, with two decimals at most. Nothing can be built without it.',
    steps: ['Type a percent from 0 to 100 in “Markup over market”.'] },
  result_blocked: { tone: 'stop', title: 'The check of the new file failed, so it cannot be downloaded.',
    why: 'The page compares the new file with your original before it lets you download it. The box that starts with “✗ Verification FAILED” marks each check with a ✓ or a ✗.',
    steps: ['Do not upload anything to eBay from this run.', 'Choose the two files again in step 1 and build the file once more.', 'If it fails again, tell an admin which check shows a ✗.'] },
  result_dry: { tone: 'ok', title: 'This was a dry run, so no upload file was made.',
    why: 'The numbers show what a real run would do at this markup.',
    steps: ['Press “Download audit report” to save the report of this run.', 'Untick “Dry run — audit report only, no upload file” and press “Build upload file” to make the real file.'] },
  result: { tone: 'ok', title: 'The upload file is built and checked.',
    why: 'The page compared the new file with your original. The box that starts with “✓ Verified” lists each check.',
    steps: ['Read the four numbers: the sizes that were cut, the sizes kept because the market is higher, the sizes kept because the price is equal, and the sizes with no price data.',
      'Press the button that starts with “Download upload file”.', 'Upload that file to eBay yourself. The prices change on eBay only after that upload.', 'Press “Download audit report” to save the report of this run.'],
    tip: 'A listing locked with “Keep price” on the eBay page is not protected here. This page works from your file and does not read those locks.' },
  ready: { tone: 'ok', title: 'Every price is fetched, so the file can be built.',
    why: 'Step 4 cuts every size priced above market plus markup down to it, as a whole dollar. Nothing is raised. The file changes the Start price only and leaves out the Available quantity column.',
    steps: ['Check the percent in “Markup over market”. The grey line under it shows an example.', 'Tick “Dry run — audit report only, no upload file” to see the numbers first, with no upload file.',
      'Press “Build upload file”, or “Run dry run” when the box is ticked. The file is built in this browser, and nothing is sent to eBay.'] },
};

/**
 * Which text fits the page. Order: a file that was refused, then the first step still to do
 * (files → Style IDs → prices), then a markup that cannot be used, then the result of the last
 * build (any change above it clears the result), then the ordinary "ready to build".
 *   s = { fileError, filesRead, pending, canPrice, pricing, lookupsFailed, pricesDone, markupBad,
 *         result: null | { dryRun, verified } }
 */
export function ebayRepriceHelpKey(s = {}) {
  if (s.fileError) return 'file_error';
  if (!s.filesRead) return 'start';
  if (s.pending) return 'styles_pending';
  if (!s.canPrice) return 'nothing_to_price';
  if (s.pricing) return 'pricing';
  if (s.lookupsFailed) return 'lookups_failed';
  if (!s.pricesDone) return 'prices_todo';
  if (s.markupBad) return 'markup_bad';
  if (s.result) return s.result.dryRun ? 'result_dry' : s.result.verified ? 'result' : 'result_blocked';
  return 'ready';
}

const P = {
  bad_file: { sel: '.er-file.bad', hl: 'The file that was refused', title: 'This file could not be used.', points: ['The red line says why.', 'Choose the right file again in this box.'] },
  files: { sel: '.er-files', hl: 'Step 1, the two files', title: 'These two boxes take the two files.', points: ['“eBay revise-price file” is the price file from eBay Seller Hub.', '“Inventory information report” is the store inventory report.', 'The files are only read. They are never changed.', 'This page builds a new file from them. It sends nothing to eBay.'] },
  styles: { sel: '[data-guide="er-styles"]', hl: 'Step 2, Style IDs', title: 'This step matches each listing to a Style ID.', points: ['The numbers at the top say how the listings were matched.', 'When a table is shown, its lines are the listings to check. Type a Style ID, or tick the box in the “Skip” column.', 'A skipped listing keeps its prices as they are.'] },
  waiting: { sel: '.er-waiting', hl: 'Step 3 is waiting', title: 'The market prices cannot be fetched yet.', points: ['The card says what it is waiting for.', 'When “Show me” is shown, it jumps to the first listing that needs a Style ID.'] },
  prices: { sel: '.er-step:has(> .er-stats.mt)', hl: 'Step 3, Market prices', title: 'This step fetches today’s market prices.', points: ['The bar counts the sizes priced so far.', 'The button under it starts, pauses or carries on the fetch. Nothing is sent to eBay.',
    'When “Clear saved prices” is shown, it forgets the prices saved in this browser for today, so that all of them are fetched again.'] },
  run: { sel: '[data-guide="er-run"]', hl: 'Step 4, Reprice', title: 'This step builds the file.', points: ['“Markup over market” is the percent added on top of the market price. It is not remembered between visits.', 'The button builds the file in this browser. Nothing is sent to eBay.',
    'With “Dry run — audit report only, no upload file” ticked, only the report is made.'] },
  result: { sel: '.er-result', hl: 'The result', title: 'This is the result of the last build.', points: ['The numbers count the sizes that were cut and the sizes that were kept.', 'When a box of checks is shown, every check must have a ✓ before the upload file can be downloaded.', '“Download audit report” saves the report of this run.', 'When an upload file can be downloaded, you upload it to eBay yourself. The prices change on eBay only after that.'] },
};

export function ebayRepriceTour(key) {
  const k = EBAY_REPRICE_HELP[key] ? key : 'start';
  const order = k === 'file_error' ? ['bad_file', 'files']
    : k === 'start' ? ['files']
      : k === 'styles_pending' ? ['styles', 'waiting', 'files']
        : k === 'nothing_to_price' ? ['waiting', 'styles', 'files']
          : k.startsWith('result') ? ['result', 'run', 'prices']
            : k === 'markup_bad' || k === 'ready' ? ['run', 'prices', 'styles', 'files']
              : ['prices', 'run', 'styles', 'files'];
  return order.map((p) => P[p]);
}
