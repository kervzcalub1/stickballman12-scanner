# SHEIN live sync + fix — section **Automatic sync** of the SHEIN page: `/ph/shein?section=live` · `/shein?section=live` (switches + the full check under Advanced, `liveadv=1`)

Built 2026-10-16. Our own Shopify ⇄ SHEIN link, replacing 4seller. Everything goes through
the APIs — no export files, because an export is stale the moment a sale lands on another
channel. Field-level API reference: `docs/shein-api-reference.md` (how to re-pull a page is at
its top). The rules are the export fix's (`docs/context/shein-fix.md`), run per product.

**Shopify is the one stock count every channel sells from.** So:
1. **SHEIN sales → Shopify, at once** (the most important part).
2. **Shopify → SHEIN**: SHEIN shows Shopify's latest number.
3. **Fix every listing**: walk SHEIN one product at a time, fix, read back, next.

## 1. SHEIN sales → Shopify (`api/_lib/shein-orders.js`, table `shein_order_units`)
- **Fast path:** SHEIN's webhook `order-change`. SHEIN's console has ONE callback URL for the
  app — ours is `https://stickballman12.com/api/shein/callback` (approved 2026-10-13; also the
  sign-in return, GET), so `callback.js` hands POSTs to `webhook.js` (`/api/shein/webhook` works
  too). Subscribe the order event ("订单同步通知 / order_push_notice") in the console. An unsigned
  POST (SHEIN's "is this URL alive" check) and any push whose signature doesn't verify get 200
  and are IGNORED (logged) — nothing moves without a valid signature; the minute poll catches
  real orders. The URL is SAVED in SHEIN's console with a trailing dot (`…/callback.`), so both
  routers (`server.mjs`, `vite.config.js`) strip trailing dots; the signature is tried over the
  path as called and without the dot. Signed with the APP
  id + secret over the path, body = form-data `eventData` AES-encrypted with the app secret
  (`sheinOpenWebhook`). It only names the order; we read the order from the API ourselves.
- **Measured 2026-11-07:** 15 of 15 pairs off Shopify within 90 s of SHEIN's release time, typically 65 s, and
  about 1 s after we first saw the order. The wait is SHEIN's: its webhook arrives 64-66 s after release, though
  its order list has shown orders by 30 s. `order_time` is that release (`orderAllocateTime`);
  `buyer_order_time` (`orderTime`) is when the buyer placed it, so `order_time − buyer_order_time` is the part
  we can't touch.
- **New orders, every 10 seconds** (`checkNewOrders`, `sheinNewOrderTick`, `SHEIN_FAST_ORDER_CHECK=off` stops it):
  `order-list` for the last 5 minutes; orders with no pair recorded yet go through `processOrders`. It ignores
  known orders, so cancels and status changes still come from the webhook and the poll, and with nothing new
  it never reaches `actOnUnits` (a failing pair would burn its 8 tries in 80 s). Whichever route sees an order
  first takes the pair off; `due` is only set on insert, and `actOnUnits` runs one pass at a time, so a pair
  can't come off twice.
- **Backstop:** every minute (`shein-worker.js`, production only; `SHEIN_SYNC_WATCH=on|off`)
  `order-list` by update time since the last poll (−10 min overlap; SHEIN windows ≤ 48 h,
  **Beijing time UTC+8** both ways — `toSheinTime`/`fromSheinTime`), then `order-detail`.
- **One unit = one pair = one goodsId.** `due` is decided ONCE at first sight: sold after the
  switch-on (`app_settings.shein_sync.since`), or open (status 1/2/7) at switch-on when the
  person ticked "also take off the ones already sold but not shipped".
- Deduct when due, `stockMode = 3` (ships from our warehouse), exchange tag 1/3, not refunded.
  Put back (+1) when SHEIN cancels/refunds (status 6) or swaps it out (tag 2/4) **before it
  shipped**; after shipping it's a return — the warehouse handles it.
- The Shopify write is `inventoryAdjustQuantities` on "available", **compare-and-set**
  (`changeFromQuantity` = what we just read; `CHANGE_FROM_QUANTITY_STALE` → re-read, up to 4×)
  with `@idempotent(key: shein-<goodsId>-<action>-<attempts>-<try>)`: a resend after a lost
  answer reuses the key (Shopify answers it as the original — never twice); a new key only
  after a DEFINITE refusal. Shopify at 0 → still taken off, note says **OVERSOLD**.
- A unit that fails 8 times (`attempts`) is no longer tried by the minute poll — a SKU Shopify
  doesn't have would otherwise fail every minute forever. It stays in the red "NOT off Shopify"
  count; the admin **Retry the failed ones** button (`manual`) tries those again too and says
  how many went through / still fail. The count leaves out units SHEIN refunded or swapped.
- **Old seller SKU on the order** (the size was relinked after the sale, or Shopify re-made the
  product with new SKUs): Shopify says `missing` → we take it off the SKU `shein_links` relinked
  that SHEIN size to (`decision = 'link'`), noted "via relinked SKU …". Not for a unit that
  already hit 8 tries (a person may have taken it off by hand) — Retry stays as it was.
- A pair taken off resets `attempts` to 0, so a cancel later is put back by the poll even when
  the deduction needed a person's Retry (8+ tries) — it used to be skipped forever.
- Location: `SHOPIFY_SHEIN_LOCATION` (id), else the only one, else the clear leader; a tie is
  refused, never guessed. The store has ONE location (2026-10-16). Location NAMES need
  `read_locations`, which the app lacks — we use ids only.

## 1a. Orders + pick list (SHEIN page → **Orders** section, `?section=orders`; PH + admin; 2026-11-12)
`src/screens/SheinOrders.jsx` reads `GET /api/shein/orders?from&to` (`api/shein/orders.js`,
`listSheinOrderUnits`): every pair in `shein_order_units` sold in the EST range (7/30/90 days, this year)
plus every pair still waiting to go (status 1/2/7, last 60 days). **No SHEIN call per view** — it is what
the sales sync (webhook, 10-second check, minute poll) already recorded, so it is as fresh as that sync
(off = nothing new appears; the section says so). Each pair joins Shopify's copy
(`shopify_listing_variants` by seller SKU → product title, `style`, size).
- **Order state** (`sheinOrderStateOf`, `src/lib/pickList.js`) from SHEIN's own per-pair `newGoodsStatus`,
  live pairs only (exchange tag 1/3, not refunded): any 1 → **New order**; any 2 → **To ship**; any 7 →
  **Waiting for pick-up**; any 8 → Lost in transit; any 9 → Buyer refused it; all 5 → Delivered; else
  **Shipped**; no live pair → **Cancelled / refunded**; every pair `stockMode ≠ 3` → SHEIN ships it.
  Each pair also shows its own word (new order / to ship / shipped / refunded / swapped out …).
- **Size:** Shopify's size for the seller SKU; else **`size_attr`** — the size SHEIN printed on the order
  line (`skuAttribute`, US wording, `sheinSizeAttr`), now stored by `unitsFromOrders` (column added
  2026-11-12; older rows fill in when SHEIN next changes the order). A later read without it never
  wipes it (`COALESCE`).
- **Pick list:** same strip and PDF as eBay (`docs/context/ebay-orders.md` → "Pick list"): tick orders /
  Select awaiting shipment (New order + To ship + pick-up) → **Download pick list** →
  `pick-list-shein-<EST day>.pdf`, one entry per live pair (a refunded or swapped-out pair isn't
  picked). Name = Shopify's product title (SHEIN's own title is long and SEO-shaped), else SHEIN's.

## 1b. SHEIN orders in Shopify (`addOrderToShopify` in `shein-orders.js`, table `shein_shopify_orders`)
Built 2026-11-06. The owner removed the CedCommerce app on purpose; this replaces its order import.
- **The Channel name comes from the app that creates the order.** So orders are written by a
  second Dev Dashboard app, **SHEIN via Stickballman12.com** (`SHEIN_ORDERS_CLIENT_ID/SECRET`,
  `write_orders` only). `sourceName` isn't set: a name there doesn't change the label. Stock and
  variant reads still use the main app. Older orders keep "SHEIN CedCommerce".
- **Stock isn't part of this.** The −1 happens at the sale (section 1); the order is written with
  `inventoryBehaviour: BYPASS`.
- **An order is written when every live pair has SHIPPED** (`sheinOrderState`), not at the sale.
  That means a cancel before shipping never reaches Shopify, and the order goes in with its
  tracking number. `processedAt` is the real sale date, so reports land on the right day. It goes in
  paid, fulfilled and archived, with tag `SHEIN`, a tag equal to the SHEIN order number, and note +
  attributes "Source order id", as CedCommerce's did. Tax is `channelLiable` (SHEIN pays it). No
  customer or address: SHEIN only gives us the region. No emails to anyone.
- **Why fulfilled at creation:** `write_orders` can't fulfil an existing order; that needs
  `write_merchant_managed_fulfillment_orders`. A refund AFTER shipping is a return and leaves the
  Shopify order as it is (CedCommerce did the same).
- **Never two orders.** `claimSheinShopifyOrder` is atomic, so a click and the worker can't both
  write. Every attempt looks for the tag in Shopify first. A lost answer (network, 5xx) leaves the row
  `creating`, unclaimable for 5 minutes, then the search finds the order instead of writing again. A
  definite refusal = `failed`; the worker tries 8 times, then it waits for **Try again**.
- **Price = `sellerCurrencyPrice` − coupon − promotion**, the start of SHEIN's income formula. Not
  `sellerCurrencyDiscountPrice`: that's the buyer's total WITH tax (checked on 4 real orders).
- A SKU Shopify no longer has goes in by SKU + title (the sale stays on record); a SKU two variants
  share stops the order; no price, $0 or a non-USD order is refused rather than written wrong.
- **Switch:** "Turn on SHEIN orders in Shopify" on the panel (`shopify_orders_on`, admin or Connect
  integrations) covers orders sold since then, on the minute tick. **Future orders only (owner's
  call, 2026-11-06):** a past order would confuse people, so the first switch-on date is the line, on
  the page and in the endpoint. **Add to Shopify / Try again** on a row is for orders after that line.
  Only production writes (dev shares the store).

### Orders at the sale (the DPL way), switch "Write orders at the sale", off by default
How DPL's eBay orders work (checked on 5 orders + II's API log, 2026-11-06): the order claims the pair
at the sale (Shopify's own row: available −1, committed +1); Shopify's `orders/updated` webhook reaches
II, which updates its own count and overwrites Shopify (`inventorySetQuantities`, no compare) only if
the two differ. II can't see our `inventoryAdjustQuantities` −1, so with an order only at shipping, any
other order on that size in between makes II erase our −1. Hence, with this switch on:
- `actOnUnits` first writes the order of each due unit (`ordersAtSaleStep`), open, with
  `DECREMENT_IGNORING_POLICY`, and marks its units off Shopify. **Anything that didn't work still gets
  the old −1 below it**, so a failed order never leaves a pair on sale; that order goes in at shipping
  without claiming. A row left `creating` (lost answer) holds its pairs back up to 5 minutes.
- It claims only if no pair of the order is off yet and every SKU has a variant.
- `fulfilShippedOrders` fulfils it with the tracking when every live pair has shipped, then archives
  it. Needs `write_merchant_managed_fulfillment_orders` on the app.
- Cancel before shipping: every pair → `orderCancel` with restock. One pair of several, or a swap → red
  for a person (the order still holds it; a +1 from us would count it twice).
- **4Seller must stop touching SHEIN stock.** It reserves −1 at the sale and corrects at shipping, on
  top of ours. II's overwrite after an order hides this; with no order, one sale took 2 pairs off.

## 2. Shopify → SHEIN (`api/shopify/webhook.js`, `pushSkus` in `shein-live.js`)
Admin turns it on → we register Shopify's `INVENTORY_LEVELS_UPDATE` webhook to
`<APP_URL or host>/api/shopify/webhook` (HMAC over the RAW body; any of `SHOPIFY_WEBHOOK_SECRET`, `SHOPIFY_SECRET_KEY`, `SHOPIFY_CLIENT_SECRET` passes;
`server.mjs` keeps `req.rawBody` for that path). The SKU is queued (1.5 s coalesce) and every
SHEIN product carrying it (from the LAST WALK's log, so one walk must have run) gets the
per-product step, **stock only**. While a walk is running, changes are HELD and pushed
30 s after it ends (they used to be dropped, which left a product the walk had passed stale
for up to 3 h). The queue is also kept in table **`shein_push_queue`** (not live) until
pushed, so a deploy/restart replays it on the worker's start (`resumePushes`). Backstop: when
push is on, a stock-only walk every 3 h — and **at once after a restart cut a walk off**
(`walkDue`: status `interrupted`, once in a row, so a walk that kills the process can't loop).
No echo loop: our own Shopify deduction changes nothing on SHEIN (see the math below).
**SHEIN Listings Phase 2 hooks (2026-10-27, `docs/context/shein-listings.md` → Phase 2):** "the last
walk's log" (`sheinLastWalkFacts`) also includes the sizes SHEIN Listings ADDED (`shein_listing_variants`
`match 'published'`) that no walk has seen yet; `pushSpus([spu])` is the same stock-only step for one
SHEIN product (run once when SHEIN approves added sizes; same switches as a push); and the walk
**skips an SPU whose listing edit is being sent**, and for one SHEIN is **reviewing** a full walk only
sets stock (no seller-SKU edit — one partialEdit per product at a time). No listing items → no change.
The same URL also takes Shopify's `products/create|update|delete` for SHEIN Listings
(`docs/context/shein-listings.md`); the handler branches on `x-shopify-topic`, and the
`inventory_levels/update` path is unchanged (pinned in `e2e/shein-listings.spec.js`).

## 3. Fix every listing (`api/_lib/shein-live.js`, `src/lib/sheinLive.js`)
Modes: **dry** (decide + log, write nothing) · **stock** · **full** (stock + seller SKUs).
1. Warehouses (`msc/warehouse/list`): stock goes to the US-default merchant warehouse (type 1).
2. Shopify catalogue read once (only to FIND products), every SHEIN SPU (`product/query`).
3. Pass 1, read-only: `spu-info` + `stock-query` for every product → who OWNS a seller SKU
   that several SHEIN sizes carry (the right-size one, else first seen) — store-wide.
4. Pass 2, per product: fresh `spu-info` + stock → the Shopify products it points at read
   **live** (`shopifyProductsLive`; a SKU the catalogue lacks is looked up by itself) →
   `planProduct` (= `checkRows` + `buildFix` + store-wide duplicates) → AI only for dead SKUs
   no rule placed (verified by `verifyAiLink`) → write → read back → `shein_live_items`.

**Stock math.** `sellable = Shopify available − SHEIN sales not yet off Shopify` (sales sync
ON: from `shein_order_units`; OFF: what SHEIN holds, locked + temp-locked). SHEIN's v2 write
(`stock/change-inventory/v2`, `invType VI`, `OVERWRITE`, idempotency key) sets the **TOTAL**
= sellable + what SHEIN already holds for open orders. The old `gsp/goods/change-inventory`
is retired 2026-12-31 — don't use it. A size stopped on SHEIN (`mallState 2`) isn't written.

**Read back.** Only the sizes we wrote are read back (an unwritten size isn't in SHEIN's answer).
SHEIN can accept a write with no refusal yet still show the old number (run 6, 2026-10-22: 268
sizes "set to 0" read back unchanged), so a size still wrong is re-read after 3 s, written once
more (new key) and re-read after 5 s and 10 s (`IO.readBackWaits`) before it counts as a
**mismatch** ("SHEIN still shows the old stock" tile, separate from "refused by SHEIN").

**Seller SKUs (full mode)** via `goods/product/partialEdit` (spu + skc + sku_code +
supplier_sku). SHEIN reviews every edit, refuses edits while a review is open
(`query-document-state` 1/5 → skipped, next walk), and seller SKUs are unique store-wide
(`check-supplierSku-repeated`). Written only when: a rule proved it (swap / same style + size),
a person confirmed it (Match sizes), or a verified AI match ≥ **0.8** (`AI_WRITE_MIN`; shown
at 0.6). Never onto a SKU another SHEIN product uses, or one a size already sells correctly.
A size losing its SKU to a swap gets `<sku>-off` (parked, 0, saved as `delist`). Every edit
is saved to `shein_links`, so the size stays 0 until SHEIN shows the new SKU, then sells.
**A move inside one product takes two edits (`twoStepMoves`, 2026-11-06).** SHEIN refuses a seller SKU
while another size of the product still shows it, even when the same edit moves it away ("Duplicate
seller SKU": 29 sizes on 9 shoes, live run). Step 1 moves every size off a wanted SKU; a size that also
waits for one is parked with its real SKU saved as its link (`finalSku`), so a swap or a chain of any
length is still two edits. The sizes waiting read "step 2 of 2" and stay at 0. Step 2 needs SHEIN's
approval first, then another **Fix stock + seller SKUs**: the 3-hourly walk is stock only, nothing sends
it by itself. Two-step is proven by tests against a fake only until a real shoe has gone through both.
A SHEIN size itself can't be changed by API (sale attributes are fixed) — wrong sizes are
relinked or zeroed; **sizes to add** stay a person's job (new SKU via partialEdit, untested).

## 4. Delist / re-list / delete whole shoes (`stepShelf` in `shein-live.js`, rules `shelfPlan`)
One SHEIN **SKC** = one shoe (a colour, all its sizes). After each product's stock step, per SKC
(the owner's rule, 2026-10-23):
- **Every size at 0** (nothing Shopify can sell for it: 0 units, dead or wrong links) and on the
  shelf → **delist** it on the sites it's on (`goods/modify-skc-shelf`, state 2). Reversible.
  One size with stock keeps the whole shoe up.
- **Stock back** on a shoe **we** delisted → **list it again** on the same sites. A shoe a
  person delisted is never re-listed by us; one listed again by hand is just noted (`listed`).
- **Every size's seller SKU gone from Shopify** (all `no_shopify`, no relink found) and already
  off the shelf everywhere → **ask SHEIN to delete it**: `goods/check-deletable` (seller allowed,
  ≤500 SKCs a day) → `DELETE goods/delete/{skc}` (signed path includes the SKC) → SHEIN
  reviews; `goods-delete-logs/search` on later walks reads the answer. SHEIN refuses one with
  an order in the last year → `delete_refused`, stays delisted, never asked again. A shoe at 0
  that still exists on Shopify is **never deleted** (it may be restocked). Nor is one whose
  seller SKUs are all gone but whose **style code Shopify still sells** under new SKUs (a
  re-made product, e.g. Adistar XLG KJ7895): it is delisted at 0 and marked `relink` — fix it
  on Match sizes; its sizes stay "need a person", not "shoe gone".
- SHEIN allows one shelf change per SKC + site per **20 minutes** (`SHELF_GAP_MS`) → `wait`.
- Delete runs on a walk only; a single Shopify push (stock mode) can delist / re-list.
- Dry run says what it would do. Table **`shein_skc_shelf`** (skc, state, sites, shelf_at,
  apply_no). The sizes of a gone shoe that is off the shelf get reason **`gone`** ("shoe gone")
  and no longer count as "need a person". Run tiles: shoes delisted / listed again / sent to
  delete / deleted / delete refused / didn't go through.

## 5. One shoe (SHEIN Listings → Details → "Fix SHEIN sizes"; `startShoe` in `shein-live.js`)
The walk's own `stepProduct` for ONE SHEIN product, without the store-wide scan (seconds, not the
whole store). Built 2026-10-28: a wrong-link "Match sizes" used to send a person to the check page,
where the only button was the full dry run.
- The drawer (`src/components/SheinShoeFix.jsx`) lists the product's SHEIN sizes; per size a person
  picks the SAME-size Shopify SKU it should carry, or "Take this size off SHEIN" → `shein_links`
  (`POST /api/shein/links`, which now recounts SHEIN Listings at once — DB only).
- `POST /api/shein/live { action:'shoe', spu, mode:'dry'|'full', productId }` — dry = PH; full
  (seller SKUs + stock, read back) = admin or Connect integrations. The drawer enables Fix only after
  a done dry run of that SPU < 30 min old and newer than the last Match-sizes save.
  `GET ?shoe=<SPU>` → its latest one-shoe run + items + that SPU's decisions.
- A server job: a `shein_live_runs` row, mode `shoe:dry` | `shoe:full`, the SPU in `current`. NOT a
  walk: `latestSheinLiveRun` skips `shoe:%` (the panel and the worker's 3-h re-walk clock); one shoe at
  a time per process; refused while a walk runs, and a walk is refused while a shoe runs. Items
  `source = 'shoe'`, which `sheinLastWalkFacts` / `sheinLastWalkStock` count as the newest picture.
- Store-wide facts (who else carries a SKU) come from the last walk's log (`factsCtx`, as a Shopify
  push); `sheinSellerSkusTaken` is still asked live before any edit. No catalogue: the Shopify product
  SHEIN Listings matched (`productIds`) and any person-linked SKU are read live.
- **Same style, no catalogue (2026-10-28):** the step also reads the Shopify products of the shoe's
  style code from SHEIN Listings' copy of Shopify (`listingProductIdsForStyle`: `style` or the title,
  ≤ 10). Before, a shoe re-made under new SKUs (AL8 Women's) read as "gone": its dead sizes were never
  relinked and the dry run said "would ask SHEIN to DELETE". Only the walk ever deleted; now a one-shoe
  run says so instead ("… Fix this shoe never does").
- Its seller-SKU edit carries the SHEIN details the product now lacks (`editAttrs`, see
  `shein-listings.md`); none set for a required one → the edit waits, stock still goes.
- `parkDelisted` (one shoe only): a size taken off whose seller SKU Shopify still has gets it renamed
  `<sku>-off`, so the right SHEIN size can carry it ("Add missing sizes"). The full walk is unchanged.
- A SHEIN Listings send of the product in flight → stock only (`walkModeFor`). After the step, SHEIN
  Listings re-reads that SPU (`refreshListingSpu`: spu-info + searchProduct + document state) and
  recomputes.

## Endpoint / page
`GET/POST /api/shein/live` (PH + admin; the two sync switches are admin-only). Panel
`src/screens/SheinLivePanel.jsx`, shown above the export upload when SHEIN is connected.
Live via `useLive` on `shein_live_runs`, `shein_live_items`, `shein_order_units`, `app_settings`.
A run whose process died is marked `interrupted` (no update for 3 min).

## History is kept 7 days (2026-11-24)
`shein_live_items` grows ~32k rows / 11 MB a day and had no prune; with `shein_api_log` it filled
prod's 1 GB volume. `pruneSheinLiveItems(7)` now runs once per EST day (the SHEIN Listings tick,
beside the API-log prune). It deletes rows older than 7 days **except the newest walk/shoe row of
each SHEIN SKU**, whatever its age — `sheinLastWalkFacts` / `sheinLastWalkStock` read exactly
those. So the items of a run older than a week are gone (its `shein_live_runs` row stays).
The page's live list carries the run's first 3,000 sizes (`itemsTotal` = the real count; the page
says when it's showing fewer). **This run (CSV)** fetches EVERY row (`GET ?run=<id>&all=1`) — a full
run is 4,000+ sizes, and the CSV used to stop at 3,000.

## Go-live order
1. In SHEIN's console → Webhook Setting: subscribe the ORDER event (the callback URL
   `/api/shein/callback` is already approved and now takes webhooks).
2. Turn on **SHEIN sales → Shopify** (tick "already sold, not shipped" unless someone took
   those off Shopify by hand).
3. **Dry run** → read "Needs a person" / "Changed".
4. Pause 4seller's SHEIN sync. **Fix stock** (then **Fix stock + seller SKUs**).
5. Turn on **Shopify → SHEIN**.

Tests: `e2e/shein-live.spec.js` (rules, one product end to end with fake SHEIN + Shopify,
the sales → Shopify write incl. a sale elsewhere in between, both webhooks' signatures, the page).

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`docs/context/page-guide.md` → SHEIN). Fixed:
- **"Fix stock" and "Fix stock + SKUs" did not say they delist and delete.** The line under the modes
  named stock (and SKUs) only, while both modes also delist a shoe whose every size is at 0, re-list
  one we delisted, and ask SHEIN to delete a delisted shoe gone from Shopify (`stepShelf`). The line
  now says so for both (`SHELF_NOTE` in `SheinLivePanel.jsx`).
- **A failed step could show nothing.** The red message sits inside "Advanced". With it folded
  (sales sync on, no run), a refused "Retry the failed ones" or "Add to Shopify" left the screen
  unchanged. "Advanced" now opens while a red message is shown.
- **Automatic sync, first read failed:** the reason was printed in grey where "Loading…" goes, with no
  way to read again. It is red now, with "↻ Try again".
- **"Turn on Shopify → SHEIN" asked for a tick that was not on screen.** The box "4seller’s SHEIN sync
  is paused" was drawn only with a fix mode picked; on "Preview" the button stayed grey with nothing
  to tick. The box is also shown (to an account with the switches) while that switch is off, and the
  button's hint now quotes the box's real label.
- **Orders, first read failed:** under the red message the list said "No SHEIN orders recorded in this
  period." It now says "The orders were not loaded.", and the red message carries "↻ Try again" (it
  also says when the list under it is from an earlier read).
Not changed, on purpose: any PH account can start "Fix stock" / "Fix stock + SKUs" (the server's
`start` has no privilege check, unlike the switches) — the guide says so truthfully; whether that
should need the privilege is the owner's call.
