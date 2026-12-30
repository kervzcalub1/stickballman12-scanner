# The "?" guide on every page

Owner, 2026-12-25: *"we will create a site-wide "?" page guide … just like what we did for
recount page. The guide is adaptive to every scenario found on the screen."* The Recount
page's guided tour (`recount.md`, 2026-12-22) made shared, and rolled out page by page.

## What it is
A round **?** button fixed on the right, above the advisor robot. Its colour follows the
situation the page is in (blue = normal, amber = something to notice, red = something to do
now). Pressing it opens a **guided tour of what the screen shows right now**: one part of the
page is lit, the rest dimmed, and a card says what that part is and what to do there
(Back / Next, "2 of 5"). **Every situation** opens the full list of texts for that page.

## The three pure pieces a page provides (`src/lib/help/<page>.js`)
| Piece | Shape | Rule |
|---|---|---|
| `<PAGE>_HELP` | `{ key: { tone: 'ok'|'warn'|'stop', title, why, steps: [..], tip? } }` | one entry per situation the screen can be in |
| `<page>HelpKey(state)` | plain state → ONE key | priority order written out; what the person is DOING wins (an open edit), then errors, then the exact reason a list is empty, then things to do now, then the ordinary states |
| `<page>Tour(key)` | `[{ sel, hl, title, points }]` | `sel` is a CSS selector; **a step whose element is not on the screen is skipped**, so one tour serves every role and both layouts (desktop table / phone cards) |

The shared component is `src/components/PageGuide.jsx`:
`<PageGuide name help helpKey tour closeSignal? onScanWhileOpen? />`.
- The page works `helpKey` out from its own state on every render; when the key changes the
  open guide closes (it never explains a screen that is gone). `closeSignal` does the same for
  things the key does not see — a dialog of the page opening.
- While open, the page under it takes **no keys and no focus** (it is dimmed and cannot be
  seen). Escape closes. On a scanning page pass `onScanWhileOpen` so a scan-gun's keys close
  the guide and are reported, never swallowed (see `Recount.jsx`).
- No part on screen for the key → one card with the whole text, nothing lit.
- Styles are the Recount ones (`.rcn-help-*`, `.rcn-tour-*` in `styles.css`).
- **Recount keeps its own copy** (`HelpGuide` in `Recount.jsx`) until after the count
  (2026-12-30/31); fold it into `PageGuide` afterwards.

## The writing rule (owner, GENERAL, 2026-12-22)
Every line is a **complete sentence in plain words**: what is true, what to press, and what
happens to the line / pair after that. Button names are quoted exactly as the screen shows
them. The unit test fails a line that does not end as a sentence. Never promise a button the
viewer may not have — say what to do when it is not there.

## The process for each page (owner's order)
1. List every scenario the screen can show (states, empty states, banners, roles, both layouts).
2. Send the page + that list to **Codex for QA** (read-only), fix the bugs it finds, send it
   again — until both agree.
3. Only then write the guide for that page, and have Codex fact-check every sentence against
   the code.
4. Tests: pure ones for the key rule, the texts and the tour (`e2e/page-guide.spec.js`), plus
   one browser test that the "?" follows the screen.

## Pages done
| Page | File | Keys |
|---|---|---|
| Recount (own copy) | `src/lib/recountHelp.js` | see `recount.md` |
| PH New Inventory | `src/lib/help/newInventory.js` | loading · error · editing · empty_range · no_tab · empty_tab · empty_filters · empty_search · pulled · cut · filtered · view_only · waitlist_tab · rescale_tab · done_tab · in_progress_tab · ready |

| Inventory (list + one pair) | `src/lib/help/inventory.js` | list: loading · error · camera · rapid · staged · selection · empty · capped · view_only · open_line · ready — pair: detail_loading · detail_missing · sticker_free / used / gone / void / unknown · detail_staged · detail_closed · detail_view_only · detail |
| Receiving (+ In-Store Buying, Rescale Stock: one component) | `src/lib/help/receiving.js` | ~50 keys by step: `recent` · step 1 (shipment_start, po_linked, multibox_*, box_add / box_continue, dup_*, batch_finished…) · step 2 (items_*, line_*, sticker_*, missed_stickers, po_sheet_*, box_order_counting, rescale_*) · step 3 (review*) · step 4 (issues_*) |
| Scan Out | `src/lib/help/scanOut.js` | camera · error (a take-back that failed) · load_error · loading · not_saved · everyone · empty · no_undo · ready |
| Move Shoe | `src/lib/help/moveShoe.js` | camera · sites_failed · to_gone · sites_loading · no_destination · changing · not_moved · taken_back · load_error · everyone · moved · ready |

**Not guided, on purpose:** Shelve / Put-away, Mark Sold / Mark Shipped, Count Existing Stock —
off Home and being retired (2026-12-17/18). Tests for the two floor pages: `e2e/page-guide-floor.spec.js`.

New Inventory notes: with the red "Take these off the platforms" box on screen the key is
`pulled`, and the tour continues with the steps of the situation UNDER the box
(`newInvTour(key, under)`). The normal Edit action span carries `data-guide="line-actions"`
and the empty-state paragraph `data-testid="ph-empty"` — tour hooks; keep them.

**A new card, banner, tab or empty state on a guided page needs a key (or a tour step) there**,
or the "?" falls back to the ordinary text.

## Scanning pages (Inventory, Receiving, Scan Out, Move Shoe)
A scan gun is a keyboard. Both pages pass `onScanWhileOpen`: while the guide is open every typed
key is swallowed, and on Enter the guide closes and the page says *"The guide was open, so that
scan was not taken. Scan it again."* (a notice on Inventory, a scan flash on Receiving).

## A dialog has no key
The "?" button (z-index 61) sits under the pages' dialogs (z-index 100), so it cannot be pressed
while one is open, and an open guide is closed when one opens (`closeSignal`). The dialog's own
text is the guide there. The same goes for flashes that vanish in under two seconds: a key must
describe something that STAYS on the screen, or the guide closes by itself.

## What the per-page QA found (2026-12-25)
The scenario review before each guide is where the bugs came out — see `inventory.md` and
`receiving.md` ("Page-guide QA"). Keep doing it page by page; do not write a guide for a page
that has not been through it.

## Locate Shoe and the No Box pages (2026-12-25)
| Page | File | Keys |
|---|---|---|
| Locate Shoe | `src/lib/help/locateShoe.js` | camera · searching · search_error · sticker_none · none · capped · results_many · results_one · list_error · list_loading · list_empty · list_narrowed · unknown_open · unmatched_open · list · counts_error · start |
| No Box (the two cards) | `src/lib/help/noBox.js` (`NO_BOX_HUB_HELP`) | ready |
| Box swap | `src/lib/help/boxSwap.js` | camera · load_error · loading · problem (a yellow answer that stays) · target · empty · narrowed · narrowed_none · ready |
| Print box labels ("No Box — Not Ready") | `src/lib/help/noBox.js` (`NO_BOX_HELP`) | error · load_error · loading · empty_dates · empty · view_only · hidden · ready |

Tests: `e2e/page-guide-nobox.spec.js`. What the QA found is in `locations.md` and `no-box.md`
("Page-guide QA"). The hub mounts its own `PageGuide`; each sub-page mounts its own.

## Box Labels and Inbound (2026-12-25)
| Page | File | Keys |
|---|---|---|
| Box Labels | `src/lib/help/boxLabels.js` | camera · error · pair_gone · pair_new · pair · shoe_check · shoe_size · shoe_inventory · shoe_catalogue · start |
| Inbound | `src/lib/help/inbound.js` | load_error · loading · nothing · dates_backwards · no_match · due_on · state_on · shipment_open · stale · overdue · attention · ready |

Tests: `e2e/page-guide-labels-inbound.spec.js` (it also checks that the Inbound guide quotes
every label in `INBOUND_STATES` and `ARRIVAL_BUCKETS`, so a renamed label fails the test).

## 1ID Stickers, My Scans, Expected This Week (2026-12-25)
| Page | File | Keys |
|---|---|---|
| 1ID Stickers | `src/lib/help/vinStock.js` | loading · load_error · error · stranded · low · empty · ready |
| My Scans / Scan History | `src/lib/help/myScans.js` | load_error · loading · error (a file not made) · capped · received(_empty) · scans(_empty) · counts(_empty) |
| Expected This Week | `src/lib/help/expected.js` | load_error · loading · nothing · row_open · stale · overdue · delayed · ready |

Tests: `e2e/page-guide-stickers-scans-expected.spec.js` (it also checks that the Expected guide
quotes every label in `EXPECTED_COLUMNS`).

## Stock Check and Sold Pairs (2026-12-25 EST)
| Page | File | Keys |
|---|---|---|
| Stock Check | `src/lib/help/stockCheck.js` | camera · error · counting_no_shopify · counting_vin · counting · result_in / out / warn · resume_error · unknown · pair · sticker · shoe_error · shoe_pick_size · shoe · start |
| Sold Pairs | `src/lib/help/soldPairs.js` | error · reading · pick · incomplete · none · nothing_matches · cut · no_pair · ready |

Tests: `e2e/page-guide-stock-sold.spec.js`.

## Batches (2026-12-25 EST)
| Page | File | Keys |
|---|---|---|
| Batches (list + one batch) | `src/lib/help/batches.js` | list: list_error · list_loading · error · dates_backwards · search_error · search_busy · search_none · search · filtered · audit_waiting · list_view_only · list — batch: batch_loading · batch_error · batch_merged · batch_audit · batch_audit_held · batch_audit_view · batch_link_hint · batch_view_only · batch_open_pending · batch_open · batch_done |

A batch tied to no order has no key of its own (most batches are like that); the "link" tour
step covers it. Tests: `e2e/page-guide-batches.spec.js`.

## Rescale Requests and Inbound Issues (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Rescale Requests (list + PH's "Request Rescale" form) | `src/lib/help/rescaleRequests.js` | form: form · form_error · form_done — a count: audit_camera · audit_error · audit_scan_refused · audit_scan · audit_type — PH: editing · cancelling — list: load_error · loading · error · empty · plan_unsaved · capped · to_count · counted · ph_plan · ph_open · ready |
| Inbound Issues | `src/lib/help/inboundIssues.js` | one_missing · load_error · loading · not_done · error · one · one_opening · empty_search · empty_supplier · empty_new · empty_mine · empty_jobs · empty · capped — PH / admin: urgent · take · late · working · waiting · jobs_ph · resolved · all — warehouse: wh_jobs · resolved · wh |

Rescale Requests is a scanning page while a count is open in Scanning mode (`onScanWhileOpen`
only then). The form mounts its own `PageGuide`. Inbound Issues has two readers: `canWork`
(PH / admin) and the warehouse, and the warehouse never gets a text about Take it / Resolve.
Its dialogs have no key (`closeSignal`). Tour hooks to keep: `data-guide="audit-start"`,
`"ph-actions"`, `"status-tabs"`, `.rc-audit-warns`, and the `rc-*` / `ii-*` test ids.
Tests: `e2e/page-guide-rescale-issues.spec.js` (it also checks that the Inbound Issues guide
quotes every label in `STATUSES` and `AGE_FLAGS`). What the QA found is in `rescale.md` and
`inbound-issues.md` ("Page-guide QA").

## Costs (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Costs: the two lists + the search (`ItemCosts.jsx`) | `src/lib/help/costs.js` (`COSTS_HELP`) | upload · typed · load_error · search_error · loading · error · search · search_none · empty_zero · empty_supplier · empty · capped · zero · ready |
| Costs → Cost lookup (`CostLookup.jsx`) | same file (`COST_LOOKUP_HELP`) | loading · load_error · none_search · none · none_source · cut · search · ready |
| Costs → From emails (`CostsFromEmails.jsx`) | same file (`COST_EMAILS_HELP`) | loading · load_error · confirming · rows_failed · error · running · stalled · stale · done_check · done · done_none · not_set_up · failed · stopped · applied · no_pairs · ready |

One page, three guides: `ItemCosts` returns early for the Cost lookup and From emails tabs, so each
of those two components mounts its own `PageGuide` (their state lives in them). The same people
open all three (warehouse, PH at `/ph/costs`, admin). The only role difference is the admin-only
**Fill costs from POs** box: it has no key, only a tour step (`.cost-backfill`), which is skipped
for everyone else. The leave-without-saving question is a browser `confirm`, so it has no key.
Tour hooks to keep: `data-guide="cost-save-all"`, `"cost-zero-note"`, `"cost-capped"`,
`"cfe-start"`, and the `cost-*` / `cl-*` / `cfe-*` test ids. Tests: `e2e/page-guide-costs.spec.js`
(it also checks that every label the guides quote is in the screens' source). What the QA found
is in `costs.md` ("Page-guide QA").

## PO Reconciliation (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| PO Reconciliation (list + one order) | `src/lib/help/reconciliation.js` | list: list_error · list_loading · error · empty_search · empty_filter · empty_archived · empty · search · supplier · filtered · archived_capped · archived · to_do · list — one order: one_error · one_loading · note_unsaved · one_action_error · one_archived · one_reconciled_open · one_reconciled · one (not being received) · one_store · one_receiving · one_blind · one_resolving · one_settled · one_discrepancy · one_boxes_out · one_sizes · one_ready |

One component, two mounts (the list return and the open order), each with its own keys. Every
account that can open the page (warehouse, PH team, admin) has the same buttons, so there is no
view-only branch; the admin-only receipts card is a tour step that is skipped when it is not on
the screen. The page's questions are browser dialogs (`window.confirm`), so there is no
`closeSignal`. On one order the key order is: an unsaved note to the supplier (what the person
is doing) → a red message → where the order stands (archived / reconciled / store order / still
receiving / blind / discrepancy with its resolution state / boxes still out / sizes to review /
ready). Tour hooks to keep: `data-guide="rcn-head"`, `"rcn-lines"`, `"rcn-resolution"`, the
`rcn-*` test ids (`rcn-error`, `rcn-list-failed`, `rcn-one-failed`, `rcn-loading`, `rcn-empty`,
`rcn-tally`, `rcn-capped`, `rcn-store-order`, `rcn-note-save`) and the classes `.rcn-tabs`,
`.rcn-search`, `.rcn-filters`, `.po-card-wrap`, `.rcn-unarchive`, `.rcn-summary`,
`.rcn-no-manifest`, `.mf-print`, `.rcn-boxdiff`, `.rcn-received`, `.rcn-note`, `.po-rcpts`,
`.rcn-actions`. Tests: `e2e/page-guide-reconciliation.spec.js` (it also checks that the guide
quotes every chip `reconcileChipOf` can print, and the page's button names). What the QA found
is in `purchase-orders.md` ("PO Reconciliation — page-guide QA").

## Online Orders (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Online Orders (list + one order + the form) | `src/lib/help/onlineOrders.js` | list: load_error · loading · empty_search · empty_expected / ordered / followup / partial / cancelled · empty · wh_empty · capped — PH / admin: ph_followup · ph_refunds_waiting · ph_ordered · ph_expected · ph_partial · ph_cancelled · ph_all — warehouse: wh_expected · wh_ordered · wh_followup · wh_other · wh_all — one order: order_load_error · order_loading · order_refused — PH / admin: order_chase · order_receipt_differs · order_parcel_loose · order_ordered / shipped / delivered / cancelled — warehouse: wh_order_ordered / shipped / delivered / cancelled — form: form_load_error · form_loading · form_error · form_new · form_edit |

Three screens in one file, told apart by `screen: 'list' | 'order' | 'form'`. Each mounts its own
`PageGuide` (the list, `OrderDetail`, `EditLoader` while it loads or fails, `OrderForm`). Two readers:
`canEdit` (PH / admin) records, cancels and chases refunds; the warehouse reads and counts in, and
no `wh_` text names a PH-only button (the spec checks it). The page's dialogs have no key
(`closeSignal` = the open dialog's kind; the form's "Tracking number already used" too). Not a
scanning page. Tour hooks to keep: `data-guide="oo-new"`, `"oo-followup-sum"`, `"oo-order-actions"`,
`"oo-pairs"`, `"oo-gone"`, `"oo-history"`, `"oo-receipt"`, `"oo-parcels"`, `"oo-form-top"`,
`"oo-form-lines"`, `"oo-form-money"`, `"oo-form-actions"` and the `oo-*` test ids (the two loading lines
`oo-order-loading` / `oo-form-loading` included). `LIST_CAP` (200)
lives in the help file and must match `listOnlineOrders`'s limit. Tests:
`e2e/page-guide-online-orders.spec.js` (it also checks that the guide quotes every `STAGE_LABEL`, the
tab names and the refund labels). What the QA found is in `online-orders.md` ("Page-guide QA").

## Undelivered Tracking, Duplicate Tracking, Order Cancellations (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Undelivered Tracking | `src/lib/help/undelivered.js` | load_error · loading · rechecking · error · marked · marked_empty · empty · empty_search · empty_skip · empty_source · capped · rechecked · none_ticked · ready |
| Duplicate Tracking | `src/lib/help/dupTracking.js` | load_error · loading · error · focus_gone · empty_search · empty_supplier · empty_open · empty_handled · empty_all · capped — admin: to_close — warehouse / PH: waiting — handled |
| Order Cancellations | `src/lib/help/cancellations.js` | load_error · loading · editing · edit_error · row_error · error · empty · empty_search · empty_filters · capped · missing · all_sent · ready |

Each page mounts its own `PageGuide`. None is a scanning page. Their dialogs have no key
(`closeSignal`: "Mark delivered"; "Close this duplicate"; the photo, "Mark all" and "Add by
hand"). Duplicate Tracking has two readers: only an admin gets the text about “Close…”
(`to_close`); the mount passes `fallback="handled"` because the page has no `ready` key.
On Cancellations a row tells the page what it is doing (`onState(id, { editing, failed })`),
so an open edit wins the key. Tour hooks to keep: `data-guide="und-view" / "und-sort" /
"und-source" / "und-list" / "und-marked"`, `"dup-status" / "dup-close" / "dup-reopen"`,
`"cx-period" / "cx-chips" / "cx-mark-all" / "cx-list" / "cx-mark" / "cx-edit"`, and the
`und-*` / `dup-*` / `cx-*` test ids. Tests: `e2e/page-guide-tracking-cancellations.spec.js`.
What the QA found is in `undelivered.md`, `receiving.md` ("Duplicate tracking numbers") and
`cancellations.md` ("Page-guide QA").

## Pre-sell (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Pre-sell (`/presell`, NOT Pre-sell Listings) | `src/lib/help/preSell.js` | load_error · loading · error (a refused scan / number / button) · reread_failed · none · work_empty · done_empty · done · no_id · ready |

Only the warehouse and the admins open the page and both have every button, so no key is split
by role. Its four dialogs (free, not pre-sell, hold a shoe, put a 1ID on) have no key
(`closeSignal`). It is a scanning page (`onScanWhileOpen`). Tour hooks to keep:
`data-guide="presell-intro"`, `"presell-done-note"`, the test ids `presell-error`,
`presell-load-failed`, `presell-loading`, `presell-empty`, and the `.presell-*` classes.
Tests: `e2e/page-guide-presell.spec.js`. What the QA found is in `pre-sell.md` ("Page-guide QA").

## Deleted, Empty Box Stock, In-Store Listing, Stadium Goods Check (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Deleted | `src/lib/help/deleted.js` | loading · load_error · history_open · dates_backwards · empty_search · empty · capped · filtered · ready |
| Empty Box Stock | `src/lib/help/boxStock.js` | load_error · loading · empty · no_match · filtered · ready |
| In-Store Listing | `src/lib/help/instoreListing.js` | load_error · loading · error (a tick not recorded) · empty_range · all_listed · capped · needs_only · to_list · all_done |
| Stadium Goods Check | `src/lib/help/sgDaily.js` | loading · load_error · stale (a read failed over an earlier list) · file_error · empty · no_match · hold · check · ready |

All four are read-only pages except In-Store Listing's three store buttons, which only RECORD a
listing done by hand. `DELETED_CAP` (500) and `INSTORE_CAP` (5000) live in the help files and
mirror the server's `LIMIT`s: the page says "shows up to N", never "more exist". The Stadium
Goods guide takes its verdict words from `VERDICT` in `src/lib/sgDaily.js`. The "Daily file on
Telegram" card (admins) has no key: it is a tour step, skipped for everyone else, and its own
messages sit inside the card. In-Store Listing has no `ready` key, so its mount passes
`fallback="to_list"`. Tour hooks to keep: the `del-*`, `bs-*`, `istore-*`, `sgd-*` test ids,
`data-guide="del-history"`, `data-guide="bs-filters"`.
Tests: `e2e/page-guide-small-pages.spec.js`. What the QA found is in `inventory.md`,
`empty-boxes.md`, `in-store.md` and `sg-daily.md` ("Page-guide QA").

## Restock (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Restock list + Fast sellers tabs | `src/lib/help/restock.js` (`RESTOCK_HELP`) | loading · load_error · scan_lookup_error · scan_not_found · scan_not_taken · error · running · run_error · not_worked · search_none · fast_search_none · fast_none · group_none · all_covered · nothing · shoe_open · shoe_open_no_list · search · fast_search · fast · with_covered · group · ready |
| Settings & Telegram tab (admins) | same file (`RESTOCK_SETTINGS_HELP`) | loading · load_error · error · unsaved · no_chat · ready |
| Gallery tab + the supplier's Low Stock page (one body) | same file (`RESTOCK_GALLERY_HELP`) | loading · load_error · error · reading · read_unsure · search_none · group_none · not_worked · nothing · fallback · ready_staff · ready |

Three screens that are never on screen together, so three mounts: `Restock` (list / Fast
sellers), `RestockSettings`, and `RestockGalleryBody` (which serves the staff Gallery tab AND the
supplier's `/low-stock`). The gallery key branches on `canRefresh` (staff), and a supplier (and anyone before
the server has answered) gets its OWN help object and tour (`RESTOCK_GALLERY_SUPPLIER_HELP`,
`restockGallerySupplierTour`), because “Every situation” lists the whole object: nothing staff-only
is reachable from a supplier's "?" (tested). The page states its own rule above the list (how many
pairs, how many days): the guide points at that text and never repeats the numbers.
The list's search box takes a scan gun, so it passes `onScanWhileOpen`; the line under the box
has a kind (`noteKind`: looking / found / not_found / lookup_error / guide) that the key reads.
The large photo of the gallery is a dialog (`closeSignal`). Tour hooks to keep: the `rs-*` and
`lsg-*` test ids, `data-guide="rs-buy"`, `"rs-numbers"`, `"rs-tg-steps"`, `"rs-tg"`, `"lsg-days"`.
Tests: `e2e/page-guide-restock.spec.js` (it also checks that the guides quote every label in
`STATE_LABEL` and `GALLERY_LABEL`). What the QA found is in `restock.md` ("Page-guide QA").

## Receipts and Buy Log (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Receipts | `src/lib/help/receipts.js` | picking_date · emails_open (admin) · load_error · loading · error (a re-read failed, the old list is shown) · check_error · rejected · mail_error · check_failed · empty_filters · checking · empty_no_check · empty · capped (300) · early · unassigned_admin / unassigned · ready |
| Buy Log (list + one order, two mounts) | `src/lib/help/buyLog.js` | list: load_error · loading · error · empty_filters · empty_read_only · empty · capped · list_read_only (warehouse) · list_supplier · list (PH / admin) — order: order_load_error · order_loading · camera · proof_open · order_error · order_stale · scan_bad · new_read_only · new_staff · new · unsaved · order_read_only · overpaid · no_proof · to_pay · over_received · no_po · order |

Receipts: the "Check mailboxes" box (`MailboxCheck`) tells the page what it shows through
`onState` (`check.box` = on · off · failed · reading, plus picking / pressErr / rejected / mailErr /
checking / early); the box is hidden where mailbox checks are not set up, so every text says
"when … is shown". The receipt dialog has no key (`closeSignal={openId}`). `RECEIPTS_CAP` (300)
is the server's row limit and lives in the help file; change both together.
Buy Log: three readers on one screen (supplier · PH / admin · warehouse, read-only); the list
mounts the guide when no order is open and `BuyOrder` mounts its own (both of its returns). An
open order is a scanning page while it can be edited (`onScanWhileOpen`: the answer goes in the
line under the scan box). The screenshot viewer closes the guide. Tour hooks to keep:
`data-guide="rc-check"`, `"rc-check-*"`, `"rc-emails-toggle"`, the `rc-*` test ids;
`data-guide="bl-toolbar"`, `"bl-list"`, `"bl-back"`, `"bl-order"`, `"bl-form"`, `"bl-scan"`,
`"bl-lines"`, `"bl-save"`, `"bl-payments"`, `"bl-addproof"`, `"bl-pay"`, `"bl-pos"`,
`"bl-received"`, and the `bl-*` test ids.
Tests: `e2e/page-guide-receipts-buylog.spec.js` (it also checks that the Buy Log guide quotes
every label in `PAY_LABEL` and `RECV_LABEL`). What the QA found is in `receipts.md` and
`buy-log.md` ("Page-guide QA").

**One help object per reader (Codex review, 2026-12-28 EST).** “Every situation” lists every key
of the object a mount is given, so both pages pass a reader's own object and tour:
`receiptsHelpFor(isAdmin)` / `receiptsTourFor(isAdmin)` (no `emails_open` / `unassigned_admin`
for a non-admin), and `buyLogHelpFor(reader)` / `buyLogTourFor(reader)` with `reader` = staff ·
supplier · read · none (`buyLogReader`; "none" = only the loading / failed texts, while the page
does not know yet). A new key must be added to the reader lists (`KEYS` in `buyLog.js`) or it is
never shown. Buy Log `?new=1` shows no form until the list has answered (who may enter an order).

## Payout Calculator (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Payout Calculator (staff `/payout`, PH `/ph/payout`, the supplier portal's `/payout`) | `src/lib/help/payout.js` (`PAYOUT_HELP`, `PAYOUT_SUPPLIER_HELP`) | doing: camera · looking · pricing — error — presets_failed (its “↻ Try again” is something to press, so it comes before a call) — a call: markup_moved · criteria_wait · sales_unread · call_buy · call_watch · call_pass — no_alias — a pasted list (no shoe on screen): list_review · list_results — no call yet: shoe_no_sizes · pick_size · size_no_prices · need_cost · need_price — supplier only: no_stack — start |

**Two readers, two objects.** The same component is the supplier's calculator, so the file builds
the texts twice (`build(sup)`): `PAYOUT_SUPPLIER_HELP` / `payoutSupplierTour` hold no staff button
(“Manage”, “＋ Add a supplier”, “Change criteria”), no "ask an admin", and nothing about what we
hold on Shopify or in transit. The spec has a pure test for the banned words and a browser test
that opens every text of “Every situation” as a supplier. One key rule serves both
(`payoutHelpKey`, `s.supplier` only decides `no_stack`).

The guide states **no number**: no fee, no percentage, no criterion. The screen prints the ones in
force (the fee default under each “Fee” box, the criteria line under the call).

The page is one long card, so every tour is "the parts this situation is about, then the rest of
the page top to bottom"; a part that is not on the screen is skipped. The Quick view
(`PlatformBySize`) and the pasted list (`BatchAnalysis`) keep their own state: the Quick view is a
tour step only, and the list reports where it stands through `onStage` ('' · 'review' ·
'results'), which gives the two `list_*` keys while no shoe is looked up.

It is a scanning page (`onScanWhileOpen`): a scan under the open guide closes it and the red line
says *"The guide was open, so that scan was not taken. Scan it again."* The Suppliers dialog and
the Purchasing criteria dialog have no key (`closeSignal`).

Tour hooks to keep: `data-testid="pc-error"`, `"pc-no-alias"`, `"pc-presets-error"`,
`"pc-no-call"`, `"pc-list-error"`, `data-guide="pc-cost"`, `"pc-final"`, and the classes
`.pc-lookup`, `.pc-scanned`, `.pi-product`, `.pi-sizes`, `.pc-preset-bar`, `.pc-verdict`,
`.pc-markup-alert`, `[data-criteria]`, `.pc-liq`, `[data-market-sales]`, `.pc-bysize`,
`.pc-market`, `.pc-markup-switch`, `.pc-payouts`, `.pc-batch-*`.
Tests: `e2e/page-guide-payout.spec.js` (it also checks that the guide quotes the labels in
`LIQUIDITY` and `STATUS_LABEL`). What the QA found is in `payout-calculator.md` ("Page-guide QA").

## The staff Purchase Order pages (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| New Batch (Purchase Order) — `/ph/purchase-orders` | `src/lib/help/createPo.js` | created_pdf · created · error · suppliers_failed · no_suppliers · imported · ready |
| Purchase Orders (the list) — `/ph/po-status` | `src/lib/help/poOverview.js` | load_error · loading · error (a re-read that failed) · none · dates_backwards · empty_search · empty_filters · labels_wanted · blind · filtered · ready |
| One purchase order — `/ph/po-status?po=…` | `src/lib/help/poDetail.js` | a form: editing_details · adding_labels · assigning_labels — load_error · loading · error — finished: store_audited · closed · reconciled — store order: store_new · store_audit_failed · store_untied · labels_wanted · store_unconfirmed · store_to_audit · store_open — ordinary: labels_wanted · no_labels · blind · unmatched · to_reconcile · receiving · shipped · ready |

Readers: PH team and admins only (the pages live in `PHTeamApp`; the warehouse and suppliers
never mount them). **One order has three readers, one help object each**
(`poDetailGuideFor({ canAudit, canUnaudit })` → `{ help, tour }`): PH without `audit_po`
(`PO_DETAIL_HELP`, told they do not have “Mark audited”), PH with `audit_po`
(`PO_DETAIL_HELP_AUDITOR`), an admin (`PO_DETAIL_HELP_ADMIN`, also “Undo the audit”). Both flags
come from `po/audit`'s `can` through `StoreAuditPanel`'s `onState`, and are false until the
server answered. The keys are the same for the three; only the audit words differ.

The page learns what its child components show through small callbacks, not by reading the DOM:
`onOpenChange` on `PoDetailsEdit`, `PoAddLabels` (`PoEdit.jsx`) and `PoAssignLabels` (an open
inline form wins the key), and `onState` on `StoreAuditPanel` (loaded / failed / landed / who
may audit). The page's own dialogs (delete, remove a line, link a shipment, the scan windows)
have no key: `closeSignal`. The dialogs of the child components (label tools, paste, the audit
forms) cover the "?" like every dialog.

Tour hooks to keep: `data-guide="po-new-details"`, `"po-new-labels"`, `"po-created"`,
`"po-details-form"`, `"po-add-labels-form"`, `"po-store-list"`, `"po-store-actions"`,
`"po-audit"`, `"po-audit-actions"`, and the `po-*` test ids (`po-error`, `po-load-failed`,
`po-loading`, `po-labels-wanted`, `po-unmatched`, `po-audit-load-failed`, `po-list-*`,
`po-new-error`, `po-suppliers-failed`, `po-no-suppliers`, `po-created-pdf`).

Not guided: **Deleted POs** (`DeletedPos.jsx`, opened from the list) and the supplier's own
screens (`SupplierApp.jsx`). PO Reconciliation has its own guide.
Tests: `e2e/page-guide-po.spec.js` (it also checks that the list guide quotes every label in
`PO_STATUS` and the two order-kind chips, and that the order guide quotes every label of
`boxStatusLabel`). What the QA found is in `purchase-orders.md` ("Page-guide QA").

## Alias Cross-Listing, II Export, Lost Package Tracker Tool, Order Email Finder (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Alias Cross-Listing (five tabs, one mount) | `src/lib/help/aliasCross.js` | New, step 1: new_start · new_search_error · new_none · new_results · new_one · new_picked — New, step 2: sizes_listing · sizes_failed · sizes_short · sizes_done · sizes_prices_failed · sizes_ready · sizes_add · sizes — the page's read: load_error · reload_error — Listed: listed_loading · listed_edit · listed_empty · listed_no_match · listed_problem · listed_short · listed — Sales: sales_loading · sales_empty · sales_capped · sales_not_sent · sales — ⚔ Compete: compete_loading · compete_load_error · compete_error · compete_not_live · compete_empty · compete_on · compete_lock_only · compete_off — Settings (its own reader): settings_loading · settings_error · settings_denied · settings_failed · settings_no_chat · settings |
| II Export | `src/lib/help/iiExport.js` | pricing · load_error · loading · error · markup_bad · empty · waiting · left_out · no_match · per_bad · done · selection · ready |
| Lost Package Tracker Tool | `src/lib/help/lostPackages.js` | scanning · error · file_picked — a run: run_error · run_loading · run_stale · run_incomplete · removed_view · p2_running · p2_paused · p2_stopped · p2_done · p2_not_setup · run_no_lost · run_ready — the list: runs_error · runs_stale · runs_loading · no_runs · ready |
| Order Email Finder | `src/lib/help/orderEmailFinder.js` | camera · searching · error · start · off · open · partial · none_dates · none · exact · receipts · found |

- **Alias Cross-Listing acts on the live Alias account.** Every text says which button changes
  Alias (the button that starts with "List on Alias", "Save pairs" when lowered, "Change price",
  "List N more", "Take down", "Take every listing down", the ⚔ Compete switches at the next
  check) and which only reads or fills a box ("Search Alias", "Price blanks at the lowest ask",
  "Save cost", "＋ Add pairs", the Settings tab).
- **Two readers on Alias Cross-Listing.** The Settings tab is shown only to an admin or to
  someone with Check Access (`data.canSettings`, false until the server has answered), so the
  mount passes `ALIAS_CROSS_HELP` (no `settings_*` key, no word "Settings") or
  `ALIAS_CROSS_HELP_SETTINGS`. A pure test fails a base text that names the Settings tab.
- **The tabs report up.** `NewTab`, `ListedTab`, `SettingsTab` and `CrossCompete` each take an
  `onGuide` callback and report the few facts the key needs; the page keeps them in `guide` and
  mounts ONE `PageGuide`. `RunView` on the Lost Package page does the same. A new state inside a
  tab that needs a key has to be added to that report.
- **Caps are worded as caps**: 500 sales and 300 shoe groups (`listCrossAll`), 150 price changes,
  100 saved runs, 300 orders shown of a run, the newest 10 emails of each folder and 60 in all.
  `SALES_CAP` lives in the help file; keep it equal to the `LIMIT` in `listCrossAll`.
- The Order Email Finder is a scanning page (`onScanWhileOpen`): a handheld scan made while the
  guide is open closes the guide and the red line says it was not taken.
- Tour hooks to keep: `xl-*` (`data-testid` / `data-guide`) in `AliasCross.jsx`, `xc-*` in
  `CrossCompete.jsx`, `iix-*`, `lp-*`, `oef-*`.

Tests: `e2e/page-guide-tools.spec.js`. What the QA found is in `alias-cross-listing.md`,
`ii-export.md`, `lost-packages.md` and `order-email-finder.md` ("Page-guide QA").

## Buying Requests: the list and one request (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Buying Requests (the list) | `src/lib/help/buyCarts.js` | every reader: load_error · loading · error · selected · sku_short · empty_sku · empty_open · empty_done · empty_all · capped · sku · done · all · ready — staff add: empty_queue · empty_buyer · queue · buyer — an auditor adds: queue_audit |
| One buying request | `src/lib/help/buyCart.js` | every reader: load_error · loading · error — buyer: b_start · b_adding · b_closed · b_denied · b_funded · b_receipt_unread · b_pack_start · b_packing · b_shipping · b_done · b_ended — any staff: s_draft · s_deciding · s_list_open · s_denied · s_cards · s_company_card · s_funded · s_receipt_unread · s_shipment · s_done · s_ended — approver: a_decide · a_funded_decide · a_funded · a_raise_po — gift card desk: g_cards · g_short — auditor: u_audit · u_company_card · u_held · u_goods · u_close · u_waiting — any desk: d_receipt_unread |

**One help object PER READER** (the first page built this way). "Every situation" lists every key
of the object the mount is given, so:
- the list has three objects: `BUY_CARTS_BUYER_HELP`, `BUY_CARTS_STAFF_HELP`, `BUY_CARTS_AUDITOR_HELP`
  (`buyCartsHelpFor({ isBuyer, canAudit })`, tour `buyCartsTourFor`);
- one request builds its object from the duties the account holds:
  `buyCartHelpFor({ isBuyer, approve, issue, audit })` = the buyer's object, or the staff base plus
  the keys of each duty held (tour `buyCartTourFor`, fallback `buyCartFallback`). The flags are the
  same ones the screen draws its buttons from (`mayDecide`, `canIssue`, `canAudit`).
A buyer (a supplier account) can never open a text about a desk's button, the buy call, the cost
stack, the audit or a privilege; staff with no buying duty get "who is it waiting for" texts only.
The spec sweeps every status × flag × reader and fails if the screen could report a key that the
reader's object does not hold.

One key per STAGE of a request per reader, in the same order as `nextStep` (`buycartRules.js`), not
one per button. Dialogs have no key (`closeSignal` = the page's own dialogs). **No text quotes or
describes a gift card code** (the spec fails a run of digits, a row of dots, “PIN” or “card number” in any
text). A request paid with the COMPANY CARD: its unread receipt comes first for every reader, and an
auditor gets `u_company_card` (the charge against the receipt), never the gift card audit texts.

Left to the stage text on purpose (no key of their own): a red message inside a section (the
pairs, the gift cards, the receipt, the packing, the audit each keep their own error line), an open
pair's working, the "Add a pair" form while it is being filled, the receipt review table, the
gift card desk's card files (ZIP upload and machine reading), the cost stack being edited, open
cases, and the Telegram banner / purchase emails box on the buyer's list.

Tour hooks to keep: `data-testid="bc-loading" / "bc-load-failed" / "bc-empty" / "bc-error"` and
`data-guide="bc-new" / "bc-buyer"` on the list; `data-testid="bc1-loading" / "bc1-load-failed" /
"bc1-error"` and `data-guide="bc1-csv"` on the request; the section classes `.bc-next`,
`.bc-progress`, `.bc-head-chips`, `.bc-money`, `.bc-head-actions`, `.bc-add`, `.bc-list-note`,
`.bc-lines`, `.bc-decide`, `.bc-costs`, `.bc-cards`, `.bc-receipt`, `.bc-pack`, `.bc-audit-take`,
`#bc-sec-audit`, `#bc-sec-goods`, `.bc-tasks`, `.bc-checks`, `.bc-thread`, `.bc-nudge`.
Tests: `e2e/page-guide-buying.spec.js`. What the QA found is in `buy-cart.md` ("Page-guide QA").

## eBay: Sync tab, Reprice tab, and the file tool eBay Reprice (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| eBay page → **Sync** tab (`EbaySync.jsx`) | `src/lib/help/ebaySync.js` (`EBAY_SYNC_HELP` for an admin / Connect integrations, `EBAY_SYNC_VIEW_HELP` for the rest of the PH team) | load_error · loading · error — Overview: kill · aborted · need_person · over · pass_failed · overview — Shopify Products: action_error (edit reader only) · list_error · list_loading · empty_search · products_empty · needs_attention · not_uploaded · uploaded — eBay Products: listings_empty · listings_over · listings_no_shopify · listings_price_kept · listings — Linked Inventory: inventory · inventory_empty — Profiles: profiles_error · profiles_loading · profiles_none · profiles — Settings + Log: settings_kill · settings |
| eBay page → **Reprice** tab (`EbayApiReprice.jsx`) | `src/lib/help/ebayApiReprice.js` (`EBAY_API_REPRICE_HELP`, and `…_NO_CONNECT_HELP` for the reader who cannot press "Connect eBay again") | running · run_reconnect · run_failed · run_stopped · run_done · lock_error · pricing · lookups_failed · markup_bad · no_match · picked_need_prices · picked · picked_nothing · locked_only · ready |
| **eBay Reprice** (PH, the file tool, `EbayReprice.jsx`) | `src/lib/help/ebayReprice.js` | file_error · start · styles_pending · nothing_to_price · pricing · lookups_failed · prices_todo · markup_bad · result_blocked · result_dry · result · ready |

- **The eBay page has several "?" mounts, one on screen at a time.** The shell (`EbayListings.jsx`) mounts its own only
  when the tab is not `sync` and not `reprice`. `EbayApiReprice` mounts one. `EbaySync` mounts one per SECTION
  (`SyncGuide` inside Shopify Products, eBay Products, Linked Inventory, Profiles, Settings + Log; the page itself for
  Overview and for the loading / failed states), because each section owns its own list state. A new section needs its
  own `SyncGuide`, and its name in the list at the bottom of `EbaySync`.
- **These screens change a LIVE eBay account, so each guide says what a button does**: reads only ("Get market prices
  for …", "Check with eBay"), our records only (🔒 Keep / 🔓 Unlock, "Save profile", "Save limits", saving "Edit for
  eBay"), or sends to eBay ("Reprice N on eBay" INSIDE the question, "Run now" for the parts set to Live, "Yes, list it",
  the red button of "End the extra listing", a switch set to Live). The file tool sends nothing: the person uploads the file.
- **No markup percent is written in a guide** (the test fails on "12 %"): the markup is whatever the box holds. The one
  number that is quoted, the big-swing limit, is read from `BIG_SWING`.
- **The read-only reader of the Sync tab never gets a button name it lacks**: `EBAY_SYNC_EDIT_WORDS` is the list, and the
  test checks `EBAY_SYNC_VIEW_HELP` and its tour hold none of them. `ebaySyncTour(key, canEdit)` adds the points about
  buttons only for the reader who has them.
- **Every “quoted” label is checked against the screens' own source** (`quoted()` in the spec reads `EbaySync.jsx`,
  `EbayApiReprice.jsx`, `EbayReprice.jsx`, `EbayListings.jsx`, `MarketPrices.jsx`, `api/ebay/reprice.js`): a renamed
  button fails the test. A label that carries a number is quoted by its fixed start ("starts with “Reprice”").
- Dialogs have no key (`closeSignal`): Edit for eBay, End the extra listing, List on eBay?, Turn … live?, the Reprice
  question, 🔒 Keep price, Keep / Unlock all.
- Tour hooks to keep: `data-testid="esy-load-failed" | "esy-loading" | "esy-error" | "esy-notice" | "esy-list-failed" |
  "esy-list-loading" | "esy-empty" | "esy-action-error" | "esy-prof-*" | "esy-readonly" | "esy-settings-error"`,
  `data-guide="esy-parts" | "esy-runs" | "esy-handover" | "esy-switches" | "esy-limits" | "esy-log"`;
  `data-testid="ebr-run" | "ebr-not-sent" | "ebr-lock-error" | "ebr-lookups-failed" | "ebr-none" | "ebr-log-failed"`,
  `data-guide="ebr-filters" | "ebr-log"`; `data-guide="er-styles" | "er-run"`. The file tool's step 3 card belongs to
  the shared `MarketPrices.jsx` and is found with `.er-step:has(> .er-stats.mt)`.

Tests: `e2e/page-guide-ebay-reprice-sync.spec.js` (every endpoint stubbed; nothing reaches eBay, Shopify or Alias).
What the QA found is in `ebay-sync.md`, `ebay-api-reprice.md` and `ebay-reprice.md` ("Page-guide QA").

## eBay — the shell, Orders, Sales report, Coupons (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| eBay (`/ebay`, `/ph/ebay-listings`) | `src/lib/help/ebay.js` (`EBAY_HELP_ADMIN` / `_CONNECT` / `_PH`) | page: page_error · page_loading · page_stale · error · not_set_up · not_connected · no_tab — All listings: pull_failed · pulling · no_listings · listings_none_match · listings_narrowed · listings — Not in Shopify: orphans_unchecked · orphans_running · orphans_failed · orphans_done · orphans_none · orphans_picked · orphans — Ended: ended_error · ended_loading · ended_none · ended — Orders: orders_load_error · orders_loading · orders_permission · orders_error · orders_picked · orders_syncing · orders_never · orders_sync_failed · orders_empty · orders_none_match · orders_late · orders_today · orders_delivery_late · orders — Sales report (admin): sales_backfilling · sales_period · sales_error · sales_loading · sales_permission · sales_gap · sales_money_error · sales_empty · sales (everyone else: sales_admin_only) — Coupons: coupon_form_error · coupon_form · coupons_load_error · coupons_loading · coupons_error · coupons_permission · coupons_unread · coupon_open · coupons_none · coupons |

- **ONE mount, in the shell** (`EbayListings.jsx`). The tabs are separate components, so each
  one reports a few plain facts up through the `onGuide` prop (`{ tab, … }`); the shell drops
  facts whose `tab` is not the open one. **Reprice and Sync mount their own `PageGuide` inside
  the tab**, so the shell's is not drawn when one of those two is on screen (`ownGuide`) —
  never two "?" buttons.
- **Three readers, one help object each** (`ebayHelpFor(reader)`, `ebayTourFor(reader)`):
  `admin` (every tab, the connect buttons), `connect` (holds "Connect integrations": the connect
  buttons, no Sales report), `ph` (neither). A pure test checks that PH never reads about
  "Disconnect" or pressing "Connect eBay", and that only the admin object has the Sales report.
- **The page talks to a live eBay account**, so every text says whether a button CHANGES eBay
  (End on eBay; coupon Create / Pause / Resume / Delete), only READS from it (pull, sync,
  packing slips, the report, "Load from …"), or changes only our records (slip settings).
- The page's dialogs (End confirm, coupon Pause / Resume / Delete, the two packing-slip forms)
  have no key: `closeSignal` (`dialog` in the tab's facts; `PackingSlipBar` got an `onDialog` prop).
- Tour hooks to keep: `data-guide="ebay-account" | "ebay-pull" | "ebay-tabs" | "ebay-listings" |
  "ebay-show-all" | "ebay-orphans" | "ebay-ended" | "ebo-sync" | "ebo-list" | "ebo-search" |
  "ebs-period-card" | "ebs-totals" | "ebs-csv" | "ebs-months" | "ebs-types" | "ebc-list" |
  "ebc-bar" | "ebc-ended" | "ebc-log" | "ebc-new" | "ebc-fields" | "ebc-picker"`, and the
  `ebay-*` / `ebo-*` / `ebs-*` / `ebc-*` test ids.

- Reviewer round (2026-12-28): pulls are one at a time (atomic claim + heartbeat,
  `ebay-listings.md` "Pull: one at a time"); an End run stops when its tab is left and its
  result stays readable (`endRun` in the shell).

Tests: `e2e/page-guide-ebay.spec.js` (every eBay endpoint stubbed; it also checks that the guide
quotes every label in `SHIP_STATES`). What the QA found is in `ebay-listings.md`, `ebay-orders.md`
and `ebay-coupons.md` ("Page-guide QA").

## Pre-sell Listings (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Pre-sell Listings (seven tabs, ONE guide) | `src/lib/help/presellListings.js` | List new: new_camera · new_paste · new_error · new_code_check · new_cart_problem · new_cart · new_not_listed · new_product · new_start — every list tab: `<tab>_load_error` · `<tab>_loading` — Stock: stock_error · stock_empty_search / _dates / stock_empty · stock_ticked (team) · stock_capped · stock_short · stock_no_cost · stock — Listings: listings_rechecking · listings_error · listings_empty_search · listings_empty · listings_capped · listings_closed · listings_problem · listings — Sales: sales_error · sales_empty_filters · sales_empty · sales_capped · sales_no_cost · sales — History: history_error · history_empty_filters · history_empty · history_missing · history — ⚔ Compete (team): compete_error · compete_not_here · compete_on · compete_lock · compete_off · compete_empty — 📦 Fulfill (team): fulfill_error · fulfill_empty_filters · fulfill_empty · fulfill_none · fulfill_unknown · fulfill_closed · fulfill_ticked · fulfill_late · fulfill_to_ship |

- **One mount, facts reported up.** `PresellListings` mounts the only `<PageGuide>`. Each tab
  component calls `useGuideFacts(tab, {...})` (a context in the screen file) with the few facts
  the key needs; the parent keeps them per tab and works the key out. A tab never mounts a "?".
  `dialog: true` in a tab's facts feeds `closeSignal` — the page's dialogs have no key.
- **The page acts on the LIVE Alias / StockX accounts.** Each text says which buttons list,
  switch, reprice or take down something there (the list button + its confirm box, List N,
  ↺ Restore, ＋ Fill missing listings, Pairs… when lowered, the pill menus, ✎ Edit prices,
  History's ↻ Retry, the ⚔ Compete switches and ▶ Run now, a StockX labels PDF = Packed on
  StockX) and which only read or only change our records (Re-read, ↻ Re-check pending,
  ↻ Check status now, ✎ Cost & shipment, 📦 Boxes, Mark printed / packed, every PDF / CSV).
  **Check a sentence against `api/presell-listings/*.js` before changing it.**
- **Two readers, two objects.** A supplier gets `PRESELL_LISTINGS_SUPPLIER_HELP` +
  `presellListingsSupplierTour`: no Compete / Fulfill keys, no word about the team's buttons
  (the pure test lists the forbidden words). Warehouse, PH and admin share the staff object;
  the two buttons only some of them may use are worded by role ("PH or an admin can press
  “take over”", "can be changed by an admin only").
- Scanning page on the List new tab only (`onScanWhileOpen`): the red line says the scan was
  not taken.
- Tour hooks to keep: `data-guide="pl-tabs"`, `"pl-scan"`, `"pl-go-live"`, `"pl-in-transit"`,
  `"pl-list-go"`, `"pl-no-cost"`, `"pl-stock-actions"`, `"pl-listings-bar"`,
  `"pl-sales-alerts"`, `"pl-comp-run"`, and the test ids `pl-error`, `pl-load-failed`,
  `pl-loading`, `pl-empty`.
- **Left to the dialogs' own words (no key):** the confirm box, the result box, List N,
  Fill missing, ↺ Restore, Pairs…, ✎ Cost & shipment, 📦 Box contents, In boxes (count
  unknown), Make a PO, Edit price / size, ✎ Edit prices, the delete confirm. An open size card
  on Listings / Compete, the Compete price log and the Fulfill filter buttons have no key of
  their own (a tour step covers them).
Tests: `e2e/page-guide-presell-listings.spec.js` (every `/api/presell-listings/*` call is
answered by the test; a call it did not expect fails the test). What the QA found is in
`presell-listings.md` ("Page-guide QA").

## StockX Listings and Shopify Listings (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| StockX Listings (PH page) | `src/lib/help/stockxListings.js` (`STOCKX_LISTINGS_HELP`, `stockxListingsTour`) | load_error · loading · error · stale · not_set_up · pulling · picked · sending · pull_failed · pull_stopped · never_pulled · no_listings · empty_search · nothing_drops · empty_filters · look · floor · locked · daily_failed · to_look · ready |
| StockX Listings (admin page) | same file (`STOCKX_LISTINGS_ADMIN_HELP`, `stockxListingsAdminTour`) | the same, plus `rules` (the open "Rules…" form), and admin steps in `daily_failed` / `ready` |
| Shopify Listings | `src/lib/help/shopifyListings.js` | saving · save_refused · save_failed · editing · loading · load_error · error · pricing · cut · market_failed · check_failed · saved · none · empty_search · empty_off_market · empty · open · first_read · ready |

Both pages change prices on LIVE accounts, so every text says which kind of button it is about:
**reads only** (Pull, Reload, Check now, Get market prices, every filter and rule box), **our own
records / the screen only** (🔒 / 🔓, "✓ OK →", "Lowest price…", "Use", "Use suggested for…",
"Discard"), or **sends live** ("Reprice N on StockX" + its question; "Review & save" + its
question; the daily update when an admin turned it on). **No text states a markup, a floor, a cut
or a price as a number** — those are boxes on the screen (the spec fails a `%` or `$digit` in
either guide).

StockX has two readers: the PH page has no button on the "Daily price update" card, the admin
page (`isAdmin`, `/stockx-listings`) has three. Each gets its own help object and tour, so
"Every situation" on the PH page never lists a text about "Turn it on", "Rules…" or "Run today’s
update now" (pure test). The dialogs of both pages have no key (`closeSignal`). On Shopify a
market lookup of one opened product (≤ 20 sizes, over in a moment) has no key; only a longer run
is `pricing`. Tour hooks to keep: `data-guide="sx-top" / "sx-rule" / "sx-find" / "sx-bulk" /
"sx-send" / "sx-log" / "sx-daily*" / "sx-tiles"`, `data-guide="sl-filters" / "sl-savebar" /
"sl-recent"`, and the `sx-*` / `sl-*` test ids. Tests: `e2e/page-guide-stockx-shopify.spec.js`
(every endpoint stubbed; it also checks that the guides quote every label in `RULES` and
`STATUSES`). What the QA found is in `stockx-reprice.md` and `shopify-listings.md` ("Page-guide QA").

## POIZON, KicksCrew and Temu Reprice (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| POIZON → Orders | `src/lib/help/poizon.js` (`POIZON_ORDERS_HELP`) | load_error · loading · error · picked · not_set_up · reading · sync_failed · never · empty_period · nothing_to_ship · nothing_matches · capped · catching_up · to_ship · ready |
| POIZON → Prices | `src/lib/help/poizon.js` (`POIZON_PRICES_HELP`) | file_error · start · one_file · nothing_to_price · result_blocked · result_nothing · result_limit · result · prices_running · prices_failed · markup_bad · template_error · prices_needed · ready_to_build |
| KicksCrew | `src/lib/help/kickscrew.js` (`KICKSCREW_HELP` for an account that can write, `KICKSCREW_HELP_READ` for one that cannot) | load_error · loading · sending · preview (writer) / preview_read (reader) · preview_off · send_unknown · send_refused · preview_error · error · sent_problem · sent · not_set_up · reading · read_failed · not_read · saved · pct_bad · missing_ticked · empty_search · empty_tab · attention · oversell · missing · catalogue · all |
| Temu Reprice | `src/lib/help/temuReprice.js` | file_error · start · one_file · nothing_to_price · result_blocked · result_nothing · result_parts · result · prices_running · prices_failed · markup_bad · prices_needed · ready_to_build |

- **POIZON is one page with two sections, and only one is on screen**: each section component
  (`OrdersSection`, `PoizonReprice`) mounts its own `PageGuide`, so there is never more than
  one "?".
- **What reaches a live account** is written at the top of each help file and said in the
  texts. POIZON and Temu Reprice: nothing (they read, and build a file a person uploads by
  hand). KicksCrew: “Send n to KicksCrew” and “Set KicksCrew to n” write to the live KicksCrew
  account (admin or “Connect integrations”, and `KC_SEND=on`); “Save and change Shopify”
  writes to the live Shopify listing; “↻ Re-read now”, the preview and opening
  “# Correct count” only read; “CSV” is a file for us.
- **No markup percent is stated in the two file tools' guides** (the test fails a digit
  followed by %): the reader is sent to “Markup over market”. KicksCrew's 50–300 bound and its
  500-sizes limit are the code's (`KC_GUIDE_SEND_MAX` is held to `KC_SEND_MAX` by the test).
- KicksCrew has two readers. “Every situation” lists every key of the object it is given, so
  the reader's object has no text that tells them to press Send or to save a count.
  Its two dialogs have no key (`closeSignal`).
- Tour hooks to keep: `data-guide="pz-sections" | "pzo-sync" | "pzo-filters" | "pzo-states" |
  "pz-files" | "pz-prices" | "pz-build" | "pz-result" | "tr-files" | "tr-prices" | "tr-answer" |
  "tr-result" | "kc-tabs" | "kc-filters" | "kc-plan-actions"`, the test ids `pzo-error`,
  `pzo-loading`, `pzo-load-failed`, `pzo-empty`, `kc-error`, `kc-loading`, `kc-load-failed`,
  and `data-kc-pct-bad`, `data-kc-plan-error`. The shared `MarketPricesStep` was not edited:
  each page wraps it in a `<div data-guide>`.

Tests: `e2e/page-guide-poizon-kc-temu.spec.js` (every endpoint stubbed; it also checks that
the guides quote every label in `POIZON_ORDER_STATES` and `KC_STATUS`). What the QA found is
in `poizon-orders.md`, `poizon-reprice.md`, `kickscrew.md` and `temu-reprice.md` ("Page-guide QA").

## SHEIN → "Shoes on SHEIN" (the Listings section) (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| SHEIN → Shoes on SHEIN (Shoes · Rejected · Sizes · Advanced → Jobs · Setup) | `src/lib/help/sheinListings.js` | section: loading · load_error · refused · refresh_failed · never_read · not_connected · interrupted · job_running — Shoes: picked · empty_filtered · empty_status · empty · blocked · error · out_of_date · not_on_shein · in_review · shein_only · excluded · ready — any other tab: tab_loading · tab_error — Rejected: rej_empty_filtered · rej_empty · rejected — Sizes: sizes_none · sizes_empty · sizes_needs · sizes — Jobs: jobs_empty · jobs_running · jobs · job_send · job — Setup: setup_error · setup |

- **ONE mount for the whole section**, in `SheinListings.jsx`. Each tab (`SheinListingsProducts` /
  `Rejected` / `Sizes` / `Jobs` / `Setup`) reports what it shows through `onGuide(tab, facts)`
  (`tabLoaded`, `tabError`, `rows`, `picked`, `narrowed`, `filter`, `detail`, `send`, `running`,
  `sheet`, `dialog`), so there is never a second "?". The SHEIN page's shell (`Shein.jsx`) draws its
  own guide only when the section is NOT `listings`.
- **Drawn only while the section is on screen** (`visible`; a section stays mounted when hidden), and
  **never over a drawer or a sheet**: the product drawer, the preview sheet and the bulk-edit sheet sit
  UNDER the "?" (z-index 41–45 against 61), so the button is taken away while one is open.
- **Two readers, two help objects**: `SHEIN_LISTINGS_HELP_SEND` (admin, or the Connect integrations
  privilege: `canWrite` from the server) and `SHEIN_LISTINGS_HELP_VIEW` (the rest of the PH team:
  refresh, preview and fix, never send). The same keys in both; the VIEW texts say "greyed out for
  you" where the SEND texts name the button. `canWrite` is false until the list has loaded.
- **This section works on a live seller account**: every text says what a button does to SHEIN — reads
  only (Refresh, every preview, Ask SHEIN), our records only (Don't list, a custom size, Setup), or
  SENDS (the send button of a checked preview; the automatic price update while On).
- The status words come from `STATUSES` (`src/lib/sheinListings.js`), the job words from `JOB_WORDS`
  and `TERMS` (`src/lib/sheinWords.js`): a renamed word fails the test.
- Tour hooks to keep: `data-guide="strip" | "loading" | "load-failed" | "refresh-failed" |
  "not-connected" | "job-banner" | "interrupted" | "never-read" | "legend" | "search" |
  "shopify-updates" | "auto-price" | "rej-lead" | "tab-loading" | "tab-failed" | "size-filter" |
  "jobs" | "job-running" | "job-detail" | "job-back" | "setup-lede" | "setup-failed"`, plus the
  hooks that were already there (`data-gates`, `data-modelfix`, `data-empty`, `data-setup`,
  `data-adv`, `data-act-note`, `.shl-*`).

Tests: `e2e/page-guide-shein-listings.spec.js` (every `/api/shein/*` call is answered by
`page.route`; no test reaches SHEIN or Shopify). What the QA found is in `shein-listings.md`
("Page-guide QA").

## Four PH tools: Price Inquiry, Platform Profit, Find Image Listings, Listing photos (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Price Inquiry | `src/lib/help/priceInquiry.js` | lookup_error · not_configured · price_error · start · no_sizes · pick_size · no_price · ready |
| Platform Profit | `src/lib/help/platformProfit.js` | load_error · loading · error · empty · nothing_matches · retry · capped · start · losing · ready |
| Find Image Listings (no SKU loaded + the build view) | `src/lib/help/imageFinder.js` | start · rendering · saving · preview_failed · error · title_stale · uploaded · preview · nothing_chosen · build |
| Listing photos of one SKU (`EditedPhotosPanel`, the manage view of Find Image Listings) | `src/lib/help/phEditedPhotos.js` | not_configured · loading · load_error · staged_error · staged · error · search_error · replacing · empty · ready |

- **One "?" on the Image Finder page at a time.** `EditedPhotosPanel` is not a page of its own: it is
  the "manage" view inside `ImageFinder`. It mounts its own `PageGuide` (in every state it can
  return: storage not set up, reading, not read, the panel), and `ImageFinder` mounts its guide only
  when the panel is NOT on the screen (`!(managedSku && !product)`). The panel's key also sees the
  parent's red message (`searchError`) because that message sits above the panel.
- **One reader.** All four are PH-only screens (`PHTeamApp`: `ph_team`, and a superadmin in the PH
  workspace); every endpoint is `requireRole(['ph_team'])` or wider. No per-reader help objects.
- **No number is written in these guides** (fee, markup, price): Price Inquiry prints the markup in
  its "Final (GI + N%)" heading and Platform Profit prints its fees in the first paragraph, both at
  run time. The spec fails a `%` or `$n` in any of the four texts.
- **Paid calls are named, and only as far as they are true** (Image Finder). The search asks KicksDB
  only when neither the Nike nor the adidas feed has the shoe; "Also search GOAT/StockX" asks it on
  purpose. A KicksDB answer (found or empty) is cached for 12 hours, so a repeat costs nothing, and
  a fresh lookup can be ONE OR TWO requests (GOAT and StockX apart; the spec slide can ask too).
  "Brand & Fill" / "Re-render preview" cut out each shoe photo that is not already transparent, and
  "Cutout" cuts one again: that costs money only when the server uses a hosted background remover
  (the local one costs nothing). "Adjust size" and "Upload to server" make no new cut-out. The
  texts say it that way, with no provider or setting named; the spec checks that every text telling
  the reader to press one of these says "paid".
- **What saves:** only an upload / a remove in the panel and "Upload to server" in the build view,
  all on OUR photo store + `product_photos` (`ph_edited`). "Upload to server" also records each shoe
  slide's cut-out (`product_cutouts`), which the SHEIN pages use later. Nothing on these four pages
  writes to Shopify or a marketplace. Price Inquiry saves nothing. Platform Profit changes no pair,
  price or listing; its table is emptied by a refresh, and the server keeps the prices it read for
  the New Inventory platform chip (`platform_quotes`) - the page's intro now says so.
- No "looking" / "pricing" key on Price Inquiry: both last a second or two (a key must STAY).
- Not scanning pages (a typed SKU box): no `onScanWhileOpen`.
- Tour hooks to keep: `pi-error`, `pi-not-configured`, `pi-no-sizes`; `pp-load-failed`, `pp-loading`,
  `pp-error`, `pp-notice`, `pp-capped`, `pp-empty`, `pp-again`, `pp-cut`; `if-error`, `if-notice`,
  `data-guide="if-more"`; `pe-not-configured`, `pe-loading`, `pe-load-failed`, `pe-error`, `pe-notice`.

Tests: `e2e/page-guide-ph-tools.spec.js` (every endpoint stubbed with `page.route`; pictures are
`data:` URIs; an unstubbed `/api/images/*` path fails the test). The label checks read the label
constants out of the screens' source, so a renamed label fails. What the QA found is in
`ph-report.md` and `payout-calculator.md` ("Page-guide QA").

## SHEIN: Today, Orders, Fix problems, Prices, Automatic sync (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| SHEIN (every section but "Shoes on SHEIN") | `src/lib/help/shein.js` | Today: today_unread · today_loading · today_failing · today_sync_off · today_never · today_todo · today_clear — Orders: orders_load_error · orders_loading · orders_stale · orders_empty · orders_no_match · orders_picked · orders_sync_off · orders_ready — Fix problems: check_reading · check_file_bad · check_file_gone · check_start · check_shopify_failed · check_warning · check_clean · check_no_match · check_results · match_open · match_none · match_no_match · match_ready · fix_error · fix_not_downloaded · fix_ready — Prices: price_start · price_file_bad · price_nothing_to_price · price_fetching · price_lookups_failed · price_fetch · price_template_bad · price_markup_bad · price_verify_failed · price_nothing_to_cut · price_built · price_build — Automatic sync: live_refused · live_loading · live_status_error · live_not_set_up · live_connect_failed* · live_not_connected · live_load_error · live_turning_on* · live_running_preview · live_running_fix · live_error · live_fix_chosen · live_failing · live_sync_off · live_run_ended · live_ready — warehouse account with the privilege: holder_check · holder_live |

\* only in the object of a reader who has the switches.

- **One mount, in the shell** (`Shein.jsx`), shown for every section but `listings` (that section mounts
  its own inside `SheinListings`). The sections stay mounted while hidden, so they do not mount a
  second "?": each one reports the few facts its key needs through `useSheinGuide(part, state)`
  (`src/components/SheinGuide.jsx`), and the shell reads only the parts of the section on screen
  (`today`, `orders`, `check` + `match` + `fix`, `reprice`, `live` + `panel`).
- **Three readers, three help objects** (`sheinReader`, `sheinHelpFor`): `admin` (admin / superadmin,
  or PH holding Connect integrations: the switches, Connect SHEIN, Retry, Add to Shopify), `ph` (the
  rest of PH: none of those, but it can start and stop the full check in every mode, as the server
  allows), `holder` (a warehouse account holding the privilege: two texts that say who to ask,
  because every endpoint answers 403 to its role). The tour takes the reader too
  (`sheinTour(key, reader)`) and drops the switch-only parts for the others. A pure test fails if a
  switch button's name reaches `ph` or `holder`.
- **What writes is said in every text**: Today and Orders only read; Fix problems reads and downloads,
  and "Save n matches" writes our own records, which the full check reads; Prices builds a file;
  on Automatic sync the switches and the two fix modes act on the live store, and
  "Preview (changes nothing)" writes nothing. After a failed step the text never says nothing
  changed: it says to reload and check.
- `live_fix_chosen` and `live_run_ended` need "Advanced" to be open (`SheinAdvanced` got an optional
  `onOpen(open)`), so the guide never explains a folded part.
- The page's only questions are the browser's own confirm boxes: no `closeSignal`.
- Tour hooks to keep: `data-guide="chk-*"`, `"shm-save"`, `"shf-*"`, `"sr-*"`, `"shv-*"`, the
  `sho-*` / `chk-*` / `shm-*` / `shf-*` / `shv-*` test ids, and the existing `data-today`,
  `data-unread`, `data-connect`, `data-sync-switches`, `data-adv`, `data-pick-bar`.

Tests: `e2e/page-guide-shein.spec.js` (every endpoint stubbed; it also checks that the guide quotes
the section names, the three mode names, the run's five views and the three "awaiting" order
statuses, and uses none of the page's retired words). What the QA found is in `shein-live-fix.md`
and `shein-check.md` ("Page-guide QA").

## Check Access, Settings, Merge duplicates, Deleted POs (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Check Access | `src/lib/help/checkAccess.js` (`CHECK_ACCESS_HELP_ADMIN` / `_HOLDER`, one tour each) | load_error · loading · error · empty · capped · pending · reset_requested · telegram_waiting · ready |
| Settings | `src/lib/help/settings.js` | load_error · loading · margin_error · ship_error · margin_saved · ship_saved · ready |
| Merge duplicates | `src/lib/help/mergeTools.js` | bat_merge_failed · sup_merge_failed · bat_preview · sup_preview · bat_refused · sup_error · names_failed · search_failed · bat_pick_keep · bat_none · bat_results · bat_done · sup_done · ready |
| Deleted POs | `src/lib/help/deletedPos.js` | load_error · loading · error · open_failed · empty · empty_search · open_loading · open_recovered · open_restored · open · restored · capped · ready |

- **Check Access has two readers**, one help object and one tour each: an admin, and an account
  holding “Manage user access” (never offered the Admin role; told the three admin-granted
  privileges are not theirs). A text never quotes a password, a link or a token — the test fails
  one that does. Facts the texts rest on: a privilege is read from the DB on every call (at once);
  a role, a rejection and a deletion do not end a sign-in that is already running (the token
  lives up to 8 h). Dialogs have no key (`closeSignal`).
- **Settings never states the margin** (test: no digit followed by `%`). The Mailboxes card
  keeps its own state, so it has a tour step and no key.
- **Merge duplicates** has two cards under one "?": each card reports its state to the page
  (`onState`). Every text one press away from a merge says there is no undo; what a merge moves
  is taken from `mergeSuppliers` / `mergeBatches`. The batch tool's last question is a dialog.
- **Deleted POs**: buttons that are not on every order are always "when it is shown".
- Tour hooks to keep: the `ca-*`, `set-*`, `mg-*`, `dp-*` test ids, `data-status` on a Check
  Access row, `data-guide="margin" | "ship-to" | "merge-suppliers" | "merge-batches" | "merge-picked"`.
- Tests: `e2e/page-guide-admin.spec.js` (every browser test answers the page's calls itself;
  one API test makes and removes its own E2E supplier + order). What the QA found is in
  `auth-roles.md`, `merge-tools.md` and `purchase-orders.md` ("Page-guide QA").

## Supplier portal (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| Supplier home | `src/lib/help/supplierPortal.js` (`SUPPLIER_HOME_HELP`) | home |
| Outbound Shipments (the list + the "New shipment" form) | same file (`SUPPLIER_LIST_HELP`) | form: new_error · new · new_boxes · new_stores — list: load_error · loading · error · empty · receipt_due · open · ready |
| One shipment | same file (`SUPPLIER_ORDER_HELP`) | order_load_error · order_loading · error — a store order: store_empty · store_send · store_wait · store_confirm · store — being packed: ship_ready · labels_wait · ask_labels · fill_boxes · fill_whole · fill_choice · fill — after: replacement · finished · no_boxes · still_here · receiving · delivered · shipped |

**The reader is always a supplier, an outside person.** Three help objects, one per screen
`SupplierApp.jsx` draws itself, so "Every situation" never lists a text of another screen, and
every text in them is safe for a supplier: no internal page, team name, privilege, or money
other than the prices the supplier typed. `e2e/page-guide-supplier.spec.js` has a banned-words
test over every text and tour point — add to it when a new staff-only word appears. A card or
button a supplier may not have is always "When … is shown". The pages `SupplierApp` only
mounts (Payout Calculator, Buying Requests, Buy Log, Low Stock, Pre-sell Listings) carry their
own guide; `SupplierApp` draws none there.

The scan box of the portal is inside the "Add items" window (`PoScanModal`), and the guide
cannot be open over a window (`closeSignal` closes it when one opens). `onScanWhileOpen` on the
shipment screen is for a scan fired at the shipment itself while the guide is open: the guide
closes and a red line says the scan was not taken and where scanning works.
Tour hooks to keep: `data-guide="sup-card-*"`, `"sup-howto"`, `"sup-back"`, `"sup-order-head"`,
`"sup-order-tools"`, `"sup-note"`, `"sup-order-manifest"`, `"sup-box-open" / "-packed" / "-gone" /
"-replacement"` (one per box card, by its state), and the `sup-*` test ids. What the QA found is
in `purchase-orders.md` ("Page-guide QA of the supplier portal").

## One help object per reader (2026-12-29 EST)
**The rule.** "Every situation" lists EVERY key of the `help` object the mount is given. So a
page whose readers have different buttons (warehouse / PH / admin, read-only / can change, a
privilege, or one component doing several jobs) passes **one help object and one tour per kind
of reader**, holding only that reader's keys. No text a reader can open names a button that
reader lacks — or it says what to do when the button is absent.

How it is built (`src/lib/help/readers.js` — `pickHelp`, `withoutSteps`, `withoutPoints`, `tourFor`):
- The page's master object (`<PAGE>_HELP`) stays the **one source** of the texts. A reader's
  object is cut out of it by key (`<page>HelpFor(reader)`); a reader's entry IS the master's
  entry, except the few whose wording differs for that reader (a step dropped with
  `withoutSteps`, or a short text written for that reader next to the master). A sentence only
  some readers get is a named constant at the top of the file, so it is written once.
- `<page>TourFor(reader)` is the page's tour with that reader's parts: a part is swapped for
  one without the other readers' points, or left out.
- The mount passes `help={xxxHelpFor(reader)} tour={xxxTourFor(reader)}` and a `fallback` that
  is one of that reader's keys. A permission flag is false until the server answered, so the
  reader gets the smaller set first, never the larger.
- **Every key the key function can return for a reader must be in that reader's object.** The
  pure tests walk every state the screen can be in for that reader.
  A state the grid leaves off for a reader (in-store has no order, the PH view has no status
  picked) is tied in the test to the line of the screen that puts it behind the flag, so a
  change there fails the test. `e2e/page-guide-readers.spec.js` also walks In-Store Buying
  in the browser through Review and Issues.

| Page | Readers (what decides) | What each reader does NOT get |
|---|---|---|
| Inbound Issues | PH / admin (`canWork` from the list) · the warehouse | warehouse: `urgent · take · late · working · waiting · jobs_ph · all`, the "Not taken" step of `not_done`, the "Reopen…" step of `resolved`, "✋ Take all" in the tour. PH: `wh · wh_jobs` |
| Rescale Requests (+ the form) | the counter (`canAudit`: warehouse / admin at `/rescalereq`) · the PH team (`canCreate`) | counter: the form keys, `editing · cancelling · plan_unsaved · ph_plan · ph_open`, the prices step of `error`, "Closed / Cancelled" in the tour. PH: the `audit_*` keys, `to_count · counted` |
| Batches | `readOnly` (the PH team) × `canAudit` — the page's own two props | read: `list · batch_open · batch_open_pending · batch_done`, the "Receive it on Receiving" step, the pencils, "Edit box", "Delete batch…", "Finish batch" in the tour. No audit: `audit_waiting · batch_audit · batch_audit_held` (it gets `batch_audit_view`). Edit: `list_view_only · batch_view_only` |
| Inventory | can change stock (`canEditStock`) · the PH team's view | view: `staged · open_line · ready · detail_staged · detail`, "Edit status", the Status box, the SKU / Size pencils, "pick Returned and press Save". Edit: `view_only · detail_view_only` |
| My Scans / Scan History | the page links to Stock Check (`onStockCheck`: warehouse / admin) · the PH team | PH: the "open Stock Check … Count this size" step of `counts_empty` |
| No Box ("Print box labels") | `canEdit` (warehouse / admin) · the PH team | PH: `hidden · ready` and the tour steps about a pair's buttons. Warehouse: `view_only` |
| Scan Out, Move Shoe | admin · the warehouse | warehouse: `everyone`, and the "Everyone" point of the list's tour step |
| Receiving · In-Store Buying · Rescale Stock (one component) | the job (`mode`) | rescale: everything but `recent` and the `rescale_*` keys. In-store HAS all four steps and keeps `review · review_blocked` (the “＋ Issue” on a pair of the Review step is drawn for any pair with its 1ID, in-store too) and `issues_box_swap · issues_ready`; it loses the order, box-of-a-batch, pre-sell, `review_box_off_label · review_presell`, claim-photo and "which pair" keys (`issues_gone_pair · issues_claim_photos · issues_pick_pair`), and its `issues_ready` is its own (no "Problem with one pair?" box there; an in-store problem opens no case; the button reads “Save trip”). Shipment: the `rescale_*` keys and `instore_trip` |
| Recount (own copy, `recountHelpFor(admin)`) | admin · a counter | counter: `close` (only an admin has the "Close the count" tab). `HelpGuide` takes a `help` prop; nothing about the count changed |

**Left alone, on purpose:** New Inventory (its own builder). Box Labels, Box swap, Locate Shoe,
Stock Check, 1ID Stickers, Inbound and the No Box hub are reached by the warehouse and admins
only, and the screen draws the same buttons for both (no role or privilege check in the
component). Expected This Week and Sold Pairs are opened by the warehouse AND the PH team, but
the component takes no reader flag and draws the same controls for both, and their texts only
say where things are done ("Boxes are received on the Receiving page."), never to press
something the PH team lacks.

Found while doing this (all three are wording, fixed): Inventory's `view_only` and
`detail_view_only` said the PH team's view "cannot remove a pair" — it can (the Remove and
Not sellable buttons are not behind `canEditStock`, and `items/delete` allows `ph_team`); they
now say only that it cannot change a status. A list cut at N rows says "This list shows up to
N …; older ones may be missing" (Rescale Requests 500, Inbound Issues 1,500, No Box 2,000, on
the page and in the guide). And nothing says a Telegram message was sent as a fact: the Nudge
texts say a line next to the button tells who was nudged, and the three Inbound Issues dialogs
say "the … people with Telegram alerts on are told there".

A new reader flag on a guided page (a new privilege, a new read-only view) needs its own
entry in that page's `…HelpFor` — and a row in `e2e/page-guide-readers.spec.js`, which also
checks that no reader's texts quote a label only another reader has (the lists there are the
screen's own labels, and each must still be in the screen's source).

## The PH grid's other pages, the two homes, SOP & Help (2026-12-28 EST)
| Page | File | Keys |
|---|---|---|
| PH Rescale Stock (`PHGrid kind='rescale'`) | `src/lib/help/phRescale.js` | editing · load_error · error · loading · empty · empty_search · fixed (the "Record fixed at rescale" box) · cut · closed (a sold / shipped line is on the list) · ready |
| Listings & Sync (`/report`, `PHGrid` with no kind) | `src/lib/help/listingsSync.js` | reader (`LISTINGS_SYNC_HELP`, admin + warehouse): load_error · error · loading · empty · empty_search · cut · ready — editor (`LISTINGS_SYNC_EDIT_HELP`, superadmin): the same + editing |
| PH New Inventory, per reader | `src/lib/help/newInventory.js` | editor `NEW_INV_EDIT_HELP` = every key but `view_only` · reader `NEW_INV_VIEW_HELP` = loading · error · empty_range · no_tab · empty_filters · empty_search · empty_tab · pulled · cut · filtered · view_only |
| Home (warehouse / admin) | `src/lib/help/home.js` | loading (the counts were not read) · attention · backlog · clear |
| PH home | `src/lib/help/phHome.js` | loading · attention · backlog · clear |
| SOP & Help | `src/lib/help/sop.js` | no_results · results · article · index — `SOP_HELP` for an account locked to its role (warehouse, PH, **supplier**), `SOP_ADMIN_HELP` for admin / superadmin (role buttons) |

- **`PHGrid` mounts ONE "?" by `kind`**: `receiving` → New Inventory (unchanged keys), `rescale`
  → `phRescale`, no kind → `listingsSync`. `PHTeamApp` now draws `PHGrid` only for those two PH
  pages; any other unknown page (`/ph/access` without the privilege) is the PH home.
- **One help object per reader.** "Every situation" lists every key of the object at the mount.
  Listings & Sync: admin and warehouse only read (`canEdit` false), and their object and tour
  never say Edit / Submit / Remove (pure test). The admin's "Refresh prices" DOES change saved
  prices, so the reader's tour says so; the warehouse has no such button and the step is skipped.
  New Inventory: `newInvHelpFor(canEdit)` + `newInvTour(key, under, viewer)`. Today only the PH
  team and a superadmin reach New Inventory and both edit, so the reader's object is a guard,
  not a live path. SOP & Help: a supplier reads `SOP_HELP`, which names no role, no staff page.
- Tour hooks added on the grid: `data-testid="ph-loading"`, `"ph-load-failed"`, `"ph-error"`,
  `data-guide="line-closed"` (a sold line on Rescale Stock); on SOP `data-testid="sop-empty"`.
- The homes have no list to fail: `loading` means the counts (`usePendingCounts`) have not been
  read — also when the read failed, which the page cannot tell apart — so the text says not to
  read missing numbers as "nothing is waiting".
- Tests: `e2e/page-guide-ph-home.spec.js`; the per-reader New Inventory test is in
  `e2e/page-guide.spec.js`. What the QA found: `ph-report.md`, `rescale.md`, `sop.md`
  ("Page-guide QA").

## Orders to Ship and Order Ledger (2026-12-30 EST)
| Page | File | Keys (priority order) |
|---|---|---|
| Orders to Ship (warehouse + admin) | `src/lib/help/ordersToShip.js` (`ordersToShipHelpFor(admin)`, `ordersToShipTourFor(admin)`) | cancel_failed · cancelling · load_error · loading · **not_started** · refresh_error · done · off · empty · no_match · capped · late · soon · ready |
| Order Ledger (admin) | `src/lib/help/orderLedgerPage.js` (NOT the rules file `src/lib/orderLedger.js`) | **off** (once loaded) · confirm_start · cancel_failed · cancelling · act_error · load_error · loading · **not_started** · refresh_error · desk_error · catchup_stopped · lookup_error · lookup_empty · oversold · lookup · exceptions · notes · reading_problem · no_order · unmatched · ready |

Tests: `e2e/page-guide-order-ledger.spec.js` (both API calls are stubbed; nothing reaches Shopify or a
platform). What the QA found is in `order-ledger.md` ("Page-guide QA").

- **The one switch.** Nothing is recorded until the start is set, and nothing on a server where
  `ORDER_LEDGER` is off. Those are the keys `not_started` and `off` (Order Ledger) and `not_started`
  (Orders to Ship); every other list text is chosen only after the start. On Orders to Ship, `off`
  means the start is set but Scan Out does not tie pairs to orders on that server (`on: false`).
- **Two readers on Orders to Ship.** The warehouse cannot open Order Ledger, so its object never
  names “Start recording from now…” or “Orders that need a person” (pure test). Same keys, two
  objects (`build(admin)`).
- **The list is one component on two pages** (`OrdersToShipList`). It hands its plain state to the
  page through `onGuide(state)`; each page mounts its own `PageGuide`. On Order Ledger the card's
  open cancel box (`cancelling`) and a refused cancellation (`cancel_failed`) are keys too, and the
  tour reuses `OTS_PARTS`.
- **Every tour opens with the situation's own text** (`leadPart`): the first card is the key's
  title + why + steps, lit on the part it is about (`OTS_LEADS`, `LEADS`), then the parts of the
  page that are on the screen.
- **Off outranks everything once the page is read**, and while recording is off the page does not offer
  “Start recording from now…” (`ol-start-off` says it cannot be started on this server; display only).
- **Tabs.** `orderLedgerHelpKey({ tab })`: a tab not in `ORDER_LEDGER_GUIDE_TABS` answers only the
  page-wide states (loading, load_error, off, not_started) and otherwise `ready`, never a text about
  a card that may not be on that tab. Add a new tab's name and keys there when it lands.
- **Wording held back on purpose** (not confirmed by the owner): the guide does not say that a scan
  with no order is "saved, not refused" as a rule (it describes the “Left with no order” table), does
  not state the 7-day look-back itself (it points at the confirm text), and says nothing about
  Inventory's numbers. No sentence says "always" (pure test).
- Hooks to keep: `data-testid` `ots-loading` / `ots-load-error` / `ots-not-started` / `ots-save-error`
  / `ots-refresh-error` / `ots-off` / `ots-count` / `ots-cancel-form` / `ots-capped`, `data-guide`
  `ots-intro` / `ots-cancel-btn`; on Order Ledger `ol-load-error` / `ol-loading` / `ol-off` /
  `ol-start` / `ol-catchup-error` / `ol-lookup-error` / `ol-lookup-empty` / `ol-act-error` /
  `ol-desk-error` / `ol-unmatched-table` and `data-guide` `ol-intro` / `ol-recording` / `ol-queue` /
  `ol-reading-problem` / `ol-platforms` / `ol-lookup` / `ol-need` / `ol-notes` / `ol-no-order-card` /
  `ol-ots` / `ol-unmatched`.

## Scan Out and Inventory with the order ledger (2026-12-30 EST)
The order ledger (#607, `order-ledger.md`) is ONE switch: not started (production today: the start
is not set, or `ORDER_LEDGER` is off) the two pages look and answer exactly as before it; started,
a scan is tied to its order and Inventory shows On hand / Committed / Available. So each page
gives the guide **one help object and one tour per reader AND per ledger state**, like the readers:

| Page | How it learns the state | Not started (or not known yet) | Started |
|---|---|---|---|
| Scan Out | `GET /api/scan-out` → `ledger: true` (`ledgerOn` in `ScanOut.jsx`; `null` = not known yet, which behaves as not started: a non-sticker is refused on the screen, no request) | `scanOutHelpFor(admin)` / `scanOutTourFor(admin)`: the objects from before the ledger, untouched | `scanOutHelpFor(admin, true)`: `SCAN_OUT_LEDGER_HELP` — new keys **pick_label · pick_order · label_held**; reworded camera · load_error · loading · not_saved · empty · ready; error · everyone · no_undo are the old entries |
| Inventory | `GET /api/items/query` → `ledger: { on: true, filter, … }` (`ledgerOn`) | `inventoryHelpFor(canEdit)` / `inventoryTourFor(canEdit)`: untouched | `inventoryHelpFor(canEdit, true)`: `INVENTORY_LEDGER_HELP` — new keys **numbers_error · orders_empty · orders_committed · orders_oversold · detail_left_for**; capped · open_line · view_only · ready get the numbers' steps |

- **“Every situation” while the ledger is not started holds no ledger key and no ledger word**: it
  lists only the object the page was given, and that object is the one from before the ledger
  (pinned by hash in the spec). "Not known yet" (the list has not answered) is treated as not
  started. The key functions return a ledger key only when `ledger === true`.
- Scan Out key order once started: camera → the open question (`pick_label` = "Scan the shipping
  label first", `pick_order` = choose the order; nothing is saved until answered) → `label_held`
  → error → the rest as before. The question card and the label card stay on screen, so they have keys.
- Inventory key order once started: … staged → selection → `numbers_error` → `orders_empty` /
  `empty` → capped → `orders_oversold` / `orders_committed` → view_only / open_line / ready.
  The Committed-orders panel is a dialog: no key (`committed` is in the mount's `closeSignal`).
- Readers: Scan Out admin / warehouse (only an admin gets “Everyone” and "“Left with no order” on
  the Order Ledger page"). Inventory edit (warehouse + admin: the same screen) / the PH team's view
  (no status controls, and no "Orders to Ship" step: that page's API refuses PH). All three see the
  numbers, the “Orders” box and the Committed panel.
- Worded as what the screen does, NOT as a promise (owner has not confirmed): a scan with no order
  reads “no order found” on today's list; the three numbers are for the whole shoe and can be larger
  than the pairs on the line; picking a choice in the “Orders” box applies at once (the dates are
  only mentioned as part of that act, never about the current view).
- Tour hooks added: `data-guide="inv-orders-filter"`, `data-testid="inv-ledger-error"`.
- **Layout of 2026-12-30 (the numbers as a table):** the texts say FOUR numbers per shoe —
  “Unavailable”, “Committed”, “Available”, “On hand” (“Unavailable” = the pairs we still hold that
  are not counted as On hand; the line under the numbers says why). The numbers of each size are a
  table in the “Sizes” entry of an OPEN In Stock line (`.szq-ledger`), so the tour part
  `ledgerSizes` comes after the open line and is skipped while no line is open; the started
  “One line” part tells the reader to open a line for it. Nothing points at the “Qty” column
  (it is not shown while the numbers are).

Tests: `e2e/page-guide-scanout-inventory-ledger.spec.js` (pure: per reader and per state; browser:
every list call stubbed). What the QA fixed: `scan-out.md`, `inventory.md` ("Page-guide QA 2026-12-30").

### Order Ledger: the two sections of #609 (2026-12-30 EST)
“Our count against Shopify’s” (`LedgerShopifyDiff.jsx`) and the GOAT-only cross-check
(`LedgerGoatCheck.jsx`) report their plain state to the page through `onGuide`, like
`OrdersToShipList`; the page passes them to `orderLedgerHelpKey({ diff, goat })`. Keys added, where
they sit in the order:
- **doing** (right after `act_error`, and — like `confirm_start` — before `not_started`, because
  both sections work before the start): `diff_act_error` · `goat_act_error`;
- **errors** (after `lookup_error`): `diff_error` · `goat_error`;
- **what the admin is doing** (after the look-up keys): `goat_checking` · `diff_reading` ·
  `diff_no_match` / `diff_narrowed` (only when a filter or a search is set);
- **to do** (after `notes`): `goat_needs` · `goat_problem`; (after `no_order`): `diff_never` ·
  `diff_stale` · `diff_differs`; then `unmatched` · `ready`.
`off` still outranks all of them once the page is read; `not_started` outranks all but the two failed
buttons; an unknown tab still answers `ready`. Differences exist nearly all the time on production,
so `diff_differs` sits low on purpose: the sections are also walked by EVERY started tour and by the
`not_started` tour (parts `diff`, `diffDormant`, `goat`). Hooks: `lsd-loading` / `lsd-error` /
`lsd-act-error` / `lsd-filters` / `lsd-search`, `lgc-loading` / `lgc-error` / `lgc-act-error` /
`lgc-status` / `lgc-problem` / `lgc-needs-head` / `lgc-fine-head`. The pure test ties the texts to
`DIFF_FILTER_WORDS`, `VERDICT_LABEL`, `RECHECK_DAYS` and `LOOKBACK_DAYS`.
