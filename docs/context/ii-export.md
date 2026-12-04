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
| Size | II's sample style by default: men's `9` → `9M/10.5W`, women's → `6.5M/8W`. **Whose size it is** comes from `sizeParts` (the size's own letter, then `items.gender`, then the name) — a bare `8` on a women's shoe is a women's 8. Youth / child go up with their letter (`6Y`, `10C`); anything else as written. Or "as we store it" |
| Acquisition Date | ISO timestamp: the batch's `date_received` at noon UTC, else `items.created_at` |
| Acquisition Cost | the pair's own cost → else the newest cost for the **same UPC** → else for the **same style code + size** → else `0` (owner's rule). A recorded `$0` is a cost |
| Quantity | `1` per pair; or pairs that would upload identically combined into one row |
| Description | empty |

## Which pairs (`listIiExportItems`, `GET /api/ii-export`)
Boxed pairs we hold and could sell through II: `with_box`; status not in sold / shipped / used /
missing / issue / no_box / box_swap / returned / **pre_sold** (the status, which Inventory can set by
hand without the `pre_sell` flag); not `pre_sell`; not on the waitlist (`waitlist_until` in the
future); not **`goat_only`** (never goes on II — `ph-report.md`); not an **in-store buy**
(`kind = 'instore'`: listed to the stores by hand, never through II — `in-store.md`); not an empty
shoe box (`kind = 'boxes'`). Counted "existing" stock IS in (it was on II before).
⚠️ **In-store left out is the standing rule applied, not an owner decision for the recount** — if
the recount relist should carry them through II too, remove `'instore'` from `II_EXPORT_EXCLUDED_KINDS`.
- One query returns everything, **uncapped** (the file must be able to hold all of it; ~15k pairs
  ≈ 5 MB today).
- **Cost fallbacks are worked out in JS from a second query of every costed SHOE** (empty shoe boxes
  excluded: a carton shares the shoe's SKU, size and UPC and costs $3), newest first, sold pairs
  included: same UPC (leading zeros aside) → else the **newest** among pairs sharing **any style
  code** (`skuCodes`: `A/B` and `B` are one shoe, and `KI4559` = `KI-4559`; newest across all the pair's
  codes, not the first code that has one) in the **same shoe size** (`sizeMatchKey`: `9` = `9.0` = `US 9` = `9 M`; a
  women's 9 — `9W` or a bare 9 on a women's shoe — is not a men's 9; an unknown size matches nothing).
- **Not a shoe** → the pair is counted and shown under "Left out: not a shoe size" and is in **no**
  file (Category is Footwear on every row). Two tests: the size is not a shoe size (`shoeSize` /
  `sizeScale`: "9" = "9.0" = "US-9" = "Size 9" = "9-M"; "M", "XL", "6-12", "1-2", "-9", a waist "32",
  "0", "99" are not; adult / youth 1–20, a child's from 0), **or the name says it is clothing or an
  accessory and does not also name a shoe** (`namedNotFootwear`: a garment word — pant, cap, socks,
  hoodie … — with no shoe word beside it; so "Golf Pant" and "Fitted Cap" are out, while *Sock* Dart,
  Air Jordan 11 *Cap* and Gown and SB Dunk *Backpack* stay). It is a reading of the name because there
  is no category column: it will be wrong sometimes, and the "Left out" view is where to look. **A letter written on the
  size wins over the catalogue gender** (`9 M` on a pair filed as Women is a men's 9), which is why
  the export has its own size parser and does not use `normalizeSize` (it drops the M and removes
  every hyphen).
- **After the recount this becomes "what was counted"** — the list source changes, the file does not.

## The page
Settings (all in the URL: `?markup=&size=&rows=&per=&page=&q=&show=`): markup %, size format,
one-row-per-pair or combined, rows on a page (any whole number; 100 / 200 / 500 / 1000 offered). Counts:
pairs, rows, **no price** and **no cost** (both go up as 0; each is a one-tap filter), costs taken
from the same shoe. Search, tick rows (ticks are pairs: kept across pages, searches, setting changes and refreshes),
and three downloads: **selected**, **this page**, **everything listed**. A fold-out shows the heading
and the first rows of the page as they will be in the file.
- **Read-only.** A download changes nothing: no pair is marked exported or listed.
- **Live** (`useLive(['items','batches'])`, at most one re-read every 15 s, paused while a file is
  being built) — and **the list is read again at the moment of every download**: a page or a
  selection is the PAIRS that were on those rows (by pair id, so a combined row neither vanishes
  when its first pair sells nor grows by a pair that arrived since); pairs no longer ours to sell
  are left out and the message says how many.
- **Ticks are PAIRS (pair ids), not rows**: kept across searches, pages, setting changes and
  refreshes. A row shows ticked while every pair on it is; "selected" is the ticked pairs cut into
  rows the way the settings say (so a combined row that gained an unticked pair shows unticked, and
  the file still holds exactly the ticked pairs that are left). Combined rows show every shelf, and
  never mix pairs whose cost came from different places.
- Rows on a page: any whole number from 1 (a page larger than the list is the whole list). Anything
  else → the list shows 100 and "this page" cannot be downloaded. The route itself is admin-gated in
  `App.jsx` (others land on Home; the API is 403).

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
