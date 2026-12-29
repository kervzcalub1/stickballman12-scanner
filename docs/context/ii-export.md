# II Export (entering the inventory in Intelligent Inventory)

Screen `src/screens/IiExport.jsx` at **`/ii-export`** (admins, Home → Inventory section) and
**`/ph/ii-export`** (PH team, Look Up). Two tabs: **Enter in II by hand** (`IiEntry.jsx`, the
default, PH team + admins) and **CSV file** (`?tab=csv`, admins only — everything below
"Why" describes that tab). Warehouse and suppliers: no card, 403. Added 2026-12-04; the hand
entry 2026-12-29.

## Enter in II by hand (owner, 2026-12-29) — READ THIS FIRST
**II's bulk upload does not fill its meta fields, so the CSV cannot be used for the relist
after the recount. The team types every shoe into II.** The page is the worklist for that; it
works like New Inventory in that a shoe being worked on is locked, so two people never enter
the same shoe.

- **A ROW is the pairs that were on it when it was taken, and rows are never merged** (owner,
  2026-12-29: "do not add the new batch of shoes to the row that is being worked on or already
  worked, the person might overlook it; add it on a new row; done rows remain on their
  respective rows, do not merge or consolidate them"). `iiEntryRows` (pure,
  `src/lib/iiExport.js`, shared with the server) makes, per style code (`iiShoeKey` — the first
  style code as letters and digits, `KI4559` = `KI-4559`; no style code = `#<item id>`, last):
  - **working** — the pairs somebody took (`ii_entry_claims.item_ids`);
  - **to do** — pairs nobody has taken. Pairs that arrive while the shoe is being worked on, or
    after it was done, land here on a NEW row ("n of this shoe already in II");
  - **done** — one row per finished piece of work (`items.ii_entry_id` = the claim's `id`), each
    with who entered it and when. Two people's work on one shoe stays two rows.
- **Take this row** → `ii_entry_claims` (code PK, one row a holder by a unique index on
  `holder`, `item_ids` = the pairs on the row at that moment). While someone holds a row of a
  shoe, **the new row of that same shoe cannot be taken** ("`<name>` is entering this shoe right
  now. This row can be taken after they finish.") — ⚠️ my choice: two people creating the same
  product in II at once is the overlap the lock exists to prevent. The holder's card says
  "n pairs more of this shoe came in … not on this card". The page sends `beat` every minute;
  **a hold nobody keeps alive for 10 minutes (`II_CLAIM_MINUTES`) is free again.** An admin can
  **Release it** for anybody.
- **Prices are pulled fresh at the take** (`action: 'price'`): `giForSkuSizes` (the 8-step
  pricing rule) for every size of the row, kept on the claim (`prices`, `priced_at`) so a
  refresh shows the same numbers; **Pull the prices again** repeats it. Unit price for II =
  market + 12 % (`DEFAULT_MARKUP`, fixed here so everyone types the same number), whole dollar.
  The price saved on our record is shown beside it for comparison only. **Nothing is written to
  `items.global_indicator`.** A size the market has no price for reads "Ask an admin for this price."
- **The card of the row in hand** shows what to type: Product Name (with the style code), Style
  ID, Brand, Footwear / New, Weight, Tags, Description (Copy buttons), then one line per size:
  quantity, market price today, unit price, acquisition cost, acquired date. When the shoe is
  already in II from an earlier row it says so ("Add only the quantities above to that product").
- **Done** marks the pairs of the TICKED sizes — only pairs of the held row: `items.ii_entered_at
  / ii_entered_by / ii_entered_price / ii_entry_id`, and frees the row, in one transaction
  (`iiEntryDone`). An unticked size goes back to To do. A Done that names no pair of the row is
  refused and the row stays held. **This mark is NOT `added_to_intel_inv`**: 9 pairs in 10
  carry that tick from before the recount.
- **Give the row back** marks nothing. **Not entered after all** (Done tab, two taps) takes the
  marks off ONE done row (`undo` + `entry`) — only off pairs we still hold to sell; a pair of the
  row that has since sold keeps its mark and stays on the done row (`kept`).
- An admin's **Release it** names the hold it saw (`claim` = the claim's id): a newer hold on
  the same shoe is never the one released.
- **🕘 History** on every row (like New Inventory's): the style code's `ii_entry_log`, oldest
  first, as sentences (`iiHistoryLine`) — took (with the sizes), marked, gave back, released by
  an admin, hold ran out, put back on To do — each with the name, the time (EST) and the row
  number. The lines of the row that was opened are bold.
- Tabs: To do · Being worked on · Done, each with its count of rows; search; 50 rows a page.
- **Live**: `ii_entry_claims` is in `LIVE_TABLES`; on a change the page asks
  `GET /api/ii-export/entry?light=1&since=` (the claims + the pairs marked since) instead of the
  whole list. **A pair received, counted, sold or re-sized shows without a refresh too**
  (`useLive(['items','batches'])`, the whole list, at most one re-read every 20 s, paused during
  the person's own action).
- **A holder is the account + the browser** (`ii_entry_claims.holder` = `username|device`; the
  page keeps its own id in `localStorage` `iie_device` and sends it). The env `admin` login is
  shared, so two people on it are two holders, each with a row of their own; the other one
  reads "Admin (on another device)". Same idea as `edit_locks.holder_id`.
- **Done and the price pull act on THE claim** (its `id`, this holder, still alive): a hold
  that ran out marks nothing (409 `lost`), and prices asked for one claim never land on a later one.
- **A done row keeps every pair it was done with, whatever became of it** (`iiEntryMarkedItems`
  is merged into the rows): a pair that sells after the relist stays on its done row. Only a
  pair removed to the Deleted archive leaves it (the History keeps the count).
- **Codex QA round 2 (same day):** fixes 1-3 confirmed; six new findings, fixed: admin release
  of a newer hold, undo of a pair that sold, storage blocked = bare account as holder (now a
  per-page id), History not bolding a working row, the "page was closed" wording, a list read
  finishing after the person's own action (`stamp`); a unique index on the claim `id`. Left
  for the owner: PH seeing acquisition cost. Not re-reviewed.
- **Codex QA, 2026-12-28 EST** (read-only, asked for by the owner): 8 findings. Fixed: Done on a
  hold that ran out; the shared login as one holder; done rows losing sold pairs; prices landing
  on another claim. Not a defect: "PH does not see in-store / existing stock" (the PH exclusion
  in `listIiExportItems` applies only with `vins`; here PH DOES see them — see the open point
  below). Left as is: marks with no `ii_entry_id` grouping together (only `iiEntryDone` writes
  a mark, always with one); the light feed not dropping rows (the 20 s full re-read does); a
  take that collides answers "Try again". Codex did not re-review the fixes.
- ⚠️ **Open for the owner:** this page shows the PH team in-store and counted old-stock pairs
  (`PH_EXCLUDED_KINDS`), which everywhere else never reach them. It follows the 2026-12-04 rule
  "this is a reset: everything on the shelf goes through II, in-store too" now that PH does the
  entry — not yet confirmed for PH.
- Endpoint `api/ii-export/entry.js` (GET full / light / `?history=CODE`, POST `take · price ·
  beat · release · done · undo`), db functions `iiEntry*` in `api/_lib/db.js`. Tests:
  `e2e/ii-entry.spec.js`.
- **My choices, not confirmed by the owner:** markup fixed at 12 % on this tab; a hold runs out
  after 10 minutes without the page open; the new row of a shoe waits while its other row is
  being worked on; anyone on the PH team can take a mark off (it is in the History); the PH
  team sees acquisition cost here (they already do in New Inventory's Export for II); fresh
  prices are not saved to the pair.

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
