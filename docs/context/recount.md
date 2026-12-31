# Recount (the full warehouse count)

Screen `/recount` (`src/screens/Recount.jsx`) — Home → Shelves & Stock → **Recount**.
Warehouse + admin (PH never reaches it; the endpoints 403 a `ph_team` token). Rules:
`src/lib/recount.js` (pure, shared by server and screen). Server: `api/recount.js`,
`api/recount/scan.js`, `api/recount/report.js`, `api/_lib/recount-view.js` (what the screen is
told about a pair / a waiting scan), the "Full warehouse recount" block at the end of
`api/_lib/db.js`. Tests: `e2e/recount.spec.js`. In-app help: the `recount` article in
`src/lib/sop/articles.warehouse.js`. Printed SOP: `SOP-RECOUNT.pdf` (source
`SOP-RECOUNT.source.html`, pictures `sop-recount/`, made by `scripts/capture-recount-sop.mjs` +
`scripts/sop-pdf.mjs`) — ⚠️ **the PDF and its capture script still describe the shelf flow**
(before 2026-12-15) and must be redone before the count.

## NOW: box barcode, then sticker (owner + Alex, 2026-12-19) — READ THIS FIRST
**This replaces "sticker first, then tap Same / Different" below.** Sections further down that
describe the eye check as the normal path are history; the eye check is now only the fallback.
Same order and same idea as Rescale Stock (`rescale.md` → "Box barcode, then 1ID"): the barcode
says what the box is, the sticker says which record, **the system compares them**
(`boxCheck` in `src/lib/rescale.js`, shared).

| Scan 1 | Scan 2 | What happens |
|---|---|---|
| box barcode (known) | sticker of a held pair, same shoe + size | **Counted, no tap** (`state: 'counted'`, scan `checked_by = 'box'`). A blank `items.upc` is filled. |
| box barcode (known) | sticker of a pair, other shoe or size | Waiting scan `state = 'mismatch'` (its `detail` = the box as JSON). Card shows both sides. **Scan again** (`skip`) · **The box is right — fix the record** (`action: 'fix'` → `applyBoxFix`, the SAME fix Rescale makes: `setItemsSku` / `setItemsSize`, sticker kept, counted, `checked_by = 'box_fixed'`, refused for a pair held for an issue) · **This sticker belongs to another pair** (new roll sticker, old record to the Deleted archive, as "Different" always did). The mismatch is logged as a scan not counted. |
| box barcode (known, size known) | a BLANK roll sticker | **Old stock added and counted at once** on that sticker (`state: 'added'`, kind `existing`). No "This is the pair" tap: the box said which shoe it is. |
| box barcode nobody knows | sticker of a pair | Eye check (the old card: Same / Different), `eyeWhy = 'barcode_unknown'`. |
| box barcode nobody knows | a blank roll sticker | Waiting `blank` card: scan the box again or Type the style code, tap the size, **This is the pair**. |
| **No barcode** button | sticker of a pair | Eye check, `eyeWhy = 'no_barcode'`. One pair only. |
| (nothing) | sticker | **Refused**: "Scan the barcode on the box first…" (409 `needBox`, logged). |
| box | another box | Refused on screen; the first box stays held. **Skip this box** drops it. |
| any | already counted / shipped / not in system | As before (cards below); the box that was scanned pre-fills the new-sticker card. |

- **The held box lives on the SCREEN** (`heldBox`, sessionStorage `rcn_box`, survives a
  refresh), not in `recount_pending`: `action: 'box'` without a token only reads the barcode
  (`readBoxOnce`, a 10-minute in-process cache so the sticker scan does not ask the catalogue
  again) and returns it. The sticker call carries `upc` (or `noBox: true`). So a waiting scan
  still starts at the sticker, and every token rule below is unchanged.
- **Why the server decides, not the screen:** `vin` + `upc` are compared in `api/recount/scan.js`;
  a match is counted inside the same call. The API cannot count a pair without either a box
  that matches or an eye-check token (`count`).
- **A blank-sticker race** (two counters, one sticker): the loser's waiting scan is closed
  (`stale: true`) instead of waiting for a Cancel tap.
- **Close tab:** the preview groups by status NAME (two stored keys read "In Stock").
- **No migration.** `recount_pending.state` and `recount_scans.checked_by` are free text.
- Printed SOP for this flow: `~/Stickballman12 SOP/Recount SOP.pdf` (made from a simulated count
  on the local copy, 2026-12-19). `SOP-RECOUNT.pdf` in the repo is the OLD shelf flow.

## 2026-12-23 — owner QA round 3 (with the "?" guide), settled with Codex in two rounds
**The writing rule (owner, GENERAL): every text on this screen, in the guide, the scan log and
the SOPs is a COMPLETE SENTENCE** - what is true, what to tap, what happens to the pair AND to
its sticker, and whether the pair goes for listing. No fragments ("same sticker", "New sticker:").
`e2e/recount-help.spec.js` fails a guide text that does not end as a sentence.
**Never assume a pair's status**: a pair that holds a special status is ASKED about.

| Case | Now |
|---|---|
| **Box-swap pair** (`status 'box_swap'`) scanned | No longer refused. Waiting `swap_ask`. **Yes, it has its own box now** (only offered / accepted when a BARCODE matched: `checked === 'box'`) → `release: 'swap_done'`: `with_box = true`, `needs_shelf`, event `box_swapped`, "will be submitted for listing". **No, still waiting** → counted, stays `box_swap`, "NOT for listing yet". |
| **Pair held for an issue** | Card asks "is the problem still there?" **Still there** → counted, stays `issue`. **I checked: the issue is gone** → `release: 'issue_gone'` (case-aware, in the count transaction: the open `inbound_issues` rows are locked; a not-sellable pair or a case that is not `scope 'pair'` stays held, 409, the button is not shown - `canRelease`); status back to `held_from_status`; **the case is NOT resolved** - it gets an `inbound_issue_events` row `recount_released`, and the item event says `caseStillOpen`. Set aside / Do not count as before. (Codex first refused any release; this is the agreed version that keeps the owner's rule.) |
| **Sold / shipped sticker + a box of another shoe** | A card, not a dead end: waiting `sold_other`. **This pair is still an order** → not counted, no sticker, to Alex or Karon. **I checked: this pair is NOT an order** → the pair is made NEW on a fresh roll sticker (reason `sold_other`); the sold record and its number are untouched. |
| **"No, it is an order waiting to ship"** | Not counted, and told to take the pair off the shelf to Alex or Karon. |
| **Typed style code** (`typed: {sku, size}` on the `vin` scan; idle screen: type a code + Enter → size picker → sticker) | For a barcode that will not scan, a tongue label with none, or a barcode that disagrees with its style code. **It never counts by itself**: a typed match → the eye-check card (`eyeWhy 'typed'`), a typed mismatch → the mismatch card, a blank sticker → the card with the shoe filled in, added only by the tap. Works with No box / No barcode on. |
| Any explicit `add` of a no-sticker pair | First lets a waiting box-swap record of that shoe + size take the sticker (was: only the auto path). |
| Rack / shelf labels | Not scanned anywhere (the location picker replaced them); a scanned label reads "That is not a box barcode and it is not a sticker." |

## 2026-12-22 — after the owner's own test run (32 printed cases), designed with Codex in two rounds
Every rule here was argued and agreed (owner findings → my proposal → Codex → settled). Server:
`api/recount/scan.js` (the `vin` action is one decision tree now), new db functions right
after `recountCountItem`. **No migration**: `recount_pending.detail` holds JSON (helper `D(p)`,
old bare words still read), `recount_scans.result` gained `set_aside` / `aside_dismissed`.

| Case | What happens | Waiting state → answers |
|---|---|---|
| Record says **Sold / Shipped**, box matches (or eye) | Asked "is it staying on the shelf?" Orders are pulled before the count. | `returned_ask` → `returned` (status **`returned`**, same sticker, counted; the only way a sold/shipped pair is counted) · `skip` (logged, not counted). Box does NOT match → `gone_mismatch`, refused, "set aside, tell Alex or Karon". The forced new sticker for Shipped is gone. |
| Pair **held for an issue** (`status = 'issue'`) | Counter decides | `issue_ask` → `count` (verified, stays held) · `aside` (**set aside**) · `skip` (not counted, take it off the shelf) |
| **Set aside** | `recount_scans.result = 'set_aside'`, pair not counted. Open ones: `progress.aside` (list on the Count tab, everyone). `aside_resolve {scanId, decision}` → counted (`checked_by 'set_aside'`) or `aside_dismissed`. **`closeRecount` refuses while one is open** (checked inside its lock; set-aside rows are written under FOR SHARE on the same row). Issue pairs ONLY - not a general parking lot (it would let a mismatch be parked). |
| Exact barcode on record, but **our own pairs save it as 2+ shoes** (`recountUpcVariants`; 164 such barcodes in prod) | Card lists the variants; the counter taps the one on the box label | `conflict` → `conflict_pick {index}`: same as the record (or `original_sku/size`) → counted `box_conflict_same`; another → `applyBoxFix` + counted `box_fixed`. No catalogue call. **Never a silent conversion** (GS-as-men's is deliberate). |
| Blank sticker, known box, and a pair whose **sticker number was saved wrong** (`recountMalformedVins`: roll VIN not 6 digits) | EXACT (stored = this sticker + that pair's own barcode, same shoe+size): corrected automatically, counted (`vin_corrected`). PREFIX only: asked. | `vinfix_ask` → `vinfix {itemId}` (`vin_confirmed`) · `add` old_stock ("No — a new pair") |
| Blank sticker, known box, a **box-swap** pair of that shoe+size waits (`status 'box_swap'`, system number) | It TAKES the sticker (`recountRestick` mode `box_swap`, FOR UPDATE SKIP LOCKED, oldest first), stays `box_swap` / `with_box = false`, counted. "Box swap is done" stays on `/no-box/box-swap`. | — |
| Same counter, same barcode, second blank sticker inside 60 s | **Added at once, like any other blank sticker** (floor, 2026-12-31: a shelf holds many pairs of one shoe, so "is this a second pair?" was asked on every pair and never caught a mistake). Until then it was held and asked (`blank` + `again`). The same STICKER scanned twice is still `already`. | — |
| **No box** switch (`noBoxPair`, one pair) | Tongue-label barcode (or No barcode), sticker on the LEFT shoe, backing not peeled. Existing pair → `no_box`, `with_box=false`; new pair made as `no_box`. | — |
| Already counted + the scanned box is another shoe | The card shows both; "A second pair with this sticker" pre-fills the box's shoe | `already` |

- **Kids' (GS) box on a pair received as men's** (`items.original_sku/size`), box verified: waiting
  `gs_ask` → **`gs_convert`** (owner, 2026-12-22, asked twice: the record goes back to the box's
  kids' code and size via `applyBoxFix`, `original_*` cleared by `clearOriginalShoe`, counted
  `box_fixed`) or `count` (kept as men's). Never silent: receiving as men's was a deliberate
  listing choice (`receiving.md`), so a person taps. 19 such pairs in prod at the time, 2 held.
- **The message floats** (`Toast` in `Recount.jsx`, `.rcn-toast`): fixed at the top over the page;
  green leaves after 6 s, a warning or error stays until ✕ or the next message. The Close /
  Discard tab's errors use it too (the "set aside, cannot close" text sat below the fold).
- **The "?" guide** (owner, 2026-12-22; `HelpGuide` in `Recount.jsx`, text + rules in
  `src/lib/recountHelp.js`, unit-tested in `e2e/recount-help.spec.js`, pure config): a round
  button fixed on the right, above the advisor robot. `recountHelpKey` turns the screen's state
  (tab, open count, location, the card on screen, held box, the two "This pair" switches, open
  set-asides, and the LAST on-screen refusal while its message shows) into one of 31 keys;
  it opens a GUIDED TOUR for that key (`recountTour`): one part of the screen is lit (spotlight,
  `.rcn-tour-spot`), the rest dimmed, a card says what it is and what to do, Back / Next,
  "2 of 5"; steps whose element is not on screen are skipped; "Every situation" opens the list. Blue = normal, amber = the screen is asking, red (pulses) =
  stop. **A new card or refusal needs a key there**, or the "?" falls back to the idle text.
- **`recountRestick`** is the one transaction that lets a pair we already hold take a scanned
  sticker (VIN replaced, `vin_stock` claimed, `inbound_issues.vin` follows, events, counted).
- **Screen:** every card opens with a `.rcn-bar` (red stop / amber attention / blue), every action
  is a full-width button, Cancel always reads "✗ Cancel — … NOT counted", cards leave room for
  the floating buttons. The floor never reads "old stock": "Added and counted (it had no sticker)".
- **Scan log:** no "waiting for an answer"; a fix reads "Record fixed and counted (was … now …)";
  identical not-counted lines in a row are merged in *My last scans* only ("×n"); CSV keeps all.
- **Progress → By person:** "Checked by eye" n (%) - above 15 % with 20+ pairs is flagged, never blocked.
- **A Discard does not undo** a status changed at the count (returned, no_box) or a corrected
  sticker number: those are facts about the pair, not about the count.
- **Sticker-first "then Already counted" (owner's #5):** a phone camera in continuous mode read a
  neighbouring box barcode on the printed sheet; no path sends a sticker without a box.

## Why
Year-end count, **Dec 30–31, 2026** (decided 2026-11-30 with Alex + JK): stock value has to
be right on Jan 1; Alex believes 15 %+ of shelf pairs are not in the system, and stickers are
not always on the shoe they say. All listings are taken down for the two days; after the count
everything counted is relisted by one bulk upload (`ii-export.md`).

## Owner decisions, 2026-12-15 (after talking to the warehouse)
- **No shelf scan.** The warehouse said scanning the shelf does not help them. The counter
  picks a **location** instead (the saved list `inbound_sites` — the same one as Receiving's
  "Inbounding from", `useInboundSites()`; since 2026-12-15 the warehouse adds a location from
  Receiving, there is no add button here; `scan` / `move_site` check a key against the table
  through `api/_lib/inbound-sites.js`). The banner colour of a location comes from
  `siteColour` in `src/lib/inboundSites.js` (one palette, shared with Inventory's location chip;
  Up to Hill is teal, not green, since 2026-12-16); the Close tab's tile reads "n / <saved locations>".
  The count records where a pair was seen; it never puts a pair on a shelf or takes it off.
- **New stock / old stock.** New stock = the sticker (VIN) is already in the system. Old stock
  = a blank pre-printed 1ID roll sticker put on an old, unstickered pair.
- **The sticker-vs-box barcode check on every pair was dropped.** In its place: *"every VIN is
  verified against the shoe is a user physical check, and it's mandatory"* — the counter looks
  at the pair and taps **Same** or **Different**. No box barcode is asked for on a pair that
  has a sticker.
- **Always the sticker first.** *"If they scanned the box UPC first before the VIN, reject that
  reading and tell user to start by scanning the VIN first."* The box-first `no_sticker` path
  is gone.

## On the floor
1. **Counting at** — a required dropdown at the top of the Count tab. Nothing scans until one
   is picked (`Pick where you are counting first.`). It lives in `?site=<key>`, so a refresh
   keeps it; after a pick the focus goes back to the scan field (a gun types into whatever has
   focus). Once picked it is a **large banner in the location's own colour** ("Counting at ·
   Kready's Farm · You counted 12 here") with a *Change* button — always on screen, because a
   location left on the wrong value files every pair in the wrong place.
   - It cannot be changed while a pair is in hand.
   - **Leaving a location you have counted at asks first**: "You counted N pairs at X. Switch
     to Y?" (N = this person's pairs there in this count, `progress.my_sites`).
   - The location is **bound when the sticker is scanned** (stored on the waiting scan); the
     answer is recorded there whatever the screen says later.
   - A whole run counted at the wrong location is fixed by an admin: Progress → *Correct a
     location* (below).
2. **Scan the sticker (VIN).** What happens next depends on what the sticker is:

| The sticker… | `vin` answers | The screen |
|---|---|---|
| belongs to a live pair, not counted yet | `check` | Shows the shoe, SKU, size, photo. **Nothing is counted.** Two large buttons: **✓ Same shoe, same size — count it** (`count`) / **✗ Different shoe or size** (→ new sticker, `wrong_sticker`). *Cancel* = not counted, logged. |
| is a blank roll sticker (`SBM-R-…`, no pair) | `blank` | Large: **"This sticker has no shoe yet. Scan the box barcode (UPC)."** → the box scan (and a size tap if the barcode gives none) **fills the card**; the pair is made on that sticker and counted (`old_stock`) only when the counter taps **✓ This is the pair — add and count it** (2026-12-17: the box may not be this pair's — it used to be made by the scan itself). Another sticker meanwhile: "Tap “This is the pair” … first, or tap Cancel." |
| was counted earlier in this count | `already` | Where / when / by whom. **Scanned twice — nothing to do** / **A second pair with this sticker → new sticker** (`duplicate_sticker`). |
| is sold, waiting to ship | `sold` | Not counted, left for the picker (logged). |
| says shipped | `shipped` | The pair in hand gets a new sticker (`shipped_on_shelf`). |
| is an empty shoe box / box-swap pair | `not_a_pair` | Not counted (logged). |
| is a number no pair wears, and not a blank one | `gone` | New roll sticker (`not_in_system`). VINs are never reused. A voided roll sticker says so. |

- **While a card waits for its answer, the next scan does nothing**: "Answer this pair first…"
  — on the screen and on the server (one waiting scan per person). The waiting pair is neither
  counted nor dropped. A card closed with *Cancel* (or the device Back button) writes a
  `refused` scan — "sticker scanned, then cancelled without an answer" — so it shows on
  Progress → *Scans not counted*.
- **A refresh does not lose the card**: the scan waits on the server, and the Count tab gets
  it back on load (`GET /api/recount` → `pending`), at the location it was scanned at. A scan
  nobody answers within **15 minutes** (`RECOUNT_PENDING_MINUTES`) is closed and logged as
  `refused` — "sticker scanned, never answered" (written the next time the count is read or
  scanned by anyone).
- **A box barcode (UPC) is accepted only after a sticker**: right after a blank sticker (old
  stock), or inside a new-sticker flow (to say which shoe the pair really is). On its own it is
  refused — "Scan the sticker (VIN) first, then the box." — by the server too (`box` with no
  `token` → 409 + a `refused` scan "box barcode scanned before the sticker"). No shoe lookup.
- A shelf barcode: "No need to scan the shelf."

A pair is counted **the moment it is answered** (one small transaction per pair). There is
nothing to submit, so nothing is lost to a dead phone — the complaint behind this feature was
an intake left unsubmitted on a warehouse phone.

How a box is read (`readBox`, cheapest first): pairs we already hold with that barcode
(`recountBoxFromStock`, refused when our own pairs disagree) → the receiving catalogue
(`resolveUpc`). A barcode nobody knows: tap **Type**, enter the SKU from the box label
(`api.searchSku`), then tap the size.

## A pair is MADE at the count (`action: 'add'`)
Always on a pre-printed **1ID roll sticker** (`SBM-R-…`, `vin-stock.md`) — nothing is printed
during the count.

| `reason` | How you get there | Sticker used | Old sticker's record |
|---|---|---|---|
| `old_stock` | blank sticker scanned, then its box | **the one scanned first** | — |
| `wrong_sticker` | *Different shoe or size* on a pair's card | a new one | **retired**: `deleteItems` → Deleted archive, reason "Wrong sticker at recount (…) — pair now wears SBM-R-…" |
| `duplicate_sticker` | sticker already counted, *A second pair with this sticker* | a new one | kept (the first pair wears it) |
| `shipped_on_shelf` | sticker's record says shipped | a new one | kept (that sale happened) |
| `not_in_system` | a non-blank number no pair wears | a new one | — |
| `no_sticker` | *(counts before 2026-12-15: box scanned first)* — **nothing makes it now, and `add` refuses it**; a pair with no sticker gets a blank one and comes in as `old_stock`. The label stays for old rows. | | |

- **One transaction** (`recountAddPair`) for everything about the pair: the count is still
  open → the waiting scan is answered → (`wrong_sticker`) the old sticker's row is locked and
  must still be live and not counted → the new pair goes in (a sticker already on another pair
  fails here, on the unique VIN) → its history → the roll sticker is marked used → the old
  record is archived to `deleted_items` and removed → the scan-log rows. A failure anywhere
  rolls **all** of it back, and the waiting scan still waits, so the same answer can be given
  again. Only the count's batch is made beforehand (shared, idempotent). It is written against
  one connection, not through `insertItems` / `deleteItems` (those run their own transactions).
- Two phones replacing the same wrong sticker, or one tapping *Same* while the other replaces:
  the row lock makes the second wait; it then finds the old pair gone or counted and gets a
  409. A sticker already counted as right cannot be replaced as wrong afterwards.
- Every pair made here is `needs_shelf` with **no shelf**, filed under ONE batch per count,
  `kind='existing'`, origin `Recount: <name>` (made on first use; `recounts.batch_id`). So they
  follow every `existing-stock.md` rule: never the PH team's, flags read as synced, no price
  fetched.
- **Cost:** blank — except a `wrong_sticker` replacement of the **same SKU** (only the size was
  wrong), which keeps the old pair's cost. A different shoe's cost is not this pair's cost.
- Size is picked by **tapping** (catalogue sizes, else the US chart with Men's / W / Y / C) —
  never a text field: a gun types into whatever has focus.

## What counting does to a pair (`statusAfterCount`, `recountCountItem`)
- Sets `recount_id / recounted_at / recounted_by` and **`recount_site`** (where it was counted).
- **Never sets or clears a shelf.** `in_stock` stays In Stock on the shelf it had;
  `needs_shelf` stays; **`missing` → `needs_shelf`** (found again, shelf unknown). Any other
  status (pre-sold, held for an issue, a custom tag) and a **no-box** pair keep their status.
- So after the count most pairs are `needs_shelf` with no shelf — shelving is a separate job.

## The waiting scan (`recount_pending`) — why the API cannot skip the flow
A sticker scan that needs an answer (`check · blank · already · shipped · gone`) is **stored on
the server**: recount, user, VIN, what the scan found, and the **site**. The scan returns its
`token`. Every later call about that pair presents the token, and the server checks:
it is **this user's**, in **this count**, **unanswered**, **not older than 15 minutes**, and
the action **fits what the scan found** (`ADD_REASON_NEEDS` in `src/lib/recount.js`):

| Call | The scan must have found |
|---|---|
| `count` | `check` |
| `add old_stock` | `blank` — and the pair goes on **the scanned sticker**, no other |
| `add wrong_sticker` | `check` |
| `add duplicate_sticker` | `already` |
| `add shipped_on_shelf` | `shipped` |
| `add not_in_system` | `gone` |
| `box`, `skip` | any waiting scan |

- The location recorded is **the one stored on the scan**, never one sent with the later call.
- **One waiting scan per person** (partial unique index): another sticker → 409 `answerFirst`
  with the waiting card; the same sticker again → the same token (`resumed`).
- Answering **consumes** the scan, inside the same transaction as the write. A double tap:
  one wins. A scan whose pair changed under it (someone else counted or removed it) is closed
  as `stale` so the counter is never stuck on it.
- `outcome`: `counted · added · skipped · expired · stale`.

## Server contract (`POST /api/recount/scan`, warehouse + admin)
No count open → 409 `noCount`. A count or an add that meets a Close → 409 `noCount`
"The count was just closed." A dead / foreign / answered / expired token → 409 `stale`.

| `action` | In | Out |
|---|---|---|
| `vin` | `vin`, `site` (400 `needSite` without a valid one) | `{ state, token, vin, site, siteLabel, expiresAt }` + `item` / `counted` / `sticker` as in the table above. `sold` / `not_a_pair`: no token, logged. **Nothing is counted.** |
| `count` | `token` | `{ item, counted: { site, status, wasMissing } }` — `checked_by = 'eye'` |
| `skip` | `token` | `{ ok }` — the scan is closed; logged as `refused` (not for `already`) |
| `box` | `token`, `upc` | `{ box \| null }`; no `token` → 409 `needSticker`, logged |
| `add` | `token`, `reason`, `shoe { sku, size, name?, upc?, image? }`, `newVin` (a fresh roll sticker; not for `old_stock`) | `{ vin, shoe, counted, retired }` |

`GET /api/recount` → `{ recount, progress, pending }` — `pending` = this person's waiting scan.
The shelf flow's `move` action and the automatic `compareStickerToBox` verdict are removed.

## Count / add against Close
`count` and `add` take **`FOR SHARE` on the count's row and re-check it is open inside the
transaction that writes the pair** (`recountStillOpen`); Close takes `FOR UPDATE` on the same
row before its not-scanned snapshot. So either Close waits for the scan (and sees the pair as
scanned), or the scan waits for Close and then writes nothing (409). A pair can no longer be
both Missing and counted. Counts do not block each other.

## Closing (admin, "Close the count" tab)

### The close guard (2026-12-16 — after a real accident)
On 2026-12-15 4:15 PM EST a count was started on production and closed **39 seconds later with
nothing scanned**; typing CLOSE took all 21,438 live pairs out (727 of them pre-sold). Since then
(`closeCheck`, `src/lib/recount.js`, enforced by `POST /api/recount { action: 'close' }`, shown
by the Close tab):
- **Nothing counted → the close is refused** (409 `blocked`), whatever is typed. The tab shows
  "This count cannot be closed" and no close button.
- **Under 90 % counted** (`RECOUNT_CLOSE_SURE_SHARE`; counted ÷ (counted + not scanned)) → the
  admin must ALSO **type the number of pairs that will be taken out** (`confirmNumber`; 400
  `needNumber` without it). There is deliberately **no minimum share that blocks**: the owner
  expects a large part of the system's stock to be gone, so a low share can be the truth — it
  must only never happen by accident.
- **A preview before anything is typed**: `GET /api/recount` → `closing` (admins, open count
  only) = `recountClosePreview` — what the close would take out **by status** and **by location
  on record** (`ITEM_SITE_SQL`; "No location on record" for pairs with none) + `check`. The tab
  also says "n % counted — x of y pairs".
- **`pre_sold` is out of scope** (`RECOUNT_CLOSE_SKIP_STATUSES`): a pre-sold pair that is not
  scanned stays pre-sold (out of stock it would drop off the pre-sell worklist and its release).
  One that is scanned is counted like any other.

Closing is the only step that takes stock out. Every pair that should have been scanned and
was not becomes **`missing`** — shown as **"Probably Sold"** since 2026-12-16 (owner: the key
stays `missing`, only the label changed, app-wide, `src/statuses.js`) — ("Not found at the recount" in its history), leaves its shelf
(`location_id` NULL, `location_code` kept as the last shelf), and is recorded in
`recount_not_found` with what it was. Nothing in it depends on where a pair was counted.

- In scope = status not in `sold · shipped · used · missing · returned · box_swap · pre_sold`, batch kind
  not `boxes`, `no_sticker = false`, and **created before the count started** — anything
  received during the count is never taken out.
- **`missing` (labelled "Probably Sold"), not `sold`** (the owner chose the label on 2026-12-16; the status key is unchanged):
  there is no order behind these pairs, and `sold` would put sales in the reports that never
  happened. `missing` is already outside sellable stock and the II Export.
- Guards: type `CLOSE`; the request carries the not-scanned number the admin saw and is
  refused (409) if it has changed; the whole close is one transaction.
- A close after an Undo makes a **fresh** not-found list. On Undo, a pair that was In Stock on a
  shelf that no longer exists comes back as needs-shelf (In Stock means on a shelf).
- **Undo the close** reopens the count and puts back every pair that is still as the close
  left it (`missing` by this count). One that was found, sold or edited since is left alone
  **and is listed**: `reopen` answers `{ restored, shelfLost, skippedCount, skipped[≤200] }` and
  the tab shows "n pairs were NOT put back" with each sticker and what it is now (the not-found
  CSV has all of them: the rows with no "Put back" time).
- **A pair goes back on its shelf only if the shelf still exists AND is still at the location
  it was at when the count closed** (`recount_not_found.prev_shelf_site`, written at close:
  `''` = a shelf with no location, NULL = no shelf or a row from before 2026-12-16 — those are
  only checked for the shelf existing). A shelf handed to another location meanwhile → the pair
  comes back **needs-shelf**, counted in `shelfLost`. Needs `db:setup` (two columns: `prev_site`, `prev_mark`) BEFORE the code.
- A not-found pair that turns up later: scan it onto a shelf (Shelve or a later count) — it is
  back in stock, as any Missing pair.

## Discard a count (admin, 2026-12-16)
Owner: *"add discard count because I wanna discard the count I made earlier"* (the count
closed by mistake on 2026-12-15). Close tab → **Discard "<name>"** card, on an open OR a closed
count; type `DISCARD`. `POST /api/recount { action: 'discard', id, confirm }` → `discardRecount`.
For a test count (the warehouse trying the flow on production), or one made by mistake.
- **Closed count:** everything the close took out goes back first, by the same rules as Undo
  (`recountRestoreNotFound`, shared; no history line is written — see below).
- **Counted marks cleared** (`items.recount_id / recounted_at / recounted_by`), so the next count
  starts from zero and every pair is scanned again.
- **Where a counted pair was last seen goes back to what it was before the count**
  (`recount_scans.prev_site`, written on the pair's first `counted` scan: `''` = it had none,
  NULL = a row from before 2026-12-17, left alone). Since 2026-12-17: a pair filed at the wrong
  location used to keep it after the discard. A later Correct a location does not change `prev_site`.
  A pair that carried an EARLIER count's mark gets that mark back too (`recount_scans.prev_mark` = `{ id, at, by }`); if that earlier count was itself discarded meanwhile, the pair goes one step further back, to where it was before that count. `discard` answers `sitesRestored`. Needs `db:setup` (two columns: `prev_site`, `prev_mark`) BEFORE the code.
- **Kept**, because they are true whatever happens to the count: pairs and stickers MADE at the
  count (their `existing` batch, and the place they were found), wrong stickers that were retired,
  and a Missing pair that was found (stays needs-shelf).
- **The count comes off the pairs' HISTORY** (owner, 2026-12-17: *"I want it to be removed to the
  history so it won't get confusing"*). The discard writes no line of its own and DELETES this
  count's `item_events` on every pair it put back or had counted: `recount_not_found`,
  `recount_reopened`, `recount_discarded` (older discards) and `recounted`. **Kept**, because they
  still explain something true: `recounted` on a pair MADE at the count (`newSticker`), `recounted`
  on a Probably Sold pair the count found (`wasMissing`), and the lines of a pair the discard could
  not put back (changed since the close). `discard` answers `historyRemoved`.
- The row stays as **`status = 'discarded'`** with `discarded_by / discarded_at`, and its scan log
  and not-found list stay as the record — that is where a discarded count can still be read. It can be neither reopened nor discarded again.
- `currentRecount()` skips discarded counts, so the page goes back to **Start a count**.
- One transaction; `FOR UPDATE` on the count's row, so a scan in flight waits and then gets 409.
- **Needs `db:setup` first:** the status CHECK gains `'discarded'`, plus two columns.

## Tables
`recounts` (one open at a time — partial unique index; `status` = `open · closed · discarded`) · `recount_scans` (append-only log:
`counted | new_sticker | retired | refused | site_moved`, with who / **`site`** / reason; `moved` and
`location_id / location_code` are from the shelf flow and are not written now) ·
`recount_not_found` · `items.recount_id / recounted_at / recounted_by / recount_missing_id /
`**`recount_site`**. `recounts` + `recount_scans` are in `LIVE_TABLES` (the Progress tab
updates by itself). **`recount_pending`** (the waiting scans; read on page load only, so NOT in `LIVE_TABLES`).
**`items.recount_site`, `recount_scans.site` and the `recount_pending` table (2026-12-15) need
`db:setup` on prod before the code deploys.**

## Admin: correct a counter's sizes (owner, 2026-12-31)
Progress tab, admins, while the count is open: card **Correct a counter's pairs** (was "…sizes"; `FixSizes` in
`Recount.jsx`, under Correct a location). Pick the counter → the pairs they counted or made, one
line per pair, newest first, **as the record reads now** (`GET /api/recount/report?list=
person_pairs&username=…[&q=…]`, admin only, 300 at most; `q` = sticker, style code or name) →
**Change the size** → the same `size_fix` action as the counter's own "Wrong size?". Differences
for an admin: any counter's pair, and a **pre-sold** or **held-for-an-issue** pair is theirs to
correct (`SIZE_FIX_ADMIN_TOO`); sold / shipped stay an Inventory-page correction. Size only.
On 12-30 the six pairs under barcode 194500875005 (batch 1729) were corrected to 12 on
production by hand (two counted ones through `recountSizeFixed`, four not yet counted by SQL,
barcode and price kept).

**Guards added in Codex QA (12-31):** the card's save sends `recountId` (another
count open now → 409 `noCount`), `from`, the size its list showed, and `rev`, the record's
`last_edit_at` in that list (`recountSizeFixed`'s `expect` / `expectRev`, compared under the pair's lock → 409 `changed`, nothing saved, list read again) - the
counter's own "Wrong size?" sends neither. The list is hidden while a new counter / search is
read; the Counter and search inputs lock during a save; a save with no answer in 30 s frees the
card and re-reads the list; a `noCount` refusal is kept on the page (`fixRefused`) because the
card unmounts with the count.

## How a box is read: the catalogue first (owner, 2026-12-31)
`readBox` (`api/recount/scan.js`) asks **the catalogue first**, most trusted source first, and our
own pairs only after it: `resolveUpcTrusted` (`api/upc-search.js`) = Nike's own feed → StockX
official API → our Railway StockX server; it stops at the first that names shoe AND size (6 h
cache, a miss 10 min, a source that was down is not cached as a miss). `boxFromSources`
(`src/lib/recount.js`, pure) then decides: catalogue shoe + size is the box; our pairs with the
SAME size under another style code keep our code (315122-111 / CW2288-111 are one shoe); another
size → the catalogue wins; no catalogue size → our own pairs, then Alias (shoe only). adidas has
no feed that can be asked by barcode, so there is no adidas step.
- **The barcode on the pair's own record is no longer proof of itself.** It used to count with no
  look-up (`sameUpc`). Now the catalogue is asked there too, and when it names **another size
  NUMBER** than the record (and than `original_size` of a GS-as-men's pair) the pair goes to the
  normal mismatch card. "8.5W" / "8.5" and "11 Wide" / "11" are one number and never a clash;
  a different style code alone is never a clash.
- Measured 12-31 on 150 random barcodes we hold: 140 the same, 3 the same number written two
  ways, 3 another number, 4 no answer. Nike answered 120, StockX 26.
- Speed: a barcode not asked before waits for Nike (about 0.5–0.8 s seen); after that it is cached.
- **After Codex QA (12-31):** a barcode StockX marks as several styles (`ambiguous`) is not an
  answer at all (never a mismatch, never saved onto a record); the whole chain has ONE 5 s
  deadline per scan, after which our own pairs answer and the barcode is asked again next time.
- `RECOUNT_BOX_ORDER=stock` restores the old order (own pairs first). The e2e server sets it,
  because the specs' barcodes are made up; the order itself is tested in `e2e/recount-help.spec.js`.
- "The box is right — fix the record" on such a mismatch saves the CATALOGUE's style code and size.

## "Wrong shoe?" on a counted pair (2026-12-31)
Floor, 12-31 (two Reebok Pump Omni Zone II boxes at Up to Hill): the retailer's label on the box
showed another style code (`G57539`) than the shoe's own label (`100252505`). The counter typed
the retailer's code, got "box and sticker do not match", pressed Scan again, and added the pair a
second time on a blank sticker under that code. A pair counted under the wrong shoe could only
be corrected on Inventory.
- **My last scans**: next to **Wrong size?**, every counted / new-sticker line of an open count
  has **Wrong shoe?** → one field, the style code of the shoe in the box → **Find the shoe**
  (`/api/sku-search`; the page shows name + picture) → **It is this shoe. Save it.** →
  `POST /api/recount/scan { action: 'shoe_fix', vin, sku, name, image }`. A code the catalogue
  does not know is not saved (the server refuses a save with no name).
- `recountShoeFixed` (db.js): one transaction with the lock order and the count-open check of
  `recountSizeFixed`, and the barcode is kept. Different from a size (Codex QA, 12-31):
  - everything of the old shoe goes: `sku`, `name`, `image_url`, `gender`, `colorway` take the
    looked-up shoe's values (blank when it has none), and `price`, `global_indicator`,
    `gi_basis`, `listed_price` are cleared;
  - the four listing marks and In-Store Listing's three (`instore_listed_*`) are cleared. A listing under the old style code is not a listing of
    this shoe: the answer says `listed: true`, the screen says "it must be listed again", and
    the history line says to take the old listing down;
  - `goat_only` is set back to false (a listing decision made for the old shoe). `cost` and
    `shelf_price` are KEPT: they are what was paid for this physical pair;
  - **no admin exception**: pre-sold, held, sold, shipped pairs are refused for everyone (there
    is no admin card for it);
  - `from` = the style code the counter's line showed; another code on the record by then →
    409 `changed`, nothing saved, the list is read again.
  Never changed: the size, the sticker, the location, `original_sku`. History line "Style code
  changed A → B — recount: the counter read the style code on the box label"; the pair's counted
  lines in `recount_scans` take the new code and name and the note "shoe corrected by <who>:
  A → B" (`scanLine`: "its shoe was corrected … (it was saved as A)", plus the size correction
  when the line has both).
- **An admin, for any counter's pair (owner, 2026-12-31):** the Progress card is now **Correct a
  counter's pairs** (`FixSizes`); each row has **Change the shoe** next to **Change the size**.
  Same look-up-then-confirm form, same `shoe_fix` action, sent with the card's three guards:
  `recountId` (another count open → 409 `noCount`), `from` (the style code the list showed) and
  `rev` (the record's last-edit stamp) → 409 `changed`, the list is read again. Only a save by
  an admin that carries all three may correct a pair **held for an issue**
  (`recountShoeFixed({ admin: true })`). A **pre-sold** pair is refused for an admin too, unlike
  a size (Codex QA): its style code ties it to its pre-sell listing (`presellPhListed` counts an
  arrival by SKU + size). Sold / shipped stay on the Inventory page. A counter's
  own "Wrong shoe?" is unchanged. A save that never answers frees the form after 30 seconds, as
  for a size.
- It does not merge two records of one pair: a pair that was added a second time on a blank
  sticker still has its first record, which an admin removes.
Test: `e2e/recount.spec.js` "Wrong shoe?".

## "Wrong size?" on a counted pair (2026-12-30)
Found on the first day of the official count (Alex's video): `SBM-R-018373` / `SBM-R-018377`,
Air Force 1 `315122-111`, boxes printed size 12, counted as 12.5 with no question. **Why:** the
box barcode is read from OUR OWN pairs first (`recountBoxFromStock`), so a pair received under
the wrong size agrees with its own wrong record and is counted at once. Batch 1729 (10-23) saved
four barcodes of that shoe under wrong sizes (…874985 as 6.5, …874992 as 9.5, …875005 as 12.5,
…875029 as 9; by Nike's barcode order they are 11, 11.5, 12 and 13).
- **My last scans**: every counted / new-sticker line of an open count has **Wrong size?** →
  one field, the size printed on the box label → `POST /api/recount/scan { action: 'size_fix',
  vin, size }` (any warehouse account; the pair must be counted in THIS count).
- `recountSizeFixed` (one transaction, see "After Codex QA" below) changes the size with the
  same price rule as Inventory's correction and writes the history line "recount: the counter
  read the size on the box label". The pair **stays counted**, same sticker, same location, and
  **keeps its box barcode**, so that barcode is now saved as two sizes and the NEXT box of it asks
  (`recountUpcVariants` conflict card) instead of agreeing with the wrong record again. The
  pair's counted lines in `recount_scans` take the new size and the note "size corrected by
  <who>: 12.5 → 12" (`scanLine` reads it).
- Size only. A wrong STYLE CODE on a counted pair is corrected with **Wrong shoe?** (below).
- **After Codex QA (12-31):** the whole correction is ONE transaction that checks the count is
  still open inside it (`recountSizeFixed`; a Close or Discard that wins changes nothing; it no
  longer calls `setItemsSize`, it repeats its price rule and keeps the barcode). **Refused** for a
  pair that is pre-sold, held for an issue, sold or shipped ("…cannot be changed here. Tell an
  admin."). A **listed** pair IS corrected (the six real pairs are all flagged listed), keeps its
  price as on Inventory, and the counter and the log are told the listing still has the old size.
  Locks are taken in `recountMoveSite`'s order (log lines, then the pair), so the two cannot deadlock.

## Add a new location from the count (2026-12-30)
The last line of the **Counting at** list is **＋ Add a new location…** (`ADD_SITE` in
`Recount.jsx`). It opens a one-field form under the list; **Save and count here** posts to the
same `POST /api/inbound-sites { label }` as Receiving (any warehouse account; a name already
saved, in any letter case, gives back the saved one), puts the answer into the list
(`setInboundSites`) and picks it through `pickSite`, so the "you counted N pairs here, switch?"
question still asks. The scan field's auto-focus is off while the form is open, so a refresh of
the numbers cannot take the cursor out of the name. Not offered while a pair is in hand.
Renaming is still done from Receiving; there is no delete. Owner's ask on the first day of the
official count, after Alex's eleven specific places (Shed, Pods 1-4, Up the Hill x2, Farm x4)
were saved straight into `inbound_sites` on production.

## Counted at one location, shelf on file at another (2026-12-16)
A counter who leaves the wrong location picked files every pair in the wrong place, and
`itemSiteKey` prefers `recount_site` over the shelf's location, so nothing downstream notices.
- **On the card**: a `check` scan of a pair whose shelf (`locations.site_key`) is at another
  saved location than the one being counted at carries `shelfElsewhere { site, siteLabel,
  shelf }`, and the card says "Check where you are…" in red before Same / Different. Counting is
  still allowed (the pair may really have moved); the shelf is not changed.
- **Progress tab**: a tile "Counted at one location, shelf on file at another" (`progress.
  shelf_elsewhere`, only when > 0), and the `counted` CSV has a column naming the shelf's
  location for those pairs. The fix for a real mistake is still *Correct a location*.

## Progress + lists
Progress tab (everyone): pairs counted, not scanned yet, **new stock** (already had a sticker
of ours) vs **old stock** (made at this count: reason `old_stock`, plus historical
`no_sticker`), stickers replaced, wrong stickers removed, scans not counted; **By location**
(pairs / new / old per site, from `items.recount_site`; "Location not recorded" = counted
before the column existed); by person. New stock = counted − old stock, so a pair whose
sticker was replaced is new stock.

**Correct a location** (Progress tab, admin; `POST /api/recount { action: 'move_site' }`):
pick a person and the location their pairs were counted at → **the pairs they counted or made
there are listed with a tick box each** (`GET /api/recount/report?list=person_site&username=&site=`,
admin only, newest first, 2,000 at most) → tick the wrong ones, pick the right location, **Move
ticked pairs (n)** (`vins: [...]`). Since 2026-12-17: in the rehearsal a minute-wide window moved 3
pairs where 2 were meant, and nothing could move the third back. The time window is still there
behind "Or move everything they counted there, or in a time window" (two EST times to the minute;
**"To" now covers that whole minute**, it used to stop at second :00) — every scan of theirs at A
in that window moves to B. Either way `items.recount_site` of the pairs those scans counted or
made moves too. One `site_moved` log row says who moved how many, from, to.
Works on an open or a closed count.

CSV lists (`/api/recount/report?list=`): `remaining` (not scanned yet) / `not_found` ·
`counted` (every counted pair: location, new or old stock, status, shelf on file) · `sites`
(pairs per location) · `changes` (sticker changes, with location) · `refused` (scans not
counted, with location). Cost columns for admins only. The old `shelves` list is gone.

## Not built (asked for, or open)
- **Waiting on the owner (do not build yet):** an extra confirmation on the *Same shoe* tap; an
  eye-check tap for old-stock pairs; an undo for a mistaken *Same* tap; pairs inbounded on the
  count day.
- The printed SOP (`SOP-RECOUNT.pdf`) for this flow.
- The II Export still lists every sellable pair we hold, not "what was counted" — after a
  close the two are the same except for the II Export's own exclusions (`ii-export.md`).
- Inventory showing only available pairs by default (owner, 2026-12-03).
- Taking every listing down / the Shopify compare after the II upload.
- Enforcing "no inbounding on the count days" (it is a rule on paper only).
- Open questions never answered: who may close besides an admin; a no-box pair with no sticker
  found on a shelf (today: the normal No Box tools).

## 2026-12-17 — after the rehearsal and Codex's QA plan (31 scenarios)

- **A roll sticker that did not read cleanly is refused** (`PART_ROLL_RE`, `api/recount/scan.js`; the
  screen too): roll numbers are printed with six digits (`rollVin` pads to 6). Fewer than six = a
  cut-off read; nine or more = the sticker and a box barcode read as one. Either used to be taken
  for a BLANK sticker — old stock could be made on a number that was never printed. Refused +
  logged, also as a `newVin`. **Receive New still accepts them** (prod copy 2026-12-17: 4 received
  pairs wear such numbers, e.g. `SBM-R-027`, `SBM-R-021193145566040`) — not fixed here.
  The `ANALYZE` in the restore sits behind a savepoint (a refusal cannot undo the restore).
- **A re-stickered pair stays in its delivery** (`recountAddPair`, reason `wrong_sticker`): same
  batch + box (supplier, PO, kind), the day it was received, who received it, `inbound_site`; cost
  when it is the same shoe (as before). **Listing marks are not carried** — they were for the shoe +
  size that turned out wrong. It used to land in the count's `existing` batch and lose all of it.
  Old stock, a second pair, a shipped or unknown sticker still go to the count's `existing` batch.
- **Refusals the SCREEN decides leave a row** in `scan_failures` (`screen = 'recount'`; reasons
  `recount_no_location`, `partial_code`, `recount_answer_first`, `recount_finish_card`).
- **A refresh brings the whole waiting card back**, shoe and size included (`sessionStorage`,
  key `rcn_shoe_<token>`; this tab only — another device still gets the sticker and rescans the box).
- **My last scans** has no scroll box inside it any more (a scan under a 300px fold read as "not counted").
- **Put back = status and shelf**: the Undo / Discard sentence says so.
- **Slow Undo / Discard (50–66 s instead of 2–3 s)**: `recountRestoreNotFound` runs `ANALYZE` on the
  columns it joins first. With statistics from a moment with almost no Missing pairs the planner
  joined 21,000 × 21,000 rows one by one; seen whenever a later count existed.
- **Counts in a row**: a Discard hands what it remembered (`prev_site`, `prev_mark`) to any later
  count's scan of the same pair, so any number of stacked counts unwind to the true start.
