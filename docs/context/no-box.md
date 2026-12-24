# No Box / Not Ready

## /no-box — two cards (2026-11-03)
`src/screens/NoBoxHub.jsx`. The Home tile opens a choice of two jobs; the sub-page is the
second path segment, so a refresh or a link lands on the same one (`/nobox` still works):

| Card | Path | Screen |
|---|---|---|
| **Box swap** | `/no-box/box-swap` | `BoxSwap.jsx` — below |
| **Print box labels** | `/no-box/print-box-labels` | `NoBoxReport.jsx` — the No Box queue (this page, below) |

The PH team's `/ph/nobox` is unchanged (the No Box queue only, read-only) — box swap is
never theirs.

## Box swap (Brent, 2026-11-03)
**Why.** Andrew's pairs came with no box. Inbounding them as *No box* sent them to the No
Box queue and the PH team and asked for a VIN sticker on the spot, so Brent stopped
inbounding them — and with nothing received, Kevin couldn't audit the order.

**Inbound** (`Receiving.jsx`): a third box answer beside *With box* / *No box* —
**Box swap** — on the "Scanning as" bar, on each cart row, and per shoe on the **PO manifest
sheet** (`.po-manifest-box`; it has to be there, because in raw-sticker mode an
un-stickered pair blocks the box from closing). A box-swap line is `withBox:false,
boxSwap:true`:
- **no sticker asked for** (`needsSticker`, `stickersShort`, `pickStickerSlot` and the
  manifest's `1ID n/m` all skip it; the row shows `box swap · sticker later`),
- **no label printed** at commit (`printItems` filters it out),
- **not a "No box" auto-issue** (`autoIssues` skips it — it's deliberate), **but its BOX
  problem is required** (2026-11-03): the Issues step shows a **"Box swap — what's wrong with
  the box?"** card (`#box-issue`) listing the swap pairs — **No lid** (`box_no_lid`, the
  DEFAULT, pre-selected: bought and delivered without its lid — Brent 2026-11-04; recorded on
  the batch but opens **no** Inbound Issues case, `NOT_A_CASE`) / **Box damaged** (`boxes_damaged`) /
  **Box missing** (`box_missing`, new in `ISSUE_TYPES`) and **a short note** — Submit is
  refused until both (`boxIssueMissing`); **a photo is optional** (shipment-photo upload, asked
  for but never blocking — user's call 2026-11-04). It commits as
  ONE `shipment_issues` row ("<note> — Box swap: SKU 9 ×2, …") with the photos, so it's on
  the Batch page and opens an **Inbound Issues** case for PH (`opensCase`),
- committed as **`status = 'box_swap'`**, `with_box = false` (`normalizeItems`, intake.js)
  under a system VIN nobody prints. It's on its batch, so the **PO reconciliation counts it
  as received** (status-agnostic) — Kevin can audit.
- **Never the PH team's**: kept off `phListItems` (both branches; the admin Report still shows
  it, like no-box), the PH badges (`listable` excludes it), GI re-pricing, the waitlist,
  and `shelveItems` refuses it (`reason:'box_swap'`, even with "has a box now"). A FOURTH
  status-level exclusion beside no_box / issue — add `box_swap` wherever those are excluded.
- `pendingCounts.box_swap` → the Home tile's **Box swap** badge and the card's *Waiting*.
- **No schema change**: `status` is free text and `item_events.type` has no check.

**The swap** (`/no-box/box-swap`, `BoxSwap.jsx` → `GET/POST /api/items/box-swap`,
`listBoxSwapItems` / `swapBoxPair` in db.js), warehouse/admin. Scan at the top, list below:
1. **Scan the box UPC** (or type a SKU — it narrows the list and picks a single match — or
   tap a row). The list is one row per shoe + size with a count (`×2`), UPC, PO code and
   date in — pairs of one size are interchangeable, so the oldest goes first.
2. **Scan the VIN sticker** going on it → the pair **takes that number** (its system VIN
   is replaced), `with_box = true`, `status = 'needs_shelf'` → Shelve, and only now PH.
   A roll sticker is claimed in `vin_stock`; a used/voided sticker or one already on
   another pair is refused by name; a sticker scanned before the shoe says "scan the shoe
   first". Compare-and-set on `status = 'box_swap'`. Logged as `item_events.type =
   'box_swapped'` ("sticker SBM-R-… put on (was system VIN SBM-…)"); `inbound_issues.vin`
   follows the pair. Failed scans go to `scan_failures` (`box_swap_no_match`,
   `box_swap_sticker_first`).
- **No sticker? Print its VIN** — keeps the system VIN, boxes the pair, opens the VIN label
  print. **Box label** — the UPC box label (per pair, or all of a size from the list).
  **No box coming** — one pair moves to the No Box queue (`status_change → no_box`) **and its
  VIN label print opens** — a no-box pair always carries its sticker, and a box-swap pair
  never got one at inbound.
- Tests: `e2e/box-swap.spec.js` (PO inbound in raw mode, PH exclusion, shelving refused, the
  two cards, scan → sticker, reused sticker, print-its-VIN, no box coming).

---

Two screens sit under Put-away: the **No Box queue** (this page — units received
without a box, waiting to be resolved) and the **Box Labels tool**
(`/box-labels`, below) — an ad-hoc generator for replacement box labels.

Component: `NoBoxReport` in `src/App.jsx`. Endpoint: `api/items/no-box.js`
(`listNoBoxItems(from,to)`). Resolve actions: `api/items/box-found.js`
(`markBoxFound`) + `api/items/event.js` (status_change).

## What it is
- A worklist of units received **without a box** (status `no_box`). They are
  **not postable** → hidden from the PH report. PH sees it view-only;
  warehouse/admin resolve. **In-store** no-box units (`kind='instore'`) appear
  here too — the queue is kind-agnostic; warehouse resolves them the same way
  (`in-store.md`).
- Day/Week/Month date filter (`DateRangeBar`).

## Resolve (warehouse/admin)
- Primary: **"📦 Box found → With Box"** → `markBoxFound` sets `with_box=true` +
  status `needs_shelf`, making the unit **sellable** (returns to the report).
  We never sell without a box.
- Secondary: an "Other status…" dropdown for edge cases (e.g. Missing) →
  `itemEvent(vin,'status_change',...)`.

## UPC box labels
- **Print box labels** (`LabelSheet mode` box-style): recreates a real shoe-box
  label — vertical UPC barcode on the left **with the UPC digits down the outside
  left edge and the bars inboard of them**, then **NAME → colorway → size → SKU**
  down the right, the order and
  weighting a Nike box label uses (colorway sits directly under the name in a
  lighter/narrower face, 2-line clamp). So no-box pairs scan and read like a
  normal boxed pair.
  - **The digits are drawn INTO the barcode canvas** (`displayValue`), not printed
    as a separate row like the VIN/shelf labels do — the barcode is rotated, and
    only text baked into the canvas turns with it and stays glued to the bars.
  - **The rotation direction is load-bearing** (`rotate90`, 90° **CW**). Clockwise
    puts the digits on the OUTSIDE left edge, reading top-to-bottom, with the bars
    between them and the text — what Nike prints on a real box, and the strip still
    visible when boxes are stacked on a shelf. Counter-clockwise (what we shipped
    until 2026-08-22) buries the number on the inside edge, between the bars and the
    text column. Brent asked for the flip off the floor.
    They ship with **`flat: true`**, which is load-bearing: JsBarcode's default
    UPC-A layout hangs the first and last digit OUTSIDE the guard bars and widens
    the canvas ~17%, and since the barcode scales to a fixed length on the label, a
    wider canvas means **narrower modules** (0.241 mm → 0.206 mm on the smallest
    stock, on a code already under GS1 nominal). Flat centres the digits under the
    bars instead, so the number costs ~9% of bar *height* and nothing of
    scannability. **Never set `displayValue` without `flat`.** Accessible **only on this page**
  and from the Box Labels tool. Emitted as an exact-size PDF
  (`src/lib/labelPdf.js`, `drawBoxLabel`); no-UPC records fall back to a
  centered text-only label with the same row order. The whole text column
  auto-scales to fit, so a 2-line name + 2-line colorway still fits small stock.
  See `docs/context/locations.md` "Labels" for the why (iOS AirPrint
  scaling/footer fix) — and for the two ways this went wrong in the field: a CSP
  that blocked the print iframe, and lazy chunks that 404 in a tab left open
  across a deploy (blank barcode column + dead Print button). Only a record with
  **no UPC at all** gets the text-only label; a UPC we hold but fail to encode
  now fails the print loudly rather than printing "No UPC on file".
- Uses `items.upc` (+ colorway). UPC must be on the record (captured at
  scan/lookup). Legacy items without a UPC can't be backfilled by SKU (per-size
  UPCs aren't in the SKU lookup) → the page **prompts** for one before printing, typed off
  the tongue label inside the shoe, and saves it to the unit
  (`api/items/set-upc.js`). No reverse-lookup endpoint — deliberate.
- **A scanned UPC fills the gap — once a person confirms the shoe.**
  `POST /api/items/backfill-upc` (warehouse + ph_team) writes a scanned code onto
  **every** pair of that style and that exact size that has none on file. Both the
  Box Labels tool and the Inventory search bar call it on any UPC, so the codes
  staff read off real boxes accumulate instead of being answered once and thrown
  away.
  - **Two phases, because the catalogue is sometimes wrong.** One UPC can come back
    carrying variants from several different products and the lookup takes the
    first (`sku-multi-code`), so `{ upc }` only *asks*: it returns the shoe it
    thinks the code names and writes nothing. `{ upc, confirm: { sku, size } }`
    writes. The client can **veto or approve, never dictate** — phase two re-runs
    the lookup and refuses (`reason: 'changed'`) if the style or size the person was
    shown is no longer what comes back, so a hand-edited request can't put an
    arbitrary code on arbitrary stock.
  - **The prompt asks about the shoe, not about saving** (`src/components/UpcCheck.jsx`).
    Photo, name, style, size, Yes/No. Asked "shall I save this?" somebody answers
    from whether they want the chore; asked "is this the shoe in your hand?" they
    answer from the box, which is the only thing they can actually verify. When the
    barcode pointed at more than one product the prompt says so.
  - **Nobody is asked a question whose answer changes nothing** — if no pair of that
    style+size is missing a UPC, phase one returns `nothing-to-fill` silently
    (`countUnitsMissingUpc`). A code the catalogue can't place is also a quiet
    no-op, never an error on a search bar.
  - It only ever fills a **blank** (a hand-corrected UPC is never overwritten), the
    **size comes from the lookup server-side** (a client-supplied size is a guess —
    `receiving.md`), and each fill is logged to the unit's history as a note.
  - On Box Labels the ask runs **after** the scan's own answer is on screen and
    never blocks it; saying Yes re-asks `api/items/find` so the newly-matching pairs
    replace the anonymous catalogue hit with their real VINs.
- **A missing UPC is safer than a borrowed one.** Receiving used to stamp one
  scanned UPC on every size in a box (`receiving.md`), so a size-8.5 pair printed
  size 10's barcode — and a replacement box then scanned as size 10 for good.
  Fixed at intake 2026-09-03, and 1,029 existing units had their wrong code
  cleared (`scripts/repair-unit-upcs.mjs`, old code kept in `items.notes`). Those
  pairs now hit the prompt where they used to print silently: that is the fix
  working, not a regression.
- **Sizes carry a men's/women's marker** — "9 W", "11.5 M", drawn as ONE string
  at the size's own font size (warehouse feedback: a bare "9" doesn't say which
  it is, and the marker should read as big as the number).
  `sizeParts()`/`sizeLabel()` in `src/lib/codes.js` resolve it in order:
  the size string's own suffix ("8.5W"/"10Y") → `items.gender` (Men/Women/
  Youth/Toddler/Unisex, set by `normalizeGender`) → the product name
  ("Wmns …", "(GS)"). **Unisex and unknown print BARE** — a wrong letter on the
  box is worse than none. Most older rows have `gender` NULL, which is why the
  name fallback matters; the Box Labels tool now stores the catalogue's gender on
  units it mints. Same helper drives the on-screen size text on both pages.

## Box Labels tool (`/box-labels`)

`src/screens/BoxLabels.jsx`, route `box-labels`, Home tile under **Put-away**.
Admin + warehouse (ph_team never reaches the main router). One scan field routed
by code shape (`src/lib/codes.js`) into three jobs:

| Scan | Result |
|---|---|
| **VIN** (`isVinCode`) → `api/items/lookup` | The pair is already in the system: **Print box label** + **Reprint VIN label**. |
| **UPC / SKU** → `api/items/find` **first** | Exact match against **our own stock**. Lists the real units ("Use this VIN" → the VIN flow) so nobody mints a duplicate. |
| …then **UPC** → `api/upc-search` | Catalogue hit *with* the scanned size (only the StockX proxy carries per-UPC size). |
| …then anything else → `api/sku-search` | Catalogue hit, size picked from the Alias size run. No UPC (the catalogue is per-SKU). |

**Our own stock is asked first, always.** The third-party catalogue does not know
about old stock, in-store buys or anything hand-entered, so a catalogue-only
lookup answered "No product found for that UPC" *while the UPC sat on the item*.
`api/items/find.js` → `findStockByCode` matches a UPC on digits only, and a SKU
with spaces/dashes stripped (so `DQ8426 109` finds `DQ8426-109`). A code is only
treated as a UPC when it is digits **end to end** — deriving digits from anywhere
in the string reads a SKU like `MQA-NOBOX-1785906559725` as a 13-digit UPC.

From a catalogue hit (no unit behind it) there are two actions:
- **Print box label only** — prints, records nothing.
- **Give it a VIN + print both** — behind a confirm, since it's the one action
  that writes inventory. Commits **one** unit as `kind='existing'` (so it's
  PH-excluded like all old stock, and recorded already-listed), `with_box=true`
  (the replacement label *is* its box) → status `needs_shelf`, so it shows up in
  Shelve/Put-away. Box label prints first; the VIN sticker is a second job
  because the two use different label stock.

**Server:** `api/batches/commit.js` normally *requires* a `locationCode` for
`kind='existing'` (the Existing Stock screen counts shelf by shelf, standing at
the shelf). This tool is the one exception — the pair is in hand being re-boxed —
so it sends `noShelf: true` with no `locationCode`. The guard still fires for
everything else, and a *bad* shelf code is still a 404 even with `noShelf`.

**The size list, and typing one that isn't on it (2026-09-19).** Two reports from the
floor, both about the same dropdown:
- **A size we hold was missing** — 305381-007 had a 12 and the tool would not offer
  it. `items/find` lists the **25 newest** units and the size list was read off that
  page, so anything older than the 25th pair lost its size. `findStockSizesByCode`
  now reads the sizes (and the total) across *every* unit under the code; the unit
  list stays a page of 25 and says so ("the newest 25 are listed — for an older one,
  scan its VIN sticker"). **The list is folded by default** behind *Show the list*: the
  user's point — scanning the VIN sticker IS the fast path for a pair that has one, so
  the list is a net for a SKU scanned on such a pair, not the first thing to read past
  on the way to the size.
- **A size we don't hold couldn't be typed.** The dropdown is there because a pick
  can't be mistyped, not to stop a size — a label for the first 12.5 of a style is a
  normal job. **Other size…** at the bottom of the list opens the free box (sizes print
  as written: 12.5, 8W, 6Y); *Pick from the list* goes back. Never auto-focused on
  mobile (iOS keyboard trap).

**The UPC comes from the catalogue before it comes from a person (2026-09-19).**
`GET /api/upc-for-size?sku=&size=` → `stockxUpcForSkuSize` (`api/_lib/stockx.js`): the
official StockX API's variants carry `gtins` (`[{ type:'UPC'|'EAN', identifier }]`) per
size, which the pricing code had been dropping. Verified live on 305381-007 before
building: size 12 → `198965021212`, the number already on our own `SBM-R-004922`;
all 18 sizes answered. `stockxVariants` now keeps `upc`; two cached requests; the
style must match EXACTLY (`product.exact`) or `upc` is null — never a barcode off
another colourway. When a print finds no UPC on the record, the prompt opens
*"Checking the catalogue…"*, then pre-filled **"Found on StockX for this size"** with
one *Save & print* — the tap that prints is also the look that checks it; a miss or
a 503 falls back to the tongue-label ask exactly as before.

**The UPC follows the SIZE.** Found while testing: on an inventory hit the card carried
"the first UPC any unit had", so a label for a 12 we held without a UPC printed
straight away with the 11's barcode and never asked. `found.upcBySize` keeps them per
size; `pickSize` sets `upc` from it; a scanned UPC stays with the size it came back
with; a typed/confirmed one is remembered under its size. Two tests pin it.

No schema change. Covered by `e2e/box-labels.spec.js`.

## Page-guide QA (2026-12-25)
Server guards, so a stale list or a second request cannot change the wrong pair
(`e2e/no-box-guards.spec.js`). Every refusal is a 409 with a sentence saying what to do.

- **Use a box** (`useBoxOnItem`): one transaction with the box row and the pair row locked;
  the box must be an unused `boxes` unit in stock and the pair still `no_box`. A pair held by
  an open inbound issue is refused. One carton can never go onto two pairs.
- **Box found** (`markBoxFound`): only a pair still `no_box`.
- **Box swap**: a refused sticker writes a `scan_failures` row (screen `box-swap`: `not_a_vin`,
  `assigned`, `void`, `duplicate`). A retry (`itemId` + `vin`, pair already wears that
  sticker and has left `box_swap`) answers 200 with `repeat: true` and changes nothing.
- **Save a UPC** (`/api/items/set-upc`): a UPC on file for another SKU or size answers
  `code: 'upc_other_shoe'` with `other: { sku, size, name }`; `force: true` saves it.
  Recount and Rescale write UPCs by their own paths and are not asked.
- **Status change** (`/api/items/event`): optional `ifStatus`; if the pair has moved on,
  `code: 'status_changed'` and nothing is written (`needs_shelf` and `in_stock` count as one).

### Screens (same QA, 2026-12-25)
- **Box swap:** the scan field stays open while a swap is saved (scans queue, `chain`); a swap
  with no answer re-reads the list and says how to tell whether it was saved; "No sticker?
  Print its VIN" asks to confirm; a list that cannot be read has "Try again"; "No box coming"
  sends `ifStatus: 'box_swap'`.
- **Print box labels:** "Received" is the EST day (`estDate`), no longer a UTC slice; `?all=1`
  shows every date, and a yellow line says how many pairs of the queue are on other dates
  (Home's `no_box` count); a failed "Use one" is said inside the dialog; a UPC that is on file
  for another shoe asks to be confirmed (`force`); "Other status…" sends `ifStatus: 'no_box'`.
- Box Labels (`/box-labels`) asks the same UPC confirmation.
- NOT changed, the owner's call: which statuses "Other status…" should offer.

### Box Labels — page-guide QA (2026-12-25)
- **A failed look-up of OUR stock stops the scan.** `api.itemsFind` used to be swallowed
  (`.catch(() => null)`), so an outage fell through to the catalogue and showed the shoe as
  "not in inventory" with "Give it a VIN" enabled. Now nothing is shown and the red line says
  not to give the pair a new number until the check works.
- **A 1ID no pair wears** says what the sticker is (`stickerScanMessage` for roll stock) and
  leaves a `scan_failures` row (screen `box-labels`).
- The scan field stays open while a look-up runs (scans queue, `chain`).
- **Sold / Shipped pair:** printing a label asks to confirm first; nothing is changed.
- The just-created note no longer points at the retired Shelve / Put-away page: the pair is
  In Stock with no location, and Move Shoe gives it one.
- The UPC dialog has its own error (`upcError`); it no longer leaves a red line on the page.
