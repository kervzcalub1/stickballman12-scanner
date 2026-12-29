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

**Date filter** (2026-12-11): **From** / **To**, EST days, both included. **Both start on today
(EST)** (owner: "default value is the system's current date"), so a fresh search only sees today's
mail; "Any date" clears them (kept in the URL as `any`, so a refresh does not go back to today),
"Today" puts them back. Changing one searches again. `estDayWindow` (`src/lib/orderEmailFinder.js`) turns the
days into exact moments; `searchMail(…, { since, before })` asks Gmail with `after:` / `before:` in
epoch seconds, other servers with IMAP SINCE / BEFORE a day wide each side (those are whole days on
the mail server's clock), and `findOrderEmails` keeps the exact window by each email's own date.
The 10-per-folder cap is the NEWEST 10 inside the window, so a date is how to reach an older email.

`?q=`, `?from=`, `?to=` keep the last search across a refresh.

**HTML-only emails** (2026-12-11: Nike's "Your receipt from Nike Store" opened as "this email has no
text"). Nike sends no plain-text part. `api/mail/search.js` `readable()` now falls back to
`htmlToText` (`src/lib/htmlText.js`) for the on-screen text, here and in Settings → Mailboxes. The
receipt parser was never affected: it reads the HTML itself.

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

## The barcode in the email (2026-12-11)
Nike attaches the paper receipt's barcode to the email as **`BarCode.jpg`** (owner's screenshot,
order T0Y000000E9C7PB, next to a map pin and a "Get the app" image). So each hit now shows:
- **Attachments**: name and size (never the bytes).
- **"The barcode in this email (BarCode.jpg, CODE 128) says: …"** and, for a receipt, whether that
  is the order number: the same · the order number with more around it · NOT the order number.

`api/_lib/mail-barcode.js`: `jpeg-js` (new dependency, pure JS) → grey pixels → `@zxing/library`
(the browser scanner's library, run on the server), at 1× then 2×, two binarizers. **JPEG only**,
≤ 1 MB, ≤ 6 images per email. `searchMail(…, { attachments: true })` /
`emailFromSource(…, { attachments: true })` hand the files over only when asked; nothing else asks.

**Why it matters for the warehouse scan:** Gmail does not search inside images. If the barcode is
NOT the order number (and is not printed in the email's text), a scan cannot find the email by
search; the barcode value must then be saved when a receipt is filed (`email_receipts`) and the
scan looked up there. Not verified on a real Nike email yet: the first search on production says.

## Scanning a paper receipt
What the Nike barcode holds is read off the email itself (above); scanning the paper should say the same.
- The camera opens in `CameraScanner` mode **`any`**: Code 128 / 39 / 93, ITF, Codabar, UPC / EAN,
  QR, PDF417, Data Matrix, text as it is. "The barcode says: …" prints exactly what was read.
- `searchTerms(raw)`: the whole text first; if nothing is found and a Nike order number
  (`T0` + 13 letters/digits, e.g. T09000000CY7BE8, T0Y000000E9C7PB) sits INSIDE it, that is searched second.
  A new store's pattern is one more regex there.
- If the barcode turns out to hold a number that is in no email (a till / transaction id), a scan
  cannot find the email by itself and the warehouse screen needs another key (store + date + total).

## Not yet
- **The warehouse screen.** Warehouse staff must not browse the mailbox, so their version should be
  a narrow endpoint: scan → only the matched receipt (store, order number, pairs), never a list of
  emails or their text. `cart/receipt-email` already works that way for buyers. Waits on a real
  Nike receipt scanned on this page.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`) found nothing to fix on this page.
Added with the guide: a handheld scan made while the guide is open is not searched; the guide
closes and the red line says "The guide was open, so that scan was not taken. Scan it again."
A mailbox that could not be searched outranks "No email found." in the guide (`partial`).
