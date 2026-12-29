# PH report / grid

Component: `PHGrid` in `src/App.jsx`. Endpoints: `api/ph/list.js`
(`phListItems(from,to,kind)`), `api/ph/update.js` (`phUpdateItems`),
`api/ph/locks.js` (edit-lock presence).

The admin/warehouse Home card + page title for this grid is **"Listings & Sync"**
(the old "Report" name); the code route/key is still `report`.

## kinds
- `kind=null` — admin/warehouse **Listings & Sync**: everything in range (incl no_box), by scan date.
- `kind='receiving'` — PH "New Inventory": newly received (excludes rescale
  batches + no_box), by scan date.
- `kind='rescale'` — PH "Rescale Stock": `restock_pending` units, by rescale-event
  date (see `rescale.md`).
- **`kind='instore'` is excluded from ALL of the above** (both `phListItems`
  branches) — in-store buys bypass PH entirely; they're listed to stores by hand on
  the In-Store Listing page. See `in-store.md` for every guard.

## How big the list can get (2026-10-30)
The **date range** bounds the grid — the widest is one month — not a row count.
`PH_LIST_MAX` (25,000, `api/_lib/db.js`) is only a runaway guard far above any real
month; both `phListItems` branches return **newest first** and fetch one row past it,
so `api/ph/list` can answer `{ rows, truncated, limit }` and the grid shows a red
*"Too many pairs in this range — showing the newest N only"* banner. Why: it used to be
`LIMIT 5000` **oldest first** with no signal. October 2026 reached 5,618 pairs in the
default Month view, so everything received after Oct 28 11:19 EST (~400 pairs on
Oct 29 alone) silently never reached New Inventory while the Inventory page showed
them. The grid sorts its own groups (`allGroups.sort`, group date = earliest pair), so
row order from the server is free. A month is ~750 B/pair of JSON (~4 MB at 5,600).

## SKU-merge — expandable per-size rows (`groupPhSized`)
- One **collapsed row per SKU + status + store-flag signature + scan day** (the scan
  day only once a pair has been touched — see the split rules below): Date · Shoe ·
  SKU · size×qty chips ·
  total Qty · Status · sync badges (`SyncBadges`) · Edit. Click the row (or the
  caret) to **expand** a detail drawer; editing auto-expands it.
- The drawer holds a **per-size table** — `Size | Qty | Cost | Global indicator |
  Final price | II | AL | SX | SH | Note` — because **every editable field is per
  SIZE** (cost/GI/final price/flags/note can all differ; `~` marks units that differ
  within a size). The collapsed-row `SyncBadges` is the group summary (a flag reads
  "on" only if **all** units have it).
- **Rows split by listing state, and by scan day once a pair has been touched.** The
  group key is `sku | item status | store-flag signature | scan day (untouched pairs:
  omitted) | rescale request id (unlinked pairs: empty)`, plus a `|#|new` suffix on
  arrivals blocked by rule 3. Four rules:
  1. **The flag signature always splits.** II+AL+SX+SH, plus `goat_only` (it decides
     whether SX/SH are required at all, so the same four ticks mean "done" for a
     GOAT-only pair and "half done" for a normal one). The moment ONE tick lands the
     pair leaves the row it shared, same scan day or not: list size 7 out of Monday's
     7/8/9 and it splits off while 8 and 9 stay put. Six pairs listed Monday + one
     scanned Tuesday used to collapse into one row whose all-units-AND badges then
     spoke for all seven — the SKU read as unlisted and PH couldn't tell what was live.
  2. **The scan day splits too — but only for pairs with at least one tick.**
     `pending` pairs (nothing set anywhere) merge across days on purpose, so PH gets
     ONE row saying how many of that SKU are waiting instead of the same SKU pending
     twice. A touched pair keys on the day it was **scanned**, never the day it was
     listed, so 8 and 9 listed on Tuesday rejoin size 7 in the Monday batch they
     arrived with — while a later delivery still can't fold into an older row,
     because it carries its own scan day. Day = `estDate` (`format.js`), EST, so it
     agrees with the server's date filters and with what the Date column prints.
  3. **A row being EDITED stops accepting new pairs** (2026-08-19). `groupPhSized`
     takes an optional `isLocked(vin)`; `PHTeam.jsx` passes "is this unit under an
     active edit lock". **The late arrival is what moves** — an unlocked unit whose
     natural key is being edited is pushed to `<key>|#|new`, and the locked row keeps
     its key exactly. That direction is not cosmetic: `editing`, `drafts` and
     `expanded` are all keyed on `g.key`, and claiming the lock is itself what makes a
     row locked, so putting the lock in every member's key re-keyed the row the instant
     editing began and the per-size editor vanished as it opened (caught by the PH grid
     e2e suite, not by review).
     Why: rule 2 merges untouched pairs, so a second shipment of the same SKU minutes
     after the first folded into the row PH was working on — and the group action they
     clicked next (GOAT only) reached pairs they never saw arrive. A row that's merely
     *pending and unlocked* still merges, deliberately: two same-state deliveries of one
     SKU are one worklist line. What must never happen is a **done** row regressing —
     it can't, because its flag signature (rule 1) differs from an untouched pair's.
  4. **The pairs a RESCALE REQUEST was raised for keep their own row** (2026-09-18).
     The request id is a component of the group key, so a later delivery of the same SKU
     lands on its own row instead of merging in. Without it, rule 2 merged the new
     arrival into the requested row, `rescaleRequestFor` (all-or-nothing) stopped
     matching, and the row silently lost its chip, fell out of the ⟳ Rescale tab back
     into Pending, and took the **✓ Rescale done** button with it — leaving an audited
     count nobody could see or close. Found on prod: request #41 on `IQ5085-102-` held
     5 linked pairs inside a 19-pair Pending row, and four more requests were stuck the
     same way.
     Unlike rule 3 this puts the id **in every member's key** rather than pushing the
     late arrival to a `|#|new` row, because two requests can be open against one SKU at
     once (raise one, take a delivery, raise a second against *that* row) and a single
     "unlinked" bucket would merge those two sets back together under a key matching
     neither. It is safe here precisely where it wasn't for the edit lock: a pair's link
     is written once when the request is raised and only changes when the request is
     created, closed or cancelled, so it can't re-key a row out from under its editor.
     Rows are therefore all-linked or wholly unlinked **by construction** — see
     `rescale.md`.

  Every row has exactly ONE listing status (`unitListingStatus` per unit →
  `g.listingState`, which `phListingStatus` short-circuits on), so rows line up 1:1
  with the Done / In-Progress / Pending tabs.
  - **Sold is as good as done.** A unit whose status is `sold` or `shipped`
    (`PH_CLOSED_STATUSES` in `src/lib/ph.js`) reports `done` whatever its store flags
    say, and the row carries `closed: true`. The pair has left the building: there is
    nothing left to list, and an edit would only rewrite the record of stock that's
    gone. So a pair sold before PH ever got to it **drops out of the Pending /
    In-Progress tabs** (it stays visible under **Done**, with its Sold status pill) and
    the row goes **read-only** — no Edit, no Remove…, and the GOAT-only chip renders as
    a plain badge; the Action cell says *"Sold — nothing to list"*. `startEdit` refuses
    it too, for a tab that hasn't refreshed yet.
    Enforced server-side as well, so a stale tab can't write: `phUpdateGroup` and
    `setItemsGoatOnly` (`api/_lib/db.js`) both exclude `sold`/`shipped` the same way
    they exclude in-store units — a save that reaches only sold pairs 404s with *"no
    longer editable"*. The pricing paths always agreed (`getItemsForGiRefresh`,
    `recomputeUnlistedPrices` skip both statuses), and so did the home badges
    (`pendingCounts.listable`) — before this, only the grid disagreed and showed the
    pair as outstanding work.
  - `g.days` is the sorted set of scan days in the row — length ≥2 only on a merged
    pending row, where the Date cell adds a **`+Nd` marker** (`dateCell` in
    `PHTeam.jsx`) naming the other days, since one date on a multi-day row is a
    half-truth.
  - `g.splitSku` marks a SKU whose rows sit at **different listing states**; those
    get a **`✓ Listed` / `◐ Part-listed` / `• Not listed` chip** (`splitChip`) so a
    legitimate twin doesn't read as a duplicate-scan bug — which platforms differ is
    in the badges beside it. Rows split only by **day** get no chip: the Date column
    is the first thing on the row and already says why.
- **Partial sync state (`flagCounts`).** `groupPhRows` / `groupPhSized` also emit
  per-flag unit tallies (group AND per-size), and `SyncBadges` has a third **amber
  `part` state showing the fraction** (`II 3/6`); the per-size `YesNo` shows `1/2`
  instead of "No". After the split above, PH-grid rows are homogeneous so this
  rarely fires there — it carries the **merged `groupPhRows`** views (Inventory
  browse), which stay keyed on SKU + status and can still hold mixed units. The
  home-screen badges were always right: they count units (`pendingCounts`), never rows.
- The PH-team Inventory browse page still uses the merged `groupPhRows`.
- **Click-to-copy (PH work pages only):** on **New Inventory** (`kind='receiving'`)
  and **Rescale** (`kind='rescale'`), the shoe **name** and **SKU** are wrapped in
  `CopyText` (`common.jsx`) — clicking either copies it to the clipboard (brief
  "Copied ✓" cue) and `stopPropagation`s so the row doesn't expand. Gated by
  `canCopy` (excludes the admin/warehouse `kind=null` "Listings & Sync" grid).
  Admin/warehouse get the same affordance on **Inventory** and **Box Labels**
  (`inventory.md`, `no-box.md`), not on this grid.
- **Send for rescale (New Inventory only):** a **⟳ Rescale…** action per row raises a
  rescale request straight off the worklist, pre-filled with the row's own per-size
  counts; a SKU with one already open is chipped **⟳ Rescale requested** beside its
  status. Full behaviour in `rescale.md`.
- **Frozen columns** (`ph.js` `frozenStyle`/`rightStyle`): left = Date/Title/SKU/Qty;
  right = **Action + Added by** (both sticky, kept together). Their contents **wrap**
  inside the fixed column width (`.ph-addedby`, `.ph-rfrozen-first`) rather than
  expanding it, so the two right columns' sticky offsets stay aligned. The **expanded
  per-size drawer is pinned left** (`.ph-drow > td { position: sticky; left: 0 }`) so
  it stays under the frozen columns instead of drifting with the middle scroll.

## Pulled after listing (2026-12-09)
Owner: a pair removed from inventory, or declared not sellable, AFTER PH ticked it as listed
just vanished from New Inventory (a removal deletes the row; a not-sellable pair is held on
`status='issue'`), so the platforms went on offering it. *"Size 6 ×8 and we remove 1, so it
should be 6 ×8 −1… make the −1 red."* The count is however many were pulled (−3, not always −1).
- **What counts** (`listPulledPairs`, `GET /api/ph/pulled`, PH + admin): a pair with ANY store
  tick (II / AL / SX / SH) that is (a) held with a not-sellable case (open and flagged, or
  closed `unsellable` — `inbound-issues.md`), or (b) in `deleted_items` (the ticks are read
  from `item_json`) since 2026-12-08, not older than 90 days, not yet `delisted_at`. Same
  exclusions as the grid: `PH_EXCLUDED_KINDS`, `pre_sell`; sold / shipped removals never.
- **On New Inventory** (`kind='receiving'` only): a red box **Take these off the platforms** —
  one line per SKU + size with the red **−n**, each 1ID, why (removed / not sellable), by whom
  and which platforms it was listed on — and the same red **−n** on that size's chip
  (`SizesQty minus`) and in the per-size drawer, on rows of that SKU that are NOT pending (a
  pending row of the same SKU is new stock). The box is the reliable one: when the pulled pair
  was the last of its row there is no row left to carry the −n.
- **✓ Delisted (n)** (`POST {action:'delisted', vins}`, `markPulledDelisted`; PH / superadmin
  button): a held pair's four ticks are cleared (+ a `ph_update` event "Delisted from the
  platforms — not sellable"), a removed pair's tombstone gets `delisted_at / delisted_by`.
  Either way it leaves the list. Nothing is sent to any platform — PH lowers the quantity
  there by hand first.
- Live: re-read on `items`, `deleted_items`, `inbound_issues` (+ every 60 s).
- Schema: `deleted_items.delisted_at`, `delisted_by` (needs `db:setup`). Test: `e2e/ph-pulled.spec.js`.

## Tabs
Pending / In-Progress / Done, plus **⟳ Rescale** (2026-08-27) — a fourth BUCKET, not a
fourth listing status. `phListingStatus` stays three-valued and the filter keys on
`phTabOf`; every tab carries a count, because the page defaults to Pending and rows
would otherwise vanish silently. Full rules, the all-or-nothing link and the listing
worksheet: `rescale.md`. **⏸ Waitlist** (2026-10-09) is a fifth bucket: pairs held off
listing until a date, own row (rule 5 of `groupPhSized`), read-only with ▶ Release now —
`waitlist.md`.

## The "?" guide (2026-12-25)
New Inventory has the site-wide "?" guide: text, state→key rule and tour in
`src/lib/help/newInventory.js`, shown by `PageGuide` at the bottom of `PHGrid` (`kind ===
'receiving'` only). Pattern and rules: `page-guide.md`. **A new banner, tab, filter or empty
state on this page needs a key or a tour step there.**

## Custom date range (2026-12-25, owner)
New Inventory's date bar has a fourth mode, **Custom**: From / To date boxes (EST days)
instead of the ‹ › stepper — `DateRangeBar`'s optional `custom` prop, passed only when
`kind === 'receiving'`. In the URL as `?dm=custom&df=YYYY-MM-DD&dt=YYYY-MM-DD`. Entering
Custom starts from the period on screen. `customRange` (`src/lib/format.js`) keeps the pair
in order and **at most 92 days** (`CUSTOM_RANGE_MAX_DAYS`): the end just edited stays, the
other is pulled in — so "the widest is one month" above is now three, still far under
`PH_LIST_MAX` and still covered by the "Too many pairs" banner. A custom link with no usable
dates reads as the month. The server was already a plain from/to (`api/ph/list`).

## Counter-check filters: Still missing + Supplier (2026-12-25, owner)
New Inventory only (`kind === 'receiving'`), a second row under the Status tabs. Asked for
so PH can counter-check a day's work and not leave a line half filled in.
- **Still missing** chips, each with a count: *No final price · No Global indicator* (hidden
  from the warehouse, like the columns) *· No cost · Not on II · Not on Alias · Not on StockX ·
  Not on Shopify · No photo*. The rule is one pure function, `phMissing(g)` in `src/lib/ph.js`
  (list: `PH_MISSING`): a line is missing a thing when **any size — any pair of a size** — is
  (`costBlank` / `giBlank` / `priceBlank` on each size, because the size's shown value is the
  first one found). A store that does not apply (GOAT only → Alias alone, `requiredFlags`) is
  never missing; a **sold / shipped or waitlisted** line is missing nothing (read-only).
  Blank cost is missing, **$0 is not** (`costs.md`).
- Ticking several shows a line missing **any** of them (a union, like the Status tabs).
- **Supplier** dropdown: the suppliers of the pairs loaded for the date range
  (`b.supplier_name`, now on both `phListItems` branches; a line holds every supplier its
  pairs came from, `g.suppliers`).
- Order: Status tabs → Supplier → Still missing → search. Chip counts are over the lines of
  the picked status + supplier, so a chip's number is what ticking it alone shows.
- Both run **in the browser** over the loaded rows, live in the URL (`?miss=noprice,noii`,
  `?sup=`), and **never hide a row being edited** — same rules as the search box.
  **Clear filters** resets the two; the empty state names the filters, not "not found".
- Tests: `e2e/ph-missing-filter.spec.js`.

## Editable fields (one Edit ⇄ Submit per group)
- **Per size**: Global indicator (number) → **Final price auto-calculates** = GI ×
  markup, **rounded to the nearest whole dollar** (`calcFinalPrice`; server
  `roundFinal` in intake.js, `round()` in db.js). The markup is the **configurable
  price margin** (default +20%), NOT a hard-coded constant: client reads it from
  `src/lib/config.js`, server from `getPriceMarkupMult()` (db.js,
  `app_settings.price_markup_pct`); admin/superadmin edit it on the Settings screen.
  All "GI + N%" labels render `markupSuffix()`. Final price stays editable so it can
  be overridden (a manual override may carry cents; `fmtPrice` in format.js shows
  whole dollars without a trailing `.00` and keeps real cents).
- **Pricing hierarchy + basis chip**: every automatic price walks the 8-level
  `PRICE_HIERARCHY` — Global Indicator → Lowest → Last Sold → Highest, consigned
  before "With You" — and takes the first level Alias has a real price for
  (`aliasPriceWithBasis`; full table in `integrations.md`). The level is persisted
  on `items.gi_basis` and shown beside the value as a small chip (`BasisChip` in
  `components/common.jsx`, labels in `src/lib/ph.js` `PRICE_BASES` — a mirror of the
  server table, keep them in step): nothing for rank 1, then **WY / LOW / LOW·WY**
  in amber and **LAST / LAST·WY / HIGH / HIGH·WY** in rose (the far levels are a
  past sale or a bid, so they want a second look). Hover gives the full label + rank.
  A hand-typed GI clears the basis (`setSizeGI` sends `gi_basis:null`), so the chip
  means "Alias priced this, at that level" and no chip on a filled row means a
  person did. The bulk "Refresh prices" notice breaks down how many sizes landed on
  each level. **The margin applies at every level** — see the under-cost warning in
  `integrations.md`. The same chip shows in the Rescale Requests listing editor,
  where the basis rides along in the request's jsonb `listing` blob.
- Plus **II / AL / SX / SH** Yes/No toggles per size (soft blue =
  yes, soft red = no — rendered as a colored **checkbox** in edit mode) plus a
  per-size **Note**. Persist to `items` (`global_indicator`, `gi_basis`, `price`, sync flags, `ph_note`).
- **II is the master — ticking it ticks the stores** (`setSizeFlag` in `PHTeam.jsx`):
  Intelligent Inventory pushes to the stores it feeds, so turning **II on** for a size
  turns on that shoe's applicable store flags in the same draft (`requiredFlags(g)` —
  GOAT-only ⇒ Alias only, and a GOAT-only row never reaches this cascade at all
  because II is N/A there — Alias is ticked directly). Each store box stays
  individually editable: untick one before Submit if that push didn't take.
  **Turning II off cascades nothing** — a delist is exactly where the stores diverge,
  and silently clearing three flags would destroy what PH recorded.
- **Search box** (`phSearchTokens` + `phRowMatches` in `lib/ph.js`, `?q=` in the URL).
  Same keyword rule as the Inventory page — split on whitespace, **every** token must
  match — so "kobe air force" finds a name whose words aren't adjacent and word order
  doesn't matter. Matches **name / SKU / VIN**: what PH has in hand when they go
  looking. Two deliberate differences from Inventory's:
  - It runs **in the browser over the rows already loaded for the date range**, not as
    a server query. The grid *is* a date window (`phListItems(from,to,kind)`, the
    row-split rules and the status tabs all key off it), so widening the net stays the
    date control's job. Typing never refetches — and so can never yank a row out from
    under an open edit lock. The empty state says this out loud rather than reading as
    "not found".
  - **A row being EDITED is never filtered out**, whatever is typed. It holds an
    unsaved draft *and* a server-side edit lock; hiding it strands both behind a
    search box. (Covered by e2e.)
- **Column "All" — tick one store for every size** (`setAllSizesFlag` + `flagAll` in
  `PHTeam.jsx`). Sits in the size table's **header**, under each store's name, and only
  while the row is being edited. A 13-size shoe was 13 identical clicks otherwise, and
  PH lists a whole row to a store in one pass. It routes through the **same rules as a
  single cell** — ticking II's "All" still cascades to `requiredFlags(g)` — so the
  header and the cells can't diverge, and it's a **checkbox, not a one-way button**:
  unticking clears the column. It's checked only when *every* size already carries the
  flag, so it doubles as a read-out. N/A columns (GOAT-only ⇒ II/SX/SH) get no control.
  On a phone the same four toggles sit in one row above the sizes, **skipped on a
  single-size row** — there it would just duplicate the row below it, and vertical
  space is scarce (the desktop header control costs none, so it always shows).
- **Remove…** on a row opens the shared `RemoveUnitsModal` — a per-size quantity
  editor that **deletes** the pairs (archived to `deleted_items` first) rather than
  re-statusing them, so the grid's counts read true after a miscount. Disabled while
  any row is being edited. Full rules + the Deleted archive: `inventory.md`.
- **GOAT only** (`items.goat_only`, warehouse-set at intake or toggled on the grid
  via `ph/set-goat`; group rollup = all units): shoe lists to **Alias(GOAT) ALONE**
  — II/SX/SH all show **N/A** (not editable), a purple **GOAT only** chip marks the
  group, and completion (`phListingStatus`) + the badges + `pendingCounts` (`not_ii`
  as well as `not_stockx`/`not_shopify`) ignore all three.
  Required flags: `requiredFlags(g)` → `GOAT_FLAG_KEYS = ['synced_alias']`.
  **Alias's tick alone completes a GOAT-only row** (2026-08-19). It used to also
  require Intelligent Inventory, which parked every finished GOAT-only row in
  In-Progress waiting for a tick PH never makes. Note the follow-on: a legacy row
  with II ticked but **not** Alias now reads `pending`, not `in_progress` — correct
  under the new rule, since II was never the work.
  - **Every change is logged to each unit's history** (`setItemsGoatOnly` writes a
    `ph_update` event naming who did it, 2026-08-19). It used to write nothing at all
    — the one flag that decides whether a pair is ever listed to SX/SH was the only
    field on the row with no answer to "who set this, and when", and a GOAT-only unit
    is excluded from the SX/SH `pendingCounts`, so a wrong flag surfaces as a backlog
    **nowhere**.
  - **The chip confirms its scope when the row grew** (`askGoat` in `PHTeam.jsx`):
    the live poll can fold a fresh delivery into an untouched row, so if any pair in
    it arrived while the page has been open (`newVinsRef`, seeded on the first load of
    a view) the click asks first and counts them. The chip writes to **every** VIN in
    the row — that's the point of the warning.
- Nothing is group-level anymore; each size's fields apply to that size's VINs.
- **GI fetched at receiving** (Alias pricing insights, per unit) seeds these; PH
  reviews/overrides. GI fetched best-effort, so it may be null. See `integrations.md`.
- **Per-group GI refresh (edit mode):** a **↻ beside the Global-indicator** header
  in the size table pulls the current Alias GI for THIS group's sizes straight into
  the open draft (Final recomputes GI + 20%) — a focused alternative to the toolbar's
  bulk Refresh prices. Uses the generic `POST /api/ph/gi-lookup` (`giForSkuSizes`, no
  save; fills the draft). Same endpoint powers the Rescale Requests listing editor.
- **↻ Refresh prices** (grid toolbar, shown when `showPricing` = admin + PH, hidden
  from warehouse) re-fetches the Global Indicator from Alias for **every item
  currently shown** and recomputes **Final = GI + 20%**, then reloads. `POST
  /api/ph/refresh-gi { vins }` → `getItemsForGiRefresh` → `refreshGiForItems`
  (`api/_lib/intake.js`, Alias calls deduped by catalog+size) → `refreshItemGi`
  (logs a **system-generated** `ph_update` per changed unit). **Manual price
  overrides are preserved ONLY for listed units** (on II or synced to any store) —
  a listed size whose price isn't exactly the auto GI×margin keeps it, so a live
  listing isn't disturbed. **UNLISTED units always take the fresh Final = GI ×
  current margin** (`isListed` check in `refreshGiForItems`), so a margin change
  actually lands on Refresh prices (an old-margin auto price would otherwise look
  like an override). No-op refreshes log nothing. Excludes sold/shipped units.
  Blocked while a row is being edited.
- **Global indicator + Final price are hidden from the warehouse role**
  (`showPricing = role !== 'warehouse'`); admin sees them read-only.
- Save: one `phUpdateMany(vins, fields, baseEditedAt)` **per size** (sizes touch
  disjoint VINs → run in parallel), each using the group's `last_edit_at` as the
  optimistic-concurrency baseline (409 → reload fresh). **`baseEditedAt` is now
  REQUIRED server-side** (`ph/update.js` 400s if the key is absent) — omitting it
  used to bypass the conflict check and silently overwrite a concurrent edit; the
  grid always sends it (`g.last_edit_at || null`). Every changed field → one
  `ph_update` event.

## Added by / Last edited by / History (all roles)
- **Added by** column = the **first** PH editor (`items.first_edit_by/at`, set once
  via `coalesce` on the first `phUpdateItems`). When later edits happen it also
  shows **"Last edited by: {name} {date} EST"** (`last_edit_by/at`). "Subsequent
  edits exist" = any unit whose `last_edit_at > first_edit_at` (`groupPhSized`
  `_hasSubsequent`). Visible to PH, warehouse, and admin.
- **Shoe thumbnail (all roles):** each row shows a `ShoeThumb` of the SKU's listing
  photo — **side view preferred** (chosen server-side), **`logo.png` fallback** when
  the SKU has none. `phListItems`/`queryItems` return `photo_url` (preferred angle)
  + `photo_count` per SKU (carried by `groupPhSized`/`groupPhRows`). When photos
  exist the thumb is a button → `PhotosModal`: view every angle (`api/photos/list`)
  and **Download** — a single image, or a **.zip** for 2+ (`GET /api/photos/download`
  fetches the R2 URLs server-side and builds a store-only zip via `api/_lib/zip.js`,
  so the browser needs no bucket CORS/creds). Same thumbnails render on the
  warehouse/admin **Inventory** list; **view + delete** live in the item detail.
- **History** button per size → `HistoryModal` (`api/items/history.js` →
  `getEventsForVins`, allowed for warehouse + ph_team, admin auto). Shows the
  who/what/when timeline (`eventLabel`); identical per-VIN edits are collapsed
  (`dedupeEvents`). Read-only, all roles.
- **System-generated vs by-name** (per `ph_update` event, `details.system` flag):
  - **Global indicator**: the auto Alias fetch (`setItemGlobalIndicators`) logs it
    **system-generated**; a manual change in the grid logs **by name**.
  - **Final price**: **system-generated** while it equals the calculated GI + 20%;
    **by name** only when the user **overrides** that calculated value.
  - `eventLabel` shows "(system-generated)" when `details.system` (or `soldCascade`).
  - Money changes are compared **numerically** (pg returns NUMERIC as a string),
    so an unchanged resubmit logs nothing.

## Live list (auto-refresh)
- The grid quietly re-fetches `phList` every `LIST_POLL_MS` (15s) so **new shoes
  from the warehouse and other users' saved edits appear without a manual reload**
  (`quietRefresh`). No spinner; expanded rows stay open.
- **Skipped while this session is editing or saving** (and while a fetch is in
  flight) so an in-progress draft is never disturbed; resumes after submit/cancel.
- Respects the current date filter (only refreshes what's in view); runs for
  read-only viewers (admin/warehouse) too.

## Edit locks (concurrent / shared accounts)
- Per-**session** holder id (UUID per tab/device) — two sessions of the SAME
  account are independent; one can't override the other's locked row.
- **One row at a time per session** (other Edit buttons disable while editing).
- claim → heartbeat (10s) → release; 30s TTL; presence poll 2s; **1-hour idle
  auto-release**. A **presence** badge "`<name> editing…`" (`.presence-badge`, a live
  pulsing dot — softened from a padlock since the lock is advisory, not a hard
  server gate; `baseEditedAt` is the real write guard) shows on rows others hold.

## Pending badges
- `api/items/pending-counts.js` → `pendingCounts()`. Home `CardBadges` show
  per-unit pending: II/AL/SX/SH, needs_shelf, no_box, restock_pending, and
  rescale_requests (open) / rescale_requests_audited (done, green variant).
- Counts are **per pending unit**, not per merged row.
- The II/AL/SX/SH badges **exclude `kind='instore'`** (a `not_instore` flag in the
  `pendingCounts` CTE); `needs_shelf`/`no_box` still include in-store. A separate
  `instore_unlisted` count feeds the In-Store Listing card (`in-store.md`).
- Sync flags (`II/AL/SX/SH`) cascade to stores; selling clears them (`statuses.md`).

## Price Inquiry (`PriceInquiry`, `/ph/price-inquiry`)
A **read-only** "what's this worth right now?" lookup — PH-home *Work* card "Price
Inquiry" (ph_team + admin; nothing is saved, no inventory touched). Flow:
1. Enter/paste a SKU → `POST /api/sku-search` (`aliasCatalogBySku`) resolves the
   canonical title + full size run + catalog_id.
2. **Tap a size chip → fetches that size on the spot** (`POST /api/ph/price-inquiry
   { sku, sizes:[one] }` → `priceInquiryForSkuSizes`, `api/_lib/intake.js`, which
   resolves the catalog_id once then calls `aliasPriceInsights` per size). Tapping a
   priced chip again removes it; **"Price all"** fetches the whole size run in one
   request. A chip shows a spinner while loading and a muted "empty" state when Alias
   returned nothing for that size.
- Result table per size: **Lowest ask · Highest offer · Last sold · Global
  indicator · Final (GI + 20%)**. All five come from the ONE Alias
  `pricing_insights/availability` call (`lowest_listing_price_cents`,
  `highest_offer_price_cents`, `last_sold_listing_price_cents`,
  `global_indicator_price_cents`); Final = `GI × PRICE_MARKUP`. See `integrations.md`.
- `aliasPriceInsights` returns dollars (0/absent → null); the UI shows `—` for any
  value ≤ 0 (Alias reports `"0"` when a size has no current listing/offer/sale).
- Endpoint is `requireRole(['ph_team'])` (admin auto), rate-limited 30/min (one
  upstream call per size). `aliasGlobalIndicator` is now a thin wrapper over
  `aliasPriceInsights`.

## PH Edited Photos (V7 — `EditedPhotosPanel`, embedded in Find Image Listings)
**CONSOLIDATED (2026-07-15):** the standalone "Edited Photos" page was merged into **"Find
Image Listings"** (the renamed Image Finder, `/ph/image-finder`). `PhEditedPhotos.jsx` now
exports `EditedPhotosPanel({ sku, reloadKey, onSignOut })` (self-loads the SKU's photos, no
TopBar/SKU-form) which ImageFinder renders as the "manage" view; a **Build from template**
button opens the Brand & Fill generate flow, **← Back to photos** returns (bumping `reloadKey`
so just-saved slides show). The old `/ph/edited-photos` URL redirects to `imagefinder`
(`phPageForPath`); the separate PH-home card is gone. — The warehouse shoots raw listing
photos on intake (`source='warehouse'`). PH uploads their own **edited** images per SKU
(upload-as-is / bulk drop + reorder / remove; ph_team + admin). Both sets coexist in
`product_photos` (keyed by `(sku, angle, source)`)
— a PH upload never overwrites the warehouse original.
- **Precedence:** per angle — `ph_edited` wins within an angle, warehouse fills any
  angle PH hasn't edited. The `photo_url` thumbnail sub-queries in `db.js` order
  **angle-first** (side→diagonal→top→outsole→rear), THEN `(source='ph_edited') DESC` —
  so the thumbnail is the best angle (side) with PH's edit preferred, and PH editing a
  non-side angle first doesn't hijack the thumbnail away from a good warehouse side shot.
  `extra*` are excluded from thumbnails.
- **Slots:** 1–5 are the standard angles; **6–7 (`extra1`/`extra2`) are PH-only extra
  images** that never appear as a thumbnail — they show in the photo viewer (click a
  thumbnail) and are downloadable.
- **Bulk upload + reorder:** a drop-zone (drag or tap-to-select, `multiple`) stages up
  to 7 images mapped **positionally** to the fixed angle slots (Side→Extra 2). The
  **angles never move** — the user rearranges the *photos* onto the right angle by drag
  or ◀/▶ (`reorder`), then `uploadStaged` pushes them to R2 in order (each via the
  shared `putPhoto` = compress → `photoSign` → PUT → `photoAttach`). Previews use object
  URLs (revoked on clear/unmount). The per-slot single upload/replace still works.
  Reordering is live-animated (`@formkit/auto-animate` on the stage grid): dragging a
  photo shifts the others like a placeholder opening up, and the position-based angle
  labels stay correct.
- **Shoe name on load:** loading a SKU also does a best-effort `searchSku` (Alias
  catalog) to show the **product name** next to the SKU (race-guarded via `skuRef`;
  never blocks/errors the page).
- **Download all** (prominent primary button in a `pe-actionbar`): grabs **every**
  image for the SKU — edited + warehouse originals — as a zip via `photoDownload(sku)`
  with **no source filter** (`GET /api/photos/download?sku=` returns all sources; files
  named `<sku>-<source>-<angle>`).
- **Replace-gate:** when a SKU **already has edited images** the bulk drop-zone is
  hidden behind a **"Replace listing images"** button (`showBulk = !hasEdited ||
  replacing || staged.length`); this only rewrites the `ph_edited` set — **warehouse
  originals are never touched** (kept for future reference, the hard invariant).
- **Roles (`api/_lib/photos.js` `photoSourceForRole`):** warehouse→`warehouse` only,
  ph_team→`ph_edited` only, admin→both. Enforced in `photos/sign|attach|remove`.
- The page shows the warehouse originals as read-only reference + "Download originals"
  (`photoDownload(sku,'warehouse')`). The warehouse capture screen (`ListingPhotos`)
  shows a "PH edited on file" banner when edits exist. The viewer (`PhotosModal`) groups
  **PH edited** vs **Warehouse originals**.

## Image Finder (`ImageFinder`, `/ph/image-finder`)
Auto-sources listing photos for a SKU from **every image source at once** (PH-home card
"Image Finder"; ph_team + admin). Saves straight into the **`ph_edited`** set — no new
source, no schema change — so found images behave exactly like hand-edited uploads
(precedence, thumbnail, viewer). Flow:
1. Enter/scan a SKU → `GET /api/images/search?sku=` (`requireRole(['ph_team'])`) queries the
   sources **concurrently** and returns them ALL as `sources[]` (best-first), so PH picks the
   angle rather than trusting one catalogue's ordering. `product` = `sources[0]`, kept for
   backwards compatibility. The brand sources lead because they **LABEL their angles**:
   - **Nike / Jordan** (`api/_lib/nike.js`) — `api.nike.com/product_feed/threads/v2`, **no API
     key**, filtered on `productInfo.merchProduct.styleColor`. The mandatory `channelId` filter
     is `d9a5bc42-…` (the feed 400s without it). Every image carries a `view` LETTER; verified by
     eye on three unrelated silhouettes: **A=lateral, B=outsole, C=medial, D=top-down, E=3/4,
     F=heel** → fills **all five slots**. Jordan resolves through the same channel
     (`brand:'Jordan'`). One cached feed round-trip per SKU serves both images and specs.
   - **adidas** (`api/_lib/adidas.js`) — adidas has no usable first-party route (hash-based CDN
     URLs, Akamai-WAF'd APIs, CDN not search-indexed). Instead a **cached catalogue index** is
     crawled from `asphalt-nyc.com/products.json`, which republishes adidas' studio files with
     adidas' **semantic filenames** intact: `_01`=lateral, **`_02`=top-down**, **`_03`=outsole**,
     `_04`=3/4, `_05`=rear (plus a modern `FOOTWEAR_Photography_<View>` form). ~226–234 codes.
     Angle comes from the FILENAME, never a gallery position — the higher-res alternative
     (Sneakersnstuff, 2500px) can only be read positionally and its order shifts per product.
   - **KicksDB** (`api/_lib/kicksdb.js`, `KICKSDB_KEY`) — unchanged cascade: **GOAT curated
     gallery** → **StockX 360° spin** (36 frames, rotational only) → **hero image(s)**. Still the
     only source for everything else. Note **GOAT has no top-down at all** — the asset isn't shot.
     It's the only **metered** source, so it is **skipped whenever Nike or adidas answered**
     (they self-gate on the code pattern before any network call, so the check is free). PH gets
     an **"Also search GOAT/StockX"** button when it was skipped → `?all=1`: extra strips are
     appended and only **empty** slots are topped up, so nothing already picked moves. Results
     are cached 12 h per SKU and shared with the spec slide. Details → `integrations.md`.
   A missing `KICKSDB_KEY` no longer fails the search; it just means one fewer source.
2. **Slots** are the 5 standard `product_photos` angles: side · diagonal · **top** · **outsole** ·
   rear. Each slot is seeded from the **first source that can fill it**, so Nike/adidas labelled
   angles win and GOAT only fills what's left (GOAT: `0→side`, `3→outsole` — `GOAT_SUGGESTIONS`).
   The gallery renders **one strip per source** with a header and a per-image angle caption
   (real for the brand sources, `Photo N` for the marketplaces). PH taps any image to (re)assign.
3. UI: 5 slots; the confident ones pre-filled, tap a slot to make it active, tap any gallery
   image to (re)assign it. Each slot also has **Upload** — a PH photo for a blank/any angle
   (raw → R2 via `photoSign`, then the slot points at that R2 URL). Editable **title** field
   (pre-filled from the API name) is stamped on every branded slide.
4. **Brand & Fill = PREVIEW, then Upload = COMMIT** (the flow is *find → angles → Brand & Fill →
   review/adjust → Upload → Download*; nothing is saved until Upload).
   `POST /api/images/brand { sku, title, picks, includeSpec, includeWelcome, size, mode }`
   (`requireRole(['ph_team'])`), run **sequentially** (each AI cutout is CPU/network-bound):
   - **`mode:'preview'` (Brand & Fill)** — for each shoe pick: fetch (SSRF-allowlisted by
     `api/_lib/imgsources.js` to `image.goat.com` / `images.stockx.com` / `static.nike.com` /
     `cdn.shopify.com` **or** our R2 host) → **cut out ONCE**
     (`cutoutForEditMaybePreCut`) → **stage** the transparent PNG on R2 → composite onto the
     template (name+SKU) at a small
     **preview size (900²)** → return the slide as a **data-URI** plus its `cutoutUrl` + `bbox`.
     Spec + welcome likewise. **Nothing is persisted to `product_photos`.** Slots→templates:
     side→1, diagonal→2, top→3, outsole→4, rear→5; **spec→6** (extra1); **welcome→7** (extra2).
   - **Pre-cut sources skip the AI matte.** `hiResSourceUrl` rewrites a Nike gallery URL to its
     background-free twin (`/a/images/w_1728/<id>/image.png`), which is a genuine RGBA PNG
     (~77% transparent). `cutoutForEditMaybePreCut` samples the four corner alphas and, when the
     source is already transparent, uses it as-is — **no Replicate call, no throttling** for
     Nike/Jordan. It falls back to the normal cutout when the corners are opaque, so a rendition
     change degrades to the old path instead of compositing a grey box. adidas renders carry a
     **baked drop shadow**, so they still need the full cutout.
   - **Spec slide data is MERGED, not either/or** (`nikeSpecData` + `kicksdbSpecData`). Nike is
     authoritative for what's printed verbatim (official colourway naming/order, and `subtitle`
     as the product category, e.g. "Men's Road Racing Shoes"); the keyword inference reads
     **both** descriptions because Nike's copy is shorter and often omits the upper material
     (only GOAT's prose says "leather" for the Air Jordan 1). The GOAT half is now fetched
     **on demand**: KicksDB is only called when Nike's description matches no material keyword
     (`MATERIAL_RE`, exported from `branding.js` and kept in sync with the "Upper" branch of
     `specBulletsFromDescription`) or when neither Nike nor Alias has a colourway — i.e. exactly
     when the merge would have changed the bullets. Nike's `techSpec`/`bestFor`/
     `widths` are **always empty** — don't build on them. `specBulletsFromDescription` no longer
     asserts "Regular Fit"/"Rubber Outsole" unconditionally: with no description text those
     defaults are skipped rather than printing unsupported claims on a listing.
   - **Adjust (live position & resize editor)**: each **preview** shoe slide has an **Adjust size**
     button opening `ShoeEditor` — a Canva-style overlay that reuses the slide's staged `cutoutUrl`
     + `bbox` (**no re-cut**), draws it over a lightweight template preview
     (`src/components/ImageTemplate/previews/{1..5}.jpg`, ~200 KB — the real templates are 5 MB), and
     lets PH **drag / drag a corner handle / pinch / scroll / slider-scale**. Geometry is in the
     **1600² design space**; save emits `{ dx,dy,dw,dh }`. The client re-runs `mode:'preview'` for
     just that slot (precut) to refresh its thumbnail (`edits[angle]` holds the transform).
   - **Cutout (per-shoe re-cut)**: every preview shoe slide (and every failed shoe in the error list)
     has a **Cutout** button (`recutSlot`) that re-sends the shoe's **original** source image
     (`picks[slot]`, NOT the staged cutout) through a fresh `mode:'preview'` render → new Replicate
     cutout + new staged PNG, re-rendering just that slide. For a shoe that got 429'd or cut poorly.
     A fresh cut has a new shape, so its prior size adjustment (`edits[slot]`) is dropped.
   - **`mode:'commit'` (Upload to server)** — the picks now carry the staged `cutoutUrl`
     (`precut:true`) + each slot's `transform`; re-render at full `size` (**no re-cut**), upload the
     final JPEG to R2, and `setProductPhoto(source='ph_edited')`. Then **Download all** zips them
     (`api.photoDownload`, enabled after Upload). `brandPhoto` with `precut` loads the transparent
     PNG as-is and honours the transform (auto-fit when null) — identical bytes → identical bbox, so
     the preview == the saved result.
   - **Listing-photo filenames** (`listingPhotoBaseName` in `api/_lib/photos.js`, the single source
     of truth for `images/brand`, `images/import` and `photos/download`):
     **`<sku>-<position>-<angle>`** — e.g. `FD8311-401-4-outsole.jpg`. Position is the marketplace
     upload order (side=1 · diagonal=2 · top=3 · outsole=4 · rear=5 · spec=6 · welcome=7); the
     angle word makes the file self-describing for whoever uploads it. Two slots are renamed for
     humans: **`side`→`lateral`, `rear`→`heel`** (the DB still stores the internal slot names —
     nothing re-derives an angle from a filename). The **R2 key keeps a `-<ts>` suffix** so
     re-branding an angle writes a NEW key; without it the public URL would be unchanged and
     browsers/CDN would keep serving the previous image. The **download name has no timestamp**.
     `photos/download` sorts entries 1→7 so the zip unpacks in upload order, and disambiguates
     with a `-<source>` suffix only when the same angle appears twice (a warehouse original AND a
     PH edit would otherwise collide to one zip entry and silently drop a photo).
   - **Output size** (`size`): **1600** (design size, default) or **1400** (eBay's recommendation) —
     the *commit* render size. Everything renders at 1600 then `encodeJpeg` resamples to the chosen
     size, so composition is pixel-identical; only resolution differs (`OUTPUT_SIZES`; `clampOutSize`
     accepts 200–2000 so the 900 preview passes through).
   - **Cutout reliability (no "land effect")**: a Replicate **429** (throttle at < $5 credit) is
     rejected before a prediction exists (invisible in the dashboard). `cutoutReplicate` now retries
     up to 7× honouring `Retry-After` (waits ≤30 s) to ride out the ~60 s window. If a **hosted**
     provider still fails, `brandPhoto` **re-throws instead of using the colour-threshold fallback**
     (`cutoutProvider() !== 'local'`) — the threshold cut leaves the source's baked reflection (the
     "land effect"), so the slot reports a clear throttle error (`throttled`) rather than silently
     saving a bad slide. Real fix = ≥ $5 Replicate credit. Staged cutout PNGs live at
     `listings/<sku>/_cut/*.png` (reused across preview/adjust/commit; harmless orphans if abandoned).
   - **Source-format normalisation** (`api/_lib/imgformat.js`, applied in `images/brand.js` +
     `images/cutout.js` right after the source fetch): the cutout provider is Pillow-based and reads
     only JPEG/PNG/WebP/GIF/BMP/TIFF. A PH upload is whatever the phone/browser produced — **AVIF**
     (what Chrome saves brand-site photos as, e.g. adidas.com) made Replicate fail with the opaque
     `cannot identify image file '/tmp/….png'`, surfaced as "Could not cut out this shoe". Worse,
     `@napi-rs/canvas` `loadImage` **SEGFAULTS on HEIC** (raw iPhone photo) — it doesn't throw, it
     kills the Node process. So `normalizeSourceImage()` sniffs the **magic bytes** (never the
     Content-Type — the upload path stamps `image/jpeg` on anything), passes readable formats through
     untouched, transcodes AVIF → PNG via canvas, and **rejects HEIC before it reaches the decoder**
     with a fixable message. Client side, `toUploadableImage()` (`src/lib/image.js`) converts HEIC/AVIF
     **in the browser** at upload time (the only place that can still decode them), so odd formats
     never reach R2; `compressImage` likewise clamps its output type to jpeg/png/webp.
   - **Branding engine** = `api/_lib/branding.js` using **`@napi-rs/canvas`** (registers the font
     files explicitly — same native binary on Railway; sharp's SVG renderer ignores `@font-face`,
     so it was dropped). Templates in `src/components/ImageTemplate/{1..7}.png` (1600²); fonts in
     `assets/branding/fonts/` — **Bebas Neue** (SKU/specs, OFL) + **The Youngest** (`TheYoungest-Serif-Book.ttf`,
     the real Canva serif title face, registered as `SbTitle`). The shoe is cut out by `cutoutToPng()` in
     `api/_lib/cutout.js` — a **full BiRefNet-general** AI matte (`@tugrul/rembg` on
     onnxruntime-node, CPU, ~928MB model auto-downloaded to the gitignored
     `assets/branding/models/`, ~50s–2.5min/image), falling back to the old colour-threshold
     flood-fill only if the model is unavailable. Spec bullets = `specBulletsFromDescription()` heuristic over
     the marketplace description + `colorway` from the API (no structured spec feed; Claude
     extraction would be sharper but needs an `ANTHROPIC_API_KEY`, none configured). On the spec
     slide each bullet **word-wraps** to `SPEC.maxW` (a long colorway spans multiple lines and
     pushes later bullets down, instead of running off the slide). Layout is tunable in the
     **Spec Slide Playground** (a self-contained HTML artifact: real template-6 background on a
     canvas mirroring the pipeline's draw math, sliders → px to paste into the `SPEC`/`TITLE`/`SKU`
     constants).
   - **Output quality**: JPEG q**90** (napi-canvas quality is 0–100, not 0–1 — the trap that
     first shipped 30 KB images), 96 DPI (`encodeJpeg` patches the JFIF header), and the shoe is
     fetched from GOAT's **`/original/`** rendition (`hiResSourceUrl`), not the soft `/medium/`
     gallery size. ~0.75 MB/slide — Canva-parity.
   - **Cutout + shadows**: the AI matte returns a clean alpha cut (no baked studio shadow to
     strip), so `brandPhoto` just adds a synthetic soft ground shadow on the drawImage. White
     shoes on GOAT's near-white bg are the hard case: ISNet/BiRefNet-lite give white parts too
     little confidence and leave see-through holes, so `cutout.js` uses the **full** BiRefNet and
     rescales its globally-offset matte to opaque via an **adaptive Otsu `liftAlpha()`** (bg→
     transparent, shoe→opaque) plus a **border flood-fill** that clears any residual halo
     (verified on white / all-black / multicolour shoes). Text shadows copied from the Canva samples — `SOFT_SHADOW` for the
     serif title, `HARD_SHADOW` (crisp offset down-right) for the SKU + spec bullets.
6. **Preview + download**: after Brand & Fill the UI shows a **Branded set** grid (tap a
   thumbnail → full-size in a new tab) and **Download all** → a zip of every branded slide via
   the existing `api.photoDownload(sku,'ph_edited')` (`GET /api/photos/download`).
5. (Legacy) `POST /api/images/import` still exists — imports the raw picks un-branded into
   `ph_edited`; the UI now uses Brand & Fill instead.
- Rate-limited (search 40/min, import 20/min, brand 12/min). Degrades gracefully when
  `KICKSDB_KEY`/R2 are unset (503 + clear message).

## Page-guide QA (2026-12-28 EST) — Price Inquiry, Find Image Listings, Listing photos
The scenario review before the "?" guides (`page-guide.md`, tests `e2e/page-guide-ph-tools.spec.js`).

**Price Inquiry**
- **A basis switch could leave the OTHER basis's prices on screen.** (a) Switching while a size (or a
  "Price all" run) was still being read: the remaining answers arrived on the old basis under the new
  label. The two basis buttons are now off while any size is loading. (b) The re-fetch after a switch
  failing: the old rows stayed under the new basis with only a red line. The rows are now taken off
  before the re-fetch, so a failure leaves an empty table and the error.

**Find Image Listings (build view)**
- **"Only a hero image is available" was shown for a full Nike / adidas gallery** (`product.source !==
  'goat'`). The note now shows only for the two thin sources (`stockx_360`, `hero`).
- **A preview not uploaded yet was cleared without asking** by Load SKU, ← Back to photos, a gallery
  photo, Skip, Upload on a slot and the two tick boxes — each cut-out in it had been paid for. They
  ask first now (`okToDrop`); an uploaded preview is cleared without a question. Tapping the photo a
  slot already holds clears nothing.
- **A part-failed upload said "try Upload again" with the button off** ("Uploaded ✓" was set as soon
  as ONE slide saved). `committed` is now true only when every slide saved; the red line names the
  slides that failed.
- **A failed re-cut ("Cutout") dropped the shoe's size adjustment while the slide still showed it**,
  so Upload would have saved the default placement. The adjustment (and the upload state) now change
  only when the new cut-out is on screen; a slide that had already failed keeps its place in the red
  list with the new reason.
- A message about slides that are gone is cleared with them (a change to the picks, Back).

**Listing photos (`EditedPhotosPanel`)**
- **A failed load looked like a SKU with no photos** (seven empty slots, the drop zone open, a red
  line above). It now shows "The photos of {sku} were not loaded. ↻ Try again" and no slots.
- **"×" removed a saved edited photo at one tap.** It asks first.
- **Staged photos were cleared without asking** by loading another SKU or by "Build from template" /
  "Auto-search Images". The panel reports its staged count (`onStagedChange`) and the page asks first.

**Found, not changed:** the "Marketplace image search isn’t configured" notice can never show
(`api/images/search.js` always answers `configured: true`); the panel's "Photo storage isn’t set up
yet — add the R2 env vars" and the button "Upload N to R2" are written for a developer; a refresh in
the build view comes back to the manage view (by design: the preview is not URL-restorable).


## Page-guide QA (2026-12-28 EST) — Listings & Sync, and the grid's readers
Scenario review before the "?" guides (`src/lib/help/listingsSync.js`, `phRescale.js`,
`page-guide.md`). Fixed in `src/screens/PHTeam.jsx`:
- **Failed load**: "Loading…" for ever / the old dates' lines kept on screen → "The list was not
  loaded. ↻ Try again", lines cleared, the red message cleared when a later read works
  (`loadFailed`; all three grids).
- **`/ph/access` without "Manage user access"** fell through to `PHGrid kind='access'`: a page
  titled "Listings & Sync" inside the PH app with every pair editable (the server reads an
  unknown kind as the all-pairs report, no-box and held pairs included). `PHTeamApp` now draws
  the grid only for `receiving` and `rescale`; anything else is the PH home.
- **One "?" per grid, per reader** — see `page-guide.md`. On `/report` admin and warehouse are
  read-only (`canEdit`), superadmin edits. The admin's "Refresh prices" writes prices
  (`ph/refresh-gi` allows admin; refuses more than 2,000 pairs) — the reader's guide says so.
- Found, NOT fixed (New Inventory, outside this pass): the desktop table has no **Remove…**
  button (phone cards only), yet the audited-rescale note on desktop says "use Remove… on this
  row". Owner to decide: add the button to the desktop Action column, or reword the note.
- **Date controls with a line open** ask first (`okToChangeDates`); "Yes" closes the edit through
  `closeEdit` (the Cancel path), then the dates change. **Loads are numbered** (`loadSeqRef`):
  only the newest load's answer is used, so an older date range answering late cannot replace a
  newer one. The "not loaded / ↻ Try again" line and the cleared lines apply only when no line is
  open; with a line open after a failed read (Back / Forward / an edited address) the screen is
  as before and the red message says the list was not read.
- **KNOWN AND NOT CHANGED (pre-existing, owner to decide)** - the edit locks behave exactly as
  before this pass:
  - `load()` releases the edit locks BEFORE the outcome of the fetch is known (and a failed load
    leaves the open edit and its draft on screen with the lock already released).
  - `startEdit` can record a lock claim after the page was left; that lease then runs until its
    30 s expiry (no heartbeat keeps it).
  - `releaseAll()` does not wait for the release, so a quick re-claim can be undone by the late
    release.
  - Submit is protected against a newer SAVED row by the `last_edit_at` check, but it does not
    verify that the session still owns the lock.
