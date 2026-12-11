# Payout at receiving (inbound payout snapshot + purchase grade)

Alex's ticket, 2026-12-07: *"Attach StockX and GOAT payouts to finalized product scan
submissions … and it can also evaluate the purchase if we did good."* Owner's reading: this is
**at inbounding**, and the evaluation is only possible **where the pair has a cost**.

## What it does
Every pair scanned in on a **receiving** batch gets, a minute or two later, a snapshot of the
market on the day it arrived — and the app works out from it what the pair would pay and, when
it has a cost, whether it was a good buy.

- **Alias (GOAT)** = **PH's listing price** — the 8-level pricing hierarchy (`alias_price` /
  `alias_basis`, consigned first), the same number as PH's GI column. Owner's choice
  (2026-12-07) over the calculator's lowest ask: these pairs are ours to sell.
- **StockX** = the lowest ask.
- **Payout** = price less the platform's fee (`calcPayout`, default 9.9 % / 10 %, no markup).
  **Best platform** = the bigger payout (`platformBySize`).
- **Grade** = Buy / Watch / Pass from `judgeNumbers` on the best platform's profit and ROI
  against the **purchasing criteria** — the money half only (market sales are not read per
  received pair). Needs a cost: **blank or $0 = "no cost yet", not graded** (costs.md).

## The words are for the person receiving (owner, 2026-12-08)
The inbounder may never have opened the Payout Calculator, so its Buy / Watch / Pass is not
used here — and "Buy" on a pair already bought reads as an instruction. Same three grades
(same `judgeNumbers`, same colours), said as a verdict on the purchase:

| Calculator | Here | Means |
|---|---|---|
| Buy | **Good buy** | every money rule met |
| Watch | **Borderline** | one of the two met |
| Pass | **Bad buy** | none met |

No "payout", "ask" or "ROI" on these screens: **We get (after fees)**, **We paid**,
**no price found**, **% return**, **no cost entered**, **checking prices…**, **prices not
read**, **not checked**. The card is titled **Was this a good buy?** and prints the rule in
one sentence from the criteria in force (`gradeRule`): *"Good buy = at least $15 profit a pair
and at least 15% return on what we paid. Borderline = only one of the two. Bad buy = neither."*
The calculator keeps its own words.

## Then and now — two ratings, never one overwriting the other (owner, 2026-12-08)
*"Maybe it was actually a good buy when it was bought, but the market will change after weeks
… record the status from the day it was bought, but show a new decision"* on the day it is
looked up.

- **When it arrived** = the snapshot (below). Never re-priced; the verdict on the PURCHASE.
- **Today** = today's prices, same basis (PH's Alias listing price + StockX lowest ask):
  `POST /api/payout/today { pairs:[{ sku, size }] }` (`api/payout/today.js`, staff only —
  never a supplier). The **12-hour `platform_quotes` cache answers first**; what is asked
  fresh is written back to it. A failed ask is reported (`failed[]`), never turned into "no
  price". `PAYOUT_TODAY_LIVE=off` = cache only (the test suite sets it in
  `playwright.config.js`, so opening a card in a spec costs no quota).
- **A pair's card** (`ThenAndNow`): both rows, and what moved — *"We would get $72.08 less
  today than when it arrived. It was a Good buy then; today it is a Bad buy."* Today's row is
  asked **when the card opens**, only for a pair that arrived on an EARLIER EST day (on the
  day it arrives the two are one market), one request per shoe + size shared for a minute.
- **Batch page**: the arrival figures stay; **Check today's prices** (a tap — one check per
  distinct shoe + size in the batch, 12 styles a request) adds today's figures under them,
  the difference, and how many pairs changed rating.
- **Pairs from before arrival pricing existed** have no snapshot. They are rated as their **first
  record** (owner 12-11: "at PH's price" was confusing): `items.global_indicator` (the Alias price PH set — 4,998 of 4,999 costed pairs on
  hand had one on 2026-12-07) through `giSnapshot`, **Alias only**, labelled "first record"
  with "StockX was not recorded then" — never called "when it arrived" (PH may have re-priced
  the pair since), and no "since it arrived" sentence is drawn against it. Nothing is written:
  the fallback is worked out on read. On the Batch page it is `giFallback` in
  `batchPayoutSummary`, and the card says how many pairs are rated that way.
- **What still moves the "when it arrived" rating:** a corrected cost, and a change to the
  purchasing criteria (the rating is computed on read). Not frozen — offered to the owner,
  not asked for.

## On the receiving screen itself — the Review step (owner, 2026-12-09)
*"The decision should be seen on the inbound screen rather than the batch screen."* The
arrival snapshot is written a minute or two AFTER submit, so the person receiving never saw
it. Step 3 (Review) of a receive now answers while the box is still open:

- A **Was this a good buy? · at today's prices** card on top (the Batch page's card, `live`)
  and a chip on every size row: *Good buy +$62.00* · *Borderline* · *Bad buy* · *we get $… ·
  no cost entered* · *no price found* · *checking prices…* · *prices not read*.
- **Prices:** `POST /api/payout/today` for every shoe + size in the box, as the pair will be
  RECEIVED (the men's code for a GS pair received as men's) — the same two prices the
  snapshot will record, cache first. Asked on reaching Review, never while scanning; 700 ms
  after the list settles (a SKU being retyped is not looked up letter by letter); each
  shoe + size once per screen (`useTodayQuotes`). A read that fails is "prices not read" with
  **Check again** (asks only for those), never a Bad buy.
- **Cost:** the one the pair is about to be saved with (`sizeCost`: typed → PO line through
  the preset / online order → batch default). Typing a cost on the card rates the pair at
  once, no new request.
- **Nothing is written.** The snapshot worker still makes the record after submit; on the
  same day the two are the same market.
- Only `mode='receiving'`, shoes: never rescale, in-store / existing-stock, or an
  empty-shoe-box order. Not on Step 2 (scanning is not interrupted).
- Pinned by `e2e/receiving-good-buy.spec.js`.

## Where it shows
- **Batch page** (`/batches?b=…`, PH's too): a **Was this a good buy?** card — what we get
  (over pairs with an ask), cost and profit (over COSTED pairs only), ROI, the count of Buy /
  Watch / Pass / no cost yet / no ask / still pricing / price not read / not priced — and a
  chip on every pair's row. Receiving batches only; a batch whose pairs were never priced
  (anything from before this existed) shows no card at all.
- **A pair's card in Inventory**: "Good buy?" — both platforms' price → payout, the
  grade with profit and ROI, and the day of the market.
- `src/components/PayoutAtReceiving.jsx`; maths in `src/lib/payout.js` (`purchaseGrade`,
  `batchPayoutSummary`).

## How it works
- **Table `item_payout_snapshots`** (one row per pair, `ON DELETE CASCADE`): `alias_price`,
  `alias_basis`, `stockx_ask`, `stockx_inexact`, `status`, `attempts`, `note`, `priced_at`.
  **Needs `db:setup`.** In `LIVE_TABLES`, so the page fills in as pairs are priced.
- **Only the two PRICES are stored.** Payout, profit and the grade are worked out **on read**
  from the snapshot and the pair's cost as it stands now. So a cost filled in a week later
  grades the pair at once, with nothing to re-run — and a change to the purchasing criteria
  re-grades history (the grade is "by today's rule against that day's market").
- **`api/_lib/payout-snapshot-worker.js`** (started in `server.mjs`), every 2 minutes:
  `listItemsNeedingPayoutSnapshot` → pairs on receiving batches (`kind` NULL or `receiving`;
  never rescale / in-store / existing-stock), **scanned in the last 48 hours**, with a style
  code and a size, and no row yet → grouped by style and size (many pairs of one shoe + size
  = ONE lookup; 12 styles a tick, 24 sizes a style) → `quoteOne(…, consigned, hierarchy)`
  from `api/payout/batch.js`, the routine PH's "where to sell" uses → `savePayoutSnapshots`.
  - **Found by query, not queued by the commit** — every way a pair is received is covered,
    the scanner never waits on a market, and a restart loses nothing.
  - **A failed lookup is not "no market".** Both sources must have answered (and be
    configured) for a row to be `priced`; otherwise `retry` (tried again 10 minutes later, 3
    times) then `failed` — shown as "price not read", never as $0 or a Pass.
  - **Alias saying nothing for a size is asked again first.** Its lookup skips a size on an
    error as quietly as on "no data", and a priced row stands for good — so an answer with no
    Alias row for the size is `retry` twice and only taken as "no Alias price" on the third
    try (StockX's price is kept then).
  - **A pair whose style code or size is corrected after pricing is priced again** as what it
    now is (the row's `sku`/`size` no longer match the pair → the worker takes it again, inside
    the 48 h window). Until then — and for good, outside the window — the screens are given
    NO snapshot for it: the reads return a row only when it is for the shoe + size the pair is.
  - **A priced row is never re-priced** (`ON CONFLICT … WHERE status <> 'priced'`, the
    corrected-pair case above excepted): it is a record of the day the pair arrived.
  - **`failed` is final** — three tries, ten minutes apart. An outage at arrival leaves those
    pairs "prices not read"; there is no re-check button yet (QA note, 2026-12-08).
  - What it learns also goes into **`platform_quotes`**, so PH's New Inventory chip is
    already answered for a pair that has just come in.
  - **Production only** by default; `PAYOUT_SNAPSHOT_WORKER=on|off` overrides. A dev machine
    on a copy of prod would otherwise spend the shared StockX quota on yesterday's pairs.
- **The 48-hour window is why switching it on does not walk the shelf.** Pairs received
  before it existed are never priced; `purchaseGrade` calls a pair with no row "pricing…" for
  49 hours after its scan and "not priced" after that.
- **Endpoints:** `batches/full` and `items/lookup` add a `payout` block, each in its own
  try/catch — a server ahead of `db:setup` still opens the batch and the pair (the block is
  just absent).

## Cost is the limit (measured on production, 2026-12-07)
Last 30 days: **5,073 pairs received, 1,840 with a cost (36 %)**. It is decided by supplier —
Andrew 99.8 %, JD Sports 91 %, Shoe Palace 86 %; Joey 3 % and Kathleen 0 % (both on purchase
orders, so their orders arrive without shelf prices); "NA" (no supplier named, no PO) 1,817
pairs at 17 %. Every pair gets its payout; roughly one in three gets a grade until those
costs are captured.

## Quota
One StockX call per distinct shoe + size received (market data cached 10 minutes), plus up to
two Alias calls. At ~170 pairs a day that is far inside the 25,000-a-day StockX account quota.

Tests: `e2e/inbound-payout.spec.js` (the worker run by hand against a fake market).
