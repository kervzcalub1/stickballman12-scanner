// The "?" guide on the 1ID Stickers page (site-wide guide, docs/context/page-guide.md). Shown
// by src/components/PageGuide.jsx:
//   `vinStockHelpKey(state)` turns what the screen shows into ONE key,
//   `VIN_STOCK_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `vinStockTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/vin-stock.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22): what is true, what to
// press, and what happens to the stickers. tone: 'ok' | 'warn' | 'stop'.

export const VIN_STOCK_HELP = {
  loading: { tone: 'ok', title: 'The page is loading.',
    why: 'The page is reading how many stickers are left and the print runs.',
    steps: ['Wait a moment. The numbers appear by themselves.'] },
  load_error: { tone: 'stop', title: 'The sticker counts could not be loaded.',
    why: 'The red message says why. Without the counts the page cannot say how many stickers are left, so “Mint & print” is grey.',
    steps: ['Press “Try again”.', 'If the message comes back, check the connection of this device.', 'Do not mint new stickers from another device just because this page is empty. Stickers may already be waiting.'] },
  error: { tone: 'stop', title: 'The page shows a red message.',
    why: 'Something you pressed did not work, or its answer did not arrive. The red message says which.',
    steps: ['Read the red message.', 'If it says no answer came back after “Mint & print”, the stickers may have been minted without printing. Look at the top line under “Print runs”. If a new run is there, press “Reprint” on it. Do not mint again.',
      'If it says to choose a whole number from 1 to 2000, change the number in the box.', 'If it says every sticker in a run is used or voided, that run has nothing left to print.'] },
  stranded: { tone: 'warn', title: 'The newest run has not been used at all.',
    why: 'A run was minted a short time ago and not one of its stickers is on a pair. That usually means the labels never came out of the printer.',
    steps: ['If the labels did not print, press “Print run … again” in the yellow box. It prints the same numbers.', 'Do not press “Mint & print” for that. New numbers would leave this run as a gap that can never be used.',
      'If the labels did print and are waiting at a bench, you can leave this box alone. It goes away by itself.', 'When you press “Mint & print” while this box is shown, the page asks you to confirm first.'] },
  low: { tone: 'warn', title: 'Fewer than 200 unused stickers are left.',
    why: 'The stack can run out in the middle of a shift, and receiving with stickers stops when it does.',
    steps: ['Pick how many to print: 100, 250, 500 or 1000, or type a number up to 2000.', 'Press “Mint & print”. Each sticker gets its own number at once, and the print window opens.', 'Put the printed stack at the bench.'] },
  empty: { tone: 'ok', title: 'No stickers have been minted yet.',
    why: 'Pre-printed 1ID stickers let the team receive pairs without a label printer at the bench.',
    steps: ['Pick how many to print and press “Mint & print”.', 'Each sticker gets its own number at once, and the print window opens.', 'A person turns the stickers on for themselves under Preferences on the Receiving page.'] },
  ready: { tone: 'ok', title: 'Print blank 1ID stickers, and see how many are left.',
    why: 'The three numbers are the stickers that are unused, on a pair, and voided.',
    steps: ['To print more, pick how many and press “Mint & print”. Each sticker gets its own number at once, and the print window opens.',
      'To print a run again, press “Reprint” on its line. Only the stickers of that run that are still unused are printed.',
      'To void a sticker that is torn, lost or misprinted, type or scan its number in the box under “Void a sticker” and press “Void”. The page asks you to confirm. A voided sticker can never be put on a pair, and this cannot be undone.',
      'A sticker that is already on a pair cannot be voided here.'],
    tip: 'A number is never used twice. Gaps in the numbers are fine.' },
};

/**
 * Which text fits the screen. Order: loading, then counts that cannot be read, then a red
 * message from something pressed, then the run that never printed, then low stock.
 *   s = { loading, hasSummary, error, stranded, low, runs }
 */
export function vinStockHelpKey(s = {}) {
  if (!s.hasSummary) return s.loading ? 'loading' : 'load_error';
  if (s.error) return 'error';
  if (s.stranded) return 'stranded';
  if (s.low) return s.runs ? 'low' : 'empty';
  return 'ready';
}

const T = (id) => `[data-testid="${id}"]`;
const P = {
  loadError: { sel: T('vs-load-error'), hl: 'The counts did not load', title: 'The page could not read the sticker counts.', points: ['Press “Try again”.'] },
  error: { sel: '.app .error.mt', hl: 'The red message', title: 'Something you pressed did not work.', points: ['The message says why and what to do.'] },
  counts: { sel: T('vs-counts'), hl: 'The three numbers', title: 'These numbers count the stickers.', points: ['The large number is the unused stickers that are ready to stick.', 'The second number is the stickers that are on a pair.', 'The third number is the stickers that were voided.'] },
  stranded: { sel: '.vs-stranded', hl: 'A run that was not used', title: 'This run was minted and none of it is on a pair.', points: ['If its labels never printed, press the button here to print the same numbers again.'] },
  mint: { sel: '.vs-mint', hl: 'Print more', title: 'These buttons mint and print new stickers.', points: ['Press 100, 250, 500 or 1000, or type a whole number from 1 to 2000.', '“Mint & print” gives each sticker its own number and opens the print window.', 'A minted number is used up, even when its label is never printed.'] },
  runs: { sel: '.inv-table', hl: 'Print runs', title: 'One line is one print run.', points: ['It shows when it was printed in EST, by whom, its first and last number, and how many stickers are still unused.', '“Reprint” prints the unused stickers of that run again. It is grey when none is left.'] },
  voidBox: { sel: '.vs-void', hl: 'Void a sticker', title: 'This box voids stickers that must not be used.', points: ['Type or scan one number or several, with a space between them.', '“Void” asks you to confirm. A voided sticker can never be put on a pair.', 'A sticker that is on a pair, already voided, or not one of ours is left as it is, and the page says so.'] },
};
const ORDER = ['loadError', 'error', 'stranded', 'counts', 'mint', 'runs', 'voidBox'];

export function vinStockTour(key) {
  const k = VIN_STOCK_HELP[key] ? key : 'ready';
  const first = k === 'low' || k === 'empty' ? ['mint'] : [];
  return [...first, ...ORDER.filter((p) => !first.includes(p))].map((p) => P[p]);
}
