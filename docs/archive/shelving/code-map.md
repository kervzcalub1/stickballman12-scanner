# Shelving — the code map (2026-12-18)

Every place in the code, tests and docs that touches a shelf, made by a read-only sweep of the
repository on branch `feat/move-shoe` (main `1142887` plus Move Shoe) before the feature is
retired. Line numbers are as of that day. "Shelving" here means: the `locations` table,
`items.location_id` / `items.location_code`, the statuses `needs_shelf` and `in_stock`, the
Shelve / Put-away screen, the Locations page / Locate Shoe, Inventory's "Move to shelf", shelf
labels, shelf barcode scanning, the shelf seed script and the `shelved` event. Saved warehouse
locations (`inbound_sites`, `items.inbound_site`, `items.recount_site`), the Recount and Move Shoe
are not shelving; they appear where they share code with it.

See `README.md` in this folder for the plain-words record and the removal proposal.

==================================================================
1. DATABASE
==================================================================
scripts/db-setup.mjs
- :346: `items.status TEXT NOT NULL DEFAULT 'needs_shelf'`. Re-asserted at :362 (`ALTER … SET DEFAULT 'needs_shelf'`).
- :864-883: `CREATE TABLE locations`. Columns: id (identity PK), code TEXT UNIQUE NOT NULL, warehouse TEXT NOT NULL, area, bay TEXT NOT NULL, shelf INT, label, active BOOL default true, sort_order, created_by, created_at, updated_at.
- :884: index `locations_warehouse_idx (warehouse, sort_order)`.
- :885: `items.location_id BIGINT REFERENCES locations(id)`. This is a real FK with no ON DELETE rule.
- :886: `items.location_code TEXT`, a denormalized snapshot with no FK.
- :887: index `items_location_idx (location_id)`.
- :4136-4166: `recount_scans` has `location_id BIGINT` and `location_code TEXT` (:4159-4160). The comment at :4207 says they are no longer written (leftover from the old shelf flow). The result value `moved` (:4137) is also shelf-flow history.
- :4168-4186: `recount_not_found.prev_location_id` and `prev_location_code` (:4181-4182). :4190 adds `prev_shelf_site TEXT`.
- :4211-4250: the "A shelf belongs to a saved location" block.
  - :4218: `locations.site_key TEXT`. :4219: index `locations_site_key_idx`.
  - Backfill (1), :4222-4231: site_key from the warehouse name.
  - Backfill (2), :4235-4237: `warehouse` is set to the inbound_sites label.
  - Backfill (3), :4245-4248: `items.inbound_site = l.site_key` via location_id. This is shelving writing a pair's LOCATION.
- :4880-4901: `shoe_moves` (Move Shoe) has `prev_location_id`, `prev_location_code` and `shelf_cleared BOOLEAN` (:4891-4894).
- :4904-4907: LIVE_TABLES includes 'locations'. The statement-level sb_live_ins/upd/del triggers are created at :4939ff. 'items' and 'item_events', which carry the shelf columns and events, are live tables too.
- There is no CHECK constraint, enum or DB trigger that is specific to shelving.

Seed and scripts
- scripts/seed-manheim-locations.mjs (74 lines). It builds 253 Manheim shelves (site_key 'manheim', warehouse 'Manheim (Main)'; Warehouse Rows 189 · Pods 4 · Office 8 · Basement 52) using buildLocationCode / pad2 / SITE_KEY_PREFIXES and calls bulkCreateLocations. It is idempotent.
- package.json:21: `"db:seed-manheim": "node scripts/seed-manheim-locations.mjs"`.
- scripts/db-go-live.mjs:14, :72 (`['locations','shelf tree + barcodes']`), :188: go-live KEEPS the locations tree.
- scripts/clone-prod-local.mjs:25: copies 'locations'.
- scripts/capture-recount-sop.mjs:51-61, 135-182: seeds needs_shelf pairs, reads shelves (`MNH-WH-A2-04`), and drives the OLD shelf-scan recount. Details under heading 8.

==================================================================
2. SERVER
==================================================================
api/_lib/db.js: exported functions (and SQL consts) that read or write locations / location_id / location_code
- :745 `renameInboundSite`. Shared with saved sites. In the same transaction (:759) it runs `UPDATE locations SET warehouse = label WHERE site_key = key`.
- :1163 `insertItems`. Default status is `it.status || 'needs_shelf'` (:1176).
- :2185 `findStockByCode`. Returns location_code (:2193, :2201). Used by api/items/find.js and the advisor's find_stock.
- :2233 `queryItems`. Selects location_code (:2245). Search tokens match `i.location_code` (:2273), so typing a shelf code returns that shelf's contents. Used by Inventory, Locate Shoe search and ShelvePage's pending list.
- :2445 `swapBoxPair`. Sets status `needs_shelf` (:2479, event :2499).
- :2559 `pendingCounts`. Returns `needs_shelf` (:2582), `boxes_needs_shelf` (:2583) and `boxes_on_hand` (= box AND in_stock, :2585).
- "Shelf locations" block, :2914-3233:
  - :2917 `listLocations({warehouse, area, active, q, limit})`. Returns shelves with a live `item_count` (location_id, status not sold/shipped).
  - :2933 `getLocationByCode`.
  - :2938 `getLocationById`.
  - :2944 `createLocation`. INSERT … ON CONFLICT (code) DO NOTHING.
  - :2957 `bulkCreateLocations`. Transactional bulk insert; used by the seed and by locations/bulk.
  - :2976 `updateLocation`. Label/active patch.
  - :2998 `moveLocation`. Rewrites the shelf row and `UPDATE items SET location_code` for every pair on it (:3009).
  - :3023 `listLocationGroup({siteKey, savedKeys, area, bay, bayPrefix})`. All shelves under a tree node.
  - :3042 `findLocationCodeConflicts`.
  - :3052 `countLiveItemsAt(ids)`. Live pairs by location_id.
  - :3070 `applyLocationMoves`. Two-pass `~mv~id` code rewrite plus items.location_code (:3083).
  - :3097 `deleteLocation`. 409 data if live pairs are on it. Otherwise it nulls location_id on sold/shipped pairs, then deletes.
  - :3120 `deleteLocationGroup(ids,{dryRun})`. Same rules, applied to a set.
  - :3143 const `ITEM_SITE_SQL` = coalesce(recount_site, inbound_site, l.site_key). This is the server's "pair location" rule, and it falls back to the shelf's site.
  - :3146 const `SITE_LIVE_SQL`.
  - :3156 `locationSiteCounts(savedKeys)`. Per-location totals and the "loose" (not on own shelf) count for the Locate Shoe top level.
  - :3182 `listItemsAtSite({siteKey,…})`. The "Not on a shelf" list (paged), joined to locations for location_label.
  - :3217 `locationSitePrefix(siteKey)`. Code prefix for a new shelf.
- :3240 `listExistingStock`. Joins locations (:3247) and filters/aggregates by ITEM_SITE_SQL, so a shelf's site counts as the pair's site.
- :3365 `shelveItems({location, units, createdBy})`. The put-away core.
  - Refuses sold/shipped ('terminal'), 'issue', 'box_swap', and no-box without nowHasBox.
  - Sets location_id, location_code, with_box=true and status='in_stock'.
  - Fills inbound_site from location.site_key when inbound_site and recount_site are both empty.
  - Writes an item_event 'shelved' `{locationCode,label,from,gotBox,shelved}` (:3412-3424).
  - Does NOT refuse 'missing', so it is a way back for Probably Sold pairs.
- :3433 `listItemsAtLocation(locationId)`. Shelf contents (location_id, not sold/shipped).
- :3946 `listPlatformProfitStock`. Stock = status IN ('needs_shelf','in_stock','returned') (:3959).
- :4492 `markBoxFound`. Sets with_box and needs_shelf (:4495-4497).
- :4508 `findAvailableBoxes`. Empty boxes with status IN (needs_shelf, in_stock); returns location_code and location_id (:4512, :4516).
- :4527 `boxStockOnHand`. `shelved` = count of in_stock, `locations` = array_agg(location_code) (:4532-4537).
- :4553 `useBoxOnItem`.
  - The box must be needs_shelf/in_stock (:4561, "only a box on the shelf can be used").
  - The pair goes to needs_shelf (:4568).
  - The box goes to 'used' with location_id and location_code nulled (:4576).
- :4621 `setPreSellSold`. A released pre-sale goes back to 'needs_shelf' (:4642). The shelf is not cleared.
- :5165 `getItemStatesByVins`. Returns {status, locationId}. It is the backing for the in-stock invariant in bulk-status.
- :5269 `getItemByVin`. LEFT JOIN locations: location_label, location_warehouse, location_area (:5273-5276). Used by item detail, event.js, Stock Check and box-found.
- :16118 const `INBOUND_ISSUE_COLS`. Includes i.location_code (:16134). Inbound Issues rows.
- :16244 `holdPairForIssue` (internal). Fallback `with_box ? 'needs_shelf' : 'no_box'` (:16251).
- :16374 `listIiExportItems`. Returns location_code (:16379).
- :16639 `resolveInboundIssue`. "keep" restores held_from_status, default 'needs_shelf' (:16661).
- :17174 `listReceivedItems` (My Scans → Received). Returns location_code (:17179).
- :19457 const `RECOUNT_ITEM_SQL`. location_id, location_code, `l.label AS location_label`, `l.site_key AS shelf_site`, LEFT JOIN locations.
- :19465 `recountItemByVin`. Uses RECOUNT_ITEM_SQL.
- :19639 `recountAddPair`. A new pair gets RECOUNT_NEW_PAIR_STATUS = needs_shelf (:19668).
- :19574 `recountCountItem`. Status comes from statusAfterCount (missing→needs_shelf). The shelf is not touched.
- :19776 `recountProgress`. `shelf_elsewhere` count: JOIN locations where l.site_key <> recount_site (:19816-19820).
- :19831 `recountClosePreview`. Joins locations for ITEM_SITE_SQL.
- :19851 `recountReport`.
  - 'remaining' orders by location_code (:19864-19868).
  - 'not_found' returns prev_location_code (:19872-19875).
  - 'counted' returns location_code and shelf_site (:19879-19882).
- :19911 `closeRecount`.
  - Inserts recount_not_found with prev_location_id, prev_location_code and prev_shelf_site (:19920-19928).
  - Writes the 'recount_not_found' event with 'shelf' (:19934).
  - Sets status 'missing' and `location_id = NULL` (:19937). It does NOT null location_code.
- :19964 `recountRestoreNotFound` (internal; used by reopen and discard).
  - Restores the shelf only if it still exists AND is at the same site.
  - Otherwise in_stock → needs_shelf, and the pair is counted in `shelf_lost` (:19977-19991).
- :20021 `reopenRecount`. Returns shelfLost.
- :20055 `discardRecount`. Returns shelfLost.
- :20230 `listItemsForStyleKeys` (Sold Pairs). Returns location_code (:20234).
- :20256 `SCAN_OUT_ALLOWED` = ['in_stock','needs_shelf','sold','pre_sold','missing'].
- :20273 `scanOutPair`. Selects location_code (:20278). Leaves the shelf alone.
- :20418 `MOVE_COLS` (prev_location_code, shelf_cleared).
- :20419 `MOVE_ITEM_SQL` (location_id, location_code, shelf_site via LEFT JOIN locations).
- :20424 `siteOfRow`. recount_site || inbound_site || shelf_site.
- :20431 `moveShoe`.
  - A shelf at another site is cleared: location_id and location_code set to NULL; in_stock → needs_shelf (:20440-20448).
  - Event `moved {offShelf,…}`.
  - shoe_moves row with prev_location_* and shelf_cleared.
- :20475 `undoMoveShoe`. Puts the shelf back if it still exists (SELECT FROM locations, :20497) and needs_shelf → in_stock (:20501).

API endpoints that are about shelves
(Role: `requireRole(req,res,['warehouse'])` means warehouse, and admin/superadmin always pass via isPrivileged, api/_lib/util.js:198.)
- GET /api/locations (api/locations.js). Warehouse+admin. Lists shelves via listLocations. With `?counts=1` it adds `sites[{key,label,total,loose}]` and `unmatched` via locationSiteCounts. The warehouse/area/q params are never sent by the client.
- GET /api/locations/items (api/locations/items.js). Warehouse+admin. `?id=` gives shelf contents (listItemsAtLocation). `?site=<key>|__none&limit&offset` gives the "Not on a shelf" list (listItemsAtSite).
- GET /api/locations/lookup?code= (api/locations/lookup.js). Warehouse+admin. normalizeLocationCode then getLocationByCode (404 if unknown).
- POST /api/locations/create (api/locations/create.js). Warehouse+admin. {siteKey, area, bay, shelf} builds the code server-side; 400 if the site is not saved, 409 on a duplicate.
- POST /api/locations/bulk (api/locations/bulk.js). Warehouse+admin. {siteKey, area, entries[{bay,shelves}]} goes to bulkCreateLocations.
- POST /api/locations/update (api/locations/update.js). Warehouse+admin. A label/active-only change goes to updateLocation. A structural change goes to moveLocation (code rebuilt, items.location_code rewritten) and returns codeChanged/previousCode; 409 on collision.
- POST /api/locations/delete (api/locations/delete.js). Warehouse+admin. deleteLocation; 409 if live pairs are on it.
- POST /api/locations/delete-group (api/locations/delete-group.js). Warehouse+admin. {match, dryRun} uses listLocationGroup then deleteLocationGroup.
- POST /api/locations/rename-group (api/locations/rename-group.js). Warehouse+admin.
  - {match, patch, dryRun} uses listLocationGroup / findLocationCodeConflicts / countLiveItemsAt / applyLocationMoves / locationSitePrefix.
  - `patch.warehouse` → 400 (:73).
- POST /api/items/shelve (api/items/shelve.js). Warehouse+admin. {locationCode, units[{vin,nowHasBox}]}: getLocationByCode (404), inactive → 409, then shelveItems. Returns updated, gotBox, noBoxBlocked, location, results. Max 1000 units.

Other endpoints that carry shelf logic
- POST /api/batches/commit (api/batches/commit.js).
  - Imports getLocationByCode, shelveItems and normalizeLocationCode (:19, :26).
  - For kind='existing' it requires locationCode OR a saved inboundSite OR `noShelf:true` (:97-135). An unknown shelf → 404, inactive → 409, a shelf at another site → 409.
  - After the insert, it shelves every created pair (:258-275), and `shelved` comes back in the response.
- POST /api/items/bulk-status (api/items/bulk-status.js:30-53). In-stock invariant: 409 `unshelved` when status==='in_stock' and !locationId.
- POST /api/items/event (api/items/event.js:37-40). Same invariant for one item, using found.item.location_id.
- GET /api/items/pending-counts (api/items/pending-counts.js). Exposes needs_shelf, boxes_needs_shelf and boxes_on_hand. Roles: warehouse and ph_team.
- POST /api/items/box-found (api/items/box-found.js:2). markBoxFound → needs_shelf.
- /api/items/use-box (api/items/use-box.js:10-28). findAvailableBoxes ("on the shelf").
- GET /api/items/box-stock (api/items/box-stock.js). boxStockOnHand (shelved / locations).
- GET /api/items/find (api/items/find.js:64). Returns locationCode per unit (Box Labels).
- POST /api/scan-out (api/scan-out.js:70). Returns `shelf: it.location_code`.
- /api/move-shoe (api/move-shoe.js:2-3, :42, :68). Returns shelfCleared, and `shelf` on undo.
- /api/recount (api/recount.js:116). Returns shelfLost on reopen/discard.
- POST /api/recount/scan (api/recount/scan.js:257). `counted.status: 'needs_shelf'`.
- /api/sold-pairs (api/sold-pairs.js:2, :8, :17). `shelf` column via listItemsForStyleKeys.
- /api/ii-export (api/ii-export.js:22) and /api/ii-export/rows (:30). listIiExportItems (location_code).
- api/advisor/ask.js. Tool description at :95 ("shelf location"). find_stock is at :296-309, and it maps `r.location`, which does not exist (see heading 8). pending_work returns needs_shelf. Prompt text about shelves at :15, :27, :465, :1000.
- api/_lib/stock-check.js:37. resolveStockCode puts location_label/location_code on the pair. It feeds Stock Check and My Scans.
- api/_lib/recount-view.js:11-14, :29-32. Puts locationCode, locationLabel and shelfSite on the card, plus `shelfElsewhere {site, siteLabel, shelf}`.
- api/_lib/intake.js:104. Default status on receive: `withBox ? 'needs_shelf' : (boxSwap ? 'box_swap' : 'no_box')`.
- api/_lib/statuses.js:5-6, :18. STATUS_KEYS includes needs_shelf and in_stock.
- api/_lib/rescale.js:13 `rescaleOne`. Sets any status, including in_stock, with no shelf check (see heading 8).
- api/_lib/inbound-sites.js:37. Comment only ("What a SHELF's site is checked against").

api/_lib/locations.js (100 lines; shelf-code helpers)
- :12 `SITE_PREFIXES`. :21 `SITE_KEY_PREFIXES` {manheim:MNH, kreadys_farm:KRF}. :22 `AREA_PREFIXES` {WH,PD,OF,BS}. :28 `SITES`. :29 `AREAS`. :31 `pad2`.
- :35 `derivePrefix`. :36 `sitePrefixFor`. :37 `areaPrefixFor`. :40 `codeSitePrefix`. :45 `siteKeyPrefixCandidates`. :53 `bayCodeFor`. :59 `bayRowKey`. :67 `autoLabelFor`. :73 `buildLocationCode`. :81 `normalizeLocationCode`. :90 `isLocationCode`.
- Importers:
  - api/locations/{bulk, create, update, rename-group, lookup}.js
  - api/items/shelve.js
  - api/batches/commit.js
  - api/_lib/db.js:37 (siteKeyPrefixCandidates)
  - scripts/seed-manheim-locations.mjs:19
  - e2e/locate-shoe-locations.spec.js:14

==================================================================
3. SCREENS / COMPONENTS (src/)
==================================================================
Shelf screens
- src/screens/ShelvePage.jsx (341 lines). `ShelvePage`, route /shelve. Two tabs (:190-191):
  - "Scan shelf → shoes": setShelf :58 (locationLookup), addVin :74 (refuses issue :83), routeScan :97 (isLocationCode :105), save :113 (api.shelveItems :119).
  - "Pick from pending list": loadPending :142 (itemsQuery status needs_shelf :143/:152), assignShelf :174 (:176-179).
  - Uses ShelfPicker. useLive(['items','batches','product_photos']) at :151.
- src/screens/Locations.jsx (1187 lines). `Locations`, route /locations, Home card "Locate Shoe".
  - Helpers: slug/segsFromPath/pathFromSegs :30-32, UNMATCHED :36, LOOSE_SEG '_unshelved' :41, LEGACY_SITE_SLUGS :46, findSite :48, TileGlyph :57, resolve :66 (adds "Not on a shelf" :81).
  - Component body from :112: load :171 (locationList counts:1), runLocate :195 (itemsQuery), routeScan :205, rowKeyOf :242, segsForLocation :265, locateOnShelf :276, shelf contents via locationItems :300/:351, the loose list via locationSiteItems :306-347, print selection :357-362, onShelfSaved :368, onGroupSaved :380, onGroupDeleted :391, doDelete :398, toggleActive :416, the "Not on a shelf" tile :440.
  - Locate result rows: :570 hides the needs_shelf pill; :575 locate-site; :578 loc-locate-chip; :581 "Not shelved yet".
  - ShelfLabelSheet :745. useLive(['locations','items','inbound_sites']) :336.
  - Subcomponents: `EditGroupModal` :769 (rename-group dryRun/save), `DeleteGroupModal` :921, `EditShelfModal` :977, `AddShelf` :1055 (locationCreate), `BulkAdd` :1090 (locationBulk), `PairRow` :1133, `SiteSelect` :1157, `ComboField` :1168.
- src/components/ShelfPicker.jsx (109 lines). `ShelfPicker({onPick,onClose})`: search plus a Site→Area→Bay→Shelf drill over locationList({active:true}) (:22). Used by ShelvePage and ExistingStock (:28, :456).
- src/components/common.jsx.
  - `ShelfLabelSheet` :873 → `LabelPrintDialog` :780 with kind 'shelf' (comment :773).
  - `RemoveUnitsModal` :901 shows `itemSiteLabel || location_code` (:968, :1020).
- src/lib/labelPdf.js. `drawShelfLabel` :267. buildLabelPdf dispatches kind 'shelf' at :296.
- src/api.js:394-415.
  - locationLookup :395, shelveItems :396, locationList :397, locationItems :398, locationSiteItems :400.
  - locationCreate :406, locationBulk :407, locationUpdate :408, locationDelete :409, locationRenameGroup :412, locationDeleteGroup :415.

Routes / Home / nav
- src/lib/constants.js
  - :8 ROUTES includes 'shelve' and 'locations'.
  - :31-33 `LOCATION_AREAS`, used only by Locations.jsx.
  - :112 homeCardBadges('inventory') → ['Needs shelf', c.needs_shelf].
  - :137 'box-stock' → On hand / To shelve.
  - :165-170 HOME_SECTIONS "Shelves & Stock": Shelve has NO card since 12-18 (comment :165-168); card `{key:'locations', title:'Locate Shoe'}` :170.
  - :172 Sold Pairs sub-text says "its shelf".
  - :333 comment: no "Needs shelf" attention chip since 12-18.
  - :343 HOME_QUICK = Receive · Move shoe · Scan out. No shelve button any more.
- src/App.jsx: imports :41-42; routes :308 (`view==='shelve'` → ShelvePage) and :309 (`'locations'` → Locations). No extra role gate beyond ph_team being short-circuited earlier.
- src/components/NavIcons.jsx: `locations` icon :89, `shelve` icon :94, `pin` icon :373 (used for shelf chips).
- src/screens/Sop.jsx: :348 ICON_FOR putaway:'shelve'; :117 placeholder mentions "shelve".
- src/screens/Home.jsx:40, :60-61: find box says "VIN, SKU, UPC, name or shelf" (goes to Inventory search).

Helper modules
- src/lib/codes.js:18-25: `isLocationCode`, the client mirror of the server one.
- src/statuses.js: :5 needs_shelf "Needs Shelf"; :6 in_stock "In Stock"; :24 `DEFAULT_STATUS='needs_shelf'`.
- src/lib/history.js: :23 (recount "it needs a shelf"); :34-35 'moved' (backOnShelf / offShelf); :37 'shelved' → "Shelved at …".
- src/lib/recount.js: :20-26 RECOUNT_STATUS_CHANGE {missing:'needs_shelf'} and RECOUNT_NEW_PAIR_STATUS; :135 statusAfterCount.
- src/lib/rescale.js:40 (missing→needs_shelf) and :45 (`shelf: location_code || location_label`).
- src/lib/stockCheck.js:25 (`shelf` in pairVerdict) and the missing verdict text at ~:33.
- src/lib/scanReport.js:101 (location falls back to location_code) and :112 (CSV 'Location').
- src/lib/soldPairs.js: :78 rank (in_stock 0, needs_shelf 1), :110, :134, :149-150 `soldWhere`, :161, :195.
- src/lib/iiExport.js: :231 location/locations, :235 shelvesOnly, :264-279.
- src/lib/inboundSites.js:56-60: itemSiteKey and the comment that "screens fall back to the shelf".

CSS (src/styles.css)
- :405 `.status-pill.in_stock`.
- :1197-1202 `.shelve-boxfound`, `.shelve-nobox-note` (Inventory Move-to-shelf modal).
- :1927-1976: Shelve page (`.shelve-target/-loc/-tabs/-plist/-prow/-assign/-box-toggle`).
  - This block also holds `.scan-flash*` (:1931-1961), which 10 other screens use: ExistingStock, Receiving, MoveShoe, RescaleRequests, StatusScanPage, BoxLabels, BoxSwap, PreSell, ScanOut, PoScanModal.
- :1977-1986 `.loc-chip` / `.loc-chip--site` (shared with Inventory and ExistingStockList).
- :1987-2007 `.sp-*` ShelfPicker and `.shelve-resolved`.
- :2010-2160: Locations page (`.loc-filters … .loc-shelf-items`, tiles :2073-2102, locate results :2104-2150, shelf contents :2153-2160).
- :8702-8789 `.rcn-shelf*`: Recount, from the old shelf flow.

Other screens that show or use a shelf: see heading 5.

==================================================================
4. STATUSES (needs_shelf / in_stock)
==================================================================
Where the statuses are defined or given meaning
- api/_lib/statuses.js:5-6, :18.
- src/statuses.js:5-6, :24.
- items.status DEFAULT 'needs_shelf': db-setup.mjs:346, :362.
- Default on receive: api/_lib/intake.js:104 and db.js:1176 (insertItems).
- css: styles.css:405.

Paths that SET needs_shelf
- db.js: swapBoxPair :2479, markBoxFound :4495, useBoxOnItem :4568, setPreSellSold release :4642, holdPairForIssue fallback :16251, resolveInboundIssue keep :16661, recountAddPair (:19668), recountCountItem via statusAfterCount (missing→needs_shelf), recountRestoreNotFound (in_stock→needs_shelf when the shelf is lost, :19980), moveShoe (:20443).
- Client: rescanRow (src/lib/rescale.js:40); BoxLabels.jsx:283 (local); api/recount/scan.js:257 (response).

Paths that SET in_stock
- Only shelveItems (db.js:3412) is the "proper" path.
- recountRestoreNotFound keeps prev in_stock when the shelf is ok (:19980).
- undoMoveShoe (:20501).
- scan-out undo restores prev_status.
- resolveInboundIssue (held_from_status).
- Rescale (`rescaleOne` → rescaleItem, db.js ~:5331) with no shelf check.

In-stock invariant guards
- api/items/bulk-status.js:43-53 and api/items/event.js:37-40 (409 "use Move to shelf").
- Client re-routing: Inventory.jsx :681-686 (bulk), :771-776 (detail) and :1111-1114 (group dropdown) open the Move-to-shelf modal instead.

Counts / badges / filters / SQL lists
- pendingCounts db.js:2582-2585 (needs_shelf, boxes_needs_shelf, boxes_on_hand). Exposed by api/items/pending-counts.js.
- Badges: constants.js:112 ('Needs shelf' on the Inventory card) and :137.
- listPlatformProfitStock db.js:3959.
- findAvailableBoxes :4516, boxStockOnHand :4532/:4537, useBoxOnItem :4561.
- SCAN_OUT_ALLOWED db.js:20256.
- soldPairs.js:78 rank.
- NoBoxReport.jsx:155 "Other status…" excludes no_box and needs_shelf but offers in_stock.
- Locations.jsx:570 hides the needs_shelf pill.
- ShelvePage.jsx:143/:152 pending list = itemsQuery({status:'needs_shelf'}).
- Inventory.jsx:283 bulk default 'needs_shelf'.
- InboundIssues.jsx:158 message.
- BoxStock.jsx:117-123.

Occurrence counts (word-boundary, excluding node_modules/dist/test-results/docs/archive)
| term | code (api+src+scripts) | e2e | docs + CLAUDE.md |
|---|---|---|---|
| needs_shelf | 20 files / ~53 | 40 files / ~145 | 20 files / ~42 |
| in_stock | 9 files / ~33 (includes 3 false hits: api/shein/listings.js:140, db.js:15142, both Shopify qty) | 24 files / ~96 | 9 files / ~27 |
| location_id | 7 files / ~60 (db.js 48; also api/shopify/webhook.js, which is Shopify's) | 4 files / ~12 | 9 files / ~21 |
| location_code | 19 files / ~97 (db.js 39) | 7 files / ~37 | 7 files / ~23 |
| isLocationCode | 7 files / ~20 | 1 file / 2 | 3 files / 5 |

Raw substring totals repo-wide: needs_shelf 242 hits / 80 files; in_stock 244 / 63; location_id 106 / 20; location_code 170 / 34; isLocationCode 27 / 11.

==================================================================
5. FEATURES THAT DEPEND ON A SHELF
==================================================================
- Recount.
  - Card warning `shelfElsewhere`: api/_lib/recount-view.js:29-32; Recount.jsx:69, :524-527.
  - Progress tile `shelf_elsewhere`: db.js:19816-19820; Recount.jsx:623-624.
  - CSVs: "Last shelf" / "Shelf on file" / "Shelf is at another location", Recount.jsx:408-413 and db.js recountReport :19864-19882.
  - Close: location_id NULL plus prev_location_* and prev_shelf_site (db.js:19920-19937).
  - Undo/Discard: the shelf comes back only if it still exists at the same site, else needs_shelf plus shelfLost (db.js:19977-19991; api/recount.js:116; Recount.jsx:784-803, :834, :862).
  - Refuses a shelf scan: Recount.jsx:297.
  - "A pair that turns up later … scanned onto a shelf": Recount.jsx:855, :900.
- Move Shoe. siteOfRow falls back to shelf_site (db.js:20424). Clears a shelf at another site and in_stock→needs_shelf (:20440-20458). Undo restores the shelf (:20497-20505). shoe_moves.prev_location_*/shelf_cleared. api/move-shoe.js:42, :68. MoveShoe.jsx:100-101 refuses shelf labels (isLocationCode). history.js:34-35.
- Sold Pairs. listItemsForStyleKeys (db.js:20230) location_code. soldPairs.js:78 picks in_stock before needs_shelf, :134 `shelf`, :150 soldWhere (site, else shelf). SoldPairs.jsx:71 search. CSV/XLSX 'Location' column (:161, :195).
- Stock Check. api/_lib/stock-check.js:37; src/lib/stockCheck.js:25 (`shelf` on the verdict); StockCheck.jsx:294 ("· shelf X" fallback).
- Pick lists. NONE: src/lib/pickList.js and PickListBar have no shelf (docs/context/inventory.md:299 confirms).
- Scan Out. SCAN_OUT_ALLOWED uses in_stock/needs_shelf (db.js:20256). The response `shelf` (api/scan-out.js:70) is not read by ScanOut.jsx.
- Inventory.
  - Search matches location_code (queryItems :2273).
  - Camera: a shelf barcode becomes a search (Inventory.jsx:534-540).
  - Chips: :948-951, :1076-1077 placeOf, :1148, :1223-1224 (`unshelved` / "Not shelved"); rapid-scan line :146 ("no shelf").
  - Move to shelf modal :362-373 (`shelvable = !r.location_code && !isTerminal`), :692-745, :805-850; group button :1176-1178; unit "Shelve" :1225; bulk bar :1332-1334.
  - In_stock re-routing :681, :771-773, :1111-1112.
  - Placeholder "Scan a VIN or shelf" :1242. useLive 'locations' :472.
  - CSV: `toCSV(rows)` (:1342) dumps raw rows, so location_code is a column. There is no Inventory PDF.
  - The PH variant hides shelving through `canEditStock` (:225).
- My Scans. listReceivedItems (db.js:17179); scanReport.js:101/:112 Location falls back to the shelf; MyScans.jsx:129.
- Locate Shoe "Not on a shelf". locationSiteCounts/listItemsAtSite (db.js:3156/:3182); api/locations/items.js:21-35; Locations.jsx:39-41, :81, :128, :306-347, :440, :652.
- II Export. listIiExportItems (db.js:16379); iiExport.js:231-235, :264-279; IiExport.jsx:33-35 linePlaces, :127 search, :272 placeholder. The II file itself has no location column.
- Advisor tools. find_stock (ask.js:296-309); pending_work → needs_shelf; tool text :95; Advisor.jsx:101 suggestion "How do I shelve a pair with no box?".
- Labels. ShelfLabelSheet / drawShelfLabel (above). Box labels and VIN labels do not use shelves.
- Count Existing Stock. ExistingStock.jsx: :119-126 setShelf/locationLookup, :213 isLocationCode, :271 sends locationCode, :282 and :484-490 "shelved at …", :456 ShelfPicker. Server batches/commit.js shelving. Pairs with no box are refused there and go to the No-Box queue.
- Box Labels. BoxLabels.jsx:278 `noShelf: true`; :349, :403 (shows `u.locationCode || 'unshelved'`).
- Empty boxes. BoxStock.jsx:36 (useLive locations), :117-123 (locations / still to shelve). NoBoxReport.jsx:55-56 (groups boxes by location_code), :254-255 ("not shelved yet"). useBoxOnItem/findAvailableBoxes key on status needs_shelf/in_stock.
- Rescale Stock. rescale.js:45 → Receiving.jsx:3960 ("Now: status · shelf").
- Inbound Issues. INBOUND_ISSUE_COLS location_code (db.js:16134). shelveItems refuses 'issue' (ShelvePage.jsx:83).
- Box swap. shelveItems refuses 'box_swap'; swapBoxPair → needs_shelf.
- BatchPage.jsx:284. useLive includes 'locations'.
- Existing-stock listing / Locate counts. ITEM_SITE_SQL shelf fallback (db.js:3143) is used in listExistingStock's site filter (:3240-3351), recountClosePreview, locationSiteCounts and listItemsAtSite.
- Saved sites. renameInboundSite writes locations.warehouse (db.js:759).

==================================================================
6. TESTS (e2e/)
==================================================================
Exercise shelving directly
- locate-shoe-locations.spec.js. The main spec, and the one docs/context/locations.md:379 names. Tests:
  - :49 code prefixes by key
  - :63 top level = saved list
  - :94 legacy URLs
  - :111 new location tile / rename
  - :156 shelf only under a saved site
  - :205 rename keeps codes
  - :219 shelving fills inbound_site
  - :250 shelves tree plus "Not on a shelf" plus the search chip
  - :293 unmatched shelf handed to a site
  - It inserts its own shelves and imports isLocationCode / siteKeyPrefixCandidates / codeSitePrefix.
- move-shoe.spec.js. Inserts 2 shelves (:28-31). Covers shelf cleared and in_stock→needs_shelf (:62-67, :103), shelf kept at the destination (:92-94), undo restores the shelf (:111-113, :170), and that /shelve still opens (:187). The pending edit touches this file.
- recount.spec.js. Inserts a Kready's shelf (:82-83). Covers: the shelf untouched by counting (:269-271); a found Missing pair → needs_shelf with no shelf (:361, :733); shelfElsewhere (:568-580); the counted CSV location_code (:665); Undo restores in_stock plus the shelf (:719); "Needs Shelf" in the undo card (:739); a shelf scan refused (:557-558).
- existing-stock.spec.js. Picks an existing shelf (:27-30, :286, :404).
  - Tests: :76 shelf of another site refused; :96 no shelf → needs_shelf, with a shelf → in_stock; :190 bad shelf refused before the batch; :332 save with no shelf; :427/:452 Locations shelf contents.
- box-swap.spec.js:148-161. Shelving refuses box_swap (uses any active shelf; skips if none).
- ph-edited-photos.spec.js. :97 picks a shelf; :276 Locations "Select all"; :300-303 Shelve "has a box now" toggle.
- mobile-qa.spec.js. :208 Inventory "Move to shelf"; :268-271 Shelve page; :441-444 Locations tiles.
- smoke.spec.js:55-56. /shelve and /locations load.
- session-qa.spec.js:405-447. Locate Shoe search grouping.
- advisor.spec.js:21, :59, :114. Advisor FAB on /shelve and /locations.
- boxes-warehouse.spec.js. :116-174 needs_shelf / boxes_needs_shelf counts; :266 event→in_stock refused for a used box (this incidentally hits the invariant / terminal guard).

Assert shelf-derived data (pure or unit tests)
- sold-pairs.spec.js:23, :66 (location_code, needs_shelf rank).
- inbound-sites.spec.js:50, :62, :68, :158-175 (itemSiteKey ignores location_code; soldWhere; no "unshelved").
- ii-export.spec.js:102, :118-122, :280 (locations).
- stock-check.spec.js:49 (pairVerdict shelf).
- box-labels.spec.js:340-346 (location_id null for noShelf).

Only use the statuses or a shelf flag, without testing shelving
- `noShelf: true` in commits: locate-shoe-locations, inventory-search-date, shopify-check, existing-stock, stock-check, inventory-size-chip, inventory-copy, bulk-scan-out, inventory-edit-sku, box-labels.
- needs_shelf / in_stock seeds or asserts: scan-out, rescale-stock (:35-173, which relies on rescale setting in_stock with no shelf), inbound-issues (:80-365), inbound-payout, costs-*, cost-backfill*, po-*, receiving-*, raw-vin, presell-no-1id, buy-cart, stockx-reprice and others (40 files use needs_shelf, 24 use in_stock).
- Locate by the placeholder "Scan a VIN or shelf": home, shopify-check, inventory-search-date, receiving-per-shoe-cost, inventory-received-date, inventory-sticker-status, po-provenance, inventory-size-chip, inventory-edit-sku, inventory-copy, inventory-edit-size, inventory-alltime-batch-search.
- No spec asserts the bulk-status/event 409 "isn't on a shelf yet" message directly.

==================================================================
7. DOCS AND IN-APP HELP
==================================================================
docs/context
- locations.md: the whole file (379 lines; sections at :1, :6, :53, :64, :71, :96, :104, :205, :249, :278, :309, :327, :373).
- statuses.md: :7-9, :45-50 "Shelving", :52-60 "In-stock invariant", :63-68.
- inventory.md: :14-19, :116-171, :229-248, :265-305 "Warehouse location instead of the shelf", :308-317 "Move to shelf", :412-416, :455-456.
- recount.md: :11, :21-28, :79, :114-128, :201-225, :244, :261, :268-276 "Counted at one location, shelf on file at another", :300-302, :336.
- move-shoe.md: :10-12, :26, :35-36, :47-85.
- existing-stock.md: :28 "Location first, shelf optional", :70 Commit.
- no-box.md: :43, :54, :66, :89, :206-214.
- empty-boxes.md: :5, :34, :90-110.
- data-model.md: :26-29, :43, :76-79, :123.
- architecture.md: :151, :168, :206-218, :239, :250-252.
- sold-pairs.md: :26, :46, :61, :76.
- advisor.md: :19, :50, :77, :114, :211, :422-424.
- sop.md: :117, :202-203.
- live-updates.md: :63, :72.
- deploy.md: :65.
- scan-out.md: :24-25.
- ii-export.md: :29, :76.
- in-store.md: :7, :27-29, :47.
- inbound-issues.md: :210, :292.
- ph-report.md: :349-353.
- pre-sell.md: :232, :287-289.
- rescale.md: :41.
- vin-stock.md: :9.
- auth-roles.md: :59.

Other docs
- docs/shelf-location-system-plan.md (the original design).
- docs/empty-boxes-warehouse-plan.md, docs/in-store-mode-plan.md, docs/project-board.md, docs/session-2026-07-04.md, docs/shein-listings-plan.md.
- CLAUDE.md:10, :26 (go-live keeps locations), :68, :71, :80 (the Shelf locations row → locations.md), :81-82, :86, :92.

Root SOP files
- There is NO SOP-WAREHOUSE.md.
- SOP-RECOUNT.source.html/.pdf: :87-192, :272-320, :349, :396-421. It describes the OLD shelf-scan recount ("Scan the shelf", "Next shelf", "scan it onto a shelf (Shelve / Put-away)").
- SOP-EMPTY-BOXES.source.html: :417-421 ("Shelve them … Shelve / Put-away", To shelve count), :450-483.
- SOP-PRESELL-WAREHOUSE.source.html: :161-162 ("Shelve the pairs as normal"), :209, :246.
- SOP-PRESELL-PH.source.html: :192 (wording only).
- TEAM-MESSAGE.md:33.

src/lib/sop articles
- articles.warehouse.js. Shelf-specific articles:
  - `shelve-putaway` :244
  - `locate-shoe` :403
  - `locations-manage` :424
  - `locations-edit-delete` :448
  - `inventory-move-shelf` :578
  - `print-labels` :597
- articles.warehouse.js, articles that mention shelving: receiving-issues :147, instore-buying :199, nobox-resolve :269, recount :293, existing-stock-count :325, existing-stock-shopify :351, box-labels :377, rescale-stock :479, inventory-browse :530, inventory-bulk-status :557, listings-sync-warehouse :670.
- articles.reference.js: scan-guide :81, statuses-explained :106, home-badges :155, troubleshooting :219.
- articles.ph.js: inbound-issues-work :363.
- faq.js: faq-scan-nothing :28, faq-cant-set-instock :58, faq-shelve-nobox :79, faq-renamed-shelf-labels-dead :86, faq-cannot-delete-location :93, faq-delete-or-deactivate :100.
- index.js: :33 role blurb ("Receive, shelve, pick, ship"), :47 area `putaway` "Put-away & locations", :103, :142 keywords.

shots.json
- Keys `shelve` :142, `locations` :246, `locations-edit` :464, `locations-edit-modal` :499, `locations-delete-modal` :534, `locations-delete-blocked` :560.
- Plus shelf captions inside `inventory` :111-120, `nobox` :181 and home :33.
- Images: public/sop-shots/{shelve, locations, locations-edit, locations-edit-modal, locations-delete-modal, locations-delete-blocked}.png.

videos.json
- `locations-edit-delete` :2, `shelve-putaway` :47, `locate-shoe` :57, `locations-manage` :62, `inventory-move-shelf` :87, `print-labels` :~92 (cdn.stickballman12.com/sop-videos/*.mp4).

Capture scripts
- scripts/capture-sop-shots.mjs: entries inventory :80-84, shelve :90-108, locations :136-143, locations-edit :147-154, locations-edit-modal :162-172, locations-delete-modal :180-188, locations-delete-blocked :192-199.
- scripts/capture-sop-video.mjs: locations-edit-delete :424-451, nobox :538, receive :601, shelve-putaway :621-650, locate-shoe :704-738, locations-manage :742-755, rescale audit :784-785, inventory-browse :800-824, inventory-move-shelf :830-838, print-labels :842-862, scan-guide/statuses :973-984, home :1005/:1016.
- scripts/capture-recount-sop.mjs: the whole thing runs the old shelf flow.

==================================================================
8. SURPRISES AND DEAD CODE
==================================================================
Places where a shelf is required for something that is not shelf work
- "In Stock" cannot be set without a shelf. bulk-status.js:43-53 and event.js:37-40 return 409, and the UI re-routes to Move to shelf.
  - Retiring shelves leaves no normal path to In Stock except Rescale.
  - NoBoxReport.jsx:155 still offers "In Stock" in "Other status…", and that always 409s for an unshelved pair.
  - Stock Check's Missing verdict says "tell the office so it can be set back to In Stock" (stockCheck.js ~:33). By the rule above, the office cannot do that without a shelf.
- The invariant has holes.
  - rescaleOne (api/_lib/rescale.js:13) → rescaleItem (db.js ~:5331) sets in_stock with no shelf; e2e/rescale-stock.spec.js:160-173 depends on that.
  - The reverse also happens: needs_shelf WITH a shelf. bulkSetStatus does not clear location; setPreSellSold (:4642) and markBoxFound leave the shelf alone.
- Shelving is a path back for Probably Sold pairs. shelveItems does not refuse 'missing', and Recount.jsx:855 plus SOP-RECOUNT:421 tell staff to shelve a found pair.
- Shelving writes a pair's LOCATION: shelveItems fills inbound_site from the shelf's site_key (db.js:3378, :3414-3415), and so does db-setup backfill 3 (:4245).
- The server "where is this pair" rule falls back to the shelf: ITEM_SITE_SQL (db.js:3143) and siteOfRow (:20424). The client `itemSiteKey` (src/lib/inboundSites.js:60) does NOT. The two rules disagree.
- Count Existing Stock requires a shelf OR a saved site OR `noShelf:true` (batches/commit.js:97-135). Box Labels and 10 specs send `noShelf`.
- Empty boxes are keyed on shelf statuses. A box counts "on hand" only when in_stock (pendingCounts :2585) and is usable only if needs_shelf/in_stock (useBoxOnItem :4561).
- Platform Profit counts stock as needs_shelf/in_stock/returned only (:3959).
- Recount close nulls location_id but KEEPS location_code (:19937). A Missing pair that is found keeps a stale shelf code. Inventory's `shelvable = !r.location_code` (Inventory.jsx:373) then hides Move to shelf for it, and the Inventory and Locate chips show the stale code.
- The FK items.location_id has no ON DELETE. Dropping `locations` needs the FK column or constraint dropped first, plus the recount_not_found and shoe_moves prev_location_* columns (no FK).
- The Inventory Home card still shows a "Needs shelf" badge (constants.js:112), although Shelve lost its card, quick button and attention chip on 12-18. /shelve and Inventory "Move to shelf" are still live.
- CSS coupling:
  - `.scan-flash` lives in the Shelve CSS block but is used by 10 screens.
  - `.loc-chip` is used by Inventory and ExistingStockList for site chips.
  - The `.sp-*` prefix is shared by ShelfPicker (:1988-2006) and Sold Pairs (:8832-8837).

Dead or stale code
- api/_lib/locations.js: `SITE_PREFIXES`, `SITES`, `AREAS` and `sitePrefixFor` (:12-36) have no callers. Server `isLocationCode` (:90) is imported only by an e2e spec.
- src/statuses.js:24 `DEFAULT_STATUS` is never imported.
- api/advisor/ask.js find_stock (~:307) maps `location: r.location`. findStockByCode returns `location_code` / `inbound_site` / `recount_site` and no `location`, so the advisor never gets a shelf or a site.
- api/scan-out.js:70: the `shelf` field is not read by ScanOut.jsx.
- src/lib/iiExport.js:231, :279: the `location` string is not a file column, and the screen does not read it (it uses `locations` / `shelvesOnly`).
- GET /api/locations `warehouse` / `area` / `q` filters: no client sends them (Locations.jsx:174/:337 and ShelfPicker.jsx:22 send only active/counts).
- recount_scans.location_id/location_code (db-setup :4159-4160) are no longer written (:4207). Neither is the result value 'moved'.
- scripts/capture-recount-sop.mjs and SOP-RECOUNT.source.html/.pdf still drive and describe the removed shelf-scan recount. capture-recount-sop sends `locationCode` to /api/recount/scan, and `.rcn-shelf*` CSS (:8702-8789) belongs to that flow. docs/context/recount.md:11 already flags this.
- db.js `updateLocation` comment (:2968-2971) says structural fields are "fixed at create". That is stale: moveLocation exists.
