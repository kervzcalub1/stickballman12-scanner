# eBay Listings (PH, read-only) — `/ph/ebay-listings`

Phase 1 of the listings hub (`docs/listings-hub-plan.md`): connect the company eBay
account once, pull every live listing and size, and show it next to our stock.
**Nothing here writes to eBay.** Today **DPL** (Digital Product Labs' Shopify → eBay app)
owns eBay price, quantity and create/end, and brings eBay orders into Shopify. Until that
ownership is settled (plan doc: one owner per field), we only look. DPL's actual settings:
`dpl.md`.

PH team + admin can view and pull; only **admin / superadmin** can connect or disconnect
(it links the company account). Card in the PH home's Pricing & Listing section; route
`ebaylistings` in `PH_PATHS`. **Admins** (who can't enter the superadmin-only PH workspace)
reach the same page at **`/ebay`** (admin home → eBay section, route `ebay`). Connect sends the
starting page (`back`); the nonce remembers it and the callback returns there.

## Files
| | |
|---|---|
| `api/_lib/ebay.js` | OAuth (consent URL, code → refresh token, access-token refresh), Trading `GetMyeBaySelling`, `rowsFromItem`, Inventory-API item count |
| `api/ebay/status.js` | GET: configured / connected / as whom / token expiry / last pull. Never a token. |
| `api/ebay/connect.js` | POST (admin): eBay's consent URL · `{disconnect:true}` forgets the token |
| `api/ebay/callback.js` | GET: eBay's redirect after approval → back to the page with the outcome |
| `api/ebay/pull.js` | POST: pull in the background · GET: the rows + our stock |
| `src/screens/EbayListings.jsx` | the page |
| `e2e/ebay-listings.spec.js` | XML → rows, the callback's nonce, the page (eBay mocked) |

## Setup (once)
1. developer.ebay.com → create the account → **Application Keys** → production keyset:
   App ID → `EBAY_CLIENT_ID`, Cert ID → `EBAY_CLIENT_SECRET`.
2. **User Tokens** → add an **RuName** whose *auth accepted URL* is
   `https://stickballman12.com/api/ebay/callback` → `EBAY_RUNAME`. (`EBAY_ENV=sandbox` for
   eBay's sandbox.)
3. Set the three on Railway; `BUY_GC_KEY` must already be set (the token is stored with it).
4. `db:setup` (table `ebay_listings`).
5. As superadmin: PH → eBay Listings → **Connect eBay** → sign in as the **seller
   account** → Agree. Back on the page: "Connected as …".

## How it works
- **Auth**: authorization-code grant. Scopes are read-only: `api_scope`,
  `sell.inventory.readonly`, `commerce.identity.readonly`. Writing later needs
  `sell.inventory`, and the owner approves again then.
- **The callback has no app login** (a plain redirect from eBay), so `/connect` stores a
  one-time nonce (`app_settings.ebay_oauth_state`, 15 min). The callback checks it in
  constant time, burns it, then trades the code.
- **Refresh token** (18 months) → `app_settings.ebay_auth.refresh`, encrypted
  (`secrets.js`, fails closed). The page shows when it runs out. `invalid_grant` (revoked or
  expired) → "an admin presses Connect eBay again". Access tokens (2 h) live in memory.
- **Pull**: `GetMyeBaySelling` ActiveList, 200 per page, `DetailLevel=ReturnAll`. One row
  per **variation** (size from the specific whose name contains "size"; available =
  Quantity − QuantitySold; key = the variation SKU, else its specifics), or one row for a
  single listing. Style code from the title (`styleFromTitle`, as eBay Reprice). Rows
  upserted with the pull's start time, then rows older than that are deleted: they ended
  on eBay. Runs in the background; progress lives in `app_settings.ebay_pull` (the page
  watches it live), and a pull "running" for over 15 min counts as dead.
- **Listing model**: the pull also counts the account's Inventory-API items. 0 = classic
  (Trading API) listings, so price/qty changes later go through Trading calls. Listings
  made one way can't be revised the other way (plan doc).
- **The table** (2026-10-10): one row per **listing**: photo (`PictureDetails.GalleryURL`,
  else the first picture, forced to https), title, item # (links to eBay), the listing's own
  **Custom label** (`item_sku`), price range, available, sold, watchers. Tap it for its sizes:
  each size's Custom label, price, available and sold. Filters: *Out of stock on eBay* (every
  size at 0) and *No style code*. Search covers each size's SKU too.
- **No comparison with our stock.** The first version set each size against our on-hand
  count. It mostly showed pairs sold on other channels and never scanned out (7,896 of
  ~9,400 `items` are `needs_shelf`). Owner: Shopify is the accurate count, so that
  comparison is a later job against Shopify, not `items`.
- The listing-model check keeps eBay's error (`inventoryError`) instead of a silent blank.

## Pulled every 30 min by the server (owner, 2026-11-10)
The same pull as the button (`autoPull` in `api/ebay/pull.js`), from `api/_lib/listings-watch-worker.js`
every 30 min (`LISTINGS_WATCH_MIN`), first 5 min after a start; skipped while a pull runs or eBay
isn't connected. Production only by default (`LISTINGS_WATCH=on|off`). `by` = `auto (every 30 min)`.
eBay has no webhook for listing changes we use, so 30 min is the freshness here; the button still works.

## Not in Shopify → end them (2026-10-10, owner)
DPL syncs Shopify → eBay by SKU (our system makes the SKU; DPL copies it to eBay's Custom
label). An eBay size whose Custom label no Shopify variant has is **orphaned**: a sale there
deducts nothing anywhere. Found on 10/9: 149 listings / 222 sizes / 279 pairs offered.
- **Every pull checks it** (`api/_lib/ebay-orphans.js` `shopifyVerdicts`, after the eBay rows
  are saved; a Shopify failure or truncated list skips the check, never fails the pull):
  `ebay_listings.in_shopify`, `shopify_verdict` = deleted · size_removed · recreated_on_ebay
  (same style + size under a NEW SKU that's also on eBay → the old listing is a duplicate) ·
  recreated_not_synced (new SKU not on eBay) · no_style, and `shopify_new_sku`.
- **A size with NO Custom label is never judged** (`no_sku`, `in_shopify` NULL → never on the
  end tab). Bug found 2026-11-04: 25 multi-size listings came back from GetMyeBaySelling with
  NO variations (one SKU-less, size-less row carrying the whole listing's qty, e.g. 41) →
  judged "Size removed" (a blank size matches nothing) → offered for ending, and End would
  have ended sizes still in Shopify. Now the pull **re-reads such a listing on its own**
  (`ebayItemRows`, Trading GetItem ReturnAll) and saves its real sizes; the pull status
  carries `reread` and `noSku`.
- **Tab "Not in Shopify — end (N)"**: listings EVERY size of which is not in Shopify (ending a
  listing ends all its sizes, so a listing with one size still in Shopify is never offered).
  Each card lists every size with its SKU ("Size 9 (10077481) · …"). Cards sorted by pairs still offered; select → **End N on eBay** → confirm → ONE at a time.
- **`POST /api/ebay/end`** (PH + admin, ≤ 10 ids, the page sends 1): refuses a listing not in
  the last pull or with any size in_shopify ≠ false; **reads the listing LIVE from eBay**
  (`ebayItemRows`) and refuses if eBay has a size with no Custom label, a size the pull
  missed, or one not marked gone from Shopify (`liveEndCheck`, names the sizes — ending ends
  every size eBay has, not just the saved ones); **re-checks every live SKU in Shopify LIVE**
  (`shopifySkusPresent`, exact `sku:` search, one by one) and skips any that came back; then
  Trading `EndItem` (EndingReason NotAvailable; eBay 1047 "already ended" = done), a row in
  **`ebay_listing_ends`** (who, when, reason, eBay's error), and the listing leaves our copy.
- **Scope**: `sell.inventory` (full) was added to SCOPES. A token approved read-only may be
  refused by EndItem → the page says "Connect eBay again" (admin), then retry.
- Tab **Ended**: the log.
- Report scripts for the same check were run by hand on 10/9 (Desktop CSVs).

## Orders + Sales report tabs (2026-10-13)
`ebay-orders.md`: every order with buyer, shoe, SKU, size, tracking, late/due flags; the sales
report / statement with CSVs (admin). Scopes `sell.fulfillment.readonly` + `sell.finances`.

## Reprice + Coupons tabs (2026-10-13)
**Reprice** sends market + markup to eBay per size (`ebay-api-reprice.md`); **Coupons** makes
coded coupons (`ebay-coupons.md`, needs scope `sell.marketing` → Connect eBay again once).

## Not built (next phases, see the plan)
Quantity updates, list, delist. Each needs the DPL decision first.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`, `src/lib/help/ebay.js`) found and fixed:
- **A first read that failed showed "Loading…" for ever.** The page's own read now has its own
  red line (`loadErr`, apart from a refused button): "The eBay page was not loaded … ↻ Try again";
  a later live re-read that fails says the page may be old; either goes when a read succeeds.
- **A pull that died kept the pull button off, and two pulls could overlap** (reviewer,
  2026-12-28). See "Pull: one at a time" below. The page no longer judges by its own clock: the
  status carries `pull.alive`, decided by the server; a dead pull shows "The last pull stopped
  without finishing" and the button is back.
- **An End run kept going after the tab was left** ("Not in Shopify — end"): the loop went on
  sending one live End request per listing with nobody watching, and its result line was lost.
  Leaving the tab now stops it — no further End request is STARTED, the one in flight finishes —
  and the result is kept in the shell (`endRun`), so on return it reads "The run stopped when
  you left this tab: N ended, M not sent." (The owner was told; it can be put back on request.)
- The line after a pull says "Shopify check: not done." when no check ran and none failed
  (Shopify not set up on the server), so the three outcomes are all named.
- **The Ended tab said "Nothing ended from here yet" when its read failed** → a red line with
  "↻ Try again".
- **Not connected + `?tab=coupons`** drew the Coupons tab, which then said a permission was
  missing. The tab is drawn only while connected (like Orders, Sales report and Sync).
- **Words that promised more than the code does:** the account card said "Quantities are never
  changed here (DPL … still does that)". It now says a pull only reads, and that the Sync tab's
  Stock part sends Shopify quantities to eBay when set to "Live", still sends them for the
  listings the sync created when set to "Test", and that its kill switch stops new sync writes.
Not changed: `?tab=reprice` is still drawn while not connected (the Reprice tab is another
builder's); the Ended tab also lists what the Sync tab ended (same table), and the guide says so.

## Pull: one at a time (2026-12-28 EST)
A pull can run longer than 15 minutes (pages of listings, re-reads, the Inventory count, then
every Shopify variant), and the old check was read-then-start, so a second pull could start
over a running one and both wrote listing state.
- **One rule** (`src/lib/ebayPull.js` `pullAlive`): a pull is running when its state says
  `running` AND its last sign of life is younger than `PULL_STALE_MS` (15 min). The sign of
  life is `at` — stamped on every progress write and by a once-a-minute heartbeat that re-writes
  the last state. A state saved before this change has no `at` and falls back to `startedAt`.
  A missing, damaged or future time frees the pull.
- **Heartbeat** (`api/ebay/pull.js` `run`): every write goes through one promise chain, in
  order; after the terminal write is queued nothing else lands, so a late heartbeat cannot sit on
  "done" / "failed". It stops after `PULL_GIVE_UP_MS` (20 min) without a REAL progress write, so
  a hung call goes stale by itself.
- **One atomic claim** (`api/_lib/db.js` `claimEbayPull`, one `INSERT … ON CONFLICT DO UPDATE …
  WHERE NOT alive` on the `ebay_pull` row of `app_settings`; the rule is mirrored as text
  matching, no cast). Used by BOTH entry paths: `POST /api/ebay/pull` (the button → 409 for the
  loser) and `autoPull` (the every-30-min `listings-watch-worker` → "skipped"). No schema change.
- **A replaced pull cannot write**: progress, heartbeat and final writes use
  `saveEbayPullState` (only while the row still holds this pull's `startedAt`); a pull that
  lost its row saves no listings and no Shopify verdicts.
- The page reads `pull.alive` from `/api/ebay/status` (`ebayStatus` → `pullForPage`).
Tests: `e2e/page-guide-ebay.spec.js` (the rule; the claim on its own key — first wins, second
loses, a heartbeat keeps a slow pull, a silent one is taken over, the old pull cannot write).
