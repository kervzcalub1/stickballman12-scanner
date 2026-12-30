// GOAT-only cross-check — the database half (docs/context/order-ledger.md, "GOAT-only cross-check").
// Its own file so that api/_lib/db.js is not grown for it; every statement goes through dbQuery
// (positional parameters). It reads `items`, `order_ledger_orders`, `shopify_order_index` and
// writes ONLY `goat_order_checks`.
import { dbQuery } from './db.js';
import { NEEDS_PERSON, NOT_CHECKED } from '../../src/lib/ledgerGoat.js';

const COLS = `alias_order_id, listing_id, sku, name, size, style_key, size_key, alias_status, channel, price_cents, sold_at,
  verdict, settled, shopify_order_id, shopify_name, found_by, shopify_read_at, pairs, reviewed_at, reviewed_by, review_note,
  first_seen_at, verdict_at`;

/** Keep what Alias lists. A new order starts as 'new'; a known one only takes Alias's newer status. → rows written */
export async function upsertGoatOrders(orders = []) {
  const list = orders.filter((o) => o?.id);
  if (!list.length) return 0;
  const rows = await dbQuery(
    `INSERT INTO goat_order_checks (alias_order_id, listing_id, sku, name, size, style_key, size_key, alias_status, channel, price_cents, sold_at)
     SELECT x.id, x.listing_id, x.sku, x.name, x.size, x.style_key, x.size_key, x.status, x.channel, x.price_cents, x.sold_at
       FROM jsonb_to_recordset($1::jsonb) AS x(id text, listing_id text, sku text, name text, size text, style_key text, size_key text,
                                               status text, channel text, price_cents int, sold_at timestamptz)
     ON CONFLICT (alias_order_id) DO UPDATE SET alias_status = EXCLUDED.alias_status,
       -- A settled order that Alias now calls cancelled (or no longer does) is looked at again, so
       -- its verdict and sentence follow. What a person wrote when they looked at it is kept.
       settled = CASE WHEN (coalesce(goat_order_checks.alias_status, '') ~* 'CANCEL') IS DISTINCT FROM (coalesce(EXCLUDED.alias_status, '') ~* 'CANCEL')
                      THEN false ELSE goat_order_checks.settled END
       WHERE goat_order_checks.alias_status IS DISTINCT FROM EXCLUDED.alias_status
     RETURNING alias_order_id`,
    [JSON.stringify(list)],
  );
  return rows.length;
}

/**
 * Take the turn to run a pass: ONE statement, so two server processes (or a timer and a "Check
 * now" in different processes) cannot both start. A turn older than `staleMs` belongs to a
 * process that died and is taken over. → the turn's own token, or null when another pass has it.
 * The token is the owner: only its holder can keep the turn alive or give it back, so a pass that
 * was taken over cannot touch its successor's turn.
 */
export async function claimGoatPass(by = 'auto', staleMs = 20 * 60_000) {
  const token = `held:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const rows = await dbQuery(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('ledger_goat_lock', $3, $1, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
       WHERE app_settings.value NOT LIKE 'held:%' OR app_settings.updated_at < now() - ($2::int * interval '1 millisecond')
     RETURNING key`, [String(by || 'auto'), Math.trunc(staleMs), token]);
  return rows.length > 0 ? token : null;
}
/** A long pass says it is still alive, so its turn is not taken over while it works. */
export const beatGoatPass = (token) => dbQuery(`UPDATE app_settings SET updated_at = now() WHERE key = 'ledger_goat_lock' AND value = $1`, [String(token || '')]);
export const releaseGoatPass = (token) => dbQuery(`UPDATE app_settings SET value = 'free', updated_at = now() WHERE key = 'ledger_goat_lock' AND value = $1`, [String(token || '')]);

/**
 * The orders whose verdict can still change: the ones a pass has waited longest to look at come
 * first (never looked at, then the oldest look), and each one taken is stamped, so when there are
 * more than one pass takes, the next pass takes the others. None is starved. Newest first in the answer.
 */
export async function goatOrdersToCheck(limit = 600) {
  const rows = await dbQuery(
    `WITH pick AS (
       SELECT alias_order_id FROM goat_order_checks WHERE NOT settled
        ORDER BY checked_at NULLS FIRST, sold_at DESC NULLS LAST LIMIT $1 FOR UPDATE SKIP LOCKED)
     UPDATE goat_order_checks g SET checked_at = now() FROM pick WHERE g.alias_order_id = pick.alias_order_id
     RETURNING ${COLS.split(',').map((c) => `g.${c.trim()}`).join(', ')}`, [limit]);
  return rows.sort((a, b) => (Date.parse(b.sold_at) || 0) - (Date.parse(a.sold_at) || 0));
}
/** How many orders still wait for a verdict that can change (the page says so when one pass cannot take them all). */
export const goatOrdersWaiting = async () => Number((await dbQuery(`SELECT count(*)::int AS n FROM goat_order_checks WHERE NOT settled`))[0]?.n || 0);

/**
 * Which of these Alias order numbers a Shopify order carries, from OUR copies of Shopify's orders:
 * the order ledger when it holds the order, else the older order index. → Map(number → { id, name, by })
 * A number missing here is NOT proof: both copies drop an Alias number of six digits or fewer
 * (orderIndexRow reads it as one of our own "#33938" names), and neither is filled on a dev machine.
 */
export async function shopifyOrdersForAlias(ids = []) {
  const out = new Map();
  const list = [...new Set(ids.map(String).filter(Boolean))];
  if (!list.length) return out;
  const index = await dbQuery(
    `SELECT shopify_order_id AS id, name, numbers FROM shopify_order_index WHERE platform = 'alias' AND numbers && $1::text[]`, [list]);
  for (const r of index) for (const n of r.numbers || []) if (list.includes(n)) out.set(n, { id: r.id, name: r.name, by: 'index' });
  const ledger = await dbQuery(
    `SELECT platform_order_no AS no, shopify_order_id AS id, name FROM order_ledger_orders
      WHERE platform = 'alias' AND platform_order_no = ANY($1::text[])`, [list]);
  for (const r of ledger) out.set(r.no, { id: r.id, name: r.name, by: 'ledger' });
  return out;
}

// Every style code of a SKU column as a key — the same expression as skuKeysSql in api/_lib/db.js.
const keys = (col) => `ARRAY(SELECT regexp_replace(c, '[^A-Z0-9]', '', 'g') FROM unnest(regexp_split_to_array(upper(coalesce(${col}, '')), '[/,|]')) c)`;

/** Our pairs of these style codes (any size, any status; empty shoe boxes left out). The size and status rules are in goatVerdict. */
export async function goatPairsFor(styleKeys = []) {
  const list = [...new Set(styleKeys.filter(Boolean))];
  if (!list.length) return [];
  return dbQuery(
    `SELECT i.vin, i.sku, i.size, i.original_sku, i.original_size, i.status, coalesce(i.goat_only, false) AS goat_only, i.updated_at
       FROM items i LEFT JOIN batches b ON b.id = i.batch_id
      WHERE (b.kind IS NULL OR b.kind <> 'boxes')
        AND (${keys('i.sku')} && $1::text[] OR ${keys('i.original_sku')} && $1::text[])`, [list]);
}

/** Write a verdict, only when something changed (the table wakes the page). → true when written */
export async function saveGoatVerdict({ id, verdict, settled, pairs = [], shopify = null, shopifyReadAt = null }) {
  const rows = await dbQuery(
    `UPDATE goat_order_checks SET
       verdict_at = CASE WHEN verdict IS DISTINCT FROM $2::text THEN now() ELSE verdict_at END,
       verdict = $2::text, settled = $3::boolean, pairs = $4::jsonb,
       shopify_order_id = $5::text, shopify_name = $6::text, found_by = $7::text,
       shopify_read_at = coalesce($8::timestamptz, shopify_read_at)
     WHERE alias_order_id = $1
       AND (verdict IS DISTINCT FROM $2::text OR settled IS DISTINCT FROM $3::boolean OR pairs IS DISTINCT FROM $4::jsonb
            OR shopify_order_id IS DISTINCT FROM $5::text OR ($8::timestamptz IS NOT NULL AND shopify_read_at IS NULL))
     RETURNING alias_order_id`,
    [String(id), verdict, !!settled, JSON.stringify(pairs || []), shopify?.id || null, shopify?.name || null, shopify?.by || null, shopifyReadAt],
  );
  return rows.length > 0;
}

/** A person looked at an order that needed one. It is not checked again. → the row, or null */
export async function reviewGoatOrder({ id, note, who }) {
  const rows = await dbQuery(
    `UPDATE goat_order_checks SET reviewed_at = now(), reviewed_by = $2, review_note = $3, settled = true
      WHERE alias_order_id = $1 AND verdict = ANY($4::text[]) AND reviewed_at IS NULL
      RETURNING alias_order_id`,
    [String(id), who || null, note, NEEDS_PERSON]);
  return rows[0] || null;
}

/** What the page shows: the orders that need a person, the ones not checked yet, the newest of the rest, and the totals. */
export async function goatCheckList({ fine = 300 } = {}) {
  const [needs, pending, rest, counts] = await Promise.all([
    dbQuery(`SELECT ${COLS} FROM goat_order_checks WHERE verdict = ANY($1::text[]) AND reviewed_at IS NULL ORDER BY sold_at DESC NULLS LAST LIMIT 500`, [NEEDS_PERSON]),
    dbQuery(`SELECT ${COLS} FROM goat_order_checks WHERE verdict = ANY($1::text[]) ORDER BY sold_at DESC NULLS LAST LIMIT 200`, [NOT_CHECKED]),
    dbQuery(`SELECT ${COLS} FROM goat_order_checks
              WHERE NOT (verdict = ANY($1::text[])) AND (NOT (verdict = ANY($2::text[])) OR reviewed_at IS NOT NULL)
              ORDER BY sold_at DESC NULLS LAST LIMIT $3`, [NOT_CHECKED, NEEDS_PERSON, fine]),
    dbQuery(`SELECT verdict, (reviewed_at IS NOT NULL) AS reviewed, count(*)::int AS n FROM goat_order_checks GROUP BY 1, 2`),
  ]);
  return { needs, pending, fine: rest, counts };
}
