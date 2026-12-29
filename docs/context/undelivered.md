# Undelivered Tracking + courier links

Screen `src/screens/Undelivered.jsx` at **`/undelivered`** (warehouse home → Receiving
Shipment Orders) and **`/ph/undelivered`** (PH home → Purchase Orders). Endpoint
`GET /api/undelivered?days=30|90|180|365|all` (`api/undelivered.js`, warehouse + PH; admin
auto-allowed) → `listUndeliveredTracking` (end of `api/_lib/db.js`). Rules / CSV / PDF:
`src/lib/undelivered.js` (pure; PDF reuses `tablePdf` exported from `presellReport.js`).
Added 2026-10-19. "Mark delivered" (below) added the `shipment_tracking.manual_*` columns — needs `db:setup`.

## Why
Packages went missing, and finding them meant opening every PO and online order to read
its tracking. The page lists every number still outstanding, and exports the ones to chase.

## What counts as undelivered
One row per number, from both places a number lives:
- **PO label** (`po_boxes` with a tracking #, `status <> 'delivered'`), any PO status
  (drafts included — a label made but never handed over is exactly a parcel to ask about).
- **Online order** with a tracking #, not counted in (`received_at IS NULL`), with at
  least one line not cancelled.

…and in both cases: the courier status (`shipment_tracking`, else `po_boxes`) is not
`Delivered` (whole word — `Undelivered` contains it), and **the warehouse has not
received the number** (no `batch_boxes` / `batches` row with it, case/punctuation
ignored). `days` limits to numbers ADDED in the period (po_boxes/online_orders
`created_at`). Capped at 2000 rows.

Online-order numbers are mostly **not registered with 17TRACK**, so they read
"No courier feed" — the courier link is the only status for them.

## The "it's just new" problem (owner's ask)
A number added two days ago is undelivered too, and isn't missing:
- **Every row has a tick box**, all ticked to start; the header box ticks/unticks all shown.
- **Sort newest → oldest** (default) or oldest first, by date added (`?sort=new|old`).
- **"Skip added in the last N days"** (3/7/14/30, `?skip=`) hides the newest in one go.
- Rows under 7 days old show their age in amber.
- **Only the ticked, shown rows** go into the CSV, the PDF, the pairs total and the bulk
  courier links. Ticks are page state (reset when the period changes), not saved.

Filters live in the URL (`days`, `skip`, `sort`, `src=all|po|online`, `q`).

## Courier links (`src/lib/carriers.js` + `src/components/TrackingLink.jsx`)
17TRACK is a relay and can lag the courier. Every tracking number on the PO detail,
Inbound, Online Order detail, Reconciliation, Duplicate Tracking and Undelivered pages is a
link to the **courier's own tracking page** with the number filled in.
- Courier = stored 17TRACK key / feed name (`courierKeyFor`), else the number's format
  (`detectCarrierKey`); unknown → 17TRACK's public page.
- `courierBulkLinks` groups many numbers per courier into one URL, split at the courier's
  own limit (UPS 25 newline-joined, FedEx 30, USPS 35, DHL 10, comma-joined; the rest one
  per page). The Undelivered page shows them as "UPS (8) ↗" for the ticked rows.
- Never put `TrackingLink` inside a `<button>` (the Online Orders LIST row is one, so it
  stays plain text there; the order detail has the link).
- The CSV carries the courier URL per row.

## Mark delivered by hand (`POST /api/undelivered/mark`)
17TRACK can sit on "No update yet" for a parcel the courier's own page shows Delivered.
Each row has **✓ Mark delivered** → day it was delivered (EST today by default, never in
the future) + an optional note. `markTrackingDelivered` (end of db.js):
- `shipment_tracking` gets `tracking_status='Delivered'` plus `manual_delivered_on / manual_by /
  manual_at / manual_note`, and `manual_prev` = what that row and every `po_box` with the
  number said before. The row is created if the number had none (most online orders).
- Every `po_box` with the number → `status='delivered'`, checkpoint "Marked delivered by
  hand (day) by NAME - checked on the courier's site", then `rollupPoShippedFromTracking`.
- 17TRACK auto-tracking is stopped if the number was registered.
- **A later push can't undo it**: `upsertShipmentTracking` keeps status/sub/checkpoint while
  `manual_at` is set; the list also excludes any `manual_at` number.
- **Undo** (the "Marked delivered (n)" tab, `?view=marked`): `unmarkTrackingDelivered` puts
  back `manual_prev`; a box is only reverted while it still carries the hand-mark
  checkpoint. A PO already rolled to "shipped" stays there.
- No Telegram "delivered" alert is sent for a hand mark. Warehouse + PH (admin auto).
Spec: `e2e/undelivered-mark.spec.js`.

## Not yet
- Online-order numbers aren't registered with 17TRACK (quota) — see online-orders.md.
- No "marked as lost / claim filed" state; the export is the hand-off.
- No bulk mark-delivered (one number at a time, on purpose: each is a courier-page check).

## Re-check with 17TRACK — numbers with no movement (2026-11-28)
A line under the filters: **No movement for [5] days or more → Re-check with 17TRACK**.
`POST /api/undelivered/recheck { stalledDays, dryRun? }` (warehouse / ph_team / admin; 4 a minute).
- **Stalled** (`isStalled`, `src/lib/undelivered.js`): the newest courier scan (`last_move_at`)
  is older than N days — or there has never been one and the number was added that long ago.
  Taken over **all time**, not the period the page shows; one entry per parcel; longest-quiet
  first; 800 per run (`left` says how many remain).
- **What it does:** `/gettrackinfo` (40 per call) and then exactly the webhook's writes —
  `upsertShipmentTracking` + `setPoBoxTracking`, PO roll-forward, drop-off + delivery alerts,
  `stoptrack` on what turned out delivered (never from a dev machine), the Sheet forward.
  It repairs numbers where 17TRACK has the update and its push never reached us.
- **What it does NOT do:** register, re-register or `/retrack`. Those can spend quota (one
  per number) and a retrack is allowed once per number — off until measured on one number.
  17TRACK has no "ask the courier now" call, so a parcel that is truly still comes back
  unchanged (`still`).
- **Quota: the pull is free.** Measured 2026-11-28: 41 numbers by script, then a 47-number
  run through the endpoint — `quota_used` 5,415 before and after. Every run reads
  `/getquota` before and after (`getTrackingQuota`) and prints "17TRACK quota used by this
  run: N", so this stays proven rather than assumed.
- Result line: checked / had news (delivered) / still no movement / not tracked by 17TRACK
  (most online orders — no feed) / more to go.
- **`dryRun: true`** pulls and counts but writes nothing and alerts nobody — the way to
  measure from a dev machine, whose Telegram bot is the real one
  (memory: dev + prod share one bot). The page's button always runs for real.
- Test: `e2e/undelivered-recheck.spec.js` (the rule + who may run it; the pull is never
  reachable from the suite).

### Daily at 00:00 EST (2026-11-29)

The same run happens by itself once per EST day, at the first 5-minute tick after 00:00 EST
(`api/_lib/tracking-recheck-worker.js`, started from `server.mjs`). The run itself is
`recheckStalledTracking` in `api/_lib/tracking-recheck.js` — one function for the button
and the worker.

- **Once a day, across restarts.** The day it last ran is stored in
  `app_settings.tracking_recheck_last` (JSON: day, time, counts, quota spent), claimed
  BEFORE the run. A deploy at 14:00 does not run it again; a server that was down at
  midnight runs it when it comes back; a failed run is recorded and waits for the next day.
- **Cap 4,000 numbers** (the button stays at 800). Cut-off 5 days, `TRACKING_RECHECK_DAYS` moves it.
- **Production only** by default — it sends the usual delivery alerts, and dev and prod
  share one bot. `TRACKING_RECHECK_WORKER=on|off` overrides.
- **Quota is watched.** Each run stores `quotaSpent`; anything above 0 is logged as a
  warning, and the page shows it: `GET /api/undelivered/recheck` → `{ last }` feeds the
  "Last run …" line under the button.
- Delivery alerts for parcels found delivered go out at about midnight EST.


## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`src/lib/help/undelivered.js`, `page-guide.md`) fixed:
- **A first read that failed showed "Loading…" for ever** under the red message. It now says
  "The list was not loaded. ↻ Try again" (`und-load-failed`).
- **The "Marked delivered" tab said "Nothing marked delivered by hand in this period" before
  the list was read** (and after a read that failed). It now shows Loading… / the same
  Try-again line until there is a list.
- **A full list of 2,000 numbers said nothing** (`listUndeliveredTracking` LIMIT 2000). A red
  line now says the list shows up to 2,000 numbers and older ones may be missing (`und-capped`,
  when exactly 2,000 rows came back — it does not claim more exist).

Known, not changed: the search, sort, source and skip controls do not act on the "Marked
delivered" tab (only the period does) — the guide says so. A number also leaves the list as
soon as a **receiving batch holds it**, which includes a PO batch opened with its labels as
box slots that are still waiting (`batch_boxes` rows not yet received) — so a box of an opened
PO that never arrives is not listed here. Owner to decide whether waiting slots should count.
