# eBay Reprice through the API — eBay Listings → **Reprice** tab (`/ph/ebay-listings?tab=reprice`)

Pick eBay sizes (one, a listing, or **Select all in view**), fetch today's market price, and
send **market + markup** (default **12 %**, whole dollars, half-up — `repriceDollars`) to
eBay at once. Example: market $100 at 12 % → **$112**. Built 2026-10-13. The CSV tool
(`/ph/ebay-reprice`, `ebay-reprice.md`) is kept for file-based runs.

PH team + admin. Rows come from the last **Pull listings** (`ebay_listings`), so pull first.

## Files
| | |
|---|---|
| `src/screens/EbayApiReprice.jsx` | the tab: filters, selection, market fetch, confirm, run, log |
| `api/ebay/reprice.js` | POST ≤ 20 sizes → eBay · GET the log |
| `api/_lib/ebay.js` | `reviseEbayPrices` — Trading `ReviseInventoryStatus`, 4 per call |
| `ebay_price_edits` | one row per size sent: before/after, market, markup, who, eBay's answer |
| `e2e/ebay-coupons-reprice.spec.js` | the tab with eBay mocked |

## Rules
- **Market** = the shared Alias lookup (`MarketPrices.jsx` → `api/ebay-reprice/prices`), cached
  per EST day in the browser and shared with eBay Reprice + Shopify Listings. **Suggestion maths
  = Shopify Listings'** (`suggestion()` in `src/lib/shopifyListings.js`): multi-code style →
  cheapest code; style from the listing title.
- **Three directions** (segmented control, never remembered): **Both ways** (default — the user's
  ask: "price 100 + 12 % → 112"), **Only raise** (2026-11-03: mark up whatever is under market +
  markup, never cut — a size above it reads "Already above market + markup — kept"), **Only lower**
  (keeps any size the market would raise — the CSV tool's rule).
- **Big swings** (> 50 % from today's price, `BIG_SWING`) are left out unless *Include big
  swings* is ticked — usually a wrong style code. The server refuses them too without `allowBig`.
- Can't be repriced (not selectable): a multi-size listing's size with **no Custom label** (eBay
  addresses a variation only by SKU), auctions, no style code / size.
- **Price only.** `ReviseInventoryStatus` is sent ItemID (+ SKU for a variation) + StartPrice —
  never Quantity, so DPL's stock sync is untouched. A refused batch of 4 is retried one by one
  so every size gets its own answer. Auth/scope refusal → "Connect eBay again".
- Server re-checks every size against the last pull (exists, fixed-price, label) before sending,
  and on success writes the new price into `ebay_listings` so the page shows it without a pull.
- **DPL caveat:** DPL's main profile has `Sync Price Changes` ON (seen 2026-11-07), so a Shopify
  price change should overwrite these prices. Not yet measured; the CSV tool has the same
  exposure. See `dpl.md`.

## Locks — 🔒 Keep price (2026-11-03)
The exceptions: "listed at $120, market $60 — even +20 % doesn't get to 120, keep the 120" on
SOME listings, reprice the rest. **Whole listing** (every size), hand-picked — no automatic rule
(user's call).
- **`ebay_price_locks`** (`item_id` PK, `note`, `locked_by`, `locked_at`; in `LIVE_TABLES`) →
  **db:setup**. `listEbayListings` LEFT JOINs it (`locked`, `lock_note`, `locked_by`, `locked_at`
  on every size row; `groupListings` lifts them to the listing).
- **`POST /api/ebay/lock { itemId, lock, note? }`** (PH + admin) — lock (re-lock replaces the
  note) / `lock:false` unlock.
- **Server-enforced**: `api/ebay/reprice.js` skips every change on a locked listing
  ("🔒 Locked — Keep price is on for this listing") whatever the screen sends.
- **Screen**: a **🔒 Keep** / **🔓 Unlock** button on each listing row (Keep asks an optional
  "Why?"), an amber **🔒 Keep price · who · when** chip and the note, the listing's sizes can't be
  picked (`selectable`) and read "🔒 Kept — Keep price is on"; locking drops them from the
  selection; **🔒 Locked only (n)** filter; the confirm says how many locked listings are left alone.
- **Finding the exceptions in bulk** ("too many to mark as keep", same day): a *Find the ones to
  keep* row — **Would drop ≥ N %** (a size market + markup would cut by at least that much of
  today's price; lock and direction ignored; needs market prices) and **Price $min to $max** — a
  listing matches when ANY of its in-view sizes does, combined with search / In stock / Locked
  only. Then **🔒 Keep all N listings in view** (one optional reason for all) or **🔓 Unlock all
  in view** → `POST /api/ebay/lock { itemIds:[…], lock, note? }` (≤ 500 a call; the screen
  chunks). Flow: get market prices → filter → Keep all → clear filters → reprice the rest.
- The CSV tool (`/ph/ebay-reprice`) does NOT read locks — it works off an uploaded file.
- Tests: `e2e/ebay-coupons-reprice.spec.js` § "Keep price locks" (UI with eBay mocked, and the
  real `reprice` handler refusing a locked listing) + Only raise in the main tab test.

## Page-guide QA (2026-12-28 EST)
The Reprice tab has a "?" guide (`src/lib/help/ebayApiReprice.js`, `page-guide.md`). Fixed while listing its scenarios:
- **Leaving the tab in the middle of a run let it go on sending prices to eBay with nothing on screen.** The tab is
  unmounted by the eBay page, the loop was not. Now leaving stops the run after the group being sent (the same as the
  Stop button); the sizes not sent keep their price. `e2e/page-guide-ebay-reprice-sync.spec.js` pins it.
- **A run cut short still read "✓ Repriced on eBay".** After Stop, or after eBay refused the approval, the box now says
  "Stopped before the end" (when nothing failed) and always "N sizes were not sent and keep the price they had".
- **A log that failed to load said "Nothing repriced from here yet."** It now says the price changes were not loaded,
  with "↻ Try again".
Good to know: the log holds the newest 300 changes (`recentEbayPriceEdits`); a picked size stays picked when the search
or a filter hides its listing (the count and the question still include it); "🔓 Unlock" on one listing asks nothing.
