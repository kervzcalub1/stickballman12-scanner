# Move Shoe (carry pairs to another location)

Screen `/move-shoe` (`src/screens/MoveShoe.jsx`) — Home → Shelves & Stock → **Move Shoe**.
Warehouse + admin (the endpoint 403s a `ph_team` token). Server: `api/move-shoe.js`; the three
functions at the end of `api/_lib/db.js` (`moveShoe`, `undoMoveShoe`, `moveShoeToday`). Table
`shoe_moves`. Tests: `e2e/move-shoe.spec.js`. Built 2026-12-18.

## Why
Owner, 2026-12-18: after the recount the warehouse wants to move pairs to another location, and
no page did it. Shelve / Put-away sets a shelf but never changes a pair's location once it has
one; Recount → *Correct a location* is admin-only and fixes a counter's mistake (by person and
location); the Locations page moves shelves, not pairs.

## On the floor (layout after Codex's UI review, 2026-12-18)
One block at the top, in this order — for someone holding a box and a scan gun who looks up for
a second:
1. **Moving to** — required (the saved list `inbound_sites`, `useInboundSites()`), kept in
   `?to=<key>` so a refresh keeps it. Before it is picked the page reads "Step 1 · Where are the
   pairs going?" and **the scan field is disabled**. Once picked it is the same large coloured
   banner as the Recount's "Counting at", with *Change*.
2. **The scan field** — the biggest control. A gun presses Enter itself; the **Move** button is
   there only while something is typed. Camera is an icon button beside it.
3. **The last scan's answer, which STAYS until the next scan** (never a banner that goes away on
   its own): *Moved* + the shoe and size + `FROM → TO` as two location chips; or a refusal with
   the action first as a headline ("Sold." / "Not a sticker." / "Already at Up to Hill.") and the
   rest under it; or *Taken back*. Plus a tone and a vibration.
4. **↶ Undo last: <sticker> · US <size>** — it names the pair it takes back.

Under it (beside it from 900 px wide): **Moved today** (one row per pair with the same
`FROM → TO` chips and its own Undo; admins can switch to everyone) and **n scans not moved**,
closed until tapped. No stats tiles, no bottom bar, no help paragraph, and **no shelf wording**
(the warehouse works by location).
Each scan is saved the moment it is made (one transaction per pair); a scan that is not moved
writes `scan_failures` (`screen = 'move-shoe'`, a missing destination included).

## What a move changes (`moveShoe`)
- **Where a pair is, is one rule** (`ITEM_SITE_SQL` / `itemSiteKey`): where it was last counted
  (`recount_site`), else where it was received (`inbound_site`), else its shelf's location. A
  move writes **the field that is deciding today**: `recount_site` when the pair has one, else
  `inbound_site`. No new column on `items`, so every screen that shows a location follows with
  no second rule to keep in step.
  - Consequence, on purpose: a closed count's "By location" numbers are read from
    `items.recount_site`, so they follow a moved pair. Where each pair was COUNTED stays in
    `recount_scans.site`.
  - A **Discard** of the count the pair was counted in leaves a pair where it was carried when
    the move is NEWER than its counted scan (`discardRecount`: `shoe_moves.created_at >
    recount_scans.created_at`, move not taken back). Its counted marks are still cleared.
- **The location, and nothing else** (since shelving was retired, 2026-12-18): the status and any
  old shelf on file are left exactly as they are; a shelf no longer says where a pair is, so
  "already there" is simply `from === to`. (For a few hours the first version took a pair off a
  shelf at another location and turned In Stock into Needs Shelf; `shoe_moves.shelf_cleared` and
  the undo of it are kept for rows of that kind, though none reached production.)
- **Every status travels** (pre-sold, no box, returned, held for an issue, a custom tag: the
  status is not touched), except:

| The pair is… | Answer |
|---|---|
| `sold` | refused — "Sold. Not moved: use Scan Out when it leaves." |
| `shipped` | refused — set aside, tell a lead |
| `used` (an empty box spent on a pair), or batch kind `boxes` | refused — not a pair |
| `missing` (Probably Sold) | refused — bring it back first (Rescale Stock / the Recount), then move |
| already at that location (and on no shelf, or on one of its shelves) | 409 `already`, nothing written |
| a number no pair wears | 404; a roll sticker gets the `stickerState` sentence |

- History: `item_events` type **`moved`** `{ from, to, fromLabel, toLabel, offShelf?, statusFrom?,
  status? }` → "Moved from A to B — taken off shelf X" (`src/lib/history.js`).

## Undo (`undoMoveShoe`)
The pair goes back to the location, shelf and status it had (`shoe_moves.prev_*`).
- Only the **latest** move of a pair; the mover within **30 minutes** (`MOVE_UNDO_MINUTES`), or
  an admin at any time.
- Refused when the pair is no longer where the move put it (counted or moved since), or is sold /
  shipped / Probably Sold / used now.
- The shelf comes back only if the move took it off one, the pair has not been shelved since, and
  that shelf still exists; otherwise the pair returns to its location without a shelf.
- Writes a second `moved` event with `undo: true`.

## Server contract (`/api/move-shoe`, warehouse + admin, 240 a minute)
| Call | In | Out |
|---|---|---|
| `GET` | `?all=1` (admins: everyone's rows) | `{ mine, people, sites, movedToday, myToday, undoMinutes }` — today in EST |
| `POST` | `{ vin, site }` (400 `needSite` without a saved key; 400 `notVin`) | `{ move, item, from, shelfCleared }` · 404 `notFound` · 409 `refused` / `already` |
| `POST` | `{ undo: id }` | `{ move, restored, shelf }` · 404 · 409 with the sentence |

## Table
`shoe_moves` (`item_id, vin, sku, size, name, from_site, to_site, prev_recount_site,
prev_inbound_site, prev_location_id, prev_location_code, prev_status, shelf_cleared, username,
user_name, created_at, undone_at, undone_by`). In `LIVE_TABLES`. **Needs `db:setup` on prod
BEFORE the code deploys** (new table; no column on an existing table).

## Home (2026-12-18, owner)
Move Shoe took **Shelve / Put-away's place on Home**: its card is first under Shelves & Stock and
the quick buttons read Receive · Move shoe · Scan out. Shelve / Put-away has no Home card, no
quick button and no "Needs shelf" chip any more; the page still opens at `/shelve` and
Inventory's "Move to shelf" is unchanged. Move Shoe's own words no longer send anyone to shelve.

## Not built
- Moving many pairs at once from a list or by shelf; a CSV of the day's moves.
- Shelving in the same scan (move, then scan the shelf): today it is two steps, Move Shoe then
  Shelve / Put-away.
- Any effect on listings: a move never touches the store flags or the PH worklists.

## Page-guide QA (2026-12-25)
Found in the scenario review before the "?" guide (`page-guide.md`), fixed with it:
- **The scan field is never closed while a scan is being saved.** Scans line up (`chain` ref)
  and are saved in order; before, a gun's next scan was typed into a disabled field and lost.
- **Today's list that cannot be read** says so with "Try again" (`loadError`); it used to say
  "Loading…" until the next live tick. Scanning works meanwhile.
- **A take-back that fails is said aloud** (tone + the page's own failure block), and names the pair.
- **Undo guard:** a move is not taken back when the pair was counted after it
  (`items.recounted_at > shoe_moves.created_at`), even at the same location.
- **Saved locations:** the page tracks `sitesState` (loading / ok / failed). A `?to=` that is not
  a saved location is said in words (`move-to-gone`); a failed read has "Try again".
- A scan with no destination is logged as `move_no_destination` (was `not_found`).
Tests: `e2e/floor-undo-guards.spec.js`, `e2e/page-guide-floor.spec.js`.
