# Pre-sell (sold before it landed)

Some shipments are already spoken for before they arrive. Those pairs must **not**
be listed to II or the stores — offering them would sell a pair that belongs to
somebody else's order. But not every unit on such a shipment is covered: the
overage is ordinary stock and does need pricing and listing.

So a pre-sell shipment is received exactly like any other, then held out of the PH
listing worklist until **the warehouse** says, size by size, how many are actually
sold. What is left over is released — and lands on the existing **Rescale Stock**
worklist, which already means "priced and pushed to the stores".

**Who does what.** The warehouse owns the whole pre-sell page: they hold the
shipment, so they are the ones who know which pairs an order covers. PH's job
starts *after* release — the freed pairs appear on Rescale Stock and PH lists them
to II and the platforms. PH has no Pre-sell page and cannot mark a pair sold.

## The flag

- **`batches.pre_sell`** and **`items.pre_sell`** (both `BOOLEAN NOT NULL DEFAULT
  false`), plus `items_pre_sell_idx ON items (batch_id, sku, size) WHERE pre_sell`.
- The batch flag records what the shipment *was*; the item flag is what every query
  reads. They are set together at commit — `insertItems` copies the batch's value
  onto each unit — because a unit's pre-sell state has to be able to end
  independently of its batch's (see **Release**, which clears only the item flag).
- Set at intake. Nothing else in Receiving changes: same scan, same review, same
  boxes. It is a checkbox next to the tracking field
  (`.presell-field` in `src/screens/Receiving.jsx`), carried on the commit body as
  `batch.preSell` through `createBatch` / `createOpenBatch` / `box-commit`.
- **`batches.pre_sell_scope`** — `'all'` | `'some'` | NULL (not a pre-sell shipment).

## Every shoe starts pre-sell; untick the rest (2026-09-23, Brent)

**The "all of it / only some" question below is gone.** Ticking *Pre-sell shipment* now
always means per-shoe (`pre_sell_scope = 'some'`), and **every shoe added starts ticked
Pre-sell** — scanned, added manually, or seeded from a PO manifest (`preSellDefaultRef` in
`Receiving.jsx`). The ones that weren't sold before landing are unticked on their cards.
Brent's shipments are mostly spoken for, so ticking each one was the long way round.
Ticking or unticking the shipment box also flips every shoe already in the cart.

What the question was protecting is kept: the tally (*"14 of 15 shoes marked
pre-sell"*) on Items and Review, and **every shoe unticked is refused** at Review
("…untick *Pre-sell shipment* on Step 1") — and at the server, unchanged. The server
side is untouched: `'all'` is still honoured for batches received with it, and a NULL
scope still means all (older batches). Tests: `e2e/presell-partial-wizard.spec.js`.

## No 1ID on a pre-sell pair (2026-12-01, warehouse request)

A shipment that is mostly pre-sold: those pairs are somebody's order and leave again, so
the warehouse sticks nothing on them. **Only the pairs that were NOT pre-sold get a 1ID.**

**At receiving** (`Receiving.jsx`; `preSellHeld` / `stickerFree`, beside the box-swap rule
that already skipped the sticker):
- A shoe still ticked **Pre-sell** never asks for a 1ID (raw mode) and gets **no printed
  label** (print mode). Its row reads *no 1ID · pre-sell*.
- **Unticked** → every pair of it needs a 1ID, exactly as before (`needsSticker`).
- **One scan bar, both orders of work, no mode.** A scan is a 1ID or a shoe by its shape
  (`isRollVin`):
  - *A — all the shoes first:* scan the box, untick what wasn't pre-sold, scan the 1IDs;
    they land on the unticked rows.
  - *B — shoe, then its 1ID:* a 1ID scanned **straight after** a shoe says that pair was
    NOT pre-sold. The pair is **moved, with its 1ID, onto an unticked line of the same shoe**
    (`splitOut`: the one already there, or a new one beside it; a ticked line holding only
    that pair is simply unticked in place). The flash says *"has a 1ID, so NOT pre-sell: the
    PH team will list it"* and the tally (*N of M shoes marked pre-sell*) moves with it. One
    shoe can so be part spoken for: its held pairs on the ticked line, the rest on the
    unticked one.
- **Held is a property of the LINE, never of one pair inside it.** Every line is all-held or
  all-not, and its pairs are interchangeable — which is what counts, Undo, merges and the
  commit rely on (`preSell: it.preSell`). An earlier version marked single pairs inside a
  ticked line; three Codex QA rounds showed how many ways that could put a 1ID on the wrong
  pair (a count stepped down, rows merged, Undo), so it was replaced by the move.
- **A 1ID is never guessed onto a pre-sell pair.** The "pair just scanned" (`lastPairRef`) is
  spent by one sticker, the next shoe, a tick/untick, a count stepped down, the size
  picker, Undo and Review. With nothing waiting, a 1ID is refused ("nothing to go on").
  Freeing a pair by accident is the expensive direction (see *Freeing and holding*). What
  keeps that true under a fast gun:
  - **The newest scan owns the next sticker** — `lastPairRef` is `{lineKey, pending}` from
    the moment a shoe is scanned and only THAT scan's lookup may fill it in (`landed`), so
    the catalogue answering out of order cannot move it. A 1ID arriving while its shoe is
    still being looked up is refused ("Still looking that shoe up — scan it again"), never
    put on another row.
  - **On a pre-sell shipment the 1ID goes on at once and is checked after** (`bindSticker`).
    Nothing waits on the network between the scan and the bind, so Undo sees scans in the
    order they were made and Review counts the pair straight away. A sticker the server
    then refuses (used / voided) is **taken back off out loud**: a moved pair goes back to
    its ticked line (`splitBack` — held, the safe side), and the replacement is aimed at the
    same pair only if nothing was done since (`actionSeqRef`). A commit waits for checks
    still out (`pendingChecksRef`) and sends the person back to a row left without its 1ID.
    An ordinary shipment keeps the old order (check, then bind) untouched.
  - **Undo reverses one scan at a time**: a 1ID first (a moved pair goes back, held), then
    the shoe. One scan is one pair: a row holding more is stepped back one, never dropped
    whole; a row of the order's own sheet is never removed; a scan undone while its lookup
    was out does not come back.
  - **Only a pre-printed 1ID counts as a sticker in raw mode** (`stuck`): a dated number
    left in the slot no longer passes for one. Both ways of switching raw mode on keep the
    1IDs already scanned (`keepRoll`) and drop only the numbers reserved for printing.
  - Refusals leave a `scan_failures` row (`presell_no_pair`, `presell_sticker_early`,
    `void` / `assigned` for one taken back off; `presell_sticker_refused` on the Pre-sell page).
- **"Nothing would be held" is checked three times** (`noHoldMsg`): going to Review, leaving
  it, and at Finish — a shoe can be unticked ON Review. A purchase order with one label
  counts as a one-box shipment.
- **The shipment tick belongs to the batch once there is one**: shown, disabled, in box mode
  and on a resumed order — and a fresh session resuming a PO takes the batch's answer over
  **both ways** (`applyPo`: a tick left on does not hold an ordinary order's next box
  either). If that read fails the order is unlinked with a message — never received on as
  if it were fresh.
- The phone camera reads a 1ID as a 1ID in raw mode (`mode="rescale"`; `product` strips it to
  digits), and on a pre-sell shipment the same barcode fires again once it has been out of
  view 1.5 s (`refireAfterGapMs`) — identical boxes follow each other with no sticker in
  between. Other receives keep "one barcode fires once".
- **Ticking Pre-sell by hand wins**: every pair on that line is held again (stickers already
  on stay on). If no line of a one-box shipment is ticked, Review refuses — nothing would be
  held.
- On a **PO checklist** the row says *pre-sell · no 1ID*. A row of the order's own sheet is
  **not split**: a 1ID scanned onto a ticked sheet row is refused with what to do (untick the
  shoe on Review — the tick is only there on a sheet — then scan its 1IDs). A shoe that is
  not on the sheet behaves like any cart line.
- `ensureManifestVins` reserves no system number for a pre-sell shoe in raw mode — a number
  in the slot would leave a 1ID scanned later nowhere to go.

**What is saved.** Each pair is committed with its line's tick. A pair
that stays pre-sell and wears no pre-printed 1ID is saved with **`items.no_sticker = true`**
(`normalizeItems` → `insertItems`): its VIN is a system number that is on nothing — a held
**box-swap** pair included (a sticker scanned at the swap clears it; the "print its VIN"
way does not — the label is confirmed on the Pre-sell page). **The server derives the flag**
(`normalizeItems`: a pair marked pre-sell on its own line, no roll VIN) — a caller that
forgets to say "bare" cannot save a bare pair as stickered. Shipment-wide `'all'` holds
(older batches) are untouched. No label is printed for any
pre-sell pair, nor for a pair already wearing a pre-printed 1ID, and the saved window says
how many went in bare.

**Afterwards — a bare pair cannot be freed.** Freed means PH lists it, and a listed pair
nobody can scan is a sale the warehouse cannot find. So:
- `releasePreSell` returns `needSticker` (409, all or nothing) while any pair in scope is
  `no_sticker` — both **Free the remaining** and **Not pre-sell**. The confirm dialog says
  it before the call. **One statement**: the check and the write share a snapshot, and
  `AND NOT no_sticker` on the write means a bare pair is never freed whatever races.
- The Pre-sell page shows **no 1ID ×N** on the size row → *Put a 1ID on*
  (`POST /api/presell/sticker { batchId, sku, size, action }`):
  - `scan` + `vin` → `putPreSellSticker`: a **pre-printed** 1ID only (a dated label is the
    print path), one pair per scan. One statement picks and locks the pair, claims the
    sticker and writes the pair + its history line — or nothing: a pair marked sold a beat
    earlier is skipped, a sticker voided/used a beat earlier claims nothing and the pair is
    not written, and a number in the Deleted archive is spent.
  - `labels` → the row's bare pairs for `LabelSheet`. **Changes nothing** — a cancelled
    print dialog leaves them bare.
  - `labelled` + `vins` → `confirmPreSellLabels`: *"Yes — the labels are on the pairs"*.
    Only this clears the flag, for the numbers that were printed.
  - The row is addressed exactly as stored — in `sticker`, `release` and `mark-sold` alike:
    a NULL style code is a row (**"Not pre-sell" on a shoe with no code frees that shoe, not
    the shipment** — `shoe` flag), an over-long one is refused, never cut short. Up to 2,000
    labels per confirm; more is refused whole, and the dialog stays open while any pair of
    the size is still bare. Known limit: two DIFFERENT shoes with no style code and the same
    size share one row on this page (`listPreSellGroups` groups by code).
- `setPreSellSold` takes the **bare pairs first** (`ORDER BY no_sticker DESC, id`), so what an
  order covers is what has no sticker, and what is left to free is what has one.
- A `pre_sold` pair may stay bare: it leaves on its order. Inventory's item detail shows
  *no 1ID on the pair · pre-sell*.

Not changed: batches received before this (and `'all'`-scope ones) — every pair has its
sticker and `no_sticker` is false. Needs `db:setup` (`items.no_sticker`).
Tests: `e2e/presell-no-1id.spec.js`.

## All of it, or only some (2026-09-23 — superseded the same day, see above)

**What went wrong.** Nine boxes, fifteen SKUs, **one** of them actually sold before it
landed — and all fifteen came out held, invisible to PH. The checkbox asked about the
*shipment*, `insertItems` copied that one answer onto every unit, and in a multi-box
batch `box-commit` re-read `batches.pre_sell` for boxes 2..9 and stamped everything that
landed in them too. Nothing on any screen said how many shoes were being held.

**The question now has two halves.** Ticking *Pre-sell shipment* opens a second,
unanswered question — *Is **all** of this shipment pre-sold?* — with the same shape and
the same reasoning as the manifest Yes/No beside it: **nothing is pre-selected**, and
`goStep2` refuses to move on until it is answered. The old checkbox silently meant "all
of it", which is exactly the assumption that did the damage.
- **All of it** → today's behaviour, unchanged. Every pair is held.
- **Only some** → the batch keeps `pre_sell = true` (it *was* a pre-sell shipment, and the
  chips and this page are keyed on that), and each **cart row** carries a **Pre-sell**
  toggle beside the Box / No box and GOAT-only controls it already had. It is a property
  of the shoe, like those two — not a mode you are in.

**Why not two scanning passes.** The floor's own proposal was to scan the pre-sell pairs
first and the rest after, per box. That adds a second sticky mode on top of "Scanning as:
With box / No box" (four combinations), makes somebody sort every carton into two piles
before scanning — nine times — against the one rule rapid scan is built on, and still
leaves a pair scanned in the wrong pass looking identical on screen. The chip needs no
sort, no mode and no order, and it is visible on the row for the rest of the session.

**The count is stated, twice.** `.presell-tally` on the Items step and again on Review:
*"1 of 15 shoes marked pre-sell"*. Fifteen of fifteen held, when one was meant to be, is
what nobody could see last time.

**Half an answer is refused.** "Only some" with nothing marked is not a shipment with no
pre-sell in it — committing it would list somebody else's pairs. `goStep3` blocks it on
the single-box path and `api/batches/commit.js` refuses it at the door (400). A **box** of
a multi-box shipment may legitimately hold none: eight of the nine did.

**Where the scope is read, and why it is on the batch.** `box-commit` has no header to
read — it re-reads the batch row for every box. `preSellAll = batch.pre_sell === true &&
batch.pre_sell_scope !== 'some'` is what stops box 7 holding its own contents. A **NULL**
scope therefore has to mean *all*: that is what every batch received before this existed
carries, and it must keep behaving the way it was received.

**`normalizeItems` reads the two as an OR** (`preSellAll === true || it.preSell === true`),
so the shipment answer and the line answer can never fight. The option was renamed from
`preSell` to `preSellAll`; it is passed by all three intake paths.

**Both directions are correctable, and the second one matters more.** Over-holding is
visible and merely annoying — fifteen shoes sitting on this page. **Under**-holding is
invisible and expensive: an unmarked pair reaches PH, gets listed, and can be sold to a
second buyer while the first order still stands. So the Pre-sell page carries both
corrections — see **Freeing and holding** below.

## What the flag holds back

`pre_sell` is a **second, parallel exclusion to `PH_EXCLUDED_KINDS`** — same idea,
different axis (a *kind* of batch vs. a state a unit can leave). It is guarded at
the same places, and for the same reason: guarding the New Inventory query alone is
never enough.

| Where | Guard |
|---|---|
| `phListItems` (both branches) | `AND NOT i.pre_sell` |
| PH pending-count badges | `ph_managed` = kind-check **AND** `NOT it.pre_sell` |
| `recomputeUnlistedPrices` | `AND NOT items.pre_sell` |
| `getItemsForGiRefresh` | `AND NOT i.pre_sell` |

A pre-sell unit is therefore invisible to PH's New Inventory, contributes to no
listing badge, and is never priced by a GI refresh — while staying perfectly
ordinary everywhere else (Inventory, shelving, labels, locations, costs, the PO).

The pending-counts query also returns **`presell_pending`** — pre-sell units still
waiting for an answer: not `pre_sold`/`sold`/`shipped`/`missing`/`issue` — which badges
the home card. **`pre_sold` is answered (2026-09-23).** It used to count, so a shipment
sold 47 of 47 stayed on the home page as "Pre-sell to work" with nothing left to do: a
spoken-for pair leaves through the ordinary scan-out, never from the Pre-sell page.

## The chip (`src/components/PreSellChip.jsx`)

One component, four states, shown anywhere a batch, box or unit is on screen —
because the flag changes what may be done with the stock, and someone standing over
a shelf has no other way to tell. **Only the unusual state is chipped**; chipping
every ordinary shipment teaches people to stop reading chips.

| State | Reads | Keyed on |
|---|---|---|
| held | **Pre-sell** | `items.pre_sell` |
| part held | **N pre-sell** | some units of a group held |
| spoken for | **Pre-sold** | `status = 'pre_sold'` |
| released | **Was pre-sell** | `batches.pre_sell` with no unit still held |

**Why the fourth exists.** `items.pre_sell` is the unit's *current* state and release
clears it, so a freed pair is indistinguishable from ordinary restock the moment it
lands on Rescale Stock — and "why does half this shipment never appear?" becomes
unanswerable. `batches.pre_sell` is what the shipment **was** and never changes, so
it is carried as **`from_pre_sell`** on `queryItems` and both branches of
`phListItems`, and grouped as `wasPreSell` / `wasPreSellCount` in `src/lib/ph.js`.

Where the live chip **replaces** the sync badges (a held pair has no sync state worth
showing), the released chip sits **beside** them and is styled quiet, not amber: the
pair is ordinary stock again and its badges mean something. On the PH grid it only
ever appears on released pairs — a held one is invisible to every PH surface by
design, so there is no row to chip.

⚠️ These queries are JS template literals. **No backticks in their SQL comments** —
one closes the string and the whole module fails to parse.

## The Pre-sell page (`/presell`, `src/screens/PreSell.jsx`)

Warehouse (admin auto-allowed), in the warehouse app — a card in **Receiving
Shipment Orders**, plus a Needs-attention tile keyed on `presell_pending`. The page has two tabs, **To work** and **Done**
(`?view=done`): a shipment with nothing left to free (every pair `pre_sold`) moves to
Done. It is still editable there — lowering a count is how a sale that fell through
hands a pair back. Rows are
grouped shipment → shoe → size
(`listPreSellGroups`), each showing **arrived / sold / remains**. Each **shoe** header
carries **Not pre-sell** and each shipment carries **＋ Hold another shoe** — the two
corrections, see *Freeing and holding*. Both confirm through `<Modal>` rather than
`window.confirm`, which can't be styled and reads badly on a phone.

Two ways to say a pair is spoken for, both ending in status **`pre_sold`**:

1. **Type the count** per size → `POST /api/presell/mark-sold`
   `{batchId, sku, size, qty}` → `setPreSellSold`. The units are interchangeable
   (same shoe, same size, not yet shelved), so it takes the **oldest ids first**
   for determinism rather than making anyone choose a VIN. **Lowering the number
   hands units back** (→ `needs_shelf`) — a pre-sale that falls through is normal.
2. **Scan a 1ID / VIN** → same endpoint with `{vin}` → `markPreSoldByVin`. Names the
   pair instead of letting the system pick. Rejects a VIN that isn't on a pre-sell
   shipment, or is already `pre_sold`/`sold`/`shipped`, each with its own message.

**`pre_sold`, not `sold`.** The pair is still on our floor and hasn't shipped;
`sold` is terminal and cascades. It reaches `sold`/`shipped` through the normal
scan-out when it actually leaves. Claiming it early would strand the unit if the
order collapsed.

## Freeing and holding (was "Release → listing")

**Free the remaining** → `POST /api/presell/release` → `releasePreSell` clears `pre_sell`
and stamps **`items.presell_freed_at = now()`** on every unit of that batch that is
**not** `pre_sold`/`sold`/`shipped`/`missing`/`issue`, and logs a `note` event.

**They land on NEW INVENTORY (changed 2026-09-23), not Rescale Stock.** Freed pairs are
what they always were — ordinary arrivals that were held back for a while — so
`restock_pending` is left false and PH picks them up on the tab that means "new stock to
price and list". Release used to set `restock_pending` instead, for exactly one reason:
New Inventory is filtered by date, and a pair freed weeks after it arrived fell outside
the window PH looks at, so it would have been seen by nobody.

**That reason is now fixed at the source.** `phListItems`' receiving branch selects,
filters and orders on `coalesce(i.presell_freed_at, i.created_at)`: a freed pair is dated
by **the day it was freed**, which is the day it became PH's work. The Rescale tab already
takes exactly this reading of its own `rescaled` event, for the same reason. Ordinary
stock has a NULL `presell_freed_at` and is unaffected.

**Nothing moves under PH's feet.** Units released *before* this change keep
`restock_pending = true` and stay on Rescale Stock exactly where they were left. The
change applies to what is freed from now on.

**One worklist still owns the pair.** The receiving branch keeps
`AND (${kind} IS NULL OR NOT i.restock_pending)`, so the old released units stay on
Rescale and the new ones stay on New Inventory — never both. Two lists claiming the same
pair is how it gets listed twice, or left because each side assumed the other had it.

**Units already `pre_sold` are left alone** — they keep `pre_sell = true` and stay on the
Pre-sell page. This is why `phListItems` tests the *item* flag: freeing part of a batch
leaves the rest held.

### The two corrections

Pre-sell is declared per shoe now, so it can be got wrong in both directions. Both fixes
live on the Pre-sell page, and both are warehouse-only.

| | Where | Does |
|---|---|---|
| **Not pre-sell** | the ✎-style button on each **shoe header** | `POST /api/presell/release { batchId, sku, reason: 'not_presell' }` — frees that one shoe. Whole-batch release could free the fourteen marked in error only by freeing the one that is genuinely spoken for with them. |
| **＋ Hold another shoe** | the shipment's actions | `POST /api/presell/hold { batchId, sku }` → `holdPreSell` — puts a missed shoe back. `GET /api/presell/hold?batchId=` (`listBatchShoes`) lists the shipment's shoes with held/free counts, so the picker offers them by name rather than asking anyone to type a style code. |

`reason` is recorded in the unit's event text: *"Not pre-sell after all — marked in error
at receiving"* vs *"Released from pre-sell — free to list"*. Two different stories about
the same pair, and the first one is the warehouse correcting itself.

`holdPreSell` refuses `sold`/`shipped`/`missing`/`issue` units — a pair that has left is
not ours to hold, and claiming it now would say something false about a closed sale. It
clears `presell_freed_at` with the hold, so a re-held pair is dated by its arrival again
if it is later freed for real.

## Endpoints

| Route | Who | Does |
|---|---|---|
| `GET /api/presell/list` | warehouse (admin auto) | `listPreSellGroups` |
| `POST /api/presell/mark-sold` | warehouse (admin auto) | count path or VIN path |
| `POST /api/presell/release` | warehouse (admin auto) | `releasePreSell` — whole batch, or one `sku` (optionally one `size`) |
| `GET /api/presell/hold?batchId=` | warehouse (admin auto) | `listBatchShoes` — the shipment's shoes, held/free |
| `POST /api/presell/hold` | warehouse (admin auto) | `holdPreSell` — put a missed shoe back |
| `POST /api/presell/sticker` | warehouse (admin auto) | `putPreSellSticker` — a 1ID (or a printed label) for a pair received with none |

All of them use `requireRole`, which auto-allows admin. **PH gets 403 on every one** —
guarded by `e2e/presell.spec.js`, because "PH can still see the rows" and "PH can
declare a pair sold" are different failures and only the second one matters.

## Where you can see the flag

A shipment-wide state that only appeared on its own page would be invisible to
anyone actually handling the stock, so `PreSellChip` (`src/components/PreSellChip.jsx`)
is rendered in four places:

| Where | What it reads | Query that carries it |
|---|---|---|
| Batches list rows (Open, Recent, Search) | `b.pre_sell` | `listBatches`, `searchBatches`, `listOpenBatches` |
| Batch detail header | `b.pre_sell` | `getBatchWithBoxes` (`b.*`) |
| **Each box card** inside a batch | `b.pre_sell` | same — a box is what somebody has open in front of them, and the header is scrolled away by then |
| Receiving → Recent | `b.pre_sell` | `listBatches` |
| Inventory rows | `g.pre_sell` / `g.preSellMixed` | `queryItems` (`i.pre_sell`) |

Only the unusual state gets a chip — unlike `PoKindChip`, where every order is
either shoes or boxes so a missing chip would be ambiguous. Here nearly every
shipment is ordinary, and chipping all of them is noise.

**Inventory needs a rollup, not the raw column.** `groupPhRows` builds a group with
`{...r}` from the *first* row and keys on `sku|status`, so one pre-sell batch's
unreleased pairs can share a group with ordinary stock of the same SKU — the chip
would then depend on row order. It is counted instead: `pre_sell` is all-units-true,
`preSellMixed`/`preSellCount` carry the partial case, and the chip has a dashed
"N pre-sell" variant. In Inventory the chip *replaces* `SyncBadges` (a pre-sell pair
is deliberately listed nowhere, so four greyed badges say nothing), the same call
`IntakeChip` makes for in-store and existing stock.

**Inventory's Status filter (2026-12-24, owner).** A held pre-sell pair is stored
`in_stock`, so **In Stock** used to list it beside the pairs we can sell (one Space Jam row:
25 pairs, 18 of them somebody's order). `queryItems` now treats two filter values specially:
`status=in_stock` adds `NOT i.pre_sell`, and `status=pre_sell` — **not a stored status**, the
dropdown's *Pre-sell (held for an order)* choice — is the held keys `AND i.pre_sell`. Every
other value (and *All*) is untouched, so a search with no status still shows both, with the
chip. `pre_sold` (covered by an order) was always its own status.

## Tests

`e2e/presell.spec.js` — 13 tests. The original seven: the flag lands on every unit;
**the multi-box path inherits it** (that path reads `pre_sell` off the batch row, not its
own request body, so the single-shot test does not cover it); **PH is refused** on
mark-sold and release; a pre-sell batch stays off PH New Inventory and out of its badges;
the count path and the scan path both reach `pre_sold`; lowering a count hands units back;
freeing moves only the remainder (now onto **New Inventory**). Six more for part pre-sell:
- only the **marked** shoes are held, and the unmarked ones are PH's work at once;
- **"only some" with nothing marked is a 400**, not a shipment filed as ordinary stock;
- **the nine-box bug**: box 2 of a part pre-sell shipment does not hold its own contents;
- a **NULL scope still holds everything**, so batches received before this keep behaving;
- **both corrections**: one shoe freed on its own (leaving the really-sold one held, with
  "marked in error" on its history), then put back — and PH 403s on the hold;
- **a freed pair is dated by the day it was freed**: a shipment aged 30 days, freed today,
  appears on *today's* New Inventory and not on the window it arrived in. That date is the
  whole reason freed pairs can go to New Inventory at all.

## Gotchas

- `useEffect(load, [])` where `load` returns a promise crashes the page with
  `TypeError: destroy is not a function` — React reads an effect's return value as
  its cleanup. Wrap it: `useEffect(() => { load(); }, [])`.
- Adding a new PH-facing query means adding `NOT pre_sell` to it, exactly as it
  means adding the `PH_EXCLUDED_KINDS` check (`docs/context/ph-excluded-kinds` /
  `in-store.md`).
- A new `NavIcon` name that isn't in `PATHS` **silently falls back to the magnifier** —
  `presell` has its own bookmark glyph in `src/components/NavIcons.jsx`.
- The chip borrowed `.no-track-check`'s look at first, which is the class
  `e2e/receiving-no-tracking.spec.js` selects the no-tracking checkbox by; two
  elements then matched and the spec failed in strict mode. Share styling by adding
  to a CSS selector list, never by reusing a class e2e keys on.
- Needs `db:setup` (`batches.pre_sell`, `batches.pre_sell_scope` + its CHECK,
  `items.pre_sell`, `items.presell_freed_at`, the partial index).
- **A backtick in a SQL comment inside `db.js` closes the template literal** and the whole
  module fails to parse. The `presell_freed_at` comment in `phListItems` was written with
  one around a column name and took the server down on the spot.
- The per-shoe chip is a property of the CART ROW, so it belongs in the **merge keys**
  (`x.preSell === item.preSell`, beside `withBox` and `goatOnly`) in both places a scan
  can merge into an existing line. Without it, scanning an unmarked pair of a shoe you had
  marked would silently fold the two together and hold — or free — the wrong pairs.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`, `src/lib/help/preSell.js`) fixed,
all in `src/screens/PreSell.jsx`, no schema change:
- **A first read that failed stayed "Loading…" for ever.** A failed read now has its own state
  (`loadError`) and line: *"The list was not loaded."* / *"The list was not read again, so the
  numbers below may be old."* + **↻ Try again**. It is cleared by the next read that works
  (a live re-read included); the red message about an ACTION (`error`) is separate.
- **An emptied Sold box was saved as 0** the moment it was left, which handed every sold pair
  of that size back (`pre_sold` → `needs_shelf`). An empty box now saves nothing and the saved
  number comes back.
- **The Sold box could keep a number the server never took**: a number over Arrived on a row
  already full (clamped to the same count, so nothing was sent and the keyed box was not
  remounted), and a save that failed. Both put the saved number back.
- **"Not pre-sell" on a shoe with nothing left to free** opened a dialog about "0 pairs" that
  the server then refused. The button is off when every size of the shoe has 0 remaining.
- **A refused scan in the top box left no row.** It now writes `scan_failures`
  (reason `presell_mark_refused`, screen `presell`; the reason is in `api/items/scan-failure.js`).
- A scan made while the guide is open is not taken, and the page says so.

Found, NOT fixed (needs a decision): a shoe received with **no style code** is offered by
"＋ Hold another shoe" (with an empty code) but `POST /api/presell/hold` refuses a null `sku`
("Which shoe?"); lowering a Sold count always sets the pair to `needs_shelf`, whatever its
status was before it was marked; a shipment with no held pair is not on the page at all, so
"＋ Hold another shoe" cannot be reached for it from here.
