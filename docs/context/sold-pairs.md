# Sold Pairs — the day's Shopify orders, each pair next to our inbound record

`/sold-pairs` (Home → Shelves & Stock → **Sold Pairs**; warehouse + admin) and `/ph/sold-pairs`
(PH home → Look Up → **Sold Pairs**; PH team, same component, since 2026-12-10). Screen
`src/screens/SoldPairs.jsx`, rule `src/lib/soldPairs.js` (pure), endpoint `api/sold-pairs.js`,
Shopify read `shopifyOrdersForDays` (`api/_lib/shopify.js`), our read `listItemsForStyleKeys`
(`api/_lib/db.js`). Tests `e2e/sold-pairs.spec.js`. Asked for by the owner 2026-12-11: "pull
the orders from Shopify, search the SKU on our own records, when was it inbounded and who
inbounded it" — so the warehouse can find the pair. **Read-only**: nothing is marked sold,
nothing is written to Shopify. No table, no `db:setup`.

## What it does
1. Pick From / To (EST days, both included, today by default, at most 31 days — `MAX_DAYS`).
2. The server reads the Shopify orders **created** on those days, live, on every press
   (~3 s for a 170-order day; 250 orders a page through `gqlPaced`). Shopify is asked for a
   UTC range one day wider and each order is kept by its own EST day (`estDate`), so the edge
   of the day is right in summer and winter.
3. One row per **sold pair** (`soldPairs`): a line of 2 is two rows. Cancelled orders are left
   out and counted; so is a pair taken off an order afterwards (`currentQuantity`). An order
   with more than 10 different lines shows its first 10 and the page says so (`cut`).
4. The style code is read from the line **title** (`styleFromTitle` — the variant `sku` is an
   internal number, `shopify.md`); a title with no code falls back to our copy of the Shopify
   catalogue (`shopifyCopyForSkus`). Still nothing → the row says "Shopify shows no style code".
5. Our pairs of those style codes are read in one query and paired by `matchSold`.
6. **Download CSV** = the rows on screen (after the search box and the Show filter), columns in
   the owner's order: **Shoe name, SKU, Size, Inbounded (EST), Inbounded by**, then Location (the pair's warehouse location, else its shelf — `inventory.md`), 1ID,
   Pair status, Pairs on hand in this size, Batch, Supplier, Shopify order, Sold on, Ordered
   (EST), Order shipped, Note. File name `sold-pairs-<from>[-to-<to>].csv`.

7. **Download Excel** (the main button; owner 2026-12-11) = the same rows as a workbook: a
   **Summary** tab (per platform: sold pairs, matched, no pair found, not shipped yet), then
   **one tab per platform** (GOAT, StockX, Stadium Goods …, biggest first). `soldSheets` →
   `buildXlsxBook` (`src/lib/xlsx.js`): dark header band, frozen, filter on; the pair status,
   shelf, "Order shipped" and Note cells are coloured. Tab columns = the CSV's minus "Sold on".

8. **Oldest / latest inbound** (owner 2026-12-11): every row also carries the oldest and the
   latest inbound WE HAVE ON RECORD for that SKU + size — date and who — and how many were
   ever inbounded in it (`oldestAt/By`, `latestAt/By`, `records`). It counts every pair, sold
   and shipped ones too (it is the history of the size, not what is on hand), and is filled even
   when every pair is already taken by another row. On the page: one column; in the CSV and on
   every Excel platform tab: four columns right after "Inbounded by".
9. **The SKU is a link** → `/inventory?q=<SKU>&size=<size>` (`inventoryLink`). Inventory searches
   the SKU (all time — a `q` with no dates), then opens each row that has that size narrowed to
   it (`?size=`, read ONCE in `Inventory.jsx`; sizes compared without spaces / case / "US").
   The other sizes are the chips on the row; "Show all" widens. The size is NOT put in the
   search box: Inventory's search matches VIN / SKU / name / UPC / shelf, not size, so a size
   there would empty the result. That effect is a hook and must stay ABOVE the detail view's
   early return in `Inventory.jsx` (below it, the single-pair view crashes — it did, once).

"Inbounded" = `items.created_at` (the scan at receiving) and "Inbounded by" = `items.created_by`.

## Which of our pairs is shown (the rule — `matchSold`)
Shopify knows a style and a size, **not a 1ID**. So the pair is picked, the same way every time:
- **SKU**: compared as letters and digits only; any code of a two-code SKU
  (`315122-111/CW2288-111`); and `original_sku` (a GS pair received as men's, `receiving.md`).
- **Size**: `sizeMatchKey` (`src/lib/iiExport.js`) — a women's 9 is `9W` however we stored it.
  When no pair has exactly that size, a pair with the **same number and another letter** is
  taken and the row says "Our record says size 9": inside one style code that is one shoe
  written two ways. A size that is not a shoe size ("L") matches as written.
- **Order not shipped yet** → a pair still on hand (status not sold / shipped / missing /
  returned): `in_stock` first, then `needs_shelf`, then the rest; oldest inbound first. None on
  hand → the last pair marked Sold / Shipped, with the note "No pair on hand: …".
- **Order already shipped** (`displayFulfillmentStatus = FULFILLED`) → a pair already marked
  Sold / Shipped (latest change first), else one on hand.
- **One of our pairs is never shown for two rows** of the same list. When every pair is taken
  the row says so (`found: 'taken'`).
- `found`: `here` · `gone` · `size` (we have the SKU, never this size) · `none` (SKU not in our
  records, or no style code) · `taken`.

It is a **pointer for the floor, not a record of the sale**: two pairs of one size are
interchangeable, and the page never claims the shown 1ID is the one that shipped.

## Measured (2026-12-10 EST, live Shopify + a copy of prod)
168 orders → 168 pairs: 99 matched to a pair on our records, 53 with a SKU we never inbounded
(stock from before the app, pre-sell listings), 14 with the SKU but not the size, 1 with no
style code. Most matched pairs were `needs_shelf` with no shelf — the shelf column is only as
good as put-away.

## Gotchas
- Every batch kind is included (in-store, existing stock, pre-sell flags): this is a look-up of
  what sold, **not a PH listing path**, so `PH_EXCLUDED_KINDS` does not apply. Empty-box batches
  (`kind = 'boxes'`) are left out.
- **PH has the page too** (owner, 2026-12-10): `requireRole(['warehouse', 'ph_team'])`, route
  `soldpairs` in `PH_PATHS` / `PHTeam.jsx`, card in `PH_HOME_SECTIONS` (Look Up). The SKU link
  goes to `/ph/inventory` (`inventoryBase` prop → `inventoryLink(sku, size, base)`). Rows are
  NOT filtered by batch kind for PH: PH already sees every pair on `/ph/inventory`, so this
  shows nothing new, and it is a look-up, not a listing path. Suppliers still get 403.
- The match is by order **created** day. An order placed at 11:58 PM EST is that day's.
- 10 reads a minute per person (`rateLimit`); a throttled or failed Shopify read is an error on
  the page, never an empty day.

## Page-guide QA (2026-12-25 EST)
- The sentence about how a pair is picked now says what the code does: In Stock first and of
  those the one inbounded longest ago; another pair of the size when none of that kind is free.
- The counts line says it is for all the days picked when the search or "Show" narrows the list.
- The EST day (max date, "Today") is re-read each minute.
- **Not changed, the owner's decision (2026-12-10, in `api/sold-pairs.js` and `db.js`):** PH
  reads the same list, every batch kind except empty boxes.
