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
- **A shoe with two codes** (a slash pair in the title). Two rules, 2026-12-01:
  - **Never sent from the page.** `multi` → `can_send` false, "list this shoe by hand".
  - **Men's + women's = "check by hand" (`two_codes`).** If KicksCrew's catalogue sizes the
    two codes on DIFFERENT scales (`kcScale(gender)`: `(DD1391-100 / DD1503-101)`), or has
    not answered for every one of them that can hold a listing (ONE unanswered code is enough), a bare Shopify `9` could be either model's — so NO pairing is
    claimed for that shoe: every line of it is `two_codes`, its KicksCrew pairs count as
    unconfirmed, never as synced or as a judged oversell. This closed the open finding from
    QA run `2026-11-29-kickscrew` (R8-1 / V8-1), which three rounds of scale rules had not.
    The read asks the catalogue about BOTH codes of every slash title — whatever its stock,
    and whichever Shopify record holds the stock. Its KicksCrew pairs are summed in
    `summary.two_codes_units` (their own tile), not under "matched by name".
  - Two codes on the SAME scale (two regional codes of one men's shoe — the only real case
    today, the Tatum 4) are compared as one shoe, as before.
  - A code the catalogue does not carry, with no listing under it, is ignored (it cannot hold
    a listing). A year-suffix spelling (`924453-405-24`) is the same model, not a second code.
  For a shoe with ONE code the plain match stands whatever the gender label says —
  measured 2026-11-29: KicksCrew files some women's shoes as "mens" and Shopify lists some
  women's shoes with bare sizes; applying the scale everywhere produced ten false alarms.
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
| `two_codes` | the title carries a men's and a women's code (or the catalogue has not answered for both) — check by hand |
| `name_match` | listed on KicksCrew; a code-less Shopify product looks like it by name — unconfirmed |
| `not_listed` | in stock on Shopify and **the catalogue confirms this size** → can be submitted |
| `under` | KicksCrew offers fewer than Shopify has |
| `size_not_in_catalog` | they carry the shoe, not this size |
| `not_in_catalog` | they do not carry the style code |
| `unchecked` | not listed, catalogue not asked yet (a listing in another size is not proof) |
| `no_style` | Shopify title has no style code (one line per product + size) |
| `synced` | same quantity |

`can_send` = `not_listed`, matched on a real code, ONE style code (`multi` false), every
pair of it carrying a Shopify product id (`no_pid_qty` 0), with `send_size` = the catalogue's
own spelling of the size. Tabs are views of the same lines; CSV of whatever is shown.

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
A real send is refused with 503 unless `KC_SEND` is **exactly** `on` (`kcSendEnabled` — not
`ON`, not padded), which is set nowhere. The writer `kcBatchUpdate` checks the same switch
itself, so no caller can reach KicksCrew's write while it is off. The page shows "Sending to
KicksCrew is switched off" in place of the Send button. **Preview** works either way.

The send path was rebuilt on 2026-12-01 against the nine findings QA run
`2026-11-29-kickscrew` left open (below). `KC_SEND` is the OWNER's switch: it is turned on
only after Codex QA approves the send path and the owner says so.

## Submit (Not on KicksCrew → tick → Preview → Send)
`POST /api/kickscrew/submit {keys, pct, dryRun}` → `api/_lib/kickscrew-submit.js`
(`runKcSubmit`, every outside call injectable). On the page the dry run is called
**Preview**; the API field is still `dryRun`. Every call is recorded in `kc_submissions`; a
preview that cannot be recorded is refused.

A preview plans from the stored copies and sends nothing. **A send does not trust them.**
In this order:
1. plans once, to learn which Shopify products and KicksCrew models are involved;
2. **takes the one send claim first** (`app_settings.kc_send_claim`, `claimKcSend`) — before
   anything is read live, so two sends can never both act on the same "not listed". The
   claim goes stale after 3 minutes without a renewal; the sender proves it is still its own
   (`holdKcSend`, which also renews it) after the live read and **before every chunk**. A
   sender that has been taken over writes nothing more;
3. reads the lines of the last hour's real sends (`recentKcSendLines`): a size whose line
   is `pending` (that send died), `uncertain` or `accepted` is **held** — KicksCrew may
   already have it and not show it yet, so it is never sent again on an empty read. The hour
   runs from the line's OWN write (`at`, stamped when its chunk was answered), not from the
   row's creation; a line with no time of its own (the send died) is held while its row is
   fetched (90 minutes);
4. **re-reads live, Shopify first and KicksCrew last** — and fails closed, "Nothing was sent",
   if any answer is missing or cannot be read in full:
   - **Shopify** (`shopifyProductListingVariants`), every product behind the picked lines.
     Refused: an answer with no `product` field (only `product: null` is "gone"), one about a
     different product, a variant listed twice, more variant pages than the reader takes, a
     quantity that is not a whole number. The read workers only READ and all of them have
     finished before the request answers. If a read fails, every picked product is queued
     for the listings watcher, so our copy catches up either way;
   - **our copy is then saved** (`replaceShopifyListingProductHeld`): a deleted product or
     size leaves it. Each save is made only while the claim is still this sender's, checked
     inside the save's own transaction with the claim row locked — a sender that was taken
     over cannot write an older answer over a newer one. A save that fails is not swallowed:
     the product is queued for the watcher and the send is refused ("our copy … could not be
     updated"). Saved BEFORE KicksCrew is read, so it is kept even when that read fails.
     Every product that was read but NOT saved — a failed save, or a send that was taken
     over — is queued for the watcher, whatever the next sender picks;
   - **KicksCrew** (`POST /stock/get`), every spelling of the shoe's code, the year-suffix
     one included (an unknown model answers with an empty list — measured 2026-12-01). Read
     LAST so "this size is open" is as fresh as it can be at the write: KicksCrew's own
     Shopify app creates listings too, and nothing on their side makes a create conditional.
     Refused: a row without the model asked for, a size, or a whole-number quantity; a row
     holding stock whose US size is missing or contradicts itself (`kcUsSizes`);
5. plans again from the fresh data. A line goes only if every product behind it and every
   code of its shoe was among those just re-read, AND KicksCrew's live answer for its model
   shows that exact US size once, with quantity 0 — its own word that the slot is open (it
   returns every size of a model it carries, listed or not);
6. writes the `kc_submissions` row (state `sending`, every line `pending`); no row, no send;
7. sends in chunks of 200, **never retried**. Each line's outcome is read from KicksCrew's
   answer for THAT line (`kcReadAnswer`):
   - `accepted` — its own acknowledgement came back (model + US size; one answer covers one line);
   - `failed` — a plain refusal of the chunk (400 / 401 / 403 / 404 / 422 …) or an error naming the line
     (model + size, US or no size system — an error about "UK 10" says nothing about our US 10);
   - `uncertain` — no answer, an unreadable 200, a 5xx / 408 / 429, no word on that line, or
     BOTH an acknowledgement and a refusal for it;
   - `not_attempted` — the send stopped first.
   Anything uncertain stops the send. So does a `kc_submissions` update that fails OR saves
   nothing (`finishKcSubmission` throws when the row is gone): the row is saved after every
   chunk, and the caller is told (`auditFailed`, `stopped`). `errors` reaches the page as a
   list of `{ message }` whatever KicksCrew put in it (`kcErrorList`);
8. releases the claim and re-reads KicksCrew with `runKcSync({ fresh: true })`, which waits
   for a read already in flight to end and starts a new one — decided by the order of starts,
   not by a clock; all fresh callers waiting on one read share one successor.

Quantity = Shopify's, price = Shopify price × pct rounded UP to a whole dollar, size system
US. `check_pending_orders: true` on every item. **Who:** ph_team and admins only, for
preview and send; a send also needs an admin or **Connect integrations**. A warehouse or
supplier account is refused even with that privilege. `kc_submissions.by_id` is TEXT (the
built-in admins' ids are `admin` / `superadmin`).

What a send does NOT do: change a listing that exists ("Fewer on KicksCrew" lines are not
topped up — that is a different write, with the price left alone, and is not built), or
list a shoe with two style codes.

**Not yet proven:** how KicksCrew's Shopify app treats a listing the API created (adopt,
overwrite or duplicate); what `errors` looks like in a real partial refusal (the spec types
it as a list of objects — a line is `failed` only when an error names its model and size).
One listing was sent by the owner on 2026-11-29 and accepted.

**What the page says when a send's request fails** (`kcSendFailure`): "Not sent" only on the
server's own word — every refusal is raised before the first write and carries
`nothingSent: true` (the handler marks every answer it gives before the service is entered,
`marked(res)`: wrong method, sign-in, role, rate limit, the switch, the privilege, a bad
body — and the service's own refusals). A 200 whose body was cut off reaches the page as
`{}`; `kcSendResultOk` refuses to treat that as a result. A request whose answer never reached the browser, or a failure the
server could not place, reads "It is not known whether this was sent … do not send them
again". The message stays until dismissed or the next preview / send (a background re-read
does not clear it).

**A send in flight belongs to the browser tab, not to the screen** (`kcSendStore` in
`src/lib/kicksCrew.js`, one instance at module level in the screen): `sending` and the outcomes
live outside the component, so ← Home and back (a new `KicksCrew` instance) still finds Send,
Preview and Re-read locked, and the answer shows on the screen that is up when it arrives. The
outcome is stored in the same step that ends `sending`. An outcome belongs to the ACCOUNT that
started the send — keyed by the token's `uid` (`tokenUid()` in `src/api.js`), not the username,
which can be deleted and registered again: another account on the same tab neither sees it nor
clears it with its own Preview / Dismiss, and the sender finds it again after signing back in.
The listings are re-read when a send ends, and `load()` shows only the answer to its newest
request (a slow older answer cannot put a line back). A full page reload does lose the outcome
(the browser drops the request); the server's claim still refuses a second send, and the
hour's hold covers the lines.

**What it cannot rule out:** a listing created by KicksCrew's own app in the seconds between
the last KicksCrew read and the write (and, in a send of more than 200 lines, before a later
chunk). `batch-update` is create-OR-update, so such a listing would be set to our quantity
and price. Closing that needs a conditional create on KicksCrew's side.

The read (`runKcSync`): every catalogue worker has finished before a read ends, also when
one fails — so a send's fresh read can never be overwritten by a worker of the read before it.

## Fix a style code or a size (2026-12-02)
Every line with a Shopify side has **✎ Code / size**. Why: the gap is mostly codes KicksCrew
spells differently (`1K80191303 WHT` vs `1K80-191-303-WHT`), titles with no code, and sizes
written differently — and until now the only cure was editing the Shopify title by hand.

- **Style code** = per Shopify **product** (every size of it). **Size** = per **variant**.
- The person picks where the correction lives:
  - **KicksCrew page only** (default) → `kc_overrides` (`target` = product / variant gid,
    `kind` code|size, `value`, who, the old value). Shopify is not touched.
    `kcApplyOverrides` rewrites Shopify's rows before the engine sees them — the title
    carries exactly that code (`kcTitleWithCode`), the variant that size — so the page reads
    Shopify *as if the listing said so*. Applied in all three readers: the page
    (`kickscrew/listings`), the catalogue lookups (`kickscrew-sync`, so the new code is asked
    about on the next read — until then the line is "Catalogue not checked"), and a **send**
    (`runKcSubmit`: on the stored copy AND on Shopify's live answer; read once per send).
    Lines show **code set here** / **set here · Shopify 9**; the dialog has "Remove the … set
    on this page".
  - **Also change the Shopify listing** → live write. Code: Shopify's title is read NOW,
    `kcTitleWithCode` replaces any code it carried with `(CODE)` (non-code brackets such as
    `(GS)` stay), `shopifyUpdateProduct`. Size: `shopifyVariantSize` reads the variant's size
    option (its real name), `shopifySetVariantSize` sets the option value
    (`productVariantsBulkUpdate` + `optionValues`) and is believed only when Shopify answers
    with the new size. Logged in `shopify_listing_edits` (`source: 'kickscrew'`, field
    `title` / `size`), our copy is updated at once and the product queued for the listings
    watcher, and a page-only correction of the same thing is dropped.
- A field is sent only when the person changed it (or is moving a page-only correction onto
  Shopify) — opening the dialog to fix a size never rewrites the title.
- `POST /api/kickscrew/fix` — ph_team + admin. Targets are checked against our copy of
  Shopify; a code must look like a code (`kcCodeOk`), a size like a size (`kcSizeOk`); one
  size cannot be given to two variants of the same product.
- Rows carry `fix_products` / `fix_variants` (what a correction acts on) and
  `ov_code` / `ov_size` / `orig_title` / `orig_size`.
- **Not exercised against live Shopify:** the two writes. Verified read-only on 2026-12-02:
  the store's API has `ProductVariantsBulkInput.optionValues` (`optionName` + `name`) and
  `shopifyVariantSize` reads a real variant. A wrong code typed here can list the wrong
  shoe on a send — the line says "code set here" so it is visible.
- Needs `db:setup` (`kc_overrides`, in `LIVE_TABLES`). Tests: `e2e/kickscrew-fix.spec.js`.

## Correct a count (2026-12-01 EST)
Oversell check → **# Correct count** on a line whose KicksCrew count differs from Shopify's
(`oversell`, `under`, `only_kc`, with a KicksCrew listing). It sets the quantity of that ONE
KicksCrew listing. `api/_lib/kickscrew-qty.js` (`runKcQty`, every outside call injectable) ·
`POST /api/kickscrew/qty` · `KcCountModal` in the screen.

- **Why live:** our Shopify copy is up to 30 minutes old, so a "+2" on the page may already be
  a sale. Nothing is decided on the copy: Shopify (every product behind the line) and
  KicksCrew (`stock/get`, every spelling of the code) are read live, the compare is run again
  on those answers (corrections from `kc_overrides` applied), and the line as it is NOW is
  used. `{ key, check: true }` returns those live counts and writes nothing — the dialog
  calls it when it opens and on "↻ Read again".
- **The note the owner asked for:** the dialog says "Verify the exact count on Shopify before
  you save" (the page's numbers can be 30 minutes old) with a link to the product in Shopify
  admin (`adminStore` on the listings answer). The input is prefilled with the live Shopify count.
- **The write** (`{ key, qty, check: false }`): admin or Connect integrations, and
  **`KC_SEND=on`** — the same owner switch as Send (`kcBatchUpdate` refuses without it). Takes
  the one send claim (never runs across a Send), reads both sides AGAIN under the claim, then
  `stock/batch-update` with `skipPriceUpdate: true` (price untouched; the listing's own price
  is echoed because the field is required), `check_pending_orders: true`. `qty: 0` delists
  (KicksCrew's documented behaviour). Never retried. Recorded in `kc_submissions`
  (`items[0].kind = 'qty'`, from → to; no `lines`, so the send hold ignores it). Then a fresh
  KicksCrew read.
- **Refused, nothing written:** a count above Shopify's LIVE count (that would be an
  oversell — fix Shopify first), the count KicksCrew already shows, two or more listings for
  the size (portal), a line that is not one of the three statuses, Shopify stock with no
  product id, either live read failing or unreadable, the switch off.
- **Outcome:** `accepted` only on a readable 200 with no errors; a plain 4xx = `failed`;
  anything else = `uncertain` ("not known whether KicksCrew took the change").
- **Not proven live:** a real `skipPriceUpdate` write and a real `qty: 0` — both are from
  KicksCrew's spec (read 2026-12-01), not from a call. With `KC_SEND` unset on prod the dialog
  shows the live counts and says saving is switched off.
- No schema change. Tests: `e2e/kickscrew-qty.spec.js`.

## Tests
`e2e/kickscrew.spec.js` — rules, the complete-read guard, the atomic replace (real database,
in a throwaway schema), the send against fakes (two sends at once, lost answers, unreadable
answers through the real adapters with stand-in transports, the claim and the recent-send
record in the real database), permissions, the page. Tests named `[QA R1-n]` pin a Codex
QA finding (runs `2026-11-29-kickscrew`, `2026-12-01-kickscrew-send`). The RUNNER and the test server both have a blank
`CREWSUPPLY_API_KEY` (`playwright.config.js`), and the HTTP test asserts the server reports
"not configured" before any request that could send. dev and prod share the ONE KicksCrew
account: a send from localhost is a real send.

## Page-guide QA (2026-12-28 EST)
The "?" guide is `src/lib/help/kickscrew.js` (`page-guide.md`): `KICKSCREW_HELP` for an account
that can write to KicksCrew, `KICKSCREW_HELP_READ` for one that cannot. Fixed on the way:
- **A first read that failed left "Loading…" twice, for ever.** The list now says "The list
  was not loaded." with **↻ Try again** (`kc-load-failed`), and the sync line is empty.
- **An emptied (or out-of-range) Price box only greyed Preview out.** A red line now gives the
  reason: a number from 50 to 300 (`data-kc-pct-bad`).
- **A preview that failed put its reason in the page's top message, which every background
  re-read clears.** It has its own line now (`data-kc-plan-error`, "The preview was not made.
  … Nothing was sent.") until Dismiss or the next preview.
- **The result of a send could not be dismissed** and went on saying "KicksCrew is being
  re-read" until the next preview. It has a **Dismiss** now.

Known, not changed: the re-read's "running" state is judged from its START time (10 minutes),
not from a last sign of life. A send is ONE request that the server works through, so leaving
the page does not leave a loop sending from the browser; a refresh while it is out loses the
answer (the guide says not to). A “✎ Code / size” save to Shopify that only partly worked is
reported in the green message ("… n could not be changed").
