# Inbound Issues (a delivery problem → a case PH owns until it is resolved)

Screen `src/screens/InboundIssues.jsx` at **`/inbound-issues`** (warehouse/admin home →
Receiving) and **`/ph/inbound-issues`** (PH home → Queues & Requests).
Added 2026-10-24.

## Why
The owner's task (2026-10-24, for Kervy, Genesis, Brent, Quincy, Ruby, Hyacinth): Brent finds
damaged parcels, missing / wrong pairs, short deliveries; he set them aside and they sat
there until the owner's 1–2 h warehouse visit, almost daily. Goal: *reported and resolved
without the owner's personal involvement.* Brent → photos → Quincy/Ruby/Hyacinth told →
one takes ownership and works it with the supplier → tracked to resolution → Genesis
oversees.

## Reporting (warehouse) — no Telegram, it's in receiving
The two places the floor already recorded problems now OPEN CASES:
- **Review step, per pair:** "＋ Issue" on a VIN (defect type + note + photos, filed per VIN
  via `api/photos/sign-issue`) → `item_events(type='issue')` as before → **a `pair` case**.
- **Step 4 "Shipment issues":** each `+ Add issue` row now has **Take photo / Gallery**
  (`DefectPhotos` with a `sign` prop → `POST /api/inbound-issues/photo-sign`, R2
  `inbound-issues/<EST day>/…`; no batch exists yet) → `shipment_issues` (new `photos
  TEXT[]`) → **a `shipment` case**.
- **One case per ISSUE** (owner's call, 2026-10-24) — five creased pairs = five cases, but
  ONE Telegram message per submit (`alertInboundIssuesReported`).
- **Not a case:** `no_box` (the No Box queue owns it — shipment auto-issue and per-pair
  defect alike) and `note` (Key notes). `opensCase()` in `src/lib/inboundIssues.js`.
- **Only `kind='receiving'`** batches open cases (`commit.js`, `box-commit.js` →
  `openCasesForIntake` in `api/_lib/inbound-issues.js`). In-store trips have no supplier and
  must never reach PH (`PH_EXCLUDED_KINDS`); boxes orders likewise.
- The saved screen says "N problems were sent to the PH team as cases #…" (`inboundIssues`
  ids in both commit responses).
- **Found after receiving:** Inbound Issues → **+ Report a problem** → One pair (VIN) or The
  delivery (tracking # — a box's own first, then the batch's — or batch code) →
  `POST /api/inbound-issues/report`. Writes the same history rows (`item_events` 'issue' /
  `shipment_issues`) and then the case.
- `openCasesForIntake` never throws: the shipment is saved either way; a failure is logged.

- **Opened by the system (2026-11-18):** a parcel short of its ONLINE ORDER, found after
  receiving, opens a shipment case by itself with a warehouse job for the claim photos
  (`source='online_order'`, reporter "System (online order check)") — `online-orders.md` →
  "Short parcels". At the bench the same shortage now requires three claim photos.

**Claim photos (2026-11-20).** A problem typed on Step 4 now REQUIRES the three claim photos
(label · boxes · packing slip) before the submit; they are kept on the batch / box and every
case about that delivery shows them as "Photos taken at receiving" → `receiving-evidence.md`.

## "Not sellable" — declared by the warehouse (2026-12-09)
Owner: *"Issues with damage or any other issue that is not sellable, please do not send it to
the PH team [for listing]… add a checkbox to pairs with issues… it is the user who declared
that it is not sellable."* Owner's two calls the same day: the **case still goes to PH** (the
claim), and a pair with an issue that is **not** ticked keeps today's hold.
- **The tick** — one per PAIR, under its defects in the Review step's Defects dialog
  ("Not sellable — do not list this pair"), and on **+ Report a problem → One pair**. Sent as
  `notSellable` on each of the VIN's `unitIssues` (`parseUnitIssues`, now used by `commit.js`
  too); a tick on any of a pair's issues marks every case of that VIN (`openCasesForIntake`).
- **Stored** on `inbound_issues.not_sellable` (+ `notSellable` in the pair's `issue` and
  `status_change` events → "NOT SELLABLE" in its History). No new item column and no new
  status: the pair sits on `issue`, which every listing path already excludes.
- **PH sees** a red **Not sellable** chip + a "Sellable?" fact on the card, "— NOT SELLABLE"
  in the Telegram line (`issueHeadline`), a line in Copy for supplier, a CSV column.
- **Resolve** has a third answer for the pair, `unsellable` ("Keep it — NOT sellable, never
  list it"), preselected on a ticked case (`defaultDisposition`). It moves nothing: the pair
  stays on `issue` with no open case (a note event says why), so it is never on PH's New
  Inventory. `keep` on a ticked case is still allowed — the closer's own deliberate call.
  A later `keep` on ANOTHER case of the same pair does not undo an `unsellable`
  (`resolveInboundIssue` → `pair.unsellable`). Any pair case may be closed `unsellable`,
  ticked or not.
- **PH marks it too, and the warehouse is told** (owner, same day — prod cases #43 / #44 were
  Step 4 *shipment* issues, "mismatched", so no pair was held and all 24 pairs of the two
  boxes sat on New Inventory). Action `not_sellable {on?, vins?, note?}` (PH / admin):
  - a **pair** case — **🚫 Not sellable…** sets the flag and a warehouse job "NOT SELLABLE —
    pull <VIN> aside…" (`inbound.warehouse_task`, Warehouse to-do tab); **Sellable after
    all** (`on:false`) takes the flag back, the hold stays until Resolve.
  - a **shipment** case with a batch — **🚫 Not sellable pairs…** (`UnsellablePairs`) lists
    the pairs of the case's box (the batch when it names no box; `get?pairs=1` →
    `inboundIssuePairs`). Each ticked VIN becomes its own held, flagged pair case (type
    `pairTypeFor`: mismatched → wrong_item, boxes_damaged → damaged_box, else other; note
    "From case #N…"; PH is not alerted about its own cases), the shipment case shows a
    **Not sellable pairs** chip, and the warehouse job names the VINs. No VIN ticked = the
    job asks the floor to find them and report each by VIN — until then they are listable.
  - The job REPLACES an open warehouse job on that case (the old one stays in History).
- **Step 4 "which pairs?"** (owner, 2026-12-09: "step 4 should be able to select which pair
  has the problem and which is not sellable"). Each Step 4 issue row can name pairs of the
  box (`issues[].vins`, `issues[].notSellable`): REQUIRED for the shoe-level types
  (`NEEDS_PAIRS` = `mismatched`, new `damaged_pair`) when the cart has 1IDs, optional for
  the rest ("Is it about certain pairs? Pick them…"); never for in-store / rescale.
  `openCasesForIntake({ issuesIn })` then opens ONE held pair case per named VIN (type
  `pairTypeFor`, the issue's description + photos, + an `issue` event on the pair) and NO
  shipment case for that issue — the `shipment_issues` row is still written. The rest of
  the box goes to listing. Matched by position with `insertIssues`' rows; a length mismatch
  falls back to plain shipment cases.
- **Step 4 "Problem with one pair?" (2026-12-16, the warehouse's ask: pick ONE 1ID on the
  Issues step and put the problem on it).** Above the issue rows, whenever the pair picker
  applies: scan or type a 1ID (Enter, the button, or the camera) → `findUnitByCode`
  (`src/lib/inboundIssues.js`: the whole 1ID, else its last digits when exactly ONE pair of
  the box ends with them) → a normal issue row is added with type `damaged_pair`, that pair
  ticked and the picker open; focus lands on Description. A code on no pair of this box, or
  on several, says so and adds nothing. Each row shows the pairs it is on as chips (× takes
  one off). Front end only: the payload is the same `issues[].vins`, so one held pair case
  per 1ID as before. Only pairs that already have a 1ID in the cart can be found (pre-printed
  stickers, PO checklists) — same limit as the picker. Test: `e2e/receiving-issue-scan-pair.spec.js`.
- **Step 4 pair rules after the Codex review (2026-12-16).** (1) **One pair, one Step 4 issue**: a pair
  ticked/scanned on one issue is disabled in every other issue's tick list ("already on another issue"),
  and the server gives a 1ID to the FIRST issue that names it (`assignIssueVins`, shared in
  `src/lib/inboundIssues.js`) — never two cases for one pair. (2) A problem that **opens no case**
  (`box_no_lid`) holds nobody: choosing it takes the pairs off the issue and the row says so; the client
  no longer sends `vins` for it. (3) **Pairs with no 1ID yet** (rare: the cart normally reserves a 1ID per pair up front; pre-sell pairs held with no 1ID are the real case) can't be
  named: a "Mismatched" / "Damaged pair" issue with no pair ticked then shows a warning and is REFUSED
  until the inbounder picks WHICH shoe + size it is ("Which pair has no 1ID?", `noVinPair`; written into the case description as "Pair with NO 1ID yet, put aside: SKU · size") — saving a pair problem that holds nobodythat holds nobody
  is always a said-out-loud choice, also when the cart has no 1IDs at all (`pairsMissing` no longer needs any).
  (4) `findUnitByCode`: the "last digits" match is **3–8 digits only**; anything else must be the whole
  1ID (a UPC, a link or a letters+digits tail never picks a pair). (5) Both commit endpoints cap a
  save at `MAX_ISSUES_PER_SAVE` (60) issue rows. (6) **A named pair that leaves the cart** (count lowered,
  size row removed, 1ID swapped) stays on the issue, marked "no longer in this box", and the save is
  REFUSED until the inbounder taps "Take it off" — it never quietly becomes a whole-delivery case.
- **Inventory → 🚫 Not sellable** beside Remove pairs (ticked pairs, or the row's only pair):
  `POST /api/inbound-issues/unsellable {vins, note}` (warehouse + PH). Unlike Remove pairs
  the pair is NOT deleted — its PO's received count and reconciliation do not move; it is
  held with a flagged pair case (an open case on the pair is flagged instead of a twin; PH is
  alerted about new cases; said by PH/admin → the warehouse gets the pull-aside job).
  Supplier deliveries only (in-store / existing refused per VIN).
- **Not guarded:** once no case is open, an Inventory status edit can still move the pair
  off `issue` by hand (the "legacy issue" rule below) — that is the only way back.
- A `no_box` defect opens no case, so the tick is NOT offered while "No box" is a pair's only
  defect (`canBeUnsellable` in Receiving; the dialog says to add another defect first).

## Find the order email → the ORDER FILE on a case (2026-12-10)
Owner: *on each case, search an order number in our integrated Gmail and Yahoo and return the
shipments — which shoes were on the order; an order may have SEVERAL tracking numbers, and the
tracking email may say what is in that box; that helps us reconcile.* Designed with Codex
(GPT-6 Luna): **the system gathers and reads by itself; a person only overrides.**
- **The dialog** (`📧 Find order email…` on a case, PH + admin): order number (typed; prefilled
  from the report / online order when there is one) + optional **merchant** from
  `order_merchants` (seeded Nike · Adidas · Foot Locker · JD Sports · Champs Sports; **+ Add a
  merchant…** saves a new one for everybody, one spelling whatever the capitals —
  `api/inbound-issues/merchants.js`; the search itself never adds one). The order number must
  contain a digit.
- **The search runs in the background** (`startOrderSearch`, `api/_lib/issue-order-search.js`):
  the case shows "Searching…" (`order_lookup.state = 'running'`) and fills in by itself through
  the live stream. One search per case at a time: the start is ONE statement
  (`claimInboundIssueOrderSearch`, safe across servers; 409 otherwise); a run older than 6 min
  is "did not finish" and can be started again. `startedAt` is a search's identity and `rev`
  its revision: a late job, a tick or a re-read saves only onto the search and revision it
  read (`saveInboundIssueOrderLookupIf`), and a tick that raced another is tried again. Steps: (1) the order number in EVERY connected mailbox (`mail.search`, not the
  Gmail-only `orderEmails`); (2) each tracking number the order's own strong emails gave → the
  emails carrying THAT number (the shop's parcel email and the carrier's notices often carry
  only it); (3) stop — one hop, each term once. Caps (`CAPS`) are SAID on the case when hit;
  "nothing found" names the mailboxes that were searched.
- **Readers** (`api/_lib/order-file.js`, pure; one per email shape, null when it is not theirs —
  no guessing): Foot Locker / Champs / Kids FL (`Order:` + `Size / Qty / $` rows; with
  `Fedex tracking:` it is the parcel email), "Package i of n / SKU / QTY" (Academy), a Shopify
  shop's "(Package i of n)" (this shipment + the rest of the order) and "is on the way"
  (Shoe Palace), Nike.com's order email, FedEx notices (tracking in the subject, status,
  `Reference` = the shop's order number). **A reader never keeps a non-shoe line as a shoe's
  name** (`shoeName`: the two lines under SHIPPING TO, a "City, ST 12345" line, a street / unit /
  phone-shaped line, a line that is wholly one of the emails' labels) — the item stays, its
  name is blank. An order email no reader knows goes to the receipt
  parser (≤ 4). **A carrier notice never gives items. A tracking number is taken only from a
  labelled place, in a carrier's shape.** A subject that says cancelled / refunded makes the
  email "read this", never order lines.
- **Evidence** — one line per email: subject / sender / date / mailbox + the facts read. **No
  body is stored** (names and addresses). `strong` = carries the order number as its own order
  / reference number (or as a whole number when it is not a short all-digit one — DTLR's
  5878139 sits inside phone numbers; a hyphen next to more digits is still the same number).
  A picked merchant that the email does not name makes an email that merely CONTAINS the
  number weak (Foot Locker ↔ Champs ↔ Kids FL answer to each other) — never one that carries
  it as its own order / reference number (a FedEx notice is sent by FedEx).
  **An email found by a TRACKING NUMBER is settled last (`settleEvidence`)** — the number alone
  is never enough (reused numbers, a wide search): it carries this order number → used; a
  CARRIER notice with no order number (a status, no contents) → used when sent within
  `NOTICE_WINDOW_DAYS` (45) of the order's own emails; a SHOP's parcel email with another
  order number or none (Foot Locker's) → used only when its shoes FIT the confirmation — every
  shoe by name + size and no more pairs than the order still has left after the parcels
  already accepted (so a second order of the same shoe cannot be poured in; a re-sent email of
  the same parcel counts once); with no readable confirmation, never by itself. Everything
  else waits for a tick — the tick is the person confirming it is this order.
  Strong = **used**; the rest is listed under "Not used — tick one to
  include it". A tick (`action:'use'`) rebuilds the file from the saved evidence — **no new
  mailbox search** — and is kept with who and when; ticking back to the system's own answer
  keeps nothing.
- **The file** (`assembleFile`): THE ORDER = the confirmation listing the most pairs; PARCELS =
  one per tracking number — carrier, the furthest status any email said ("the emails say:
  delivered" — the carrier's word, not ours), package i of n, and **"Shop says inside"** from
  the SHOP's shipment email only; packages emailed without a tracking number; "read this"
  cancellations; a second order number printed on the parcel email (Foot Locker's `0307…`
  beside our `P75…`) is shown as a warning to check, never merged silently.
- **"We scanned in"** beside each parcel (`receivedByTracking`): the box (or one-box batch)
  whose tracking number IS the number, or — only for a long all-digit FedEx label barcode (22+
  digits) — ENDS with it (said on the card: "matched by the end of the scanned label"), and its
  pairs by style code and size. **`PH_EXCLUDED_KINDS` batches are never returned**; every pair
  of the box counts whatever its state (held, pre-sold, waitlisted) — this is "did it arrive",
  not "can it be listed". `Read again` re-reads it (boxes are received
  after a search). **No verdict is drawn** — no "short", no "wrong shoe": the shop's names
  ("JRDN M AJ1 RET HI OG FC-BK/RD") are not our style codes. That, the confirm step for a
  second order number, and the supplier copy / CSV are the next phases.
- Stored in `inbound_issues.order_lookup` (JSONB, the newest search; **needs db:setup** with
  `order_merchants`, which is in `LIVE_TABLES`). Every search and tick is a line in the case's
  history. Read-only towards stock, costs and orders.
- **Not read yet:** Nike.com and JD Sports SHIPMENT emails (187 found on prod by the older
  reader, none readable; no samples on file) — they show as carrier notices / "Not read" until
  a reader is written from real ones.
- Tests: `e2e/inbound-issue-order-file.spec.js`.

## The HOLD (a flagged pair is not listable until its case closes)
A pair case sets **`items.status = 'issue'`** (status_change event, `inboundIssue` id) and
keeps what it was in `inbound_issues.held_from_status` (`holdPairForIssue`). `issue` was
already out of `listable` / pending counts. Added:
- **PH New Inventory** hides `status='issue'` (`phListItems`, same shape as no_box — the
  admin Report still sees it).
- **Shelving refuses it** (`shelveItems` → `reason:'issue'`; ShelvePage says "held by an
  open inbound issue — keep it aside").
- A pair already held by another open case stays held; its ORIGINAL status is the one kept.
- Sold/shipped pairs are never touched.
- **Nothing else can lift the hold (review 2026-10-25).** `inboundHoldsByVin(vins)` (a pair
  with status `issue` AND an unresolved case) is checked by every other path that moves a
  pair, each answering 409 with `inboundHoldMessage` ("held by an open inbound issue: VIN
  (case #N) …"): `items/bulk-status` (Inventory edits, Mark sold/shipped — to ANY status),
  `items/event` (a status change; a note is fine), `items/rescale` (would put it on PH's
  Rescale list), `items/box-found`, `items/delete` (it leaves through "Returned" instead),
  `markPreSoldByVin`. Mark Sold/Shipped also refuses it AT THE SCAN (`StatusScanPage`), so a
  300-pair run isn't bounced at submit. The PH Rescale worklist and `phUpdateGroup` (a grid
  tab loaded before the flag) skip `status='issue'` too. A legacy `issue` status with no case
  is not a hold — the server lets it move as before (only the scan page refuses all `issue`).

## Working a case (PH + admin own; warehouse sees, reports, notes, photos, does jobs)
Statuses: `open` (New, nobody owns) → `in_progress` → `waiting` (on the supplier) → `resolved`.
`POST /api/inbound-issues/action {id, action}` — every move a compare-and-set:
| action | who | effect |
|---|---|---|
| `claim` | PH/admin | open → in_progress, owner = you. Second taker → 409 "X already took #N". Env logins (uid not numeric) can't own → 409 |
| `assign {toUid}` | PH/admin | owner = an approved ph_team/admin (`inboundIssueAssignees`); they get `inbound.issue_assigned` |
| `release` | PH/admin | back to New, no owner |
| `waiting {supplierRef?, note?}` / `working` | PH/admin | in_progress ⇄ waiting |
| `ask_warehouse {task}` | PH/admin | `warehouse_task` → Warehouse to-do tab + `inbound.warehouse_task` |
| `warehouse_done {note?}` | anyone | the floor did it |
| `resolve {outcome, refundAmount?, disposition?, note?}` | PH/admin | outcomes `OUTCOMES`; refund/partial/credit REQUIRE an amount; a pair case REQUIRES `keep`, `unsellable` or `returned` |
| `reopen {why}` | PH/admin | resolved → in_progress; the pair is NOT re-held |
| `note {text, supplierRef?}`, `photos {photos}` | anyone | trail / more pictures |
**Resolve, pair:** `keep` → status back to `held_from_status` unless another open case holds
it (`pair.stillHeld`); `returned` → `deleteItems` (Deleted archive, reason "Returned to the
supplier — inbound issue #N"), `item_id` goes NULL by FK, the case keeps its VIN/SKU copy.
The reporter gets `inbound.issue_resolved` saying which.

**Claimed vs came back (2026-10-25).** `claim_amount` = what we ASKED for (Waiting on
supplier… — prefilled with the pair's cost — or a Note…); `refund_amount` = what came back
(Resolve, prefilled with the claim). `shortfallOf()` → "Still owed $X" in red on a resolved
refund/partial/credit case, and a CSV column — a short refund no longer reads as "refunded".
Each case with a PO links to that PO's **reconciliation** (`?po=`), which lists the sizes short.

**Duplicate guard.** `report` refuses a second OPEN case for the same pair + problem, or the
same delivery (batch + box) + problem → 409 `{caseId}` "already case #N — add your photos or a
note there". Receiving can't double-open: a shipment case is unique on `shipment_issue_id`, a
retried box submit is refused by the box CAS.

**The claim facts.** Each case COPIES the shipment facts at report time (supplier, tracking,
PO id+code, batch code, box #, pair SKU/size/name/cost) so it still answers "who do we claim
from?" after a merge or a removal; reads take the live row first (`coalesce`). The online
order is matched by tracking number. **Copy for supplier** on the page puts all of it + the
photo links on the clipboard. CSV export of the shown rows (`inboundIssuesCsv`).

## Oversight (Genesis)
- **Re-ping (2026-10-25):** a case still on New after **4 h** (`INBOUND_ISSUES_REMIND_HOURS`)
  goes to PH once more ("#N — still not taken"), once per case (`inbound-remind:<id>`), from
  the same worker — so an unseen case doesn't wait for the next morning's summary.
- `inbound.issue_daily` — `api/_lib/inbound-issues-worker.js`, **10:00 EST**
  (`INBOUND_ISSUES_DIGEST_HOUR_EST`), production only (`INBOUND_ISSUES_WORKER=on/off`),
  `once` per EST day. Open count by owner, ⏰ unclaimed 24 h+ (`UNCLAIMED_HOURS`), 🐢 no update
  3+ days (`STALE_DAYS`), resolved yesterday. Admins on by default, PH can switch it on.
- The page flags the same two as red chips (`ageFlags`). "Last activity" = any action/note.
- Home → Needs attention: "Inbound issues not taken" (admins, `adminOnly`), "Inbound issue
  jobs" (warehouse to-do); PH home: "Inbound issues to take". Counts `inbound_issues_new /
  _open / _warehouse` in `pendingCounts`.

## Alerts (`api/_lib/alerts.js`, group "Inbound issues")
`inbound.issue_reported` (PH on, admins shown off) · `inbound.issue_assigned` (the new owner)
· `inbound.warehouse_task` (warehouse on) · `inbound.issue_resolved` (the reporter) ·
`inbound.issue_daily` (admins on). Links land per reader (`at('inboundissues', 'id=N')`).

## API
`GET /api/inbound-issues/list?view=open|in_progress|waiting|mine|warehouse|resolved|all&days=`
(→ rows, counts, canWork, me, assignees) · `GET …/get?id=` (+ events) · `POST …/action` ·
`POST …/report` · `POST …/photo-sign {contentType, id?}`. Roles: warehouse + ph_team (admin
auto). Photos are public R2 URLs like the per-VIN defect photos.

## Tables (db-setup; both in `LIVE_TABLES`)
`inbound_issues` (one row per case; unique on `shipment_issue_id` so a retried commit can't
open it twice; `claim_amount` added 2026-10-25), `inbound_issue_events` (the trail). `shipment_issues.photos TEXT[]`.

## Tests
`e2e/inbound-issues.spec.js` — commit with a shortfall + 3 per-pair flags (one no_box) →
3 cases, pairs held, warehouse 403 on claim, double-claim 409, waiting/ask/done, refund needs
an amount, keep → needs_shelf, returned → removed, trail order, page renders the claim facts;
report-by-VIN and report-by-tracking after receiving; a pair ticked Not sellable (marked per
VIN, off PH's list before and after the close, `unsellable` not undone by a later `keep`).

## One page, two piles (2026-12-05)
Owner: *"Consolidate them. But separate the online orders issue and the orders from suppliers
like Andrew, Joey, Esteban, Steve, Chris, Council, or any supplier account that we have."*
- **One page.** Manifest Discrepancies is folded in (`manifest-reports.md`): two report buttons
  on top (**+ Report a problem**, **+ Report a manifest discrepancy**), and a manifest case is
  worked right on its card.
- **Two piles**, a switch above the status tabs: **All · Supplier orders · Online orders**
  (`?from=supplier|online`; the number = cases not resolved). On **All** the list is in two
  headed sections, never mixed. Every card carries a "Supplier order" / "Online order" chip; the
  CSV has an **Order type** column.
- **Which pile** (`order_source`, computed in SQL: `INBOUND_ISSUE_SOURCE` in `db.js`, no schema
  change): an `online_order` case → online; a manifest hand report → what the reporter picked
  (Online order / Supplier); any other case → online when an online order is on file for the
  batch or its tracking number, else supplier.
- `GET /api/inbound-issues/list?from=` narrows the rows AND the tab counts; `sources:{supplier,
  online}` comes back either way.
- **Supplier orders → a supplier picker** ("All suppliers" + the suppliers that have a case on
  the tab, `?sup=`), so one supplier's cases can be read alone. The name is the one on the card
  (`caseSupplier`: a hand report's own supplier, else the delivery's). A chosen supplier with
  no case on the tab shows an empty list, never the others'.
  The server does the picking: `list?from=supplier&sup=` filters by that name BEFORE the 1,500-row
  limit (`INBOUND_ISSUE_SUPPLIER`, also returned per row as `case_supplier`), and `suppliers` =
  every supplier with a case on the tab, not only those among the rows returned.
- **A card never crosses the piles** (`issueCards` in `src/lib/manifestReports.js`): the same
  name + order # on both piles is two cards, and Take all only takes its own pile's parcels.
- **One claim at a time on the page**: a single Take it and Take all share one lock (`gate`),
  and the list is read again before the next may start.
- Search also reads a manifest report's shoe rows and note. The box filters the screen at once and,
  350 ms after typing stops, the list is asked of the server with `q` (`INBOUND_ISSUE_HAY` + the
  problem's name by kind), so a match behind the 1,500-row limit is found. `INBOUND_ISSUE_HAY` reads exactly the
  fields the page's own filter reads (keep the two in step), so nothing the page would drop can
  take a match's place in the capped list. Search text is never cut (400 past 1,000
  characters), and letter case follows the browser (`foldSql` / `foldTerm`: "Straße" = "STRASSE").
- **New: urgent first, on the server** (`listInboundIssues`, before its 1,500-row limit), so an
  untaken manifest / online-order case is never cut off by older ordinary ones.
- A refused single Take is said by number on its own line (`claimErr`), and the list is read
  again before any Take is back on. Copy for supplier and the CSV name the supplier on the card.
- A hand report whose parcel is on file under ANOTHER store / order # also shows **Order on file
  for this parcel** (both facts are needed for the claim); an order # taken from that order is
  labelled as that store's on the card and in Copy for supplier (`orderNumberOwner`; an older
  report that never recorded where its number came from says "may be <store>'s").
- **A case's dialogs belong to the page** (`CaseDialogs`: Note, Resolve, Waiting, Ask the
  warehouse, Hand to, Reopen, job done, **＋ Photos** — now a dialog, not a panel in the card).
  The list re-reads itself on every live change and a card may move, regroup or leave the tab;
  an open dialog and what is typed in it stay until it is sent or closed. Whose History is open
  is the page's too.
  A dialog on a case that left the list keeps reading that case on every refresh, so it shows it as
  it is now. **Job done** sends the job's `warehouse_task_at` (`taskAt`): a job that was replaced
  meanwhile is refused (409) and nothing is marked; so is a job on a case that was RESOLVED
  meanwhile (the open dialog then says "Case #N was resolved…" instead of offering the action). A photo that could not be saved on the case is
  said on the page's own line ("Photo NOT added to #N"), even after the dialog is closed — whether
  the upload itself failed (`DefectPhotos` `onError`) or the save on the case did.
- A case joining or leaving an order's card (another parcel taken, a new one reported) does not
  close a dialog open on it: lone cases and grouped ones share one wrapper (`OrderGroup`,
  `ii-solo`) keyed by the order, so the open Note / Resolve form and its text stay.
  Same when a case changes pile on All: the two sections are ONE flat keyed list (headings and
  cards are siblings; `data-pile` is on each card's wrapper).
- Live: the page also re-reads on `batches`, `batch_boxes`, `online_orders` (a link or tracking
  change there can move a case to the other pile).
- PH Home's Inbound Issues card shows **New** and **Urgent**.

## Manifest discrepancy reports (2026-11-20)
A parcel whose own paper does not match the box is a case of type **`manifest`** (source
`manifest`), filed with **Inbound Issues → + Report a manifest discrepancy** and alerted on its own urgent event. It can have **no
batch** (reported before receiving): supplier / tracking number are then the report's own.
Everything else here (take, waiting, resolve, daily summary) applies. `docs/context/manifest-reports.md`.

## Not yet
- No backfill: issues recorded before 2026-10-24 stay plain records on their batches.
- No return-label upload (paste the label link / tracking in the warehouse task or a note).
- No courier-claim path (damaged in transit vs supplier's fault) — use the outcome note.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`) found and fixed:
- **Copy for supplier said "Copied" when nothing was copied** (no clipboard on plain http, or
  the browser refused). `copy()` now answers true / false; a refusal is a red line that says
  nothing is on the clipboard.
- **A read that failed showed "Loading…" for ever** → "The list was not loaded. ↻ Try again".
- **Words that promised more than the code does:** the report dialogs and their green notes no
  longer say the PH team "has been told on Telegram" (alerts can be off or fail) — they say the
  case is on PH's New tab and that PH people with Telegram alerts on are told there. The lede
  now says a flagged pair is held *while its case is open*, that a Not sellable pair stays off
  listing after that, and that reopening does not hold the pair again.
