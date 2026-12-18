# Existing Stock (old stock counted in)

Stock that predates this system: already sitting on the shelves, and **already
listed to II and the stores** long before the app existed. Counted in so the
warehouse can locate / label / sell-and-ship it like anything else — but it is
**invisible to the PH team**, who have nothing to do with it. Tagged
`batches.kind='existing'`; same `items`/`batches` model as everything else (a split
table would mean re-implementing shelve/locate/labels/no-box/sold-shipped). See also
`in-store.md`, `locations.md`, `statuses.md`, `data-model.md`.

> The **Box Labels** tool (`no-box.md`) is the other producer of `kind='existing'`
> units — one at a time, sending `noShelf: true` with no `locationCode`, for a pair
> being re-boxed in hand (no location either). The Recount's "add a pair" is a third.

## The surface
> **No Home card since 2026-12-17** (owner): the intake was a one-off job (647 pairs, almost all
> Aug–Sep 2026) and the Recount takes in an old pair the same way (blank sticker → box). The page
> still opens at `/existing-stock`; the Recount's Progress tab links to its **Counted old stock**
> tab. Planned: retire the intake after the recount, move the list + Shopify check to a Stock page.

**Count Existing Stock** (`/existing-stock`, `src/screens/ExistingStock.jsx`) —
Home → **Shelves & Stock**, right after Recount (moved out of the grey "Setup & Help"
section on 2026-12-16: it is stock work, the owner did not see why it sat with the help).
**admin + warehouse only** (`ph_team` short-circuits to `PHTeamApp` and never reaches this
router). Two tabs (`?tab=`): **Count** and **Counted old stock** (the list + the check
against Shopify, below).

## Location first, shelf optional (2026-12-16)
Owner: *"Do the same changes also for the count existing stock."* The warehouse no longer
shelves, so the count is filed under a **warehouse location** — the saved list
(`inbound_sites`, `useInboundSites()`, the same dropdown as Receiving and the Recount).
- **"Counting at" is required** and is the first thing on the screen. It lives in `?site=`
  (as on the Recount), so it stays picked from one save to the next and survives a refresh.
  Nothing is scanned without it ("Pick where you are counting first."). There is no "add
  new" here: Receiving owns add / rename.
- **The shelf is optional** ("Shelf — optional"): scan a shelf barcode or tap **Pick shelf**
  and the pairs are shelved on save, as before; with none they are saved at the location only.
  A scanned shelf **must belong to the picked location** (`locations.site_key`): if not, the
  screen (and the server, 409) say "Shelf A2-04 is at Manheim (Main), not at Up to Hill.
  Change the location, or scan a shelf at Up to Hill."
- **Changing the location with un-saved rows is refused**, the same as switching shelves.
- **Commit**: `batch.inboundSite` = the picked key, kept for `kind='existing'` (it was
  shipment-only): on the batch and on every pair (`items.inbound_site`). **The server does not
  require a location** — Box Labels (`noShelf`), the Recount and dozens of specs post without
  one — but it refuses an unknown key (400) and accepts a count only with a shelf, OR a saved
  location, OR `noShelf: true`; none of the three is still a 400. A count sent with a shelf
  and no location takes the shelf's.
- **No shelf → `needs_shelf`** (a no-box pair → `no_box`), exactly as Box Labels' `noShelf`
  path: VIN labels print the same, the pairs are still `kind='existing'` (PH-excluded, all
  four sync flags true), and they can be put on a shelf later.

The older description below is the with-a-shelf path.

Deliberately **not** the receiving wizard: these pairs have no shipment, supplier,
tracking or cost to capture, and there can be thousands of them. It's a continuous
loop, closer to Shelve/Put-away than to intake:

0. **Pick where you are counting** (required, above).
1. *Optional:* **scan the shelf** you're standing at (`isLocationCode` → `api.locationLookup`,
   or the `ShelfPicker`). It stays pinned across pairs.
2. **Scan each box UPC** (or type a SKU) → `searchUpc`/`searchSku` fills
   name/image/sizes. Same SKU + same size **bumps the qty** instead of stacking
   rows. A code the catalogue can't size lands with an empty size and is flagged —
   **Save is blocked until every row has one**.
3. **Save** (or **Save shelf**) → commit, then **Count more** / **Next shelf**.

Switching the location or the shelf with un-saved rows is refused (save or clear first), so
a count can't silently land in the wrong place.

## Commit (`POST /api/batches/commit { kind:'existing', locationCode, … }`)
- The shelf is resolved **before `createBatch`** — a bad/inactive shelf 404/409s with
  nothing written, rather than leaving a committed batch of unshelved pairs behind.
- After `insertItems` + `insertIntakeEvents`, the same request calls
  **`shelveItems`** — the normal put-away path — so `status='in_stock'`,
  `location_id`, `location_code` and the `shelved` event all match a hand put-away.
  **No `needs_shelf` round-trip:** the pairs are already physically on the shelf.
- **No-box pairs are refused by `shelveItems`** (a boxless shoe isn't sellable) and
  stay `no_box` → the warehouse **No-Box queue**. The count is returned as
  `shelved.noBoxBlocked` so the screen can say so.
- **GI enrichment is skipped** (`PH_EXCLUDED_KINDS`) — a PH concern, and these are
  already priced on the stores.
- `insertIntakeEvents` writes a distinct **`counted`** event ("Counted into existing
  stock"), not `received` — nothing was ever delivered.
- It also sets `added_to_intel_inv / synced_alias / synced_stockx / synced_shopify
  = true`. That's the truth, and it doubles as a **backstop**: even if a PH query
  ever missed the exclusion, these read as fully synced and can't inflate a badge.
- Response carries `shelved: { updated, noBoxBlocked, location }`. The pairs have **no
  VIN stickers yet**, so the screen goes straight to the **`LabelSheet`** print dialog
  — the one part of this that can't fix itself later. The "counted in" summary is held
  back until that dialog closes, so two modals never stack.

## Counted old stock + Check against Shopify (2026-12-16)
Owner: *"I wanna have a list there of all scanned old stocks, and I want to have a checkbox for
the grouped SKU, and then verify it against Shopify … It is also essential to detect whether
there is an old stock that is not being listed."* Second tab, `?tab=counted`
(`src/screens/ExistingStockList.jsx`); the Count tab stays mounted underneath, so a
part-counted list is not lost by looking.

**The list** — `GET /api/existing-stock/list?q=&site=&verdict=&limit=&offset=`
(`listExistingStock`; warehouse + admin, **PH 403**; no cost fields). Every old-stock pair
**we hold**: `batches.kind='existing'` and status NOT in `sold · shipped · missing · used ·
pre_sold` (so needs_shelf, in_stock, no_box, box_swap, issue, returned count; removed pairs
are in `deleted_items`, not here). Grouped by SKU (upper-cased, trimmed; pairs with no SKU
are one group that cannot be ticked): photo, name, SKU, pairs, each size's count, the
location(s) (the `itemSiteKey` rule, shelf's location as the fallback), who counted last and
when. Search by name / SKU (`?q=`), filter by location (`?loc=` — only the pairs AT that
location are counted then), 50 a page with "Show more".

**Check against Shopify** — tick SKUs ("Select all (shown)", a count of ticked) → the button
→ `POST /api/existing-stock/check { skus }`. **The server does the run**
(`api/_lib/existing-check.js`): the request answers at once with the run, then one SKU at a
time: `existingCheckCounts` (ours) + the live Shopify read + `skuVerdict` → saved in
**`existing_shopify_checks`** (the latest answer per SKU, with `checked_at` + `checked_by`).
The screen follows live (`useLive` on both tables) and shows "Checking n of m".
- **Shopify is read the way 🛍 Check Shopify and Stock Check read it** — `readShopify` →
  `shopifyLiveForStyle` → `shopifyHoldings`, sizes through `sizeKey`. No second matcher. A
  dual code (`A/B`) reads each. A GS pair received as men's is compared as the men's code and
  size it is filed under (`items.sku` / `items.size`), because that is what is listed.
  **READ-ONLY: nothing here writes to Shopify.**
- **Which number drives the answer: ALL the pairs we hold of that SKU + size** — old stock AND
  received / in-store stock (never an empty box), same status rule as the list — because
  Shopify's number covers both. The old-stock count is shown beside it, never compared on its
  own. The screen says so in one sentence. Shopify's number = for sale on ACTIVE listings
  (an oversold negative is 0), as on Stock Check. Only sizes that HAVE old stock get a row.
- **One answer per size** (`sizeVerdict`, `src/lib/existingCheck.js`, pure): **Match** ·
  **Shopify has more (by n)** · **Shopify has fewer (by n)** · **Not listed on Shopify**, said
  four ways: *no listing for this shoe* (no product carries the style) · *the listing does not
  have this size* (an active listing, no variant of that size) · *this size is listed with 0
  stock* · *the listing is draft or archived* (the size is only on a product that is not
  ACTIVE, or there is no active listing at all). **Per SKU: the loudest** — not listed (red,
  a red bar on the row), then mismatch (amber), then match (green).
- **Shopify could not be read → "Could not check"** for that SKU (grey, the error, no table,
  no number) — never blank and never "not listed". A throttled read is tried twice more.
- **Pacing / cap**: 200 SKUs a press (`EXISTING_CHECK_MAX`; 400 → "Check 200 at a time"),
  one run at a time (409 while one is going), 500 ms between SKUs (`EXISTING_CHECK_GAP_MS`;
  a SKU is one Shopify call per style code, more only when a style has over 250 variants).
  **One run is held by the DATABASE**, not by server memory: the unique partial index
  `existing_check_runs_one_running` allows one `status = 'running'` row, and
  `createExistingCheckRun` closes a dead run + inserts in one transaction (the loser of two
  simultaneous starts gets the 409). `existing_check_runs.updated_at` is the heartbeat — the
  worker touches it every 20 s, so a slow SKU never looks dead; a run untouched for 90 s (the
  server restarted) reads as **stopped** and the screen offers **Check the rest**
  (`POST { resume: runId }`). A worker whose run was closed under it stops at its next step
  (`stepExistingCheckRun` → false), so a SKU is not checked by two workers.
- **After a check**: filter chips All · Not listed · Mismatch · Match · Could not check · Not
  checked yet (`?v=`), and **Download CSV** (`GET …/check?export=1` → `existingCheckCsv`:
  SKU, Name, Size, Old stock, All we hold, Shopify, Verdict, Location, Checked (EST), Checked
  by; one line per size; formula-leading text gets a leading apostrophe; a failed check has a
  BLANK Shopify cell, not 0).
- The saved answer is a snapshot: it is not recomputed when pairs are counted in or sold
  afterwards — check again (the time and the name are on every row).
- **Tests never ask the real store**: `EXISTING_CHECK_SHOPIFY_URL` (refused when
  `NODE_ENV=production`) points the read at a fake that answers what `shopifyLiveForStyle`
  answers; everything after it is the real code. `playwright.config.js` sets it.

Tests: `e2e/existing-stock-shopify.spec.js`.

## PH exclusion (the hard invariant)
`api/_lib/db.js` exports **`PH_EXCLUDED_KINDS = ['instore','existing']`** — one list,
because the exclusion must hold at *every* PH read/write path. Guarding only the
obvious one is how in-store leaked onto the PH Rescale grid before (`in-store.md`).

Used as `(b.kind IS NULL OR b.kind <> ALL(${PH_EXCLUDED_KINDS}))`. **The `IS NULL`
half is required** — these are `LEFT JOIN`s and `NULL <> ALL(...)` is `NULL`, which
would silently drop every batchless row.

| Path | What it would leak |
|---|---|
| `phListItems` (receiving/admin **and** rescale branches) | the pairs on PH New Inventory / the admin Report |
| `pendingCounts` | inflated `not_ii/alias/stockx/shopify` badges |
| `phUpdateGroup` | a PH write landing on old stock (row is skipped) |
| `getItemsForGiRefresh` | "Refresh prices" re-pricing it |
| `recomputeUnlistedPrices` | a margin change re-pricing it |
| `rescaleItem` / `POST /api/items/rescale` | **allowed since 2026-12-18** (owner): the pair goes on PH's Rescale list while `restock_pending` is set, and only there (`PH_RESCALE_KINDS`, `rescale.md`). Was a 409. |

⚠️ **`pendingCounts` keeps `is_instore` separate from `ph_managed`.** The In-Store
Listing badge means *specifically* in-store; keying it on "everything PH ignores"
would pour every counted old pair into Brent's In-Store Listing worklist.

Re-shelving existing stock is **"Move to shelf"** (a transfer), which stays allowed.
Rescale is allowed too since 2026-12-18 (row above).

## De-listing
**None.** When an existing pair sells, marking it sold/shipped here is inventory
truth only; its store listings are managed wherever they are today. There is
deliberately no worklist (unlike In-Store Listing).

## Where it's flagged in the UI
`IntakeChip` (`components/common.jsx`) is the one place the chip is defined — it
renders for `existing` and `instore` only, and **nothing for ordinary received /
rescaled stock**. No chip = normal stock: tagging the 95% case would be noise on
every row. `mixed` renders "Part existing" for a grouped row where only some units
are that kind.

- **Inventory** — the chip replaces the PH sync badges (they'd always read the same
  for this stock) via `intakeChip()`; filterable via **Intake → Existing stock**;
  item detail reads "Intake: Existing stock (origin)".
- **Locate Shoe** (`locations.md`) — this is the one that matters operationally:
  someone pulling a pair needs to know it's pre-system stock **before** they pull it.
  Flagged in three places: the **SKU group header** (groups collapse when there are
  several hits, so a chip only on the rows would be invisible exactly when scanning
  the list), each **unit row**, and the **shelf contents** view.
  ⚠️ In the unit row the chip is **stacked under the VIN, not inline** — inline it
  ellipsed the VIN to zero width at 390px, and losing the number you actually scan
  is worse than losing the chip. An e2e assertion pins the VIN's rendered width.
  `listItemsAtLocation` had to gain `b.kind` (+ a `LEFT JOIN batches`) for the shelf
  view; the tile drill-down is the only path through it.

`queryItems` / `api/items/query` / `api/batches/list` accept `kind='existing'`.

## Columns
No new columns. `batches.kind='existing'`, `batches.origin` = the shelf it was
counted from. The `batches_kind_check` CHECK allows
`('receiving','rescale','instore','existing')`.

## ⚠️ Deploy
The CHECK change means **`db:setup` must run on prod BEFORE this code deploys**, or
every count throws a CHECK violation (`deploy.md`).

## Tests
`e2e/existing-stock.spec.js` — the location is asked first and required, no shelf saves
`needs_shelf` pairs carrying the location, a shelf of the same location shelves them, a shelf
of another location is refused (screen + server), commit lands
shelved + already-synced, a bad shelf leaves no orphan batch, the SKU never appears
on PH New Inventory, and a rescale rescan 409s. A second describe puts the **same
SKU on one shelf in both kinds** so the Locate views have to actually tell them
apart (header + unit row + shelf contents), and asserts the VIN stays legible.

## Raw 1ID mode
With `prefs.rawVins` on, the count is a two-beat scan — location (and a shelf, if any), then **shoe → sticker**
per pair — and **the post-commit label dialog is skipped**: the sticker is already on the
shoe, and printing those labels would put a second number on the same pair. Counting old
stock happens deep in the racks, the furthest anyone gets from a working printer, so this
is the flow that benefits most. See `docs/context/vin-stock.md`.

## Keeping the scan field hot (2026-09-03)

Reported from the floor with a screen recording: after scanning a shoe, the field for its
1ID sticker was not focused, so the sticker could not be scanned without tapping the field
first — and when it was scanned anyway, the count answered **"No product found for that
SKU"** on a perfectly good sticker. Three separate causes, all on this screen:

1. **`disabled={busy}` on the scan input.** A disabled field is blurred by the browser,
   and a HID gun fires ~20 characters in a few hundred milliseconds — so while a lookup
   was in flight the middle of the next barcode landed nowhere and the *stump* was
   submitted. The input is now **never disabled** (only the Add button is); the 1.2s
   per-code cooldown in `routeScan` is what stops a double-read.
2. **The re-focus effect keyed on `rows.length`.** Re-scanning a shoe already on the shelf
   bumps a qty, and binding a 1ID fills a `vins` array — neither changes the count, so the
   field went cold in exactly the two moves this screen is made of. It now keys on
   `scanSeq`, bumped by every scan whatever it turns out to be.
3. **Our own numbers reached the catalogue.** A half-read 1ID matches neither the roll
   pattern nor a shelf code, so it fell through to a SKU lookup — hence the phantom
   catalogue error. `routeScan` now catches anything starting with `SBM-` **before**
   `isLocationCode` (which happily swallows a stump like `SBM-R`) and says which of the
   three things it is: half-read, a printed VIN rather than a roll sticker, or a sticker
   scanned while 1ID mode is off.

**The keyboard half.** The field is held focused for the gun, and on iOS a programmatic
`focus()` gives DOM focus but no software keyboard — so it looked typable and wasn't
(`ios-keyboard-focus-trap`). It now carries `inputMode="none"` by default, which promises
no keyboard, plus a **Type** button that focuses from *inside* the tap so iOS actually
raises one. Same pattern as the 1ID bar in Receiving.

Tests: `e2e/existing-stock-scan-focus.spec.js`.
