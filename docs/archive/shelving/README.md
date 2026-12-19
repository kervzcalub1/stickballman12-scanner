# Shelving — the record (written 2026-12-18, before the feature is retired)

**Status: shelving is still in the app. Nothing has been removed.** This folder is the record
the owner asked for before removal starts:

> "The warehouse is not really going into shelving … they wanted the shoe to be on just the
> location, like the system will just tell where it is located, not what shelf it is in, because
> they have tendency to move the shoe from one place to another. So I think the status for not
> shelved yet or what shelves they are is not applicable at this moment anymore. But I want you
> to keep a documentation about it before removing, and once all documentation about the
> shelving process and the shelves name and rows names and everything already saved, we can
> start removing that feature." — owner, 2026-12-18

## What is in this folder

| File | What it is |
|---|---|
| `README.md` | This record: what shelving was, how it was used, how shelves were named, what exists in production, what depends on it, and the removal proposal |
| `code-map.md` | Every place in the code, tests and docs that touches a shelf (file and line, as of main `1142887` + branch `feat/move-shoe`) |
| `shelves.csv` | **All 722 shelves** in production on 2026-12-18: id, barcode code, location, area, bay (row), shelf number, label, active, sort order, who created it and when, pairs on it |
| `pairs-on-shelves.csv` | **The 641 pairs that are on a shelf**: sticker, shoe, size, status, shelf code and label, area, bay, shelf number, where received / counted, when and by whom it was shelved |
| `shelving-history.csv` | **Every shelving scan ever made** (641): when (EST), who, which pair, which shelf, the status before, whether a box was found |
| `locations.context.snapshot.md` | `docs/context/locations.md` as it read on 2026-12-18 (the full technical doc) |
| `shelf-location-system-plan.snapshot.md` | `docs/shelf-location-system-plan.md`, the original design and its reasons |
| `help-articles.snapshot.md` | The seven in-app help articles about shelving, as staff read them |
| `seed-manheim-locations.snapshot.mjs` | The script that created the first 253 Manheim shelves (`npm run db:seed-manheim`) |

The three CSV files were read from **production**, read-only, on 2026-12-18.

## 1. What shelving was

Every pair could be put on a named **shelf**, so the app could answer "which shelf is this pair
on?" and "what is on this shelf?". A shelf was one row in the `locations` table and had a printed
barcode label. A pair pointed at its shelf (`items.location_id`, with the code copied to
`items.location_code`).

Two statuses carried the idea:

| Status | Shown as | Meant |
|---|---|---|
| `needs_shelf` | Needs Shelf | Received (or found), in the building, **not on a shelf yet**. The default for every pair that comes in with a box |
| `in_stock` | In Stock | **On a shelf.** The app refused to set this status on a pair with no shelf ("the in-stock invariant") |

So "In Stock" never meant "we have it"; it meant "we have it and it is shelved".

## 2. How the floor used it

**Shelve / Put-away** (`/shelve`) — two ways:
1. *Scan shelf → shoes*: scan the shelf's barcode, then scan the sticker on each pair going onto
   it, then **Shelve here**. Each pair became In Stock at that shelf.
2. *Pick from pending list*: tick pairs from the Needs Shelf list (grouped by SKU), then give them
   a shelf by scanning it or by drilling Site → Area → Bay → Shelf in a picker.

Rules: a pair with **no box could not be shelved** unless "box found now" was ticked; a sold /
shipped pair, a pair held for an inbound issue and a box-swap pair were refused. Shelving an
already shelved pair onto another shelf was a **transfer**.

**Move to shelf** (Inventory) — the same shelving, started from a SKU group or ticked pairs.
Picking "In Stock" for a pair with no shelf opened this instead of changing the status.

**Locate Shoe** (`/locations`) — search a shoe to see its shelf, or browse
Location → Area → (Row) → Bay → Shelf → the pairs on it. Under each location a tile "Not on a
shelf" listed that location's pairs with no shelf. From 2026-12-16 the top level was the saved
list of warehouse locations.

**Manage shelves** (same page) — add one shelf or a whole bay, rename or move an area / row / bay
(the barcode codes were rebuilt), deactivate, delete (refused while pairs were on it), and print
shelf labels.

**Shelf labels** — a printed tag with the big label ("A2-04") and a barcode of the code
(`MNH-WH-A2-04`).

**Count Existing Stock** — old stock counted in could be put straight onto a shelf (shelf optional
since 2026-12-16).

**Recount, first version (Dec 9–14)** — scanned the shelf first, then each pair. The warehouse
said scanning the shelf did not help; the count was rebuilt on **locations** on 2026-12-15.

## 3. How shelves were named

**Barcode code = `SITE-AREA-BAY-SHELF`**, unique across the business.

| Part | Rule | Examples |
|---|---|---|
| SITE | 3 letters for the saved location | `MNH` Manheim (Main) · `KRF` Kready's Farm |
| AREA | 2 letters for the area | `WH` Warehouse Rows · `PD` Pods · `OF` Office Space · `BS` Basement Space · `AD` Adidas Unit · `NB` NewBalance Unit · `SI` Singles Unit |
| BAY | The bay as written, capitals, no spaces. Its leading letter(s) are the **row** | `A2`, `J6-1`, `ADI-B2`, `SNG-C6` |
| SHELF | Two digits, counted from the floor up. Whole-bay spots (pods) have none | `01` … `05` |

The **label** printed large on the tag is bay + shelf: `A2-04`, `ADI-B2-02`, `BS-P-02`.
Examples of full codes: `MNH-WH-G1-02`, `MNH-BS-A10-02`, `KRF-AD-ADI-B2-02`, `KRF-SI-SNG-C6-01`,
`MNH-PD-1`.

## 4. The shelves that exist (production, 2026-12-18)

722 shelves, all active. **Full list: `shelves.csv`.**

| Location | Area | Shelves | Bays | Shelves per bay | Pairs on them | Bays (rows) |
|---|---|---|---|---|---|---|
| Manheim (Main) | Warehouse Rows | 235 | 55 | up to 5 | **641** | Rows A–L: A1–A5 · B1–B4 · C1–C3 · D1–D3 · E1–E3 · F1–F3 · G1–G4 · H1–H4 · I1–I4 · J1–J6, J6-1, J6-2, J6-4 · K1–K11 · L1–L2 |
| Manheim (Main) | Basement Space | 109 | 37 | up to 3 | 0 | BS-A … BS-S · A1–A12 · B1–B6 |
| Manheim (Main) | Office Space | 9 | 3 | 3 | 0 | A1–A3 |
| Manheim (Main) | Pods | 4 | 4 | whole pod | 0 | Pod 1 – Pod 4 |
| Manheim (Main) | (no area) | 20 | 5 | up to 5 | 0 | BS-B · BS-C · I1 · I3 · L2 |
| Kready's Farm | Adidas Unit | 107 | 27 | up to 4 | 0 | ADI-A1–A6 · B1–B6 · C1–C6 · D1–D6 · E1–E2 · F1 |
| Kready's Farm | NewBalance Unit | 117 | 40 | up to 3 | 0 | NB-A1–A6 · B1–B2 · C1–C6 · D1 · E1–E2 · F–P (1–2 each) · NEW BALANCE |
| Kready's Farm | Singles Unit | 121 | 41 | up to 3 | 0 | SNG-A1–A10 · B1–B10 · C1–C10 · D1–… |

Up to Hill and Cristine's Section (House) never had shelves.

## 5. How much it was used

- **Six days.** Every shelving scan in production is between **2026-08-28 and 2026-09-02**
  (195 in August, 446 in September).
- **Two people:** Brent Hoffmaster 552, Wynter Ancrum 89.
- **641 pairs**, all onto Manheim → Warehouse Rows, on 45 of the 722 shelves (21 bays; most in
  rows F, C, B, K, D).
- Today: **595** of those pairs read In Stock on their shelf; 46 have since been sold (they still
  point at the shelf). **21,621 pairs read Needs Shelf** — nearly everything on hand.
- No pair has been shelved since 2026-09-02.

## 6. What a pair's "location" is today (not shelving, and staying)

One of the saved warehouse locations (`inbound_sites`: Manheim (Main), Up to Hill, Kready's Farm,
Cristine's Section (House); more can be added on Receiving). A pair's location is: where it was
last **counted** (`items.recount_site`), else where it was **received** (`items.inbound_site`),
else — on the server only — the location of the shelf it is on. **Move Shoe** (2026-12-18) changes
it. None of this needs a shelf.

## 7. What depends on a shelf

The full list with file and line is in `code-map.md`. In short:

- **Screens that are only about shelves:** Shelve / Put-away (`/shelve`), the shelf tree and shelf
  management on Locate Shoe (`/locations`), the shelf picker, shelf label printing, Inventory's
  "Move to shelf".
- **The rule "In Stock needs a shelf"** in two endpoints (bulk status and single status), and the
  screens that re-route "In Stock" to Move to shelf.
- **Statuses everywhere:** `needs_shelf` is the default on receive and appears in about 20 code
  files and 40 test files; `in_stock` in about 9 code files and 24 test files.
- **Other features that read or write a shelf:** the Recount (shelf-at-another-location warning,
  what Close / Undo / Discard remember), Move Shoe (clears a shelf at another location), Sold Pairs
  (prefers In Stock, shows the shelf), Stock Check, Inventory (search by shelf code, chips, CSV),
  My Scans, II Export (row grouping), Count Existing Stock, Box Labels, empty shoe boxes (a box is
  "on hand" only when In Stock), Rescale Stock, Inbound Issues, the advisor, Scan Out.
- **Things that are NOT shelf work but lean on it:** shelving also writes a pair's location (from
  the shelf's site); the server's location rule falls back to the shelf; empty boxes and the
  Platform Profit report count stock by these two statuses.

## 8a. Progress
- **2026-12-18 — Step 1 built** on branch `feat/location-only-1` (not deployed when written):
  the design is Codex's (one stored held status, "Unknown location" derived, Locate Shoe kept as
  a per-location page, shelf data kept hidden, statuses migrated only in step 2). See
  `docs/context/statuses.md` "Shelving retired — step 1" and `docs/context/locations.md` "Now".
- Owner's answers that day: a held pair with no known location should read "Unknown location"
  (pairs and empty boxes); Locate Shoe = whatever Codex recommends; shelf data and rack labels:
  no answer (kept; labels are the owner's to take down).

## 8. Removal — the first proposal (superseded in its ORDER by Codex's, see 8a)

Nothing below is done. It needs the owner's decisions first.

**Decisions needed**
1. **What the two statuses become.** Proposal: one status for a pair we hold — keep the key
   `in_stock` and show it as **In Stock**; turn every `needs_shelf` pair into it (about 21,600
   pairs in production) and retire "Needs Shelf". The alternative is to keep both keys and only
   stop showing the difference.
2. **Empty shoe boxes.** They use the same two statuses ("to shelve" / "on hand"). Same change, or
   keep them as they are?
3. **The shelf data.** Keep the `locations` table and each pair's shelf code in the database
   (hidden, nothing reads it), or delete them. Proposal: keep, since it costs nothing and this
   record plus the CSVs already hold a copy.
4. **Locate Shoe.** Keep the page as "which location is this pair at" with a list per location and
   no shelf tree; or fold it into Inventory.
5. **Printed shelf labels on the racks.** Scanning one will stop doing anything. Leave them up or
   take them down.

**Order of work once decided** (each step shippable on its own)
1. Take the "In Stock needs a shelf" rule out, so the status can be set normally.
2. Change the statuses (one migration on production, with a saved list of what each pair was).
3. Remove Shelve / Put-away, Move to shelf, the shelf picker, shelf labels and the shelf tree.
4. Take shelves out of the features in section 7 (wording, columns, the Recount's shelf memory,
   Move Shoe's shelf clearing).
5. Update the help centre, the SOPs and the tests; retire the old shelf-flow Recount SOP.
6. Last: the database tables and columns, if the owner chose to delete them.

**Risks to hold in mind**
- `needs_shelf` is the default for every received pair and is named in about 40 test files; step 2
  touches more code than anything else here.
- Sold Pairs, Scan Out and the empty-box screens decide things by these statuses; they must be
  changed in the same step as the statuses.
- 46 sold pairs still point at a shelf, and a pair closed as Probably Sold keeps its old shelf code
  as text. Harmless, but they will show stale shelf text until step 4.
