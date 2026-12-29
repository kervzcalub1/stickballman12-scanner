// The "?" guide on the Payout Calculator (site-wide guide, docs/context/page-guide.md). Shown by
// src/components/PageGuide.jsx:
//   `payoutHelpKey(state)` turns what the screen shows into ONE key,
//   `PAYOUT_HELP[key]` / `PAYOUT_SUPPLIER_HELP[key]` is the text { tone, title, why, steps, tip? },
//   `payoutTour(key)` / `payoutSupplierTour(key)` is the walkthrough; a step whose part is not on
//   the screen is skipped.
// Pure: no React, no server. Keep it in step with docs/context/payout-calculator.md.
//
// EVERY LINE IS A COMPLETE SENTENCE (owner's general rule, 2026-12-22), in the words the screen
// itself uses: “Buy”, “Watch”, “Pass”, “Shelf price”, “Final cost”. No number, fee or percentage
// is stated here: the screen shows the ones in force.
//
// TWO READERS, TWO OBJECTS. “Every situation” lists every key of the object handed to the mount,
// so a SUPPLIER gets an object of their own: no staff button (“Manage”, “Change criteria”), no
// staff page, no privilege name, nothing about what we hold in stock.
//
// The page saves nothing: it never changes a pair, an order or inventory.

const build = (sup) => {
  const team = sup ? 'the Stickballman12 team' : 'an admin';
  const stackLabel = sup ? '“Your cost stack”' : '“Supplier”';
  const CLEAR = '“Clear” empties the shoe and its size, the “Shelf price”, the “Coupon”, the “Tip”, the “Shipping”, the “Sale price” and “Fee” boxes and the “Markup” boxes. It also sets “Markup” to “Off”, clears the choice under “How often does it sell?”, takes the mark off ' + (sup ? 'your name' : 'the supplier name') + '';
  const H = {
    camera: { tone: 'ok', title: 'The camera is open.',
      why: 'The camera reads the barcode on the shoe box.',
      steps: ['Hold the barcode on the box inside the frame.', 'When the barcode is read, the camera closes and the page looks the shoe up.', 'Press “Close camera” to stop.'] },
    looking: { tone: 'ok', title: 'The page is looking the shoe up.',
      why: 'It asks the catalogue for the shoe. When a box barcode names the size, it reads the prices of that size too.',
      steps: ['Wait until the button says “Look up” again.'] },
    pricing: { tone: 'ok', title: 'The page is reading the market for the size.',
      why: 'It asks for the live prices of the size you picked, and for how often that size sells.',
      steps: ['Wait until the read is finished.',
        'When you tapped a size, each “Sale price” box then takes the lowest ask of its platform, when there is one.',
        'When you pressed “Try again” in the box “Market sales”, only the sales are read again. The prices on the screen stay as they are.'] },
    error: { tone: 'stop', title: 'The red message says what went wrong.',
      why: 'A shoe was not found, the market was not read, or a scan arrived while this guide was open.',
      steps: ['When no shoe was found for a barcode, type the style code from the box label and press “Look up”.',
        'When the message says the prices of a size were not read, tap the size again. The two “Sale price” boxes were emptied, so no older price is used for this size.',
        'When the message asks you to wait a moment, wait and then try again.',
        'When the message says the scan was not taken, scan the box again.',
        'You can always type a sale price yourself under “Expected payouts”.'] },
    markup_moved: { tone: 'warn', title: 'The markup changed this call.',
      why: 'The switch “Markup” is on, so the call is made on your marked-up prices. At the market price the call is a different one.',
      steps: ['Read the box “Markup changed this call”. It says what the call is at the market price.', 'A markup is a price you hope to get. Nobody has offered it yet.', 'Press “Off” next to “Markup” to see the call at the market price.'] },
    criteria_wait: { tone: 'warn', title: 'The purchasing criteria have not been read yet.',
      why: 'The line under the call says “(Loading the saved criteria…)”. Until they are read, a pair that would be a “Buy” shows “Watch”.',
      steps: ['Wait. The page tries to read them again by itself.', 'Read the call again once that line no longer says it is loading.'] },
    sales_unread: { tone: 'warn', title: 'The market sales of this size were not read.',
      why: 'The box “Market sales” says they could not be read from Alias just now. When the purchasing criteria ask for market sales, a pair cannot be a “Buy” until they are read.',
      steps: ['Press “Try again” in that box. Only the sales are read again, and the prices on the screen stay.', 'Until the sales are read, a “Watch” here is not decided yet.'] },
    call_buy: { tone: 'ok', title: 'The call is “Buy”.',
      why: 'At the cost and the sale prices on the screen, the pair meets every purchasing criterion listed under the call.',
      steps: ['Check “Final cost” and the “Sale price” boxes first. The call is only as right as those numbers.',
        'Read the lines with ✓ under the call. Each one is a criterion the pair met.',
        'When the line “Suggested buy” shows a number of pairs, that is how many pairs of the picked size the page suggests.',
        'Nothing is saved. Press “Clear” before the next pair.'] },
    call_watch: { tone: 'warn', title: 'The call is “Watch”.',
      why: 'The pair meets some of the purchasing criteria and not all of them, or one of them could not be checked. A “Watch” is not the green light.',
      steps: ['Read the lines under the call. ✓ is met, ✕ is not met, and ? could not be checked.',
        'When the line about market sales says “not checked — pick a size”, look the shoe up and tap the size.',
        'Read the sentence under the numbers. It says more about the deal.',
        'Check “Final cost” and the “Sale price” boxes. A wrong number there gives a wrong call.'] },
    call_pass: { tone: 'warn', title: 'The call is “Pass”.',
      why: 'At the cost and the sale prices on the screen, the pair meets none of the money criteria listed under the call.',
      steps: ['Check “Final cost” and the “Sale price” boxes. A wrong number there gives a wrong call.',
        'Read the lines with ✕ under the call. Each one shows what the pair has and what it needs.',
        'When the cost can come down, for example with a coupon, type the new numbers. The call follows at once.'] },
    presets_failed: { tone: 'warn', title: sup ? 'Your cost stack was not loaded.' : 'The supplier list was not loaded.',
      why: 'The page could not read it from the server. The rest of the calculator works.',
      steps: ['Press “↻ Try again”.', 'Or type the numbers in the boxes under “Store cost” yourself.',
        ...(sup ? ['When it loads with one cost stack and you have not changed a cost box since, that stack goes into the boxes.', 'When you have changed a cost box, your numbers stay. Press your name when you want the saved stack in the boxes.'] : [])] },
    no_alias: { tone: 'warn', title: 'Live Alias prices cannot be read on this server.',
      why: 'The message under the scan box says Alias pricing is not set up on the server, so the page cannot fill the Alias sale price.',
      steps: ['Type the sale price yourself under “Expected payouts”.', `Tell ${team}.`] },
    list_review: { tone: 'ok', title: 'Check what the page read from your list.',
      why: 'Each row is one shoe in one size. A size that was read wrong prices a different shoe.',
      steps: ['Fix a style code, a size, a quantity or a price in its box. “×” at the end of a row drops the row.',
        'Press “Shelf prices” when the prices in the list are shelf prices. Each one then goes through the “Store cost” boxes above, without the coupon.',
        'Press “Already my cost” when each price is already what a pair costs you. Nothing from “Store cost” is applied then.',
        'Press the button that starts with “Analyse”. It prices every row that has a style code and a size.',
        'Pressing “Read the list” again reads the pasted text again. It replaces these rows, with any fix you typed in them.'] },
    list_results: { tone: 'ok', title: 'The list is priced.',
      why: '“The deal” adds up the rows that have both a cost and a market price. Each row under it has its own call.',
      steps: ['The buttons that start with “All”, “Buy” and “Gaps”, and the buttons “Watch” and “Pass”, show only that kind of row.',
        'A row marked “Needs cost” has a market price and no price in the list. A row marked “No market” has no Alias or StockX ask in the results for that size.',
        'These calls use ROI and profit a pair only. Market sales are not checked for a list.',
        'Changing a row, a “Store cost” box, or the choice between “Shelf prices” and “Already my cost” takes the results away. Press the button that starts with “Analyse” again.'] },
    shoe_no_sizes: { tone: 'warn', title: 'No sizes are listed for this shoe.',
      why: 'The shoe was found, but there is no size to tap, so the page cannot read its prices.',
      steps: ['Check the name and the style code of the shoe against the box label.', 'Type the sale price yourself under “Expected payouts”.', 'Type the “Shelf price” to get a call.'] },
    pick_size: { tone: 'ok', title: 'Tap the size you are holding.',
      why: 'The shoe is found. Prices are per size, so the page needs the size.',
      steps: ['Tap the size under “Tap the size you’re holding”. The page reads the live prices of that size.',
        'Or press a line in “Quick view — all sizes”, when it is shown. That picks the size of the line.',
        'When the line under the scan box says the barcode did not say the size, no size was picked for you.'] },
    size_no_prices: { tone: 'warn', title: 'No sale price came in for this size.',
      why: 'The two “Sale price” boxes are empty. The page had no lowest ask to put in them for this size.',
      steps: ['When a row of live prices is shown for the size, press another price in it, for example “Highest offer” or “Last sold”. It goes into the “Sale price” box.',
        'Or type the sale price yourself under “Expected payouts”.', 'Or tap another size.'] },
    need_cost: { tone: 'ok', title: 'Type the shelf price to get a call.',
      why: 'There is a sale price, but no “Final cost” yet, so the page cannot work out the profit.',
      steps: ['Type the price on the shelf tag in “Shelf price”.', 'Fill the discount, tax, tip and shipping boxes that apply. A blank box counts as zero.',
        sup ? 'When your name is shown next to “Your cost stack” and is not marked, press it to fill those boxes.'
          : 'When supplier names are shown next to “Supplier”, press one to fill those boxes in one go.'] },
    need_price: { tone: 'ok', title: 'Add a sale price to get a call.',
      why: 'There is a cost, but no sale price yet.',
      steps: ['Scan the barcode on the box, or type the style code and press “Look up”, and then tap the size.', 'Or type a price in a “Sale price” box under “Expected payouts”.'] },
    ...(sup ? { no_stack: { tone: 'warn', title: 'No cost stack is set up for you yet.',
      why: 'The line next to “Your cost stack” says so. A cost stack fills the tax, discount, tip and shipping boxes for you.',
      steps: ['Ask the Stickballman12 team to set it up.', 'Until then, type the numbers in the boxes under “Store cost” yourself.', 'The rest of the page works the same.'] } } : {}),
    start: { tone: 'ok', title: 'This page says whether a pair is worth buying.',
      why: 'It works out what the pair costs at the register and what each platform pays after its fee, and then makes a call: “Buy”, “Watch” or “Pass”. Nothing here is saved.',
      steps: ['Scan the barcode on the shoe box. A scan gun types into the box at the top, so press in that box first. “Scan” opens the camera.',
        'Or type the style code, press “Look up”, and tap the size.',
        `Type the “Shelf price” and fill the boxes under “Store cost”. ${sup ? 'Your cost stack fills some of them when one is set up for you.' : `A name next to ${stackLabel} fills most of them in one press.`}`,
        'Read “The call”.', 'Press “Clear” before the next pair.'],
      tip: `${CLEAR} and removes the red message. The “Tax”, “Store discount”, “Promo / birthday”, “Gift card” and “Cashback” boxes keep their numbers on this phone or computer.` },
  };

  const P = {
    head: { sel: '.pc-head', hl: 'The top of the page', title: 'This page only works things out.',
      points: ['Nothing here is saved.', `${CLEAR} and removes the red message.`, 'The “Tax”, “Store discount”, “Promo / birthday”, “Gift card” and “Cashback” boxes keep their numbers.'] },
    scan: { sel: '.pc-lookup', hl: 'The scan box and its buttons', title: 'Scan or type the shoe here.',
      points: ['A scan gun types into this box, so press in the box before you scan.', 'A box barcode finds the shoe. When the barcode names the size, the page picks the size and reads its prices too.',
        'A typed style code finds the shoe. Press “Look up”, and then tap the size.', '“Scan” opens the camera.'] },
    lookingBox: { sel: '.pc-lookup', hl: 'The scan box and its buttons', title: 'The page is looking the shoe up.',
      points: ['The button says “Looking…” until the answer is here.', 'The box and its buttons cannot be used until then.'] },
    camera: { sel: '.scanner', hl: 'The camera', title: 'The camera reads the barcode on the box.', points: ['Hold the barcode inside the frame.', 'Press “Close camera” to stop.'] },
    error: { sel: '[data-testid="pc-error"]', hl: 'The red message', title: 'This message says what went wrong.', points: ['It goes away at the next look-up, at the next size you tap, or when you press “Clear”.'] },
    noAlias: { sel: '[data-testid="pc-no-alias"]', hl: 'The message about Alias', title: 'Live Alias prices cannot be read here.', points: ['Type the sale price yourself under “Expected payouts”.'] },
    scanned: { sel: '.pc-scanned', hl: 'What the scan read', title: 'This line says what the last scan read.',
      points: ['It shows the barcode number, the style code it belongs to, and the size.', 'When it says the barcode did not say the size, tap the size yourself.', 'When it says no sizes are listed either, type the sale price under “Expected payouts”.'] },
    shoe: { sel: '.pi-product', hl: 'The shoe', title: 'This is the shoe the page found.', points: ['Check the name and the style code against the box label before you trust the prices.'] },
    sizes: { sel: '.pi-sizes', hl: 'The sizes', title: 'Tap the size you are holding.',
      points: ['The page reads the live prices of that size, and how often it sells.', 'The lowest ask of each platform goes into its “Sale price” box, in place of what was there. A platform with no lowest ask gets an empty box.',
        'Tapping the picked size again un-picks it. The prices stay in the boxes.', '“With You” means you hold the pair and ship it when it sells. “Consigned” means Alias holds the pair. Switching reads the picked size again.'] },
    stack: sup
      ? { sel: '.pc-preset-bar', hl: 'Your cost stack', title: 'Your cost stack fills the cost boxes.',
        points: ['When your name is shown and marked, your stack is already in the boxes below.', 'When your name is shown and not marked, press it to fill the boxes again.',
          'You can change any box for one pair. The line then says the stack was edited, and the numbers on the screen are the ones used.', 'The saved stack cannot be changed here. Ask the Stickballman12 team to change it.'] }
      : { sel: '.pc-preset-bar', hl: 'The suppliers', title: 'A supplier name fills the cost boxes in one press.',
        points: ['When supplier names are shown, press one. Its tip, shipping, tax, gift card, store discount, promo and cashback go into the boxes below, in place of what was there.',
          'Pressing the marked name again only takes the mark off. The numbers stay.', 'When you change a box afterwards, the line says the stack was edited, and the numbers on the screen are the ones used.',
          'When “Manage” or “＋ Add a supplier” is shown, it opens the list of suppliers, where one can be added, changed or deleted.'] },
    presetsErr: { sel: '[data-testid="pc-presets-error"]', hl: 'The list that was not loaded', title: sup ? 'Your cost stack was not loaded.' : 'The supplier list was not loaded.',
      points: ['Press “↻ Try again”.', 'You can still type every number yourself.'] },
    cost: { sel: '[data-guide="pc-cost"]', hl: 'The cost boxes', title: 'These boxes are what the pair costs at the register.',
      points: ['“Shelf price” is the price on the shelf tag.', '“Store discount”, “Promo / birthday” and “Gift card” are percentages. Each one comes off what is left after the one before it.',
        '“Coupon” is an amount. It comes off after the three percentages.', '“Tax” and “Cashback” are worked out on what is left after the coupon. Tax is added and cashback comes off.',
        '“Tip” and “Shipping” are amounts that are added.', 'A blank box counts as zero.'] },
    final: { sel: '[data-guide="pc-final"]', hl: 'Final cost', title: '“Final cost” is what one pair costs you.',
      points: ['Every profit on this page is worked out against it.', '“Saved off sticker” is what the discounts, the coupon and the cashback took off the shelf price.', '“Breakdown” under it opens the sum line by line.'] },
    noCall: { sel: '[data-testid="pc-no-call"]', hl: 'The call', title: 'The call appears here.', points: ['It needs a “Final cost” above zero and at least one “Sale price”.'] },
    call: { sel: '.pc-verdict', hl: 'The call', title: 'This is the call for the pair.',
      points: ['“Buy” means every listed purchasing criterion is met. “Watch” means some are met, or one could not be checked. “Pass” means none of the money criteria is met.',
        'The call is made on the platform that leaves the most profit. The words next to the call name it.',
        '“Payout” is what that platform pays after its fee. “Profit / pair” is the payout less the final cost. “ROI” is the profit as a percentage of the final cost.',
        '“Risk” follows the profit margin and the choice under “How often does it sell?”.',
        'When “Platform spread” is shown, it is the gap in profit between the two platforms.',
        'When “Suggested buy” shows a number of pairs, that is how many pairs of the picked size the page suggests.',
        'The lines at the bottom show each criterion: ✓ is met, ✕ is not met, and ? was not checked.'] },
    markupAlert: { sel: '.pc-markup-alert', hl: 'The markup warning', title: 'The markup is what changed the call.',
      points: ['The box says what the call is at the market price, and the profit there.', 'Press “Off” next to “Markup” to go back to the market price.'] },
    criteria: { sel: '[data-criteria]', hl: 'The purchasing criteria', title: 'These are the rules behind the call.',
      points: ['The line lists what a pair must meet for a “Buy”.', 'While “(Loading the saved criteria…)” is shown, a pair that would be a “Buy” shows “Watch”.',
        sup ? 'The Stickballman12 team sets these rules.' : 'When “Change criteria” is shown, you may change the rules. When it is not shown, ask an admin.'] },
    liq: { sel: '.pc-liq', hl: 'How often does it sell?', title: 'This choice sets the “Risk” line.',
      points: ['Press “Daily”, “Weekly” or “Monthly”. Pressing the marked one again clears it.', 'It changes “Risk” and the sentence under the call. It does not change “Buy”, “Watch” or “Pass”.',
        'When the line under the buttons shows a number sold, the page picks the button from those sales when a size is read. After your own press, yours is kept until another shoe is looked up.'] },
    mkt: { sel: '[data-market-sales]', hl: 'Market sales', title: 'This is how often the picked size sells on the market.',
      points: ['The numbers are the sales of that size on GOAT and Alias.', 'When the purchasing criteria ask for market sales, they use the number for the last 30 days.', 'When the box says the sales could not be read, press “Try again”.'] },
    quick: { sel: '.pc-bysize', hl: 'Quick view — all sizes', title: 'Every size of the shoe, side by side.',
      points: ['When the table is shown, each line is one size: how many sold in 30 days, the lowest ask and the payout on Alias and StockX, the better platform, and the profit a pair.',
        'Once there is a final cost, a line with a price is green for “Buy”, amber for “Watch” and red for “Pass”.', 'Press a line to pick that size and see its full call.', 'The markup is not used in this table.',
        'The button next to the title reads every size again.', 'When a message is shown above the table, it says what could not be read.',
        ...(sup ? [] : ['When the columns “Shopify” and “In transit” hold numbers, they are the pairs of that size we have for sale on Shopify and the pairs on the way.'])] },
    strips: { sel: '.pc-market', hl: 'Live prices of the size', title: 'Press a price to use it as the sale price.',
      points: ['The marked price is the one in the “Sale price” box now.', 'Press another price to put that one in the box.', 'A “—” means the market has no such price for this size.',
        'When a note says StockX matched a different listing, check the shoe before you trust the StockX prices.'] },
    markupSwitch: { sel: '.pc-markup-switch', hl: 'Markup', title: 'Markup is for listing above the market price.',
      points: ['It stays “Off” until you press “On”.', 'With “On”, a “Markup” box appears for each platform, and the call is made on the marked-up prices.', 'Press “Off” to judge the pair at the market price again.'] },
    payouts: { sel: '.pc-payouts', hl: 'Expected payouts', title: 'What each platform pays for the pair.',
      points: ['“Sale price” is what the pair sells for. You can type over it.', '“Fee” is the platform’s cut, in percent. A blank box uses the default written under it.',
        'Once there is a sale price, the table shows the fees, the “Payout”, the “Profit” and the “ROI” for that platform.'] },
    listPaste: { sel: '.pc-batch-text', hl: 'The list box', title: 'Paste a whole list here to price many pairs at once.',
      points: ['Each line needs a style code and a size. A line with the style code can also be followed by lines with its sizes.', 'Press “Read the list”. The page shows what it read before it prices anything.',
        'When the box is empty, “Try the example” fills in a sample.', 'When “Start over” is shown, it empties the box and everything read from it.'] },
    listError: { sel: '[data-testid="pc-list-error"]', hl: 'The red message about the list', title: 'This message is about the list.', points: ['It says what the page could not read or could not price.'] },
    listRows: { sel: '.pc-batch-rows', hl: 'What the page read', title: 'One row is one shoe in one size.',
      points: ['Fix anything that was read wrong. A row with no style code or no size is not priced.', '“×” drops the row.'] },
    listFoot: { sel: '.pc-batch-foot', hl: 'Shelf prices or your cost', title: 'Say what the prices in the list are.',
      points: ['“+ Add a row” adds an empty row.', '“Shelf prices”: each price goes through the “Store cost” boxes above. The coupon is left out.', '“Already my cost”: each price is used as the cost of a pair, as typed.',
        'The line under the two buttons says what will be applied.'] },
    listStats: { sel: '.pc-batch-stats', hl: 'The deal', title: 'The whole list, added up.',
      points: ['Only rows with both a cost and a market price are in these totals.', 'When rows were left out, the line under the totals says how many.'] },
    listResults: { sel: '.pc-batch-results', hl: 'The priced rows', title: 'Each row has its own call.',
      points: ['Rows with “Buy” come first.', 'A row shows the Alias and StockX price, the cost, the payout on the better platform, the profit a pair, and the profit on the whole quantity.', 'These calls use ROI and profit a pair only, not market sales.'] },
  };

  // The page from top to bottom. Every tour ends with the rest of it, so one tour serves a
  // screen with or without a shoe, a call, a list. A part that is not on screen is skipped.
  const PAGE = ['scan', 'scanned', 'shoe', 'sizes', 'stack', 'presetsErr', 'cost', 'final', 'call', 'noCall', 'markupAlert', 'criteria', 'liq', 'mkt', 'quick', 'strips', 'markupSwitch', 'payouts',
    'listPaste', 'listError', 'listRows', 'listFoot', 'listStats', 'listResults', 'head'];
  const FIRST = {
    camera: ['camera'], looking: ['lookingBox'], pricing: ['sizes', 'mkt'], error: ['error', 'scan'],
    markup_moved: ['markupAlert', 'markupSwitch', 'call'], criteria_wait: ['criteria', 'call'], sales_unread: ['mkt', 'call'],
    call_buy: ['call', 'final', 'payouts'], call_watch: ['call', 'criteria', 'mkt'], call_pass: ['call', 'final', 'payouts'],
    presets_failed: ['presetsErr'], no_alias: ['noAlias', 'payouts'],
    list_review: ['listError', 'listRows', 'listFoot', 'cost'], list_results: ['listStats', 'listResults', 'listError'],
    shoe_no_sizes: ['shoe', 'payouts', 'cost'], pick_size: ['sizes', 'quick'], size_no_prices: ['strips', 'payouts', 'sizes'],
    need_cost: ['cost', 'stack'], need_price: ['scan', 'payouts'], no_stack: ['stack', 'cost'], start: [],
  };
  const tour = (key) => {
    const k = H[key] ? key : 'start';
    // The camera and a look-up in flight cover the page: only their own part is explained.
    if (k === 'camera' || k === 'looking') return FIRST[k].map((p) => P[p]);
    const first = FIRST[k] || [];
    return [...first, ...PAGE.filter((p) => !first.includes(p))].map((p) => P[p]);
  };
  return { H, tour };
};

const STAFF = build(false);
const SUPPLIER = build(true);
export const PAYOUT_HELP = STAFF.H;
export const PAYOUT_SUPPLIER_HELP = SUPPLIER.H;
export const payoutTour = STAFF.tour;
export const payoutSupplierTour = SUPPLIER.tour;

/**
 * Which text fits the screen. Order: what the person is DOING (the camera, a look-up or a read
 * in flight), then the red message, then a supplier list that was not read (its “↻ Try again” is something
 * to press), then the call when there is one (what moved it, what it
 * waits for, then the call itself), then Alias pricing that is not set up, then a pasted
 * list when no shoe is on screen, then what is missing for a call, then the empty page.
 *   s = { supplier, camera, looking, pricing, error, presets ('loading'|'ok'|'failed'),
 *         presetCount, noAlias, product, sizes, size, call ('buy'|'watch'|'pass'|''), markupMoved,
 *         criteriaReady, salesUnread, hasPrice, hasCost, list (''|'review'|'results') }
 */
export function payoutHelpKey(s = {}) {
  if (s.camera) return 'camera';
  if (s.looking) return 'looking';
  if (s.pricing) return 'pricing';
  if (s.error) return 'error';
  if (s.presets === 'failed') return 'presets_failed';
  if (s.call) {
    if (s.markupMoved) return 'markup_moved';
    if (!s.criteriaReady) return 'criteria_wait';
    if (s.salesUnread) return 'sales_unread';
    return s.call === 'buy' ? 'call_buy' : s.call === 'pass' ? 'call_pass' : 'call_watch';
  }
  if (s.noAlias) return 'no_alias';
  if (s.list && !s.product) return s.list === 'results' ? 'list_results' : 'list_review';
  if (s.product) {
    if (!s.sizes && !s.hasPrice) return 'shoe_no_sizes';
    if (s.sizes && !s.size && !s.hasPrice) return 'pick_size';
    if (s.size && !s.hasPrice) return 'size_no_prices';
  }
  if (s.hasPrice && !s.hasCost) return 'need_cost';
  if (s.hasCost && !s.hasPrice) return 'need_price';
  if (s.supplier && s.presets === 'ok' && !s.presetCount) return 'no_stack';
  return 'start';
}
