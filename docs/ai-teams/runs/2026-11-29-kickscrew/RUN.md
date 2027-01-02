# Run 2026-11-29-kickscrew

Task / scope: Codex QA of the KicksCrew feature (owner: "now lets test it with the Kicks Crew
project"). The feature was built before the team workflow existed; this run starts at step 4.
Worktree (absolute): /Users/kervz/sbm-t1286        Branch: feat/t1286-shipment-total (HEAD 91889ae, all work uncommitted)
QA documents live in the setup worktree: /Users/kervz/sbm-codex-setup (not yet merged).
State: BLOCKED after round 8 — NOT approved. Paused by the coordinator for an owner decision (see "Paused after round 8"). — scope reduced by the owner ("go with B", 2026-11-29): read-only parts; Send switched off

Note: this worktree also holds two OTHER uncommitted features (T-1286 size differences, the
17TRACK re-check). They are out of scope for this run. The fingerprint covers the whole tree.

## Rounds
| round | fingerprint | reviewer job + verdict | validator job + verdict |
|---|---|---|---|
| 1 | 939b82a15b63fbafb8b2f60557d9e3e2810d5417964c8964d00b1023cb68bbbf | job task-mx0u8h0t-q8uxcc · CHANGES_REQUIRED | job task-mx0u8h83-3d6faq · CHANGES_REQUIRED |
| 2 | 9313ab22fa3060c86d28ad953f37b27bd05d5618351a36389eb3111e18a50b5e | job task-mx0urebf-6hrbub · CHANGES_REQUIRED | job task-mx0ureix-a071hx · CHANGES_REQUIRED |
| 3 | e2df5e908c4bea94e0f90b175f0cb7efc090cc79ae549bf2b614fb13bd3c2031 | job task-mx0v6xy4-etydp7 · CHANGES_REQUIRED | job task-mx0v6y5e-12qoa4 · CHANGES_REQUIRED |
| 4 | 3c566e4d201c7aa53de9b0667572a7641688645d95717f775886835dbd51479b | job task-mx0vkap3-5ox22e · CHANGES_REQUIRED (Send gate: PASS) | job task-mx0vkawl-zs69b0 · CHANGES_REQUIRED (Send gate: PASS) |
| 5 | 840b0baab3b3d82e8c38301357804741cae480baa0f8671819ad684f532343b9 | job task-mx0vwvgt-xdjki7 · CHANGES_REQUIRED (name_match design: PASS) | job task-mx0vwvo4-i8o2tp · CHANGES_REQUIRED (name_match design: PASS) |
| 6 | 40ad6e16b27a9a6c4d7b68812d9a78b1e2b24610bc6cce0b589bb8f4fbc21213 | job task-mx0w8gbr-s5hkxp · CHANGES_REQUIRED | job task-mx0w8gjd-d46l31 · CHANGES_REQUIRED |
| 7 | 7530dec7834aea5f5a7d4108d5676cd190c85322ec413d4835440e1fae49e551 | job task-mx0wjw0g-0pyhp4 · CHANGES_REQUIRED | job task-mx0wjw84-iwfy5c · CHANGES_REQUIRED |
| 8 | 36ac8473b1d1c2c08dc4725eb5b34bdba90830ae9d81d63916489a4d281bca3c | job task-mx0wycw5-4nj8jj · CHANGES_REQUIRED | job task-mx0wyd5y-1b30hj · CHANGES_REQUIRED |

## Findings → fixes

| ID | P | What | Status | Fixed in | Test |
|---|---|---|---|---|---|
| R1-1 / V1-1 | P1 | partial read could delete the stored copy | fixed r2 | api/_lib/kickscrew.js (complete-read proof), kickscrew-sync.js | "[QA R1-1 / V1-1] a read is only accepted…", "the sync never replaces…" |
| R1-2 / V1-2 | P1 | two syncs could erase each other | fixed r2 | api/_lib/db.js replaceKcListings (one transaction + advisory lock) | "[QA R1-2 / V1-2] two replacements at once…" |
| R1-3 / V1-3 | P1 | send trusted stored copies; write was retried | fixed r2 | api/_lib/kickscrew-submit.js (live re-read, fail closed, send claim), kickscrew.js (no retry on write) | "[QA R1-3 / V1-3] the send re-reads LIVE…" |
| R1-4 / V1-4 | P1 | name match could hide an oversell / send the wrong model | fixed r2 | src/lib/kicksCrew.js (colour conflict, ties, name match never sendable) | "[QA R1-4 / V1-4] …", "name + sizes pairs…" |
| R1-5 / V1-5 | P1 | dual codes per size; internal SKU in `style` | fixed r2 | src/lib/kicksCrew.js resolve() per size, alt keys combined | "[QA R1-5 / V1-5] …", "[QA R1-5] our style column…" |
| R1-6 / V1-6 | P1 | 5C≈5Y; UK size read as US | fixed r2 | src/lib/kicksCrew.js looseSizeMatch, listingKey, kcListingRow | "[QA R1-6 / V1-6] kids’ sizes…" |
| R1-7 | P2 | unverified size sendable; supported size rejected | fixed r2 | src/lib/kicksCrew.js (catalogue must confirm the size; send_size) | "[QA R1-7] …" |
| R1-8 / V1-7 | P1 | archived variant set the price | fixed r2 | src/lib/kicksCrew.js (price of sellable stock, highest) | "[QA R1-8 / V1-7] …" |
| R1-9 / V1-8 | P1 | warehouse with the privilege could send | fixed r2 | api/kickscrew/submit.js (role first, then privilege) | "[QA R1-9 / R1-12] who may do what…" |
| R1-10 / V1-9 | P2 | built-in admins' sends lost their audit row | fixed r2 | scripts/db-setup.mjs (by_id TEXT), db.js start/finishKcSubmission, audit before send | "[QA R1-10] …", "a preview sends nothing…" |
| R1-11 / V1-9 | P1 | later chunk failure lost what was accepted | fixed r2 | api/_lib/kickscrew-submit.js (per-chunk record, uncertain, stop) | "[QA R1-11 / V1-9] …" |
| R1-12 / V1-10 | P2 | key blank only in the spawned server | fixed r2 (runner blanked; server asserted unconfigured before any send). Reuse of a hand-started server is pre-existing project behaviour — the spec now fails before sending in that case | playwright.config.js, e2e/kickscrew.spec.js | "[QA R1-9 / R1-12] …" |
| R1-13 / V1-11 | P2 | bulk untick left the old preview's Send live | fixed r2 | src/screens/KicksCrew.jsx (dropPlan + sequence) | "the page: … [QA R1-13]" |
| R1-14 | P2 | catalogLeft computed after truncation | fixed r2 | api/_lib/kickscrew-sync.js | not unit-tested (one-line arithmetic) |
| R1-15 | P2 | duplicate no_style rows | fixed r2 | src/lib/kicksCrew.js | "[QA R1-15] …" |

### After round 2 (fingerprint 9313ab22…a50b5e, unchanged by the round)
Confirmed RESOLVED by both roles: R1-6, R1-7, R1-8, R1-9, R1-10, R1-11, R1-13, R1-14, R1-15.
STILL_OPEN (a deeper case of the same problem was found): R1-1 (a `null` total reads as 0),
R1-2 (two runs starting in the same millisecond share a marker), R1-3 (the live check and
the claim are not one step; alternate codes and null product ids are not re-read), R1-4
(two colourways sharing one colour word still pair), R1-5 (kids' sizes across two codes),
R1-12 (hand-started server reuse).
New in round 2 — reviewer R2-1…R2-14, validator V2-1…V2-15 (full text in round-2/codex-*.json).
By area:
- **Send path (most of the P1s):** check-then-claim ordering and claim expiry (R2-1/V2-1);
  alternate code and null-product-id stock not re-read (R2-3, R2-6/V2-2); malformed "200"
  answers treated as authority (R2-5/V2-3); acknowledgements not tied to lines, unreadable
  answers recorded as failed not uncertain (R2-7/V2-10); audit update failures do not stop
  the send (R2-8/V2-11); post-send re-read can join an older read (R2-12); a "gone" Shopify
  product is not removed from the copy (V2-12).
- **Read:** `total: null` accepted as zero (R2-2/V2-4); same-millisecond run marker (R2-11/V2-5).
- **Matching:** two Shopify sizes can target one KicksCrew size, order-dependent kids'
  pairing (R2-4/V2-6, V2-7); shared colour word (R2-9/V2-8); price from a sold-out variant
  when the stocked one has none (R2-10/V2-9).
- **Tests / docs / plumbing:** the real-database test replaces the whole table (R2-13/V2-13);
  kc tables not in LIVE_TABLES (V2-14); docs call /stock/get unused (R2-14/V2-15, P3).

## Owner decision after round 2
"go with B" (2026-11-29): ship the read-only parts (pull, compare, oversell check, preview);
Send is switched OFF (`KC_SEND=on` required, set nowhere) until it passes QA separately.

### Round-3 fixes (read, matching, tests, plumbing)
| ID | Fix | Test |
|---|---|---|
| R2-2 / V2-4 (and R1-1) | `total` must be a real integer; null/''/false/[] refused | "[QA R1-1 / V1-1] …" (loop over invalid totals), "the sync never replaces…" (null) |
| R2-11 / V2-5 (and R1-2) | run marker = start time + random id | "[QA R2-11] every sync run uses its own marker…" |
| R2-13 / V2-13 | concurrency test runs in a throwaway schema (`replaceKcListings(..., {schema})`, transaction-local search_path) | "[QA R1-2 / R2-11 / R2-13] …" asserts the real table is untouched |
| R2-9 / V2-8 (and R1-4) | colours conflict when EACH side names a colour the other lacks | "[QA R1-4 / V1-4] …" (Black Red/Black White, White Red/White Blue, subset still pairs) |
| R2-4 / V2-6 | kids' pairing only when unique for both sides (order-independent); a send target can never be a size another line stands for; plan dedupes targets | "[QA R1-6 / V1-6] …" (5C+5Y both orders, 5 & 5C, twin targets) |
| V2-7 (and R1-5) | kids' size under the shoe's other code pairs; a size only the other code's catalogue has is sent under that code | "[QA R1-5 / V1-5] …" |
| R2-10 / V2-9 | no price borrowed from a sold-out variant | "[QA R1-8 / V1-7] …" (PRC-003) |
| V2-14 | `kc_listings`, `kc_catalog` in LIVE_TABLES and subscribed by the page | none (config) |
| R2-14 / V2-15 | docs: /stock/get is used by the send's live check | — |
| R1-12 / V1-10 | Send is off server-side by default, so even a reused hand-started server cannot send; runner + test server also blank `KC_SEND` | "[QA R1-9 / R1-12] …" asserts 503 "switched off" for PH and admin |

### Round-4 fixes (after round 3: R3-1…R3-10, V3-1…V3-9)
| ID | Fix | Test |
|---|---|---|
| R3-1 / V3-1 | `KC_SEND` must be EXACTLY `on`; `kcBatchUpdate` itself refuses while off | "[QA R1-9 / R1-12] …" (10 near-miss values; writer with a fake transport: 0 calls) |
| R3-2 / V3-2 (R1-1) | a listing is deleted only after TWO consecutive reads miss it (`missed`) | "[QA R1-2 / R3-2 / R3-4 / R3-10] the stored copy…" |
| R3-4 / V3-4 (R1-2) | `read_at`: an older read never overwrites or counts a miss against a newer one | same test |
| R3-3 / V3-3 | an unreadable row (id / model / qty) rejects the read | "[QA R1-1 / V1-1] …" (6 malformed rows) |
| R3-5 / V3-5 (R1-4) | model numbers in names must not conflict; mutual best over all eligible scores | "[QA R1-4 / V1-4] …" (90/95, Jordan 3/4, tied model) |
| R3-6 / V3-6 (R2-4) | a loose catalogue target needs to be the only claim among the shoe's Shopify sizes | "[QA R1-6 / V1-6] …" (KID-008, both orders, alone and together) |
| R3-7 / V3-7 (R1-5) | candidate codes sorted → reversed-alias records are one line | "[QA R1-5 / V1-5] …" |
| R3-8 | catalogue codes tried in fixed order | same test (targets equal in both orders) |
| R3-9 / V3-8 | "not in catalogue" needs every code answered; `data: {}` is not "found" | same test (negative + unknown → unchecked). The `data:{}` decode has no test (needs the network client) |
| R3-10 / V3-9 (R2-13) | random schema name; search_path = that schema ALONE; a missing schema fails instead of falling through | same stored-copy test (missing schema throws; real table hash unchanged) |
| R1-12 | NOT changed: Playwright reusing a hand-started server is existing project config. With Send off in the handler AND the writer, it cannot lead to a KicksCrew write. Left for the owner as a project-wide item. | — |

### Round-5 fixes (after round 4: R4-1…R4-5, V4-1…V4-4)
| ID | Fix | Test |
|---|---|---|
| R4-1 / V4-1 (R1-4) | DESIGN CHANGE: a name match is never "synced". New status `name_match` ("Matched by name — check"), shown on the Oversell check tab, its KicksCrew pairs counted as `unconfirmed_units`, never sendable; the product's other sizes stay `no_style`. | "[QA R4-1 / V4-1] a code-less Shopify title that LOOKS like a listing…" (incl. Dunk High/Low both ways) |
| R4-2 / V4-3 (R1-5) | style codes grouped into aliases (union-find over codes sharing a title); both sides keyed by the group | "[QA R1-5 / V1-5] …" (dual + single record, both orders, both listing ids counted once) |
| R4-3 (R3-6, R2-4) | catalogue sizes from ALL the group's codes; one distinct loose target or none; kids' pairing across the group | same test (two kids' sizes vs bare 5 across aliases; one bare 5 vs 5C + 5Y) |
| R4-4 / V4-2 (R3-3, R1-1) | a model that is not a code once punctuation is stripped, or a blank id, rejects the read | "[QA R1-1 / V1-1] …" (—, -, blank id) |
| R4-5 / V4-4 (R3-4, R1-2) | `read_at` = last read that EXAMINED the row (saw or missed); strict `<` everywhere | "[QA R1-2 / R3-2 / R3-4 / R3-10] the stored copy…" (order 31, 30, 32; equal start times) |
| regression found by Claude on real data | a year suffix in the bracket code ("(924453-405-24)") dropped a true match after the regrouping → `style` joins the candidates when it was read from the title | "a year suffix in the title’s brackets…" |

### Round-6 fixes (after round 5: R5-1…R5-4, V5-1…V5-5)
| ID | P | Fix | Test |
|---|---|---|---|
| R5-1 / V5-1 | P1 | a title token is a style code only with ≥ 3 digits; codes are joined ONLY by a slash in the title or a suffix relation — never by sharing a bracket like "(2E Wide)" | "[QA R5-1 / V5-1] an annotation in brackets…" (both orders) |
| R5-2 / V5-2 | P2 | long dashes read as hyphens; a slash pair without brackets is an alias too | "[QA R5-2 / V5-2] two codes joined by a slash…" (3 spellings × 2 orders, empty preview) |
| R5-3 | P2 | sizes normalised as numbers (`9.0` = `9`) | "[QA R5-3] …" |
| R5-4 / V5-4 | P3 | a deleted listing is kept as a tombstone, so a late older read cannot restore it | stored-copy test ("r28-late"; a newer read does restore) |
| V5-5 | P3 | a failing older sync keeps the newest `lastOk` | "the sync never replaces…" (slow failing run) |
| V5-3 | P3 | NOT changed: two overlapping complete misses published newest-first count as one miss (the listing shows for one extra read). Accepted: conservative, self-corrects next read. | — |

### Round-7 fixes (after round 6: R6-1, R6-2, V6-1, V6-2)
| ID | P | Fix | Test |
|---|---|---|---|
| R6-1 / V6-1 | P1 | the full bracket code always beats our `style` column; a suffix joins two codes only when it is exactly two digits (a year) — a stem like `DD1391` is never a line and never a join | "[QA R6-1 / V6-1] …" (both orders; preview offers only the colourway in stock) |
| V6-2 | P1 | the size letter (W / Y / C / K) stays in the size key; bare ↔ lettered is a fallback only when unique on both sides | "[QA V6-2] a men’s and a women’s code in one title…" (+ the ordinary women's shoe still matches) |
| R6-2 (and V5-3) | P1 | the stored copy keeps the time it was last SEEN and the times it was MISSED; live unless ≥ 2 misses came after the last sighting — independent of the order reads finish in | stored-copy test: four publication orders of miss/seen/miss; two misses newest-first |
| V5-5 (narrow race) | P3 | NOT changed: the sync status line can show an older failure over a newer success if both write within the same instant. Display only; the stored listings are unaffected. | — |

### Round-8 fixes (after round 7: R7-1…R7-3, V7-1…V7-4)
| ID | P | Fix | Test |
|---|---|---|---|
| R7-1 / V7-1 (V6-2) | P1 | on a shoe with two codes each KicksCrew listing is read on its model's size scale (catalogue gender): a women's bare `9` is 9W; no bare↔W stand-in on such a shoe | "[QA V6-2 / R7-1 / V7-1 / V7-2] …" (4 cases × 2 orders) |
| V7-2 | P2 | the preview's model is the one whose scale fits; two codes both taking the exact size → no target | same test (women's 9W → DD1503-101 size 9) |
| R7-2 / V7-3 | P2 | `missed` = saved reads that started after the listing was last seen (`kc_reads`), so a first sighting by a slow read is covered | stored-copy test (3 orders, listing absent at the start) |
| R7-3 / V7-4 | P2/P3 | tombstones swept 14 days after last seen, on the reads' clock; only rows whose count changes are written; `removed` counts once | stored-copy test (13 daily reads keep it, day 15 removes it, removed = 1 then 0) |
| found by Claude on real data | — | the size scale is applied ONLY to two-code shoes: applied everywhere it made ten false "Only on KicksCrew" lines (KicksCrew labels some women's shoes "mens"; Shopify lists some women's shoes bare). Also fixed a lookup that added codes to the alias map and switched name matching off. | same test (single-code shoe matches under gender womens / mens / unknown) |

### Paused after round 8 (fingerprint 36ac8473…bca3c, unchanged by the round)
Both roles: CHANGES_REQUIRED. Confirmed passing for several rounds now: the Send-off gate
(handler + writer), the complete-read proof, the stored-copy ordering rules, the
"matched by name" design, permissions, test isolation.
Open after round 8:
- **R8-1 / V8-1 (P1)** two-code (men's + women's) shoe: a women's Shopify pair written as a
  bare `9` still lands on the men's `9` line. The KicksCrew side is read on its model's
  scale since round 8; the Shopify side is not.
- **R8-2 / V8-2 (P2)** on such a shoe the catalogue lookup can skip the other model.
- **R8-3 / V8-3 (P2)** upgrade path only: the first read after `kc_reads` is created can
  show a tombstoned listing for one read. No environment but this dev machine has the
  older shape (nothing is deployed).
- **R8-4 (P3)** two codes both taking a size reads "Size not in their catalogue".
- **V8-4 (P3)** two reads starting in the same millisecond count as one miss.
Every blocker since round 6 has come from ONE area: shoes whose Shopify title carries two
style codes. Rounds 6, 7 and 8 each closed the reported case and exposed the next. That is
"repeated failure in one area" under the workflow's pause rule, so round 9 is not started.
Smallest next step: an owner decision on how two-code shoes should be treated (options in
the coordinator's report), then one more round.

### Deferred with Send off (NOT fixed; listed in docs/context/kickscrew.md "Send is SWITCHED OFF")
R1-3, R2-1 / V2-1, R2-3, R2-5 / V2-3, R2-6 / V2-2, R2-7 / V2-10, R2-8 / V2-11, R2-12, V2-12.
These are unreachable while `KC_SEND` is not `on`. They must be fixed and re-reviewed
before Send is ever turned on.

## Exceptions accepted by the owner
- 2026-11-29 — asked "Which work should go to production?" with the note that KicksCrew
  "has NOT passed Codex QA (one open case: shoes whose Shopify title has two style codes,
  1 product today)", the owner chose **"All three + QA setup"**. Accepted as open:
  R8-1 / V8-1 (P1), R8-2 / V8-2 (P2), R8-3 / V8-3 (P2, dev-only upgrade path), R8-4, V8-4,
  V5-5, R1-12, and every send-path finding deferred with Send off. Priorities left as Codex set them.

## Release
- Requested by the owner 2026-11-29: "nevermind, deploy this" → scope answer "All three + QA
  setup" (KicksCrew + T-1286 + 17TRACK re-check + the Claude/Codex team workflow files).
- Destination: production (Railway, from main), via the devops-release agent.
- One change after the round-8 snapshot (36ac8473…): catalogue lookups paced (2 at a time,
  150 ms) after a 429 from KicksCrew — not reviewed by Codex. Covered by the same spec.
- Send stays off: KC_SEND is not to be set.
- Result: see the coordinator's report.
- Round 4 was first dispatched against fingerprint e922a59e… (jobs task-mx0vjrbf-2b2yaq, task-mx0vjriz-w0msrs) before a docs edit had applied; both jobs were cancelled, the docs fixed, and round 4 re-dispatched on 3c566e4d201c7aa53de9b0667572a7641688645d95717f775886835dbd51479b.
