# Inventory (warehouse browse)

## Who can open it
- **Warehouse / admin / superadmin:** `/inventory`, full page.
- **Where it came from** (2026-08-28): every pair's detail carries a block naming its
  **purchase order, batch and tracking number** — or stating outright that it was *not*
  received against a PO. Same component on `/ph/inventory`, since PH reads this page and
  asks the same question. Full rules (including why the tracking number is the pair's own
  BOX, not its batch) in `docs/context/purchase-orders.md`.
- **PH team:** `/ph/inventory` (card in *Pricing & Listing*) — the **same
  `Inventory` component** rendered by `PHTeamApp` with **`canEditStock={false}`**.
  They get search, filters, groups/units, detail + history, listing photos, labels,
  CSV and **Remove pairs** (they already have that on their own grid). Hidden: the
  **status editor** (group, bulk and detail), **Move to shelf**, and **Add note**.
- That split is enforced **server-side, not by the prop**: `items/query` and
  `items/lookup` accept `ph_team`; `items/bulk-status`, `items/shelve` and
  `items/event` stay `['warehouse']` and answer a PH token with 403. `canEditStock`
  only hides buttons that would fail — it grants nothing. Moving stock between
  statuses/shelves is warehouse work, and `sold`/`shipped` cascades off it
  (`statuses.md`); flip the flag *and* the endpoint roles together if that changes.

Component: `Inventory` in `src/App.jsx`. Data: `api/items/query.js` →
`queryItems` (per-VIN rows; returns upc/colorway/gender; ORDER BY vin).

## Correcting a style code (2026-09-17)
`api/items/set-sku.js` (GET preview + POST) · `findSkuSiblings` / `setItemsSku` in db.js ·
`SkuEditModal` in `Inventory.jsx` (the ✎ beside SKU on the item detail, warehouse/admin/PH).
E2E: `e2e/inventory-edit-sku.spec.js`.
**Save looks the code up** when nobody pressed Look up (2026-10-24) — a code saved under the
old name left the 7 Black Pack 15s reading "Air Jordan 16"; a miss still saves the code.

**Why:** a box UPC does not always name one style code forever. Jordan re-coded
553558-100 → 553558-136 for size 10.5 in 2022 and kept the barcode (196149780863), so a
scan of that box resolves to -100 through the catalogue while the box says -136. The
warehouse can read the code on the box; the API cannot. Nothing else on the unit is wrong.
- **One field.** VIN, UPC, size, cost, location, status all stay. The UPC stays on
  purpose — the barcode is the truth about the box; the catalogue's answer was the error.
- **Look up the new code first** (`sku-search`): the name / colorway / image travel with
  it, each only when the catalogue returned one (`coalesce`) — a -136 under a -100's name
  is half a fix. A code the catalogue does not know can still be saved; the name stays.
- **Scope:** *just this pair*, or *this pair and the N others scanned in the same way* =
  same old code **and** same size **and** same box UPC (a unit with no UPC matches on code
  + size within its own batch). Never a different size — the 9 may genuinely still be
  -100. The count is fetched (GET) before anyone commits.
- **Listed pairs are corrected too**, and counted back (`listed` = any `synced_*` or
  `added_to_intel_inv`): our record has to be right, but the listing on the store still
  carries the old code and PH fixes that by hand. The modal and the notice both say so.
- Every unit gets a `note` event: `SKU changed 553558-100 → 553558-136 (name) — reason`,
  with `sku_from` / `sku_to` in `details` so it is queryable.
- Same code → 400; a code that fails `SKU_RE` → 400. No schema change.

## Correcting a size (2026-09-22)
`api/items/set-size.js` (GET preview + POST) · `findSizeSiblings` / `setItemsSize` in
db.js · `normalizeSize` in `src/lib/codes.js` · `SizeEditModal` in
`src/components/SizeEdit.jsx`, opened from the ✎ beside **Size** on the item detail
**and** from the ✎ on each row of a batch's box contents (`BatchPage`).
E2E: `e2e/inventory-edit-size.spec.js`.

**Why:** the size is the one fact at intake **nobody can scan**. A UPC names a size's
box, but plenty of pairs arrive with no readable barcode, a SKU scan answers for whichever
size the catalogue chose, and a `size?` row is typed off the tongue label. "Opened the
box, received the shoe, declared a 9, it's a 9.5" is an ordinary Tuesday — and the only
route back was to **remove the pair and receive it again**, burning its VIN, its shelf and
its history over one character.
- **The pencil is on the batch too, not only the item detail.** The mistake is found by
  the person standing in front of the box they just submitted; making them go looking for
  the pair on another screen is how it doesn't get fixed. `readOnly` (PH's view of the
  batch page) and `canEditStock=false` (PH's Inventory) both hide it; the endpoint itself
  takes warehouse + ph_team, like `set-sku`.
- **Nothing is reopened.** A received box does not have to go back to `pending` to correct
  a size — one field on the unit. (**Edit box** in Receiving opens this same dialog off a
  size chip, `receiving.md`.)
- **The size is normalized server-side** (`normalizeSize`): `US 9.5` → `9.5`, `9 M` → `9`
  (the men's run is written bare, the same reading `upcSizeKey` already takes), apparel
  passes through uppercased. Stock is grouped by `sku + size` on every screen, so a second
  spelling of one size is a row that nothing else matches. A decimal that isn't `.0`/`.5`,
  or anything unrecognisable, is a **400** rather than a stored typo — the modal shows
  what will be saved before anyone commits.
- **Scope:** *just this pair*, or *this pair and the N others received on the same line* =
  same style code **and** same (wrong) size **and** **same box** of the same batch. That
  is the set one typed size produced. Narrower than the SKU version on purpose: a size is
  typed per line at intake, so the same code+size in a *different* box is a different
  declaration and stays put. The count is fetched (GET) first.
- **The box UPC is cleared.** A UPC identifies ONE size's box (`upc-is-per-size`,
  `receiving.md`), so the code on record belongs to the size that just turned out to be
  wrong — keeping it would re-teach the wrong size to everything that reads it. Blank is
  the honest answer; Box Labels / the No-Box prompt put the real one back from the box.
- **GI + Final price are cleared, except where a number is already a claim someone
  else can see**: a pair on a store keeps them (that IS what the listing says, and PH has
  to fix the listing by hand anyway) and so does a **sold/shipped** pair — the same
  closed-sale rule `getItemsForGiRefresh` and `recomputeUnlistedPrices` follow. Everything
  else re-prices at its real size on the next refresh. Alias quotes **per size**: left
  alone, a 9 that is really a 9.5 gets listed at the 9's price.
- **`last_edit_at`/`by` are bumped** so a PH draft opened before the change loses the
  optimistic-concurrency check instead of quietly putting the old size's price back
  (same reason `refreshItemGi` bumps it — `ph-report.md`).
- Every unit gets a `note` event: `Size changed 9 → 9.5 — reason`, with `size_from` /
  `size_to` in `details`. The modal also says out loud that **the label on the box still
  shows the old size** — re-print it.
- **A PO-linked batch's reconciliation moves with it**, by design: the manifest said 9 and
  the box holds a 9.5, so the order really is one short on 9 and one over on 9.5
  (`purchase-orders.md`). The `products` cache is untouched — if the *catalogue* is what
  mis-sized the UPC, the next scan of that barcode still answers the old way.
- No schema change.

## SKU-merge
- **Status filter: In Stock leaves out held pre-sell pairs; *Pre-sell (held for an order)* is its
  own choice** (`status=pre_sell`, not a stored status — `pre-sell.md`).
- Rows are **merged by SKU + status** (regardless of size) via `groupPhRows`
  (shared with the PH report). Each row shows the size breakdown as **qty chips**
  (`SizesQty`) + a total.
- A merged row's checkbox selects **all member VINs** for bulk actions; expand
  shows a per-VIN **Units** list (each links to its detail/history; labels print
  per VIN). Status change on a group applies to all its VINs via bulk-status.
- **A size chip is a filter (2026-09-15).** `SizesQty` takes `onPick`/`active`; on
  Inventory (row, mobile card, and the detail's Sizes line) tapping a chip opens the
  row narrowed to that size (`sizePick[g.key]`, `pickSize`). The Units list, Location,
  and **every action's count** — Print labels (n), Move to shelf (n), Remove pairs, and
  the group Status ("size 7W · 3") — act on the narrowed set. Same chip again, or "Show
  all N", widens it. PH's use of `SizesQty` passes no `onPick` and stays plain text.
  `e2e/inventory-size-chip.spec.js`.

## Features
- Search box: scan a VIN (gun/camera) to open it, or type VIN / SKU / name /
  UPC / colorway. **A shelf code** (`MNH-WH-A2-04`, typed or scanned) returns that
  **shelf's contents** (`queryItems` matches `location_code`); rows/detail show a
  **📍 location chip**. See `locations.md`.
  The chip is coloured **by location** (2026-12-16; `siteColour`, `src/lib/inboundSites.js` — the
  same palette as the Recount banner: Manheim blue, Up to Hill teal, Kready's Farm amber,
  Cristine's Section purple, added places take the next colour). A shelf code or "N locations"
  is a neutral slate. It was green, which read as the In Stock pill beside it (`.loc-chip--site`,
  `--chip`). Other pages' `.loc-chip` are unchanged.
- **A pre-printed 1ID sticker** (`SBM-R-…`) that no pair wears doesn't dead-end in
  "No item found" — the detail view says whether it's **still on the roll, in use,
  voided, or not one of ours**, and a pair wearing one carries a `1ID · in use` chip
  by its VIN. `docs/context/vin-stock.md`.
- **Apparel sizes sort by their own scale** (`apparelRank` / `compareSizes` in
  `src/lib/codes.js`). Both naive readings are wrong in a way that looks like a bug:
  alphabetically it is `L, M, S, XL, XS`, and `sizeNum` reads the **2 inside "2XL"** and
  files a garment among the toddler shoes. Nike writes `XXL` and `2XL` interchangeably, so
  both spell the same rank. Every size list — the PH grid rows and per-size drawer, the
  Costs page, `SizesQty` — goes through `compareSizes` rather than its own `sizeNum`
  sort, so one rule orders them all. Pinned by `e2e/sku-search-fallback.spec.js`.
- **A batch code or a tracking number is a search too** (`queryItems` joins `batch_boxes`):
  a tracking number lists every pair that came in on it, in whichever batches — the way to
  see a box that was received twice (two batches, two sets of VINs, one tracking number).
- **A tracking-number (or batch-code) search is laid out BY BATCH** (owner, 2026-12-08): one
  section per batch + box — a head line with the batch, box, supplier, received day(s), pair
  count and tracking number (`BatchHead`) — then that section's own SKU rows. So a box
  received twice reads as two sections, not one row with the count doubled. `shipmentSearch`
  decides: a keyword of 8+ characters found in EVERY returned row's tracking number, or a
  `B-…` keyword in every row's batch code. Row keys carry the section (`batch#box|sku|status`)
  so the same SKU under two batches expands, picks a size and changes status independently.
  A SKU / name search is unchanged: one merged row. Pinned by `e2e/inventory-received-date.spec.js`.
- **Remove pairs BY VIN** (owner, 2026-12-08 — a box received twice: the pairs to delete are
  the ones whose sticker is not on a shoe). Every unit line in an expanded row has a tick
  (the same `sel` set as the row checkboxes, so ticked pairs also print / shelve / change
  status from the bar). With pairs ticked, the row's button reads **Remove ticked (n)…** and
  the bar has the same button for everything ticked across rows. `RemoveUnitsModal exact`
  then lists exactly those VINs (with batch · box) and deletes them — no "keep N of each
  size", no newest-first. With nothing ticked, **Remove pairs…** is the old count-down.
  Same endpoint (`api/items/delete.js`), same Deleted archive, sold/shipped still refused.
- **"Received" is the pair's own scan day (EST), not the batch's date.** A batch can stay
  open for weeks (B-102717: opened Nov 20, seven of eight boxes scanned Dec 5), so
  `batches.date_received` alone made a Dec 5 pair read "Nov 20". The pair detail prints the
  scan day and adds "batch … dated …" only when they differ; rescale / in-store / existing
  rows keep the batch date. A list row is every pair of a SKU in one status, so its expanded
  panel shows the date SPAN, the batches it holds, and batch · box · day on every unit line
  (it used to show the first VIN's batch as if it covered them all). The date FILTER still
  goes by the batch date — unchanged.
- **Keyword search, not phrase search.** The query is split on whitespace
  (`searchTokens` in `db.js`) and **every** token must match somewhere — any of
  vin / sku / name / upc / colorway / location_code — so "Kobe Air Force" (or
  "kobe air") finds `Kobe Bryant x Nike Air Force 1 Low 'Triple Black'`, which a
  single `%kobe air force%` LIKE never could: those words aren't adjacent in the
  name. Word order doesn't matter and each extra word narrows rather than kills
  the result. Tokens are escaped for `%` / `_` / `\` (legal in a shoe name; an
  unescaped `_` matches any character). Tokens may match *different* columns, so
  a short numeric one ("1") tends to match every VIN and effectively drops out.
- **Day/Week/Month + Custom** date filter (`DateRangeBar` for day/week/month;
  Inventory also keeps a Custom from/to).
  - **A search and a date range compose — the server has always taken both at once**
    (`load` merges `q` with `from`/`to` into one `queryItems` call). Searching still
    **widens** the window to all dates, because a SKU scoped to today usually finds
    nothing and the empty result would read as "we don't have it". Picking a date range
    afterwards is a deliberate *narrowing* and keeps the search (2026-09-18) — the
    Day/Week/Month buttons and the ‹ › steppers all run through `gotoPeriod`, which used
    to clear `q` and so threw away what the user had just typed the moment they tried to
    narrow it. **`Today` is the exception and still clears everything**: it resets
    supplier / status / intake too, so it is a "back to the default view" button rather
    than a date control. Guarded by `e2e/inventory-search-date.spec.js`.
  - The empty state's two remedies both RUN, rather than only staging a filter: **Try
    this month** goes through `gotoPeriod` (it used to set the segment alone, so it lit
    up Month and handed back the same empty table) and **Show all dates** loads its own
    cleared range instead of waiting for Apply.
  The **Supplier** dropdown is the LIVE
  list (`GET /api/suppliers` → `listSuppliers`), not the static `SUPPLIERS`
  constant — that constant is only the fallback if the fetch fails. A vendor
  added during receiving has to be filterable here the same day, so `listSuppliers`
  returns the `suppliers` table **UNION every distinct `batches.supplier_name`**
  (batches received before the name was ever saved still need an option). The
  active filter value is appended if it isn't in the list, so a shared/refreshed
  URL doesn't show "All" over filtered results. Status / **intake** filters
  (intake = receiving | rescale | **in-store**, passed as `kind` to `queryItems`).
- **In-store** units (`b.kind='instore'`) show an **"In-store" chip** in place of
  the PH sync badges (they bypass PH); detail shows "Intake: In-store (store)".
  See `in-store.md`.
- **Click-to-copy** (`CopyText`, same component the PH grid uses — see
  `ph-report.md`): shoe **name** + **SKU** on the list row (desktop table and
  mobile card), **VIN** + **UPC** on each unit in the expanded Units list, and
  name/VIN/SKU/UPC in the single-item detail. UPC is shown **per unit**, never on
  the SKU group — UPCs are per size, and a merged group only carries its first
  unit's. `CopyText` `stopPropagation`s, so **clicking the name copies instead of
  expanding** the row; the caret (and the rest of the row) still expands. On the
  mobile card the SKU line sits *outside* the expand `<button>` — a `role=button`
  can't be nested inside one.
- Bulk **Edit status** → `api/items/bulk-status.js` (`bulkSetStatus`), one
  `status_change` event per VIN; sold/shipped cascades clear sync flags.
- **Print labels** → `LabelSheet` (VIN barcodes, `jsbarcode` CODE128) — a small
  stock-picker dialog, **no on-screen label preview**. Builds an exact-size,
  one-label-per-page **PDF** (`src/lib/labelPdf.js`) instead of `window.print()`
  and hands it to the share sheet / print dialog — see `docs/context/locations.md`
  "Labels" for why (iOS AirPrint mis-scaling + url/date footer) and "One step, not
  three" for the dispatch order.
- CSV export.

## Rapid scan (2026-09-02)
A **Rapid scan** toggle on the search row (persisted per device as `prefs.rapidScan`).
Off — the default — a scanned VIN opens that pair's detail, which is right when you are
looking one pair up. On, a scan **appends to a running list instead of navigating**, so
walking a shelf with a gun stops being scan → read → Back → scan. The camera runs
`continuous` only in this mode; outside it the first scan navigates away and a decoder
running behind the detail view is just battery.

`ScanSession` (in `Inventory.jsx`) renders the list newest-first — the pair just scanned
sits under the operator's thumb. Each row is a button into the full detail, and **the
session survives that trip**: `openDetail` only changes `mode`, so Back comes back to a
list with every scan still on it. Rows carry the same four answers the detail view gives:
a found pair (name · SKU · size · shelf + status pill), a **1ID sticker** with its
`vin_stock` state (reusing `.sr-state`, so an unused sticker is an answer and not an
error), and a plain not-found. Re-scanning a pair already listed **bumps a `scanned ×N`
count and floats it back to the top** rather than stacking a duplicate — on a shelf walk
the same pair genuinely gets crossed twice, and two identical rows read as two pairs.
`isCameraReread` guards the camera only: a gun fires once per trigger pull, so a
deliberate second scan must always count.

It is a **lookup and nothing more** — no staged edit, no bulk commit. Marking a batch of
pairs sold or shelved already has its own screens (`StatusScanPage`, Move to shelf), and
growing a second one behind a scanner is how two screens end up disagreeing about what a
scan means. A shelf barcode still searches that shelf's contents in either mode; it isn't
a pair, so it has nothing to add to a scan list.

Guarded by `e2e/inventory-rapid-scan.spec.js` (six cases, including that the toggle OFF
still opens the pair). Note for anyone writing tests here: **the detail view has its own
`.searchrow`** (the custom-tag row), so "did it navigate" must assert on the
*Back to list* button, not on input counts.

## Listing photos (thumbnails + detail view/delete)
- Every list row shows a `ShoeThumb` — the SKU's listing photo (side view preferred,
  from `queryItems.photo_url`), falling back to `logo.png` when there are none.
- The **item detail** view has a **Listing photos** panel: view each angle (opens
  full size), **delete** a photo (`api/photos/remove`, warehouse/admin), and
  **Download** (single image, or a `.zip` for 2+ via `api/photos/download`).
- Photos are per-SKU (`product_photos`, R2); see `ph-report.md` for the shared
  `ShoeThumb`/`PhotosModal` and the server-side zip (`api/_lib/zip.js`).

## Warehouse location instead of the shelf (2026-12-15)
Owner: *"since we require warehouse to select their location, instead of showing which shelf
the shoe was stored, show the warehouse location they are."* A pair's **warehouse location**
= `items.recount_site` (where it was last counted) else `items.inbound_site` (where it was
received) — `itemSiteKey` / `itemSiteLabel` in `src/lib/inboundSites.js`; names come from the
saved list (`useInboundSites()`, `receiving.md` item 0). Wherever a person is SHOWN where a
pair is, that name is shown; **a pair with no location on record (everything received before
2026-12-14) still shows the shelf it has**, and one with neither keeps the screen's old empty
wording. Switched:
- Inventory: the row chip (one name, or "N locations"), the opened row's Location line, each
  pair's chip (`data-testid="unit-site"`; the shelf code stays in its tooltip), the pair card's
  Location row (`item-site`), a rapid-scan line, the Remove pairs list.
- Stock Check (the pair's verdict line; `pairVerdict` returns `site` = the key beside `shelf`).
- Sold Pairs: the column, search, CSV and Excel — header **Location** (was Shelf); rows carry
  `site` (key) beside `shelf`, `soldWhere(r)` picks.
- My Scans → Received: the line under the status, and the CSV column **Location** (was Shelf).
- Box Labels: the found pair's line and the "pick a VIN" list.
- II Export: the on-screen column **Location** only — the exported file is unchanged.

Server reads that now return `inbound_site` / `recount_site`: `queryItems`, `findStockByCode`
(`items/find` → `site`), `listItemsForStyleKeys`, `listReceivedItems`, `listIiExportItems`,
stock-check's pair (`getItemByVin` already had them).

**Since 2026-12-16 a shelved pair has a location too** (`locations.md` "A shelf belongs to a
saved location"): `db:setup` gave every pair on a shelf with no location on record the
location of its shelf (`items.inbound_site = locations.site_key`), and `shelveItems` does the
same from then on (never overwriting one that is set). So the 595 pairs shelved at Manheim
before locations existed now read **Manheim (Main)** here instead of their shelf code; the
shelf stays in the chip's tooltip and on Locate Shoe.

**Not changed, on purpose:** shelving itself (Locations page, Shelve, Move to shelf,
`needs_shelf`, `location_code` writes), search by shelf code, the Recount lists' "Last shelf"
/ "Shelf on file" columns (they sit beside a Location column and mean the shelf), the
advisor's tools (they hand the model the raw row), empty-box shelves (Box Stock / No Box).
The pick list, the PH grid, Inbound Issues and the Recount card show no shelf at all.

## Status editing
- Per-group dropdown + Save → `bulkStatus(vins, status)`.
- Selling/shipping a unit auto-delists it (clears II/AL/SX/SH) — see `statuses.md`.
- **In Stock ⟺ shelved:** picking "In Stock" for an unshelved unit doesn't write
  a status — it opens **Move to shelf** (server also 409s the raw path). See the
  in-stock invariant in `statuses.md`.

## Move to shelf (put-away from Inventory)
- Places selected units on a scanned shelf **without leaving Inventory** — the
  same op as `/shelve`, reusing `POST /api/items/shelve` (`shelveItems`), so a
  boxed unit flips to **In Stock** at that location (no-box stays no_box but is
  located). Available three ways: a **group** button (all unshelved units of a
  SKU), the **bulk bar** button (all unshelved selected VINs — pick individual
  units via their checkboxes), and the **item detail** view (one VIN).
- The modal scans/types a shelf barcode (camera or gun), resolves it via
  `locationLookup` to confirm the shelf name, lists the units, then **Shelve N
  here**. On success the list refreshes so moved units show their shelf chip.

## Removing pairs (miscount fix) + the Deleted archive
- **On the pair's own page** (detail view, reached by scanning / opening a 1ID — also on
  `/ph/inventory`): **Remove this pair…** (the same modal in `exact` mode with just this VIN;
  on success the page returns to the list, because the pair no longer exists) and
  **🚫 Not sellable…** (same `unsellModal`; the page stays on the pair and reloads it). Both
  are hidden for a `sold` / `shipped` pair; Not sellable is shown disabled ("supplier
  deliveries only") for an in-store / existing / rescale pair or one with no batch, which the endpoint refuses
  (`!it.batch_id || !isDelivery(it.kind)`). The detail live re-read is paused while either modal is open. Guarded by `e2e/inventory-detail-remove.spec.js`.
- **"Remove pairs…"** on an Inventory group (and **"Remove…"** on a PH New Inventory
  row — `ph-report.md`) opens the shared `RemoveUnitsModal` (`components/common.jsx`).
  Both pages use the same component so the two teams never see different behaviour.
- It's a **quantity editor, not a delete button**: each size shows what's on file and
  takes a new "Keep" count, because "there are 3, not 5" is how the warehouse actually
  finds this — nobody knows *which* two VINs were the phantom pairs. Choosing is
  therefore ours: **newest scanned first** (least likely to be shelved, priced or
  listed), and the exact VINs are **named in the modal before anything happens**,
  since this can't be undone from the UI. An optional reason is stored with the record.
- **"Delete entire row"** clears every size in one click (and the primary button then
  says so, plus a line naming the count and size spread). Zeroing thirteen size inputs by
  hand to clear one shoe was the wrong amount of work — but it's the SAME confirm, with
  the VINs still listed, not a separate one-click nuke on the page.
- **The server REFUSES a call over 1,000 VINs instead of slicing to it.** It used to
  `.slice(0, 200)`, which whole-row delete turns into a trap: a big SKU would report a
  clean success while silently leaving stock behind — the exact miscount this feature
  exists to fix.
- **The rows are genuinely DELETED** (`POST /api/items/delete` → `deleteItems`), not
  re-statused. That was the deliberate call: both pages, every pending count and the
  batch's own received total have to read true after a miscount is corrected, and a
  status change can't deliver that. Note the consequence — a PO's received count and
  therefore its reconciliation move too, which is *right* for a genuine miscount.
- **`sold`/`shipped` pairs are refused** server-side and come back as `blocked`: that
  money already happened, and `sales` cascades off `items`. The UI reports them.
- **Archive first, delete second.** `item_events` is `ON DELETE CASCADE`, so deleting
  the item silently takes its whole history with it. `deleteItems` writes a
  `deleted_items` row per unit inside the same transaction as the delete, holding
  `to_jsonb(i)` (the WHOLE row — not a hand-listed subset, which would quietly drop
  any column added later) plus the unit's full `item_events` as JSONB.
  **Both jsonb params are `JSON.stringify(...)::jsonb`** — node-pg serializes a JS
  array as a Postgres *array literal*, so passing `events` straight through writes
  something that isn't JSON and the insert dies on `invalid input syntax for type json`.
- **Deleted page** (`/deleted`, and `/ph/deleted` for the PH team — `DeletedItems.jsx`,
  `GET /api/items/deleted`): every removed pair, newest first, searchable by **SKU** /
  VIN / name with a removed-on date range, and each row expands to the unit's frozen
  history. Home card in *Browse & Reports*; PH home card under *Help*.
- Roles: warehouse + PH team (admin/superadmin auto-allowed via `requireRole`).
  Rate limit is tighter than bulk-status (20/min vs 30) — this one can't be undone
  from the UI, so a stuck button costs real rows.

### Deleting a whole batch (2026-09-16)
**Delete batch…** on the Batch page (warehouse + PH; not read-only views) →
`POST /api/batches/delete { batchId, reason }` → `deleteBatch`. Every pair goes through
`deleteItems` (one `deleted_items` tombstone each, reason prefixed "Batch deleted: …",
so the Deleted page shows them), then the batch row is archived as JSON in
**`deleted_batches`** (`batch_json` = the row + its `batch_boxes` + `shipment_issues`,
which cascade, + the VINs) and deleted. The references that do NOT cascade are cleared
in the same transaction: `purchase_orders.received_batch_id`, `batches.merged_into_batch_id`,
`batches.duplicate_of`. Needs **`db:setup`** (new table).
- **Refused whole while any pair is sold/shipped** (409 naming the count), checked
  BEFORE `deleteItems` — otherwise the live pairs would go and the sold ones would be
  left in a batch that then could not be removed. Remove the unsold pairs instead.
- Consequences are the same as a miscount fix, at batch scale: counts, the PO's
  received total and reconciliation, and the pending queues all move.
- `e2e/batch-delete.spec.js`.

## Check Shopify (live) — what Shopify holds
A **🛍 Shopify** button on every SKU row (table + phone card), every rapid-scan row, and a
single pair's **Listed** line reads Shopify **live at the press** (`GET
/api/items/shopify-check?sku=` → `shopifyLiveForStyle`, no cache; it reads EVERY page of the
style's variants, 250 a page, and answers an error rather than a partial list past 20 pages) and lists what it holds:
each product carrying the style (admin link, ARCHIVED/DRAFT marked "not for sale"), every
size's **quantity and price**, in-stock total on active listings (`shopifyHoldings`,
`src/lib/shopifyCheck.js`). A row opened from a scanned pair highlights that pair's size.
- **Shopify's numbers only — no comparison with ours, no verdicts (user's call 2026-11-03).**
  The flow is Nikki → **II** → **Shopify** → every other platform, so Shopify is the bridge
  to the platforms. Our SH ticks / item records are connected but NOT kept accurate against
  it (II owns that sync, and we can't reach II), so a ticked-vs-live diff is noise.
- **Matching:** bare Shopify search (the style lives in the product TITLE — `shopify.md`),
  kept only where the variant sku IS the code or the code stands alone in the title
  (`IF4396` ≠ `IF4396-103`). Dual codes (`A/B`) read each.
- **Shopify unreadable → the error, no list:** "couldn't see it" is never shown as "none".

## Stock Check (`/stock-check`) — scan anything, one answer; count a size; My Scans
Home → Browse & Listings → **Stock Check** and **My Scans** (admin + warehouse). Alex's ask
(2026-11-04): "scan the shoe and it says you scanned a size 10, we have three — or the VIN
says yes this is / is not in inventory", then audit by scanning every pair.
- **One scan, one call:** `POST /api/items/stock-check { code, size?, countId?, via?, recheck? }`
  (warehouse/PH/admin). `api/_lib/stock-check.js` `resolveStockCode`: **UPC** → shoe + size
  through the receiving resolver (`resolveUpc`: catalogue first, own stock as fallback);
  **VIN** → the pair's record (`getItemByVin`) + its status-change events, no pair → the
  sticker's state (`checkVinStock`); anything else = **SKU** (every size). Then Shopify live
  (`readShopify` = `shopifyLiveForStyle` → `shopifyHoldings`, as 🛍 Check).
- **Every scan is recorded** in `stock_check_scans` under the person (username + name), with
  what it resolved to, the verdict, Shopify's qty for the size, and `via` (scanner / camera /
  typed). "Check again" sends `recheck` and is not logged.
- **The number is Shopify's for-sale quantity** on ACTIVE listings for that size
  (`shopifyForSize`, `src/lib/stockCheck.js`); archived/draft said apart, oversold = 0.
  Unreadable Shopify is said, never shown as 0.
- **Shopify's `committed` is deliberately NOT used.** GOAT and StockX orders are never
  marked fulfilled in Shopify (24,222 orders before 2026-10-20 still read unfulfilled,
  checked 2026-11-04), so committed only grows — one size read available 0 / committed 13.
  A pair sold today but not shipped yet is on the shelf and NOT in the number; the screen
  says: **count after the day's orders have shipped.**
- **The VIN answer is our record** (`pairVerdict`): sold/shipped/used → ❌ Not in inventory
  (with the day), missing → ⚠ "you've found it", pre_sold / issue → in, held; else ✅ In
  inventory + status + shelf. Only as good as the scan-outs: a pair sold without a Mark
  Sold scan still reads "In inventory".

### Counting — the SERVER owns it (`stock_counts`)
`/api/items/stock-count`: GET = my open count (last 12 h — a refresh/closed tab resumes it);
POST `start` (from a recorded scan `scanId` — its shoe/size, the scan becomes #1 — or
`sku`+`size`; optional `vinOnly`), `undo` (newest counted scan → `undone`, kept), `finish`
(re-reads Shopify, `counted` computed from the rows), `cancel`. Shopify is read by the
server at start (`expected_start`) and finish (`expected_end`). One open count per person.
A scan with `countId` is judged by **`countDecision`** (pure): typed SKU never counts; a
different shoe/size doesn't; VIN-only refuses box barcodes; a pair whose record says it
left COUNTS (it's in hand) but is flagged. The client queues scans, start, undo and finish
in order (a scan fired the instant after tapping Count lands in the count).

### "Can it be bypassed?" (checked 2026-11-04, `e2e/stock-check.spec.js`)
- **Editing the tally in the browser / sending `counted:true`** — no effect: the server
  decides and computes the total from its rows.
- **The same VIN twice, even fired at once** — counts once: partial unique index
  `stock_check_scans_vin_once (count_id, vin) WHERE counted AND NOT undone`.
- **Someone else's count** — scan into / undo / finish / cancel / start-from-my-scan → 404.
- **Reading others' history** — allowed for every staff role since 2026-11-11 (owner); suppliers are refused, and PH never gets the PH-excluded kinds.
- **NOT closable — box barcodes:** every size-10 box carries the SAME UPC, so a barcode can't
  tell two boxes apart; one box scanned 3× counts 3. And a box scanned by barcode AND by
  VIN counts twice. → **"Count by VIN sticker only"** (`vin_only`) makes each pair count
  exactly once; reports show "N by VIN · N by box barcode" for every count.
- **Typing VINs off a list instead of scanning pairs** — allowed (a torn sticker), but
  recorded: `entryVia` reads keystroke timing (a gun types a code in a burst, <30 ms/char;
  paste = typed). A HINT — a determined person can fake it — shown as "typed by hand" on
  the count and in the reports.
- **Camera counting identical boxes:** `CameraScanner refireAfterGapMs` (1.5 s while
  counting) lets the same code fire again once it has left the view; a box held still keeps
  decoding and does not re-fire (a flickering decode could, so each scan is listed + Undo).

### My Scans (`/my-scans`) — what each person received, then their Stock Check scans
**Received is the first tab and the default (owner, 2026-11-10: "my scans" = the warehouse
person's own inbounds).** Every pair they scanned in at receiving (`items` rows they created,
any intake: shipment, in-store, existing stock, rescale, empty boxes), newest first, for the
day / week / month (EST, on `items.created_at`). Each row: shoe, SKU, size, VIN, time; the
batch and box it came in, the supplier or store, the PO; and where the pair is now (status,
shelf). A count line above ("42 pairs received · 3 batches · 12 different shoes"). CSV + PDF
(`receivedCsv` / `receivedPdf` in `src/lib/scanReport.js`; the CSV adds tracking and shelf).
- **Matched on `items.created_by`**, which receiving fills with the person's display NAME
  (`user.name || user.username`), not a username. The endpoint matches every spelling it
  knows for that person: the username, `users.name`, and the name on their Stock Check scans.
  A rename later splits a person's history at the rename.
- **Everyone can read everyone's (owner, 2026-11-11)** — warehouse, PH and admin can pick
  Everyone, any approved staff account (`listScanPeople`) or anyone who has scanned;
  **suppliers never** (`requireRole(['warehouse','ph_team'])`). Warehouse opens on Mine,
  admin and PH on Everyone (titled "Scan History"; PH has no "Mine" — it receives nothing).
- **PH reads it at `/ph/my-scans`** (PH home → Look Up → Scan History, same component, no
  Stock Check button). For a PH account the Received list leaves out `PH_EXCLUDED_KINDS`
  (in-store, existing stock, empty boxes — `listReceivedItems({ phSafe })`); Stock Check
  scans and counts are shown as they are.
- Live on `items` (already in LIVE_TABLES). No schema change.
- **Scan time (2026-12-16).** A row reads "scanned 11:02:14 AM EST · box saved 11:39 AM" when
  the pair has `items.scanned_at` (`receiving.md` "Scan time"), else "box saved 11:39 AM EST".
  The list is sorted by `coalesce(scanned_at, created_at)`; the day filter stays on
  `created_at`. **Order** (Newest first / Oldest first, `?order=old`) flips Received and
  Stock Check, and the CSV/PDF follow it. CSV columns: **Scanned at**, **Box saved at**.
- The home card moved from Browse & Listings to **Receiving Shipment Orders**, next to Batches (now the **Receiving** section, 2026-11-13).

The Stock Check part (second and third tabs, as before):
A person's **scan history** (user's call): every Stock Check scan, newest first, then a
**Counts** tab — for a day / week / month (EST, `?dm/da/tab/user` in the URL), live
(`stock_check_scans`, `stock_counts` in LIVE_TABLES). `GET /api/items/my-scans?from&to&user`.
Anyone on staff can read anyone's (see above); **admin and PH open on Everyone** (titled
"Scan History") and can pick one person (anyone who has scanned). **CSV + PDF** per tab (`src/lib/scanReport.js`,
same rows for both; PDF via presell's `tablePdf`). Needs **`db:setup`** (two tables + index).

## All time (2026-11-21)
The date bar has a fifth choice, **All time** (`?period=all`): no `from` / `to` is sent, so
a SKU or a shoe's name is searched across everything ever received; supplier, status and
intake still apply. A typed search always widened to every date — now the bar switches to
All time to say so (it used to keep showing "Week"). `period=all` carries no dates in the
URL, so the mount effect reads it and clears the default week. ‹ › and Today are hidden.
`GET /api/items/query` answers `capped` + `limit` (2,000): it asks for one row more than it
shows, and the page prints "Showing the first 2,000 pairs — more match" above totals that
then cover only those rows. E2E: `e2e/inventory-alltime-batch-search.spec.js`.

## A link that names a size (`?q=<SKU>&size=<size>`, 2026-12-11)
Sold Pairs links each SKU here (`sold-pairs.md`). `?size=` is read once after the search
answers: every row that has that size is opened narrowed to it (the same thing as tapping its
size chip). It is not a search term. Test: `e2e/inventory-size-chip.spec.js`.

## Page-guide QA (2026-12-25) — fixes, and the "?" guide
Found by the scenario review + Codex QA that precede a page's "?" guide (`page-guide.md`):
- **A failed lookup is not a sticker answer.** `openDetail` and Rapid scan's `addScan` fell back
  to the sticker check on ANY lookup error, so a 500 / offline read as *"Sticker not used yet"*.
  Now only on a 404 (`err.status`, set in `src/api.js`).
- **The newest request wins.** `load()` and `openDetail()` carry a sequence number (`loadSeq`,
  `detailSeq`); a slow answer to an older view no longer replaces the list while the controls show
  the newer one.
- **Go is never disabled.** A form whose submit button is disabled ignores Enter, and a scan gun
  ends every scan with Enter — a scan made while the list was loading was dropped in silence
  (this was the "flaky" `inventory-rapid-scan` test).
- The guide: `src/lib/help/inventory.js`, the `guide` element in `Inventory.jsx` (rendered in the
  list and in the one-pair view), `data-guide="inv-search"` on the search form.

### My Scans — page-guide QA (2026-12-25)
A failed load says so with "Try again" (it said "Loading…" for ever). When Received or Stock
Check reaches the server's 5,000-row limit a yellow line says the tab, its totals and the
CSV/PDF leave the older lines out.

### Stock Check — page-guide QA (2026-12-25 EST)
- **A check that fails takes the previous answer off the screen** (its numbers were being read
  as the answer to the new code). The red line names the code that could not be checked.
- **A count scan with no answer** re-reads the count and compares the tally: the page then says
  "+1 … (the answer came late, but it was counted)" or "Not counted … scan it again". A box
  barcode has no once-only guard on the server (a real fix needs a one-time code per scan and
  a schema change — NOT done), so telling the truth here is what stops a blind second scan.
- **Undo / Finish / Cancel with no answer** re-read the count; when it is gone the page says the
  count is closed and that its result is in My scans → Counts (it used to drop it silently on
  the next scan). The same sentence shows when a scan finds the count closed elsewhere.
- **Cancel and "Check again" go through the scan queue**, like Undo and Finish.
- **A failed look for an open count** is said, with "Look again" (starting a new count closes
  the old one).
- The "VINs only" tick is cleared when a different shoe is checked. The log says it lists the
  newest 30 scans.

## Page-guide QA of the Deleted page (2026-12-28 EST)
Fixed in `src/screens/DeletedItems.jsx` before its "?" guide (`src/lib/help/deleted.js`) was written:
- **A read that failed said "0 removed pairs. Nothing has been removed yet."** under the red
  message (or kept the earlier search's rows under the new search's words). Now no list is
  shown: "The list was not loaded. ↻ Try again".
- **A slow answer to an older search could land under a newer one** (one read per change, no
  order kept). Only the latest read counts now, the live re-read included.
- **500 rows looked like the total.** The server sends 500 at most; at 500 the page says
  "This list shows up to 500 removed pairs, the newest first…".
- **Two dates the wrong way round** read "Nothing has been removed that matches this search";
  the empty line now says the dates are the wrong way round.
- **Times had no zone.** The column is "Removed (EST)", and the open history says "Times are in EST."

## On hand / Committed / Available (order ledger, 2026-12-29)
Owner: "we need to see what is on hand, committed, and available." 5 pairs on hand, 2 on orders →
On hand 5 · Committed 2 · Available 3; the 2 scanned out → On hand 3 · Committed 0 · Available 3.
Tests `e2e/inventory-ledger.spec.js`. Definitions are the ledger's, never repeated here
(`order-ledger.md`: `ON_HAND_SQL`, `COMMITTED_SQL`, `availability`, `sizeNumberKey`).

- **On only where `orderLedgerMatching()` AND `order_ledger_start` is set.** `GET /api/items/query`
  then carries `ledger: { on: true, filter, notListed, notListedCount }`; where it is off the answer
  has no such key, the page asks for nothing more and looks as it always did (no "is it on" request:
  the list's own answer says it).
- **One read for the list:** `POST /api/items/stock { skus }` (`api/items/stock.js`; warehouse, PH,
  admin; a POST only because a list holds hundreds of SKUs) → per SKU `{ sizes: [{ size, on_hand,
  committed, available, oversold }], on_hand, committed, available, oversold, holds, held }`
  (`orderLedgerStockMany` + `shoeNumbers`). A two-code SKU is one shoe: its codes are counted together.
- **The numbers are the SHOE's**, every pair we hold, whatever dates / filters the list shows (a row
  can say ×2 for this week's pairs and On hand 5). Every row of a shoe (In Stock, Shipped, No box …)
  shows the shoe's three numbers; **only the In Stock row puts them on its size chips**
  (`LedgerSizes`), so a shipped or held-back pair is never read as committed. No single pair is ever
  marked committed: an order reserves a shoe + size, not a sticker.
- **Available is never negative.** A size with Committed > On hand shows Available 0 and, in red,
  "Oversold by N in size S: more pairs are on orders than we hold." The shoe's Available = the sum
  of its sizes' (so it can differ from On hand − Committed when a size is oversold).
- **Not counted:** pairs we still have that are not on hand (issue, no box, box swap, returned,
  Probably Sold, pre-sold, pre-sell, GOAT-only, waitlist, any custom tag) keep their own row and
  label; one line under the numbers says how many and why (`heldWords`).
- **Committed is a button** (row, or a chip for one size) → `CommittedOrders`: platform, order
  number, ship-by in EST (late in red), "Shipped without a scan" for that exception.
- **Filters** (the "Orders" select, `?ledger=committed|oversold`): applied BY THE SERVER, before the
  2,000-pair cut. `ledgerFilterStyles` turns the filter into style codes and `queryItems({ styles })`
  keeps only pairs of those shoes (any code of the SKU, or the original GS code). Picking one loads at
  once and clears the date window like a search (`period=all`), because the question is about every
  pair we hold. A shoe the filter means that has no pair in the list (an order for a shoe we never
  received) is NAMED in a notice (`ledger.notListed`), not hidden.
- **Pair detail:** a Shipped pair whose scan-out was tied to an order shows "This pair left for
  <platform> order <number> on <date> EST." (`pairLeftFor`, `leftFor` in `items/lookup`; no key otherwise).
- **Live:** `order_units`, `order_ledger_orders`, `scan_outs`, `items` → the numbers are read again
  (and the list too, under a ledger filter).
- **Cost of the read:** style codes are read once per distinct SKU (a regex per pair on every pair we
  hold took many seconds on a busy machine), then joined back to the pairs.
- Components `src/components/InventoryLedger.jsx`; `/ph/inventory` is the same component, read-only.

## Page-guide QA (2026-12-30 EST) — the guide once the ledger is started
The "?" has one object per reader and per ledger state (`page-guide.md`, "Scan Out and Inventory
with the order ledger"); not started = the texts from before the ledger. Fixed with it:
- **A failed read of On hand / Committed / Available says so** (`stockError`, notice
  `inv-ledger-error`, "↻ Try again"). Before, a failed first read left the lines bare with nothing
  said, and a failed later read left old numbers looking current. The notice says which of the two
  it is, and goes when a read works.
- **Guide for the table layout (2026-12-30 EST):** the started texts name the four columns and send
  the reader into an open In Stock line for the table of sizes (`page-guide.md`). On-screen words
  put in line with it: the failed-read notice names the four numbers; the tooltip on the numbers
  says "for the whole shoe … can be larger than the pairs listed on the line" (no claim about
  dates); the “Unavailable” header tooltip says "for example" (its list of reasons is not complete).
