# KicksCrew — listings vs Shopify (2026-11-29)

`/kickscrew` (admin, Marketplaces card) · `/ph/kickscrew` (PH). One page, five tabs.
Screen `src/screens/KicksCrew.jsx` · rules `src/lib/kicksCrew.js` (pure) · client
`api/_lib/kickscrew.js` · read job `api/_lib/kickscrew-sync.js` · worker
`api/_lib/kickscrew-worker.js` · endpoints `api/kickscrew/listings.js`, `api/kickscrew/submit.js`.

## Why
KicksCrew ("Crew Supply", seller 6207) lists our Shopify stock through **their own Shopify
custom app** ("Kicks Crew Stickballman12"); our code never talked to KicksCrew. The 11-10
compare (done by hand in the browser) found the quantities right but ~130 in-stock styles
never listed. This page makes that compare permanent, adds the oversell check, and can
list what their app missed.

## The Seller API
- **Docs (Swagger):** `https://api.crewsupply.kickscrew.com/api/seller/v2`, spec at
  `/api/seller/v2-json`. There is nothing public elsewhere — the portal shows the key and
  secret with no link.
- **Base** `https://api.crewsupply.kickscrew.com/sapi/v2` · **auth = one header**,
  `x-api-key: CREWSUPPLY_API_KEY`. `CREWSUPPLY_API_SECRET` is not needed by any call used
  here. The portal's own API (`/latest/*`, username + password → JWT) rejects the key.
- Reads we use: `POST /stock/list {page_no (from 0), page_size ≤ 1000, min_qty}` (answers
  `data` + `total`), `GET /product/{modelNumber}` (404 = not in their catalogue; else title,
  gender and the US/UK/EU size chart), and `POST /stock/get {model_no}` — the live check a
  send makes (only reachable with Send on).
- Also there, unused so far: `POST /bidding/platform-lowest
  {model_nos}` (lowest ask + last sold per size), `GET /orders?page=`, order pack / ship /
  out-of-stock calls.
- The one write we make: `POST /stock/batch-update {items, skipPriceUpdate:false}` — creates
  a listing, or changes one that exists. Item = `model_no`, `size_system`, `size`, `qty`,
  `price` (**whole US dollars, no cents**), `check_pending_orders: true` (KicksCrew takes
  unshipped orders off the quantity).
- **`DELETE /stock/all` wipes every listing on the account. It is not in the client and must
  never be added.**
- Measured 2026-11-29: 1,760 live listings (4,480 pairs, 785 styles), full read 7 s, no
  rate-limit headers. 1,438 listings are in US sizes, 322 in UK — every listing carries
  `size_values` with all three systems, and we match on the US one.

## Matching (the part that is easy to get wrong)
Style code + US size. **The rule behind every fallback: a match may only remove an alarm
when the two sides are provably the same pair.** In doubt the line stays "Only on
KicksCrew" / "No style code" — a false alarm costs a minute, a hidden oversell costs a sale.

- Style code: letters and digits only, upper case (`kcStyleKey`).
- Kids' pairing and send targets are decided so the result never depends on row order: a
  bare/lettered pair is made only when it is the only option for BOTH sides, and a send can
  never aim at a KicksCrew size another line already stands for (also enforced in the plan).
- **Size key:** the number normalised (`9.0` = `9`), the LETTER KEPT — W (women's), Y / C / K
  (kids) are part of the size; a women's `9W` is not a men's `9` (a title can carry a men's
  and a women's code of one shoe: `(DD1391-100 / DD1503-101)`).
- KicksCrew never writes the W ("don't append W") and sometimes drops a kids' letter. So,
  after exact keys are paired, a BARE number may pair with the SAME number carrying ONE
  letter (`7.5W` ↔ `7.5`, `12.5` ↔ `12.5C`) — only when it is the single candidate on both
  sides, and for W **only on a shoe with a single code**. Two different letters never pair
  (`5C` ≠ `5Y`). The result never depends on row order, and a send can never aim at a
  KicksCrew size another line already stands for.
- **A shoe with two codes — a men's and a women's model in one title,
  `(DD1391-100 / DD1503-101)`** — is where a bare size is ambiguous. There each KicksCrew
  listing is read on ITS model's size scale, taken from the catalogue's `gender`
  (`kcScale`): a women's model's `9` is 9W and pairs only with a `9W` line; a men's `9`
  never pairs with `9W`. The read therefore asks the catalogue about every model we list.
  For a shoe with ONE code the plain match stands whatever the gender label says —
  measured 2026-11-29: KicksCrew files some women's shoes as "mens" and Shopify lists some
  women's shoes with bare sizes; applying the scale everywhere produced ten false alarms.
- A preview's model for a two-code shoe is the one whose scale fits the Shopify size; if
  two codes both take that exact size, there is no target.
- A listing is matched on its **US** size only (`size_values`). A UK/EU listing with no US
  conversion matches nothing and shows as "Only on KicksCrew" (`no_us_size`).
- Shopify quantity = ACTIVE variants only; a draft or archived product counts 0. **Price** =
  the highest price among ACTIVE variants that have stock AND a real price — an archived, sold-out
  or zero-priced variant never sets it; no such price → the line cannot be sent.
- **What counts as a style code in a title** (`kcTitleAliases`): one token (or two joined
  by a space, `1L80191301 BLK`) of letters, digits and hyphens with at least THREE digits.
  Annotations are not codes — `(2E Wide)`, `(GS)`, `(Women's)`, `(2024)`. Long dashes read
  as hyphens.
- **Aliases: two codes are one shoe only where the title says so with a slash** —
  `(HQ4614-101 / HQ4613-101)` or `HQ4613-101 / HQ4614-101` — or where the bracket code is our `style`
  plus exactly two digits, a year suffix (`924453-405` / `924453-405-24`). **The full code
  in the brackets always wins over our `style` column**: for `(DD1391 100)` the title parser
  stores the stem `DD1391`, which every Dunk colourway shares. Codes in separate
  brackets are never joined (two colourways sharing `(2E Wide)` are two shoes). Aliases are
  grouped by union-find and BOTH sides are keyed by the group, so whichever code KicksCrew
  files a listing under, and however many Shopify records a shoe has, a shoe + size is ONE
  line with all its quantity. A variant's line = our `style` when it is in the title, else
  the first code in the title, else a model we already list that appears as a word in it,
  else `style` (which may be an internal SKU — it never joins two shoes). The code shown /
  sent for a group: one KicksCrew lists, else one its catalogue knows, else the first, in
  sorted order. "Not in their catalogue" needs a "no" for EVERY code in the group; the
  catalogue's size check looks at all of them.
- **Matched by name is NOT a match** (`name_match`, owner-visible on the Oversell check
  tab; Codex QA round 4: "Dunk High" paired with "Dunk Low"). For a code-less Shopify title
  only: a KicksCrew model that fits no Shopify code is LINKED to a code-less product when
  every size it lists exists there, ≥ 60 % of the words of KicksCrew's name are in the
  title, the names do not name different colours or model numbers, and each is the other's
  single strict best over all eligible scores. The line shows both quantities but its status
  is **"Matched by name — check"**, its pairs count as `unconfirmed_units`, it is never
  Synced and never sendable; the product's other sizes stay "No style code". The cure is to
  put the style code in the Shopify title — then it is an ordinary exact match.
- KicksCrew's prices are NOT a fixed ratio of Shopify's — price is shown, never a status.

## Statuses (`KC_STATUS`, one per shoe + size)
| Status | Meaning |
|---|---|
| `oversell` | KicksCrew offers more than Shopify has |
| `only_kc` | listed on KicksCrew, no Shopify size could be matched |
| `name_match` | listed on KicksCrew; a code-less Shopify product looks like it by name — unconfirmed |
| `not_listed` | in stock on Shopify and **the catalogue confirms this size** → can be submitted |
| `under` | KicksCrew offers fewer than Shopify has |
| `size_not_in_catalog` | they carry the shoe, not this size |
| `not_in_catalog` | they do not carry the style code |
| `unchecked` | not listed, catalogue not asked yet (a listing in another size is not proof) |
| `no_style` | Shopify title has no style code (one line per product + size) |
| `synced` | same quantity |

`can_send` = `not_listed`, matched on a real code, with `send_size` = the catalogue's own
spelling of the size. Tabs are views of the same lines; CSV of whatever is shown.

## The read
`runKcSync` → `kcListAllListings` → `replaceKcListings` → catalogue lookups → state in
`app_settings.kc_sync` (which is what makes an open page re-read).
- **A read is accepted only when provably complete:** every page carries KicksCrew's
  `total` as a real integer (`null`, `''`, `false` are not zero), it does not change
  mid-read, and the distinct ids collected equal it. Anything
  else throws and the stored copy stays (`kcListAllListings`, and again in the sync).
- A row that cannot be read in full (blank id, a model that is not a code once punctuation
  is stripped, a quantity that is not a whole number ≥ 1) rejects the whole read — it would otherwise drop out of the compare silently.
- **Saving a read is one transaction under an advisory lock** (`replaceKcListings`).
  `kc_listings.read_at` = start of the latest read that SAW the listing; `kc_reads` = the
  start time of every complete read saved. A saved read that started after `read_at` did
  not see the listing, so `missed` = how many saved reads started after it was last seen
  (capped at 2), and **a listing is live while `missed < 2`**. Two, because KicksCrew's list
  is paged with no snapshot and a live listing can be skipped while the count still adds
  up. Counted against saved reads, so the answer is the same whatever order overlapping
  reads finish in — including a listing first seen by a slow read. A dead row stays as a
  tombstone until 14 days after it was last seen (on the reads' own clock), then is swept.
- Catalogue: asked about every in-stock style the compare cannot place, every code a title
  carries, and every model we list that matches no Shopify style (its NAME is needed).
  Also every model we list (its gender). Kept 14 days if found, 3 if not; ≤ 1,500 per read, 2 at a time with a 150 ms pause (a burst of several hundred got the account rate-limited, 429, on 2026-11-29; the first read takes a few minutes); `catalogLeft` counts
  everything still wanted. → `kc_catalog`.
- Worker: every 30 min, **production only** (`KC_SYNC_WORKER=on|off`, `KC_SYNC_MIN`). On a
  dev machine press **Re-read now**.

## Send is SWITCHED OFF (owner decision, 2026-11-29)
The read-only parts ship first: pull, compare, oversell check, and **Preview** (what would
be listed). A real send is refused with 503 unless `KC_SEND` is **exactly** `on` (`kcSendEnabled` —
not `ON`, not padded), which is set nowhere. The writer `kcBatchUpdate` checks the same
switch itself, so no caller can reach KicksCrew's write while it is off. The page shows "Sending to KicksCrew is switched off" in place of the Send
button. Do NOT turn it on until the send path has passed Codex QA. Open send-path findings
from run `2026-11-29-kickscrew` round 2 (reports under `docs/ai-teams/runs/` on the QA
setup branch):
- the live check and the send claim are not one step, and the claim can expire mid-batch;
- the live check does not re-read a shoe's OTHER style code, nor stock with no product id;
- a malformed "200" from KicksCrew or Shopify is treated as an answer (incl. Shopify's
  10-page cap on a product's variants);
- acknowledgements are not tied to the lines sent; an unreadable answer is recorded as
  failed rather than uncertain, and the next chunk still goes;
- a failed audit update does not stop the send;
- the re-read after a send can join an older read already in flight;
- a product Shopify reports gone is not removed from the stored copy.
The code is kept (and tested against fakes) so this work continues from where it is.

## Submit (Not on KicksCrew → tick → Preview → Send) — built, switched off
`POST /api/kickscrew/submit {keys, pct, dryRun}` → `api/_lib/kickscrew-submit.js`
(`runKcSubmit`, every outside call injectable). On the page the dry run is called
**Preview**; the API field is still `dryRun`.

A preview plans from the stored copies and sends nothing. **A send does not trust them:**
1. plans once to learn which Shopify products and KicksCrew models are involved;
2. re-reads exactly those live (`shopifyProductListingVariants`, `POST /stock/get`) and
   **fails closed** if either read fails — "Nothing was sent";
3. plans again: a size KicksCrew's app listed a minute ago, or a pair that just sold, drops out;
4. takes the one send claim (`app_settings.kc_send_claim`, 3-minute expiry) — two people
   cannot send at once;
5. writes the `kc_submissions` row first (state `sending`); no row, no send;
6. sends in chunks of 200, **never retried**. A chunk with no answer is recorded
   `uncertain` (it may exist), the send stops, the rest is `not_attempted`. The row is
   updated after every chunk. KicksCrew is re-read afterwards.

Quantity = Shopify's, price = Shopify price × pct rounded UP to a whole dollar, size system
US. **Who:** ph_team and admins only, for preview and send; a send also needs an admin or
**Connect integrations**. A warehouse or supplier account is refused even with that privilege.
`kc_submissions.by_id` is TEXT (the built-in admins' ids are `admin` / `superadmin`).

**Not yet proven:** how KicksCrew's Shopify app treats a listing the API created (adopt,
overwrite or duplicate). One was sent by the owner on 2026-11-29 and accepted.

## Tests
`e2e/kickscrew.spec.js` — rules, the complete-read guard, the atomic replace (real database,
in a throwaway schema), the send against fakes, permissions, the page. Tests named `[QA R1-n]` pin a Codex
QA finding (run `2026-11-29-kickscrew`). The RUNNER and the test server both have a blank
`CREWSUPPLY_API_KEY` (`playwright.config.js`), and the HTTP test asserts the server reports
"not configured" before any request that could send. dev and prod share the ONE KicksCrew
account: a send from localhost is a real send.
