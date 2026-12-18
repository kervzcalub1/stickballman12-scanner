# In-app help articles about shelving, as they read on 2026-12-18

Copied from `src/lib/sop/articles.*.js` before the shelving feature is retired.

## Shelve / put-away  (`shelve-putaway`)

**Summary:** Put a pair on a physical shelf and record where. This is the only way a pair becomes "In Stock".

**When:** Straight after intake, and whenever stock moves shelf to shelf.

1. Home → Put-away → Shelve / Put-away.
2. Pick a mode. "Scan shelf → shoes" is the classic flow: scan the shelf tag first, then scan each VIN onto it.
3. "Pick from pending list" is the alternative: choose from the shoes waiting for a shelf, then assign a shelf either by scanning it or by drilling Site → Area → Bay → Shelf in the picker.
4. Watch the flash banner on each scan — green means it went on, amber means duplicate or rejected. The device also buzzes.
5. Tap "Shelve here" to commit. The pairs flip to "In Stock" at that shelf.
6. To move stock, just shelve an already-shelved pair onto a new shelf. That is a transfer and it is logged as one.

**Rules**
- A pair with no box cannot be shelved. It is refused unless you confirm "box found now?", which makes it a with-box pair and puts it in stock. Otherwise resolve it in the No Box queue first.
- A sold or shipped pair is skipped rather than being quietly brought back to life.
- Scanning a VIN that is already on the list is refused — each per-box VIN is unique.

Keywords: put away, shelf, location, bay, scan shelf, in stock, transfer, needs shelf

## Locate a shoe  (`locate-shoe`)

**Summary:** Answer "where is this pair?" and the reverse, "what is on this shelf?".

**When:** Picking an order, or auditing a shelf.

1. Home → Shelves & Stock → Locate Shoe.
2. Search by name, SKU, VIN or UPC — or tap "📷 Scan" and scan the VIN label or the box UPC.
3. Results group by SKU: a header with the photo and a "SKU · N shelved · M not shelved" summary, then one row per pair — VIN, US size, status, and where.
4. The "where" column shows the pair's location (for example Manheim (Main)) and, under it, the shelf when the pair has one. Tap the shelf chip to jump straight to that shelf and see everything else on it.
5. An amber "Not shelved yet" chip means we do have the pair, it just has not been put away.
6. To go the other way, browse the tiles down Location → Area → Bay → Shelf and read the shelf's contents.  
   _Every level is a real URL, so Back drills up and you can send someone a link to a shelf._
7. The first tiles are the warehouse locations — the same list as "Inbounding from" on Receiving. Each one shows how many pairs are there. Open one to see its shelves, and "Not on a shelf" for the pairs that are there but on no shelf.  
   _A location with no shelves (Up to Hill, for example) opens straight on its list of pairs._
8. Alternatively type or scan a shelf code (MNH-WH-A2-04) into the Inventory search box — that returns the shelf's contents too.

Keywords: find, where, shelf contents, pick, location chip, scan, drill down

## Manage shelves and print shelf labels  (`locations-manage`)

**Summary:** Add, rename, retire and label the physical shelf spots the warehouse scans against.

**When:** Setting up shelves at a location, a new aisle, or replacing damaged shelf tags.

1. Home → Shelves & Stock → Locate Shoe, then browse the tiles.
2. Add one shelf with "Add", or a whole aisle with bulk-add — one bay per line, e.g. "A1 5" for bay A1 with 5 shelves.
3. Pick the Location from the list. It is the saved list of warehouse locations; you cannot type a new one here.  
   _To add a location, open Receiving and choose "+ Add new location" under "Inbounding from". It then shows here._
4. For a new area, use "＋ Custom…" in the Area picker. It suggests the selected location's existing areas first.
5. To rename, move or remove anything that already exists, see "Rename, move or delete a shelf, bay, row or area".
6. To print tags: tick the shelves (folder tiles roll up everything inside, and there is "Select all" per level), then tap "Print labels" in the breadcrumb bar and pick your label stock.

**Rules**
- A shelf code is SITE-AREA-BAY-SHELF, e.g. MNH-WH-A2-04. Whole-bay spots such as pods drop the shelf part: MNH-PD-1.
- Every shelf belongs to one saved location. A shelf cannot be made under a place that is not in the list.
- Codes are globally unique — that is what makes a shelf barcode unmistakable next to a VIN or a UPC.
- Labels come out as an exact-size PDF, one label per page, not a browser print. On a phone Print hands it to the share sheet — tap Print there.

Keywords: shelf label, bulk add, bay, aisle, site, area, deactivate, rename, code

## Rename, move or delete a shelf, bay, row or area  (`locations-edit-delete`)

**Summary:** Reorganise the locations tree at any level. Everything is edited and deleted from the pencil on its own tile.

**When:** A rack was renamed or torn out, an area changed name, or shelves were set up wrong and need correcting.

1. Home → Shelves & Stock → Locate Shoe, then browse the tiles down to the level you want to change — an area, a row, a bay, or a single shelf.  
   _A LOCATION (the first tiles) is not renamed here. Its name comes from the saved list: open Receiving, pick it under "Inbounding from" and choose "✎ Rename". The new name shows on Locate Shoe at once and no shelf label changes._
2. Tap the pencil in the corner of that tile.  
   _A folder tile (area / row / bay) opens the group editor. A shelf tile opens the shelf editor, where you can also change its display name and shelf number._
3. Type the new name. Before you save, read the preview panel — it tells you how many shelf locations this touches and lists the barcodes that change, old → new.
4. To relocate rather than rename, use "Move to location" and "Move to area" in the same box. A bay or a row can be moved under a different area or another saved location.
5. Save. If any barcode changed, the label sheet opens straight away — print those tags and put them on before you walk away.
6. To remove something instead, tap "Delete …" in the same editor. A separate confirm tells you exactly how many shelf locations will be deleted.
7. If pairs are still shelved anywhere underneath, the delete is refused and nothing is removed. Move that stock to another shelf first, then delete.

**Rules**
- The area is part of the barcode (MNH-WH-A2-04), so renaming an area re-issues the code on every shelf beneath it. Every tag under it has to be reprinted. Renaming a LOCATION (on Receiving) never changes a code.
- Renaming or moving never moves the shoes. The pairs stay physically where they are and follow the shelf automatically — only the code on the tag changes. That is why stock does not block a rename.
- Deleting a folder deletes every shelf under it — deleting an area with 189 shelves deletes 189 shelf locations. The pencil on a location tile can delete every shelf of that location; the location itself stays in the list.
- Live stock blocks a delete completely — nothing at all is removed, not even the empty shelves. Sold and shipped pairs do not block it; they keep the old code in their history.
- Renaming a row renames its bays: row A → B turns A1…A5 into B1…B5. There is nothing else a row is.
- To retire a shelf you might want back, deactivate it instead of deleting. Deactivating keeps the history and stops put-away; deleting is for shelves that should never have existed or are physically gone.
- A shelf with a typed display name keeps that name through a move. One still on its automatic name (A1-03) is renamed to match its new position.

Keywords: rename, delete, remove, move, edit, modify, pencil, reorganise, tear down, aisle, reprint, barcode changed, relabel, deactivate

## Move to shelf without leaving Inventory  (`inventory-move-shelf`)

**Summary:** The same put-away operation as the Shelve page, run from wherever you already are.

**When:** You are looking at a pair in Inventory and realise it needs a shelf.

1. Use one of the three entry points: the group button (every unshelved pair of that SKU), the bulk bar button (the pairs you ticked), or the item detail view (one pair).
2. Scan or type the shelf barcode. The shelf name is confirmed back to you.
3. Check the list of pairs, then tap "Shelve N here".
4. The list refreshes and the moved pairs show their new shelf chip.

**Rules**
- No-box pairs show a "Box found now" toggle. Leave it unticked and the pair is refused — send it to the No Box queue instead.

Keywords: put away, shelve, modal, scan shelf, group, bulk

## Print labels (VIN, box and shelf)  (`print-labels`)

**Summary:** Three kinds of label, all produced as exact-size PDFs so they print 1:1 on a label printer.

**When:** After intake (VIN labels), resolving no-box pairs (box labels), or setting up shelving (shelf labels).

1. VIN labels — Inventory: select pairs → "Print labels". One label per pair, with its VIN barcode.
2. Box labels — two ways in. The No Box page prints the whole queue at once; the Box Labels page does one pair from a VIN, a UPC or a SKU. Both recreate a shoe-box label with a vertical UPC barcode so the pair scans normally again.
3. Shelf labels — Locate Shoe / Locations: tick shelves → "Print labels" in the breadcrumb bar.
4. Every one of them opens the same small dialog: pick your label stock, tap Print. Nothing else — there is no on-screen preview of the labels to read first.
5. Stock choices: CR80 card is the default for shelf labels, plus Small 1.1 × 3.5", Rollo, Dymo, Box, and Brother 62 × 100 mm DK-11202.
6. On a phone Print hands the PDF straight to the share sheet — tap Print there to send it to your label printer. On desktop it goes to the print dialog itself.

**Rules**
- On label stock smaller than 62 × 100 mm the shoe name is left off on purpose. SKU, size and the barcode are what shelving actually needs, and the name only shrinks the barcode.
- This is a PDF, not a browser print. That is the fix for iPhone AirPrint mis-scaling labels and stamping the site URL along the bottom — do not go back to printing the page.

Keywords: barcode, code128, pdf, brother, dymo, rollo, airprint, iphone, label stock

## What scans as what — VIN, UPC, SKU and shelf codes  (`scan-guide`)

**Summary:** Four kinds of code live in this building. Knowing which is which is most of knowing how the app behaves.

**When:** Before you scan anything.

1. VIN — SBM-YYMMDD-###### — is OUR code for ONE physical pair. It is printed on the label we stick on the box at intake.
2. UPC is the manufacturer's barcode on the shoe box. It identifies a shoe and size, not a specific pair.
3. SKU / style code is the manufacturer's model code, e.g. FD8311-401. It identifies the shoe, across all sizes.
4. Shelf code — SITE-AREA-BAY-SHELF, e.g. MNH-WH-A2-04 — is a place, not a thing.
5. Receiving and in-store buying want the UPC or SKU: you are describing what arrived.
6. Rescale, Mark Sold, Mark Shipped and Shelve want the VIN: you are pointing at one specific pair.
7. Inventory and Locate accept all four and work out what you meant — a shelf code returns that shelf's contents.

**Rules**
- VINs are never re-used. Gaps in the numbering are normal.
- Every pair gets its own VIN, even two identical pairs in the same size.
- Shelf codes are globally unique so a shelf tag can never be mistaken for a VIN or a UPC.

Keywords: vin, upc, sku, style code, shelf code, barcode, scanner gun, camera, code128
