# Auth, roles & security

## Accounts & login
- `api/auth/login.js` — `admin` is an env account (username `admin`, name `Admin` since 2026-12-22; it was `Alex`, and older records made under it still say so,
  password `ADMIN_PASSWORD`); everyone else is a DB row. Passwords hashed with
  **scrypt**. Success → `{ token, user }`; client stores both (`sb_session_token`,
  `sb_user`) in `localStorage` AND `sessionStorage` and sends `Authorization: Bearer <token>`.
  **One sign-in for every tab of the browser** (2026-11-15 — it used to be `sessionStorage`
  only, which is per TAB, so every new tab asked to sign in again). `src/api.js`: the tab's
  own copy (sessionStorage) is read first, so a tab keeps its account when another tab signs
  in as someone else; a new tab adopts the shared copy at load. Signing out signs out the
  other tabs on the SAME session (`storage` event → `onAuthChange` in App.jsx); a tab on the
  sign-in screen is let in when another tab signs in. An expired token (its `exp`) is dropped
  at load, and ANY 401 through `request()` now sends every screen to the sign-in (`sb:unauthorized`
  event), not just the screens that check `err.unauthorized`. Trade-off: closing the browser no
  longer signs you out — the token's ~8 h expiry does (sign out on a shared device).
  Test: `e2e/login-tabs.spec.js`.
- `api/auth/signup.js` — creates a `pending` account with a **role picker**
  (warehouse | ph_team — never admin). Can't log in until approved.
- Approval: admin **Check Access** screen → `api/admin/users.js` (list),
  `api/admin/review.js` (approve/reject, change role, delete). Gated by `requireAdmin`.
- **Temp-password reset** (admin/superadmin): Check Access → "Reset password" →
  `api/admin/reset-password.js` generates a random 12-char temp password, stores only
  its hash (`setUserPassword` in db.js), and returns the plaintext ONCE (shown in a
  modal, copyable). Plain reset — the user keeps using it; no forced change. Env
  admin/superadmin accounts have no DB row and can't be reset.

## App settings (price margin)
- `app_settings` table (key/value). `price_markup_pct` = the GI→Final markup percent
  (default 20 = +20%), the single source of truth for pricing math + "GI + N%" labels.
- Read: `GET /api/settings` (any authed user) → `{ priceMarkupPct }`. Write:
  `POST /api/settings` (admin/superadmin, 0–200). Server: `getPriceMarkupPct()` /
  `getPriceMarkupMult()` in db.js (30s cache, busted on write). Client: `src/lib/config.js`
  holds it (fetched in App.jsx after auth); `calcFinalPrice` + labels read from there.
  Edited on the **Settings** screen (Admin section).
- **On change, unlisted items are re-priced immediately** (`recomputeUnlistedPrices`,
  called from the settings POST): `price = GI × newMult` for items that are **off
  Intelligent Inventory AND off every store** (alias/stockx/shopify), excluding
  in-store and sold/shipped, and **preserving manual overrides** (only rows whose
  price is null or still equals `GI × oldMult`). Already-listed items keep their price
  until re-priced. The Settings screen reports the re-priced count.

## Roles
- **admin** — full access; manages accounts; sees everything.
- **superadmin** — env account like admin (`SUPERADMIN_USERNAME` / `SUPERADMIN_PASSWORD`
  in `.env`, name "Super Admin"). Same server privileges as admin (`isPrivileged()`
  in `util.js` treats both as admin in `requireAdmin`/`requireRole`), PLUS the
  **PH-team pages**: the Home shows a "PH Team Workspace" card that opens the reused
  `PHTeamApp` (superadmin toggles in/out via `phMode` in `App.jsx`; ph_team lives in
  it). Superadmin can EDIT the PH grid / refresh GI (client `canEdit`, and the
  `ph/update` + `ph/refresh-gi` role gates include it). Not a DB role — never written
  to `users`, not offered in the Check Access role picker.
- **warehouse** — Receiving, Inventory, No Box, Rescale, Mark Sold/Shipped,
  Reports, Rescale Requests (audits them), **In-Store Buying + In-Store Listing**.
- **ph_team** — Report (New Inventory), Rescale Stock, No Box (view), Request
  Rescale (creates + views audit), **Edited Photos** (upload edited listing images
  per SKU — `source='ph_edited'` only; see `ph-report.md`), **Inventory browse**
  (`/ph/inventory` — the warehouse page, read-only over stock: no status edits, no
  shelving, no notes; `items/query` + `items/lookup` accept `ph_team`, the write
  endpoints don't — `inventory.md`), **Batches** (`/ph/batches`, 2026-08-27 — the
  warehouse Batch page `readOnly`, to find a shipment by the tracking number on any of
  its boxes; `batches/list` + `batches/full` + `batches/open-list` accept `ph_team` and
  filter `PH_EXCLUDED_KINDS` from the SESSION ROLE, every write endpoint still 403s —
  `receiving.md`). Logs into a card home
  (`PHTeamApp`); its pages are URL-routed under `/ph/*` (refresh/Back/deep-link work).
  **Cannot touch in-store** — the intake commit, `instore-list`/`instore-listed`, and
  every PH surface exclude `kind='instore'` (`in-store.md`).
- **supplier** — external scan-out partner for the Purchase Order feature (an order
  is created by PH; the supplier signs in and scans out what they ship). DB role.
  **Onboarding: self-signup on the `supplier.` subdomain, admin-approved.**
  `api/auth/signup.js` inspects the request `Host`: on `supplier.*` every self-signup
  is forced to role `supplier` (still lands `pending` → admin approves in Check
  Access); on the main host signup only offers `warehouse | ph_team` and can't be
  tricked into `supplier` (Host-gated server-side, not client-trusted). Admin can also
  set the role manually. Scoped to their own POs on every PO endpoint. See
  `purchase-orders.md`.
  **Two screens, behind a home chooser** (2026-08-26): Purchase Orders and the
  **Payout Calculator**. On the calculator they can READ their own cost stack — scoped
  by `payout_presets.supplier_user_id`, so Andrew sees Andrew — and **never write it**:
  that stack is an input to our buy call, so `payout/presets` answers 403 to every
  supplier POST. They also gained `payout/quote` (live market prices) and a **narrowed
  advisor** — three tools, its own prompt, results projected to counts (`advisor.md`).
  See `payout-calculator.md`.
  **Login portal gate (`api/auth/login.js`, Host-based):** a `supplier` account can
  authenticate **only** on `supplier.*`, and the `supplier.` subdomain accepts **only**
  suppliers (staff get a 403 pointing them to the main site). admin/superadmin (env
  accounts) are exempt; `localhost`/`*.localhost` is exempt so local/dev testing isn't
  blocked. Enforced server-side; a wrong-portal login is a clean 403, not a failed attempt.
- `requireRole(req,res,[...])` returns the user or sends 401/403; **admin is
  auto-allowed**. `sku-search` allows `warehouse` + `ph_team` + `supplier`.
  **`isPrivileged` is never the right check for a supplier scope** — role `supplier` is
  never privileged, and an admin isn't scoped to a supplier id, so scoping code branches
  on `role === 'supplier'` directly (`po/list`, `payout/presets`).

## Admin tools as PRIVILEGES (2026-10-27)
Two admin powers can be held ON TOP of a role, so a PH or warehouse account gets them without
becoming an admin — its role, and so its dashboard, stays its own:
- **`manage_access`** "Manage user access" → **Check Access** (`api/admin/users|review|reset-password`
  via `requireAccessManager`, `api/_lib/buycart.js`). Card on the PH home (`/ph/access`, section
  "Administration") and on the warehouse home (the admin-only section shows a non-admin the
  cards whose `privKey` they hold).
- **`connect_integrations`** "Connect integrations" → Connect / Disconnect **SHEIN** and **eBay**
  (`api/shein/connect`, `api/ebay/connect` via `requirePrivilege`), the SHEIN live-sync switches
  (`api/shein/live`), and every "Connect eBay again" button. The eBay **Sales report** stays
  admin-only. Opens `/shein` (only Fix problems + Automatic sync) + `/ebay` on the warehouse side too. **Known gap:** `api/shein/status`, `live`, `links` and `shopify-listings/variants` answer only PH + admin, so a warehouse holder sees those sections but the server refuses their data, and the Automatic sync section says so.
  **SHEIN Listings** (`docs/context/shein-listings.md` → "Security gates"): PH + admin read and dry-run;
  every SHEIN write (run, retry, probe, webhooks, auto price, publish again, send again, box sizes, re-reading
  SHEIN's rules) **and stopping / resuming a run job** need an admin or this privilege (403). A PH publish dry
  run converts no photos (no R2 upload, no SHEIN transform-pic) — only a holder's dry run does.
- **Limits on a holder who isn't an admin** (`accessRefusal`, enforced server-side; the screen
  only greys them): no action on an **admin's** account, none on **their own**, can't set role
  **admin**, and can't grant or remove **either of these two** — only a real admin does
  (`ADMIN_LEVEL_PRIVILEGES`). Staff privileges (buying duties, audit_po) they can set.
- Read fresh from the DB on every call, like every privilege. The UI's cards come from the
  privileges stored at sign-in, so a newly granted holder signs out and in once to see them.
- No schema change (privileges is a free TEXT[]). Test: `e2e/admin-privileges.spec.js`.
- **`presell_listings`** (2026-12-22) is granted the same way — a real admin only
  (`ADMIN_GRANTED_PRIVILEGES`) — but it is a SUPPLIER's privilege: it opens Pre-sell Listings on
  the supplier portal, on that supplier's own rows (`presell-listings.md` → "Supplier side").
  A supplier can now hold four: `request_buying`, `log_buys`, `presell_listings`, and
  `see_restock` (2026-12-24: the Low Stock gallery, `docs/context/restock.md`; granted like `log_buys`).

## Sessions
- HMAC bearer tokens (`SESSION_SECRET`, ≥16 chars, enforced), ~8h TTL.
- **Stateless** → a deleted account / role change only takes effect on next
  login (token stays valid until expiry). Add a per-request DB check if you need
  instant revocation.

## Hardening (in `api/_lib/util.js` + `server.mjs`)
- `applySecurity` sets headers + CSP. `rateLimit` is in-memory per-IP
  (per-instance — move to DB/shared store behind multiple instances).
- DB-backed login throttle: per-username + per-IP failure counts in a 15-min
  window → 429 lockout. Generic auth errors (no user enumeration).
- Parameterized SQL everywhere; 256 KB body cap; field validation/caps on writes.
- All secrets server-side only (`ADMIN_PASSWORD, SESSION_SECRET, DATABASE_URL,
  KICKSDB_KEY, ALIAS_EMAIL, ALIAS_PASSWORD`); browser calls same-origin `/api/*`.
- `.env` is git-ignored — never commit it.

## Password reset (self-request → admin issues temp → forced change)
- `users.reset_requested_at` (self-request stamp) + `users.must_change_password`
  (temp-password issued, change required). Both added idempotently in `db-setup`.
- **Flow:** user taps "Forgot password?" on sign-in → `POST /api/auth/request-reset`
  (public, rate-limited, ALWAYS a generic reply — no enumeration) stamps
  `reset_requested_at` on the approved account. It surfaces in Check Access as a
  "reset requested" badge. Admin clicks Reset password → `admin/reset-password`
  (`adminResetPassword`) sets a temp hash, `must_change_password=true`, clears the
  request, and returns the temp password once. User signs in with it → login puts
  `mustChange` in the **signed token** → client shows `ForcedPasswordChange` (blocks the
  app) and `requireRole`/`requireAdmin` reject every gated call with **428** until
  `POST /api/auth/change-password` sets a new hash, clears the flag, and returns a fresh
  token. `requireAuth` stays open so change-password itself works.
- Env `admin`/`superadmin` have no DB row — not resettable here; their passwords live in
  Railway env.

## Page-guide QA (2026-12-28 EST) — Check Access and Settings
Fixed before the "?" guide was written (`docs/context/page-guide.md`):
- **Check Access said "Loading…" for ever after a failed first read** (also what a signed-in
  account without the privilege saw at `/access`). Now: the red message + "The list was not
  loaded. ↻ Try again".
- **A “Manage user access” holder's OWN row showed every button**, and the server refused each
  one. `locked()` compared the row id with `viewer.uid`, which the stored user never has; it now
  uses `tokenUid()` (the id signed into the token).
- **Link Telegram / Unlink were live on rows the holder cannot change** (an admin's, their own),
  and the "Link to…" box of the waiting list offered those accounts. Both now follow `locked()`.
- **The note after ticking a privilege a supplier cannot hold was wiped at once** by the re-read
  (`load()` clears the red line). It is now set after the re-read.
- **Deleting an account that records point at answered "Could not update the account."**
  (`purchase_orders.supplier_user_id`, `buy_carts.buyer_user_id`, `payout_presets.supplier_user_id`,
  `po_lines.entered_by` have no ON DELETE rule). `api/admin/review.js` now answers 409 with the
  reason and "Press “Reject” instead".
- A yellow note when the list holds 500 accounts (`listUsers` reads 500 at most).
- **Settings opened its forms after a FAILED read**, on the built-in margin and a blank address:
  one press of "Save margin" would have saved that margin and re-priced. Both forms now stay
  closed, with "The settings were not loaded… ↻ Try again".
- **An emptied "Margin %" box was saved as 0 %** (`Number('')` is 0). It is refused with the
  reason, and the preview shows "—".
- **`/settings` is gated in `App.jsx`** (admin / superadmin, else Home), like `/merge`: any
  signed-in account may READ `/api/settings`, so a warehouse account got forms whose Save
  answered 403.
Not changed: choosing a role saves at once with no question; a role change, a rejection and a
deletion do not end a running sign-in (stateless token, up to 8 h) — the guide says so.
