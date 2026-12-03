# II Export (the bulk upload file for Intelligent Inventory)

Screen `src/screens/IiExport.jsx` at **`/ii-export`** — Home → Inventory section, **admin only**.
Added 2026-12-04.

## Why
The full warehouse recount is Dec 30–31, 2026. Every listing comes down for those two days, and the
owner's plan is to put the stores back with **one bulk upload to Intelligent Inventory (II)** instead
of the PH team listing pair by pair. II takes a CSV in its own layout. The owner wanted the export
built first so the upload can be tried with II: *"generate the entire list … or by 100, by 200, or we
can set the number … every page, or the selected shoes on that page, exported into CSV."*

## The file (II's sample "data (39).csv", 2026-12-04)
Heading, exactly:
`Product Name,Product ID,Brand,Style ID,Category,Condition,Unit Price,Size,Acquisition Date,Acquisition Cost,Quantity,Description`
UTF-8 with a BOM and `\n` line ends, as II's sample. Rules in `src/lib/iiExport.js` (pure):

| Column | What goes in |
|---|---|
| Product Name | `items.name` |
| Product ID | **empty** — the owner is asking II whether it is needed |
| Brand | read off the name (`iiBrand`): what it starts with after a `Wmns` / `GS` prefix, else the first brand named anywhere ("Supreme x Nike…" → Nike). Empty when the name does not say; never guessed from the style code |
| Style ID | the style code; a shoe carried under two (`A/B`, `A-/-B`) goes up under the **first** |
| Category / Condition | `Footwear` / `New` on every row |
| Unit Price | **Global Indicator + the markup (12 % default, editable), to the whole dollar** (`iiUnitPrice`). No GI → `0` |
| Size | II's sample style by default: men's `9` → `9M/10.5W`, women's `8W` → `6.5M/8W`; youth / child / anything else as written. Or "as we store it" |
| Acquisition Date | ISO timestamp: the batch's `date_received` at noon UTC, else `items.created_at` |
| Acquisition Cost | the pair's own cost → else the newest cost for the **same UPC** → else for the **same style code + size** → else `0` (owner's rule). A recorded `$0` is a cost |
| Quantity | `1` per pair; or pairs that would upload identically combined into one row |
| Description | empty |

## Which pairs (`listIiExportItems`, `GET /api/ii-export`)
Boxed pairs we hold and could sell: `with_box`, status not in sold / shipped / used / missing / issue
/ no_box / box_swap / returned, not `pre_sell`, not on the waitlist (`waitlist_until` in the future),
and not an empty shoe box (`batches.kind = 'boxes'`). In-store and counted "existing" stock ARE in.
One query returns everything (cap 60,000, `capped` said on the page); the two cost fallbacks are
`DISTINCT ON` CTEs over all items, sold ones included (a sold pair still tells what that shoe cost).
**After the recount this becomes "what was counted"** — the list source changes, the file does not.

## The page
Settings (all in the URL: `?markup=&size=&rows=&per=&page=&q=&show=`): markup %, size format,
one-row-per-pair or combined, rows on a page (10–5000; 100 / 200 / 500 / 1000 offered). Counts:
pairs, rows, **no price** and **no cost** (both go up as 0; each is a one-tap filter), costs taken
from the same shoe. Search, tick rows (kept across pages; cleared when a setting changes the rows),
and three downloads: **selected**, **this page**, **everything listed**. A fold-out shows the heading
and the first rows of the page as they will be in the file.
- **Read-only.** A download changes nothing: no pair is marked exported or listed.
- Cells a spreadsheet would run as a formula are prefixed with `'`.

## Not confirmed with II (each is one setting or one rule)
Product ID; the size spelling; one row per pair vs combined; whether a 0 price / 0 cost is accepted;
how many rows one upload takes; how long II takes to push to the stores.

## Not yet
- Marking what was uploaded (so page 3 is not uploaded twice) — wait for how II takes the file.
- The Shopify comparison after the upload (what we hold vs what Shopify shows).
- Switching the list to "counted at the recount" once that feature exists.

## Tests
`e2e/ii-export.spec.js`: every column's rule, combined rows, CSV quoting, paging; the endpoint
(admin only; each excluded state; the two cost fallbacks); the page (page / selected / everything
downloads read back from disk, settings reach the file, phone width).
