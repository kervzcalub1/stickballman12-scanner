# eBay packing slips — eBay page → **Orders** tab → "Download packing slips"

Built 2026-12-03 (owner: "select the eBay orders and generate its packing slip"). Same page and
same ticks as the pick list (`ebay-orders.md`): tick orders → **Download packing slips (n)** → ONE
PDF, **one order per 4 x 6 in page** (the shipping label's stock), saved by the browser — no print
dialog. PH + admin.

**The basis is the slip eBay itself generates** (store, ship from / ship to, order #, item, the
money rows). What ours adds, because eBay's leaves it out:
- the **size** and the **style code (SKU)** of every shoe, on the largest line of the slip;
- the store's **coupon** — headline, code, short link, QR code. **No "valid until" date** (owner);
  switch the coupon off in the settings when it ends.

## Where the data comes from
- **The buyer's address is not in our database** (`ebay_orders` holds the buyer's username, the
  lines and the money). `POST /api/ebay/packing-slips { orderIds }` reads those orders from eBay
  **at that moment** — `fetchEbayOrdersByIds` (`api/_lib/ebay.js`): Fulfillment
  `GET /order/{id}?fieldGroups=TAX_BREAKDOWN`, **one call per order**, 6 at a time (eBay ignores
  `fieldGroups` when `orderIds=` is used, and the fee rows need it; a 404 = "eBay did not return
  it"; any other refusal fails the whole request and **the workers stop taking ids at once** — a
  rate-limited batch does not go on spending calls; `{ get }` is the test seam) — and returns the slips straight to the browser. **Nothing from it is stored or logged.** So the address is the one eBay holds when
  the slip is made, and a slip cannot be made while eBay is unreachable / not connected (409 / 502
  with a plain reason; nothing is downloaded).
- `slipFromApi(order, copy)` (`src/lib/packingSlip.js`, pure) turns one eBay order into a slip:
  - **ship to** = `fulfillmentStartInstructions[].shippingStep.shipTo` (name, address lines,
    "City, ST, ZIP", country in words, `shipToReferenceId` when eBay sends one — the
    authenticator's `evtn:` reference — and the phone);
  - **SKU** (owner's rule, 2026-12-03): **the code in the eBay title first** (`titleStyle` — in
    brackets, after " - ", or bare in the unmistakable `XXXXX-123` shape), **else
    Shopify's style code** (`shopifyCopyForSkus`, when it is a code), else the listing's own SKU.
    The title is what the buyer ordered; Shopify's copy can hold a shortened code (`DD1391` for
    `DD1391 100`) or the other of two. "Is a code" = `styleCode()`: every chunk holds a digit (or
    a long first chunk + a 2-3 capital colour tag, `1L80191301 BLK`), 5+ characters, not a shoe
    size (`10.5W`, `10M/11.5W`, `42 2/3`), not a bare year, a trailing year dropped (`CI1694-001 2024` → `CI1694-001`),
    printed in capitals. So `(2E WIDE)`, `(SIZE 10)`, `(10.5W)`, `(2024)` are never a SKU (the
    pick list's `styleFromTitle` is more permissive and unchanged — the two can differ).
    The code's bracket is taken off the title, since it is printed on its own line. **Size** = the buyer's variation, else
    Shopify's size when it is a SHOE size (`sizeLike`: `8.5W`, `US 10`, `10 1/2`…; `Default
    Title`, a colour, `2E Wide`, or a bare letter like `M` — which can't be told from a width —
    are not → the person is asked);
  - **money rows**, in eBay's order, **each charge once**: Subtotal · Discount · Shipping
    (`pricingSummary.deliveryCost`) · eBay shipping (eBay collected)
    (`lineItems[].ebayCollectedCharges.ebayShipping` — when that amount is also inside
    `deliveryCost` it is ONE row, not two) · Shipping discount (`deliveryDiscount`) · Sales tax
    (only the part of `pricingSummary.tax` BEYOND what eBay collected — the summary's tax is the
    order's whole tax) · Sales tax (eBay collected) · each fee eBay collected
    (a `taxType` with FEE/CHARGE in it; `ADDITIONAL_FEE` prints as "Retail delivery fees") · Other
    fees (only what `pricingSummary.fee` holds BEYOND the line fees) · Adjustment.
    **Order total = the sum of the rows printed** (both of the owner's sample slips: 68.00 + 14.95
    + 5.27 = 88.22; 114.00 + 14.95 + 6.41 + 0.31 = 135.67), and it is **checked against eBay's own
    `pricingSummary.total`**: agreeing with or without what eBay collected for itself (tax, fees,
    its shipping) is fine; any other difference — to the cent — is a **problem** on that slip.
  - **`problems[]`** — what a person must look at before the slip goes in a box, shown in red per
    order after the download: eBay sent no full name + street (old orders are redacted); the
    address has characters Helvetica cannot print (`printable()` — accents fold to plain letters,
    Japanese / Cyrillic do not print at all); the total disagrees with eBay's. For the two address
    cases the slip itself prints **CHECK ADDRESS ON EBAY** under SHIP TO (`address_ok: false`).
    Also a problem: **a shoe with no size, or no SKU** (eBay sends a size only for a listing with
    variations; a listing can have no style code and no custom label) — named with its title, the
    slip prints `Size: -` / `SKU: -`. `address_ok` is set from the address checks themselves, never
    from the wording of a problem.
  - A contact person AND a company are both printed. Fractions are written out (`123½` → `123 1/2`,
    size `10½` → `10 1/2`) — the font has no ½ and the generic fold would print `1231 2`.
- **Missing SKU or size → the person types it before the PDF is made** (owner, 2026-12-03). After
  the read from eBay, `slipGaps()` lists every shoe with no SKU, no size, or an *unsure* SKU; the
  strip opens **"Fill in what's missing"** (one box per missing thing, order # + shoe in its label)
  and `applySlipEdits()` prints what was typed. A box left empty keeps `-` and its red warning;
  closing the form makes no PDF. Only the fields asked for can be set. Nothing typed is saved —
  it is for that PDF only (fix the listing / Shopify to stop being asked).
  *Unsure SKU*: when **Shopify's copy can't be read** (`copyFailed`), a SKU that then rests only
  on the listing's own number is `sku_unsure` → asked about with that number pre-filled: left as
  it is = still flagged; emptied = prints `-`; changed = settled. Typed values are tidied (a
  pasted non-breaking hyphen / en dash → `-`) and one the font can't print is refused in the form. A successful lookup with no row is the normal fallback and asks nothing.
- At most **100 orders a PDF** (`MAX_SLIPS`); ids are checked (`^[0-9A-Za-z!-]{6,40}$`) before eBay
  is asked. Slips come back in the order the ids were sent — **the Orders table's order as shown**
  (late first), not the order the boxes were ticked; an order eBay does not return is **named** on the
  page ("eBay did not return 1: …"), and one eBay now shows cancelled is named too.

## Settings — `app_settings.ebay_packing_slip` (JSON)
"**Coupon & slip settings**" on the strip (PH + admin): print the coupon yes/no, headline, coupon
code, the link the QR opens, the short link printed under the code, the small print, and **ship
from**. `GET /api/ebay/packing-slips` reads (`settings`, `damaged`, `version`), `POST { settings, version }` saves.
- **Saving refuses what will not print exactly as typed** (`slipSettingsProblems`, limits in
  `SLIP_LIMITS`): code 30 no spaces, short link 60, QR link 240, headline 40, small print 80, ship
  from 6 lines of 40, store link 60. Links are plain ASCII only (an accent would print as another
  address, and in a QR each one costs several bytes — 240 one-byte characters = at most 61
  modules = still 3 dots a module in the tight layout). Our own words must come out of the
  printer's font unchanged (`printsExactly`: "Save €10" would print "Save 10" → refused). Nothing
  of ours is ever cut with "..." on a slip; a link's trailing "/" is printed.
- **Only a row that was never saved gives the defaults.** A stored value that is not one of our
  own saves (`slipSettingsSaved`: empty, not JSON, wrong shape, `on` not a boolean…) answers
  `damaged: true` and slips are refused (409) until the form is saved again; a failed read is a
  500. A switched-off coupon is never printed because the settings didn't load.
- **A stale form can't undo someone else's save**: the form posts back the `version` it opened
  with (a hash of the stored value); if the row changed since, the save is a 409 "Someone changed
  the slip settings…". The write itself is conditional too (`setSettingIf` in `db.js`: UPDATE …
  WHERE value = what was read / INSERT … ON CONFLICT DO NOTHING), so two saves in the same
  instant can't both land.
- **A save carries the whole form** (a coupon switch that is really `true`/`false`, a ship-from):
  a partial or mis-typed body (a missing coupon field, `"on": "false"`) is refused ("Settings are
  incomplete"), never filled in from the defaults. A link must also parse as a web address with a
  real host (`https://ebay.us:7FfXI0` is refused). **On = printed**: the coupon prints when it has
  a code, a QR link or a short link, and "on" with none of the three is refused on save.

## The page (`layoutSlip`, pure → drawing ops; `packingSlipPdf` draws them with jsPDF)
288 x 432 pt, 0.2 in margins, **Helvetica-Bold only, pure black, nothing under 9 pt** (thinnest
stroke 3.0 dots at 203 dpi — the pick list's thermal rules), rules ≥ 1.5 pt. Top to bottom: store
name + link + "PACKING SLIP" with the store QR · **SHIP TO** (11 pt, wraps for as long as it needs —
an address is never cut) beside SHIP FROM (9 pt) · **Order: #** (12 pt), order date (EST), buyer ·
each shoe: name (≤ 3 lines), **`SKU: …` left and `Size: …` right at 13 pt**, `Qty: n x $price` and
the line total · the money rows and **Order total** · the note about eBay-collected tax · the
coupon at the foot of the page behind a dashed rule.
- **Two densities** (`DENSITIES`): roomy first; if that would push the coupon or a shoe off the
  first page the slip is laid out again `tight` (still ≥ 9 pt; SKU/size 12 pt). If even that runs
  over, the roomy one is used and the order **continues on a second page** ("Order: # (continued)");
  an item is never split, and the coupon goes on the order's last page (a page of its own if it must).
  So a PDF can have more pages than orders — the strip names each such order with its count
  (`slipPageCounts`: "3 pages in the PDF — more than one for: 12-… (2 pages)"). Typical one-shoe
  orders, including the long authenticator address, fit one.
- **Ship from** sits beside SHIP TO in the usual case. When ship-from wraps past 9 lines in that
  column, or ship-to past 14 (eBay's fields allow a freak), the two are **stacked full width**,
  every line checked against the page, continuing on the next sheet — nothing of an address is
  ever dropped. A **SKU or size** too long to share a line wraps whole on its own lines.
- **QR codes are drawn as black rectangles, not a picture**, and `qrPlace` rounds a module DOWN to
  a whole number of 203-dpi dots and starts the code on a dot — every module the same size on the
  printer when printed at 100 %. Store QR 4 dots a module; coupon QR 4 (roomy) / 3 (tight). The
  coupon QR keeps 9 pt of white above it (a reader needs 4 clear modules; a dashed rule too close
  made it unreadable in testing). Encoded with `@zxing/library` (already in the app), level M.
- File `packing-slips-ebay-<EST day>.pdf`.

## Tests — `e2e/packing-slip.spec.js`
The eBay → slip mapping (both sample orders' totals), the layout numbers and bounds, address never
cut, long order → 2 pages, coupon off, no "valid until" anywhere, QR dots + read-back with a QR
reader, the PDF read back with pdf-lib + pdf.js, the endpoint's role / settings / id guards, and the
Orders tab (download, EST file name with the browser in Manila, missing order, refusal, settings
form, phone width). Every buyer and address in it is invented.

## Not verified / not built
- **Never run against the live eBay account** (dev is not connected). The field names are eBay's
  documented ones; on the first real slips compare the money rows with eBay's own slip — the
  eBay-shipping row and the fee row's name are the two read from documentation only. A total that
  disagrees with eBay's is flagged per order, so a wrong guess shows up as a red note, not a
  quietly wrong slip. `fetchEbayOrdersByIds` is tested with an offline transport only.
- A non-Latin address cannot be printed (no Unicode font is embedded): it is flagged, not drawn.
- Never printed on the real thermal printer; print at 100 % ("actual size"), not "fit to page".
- Not built: the shipping label itself (eBay makes it), one PDF with label + slip interleaved,
  slips for SHEIN / POIZON, the eBay logo and the store's feedback line from eBay's slip.
