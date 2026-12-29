# Purchase Orders — supplier scan-out → reconciled receiving

Full product plan: `docs/po-scanout-plan.md`. This file tracks what's **built**.

## What it is
Inbound receiving that starts **before the box arrives**. The **PH team** opens an order
(the "Form / Batch"), an external **supplier** signs in and scans what they're shipping,
the courier carries it, and the **warehouse** receives it back **against the same order** —
reconciling what was promised vs. what actually arrived. A batch spans **multiple shipping
labels** (one tracking number each); it closes only when every label is shipped.

## Store orders — one supplier, many stores (2026-10-23)
Plan + full reasoning: `docs/store-orders-plan.md` (built in PRs A–E; this section tracks
what's live). Joey buys from ~15 stores of one retailer and **each store ships its own
boxes**; there is no invoice, so the order's list — store by store, with the price each — IS
the invoice, and Kevin audits it against what arrived and the card statement.

- **Schema:** `po_stores` (per order, unique `(po_id, lower(name))`), `po_lines.po_store_id`
  (order-level lines), `po_boxes.po_store_id` (+ `tracking_source`), `batch_boxes.po_box_id`,
  `po_store_charges`, `po_store_receipts`, and on the order `by_store`, `list_confirmed_*`,
  `invoice_checked_*`, `landed_override_*`, `audited_*`, `audit_snapshot`.
- **Index:** `po_lines_po_sku_size_idx` now covers only lines with NO store
  (`… AND po_store_id IS NULL`); store lines use `po_lines_po_store_sku_size_idx`
  `(po_store_id, sku, size)`. **Every writer of store-less whole-order lines must name the full
  predicate** in its ON CONFLICT — the shorter one can't infer the narrowed index.
- **Create:** `po/create {byStore:true}` → `by_store`, `manifest_scope='po'`, **no boxes**.
- **List:** `po/store-list {poId, stores:[{name, shoes}]}` (supplier on their own order / staff).
  One transaction. Every shoe needs a price; the same store+SKU+size at a different price is
  refused (never re-priced); re-paste adds qty. Paste format = `src/lib/storePaste.js`
  (`Store:` lines; each block parsed on its own — the plain PO paste would merge a SKU across
  stores at the last price).
- **Stores:** `po/store {action}` — rename / remove (no boxes, no charges/receipts, not
  confirmed) / confirm (supplier, or staff for them; needs every line priced) / unlock (staff,
  with a reason; clears invoice checked) / invoice_checked (staff, informational) /
  assign_lines (staff: put a store-less list under a store → becomes a store order).
- **Who edits the list:** `orderListEditBlock` (`api/_lib/po-manifest.js`) — supplier until
  they confirm (draft/shipped/receiving); staff until the audit; every staff edit after
  confirm is a system comment (before → after). `scan-order` / `scan-bulk` order mode refuse a
  store order. `poHasBoxLines` ignores replacement labels now.
- **Boxes:** `label-add {poStoreId}` (required on a store order); `request-labels` needs every
  box to have a store; a store order may go down to 0 boxes. No charge gate on labels —
  stores often charge the card at the till (plan §2).
- **Money evidence:** an order/store with a card charge or receipt can't be deleted/removed.
- **What a supplier sees:** ONE strip-list, `api/_lib/po-supplier-view.js`
  (`supplierPoView` / `supplierPoRow`), used by po/get, po/list, track-refresh, close-box, ship,
  reopen-box, request-labels, create and the store endpoints. Hides the audit/invoice/landed
  fields, `reconciliation`, charges and credits. `listPos` never returns `audit_snapshot`.
- **UI:** `src/components/StoreOrderPanel.jsx` (supplier portal + PoDetail): stores with lines,
  pairs/$ per store and total, boxes per store, paste modal, confirm / reopen / invoice checked.
  "Invoice (by store)" PDF/CSV = `manifestPdf`/`manifestCsv` mode `invoice`. PoDetail's
  whole-order block has **Split by store…** (assign_lines). Supplier article
  `supplier-store-order`.
- **Receiving (PR C):** every received box is tied to the label it IS —
  `batch_boxes.po_box_id` — so to that label's store. **One shared matcher** everywhere a
  received box meets a label (`getPoFull.received_units`, `getPoReceivedBoxes`,
  `poBoxReceived` → label remove/move, the cost backfill): `po_box_id = label.id`, else (no
  tie) the **alphanumeric** tracking number (`trackKey`; every tracking compare in db.js uses
  `regexp_replace(upper(x), '[^A-Z0-9]', '', 'g')`). A tied box never also counts against a
  label that shares its number. Set by `add-box` (`poBoxId`, both the new-row and
  existing-slot branches), `sync-boxes` (per slot, only when it agrees), `renumberBatchBox`
  (inherited like the tracking), `linkBatchToPo`'s box map; `unlinkBatchFromPo` clears it.
  `resolveBoxLabel(poId, {poBoxId, trackingNumber})` decides; on an ordinary order a
  disagreement is left to the number (as before), on a **store order it is a 409 with a
  `code`** (`label_mismatch` / `not_a_label` / `needs_label`) unless `untied:true` ("Receive it
  not tied to a store" in the submit dialog). A store box whose label had no number yet takes
  the carton's (`tracking_source='store'`, registered, system comment). Store orders refuse
  the one-shot `batches/commit` and `create-open {noTracking}`.
- **Store chip** on each box slot, the scanning box line and the submit dialog
  (`.rcv-store-chip`); a box slot given another label's number warns with that box + store.
- **Tie later:** `getPoFull.untied_boxes` (store orders, staff only — stripped for suppliers)
  = received boxes matching no label; StoreOrderPanel shows "Not tied to a store: N pairs"
  with a **Tie to…** picker → `po/tie-box {poId, batchBoxId, poBoxId|null}` (warehouse/PH;
  refused on settled or audited orders; system comment).
- **Store's own label:** `po/store-tracking {boxId, trackingNumber}` — supplier on their own
  store box with no number (or one they set), or staff; global one-parcel-one-label check,
  17TRACK registration. "Store's own tracking #" on each box in StoreOrderPanel.
- **Cost by store:** `poLineMoney(lines, sku, size, poBoxId, storeId)` — pass `storeId` on a
  store order: only that store's lines price the pair, and `null` (box tied to no store) →
  no price, never another store's. Receiving and the cost backfill both pass it.
  **Fill costs from this order's list** (StoreOrderPanel, staff) → `po/fill-costs` (GET
  preview / POST apply, ph_team) = the admin cost backfill scoped to one order's linked
  batches (`api/_lib/cost-backfill.js`, shared with `items/cost-backfill`).
- **The audit (PR D):** `getPoStoreVariance(poId)` — per store: declared pairs/$ (the list),
  receipt $ (sum of `po_store_receipts.amount`), charged $ (sum of `po_store_charges`, negative =
  a credit), received (pairs out of the store's boxes, via the shared matcher), **short / over per
  SKU + size, never netted**, `owed` = Σ short × the line's price, charged − declared, credits;
  SKU → size drill-down; totals. **Sales tax (review 2026-10-25):** the card is compared with
  `expected_charge` = list × (1 + the supplier cost preset's `tax_pct`) → `charged_minus_expected`
  + `charge_flag` ok/over/under (tolerance max($1, 0.5%)); `overcharge` = stores over, and
  `undercharge` = stores whose card came in BELOW list + tax (a discount, or the list — what
  the supplier is paid on — priced above what was paid). One rate per order (known limit:
  stores in different states). `charged_minus_declared` is kept for old snapshots;
  `untied_units`; `list_after_receiving`. **Landed** (`getPoLanded`): every non-replacement label
  has a received box and no batch is open — or "Call it landed" (`landed_override_*`, with a
  reason). Before landed the screen shows no short/owed. Overdue = a label Delivered 2+ days ago
  (newest tracking event) with nothing received.
- **`po/audit`** (GET view / POST actions): `charge_add|charge_remove|credit|receipt_amount|
  receipt_remove|receipt_email|landed|mark_audited|unaudit`. Staff (ph_team/admin); the supplier
  only reads/edits receipts THEY uploaded (GET returns just those, no email fields). Mark audited =
  the **`audit_po` privilege** (Kevin; admin implicit), status `receiving`, landed, nothing untied →
  `audited_*`, `audit_note`, the variance frozen into `audit_snapshot`, then
  `snapshotReconciliation` (→ `reconciled`). Everything money-related 409s once audited; **Unaudit
  = admin** (back to receiving, snapshot + reconciliation cleared). `reopenPoForReceiving` on an
  audited order supersedes the audit (cleared + a system comment quoting what it read).
- **Never closed by the count:** `autoReconcileIfClean` skips every `by_store` order (also covers
  reconcile-list); `po/reconcile` 409s on one.
- **Receipts:** `po/receipt-sign` → PUT to R2 → `po/receipt-attach` (key must be
  `po-receipts/<PO>/<storeId>-<ts>.<ext>`), `po/receipt-file` (proxy, no public URL),
  `po/receipt-read` = the vision model **twice** (`api/_lib/receipt-ai.js`, shared with
  `cart/receipt-read`; `agreed` = both printed totals equal → prefilled, else typed),
  `po/receipt-emails` = staff picker of `email_receipts` around the order's dates, closest total
  first. Client refuses files > 15 MB. `RECEIPT_AI_URL` overrides the model URL (e2e fake on :5195).
  PDF receipts are read in the BROWSER from their own text (`src/lib/pdfText.js` →
  `parseReceipt`, no AI): on upload (staff: the total comes up to confirm; supplier: sent as the
  attach `amount`) and with "Read it". The read lines are stored on the receipt and shown per
  store as **Receipt vs list** (`compareReceiptToList` in `src/lib/storeAudit.js`: by size, or
  shoe by shoe when the receipt prints no sizes; sizes on their number like the audit).
  It checks PRICES too: a receipt price each more than $1 off the list's is a `kind:'price'`
  diff. One email receipt can only be attached once (any store, any order). A photo receipt
  uploaded by staff is read by the AI at once (no separate "Read it").
- **Alert:** `reconcileOutcomeForIntake` → `storeOutcomeForIntake` for a store order — only once
  landed, not when audited; `alertPoDiscrepancy` says "N of M stores short · pairs · $ owed" + the
  top 3, `once` per `po:<id>:store:<short>/<owed>/<over>/<overcharge>/<untied>`. Also fired from
  link-batch, unlink-batch, tie-box and "Call it landed".
- **UI:** `src/components/StoreAuditPanel.jsx` under the store list on PoDetail (staff): the table,
  charges / receipts (upload, Read it, Total…, from email) / credit per store, Call it landed,
  Mark audited (only drawn with `audit_po`), Undo (admin), CSV (`src/lib/storeAudit.js`) and PDF
  (`src/lib/storeAuditPdf.js`, landscape) — both from the same object as the screen. The
  supplier adds receipts per store in StoreOrderPanel.
- **Pre-sell guard (PR E):** pairs pre-listed against an order are capped by what it lists, and
  sold pairs that never arrived on it are flagged at risk once it lands — every PO, not only
  store orders. `docs/context/presell-listings.md` → "The PO guard".
- Tests: `e2e/po-store-order.spec.js`, `e2e/po-store-receiving.spec.js`, `e2e/po-store-audit.spec.js`, `e2e/po-presell-guard.spec.js`.

## A purchase order can now be raised from a RECEIPT (2026-09-05)
The buying-request process (`docs/context/buy-cart.md`) ends by raising a PO from the
buyer's parsed receipt — `raised_by='supplier'`, **`manifest_scope='order+box'`**, tagged
with the buying request's code. That order is then an ordinary shipment and follows every
rule below; the buying request stays open until it reconciles.

### TWO lists on one order (2026-09-11)
This said `manifest_scope='po'`, then the order was changed to raise **empty** on the
per-box scope, and this line was never updated — so the doc described a version that had
already been replaced. What is true now is neither: the order carries **both** lists,
because they are different documents written by different people.

| | Written by | When | What it is |
|---|---|---|---|
| `po_lines` with `po_box_id IS NULL` | **us**, from the receipt | at `cart/raise-po` | **the order** — what we paid for, and so what we are owed. This is `expected` |
| `po_lines` with a `po_box_id` | **the buyer**, at `cart/pack` | as they fill each carton | **the packing list** — which box a pair is in |

**Why both.** Raising empty meant the order expected NOTHING until the buyer packed, and
a pair they never boxed was therefore not short — it was *invisible*. Reconciliation
counted only lines on labels that shipped, so the order came out clean while the shoe was
nowhere, and only the request's own checklist ever noticed. The old comment argued that a
receipt cannot produce a per-box manifest, which is true and beside the point: the fix is
the order level *above* the boxes, not instead of them. The warehouse still checks a
carton against its own printed sheet and a shortage is still located to a box.

**`manifest_scope` now has three values, and reading it as a yes/no is the trap.** Two
different questions hang off it, and `src/lib/postatus.js` exports one predicate each —
use them rather than comparing the string:

- `expectsAtOrderLevel(po)` — *where does `expected` come from?* True for `po` and
  `order+box`.
- `declaresPerBox(po)` — *does a box carry its own lines?* True for `box` and `order+box`.
- `hasOrderedList(po)` — the `order+box` case specifically.

`po/ship` and `po/close-box` ask the SECOND question (the sheet going inside the carton is
the box's own list); reconciliation and `PoLinkBatch`'s preview ask the first.

**`po/ship` refuses a box with no tracking number** (409 "no shipping label yet", 2026-10-19).
A supplier-opened order packs first and asks for labels; marking a box shipped before we add
its number told the warehouse a parcel was coming that no courier had. The supplier portal
hides **Ship label** on such a box and says it is waiting for its label. The box-closed popup
says to put the manifest **inside** the box (owner's rule; it used to say "attach"). E2E:
`po-manifest-window.spec.js`.

**The gap is split three ways**, because `expected` now legitimately exceeds `received`
for most of a shipment's life and printing that as a shortage would cry wolf on every
order in transit:

| On a row | Means | Who to talk to |
|---|---|---|
| `awaiting` | in a box that has not shipped, or not packed while boxes are still open | nobody — it isn't here yet |
| `unpacked` | bought, never put in a box, **and every label has gone** | the **buyer**: it never left |
| `short` | it shipped and did not arrive | the carrier, or the count |

`awaiting` is **not** a discrepancy and keeps `summary.clean` true — `autoReconcileIfClean`
separately requires `received === expected`, so an incomplete order still waits for its
last box rather than closing on the strength of the first. `unpacked` **is** one, and
holds the order open; that is the whole point. `still_filling` (any non-replacement box
still `pending`/`packed`) is what decides which of the two an unpacked pair is.

Guarded by `e2e/po-order-manifest.spec.js` — six cases, including that an overage eats
neither of the other two.

**Two bugs that surfaced the first time one ran.** `po/ship` and `po/close-box` both
required per-box lines before a box could move — but `po/scan` refuses per-box lines on
a whole-order-manifest order, so a Path-C order **could never be closed or shipped, by
anybody**. Both now count the order-level list when `manifest_scope='po'`
(`countPoOrderLines`).

## Manifest first: the supplier can raise the order (2026-09-03)

The workflow inverted. It **was** labels-first: PH buys courier labels, raises the order
around their tracking numbers, and the supplier fills each one. We now want the
supplier's manifest **before** we pay for labels — so the supplier raises the order,
declares the boxes they packed and what is in them, asks for labels, and PH assigns the
tracking numbers onto boxes that already exist.

**Both directions stay supported.** `purchase_orders.raised_by` is `'ph'` (the default,
so every order raised before this stays what it was) or `'supplier'`.

### What the supplier can do

| | |
|---|---|
| Raise an order | `po/create` now accepts the `supplier` role. **The account comes off the token, never the body** — a posted `supplierUserId` would let one supplier open orders against another. `boxes: N` opens N *numberless* boxes; the old `labels: [...]` form is unchanged. |
| Add a box | `po/label-add` with `boxes: N`. A supplier sending `labels` is refused — courier numbers are ours to buy. |
| Remove a box | `po/label-remove`, on their own order, while the box is `pending`/`packed`/`pre_transit`. Once it has actually gone it is a record of something physical, and the existing "stock counted into it can only be moved" rule still applies on top. |
| Ask for labels | `po/request-labels` sets `labels_requested_at`. **Refused with nothing declared** — that is the entire point of the change. |

### What PH does

`po/assign-labels` puts the courier's numbers onto the declared boxes. **The mapping is a
decision, not a derivation:** a numberless box has nothing to match a page against, so the
client reads the sheet, lays the labels on **in page order** (page 1 → box 1) and shows
the whole mapping for a person to confirm, every row changeable. That is the *opposite* of
`attachPoLabels`, which maps a stored PDF's pages onto labels that already carry numbers
and must never use page order.

Every number is checked for a global clash **before any of them is written** — a
half-assigned sheet is worse than a refused one. Assigning registers each number with
17TRACK exactly as creating a label does, and clears the request **only once every box has
one**: clearing on the first would drop the order out of the queue with boxes still
waiting.

PH's "override how many boxes the supplier declared" is the same `po/label-add` /
`po/label-remove` they already had, and `expected_boxes` on "Edit details".

### The manifest, printed before the label exists

The sheet is taped inside the carton while the supplier waits, so **the box number is the
only thing identifying the parcel** for a while. The per-box manifest now leads with a
large `BOX 3 OF 6` panel — amber and reading **"NO SHIPPING LABEL YET · Identify this box
by its NUMBER until the label arrives"** when there is no tracking number, and carrying
the number itself once there is.

**Nothing regenerates**: the manifest has always been built live from `po/get` on each
click, so the same download link produces the tracking-number version the moment labels
are assigned.

### Where the log is

`po_comments` with `kind='system'` — the order's existing audit trail, no new table.
It now records box added / box removed / labels requested / labels withdrawn / tracking
assigned (naming each box → number) / "every box now has a label".

Chips: `Labels requested` (amber, outranks "Filling" — the ball is ours) and `From
supplier`. Home badge: `po_labels_requested` on the Purchase Orders card.

Tests: `e2e/po-supplier-raised.spec.js`.

## Two kinds of order: shoes, and EMPTY SHOE BOXES (2026-09-02)

We don't only buy shoes. A pair turns up with a crushed box, or with no box at all, so
the same suppliers ship us **empty shoe boxes** to swap in. It's the same paperwork —
the same PO, the same labels, the same tracking, the same reconciliation — with a
different **manifest**.

`purchase_orders.order_kind` is `'shoes'` (the default; every order raised before this
stays what it was) or `'boxes'`. Nothing else about the order changes.

**A box line carries a size AND a carton; a shoe line carries only a size.** A real
empty shoe box is size-specific — the label on it prints the SKU, the size and the UPC —
so a size 9 Panda box and a size 10 Panda box are two different things to order even
where the carton measures the same. The dimensions are the extra fact a box has, not a
replacement for its size. Both are **required** on a boxes order.

| | Shoes order | Boxes order |
|---|---|---|
| Line identified by | `po_lines.size` | `size` **and** `dimensions` together |
| Extra column | — | `dimensions` (required) |
| Dedupe index | `po_lines_box_sku_size_idx` / `po_lines_po_sku_size_idx`, now partial `WHERE dimensions IS NULL` | `po_lines_box_sku_dim_idx` / `po_lines_po_sku_dim_idx` on `(…, sku, size, dimensions) WHERE dimensions IS NOT NULL` |
| One unit is called | a pair | a box |
| Manifest fields | SKU, shoe name, size, qty, cost, tip | SKU, shoe name, size, **dimensions**, qty, cost, tip |

The two kinds get **a partial index each so they stop overlapping**. `dimensions IS NULL`
is the shoe half, and every row that existed before empty-box orders is in it — so adding
that predicate changed nothing about what was already enforced on live data.

**Where the size comes from.** A scanned UPC resolves to one specific size and fills it in,
exactly as it does for shoes. A typed SKU comes back with the shoe's whole size list, which
renders as the same tap-to-add size chips the shoes flow uses (plus "+ Custom"), so the
typed path captures the size in one tap rather than automatically. Each size row carries
its own carton, pre-filled from the last one typed — a run of sizes in one size of box is
measured once.

**Dimensions are normalised server-side, once** (`normalizeDimensions` in
`api/_lib/po-manifest.js`) into `L x W x H unit` — e.g. `13 x 9 x 5 in`. Two people typing
`13x9x5` and `13 X 9 X 5 in` must not declare the same carton twice, which is exactly what
would happen if the string were stored as typed. Unit is `in` or `cm`, defaulting to `in`.
The portal posts the structured `{ l, w, h, unit }`; a per-line correction posts loose
text; both land on the same canonical string.

**What is required is checked against the ORDER, not against what the client sent**
(`po/scan`, `po/scan-order`, `po/line`). A boxes order demands both size and dimensions; a
shoes order refuses dimensions outright — otherwise one order quietly collects both shapes
and no manifest can be read back. The client mirrors it: the Add button stays disabled,
with a line saying which half is missing, until **every** row is complete (a half-filled
row would otherwise be silently dropped on submit).

**Choosing and changing the kind.** PH picks it on the New Batch form (`CreatePO`), and it
is **editable afterwards** from the order's "Edit details" (`po/update`, `orderKind`) —
which is the case it shipped for: an order for boxes gets raised on the shoes form before
anyone says which it is, and the supplier can't declare a thing until the order says what
it's for. Declared lines are **kept, not rewritten** — a shoe line's size and a box line's
dimensions are different facts — so anything already on the order shows blank in the new
kind and has to be re-stated. The change posts a `system` comment; a **reconciled/closed
order refuses it** like every other detail.

**Bulk declaring the dimensions** (`POST /api/po/lines-dimensions`, `PoBulkDimensions`).
A boxes order is normally thirty SKUs in one size of carton; typing that thirty times on a
phone is how a wrong number gets in. One carton size goes across a selection in a single
call, offered as **"Apply to all N"** or **"only the N still blank"** (that second scope is
the whole point — a bulk apply must not silently overwrite a value somebody considered).
It runs every line through the *same* `updatePoLine` a single edit does, so the merge rule
is identical: two lines landing on the same SKU **+ size +** dimensions become one line
with their quantities summed. **Sizes are untouched**, so applying one carton across sizes
8, 9 and 10 leaves three lines — which is the point. Nothing is written until every line has passed its own
`manifestEditBlock` — a partial apply across a manifest is worse than a refusal, because
nobody can tell which half landed. Per-line editing stays on each row.

**Everything else that reads a manifest** follows `order_kind`: the `PoKindChip`
(`Shoes` / `Empty boxes`) on **every** role's screens — PH list + order, supplier list +
order, Receiving's PO picker and banner, Reconciliation's list + order; the manifest PDF
and CSV swap the SIZE column for DIMENSIONS and PAIRS for BOXES; and a **supplier SKU the
catalogue can't resolve still opens the draft** on a boxes order (the catalogue only fills
in the shoe's name there — the SKU and the carton size are both in the person's hand).

One deliberate refusal:
- **`po/manifest-import` is closed on a boxes order.** It parses a supplier sheet of
  SKU + shoe SIZE, which no box sheet carries; importing one would fill the order with
  sizeless lines nobody can count against.
The **warehouse half shipped 2026-09-03** — receiving a boxes PO, reconciling it,
finding a box and putting one on a pair. It needed no change to `getPoReconciliation` at
all, because a box line carries a real size and both sides already group on
`(sku, numeric size)`. Full write-up: `docs/context/empty-boxes.md`.

Tests: `e2e/po-empty-boxes.spec.js`.

## The status chip, and what "shipped" means (2026-09-03)

The chip on the PO lists said **Shipped** on orders where not one label had left the
supplier. `shipped_count` was `status <> 'pending'`, which swept in:

- **`packed`** — the supplier closed the box; it is still on their floor.
- **`pre_transit`** — and this is the one that made it near-universal. Tracking is
  registered when the PO is **created**, so the carrier acknowledges the label within
  minutes and 17TRACK reports `InfoReceived`. Every order flipped out of `pending`
  before anything was packed, and so read "Shipped" from the moment it was raised.

**One definition now, in two twinned constants:** `LEFT_SUPPLIER_STATUSES` in
`api/_lib/db.js` and `LEFT_SUPPLIER` / `hasLeftSupplier` in `src/lib/postatus.js` —
`['shipped', 'in_transit', 'delivered']`. That is exactly what `getPoReconciliation`
already counted as `expected`, and the exact complement of `STILL_WITH_SUPPLIER` in
`po-manifest.js`. There were **three** hand-written copies of this test before
(`listPos` ×2, `PoDetail`'s `chipPo`, `SupplierApp`'s `poChipOf`) and the supplier's was
the only correct one — so the supplier and the team were reading different answers off
the same order.

**The chip now carries the fraction**, because "how many of the 22 are actually moving"
was only answerable by opening the order and counting labels by eye:

| State | Chip |
|---|---|
| No label has left | `Filling` (or the raw status) |
| Some have | `5/22 shipped` |
| All have | `22/22 shipped` |
| All gone, some landed | `9/22 delivered` |
| All landed | `All delivered` / `Delivered · to reconcile` |
| Being scanned in | `Receiving` |
| Settled | `Reconciled` / `Closed` |

A single-label order says `Shipped`/`Delivered` rather than `1/1`. `delivered_count` also
gained the `kind <> 'replacement'` filter its denominator always had — without it a
delivered reship could push `delivered` past `box_count` and fire "all delivered" early.

Tests: `e2e/po-received-box-identity.spec.js`.

## Editing an order after it exists (2026-08-21)

An order isn't settled the moment it's raised: the supplier buys more and gets another
label, a tracking number goes in with a typo, and a label sometimes belongs to a
different order entirely. All of it is staff-side (`ph_team`/admin) on
`/ph/po-status` → open the order. UI: `src/components/PoEdit.jsx`.

| What | Where | Endpoint |
|---|---|---|
| Supplier account, tag/code, purchase date, notes, **boxes expected**, **shoes vs empty boxes** | "Edit details" | `po/update` |
| Add labels (tracking # + courier, typed **or read off the courier's PDF**) | "+ Add label" above the label list | `po/label-add` |
| Fix a label's tracking # / courier | per label: "Tracking #" | `po/label-update` |
| Delete a label | per label: "Remove" | `po/label-remove` |
| Move a label to another order (existing or new) | per label: "Move…" | `po/label-move` |

The order's **note** (`purchase_orders.notes`, typed on the create form beside the labels upload or in "Edit details") is **shown under the order header on the staff PO page** (`.po-order-note` in `PoDetail.jsx`) — it used to be readable only by opening the edit form. Nothing renders when it is blank. Not shown on the supplier's page (unchanged).

Three rules hold across all of it (`PO_FROZEN`, `movePoBox` in `api/_lib/db.js`):

1. **A reconciled or closed order is frozen.** Its count has been settled with the
   supplier, and the record has to keep saying what was settled.
2. **A label with stock counted into it is never deleted — only moved.** `po/label-remove`
   answers **409 with `mustMove: true`** and the dialog turns into "Move it instead".
   The record of what physically arrived outlives any tidying up of the paperwork.
3. **Received stock follows its label.** A label is tied to what arrived only by its
   tracking number, and only within batches linked to the *same* order (see the
   `received_units` sub-select in `getPoFull`) — so moving the label alone would leave
   the old order carrying units nothing claims and the new one reading fully short. The
   move therefore takes the `batch_boxes` row and its `items` into a batch on the target
   order, **creating one** (copying the source batch's header) when the target has none.
   The single-box shape — tracking on the batch itself, `items.box_id` NULL — moves the
   whole batch instead, and is **refused** when that batch also holds box rows, because
   then the count would be ambiguous.

**Adding labels from the courier's PDF** (2026-08-21) — the same dropzone the create-order
form uses: one label per page, tracking number decoded from the barcode (packing slips
carry none, which is how the two are told apart), rows land fully editable. Two things are
particular to adding rather than creating:
- **A page whose tracking number is already on the order is dropped**, not offered for the
  server to refuse. Re-importing the whole sheet to pick up two new labels is the normal
  way this gets used.
- **Several PDFs at once** (2026-11-12): the dropzone takes a multi-select or several files
  dropped together (labels are bought in parts — 7 of 30 now, 23 next week). Every page of
  every file goes through the same skip rule, and a number in two of the files is listed once.
- **Saving the PDFs ADDS files; it never replaces one.** An order holds many labels PDFs
  (see "The courier's labels PDFs" below), so the "Save … with the order" checkbox defaults
  ON every time — unticking it only skips storing them. Each file is attached only after the
  labels exist, because `attachPoLabels` maps pages by tracking number.
- History: with ONE file per order, a second sheet replaced the first, and `attachPoLabels`
  had to clear every page pointer first — otherwise Label 1 downloaded page 1 of the NEW
  sheet, somebody else's label. Pointers now carry their file (`po_boxes.label_file_id`),
  so that can't happen and nothing is cleared.

Smaller things that matter:
- **A tracking number can only ever be on one label**, checked across every order:
  two labels carrying it would both claim the same received box and the labels PDF
  couldn't tell their pages apart. 409 naming the order it's already on.
- **Labels are numbered on from the highest already there** and keep that number for
  life — it's what the warehouse writes on the carton (see [[batch-box-renumbering]]).
  A move renumbers onto the end of the target order.
- **`expected_boxes` can be set higher than the labels entered** (an order often knows
  six boxes are coming before the last tracking numbers exist) but never lower than the
  labels it holds; adding labels raises it automatically (`syncExpectedBoxes`).
- **Every edit posts a `kind='system'` comment** to the order's thread — both threads for
  a move. That thread is the order's audit trail; there's no separate history table.
- Removing a label takes its declared lines (`po_lines.po_box_id` is ON DELETE CASCADE)
  and needs the **label number typed back**; an order must keep at least one label.
- Tests: `e2e/po-edit.spec.js`.

### Restoring a removed label (2026-12-02)
PH removed a full box (label + contents) from PO-100142 by mistake. Removal was a bare
`DELETE`, the lines cascaded, and nothing could be put back. Now:
- **`removePoBox` archives first** — `deleted_po_boxes` (`box_json` = the `po_boxes` row,
  `children` = `{ po_lines, presell_box_lines }`, who / role / when), same transaction as
  the delete. Same idea as `deleted_pos`, one level down.
- **`po/label-restore`** — `GET ?poId` lists what was removed and is not back on the order
  (warehouse/ph_team read); `POST` restores (ph_team/admin). Two sources:
  - `archive` (`{ poId, archiveId }`) — comes back **whole**: same `po_boxes.id`, same line
    ids, status, labels-PDF page. `restoreDeletedPoBox`.
  - `note` (`{ poId, boxNumber, tracking }`) — a label removed **before** the archive. Only
    the order's note survived, so the **label + tracking # come back, the contents do not**
    (re-enter them: 📋 Paste a list / manifest import). Its PDF page is re-found by tracking
    number in the order's `po_label_files.page_map`. `restorePoBoxFromNote`.
- Rules: the order must not be reconciled/closed; a tracking # that is on another label by
  now → 409 naming it; the label keeps its number if free, else goes on the end (the note
  says so); only something on the order's own removed list can be restored (the list is
  the check). An empty no-tracking box taken off a draft is not listed.
- UI: **Removed labels (n)** under the Labels heading on the order (`PoRemovedLabels` in
  `PoEdit.jsx`) — who removed it, when, Show contents, **Restore**. The remove dialog no
  longer says "There is no undo".
- The restore posts a system note ("Label 3 (…) restored, with the 2 line(s) / 5 pair(s)…"),
  worded so `getPoLabelChangeNotes` never reads it as a removal.
- `deleted_po_boxes` is in `LIVE_TABLES`. Needs `db:setup`. Tests: `e2e/po-label-restore.spec.js`.
- **Hardening after Codex QA round 1 (same day):**
  - *Remove* locks the box, its lines and its box-contents rows before the snapshot, so an
    edit landing mid-removal is in the archive, and a double removal archives once.
  - *Restore* is ONE statement behind a `FOR UPDATE` on the order row: it re-checks
    unrestored / order open / tracking free, picks the number and inserts everything. Two
    people pressing Restore → one 200, one 409.
  - A **note** restore writes a *claim* (`deleted_po_boxes` row with `box_json.legacy_note`,
    the note's number + tracking + time) in that statement — one removal note, one restore,
    even after the label is re-tracked, moved or removed again. Only the NEWEST removal
    note per (number, tracking) is ever offered; a note within 2 min of an archive row is
    that archive row.
  - Eligibility no longer drops a note because its **number** is in use (that filter is
    Reconciliation's display rule) — it restores onto the end. A note whose **tracking #**
    is live on the order is hidden, and POST answers 409 naming the live label.
  - 📦 box-contents entries (`presell_box_lines`) count as contents: listed, previewed,
    restored with their ids, and refused (409, archive kept) when they would exceed the
    order's own count for a size.
  - Refused (409, archive kept): a box's own list onto an order that is now whole-order
    scope only. **Store order**: the label keeps its store; if that is gone, or the label
    comes from a note, the caller must pick one (`400 needStore` → a store select in the row).
  - A labels file deleted since → the page is re-found in the order's other files.
  - The panel shows "Could not check for removed labels · Try again" instead of nothing.
  - Tests: `e2e/po-label-restore-qa.spec.js` (10).

## Link an already-received batch to its PO (+ delete a PO)
"Receive against a purchase order" is a **step-1 choice**, so when PH opens the order
*while the warehouse is already scanning the box* — it arrived before the paperwork —
the two could not be joined afterwards. The order read as still-outstanding forever and
its reconciliation showed nothing arriving, while the stock was on the shelf.

**In the app (the normal way):** PH Purchase Orders (`/ph/po-status`) → open the order →
**"Link a received shipment"** (`PoLinkBatchModal`, `src/components/PoLinkBatch.jsx`).
Pick the batch from the candidates, confirm which received box is which label
(pre-matched by tracking #), and link. The open order then shows a **"Received into"**
panel with an **Unlink** per batch, and — while nothing is linked — **"Delete this
purchase order"**.
**From the batch (warehouse + PH, `/batches?b=` and `/ph/batches?b=`):** an unlinked batch
shows **"Link to a purchase order"** under "Not received against a purchase order or an online
order" (beside it: **Link to an online order**, for a parcel bought online — `online-orders.md`). When
one of its tracking numbers sits on an open order's label it says so outright ("Tracking
matches label #6 on PO-100107 — this shipment was probably received without picking the
order") with a one-tap **Link to PO-…** (`BatchLinkPoModal`, same file: pick the order —
a single tracking match is pre-picked — then the SAME box↔label step `LinkBoxesSteps` and
the same `po/link-batch`). Built after PO-100107: 28 boxes scanned in one by one with no
order picked, so the order sat at `shipped` and never reached Reconciliation.
`GET /api/batches/po-candidates?batchId=` (warehouse/ph_team, `listBatchPoCandidates`):
open orders (not reconciled/closed) carrying one of the batch's tracking numbers first,
with `matched_labels`, then same-supplier orders from the last 120 days. `canLinkPo` on
`BatchPage` is independent of `readOnly` (PH's view). e2e: `po-link-batch.spec.js`
"Batch page → link to its purchase order".
- Endpoints: `po/link-candidates` (GET, list + per-batch preview), `po/link-batch`,
  `po/unlink-batch` (all warehouse/ph_team) and `po/delete` (ph_team/admin; **supplier** on
  their portal — **Delete order** — only for an order THEY raised, still `draft`, no label
  requested and no box with a tracking number or gone; otherwise "message us"). The portal
  hides **Remove** on an order's only box, since an order must keep one.
  db: `listPoLinkCandidates`, `getPoLinkPreview`, `linkBatchToPo`, `unlinkBatchFromPo`,
  `deletePo`. `getPoFull` now also returns `batches` (stripped for suppliers).
- **Linking is per BATCH, not per box** — `batches.po_id` is the join and reconciliation
  counts every unit under it. The box→label matching only fills in tracking numbers and
  picks which labels `shipLabels` may touch. Unmatched boxes still count, and the modal
  says so.
- **Delete is refused while a batch is linked** (server 409; `batches.po_id` has no
  ON DELETE rule, so the DB would refuse too). The PO code must be typed back, checked
  **server-side**. Labels/lines/resolution/comments cascade away from the live tables, but
  the whole order is archived first — see **Deleted POs** below.
- Unlink rolls `received_batch_id` to whatever batch is still linked, and an order left
  with none drops back to `shipped` (if any label has left the supplier) or `draft`.
- Both actions leave a **`system` comment** on the order — otherwise a late order with a
  fully-received batch against it is unexplainable later. Build the author as
  `Number(user.uid) || null`: the env admin/superadmin uid is **not numeric** and
  `po_comments.author_id` is a BIGINT, so passing it through kills the note silently.

**From the terminal (bulk / no UI):** `node scripts/link-batch-to-po.mjs --po <PO code>
--batch <batch code>` (dry run; add `--apply`). Same three writes, reusing the same
`markPoReceiving` / `getPoReconcileState` / `autoReconcileIfClean`. Run with `--po` alone
to list candidate batches. Two traps both paths handle explicitly:
- **Labels the supplier never marked shipped** (`shipLabels` / `--ship-labels`): a
  per-label manifest counts only lines on labels whose status is `shipped`/`in_transit`/
  `delivered`. A supplier who never scanned out (the box beat the paperwork) leaves them
  `pending`, so `expected` is 0 and a fully-delivered order reads **"received blind"**
  with every pair an overage. Both paths offer to record the **matched** labels as
  shipped — they physically did — and only those.
- **Boxes with no tracking # entered** (`boxMap` / `--map <boxNumber>=<tracking>`): with
  nothing to match on, no box lines up with a label and the per-box evidence trail
  (`getPoReceivedBoxes`) stays empty. Only tracking numbers already on that PO are
  accepted, and an already-scanned one is never overwritten — a wrong value invents a
  shipment.
A supplier-name mismatch **stops the script** (`--force` to override) — a wrong link
writes a false receipt against a real order. The in-app path scopes its candidate list to
the order's own supplier instead, so the mismatch can't arise.

## The courier's labels PDFs (R2)
The sheet PH buys from the courier used to be read for its tracking numbers and thrown
away — the upload box said so — which left the supplier hunting through email for the
label belonging to the box in front of them. It's now stored and downloadable.

- **MANY files per order** (2026-11-12, `po_label_files`: `key`, `name`, `pages`, `page_map`,
  `uploaded_by/_at`). Labels are bought in parts — a supplier asks for 30 and wants 7 first —
  so **each upload ADDS a file**, exactly as uploaded. Before this an order held ONE file and
  the 23 replaced the 7, which then stopped printing.
- **Each label points at the file it lives in** (`po_boxes.label_file_id` + `label_page` /
  `label_page_end`). A per-box download **extracts those pages on demand** from that file
  (`pdf-lib`) rather than storing N split files — the page keeps its vectors, so the barcode
  prints as the courier made it, and a wrong mapping is a data fix rather than a re-upload.
- **The remap rule: the NEWEST file that carries a label wins; a label the new file doesn't
  carry keeps the file it had.** Re-uploading last week's sheet plus three new labels moves
  those labels onto the new file (same pages) and never takes a label away. A file every
  label has moved off stays on the order (its whole sheet still downloads) until deleted.
- **The page↔label map is keyed on the TRACKING NUMBER read off each page**, never page
  order: rows get reordered, edited, or typed by hand before the order is created, and a
  label pointing at someone else's page is worse than none. Pages that matched nothing
  stay in their file only, and the UI says how many matched. Each file's own read is kept
  in `page_map`.
- **Deleting one file** (`POST /api/po/labels-remove {poId, fileId}`, PH/admin, the file's
  Delete button) unmaps only the labels it was serving — and each of those **falls back to
  the newest remaining file whose `page_map` has it**, so deleting a re-upload can't strand
  a label an older sheet still holds. The object is deleted from R2 (best-effort).
- **Sheets interleave a packing slip after every label.** A 9-label request bought from
  UPS CampusShip arrives as **17 pages** — label, slip, label, slip… The slips are
  image-only with no barcode, so they used to import as blank label rows somebody deleted
  by hand every time. `labelPagesOnly` (`src/trackingOcr.js`) drops them: **a page that
  yielded no tracking number is not a label**. The one exception is a sheet where NOTHING
  decoded — then a slip can't be told from a label whose barcode simply failed to read, so
  every page comes back for a human (`undecidable`); losing a label silently is far worse
  than showing a blank row.
- **A label owns the pages up to the NEXT label page in its file** (`labelPageRanges` in
  `db.js`) — "next" counts every page a tracking number was read off, including labels for
  some other order, so a stranger's label never rides along in our box. A per-box download
  is the label *and its packing slip*. The last label runs to the end of the file. The
  download clamps the range to the real page count, so a stale mapping can't 500.
- **Downloads are proxied and authorised** (`api/po/label-download.js`), never a public
  bucket URL like listing photos: a label carries the ship-to address and a live courier
  barcode. `Cache-Control: private, no-store`; a supplier reaches only their own order.
  `?poBoxId=` = one label's pages; `?fileId=` = one file as uploaded; neither = **every label
  on the order**: the file as-is when there's one, all files **merged into one PDF oldest
  first** (pdf-lib) when there are several — every file or a 500, never a sheet silently
  missing a part. `po/get` returns `labelFiles` (id, name, pages, labels served, uploader,
  date) with **no storage key in it**; a supplier sees the uploader as "Our team", and
  `labels_key` is still stripped from their `po`.
- **The upload key is minted server-side** from the PO code (`po-labels/<code>-<ts>.pdf`) and
  validated on attach — the shape (`/^po-labels\/[A-Za-z0-9._-]+\.pdf$/`) AND that it starts
  with this order's code, so a key minted for another order is refused. Re-attaching the same
  key (a retry) updates its row instead of adding a copy.
- **Legacy single-file orders keep working.** The old columns (`purchase_orders.labels_key/
  _name/_pages/_uploaded_at/_uploaded_by`) are copied into `po_label_files` by `db:setup`
  (idempotent, by key), and every label with a page in it gets that `label_file_id`.
  `adoptLegacyPoLabels(poId)` runs the same two statements for one order on every labels
  read/write, so an order db:setup hasn't reached still downloads. The old columns are left
  in place (rollback-safe); deleting the adopted file clears them so it isn't adopted back.
  Nothing new writes them.
- **Archiving the order deletes every file** (`po/close` → `clearPoLabels` returns all keys
  → `deleteObject` each, best-effort): by then every box has landed and the label is spent,
  so old addresses don't accumulate. **Deleting** the order archives its files in
  `deleted_pos.children.po_label_files` (the objects stay in R2); Restore puts them back
  before the labels, and the Deleted POs page's labels download merges them.
- Uploaded at PO creation (`CreatePO`, several PDFs at once), when adding labels
  (`PoAddLabels`), when assigning labels to a supplier-raised order (`PoAssignLabels`), or
  from the order's **Shipping labels** panel (`PoLabelsFile`: multi-select or drop several on
  the panel, "Add more labels PDFs", a per-file list with Download / Delete). All four go
  through `saveLabelsSheet` (`PoLabelsFile.jsx`). The supplier's portal offers Download all
  labels + each file + their own box's label while filling and once packed. Read live
  (`po_label_files` is in `LIVE_TABLES`). ⚠ **needs `db:setup`** (new table + column).
  Covered by `e2e/po-labels-file.spec.js` (7-then-23 sheets, legacy order, multi-select,
  drag-drop, delete one, archive, restore).

## Paste a list (2026-10-20)
Suppliers send orders as a message — a SKU, then `size x qty` (or `size-qty`) lines, many shoes at once:
```
DZ5485-201
8.5 x 2
9 x 3 $110          ← a price on a size line is that size's own
IB4025-100 $120     ← optional shelf price ea for every size under it
10 x 1
```
**📋 Paste a list** in the Add-items window (`PoScanModal`, so: supplier or PH, on a label
or the whole-order list) → live preview per SKU (catalogue name, size chips,
pairs, an editable **Shelf price ea**) → one **Add N pairs** → `POST /api/po/scan-bulk`.
- Parser `src/lib/poPaste.js` = the Pre-sell paste (`parsePresellPaste`, same shape) +
  price on the SKU line, a SKU typed with a space (`DZ5485 201`), and the same SKU in two
  blocks merged. **Strict**: a line it doesn't understand is listed under "Not added", and
  the size lines UNDER it are refused rather than given to the shoe above (that line may
  have been the next shoe's code). Pre-sell keeps its lenient behaviour.
- `scan-bulk` = `po/scan` / `po/scan-order` for a whole list in ONE request (those are
  120/min; a real list is more, and a loop that 429s halfway half-declares a label). Same
  gates (supplier scope, `manifestEditBlock`, per-box vs whole-order scope, a supplier's whole-order
  list through `supplierOrderListBlock`), same attribution, same `addPoScan`/`addPoOrderScan` — an existing SKU+size
  **adds** to its qty, so pasting again tops up (a price in the paste REPLACES the line's —
  unlike a scan, which keeps it; see "…or SCANNED in"). The whole list is validated first.
- Shoes only (a box needs dimensions on every line). **No UPC** is sent — a SKU lookup's
  UPC belongs to one size ([[upc-is-per-size]]).
- **Prices in the message (2026-11-12).** A PO price is the SHELF price ea only. Read at the
  END of a SKU line, a size line, a name line, or on a line of its own under the SKU:
  `$120` · `120$` · `US$`/`USD 120`/`120 USD` · `@120` / `@ $120` · `120 ea` / `each` / `/pr` /
  `/pair` / `per pair` / `a pair` / `pp` · `price 120` / `price ea` / `cost: 120` / `unit price` ·
  `120.00` (exactly two decimals — no size or qty is written that way) · `$1,234.50` · on a
  size line only, `9 x 2 - 110` (dash, ≥ $20). **A bare number is never a price** (`10.5`,
  `DZ5485-201 120`, `9 x 2` stay what they are; the whole line is matched as a size / code
  BEFORE any price is looked for). A size's own price (`9 x 2 $110`) overrides the SKU's
  price; the same SKU in two blocks at two prices keeps each block's price on its sizes;
  one SKU + size at two prices is refused ("one price per size"). **Totals**: `DZ5485-201
  total $1,050` (or `$1,050 total`) on the SKU line → price ea = total ÷ that block's pairs,
  `9 x 2 total $220` → $110 — both marked `priceFrom: 'total'` and the preview says "check
  it"; a `Total: $2,420` line on its own is NEVER used as a price — it's the check (the
  preview shows "The message says $2,420 — this list comes to $X ✓ / check the prices").
  Strict still: a priced line it can't place (`price TBD`, a second different price for the
  SKU, a price above any SKU) goes to "Not added" and ends the shoe. Also: bullets (`•`,
  `- `) are stripped; `SKU name $120` on one line is a code + its name (a plain line right
  under a bare code is still the name, so `1906R Silver` there isn't read as a new code).
- **Price ABOVE the code (the owner's real message, 2026-11-12):** `$42.71 ✅` / `900001-007` /
  `8 x 1`, blank lines between shoes. Ticks, crosses, emoji and WhatsApp `*bold*` markers are
  stripped from every line (`clean`). A lone price line goes by position and blank lines:
  right above a code with nothing of a shoe open (start of paste, or after a blank line) →
  that code's; under a code / after its sizes with no code next → that shoe's. If the
  paste's first lone price sits above a code, the whole paste is "price above" and a price
  right above a code is that code's even without blank lines. A price sitting between two
  shoes with neither rule settling it → "Not added". **Two different prices for one shoe**
  (above + below, or above + on the SKU line) → the shoe is left UNPRICED and the line is
  listed — never picked. Fixture: `e2e/fixtures/po-manifest-price-above.txt` (77 shoes, 260
  pairs, $11,261.21 (fixture values), checked against an independent block-by-block read in the test).
- **Per-size price → server**: `scan-bulk` sizes take an optional `unitCost` that overrides
  the shoe's (`sizes: [{ size, qty, unitCost? }]`). The store list (`storePaste.js`) takes one
  price per shoe entry, so a per-size-priced shoe is split into one entry per price
  (`splitByPrice`) — no price is lost.
- **Upload a CSV (2026-11-12)** — same window, same preview, same **Add N pairs**, same
  `scan-bulk` (no server change beyond the per-size price). **📄 Upload a CSV** button or
  drop the file on the paste box; `.csv` / `.tsv` / `.txt` / `.xlsx` (first sheet, read with
  `sheinReprice.js`'s `openWorkbook`/`readSheet`, lazy-loaded — no new dependency); `.xls` /
  Numbers → "Save it as CSV". A `.txt` with no header row is the message itself → the paste
  box. Parser `src/lib/poCsv.js` (`parseDelimited` → `parsePoTable`, merge shared with the
  paste via `mergeEntries`). Columns by HEADER (case/space/punctuation-blind, first 15 rows
  searched, so a title line above is fine): SKU = `sku`/`style`/`style code`/`style #`/
  `product code`/`item code`/`item`/`article`…; Size = `size`/`sz`/`us size`/`size (us)`…;
  Qty = `qty`/`quantity`/`pairs`/`units`/`count`/`pcs`…; Price ea = `price`/`cost`/`unit price`/
  `price ea`/`each`/`shelf`/`rate`…; Line total = `total`/`amount`/`line total`/`ext price`/
  `subtotal` (→ price ea = total ÷ qty, marked). Product name columns are ignored (the
  catalogue still names the shoe). Layouts: **rows** (SKU · Size · Qty), **per pair** (no
  qty column → each row is 1 pair), **matrix** (no Size column, ≥ 2 headers that are sizes:
  `8`, `8.5`, `US 9`, `9.5Y`; pairs in the cells; a Qty column there must equal the row's
  sum). Handles BOM, quotes, `""`, `,`/`;`/tab/`|` (sniffed), `$1,234.50`, `220,00` in a `;`
  file, blank rows, a `TOTAL` row (→ the check line). No SKU column / no Size column → said
  plainly. Every unreadable row is listed under "Not added" as `Row N: …` with why (not a
  style code, half-size-only check, qty not whole / 0, price not an amount, …). The preview
  says which columns it read ("SKU = “Style #” · Qty = …").
  - **No official format** (owner: "both varies"): a header nobody spells the same way
    ("Style Code / SKU", "Size (US Men)", "Price Paid") is matched by the word it CONTAINS
    when no exact synonym is there (retail / MSRP / market columns are never the price);
    a title line that mentions "style" doesn't steal the header; a repeated header row
    (multi-page export) is skipped; ✅ / emoji in any cell are stripped.
  - **No header row / one column** = the message pasted into a sheet (the owner's real
    Google Sheets export: one column, CRLF, first row empty, blank rows between shoes). Each
    row's cells are joined with a space, blank rows stay blank lines, and the PASTE parser
    reads it (`parsePoGrid` → `layout: 'text'`, preview: "Read as a pasted list"). A
    many-column table whose header can't be named still says "No SKU column". Fixture
    `e2e/fixtures/po-manifest-one-column.csv` gives exactly the paste fixture's result.
- Shoe names are looked up 35 at a time, a minute apart (`sku-search` allows 40/min) — a
  77-shoe list otherwise ran into the limit and read "not in the catalogue".
- **The supplier's whole-order list** (2026-10-20): suppliers often have ONE manifest for the
  whole purchase before anything is split into boxes. Supplier portal → order card
  **"📋 Paste the whole-order manifest"** → `PoScanModal startPaste` (was `pasteOnly`; since
  2026-11-12 they can also SCAN it in through `po/scan-order` — see below) → `scan-bulk {poId}` → order lines (`po_box_id` NULL,
  `entered_on_behalf=false`), `manifest_scope='po'` (Path C). Gates: their own order, PO
  `draft`, no per-box lines yet, never on `'order+box'` (that order-level list is OUR buying
  receipt — `po/line` now also refuses a supplier editing it). After that the labels lose
  **Add items** and **Review & close** works with nothing listed on the box (close-box/ship
  already check the order list on Path C). The supplier edits the list line by line while
  the order is a draft. Shoes only, as above.
- **…or SCANNED in (2026-11-12)** — for the supplier with a scan gun who won't split by box.
  The card has two buttons, **📷 Scan the whole-order manifest** (primary) and **📋 Paste the
  whole-order manifest**; both open the SAME window (`PoScanModal po instant`, `startPaste`
  picks the tab) with the "📋 Paste a list / ← Scan instead" toggle the per-box window
  already has — two plain verbs on the card for the two kinds of supplier, one window to
  learn. `instant` = **rapid scan** (whole order, shoes only; staff's windows keep the draft
  flow):
  - **UPC that names SKU + size** → one pair on the order AT ONCE (`po/scan-order`, qty 1,
    that UPC on that size only): `beepOk`, a flash `+1 · DZ5485-612 · 10.5`, the running list
    `DZ5485-612 · 10.5 · ×3` — no draft, no dialog, the field never disabled. The same UPC
    again = +1 (`addPoOrderScan` adds). Scans queue in order; pairs of one SKU + size still
    waiting behind a write fold into ONE post (qty n). A code already answered this session
    isn't looked up again (`upc-search` is 40/min); a 429 from the catalogue waits 20 s and
    carries on (up to 3×) instead of failing the scans behind it.
  - **Can't go straight in** → `beepErr` and a card under **Finish these** while the gun
    carries on: *no size from the barcode* (the shoe's sizes as chips, or type `5C` / `3Y` /
    `10.5`), *a SKU typed/scanned into the field* (catalogue name if known; a style code the
    catalogue doesn't carry still goes in by its code, as in a paste — `skuOf`), *not found*
    (scan or type the SKU on the card → name fills in if known → size → qty, default 1),
    *only Alias knew the barcode* (`AliasCodeCheck` on the card; the answer is kept per
    barcode, so the next scan of it goes straight in). Each card: optional **Shelf price ea**,
    **Add N pairs · size X**, ✕ to leave it out. The same barcode again bumps that card's qty.
    A UPC rides along only when the size is the one the barcode itself named.
  - Lookup / write failures (timeout, 409 gate) land in the existing "Not added" list.
  - **Sticky "Shelf price ea for next scans" (2026-11-12)**, above the scan field (rapid mode
    only): typed once (e.g. `41.60`, committed on Enter / blur) → every pair added after it
    carries that `unitCost` — instant UPC hits AND Finish cards, which prefill from it and stay
    editable (a card whose price nobody typed follows a later change; a typed one keeps its
    own). Shown plainly: `Price for next scans: $41.60 · clear` / `Next scans: no price`.
    Clear = blank = no price. Never takes the focus itself and never disables anything; Enter
    hands the focus back to the scan field, and a barcode / SKU the gun types INTO the price
    box (it had the focus) is treated as a scan, the price left as it was. Pairs waiting in the
    queue fold by SKU + size + price, so a price change mid-burst is its own write. The running
    list shows the line's price (`DZ5485-612 · 10.5 · ×3 · $41.60`).
  - **The conflict rule — a scan never changes a price already on the list.**
    `po/scan-order` calls `addPoOrderScan({ keepPrice: true })`: a pair added to an existing
    SKU + size line that already has a price goes on at THAT price (qty +n), and the answer
    carries `priceKept: { price, sent }` when the price sent differed → the window lists
    `DZ5485-612 · 10.5 already at $40.00 — kept; change it on the list` (no beep, the gun
    isn't stopped). An existing line with NO price takes the sent price — not a conflict.
    Applies to staff's `po/scan-order` too (their draft window shows the same notice). The
    paste (`scan-bulk`) and a raised cart PO are unchanged: a price sent replaces the stored
    one (`keepPrice` defaults false) — the paste preview shows the price being written.
  - **Review** = the Order manifest card: every line editable (size, qty, price, ✕) while the
    order is a draft, plus a total row: `N SKUs · N units · N with no price` and the shelf
    total of the priced lines (blank is not $0). Rows are grouped by SKU (`PoOrderLineRows`,
    also used on staff's PO detail whole-order list): a SKU with 2+ sizes gets a **"Shelf price
    ea — all sizes"** row above them showing its state (`3 sizes · one price · $41.60` /
    `mixed prices · $40.00–$45.00` / `n unpriced`) and a box → **Set all N sizes** (Enter or the
    button, never on blur; blank → **Clear all N sizes**). Each size keeps its own field, so one
    size can still differ. Server: **`POST /api/po/line-price {poId, sku, unitCost}`** →
    `setPoOrderSkuPrice` — ONE statement over that order's whole-order lines of that SKU
    (`po_box_id` NULL, `po_store_id` NULL, SKU case-insensitive); lines already at the price
    aren't touched; changed lines re-stamped with the editor (as `po/line`). Gate =
    **`poLineEditBlock`** (`api/_lib/po-manifest.js`), the SAME function `po/line` now uses for
    a single line: supplier own order (403), never `'order+box'` (403), `manifestEditBlock`
    (open while `draft`/`receiving`, refused once `reconciled`/`closed` — the supplier's card
    only offers editing while `draft`, as for one row); staff on behalf as today. Store orders
    → 409 (their list is per store). No history row — `po/line` writes one only for a
    CONFIRMED store list, which can't reach here. No schema change.
  - **Server**: `po/scan-order` now takes a supplier, gated by `supplierOrderListBlock`
    (`api/_lib/po-manifest.js`) — the ONE gate `scan-bulk {poId}` uses too: own order (403),
    never `'order+box'`, `draft` only, shoes only (409); plus what applies to everyone in both:
    not `by_store`, no per-box lines yet. Supplier lines: `entered_on_behalf=false`,
    `entered_by` NULL; `manifest_scope='po'`. Rate limit: **300/min for a supplier** (one post
    per pair), staff unchanged at 120/min. Staff behaviour of `scan-order` is otherwise
    identical (any order `draft`/`receiving`, boxes allowed, always on-behalf).
  - Not verified: a real Bluetooth gun on iOS (the app's ⌨ on-screen keypad — `SoftKeypad`,
    mounted for suppliers too — covers typing a SKU / size when iOS hides the keyboard).
- **Remove several lines at once** (2026-11-17, asked by the PH team: a supplier who had to
  split an order — different name tags on the labels — was pressing × once per line). Every
  EDITABLE manifest list has a tick box per line and a bar above it (`PoBulkRemove` in
  `PoScanModal.jsx`): **Select all N · Clear (n) · ✕ Remove n items** (confirm says items +
  units). On: the supplier's per-label lines and Order manifest card, staff's PO detail
  whole-order list and per-label lines. The screen keeps ONE set of ticked line ids; each
  list's bar acts on its own lines. Server: **`POST /api/po/lines-remove {lineIds}`** (≤ 500,
  one order) — every line passes **`poLineEditBlock`**, the same gate as one × (`po/line
  {qty:0}`), and **nothing is removed unless all of them may** (a line of another order, a
  line already gone or a shut list refuses the whole request). A confirmed store list gets one
  system comment naming what went, as a single correction does. Removal is a DELETE, as the ×
  is — no undo. No schema change.
- E2E: `e2e/po-paste.spec.js`, `e2e/po-order-scan.spec.js`.

## Who may write a manifest, and when (`manifestEditBlock`)
One rule, three lifecycles — get this wrong and a supplier is locked out of their own
order (it happened live 2026-08-14, twice in one day).

- **The supplier**, writing their own label: open while the parcel is **still with them**
  — `STILL_WITH_SUPPLIER = ['pending', 'pre_transit']`. **`pre_transit` is the trap**:
  tracking is registered when the PO is *created*, so the carrier acknowledges the label
  within minutes, 17TRACK reports `InfoReceived` and the box leaves `pending` before
  anything is packed. Keyed on `pending` alone, that one automatic move took away Add
  items, Review & close **and** Ship, on a parcel still on their floor. `close-box` and
  `ship` accept the same pair; `packed` still asks to be reopened.
- **Staff on the supplier's behalf** (`onBehalf`, i.e. any non-supplier role): **not
  bound by where the parcel is** — per-box *or* whole-order, before or after the box
  lands. That path exists for a supplier who doesn't use the portal and sends their list
  by message, routinely after delivery. Every line is stamped `entered_on_behalf` with
  the staff member's name, so a late manifest still says who wrote it. PoOverview's
  `canFill` mirrors this and flags "label already sent" on a box that's out.
- **A replacement label**: open until the order is archived (it's created already
  `shipped`, and its lines are excluded from `expected`).

The only order-level bar is that the count is **frozen** — `reconciled` or `closed`.
Keying it on `draft` was wrong: a multi-label order flips to `receiving` when the first
box lands, which locked every label still at the supplier, including one added afterwards
for the rest of the shipment.

Covered by `e2e/po-manifest-window.spec.js`.

Editing an EXISTING line goes through **`poLineEditBlock({ user, po, box })`**
(`api/_lib/po-manifest.js`, 2026-11-12): supplier scope + the buying-receipt bar, then
`orderListEditBlock` for a store line or `manifestEditBlock` for anything else. `po/line` (one
line) and `po/line-price` (one SKU's price on every size of the whole-order list) both call it,
so the two can't drift; `e2e/po-order-scan.spec.js` compares them case by case.

## Raw 1ID on a PO with nothing to tick off (2026-09-03)

Receiving against a PO in raw-1ID mode shows a **sticker-only** scan bar: the pair is
already on that label's list, so you tick the size as it comes out of the box and scan its
1ID — two beats instead of three, which is why the warehouse runs 1ID daily.

**It assumed the label has a list.** Two real orders don't:

- a **whole-order manifest** (Path C) — one list for the whole purchase, so *every* label
  legitimately has an empty checklist;
- a per-box order where **this** label was never declared (received blind).

On either, there was nothing to tick, so the sticker bar had no row to bind to *and the
shoe could not be scanned at all* — a dead end on the flow they use every day. Reported
live after a shipment was scanned in, linked to its PO, and turned out to carry a
whole-order manifest.

The checklist screen is now gated on `poBoxHasChecklist` (does this label have
`po_lines`?) rather than on `isPoReceive`. Without one it falls through to the normal
two-beat bar, which `rapidScan` has always handled — `isRollVin(c) → bindSticker(c)`,
anything else is a shoe. The screen says **which** of the two cases it is, because
otherwise it just looks as though the PO link was lost.

`bindSticker`'s "nothing to go on" message and the footer's unresolved line are keyed on
the same flag: telling somebody to tick a size off a checklist that doesn't exist is how
they end up stuck.

Tests: `e2e/po-wholeorder-1id.spec.js` — verified to fail without the fix.

## Status
- **Phase 0 (done, merged):** schema + `supplier` role.
- **Phase 1 (built, on branch `feat/po-phase1-scanout` — not deployed):** PH create-batch
  form + supplier scan-out portal + subdomain gating. Endpoints under `api/po/*`, client
  methods `api.po*`, screens `CreatePO.jsx` (PH) + `SupplierApp.jsx` (supplier).
- **Phase 2 (built, on branch `feat/po-phase2-receive` — not deployed):** receive a shipment
  against a PO. `GET /api/po/open` (open shipments) + `GET /api/po/lookup?q=` (by PO code OR a
  label's tracking #). Receiving Step 1 gains a "Receive against a purchase order" picker
  (`PoPickerModal`) that pre-fills supplier/tag and maps each label → a box slot; commit
  (`commit.js` / `create-open.js`) accepts `poId`, sets `batches.po_id`, and `markPoReceiving`
  flips the PO **`draft`/`shipped` → `receiving`** (+ `received_batch_id`, idempotent). box-commit
  needs no change (the batch already carries `po_id`). **Receiving is allowed against a `draft` or
  `shipped` PO** — boxes arrive one at a time, often before the supplier marks every label shipped
  (a multi-label PO stays `draft` until ALL labels ship), so `commit.js`/`create-open.js` block only
  a `reconciled`/`closed` PO ("already … — can't be received against again"), not `draft`.
- **PH "Purchase Orders" overview (`PoOverview.jsx`, `/ph/po-status`):** read-only list of every PO
  the team opened — status chip + `shipped/box` label count + `delivered_count` (added to `listPos`)
  + units; tap to expand per-label tracking (status/carrier/checkpoint) with **Refresh all** +
  per-label refresh. Fixes "PH reconciliation page is blank" — Reconciliation only lists POs already
  in `receiving`/`reconciled`, so shipped/draft POs (with tracking) had nowhere to show.
- **Phase 2b (in progress) — receive by MANIFEST, not blind re-scan (2026-07-09 decision):**
  When a box is received against a PO, its expected lines (from `po_lines` for that label)
  populate a **checklist**: one row per SKU+size with a **present checkbox + editable
  "received" count**. Each row has **add issue** (defect/no-box/etc. per shoe). Staff can
  **add an unexpected item** (scan/type) → received + flagged **overage / not-on-PO**. On
  confirm, the checklist builds the same `items[]` + `unitIssues[]` the scan flow produces
  and reuses **box-commit** (mints VINs).
  - **Every row starts UNCHECKED at qty 0** (`buildManifestItems`), so the list is the guide
    for what's being pulled out of the box — tick a size as the pair comes out, and whatever
    stays unticked is the shortage. Pre-filling at the expected qty made "I received
    everything" the default and turned the screen into something to skim past; a shortage
    only got caught if someone remembered to untick it. Supporting bits: an **"x of y
    checked"** progress chip in the card header, a **ticked row gets the done wash** (the
    `.off` fade is gone — unchecked is the full-strength "still to pull" state), the red
    `short N` flag is reserved for a **partial** (`0 < got < exp`) with an untouched row
    reading a neutral `to pull N`, and **Review** on a fully-unchecked PO box warns once
    before letting it through (`emptyBoxAck`) — an all-short label is legitimate, just never
    silent. Nothing changed downstream: qty 0 already expanded to 0 units in `doCommit`, and
    the shortage is still inferred server-side by `getPoReconciliation`.
  - **Raw 1ID stickers work here too** (2026-08-20): with `prefs.rawVins` on, every
    counted pair needs a `SBM-R-…` scanned onto it before Review. See
    `docs/context/vin-stock.md`.
  - **Scan-first, any order (2026-09-16).** The checklist is the SCOREBOARD, not the
    input. A sticky scan bar (`.po-scan-bar`, always shown, `manifestScan`) takes the
    shoe in hand: `matchManifestRow` (`src/lib/manifestScan.js`, pure) lands a UPC on
    its exact size row (leading zeros ignored), a style code on the one size of that
    shoe still open, and steps the row up by one. **A typed style code with several
    sizes open — or one on no row — opens the size + quantity picker** (`openSkuPicker`
    → the Add-item modal; 2026-09-29): an expected shoe opens pre-filled with the label's
    sizes (no catalogue call) and Complete counts onto its rows in place; an unknown one
    is looked up, and a failed lookup still opens a blank shoe to type in. It used to
    say "tick the one you're holding" — nowhere to enter "two 9s and a 10". The plain
    (no-checklist) PO scan bar routes a typed SKU the same way. **In raw 1ID mode the
    picker mints NO VINs** (`buildItemFromDraft` skips `reserveVins`, like `rapidScan`):
    it used to, so those pairs had every VIN slot filled, never asked for a sticker, and
    saved under numbers no shoe was wearing. `addOrMergeItem` compares `goatOnly` with
    `!!` — a manifest row never sets it, so `undefined !== false` sent picked pairs to a
    separate "not on PO" line. Over the declared count is recorded and named. A code
    on no row goes through `rapidScan` and lands BELOW the sheet as an unexpected line
    (typeable name/SKU/size right there; expected rows keep their place — the manifest
    is a fixed sheet, so PO mode never floats a shoe to the top). Undo steps a hit row
    back. Ticking / the stepper still work for a barcode that won't read.
    **Why:** the old screen refused a shoe scan ("use + Add unexpected") and made the
    person find the row for every pair; with twenty SKUs in a box the floor read that as
    "scan in the app's order" and went round it via the Batch page, which still
    reconciles server-side but showed no on-screen list. `e2e/po-scan-any-order.spec.js`.
  - **BOX MODE IS PO MODE TOO (2026-09-23).** That parenthetical above used to end
    "box mode is never PO mode — `isPoReceive = receivingPo && !isBoxMode`", and it cost
    exactly what it predicted. Reported from the floor: *box 1 was received in the wizard
    and got the list; box 2, added afterwards from the Batch page — which is how any box
    that lands a day after the rest is received — got a bare scan field and no list at
    all.* Same order, same label, same manifest; the only difference was which screen it
    was reached from. Now `isPoReceive = receivingPo && !noShipment && (!isBoxMode ||
    boxModePo)`.
    - **Which label is this carton?** `boxModeSlot` stands in for a box-list slot:
      **tracking number first** (the number *is* the label), **box number second**. It
      feeds the checklist, the scan bar and the Review summary unchanged — they read
      `activeBox`, which is the slot in box-list mode and this in box mode.
    - **Only a box with nothing in it yet** (`boxModePo`). A reopened box already holds
      pairs that are NOT in this cart, so a checklist would score 0 received against a
      box with eleven in it — and seeding the rows from them would re-commit pairs that
      already have VINs. Those keep the plain scan flow, with their contents listed above
      it (`receiving.md` → "Continuing a box shows what is already in it").
    - **The sheet re-aims when the label does.** In box mode the box number starts as a
      guess (max + 1) and follows the tracking once it is scanned, so a cart built for
      label 4 becomes label 6's — but only while the sheet is **untouched** (every
      expected row still 0, nothing added). After that it is the person's work.
    - **A carton that matches no label says so** rather than showing an empty sheet or,
      worse, the whole order's lines: `manifestLinesFor(null)` now returns `[]` —
      `Number(null) === 0` used to match the order-level `po_box_id IS NULL` rows.
    - `receivingPo` is set **directly**, not through `applyPo` — that also re-runs the
      Step-1 prefill (supplier, tag, a slot per label), which belongs to *starting* a
      shipment, not continuing one. `e2e/po-box-mode-manifest.spec.js`.
  - **A TICK AND A SCAN ARE NOT THE SAME CLAIM (2026-09-23).** Asked from the floor:
    *"so scanning them will mark them as check? isn't it a bit confusing?"* It was, in
    three ways — and all three matter because the reason to check a box against its label
    is to **verify** it:
    - **The tick now means the row is DONE**, not "something landed on it". It was
      `checked={got > 0}`, so one scan of an expected two showed a ticked row whose own
      **short 1** flag contradicted it. Part-counted is its own state — the checkbox goes
      **indeterminate** (`.po-manifest-size.part`), which is the honest answer while a
      box is half unpacked.
    - **Where the count came from rides on the row**: `s.scanned` counts the units that
      arrived by scan (`setSizeQty(..., { scanDelta })`; +1 on a manifest hit or a
      catalogue-resolved merge, −1 on undo, clamped to the count otherwise), and the row
      shows **`N scanned`** / **`N by hand`**. Ticking claims a whole row in one tap;
      scanning is a pair that was in somebody's hand. They wrote the same number and
      looked identical, which is the one thing a verification sheet cannot afford.
    - **Clearing a row that holds scanned pairs asks first.** The tick sits a thumb's
      width from the stepper on a phone, and un-ticking used to zero the row silently —
      scanned pairs and all.
    - **It survives to Review**: `manifestSummary` carries `scanned` / `byHand` per row
      and in the totals, and `.po-summary-how` names the rows counted by hand — *including
      rows that are otherwise fine*, because "expected 3, received 3, none of them
      scanned" is exactly the row worth a second look. Note the two count **pairs
      handled**, not pairs-against-the-label: `received` caps an over-count at what was
      declared, while somebody still had every one of them in their hands.
      `e2e/po-scanned-vs-ticked.spec.js`.
  - **× = "Not in this box" (owner, 2026-12-19).** An expected row could only be left
      unticked, so a box missing half its label stayed a wall of `to pull` rows. Each expected
      size row with nothing counted has a × at the far right, and each expected shoe card one
      at the top right (takes every size with nothing counted). The row is taken **off the
      sheet, never off the record**: it stays in `items` with `notHere` (`setNotHere`), so
      `manifestSummary` still reports it missing at Review — deleting it would have erased the
      shortage. Hidden only while its count is 0, so a pair that turns up and is scanned
      shows again by itself. A "Not in this box" list under the sheet (`data-not-here-list`)
      has **Put back** per line / **Put all back**. Not offered on a whole-order PO (nothing
      is expected per label there). `e2e/po-not-in-box.spec.js`.
  - **Review opens with the box against its label** (`ManifestSummary` ←
    `manifestSummary`): expected · received (against the label — an undeclared pair is
    *extra*, not a fourth of four) · missing · extra / not on PO, then only the rows that
    differ, worst first (`missing` → `unexpected` → `short` → `over`). Same arithmetic
    `getPoReconciliation` does after commit, shown while the box is still open.
  Reconciliation (received-vs-expected per SKU+size: shortage/overage/wrong-SKU) falls out of
  this at receipt; the full PO-level snapshot + PO→`reconciled` is Phase 3.
- **Phase 3 (built, on branch `feat/po-phase3-reconcile` — not deployed):** reconciliation.
  `GET /api/po/reconciliation?poId=` computes expected (po_lines) vs received (items under
  `received_batch_id`) grouped by (sku,size), flagging **match / shortage / overage /
  wrong_size (SKU expected, size not) / wrong_sku (SKU not on PO)**. `GET /api/po/reconcile-list`
  lists received/reconciled POs. `POST /api/po/reconcile` snapshots the table to
  `purchase_orders.reconciliation` (JSONB) + `reconciled_at` and flips status → `reconciled`
  (only from `receiving`; 409 otherwise). UI: `Reconciliation.jsx` screen (list → report table
  + summary + **Copy discrepancy report** for the group chat + **Reconcile & close**). Reachable
  from the main Home ("PO Reconciliation", warehouse/admin — full) and PHTeamApp
  (`/ph/reconciliation`). **PH can reconcile + archive too** (`canReconcile` on both routes;
  `po/reconcile` and `po/close` accept `['warehouse','ph_team']`) — PH is the side chasing the
  supplier over a shortage, so gating the close on warehouse just parked POs in the queue.
  - **Auto-reconcile (a clean PO closes itself).** `autoReconcileIfClean(poId)` snapshots + flips
    `receiving`→`reconciled` with **no human tap** when *every* guard holds: PO is still
    `receiving`; its `received_batch_id` batch is **`committed`**; **no `po_boxes` row is
    `pending`/`packed`** (nothing left at the supplier); and the reconciliation is
    `clean` + `!no_manifest` + `expected_units > 0` + `received == expected`. Anything short/over/
    blind/mid-intake stays in the manual queue. Called (best-effort, never blocks the response)
    from `batches/commit`, `batches/box-commit` (on `autoCompleted`), `batches/set-status`
    (manual "done"), and as a **self-heal sweep in `po/reconcile-list`** so POs received before
    this existed clear themselves on the next page load. Without it, a no-discrepancy PO sat in
    the queue forever and the supplier read the `receiving` chip as still-outstanding.
  - **The chip says what's actually true** (`poChip()` in `Reconciliation.jsx`), because
    "To reconcile" on a 13-of-13 all-matched PO reads as a chore when there's nothing to decide:
    `Reconciled` / `Receiving` (intake unfinished) / `Received blind` / `N discrepancies` /
    `Boxes still out` / `Matched · ready to close`. Fed by **`getPoReconcileState(poId)`**
    (`{ po, rows, summary, intakeDone, awaitingBoxes }`) — the *same* helper the auto-close guard
    uses, so a badge can never contradict it. `reconcile-list` attaches it per open PO as `rc`
    (closed POs reuse their frozen `reconciliation->'summary'`); `po/reconciliation` returns
    `intake_done`/`awaiting_boxes` for the detail header. New `.po-chip.bad`/`.warn` variants.
    **The Home badge is split in two** so narrowing it never hides a live PO:
    `pendingCounts.po_to_reconcile` (amber, intake `committed` — a human must decide) +
    **`po_receiving`** (neutral `info`, batch not committed — arrived, still being scanned in).
    They partition the old single `status='receiving'` count exactly. `homeCardBadges('reconcile')`
    returns both (PHTeam's card now calls it instead of hand-rolling its own badge array); only
    the amber one feeds Home's "Needs attention" strip.
    Closing mid-intake still works but shows a "closing now freezes the count" note.
  - **Reconciliation note** — the *why* behind the counts ("size 10.5 ships Thursday", "short
    pair credited"). **One editable free-text field per PO**, `POST /api/po/note {poId, note}`
    (warehouse/ph_team, 2000 chars, blank clears all three columns) → `setPoReconcileNote`.
    Writable at **any status including `reconciled`/`closed`** — the resolution usually lands
    days after the count. Appended to the **Copy report** text so the group-chat message already
    carries the explanation. Shown as a one-line italic preview on the reconcile list card.
    **The supplier sees it read-only** in their portal (card preview + a bordered block on the
    PO), attributed to the business — `po/get` and `po/list` **strip `reconcile_note_by`** for
    supplier scope, exactly like the on-behalf line attribution; the timestamp is kept.
    **Schema-touch: `purchase_orders.reconcile_note` + `_by` + `_at` → run `db:setup`.**
  - **The warehouse is told at the moment of intake, not just by a badge.** Reconciliation is
    shared between warehouse and PH (whoever gets to the supplier first), so discovery can't
    rely on someone wandering back to Home. `reconcileOutcomeForIntake(poId)` = auto-close if
    clean, else describe what's wrong; `batches/commit`, `box-commit` (on `autoCompleted`) and
    `set-status` ('done') **await it before responding** and return it as `reconcile`. The
    "batch saved" modal then renders a red **`<ReconcileAlert>`** — "PO-100037 doesn't match the
    manifest · 1 short" + a **Review & copy the report** button that deep-links to
    `/reconcile?po=<id>` (`onOpenReconcile` → `App.jsx`'s `openReconcile`). Returns null (silent)
    when the PO auto-closed, when intake isn't finished, or when there's no PO at all.
    Class prefix is **`po-mismatch`**, deliberately not `rc-*` (see the collision above).
  - **Archiving is reversible.** `GET /api/po/archived` (its own endpoint, `LIMIT 100`, **not**
    a flag on `reconcile-list` — the archive only grows and is opened rarely, so the active
    queue must never pay to load it) + `POST /api/po/unarchive {poId}` → `closed`→`reconciled`
    (warehouse/ph_team; 409 with the actual status if it isn't archived, 404 if missing).
    Lands on `reconciled`, **not** `receiving`: the frozen count still stands, this only makes
    the order workable again. UI: an **Active / Archived** switch on the list (`?tab=archived`,
    fetched lazily on first visit) and a **Bring back** button — rendered *outside* the card
    `<button>`, since nested buttons are invalid and swallow the tap on mobile. Archived cards
    read their numbers from the **frozen `reconciliation->'summary'`**, never recomputed, so
    history can't shift under later data changes.
- **Discrepancy resolution (what happens AFTER an order comes up short).** Two shapes on
  purpose: **`po_resolutions` is STATE** (four known steps → fixed columns, one row per PO,
  so "how many refunds are outstanding" is one indexed query with no join) and
  **`po_comments` is a LOG** (append-only, never read by a list screen). Folding the
  checklist into the log would turn every "is step 3 done?" into a scan. Three denormalised
  columns on `purchase_orders` — **`resolution_state`** (`none|open|settled`),
  `comment_count`, `last_comment_at` — keep list screens single-table; they're written by
  the same endpoints, in the same request, never recomputed on read.
  - **Steps:** `contacted → outcome → reference → settled`, via
    `POST /api/po/resolution {poId, step, undo?, outcome?, value?, amount?, carrierKey?}`.
    Every step accepts **`undo`** — a refund that never lands has to be re-openable — and
    clearing the outcome cascades (a credit ref is meaningless once you switch to a reship).
    `outcome='writeoff'` **drops the reference step** (`stepsFor()`), so the UI never shows a
    box that can't be ticked. Each write posts a **`kind='system'` comment**, which is what
    makes the thread the audit trail — there is no separate history table.
  - **Refund = expected vs actual**, mirroring the reconciliation itself: `ref_amount` (agreed,
    step 3) vs `settled_amount` (arrived, step 4); `refundShortfall()` surfaces a short-paid
    credit instead of letting it close green. `NUMERIC(12,2)`, not float — this gets totalled.
  - **Replacement = a real label on the ORIGINAL PO.** `addReplacementBox()` inserts a
    `po_boxes` row (`kind='replacement'`, next `box_number`, status `shipped`) and registers
    it with 17TRACK. Logging it calls **`reopenPoForReceiving()`**
    (`reconciled|closed → receiving`), because receiving against a finished PO is blocked;
    that reopen is announced in the thread, never silent. When the reship is scanned in the
    order goes clean, auto-reconcile fires, and **`settleReplacementIfArrived()` ticks
    "Replacement received" by itself** — the count *is* the proof it arrived.
  - **A replacement label CAN be manifested — its lines just never reach `expected`.**
    (Reverses the original "a reship carries no `po_lines`" rule, which left the warehouse
    re-scanning a reship blind with nothing to check it against.) The **supplier** declares it
    in their portal ("List what you're sending"), or **PH enters it on their behalf** from
    `PoOverview`, both through the ordinary `po/scan` + `po/line` endpoints. The reason the
    old rule existed is still true and is now enforced in the arithmetic instead of by
    forbidding the data: **`getPoReconciliation` excludes `b.kind = 'replacement'` from the
    box-scope `expected` query** (and the `'po'`-scope query is pinned to `po_box_id IS NULL`,
    which excludes them too), and `listPos`'s `unit_count` excludes them the same way. Those
    units were already declared on the ORIGINAL manifest and already counted short — count
    them twice and `expected` rises by exactly the shortage, so the order reads short forever
    even after the reship lands. The reship manifest is a **checklist for the warehouse**
    (Receiving builds one from it like any other label, and the per-box manifest PDF gives it
    a *Replacement shipment* page), never a second claim.
  - **The reship manifest's edit window is the mirror of a normal label's.**
    `api/_lib/po-manifest.js` → **`manifestEditBlock({ po, box })`**, shared by `po/scan` and
    `po/line`. A supplier's own label: PO still `draft` **and** label still `pending`. A
    replacement: created already-`shipped` on a `receiving`/`reconciled` PO, so it could never
    pass that test — it stays editable until the order is **archived** (`closed`). `po/scan`
    also skips the whole-order-scope guard for a reship: it's one specific label whatever
    shape the original purchase was declared in, and it can't pollute the roll-up.
  - **Thread is INTERNAL** (`POST /api/po/comment`, warehouse/ph_team). The supplier reads the
    single `reconcile_note`, written on purpose for them. `po_comments.audience` exists from
    the first migration (default `internal`) so opening it up later is a flag, not a migration.
    `po/get` and `po/reconciliation` are separate endpoints, so the thread and the resolution
    are never in a supplier-facing payload at all — verified, not just hidden in the UI.
  - **Keeping the two channels from swallowing each other.** A supplier-visible field and an
    internal thread on one screen is a trap — people type in the internal one and the supplier
    is told nothing (observed on a real PO: resolution settled, 5 internal notes,
    `reconcile_note` still NULL). Two guards: the card is titled **"Note to the supplier"** and
    shows an amber **nudge** ("The supplier hasn't been told anything yet") whenever a
    resolution has started and the note is still empty; and every internal comment carries
    **Send to supplier**, which promotes that line into the note (confirms first if it would
    replace a different one, and flips to "✓ This is what the supplier sees" once it matches).
  - **What the SUPPLIER sees of all this:** the note (read-only, attributed to the business)
    and the replacement label. A reship lands in their portal as a box on their order, so it
    must not read as one they forgot to pack — `SupplierApp`/`PoOverview` title it
    **"Replacement shipment"** instead of `Label N`, tint it with a blue rail
    (`.po-box.replacement`), and explain whose it is. It's the one box they can still fill
    after the order left draft (`canDeclare`), with editable line rows + **Add items** but
    **no close/ship** — the warehouse already created it as a shipped label with its tracking
    on it. `PoScanModal` names the target *the replacement shipment* rather than `Label 4`,
    and so does Receiving's box-slot header (`kind` rides on the slot). **`listPos` excludes
    `kind='replacement'` from `box_count`/`shipped_count`** (and adds `replacement_count`):
    "1 of 1 labels shipped" describes the *supplier's packing job*, and a reship they didn't
    create must not turn that into "1 of 2".
  - **Reads:** resolution + the latest 50 comments ride along on `po/reconciliation` (no extra
    round trips) and are **never** loaded by a list. No new Home badge — resolution shows as
    "3 of 4" on the order's own card.
  - **`getPoReconciliation` now counts received items across EVERY batch with
    `batches.po_id = poId`**, not just `received_batch_id` — an order can be received in more
    than one batch (most obviously a reship weeks later) and keying off the first silently
    undercounted the rest. `intakeDone` likewise means "≥1 batch and none still open".
  - **Schema-touch: `po_resolutions` + `po_comments` tables, `purchase_orders.resolution_state`
    / `comment_count` / `last_comment_at`, `po_boxes.kind` → run `db:setup`.**
  - **Report table UI.** Classes are prefixed **`rcn-`, not `rc-`** — `RescaleRequests.jsx` owns
    `rc-*` and `.rc-item` there paints a bordered card, which drew a stray pill around every SKU
    cell. Rows are two-line (SKU · size, then product name), qty is one `got/exp` cell, and a chip
    shows only on problem rows (matched get a green ✓ + a fold: **"N lines matched ✓ — Show"**).
    A **By size / By SKU** switch groups the lines one-per-SKU with a chip per size; grouping runs
    **before** the problem/matched split so a SKU that's short in one size isn't torn across both
    sections (it inherits its worst flag). Duplicate `tag_code`/`supplier_name` is suppressed.
- **Phase 4 (built, on branch `feat/po-phase4-tracking` — not deployed):** shipment tracking
  via **17TRACK**, behind a thin adapter (`api/_lib/tracking.js`) that **no-ops unless
  `TRACKING_API_KEY` is set**. On ship, `po/ship` registers the label's number; status lands
  either by **webhook push** (`POST /api/po/tracking-webhook?secret=…`, gated by
  `TRACKING_WEBHOOK_SECRET`) or an **on-demand pull** (`POST /api/po/track-refresh`
  `{poId, poBoxId?}`, warehouse/ph/supplier). Omit `poBoxId` → refresh **every** label
  (one lookup per tracking number); pass it → refresh just **that one** label (fewer
  tracking-API credits). Supplier portal has **Refresh all tracking** + a per-label
  **Refresh this label** button on each shipped label. Both write `carrier` / `tracking_status` / `last_checkpoint` / `checked_at`
  and advance `po_boxes.status` (17TRACK status → shipped/in_transit/delivered via
  `mapBoxStatus`). Supplier portal shows per-label status + a "Refresh tracking" button.
  Env: `TRACKING_API_KEY`, `TRACKING_WEBHOOK_SECRET` (see `.env.example`). Live register/
  gettrackinfo calls need a real key to validate; mapper/parser/DB-update verified locally.
- **Phase 5 (built, on branch `feat/po-phase5-polish` — not deployed):** polish.
  **Reconcile badge** — `pendingCounts` gains `po_to_reconcile` (count of `receiving` POs);
  the "PO Reconciliation" Home card + PH card show a "To reconcile" badge, and it appears in
  Home "Needs attention" when > 0. **Archive** — `POST /api/po/close` (warehouse) flips a
  `reconciled` PO → `closed` (409 otherwise); an **Archive** button on the reconciled report
  removes it from the reconcile list (which only shows receiving/reconciled). Supplier-account
  admin is already covered by **Check Access** (approve / set role / reset password / delete),
  so no new admin UI. Feature complete through Phase 5.

## Importing a supplier's manifest PDF (bulk on-behalf entry)
- **`PoManifestImport`** on the PO detail (above the labels) → parses the PDF in the
  browser (`src/lib/manifestImport.js` — the **inverse of `manifestPdf.js`**, which
  prints one) → preview → **`POST /api/po/manifest-import`** (`ph_team`/admin).
  Typing 18 boxes into the per-box modal by hand is the thing this replaces.
- **One page = one box.** Reads `Box Number: n/N`, `Tracking Number: …` and the
  `Product Name | SKU | Size | Qty` table between the header and `Total`. It also
  accepts **our own** sheet's wording (`ITEM | SKU | SIZE | PAIRS`, `TOTAL PAIRS`), so
  a manifest this app printed can be re-imported.
- **The colon is not reliable.** The same document prints `Box Number: 1/18` on some
  pages and `Box Number 4/18` on others (and `Tracking Number:1Z…` with no space).
  Requiring it lost the box number on 10 of 18 pages of the first real file — invisible
  until tracking fails to match and the fallback is all that's left.
- **SKUs are normalised `IM6673 100` → `IM6673-100`.** The sheet prints style codes with
  a space; our items carry the dashed form and `rcSku` (reconciliation) upper-cases but
  does **NOT** strip separators — importing verbatim would leave every line unmatched
  and report a perfect shipment as `wrong_sku`. This is what makes an imported manifest
  reconcilable at all.
- **Matched to a label by TRACKING NUMBER**, box number as the fallback — the same rule
  as the labels PDF and the received-batch link (a box *is* its tracking number).
- **Only labels with NOTHING declared are filled.** A label the supplier already scanned
  (or PH typed) is reported as skipped, never merged into or doubled. Enforced
  server-side as well as in the preview, so re-importing the same file is a no-op.
- **One request, not a loop.** `po/scan` is rate-limited to 120/min and a real manifest
  is ~200 lines: looping it from the client would 429 halfway and leave the order
  half-declared. Every line still goes through `addPoScan` stamped `entered_by` +
  `entered_on_behalf`, so a supplier reading their own order sees "entered by their
  staff" exactly as with hand entry.
- Rows whose parsed count disagrees with the sheet's own printed `Total` are flagged in
  the preview (⚠) rather than imported silently — a mismatch means the page didn't
  fully parse, and the box would land under-declared.
- Refused: a **whole-order-manifest** PO (409 — mixing scopes double-counts at
  reconciliation) and any settled order (`manifestEditBlock`).
- Verified against a real 18-page supplier file: 233 pairs, every page matching its
  printed total; 17 labels filled with 1 skipped as already-declared, and a second
  import of the same file writing nothing.

## Wrong size (or box) on the manifest — T-1286 (2026-11-29)

**A manifest is still required.** What this changes is how a *wrong* one is read. Suppliers
get the SIZE wrong on the manifest while the shoe and the count are right (owner,
2026-11-29: "the only discrepancy is the size" → Alex wants the order reconciled). An
earlier build of this task let a no-list order be measured by a typed total
(`declared_pairs`); that was the wrong reading and was removed before it shipped.

**The rule — per shoe, sizes aside.** In `getPoReconciliation`, after the normal per
(shoe, size) rows are built: the pairs missing in one size (`short` + `unpacked`, never
`awaiting`) that are covered by extra pairs of the SAME shoe in another size are a size
difference.

- Row: `size_swap` (pairs), `swap_sizes` (the other size/s). A row fully explained gets
  `flag: 'size_diff'`. `expected` / `received` are untouched — the page still shows what
  was declared and what came. `short` / `unpacked` are reduced to what is really missing.
- Summary: `size_diff` (rows), `size_diff_units` (pairs). NOT part of `clean`: no
  discrepancy alert, nothing to chase.
- **Partially reconciled (owner, 2026-11-29).** Count exact + sizes differ is NOT closed
  by the system (`autoReconcileIfClean` returns null): the order stays `receiving` with the
  chip "Partially reconciled · sizes to review" (`reconcileChipOf`, class `size-diff`) and
  a person closes it ("Sizes reviewed · close"). No new status value. Once closed it reads
  Reconciled and keeps the purple **⇄ Size differs · N** badge (`SizeBadge` on the list
  card and the open order), so these are easy to pick out.
- **Never hides a missing pair:** 3 listed in size 9, one 9 and one 10 arrive → 1 size
  difference AND short 1. A different SHOE in the right size is still `wrong_sku`.
- Same shoe = the same code group the reconciliation already uses (`rcCodeGroups`), so dual
  style codes and `7.5` vs `7.5W` behave as before.

**By box** (`getPoBoxDiffs` → `markMovedPairs`): each diff carries `moved` + `other_boxes`
(the pair is in a different box than listed) and `resized` + `other_sizes` (the same shoe
in another size — paired inside the box first, then across boxes). `real_diffs` is what is
left. The Reconciliation "By box" card shows only real differences and folds the rest
under "Different box or size, nothing missing"; the CSV and PDF print them as their own
grey rows.

**At receiving** (`manifestSummary(items, { sizeBlind: true })`, PO shoe boxes only): a
size not on the label for a shoe that IS on it reads "size not on the label", and a box
whose only difference is size is `clean` — so no claim photos are demanded. Row state
`size`, `totals.sizeDiff`. **Off for online orders** (the size bought is the size owed)
and for empty-shoe-box orders. A shoe listed for a different box of the same order reads
"On the order · listed for box N" instead of "Overage · not on PO".

**Where it shows:** Reconciliation (chip "N in a different size", its own block between
problems and matches, the copied report), the received-manifest PDF/CSV, the advisor's PO
answer. No schema change. Spec: `e2e/po-size-diff.spec.js`.

**Not covered:** a per-size cost on the PO line follows the size that was LISTED; a pair
received in another size does not pick that line's cost up by size.

## Reconciliation list: one supplier's orders (2026-10-27)
Asked by Kevin: on PO Reconciliation (`src/screens/Reconciliation.jsx`), a **Supplier**
dropdown (every supplier on the active + archived lists; names compared trimmed and
case-insensitive, so "ABC Kicks " and "abc kicks" are one) and **Reconciled?** (All · Not
reconciled yet · Reconciled — reconciled = status `reconciled` or `closed`). Picking a supplier
prints one line: `X: N active POs — a not reconciled · b reconciled · c archived (see them) · d not
received yet (on Purchase Orders)` — the archived list and `po/list` are fetched only then.
Both filters ride in the URL (`?supplier=`, `?rstate=`) and combine with the search box.
Browser-side over `po/reconcile-list`; no server change. Test: `e2e/reconcile-supplier-filter.spec.js`.

## Reconciliation matching — the two notations that faked 154 short pairs
`getPoReconciliation` used to compare `sku`/`size` as literal text (upper-cased,
nothing else). On PO-100005 that reported a **fully-correct 233-pair shipment as 88
lines / 154 pairs wrong**. Two notations cause it, and each shows up TWICE — a phantom
`shortage` against their spelling and a phantom `wrong_sku` against ours:
- **Women's sizes** — the supplier writes `7.5`, we store `7.5W` (27 lines on that order).
- **Dual style codes** — the supplier writes one code, our UPC lookup gives both
  (10 lines): their `CW2290-111` vs our `315121-115/CW2290-111`, and
  `HV9918-301-/-HV9919-301` — the hyphens around the slash are `normSku` turning the
  spaces into dashes on the way in.

So matching is now on **any style code in common + the numeric part of the size**
(`rcCodes` / `rcSizeNum`). Codes are grouped **transitively** (union-find): a line
listing `A/B` makes A and B one shoe, and a later `B/C` pulls C in, with the
alphabetically-first code as the group's stable key. Both sides are then *aggregated*
by that key before comparing, so two spellings on the same side fold together too.
- The row still reports **what each side actually wrote**; `sku_ours`/`size_ours` carry
  our spelling when it differs, so a report can show `7.5 → 7.5W` rather than quietly
  normalising the difference away.
- Verified by rebuilding PO-100005 from both PDFs: **88 flagged lines / 154 pairs → 12
  lines / 12 pairs**, matching an independent comparison of the two documents exactly.
- Consequence worth knowing: orders that were falsely dirty can now auto-close
  (`autoReconcileIfClean`), which is the intended behaviour.

## Per-box discrepancies — which BOX, not just which shoe
`getPoBoxDiffs(poId)` → `box_diffs` on `GET /api/po/reconciliation`, rendered as the
**By box** card on the Reconciliation screen (above the "what we received" evidence).
The order-level table says "one Dunk is missing"; this says **box 11**, which is the
difference between a message to the supplier and someone walking to a shelf.
- Expected = `po_lines` per label. Received = `getPoReceivedBoxes` (already loaded by
  that screen), whose boxes carry the **label's** number once their tracking matched —
  that resolved number is what ties the two halves together.
- **Same canonical matching as the order-level table** (`rcCodes` + `rcSizeNum`, one
  code-group map for the whole order), so a dual style code or a `7.5W` never reads as
  a missing pair here either.
- **A label that hasn't been received is NOT listed as a pile of missing pairs** — it's
  shown as "still to arrive, not counted as short". Reading an undelivered box as a
  shortage is how a half-delivered order gets chased as a loss.
  **Split by the carrier's word** (each diff carries `label_status` + `tracking_number`):
  a label UPS shows `delivered` reads "Delivered by the carrier, not received against this
  order yet … find the box, or link its shipment"; only the rest say "Still to arrive"
  (same split on the PDF). PO-100107 box 6 sat as "still to arrive" two days after UPS
  delivered it — it had been scanned in as its own shipment without the order picked.
- **Removed / moved labels** (`removed_boxes` on the same response): read back from the
  order's own `po/label-remove` / `po/label-move` system notes by
  `src/lib/poRemovedBoxes.js` (`getPoLabelChangeNotes` — its own query, the thread the
  screen loads stops at 50). Shown at the foot of the By box card: "Box 14 (1Z…) removed
  from the order, with its 6 declared lines by Esteban Gonzalez (supplier) · 10/29, 7:10 PM
  EST — not counted as short." Skipped: a draft tidy-up (no tracking #, no lines) and a
  number that a live label uses again. A gap in the box numbers otherwise reads as a lost box.
- Only the boxes that DIFFER are listed; the clean ones collapse to one line ("Matching
  exactly: box 1, 2, 4…"). On PO-100005 that's 7 boxes to look at instead of 18.
- **Per-box manifests only.** A whole-order list has no per-box expectation, and
  inventing one would be us making up a claim the supplier never made (same rule as the
  received PDF, which states only what we counted per box). Returns `[]` for scope `po`.
- e2e: `po-box-diffs.spec.js` — dual code + W-suffix must match, an undeclared pair
  shows against its box, an unshipped label is outstanding rather than short.
- **Every PO report downloads as PDF *or* CSV** — a `PDF | CSV` picker on
  `ManifestPrint` governs all four (per box, whole order, what we received,
  discrepancies). `src/lib/manifestCsv.js` is the spreadsheet half of `manifestPdf.js`
  and is fed the **same input object**, so a CSV can never disagree with the PDF of the
  same report. One row per line with the box repeated on every row — a CSV with heading
  rows can't be sorted or filtered, which is the only reason to want one. The
  discrepancy CSV keeps a row per clean box (`no difference`) and per unreceived label
  (`not received yet`) for the same reason the PDF names them. The choice is remembered
  per device (`prefs.reportFormat`): the person who files signed paper and the person
  who lives in a spreadsheet shouldn't flip each other's default. An empty report says
  so instead of downloading a header row. e2e: `po-report-format.spec.js`.
- **Downloadable as a PDF**: `buildManifestPdf({ mode: 'discrepancies', boxDiffs })` →
  the **"Discrepancies by box"** button on `ManifestPrint` (Reconciliation screen). It
  prints ONLY the boxes that differ — the sheet is meant to be carried into the
  warehouse, so what is already settled compresses to one line ("Checked and correct:
  box 1, 2, 4…"). That line is not decoration: a discrepancy sheet listing only problems
  can't be told apart from one nobody produced. Unreceived labels get their own line
  ("still to arrive, not counted as short"). Short rows print red, extras amber.
  The button only appears when a received box actually differs. PO-100005's sheet is
  **2 pages** (7 boxes) against 38 for the full received PDF.

## Manifest PDFs — continuation pages carry a one-line header
A table spilling to a new page used to reprint the **whole** page header: supplier
block, ship-to box and every tracking number on the order. On an 18-box order that
made the reconciliation 20 pages, mostly the same 18 tracking numbers over and over.
`drawContinuedHeader` replaces it with one line — business · PO · title · "continued" —
and the **table head repeats** instead. PO-100005's received sheet went **38 pages →
24** (its reconciliation section, 20 → 6). Applies to every paginating table: per-box,
whole-order, received and reconciliation.

## Supplier non-compliance — on-behalf manifest entry + no-manifest receiving
Two escape hatches for when a supplier won't use the scan-out portal:

- **Option 1 — supplier hands over a manual list → PH enters it on their behalf.**
  `scan`/`line` now accept **`ph_team`** (not just `supplier`); admin/superadmin auto-allowed.
  A supplier is still scoped to their own POs, but PH/admin may fill **any** PO the team
  owns (only while it's `draft` + label `pending`, the same window a supplier scan uses).
  Every write stamps `po_lines.entered_by` (the staff user's id) + `entered_on_behalf=true`.
  **Attribution is dual-visibility:** `getPoFull` joins `entered_by_name`; `po/get` **strips
  `entered_by`/`entered_by_name` from a supplier's response** (keeps `entered_on_behalf`),
  so the **supplier sees only "{business}'s Staff"** while **warehouse/PH see the real
  person**. Business name = `app_settings.business_display_name` (default `Stickballman12 LLC`),
  returned as `businessName` on `po/get` and via `getBusinessName()`. If a supplier later edits
  a PH-entered line, `onBehalf` becomes false and `entered_by` clears (they take ownership).
  Env admin/superadmin have a non-numeric `uid`, so their writes set the flag but leave
  `entered_by` NULL (no real `users` row to reference).
  **UI:** the shared **`src/components/PoScanModal.jsx`** (extracted from `SupplierApp` — exports
  `PoScanModal` + `PoLineRow` + `PoLineHeader`, used by both sides) is opened from **`PoOverview`**
  per draft/pending label ("Add items on their behalf"), which also renders each line's internal
  attribution. `SupplierApp` shows "Entered for you by {business}'s Staff" on flagged lines.
  **Staff can EDIT and REMOVE lines too, not only add them** (2026-08-15). `PoOverview` renders the
  same editable `PoLineRow` the supplier portal uses — size, qty, cost, tip, and a remove ✕ — on
  per-label *and* whole-order lines. A manifest typed off a WhatsApp message gets a size or a qty
  wrong, or carries a pair the supplier later says isn't in the box; being able to add a line but
  never fix or drop one left deleting the whole order as the only correction. The client gate
  (`canEditLines`) mirrors the server's `manifestEditBlock(onBehalf)` exactly: open until the
  order's count is FROZEN (`reconciled`/`closed`; a replacement label until `closed`) — where the
  parcel is doesn't bind staff. **A removal goes through a confirm dialog on the staff side only**:
  here the row is somebody else's declaration, often for a box that has already shipped, and
  dropping it changes what the order is owed. The supplier's own portal keeps the immediate ✕ —
  they're fixing their own scan with the box open in front of them. No new endpoint: `po/line`
  with `qty: 0` has always been the removal.

- **Option 2 — no list at all → warehouse receives blind.** Already works (receive against a
  `draft`/`shipped` PO, scan the actual items). `getPoReconciliation` now sets
  **`summary.no_manifest`** (received PO with 0 expected units + >0 received). `Reconciliation.jsx`
  then shows a **"No manifest provided — received blind"** banner, labels every row **"Received"**
  instead of "Not on PO", and the copy-report says so — no wall of phantom overages.

- **Option 3 (Path C) — supplier gives ONE list for the whole purchase, not per box.** PH enters it
  against the **PO itself** (a `po_lines` row with **`po_box_id` NULL**), not a label —
  `POST /api/po/scan-order` (ph_team, always on-behalf; since 2026-11-12 also the supplier on their own draft — "The supplier's whole-order list") via `addPoOrderScan` (conflict target =
  partial unique index `(po_id, sku, size) WHERE po_box_id IS NULL`), which flips
  **`purchase_orders.manifest_scope` `box`→`po`** (`setPoManifestScope`). **A PO is one scope
  or the other** — `scan-order` 409s if the PO already has per-box lines (`poHasBoxLines`), and the
  per-box `scan` 409s if `manifest_scope='po'`. **Reconciliation branches on scope:** `'po'` counts
  the **entire** manifest order-wide (no shipped-label filter — the lines have no label); `'box'`
  keeps the shipped-labels-only filter. **Receiving is unchanged — still per box, exactly like a
  blind receive** (the manifest just isn't per-box, so there's no per-label checklist). `updatePoLine`
  branches its size-merge sibling lookup for null-box lines (match within the PO, not the label).
  **Enterable while the PO is `draft` OR `receiving`** — not draft-only. The whole premise of
  Path C is a supplier who doesn't use the portal, so their list routinely arrives *after*
  the boxes: draft-only meant a list that turned up an hour late could never be entered at
  all, and the order reconciled "received blind" with every pair reading as an overage.
  These lines only feed `expected`; the warehouse's count is recorded independently, so a
  late manifest can't rewrite what was received.
  **UI:** shared `PoScanModal` gains an order mode (`po` prop instead of `box`) → `api.poScanOrder`;
  `PoOverview` shows a **"Whole-order manifest"** block with an **"Add whole-order manifest"** button
  (draft PO, no per-box lines) + internal attribution; `SupplierApp` shows a read-only **"Order
  manifest"** card with the "…'s Staff" note. **Schema-touch: `po_box_id` nullable + `manifest_scope`
  + partial index → run `db:setup`.**

## The order's chip says where the ORDER is, not what `status` says
`purchase_orders.status` only ever advances as far as `receiving` on its own, and an order
received with nothing declared **never auto-reconciles** (`maybeAutoReconcile` bails on
`no_manifest` / `expected_units === 0` — that call belongs to a person). So PO-100003 sat
reading **"Receiving"** with all nine labels delivered and 54 pairs counted, contradicting
the line right underneath it. The same bug one stage earlier: a `draft` order whose labels
had all shipped read **"Filling"**, as if the supplier were still packing.

`poChipOf` (PoOverview) derives the chip from the label counts the list already returns:
every label delivered → **"Delivered · to reconcile"** (or "All delivered" with nothing
received yet); else `receiving` → Receiving; else any label shipped → Shipped; else the raw
status. `SupplierApp` has the mirror of it (**"On its way to us"**, "2 of 3 shipped"),
derived from the labels on the detail and from `shipped_count`/`box_count` on the list —
a supplier must never be told their order is "Filling" when the boxes are with the courier.
The chip is a **statement about reality, not a workflow state**; the reconciliation queue
(`poChip` in `Reconciliation.jsx`) still owns what happens next.

## The PO screen's layout (PoOverview → PoDetail, + SupplierApp)
**The supplier portal has a home now (2026-08-26).** `SupplierApp` used to land straight
on the shipment list; it now opens a two-card chooser — **Purchase Orders** and **Payout
Calculator** — with its own router (`/orders`, `/payout`, anything else = home) so a
refresh or a shared link comes back to the right screen. The shipment list and its
detail are unchanged apart from a **← Home** in the top bar. See
`payout-calculator.md` for what the supplier does and doesn't get on the calculator.

**An order opens on its own page (2026-08-21).** `PoOverview` is now just the list: tapping an
order sets `?po=<id>` and renders `PoDetail.jsx` full-screen, with **← All purchase orders**
back to the list. It used to unfold inside the list row, and on a nine-label order (PO-100005)
that buried the order's own details under the first label and ran every box together. The
deep link is unchanged, so a shared `/ph/po-status?po=123` still lands on the order.
- **Filter the list by supplier and/or purchase date (2026-08-25).** Above the list: a
  supplier select (built from the suppliers actually on the orders, not a hard-coded list)
  and a **Purchased from / to** date range, all three combining (AND, not OR) with a
  **Clear** button and a "Showing X of Y orders" count. They ride in the URL
  (`?supplier=&from=&to=`) like `?po=`, so a refresh or a shared link keeps the view.
  - Filtering happens **in the browser**, over the orders `po/list` already returned in one
    go — no endpoint or query change.
  - **The date a filter means** is `date_of_purchase` (what PH typed on the form) and, only
    when that was left blank, the EST day the order was opened (`created_at` through
    `estDate`). Reading `created_at` in UTC would file an order opened at 9pm EST under the
    next day. Both ends of the range are inclusive.
  - The row now also prints the **supplier name and that date** — a filtered list has to show
    the fact each row was matched by. Guarded by `e2e/po-list-filters.spec.js`.
- The page reads: **order card** (who it's from, where it is, declared vs received, the
  order-level actions + Edit details + labels PDF + "Received into") → whole-order manifest →
  manifest-PDF import → **Labels (N)** with + Add label → **one card per label** → the
  unmatched-units note → the danger zone.
- `PoDetail` rebuilds the list's chip counts (`box_count`/`shipped_count`/`delivered_count`/
  `received_units`) from the labels it already has, because `po/get` returns the raw order row
  — without that the page would say "Filling" under a set of delivered labels, the exact
  contradiction `poChipOf` exists to end. That function now lives in `src/lib/postatus.js`
  with the box-status labels, shared by both screens so they can't drift.
- Reworked 2026-08-15 — the detail had grown into one long column of text and controls.
- **A label is a card**, not a hairline separator: `.po-lbl` is a real card (was `.po-ov-label`),
  so an order with four labels reads as four things.
- **A manifest is a table, once you have room for one.** `PoLineRow` renders every control as a
  labelled cell; at **≥720px** the per-row labels give way to a single `PoLineHeader`
  (ITEM · SIZE · QTY · COST EA · TIP EA) and the rows snap to shared columns, with the SKU under
  the product name. Below 720px each cell keeps its own label and the rows stack — six controls
  never fit across a phone. **Both sides use it**, so a supplier on a laptop gets the same table;
  if you add `PoLineRow` anywhere new, render `PoLineHeader` above it or the columns lose their
  headings on desktop.
- **Remove (✕) sits on the item's line**, top-right, not trailing the tip field — it deletes the
  whole item, and the flex wrap used to park it under "Tip ea" where it pointed at the wrong thing.
- **The label header no longer repeats itself**: the carrier shows once (again only if tracking
  reports a *different* one than the label claims), and 17TRACK's checkpoint text is suppressed
  when it merely restates the status — that's what produced "UPS · Delivered / Delivered, DELIVERED".

## Receiving a whole-order (Path C) PO, and our own per-box count
Receiving is per box on a Path C order exactly as it is on any other — the manifest just
isn't broken out per label, so there's no per-label checklist to tick.

- **The receiving screen knows the difference.** `ManifestChecklist` takes `wholeOrder`
  (from `po.manifest_scope`) plus `orderSkus` (the SKUs on the order-level list). Without
  it, every label showed "This label had no expected items", the progress read
  **"0 of 0 checked"**, and **every pair the warehouse scanned was chipped "Overage · not
  on PO"** — for the entire job, on stock that *was* on the supplier's list. Now the header
  reads "Box N · contents — X counted", the button is "+ Add item" (not "+ Add
  unexpected"), a banner says the order was manifested as one whole-order list, and a SKU
  on that list is chipped **"On the order list"**. A SKU that genuinely isn't still reads
  "Overage · not on PO" — that distinction is the whole point.
- **A received box is identified by its TRACKING NUMBER, not by the number someone typed**
  (2026-08-15). PO-100003 shipped nine labels; eight boxes were received one day and label
  6's box the next, where `+ Add box`'s `max+1` filed it as **"box 10"** — so the evidence
  sheet read 1,2,3,4,5,7,8,9,10 against an order that only ever had nine labels. The number
  a person picks while unpacking is a guess; the tracking number on the carton is not.
  `getPoReceivedBoxes` now matches each `batch_boxes` row to a `po_boxes` label on
  normalised tracking and reports **that** label's number, sorting by it, so the list (and
  the "What we received" PDF, which reads the same field) lines up with the labels the
  supplier printed. `recorded_box_number` carries what was typed **only when it differs** —
  the Reconciliation row then says "matched to this label by tracking; recorded while
  unpacking as box 10", so this can never read as us quietly renumbering their box. No
  tracking, or one that matches nothing, keeps the warehouse's own number
  (`matched_label: false`). This is a READ-side correction: it fixes every order already in
  the database, including ones received before the fix. The stored `batch_boxes.box_number`
  is corrected separately, by hand, with the ✎ on the Batch page (`docs/context/receiving.md`).
- **`getPoReceivedBoxes(poId)` = what WE counted, box by box.** Built from `items.box_id`
  (receiving already sets it per box) across **every** batch linked to the PO. Units with a
  NULL `box_id` — a single-box or pre-multi-box receive never set one — come back as a
  box-less group rather than vanishing, so the totals still add up. Served on
  `po/reconciliation` as `received_boxes`.
## Where a pair came from (2026-08-28)
`provenanceForVins(vins)` + `provenanceOf(row)` in `api/_lib/db.js`; rendered by the shared
`<Provenance>` (`components/common.jsx`). Served on **`items/lookup`** (the pair detail) and
**`items/history`** (the PH grid's History), and shown on the **Batch page** for the whole
shipment. E2E: `e2e/po-provenance.spec.js`.

Three things people chase a pair by, none of which its history could answer: **which batch,
which parcel, which purchase order** — or plainly that there **isn't** one. All **derived**,
so it is true for stock received long before this existed; no backfill.

⚠️ **The tracking number is the pair's OWN BOX first, and only then its batch.** The
ordinary receive keeps tracking on the batch and leaves `items.box_id` NULL, while a
multi-box batch has a different number per box — reading the batch's number for a boxed
pair names the **wrong parcel**. The same rule as everywhere else here: a parcel is
identified by its tracking number, which is also how the pair is matched to the order's
**label number**.

**"Not received against a purchase order" is said outright**, never left as a blank — a
blank reads as "not loaded" just as easily as "none", and this is the question the block
exists to answer.

### How it was linked, recorded from now on
`batches.po_link_source` (`'receiving'` | `'linked'`), `po_linked_at`, `po_linked_by`
(**needs `db:setup`**). `po_id` says only *that* a batch belongs to an order; **"received
straight against it" and "attached afterwards once someone noticed" are different facts**
when tracing a pair. `createOpenBatch` stamps `'receiving'` when it is given a `poId`;
`linkBatchToPo` stamps `'linked'` with who and when; `unlinkBatchFromPo` clears all three,
or the batch would keep telling a pair's history it came in against an order it no longer
belongs to. **Older links keep NULL and are reported as "not recorded"** — saying either
answer for them would be inventing the thing someone came to check.

The PH grid's History covers a whole size line, so provenance there is **per VIN, grouped
by identical story**: two pairs on one line can genuinely have arrived in different parcels
on different orders, and one line at the top would be a claim about both.

- ⚠️ **A box-less unit still belongs to a label, when its BATCH carries that label's
  tracking number** (2026-08-28). Reported from PO-100010: box 2 read *"0 units · opened,
  nothing in it"* while its thirteen pairs sat below under *"Not recorded against a box"*.
  Box 2's parcel had been received on its own — the ordinary single-box receive, which keeps
  the tracking on the **batch** and leaves `items.box_id` NULL — while the multi-box batch
  for the rest of the order held an empty `pending` placeholder row for the same number. The
  function built its rows from `batch_boxes` alone, so it made **two wrong statements about
  one parcel**: the box looked empty and its pairs looked unattributable. It also fed
  `getPoBoxDiffs`, which reported that label **short by everything in it** — on a shipment
  where all 52 pairs had arrived (`expected 13 · received 0 · 3 discrepancies`, now
  `13 · 13 · none`).
  Box-less units are now grouped by their batch, and a batch whose tracking number matches
  a label is folded into that label's row — merging with the placeholder box row if
  receiving made one, and flipping it to `received`, since a row still saying "pending"
  would contradict the pairs now listed under it. **Only units whose batch matches no
  label stay unattributed**, which is the honest answer for a batch linked without a
  tracking number; nothing is guessed onto a label. Same rule the rest of this function
  already stated — *a parcel is identified by its tracking number* — finally applied to the
  loose half. A READ-side correction, so every order already in the database is fixed.
  Guarded by `e2e/po-received-loose-box.spec.js`.
- **"What we received" (PDF, `mode: 'received'`).** One page per box we opened, with that
  box's tracking number and what came out of it, then **one** reconciliation page: their
  list vs our count, per SKU+size, with a plain-word verdict ("Match", "Short 1",
  "Not on their list") and totals. This is the sheet you send a supplier when a shipment is
  short. Deliberately **not** expected-vs-received *per box*: on a whole-order manifest
  there is no per-box expectation, and inventing one would be us fabricating a claim the
  supplier never made. Per box we state only what we counted; the comparison happens once,
  at the order level, where their list actually lives. Offered on `Reconciliation` next to
  the supplier's manifest, and it's the one printable that **is** offered on a blind
  receipt — there's no manifest to print, but our count is the only record of the shipment.
- **Each label card on `PoOverview` shows both numbers** (2026-08-14): `N declared`
  (`po_lines` for that label — 0 on a whole-order or blind order, legitimately) and, beside
  it, `N received` — what the warehouse counted into that label's box. A card reading a bare
  "0 units" over a box with twelve pairs already scanned out of it reads as *this box is
  empty*, which is the opposite of the truth; it's the same fix the PO list got ("0 declared
  · 48 received"). `getPoFull` computes `boxes[].received_units` by joining on the
  **tracking number** — `batch_boxes` has no `po_box_id`, so that string is the only thing
  tying a received box to a label (`getPoLinkPreview` matches the same way), plus a second
  arm for items with a NULL `box_id` in a batch whose own tracking matches. Units the
  warehouse recorded under no matching tracking are named under the labels ("N received
  units … aren't counted against any label above"), never silently dropped from the
  arithmetic. **Staff-only**: `hideReceivedUnits` strips the field on every response a
  supplier can reach (`po/get`, `ship`, `close-box`, `reopen-box`, `track-refresh`) — they
  must not read our count before the reconciliation is settled with them.
- **Known friction:** `listOpenPos` (the Receiving "Open shipments" picker) lists only
  `shipped`/`receiving` POs. A supplier who never touches the portal leaves the PO `draft`,
  so it is NOT in that list — the warehouse pulls it up by **scanning a label** or typing
  the PO code (`po/lookup` has no status filter). That's the intended flow, but it means
  the picker looks empty for exactly these suppliers.

## What the shipment cost the supplier (cost + tip, both per pair per size)
> **2026-09-29: `unit_cost` is the SHELF price.** Labelled "Shelf price ea" on every shoes
> order (empty-box orders keep "Cost ea"); receiving runs it through the supplier's cost
> preset into the landed `items.cost` — see `payout-calculator.md` → "Where the cost comes from".

- **Both are per pair, on the line** — `po_lines.unit_cost` (the column pre-dated any UI)
  and `po_lines.tip`. A `po_line` is one **SKU + SIZE**, so both are *per size*: the same
  shoe can cost, and be tipped, differently in a 9 than in an 11. The tip is kept as its
  own column rather than folded into the cost so the two stay separately reportable.
  **Schema-touch: `po_lines.tip` → run `db:setup`.**
- **Entered in two places, both optional.** **Cost** and **Tip** boxes sit on each size row
  of the `PoScanModal` draft, and again as **"Cost ea" / "Tip ea"** on each `PoLineRow`
  afterwards. A newly added size row **inherits the money typed on the previous row**,
  because the common case is still a run of sizes bought at one price — type it once,
  change only the size that differs. Both ride the existing endpoints (`po/scan`,
  `po/scan-order`, `po/line`), so the edit window is exactly the manifest's
  (`manifestEditBlock`) — a closed label is reopened to correct a number, same as any
  other fix.
- **Blank is not zero, anywhere.** An emptied cost or tip writes **NULL** ("never
  declared"), not `0.00` ("this was free") — different claims, and the totals treat them
  differently: pairs with nothing declared are excluded from the subtotal and **counted out
  loud** ("3 pairs with nothing entered"), so a partial total is never passed off as the
  whole number. `api/_lib/po-manifest.js` → **`parseMoney`** is the one parser for both
  fields and keeps the three outcomes distinct (`undefined` = not sent, `null` = clear,
  `NaN` = unusable); **`money()`** is the scan-time variant that ignores junk rather than
  failing a scan, while `po/line` rejects it — there the edit *is* the request. Two write
  paths protect declared money: `addPoScan`'s upsert `COALESCE`s both fields so a re-scan
  carrying none can't wipe them, and a **size-change merge keeps both** (the edited line's,
  else the sibling's).
- **Where it shows.** Supplier: `Cost $X + tips $Y = $Z` per box, on the card and in the
  close-box review. PH: read-only on `PoOverview` — per line (`$95.00 ea · tip $10.00 ea`)
  and the same per-box total, the only place staff can see what a supplier declared.

## Tracking pushes (17TRACK webhook) — works for the non-compliant paths too
For the pushes to actually fire when a supplier never uses the portal:
- **Register at PO creation.** `create.js` calls `registerTracking()` on the labels' numbers right
  after `createPo` (best-effort, no-ops without `TRACKING_API_KEY`) — not only at `po/ship` (which
  non-compliant suppliers never hit). Registration is what makes 17TRACK watch the box + push.
  **Consumes 1 quota/number** at register time.
- **Webhook auth = the `?secret=` on the configured URL.** 17TRACK posts to the EXACT URL set in its
  dashboard (`api.17track.net/admin/settings` — dashboard-only, no API to set it), query string
  included, so configure `https://<host>/api/po/tracking-webhook?secret=<TRACKING_WEBHOOK_SECRET>`.
  17TRACK also sends a `sign` header (SHA256 of body + API key) we could additionally verify later.
- **`pre_transit` box status** (schema: added to the `po_boxes` status CHECK). `mapBoxStatus` maps
  17TRACK **`InfoReceived` → `pre_transit`** ("label made, still with the supplier"), distinct from
  `in_transit` ("courier has it"). UI shows it as a slate "With supplier · label made" chip.
  `setPoBoxTracking` is now **forward-only** (rank pending<packed<pre_transit<shipped<in_transit<
  delivered) so a late lower push never moves a box backwards. **Schema-touch: run `db:setup`.**
- **Google Sheets mirror** (optional): `forwardTrackingToSheet` (env `GOOGLE_SHEETS_TRACKING_URL`)
  posts every update to a Google Apps Script Web App from BOTH the webhook and `track-refresh`
  (best-effort, env-gated). Setup + Apps Script in `docs/google-sheets-tracking.md`.
  **The env var takes a comma-separated LIST** (`sheetsTrackingUrls`) — each sheet is posted
  independently with its own timeout, so one slow/broken sheet can't starve the others, and a
  failure is logged with a short tail of the deployment ID (`[tracking sheet] …abcXYZ failed:`).
  It was a single slot until 2026-08-17, so adding a sheet meant silently killing the old one.
  Both callers fire-and-forget, which is why the function logs rather than throws.
  **Each sheet gets 30 s** (was 6 s until 2026-10-28): an Apps Script `/exec` routinely takes
  8–9 s, so at 6 s about half the updates were logged `… failed: This operation was aborted`
  (`e2e/tracking-sheet-forward.spec.js`). A sheet answering `{"ok":false,"error":"…SpreadsheetApp.getActive…"}`
  is the script's own permissions: its `appsscript.json` `oauthScopes` must include
  `…/auth/spreadsheets`, then run once, Allow, and redeploy (found 2026-10-28).
- **Sub-status** — 17TRACK's `latest_status` carries `{ status, sub_status, sub_status_descr }`.
  `status` is the coarse stage we map onto `po_boxes.status` and it's too blunt to act on:
  "Exception" doesn't say whether customs is holding the parcel or the courier already sent it
  back. `parseTrackEntry` now pulls `sub_status`/`sub_status_descr` (tolerating the older
  payloads where `latest_status` is a bare string) into **`po_boxes.tracking_sub_status` +
  `tracking_sub_status_descr`**.
  - **Not COALESCEd like the other fields.** Sub-status describes the CURRENT state, so it's
    written whenever a push carries a status — including to NULL. COALESCE would leave
    "Held — security" pinned to a box that has since cleared customs and is moving fine. A push
    with no status at all (a bare checkpoint) leaves both columns alone.
  - **`src/lib/trackstatus.js`** is the shared vocabulary (imported by the API *and* the UI, same
    as `carriers.js`): `subStatusLabel()` turns `Exception_Returning` into "Being returned to
    sender" and de-camel-cases anything unmapped so a new 17TRACK code still reads as words;
    `subStatusTone()` returns **bad** (stuck / returning / lost / failed delivery), **warn**
    (customs, delayed) or **info**. Shown as a toned chip on the supplier portal and PoOverview.
  - **The Sheets payload gained four keys** — `subStatus` (raw, for filtering/pivots),
    `subStatusLabel` (readable), `subStatusDetail` (17TRACK's own text) and `needsAction`
    (boolean). **The Apps Script must be updated to write the new columns** or they're silently
    dropped — the existing columns are unaffected either way.
  - **Schema-touch: `po_boxes.tracking_sub_status` + `_descr` → run `db:setup`.**

## Manifest PDF (printable packing slip)
`src/components/ManifestPrint.jsx` renders **"Manifest PDF: [Per box] [Whole order]"** and
`src/lib/manifestPdf.js` builds it (Letter-size document pages, jsPDF lazy-loaded; the
component downloads the blob rather than printing it inline). Two shapes: **`perbox`** = one
page per shipping label, carrying that label's tracking # + carrier and its expected items;
**`whole`** = one table for the entire order with every tracking number in the header.

**Whole-order (Path C) lines are order-level, not box-level, and `perbox` must not drop
them.** Those lines carry `po_box_id = NULL`, so a strict box match excludes every one of
them; the per-box PDF appends **a final "Whole order — not broken out by box" page** with
the full list, and a box page with no lines of its own says so ("the full item list is on
the last page") instead of "No items recorded for this box". Before this, a warehouse that
linked a Path-C PO in Receiving and hit **Per box** — the sheet the banner tells them to
carry to the pallet — got nothing but empty pages. Two related rules in `linesForBox`:
box ids are compared as **null-or-number** (`Number(null)` is `0`, which used to make every
order-level line "match" a null/0-id box), and **replacement labels** are excluded from the
"Box N of M" count and titled *Replacement shipment* (they're the warehouse's reship, not
the supplier's packing job). Everything the PDF draws is **plain ASCII** — jsPDF's built-in
Helvetica silently drops em-dashes, which is why "Tag / Code —" printed as a blank cell.

**WHOSE list it is — `src/lib/manifestSource.js`.** The order counts `po_lines` the same
whoever wrote them, so a manifest PH entered on the supplier's behalf is used exactly like
one the supplier scanned. What changes is what the warehouse is *told*, because the two are
not equally trustworthy: a supplier's scan is their own declaration and a shortage against
it is theirs to answer for, while a list PH typed from a photo or a chat message is **our
transcription of their claim** — a mismatch there is as likely to be our typo as a missing
pair. `manifestSource(lines)` answers it in one place, keyed on `entered_on_behalf`:
`none` (nothing declared — receiving blind) · `supplier` · `staff` · `mixed`. Kind is
decided on **line counts, not units**, or an all-zero manifest reads as no manifest.
Two renderings, and both matter: `manifestSourceNote()` for the **Receiving PO banner**
(`.po-manifest-src`, amber for staff-entered, red for none) and `manifestSourceStamp()`
for a boxed line in the **printed sheet's header** — the sheet is what gets carried to the
pallet, so a caveat that lives only on the screen it was printed from is a caveat nobody
reads. Both are **silent for a supplier-scanned manifest**: that's the expected answer, and
a banner that fires on every order stops being read. The stamp is computed **per label** on
`perbox` (a mixed order can have box 1 scanned and box 2 typed) and order-level on `whole`,
and it **never prints the staff name** — the paper outlives the question, and a supplier's
own copy has that name stripped by `api/po/get.js` anyway.

**SHIP TO block.** Every page carries the address the boxes are sent to, boxed under the
meta grid — a page separated from the stack still has to be routable. It comes from
`app_settings` (`ship_to_name` / `_street` / `_city` / `_state` / `_zip` / `_phone` /
`_email`) via **`getShipTo()`**, whose **defaults are the live address**, so it prints
correctly with nothing configured; **`po/get` returns `shipTo`** so the PDF and the
supplier portal both get it from a fetch they already make. A *missing* key falls back to
the default but an explicitly **blank saved value stays blank** — otherwise clearing a line
you don't want would undo itself on every read. Admin edits it in **Settings → Shipping
address** (`POST /api/settings { shipTo }`, admin-only; name/street/city/state/ZIP are
required — a name over a blank address is worse than no block at all). The supplier portal
shows the same address as a card, and only while a label is still `pending`/`packed` —
keyed on the LABELS, not `po.status`, since an order can be part-received while one box is
still being filled.

**Money never prints on the manifest.** Costs and tips are on-screen only. The sheet is a
packing slip that travels taped to a box through a courier's hands; what the supplier paid
is nobody's business along that route.

**A third shape: ONE box.** `buildManifestPdf({ mode: 'perbox', boxId })` renders just that
label's page — the sheet the SUPPLIER tapes to the box they've packed. The `Box N of M`
denominator still counts every supplier label on the order, so a loose single sheet still
says which box of the shipment it is. Path C order-level lines still get their back page
(the box page points at it), so a single-box print of a whole-order manifest isn't empty.
`ManifestPrint` takes `boxId`/`boxNumber` and collapses to one button; the file is named
`manifest-<po_code>-box-<n>.pdf`.

**The supplier's pack-out loop:** scan items in → **Review & close box** (`pending → packed`)
→ the close puts a **"Label N is closed"** step in front of them — *print the manifest
(Letter) → attach it to the box → seal it* — with the print button right there. Closing is
the only moment the sheet is guaranteed to match the contents, which is why the step is
attached to it rather than left to be remembered; the modal says so, because **reopening the
label to edit invalidates a printed sheet**. A packed box also carries a standalone **Print
manifest** button (reprints — torn, soaked, or printed before a late edit) and a shipped one
keeps **Print manifest copy** as a record of what went out. Replacement labels don't get it:
the warehouse raised those, the supplier never packed them.

**Available on four surfaces, one component:**
- **PH** — `PoOverview` (`/ph/po-status`), per expanded PO.
- **Warehouse** — `Reconciliation` (`/reconcile`) detail header, and the **Receiving PO
  banner** (Step 1, once a PO is linked) so the sheet can be printed *before* unpacking and
  pairs ticked off on paper.
- **Supplier** — `SupplierApp`, per box, single-box mode (see the pack-out loop above).
  `po/get` already allows the `supplier` role (scoped to their own POs) and returns
  `businessName`, so the letterhead is right with no new endpoint.

**It re-fetches `po/get` on every click** — no caching — rather than using a `detail` the
caller already holds. `po/get` is the only endpoint returning **`businessName`** (the PDF
letterhead) — `po/open` and `po/lookup` omit it, so Receiving's copy would print a generic
header; the caller's lines can also be stale after an on-behalf manifest edit; and the
component stays mounted across `poId` changes (Reconciliation drives the open PO off a
query param), so a per-mount cache could hand back the *previous* PO's manifest. One code
path, callers pass only an id. Cost is one request per print, on an explicit user action.

Hidden on a **blind receipt** in Reconciliation (`summary.no_manifest`): there is nothing to
print, and an empty slip reads as "the supplier declared nothing" rather than "nobody ever
entered a manifest". `po/get` is `requireRole(['ph_team','warehouse','supplier'])` (admin
auto), so no server change was needed to open this to the warehouse.

## Prices on the manifest reports (2026-08-27)
`po_lines.unit_cost` and `tip` are per pair **per size** and the supplier types them
while building the manifest — but every way of reading them back showed name / SKU /
size / qty and no money at all. A supplier could see one rollup per label
(`Cost $X + tips $Y`) and never the lines that produced it. Asked for by a supplier:
*"is there anyway I can pull up the individual prices for each of these shoes that I
typed out while making the manifest?"*

- **On screen** (`SupplierApp.jsx` `lineMoney`): each read-only manifest line — on a
  closed/shipped label and in the close-box review modal — now carries
  `$88.50 + $5.00 tip per pair · $187.00`. A line with nothing entered renders
  **"no cost entered"**, never `$0.00`: blank is not zero here (`costs.md`), and a
  total that quietly skipped lines reads as complete.
- **CSV** (`manifestCsv.js`): a **Prices** checkbox adds `Cost per pair` /
  `Tip per pair` / `Line total`. They go on the **END** of the row so an existing
  sheet's columns keep their positions — a saved formula or pivot pointing at column D
  still works. Blank cells stay empty so `SUM()` stays honest.
- **PDF** (`manifestPdf.js`): the same three columns via `itemCols(prices)`, plus a
  totals block — Cost, Tips, **TOTAL DECLARED** — and, when any line was skipped,
  *"N lines with no cost or tip entered — not counted in the total"*.
- **The taped sheet is protected.** The supplier's one-box manifest is printed and
  attached inside the parcel, so it does NOT get the remembered checkbox — a toggle
  left on would silently print their cost stack onto a sheet that ships. It gets a
  **separate "With my prices" button** that never changes what the packing sheet does.
- `received` and `discrepancies` stay unpriced whatever the caller asks: they are OUR
  count of what came out of the box, not what the supplier declared.
- The `prices` choice is remembered per device (`prefs.manifestPrices`), like the
  PDF/CSV format.

## Find an order by the number on the parcel (2026-08-27)
A tracking number is what a person actually has in hand when they go looking — it is on
the box, in the courier's email, in the supplier's message — and it was the one
identifier none of the PO lists could search by.

- `tracking_numbers` (an aggregate of the order's labels) is now returned by **all four**
  list queries: `listPos` (both the staff and supplier branches), `listReconcilePos` and
  `listArchivedPos`, so the archived tab is searchable too.
- `poMatchesSearch` / `trackKey` (`src/lib/postatus.js`) match **loosely on purpose**,
  because of how the number arrives: **substring** (people quote the last 4–6 digits far
  more often than the whole string), **punctuation and spaces stripped** (a number pasted
  from an email is `1Z 999 AA1 01 2345 6784`; a scanner types it clean — one number), and
  **PO code as well** (same box, same intent; somebody holding a printed manifest has the
  code, not the tracking number). Case-insensitive throughout.
- The search rides in the URL as `?q=`, like the other PO filters, so "the order this
  tracking number belongs to" is a link you can paste to whoever is asking.
- Reconciliation's empty state says **"It may be under Archived"** when a search finds
  nothing on Active — an old parcel's order is exactly where that will be.

### …and by everything else a person knows about it (2026-09-18)
The same box now takes what is in a person's HEAD, not only what is in their hand: the
**shoe name**, the **style code**, the **status** and the **reconciliation state**. One
box rather than a row of dropdowns — status × reconciliation × kind is a form, and this
is a search. `e2e/po-search.spec.js` pins it.

- All four list queries also return **`lines`** — one `{ sku, name, qty, upcs }` per
  style off the order's `po_lines`, qty summed over sizes, the UPCs of every size the
  manifest declared, biggest first. An order with no manifest yet has nothing to match
  a shoe against.
- **Per WORD, two kinds of match.** Codes (PO code, tracking numbers, SKUs, UPCs) go
  through `trackKey` — so `dz5485-612`, `DZ5485612` and `5485` find the same style, and
  the last four digits of a UPC work. Words (shoe names, supplier, tag, the status
  vocabulary) are lowercase substrings. The whole query is tried first as ONE code, so
  a spaced tracking number pasted from an email keeps matching as the single number it
  is.
- **Every word must land on the SAME item, or on the order as a whole (2026-09-19).**
  An item is one manifest line (name + SKU + UPCs) or one tracking number; the order's
  globals are its code, supplier, tag and status words. The first version let each word
  land *anywhere* on the order, so `nike dunk low` matched every order with a Nike
  something on one line and a Dunk on another — the user's report. Now the content
  words have to sit on one line (`nike dunk low` → *Nike Dunk Low Panda*; `panda
  DZ5485` fails because the name and the code are on different lines), while a word
  about the order still counts from anywhere, so `chicago shipped` keeps narrowing to
  shipped orders carrying the Chicagos. Word order is not enforced.
- **The status words are the chip labels, exactly as printed** (`poSearchWords`):
  `poChipOf` (*Filling · Labels requested · 2/3 shipped · Delivered · to reconcile ·
  Receiving · Reconciled · Closed*), the kind chip (*Shoes · Empty boxes*), the raw column
  value, plus **`to reconcile`** for any `receiving` order and **`received blind`** when
  `unit_count = 0 AND received_units > 0`. A person searches for what they can read on
  the screen; `draft` is not on the screen and "labels requested" is.
- **The reconciliation chip moved to `postatus.js` as `reconcileChipOf(status, rc)`**
  (the Reconciliation screen's `poChip` is now an alias) so its words — *2 discrepancies
  · Received blind · Boxes still out · Matched · ready to close · Archived* — are
  searchable wherever a row carries `rc` (the Reconciliation list; the PO list has no
  `rc`, since computing it is a `getPoReconcileState` per open order). `resolution
  open` / `resolved` come off `resolution_state`.

**Each matching row previews what the search landed on** (`PoSearchPreview.jsx`,
`poSearchHits` in `postatus.js`, `segmentsFor` in `src/lib/highlight.js`), so five
orders that all "match chicago" can be told apart without opening each. Under the
row's meta line: the manifest lines that matched (shoe name · style code · N pairs,
accent-edged, matched lines first), then the tracking number and the status word if
that is what matched — the exact characters marked with `<mark>`. When nothing INSIDE
matched (a PO code, the supplier name), the row still shows its three biggest lines —
the person is asking what is in these orders. Code highlighting runs the SAME
punctuation-blind comparison as the filter and maps the hit back onto the characters
as written, so `5485612` lights up `5485-612`; word highlighting is case-blind. One
chip per state: the raw column value ("shipped") is dropped when the chip's own label
("2/2 shipped") already carries it. Drawn only while a query is typed. Pinned by the
last two tests in `e2e/po-search.spec.js`.

## The dev server never registers with 17TRACK (2026-08-27)
Registration is a **write to a live, shared, metered account, and it is permanent**: the
number sits in the dashboard and stays on auto-tracking long after whatever created it is
gone. `e2e/po-edit.spec.js` invents numbers like `EDIT<timestamp>A`; PO creation registers
whatever it is handed; the dev server loads the real `.env`. **50 invented numbers
accumulated on the account over a week**, none of which existed in any database — test
teardown deletes the rows, and the registration outlives them.

- `vite.config.js`'s `devApi` sets **`APP_ENV=dev`** (after the `.env` load, so a stray
  value cannot claim to be production). `registerTracking` refuses to write when it sees
  it, and logs the withheld numbers loudly rather than failing silently.
- **The guard is at the chokepoint, not in the test harness** — all eleven call sites
  (`po/create`, `label-add`, `label-update`, `ship`, `resolution`, `track-refresh`,
  `tracking-register`, `track.js`) go through that one function. Blocking known test
  PREFIXES was the other option and it is fragile: the suite alone invents ten of them,
  and one day a courier issues a number that collides.
- **Fails safe both ways.** Production runs `server.mjs`, which never sets `APP_ENV`, so
  nothing changes there and the feature cannot be switched off by a missing variable.
  `TRACKING_ALLOW_DEV=1` is the deliberate local override.
- `playwright.config.js` also blanks `TRACKING_API_KEY` for the server it starts — belt
  and braces, and it documents the `reuseExistingServer` caveat.
- **Still open by design:** `npm start` locally (the production server, run deliberately,
  with real credentials) does register; and `fetchTrackInfo` (the Refresh button) still
  calls out from dev — it burns quota but leaves nothing behind.
- `scripts/cleanup-test-tracking.mjs` pages the account via `/gettracklist`, and
  `/stoptrack` + `/deletetrack`s only numbers carrying a test marker. Used once, on
  2026-08-27: **883 → 833**, 50 removed, 833 real numbers untouched.

## Asking the advisor about an order (2026-09-01)
Alex Head can analyse an order without anyone opening the Reconciliation screen:
`po_status` (by PO code **or** any tracking number on it) and `po_list` (what's open,
what needs reconciling, what we raised today, in EST). It runs **this file's own
arithmetic** — `getPoReconcileState`, `getPoBoxDiffs`, `getPoResolution` — and computes
nothing of its own, so it can't disagree with the screen.

What it adds is a `where_it_stands` line, because three innocent situations look exactly
like a shortage in the raw numbers and a model handed only rows will call all three
"short": **an unshipped label** (counted on neither side), **an intake still in
progress** (provisional), and **`no_manifest`** ("received blind", not an overage). The
notation rule above is enforced there too — `7.5` vs `7.5W` is one shoe, never a missing
pair. Suppliers get neither tool. Full detail in `docs/context/advisor.md`; tests in
`e2e/advisor-po.spec.js`.

## Note — circular FK
`batches.po_id → purchase_orders(id)` and `purchase_orders.received_batch_id → batches(id)`
form a cycle. Creation order is fine (PO → batch(po_id) → set received_batch_id). Deletion of
either row is blocked until one link is nulled — the app never deletes these, so it only
matters for manual test-data cleanup (null `received_batch_id` first).

## Phase 1 — endpoints & flow
`api/po/*` (house order: `applySecurity → requireRole → rateLimit → getJsonBody`; supplier
scoped to own POs on every one; admin/superadmin auto-allowed):
- `create` (ph_team) — PO shell + one `po_boxes` row per label.
- `suppliers` (ph_team) — approved supplier accounts for the create picker.
- `list` / `get` — ph_team/warehouse/admin see all; supplier only their own.
- `scan` (supplier) — add/increment a `po_lines` row under a label; **only** while the PO is
  `draft` and the label `pending`. Writes po tables only — never the receiving commit path.
- `line` (supplier) — edit an already-scanned line's **size and/or qty** (`{ lineId, size?, qty? }`;
  qty ≤ 0 removes it), only while the PO is `draft` and the label is `pending`. Changing the size
  into an existing SKU+size line on the same label **merges** them (`updatePoLine`, respecting the
  unique `(po_box_id, sku, size)`). Surfaced as inline size input + qty stepper + remove on each
  line of a still-filling box in `SupplierApp` (`PoLineRow`); read-only once packed/shipped.
- `close-box` (supplier) — review then close a label for shipment: `pending` → `packed`
  (needs ≥1 item). Editing (scan/line) is blocked while `packed`.
- `reopen-box` (supplier) — `packed` → `pending`, to keep editing before shipping.
- `ship` (supplier) — ship a **`packed`** label; PO flips to `shipped` only when no label is
  still `pending` or `packed` (all shipped).

**Box lifecycle:** `pending` (filling — scan items) → `packed` (reviewed & closed, ready to
ship; reopenable) → `shipped` → `in_transit`/`delivered` (tracking). The supplier `ScanModal`
mirrors the warehouse Add-Item dialog (inline continuous camera, auto-filled size
+ size chips + "+ Custom", re-scan bumps qty). "Review & close box" opens a contents review
before closing.

**Rapid scan (2026-11-04, "suppliers cannot rapid scan"; shared by the PH side):**
- The scan field and its Add button are **never disabled**. Scans **queue** and resolve one
  at a time, in order (`enqueue`). The old `disabled={busy}` dropped focus after the first
  scan, so every later gun scan went nowhere. A disabled submit button also blocks the gun's
  implicit Enter.
- The 1.2s re-read cooldown is **camera only** (`isCameraReread`). Three boxes of one size
  scanned back to back are 3 pairs. Same rule as warehouse receiving.
- **A different shoe adds the current one by itself** and opens the new one. The "Different
  shoe detected" prompt only appears when the current shoe can't be added yet (a size or
  carton missing, or an Alias style-code check open).
- After tapping a size chip or ± (any button except "+ Custom"), focus goes back to the scan
  field on mouse/trackpad devices. Otherwise the gun's Enter presses that chip again.
- Scans that fail stay listed (`.po-scan-failed`) until cleared, because the next scan
  would overwrite a flash.
- The draft is read through `draftRef` (`openDraft` sets the ref and the state together), so
  a queued scan sees the shoe the previous one opened.
- Test: `e2e/po-supplier-rapid-scan.spec.js`.

**UI:** PH `CreatePO` lives in PHTeamApp (`/ph/purchase-orders`). Supplier `SupplierApp`
renders for `role === 'supplier'` (any host) and on the `supplier.` subdomain
(`App.jsx` `SUPPLIER_HOST`); the hostname is UX-only — the server scoping is the boundary.

**PDF label import (`CreatePO`):** the Shipping-labels card has an **Upload labels PDF**
button (one shipping label per page). `decodeTrackingPdf` in `src/trackingOcr.js`
(lazy-loads `pdfjs-dist`) reads each page's tracking number — embedded PDF text first
(`pickTrackingFromItems`, carrier-aware: UPS `1Z…`, USPS/FedEx grouped digits, FedEx `96…`),
falling back to rendering the page and reusing the barcode/OCR image path. **Parses each
positioned text item separately** — joining the whole page merges the tracking number into
the adjacent zip / FedEx ASTRA form line and yields bogus numbers; it prefers an item that
is a tracking number on its own, then the most-repeated candidate. It appends one editable
label row per page; blanks are left for manual entry. All client-side.

**PH home (PHTeamApp):** cards are filed by what the person is *doing* when they reach for
one, daily work first and reference last — **Pricing & Listing** (New Inventory, Rescale
Stock, Find Image Listings) · **Purchase Orders** (New Batch, Purchase Orders, PO
Reconciliation) · **Queues & Requests** (No Box, Costs, Request Rescale) · **Look Up**
(Price Inquiry, Payout Calculator, Inventory, Batches, Deleted) · **Help** (SOP & Help).
Only the first three sections badge: a Look Up screen answers a question, it is not a
queue, so a count there would be noise.

## Schema (in `scripts/db-setup.mjs`)
Two entities, deliberately separate so **expected** (supplier) and **actual** (warehouse)
stay independent, and so **supplier scan-out never runs the receiving commit** (which mints
VINs + inserts `items` = phantom stock).

- **`purchase_orders`** — the order shell. `po_code` (`PO-<po_seq>`, from `po_seq` START
  100001), `supplier_name`, `supplier_user_id` → `users(id)` (the supplier account that
  fills it), `status` ∈ `draft | shipped | receiving | reconciled | closed`, `tag_code` +
  `date_of_purchase` (from the PH form), `expected_boxes` (how many shipping labels),
  `received_batch_id` → `batches(id)`, `reconciled_at`, `reconciliation JSONB` (snapshot),
  **`reconcile_note` + `reconcile_note_by` + `reconcile_note_at`** (one editable note per PO;
  `_by` holds the staff display name and is stripped from every supplier-facing response).
- **`po_boxes`** — one row per **shipping label** (outbound mirror of `batch_boxes`).
  `po_id`, `box_number`, `tracking_number` (PH pre-assigns the real courier number),
  **`carrier_key`** (the 17TRACK numeric carrier code chosen in the New Batch dropdown or
  auto-detected from the labels PDF; passed to 17TRACK register/gettrackinfo so it pulls
  from the RIGHT courier), `carrier` (display NAME the aggregator returns), `tracking_status`
  / **`tracking_sub_status`** / **`tracking_sub_status_descr`** / `last_checkpoint` /
  `checked_at`, `status` ∈ `pending | shipped | in_transit | delivered`, `shipped_at`,
  **`kind`** (`original | replacement` — a reship's `po_lines` are excluded from `expected`,
  not forbidden). **Carrier UX:** `src/lib/carriers.js` = curated 17TRACK carriers (UPS/FedEx/
  USPS/… keyed by code) + `carrierName(code|name)` + `detectCarrierKey({text,number})`
  (label-text keyword first, then number format — 1Z→UPS, 96…→FedEx, 9x→USPS, etc.).
  `decodeTrackingPdf` returns `carrierKey` per page; `CreatePO` shows a per-label courier
  `<select>` (— Select courier — · UPS · FedEx · USPS · …) preselected from the PDF; the key
  flows create → `po_boxes.carrier_key` → `registerTracking`/`fetchTrackInfo` (items are
  `{number, carrier}`). `parseTrackEntry` prefers the provider name / maps the code so a
  label shows "UPS" not "100002". **Schema-touch: run `db:setup` (adds `carrier_key`).**
  The PO flips to `shipped` only when **all** its labels are shipped.
- **`po_lines`** — the "what the supplier says he shipped." `po_id`, `po_box_id` (which
  label — **NOT NULL**), `sku`, `size`, `name/upc/colorway/gender`, `qty_expected`,
  `unit_cost`, **`entered_by`** → `users(id)` (staff who entered/last-edited an on-behalf
  line; NULL when the supplier scanned it), **`entered_on_behalf`** bool. **Unique
  `(po_box_id, sku, size)`** — one line per SKU+size **per label**, so the same SKU+size can
  appear under different labels; a re-scan increments `qty_expected` (and re-stamps the actor).
  **Schema-touch: run `db:setup`** (adds `entered_by`/`entered_on_behalf` + seeds the
  `business_display_name` app_setting).
- **`batches.po_id`** → `purchase_orders(id)` — set on scan-in. Reconciliation joins
  `po_lines` (expected) against `items` under that batch (actual), grouped by `(sku, size)`.

## Roles
- **`supplier`** — DB role (`users.role` CHECK includes it). **Self-signup on the
  `supplier.` subdomain, admin-approved**: `signup.js` forces role `supplier` when the
  request `Host` is `supplier.*` (pending until an admin approves); the main host stays
  `warehouse | ph_team` and can't be tricked into `supplier`. Admin can also set it via
  Check Access. Per-PO scoping on every endpoint. See `auth-roles.md`.

## Gotchas
- Schema-drift trap: run `npm run db:setup` on **local and prod** after this lands
  (additive/idempotent — `deploy.md`).
- BIGINT ids come back as **strings** from `pg` — coerce `Number(row.id)` before `===`
  (same trap that caused the multi-box "Box not found" bug).
- Supplier scan-out must write **only** `purchase_orders` / `po_boxes` / `po_lines` — never
  the receiving `commit` path.

## Delivery status on the warehouse side (2026-09-03)

Per-box courier status was PO-only, so the team physically waiting for the carton —
the warehouse — had to open a purchase order to find out whether box 3 had landed.
It now shows on **Receiving's box slots** and on the **Batch page's box rows** as
well, through one renderer: `src/components/DeliveryStatus.jsx` (`DeliveryStatus`
for the PO page, which suppresses a carrier already named on the line above, and
`DeliveryStatusLine` for the warehouse pages, which also answers when there is no
status). `PoDetail` was switched onto it rather than keeping a second copy.

**Matched by tracking number, not by a foreign key.** `batch_boxes` has no tracking
columns: 17TRACK is registered against `po_boxes` at PO creation, and the webhook
writes there. `listBatchBoxes` therefore LEFT JOINs LATERAL onto `po_boxes` on the
punctuation-stripped, upper-cased number — the one thing the two sides genuinely
share (a box *is* its tracking number, `batch-box-renumbering`). Freshest checkpoint
wins, since a number can reappear on a replacement label. **Nothing is registered or
fetched here**: it reads what the webhook already wrote, so it costs one join and no
17TRACK quota.

**Full checkpoint history too.** `tracking_events` rides the same join, and
`DeliveryStatusLine` carries its own **Tracking history (N)** toggle rendering the
shared `TrackingTimeline` — the latest checkpoint answers *where is it*, the history
answers *what happened to it*, which is the question actually being asked when a box
is late or turns up somewhere it should not have. The toggle holds its open state
locally, one box at a time; the PO page keeps its own set of open ids because the
same row also drives a per-label Refresh.

**A box with no PO behind it says "No courier updates"**, not nothing — a blank on a
row that has a tracking number reads as bad news about the parcel, when the truth is
that we never asked the feed about it. Coverage on prod at time of writing: 93 of 256
historical warehouse boxes match (61% of September's, 33% of August's), rising as
more inbound comes through POs. Closing the rest means registering warehouse-typed
numbers with 17TRACK too — a **quota decision, deliberately not taken here**.

## Deleted POs — the archive (2026-11-03)
Deleting an order used to ERASE it: 12 orders (PO-100028 … PO-100110) were gone with no
record of who raised or deleted them. Now `deletePo(poId, { by, role, reason })` writes a
**`deleted_pos`** row in the SAME transaction as the delete: who raised it and when, **who
deleted it (name + role), when, and why** (an optional reason on the delete dialog), plus
every table under the order as whole rows (`to_jsonb` — `po_json` + `children`: po_boxes,
po_lines, po_comments, po_resolutions, po_stores, presell_stock_po, presell_box_lines).
Supplier deletes from the portal land there too.
- **Page:** PH **Purchase Orders → 🗑 Deleted POs** (`/ph/po-status?view=deleted`,
  `src/screens/DeletedPos.jsx`): newest first, search, CSV; each order opens to its labels
  (tracking numbers), manifest and comments, a **⬇ Labels PDF** (the file stays in R2 — the
  delete never removed it) and **↩ Restore**.
- **Restore** (`POST /api/po/deleted { id, restore: true }`, ph_team/admin; warehouse reads
  only): re-inserts every row with its ORIGINAL ids (`OVERRIDING SYSTEM VALUE`,
  `jsonb_populate_record(set)` so a column added since comes back as NULL/default). Refused
  if the code exists again or it was already restored; stamps `restored_at/by`.
- **Recovered rows** (`recovered` jsonb, `po_json` NULL): orders deleted BEFORE the archive,
  rebuilt from what survived — the label PDF in R2 (`po-labels/<code>-<ts>.pdf`), the
  `[po/delete] <code> deleted by <user> (<role>)` server log line, and the order raised again
  right after. Shown as **Recovered**; no Restore (there are no rows to put back).
- ⚠ `deleted_pos` is new: **`db:setup` before this deploys**, or every PO delete fails.

## Two receipts: purchase + drop-off (2026-11-17)
Suppliers were uploading their **purchase** receipts into the drop-off receipt box. An order now holds two
kinds, in two lanes of one panel (`PoDropoffReceipts`, still one table: `po_dropoff_receipts.kind` =
`'dropoff'` (default, everything older) | `'purchase'`; **needs db:setup**):
- **Purchase receipt** = from the store: what was bought and the price paid. Optional; nothing chases it.
- **Drop-off receipt** = from the courier: proof the boxes were handed over. Everything below still applies to it.
- **Told apart four ways at once**: name, a small picture (receipt with $ / truck with ✓), colour (green / blue), and a
  line saying who the paper is from + what it proves + how to recognise one. Each lane has its own upload button and
  its own drop area; side by side on a desk, stacked on a phone (purchase first: it happens first).
- **Move** (`action:'move'`, `{ id, kind }`): every receipt has "⇄ Move to …". Open to **everyone who can reach the
  order**, including a supplier moving a receipt our team uploaded (they still can't *remove* ours): a move loses
  nothing. `moved_by / moved_role / moved_at` are kept and shown ("moved here by …"; a supplier sees "Our team").
  No confirm dialog: the lane says what happened with an **Undo**.
- **Only a drop-off receipt counts as one**: `dropoff_receipt_count`, the "No drop-off receipt" chip, the
  `po.dropped_off` message and the buying-request PO picker all count `kind = 'dropoff'`. Moving a misfiled store
  receipt out brings "Not in yet" + Ask supplier back.
- A supplier upload of either kind alerts PH + admins (`po.dropoff_receipt`, now titled "Receipt uploaded on an order").
- Store orders keep their per-store receipts for the audit (`po_store_receipts`); this lane is the order-level one.
- Why this shape (research): a slot per document type with per-slot status; state the difference outright and repeat it
  with icon + colour (NN/g "explicit differences"); tolerate a swap instead of rejecting it (ID front/back uploads);
  a named move button, never drag-only or "left/right"; Undo over a confirm dialog for a reversible action.

## Drop-off receipts (2026-11-06)
Proof a box was handed to the courier. **The supplier uploads it, or PH does for them** (`api/po/dropoff.js`,
`PoDropoffReceipts`, table `po_dropoff_receipts`, **needs db:setup**). An order can hold several; a photo or PDF,
checked by its bytes on attach, proxied on read. A supplier reaches only their own orders and removes only their own
uploads. They see our uploads as "Our team".
- **The team is told when a box leaves** (`po.dropped_off`, PH + admins, on by default): the supplier tapped ship, or
  the carrier first scanned it, since a supplier who drops at UPS may never tap. `po_boxes.dropoff_alerted_at` is
  claimed in one statement, so the two can't both announce a box. Batched per order. It says whether a receipt is in.
  Boxes that had left before this shipped are marked as told, so nothing floods on deploy.
- **Asking:** **Ask supplier** on the order sends a nudge (`api/nudge`, once an hour). A supplier upload alerts PH + admins
  (`po.dropoff_receipt`).
- **Where:** the order's page for PH, the supplier's order page, and PO Reconciliation for admins, who have no PH app.
- **On screen:** "No drop-off receipt" on the PO list and "Upload drop-off receipt" on the supplier's, for an open order
  with a box gone and no receipt. That includes orders already on their way when this shipped.
- **Many at once** (2026-11-12): boxes leave over days (7, then 10, then 13 = three receipts). The panel's file picker
  takes several files, and files dropped on the panel work too; each becomes its own receipt (one after another, a file
  that fails is named and the rest still save). The list shows every receipt with uploader + EST date/time, headed
  "Drop-off receipts (n)". The chip logic is unchanged: any one receipt clears "No drop-off receipt" — it's proof that
  something was handed over, not a per-box count. A supplier uploading three files sends three `po.dropoff_receipt` alerts.

### Inbound page — page-guide QA (2026-12-25)
- `?due=` is validated like `?status=` (an unknown value crashed the list).
- "Refresh" is never disabled; a failed first load says so in the hero card; a failed live
  re-read shows a yellow "may be a few minutes old" line.
- "3/5 boxes" uses the listed boxes on both sides (`groupShipments` sets `boxCount` from its
  own rows; the server's `box_count` leaves replacement boxes out, so 6/5 was possible).
- The empty list says the real reason (nothing inbound · no shipment matches the filters ·
  nothing under that tile / state · everything landed). From later than To is said in words.
- "Clear filters" also clears "Show fully delivered". The EST day is re-read each minute.

### Expected This Week — page-guide QA (2026-12-25)
- An **Overdue** tile (only when > 0): overdue boxes were in the tables but in neither "Today"
  nor "This whole week", so the top of the page understated what to chase. The note under the
  tiles says Overdue and Delayed are not counted in the first two.
- A failed first load has "Try again"; a failed live re-read keeps what is shown and says it may
  be a few minutes old (it was an unhandled rejection). The EST day is re-read each minute.

### PO Reconciliation — page-guide QA (2026-12-28 EST)
Page-guide QA (2026-12-28 EST) of `src/screens/Reconciliation.jsx` before its "?" guide
(`src/lib/help/reconciliation.js`, `docs/context/page-guide.md`). No schema change, no server change.
- **A list that could not be read said "Loading…" for ever** (Active and Archived). It now says
  "The list was not loaded. ↻ Try again" (`rcn-list-failed`); the same for one order opened from
  `?po=` ("This order was not loaded." with "↻ Try again" and "← All orders", `rcn-one-failed`).
- **A note to the supplier that was typed and not saved was thrown away** by "← All" and Home.
  Both now ask first. The red message of an order no longer follows the person back to the list.
- **An internal note whose post failed lost its text** (`PoResolution.post` emptied the box
  before the call). The box is emptied only when the post was saved (`onComment` returns `false`
  on a failure).
- **"Bring back from archive" left the order on Cancel and on a failure.** `doUnarchive` now
  returns whether it happened, and only then does the page go back to the list.
- **A store order (`by_store`) showed "Reconcile & close", which the server always refuses**
  (`po/reconcile` → 409, closed by its audit). The button and its "closing now freezes" warning
  are not offered on a store order; a line says the order is closed with "Mark audited" on the
  order's page under Purchase Orders (`rcn-store-order`).
- **Days were the UTC day of the timestamp** (`String(ts).slice(0, 10)`): the note's stamp,
  "Reconciled <day>", the resolution stamps and the internal notes (which also showed a UTC time
  with no zone). All are EST now (`estDate` / `PH_DATETIME`) and print "EST".
- **An older red message stayed on the screen after a later step worked** ("Reconcile & close",
  "Archive", "Bring back" did not clear it). They clear it when they start.
- **"Copy report" did nothing when the browser refused the copy.** It now says the report was
  not copied.
- **A blind receipt's header said "received 5 of 0 expected units".** It says "received 5 units ·
  no manifest", like the list card.
- **The Archived tab is the newest 100 only** (`listArchivedPos` limit, by `reconciled_at`). At
  100 a line under the list says so (`rcn-capped`). Not reached today (0 archived on 2026-12-28).

Left alone, on purpose: `SupplierApp.jsx` still prints the note's day as the UTC day (another
page); archiving deletes the order's courier label PDFs from R2 (`po/close`) and the question
does not say so; a comment draft or a typed reference on the Resolution card is not asked about
when leaving (only the note to the supplier is).

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide on the three staff pages (`page-guide.md`). No schema change.

**New Batch (`CreatePO.jsx`)**
- Supplier accounts that failed to load left an empty dropdown and a red line with no way on.
  Now: "The supplier accounts were not loaded… ↻ Try again" (the form keeps what was typed).
- The created screen never said what happened to the labels PDF: the "saved / NOT saved / no
  page matched" line was worked out and then hidden by the screen that replaced the form. It is
  printed on the created card now.
- **Cancel** left a typed form (and imported labels) without asking. It asks first when
  something was typed.
- The red message is at the top and "Create batch" at the bottom: the message is scrolled into
  view.

**Purchase Orders (`PoOverview.jsx`)**
- A failed first read showed "Loading…" under the red message for ever. Now: "The list was not
  loaded. ↻ Try again".
- A re-read that failed (coming back from an order) left its red message over the list for good.
  It now says the list may be out of date, offers Try again, and goes away when a read works
  (the live re-read included).

**One order (`PoDetail.jsx` and its panels)**
- A failed read (a deleted order, a bad `?po=`, the connection) showed "Loading…" for ever. Now:
  "The order was not loaded. ↻ Try again".
- A re-read that failed after a save left its message on an order that later read fine; the
  next read that works clears it. A refusal of a save is NOT cleared by a live re-read.
- The page's red message is scrolled into view (the button that caused it can be nine labels down).
- `StoreAuditPanel`: a failed first read of the audit had no way to read again. It has
  "↻ Try again".
- `PoAssignLabels`: "labels assigned, but the PDF could not be stored" was set as the form's
  error and wiped by `close()` in the same breath, so nobody saw it and the supplier had no
  label to print. It stays on the order card until the form is opened again.

**Found, not changed** (each needs the owner's word, or would break an existing test):
- **Unlink** (Received into) and **Remove** on an audit charge / receipt act at once, without
  asking. Both are reversible (link again / add again), and `po-link-batch.spec.js` presses
  Unlink with no dialog. The guide says they do not ask.
- A label row left with no tracking number on New Batch still becomes a label with no number
  (after a PDF import the empty rows are dropped, typed ones are not). The guide says so.
- The reasons "Mark audited" is off are only in a hover title, which a phone does not show. The
  guide lists them.

## Page-guide QA (2026-12-28 EST) — Deleted POs
Fixed before the "?" guide was written (`docs/context/page-guide.md`, `src/lib/help/deletedPos.js`):
- "Loading…" for ever after a failed first read → the red line + "The list was not loaded.
  ↻ Try again"; a later read that works clears it (a failed re-read says the list may be out of date).
- An order that failed to open showed "Loading…" for ever inside it → "This order was not
  opened. ↻ Try again" inside the order.
- A yellow note when the list holds 300 orders (`listDeletedPos` reads 300 at most): older ones
  may be missing, and the search and the CSV only cover the ones shown.
- The green "… is back on Purchase Orders." is cleared when the next restore starts.
Not changed: Restore does not re-link a buying request that the delete let go (`deletePo`
clears `buy_carts.po_id`; `restoreDeletedPo` does not put it back) — the guide says so.

## Page-guide QA of the supplier portal (2026-12-28 EST)
The scenario review of `src/screens/SupplierApp.jsx` before its "?" guide
(`src/lib/help/supplierPortal.js`, `docs/context/page-guide.md`). Fixed, all in that file:
- **A list or a shipment that failed to load said "Loading…" for ever** under the red message.
  A failed READ now has its own state (`listError`, `orderError`): "Your shipments were not
  loaded. ↻ Try again" / "This shipment was not loaded. ↻ Try again". The message of a failed
  read is cleared when a later read succeeds (the retry, or a live re-read).
- **A stale red message stayed on screen**: "Ship label" did not clear the last one, and going
  back to the list carried the shipment's message with it. Both clear it now.
- **"How many boxes?" emptied (or 0, or 250) opened a shipment with 1 (or 100) boxes without a
  word.** It is refused with the reason; nothing is created.
- **"✓ All labels shipped — this batch is on its way to the warehouse" was shown on every
  shipment that is not a draft**, also with a box still unshipped and on one reconciled long
  ago. The line is now said from the boxes: "N of M boxes … not shipped yet", or the shipped /
  "the warehouse has started on this batch" / reconciled / closed wording.
- **The list label said "On its way to us" while the warehouse was already receiving.** It
  says "Receiving" then.
- **A store's box with the STORE'S OWN tracking number said "Send this label to <store>".**
  There is no label of ours to send: it says "<store> ships this box under its own label."
- The review window of an empty-box order counted blank lines as "pairs"; it says boxes / cost.
- The list did not hear about a drop-off receipt (`po_dropoff_receipts` was missing from this
  screen's `useLive` tables), so "Upload drop-off receipt" stayed on the row after the upload.

Left as it is, on purpose: every save on a shipment re-reads it through `openPo`, which
blanks the screen to "Loading…" for a moment (the scroll position is lost). Not wrong, only
rough; changing it is a refactor of the re-read.
- (Review, 2026-12-28 EST) A non-draft shipment with NO box of the supplier's says "No boxes
  are listed on this shipment." (it fell through to "All labels shipped"); the "?" key is
  `no_boxes`. The "Delete order" question no longer says "This can't be undone".
