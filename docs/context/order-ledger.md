# Order ledger (what Shopify orders have reserved)

Page `/order-ledger` (admin; `src/screens/OrderLedger.jsx`), API `api/order-ledger.js`, intake
`api/_lib/order-ledger.js`, rules `src/lib/orderLedger.js`, db functions at the end of
`api/_lib/db.js`. Tests `e2e/order-ledger.spec.js`. **Slice 1, built 2026-12-29.**
**Part 2 (same day, at the end of this file):** the 7-day look-back, the platform read
(`api/_lib/order-ledger-platform.js`), Scan Out matching, `/orders-to-ship` + Cancelled order
(`api/orders-to-ship.js`, `src/components/OrdersToShipList.jsx`), exceptions. Tests
`e2e/order-ledger-scan.spec.js`.

## The owner's model (2026-12-29)
"Scan is just a confirmation of the order." An order lowers Available at once (Committed +1). The
Scan Out moves that pair from Committed to gone (On hand −1, Committed −1). A cancellation before
the scan gives the pair back (Committed −1).

## Why
An order knows a shoe and a size, never one of our stickers, so an order **reserves**:
**On hand − Committed = Available** per style code + size. `shopify_order_index` cannot serve
(5 lines per order, no web-store / POIZON orders, no `currentQuantity`, pruned at 75 days,
queue in memory). It and its hook are unchanged; this is built beside them.

## Tables
- `order_ledger_orders` — one per Shopify order (PK the order number). `trackings` (GIN),
  `deleted_at` tombstone. `ship_by`, `platform_status`, `ship_state`, `platform_read_*`, `tries`,
  `shipped_at`, `fulfillment_status`, `carrier`: part 2.
- `order_units` — one row per **pair**, unique (order, line, unit_no). `match` `ok` / `no_style`
  / `no_size`; `state` `open` / `shipped` / `released` / `exception` / `unmatched`.
  `scan_out_id`, `item_id`, `matched_by` (`label` / `elimination` / `picked` / `admin` /
  `before_start`), `matched_by_user`; `released_reason` + `released_by`; `exception_reason`
  (`shipped_no_scan` / `cancelled_after_scan` / `platform_unreadable`) + `exception_note`.
- `order_ledger_notes` — things an admin should read that are not a unit's state.
- `order_ledger_queue` — orders waiting to be read (`changed` / `deleted`); durable.

All four are in `LIVE_TABLES`. `order_ledger_reads` (per order: next read, failures, 404s) and
`order_ledger_stockx_days` (StockX requests per EST day) are the platform read's bookkeeping, not live. **Needs `db:setup` on prod before the code deploys.**

## Intake
- On: `ORDER_LEDGER=on|off`, default on where the order index worker is (production).
- **Nothing is recorded until `app_settings.order_ledger_start` is set** (the page's button, or
  `POST /api/order-ledger { start }`, admin). Not more than 24 h in the past; changing it needs
  `replace: true`. Orders **created up to 7 days before it** (`LOOKBACK_DAYS`) are taken in, older
  ones never ("Orders already waiting at switch-on" below). An order already held keeps being
  followed even if the start is later moved past it.
- Webhook: every `orders/*` topic also queues the order. `orders/create` and
  `orders/updated` are subscribed by `shopify-orders-hook.js`; **`orders/delete` is subscribed by
  the ledger itself** (see "Order deletions" below), because the catch-up cannot see a deleted order.
- Catch-up every 5 min: every order with `updated_at >= cursor − 10 min`, ids only, all
  channels; the first run starts at `start − 7 days`. The cursor moves only after a complete run; 40 pages a run, then it resumes. State in
  `app_settings.order_ledger_sync`. A replaced start begins again from the start.
- Drain: claim 50 (`FOR UPDATE SKIP LOCKED`; a claim over 5 min old is retaken), read by id
  (20 per Shopify call, **every line**, paged), one transaction per order, then delete the row.
  Failure: back-off 1, 2, 4 … min (6 h at most). Throttled / unauthorized / denied: the pass
  ends and no try is counted.
- An order Shopify does not return is **not** treated as deleted: if we hold it, its row stays
  and is retried; if we never held it, the row is dropped.

## Rules (`reconcile`)
- A reading applies only if its `updatedAt` is strictly newer than the stored one.
- Units = `currentQuantity` per line (else `quantity`). Beyond it: `open` / `unmatched` →
  `released` (`quantity_reduced`), `shipped` → `exception`. If the quantity goes back up, units
  released for that reason are reserved again.
- Cancelled: `open` / `unmatched` / `shipped_no_scan` → `released` (`shopify_cancelled`), `shipped` → `exception`.
  Un-cancel reopens only those. An order first seen cancelled gets no units.
- Deleted: the same with `shopify_deleted` + `deleted_at`; nothing brings it back.
- A `shipped` unit is never reopened or recreated.
- **SHEIN orders:** the order is saved, no units (SHEIN has `shein_order_units`).
- Style = `styleFromTitle(title)`. **Size = the number only** (owner): Y / W / M / US ignored,
  "10.5" is not "10".

## The number (`GET /api/order-ledger?sku=`; admin, warehouse, PH)
- **On hand** = `items` `in_stock` / `needs_shelf`, not batch kind `boxes`, not `pre_sell`, not
  waitlisted, not `goat_only`. `instore` and `existing` ARE counted (owner). SKU matched as Sold
  Pairs does (letters and digits; any code of a two-code SKU; `original_sku`, then at
  `original_size`).
- **Committed** = `order_units` in state `open`, **plus** `exception` with reason
  `shipped_no_scan` (`isCommitted` / `COMMITTED_SQL`), for the style code asked. The answer also
  carries `holds`: the orders that hold each size's pairs (the page shows them under Committed).
- **One definition, two readers.** `orderLedgerStockMany(groups)` (db.js) holds `ON_HAND_SQL` and the
  SKU-code split (`skuKeysSql`); `orderLedgerStock(keys)` is that function for one shoe. Inventory
  reads many shoes at once through `POST /api/items/stock` (`inventory.md`, "On hand / Committed /
  Available"), which also gets `held` (pairs we still have that are not on hand, and why). The
  Inventory filters use `ledgerFilterStyles('committed' | 'oversold')`.

## A two-code shoe (2026-12-30)
Looking one code up on the page answers for the whole shoe: `shoeStyleKeys` (db.js) adds the other
code of any SKU we still hold under two codes, so orders titled with either code count against the
same pairs. Inventory already asked with the whole SKU.

## Order deletions (2026-12-29, Codex QA must-fix)
A deleted order cannot be read again, so only Shopify's `orders/delete` push can release its pairs.
`ensureOrderLedgerHook` (`api/_lib/order-ledger.js`) subscribes `ORDERS_DELETE` to the address the
other order pushes already use, 150 s after start and every 6 hours, wherever the ledger is on.
It is the ledger's ONLY write to Shopify (a webhook subscription, nothing about products or stock).
Checked on the live store 2026-12-28, read-only: both new queries run (51 orders, every line, ~4 s);
the SHEIN orders our app creates carry app name "SHEIN via Stickballman12.com" and read as `shein`.

# Part 2 (2026-12-29)

## Orders already waiting at switch-on
Orders created from `start − 7 days` are taken in (`intakeFrom`). For one created BEFORE `start`:
- not Alias / StockX and Shopify says `FULFILLED` (`displayFulfillmentStatus`, whole order) → its
  units are created `shipped`, `matched_by = 'before_start'`: history, never committed;
- not fulfilled → `open` (it is waiting to ship);
- Alias / StockX → always `open`; the platform read settles it (shipped → `shipped` /
  `before_start`, cancelled → `released`).

## Ship state
`order_ledger_orders.ship_state`: `to_ship` / `shipped` / `cancelled` (`unknown` = unreadable).
- **Alias, StockX** (`PLATFORM_READ`): only the platform read writes it. Shopify never marks them.
- **Every other channel**: from Shopify at each reading (`shopifyShipState`: `cancelledAt` →
  cancelled, fulfilled → shipped, else to_ship).
What it does to units (one rule, `shipEffects` / `shippedEffect`, same transaction as the order):
- CANCELLED → `open` / `unmatched` / `shipped_no_scan` (no pair is tied to it) → `released`
  (`platform_cancelled`, or Part 1's `shopify_cancelled`); a unit bound to a scanned-out pair → `exception` `cancelled_after_scan`.
- SHIPPED and a unit is still `open` → order made at/after the start: `exception`
  `shipped_no_scan` (the pair left without a scan, **still Committed** until a person names it);
  made before the start: `shipped` / `before_start`.
Tracking numbers are only ever ADDED to `trackings` (Shopify reading and platform read both).

## Platform read (`api/_lib/order-ledger-platform.js`)
`ORDER_LEDGER_PLATFORM=on|off`, default = where the ledger records (production). Off in tests
(`playwright.config.js`). Read-only: Alias `GET /api/v1/orders/{platform_order_no}`
(`g_order_number`), StockX `GET /selling/orders/{Shopify order name}` through the paced queue.

**Cadence.** Only Alias / StockX orders, not cancelled / deleted on Shopify. What is DUE is chosen in
the database (`orderLedgerToRead`), in this order:
1. never read, `ship_state` NULL (a failed one once its back-off is over);
2. read, still `to_ship`, at most once an hour (`REREAD_MS`), soonest ship-by first;
3. `shipped`: once a day (`SHIPPED_REREAD_MS`) for 10 days (`SHIPPED_WATCH_DAYS`) after it was first
   seen shipped (`order_ledger_orders.shipped_at`), then never again. This is how a cancellation that
   comes AFTER "shipped" is heard. A shipped order stays shipped unless the platform says cancelled.
The next read time is `order_ledger_reads.next_read_at`, written on EVERY read, so a restart does not
read everything again.

**Caps.** `ORDER_LEDGER_PLATFORM_PASS` (150 reads a pass, a pass every 60 s; the query takes up to
that many per platform, so one that stops answering does not fill the other's places) and
`ORDER_LEDGER_STOCKX_DAILY` (6,000 StockX requests per EST day, table `order_ledger_stockx_days`).
The daily cap counts REQUESTS, not orders: each one, the retries after 401 / 429 included, is
reserved in one atomic statement (`reserveStockxRead`) BEFORE it is sent (`beforeAttempt` on
`stockxGetOrder`). No place left = not sent, no try counted. The token refresh
(`accounts.stockx.com`) is not counted.

**Writes.** 429 / 401 / 403 / 503 **stops that platform for the pass** (the other is still read); no
try counted. The order's own row is written only when something changed (`applyPlatformRead`), so
`platform_read_at` = the first read or the last CHANGE. `order_ledger_reads` and
`order_ledger_stockx_days` are NOT in `LIVE_TABLES`: the bookkeeping wakes no screen.

**Failures and the 404 rule.** A failed read waits 1, 2, 4 … min (6 h at most; an order already read,
never less than an hour; a shipped one, a day). "No such order" (404) answers are counted on their own
(`order_ledger_reads.not_found`, cleared by a good read). A NEVER-READ order over 7 days old with
**five 404s** → `ship_state = 'unknown'`, its open units → `exception` `platform_unreadable` (not
committed). Other failures never count towards it.

Mapping: `platformReadOf` → `orderShipInfo` / `shipStateOf` (pre-sell fulfilment's allowlist).

## Scan Out ties the pair to its order (`scan-out.md`)
On only where `orderLedgerMatching()` (= the ledger is on; `ORDER_LEDGER_MATCH=on|off` overrides,
the tests turn it on) AND the start is set. Otherwise `scanOutPair` gets `ledger = null` and is
what it was. Inside the scan's transaction, pair row locked, candidate units `FOR UPDATE OF u`.
A pair's keys = `pairKeys` (every code of its SKU at its size number; `original_sku` at
`original_size`). Units that can take a pair = committed ones (`open`, or `shipped_no_scan`).
`matchScan` (pure):
- **Label first** (`POST { label }`, then `{ vin, label }`; `labelKeys` tries the long UPS / USPS /
  FedEx barcode forms against `trackings`): pair fits a committed unit of that order → `label`.
  Does not fit → refused ("This label is for … The pair you scanned is …"). The order's pair
  already scanned → refused with that sticker + time, and an `order_ledger_notes` row.
  Cancelled / nothing left → refused.
- **No label**: committed units of that shoe + size. Orders that have a label (`expectsLabel`:
  a tracking number on record, **or platform Alias / StockX / Stadium Goods**) are never taken by
  elimination. Exactly one order without a label → `elimination`. Two or more → 409
  `{ choose }` → the page's dropdown → `{ vin, unit }` → `picked` + the user. Only labelled
  orders → 409 `{ choose, scanLabel: true }` "Scan the shipping label first", same dropdown.
- **No order at all** → the scan is saved, `scan_outs.order_state = 'no_order'` (admin list).
- **A pre-sell pair** (status `pre_sold`, or `items.pre_sell`) has no Shopify order by design: with
  no label and no named line it is NOT matched by shoe + size (it must not take a Shopify order's
  reservation), and its scan is saved as `order_state = 'presell'`, off the "no order" list. A
  scanned label, or the line an admin names, is still honoured.
- **Undo** reopens the unit (`open`, or `shipped_no_scan` again if the platform says shipped); a
  `cancelled_after_scan` unit is released (`cancelled_pair_back`).
`scan_outs`: `order_unit_id`, `order_state` (`matched` / `no_order` / `presell` / NULL = ledger off),
`matched_by`, `unit_was`, `note`.

## Orders to Ship + Cancelled order (`/orders-to-ship`, Home → Sell & Ship)
Warehouse + admin (PH and suppliers 403); also a card on Order Ledger. Orders with an `open` or
`unmatched` unit, soonest ship-by first; late red, under 24 h amber; tracking through
`TrackingLink`; search. **Cancelled order** → reason → `POST { cancel, reason }`:
`buyer` → `cancelled_buyer`, `not_found` → `cancelled_not_found`, `defective` →
`cancelled_defective`, with who and when. **It changes NO pair** (owner, 2026-12-29: Scan Out and
this page only say "this pair is leaving, for this order"): the last two answer with one sentence
that says where to report the pair (Inventory / Inbound Issues). Only for `buyer`: a
`shipped_no_scan` unit is released too, and a unit already
bound to a scanned-out pair → `exception` `cancelled_after_scan`. A hand-cancelled unit is not
reserved again by a later Shopify reading. There is no un-cancel.

## Exceptions (Order Ledger, admin: `GET ?view=desk`, `POST { action }`)
- `shipped_no_scan`: **This pair left** (sticker + note → `scanOutPair` with the unit,
  `matched_by = 'admin'`, note on `scan_outs`) or **Close with this note** (`released`,
  `closed_by_admin`, note kept; off Committed, no pair changed).
- `cancelled_after_scan`: clears by itself when the pair is `in_stock` / `needs_shelf` again
  (`sweepLedgerExceptions`: at each platform pass and each read of the desk; at once on Undo), or
  closed with a note.
- "Left with no order": `scan_outs.order_state = 'no_order'`, 30 days. Pre-sell pairs are NOT here
  (`presell`, see Scan Out above).

## Not done / to confirm with the owner
- `expectsLabel` treating Alias / StockX / Stadium Goods orders as labelled before their tracking
  is on record; the scan settling a `shipped_no_scan` unit; the 404 → `platform_unreadable` rule;
  one platform stopping (not the whole pass) on a 429.
- The long FedEx / USPS barcode forms are from their published layouts, not from real labels.
- The camera scanner reads stickers only: a label is scanned with the gun or typed.

## Codex re-check, 2026-12-29 (two more fixes)
- **The platforms take turns inside a pass** (`takeTurns`, `src/lib/orderLedger.js`): the due query
  returns up to the pass cap per platform, and the worker reads Alias, StockX, Alias, StockX … up to
  the cap in total, so a long queue on one platform cannot leave the other unread.
- **A line whose quantity is reduced releases a `shipped_no_scan` unit too** (`reconcile`): no pair
  of ours is tied to it, so nothing else would take it off Committed. A unit bound to a scanned-out
  pair still goes to `cancelled_after_scan`.
- **A pair reserved again follows the platform's answer at once** (`reconcile` + `applyPlatformRead`):
  when Shopify puts a quantity back on an Alias / StockX order the platform already called shipped,
  the pair is "shipped, no scan" straight away; on one the platform cancelled, nothing is reserved
  again. `applyPlatformRead` also applies the unit effects on every read of a shipped or cancelled
  order, not only when the platform's answer changed.

# Our count against Shopify's (2026-12-30, read-only)

A card on the Order Ledger page (admin): every shoe + size where the quantity Shopify offers for
sale is not our **Available**. Shopify higher = a pair can be sold that we do not have (the
owner's cancellations); Shopify lower = pairs nobody can buy. **It only shows. Nothing is written
to Shopify, no pair is changed, and there is no correction button** (owner: out of scope).

| | |
|---|---|
| `src/components/LedgerShopifyDiff.jsx` | the card (one mount line in `OrderLedger.jsx`); filter in `?diff=`, search in `?dq=` |
| `src/lib/ledgerShopifyDiff.js` | PURE: `diffShoes`, `ledgerShopifyDiff`, `diffReason`, `diffTotals`, `filterDiff`, `diffCsv` |
| `api/order-ledger-diff.js` | `GET ?filter=&q=&all=1`, admin only (`requireAdmin`), 300 rows unless `all=1` (the CSV) |
| `api/_lib/order-ledger-diff.js` | `readLedgerShopifyDiff` (the reads), `shopifyAge` |
| `e2e/order-ledger-diff.spec.js` | the rules, the database half on its own SKUs, the API, the page |

## The two sides
- **Ours** = the ledger's own answer, never re-derived: `orderLedgerStockMany` asked ONCE for every
  shoe, then `shoeNumbers` (Available never negative; oversold said apart). `db.js` gained only
  `heldSizes` on that function's answer (the `held` pairs, per size) and `ledgerReadQuery`.
- **Shopify's** = the stored copy `shopify_listing_variants` (`shopify-listings.md`, "Kept fresh by
  the server": a full re-read every 30 min + products / inventory webhooks, **production only**). No
  Shopify call is made by this list. Style = the copy's `style` (`styleFromTitle` of the product
  title, the same parser the ledger uses for an order line); size = `sizeNumberKey`.
  **Quantity = the ACTIVE listings' `qty`, a negative one counted as 0.** A DRAFT / ARCHIVED listing
  sells nothing: its quantity is 0 here and the row says the listing is a draft / archived.
- **A shoe** (`diffShoes`): the codes of one SKU string together (a two-code SKU is one shoe, and
  Shopify's quantities under either code are added); a pair's `original_sku` is tied to its `sku`
  so a GS pair received as men's is counted once, at the size it is sold as. A style only Shopify
  lists, and a style only an order names, are shoes too.
- **Not on hand, so no row by themselves:** GOAT-only, pre-sell, waitlisted pairs, empty boxes, and
  every held status (issue, no box, box swap, pre-sold …). When such a size IS a row, the reason
  says how many pairs are held and why.
- **Not compared, counted in one sentence:** Shopify listing sizes with no style code we can read
  from the title, sizes that are not a number on either side (`Default Title`, `XL`).

## Rows
`diff = Shopify − Available`, a row when it is not 0. `kind`: `more` · `only_shopify` (Shopify > 0
and On hand 0) · `less` · `not_on_shopify` (no listing size of any status; `listing` =
`no_size` or `no_listing`). The filter "Shopify shows more" holds `only_shopify` too, and "Shopify
shows less" holds `not_on_shopify`. Order: Shopify higher first, largest first, then lower, largest
first. Every row carries `reason`: what it means and what to do, in complete sentences.

## How old Shopify's figures are
From `app_settings.shopify_listings_check` (`shopifyAge`): the last full read, running / failed /
truncated, and whether this server re-reads by itself (`listingsWatchEnabled`). Older than 2 hours
= a red line. **Read Shopify again** = the existing `POST /api/shopify-listings/variants` ("Check
now"); the card then polls every 5 s until the read is done.

## Before the ledger starts
With `order_ledger_start` unset, Committed is 0 while Shopify has already taken its open orders
off, so "Shopify shows less" rows can be pairs waiting to ship. The card says so in a red sentence
and still works; "Shopify shows more" rows are real either way.

## Measured on the local copy of production (2026-12-30; items as of 12-17, Shopify copy read 12-17)
2,035 shoes, 4,264 Shopify listing sizes, 7,150 sizes compared, **5,307 differ**: Shopify more in
202 sizes / 480 pairs (187 sizes / 462 pairs with no pair on hand), Shopify less in 5,105 sizes /
17,444 pairs (3,124 sizes / 10,336 pairs not on Shopify at all; 2,831 of those sizes are shoes with
no listing). The whole read takes 200 to 500 ms. Of 1,807 style codes on hand, 763 have a listing.

## Not done
- No correction button, no write of any kind (by design).
- Not checked against LIVE Shopify: a row is as true as the stored copy and as our records.
- The card does not reload by itself when a pair or an order changes ("Load the list again").
- Shopify's own `committed` is not read (`inventory.md`: it only grows for GOAT / StockX).


# GOAT-only cross-check (2026-12-29)
Owner: "for goat only, it will not go to the Shopify ... We do read-only orders from goats and check
it against Shopify ... If it's not, then it is probably a goat only. So we need to check again that
SKU and find that SKU on our record if it has a goat only record."

Files: rules `src/lib/ledgerGoat.js` (pure), worker `api/_lib/ledger-goat.js`, database
`api/_lib/ledger-goat-db.js` (its own file; uses `dbQuery`, the one export added to `db.js`), API
`api/order-ledger-goat.js`, section `src/components/LedgerGoatCheck.jsx` (one mount line in
`OrderLedger.jsx`), table `goat_order_checks` (in `LIVE_TABLES`), tests `e2e/order-ledger-goat.spec.js`.
**Read-only:** GET calls to Alias, read queries to Shopify, and the only table written is
`goat_order_checks`. No pair is changed. **It does not need the ledger's start.**

## What was measured (live, read-only, 2026-12-29)
- `GET /api/v1/orders` pages: 50 orders a page at most (`page_size=200` still gives 50),
  `pagination: { pagination_token, has_more, total_count }`, strictly newest first, no repeats over
  12 pages. About 70 orders a day. `aliasRecentOrders(pageSize, pageToken)` takes the token.
- Statuses seen: `LABEL_GENERATED`, `IN_TRANSIT`, `COMPLETED`, `CANCELED`, `CANCELED_BY_BUYER`
  (prefix `ORDER_STATUS_`). `sales_channel`: goat, flight_club, sneakers_dot_com.
- **Shopify's `g_order_number` is the Alias order `id`**, not `purchase_order_number` (they differ on
  about 6 % of orders, and then only `id` matches).
- Shopify creates the order **0.6 to 4.3 s** after the Alias sale (median 2.0 s, 560 orders).
- **Both of our copies drop an Alias number of six digits or fewer**: `orderIndexRow` reads a 4–6
  digit number as one of our own "#33938" names, so `shopify_order_index.numbers` and
  `order_ledger_orders.platform_order_no` never hold it (order 730791 is in Shopify as #41498 and in
  neither copy). So a miss in our copies is never proof.

## Is it in Shopify (three steps)
1. `order_ledger_orders` (platform `alias`, `platform_order_no`) — once the ledger has started.
2. `shopify_order_index` (`numbers`) — works while the ledger is dormant.
3. **Shopify itself, around the sale** (`shopifyOrderAround`): orders created from 2 min before to
   15 min after `sold_at`, looking for `g_order_number` = the Alias id. Shopify's search cannot find
   an attribute, but it can find by creation time. Asked ONCE per order (`shopify_read_at`), only
   for an order the copies do not have, after the grace, at most 40 a pass, paced by `gqlPaced`.
An order is never called "not in Shopify" before step 3 answered. Shopify busy / refused → the
verdict stays `unknown` and the pass stops asking Shopify.

## Verdicts (`goatVerdict`, in this order)
`in_shopify` → `cancelled` (Alias status has CANCEL) → `presell` / `cross` (the order's `listing_id`
is one of ours: `presellListingsByExternal`, `crossListingsByExternal`) → `waiting` (sold under
**30 min** ago, `GRACE_MS`) → `unknown` (Shopify itself not read yet) → by our pairs:
- `goat_only`: a pair of that shoe and size is marked GOAT-only and we hold it, or it left
  (sold / shipped / Probably Sold) no earlier than one day before the sale (`items.updated_at`).
- `no_mark`: we have that shoe and size, no pair is marked. The pairs' stickers and statuses are stored.
- `no_pair`: none.
Pairs are matched with the ledger's own `pairKeys` (any code of a two-code SKU; `original_sku` at
`original_size`; the size NUMBER only). `returned` / `used` pairs and empty shoe boxes never count.
Settled (not looked at again): everything except `waiting`, `unknown`, and `goat_only` / `no_mark` /
`no_pair`, which are checked again from our own tables for 30 days (`RECHECK_DAYS`) — so when a person puts
the mark on, or Shopify gets the order, the row clears by itself, and when the mark is taken off again the row comes back — or until an admin marks it
looked at (`reviewed_*`, note required).

## Worker
`LEDGER_GOAT_CHECK=on|off`; default on in production only; **off in `playwright.config.js`** (off
also refuses "Check now"; unset on a dev machine = no timer, but "Check now" works). Every 15 min:
a short pass (the newest page(s) of Alias orders, back 2 h). The whole 7-day look-back
(`LOOKBACK_DAYS`, about 11 pages, 0.5 s apart) is read on the first pass, every 6 h, and on "Check
now" — that is how a later cancellation is heard. State in `app_settings.ledger_goat_check`
(`lastAt`, `lastDeepAt`, `read`, `checked`, `lastError`). "Check now" starts the pass on the server
and returns at once; the section asks again every 4 s while it runs.

## API (admin only)
`GET /api/order-ledger-goat` → `{ enabled, allowed, state, running, needs, pending, fine (newest 300), counts }`.
`POST { action: 'check' }` · `POST { action: 'reviewed', id, note }`.

## Not done / to confirm with the owner
- Two Alias orders for one GOAT-only pair both read "GOAT-only pair": pairs are not counted
  against orders.
- An Alias SKU with a year suffix ("DD8558 100 26") does not match our "DD8558-100".
- "Recently left" rests on `items.updated_at`, not on the scan-out time.
- The first production run will list about a week of orders; the verdict counts were only seen
  against a local copy of the database from 12-15 (no newer pairs or pre-sell listings in it).


## After Codex QA (2026-12-29, five rounds, PASS)
- `shoeStyleKeys` follows shared codes until nothing is added (no cap), the same union Inventory's Oversold filter uses.
- A settled GOAT order is looked at again when Alias's status crosses into or out of cancelled (`upsertGoatOrders`). An order that is in Shopify stays `in_shopify`.
- One pass at a time across server processes: `claimGoatPass` takes the turn in `app_settings.ledger_goat_lock` with a per-pass token; `beatGoatPass(token)` keeps it alive (every Alias page, every 25 orders), `releaseGoatPass(token)` gives it back. A turn 10 minutes without a beat is taken over.
- The Alias read that hits `MAX_PAGES` with older orders of the window unread says so and is not counted as a full read.
- `goat_order_checks.checked_at`: the longest-waiting unsettled orders are taken first and stamped, so none is starved; the pass state carries `left` and the section says how many still wait.
- The "not checked yet" sentence uses the uncapped totals.
- (Second review, 2026-12-29) A `goat_only` verdict is NOT settled for 30 days either: if the mark is taken off the pair again, the next pass turns the order back into `no_mark`. The GOAT section shows only the newest question's answer (`asked` ref), as the Shopify section does.

## Page-guide QA (2026-12-30 EST)
Both pages have the "?" guide (`page-guide.md`, "Orders to Ship and Order Ledger"; help files
`src/lib/help/ordersToShip.js` and `src/lib/help/orderLedgerPage.js`). Fixed on the way, no schema
change, no change to the matching rules:
- **Order Ledger said "none" for lists it had not read.** "Pairs that could not be matched" showed
  "There are none." while the page was loading or after a failed load, and "Left with no order"
  showed nothing. Both now say "Loading…" / "This list was not loaded."; the red messages have
  "↻ Try again" (page, desk, look-up).
- **"Left with no order" promised too much.** With nothing listed it said "Every pair scanned out in
  the last 30 days was tied to an order." — false before the start and for scans made while matching
  was off. It now says what puts a pair in the list.
- **A `platform_unreadable` line said it "clears by itself when the pair is back in stock".** Only
  `cancelled_after_scan` does that (`sweepLedgerExceptions`); the line now has its own sentence.
- **Red messages.** A failed read of the desk was never cleared by a later good read; a failed
  button shared that message, so a live re-read could wipe it. Now two messages (`deskErr`,
  `actErr` with OK), and after a refused button the lines are read again. Same split on the list:
  a refused cancellation (`saveErr`, OK) is not wiped by the next read, and the list is read again.
- **"Start" pressed after someone else set it** answered with the API's "send replace: true"; the
  page now just shows the started state.
- **"Orders are recorded on the production server only"** was false on production with
  `ORDER_LEDGER=off`; it now says recording is switched off on this server.
- **No Start button where recording is off.** With `enabled: false` and no start, the page says
  recording is switched off on this server and cannot be started here (display only; the API is
  unchanged).
- **Orders to Ship:** a failed READ answered "That could not be saved." (`api/orders-to-ship.js`,
  wording only); the late / "h left" words followed the last data change, not the clock (now a
  one-minute tick); a tracking number no courier is recognised for was not shown at all; and with
  the start set but matching off on the server (`on: false`) the page now says that a scan does not
  take an order off the list.

### Page-guide QA of the two #609 sections (2026-12-30 EST; display only, no rule or server change)
- **A failed “Read Shopify again” was wiped 1.2 s later** by the load that follows it, and a failed
  CSV shared the list's message. Both now have their own red message with OK (`actErr`).
- **A refused “I have looked at this order” / “Check now” was wiped** by the next read (every 4 s
  while a check runs, and on live updates). Now its own message with OK; the list is read again and
  the typed note stays.
- **A failed first read of either section had no way to read again**: “↻ Try again” added; with a
  list on screen the message adds that the list may be out of date.
- **“The newest N are shown.”** under “GOAT orders that are fine” stayed N with one kind picked; it now
  says “n of the newest N are shown.”
