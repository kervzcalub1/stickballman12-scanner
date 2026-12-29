# Restock — good sellers that are low or sold out

Built 2026-12-05 from task T-1263 (owner: "when a product that sells really well sells out,
notify us that we should restock it … scan the shoe, see what's in our inventory"). The case
behind it: adidas Adistar XLG 2.0 Grey (KJ7895) — 136 pairs received Nov 12, none left three
weeks later, and nothing said so.

Pages: `/restock` (admin + warehouse home, *Buying & In-Store*) and `/ph/restock` (PH,
*Purchase Orders*). Read-only: it changes no stock, listing or order.

## Low Stock gallery for suppliers (2026-12-24)
Owner: "add it on the supplier … a gallery view: the thumbnail of the stock photo, the shoe
name and SKU, because it is hard to find the shoe at a store with just the SKU … sort the low
stock based on the most sellable … a filter for 90, 60, 30, 15 and 7 days; the default is 30."

- **Pages**: supplier portal **Low Stock** (`/low-stock`, home card drawn only with the
  privilege) and, for staff, the tab **Gallery (supplier view)** on `/restock` (`?tab=gallery`).
  One component, `src/screens/RestockGallery.jsx` (`RestockGalleryBody`). URL state: `?days=`,
  `?show=` (sold_out · low · sizes_out), `?q=`.
- **Who**: a supplier holding the privilege **`see_restock`** ("Low Stock gallery", granted on
  Check Access like `log_buys`; in `BUYER_PRIVILEGE_KEYS`) and every staff role. Without it:
  no card, `/low-stock` lands on home, the API answers 403.
- **What is on a card** — decided in ONE place, `galleryCards` (`src/lib/restockGallery.js`):
  photo, name, style code, status (Sold out · Running low · Sizes sold out), the **sizes to look
  for** (a size that is out, or has a Buy number), and its place in the order (`#1`). **No
  stock, sales, cost or pairs-on-the-way number leaves the server** — the sales count orders
  the cards and is then dropped. The list = the Restock jobs that are NOT covered (`good` AND
  state in sold_out / low / sizes_out AND NOT `covered`): a shoe pairs already cover is not
  something to go and buy.
- **The photo** is the plain STOCK photo from our catalogue (`products.image_url` for the style
  code, else a received pair's `items.image_url`; https only), and Shopify's picture — our
  branded one, harder to match on a store shelf — only when the catalogue has none. A link that
  no longer loads is drawn as "No photo". Tap a photo → larger, with the name and sizes.
- **Most sold in N days**: the Restock list knows ONE window (Settings, 30 days). The other
  windows come from `api/_lib/restock-windows.js`: one read of 90 days of orders
  (`shopifySales({ days: 90, windows: [90, 60, 30, 15, 7], maxPages: 120 })`) counts every
  style's units into the five windows, saved whole in **`restock_sold_windows`** (key = style
  code without punctuation; `d7 … d90`) with the note `app_settings.restock_windows_note`
  `{ at, whole: [...], orders, truncated }` in the same transaction. A shoe that goes by two
  codes is the sum over both. Measured 2026-12-23: 16,418 orders, 64 s, all five windows whole.
- **A window is offered only when its numbers are whole.** Orders are read newest first, so a
  read Shopify cut short still holds every window that starts after the oldest day it reached
  (`wholeWindows`); the others are greyed. The list's OWN window is always offered (its `sold`
  is on the row), so the page works before the first read. Asking for a window that is not
  saved (`?days=90` typed) falls back and says so.
- **When it is read**: by the restock worker (production only), on a tick where the saved copy
  is older than 6 hours (`RESTOCK_WINDOWS_EVERY_H`, 1–48); staff can press **Read the sales
  again** (POST `/api/restock/gallery`, staff only, 3 a minute). The page follows it live
  (`restock_sold_windows` is in `LIVE_TABLES`).
- `shopifySales` gained three opt-in things for this and behaves as before without them:
  `windows` (`win` per style, `win_from`), `maxPages`, and `oldest_day` in the answer.
- Needs `db:setup` BEFORE the deploy (`restock_sold_windows`): without it the gallery read fails.
- Tests: `e2e/restock-gallery-pure.spec.js` (rules, no DB — in `playwright.pure.config.js`),
  `e2e/restock-gallery.spec.js` (pages, access, what a supplier's answer may contain).

## Fast sellers tab + the Excel report (2026-12-10)
Owner: "I wanna also see the list of the fast selling sneakers … an Excel file, properly
formatted, we'll be sending that report to Alex."

- **Tab "Fast sellers"** (`?tab=fast`, every role that opens the page): EVERY good seller
  (`good` = sold ≥ `minSold` in the window), the most sold first, **low or not** — the
  Restock list shows only the ones that are a job. Same shoe cards, with a rank. The search
  narrows THIS list only (a shoe that is not a fast seller says "search it on the Restock list
  tab"); the job filters are not shown.
- **Server**: `GET /api/restock?view=fast` → `readRestockView({ view: 'fast' })`: `WHERE good
  ORDER BY sold DESC, style`. `counts.fast` = how many there are. No new table or column: the
  restock run already saves every shoe with its `good` flag.
- **Download Excel** (`fastSellerSheets` in `src/lib/restock.js`, pure → `buildXlsxBook`):
  reads the WHOLE fast list fresh (never the page or the search on screen) and makes
  `Fast-sellers-YYYY-MM-DD.xlsx` (EST day) with four sheets — **Fast sellers** (ranked),
  **Need to restock** (`needsRestock`, worst first), **Buy list by size** (a row per size with a
  Buy number on those jobs), **About** (when worked out, the rule, the counts, what each column
  means). Excel, not CSV: it is read on a phone / in Telegram, where a CSV has no widths.
  Status is coloured (sold out red · low amber · sizes out blue · in stock green · covered /
  unknown grey); a low or sold-out shoe that pairs already cover reads "… (covered)".
  `unknown` shoes show no stock or days number.
- **Status guide** sheet (2026-12-10, owner: "I'm confused what sizes sold out is, or running
  low covered — what does covered mean?"): every status the file uses, what it means and what
  to do, coloured as the status is elsewhere, with the live numbers (window, low days, min
  sold). "(covered)" is spelled out: Shopify is low or out, but pairs we already have (here
  unlisted, on pre-sell, on the way) fix it, so do not buy. In both the page's download and
  the Telegram file. A new status or result label must get a row here.
- `src/lib/xlsx.js` gained what that needed, all opt-in: `type: 'dec'` (one decimal),
  `tone(row)` on a text column, `wrap: true` (wrapped text + a row height), `header: 'fill'` on a sheet. A sheet that asks for none of
  them is laid out as before.

## Running low is told AT ONCE; the morning list is off (2026-12-10)
Owner: "every time the stock is low for the fast selling sneakers, notify the Telegram chat
immediately. Do not wait until the next morning. And that sneaker, add it to the list in the
page and at the Excel report, so by the end of the day at around 11 PM Alex can review it."

- **🟠 Running low** (`lowMessage`): a fast seller that drops under the low-days line posts
  on the worker pass that sees it (every 30 min), exactly as a sellout does. Once per episode:
  `restock_alerted.low_sent_at` is taken in one conditional write (`claimRestockLow`), given
  back on a send Telegram definitely refused, kept on a timeout. Told again only after the
  shoe had days of stock again (`sizes_out` → cleared with the gen guard; off the list → its
  row is forgotten). Low → sold out posts the 🔴 sold-out message; a partial restock back to
  low does not repeat the 🟠 one. **`sizes_out` alone is never announced** (my call: ~70 shoes).
- **Go-live is quiet**: the first pass with the switch on records every shoe ALREADY low
  (`claimRestockLow(…, { quiet: true })`, stamped 2000-01-01; key `restock_low_seeded`) and
  posts nothing about them. No chat = recorded, not sent, and no backlog when one is saved.
- **The 9 AM list no longer posts** (`dailyListOn`: only with `RESTOCK_DAILY_LIST=on`). The
  code and "Send the list now" stay. `restockAlertPass({ lowAlerts })` — off by default, the
  worker passes `true`.
- **Where the alerted shoe shows**: on the Restock list (it is a job the moment it is low),
  and in the night report's sheet **Alerted today** (`alertedToday`): one row per message the
  group got — time, Sold out / Running low, the shoe as it stands now, suggested buy — plus
  the caption line "Alerted today: 2 sold out · 3 running low". The sheet is in the Telegram
  file only; the page's Download Excel has no alert history.
- **The sheet reads `restock_alert_events`, not `restock_alerted`**: that table forgets a shoe
  the moment it is restocked or covered, which is exactly the shoe the report must still show
  ("alerted 2 PM, now In stock"). One row per shoe per message, written after a send that
  reached Telegram or MAY have (a timeout) — never for a refused send, a quiet go-live record,
  or a claim taken while no chat was saved. Window = this EST day, or since the last night
  report when that reaches further back (`memo.sentAt`), so an 11:30 PM alert is in the next
  night's file. Kept 30 days.
- The worker runs the alert pass and the report pass each in its own catch: an alert pass
  that throws does not cost the night its report.
- Needs `db:setup` BEFORE the deploy (`restock_alerted.low_sent_at`, `restock_alert_events`):
  without the column the alert pass throws on every tick and no sold-out alert goes out.

## The group's pinned intro (2026-12-10)
Owner: "whenever the Telegram group chat is set, let the bot send a message on what that
group chat does, and pin that message."

- `introMessage` (pure, `src/lib/restock.js`): what the group is for, what posts and when,
  how a shoe gets on the list, what to do. Its numbers are the ones IN FORCE when it is sent
  (saved settings, report hour, check interval; the morning list is named only when on).
- **Sent and pinned when an admin saves a group that is not the one already saved**
  (`POST /api/restock/settings { chatId }` → `intro` in the answer). The same id saved again,
  or the chat removed, sends nothing. The save stands whatever Telegram answers.
- **Pinning needs the bot to be an ADMIN of the group with "Pin messages".** Without it the
  message is still posted (`sendAndPin` in `api/_lib/telegram.js`: send, then pin, the pin's
  refusal returned as `pinError`), and the page says what to change (`pinProblem`).
- **Send and pin the intro again** (Settings; `{ intro: true }`): for after the numbers
  changed. It does not unpin the older one — Telegram shows the newest pin.
- It is NOT re-sent by itself when a setting changes (my call: an admin presses the button).

## The evening report on Telegram (2026-12-10)
Owner: "send the Excel file every day on the Telegram group … check whether those stocks are
being replenished before sending the file … by the end of the day at around 11 PM, Alex can
review it."

- **When**: once per EST day, from **23:00 EST** (`RESTOCK_REPORT_HOUR_EST`; two worker ticks fall in that hour), by the restock
  worker (production only), to the SAME group as the alerts (`restock_chat_id`). No chat saved
  = nothing sent, and no day used up.
- **Fresh first**: `restockReportPass` runs only on a worker tick whose `runRestock` just
  succeeded, so the file is the stock as checked minutes before. A failed check = no file on
  that tick; the next tick (30 min) tries again until the EST day ends.
- **One file per evening**: the day is taken in one conditional write (`claimRestockDay` on
  `restock_report_day`). A send Telegram definitely refused gives the day back; one that may
  have arrived (a timeout) keeps it.
- **"Was it replenished?"** — each sent report remembers what it said to restock
  (`app_settings.restock_report_last` = `reportMemo`: day + the jobs' code, state, stock). The
  next report adds the sheet **Restocked since last report** (`restockedSince`): every one of
  those shoes as it is now — *Restocked* (a fast seller that is no longer a job: back in stock,
  or covered by pairs here / on pre-sell / on the way), *Still needs restock*, or *No longer a
  fast seller* (its sales fell under the line: NOT a restock). The caption carries the counts:
  "Since the 2026-12-09 report: 2 restocked · 1 still waiting · 1 new". The first report ever
  has no such sheet.
- **Send the Excel report now** (Settings & Telegram, admin): the same file to the group at
  once (`POST /api/restock/settings { sendReport: true }`). Takes no day and remembers
  nothing; sent after the evening one, it still compares with the day before (`memo.before`).
- Code: `buildRestockReport` / `restockReportPass` / `sendRestockReportNow` in
  `api/_lib/restock.js`, `sendChatDocument` in `api/_lib/telegram.js`, `reportCaption` /
  `reportMemo` / `restockedSince` in `src/lib/restock.js`. No new table.

## Pieces
| Piece | File |
|---|---|
| The maths (pure): states, covered, suggest, the Telegram text | `src/lib/restock.js` |
| The server run, the alert pass, the worker | `api/_lib/restock.js` |
| Queries + the two tables' writes | `api/_lib/db.js` (`restock*`, `saveRestockRows`, `listRestockRows`) |
| List / Refresh / Settings + chat | `api/restock.js`, `api/restock/run.js`, `api/restock/settings.js` |
| Page | `src/screens/Restock.jsx` (`.rs-*` in `styles.css`) |
| Tables | `restock_rows` (in `LIVE_TABLES`), `restock_alerted` — `scripts/db-setup.mjs`; settings keys `restock_settings`, `restock_snapshot`, `restock_run`, `restock_chat_id`, `restock_alert_seeded`, `restock_daily_day` |
| Tests | `e2e/restock.spec.js` |

## Where each number comes from
| Number | Source |
|---|---|
| **Sold** (per shoe and size, the window) | `shopifySales({days})` — every channel lands in Shopify (`shopify.md`). Cached 30 min. |
| **In stock** | `shopify_listing_variants.qty` — Shopify's copy, kept fresh by webhooks. Below zero (oversold) = 0. `ARCHIVED` = not stock. **No quantity at all = unknown**, never 0. |
| Here, not listed | our `items` with `synced_shopify` false that **the PH team will list**: the four PH exclusions apply (`PH_EXCLUDED_KINDS`, `pre_sell`, an active waitlist hold, `no_box` / `box_swap` / `issue`) because `/ph/restock` shows this number. A held pair is not cover. |
| On pre-sell | `presell_stock.qty − sold − released_qty` — Alias + StockX only, never on Shopify. **A pair RELEASED to ordinary inventory on arrival is an `items` pair from then on** (here-not-listed, then Shopify's stock, then gone) and is not pre-sell supply. Also **less** the pairs listed against an order still on its way (below) |
| On the way | `po_lines.qty_expected` on shoe orders that are `shipped`, or `draft` made in the last 45 days — **each order read ONE way**: its order-level list (`po_box_id IS NULL`) when it has one, else its labels' lines, never a replacement label (the rule of `poExpectedByKey`; an order carries both lists of the same pairs — `purchase-orders.md` "TWO lists on one order") |
| Approved to buy | approved `buy_cart_lines` on requests `approved` / `funded`, no order raised, last 21 days. **Shown, never counted.** |

**Stock is Shopify's, never `items`.** A sale on any channel leaves Shopify at once; our own
row stays unsold until someone scans it out (14,300 "synced, not sold" items against 4,884
pairs on Shopify when this was built). Counting `items` would say the Grey XLG has 136 pairs.

**A shoe with sales and no Shopify listing is "sold out".** Measured: 32 of the 34 sold-out
good sellers had no row in the copy at all — the listing goes when the last pair does. The
one thing that breaks that reading is a shoe being **pre-sold** (never on Shopify), which is
why pre-sell stock is a cover source: JA1091-100 read "sold out" with 47 pre-sell pairs left.
(A listing that EXISTS with no quantity is a different thing — `unknown`, below.)

**One pair is one pair (`netSupply`).** A pre-sell row can be listed against a purchase order
(`presell_stock_po`): those ARE that order's pairs. Worked out **order by order**, per shoe +
size:
- pairs already sold to a pre-sell buyer come off that order's count (they are spoken for).
  **A sale records its order** (`presell_sales.po_id`, cancelled sales left out) — that is what
  is used; only a sale with no order on record is guessed, and then against the orders still
  on their way first, which errs toward showing a need;
- unsold pre-sell pairs are left out of "pre-sell" only as far as that order really lists
  them. **An order with no list yet lists nothing** (a pre-sell row may be linked to one — it
  is allowed), so its pre-sell pairs stay pre-sell stock; a second order for the same size
  keeps its own pairs;
- a row and its order meet on the size's exact label, **else on its digits** (the order says
  `9`, the row `9W` — the PO guard that linked them matched them that way);
- **two codes of one shoe are one shoe** (`codeGroups`): the order says
  `315122-111/CW2288-111`, the pre-sell row `CW2288-111`, and they net against each other.
  What comes out is named by EVERY code of the group, and `aliases` (which codes are one shoe)
  is handed to `buildRestock`.

Four unsold pairs listed against a four-pair order = four of supply, not eight.

## The rules (`buildRestock`)
- **One row per shoe, whatever code each source uses** (`codeGroups` over `aliases` and the
  supply lists' SKU fields): Shopify may list a shoe under one code while the sales, an order
  or our own unlisted pairs name the other. The row is shown under the code Shopify lists;
  `codes` (a column, '/'-joined) holds every code it goes by, and the search, the scan and the
  alert history (`key` = the first code) use that. Two codes are one shoe only when a SKU
  field somewhere names both — the rule PO reconciliation and the UPC resolver already use.
- **Pairs land on the listed size**: an order's `9` goes on Shopify's `9W` row when that is
  the one listed size with those digits. A sale's `9 / Red` is size `9` even when the listing
  is gone. **"Copy the list" only emits labels a buying screen reads as a size**
  (`isSizeLabel`; checked against `parsePoPaste`).
- **Good seller** = sold ≥ `minSold` in the window (default 10 in 30 days).
- **State**, worst first: `sold_out` (sold, Shopify stock 0) · `low` (days of stock left <
  `lowDays`, default 7) · `sizes_out` (a size that sold in the window is at 0) · `unknown` ·
  `ok`. Days left = stock ÷ (sold ÷ window days); no sale = no pace = `null`, never "infinite".
- **Every decision compares whole numbers (`lastsUnder`: pairs × window against days ×
  sold) — never the division, and never the number on screen** (`daysLeft`, one decimal).
  10 pairs at 43 a month is 6.98 days: it reads "7 days" and it IS under 7. 18 pairs at 18 a
  week IS 7 days and is not under 7, though `18 / (18 / 7)` is 6.999999999999999.
- **`unknown`**: a size Shopify lists with no quantity (inventory not tracked) on a shoe that
  would otherwise read low or out. Not a job, never alerted, and **no Buy number on any of
  its sizes** — the copy list is not offered; the page says why.
- **No list to copy has three different reasons** (`buyListNote`), and the page must not mix
  them up: `unknown` (above); `no_size` — pairs ARE needed but the sales carry no size ("About
  12 pairs more would cover 30 days… which sizes is not known"); `covered` — "Nothing to buy".
  A sold-out shoe whose sales have no size used to read "nothing to buy".
- **Sizes meet whatever the label's shape.** A sale is named by the variant's whole title
  (`9 / Red`), a listing by its size option (`9`): a sale takes its exact label, else the part
  of it that is a size the shoe lists. **The "No size" row** (`Default Title`, a sale whose
  line named no size, an order line with no size) holds whatever has no size — sales, stock,
  unlisted, pre-sell and incoming pairs alike — so the sizes always add up to the shoe.
  Beside real sizes it is never "out" and has no Buy number; its pairs still count for the
  SHOE (10 incoming pairs with no size cover the shoe, and are assigned to no one size).
- **Covered** — buying more is not the next step. `sold_out` / `low`: unlisted + pre-sell +
  on-the-way pairs bring the days up to `lowDays`. `sizes_out`: every size that is out has at
  least one such pair (the shoe already has days of stock, so days cannot be the test).
  Covered shoes are hidden unless ticked, and never alerted.
- **Buy** (per size) = sold − stock − cover, floor 0: another window of the same sales. A
  starting number. "Copy the list" gives `STYLE` + `size x qty` lines — the paste format of
  a purchase order and a buying request.
- A style is matched without punctuation (`styleKey`); a two-code pair (`A / B`) lands on
  the first code the list knows. Sizes match on the exact label.
- Every shoe that **sold in the window or is listed on Shopify** is saved (≈ 1,400), so a
  search or a scan finds any shoe we carry — its stock, zero sold, no pace. Only a good
  seller that is low or out is a job.
- The list shows 200 at a time and says when there are more ("Show 200 more"), with no
  ceiling: the last shoe is always reachable.
- A barcode that cannot be resolved closes the shoe that was open: its list to buy is not the
  answer for the box now in hand.
- The search box answers to its LATEST submit only: a barcode that resolves slowly cannot
  put its shoe back on screen after a newer scan or a typed search.
- **Digits typed into the search box are tried as a style code first** (`315122111` =
  `315122-111`); only when no shoe answers to them are they looked up as a box barcode
  (`/api/upc-search`). A barcode's shoe is opened with the scanned size highlighted. The row
  is matched without punctuation and by ANY of the codes the resolver names — `sku` (one code,
  or both joined) and `skuOptions` (both, when our own stock picked one for `sku`). **A barcode that resolves to nothing says what to
  do** ("type the style code printed on the box label") **and leaves a `scan_failures` row**
  (`screen: 'restock'`), fire-and-forget.

## The run is on the server
`runRestock` (one at a time per process) → state in `app_settings.restock_run`
(`running` / `done` / `error`, who, counts) → `saveRestockRows` replaces `restock_rows` whole.
The page reads the table and follows it with `useLive(['restock_rows', 'app_settings'])`.
**Refresh** starts a run and returns; closing the tab stops nothing. About 20–30 s for 30
days (~6,600 orders).

**The save is one transaction** (`saveRestockRows`): every row, the removal of what this run
no longer has, and `app_settings.restock_snapshot` — the window, the two numbers and the
counts THESE rows were made with. A failure anywhere leaves the old list and its note as they
were. Saves are taken one at a time across instances (an advisory lock for the transaction),
and **a run that STARTED before the list now saved is turned away** (`superseded`): an older
run finishing late must not put back the list — and the window — a newer one replaced.
Every run has an id (`gen`, a UUID, on each row and in the note): two runs can start in the
same millisecond, so the time cannot tell their rows apart — what is not of THIS publication
goes. A note that cannot be parsed does not block the save that replaces it.

**The run status is the latest run's** (`setRestockRun`): written only when it is not older
news than what is there, so an older run saying "running" or "error" late cannot hide a newer
run's "done". **The list and the status use ONE order** (`restockRunOrder`: start time, then
the run's id), so two runs that start in the same millisecond are not a tie and both always
name the same run.

**A read is one saved list** (`readRestockView`, `readRestockJobs`): the rows, the counts and
the note come from a single REPEATABLE READ transaction, so a refresh that commits between
two statements is not seen by the later one. **The page and the Telegram text label rows with
THAT note's window — never with settings changed since, and never with a default**
(`snapshotOf` / `exactSettings`: the three numbers exactly as recorded, nothing repaired — a
note saying 45 days is not turned into 30). A note that is missing, unreadable or not
supported means the API answers 500 and the alert pass sends nothing, rather than "sold 12"
under a number of days we are guessing.

**A failed or partial read never replaces the list** — each ends in `error`, the last good
rows stay, and there is no alert pass:
- the settings could not be read (`readRestockSettings` throws; never-saved = the starting
  numbers, a FAILED read is not);
- Shopify not set up, a sales error, a missing `read_orders` scope;
- **a sales page that answered but could not be read** (a 200 with no orders list): the shared
  reader stops there, so what it returns is part of the sales. `shopifySales` now says
  `complete` (true only when every page gave its orders, a page marker that SAYS whether
  there is more, and every order's line items — the one addition this feature made to it;
  other callers are unchanged) and the run requires it. An empty window that WAS
  read to its end is a real answer;
- **our stock copy is not a complete one** (`stockCopyComplete` on `shopify_listings_check`):
  a webhook can write one product before the first full read ever ran, and a full read
  Shopify cut short writes what it got — in both, a shoe missing from the copy is not sold
  out. Complete = a full read finished un-truncated, or such a one finished before the read
  now running / just failed (`listings-watch.js` `prevFullRead` / `lastGoodFullRead` carry
  `truncated` through every start, failure and retry — the only change this feature made to
  that worker). **Positive evidence only**: a record that does not SAY its read was whole —
  one from before the flag existed included — does not count, and "not said" is never turned
  into "whole"; the next finished read (≤ 30 min in production) settles it;
- an empty stock copy;
- a **truncated** sales read (Shopify's 15,000-order stop in `shopifySales`) — it would drop
  every shoe that only sold in the missing days. The window choices stop at 60 days for that
  reason.

## Telegram
The alerts go to **one group**, not to people (owner, 2026-12-05: "I will just set the group
chat") — so this is not an `alertUsers` event and has no 🔔 switch. The chat is saved on the
page (Settings & Telegram, admin only; `app_settings.restock_chat_id`) **and comes from
nowhere else**: no env fallback, and a setting that cannot be read throws (nothing sent,
nothing recorded) rather than falling through to some other group. No group saved = the page
says nothing is being posted. Send a test / Send the list now are there too.

`restockAlertPass`, after every good worker run. **One pass at a time across every server
instance** (`withRestockAlertLock`): a Postgres SESSION advisory lock on its own connection,
held while the pass runs. It has no lease to run out while a send waits on Telegram, nobody
else can release it, and a dead process frees it. A pass that finds it taken does nothing —
the holder is doing this work, and the next pass reads the newest list. (An earlier build
used the `locks` table with a 3-minute lease, then lock-free claims; each let two passes
interleave in some order. Run alone, there is no "older pass" to undo a newer one's record.)
The claims (`claimRestockSoldOut`, `claimRestockDay`) and the "only while my list is still
the saved one" guards on the clean-up (`forgetRestockAlerted`, `clearRestockSoldOut(…, gen)`)
stay as a second line.

**Where a message goes is decided when it is DISPATCHED** (`sendToChatLazy`): the saved group
is looked up when the message's turn in Telegram's queue comes, so a group removed or changed
while it waited is respected for the sellout message and the daily list alike.

**A claim is given back only when the message certainly did not go** — Telegram answered with
a refusal, or it was never tried (no group / the group could not be looked up). After a
timeout it may have arrived with only the answer lost: the claim is kept, because once,
perhaps unseen, is better than twice.

`restock_alerted` is keyed by the code WITHOUT punctuation: the same shoe is `IO2463-102` while listed and `IO2463102` once only its
sales name it, and that is not a second sellout.
- **Sold out, at once** — a good seller, not covered, that is `sold_out` and has no
  `sold_out_sent_at`. One message for all of them in that pass.
- **The daily list** — from 09:00 EST (`RESTOCK_DAILY_HOUR_EST`), everything low or out,
  new ones first, then a count. The day (`restock_daily_day`) is claimed before the send and
  given back if Telegram refuses, so a refused list goes out on the next pass instead of
  being lost. **Once Telegram has it, the day stays taken** even if recording what was on it
  then fails (tried twice): the cost is extra 🆕 marks tomorrow, never a second list today.
  The group is read again just before this send, so a group removed or changed while the
  sellout message was going out is respected. (A crash between the claim and the send loses
  that one message; the next daily list carries the shoe.)
- 🆕 = not on the last daily list, got worse since it, or another size went out since it —
  measured against `daily_state` / `sizes_out`, which move ONLY when a daily list carried the
  shoe. (`state` moves every pass; comparing against it lost every change that happened
  between two lists.)
- **One message, always**: names are cut at 70 characters, a long run of sizes at 12, and
  shoes are added only while the text Telegram will receive (entities and tags counted,
  `tgLength`) stays under 3,900 of its 4,096; the rest is "…and N more on the Restock page".
- `restock_alerted` is what makes a shoe news once: stock back above zero clears
  `sold_out_sent_at`; leaving the list (restocked, covered, no longer a good seller) deletes
  the row. A refused send gives the shoe back, so the next pass tries again.
- **The link in every message is `/restock`**, for every role: a PH account following it
  lands on its own Restock page (`phPageForPath` treats `/restock` as `/ph/restock`).
- **The first pass ever posts nothing** (`restock_alert_seeded`) — no sellout message and no
  daily list, whatever the hour: everything already out is recorded quietly. The next pass
  after 09:00 sends the one daily list.
- **No chat = nothing sent, but still recorded**, so saving a chat later releases no backlog.
- The Refresh button and the settings save never post. Only the worker does.

## Worker
`startRestockWorker` (server.mjs): every 30 min (`RESTOCK_EVERY_MIN`, min 10), first tick
after 2 min. **Production only (`RAILWAY_ENVIRONMENT_NAME`), and nothing forces it on
elsewhere** — it is the one thing that posts by itself, and dev and prod share one bot.
`RESTOCK_WORKER=off` stops it in production. On a dev machine the list only moves when
someone presses Refresh, and nothing is ever posted unless an admin presses a send button.

## Who
`requireRole(['warehouse', 'ph_team'])` on all three endpoints (admins pass); suppliers 403.
Every POST to settings is admin only. The page shows no cost or price.

## Known limits
- About 1 % of units have no style code in their Shopify title (`unmatched_units`) and count
  for no shoe.
- Cancelled orders are still in `shopifySales` (it is shared with the advisor and the Payout
  Calculator and was left as it is), so a sold count can be a pair or two high.
- A size that was at zero for part of the window sold less than it could have, so its pace —
  and its Buy number — is low.
- "Copy the list" copies; it does not open a buying request with the lines filled in.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`) found and fixed:
- **A first load that failed left "Loading…" in the top text and no way to read again** (list,
  Gallery, Settings) → "The list was not loaded. ↻ Try again" (`rs-load-failed`,
  `lsg-load-failed`, `rs-set-wait`). Pressing Refresh there would have started a whole server run.
- **An empty Restock list always said "no good seller is low or sold out"** — also when only the
  picked group was empty, or when every job was already covered and hidden by the unticked box.
  `emptyListText` now says which: the group is empty (press All; the covered count is of the
  whole list, so it is not quoted under a group), or the N covered shoes are left out (tick the box). "Not worked out yet" is now said before a search's "no shoe matching".
- **A barcode lookup that did not RUN (429, 5xx, the network) was reported as "not a barcode we
  could identify" and recorded in `scan_failures` as `not_found`.** Only 404 / 400 from
  `/api/upc-search` is a barcode not found now; anything else says "could not be looked up: …
  Scan it again" and records nothing.
- **Gallery: "Reading the sales… about two minutes" stayed for ever when the server's read
  failed** (the read leaves no word for the page). After five minutes with no newer saved sales
  the button is given back with a yellow line (`lsg-read-note`). Known limit, not fixed (it would
  need a saved run state): the page still cannot say WHY the read failed.
- A scan while the guide is open is not taken, and the line under the search box says so.
