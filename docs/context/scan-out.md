# Scan Out (every pair that leaves the building)

Screen `/scan-out` (`src/screens/ScanOut.jsx`) — Home → **Sell & Ship → Scan Out**. Warehouse +
admin (PH and suppliers get 403). Server: `api/scan-out.js`, the "Scan Out" block at the end of
`api/_lib/db.js` (`scanOutPair`, `undoScanOut`, `scanOutToday`), table `scan_outs`.
Tests: `e2e/scan-out.spec.js`. Built 2026-12-17.

## Why
After the recount **our system is the master inventory** (owner, 2026-12-17; II only creates
listings). Receiving adds to our count; something has to take away. On production, in the 14 days
to 2026-12-16, 2,551 pairs were received and 5 status changes of any kind were recorded, against
roughly 3,500–4,300 Shopify orders a month: pairs leave without being recorded, so the count
drifts. The owner dropped matching an order to a sticker — **scan the sticker on every pair that
leaves, and record it as out.**

## What it does
- **One page in place of Mark Sold + Mark Shipped.** Their Home cards are gone; `/sold` and
  `/shipped` (`StatusScanPage`) still open by address and are unchanged.
- **A scan is saved the moment it is made** (`POST /api/scan-out { vin }`, one transaction per
  pair). There is no list to submit — the complaint behind the Recount ("an intake left
  unsubmitted on a warehouse phone") applies to shipping too.
- The pair goes to **`shipped`**, exactly as Mark Shipped does it: the four listing flags are
  cleared, a `status_change` event (`{ status:'shipped', from, scanOut:true }`) and the cascade
  `ph_update` are written. Its shelf is not touched (as `bulkSetStatus`).
- **Accepted** (`SCAN_OUT_ALLOWED`, checked under the pair's row lock): `in_stock`, `needs_shelf`,
  **`sold`** and **`pre_sold`** (they ship like any other), and **Probably Sold** (`missing`: it
  was thought gone, but it is in someone's hand and leaving — kept as `prev_status = 'missing'`;
  my choice, flagged to the owner).
- **Refused, with what to do:** a box barcode / anything that is not a sticker (400); a sticker no
  pair wears (404 — the screen asks `checkVin` and says what the roll sticker is); a pair held by
  an open inbound issue or in status `issue`; a `box_swap` pair; an empty shoe box (batch kind
  `boxes`, or status `used`); a **no-box** pair; a **returned** pair; any other status; a pair
  **already shipped** (409 — "already scanned out by X at …", or "already marked Shipped (not
  from this page)" when another path shipped it, `already.viaScan`).
  Every refusal is kept on the screen's "not saved" list AND written to `scan_failures`
  (`screen: 'scan-out'`) **by the server**, so the row does not depend on a second request
  from the phone; only a non-sticker scan stopped in the browser is logged from the client.
- **Undo** (`POST { undo: scanId }`): the pair returns to exactly what it was — previous status
  and the four listing flags (`scan_outs.prev_status / prev_flags`). Only the latest scan of a
  pair, only while the pair is still shipped; a warehouse user only their own scan within
  **30 minutes** (`SCAN_OUT_UNDO_MINUTES`), an admin any. **Past the 30 minutes the
  listing flags are NOT restored** (status only): what the stores hold by then is unknown, so PH
  re-lists. "↶ Undo last" takes back this person's newest scan.
- **Today, in EST** (`GET /api/scan-out`): You today · Everyone today · **Pairs ordered today**
  (pairs on `shopify_order_index` rows ordered today and not cancelled — one `lines` entry is one
  pair) · Errors, and one sentence comparing the two totals. **Two totals side by side; no order
  is matched to a pair.** Then today's scans (this person's; admins can switch to everyone) and a
  per-person line.
- Live: `scan_outs` is in `LIVE_TABLES`; the page also re-reads on `shopify_order_index`.

## Table
`scan_outs` — `item_id, vin, sku, size, name` (as they were at the scan) · `prev_status`,
`prev_flags` jsonb · `username`, `user_name` · `created_at` · `undone_at`, `undone_by`.
**Needs `db:setup` on prod before the code deploys.**

## Not built (next, with the owner)
- On hand / Committed / Available and the order catch-up are built: `order-ledger.md`.
- Retiring `/sold` and `/shipped` once the floor has moved to Scan Out.

## 2026-12-17 — Undo says so on the pair's history
Undo adds a `ph_update` line under the scan's "Shipped — removed from Intelligent Inventory & all
stores": "Scan out taken back — the pair did not ship." + either "Its listing marks are as they were
before the scan." (inside the 30 minutes) or "It is NOT marked as listed any more: list it again."
(an admin undoing an older scan: the flags stay off).

## Page-guide QA (2026-12-25)
Found in the scenario review before the "?" guide (`page-guide.md`), fixed with it:
- **The scan field is never closed while a scan is being saved.** Scans line up (`chain` ref)
  and are saved in order; before, a gun's next scan was typed into a disabled field and lost.
- **Today's list that cannot be read** says so with "Try again" (`loadError`); it used to say
  "Loading…" until the next live tick. Scanning works meanwhile.
- **A take-back that fails is said aloud** (tone + the page's own failure block), and names the pair.
- **Undo guard:** a scan-out is taken back only when the pair's newest `status_change` event is
  that scan's own (`scanOut: true`). If the status was changed after the scan and reads Shipped
  again by another road, undo is refused (409) with the sentence to set it on Inventory.
Tests: `e2e/floor-undo-guards.spec.js`, `e2e/page-guide-floor.spec.js`.

## 2026-12-29 — a scan is tied to its order (order ledger, part 2)
Full rules: `order-ledger.md` → "Scan Out ties the pair to its order". **Only where the order
ledger is on and its start is set** (`GET /api/scan-out` answers `ledger: true`); everywhere else
this page, `scanOutPair` and the API's answers are exactly as described above (no `ledger` key and
no order fields on a scan).
- The scan field also takes a **shipping label**: `POST { label }` names the order (platform,
  number, shoe, size, ship-by) and the page says to scan the pair; then `POST { vin, label }`.
  A pair that does not fit the label's order is refused and nothing is saved.
- A sticker with no label: the one order without a label that fits is taken; two or more → 409
  `{ choose }` and a dropdown (platform · order number · ordered); orders that have a label →
  "Scan the shipping label first", with the same dropdown so shipping is never blocked.
- No order waiting for that shoe + size → the scan is saved as before, `order_state = 'no_order'`.
- A pre-sell pair (`pre_sold`, or `items.pre_sell`) with no label: never matched by shoe + size, saved as
  `order_state = 'presell'` (its order is on Alias / StockX directly, not in Shopify).
- Undo reopens the order unit. The same `scan_outs` row carries `order_unit_id`, `order_state`,
  `matched_by`, `unit_was`, `note`. **Needs `db:setup` on prod before the code deploys.**
- Refusals are sentences that say what to do, and each leaves a `scan_failures` row
  (`screen: 'scan-out'`); a `choose` answer is a question, not a failure.
- Orders to ship and the Cancelled order button are NOT on this page: `/orders-to-ship`.
Tests: `e2e/order-ledger-scan.spec.js`; `e2e/scan-out.spec.js` unchanged.

## Page-guide QA (2026-12-30 EST) — the guide once the ledger is started
The "?" has one object per reader and per ledger state (`page-guide.md`, "Scan Out and Inventory
with the order ledger"); not started = the texts from before the ledger. Fixed with it:
- **A question that was open is no longer thrown away.** "Choose the order" / "Scan the shipping
  label first" for pair A used to vanish when ANY other pair was saved (nothing on screen, A never
  scanned out). Now only A's own save closes it; when another pair needs the card, A is added to
  "scans not saved" with "was not scanned out: no order was chosen for it … Scan it again".
  (That line is on the screen only: `scan_failures` has no reason for it.)
- **Not known yet = not started.** Before today's list answers, or when it could not be read, a
  code that is not a sticker is refused on the screen exactly as before the ledger (no request).
  A label is read only once the page KNOWS the ledger is started (`ledgerOn === true`).
- The totals line said "Each pair you scan is tied to its order." (false for a scan with no order):
  now "A pair you scan is tied to the order that waits for it; the order is named on its line below."
