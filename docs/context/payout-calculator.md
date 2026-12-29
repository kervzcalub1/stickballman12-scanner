# Payout Calculator

Screen: `src/screens/PayoutCalculator.jsx`. Maths: `src/lib/payout.js` (pure).
Batch analysis (bottom of the same screen): `src/components/BatchAnalysis.jsx` +
`src/lib/batchParse.js` + `src/lib/batch.js`. Endpoints: `api/payout/quote.js` (live prices),
`api/payout/batch.js` (a whole list) + `api/payout/presets.js` (supplier presets). Routes: **`/payout`** (admin + warehouse home,
Buying & In-Store section), **`/ph/payout`** (PH home, Look Up section), and
**`/payout` on the supplier portal** (their own home — see "Suppliers get this screen"
below).
E2E: `e2e/payout-calculator.spec.js`.

Answers one question, standing in a store with a shoe in your hand: **should I buy
this pair?** Nothing is saved — it never touches inventory, never writes an item, and
has no batch. It is a scratchpad with the right arithmetic in it.

## Where it came from
Ported from **GemsClean/payout-calculator** ("Payout Engine") — a colleague's repo, and
the work is ours (confirmed 2026-08-23, so there's no licence question to re-raise). It's
Next.js + TypeScript + Tailwind, so this is a re-implementation in our idiom rather than
a copy. The **arithmetic is faithful**,
deliberately — including the two quirks below — because the floor already quotes each
other numbers out of that tool, and a screen that silently disagrees with it is worse
than no screen. Their inventory intake, barcode scanner, product search
and AI advisor were **not** ported: we already have all of those, or don't
want them. Their **bulk/batch analyser** was, on 2026-08-26 — see below.

## The steps down the page
**Order on screen (owner, 2026-12-09):** SKU / UPC look-up → size chips → **Store cost**
(step 2) → **The call** (step 4: the verdict box first, then the criteria line, the "How
often does it sell?" picker and the market sales) → **Quick view, all sizes** → the two
market strips → Expected payouts. Cost comes first so everything under it already has it;
the decision follows the cost; the market strips sit with the Expected payouts they fill.
The numbering below is the older order and is kept for the anchors.

1. **Shoe** (optional) — SKU → Alias catalogue (`api/sku-search.js`, shared with PH's
   Price Inquiry) → tap the size you're holding → **one call** (`api/payout/quote.js`)
   returns that size's live market on **both** platforms, as two tappable strips:
   **Alias** (lowest ask / highest offer / last sold / Global Indicator) and **StockX**
   (lowest ask / highest bid / earn more / sell faster, via the official Public API —
   `api/_lib/stockx.js`, see `integrations.md`). Each cell fills **its own** platform's
   sale price.
   - **The lowest ask fills itself, per platform, without a tap (2026-08-26).** It's the
     first column because it's what the pair actually sells for, and requiring a tap
     before any verdict appeared made the screen look like it had no opinion. The other
     three cells are still one tap away, and typing over the box wins. The cell driving
     the payout is **highlighted**, derived from the sale price rather than remembered —
     so it follows a tap, follows the auto-fill, and disappears the moment someone types
     a price of their own; an auto-filled number must not read as one somebody chose.
     Overwriting on every fetch is deliberate: a fetch only happens on a new **size** or
     a **basis switch**, and both make the previous number a statement about a different
     thing. This also puts the single-pair screen in step with batch mode, which has
     always priced off the lowest ask. Note the asymmetry: **StockX has no last sale** — no such field exists in
   their Public API — so that comparison can only be made on the Alias side. The whole step is skippable: type a sale price and the maths works.
   - The two sources **fail independently** (`Promise.allSettled`): a StockX outage
     can't take the Alias half of the answer down, and the screen distinguishes
     *"StockX has no market for this size"* from *"StockX is unavailable right now"*
     from *"StockX isn't configured on this server"* — three different answers to
     "should I buy this".
   - A StockX catalogue **near-miss** (right shoe, wrong colourway) renders an amber
     warning on the strip rather than quietly pricing the wrong pair.
   - **Alias basis toggle — and this screen defaults differently from the rest of the
     app.** Alias quotes *consigned* (Alias holds your stock) and *"With You"* (you hold
     the pair and ship on sale), and they are not close: FZ9033-102 size 11 asks **$120
     consigned vs $105 With You**, a **$13.51** swing in payout — the gap between a buy
     and a pass. Every other pricing surface here (PH grid, Price Inquiry, the 8-level
     hierarchy) leads with **consigned**. This screen defaults to **`with_you`**,
     because the person using it is standing in a shop deciding whether to buy a pair
     they will then hold and ship themselves, and that is the basis describing what
     actually happens to the shoe. It also matches the numbers the floor already quotes
     each other from the tool this was ported from. The toggle sits with the size chips
     (it governs what a tap fetches), rides in `?basis=`, and **re-prices the size on
     switch** — relabelling a stale number would be worse than showing none. The Alias
     strip names the basis so a screenshot of it can't be misread later.
2. **Store cost** — shelf price, the discount stack, tax, tip, shipping → **Final
   cost** + **Saved off sticker**, with a collapsible line-by-line breakdown. A row of
   **supplier presets** sits on top of it (below).
3. **Liquidity — filled from our own sales, not guessed.** `api/payout/quote.js` returns
   `velocity` for the style alongside the prices (`salesVelocity`, see
   `sales-history.md`), and the picker selects the matching band with the evidence
   beside it: *"from our sales: 16 sold in 30 days, 20 in 90 · 3.7/week"*. A picker that
   fills itself and doesn't say why is a number nobody trusts — and this one drives the
   risk band on the verdict.
   - **A deliberate choice wins.** `liquidityTouched` stops a measurement overwriting a
     buyer who knows something the data doesn't (a shoe about to drop). The note then
     reads *"— you overrode this"*; the sales figures still show, because what the shoe
     did is true either way.
   - **A new lookup starts fresh** — the previous shoe's override is not evidence about
     this one. (Looking up also clears the selected size now: leaving it set left a chip
     highlighted with no market behind it, and tapping it deselected instead of pricing.)
   - **Never sold ≠ sells monthly.** Zero sales leaves the picker empty and says "no
     sales on record"; no export loaded leaves it silent. Filling in "Monthly" for either
     would put a measurement on screen that nothing measured.
4. **Expected payouts → The call** — per-platform **markup** and **fees** → payout /
   profit / ROI, then a **Buy / Watch / Pass** verdict with risk and platform spread.

## Quick view — all sizes (2026-12-08, Alex's ask)
On the calculator the by-size table below is now the **quick view**, sitting under the
Store cost boxes and The call (since 2026-12-09; it was right under the size chips) and **priced by itself on look-up** (`quick auto` on `PlatformBySize`;
`QuickTable` in the same file). The PH grid and the Platform Profit report keep the older
`BySizeTable`.

- **Columns:** Size · Sold 30d · Alias ask · StockX ask · Alias payout · StockX payout · Best · Profit / pair · Buy
  (Sold 30d and Buy added 2026-12-10 — next section)
  (the tool this was copied from also had "Est. eBay" and "20 % SG" — left out on purpose).
  On a phone each size takes two lines (asks over payouts, best over profit).
- **Each row is tinted by ITS OWN buy call** — green Buy · amber Watch · red Pass — from
  `judgeNumbers` on the best platform's profit and ROI against the purchasing criteria. It is
  the MONEY half only, at the market price: market sales are read per size and only for the
  size picked, and markup is not applied. So a row can be green and the full call for that
  size (tap the row, or scan a UPC that names the size) still read Watch on sales. No cost
  yet → no colour and Profit reads "—". Criteria not loaded yet → a Buy is held at Watch.
- **Auto-pricing reverses the "on a tap" decision below, for this screen only.** Cost: one
  StockX call per size per look-up (market data cached 10 min) against the 25,000/day
  account quota that the StockX reprice and pre-sell competition also use. `api/payout/batch`
  went from 6 to 20 requests a minute for it. If the quota ever runs short, drop `auto` and
  the button comes back. A slow answer for the previous shoe is discarded (`keyRef`).
- Any spec that looks a shoe up must stub `**/api/payout/batch`, or it prices the run against
  the real APIs. Pinned by `e2e/payout-quick-view.spec.js`.

## Fastest size first + how many pairs to buy (2026-12-10, Alex's ask)
"Tell which sizes sell faster … and suggest how many of those pairs to buy", on the quick
view and on the decision card (The call).

- **Speed = that size's market sales in 30 days** (Alias / GOAT recent sales — StockX's
  official API has no sales at all, re-checked live 2026-12-10: no sales path in the spec,
  `/sales` → 403). `summarizeSales` gained **`est_30d`** + `reach_days`: the 30-day count,
  or — when Alias's 200-sale maximum came back inside 30 days (`capped`) — the PACE of those
  200 carried to 30 days. There is no paging on that endpoint (limit > 200, offset, page and
  date params all tried), so the pace is the only way to tell a size that sold 200 in 3 days
  (IX8180-001 size 10: "~2,020") from one that took 29. Shown with a `~`. Readers go through
  `sales30()` / `sales30Text()` (`src/lib/payout.js`), which fall back to "200+" for a summary
  saved before the pace existed (buying-request snapshots).
- **Read beside the prices.** The quick view sends `sales: true` to `api/payout/batch.js`,
  which answers `quotes[SKU].marketSales = { [size]: summary | null }` (one Alias read a
  size, 4 at a time, cached 10 min; **only for a one-style request** — a pasted list never
  reads sales). null = not read, never "no sales". A response with no `marketSales` at all
  (an older server, a stubbed spec) = "did not look": the columns read "—" and the rows are
  judged on the money alone, as before. Same endpoint on purpose: every spec that stubs
  `**/api/payout/batch` already covers it. Live cost on a 25-size run: ~39 s, as before
  (StockX is the slow half).
- **Quick view:** new columns **Sold 30d** (count, a bar against the fastest size, a
  "Fastest" tag) and **Buy** (pairs). **Order: By size** (smallest to biggest) is how it
  opens — the owner asked for the original arrangement back the same day it shipped
  (2026-12-10) — with **Fastest selling first** one tap away; there a size whose sales were
  not read keeps its place in the size run AFTER the ranked ones. On a phone the two sit on a third line of each size ("Sold ~2,020
  in 30 days … Buy 10"). A line above the table totals the run: *Suggested buy: 18 pairs
  over 4 sizes · $4,140 to buy · about $1,062 profit*.
- **The rows are now judged on the sales too** when they were read (`quickCall`) — a size
  that makes the money but sells under the rule is Watch, and one whose sales were not read
  is held at Watch, exactly like the card. (Before, rows were the money half only.)
- **How many pairs** — `suggestQty(call, market, criteria)`: **only a Buy gets a number**
  (Watch / Pass = 0). `floor(sales in 30 days × buySharePct %)`, at least 1 while the size
  sold at all, at most `maxPairsSize`. Sales not read on a size that makes the money = "?" /
  "—" (never a guess); a Buy with no sales in 30 days = 0.
- **Two new settings in the purchasing criteria** (same row, same "Change criteria" box,
  same permission): `buySharePct` (default **10**, 0 = suggest nothing) and `maxPairsSize`
  (default **10**, 0 = no cap). ⚠️ **Both defaults are starting values picked at build time,
  not numbers Alex gave.** They are optional in `criteriaProblems` (a form without them
  still saves; a saved row without them reads the defaults) — no migration, no `db:setup`.
  `criteriaSentence` is unchanged (the advisor and buying requests read it);
  `buyRuleSentence` says the pairs rule and prints under the criteria line (`[data-buy-rule]`).
- **Decision card:** two more cells — **Sells · size N** ("~2,020 in 30 days", "Fastest of
  25 sizes" / "#3 fastest of 25 sizes"; the rank comes from the quick view's read, handed up
  through `onSales`) and **Suggested buy · size N** ("10 pairs · the most for one size (10) ·
  $2,300.00 to buy", or "None — it is a Pass, not a Buy"). The card's number follows the
  card's own call, so with the markup switch on it can differ from the row (the row is always
  the market price).
- Not in it: what we already hold of that size (a suggestion does not subtract stock on
  hand), and our own sales (Shopify velocity is per style, not per size).
- Pinned by `e2e/payout-quick-view.spec.js` (bottom) and `e2e/purchasing-criteria.spec.js`
  ("size speed and the suggested number of pairs").

## What we already have: Shopify stock + in transit, per size (2026-12-10, owner's ask)
Two more quick-view columns, before **Buy**: **Shopify** and **In transit**. On a phone they
are a fourth line under each size. The decision card says the same for the picked size
(`[data-own-stock]`: "We have · size 8 — 3 on Shopify / 6 in transit"); the advisor gets `ownStock`.
- **Asked with the prices:** `POST /api/payout/batch { stock: true }` (the quick view sends it;
  one style only, like `sales`) → `quotes[SKU].ownStock = { shopify, shopifyError?, incoming }`
  (`ownStockFor` in `api/payout/batch.js`, raw read cached 30 s a style so a long size run's two chunks share it). The two halves are independent (`allSettled`).
- **Shopify = Shopify's number, NOT our `items` table** (owner: "do not rely on the internal
  inventory"). Read live at the look-up through the same path as 🛍 Check Shopify / Stock Check
  (`readShopify` → `shopifyForSize`): for-sale quantity on ACTIVE listings of that size,
  `listed: false` when no active listing carries it. Unreadable → `shopify: null` + the cell
  reads **"?"**, never 0.
- **In transit = bought and not yet SCANNED in** (`incomingRawForSku` in `db.js` →
  `incomingBySize` in `src/lib/notHere.js`; owner's rules 2026-12-10). Per supplier order and
  size: expected (the order's own list, else its labels, never a replacement label) **minus
  pairs scanned in on that order** — so a part-received order keeps its remainder, and a box
  the courier delivered counts until its pairs are scanned (deliberately stricter than the
  approver's "Not in warehouse yet" card, which takes a whole opened box off). Plus **online
  orders** not counted in. Shown apart, small: **"+n bought"** (a receipt with no order yet, a
  draft order's unshipped pairs) and **"+n approved"** (approved on a request, not bought).
  Windows: shipped / receiving orders and online orders 90 days, drafts and receipts 45,
  approvals 30; reconciled / closed orders never.
- **The suggested pairs are LESS what we have** (`suggestQty(call, market, criteria, held)`,
  `heldOf`): target = share of 30-day sales, capped → minus **Shopify + in transit + bought**.
  So "Most pairs to hold of one size" (`maxPairsSize`) is now the most to HOLD, not the most
  to add. 0 left = state `covered` ("Buy 0", the card says how many we have). **Approved pairs
  are not subtracted** (a plan). **Shopify or orders unreadable → "Buy ?"**, never an
  unreduced number; while the quick view is still loading the card says "reading our stock…".
- **Known gap (owner not yet decided):** a pair scanned in but not yet listed on Shopify is in
  neither number. The owner said not to use our own `items` count; subtracting "here, not
  listed" would need their say-so.
- Suppliers see all of it (owner's call) — quantities only.
- Design reviewed with Codex 2026-12-10 at the owner's request (capped target, scans only,
  approved shown not subtracted, "?" when unreadable).
- A server that did not look (`ownStock` absent) → both cells "—", no card line.

## Best platform by size (2026-09-29)
`src/components/PlatformBySize.jsx` + `platformBySize()` in `src/lib/payout.js`, under
**The call** and above batch analysis. Answers a different question from the verdict:
not *"should I buy this pair"* but *"which platform should each SIZE of this shoe be
listed on"* — size 8 can pay more on StockX while size 9 pays more on Alias.

- **Every size's LOWEST ASK on both platforms**, through `calcPayout` (fee off the ask,
  **no markup** — the market's answer) against the **one final cost** from Store cost:
  the shelf price, tax, tip, shipping and gift card don't change with the size. Profit is
  therefore *after fees*, not bare ask − cost.
- **Priced by `api/payout/batch.js`**, the same endpoint batch analysis uses (sizes
  chunked by its 24-size cap), honouring the Alias basis toggle. **On a tap
  ("Compare every size"), not on look-up** — it's one StockX call per size against the
  shared daily quota and takes ~a minute on a full run. A new shoe or basis clears it;
  a change to the cost or fees recomputes locally with no refetch.
- **Ranked by payout**, which with one cost is the same order as profit — so it answers
  before a shelf price is typed and shows profit/ROI once there is one. Within a cent is
  "Either". A platform with no ask is left out of that size's comparison, never read as
  $0; with one priced platform it wins with no "+$" edge.
- **Green means "take it"**: the better platform on a size that loses money either way is
  outlined, not tinted green. StockX near-misses carry the same `≈` warning as elsewhere.
- Tapping a row loads that size into the one-pair calculator above.

### The same table on the PH grid, and the Platform Profit report
The per-size question is really PH's: *where should THIS stock be listed*. So the table
(`BySizeTable` + `platformBySize`, `src/components/PlatformBySize.jsx`) is used in two
more places, where each size carries **its own cost** (`items.cost`) instead of the
calculator's one Final cost:
- **PH grid, "Where to sell"** — under every group's size table (desktop) and size list
  (phone), PH + admin only (`showPricing`). Same on-tap fetch. Sizes with no cost on file
  rank by payout and say so.
- **On every PH surface (Where to sell, the chip, Platform Profit) Alias is priced by the
  8-level PRICING HIERARCHY (2026-10-09)** — the same number as the grid's Global
  Indicator column: GI Consigned → GI With You → Lowest Consigned → Lowest With You →
  Last Sold … (`api/_lib/pricing.js`). The PH callers send `hierarchy: true` to
  `api/payout/batch.js`, and `priceInquiryForSkuSizes` adds `alias_price` + `alias_basis`
  per size (the With You call only when the consigned GI is empty — ≤2 Alias calls per
  size). The Alias cell shows the grid's basis chip (`WY`, `LOW` …). Why: it used to take
  the **consigned lowest ask** only, so a size with nothing consigned read "no ask" on
  Alias and StockX won by default while the grid right above showed a With You GI
  (FJ7126-003 12W: GI $84 WY, Where to sell "Alias no ask · StockX $72"). StockX stays
  on its lowest ask. The calculator (no `hierarchy`) still compares lowest asks on the
  basis it picked.
- **Platform Profit** (`src/screens/PlatformProfit.jsx`, **`/ph/platform-profit`**, PH
  home → Pricing & Listing). Stock from `api/ph/platform-profit.js`
  (`listPlatformProfitStock`: on hand = `needs_shelf`/`in_stock`/`returned`, **not**
  pre-sell, **PH_EXCLUDED_KINDS guarded**, one row per SKU + size, cost = AVERAGE of the
  costed pairs, `$0` treated as uncosted). The market is priced **15 styles per tap**
  ("Price next N styles", or one style's own Price button) through `api/payout/batch.js`
  and kept for the visit only — pricing everything on load would spend thousands of
  StockX calls. Headline: profit if every costed pair goes to its best platform vs
  all-Alias vs all-StockX, counting **only costed pairs** (a size with some pairs
  uncosted shows the costed pairs' average, not a claim about the rest). Filters: best
  on Alias / StockX, losing money, not priced, missing cost; `?q=` + `?f=` in the URL;
  CSV of the priced rows.
- **New Inventory chip** (2026-10-01) — one chip per line beside the name (desktop title
  cell, phone subline), PH + admin, `kind === 'receiving'` only. `platformChipSummary`
  (`src/lib/payout.js`, built on `platformBySize`) → the best platform across the line's
  sizes weighted by pairs (**"Mixed · Alias n · StockX n"** when sizes disagree) and the
  average profit per pair after fees; losing → red. **Only COSTED sizes are compared and
  priced** (owner, 2026-10-01): a line with no cost at all shows amber **"No cost"** and is
  never sent to be priced — no profit to show, so no quota spent; a partly costed line
  prices its costed sizes and the tooltip names the pairs left out. **GOAT-only lines compare Alias only.** Tap →
  opens the line to "Where to sell".
  - **Prices are remembered**: `api/payout/batch.js` writes every answered style to
    **`platform_quotes`** (sku, size, consigned → **alias hierarchy price** / stockx lowest
    ask, `fetched_at`; **needs `db:setup`**), so "Where to sell", Platform Profit and the
    chip all feed one cache. **Only a `hierarchy: true` batch writes it** — a calculator
    batch would file a lowest ask under the same key. Rows older than
    `ALIAS_HIERARCHY_SINCE` (`api/_lib/db.js`, 2026-10-08 16:10 UTC) held the old lowest
    ask and are read as not priced. A style is stored only when BOTH platforms answered (an outage or
    an unconfigured StockX must not be written down as "no ask").
  - The chip reads **`GET /api/ph/platform-quotes`** (DB only, never upstream; rows
    **younger than 12 h** — an older ask is not returned at all), then prices up to
    **20** still-missing styles in ONE batch call per page load; "Price N more" in the
    header does the next 20. A style is asked at most once per visit, and **only the first
    load of a visit auto-prices** — a later search / tab / date change reads what's
    remembered and waits for the button (QA: searching used to walk the grid through the
    quota 20 styles at a time). A StockX that isn't configured is skipped, never read as
    "no ask". Before `db:setup`
    the read returns `[]` and the write only warns, so the page still works.
  - Not in `LIVE_TABLES` on purpose: a quote landing isn't a reason to re-read the grid.
  - E2E: `e2e/ph-platform-chip.spec.js` (batch mocked — the suite never spends quota).
- Not yet: GOAT-only pairs are still compared against StockX in "Where to sell" and
  Platform Profit (the chip already leaves StockX out for them).

### Where the cost comes from — the supplier's shelf price + their preset (2026-09-29)
The projection is only as good as `items.cost`, and ~9% of pairs had one. The rule now:
**suppliers send the SHELF price per SKU + size** (an internal rule — the app never
blocks a box without one), and receiving works out the landed cost:
- **`po_lines.unit_cost` means SHELF price** — relabelled "Shelf price ea" on every PO
  surface (supplier portal, `PoLineRow`/`PoScanModal`, PO detail, manifest CSV
  "Shelf price per pair", PDF totals). **Empty-box orders keep "Cost ea"** — a box has
  no shelf price. Existing values were NOT migrated: they are read as shelf prices.
- **Preset per shipment** (`presetForShipment` in `db.js`, `GET /api/payout/presets?for=shipment&po=&supplier=`,
  staff only): the PO's supplier ACCOUNT (`payout_presets.supplier_user_id`) first, else
  the **receiving supplier name** (`payout_presets.supplier_name`, new — picked from the
  real dropdown list in the preset manager, matched case-insensitively). The supplier
  merge tool moves this link with the name.
- **Receiving** (`landedFromShelf` in `src/lib/costs.js`, the calculator's own
  `calcCostBreakdown`): shelf → preset gift card/discounts → tax → + tip + shipping. The
  tip is **always the preset's** (owner, 2026-10-08) — a tip typed on the PO line stays on
  the PO but no longer prices the pair (a $8 line tip had costed DZ2628-110 8W at $78.99
  while the calculator with Andrew's preset said $75.99). **With no preset the cost is left BLANK**
  (2026-09-30, owner's rule: what the supplier declares is only the shelf price; the actual
  cost is shelf + their preset). `landedFromShelf` returns null without a preset — it used
  to write shelf + tip, which looked landed but was short by the tax and shipping. The
  shelf price is still saved (`items.shelf_price`), the card says "no supplier preset —
  cost left blank", and once a preset is linked Costs → **Fill costs from POs** costs those
  pairs (`costs.md`). A batch default or a typed "Cost ea" still applies — a person's figure.
- **`items.shelf_price`** (new) records the sticker next to the landed `items.cost`.
- E2E: `e2e/receiving-per-shoe-cost.spec.js` (150 shelf → $162.64 with an $8.25/8.25%/8%/$5
  stack; a line tip of $7 IGNORED for the preset's $5 → $112.84).

## Supplier presets — the one thing here that ISN'T per device
Table `payout_presets`, endpoint `api/payout/presets.js` (GET list · POST save · POST
`{deleteId}`), editor in `PresetManager` inside the screen. Seeded from the five
suppliers the floor already buys through: **Andrew, Esteban, Joey** ($5 tip), **Chris**
($7), **Council** (no sales tax) — all $8.25 shipping (box swap fee + labour) and an 8%
gift-card discount.

A "supplier" here is the person who buys the pair at retail for us, and each one comes
with a fixed cost stack. Tapping their chip fills the whole Store cost step; the four
numbers are then just there, instead of being retyped per pair on a phone in a shop.

- **Shared in the database, not in `prefs`.** Everything else on this screen persists
  per device because it's per store *trip*. A supplier's tip fee is a different kind of
  fact — it's about the supplier — so the buyer on the floor and whoever checks the
  maths afterwards have to be reading the same one. One person raising Chris to $7
  raises him for everybody.
- **A preset states the WHOLE stack**, all seven rates, not only the four that differ
  between suppliers. One that left store/promo/cashback alone would quietly carry the
  last trip's discount into the next supplier's cost — and *"Council: no sales tax"* has
  to actually clear the 8.25% the previous supplier left in the box, which is what the
  e2e test asserts.
- **Blank means zero, not "skip this field".** Council's 0% tax is a fact about where
  they shop, and the row says so with a note.
- **Applying is a label, not a lock.** Every field stays editable; the moment one
  diverges the chip stops claiming the supplier and the line reads *"…'s stack, edited
  below — the numbers on screen are the ones being used."* That's derived from the
  values, never a flag, so it can't go stale.
- **Tapping the applied supplier again drops the label but LEAVES the numbers** — they
  are what the pair in your hand is being bought at, and zeroing them mid-decision would
  be worse than a chip that stops highlighting. Same for deleting a preset.
- **Typed rates are quoted back exactly** (`ratePct`, not `pct`): a sales tax of 8.25% is
  not 8.3%, and a chip that rounds the number it just filled in reads as a different one.
  `pct`'s one decimal stays for the things we *calculate* — ROI, margin, fees.
- **Writes are open to warehouse + PH** (and never to the supplier the preset is
  about — see below), like `api/payout/quote.js` and unlike the rest of pricing. Gating edits to admin would mean the person who just agreed a new tip fee with
  a supplier, standing in the store, can't record it — and a preset references nothing
  and saves nothing, so a bad one costs a retype. Duplicate names are refused
  case-insensitively (409), and every rate is validated non-negative and ≤100%.
- **Seeding runs only into an EMPTY table**, never `ON CONFLICT DO NOTHING`: `db:setup`
  runs on every deploy, and a supplier someone deliberately deleted must stay deleted.

## Suppliers get this screen too — with their own stack only (2026-08-26)
A supplier account signs in and sees **two cards** instead of landing straight on the PO
list: **Purchase Orders** and **Payout Calculator** (`SupplierHome` in
`src/screens/SupplierApp.jsx`, its own little router — `/orders`, `/payout`, anything
else = home). They're the person standing in a shop deciding whether a pair is worth
buying, which is the question this screen exists to answer.

- **The scope keys on `payout_presets.supplier_user_id`, never on the preset's name.**
  A name match would break silently the first time either side is renamed, and its
  failure mode is one supplier reading another's cost stack. NULL = staff-only, which is
  every preset until someone links one. **New column → `db:setup` required.**
- **Staff link it** in `PresetManager` → *Supplier sign-in* (a select of approved
  supplier accounts, from `api/po/suppliers.js` — which gained the `warehouse` role for
  this caller, since preset writes were already open to warehouse). Linked presets show
  a **⇄ signs in as …** chip in the manager list. The endpoint re-checks the id against
  the real supplier list rather than trusting it: a bad id would otherwise attach the
  stack to a staff account.
- **Read yes, write never.** A supplier's cost stack is an input to *our* buy call, so
  letting them raise their own tip fee would let them move the verdict. GET is scoped;
  every POST (save **and** delete) answers 403. The screen hides Manage to match, but
  the server refuses on its own.
- **It applies itself.** Their list holds exactly one stack, so there's nothing to pick
  between — it's applied on load and every field stays editable (a one-off promo
  shouldn't need a call to the office). With no preset linked, the bar says so and the
  calculator still works by hand.
- **A uid that isn't a real row id fails CLOSED** (scoped to `-1`, i.e. nothing) rather
  than reaching the query as `supplier_user_id = NaN`.
- **What this shows them, deliberately:** the live Alias/StockX market, our fee
  assumptions, and the profit/ROI/verdict on the pair in their hand — plus the
  liquidity evidence, which is **our own sales history** (`velocity` from
  `payout/quote.js`). That last one is the only figure here they couldn't get
  elsewhere; it's included because it's what drives the risk band on the verdict. Gate
  it for suppliers if that ever stops being wanted.
- Guarded by `e2e/supplier-payout.spec.js`.

## The same maths drives the buying-request calls (2026-09-05)
`calcCostBreakdown` / `calcPayout` / `dealVerdict` are also what price a line on a
buying request (`docs/context/buy-cart.md`) — deliberately the same functions,
so a cart line and a calculator line can never be priced by two code paths that
disagree. The buyer's own preset fills the stack there too, snapshotted onto the request
so a later edit can't restate what an approver saw. Note the one thing that screen adds:
a **funding target of the SHELF price**, which is a different number from Final cost and
is explained in that file.

## Batch analysis — a whole list at once (2026-08-26)
**"Or price a whole list", at the BOTTOM of the one-pair page**, under the Store cost
step — not behind a mode toggle, and the placement is the feature. Every pasted price is
run through the register that's already on screen, so **one tap on a supplier preset at
the top prices forty rows**. Behind a toggle, every batch meant re-entering a stack that
was right there. (It shipped as a toggle and was moved the same day, for exactly that
reason.)

**Paste → Review → Analyse, and the middle step is not optional.** Parsing a chat message
is guesswork however carefully it's done, so every row lands in an **editable table**
first — you can see what it read, fix a size it misread, and delete the line that was
actually a greeting. Going straight from text to verdicts would let a wrong number decide
a purchase with nobody seeing it happen. (The source falls back to a model when its own
parse looks shaky; this doesn't. A parse you can see and correct beats one that costs
money and can still be wrong in a way nobody notices.)

**Two input shapes** (`src/lib/batchParse.js`), because sellers send two:
- **Grouped** — a header line with the style code (and often a price and a name), then
  `9 x 2` / `9.5 x 1` underneath, groups split by a blank line or a `⸻`. The header's
  price and name carry down to every size under it. `Total: 6 pairs` is a footer, not a
  row.
- **Per line** — a style code, size, qty and price all on one line.

Grouped is tried **first** and only accepted if a header was actually found, because the
per-line parser would happily read `9 x 2` as a nameless row and produce garbage. A line
with no style code is skipped rather than guessed at; a size keeps its letter (`7.5W` is
a different shoe); and a missing cost stays **blank, never 0** — "they didn't say" and
"it's free" produce different verdicts. Capped at 300 rows.

**A style code written with a SPACE counts (`IB8857 141`)** — added 2026-08-26 after a
paste of exactly that came back *"Nothing recognisable"*. It's how people type it, and
failing teaches them the tool is broken rather than that they missed a dash. Whatever the
spelling, it's stored hyphenated and upper-case, so the two forms group together instead
of being priced twice. Two guards keep it honest:
- **Both halves must contain a digit.** Without that, `RM Hemp` out of *"Jordan 4 RM
  Hemp"* reads as a style code and the sizes below it get filed under a shoe that doesn't
  exist. The hyphenated form stays as loose as it was.
- **The size pattern is capped at two digits**, and that cap is load-bearing: an
  all-numeric code like `315121 115` otherwise reads as *"size 315121, quantity 115"* and
  is eaten as a size line before it can be recognised as the header it is. A line that
  parses as a size run is never treated as a header.

**Pricing** is one round trip (`api/payout/batch.js`): rows are grouped by style, and
each style gets the same two lookups `quote.js` does — deliberately the same functions,
so a batch row and a single-pair row can never be priced by two code paths that disagree.
Bounded at **40 styles × 24 sizes, 4 concurrent**, with sizes sequential *within* a style
(they share a cached StockX product; in parallel on a cold cache they'd repeat the same
catalogue calls). One style failing returns an empty result for that style, never a
failed request — and anything past the cap is reported as `skipped` rather than silently
dropped.

**Three deliberate divergences from the source** (`src/lib/batch.js`):
1. **The verdict is ours.** The source calls a Watch on `profit > 0 && roi >= 5`;
   `dealVerdict` says a Buy needs BOTH thresholds and either alone is a Watch. That
   function is what the calculator, the advisor prompt and this all read.
2. **No estimated eBay / Stadium Goods columns.** The source multiplies the Alias ask by
   1.25 and 1.2 and prints them as prices. They're a guess wearing a currency symbol.
3. **The cost stack applies, and the coupon deliberately doesn't.** Two modes on the
   table itself:
   - **Shelf prices** (default) — each pasted price runs through the stack above:
     the three compounding discounts, tax, cashback, and the per-pair tip and shipping.
     A row then shows both numbers, `Cost $115.31 (from $150.00)`, which is the line
     someone checks when a call surprises them.
   - **Already my cost** — the number is the landed cost, exactly as typed. A supplier's
     offer sheet is this: they quote you a price, not a sticker you then discount.

   **The coupon is never applied, in either mode.** It's a flat amount off one
   transaction, not a rate — carrying a $10 coupon into forty rows would quietly take
   $400 off the batch and turn a Pass into a Buy. The line under the table names what the
   stack *will* do in the words of the fields above ("30% store, 8% tax, $5.00 tip…"), and
   says so when the stack is empty; silently applying nothing looks identical to applying
   something. Changing any of it clears the last analysis rather than leaving a stale one
   looking current.

**The gaps are named, and kept out of the totals.** `no_price` (no market for that size)
and `no_cost` (nobody entered one) are counted and printed separately — averaging a blank
into a blended ROI is how a bad batch reads as an acceptable one. Results sort Buy →
Watch → Pass → gaps, and within a status by **line** profit: a $6 margin over forty pairs
outranks $40 over one. Green means "take it", not "the arithmetic came out positive" — an
$11 profit at 11.9% ROI is a Pass and must not read green beside its own red chip.

Suppliers get it too, on their own portal — with their own preset filling the stack
above it. E2E: `e2e/payout-batch.spec.js` (incl. an assertion pinned to $115.31, which is
the number that proves the coupon stayed out — with it, the row would land at $104.51).

## The cost maths (`calcCostBreakdown`) — order is the point
`shelf → store % → promo % → gift card % → coupon → tax → + tip + shipping − cashback`

- **The three percentages compound.** Each comes off what's left, not off the shelf
  price: 30% then 10% on $150 is $94.50, not $90.
- **The coupon is flat and clamped** — a $50 coupon on a $30 balance takes it to zero,
  never negative.
- **Tax applies after the coupon**, to `afterCoupon` only.
- **Two quirks carried over on purpose:**
  1. **Cashback is netted off the total but calculated PRE-tax** (`afterCoupon × %`). A
     real card pays it on the amount actually charged, tax included, so this runs a few
     cents light on a big ticket.
  2. **`totalSaved` is savings off the sticker only** — discounts + coupon + cashback,
     ignoring tax/tip/shipping. It answers "how much did I knock off the shelf price",
     not "shelf minus what I paid". That's why Final cost + Saved ≠ shelf price.

  Both are faithful to the source. Change either one and this screen stops agreeing
  with the numbers people are already trading — so if we *do* change them, say so out
  loud rather than fixing it quietly.

## Markup — listing above the ask (2026-08-26)
A **Markup %** box per platform, beside the fee. The breakdown reads
**`sale + markup − fees = payout`**, with a *Listed at* row for the price the pair is
actually sold at:

```
Sale            $130.00
Markup (10%)    +$13.00
Listed at       $143.00
Fees (9.9%)     −$14.16
Payout          $128.84
Profit           $39.84
ROI               44.8%
```

- **The fee is a cut of the LISTED price, not the ask.** A platform takes its percentage
  of the real sale; charging it against the number you started from would understate the
  fee on every marked-up pair.
- **Per platform, like the fee** — 10% over Alias's ask is a different dollar amount from
  10% over StockX's, and the two are routinely worked differently.
- **Behind an OFF/ON switch in the section header, off by default.** Turning it on
  changes the CALL, so it has to be something someone chose and can see they chose. While
  it's off the markup box isn't rendered at all: a box holding a number that isn't being
  applied reads as though it counts. The number is remembered across a toggle, but only
  applied while the switch is on.
- **With the switch ON the verdict follows the markup** — that's the point of turning it
  on. `marketPayouts` (the same payouts at markup 0) is still computed, because the
  interesting question isn't *"what does the markup pay"* but *"is the markup the only
  reason this is a buy"*, and that needs both.
- **When the markup MOVES the call, the screen interrupts.** An amber
  `.pc-markup-alert` inside the verdict card — flag line **"Markup changed this call"**,
  then both answers named: *"This is a **Buy** because of the markup you set. At the
  market price it's a **Pass** — $6.32 a pair at 6.3% ROI, against $48.85 at 48.8% if it
  sells at your price."* The card's own border goes amber too, so a glance at the big
  green **Buy** can't miss that something qualifies it.
  - It fires on the **call changing**, not on the profit moving — a markup always moves
    the profit, and a note that fires every time is a note nobody reads. A markup that
    leaves the call alone gets one quiet grey line instead.
  - A warning that doesn't say *what* changed just makes people distrust the panel, so it
    quotes the market figures rather than only waving.
- **Blank is 0**, so every number reads exactly as it always has until someone asks for a
  markup. `calcPayout`'s 5th argument defaults to 0, which is why batch analysis and
  every other caller are untouched. `margin` now divides by `listedPrice` (equal to
  `salePrice` with no markup) — that's the price the risk bands should read.

## The payout maths (`calcPayout`)
`listed = sale + sale × markup%` · `payout = listed − listed × fee%` ·
`profit = payout − finalCost` · `roi = profit / finalCost` · `margin = profit / listed`

- **Default fees** (`DEFAULT_FEE_PCT`): **Alias 9.9%** (7% commission + 2.9% ACH),
  **StockX 10%** (7% seller + 3% payment). Defaults, not law — both are overridable
  per calculation for reduced-fee seller programs.
- **A blank fee box means the default, never 0%.** Reading an empty field as zero
  would quietly inflate every payout on the screen; guarded in `feeFor` and covered by
  a test.
- **ROI against a zero cost is 0, not infinity** — a free pair isn't an infinite
  return, it's an unanswered question, and the verdict falls through to "no call".
- **Alias is listed first**, unlike the source, which leads with StockX: Alias is our
  primary market and its prices come from the integration the rest of the app already
  runs on. StockX fills itself too when configured (added 2026-08-22), and stays a
  plain manual box when it isn't.

## Purchasing criteria (T-1427, Alex, built 2026-12-03)
Alex's ask: put the buying rule IN the system — average weekly and monthly sales volume,
profit per product, ROI, and an automatic green light when a product meets the criteria
("sells at least three times a month and makes a minimum of 15% ROI") — so a buy can be
decided without waiting for him. Nothing new was built beside the calculator: the same
screen, cost stack and verdict, judged against a rule that is now a setting.

- **The criteria** — `app_settings.purchasing_criteria` (JSON `{ minRoi, minProfit,
  minSalesMonth }`), defaults `DEFAULT_CRITERIA` = 15 % ROI · $15 profit a pair · 3 market
  sales a month (his example plus the $15 floor the calculator always had; **0 switches a
  criterion off — any of the three**: it leaves the rule sentence, the checks and the call;
  set profit to 0 for his example exactly; with BOTH money criteria off one money rule is
  still in force and is shown as a check and in the sentence: "makes a profit"). `GET /api/payout/criteria`
  (everyone who can use the calculator, suppliers included — the rule is printed under
  every call) · `POST` **admin only** (`criteriaProblems` refuses a wrong value; nothing is
  clamped silently). Server readers: `api/_lib/criteria.js` — `loadCriteria()` (async,
  cached 30 s; a failed read keeps the last good value) and `criteriaNow()` (sync, for
  `repriceLine` and the advisor's prompt after their handler awaited `loadCriteria()`).
  A never-saved or unparsable row = the defaults, reported as `saved: false`.
  Client: `useCriteria()` (`src/lib/useCriteria.js`) — reads once and **re-reads live**
  (`app_settings` is a live table), so an open calculator, an open batch (its analysis is
  cleared when the rule moves) and a buying request never keep judging by a retired rule.
  The hook's 4th value, `ready`, is false until the saved rule was really read (a failed
  read retries); **until then the calculator holds a Buy at Watch** and says the criteria
  are loading — the defaults in hand may be looser than what the owner saved. The quote
  response carries the rule in force too and is used **only while this screen has not read
  the setting itself** (a quote that set off before an admin's change must not put the old
  rule back). Server side a failed read is never passed off as the defaults: `GET
  /api/payout/criteria` answers 503, and the quote sends `criteria: null` until the row has
  really been read (`criteriaKnown`). Batch **Analyse** is disabled until `ready`.
- **Market sales = Alias/GOAT recent sales for that SIZE** (`api/_lib/marketSales.js`, the
  module the buying request already used). **Not StockX**: its official API has no sales
  history at all (`integrations.md`); the owner chose Alias (2026-12-03). `summarizeSales`
  now also gives `sold_90d`, `per_week`, `per_month` and `avg_days` — the averages are over
  90 days when the list reaches that far, else over the days Alias's 200-sale maximum
  covers, never fewer than 30 (`capped` = the maximum came back inside 30 days: "200+", the
  numbers are floors). `POST /api/payout/quote` returns `marketSales: { [size]: summary |
  null }` (null = unreadable, never "no sales"; not read for a run of more than 6 sizes)
  and the `criteria` in force. This is separate from `velocity` (how fast WE sell the
  style, from Shopify), which still drives the liquidity picker and the risk band.
- **The call** — `dealVerdict(payouts, finalCost, liquidity, { criteria, market })`:
  **Buy (the green light) = every criterion met.** The money half is what it always was
  (profit and ROI both → buy, one → watch, neither → pass; with the profit floor off, ROI
  alone decides buy / pass). Then the market: money met but **fewer market sales than the
  rule, or sales that could not be read → Watch**, never a Buy; plenty of sales never
  rescues bad money. The `market` KEY decides whether sales are judged at all: present
  (even `null`) → judged; absent → not (see batch). **"Unreadable" is strict**:
  `aliasRecentSales` returns null (unknown) for a 200 that is not JSON or has no
  `recent_sales` list — only a real empty list is "no sales". `verdict.checks[]` = each criterion
  with pass `true / false / null`, what it has and what it needs; the note says which one
  held it back.
- **On the calculator**: a **Market sales · size N** strip (30 days, 7 days, average a
  week, average a month, sold-for average and range, the window the averages are over),
  the per-criterion checks under the call, the rule in one line (`criteriaSentence`) with
  who set it, and — with admin permission — **Change criteria** (an admin account, or a PH / warehouse account holding the admin-level `manage_access` privilege; owner 2026-12-08. `api/payout/criteria.js` checks it with `requirePrivilege`, read from the DB on every call). **The calculator always passes the
  `market` key**: sales are known only for a size that was picked AND read, so prices
  typed by hand with no size, a read still in flight, or a failed quote are all "unknown"
  → the money shows, the call waits at Watch ("not checked — pick a size" / "reading…" /
  "not read"). Each tap / lookup / clear takes a sequence number (`quoteSeq`) and a reply
  for an older one is dropped — a slow answer for size 9 can't land under "size 10". The
  last-sale date is the EST day (`estDate`). Unreadable sales show a **Try again** button
  (re-reads the DEMAND for the same size and leaves the prices on screen alone); a catalogue miss is cached 60 s, not 12 h, so a bad minute at
  Alias doesn't hold a SKU at Watch for the shift.
- **Where else the same rule applies**
  - **Buying requests** (`repriceLine`): judged on sales when the line carries its
    `market_sales` snapshot **of the line's current size** (read beside the price / by
    Price it; a snapshot of another size — the size was corrected since — is ignored); a
    line with none is judged on the money, as before. Stored verdicts change only when a
    line is re-priced. Sales are saved **in the same write as the call they fed**
    (`priceBuyCartLine` takes `snap.marketSales`; both pricing paths; `onlySize` makes the
    write land only while the line is still the size the read was for), and a size change
    drops the old size's snapshot (`clearBuyCartLineSales`) — a sales number never sits
    beside a verdict it didn't feed. A line with NO call yet (the price read returned
    nothing) still keeps its sales (`setBuyCartLineSalesIfUnpriced`). "What would today's
    rule say" on the row is `judgeNumbers` on the line's STORED profit and ROI (the
    server's own numbers, premium tip included). The row's "why" (`lineCall`) uses today's criteria and
    the snapshot; when that differs from the RECORDED call the row says so ("Watch is the
    call recorded when this pair was priced. Under today's criteria it would be Buy… Re-price
    it to record today's call").
  - **Batch analysis**: the money criteria only (hundreds of rows; nobody reads each
    one's sales) — the panel says so.
  - **The advisor**: its prompt quotes the live rule (`criteriaRule`) — only the criteria
    that are switched on, and it is told NOT to hold a Buy over sales when that one is off.
- Tests: `e2e/purchasing-criteria.spec.js`.
- **Known gap (pre-existing, not changed here)**: a DESK size-only edit keeps the line's old
  prices and verdict until somebody presses Price it (only a buyer's size change is re-read
  in the background). Its old-size sales are dropped now, but the call is still the old size's.
- **Not verified / limits**: the Alias read itself was not exercised in tests (stubbed);
  StockX sales are not available; a stored buying-line verdict is not recomputed when the
  criteria change (it is a snapshot — "Price it" refreshes it).

## The call (`dealVerdict`)
- **Buy** needs **both** ≥ `BUY_MIN_PROFIT` ($15/pair) **and** ≥ `BUY_MIN_ROI` (15%).
  One of the two is a **Watch**; neither is a **Pass**. Their thresholds, kept.
  **Since 2026-12-03 those two numbers are the DEFAULTS of the purchasing criteria
  (above), which an admin can change, and a third criterion — market sales a month —
  can hold a Buy back to a Watch.**
- **No verdict at all** until there's a cost *and* at least one priced platform — an
  empty form must say nothing rather than advise "Pass" on no data.
- **Risk** reads off *margin* (profit ÷ sale), with the bands shifted by **liquidity**:
  the same 15% margin is fine on a pair that sells daily and uncomfortable monthly.
- **Platform spread** only renders with two real quotes. "$120 better on Alias" is a
  lie when the StockX box is simply empty.
- **Best platform = most profit**, counting only platforms with a sale price entered.

## The advisor
The calculator no longer owns a chat panel. The advisor is **app-wide** now — the
floating button on every staff screen (`docs/context/advisor.md`). This screen just
publishes what it's showing via `useAdvisorContext`, so "is this a good buy?" is answered
against the pair in front of you, including what we've paid for that SKU before.

## Roles — and the one deliberate exception
Admin + **warehouse** + PH. Every *other* pricing surface is PH + admin, because the
warehouse doesn't set prices; `api/ph/price-inquiry.js` stays PH + admin. The
calculator is the exception on purpose: it exists to answer "should I buy this",
which is warehouse work, and it's useless to the person actually holding the shoe if
they can't open it. `api/payout/quote.js` is therefore gated
`['warehouse','ph_team']` (admin/superadmin auto-allowed) — it shares Price Inquiry's
engine (`priceInquiryForSkuSizes`), is read-only, and is rate-limited to 30/min with a
20-size cap (the screen only ever asks for one). The StockX side is bounded harder
still by that API's 25,000/day account-wide quota, which is why the client caches the
catalogue for 12 h and market data for 10 min.

## What persists, and what must not
- **Rates persist per device** in `prefs.payoutRates` (`src/prefs.js`): store %, promo
  %, gift card %, cashback %, tax %. They're per store *trip* — the same stack holds
  all afternoon in one shop, and retyping them for every pair is how a wrong number
  ends up in a buy call. A supplier preset writes straight into these,
  so a tap on a chip is also what sticks on the device.
- **Per-pair amounts never persist**: shelf price, coupon, tip, shipping, both sale
  prices, both fee overrides, liquidity. They start empty for every shoe, on purpose.
- **The URL carries the shoe only** (`?sku=`, `?size=`), so a refresh or a link to
  whoever asked comes back to the same pair. The money is deliberately **not** in the
  URL: a shared link that carries someone's cost basis around is a leak, not a
  convenience.


## Scanning the box UPC (2026-12-04)
Alex: *"scan the UPC via a scanner or also via camera … if we scan the UPC, we get the SKU and the
size also."* The Shoe box on the calculator takes a **UPC as well as a style code**
(`src/screens/PayoutCalculator.jsx`, `lookUp`):
- **Only digits — 12–14 of them, or 8** (EAN-8 / UPC-E; spaces between them ignored) = a barcode →
  `api.searchUpc` (`POST /api/upc-search`, the receiving resolver: StockX → Nike → our stock → Alias).
  **Anything with a dash or a letter is a style code** (Puma `408719-02` and Nike `315121-115` are
  digits and a dash) → `api.searchSku`, as before. A UPC is never sent to the style-code search.
- A UPC names one shoe **and one size** (the resolver's `product.scannedSize` — NOT `size`): the shoe is set, the style code replaces the digits in the
  box, and that size is **priced straight away** (`tapSize(size, …, { product, force })` — `product`
  because the new shoe is not in state yet, `force` so scanning the same box twice prices it again
  instead of unticking the size). The "picked the liquidity by hand" flag is read through a ref when
  the quote lands: a new shoe takes its OWN measured liquidity, and a pick made while the scan was
  still out wins. A size the catalogue does not list still gets its own chip. A UPC
  that names no size says so and waits for a tap.
- **Handheld scanner**: it types the digits and presses Enter, i.e. submits the form. After a scan
  the box is focused with its text selected, so the next scan types over it — unless the person has
  already moved to another field (the shelf price), which keeps the focus. **Camera**: the **Scan**
  button opens `CameraScanner` (`mode="product"`: UPC-A / UPC-E / EAN-13 / EAN-8 / Code 128); the
  box is not refocused after a camera scan (on a phone that would raise the keyboard).
- Under the box: `Scanned UPC … → STYLE · size N`, so "did it read the right box?" has an answer.
  Unknown UPC → "No shoe found for UPC … Type the style code off the box label instead."
- Nothing is saved, as everywhere on this page (no `scan_failures` row: that table is the warehouse
  floor's sticker scans). Camera needs HTTPS or localhost.
- Tests: `e2e/payout-calculator.spec.js` → "Payout Calculator — scanning a box UPC".

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`docs/context/page-guide.md`, `src/lib/help/payout.js`,
`e2e/page-guide-payout.spec.js`). Fixed:
- **A supplier list that was not read looked like an empty one.** The first read of
  `/api/payout/presets` failing was swallowed: a supplier read *"No cost stack set up for you
  yet — ask the Stickballman12 team"*, and staff were offered “＋ Add a supplier” over an empty
  manager. Now `presetsState` ('loading' · 'ok' · 'failed'): a failed read says *"The supplier list
  was not loaded."* / *"Your cost stack was not loaded."* with **↻ Try again**, and “Manage” /
  “＋ Add a supplier” only show once the list is read. A supplier's retry applies their one stack,
  as the first load does — unless they changed a cost box (tip, shipping or a rate) since the failed
  read: then their numbers stay and the name is left un-marked (Codex QA). The live re-read still
  applies nothing.
- **A size whose prices were not read kept the last size's prices.** `tapSize` only replaced the
  two “Sale price” boxes when the quote answered, so after a failed read (or a failed basis
  switch) the call under the new size was the old size's. On a failed read the two boxes are now
  emptied, and the red line adds *"The prices of size N were not read. Tap the size again, or type
  the sale price below."*
  A tap on that same size then READS AGAIN (`failedSize`) instead of un-picking it (Codex QA).
- **A new shoe kept the last shoe's prices.** `lookUp` dropped the size and left its prices in the
  boxes, judging the next shoe under its name. When a size was picked, a look-up now empties the
  two boxes too. Prices typed with no size picked are left alone.
- **A refresh kept `?size=` with no shoe behind it** (the shoe is not looked up again on open):
  the card said "Suggested buy · size N — reading our stock…" for ever once prices were typed. The
  size is dropped on open; the style code stays in the box.
- **A stale red line.** “Try again” in the Market sales box now clears the red message before it
  reads, so a failure from the last try does not stay over a read that worked.
- A scan while the guide is open is refused out loud (see page-guide.md).

Found, not changed (owner's call):
- A supplier's Quick view and call card show **our** stock of each size (“Shopify”, “In transit”,
  “We have · size”): `api/payout/batch.js` answers `stock: true` for the supplier role too. The
  supplier guide does not mention those columns.
- On-screen words a supplier also reads: "Alias holds your stock (the basis the PH pages use)",
  "A supplier preset fills all of it at once and is shared with the whole team", and
  "Set by <name>" on the criteria line.
- In the pasted list, pressing “Read the list” a second time replaces the rows, with any fix typed
  in them, without asking (the guide says so).
- While the saved purchasing criteria cannot be read the line says "(Loading the saved
  criteria…)" for as long as it fails (it retries by itself, and a Buy is held at Watch meanwhile);
  it does not say that a read failed.

## Page-guide QA (2026-12-28 EST) — Platform Profit
The scenario review before the "?" guide (`page-guide.md`, `src/lib/help/platformProfit.js`, tests
`e2e/page-guide-ph-tools.spec.js`).
- **A stock list that failed to load left a bare red line and no way on.** It now says "The stock list
  was not loaded." with **↻ Try again** (`loadError`, apart from the pricing `error`).
- **"Price them again in a minute" could not be done** — a priced style has no Price button — and an
  **Alias** lookup that failed said nothing at all (the style read "no ask" on Alias). A style whose
  Alias or StockX lookup did not answer now gets a **Price again** button (`retry`), and the notice
  names the platform and the number of styles for both.
- **No stock at all said "Nothing matches."** It now says "No pair on hand is in this report right now."
- **The 20,000-line cap of `listPlatformProfitStock` was silent.** When the page receives exactly
  20,000 lines it says the list shows up to that many and that styles late in style-code order may be
  missing (it never says more exist).
- **Found, not changed:** a style with more than 24 sizes on hand has only its first 24 priced
  (`MAX_SIZES`); the others read "no ask". The batch endpoint is limited to 20 runs a minute in code
  (the comment in the screen says 6).

