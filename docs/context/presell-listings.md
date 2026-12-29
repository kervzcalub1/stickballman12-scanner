# Pre-sell Listings — list straight to Alias + StockX, with its own stock

Built 2026-10-07. Screen `src/screens/PresellListings.jsx` at **`/presell-listings`** (staff
home → In-Store Mode) and **`/ph/presell-listings`** (PH home). Warehouse, PH, admin — and a
**supplier an admin switched on**, on their own rows only (→ "Supplier side").
E2E: `e2e/presell-listings.spec.js` (never reaches a marketplace).

**Not the Pre-sell screen** (`pre-sell.md`, `items.pre_sell`, `api.presellList`…), which
holds back units of a shipment we own. Here a pair is **never an inventory unit** and
**never goes through Shopify** — the point is listing without Nikki entering it.
(Client methods are `api.presellListings*` — `api.presellList` was already taken.)

## Supplier side (owner, 2026-12-22)
"Add pre-sell listing to the supplier side, set by an admin." The same screen on the supplier
portal (`/presell-listings`, card on `SupplierHome`), for an account holding the privilege
**`presell_listings`** ("Pre-sell Listings").
- **Who grants it: a real admin only** (`ADMIN_GRANTED_PRIVILEGES`, `accessRefusal`) — it lists on
  the company's Alias + StockX accounts. A "Manage user access" holder sees it greyed. It is one
  of the three privileges a supplier can hold (`BUYER_PRIVILEGE_KEYS`, `setUserPrivileges`,
  the db:setup strip). Read from the DB on every call (`requirePresellAccess`,
  `api/_lib/presell-access.js`) — unticking stops the next call; the card itself needs a sign-in.
- **One owner per row.** `presell_stock` is one row per SKU + size for the whole company, so a
  row is either the team's (no owner) or ONE supplier's: **`presell_stock_owners (stock_id PK,
  user_id)`**, written when a supplier lists a size nobody has yet. Never inferred from the
  supplier text or a PO link. (A shared row could not be split: each party would see the
  other's pairs, listings and sales — Codex's design review.)
- **A supplier can't add pairs to a row that isn't theirs**: `create` checks EVERY line first and
  refuses the whole call (409 `not_yours`, names the sizes, never whose they are) — nothing is
  added. Same for an Alias size change onto such a row. Rows the team listed for a supplier
  before this (even against that supplier's PO) stay the team's — no hand-over tool yet.
- **The team on a supplier's row**: everything still works (oversight). The Stock tab shows
  **👤 <name>'s (supplier)** (`owner_name`); adding pairs to it returns a warning that the
  supplier sees them.
- **What a supplier gets**: List new (PO picker = their own POs, `presellPoOptions(ownerId)`;
  the supplier name is their ACCOUNT's, never typed; their own cost presets), Stock, Listings,
  Sales, History (`presell_entries.created_by_user_id` = them; no rebuilt part) — every read
  filtered in SQL by `ownerId`, the tab counts and the PDF / CSV reports included. Market prices
  (`prices.js`). Actions on their rows: List N, Pairs…, ✎ Cost & shipment (their own POs only,
  single and split), go live / off, price, size, delete, re-read. Rows are sent without `raw`,
  label / shipping papers and the price-engine state (`forSupplier`, list.js).
- **Refused (403) and not drawn**: ⚔ Compete, 📦 Fulfill + labels, the Telegram settings, the
  box grid + `boxContents` / `boxUnknown`, `makePo`. Another party's listing answers 404.
- **Still posted**: the "listed" announce goes to the pre-sell group for their own rows, "by
  <name> (supplier)" — the team has to know what went up on our accounts.
- **Review round (our QA + security test + Codex, 2026-12-22)** — what it changed:
  - The row is made theirs BEFORE a pair is added, in one statement (`ensurePresellStockOwned`:
    empty row + owner together, `ON CONFLICT DO NOTHING`), in `create` and before an Alias size
    move — a row that already exists is never touched or taken (it was upsert-then-claim).
  - The gate reads **approved + role supplier + privilege** in one query
    (`supplierPresellAllowed`): a rejected or re-roled account stops at once.
  - **A role change drops the privilege** (`setUserRole`), and a staff account can't hold it
    (`setUserPrivileges`) — a "Manage user access" holder could carry it onto a supplier.
  - A supplier's `callId` is keyed `s<uid>:…` — never answered with another account's stored result.
  - **Received counts hidden**: the Stock read drops `po_received` / `po_batches` / `at_risk` /
    arrived + released counts and a box's `received` (the `hideReceivedUnits` rule), staff names
    and the Telegram columns; orders / boxes only for their OWN POs.
  - **Caps**: 200 pairs per size from a supplier's page (`SUPPLIER_MAX_PAIRS`, create + Pairs…);
    announce only for a run of the last 30 min; a non-integer `poId` is a 400.
  - **take over** (Stock tab chip, PH / admin; `action:'takeOver', stockIds`): removes the owner —
    the row is the team's and the supplier no longer sees it. No hand-over the other way yet.
- **Known limits, left for the owner**: a PO is not required and nothing is approved by the team
  before a supplier's pairs go LIVE; a supplier can claim any free SKU + size (the team then sees
  the chip, and can take over); the 409 names which sizes are already in pre-sell stock; deleting
  the owner's account makes their rows the team's (FK cascade); History = the entries THEY made
  (pairs the team adds to their row are not in it).
- Tests: `e2e/presell-supplier.spec.js` (seeded rows, no marketplace).

## The model — its own stock
- `presell_stock` — one row per **SKU + size**: `qty` (pairs we have, incl. sold), `sold`.
- `presell_listings` — one row per marketplace listing: `platform` alias|stockx,
  `external_id` (the platform's listing id — the handle for EVERY later call and for
  matching a sale), our `status` pending|live|off|sold|deleted|failed, the platform's own
  `platform_status`, `pending_op`/`pending_action` while StockX works.
- `presell_sales` — one row per sale, **unique (platform, order_id)**: the watcher sees
  the same order every poll and it lands once.
- **Never oversell** (`reconcileStock`): a platform may hold at most `qty − sold` open
  listings for a size. After every sale (or a pair-count cut) the newest extras come down
  on BOTH platforms. Activating is refused once a size is sold out.
- New pairs: the cart ADDS `qty` to the stock row, then each ticked platform is listed up
  to what's left (`topUp`, `api/_lib/presell-create.js`). A failed listing stays as pairs
  in Stock → retry with **List N** there (re-sending the cart would add the qty twice).

## Screen
- **List new**: scan a box UPC / type a SKU → tap sizes (a box scan adds its size). Per
  line: pairs, ☑ Alias + price, ☑ StockX (Direct) + price, each with that platform's
  market — tap a number to use it. "Go live now" (default on). Confirm → create.
- **Stock**: per SKU+size pairs / sold / left, live+other per platform, **List N**
  (top up a platform), **Pairs…** (set the count; can't go below sold; cuts take down extras).
- **Listings**: Both/Alias/StockX × Open/Live/Not live/Pending/Sold/Deleted, search by
  SKU/name/listing id. **One row per PAIR** (owner's sheet layout, 2026-10-08): a stock
  row's StockX and Alias listings are matched oldest-first (pair 1 = first listing on
  each), so a size with 2 pairs is 2 rows. Platform column = two pills, "StockX (ON)" /
  "Alias (OFF)" (green/red; PENDING blue, SOLD violet, "(—)" = not listed on it), each
  a menu: Go live / Switch off, **Edit** (price; size on Alias only — the pair moves to
  that size's stock row), re-read, copy id, Delete. **More…** = the row: switch both
  on/off, re-read both, delete both. Grouping is client-side (`ListingsTab` `pairs`).
- **Sales**: every sale, price, payout, order #, whether the Telegram post went out.
- **🕘 History** (owner, 2026-11-13: "when did I enter a pre-sale, what shoes and sizes?"): every
  time pairs were ENTERED, newest first — one card per entry: date + time (EST, with the year), who,
  N pairs · N shoes, 🚚 In transit / ＋ Pairs added / Listed not live, supplier · PO · note ·
  expected, then per shoe the sizes as `9 × 3` chips and the Alias / StockX price (range), plus
  what listed / what didn't (→ "What failed, and Retry" below). Filters: dates (EST day entered), SKU (part, any case), **Entered by**; 📄
  PDF / CSV (one row per size, `historyReportCsv/Pdf`). → see "History" below.
- **📦 Fulfill**: the sold orders still to ship — label, tracking, ship-by, where the pair is, pick list → `presell-fulfillment.md`.

## History — when pairs were entered (owner, 2026-11-13)
- **`presell_entries`** = one row per create call (`kind 'new'`) or Stock → **Pairs…** RAISE
  (`kind 'pairs'`, line carries `from`/`to`; a cut is not an entry): who, when, activate, in
  transit + note + expected, supplier, PO, `lines` JSONB `[{ stock_id, sku, name, image, size,
  qty, shelf, alias:{ price_cents, created, failed }, stockx }]`. A SNAPSHOT — later price edits,
  sales and deletions never rewrite it. Written AFTER the work, for whatever reached Stock even
  when the run stops part-way (the row is pushed to `out` before its listing calls); best effort,
  never fails the listing.
- **One paste = one entry**: List new sends a `runId` with every batch of a run; the read groups
  rows by `run_id` (`runsFromEntries`, sizes summed, price min–max).
- **Before the table existed** (everything listed up to the deploy): rebuilt at READ time from
  `presell_listings` created before the first `presell_entries` row (`runsFromListings`): one
  person's listings with no gap over 15 min = one entry, a size's pairs = the most listings it got
  on either platform. Tagged **rebuilt**; supplier / PO are as the row reads NOW, and an old
  re-list (List N / ↺ Restore) shows as its own entry. Nothing is backfilled.
  **The first entry's own listings are left out of the rebuild** (2026-11-26): that row is written
  when its run ends, so its listings are seconds older than the cutoff and were rebuilt as a second
  entry — IQ5365-400 read 98 pairs for 90. Matched by the entry's `stock_id`s, 30 min back.
- Read: `GET list?tab=history&from=&to=&sku=` → `rows` = runs (`listPresellHistory` +
  `presellHistory`, `src/lib/presellHistory.js`, pure). 500 newest entries (5,000 with a filter).
  `presell_entries` is in `LIVE_TABLES`. Tests: `e2e/presell-history.spec.js`.

## One create call runs once (2026-12-13)
12-12 on prod, Aurelia's run: the batch "CT8012-900 size 7 × 9" reached the server **twice**, 13 s
apart and overlapping (repeated on the way — the app sends each batch once and waits). Both ran:
9 pairs that don't exist went into Stock and live on both platforms; the result box counted only
the answer it got (140 for 158).
- List new sends **`callId` = `runId-<batch number>`** with every batch. `create.js` claims it in
  **`presell_create_calls`** (PK `call_id`; `claimPresellCreateCall`) after validation and BEFORE
  any pair is added. Seen before → the first call's stored answer + `duplicate: true`, or **409
  `duplicate_call`** while the first is still listing. The screen counts a 409 `duplicate_call`
  as sent (never back in the cart).
- Released (`releasePresellCreateCall`) only when the call is refused before doing anything
  (not configured, the order lookup failed); a call that failed part-way STAYS claimed.
- No `callId` (an old tab) → no guard, as before. Claim can't be made (table missing) → the
  listing goes ahead and the log says "call guard off". Rows older than 7 days are swept.
- Tests: `e2e/presell-listings.spec.js` (repeat adds nothing), `presell-history.spec.js` (id sent).

## Kid shoes: Grade School (3.5Y–7Y) and Pre-School (10.5C–3Y) (owner, 2026-12-13)
A kid shoe has its own style code, so it is its own stock row. The trap is the SIZE NAME: Alias
(and the box, and our lists) say `4` / `11`; StockX says `4Y` / `11C`. 378038-900 size 4 listed
on Alias and failed with "StockX has no exact match for 378038-900 size 4", and Retry with it.
- **StockX** — `pickVariantBySize` (`api/_lib/stockx.js`, pure; used by `stockxVariantFor`, so
  List new, **Retry**, Stock → List, ＋ Fill missing, the market prices and ⚔ competition all get
  it): exact text first, then the same number, then a plain number takes the `Y` / `C` size with
  that number **when exactly one fits** (two = refused, never guessed). Checked live, read-only:
  378038-900 `4` → `4Y`, FD1412-612 `11` → `11C`, `2` → `2Y`.
- **Alias** — the other way round: `4Y` typed → the letter is dropped (`resolveRef`; the market
  price read in `prices.js` does the same since 2026-12-13).
- **Arrival of a GS pair received "As men's…"** (`receiving.md`): the pair is stored under the
  men's code, the box's code in `original_sku/size`. `onItemsReceived` offers each pair under
  both codes (the box's first) and counts it once; `presellPhListed` / the Stock list's
  `ph_*_n` and `afterPhSave` match either code. Before, a GS pre-sell that landed and was
  received as men's was never seen to arrive.
- Tests: `e2e/presell-history.spec.js` (size lookup), `e2e/presell-in-transit.spec.js` (arrival).

## What failed, and Retry (owner, 2026-12-13)
"It is hard to know what went thru and what failed" — a failure is now named, never just counted.
- **List new → result box** (`ListResultDialog`, shown when anything failed; the plain success
  Modal otherwise): `N listed · M didn't list`, what went through per platform, then ONE ROW per
  size + platform that didn't list — reason, **↻ Retry** on the row, **↻ Retry failed (n)** for
  all. Closing it drops the fixed lines from the cart; a line still failing keeps its latest reason.
- **History card**: size chip red `10.5 × 2 · ✕ StockX` (green `✓ fixed` once nothing is missing);
  platform line `StockX $190 · 4 of 5 listed` / `Alias $180 · ✓ 5 listed`; a red block per
  platform: which sizes, **Why** (`lines[].alias/stockx.errors`, stored by `create.js` from
  2026-12-13 — older entries have no reason), **Still missing on X now: …** + **↻ Retry**, or
  `✓ Nothing is missing now`. The entry stays a snapshot: "now" is read fresh on every load
  (`presellShortNow`, `api/_lib/presell-create.js` → `z[platform].now = { short, open }` or
  `{ gone }`), only for sizes that had a failure, newest 150.
- **Pair by pair** (owner, 2026-12-13: "pair #4 listed to Alias but failed on StockX, but it was
  already sold on Alias — no need to retry"): under the reason, one line per pair the failure
  left without a listing — `Size 4 · Pair #3 — SOLD on Alias at $180 · 03/02/26 — no retry
  needed` / `Pair #4 — listed on Alias at $180 · not on StockX` / `taken down on Alias too`.
  Pairs are numbered as on the Listings tab (a size's Alias and StockX listings matched
  oldest-first) but over EVERY listing ever made (sold + deleted too, `failed` rows left out),
  so a pair keeps its number after it sells: `presellListingsOfStocks` → `pairTable` →
  `z.pairs`, `missingPairs` (pure). A sold pair is already out of the Retry count (pairs left).
- **Retry is the Stock tab's List call** (`action 'list'` → `topUp`): it lists what the size is
  STILL missing on that platform (pairs left − open listings) — never adds pairs, never lists one
  twice, and may be more than that entry's failures if the size is short for another reason.
  Price = the run's price for that size, live/off = the run's choice.
- **A timeout is "don't know"** (the platform may have made the listing): those rows are left
  out of "Retry failed", and both places say to check the marketplace first.
- Pure: `shoeFailures`, `sizeState` (`src/lib/presellHistory.js`). History CSV: + "Alias didn't
  list" / "StockX didn't list". Tests: `e2e/presell-history.spec.js` (marketplace calls mocked).

## In transit — list it before it lands (Alex, 2026-10-10; BY THE PAIR since 2026-10-11)
For a hyped shoe still on the truck: list it now; as the real pairs arrive and PH lists them,
the pre-sell listings come down one for one.
- **List new → ☑ 🚚 In transit** (+ note, expected date, supplier/PO/tracking) → `presell_stock.in_transit`.
- ⚠️ **2026-10-11 incident:** the first build took ANY receive of the SKU + size as "arrived" and
  DELETED every unsold listing. Brent received the first 37 of 213 IQ5495-005 pairs (B-101354,
  supplier Joey) and 162 pairs' listings (×2 platforms) came down. Repaired with
  `scripts/presell-repair-arrival.mjs --sku … --batch … [--apply]` + Stock → **↺ Restore**.
- **Arrival = a COUNT** (`presell-arrival.js` `onItemsReceived` → `countArrival`, from
  `insertItems`, fire-and-forget; any batch except Existing Stock): `arrivalSplit` — the pairs
  received first cover pairs SOLD in transit (**set aside** for those buyers), the rest are
  **released** to PH. `presell_stock.arrived_qty` / `released_qty`; `arrived_at` only once EVERY
  pair has arrived; `presell_arrivals` = one row per counted receive. Guarded on the arrived count
  (racing commits retry). **Nothing is deleted on arrival.** Post: 📦 N PAIRS ARRIVED — arrived so
  far A of Q, set aside / inbound and list, still owed to buyers.
- **PH takes over** (owner, 2026-10-11 — "delist them when Nikki / PH is done listing them"): a
  pre-sell listing comes down on a platform when PH lists a released pair there — the PH grid's
  **AL / SX** flag (`items.synced_alias/stockx`) on an item of that SKU + size in a counted batch,
  or that pair sold. `listableOn(s, p) = qty − sold − min(released, ph_<p>_n)`; `reconcileStock`
  and `topUp` both use it (`presellListable`). Triggered after every PH save (`api/ph/update.js`
  `afterPhSave` → `onPhSaved`) and every 15 min (`checkReleased`); post 🔄 PH LISTED ARRIVED PAIRS.
- **A finished pre-sell closes by itself (2026-12-10).** Pre-sold pairs go straight out to buyers,
  so the arrived count often never reaches `qty` — 27 rows on prod stayed "still on the way" for
  weeks, and a later, unrelated buy of the same shoe + size was posted as "set N pairs aside for
  buyers" (Bakin 10.5, a Foot Locker buy a month after all 11 orders shipped). `closeFinishedPresell`
  (db.js) sets `arrived_at` on a row that **sold**, has **nothing listed** (pending / live / off) and
  whose **every sold pair has an order row that is shipped or cancelled**. Runs before every arrival
  count (`onItemsReceived` → `closeFinished`) and every 15 min (presell-worker); silent, no post.
  `arrived_qty` keeps the true count, so `arrived_qty < qty` on a closed row = `closedEarly`
  (chip **✓ Done — orders shipped**, not "All arrived"). **Listing it again re-opens it** — any new open listing
  on a closed-early row clears `arrived_at` (`insertPresellListing`), tick or no tick: those pairs are on the truck.
- **"Shipped" is an exact allowlist (QA + Codex follow-up, 2026-12-10).** `shipStateOf`
  (src/lib/presellFulfill.js) used to read any status it did not know as shipped. Shipped now
  means "this buyer needs no pair" (`pairsOwed`) and "this pre-sell can close", so a status
  nobody has seen stays **To ship** (raw name beside it, re-read every pass) until it moves to
  a known one. Alias: IN_TRANSIT / UNDER_REVIEW / COMPLETED; StockX: its documented post-ship
  statuses; any cancel word = cancelled. **A new real post-ship status must be added to
  `SHIPPED`**, or its orders sit on To ship. `closeFinished` also (1) sends back to To ship any
  order STORED as shipped on a status outside the list (`reopenPresellSalesByStatus`, logged;
  one stored as shipped with NO status goes back to never-read, `reopenPresellSalesNoStatus`),
  and (2) closes only rows whose every order passes `statusKnownDone` on the raw status — an
  order with no status at all is no evidence and holds the row open (logged once).
- **Inbound's pre-sell note says pairs still OWED**, not pairs sold: `presellByPo` returns
  `released_qty` / `shipped_n` / `cancelled_n`, the note sums `owedAcross` (`pairsOwed` per open
  row). "No buyer is waiting for a pair" when every order shipped or was cancelled.
- The "listed" post on a closed row needs no code: `insertPresellListing` re-opens the row
  before the post is built (test in `e2e/presell-in-transit.spec.js`).
- **Owed to buyers** (`pairsOwed`) = orders still waiting (sold − shipped − cancelled) − set-aside
  pairs still here ((arrived − released) − shipped). It was sold − set aside: a shipped order whose
  pair was never counted in, and every cancelled order, stayed owed for ever. `shipped_n` /
  `cancelled_n` ride on the stock row (`presellTransitMatches`, `claimPresellArrival`,
  `getPresellStock`, `listPresellStock`); absent = 0 = the old sum.
- **Not an arrival:** an Existing Stock batch and a **recount / rescale** batch (`kind='rescale'`) —
  stock we already hold. The Nov 20 recount had been counted as 18 pairs arriving.
- Sale posts: owed-to-buyers once some pairs arrived ("set aside from the next arrivals").
- **Delete reasons** (`presell_listings.delete_reason`, backfilled): user · sold_other · qty_cut ·
  arrived (old rule) · ph_listed · platform — shown under the pill on the Listings tab.
- **↺ Restore** (Stock tab, per shoe): every short size × platform in one go, prices pre-filled with
  the last price (⚠️ Alias's can be stale — "Use current lowest ask"), sequential, Stop.
- Only where `PRESELL_WATCH=on`. Tests: `e2e/presell-in-transit.spec.js`.

## The PO guard — never pre-sell more than the order has (2026-10-23, store-orders-plan §4.9)
Joey's manifests were wrong, so pairs that never existed were pre-sold. `presell_stock` is one
row per SKU + size across every purchase, so `presell_stock_po (stock_id, po_id, qty)` records
how many of a row's pairs were listed against EACH order.
- **Since 2026-12-12 List new no longer refuses** (owner: a pasted message has to go through):
  `fitPresellLinesToOrders` (presell-create.js) books only the pairs that FIT against the order
  (`poQty`), lists the rest ON NO ORDER and returns a warning naming them; the Stock tab shows
  "⚠ N on no order". The Stock tab's **Pairs…** raise still refuses. The text below describes
  the count; read "refuse" as that for `create`.
- **The cap:** `create` (with a `poId`) and the Stock tab's `qty` raise refuse (409
  `over_po`) when pairs listed against the order for that SKU + size would pass what the order
  lists: "PO-1234 lists 5 of DZ5485-612 size 10 — 3 already pre-listed, you're adding 4."
  "What the order lists" = its order-level lines (receipt / store list / whole-order
  manifest), else its non-replacement labels' lines; matched like the reconciliation
  (`rcCodes` / `rcSizeNum`, so `9W` = `9`; a GS `7Y` and men's `7` collide — shared limit).
  An order with no list yet is allowed with a warning. Lowering is always allowed. The
  refusal happens BEFORE any marketplace call. `qty` changes are booked against the row's
  CURRENT PO. Pairs listed with NO order picked onto a row that is already linked to one
  count against that order (`presellStockBySkuSize`) — they used to slip past its cap.
  Re-pointing a row (`details`) MOVES its count to the new order (`movePresellStockPo`;
  allowed even over the new cap, shown as over) and resets its at-risk marker (review
  2026-10-25 — it used to move nothing, so a row listed with no PO and linked later counted
  against nothing).
- **Sales remember their PO:** `presell_sales.po_id` = the row's PO at the sale (an older
  sale with none counts for the PO its row points at).
- **At risk** (`presellPoStatus`): once the order has LANDED (`getPoLanded`, or it is
  reconciled/closed), `sold against it − received on ITS batches` — cancelled sales
  (`ship_state='cancelled'`) don't count, and never more than the sales still waiting to ship
  (a shipped sale found its pair) — (not "arrived on any
  shipment", shown beside it). Stock tab: "PO lists N · pre-listed M" (amber when over) and
  "sold X, arrived on PO Y → Z orders at risk" (red); Inbound's pre-listed rows say the same.
  `checkAtRisk` (watcher, every 15 min, `PRESELL_WATCH=on` only) posts to the pre-sell group
  when a row's number changes, and again when it clears (`presell_stock.at_risk_alerted`).
- Tests: `e2e/po-presell-guard.spec.js`.

## One size on SEVERAL orders (owner, 2026-12-12)
One supplier, the same shoe on more than one purchase order, landing on different days.
`presell_stock_po` already held pairs per (row, order); now the split is set by hand.
- **✎ Cost & shipment → ＋ Another purchase order**: a grid, a row per ticked size, a column per
  order (the first = the PO picker above), pairs typed per cell; "n of qty · m on no order";
  Save is held while a size has more pairs on orders than it has. The grid opens by itself for a
  shoe that already has a split size. `POST action {action:'details', stockIds, poSplit:
  { [stockId]: [{ poId, qty }] }}` — sets that row's links EXACTLY (0 pairs = unlinked; `[]` =
  on no order), wins over `poId`, 400 `split_over` when the sum passes the row's qty, checked
  for every row before anything is written (`setPresellStockPoSplit`). Over an order's own cap is
  allowed and shown as over (same as re-pointing).
- **The row's current order** (`presell_stock.po_id`, where Pairs… raises are booked) stays while
  it is still in the split, else the newest order.
- **Sales count against the OLDEST order first** (lowest PO id — it lands first):
  `recordPresellSale` picks the oldest link with an unsold pair, else the current order; saving a
  split re-counts the row's existing sales the same way, in the order they sold
  (`reassignPresellSalesPo`; cancelled sales keep theirs).
- **Pairs… cut** on a split size: the NEWEST order gives pairs back, only as far as the orders
  hold more than the row (`trimPresellStockPo`). One order: as before.
- **At risk**: `checkAtRisk` also looks at a row's non-current orders that still have pairs
  listed (the older order lands first and is not the current one); `at_risk_alerted` = the sum
  over the row's landed orders.
- **Stock tab**: `po_links` on every row (`list?tab=stock`): a line per order when there are
  several ("PO-12: 8 pairs · order lists 8 · sold 6, arrived 8 ✓"), and one 📦 button per order.
- **📦 At warehouse · B-… chip** (owner, 2026-12-12): each order's line on the Stock tab (and the
  single-order row) names the batch(es) received on that PO (`batches.po_id`; "Receiving" while
  one is still open), linked to the Batch page; the PO picker's options say "· at warehouse B-…".
- List new still takes ONE order per listing run: listing more pairs of a size with a different
  PO picked adds them against that order (a second link).
- Tests: `e2e/presell-multi-po.spec.js`.

## Follow the market for all (owner, 2026-12-12)
List new, under "Alias price for all" / "StockX price for all": one button per market number
(`MARKET`: Alias — Global Indicator · Lowest Listing · Last Sold · Highest Offer; StockX — Lowest
Ask · Highest Bid · Sell Faster · Earn More · Beat US). A tap sets EVERY size's price on that
platform to that size's own number, rounded to the dollar, from the market already loaded for
the cart (`followAll`; Alias follows the Consigned / With You switch). A size with no such
number keeps its price and is counted ("2 had none"); a button is disabled when no size has
the number. It fills the price once — nothing keeps following after listing (that is ⚔ Compete).
Tests: `e2e/presell-follow-market.spec.js`.

## Paste a message (2026-10-10)
**📋 Paste message** next to Find: Alex's shape (`src/lib/presellPaste.js`) = a style code
line, an optional name line, then `size x pairs` lines (`8x 12`, `8.5 x 14`, `10 × 26`,
`9*19`, `7W x 3`, and since 10-27 a dash: `7.5-5` = size 7.5, 5 pairs). No name is fine; several shoes in one message too (each style code starts
one). The same size twice adds up. Anything else (`8-9 x 2`, `10.5-11.5`, chat text) is listed as *not
understood* and left out, never guessed. Preview → **Add N pairs** fills the cart (name/photo
from our SKU lookup when we have one), ticks Alias + StockX and **🚚 In transit**.
**Batches:** the create endpoint takes ≤ 100 listings a call, so the cart is sent in batches
of WHOLE lines (Alex's 145 pairs = 290 listings → 3 calls) with progress on the button. A
line is never split (re-sending a line adds its pairs again). A failure mid-way names what
already went. One size over 50 pairs is flagged in the preview (the per-line limit).

## Listings tab: one card per SKU + size (owner, 2026-10-10)
26 rows of the same size was overwhelming, and the team is on phones. Now one **card per
stock row (SKU + size)**: photo, SKU · size, name, **N pairs**, and per platform a summary
(`StockX 5 ON · 4 PENDING · 17 —`, where "—" = pairs with no listing on that platform;
`Alias 26 ON`), plus "N with a problem". Shoes by latest activity, sizes smallest first.
**Tap** → the pairs (#1, #2…), each with its StockX + Alias pills and a "⋯" menu (switch
both on/off, re-read, delete) as before. Phone layout: pills share the row and shrink, no
sideways scroll (checked in the test).

## The "listed" post (Alex, 2026-10-10)
After a listing run (one paste can be several create calls), the page calls
`POST /api/presell-listings/announce { stockIds, since }` once. The server builds ONE post to
the pre-sell group from OUR rows (listings created since the run started, not failed/deleted):
**🚚 LISTED — IN-TRANSIT PRE-SELL** or **📝 LISTED — PRE-SELL**, total pairs + who, per shoe:
shipment note/expected, `size × pairs`, and per platform the count and price range ("(N not
live yet)" while StockX confirms). Best effort: a Telegram failure never undoes a listing.
The arrival post reads **📦 INBOUNDED — in-transit pre-sell arrived, listings taken down**.

## Cost for the purchase (2026-10-10)
Cart → **Supplier preset (costs)** (the Payout Calculator presets) → **✎ Edit for this
purchase** (tax, gift card, store, promo, cashback %, tip and shipping $). Edits apply to
THIS purchase only; the saved preset is never written (*edited for this purchase* chip,
*Reset to the preset*). Per line **Shelf $** (+ *Shelf price for all*) → **Cost** = landed
cost (`landedFromShelf`, the same formula as receiving and Costs). Under each platform's
price: **Payout** (default fee: Alias 9.9 %, StockX 10 %) and **profit**.
**Shelf price is a cost on its own (owner, 2026-10-25 — replaces "no preset → no cost"):** the
fees are added ON TOP of it. No preset → cost = shelf price, net = payout − shelf, labelled
**"shelf only"** (Stock tooltip, sale post `(shelf $110 · shelf only)`, report Preset column).
No shelf price → no cost (blank, never $0). **Our own fees** (menu option `own`, for a supplier
with no preset): the same 7 fields from zero, for THIS purchase, never saved as a preset →
`cost_stack.own = true` (preset/presetId null), shown as "own fees". One formula,
`presellUnitCost(shelf, stack)` + `costBasis(stack)` (`src/lib/presellDetails.js`), used by
create, ✎ details, the screen. A re-list with a shelf but no fees uses the row's saved fees
(so the cost agrees with the kept `cost_stack`). `db:setup` backfills rows with a shelf price,
no fees and no cost → cost = shelf. **Pre-sell only:** receiving / Costs still leave a cost blank
without a preset (`landedFromShelf`, cost-is-shelf-plus-preset).
Saved on `presell_stock`: `shelf_price`, `unit_cost` (the SERVER recomputes it from the
stack, not trusting the browser) and `cost_stack` (JSONB snapshot: preset name/id, edited,
the numbers). A re-list without a cost keeps the one already there.

## Cost & shipment after listing · net on the sale post · reports (owner, 2026-10-10)
- **Where it's from** (List new, under the cost; and the editor below): **Supplier** (typed, or
  suggested from preset/PO supplier names; picking a preset fills it when blank), **PO** (picker of
  POs not closed — `list?tab=pos`, with each PO's label tracking numbers), **Tracking numbers**
  pasted many at once (`parseTrackingList` in `src/lib/presellDetails.js`: any separator, words
  dropped, 8–40 chars with ≥ 6 digits, de-duped, ≤ 200). Columns on `presell_stock`: `supplier`,
  `po_id` (→ purchase_orders, ON DELETE SET NULL), `tracking_numbers TEXT[]`. A re-list adds
  tracking numbers (union) and keeps supplier/PO unless new ones are given.
- **Stock → ✎ Cost & shipment** (per SKU; every size ticked to start, each keeps its own shelf
  price): Cost (preset + edit for this purchase + shelf per size → landed cost), Where it's from,
  In transit (note/expected; ticking it on a row that wasn't re-arms arrival). `POST action
  {action:'details', stockIds, cost?:{costStack, shelf:{id:price}}, supplier?, poId?,
  trackingNumbers?, inTransit?, transitNote?, expectedOn?}` — only the sections touched are sent,
  so a cost fix never wipes tracking. The server recomputes `unit_cost`; shelf without fees →
  cost = shelf ("shelf only"). Stock table: Cost column, "supplier · PO · N tracking" line, a count of
  sizes with no cost.
- **Sale post layout** (owner, 2026-10-10: too compressed): title, blank line, shoe + SKU/size,
  then sections split by a `━━━` rule — **💵 MONEY** (Price / Payout / Cost / ✅ NET, one per line,
  bold labels), **🧾 ORDER** (order, supplier, PO, shipment, tracking), **📦 WAREHOUSE** or
  **⚠️ SOURCE IT** (what to do). Lines are strings or `{ b, t }` (bold label + plain text) in
  `sendPresellSale`. The INBOUNDED post uses the same rules.
- **Sale post NET** (`handleSale`): `Price: $175 → payout $162.75` (the platform's own payout; "(est.)"
  = price less the default fee when it gave none) then `Cost: $X (shelf $Y · preset) → NET $Z`, or
  "Cost: not entered — no net figure". Plus supplier · PO · tracking. One function, `saleNet`, for
  the post, the Sales tab (Cost / Net columns + totals) and the report. Cost is read from the stock
  row at the time, so a cost entered after a sale shows in the Sales tab / report (not the old post).
- **📄 Report — one per tab** (owner, 2026-10-10), from/to dates (EST) → **⬇ PDF / ⬇ CSV**, built
  client-side from one fresh read (`src/lib/presellReport.js`, jsPDF lazy, ASCII-only in the PDF):
  - **Stock** (day first listed; list filtered too): the pairs we have — pairs / sold / left, In
    transit / Arrived / Pre-sell, supplier, PO, tracking (all in CSV), shelf, preset, cost,
    left-at-cost; PDF has a bold subtotal per SKU.
  - **Listings** (day the listing was created; the tab's platform + status filter **and its search
    box** (2026-11-26 — a pasted SKU used to be ignored by the download) apply, named on
    the report): every listing — platform, status, price, est. payout (default fee), est. net (only
    with a cost), listing id, listed by, last problem.
  - **Sales** (day sold; list filtered too): price, payout (* est.), cost, net, supplier/PO, kind;
    totals count net only over sales with a cost.
- **Inbound**: `/api/inbound` returns `presell` (rows linked to the listed POs, `presellByPo`); a
  shipment shows "🏷 Pre-listed N · sold M" and, opened, the sizes with "set M aside, inbound the
  rest". The LISTED and INBOUNDED posts carry supplier · PO (· N tracking numbers).
- Tests: `e2e/presell-cost-shipment.spec.js`.

## Sales report: cost of every sale + why none, SKU filter (owner, 2026-10-25)
"The Sales report says no cost but we set the shelf price." The report read only the cost SAVED
on the stock row (`unit_cost`) — read live, never stamped at sale time. Now `withPresellCost`
(db.js) resolves it at READ time with the pre-sell rule (`presellUnitCost`: shelf IS the cost,
fees on top when picked), nothing written:
1. saved cost → `cost_source 'entered'`;
2. shelf on the row, no cost saved (a row from before e6d56ab whose db:setup backfill hasn't run)
   → `'shelf'`;
3. no shelf on the row → the **shelf price on the PO line** for that SKU + size (order-level line
   first; reconciliation matching) through the row's fees → `'po'` ("from the PO");
4. else blank with `cost_reason 'no_shelf'`.
Used by the Sales tab, the Stock tab and the sale post. The Sales tab shows the reason under "—",
"Without a cost: N no shelf price", how many were costed from the PO; CSV column "Cost from / why
none" (`costNote` in presellDetails.js). **SKU filter** next to the dates: `?sku=` (urlstate),
part of a SKU, any case (`listPresellSales({ sku })`, ILIKE); it filters the totals, the list,
the PDF (named in the scope line) and the CSV. Tests: `e2e/presell-sales-cost.spec.js`.

## 📦 By box — tracking numbers per BOX, not per size (owner, 2026-10-24)
Plan + reasoning: `docs/presell-box-tracking-plan.md`. **We hand the supplier every tracking
number** (our labels on the PO); they buy and pack, often MIXING sizes in a box (3 × 8, 3 × 9,
3 × 10). So a size's boxes are DERIVED from what each box holds — never typed against the size.
- **Source of a box's contents** (`presellBoxesFor` in db.js), per label (`po_boxes`, reships
  excluded) of every PO the row is on (`presell_stock_po` ∪ `po_id`):
  1. the supplier's per-box list — `po_lines` with a `po_box_id` (scanned, or typed on their
     behalf) — **always wins** for a box that has one;
  2. else **`presell_box_lines`** (`po_box_id`, sku, size, `qty` — NULL = "some, count
     unknown"), typed here. For a WHOLE-ORDER manifest, where `po_lines` can't carry a box (an
     order can't mix the two). It **never** feeds the PO's expected / reconciliation.
  Matching is the reconciliation's (dual style codes, `rcSizeNum`: supplier 10 = our 10W).
  `received` = a receiving box tied to the label (`batch_boxes.po_box_id`, or same tracking #).
- **A box count = PHYSICAL pairs** (review 2026-10-25): the supplier's list counts every pair of
  the order in the box, not only pre-sold ones. So each ORDER is judged on its own
  (`presellBoxesFor` → `{ boxes, pos }`, `boxSummary(row)`): **not in a box yet** = pairs
  pre-listed on the order − counted pairs in its boxes; **over** = counted pairs in its boxes −
  the order's own ORDER-LEVEL list for the size (`po_lines` with no box) — only when it has one.
  (Comparing boxes with pre-sold pairs called a 20-pair order with 10 pre-sold "10 too many".)
  Per-box declarations are never a cap (an undeclared label would always read "over").
- **One label, nobody declared it** → everything is in that box (`source: 'only_box'`), nothing
  to type; the grid says so.
- **Stock tab**: under each size, one line per box in LANDING order (`boxOrder`: received →
  delivered → soonest ETA): "3 in 1Z…4784 🚚 in transit · exp 10/27", then "N not in a box yet"
  / "not in a counted box" (amber, a to-do) or "⚠ N more in boxes than the order lists". Rows
  with boxes drop the old "N tracking" count. Helpers: `src/lib/presellBoxes.js` (pure, shared).
- **📦 Boxes** (row button, PO-linked rows) → grid for one SKU on one PO: a row per label, a
  column per size pre-listed against that PO; a number or **?**; supplier-declared boxes are
  read-only (and says so when it replaced something typed here earlier — `replaced`); type ALL
  pairs in the box, not only pre-sold ones; "same as last box", "fill the rest" (up to the order's
  count, else the pre-listed pairs), footer "in boxes / order" (or "/ pre-listed" with no order
  list). Saves per box: `POST action {action:'boxContents', poId, boxId, sku, lines:[{size,
  qty|null}]}` (replaces that SKU in that box; 409 `over_boxes` when the order's boxes would hold
  more of a size than its order list; 409 on a declared/reship box; 400 on a size not pre-listed
  against the PO). Read: `GET list?tab=boxgrid&po=&sku=` (sizes carry `pairs` + `expected`).
- **Tick rows → 📦 In boxes (count unknown)…** — "these sizes are somewhere in these boxes":
  `action:'boxUnknown', stockIds, boxIds` adds a `qty NULL` line per (size, box) that has none
  (a counted line is never overwritten); one PO at a time, rows must be on it (current PO or
  pairs listed against it).
- **✎ Cost & shipment → ＋ Make a PO for this buy** (rows on no PO; PH/admin): opens a PO for the
  typed supplier with ONE LABEL PER TRACKING NUMBER (registered with 17TRACK like `po/create`),
  NO lines (the supplier still scans per box, or PH fills 📦 Boxes), links the rows (`po_id` +
  `presell_stock_po` = qty). 409 if a tracking # is already on an order (link to that one).
  Races (double click, two people): the link takes only rows still on no order, and a PO that
  linked nothing — or whose tracking #s turned up on another order meanwhile — is deleted again
  (`deleteEmptyPo`); 17TRACK is registered only after a successful link.
  `action:'makePo', stockIds, supplierName, trackingNumbers`.
- **Uses**: the IN-TRANSIT SALE post shows **Box:** (`boxForSale`: the OWED-th pair among the
  boxes NOT received yet — arrived pairs were already split by the arrival, so a received box is
  never named; no box line once every pair is here) instead of the tracking list; the ARRIVED post names the box(es) the pairs came
  out of (`trackingForBatchBoxes`); Fulfill gives each in-transit order its box
  (`presell-fulfillment.md`); the Stock CSV has a **Boxes** column, the pick list a **Box** one.
- Live: `presell_box_lines` is in `LIVE_TABLES`; the Stock tab also listens to `po_lines` /
  `po_boxes`. Tests: `e2e/presell-boxes.spec.js`.

## ⚔ Market competition + 🔒 price lock (owner, 2026-10-11)
Tab **⚔ Compete**. Engine `api/_lib/presell-compete.js`, from the worker every
`PRESELL_COMP_EVERY_MIN` (default **15**) — only where `PRESELL_WATCH=on`.
- **🔒 Lock** (`app_settings presell_lock`, ON unless 'off'): every LIVE pre-sell size, competing
  or not. `presell_stock.lock_<platform>_cents` = the price THIS APP last set; NULL → adopt the
  live price at the next check (shipping it never pushed Alex's $161 back to the stale $284). A
  live price ≠ lock (Alex's Alias bulk reprice — it can't be kept off our listings: same account)
  → put back (`restore`). Lock off → the outside price is kept and logged `drift`. Set by: every
  engine move, a price edit in the app (action.js update), adoption. Only ONE listing per size is
  read back each check (a change to only some listings of a size goes unseen until the next move).
- **Competition**: Undercut $1 / Match lowest ask; never more than **$5 under the price we set**
  (`comp_base_<platform>_cents`, = the lock when the size first competes; reset by an in-app price
  edit or "reset floor"); market **up** → follow it (undercut $1 under, no cap); lowest ask = our
  price → hold (the platform's lowest ask may include OUR listings — then we can't see a rise while
  we're the lowest). Decision is from the LOCKED price, so an outside change never moves the floor.
- **2-hour rule** (`compFarCheck`): market under our floor for 2 h straight (`comp_state.far_since`)
  → the market becomes the new price we set (base), the mode applies from there (`rebase`).
- **Who takes part** (`compEffective`): master (`presell_comp_master`, off by default) → size
  override (`comp_override` on/off/NULL) → shoe (`presell_comp_sku`) → All shoes
  (`presell_comp_all` + `_all_mode`).
- Per size × platform with live listings and nothing pending: read our listing back, lock check,
  market (Alias: lower of With You / consigned lowest; StockX: Direct lowest ask), decide, update
  every live listing one at a time (a 429 ends the pass). `comp_state` JSONB for the screen,
  `presell_comp_log` = every move / floor / rebase / restore / drift / error.
- **Telegram**: ONE post per pass with every change (↓ ↑ ⛔ floor ↻ re-based 🔒 put back), grouped
  by SKU, to the **Pricing Alert (Pre-Sell)** group, `PRICE_ALERT_CHAT_ID` (same bot; split under
  4096 chars). Unset → logged only, the tab says so.
- Endpoint `api/presell-listings/compete.js` (GET overview; POST master/lock/all/sku/size/base/run;
  run = 409 off the live server). Tests: `e2e/presell-compete.spec.js` (fake marketplaces + Telegram).

## Market prices — each platform's OWN words (owner, 2026-10-07)
`POST /api/presell-listings/prices { platform, sku, sizes, consigned }`
- **Alias**: Global Indicator · Lowest Listing · Last Sold · Highest Offer, toggle
  **Consigned / With You** (browser-remembered). Alias's `"0"` = none → "—", never $0.
- **StockX** (the **Direct** market, since we list DIRECT): Lowest Ask · Highest Bid ·
  Sell Faster · Earn More (· Beat US when given). **No last-sold** in StockX's API.
- Shown to the warehouse too on this screen (they price these); elsewhere pricing stays PH/admin.

## Platform APIs
**Alias** (`api/_lib/alias.js`, official host, `ALIAS_LISTING_API_KEY` → `ALIAS_API_KEY`;
same account as the owner's Postman). Synchronous.
| | |
|---|---|
| create | `POST /api/v1/listings?catalog_id&price_cents&condition=CONDITION_NEW&packaging_condition=PACKAGING_CONDITION_GOOD_CONDITION&size&size_unit=SIZE_UNIT_US&activate` |
| read · update | `GET /api/v1/listings/{id}` · `POST /api/v1/listings/{id}?price_cents&size&size_unit` (only what changes) |
| on / off · delete | `POST …/{id}/activate` · `/deactivate` · `DELETE …/{id}` → `LISTING_STATUS_DELETED` |
| **sales** | `GET /api/v1/orders?page_size=50` — **newest first**, each order carries `listing_id`, `price_cents`, `price_cents_after_take`, `sold_at` |
- ⚠️ `activate=true` = LIVE. The gateway 415s anything without `content-type: application/json`.

**StockX** (`api/_lib/stockx.js`, official Public API, the app's existing seller
connection — it sees the account's ~25k listings, all `DIRECT`). **Asynchronous**: writes
answer `{ listingId, operationId, operationStatus }`.
| | |
|---|---|
| create | `POST /selling/listings { variantId, amount:"170", currencyCode, active, inventoryType:"DIRECT" }` |
| update price | `PATCH /selling/listings/{id} { amount }` — **size can't change** (it's the variant) |
| on / off · delete | `PUT …/{id}/activate { amount }` · `PUT …/deactivate` · `DELETE …/{id}` |
| operation | `GET /selling/listings/{id}/operations/{operationId}` → PENDING / SUCCEEDED / FAILED |
| **sales** | `GET /selling/orders/active` — each order carries `listingId`, `orderNumber`, `amount` |
- Amounts are whole-dollar **strings**; Alias's are cents. Variant from UPC (one call) or
  exact SKU match + size — an inexact catalogue hit is refused.
- Often SUCCEEDED on the spot → we read the listing back at once (`sxSettle`). Calls can
  stall past 20 s → 30 s timeout, and a timeout is reported as "may still have gone
  through — press ↻", never "nothing changed" (seen 2026-10-07: the change HAD landed).
- "Deactivate" on an inactive listing is refused by StockX ("already inactive").

## StockX rate limit (2026-10-10)
The first big run (145 pairs) got **429 Too Many Requests** from StockX: 69 StockX listings
were never made and 28 were made but left `pending` (the read-back after create was the call
that got the 429, so there was no operation to poll and the worker never looked at them).
Now: **every StockX call goes through one queue** (`sxFetch` in `api/_lib/stockx.js`) at most
one per `STOCKX_MIN_GAP_MS` (default 400 ms), and a 429 waits (Retry-After, else 2/4/8/16/32 s)
and retries before giving up; the wait holds every other StockX call too. The worker stops a
pass at the first 429, and re-reads pending rows that have a listing id but no operation
(one minute after their last touch). Missing listings are topped up from **Stock → List N**.
Better later: StockX's batch listing endpoint (one call for many listings).

## The watcher (`api/_lib/presell-worker.js`, started by `server.mjs`)
**Opt-in: `PRESELL_WATCH=on` on ONE environment** — dev and prod share both marketplace
accounts; two watchers would both act on a sale. Off by default (and in e2e).
- every **12 s**: StockX listings still `pending` → poll the operation; done → read the
  listing back; failed → a create becomes `failed`, any other change keeps its state +
  the reason. Stuck > 10 min → read back anyway.
- **A row already `sold` is skipped only when its sale is saved (`sold_at` set)** (2026-11-26).
  A re-read (competition, the other copy coming down) flips a row to `sold` as soon as the
  platform says so; skipping on status alone lost that order — 18 sales since 10-10 sat as
  "Sold" on Listings with no row on Sales / Fulfill. Sold with `sold_at` NULL = sale not saved.
- every **60 s** (only while anything is open): Alias orders + StockX active orders →
  match `listing_id` to ours → `handleSale` (record once → deduct → take down extras →
  Telegram). Cancelled Alias orders are ignored.

## Telegram — the pre-sell group
`TELEGRAM_PRESELL_CHAT_ID` (same bot). **Two kinds of sale post** (owner, 2026-10-10; they ask
for opposite actions):
- **💰 PRE-SELL SALE — <platform> — SOURCE IT**: a row NOT in transit. We don't own the pair;
  "Alex / supplier: find 1 pair of size N".
- **🚚 IN-TRANSIT SALE — <platform>**: the supplier already bought it. Shipment note +
  expected date, "Warehouse: when it arrives, set N pairs aside, don't inbound them; inbound
  the other M", sold in transit so far. If the row has already ARRIVED (a sale racing the
  take-down): "pull 1 pair from the shelf for this order".

Both carry: 💰 SOLD on <platform> · shoe · SKU ·
size · price (payout) · order · stock left · what was taken down (and ⚠️ anything that
couldn't be). To find a new group's id: add the bot, type **`/chatid`** in the group — the
webhook answers with it (works wherever the webhook points, i.e. prod). Unset → the sale is
still recorded; Sales shows "Not sent" with the reason.

## Regular-sale alerts — a TEST switch (owner, 2026-10-07)
Sales tab → **"Also alert regular Alias + StockX sales (testing)"** (admins flip it;
`POST /api/presell-listings/settings`). Stored as `app_settings.sales_alert_all_since` =
the moment it went on ('' = off). While on, the same 60 s poll posts every NON-pre-sell
order placed after that moment to the pre-sell group as "🛒 SOLD on <platform> — regular
stock (test alert)" (shoe, SKU, size, price, payout when given, order #). Message only —
no stock, no listings touched. Once per order: `marketplace_sales_seen` (platform,
order_id). StockX active orders carry no payout; size = `variant.variantValue`. While on,
the order polls run even with nothing pre-sell listed.

## Verified live 2026-10-07 (all with listings created switched OFF, then deleted)
Alias create/read/update price+size/deactivate/delete; StockX create (DIRECT,
`active:false`), price update, read; a simulated Alias sale → recorded, stock 1/1 sold, the
StockX copy auto-deleted (StockX: `DELETED`), the same order again ignored.
**Not exercised: going LIVE** on either platform, a real order, the Telegram post.

## Page-guide QA (2026-12-28 EST)
The "?" guide for this page is `src/lib/help/presellListings.js` (→ `page-guide.md`). The
scenario review before it fixed:
- **The 🚚 In transit words were the OLD rule.** The tick on List new and the confirm box said
  "when the warehouse receives this SKU + size, every unsold listing is deleted". Since
  2026-10-11 a receive only counts pairs in; a listing comes down when the team lists an
  arrived pair on that platform (`presell-arrival.js`). Both texts now say that.
- **"Loading…" for ever after a failed first read** on Stock, Listings, Sales, History and
  Fulfill (the red message sat above a line that still said Loading…; only the 60 s live
  fallback retried). Now "The list was not loaded. ↻ Try again" (`LoadState`); Compete got the
  same button.
- **Stock: a search that finds nothing said "No pre-sell stock yet."** Now "Nothing matches “…”."
- **List new: the list was thrown away without asking** when another tab was pressed (the tab
  unmounts). Leaving with lines that were not listed now asks first; "Clear" asks when the
  list has more than one line.
- **Fulfill: "nothing is sent to StockX or Alias" sat next to "Downloading a labels PDF marks
  its orders printed".** A StockX labels PDF asks StockX for the shipping document, which
  shows the order as Packed there (`presell-fulfillment.md`). The line now says so.
- **Fulfill on a phone scrolled sideways** once the 4th status button (“Can’t be read”) was
  shown: the status row now wraps (`.ff-bar .seg`, one CSS line; `e2e/presell-fulfill.spec.js`
  was red on a database that has such orders).
- **List new: pairs added to a size whose line was already SENT were never listed** (review
  round, 2026-12-28). A line kept from an earlier run (`done`, a listing failed) took the pairs
  of a later paste, scan or size tap, and a `done` line is skipped by the next run. Such pairs
  now get their OWN unsent line (`baseKey` / `freshKey`: a second line of a size has a numbered
  key; the server's answers are matched by SKU + size). A line not sent yet still takes the
  pairs and keeps its ticks. The title, the list button and the confirm box now count only the
  lines not sent yet (they counted the sent ones too).
Found, not fixed (owner to decide): "take over" is drawn for a warehouse account, which the
server refuses with a clear message (the page does not get the viewer's role); the Listings
dates only feed the report, not the cards; Home / the browser's Back still drop an unsent
List new list without asking.
