# Rescale (restock + request/audit)

Two connected flows: warehouse rescales stock; PH requests a rescale (audit).

## Warehouse rescale → PH restock worklist
- Rescale intake (Receiving `mode='rescale'`) or a VIN re-scan (`api/items/rescale.js`
  → `rescaleItem`) sets `items.restock_pending = true` and logs a `rescaled` event.
- PH **Rescale Stock** (`PHGrid kind='rescale'`) is a worklist of
  `restock_pending` units (dated by the latest `rescaled` event), excluding no_box.
- PH re-lists (price + II/AL/SX/SH) and clicks **✓ Restocked** →
  `api/items/restock-done.js` (`markRestocked`) clears the flag → the unit drops
  off the worklist and behaves as normal inventory.

### Every 1ID can be rescaled (owner, 2026-12-18)
A rescale is how the warehouse says what it really holds of a shoe; PH reads its **Rescale
Stock** list and corrects the listings. So nothing is turned away for how it first came in:
- **In-store pairs and counted-in old stock (`kind` `instore` / `existing`) are rescaled like
  any pair.** They were refused (409, and since #579 at the scan) because they are hidden from
  PH — which left 600+ old-stock pairs nobody could correct. While `restock_pending` is set they
  are on PH's Rescale list and PH can price / tick / note them; **✓ Restocked** clears the flag
  and they are out of PH's world again. `PH_RESCALE_KINDS` in `db.js`, used in exactly three
  places: `phListItems` rescale branch, `phUpdateGroup`, `getItemsForGiRefresh`. **New
  Inventory, the badges and every other PH path keep the plain `PH_EXCLUDED_KINDS` rule.**
  An empty box (`boxes`) is still refused — it is not a pair.
- **A 1ID the system does not know is recorded, not refused.** `items/lookup` 404 → the screen
  holds it (`wornVin`) and asks for **the barcode on its box**; that scan makes the pair as
  new rescale stock (`kind='rescale'` batch → `restock_pending` → PH Rescale list, never New
  Inventory) **wearing the sticker it already has** — no VIN is minted and no label printed for
  it. One at a time: another 1ID is refused until the box is scanned or **Skip this 1ID** is
  pressed. Leaves a `scan_failures` row (`rescale_unknown_vin`).
- **A Sold or Shipped pair is accepted too (owner, same day):** if its sticker is scanned the
  pair is in a hand — a customer return. It comes back as **Returned** (`rescanRow`, changeable
  on the row) and the row says "Was Sold — back in stock as a return. Remove it if this pair is
  on its way out to a customer" (`cameBack`), because a sold pair waiting to ship also sits in
  the building. Selling it had already cleared its store ticks, so PH re-lists it.
- **Still refused:** a used-up empty box (`used`), a pair held by an inbound issue. And a
  rescale can never SET Sold / Shipped — that is Scan Out.
- E2E: `e2e/rescale-stock.spec.js`, `e2e/existing-stock.spec.js`.

### Box barcode, then 1ID (owner, 2026-12-19)
The floor scans the **barcode on the box first, then the 1ID**. The barcode says what the box
really is (a UPC names one shoe + size); the 1ID says what our record holds. Plan the owner
approved: `~/Downloads/Rescale Stock - barcode then 1ID plan 2026-12-18.pdf`.
- **Held box** (`heldBox` in `Receiving.jsx`, `rescaleScan`): a UPC scanned on Rescale Stock is
  looked up (`upc-search`) and HELD, not added. The banner (`data-held-box`) waits for the 1ID.
  A second barcode (or a typed SKU) while one is held is refused, never guessed — a forgotten
  1ID scan used to add a pair that does not exist. **This pair has no 1ID** = today's new stock
  (VIN minted, label printed). **Skip this box** drops it. Finish is refused while a box is held.
- **The 1ID arrives** → `boxCheck(item, box)` in `src/lib/rescale.js` (pure, unit-tested in the
  spec): `match` (the very UPC on record, or the catalogue's SKU + size equal ours — any of a
  re-released shoe's codes, and `original_sku/size` for GS received as men's), `mismatch`,
  or `unread` (catalogue can't say what the barcode is, or gives no size: nothing is claimed).
  Sizes compare through `normalizeSize`, so `9` ≠ `9W`.
- **Mismatch = a red row the scanner fixes on the spot** (never sent to PH as a problem;
  Finish is refused while one is red): **Scan again** removes the row, nothing changes;
  **Box is right, fix the record** marks the row `fixed`. At Finish the unit carries
  `fix: { sku, size, upc, product }` → `applyBoxFix` (`api/_lib/rescale.js`) → the same
  `setItemsSku` / `setItemsSize` the Inventory page uses (history lines, GI/price cleared on an
  unlisted pair), then the box's UPC is stamped. **The 1ID never changes.** The `rescaled`
  event keeps `details.fix = { sku_from, sku_to, size_from, size_to, listed, cost_check? }`.
- **PH sees what was fixed, not a problem:** `phListItems` (rescale branch) returns
  `rescale_fix` from the latest rescaled event; the Rescale tab shows a "Record fixed at
  rescale" strip (`data-rescale-fixed`) — was / now, "was listed under the old one" — until
  the pair is marked Restocked.
- **Cost:** stays with the 1ID. A fix that changes the SHOE sets `cost_check` on the event and
  says so in the history note and on PH's strip. **Not built:** a list of those on the Costs
  page (no column for it; find the pair there by its 1ID).
- **A match fills a blank UPC** (`unit.upc`): only when the pair has none on record.
- **Unknown 1ID after a barcode** = a new pair from that barcode wearing that 1ID, no prompt
  (the worn-VIN path below, entered with the barcode already in hand). 1ID first with no
  barcode still works: a known pair is accepted as "Barcode not checked"; an unknown one asks
  for the barcode as before.
- Mismatches are logged to `scan_failures` (`rescale_box_mismatch`).

### Rescale by 1ID on the warehouse screen (`/rescale`, 2026-12-17)
Until December every rescale was a box-barcode scan (new stock → batch commit, a fresh VIN).
The first big run of **1ID** scans (Alex, 12-17) met a wall at **Finish rescale**: every scanned
pair had an empty **Set status…** box and Finish refused until each was picked by hand. Four
things changed, all in `Receiving mode='rescale'` + `src/lib/rescale.js` + `api/_lib/rescale.js`:
- **A scanned pair starts with the status it has now** (`rescanRow`). Two exceptions: **Probably
  Sold (`missing`) → Needs Shelf** (it is in a hand, so it is not sold; same rule as a not-found
  pair that turns up, `recount.md`), and a custom tag stays the custom tag. The row shows
  "Now: …" beside the picker.
- **"Set every pair to…"** above the list fills every row in one tap; a row can still be changed
  on its own afterwards. **Sold / Shipped / Used are not offered** and the server refuses them
  as a rescale target — a pair that leaves goes through Scan Out.
- **A pair that can't be rescaled is refused AT THE SCAN** with what to do (`rescanRefusal`: since
  2026-12-18 only a used-up empty box; it was sold, shipped, used, in-store, old stock `existing`), and leaves a `scan_failures` row
  (`rescale_refused`, screen `rescale`). It used to be accepted and only refused at Finish.
- **Finish sends the list to `POST /api/items/rescale-bulk`** `{ units:[{vin,status}], reason }` →
  `{ done, failed:[{vin,error}] }`, 100 pairs a request (server max 200). Each pair is tried on
  its own: saved pairs leave the list at once, a refused one stays **with its reason on the
  row**, nothing stops the rest. Before, it was one `items/rescale` call per pair in a loop
  (limit 120 a minute, so a long list stopped halfway) and the first refusal threw with the
  earlier pairs already saved and still on the list. The rescans now run **before** the
  new-stock batch commit, so a failure can never leave a committed batch whose shoes are
  still in the cart.
- **The scanned list survives a refresh**: kept in `localStorage`
  (`sbm.rescale.rescanned.<username>`), cleared when the list empties. Only the 1ID list — the
  new-stock cart is still screen-only.
- `items/rescale` (one pair) and `rescale-bulk` share `rescaleOne()`, so the rules can't drift.
  E2E: `e2e/rescale-stock.spec.js`.

## PH request rescale → warehouse audit (reported vs actual)
- **PH** submits via `RescaleRequestForm`: SKU (with **Search** → auto-fill name),
  sizes + qty (reported), current price, reason (mismatch | quantity | recount |
  returned | relisting | other), note. → `api/rescale-requests/create.js`
  (`createRescaleRequest`). Status `open`.
- **Warehouse** opens **Rescale Requests** (`RescaleRequestsReport` with
  `canAudit`), clicks **🔍 Audit shelf**, records the **actual** count per size + an
  audit note → `api/rescale-requests/audit.js` (`auditRescaleRequest`). Status →
  `audited`. Two ways to count, chosen on the panel (**Count by · Scanning | Typing**):
  - **Scanning is the default** (2026-09-23, Brent's ask). A typed 3 is a claim; three
    scans are three pairs that were each in a hand — and scanning is the only version
    that can catch the two mistakes a shelf count actually makes: **the same pair counted
    twice** (its 1ID is already in the list, refused client-side before the server is
    asked) and **a pair of a different shoe sharing the shelf** (its style code doesn't
    match the request, refused by `resolveAuditScan`).
  - **Every size starts at 0 in scan mode.** Seeding the counts from what PH reported and
    then adding scans on top would make "actual" = reported + shelf, which is the one
    number an audit must never be. Switching to **Typing** re-seeds from reported (today's
    behaviour) and clears the scan session.
  - `POST /api/rescale-requests/audit-scan { id, code }` → `resolveAuditScan` in db.js.
    **Counted by the BOX BARCODE, never the 1ID (2026-10-03).** The warehouse found 1ID
    scans pulling up the wrong size: a 1ID answers with the size we RECORDED at receiving,
    which is exactly what a rescale count is checking. A 1ID is now refused with "scan the
    barcode on the box (or the label inside the tongue)". The UPC is sized by the
    **catalogue** — `resolveUpc(upc, { ownStock: false, alias: false })` from
    `api/upc-search.js` (StockX → StockX official → Nike), resolved in the endpoint and
    passed in. Where our records hold that barcode at another size, the scan still counts
    at the BOX's size and warns ("Our records have this barcode as size 9 — the box says
    10"); that disagreement is the finding. Only a barcode the catalogue doesn't know falls
    back to our own stock (unanimous size, or refused), marked `source: 'own-stock'`.
    Spot check 2026-10-03: 2 of 11 real barcodes had a recorded size that differed from
    the box (JR1267 8 vs 7.5; IQ1867-474 11 vs 9).
    A barcode names a SIZE, so a repeat is never refused (two boxes of a 9 are two pairs);
    **Undo** takes back the last counted scan. It matches the request's `sku` **and**
    `sku_all` (a re-released shoe's dual code), and **writes nothing**: the count is still
    submitted in one go, because a scan that half-committed would leave a shelf count
    nobody could re-do.
  - **A size nobody asked about gets its own row** instead of being dropped — a shelf
    holding a size the request never mentioned is exactly what an audit is for.
  - (A barcode can't say a pair is sold/shipped the way a 1ID could — that check went
    with the 1ID scan. A count that comes out higher than our stock shows it anyway.)
  - **Refused scans are kept on screen** (`.rc-audit-fails`), not just flashed — "it
    wouldn't scan" is answerable from a list, and the refusal is usually the finding.
  - **Which pairs were counted is stored**: `actual_sizes[].vins`, deduped, VIN-shaped
    only, capped at 500 per size — so a disputed audit can be re-walked pair by pair. It
    is **evidence, not the count**: `qty` still decides, because a row is correctable by
    hand and a pair with no readable sticker is typed in with no VIN at all. **`vins` is
    omitted when empty**, so a typed audit stores exactly what it always stored.
  - Manual entry never goes away: `+ Add size`, the ± steppers and the number box all
    still work, and a row shows **"N scanned"** so a hand-typed correction over the top
    of a scan stays distinguishable. E2E: `e2e/rescale-audit-scan.spec.js`.
- **Shared report** (both roles): `RescaleCompare` renders a grid —
  **Reported (top) / Actual (bottom)** per size. Cell highlight: **red** =
  mismatch (`rcmp-diff`), **green** = match (`rcmp-match`). Filter Open /
  Audited / All + date. PH can `+ New request` (passes `canCreate`).
- **PH listing after audit** (`canCreate`, i.e. PH team): once a request is
  `audited`, its per-size listing table is shown **inline, always** (no reveal
  button) with **GI + Final price + II/AL/SX/SH per size** — a draft per request
  id (`listDrafts`), seeded from the saved `listing` else the audited **actual**
  counts. Editable for PH; read-only for others (GI/Final hidden from warehouse via
  `showPricing`). **↻ beside the Global-indicator header** (`POST /api/ph/gi-lookup`
  → `giForSkuSizes`, a generic no-save Alias lookup) fills GI per size by the SKU;
  Final auto-calcs GI + 20% (`calcFinalPrice`), both editable. **Save listing** →
  `POST /api/rescale-requests/list-update` → `updateRescaleRequestListing` stores it
  on the request (`listing` JSONB + `listed_by/at`). **Requests aren't tied to VINs,
  so this is a self-contained listing record** (it does NOT flip inventory sync
  flags — that's the Rescale Stock worklist's job).
- **PH cancels a request** it raised in error / no longer needs →
  `api/rescale-requests/cancel.js` (`cancelRescaleRequest`). Status → `cancelled`,
  with an optional reason (`cancel_note`, shown to both teams) and
  `resolved_by`/`resolved_at` reused for who ended it and when — `status` says *how*.
  Both are SHOWN on the request card ("audited by X on MM/DD h:mm AM EST", same for
  cancelled; 2026-09-16) and in the PH Rescale tab's expanded row + ✓ Counted tooltip
  it ended, so only the reason needed a new column.
  - **PH team only, and deliberately NOT via `requireRole`** — that auto-allows admin,
    and withdrawing a request is the requesting team's own call. Same explicit
    `ph_team || superadmin` check the other PH-owned writes use (`ph/update.js`,
    `ph/set-goat.js`). Warehouse and admin get 403 and see no button.
  - **Only while `open`.** The `status = 'open'` in the UPDATE's WHERE is the whole
    guard: once the warehouse has audited it, that row carries a count somebody made
    standing at a shelf, and cancelling would throw it away. An audit landing while
    the confirm is open therefore wins, and PH gets a 409 that says so (the client
    reloads to show the count). Already-cancelled and missing rows report their own
    reasons — one message for all three states is wrong two-thirds of the time.
  - A **Cancelled** filter tab (PH only) and a struck-through neutral-grey pill: PH
    withdrawing its own request is a normal outcome, not an error state.
- **PH edits a request it already submitted** (2026-08-27) → `api/rescale-requests/update.js`
  (`updateRescaleRequest`). Shoe name, sizes + quantities, price, reason, note.
  - **PH team only**, via the same explicit `ph_team || superadmin` check as cancel —
    NOT `requireRole`, which auto-allows admin. It is the requesting team's own request.
  - **Only while `open`**, and the `status = 'open'` in the UPDATE's WHERE is the whole
    guard — same rule and same reason as cancelling. After an audit the reported numbers
    are one half of a comparison somebody made standing at a shelf, and editing them
    would rewrite the question their count answered. An audit landing mid-edit wins;
    PH gets a 409 that says so and the client reloads. Missing → 404, cancelled → its
    own message.
  - `edited_by` / `edited_at` are stamped and shown to **both** teams — the warehouse may
    be holding a printed or stale copy of numbers that have since changed. Only who and
    when, not a per-field diff: while a request is open nobody downstream has acted on
    it, so the old values answer no question the current ones don't.
  - **The SKU IS editable**, with a **Search** button that re-fills the name and the
    shoe's code set (user's explicit call, 2026-08-27 — it had shipped read-only that
    morning). It genuinely **retargets** the request: the warehouse's queue entry
    changes shoe, and the New Inventory `⟳ Rescale requested` chip moves to whichever
    row carries the new code. That is the point — a typo caught before anyone has
    counted is cheaper to fix than to cancel and re-raise.
    - **`sku_all` is rewritten with it**, always. Leave it behind and the code picker
      offers the OLD shoe's codes for the new SKU — a request neither team can read.
    - The selection must still be a **subset of the code set submitted with it** (same
      check as `create.js`), which is what keeps `sku` and `sku_all` from drifting apart.
    - Sending no `sku` at all leaves both columns untouched, so an edit that only fixes
      a quantity can't disturb the shoe.

- Home badges: 🟡 Pending audit (open) + 🟢 Audited (done) — `pendingCounts`
  returns `rescale_requests` (open) and `rescale_requests_audited`. A cancelled
  request leaves both counts for free, since they key on `status`.
- **Timestamps render in EST** (`PH_DATETIME` + " EST"), like the rest of the app.
  They were `toLocaleString()` — the viewer's clock — while the Day/Week/Month filter
  above them buckets by the **EST calendar** (the server dates everything `AT TIME
  ZONE 'America/New_York'`). For the PH team (UTC+8) that filed a request under
  "Aug 18" and then stamped it "8/19, 12:18 AM". Fixed here and in the Inventory
  item-history timeline, which had the same `toLocaleString()`.

## Which style code(s) to count (2026-08-27)
A re-released shoe carries several style codes (`315122-111/CW2288-111` — see
`receiving.md`). A rescale request sends somebody to a shelf, and that shelf can hold
pairs filed under either code, so the request has to say which to look for.

- `SkuCodePicker` (`src/components/SkuCodePicker.jsx`) renders **only when there is a
  choice**: one button per code, plus **All N codes**. Offered in all three places a
  request is touched — the `⟳ Rescale…` row modal, the standalone form (after Search,
  from the lookup's `skuOptions`), and the edit form.
- **All codes is the default.** The widest net is the one that cannot miss pairs filed
  under the other code; narrowing to one is the deliberate act.
- **`sku` is the selection; `sku_all` is every code that matched.** Two columns, because
  storing only the selection would throw away the list needed to pick differently later
  — with `sku_all` the choice stays reversible on the edit form.
- **The selection is validated server-side against `sku_all` read from the DATABASE**,
  never against anything the client sent (`create.js` checks it against the submitted
  match set; `update.js` re-reads the request's own). Otherwise "narrow the codes" would
  be a way around the no-retargeting rule above.
- **The `⟳ Rescale requested` chip matches on code OVERLAP, not string equality**
  (`skuCodes` in `src/lib/sku.js`, the client twin of the server helper). A request
  raised against one code of a dual-code shoe is still open against the row carrying
  both; equality would have gone silent there and let PH raise duplicates.

## "Send for rescale" from a New Inventory row (2026-08-25)
PH doesn't have to leave the worklist to raise a request. Every row on **New Inventory**
(`PHGrid kind='receiving'`) carries a **⟳ Rescale…** button beside Edit; it opens
`components/RescaleRequestModal.jsx` and creates **the same `open` `rescale_requests` row**
`create.js` has always created, so everything downstream (warehouse audit → reported-vs-actual
→ PH listing after audit) is untouched. No schema change, no new endpoint.
- **It does NOT set `restock_pending`.** A request is an audit *ask*; the flag is the
  warehouse's to set when it actually rescales. The two halves stay separate.
- **Pre-filled from the row**: every size at the qty we hold, the shoe name, the SKU, and the
  current price — but the price only when every size that has one *agrees*, since the request
  has a single price field and picking one of several would put a number on it nobody chose.
  A size held with no size on file (`'—'`) comes in blank rather than sending the warehouse a
  dash to count.
- **Our count stays on screen** in an "On file" column between the size and PH's own box, and a
  row whose two counts differ goes amber with a `N reported vs M on file` total. That comparison
  is the reason for the request, and retyping it from memory on another screen is where it used
  to get lost.
- **Duplicate guard, not a block.** The grid loads every open request once (`rescale-requests/list?status=open`,
  no date range — a request raised last month is still open work) and keys them by SKU: rows with one
  get a blue **⟳ Rescale requested** chip beside the status, and the modal names who asked and when.
  A second request is still allowed — a later recount can be exactly the point. Re-read on an
  explicit reload (so the chip clears once the warehouse audits) but NOT on the 15s quiet poll.
- **PH only, and only on New Inventory** (`canEdit && kind === 'receiving'`). Admin/warehouse read the
  same component at `/report` (kind=null) where they're read-only; the warehouse doesn't raise
  requests against itself. Guarded by `e2e/ph-send-for-rescale.spec.js`.
- The pinned Action column widens to 124px on this page only (`rightStyle(which, wide)`) — at 104px
  the button's label broke across two lines inside the button.

## The Rescale tab on New Inventory (2026-08-27)
A fourth tab beside Pending / In-Progress / Done, in the **`requests` violet** rather
than the listing blue — it is a different KIND of bucket, not a fourth stage of listing.

- **`phListingStatus` stays three-valued.** A fourth value would silently kill the
  ✓ Listed / ◐ Part-listed / • Not listed split chip on exactly the rows that need it.
  The tab keys on **`phTabOf(g, byVin)`** (`src/lib/ph.js`), which returns `'rescale'`
  when `rescaleRequestFor` matches and otherwise falls through to the listing state.
  Rescale **outranks** the listing state: a pair whose count is in question is not work
  PH can finish.
- **Counts on all four tabs**, off the same function the filter uses. The page defaults
  to `?st=pending`, so without them these rows would simply vanish with nothing on
  screen saying where they went.
- **`rescale_request_items (request_id, item_id)`** — `items.id`, not vin (the primary
  key, so no question about sticker formats can reach it), and a join table not JSONB
  (the grid asks item→request on every load). `ON DELETE CASCADE` both ways: removing a
  pair HARD deletes its row (`inventory.md`), which must not strand a link.
  Written by `create.js` from the VINs the **row modal** sends; a request typed on the
  standalone form names no pairs and stays unlinked, so it chips but moves nothing.
- **ALL-OR-NOTHING.** A row moves only when EVERY pair on it is linked to the same
  request (`rescaleRequestFor`). A partly-linked row would drag pairs nobody asked about
  out of Pending.
- **A row is all-linked or wholly unlinked BY CONSTRUCTION** — `groupPhSized` **rule 4**
  puts the request id in the group key, so linked and unlinked pairs of one SKU can
  never share a row (`ph-report.md`). `rescaleRequestFor`'s `every` is the assertion that
  keeps the two in step, not a case that fires in normal use.
  - **It used to fire, and it cost an audit (2026-09-18).** Rule 4 didn't exist, so rule 2
    merged the next delivery of the same SKU into the requested row (both untouched, so
    the scan day is omitted from the key). The moment one unlinked pair joined,
    `rescaleRequestFor` returned null and the row **silently lost everything the request
    gave it**: the chip, its place in the ⟳ Rescale tab, the audit worksheet, and
    **✓ Rescale done** — which was the only way to close a request. It didn't move the
    request's pairs into someone else's work; it made the request *invisible*.
    - Prod, request #41 on `IQ5085-102-`: first scan 09-15 (5 pairs), request 09-15,
      audit 09-16, **second scan 09-16** → one 19-pair Pending row holding 5 linked pairs,
      nothing on New Inventory pointing at the count. Four more requests (#17, #20, #24,
      #26) were stuck the same way. The blue `⟳ Rescale requested` chip was no help
      either: `openReqs` holds only `open` requests, and #41 was `audited`.
    - **The lesson generalises past rescale:** the group key and the things keyed OFF a
      group have to agree. Any future all-or-nothing property of a row needs a matching
      component in the key, or the next merge quietly revokes it.
- Two states, one tab: **⟳ Awaiting count · Nd** (nothing to do yet — the day count is
  the only thing on screen saying a request nobody audits has parked its pairs) and
  **✓ Counted** (+ `N short` / `N extra`), which IS the work.
- **`status = 'closed'`** (+ `closed_by`/`closed_at`) is the terminal state the loop
  never had. `audited` was terminal, so the green home badge counted up forever and the
  linked pairs never left the tab. `POST /api/rescale-requests/close`, PH-only, from
  `audited` only.
  - **Closeable from BOTH screens.** The grid's button rides on a row, and a request
    whose pairs have been merged, sold, shelved or removed has no row to ride on — which
    is how prod collected five audited requests nobody could finish. The request's own
    card on **Rescale Requests** carries the same one-click **✓ Rescale done** (PH only,
    `audited` only), disabled while the listing plan above it has unsaved edits, since
    closing reloads the list. A **Closed** filter tab (PH) shows them afterwards with
    their saved plan read-only — `closed` used to fall through to the "Open" pill, so a
    finished request read as outstanding work.

### The listing worksheet — the count IS the guide
After an audit, what PH must list is the **warehouse's count, not ours**: the shelf held
9×4 / 9.5×5 / 10×3 while `items` knew about one pair of 9. So the pricing and the store
ticks live on the audit table (`Size · On file · Reported · Actual · Δ · Global
indicator ↻ · Final price · II · AL · SX · SH`), and the per-size table below drops them
(`guideModeFor`), keeping Qty / Cost / Note / History — the fields that still describe
the pairs we hold.

**Save writes BOTH**, which is the whole point:
- every counted size → the request's `listing` blob, documented and visible to both
  teams on Rescale Requests;
- the sizes we actually hold → the real `items` rows through the same `phUpdateGroup`
  every other row uses, so the flags land on stock and PH never ticks a shoe twice.

A size the shelf has and we don't is tagged **not on file** and can only be documented —
there is no inventory row to write to until the warehouse counts it in.

**↻ consumes `{ configured, results:[{ size, global_indicator, price, basis }] }` — an
ARRAY**, the same shape `fetchGi` on the Rescale Requests page reads; the two must not
drift. Use the server's `price` (it rounds through the configured markup) rather than
recomputing. A size Alias has no price for is simply ABSENT from `results`, so the fill
reports "2 of 3" instead of leaving blank boxes that look like a dead button.

**Layout:** `.ph-detail` is a flex ROW, so its children size to content — which left the
panel in a quarter of the drawer with a field of empty space. The count panel and the
size table are `flex: 1 0 100%`; the worksheet scrolls inside `.ph-audit-scroll` so the
row never scrolls sideways.

## Notes
- **In-store and old-stock VINs are rescaled since 2026-12-18** ("Every 1ID can be rescaled"
  above); they reach PH only through the Rescale list while `restock_pending` is set.
- The two halves loop: PH request → warehouse audits/rescans → restock worklist
  → PH re-lists. Reasons may be revised after team confirmation.
- `db:reset` clears `rescale_requests` along with inventory.

## Page-guide QA of Rescale Requests (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`) found and fixed:
- **A count in progress was thrown away without a word** by Cancel, another request's
  **🔍 Audit shelf**, the Scanning / Typing switch, a status tab, the date bar, a refresh or
  Home. `auditTouched` (a scan, a typed number, a removed row, a note) now feeds the unsaved
  guard, and each of those asks first (`dropAuditOk`).
- **A request that stopped being open under a count** (PH cancelled it, somebody else counted
  it): `resolveAuditScan` refuses a non-open request and `audit.js` answers **409 `gone`**; the
  screen closes the panel, reads the list again and says why (`auditGone`). Before, scans kept
  counting on the screen and Submit said "Request not found or already audited" with the panel
  stuck open.
- **A first load that failed showed "Loading…" for ever** → "The list was not loaded.
  ↻ Try again".
- **One size on two rows**: `mergeSizes` adds them together on create, edit and audit submit,
  and `RescaleCompare` sums per size (a cell showed one row's number under a total of both).
- **Unsaved listing plans are tracked per request** (`dirtyIds`): saving one plan no longer
  switches the leave-warning off for another; a re-read keeps a dirty plan's draft; a tab, the
  date bar and **+ New request** ask before leaving one (`leavePlansOk`).
- **Listing save race**: `updateRescaleRequestListing` writes only onto the row version it
  checked (`listed_at::text`), so two saves that both passed the check cannot both land.
- A scan that WAS counted with a warning is listed under **Counted, with a warning**
  (`.rc-audit-warns`), not under "Scans that didn't count". The list says when it is cut at
  500 requests. PH's form asks before going back with a half-typed request.
- **Told to the owner, not changed:** the list shows only requests MADE in the period picked
  (default Day), so an open request from an earlier day is not on the warehouse's Open tab
  until Week / Month is picked, while the Home badge counts every open one.

## Page-guide QA (2026-12-28 EST) — PH Rescale Stock
Scenario review before the "?" guide (`src/lib/help/phRescale.js`, `page-guide.md`). Fixed:
- **A sold / shipped pair could never leave the worklist.** A pair rescaled and then sold before
  PH pressed ✓ Restocked keeps `restock_pending` (selling does not clear it), and its line showed
  only "Sold — nothing to list" — no button. The line now also has **✓ Restocked**
  (`restockedBtn`, `data-guide="line-closed"`). The server never checked the status.
- **A list that failed to load said "Loading…" for ever**, and a change of dates that failed kept
  the OLD dates' lines under the new dates. Now the lines go and the page says "The list was not
  loaded. ↻ Try again" (`ph-load-failed`); a quiet re-read that works clears the red message.
  (Same component, so New Inventory and Listings & Sync got it too.)
- Not fixed, by design: ✓ Restocked does not ask first and has no undo on the page (the guide
  says so). The home "Restock" count is every `restock_pending` pair of every date and status,
  while the list hides no-box / box-swap / issue / waitlisted pairs and shows one date range —
  the two numbers can differ (the guide only says the count is for every date).
- After the reviewer's pass (same day): `markRestocked` writes "Taken off the Rescale list — the
  pair was already Sold / Shipped" for such a pair (every other pair keeps "Restocked — moved to
  inventory"); the guide has a `closed` key for a sold / shipped line on the list; changing the
  dates with a line open asks first (`okToChangeDates`: "Yes" closes the edit as Cancel does).
  Lock behaviour in `load()` is unchanged - see `ph-report.md`.
