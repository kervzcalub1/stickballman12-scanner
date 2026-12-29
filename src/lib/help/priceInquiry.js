// The "?" guide on the PH Price Inquiry page (site-wide guide, docs/context/page-guide.md).
// Shown by src/components/PageGuide.jsx:
//   `priceInquiryHelpKey(state)` turns what the screen shows into ONE key,
//   `PRICE_INQUIRY_HELP[key]` is the text  { tone, title, why, steps: [..], tip? },
//   `priceInquiryTour(key)` is the walkthrough; a step whose part is not on the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/ph-report.md ("Price Inquiry").
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22). This page only LOOKS
// prices up on Alias: nothing on it is saved, and no pair, price or listing is changed. No
// number (markup, fee, price) is written here: the page prints the markup in the column heading.
// One reader: the PH team (a superadmin in the PH workspace sees the same buttons).

export const PRICE_INQUIRY_HELP = {
  lookup_error: { tone: 'stop', title: 'The shoe was not found.',
    why: 'The red message says why, for example that no product was found for this style code, or that the catalogue did not answer in time.',
    steps: ['Check the style code in the box, letter by letter.', 'Press “Look up” again.', 'If the message asks you to slow down, wait a moment before you press again.'] },
  not_configured: { tone: 'stop', title: 'Prices cannot be read from Alias on this server.',
    why: 'The yellow message says that Alias pricing is not set up on the server. No size can be priced until it is.',
    steps: ['Tell an admin what the yellow message says.', 'You do not need to press anything else. Nothing was saved or changed.'] },
  price_error: { tone: 'stop', title: 'The last price request failed.',
    why: 'The red message says why. The sizes of that request were not priced. Sizes already in the table are still the prices Alias gave before.',
    steps: ['If the message asks you to wait, wait a moment.', 'Tap the size again, or press “Price all” to ask for every size that has no price yet.'] },
  start: { tone: 'ok', title: 'Type a style code to see what Alias says the shoe is worth now.',
    why: 'This page only looks prices up. Nothing is saved, and no pair, price or listing is changed.',
    steps: ['Type the style code in the box and press “Look up”.', 'When the shoe appears, tap a size to ask Alias for its prices.'] },
  no_sizes: { tone: 'warn', title: 'This shoe has no list of sizes, so it cannot be priced here.',
    why: 'The page shows the line “No size run on file for this SKU.” The catalogue gave the name of the shoe without a list of sizes.',
    steps: ['Check the style code and press “Look up” again.', 'If the code is right, this page cannot price the shoe.'] },
  pick_size: { tone: 'ok', title: 'The shoe was found. Tap a size to see its prices.',
    why: 'Prices are asked from Alias one size at a time, and only for the sizes you choose.',
    steps: ['Tap one size to ask for its prices.', 'Press “Price all” to ask for every size.', 'Choose “Consigned” or “With You” under “Pricing basis” first if you need the other basis.'],
    tip: 'Each size is one request to Alias. Ask only for the sizes you need.' },
  no_price: { tone: 'warn', title: 'Alias has no price for some of these sizes.',
    why: 'A size whose line is only dashes was asked, and Alias sent back no price for it on this basis. A dash in one column means Alias has no figure for that column.',
    steps: ['Choose the other button under “Pricing basis” to ask on the other basis.', 'Tap the size again to take its line off the table.', 'Do not read a dash as a price of zero.'] },
  ready: { tone: 'ok', title: 'Each line is one size and what Alias says about it now.',
    why: 'The prices were read from Alias when you tapped the size. They are not saved, and they do not change by themselves.',
    steps: ['Read “Lowest ask”, “Highest offer”, “Last sold” and “Global indicator” on the line of the size.',
      'The last column, whose heading starts with “Final”, is the Global indicator plus the markup named in that heading, rounded to a whole dollar.',
      'Tap a size that has a line to take it off the table. Tap it once more to ask Alias again.',
      'Choose the other button under “Pricing basis” to price the same sizes on the other basis.',
      'When every size has a line, the button “Price all” becomes “Clear all”. It empties the table.'],
    tip: 'A refresh of the page asks Alias again for the sizes in the table.' },
};

/**
 * Which text fits the screen. Order: an error first (which one depends on whether a shoe is
 * loaded), then the reason nothing can be priced, then the ordinary states.
 *   s = { product, error, notConfigured, sizes, rows, blank }
 */
export function priceInquiryHelpKey(s = {}) {
  if (s.error && !s.product) return 'lookup_error';
  if (s.notConfigured) return 'not_configured';
  if (s.error) return 'price_error';
  if (!s.product) return 'start';
  if (!s.sizes) return 'no_sizes';
  if (!s.rows) return 'pick_size';
  if (s.blank) return 'no_price';
  return 'ready';
}

const P = {
  error: { sel: '[data-testid="pi-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It is about the last thing you asked for: a shoe, or the prices of some sizes.', 'Nothing was saved or changed.'] },
  notConfigured: { sel: '[data-testid="pi-not-configured"]', hl: 'The yellow message', title: 'This message is about the server.', points: ['Alias pricing is not set up on the server, so no price can be read.', 'An admin has to fix it.'] },
  lookup: { sel: '.pi-lookup', hl: 'The style code box', title: 'This box finds the shoe.', points: ['Type a style code and press “Look up”.', 'A new look-up empties the table of prices.'] },
  product: { sel: '.pi-product', hl: 'The shoe', title: 'This is the shoe the catalogue found.', points: ['Check that the name and the style code are the shoe you mean.'] },
  noSizes: { sel: '[data-testid="pi-no-sizes"]', hl: 'No size run', title: 'This shoe has no list of sizes.', points: ['Without sizes there is nothing to tap, so no price can be asked here.'] },
  basis: { sel: '.pi-basis', hl: 'Pricing basis', title: 'These two buttons choose the basis of the prices.', points: ['“Consigned” is the basis used for daily work.', '“With You” is the pricing for pairs the seller keeps.', 'When you change it, the sizes in the table are asked again on the new basis.', 'The two buttons are off while a size is still being read.'] },
  all: { sel: '.pi-sizes-head', hl: 'Price all', title: 'This button asks for every size at once.', points: ['“Price all” asks Alias for each size that has no line yet, a few at a time.', 'When every size has a line, it becomes “Clear all”, which empties the table.', 'The small number says how many sizes have a line.'] },
  sizes: { sel: '.pi-sizegrid', hl: 'The sizes', title: 'One button is one size.', points: ['Tap a size to ask Alias for its prices.', 'A size with a tick has prices in the table.', 'A size that turned grey after you tapped it was asked, and Alias had no price for it. Its line in the table is only dashes.', 'Tap a size that has a line to take it off the table.'] },
  table: { sel: '.pi-table', hl: 'The prices', title: 'One line is one size.', points: ['“Lowest ask” is the lowest price a seller asks on Alias.', '“Highest offer” is the highest price a buyer offers.', '“Last sold” is the price of the last sale.', '“Global indicator” is the figure Alias gives for the size.', 'The column that starts with “Final” is the Global indicator plus the markup named in its heading, rounded to a whole dollar.', 'A dash means Alias has no figure there.'] },
};

const TOURS = {
  lookup_error: ['error', 'lookup'],
  not_configured: ['notConfigured', 'lookup'],
  price_error: ['error', 'sizes', 'all', 'table'],
  start: ['lookup'],
  no_sizes: ['noSizes', 'product', 'lookup'],
  pick_size: ['sizes', 'all', 'basis', 'product', 'lookup'],
  no_price: ['table', 'sizes', 'basis', 'all'],
  ready: ['table', 'sizes', 'all', 'basis', 'product', 'lookup'],
};

export function priceInquiryTour(key) {
  return (TOURS[PRICE_INQUIRY_HELP[key] ? key : 'ready']).map((p) => P[p]);
}
