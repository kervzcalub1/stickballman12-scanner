# Recount (the full warehouse count)

Screen `/recount` (`src/screens/Recount.jsx`) — Home → Shelves & Stock → **Recount**.
Warehouse + admin (PH never reaches it; the endpoints 403 a `ph_team` token). Rules:
`src/lib/recount.js` (pure, shared by server and screen). Server: `api/recount.js`,
`api/recount/scan.js`, `api/recount/report.js`, the "Full warehouse recount" block at the
end of `api/_lib/db.js`. Tests: `e2e/recount.spec.js`. Printed SOP: `SOP-RECOUNT.pdf` (source `SOP-RECOUNT.source.html`,
pictures `sop-recount/`, re-made by `scripts/capture-recount-sop.mjs` + `scripts/sop-pdf.mjs`).

## Why
Year-end count, **Dec 30–31, 2026** (decided 2026-11-30 with Alex + JK): stock value has to
be right on Jan 1; Alex believes 15 %+ of shelf pairs are not in the system, and stickers are
not always on the shoe they say. All listings are taken down for the two days; after the count
everything on the shelf is relisted by one bulk upload (`ii-export.md`).

## On the floor: three scans, no "save"
1. **Shelf** barcode, once. It stays (and lives in `?shelf=`, so a refresh keeps it).
2. **Sticker** (VIN) on a pair → the card shows the shoe, SKU and size the sticker belongs to.
3. **Box** barcode of that pair → the server compares (`compareStickerToBox`):
   - **match** → counted in that same call, no tap;
   - **differ** → both shown side by side; a person taps *The box is right — new sticker* or
     *The sticker is right — count it*. Never decided by the app: the box lookup can be wrong,
     and a wrong "differ" would retire a good sticker;
   - **unsure** (barcode not known / gave no size) → *Same shoe, same size* / *Different*, by eye.

A pair is counted **the moment it is scanned** (one small transaction per pair). There is
nothing to submit, so nothing is lost to a dead phone — the complaint behind this feature was
an intake left unsubmitted on a warehouse phone.

How the box is read (`readBox`, cheapest first): the pair's **own** barcode (`items.upc`, no
lookup) → pairs we already hold with that barcode (`recountBoxFromStock`, refused when our own
pairs disagree) → the receiving catalogue (`resolveUpc`). Most stickered pairs never leave the
first step, which is what keeps it fast.

## A pair gets a NEW sticker (`action: 'add'`)
Owner's rule (2026-11-30): *"If either one is different, remove the old VIN and add a new one,
then rescan it."* Nobody stops to ask. The new sticker is always a pre-printed **1ID roll
sticker** (`SBM-R-…`, `vin-stock.md`) — nothing is printed during the count.

| `reason` | How you get there | Old sticker's record |
|---|---|---|
| `no_sticker` | box scanned with no sticker scanned first | — |
| `wrong_sticker` | box ≠ sticker, or *Different shoe or size* | **retired**: `deleteItems` → Deleted archive, reason "Wrong sticker at recount (…) — pair now wears SBM-R-…" |
| `duplicate_sticker` | sticker already counted, *A second pair with this sticker* | kept (the first pair wears it) |
| `shipped_on_shelf` | sticker's record says shipped | kept (that sale happened) |
| `not_in_system` | no pair wears the sticker | — |

- A `wrong_sticker` replacement **claims the old pair first** (marks it counted in this count,
  one UPDATE): two phones replacing the same sticker, or one counting while the other replaces,
  cannot both win — the loser gets a 409. The claim is given back if the new pair cannot be made.
- The new pair goes in **first** (a sticker already on another pair fails on the unique VIN
  before anything else is touched), **then** the old record is retired.
- New pairs are filed under ONE batch per count, `kind='existing'`, origin `Recount: <name>`
  (made on first use; `recounts.batch_id`). So they follow every `existing-stock.md` rule:
  never the PH team's, flags read as synced, no price fetched.
- **Cost:** blank — except a `wrong_sticker` replacement of the **same SKU** (only the size was
  wrong), which keeps the old pair's cost. A different shoe's cost is not this pair's cost.
- Size is picked by **tapping** (catalogue sizes, else the US chart with Men's / W / Y / C) —
  never a text field: a gun types into whatever has focus, and the next scan is the sticker.

## What a sticker scan can answer (`stickerStateForCount`)
`check` (show it, then the box) · `already` (counted in this count — *same pair, moved here* /
*second pair → new sticker* / *scanned twice*) · `sold` (waiting to ship: **not counted**, left
for the picker) · `shipped` (new sticker) · `not_a_pair` (an empty shoe box, a box-swap pair) ·
`gone` (no pair wears it; a blank roll sticker says "scan the box first").

What counting does to the pair (`statusAfterCount`): `needs_shelf` / `in_stock` / `missing` →
**In Stock on that shelf**. Any other status (pre-sold, held for an issue, a custom tag) is
counted and **keeps its status**. A pair with **no box** is counted where it is and stays in
the No Box queue (it cannot stand on a shelf).

## Closing (admin, "Close the count" tab)
Closing is the only step that takes stock out. Every pair that should have been scanned and
was not becomes **`missing`** ("Not found at the recount" in its history), leaves its shelf
(`location_id` NULL, `location_code` kept as the last shelf), and is recorded in
`recount_not_found` with what it was.

- In scope = status not in `sold · shipped · used · missing · returned · box_swap`, batch kind
  not `boxes`, `no_sticker = false`, and **created before the count started** — anything
  received during the count is never taken out.
- **Missing, not Sold** (my choice, flagged to the owner — he said "treat as sold/shipped"):
  there is no order behind these pairs, and `sold` would put sales in the reports that never
  happened. `missing` is already outside sellable stock and the II Export.
- Guards: type `CLOSE`; the request carries the not-scanned number the admin saw and is
  refused (409) if it has changed; the whole close is one transaction.
- A close after an Undo makes a **fresh** not-found list. On Undo, a pair that was In Stock on a
  shelf that no longer exists comes back as needs-shelf (In Stock means on a shelf).
- **Undo the close** reopens the count and puts back every pair that is still as the close
  left it (`missing` by this count). One that was found, sold or edited since is left alone.
- A not-found pair that turns up later: scan it onto a shelf (Shelve or a later count) — it is
  back in stock, as any Missing pair.

## Tables
`recounts` (one open at a time — partial unique index) · `recount_scans` (append-only log:
`counted | moved | new_sticker | retired | refused`, with who / shelf / reason) ·
`recount_not_found` · `items.recount_id / recounted_at / recounted_by / recount_missing_id`.
`recounts` + `recount_scans` are in `LIVE_TABLES` (the Progress tab updates by itself).
**Needs `db:setup` on prod before the code deploys.**

## Progress + lists
Progress tab (everyone): pairs counted, not scanned yet, new stickers, wrong stickers removed,
shelves with a scan, scans not counted, by person. CSV lists: not scanned yet / not found,
sticker changes, pairs per shelf, scans not counted. Cost columns for admins only.

## Not built (asked for, or open)
- Inventory showing only available pairs by default (owner, 2026-12-03).
- Taking every listing down / the Shopify compare after the II upload.
- Enforcing "no inbounding on the count days" (it is a rule on paper only).
- Open questions never answered: who may close besides an admin; a no-box pair with no sticker
  found on a shelf (today: the normal No Box tools).
