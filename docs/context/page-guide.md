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
