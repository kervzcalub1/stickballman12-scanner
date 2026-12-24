# The "?" guide on every page

Owner, 2026-12-25: *"we will create a site-wide "?" page guide … just like what we did for
recount page. The guide is adaptive to every scenario found on the screen."* The Recount
page's guided tour (`recount.md`, 2026-12-22) made shared, and rolled out page by page.

## What it is
A round **?** button fixed on the right, above the advisor robot. Its colour follows the
situation the page is in (blue = normal, amber = something to notice, red = something to do
now). Pressing it opens a **guided tour of what the screen shows right now**: one part of the
page is lit, the rest dimmed, and a card says what that part is and what to do there
(Back / Next, "2 of 5"). **Every situation** opens the full list of texts for that page.

## The three pure pieces a page provides (`src/lib/help/<page>.js`)
| Piece | Shape | Rule |
|---|---|---|
| `<PAGE>_HELP` | `{ key: { tone: 'ok'|'warn'|'stop', title, why, steps: [..], tip? } }` | one entry per situation the screen can be in |
| `<page>HelpKey(state)` | plain state → ONE key | priority order written out; what the person is DOING wins (an open edit), then errors, then the exact reason a list is empty, then things to do now, then the ordinary states |
| `<page>Tour(key)` | `[{ sel, hl, title, points }]` | `sel` is a CSS selector; **a step whose element is not on the screen is skipped**, so one tour serves every role and both layouts (desktop table / phone cards) |

The shared component is `src/components/PageGuide.jsx`:
`<PageGuide name help helpKey tour closeSignal? onScanWhileOpen? />`.
- The page works `helpKey` out from its own state on every render; when the key changes the
  open guide closes (it never explains a screen that is gone). `closeSignal` does the same for
  things the key does not see — a dialog of the page opening.
- While open, the page under it takes **no keys and no focus** (it is dimmed and cannot be
  seen). Escape closes. On a scanning page pass `onScanWhileOpen` so a scan-gun's keys close
  the guide and are reported, never swallowed (see `Recount.jsx`).
- No part on screen for the key → one card with the whole text, nothing lit.
- Styles are the Recount ones (`.rcn-help-*`, `.rcn-tour-*` in `styles.css`).
- **Recount keeps its own copy** (`HelpGuide` in `Recount.jsx`) until after the count
  (2026-12-30/31); fold it into `PageGuide` afterwards.

## The writing rule (owner, GENERAL, 2026-12-22)
Every line is a **complete sentence in plain words**: what is true, what to press, and what
happens to the line / pair after that. Button names are quoted exactly as the screen shows
them. The unit test fails a line that does not end as a sentence. Never promise a button the
viewer may not have — say what to do when it is not there.

## The process for each page (owner's order)
1. List every scenario the screen can show (states, empty states, banners, roles, both layouts).
2. Send the page + that list to **Codex for QA** (read-only), fix the bugs it finds, send it
   again — until both agree.
3. Only then write the guide for that page, and have Codex fact-check every sentence against
   the code.
4. Tests: pure ones for the key rule, the texts and the tour (`e2e/page-guide.spec.js`), plus
   one browser test that the "?" follows the screen.

## Pages done
| Page | File | Keys |
|---|---|---|
| Recount (own copy) | `src/lib/recountHelp.js` | see `recount.md` |
| PH New Inventory | `src/lib/help/newInventory.js` | loading · error · editing · empty_range · no_tab · empty_tab · empty_filters · empty_search · pulled · cut · filtered · view_only · waitlist_tab · rescale_tab · done_tab · in_progress_tab · ready |

New Inventory notes: with the red "Take these off the platforms" box on screen the key is
`pulled`, and the tour continues with the steps of the situation UNDER the box
(`newInvTour(key, under)`). The normal Edit action span carries `data-guide="line-actions"`
and the empty-state paragraph `data-testid="ph-empty"` — tour hooks; keep them.

**A new card, banner, tab or empty state on a guided page needs a key (or a tour step) there**,
or the "?" falls back to the ordinary text.
