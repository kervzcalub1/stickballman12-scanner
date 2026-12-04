# Manifest discrepancies (the paper in the parcel doesn't match the box)

**No page of its own since 2026-12-05.** Owner: *"I think they're almost the same… consolidate
them."* The Manifest Discrepancies page was a second list of Inbound Issues cases (only Take it
happened there; everything else needed "Open the case"). It is now part of **Inbound Issues**
(`src/screens/InboundIssues.jsx`, `docs/context/inbound-issues.md` → "One page, two piles"):
the report form (`src/components/ManifestReportModal.jsx`, **+ Report a manifest discrepancy**,
`?new=1`), the manifest-vs-box card, one card per order and Take all all live there.
`/manifest-reports` and `/ph/manifest-reports` (old Telegram messages, bookmarks) redirect to
the same case / form on Inbound Issues (`movedManifestUrl`; the old "Being worked" view lands on
All, and old views keep the old page's 90-day window for resolved cases). Added 2026-11-20.

## Why
Owner, 2026-11-20: *"the manifest says we have 4 of them, but we only have 2"*. Mostly online
orders (the packing slip in the box), sometimes a supplier who sent us no manifest but slipped
one inside. The warehouse must be able to flag it with a **photo of the boxes** and a **photo
of the manifest**, the PH team must hear on Telegram, it is **always urgent**, and it had its
own page (until 2026-12-05; see above).

What already existed: a parcel received against an online order **that is on file** is compared
by the app (`online_order` issue, `docs/context/online-orders.md`). The report is for what that
cannot see: the order is not recorded, the tracking number is not on it yet, the parcel is not
received yet, or the paper is a supplier's.

## The report (anyone in warehouse / PH / admin; the floor's job)
**Inbound Issues → + Report a manifest discrepancy** (the form is in the URL, `?new=1`) → `POST /api/inbound-issues/manifest-report`:
- **Online order / Supplier**, tracking # (optional: "leave empty if there is none"), store or
  supplier (required unless the tracking number is on an online order, which fills store + order #
  and offers **Fill in its shoes**), order #.
- **Online order / Supplier is the reporter's call**: a tracking lookup that finds an online order
  switches the form to Online order only if they have not picked one themselves (it decides the
  pile the case goes on).
- **Manifest lists N pairs / In the box M pairs** (required). Optional shoe rows (shoe or SKU,
  size, manifest, in box); once rows are typed the totals add up from them.
- **Photo of the shipping label** first (2026-11-20, `receiving-evidence.md`): required, or tick "the carton is already thrown away" (`manifest.noLabel`, `manifest.labelPhotos`).
- **Photo of the boxes + photo of the manifest: both required**, up to 6 each (R2, the
  inbound-issues `photo-sign`). No escape hatch: without the paper it is not this report.
- Same count on both sides needs a note saying what differs (wrong shoe / size).
- Rules shared by the form and the server: `src/lib/manifestReports.js`
  (`manifestReportProblem`, `manifestTotals`, `cleanManifestLines`, `manifestDescription`).

## What it becomes
An **inbound-issues case**: `scope='shipment'`, `type='manifest'`, `source='manifest'`,
`expected_count` = manifest, `received_count` = box, `photos` = boxes then manifest,
`description` = the whole report in words (so Inbound Issues, its CSV and Copy for supplier
need to know nothing new), and **`inbound_issues.manifest` JSONB** = `{ origin, store,
orderNumber, lines, boxPhotos, manifestPhotos, note }` (**needs db:setup**).
- **No batch needed.** `openInboundIssues` takes the report's own `supplier` / `trackingNumber`
  when there is no batch to copy from. If the tracking number IS a received supplier delivery
  (`findShipmentForIssue`, `kind` receiving only, never in-store / existing), the case is linked
  to that batch / box.
- **One parcel, one case**: an open `manifest` or `online_order` case with the same tracking
  number (letters and digits only) → 409 `{caseId}` (`findOpenManifestCase`). The automatic
  online-order compare asks the same question before opening its own, so a hand report is not
  twinned later.

## Telegram (urgent)
Event **`inbound.manifest_discrepancy`** ("URGENT: manifest doesn't match the box", 🚨, group
Inbound issues): **on by default for PH and admins**, switchable in the bell panel. One message
per report: store / order # / tracking, manifest vs box and the gap, the rows that differ, the
note, and each photo as a link; the button opens the report on the reader's own copy of the page.
It does NOT also fire `inbound.issue_reported`.
- **Re-ping after 1 h** if nobody took it (`MANIFEST_REMIND_HOURS`, the inbound-issues worker,
  production only, once per case). Other cases keep their 4 h.
- It is in the daily inbound-issues summary like any open case.

## On the Inbound Issues page
A `manifest` or `online_order` case is drawn with its own pieces inside the normal case card
(`isManifestCase`): **Manifest lists N · in the box M** with **SHORT by N** / **N EXTRA** / "same
count, different pairs", the typed rows as a table (the ones that differ in red), the photos in
their groups (shipping label · boxes · manifest · added later), an **Urgent** chip while nobody
has taken it, and "Manifest report" / "Found by the app". Every case action (Take it, Waiting,
Ask the warehouse, Resolve, Photos, Copy for supplier) is right on the card: no second page.
On **New** the urgent ones are listed first.
- **One order, one card** (owner, 2026-12-04: *"some inbounds have the same order number, from the
  same supplier — consolidate them into one card"*). Reports whose **order # AND store / supplier**
  are both known and equal (letters and digits only, of any alphabet, any case: *Macy's* = *Macys*,
  *Foot Locker* = *FootLocker*, *Nike™* = *Nike*; symbols are dropped, never spelled out; an accent is part of the letter and is
  kept — `sameKey`) are shown as one card. The store and the order # are taken as **one pair from one
  source** (`reportIdentity`): the report's own order # with its own store, else the linked online
  order's store + number unless the report names a different store. The report records where its order # came from
  (`manifest-report.js`, JSON keys, no schema change): **`manifest.orderTyped`** = read off the slip
  (it goes with the slip's store whatever the parcel is linked to); **`manifest.orderStore`** = taken
  from the order on file for the tracking number, with that order's store (the slip names another
  store → the report stands alone). Reports saved before 2026-12-04 have neither: if the linked
  order of another store carries the same number, they stand alone. The form offers the on-file
  order # only when the slip's store (as typed when the lookup answers) is blank or that order's store,
  and sends **`orderNumberFilled: true`** while the number it filled stands unedited: that is saved as
  `orderStore`, not `orderTyped`, and the server ignores the filled value itself and takes the number
  again from the parcel's own order on file (a number left over from a tracking number typed earlier
  is never saved; the form also clears it when the tracking number changes). The store is handled the
  same way (**`storeFilled`**): an unedited filled store is cleared on a tracking change and re-derived
  by the server. They are shown as one card
  (`OrderGroup` in `InboundIssues.jsx`; `groupManifestReports` / `groupSummary` in `src/lib/manifestReports.js`): the
  order on top, how many cases and their states, then each parcel as its own block (the full
  case: tracking, rows, photos, owner and every action). **Display only: the cases are untouched**, each is
  still taken and resolved on its own; **✋ Take all N** (2+ untaken) is the same `claim` once per
  parcel. No order # → never grouped. Grouping is within the tab being read (a taken parcel and an
  untaken one of the same order meet on **All**). The "all together" pair total shows only when
  every report in the card is a hand report: those count their own parcel and add up, an app find
  is counted against the whole order. Equal totals read "same total — see each parcel"
  (`groupGapWords`), never "different pairs": one parcel short and one over cancel out. Tab counts
  and the home badge still count **cases**, not cards.
- **Take all**: one run at a time; while it is in flight every Take button is off. What could not
  be taken is named by number with the server's reason on its own line (`claimErr`,
  `role="alert"`), which a list refresh does not clear; what was taken is said beside it. The
  refresh after it reads the tab **on screen** and a late answer never replaces a newer one
  (`reads`). A `?id=` that cannot be read says so (`Case #N could not be opened`) and shows no
  other case in its place; while it is being read the page shows "Opening case #N…".
- Home: the Inbound Issues card carries **Urgent** (`manifest_reports_new`, untaken `manifest` +
  `online_order` cases) beside New / Warehouse to-do / Open. There is one "Inbound issues to take"
  line; the separate manifest line and card are gone (the same case was counted twice).
- The list endpoint `GET /api/inbound-issues/manifests` and `listManifestReports` were removed.

## Tests
`e2e/manifest-reports.spec.js`: both photos required, a real difference required, supplier role
403, the case's fields, duplicate → 409 with the case id, no-tracking report, list + PH claim,
badge count, the old link redirecting, the card and the form's messages, **the two piles (API
`from=` and the page)**, PH's copy of the page, one card per order (grouping rules + Take all).

## Not yet
- The alert links the photos; it does not attach them as Telegram pictures.
- No "report it" shortcut inside Receive New (Inbound Issues is one tap from Home).
- Reporting does not change an online order (count in / refund follow-up stay on Online Orders).
