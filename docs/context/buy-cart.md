# Buying requests — approved money out, verified inventory in

> **Renamed 2026-09-11.** It was "Gift-card buying", which named the FUNDING and not
> the process — nobody here is buying a gift card. A buyer asks to purchase stock, we
> approve it, the desk funds them with cards to spend in the shop, they ship, we
> receive and reconcile. The cards are step 3 of ten. **Copy only**: the routes
> (`/buy-carts`, `/ph/gift-card-buying`, `/buying`), the tables (`buy_carts`…), the
> handlers (`api/cart/*`) and the `BC-####` codes are all unchanged.

Screens: `src/screens/BuyCarts.jsx` (queue) → `src/screens/BuyCart.jsx` (one request),
with `src/components/BuyCartAdd.jsx`, `BuyCartCosts.jsx`, `BuyCartGiftCards.jsx`,
`BuyCartReceipt.jsx`, `BuyCartPack.jsx`, `BuyCartTasks.jsx`.
Endpoints: `api/cart/*` (21). Shared rules: `api/_lib/buycart.js`. Crypto:
`api/_lib/secrets.js`. Receipt parser: `src/lib/receiptParse.js`. Queries: the
`buy_carts` section at the end of `api/_lib/db.js`. Routes: **`/buy-carts`** (warehouse/admin),
**`/ph/gift-card-buying`** (PH) and **`/buying`** on the supplier portal. E2E: `e2e/buy-cart.spec.js`.
SOP: `src/lib/sop/articles.buycart.js`.

## What it is
The written process the floor asked for, made enforceable. A buyer asks for gift
cards, somebody approves what the money may be spent on, a desk releases the cards, a
receipt comes back, and somebody who was not involved checks that the money and the
goods agree. It exists to close one loop: **there must never be a path where a person
requests funds, spends them, and nobody independently verifies what happened.**

**Its back half already existed.** A purchase order's `po_lines` ARE "expected
inventory"; PO reconciliation already compares expected against what physically
arrived; 17TRACK already watches the parcel. So this carries steps 1–7 and then hands
off — the parsed receipt raises a PO, and `buy_carts.po_id` is the seam. Building a
second expected-inventory system beside `po_lines` would have given the company two
answers to "what are we still waiting on", which is worse than none.

```
BUY CART (new)                          PURCHASE ORDER (existing)
1 Request      buyer lists pairs + the buy call
2 Approval     either staff side, per line or bulk
3 Funding      gift cards, or a company card charge
4 Receipt      buyer uploads — required
5 Parse        paste / PDF / OCR → review table
6 Pack      ─────────────────────────►  po_lines, ONE MANIFEST PER BOX
                 each pair into one box   (a box holds many pairs)
7a Money audit  cards/charge vs receipt  8 Ship + 17TRACK
7b Goods audit  receipt vs received      9 Receive box by box
10 CLOSED ◄──────────────────────────────  Reconciled
```

## Download CSV, per request (2026-12-09)
Every request page has **Download CSV** in the header actions (`src/lib/buycartCsv.js`,
file named `BC-####.csv`). **One row per pair line** (shoe + size), and **twelve columns,
the owner's list** (simplified the same day; the first file had 28): `BC Request #` · `Buyer` ·
`Store` · `SKU` · `Size` · `Quantity` · `Decision` · `Shelf Price` · `Cost` · `Call` · `Profit` ·
`ROI %`. **Sorted by decision inside each request:** Approved, then Declined, then Not buying,
then Pending; the page's shoe + size order is kept inside each group. Built in the browser
from the cart the page already holds — **no new endpoint**, so it carries only what that
viewer may see: a **buyer's file stops at Shelf Price** (no Cost / Call / Profit / ROI; their
copy is already stripped by `redactCartForViewer`). Blank is not zero. No gift card data is
in the file. Unit test, no DB: `e2e/buycart-csv.spec.js` (in `playwright.pure.config.js`).

**Several at once, from the list** (same day): the queue (`BuyCarts.jsx`) has a tick box on
every request (table column + beside each phone card), **Select all (n)** and **Download CSV (n)**
→ ONE file, `buying-requests-<EST day>-<n>.csv`, the same columns, each request's rows together
in list order (`buyCartsCsv`). The list rows carry no pairs, so each ticked request is read
in full first through `cart/get` (4 at a time, `readCartsForCsv`) — still no new endpoint,
still the viewer's own redacted copy. **All or nothing:** one request that can't be read →
no file, an error instead (a file short of a request would read as complete). A request with
no pairs keeps one row with its own facts. Only ticks on requests currently in the list count;
the list is capped at 100, so that is the most one file holds (and under `cart/get`'s 120/min).

## Whose turn — the UI pass of 2026-09-25
Every role used to open a request and hunt for their part. What changed:
- **Next step line** under the progress dots (`nextStep` in `src/lib/buycartRules.js`,
  drawn by `NextStep` in `BuyCart.jsx`). It reads the status plus the viewer's draw-flags
  (`isBuyer`, `canDecide`, `canIssue`, `canAudit`) and says either **Your turn** + what to
  do + a button that scrolls to the section (`#bc-sec-add|lines|cards|receipt|pack|audit|goods|checks`),
  or **Next** + who we're waiting on. Pure function, tested in `e2e/buy-cart-next-step.spec.js`.
  It draws nothing new — it points at controls that already exist.
- **Closing conditions** groups are `<details>`: a group opens only once it is answerable
  (money from `funded`, goods from `receipted`) and still has something outstanding;
  before that it's one line with its count and "not yet".
- **Close / reconciled** is drawn only in `receipted`/`audited` — it used to sit primary
  and disabled from day one.
- **List**: **Open / Finished / All** tabs (`?view=`, default open; server-side `view` on
  `api/cart/list`, ended = `BUY_CART_DONE` = closed · cancelled · written_off · denied).
  Picking a desk's queue count overrides the tab. The desk a viewer holds says **Yours**.
  Status is the second column; a request with nothing approved/funded shows "—" not
  `$0.00`; with no purpose the Buying column shows the pair count.
- **Lines on a phone** stack into one card per pair (`data-label` on each cell) instead of
  a 620px table scrolled sideways that hid qty, price and approval.
- History: removals no longer write `×null`; old rows are cleaned on render.

## The naming trap, first
Our `supplier` role is the process's **BUYER** — the person who goes to the shop (and
who also ships us the boxes, which is why they hold that role). The process's "gift card
suppliers" are a **different set of people**: whoever holds `issue_gift_cards`. Nothing
user-facing here says "supplier" for either — it says **Buyer** and **Gift card desk**.
Two different people read as one is how a separation-of-duties control quietly stops
being one.

## Privileges — the control, not a convention

The three staff-side duties are **privileges, not roles**, and that distinction is the
design. They shipped briefly as roles and it was wrong: `users.role` is a single column,
so making them roles forced them to be *alternatives* to being warehouse or PH. In
reality the card desk is a PH team member who also does that, and the auditor is an
admin who also does that. A job title and a permission are different things.

`users.privileges TEXT[]`, set from **Check Access** as checkboxes beside the role
dropdown (`api/admin/review.js`, `decision:'privileges'` — the whole set at once, so
unticking is as ordinary as ticking).

| Privilege | Lets you |
|---|---|
| `approve_buying` | decide what company funds may be spent on; raise the PO; cancel |
| `issue_gift_cards` | record cards, release them, upload card images, read a code |
| `audit_buying` | record the spend and close a transaction out |
| `request_buying` | **the buyer's side (2026-09-15)**: see the Buying Requests card on the supplier portal and use `api/cart/*` at all |
| `audit_po` | **not a buying duty (2026-10-23)**: Mark a STORE order audited (`po/audit`, `docs/context/purchase-orders.md` → Store orders). Same privilege model; `hasAnyPriv` ignores it (`notBuying`), so it draws no Buying Requests card |

- **admin/superadmin hold all four implicitly** (`isPrivileged`), and are never looked up.
- **A `supplier` can hold only `request_buying`.** `setUserPrivileges` and `db:setup`
  both strip the three staff duties from a supplier row (`ARRAY(SELECT … WHERE p =
  'request_buying')`). A buyer with `approve_buying` would sign off their own request,
  which is the single thing this process exists to prevent — so it is enforced in two
  places, not asked politely of the UI.
- **Buying is switched on per supplier, not per role.** Most suppliers only ship boxes.
  `requireBuyerAccess(req, res, user)` (`buycart.js`) sits right after the role check on
  every one of the 15 `api/cart/*` endpoints a supplier can reach (`list`, `get`,
  `create`, `line`, `submit`, `receipt*`, `file*`, `comment`, `pack`, `gc-reveal`,
  `raise-po`): staff and admin pass straight through, a supplier is looked up fresh and
  answers **403 "Buying requests aren't switched on for your account"** without it. The
  supplier portal draws the card, and serves `/buying`, only for `hasPriv(user,
  'request_buying')` (a typed `/buying` lands on home). Check Access offers a supplier
  exactly that one checkbox (`BUYER_PRIVILEGES`) and staff the other three
  (`STAFF_PRIVILEGES`); `hasAnyPriv` — what draws the staff Home card — counts staff
  duties only. Guarded by the last test in `e2e/buy-cart.spec.js`.
- **Any staff account can READ a request.** What they may *do* is the gated part.
  Hiding the ledger from the floor would make the process opaque without making it safer.

### Read fresh, every time
`hasPrivilege` queries the database on every privileged call. That is a deliberate
divergence from the rest of the app, which trusts the signed token and never looks a
user up.

A role rides in the token because a job title does not change mid-shift. **A permission
over company money does**, and revocation that waits for the next sign-in is not
revocation — an account you untick this morning would keep spending until it happened to
sign out, which could be days. The cost is one small indexed read on a handful of
low-traffic endpoints. Guarded by an e2e test that revokes a privilege underneath a live
token and asserts the next call is refused.

`login.js` still puts `privileges` in the **client** payload, for drawing cards and
buttons only. Nothing trusts it. A stale list costs a button that answers 403 — which is
also what an already-signed-in user sees until they sign in again after this ships.

### The audit sign-off still needs its own guard
`requireAuditPrivilege` = `audit_buying` **plus** "not the account that approved this
request". Under the privilege model that second half matters *more* than it did under
roles: one person can now legitimately hold both approve and audit, so "a different
role" is no longer any guarantee at all. Check Access says so out loud when someone
holds both.

- **It compares `actorKey`, never the raw id.** The id alone was the first version and it
  was **broken for the accounts it mattered most for**: the env `admin`/`superadmin` have
  no `users` row, so their id saved as NULL and the check silently never fired.
  `actorKey()` is the row id for a real account and `env:<username>` otherwise. A control
  that is off for its most privileged user is not a control.

### Where each holder finds it
- **warehouse / admin** — Home → *Buying Requests* (`/buy-carts`), drawn only for a
  holder.
- **PH team** — PH home → *Buying Requests* (`/ph/gift-card-buying`). PH has its own app
  and never touches the staff router, so it needs its own route; without one a PH member
  ticked for gift cards had nowhere to go, which is the exact case the model exists for.
- **buyer** — supplier portal → *Buying Requests* (`/buying`).

## The money
**Funding target = Σ (shelf_price × qty) over APPROVED lines + the sales tax declared on the
cost stack (`cost_stack.taxPct`).** $100 approved at 8.25% → **$108.25** on the cards. **Nothing
else:** tips (stack and per-shoe premium) and shipping are internal, for the audit, and are never on
the cards (owner's rule, 2026-11-05). `buy_carts.funding_target`, recomputed by `recalcCartMoney`
with every change to the lines, the cards or the stack. `fundingTarget(cart)` in `buycart.js` is
what every consumer reads — the gift-card release check, the `cards_recorded` closing condition,
the panel, the Telegram summary, the issuer DM. `fundingBreakdown` / `fundingWords`
(`src/lib/buycartRules.js`) give the parts: "$108.25 to fund ($100.00 shelf + $8.25 tax)".

- **The supplier sees it.** `cost_stack` is still stripped from a buyer's copy (discounts, cashback
  and tips stay ours), but `funding_tax_pct` and `funding_target` are not. The request page's money
  strip reads Approved · Tax (8.25%) · **Gift cards needed**; the list has a **Needed** column; the
  gift-card panel prints shelf + tax; a request with no rate says "Tax none declared".
- **Until the cards are released the target follows the rate.** A corrected tax moves it, and the desk
  is told the new amount (`cart/costs` → `notifyIssuersIfReady`, once per amount).
- **From `funded` on it does NOT follow the rate.** An auditor correcting the tax off the receipt is
  stating what it cost, not asking for more money. The target moves only by what the approved pairs
  moved (a top-up pair, a pair X'd out, a quantity changed after the cards — `cart/line-qty`), taxed at the rate of the day — that is why the tax printed is
  `target − shelf` in dollars, with the % shown only when it really produced those dollars.
- **`db:setup` brings requests whose cards are not out yet to the rule, and leaves released ones
  alone.** Requests released under the old rule keep their shelf-only figure, so none suddenly reads
  short; a top-up on one is taxed on the new pair only. Never overwrite a released request's target
  in `db:setup` — a top-up's tax is in that figure and can't be derived from the row.

**History:** 2026-09-16 shelf + tax → 2026-10-02 shelf only → **2026-11-05 shelf + tax, again.**

## Shoes on the receipt that aren't ours (2026-11-05)
The cashier can ring the buyer's own pairs up with the approved ones, so the receipt and its total
carry shoes we never paid for. **The auditor or approver** ticks those rows and removes them with a
reason (`cart/receipt-remove`). The buyer can't, because it lowers what they have to account for.
- **Kept, not deleted:** `removed_at/by/reason` on the row. `cart.receiptLines` holds live rows only;
  `removedReceiptLines` holds the rest. **Put back** undoes it.
- **Total:** `receipt_total` is the adjusted figure, so the audit, balance and close checks follow it
  by themselves. The printed figures stay in `receipt_printed_*`, set only while a row is removed.
  Removed rows take their **share** of the printed total, so their tax goes too (`receiptAfterRemoval`).
- **Order:** with a PO raised, its order-level line drops by the same qty. Refused if the pair is
  already on a box's packing list. Whole rows only: a row with qty 3 comes off whole.
- **Re-reading is refused** while a row is removed, because saving replaces every row.

**Auditors download cards too:** the all-cards PDF and the card files, once released. Show code on a
single card stays with the desk and buyer. The PDF download is on the trail under their name.

## A size is required (2026-11-06)
The market read, payout and profit are all per size, so `cart/line` refuses a new line with no size
for anyone, buyer or staff, and for stand-ins like "n/a" or "-". An edit can't clear a size. The form
holds Ask until a size is picked, and **Size not listed?** lets the buyer type one, because a new
release can come back from the catalogue with no sizes at all. Lines saved before this keep their
blank size (`no_size` in `cart/stock` still answers for them); the buyer can fill it in while the
line is pending, which prices it.

## Re-reading a saved receipt (2026-11-06)
**Re-read the receipt** used to open an empty table, so the list looked erased. It deleted nothing,
but the only way to a new reading was uploading the file again.
- It now opens the saved rows, ticked, with the saved figures, and offers **Read this email** and
  the email and paste boxes. A warning says Save replaces them and Cancel keeps them.
- **Refused once a PO exists** (`cart/receipt`, 409): the order is raised from these lines and saving
  doesn't touch it, so a new reading would leave it expecting the old list. Taking shoes off with
  `cart/receipt-remove` is the way to change a receipt after that, because it moves the order too.
- The button gives way to the reason after the audit, with shoes removed, or with a PO. An upload in
  those states still files the evidence, with no review table.

## What a pair from a request costs (2026-11-06)
Owner's formula: **shelf price, less the gift card and other discounts, + tax + tip + shipping ÷ pairs.**
Shipping is **per label**: 3 labels at $8.25 = $24.75, shared across all 30 pairs = $0.83 a pair.
- **Where:** `presetForShipment` answers for an order raised from a request with that request's costs
  (`via: 'request'`), so receiving and Costs → Fill costs from POs both follow it. Other orders keep
  the supplier preset, and there `shippingAmt` is still per pair.
- **Whose numbers:** the request's own `cost_stack`, including the desk's corrections, so each
  supplier and each request has its own. Each shoe uses its own approved shelf price (shoes differ by
  store), not the receipt's, so a store discount isn't taken twice. Unmatched shoes use the receipt's.
- **Tip:** the request's, plus a premium tip only if it was approved.
- **Labels:** the order's labels, not counting replacements. Removed receipt rows don't count as pairs.
- **At approval there is no shipping** in the cost or the buy call (`repriceLine`), because labels
  aren't known yet. A line priced before this keeps its old figure until it is re-priced.
- **A pair's cost is written once.** Pairs already costed stay as they are; a label added after a
  pair was received doesn't change that pair.

## A shoe photo is required, at every step (2026-11-06)
The add (buyer) and the close already asked for one. Added after a buyer's request reached the desk
with no picture:
- **Approving is refused** for a shoe with no photo (`decideLines`, so the screen and Telegram alike).
  This covers a line a desk added and one from before the rules.
- **The last photo of a live shoe can't be removed** (`cart/file-delete`), by anyone.
- **A photo has to be one:** `cart/file-attach` reads the uploaded bytes and refuses anything but
  JPEG, PNG or WebP, and removes the object. A row alone used to satisfy the check.

A Telegram card still goes out as text with "⚠️ Photo unavailable" if the picture can't be sent.

**Why a photo could look missing when it wasn't:**
- **Telegram:** a card over the 1,024-character caption limit (many sizes, market sales per size, a
  premium note) dropped the picture with no warning. The photo now goes first and the card follows
  with the buttons. The card's message id is still what replies attach to.
- **The screen:** every row fetched the full-size file separately, so a long run could sit on
  "photo…" or fail until a refresh. `shotUrl` now fetches each photo once and retries a failure.
- **A dropped connection (2026-11-12, "Photo unavailable (fetch failed)"):** `fetch failed` is Node's
  error for a connection that broke with no answer, on either the R2 read or the Telegram upload.
  Nothing retried, so one drop lost the picture for good. Now (`photoStep` in `api/_lib/telegram.js`)
  the **R2 read** is tried up to 3 times on a reset or timeout (a TLS refusal or an unknown host is not retried). The **Telegram upload** is retried
  only when the connection never opened (temporary DNS, refused, connect timeout): a drop mid-upload may
  have landed, and a second copy would be a second card with live buttons. The warning now names
  the step and the code, e.g. `fetch failed · ECONNRESET — reading it from storage`. The full
  cause is logged as `[telegram] card photo dropped`.

## The desk's card files are the desk's (2026-11-06)
The PH team uploads card files, and some are bad. The supplier sees none of it.
- **Server:** `redactCartForViewer` strips `gift_card` files, each card's `label` (usually a file
  name) and the trail events naming them. `cart/file` answers 403 for a supplier on a card file.
- **Other staff need the duty too (2026-11-06).** A warehouse or PH login could open any card file by
  its link. `canOpenCardFiles` now allows only `issue_gift_cards`, plus `audit_buying` once the cards
  are released; admins hold both. `cart/get` leaves the file rows out for everyone else. They still see
  each recorded card's last four and balance. `preset_id` is also cleared from a supplier's copy.
  **A premium tip still reaches the supplier on purpose:** they type the proposal themselves.
- **What the supplier has:** the recorded cards, masked, with Show code, and **Download all (PDF)**.
- **The desk** can **Delete** a file with two taps (`cart/file-delete`, `issue_gift_cards`). Recorded
  cards stay. The removal is on the trail.
- **The PDF is recorded cards only.** A picture matching no card used to print on its own page; now
  it doesn't. The PDF no longer prints the label. A card whose file was deleted prints without a picture.

## Approver and supplier feedback, Nov 6 (2026-11-06)
- **Not in warehouse yet, on every card** (`src/lib/notHere.js`, `notInWarehouseForSku`): the shoe's pairs in every
  size that are approved, bought or shipped and not received, so the same sizes aren't approved again tomorrow. Each
  pair counts once: approved lines until the request has a receipt, receipt lines until it has a PO, PO lines until
  received (order's own list over its boxes, replacements left out, arrival by items or by received box, whichever is
  larger). Online orders not counted in are included too. Open requests and orders from the last 30 days only
  (`NOT_HERE_DAYS`, the owner's number), because older ones are stuck rather than coming. Also on the request page
  above the lines, in the card's words (`cart/not-here`, `NotHere`), for staff only: it crosses every supplier, so a
  supplier gets a 403 and sees only their own Qty column.
  - **Names the request(s)** (owner, 2026-11-13): `Approved, not bought yet: 9.5 ×1, 11 ×2 (From BC-13, BC-14)`. The
    label is the request's own `cart_code` (`BC-<seq>`, the column default — NOT `BC-<id>`; `BC-<id>` is only a
    fallback if a row ever had none), each request once, oldest (lowest id) first. `notInWarehouseForSku` returns
    `cart_id` + `cart_code` on the approved and receipt rows; `notHereSummary` puts `requests` (+ `orders`) on each
    stage. **Bought, not shipped yet** names the receipt's request too, and when a PO's unpacked pairs share that
    stage it says so — `(From BC-13 + a purchase order)` — so the order's pairs aren't claimed for the request. The
    PO-only stages (Shipped, and Bought with no receipt) and Online orders name no request.
- **No quantity means 1.** `8`, `8, 9`, `8 9`, `8 and 9` and `8-10` in a reply are one pair each, and the answer says
  so. A dash with falling numbers (`9-3`) is still size 9, three pairs. On a one-size card a bare number is still how
  many, except the card's own size (`9` on a size 9 card is one pair; `9 pairs` is nine). On the screen, an empty Qty
  box approves 1. The browser states the 1, so `cart/decide` still refuses a call naming no number.
- **＋ Found more** (`cart/line` `{ more: n }`, own buyer, open list): a pending pair's in-store count goes up and its
  card is re-posted. An approved pair is left alone, because the money may be out against it. The extra pairs become a
  new pending line with a new card headed `➕ FOUND MORE`, so one size can have two lines. A turned-down or X'd-out pair
  refuses. Receipts compare by summing SKU + size, so two lines of a size add up.
- **＋ Found more of another size** (Andrew, 2026-11-10): the same modal has a **Size** box, defaulting to the row's
  size; `cart/line` `{ more, size, shelfPrice? }`. A size already on the request is handled exactly like Found more on
  that size's own row (its pending count goes up, or a new line beside an approved one, or refused if it was turned
  down / X'd out). A size not on the request is a new pending line with the shoe's photo, premium, tip and full box
  carried over, and the row's shelf price unless the buyer typed another. Never the UPC, which is per size. Its card is
  headed `➕ FOUND MORE, <buyer>: a new size of this shoe, size N`. The button now shows on every row while the list is
  open, so a turned-down size can still lead to another one.
- **Line order on the request page** (Andrew, 2026-11-10): approved first, then waiting on an answer, then turned down,
  then not buying (`linesByDecision` in `src/lib/buycartRules.js`). The sort is stable, so the server's shoe/size order
  holds inside each group. Display only.
- **The section is the APPROVED list** (owner, 2026-11-14; replaced "Groups once the list is closed", 11-10): the
  lines heading is **`Approved shoes · 48 pairs (5 SKUs) · of N lines asked`** (`none yet` when nothing is approved),
  and the approved pairs sit straight under it with no group row of their own. Then **Waiting for a decision** (open;
  approvers tick / type qty / approve there; it disappears by itself once nothing waits) and **Declined or not
  buying** (shut). ALWAYS grouped now, list open or closed. ✕ Not buying opens the declined group so the pair and its
  Undo stay in view. The open/shut state is per page view, not saved. A turned-down line's Approval column says
  **declined** (the DB status is still `rejected`). **Live:** the page re-reads on `buy_cart_lines` (`useLive`), so a
  pair approved on Telegram or by another approver appears within seconds; it is lit green for 4 s (`.bc-fresh`) —
  never on the first read of the page. With nothing approved yet, a "No shoes approved yet." row holds the place.
- **Pair and SKU totals** (owner, 2026-11-13): the lines heading says `Approved shoes · 48 pairs (5 SKUs)`, and the
  Waiting group heading adds `· N pairs (M SKUs)` (`pairTally` / `pairTallyText` in `buycartRules.js`).
  Pairs = the decided `qty`; SKUs = distinct style codes (one shoe in six sizes = 1 SKU). A pending line with no
  quantity yet counts no pairs, so a group with nothing decided shows SKUs only. "Not buying" (`skipped`) is in the
  bottom group, so it never counts as approved.

## Cards and notes the auditor adds (2026-11-06)
The Andrew case: he bought his own 10 pairs with his own gift cards, and the cashier rang everything up together.
The receipt then carries money that was never ours. `cart/audit-extras` (audit privilege, not the approver):
- **Add a card with a remark** (required): number or last 4, what it paid at the till, and **Personal** (the default).
  `personal` + `remark` on `buy_cart_gift_cards` (**needs db:setup**). Encrypted like any card.
- **A personal card is not company money:** outside `gc_total`, the funding check, the cards PDF and Show code.
  It counts toward what the till took. Suppliers don't receive it.
- **The sum** (`auditTarget`): with a personal card on file, all cards answer to the **printed** total, so taking the
  buyer's rows off the receipt as well doesn't count them twice. With none, they answer to the receipt total.
  So either way balances: personal cards on file (printed = ours + theirs), or just the rows taken off.
- Adding the card doesn't take the buyer's shoes off the receipt or the order; the panel says so.
- An unticked card is a company card the auditor found: it joins `gc_total`.
- **Audit notes:** an `audit_note` event, append-only, with who and when. Hidden from suppliers, as are personal
  card events.

## Filed is not read (2026-11-05)
Finding an email by order number FILES it at once (`receipt_at`, status `receipted`), but its rows
live only on the screen until someone ticks and saves them. A supplier who left at that point left a
request with a receipt on file, no lines, and `receipt_total` NULL, and the audit panel said "$0.00
against a $0.00 receipt — balanced". So:
- **`receipt_total` NULL is "not read in", never $0.** `cart/audit` refuses (409), the panel says so
  and disables **Record the audit**, and the next-step line sends the person to the receipt. The
  `parsed` closing condition already held such a request open.
- **Read this email** (`cart/receipt-email { cartId, fileId }`) reads the filed text with our own
  parser (`readingFromEmailText`, receipt-parser): no number to type, no Make run. The same parser is
  the fallback when Make's answer has no rows.
- **A pair with no style code stays as a row** with its note and UPC (`rowFromItem`); `cart/receipt`
  refuses to save it until someone types the code. It used to be dropped, so the rows came up short of
  the subtotal with nothing to say which pair was missing.

## The cost stack — and who may write it
A request's stack is snapshotted from the **buyer's** payout preset when it is opened
(`payout_presets.supplier_user_id` → `buy_carts.cost_stack`). Buyers do not manage their
own presets — an admin does — so **a buyer who has never been given one opens a request
with no stack at all**: every pair "lands at" exactly its sticker, no payout clears a
threshold, and the Call column is blank on every line. That is not an edge case, it is
what every new buyer's first request looks like.

So it can be stated by hand — `api/cart/costs.js`, `BuyCartCosts.jsx`, the **What a pair
costs us** card above the lines.

- **The BUYER writes it first, and either desk can overwrite it** (`canWriteCosts`). The
  buyer is the only person in the room with the information: they are standing in the
  shop reading the tax off the register and the discount off the sign, and the desk is
  not. Desk-only was the first version and it was wrong — it made "the supplier didn't
  enter the costs" true of *every* request ever raised, because a buyer has no preset of
  their own to enter them into.
- **What makes that safe is the trail, not the lock.** A buyer could set a flattering
  stack; the approver can overwrite it, and `buy_cart_events` holds both versions under
  the names that set them, so a favourable number is visible *as the buyer's* beside what
  the approver replaced it with. The thing a buyer still cannot move is the **shelf
  price** once the cards are out — that is what the money was released against.
- **A buyer reaches only their own request** (`cartVisibleTo`, re-checked in
  `canWriteCosts` on `buyer_user_id`). Staff holding neither privilege can read the stack
  and not write it; the privilege is read from the DB on every call, as everywhere else
  here.
- **The seven fields are the calculator's** (`COST_FIELDS`): store %, promo %, gift
  card %, cashback %, tax %, tip $, shipping $. A blank box is **zero**, not "leave what
  was there" — the stack is stated as a whole, so a rate somebody clears has to clear.
  `presetName` survives only while the numbers do: a hand-edited stack stops claiming to
  be a preset.
- **The chip IS the field.** Tap a rate and its value becomes an input in place; Enter
  saves, Esc leaves it, leaving the box commits it. A rate gets corrected one at a time
  far more often than seven at a time — somebody reads the receipt and the tax is 6%, not
  8.25% — and opening a seven-box form to change one number is a form you then have to
  re-read before you can trust you only changed the one. *Edit all seven* is still there
  for stating a whole stack from nothing.
  - The inline input is **16px**, unlike every other chip on the screen: under that, iOS
    Safari zooms the page and it can't be undone one-handed.
  - **Enter and blur both commit, so it must survive being asked twice.** Enter disables
    the input while it saves, and disabling a focused element BLURS it — straight into a
    second identical write. Guarded by a `useRef`, not by the `busy` state: the blur
    arrives during React's commit, before any re-rendered handler could see it.
  - The chip is a `<button>` only for someone who may write it — the buyer on their own
    request, or a desk — and a plain `<span>` for everyone else, rather than a control
    that answers 403.
- **Saving re-prices every line**, pending ones included — a pending line is exactly the
  one an approver is about to judge. `repriceLine` re-derives `final_cost`, `verdict`,
  `best_platform`, `best_payout`, `profit`, `roi`.
- **The funding target moves only with the TAX**, and only until the cards are released. It is
  shelf × qty over approved lines + the tax; a discount we hope for is not money the cards can be
  short by, and tip and shipping are internal.
- **It is not frozen by `funded`** — an auditor still has to be able to state what a
  transaction they are closing actually cost. Only `closed`/`cancelled` stops it.

### Correcting a line after it was sent in
*(This half is desk-only — unlike the cost stack above.)*
A misread shelf ticket used to mean pulling the whole request back and rebuilding it to
fix one number, which in practice meant approving it wrong instead. `cart/line`'s
**patch** branch now takes size / qty / shelf price from a cost-privilege holder while
the request is `draft`, `submitted` or `approved` (the buyer: their own **pending** pair — see "Floor feedback, November"), and
re-prices the line when the shelf price moved.

**Shelf prices freeze at `funded`** — the same freeze approvals get, and for the same
reason: `approved_amount` is the target the gift cards were issued against, and moving it
afterwards would rewrite what the money was released to cover. From there the **receipt**
records what was actually paid.

Both writes land in `buy_cart_events` (`costs_edited`, `line_edited`) with the
before-and-after in words — "Store discount 0% → 20% · Sales tax 0% → 8.25% — 1 line
re-priced". A record that says something changed and not what it used to be is not a
record of anything. **No schema change**: `cost_stack` is already JSONB and the event
`kind` column is free text.

## The gift card desk is messaged DIRECTLY (2026-10-02)
When a request becomes fundable, every person who holds **`issue_gift_cards`** (explicitly
— admins' implicit hold doesn't count) and has a linked Telegram account gets a **private
message from the bot**, not a group post:

```
Test Supplier is waiting for gift cards on BC-2400 — $390.00
6 pairs approved, at shelf price.
Store: Champs
https://stickballman12.com/buy-carts?request=2400
```

- `notifyIssuersIfReady(cartId)` in `api/_lib/notify.js` → `sendDirect` in `telegram.js`
  (chat id = the person's `users.telegram_user_id`). Fire-and-forget after the two writes
  that can make a request ready: the buyer **closing the list** (`cart/submit`) and a
  **decision** (`cart/decide`, and a Telegram tap via `telegramDecide.js`).
- **Ready** = `cardsIssuable` (list closed, nothing pending) on an `approved`/`funded`
  request whose recorded cards are short of `fundingTarget`. The amount is what's still
  owed (target − cards already recorded), so a re-opened list announces the **top-up**.
- **Said once per ask**: a `cards_requested` event (shown in the request's History)
  records the figure and who was told; the same ask isn't sent again. Since 2026-11-13 the
  key is the amount owed **with the cards already on file** (`cardsAskKey`: "$54.13 owed,
  $108.25 on cards — …") — keyed on the amount alone, a top-up equal to the first funding
  read as "already announced" and was never sent. Old "$X — …" rows still match on the
  amount. A `cards_not_asked` row (an approver's "Don't ask now" after a quantity change)
  holds the automatic sends back for that same ask; `{ asked: true }` (the person asking)
  ignores it — see "Change how many after the cards are out".
- **Telegram won't let a bot message someone first.** Each issuer must open the bot and
  press **Start** once. Until they do, the send fails 403 and the log says so by name. No
  @BotFather setting changes that, and none is needed (group privacy is irrelevant here).
- The issuer's Telegram id is linked on **Check Access** (the same column the approvers'
  taps use); an issuer with no link is skipped, and nobody linked is logged.
- Dev sends carry a `[dev] ` prefix — dev and prod share the bot. Company-card requests
  are never announced (no cards to issue).

## Telegram approvals — DIRECT to the Bot API (2026-09-29)
**Make.com is no longer in the loop.** Everything its two scenarios did now runs in this
server; the Make sections below describe the history and the way back.
- **Out** — `notifyLineAsked` / `notifyRequestEvent` (`api/_lib/notify.js`) send straight to
  the group via `api/_lib/telegram.js` when `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` are
  set (else they fall back to `MAKE_WEBHOOK_URL`, unchanged). Same caption, same buttons,
  **same `callback_data`** (`approve:<cart>:<line>:<qty>:<env>`, `more:…`, `reject:…`), so a
  card Make sent before the switch still answers after it. The **photo is uploaded as bytes
  from R2** (resized by `imageForCard`) — no public url, so `APP_BASE_URL`/the tunnel no
  longer matter for the picture — and Telegram's `file_id` is cached in memory so the other
  sizes of a burst send it by reference. Sends are **queued one at a time** with 429
  `retry_after` honoured (Telegram throttles a bot per group; Make ran sequential for this).
  An unreadable photo still sends the card, as text, with "⚠️ Photo unavailable (reason)".
- **In** — `POST /api/telegram/webhook`, checked against `TELEGRAM_WEBHOOK_SECRET`
  (`X-Telegram-Bot-Api-Secret-Token`), only the configured chat. Approve/reject →
  `decideFromTelegram` (`api/_lib/telegramDecide.js`, the SAME function
  `api/cart/telegram-decide.js` now wraps) → reply `outcome` under the card + 👍/👎 reaction
  (a refused reaction is said in the group); a refusal is replied as
  `⚠️ <error> · HTTP <code>`. **"More…"** → a **quantity picker** ("Kervy, how many pairs?" with
  4 5 6 8 / 10 12 15 20 / Cancel, replying to the card) and a row in `telegram_pending_qty`
  (one per Telegram account; **new table → db:setup**). A picker button is an ordinary
  `approve:` tap, answered on the CARD (`reply_to_message`); Cancel clears the question and
  deletes the picker. Any other number typed by that person, in that chat, within 10
  minutes is `DELETE … RETURNING`-taken and approved — Telegram redelivers, and a second
  delivery finds nothing. **Live-tested 2026-09-29:** Make's typed-reply-only flow never
  worked with group privacy ON (a plain "10" never reaches a bot, and `force_reply` —
  even with the tapper mentioned — is a hint phones ignored). Hence the picker, AND the
  bot's **group privacy is now OFF** (@BotFather, done by the user) so a plain typed
  number arrives too; the handler still acts only on a number from someone with an open
  question in that chat. Always answers
  200 after the secret check, so a failure is not redelivered forever.
- **Dev and prod still share the bot.** A bot has one webhook — production's. Buttons carry
  the sender's env; prod passes a dev card's taps (and the typed answer to a dev "More…")
  to **`TELEGRAM_DEV_FORWARD_URL`** (the dev tunnel), which records them in the dev DB and
  replies ` · [dev]`. Unset = dev taps are dropped with a log line. The reverse,
  **`TELEGRAM_PROD_FORWARD_URL`** (a full url, dev only), is for pointing the bot at a dev
  tunnel to test: real cards tapped meanwhile are passed on to prod (or Make's hook).
- **Switching over:** set the four `TELEGRAM_*` vars (token from @BotFather — the one the Make
  connection held; chat `-5397913241`; any long random secret; prod's forward url), run
  `db:setup`, deploy, then `npm run telegram:webhook -- set https://stickballman12.com`
  (this takes the webhook away from Make's scenario at once), then deactivate Make
  scenarios 6231985 + 6232871. `npm run telegram:webhook` alone shows where the bot points.
- **The suite**: `playwright.config.js` points the server's Bot API at a fake on :5198 with a
  fake token (`TELEGRAM_API_BASE`), and § "Telegram, direct" in `e2e/buy-cart.spec.js` runs
  that fake and plays Telegram back at the webhook.

## Telegram approvals via Make.com (2026-09-11) — superseded by the section above
The desk approves from a Telegram group instead of the screen. Our half is the two ends;
Make.com is the middle. Full build guide, including the Make module wiring and the
Gemini question: the **Telegram Approval Loop** artifact.

### What our system does
- **Every payload carries `env: "dev" | "prod"`** (`notifyEnv`, off `APP_ENV`, which
  `vite.config.js` pins to `dev` and Railway never sets). Dev and prod share one bot, group
  and webhook; Make appends the env to each button's `callback_data` and posts the tap to
  the dev tunnel or to `stickballman12.com` accordingly. Missing = prod.
- **Out:** `api/_lib/notify.js` POSTs one event per line to `MAKE_WEBHOOK_URL`. Fired by
  the BUYER's add only (a desk adding on their behalf is data entry, not a question), and
  fired **after** the market read so the card carries the buy call rather than "not
  priced". Fire-and-forget with a 10s timeout — a Make outage must cost a buyer standing
  in a shop nothing.
- **Photo:** `GET /api/cart/shoe-photo?fileId=…`, header `x-api-key: $BUYING_API_KEY`.
  Key-gated and login-free, the `api/listing/ebay.js` pattern — a scenario cannot hold a
  session, and handing Make somebody's login would make every approval look like theirs.
- The payload carries a ready-written **`caption`**, deliberately: a card that says BUY
  while the screen says Pass, because a scenario was edited, is the failure worth a field.
  Four labelled blocks, blank-line separated — on a phone in a group chat a wall of
  dot-separated values is one long line to squint at, and the order is the order an
  approver decides in: what it is, what it costs, what it earns, what we already hold,
  then the paperwork.
- The **shoe's name leads**, on its own line above the style code. A code identifies the
  pair for whoever is holding it and for nobody else; an approver reading a group chat
  knows the name. It is dropped entirely when we have none, so a card never opens blank.

```
Air Jordan 1 Retro High OG 'Chicago'
CW2288-111
Size: 9
Shelf $50.00 · costs us $63.05/unit

Payout Engine Result:
Decision: BUY
Profit: $61.39
Alias: $137.00 ask · 98.9% ROI
StockX: $93.00 ask · 34.9% ROI

Inventory:
None of this size on hand (6 in other sizes).

BC-2400
Supplier: E2E Buyer
Store: E2E Store
```

  Two degradations that matter: an **unpriced** line replaces the three Decision lines
  with *"Not priced — no Alias or StockX market for this size right now"* rather than
  printing an empty verdict ("we didn't look" and "we looked and it's bad" are different
  answers), and **`costs us` is read off the line, not the call** — what a pair costs is
  its shelf price through the cost stack, which exists whether or not the market
  answered.

  **One line per platform we hold a price for**, carrying its LOWEST ASK and its ROI — a
  line with only an Alias market shows one, so it is not a fixed two-line block. The ask
  is there because nobody can sanity-check a percentage against a shoe they know, and
  everybody can check a price.

  **The WINNING platform leads**, because `Decision` and `Profit` above are its numbers.
  Sorting on ROI alone would have put the loser on the top line: `dealVerdict` does not
  simply take the biggest ROI — a slow seller can lose to a smaller, faster margin. The stored snapshot keeps
  only the WINNER, which is enough to make a call and not enough to judge one: two
  platforms agreeing and two disagreeing are different decisions. Both are re-derived
  through `calcPayout`, the same function the calculator and the screen run, so they
  cannot drift from either; `call.platforms` carries the money per platform. `Profit:` is
  the winner's and is deliberately not repeated beside its own ROI.

### Request-level events on the same webhook (2026-09-16)
`notifyRequestEvent(cartId, event)` posts `buying_request_closed` / `buying_request_reopened`
to the same `MAKE_WEBHOOK_URL` — `{ event, sent_at, request:{ id, code, buyer, retailer,
purpose, status, line_count, pending_count, approved_count, rejected_count,
approved_amount, funding_target, gc_total }, caption }`, no `line`, no `photo`, no
`decide`. Make scenario 6231985 routes on `event`: the line event (or a missing field)
takes the photo card + buttons; these two take a plain `sendMessage` with the caption
verbatim (**no parse mode — keep the caption plain text**); anything else is dropped
silently. The caption is built here for the same reason the line card's is:

```
BC-2400 — Test Supplier closed the request
7 pairs asked · 4 approved · 2 still waiting · 1 turned down
Approved $390.00 to fund
Store: Champs
```

Fire-and-forget after the write, logged either way, and a blank URL refuses out loud
like the line card. The desk funds a TOTAL: a closed list is a total that is now final,
a re-opened one is a total about to move — possibly after cards went out.

### `kind='shoe'` and nothing else
A static key plus a numeric id is enumerable. That is a fair trade for photographs of
shoes; it is not one for the other two things in `buy_cart_files`, which are keyed by the
same sequence one integer away. **A gift card image is a bearer instrument** and a receipt
is somebody's financial record — both answer **404** to a perfectly valid key, and the
kind is read off the ROW rather than taken from the query string so a caller cannot widen
what they may read by asking differently.

### In: a Telegram tap becomes a decision
`POST /api/cart/telegram-decide`, header `x-api-key`. Make posts this when somebody
presses a button on the card.

**The first tap captures its own id.** Nobody can read their own numeric Telegram id off
their phone, and an admin cannot link an account they cannot identify — so refusing with
"go and find your id" was a dead end for both of them. An unlinked tap is still REFUSED
(a decision has to name a person), but the number and the Telegram display name land in
`telegram_link_requests`, and Check Access offers them as a **"Link to…"** picker above
the account table. Linking clears the row; the next tap goes through.

The display name is untrusted and only ever shown to an admin choosing which account a
row is — a Telegram name is changeable at will. The **id** is the identity.

**Also linkable by hand on Check Access** — a Telegram column beside the privilege checkboxes,
`decision: 'telegram'` on `api/admin/review.js`. A blank value unlinks; a **buyer can
never be linked** (a linked supplier is one tap from looking like an approver in the
group); two accounts cannot share an id, because ambiguous attribution is the one thing
this map exists to prevent. `@userinfobot` in Telegram gives somebody their number, and
the refusal below names it too.

**A button is not an identity, and that is the whole endpoint.** Everyone in the group can
press one, and the API key proves only that the request came from the scenario — never
who tapped. So the decision is recorded against `users.telegram_user_id`, and an
unrecognised Telegram account is **refused** rather than recorded against nobody. Checked
here rather than in Make: a control living in a scenario is a control anyone with the Make
login can edit.

- The privilege is re-read from the database on the call, like every other privileged act
  — revoking `approve_buying` this morning stops them this morning, Telegram included.
- **The key alone approves nothing.** A linked account without the privilege is refused
  and NAMED, so the group sees who cannot rather than being told "no".
- `qty` is accepted as a bare number (what `callback_data` can carry for one line) or as
  the `{ lineId: n }` map the screen sends. Both front doors run the same
  `decideLines` — two decide paths that drift would let a tap record something the screen
  would have refused, and the screen is where the audit gets read.
- **An approve still needs a quantity**, so Approve cannot be one button. Use quantity
  buttons: `approve:<lineId>:2`. A reject needs none.
- The response carries a worded **`outcome`** (*"Alex approved · 3 pairs"*) and a
  **`reaction`** (👍 approve / 👎 reject) for `setMessageReaction`, so Make can stamp the
  card and EDIT the original message.

  Both are decided server-side for the same reason the caption is: what the group SEES
  and what the ledger RECORDS must be one decision. A scenario picking its own emoji can
  put a thumbs-up on a rejection, and people believe the emoji — it is the thing you can
  read from across a warehouse without opening anything. A group where every decision leaves a live button behind is
  a group where somebody taps yesterday's.
- A repeated tap answers **409**, not a second decision — Telegram redelivers a callback
  that is not answered fast enough, so this is the ordinary case rather than an edge one.
  **The guard is in the UPDATE's WHERE clause, never a read-then-write:** two callbacks
  racing both read the line as `pending` and both committed, and real data carried the
  same approval twice under the same name. Pinned by a test that fires both taps with
  `Promise.all` and asserts one 200, one 409, and exactly ONE `line_approved` event.

Guarded by six tests in `e2e/buy-cart.spec.js` § "a Telegram tap is a decision".

### ENV — all three, or it fails quietly
| Var | Unset means |
|---|---|
| `MAKE_WEBHOOK_URL` | no card is ever sent — but the server now LOGS a line saying so. It used to return in silence, which is not distinguishable from a send that worked (see below). |
| `BUYING_API_KEY` | the photo endpoint answers 503. **Generate a fresh one per environment.** |
| `APP_BASE_URL` | **`photo.url` is `null`** — the card goes out with no picture and no error anywhere. This is the one that fails silently; the other two announce themselves. |

`APP_BASE_URL` is the absolute origin, no trailing slash (`https://app.example.com`).

**Keeping the e2e suite out of the group.** The suite builds real requests and deletes
them, and a buyer's add POSTs a card — so every local run put approval cards in front of
the desk for pairs nobody is buying, and tapping one afterwards answered *"that buying
request does not exist"* because teardown had removed it. It is stopped by
`playwright.config.js` blanking `MAKE_WEBHOOK_URL` for the server it starts, the same way
`TRACKING_API_KEY` is blanked for 17TRACK.

**Not by a guard on `APP_ENV`** — that was tried and reverted the same hour. 17TRACK can
use that flag because nobody registers parcels by hand from a dev server; this feature is
*exercised* from one, by a person, and `vite.config.js` forces `APP_ENV=dev`. So the guard
swallowed every real card from `npm run dev` while returning silently, which looked
exactly like Make dropping them — two rounds of debugging the wrong half of the system.
**A control that cannot tell a test run from a person doing their job is an outage with a
rationale.** Every send and every refusal now logs (`[notify] BC-#### SKU/size → Make 200`),
because "we never sent" and "we sent and it was dropped" are different problems and used
to look identical from here.

**`npm run mobile:tunnel` now sets it for you.** The tunnel is opened BEFORE the server
so the hostname can be passed in — it could never be set afterwards, which is why a
preview used to emit `http://localhost:5173` as `photo.url`. That is worse than sending
none: Make's HTTP module sits in front of `sendPhoto`, so an unfetchable link killed the
whole scenario and **no card appeared at all**. `notify.js` now refuses to emit a
localhost origin and says why in `photo.unavailable`.

## The floor's actual workflow (2026-09-11)

### Adding a pair IS asking about it — and the list stays open until the buyer closes it (2026-09-16)
There is no "send for approval" for a buyer. `cart/line` marks the request `submitted`
on their add (`askBuyCart`) and posts the Telegram card — a trip that ends with the buyer
remembering to press Send is a trip where the first pair sat unasked for an hour, and by
then it has usually gone.

What the buyer presses at the end of the trip is **Close the request** (`cart/submit`,
same route name; `closeBuyCartList` → `buy_carts.list_closed_at` / `list_closed_by`).
It carries the old send's checks — a store, ≥1 line, a photo per SKU — and
it is what lets the gift-card desk act: **no card can be recorded against a list still
growing** (`cardsIssuable` in `src/lib/buycartRules.js` = list closed AND status
approved/funded AND no pending line; `cardsRefusedBecause` is the 409 text and the
panel's note). The group is told (`buying_request_closed`, below).

- **Closing turns down what is still pending** (owner, 2026-12-08, from JK: a buyer closed
  with one pair unanswered, and the desk could not issue cards until somebody went back and
  approved or denied it). `closeBuyCartList` now rejects every still-pending line as part of
  the close — `decideBuyCartLines({ action:'reject', pendingOnly:true })` under a system
  actor (`decided_by = 'Automatic'`, `decided_role = 'system'`, reason `AUTO_DECLINE_REASON`),
  never under the buyer's or an approver's name — so `cardsIssuable` holds at once.
  - **Knowingly.** `cart/submit` refuses the close with 409 `{ needsConfirm:'declinePending',
    pending }` unless the body carries `declinePending: true`; the screen asks first ("Close
    with 2 pairs still waiting?", `closeDeclines` in `buycartRules.js`). So the working order
    is: wait for the answers, THEN close — a buyer who closes early is choosing not to buy
    what was not answered.
  - **Not on a draft** — there the close IS the ask (nobody has been asked yet); its lines
    stay pending and no confirm is needed.
  - **Reversible until the cards are out**: an approver's Change (or a tap on the pair's
    Telegram card) re-approves it, recorded as an override of `Automatic`. After `funded` the
    decisions are frozen as always — the buyer re-opens and asks again.
  - The group's "closed the request" message and the desk's re-close alert both say how many
    were turned down automatically. All-pending + nothing approved ends the request `denied`.
- **Adds are allowed while the list is open** on `draft` / `submitted` / `approved` /
  `denied` / **`funded`** (`buyerCanAdd`). `funded` is new: a buyer who finds the cards
  short, or one more pair on the way out, **re-opens** the list (`{ reopen:true }`,
  `reopenBuyCartList`, `list_reopened_at`) and adds. The cards already issued are never
  touched; the new lines raise the target once approved, and the desk records a **top-up
  card** after the buyer closes the list again. The group is told
  (`buying_request_reopened`). Re-opening stops at `receipted` — the purchase has
  happened; anything else is a new request (`reopenRefusedBecause`).
- **Decisions on a funded request are pending-only** (`decisionsPendingOnly`,
  `DECISIONS_PENDING_ONLY = funded/receipted/audited`): the approvals the cards went out
  against are frozen, overrides included — `decideBuyCartLines({ pendingOnly })` filters
  the targets in the query — while a pair added since can be approved or turned down.
  The cart's status stays `funded` (the settle `WHERE status IN (submitted, approved,
  denied)` leaves it alone). The no-decide note says which. **One exception (2026-11-13):**
  how many of an approved pair, through its own endpoint (`cart/line-qty`, "Change qty") —
  never through `cart/decide` or Telegram. See "Change how many after the cards are out".
- **Removing a line** (`cart/line { remove }`): only a **pending** one, ever. The buyer
  may withdraw their own pending pair while the list is open (the × on the row); a desk
  with a cost privilege may remove a pending line too; a decided line is part of an
  approval and answers 409 by name. The old "Pull it back" (withdraw to draft) is gone
  with the send button — `withdrawBuyCart` / `submitBuyCart` were deleted.
- A desk adding a line on somebody's behalf is data entry, not a question — it leaves
  the status alone, and a draft stays a draft (no decisions) until the buyer either adds
  a pair themselves or closes the list, which moves `draft → submitted`.
- Adding to a fully-decided request pulls it **back to `submitted`** (below `funded`).
- **The photo is checked on the add**, because for a buyer the add is the close.
- **Screen:** `ListChip` beside the status — *Buyer still adding* (amber) or *List
  closed*; the queue rows carry the same. The buyer sees the add form for as long as
  `buyerCanAdd`, a *Close the request* button (disabled with no lines), and after
  closing a note + *Re-open to add more* (a `FormModal` that says the desk is told and
  the cards stay). The gift-card panel appears only once `cardsIssuable` or cards exist.
  The milestone bar keeps an `approved` request with an open list at *Waiting for
  approval* — the desk cannot fund it yet. `carts_to_fund` counts `approved` **and**
  list closed, so a request still being added to is not on the desk's pile.
- **Lines are ordered by shoe, in the order each shoe was first asked about, sizes small
  to large** (`getBuyCartFull`: `ORDER BY min(id) per sku, numeric part of size, size,
  id`). A 9 added an hour after the 8 and the 10 lands between them.
- **`db:setup` one-shot backfill** (`app_settings.migr_buy_carts_list_closed`): every
  request already past `draft` is stamped closed, so nothing already approved is
  refused a card. Guarded by the marker because under the new flow a `submitted` row
  with a NULL `list_closed_at` is a buyer still adding, and a re-run would close it
  under them. **Needs `db:setup`.**

Tested in `buy-cart.spec.js` → "the list stays open until the buyer closes it".

### Several sizes in one ask
The size chips multi-select. One press creates one line per size, sent in sequence — each
add re-reads the market server-side, and forty at once would be forty simultaneous Alias
calls off one button.

**One price for the run, with exceptions.** `Price on the shelf` is what every selected
size costs, which is the ordinary case and stays one field. Pick a second size and a
per-size row appears beside each one; **blank means the shelf price**, and the placeholder
shows the figure a blank box will actually send — a row reading `$0.00` next to a size is
the kind of thing somebody "fixes" by typing a zero. Deselecting a size drops its override
with it, so a price typed for one shoe cannot come back on the next.

It is done BEFORE the add, not after, and that is the whole reason it lives in the form:
**adding a line posts a Telegram card with the price written into its caption.** Re-pricing
afterwards would leave the group holding a card that quotes a number the request no longer
carries, and the group is where the decision gets made. A price that is wrong after
sending was a remove-and-re-add (the × on a pending row); since 2026-11-02 the buyer edits a pending pair
and the card is re-posted ("Floor feedback, November").

### One card per shoe + paste the supplier's text (2026-10-24)
Suppliers often send just `100000317` / `Sizes 8-12 $50`, and a run of nine sizes used to put
**nine cards** in the group. Now:
- **Paste** (button beside Scan on "Add a pair") → `parseBuyPaste` (`src/lib/buyPaste.js`):
  style code, a **range = every half size** (8-12 → 8, 8.5 … 12; `5Y-7Y` keeps the suffix), or
  a list (`8, 9, 10.5`), `$50` / `@ 50` / `50 usd` = shelf price, `9 x 2` = size with 2 in the
  shop. A line of words ("Club C 85 Vintage") is the NAME and its numbers are not sizes.
  **It only fills the form** (owner's rule): sizes come up selected, the price typed, an amber
  "Check this before you ask" note lists what was read, sizes the catalogue doesn't list
  (still selected, flagged) and ignored lines. Nothing is asked until **Ask about N sizes**.
- **One call** — `cart/line` takes `{ cartId, lines:[…] }` (one SKU, ≤ 40 sizes, every line
  checked before any is added; mixed SKUs → 400). Still **one `buy_cart_lines` row per size**;
  funding / receipts / pack list unchanged. Priced one at a time in the background
  (`priceRunInBackground`), then **one card** (`notifyGroupAsked`, `api/_lib/notify.js`):
  name, SKU, header shelf price (the most common; a differing size says its own), then one row
  per size — `9 · Did not count · BUY $61.39 · 98.9% ROI` / `· not priced` — inventory for the
  run, request code, supplier, store, and how to answer. A single size still gets the old card.
  Make (no bot token) has no reply handler, so there it stays a card per size.
- **The SKU line is a link to the shoe on StockX** (both cards, 2026-10-27): `stockxLinkFor`
  (`api/_lib/notify.js`) → `https://stockx.com/<urlKey>` when StockX's catalogue has that exact
  style code (`stockxProductBySku`, cached 12 h), else `https://stockx.com/search?s=<sku>`; never
  fails the card. Sent as a `text_link` entity laid over the whole line (`lineLinks`,
  `api/_lib/telegram.js`, UTF-16 offsets on the text actually sent) — no HTML parse mode, so
  nothing else in the caption needs escaping. The approver taps it to read StockX's own sales.
- **Sizes smallest first** (`compareSizes`) on the card and in the form's selection, whatever
  order they were tapped in; the card's **example reply uses its own first two sizes** and the
  count in store (`10.5 x 3`, `11 x 2`; 1 when not counted) — the fixed "9 x 5 / 10.5 x 4" read
  as real sizes under a card of 10.5 / 11 / 11.5 (2026-10-27).
- **A RANGE in a reply** (2026-10-27): `10.5-11.5 x 2` (also `10.5 - 11.5`, `11 to 14`) = every size
  ON THE CARD between the two, inclusive, that many each; a W/Y suffix narrows it. A size also
  named on its own line is "in the reply twice" (nothing recorded). The card says so under its
  example. Losses print `-$19.74`, not `$-19.74`.
- **Answer by REPLYING** to the card: `11 x 3` / `10.5 x 4` (also `10.5x4`, `11 × 2`, `all x 2`,
  `9 x 0` = turn down). `parseApprovalReply`: listed sizes approved at those quantities, **every
  other size on the card turned down**. Strict — an unreadable line, a size not on the card, or a
  size twice records NOTHING and replies why. Both halves go through `decideFromTelegram`
  (same identity + `approve_buying` checks as a tap); the approval first, and if it's refused
  nothing is turned down. One reply under the card ("X approved 9 ×5, 10.5 ×4 (9 pairs)\nTurned
  down: …") + 👍 (👎 if none). A later reply overrides (same as the screen).
- The card's only button: **✕ Turn them all down** (`grpreject:<cardId>:<env>`). That button is
  also how the webhook recognises a reply to a group card and which server owns it — a dev
  card's reply is forwarded like a dev tap. Fallback: a card found in this server's table.
- **`telegram_group_cards`** (new table → **db:setup**): card id → cart, sku, `line_ids`
  ("12,13,14"), chat + `message_id`, env, `last_reply_id` (Telegram redelivers; the same reply
  twice is a no-op via `claimTelegramGroupReply`).
- Tests: `buy-cart.spec.js` § "Telegram, direct" (one card, reply, bad size, turn all down,
  bulk endpoint) and § "one price for the run" (paste → review → one call).

**Review fixes (2026-10-25):**
- **One decision per card at a time** (`oneCardAtATime`, webhook): a reply approves, then turns
  the rest down, in two steps; two approvers answering together could interleave and leave
  every size turned down. Queued per card (in-process — one server); the claim still drops an
  older reply that arrives after a newer one.
- **The answer says what the lines say now**, re-read after the decision: on a funded request
  a "turn down" can't touch a frozen approval, so it says "Already funded, so still approved: …".
  It also names **approvals a reply reversed** (`↩️ Replaced the earlier decision: 9 was ×2
  (Alex) → turned down` — a later reply replaces the whole card, so "10 x 1" sent to *add* a size
  turns down the 9), and **a quantity over the shop's count** (`⚠️ 10 ×3 is more than the 1
  counted in store` — a warning, as on the screen, not a refusal). The card now says "A new
  reply replaces the last one (edits aren't read)" — the webhook isn't subscribed to edits.
- **Reply sizes**: `9` matches the card's `9W` / `9Y` when it is the only 9 on the card; a card
  with one size twice refuses replies, and `cart/line` refuses the same size twice in one ask.
- **Paste**: a code on the same line as its sizes (`100000317 10-12`, `IB4025100 10.5`) no longer
  swallows the first size into the SKU (the space split now takes exactly 3 characters and never
  a size); **each line's price stays with that line's sizes** (`8-10 $50` / `11-12 $60` → 11–12
  in the per-size boxes at $60; two prices on ONE line → a warning); `$1,050` is 1050; a range
  above 22 (`40-44`, EU) is not read as sizes.

### Premium shoes + a proposed tip (2026-10-27)
Suppliers ask for an extra tip on a premium pair — e.g. $10 a pair on THAT SKU only, not the
whole request.
- **Form** (`BuyCartAdd.jsx`, under the shelf price): `Premium shoe?` → once ticked, `Tip per
  pair` straight away (the "Propose a tip" tick was dropped 2026-10-27, for simplicity). The tip
  is OPTIONAL: **left blank = no tip proposed, the desk decides it** (never $0). Sent on every
  size of the ask (`premium`, `tipProposed`); `cart/line` refuses a tip ≤ 0 or > $500 and only
  lets a premium line carry one.
- **Premium, no tip proposed:** the card says `⭐ PREMIUM — Andrew proposed no tip, so the tip is
  the desk's call`; the desk SETS one with a reply `tip 10` (reply card) or **Set a tip** on the
  request page (`tip_status` approved, `tip_proposed` stays NULL). `tip ok` there has nothing to
  approve and says "say the amount". Chip: "No tip proposed — desk decides" → "Tip $X/pair set by
  the desk".
- **Columns** on `buy_cart_lines` (→ **db:setup**): `premium`, `tip_proposed`, `tip_status`
  (proposed | approved | declined), `tip_approved` (may be lower — a counter), `tip_decided_by/at`.
- **Cost:** `lineTip` (`api/_lib/buycart.js`) adds the shoe's tip to the stack's tip in
  `repriceLine` — **proposed counts as if approved** (the approver decides on the cost WITH it),
  then the approved amount, nothing once declined. Every answer re-prices the run; a line with no
  market price only moves its cost, never its call.
- **Telegram, ONE size:** the ordinary tap-button card (Buy 1/2/3 · More… · Turn it down), plus
  a tip row **💵 Approve $10.00 tip** / **✕ Decline tip** (`tipok:` / `tipno:` callbacks →
  `decideTipFromTelegram`, answered under the card). A different amount = the request page.
  Owner, 2026-10-27: buttons for one size; replies only when the shoe has several.
- **Telegram, SEVERAL sizes:** the one-card-per-shoe card: `⭐ PREMIUM — Andrew is proposing a
  $10.00 tip per pair` + how to answer. Reply **`tip ok`** / `approve tip` / `approved tip request` = approve as
  proposed, **`tip 5`** / `tip $7.50` = approve that amount, **`tip no`** / `decline tip` / `tip 0`
  = decline (`splitTipReply`, `src/lib/buyPaste.js`). It can sit beside the sizes (`9 x 2` + `tip
  ok`, or one line `9 x 2, tip ok`) or alone (sizes untouched). Strict like the sizes: an
  unreadable tip line, the tip twice, or a tip on a card with none records NOTHING.
  `decideTipFromTelegram` = the same linked-account + `approve_buying` check as a tap; answered
  `💵 Kervy approved the tip for IX8478-410: $7.00 per pair (proposed $10.00)`.
- **Screen:** `Premium` + tip chip on every size; approvers get **Approve tip / Other amount /
  Decline** once per shoe (`POST /api/cart/tip { cartId, sku, action, amount? }`, `approve_buying`,
  until the request is closed). Both doors run `decideTip`; trail event `tip_decided`.
- Tests: `buy-cart.spec.js` — card wording + cost, `tip 7` beside sizes, tip on a card without
  one, `cart/tip` (approver only, decline drops the cost), the phone form, `splitTipReply`.

- **Premium ping (2026-11-04, Alex):** a premium shoe's card (both card shapes, and a re-posted
  edited card) carries `🔔 <names> — premium shoe, please take a look`, each name a Telegram
  **`text_mention`** entity by user id (`lineMentions`, telegram.js) — so it pings people with no
  public @username. Who: approved accounts holding the **`premium_ping`** privilege ("Tagged on
  premium shoes", Check Access) AND linked to Telegram (`premiumPingPeople`, db.js); not admins
  implicitly. Nobody holds it → no line. A failed lookup costs the ping, never the card.
  `e2e/buy-cart.spec.js` "a premium shoe pings…".

- **A buyer's own PREMIUM group (2026-11-04, "Andrew's Premium Shoes"):** `users.premium_chat_id`
  (a Telegram group id, set per SUPPLIER on Check Access → Telegram column → **Set premium chat**;
  `/chatid` in the group gives it; `api/admin/review` `decision:'premium_chat'`, must be negative).
  A premium shoe's card (`chatFor` in notify.js — one-size and one-card-per-shoe; a mixed group
  card goes there if ANY of its sizes is premium) and the "not buying" note about a premium pair go
  to that group; everything else, and a buyer with none set, stays in `TELEGRAM_CHAT_ID`. The
  webhook answers taps/replies in the main group AND every premium group (`inOurChat` reads
  `premiumChatIds()` fresh — only messages outside the main group pay for it). Request-level notes
  (closed / re-opened) stay in the main group. The bot must be in the group. `e2e/buy-cart.spec.js`
  "a buyer’s premium group…".

- **Already shipped → link the request to the supplier's own order (2026-11-17, owner).** The
  written path is receipt → "Start packing" → `cart/raise-po`. A supplier who skips it and ships
  on an order they made themselves (labels requested, drop-off receipt on file) left the request
  "waiting on the shipment" for ever — on the 11-13 copy only **3 of 37** requests had ever been
  through the written path, and one of Andrew's POs (105–122 pairs) covers several of his requests
  (15–46 pairs each). So: **"Already shipped — link to a purchase order"** on the request (no order
  yet, status `funded` / `receipted` / `audited`) → pick from the buyer's orders of the last 180 days
  (`listPosForCartLink`: code, date, status, tag, boxes, pairs, drop-off receipt, requests already on
  it) → `POST /api/cart/link-po { cartId, poId }`. **Who:** the buyer (own request), the warehouse,
  the PH team, an admin — no privilege needed. **Rules:** the order must be that buyer's
  (`supplier_user_id`), a shoes order; **several requests may share one order**; **nothing on the
  order changes**. `buy_carts.po_linked_at` / `po_linked_by` mark a LINK as opposed to an order
  RAISED from the receipt, and a linked order is never written to or gated by the request:
  `getCartIdForPo` (the ship gate in `po/ship`) and `requestCostForPo` (the request's cost stack on
  the order) ignore linked requests, `setBuyCartReceiptLinesRemoved` leaves the order's lines alone,
  `cart/pack` refuses (409), the Pack section is read-only. The request shows **Shipped on PO-…**
  and the order line gets **Unlink** (`{ cartId, unlink:true }` — a link only; a raised order → 409).
  Both sides get a note (`buy_cart_events` `po_linked` / `po_unlinked`, a system comment on the PO).
  Deleting the order lets its linked requests go (`deletePo`). Known limit: the request's
  "packed" count matches receipt pairs to the order's boxes by SKU + size, so on a shared order the
  same pair can count for two requests. E2E: `buy-cart.spec.js` → "linking a request to an order
  that already shipped".
- **One group per SUPPLIER (2026-11-17, owner: "a separate Telegram group chat for every supplier
  for buying requests"):** `users.buying_chat_id` (set per SUPPLIER on Check Access → Telegram
  column → **Set buying chat**; `/chatid` in the group gives it; `api/admin/review`
  `decision:'buying_chat'`, must be negative, supplier accounts only). `chatFor` (notify.js) now
  reads `chatsForBuyer`: a premium shoe → the buyer's premium group if set, **else their own buying
  group**, else `TELEGRAM_CHAT_ID`; everything else — cards, "not buying", qty changed, **and the
  request-level notes (closed / re-opened)** — → their own buying group, else `TELEGRAM_CHAT_ID`.
  A buyer with none set stays in the main group, so nothing moves until a group is typed in:
  the main group is Andrew's simply by leaving his blank. The webhook answers in every such group
  (`inOurChat` → `buyerChatIds()` = buying + premium groups). The bot AND every approver must be
  in each group — a tap is still checked against the tapper's linked account. A card already sent
  stays answerable where it is (the group card row keeps its chat) as long as that group is still
  somebody's. `e2e/buy-cart.spec.js` "a buyer’s own buying group…". **Needs db:setup** (one
  `ADD COLUMN`).

> **Stale below:** "The BUYER writes it first" (the section above) was reversed on 2026-09-11 — the
> buyer is refused by `canWriteCosts` and never reads the stack. Only the tax RATE
> (`funding_tax_pct`) reaches them.

### The cost stack is the desk's too (2026-09-11)
It moved the same way the buy call did, and for the same reason: **the stack is what turns
a shelf price into a profit, so it is the basis on which a request gets approved or turned
down.** The party being judged does not read the ruling before asking.

This reverses the earlier "the buyer writes it first" rule. That argument was good as far
as it went — the buyer is the one reading the tax off the register — and it missed what
the stack is FOR.

- `canWriteCosts` refuses a supplier outright; `redactCartForViewer` sends them
  `cost_stack: null`, and `cart/get` drops the till-overrun warning with it (a number
  computed from rates they cannot see).
- **`final_cost` joined `CALL_FIELDS`.** It was deliberately excluded while the stack was
  the buyer's own; once the stack moved, what a pair "lands at" was derived entirely from
  figures they cannot see, and showing it would hand them the stack one subtraction away.
  The buyer's table has no *Lands at* column and no cost card at all — read-only chips
  would be a row of empty boxes explaining an arithmetic they cannot see.
- **The buyer keeps the shelf price.** It is the one figure they stated.

### Two guards that read `!== 'receipt'` and should not have
Both swept in the new shoe photos and treated them as gift cards:
`cart/file-sign` / `cart/file-attach` demanded `issue_gift_cards` to upload one, and
`cart/file` answered *"These cards have not been released to you yet"* when the buyer
opened **their own photo** on an unfunded request. All three now key on
`kind === 'gift_card'` specifically.

The written process and what the floor does had drifted apart. Reconciled against a
whiteboard: **supplier hunts → sends size, price and a PHOTO → Alex/JK approve → Alex/JK
set the quantity**, and *sometimes Alex overrides JK's decision*. The gift-card funding
step is unchanged; only who says what moved.

### The buyer states no quantity
`buy_cart_lines.qty` is **nullable and NULL until a line is approved**. The buyer is
standing in a shop reporting what they FOUND — this shoe, this size, this ticket price —
and how many to buy is the decision being asked for, not part of the question.

- `cart/line` writes `qty = null` on every add, whoever adds it.
- `cart/decide` takes `qty` (a `{ lineId: n }` map) and `qtyAll` (for approve-all), and
  **refuses an approve with no number, naming the pairs**: *"Say how many to buy: 2 lines
  have no quantity (IO8116-600 size 10, IO8116-600 size 8)."* Defaulting to 1 was the
  tempting version and it is exactly the number that would get funded if nobody looked.
- A **reject needs no quantity** — there is nothing to buy, and a rejection also CLEARS
  one. Turning down a line that had been approved for 2 used to leave `qty = 2` sitting
  beside "Rejected", which reads as *buy two of something nobody approved* on the row a
  person checks before spending. What the refusal reversed survives as `overrode_qty`.
  (Every downstream reader — the funding total, the receipt match, the pack list —
  filters on `status = 'approved'`, so the stale number was never spendable. It was
  worse than that: it was wrong in the place people read.)
- `lineOut` no longer coerces `qty` to 0. `Number(null) || 0` printed "×0" on screen and,
  worse, made "does this have a quantity" look answered when it is the question.
- The funding target is unchanged — shelf × qty over approved lines, plus the tax — and now every
  approved line has a quantity a person chose.

### …but they DO state how many the shop has (2026-09-17)
`buy_cart_lines.available_qty`, nullable. `qty` is what we decide to buy; this is what is
sitting on the shelf. They are different questions with different owners, and until now
the approver choosing a number had no way to tell *"there are two left"* from *"there is
a wall of them"*.

- **Entered per SIZE on the add form** (`BuyCartAdd`, `.bc-size-avail`), beside the
  per-size price overrides and cleared with its size for the same reason — a stale count
  would come back on the next tap and report a shelf the buyer counted for another shoe.
- **Optional, and the form says so.** A buyer on a shop floor cannot always get a reliable
  count, and a required field is answered with a guess the approver cannot tell apart from
  a real number. **Blank means "didn't count", never "the shop has none"** — only one of
  those argues against buying. `0` is not a meaningful answer (nobody adds a line for a
  size the shop hasn't got) and is stored as NULL.
- **NULL stays NULL** through `lineOut`, exactly as `qty` does, and for the same reason:
  `Number(null) || 0` printed a 0 that made an unanswered question look answered.
- **Shown where the decision is made:** under the size on the line row, and as
  `In store: N` on the **Telegram card** — most approvals are a tap on that card, so a
  number only in the app is a number the approver never sees. Omitted from both when
  uncounted.
- **Approving above the count WARNS, it does not block** (user's call). Stock moves
  between the buyer walking the aisle and the desk deciding, and refusing would strand a
  legitimate *"take more if they restock"*. But the funding target is shelf × qty, so an
  over-approval really is funded — hence amber on the quantity box and *"more than the N
  counted"* under it. The count is never rewritten to match the decision: the gap between
  what was seen and what was bought is the thing worth reading afterwards.
- **Correctable, and clearable.** `cart/line`'s patch takes `availableQty`; an explicit
  **empty string unsets it**, because every other field there follows the coalesce rule
  (absent = leave alone) which has no way to say "make it empty" — and empty is a real
  value for this one. The change is named in the trail (`in store 3 → 6`,
  `in store 3 → not counted`).

### One approver can override another
`overrode_by` / `overrode_status` / `overrode_qty` on the line. A decided line can be
re-decided while `decisionsOpen` (so never after the cards are out), and the row keeps
what it replaced: the screen reads **"JK said approved ×3 — overridden"** under Alex's
decision.

The floor says this happens, and a system that refuses it just moves the conversation
somewhere nobody can audit. What it must never do is let the last write present itself as
the only one. **No hierarchy is coded** — Alex does not outrank JK in the schema, because
that puts people's names in the source and breaks the day someone leaves. Re-deciding to
the same status AND the same quantity is a no-op, so pressing approve-all twice does not
invent a history of reversals.

### Every shoe needs a photo, keyed by SKU
`buy_cart_files` gains `kind='shoe'` and a nullable `sku`. `cart/submit` refuses while any
style code on the request has no photo, naming them.

**Per SKU, not per line.** A buyer sending a 7, an 8 and a 9 of one shoe photographs it
once and all three lines show the same shots — photographing it three times is work nobody
does twice. The approver is deciding on something they cannot see, in a shop they are not
standing in, off a style code four characters from a different shoe.

- Uploading one is open on the same terms as a receipt (the buyer's own evidence). The
  `issue_gift_cards` guard now keys on `kind === 'gift_card'` specifically — it used to be
  `!== 'receipt'`, which would have locked the buyer out of their own photo.
- The bytes are **proxied** like every other file here; `ShoeShots` fetches with the
  session token, makes an object URL and revokes it on unmount. It has **three** states —
  loading, loaded, *failed* — because a thumbnail stuck on "photo…" reads as a slow
  network, so nobody reports it and the approver quietly decides without it.
- The key pattern in `cart/file-attach` admits `shoe-` as well; leaving it out made every
  attach answer "Invalid file key".

> **Testing note.** `newRequest` seeds a shoe photo per SKU and STAMPS the submit rather
> than posting it — `cart/submit` is capped at 30/min and this helper runs forty-odd
> times, so going through the endpoint 429'd unrelated tests at the end of a run. The
> tests that are actually about sending call it directly.

## Floor feedback, November (2026-11-02)
Five asks from the floor (James, Alex, Andrew), one PR. **`db:setup`** — new columns
`buy_cart_lines.full_box / market_sales / market_sales_at / skipped_by / skipped_at`,
`buy_carts.skipped_count`, and `'skipped'` in `buy_cart_lines_status_check`. Until it runs,
every buying write fails on `skipped_count` (recalcCartMoney) — run it right after deploy.
Tests: `buy-cart.spec.js` § "floor feedback, November".

### Change a decision (James)
The server always took an override while `decisionsOpen` (see "One approver can override
another"); the screen only drew controls on **pending** rows. Now a decided line shows
**Change** (`canChange` in `Lines`: `canDecide` and not `decisionsPendingOnly` — so until the
cards go out; after that an approved row shows **Change qty** instead, below) → a `FormModal`: Approve (with qty) / Turn it down (reason required). It posts
the ordinary `cart/decide` for one line, so `overrode_*` keeps the earlier call on the row.
On Telegram a new reply already replaced the last one.

### Change how many after the cards are out (owner, 2026-11-13)
"Edit the quantity even though the gift cards are already issued, and opt in or out of
requesting more GC when they fall short." The **one narrow exception** to "decisions on a
funded request are pending-only": the QUANTITY of an **approved** pair, never the decision.
No `db:setup` — the opt-out is a cart event, no new column.
- **`POST cart/line-qty { cartId, lineId, qty, expectQty, askCards? }`** — `approve_buying`
  (admin/superadmin implicit; a supplier can't hold it → 403), request **`funded`** only
  (`qtyChangeOpen` / `qtyChangeRefusedBecause` in `buycartRules.js`): before the cards it's the
  ordinary Change; from `receipted` "The receipt is already in — the purchase has happened".
  Whole number 1–999 on an `approved` line (pending → "approve it with a quantity"; skipped /
  turned down refused; dropping a pair stays the buyer's ✕). `changeApprovedLineQty` (db.js) is
  ONE compare-and-set UPDATE — line still approved, still at `expectQty`, request still funded —
  so a stale tab gets **409** "is approved ×N now — someone changed it". Recorded like a Change:
  `decided_by` = the changer, `overrode_*` keeps the earlier approval on the row.
- **Money:** `recalcCartMoney`'s funded branch moves `funding_target` by the pairs changed ×
  shelf, taxed at the rate of the day — never recomputed from scratch. 2 × $50 at 8.25 %,
  $108.25 on cards: → ×3 = **$162.38** (+$54.13), short $54.13; → ×1 = **$54.12** (−$54.13),
  $54.13 left on the cards for the audit. No card is touched. `qtyChangeMoney` is the same
  arithmetic for the screen (rounded half away from zero, like Postgres `round`).
- **Short → the person must choose** (`askCards`; missing → 400 `needsChoice` + the figure):
  - **Ask the gift card desk for $X more** → `notifyIssuersIfReady(cartId, { asked: true })`,
    awaited so the reply says whether the DM went (`ask.sent` / `ask.reason`).
  - **Don't ask now** → nothing sent; a **`cards_not_asked`** event ("$X owed, $Y on cards —
    Name chose not to ask the gift card desk yet (SKU size ×2 → ×3)…"). The automatic sends
    stay quiet for that same ask (reason `not asked — held back on purpose`); a different
    amount later (a new pair approved, another change) is a new ask and goes as before.
  - Lowering, or raising within the cards: nothing to choose.
  Closing condition 2 is **not** weakened — the cards must still cover the target to close.
- **`POST cart/ask-cards { cartId }`** — the later "Ask for $X more" (approver): funded/approved,
  list closed, nothing pending, short; once per ask ("already been asked" 409).
- **Trail:** `line_qty_changed` ("CW2288-111 size 9 ×2 → ×3 after the cards went out · gift
  cards needed $108.25 → $162.38"). The buyer gets it as a decision (`alertLinesDecided`); the
  group (premium → premium chat) gets `notifyLineQtyChanged`: "✏️ BC-#### — Alex changed …:
  ×2 → ×3 (the cards are already out)" + to fund now + "Short $X — the gift card desk has been
  asked for it / has NOT been asked yet" (or "The cards already out cover it").
- **Screen:** approved rows on a funded request get **Change qty** (not Change) →
  `QtyChangeModal` (BuyCart.jsx): the number box, then live "Gift cards needed $108.25 →
  $162.38 (+$54.13: 1 pair × $50.00 + 8.25% tax)", "On the cards already", and **"Cards now
  short by $54.13"** with the two choices as radios (nothing pre-picked). The money strip shows
  **Short $X** on a funded request; the gift-card panel shows "Name chose not to ask … (date
  EST)" and an **Ask for $X more** button for approvers until the desk is asked.
- **Unchanged on purpose:** `cart/decide` / Telegram replies on a funded request still refuse
  approved pairs (`decideBuyCartLines({ pendingOnly })`); the 409 now points at Change qty.
- Tests: `buy-cart.spec.js` › Telegram, direct › "changing how many after the cards are out".

### Market sales per size (Alex)
**Since 2026-12-03 the snapshot also feeds the buy call**: `repriceLine` judges a line by the
purchasing criteria (`payout-calculator.md` → "Purchasing criteria"), and one that makes the money
but sold fewer times on the market than the rule is a Watch, not a Buy.
What StockX's *Sales* tab shows — sold in 30 days / this week, avg · low · high, the last 5
sales — per line, for the approver. **From Alias (GOAT) recent sales, not StockX**: the
sanctioned StockX API has no sales history (`integrations.md`), and the gateway that does is
off-limits. `GET api.alias.org/api/v1/pricing_insights/recent_sales` (`aliasRecentSales`,
`api/_lib/alias.js`): ≤ 200 per call, newest first, **the size filter only works with both
condition params** (without them it answers every size). `api/_lib/marketSales.js`:
`readMarketSales({sku,size})` (catalog id cached 12 h, sales 10 min), `summarizeSales` (pure,
`now` passed in; `capped` = 200 returned and the oldest is inside 30 days → "200+"),
`salesSentence` for the card.
- A **snapshot** on the line (`market_sales` JSONB), like the buy call: read beside the price
  when the buyer asks (`priceLineNow` in `cart/line`) and re-read by **Price it**
  (`cart/price-line`). A desk's own add reads no market, so it has none until Price it.
- **Approver-only**: `market_sales(_at)` are in `CALL_FIELDS` — market prices, stripped from a
  buyer's copy.
- Shown: `18 sold/30d · avg $259` under the buy call; the full panel (`SalesPanel`) when the
  row is opened; on the Telegram card a "Market sales (GOAT/Alias), size 9:" line (one size) or
  `· 48 sold/30d avg $58` per row (one card per shoe). Never "0 sold" for a failed read — omitted.

### Full box (Andrew)
`full_box` per line — the pair comes in its own box, complete. A tick on the add form (beside
Premium, applies to every size asked), editable in ✎, a **Full box** chip on the row, `📦 Full
box` on the card (in the header when every size of a run says so), `· full box` in the trail.
Unticked = not said, not "no box".

### The buyer edits a sent pair (Andrew: "edit after submission to premium")
`cart/line` patch from the request's own buyer (`buyerFix`): their **pending** pair only, while
the request is in `LIST_ADDABLE` — size, shelf price, in-store count, full box, **premium +
tip** (the likely meaning of "to premium"). **Never the quantity** (ignored, it's the
approver's). The write is compare-and-set (`updateBuyCartLine(..., { onlyIfPending })`): a desk
deciding it in the same second wins and the buyer gets a 409. A changed tip is a NEW proposal
(`tip_status` back to `proposed`, the desk's earlier answer cleared). A shelf/tip change
re-prices off the captured market; a **new size is re-read** (price + sales) after the response.
Then the pair is **re-posted to the group** as a single card headed `✏️ CHANGED by …: shelf $50
→ $55` — replies to the old run card still work (sizes are read live).

### Not buying a pair — "X out" (Andrew)
`cart/line { lineId, skip:true }` → status **`skipped`** ("not buying"): an APPROVED pair the
buyer isn't grabbing, so the cards aren't sized for it. `skip:false` = Undo (back to approved
at the qty kept on the row). Rules (`skipBuyCartLine`, one compare-and-set statement): the line
is approved (skipped for undo), the request is `submitted/approved/denied`, and **no live gift
card exists** — after that the receipt says what was bought and the audit returns the rest.
The buyer, or a desk with a cost privilege on their behalf.
- Every money/receipt/pack reader filters `status = 'approved'`, so the target drops by itself;
  `recalcCartMoney` keeps `skipped_count`. The request's status follows its lines as after a
  decision (all X'd out / turned down → `denied`).
- **Never re-decided by an approver**: `decideBuyCartLines` skips `skipped` targets (one line,
  approve-all, turn-down-all), `decideLines` answers 409 "they X'd it out", and Telegram card
  replies drop skipped sizes (`cardLines`) — "the rest are turned down" can't rewrite their "not
  buying" into our "no".
- Group note (`notifyLineSkipped`): `✕ BC-#### — Andrew is NOT buying CW2288-111 size 9 ×2 (it
  was approved)` + the new amount to fund; the desk DM (`notifyIssuersIfReady`) re-announces a
  changed amount.

### Replies in plain words (Alex's screenshots, same day)
Alex answered cards the way people do — "take all", "Yes", "Two each size max", "$5 tip" — and
got an error for each, plus "Nothing was still awaiting a decision — someone may have got there
first · HTTP 409" on a reply that repeated what was already recorded. Now:
- **Whole-card answers** (`readWholeCardReply`, `src/lib/buyPaste.js`, tried first by
  `parseApprovalReply`): `take all` / `yes` / `ok` / `all` / `approve` / 👍 → every size, **as
  many as were counted in store** (1 where nobody counted); `2 each` / `two each size max` /
  `max 2 each` → that many per size, **never more than the store's count**; `no` / `pass` /
  `none` / `nah` / 👎 → all turned down. Number words read as digits; `size 15 x two` works.
  One-letter `y` / `n` / `k` are NOT read (a typo must not spend money). The answer under the
  card says how it was read ("Read "take all" as every size, … (1 of 10 — not counted).").
- **All except some sizes** (`readExceptReply`, 2026-11-06): `take all except 8.5`, `take all
  except 8.5 and 9`, `except 8.5 9`, `except 8.5, 9`; also `all but 8.5`, `take everything
  except 8.5`, `excluding` / `without` / `minus` / `other than`, and `2 each except 8.5`. The
  sizes named are turned down; the rest read as the first half would alone, so `take all` is
  still what's counted in store. Nothing is recorded for a size not on the card, a non-size
  (ranges like `8-9` included), a first half that doesn't say to buy (`no except 9`), or a reply
  that leaves no sizes. Works beside a tip (`take all except 8.5, tip ok`) and on one-size cards.
- **Amount-first tips**: `$5 tip`, `5 tip`, `5$ tip`, `5 dollar tip` (as well as `tip 5`).
- **A reply that changes nothing** → "✅ Already recorded — nothing changed (…)" — `decideGroup`
  sends only the lines that would move.
- **A BUTTON tap that changes nothing** (2026-11-04: Buy 1 on a pair already approved ×1 —
  a double tap, or two approvers agreeing — came back as "⚠️ Nothing was still awaiting a
  decision — someone may have got there first", which read as a conflict). The tap still goes
  through `decideFromTelegram` first (identity rules answer before anything), then
  `alreadyRecorded` (webhook.js) rewords a 409 whose line NOW holds exactly what was asked:
  "✅ Already recorded — nothing changed (size 12 ×1, approved by Alex)." + 👍 / 👎. Same for a
  picker number typed back. A different answer is not a 409 — it overrides as before.
- **No "· HTTP 4xx"** in the group (`answerOnCard`); the code goes to the server log.
- **Typed replies to a ONE-size card** (Buy 1/2/3 buttons) were silently dropped. Now read the
  same way (`handleLineReply`): a bare `3` = buy 3, plus every phrase above and the tip forms.
- The card's instructions add "Or just reply: take all (what's in store) · take all except
  <a size on this card> · 2 each · no".
- Unreadable is still refused, nothing recorded, and the error lists what works.
- **Every unreadable reply is kept** in **`telegram_reply_misses`** (new table → `db:setup`):
  card kind, the sizes it offered, the reply, the error, who sent it. Rules the reader refused
  for a REASON (unlinked tapper, funded request) are not misses. Decision on an AI reader
  (gpt-5.4-mini as a fallback, confirm-tap before recording) was **deferred until this has a
  week or two of data**:
  `SELECT reply_text, sizes, from_name, created_at FROM telegram_reply_misses ORDER BY id DESC;`

### Fixed on the way: unpriced pairs never got a card
`priceInBackground` `return`ed out of itself when neither Alias nor StockX had a price, which
skipped the card below it — a size with no market was never shown to the group. The read now
lives in `priceLineNow`, and the card always follows.

## The buy call is the APPROVER's (2026-09-11)
`canSeeBuyCall` / `redactCartForViewer` / `redactLineForViewer` in `api/_lib/buycart.js`.

A line's call — the BUY/WATCH/PASS verdict, the profit, the ROI, the payout and the
Alias/StockX prices behind them — is what the approver is judging. The buyer is the
party being judged. Knowing a pair reads as $60 profit is knowing exactly how much room
there is to argue; knowing it reads as a Pass before you have asked is knowing not to
ask honestly. **The buyer is not blind about the market in general** — the supplier
portal carries the Payout Calculator scoped to their own preset. What is withheld is
OUR call on THEIR request.

Two separate guarantees, and only one of them is about visibility:

| | Enforced where |
|---|---|
| A buyer never **sees** the call | `cart/get` (and every other endpoint returning a cart) strips it from the lines **and from the event trail**; `cart/price-line` answers 403 |
| A buyer never **writes** it either | `cart/line` ignores any call a supplier posts and reads the market itself |

The second one was a hole before it was a visibility question. `BuyCartAdd` used to fetch
Alias and StockX **in the buyer's browser**, compute the verdict, show it, and POST it —
so the party requesting the money supplied the figures justifying its release. A crafted
request could arrive reading "buy, $180 profit" with no market behind it at all. Staff
still post their own screen's snapshot (the calculator is the only place those numbers
are derived); a supplier's is discarded.

- **The trail is redacted, not deleted.** `line_priced` becomes *"Priced. The figures are
  on the approver's copy of this request."* and `line_added` loses its trailing
  `— buy`. A record that vanishes for one reader is worse than one that is brief: the
  buyer can still see that the market was read against their request, and when.
- **`final_cost` is NOT part of the call.** It is the buyer's own shelf price run
  through a cost stack they can read and edit on the same screen — hiding an arithmetic
  result from its own inputs would be theatre. "Lands at" stays on their table, and is
  derived server-side so it is true even when the market cannot be read at all.
- **Redaction is applied at every endpoint that returns a cart — and the QUEUE (2026-11-05).**
  `cart/list` selects `c.*` (so the stack) and used to send it to every buyer; `cart/create`
  returned the fresh row, preset stack and all. Both now go through `redactCartForViewer`
  (it leaves bare list rows bare: `lines`/`events` are redacted only if present), and
  `cart/costs` does too (a buyer can't reach it — `canWriteCosts` is false for them — so that one
  is defence in depth). The funding figures stay: `funding_tax_pct`, `funding_target`,
  `approved_amount` ride the row beside `cost_stack: null`, so the list's Needed column and the
  request page's shelf + tax breakdown are unchanged. **The trail leaked the stack too:** a
  `costs_edited` event's body is `describeCostChange` output ("Tip $5.00 → $9.00"), i.e. the stack
  one edit at a time; for a buyer it now reads "The costs on this request were updated by the
  desk." (`CALL_EVENT_BODY`). Staff keep the full before/after. Tests: `buy-cart.spec.js` "the cost
  stack never reaches a supplier's browser" (asserts on the raw response JSON, by key name).
  Still true after that: includes the ones a
  supplier cannot reach today. It is a no-op for staff, so it costs nothing, and a
  privilege that changes later cannot open a hole nobody re-audited.
- The buyer's screen loses the Buy call column, the call panel and the verdict on *Add a
  pair*; rows only expand for them once the stock panel has something in it, because a
  row that opens onto an empty box reads as a bug.
- **`canPrice` is `mayDecide || canAudit`**, mirroring the server's `canWriteCosts`.
  It used to be `canCost`, which is the *cost stack's* rule and wrong twice here: true
  for a buyer, and gated on `canDecide`, which is closed on a draft — so an approver
  looking at an unpriced line before it was sent in had no way to price it while the
  endpoint would happily have accepted it.

### Pricing happens AFTER the response, not during it
`priceInBackground` in `api/cart/line.js`. A buyer's add returns immediately with
`final_cost` only; the market read and the call land on the row a few seconds later,
logged with **no actor** so the trail reads as system-generated rather than crediting
the buyer with a call they may not make.

**Measured: 16,034 ms → 246 ms.** Alias runs ~16s on an ordinary day and 20–45s on a bad
one, and pricing inline made *Add to request* hang for all of it — the difference between
a tool you use on a shop floor and one you stop using. Nothing is lost by deferring it:
the buyer is not allowed to see the call, and the approver reads the line minutes or
hours later. If it fails the line simply stays unpriced, which is an ordinary state with
a way back (*Price it*) and the same one a timed-out quote has always left.

It is also the same **single** upstream read, moved rather than added — tapping a size
used to block on a quote, so a buyer trying three sizes and adding one spent three calls
and now spends one.

> **Testing note.** `newRequest`'s lines are added by STAFF by default (`linesBy`),
> because a buyer-authored line now costs one real Alias/StockX call; at thirty-odd tests
> that is minutes of suite time and an outage away from red. The buyer-authored path has
> its own test and pays for one call there.

## The buy call is a SNAPSHOT
Every line stores the verdict as the buyer saw it: call, final cost, best platform,
payout, profit, ROI, both market prices, liquidity, basis, and `quoted_at`. It is never
recomputed. An approver has to be looking at what the buyer was looking at; the market
moving in between is information, not a correction.

- The arithmetic is `src/lib/payout.js` — `calcCostBreakdown`, `calcPayout`,
  `dealVerdict`. Deliberately the same functions the calculator uses, so a cart line and
  a calculator line can never be priced by two code paths that disagree.
- The cost stack is the buyer's **own** payout preset (`payout_presets.supplier_user_id`),
  snapshotted onto `buy_carts.cost_stack` at creation. A preset edited next week must not
  restate what an approver was looking at.
- **A Pass can be added.** The buyer is in the shop and may know something the data
  doesn't; the red chip travels to the approver so the disagreement is visible rather
  than prevented. A tool that refuses to record what someone wants to buy just moves the
  conversation to a chat app where nobody can audit it.
- **The snapshot bends in exactly one place**: an edit to the COST side (above) re-derives
  the call, because the frozen number was computed against rates that have just been
  declared wrong. The MARKET half — `alias_price`, `stockx_price`, `liquidity`,
  `quoted_at` — is never refreshed, so the call still answers "at the prices the buyer was
  looking at".
- **No market price means NO call, never a Pass.** "We didn't look" and "we looked and
  it's bad" are different answers to somebody deciding whether to spend, and the line
  renders *Not priced* rather than an empty chip.

### Showing the working, and pricing a line that never got one
**A line opens.** Clicking a row expands the Payout Calculator's own verdict card for
that pair — chip, "lands at … a pair", profit / ROI / platform, the risk band, the
calculator's sentence, and the Alias and StockX prices it was computed from with the date
they were quoted. A chip on its own is a number nobody can check, and the same call read
on the request and on the calculator must not look like two tools' opinions.

- The **numbers** come off the stored snapshot; only the **prose** (note, risk, spread) is
  re-derived, by `lineCall` in `BuyCartAdd.jsx`, from the same inputs the server used. One
  source of truth for anything a person decides on.
- `best_platform` stores the KEY. Print it raw and the row reads "via alias" beside a
  calculator saying "via Alias".

**`cart/price-line` re-reads the market for one pair.** The snapshot rule assumes there
*is* a call — a pair added while api.alias.org was running 20–45s TTFB stored no market
price, reads *Not priced* forever, and there was no way back short of deleting the line
and re-adding it, while the same SKU prices fine an hour later.

- Same people as the cost stack (`canWriteCosts`): the buyer on their own request, or
  either desk. Pricing writes the number an approval is judged on.
- **Explicit and named, never automatic.** `line_priced` carries the prices it found and
  what the call was before — an approver who re-prices has chosen to look at today's
  market instead of the buyer's, and the record says so. The button says as much.
- **Finding nothing is not an error, and must not be written as one.** Both sources empty
  answers 200 with `priced:false` and a sentence; writing two more zeros is what created
  the problem this endpoint exists to undo.
- **An inexact StockX match needs CORROBORATION.** `stockxProductForSku` falls back to
  the first search result when no product carries the style code, flagged `exact:false`.
  The calculator shows that to a person; here it would be *stored* as the call an approval
  is judged on — probed with `ZZ0000-999` and it came back a confident **"$264, BUY"** off
  a Nike Vomero. But refusing every inexact hit throws away real prices, because StockX's
  styleId formatting often differs from the code on the box (`IO8116-600` is inexact and is
  the right shoe). So Alias decides: **Alias priced it too** → the code is a real shoe and
  there is a second opinion beside it, use the hit and say "matched by name" in the trail;
  **Alias found nothing** → nothing says the code exists, refuse, and name the shoe it
  nearly used so the buyer can check what they typed.
- Basis is kept (`line.basis` → `consigned`), so a re-price cannot quietly switch which
  question was asked.
- There is **no unique index on (cart, sku, size)** — a line carries its own shelf price
  and its own verdict, so the same pair seen in two shops at two prices is two true rows.

## What we already hold (2026-09-10)
`api/cart/stock.js` · `stockOnHandBySizeForSku` in `db.js` · `StockPanel` in
`BuyCart.jsx` · **What do we already hold?** above the lines.

**Every SKU on the request is checked** (2026-11-13). It used to stop at 25 and show
"Only the first 25 styles on this request were checked", leaving the rest of a big
request with no number. Now the styles are read 5 at a time (`CONCURRENCY`), and
Shopify is cached ten minutes per style, so a big request is a little slower to fill
but never partial.

The request answered what a pair costs and what it would sell for, and said nothing
about the six already on our own shelves. An approver reading a healthy ROI had no way
to see that PH is still trying to move last month's, so the same shoe got bought again —
and the buy call, which is about the *market*, would go on saying BUY every time.

**It loads with the request for the desk** — anyone holding approve or audit, on a request
that is not closed/cancelled/written off. It was a deliberate press because it calls
Shopify, and that was the wrong call: the one moment the figure decides anything is while
somebody is looking at pending lines, and a number you have to go and fetch is one that
gets skipped on the busy days when over-buying actually happens. It stays a press for a
buyer (they are not the one deciding), and *Recheck what we hold* re-reads it.

Bounded: once per opened request, Shopify cached ten minutes per style, our own half one
indexed query. Every line is read at once because an approver scanning twelve of them
wants to spot the one we are about to buy a third of.

**The basis is Shopify plus what is not yet listed**, and the two halves must not
overlap:

| Half | Why it is the authority for it |
|---|---|
| **Shopify** for pairs we have LISTED | every channel lands there (`shopify.md`), so a pair that sold this morning is already off its count while our own `items` row reads in-stock until somebody scans it out |
| **Our own `synced_shopify = false` units** | Shopify cannot see these at all — still being priced, no-box, in-store, existing stock, held pre-sell — and reports zero for them, correctly |

So the seam is **`synced_shopify`**, and `we_hold = shopify.qty + ours.not_listed`. Our
own count of *listed* pairs is deliberately **not** added: it is the same shelf Shopify
already counted, and adding it tells an approver we hold ten when we hold five, which
turns down a buy we wanted.

- **`pre_sold` is reported beside the count, never inside it.** "We hold 6" and "we hold
  6, 2 of them spoken for" lead to opposite decisions (`pre-sell.md`).
- **The no-box / in-store / pre-sell tags are subsets of the not-listed half**, not
  additions to it, and the copy says "of them" — the first draft read as double.
- **`kind='boxes'` is excluded outright**: an empty shoe box is not a pair
  (`empty-boxes.md`).
- **Sizes match on an exact trimmed label**, the same rule the advisor's breakdown uses.
  `7.5` and `7.5W` are different shoes on different feet.
- **A Shopify outage is never a zero.** The basis flips to `our_records_only`, the panel
  says which, and the figure becomes our own `on_hand` — never a half-count printed as a
  whole one.
- **The gap is a finding.** Our records saying 8 listed while Shopify shows 0 means ~8
  sold and never scanned out, and the panel says so rather than folding it into the sum.
- **A line with no size gets `we_hold: null`**, not 0 — "we hold none of that size" and
  "this line has no size" are different answers and only one argues for buying.

The row chip goes **amber only when we already hold at least as many as are being asked
for**. Any-stock-is-amber made a single spare pair look like a reason to stop.

Readable by anyone who can read the request, the buyer included — a buyer standing in
the shop is the one person who can still decide not to pick it up, and suppliers can
already ask the advisor the same question (`SUPPLIER_TOOLS`). It is Shopify's belief
plus our own records and the panel says so out loud: **not a physical count**.

## The gift card merchant (2026-11-10)
Owner's ask: buyers say which merchant's gift cards they need, so the desk hands over a
card the till will actually take. `buy_carts.gc_merchant` holds a **key** from
`src/lib/giftCardMerchants.js`:

| key | label (what everyone sees) |
|---|---|
| `nike` | Nike |
| `footlocker` | Foot Locker / Champs Sports (one card, both banners) |
| `adidas` | Adidas |
| `finishline` | Finish Line / JD Sports (one card, both banners) |
| `dicks` | Dick's Sporting Goods |

- **Picked from a fixed list** on New request (`FormModal` select, above "Which store?").
  `cart/create` refuses a missing or unknown key (400). Nothing typed is ever stored.
  `retailer` stays as the store location.
- **Older requests** (opened before this) have `gc_merchant` NULL. Their request page shows
  an amber "Gift cards for:" row with a picker, and `cart/submit` won't close the list until
  one is picked. That check is skipped once cards are on it (an old request re-closed after
  a top-up): the merchant is locked then, so asking would block the buyer for good.
- **Changing it**: `POST /api/cart/merchant { cartId, merchant }`. Allowed for the buyer (own
  request), approvers and the gift card desk, **only while `gc_total` is 0** and the status is
  draft/submitted/approved/denied (`merchantEditable`; the same guard is in the UPDATE, so a
  card recorded mid-request wins). Logged as `merchant_set` ("Gift card merchant: A → B").
- **Where it shows**: the queue (a "Gift cards" column; "Nike cards ·" on phone cards); the
  request header; the desk's section heading ("Nike gift cards", with a warning if none is
  picked); a "Gift cards: Nike" line above "Store:" on every Telegram card and on the desk's
  "waiting for gift cards" DM; and the buyer's "cards released" alert ("$200 in Nike gift
  cards"). Webhook payloads carry `request.gc_merchant` (the label).
- A card recorded with no retailer typed is filed under the merchant's label (then the store,
  for old requests): `cart/gift-card`.
- To add a merchant, add a row to `GIFT_CARD_MERCHANTS`. No migration: the column is free
  TEXT, and the list is the check. Rewording a label touches no rows.

## Gift cards — the only bearer instruments in this app
`api/_lib/secrets.js`: AES-256-GCM under **`BUY_GC_KEY`** (32 bytes, hex or base64),
stored `v1:<iv>:<tag>:<ct>` so a key rotation stays possible.

- **Fails closed.** No key → pasting a card is refused (503) with a clear message;
  uploads still work. Storing the codes in the clear because an env var wasn't set is
  exactly the outcome the encryption exists to prevent, and it would be invisible until
  it mattered.
- **A code is never in a list payload.** `getBuyCartFull` selects `code_last4` and never
  `code_enc`. Reading one is `cart/gc-reveal`, one card at a time, and it **writes the
  `gc_revealed` event BEFORE it decrypts** — if the reveal fails halfway the record
  still shows somebody asked, which is the question an auditor is trying to answer.
- **Who may reveal:** the issuing desk, and the buyer whose request it is — the buyer
  only once the cards have been *released*, because a code visible before funding is a
  code that could be spent before it was approved.
- Cards are **voided, never deleted**. A card that went out and came back is a thing
  that happened to company money. Voided cards drop out of `gc_total`.
- Card images and the receipt are **proxied** (`api/cart/file.js`), never a bucket URL —
  a photo of a card is as spendable as the digits. Same rule as the courier labels.
  `Cache-Control: private, no-store`, and the client holds an object URL it revokes.

### Reading the cards off the file (2026-09-17)
`api/cart/gift-card-read.js` · **Read the cards** beside each uploaded card file ·
review table in `BuyCartGiftCards.jsx`. The cards arrive three ways and all three land
here: a cardwell.fund card face (CARD NUMBER · PIN · barcode), a phone screenshot of one,
or a table — a spreadsheet screenshot or PDF listing a batch, one card a row
(balance · number · PIN). **No AI, since 2026-11-06, and nothing leaves this server.** An **image**
is read with tesseract (`readCardsLocally`, the checked-in `eng.traineddata`, ~1 s): twice, plain and
with light and dark swapped, and it counts only if the two agree on the number and PIN. A picture of
a table counts row by row on the same terms. A **PDF** is read from its text with pdfjs (`cardsFromPdf`:
`cardsFromPages`, labels on a card page, `cardsFromText` on a table). A **PDF page with no text** is
one picture (cardwell's PDF, a card face a page, prints no balance), so the page's picture goes through
the image reader; `unread` counts pages nothing came off and the screen says so. A file that reads as
nothing says to type it in, and can be deleted. Receipts and cancellation photos still use the AI.
- **The reader records nothing.** Rows come back to a review table — full number, PIN,
  balance, each editable, ticked per row like the receipt rows — and *Record N cards*
  posts each ticked row through the ordinary `cart/gift-card` add, so the encryption,
  the masking and the trail are the same code. It stops at the first refusal and says
  how many landed. A blank balance (a card face prints none) blocks the button; *Set
  every blank balance* fills them at once. A row whose last four match a card already on
  the request starts UNTICKED and says so (`already`, from `listBuyCartCardTails`) — a
  hint, never a refusal.
- **Issuing desk only** (`issue_gift_cards`), 12/min, `kind='gift_card'` files only;
  the event `gc_read` records how many were read from which file by what — **never a
  digit**. R2 is checked *after* the access checks.
- **Upload + read are preparation and open before the list is closed** (`canPrep`);
  recording stays behind `cardsIssuable`, and the button says why.
- **Viewing is a gallery**: `ImageZoomModal` gained `thumbs` / `index` / `onSelect` /
  `onDownload` — ‹ › paging, a thumbnail strip under the image (other images are fetched
  in the background as the viewer opens), and a download button in the bar. The panel
  is drawn whenever card files exist, even before cards can be recorded.

### Card files read on the server (2026-11-06)
The desk's complaint: cardwell gives a ZIP, each picture took a press (about a minute a card, on
prod's trail), and every balance was typed. **The server now does the reading, with no AI:**
- **Upload anything, as many as you like** (`multiple`): pictures, PDFs, CSVs, or **a ZIP**.
  `file-attach` queues each `gift_card` file; `api/_lib/gc-read-worker.js` reads them one at a time
  (`readCardFile`, the same reader as the per-file button). Closing the page doesn't stop it, a
  restart requeues what was mid-read, **Stop** empties the queue. A failing file is `failed` with
  plain words after 3 tries; it never blocks the others.
- **A ZIP** (`cardFilesFromZip`, `api/_lib/gcCards.js`, fflate) is unpacked into one `gift_card` file
  per picture, because the all-cards PDF pairs each card with its own picture, then the ZIP is
  deleted. Types are sniffed from the bytes; junk (`__MACOSX`, dotfiles) is ignored; other files are
  counted as `skipped` on the trail. Up to 200 files, 20 MB each, 300 MB in all. Full card numbers in
  file names are masked. R2 keys are fixed per ZIP + entry, so a restart resumes without duplicates.
- **`buy_cart_card_reads`** (new table → `db:setup`, in `LIVE_TABLES`): one row per file — status, counts,
  and the cards as **`enc`, encrypted like a recorded card** (no `BUY_GC_KEY` → `failed`, never in the
  clear). Its own table so `enc` can't reach a screen through a query on `buy_cart_files`; `getBuyCartFull`
  joins only the status columns.
- **`POST cart/gift-card-reads`**, `issue_gift_cards` only: `queue` (files with no reading) · `cancel` ·
  `results` · `clear`. **Digits leave the database only on `results`**, from the **Review the N cards read**
  button, never on page load, with a `gc_read_all` trail row of who and how many. The worker adds one
  `gc_read_all` summary row when a request's queue empties, so 50 files don't push out the trail.
  Suppliers don't see these rows (`isCardFileEvent`).
- **One review table** across every file (`mergeCardReads`): one row per full number, and a CSV's balance
  fills in a picture's blank. Two files disagreeing on a PIN or balance → row starts unticked, "files disagree".
- **Record is one call** (`cart/gift-card` `{ cards: [...] }`, up to 200, in order, checked first). The
  old one-call-per-row loop hit the 60/min limit on a big batch. It answers how many landed, so
  pressing again can't record a card twice. The stored readings are cleared after a full record.
- **The balance can't be read off a cardwell card: the face and the PDF print only the number and PIN**
  (checked on the real file). **Cardwell's CSV has it** (`Retailer,Card number,PIN,Added,Balance`, read
  by `cardsFromCsv` as is, checked on a real export; one card was $20.86 among $200s).
- **The desk's flow: the CSV, then the ZIP** (owner, 2026-11-06). The CSV is the card's details; the ZIP's
  pictures are only for the supplier, whose all-cards PDF carries the barcode the cashier scans. So a picture
  named for a card on a read CSV (`cardTailFromFileName`: `001-nike-4832.png`) is **not OCR'd**: it gets
  `gc_last4` and read status `picture`. Names matched the card 13 of 13 on prod when checked. A picture of a card
  the CSV doesn't list, or with no such name, is still read, so that card comes up for review. ZIP first
  works too, just with OCR. **The PDF pairs** by `gc_last4`, then the name, and reads only if neither settles it
  (never read, or two cards ending alike). **No barcode picture for N cards** warns the desk on the funding
  panel before release (not on a request with a card PDF, whose pages can't be judged from the page).
- With no CSV, **Set every blank balance**,
  which until now stopped at the first keystroke (typing 200 set every row to $2). A hand-edited row keeps its own value.
- A PDF of up to 200 pages is read (was 60, silently); pages past that count as unread and the screen says so.
- The per-file **Read the cards** button still works (`cart/gift-card-read`, one file, straight away).

### E-gift PDFs, CSVs, and all the cards as one PDF (2026-09-30)
- **An e-gift PDF, one card a PAGE** (Nike's layout) prints "Gift Card Value:", "Card
  Number:" and "Pin:" on lines of their own, so the row reader found every number and
  **no PIN or balance** (measured on an 8-card Nike PDF). `cardsFromPages` now reads a
  page holding exactly ONE long number as a card face and takes its PIN / value off
  their **labels** anywhere on that page; any other page is still a table read row by
  row (`cardsFromText`). The real file: 8/8 numbers, PINs and $200 values.
- **A CSV** (the card seller's export: number · PIN · balance) is a gift-card file too
  (`text/csv`, gift_card kind only — file-sign/file-attach refuse it for a receipt or a
  shoe). `cardsFromCsv` finds the columns by header in any order, or by what the cells
  look like when there is none. A number Excel already turned into `6.06E+18` has lost
  its digits: it is **counted (`mangled`) and said**, never guessed.
- **Download all N cards (PDF)** → `GET api/cart/gift-cards-pdf` (pdf-lib, server-side):
  a page per LIVE card — balance, full number, PIN, and that card's own picture under
  them (its barcode is what the till scans); footer = request code · who it was printed
  for · EST time. It prints every code, so it is **gc-reveal's bulk form with the same
  rules**: the desk any time, the buyer on their own request once released; the
  **`gc_pdf` trail row is written BEFORE anything is decrypted** (count + total, never a
  digit); `no-store`; 6/min.
- **Page order = the CSV's row order** (rule, 2026-09-30): whenever the request has a
  CSV card file, the pages follow its rows, matched on the full number — never the order
  cards were recorded or images uploaded/read. Several CSVs: upload order, each by row.
  A card on no CSV keeps its recorded place, after them.
- **Pairing a picture with its card:** a PDF page by the FULL number in its text layer
  (the page is embedded as-is); an image by **`buy_cart_files.gc_last4`** — set when the
  image is read and names exactly one card (the last four, never the number). An image
  never read is read once at download time and remembered. A picture matching no live
  card is still printed, at the end, under a heading that says so.
- **`cart/file` keys the buyer's release check on the FILE's kind**, not the `?kind=` the
  caller sends — leaving that parameter off used to fetch a card image before release.

## The receipt
### Attaching it and reading it are two different permissions
- **Anyone who can reach the request may ATTACH one** — the buyer on their own request,
  and PH / warehouse / admin on any of them (`cart/file-sign`, `cart/file-attach`,
  `canUpload` on `BuyCartReceipt`). It is evidence, it usually needs doing from a phone
  by whoever has the paper, and a request that waits because the one person with the
  button is asleep in another timezone is the problem this process exists to solve.
- **Stating what it SAYS stays gated** (`cart/receipt`, `canEdit`): the buyer, either
  desk, or the auditor. That total is what the whole reconciliation runs against and
  those lines are what the purchase order is raised from — it is a claim about money.
- Somebody who may attach but not commit gets **no review table** after the upload. A
  filled-in form with no button reads as broken rather than as "not your step".
- A **card image** is still the issuing desk's alone — crossing them would let anyone add
  "gift cards" nobody issued, a line in the ledger with no money behind it.
- All three file endpoints refuse a `closed` / `cancelled` / `written_off` request.

### Removing a file
`api/cart/file-delete.js`. Almost always a wrong file — the shot before the one in focus,
a different request's receipt — and leaving those on the record makes "1 file on file"
mean nothing.

- **The record of the removal outlives the file.** `file_removed` is written with the name
  and the actor BEFORE the object is deleted, the same ordering `gc-reveal` follows: write
  that somebody acted, then act.
- **Who:** whoever uploaded it, or a buying desk. Being able to read the ledger is not the
  same as being able to edit it.
- Refused on a `closed` / `cancelled` / `written_off` request — nothing may be pulled out
  from under a reconciliation already signed off against it.
- The ROW must not survive a half-failure; a bucket object that outlives its row is
  litter, a row that outlives its object is a broken download button.

### Reading a photo: the vision model first, tesseract behind it
`api/cart/receipt-read.js`. A phone photo of a receipt is not OCR-able — measured on a
real one at ~132 DPI, tesseract returned **nothing**. The same image through
`gpt-5.4-mini` returned **all ten lines, nineteen pairs, $1,395**, and correctly took the
Net Price over the ticket price on every discounted row. ~$0.0024 a receipt at 1,555
input / 270 output tokens.

- **A PDF never goes to the model.** Its text is already there; paying to look at a
  picture of text we can extract would spend money to lose accuracy.
- **Server-side.** The key never reaches the browser and the image is pulled from OUR
  bucket rather than posted up a second time by the phone. Downscaled to 1500px and
  EXIF-rotated first — image tokens are what the call costs, and a receipt needs nothing
  like camera resolution to be legible.
- **Tesseract is the fallback, not a dead end.** No key, a timeout, a refusal → the
  reader that needs no network and no budget, which sometimes still works.
- Rate limited to 12/min (tighter than the upload — this one costs money per call), and
  every read writes `receipt_ai_read` to the trail **including whether it agreed with the
  receipt's own totals**.

#### Receipts that print UPCs, and long receipts (2026-10-27)
A Nike Factory receipt prints `NIKE METCON 8 / 00196154520164 Size: 10` — a UPC, no style
code — and is a long strip photographed lying sideways. The old pipeline (whole photo shrunk
to 1500 px, prompt asking for a style code "e.g. HJ5996-001") returned 26 invented lines for
22 items, copying the prompt's example code. Now (`api/_lib/receipt-ai.js`):
- **Image:** EXIF-rotate → crop to the paper (`paperBox`: bounding box of the bright pixels on a
  400 px greyscale copy; skipped when the paper already fills the frame) → stand it upright when
  it's much wider than tall → long edge **2400 px**. ~1,900 tokens in for the 22-item receipt.
- **Prompt** asks for name, **UPC**, style code ONLY if printed, size, Final Price; no example
  codes in it any more.
- **Read twice on the buying request too** (`readReceiptTwice`, as store orders already were);
  disagreeing totals are a `check` problem.
- **Every UPC is checked before its style code is used** (`resolveReceiptUpcs`): the GS1 **check
  digit** (`src/lib/gtin.js` — catches a changed or dropped digit), the **receiving UPC lookup**
  (`resolveUpc`: StockX → Nike → our stock → Alias), and the **size it names vs the size
  printed**. A misread UPC is **repaired** only when exactly one valid UPC from either reading
  fits the line (same size + price, names agree). Anything that fails keeps its price, gets a
  blank style code and a **`note`** shown under the row in the review table; the check says
  "N lines need their style code typed in". A name that disagrees keeps the code with a note.
- Measured on the real receipt, 3 runs: all 22 lines + all totals right twice; once a UPC
  misread in BOTH readings was flagged for a person (never guessed). ~$0.006 per receipt.
- Tests: `e2e/receipt-upc.spec.js` (check digit, resolve/repair/flag with a stubbed lookup,
  crop + stand-up on a synthetic sideways strip).

#### The paste FORMAT + the ChatGPT prompt (2026-12-04)
Owner, on BC-33 (Dick's Sporting Goods: a name, a **UPC** and a price per line — no style code,
no size): pasted text read as nothing, because the till parser needs a style code on the line. Now
there is **one written format** any receipt can be turned into, and a prompt that makes ChatGPT
write it from the photo:

```
ITEM | <name> | SKU: <style code> | UPC: <digits> | SIZE: <size> | QTY: <n> | PRICE: <paid for one>
SUBTOTAL | 918.49
TAX | 75.78
TOTAL | 994.27
ITEMS | 18
NOTE | <what could not be read>
```
- `src/lib/receiptParse.js`: `isReceiptFormat`, `parseReceiptFormat`, **`RECEIPT_CHATGPT_PROMPT`**.
  **The first field is always the name as printed** (a shoe printed as "Style: Samba OG" or
  "SKU: Samba OG" is a name, never a field). Fields after it are **labelled** (any order; `TOTAL:` = line total instead of `PRICE:`); any
  of SKU / UPC / SIZE may be empty (`SKU:`, `-`, `N/A`). One ITEM line switches the whole paste to
  this reader — the till reader is not run on the same text (a shoe would count twice). A line with
  no price, or with nothing naming the shoe, is listed as left out, never dropped silently.
- **UPC-only lines** go to **`POST /api/cart/receipt-upcs`** `{cartId, rows}` → `resolveReceiptUpcs`
  (check digit → StockX → Nike → our stock → Alias; name vs catalogue) → style code + size, or a
  `note` on the row ("isn't in StockX, Nike or our stock", "fails its check digit"). A row that
  already has a style code is not looked up. **A bad check digit is never repaired here** (the photo
  reader repairs from its second reading; a paste has none, and with no size printed "the one other
  line that fits" would be a guess at the size). Nothing is saved; rows land unticked as always.
  Same access as `receipt-read`; 300 rows, 120 distinct UPCs, 12 calls a minute.
- The paste carries its own subtotal / tax / total / item count, so `checkReceiptRead` runs on it —
  on the figures it PRINTED only (an absent tax is unknown, not $0.00).
- **Strict where a wrong read is money:** an amount must be one whole number (`1300.00`, `1,300.00`;
  the till reader's `MONEY_RE` would read 300.00), a quantity a whole number (`1.0` = 1, never 10), and
  a **UPC with anything but digits, spaces and dashes in it** (the `?` the prompt uses for an
  unreadable digit) or not 12–14 digits is **never looked up and never cut down** — the row keeps its
  price and says why (`readUpcField`, used by the parser and the endpoint).
- Everything pasted and not in the table is said: unusable ITEM lines, lines past the 300 cap, and the
  receipt's own `NOTE |` line. It has its own line on the screen (`readSaid`, `.bc-read-said`), kept for as
  long as that reading's rows are — another message (an email that found nothing, a failed lookup)
  goes beside it, never over it. A name-only line shows its printed name under the style-code box.
- **The review is locked while a lookup is out** (`looking`, its own flag — not `busy`, which an
  upload or save would take over): the rows are shown with their prices inside a disabled
  `fieldset.bc-review-lock`; no edit, tick, add, remove, save or upload until the answer is in (a few
  seconds). Cancel is the one thing left and drops the answer (`readNo`). So the answer always lands
  on exactly the rows that were sent: each looked-up line takes the style code, the UPC's own size
  (checked against a printed one; carries W / Y / C) and the note; other lines are not touched.
  A style code with no size on a line that printed none says so, even beside another note (`sized`).
  **Every reader starts with `newRead()`** (paste, photo, email, re-read): a lookup still out for the
  previous reading has no table to land on, so rows, totals and source always come from one read.
  The email readers cannot be started while the table is locked. A save ends the reading too (`newRead()`), and
  nothing can be read in while a save is on its way (`saving`, its own flag; `held` = looking or saving
  gates every reader and the upload). An email that comes back with NO lines
  replaces nothing: a reading on screen keeps its rows, its lock and its lookup. Lines past the 300 cap
  are counted, and the message says the receipt cannot be saved complete here (the save endpoint keeps
  300 lines at most — as it always has).
- The whole prompt is also in the fold-out (copy falls back through `copyToClipboard`). It tells
  ChatGPT to write `TOTAL:` in place of `PRICE:` for a multi-pair line that prints no unit price.
- A till's own heading such as `Item | Size | Qty | Price` is not the format (an ITEM line needs a
  labelled field), so the till reader still reads what is under it.
- Receipt section: **Copy the ChatGPT prompt** beside Read it, and a fold-out showing the format.
  The prompt forbids guessing: a style code or size that is not PRINTED stays empty (the app looks
  the UPC up; an invented code would be saved as a fact), one ITEM line per printed line (never
  merged), price = what was paid after the line's own discount.
- Measured on BC-33's receipt: all 8 distinct UPCs resolved (ID1481 ×4 sizes, HQ4614-001, IV2712-001 …), ~4 s.
- Tests: `e2e/receipt-upc.spec.js` (format, the prompt's own examples parse, the BC-33 lines),
  `e2e/buy-cart.spec.js` ("pasted in the ITEM format", "receipt-upcs: who may ask…").

#### The closing checklist shows what is LEFT
Outstanding conditions render at full strength and completed ones recede — it was the
other way round, so the list drew the eye to the work already behind you. Within each
group the outstanding ones sort first, each condition's `detail` sits on its own line
under it (run together they read as one sentence), and each group carries its own
progress bar: the two halves are answerable weeks apart, so a single overall figure hides
which of them is actually holding the request open.

#### The model is a reader, not a decider
It fails differently, and that is the whole design. Tesseract garbles visibly
(`fussssonn 12.8`); a vision model returns a well-formed row with a plausible style code
and a plausible price. **On a money screen a plausible wrong number is the worst possible
output** — it looks exactly like a right one.

So the receipt checks itself (`src/lib/receiptCheck.js`), on arithmetic off the paper
rather than trust in the model:

| Check | Catches |
|---|---|
| rows sum vs the printed **subtotal** | an invented line, or a missed one |
| quantities sum vs **Items Sold** | a misread quantity column — which leaves the money looking reasonable while misstating every unit price on the line |
| subtotal + tax vs the **stated total** | weakest, and last: plenty of tills print no tax line |

A receipt that prints no totals is reported as **unverifiable** rather than passing —
"we couldn't check this" and "this checks out" must never look the same. And a clean read
says so out loud: silence and success reading identically is what stops people looking.

### OCR needs the receipt to fill the frame
A phone photo of a receipt lying on a desk is a narrow strip of grey-on-grey text in a
big frame of wood grain — tesseract measured the one that prompted this at **~132 DPI**
and read *nothing* from it. `sharpenForOcr` (canvas, no new dependency: grey-scale, 3×
upscale, threshold toward black and white) recovered several rows from the same photo.
Measured against the same image and parser, not assumed.

It is not a cure. That photo still yielded 4 of 10 lines with wrong quantities, so:
**rows with no stated total is treated as a half-read** and says so, because half a
receipt looks like it worked and none does not. The empty-result message names the actual
fix — retake it with the receipt filling the frame, or paste the text.

The **file** is evidence and is uploaded first, kept whatever happens next. The **lines**
are a reading of it, and a reading can be wrong, so they land in an **editable table**
and nothing is committed until a person has looked at them.

Three sources, one parser (`src/lib/receiptParse.js`): pasted text, PDF text via pdfjs
(the machinery `manifestImport.js` already uses), and tesseract OCR on a photo. All
three were already dependencies; none costs an API call.

- **The two-line item shape is the normal one.** A till prints the product and its style
  code on one line and the size, quantity and money indented underneath. A style code
  with no money beside it is a *header waiting for its numbers*, held open for the next
  line — and only the next line, never a noise line, which is what stops an unclosed
  header swallowing the `GIFT CARD … 200.00` rows at the bottom.
- **Unit vs total is most of the care.** `2 @ 84.99` states the unit outright; prefer a
  total the till printed over one we multiply. Otherwise take the LAST money token as
  the line total and divide — tills print the extended price last, and dividing a total
  is safe where multiplying a misread unit price is not.
- **A DISCOUNTING till prints the ticket price on the item row and what was actually
  charged two lines below it.** The Athlete's Foot shape is
  `IM4613-400 8   3   405.00` / `Discount -285.00` / `Net Price 120.00`, and read at face
  value it stated **$3,320 of spend against a real $1,395**. `Net Price` now amends the
  row it follows (within 3 lines, so a stray one at the foot cannot rewrite an item from
  the top), and `Discount` is skipped without ending that reach.
- **The COLUMNAR row shape**: style code, size, quantity and money in unlabelled columns.
  The bare `3` was being dropped, so three pairs read as one at $405 each. `COLUMNAR_RE`
  is anchored to the whole remainder of the line on purpose — an unanchored bare integer
  would start being read as a quantity anywhere, and a quantity read wrong misstates every
  unit price on the receipt.
- **The receipt's THREE figures are kept, not one.** `receipt_subtotal` + `receipt_tax`
  beside `receipt_total` (**needs `db:setup`**). The review footer asks for all three in
  the order the till prints them and checks them against each other live — `subtotal +
  tax = total`, and the rows against the subtotal. It used to ask for the total alone and
  then GUESS at the gap ("usually the tax"); now that is arithmetic. Blank stays absent,
  never 0 — a stored zero would read as "the shop charged no tax".
  **`balance_remaining` is worked out against the TOTAL**, because that is what the cards
  were charged.
- **Both totals are shown and neither is silently chosen**: what the rows add up to, and
  what the receipt *says*. On a shop receipt they differ by the tax, and that gap is the
  difference between "we read this receipt" and "we read most of it". The **stated**
  total is what the reconciliation runs against — it is what the cards were charged.
- **Every row a reader produced is ticked by a person before it saves (2026-09-16).**
  `unchecked()` marks each machine row `ok:false` (paste, PDF, OCR/AI, email alike); a row
  added by hand is `ok:true` by construction. Rows tint amber while pending and green
  once ticked (`.bc-row-tick`, `.bc-row-pending` / `.bc-row-ok`); **Save is disabled
  until all are ticked** and says how many remain. Editing a field does NOT tick the row
  — somebody who fixed the size may not have looked at the price beside it. The totals
  check catches a wrong sum; it cannot catch an 8 read as a 9, which is what the tick
  is for. `ok` never leaves the browser.
- **Something visibly happens while a read runs.** `ReadProgress` (`.bc-readprog` — NOT
  `.bc-progress`, which is the milestone strip; fifth class-collision near miss) shows a
  bar under the email form / files header: real percent for OCR, elapsed-time against
  an expected duration otherwise (email 18 s, AI 9 s), capped at 95% so it never sits
  at "done" — the result replaces it. The suite covers the ticks
  (`buy-cart.spec.js` → "ticked by a person").
- `source` accepts `email` (server whitelist + the `buy_cart_receipt_lines_source_check`
  constraint — **needs `db:setup`**); before that an email-read line was saved as `manual`.
- `compareReceiptToApproved` flags `bought_unapproved`, `approved_not_bought` and
  `qty_differs`. Approved and bought are different claims and both are kept; where they
  part is a finding for the audit, not something to tidy away.

## The receipt finds its own email (2026-12-09)
Owner: "whenever they enter the order number, or the system parses it off the receipt they uploaded, it
should automatically search that order number in the Gmail / Yahoo and read it from there, without Make."
The search itself is `cart/receipt-email` below, which now runs on our own mailbox connection
(`docs/context/mailboxes.md`). What is new is that nobody has to ask.

- **Every reader hands back the order number** when the receipt prints one, `src/lib/receiptOrderNumber.js`:
  only a LABELLED number (Order # / Order Number / Confirmation # / Transaction # / Trans:), 5–40
  letters-digits-dashes with at least 4 digits; "Order total", dates, barcodes and store numbers are not one.
  The text readers (`parseReceipt`, and `ORDER | …` in the paste format + the ChatGPT prompt) and the photo
  reader (`receipt-ai.js` asks for `orderNumber`; read twice — two different numbers = no number).
- **`autoFind` in `BuyCartReceipt.jsx`**: after an upload / PDF / photo / paste is read, a number of 6+
  characters is searched by itself (`{ auto: true }`). An email **with lines** replaces the reading on
  screen — said in a line above the table, with **Use the upload's reading instead** (puts it back whole).
  No email, an email with no lines, or a failed search changes nothing on screen and says which.
  **Rows the person already edited or ticked (or a save on its way) are never overwritten**: the email is
  then offered (`ready`: "Use the email's lines instead"), not applied (`touched`, `savingNow`).
  The answer is dropped if the person has read, saved or cancelled since (`readNo`).
- With `auto`, an email is filed on the request **only when it has lines** (a tracking email that happens to
  carry the number must not become evidence nobody chose). The event log says the number came off the upload.
- **Typed numbers:** pasting a number into the field, or typing one and leaving the field, searches without
  the button — once per number (`lastTxn`), 6+ characters. Enter and the button still work.
- The review rule is unchanged: every row still starts unticked and nothing is saved until a person ticks.
- Tests: `e2e/receipt-order-number.spec.js`, and five screen tests at the end of `e2e/buy-cart.spec.js`.

## The receipt found by its number (2026-09-15)
> **UPC-only lines (2026-12-09):** the parser asks one source (the StockX proxy), once per line, all at the
> same moment. A 30-pair Nike Factory Store receipt came back with no style code on any line, while a scan
> of the same UPC at receiving named shoe and size. `fillRowsFromUpcs` (receipt-email.js) now runs every
> line that has a UPC and no style code through the scanner's own lookup (`resolveUpc`: StockX → Nike feed
> → our stock → Alias), five at a time, each UPC once — for a searched email and for "Read this email".

> Since 2026-12-09 the search runs on our own server when a mailbox is connected (Settings → Mailboxes);
> the Make scenario below is the fallback.

`api/cart/receipt-email.js` · **`MAKE_RECEIPT_PARSER_URL`** · Make scenario 6282792
"Receipt parser — API → email (Gmail+Yahoo) → JSON", built in the `Make.com Stickballman12`
project (parser source: `~/Make.com Stickballman12/receipt-parser/parser.js`).

The receipt is already in a mailbox — the shop emailed it the moment the buyer paid.
So the receipt card asks for the **order / transaction number** first: the server POSTs
`{transaction_id}` to the scenario, Make searches the ordering mailboxes (Gmail **All
Mail** full-text, and eight Yahoo IMAP folders in parallel through a helper scenario,
6283660), parses Champs / Foot Locker / Kids Foot Locker / Nike in-store / adidas
receipts, enriches with the catalogue (Nike UPC → StockX style id; adidas via our own
`sku-lookup`), and answers **synchronously** (~15 s; Make's ceiling is 40 s, our timeout
45 s). ~28 Make operations a call.

- **A fourth source into the same review table.** Rows come back in the `receipt-read`
  shape (`sku` = style id, falling back to the store code — never a UPC), `source:
  'email'`, and `checkReceiptRead` runs against the email's OWN printed `totals`
  (subtotal/tax/total/item count, `null` when not printed — never computed). The review
  step does not relax because the reading came from the shop itself.
- **The email is filed as the receipt.** Its plain text (`email.text`, ≤64 KB) is
  written to `buy-carts/<code>/receipt-<ts>.txt` through `addBuyCartFile`, which is what
  stamps `receipt_at` — "a receipt was received" stays a closing condition on an
  attached file the auditor can open, whichever way it arrived. Filing failure is a
  warning, not a refusal: the lines still come back and the buyer can attach a screenshot.
- **Which email was read is shown** (subject · from · date in EST · the Yahoo folder it
  was in · "filed as the receipt") above the rows. A short numeric id can substring-match an unrelated email on
  Yahoo (a tracking number); the scenario then answers 200 with `store: null` and no
  items, which the screen reports as "found an email but nothing on it read as a
  purchased item" rather than as an empty table.
- **Answers:** `{found:false}` (scenario 404) → "no email with that number", still 200
  from us; a scenario fault/timeout → 502/504 "try again or upload"; unconfigured → 503,
  **after** the access checks, so a stranger gets 403 either way. Same guards as
  `receipt-read` (buyer-scoped supplier, `requireBuyerAccess`, 12/min, finished requests
  refused). Every call writes `receipt_email_read` to the trail — found or not, with the
  check verdict and the scenario's `warnings`.
- **Standing caveats on the Make side:** Gmail is `orderemail@stickballman12llc.com`
  (re-authorised 2026-09-15, token to 2027-03). Yahoo is Alex's account, and IMAP
  searches ONE folder per call with no folder listing, so the folders are a **fixed
  list** — `YAHOO_FOLDERS` at the top of the Code module in 6282792: Inbox, Champs
  Sports, Footlocker, Finishline, Jd sports folder, Dick's Sporting Goods, Orders,
  Purchased for Supplier. **A new Yahoo folder has to be added there** (a missing one
  yields nothing, never an error; each adds ~4.5 s to its chunk and 1 op). Merchants
  outside the five parsed return 200 with no items.
- The suite runs with the URL blanked (`playwright.config.js`) — a real run would search
  the real mailboxes. `e2e/buy-cart.spec.js` covers the payload mapping and the gates.

## The receipt becomes the order (2026-09-11)
`cart/raise-po` writes every receipt line onto the purchase order as an **order-level
list** (`po_lines` with no box) and sets `manifest_scope='order+box'`; the buyer then
packs, and each box gets its own list. Two lists, two authors, two jobs — the full rule,
including the three-way split of the gap, is in `purchase-orders.md`.

**What changed and why.** The order used to be raised empty, so it expected nothing until
the buyer packed — and a pair they never boxed was not short, it was invisible. Since the
cart already knows what was bought the moment the receipt is read, the order can say what
it is owed from that moment too.

- **`entered_by` is `Number(uid) || null`.** It is a `users(id)` FK and the env
  admin/superadmin have a non-numeric uid; writing a name there is the bigint cast that
  has taken PO comments down before. The on-behalf flag is stamped either way.
- **The till price rides along** as `unit_cost`, so a shortage has a value without anybody
  looking anything up.
- **A receipt line with no SKU is now REFUSED at `cart/receipt`**, not dropped. It used to
  be silently filtered out at save time, which was survivable while the receipt was only a
  pick list — and is not now, because those lines become the order's account of what it is
  owed. A row discarded quietly is a pair nothing ever expects, counts short, or chases.
  A shop till frequently prints no style code, so this is the common case, and the person
  is looking at the review table at exactly that moment. `raise-po` keeps the same check as
  a backstop for rows written before this.

## Raising the purchase order (step 6)
`cart/raise-po` creates a **supplier-raised** PO with the receipt lines as a
**whole-order manifest** (`po_box_id` NULL, `manifest_scope='po'`), tagged with the cart
code. Which box a pair ends up in is decided later when the buyer packs; splitting the
receipt across boxes now would be a guess presented as a record.

The lines come off the **receipt**, not off the approved request. What was approved is
what we agreed to spend; the receipt is what actually exists and is coming.

> **Two pre-existing bugs this uncovered and fixed.** `po/ship` and `po/close-box` both
> demanded per-box lines before a box could move — but `po/scan` refuses per-box lines on
> a whole-order-manifest order, so **a Path-C order could never be closed or shipped by
> anybody**. Both now test the order-level list when `manifest_scope='po'`. Every
> cart-raised PO is whole-order scope, so this was blocking on the first run.

## The ten closing conditions
`cartCloseChecks(full)` in `api/_lib/buycart.js`. The screen renders these and
`cart/close` **re-evaluates them server-side** — a gate that lives in the UI is a gate a
stale tab walks through. Each returns `{ key, label, ok, detail }`; `detail` names what
is missing, because a gate that only says no teaches people to route around it.

| # | Condition | Read from |
|---|---|---|
| 1 | Purchase was approved | `approved_at` + ≥1 approved line |
| 2 | Gift cards were issued and recorded | ≥1 live card **and** `gc_total ≥ approved_amount` |
| 3 | Receipt was received | ≥1 `buy_cart_files` of kind `receipt` |
| 4 | Receipt was parsed | ≥1 receipt line + a receipt total |
| 5 | Gift card spending was reconciled | every card has spend **and** remaining, Σ spent = receipt total |
| 6 | Purchased inventory recorded as expected | `po_id` set |
| 7 | Products were shipped | PO status past `draft` |
| 8 | Products were physically received | PO `receiving`/`reconciled`/`closed` |
| 9 | Expected matches received | `getPoReconciliation().summary.clean` **and not** `no_manifest` |
| 10 | Remaining balance accounted for | `balance_remaining` + every card's `remaining` |

- **A card can be recorded after the receipt and after the money audit (2026-09-23).**
  `cardsIssuable` (`src/lib/buycartRules.js`, `CARDS_RECORDABLE`) now takes `receipted`
  and `audited` as well as `approved`/`funded`. The case: $400 of cards against a
  $422.18 receipt — the buyer spent a card nobody recorded, the desk was locked out once
  the receipt was in, and #5 could only be satisfied by misstating a card's spend. A card
  recorded then lands with no spend, so #5 goes red again and the audit panel names it
  ("•••• 1234 was recorded after this audit") until the auditor records it again.
  `closed`/`cancelled`/`written_off` still refuse. Test: "a card the buyer spent can
  still be recorded after the receipt and the audit" in `e2e/buy-cart.spec.js`.
- **#5 needs both halves.** Matching totals with blank cards says nothing about *which*
  card the money left; per-card figures that don't sum to the receipt mean something was
  bought this receipt doesn't cover.
- **#9 excludes `no_manifest`.** That is a clean-looking summary with nothing behind it —
  the absence of the comparison, not the result of one.
- **There is no override, by decision.** A genuinely lost receipt leaves a request open
  indefinitely and only a DB edit frees it. That cost was weighed against the escape
  hatch every control like this eventually leaks through, and it can be added later far
  more easily than it could be taken away.

## The screens (2026-09-07)

**No `window.prompt` anywhere in this flow.** Six of them were doing real work on the
money screens, and a native prompt is the wrong tool three ways: it can't be styled, it
can't hold two questions at once, and it can't validate — a blank store or an empty
reason reached the server looking exactly like a real one. `FormModal`
(`src/components/common.jsx`) replaces all six: a floating modal with labelled fields,
required-checking, and the failure held *inside* the modal with the text still in the box.

- **Starting a request asks ONE question: which store (2026-09-22).** It used to ask
  "What are you buying, and why?" as a required textarea first. That is the one thing a
  buyer cannot answer before the trip — they work it out standing in the shop — so it was
  filled with a guess or it blocked the request from opening at all. The field is gone
  from the modal, `cart/submit` no longer requires `buy_carts.purpose` to close a list,
  and the LINES are the answer instead: a SKU, a photo and a count per pair, added as
  each one is found, which is what the approver decides on anyway.
  - The column stays and the endpoint still accepts it, so every request raised before
    this keeps its sentence and still shows it — on the request header, in the queue's
    *Buying* column, and on the Telegram card (`notify.js` already sent `purpose || null`).
  - With none, the queue card says how many pairs are on the request rather than
    "No purpose written" — an absence that is now normal is not a fault to report.
  - Nothing else gated on it: the ten closing conditions never read it, and
    `cartCloseChecks` is unchanged.
- **It is deliberately not auto-focused.** On iOS Safari a programmatic `focus()` sets DOM
  focus but suppresses the keyboard, and the people using this are standing in a shop on a
  phone. See the same rule on Receiving.
- **The submit handler calls the API directly rather than through `act()`.** `act` catches
  its own errors into page state and never throws, so a modal built on it would close on
  failure and bin the typed reason.
- Inputs are **15px**: iOS Safari zooms the whole page when a focused field is under 16px,
  and a zoomed page inside a modal can't be undone one-handed.

**The list is cards under 768px.** The queue table is nine columns; sideways it is
unreadable and it drags the document with it. The phone rendering is not the table with
columns dropped — it is ordered the way a buyer reads it: which request, where it has got
to, what it is for, then the money.

⚠️ **The list card classes are `bc-list-card…`, NOT `bc-card…`.** `bc-cards` was already
the gift-card section on the *detail* screen (`<section className="card bc-cards">`), so
a `.bc-cards { display: none }` written for the list hid every gift card on desktop —
"Show code" vanished and only the e2e test noticed, because `toContainText` reads hidden
text happily while a click on it times out.

## Packing — the receipt is the pick list, not the manifest
*(`api/cart/pack.js`, `BuyCartPack.jsx`, `getCartPackState`)*

`cart/raise-po` used to write the whole receipt onto the order as one order-level list
(`manifest_scope='po'`). It now raises the order **empty**, on the ordinary per-box
scope, and the buyer packs.

**Why.** A whole-order manifest can tell the warehouse what the PURCHASE contained. It
can never tell them what THIS CARTON should contain, so a short box was only ever
discoverable as a short order — "one pair short" instead of "**box 2 is one 8.5W
short**", which is the difference between a claim against the buyer and a search of the
warehouse. And the receipt genuinely cannot produce a per-box manifest: when it is
parsed the shoes are still in the buyer's car and no box has been filled. Splitting it
across boxes then was a guess presented as a record.

- **A box holds many pairs.** Its manifest is SKU + size + a pair count, the sheet we
  already print for every supplier box. The rule is not one pair per box; it is that
  **every pair belongs to exactly one box**, so the box counts sum to the receipt.
- **The write is `addPoScan`** — the same call the supplier scan-out portal makes,
  deliberately, so the printed manifest, close-and-seal and per-box receive differences
  come free instead of being rebuilt.
- **What `cart/pack` adds is the receipt as a CEILING.** A pack screen that let a buyer
  type any SKU would build a second, independently-typed list that can quietly disagree
  with what the money bought. Nothing may be packed that the receipt does not have, and
  never more of it; the refusal names the pair it was looking for, because on a shop
  floor the answer is usually a mistyped size.
- A negative `qty` takes a pair back out. Packing the wrong size into the wrong box is
  the likeliest mistake on this screen, and a correction that needs a desk is one that
  gets skipped in favour of shipping it wrong. Only a box still `pending` can be edited —
  a closed box's manifest is the sheet already taped inside it.
- **Unpacked is not the same as unexpected, and that is the trap.** Under per-box scope
  reconciliation counts only lines on labels that SHIPPED, so a pair bought and never
  packed is absent from the arithmetic rather than short in it — the order would receive
  and reconcile perfectly clean while the shoe is nowhere. Two guards close it:
  `expected_recorded` fails while `pack.unpacked > 0`, and **`po/ship` refuses the last
  unshipped box** while anything is loose (earlier boxes may still ship — what is
  refused is closing the door on unpacked stock).

### The milestone bar (2026-09-12)
*(`src/lib/buycartMilestones.js`, `src/components/BuyCartProgress.jsx`, `e2e/buy-cart-milestones.spec.js`)*

A courier-page row of ten dots at the top of every request, under the header: **Purchase
request · Waiting for approval · Waiting for gift card · Waiting for receipt · Sorting /
packing · Waiting for manifest · Waiting for labels · Shipping · Delivered · Audited.**
Behind = green, current = blue, ahead = grey; a denied/cancelled/written-off request stops
on its dot in red. Desktop shows every label; under 900px the labels drop and a caption
says "Step 7 of 10 · Waiting for labels".

**The stop is DERIVED, evaluated from the end backwards** — the status column can't say it
(`receipted` covers "receipt just landed" through "every box sealed"), and the back half
lives on the order and its boxes. `milestoneFor(cart)`, pure, no clock:

| stop | evidence |
|---|---|
| Audited (complete) | `status = 'closed'` |
| Audited | `goods_audited_at`, or PO `reconciled`/`closed` |
| Delivered | PO `receiving`, or every real box `delivered` |
| Shipping | PO `shipped`, any box `shipped`/`in_transit`, or **every box has a tracking number** (labels answered) |
| Waiting for labels | `po.labels_requested_at`, or every pair packed AND every box closed |
| Waiting for manifest | every pair packed, a box still open (closing a box prints its manifest) |
| Sorting / packing | `receipted`/`audited`, or `po_id` set |
| Waiting for receipt / gift card / approval / request | `funded` / `approved` / `submitted` / `draft` |

Replacement boxes (`kind='replacement'`) are ignored — a reship is not "did the shipment
arrive". `denied` pins to "Waiting for approval"; `cancelled`/`written_off` stop wherever
the evidence had reached.

**A stop that is behind reads as what happened, not what it waited for (2026-09-18).**
Each milestone carries two labels — `label` while the request is on or short of it
(*Waiting for approval*) and `done` once it is behind (*Approved · Gift card issued ·
Receipt in · Packed · Manifest in · Labels sent · Shipped*). A green dot under the words
"Waiting for approval" said two opposite things and the buyer believed the words. The
derivation is unchanged; only the rendered label switches on the step's state.

### Live without a refresh, and the open request in the URL (2026-09-18)
- **`useLiveRefresh` (`src/hooks.js`)** re-reads `cart/get` every 15s on the request
  screen and `cart/list` every 20s on the queue, plus once the moment the tab comes back
  to the front — on a phone the buyer's tab is backgrounded between the shop and the
  group chat, and coming back is exactly when they want the desk's answer. Skipped while
  the tab is hidden, while one of the page's own actions is in flight (`act()` reloads
  on its own), while a modal is up, and once a request is `closed`/`cancelled`/
  `written_off`. The cart is replaced only when the JSON actually changed, so nothing
  re-renders on a quiet tick; a failed tick is silent (the next one tries again) except
  a 401, which signs out like everywhere else. Every input on the page already kept its
  own draft state — it had to, for the reload after each write — so a refresh never
  disturbs what somebody is typing.
- **`?request=<id>`** on the queue (`BuyCarts.jsx`, `useQueryParam`), the way the order
  pages carry `?po=`: a refresh inside BC-2400 used to land on the queue, and a request
  could not be linked to. The id is a pointer only — the detail is re-fetched.
- **The add form clears completely after a send** — code, shoe, sizes, prices, count and
  (with the shoe) its photo count. The first version kept the shoe for "the next size of
  the same style"; the buyer's report was the opposite — a form still showing the last
  shoe was being re-sent. Pinned in the *one price for the run* browser test.

### The handoff: what happens when every pair is boxed (2026-09-12)
"Every pair on the receipt is in a box. The order can ship." used to be the last thing the
panel said, and it was a dead end. The next steps — ask for labels, print each box's
manifest, seal, ship — live on the ORDER's screen (the supplier's Outbound Shipments, PH's
Purchase Orders, the warehouse's Reconciliation), and nothing on the request led there; the
buyer had to know to go Home → Outbound Shipments and find the order. `Order PO-…` in the
money strip was plain text.

Now, the moment `pack.unpacked === 0` on an open order, `BuyCartPack` shows a handoff block:
- **Ask for labels** — `api.poRequestLabels(pack.poId)`, the SAME `po/request-labels` the
  supplier portal calls (its precondition, something declared on the boxes, is exactly what
  packing just did). Gated by `canAskLabels` = role ∈ supplier · ph_team · admin ·
  superadmin, the set the endpoint accepts, so the button never leads to a 403. The
  approver (a warehouse hand with a privilege) sees the state but not the button — labels
  are the order's business.
- Once asked: "Labels requested … print each box's manifest from the order and seal it
  while you wait", with **Cancel the label request** (the order page's wording). Once every
  box carries a tracking number: "print, seal, ship". `cart/get`'s `po` summary now carries
  `labels_requested_at` for this.
- **Open the order PO-… →** — `poHref(user, poId)` in `src/lib/poLink.js` picks the shell
  off the ROLE (supplier → `/orders?po=`, ph_team → `/ph/purchase-orders?po=`, else
  `/reconcile?po=`). A plain `<a href>`: the token lives in sessionStorage, so the full
  navigation keeps the session, and it works identically from all three shells. The
  supplier portal learned to honour `?po=` (`SupplierApp`: read on arrival, written on open,
  cleared on ← Shipments). `Order PO-…` is the same link on the request page and in both
  list layouts.

Deliberately a button + link, NOT a redirect: the request page is the one screen both
sides look at, and the buyer may still want the receipt and money in front of them. The
PO is not created here — `Start packing this shipment` raised it, before packing began.
Covered at the end of the pack test in `e2e/buy-cart.spec.js`.

## "Take it" — one auditor per request (2026-12-05)
An auditor puts a request that needs auditing **under their name before working it**, so two
of them never audit the same one. Same idea as the PH grid's row presence, but **persistent
and a hard gate** — an audit runs for hours or days, not the seconds a price edit takes.

- **Columns** `buy_carts.audit_taken_by` (name shown) · `audit_taken_by_key` (`actorKey`) ·
  `audit_taken_at`. The same three are on `batches` for the no-manifest audit
  (`docs/context/receiving.md`); the rule is shared: `auditHeldByOther` / `auditTakeFor` in
  `api/_lib/buycart.js`.
- **`POST /api/cart/audit-take { cartId, action: 'take' | 'release' }` → `{ ok, take }`** (the
  claim only, never the request — the screens re-read through `cart/get` / `cart/list`).
  `audit_buying` is checked BEFORE the request is looked up; take also needs "not the
  approver" and `receipted` / `audited`. `takeBuyCartAudit` locks the row and takes it in one
  transaction, and the same statement writes `audit_taken` only when the claim is new — one
  acquisition is one trail entry however many taps arrive; the loser gets 409 "*X already
  took this audit*". Release = the holder, or an admin for anybody's — and it releases **the
  claim that was on screen**: the client sends back the `audit_taken_at` it was showing
  (`takenAt`), and a claim that changed hands since (even back to the same person) is 409
  "*X has this audit now*", never released. Your own claim may be released without the stamp;
  somebody else's never. `audit_taken` / `audit_released` are in `AUDIT_ONLY_EVENTS` (a buyer
  never sees them) and carry the name with **no `actor_id`** — for a real account that id is
  the claim key.
- **While somebody else holds it, every audit write is 409 with their name:** `cart/audit`
  (money and goods), `cart/audit-extras` (cards and notes), `cart/close` (close and write
  off; cancel is not an audit act and is untouched). **Admins are refused too** — they
  release it first, so a claim is never silently walked over. Nobody holding it = no gate:
  taking is not required before auditing.
- **The gate is in the WRITE, not only the handler.** A handler reads, checks, then writes —
  a take landing in between must still win. So every gated statement carries
  Two shapes, and a new audit write must use one of them:
  - a write to **the cart row itself** (`closeBuyCart`, `writeOffBuyCart`,
    `goodsAuditBuyCart`, and `auditBatch` on its batch) carries
    `(audit_taken_by_key IS NULL OR audit_taken_by_key = <me>)` in its own WHERE;
  - a write to **other rows** — cards, trail entries (`auditBuyCart`, `addAuditNote`,
    `addAuditGiftCard`, `removeAuditGiftCard`) — goes through `auditGatedTx`: ONE transaction
    that locks the cart row, runs a gate statement that raises under that lock, then the
    write, its trail entry and the totals. A predicate read from another row's statement is
    NOT enough: it can read "free" while a take holds the row, then land after it.
  Either way a refused write throws `AuditHeldError` (`e.auditHeld` → 409) and leaves nothing
  half-written.
- **Close and write off clear the claim** — a finished request has nothing to hold and no
  button to release it with.
- **The raw key never leaves the server.** `send()` in `api/_lib/util.js` — the one door every
  response leaves by — drops `audit_taken_by_key` from any payload (many reads hand whole
  `batches` / `buy_carts` rows to the browser). Screens get `audit_taken_mine` /
  `audit_taken_can_release` for THAT viewer from `auditTakeFor` (the client has no user id to
  compare with). A buyer gets none of it.
- **Screens.** `AuditTake` (`src/components/AuditTake.jsx`): **Take it** → "You’re on this" +
  Release; everybody else sees "*Name* is on this". On the queue rows (table and phone
  cards) for `receipted` / `audited`, and as a strip above the audit on the request, where
  the audit panel, Sign off the shipment, Close and Write off are disabled for others.
- **No expiry.** A claim stays until released; an admin releases one left behind.
- Tests: `e2e/audit-take.spec.js`.

## Two audits, not one
Step 7 is **7a money** (`scope:'money'`) and **7b goods** (`scope:'goods'`) on the same
endpoint, stamped into `audited_*` and `goods_audited_*`.

They answer different questions from different evidence at different times: the money is
answerable the day the receipt lands, the goods not until the boxes are in the building,
which may be weeks. One signature for both would hold every request open for the length
of a shipment — and a control people wait weeks to satisfy is one they start working
around. Both take `requireAuditPrivilege`, so the approver still cannot sign off either.

**7b exists because three lists have to agree and only two were ever compared:**

| Comparison | Where |
|---|---|
| Receipt → manifest | guarded live at the pack step |
| Manifest → received | `getPoReconciliation` — the one we already ran |
| **Receipt → received** | `receipt_vs_received` — new; reconciliation checks the buyer's own account of what they packed, this one takes nobody's word |

**"Record the audit does nothing" (2026-09-16).** It did: the save went through and the
panel re-rendered the same boxes with the same numbers, so nothing moved and the button
read as dead. The panel now prints *Recorded by … at … EST* with a note that a gap
stays on the record (and where in the checklist it is holding the request open), a
"Saved" line under the button, and the button reads *Record it again*. A gap is a
finding, not a blocker — `spend_reconciled` is what refuses the close over it.

## The closing conditions are now twelve, in two groups
`cartCloseChecks` tags each with `scope`. The count **moves with the funding route** — a
card-funded request has no cards to reconcile — so never assert on a number.

New since the ten: `receipt_vs_received`, `exceptions` (no open case), and
`expected_recorded` now also requires everything packed. `cards_recorded` /
`spend_reconciled` / `balance` swap to `charge_recorded` / `charge_reconciled` on the
company-card route.

## Open cases — the exception path
*(`buy_cart_tasks`, `api/cart/task.js`, `BuyCartTasks.jsx`)*

**One table for follow-ups AND return cases**, not two. The rule is a single sentence —
every open item has an **owner, a next action, a due date and evidence** — and two
mechanisms that each half-satisfy it is how a queue ends up with two answers to "what is
outstanding". A return case is that same row with the extra facts: which pairs, cost at
risk, holder, and the **retailer's own final return date** (`return_by`), kept apart from
our internal `due_date` because ours can be moved and theirs cannot.

- **Owner + due date are REQUIRED** at 400. An item with neither is a hope, not a task.
- **Returned is not refunded.** `status='resolved'` on a return stamps
  `refund_verified_at`; the parcel going back proves the retailer has the shoes, not that
  the money came home. `written_off` is the honest alternative and reads differently.
- Closing needs a `resolution` in words — a case closed with no account of how records
  that somebody ticked a box.
- An open case fails the `exceptions` condition, so a request cannot close over the top
  of money still out.

## Two funding routes
`buy_carts.funding_method` — `gift_card` (the default, and every existing row) or
`company_card` with `card_reference` + `card_authorized`. Set on `cart/control`, and
**frozen once money has moved**: re-labelling a funded request would silently re-point
every closing condition at evidence nobody gathered.

**Recording the charge IS the release.** A gift-card request reaches `funded` when the
desk hands the cards over; a card-funded one has no cards to hand over, so `cart/control`
funds it when a reference and an amount above zero are both recorded on an `approved`
request. Without that it stayed at `approved` forever — and every step after it is gated
on `funded`, so the receipt could never be uploaded, read or reconciled. **The route was
a dead end from the step after the one that created it**, and only an end-to-end test
found it. A reference with no amount is not an authorisation and funds nothing.

Cards are objects with balances; a charge is a reference on a statement. Asking either
question of the other proves nothing — which is why everything keyed on `gc_total` read
every card-funded purchase as unfunded forever. `cart/audit` refuses the card-balance
audit on a card-funded request rather than writing an empty one over the top.

## Custody
`holder`, `holder_location`, `ship_by` (a DATE — a ship-by is a day on a calendar, and
compared against `estToday()`). Between the till and the courier these are company shoes
sitting in somebody's flat, and nothing recorded whose. The ship-by is what turns "he
still hasn't sent it" from a memory into a date somebody can be asked about.

## Written off — the third ending
`status='written_off'` + `write_off_reason` (required, ≥10 chars),
`POST cart/close { writeOff:true }` behind the same auditor guard as closing.

**Not a force-close.** There was no way out of a request that can never be completed, so
the only options were leaving it open forever or faking a clean close — and the pressure
an unclosable request creates is pressure to record a false "received" or "refunded".
This is a documented management decision: its own status, a required reason, a name
against it, and a word that reads differently from `closed` everywhere it is shown.

## A control never exists for an act the server will refuse
`src/lib/buycartRules.js` — `decisionsOpen(status)` and `decisionsClosedBecause(status)`,
imported by **both** `api/cart/decide.js` and `src/screens/BuyCart.jsx`, the same way
`payout.js` is shared so a cart line and a calculator line can't be priced by two code
paths that disagree.

The rule lived only on the server, so a **draft** drew the checkboxes, *Approve selected*
and *Approve all 3* — a full set of controls whose only possible outcome was the red line
`The buyer has not sent this request yet.` A button that cannot work is worse than no
button: it reads as a broken feature rather than as a step that hasn't happened, and on a
money screen it invites somebody to keep clicking.

- **The two "not now"s are different and are said differently.** *Not yet* (`draft` — the
  buyer hasn't sent it) is "wait"; *frozen* (`funded` onward — the money went out against
  these approvals) is "too late". An approver told the wrong one goes and does the wrong
  thing about it.
- **Correcting a line is gated on the PRIVILEGE, not the decision window** (`mayDecide`,
  not `canDecide`). A misread shelf ticket stays fixable through draft / submitted /
  approved — draft is the state where the typo is most likely still there, and gating the
  ✎ on the decision window would have taken it away exactly there.

## Searching the queue by SKU (2026-11-13)
A **SKU** box on the list (every viewer, buyers included) → `?sku=` in the URL → `cart/list?sku=`
→ `listBuyCarts({ sku })`: requests with a line whose SKU **contains** the typed code, both sides
normalised by `cartSkuSearch` (`src/lib/buycartRules.js`: upper case, letters/digits only — the same
`regexp_replace(upper(sku), '[^A-Z0-9]', '', 'g')` the stock queries use), so `dd1391-100`, `DD1391 100`
and `DD1391` all find `DD1391-100`. Under 3 characters is no search (the screen says so).
- **Server-side** for the same reason as the buyer filter (the 100 cap). The buyer's **scope is
  ANDed in first**, so a buyer's search never reaches another buyer's requests.
- ANDed with the Open / Finished / All tab (and a queue count, which overrides the tab as before);
  an empty search in Open offers **Search All**. Typing writes the URL on every key (replace, no
  history noise); the fetch waits 250 ms and only re-runs when the normalised code changes.

## Back from a request goes to the list (2026-11-13)
Opening a request **pushes** a history entry for `?request=` (BatchPage's `?b=` pattern), so the
device / browser **Back** closes it and lands on the list with `?sku=` / `?view=` / `?buyer=` (and the
in-memory queue filter) still in place — before, the open was a `replaceState` and Back walked out to
home. Inside a request the bar has **← Buying requests** (undoes our push with `history.back()`, or
clears `?request=` when the request was opened from a link / refresh) beside **← Home**, which now
really goes home (it used to be wired to the list while labelled Home). Same `BuyCarts` component on
all three routes: `/buy-carts`, PH `/ph/gift-card-buying`, supplier `/buying`.

## Filtering the queue by buyer
`/buy-carts` takes `?buyer=<user id>`, filtered **server-side** in `listBuyCarts` and
persisted in the URL like the other filtered lists.

- **Server-side because the list is capped at 100.** Narrowing the loaded page in the
  browser would show a fraction of somebody's requests and read as though that were all
  of them.
- **`buyerUserId` (the scope) and `buyerId` (the filter) are different arguments** on
  purpose. Folding them into one is how a filter becomes a way to read another buyer's
  spending; the scope is ANDed in and always wins, and `cart/list` drops `?buyer=`
  outright for a buyer rather than merely hiding the control.
- **The dropdown's options come from `listBuyCartBuyers()`, not from the loaded page** —
  otherwise anyone whose requests had all scrolled past the cap would be missing from the
  filter meant to find them. Each option shows the **live** count, not the total: a buyer
  with 40 closed requests and nothing outstanding should not read as the busiest person
  on a queue screen.
- **The username disambiguates a shared display name.** Two live accounts are both called
  "Test Supplier"; two identical options is a filter a person cannot use correctly even
  though the value behind each is right. Shown only when the name is actually duplicated.
- It says **Buyer**, never "supplier" — see the naming trap above.

## Statuses
`draft → submitted → approved → funded → receipted → audited → closed`, plus `denied`,
`cancelled` and `written_off`. The cart's own status **follows its lines** rather than being set by
hand: once nothing is pending it is `approved` if anything survived, `denied` if nothing
did. Approvals **freeze** at `funded` — you cannot re-decide a line the money has
already gone out against — but a line added after a re-open is pending on a funded
request and can still be decided. **`list_closed_at` is a second axis**, not a status:
whether the buyer is still adding (see the floor workflow). Cancelling is only possible
before any card exists; after that there is money to account for and it must be
reconciled, not cancelled.

## Deleting a request (2026-09-16)
`POST /api/cart/delete { cartId, reason }` → `deleteBuyCart`. Distinct from **Cancel**
(keeps the row, says why): delete removes the cart and everything under it (lines,
cards, files + their bucket objects, receipt lines, tasks, trail — all `ON DELETE
CASCADE`) after archiving the whole thing as ONE JSON row in **`deleted_buy_carts`**
(`cart_json` = `getBuyCartFull` + the full trail + file metadata; card codes are never in
it — `code_enc` is stripped, `code_last4` survives). Needs **`db:setup`** (new table).
- **Who:** anyone who can reach the request — the buyer on their own, any staff on any —
  **until money is on it.** Once a gift card has been issued (`gc_total > 0` or any
  `buy_cart_gift_cards` row, voided included — a voided card still went out), only
  someone with **`approve_buying`** (or admin) may delete it. The buyer gets a 403 that
  names the approver; the issuing/auditing desks get the same 403. The button on the
  request page is disabled with that sentence as its title; the server is the rule.
- A request that **raised a purchase order** is refused (409): the order is the
  supplier's shipment and has its own delete (`po/delete`, refused while a batch is
  linked) — that is where the decision belongs.
- Bucket objects are deleted AFTER the rows, best effort: a leftover object is a cost,
  a missing one under a live row would be a bug. 20/min, like Remove pairs.
- Tested in `buy-cart.spec.js` → "can be deleted by whoever can reach it".

## Trail
`buy_cart_events` — append-only, never edited, never read by a list screen, the same
shape as `po_comments`. Every approval, card, file, reveal, audit and close. Comments
live in the same table (`kind='comment'`) so "ask the buyer what they are buying" — step
one of the process — has somewhere to happen that can be audited later.

## Gotchas
- **`BUY_GC_KEY` must be set on every environment**, or the desk can only upload photos.
- **`buy_cart_tasks` + eleven `buy_carts` columns (funding, custody, goods audit,
  write-off) → `db:setup`** on local and prod, on top of the original tables.
- **`list_closed_at` / `list_closed_by` / `list_reopened_at` / `funding_target` + the
  one-shot list backfill → `db:setup`** (2026-09-16).
- **`cart/create` is rate limited to 30 a minute and the e2e suite sits exactly on it.**
  Adding one more request-creating test pushed two unrelated tests at the end of the run
  into a 429, which surfaced as `Cannot read properties of undefined` and pointed at the
  wrong thing entirely. `newRequest` now reports the status; a test that only needs a
  fixture seeds it with SQL rather than spending a create.
- **Never assert on a COUNT of closing conditions.** It moves with the funding route.
  The old e2e test asserted ten and broke the moment a card-funded request asked a
  different question; it now asserts on the `scope` split and the keys.
- **New tables + a `users.privileges` column → `db:setup`** on local and prod
  (`docs/context/deploy.md`). The migration also folds anyone who held the short-lived
  `gc_issuer` / `auditor` roles back onto a real job title with the matching privilege.
- `PriceInput` hands its `onChange` the **event**, not the value. Every price box on
  these screens was silently storing an event object at first, and the failure is
  invisible — the field looks like it took the input while everything downstream becomes
  NaN.
- **`Number(null)` is 0, and a stored zero is a claim.** `cart/line` used
  `Number.isFinite(Number(l.profit))` to decide whether a field was present, so every line
  added without a market price stored `profit = 0, roi = 0` and rendered "$0.00 · 0.0% via
  —" — a priced pair worth nothing, rather than a pair nobody priced. Absent has to stay
  absent (`num()` / `money()` at the top of the file).
- **`.table` had no CSS rule anywhere.** All four tables here shipped against a class that
  did not exist, so they rendered as bare browser tables — no cell padding, no row rules,
  headings jammed together until "Call" and "Status" read as one column called "Call
  Status". Defined now in the buy-cart block of `styles.css`, alongside a `.num` class for
  the money columns.
- Nothing here touches `items`, so `PH_EXCLUDED_KINDS` and `items.pre_sell` are not in
  play. The PO it raises is an ordinary shipment and follows all the usual rules.
- All timestamps go through the EST helpers (`src/lib/format.js`).

## Women's sizes on the size selector (2026-12-09)
A women's (or youth / child) shoe shows its sizes as the box prints them — `8 W`, `6 Y` — on
the Add-a-pair chips, the per-size price and count boxes, and the request's lines; a men's shoe
stays bare (never `10 M`). `buySizeLabel` in `src/lib/codes.js`, built on the same `sizeParts`
Inventory and the PH grid use (size suffix → the catalogue's gender → the name's "Wmns").
**Display only:** the size stored, priced and sent to the desk is still the catalogue's `8`,
with `buy_cart_lines.gender` beside it. Not changed: the Telegram card and the PO still print
the bare size. Test: `e2e/buy-cart.spec.js` "women's sizes carry a W on the size selector".

## Receipt card: a date range on the email search (2026-12-11)
Owner: "add date filters to the buying request in the receipt parser so that it will be faster to
search receipt". Under "Find it in the email": **Look in emails from [date] to [date]** (EST, both
included) + **Any date**. Starts at **the day the request was opened → today** (my call: a receipt
cannot be older than its request, and unlike the Order Email Finder a buyer must never be told "no
email" because of a default). Sent as `from` / `to` with `cart/receipt-email`, by the button AND by
`autoFind`. The server looks inside the range first and in every date when nothing is there
(`widened` → the card says "found OUTSIDE the dates you set"); mailboxes.md → "A date window".
Only our own mailbox connection uses the dates; the Make way back ignores them.
Tests: `e2e/buy-cart.spec.js` ("the email search carries a date range"), `e2e/mailboxes.spec.js`.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`docs/context/page-guide.md`, guide files
`src/lib/help/buyCarts.js` and `src/lib/help/buyCart.js`). Fixed:
- **The list said "Loading…" for ever after a failed first read** (red message above it, no way to
  read again). It now says "The list was not loaded: …" with **↻ Try again** (`loadErr` in
  `BuyCarts.jsx`).
- **A change of tab, pile, buyer or SKU that failed left the OLD requests on the screen** under the
  new tab's name, with only a red line above. A failed read now clears the list and shows the same
  "not loaded" line, so nobody reads the old tab's rows as the new tab's.
- **One request that failed to load had no way to read it again** (a red message and nothing else).
  It now says "The request was not loaded: …" with **↻ Try again** (`BuyCart.jsx`).

Found, NOT fixed (reported to the owner):
- The number on the **To audit** pile counts `receipted` AND `audited` requests
  (`buyCartPendingCounts`), but pressing the pile lists `receipted` only — the number can be higher
  than the list it opens. The guide says only what the pile lists.
- The list is cut at 100 rows by the server and the screen does not say so (only the SKU line
  shows "100+"). The guide has a `capped` text; the screen itself is unchanged.
- The list's status labels and the request's are different words for the same status ("Needs
  auditing" vs "Receipt in — needs auditing"). The guide quotes each where it is shown.
