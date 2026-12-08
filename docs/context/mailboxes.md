# Mailboxes — Gmail / Yahoo read by our own server (no Make)

Built 2026-12-09 (owner: "install the Gmail and the Yahoo in the system … search for emails without
using make.com", with a place in the admin settings to paste what is needed, and guides).
Screen: **Settings → Mailboxes** (`src/components/MailboxSettings.jsx`). **Admins only** — not `connect_integrations`: whoever picks the
mailboxes picks what every receipt and cost lookup trusts.
Server: `api/_lib/mailboxes.js`, `api/mail/accounts.js`, `api/mail/search.js`. Tests: `e2e/mailboxes.spec.js`.
It finishes what receipts.md calls "Reading the mailboxes ourselves" (Phase 0 probe, Phase 1 trial).

## What it replaces
Three Make scenarios did all our mail reading. Each now has a direct path, used **when at least one
mailbox is connected and the switch is on** (`mailDirect()`); otherwise the Make hook is called as before.

| Was (Make) | Env | Now | Callers |
|---|---|---|---|
| 6534162 "Receipt check" (fetch new mail) | `RECEIPT_SWEEP_HOOK_URL` | `startMailCheck` → `checkFolder` | `api/receipts/sweep.js` (the button) |
| 6282792 order # → email → parsed receipt | `MAKE_RECEIPT_PARSER_URL` | `lookupReceipt` | `cart/receipt-email.js`, `online-order-receipts.js` |
| 7082222 "Order emails" (text of every email with a number) | `MAKE_ORDER_EMAILS_URL` | `orderEmails` (+ `joinOrderEmails`) | `cost-emails.js`, `online-order-shipments.js` |

**Still on Make:** the Champs / Foot Locker name → style code helper (6286830, inside `parser.make.js`),
which costs credits per new name. Buying-request Telegram cards no longer use Make at all.

## Connecting (Settings → Mailboxes)
- Provider (Gmail · Yahoo · AOL · iCloud — a **fixed host list**, the caller cannot name a host), the
  address, and an **app password**. `connect` logs in first (`tryMailLogin`); a refused login is
  explained (`mailErrorText`) and nothing is saved. Spaces in the pasted password are dropped.
- The password is stored **encrypted** (`mail_accounts.pass_enc`, `secrets.js`, `BUY_GC_KEY`). No key on
  the server → connecting is refused (fails closed). It is in no API answer and no log
  (`logger: false`); `listMailAccounts` does not select it.
- **No one-tap "Sign in with Google".** Google only allows OAuth mail reading for apps it has reviewed
  (restricted scope), Yahoo does not offer it to new apps. The card says so, and its guide buttons open
  the exact page (`myaccount.google.com/apppasswords?authuser=<address>`, `login.yahoo.com/account/security`).
  Guides were checked against Google's and Yahoo's help pages on 2026-12-09.
- Gotchas the guide states: Google needs 2-Step Verification; a Workspace address (ours is one) may
  need the Google admin to allow it and IMAP on in the Admin console; **changing the Google password
  cancels its app passwords** (Yahoo's survive); Yahoo only shows "Create app password" in a browser
  signed in for a few days.
- **Folders:** after a login the server's folder list is shown with checkboxes. Default = the folders
  Make read. A folder has a `path` (on the server) and a `name` (in the receipt key): Make's spelling
  is kept, and Gmail's All Mail / Spam are found by their special-use flag whatever the language.
- **The mailbox name is the lower-cased address** — the same string Make sent, so `message_key`
  (`mailbox|folder|Message-ID`) matches what is already filed and nothing is filed twice.
- Pause / Resume, Disconnect, New password (connect the same address again; positions and folders stay).

## Check mailboxes, direct
`POST /api/receipts/sweep` → `startMailCheck` (one run at a time, in the background, a fresh IMAP
connection per mailbox, every folder **read-only**).
- **A position per folder** (`mail_account_folders`: `uidvalidity`, `last_uid`): everything after the last
  email read. No cap, no overlap hour, no "Yahoo since = whole day". A folder never read (or rebuilt)
  starts at the last check minus an hour (Make's, on the switch-over), else 3 days.
- **"From a date…"** re-reads from that day (IMAP `SINCE`); the position never moves back.
- Header first: an email whose key is already filed is counted `duplicate` and not downloaded. Over
  4 MB → `skipped:too_big`. Everything else goes into **the same `receipt_raw_queue`** ingest-raw feeds,
  with the same per-folder tallies (`receipt_sweep_folders`), so the Receipts page line is unchanged.
  The fetch waits while more than 150 emails are waiting to be read.
- `receipt_sweep_last` gets `via: 'direct'`; `mail_check_done` ({ at, run, read, errors }) says it ended.
  `GET /api/receipts/sweep` adds `direct`, `running`, `reading`, `done`; the page shows what is being
  read and any mailbox that could not be.
- **Automatic check** (`mail_auto_minutes`: 0 / 15 / 30 / 60, default 0 = button only, the owner's
  earlier call). `startMailboxWorker` in `server.mjs` — so it runs in production, not under `npm run dev`.

## Searching, direct
`searchMail(term, { gmailOnly, perFolder, bodies })`: one shared connection per mailbox (closed after
45 s idle, one command at a time — a costs run asks 1,500 times). Gmail: `X-GM-RAW "term"` (the exact
phrase, what Make asked); others: IMAP `TEXT`. A mailbox that fails is reported and the rest are still
searched; all failing throws.
- `lookupReceipt(tid)` hands every hit to the parser's lookup mode (`parseReceiptLookup`, as `y_list`,
  never empty — an empty one would make the parser call Make's Yahoo helper) and returns the same
  payload the scenario did; `payload.mailbox` stays `gmail` / `yahoo`.
- `orderEmails(term)`: **Gmail All Mail only**, ≤ 60 — the same scope as scenario 7082222, on purpose
  (costs and parcel tracking were tuned on it). So these two need a **Gmail** mailbox connected
  (`mailDirect().gmail`); without one they stay on Make.
- **Admin search box** (`GET /api/mail/search`, **admin only**, not `connect_integrations`: the mailboxes
  also hold gift-card and password mail): subject / from / date per hit, click to read the text.

## When a mailbox stops answering
A cancelled app password makes every search throw. The three lookups then **fall back to Make when its
hook is still set** (a warning is logged); with no hook they fail with a plain message for staff, and the
reason is on the mailbox row in Settings (`last_error`). A check that cannot read a mailbox says so on
Receipts (the mail server's words for admins, a count for everybody else).

## The switch
`app_settings.mail_direct` ('off' = use Make). `mailDirect()` remembers the answer for 10 s
(`mailDirectOn()` is the synchronous copy for the old "configured?" checks). **While it is on, Make is
not asked at all** — so with only one of the two mailboxes connected, the other is not read. The card
warns about exactly that.

## Tables (needs `db:setup`)
`mail_accounts` (provider, username, mailbox UNIQUE, host, folders JSONB, pass_enc, enabled,
last_ok_at / last_error) · `mail_account_folders` (account_id, folder, uidvalidity, last_uid,
read_count, error). Not in `LIVE_TABLES` (only Settings reads them). The trial tables
(`mail_trial_*`) and `MAIL_TRIAL_*` env vars are left as they were.

## Going live
1. Deploy, run `db:setup` on prod. `BUY_GC_KEY` is already there.
2. Settings → Mailboxes: connect Gmail, then Yahoo. Check the folder ticks.
3. Press **Check mailboxes** on Receipts; compare the "Last check read N emails" line with a normal day.
4. Make stays set up: switching "Read mail from this server" off goes straight back to it.
