# Email receipts — every store receipt in our mailboxes, filed by where and who

Built 2026-10-06 (task passed from JK to Kervy: "Foot Locker receipt parser and organized
receipt storage"). Screen `src/screens/Receipts.jsx` at **`/receipts`** (staff home →
In-Store Mode) and **`/ph/receipts`** (PH home → Purchase Orders). E2E: `e2e/receipts.spec.js`.

> **2026-12-09: the mail can now be read by our own server, without Make** — Settings → Mailboxes,
> `docs/context/mailboxes.md`. With a mailbox connected and the switch on, "Check mailboxes" and the
> order-number lookup below do not call Make; what follows describes the Make path, which is the fallback.

## Why
Receipts reach us by email, and finding one meant asking the buyer or searching the
mailbox by order number (`cart/receipt-email`, buy-cart.md). The ask: file them
**automatically** as they arrive — spam included, because some land there — and say
**where** each purchase was made (store, address, city, state, ZIP) and **who** made it,
so Council's buys can be told from Joey's, without Joey sending his receipts in by hand.

## The two halves — "Check mailboxes" (2026-10-08)
**The sweep runs only when someone presses the button** on the Receipts page. There's no
schedule (owner's call). The first version, every 15 min, re-read two days of mail in 11
folders and ran the parser **inside Make** for each one: ~710 credits a run, ~68k a day.
It was switched off after one run on Oct 6, so **every receipt after Oct 6 went unfiled**
until this shipped (a Nike Factory Store receipt, order T09000000CY7BE8, was the report).

**Make (the fetcher)** — scenario **6534162** (Cherry's team 523971), now *"Receipt check —
on demand"*: webhook **2911453** → router → Gmail `[Gmail]/All Mail` and `[Gmail]/Spam`
(`after:<since_epoch>`, exact) · each Yahoo folder (IMAP `since` is a whole day, then a
filter on the exact time) → **POST the raw email** (form fields) to
`/api/receipts/ingest-raw` with `x-api-key: {{1.key}}`. **No code module and no stored
secret**: the key comes in with each request from our server. Built by
`~/Make.com Stickballman12/receipt-parser/build-check-blueprint.js`. The old blueprint
(with its code modules) is backed up next to it, `sweep-6534162-backup-2026-10-08.json`
(0600, it holds the old pasted key).

**The button** (`MailboxCheck` in `src/screens/Receipts.jsx` → `api/receipts/sweep.js`):
- Looks back to **the last check minus an hour** (overlap is free, since receipts dedupe on
  `message_key`). Never checked → the last 3 days. **"From a date…"** looks back to
  midnight EST of a chosen day (≤60 days) for a catch-up.
- **Make caps each folder search at 300 emails, OLDEST first** (6534162, raised from 100 on
  2026-10-10). A busy window can stop before the newest mail, and since the next check
  started from the last *press*, that mail was never read again. That's how order
  **T09000000CY7BE8** (Nike, Oct 8) went missing: three checks, zero receipts filed. Now
  `ingest-raw` counts every email it's handed, receipt or not, per mailbox + folder for the
  current run (**`receipt_sweep_folders`**: run_at = `receipt_sweep_last.at`, fetched, newest
  date). A folder that came back with **≥ 80 % of the cap** (`RECEIPT_SWEEP_CAP`, default 300;
  80 % because Yahoo fetches the whole day and Make drops the earlier hours before posting)
  makes the next check start from **its newest email − 1 h** instead (`resumed` in the reply;
  the page says "may have stopped early in …"). A new run resets the count. The start only
  ever moves *back*; dedupe makes re-reading free. Not a callback from Make: ingest-raw
  already sees every email a run touched.
  **Blind spot: Yahoo.** IMAP `since` is a whole day, so Make fetches the day and POSTs
  only the hours after the last check. A Yahoo folder that hit its cap can look quiet to
  us (5 posted of 300 fetched). So the Yahoo search's cap is raised to **800** instead,
  which makes truncation unlikely rather than detectable. Inbox and Bulk are the busy ones.
  Make bills per email actually returned, not per cap, so 800 costs nothing extra on a
  normal day (a whole 4-day check was ~560 ops in total). **Cost lever:** every press
  re-fetches Yahoo's whole current day, so five presses a day read that day five times.
  Fewer, wider checks are cheaper than many narrow ones.
- **What each run did, per folder:** `receipt_sweep_folders.outcomes` tallies what ingest-raw
  answered (`filed` / `duplicate` / `skipped:<why>` / `error`), and `empty_bodies` counts emails
  that arrived with neither text nor html, which points at Make's mapping, not the parser.
  `GET /api/receipts/sweep` returns them as `folders`. The page prints "Last check read N emails:
  X filed, Y already filed, Z not receipts" (per-folder detail in the tooltip). Make's run
  history says SUCCESS whatever we answered, so this line is where a run that filed nothing
  gets explained. A request turned away for a **bad key** (401) can't be counted per folder, so
  the last one is kept in `app_settings.receipt_ingest_rejected` ({at, key_length}, never the
  key). If it's newer than the last check, the page shows a red "Emails from the last check
  were turned away" line.
- Make's POST steps have **`handleErrors` on** (2026-10-10). Before, a 4xx/5xx from us read as
  SUCCESS in the run history.
- A second press within 90 s → 409 (a double-tap mustn't start two runs).
- Last check in `app_settings.receipt_sweep_last` ({at, since, by}), so "Last checked …
  by …" shows live. Receipts appear in the list as they're filed (`email_receipts` is
  live), so the button only says the check started.
- Staff who see Receipts (warehouse, PH, admin). Hidden when `RECEIPT_SWEEP_HOOK_URL`
  isn't set.

**Parsing on our server** — `api/_lib/receipt-parser/parser.make.js` is a byte-for-byte copy
of the Make parser (`~/Make.com Stickballman12/receipt-parser/parser.js`, which the
order-number lookup 6282792 still runs in Make). It's a function body, not a module, so
`index.js` wraps it the way its own tests do. **`npm run receipts:sync-parser`** copies it
over after the parser changes. Its lookups still run from here: Nike UPC → StockX proxy;
Champs / Foot Locker names → the Make Gemini helper 6286830, which still costs Make
credits per new name.

`POST /api/receipts/ingest-raw` (form: mailbox, folder, from, subject, date, text, html,
to, cc, delivered_to, original_to, message_id; ≤4 MB) → stored, answered, then read in the background ("The queue" below) → not a receipt =
`{skipped}` · else the same normaliser + `ingestEmailReceipt` as `/ingest`
(`api/_lib/receipt-ingest.js`).

### The queue — an email is stored first, read afterwards (2026-11-24)
Make posts the emails of a check **one at a time and waits for each answer**. Parsing in the
request, lookups included (20–25 s each when StockX or the Make name helper is slow), made a
check run for 45 minutes, which is where Make cuts a run off: the emails it had not reached were
never posted. So `ingest-raw` no longer parses:
- It stores the form fields in **`receipt_raw_queue`** (unique on `message_key`) and answers
  `{ ok, queued: true }` at once. The same email twice → `{ duplicate, queued }`.
- **`api/_lib/receipt-queue.js`** reads it: parse → normalise → `ingestEmailReceipt`, then
  **deletes the row** (it is a whole email). Two readers at most (the lookups go to a Make
  scenario and a small proxy); `FOR UPDATE SKIP LOCKED`, so two server instances are safe.
- Started two ways: `ingest-raw` kicks it after every stored email (so it also runs under
  `npm run dev`), and `server.mjs` runs a minute timer that puts back what a restart left
  mid-read. Three tries, then the row stays as `failed` with its error for 14 days; sending
  that email again (the next check's overlap) gives it a fresh start.
- **Counts:** an email is counted `queued` in `receipt_sweep_folders.outcomes` when it arrives
  and the reader moves that to `filed` / `duplicate` / `skipped:<why>` / `error`
  (`moveSweepOutcome`). The page shows "**N still being read**" and looks again every 5 s
  while there are any. `fetched` and `newest` (the near-cap resume) are still written on arrival.
- **Schema-drift guard:** if the email cannot be stored (the table is missing on a server that
  has not run `db:setup`), it is read in the request, the old way, and answered
  `{ ok, inline: true }`. Slow, but nothing is lost.
- The answer no longer carries `id` / `buyerMatched` for a new email. Make ignores the body.

**An email that is already filed is answered before it is stored or parsed** (2026-11-24). Parsing also
runs the lookups (a Make call per Foot Locker name, a StockX call per Nike UPC), and every check
re-reads the hour before the last one, a catch-up whole days. So `ingest-raw` works out the
`message_key` first (`rawMessageKey`, the same formula as the parser's `sweep()`) and returns
`duplicate` if that row exists. If the two formulas ever drift the email is just parsed as
before and `ON CONFLICT` still keeps one row; `e2e/receipts-check.spec.js` pins them together.

### Before — the scheduled sweep (2026-10-06, retired)
The original design, kept for the record: a scheduled Make scenario parsed each email in a
code module and POSTed the parsed body to `/api/receipts/ingest`, which still exists and
still works.
- `parser.js` emits `store_location`, `recipients` (`headersList`; `original_to` =
  X-Forwarded-To / X-Original-To / Resent-To, else the forwarded block's `To:`),
  `order_number`, `message_key` = `mailbox|folder|<Message-ID>`. Marketing / shipping →
  `post:false`. Yahoo `Bulk` is in `YAHOO_FOLDERS`, and Gmail Spam needs its own search
  (it's not in All Mail).

**App (the filer)** — this repo:
- `POST /api/receipts/ingest` (`x-api-key: RECEIPT_INGEST_KEY`, compared in constant time;
  unset → 503). Body = the contract in the endpoint's header comment. It only ever ADDS:
  `message_key` (mailbox + folder + Message-ID) is unique, so the sweep's overlapping
  windows re-send harmlessly (`duplicate: true`). Unknown money stays NULL, never 0.
- `email_receipts` — the receipt: mailbox/folder, from, subject, recipients (as sent) +
  `recipient_addrs` (every address, lower-cased — what buyers match on), store + location,
  order number, totals, items (JSONB, same shape as the lookup: `final_price` = LINE total),
  parser warnings, the email text, buyer (`buyer_user_id`, `buyer_source` email|manual).
- `user_purchase_emails` — the addresses a buyer orders with. **One address, one person**
  (unique on lower(email)).

## Who bought it
The store emails the receipt to the address on the order. A receipt is filed under the
person who registered ANY of its recipient addresses — to, cc, delivered-to, or the
**original recipient of a forward** (a buyer who forwards their receipts to the order
mailbox is matched by their own address).
- **Suppliers add their own** on their Buying Requests page (`PurchaseEmails`, mode
  'mine') — we can't know which address a supplier buys under unless they say. Staff can
  too (same endpoint, own account). Shared env logins can't own one.
- **Admins manage everyone's** from the Receipts page → "Purchase emails" (mode 'all').
  A taken address answers 409; an admin is told whose, a supplier only that it's taken.
- **Registering an address claims the receipts that already arrived to it** — only ones
  nobody assigned. A person's assignment is never overwritten.
- Removing an address stops future matches; filed receipts keep their buyer.
- **Admin assigns by hand** on a receipt (`POST /api/receipts/assign`) when nothing matched
  or it matched wrongly → `buyer_source = 'manual'`.
- Council vs Joey **by state / store**: the location is stored and filterable; the rule
  itself waits on Jemiah / Jared (asked 2026-10-07). Until then, the buyer comes from the
  registered addresses or an admin.

## The page
Chips per buyer (count + total; "Unassigned" is one of them), filters for store, state,
EST date range and search (order #, store, city, email). Rows: received (EST, a **spam**
tag when it came from a spam folder), store + city/state/ZIP, order #, buyer, pairs, total,
and the **buying request** it belongs to. That link is found at READ time: a request's
emailed receipt is filed as `Email receipt <order>.txt` (cart/receipt-email), so a receipt
the sweep filed first still links once the buyer attaches it. Detail: location, recipients,
items, totals, parser notes, the email text. Staff only (`warehouse`, `ph_team`, admin);
suppliers get 403 — they register addresses, they don't browse the mailbox.

## Online orders file their own (2026-11-18)
A receipt can also arrive because someone typed an order number on an **online order**: the mailbox
is asked for that number and the confirmation is filed here (`message_key` `order-lookup|…|<number>`,
`store_name` "<store> (online)", no recipients, so no buyer is matched). The list's Request column
links to the online order(s) with that number (`online_order_ids`). Details: `online-orders.md` →
"The receipt links itself".

## Env
`RECEIPT_INGEST_KEY` — any long random string; the same value goes in the Make scenario
(pasted by a person, never sent through chat). Local `.env` has one for the suite.

## Not yet
- The Council/Joey state rule (waiting on the answer).
- A supplier's view of their own filed receipts.
- Auto-attaching a filed receipt to its buying request (today it links; the request's own
  receipt step is unchanged).

## Reading the mailboxes ourselves — Phase 0, the connection probe (2026-11-25)
The plan is to fetch mail over IMAP from our own server and drop Make's fetch step (per-folder
UID positions, the same queue as `ingest-raw`; one mailbox at a time, Make left on for the rest).
Nothing of that is built. Phase 0 only answers whether the production host lets IMAP out:

`GET /api/receipts/mail-probe` (admin) opens a TLS connection on port 993 to Gmail, Yahoo, iCloud,
AOL and Outlook, reads the greeting, asks `CAPABILITY`, and logs out. **No login, no credentials,
a fixed host list** (the caller cannot name a host). Answer: `{ ok, results: [{ provider, host,
ok, ms, greeting, capabilities, error }] }`. All five answer from a laptop; the run that counts
is the one on Railway. Outlook offers `AUTH=XOAUTH2` only (no password login), the others
`AUTH=PLAIN` (app passwords).

## Reading the mailboxes ourselves — Phase 1, the trial (2026-11-25)
Phase 0 passed on production: Railway reaches Gmail, Yahoo, iCloud, AOL and Outlook on 993.
Phase 1 reads **one** mailbox over IMAP from our server and records what it **would** file,
next to what Make really files. **Nothing is filed**: every folder is opened read-only and the
result goes to two throwaway tables. Make keeps doing the real work.

- **`api/_lib/mail-fetch.js`** (`imapflow` + `mailparser`). Per folder it keeps a **position**
  (`mail_trial_folders`: `uidvalidity`, `last_uid`) and asks for every message after it — no date
  window, no cap, no overlap hour. First run of a folder: the last `MAIL_TRIAL_DAYS` (3) days. A
  rebuilt folder (new `uidvalidity`) starts over. The list is fetched first, then each body
  (IMAP cannot nest commands in a FETCH), at most 1,500 a folder a run; the position moves after
  **every** message, so a restart reads none twice. Over 4 MB → `too_big`, not downloaded.
- **Decoding** (`emailFromSource`): raw message → the same twelve fields Make posts
  (`delivered_to` = Delivered-To / X-Delivered-To, `original_to` = X-Forwarded-To / X-Original-To
  / Resent-To, else left empty so the parser reads the forwarded block). Then the same parser,
  **with the lookups off** (`parseReceiptEmail(email, { lookups: false })`): Make has read this
  mail too, and a second round of style-code lookups would cost credits to learn nothing. So
  ours keeps the names / sizes / style codes the receipt printed — the comparison leaves those out.
- **`mail_trial_messages`**: one row per email — `outcome` (`receipt` · `skipped:<why>` ·
  `too_big` · `error`), `message_key` (the key Make's copy is filed under), and the receipt as
  parsed.
- **The mailbox is environment variables, never typed into the app**: `MAIL_TRIAL_USER`,
  `MAIL_TRIAL_PASS` (an **app password**), `MAIL_TRIAL_PROVIDER` (yahoo default · gmail · icloud
  · aol) or `MAIL_TRIAL_HOST`, `MAIL_TRIAL_MAILBOX` (the name Make sends as `mailbox`; default
  the login — **it is part of the key, so it must match**), `MAIL_TRIAL_FOLDERS` (comma-separated,
  default per provider: Yahoo = the nine folders Make searches), `MAIL_TRIAL_DAYS`. The password
  is not stored in the database, logged (`logger: false`), or sent to a browser.
- **`/api/receipts/mail-trial`** (admin): `POST {action:'run'}` reads now, in the background
  (one run at a time); `POST {action:'reset'}` forgets positions + rows; `GET` returns the state,
  the folders, counts per outcome, and the **comparison** by `message_key`: `match` · `differs`
  (store, order #, totals, store #, zip, pairs, prices, UPCs, recipient addresses) · `only_ours`
  (we call it a receipt, Make has not filed it) · `only_make` (Make filed it, we skipped it) ·
  `missed` (Make filed it in the days we read and we never saw it). No page yet.
- Needs `db:setup`. Measured while building: on production the last Make check handed over
  **800 emails from Yahoo `Inbox` and 800 from `Footlocker`** — exactly the cap, so that run may
  have stopped short. `only_ours` is where such a gap would show.

## Page-guide QA (2026-12-28 EST)
The scenario review before the "?" guide (`page-guide.md`, `src/lib/help/receipts.js`). Fixed on
the Receipts page (`src/screens/Receipts.jsx`), no schema change:
- **A failed first load said "Loading…" for ever.** It now says "The list was not loaded." with
  the reason and **↻ Try again**. A re-read that fails over a list already shown says the list
  below is the last one that was read, with the same button.
- **An older answer could land over a newer one** (filters changed quickly): each read is
  numbered and only the newest is kept.
- **The list is cut at 300 rows by the server and did not say so** (the count and the total read
  as "all of them"). At 300 it says "This list shows up to 300 receipts, newest first; older ones
  may be missing…" and how to narrow it (`RECEIPTS_CAP`).
- **"No receipts yet — press Check mailboxes above"** was shown on a server where the button is
  hidden (checks not set up). The empty line now follows the box: the button's real label when it
  is there, "Mailbox checks are not set up on this server…" when it is not.
- **The check box said "Never checked — the first check looks at the last 3 days" while its
  status had not been read**, and for ever when that read failed (the button stayed grey). It now
  says it is reading, and on a failure "The mailbox check was not loaded. ↻ Try again".
- **Receipt dialog, admin:** a buyer who is not in the picker's list (an account no longer
  approved) showed as "Unassigned"; the buyer on file is now always an option. After a change,
  "set by" showed the PREVIOUS admin's name (or nothing) until the dialog was reopened; the
  receipt is read back after the save.
Not fixed: none open. Left as is: the notice after a check starts stays until the next press.
