# Stadium Goods Check — the daily file of Stadium Goods orders that share a shoe + size

Built 2026-12-24. Owner: "generate an Excel file daily … which Stadium Goods orders are for a
shoe and size also sold on other platforms, so they can use it as a checklist or a guide", for
the time "after the last order pulled the day before until the morning". The case behind it:
Vans LX Old Skool 36 (VN000E8VIZQ) size 10.5 — 15 pairs, 15 sold on GOAT + StockX by Dec 21,
then Stadium Goods sent a 16th order 13 hours later (#40774) and the warehouse shipped it.

**Why it happens.** Stadium Goods holds a sale on its side (up to ~15 hours for Farfetch) before
it reaches Shopify. In that time the same pair sells elsewhere. The late order then has no pair.
It must not be packed; Stadium Goods is asked to cancel it. The file is for whoever prepares the
Stadium Goods labels (owner + Alex: nothing here may depend on the packing table using a new
screen). The hand check with the same rule is the `/sg-oversell-check` skill (browser, Shopify
admin history); this is the server's version of it.

Pages: `/sg-check` (admin + warehouse home) and `/ph/sg-check` (PH). `src/screens/SgDaily.jsx`.
Read-only: nothing is changed on Shopify and nothing is sent to Stadium Goods.

## What it is made from — our own tables, no Shopify call
- **`shopify_order_index`** (cancellations.md): every Shopify order with its `platform`
  (`sg` = app "My Store: SGAPP", `alias` = GOAT, `stockx`, …), `lines` (`style`, `size`, `name`),
  `ordered_at`, `cancelled_at`, `numbers` (the marketplace's own number, e.g. `CK…`),
  `slip_numbers`. Kept by the 5-minute sync and the order webhooks.
- **`shopify_listing_variants`**: our copy of Shopify's stock per size (`qty`, can be negative).
- **`shopify_stock_log`** (NEW): every count Shopify reports for a size
  (`inventory_levels/update` → `api/shopify/webhook.js` → `logShopifyStock`), as it arrives:
  `sku` (the variant's SKU), `location_id`, `available`, `at` (= the message's own `updated_at`,
  Shopify's time, not ours — a late delivery must not move a count onto another order). The count
  is PER LOCATION: a size's count over time is the sum of each location's latest (`totalCounts`).
  Shopify keeps this history only in its admin
  pages; our own copy is what lets the server say what a size showed RIGHT AFTER an order.
  Recorded from the deploy onward — an order from before has no number. Kept 45 days,
  except each listing + location's LATEST count, which is kept however old: the size's history
  starts from where every listing stood before the window (two live listings of one size are
  summed into one series, `buildSgDaily`).
- **`items`**: pairs our records hold for the shoe + size (not sold / shipped). A guide only:
  GOAT and StockX orders are never marked packed in Shopify, so it is not "pairs free".

`readSgDaily` (db.js) reads all of it in one REPEATABLE READ snapshot; `buildSgDaily`
(`api/_lib/sg-daily.js`) turns it into rows with the pure rules in **`src/lib/sgDaily.js`**.

## Two windows (they are different things)
1. **Which Stadium Goods orders are in the file**: `from` → `to`. The daily file runs from where
   the LAST file ended (`app_settings.sg_daily_last.to`) to the moment it is made, so no order
   is skipped or listed twice whatever time the pulling stopped. It READS from 2 hours before
   that (`OVERLAP_MS`) and leaves out the orders the last file listed (`sg_daily_last.seen`):
   our order copy runs up to 5 minutes behind Shopify, and an order heard of after a file was
   made would otherwise fall between two files. With no earlier file: from
   3:00 PM EST the day before (`defaultFrom`). The page takes any From / To (EST wall-clock
   values, `estInstant` / `estInput`; at most 14 days).
2. **How far back other platforms are looked at**: 7 days before each Stadium Goods order
   (`LOOKBACK_DAYS`), up to the end of the window (`to`). Cancelled orders are left out.
   (Proposed by the earlier session, never confirmed by the owner — one constant.)

## The verdict (`sgVerdict`) — one per Stadium Goods order line
| Verdict | When |
|---|---|
| **Hold. Do not pack.** | Shopify's count for the size went **below zero right after the order** (lowest logged count from 1 minute before to 30 minutes after it, **or until the next order for the same size** — `lowestAfter`; II puts stock back within minutes, so "now" alone hides it). With NO count recorded for the order: the size is below zero now. An order whose own count was zero or more is never held for a later order's shortage. |
| **Check by hand before packing.** | The count went below zero while ANOTHER order for the size arrived within the same minute (`CLOSE_MS`: one of them has no pair, a count cannot say which). Or: no logged count, the size is at zero or gone from Shopify now, AND another platform sold it BEFORE this order arrived. |
| **OK to pack. Other platforms sold this size too.** | Other platforms sold it in the look-back and nothing above applies (a logged 0 right after = this order took the last pair). |
| **OK to pack.** | Nobody else sold the size in the look-back. |
| Cancelled on Shopify. Do not pack. | `cancelled_at` is set. |

**A size deleted from Shopify** (II often deletes a size once it sells out, and its listing row
goes with it): every logged count also carries the shoe + size it was for (`style_key`, `size`,
written with the count from our copy of the listing, else from that SKU's last logged row), so
the size's history is still found (`readSgDaily` → `gone`) and the order is judged from its own
count — a −1 is a Hold, a 0 means it took the last pair. "Shopify now" reads "Not on Shopify".
Only a deleted size with NO recorded count is still a hand check. (This is what the
`/sg-oversell-check` skill needs Intelligent Inventory's Linked / Unlinked page for.)

**Pairs, not lines**: a line for 2 pairs counts 2 (`lines[].qty`, saved by the order index only
when above 1, from 2026-12-24 on; older rows count 1). **An order is packed whole**: one shoe on
hold holds every shoe on that order. Two live listings of one size are one stock (counts added).

A "Hold" is certain. An "OK" means nothing we can see says otherwise — the file cannot know
whether a GOAT / StockX order was already packed or whether the pair is on the shelf.
**Until the stock log has run for a while, "Check by hand" is common** (measured on the local
copy with no log: 15 of 60 orders in two days); once counts are logged, a size at zero with a
logged 0 right after the order reads "OK … shared".

## The file (`sgDailySheets` → `buildXlsxBook`)
`Stadium-Goods-check-YYYY-MM-DD-HHmm-EST.xlsx`, four sheets: **Stadium Goods orders** (verdict
coloured, holds first, in the report layout of `src/lib/xlsx.js` — a title with the window and the
summary, borders, a wrapped header, a red / amber tint across hold / check rows, landscape print: order + marketplace number, slip number, shoe, style code, size, arrived,
same shoe + size on other platforms, Shopify right after the order, Shopify now, pairs on our
records, why) · **Other platform orders** (each matching order, before / after) · **What each
verdict means** (and what to do) · **About** (the window, the counts, what each column is, what
the file cannot know). The page's Download builds the same workbook in the browser.

## The daily file on Telegram
Settings on the page (admins): chat id, hour (EST, default 7), switch — `app_settings.sg_daily`.
**Off until a chat is saved and the switch is on; no env fallback.** Worker
`startSgDailyWorker` (`server.mjs`), production only (`SG_DAILY_WORKER=on|off` to force): every
5 minutes; from the saved hour, one file per EST day (`sg_daily_day`, taken in one conditional
write; given back only on a send Telegram refused). "Send the file now" does the same at once
and also moves the window on. The same worker prunes the stock log daily.

## Against the `/sg-oversell-check` skill
Same rule (the count went below zero when the order came in), read from our own record instead
of Shopify's admin pages in a browser. What the skill still has and this does not: orders from
BEFORE the log started, and Intelligent Inventory's Linked / Unlinked as a second source (II has
no interface our server reads). Owner 2026-12-24: run both for a few days and compare before the
skill is dropped for daily use — the file has not produced a Hold on live data yet.

## Not built (asked of the owner, no answer yet)
- **Held orders do not carry over** to the next file, and there is no "released / cancelled" mark.
- Recipients and the hour are settings, not decisions: nobody has said who gets it or when
  Aurelia sends the Stadium Goods labels (Alex's three timing questions are unanswered).
- Reading GOAT / StockX's own order status ("already packed") — offered as later work.

## Endpoints
- `GET /api/sg-daily?from=&to=` — warehouse / PH / admin. `{ rows, matches, counts, from, to,
  logSince, last, canEdit, settings? }` (`settings` for admins only).
- `POST /api/sg-daily/settings { on?, chatId?, hour? }` or `{ sendNow: true }` — admins only.

Needs `db:setup` BEFORE the deploy (`shopify_stock_log`): the webhook's insert is best effort
(logged, never thrown), but the page's read fails without the table.
Tests: `e2e/sg-daily-pure.spec.js` (rules, no DB; in `playwright.pure.config.js`),
`e2e/sg-daily.spec.js` (endpoints, access, the page).

## Page-guide QA (2026-12-28 EST)
Fixed in `src/screens/SgDaily.jsx` before its "?" guide (`src/lib/help/sgDaily.js`) was written:
- **A read that failed over an earlier list** (a To before From, more than 14 days, a server
  error) left the earlier orders on the screen under two boxes showing the time just asked for,
  and nothing said which time the list was. A grey line under the red message now says "The list
  below was not changed. It still shows the Stadium Goods orders from … to …" (not shown when it
  was only the Excel file that failed).
- **A first read that failed** showed the red message alone; it now adds "The list was not
  loaded. Check the two times, then press “Show”."
Not changed: pressing "Show" after a read keeps the "until" time of that read (the boxes are
filled from the answer), so new orders need "Since the last file". The guide says so.
