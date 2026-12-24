# Locate Shoe (locations) — and the shelf system it replaced

## Now (2026-12-18, shelving retired step 1)
**Locate Shoe** (`/locations`, `src/screens/LocateShoe.jsx`, warehouse + admin) answers "which
location is this pair at?":
- **Search** (scan a sticker, or type a style code / name; `?q=`) → one block per shoe with where
  its pairs are ("Up to Hill 3 · Unknown location 2"), each pair with its status and a location
  chip. Several shoes found → collapsed blocks.
- **Tiles**: one per saved location (`inbound_sites`, dropdown order, live) with its pair count,
  plus **Unknown location** (held, nothing on record says where) and, only when not empty, "Not
  matched to a saved location". A tile opens that location's pairs (`?at=<key>` /
  `__unknown` / `__none`), 100 a page, with a box to narrow by sticker / style code / name.
- `GET /api/locations?counts=1` → `sites[{ key, label, total }]`, `unknown{ total }`,
  `unmatched{ total }` (`locationSiteCounts`: pairs we hold, empty boxes left out, by the pair's
  own location). `GET /api/locations/items?site=<key>|__unknown|__none&q=&limit=&offset=`
  (`listItemsAtSite`).
- No shelves, areas, rows, bays, shelf management, shelf labels or shelf picker on this page.
  **`src/screens/Locations.jsx` (the old page) is no longer routed**; it, `/shelve`
  (`ShelvePage`), `ShelfPicker`, the shelf endpoints and the `locations` table are still in the
  code and database until steps 3–5 of `docs/archive/shelving/README.md`.
E2E: `e2e/location-only.spec.js`, `e2e/locate-shoe-locations.spec.js`.

**Everything below is the shelf system as it was** (kept for the code that still exists).


Where each unit is physically stored. Full design/rationale:
`docs/shelf-location-system-plan.md`.

## A shelf belongs to a saved location (2026-12-16)
Owner: *"we should match what's on the locate shoe page … with the location drop-downs on the
inbound … remove what site is here but not on the drop down."* Until then the page's top level
was the distinct `locations.warehouse` TEXT ("Manheim Main Shed", "Kready's Farm", plus a
hard-coded "Mount Joy"): a second list of places beside the saved one the warehouse picks on
Receiving (`inbound_sites`, `receiving.md` item 0).

- **`locations.site_key`** = `inbound_sites.key`. `locations.warehouse` is now only that
  place's NAME kept as text (shelf labels, the Shelve page line); it follows the saved label:
  `renameInboundSite` rewrites it in the same transaction, `db:setup` re-syncs it. **A rename
  never touches `code`.** `WAREHOUSES` (`src/lib/constants.js`) is gone.
- **`db:setup` backfill** (idempotent, after `inbound_sites` is seeded; never writes `code`,
  `label`, `area`, `bay`, `shelf`, `updated_at`): (1) `site_key='manheim'` where `warehouse`
  is 'Manheim Main Shed' / 'Manheim (Main)', `'kreadys_farm'` where it is "Kready's Farm",
  then any shelf whose text equals a saved label — only where `site_key IS NULL`;
  (2) `warehouse` := the saved label ('Manheim Main Shed' → 'Manheim (Main)'); (3) **every
  pair on a shelf with no location on record gets its shelf's**: `items.inbound_site =
  l.site_key` joined on **`items.location_id`** (the real link — never `location_code`, a text
  copy that could be stale and name another shelf), where `inbound_site` and `recount_site` are both
  empty — all statuses, the pair keeps its shelf, no `updated_at` bump, no `item_events`
  (one statement; the live trigger on `items` is statement-level, so it fires once).
  It prints what it changed.
- **Going forward `shelveItems` does the same**: a pair with no `inbound_site` and no
  `recount_site` takes `location.site_key`; one that has either is never overwritten. That
  covers every path that sets `location_code` (Shelve, Move to shelf, Inventory put-away,
  `bulk-status`, the existing-stock commit).
- **Code prefix goes by the KEY, not the name** (`api/_lib/locations.js`):
  `SITE_KEY_PREFIXES` (`manheim` → MNH, `kreadys_farm` → KRF), else the first letters of the
  key (`siteKeyPrefixCandidates`, letters only so `isLocationCode` still reads the tag).
  `locationSitePrefix(key)` (db.js) returns the prefix that location's shelves already carry,
  else the first candidate no OTHER location's shelves use. An edit that keeps a shelf in its
  location rebuilds the code from the prefix the code already has (`codeSitePrefix`), and a
  save that changes none of site / area / bay / shelf # keeps the code as it is.
  `SITE_PREFIXES` (by name; both Manheim names → MNH) is only a fallback.
- **No site that is not in the saved list.** `locations/create`, `bulk`, `update`,
  `rename-group`, `delete-group` take **`siteKey`**; an unknown key → **400**; free text
  (`warehouse`) is refused. The page's site pickers are `SiteSelect` (a plain pick; the
  "＋ Custom…" option remains for AREAS only). A new location is added on Receiving.
- **A location is not renamed from this page.** `rename-group` with `patch.warehouse` → 400
  ("renamed on Receiving"). The pencil on a location tile opens a note saying where to rename
  it, plus "Delete these shelves". An area / row / bay can still be moved to another saved
  location (`patch.siteKey`; those shelves take that location's prefix, shown in the preview).
- **"Not matched to a location"**: a shelf whose `site_key` is NULL or not saved (none after
  the backfill) is shown under a dashed tile of that name, never hidden. Its pencil hands every
  such shelf to a saved location (`rename-group { match: { siteKey: null }, patch: { siteKey } }`)
  **without changing a code**.

## Model
- **`locations`** table — one row per shelf spot. `code` (UNIQUE) is the scannable
  barcode value, globally unique: **`SITE-AREA-BAY-SHELF`** (e.g. `MNH-WH-A2-04`);
  whole-bay spots (pods) omit the shelf → `MNH-PD-1`. Plus `site_key` (the saved location,
  above), `warehouse` (its name as text), `area, bay,
  shelf, label (big text on the tag, e.g. "A2-04"), active, sort_order`.
- **`items.location_id`** (FK) + **`items.location_code`** (denormalized snapshot
  for fast search/print). Set together at shelve time.
- `item_events` gets `type='shelved'` (`{ locationCode, label, from, gotBox }`);
  `eventLabel` renders "Shelved at A2-04 (box found → With Box)".

## Code scheme (`api/_lib/locations.js`)
`SITE-AREA-BAY-SHELF`. The site prefix goes by the saved location's KEY (see "A shelf
belongs to a saved location"); area prefixes from `AREA_PREFIXES` (WH/PD/OF/BS), a **custom**
area derives one (`areaPrefixFor` → `derivePrefix`), e.g. "Loft" → `LO`. `bayCodeFor` uppercases + strips spaces. `isLocationCode` (mirrored in
`src/lib/codes.js`) tells a shelf barcode from a VIN / UPC. **Area is per-row +
tied to its warehouse — sites can have entirely different areas (or none).**

## Shelve / Put-away (`/shelve`, `ShelvePage`, warehouse+admin)
Two modes (tabs): **Scan shelf → shoes** (classic: scan a shelf barcode → scan each
VIN → Shelve here) and **Pick from pending list** — a selectable list of `needs_shelf`
shoes (grouped by SKU) → assign a shelf by **scanning** OR the hierarchical
**`ShelfPicker`** (search + Site→Area→Bay→Shelf drill, `src/components/ShelfPicker.jsx`).
Every scan gets loud feedback (`pulse()` → colored `.scan-flash` banner + row
highlight + best-effort `navigator.vibrate`): green for shelf-set / VIN-added,
amber for duplicate/rejected. A VIN already on the list is refused (each per-box
VIN is unique). **Camera dedupe gotcha (fixed):** `CameraScanner`'s decode loop
lives in an effect keyed on `[deviceId, restartKey]`, so it must call
`onDetectedRef.current` (a ref synced each render) — capturing `onDetected`
directly froze `routeScan` at mount with an empty `rows`, so continuous mode
re-added the same VIN. It also fires each code once per appearance (`firedRef`).
`POST /api/items/shelve { locationCode, units:[{vin, nowHasBox}] }` → `shelveItems`:
- Boxed unit (or a no-box one flagged "box found now") → `status='in_stock'` at the shelf.
- **A no-box unit without a confirmed box is REFUSED** (`results[].reason='no_box'`,
  `noBoxBlocked` count) — a boxless shoe can't go on a shelf. "Box found now?" →
  `with_box=true` + `in_stock` (logged as box-found). Re-shelving an in-stock unit is a
  **transfer**. Inventory's "In Stock" put-away shows a per-unit **"Box found now"**
  toggle for no-box units; unticked → refused, pointing to the No-Box queue.
- `GET /api/locations/lookup?code=` resolves a scanned shelf; `GET /api/locations`
  (active) feeds the `ShelfPicker`.
- Status stays a preset key (`in_stock`) + a separate location — the "listable"
  rule, filters, and sync badges keep working (see `statuses.md`).

## Locate
- Inventory rows show a **📍 location chip** (one code, or "N shelves"); item detail
  shows the pair's warehouse location (`inventory.md` "Warehouse location instead of the
  shelf"); the shelf line reads "Manheim (Main) · A2-04" (`getItemByVin` joins `locations`).
- Inventory search matches `location_code`, so typing/scanning a shelf code
  (`MNH-WH-A2-04`) returns that **shelf's contents**; the camera routes a shelf
  scan → search vs a VIN → detail.

## Locations page (`/locations`, `Locations`, warehouse+admin)
Browse/manage shelves as a **drill-down tile view** (like a desktop file
manager): **Location** → Area → (Row) → Bay → Shelf → shoes.

**The top level is the saved list** (`useInboundSites()` for the names, live; `GET
/api/locations?counts=1` for the numbers), in the dropdown's order, named by the saved label —
a rename on Receiving shows at once (`useLive` on `inbound_sites`). Every saved location has a
tile, with or without shelves ("no shelves").
- **A location tile's count** = live pairs (not sold / shipped / missing) whose location is
  that place by the `itemSiteKey` rule extended with the shelf: `recount_site`, else
  `inbound_site`, else the `site_key` of the shelf the pair is on (`locationSiteCounts`,
  `ITEM_SITE_SQL`). **One pair is in exactly one location**, so the tiles never double count.
  Area / row / bay / shelf tiles underneath count the pairs on those shelves, as before. The
  two can differ only for a pair that is on one location's shelf and was counted / received
  at another: it is counted in the OTHER location's tile and listed there under "Not on a shelf".
- **"Not on a shelf"** (tile under a location, URL segment `_unshelved`; a location with no
  shelves opens straight on it): that location's pairs that are on none of its shelves — no
  shelf, or a shelf of another location (the shelf on file is shown as a chip). `GET
  /api/locations/items?site=<key>&limit=&offset=` → `{ items, total }` (`listItemsAtSite`),
  100 a page with "Show more" (500 max a call); `site=__none` = pairs under a key nobody saved.
  Same row as a shelf's contents (`PairRow`).
- **URLs**: the location's segment is its KEY slugged (`/locations/manheim/…`,
  `/locations/up-to-hill`), so a rename cannot break a link. Old links made from the site
  name (`/locations/manheim-main-shed/…`, `kready-s-farm`) and the slug of the current label
  still resolve (`findSite`, `LEGACY_SITE_SLUGS`). Each level is a full-width
**responsive tile grid** (`repeat(auto-fill, minmax(160px,1fr))`) that wraps to
any screen — **no columns, no horizontal scroll** — so it reads the same on a
warehouse phone as on a wide monitor. Clicking a tile **pushes a real URL
segment** so every level is deep-linkable and browser/device **Back** drills up:
`/locations/manheim/warehouse-rows/a/a2/4`. The screen owns its
sub-path (like `PHTeamApp` owns `/ph/*`): `segsFromPath`/`pathFromSegs` +
`pushState`, a `popstate` listener, and `resolve()` walks the tree by URL slug →
current position + breadcrumb `trail`. Segments are slugged real names (unique
per level), so refresh restores the exact tile.

An **adaptive Row/aisle level** sits between Area and Bay only where it subdivides
a long bay list: the row key is derived from the bay's leading letters
(`A1,A2 → "A"`, `Pod 1 → "POD"`; `rowKeyOf`), shown when the bays fall into `≥2`
groups fewer than the bays (`Ar.grouped`) — so Warehouse Rows (44 bays → 10 rows
A–K) and Basement (18 → A,B) get it, while Pods/Office (one group) skip straight
to bays. **Whole-bay pods** (single location, `shelf=null`) skip the shelf level —
the bay tile opens its shoes directly.

The tree is built client-side from one `locationList({ active, q })` fetch; every
tile shows a **live item_count** (folders aggregate). The last level (a shelf, or
a whole-bay pod) loads its contents lazily (`locationItems`) and shows the shoes
as rows with a **thumbnail** + name / `US size` chip / status pill / `vin · sku`,
plus **Edit** / **activate-deactivate** / print that one **Label** / **Delete**. The thumb
`photo_url` is `COALESCE(team listing photo ('side' first), items.image_url
catalog image)` from `listItemsAtLocation` — real pair where we have one (~40%),
catalog image otherwise (~95% coverage), logo placeholder as last resort
(`ShoeThumb`); tapping it enlarges the SKU's listing photos or the catalog image
(`PhotoLightbox`). No schema change — both columns already exist. Every tile carries two
corner controls (`.loc-tile-tools`): an **edit pencil** (see "Edit any level" below) and a
**print-selection** checkbox (folders roll up their ids; `Select all` per level); the count +
**Print labels** live in the crumb bar. A **breadcrumb** tracks the path and jumps to any ancestor.

**Locate Shoe** — the page/card is titled **Locate Shoe** (warehouse ops look for
a shoe, not a shelf). The search box runs a **shoe search**
(`api.itemsQuery({ q })` by name / SKU / VIN / **UPC**, `runLocate`; `queryItems`
matches `i.upc` too). Hits are **grouped by SKU** (`.loc-sku-group`): one header
(thumbnail + name + `SKU · N shelved · M not shelved` summary) then compact
per-unit rows with **fixed-width aligned columns** — `VIN | US size | status |
where`. The `where` column shows the pair's **location name** (`itemSiteLabel`, else its
shelf's location; `data-testid="locate-site"` — the same name Inventory shows) and, under it,
a **shelf chip** (`loc-locate-chip`, `Icon
name="pin"`) that resolves `location_code` → the shelf's tile path
(`segsForLocation`, mirrors `resolve()`) and **jumps to that shelf** on click, or
an amber **"Not shelved yet"** chip — so you know you *have* the pair, it just
isn't on a shelf. The redundant `needs_shelf` status pill is suppressed (the amber
chip already says it), and on ≤480px the empty status column collapses. When every hit shares one SKU (e.g.
a size-specific UPC scan), a **"↕ Show all sizes of {SKU}"** button re-runs the
search by SKU to surface all sizes.

**Intake indicator** — pairs from a PH-excluded batch carry an `IntakeChip`
(`common.jsx`): **Existing** for old pre-system stock, **In-store** for in-store
buys, and nothing for ordinary received stock. It shows on the **SKU group header**
(with "Part existing" when only some units in the group are), on each **unit row**,
and in the **shelf contents** list — so someone knows what they're pulling before
they pull it. In the unit row it's **stacked under the VIN**: inline it ellipsed the
VIN away at 390px. `listItemsAtLocation` returns `b.kind` for the shelf view. See
`existing-stock.md`.

**Camera scan** — a **📷 Scan** button opens the lazy `CameraScanner`
(`mode='rescale'` reads both **CODE-128 VINs and UPC/EAN**); `routeScan` feeds the
decoded value into the same shoe search, so scanning a VIN label *or* a box UPC
locates the pair. Browsing the tiles down to a shelf gives the reverse — **what
shoes are on this shelf**. The **Show** filter is active/inactive/all (browse
only). **Add** one shelf or
**bulk-add** a location's bays (one per line, `A1 5`). The **Location** picker is a pick from
the saved list (`SiteSelect`, defaulting to the location you are standing in); the Area picker
keeps its **"＋ Custom…"** free-text option (`ComboField`) and **suggests the selected
location's own areas first** (`siteAreas`, keyed by `site_key`). Endpoints (query-param style):
`GET /api/locations`, `GET /api/locations/items?id=`,
`POST /api/locations/{create,bulk,update,delete,rename-group,delete-group}`.
db: `listLocations, getLocationByCode, getLocationById, createLocation, bulkCreateLocations,
updateLocation, moveLocation, deleteLocation, deleteLocationGroup, listLocationGroup,
findLocationCodeConflicts, countLiveItemsAt, applyLocationMoves, listItemsAtLocation,
shelveItems, locationSiteCounts, listItemsAtSite, locationSitePrefix`. Code helpers:
`api/_lib/locations.js` (`buildLocationCode, bayRowKey, autoLabelFor, …`).

### Edit any level of the tree (area / row / bay; a location only by its saved name)
> Since 2026-12-16 the SITE level is a saved location: `match` / `patch` carry **`siteKey`**
> (null in `match` = the "Not matched" folder), a location is renamed on Receiving and never
> here, and no edit re-derives a code from a site NAME. What follows describes area / row /
> bay edits, which are unchanged apart from that.

**Every folder tile carries a pencil** (`.loc-tile-edit`, beside its print checkbox) that opens
`EditGroupModal`; a shelf tile's pencil opens the per-shelf editor below instead. This exists
because **the folder levels are not rows in the database.** `locations` holds one row per
SHELF, and Site / Area / Bay are just its distinct `warehouse` / `area` / `bay` values — while
**Row is derived and stored nowhere at all** (`bayRowKey`/`rowKeyOf` = the bay's leading
letters, shown only when it usefully subdivides a long bay list). So "rename this area" *is*
"rewrite `area` on all 189 shelves under it", which through the per-shelf editor meant 189
passes. That's the gap this closes.

`POST /api/locations/rename-group` → `{ match, patch, dryRun? }`. How much of the path is
pinned in `match` picks the scope — `{siteKey}` = the location, `+area` = one area (`area: null`
is the real "(no area)" folder, hence `coalesce` matching, not `=`), `+bayPrefix` = one derived
row, `+bay` = one bay. `patch` renames in place **or moves the node** (patch an `area` onto a
bay to relocate it). `bayPrefix` in the patch substitutes just the prefix, so row A → B rewrites
`A1…A5` as `B1…B5` and `A10` as `B10`.

- **Barcodes.** The area and bay segments are baked into `code` (`MNH-WH-A2-04`), so renaming
  one reissues the code on every shelf beneath and every printed label needs reprinting (the
  site segment is kept from the code the shelf already has, unless it moves to another location).
  **`dryRun` runs the real endpoint** and returns `{ count, changedCount, liveItems, changes }`;
  the modal previews `from → to` and the affected-pair count live (debounced 350 ms). The code
  builder stays server-side on purpose — mirroring it in the client would drift.
- **Two-pass write.** `applyLocationMoves` parks every affected row on a throwaway `~mv~<id>`
  code, *then* writes the real ones. `locations.code` is a plain non-deferrable UNIQUE checked
  per statement, so any renumbering that shifts or swaps within the group (bay `A1→A2` while
  `A2→A3`) would otherwise collide with a row that is itself about to move. `~` can't appear in
  a real code (`normalizeLocationCode`), so the temporaries can't hit a shelf that isn't moving.
- **Collisions are rejected up front**, not left to a mid-transaction unique violation: two
  shelves landing on one code → 409 naming it; a clash with a shelf *outside* the group →
  409 listing them (`findLocationCodeConflicts`).
- `items.location_code` is rewritten for every unit in the same transaction, and auto-derived
  labels (`A1-03`) follow the move while typed ones are left alone — same rule as a single shelf.
- **Live stock does NOT block it.** Reorganising a rack with pairs on it is the normal case; the
  pairs don't move, only their codes do. The count is stated in the preview and the label sheet
  opens on save, since relabelling is the only part that can't fix itself.
- **Row itself stays uneditable as an entity** — renaming its bays is the only thing that can
  change it, which is exactly what the row scope does.

### Delete any level of the tree (site / area / row / bay)
`EditGroupModal` carries a **Delete {noun}** button (pushed to the far side of the footer, and
below Save/Cancel once they stack at ≤600px — a destructive action shouldn't sit a mis-tap away
from the one you came for). It opens `DeleteGroupModal`, a separate confirm with its own count.

`POST /api/locations/delete-group` → `{ match, dryRun? }` → `{ count, deleted, liveItems,
detached, shelves }`. `match` is scoped **exactly as in `rename-group`** (`{siteKey}` = every
shelf of the location · `+area` = one area, `area: null` being the real "(no area)" folder · `+bayPrefix` = one
derived row · `+bay` = one bay), for the same reason: the folders aren't rows, so "delete this
area" IS "delete the 189 shelves under it". The modal opens on a `dryRun` through the **same
endpoint that does the write**, so the number on the button is the number that will go.

- **Live stock blocks the whole thing** (409, naming the count) and **nothing is deleted** —
  a half-deleted rack is worse than a refusal, so it's all-or-nothing rather than the empty
  shelves going and the occupied ones staying. This is the opposite call from a rename, where
  live stock is fine because the pairs don't move, only their codes do.
- **Sold/shipped units are detached** (`location_id = NULL`, `location_code` kept as history) in
  the same transaction, so an old, long-closed rack isn't permanently undeletable — same rule as
  the single-shelf delete, applied to the set (`deleteLocationGroup(ids, { dryRun })`).
- The print selection is cleared on success (it may have held ids that no longer exist), and the
  URL needs no fix-up: you're standing on the **parent** of the tile you deleted.
- **Deactivating is still the way to retire shelves you might want back** — delete is for
  levels that shouldn't exist (a mis-typed site, a rack that was torn out).

Written up for the warehouse desk as the SOP article **`locations-edit-delete`** ("Rename, move
or delete a shelf, bay, row, area or site", `articles.warehouse.js`, shot `locations-edit`) plus
three FAQs — dead tags after a rename, the delete refusal, and delete-vs-deactivate. Keep those
steps in step with this section (`docs/context/sop.md`).

### Edit / move / delete a shelf
**Edit** opens `EditShelfModal` (a form on the raw `.modal` shell, `.modal.loc-edit-modal` to
out-specify the base rules) with **Display name + Location (a pick) / Area / Bay / Shelf #**. Two shapes
behind one endpoint (`locations/update`):
- **label / active only** — the original cheap patch (`updateLocation`), `codeChanged: false`.
- **any structural field** — a **move**: the patch is merged onto the current row, the
  scannable `code` is **rebuilt server-side** from the new parts (same `buildLocationCode` as
  create), and `items.location_code` is rewritten **for every unit on the shelf in the same
  transaction** (`moveLocation`) — that snapshot has no FK, so leaving it behind would strand
  the stock on a barcode that no longer resolves. A collision on the unique `code` → **409**.
  The response carries `codeChanged` + `previousCode`; the client shows "Moved to X (was Y) —
  reprint it" and **opens the label sheet**, then re-opens the shelf at its **new URL** (the
  tile path is derived from site/area/bay/shelf, so the old path is dead — `pendingNav` defers
  the navigate to an effect, after the reloaded list has rebuilt the tree). A **display name
  still on its auto default** (`A1-03`) follows the move; a name someone typed is never
  overwritten (`labelTouched`).

**Delete** (`locations/delete`, `deleteLocation`) is a hard delete behind a confirm `Modal`,
reachable both from the open shelf's detail view and from `EditShelfModal` (the tile's pencil),
so removing a shelf doesn't mean drilling into it first. The confirm only steps the URL back to
the parent when you're **standing on** that shelf — from a tile you're already on the parent
level, and navigating up again would overshoot.
`items.location_id` is a real FK with **no `ON DELETE` rule**, so the check happens first and
returns a usable reason instead of a 500: **live stock blocks it** (409, "N pairs are still
shelved here — move them, or deactivate this one instead"), while **sold/shipped units are
detached** (`location_id = NULL`, `location_code` kept as a historical breadcrumb, and the
`shelved` item_event records it regardless) so a long-empty old shelf isn't held hostage by a
closed unit. **Deactivate is still the normal way to retire a shelf** — it keeps the history
and the put-away guard (`items/shelve` 409s on an inactive shelf); delete is for shelves that
shouldn't exist.

## Labels (`ShelfLabelSheet`)
Bulk-select shelves on the Locations page → **Print labels** → pick label stock →
**Print**. That dialog is the *whole* UI: there is **no on-screen preview of the
labels** (see "One step, not three" below).
Each label has a big name (`A2-04`), warehouse·area line, **CODE128 barcode of
`code`**, code text. Printing builds an **exact-size, one-label-per-page PDF**
(`src/lib/labelPdf.js`, `LABEL_STOCKS` — CR80 card default, plus Small **1.1 ×
3.5"**/Rollo/Dymo/Box/Brother **62 × 100 mm DK-11202**), not a `window.print()`
of the page. VIN labels **omit the shoe name on any stock smaller than 62 × 100 mm**
(`NAME_MIN_SHORT_MM`) — SKU + size + VIN barcode is all shelving needs, and the
name just shrinks what actually gets scanned on a small label. This is
deliberate: iOS Safari/AirPrint ignores CSS `@page { size }` and force-injects a
url/date/"Page X of Y" footer, so page-printing came out mis-scaled with the site
URL along the bottom and one label spilled across two sheets. A PDF whose page IS
the label prints 1:1 (no browser chrome), batches as multi-page, and works on
iPhone → Brother QL as well as desktop. Same mechanism backs `LabelSheet` (VIN /
box labels).

### One step, not three (2026-08-13)
Print used to mean: a full-screen **HTML preview of every label** → Print again →
Safari's PDF viewer → dig Print out of the **share menu**. Three stages before the
print dialog; the warehouse (Brent) reported getting lost in them. The preview was
a preview of a preview — the PDF is what prints — so it's gone. What's left is a
small dialog (`LabelPrintDialog` in `components/common.jsx`): label stock +
**Print**, rendered with the standard `.modal` shell.

Dispatch order in `dispatchPdf`, best first:
1. **Share sheet** (`canSharePdf()` — touch + `navigator.canShare({files})`): hands
   the PDF file to iOS/Android, whose sheet has **Print** on it. One tap to the
   print dialog. `navigator.share` is only allowed inside a **live user gesture**,
   and awaiting the PDF build spends it — which is why the dialog **pre-builds the
   PDF on open and on every stock change** and the Print handler is synchronous.
   Print stays disabled ("Preparing…") until the doc exists. An `AbortError`
   (user dismissed the sheet) is a decision, not a failure — no fallback fires.
2. **New tab** (touch, no share support): `preWin` opened synchronously in the
   click, then pointed at the blob.
3. **Hidden iframe → `.print()`** (desktop): straight to the OS print dialog.
4. **Download** — the fallback under all of the above.

**The iframe needs `frame-src 'self' blob:` in the CSP** (`server.mjs`).
`frame-src` falls back to `default-src 'self'` when unset, which does **not**
cover `blob:` — the frame is blocked, `.print()` throws `SecurityError`, and
Print silently does nothing while the user sits on the preview. Every dispatch
path now falls back to **downloading** the PDF (blocked frame, blocked popup, or
no `load` within 4 s), so a print can degrade to an extra tap but never to a dead
button. `dispatchPdf` in `src/lib/labelPdf.js`.

**Lazy chunks die in tabs left open across a deploy.** `jsbarcode`/`jspdf` are
dynamically imported, and every deploy renames those chunks (each embeds the main
bundle's hash in its own content, so its filename hash moves too) — the old tab
requests a filename we no longer have. Worse, the SPA history fallback used to
answer it with `index.html`, so the browser got **`200 text/html`** and rejected
it as *"'text/html' is not a valid JavaScript MIME type"* — a MIME error that is
really a stale-tab error, reported from the warehouse as "labels won't print".
`server.mjs` now 404s anything under `/assets/` instead of falling back (app
routes have no extension and still fall through, so client routing is
unaffected). That used to surface as a **blank barcode column
and a dead Print button**, with nothing on screen to suggest a reload. Now the
loaders throw `ChunkLoadError` and the print dialog shows an error bar with a
**Reload** button (`PrintError`) instead of enabling Print. (Before the preview was
removed, this also surfaced as a blank on-screen barcode column.) Relatedly, a barcode that can't be encoded now **fails the
print** instead of quietly emitting a label — a box label saying "No UPC on file"
when we *have* the UPC is worse than an error.

## Seed / deploy
`scripts/seed-manheim-locations.mjs` (`npm run db:seed-manheim`) generates the
**253** Manheim locations (`site_key='manheim'`) (Warehouse Rows 189 · Pods 4 · Office 8 · Basement 52),
idempotent. On deploy run `db:setup` **then** `db:seed-manheim`. Shelves of other
locations are added via the Locations page (single / bulk), under a saved location. See `deploy.md`.

Tests: `e2e/locate-shoe-locations.spec.js`.

## Page-guide QA (2026-12-25)
Found in the scenario review before the "?" guide (`page-guide.md`), fixed with it:
- **Only the newest search writes** (`searchSeq`), as the open list already did. A search in
  progress says "Searching for …", and that the pairs below are from the search before.
- **A scanned sticker that finds no pair** says what the sticker is (`stickerScanMessage` for
  roll stock) and leaves a `scan_failures` row (screen `locate-shoe`).
- **A list or the counts that cannot be read** say so with "Try again" (`listError`,
  `countsError`); a `?at=` that is not a saved location no longer shows "Loading…" for ever.
- The empty-list sentence follows the text the list was narrowed by, not what is being typed.
