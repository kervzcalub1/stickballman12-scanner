# Order Email Finder — an order number, typed or scanned, → the emails that carry it

Built 2026-12-11 (owner: "create order email finder page where I can test the email to look for
order numbers"; and, for later, "the physical receipt of the Nike has a barcode … the warehouse can
scan the barcode and search it on the email").
Screen `src/screens/OrderEmailFinder.jsx` at **`/order-email-finder`** (staff home → the tile next
to Receipts). **Admins only.** Server `api/mail/order-find.js`; pure half
`src/lib/orderEmailFinder.js`. Tests: `e2e/order-email-finder.spec.js`.

## What it is
A test bench on top of `mail` (MailReader, mailboxes.md). One box: type an order number, scan a
barcode with a handheld scanner (it types the text and presses Enter), or press **📷 Scan barcode**.
The answer:
- what was searched for, term by term, and how many emails each found;
- every email carrying it (newest first; the receipt whose order number IS the one asked for goes
  on top, in green), with subject, sender, date (EST), mailbox / folder;
- what **our receipt parser** reads in each: Receipt → store, order number, pairs, total; or
  "Not a receipt" and why;
- click an email → its text, the searched number highlighted (`/api/mail/search?uid=`, as Settings).

`?q=` keeps the last search across a refresh.

## Rules
- **Read-only and free to press.** `mail.search(term, { bodies: true, perFolder: 10 })`, then
  `mail.parse(email, { lookups: false })` on each hit: no AI name search, no UPC calls, nothing
  filed, nothing marked read. So an item's style code is not resolved here; the page shows the
  order-level facts only.
- **Needs our own mailbox connection** (`mail.status().on`). It does not fall back to Make: Make's
  scenarios answer one parsed receipt, not a list of emails. Off → the page says to connect one in
  Settings → Mailboxes.
- **Admin only**, the same reason as `/api/mail/search`: the mailboxes hold gift-card and password
  mail, and this lists any email that carries the words asked for.
- At most 60 emails (10 per folder per mailbox).

## Scanning a paper receipt
We do **not yet know what the Nike receipt's barcode holds** — the page exists partly to find out.
- The camera opens in `CameraScanner` mode **`any`**: Code 128 / 39 / 93, ITF, Codabar, UPC / EAN,
  QR, PDF417, Data Matrix, text as it is. "The barcode says: …" prints exactly what was read.
- `searchTerms(raw)`: the whole text first; if nothing is found and a Nike order number
  (`T` + 8 digits + 6 letters/digits, e.g. T09000000CY7BE8) sits INSIDE it, that is searched second.
  A new store's pattern is one more regex there.
- If the barcode turns out to hold a number that is in no email (a till / transaction id), a scan
  cannot find the email by itself and the warehouse screen needs another key (store + date + total).

## Not yet
- **The warehouse screen.** Warehouse staff must not browse the mailbox, so their version should be
  a narrow endpoint: scan → only the matched receipt (store, order number, pairs), never a list of
  emails or their text. `cart/receipt-email` already works that way for buyers. Waits on a real
  Nike receipt scanned on this page.
