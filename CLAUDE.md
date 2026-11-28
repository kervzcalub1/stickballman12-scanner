# Stickballman12 · Inventory — Project Context

**Read this file first, then open ONLY the context chunk(s) for the feature you're
touching** (under `docs/context/`). The chunks keep deep detail out of every
session — don't read the whole codebase up front.

**Shared rules for every coding agent are in `AGENTS.md`** (conventions, checks, security
review, definition of done) — imported here so they are always loaded:

@AGENTS.md

## What it is
React (Vite) SPA + Express + PostgreSQL for a shoe-inventory team. Sign in
(admin-approved accounts), scan a barcode (UPC) / enter a SKU / scan a VIN, then
receive, buy in-store, shelve, rescale, list to stores, and mark sold/shipped. **V5 reality:
local/managed Postgres via `pg` (no Google Sheets), runs on Express (`npm start`),
deployed on Railway.** Older notes in `version-4.md`/`DEPLOYMENT.md` may predate this.

## Stack (one line)
React 18 + Vite — UI split into `src/screens/*` (one per page), shared
`src/components/common.jsx`, pure helpers in `src/lib/*` + `src/hooks.js`;
`src/App.jsx` is just the shell/router. Node handlers in `api/**/*.js` served by
`server.mjs` (Express) + Vite dev middleware; Postgres via the `sql` shim in
`api/_lib/db.js`. Details → `docs/context/architecture.md`.

## Commands
```
npm run dev   # localhost:5173 (app + /api)      npm run build  # -> dist/
npm start     # node server.mjs (prod)           npm run db:setup  # migrate (idempotent)
npm run db:reset  # wipe inventory, KEEP accounts (destructive)
npm run db:go-live  # beta→prod reset: inventory + PO side, KEEP accounts/photos/locations
npm run sop:shots # re-capture the SOP screenshots (needs dev on :5189 + local data)
npm run mobile    # test on a real phone: plain LAN URL, no camera — architecture.md
npm run mobile:https   # HTTPS on the LAN IP (camera works; trust the CA on the phone once)
npm run mobile:ca      # serve just the CA cert on :8081 for the phone to install
npm run mobile:tunnel  # public HTTPS URL (camera works; publishes the app while it runs)
```
Admin login: username `admin`, password `ADMIN_PASSWORD` (.env).

## Context map — open what you need
| Area | File |
|---|---|
| Stack, server, routing, App.jsx component map, conventions | `docs/context/architecture.md` |
| DB tables/columns, db.js functions, shim gotchas | `docs/context/data-model.md` |
| Login/signup, roles, sessions, security/throttling | `docs/context/auth-roles.md` |
| Receiving wizard, VINs, batches, intake; **GS received as men's** (`items.original_sku/size`) | `docs/context/receiving.md` |
| Pre-printed 1ID stickers (`SBM-R-…` roll stock, printer-free intake) | `docs/context/vin-stock.md` |
| In-Store buying + In-Store Listing (kind='instore', PH-excluded, manual store listing) | `docs/context/in-store.md` |
| Payout Calculator: store cost stack → Alias/StockX payout, profit, ROI, buy call, **supplier presets**; **best platform per size** (calculator, PH grid, Platform Profit report, **New Inventory chip + `platform_quotes` price cache**); **PO shelf price → landed cost** | `docs/context/payout-calculator.md` |
| **eBay Reprice** (PH): revise-price CSV + inventory report → cut listings above market + markup (default 12 %), never up; strict Alias pricing endpoint, verify-gated download | `docs/context/ebay-reprice.md` |
| **eBay Listings** (PH, READ-ONLY): connect the seller account once (OAuth, refresh token encrypted), pull every live listing + size into `ebay_listings`, next to our stock; DPL still owns eBay. Phase 1 of `docs/listings-hub-plan.md` | `docs/context/ebay-listings.md` |
| **DPL** (the Shopify ↔ eBay app, not our code): links by SKU only, Shopify → eBay products/price/stock, eBay → Shopify orders; **`Sync Price Changes` ON overwrites our eBay reprices (measured 2026-11-08: 810 of 1,597)**; Not Synced orders; where each setting lives | `docs/context/dpl.md` |
| **eBay Sync** (eBay page → **Sync** tab, `?tab=sync`): our own DPL for LISTINGS only (stock, price, content, new listings, ending); **orders stay with DPL, owner's call**. Per-part switches Off / Test / Live, default Test = records only, kill switch, blast limit; never overwrites repriced or locked prices; `VerifyAddFixedPriceItem` dry runs; no new pages | `docs/context/ebay-sync.md`, plan `docs/ebay-sync-plan.md` |
| **eBay Reprice via API** (eBay Listings → Reprice tab): pick sizes / all → market + markup (default 12 %) straight to eBay (`ReviseInventoryStatus`, price only), Both ways / **Only raise** / Only lower; **🔒 Keep price locks** a listing out of every run (`ebay_price_locks`, server-enforced); `ebay_price_edits` log | `docs/context/ebay-api-reprice.md` |
| **eBay Orders + Sales report** (eBay page; admins at `/ebay`): every order — buyer, shoe/SKU/size/photo, tracking (17TRACK), **late / ship-today flags**; sync every 30 min (prod); **sales report / statement for any period (YTD default) + CSVs**, admin only; **tick orders → Download pick list (4 x 6 in thermal PDF, one pair per entry, max 4 a page; `src/lib/pickList.js`)** | `docs/context/ebay-orders.md` |
| **eBay Coupons** (eBay Listings → Coupons tab): coded coupons, $ off each item on picked listings, N uses per buyer (default 1); needs `sell.marketing` (Connect eBay again) | `docs/context/ebay-coupons.md` |
| **SHEIN page, section Prices** (PH `/ph/shein?section=reprice`, admin `/shein?section=reprice`; was SHEIN Reprice): SHEIN Export Products .xlsx → market + markup (default 15 %, **rounded UP**), never up → SHEIN's own Edit+Price template filled from row 4 (built in, byte-for-byte), verify-gated | `docs/context/shein-reprice.md` |
| **Temu Reprice** (PH `/ph/temu-reprice`): Temu's pricing-opportunity .xlsx + inventory report → **Accept** where Temu's recommended price ≥ market + markup (default 15 %), **New proposal** at market + markup where it is under, never raised; the same file filled, verify-gated | `docs/context/temu-reprice.md` |
| **SHEIN page, section Fix problems** (`?section=check`; was SHEIN ↔ Shopify check): SHEIN export vs live Shopify by seller SKU — wrong size / age group, more stock on SHEIN, SKU gone from Shopify; fix-list CSV; read-only. Groundwork for the SHEIN API sync (replaces 4seller) | `docs/context/shein-check.md` |
| **SHEIN listing fix** (tabs in Fix problems, `?chk=match|fix`; **Match sizes** = search a shoe, pick the same-size Shopify SKU per SHEIN size, saved in `shein_links`; SHEIN API client ready, waiting for `SHEIN_APP_ID/SECRET`): hard-coded rules → SHEIN stock = same-size Shopify stock − unshipped SHEIN orders; wrong/swapped/dead links → 0 + the exact seller-SKU change; sizes to add; fills SHEIN's inventory template (verified); **AI helper (gpt-5.5) only suggests relinks, rules verify** | `docs/context/shein-fix.md` |
| **SHEIN live sync + fix** (section Automatic sync, `?section=live`; switches + full check under Advanced): **SHEIN sale → Shopify −1 within seconds** (webhook + 1-min poll, per goodsId, compare-and-set + idempotent), **shipped SHEIN order → Shopify order under its own app, Channel "SHEIN via Stickballman12.com", replaces CedCommerce** (`shein_shopify_orders`), Shopify stock → SHEIN (Shopify webhook), **walk every SHEIN product one at a time** (live Shopify read → rules → write → read back; dry / stock / full); **a shoe with every size at 0 is delisted (re-listed when stock is back), one whose SKUs are all gone from Shopify is deleted** (`shein_skc_shelf`); `shein_order_units`, `shein_live_runs/items`; **Orders section (`?section=orders`): SHEIN's order state in words + the same pick-list download**; API ref `docs/shein-api-reference.md` | `docs/context/shein-live-fix.md` |
| **SHEIN: the ONE page** (PH `/ph/shein`, admin `/shein`; `src/screens/Shein.jsx`, sections in `?section=`: Today · Shoes on SHEIN · Fix problems · Prices · Automatic sync; **every word in `src/lib/sheinWords.js`**, glossary in the doc; old `/shein-listings`, `/shein-check`, `/ph/shein-reprice` still land right). **Section Shoes on SHEIN** (was SHEIN Listings; live: read-only dashboard + add sizes / update prices & sizes / publish / photos / model — each a preview → Run (admin / Connect integrations) → SHEIN review): every Shopify shoe → its sizes with one status each (Synced · Not on SHEIN · Needs update · In review · Blocked · Error · Not in Shopify · Not listing) + the blocker and its fix; **tiles = whole shoes (`?any=1` = a size in it), every filter a chip with ✕ + Clear all, the reason filter only on Blocked / Error, a "Rejected" tab (SHEIN's reason + the button that resends), answers next to the button** (2026-11-17); Re-read = server snapshot job (resumable); **Ask SHEIN** probe (custom sizes allowed per category); Sizes tab confirms custom spellings (DB only); **per shoe: category + Product Model typed while fixing** (also before Publish again); **Product Model read from the shoe's TITLE when sure (`src/lib/sheinModel.js`), typed wins, never a Setup default (Setup refuses a typed detail)**; **Fix the Product Model of live shoes** (op `model`, strip on Products → preview → admin confirms; needs db:setup); **Choose photos: leave a photo out before publishing** (`photo_skip`, bulk “leave out the cover”) **+ Replace SHEIN photos on a LIVE shoe** (op `photos`, one partialEdit → review; a photo rejection blocks every later edit); Shopify products/* webhooks; engine `src/lib/sheinListings.js`; plan `docs/shein-listings-plan.md` | `docs/context/shein-listings.md` |
| **StockX Listings + Reprice** (PH `/ph/stockx-listings`, admin `/stockx-listings`): pull our ~1,750 **Direct** asks + the market per size (Standard / Direct / Flex lowest ask, bid) → filter (over Standard ≥ %, listed ≥ days) → bulk **match the Standard lowest ask**, never under the $5 floor, only lower; 🔒 locks; server re-plans every price; queued + sent by `stockx-reprice-worker.js` (`STOCKX_REPRICE_WORKER=off` in tests — one StockX account); **daily AUTOMATIC update** (`stockx-daily-worker.js`, prod only, 9:00 EST: pull → record `stockx_daily` → lower by the rules when the admin switch `stockx_auto.on` is ON → Telegram summary); **no cost on file → a cut ≤ 30 % goes, a bigger one waits for a person**; taught per size in `stockx_teach` (✓ OK big cut · Lowest price) | `docs/context/stockx-reprice.md` |
| **POIZON Orders** (PH `/ph/poizon`, admin `/poizon`; READ-ONLY): POIZON sales = Shopify orders made by the "POIZON" app; **Shopify can't search by app**, so a sync (every 10 min, prod) reads changed orders and keeps POIZON's in `poizon_orders`; to ship / shipped / cancelled + the 4 × 6 pick list | `docs/context/poizon-orders.md` |
| **POIZON Reprice** (POIZON page → Prices): Smart Listing export .xlsx + inventory report (SKU = POIZON Barcode) → market + markup (default 15 %, **rounded UP**), never up → POIZON's own Price & Inventory template (built in) filled from row 3 with SPU ID · SKU ID · price · `Manual update`, verify-gated; Orders + Prices are two sections of one page | `docs/context/poizon-reprice.md` |
| **KicksCrew** (`/kickscrew`, `/ph/kickscrew`): our KicksCrew listings (official Seller API, `x-api-key`, re-read every 30 min) vs live Shopify by style code + US size — **oversell check**, Not on KicksCrew / not in their catalogue, CSV; **tick → Preview** shows what would be listed; **Send is built but switched OFF** (`KC_SEND=on`, not set — pending QA); `kc_listings`, `kc_catalog`, `kc_submissions` | `docs/context/kickscrew.md` |
| **Shopify Listings** (PH): **kept fresh by the SERVER** (`shopify_listing_variants` copy: full re-read every 30 min + each Shopify webhook re-reads that product; market prices for in-stock sizes in `listing_market_prices`, `LISTINGS_WATCH`; eBay Listings pulled every 30 min, SHEIN re-read every 30 min) — every Shopify listing as a searchable table — reprice to market + markup (both ways), edit price / compare-at / title / status, save live (**needs `write_products`**); re-read before write, `shopify_listing_edits` audit | `docs/context/shopify-listings.md` |
| The app-wide advisor: floating button, screen context, its nine read-only tools | `docs/context/advisor.md` |
| Shopify: the all-channel sales + inventory feed (`api/_lib/shopify.js`) | `docs/context/shopify.md` |
| Existing Stock: counting old stock in shelf-by-shelf (kind='existing', PH-excluded) | `docs/context/existing-stock.md` |
| Inventory browse, SKU-merge, bulk status, labels, **My Scans = each person's received pairs (Received tab, default) + Stock Check scans/counts**, **removing pairs + Deleted archive**, **🛍 Check Shopify (live: what Shopify holds per size)**, **Stock Check** (`/stock-check`: scan a box → size + Shopify's for-sale count, scan a VIN → in inventory or not; count a size vs Shopify, **server-owned count**, VIN-only mode; every scan recorded); My Scans (`/my-scans`, PH `/ph/my-scans`): **every staff account sees everyone's, never suppliers; PH without the PH-excluded kinds**; CSV + PDF | `docs/context/inventory.md` |
| Costs: **per-shoe cost at receiving** (typed → PO line → batch default), the Costs page backfill, Inventory ✎, blank-vs-$0; **Cost lookup tab** (search a SKU → every supplier PO + online order line with the actual cost ea, by-size summary, CSV) ; **From emails tab: the price PAID read out of the stores' emails** (tracking # → shipping email → order → confirmation; per-store readers, preview then Apply) | `docs/context/costs.md` |
| PH report/grid, SKU-merge, edit locks, sync flags, badges | `docs/context/ph-report.md` |
| Rescale: restock worklist + request/audit (reported vs actual) | `docs/context/rescale.md` |
| Pre-sell: shipments sold before they landed (held out of listing, then released) | `docs/context/pre-sell.md` |
| **Waitlist** (New Inventory ⏸ tab): hold a losing size off listing until a date (1 month default), back by itself + Telegram; **daily Excel report** at 18:00 EST (`src/lib/xlsx.js`) (`waitlist-worker`, prod only) | `docs/context/waitlist.md` |
| **Pre-sell Listings**: scan/SKU → list straight to Alias + StockX (no inventory, no Shopify); own stock (sales deduct, oversell guard), StockX async ops + sales watcher (`PRESELL_WATCH`), Telegram sale posts (**net = payout − cost**); **✎ cost & shipment (supplier, PO, many tracking #s) after listing; date-filtered PDF/CSV reports**; **📦 by box: a size's tracking #s derived from what each PO label holds (supplier's per-box list, else `presell_box_lines` grid / "?" count unknown), Make a PO for this buy**; PO link shows on Inbound; **🕘 History** tab (every time pairs were entered: when, who, shoes, sizes; `presell_entries`, older ones rebuilt from listings); **PO guard**: can't pre-list more than the order lists, sold-but-never-arrived = at risk once it lands (`presell_stock_po`); **⚔ market competition** + 🔒 price lock (undercut $1 / match, $5 floor, follows up, 2-h re-base; puts back outside reprices; posts to PRICE_ALERT_CHAT_ID) | `docs/context/presell-listings.md` |
| **Pre-sell Fulfilment** (Pre-sell Listings → 📦 Fulfill): both platforms make the UPS label AT the sale; read each order back (status, label, tracking, **ship-by**) until it ships, where-is-the-pair, printable **pick list** PDF/CSV; **monitoring only — nothing is sent to a marketplace**; the warehouse's side is ticked here (**label printed / packed**, who + when; a labels-PDF download stamps printed); `DONOTSHIP` = cancelled; old 404 sales → "Can't be read"; **Both / Alias / StockX switch + one labels PDF per platform (all on screen or only the ticked orders; merged on the server, `presell-listings/labels`)** | `docs/context/presell-fulfillment.md` |
| **Alias Cross-Listing** (`/alias-cross`, `/ph/alias-cross`): search Alias by NAME → tick the SKUs that are the same shoe (photos) → per size: pairs, cost, a price per SKU → listed under EVERY SKU; **a sale on one SKU takes one listing down on each of the others** (`cross_pool`: one count per group + size); own Telegram chat set on the page (`app_settings.cross_listing_chat_id`); **⚔ Compete tab** = pre-sell's price compete per size × SKU (each SKU its own market; `cross-compete.js`, 🔒 lock OFF by default) | `docs/context/alias-cross-listing.md` |
| `/no-box` = two cards: **Box swap** (inbound's 3rd box answer → `box_swap`, no sticker, never PH; later scan UPC → VIN sticker) + **Print box labels** (No Box queue, Box-found, UPC box labels); Box Labels tool (`/box-labels`) | `docs/context/no-box.md` |
| Shelf locations: put-away/shelve, locate, Locations page, labels, seed | `docs/context/locations.md` |
| Status keys, transitions, sold/shipped cascade | `docs/context/statuses.md` |
| Purchase Orders: supplier scan-out, PO/label schema, `supplier` role, **shoes vs empty-shoe-box orders**; **📋 Paste a list** (`SKU` + `size x qty` lines, many shoes → `po/scan-bulk`; prices read per SKU or per size, a bare number never; **📄 Upload a CSV/xlsx** in the same window, `src/lib/poCsv.js`); **store orders** (one supplier, many stores: list by store = the invoice, boxes per store, supplier strip-list `po-supplier-view.js`; **two receipts per order: purchase (store) + drop-off (courier), two lanes, ⇄ Move between them** (`po_dropoff_receipts.kind`); **every received box tied to its label = its store** (`batch_boxes.po_box_id`, one shared matcher, alphanumeric tracking); **Kevin's audit** per store (`po/audit`, `getPoStoreVariance`, landed, charges/receipts read twice, Mark audited = `audit_po` privilege); plan `docs/store-orders-plan.md`); **🗑 Deleted POs** archive (`deleted_pos`: who/when/why + full snapshot, Restore) ; **wrong size/box on the manifest (T-1286): same shoe in another size = `size_diff`, not a discrepancy, order still reconciles; By box says "came in a different box"** | `docs/context/purchase-orders.md` |
| Empty shoe boxes end to end: order → declare → receive → shelve → put on a pair | `docs/context/empty-boxes.md` |
| Buying requests (was "gift-card buying"): request → approve → cards → receipt → audit → reconciled; **gift card merchant picked from a fixed list** (Nike · Foot Locker/Champs · Adidas · Finish Line/JD · Dick's; `buy_carts.gc_merchant`, `src/lib/giftCardMerchants.js`); **`users.privileges`**; **Telegram approval cards, direct to the Bot API**; **paste `SKU` / `Sizes 8-12 $50` → review → ONE card per shoe, approved by replying `size x qty`** (`telegram_group_cards`); **Premium shoe + proposed tip per SKU** (`tip ok` / `tip no` / `tip 5` reply, `cart/tip`); **Nov floor feedback: Change a decision, market sales per size (Alias recent sales, approver-only), full box, buyer edits a pending pair, ✕ Not buying an approved pair (`skipped`)**; **Change qty after the cards are out (`cart/line-qty`, funded only; short → ask the desk or "Don't ask now" = `cards_not_asked`, later `cart/ask-cards`)** | `docs/context/buy-cart.md` |
| **Buy Log** (`/buy-log`, `/ph/buy-log`, supplier portal): a supplier's own record of buys from a store with NO receipt (Joey's Nike store, paid up front) — SKU, pairs, cost (size optional), **payment log** (staff only), linked POs → **ordered vs shipped vs received**; Excel / CSV; supplier privilege **`log_buys`** | `docs/context/buy-log.md` |
| **Email receipts**: **"Check mailboxes" button** → Make fetches mail since the last check → `POST /api/receipts/ingest-raw` (parsed on OUR server) → `email_receipts`; **trial: our server reads one mailbox over IMAP, read-only, and compares with Make (`mail-fetch.js`, `/api/receipts/mail-trial`, `MAIL_TRIAL_*`)**; buyer by registered purchase email (`user_purchase_emails`), store location, Receipts page | `docs/context/receipts.md` |
| **Expected This Week** (`/expected`, PH `/ph/expected`): warehouse + PH dashboard of what is coming today and this week, one table per supplier and one per online store; carrier's estimate, no date per parcel | `docs/context/online-orders.md` |
| **Online Orders**: PH's online buys — tracking, actual cost per pair (coupon/tax/shipping/gift card), per-line cancel + **refund trail**, warehouse "Expected" + count-in (its own list, not a PO); **the emailed receipt is found by the order # and linked by itself** (one number on several parcels = one receipt, pairs checked together); **tracking numbers fill themselves from the store's shipping emails** (Shopify stores: one parcel = one entry, split by itself); **a parcel short of its order or holding wrong pairs → case + Telegram, claim photos required (label, boxes, packing slip), WhatsApp prompt** — also found after receiving, once the number reaches the order; **a received parcel counts its order in by itself** (Delivered / short → Refund follow-up) and **tells the team on Telegram what arrived and the finding**; **Batch page: Link to an online order** (by hand, `batches.online_order_id`; wins over the tracking match, fills blank costs) | `docs/context/online-orders.md` |
| **Undelivered Tracking** (`/undelivered`, `/ph/undelivered`): PO labels + online orders not delivered AND not received — tick/untick, newest↔oldest, skip the newest N days, CSV/PDF of the ticked; **every tracking # links to the courier's own site** (`TrackingLink`, bulk "Open on UPS (n)"); **✓ Mark delivered by hand** when 17TRACK lags (name + day recorded, Undo tab); **Re-check with 17TRACK**: numbers with no movement for N days (default 5) pulled again, costs no quota (shown per run) | `docs/context/undelivered.md` |
| **Lost Package Tracker Tool** (`/lost-packages` admin, `/ph/lost-packages`): web version of the old run.bat tool — **Phase 1 in the browser** reads a month's *Make \| Order Updates Sheet* .xlsx → Refunded › Cancelled › Delivered › Lost, saved as a run; **Phase 2 = server job** (FedEx Track + EasyPost, routed with fallback, pause/resume/stop/recheck, live) on the Lost ones; **only a real delivery counts** (fix vs the original's "deliv"); keys `EASYPOST_API_KEY` `FEDEX_CLIENT_ID/SECRET`; EasyPost bills per tracker; **✕ Remove findings (soft, ↩ Put back) → download the Phase 2 Excel again without them**; `lost_pkg_runs/orders` | `docs/context/lost-packages.md` |
| **Order Cancellations** (`/cancellations`, `/ph/cancellations`): the floor sends the bot `/alias` (`/stockx` `/ebay` `/temu` `/tiktok` `/shein` `/sg` `/kc`) + PHOTO(S) (or types `# SKU size`) → **read on our server with tesseract, no AI** (`ordersFromText`; AI OFF unless `CANCEL_AI=on`) → **just RECORDED, no review step** (2026-11-12): order # + **shoe name, SKU, size** — from **our own order by number** (`ebay_orders` / `shein_order_units` / `presell_sales`; one letter↔digit OCR slip put right only with ONE candidate; eBay FedEx label → by its **tracking #**), else the label, else our catalogue by SKU (`fillDetails`) → **ONE bot reply per batch** (album + photos sent close together, 4 s quiet window) **as a reply to the first photo** listing every order; photo row written before the 200, restart sweep answers once (`cancellations-worker.js`); duplicate guard on the number; page = record filtered by **platform + EST day**, "No order # read" marker/filter, edit, remove, CSV; **end of shift `/msg` · `/msgall` · `/report`**, by EST day; **2026-11-20: three forgiving ways in** (caption / command first = on 90 s, restarted per photo / **photos with no platform are HELD and asked about once with buttons**, `held_at`, state in the DB not in memory), note after the command, "Send as File" images, summary lines **[OK] / [CHECK] / [MISSED]** + page link + **Void Batch**, "/" menu set by the server at start; **2026-11-21: the platform without being told** — a photo with no platform is READ first; **Shopify order index** (`shopify_order_index`, synced every 5 min, prod only: the marketplace's own number per Shopify order, each channel keeps it somewhere different) confirms the number + gives platform and shoe; Temu `PO-211-…` / new StockX `06-…` shapes, slip words ("STADIUM GOODS", "GOAT"), look-alike folding for SHEIN (`canonKey`), **[CHECK] not found in our orders**; Stadium Goods number = its barcode (needs a full-size photo, untested); **2026-11-25 after the first live batches:** the Alias lone-digit rule no longer fires on other marketplaces' slips, an SG order number is never the SKU, **Alias is not "not found"-checked** (some real Alias orders never reach Shopify) and a platform read off the slip is not a [CHECK]; **2026-11-26: a photo no number was read off is SENT BACK and a reply to that copy fills that photo's row** (`ask_message_id` in the photo's result JSON, no migration); **the summary is laid out for a phone** — totals, then ❌ missed (one block per reason) and ⚠️ check, then ✅ per platform; Telegram HTML with every order number tap-to-copy; **2026-11-28: Stadium Goods rows show both numbers, "#34788 | FAR02077816"** — the slip number is read from each order's own packing-slip PDF (`api/_lib/sg-slips.js`, prod only, 1 req/s, backs off on 429) into `shopify_order_index.slip_numbers`; the Shopify name + CK number live in `cancellations.platform_ref` as `shop|ref`; **2026-11-29: Kicks Crew — "KS ID: KS2713444" is the order number** (was recorded as the SKU "KS2713-444"), SKU from the labelled "SKU: IF6562" line | `docs/context/cancellations.md` |
| **Inbound Issues** (`/inbound-issues`, `/ph/inbound-issues`): a problem recorded at receiving (Review ＋ Issue per VIN, Step 4 shipment issues — **now with photos**) or reported later → **one case per issue**, PH told on Telegram → **Take it** (one owner) → waiting on supplier / ask the warehouse → **Resolve** (outcome + amount; pair: keep or returned); **flagged pair HELD (`status='issue'`) until resolved**; claim facts (supplier/PO/tracking/pair/cost/photos) + Copy for supplier + CSV; **daily oversight summary 10:00 EST** | `docs/context/inbound-issues.md` |
| **Receiving evidence**: Step 4 of Receive New asks for a shipping-label photo on every delivery and **requires the three claim photos (label · boxes · packing slip) whenever anything is off** — short/wrong vs the online order or the PO, a typed problem, no manifest; kept on the batch / box (`evidence` JSONB) so every case about that delivery shows them, even one opened days later | `docs/context/receiving-evidence.md` |
| **Manifest Discrepancies** (`/manifest-reports`, `/ph/manifest-reports`): the paper in a parcel (online order packing slip, or a manifest a supplier slipped in the box) doesn't match the box → warehouse reports it with **a photo of the boxes + a photo of the manifest (both required)**, no batch/order needed → an inbound-issues case of type `manifest` (`inbound_issues.manifest` JSONB) → **urgent Telegram to PH + admins** (`inbound.manifest_discrepancy`, re-ping after 1 h) → PH takes it; the page also lists the automatic `online_order` mismatches | `docs/context/manifest-reports.md` |
| Merging duplicates (superadmin): one supplier typed twice, one inbound received as two batches | `docs/context/merge-tools.md` |
| StockX / Alias / KicksDB, Alias auto-relogin, proxies | `docs/context/integrations.md` |
| Railway deploy, env vars, db:setup/reset, schema-drift trap | `docs/context/deploy.md` |
| In-app SOP & Help: article/FAQ data model, search, SVG schematics, screenshot capture | `docs/context/sop.md` |
| Failed scans: what a bad scan SAYS, and the `scan_failures` record behind it | `docs/context/scan-failures.md` |
| **Alerts on Telegram**: 🔔 panel in TopBar, self-service connect (`/start <token>`), per-event prefs, `alert_log`, the one sender `alertUsers` | `docs/context/alerts.md` |
| **Live updates**: DB triggers → `/api/live` stream → `useLive` re-reads; no refresh needed | `docs/context/live-updates.md` |

Current work log / next steps: `june22-progress.md`. Full feature history:
`version-5.md`. Team SOPs: `SOP-WAREHOUSE.md`, `SOP-PH-TEAM.md`.

## Always-on gotchas (don't relearn these each session)
- **Schema drift is the #1 trap:** code using a new column before the DB is
  migrated → `column "…" does not exist`. Run `db:setup` on every env after
  schema changes (`docs/context/deploy.md`).
- `api/_lib/db.js` shim **can't nest `sql` fragments** — branch with if/else.
- Endpoint order: `applySecurity` → `requireAuth/Role/Admin` (admin auto-allowed)
  → `rateLimit` → `getJsonBody` (256 KB cap). 401 → client logs out; 409 → conflict.
- Secrets are server-side only; `.env` is git-ignored — **never commit it**.
- **Gift card codes are the one thing here encrypted at rest** (`BUY_GC_KEY`,
  `api/_lib/secrets.js`). It fails CLOSED: no key → pasting a card is refused, never
  stored in the clear (`docs/context/buy-cart.md`).
- **Roles vs PRIVILEGES.** `users.role` is the one job someone does (warehouse · ph_team ·
  admin · supplier). `users.privileges` is a set of permissions on top — the gift-card
  duties, `audit_po` (store-order audit), plus `request_buying` — one of the two a **supplier** can hold (the other is **`log_buys`**, their own Buy Log, `docs/context/buy-log.md`), and the switch
  that turns the buying screens on for that account (most suppliers only ship boxes).
  **`log_buys`** is the second a supplier can hold: their own Buy Log (`docs/context/buy-log.md`).
  **`manage_access` / `connect_integrations`** give a PH or warehouse account Check Access and
  SHEIN/eBay Connect without making them an admin; only an admin grants those two (`auth-roles.md`).
  Privileges are read from the DB on every call, NOT from the token, so revoking one
  takes effect at once. Never add a "role" for something one person could hold
  alongside their real job.
- Alias has **auto-relogin on 401; StockX does NOT**.
- VINs (`SBM-YYMMDD-######`) are never reused; numbering gaps are fine.
- **Everything is EST (`America/New_York`) — never the viewer's or the host's clock.**
  SQL filters with `AT TIME ZONE 'America/New_York'`; the UI formats through
  `src/lib/format.js` (`estToday`, `estDate`, `estCivilFromYmd`, `PH_DATE(TIME)`,
  `estTime`) and prints a literal "EST"; the process is pinned in `server.mjs` **and**
  `vite.config.js`. `new Date().toISOString().slice(0,10)`, a bare `toLocale*()`, and
  `new Date('YYYY-MM-DDT00:00:00')` are all bugs here — the PH team works a night shift
  from Manila, so their clock is a day ahead of the EST day the server is filtering by.
  DATE columns come back as `'YYYY-MM-DD'` strings (`docs/context/data-model.md`).
  Guarded by `e2e/est-timezone.spec.js`, which runs the browser in `Asia/Manila`.
- **`PH_EXCLUDED_KINDS` (`instore` + `existing`) must NEVER touch the PH team** —
  guard every PH path (phListItems both branches, pendingCounts badges, rescaleItem,
  phUpdateGroup, getItemsForGiRefresh, recomputeUnlistedPrices), not just the New
  Inventory query. Use `(b.kind IS NULL OR b.kind <> ALL(${PH_EXCLUDED_KINDS}))` —
  the `IS NULL` half matters on the LEFT JOINs. Adding a kind to that list is NOT
  enough on its own: check anything keyed on the *inverse* of the flag too (the
  In-Store Listing badge is keyed on `is_instore`, deliberately)
  (`docs/context/in-store.md`, `docs/context/existing-stock.md`).
  **`items.pre_sell` is a second, parallel exclusion on the same paths** — a *unit*
  state rather than a batch kind, so it must be guarded alongside the kind check,
  not instead of it (`docs/context/pre-sell.md`). **`items.waitlist_until > now()`** is a
  THIRD one on the same paths (`docs/context/waitlist.md`). **`status = 'box_swap'`** is a
  FOURTH, status-level like `no_box`/`issue` (`docs/context/no-box.md` "Box swap").
- **A failed scan must say what to do, and leave a row.** "No item found" is a dead end
  on a warehouse floor; the sticker's real state is one call away (`stickerState`), and
  every failure writes to `scan_failures` so "it keeps failing" is answerable from data
  rather than from a phone video (`docs/context/scan-failures.md`).
- **Screens update live** (`useLive` in `src/hooks.js`). A NEW table a screen reads must
  be added to `LIVE_TABLES` in `scripts/db-setup.mjs` (+ `db:setup`), or that screen
  only catches up on the 60 s fallback (`docs/context/live-updates.md`).
- After a rebuild, hard-refresh the browser (stale cached bundle).

## Working agreements
- Match the surrounding code's style; put new pages in `src/screens/*`, shared
  UI in `src/components/`, and pure helpers in `src/lib/*` (keep `App.jsx` a thin
  router). Run `npm run build` to verify before declaring done.
- Update the relevant `docs/context/*.md` when a feature's behavior changes, and
  add an `ADD COLUMN IF NOT EXISTS` to `scripts/db-setup.mjs` for new columns.
- Commit/push only when asked.

<!-- BEGIN CLAUDE_CODEX_TEAM_WORKFLOW -->
## Claude Development Team and Codex QA Team

For implementation and bug-fix requests, follow docs/ai-teams/README.md.
Read docs/ai-teams/PROJECT_CONTEXT.md and the relevant source documents.
The main Claude session coordinates team-dev-lead and team-developer.
After implementation and local checks, automatically invoke both actual
Codex QA roles through the installed plugin described in
docs/ai-teams/INTEGRATION.md. Follow docs/ai-teams/QA_PROTOCOL.md.
Automatically pass findings back to Claude, fix them, and obtain fresh
Codex QA reviews until both roles approve the current implementation.
Do not ask the user to relay findings or manually start each review.
Do not label Claude's own review as Codex QA.
After current-state Codex approval, give the human a brief summary and
wait for explicit authorization before a GitHub push or deployment.
For a genuine blocker, report it accurately and preserve resumable state.
Information-only, planning-only, setup-only, and explicitly QA-only tasks
do not authorize unsolicited application changes or releases.
<!-- END CLAUDE_CODEX_TEAM_WORKFLOW -->
