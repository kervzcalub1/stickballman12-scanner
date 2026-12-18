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

## On the floor
1. **Moving to** — a required dropdown (the saved list `inbound_sites`, `useInboundSites()`),
   kept in `?to=<key>` so a refresh keeps it. Once picked it is the same large coloured banner as
   the Recount's "Counting at", with *Change*. Nothing moves before it is picked.
2. **Scan the sticker (1ID)** of each pair. A scan is **saved the moment it is made** (one
   transaction per pair, no submit), answers with a colour banner + a tone, and lands in
   "Moved today". A scan that is not saved stays in a list with its reason and writes
   `scan_failures` (`screen = 'move-shoe'`).
3. **Undo** on a row, or **↶ Undo last**.

## What a move changes (`moveShoe`)
- **Where a pair is, is one rule** (`ITEM_SITE_SQL` / `itemSiteKey`): where it was last counted
  (`recount_site`), else where it was received (`inbound_site`), else its shelf's location. A
  move writes **the field that is deciding today**: `recount_site` when the pair has one, else
  `inbound_site`. No new column on `items`, so every screen that shows a location follows with
  no second rule to keep in step.
  - Consequence, on purpose: a closed count's "By location" numbers are read from
    `items.recount_site`, so they follow a moved pair. Where each pair was COUNTED stays in
    `recount_scans.site`.
  - A **Discard** of the count the pair was counted in puts `recount_site` back to what it was
    before that count — over a later move. Not handled; discard a real count before moving stock.
- **The shelf.** A shelf at ANOTHER location is no longer where the pair is: `location_id` and
  `location_code` are cleared and `in_stock` → `needs_shelf` (In Stock means on a shelf). A shelf
  that already belongs to the destination (`locations.site_key`) is kept, with its status.
- **Every status travels** (pre-sold, no box, returned, held for an issue, a custom tag: the
  status is not touched), except:

| The pair is… | Answer |
|---|---|
| `sold` | refused — "use Scan Out when it leaves" |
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
