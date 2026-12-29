# II Export (the bulk upload file for Intelligent Inventory)

Screen `src/screens/IiExport.jsx` at **`/ii-export`** — Home → Inventory section, **admin only**
(the route is gated in `App.jsx`; the API is 403 for anyone else). Added 2026-12-04.

## Export from New Inventory (2026-12-17)
Owner: *"the user should be able to select a row and export that row in CSV for uploading to II"*
— to test II's layout on a few real rows before the bulk relist.
- **New Inventory** (`/ph/new-inventory`, `PHGrid` with `kind='receiving'`): a tick box beside
  the date on every row (and on phone cards), a tick-all in the header, and **Export for II (n)**
  in the toolbar. PH team, admin and superadmin (`canIi`); not on Rescale Stock or Listings & Sync.
- The press calls `POST /api/ii-export/rows { vins }` (PH + admin; warehouse 403) → the same
  query and rules as this page (`listIiExportItems({ vins })`, plus `PH_EXCLUDED_KINDS`) → the
  browser builds the file with `iiLines` (one row per style code + size) + `iiCsv`, sizes in shoe
  order, named `ii-upload-<EST date>.csv`. Read-only: nothing is marked, nothing is sent to II.
- The heading is II's ORIGINAL one (`Product ID`, left empty), not the `SKU` variant.
- **Price here = the pair's Global Indicator + 12 %; no Global Indicator → 0** (the pricing-rule
  fallback of the full page is admin-only and is not called from New Inventory). The notice under
  the toolbar counts rows with no price, no cost, no style code, and pairs left out.
- Tests: `e2e/ph-ii-export.spec.js`.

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
`Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,Acquisition Date,Acquisition Cost,Quantity,Weight,Weight Unit,Description,Tags`

(Weight, Weight Unit and the style code in the Product Name: owner, 2026-12-22. Description and Tags filled, Weight `4` not `4lb`: owner, 2026-12-26.)
UTF-8 with a BOM and `\n` line ends, as II's sample. Rules in `src/lib/iiExport.js` (pure):

| Column | What goes in |
|---|---|
| Product Name | `items.name` + ` (Style ID)`: "Air Jordan 3 Retro 'World's Best Dad' (IF4396-103)" (`iiFileName`; the screen keeps the plain name; not added twice; no style code → the name alone) |
| Weight / Weight Unit | fixed on every row: `4` / `Lb` (`II_WEIGHT`, `II_WEIGHT_UNIT`) |
| Description / Tags | fixed on every row (`II_DESCRIPTION`, `II_TAGS`): the text II's own export of our products holds ("data (2).csv", 2026-12-26 — one value each across that file). Description = `<p>{STYLE_ID}</p>` + the store's welcome text (HTML); Tags = `{STYLE_TAG},GSYNC,stadiumgoods`. **`{STYLE_ID}` / `{STYLE_TAG}` are II's placeholders and go up as written** — never filled in by us |
| Product ID | empty |
| Brand | read off the name (`iiBrand`): what it starts with after a `Wmns` / `GS` prefix, else the first brand named anywhere ("Supreme x Nike…" → Nike). Empty when the name does not say |
| Style ID | the style code; a shoe carried under two (`A/B`, `A-/-B`) goes up under the **first** |
| Category / Condition | `Footwear` / `New` on every row |
| Unit Price | (Global Indicator, or the pricing rule's price when there is none) + the markup, to the whole dollar (`iiUnitPrice`). Neither → `0`. A row of several pairs takes the **highest** of theirs |
| Size | `iiSize`, "as it is": `10`, `7W`, `6Y`, `10C`, `10.5 Wide`; the spellings of one size come out as one (`9.0`, `US 9`, `9 M` → `9`). Whose size it is: the letter on the size, then `items.gender`, then the name (`sizeParts`) — a bare 7 on a women's shoe is `7W`; a letter written on the size wins over the gender. The other setting writes II's sample style (`9M/10.5W`) |
| Acquisition Date | ISO timestamp: the batch's `date_received` at noon UTC, else `items.created_at`; the **earliest** of a row's pairs |
| Acquisition Cost | per pair: its own cost → else the newest for the same UPC → else the newest among pairs sharing any style code in the same shoe size → else none. A row's cost is the **average of its pairs that have one**, `0` when none does (II holds one cost a row; with some pairs unknown, Quantity × cost is an estimate, and the page says "average of 1 of 2 pairs"). A recorded `$0` is a cost |
| Quantity | the number of pairs on the row |

**What is one row** (`groupKey`): the style code as letters and digits (`KI4559` = `KI-4559`) + the size
**as a size** (`sizeMatchKey`: `9` = `9.0` = `US 9`; a 7 and a 7W are two rows). A pair with no style
code, or a size that cannot be read, is its own row — nothing says it is the same shoe as another.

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
- "On the shelf" today is NOT `location_id`: almost every pair is still `needs_shelf` (shelving
  is only starting with the recount), so the list is every sellable pair we hold.
- **After the recount this becomes "what was counted"** — the list source changes, the file does not.

## Pricing by the rule (`POST /api/ii-export/price`, admin)
In-store and "existing" pairs are never priced by the PH side, and some received pairs have no
Global Indicator either. The page shows how many style codes that is, and **Price them by the rule**
asks the endpoint — ten style codes a call, at most 40 sizes each, each size asked alone and once
more if it comes back empty (`giForSkuSizes`, ≤ 2 Alias calls a size) — until done or Stop.
- **No file can be downloaded while pairs are waiting to be priced** (and a download that finds new
  unpriced pairs in its fresh reading stops and says so). Once asked, a size the rule has no price
  for goes up at 0 and is counted under "no price".
- **Nothing is written to the pairs.** The answers are held by the page and put on the rows as
  `rule_price` / `rule_basis`; real prices are kept in `sessionStorage` (`iix_rule_prices`) so a
  refresh does not ask again, "no price" answers are not (they are asked again next visit). Like any
  style lookup it may cache the style's Alias catalogue id in `products`.
- The endpoint refuses rather than truncates (too many sizes, a size or style code too long).
- Only shoe sizes are asked about.

## The page
Settings (in the URL: `?markup=&size=&rows=&per=&page=&q=&show=`): markup %, size spelling, one row
per style code + size (default) or per pair, rows on a page (**1,000 by default**; any whole number).
Counts: pairs, rows, no price, priced by the rule, no cost, left out. Search, tick rows, and four
downloads: **every page as its own file**, **selected**, **this page**, **everything listed**.
- **Uploading in parts → "Every page as its own file"**: all the files (`…-part-01-of-05.csv`) are cut
  from ONE reading, so every row is in exactly one of them. "This page" re-reads the inventory each
  time: a pair sold between two page downloads would move a row across the page boundary and that
  row would be in neither file. A fold-out shows the heading and the
first rows as they will be in the file.
- **Read-only.** A download changes nothing: no pair is marked exported or listed.
- **Live** (`useLive(['items','batches'])`, at most one re-read every 15 s, paused while a file is
  being built) — and **the list is read again at the moment of every download**; pairs no longer
  ours to sell are left out and the message says how many.
- **Ticks are PAIRS (pair ids), not rows**: kept across searches, pages, setting changes and
  refreshes; a row shows ticked while every pair on it is.
- Cells a spreadsheet would run as a formula are prefixed with `'`.

## Known limit
A garment or cap in a numeric size inside the shoe range (pants in 8, a fitted cap in 7) cannot be
told from a shoe: there is no category column, and reading it off the name was tried and dropped
(Sock Dart, Cap and Gown, Old Skool Cap are shoes). If apparel is held in stock, check the list.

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

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`). Fixed:
- **A markup that is not a number made the list say "No pairs to upload."** No row is built
  without a markup, so the list card took the empty warehouse's words. It now says "The list is
  not shown while the markup is not a number. Fix the markup above."

Found, not changed: "Every page as its own file" says "Downloaded n files" when the browser was
told to save them; a browser that blocks several downloads from one page is not seen by the page.
The guide tells the reader to allow it and to count the files.
