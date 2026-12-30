// One-off schema setup / migration for the Postgres database.
//   npm run db:setup
// Reads DATABASE_URL from .env (or the process env on a server) and creates /
// upgrades the tables the app needs. Safe to re-run (IF NOT EXISTS + idempotent
// ALTERs). V5: uses the standard `pg` driver (local Postgres, not Neon HTTP).
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

// Load .env into process.env if DATABASE_URL isn't already present.
if (!process.env.DATABASE_URL) {
  const envPath = path.join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!m) continue;
      let v = m[2];
      if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  }
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set (add it to .env).');
  process.exit(1);
}

// Railway's TCP proxy (…rlwy.net) presents a self-signed chain, so it needs TLS with
// verification off — the same thing every other script here does. Without it this
// script could not target production at all, which is the one job the documented
// migrate-before-deploy flow needs it for: `railway ssh -> db:setup` runs the
// DEPLOYED (old) script and no-ops on an unmerged change, so a new migration has to
// be pushed from the local checkout against the public URL.
// Note `sslmode=require` in the connection string is NOT enough on its own — pg then
// builds its own strict config and rejects the self-signed chain.
const DB_URL = process.env.DATABASE_URL;
const needsLooseTls = /\bsslmode=require\b|\.neon\.tech|\brlwy\.net\b|\.railway\.app\b/.test(DB_URL || '');
const pool = new pg.Pool({
  connectionString: DB_URL,
  ssl: needsLooseTls ? { rejectUnauthorized: false } : undefined,
});
const sql = (text) => pool.query(text);

console.log('Creating / migrating tables…');

await sql(`
  CREATE TABLE IF NOT EXISTS users (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name        TEXT        NOT NULL,
    username    TEXT        NOT NULL UNIQUE,            -- stored lowercased
    pass_hash   TEXT        NOT NULL,
    role        TEXT        NOT NULL DEFAULT 'warehouse' CHECK (role IN ('warehouse','admin','ph_team','supplier')),
    status      TEXT        NOT NULL DEFAULT 'pending'  CHECK (status IN ('pending','approved','rejected')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_at TIMESTAMPTZ,
    reviewed_by TEXT
  )
`);
// Roles: admin · warehouse · ph_team · supplier. Migrate any legacy 'employee' rows
// to 'warehouse' before re-asserting the constraint (idempotent on existing DBs).
// `supplier` (external partners who scan out shipments — see the PO tables below) is
// admin-assigned only; signup never offers it (api/auth/signup.js).
await sql(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
await sql(`UPDATE users SET role = 'warehouse' WHERE role = 'employee'`);
await sql(`ALTER TABLE users ALTER COLUMN role SET DEFAULT 'warehouse'`);

/* ---- Privileges, which are NOT roles ---------------------------------------
   The gift-card process needs three duties kept apart — approving a spend,
   releasing the cards, and verifying it afterwards. They were briefly modelled as
   ROLES, and that was wrong: `users.role` is one column, so it made them
   alternatives to being warehouse or PH. In reality the person who releases cards
   is a PH team member who ALSO does that, and the auditor is an admin who also does
   that. A job title and a permission are different things.

   So: a role stays the one job someone does, and privileges are a set on top.
   Stored as a TEXT[] rather than a join table — it is a handful of flags read
   whole, never queried across users, and this keeps it one column on a row the
   code already loads.

     approve_buying    decide what company funds may be spent on
     issue_gift_cards  record and release cards against an approved request
     audit_buying      account for the spend and close a transaction out

   admin/superadmin hold all three implicitly (isPrivileged); the checks never look
   the set up for them.

   SEPARATION OF DUTIES STILL HOLDS, and matters more now: one person CAN hold both
   approve and audit, so the guard is no longer "a different role" but "not the
   account that approved THIS request" — see requireAuditPrivilege in
   api/_lib/buycart.js. */
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS privileges TEXT[] NOT NULL DEFAULT '{}'`);

// WHO A TELEGRAM TAP IS. Approvals now happen from a Telegram group, and a button is not
// an identity: everyone in the group can press one. This maps a Telegram account to a
// real user here, so `cart/telegram-decide` can record the decision under the person who
// tapped — "Alex overrode JK" only means something if both names are real.
//
// Nullable and unique: almost nobody has one, and two accounts claiming the same Telegram
// id would make the attribution ambiguous in exactly the place it must not be.
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_user_id BIGINT`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS users_telegram_id_idx ON users (telegram_user_id) WHERE telegram_user_id IS NOT NULL`);

// A Telegram account that tapped a decision and is not linked to anybody yet.
//
// The id is the thing nobody knows about themselves — a person cannot read their own
// numeric Telegram id off their phone, and an admin cannot link an account they cannot
// identify. So the first tap CAPTURES it: the decision is still refused (a decision has
// to name a person), but the number and the display name land here, and linking becomes
// one click on Check Access instead of a hunt through @userinfobot.
//
// `name` is whatever Telegram reported at tap time and is NOT trusted for anything —
// a display name is changeable at will. It is here so an admin can tell which row is
// which; the id is the identity.
await sql(`
  CREATE TABLE IF NOT EXISTS telegram_link_requests (
    telegram_user_id BIGINT PRIMARY KEY,
    name             TEXT,
    username         TEXT,
    taps             INT NOT NULL DEFAULT 1,
    first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// ONE card for several sizes of one shoe (2026-10-24, docs/context/buy-cart.md → "One card
// per shoe"). A buyer asking about 8–12 used to put nine cards in the group; now it is one,
// answered by REPLYING to it with "size x qty" lines. This maps the card back to the lines
// it asks about — a reply carries only the message it answers, nothing of ours.
//   line_ids         the sizes on the card, as "12,13,14" (the shim takes no arrays)
//   message_id       set once Telegram has the card; the reply's reply_to_message.message_id
//   last_reply_id    the reply already acted on — Telegram redelivers, the second is a no-op
await sql(`
  CREATE TABLE IF NOT EXISTS telegram_group_cards (
    id              BIGSERIAL PRIMARY KEY,
    cart_id         BIGINT NOT NULL,
    sku             TEXT,
    line_ids        TEXT NOT NULL,
    chat_id         BIGINT NOT NULL,
    message_id      BIGINT,
    env             TEXT NOT NULL DEFAULT 'prod',
    last_reply_id   BIGINT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS telegram_group_cards_msg
             ON telegram_group_cards (chat_id, message_id) WHERE message_id IS NOT NULL`);
// Every card reply the bot COULDN'T READ (2026-11-02, docs/context/buy-cart.md "Replies in
// plain words"). The evidence for what to teach the reader next — or whether an AI reader is
// worth it at all — instead of guessing from screenshots. Write-only from the webhook.
await sql(`
  CREATE TABLE IF NOT EXISTS telegram_reply_misses (
    id               BIGSERIAL PRIMARY KEY,
    cart_id          BIGINT,
    line_ids         TEXT,
    card_kind        TEXT,            -- 'shoe' (one card per shoe) | 'line' (one size)
    sizes            TEXT,            -- what the card offered, e.g. "14, 15"
    reply_text       TEXT NOT NULL,
    error            TEXT,
    telegram_user_id BIGINT,
    from_name        TEXT,
    env              TEXT NOT NULL DEFAULT 'prod',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS telegram_reply_misses_at ON telegram_reply_misses (created_at DESC)`);
// "More…" on a Telegram approval card asks the tapper "How many pairs?" and waits for a
// number typed back (2026-09-29, replacing the Make data store that did this). One open
// question per Telegram account — a second "More…" replaces the first — answered only in
// the same chat, within 10 minutes. `env` says which server owns the card: prod passes a
// dev card's answer on to the dev server rather than recording it (api/telegram/webhook.js).
await sql(`
  CREATE TABLE IF NOT EXISTS telegram_pending_qty (
    telegram_user_id BIGINT PRIMARY KEY,
    cart_id          BIGINT NOT NULL,
    line_id          BIGINT NOT NULL,
    chat_id          BIGINT NOT NULL,
    card_message_id  BIGINT NOT NULL,
    env              TEXT NOT NULL DEFAULT 'prod',
    asked_at         TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);

// Alerts on Telegram (2026-10-03, docs/context/alerts.md). A person connects their OWN
// Telegram from the Alerts panel: the app mints a one-use token, the deep link opens the
// bot with `/start <token>`, and the webhook writes `telegram_user_id` for that account.
//   telegram_name / telegram_username — who Telegram said pressed Start, shown back in the
//     app so a wrong account is visible ("Connected as @someone-else").
//   telegram_broken_at — Telegram refused a send (blocked the bot, deleted the chat); the
//     panel says "reconnect" instead of alerts silently going nowhere.
//   alerts_muted / alert_prefs — the master switch and the per-event opt-OUTS. Defaults
//     live in code (api/_lib/alerts.js): a key missing here means that event's default,
//     so a new event needs no migration.
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_name TEXT`);
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_username TEXT`);
// A BUYER's own Telegram group for their PREMIUM shoes (2026-11-04: "Andrew's Premium Shoes").
// Their premium cards go there instead of the main approval group; everything else stays in
// the main group. Set per supplier on Check Access (`/chatid` in the group gives the id).
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_chat_id TEXT`);
// A buyer's OWN buying-requests group (2026-11-17): one Telegram group per supplier. Blank =
// their cards stay in the main approval group (TELEGRAM_CHAT_ID).
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS buying_chat_id TEXT`);
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_linked_at TIMESTAMPTZ`);
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_broken_at TIMESTAMPTZ`);
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS alerts_muted BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS alert_prefs JSONB NOT NULL DEFAULT '{}'::jsonb`);
// The one-use connect tokens. 15 minutes, spent on first use. `env` is the server that
// minted it — dev and prod share one bot and one webhook (prod's), so prod passes a dev
// token's /start on to the dev server, exactly like a dev card's tap.
await sql(`
  CREATE TABLE IF NOT EXISTS telegram_link_tokens (
    token       TEXT PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    env         TEXT NOT NULL DEFAULT 'prod',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ
  )
`);
// Every alert decision, sent or not, with the reason — so "I never got it" is answered
// from a row (muted, event off, not connected, Telegram said 403) rather than a guess.
await sql(`
  CREATE TABLE IF NOT EXISTS alert_log (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    BIGINT REFERENCES users(id) ON DELETE CASCADE,
    event_key  TEXT NOT NULL,
    ref        TEXT,
    status     TEXT NOT NULL CHECK (status IN ('sent','skipped','failed')),
    reason     TEXT,
    at         TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS alert_log_user_at_idx ON alert_log (user_id, at DESC)`);
// Anyone who was given one of the short-lived roles keeps the capability as a
// privilege, and lands back on a real job title. Runs before the constraint is
// re-asserted, or these rows would fail it.
await sql(`UPDATE users SET privileges = array_append(privileges, 'issue_gift_cards'), role = 'ph_team'
            WHERE role = 'gc_issuer' AND NOT ('issue_gift_cards' = ANY(privileges))`);
await sql(`UPDATE users SET privileges = array_append(privileges, 'audit_buying'), role = 'admin'
            WHERE role = 'auditor' AND NOT ('audit_buying' = ANY(privileges))`);
await sql(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('warehouse','admin','ph_team','supplier'))`);
// A SUPPLIER is external. Letting one hold a staff duty would let a buyer approve or
// fund their own request, which is the one thing this whole process exists to prevent.
// The one privilege a supplier CAN hold is `request_buying` — the buyer's own gate, set
// per account because most suppliers only ship boxes and never buy for the company.
// `log_buys` (2026-11-26) is the second: the supplier's own Buy Log (docs/context/buy-log.md).
await sql(`UPDATE users SET privileges = ARRAY(SELECT p FROM unnest(privileges) p WHERE p IN ('request_buying', 'log_buys', 'presell_listings', 'see_restock'))
            WHERE role = 'supplier' AND EXISTS (SELECT 1 FROM unnest(privileges) p WHERE p NOT IN ('request_buying', 'log_buys', 'presell_listings', 'see_restock'))`);
await sql(`CREATE INDEX IF NOT EXISTS users_privileges_idx ON users USING GIN (privileges)`);

// Password reset: a user asks for a reset from the sign-in screen (reset_requested_at
// stamps the request so it shows in the admin's "Check Access" queue). An admin issues
// a temp password, which sets must_change_password = true; the user is then forced to
// pick a new one on their next sign-in before they can use the app.
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_requested_at TIMESTAMPTZ`);

await sql(`
  CREATE TABLE IF NOT EXISTS login_attempts (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username   TEXT,
    ip         TEXT,
    success    BOOLEAN     NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS login_attempts_username_idx ON login_attempts (username, created_at)`);
await sql(`CREATE INDEX IF NOT EXISTS login_attempts_ip_idx       ON login_attempts (ip, created_at)`);

// Distributed mutex (single atomic SQL upsert per acquire) — serializes writes.
await sql(`
  CREATE TABLE IF NOT EXISTS locks (
    key          TEXT PRIMARY KEY,
    locked_until TIMESTAMPTZ NOT NULL
  )
`);

// App-wide settings (key/value). Currently holds `price_markup_pct` — the GI→Final
// markup percent, editable in-app by admin/superadmin (default 20 = +20%).
await sql(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      TEXT        NOT NULL,
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`INSERT INTO app_settings (key, value) VALUES ('price_markup_pct', '20') ON CONFLICT (key) DO NOTHING`);

/* ---- inventory (batches, items, history, issues) ---- */

await sql(`CREATE SEQUENCE IF NOT EXISTS batch_seq START 100001`);
await sql(`CREATE SEQUENCE IF NOT EXISTS vin_seq   START 1`); // VINs: SBM-<YYMMDD>-000001

await sql(`
  CREATE TABLE IF NOT EXISTS batches (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_code      TEXT UNIQUE NOT NULL DEFAULT ('B-' || nextval('batch_seq')),
    buyer_name      TEXT,
    supplier_name   TEXT,
    tracking_number TEXT,
    date_received   DATE,
    default_cost    NUMERIC(12,2),
    notes           TEXT,
    special_rules   TEXT,
    status          TEXT NOT NULL DEFAULT 'committed',
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    committed_at    TIMESTAMPTZ
  )
`);
// Intake type: 'receiving' (a shipment), 'rescale' (already-in-hand stock),
// 'instore' (pairs bought at a retail store — no shipment; admin/warehouse only,
// never enters the PH-team / Intelligent-Inventory flow; `origin` = store name), or
// 'existing' (old stock that predates this system — already synced to II and the
// stores, so it also bypasses PH entirely; `origin` = where it was counted from).
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS kind   TEXT NOT NULL DEFAULT 'receiving'`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS origin TEXT`);
// `batches_kind_check` IS DEFINED ONCE, AND NOT HERE — see the empty-shoe-boxes block
// further down, which is the only place that drops and re-adds it.
//
// It used to be re-added here too, with the kind list as it stood in V5
// ('receiving','rescale','instore','existing'). That statement is not a no-op on a
// database that has moved on: once a real `kind='boxes'` batch existed (empty shoe box
// orders), re-adding the OLD list aborted the whole migration with
//   check constraint "batches_kind_check" of relation "batches" is violated by some row
// — so db:setup could never finish again on prod, and every later ADD COLUMN in this
// file stopped running with it. Nothing caught it locally because a dev database with
// no boxes batch passes the check happily.
//
// A constraint that enumerates values therefore gets ONE definition, at the point where
// the newest value is added. Re-stating an old list earlier is a time bomb, not a
// belt-and-braces.

await sql(`
  CREATE TABLE IF NOT EXISTS items (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    vin         TEXT UNIQUE NOT NULL DEFAULT ('SB-' || nextval('vin_seq')),
    batch_id    BIGINT REFERENCES batches(id) ON DELETE CASCADE,
    name        TEXT,
    sku         TEXT,
    size        TEXT,
    upc         TEXT,
    image_url   TEXT,
    cost        NUMERIC(12,2),
    source      TEXT,   -- 'stockx' | 'alias' | 'kicksdb' | 'manual'
    status      TEXT NOT NULL DEFAULT 'needs_shelf',
    notes       TEXT,
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS items_batch_idx   ON items (batch_id)`);
await sql(`CREATE INDEX IF NOT EXISTS items_sku_idx     ON items (sku)`);
await sql(`CREATE INDEX IF NOT EXISTS items_created_idx ON items (created_at)`);
// UPC → our own stock (productFromOwnStockByUpc, the last link in the UPC scan chain).
// Matched without leading zeros, so the index is on the same expression.
await sql(`CREATE INDEX IF NOT EXISTS items_upc_trim_idx ON items (ltrim(upc, '0')) WHERE upc IS NOT NULL`);
await sql(`CREATE INDEX IF NOT EXISTS items_status_idx  ON items (status)`);

// V5 columns (idempotent) — receiving "With Box" + PH Team editable fields.
await sql(`ALTER TABLE items ALTER COLUMN status SET DEFAULT 'needs_shelf'`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS with_box           BOOLEAN NOT NULL DEFAULT true`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS price              NUMERIC(12,2)`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS global_indicator   NUMERIC(12,2)`);
// Which Alias pricing basis the GI came from: 'consigned' (daily-ops default) or
// 'with_you' (fallback when consigned was empty). null = manual/unknown/legacy.
// Drives the "WY" chip on the PH New-Inventory grid. See docs/context/ph-report.md.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS gi_basis           TEXT`);
// Snapshot of the Final price at the moment the shoe was listed (II turned on / a
// manual PH save while on II). A GI "Refresh prices" updates `price` but NOT this, so
// a later divergence (price <> listed_price while on II) surfaces the ⚠ "Price changed"
// drift chip on the PH grid — the live store listing is now at a stale price. See ph-report.md.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS listed_price       NUMERIC(12,2)`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS added_to_intel_inv BOOLEAN NOT NULL DEFAULT false`);
// One-time baseline for shoes already on II before `listed_price` existed (only fills
// nulls, so it never masks a drift that's already been recorded).
// MUST run after the ADD COLUMN above, not before: on an EXISTING database
// `added_to_intel_inv` is already there so either order works, which is why this went
// unnoticed — but on a FRESH one the UPDATE aborted the whole migration with
// `column "added_to_intel_inv" does not exist`, so no new environment (or CI's
// ephemeral Postgres) could be provisioned at all.
await sql(`UPDATE items SET listed_price = price WHERE added_to_intel_inv AND listed_price IS NULL AND price IS NOT NULL`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS synced_alias       BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS synced_stockx      BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS synced_shopify     BOOLEAN NOT NULL DEFAULT false`);
// "GOAT only": warehouse flags a shoe as list-to-Alias(GOAT)+Intelligent-Inventory
// only — StockX/Shopify are N/A. PH is "done" at II+Alias for these. See
// docs/context/ph-report.md.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS goat_only          BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS ph_note            TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS last_edit_by       TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS last_edit_at       TIMESTAMPTZ`);
// First PH edit (who "added" the pricing) — set once; last_edit_* tracks the most
// recent change so the grid can show "Added by" + "Last edited by".
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS first_edit_by      TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS first_edit_at      TIMESTAMPTZ`);
// Gender/age group (Men | Women | Youth | Toddler | Unisex) — from the product
// lookup (Alias gender, else derived from StockX size suffix) for store listing.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS gender             TEXT`);
// Colorway (e.g. "Black/Varsity Royal/White") — from the product lookup, used on
// the no-box box-style label alongside the UPC barcode.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS colorway           TEXT`);
// Restock pending — set when a unit is rescaled/restocked; cleared when the team
// marks it restocked (it then drops off the Rescale list into normal inventory).
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS restock_pending    BOOLEAN NOT NULL DEFAULT false`);
await sql(`CREATE INDEX IF NOT EXISTS items_restock_idx ON items (restock_pending) WHERE restock_pending`);
// In-store buys are listed to the stores MANUALLY by admin/warehouse (they skip the
// PH team / Intelligent-Inventory cascade). Separate per-store flags — NOT the PH
// synced_* columns — so the two workflows never conflate. The In-Store Listing page
// toggles these; a pair is "fully listed" when all three are true. `instore_listed_at`
// /_by record the last listing action (audit). Only meaningful for kind='instore'.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS instore_listed_alias   BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS instore_listed_stockx  BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS instore_listed_shopify BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS instore_listed_at  TIMESTAMPTZ`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS instore_listed_by  TEXT`);
// Align the VIN column default to the real format (SBM-YYMMDD-######). This
// default is only a fallback — every insert supplies a VIN — but keeping it
// consistent avoids ever minting a stray "SB-…" id. Idempotent.
await sql(`ALTER TABLE items ALTER COLUMN vin SET DEFAULT
  ('SBM-' || to_char(current_date, 'YYMMDD') || '-' || lpad(nextval('vin_seq')::text, 6, '0'))`);

await sql(`
  CREATE TABLE IF NOT EXISTS item_events (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_id     BIGINT REFERENCES items(id) ON DELETE CASCADE,
    type        TEXT NOT NULL,   -- 'scanned'|'received'|'status_change'|'issue'|'note'|'moved'|'sold'|'ph_update'
    details     JSONB,
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS item_events_item_idx ON item_events (item_id, created_at)`);

await sql(`
  CREATE TABLE IF NOT EXISTS shipment_issues (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_id       BIGINT REFERENCES batches(id) ON DELETE CASCADE,
    type           TEXT NOT NULL,
    description    TEXT,
    expected_count INT,
    received_count INT,
    created_by     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);

// Product catalog — cached shoe details keyed by UPC (the box-label barcode).
// Sourced primarily from Alias (the only API that returns a `catalog_id` plus a
// full colorway). Powers Box Labels (name/size/colorway/sku) and stores the
// Alias `catalog_id` used to fetch the Global Indicator price. One row per UPC
// (a UPC encodes a specific size); the SKU's catalog_id is shared across sizes.
await sql(`
  CREATE TABLE IF NOT EXISTS products (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    upc         TEXT UNIQUE,
    sku         TEXT,
    size        TEXT,
    name        TEXT,
    colorway    TEXT,
    gender      TEXT,
    brand       TEXT,
    image_url   TEXT,
    catalog_id  TEXT,        -- Alias product id (for pricing_insights / GI)
    source      TEXT,        -- where the details came from (alias/stockx/kicksdb)
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS products_sku_idx     ON products (sku)`);
await sql(`CREATE INDEX IF NOT EXISTS products_catalog_idx ON products (catalog_id)`);
// One catalog row per SKU when there's no box UPC (SKU-scanned products). Lets the
// SKU upsert path use a clean ON CONFLICT and blocks concurrent duplicate inserts.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS products_sku_nullupc_idx ON products (sku) WHERE upc IS NULL`);

// PH-Team edit locks (presence). One row per VIN currently being edited; a lock
// is "active" while its heartbeat is fresh (the client pings every ~10s; locks
// older than the ~30s TTL are stealable). Used to show "being edited by X" and
// to block a second editor on the same consolidated row.
await sql(`
  CREATE TABLE IF NOT EXISTS edit_locks (
    vin          TEXT PRIMARY KEY,
    holder       TEXT NOT NULL,
    holder_id    TEXT NOT NULL,
    claimed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS edit_locks_hb_idx ON edit_locks (heartbeat_at)`);

// PH-requested rescales — PH flags a SKU (sizes/qty, current price, reason) for
// the warehouse to recount/rescan. Warehouse resolves from its inbox.
await sql(`
  CREATE TABLE IF NOT EXISTS rescale_requests (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku          TEXT NOT NULL,
    name         TEXT,
    sizes        JSONB,            -- [{ size, qty }]
    price        NUMERIC(12,2),
    reason       TEXT,
    note         TEXT,
    status       TEXT NOT NULL DEFAULT 'open',  -- 'open' | 'audited' | 'cancelled'
    requested_by TEXT,
    resolved_by  TEXT,
    resolved_at  TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS rescale_requests_open_idx ON rescale_requests (status) WHERE status = 'open'`);
// Warehouse audit results: actual qty per size counted on the shelf (+ a note).
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS actual_sizes JSONB`);
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS audit_note   TEXT`);
// PH per-size listing decision after the warehouse audit: GI + Final price and the
// II/AL/SX/SH sync flags. Array of { size, global_indicator, price,
// added_to_intel_inv, synced_alias, synced_stockx, synced_shopify }.
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS listing   JSONB`);
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS listed_by TEXT`);
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS listed_at TIMESTAMPTZ`);
// PH cancelling a request they raised in error. Only the reason needs a column —
// WHO cancelled and WHEN reuse resolved_by/resolved_at ("who ended this, and when"),
// with `status` saying how it ended. The warehouse's audit_note stays theirs alone.
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS cancel_note TEXT`);
// PH correcting a request it already submitted (wrong qty, forgot a size, wrong
// reason). Only WHO and WHEN are kept, not a per-field diff: while a request is still
// `open` nobody downstream has acted on it, so the old values answer no question the
// current ones don't — but "this changed after I read it" is a real question, and the
// warehouse needs the stamp to know its screen may be stale.
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS edited_by TEXT`);
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ`);
// A re-released shoe carries several style codes. `sku` is what PH chose the warehouse
// should COUNT (one code, or all of them joined); `sku_all` keeps every code that
// matched, so narrowing to one code stays reversible on the edit form — without it,
// picking one would throw away the very list needed to pick differently later.
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS sku_all TEXT`);
// Which PAIRS a request was raised for. Written only when the request came off a New
// Inventory row (that is the only moment anything knows); a request typed on the
// standalone form names a SKU and no pairs, and stays unlinked.
//
// items.id, not vin: the primary key, so no question about sticker formats or roll
// stock can reach it. ON DELETE CASCADE on both sides — removing a pair (which HARD
// deletes the row, see inventory.md) must not strand a link pointing at nothing.
await sql(`
  CREATE TABLE IF NOT EXISTS rescale_request_items (
    request_id BIGINT NOT NULL REFERENCES rescale_requests(id) ON DELETE CASCADE,
    item_id    BIGINT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    PRIMARY KEY (request_id, item_id)
  )
`);
// The grid asks item -> request on every load, so that direction gets its own index.
await sql(`CREATE INDEX IF NOT EXISTS rescale_request_items_item_idx ON rescale_request_items (item_id)`);
// The end of the loop: `audited` used to be terminal, so the green "Audited" home badge
// counted up forever. `closed` is what the linked pairs having been dealt with looks like.
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS closed_by TEXT`);
// WHO asked, as an account — `requested_by` is only a name. Lets the requester be told on
// Telegram when the warehouse finishes the count (api/_lib/alerts.js). NULL on older rows.
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS requested_by_id BIGINT`);
await sql(`ALTER TABLE rescale_requests ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`);

// Pre-printed VIN/1ID roll stock ("VIN Project"). Blank stickers are minted and
// printed in bulk BEFORE anyone knows which shoe each will land on, so intake never
// depends on a working label printer: scan the shoe, scan the sticker, done.
//
// Its own sequence, not vin_seq: the roll series renders as SBM-R-000123, which is
// short enough to print at 0.34 mm bar width on a 1" label. Phone cameras (what the
// warehouse actually scans with) start missing below ~0.30 mm, and the dated
// 17-character VIN squeezes to 0.26 mm on the same stock.
await sql(`CREATE SEQUENCE IF NOT EXISTS vin_roll_seq START 1`); // roll VINs: SBM-R-000001
await sql(`
  CREATE TABLE IF NOT EXISTS vin_stock (
    vin              TEXT PRIMARY KEY,
    status           TEXT NOT NULL DEFAULT 'available',  -- available | assigned | void
    run_id           BIGINT,          -- which print run it came from (reprint a jammed run)
    printed_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    printed_by       TEXT,
    assigned_item_id BIGINT,          -- items.id once it's on a shoe (NOT a FK: an item
                                      -- can be deleted, and the sticker still existed)
    assigned_at      TIMESTAMPTZ,
    voided_by        TEXT,            -- a torn/lost sticker is voided, never reused
    voided_at        TIMESTAMPTZ
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS vin_stock_status_idx ON vin_stock (status)`);
await sql(`CREATE INDEX IF NOT EXISTS vin_stock_run_idx ON vin_stock (run_id, vin)`);

// Deleted stock — the archive behind "remove pairs" on Inventory / New Inventory.
// The items row is genuinely DELETED (both pages, every count and the batch totals
// have to read true after a miscount is corrected), and item_events cascades away
// with it — so the whole row AND its history are frozen into JSONB here first.
// `item_json` keeps every column, so a future column on items is never lost by an
// archive written before it existed; the promoted columns are just what the
// Deleted page searches and sorts on.
await sql(`
  CREATE TABLE IF NOT EXISTS deleted_items (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    vin         TEXT NOT NULL,
    item_id     BIGINT,           -- the original items.id (NOT a FK — the row is gone)
    sku         TEXT,
    name        TEXT,
    size        TEXT,
    status      TEXT,             -- status at the moment it was deleted
    batch_id    BIGINT,
    batch_code  TEXT,
    cost        NUMERIC(12,2),
    scanned_at  TIMESTAMPTZ,      -- the original items.created_at
    scanned_by  TEXT,
    reason      TEXT,
    item_json   JSONB NOT NULL,   -- the whole items row as it stood
    events      JSONB,            -- its full item_events history, frozen
    deleted_by  TEXT,
    deleted_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS deleted_items_sku_idx ON deleted_items (sku)`);
await sql(`CREATE INDEX IF NOT EXISTS deleted_items_vin_idx ON deleted_items (vin)`);
// A pair removed AFTER it was listed stays on PH's "Pulled after listing" list until somebody
// says it is off the platforms (ph-report.md).
await sql(`ALTER TABLE deleted_items ADD COLUMN IF NOT EXISTS delisted_at TIMESTAMPTZ`);
await sql(`ALTER TABLE deleted_items ADD COLUMN IF NOT EXISTS delisted_by TEXT`);

// A deleted BATCH and a deleted BUYING REQUEST leave a tombstone the same way a deleted
// pair does (2026-09-16): the whole row as JSON plus everything that hung off it, so the
// delete is a delete and not a silent loss of record. The pairs of a deleted batch go
// through deleteItems and land in deleted_items individually; this row is the batch
// itself. A request's snapshot never carries a card code — code_enc is stripped, only
// the last four survive, the same as the request page shows.
await sql(`
  CREATE TABLE IF NOT EXISTS deleted_batches (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_id    BIGINT,
    batch_code  TEXT,
    supplier    TEXT,
    kind        TEXT,
    po_id       BIGINT,
    unit_count  INT,
    reason      TEXT,
    batch_json  JSONB NOT NULL,
    deleted_by  TEXT,
    deleted_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`
  CREATE TABLE IF NOT EXISTS deleted_buy_carts (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_id       BIGINT,
    cart_code     TEXT,
    buyer_name    TEXT,
    status        TEXT,
    gc_total      NUMERIC(12,2),
    card_count    INT,
    reason        TEXT,
    cart_json     JSONB NOT NULL,
    deleted_by    TEXT,
    deleted_by_id BIGINT,
    deleted_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS deleted_items_when_idx ON deleted_items (deleted_at DESC)`);

// A deleted PURCHASE ORDER (2026-11-03). Deleting an order used to ERASE it — the order,
// its labels, manifest lines, resolution and comment thread all cascaded away, and twelve
// orders were gone with no trace of who raised them or who deleted them. Now the delete
// writes this row first, in the same transaction: every table under the order as whole
// rows (to_jsonb — a hand-picked subset would quietly drop columns added later), so the
// Deleted POs page can show all of it and Restore can put it back with the same ids.
// `recovered` = a row rebuilt afterwards from what survived (label PDFs, logs) for an
// order deleted BEFORE this table existed — no rows to restore, only the evidence.
await sql(`
  CREATE TABLE IF NOT EXISTS deleted_pos (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    po_id           BIGINT,           -- the original purchase_orders.id (NOT a FK — it's gone)
    po_code         TEXT NOT NULL,
    supplier_name   TEXT,
    tag_code        TEXT,
    status          TEXT,             -- the order's status when deleted
    box_count       INT,
    unit_count      INT,
    po_created_by   TEXT,
    po_created_at   TIMESTAMPTZ,
    reason          TEXT,
    po_json         JSONB,            -- the purchase_orders row (NULL on a recovered row)
    children        JSONB,            -- { po_boxes, po_lines, po_comments, po_resolutions, po_stores, presell_stock_po, presell_box_lines }
    recovered       JSONB,            -- what was found for an order deleted before this table
    deleted_by      TEXT,
    deleted_by_role TEXT,
    deleted_at      TIMESTAMPTZ,
    restored_at     TIMESTAMPTZ,
    restored_by     TEXT,
    archived_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS deleted_pos_code_idx ON deleted_pos (po_code)`);

// A LABEL removed from an order (po/label-remove) — same idea as deleted_pos, one level
// down. Until 2026-12-02 removing a label was a bare DELETE: its declared lines went with
// it (ON DELETE CASCADE) and only a note on the order said it had existed. PH removed a
// full box from PO-100142 by mistake and there was nothing to put back. Whole rows
// (to_jsonb), so Restore returns the label with the same id. No FKs: the rows are gone.
await sql(`
  CREATE TABLE IF NOT EXISTS deleted_po_boxes (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    po_id           BIGINT NOT NULL,
    po_code         TEXT,
    po_box_id       BIGINT NOT NULL,   -- the original po_boxes.id
    box_number      INT,
    tracking_number TEXT,
    line_count      INT,
    unit_count      INT,
    box_json        JSONB NOT NULL,    -- the po_boxes row
    children        JSONB,             -- { po_lines, presell_box_lines }
    deleted_by      TEXT,
    deleted_by_role TEXT,
    deleted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    restored_at     TIMESTAMPTZ,
    restored_by     TEXT
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS deleted_po_boxes_po_idx ON deleted_po_boxes (po_id)`);

// Future — profit tracking. Schema now, UI later.
await sql(`
  CREATE TABLE IF NOT EXISTS sales (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_id     BIGINT UNIQUE REFERENCES items(id) ON DELETE CASCADE,
    sale_price  NUMERIC(12,2),
    fees        NUMERIC(12,2),
    sold_at     TIMESTAMPTZ,
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);

/* ---- V6: custom suppliers, multi-box batches, listing photos ---- */

// Feature 1 — auto-saved supplier names. Seeded with the built-in list + new
// vendors; the receiving commit upserts any custom name typed by staff.
await sql(`
  CREATE TABLE IF NOT EXISTS suppliers (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       TEXT UNIQUE NOT NULL,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`
  INSERT INTO suppliers (name) VALUES
    ('Sunny'),('Nike'),('Foot Locker'),('DTLR'),('Snipes'),
    ('Champs'),('Finish Line'),('Shoe Palace'),('JD Sports')
  ON CONFLICT (name) DO NOTHING
`);

// HOW a batch came to belong to a purchase order (2026-08-28). `batches.po_id` says
// THAT it does, never how or when — and "received straight against the order" and
// "linked to it afterwards, once someone noticed" are different facts when you are
// tracing a pair. Older rows keep NULL here: unknown is reported as unknown rather than
// guessed from the link's existence.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS po_link_source TEXT`);   // 'receiving' | 'linked'
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS po_linked_at TIMESTAMPTZ`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS po_linked_by TEXT`);

// Merging two batches that are really one inbound (2026-08-28, superadmin tool). The
// losing batch is NOT deleted: a batch code is printed on labels and quoted in PO
// history, so a code that stops resolving is a dead end for whoever is holding the paper.
// It stays as an emptied row pointing at the batch that absorbed it.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS merged_into_batch_id BIGINT REFERENCES batches(id)`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS merged_by TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS batches_merged_into_idx ON batches (merged_into_batch_id)`);

// Feature 7 — a batch can be several boxes arriving over days. It stays 'open'
// while boxes trickle in, then 'committed'/'done' (auto when received==expected,
// or a manual mark-done; status is changeable anytime). batch_tag is the
// handwritten code on the shipping label (free text). expected_boxes is the
// "X OF N" printed on the label. duplicate_of flags a re-used tracking number.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS batch_tag      TEXT`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS expected_boxes INT`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS duplicate_of   BIGINT REFERENCES batches(id)`);
// Some inbounds genuinely arrive with no tracking number (hand-delivered, local
// pickup, a supplier who never sent one). `no_tracking` is staff STATING that,
// which is a different fact from `tracking_number IS NULL` — the latter is just
// an empty field, and a receiving batch can't otherwise commit without one.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS no_tracking    BOOLEAN NOT NULL DEFAULT false`);
// Where the shipment was received (src/lib/inboundSites.js) — picked on Receiving, Step 1.
// On the batch for the page that shows it, and on every pair because a multi-box batch can
// have its boxes received in different places. NULL = received before the question existed.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS inbound_site TEXT`);
await sql(`ALTER TABLE items   ADD COLUMN IF NOT EXISTS inbound_site TEXT`);
// When the pair was counted into the receiving cart (from the scanning device); the box's
// save time is created_at. Null on older pairs (receiving.md "Scan time").
await sql(`ALTER TABLE items   ADD COLUMN IF NOT EXISTS scanned_at TIMESTAMPTZ`);
// The places themselves (2026-12-15: the warehouse adds one from Receiving, like a supplier).
// The KEY is what batches.inbound_site / items.inbound_site / items.recount_site /
// recount_scans.site / recount_pending.site hold; the four first rows are the keys that were
// hard-coded in src/lib/inboundSites.js, seeded so every stored key keeps its label.
// ON CONFLICT DO NOTHING (no target): neither a taken key nor a taken label is touched.
await sql(`
  CREATE TABLE IF NOT EXISTS inbound_sites (
    key        TEXT PRIMARY KEY,
    label      TEXT NOT NULL,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS inbound_sites_label_idx ON inbound_sites (lower(label))`);
// Any warehouse account may rename a place (the key stays); the last rename is kept on the row.
await sql(`ALTER TABLE inbound_sites ADD COLUMN IF NOT EXISTS renamed_from TEXT`);
await sql(`ALTER TABLE inbound_sites ADD COLUMN IF NOT EXISTS renamed_by   TEXT`);
await sql(`ALTER TABLE inbound_sites ADD COLUMN IF NOT EXISTS renamed_at   TIMESTAMPTZ`);
await sql(`
  INSERT INTO inbound_sites (key, label) VALUES
    ('manheim', 'Manheim (Main)'),
    ('up_to_hill', 'Up to Hill'),
    ('kreadys_farm', 'Kready''s Farm'),
    ('cristines_section', 'Cristine''s Section (House)')
  ON CONFLICT DO NOTHING`);
await sql(`CREATE INDEX IF NOT EXISTS batches_tracking_idx ON batches (tracking_number)`);

// One row per physical box in a batch; each box carries its own tracking number.
await sql(`
  CREATE TABLE IF NOT EXISTS batch_boxes (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_id        BIGINT REFERENCES batches(id) ON DELETE CASCADE,
    box_number      INT,
    tracking_number TEXT,
    status          TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'received'
    received_by     TEXT,
    received_at     TIMESTAMPTZ,
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// `created_by` (who added the box) — idempotent for DBs created before it existed.
await sql(`ALTER TABLE batch_boxes ADD COLUMN IF NOT EXISTS created_by TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS batch_boxes_batch_idx    ON batch_boxes (batch_id)`);
await sql(`CREATE INDEX IF NOT EXISTS batch_boxes_tracking_idx ON batch_boxes (tracking_number)`);

// Link each unit to the box it came in (and thus that box's tracking number).
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS box_id BIGINT REFERENCES batch_boxes(id)`);
await sql(`CREATE INDEX IF NOT EXISTS items_box_idx ON items (box_id)`);

// Feature 5 — listing photos keyed by SKU (shared across same-SKU units), shot
// by warehouse during scanning. Up to 5 named angles; re-capturing an angle
// replaces it (unique per sku+angle). Defect photos are NOT here — they ride the
// per-unit item_events(type='issue') record. Files live in Cloudflare R2.
await sql(`
  CREATE TABLE IF NOT EXISTS product_photos (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku        TEXT NOT NULL,
    angle      TEXT,            -- 'side' | 'diagonal' | 'outsole' | 'top' | 'rear' | 'extra1' | 'extra2'
    url        TEXT NOT NULL,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS product_photos_sku_idx ON product_photos (sku)`);
// PH edited photos live alongside the warehouse's raw shots for the same SKU/angle:
// `source` ∈ 'warehouse' | 'ph_edited'. Display prefers ph_edited (see db.js photo_url
// subqueries). Widen the unique key from (sku,angle) → (sku,angle,source) so both can
// coexist. 'extra1'/'extra2' are PH-only extra images (viewer + download, never a
// thumbnail/angle). See docs/context/ph-report.md.
await sql(`ALTER TABLE product_photos ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'warehouse'`);
await sql(`DROP INDEX IF EXISTS product_photos_sku_angle_idx`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS product_photos_sku_angle_source_idx ON product_photos (sku, angle, source)`);

// Shelf locations — physical put-away spots. code is the scannable barcode value
// (globally unique: SITE-AREA-BAY-SHELF, e.g. MNH-WH-A2-04). shelf is NULL for
// whole-bay spots (pods). Items link via items.location_id (+ a location_code
// snapshot for fast search/print). See docs/shelf-location-system-plan.md.
await sql(`
  CREATE TABLE IF NOT EXISTS locations (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code       TEXT UNIQUE NOT NULL,
    warehouse  TEXT NOT NULL,
    area       TEXT,
    bay        TEXT NOT NULL,
    shelf      INT,
    label      TEXT,
    active     BOOLEAN NOT NULL DEFAULT true,
    sort_order INT,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS locations_warehouse_idx ON locations (warehouse, sort_order)`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS location_id   BIGINT REFERENCES locations(id)`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS location_code TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS items_location_idx ON items (location_id)`);

/* ---- Purchase Orders: supplier scan-out → reconciled receiving (Phase 0) ----
   The order is created by the PH team (the "Form / Batch"), the supplier fills its
   contents by scanning, and a receiving `batch` later links back via `batches.po_id`
   to reconcile expected-vs-actual. Full design: docs/context/purchase-orders.md.
   NOTE: the supplier scan-out writes ONLY these tables — it must never run the
   receiving commit path (which mints VINs + inserts `items` = phantom stock). */
await sql(`CREATE SEQUENCE IF NOT EXISTS po_seq START 100001`); // PO codes: PO-100001…

// The order shell. `supplier_user_id` = the supplier account that fills it (nullable
// until assigned). `expected_boxes` = how many shipping labels PH said the batch has.
await sql(`
  CREATE TABLE IF NOT EXISTS purchase_orders (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    po_code           TEXT UNIQUE NOT NULL DEFAULT ('PO-' || nextval('po_seq')),
    supplier_name     TEXT NOT NULL,
    supplier_user_id  BIGINT REFERENCES users(id),
    status            TEXT NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','shipped','receiving','reconciled','closed')),
    tag_code          TEXT,                 -- Tag/Code Name from the PH form
    date_of_purchase  DATE,
    expected_boxes    INT,                  -- number of shipping labels in this batch
    notes             TEXT,
    created_by        TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    shipped_at        TIMESTAMPTZ,          -- set when ALL labels are shipped
    received_batch_id BIGINT REFERENCES batches(id),
    reconciled_at     TIMESTAMPTZ,
    reconciliation    JSONB                 -- expected-vs-received snapshot at reconcile time
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS purchase_orders_supplier_idx ON purchase_orders (supplier_user_id)`);
await sql(`CREATE INDEX IF NOT EXISTS purchase_orders_status_idx   ON purchase_orders (status)`);

// One row per shipping label (outbound mirror of batch_boxes). PH pre-assigns the
// real courier `tracking_number` per label; `carrier`/`tracking_status`/`last_checkpoint`
// are filled by the tracking aggregator (17TRACK) in a later phase. The PO flips to
// 'shipped' only once every label here is shipped.
await sql(`
  CREATE TABLE IF NOT EXISTS po_boxes (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    po_id           BIGINT REFERENCES purchase_orders(id) ON DELETE CASCADE,
    box_number      INT,
    tracking_number TEXT,
    carrier         TEXT,                   -- auto-detected by the tracking aggregator
    -- 'pending' (filling) → 'packed' (reviewed & closed, ready to ship) → 'shipped'
    -- → 'pre_transit' (label made, still with supplier) → 'in_transit' / 'delivered'
    -- (from tracking). Editing (scan) only while 'pending'.
    status          TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','packed','pre_transit','shipped','in_transit','delivered')),
    tracking_status TEXT,                   -- raw status from the aggregator
    last_checkpoint TEXT,
    checked_at      TIMESTAMPTZ,
    packed_at       TIMESTAMPTZ,
    shipped_at      TIMESTAMPTZ,
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS po_boxes_po_idx       ON po_boxes (po_id)`);
await sql(`CREATE INDEX IF NOT EXISTS po_boxes_tracking_idx ON po_boxes (tracking_number)`);
// Existing DBs: add the 'packed' review state + packed_at (the inline CHECK/columns
// above only apply to a fresh table). The CHECK gets Postgres's default name.
// The courier's labels PDF, kept in R2 so the supplier can print the label for the box
// they're packing instead of hunting for the email it came in. Stored ONCE per order,
// exactly as uploaded; `label_page` records which page of it belongs to each label, so a
// per-box download is a page extraction rather than N stored files. Removed from R2 when
// the order is archived — by then every box has landed and the label is spent.
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_key         TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_name        TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_pages       INT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_uploaded_at TIMESTAMPTZ`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_uploaded_by TEXT`);
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS label_page INT`);
// A label's pages RUN UNTIL THE NEXT LABEL. The sheets bought from UPS CampusShip put a
// packing slip after every label, and that slip belongs in that box — so a per-box
// download is a range (label + its slip), not a single page.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS label_page_end INT`);
// MANY labels PDFs per order (2026-11-12). Labels arrive in parts — a supplier asks for 30
// and wants 7 first — and the one-file-per-order shape above made the second upload
// REPLACE the first, so the first 7 stopped printing. Each upload is now its own row and a
// label points at the file it lives in (`po_boxes.label_file_id`) plus its page range.
// `page_map` keeps the file's own tracking → page read, so deleting the file a label was
// mapped to can fall back to an older file that also carries it. The purchase_orders
// `labels_*` columns above are the legacy single file: copied in here (idempotently, by
// key) and still read by the app until they're cleared.
await sql(`
  CREATE TABLE IF NOT EXISTS po_label_files (
    id          BIGSERIAL PRIMARY KEY,
    po_id       BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    key         TEXT NOT NULL UNIQUE,
    name        TEXT,
    pages       INT,
    page_map    JSONB NOT NULL DEFAULT '[]'::jsonb,
    uploaded_by TEXT,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS po_label_files_po_idx ON po_label_files (po_id, id)`);
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS label_file_id BIGINT REFERENCES po_label_files(id) ON DELETE SET NULL`);
// The legacy single file → one po_label_files row, and every label that had a page in it
// points at that row. Safe to re-run: a key already copied is skipped, and only labels
// with a page but no file yet are touched.
await sql(`
  INSERT INTO po_label_files (po_id, key, name, pages, uploaded_by, uploaded_at)
  SELECT p.id, p.labels_key, p.labels_name, p.labels_pages, p.labels_uploaded_by, coalesce(p.labels_uploaded_at, p.created_at, now())
    FROM purchase_orders p
   WHERE p.labels_key IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM po_label_files f WHERE f.key = p.labels_key)
  ON CONFLICT (key) DO NOTHING
`);
await sql(`
  UPDATE po_boxes b SET label_file_id = f.id
    FROM purchase_orders p JOIN po_label_files f ON f.key = p.labels_key
   WHERE b.po_id = p.id AND f.po_id = p.id AND b.label_page IS NOT NULL AND b.label_file_id IS NULL
`);
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ`);
// The 17TRACK carrier code (chosen in the New Batch form / auto-detected from the labels
// PDF) — passed to 17TRACK's register/gettrackinfo so it pulls status from the right
// carrier. `carrier` (above) stays the display name the aggregator returns.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS carrier_key INT`);
// Full checkpoint history (newest first) from the tracking aggregator, for the milestone
// timeline UI: [{ time, description, location, stage }].
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS tracking_events JSONB`);
// 17TRACK's `latest_status` carries { status, sub_status, sub_status_descr }. `status` is
// the coarse stage already mapped onto po_boxes.status and it's too blunt to act on —
// "Exception" doesn't say whether customs is holding the parcel or it's been sent back.
// Stored raw (e.g. Exception_Returning); src/lib/trackstatus.js turns it into words.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS tracking_sub_status TEXT`);
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS tracking_sub_status_descr TEXT`);
await sql(`ALTER TABLE po_boxes DROP CONSTRAINT IF EXISTS po_boxes_status_check`);
await sql(`ALTER TABLE po_boxes ADD CONSTRAINT po_boxes_status_check CHECK (status IN ('pending','packed','pre_transit','shipped','in_transit','delivered'))`);


// The "what the supplier says he shipped" lines — one per SKU+size PER LABEL, so the
// same SKU+size can appear under different labels. Re-scanning a SKU/size increments
// qty_expected (mirrors receiving's per-size auto-increment).
await sql(`
  CREATE TABLE IF NOT EXISTS po_lines (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    po_id         BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    po_box_id     BIGINT NOT NULL REFERENCES po_boxes(id) ON DELETE CASCADE,
    sku           TEXT,
    size          TEXT,
    name          TEXT,
    upc           TEXT,
    colorway      TEXT,
    gender        TEXT,
    qty_expected  INT NOT NULL DEFAULT 0,
    unit_cost     NUMERIC(12,2),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS po_lines_po_idx ON po_lines (po_id)`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_lines_box_sku_size_idx ON po_lines (po_box_id, sku, size)`);

// On-behalf manifest entry: when a supplier doesn't scan out themselves, PH (or admin)
// can type their manifest for them. entered_by = the staff user who entered/last edited
// the line (NULL when the supplier scanned it themselves); entered_on_behalf flags a
// staff-entered line — the supplier sees a generic "<business> Staff" attribution while
// warehouse/PH see the real person (docs/context/purchase-orders.md).
// What the supplier paid, per pair, on the line it was paid for. A po_line is one
// SKU+SIZE, so both of these are per size: the same shoe can cost (and be tipped)
// differently in a 9 than in an 11. `unit_cost` already existed; `tip` is the money paid
// on top to get that pair — kept as its own column rather than folded into the cost so
// the two stay separately reportable.
await sql(`ALTER TABLE po_lines ADD COLUMN IF NOT EXISTS tip NUMERIC(12,2)`);
await sql(`ALTER TABLE po_lines ADD COLUMN IF NOT EXISTS entered_by BIGINT REFERENCES users(id)`);
await sql(`ALTER TABLE po_lines ADD COLUMN IF NOT EXISTS entered_on_behalf BOOLEAN NOT NULL DEFAULT FALSE`);

// Supplier-facing business name for the on-behalf attribution ("<name>'s Staff").
// Configurable via app_settings; falls back to 'Stickballman12 LLC' in code when unset.
await sql(`
  INSERT INTO app_settings (key, value, updated_at)
  VALUES ('business_display_name', 'Stickballman12 LLC', now())
  ON CONFLICT (key) DO NOTHING
`);

// Where a manifest lives. THREE scopes, not two:
//   'box'        the supplier declares per label — po_lines carry a po_box_id.
//   'po'         Path C: the supplier gave ONE list for the whole purchase and there is
//                no per-box breakdown at all. PH enters it against the PO itself
//                (po_lines with po_box_id NULL) and reconciliation counts it order-wide
//                instead of per shipped label.
//   'order+box'  BOTH lists, meaning different things (2026-09-11). A buying request's
//                RECEIPT is written onto the order when it is raised, so we know what we
//                are owed before a box is filled; the buyer then packs, and each box
//                carries its own list saying which carton a pair is in. `expected` comes
//                from the order level; the box lists locate a shortage and print the
//                sheet that travels inside the carton.
// Receiving is per box in every scope. See docs/context/purchase-orders.md.
await sql(`ALTER TABLE po_lines ALTER COLUMN po_box_id DROP NOT NULL`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS manifest_scope TEXT NOT NULL DEFAULT 'box'`);
await sql(`ALTER TABLE purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_manifest_scope_check`);
await sql(`ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_manifest_scope_check CHECK (manifest_scope IN ('box','po','order+box'))`);
// Order-scoped lines have no box, so the per-label unique index doesn't cover them —
// this partial index keeps one line per (PO, sku, size) for the whole-order manifest.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_lines_po_sku_size_idx ON po_lines (po_id, sku, size) WHERE po_box_id IS NULL`);

// Reconciliation note — the "why" behind a PO's outcome (what the supplier said about a
// shortage, what was credited, why it was closed out). One editable note per PO, written by
// warehouse/PH and shown READ-ONLY to the supplier, so it doubles as the message to them.
// `_by` stores the staff display name for the internal byline; the supplier's endpoints strip
// it and show a generic "From <business>" instead (they never see individual staff names).
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS reconcile_note TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS reconcile_note_by TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS reconcile_note_at TIMESTAMPTZ`);

/* ---- Discrepancy resolution -------------------------------------------------
   What happens AFTER an order comes up short: chase the supplier, agree a refund or a
   reship, wait for it to land. Two shapes on purpose —
   • po_resolutions is STATE: four known steps, so fixed columns and one row per order.
     Keeps "how many refunds are outstanding" a single indexed query with no join.
   • po_comments is a LOG: append-only, never read by a list screen.
   Folding the checklist into the log would turn every "is step 3 done?" into a scan. */
await sql(`
  CREATE TABLE IF NOT EXISTS po_resolutions (
    po_id           BIGINT PRIMARY KEY REFERENCES purchase_orders(id) ON DELETE CASCADE,
    outcome         TEXT,
    contacted_by    TEXT,
    contacted_at    TIMESTAMPTZ,
    outcome_by      TEXT,
    outcome_at      TIMESTAMPTZ,
    ref_value       TEXT,
    ref_amount      NUMERIC(12,2),
    ref_box_id      BIGINT REFERENCES po_boxes(id),
    ref_by          TEXT,
    ref_at          TIMESTAMPTZ,
    settled_amount  NUMERIC(12,2),
    settled_by      TEXT,
    settled_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`ALTER TABLE po_resolutions DROP CONSTRAINT IF EXISTS po_resolutions_outcome_check`);
await sql(`ALTER TABLE po_resolutions ADD CONSTRAINT po_resolutions_outcome_check
           CHECK (outcome IS NULL OR outcome IN ('refund','replacement','writeoff'))`);

// `audience` from day one, defaulting to internal: showing selected entries to the
// supplier later is then a flag on a row, not a migration. Author name is denormalised
// so the thread renders without joining users.
await sql(`
  CREATE TABLE IF NOT EXISTS po_comments (
    id          BIGSERIAL PRIMARY KEY,
    po_id       BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL DEFAULT 'note',
    audience    TEXT NOT NULL DEFAULT 'internal',
    body        TEXT NOT NULL,
    author_id   BIGINT,
    author_name TEXT,
    author_role TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS po_comments_po_idx ON po_comments (po_id, created_at DESC)`);

// Denormalised onto the PO so list screens and badges stay single-table — no join to
// po_resolutions or po_comments just to draw a chip. Written by the same endpoints that
// write the real rows, in the same request; never recomputed on read.
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS resolution_state TEXT NOT NULL DEFAULT 'none'`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS comment_count INT NOT NULL DEFAULT 0`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS last_comment_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS purchase_orders_resolution_idx
           ON purchase_orders (resolution_state) WHERE resolution_state <> 'none'`);

// A reship arrives on the ORIGINAL order as its own label. It carries no po_lines —
// those units were already declared and already counted short, so declaring them again
// would double the expected count and make chasing a shortage look like a bigger one.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'original'`);
// WHEN it is expected, which is a different question from where it is.
//
// The inbound feed could say a parcel was "in transit" and never say whether that meant
// today or next Thursday — so "what should the warehouse expect this morning" could only
// be answered by opening each order and reading checkpoints. 17TRACK already sends an
// estimated delivery window in the webhook payload we receive; we simply were not
// reading it, so this costs no extra call and no quota.
//
// A WINDOW, not a day: carriers quote "Tue–Thu" as often as a date, and collapsing that
// to its first day would put a parcel on the floor's list two days before anyone should
// expect it. DATE columns, compared against the EST day like every other date here.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS eta_from DATE`);
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS eta_to DATE`);
// Whose estimate it is. The carrier's own beats 17TRACK's inference, and a screen that
// tells the floor to expect twelve boxes should be able to say where the date came from.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS eta_source TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS po_boxes_eta_idx ON po_boxes (eta_from) WHERE eta_from IS NOT NULL`);


// Link the received receiving-batch back to its PO (set on scan-in). Reconciliation
// joins po_lines (expected) against items under this batch (actual), by (sku, size).
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS po_id BIGINT REFERENCES purchase_orders(id)`);
await sql(`CREATE INDEX IF NOT EXISTS batches_po_idx ON batches (po_id)`);

// We don't only buy shoes. A shoe arrives with a crushed box, or with no box at all, so
// the same suppliers ship us EMPTY SHOE BOXES to swap in — ordered, manifested, tracked
// and reconciled exactly like a shipment of pairs. `order_kind` says which an order is;
// everything downstream of it (the manifest form, the chips, the printed sheets) reads
// this one column. Defaults to 'shoes' so every order raised before this stays what it was.
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS order_kind TEXT NOT NULL DEFAULT 'shoes'`);
await sql(`ALTER TABLE purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_order_kind_check`);
await sql(`ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_order_kind_check CHECK (order_kind IN ('shoes','boxes'))`);

// An empty box is identified by THREE things: the shoe it belongs to (SKU + name), the
// SIZE it was made for, and how big the carton is. A real empty shoe box is size-specific
// — the label on it carries the SKU, the size and the UPC — so a size 9 Panda box and a
// size 10 Panda box are two different things to order even where the carton measures the
// same. `dimensions` is the extra fact a box carries that a pair doesn't; it is not a
// replacement for the size.
await sql(`ALTER TABLE po_lines ADD COLUMN IF NOT EXISTS dimensions TEXT`);

/* ---- Store orders (docs/store-orders-plan.md) ----
   One supplier buys from many stores of one retailer, and each store ships its own boxes.
   The order's list is split by store, each label says which store ships it, and the audit
   compares declared vs received vs what the card was charged, store by store.
   Declared HERE, before the po_lines index block below, because that block will key the
   whole-order lines on po_store_id (a fresh database runs this file top to bottom). */
await sql(`
  CREATE TABLE IF NOT EXISTS po_stores (
    id              BIGSERIAL PRIMARY KEY,
    po_id           BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    position        INT NOT NULL DEFAULT 0,
    credit_agreed   NUMERIC(12,2),   -- what the supplier agreed to credit for THIS store's shortfall
    credit_received NUMERIC(12,2),
    credit_note     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// A table UNIQUE can't hold an expression; the name is matched case-insensitively.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_stores_po_name_idx ON po_stores (po_id, lower(name))`);
// What the card was ACTUALLY charged, from the statement — many per store (split charges,
// a later credit is a negative amount). CASCADE in the database so deleting an order can't
// trip over it; the API refuses to remove a store or an order that holds money evidence.
await sql(`
  CREATE TABLE IF NOT EXISTS po_store_charges (
    id           BIGSERIAL PRIMARY KEY,
    po_store_id  BIGINT NOT NULL REFERENCES po_stores(id) ON DELETE CASCADE,
    amount       NUMERIC(12,2) NOT NULL,
    charged_on   DATE,            -- the statement date (EST civil date)
    card_last4   TEXT,
    note         TEXT,
    entered_by   TEXT,
    entered_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS po_store_charges_store_idx ON po_store_charges (po_store_id)`);
await sql(`ALTER TABLE po_lines ADD COLUMN IF NOT EXISTS po_store_id BIGINT REFERENCES po_stores(id) ON DELETE CASCADE`);
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS po_store_id BIGINT REFERENCES po_stores(id) ON DELETE SET NULL`);
// NULL = a label we bought; 'store' = the store shipped on its own label and we typed its number.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS tracking_source TEXT`);
// The label a received box was received AGAINST. Until now the tracking string was the only
// link (and it is optional and editable at receiving); the receiving screen already knows
// the label it opened the box from.
await sql(`ALTER TABLE batch_boxes ADD COLUMN IF NOT EXISTS po_box_id BIGINT REFERENCES po_boxes(id) ON DELETE SET NULL`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS by_store BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS list_confirmed_at TIMESTAMPTZ`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS list_confirmed_by TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS invoice_checked_at TIMESTAMPTZ`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS invoice_checked_by TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS landed_override_at TIMESTAMPTZ`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS landed_override_by TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS landed_override_note TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS audited_at TIMESTAMPTZ`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS audited_by TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS audit_note TEXT`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS audit_snapshot JSONB`);
// The same shoe and size from two stores is two lines. Added on its own first: the existing
// whole-order index below still covers every line until the store-order code ships with its
// replacement (old code's ON CONFLICT can't infer a stricter index — plan §6).
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_lines_po_store_sku_size_idx
           ON po_lines (po_store_id, sku, size)
           WHERE po_box_id IS NULL AND dimensions IS NULL AND po_store_id IS NOT NULL`);

// Which line is "the same line" now depends on the kind of order, so the two kinds get a
// partial index each and stop overlapping. `dimensions IS NULL` is the shoe half — every
// row that existed before empty-box orders is in it, so adding the predicate changes
// nothing about what was already enforced.
await sql(`DROP INDEX IF EXISTS po_lines_box_sku_size_idx`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_lines_box_sku_size_idx
           ON po_lines (po_box_id, sku, size)
           WHERE dimensions IS NULL`);
// Store orders: a whole-order line that belongs to a STORE is keyed by its store
// (po_lines_po_store_sku_size_idx, above), so the same shoe and size from two stores is two
// lines. This index keeps covering only the lines with no store. Same name on purpose — the
// CREATE ... IF NOT EXISTS near the top of this file recreates it under this name on every
// run — and DROP + CREATE are ONE statement string, which Postgres runs as one implicit
// transaction, so an ON CONFLICT in flight never finds no index at all. Code that writes
// these lines must name the full predicate (`AND po_store_id IS NULL`): it still infers the
// older, broader index on a database this hasn't run on yet; the reverse isn't true.
await sql(`DROP INDEX IF EXISTS po_lines_po_sku_size_idx;
           CREATE UNIQUE INDEX IF NOT EXISTS po_lines_po_sku_size_idx
           ON po_lines (po_id, sku, size)
           WHERE po_box_id IS NULL AND dimensions IS NULL AND po_store_id IS NULL`);
// The box half. Re-declaring the same shoe, size AND carton under one label increments
// its qty; a different size, or the same size in a different carton, is its own row.
//
// DROP first, deliberately. An earlier cut of this keyed box lines on (sku, dimensions)
// with no size, and `CREATE UNIQUE INDEX IF NOT EXISTS` will happily leave a same-named
// index with the WRONG columns in place — which then fails at run time as
// "no unique or exclusion constraint matching the ON CONFLICT specification", because
// ON CONFLICT infers a partial index by its exact columns AND predicate. Any environment
// that ran that earlier version has to be corrected, and a no-op DROP costs nothing on
// one that didn't.
await sql(`DROP INDEX IF EXISTS po_lines_box_sku_dim_idx`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_lines_box_sku_dim_idx
           ON po_lines (po_box_id, sku, size, dimensions)
           WHERE po_box_id IS NOT NULL AND dimensions IS NOT NULL`);
await sql(`DROP INDEX IF EXISTS po_lines_po_sku_dim_idx`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS po_lines_po_sku_dim_idx
           ON po_lines (po_id, sku, size, dimensions)
           WHERE po_box_id IS NULL AND dimensions IS NOT NULL`);


/* ---- Pre-sell shipments ----
   Some inbounds are sold before they land. Those units must NOT be listed to II or the
   stores — they are already spoken for — so they sit out of the PH listing world until
   somebody has said which of them the orders actually cover. What is left over is then
   released for listing through the normal rescale worklist.

   A boolean, not a `batches.kind`: kind is identity and never changes, whereas this
   state is meant to END. A pre-sell unit becomes ordinary stock the moment it is
   released, and it has to flow into PH exactly like anything else afterwards.
   See docs/context/pre-sell.md. */
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS pre_sell BOOLEAN NOT NULL DEFAULT false`);
/* HOW MUCH of the shipment was sold before it landed: 'all' or 'some' ('some' = the
   warehouse marks which shoes while scanning). NULL on every batch that isn't pre-sell,
   and on the ones received before this was asked — which are all 'all' by construction,
   since that was the only thing the old checkbox could mean.

   It exists because `pre_sell` alone cannot answer the question the BOX-COMMIT asks.
   `batches.pre_sell` means "this shipment was a pre-sell one", which stays true when
   only one shoe in it is spoken for — so a multi-box batch would go on stamping
   pre_sell onto every pair in boxes 2..9 after the warehouse had carefully marked one
   shoe in box 1. That is the bug this column closes (docs/context/pre-sell.md). */
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS pre_sell_scope TEXT`);
await sql(`ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_pre_sell_scope_check`);
await sql(`ALTER TABLE batches ADD CONSTRAINT batches_pre_sell_scope_check CHECK (pre_sell_scope IN ('all','some'))`);
/* "Did this package come with a manifest?" — asked on Step 1 of every receive
   (2026-09-15). NULL = never asked (batches from before, rescale, in-store, existing).
   false = received blind, which flags the batch for an AUDIT: somebody confirms, against
   the tracking number's order or the supplier, that everything expected arrived. The
   audit is signed off on the Batch page and stays on the row. docs/context/receiving.md */
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS manifest_received BOOLEAN`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS audited_at TIMESTAMPTZ`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS audited_by TEXT`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS audit_note TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS batches_audit_pending_idx ON batches (id) WHERE manifest_received = false AND audited_at IS NULL`);
/* "Take it" (2026-12-05): one person claims an audit before working it, so two people
   never work the same one. Held until they release it, an admin releases it, or (batches)
   the audit is signed. `_key` is the account (`actorKey`: user id, or env:<login>), the
   name is what the row shows. Same three columns on buy_carts, below. */
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS audit_taken_by TEXT`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS audit_taken_by_key TEXT`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS audit_taken_at TIMESTAMPTZ`);
// Inherited from the batch at intake, then cleared per unit on release. Per ITEM rather
// than read off the batch every time, because release is per unit: half a shipment can be
// spoken for and the other half listed, and the batch is one row.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS pre_sell BOOLEAN NOT NULL DEFAULT false`);
await sql(`CREATE INDEX IF NOT EXISTS items_pre_sell_idx ON items (batch_id, sku, size) WHERE pre_sell`);
/* WHEN the unit stopped being pre-sell. A freed pair goes onto PH's New Inventory, and
   that list is filtered by date — so a pair freed today off a shipment received three
   weeks ago would land outside the window PH is looking at and be seen by nobody. It is
   therefore dated on that list by the day it was FREED, which is the day it became PH's
   work. Exactly the reading the Rescale tab already takes of its `rescaled` event.
   NULL for everything that was never held. */
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS presell_freed_at TIMESTAMPTZ`);
/* A pre-sell pair received with NO 1ID on it (2026-12-01): somebody's order that leaves
   again, so nothing is stuck on it and no label is printed. Its VIN is a system number
   only. It must get a 1ID before it can be freed for listing (pre-sell.md). */
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS no_sticker BOOLEAN NOT NULL DEFAULT false`);

/* ---- Waitlist (2026-10-09, docs/context/waitlist.md) ----
   A pair the market is under water on right now — one cheap ask dragged the price below
   what we paid — is held OUT of PH's listing for a while (a month by default) so the
   market can correct before we list into it. `waitlist_until` IS the hold: while it is
   in the future the pair sits on New Inventory's Waitlist tab and nowhere else PH works;
   the moment it passes the pair is back on the to-list rows by itself — nothing has to
   run for the release to happen. `waitlist_alerted_at` is only the Telegram heads-up
   ("back from the waitlist") having gone, so it goes once. A release by hand sets
   `waitlist_until` to now(), keeping who held it and why for the CSV and the history. */
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS waitlist_until TIMESTAMPTZ`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS waitlisted_at TIMESTAMPTZ`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS waitlisted_by TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS waitlist_note TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS waitlist_alerted_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS items_waitlist_idx ON items (waitlist_until) WHERE waitlist_until IS NOT NULL`);

/* ---- Supplier-raised orders: the manifest comes BEFORE the labels ----
   The original flow was labels-first: PH bought courier labels, raised the order around
   their tracking numbers, and the supplier filled each one. That inverted — we now want
   the supplier's manifest BEFORE we pay for labels, so the supplier raises the order,
   declares the boxes and what is in them, and then ASKS for labels. PH uploads the sheet
   afterwards and the tracking numbers are assigned onto boxes that already exist.
   Both directions stay supported. See docs/context/purchase-orders.md. */

// Who raised it. 'ph' is the original flow and the default, so every order that existed
// before this stays what it was.
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS raised_by TEXT NOT NULL DEFAULT 'ph'`);
await sql(`ALTER TABLE purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_raised_by_check`);
await sql(`ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_raised_by_check CHECK (raised_by IN ('ph','supplier'))`);

// "I have packed these boxes — send me labels." The handoff back to PH, and the thing
// their queue is keyed on. Cleared when labels are assigned, so an order can go round
// again if the supplier adds another box afterwards.
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_requested_at TIMESTAMPTZ`);
await sql(`ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS labels_requested_by TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS purchase_orders_labels_requested_idx
           ON purchase_orders (labels_requested_at) WHERE labels_requested_at IS NOT NULL`);

/* ---- Empty shoe boxes: the warehouse side ----
   A carton of empty boxes is received, shelved, found and used exactly like a pair —
   same `items` rows, same VINs, same history — because that is what makes the whole
   existing app work on them for free. What it is NOT is stock to sell: `kind='boxes'`
   joins PH_EXCLUDED_KINDS, so an empty box never reaches the PH team, a price, or a
   store. See docs/empty-boxes-warehouse-plan.md. */
await sql(`ALTER TABLE batches DROP CONSTRAINT IF EXISTS batches_kind_check`);
await sql(`ALTER TABLE batches ADD CONSTRAINT batches_kind_check
           CHECK (kind IN ('receiving','rescale','instore','existing','boxes'))`);

// How big the carton is. `items.size` already holds the SHOE SIZE the box was made for —
// that is what reconciliation groups on and what the warehouse searches by — so this is
// the extra fact, in the same canonical shape as po_lines.dimensions so the two compare
// as one string.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS dimensions TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS items_dimensions_idx ON items (sku, size, dimensions)
           WHERE dimensions IS NOT NULL`);

// Which shoe a box was eventually put on. NULL = still on the shelf. Both rows carry the
// link, so "what happened to the 40 boxes we bought" has an answer that isn't a guess.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS used_on_item_id BIGINT REFERENCES items(id)`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS used_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS items_used_on_idx ON items (used_on_item_id)
           WHERE used_on_item_id IS NOT NULL`);

/* ---- Payout Calculator: supplier presets ---- */
// A "supplier" here is the person who buys the pair at retail for us — Andrew,
// Esteban, Chris — and each one comes with a fixed cost stack: what they charge as a
// tip, what the box swap + labour ships for, the sales tax where they shop, and the
// gift-card discount they buy with. Retyping those four numbers for every pair, in a
// store aisle, on a phone, is how a wrong number ends up in a buy call.
//
// SHARED, not per device (unlike prefs.payoutRates): a supplier's tip fee is a fact
// about the supplier, so the buyer on the floor and the person checking the maths
// afterwards must see the same one. Edited in-app from the calculator.
//
// Every rate is stored, not just the four on the brief: applying a preset replaces the
// WHOLE cost stack, and a preset that left store/promo/cashback alone would quietly
// carry the last store trip's discount into the next supplier's numbers.
await sql(`
  CREATE TABLE IF NOT EXISTS payout_presets (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name         TEXT          NOT NULL,
    tip_amt      NUMERIC(12,2) NOT NULL DEFAULT 0,
    shipping_amt NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_pct      NUMERIC(6,3)  NOT NULL DEFAULT 0,
    gift_pct     NUMERIC(6,3)  NOT NULL DEFAULT 0,
    store_pct    NUMERIC(6,3)  NOT NULL DEFAULT 0,
    promo_pct    NUMERIC(6,3)  NOT NULL DEFAULT 0,
    cashback_pct NUMERIC(6,3)  NOT NULL DEFAULT 0,
    note         TEXT,
    created_by   TEXT,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_by   TEXT,
    updated_at   TIMESTAMPTZ   NOT NULL DEFAULT now()
  )
`);
// Case-insensitive, so "andrew" can't become a second Andrew with different fees.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS payout_presets_name_idx ON payout_presets (lower(btrim(name)))`);
// Which supplier ACCOUNT this stack belongs to (2026-08-26). A supplier signing in
// gets the Payout Calculator with only their own preset on it, so the link has to be
// an explicit id set by staff — matching on the preset's free-text name would break
// silently the first time either side is renamed, and the failure mode is one
// supplier reading another's cost stack. NULL = a preset with no account attached
// (staff-only, which is every preset until someone links one).
await sql(`ALTER TABLE payout_presets ADD COLUMN IF NOT EXISTS supplier_user_id BIGINT REFERENCES users(id)`);
await sql(`CREATE INDEX IF NOT EXISTS payout_presets_supplier_idx ON payout_presets (supplier_user_id)`);
// Which RECEIVING supplier (the `suppliers` dropdown, i.e. batches.supplier_name) buys at
// this stack (2026-09-29). A shipment received WITHOUT a PO has no supplier account to key
// on, only the name picked at receiving — so staff link the two once in the preset
// manager. A PO shipment still resolves through supplier_user_id first. Picked from the
// real dropdown list rather than typed, and compared case-insensitively.
await sql(`ALTER TABLE payout_presets ADD COLUMN IF NOT EXISTS supplier_name TEXT`);
// The SHELF price a pair was bought at, per pair (2026-09-29). Suppliers now declare the
// shelf price on the PO manifest (po_lines.unit_cost, relabelled "Shelf price ea"), and
// receiving runs it through the supplier's preset stack (tax, gift card, shipping, tip)
// into items.cost — the landed cost everything else reads. Kept beside it so the
// landed number can always be traced back to what was on the sticker.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS shelf_price NUMERIC(12,2)`);
// The market, remembered (2026-10-01). Every Alias/StockX lowest ask api/payout/batch.js
// fetches is written here, so the New Inventory "best platform" chip can read what anyone
// last priced instead of spending one StockX call per size on every page load. A price is
// a statement about a moment — readers ask for rows younger than a few hours, never
// "whatever is there". Keyed by basis: consigned and with-you Alias asks differ.
await sql(`
  CREATE TABLE IF NOT EXISTS platform_quotes (
    sku            TEXT NOT NULL,
    size           TEXT NOT NULL,
    consigned      BOOLEAN NOT NULL,
    alias_ask      NUMERIC(12,2),
    stockx_ask     NUMERIC(12,2),
    stockx_inexact BOOLEAN NOT NULL DEFAULT false,
    fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (sku, size, consigned)
  )`);

// Payout at receiving (docs/context/inbound-payout.md). One row per received pair: what the
// market said on the day it was scanned in — PH's Alias listing price (the pricing hierarchy)
// and the StockX lowest ask. The payouts, the profit against the pair's cost and the Buy /
// Watch / Pass grade are WORKED OUT ON READ from these two prices, so a cost filled in a
// week later grades the pair at once with nothing to re-run. Written by
// api/_lib/payout-snapshot-worker.js, never by a screen.
//   status: 'priced' = both platforms answered (an empty ask is an answer);
//           'retry'  = a lookup failed, tried again up to 3 times;
//           'failed' = gave up — the row says so rather than reading as "no market".
await sql(`
  CREATE TABLE IF NOT EXISTS item_payout_snapshots (
    item_id        BIGINT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    sku            TEXT NOT NULL,
    size           TEXT NOT NULL,
    alias_price    NUMERIC(12,2),
    alias_basis    TEXT,
    stockx_ask     NUMERIC(12,2),
    stockx_inexact BOOLEAN NOT NULL DEFAULT false,
    status         TEXT NOT NULL DEFAULT 'priced' CHECK (status IN ('priced', 'retry', 'failed')),
    attempts       INT NOT NULL DEFAULT 1,
    note           TEXT,
    priced_at      TIMESTAMPTZ,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS item_payout_snapshots_retry_idx ON item_payout_snapshots (status) WHERE status = 'retry'`);

// Seed the known suppliers — but ONLY into an empty table, never ON CONFLICT DO
// NOTHING. db:setup runs on every deploy, and a preset someone deliberately deleted
// must stay deleted rather than reappearing on the next push.
{
  const { rows: [{ n }] } = await sql(`SELECT count(*)::int AS n FROM payout_presets`);
  if (n === 0) {
    // tip · shipping (incl. box swap fee + labour) · sales tax · gift-card discount.
    // Council shops somewhere with no sales tax — that 0 is a fact, not a blank.
    await sql(`
      INSERT INTO payout_presets (name, tip_amt, shipping_amt, tax_pct, gift_pct, note) VALUES
        ('Andrew',  5.00, 8.25, 8.25, 8, NULL),
        ('Esteban', 5.00, 8.25, 8.25, 8, NULL),
        ('Chris',   7.00, 8.25, 8.25, 8, NULL),
        ('Joey',    5.00, 8.25, 8.25, 8, NULL),
        ('Council', 5.00, 8.25, 0,    8, 'No sales tax')
    `);
    console.log('  seeded 5 payout supplier presets');
  }
}


// ---------------------------------------------------------------------------
// Courier state, keyed by TRACKING NUMBER rather than by whatever we happen to
// have attached it to.
//
// 17TRACK was only ever registered against po_boxes, so a number typed in at
// receiving had no courier feed behind it and no column to hold one — which is why
// the warehouse pages had to reach across and match against po_boxes to show any
// status at all. Registering those numbers without this table would push status
// into a void: the webhook writes by number, and there was nowhere for a
// non-PO number to land.
//
// One row per parcel. po_boxes keeps its own copy (nothing existing changes), and
// this is what the warehouse side reads. `registered_at` is what stops us spending
// 17TRACK quota registering the same number twice.
await sql(`
  CREATE TABLE IF NOT EXISTS shipment_tracking (
    tracking_number      TEXT PRIMARY KEY,
    carrier              TEXT,
    carrier_key          INTEGER,
    tracking_status      TEXT,
    tracking_sub_status  TEXT,
    tracking_sub_status_descr TEXT,
    last_checkpoint      TEXT,
    tracking_events      JSONB,
    registered_at        TIMESTAMPTZ,
    checked_at           TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// The lookup key everywhere is the number with punctuation stripped and upper-cased:
// couriers and humans both write the same number with and without spaces.
await sql(`CREATE INDEX IF NOT EXISTS shipment_tracking_norm_idx
             ON shipment_tracking (upper(regexp_replace(tracking_number, '[^A-Za-z0-9]', '', 'g')))`);
await sql(`CREATE INDEX IF NOT EXISTS shipment_tracking_unregistered_idx
             ON shipment_tracking (registered_at) WHERE registered_at IS NULL`);
// Marked delivered BY HAND (docs/context/undelivered.md): 17TRACK can sit on "No update
// yet" for a parcel the courier's own page shows delivered. Who said so, when, the day it
// was delivered, and what the row said before — so the mark can be undone exactly.
for (const col of [
  'manual_delivered_on DATE', 'manual_by TEXT', 'manual_at TIMESTAMPTZ', 'manual_note TEXT', 'manual_prev JSONB',
]) await sql(`ALTER TABLE shipment_tracking ADD COLUMN IF NOT EXISTS ${col}`);

// The carrier's arrival estimate, by number, so an online order's parcel has a "when" as a
// supplier's box already does (po_boxes.eta_from/eta_to). Fills in as updates arrive.
await sql(`ALTER TABLE shipment_tracking ADD COLUMN IF NOT EXISTS eta_from DATE`);
await sql(`ALTER TABLE shipment_tracking ADD COLUMN IF NOT EXISTS eta_to DATE`);

// The supplier's drop-off receipt: proof a box was handed to the courier. One order can have
// several, one drop-off covering a few boxes or a few trips. docs/context/purchase-orders.md.
await sql(`
  CREATE TABLE IF NOT EXISTS po_dropoff_receipts (
    id             BIGSERIAL PRIMARY KEY,
    po_id          BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    r2_key         TEXT NOT NULL,
    name           TEXT,
    content_type   TEXT,
    size_bytes     BIGINT,
    uploaded_by    TEXT,
    uploaded_by_id BIGINT,
    uploaded_role  TEXT,
    uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS po_dropoff_receipts_po_idx ON po_dropoff_receipts (po_id, id)`);
// Two kinds of receipt on one order (2026-11-17): 'dropoff' = the courier's proof the boxes were handed
// over; 'purchase' = the store's proof of what was bought and paid. Suppliers were putting purchase
// receipts in the drop-off box, so each has its own lane and a receipt can be MOVED between them
// (who and when is kept). Everything already here is a drop-off receipt.
await sql(`ALTER TABLE po_dropoff_receipts ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'dropoff'`);
await sql(`ALTER TABLE po_dropoff_receipts ADD COLUMN IF NOT EXISTS moved_by TEXT`);
await sql(`ALTER TABLE po_dropoff_receipts ADD COLUMN IF NOT EXISTS moved_role TEXT`);
await sql(`ALTER TABLE po_dropoff_receipts ADD COLUMN IF NOT EXISTS moved_at TIMESTAMPTZ`);
// When the team was told this box left the supplier: set once, so the supplier's tap and the
// carrier's first scan can't both announce it. Boxes that already left aren't news.
await sql(`ALTER TABLE po_boxes ADD COLUMN IF NOT EXISTS dropoff_alerted_at TIMESTAMPTZ`);
await sql(`UPDATE po_boxes SET dropoff_alerted_at = coalesce(shipped_at, now())
            WHERE dropoff_alerted_at IS NULL AND status IN ('shipped', 'in_transit', 'delivered')`);

// Which parcels the team has been told have stopped moving (tracking-delay-worker), so a stall
// is announced once and reminded weekly. `last_move_at` is the stall it was about: a parcel that
// moves and then stops again is a new delay.
await sql(`
  CREATE TABLE IF NOT EXISTS tracking_delay_alerts (
    tracking_number  TEXT PRIMARY KEY,
    last_move_at     TIMESTAMPTZ,
    first_alerted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_alerted_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);

// Seed from what the webhook has already written to po_boxes, so the warehouse pages
// keep every status they can show today rather than going blank until the next push.
// ON CONFLICT DO NOTHING: po_boxes is the older record, never the authority once a
// row exists here.
{
  const { rows: [{ n }] } = await sql(`SELECT count(*)::int AS n FROM shipment_tracking`);
  if (n === 0) {
    const { rowCount } = await sql(`
      INSERT INTO shipment_tracking (tracking_number, carrier, carrier_key, tracking_status,
        tracking_sub_status, tracking_sub_status_descr, last_checkpoint, tracking_events,
        registered_at, checked_at)
      SELECT DISTINCT ON (b.tracking_number)
             b.tracking_number, b.carrier, b.carrier_key, b.tracking_status,
             b.tracking_sub_status, b.tracking_sub_status_descr, b.last_checkpoint,
             b.tracking_events, coalesce(b.checked_at, b.created_at), b.checked_at
        FROM po_boxes b
       WHERE coalesce(b.tracking_number, '') <> ''
       ORDER BY b.tracking_number, b.checked_at DESC NULLS LAST, b.id DESC
      ON CONFLICT (tracking_number) DO NOTHING
    `);
    console.log(`  seeded shipment_tracking from po_boxes: ${rowCount} numbers`);
  }
}


// ---------------------------------------------------------------------------
// GIFT-CARD BUYING — request → approval → cards → receipt → audit → reconciled
//
// The written process (docs/context/buy-cart.md) has ten steps, and the back half of
// it already exists in this database: a purchase order's `po_lines` ARE "expected
// inventory", PO reconciliation already compares expected against what physically
// arrived, and 17TRACK already watches the parcel. So these tables carry steps 1–7
// and then HAND OFF: the parsed receipt raises a PO, and `buy_carts.po_id` is the
// join. Building a second expected-inventory system beside po_lines would give us two
// answers to "what are we still waiting on", which is worse than none.
//
// The control the whole thing exists for: there must never be a path where somebody
// requests money, spends it, and nobody independently checks what happened. Every
// gate below is a piece of that, and `buy_cart_events` is the trail.
await sql(`CREATE SEQUENCE IF NOT EXISTS buy_cart_seq START 1`);
await sql(`
  CREATE TABLE IF NOT EXISTS buy_carts (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_code         TEXT UNIQUE NOT NULL DEFAULT ('BC-' || nextval('buy_cart_seq')),
    -- The BUYER: the person going to the shop. That is our supplier role, and the
    -- naming is a trap worth stating once — the written process calls the people who
    -- release the cards "gift card suppliers", who are somebody else entirely
    -- (whoever holds issue_gift_cards). Every label in the UI says "Buyer" and "Gift
    -- card desk"; nothing user-facing says "supplier" for either.
    buyer_user_id     BIGINT NOT NULL REFERENCES users(id),
    buyer_name        TEXT NOT NULL,
    retailer          TEXT,
    -- "What are you buying?" — the first question in the process, and the one that
    -- decides whether cards are released at all. Required to submit, never nullable in
    -- practice past draft, because "I'm just buying stuff" is the exact answer the
    -- process exists to refuse.
    purpose           TEXT,
    restrictions      TEXT,
    status            TEXT NOT NULL DEFAULT 'draft',
    -- The cost stack the verdicts were computed against, frozen when the request is
    -- submitted. A preset edited next week must not silently restate what an approver
    -- was looking at when they said yes.
    preset_id         BIGINT REFERENCES payout_presets(id),
    cost_stack        JSONB,
    -- Money. approved_amount is the funding target: the SHELF price of every approved
    -- pair, no discounts assumed. Deliberately generous — see docs/context/buy-cart.md.
    approved_amount   NUMERIC(12,2) NOT NULL DEFAULT 0,
    gc_total          NUMERIC(12,2) NOT NULL DEFAULT 0,
    receipt_total     NUMERIC(12,2),
    balance_remaining NUMERIC(12,2),
    -- The handoff to the physical half. Set when the parsed receipt raises the order.
    po_id             BIGINT REFERENCES purchase_orders(id),
    line_count        INT NOT NULL DEFAULT 0,
    approved_count    INT NOT NULL DEFAULT 0,
    pending_count     INT NOT NULL DEFAULT 0,
    denied_reason     TEXT,
    submitted_at      TIMESTAMPTZ, submitted_by TEXT,
    -- Who approved is kept as an ID as well as a name: the auditor must not be the
    -- approver, and that comparison has to run on something that can't be retyped.
    approved_at       TIMESTAMPTZ, approved_by TEXT, approved_by_id BIGINT, approved_by_role TEXT,
    funded_at         TIMESTAMPTZ, funded_by TEXT, funded_by_id BIGINT,
    receipt_at        TIMESTAMPTZ, receipt_by TEXT,
    audited_at        TIMESTAMPTZ, audited_by TEXT, audited_by_id BIGINT,
    closed_at         TIMESTAMPTZ, closed_by TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`ALTER TABLE buy_carts DROP CONSTRAINT IF EXISTS buy_carts_status_check`);
// `written_off` belongs in THIS list, not in a wider one added further down. A later
// DROP+ADD does not save you: this statement re-validates the narrow constraint against
// rows that already exist, so the moment one request had been written off, db:setup
// failed here on every environment — including the one that had just created the row.
await sql(`ALTER TABLE buy_carts ADD CONSTRAINT buy_carts_status_check CHECK (status IN
  ('draft','submitted','approved','denied','funded','receipted','audited','closed','cancelled','written_off'))`);
// WHO acted, in a form that works for EVERY account.
//
// `approved_by_id` alone was not enough, and the way it failed is the worst kind: the
// env `admin` and `superadmin` accounts have no row in `users`, so their id landed as
// NULL — and the "the approver cannot also be the auditor" comparison silently never
// fired for the two accounts most likely to try to do both jobs. A control that is off
// for its most privileged user is not a control.
//
// The key is the row id for a real account and `env:<username>` for the others, so one
// comparison covers both. Kept alongside the id rather than replacing it: the id is
// still the right thing for a foreign key and for joining to a name.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS approved_by_key TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS audited_by_key TEXT`);
// Which merchant's gift cards the buyer needs: a KEY from src/lib/giftCardMerchants.js
// ('nike', 'footlocker', …), checked by the server and picked from a fixed list on the
// screen. NULL on requests opened before 2026-11-10. `retailer` stays as the store location.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS gc_merchant TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS buy_carts_buyer_idx ON buy_carts (buyer_user_id, created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS buy_carts_status_idx ON buy_carts (status, created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS buy_carts_po_idx ON buy_carts (po_id) WHERE po_id IS NOT NULL`);

// One requested pair: SKU + size × quantity, at the price on the shelf.
//
// There is deliberately NO unique index on (cart_id, sku, size). A line carries its own
// shelf price and its own verdict, so the same pair seen in two shops at two prices is
// two true rows; merging them would average away the thing an approver is judging. The
// screen warns on a duplicate instead of silently folding it.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_lines (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_id       BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    sku           TEXT NOT NULL,
    size          TEXT,
    qty           INT,
    name          TEXT,
    colorway      TEXT,
    gender        TEXT,
    upc           TEXT,
    shelf_price   NUMERIC(12,2),
    -- The buy call AS SEEN WHEN IT WAS ADDED, never recomputed. An approver has to be
    -- looking at what the buyer was looking at; the market moving between the request
    -- and the approval is information, not a correction. The screen offers a re-price
    -- that shows today's number BESIDE this one and never overwrites it.
    verdict       TEXT,
    final_cost    NUMERIC(12,2),
    best_platform TEXT,
    best_payout   NUMERIC(12,2),
    profit        NUMERIC(12,2),
    roi           NUMERIC(8,2),
    alias_price   NUMERIC(12,2),
    stockx_price  NUMERIC(12,2),
    liquidity     TEXT,
    basis         TEXT,
    quoted_at     TIMESTAMPTZ,
    status        TEXT NOT NULL DEFAULT 'pending',
    decided_by    TEXT,
    decided_by_id BIGINT,
    decided_role  TEXT,
    decided_at    TIMESTAMPTZ,
    decided_reason TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`ALTER TABLE buy_cart_lines DROP CONSTRAINT IF EXISTS buy_cart_lines_status_check`);
await sql(`ALTER TABLE buy_cart_lines ADD CONSTRAINT buy_cart_lines_status_check
           CHECK (status IN ('pending','approved','rejected','skipped'))`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_lines_cart_idx ON buy_cart_lines (cart_id, id)`);

// THE APPROVER SETS THE QUANTITY, so a pending line does not have one yet (2026-09-11).
// The buyer hunting a shop reports what they FOUND — size, price, a photo of the shoe —
// and how many of it to buy is the decision being asked for, not part of the question.
// NULL until a line is approved; `1` would be a claim nobody made, and it is exactly the
// number that would get funded if the approver never looked.
await sql(`ALTER TABLE buy_cart_lines ALTER COLUMN qty DROP DEFAULT`);
await sql(`ALTER TABLE buy_cart_lines ALTER COLUMN qty DROP NOT NULL`);
// An override keeps what it replaced. One approver reversing another's call is a real
// thing on this floor, and a system that refuses it moves the conversation somewhere
// unauditable — but the last write must not be able to present itself as the only one.
// How many of THIS SIZE the buyer counted on the shop floor (2026-09-17). Nullable and
// deliberately optional: blank means "didn't count", which is a different and more
// honest answer than a guessed number the approver can't tell apart from a real one.
// It is the buyer's observation, never a decision — `qty` above stays the approver's.
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS available_qty INT`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS overrode_by TEXT`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS overrode_status TEXT`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS overrode_qty INT`);
// PREMIUM + a PROPOSED TIP for one shoe (2026-10-27, docs/context/buy-cart.md "Premium shoes").
// The buyer ticks Premium and may propose a tip per pair for THAT SKU only; the desk approves
// (maybe a lower amount) or declines it. Per line, like everything else on a line, and set
// the same on every size of the run. `tip_status`: proposed | approved | declined.
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS premium BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS tip_proposed NUMERIC(10,2)`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS tip_status TEXT`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS tip_approved NUMERIC(10,2)`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS tip_decided_by TEXT`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS tip_decided_at TIMESTAMPTZ`);
// Buying feedback, 2026-11-02 (docs/context/buy-cart.md "Floor feedback, November").
// FULL BOX: the buyer says the pair comes in its own box, complete — false = not said.
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS full_box BOOLEAN NOT NULL DEFAULT false`);
// MARKET SALES for the size (Alias/GOAT recent sales, summarised), a SNAPSHOT taken when
// the pair was asked about — the same rule as the buy call. Approver-only (CALL_FIELDS).
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS market_sales JSONB`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS market_sales_at TIMESTAMPTZ`);
// NOT BUYING ("X out"): status 'skipped' on an approved pair the buyer isn't grabbing,
// before the cards go out. The approval it replaced stays in decided_by / qty.
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS skipped_by TEXT`);
await sql(`ALTER TABLE buy_cart_lines ADD COLUMN IF NOT EXISTS skipped_at TIMESTAMPTZ`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS skipped_count INT NOT NULL DEFAULT 0`);

// The cards themselves. A code plus a PIN is money in the hand, so neither is ever
// stored as typed — api/_lib/secrets.js encrypts both under BUY_GC_KEY, and only
// `code_last4` is safe to put in a list payload. Reading a full code is its own
// endpoint and its own audited event.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_gift_cards (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_id        BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    code_enc       TEXT NOT NULL,
    code_last4     TEXT,
    pin_enc        TEXT,
    balance        NUMERIC(12,2) NOT NULL,
    retailer       TEXT,
    label          TEXT,
    -- Filled at the audit, not when the card is issued: what this specific card was
    -- actually spent, and what is left sitting on it. "Any remaining gift card balance
    -- is accounted for" is a closing condition, so it needs somewhere to be accounted.
    spent_amount   NUMERIC(12,2),
    remaining      NUMERIC(12,2),
    issued_by      TEXT,
    issued_by_id   BIGINT,
    issued_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    voided_at      TIMESTAMPTZ,
    voided_reason  TEXT
  )
`);

// A card the auditor added to make the money reconcile, with why. `personal` = not company money
// (the buyer's own, paying for their own shoes rung up on the same receipt): it counts toward
// what the till took, and never toward what we funded. buy-cart.md.
await sql(`ALTER TABLE buy_cart_gift_cards ADD COLUMN IF NOT EXISTS personal BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE buy_cart_gift_cards ADD COLUMN IF NOT EXISTS remark TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_gc_cart_idx ON buy_cart_gift_cards (cart_id, id)`);

// Uploaded evidence: photographs or PDFs of the cards, and the receipt itself. One
// table, split by `kind`, because both are the same thing — a file that must never be
// served from the bucket by URL. Downloads go through an endpoint that authorises the
// request first, exactly like the courier labels (docs/context/purchase-orders.md).
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_files (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_id        BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL DEFAULT 'gift_card',
    r2_key         TEXT NOT NULL,
    name           TEXT,
    content_type   TEXT,
    size_bytes     INT,
    uploaded_by    TEXT,
    uploaded_by_id BIGINT,
    uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// The card a card-face image shows (its last four, never the number) — set when the image
// is read, so cart/gift-cards-pdf pairs each picture with its card (buy-cart.md).
await sql(`ALTER TABLE buy_cart_files ADD COLUMN IF NOT EXISTS gc_last4 TEXT`);
// A photo of the SHOE, keyed by SKU rather than by line (2026-09-11). The buyer hunting
// a shop sends one shoe in several sizes, and photographing it once per size is work
// nobody does twice — so the photos hang off the style code and every line carrying that
// SKU shows them. `sku` is NULL on a gift-card or receipt file.
await sql(`ALTER TABLE buy_cart_files ADD COLUMN IF NOT EXISTS sku TEXT`);
await sql(`ALTER TABLE buy_cart_files DROP CONSTRAINT IF EXISTS buy_cart_files_kind_check`);
await sql(`ALTER TABLE buy_cart_files ADD CONSTRAINT buy_cart_files_kind_check
           CHECK (kind IN ('gift_card','receipt','shoe'))`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_files_cart_idx ON buy_cart_files (cart_id, kind, id)`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_files_sku_idx ON buy_cart_files (cart_id, sku) WHERE sku IS NOT NULL`);
// The server's reading of each card file (buy-cart.md "Card files read on the server"). Its own
// table so the ciphertext can't reach a screen through a query on buy_cart_files.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_card_reads (
    file_id     BIGINT PRIMARY KEY REFERENCES buy_cart_files(id) ON DELETE CASCADE,
    cart_id     BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    status      TEXT NOT NULL DEFAULT 'queued',
    card_count  INT NOT NULL DEFAULT 0,
    unread      INT NOT NULL DEFAULT 0,
    mangled     INT NOT NULL DEFAULT 0,
    source      TEXT,
    error       TEXT,
    enc         TEXT,
    attempts    INT NOT NULL DEFAULT 0,
    logged      BOOLEAN NOT NULL DEFAULT false,
    actor_id    BIGINT,
    actor_name  TEXT,
    actor_role  TEXT,
    queued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at  TIMESTAMPTZ,
    finished_at TIMESTAMPTZ
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_card_reads_queue_idx ON buy_cart_card_reads (status, queued_at)`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_card_reads_cart_idx ON buy_cart_card_reads (cart_id)`);

// What the receipt SAYS was bought — which is not the same list as what was approved,
// and the gap between them is the point of keeping both. `matched_line_id` is the
// join where they agree; a receipt line with no match is something bought that nobody
// approved, and an approved line with no receipt line is money that went elsewhere.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_receipt_lines (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_id         BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    sku             TEXT,
    size            TEXT,
    qty             INT NOT NULL DEFAULT 1,
    name            TEXT,
    unit_price      NUMERIC(12,2),
    total_price     NUMERIC(12,2),
    source          TEXT NOT NULL DEFAULT 'manual',
    matched_line_id BIGINT REFERENCES buy_cart_lines(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`ALTER TABLE buy_cart_receipt_lines DROP CONSTRAINT IF EXISTS buy_cart_receipt_lines_source_check`);
await sql(`ALTER TABLE buy_cart_receipt_lines ADD CONSTRAINT buy_cart_receipt_lines_source_check
           CHECK (source IN ('pdf','ocr','paste','manual','email'))`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_receipt_lines_cart_idx ON buy_cart_receipt_lines (cart_id, id)`);

// The trail. Append-only, never edited, never read by a list screen — the same shape
// as po_comments and for the same reason. `gc_revealed` is the row that matters most:
// a full card code is only ever handed out through an endpoint that writes one of
// these first, so "who could have spent this" always has an answer.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_events (
    id          BIGSERIAL PRIMARY KEY,
    cart_id     BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL DEFAULT 'comment',
    line_id     BIGINT,
    gc_id       BIGINT,
    body        TEXT,
    actor_id    BIGINT,
    actor_name  TEXT,
    actor_role  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_events_cart_idx ON buy_cart_events (cart_id, id DESC)`);
// 2026-11-17: a request can be LINKED to a purchase order the supplier already made and shipped
// (they skipped "Start packing"). po_linked_at marks a link, as opposed to an order RAISED from
// the receipt: a linked order is the supplier's own — the request never writes to it and never
// gates it, and several requests may sit on one order.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS po_linked_at TIMESTAMPTZ`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS po_linked_by TEXT`);
// ---------------------------------------------------------------------------
// THE CONTROL STANDARD (Supplier & Buyer Accountability deck, Sept 2026)
//
// The deck says three things the process did not have a place to record:
//
//   1. Company funds leave by TWO routes, not one — a gift card, or a company card
//      charge. Everything here was keyed on `gc_total`, so a card-funded purchase had
//      no way to state what was authorised or reconcile what was charged.
//   2. Every open task needs an OWNER, a NEXT ACTION, a DUE DATE and EVIDENCE. A wrong
//      purchase is the sharpest case: it is frozen cash on somebody's shelf with a
//      retailer's return cutoff running against it, and "returned" is not "refunded".
//   3. Stock sitting with a buyer between the till and the courier is company
//      inventory with no visibility. It needs a holder and a ship-by date.
//
// Plus one correction to how this ended: there was no way out of a request that can
// never be completed, so the only options were leaving it open forever or faking a
// clean close. The deck's answer is better than both — a written-off state that says
// so, with a reason and a name, never a false "received" or "refunded".
// ---------------------------------------------------------------------------

// Route the money took. 'gift_card' is the existing path and stays the default so every
// row already written keeps its meaning. On 'company_card' there are no cards to
// reconcile, so the funding and spend conditions read the authorised charge instead —
// the reference is what makes a charge traceable back to a statement line.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS funding_method TEXT NOT NULL DEFAULT 'gift_card'`);
await sql(`ALTER TABLE buy_carts DROP CONSTRAINT IF EXISTS buy_carts_funding_method_check`);
await sql(`ALTER TABLE buy_carts ADD CONSTRAINT buy_carts_funding_method_check
           CHECK (funding_method IN ('gift_card','company_card'))`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS card_reference TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS card_authorized NUMERIC(12,2)`);

// Custody. Between the till and the courier the shoes are company inventory sitting in
// somebody's flat, and nothing recorded whose. A DATE, not a timestamp: a ship-by is a
// day on a calendar, and it is compared against the EST day everywhere else is.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS holder TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS holder_location TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS ship_by DATE`);

// The two audits, kept apart because they answer different questions from different
// evidence at different times. The MONEY audit (cards or charge vs receipt) can be done
// the day the receipt lands; the GOODS audit cannot happen until the boxes are in the
// warehouse, which may be weeks. One sign-off for both would hold the money open for
// the length of a shipment. `audited_*` is the money audit — it always was — so the
// existing columns keep their meaning and only the goods half is new.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS goods_audited_at TIMESTAMPTZ`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS goods_audited_by TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS goods_audited_by_id BIGINT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS goods_audited_by_key TEXT`);
// "Take it" on a request that needs auditing — see the batches columns of the same name.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS audit_taken_by TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS audit_taken_by_key TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS audit_taken_at TIMESTAMPTZ`);

// A request that can never be completed. NOT a force-close: the status says out loud
// that the company took a loss, the reason is required, and it is a different word from
// `closed` everywhere it is read. "Never a false received or refunded."
// The receipt's own breakdown, kept beside the total it charged.
//
// `receipt_total` alone could not answer "how much of this was tax", so the review
// screen guessed — it printed "usually the tax" beside whatever gap it found between the
// rows and the total. Now that a reader returns the printed subtotal and tax, the gap is
// a fact that can be checked rather than explained away, and an auditor months later can
// see what the shop actually charged for the goods.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS receipt_subtotal NUMERIC(12,2)`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS receipt_tax NUMERIC(12,2)`);
// Shoes that were on the receipt but are not ours (the cashier rang the buyer's own pairs up
// with the approved ones). The row is kept and marked, never deleted, and the figures as
// printed are kept beside the adjusted ones. printed_total is set only while a row is removed.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS receipt_printed_total NUMERIC(12,2)`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS receipt_printed_subtotal NUMERIC(12,2)`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS receipt_printed_tax NUMERIC(12,2)`);
await sql(`ALTER TABLE buy_cart_receipt_lines ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ`);
await sql(`ALTER TABLE buy_cart_receipt_lines ADD COLUMN IF NOT EXISTS removed_by TEXT`);
await sql(`ALTER TABLE buy_cart_receipt_lines ADD COLUMN IF NOT EXISTS removed_reason TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS written_off_at TIMESTAMPTZ`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS written_off_by TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS write_off_reason TEXT`);

// THE BUYER'S LIST IS OPEN UNTIL THEY CLOSE IT (2026-09-16).
//
// A buyer works a shop for an hour and asks about pairs as they find them — every add
// goes straight to the approvers and to Telegram. There is no "send"; there is "Close
// the request", which says the list is complete and the desk may fund it. `list_closed_at`
// NULL means the buyer is still adding; the gift-card desk refuses to record a card
// until it is set. Re-opening clears it (and tells the group), and a re-opened request
// keeps whatever cards were already issued — a top-up is recorded against the new
// approved total.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS list_closed_at TIMESTAMPTZ`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS list_closed_by TEXT`);
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS list_reopened_at TIMESTAMPTZ`);
// What the cards must cover: the shelf price of the approved pairs + the sales tax declared
// on the cost stack (owner's rule, 2026-11-05; tips and shipping are internal). Recomputed
// by recalcCartMoney with every change to the lines or the stack.
await sql(`ALTER TABLE buy_carts ADD COLUMN IF NOT EXISTS funding_target NUMERIC(12,2)`);
// ONE-SHOT backfill, guarded by a marker row: every request that had already been sent
// in under the old flow is treated as a closed list, so nothing already approved is
// suddenly refused a card. It must run exactly once — under the new flow a submitted
// request with a NULL list_closed_at is a buyer STILL ADDING, and re-running this on
// the next deploy would close their list under them.
const listBackfill = await sql(`SELECT 1 FROM app_settings WHERE key = 'migr_buy_carts_list_closed'`);
if (!listBackfill.rows.length) {
  await sql(`UPDATE buy_carts SET list_closed_at = coalesce(submitted_at, updated_at), list_closed_by = submitted_by
              WHERE list_closed_at IS NULL AND status <> 'draft'`);
  await sql(`INSERT INTO app_settings (key, value) VALUES ('migr_buy_carts_list_closed', 'done') ON CONFLICT (key) DO NOTHING`);
}
// Idempotent: a request whose cards are not out yet is brought to the rule. One already
// released keeps the figure it was released against — never overwrite it here, a top-up's
// tax is in that figure and is not derivable from the row.
await sql(`UPDATE buy_carts SET funding_target = coalesce(approved_amount, 0) WHERE funding_target IS NULL`);
await sql(`UPDATE buy_carts
              SET funding_target = round(coalesce(approved_amount, 0) * (1 + coalesce(nullif(cost_stack->>'taxPct', '')::numeric, 0) / 100), 2)
            WHERE status NOT IN ('funded', 'receipted', 'audited', 'closed', 'cancelled', 'written_off')
              AND funding_target IS DISTINCT FROM round(coalesce(approved_amount, 0) * (1 + coalesce(nullif(cost_stack->>'taxPct', '')::numeric, 0) / 100), 2)`);

// Every open task, in ONE table rather than a return-case table beside a follow-up
// table. The deck's rule is a single sentence — "owner + next action + due date +
// evidence" — and two mechanisms that both half-satisfy it is how a queue ends up with
// two answers to "what is outstanding".
//
// A RETURN CASE is that same row with the extra facts a return needs: which pairs, what
// they cost, and the retailer's own final return date, which is the deadline that
// actually bites. `refund_verified_at` is separate from `status='returned'` on purpose
// — returned is not refunded, and only a posted credit closes a return.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_cart_tasks (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    cart_id        BIGINT NOT NULL REFERENCES buy_carts(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL DEFAULT 'followup',
    title          TEXT NOT NULL,
    next_action    TEXT,
    owner_name     TEXT,
    owner_user_id  BIGINT,
    due_date       DATE,
    status         TEXT NOT NULL DEFAULT 'open',
    -- Return-case facts. Null on an ordinary follow-up.
    sku            TEXT,
    size           TEXT,
    qty            INT,
    cost_at_risk   NUMERIC(12,2),
    holder         TEXT,
    return_by      DATE,
    return_tracking TEXT,
    refund_amount  NUMERIC(12,2),
    refund_verified_at TIMESTAMPTZ,
    refund_verified_by TEXT,
    -- How it ended, in words. A task closed with no resolution records that somebody
    -- ticked a box, not what happened.
    resolution     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT,
    closed_at      TIMESTAMPTZ,
    closed_by      TEXT,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`ALTER TABLE buy_cart_tasks DROP CONSTRAINT IF EXISTS buy_cart_tasks_kind_check`);
await sql(`ALTER TABLE buy_cart_tasks ADD CONSTRAINT buy_cart_tasks_kind_check
           CHECK (kind IN ('return','shortage','followup'))`);
await sql(`ALTER TABLE buy_cart_tasks DROP CONSTRAINT IF EXISTS buy_cart_tasks_status_check`);
await sql(`ALTER TABLE buy_cart_tasks ADD CONSTRAINT buy_cart_tasks_status_check
           CHECK (status IN ('open','resolved','written_off'))`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_tasks_cart_idx ON buy_cart_tasks (cart_id, id)`);
await sql(`CREATE INDEX IF NOT EXISTS buy_cart_tasks_open_idx ON buy_cart_tasks (status, due_date) WHERE status = 'open'`);



// ---------------------------------------------------------------------------
// FAILED SCANS — every scan that did not land, and why.
//
// This table exists because of a specific, expensive morning: the floor reported that
// scan-out "kept failing", and there was no way to find out what had actually happened.
// The reason for a failed scan lived in one tab in one person's browser and died with
// it, so answering the question took a phone video, frame extraction, and an hour of
// inference across four other tables. It should have been one query.
//
// Deliberately NOT item_events: the whole point is that these scans matched no item, so
// there is nothing to hang an event on. `code` is what was actually scanned, whatever
// shape it was.
//
// Write it best-effort and never block a scan on it — a warehouse hand must not be
// stopped by the audit trail for the thing that stopped them.
await sql(`
  CREATE TABLE IF NOT EXISTS scan_failures (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code       TEXT NOT NULL,
    reason     TEXT NOT NULL,
    detail     TEXT,
    screen     TEXT,
    user_name  TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS scan_failures_at_idx ON scan_failures (created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS scan_failures_reason_idx ON scan_failures (reason, created_at DESC)`);

// ---------------------------------------------------------------------------
// LIVE UPDATES — every write announces WHICH TABLE changed (docs/context/live-updates.md).
//
// A statement-level trigger on each table the screens read calls pg_notify('sb_change',
// <table>). The server LISTENs, coalesces, and forwards the table names over one open
// stream per tab (api/live.js); each screen re-reads what it shows through its ordinary,
// authorised endpoint. The payload is a table NAME and nothing else, so no row, id or
// value ever reaches a viewer this way — what they see is still what their own call
// returns.
//
// In the database rather than in each endpoint so no write path can forget: a script, a
// merge tool or an endpoint added next month announces itself for free. STATEMENT level
// so a 200-row bulk update is one notice, not 200; Postgres also folds identical notices
// inside one transaction.
//
// Deliberately NOT here: login_attempts, locks, edit_locks (the PH grid's presence has
// its own heartbeat loop), telegram_link_requests, scan_failures — bookkeeping no screen
// needs to watch, and some of it is written on every request.
// ONLY WHEN ROWS MOVED. A statement trigger fires even when its WHERE matched nothing,
// and several READ paths run a checking UPDATE (reconcile-list's auto-close is one): that
// made reading a page announce a change, which made every open copy of it read again —
// a loop, re-reading forever. The transition table (`changed`) is how a statement trigger
// can see whether it touched anything. Postgres allows a transition table on one event
// per trigger, hence three triggers per table plus TRUNCATE (which has none, and always
// matters).
await sql(`
  CREATE OR REPLACE FUNCTION sb_notify_change() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF EXISTS (SELECT 1 FROM changed) THEN
      PERFORM pg_notify('sb_change', TG_TABLE_NAME);
    END IF;
    RETURN NULL;
  END $$
`);
await sql(`
  CREATE OR REPLACE FUNCTION sb_notify_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    PERFORM pg_notify('sb_change', TG_TABLE_NAME);
    RETURN NULL;
  END $$
`);
// Online orders (2026-10-01) — shoes the PH team buys from an online store. Its own
// list, deliberately NOT a purchase order (owner's call): what was ordered, from where,
// under which tracking number, and what each pair ACTUALLY cost once the order's coupon,
// tax, shipping and gift-card discount are spread over it (src/lib/onlineOrders.js).
// Its stage is DERIVED, never stored: no tracking yet = Ordered · tracking = Shipped (the
// warehouse's "what to expect" list) · received_at = Delivered · every line cancelled =
// Cancelled. Tracking is optional because "ordered → cancelled" never gets one and its
// refund still has to be traced.
await sql(`
  CREATE TABLE IF NOT EXISTS online_orders (
    id              BIGSERIAL PRIMARY KEY,
    store           TEXT NOT NULL,
    order_number    TEXT,
    tracking_number TEXT,
    ordered_on      DATE,
    coupon          NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax             NUMERIC(12,2) NOT NULL DEFAULT 0,
    shipping        NUMERIC(12,2) NOT NULL DEFAULT 0,
    gc_pct          NUMERIC(5,2)  NOT NULL DEFAULT 0,
    note            TEXT,
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by      TEXT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    received_at     TIMESTAMPTZ,
    received_by     TEXT
  )`);
// One row per SKU + size at one price. Cancelled per LINE — an online store cancels one
// size (out of stock) and ships the rest — so a partial cancel splits the line: the
// cancelled pairs become their own row. A cancelled line's refund is TRACED, not a flag:
//   needs_request → nobody has asked the store yet (the follow-up list)
//   requested     → asked on refund_requested_at, waiting (the list shows how long)
//   refunded      → money back: refund_amount on refunded_at (or with the cancellation)
// Every step is also written to online_order_events, so "who asked, when" survives.
await sql(`
  CREATE TABLE IF NOT EXISTS online_order_lines (
    id            BIGSERIAL PRIMARY KEY,
    order_id      BIGINT NOT NULL REFERENCES online_orders(id) ON DELETE CASCADE,
    sku           TEXT NOT NULL,
    name          TEXT,
    size          TEXT NOT NULL,
    qty           INTEGER NOT NULL CHECK (qty > 0),
    unit_price    NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    cancelled_at  TIMESTAMPTZ,
    cancelled_by  TEXT,
    -- 'not_delivered': the warehouse counted fewer than were shipped ("ordered 5,
    -- delivered 3") — the missing pairs split off onto this row and are chased the same way.
    cancel_reason TEXT CHECK (cancel_reason IN ('oot', 'other', 'not_delivered')),
    cancel_note   TEXT,
    refund        TEXT CHECK (refund IN ('refunded', 'needs_request', 'requested')),
    refund_requested_at TIMESTAMPTZ,
    refund_requested_by TEXT,
    refund_amount NUMERIC(12,2),
    refunded_at   TIMESTAMPTZ,
    refund_by     TEXT,
    refund_note   TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS online_order_lines_order_idx ON online_order_lines (order_id)`);
// The order's history — created, edited, a line cancelled, a refund requested/received.
await sql(`
  CREATE TABLE IF NOT EXISTS online_order_events (
    id       BIGSERIAL PRIMARY KEY,
    order_id BIGINT NOT NULL REFERENCES online_orders(id) ON DELETE CASCADE,
    line_id  BIGINT,
    action   TEXT NOT NULL,
    detail   TEXT,
    actor    TEXT,
    at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS online_order_events_order_idx ON online_order_events (order_id, at)`);
// Cashback (2026-10-05): dollars the store / card portal paid back on the order. It
// comes off the whole order's cost, spread by price like tax and shipping.
await sql(`ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS cashback NUMERIC(12,2) NOT NULL DEFAULT 0`);
// Cashback as a PERCENTAGE (2026-10-07): % of each pair's price after the coupon,
// pre-tax / pre-shipping. `cashback` (dollars) is now legacy: any dollar amount already
// typed is converted once to the % that gives the same money, then zeroed — so this is
// safe to re-run (a converted row has cashback = 0 and is skipped).
await sql(`ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS cashback_pct NUMERIC(6,3) NOT NULL DEFAULT 0`);
await sql(`
  UPDATE online_orders o
     SET cashback_pct = LEAST(100, ROUND(o.cashback * 100 / b.base, 3)), cashback = 0
    FROM (SELECT l.order_id, SUM(l.unit_price * l.qty) - MAX(oo.coupon) AS base
            FROM online_order_lines l JOIN online_orders oo ON oo.id = l.order_id
           WHERE l.cancelled_at IS NULL
           GROUP BY l.order_id) b
   WHERE b.order_id = o.id AND o.cashback > 0 AND b.base > 0`);
await sql(`CREATE INDEX IF NOT EXISTS online_orders_track_idx ON online_orders (upper(regexp_replace(tracking_number, '[[:space:]]', '', 'g')))`);
// A received batch tied to its online order BY HAND (2026-11-25) — the Batch page's "Link to
// an online order". Until now the only tie was the parcel's tracking number, so a parcel
// whose number was never typed on the order (or was typed wrong) could not be joined to it.
// Here, after online_orders exists: a fresh database has to create that table first.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS online_order_id BIGINT REFERENCES online_orders(id) ON DELETE SET NULL`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS online_order_linked_by TEXT`);
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS online_order_linked_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS batches_online_order_idx ON batches (online_order_id) WHERE online_order_id IS NOT NULL`);
// Tracking numbers are a comma-separated LIST (2026-11-19). Orders typed as "A B", "A & B" or
// "A,B" were sent to the courier feed glued into one unreadable number. Rewrite each as
// "A, B" (splitTracking, the same rule the save uses). A field that hit the old 60-character
// cap ends in a piece of a number: that piece is dropped and the order is named in the log,
// so someone can type the missing number back. Idempotent: a clean field is left alone.
{
  const { splitTracking } = await import('../src/lib/onlineOrders.js');
  const { rows } = await pool.query(`SELECT id, tracking_number FROM online_orders WHERE tracking_number ~ '[^A-Za-z0-9-]'`);
  for (const r of rows) {
    let list = splitTracking(r.tracking_number);
    const cut = r.tracking_number.length >= 60 ? list.filter((n) => n.length < 8) : [];
    if (cut.length) list = list.filter((n) => !cut.includes(n));
    const next = list.join(', ');
    if (!next || next === r.tracking_number) continue;
    await pool.query(`UPDATE online_orders SET tracking_number = $1 WHERE id = $2 AND tracking_number = $3`, [next, r.id, r.tracking_number]);
    console.log(`  online order ${r.id}: tracking "${r.tracking_number}" -> "${next}"${cut.length ? `  (cut short at 60 characters, "${cut.join(' ')}" dropped: one number is missing)` : ''}`);
  }
}

// GS received as men's (2026-10-06): the warehouse converts a Grade School pair to the
// men's style code + size at receiving (Alias lists it there). items.sku / size become the
// men's; original_sku / original_size keep what the box said, for the record and so PO
// reconciliation still counts it against the GS line of the manifest (receiving.md).
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS original_sku TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS original_size TEXT`);

// Duplicate tracking numbers (2026-10-06) — every time a package is RECEIVED under a
// tracking number we have already received (an earlier batch, or another box of the same
// batch), one row here. Alexander saw Foot Locker ship two single-pair packages under ONE
// number; the receive screen warned, but nothing kept the incident or counted it per
// supplier (receiving.md "Duplicate tracking numbers"). Written by the server at commit
// time (batches/commit, batches/box-commit), never by the browser. The batch/box refs are
// SET NULL on delete and the codes are copied, so the log outlives a deleted batch.
await sql(`
  CREATE TABLE IF NOT EXISTS tracking_duplicates (
    id               BIGSERIAL PRIMARY KEY,
    tracking_key     TEXT NOT NULL,            -- spaces stripped, upper case
    tracking_number  TEXT NOT NULL,            -- as typed on this receive
    batch_id         BIGINT REFERENCES batches(id) ON DELETE SET NULL,
    box_id           BIGINT REFERENCES batch_boxes(id) ON DELETE SET NULL,
    batch_code       TEXT,
    box_number       INT,
    supplier_name    TEXT,
    prior_batch_id   BIGINT REFERENCES batches(id) ON DELETE SET NULL,
    prior_box_id     BIGINT REFERENCES batch_boxes(id) ON DELETE SET NULL,
    prior_batch_code TEXT,
    prior_box_number INT,
    prior_supplier   TEXT,
    prior_at         TIMESTAMPTZ,
    same_batch       BOOLEAN NOT NULL DEFAULT false,
    detected_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    detected_by      TEXT,
    status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'handled')),
    handled_note     TEXT,
    handled_by       TEXT,
    handled_at       TIMESTAMPTZ
  )`);
// One row per receive of a number: a re-submitted / reopened box doesn't log twice.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS tracking_duplicates_once
  ON tracking_duplicates (tracking_key, coalesce(batch_id, 0), coalesce(box_id, 0))`);
await sql(`CREATE INDEX IF NOT EXISTS tracking_duplicates_supplier_idx ON tracking_duplicates (supplier_name)`);
await sql(`CREATE INDEX IF NOT EXISTS batches_track_key_idx ON batches (upper(regexp_replace(tracking_number, '[[:space:]]', '', 'g')))`);
await sql(`CREATE INDEX IF NOT EXISTS batch_boxes_track_key_idx ON batch_boxes (upper(regexp_replace(tracking_number, '[[:space:]]', '', 'g')))`);
// History, once and idempotently: every receive of a number after its FIRST one, as it
// stands today. Marked detected_by 'history' so the log says it was found afterwards.
await sql(`
  WITH occ AS (
    SELECT b.id AS batch_id, NULL::bigint AS box_id, b.batch_code, NULL::int AS box_number, b.supplier_name,
           b.tracking_number AS t, coalesce(b.committed_at, b.created_at) AS at
      FROM batches b
     WHERE coalesce(btrim(b.tracking_number), '') <> ''
       -- a header that repeats one of its OWN boxes is one package, not two
       AND NOT EXISTS (SELECT 1 FROM batch_boxes x WHERE x.batch_id = b.id
                         AND upper(regexp_replace(x.tracking_number, '[[:space:]]', '', 'g'))
                           = upper(regexp_replace(b.tracking_number, '[[:space:]]', '', 'g')))
    UNION ALL
    SELECT bx.batch_id, bx.id, b.batch_code, bx.box_number, b.supplier_name,
           bx.tracking_number, coalesce(bx.received_at, bx.created_at)
      FROM batch_boxes bx JOIN batches b ON b.id = bx.batch_id
     WHERE coalesce(btrim(bx.tracking_number), '') <> '' AND bx.status = 'received'
  ), k AS (
    SELECT occ.*, upper(regexp_replace(t, '[[:space:]]', '', 'g')) AS key FROM occ
  ), r AS (
    SELECT k.*, row_number() OVER w AS rn,
           first_value(batch_id) OVER w AS p_batch, first_value(box_id) OVER w AS p_box,
           first_value(batch_code) OVER w AS p_code, first_value(box_number) OVER w AS p_boxno,
           first_value(supplier_name) OVER w AS p_sup, first_value(at) OVER w AS p_at
      FROM k
    WINDOW w AS (PARTITION BY key ORDER BY at, batch_id, box_id NULLS FIRST)
  )
  INSERT INTO tracking_duplicates (tracking_key, tracking_number, batch_id, box_id, batch_code, box_number, supplier_name,
                                   prior_batch_id, prior_box_id, prior_batch_code, prior_box_number, prior_supplier, prior_at,
                                   same_batch, detected_at, detected_by)
  SELECT key, t, batch_id, box_id, batch_code, box_number, supplier_name,
         p_batch, p_box, p_code, p_boxno, p_sup, p_at, (p_batch = batch_id), at, 'history'
    FROM r WHERE rn > 1
  ON CONFLICT DO NOTHING`);

// Email receipts (2026-10-06) — every store receipt that lands in our order mailboxes,
// filed automatically by the Make "Receipt sweep" scenario (POST /api/receipts/ingest),
// with WHERE it was bought (store location, from the receipt) and WHO bought it (matched by
// the address it was sent to against user_purchase_emails). docs/context/receipts.md.
// A supplier registers the addresses they buy with; a receipt to one of them is theirs.
await sql(`
  CREATE TABLE IF NOT EXISTS user_purchase_emails (
    id        BIGSERIAL PRIMARY KEY,
    user_id   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email     TEXT NOT NULL,
    added_by  TEXT,
    added_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// One address, one buyer — a receipt can't belong to two people.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS user_purchase_emails_email ON user_purchase_emails (lower(email))`);
await sql(`
  CREATE TABLE IF NOT EXISTS email_receipts (
    id              BIGSERIAL PRIMARY KEY,
    message_key     TEXT NOT NULL UNIQUE,      -- mailbox + folder + Message-ID: the sweep re-sends, we keep one
    mailbox         TEXT,
    folder          TEXT,
    received_at     TIMESTAMPTZ,
    from_addr       TEXT,
    subject         TEXT,
    recipients      JSONB,                     -- { to, cc, delivered_to, original_to } as sent
    recipient_addrs TEXT[] NOT NULL DEFAULT '{}',  -- every address in it, lower-cased: what buyers match on
    store           TEXT,
    store_name      TEXT,
    store_number    TEXT,
    address         TEXT,
    city            TEXT,
    state           TEXT,
    zip             TEXT,
    order_number    TEXT,
    subtotal        NUMERIC(12,2),
    tax             NUMERIC(12,2),
    shipping        NUMERIC(12,2),
    total           NUMERIC(12,2),
    items           JSONB NOT NULL DEFAULT '[]',
    warnings        JSONB NOT NULL DEFAULT '[]',
    body_text       TEXT,
    buyer_user_id   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    buyer_source    TEXT CHECK (buyer_source IN ('email', 'manual')),
    assigned_by     TEXT,
    assigned_at     TIMESTAMPTZ,
    ingested_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS email_receipts_received_idx ON email_receipts (received_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS email_receipts_buyer_idx ON email_receipts (buyer_user_id)`);
await sql(`CREATE INDEX IF NOT EXISTS email_receipts_order_idx ON email_receipts (order_number)`);
await sql(`CREATE INDEX IF NOT EXISTS email_receipts_recipients_idx ON email_receipts USING gin (recipient_addrs)`);
// Online orders find their own receipt (2026-11-18, docs/context/online-orders.md): one row per
// ORDER NUMBER (several online orders can share one, a parcel each), saying whether the mailbox
// has been asked for it yet. The link itself is never stored: an order and a receipt with the
// same number belong together, read at read time.
await sql(`
  CREATE TABLE IF NOT EXISTS online_order_receipt_checks (
    order_key  TEXT PRIMARY KEY,
    state      TEXT NOT NULL DEFAULT 'pending',
    tries      INT NOT NULL DEFAULT 0,
    note       TEXT,
    asked_by   TEXT,
    checked_at TIMESTAMPTZ,
    next_at    TIMESTAMPTZ DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS online_order_receipt_checks_due_idx ON online_order_receipt_checks (next_at) WHERE state <> 'found'`);
await sql(`CREATE INDEX IF NOT EXISTS email_receipts_order_key_idx ON email_receipts (upper(btrim(order_number)))`);
await sql(`CREATE INDEX IF NOT EXISTS online_orders_order_key_idx ON online_orders (upper(btrim(order_number)))`);
// A parcel received BEFORE its tracking number reached the online order (the number is filled
// in from the store's emails later) is compared with the order once the two meet
// (api/_lib/online-order-received.js). NULL = not compared yet; cleared when the number changes.
await sql(`ALTER TABLE online_orders ADD COLUMN IF NOT EXISTS received_check_at TIMESTAMPTZ`);
// Tracking numbers fill themselves (2026-11-18): the parcels read from a store's shipping emails,
// one row per order number + tracking number, and when each number was last asked about.
await sql(`
  CREATE TABLE IF NOT EXISTS online_order_shipments (
    order_key       TEXT NOT NULL,
    tracking_key    TEXT NOT NULL,
    tracking_number TEXT NOT NULL,
    carrier         TEXT,
    status          TEXT NOT NULL DEFAULT 'on_the_way',
    items           JSONB NOT NULL DEFAULT '[]'::jsonb,
    emailed_at      TIMESTAMPTZ,
    first_seen      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (order_key, tracking_key)
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS online_order_ship_checks (
    order_key  TEXT PRIMARY KEY,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    emails     INT,
    parcels    INT,
    skip       BOOLEAN NOT NULL DEFAULT false,
    note       TEXT
  )`);

// A store's receipt on a store order, WHEN it gave one (paper photo, PDF/screenshot, or an
// email we already ingested). Optional evidence for the audit — plenty of stores give none.
// Declared after email_receipts because it points at it.
await sql(`
  CREATE TABLE IF NOT EXISTS po_store_receipts (
    id               BIGSERIAL PRIMARY KEY,
    po_store_id      BIGINT NOT NULL REFERENCES po_stores(id) ON DELETE CASCADE,
    r2_key           TEXT,
    name             TEXT,
    content_type     TEXT,
    size_bytes       INT,
    email_receipt_id BIGINT REFERENCES email_receipts(id) ON DELETE SET NULL,
    amount           NUMERIC(12,2),   -- the receipt's total, confirmed by a person
    lines            JSONB,           -- read lines [{sku,size,qty,totalPrice}], when read
    read_agreed      BOOLEAN,         -- the two reads of the total agreed (NULL = not read)
    uploaded_by      TEXT,
    uploaded_by_id   BIGINT,
    uploaded_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS po_store_receipts_store_idx ON po_store_receipts (po_store_id)`);
// What each "Check mailboxes" run actually reached, per mailbox + folder (2026-10-10,
// receipts.md). Make caps every folder search, oldest first, so a busy window can stop
// short of the newest mail; the next check then started an hour before the last PRESS and
// that mail was never read again (order T09000000CY7BE8). ingest-raw counts every email it
// is handed per run here, and a folder that came back near the cap makes the next check
// start from the newest email it reached instead.
await sql(`
  CREATE TABLE IF NOT EXISTS receipt_sweep_folders (
    mailbox  TEXT NOT NULL,
    folder   TEXT NOT NULL,
    run_at   TIMESTAMPTZ NOT NULL,           -- receipt_sweep_last.at of the run that sent it
    fetched  INT NOT NULL DEFAULT 0,          -- emails ingest-raw received from it in that run
    newest   TIMESTAMPTZ,                     -- the newest email's date among them
    PRIMARY KEY (mailbox, folder)
  )`);
// …and what became of them (2026-10-10): Make's run history shows SUCCESS whatever we answer,
// so a run that files nothing has to be explained from here. outcomes = {"filed":n,
// "duplicate":n,"skipped:not_a_receipt":n,"skipped:empty":n,…}; empty_bodies = no text AND no
// html came through (a Make mapping problem, not a parser one).
await sql(`ALTER TABLE receipt_sweep_folders ADD COLUMN IF NOT EXISTS outcomes JSONB NOT NULL DEFAULT '{}'`);
await sql(`ALTER TABLE receipt_sweep_folders ADD COLUMN IF NOT EXISTS empty_bodies INT NOT NULL DEFAULT 0`);
// Raw emails waiting to be read (2026-11-24, docs/context/receipts.md → "The queue"). Make posts
// each email and waits for our answer; parsing inline (with its style-code lookups) made a check
// run for 45 minutes. ingest-raw now stores the email here and answers at once; the reader
// (api/_lib/receipt-queue.js) parses and files it, then DELETES the row. Only a failed one stays.
await sql(`
  CREATE TABLE IF NOT EXISTS receipt_raw_queue (
    id          BIGSERIAL PRIMARY KEY,
    message_key TEXT NOT NULL UNIQUE,           -- the key the receipt will be filed under
    email       JSONB NOT NULL,                 -- the form fields ingest-raw was handed
    run_at      TIMESTAMPTZ,                    -- receipt_sweep_last.at of the check that sent it
    status      TEXT NOT NULL DEFAULT 'queued', -- queued | working | failed
    attempts    INT NOT NULL DEFAULT 0,
    error       TEXT,
    queued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at  TIMESTAMPTZ
  )`);
await sql(`CREATE INDEX IF NOT EXISTS receipt_raw_queue_status_idx ON receipt_raw_queue (status, id)`);
// Reading the mailboxes ourselves — the TRIAL (2026-11-25, docs/context/receipts.md → "Reading
// the mailboxes ourselves"). Our server reads one mailbox over IMAP and records what it WOULD
// file, next to what Make really files; nothing here reaches email_receipts. Throwaway tables:
// they go once every mailbox is read directly.
//   mail_trial_folders   where the reader is in each folder: IMAP numbers every message (UID),
//                        so "everything after the last one read" needs no date window and no cap.
//                        A folder that was rebuilt gets a new uidvalidity → start over.
//   mail_trial_messages  one row per email read: receipt or not, and the receipt as parsed.
await sql(`
  CREATE TABLE IF NOT EXISTS mail_trial_folders (
    mailbox     TEXT NOT NULL,
    folder      TEXT NOT NULL,
    uidvalidity BIGINT,
    last_uid    BIGINT NOT NULL DEFAULT 0,
    read_count  INT NOT NULL DEFAULT 0,
    checked_at  TIMESTAMPTZ,
    error       TEXT,
    PRIMARY KEY (mailbox, folder)
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS mail_trial_messages (
    id          BIGSERIAL PRIMARY KEY,
    mailbox     TEXT NOT NULL,
    folder      TEXT NOT NULL,
    uid         BIGINT NOT NULL,
    message_key TEXT,                 -- the key Make's copy is filed under: what the two are matched on
    received_at TIMESTAMPTZ,
    from_addr   TEXT,
    subject     TEXT,
    size_bytes  INT,
    outcome     TEXT NOT NULL,        -- receipt | skipped:<why> | too_big | error
    parsed      JSONB,                -- a receipt: what ingest would have been handed
    error       TEXT,
    read_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (mailbox, folder, uid)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS mail_trial_messages_key_idx ON mail_trial_messages (message_key)`);

// Mailboxes read by our own server (2026-12-09, docs/context/mailboxes.md): the Gmail / Yahoo
// accounts an admin connects in Settings, so mail is fetched and searched over IMAP without Make.
//   mail_accounts         one row per mailbox. pass_enc = the APP PASSWORD, encrypted (secrets.js,
//                         BUY_GC_KEY) — never stored as typed, never sent to a browser.
//                         mailbox = the name receipts are keyed under (message_key), the address.
//   mail_account_folders  where the reader is in each folder (IMAP UID), as in the trial.
await sql(`
  CREATE TABLE IF NOT EXISTS mail_accounts (
    id            BIGSERIAL PRIMARY KEY,
    provider      TEXT NOT NULL,                 -- gmail | yahoo | aol | icloud
    username      TEXT NOT NULL,                 -- the login (the full address)
    mailbox       TEXT NOT NULL UNIQUE,          -- lower-cased address: part of every message_key
    host          TEXT NOT NULL,
    folders       JSONB NOT NULL DEFAULT '[]',   -- [{ path, name }] path = on the server, name = in the key
    pass_enc      TEXT NOT NULL,
    enabled       BOOLEAN NOT NULL DEFAULT true,
    last_ok_at    TIMESTAMPTZ,
    last_error    TEXT,
    last_error_at TIMESTAMPTZ,
    created_by    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by    TEXT,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// A shoe's receipt name → its style code (2026-12-09, docs/context/mailboxes.md → "The parser's
// own lookups"). Champs / Foot Locker print only an abbreviated name; the style code found for it
// (a web-search model, api/_lib/receipt-parser/lookups.js) is remembered here, as the Make data
// store did. Only FOUND codes are kept. name_key = the name, trimmed and lower-cased.
await sql(`
  CREATE TABLE IF NOT EXISTS receipt_name_styles (
    name_key     TEXT PRIMARY KEY,
    receipt_name TEXT NOT NULL,
    store        TEXT,
    style_sku    TEXT NOT NULL,
    product_name TEXT,
    colorway     TEXT,
    brand        TEXT,
    confidence   TEXT,
    source_url   TEXT,
    reason       TEXT,
    cached_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS mail_account_folders (
    account_id  BIGINT NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
    folder      TEXT NOT NULL,
    uidvalidity BIGINT,
    last_uid    BIGINT NOT NULL DEFAULT 0,
    read_count  INT NOT NULL DEFAULT 0,
    checked_at  TIMESTAMPTZ,
    error       TEXT,
    PRIMARY KEY (account_id, folder)
  )`);

// Pre-sell Listings (2026-10-07, docs/context/presell-listings.md): pairs listed on Alias
// and/or StockX straight from a scan — never an inventory unit, never on Shopify.
//   presell_stock    one row per SKU + size: how many pairs we can sell (qty) and how many
//                    sold. Every sale deducts here; once sold = qty, the listings left on
//                    the other platform are taken down (one pair can't sell twice).
//   presell_listings one row per marketplace listing; external_id is the platform's
//                    listing id — the handle for price / on-off / delete / matching a sale.
//   presell_sales    one row per sale, unique per platform order — the watcher can see
//                    the same order on every poll and it lands once.
await sql(`
  CREATE TABLE IF NOT EXISTS presell_stock (
    id          BIGSERIAL PRIMARY KEY,
    sku         TEXT NOT NULL,
    name        TEXT,
    image       TEXT,
    upc         TEXT,
    size        TEXT NOT NULL,
    qty         INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
    sold        INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sku, size)
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS presell_listings (
    id             BIGSERIAL PRIMARY KEY,
    stock_id       BIGINT NOT NULL REFERENCES presell_stock(id) ON DELETE CASCADE,
    platform       TEXT NOT NULL CHECK (platform IN ('alias', 'stockx')),
    external_id    TEXT,
    catalog_ref    TEXT,
    variant_id     TEXT,
    size_value     NUMERIC(5,1),
    price_cents    INTEGER NOT NULL CHECK (price_cents > 0),
    status         TEXT NOT NULL CHECK (status IN ('pending', 'live', 'off', 'sold', 'deleted', 'failed')),
    platform_status TEXT,
    pending_op     TEXT,
    pending_action TEXT,
    pending_since  TIMESTAMPTZ,
    last_error     TEXT,
    raw            JSONB,
    created_by     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by     TEXT,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    sold_at        TIMESTAMPTZ,
    deleted_at     TIMESTAMPTZ,
    UNIQUE (platform, external_id)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS presell_listings_stock_idx ON presell_listings (stock_id)`);
// Receiving evidence (2026-11-20, docs/context/receiving-evidence.md): the claim photos taken
// at the bench — { label:[url], pairs:[url], slip:[url], noSlip, reasons:[…], by, at } — kept on
// the receiving record itself (the batch, or the box of a multi-box batch) so every case about
// that delivery shows them, including one opened days later.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS evidence JSONB`);
await sql(`ALTER TABLE batch_boxes ADD COLUMN IF NOT EXISTS evidence JSONB`);
// Save once (2026-12-25, docs/context/receiving.md "Save once"): the screen sends a one-time
// code with each single-batch save. When the answer is lost and the person presses Submit
// again, the same code arrives and the server answers with the batch it already made instead
// of making a second one. NULL on every batch saved before this, and on multi-box batches.
await sql(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS commit_key TEXT`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS batches_commit_key_uidx ON batches (commit_key) WHERE commit_key IS NOT NULL`);
// Alias Cross-Listing (2026-11-20, docs/context/alias-cross-listing.md): ONE physical pair
// listed on Alias under several SKUs that are the same shoe (re-releases), to take whichever
// SKU's price is better. A sale on any SKU takes one listing down on every other.
//   cross_groups      one per shoe family the user put together by hand
//   cross_group_skus  the Alias catalogue entries in it (SKU, catalog_id, name, picture)
//   cross_pool        one row per group + size: pairs we have (qty), sold, the cost of a pair
//   cross_listings    one row per Alias listing (external_id = Alias's listing id)
//   cross_sales       one row per Alias order, unique — the watcher sees an order every poll
await sql(`
  CREATE TABLE IF NOT EXISTS cross_groups (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS cross_group_skus (
    id          BIGSERIAL PRIMARY KEY,
    group_id    BIGINT NOT NULL REFERENCES cross_groups(id) ON DELETE CASCADE,
    sku         TEXT NOT NULL,
    catalog_id  TEXT NOT NULL,
    name        TEXT,
    image       TEXT,
    sizes       JSONB,            -- { "<size label>": <the number Alias wants on a listing> }
    UNIQUE (group_id, catalog_id)
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS cross_pool (
    id          BIGSERIAL PRIMARY KEY,
    group_id    BIGINT NOT NULL REFERENCES cross_groups(id) ON DELETE CASCADE,
    size        TEXT NOT NULL,
    qty         INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
    sold        INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),
    unit_cost   NUMERIC(12,2),
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (group_id, size)
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS cross_listings (
    id            BIGSERIAL PRIMARY KEY,
    pool_id       BIGINT NOT NULL REFERENCES cross_pool(id) ON DELETE CASCADE,
    group_sku_id  BIGINT NOT NULL REFERENCES cross_group_skus(id) ON DELETE CASCADE,
    external_id   TEXT NOT NULL UNIQUE,
    size_value    NUMERIC(5,1),
    price_cents   INTEGER NOT NULL CHECK (price_cents > 0),
    status        TEXT NOT NULL CHECK (status IN ('live', 'off', 'sold', 'deleted')),
    delete_reason TEXT,
    last_error    TEXT,
    created_by    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by    TEXT,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    sold_at       TIMESTAMPTZ,
    deleted_at    TIMESTAMPTZ
  )`);
await sql(`CREATE INDEX IF NOT EXISTS cross_listings_pool_idx ON cross_listings (pool_id, status)`);
await sql(`
  CREATE TABLE IF NOT EXISTS cross_sales (
    id            BIGSERIAL PRIMARY KEY,
    pool_id       BIGINT NOT NULL REFERENCES cross_pool(id) ON DELETE CASCADE,
    listing_id    BIGINT REFERENCES cross_listings(id) ON DELETE SET NULL,
    group_sku_id  BIGINT REFERENCES cross_group_skus(id) ON DELETE SET NULL,
    order_id      TEXT NOT NULL UNIQUE,
    price_cents   INTEGER,
    payout_cents  INTEGER,
    unit_cost     NUMERIC(12,2),
    sold_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    raw           JSONB,
    notified_at   TIMESTAMPTZ,
    notify_error  TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// ⚔ PRICE COMPETE for cross-listed pairs (2026-11-20, owner: "like the one we have in pre-sell
// listing"; api/_lib/cross-compete.js). Same rules as pre-sell's (undercut $1 / match, $5
// floor under the price we set, follow the market up, 2-hour re-base, 🔒 lock) — but the unit
// is a size of a group ON ONE SKU: every SKU has its own market on Alias.
//   cross_groups.comp_enabled / comp_mode   the shoe's own switch (NULL = follow "All shoes",
//                      app_settings cross_comp_all / _all_mode)
//   cross_pool.comp_override                per size: 'on' | 'off' | NULL = follow the shoe
//   cross_comp        per size × SKU: lock_cents (the price THIS APP last set), base_cents
//                      (the price WE set — the floor is this − $5), state (the last check)
//   cross_comp_log    every move, floor hit, re-base, put-back, drift and error
await sql(`ALTER TABLE cross_groups ADD COLUMN IF NOT EXISTS comp_enabled BOOLEAN`);
await sql(`ALTER TABLE cross_groups ADD COLUMN IF NOT EXISTS comp_mode TEXT CHECK (comp_mode IN ('undercut', 'match'))`);
await sql(`ALTER TABLE cross_pool ADD COLUMN IF NOT EXISTS comp_override TEXT CHECK (comp_override IN ('on', 'off'))`);
await sql(`
  CREATE TABLE IF NOT EXISTS cross_comp (
    pool_id       BIGINT NOT NULL REFERENCES cross_pool(id) ON DELETE CASCADE,
    group_sku_id  BIGINT NOT NULL REFERENCES cross_group_skus(id) ON DELETE CASCADE,
    lock_cents    INTEGER,
    base_cents    INTEGER,
    state         JSONB NOT NULL DEFAULT '{}',
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (pool_id, group_sku_id)
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS cross_comp_log (
    id            BIGSERIAL PRIMARY KEY,
    pool_id       BIGINT REFERENCES cross_pool(id) ON DELETE CASCADE,
    group_sku_id  BIGINT REFERENCES cross_group_skus(id) ON DELETE CASCADE,
    mode          TEXT,
    market_cents  INTEGER,
    from_cents    INTEGER,
    to_cents      INTEGER,
    floor_cents   INTEGER,
    action        TEXT NOT NULL,          -- down | up | floor | rebase | restore | drift | error
    note          TEXT,
    changed       INTEGER NOT NULL DEFAULT 0,
    failed        INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS cross_comp_log_at_idx ON cross_comp_log (created_at DESC)`);
// IN TRANSIT (2026-10-10, Alex): pairs listed while still on their way, to catch the hype.
// When the warehouse RECEIVES that SKU + size, every unsold Alias/StockX listing for it is
// DELETED and the pre-sell group is told, so PH / Nikki list the real pairs properly.
// Pairs that sold in transit are only reported, not held (owner's call).
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS in_transit BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS transit_note TEXT`);       // PO / tracking / supplier, free text
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS expected_on DATE`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ`);  // set by the arrival check; NULL = still in transit
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS arrived_batch TEXT`);
// ARRIVALS BY THE PAIR (2026-10-11): the first build took ANY receive of the SKU + size as
// "arrived" and deleted every listing (37 of 213 pairs came in; 162 pairs' listings went).
// arrived_qty = pairs of this shipment received so far; released_qty = of those, the ones
// handed to normal inventory (the rest were set aside for buyers who bought in transit).
// Pre-sell can still sell qty − sold − released_qty. arrived_at = now set only once EVERY
// pair has arrived. presell_arrivals = one row per receive that counted, for the record.
// WHY a listing was deleted (owner, 2026-10-11 — "I did not delete them"): user (by
// updated_by) · sold_other (a sale on the other platform took this pair's copy down) ·
// qty_cut (pair count lowered) · arrived (the first, delete-everything arrival rule) ·
// ph_listed (PH listed the arrived pair on this platform) · platform (gone on the platform).
await sql(`ALTER TABLE presell_listings ADD COLUMN IF NOT EXISTS delete_reason TEXT`);
// Backfill, before anything below moves arrived_at; only rows without a reason.
await sql(`UPDATE presell_listings l SET delete_reason = CASE
    WHEN l.updated_by = 'arrival' THEN 'arrived'
    WHEN l.updated_by = 'system' AND s.arrived_at IS NOT NULL AND l.deleted_at >= s.arrived_at THEN 'arrived'
    WHEN l.updated_by = 'system' THEN 'sold_other'
    WHEN l.updated_by IN ('competition', 'ph-listed') THEN 'ph_listed'
    ELSE 'user' END
  FROM presell_stock s WHERE s.id = l.stock_id AND l.status = 'deleted' AND l.delete_reason IS NULL`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS arrived_qty INTEGER NOT NULL DEFAULT 0`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS released_qty INTEGER NOT NULL DEFAULT 0`);
await sql(`
  CREATE TABLE IF NOT EXISTS presell_arrivals (
    id          BIGSERIAL PRIMARY KEY,
    stock_id    BIGINT REFERENCES presell_stock(id) ON DELETE CASCADE,
    batch_code  TEXT,
    pairs       INTEGER NOT NULL,
    set_aside   INTEGER NOT NULL,
    released    INTEGER NOT NULL,
    taken_down  INTEGER NOT NULL DEFAULT 0,
    note        TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// What a pre-sell pair COST (2026-10-10): the shelf price, the supplier preset as used for
// this purchase (edited or not — a snapshot, so changing the preset later doesn't rewrite
// it), and the landed cost = shelf through that stack (src/lib/costs.js landedFromShelf).
// For projecting payout / profit when listing, and for profit once it sells.
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS shelf_price NUMERIC(12,2)`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12,2)`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS cost_stack JSONB`);
// The shelf price is a cost on its own (owner, 2026-10-25): a row with a shelf price and no
// fees used to keep its cost blank; it now costs its shelf price ("shelf only"). Idempotent —
// only rows still without a cost and without fees.
await sql(`UPDATE presell_stock SET unit_cost = shelf_price
            WHERE unit_cost IS NULL AND shelf_price IS NOT NULL AND cost_stack IS NULL`);
// Where a pre-sell pair comes FROM (2026-10-10): the supplier (usually a payout preset's
// name), the PO it was bought on (so Inbound shows the order as pre-listed) and every
// tracking number of the shipment — a supplier's pre-listed order often has many boxes.
// Editable after listing; set per SKU + size row (the editor applies to a whole SKU).
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS supplier TEXT`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS po_id BIGINT REFERENCES purchase_orders(id) ON DELETE SET NULL`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS tracking_numbers TEXT[] NOT NULL DEFAULT '{}'`);
await sql(`CREATE INDEX IF NOT EXISTS presell_stock_po_idx ON presell_stock (po_id) WHERE po_id IS NOT NULL`);
// How many of a row's pairs were pre-listed against EACH purchase order. presell_stock is one
// row per SKU + size across every purchase, so its qty can't say what one PO is good for;
// the cap ("can't pre-sell more than the order lists") is checked against this.
await sql(`
  CREATE TABLE IF NOT EXISTS presell_stock_po (
    stock_id BIGINT NOT NULL REFERENCES presell_stock(id) ON DELETE CASCADE,
    po_id    BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    qty      INT NOT NULL DEFAULT 0 CHECK (qty >= 0),
    PRIMARY KEY (stock_id, po_id)
  )`);
// Pre-sell Listings on the SUPPLIER side (2026-12-22, docs/context/presell-listings.md →
// "Supplier side"). presell_stock is one row per SKU + size for everyone, with no owner, so
// this says which SUPPLIER ACCOUNT a row belongs to — ONE owner per row, or none (= the
// team's). Written when a supplier lists a SKU + size nobody has in pre-sell stock yet. A
// supplier's page shows only their rows; they can't add pairs to a row that isn't theirs.
// Never inferred from the supplier text or a PO link.
await sql(`
  CREATE TABLE IF NOT EXISTS presell_stock_owners (
    stock_id   BIGINT NOT NULL REFERENCES presell_stock(id) ON DELETE CASCADE,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (stock_id)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS presell_stock_owners_user_idx ON presell_stock_owners (user_id)`);
// The "orders at risk" count last posted for the row — post again only when it changes.
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS at_risk_alerted INT`);
// Rows linked to a PO before this table existed: their whole qty counts against that PO
// (the only attribution there is). Idempotent — an existing (stock, PO) row is left alone.
await sql(`INSERT INTO presell_stock_po (stock_id, po_id, qty)
           SELECT id, po_id, qty FROM presell_stock WHERE po_id IS NOT NULL
           ON CONFLICT (stock_id, po_id) DO NOTHING`);
// PRE-SELL BOX CONTENTS (docs/presell-box-tracking-plan.md, owner 2026-10-24). A box = one of
// OUR labels on the PO (po_boxes; we hand every tracking number to the supplier). Suppliers mix
// sizes in a box, so a size's tracking numbers are derived from what each box holds. The
// supplier's own per-box list (po_lines with a po_box_id) always wins; THIS table is only for a
// box nobody declared — a whole-order manifest, where po_lines can't carry a box (an order
// can't mix the two). It never feeds the PO's expected/reconciliation.
//   qty NULL = "some of this size is in here, count unknown" (the split-unknown tick).
await sql(`
  CREATE TABLE IF NOT EXISTS presell_box_lines (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    po_box_id  BIGINT NOT NULL REFERENCES po_boxes(id) ON DELETE CASCADE,
    sku        TEXT NOT NULL,
    size       TEXT NOT NULL,
    qty        INT CHECK (qty IS NULL OR qty > 0),
    entered_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS presell_box_lines_key ON presell_box_lines (po_box_id, upper(sku), size)`);
// MARKET COMPETITION (owner, 2026-10-11): keep our live listings at the market's lowest ask —
// "undercut" by $1 or "match" it — never more than $5 under the price we set, and follow the
// market UP without a cap. Each size, each platform, on its own (presell-compete.js).
//   presell_comp_sku   one row per SKU switched on/off by hand, with its mode. A SKU with no
//                      row follows "All shoes" (app_settings presell_comp_all / _all_mode).
//   presell_stock.comp_override   per-size: 'on' | 'off' | NULL = follow the SKU.
//   presell_stock.comp_base_<platform>_cents   the price WE set — the floor is this − $5.
//                      Taken from the live price when the size first competes; reset when
//                      someone edits the price by hand.
//   presell_comp_log   every move (and every refusal to move), so a change on the platform
//                      that we didn't make is visible.
await sql(`
  CREATE TABLE IF NOT EXISTS presell_comp_sku (
    sku        TEXT PRIMARY KEY,
    enabled    BOOLEAN NOT NULL DEFAULT true,
    mode       TEXT NOT NULL DEFAULT 'undercut' CHECK (mode IN ('undercut', 'match')),
    updated_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS comp_override TEXT CHECK (comp_override IN ('on', 'off'))`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS comp_base_alias_cents INTEGER`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS comp_base_stockx_cents INTEGER`);
// 🔒 LOCK (owner, 2026-10-11): the price this app last set per platform. A price changed
// outside the app (Alex's Alias bulk reprice) is put back to it. NULL = adopt the live price
// at the next check (so shipping this never pushes an old price back up).
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS lock_alias_cents INTEGER`);
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS lock_stockx_cents INTEGER`);
// Last check per platform, for the screen: { alias: { market, price, action, at }, stockx: {…} }.
await sql(`ALTER TABLE presell_stock ADD COLUMN IF NOT EXISTS comp_state JSONB NOT NULL DEFAULT '{}'`);
await sql(`
  CREATE TABLE IF NOT EXISTS presell_comp_log (
    id            BIGSERIAL PRIMARY KEY,
    stock_id      BIGINT REFERENCES presell_stock(id) ON DELETE CASCADE,
    platform      TEXT NOT NULL,
    mode          TEXT,
    market_cents  INTEGER,
    from_cents    INTEGER,
    to_cents      INTEGER,
    floor_cents   INTEGER,
    action        TEXT NOT NULL,          -- down | up | hold | floor | drift | error | skip
    note          TEXT,
    changed       INTEGER NOT NULL DEFAULT 0,
    failed        INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS presell_comp_log_stock_idx ON presell_comp_log (stock_id, created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS presell_comp_log_at_idx ON presell_comp_log (created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS presell_listings_pending_idx ON presell_listings (status) WHERE status = 'pending'`);
await sql(`
  CREATE TABLE IF NOT EXISTS presell_sales (
    id           BIGSERIAL PRIMARY KEY,
    stock_id     BIGINT REFERENCES presell_stock(id) ON DELETE SET NULL,
    listing_id   BIGINT REFERENCES presell_listings(id) ON DELETE SET NULL,
    platform     TEXT NOT NULL,
    order_id     TEXT NOT NULL,
    price_cents  INTEGER,
    payout_cents INTEGER,
    sold_at      TIMESTAMPTZ,
    raw          JSONB,
    notified_at  TIMESTAMPTZ,
    notify_error TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (platform, order_id)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS presell_sales_sold_idx ON presell_sales (sold_at DESC)`);
// Fulfilment (docs/context/presell-fulfillment.md): each platform makes the UPS label AT the
// sale; we read the order back for its status, label, tracking and ship-by deadline.
//   ship_state  NULL (not read yet) | to_ship | shipped | cancelled — OUR reading of the
//               platform's own order_status (kept as-is next to it).
//   ship_docs   StockX's shipping documents (4x6 instructions, letter, label only).
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS order_status TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS ship_state TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS ship_by TIMESTAMPTZ`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS carrier TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS tracking_number TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS tracking_url TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS label_url TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS ship_docs JSONB`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS ship_state_at TIMESTAMPTZ`);
// The purchase order the sold pair was pre-listed against (the row's po_id at sale time), so
// "sold 8, arrived 5 → 3 orders at risk" can be counted per order (docs/store-orders-plan.md).
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS po_id BIGINT REFERENCES purchase_orders(id) ON DELETE SET NULL`);
await sql(`CREATE INDEX IF NOT EXISTS presell_sales_to_ship_idx ON presell_sales (ship_by) WHERE ship_state IS NULL OR ship_state = 'to_ship'`);
// 2026-11-17 — monitoring only (owner): what the WAREHOUSE has done with an order to ship.
// Neither platform reports it: a labels-PDF download stamps "printed", the rest is ticked.
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS label_printed_at TIMESTAMPTZ`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS label_printed_by TEXT`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ`);
await sql(`ALTER TABLE presell_sales ADD COLUMN IF NOT EXISTS packed_by TEXT`);
// StockX DONOTSHIP was read as "shipped" (the status was not on the cancel list); a shipped
// order is never read again, so the rows already filed that way are put right here. Idempotent.
await sql(`UPDATE presell_sales SET ship_state = 'cancelled', ship_state_at = coalesce(ship_state_at, now())
            WHERE platform = 'stockx' AND upper(order_status) IN ('DONOTSHIP', 'DO_NOT_SHIP') AND ship_state = 'shipped'`);
// Pre-sell HISTORY (owner, 2026-11-13: "when did I enter a pre-sale, what shoes and sizes"):
// one row per time pairs were ENTERED — a List new call (kind 'new'; one paste can be several
// calls, tied together by run_id) or a Stock → Pairs… raise (kind 'pairs'). `lines` = what was
// entered: [{ stock_id, sku, name, image, size, qty, alias:{ price_cents, created, failed }, stockx }].
// A snapshot — later price edits, sales and deletions never rewrite it. Entries from before
// this table are rebuilt at read time from presell_listings (listPresellHistory).
await sql(`
  CREATE TABLE IF NOT EXISTS presell_entries (
    id           BIGSERIAL PRIMARY KEY,
    run_id       TEXT,
    kind         TEXT NOT NULL DEFAULT 'new' CHECK (kind IN ('new', 'pairs')),
    activate     BOOLEAN,
    in_transit   BOOLEAN NOT NULL DEFAULT false,
    transit_note TEXT,
    expected_on  DATE,
    supplier     TEXT,
    po_id        BIGINT REFERENCES purchase_orders(id) ON DELETE SET NULL,
    lines        JSONB NOT NULL DEFAULT '[]',
    created_by   TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS presell_entries_at_idx ON presell_entries (created_at DESC)`);
// Who entered it, as an ACCOUNT (created_by is a name): a supplier's History is their own entries.
await sql(`ALTER TABLE presell_entries ADD COLUMN IF NOT EXISTS created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL`);
// One row per List new create CALL (the browser's own id for that batch), claimed BEFORE the
// work. 2026-12-12: a batch of 9 pairs of CT8012-900 size 7 reached the server TWICE, 13 s
// apart (repeated on the way — the app sends each batch once), and both ran: 9 pairs that
// don't exist were added to stock and listed live on both platforms. A call id seen before
// does nothing now. `result` = what the first one answered, once it has finished.
await sql(`
  CREATE TABLE IF NOT EXISTS presell_create_calls (
    call_id     TEXT PRIMARY KEY,
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    result      JSONB
  )`);
// Regular (non-pre-sell) sale alerts — a TEST switch (app_settings.sales_alert_all_since,
// flipped on the Sales tab). One row per marketplace order the watcher has alerted on (or
// decided not to), so every order posts once at most.
await sql(`
  CREATE TABLE IF NOT EXISTS marketplace_sales_seen (
    platform   TEXT NOT NULL,
    order_id   TEXT NOT NULL,
    order_at   TIMESTAMPTZ,
    alerted_at TIMESTAMPTZ,
    error      TEXT,
    seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (platform, order_id)
  )`);

// Shopify Reprice (PH, docs/context/shopify-reprice.md): one row per variant price the
// app actually CHANGED on Shopify — Shopify keeps no price history of its own, so this
// is the only record of who moved a live price, from what, to what, and why (market +
// markup). Written only after Shopify confirms the update.
await sql(`
  CREATE TABLE IF NOT EXISTS shopify_price_changes (
    id            BIGSERIAL PRIMARY KEY,
    variant_id    TEXT NOT NULL,
    product_id    TEXT,
    product_title TEXT,
    style         TEXT,
    size          TEXT,
    old_price     NUMERIC(10,2) NOT NULL,
    new_price     NUMERIC(10,2) NOT NULL,
    market_cents  INTEGER,
    markup_pct    NUMERIC(6,2),
    changed_by    TEXT,
    changed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_price_changes_at_idx ON shopify_price_changes (changed_at DESC)`);

// Shopify Listings (PH, docs/context/shopify-listings.md): one row per FIELD the app
// changed on Shopify — price, compare-at, title or status. Shopify keeps no history of
// these, so this is the only record of who moved a live listing, from what, to what,
// and (for a market price) why. Written only after Shopify confirms the change.
// Replaces shopify_price_changes above, which never received a row (write access wasn't
// granted until after it shipped) and is no longer written.
await sql(`
  CREATE TABLE IF NOT EXISTS shopify_listing_edits (
    id            BIGSERIAL PRIMARY KEY,
    target        TEXT NOT NULL,              -- 'variant' | 'product'
    ref_id        TEXT NOT NULL,              -- the variant or product gid
    product_id    TEXT,
    product_title TEXT,
    style         TEXT,
    size          TEXT,
    field         TEXT NOT NULL,              -- 'price' | 'compare_at' | 'title' | 'status'
    old_value     TEXT,
    new_value     TEXT,
    source        TEXT,                       -- 'market' | 'manual'
    market_cents  INTEGER,
    markup_pct    NUMERIC(6,2),
    changed_by    TEXT,
    changed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_listing_edits_at_idx ON shopify_listing_edits (changed_at DESC)`);

// eBay listings — a READ-ONLY copy of what's live on eBay (2026-10-10, docs/context/ebay-listings.md).
// One row per listing SIZE (a multi-size listing is one row per variation; a single listing
// is one row with variation_key ''). Replaced on every "Pull from eBay": a row whose
// pulled_at is older than the last pull has ended on eBay. Today DPL (Shopify → eBay) owns
// these listings; this is phase 1 of the listings hub (docs/listings-hub-plan.md).
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_listings (
    item_id        TEXT NOT NULL,
    variation_key  TEXT NOT NULL DEFAULT '',     -- the variation's SKU, else its specifics; '' = single listing
    title          TEXT,
    sku            TEXT,                         -- eBay's Custom label (DPL puts Shopify's SKU here)
    size           TEXT,                         -- from the variation's size specific
    style          TEXT,                         -- style code read from the title
    price          NUMERIC(12,2),
    currency       TEXT,
    qty_available  INT,
    qty_sold       INT,
    start_time     TIMESTAMPTZ,
    view_url       TEXT,
    pulled_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, variation_key)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_listings_style_idx ON ebay_listings (upper(style), size)`);
// The table view (2026-10-10): the listing's photo, its own Custom label (a multi-size
// listing has one above its sizes' labels), and how many people watch it.
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS image_url TEXT`);
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS item_sku TEXT`);
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS watch_count INT`);
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS listing_type TEXT`);
// Is this size's Custom label (SKU) a Shopify variant? (2026-10-10, owner.) DPL syncs Shopify →
// eBay by SKU, so an eBay size whose SKU is gone from Shopify is ORPHANED: a sale there
// deducts nothing anywhere — an oversell waiting to happen. Checked on every pull.
//   shopify_verdict: deleted | size_removed | recreated_on_ebay | recreated_not_synced | no_style
//   shopify_new_sku: the Shopify SKU(s) now used for the same style + size, when re-created
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS in_shopify BOOLEAN`);
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS shopify_verdict TEXT`);
await sql(`ALTER TABLE ebay_listings ADD COLUMN IF NOT EXISTS shopify_new_sku TEXT`);
// Every eBay listing ENDED from this app — who, when, why, and what eBay said.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_listing_ends (
    id         BIGSERIAL PRIMARY KEY,
    item_id    TEXT NOT NULL,
    title      TEXT,
    skus       TEXT,
    reason     TEXT,
    ok         BOOLEAN NOT NULL,
    error      TEXT,
    ended_by   TEXT,
    ended_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// eBay repricing through the API (2026-10-13, docs/context/ebay-api-reprice.md): one row per
// size sent to eBay — who, the price before and after, the market + markup it came from,
// and what eBay said.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_price_edits (
    id            BIGSERIAL PRIMARY KEY,
    item_id       TEXT NOT NULL,
    variation_key TEXT NOT NULL DEFAULT '',
    sku           TEXT,
    size          TEXT,
    title         TEXT,
    old_price     NUMERIC(12,2),
    new_price     NUMERIC(12,2) NOT NULL,
    market_cents  INT,
    markup_pct    NUMERIC(6,2),
    ok            BOOLEAN NOT NULL,
    error         TEXT,
    changed_by    TEXT,
    changed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_price_edits_at_idx ON ebay_price_edits (changed_at DESC)`);
// 🔒 KEEP PRICE on an eBay listing (2026-11-03, docs/context/ebay-api-reprice.md "Locks"):
// the exceptions — e.g. listed at $120 on a $60 market — that no reprice run may touch, in
// any direction. Whole listing (every size). Checked by the server on every reprice.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_price_locks (
    item_id    TEXT PRIMARY KEY,
    note       TEXT,
    locked_by  TEXT,
    locked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// STOCKX LISTINGS + REPRICE (2026-11-03, docs/context/stockx-reprice.md). Alex was editing our
// ~1,750 Direct asks one by one in StockX Pro; the Direct lowest ask sat far above the standard
// (Ship to Verify) one ($170 vs $48). `stockx_listings` = what the last pull saw: our ask + the
// market per programme for that size. A listing gone from a pull keeps its row with `ended_at`
// (sold or taken down) — so "did the price cut sell it?" can be answered afterwards.
await sql(`
  CREATE TABLE IF NOT EXISTS stockx_listings (
    listing_id      TEXT PRIMARY KEY,
    variant_id      TEXT,
    product_id      TEXT,
    product_name    TEXT,
    style_id        TEXT,
    size            TEXT,
    amount          NUMERIC(12,2),
    inventory_type  TEXT,
    sx_created_at   TIMESTAMPTZ,
    standard_lowest NUMERIC(12,2),
    direct_lowest   NUMERIC(12,2),
    flex_lowest     NUMERIC(12,2),
    highest_bid     NUMERIC(12,2),
    market_at       TIMESTAMPTZ,
    pulled_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at        TIMESTAMPTZ
  )`);
await sql(`CREATE INDEX IF NOT EXISTS stockx_listings_variant_idx ON stockx_listings (variant_id)`);
// 🔒 Keep price — a listing no reprice run may touch (same idea as ebay_price_locks).
await sql(`
  CREATE TABLE IF NOT EXISTS stockx_price_locks (
    listing_id TEXT PRIMARY KEY,
    note       TEXT,
    locked_by  TEXT,
    locked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// The reprice QUEUE and its log in one: a row per listing to change. The worker
// (stockx-reprice-worker.js) sends `queued` ones, StockX answers async (`sent` + operation id),
// then `done` / `failed`. A closed tab or a restart never loses a run.
await sql(`
  CREATE TABLE IF NOT EXISTS stockx_price_edits (
    id              BIGSERIAL PRIMARY KEY,
    listing_id      TEXT NOT NULL,
    product_name    TEXT,
    style_id        TEXT,
    size            TEXT,
    old_amount      NUMERIC(12,2),
    new_amount      NUMERIC(12,2) NOT NULL,
    standard_lowest NUMERIC(12,2),
    direct_lowest   NUMERIC(12,2),
    rule            TEXT,
    status          TEXT NOT NULL DEFAULT 'queued',
    operation_id    TEXT,
    error           TEXT,
    requested_by    TEXT,
    requested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at         TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
  )`);
await sql(`ALTER TABLE stockx_price_edits DROP CONSTRAINT IF EXISTS stockx_price_edits_status_check`);
await sql(`ALTER TABLE stockx_price_edits ADD CONSTRAINT stockx_price_edits_status_check
           CHECK (status IN ('queued','sent','done','failed','cancelled'))`);
await sql(`CREATE INDEX IF NOT EXISTS stockx_price_edits_status_idx ON stockx_price_edits (status, id)`);
await sql(`CREATE INDEX IF NOT EXISTS stockx_price_edits_listing_idx ON stockx_price_edits (listing_id, id DESC)`);
// StockX DAILY price update (2026-11-16). `stockx_teach` = what people teach the automatic run,
// per SIZE (variant — a listing id changes when the listing is re-made): never ask less than
// min_price; big_cut_ok = a big cut with no cost on file was looked at and may go.
// `stockx_daily` = one row per EST day: the picture at the market read + what the run did.
await sql(`
  CREATE TABLE IF NOT EXISTS stockx_teach (
    variant_id TEXT PRIMARY KEY,
    min_price  NUMERIC(12,2),
    big_cut_ok BOOLEAN NOT NULL DEFAULT false,
    note       TEXT,
    taught_by  TEXT,
    taught_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS stockx_daily (
    day        DATE PRIMARY KEY,
    stats      JSONB,
    auto       JSONB,
    pulled_at  TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// eBay coded coupons made / paused / resumed / deleted from here (2026-10-13,
// docs/context/ebay-coupons.md). eBay holds the coupons; this is who did what, and the
// exact request when one was created.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_coupon_log (
    id            BIGSERIAL PRIMARY KEY,
    promotion_id  TEXT,
    action        TEXT NOT NULL,              -- create | pause | resume | delete
    code          TEXT,
    name          TEXT,
    detail        JSONB,
    ok            BOOLEAN NOT NULL,
    error         TEXT,
    done_by       TEXT,
    done_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// eBay orders (2026-10-13, docs/context/ebay-orders.md): every order since the first sync
// (YTD by default), its shoes (`lines`) and its tracking (`fulfillments`), so late
// shipments show up and the sales report has the orders behind it. Synced from eBay's
// Fulfillment API; eBay stays the authority.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_orders (
    order_id          TEXT PRIMARY KEY,
    created_at        TIMESTAMPTZ NOT NULL,
    modified_at       TIMESTAMPTZ,
    buyer             TEXT,
    status            TEXT,              -- NOT_STARTED | IN_PROGRESS | FULFILLED
    payment_status    TEXT,
    cancel_state      TEXT,              -- NONE_REQUESTED | IN_PROGRESS | CANCELED
    ship_by           TIMESTAMPTZ,
    deliver_by        TIMESTAMPTZ,
    subtotal_cents    INT, shipping_cents INT, discount_cents INT, tax_cents INT, total_cents INT,
    fee_cents         INT, due_seller_cents INT, refund_cents INT,
    currency          TEXT,
    lines             JSONB NOT NULL DEFAULT '[]',
    fulfillment_count INT NOT NULL DEFAULT 0,
    fulfillments      JSONB NOT NULL DEFAULT '[]',
    synced_at         TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_orders_created_idx ON ebay_orders (created_at DESC)`);
// 2026-11-17: delivered comes from eBay itself (Trading GetOrders ActualDeliveryTime), not
// 17TRACK — eBay orders no longer spend tracking quota. delivery_checked_at = last asked.
await sql(`ALTER TABLE ebay_orders ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ`);
await sql(`ALTER TABLE ebay_orders ADD COLUMN IF NOT EXISTS delivery_checked_at TIMESTAMPTZ`);
// Every money movement on the eBay account (Finances API) — the sales report / statement.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_transactions (
    transaction_id    TEXT NOT NULL,
    transaction_type  TEXT NOT NULL,
    transaction_date  TIMESTAMPTZ NOT NULL,
    booking_entry     TEXT,              -- CREDIT | DEBIT
    amount_cents      INT NOT NULL DEFAULT 0,
    fee_cents         INT NOT NULL DEFAULT 0,
    fee_basis_cents   INT NOT NULL DEFAULT 0,
    order_id          TEXT,
    buyer             TEXT,
    status            TEXT,
    memo              TEXT,
    payout_id         TEXT,
    line_fees         JSONB NOT NULL DEFAULT '[]',
    synced_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (transaction_id, transaction_type)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_transactions_date_idx ON ebay_transactions (transaction_date)`);
// A sold shoe's photo once its listing has ended and left the pull (GetItem, once per item).
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_item_images (
    item_id     TEXT PRIMARY KEY,
    image_url   TEXT,
    checked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// SHEIN matches (2026-10-13, docs/context/shein-fix.md → "Match screen"): for a SHEIN size
// (by SHEIN's own SKU code), the Shopify variant SKU a person confirmed it should carry — or
// "delist". Feeds the fix: a confirmed match is a seller-SKU change to make on SHEIN, and
// once the export shows SHEIN carrying that SKU, the size sells Shopify's stock again.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_links (
    shein_sku       TEXT PRIMARY KEY,
    spu             TEXT,
    skc             TEXT,
    shein_size      TEXT,
    seller_sku_was  TEXT,
    link_sku        TEXT,
    decision        TEXT NOT NULL DEFAULT 'link',   -- link | delist
    source          TEXT,                           -- person | rule | ai | swap (who proposed it; a person confirmed it)
    decided_by      TEXT,
    decided_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// SHEIN live sync (2026-10-16, docs/context/shein-live-fix.md). One row per UNIT a SHEIN
// order sold (SHEIN gives every unit its own goodsId), so a sale is taken off Shopify exactly
// once (the goodsId is also Shopify's idempotency key) and put back only if SHEIN cancels it
// before it ships. `due` = this unit is ours to deduct (sold after the switch-on, or open at
// switch-on when the person chose to include those).
await sql(`
  CREATE TABLE IF NOT EXISTS shein_order_units (
    goods_id        TEXT PRIMARY KEY,
    order_no        TEXT NOT NULL,
    order_status    INT,
    unit_status     INT,                 -- newGoodsStatus: 1 pending 2 to ship 4 shipped 5 signed 6 refunded 7 to pick up 8 lost 9 rejected
    exchange_tag    INT,                 -- 1 normal · 2 swapped out · 3 swapped in · 4 swap deleted
    stock_mode      INT,                 -- 3 = ships from OUR warehouse (the only kind we touch)
    seller_sku      TEXT,
    shein_sku       TEXT,
    title           TEXT,
    price           NUMERIC(12,2),
    order_time      TIMESTAMPTZ,
    due             BOOLEAN NOT NULL DEFAULT false,
    shipped_seen    BOOLEAN NOT NULL DEFAULT false,
    shopify_variant TEXT,
    shopify_location TEXT,
    deducted_at     TIMESTAMPTZ,
    shopify_before  INT,
    restocked_at    TIMESTAMPTZ,
    note            TEXT,
    error           TEXT,
    attempts        INT NOT NULL DEFAULT 0,
    first_seen      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// When the buyer placed it. order_time is when SHEIN released it to us, which is later by an unknown gap.
await sql(`ALTER TABLE shein_order_units ADD COLUMN IF NOT EXISTS buyer_order_time TIMESTAMPTZ`);
// The size SHEIN printed on the order line (skuAttribute, US wording), kept for the pick list when
// Shopify's copy no longer has the seller SKU (docs/context/shein-live-fix.md → "Orders + pick list").
await sql(`ALTER TABLE shein_order_units ADD COLUMN IF NOT EXISTS size_attr TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS shein_order_units_sku ON shein_order_units (seller_sku)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_order_units_order ON shein_order_units (order_no)`);
// SHEIN orders written to Shopify by our own "SHEIN via Stickballman12.com" app (replaced the
// CedCommerce import, 2026-11-06). One row = one SHEIN order. The row is the guard against a
// second Shopify order: only a 'waiting' / 'failed' / long-stuck 'creating' row can be claimed.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_shopify_orders (
    order_no         TEXT PRIMARY KEY,
    state            TEXT NOT NULL DEFAULT 'creating',   -- creating | waiting | created | skipped | failed
    shopify_order_id TEXT,
    shopify_name     TEXT,
    shopify_source   TEXT,
    total            NUMERIC(12,2),
    error            TEXT,
    note             TEXT,
    attempts         INT NOT NULL DEFAULT 0,
    requested_by     TEXT,
    claimed_at       TIMESTAMPTZ,
    first_seen       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// Orders written AT THE SALE, the way DPL writes eBay's: stock_claimed = the order itself took the
// pair off Shopify; open_at_create = it went in unfulfilled and is fulfilled when SHEIN ships it.
await sql(`ALTER TABLE shein_shopify_orders ADD COLUMN IF NOT EXISTS stock_claimed BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE shein_shopify_orders ADD COLUMN IF NOT EXISTS open_at_create BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE shein_shopify_orders ADD COLUMN IF NOT EXISTS fulfilled_at TIMESTAMPTZ`);
await sql(`ALTER TABLE shein_shopify_orders ADD COLUMN IF NOT EXISTS fulfil_tries INT NOT NULL DEFAULT 0`);
// The live fix walk: one run = every SHEIN product, one at a time; one item = one SHEIN size
// as the walk found and left it. `source` = walk | push (a single Shopify change pushed) | shoe
// (SHEIN Listings → Details → Fix this shoe).
await sql(`
  CREATE TABLE IF NOT EXISTS shein_live_runs (
    id              BIGSERIAL PRIMARY KEY,
    mode            TEXT NOT NULL,       -- dry | stock | full · shoe:dry | shoe:full = ONE product (its SPU in current)
    status          TEXT NOT NULL,       -- running | done | stopped | failed | interrupted
    phase           TEXT,
    started_by      TEXT,
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    total           INT NOT NULL DEFAULT 0,
    done            INT NOT NULL DEFAULT 0,
    current         TEXT,
    counts          JSONB NOT NULL DEFAULT '{}'::jsonb,
    error           TEXT,
    stop_requested  BOOLEAN NOT NULL DEFAULT false
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS shein_live_items (
    id              BIGSERIAL PRIMARY KEY,
    run_id          BIGINT,
    source          TEXT NOT NULL DEFAULT 'walk',
    at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    spu             TEXT, skc TEXT, shein_sku TEXT, seller_sku TEXT, shein_size TEXT, product_name TEXT,
    shopify_sku     TEXT, shopify_size TEXT, shopify_product TEXT, shopify_qty INT,
    held            INT, before_qty INT, target_qty INT, after_qty INT,
    reason          TEXT, action TEXT, link_to TEXT, link_by TEXT,
    wrote           TEXT,                -- none | dry | stock | link | stock+link
    result          TEXT,                -- ok | changed | skipped | failed | mismatch
    error           TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shein_live_items_run ON shein_live_items (run_id, id)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_live_items_at ON shein_live_items (at DESC)`);
// SHEIN products (one SKC = one shoe, all sizes) the walk took off the shelf / asked SHEIN to
// delete (docs/context/shein-live-fix.md → "Delist / delete"). We re-list ONLY what we delisted.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_skc_shelf (
    skc             TEXT PRIMARY KEY,
    spu             TEXT,
    name            TEXT,
    state           TEXT NOT NULL,       -- delisted | listed | delete_requested | deleted | delete_refused
    sites           TEXT[] NOT NULL DEFAULT '{}',
    why             TEXT,
    shelf_at        TIMESTAMPTZ,         -- our last list/delist (SHEIN: 20 min between changes)
    apply_no        TEXT,                -- SHEIN's delete application
    note            TEXT,
    run_id          BIGINT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// Shopify → SHEIN stock changes not pushed yet, so a deploy/restart doesn't drop them
// (shein-live.js queuePush / resumePushes). NOT in LIVE_TABLES: it changes on every Shopify
// stock change, and no screen reads it.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_push_queue (
    sku             TEXT PRIMARY KEY,
    queued_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// ── SHEIN Listings (docs/shein-listings-plan.md, docs/context/shein-listings.md) ───────
// Shopify → SHEIN listing sync (retires 4seller). Phase 0 (probe) + Phase 1 (read-only
// dashboard) built 2026-10-27; the Phase 2+ columns are created now so later phases don't
// migrate twice. Every CHECK is defined ONCE, here (the old-enum trap).
//
// SHEIN's answers that change slowly (templates, permissions, the probe) and each SPU's last
// read (kind 'spu') — a stale entry beats none. Not live: no screen reads it directly.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_listing_cache (
    kind        TEXT NOT NULL,              -- probe | spu | spu_list | attr_template | custom_perm | …
    key         TEXT NOT NULL,
    payload     JSONB,
    fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    fetched_by  TEXT,
    PRIMARY KEY (kind, key)
  )`);
// Every listing-side SHEIN call: path, method, request (writes: the full body; reads: none),
// SHEIN's code / msg / traceId, ms, who. 90-day prune (shein-listing.js). Admin-only screen.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_api_log (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    job_id      BIGINT,
    item_id     BIGINT,
    spu         TEXT,
    source      TEXT,                       -- probe | snapshot | preview | run | …
    path        TEXT NOT NULL,
    method      TEXT,
    write       BOOLEAN NOT NULL DEFAULT false,
    dry         BOOLEAN NOT NULL DEFAULT false,
    request     JSONB,
    response    JSONB,
    http_status INT,
    code        TEXT,
    msg         TEXT,
    trace_id    TEXT,
    ms          INT,
    by          TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shein_api_log_job ON shein_api_log (job_id, id)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_api_log_spu ON shein_api_log (spu, at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_api_log_at ON shein_api_log (at DESC)`);
// One row per Shopify product (key = its gid) — or `shein:<spu>` for a SHEIN product none of
// whose sizes Shopify has. Roll-up status + counts recomputed with its variants.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_listing_products (
    shopify_product_id TEXT PRIMARY KEY,
    title           TEXT, handle TEXT, vendor TEXT, product_type TEXT, tags TEXT[] NOT NULL DEFAULT '{}', style TEXT,
    shopify_status  TEXT,
    image_url       TEXT, image_count INT, description_len INT,
    shopify_hash    TEXT,
    shopify_updated_at TIMESTAMPTZ,
    shopify_json    JSONB,
    spu             TEXT, spu_count INT NOT NULL DEFAULT 0, spu_source TEXT,
    category_id     BIGINT, product_type_id BIGINT, category_source TEXT, brand_code TEXT,
    attr_overrides  JSONB NOT NULL DEFAULT '{}'::jsonb,
    excluded        BOOLEAN NOT NULL DEFAULT false, excluded_by TEXT, excluded_at TIMESTAMPTZ,
    status          TEXT NOT NULL DEFAULT 'unknown',
    counts          JSONB NOT NULL DEFAULT '{}'::jsonb,
    blockers        JSONB NOT NULL DEFAULT '[]'::jsonb,
    review_state    INT, review_version TEXT, review_reason TEXT, review_checked_at TIMESTAMPTZ,
    synced_hash     TEXT, last_published_at TIMESTAMPTZ, last_job_id BIGINT,
    search_text     TEXT,
    computed_hash   TEXT,
    last_snapshot_at TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT shein_listing_products_status_check CHECK (status IN ('unknown','synced','not_on_shein','out_of_date','in_review','blocked','error','shein_only','excluded'))
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_products_status ON shein_listing_products (status)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_products_spu ON shein_listing_products (spu)`);
// Every status the product's counted sizes have (2026-10-27): the tiles / ?status= filter list a
// product under each of them, not only its worst (roll-up) status. NULL = computed before this.
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS size_statuses TEXT[]`);
// Phase 5 (4seller cut-over): when a product first appeared on the page, and when it first read
// Synced / In review / a named blocker / a person's "Don't list" (src/lib/sheinCutover.js
// productAnswered). NULL first_seen_at = seen before this column existed (not counted as new).
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMPTZ`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ`);
// 2026-11-17: the blockers that sit ONLY on zero-stock sizes (src/lib/sheinListings.js productReadiness) —
// shown greyed "(out of stock)"; blockers = what the shoe is judged on (its counted sizes). Filled by the
// next recompute / Refresh (every 30 min on prod); '[]' until then.
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS idle_blockers JSONB NOT NULL DEFAULT '[]'::jsonb`);
// The search (2026-11-17, normSearchText / searchTerms in src/lib/sheinListings.js — keep the character sets
// the same): search_norm = search_text lower-cased, every quote (straight / curly / prime) and comma dropped,
// whitespace collapsed; search_compact = that without spaces, dashes, underscores (a style code typed
// "DQ7659101" finds "DQ7659-101"). Generated, so they are filled at once and never drift from search_text.
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS search_norm TEXT
  GENERATED ALWAYS AS (btrim(regexp_replace(regexp_replace(lower(COALESCE(search_text, '')), '[''"‘’‚‛′″“”„,]', '', 'g'), '[[:space:]]+', ' ', 'g'))) STORED`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS search_compact TEXT
  GENERATED ALWAYS AS (regexp_replace(regexp_replace(lower(COALESCE(search_text, '')), '[''"‘’‚‛′″“”„,]', '', 'g'), '[[:space:]_-]+', '', 'g')) STORED`);
// One row per Shopify variant (row_key = its gid) or per SHEIN-only size (row_key = shein:<skuCode>).
// shein_sku is NOT unique at the DB level: the compute assigns each SHEIN SKU to one row, and a
// SKU moving between products mid-batch must not trip a constraint (Build log).
await sql(`
  CREATE TABLE IF NOT EXISTS shein_listing_variants (
    id              BIGSERIAL PRIMARY KEY,
    row_key         TEXT NOT NULL UNIQUE,
    shopify_variant_id TEXT UNIQUE,
    shopify_product_id TEXT NOT NULL,
    seller_sku      TEXT, shopify_size TEXT, size_key TEXT,
    shopify_price   NUMERIC(12,2), shopify_compare_at NUMERIC(12,2), shopify_qty INT, shopify_barcode TEXT, shopify_weight_g INT,
    spu             TEXT, skc TEXT, shein_sku TEXT, shein_seller_sku TEXT, shein_size TEXT,
    shein_size_value_id BIGINT, shein_size_custom TEXT,
    shein_price     NUMERIC(12,2), shein_mall_state INT, shein_shelf_status TEXT, shein_qty INT,
    match           TEXT NOT NULL DEFAULT 'none',
    status          TEXT NOT NULL DEFAULT 'unknown',
    blockers        JSONB NOT NULL DEFAULT '[]'::jsonb,
    diffs           JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes           JSONB NOT NULL DEFAULT '[]'::jsonb,
    size_plan       JSONB,
    target_hash     TEXT, synced_hash TEXT, synced_fields JSONB,
    review_state    INT,
    excluded        BOOLEAN NOT NULL DEFAULT false, excluded_by TEXT, excluded_at TIMESTAMPTZ,
    last_error      JSONB,
    last_job_item_id BIGINT,
    sort            INT NOT NULL DEFAULT 0,
    computed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT shein_listing_variants_match_check CHECK (match IN ('sku','link','published','none')),
    CONSTRAINT shein_listing_variants_status_check CHECK (status IN ('unknown','synced','not_on_shein','out_of_date','in_review','blocked','error','shein_only','excluded'))
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_variants_product ON shein_listing_variants (shopify_product_id, sort)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_variants_spu ON shein_listing_variants (spu)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_variants_status ON shein_listing_variants (status)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_variants_sku ON shein_listing_variants (seller_sku)`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_variants_shein_sku ON shein_listing_variants (shein_sku)`);
// Our size → SHEIN's value id, or a custom spelling a PERSON confirmed (a custom value is
// store-wide and permanent on SHEIN). category_id 0 = any category. Never the nearest size.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_size_map (
    id              BIGSERIAL PRIMARY KEY,
    category_id     BIGINT NOT NULL DEFAULT 0,
    attribute_id    BIGINT NOT NULL DEFAULT 0,
    size_key        TEXT NOT NULL,
    attribute_value_id BIGINT,
    custom_value    TEXT,
    shein_label     TEXT,
    foot_length     NUMERIC(8,2),
    source          TEXT NOT NULL DEFAULT 'person',
    verified        BOOLEAN NOT NULL DEFAULT false,
    note            TEXT,
    set_by          TEXT,
    set_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT shein_size_map_key UNIQUE (category_id, attribute_id, size_key),
    CONSTRAINT shein_size_map_value_check CHECK (attribute_value_id IS NOT NULL OR custom_value IS NOT NULL),
    CONSTRAINT shein_size_map_source_check CHECK (source IN ('exact','person','custom_created'))
  )`);
// Server jobs (snapshot · probe · preview · run · recheck): claimed with a 3-minute lease +
// heartbeat, resumable after a restart. At most ONE queued/running job (the partial unique index).
await sql(`
  CREATE TABLE IF NOT EXISTS shein_listing_jobs (
    id              BIGSERIAL PRIMARY KEY,
    kind            TEXT NOT NULL,
    mode            TEXT NOT NULL DEFAULT 'dry',
    status          TEXT NOT NULL DEFAULT 'queued',
    preview_job_id  BIGINT,
    scope           JSONB NOT NULL DEFAULT '{}'::jsonb,
    started_by      TEXT, confirmed_by TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at      TIMESTAMPTZ,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    lease_owner     TEXT, lease_until TIMESTAMPTZ,
    phase           TEXT, total INT NOT NULL DEFAULT 0, done INT NOT NULL DEFAULT 0, current TEXT,
    counts          JSONB NOT NULL DEFAULT '{}'::jsonb,
    error           TEXT,
    stop_requested  BOOLEAN NOT NULL DEFAULT false,
    resumes         INT NOT NULL DEFAULT 0,
    CONSTRAINT shein_listing_jobs_kind_check CHECK (kind IN ('snapshot','probe','preview','run','recheck')),
    CONSTRAINT shein_listing_jobs_mode_check CHECK (mode IN ('dry','run')),
    CONSTRAINT shein_listing_jobs_status_check CHECK (status IN ('queued','running','awaiting_confirm','done','stopped','failed','interrupted'))
  )`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS shein_listing_jobs_one_active ON shein_listing_jobs ((true)) WHERE status IN ('queued','running')`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_jobs_recent ON shein_listing_jobs (id DESC)`);
await sql(`
  CREATE TABLE IF NOT EXISTS shein_listing_job_items (
    id              BIGSERIAL PRIMARY KEY,
    job_id          BIGINT NOT NULL REFERENCES shein_listing_jobs(id) ON DELETE CASCADE,
    seq             INT NOT NULL DEFAULT 0,
    shopify_product_id TEXT,
    spu             TEXT,
    op              TEXT NOT NULL,
    variant_ids     TEXT[] NOT NULL DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'pending',
    attempts        INT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ,
    body            JSONB, body_hash TEXT,
    idem_key        TEXT UNIQUE,
    response        JSONB, version TEXT, trace_id TEXT, error TEXT,
    blockers        JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT shein_listing_job_items_status_check CHECK (status IN ('pending','sending','sent','in_review','done','skipped','deferred','changed','failed'))
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_job_items_job ON shein_listing_job_items (job_id, seq)`);
// The ops a job item may carry — ONE definition, re-applied on every run (2026-11-11: + 'photos', replace a live shoe's photos;
// 2026-11-14: + 'model', correct a live shoe's Product Model).
const SHEIN_ITEM_OPS = ['read', 'add_sku', 'edit', 'price', 'mall_state', 'publish', 'seller_sku', 'recheck', 'photos', 'model'];
await sql(`ALTER TABLE shein_listing_job_items DROP CONSTRAINT IF EXISTS shein_listing_job_items_op_check`);
await sql(`ALTER TABLE shein_listing_job_items ADD CONSTRAINT shein_listing_job_items_op_check CHECK (op IN (${SHEIN_ITEM_OPS.map((o) => `'${o}'`).join(',')}))`);
// Phase 2 (add sizes, 2026-10-27): the per-product plan a person reads (sizes / relinks / skipped),
// SHEIN's review follow-up, and the transport-retry count (business refusals are never retried).
await sql(`ALTER TABLE shein_listing_job_items ADD COLUMN IF NOT EXISTS plan JSONB`);
await sql(`ALTER TABLE shein_listing_job_items ADD COLUMN IF NOT EXISTS retries INT NOT NULL DEFAULT 0`);
await sql(`ALTER TABLE shein_listing_job_items ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ`);
await sql(`ALTER TABLE shein_listing_job_items ADD COLUMN IF NOT EXISTS sku_codes JSONB`);
await sql(`ALTER TABLE shein_listing_job_items ADD COLUMN IF NOT EXISTS document_state INT`);
await sql(`ALTER TABLE shein_listing_job_items ADD COLUMN IF NOT EXISTS review_checked_at TIMESTAMPTZ`);
// security H1: who resumed a job (a run job's confirmed_by is the approver and is never overwritten)
await sql(`ALTER TABLE shein_listing_jobs ADD COLUMN IF NOT EXISTS resumed_by TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_job_items_open ON shein_listing_job_items (status, spu) WHERE status IN ('sending','sent','in_review','deferred')`);
// ── SHEIN Listings Phase 4 (publish brand-new products; scratchpad spec phase4-spec.md) ──────
// Person-set maps (DB only, never a SHEIN write): Shopify product type + size group → SHEIN leaf
// category (D7); per SHEIN product type the product attributes (never automatic, §3.1); Shopify
// vendor → SHEIN brand_code (D5). D6's box size / weight defaults live in app_settings
// (`shein_box_defaults`), "unconfirmed" until a person saves them.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_category_map (
    shopify_product_type TEXT NOT NULL,
    size_group      TEXT NOT NULL,
    category_id     BIGINT NOT NULL,
    product_type_id BIGINT NOT NULL,
    category_path   TEXT,
    suggestion      JSONB,
    set_by          TEXT, set_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (shopify_product_type, size_group),
    CONSTRAINT shein_category_map_group_check CHECK (size_group IN ('adult','women','youth','child','toddler'))
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS shein_attr_defaults (
    product_type_id BIGINT NOT NULL,
    attribute_id    BIGINT NOT NULL,
    scope           TEXT NOT NULL DEFAULT 'product',
    value_ids       BIGINT[] NOT NULL DEFAULT '{}',
    extra_values    TEXT[] NOT NULL DEFAULT '{}',
    stale           BOOLEAN NOT NULL DEFAULT false,
    set_by          TEXT, set_at TIMESTAMPTZ NOT NULL DEFAULT now(), template_seen_at TIMESTAMPTZ,
    PRIMARY KEY (product_type_id, attribute_id, scope),
    CONSTRAINT shein_attr_defaults_scope_check CHECK (scope IN ('product','box'))
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS shein_brand_map (
    vendor      TEXT PRIMARY KEY,          -- lower-cased Shopify vendor
    brand_code  TEXT NOT NULL,
    brand_name  TEXT,
    set_by      TEXT, set_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// D5 (review F2): a vendor a person marked "no brand" (a real generic product) goes up without a
// brand_code; refused for known brands (src/lib/sheinPublish.js KNOWN_BRANDS). brand_code is then NULL.
await sql(`ALTER TABLE shein_brand_map ADD COLUMN IF NOT EXISTS no_brand BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE shein_brand_map ALTER COLUMN brand_code DROP NOT NULL`);
// Per product: a person-shortened title, the SKC colour value (main_attribute_status 3), "use PH
// edited photos", an admin's "Publish again" after a rejection.
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS title_override TEXT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS skc_value_id BIGINT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS use_ph_photos BOOLEAN NOT NULL DEFAULT false`);
// Per shoe (2026-11-11): a person picks THIS shoe's SHEIN category while fixing it (wins over the product
// type's map); its own SHEIN details live in attr_overrides ({ "<attributeId>": { ptid, valueIds, extraValues, by, at } }).
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS category_pick_id BIGINT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS category_pick_ptid BIGINT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS category_pick_path TEXT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS category_pick_by TEXT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS category_pick_at TIMESTAMPTZ`);
// "Leave this photo out" (2026-11-11): photo keys (URL without ?query) the publish never sends to SHEIN
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS photo_skip TEXT[] NOT NULL DEFAULT '{}'`);
// Clean photos (2026-11-14): which photos SHEIN gets. NULL = automatic (the clean photos — the brand tool's
// cutouts on white — when the style has any), true = clean on, false = a person switched them off (then
// use_ph_photos picks PH edited vs Shopify). docs/context/shein-listings.md → "Clean photos".
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS clean_photos BOOLEAN`);
// The transparent cutout of each shoe angle the brand tool made (R2 listings/<sku>/_cut/…png), one per
// (sku, angle). Recorded at the brand tool's Upload (origin 'brand', how 'upload'); for shoes branded before
// that, found on R2 and matched to the uploaded set (origin 'recovered', how 'checked' = the picture matched
// the branded photo of that angle · 'timestamp' = staging order only). Kept OUT of product_photos on purpose:
// every thumbnail / photo_count / receiving query reads product_photos without a source filter.
await sql(`
  CREATE TABLE IF NOT EXISTS product_cutouts (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku         TEXT NOT NULL,
    angle       TEXT NOT NULL,            -- side | diagonal | top | outsole | rear
    url         TEXT NOT NULL,
    origin      TEXT NOT NULL DEFAULT 'brand',
    how         TEXT NOT NULL DEFAULT 'upload',
    taken_at    TIMESTAMPTZ,
    created_by  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS product_cutouts_sku_angle_idx ON product_cutouts (sku, angle)`);
// What a cutout SHOWS (2026-11-14): its silhouette { ar, fill, topM, botM, gap } → viewOf (side / sole / pair). The
// slot it is filed under is only PH's brand-tool slot (often not the view); SHEIN's main photo must be a side view.
await sql(`ALTER TABLE product_cutouts ADD COLUMN IF NOT EXISTS shape JSONB`);
// A person's pick of the clean photo SHEIN shows first (photo key) — wins over the automatic side-view pick.
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS clean_main TEXT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS publish_again_by TEXT`);
await sql(`ALTER TABLE shein_listing_products ADD COLUMN IF NOT EXISTS publish_again_at TIMESTAMPTZ`);
// SHEIN image conversion (transform-pic) is an ASSET call: it makes a SHEIN-hosted URL, changes no product.
await sql(`ALTER TABLE shein_api_log ADD COLUMN IF NOT EXISTS asset BOOLEAN NOT NULL DEFAULT false`);
// ── SHEIN Listings, stage 2 of the page fixes (2026-11-17; docs/context/shein-listings.md → "The status engine") ──
// The job statuses — ONE definition, re-applied on every run (+ 'expired': a preview not confirmed within 24 h).
const SHEIN_JOB_STATUSES = ['queued', 'running', 'awaiting_confirm', 'done', 'stopped', 'failed', 'interrupted', 'expired'];
await sql(`ALTER TABLE shein_listing_jobs DROP CONSTRAINT IF EXISTS shein_listing_jobs_status_check`);
await sql(`ALTER TABLE shein_listing_jobs ADD CONSTRAINT shein_listing_jobs_status_check CHECK (status IN (${SHEIN_JOB_STATUSES.map((s) => `'${s}'`).join(',')}))`);
// A person's "this price is right" for ONE size whose price is far from the shoe's other sizes (price_outlier):
// { price, by, at } — it only counts for that exact price (a new price asks again). NULL = not confirmed.
await sql(`ALTER TABLE shein_listing_variants ADD COLUMN IF NOT EXISTS price_ok JSONB`);
// The listing log: what a PERSON (or a rule) changed on our side — a size's error cleared by hand (clear_error) or by
// SHEIN approving the shoe's new photos / model (auto_clear_error), a price confirmed (price_ok), a one-off fix.
// Never a SHEIN call (those are shein_api_log). The drawer reads it (GET ?product= → actions) — so it is LIVE.
await sql(`
  CREATE TABLE IF NOT EXISTS shein_listing_actions (
    id                 BIGSERIAL PRIMARY KEY,
    at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    by                 TEXT,
    action             TEXT NOT NULL,
    shopify_product_id TEXT,
    row_keys           TEXT[] NOT NULL DEFAULT '{}',
    detail             JSONB NOT NULL DEFAULT '{}'::jsonb
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_actions_product ON shein_listing_actions (shopify_product_id, id DESC)`);
// "Rejected by SHEIN" reads the latest run item per (shoe, op) — skip the ~34k snapshot 'read' items a day.
await sql(`CREATE INDEX IF NOT EXISTS shein_listing_job_items_product_op ON shein_listing_job_items (shopify_product_id, op, id) WHERE op <> 'read'`);
// One-off (idempotent — a second run finds nothing): the size errors no rule could clear before 2026-11-17 (an approved
// photo / Product Model change; a size on SHEIN whose error came from a send that tried to ADD it). The SQL + why:
// api/_lib/shein-listing-oneoffs.js. Each clearing is written to shein_listing_actions.
{
  const { STALE_REJECTIONS_SQL } = await import('../api/_lib/shein-listing-oneoffs.js');
  const c0 = (await pool.query(STALE_REJECTIONS_SQL, [null])).rows[0] || {};
  if (c0.sizes) console.log(`SHEIN Listings one-off: cleared ${c0.sizes} stale size error(s) on ${c0.shoes} shoe(s) — recount (a Refresh, or any Setup save) to show it`);
}

// ── Order cancellations (docs/context/cancellations.md) ─────────────────────────────
// The warehouse sends the bot a picture of an order to cancel; it is read on our server and
// RECORDED (since 2026-11-12 there is no review step). One row per ORDER (a screenshot of three orders is three
// rows sharing one photo). order_key = the number with punctuation stripped, upper-cased —
// the duplicate guard: one live row per number (a rejected row doesn't count).
await sql(`
  CREATE TABLE IF NOT EXISTS cancellations (
    id                BIGSERIAL PRIMARY KEY,
    status            TEXT NOT NULL DEFAULT 'to_review',
    platform          TEXT,
    order_number      TEXT,
    order_key         TEXT,
    sku               TEXT,
    size              TEXT,
    product           TEXT,
    reason            TEXT,
    note              TEXT,
    flags             TEXT[] NOT NULL DEFAULT '{}',
    ai_confidence     NUMERIC,
    ai_raw            JSONB,
    source            TEXT NOT NULL DEFAULT 'telegram',
    photo_id          BIGINT,
    sent_by_user_id   BIGINT,
    sent_by           TEXT,
    tg_chat_id        BIGINT,
    tg_message_id     BIGINT,
    verified_by       TEXT,
    verified_at       TIMESTAMPTZ,
    submitted_by      TEXT,
    submitted_at      TIMESTAMPTZ,
    platform_ref      TEXT,
    rejected_reason   TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// 2026-11-12 (owner: "no verification anymore — just record it"): a row is simply
// RECORDED. `status` no longer drives anything: new rows keep the old default 'to_review'
// (deliberately NOT a new value — the check below is one definition, and adding a value an
// older db-setup doesn't know would make that older script die re-adding its constraint on
// any rollback / shared dev database: the "old-enum time bomb"). 'rejected' now means
// REMOVED (not an order to cancel) — never listed, never in a message. details_from = where
// the shoe name / SKU / size came from (our eBay / SHEIN / pre-sell order, the label, the
// catalogue); order_match = the source of OUR order the number matched ('ebay' | 'shein' |
// 'presell'), i.e. the number is confirmed.
await sql(`ALTER TABLE cancellations ADD COLUMN IF NOT EXISTS details_from TEXT`);
await sql(`ALTER TABLE cancellations ADD COLUMN IF NOT EXISTS order_match TEXT`);
await sql(`ALTER TABLE cancellations DROP CONSTRAINT IF EXISTS cancellations_status_check`);
await sql(`ALTER TABLE cancellations ADD CONSTRAINT cancellations_status_check
             CHECK (status IN ('to_review','verified','submitted','rejected'))`);
await sql(`CREATE INDEX IF NOT EXISTS cancellations_created_idx ON cancellations (created_at DESC)`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS cancellations_live_key_uq
             ON cancellations (order_key) WHERE order_key IS NOT NULL AND status <> 'rejected'`);
await sql(`CREATE INDEX IF NOT EXISTS cancellations_status_idx ON cancellations (status, created_at DESC)`);
// The pictures themselves. In R2 when it is configured (r2_key); otherwise the bytes live
// here (downscaled JPEG, ~100–200 KB). tg_* = the Telegram message it came from, so a
// re-sent update (Telegram retries anything not answered in time) is the same photo.
await sql(`
  CREATE TABLE IF NOT EXISTS cancellation_photos (
    id              BIGSERIAL PRIMARY KEY,
    r2_key          TEXT,
    bytes           BYTEA,
    content_type    TEXT NOT NULL DEFAULT 'image/jpeg',
    caption         TEXT,
    tg_chat_id      BIGINT,
    tg_message_id   BIGINT,
    read_status     TEXT NOT NULL DEFAULT 'pending',
    read_error      TEXT,
    sent_by_user_id BIGINT,
    sent_by         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS cancellation_photos_tg_uq
             ON cancellation_photos (tg_chat_id, tg_message_id) WHERE tg_message_id IS NOT NULL`);
// One reply per BATCH (2026-11-12): the webhook writes the photo row BEFORE it answers
// Telegram, with the file id, so a restart mid-read can still fetch and read it; replied_at
// is claimed compare-and-set by whoever sends the batch's reply (the live batcher, or the
// recovery sweep after a restart), so a reply is sent once. result = what filing it gave
// (row ids, duplicates, error) — the reply is built from it. platform = what the sender
// named for it, kept for a re-read after a restart.
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS tg_file_id TEXT`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS media_group_id TEXT`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS platform TEXT`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS result JSONB`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS cancellation_photos_unreplied_idx
             ON cancellation_photos (created_at) WHERE replied_at IS NULL AND tg_file_id IS NOT NULL`);
await sql(`
  CREATE TABLE IF NOT EXISTS cancellation_events (
    id               BIGSERIAL PRIMARY KEY,
    cancellation_id  BIGINT NOT NULL REFERENCES cancellations(id) ON DELETE CASCADE,
    action           TEXT NOT NULL,
    actor            TEXT,
    detail           TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS cancellation_events_idx ON cancellation_events (cancellation_id, created_at)`);
// The forgiving upload flows (2026-11-20):
//   as_file           = sent with Telegram's "Send as File" (uncompressed, full resolution)
//   held_at           = a photo that came with NO platform: waiting for a tap on the picker
//                       (or a platform command). Cleared compare-and-set by whoever releases it.
//   prompt_message_id = the bot's "Which platform?" message for it — the tap finds its photos
//                       by this, and the batch summary is written INTO that message
//   reply_message_id  = the bot's summary message — "Void Batch" finds the batch by this
//   voided_at         = the batch was voided from Telegram (its rows are status 'rejected')
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS as_file BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS held_at TIMESTAMPTZ`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS prompt_message_id BIGINT`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS reply_message_id BIGINT`);
await sql(`ALTER TABLE cancellation_photos ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS cancellation_photos_held_idx
             ON cancellation_photos (tg_chat_id, held_at) WHERE held_at IS NOT NULL`);
await sql(`CREATE INDEX IF NOT EXISTS cancellation_photos_reply_idx
             ON cancellation_photos (tg_chat_id, reply_message_id) WHERE reply_message_id IS NOT NULL`);
// "/alias, then the photos": the platform a person in a chat (key 'chat:<chat>:<telegram
// user>') or an album ('album:<media_group_id>') named last, and the note typed after the
// command ("/ebay wrong size shipped"). Good for 90 seconds, restarted by every photo that
// uses it (useCancellationCtx).
await sql(`
  CREATE TABLE IF NOT EXISTS cancellation_tg_ctx (
    key       TEXT PRIMARY KEY,
    platform  TEXT NOT NULL,
    set_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`ALTER TABLE cancellation_tg_ctx ADD COLUMN IF NOT EXISTS note TEXT`);

// ── Inbound issues (docs/context/inbound-issues.md) ──────────────────────────────────
// A problem found at receiving (damaged parcel, short count, wrong / creased pair) used to
// be a note on the batch and a box set aside until the owner visited. Each one is now a
// CASE the PH team owns from report to resolution. One row per ISSUE: a shipment issue
// (shipment_issue_id) or one flagged pair (item_id / vin). The shipment facts are COPIED
// in at report time (supplier, tracking, PO, batch, box; the pair's SKU/size/cost) so the
// record still answers "who do we claim from?" after a batch is merged or a pair removed;
// the list reads the live rows first and falls back to these.
await sql(`ALTER TABLE shipment_issues ADD COLUMN IF NOT EXISTS photos TEXT[] NOT NULL DEFAULT '{}'`);
await sql(`
  CREATE TABLE IF NOT EXISTS inbound_issues (
    id                 BIGSERIAL PRIMARY KEY,
    scope              TEXT NOT NULL,
    type               TEXT NOT NULL,
    description        TEXT,
    expected_count     INT,
    received_count     INT,
    photos             TEXT[] NOT NULL DEFAULT '{}',
    batch_id           BIGINT REFERENCES batches(id) ON DELETE SET NULL,
    box_id             BIGINT REFERENCES batch_boxes(id) ON DELETE SET NULL,
    item_id            BIGINT REFERENCES items(id) ON DELETE SET NULL,
    shipment_issue_id  BIGINT REFERENCES shipment_issues(id) ON DELETE SET NULL,
    vin                TEXT,
    supplier           TEXT,
    tracking_number    TEXT,
    po_id              BIGINT,
    po_code            TEXT,
    batch_code         TEXT,
    box_number         INT,
    sku                TEXT,
    size               TEXT,
    product            TEXT,
    cost               NUMERIC(12,2),
    held_from_status   TEXT,
    status             TEXT NOT NULL DEFAULT 'open',
    owner_user_id      BIGINT,
    owner              TEXT,
    claimed_at         TIMESTAMPTZ,
    supplier_ref       TEXT,
    warehouse_task     TEXT,
    warehouse_task_by  TEXT,
    warehouse_task_at  TIMESTAMPTZ,
    warehouse_done_by  TEXT,
    warehouse_done_at  TIMESTAMPTZ,
    outcome            TEXT,
    refund_amount      NUMERIC(12,2),
    disposition        TEXT,
    resolution_note    TEXT,
    resolved_by        TEXT,
    resolved_at        TIMESTAMPTZ,
    source             TEXT NOT NULL DEFAULT 'receiving',
    reported_by        TEXT,
    reported_by_user_id BIGINT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_activity_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// What we ASKED the supplier for — beside refund_amount (what came back), so a short
// refund shows as a gap instead of reading as "refunded" (inbound-issues.md).
await sql(`ALTER TABLE inbound_issues ADD COLUMN IF NOT EXISTS claim_amount NUMERIC(12,2)`);
// A manifest discrepancy report (manifest-reports.md): what the paper in the parcel lists
// against what the box holds — { origin, store, orderNumber, lines:[{shoe,size,listed,got}],
// boxPhotos, manifestPhotos }. NULL on every other case.
await sql(`ALTER TABLE inbound_issues ADD COLUMN IF NOT EXISTS manifest JSONB`);
// The warehouse declared this pair NOT SELLABLE when it flagged it (inbound-issues.md): the case
// still goes to PH for the claim, but the pair must never come back to listing by itself.
await sql(`ALTER TABLE inbound_issues ADD COLUMN IF NOT EXISTS not_sellable BOOLEAN NOT NULL DEFAULT false`);
// "Find the order email" on a case (2026-12-10): what the mailboxes said for the order number
// a person typed — the shoes on the order, the parcels sent. The newest search only.
await sql(`ALTER TABLE inbound_issues ADD COLUMN IF NOT EXISTS order_lookup JSONB`);
// The merchants offered in that dialog: the common ones + whatever the team adds.
await sql(`
  CREATE TABLE IF NOT EXISTS order_merchants (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name       TEXT NOT NULL,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS order_merchants_name_idx ON order_merchants (lower(name))`);
await sql(`
  INSERT INTO order_merchants (name) VALUES ('Nike'), ('Adidas'), ('Foot Locker'), ('JD Sports'), ('Champs Sports')
  ON CONFLICT (lower(name)) DO NOTHING
`);
await sql(`CREATE INDEX IF NOT EXISTS inbound_issues_type_idx ON inbound_issues (type, status)`);
await sql(`ALTER TABLE inbound_issues DROP CONSTRAINT IF EXISTS inbound_issues_status_check`);
await sql(`ALTER TABLE inbound_issues ADD CONSTRAINT inbound_issues_status_check
             CHECK (status IN ('open','in_progress','waiting','resolved'))`);
await sql(`ALTER TABLE inbound_issues DROP CONSTRAINT IF EXISTS inbound_issues_scope_check`);
await sql(`ALTER TABLE inbound_issues ADD CONSTRAINT inbound_issues_scope_check CHECK (scope IN ('shipment','pair'))`);
await sql(`CREATE INDEX IF NOT EXISTS inbound_issues_status_idx ON inbound_issues (status, created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS inbound_issues_batch_idx ON inbound_issues (batch_id)`);
await sql(`CREATE INDEX IF NOT EXISTS inbound_issues_item_idx ON inbound_issues (item_id)`);
// One case per recorded shipment issue: a retried commit can't open it twice.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS inbound_issues_shipment_issue_uq
             ON inbound_issues (shipment_issue_id) WHERE shipment_issue_id IS NOT NULL`);
await sql(`
  CREATE TABLE IF NOT EXISTS inbound_issue_events (
    id         BIGSERIAL PRIMARY KEY,
    issue_id   BIGINT NOT NULL REFERENCES inbound_issues(id) ON DELETE CASCADE,
    action     TEXT NOT NULL,
    actor      TEXT,
    detail     TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS inbound_issue_events_idx ON inbound_issue_events (issue_id, created_at)`);

// Stock Check + My Scans (docs/context/inventory.md "Stock Check"). Every scan the Stock
// Check screen makes is recorded HERE by the server, and a count's tally is the server's —
// the browser never says what was counted, so a report can't be edited into agreement.
await sql(`
  CREATE TABLE IF NOT EXISTS stock_counts (
    id              BIGSERIAL PRIMARY KEY,
    username        TEXT NOT NULL,
    user_name       TEXT,
    sku             TEXT NOT NULL,
    size            TEXT NOT NULL,
    name            TEXT,
    vin_only        BOOLEAN NOT NULL DEFAULT false,
    expected_start  INTEGER,
    expected_end    INTEGER,
    counted         INTEGER,
    status          TEXT NOT NULL DEFAULT 'open',
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ
  )
`);
await sql(`ALTER TABLE stock_counts DROP CONSTRAINT IF EXISTS stock_counts_status_check`);
await sql(`ALTER TABLE stock_counts ADD CONSTRAINT stock_counts_status_check CHECK (status IN ('open','finished','cancelled'))`);
await sql(`CREATE INDEX IF NOT EXISTS stock_counts_user_idx ON stock_counts (username, started_at DESC)`);
await sql(`
  CREATE TABLE IF NOT EXISTS stock_check_scans (
    id           BIGSERIAL PRIMARY KEY,
    username     TEXT NOT NULL,
    user_name    TEXT,
    count_id     BIGINT REFERENCES stock_counts(id) ON DELETE CASCADE,
    code         TEXT NOT NULL,
    kind         TEXT,
    via          TEXT,
    sku          TEXT,
    size         TEXT,
    name         TEXT,
    vin          TEXT,
    item_status  TEXT,
    verdict      TEXT,
    shopify_qty  INTEGER,
    counted      BOOLEAN NOT NULL DEFAULT false,
    undone       BOOLEAN NOT NULL DEFAULT false,
    note         TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS stock_check_scans_user_idx ON stock_check_scans (username, created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS stock_check_scans_count_idx ON stock_check_scans (count_id, created_at)`);
// One pair counts once per count, whatever two tabs or a double-fired gun send at once.
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS stock_check_scans_vin_once
             ON stock_check_scans (count_id, vin) WHERE counted AND NOT undone AND vin IS NOT NULL`);

// ── Full warehouse recount (docs/context/recount.md) ───────────────────────────────────
// One row per count (the Dec 30–31, 2026 year-end count is the first). ONE count is open at
// a time. `batch_id` = the batch every pair that got a NEW sticker during the count is filed
// under (kind 'existing': counted in, never received). `close_summary` = the numbers at the
// moment it was closed, kept so the page can still say them after the stock moved on.
await sql(`
  CREATE TABLE IF NOT EXISTS recounts (
    id             BIGSERIAL PRIMARY KEY,
    name           TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'open',
    batch_id       BIGINT,
    started_by     TEXT,
    started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    closed_by      TEXT,
    closed_at      TIMESTAMPTZ,
    close_summary  JSONB
  )
`);
await sql(`ALTER TABLE recounts DROP CONSTRAINT IF EXISTS recounts_status_check`);
// 'discarded' (2026-12-16): a count thrown away by an admin - everything it took out was put
// back and its counted marks cleared; the row and its scan log are kept as the record.
await sql(`ALTER TABLE recounts ADD CONSTRAINT recounts_status_check CHECK (status IN ('open','closed','discarded'))`);
await sql(`ALTER TABLE recounts ADD COLUMN IF NOT EXISTS discarded_by TEXT`);
await sql(`ALTER TABLE recounts ADD COLUMN IF NOT EXISTS discarded_at TIMESTAMPTZ`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS recounts_one_open ON recounts ((true)) WHERE status = 'open'`);
// Every scan the Recount screen makes that DID something, and every one it refused —
// append-only, written by the server. `result`:
//   counted        the pair's own sticker was scanned and a person said it is on the right shoe:
//                  counted where the counter is (`site`)
//   moved          (shelf flow, before 2026-12-15) counted, scanned again on another shelf
//   retired        a sticker that was on the wrong shoe: its record removed (Deleted archive)
//   new_sticker    a pair that got a new sticker (reason says why)
//   refused        not counted, `note` says why (sold and waiting to ship, a box barcode scanned
//                  before the sticker, a sticker shown and cancelled or never answered, …)
//   site_moved     an admin corrected the location of one person's scans (`note` says how many,
//                  from where, to where)
// `item_id` is NOT a foreign key: a retired sticker's row is gone, and the scan still happened.
await sql(`
  CREATE TABLE IF NOT EXISTS recount_scans (
    id             BIGSERIAL PRIMARY KEY,
    recount_id     BIGINT NOT NULL REFERENCES recounts(id) ON DELETE CASCADE,
    result         TEXT NOT NULL,
    reason         TEXT,
    checked_by     TEXT,
    vin            TEXT,
    item_id        BIGINT,
    sku            TEXT,
    size           TEXT,
    name           TEXT,
    upc            TEXT,
    replaced_vin   TEXT,
    location_id    BIGINT,
    location_code  TEXT,
    note           TEXT,
    username       TEXT,
    user_name      TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
await sql(`CREATE INDEX IF NOT EXISTS recount_scans_recount_idx ON recount_scans (recount_id, created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS recount_scans_vin_idx ON recount_scans (vin)`);
// What closing a count took out of live stock, and what each pair was before — so a close
// made by mistake can be put back exactly (Undo close), pair by pair.
await sql(`
  CREATE TABLE IF NOT EXISTS recount_not_found (
    recount_id          BIGINT NOT NULL REFERENCES recounts(id) ON DELETE CASCADE,
    item_id             BIGINT NOT NULL,
    vin                 TEXT NOT NULL,
    sku                 TEXT,
    size                TEXT,
    name                TEXT,
    cost                NUMERIC(12,2),
    prev_status         TEXT,
    prev_location_id    BIGINT,
    prev_location_code  TEXT,
    restored_at         TIMESTAMPTZ,
    PRIMARY KEY (recount_id, item_id)
  )
`);
// The location the pair's shelf belonged to when the count closed ('' = a shelf with none;
// NULL = no shelf, or a row from before 2026-12-16). Undo puts a pair back on its shelf only
// if the shelf is still at that location.
await sql(`ALTER TABLE recount_not_found ADD COLUMN IF NOT EXISTS prev_shelf_site TEXT`);
// Where a pair was on record (items.recount_site) BEFORE this count counted it: '' = it had
// none, NULL = a row from before 2026-12-17 (not recorded). A Discard puts it back, so a test
// count - or a location picked wrong - does not leave the pair filed where it never was.
await sql(`ALTER TABLE recount_scans ADD COLUMN IF NOT EXISTS prev_site TEXT`);
// The counted mark the pair carried from an EARLIER count ({ id, at, by }); a Discard gives it back.
await sql(`ALTER TABLE recount_scans ADD COLUMN IF NOT EXISTS prev_mark JSONB`);
// On the pair: which count last saw it (and where, when, who), and which count closed it
// as not found. `recount_missing_id` is cleared the moment the pair turns up again.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS recount_id BIGINT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS recounted_at TIMESTAMPTZ`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS recounted_by TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS recount_missing_id BIGINT`);
await sql(`CREATE INDEX IF NOT EXISTS items_recount_idx ON items (recount_id)`);
// Since 2026-12-15 the count does not scan a shelf: the counter picks WHERE they are counting
// (one of src/lib/inboundSites.js) and the pair keeps the shelf it had. `items.recount_site` =
// where the count last saw the pair; `recount_scans.site` = where each scan was made.
// (recount_scans.location_id / location_code are from the shelf flow and are not written now.)
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS recount_site TEXT`);
await sql(`ALTER TABLE recount_scans ADD COLUMN IF NOT EXISTS site TEXT`);

/* ---- A shelf belongs to a saved location (2026-12-16) ----
   The Locate Shoe page's top level used to be the distinct `locations.warehouse` TEXT
   ("Manheim Main Shed", "Kready's Farm"), a second list of places beside the saved one the
   warehouse picks on Receiving (`inbound_sites`). Now a shelf row carries the KEY of its saved
   location (`site_key`), and `warehouse` is only that place's name kept as text (shelf labels).
   Here, after `inbound_sites` is seeded and items.recount_site exists. All of it is idempotent,
   none of it touches `code` (printed on the shelf tags), `label`, `area`, `bay` or `shelf`. */
await sql(`ALTER TABLE locations ADD COLUMN IF NOT EXISTS site_key TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS locations_site_key_idx ON locations (site_key)`);
// 1. Match each shelf to its saved location: the two old site names, then any shelf whose
//    text already is a saved name. Only where site_key IS NULL, and only to a key that exists.
const locSite = [];
for (const [key, names] of [['manheim', ['Manheim Main Shed', 'Manheim (Main)']], ['kreadys_farm', ["Kready's Farm"]]]) {
  const r = await pool.query(
    `UPDATE locations SET site_key = $1
      WHERE site_key IS NULL AND warehouse = ANY($2::text[]) AND EXISTS (SELECT 1 FROM inbound_sites WHERE key = $1)`, [key, names]);
  locSite.push(`${key} ${r.rowCount}`);
}
const locByLabel = await sql(`
  UPDATE locations l SET site_key = s.key FROM inbound_sites s
   WHERE l.site_key IS NULL AND lower(btrim(l.warehouse)) = lower(s.label)`);
// 2. The text follows the saved name, so nothing prints "Manheim Main Shed" any more. (A rename
//    on Receiving keeps it in step from here on: renameInboundSite.) The only unique thing on
//    `locations` is `code`, which this does not write, so it cannot collide. updated_at is left.
const locText = await sql(`
  UPDATE locations l SET warehouse = s.label FROM inbound_sites s
   WHERE s.key = l.site_key AND l.warehouse IS DISTINCT FROM s.label`);
// 3. A pair that is on a shelf and has no location on record (everything shelved before
//    2026-12-14) gets the location of its shelf. All statuses; the pair KEEPS its shelf
//    (location_id / location_code are not written). No updated_at bump and no item_events: this
//    is not something that happened to the pair, and updated_at orders work lists. One
//    statement, so the live trigger (statement-level) fires once.
//    The shelf is found by items.location_id (the real link). NOT by location_code: that is a
//    copy of the code as text, and a stale copy could name another shelf at another location.
const pairSite = await sql(`
  UPDATE items i SET inbound_site = l.site_key FROM locations l
   WHERE l.id = i.location_id AND l.site_key IS NOT NULL
     AND nullif(i.inbound_site, '') IS NULL AND nullif(i.recount_site, '') IS NULL`);
console.log(`  shelf locations: matched to a saved location (${locSite.join(', ')}, by name ${locByLabel.rowCount}), `
  + `site name text updated on ${locText.rowCount} shelves, pairs given their shelf's location: ${pairSite.rowCount}`);
// The sticker a counter has scanned and not answered yet — kept on the SERVER so the later
// call (count / box / add / skip) can only be about a sticker this person really scanned, at
// the location they were at when they scanned it, and so a refresh brings the card back.
// `state` = what the scan found (check | blank | already | shipped | gone); `token` is what
// the later call presents; ONE unanswered row per person per count (the unique index).
// `outcome` once answered: counted | added | skipped | expired | stale. Read on page load
// only, never live — not in LIVE_TABLES.
await sql(`
  CREATE TABLE IF NOT EXISTS recount_pending (
    id           BIGSERIAL PRIMARY KEY,
    token        TEXT NOT NULL UNIQUE,
    recount_id   BIGINT NOT NULL REFERENCES recounts(id) ON DELETE CASCADE,
    username     TEXT NOT NULL,
    user_name    TEXT,
    vin          TEXT NOT NULL,
    state        TEXT NOT NULL,
    detail       TEXT,
    site         TEXT NOT NULL,
    item_id      BIGINT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    answered_at  TIMESTAMPTZ,
    outcome      TEXT
  )
`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS recount_pending_one_open ON recount_pending (recount_id, username) WHERE answered_at IS NULL`);

// ── eBay Sync (docs/ebay-sync-plan.md, docs/context/ebay-sync.md) ─────────────────────
// Our own replacement for DPL's Shopify <-> eBay work. Every switch ships in shadow: nothing is
// written to eBay or Shopify until a person turns it to live. No buyer data is kept in any of these
// tables or in the log. Orders are not part of this: DPL keeps handling eBay orders.
// Listing profiles (category, policies, package, specifics, location), seeded from the real
// listings DPL made (STICKBALLMAN12). Editing a profile changes what NEW listings look like.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_profiles (
    id          SERIAL PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    is_default  BOOLEAN NOT NULL DEFAULT false,
    config      JSONB NOT NULL DEFAULT '{}',
    updated_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
const EBAY_SYNC_PROFILE = JSON.stringify({
  categoryId: '15709', conditionId: 1000, listingType: 'FixedPriceItem', duration: 'GTC', dispatchDays: 1,
  location: 'Manheim, Pennsylvania', postalCode: '17545', country: 'US', currency: 'USD', site: 'US',
  policies: { shipping: '325744987021', return: '325744597021', payment: '325744328021' },
  package: { length: 16, width: 12, depth: 6, weightLbs: 4, weightOz: 0, type: 'PackageThickEnvelope' },
  specifics: { Color: 'Multicolor', Department: 'Unisex Adults', Style: 'Sneaker', 'Upper Material': 'Leather', Type: 'Sneaker' },
  sizeName: 'Size', collection: 'Footwear', uplift: 0, maxPictures: 12,
});
await sql(`
  INSERT INTO ebay_sync_profiles (name, is_default, config, updated_by)
  VALUES ('STICKBALLMAN12', true, '${EBAY_SYNC_PROFILE.replace(/'/g, "''")}'::jsonb, 'db-setup')
  ON CONFLICT (name) DO NOTHING`);
// One row per Shopify shoe that is on eBay or could be: its status, the precheck / eBay issues in
// plain words, and the content drift found by the rolling check.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_products (
    shopify_product_id  TEXT PRIMARY KEY,
    title               TEXT,
    style               TEXT,
    handle              TEXT,
    vendor              TEXT,
    shopify_status      TEXT,
    image               TEXT,
    sizes               INT NOT NULL DEFAULT 0,
    qty                 INT NOT NULL DEFAULT 0,
    eligible            BOOLEAN NOT NULL DEFAULT false,
    status              TEXT NOT NULL DEFAULT 'not_uploaded',   -- uploaded | not_uploaded | needs_attention
    item_id             TEXT,
    view_url            TEXT,
    issues              JSONB NOT NULL DEFAULT '[]',
    drift               JSONB,
    shopify_key         TEXT,
    verify_key          TEXT,
    verify_ok           BOOLEAN,
    verified_at         TIMESTAMPTZ,
    not_on_ebay_since   TIMESTAMPTZ,
    content_checked_at  TIMESTAMPTZ,
    checked_at          TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`ALTER TABLE ebay_sync_products ADD COLUMN IF NOT EXISTS content_key TEXT`);
await sql(`ALTER TABLE ebay_sync_products ADD COLUMN IF NOT EXISTS ended_by_stock BOOLEAN NOT NULL DEFAULT false`);
await sql(`ALTER TABLE ebay_sync_products ADD COLUMN IF NOT EXISTS last_prices JSONB`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_sync_products_status_idx ON ebay_sync_products (status)`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_sync_products_item_idx ON ebay_sync_products (item_id)`);
// Shopify variant <-> eBay item + variation, by exact SKU. item_id '' = a Shopify size in stock
// that is not on eBay. A SKU used twice is flagged (duplicate), never guessed.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_links (
    link_key            TEXT PRIMARY KEY,
    sku                 TEXT,
    item_id             TEXT NOT NULL DEFAULT '',
    variation_key       TEXT NOT NULL DEFAULT '',
    shopify_product_id  TEXT,
    shopify_variant_id  TEXT,
    title               TEXT,
    size                TEXT,
    view_url            TEXT,
    ebay_qty            INT,
    shopify_qty         INT,
    ebay_price          NUMERIC(12,2),
    shopify_price       NUMERIC(12,2),
    price_rule          TEXT,                        -- follows_shopify | kept_lock | kept_repriced
    state               TEXT NOT NULL DEFAULT 'ok',  -- ok | qty_drift | price_drift | price_kept | no_shopify | not_on_ebay
    duplicate           BOOLEAN NOT NULL DEFAULT false,
    qty_drift_since     TIMESTAMPTZ,
    price_drift_since   TIMESTAMPTZ,
    seen_at             TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_sync_links_sku_idx ON ebay_sync_links (sku)`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_sync_links_item_idx ON ebay_sync_links (item_id)`);
// Audit of everything the feature did or, in shadow, would have done.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_log (
    id        BIGSERIAL PRIMARY KEY,
    at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    domain    TEXT NOT NULL,          -- stock | price | content | create | end | settings | profile
    action    TEXT NOT NULL,
    mode      TEXT NOT NULL,          -- live | shadow
    item_id   TEXT,
    sku       TEXT,
    before    JSONB,
    after     JSONB,
    ok        BOOLEAN NOT NULL DEFAULT true,
    error     TEXT,
    by        TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_sync_log_at_idx ON ebay_sync_log (at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS ebay_sync_log_domain_idx ON ebay_sync_log (domain, action, item_id, at DESC)`);
// Pass state and the Trading call counter. NOT in LIVE_TABLES: these change every few seconds and no
// screen should re-read on each one (app_settings is live, which is why they do not live there).
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_state (
    key         TEXT PRIMARY KEY,
    value       TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// Shopify webhooks land here and nothing else; the queue pass works through it. Coalesced by key.
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_queue (
    id          BIGSERIAL PRIMARY KEY,
    kind        TEXT NOT NULL,        -- sku | product | product_delete
    key         TEXT NOT NULL,
    queued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_at  TIMESTAMPTZ,
    UNIQUE (kind, key)
  )`);
// eBay-only edits (2026-11-15): a title / description / photos that go to eBay INSTEAD of Shopify's,
// for a shoe eBay refuses as it is in Shopify (title over 80, no photo, no description). Shopify is
// never written; buildListing reads this for every eBay listing it builds (docs/context/ebay-sync.md).
await sql(`
  CREATE TABLE IF NOT EXISTS ebay_sync_overrides (
    shopify_product_id  TEXT PRIMARY KEY,
    title               TEXT,               -- NULL = Shopify's title
    description_html    TEXT,               -- NULL = Shopify's description
    pictures            JSONB,              -- [url, …]; NULL or [] = Shopify's photos
    updated_by          TEXT,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

// ── Listings kept fresh by the server (owner, 2026-11-10; docs/context/shopify-listings.md) ──
// Shopify Listings used to read every Shopify variant LIVE each time the page opened, and price
// the market in the browser. Now the server keeps a copy: a full re-read every 30 min, and each
// Shopify webhook (new / changed / deleted product, a stock change) re-reads that one product.
await sql(`
  CREATE TABLE IF NOT EXISTS shopify_listing_variants (
    variant_id    TEXT PRIMARY KEY,
    product_id    TEXT,
    product_title TEXT NOT NULL DEFAULT '',
    status        TEXT,
    handle        TEXT,
    image         TEXT,
    sku           TEXT NOT NULL DEFAULT '',
    size          TEXT NOT NULL DEFAULT '',
    price         TEXT,
    compare_at    TEXT,
    qty           INT,
    style         TEXT,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_listing_variants_product_idx ON shopify_listing_variants (product_id)`);
// The pick lists look a seller SKU up here (eBay + SHEIN orders → style code, size, Shopify's name).
await sql(`CREATE INDEX IF NOT EXISTS shopify_listing_variants_sku_idx ON shopify_listing_variants (sku)`);
// Market price per style code + size (Alias, api/_lib/ebay-reprice.js priceStyleSize), checked by
// the server for every IN-STOCK active size. Only real answers are stored — an error is retried.
await sql(`
  CREATE TABLE IF NOT EXISTS listing_market_prices (
    sku          TEXT NOT NULL,
    size         TEXT NOT NULL,
    status       TEXT NOT NULL,       -- ok | null_price | not_listed | bad_size
    value_cents  INT,
    label        TEXT,
    name         TEXT,
    checked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (sku, size)
  )`);

// ── KicksCrew (docs/context/kickscrew.md, 2026-11-29) ──
// kc_listings: our live listings on KicksCrew, a copy the server re-reads from their Seller API
// (POST /sapi/v2/stock/list). One row per listing = one style code + size. `seen_run` marks the
// read that last saw the row, so a listing that is gone from KicksCrew is deleted at the end of
// a COMPLETE read and never by a half-finished one.
await sql(`
  CREATE TABLE IF NOT EXISTS kc_listings (
    id           TEXT PRIMARY KEY,
    model_no     TEXT NOT NULL DEFAULT '',
    style_key    TEXT NOT NULL DEFAULT '',     -- model_no, letters and digits only, upper case
    brand        TEXT,
    size         TEXT,                         -- as KicksCrew stores it, in size_system
    size_system  TEXT,
    us_size      TEXT,                         -- the US size, what Shopify is matched on
    qty          INT NOT NULL DEFAULT 0,
    price        INT,                          -- whole US dollars
    ext_ref      TEXT,
    is_lowest    BOOLEAN,
    seen_run     TEXT,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// read_at: start of the latest read that SAW the listing. kc_reads: the start time of every
// complete read saved. missed: how many saved reads started after read_at (capped at 2) — the
// listing is live while < 2 (api/_lib/db.js replaceKcListings; the answer does not depend on
// the order reads finish in).
await sql(`ALTER TABLE kc_listings ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ`);
await sql(`ALTER TABLE kc_listings ADD COLUMN IF NOT EXISTS missed INT NOT NULL DEFAULT 0`);
await sql(`CREATE TABLE IF NOT EXISTS kc_reads (read_at TIMESTAMPTZ PRIMARY KEY)`);
await sql(`CREATE INDEX IF NOT EXISTS kc_listings_style_idx ON kc_listings (style_key)`);
// kc_catalog: is this style code in KicksCrew's catalogue, and in which sizes (GET /sapi/v2/product/…).
// Only real answers are stored (found / 404); an error is asked again on the next read.
await sql(`
  CREATE TABLE IF NOT EXISTS kc_catalog (
    style_key    TEXT PRIMARY KEY,
    model_no     TEXT,
    found        BOOLEAN NOT NULL,
    title        TEXT,
    gender       TEXT,
    sizes        JSONB,                        -- [{us, uk, eu}]
    checked_at   TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
// kc_overrides: a style code (per Shopify product) or a size (per Shopify variant) that the
// KicksCrew page should read INSTEAD of what the Shopify listing says — kept here when the
// person chose not to change Shopify. `target` is the product / variant gid. The compare,
// the catalogue lookups and a send all apply them (src/lib/kicksCrew.js kcApplyOverrides).
await sql(`
  CREATE TABLE IF NOT EXISTS kc_overrides (
    target        TEXT PRIMARY KEY,
    kind          TEXT NOT NULL CHECK (kind IN ('code', 'size')),
    value         TEXT NOT NULL,
    product_id    TEXT,
    product_title TEXT,
    old_value     TEXT,
    by_name       TEXT,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);
// kc_submissions: every preview and every send of new listings — who, what was sent, what came back.
// A send's row is written BEFORE KicksCrew is called and updated after each chunk.
await sql(`
  CREATE TABLE IF NOT EXISTS kc_submissions (
    id          BIGSERIAL PRIMARY KEY,
    by_name     TEXT,
    by_id       TEXT,              -- TEXT: the built-in admins' ids are 'admin' / 'superadmin'
    dry_run     BOOLEAN NOT NULL,
    items       JSONB NOT NULL,
    result      JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

await sql(`ALTER TABLE kc_submissions ALTER COLUMN by_id TYPE TEXT USING by_id::text`);

// Lost Package Tracker Tool (docs/context/lost-packages.md, 2026-11-14). One RUN per month's
// "Make | Order Updates Sheet" workbook: Phase 1 is worked out in the browser and saved here
// with every order it found; Phase 2 is a server job (api/_lib/lostpkg-worker.js) that asks
// FedEx / EasyPost about the run's Lost orders one at a time — a restart carries on.
await sql(`
  CREATE TABLE IF NOT EXISTS lost_pkg_runs (
    id             BIGSERIAL PRIMARY KEY,
    month_label    TEXT NOT NULL,
    source_name    TEXT,
    created_by     TEXT,
    created_by_id  BIGINT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    sheets_scanned INT NOT NULL DEFAULT 0,
    rows_scanned   INT NOT NULL DEFAULT 0,
    rows_skipped   INT NOT NULL DEFAULT 0,
    counts         JSONB NOT NULL DEFAULT '{}'::jsonb,
    order_count    INT NOT NULL DEFAULT 0,
    uploaded       INT NOT NULL DEFAULT 0,
    p2_status      TEXT NOT NULL DEFAULT 'none',
    p2_by          TEXT,
    p2_started_at  TIMESTAMPTZ,
    p2_finished_at TIMESTAMPTZ,
    p2_total       INT NOT NULL DEFAULT 0,
    p2_checked     INT NOT NULL DEFAULT 0,
    p2_last        TEXT,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`ALTER TABLE lost_pkg_runs DROP CONSTRAINT IF EXISTS lost_pkg_runs_p2_status_check`);
await sql(`ALTER TABLE lost_pkg_runs ADD CONSTRAINT lost_pkg_runs_p2_status_check
           CHECK (p2_status IN ('none', 'running', 'paused', 'stopped', 'done'))`);
await sql(`
  CREATE TABLE IF NOT EXISTS lost_pkg_orders (
    id                BIGSERIAL PRIMARY KEY,
    run_id            BIGINT NOT NULL REFERENCES lost_pkg_runs(id) ON DELETE CASCADE,
    key               TEXT NOT NULL,
    tracking          TEXT,
    order_number      TEXT,
    tracking_fallback TEXT,
    store             TEXT,
    product           TEXT,
    sku               TEXT,
    qty               TEXT,
    courier           TEXT,
    order_date        TEXT,
    eta               TEXT,
    status_written    TEXT,
    first_sheet       TEXT,
    evidence          TEXT,
    p1_class          TEXT NOT NULL,
    p2_state          TEXT NOT NULL DEFAULT 'none',
    p2_class          TEXT,
    p2_courier        TEXT,
    p2_primary        TEXT,
    p2_fallback       TEXT,
    p2_raw            TEXT,
    p2_error          TEXT,
    p2_attempts       INT NOT NULL DEFAULT 0,
    p2_started_at     TIMESTAMPTZ,
    p2_checked_at     TIMESTAMPTZ,
    UNIQUE (run_id, key)
  )`);
await sql(`ALTER TABLE lost_pkg_orders DROP CONSTRAINT IF EXISTS lost_pkg_orders_p2_state_check`);
await sql(`ALTER TABLE lost_pkg_orders ADD CONSTRAINT lost_pkg_orders_p2_state_check
           CHECK (p2_state IN ('none', 'queued', 'checking', 'done'))`);
await sql(`CREATE INDEX IF NOT EXISTS lost_pkg_orders_queue_idx ON lost_pkg_orders (p2_state, run_id, id)`);
// 2026-11-16: a finding can be REMOVED from a run (put back any time) — it leaves the list, the
// totals and the Excel downloads, and Phase 2 stops asking about it.
await sql(`ALTER TABLE lost_pkg_orders ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ`);
await sql(`ALTER TABLE lost_pkg_orders ADD COLUMN IF NOT EXISTS removed_by TEXT`);

// POIZON orders (docs/context/poizon-orders.md): POIZON sales land in Shopify as orders made by the
// "POIZON" app. Shopify has no search filter for the app, so a sync reads Shopify's orders and keeps
// only POIZON's here: one row per order, its lines (pairs) and tracking as JSON. Read-only copy.
await sql(`
  CREATE TABLE IF NOT EXISTS poizon_orders (
    shopify_order_id   TEXT PRIMARY KEY,
    order_no           TEXT NOT NULL,
    ordered_at         TIMESTAMPTZ,
    cancelled_at       TIMESTAMPTZ,
    closed_at          TIMESTAMPTZ,
    fulfillment_status TEXT,
    financial_status   TEXT,
    lines              JSONB NOT NULL DEFAULT '[]'::jsonb,
    tracking           JSONB NOT NULL DEFAULT '[]'::jsonb,
    shopify_updated_at TIMESTAMPTZ,
    first_seen         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS poizon_orders_ordered ON poizon_orders (ordered_at DESC)`);

// The marketplace's OWN order number for every Shopify order of the last ~2 months
// (docs/context/cancellations.md "The Shopify order index"). Every channel lands in Shopify, each
// keeping its number somewhere different (StockX: the order name; GOAT/Alias: the attribute
// g_order_number; Stadium Goods: the note; Temu: the source identifier …) and Shopify's search
// reaches only some of those. So a sync keeps this copy: one row per order, `numbers` = the
// keys (letters + digits, upper-case) a label or packing slip could print for it, `trackings`
// likewise. The Order Cancellations bot looks a photographed number up here to confirm it and to
// learn the platform and the shoe. Read-only copy; no screen reads it (not in LIVE_TABLES).
await sql(`
  CREATE TABLE IF NOT EXISTS shopify_order_index (
    shopify_order_id   TEXT PRIMARY KEY,
    name               TEXT,
    channel            TEXT,
    platform           TEXT NOT NULL,
    numbers            TEXT[] NOT NULL DEFAULT '{}',
    number_texts       TEXT[] NOT NULL DEFAULT '{}',
    numbers_canon      TEXT[] NOT NULL DEFAULT '{}',
    trackings          TEXT[] NOT NULL DEFAULT '{}',
    lines              JSONB NOT NULL DEFAULT '[]'::jsonb,
    ordered_at         TIMESTAMPTZ,
    cancelled_at       TIMESTAMPTZ,
    shopify_updated_at TIMESTAMPTZ,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_order_index_numbers ON shopify_order_index USING GIN (numbers)`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_order_index_trackings ON shopify_order_index USING GIN (trackings)`);
// numbers_canon = the same numbers with look-alike characters folded together (0 O Q D → 0,
// 1 I L T → 1 …; canonKey): how a long letters-and-digits number misread in several places
// at once (a SHEIN "GS…") still finds its order.
await sql(`CREATE INDEX IF NOT EXISTS shopify_order_index_canon ON shopify_order_index USING GIN (numbers_canon)`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_order_index_ordered ON shopify_order_index (ordered_at)`);
// Stadium Goods (2026-11-28): the number under the barcode on its packing slip is in Shopify
// nowhere, but every Stadium Goods order carries a link to its own slip (slip_url) and that
// PDF has the number in its text. api/_lib/sg-slips.js reads it once per order into
// slip_numbers — which is what ties a photographed slip to its Shopify order ("#34788 |
// FAR02077816"). slip_read_at / slip_tries / slip_error = how the reading went.
await sql(`ALTER TABLE shopify_order_index ADD COLUMN IF NOT EXISTS slip_url TEXT`);
await sql(`ALTER TABLE shopify_order_index ADD COLUMN IF NOT EXISTS slip_numbers TEXT[] NOT NULL DEFAULT '{}'`);
await sql(`ALTER TABLE shopify_order_index ADD COLUMN IF NOT EXISTS slip_read_at TIMESTAMPTZ`);
await sql(`ALTER TABLE shopify_order_index ADD COLUMN IF NOT EXISTS slip_tries INT NOT NULL DEFAULT 0`);
await sql(`ALTER TABLE shopify_order_index ADD COLUMN IF NOT EXISTS slip_error TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_order_index_slips ON shopify_order_index USING GIN (slip_numbers)`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_order_index_slip_todo ON shopify_order_index (ordered_at DESC)
             WHERE slip_url IS NOT NULL AND slip_read_at IS NULL`);

// Stadium Goods daily check (docs/context/sg-daily.md, 2026-12-24): every stock count Shopify
// reports for a size (inventory_levels/update), as it arrives. Shopify keeps this history only
// in its admin pages; with our own copy the server can say what a size showed RIGHT AFTER an
// order came in — the rule that tells an oversold Stadium Goods order. `sku` = the variant's
// SKU (shopify_listing_variants.sku). Kept 45 days.
await sql(`
  CREATE TABLE IF NOT EXISTS shopify_stock_log (
    id                BIGSERIAL PRIMARY KEY,
    sku               TEXT NOT NULL,
    inventory_item_id TEXT,
    available         INT NOT NULL,
    at                TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_stock_log_sku_at ON shopify_stock_log (sku, at)`);
// The count is PER LOCATION (Shopify sends one message per location): the size's count is the sum of each location's latest.
await sql(`ALTER TABLE shopify_stock_log ADD COLUMN IF NOT EXISTS location_id TEXT`);
// Which shoe + size the count is for, written WITH the count (from our copy of the listing at
// that moment): a size that sells out is often deleted from Shopify, and its listing row goes
// with it — the log is then the only thing that still says which shoe that SKU was.
// style_key = the style code without punctuation.
await sql(`ALTER TABLE shopify_stock_log ADD COLUMN IF NOT EXISTS style_key TEXT`);
await sql(`ALTER TABLE shopify_stock_log ADD COLUMN IF NOT EXISTS size TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS shopify_stock_log_style ON shopify_stock_log (style_key) WHERE style_key IS NOT NULL`);

// Costs from the stores' emails (docs/context/costs.md → "Fill from emails", 2026-11-25).
// A run looks every parcel's tracking number up in the order mailbox, reads what each pair
// was PAID, and waits as a preview until someone applies it. `cost_email_lookups` remembers
// what a tracking number / order number read as, so a second run asks the mailbox nothing twice.
await sql(`
  CREATE TABLE IF NOT EXISTS cost_email_lookups (
    key         TEXT PRIMARY KEY,
    data        JSONB NOT NULL,
    emails      INTEGER NOT NULL DEFAULT 0,
    searched_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS cost_email_runs (
    id            BIGSERIAL PRIMARY KEY,
    supplier      TEXT,
    date_from     DATE,
    date_to       DATE,
    status        TEXT NOT NULL DEFAULT 'running',
    parcels_total INTEGER NOT NULL DEFAULT 0,
    parcels_done  INTEGER NOT NULL DEFAULT 0,
    rows          JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary       JSONB,
    error         TEXT,
    created_by    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at   TIMESTAMPTZ,
    applied_at    TIMESTAMPTZ,
    applied_by    TEXT,
    applied_pairs INTEGER
  )`);
// One shoe / one order (2026-11-25): a run can be narrowed to a SKU, and told the order number.
await sql(`ALTER TABLE cost_email_runs ADD COLUMN IF NOT EXISTS sku TEXT`);
await sql(`ALTER TABLE cost_email_runs ADD COLUMN IF NOT EXISTS order_number TEXT`);

// ── Buy Log (docs/context/buy-log.md, 2026-11-26) ───────────────────────────────────────
// A supplier's own record of what they bought for us from a store that gives no receipt
// (Joey: a Nike store that pulls stock from Nike's warehouse and wants paying up front).
// No approval, no gift cards — a DECLARATION (SKU, cost, pairs; sizes when known), the
// payments made against it, and the purchase orders it ships on, so it can be compared with
// what the warehouse received. Every CHECK is defined once, here.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_logs (
    id               BIGSERIAL PRIMARY KEY,
    supplier_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    supplier_name    TEXT NOT NULL,
    store            TEXT,
    order_number     TEXT,
    ordered_on       DATE,
    tracking_numbers TEXT[] NOT NULL DEFAULT '{}',
    note             TEXT,
    created_by       TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by       TEXT,
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS buy_logs_supplier_idx ON buy_logs (supplier_user_id)`);
// size NULL = "sizes not known" (the store picks them): the line is compared by SKU alone.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_log_lines (
    id         BIGSERIAL PRIMARY KEY,
    buy_id     BIGINT NOT NULL REFERENCES buy_logs(id) ON DELETE CASCADE,
    sku        TEXT NOT NULL,
    name       TEXT,
    size       TEXT,
    qty        INTEGER NOT NULL CHECK (qty > 0),
    unit_cost  NUMERIC(12,2) NOT NULL CHECK (unit_cost >= 0),
    entered_by TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS buy_log_lines_buy_idx ON buy_log_lines (buy_id)`);
// One row per payment — never a single "paid" flag: the store is paid up front, sometimes in
// parts, and every dollar has to have a date, a method and a name against it.
await sql(`
  CREATE TABLE IF NOT EXISTS buy_log_payments (
    id         BIGSERIAL PRIMARY KEY,
    buy_id     BIGINT NOT NULL REFERENCES buy_logs(id) ON DELETE CASCADE,
    paid_on    DATE NOT NULL,
    amount     NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method     TEXT,
    paid_by    TEXT,
    note       TEXT,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS buy_log_payments_buy_idx ON buy_log_payments (buy_id)`);
// The screenshot(s) of the payment (owner, 2026-11-26: "for cross checking") — R2 public URLs.
await sql(`ALTER TABLE buy_log_payments ADD COLUMN IF NOT EXISTS proof TEXT[] NOT NULL DEFAULT '{}'`);
// ── Restock (docs/context/restock.md) ────────────────────────────────────────────────
// Which good sellers are low or sold out. `restock_rows` is the list the page shows: one row
// per style, replaced whole by every run of the job (api/_lib/restock.js), so it is a cache
// of a calculation and holds nothing that cannot be worked out again. `restock_alerted` is
// what the Telegram group has already been told, so a shoe is news once per sellout.
await sql(`
  CREATE TABLE IF NOT EXISTS restock_rows (
    style       TEXT PRIMARY KEY,
    name        TEXT NOT NULL DEFAULT '',
    image       TEXT,
    sold        INT NOT NULL DEFAULT 0,        -- units sold in the window, every channel
    stock       INT NOT NULL DEFAULT 0,        -- what Shopify holds now
    days_left   NUMERIC(8,1),                  -- NULL = nothing sold, so no pace
    state       TEXT NOT NULL DEFAULT 'ok',    -- sold_out | low | sizes_out | unknown | ok
    good        BOOLEAN NOT NULL DEFAULT FALSE, -- sold at least the "sells well" number
    covered     BOOLEAN NOT NULL DEFAULT FALSE, -- pairs here or on the way already cover it
    not_listed  INT NOT NULL DEFAULT 0,
    presell     INT NOT NULL DEFAULT 0,        -- still for sale on Pre-sell Listings (never on Shopify)
    incoming    INT NOT NULL DEFAULT 0,
    approved    INT NOT NULL DEFAULT 0,
    suggest     INT NOT NULL DEFAULT 0,
    last_sold   TEXT,                          -- 'YYYY-MM-DD', EST
    on_shopify  BOOLEAN NOT NULL DEFAULT FALSE,
    sizes       JSONB NOT NULL DEFAULT '[]'::jsonb,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    gen         TEXT                           -- the run that published it
  )`);
await sql(`ALTER TABLE restock_rows ADD COLUMN IF NOT EXISTS presell INT NOT NULL DEFAULT 0`);
// Which publication a row belongs to (the run's id). Two runs can start in the same
// millisecond, so `computed_at` alone cannot tell their rows apart.
await sql(`ALTER TABLE restock_rows ADD COLUMN IF NOT EXISTS gen TEXT`);
// Every code the shoe goes by, '/'-joined without punctuation (it is shown under ONE; an
// order, a box barcode or the sales may name another) — what a search matches.
await sql(`ALTER TABLE restock_rows ADD COLUMN IF NOT EXISTS codes TEXT`);
// Low Stock gallery (2026-12-24): units sold per shoe in 7 / 15 / 30 / 60 / 90 days, every
// channel — one row per style key (the code without punctuation), replaced whole by each read
// (api/_lib/restock-windows.js). The note `restock_windows_note` (app_settings) says when it
// was read and which windows it holds in full.
await sql(`
  CREATE TABLE IF NOT EXISTS restock_sold_windows (
    key         TEXT PRIMARY KEY,
    d7          INT NOT NULL DEFAULT 0,
    d15         INT NOT NULL DEFAULT 0,
    d30         INT NOT NULL DEFAULT 0,
    d60         INT NOT NULL DEFAULT 0,
    d90         INT NOT NULL DEFAULT 0,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS restock_alerted (
    style            TEXT PRIMARY KEY,
    state            TEXT NOT NULL,                  -- as of the last pass
    daily_state      TEXT,                           -- as of the last daily list it was on
    sizes_out        TEXT[] NOT NULL DEFAULT '{}',   -- as of the last daily list
    sold_out_sent_at TIMESTAMPTZ,                    -- the "sold out" message; cleared when stock is back
    daily_at         TIMESTAMPTZ,                    -- last daily list it was on
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`ALTER TABLE restock_alerted ADD COLUMN IF NOT EXISTS daily_state TEXT`);
// The "running low" message (2026-12-10: low stock is told at once, like a sellout). Cleared
// when the shoe has days of stock again. '2000-01-01' = recorded quietly, never posted (the
// shoes already low the day this went live).
await sql(`ALTER TABLE restock_alerted ADD COLUMN IF NOT EXISTS low_sent_at TIMESTAMPTZ`);
// Every restock message the group was sent, kept (restock_alerted forgets a shoe the moment it
// is restocked — and the night report must still say "alerted at 2 PM"). Rows older than 30
// days are dropped as new ones are written.
await sql(`
  CREATE TABLE IF NOT EXISTS restock_alert_events (
    id      BIGSERIAL PRIMARY KEY,
    style   TEXT NOT NULL,                 -- the shoe's key (its code without punctuation)
    kind    TEXT NOT NULL,                 -- sold_out | low
    name    TEXT,
    code    TEXT,                          -- the code it was shown under when told
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS restock_alert_events_sent_idx ON restock_alert_events (sent_at)`);

await sql(`
  CREATE TABLE IF NOT EXISTS buy_log_pos (
    buy_id    BIGINT NOT NULL REFERENCES buy_logs(id) ON DELETE CASCADE,
    po_id     BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    linked_by TEXT,
    linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (buy_id, po_id)
  )`);

/* ---- Count Existing Stock: "Check against Shopify" (existing-stock.md, 2026-12-16) ----
   The LATEST check of each old-stock SKU (one row per SKU, replaced by the next check) and the
   runs that made them. A run is done by the server, one SKU at a time; `updated_at` is its
   heartbeat (a run nobody has touched for 90 s is treated as stopped and can be resumed).
   Read-only against Shopify. Both are in LIVE_TABLES: the screen follows a run as it goes. */
await sql(`
  CREATE TABLE IF NOT EXISTS existing_shopify_checks (
    sku_key    TEXT PRIMARY KEY,
    sku        TEXT NOT NULL,
    rollup     TEXT NOT NULL,
    summary    TEXT,
    error      TEXT,
    sizes      JSONB NOT NULL DEFAULT '[]'::jsonb,
    products   JSONB NOT NULL DEFAULT '[]'::jsonb,
    run_id     BIGINT,
    checked_by TEXT,
    checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS existing_check_runs (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    status      TEXT NOT NULL DEFAULT 'running',
    skus        JSONB NOT NULL DEFAULT '[]'::jsonb,
    total       INT NOT NULL DEFAULT 0,
    done        INT NOT NULL DEFAULT 0,
    failed      INT NOT NULL DEFAULT 0,
    started_by  TEXT,
    started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ
  )`);
// ONE running check at a time, held by the database (two server processes, or two people
// pressing at once, cannot both start one). Any run left 'running' beside a newer one is
// closed first so the index can always be built.
await sql(`
  UPDATE existing_check_runs SET status = 'stopped', finished_at = coalesce(finished_at, now())
   WHERE status = 'running' AND id <> (SELECT max(id) FROM existing_check_runs WHERE status = 'running')`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS existing_check_runs_one_running ON existing_check_runs ((1)) WHERE status = 'running'`);

/* ---- Scan Out (docs/context/scan-out.md, 2026-12-17) ----
   One row per pair scanned OUT of the building. The pair itself goes to `shipped`; this row is
   who / when, and what the pair was before, so a wrong scan can be undone exactly (status and
   the four listing flags). `undone_at` set = that scan was taken back. */
await sql(`
  CREATE TABLE IF NOT EXISTS scan_outs (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_id       BIGINT NOT NULL,
    vin           TEXT NOT NULL,
    sku           TEXT,
    size          TEXT,
    name          TEXT,
    prev_status   TEXT NOT NULL,
    prev_flags    JSONB NOT NULL DEFAULT '{}'::jsonb,
    username      TEXT,
    user_name     TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    undone_at     TIMESTAMPTZ,
    undone_by     TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS scan_outs_created_idx ON scan_outs (created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS scan_outs_item_idx ON scan_outs (item_id, id DESC)`);

/* ---- Move Shoe (docs/context/move-shoe.md, 2026-12-18) ----
   One row per pair carried from one saved location to another. `prev_*` is everything the move
   changed on the pair, so a wrong scan is taken back exactly. `undone_at` set = taken back. */
await sql(`
  CREATE TABLE IF NOT EXISTS shoe_moves (
    id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_id            BIGINT NOT NULL,
    vin                TEXT NOT NULL,
    sku                TEXT,
    size               TEXT,
    name               TEXT,
    from_site          TEXT,
    to_site            TEXT NOT NULL,
    prev_recount_site  TEXT,
    prev_inbound_site  TEXT,
    prev_location_id   BIGINT,
    prev_location_code TEXT,
    prev_status        TEXT NOT NULL,
    shelf_cleared      BOOLEAN NOT NULL DEFAULT false,
    username           TEXT,
    user_name          TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    undone_at          TIMESTAMPTZ,
    undone_by          TEXT
  )`);
await sql(`CREATE INDEX IF NOT EXISTS shoe_moves_created_idx ON shoe_moves (created_at DESC)`);
await sql(`CREATE INDEX IF NOT EXISTS shoe_moves_item_idx ON shoe_moves (item_id, id DESC)`);

// ── The order ledger (docs/context/order-ledger.md) ─────────────────────────────────────
// Shopify orders as reservations: one order_units row per PAIR, so On hand − Committed =
// Available per style code + size. Beside shopify_order_index, not instead of it.
// ship_* / platform_* are filled by the platform read (Alias / StockX) or from Shopify's fulfilled
// mark; scan_out_id / matched_* when Scan Out ties a pair to the unit (part 2, further down).
await sql(`
  CREATE TABLE IF NOT EXISTS order_ledger_orders (
    shopify_order_id    TEXT PRIMARY KEY,
    name                TEXT,
    platform            TEXT,
    platform_order_no   TEXT,
    ordered_at          TIMESTAMPTZ,
    shopify_updated_at  TIMESTAMPTZ,
    cancelled_at        TIMESTAMPTZ,
    deleted_at          TIMESTAMPTZ,
    trackings           TEXT[] NOT NULL DEFAULT '{}',
    ship_by             TIMESTAMPTZ,
    platform_status     TEXT,
    ship_state          TEXT,
    platform_read_at    TIMESTAMPTZ,
    platform_read_error TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS order_ledger_orders_trackings ON order_ledger_orders USING GIN (trackings)`);
await sql(`
  CREATE TABLE IF NOT EXISTS order_units (
    id               BIGSERIAL PRIMARY KEY,
    shopify_order_id TEXT NOT NULL REFERENCES order_ledger_orders(shopify_order_id) ON DELETE CASCADE,
    line_item_id     TEXT NOT NULL,
    unit_no          INT NOT NULL,
    style_key        TEXT,
    size_key         TEXT,
    sku_raw          TEXT,
    title            TEXT,
    variant_title    TEXT,
    match            TEXT NOT NULL,           -- ok | no_style | no_size
    state            TEXT NOT NULL,           -- open | shipped | released | exception | unmatched
    state_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    scan_out_id      BIGINT,
    matched_by       TEXT,
    matched_by_user  TEXT,
    released_reason  TEXT,
    released_by      TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shopify_order_id, line_item_id, unit_no)
  )`);
await sql(`CREATE INDEX IF NOT EXISTS order_units_open ON order_units (style_key, size_key) WHERE state = 'open'`);
// Orders waiting to be read from Shopify. A row leaves only once its order is saved; `version`
// moves when the order is queued again while it is being read.
await sql(`
  CREATE TABLE IF NOT EXISTS order_ledger_queue (
    shopify_order_id TEXT PRIMARY KEY,
    kind             TEXT NOT NULL DEFAULT 'changed',   -- changed | deleted
    queued_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_at       TIMESTAMPTZ,
    tries            INT NOT NULL DEFAULT 0,
    next_try_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_error       TEXT,
    version          INT NOT NULL DEFAULT 0
  )`);

// Order ledger, part 2 (2026-12-29): the platform's answer per order, why a unit needs a person,
// and the order a scanned-out pair was tied to.
await sql(`ALTER TABLE order_ledger_orders ADD COLUMN IF NOT EXISTS fulfillment_status TEXT`);
await sql(`ALTER TABLE order_ledger_orders ADD COLUMN IF NOT EXISTS carrier TEXT`);
// When the platform first said "shipped": the order is read once a day for 10 days from then.
await sql(`ALTER TABLE order_ledger_orders ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ`);
await sql(`ALTER TABLE order_units ADD COLUMN IF NOT EXISTS exception_reason TEXT`);   // shipped_no_scan | cancelled_after_scan | platform_unreadable
await sql(`ALTER TABLE order_units ADD COLUMN IF NOT EXISTS exception_note TEXT`);
await sql(`ALTER TABLE order_units ADD COLUMN IF NOT EXISTS item_id BIGINT`);          // the pair that was scanned out for it
await sql(`ALTER TABLE scan_outs ADD COLUMN IF NOT EXISTS order_unit_id BIGINT`);
await sql(`ALTER TABLE scan_outs ADD COLUMN IF NOT EXISTS order_state TEXT`);           // matched | no_order | presell | NULL (ledger off)
await sql(`ALTER TABLE scan_outs ADD COLUMN IF NOT EXISTS matched_by TEXT`);            // label | elimination | picked | admin
await sql(`ALTER TABLE scan_outs ADD COLUMN IF NOT EXISTS unit_was TEXT`);              // what Undo puts the unit back to
await sql(`ALTER TABLE scan_outs ADD COLUMN IF NOT EXISTS note TEXT`);
await sql(`CREATE INDEX IF NOT EXISTS order_units_order ON order_units (shopify_order_id)`);
await sql(`CREATE INDEX IF NOT EXISTS order_units_owed ON order_units (style_key, size_key) WHERE state = 'exception'`);
await sql(`CREATE INDEX IF NOT EXISTS scan_outs_no_order ON scan_outs (id DESC) WHERE order_state = 'no_order'`);
await sql(`CREATE INDEX IF NOT EXISTS order_ledger_orders_to_read ON order_ledger_orders (platform) WHERE ship_state IS NULL OR ship_state = 'to_ship'`);
await sql(`CREATE INDEX IF NOT EXISTS order_ledger_orders_shipped_watch ON order_ledger_orders (shipped_at) WHERE ship_state = 'shipped'`);
// The platform read's own bookkeeping, and its StockX requests per EST day. NOT in LIVE_TABLES: they
// change on every read, and no screen should re-read for that (order_ledger_orders is live).
await sql(`
  CREATE TABLE IF NOT EXISTS order_ledger_reads (
    shopify_order_id TEXT PRIMARY KEY REFERENCES order_ledger_orders(shopify_order_id) ON DELETE CASCADE,
    next_read_at     TIMESTAMPTZ,
    tries            INT NOT NULL DEFAULT 0,     -- failed reads in a row (the back-off)
    not_found        INT NOT NULL DEFAULT 0,     -- "no such order" answers since the last good read
    checked_at       TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`
  CREATE TABLE IF NOT EXISTS order_ledger_stockx_days (
    day   DATE PRIMARY KEY,
    reads INT NOT NULL DEFAULT 0
  )`);
// Things an admin should know that are not a unit's state (a second pair scanned for a label, …).
await sql(`
  CREATE TABLE IF NOT EXISTS order_ledger_notes (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shopify_order_id TEXT,
    unit_id          BIGINT,
    kind             TEXT NOT NULL,
    text             TEXT NOT NULL,
    vin              TEXT,
    created_by       TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    done_at          TIMESTAMPTZ,
    done_by          TEXT
  )`);

// GOAT-only cross-check (docs/context/order-ledger.md): one row per Alias order read, with whether
// Shopify has it and, when it does not, whether a GOAT-only pair of ours explains it. Read-only
// bookkeeping: no pair and no platform is changed from it. Written only when something changed.
await sql(`
  CREATE TABLE IF NOT EXISTS goat_order_checks (
    alias_order_id   TEXT PRIMARY KEY,           -- = the g_order_number Shopify keeps
    listing_id       TEXT,
    sku              TEXT,
    name             TEXT,
    size             TEXT,
    style_key        TEXT,
    size_key         TEXT,
    alias_status     TEXT,
    channel          TEXT,                       -- goat | flight_club | sneakers_dot_com
    price_cents      INT,
    sold_at          TIMESTAMPTZ,
    verdict          TEXT NOT NULL DEFAULT 'new', -- src/lib/ledgerGoat.js goatVerdict
    settled          BOOLEAN NOT NULL DEFAULT false,
    shopify_order_id TEXT,
    shopify_name     TEXT,
    found_by         TEXT,                       -- ledger | index | shopify
    shopify_read_at  TIMESTAMPTZ,                -- Shopify itself was read around the sale: no such order
    pairs            JSONB NOT NULL DEFAULT '[]',
    reviewed_at      TIMESTAMPTZ,
    reviewed_by      TEXT,
    review_note      TEXT,
    first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    verdict_at       TIMESTAMPTZ
  )`);
await sql(`CREATE INDEX IF NOT EXISTS goat_order_checks_open ON goat_order_checks (sold_at DESC) WHERE NOT settled`);
// When a pass last looked at the order: the longest-waiting ones are taken first, so none is starved.
await sql(`ALTER TABLE goat_order_checks ADD COLUMN IF NOT EXISTS checked_at TIMESTAMPTZ`);
await sql(`CREATE INDEX IF NOT EXISTS goat_order_checks_sold ON goat_order_checks (sold_at DESC)`);


// ── II Export: entering the inventory in II BY HAND (docs/context/ii-export.md) ─────────
// II's bulk upload does not fill its meta fields, so after the recount the team types every
// shoe into II. One person TAKES a shoe (a style code with all its sizes) and nobody else can
// take it until it is done or released. `code` = the style code as letters and digits
// (iiShoeKey), or '#<item id>' for a pair with no style code. One shoe a person (the unique
// index on `holder`). A claim nobody has kept alive for 10 minutes is free again. `prices` = today's
// price per size, pulled when the shoe was taken: { "<size>": { value, basis } }.
await sql(`
  CREATE TABLE IF NOT EXISTS ii_entry_claims (
    code         TEXT PRIMARY KEY,
    username     TEXT NOT NULL,
    user_name    TEXT,
    claimed_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    prices       JSONB,
    priced_at    TIMESTAMPTZ
  )`);
// One row a HOLDER: the account + the browser it is signed in on (`holder` = 'username|device').
// The env `admin` login is shared by several people, so the account alone would make two people
// one holder (as edit_locks does for New Inventory, a holder is a session, not an account).
await sql(`ALTER TABLE ii_entry_claims ADD COLUMN IF NOT EXISTS holder TEXT`);
await sql(`UPDATE ii_entry_claims SET holder = username WHERE holder IS NULL`);
await sql(`DROP INDEX IF EXISTS ii_entry_claims_user_idx`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS ii_entry_claims_holder_idx ON ii_entry_claims (holder)`);
// A claim is for THE PAIRS THAT WERE ON THE ROW WHEN IT WAS TAKEN (`item_ids`), not for whatever
// the shoe holds later: pairs that arrive afterwards are a new row (owner, 2026-12-29). `id` is
// the number of this piece of work; the pairs it marks carry it (items.ii_entry_id), so each
// done row stays its own row.
await sql(`ALTER TABLE ii_entry_claims ADD COLUMN IF NOT EXISTS id BIGSERIAL`);
await sql(`ALTER TABLE ii_entry_claims ADD COLUMN IF NOT EXISTS item_ids BIGINT[] NOT NULL DEFAULT '{}'`);
await sql(`CREATE UNIQUE INDEX IF NOT EXISTS ii_entry_claims_id_idx ON ii_entry_claims (id)`);
// Who took a row, who marked it, who gave it back - the row's History (like New Inventory's).
await sql(`
  CREATE TABLE IF NOT EXISTS ii_entry_log (
    id         BIGSERIAL PRIMARY KEY,
    code       TEXT NOT NULL,
    entry_id   BIGINT,
    action     TEXT NOT NULL,
    username   TEXT,
    user_name  TEXT,
    pairs      INT,
    note       TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
await sql(`CREATE INDEX IF NOT EXISTS ii_entry_log_code_idx ON ii_entry_log (code, id)`);
// The mark "this pair was typed into II" (who, when, at what unit price). It is NOT
// items.added_to_intel_inv: that tick is from before the recount and 9 pairs in 10 carry it.
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS ii_entered_at TIMESTAMPTZ`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS ii_entered_by TEXT`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS ii_entered_price NUMERIC(10,2)`);
await sql(`ALTER TABLE items ADD COLUMN IF NOT EXISTS ii_entry_id BIGINT`);
await sql(`CREATE INDEX IF NOT EXISTS items_ii_entered_idx ON items (ii_entered_at) WHERE ii_entered_at IS NOT NULL`);


const LIVE_TABLES = [
  'shopify_listing_variants', 'listing_market_prices', 'kc_listings', 'kc_catalog', 'kc_overrides',
  'items', 'item_events', 'batches', 'batch_boxes', 'deleted_items', 'deleted_batches',
  'products', 'product_photos', 'locations', 'vin_stock', 'sales', 'suppliers', 'inbound_sites', 'users',
  'shein_category_map', 'shein_brand_map',
  'cross_pool', 'cross_listings', 'cross_sales', 'cross_groups', 'cross_comp_log',
  'app_settings', 'payout_presets', 'shipment_issues', 'shipment_tracking',
  'purchase_orders', 'po_boxes', 'po_lines', 'po_comments', 'po_resolutions', 'deleted_pos', 'deleted_po_boxes',
  'po_stores', 'po_store_charges', 'po_store_receipts', 'po_dropoff_receipts', 'po_label_files', 'presell_stock_po', 'presell_box_lines',
  'rescale_requests', 'rescale_request_items',
  'buy_carts', 'buy_cart_lines', 'buy_cart_events', 'buy_cart_files', 'buy_cart_card_reads', 'buy_cart_gift_cards',
  'buy_cart_receipt_lines', 'buy_cart_tasks', 'deleted_buy_carts',
  'online_orders', 'online_order_lines', 'online_order_events',
  'buy_logs', 'buy_log_lines', 'buy_log_payments', 'buy_log_pos',
  'tracking_duplicates',
  // Payout at receiving: the Batch page and a pair's card fill in as the worker prices them.
  'item_payout_snapshots',
  // Lost Package Tracker: the run row moves on every order checked, so its progress streams.
  'lost_pkg_runs',
  'email_receipts', 'user_purchase_emails',
  'presell_stock', 'presell_listings', 'presell_sales', 'presell_comp_sku', 'presell_comp_log', 'presell_entries', 'presell_stock_owners',
  'ebay_listings', 'ebay_listing_ends', 'ebay_price_edits', 'ebay_price_locks', 'stockx_listings', 'stockx_price_locks', 'stockx_price_edits', 'stockx_teach', 'stockx_daily', 'ebay_coupon_log', 'ebay_orders', 'shein_links',
  'shein_order_units', 'shein_shopify_orders', 'shein_live_runs', 'shein_live_items',
  'shein_listing_products', 'shein_listing_variants', 'shein_size_map', 'shein_listing_jobs', 'shein_listing_job_items', 'product_cutouts', 'shein_listing_actions',
  'cancellations', 'cancellation_photos', 'cancellation_events',
  'inbound_issues', 'inbound_issue_events', 'order_merchants',
  'stock_counts', 'stock_check_scans',
  'recounts', 'recount_scans', 'scan_outs', 'shoe_moves', 'ii_entry_claims',
  'ebay_sync_products', 'ebay_sync_links', 'ebay_sync_log', 'ebay_sync_profiles', 'ebay_sync_overrides',
  'poizon_orders',
  'online_order_receipt_checks', 'online_order_shipments',
  'restock_rows', 'restock_sold_windows',
  // Count Existing Stock → Check against Shopify: results land one SKU at a time.
  'existing_shopify_checks', 'existing_check_runs',
  // Order ledger: reservations from Shopify orders (docs/context/order-ledger.md).
  'order_ledger_orders', 'order_units', 'order_ledger_queue', 'order_ledger_notes',
  'goat_order_checks',
];
for (const t of LIVE_TABLES) {
  await sql(`DROP TRIGGER IF EXISTS sb_live ON ${t}`);   // the first, one-trigger version
  for (const [name, ev, ref] of [
    ['sb_live_ins', 'INSERT', 'NEW TABLE AS changed'],
    ['sb_live_upd', 'UPDATE', 'NEW TABLE AS changed'],
    ['sb_live_del', 'DELETE', 'OLD TABLE AS changed'],
  ]) {
    await sql(`DROP TRIGGER IF EXISTS ${name} ON ${t}`);
    await sql(`CREATE TRIGGER ${name} AFTER ${ev} ON ${t} REFERENCING ${ref}
               FOR EACH STATEMENT EXECUTE FUNCTION sb_notify_change()`);
  }
  await sql(`DROP TRIGGER IF EXISTS sb_live_trunc ON ${t}`);
  await sql(`CREATE TRIGGER sb_live_trunc AFTER TRUNCATE ON ${t}
             FOR EACH STATEMENT EXECUTE FUNCTION sb_notify_truncate()`);
}

const { rows: [{ count }] } = await sql(`SELECT count(*)::int AS count FROM users`);
const { rows: [{ b }] } = await sql(`SELECT count(*)::int AS b FROM batches`);
const { rows: [{ po }] } = await sql(`SELECT count(*)::int AS po FROM purchase_orders`);
const { rows: [{ bc }] } = await sql(`SELECT count(*)::int AS bc FROM buy_carts`);
console.log(`✓ Tables ready. users: ${count}, batches: ${b}, purchase_orders: ${po}, buy_carts: ${bc}`);
await pool.end();
