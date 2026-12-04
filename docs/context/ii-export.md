# II Export (the bulk upload file for Intelligent Inventory)

Screen `src/screens/IiExport.jsx` at **`/ii-export`** — Home → Inventory section, **admin only**
(the route is gated in `App.jsx`; the API is 403 for anyone else). Added 2026-12-04.

## Why
The full warehouse recount is Dec 30–31, 2026. Every listing comes down for those two days, and the
stores go back with **bulk uploads to Intelligent Inventory (II)** instead of the PH team listing pair
by pair. II takes a CSV in its own layout. II confirmed bulk upload works **in chunks**: they suggest
1,500–2,000 rows; **we upload in 1,000s** (owner, 2026-12-04).

## The owner's rules (2026-12-04)
- **This is a reset: everything on the shelf goes through II** — in-store buys too, although day to
  day they are listed by hand (`in-store.md`).
- **Shoes only.**
- **Price** = the pair's Global Indicator + 12 % (markup editable). **A pair with no Global Indicator
  is priced by the pricing rule** the app lists by (`api/_lib/pricing.js`, 8 steps: Global Indicator
  consigned → with you → lowest consigned → lowest with you → last sold consigned → with you →
  highest consigned → with you).
- **Size as it is**: a 10 is `10`; **a W only when it is a women's size** (`7W`). No conversion.
- **One row per style code + size**, Quantity = the number of pairs. A different size is another row.
- **Acquisition Cost**: the cost on the VIN, else on the UPC "or what else", else 0.
- Product ID: the owner is asking II whether it is needed — left empty.

## The file (II's sample "data (39).csv")
Heading, exactly:
`Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,Acquisition Date,Acquisition Cost,Quantity,Description`
UTF-8 with a BOM and `\n` line ends, as II's sample. Rules in `src/lib/iiExport.js` (pure):

| Column | What goes in |
|---|---|
| Product Name | `items.name` |
| Product ID / Description | empty |
| Brand | read off the name (`iiBrand`): what it starts with after a `Wmns` / `GS` prefix, else the first brand named anywhere ("Supreme x Nike…" → Nike). Empty when the name does not say |
| Style ID | the style code; a shoe carried under two (`A/B`, `A-/-B`) goes up under the **first** |
| Category / Condition | `Footwear` / `New` on every row |
| Unit Price | (Global Indicator, or the pricing rule's price when there is none) + the markup, to the whole dollar (`iiUnitPrice`). Neither → `0`. A row of several pairs takes the **highest** of theirs |
| Size | `iiSize`, "as it is": `10`, `7W`, `6Y`, `10C`, `10.5 Wide`; the spellings of one size come out as one (`9.0`, `US 9`, `9 M` → `9`). Whose size it is: the letter on the size, then `items.gender`, then the name (`sizeParts`) — a bare 7 on a women's shoe is `7W`; a letter written on the size wins over the gender. The other setting writes II's sample style (`9M/10.5W`) |
| Acquisition Date | ISO timestamp: the batch's `date_received` at noon UTC, else `items.created_at`; the **earliest** of a row's pairs |
| Acquisition Cost | per pair: its own cost → else the newest for the same UPC → else the newest among pairs sharing any style code in the same shoe size → else none. A row's cost is the **average of its pairs that have one** (so Quantity × cost is what they cost), `0` when none does. A recorded `$0` is a cost |
| Quantity | the number of pairs on the row |

## Which pairs (`listIiExportItems`, `GET /api/ii-export`)
Boxed pairs we hold and could sell: `with_box`; status not in sold / shipped / used / missing /
issue / no_box / box_swap / returned / pre_sold; not `pre_sell`; not on the waitlist; not
**`goat_only`** (never on II — `ph-report.md`; ⚠️ *not asked of the owner for the reset*); not an
empty shoe box (`kind = 'boxes'`). **In-store and counted "existing" stock are in.**
- Uncapped: one query returns everything (~15k pairs ≈ 5 MB).
- Cost fallbacks are worked out in JS from a second query of every costed SHOE (empty shoe boxes
  excluded), newest first, sold pairs included; style codes match without their hyphens
  (`KI4559` = `KI-4559`), sizes by `sizeMatchKey` (a women's 9 is not a men's 9; an unknown size
  matches nothing).
- **Shoes only = the size is a shoe size** (`shoeSize` / `sizeScale`; there is no category column and
  the product name is NOT used). "M", "XL", "6-12", "1-2", a waist "32" are not → the pair is counted
  and listed under "Left out: not a shoe size", in no file.
- **After the recount this becomes "what was counted"** — the list source changes, the file does not.

## Pricing by the rule (`POST /api/ii-export/price`, admin)
In-store and "existing" pairs are never priced by the PH side, and some received pairs have no
Global Indicator either. The page shows how many style codes that is and **Price them by the rule**
asks the endpoint, ten style codes a call (`giForSkuSizes`, ≤ 2 Alias calls a size), until done or
Stop. **Nothing is written to the pairs**: the answers are held by the page (and in
`sessionStorage` `iix_rule_prices`, so a refresh does not ask again) and put on the rows as
`rule_price` / `rule_basis`. The row says which step priced it. A size the rule has no price for
stays at 0 and is counted under "no price".

## The page
Settings (in the URL: `?markup=&size=&rows=&per=&page=&q=&show=`): markup %, size spelling, one row
per style code + size (default) or per pair, rows on a page (**1,000 by default**; any whole number).
Counts: pairs, rows, no price, priced by the rule, no cost, left out. Search, tick rows, and three
downloads: **selected**, **this page**, **everything listed**. A fold-out shows the heading and the
first rows as they will be in the file.
- **Read-only.** A download changes nothing: no pair is marked exported or listed.
- **Live** (`useLive(['items','batches'])`, at most one re-read every 15 s, paused while a file is
  being built) — and **the list is read again at the moment of every download**; pairs no longer
  ours to sell are left out and the message says how many.
- **Ticks are PAIRS (pair ids), not rows**: kept across searches, pages, setting changes and
  refreshes; a row shows ticked while every pair on it is.
- Cells a spreadsheet would run as a formula are prefixed with `'`.

## Still to confirm with II
Product ID; whether `10` / `7W` is the size spelling it wants; whether a 0 price / 0 cost row is accepted.

## Not yet
- Marking what was uploaded (so page 3 is not uploaded twice).
- The Shopify comparison after the upload (what we hold vs what Shopify shows).
- Switching the list to "counted at the recount" once that feature exists.

## Tests
`e2e/ii-export.spec.js`: every column's rule; rows per style code + size; the endpoint (admin only,
each excluded state, in-store in, the cost fallbacks); the price endpoint's access and limits; the
page (1,000-row pages, pricing by the rule with the endpoint stubbed, selected / page / everything
downloads read back from disk, refreshes, phone width).
