# Receiving (intake)

Component: `Receiving` in `src/App.jsx` (also reused for **rescale** and **in-store**
intake via `mode`). List of past batches: `BatchList`. Endpoints under `api/batches/*`,
`api/vins/reserve.js`, `api/items/lookup.js`.

**In-store buying** (`mode="instore"`) is a full 4-step wizard like receiving but with a
shipment-less header (Store/location only). Flag split: `noShipment = isRescale ||
isInstore` gates the header; the Review + Issues steps are gated on `isRescale` alone so
in-store keeps all 4. In-store is fresh stock scanned like receiving (NOT VIN-rescan).
Full detail: `in-store.md`.

**Raw 1ID mode** (`prefs.rawVins`, per person): instead of minting a VIN to print, the
warehouse scans a **pre-printed sticker** onto each pair — scan the shoe, scan the
sticker. Nothing is minted, and a pair without one can't be committed (it rides the same
`isUnresolved` machinery as a missing size). **Receiving against a PO** works the same way
the same way — scan the shoe (it lands on its manifest row, any order), then the sticker
onto that pair; ticking a row by hand is the fallback. Full rules: `docs/context/vin-stock.md`
and `purchase-orders.md` → "Scan-first, any order".

## 4-step wizard (receiving / in-store) / 2-step (rescale)
0. **Inbounding from (required, 2026-12-15)** — the first field of Step 1 on a SHIPMENT
   (`!noShipment`: single batch, new multi-box batch, and a box of an open batch; not
   rescale / in-store / existing). **The options are a saved list** (table
   `inbound_sites`, `GET /api/inbound-sites`, shared hook `useInboundSites()` in
   `src/hooks.js`), seeded with Manheim (Main) · Up to Hill · Kready's Farm · Cristine's
   Section (House); the KEY is stored. **"+ Add new location"** (last option, 2026-12-15,
   like "+ Add new supplier name") opens a small modal; unlike a supplier it is **saved at
   once** (`POST /api/inbound-sites { label }`, warehouse + admin) and then selected, so it
   is kept even if the receive is abandoned. 2–60 characters; the key is the label slugged
   (`e2e garage` → `e2e_garage`, `_2` when a different label already has that slug); a name
   that exists in any letter case returns the saved one (`existed: true`), never a second
   row. The server's error shows in the modal. `src/lib/inboundSites.js` holds the seed +
   the tab's copy of the list (`inboundSiteLabel` — an unknown key shows as the key itself). `goStep2` and `openBoxSlot` refuse until one is picked ("Pick where you are
   inbounding from."). Saved on **`batches.inbound_site`** (commit / create-open) and on
   **every pair, `items.inbound_site`** (`insertItems`) — a multi-box batch can have its
   boxes received in different places, so box-commit sends its own `inboundSite` and falls
   back to the batch's. Blank on page load, kept after a commit (one person, one place per
   shift). **The server does not require it** (dozens of direct API callers and tests post
   without one) — it only refuses an unknown value (`commit` → 400; `create-open` and
   `box-commit` store none / fall back to the batch's, as before); NULL = received before
   the question existed. **Every server-side check reads the table**
   (`api/_lib/inbound-sites.js`: 15 s cache, dropped on POST, one fresh re-read before a
   key is called unknown; if the table cannot be read — code deployed before `db:setup` —
   the four seeded places are used). **A pair's location is what the other screens show
   instead of its shelf** — `inventory.md` → "Warehouse location instead of the shelf". Shown on the Batch page header ("Inbounded from …").
1. **Shipment details** — buyer defaults to `stickballman12`; supplier + date
   required. **`api/batches/commit` now enforces supplier AND tracking # server-side**
   for a receiving batch (400 if either is blank) — a batch must be traceable to its
   shipment; rescale is exempt.
   **"No tracking number" checkbox** (`batches.no_tracking`, `header.noTracking`) is the
   only way past the tracking half: some inbounds genuinely arrive without one
   (hand-delivered, local pickup, a supplier who never sent one). It's a **stated fact,
   stored on the batch** — deliberately distinct from `tracking_number IS NULL`, which is
   just an empty field. Ticking it **clears and disables** the field, and the server
   **nulls any tracking sent alongside the flag**, so the two can never disagree. Also
   enforced client-side at step 1 (`goStep2`) so the refusal lands before every shoe has
   been scanned, not at commit. In **multi-box** it hides the per-box tracking inputs
   (rows read "No tracking number") and rides along to `createOpenBatch`; **hidden while
   receiving against a PO**, whose numbers come from the labels. It **resets after each
   commit** — left sticky, the next shipment would quietly commit as untracked. **A negative cost is rejected** (400, not silently
   nulled). **A BLANK cost saves as NULL ("not known"), never as $0** — `toCost` in
   `api/_lib/intake.js`, the single copy all four intake paths now import. It used to be
   `Number(v)` guarded only by `isFinite && >= 0`, and `Number('')` is 0, so every
   skipped cost box was quietly recorded as a free shoe. A deliberate zero still works
   (type `0`). Blanks are backfilled later on the Costs page (`costs.md`). **Cost is per
   SHOE, not per batch (2026-09-15):** every cart card has a "Cost ea" box; the header's
   "Default cost ($ per pair)" only fills rows left blank, and a PO-linked receive
   inherits `po_lines.unit_cost` per size before falling back to it — resolution order
   and the `from PO` / `batch default` / `no cost` hint are in `costs.md`. The **supplier dropdown is loaded from `GET /api/suppliers`** (seeded
   list + auto-saved custom names + every name already on a batch — the same
   list the Inventory supplier filter uses, see `inventory.md`); picking "Custom…" and typing a new vendor
   auto-saves it on commit (`addSupplier`, V6 Feature 1). Tracking typed /
   camera-scanned / OCR'd from a label photo (`src/trackingOcr.js`: zxing →
   Tesseract.js, lazy-loaded). The decoded string is normalized by
   `parseTrackingNumber` (`src/lib/codes.js`): **UPS** = a *standalone* `1Z`+16
   token; **FedEx 2D** labels decode to ISO-15434 `[)>` MH10 data whose `31Z`
   element holds the 34-digit Ground "96" barcode → **last 12 digits = tracking**
   (a bare `96…` Code-128 works too). The UPS match must be standalone so the
   field code in `…3(1Z9632…)` inside a FedEx blob can't false-match as UPS.
   As the tracking # is entered it's checked against
   past batches/boxes (`GET /api/batches/check-tracking`, debounced); a repeat
   shows a **non-blocking duplicate warning** and, if committed, sets
   `batches.duplicate_of` (V6 Feature 8). Every duplicate is now also **logged** —
   see "Duplicate tracking numbers" at the end.
   **Multi-box (Boxes expected > 1):** the single Tracking field is hidden and a
   **box list renders inline on this page** (`boxSlots`, synced to the count): one
   row per box with its **own tracking #** (type / camera-scan) + **"Add items"**.
   Boxes are scanned **in any order**; "Add items" runs that box through
   Items → Review → Issues → **Submit box**, then returns here. The OPEN batch is
   created **lazily on the first box commit** (`ensureBatch` → `createOpenBatch`),
   then each box is `batchAddBox` (explicit `boxNumber` = slot, so out-of-order
   boxes keep their number) + `boxCommit`. **`commitBoxItems` claims the box with an
   atomic compare-and-swap** (`UPDATE … WHERE status <> 'received' RETURNING id`)
   **before** inserting items, so two concurrent commits can't both insert →
   duplicates (TOCTOU); the loser 409s ("already submitted"). **The whole save is one
   transaction** (`sql.interactive`, 2026-12-25): claim, items, intake events and
   auto-complete — a failed save leaves the box **pending** and the retry works. The batch
   row is locked first, so boxes of one batch save one at a time and two last boxes at once
   still complete it. (Unit issues, shipment issues and cases are written after it.)
   **An empty PO box** (`items: []`) is accepted only when the box holds no pairs and is a
   label that declared pairs (`getBoxDeclaredUnits`: `po_box_id`, else tracking); it lands
   `received` with 0 items and its label reads short. Any other box with no items is
   refused — including whole-order and store orders, whose labels declare nothing. **Finish batch** closes it (or it
   auto-completes when received == expected); leaving via Home keeps it open to
   resume from the Batches page. Single-box (=1) keeps the original one-shot
   `batchCommit`; "Add box" from the Batches page still drives box-mode
   (`batchContext`).
   **Box slots with a tracking # persist even before items are added**
   (`persistBoxSlots` → `POST /api/batches/sync-boxes` → `syncBatchBoxes`, called
   after the batch is created, on tracking blur/scan, and at Finish). So a box
   whose tracking was scanned but got **0 items** still shows on the Batch page
   (with a red 0-item count) instead of disappearing. Only **tracking-bearing**
   slots are materialized (blank slots are left out so the "Add box" next-number
   logic isn't thrown off); `addBatchBox` is now **find-or-create by box number**,
   so committing a pre-materialized slot re-uses its row instead of duplicating.
   The Batch page (`getBatchWithBoxes` now also returns `items`) lets each box row
   **expand to its shoes** — VIN → full detail/history via `onOpenItem`.
   **Continuing a pending box** (`onAddBox(batch, box)` → `batchContext.box` →
   `boxTarget`): each non-received row has its own **"Add items"**, which opens
   Receiving in box-mode **aimed at that box** — its tracking prefills the header and
   the commit passes `boxNumber = box.box_number`, so `addBatchBox`'s find-or-create
   **reuses that row**. `+ Add box` (no `box`) still means a box that isn't listed at
   all — using it to continue a pending box is what left staff with an empty box
   beside the one they meant to fill. A box with pairs in it gets **Edit box** instead (below) —
   the box-commit CAS refuses a submitted box, so "Add items" would 409.
   **Continuing a box shows what is already in it** (2026-09-23). A reopened or pending
   box keeps its pairs — `commitBoxItems` only ever appends — but the Items step opened
   EMPTY, so a row reading "11 items" led straight to a cart reading "0 units". From the
   floor that reads as *reopening wiped the box*, and worse it leaves nothing to check the
   pair in your hand against, so one gets scanned twice or skipped. Box mode now loads the
   box's own units (`api.batchFull` filtered on `box_id`, which the effect used to skip
   whenever `boxTarget` was set) and lists them **read-only** above the cart
   (`.box-existing`, grouped shoe → size, collapsible): *"Already in Box 3 · 11 pairs —
   these stay exactly where they are; scanning now adds to them."* Read-only is the point:
   those units exist with their own VINs, and re-committing them would double the box. The
   step header counts **new** units for the same reason, and the title says **Box 3**
   rather than "Add box". Guarded by `e2e/batch-continue-box.spec.js`.
   **EDIT BOX (2026-09-23).** *"Re-opening a batch does not allow the user to edit the
   contents."* The **Already in Box N** list is no longer read-only: tap a **size chip**
   → `SizeEditModal` opened on that group (`defaultScope="same_group"` = every pair of
   that code + size in this box); **SKU…** → `SkuEditModal` (moved to
   `src/components/SkuEdit.jsx`) on the whole shoe (`defaultScope="same_box"`, a new
   `set-sku` scope — `findSkuBoxSiblings`: same code, same batch, same box, every size);
   **Remove…** → `RemoveUnitsModal` (per-size keep counts → `items/delete`, archived to
   Deleted). Same endpoints and guards as Inventory (sold/shipped can't be removed; a
   listed pair is corrected and PH is told). Adding is still scanning. The Batch page's
   **Reopen box** and a pending box-with-pairs' **Add items** both read **Edit box**; an
   empty pending box keeps **Add items**. The units are still never re-committed.
   Guarded by `e2e/batch-continue-box.spec.js` ("Edit box: …").
   **Pre-sell: every shoe starts ticked** (2026-09-23): ticking *Pre-sell shipment* puts a
   ticked **Pre-sell** toggle on every cart row (beside Box / No box and GOAT only) — the
   ones that weren't pre-sold are unticked — and a running count on Items and Review. The
   old "all of it / only some" question is gone. Full rules: `docs/context/pre-sell.md`.
   **A pre-sell pair needs no 1ID / gets no label (2026-12-01)** — only the unticked ones
   do; a 1ID scanned right after a shoe frees that one pair (`pre-sell.md` → "No 1ID on a
   pre-sell pair").
   **A size declared wrong is corrected in place, not re-received** (2026-09-22): the ✎
   on each row of a box's contents (and beside **Size** on the item detail) changes the
   size on the pair, clears the UPC and re-prices it — and the same fix opens off a size
   chip in **Edit box**. Rules: `docs/context/inventory.md` → "Correcting a size".
   **Reopening a submitted box** (2026-09-12; the button reads **Edit box** since 2026-09-23): *"I submitted box 3, then found two more
   pairs in it"* had no route but `+ Add box`, which filed those pairs under a box number
   that isn't on the carton. Now every received row (warehouse, batch open OR done) has
   **Reopen box** → confirm → `POST /api/batches/reopen-box` → `reopenBatchBox`: the box
   goes back to `pending` (its pairs stay — `commitBoxItems` only ever appends) and the
   batch is reopened with it if the submission had finished it (add-box/box-commit refuse
   a finished batch). The page then calls `onAddBox(batch, box)` straight away, so the
   person lands in box-mode aimed at that box, same as continuing a pending one. On the
   re-submit `commitBoxItems` keeps the ORIGINAL `received_by`/`received_at`
   (`coalesce`) — the second-pass pairs carry their own `created_by` + intake event. A
   pending row that already has pairs shows **"reopened"** rather than "pending" (which
   the hint defines as "nothing scanned yet"). Reopening a box that isn't received is a
   409. Note the PO side is untouched: a purchase order that already auto-closed on the
   first submission keeps its reconciliation snapshot (`reconcileOutcomeForIntake` is
   gated on `status = 'receiving'`), exactly as with **Reopen** on the batch — reopen the
   PO separately if its count has to move. Guarded by `e2e/batch-continue-box.spec.js`.
   **Which number a new box gets is staff's call, not a counter's** (2026-08-14).
   `+ Add box` used to hard-code max+1, which is only right while boxes arrive in
   order: box 6 of 9 turning up a day after the rest was filed as **box 10** and
   stopped matching the label on the carton. Box-mode step 1 now shows a **Box
   number** field — pre-filled with the next free number, listing what's already
   recorded, warning when the number is a box already **received** (blocked on Next)
   and saying so when it's an existing **pending** slot (which it then fills, via
   find-or-create). Receiving against a PO takes each slot's number from the
   **label's own `box_number`**, not its position in the list.
   **When the batch is being received against a PO, the tracking number picks the number
   for you** (2026-08-15): box mode loads that order's labels and, the moment the tracking
   entered matches one, sets the field to that label's number and says so in the affirmative
   ("Tracking matches Label 6 — recording it as box 6"). Not locked — a parcel can be
   re-taped with the wrong label, and the person holding it can see that. This is the fix at
   source; the reconciliation view corrects the *reading* of boxes recorded before it
   (`docs/context/purchase-orders.md`).
   **Renumbering a box already recorded**: pencil on any Batch-page box row →
   `POST /api/batches/renumber-box` → `renumberBatchBox`. Available on **received**
   boxes too (that's when the mismatch is noticed). A collision with a box that holds
   stock is refused (nothing else would stop two box 6s — there's no unique index on
   `(batch_id, box_number)`); an **empty pending** row at the target number is
   absorbed instead, and the moving box **inherits its tracking number** if it has
   none of its own — that slot is often the only place the label's tracking was
   ever written, and an empty tracking field is what breaks the PO label match.
   **Correcting "boxes expected"** (2026-11-13, Brent typed 130 for a 30-box shipment):
   pencil next to the `received/expected boxes` count in the Batch-page header (warehouse /
   admin; hidden on PH's read-only view) → `POST /api/batches/set-expected` →
   `setBatchExpectedBoxes`. Lowering it **deletes the empty pending slots numbered above
   the new count** (no pairs, no tracking, no PO label tie; re-checked inside the DELETE).
   Refused, with nothing changed, when more boxes than the new count hold something, or
   when a box that holds something is numbered above it (named — renumber it first). It
   does **not** finish the batch even when every box is now in: Finish runs the PO
   reconciliation + alert, which stays a deliberate press (the notice says to press it).
   No change log table: who changed it is in the server log line.
   Spec: `e2e/batch-expected-boxes.spec.js`.
2. **Items — rapid scan** (`rapidScan`, replaced the Add Item modal 2026-08-14).
   The scan field lives **inline on the step** (`.scanbar`, sticky) — no dialog
   between scans, because the warehouse scans box after box and every stop cost
   time. Field auto-focuses so a **HID scanner gun types straight in** (only on a
   `(pointer: fine)` device — a programmatic focus on a phone pops/traps the
   keyboard, see the iOS note below). Auto-detects UPC vs SKU. Re-scanning a shoe's
   boxes **auto-increments qty by size**; a different SKU just starts its own line
   (the old "Different shoe detected" prompt is gone with the modal).
   - **Each scan is optimistic**: the line is prepended as `pending` and the
     catalogue lookup + `reserveVins(1)` resolve behind it, so the next scan never
     waits. On resolve it either replaces the placeholder or **merges** into the
     same shoe already in the cart (same SKU + same box/GOAT status).
   - **The UPC is a per-SIZE fact and rides on the size row, never on the shoe
     line.** One UPC identifies one size's box, so the code scanned off *this*
     box is the only one that may be stamped on *this* pair. Until 2026-09-03 the
     cart held a single `upc` per shoe line, set by the first scan, and the commit
     stamped it on every size committed with it — a whole receiving box came out
     wearing one UPC across five sizes (1,029 prod units repaired; see
     `scripts/repair-unit-upcs.mjs`). Three rules keep it honest: a **SKU** lookup's
     UPC is never treated as scanned (it belongs to whichever size the catalogue
     returned), **merging** a scan into a shoe already in the cart doesn't lend that
     shoe's code to the new size, and **retyping a size clears** its row's UPC. A
     row with no scanned code commits `upc = NULL` — blank is the honest answer,
     and the box-label prompt then asks for the real one (`no-box.md`).
   - **Nothing a scan produced is ever dropped.** A failed lookup becomes a red
     line carrying the raw code with typeable name/SKU; a product with no size from
     the catalogue gets a red **`size?`** row. Both are `isUnresolved` → they block
     Review/Issues/commit (`unresolvedMsg`) until filled in, and being blocked
     **puts the cursor in the first missing field** (`focusFirstUnresolved`) — the
     error line sits above the sticky footer, far below the fold on a long cart.
     The `size?` field renders on the row's **`needsSize` flag, never on the live
     value**: keyed on the value it unmounted on the first keystroke, so a size like
     "10" could not be typed past the "1". Two sizeless scans of one shoe stay as
     two rows (two unknown sizes aren't one size scanned twice) and **fold together
     on blur** once both are typed to the same size (`mergeSizeRow`, carrying the
     units' VINs across) — on blur, not per keystroke, or "1" en route to "10" would
     dissolve into a real size-1 row mid-type.
   - **A sizeless UPC remembers its size within the cart** (`knownUpcRow`). A UPC is
     one size's box, so once the first box of a code has its size typed in, every
     later scan of that code lands on that size row (+1) instead of opening another
     `size?` row — those boxes rapid-scan like recognised ones. Same for a code the
     catalogue doesn't know at all: once its first red line is filled in by hand,
     later scans bump that row rather than opening a new red line (Undo steps it
     back one). The catalogue's own size always wins. This works because **filling
     in a `needsSize` row keeps its scanned UPC** — only retyping a size that was
     already known clears it (before 2026-10-02 the first keystroke wiped it, so
     those pairs also committed `upc = NULL`).
   - **Box swap** (2026-11-03) is a third answer beside With box / No box — on the bar, each
     cart row and each PO-manifest shoe: no box YET, no sticker asked for, no label printed,
     committed as `box_swap`, never PH's (`no-box.md` "Box swap").
   - **`scanBoxMode`** ("Scanning as: With box / No box") is **sticky** and applied
     to every scan — the SOP already says to scan no-box pairs separately. Per-shoe
     box status and **GOAT only** (`goat_only` → PH lists to Alias(GOAT) ALONE;
     StockX/Shopify N/A) are now chips **on the cart row**, not in a draft.
   - **Undo last scan** removes that unit only (by its VIN, or the whole line if it
     hadn't merged yet). One-shot, and it outlives the flash message.
   - The **1200 ms re-read cooldown applies to the camera only** (`fromCamera` →
     `isCameraReread` in `src/lib/codes.js`, pure + unit-tested because a headless
     browser has no camera to drive). A live camera re-reads one barcode many times
     a second; a gun/typed submit is a deliberate act, and six identical boxes
     scanned back-to-back are six pairs — silently dropping the fast ones is the one
     failure this flow can't afford. The manual-add modal's `addCode` is scoped the
     same way.
   - **`+ Add manually`** opens the old modal (draft + size chips + "Complete
     item ✓") for a code the catalogue can't resolve at all; it's also what PO
     receive's "+ Add unexpected" opens.
   **Newest scanned shoe shows on top** of the cart; **sizes sort smallest→largest**
   (`compareSizes`, V6 Features 3 & 6).
   ⚠️ Scan **no-box pairs separately** so their VINs/labels don't get mixed with
   with-box pairs (see SOP-WAREHOUSE.md).
3. **Review** (V6 Feature 4) — the dedicated review-before-submit screen, size-sorted.
   With scanning no longer interrupted, **this is where a wrong catalogue answer
   gets caught** (a Nike scan that resolved to an adidas): **name and SKU are
   editable per shoe**, and **`+ Add size`** fills a missing one (reserving its VIN).
   Per shoe: toggle **box status**, **±qty per size** (＋ reserves a VIN, − drops the
   trailing one), remove a size, or delete the whole line. Expand a size to see its
   units; **"＋ Issue" per VIN** opens a defect editor — add one or more defects, each
   a **type** (`DEFECT_TYPES` dropdown — flagging **`no_box` also forces the unit's
   status to `no_box`** on commit, same as the box toggle) + optional note + photos
   (`src/components/DefectPhotos.jsx`, uploaded to R2 keyed by VIN via
   `api/photos/sign-issue`). Flagged units show "⚠ N issues". On commit each defect
   becomes an `item_events(type='issue')` with `{defectType, note, photos}` (see
   `commit.js` `unitIssues` → `insertIssueEvents`). Defect photos are per-VIN,
   separate from the per-SKU listing photos.
4. **Issues** — shipment-level: no-box pairs auto-listed; manual issues addable, **each
   with its own photos** (parcel, label, inside). Finish commits. Every real problem from
   steps 3 and 4 opens an **Inbound Issues** case and holds a flagged pair (`inbound-issues.md`).

## A received box is tied to its LABEL (2026-10-23, store orders)
`batch_boxes.po_box_id` records which of the order's labels a received box is. Receiving
sends the slot's label (`poBoxId`) on `add-box` / `sync-boxes`; the server keeps it only
when the carton's number agrees (`resolveBoxLabel`). On a **store order** (Joey's: each
store ships its own boxes) the two MUST agree — that tie is which store's pairs these are —
so a mismatch is refused at submit with a "Receive it not tied to a store" way out (tied
later on the order). Each box slot shows a **Store:** chip. Tracking numbers now match
**alphanumeric only** ("1Z-999 AA1" = "1Z999AA1"). Full rules:
`docs/context/purchase-orders.md` → Store orders → Receiving.

## The PO banner says whose manifest it is (2026-09-02)
Once a PO is linked at step 1, the banner has always carried **Print manifest** (Per box /
Whole order, PDF or CSV) — the sheet the warehouse prints and ticks pairs off as they
unpack, for the very common case where the supplier never taped one inside the parcel.

What it now also says is **where that list came from**. `manifestSource()` /
`manifestSourceNote()` (`src/lib/manifestSource.js`) render `.po-manifest-src` under the
banner in the two cases that need saying: **entered on the supplier's behalf** (amber —
"the supplier did not scan this order", named to the PH member who typed it) and **no
manifest at all** (red — receiving blind). A supplier-scanned manifest shows nothing,
on purpose. The same judgement is stamped on the printed sheet, so the caveat survives
the walk to the pallet — full rules in `docs/context/purchase-orders.md`.

Nothing about *which* list is used changed: PH's on-behalf lines were always the order's
expected count and still are. Guarded by `e2e/receiving-manifest-source.spec.js`, which
covers all four kinds and asserts the supplier case stays silent.

## One shoe, several style codes (2026-08-27)
A re-released shoe is sold under more than one style code, and StockX writes them all
on a single `styleId` (`315122-111/CW2288-111`). The Alias catalog only ever knows ONE
code at a time (`aliasCatalogBySku` searches on `primarySku`), so taking its reply
verbatim silently threw the rest away — the box declared two codes and the app filed
the pair under one, picked by nobody.

`skuCodes()` (`api/_lib/util.js`, beside `primarySku`, same `[/,|]` separators) returns
every code. `upc-search` / `sku-search` now return **`skuOptions`**, and resolve in this
order:
1. **One code** → unchanged.
2. **Several, but we already hold stock under one of them** → `knownSkuAmong(codes)`
   (`db.js`, ordered by unit count so one mis-keyed pair can't outvote a shelf) resolves
   it silently. **No question is asked.** Same principle as the Box Labels tool: our own
   stock before the catalogue. This runs OUTSIDE the response cache deliberately — a
   resolution baked into a cached entry would keep asking long after it was answered.
3. **Several, never received before** → the client asks.

**The ask is never a dialog.** Rapid scan's whole trade is that nothing interrupts a
scan, so a multi-code line rides the exact machinery an unknown size does: it lands in
the cart, shows an amber *"sold under N style codes — pick the one printed on the box"*
panel, is answerable in the Items list **or** on Review, and blocks Review + commit
(`needsSku` → `isUnresolved`) until it is answered.

**Asked once per shoe, not per pair:** `pickSku` writes the answer to every cart line
sharing that **option set**, and `pickedCodeFor` makes later scans of the same shoe
inherit it — so no second line is created and `sameSku` folds them together. Across
sessions, rule 2 takes over the moment the first pair commits.

Why it blocks the commit: filing a pair under the wrong code splits the SKU in the PH
grid (`groupPhSized` keys on the raw sku string) and hides it from anyone searching the
other code — the same class of silent wrong data as a missing size.

**Not covered:** `PoScanModal.jsx` (supplier PO scan-out) has its own scan loop and no
picker yet; a dual code landing on a PO line is low-stakes because reconciliation
already matches on code groups (`purchase-orders.md`).

## Finding a batch by the number on the parcel (2026-08-27)
`BatchPage.jsx` (warehouse `/batches`, PH `/ph/batches`) has a search box above the two
lists. What a person actually has in hand when they go looking is a **tracking number** —
it's on the carton, in the courier's email, in the supplier's message — and it was the one
identifier this page couldn't find a batch by.

**A batch carries tracking in two places and both are real cartons:** `batches.tracking_number`
(a single-box shipment, or whatever was typed at intake) and one per box in
`batch_boxes.tracking_number`. Searching only the first finds nothing for the multi-box
shipments, which are most of them. Both list queries now return `box_tracking_numbers`
(a `text[]` aggregate), and the matched number is printed on the row — otherwise the answer
is "some batch" rather than "this parcel's batch".

**The search runs in SQL, not over the list on screen.** `searchBatches(q, {phSafe})` in
`api/_lib/db.js`, reached as `GET /api/batches/list?q=…`. This is the point of it: the lists
show one page (25 rows) and the box in someone's hand is as likely to be from
March. Filtering the window would answer *"no such batch"* for a batch that exists, which is
the worst answer available. While the server answer is in flight the page filters what it
already has (`batchMatchesSearch`), so it reacts as you type, then widens.

**Matching is loose in the same three ways as the PO search**, through the same
`trackKey` (`src/lib/postatus.js`, imported into `db.js` as `searchTrackKey`): substring,
because people quote the last 4–6 digits; punctuation and spaces stripped, because a
number pasted from an email is `1Z 999 AA1 01 2345 6784` and a scanner types it clean; and
the **batch code** too, since that's the other thing printed on the carton. Stripping to
`A-Z0-9` also means no `%` or `_` can reach `LIKE` — the wildcards are ours. A query that
normalises to nothing (`"----"`) matches **nothing**, not everything.

⚠️ `db.js` has a *second* `trackKey` further down (whitespace-only) used to match a label to
a box. Different job, stricter rule — don't merge them.

### ⚠️ Most batches have NO boxes, and that is normal (2026-08-27)
`batch_boxes` rows exist only for a **multi-box** batch or one **received against a PO**.
The ordinary receiving wizard commits its pairs straight to the batch with `box_id` NULL
and creates no box row at all. On prod that is **165 of 190 batches — 984 pairs**,
including ones received yesterday. It is not old data.

The Batch detail page grouped every item under its box, so for all of those it rendered
*"Boxes (0) · No boxes yet"* and **none of the shoes** — over a batch whose list row said
"13 items" and showed a tracking number. Reported from the floor as *"why no boxes?"*.

Now: items with no `box_id` are listed in their own card, and the page adapts.
- **No boxes at all** → an **Items (N)** card with every pair, and the header counts
  *items* instead of showing "0 boxes" (which reads like something went missing).
- **Boxes and loose pairs** → the box list, plus a **Not in a box (N)** section, so a pair
  scanned into the batch before its boxes were recorded can't quietly disappear.
- The Boxes card itself is hidden when there is nothing to say — no boxes, none expected,
  and no way to add one.

The rule to keep: **a pair in this batch appears on this page**, whatever the box column
says. Guarded by `e2e/batch-unboxed-items.spec.js`, which seeds both shapes.

### The batch's own manifest report — PDF or CSV (2026-08-28)
`src/lib/batchReport.js` (`buildBatchReportPdf`, `buildBatchReportCsv`,
`batchReportFacts`, `batchReportRows`), offered on the Batch **detail** for any batch, PH
included — they are the ones asked "when did this land and against which order".
E2E: `e2e/batch-report.spec.js`.

**The four facts that identify a shipment on paper**, in a labelled grid across the head
of every page: **DATE ORDER** (`purchase_orders.date_of_purchase`, so it comes from the
order, not the batch), **DATE DELIVERED** (`date_received` — the day it was received here,
which is what "delivered" means to the reader), **BATCH NO.** and **PO NUMBER**. Beneath
them, every pair counted in, folded to **one line per SKU + size** — a manifest is read
against a carton, not pair by pair. **Order: grouped by SKU, sizes smallest → biggest
(`compareSizes`), then box** (Brent, 2026-10-26 — box-first split one SKU across the
sheet). SKU is the first column in both formats; the PDF shades by SKU group with a rule
between SKUs. **Each SKU closes with a subtotal row and the sheet with a GRAND TOTAL
(SKUs + pairs)** (`batchReportGroups`, 2026-10-27). In the CSV those numbers sit in their
own **Total** column, never in Qty — summing Qty must still give the pair count.

- **Where a fact is missing it is stated, not left blank**: "no purchase order", "not
  recorded", and a delivered date falling back to the creation day is marked `(created)`
  rather than passed off as a stated delivery.
- **Both formats are built from ONE input**, like the PO manifests, so a CSV can never
  disagree with the PDF of the same report. The CSV writes `loose` in the Box column for
  an unboxed pair, matching the PDF — Box is an identifier, not a quantity, so nothing
  arithmetic is lost and an empty cell reads as "missing data".
- **The four facts repeat on every CSV row.** A CSV gets sorted, filtered and pasted into
  someone else's sheet; a header block would be lost the first time that happens.
- Built client-side, jsPDF lazy-loaded, and **downloaded rather than auto-printed** —
  navigating a popup to a blob PDF is flaky across browsers (`manifestPdf.js`). A failed
  lazy import surfaces as an error, never a dead button (`label-print-csp-and-stale-chunks`).
- ⚠️ Everything DRAWN is plain ASCII: jsPDF's built-in Helvetica silently drops em-dashes
  and middots, so "—" prints as an empty cell. The page-break path repeats the header on
  every page, guarded by a 260-line test.

### Filters: date, supplier, purchase order (2026-08-28)
A bar above the search on the Batch page (warehouse and `/ph/batches` alike), using the
same markup as the PO list's so the two pages filter the same way. All four live in the
URL (`?from=&to=&supplier=&po=`) beside `?q=` and `?p=`, so a narrowed list is something
you can send someone.

- **Dates filter the day the row DISPLAYS** — `date_received` when set, else the creation
  day — and are read in **EST** (`coalesce(date_received, (created_at AT TIME ZONE
  'America/New_York')::date)`). A `created_at` is an instant, and the host's clock is not
  the one this business runs on (`CLAUDE.md`).
- **`po=none` is its own answer**, not the absence of a choice: *"what did we receive that
  no purchase order accounts for?"* is worth asking now that a batch says whether it came
  in against one.
- **Filters reach the SEARCH too.** Narrowing the list and then searching would otherwise
  quietly widen it again.
- **The open-batches card is filtered client-side** with the same criteria — it arrives
  whole from its own endpoint, and leaving it alone would show a card full of batches the
  filter excludes directly above one that honours it. It has no PO code, only whether it
  has an order, which is enough for `none`.
- **Changing a filter returns to page 1.** Narrowing while on page 4 of a 2-page result
  shows an empty list that reads as "nothing matches".
- `GET /api/batches/filter-options` fills the two pickers from what is actually ON a batch
  (suppliers that appear on one; orders with a batch linked) — a dropdown entry that
  returns nothing is a dead end. PH-filtered the same way the list is, or the options
  would leak the existence of in-store stock.
- ⚠️ A blank filter must be **no filter**: the date inputs send `''` when cleared, and
  `''::date` is an error rather than a no-op — the endpoint maps blanks to NULL.

Guarded by `e2e/batch-filters.spec.js`.

### Paging, and what Back does here (2026-08-27)
**Every batch list is paged, 25 a page, server-side** (`PAGE_SIZE` in `api/batches/list.js`,
returned with the rows so the client never guesses). `count(*) OVER ()` rides along on each
row, so one query answers both *this page* and *how many there are* — a separate count query
is a second round trip that can disagree with the page it labels. The shared `Pager`
(`components/common.jsx`) says **"26–50 of 466"**, not "page 2 of 19": the number people
check against is how many batches there ARE.

Three lists, three pagers: **Recent** (server, `?p=`), **Open batches** (client-side — that
endpoint returns them all, `?op=`), and **search results** (server, shares `?p=`).
Receiving's own **Recent** tab is paged too, with local page state rather than a URL param —
it's a panel inside the wizard, not a page you link someone to. That one is not optional
polish: once the endpoint paged, an unpagered list would have silently stopped at 25.

⚠️ **`excludeOpen=1`, and why the client no longer de-duplicates.** The Batch page lists open
batches in their own card, so it asks the query to leave them out. It used to filter them out
on the client instead — which made a page of 25 render **21 rows under a pager that said
"1–25 of 466"**. Two cards, two disjoint sets, two honest counts. Receiving's per-kind list
does *not* pass it: it shows every batch of that kind, open included.

⚠️ **An empty page is not an empty list.** The window count rides on the rows, so paging past
the end returns `total: 0` — there is no row to carry it. Both lists say *"Nothing on page N"*
with a way back to the first page, because "No batches yet" there would be a lie about the
whole list.

**Back button.** The complaint that prompted this: searching, or opening a batch, then
pressing Back walked out to the home page. Both are URL state now — `?q=` and `?b=` — and each
**pushes exactly one history entry**: opening a batch pushes one, and *starting* a search
pushes one (refining it replaces, so twenty keystrokes are still one entry). So Back closes the
batch and returns to the list **with the search still in it**, Back again clears the search,
and Back a third time leaves the page. The in-page **← Batches** button calls `history.back()`
when it was the one that pushed (tracked in a `pushedDetail` ref), so it undoes its own entry
rather than leaving a dead one for the next Back press to land on; a deep link straight to
`?b=` has no entry of ours to pop, so that clears the param instead.

This is URL state, not a `navBack` handler, which is why it works identically on the PH shell —
`PHTeamApp` routes on `pathname` and never sees the query. Guarded by
`e2e/batch-paging-and-back.spec.js`.

### The PH team can now see batches (2026-08-27)
`/ph/batches`, a **Batches** card on the PH home, rendering the same `BatchPage` with
`readOnly` — the same pattern as `/ph/inventory`. PH prices what the warehouse receives, so
*"which batch did this parcel become, and what was in it"* is their question too. Adding a
box, finishing, reopening and renumbering are warehouse work and stay hidden; those
endpoints are warehouse-only server-side, so the buttons would 403 anyway — hiding them is
honesty, not decoration.

**`PH_EXCLUDED_KINDS` is enforced server-side, from the session role, never from a query
parameter.** `list.js` passes `phSafe` into both `listBatches` and `searchBatches`; `full.js`
404s a PH request for an in-store or existing batch (404 rather than 403 — whether such a
batch exists is itself not theirs to see). `open-list.js` needs no guard because
`listOpenBatches` is `kind = 'receiving'` in its WHERE clause; if that ever widens, it needs
the same treatment. Guarded by `e2e/batch-tracking-search.spec.js`, which seeds an in-store
batch whose number *would* match and proves PH can't find it.

## VINs & commit
- On commit (`api/batches/commit.js`): `createBatch` → `reserveVins` (atomic
  `nextval('vin_seq')`) → `insertItems` → `insertIntakeEvents`.
- Each unit gets its own **VIN** (`SBM-YYMMDD-######`), visible before submit so
  staff can label. Consolidation merges identical lines but each unit keeps a VIN.
- Gaps in VIN numbering are harmless and expected; **never reuse a number**.
- First event chain: "Scanned by <user>" → "Received into inventory".
- Rescale intake (`mode='rescale'`) sets `kind='rescale'` + `restock_pending=true`
  (see `rescale.md`).
- **Global indicator price**: after responding, `enrichGlobalIndicators`
  best-effort resolves each unit's Alias `catalog_id` — **by UPC** (Alias UPC
  search) or, for SKU-only scans, **by SKU** (official catalog search) — caching it
  in `products`, then fetches the global indicator (official `api.alias.org`,
  `ALIAS_API_KEY`, region 3) per catalog_id + size and stores `global_indicator`
  (+ seeds `price` = GI×1.2). Never blocks the commit; failure leaves GI null for
  PH to fill. See `integrations.md` / `ph-report.md`.

## Scan time: when each pair was scanned (2026-12-16)
Until now a pair's only time was `items.created_at` — the moment its BOX was saved. A person
who scans 44 pairs over an hour and saves once showed 44 pairs at one minute on Scan History
(the owner pulled Emma's and Savannah's day and could not tell when they were scanning).
- **`items.scanned_at`** (TIMESTAMPTZ, null on older pairs) = the moment the pair was counted
  into the receiving cart, from the scanning device's clock. `created_at` is still the save.
- **Derived from the cart, not written by each scan path** (`src/lib/scanTimes.js`,
  `trackScanTimes` in a `useEffect` on `items`): a pair wearing a **pre-printed 1ID** gets the
  moment that sticker went on; any other pair gets the moment its size row's count went up to
  include it (scan, stepper, tick, typed number — a typed 12 stamps all twelve at once). A
  pair taken back forgets its time. A dozen paths move pairs between rows; hooking each one
  would lose the time on whichever was forgotten.
- Sent as `scannedAt` (epoch ms) on each item of `batches/commit` and `batches/box-commit`.
  **`toScannedAt` (`api/_lib/intake.js`) only keeps one that could be true**: not more than
  2 minutes ahead of the server (clamped to now), not older than 3 days. Otherwise null.
- **Receiving only** (shipment, in-store, PO receive — everything that goes through
  `Receiving.jsx`). Count Existing Stock, Box Labels and rescale re-scans do not send it;
  their pairs read as "box saved".
- Read by Scan History (`inventory.md` "My Scans"), which sorts by
  `coalesce(scanned_at, created_at)`. Test: `e2e/receiving-scan-time.spec.js`.

## Listing photos (V6 Feature 5)
Photos hang off **each shoe in the cart**, not off the scan flow (moved 2026-08-14):
every row on Items + Review carries a **`PhotoCountButton`** (`n/5`, amber at 0,
green at ≥3) that opens the photo **modal**. The count is cached per SKU for the
session and invalidated when the modal closes (`invalidatePhotoCount`). Inside the
modal, a per-**SKU** photo block (`src/components/ListingPhotos.jsx`)
shows the 5 angle slots (side · diagonal · outsole · top · rear; icons in
`ShoeAngleIcons.jsx`) as an at-a-glance review and opens a **full-screen custom
camera** (`src/components/PhotoCamera.jsx`): live preview + a bottom **angle strip**
(tap an angle, hit the shutter) + a **Gallery** picker fallback; already-shot angles
show their thumbnail and can be replaced/removed. Already-photographed SKUs load
their photos in (dedupe — no re-shoot). The button reads "Add listing photos" when
empty, "View / replace photos" when the SKU already has some. Each capture is
compressed client-side (`src/lib/image.js`) and uploaded straight to **Cloudflare
R2** via a presigned PUT (`api/_lib/r2.js`, dependency-free SigV4), then recorded in
`product_photos`. Endpoints: `api/photos/{list,sign,attach,remove}.js`. Config via
`R2_*` env (see `.env.example`); unset → block hidden + endpoints return "not
configured". Bucket needs a CORS policy allowing PUT, and `R2_PUBLIC_BASE_URL` for
reads. Defect photos (Feature 4) are separate (per-VIN), not here.

`PhotoCamera` and the barcode `CameraScanner` both acquire the camera once with an
explicit `play()` + a loading/Retry overlay and stop **every** MediaStreamTrack on
close — `CameraScanner` no longer calls `setDeviceId` mid-effect (that double-start
race caused the black/stalled preview).

## Product lookup (fills name/sku/image/sizes/gender/colorway)
`searchUpc` / `searchSku` — see `integrations.md`.

### Alias-only barcode → check the box (2026-10-24, review 2026-10-25)
A UPC that **only Alias** resolved (`product.upcSource === 'alias'` — StockX, the Nike feed
and our own stock all missed) is a guess: on 2026-10-22 Alias filed the Jordan 15 'Black
Pack' boxes (IZ2585-001) under the Jordan 16 (IZ2586-001), and 7 pairs were received,
listed and priced as the 16. The shared `src/components/AliasCodeCheck.jsx` asks **"✓ Box
says CODE"** / **"Box says a different code"** (typed → `searchSku`, so name/photo/colorway/
sizes change with it; a miss blanks the name so it must be typed). If somebody typed a
different code over the line instead, it asks to **Look up** that code (name still Alias's).
- **Everywhere a box UPC becomes a shoe:** Receiving (rapid scan, Add manually, and the **PO
  checklist** — which before the review showed neither this nor the dual-code pick, a dead
  end), supplier scan-out (`PoScanModal` — a PO line's UPC is matched at receiving without
  a new lookup, so this is the upstream gate), Existing Stock, Box Labels (blocks print),
  Pre-sell Listings (blocks the size chips), buying requests (`BuyCartAdd`, blocks Ask).
- **Asked once per BARCODE** for the session (`codeDecisionsRef`) — never per code, so a
  real 16 in the same cart is never "corrected". A waiting scan only stacks on a line
  waiting on the same barcode, and a checked scan never lands on a waiting line
  (`sameCheck`), so answering a line moves only the boxes it asked about; once answered it
  **joins** the line already holding that shoe (`foldAnswered` — "different code" on a PO
  overage lands on its manifest row). The prompt names the box: "the size 9 box" / "…8241".
- **Not asked when the PO's own list declares the shoe under the same code** (expected row
  or whole-order SKU) — the supplier's manifest is a second record that already agrees.
- **Removing a line forgets** the answers for its barcodes — a wrong tap is undone by
  removing the line and scanning again.
- After commit, own-stock answers that UPC before Alias, so the next session isn't asked.
E2E: `e2e/receiving-alias-code-check.spec.js`.

## Shipment issues + key notes (Step 4, 2026-09-15)
`ISSUE_TYPES` (`src/lib/constants.js`) is the floor's list: damaged package, shoe boxes
damaged, ripped, **tampered** (merchandise appears removed), item missing, missing boxes
(parcels), **shoe box missing** (`box_missing` — required for Box swap pairs, `no-box.md`),
short count (with expected/got), improperly packed, mismatched, stolen, other. **Key notes**
is a textarea under the rows; non-blank it commits as one `shipment_issues` row of
`type='note'` — no schema change, and it shows everywhere the issues do. `issuePayload()`
builds the list once for both commit paths (batch + box). `issueTypeLabel` turns a key
into words; `getBatchWithBoxes` / `GET /api/batches/full` now return `issues`, and the
**Batch page** shows an *Issues & notes* block (header notes + special rules + every
issue, with who recorded it) — until then the issues were visible only under Receiving →
Recent. `e2e/receiving-issues-notes.spec.js`.

## "Did this package come with a manifest?" + the audit flag (2026-09-15)
Step 1 of every SHIPMENT receive (not rescale / in-store / existing, not box mode — the
batch already answered) asks a **required** Yes/No (`header.manifestReceived`, checked in
`goStep2`). `applyPo` pre-answers **Yes** when the PO has lines (the checklist IS the
manifest), still changeable. Stored as `batches.manifest_received BOOLEAN` — **NULL =
never asked** (pre-feature rows, non-shipment kinds), so nothing old is retroactively
flagged. `commit.js` / `create-open.js` pass it through; `manifestFlag(h)` in db.js
normalises the tri-state.

**No = flagged for audit.** "Received blind" means nobody has checked the contents
against anything, so until a named person signs it off:
- it counts in `pendingCounts.batches_to_audit` → Home *Needs attention* card ("No
  manifest — audit", opens `/batches?audit=pending` via `HOME_ATTENTION[].query`, which
  `go(v, query)` writes after the path change) and the Batches card badge;
- the Batches page has a **Manifest** dropdown filter (`?audit=pending` needs audit ·
  `audited` signed off · `all` every no-manifest shipment · `with` received WITH one —
  `manifest_received = true` only, NULL (pre-question batches) is neither; `listBatches` /
  `searchBatches` `audit` option, and `inRange` for the open list) and an amber
  `AuditChip` on the row ("No manifest · audit pending" → "· audited");
- the Batch page shows a *Received without a manifest — audit pending* block. It points
  at what to check against: the batch's own PO if linked; else `api.poLookup(tracking)`
  once — if a PO carries that tracking number, "Open PO-xxx" (`onOpenPo` → reconcile);
  else "confirm with the supplier". **Mark audited** opens a modal (optional note) →
  `POST /api/batches/audit` → `auditBatch` sets `audited_at/by/note` **only if
  manifest_received = false AND audited_at IS NULL** (a second signature is 409, never an
  overwrite; a batch received WITH a manifest is 409 too).
- **"Take it" (2026-12-05).** A pending audit carries a **Take it** button on its Batches
  row and in the audit block: it goes under that person's name ("You’re on this" / "*Name* is
  on this" for everybody else) and `batches/audit` refuses anybody else — admins included —
  with the holder's name until it is released (holder, or an admin). Signing the audit clears
  it. `POST /api/batches/audit-take { batchId, action }`, columns `batches.audit_taken_by /
  _by_key / _at`; list/full/open-list send `audit_taken_mine` + `audit_taken_can_release`
  per viewer, never the key (`send()` drops it from every response). The claim is checked in
  the sign-off statement itself; a release names the claim on screen (`takenAt` = its
  `audit_taken_at`) and never clears one taken since; and a PH account gets 404 from take,
  release AND sign-off on a kind it never sees (the PO link preview carries no claim). Shared rule and the buying-request twin:
  `docs/context/buy-cart.md` → "Take it". `e2e/audit-take.spec.js`.
- **PH does these audits too (2026-10-14).** The same tile is in `PH_ATTENTION`
  (`src/lib/ph.js`, opens `/ph/batches?audit=pending`), and the PH Batches page is
  `readOnly canAudit` — every other warehouse button stays hidden, but **Mark audited**
  shows, and `api/batches/audit.js` allows `warehouse` + `ph_team`. (They had been
  logging in on a warehouse account just to see this tile.)
- **No tracking number + No manifest = NOT flagged (owner, 2026-11-24).** The audit checks the
  contents against the tracking number's order; a parcel carried in by hand has neither, so
  there is nothing to review it against. `manifestFlag(h)` stores **NULL** (not `false`) when
  `h.noTracking` is true, so it is on no audit list, badge or chip — `no_tracking = true` on the
  row says why. Step 1 says "no manifest review is asked for" and the commit confirm drops its
  warn line. Same switch as the photo step (`receiving-evidence.md` "Carried in by hand").
  Batches flagged before this stay flagged until signed off. E2E: `receiving-evidence.spec.js`.
The commit confirm prints the flag before the person commits. Schema: four `ADD COLUMN IF
NOT EXISTS` + a partial index — **run `db:setup` before deploying**. Guarded by
`e2e/receiving-manifest-audit.spec.js`; every spec that walks Step 1 now answers the
question (`.manifest-q` → Yes).


## GS received as men's (2026-10-06)
Some **Grade School** Jordan Retros sell better under the **men's** product, and Alias lets
them be listed there (the Retro 9 shipment that came in under GS codes). The **warehouse
converts them as they are received** — owner's call; a separate "list as" layer on top of
stock was built and rejected as unnecessary.
- **Cart card → "As men's…"** (`src/components/MensConvert.jsx`; Items AND Review steps, not
  rescale). Type the men's code → **Look up** (required — the name/image/colorway come with
  it) → **Receive as …**. The card then shows **→ Men's CODE**; tap it to change or **Keep
  as GS**. Per size: untick a size Alias won't take as men's and it stays GS.
- **Offered next time:** `GET /api/items/mens-for?sku=GS` (`lastMensFor`) returns what this
  GS code was last received as, prefilled ("Last time … was received as men's") — the
  second box of a shipment is one tap. Never applied on its own.
- **Found the first time (2026-10-08):** when it was never received as men's,
  `mens-for` asks the Alias catalogue (`aliasMensCounterpart` in `api/_lib/alias.js`): search
  the GS name with the kid markers (GS/BG/PS/TD/Grade School/Kids…) taken out, and keep a
  **men's** result whose name, stripped the same way, is identical. Example: DJ3003-400
  "Air Jordan 13 Retro GS 'Flint' 2026" → **IW3808-400**. Verified on Flint 13, Chicago
  Lost & Found 1 (→ DZ5485-612) and Phantom 1 (→ 555088-160). Exactly one exact match → it's
  prefilled with name and picture, "Found in the Alias catalogue — check the name and
  picture match", and **Receive** is one tap (no Look up). Otherwise up to 4 men's results
  are listed to tap. Codes that aren't CODE-COLOR (Alias bundles like
  `DZ548561200-1014818-XC`) are dropped. One catalogue call, no extra quota. Slow or down →
  no suggestion, and typing works as before. Why: the men's code is printed nowhere on a GS
  box, so the first box of a new shoe stopped at this dialog.
- **The cart keeps the GS code** — the PO manifest, online-order cost and manifest matching
  all match on what the box says. The swap happens only in the commit payload (`asMens`):
  `sku`/`size` = men's (GS `7Y` → `7`, `gsToMensSize`), name/image/colorway = the men's
  lookup, `gender = 'Men'`, and **`items.original_sku` / `original_size` = the GS code + size**
  (`normalizeItems` → `gsOriginal`; only stored when it really changed). Kept for the
  record — the box on the shelf still says GS.
- **The UPC stays the GS box's** (it's what the box says). So pricing ignores it for a
  converted pair and goes by the men's SKU: `enrichGlobalIndicators` at intake and
  `getItemsForGiRefresh` (Refresh prices) both drop the UPC when `original_sku` is set.
- **PO reconciliation counts by the box:** `getPoReconciliation` and `getPoReceivedBoxes`
  read `coalesce(original_sku, sku)` / `coalesce(original_size, size)`, so a pair the
  manifest listed as GS 7Y is not a "wrong SKU" for having gone in as men's 7.
- **Rescale counting:** scanning the GS box of a converted pair on a men's request counts
  it at the men's size it was received as (`resolveAuditScan`, via `findStockByCode`, which
  now returns `original_sku/size`), instead of "that box is a different shoe".
- **Where it shows:** Inventory item detail **Box says · GS CODE · size 7Y — received as
  men's**; the PH grid row a **GS box ×N** chip (`groupPhRows` counts `original_sku`; the
  tooltip names the box codes — what to look for on the shelf).
- Not done: already-received GS stock is converted with the existing ✎ SKU / size edits,
  which don't fill `original_sku` (their history note keeps the old code). Platform Profit,
  Costs and Shopify sale matching read `items.sku` — i.e. the men's code, which is what's
  listed.
- E2E: `e2e/receiving-gs-as-mens.spec.js` (convert + commit, the suggestion + Keep as GS,
  PO reconciliation stays clean).

## A failed save leaves no batch (2026-11-21)
`batches/commit.js` writes the batch row, then the pairs (`insertItems`, ONE transaction — all
or none). If the pairs fail (usual cause: a 1ID already on another shoe → 409), the row is
taken back out with `dropEmptyBatch` (refuses a batch holding any pair or box) and the same
error goes back. Before this the row stayed: one **Empty** batch on the Batches page per
retry, plus a false duplicate-tracking alert between them (found on a Shoe Palace package,
B-101970 / B-101972). The PO link (`markPoReceiving`) and courier registration now run only
AFTER the pairs are in. An **Empty** badge today means every pair was removed afterwards
(see the Deleted archive) — or an open multi-box batch nobody has scanned into yet.
Guarded by `e2e/failed-save-no-empty-batch.spec.js`.

## Duplicate tracking numbers (2026-10-06)

> **A box that is only WAITING is not "already received" (2026-12-19).** A PO batch opened
> with its labels as box slots holds those tracking numbers before anything is received.
> Typed into a plain receive, the warning said "already received in B-103507" — wrong, and
> with no next step — and box 2 of PO-100162 went in a second way, as plain batch B-103515
> the order could not see (tracking saved as `…975_`, which also slips past this check:
> `trackingKey` strips spaces only — NOT fixed). `findBatchByTracking` now returns
> `waiting_box` (a matching `batch_boxes` row, not `received`, no items on it) + `po_code`;
> `check-tracking` passes `waitingBox` / `poCode`; the header warning (`data-dup-waiting`)
> says "box N of PO-…, open in B-…, not been received yet — receive it there" with a
> **Receive against PO-…** button (`openDupPo`, works after "No, plain receive"), and the
> multi-box slot warning says the same in words. Still a warning, never a block.
> `e2e/dup-tracking-waiting-box.spec.js`.
Alexander saw **Foot Locker send two single-pair packages under ONE tracking number**
instead of one box of two. The task: handle duplicates and **log every instance per
supplier**. What existed only half did: a warning on a *single-box* receive (exact text
match) and `batches.duplicate_of`. A multi-box receive — exactly that case — was never
checked, `1z 999…` didn't match `1Z999…`, and nothing listed or counted the incidents.
- **The server logs it, at commit** (`logTrackingDuplicate`, db.js): `batches/commit`
  (the header number of a single-box receive) and `batches/box-commit` (each box, PO
  labels included). One row in **`tracking_duplicates`** when the number was already
  received — the earliest OTHER receive is "prior": another batch, or **another box of the
  same batch** (`same_batch`; that box counts only once it was received). The receive's
  own batch header and own box never match. Unique per (number, batch, box), so a
  reopened / re-submitted box doesn't log twice. Never blocks — the warehouse can't send a
  package back from the bench. Response carries `duplicateTracking`.
- **Matching = spaces stripped, upper case** (`trackingKey`), also in
  `findBatchByTracking` (the live check). Expression indexes on both tracking columns.
- **History backfilled** by `db:setup`, idempotently (`detected_by = 'history'`): every
  receive of a number after its first, as the data stands. A batch header that repeats
  one of its own boxes is one package, not two.
- **Receive New warns per box** in a multi-box receive (`slotWarning`): "Same tracking
  number as box N" (compared on screen) or "Already received in B-… (supplier)" (asked of
  `check-tracking?exceptBatch=` — the receive's own open batch excluded). Box mode passes
  its batch the same way, so continuing a box no longer warns about itself.
- **Duplicate Tracking page** (`/dup-tracking`, `src/screens/TrackingDuplicates.jsx`; home
  → On the Way, **Open** badge = `pendingCounts.dup_tracking_open`; **PH team:
  `/ph/duplicate-tracking`**, card under On the Way next to Undelivered Tracking):
  per-supplier totals (tap to filter), Open / Handled / All, search, links to both batches.
  The warehouse and PH team read; an **admin closes** an entry with a **required note** (told the
  supplier / left it — the Foot Locker call) and can reopen it.
  `GET|POST /api/tracking-duplicates`.
- **Telegram:** `receiving.dup_tracking` (alerts.md) — admins on by default, warehouse
  can opt in; links to the row (`?d=`).
- ⚠ `pendingCounts` reads the new table: **run `db:setup` before this deploys** or every
  home page's counts fail.
- E2E: `e2e/duplicate-tracking.spec.js`.


## Batch search: SKU, PO and online order too (2026-11-21)
The Batches search box (`searchBatches`, `api/_lib/db.js`) still matches the batch code and
any tracking number (batch or box, substring, A-Z0-9 only). It now also matches, for a term
of **3+ characters**: a **SKU** in the batch (`items.sku`, so `hm6803 019` works), the
**PO** it was received against (`po_code`), and the **online order** it came from — `OO-12`
/ `OO-0012` (the id) or the store's order number — joined through the order's tracking
numbers (`online_orders.tracking_number` + `online_order_shipments`), since tracking is the
only link between an online order and a batch. Each hit says why: `matched_skus`
(`SKU × pairs`, up to 6), `po_code`, `matched_oo` → the blue line under the row. The date /
supplier / PO / audit filters and the PH-excluded kinds apply exactly as before.
E2E: `e2e/inventory-alltime-batch-search.spec.js`.

## A box for a batch that is already finished (2026-12-17)
Jadielys scanned box 1 of PO-100160 (3 pairs) and was stopped at **Submit box**: "This batch is
already finished — reopen it to add a box." (`add-box` 409). The batch (B-103124) had been
finished on Dec 12 with box 1 still pending. Nothing on that screen reopens a batch, so the box
went in as a separate batch with no order — the order read 3 pairs short.
- **Said on step 1, before anything is scanned** (`finishedBatch` in `Receiving.jsx`): both ways
  into a batch read its status — picking a purchase order whose batch exists
  (`received_batch_id`) and box mode from the Batch page. A card says "<code> is already
  finished…" with **Reopen <code>** (`POST /api/batches/set-status { status: 'open' }`, the Batch
  page's own Reopen; any warehouse account). The batch finishes itself again on its last box.
- **Nothing is scanned into it until then**: `openBoxSlot` (a box still to receive) and
  `goStep2` (box mode) refuse with "Tap “Reopen <code>” above…".
- **Safety net at Submit**: `add-box` / `sync-boxes` answer `code: 'batch_finished'`; the confirm
  window then offers **Reopen the batch and submit this box** — the scanned box is not lost.
- **Finish batch with a box still to receive asks first** (`finishPendingQuestion`,
  `src/lib/batchFinish.js`; the Batch page's button and Receive's own): "Box 1 is not received
  yet. Finish B-… anyway?" Finishing stays allowed — a box can really be missing.
- **Putting a box right that was already received as its own batch** (both tried on the local
  copy 2026-12-17, with PO-100160):
  - **Link it** (preferred; PH / warehouse / admin, reversible with Unlink): the order →
    *Link a received shipment* → the stray batch, mapped to the label it was. The order counts its
    pairs (23 of 23), the batch stays its own and takes the label's tracking number
    (`po_link_source = 'linked'`). The first batch's pending box still reads "pending · 0".
  - **Merge it** (superadmin, cannot be undone): source = the stray batch, target = the order's
    batch. A source with no order is accepted. With no tracking number on the source the pairs
    arrive unboxed; carrying the box's number they land IN that box, which still reads pending
    until someone opens **Edit box** and submits it.
- **After Codex's QA (2026-12-17):** `box-commit` refuses a finished batch too — in the handler
  and inside `commitBoxItems`' claim (`AND EXISTS … b.status = 'open'`; not a lock — a Finish landing
  between the claim and the inserts, milliseconds, still gets the pairs), so a batch
  finished by another phone between add-box and the commit saves nothing and the screen makes
  the same reopen offer. While the reopen-and-submit runs, **Yes** and **No** are disabled.
  The batch an order brought with it (`poBatchRef`) is dropped, with its finished mark, when
  another order is picked or the order is unlinked — it used to stay the active batch, so the
  next order's box would have gone into the first order's batch. The Batch page itself offers
  no *Add items* / *+ Add box* on a finished batch, only Reopen.
E2E: `e2e/receiving-finished-batch.spec.js`.

## Page-guide QA (2026-12-25) — screen-side fixes, and the "?" guide
Found by the scenario review + Codex QA that precede a page's "?" guide (`page-guide.md`). The
server-side two (empty PO box, atomic box submit) are described above/below by their own section.
- **Three 1ID refusals now leave a `scan_failures` row**: the shoe just scanned already has its
  1ID (`sticker_pair_full`), nothing to put it on (`sticker_no_pair`), already on a pair in this
  cart (`duplicate`). They showed a message but left no record.
- **Leaving a box asks first.** "← Boxes", step chip 1 and the device Back key called
  `backToBoxList()`, which clears the box's cart — every scanned pair gone without a word. Now
  `backToBoxList({ ask: true })` confirms when pairs are in the cart.
- **A size the PO label declared is never removed from the cart.** Review's "−" at 0, "Remove
  size" (`dropSizeRow`) and "Delete shoe" (`removeItem`) keep declared sizes at qty 0 — short, not
  gone — so the Review summary and the claim-photo rule still see the shortage. Sizes nobody
  expected are removed as before.
- `applyPo` resets `noTracking` (the tick is hidden on a PO receive, so one made before the order
  was picked could not be undone and waived the label photo).
- `startRescaleFinish` refuses while an unknown 1ID is still waiting for its box (`wornVin`).
- The Recent list prints an EST day (`estDate`), not a UTC slice of `created_at`.
- **Open risk, NOT fixed:** a single-box commit whose answer is lost on the network can be saved
  twice on retry — `api/batches/commit.js` has no idempotency key (needs a schema change).
- The guide: `src/lib/help/receiving.js`; `<PageGuide>` near the end of the `Receiving` render.
  **A new banner, step, card or refusal that stays on screen needs a key or a tour step there.**

## Save once (2026-12-25)
A single-batch save (`POST /api/batches/commit`: Receiving without boxes, In-Store, Rescale's
new pairs, Count Existing Stock, Box Labels) used to make a **second batch** when the answer
to the first save never reached the screen and the person pressed Submit again.

- The screen sends `commitKey`, a one-time code (`src/lib/commitKey.js`, `commitKeyHolder`).
  The code stays the same while the payload is word for word the same (a retry) and is replaced
  as soon as anything in the list changes, or after a save that went through.
- `batches.commit_key` (unique where not null) stores it. `createBatch` writes it;
  `getBatchByCommitKey` reads the batch back with its 1IDs in saved order.
- A repeat answers `200 { repeat: true, batchCode, count, vins }` and writes nothing: no pairs,
  no events, no PO link, no alerts. `reconcile`, `shelved` and `inboundIssues` are empty on a
  repeat (they were worked out by the first save).
- Refusals, all `409` and all in words: `save_in_progress` (the first save has no pairs yet),
  `save_key_taken` (another account's code), `already_saved` (same code, different number of pairs).
- A save with no code, or a malformed one, behaves as before. A failed first save drops its
  empty batch (`dropEmptyBatch`), so its code is free and the retry saves normally.
- Multi-box saves (`box-commit`) do not use this; a box is found-or-created by its number.
- Schema: `db:setup` adds the column and index. Test: `e2e/commit-save-once.spec.js`.

## Batches page — page-guide QA (2026-12-25 EST)
- **A batch in the address that is loading, or cannot be read, has its own screen** ("Loading
  the batch…" / "This batch could not be loaded" with Try again and ← Batches). The page used
  to draw the LIST under a batch address.
- **Opening another batch clears the one on screen at once**, and only the answer for the batch
  in the address is shown (`wantId`). Before, batch A stayed under batch B's address until B
  loaded, with A's buttons live.
- **A search that fails says so** (`searchError`); it used to say "No batch matches that".
  A search past its last page offers "Back to the first page".
- **A list that cannot be read** says so with "Try again" (`listError`).
- **Empty lists under filters** say "No … batch matches the filters above"; "Received from"
  later than "to" is said in words.
- **The red message of a batch is at the TOP** (it was under the boxes); the audit sign-off
  keeps its failure inside its dialog.
- **Dates are the EST day**: `shortDate()` keeps a DATE column as it is and turns a timestamp
  into its EST day (it used to cut the UTC day). The open list is filtered by the same day.
- **Renumber:** a box no longer takes the place of a waiting box that carries a DIFFERENT
  tracking number or order label (that number was thrown away). It is refused in words.
- **PH guard by id:** `batches/delete` and `po/link-batch` answer 404 to a PH account for an
  in-store, existing-stock or empty-box batch (`getBatchKind`).
- **Not changed, on purpose:** PH still sees pre-sell batches and their pairs here (the
  Pre-sell chip is on every list for exactly that reason); `batches/delete` still admits the
  PH role, although the page offers PH no delete button — the owner's call.

## Duplicate Tracking page: Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`src/lib/help/dupTracking.js`, `page-guide.md`) fixed:
- **A first read that failed showed "Loading…" for ever.** Now "The list was not loaded.
  ↻ Try again" (`dup-load-failed`).
- **"Reopen" wiped the decision (note, who, when) on one click.** It asks first, quoting the note.
- **The supplier button "—" (entries with no supplier) always listed nothing**: the filter
  compared `supplier_name = '—'`. `listTrackingDuplicates` now compares
  `coalesce(supplier_name, '—')`, the same expression the totals use.
- **An alert's link (`?d=`) to an entry that is not on the tab said nothing.** A red line now
  says entry #N is not in the list as filtered (`dup-focus-gone`).
- **A full list of 500 entries said nothing.** A red line says the list shows up to 500 entries
  and older ones may be missing (`dup-capped`; it does not claim more exist).
- **"Nothing here."** is now the exact reason: the search, the supplier, "Nothing handled
  yet." or "No duplicate has been logged."
