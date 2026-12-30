// GOAT-only cross-check — the worker (docs/context/order-ledger.md, "GOAT-only cross-check").
//
//   Alias order list (GET, newest first, paged) → goat_order_checks
//     → is it in Shopify?  our copies (order ledger, order index), then Shopify itself around the sale
//     → not in Shopify:    one of our own Alias listings (Pre-sell, Cross-Listing)? a GOAT-only pair?
//
// READ-ONLY everywhere: GET calls to Alias, read queries to Shopify, and the only table written is
// goat_order_checks. No pair is changed. It does not need the order ledger's start to be set.
//
// On in production only by default; LEDGER_GOAT_CHECK=on|off overrides (off also refuses "Check now").
import { dbConfigured, getSetting, setSetting, presellListingsByExternal, crossListingsByExternal } from './db.js';
import { aliasRecentOrders, aliasListingKey } from './alias.js';
import { gqlPaced, shopifyConfigured } from './shopify.js';
import { upsertGoatOrders, goatOrdersToCheck, shopifyOrdersForAlias, goatPairsFor, saveGoatVerdict, goatOrdersWaiting, claimGoatPass, releaseGoatPass, beatGoatPass } from './ledger-goat-db.js';
import { aliasOrderOf, goatVerdict, isCancelled, GRACE_MS, LOOKBACK_DAYS } from '../../src/lib/ledgerGoat.js';

export const GOAT_CHECK_KEY = 'ledger_goat_check';
const EVERY_MS = 15 * 60_000;       // a short pass: the newest page of Alias orders
const SHORT_REACH_MS = 2 * 60 * 60_000;
const DEEP_MS = 6 * 60 * 60_000;    // every 6 hours the whole look-back is read again (a late cancellation)
const MAX_PAGES = 20;               // 1,000 orders: about two weeks at the rate measured, a stop not a target
const PAGE_PAUSE_MS = 500;
const CONFIRMS_PER_PASS = 40;       // direct Shopify reads in one pass (each is paced a second apart)
const STALE_MS = 10 * 60_000;
const DAY = 86_400_000;

function flag(env = process.env) { return String(env.LEDGER_GOAT_CHECK || '').trim().toLowerCase(); }
/** Does the timed check run here? */
export function ledgerGoatEnabled(env = process.env) {
  if (flag(env) === 'on') return true;
  if (flag(env) === 'off') return false;
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'production';
}
/** May "Check now" read Alias from here? Everywhere except where it is switched off (the tests). */
export const ledgerGoatAllowed = (env = process.env) => flag(env) !== 'off';

// Shopify itself, around the sale: the proof our copies cannot give. Shopify's search does not
// find an order by an attribute (measured, shopify-order-index.js), but it does by its creation
// time, and the order is created seconds after the Alias sale.
const AROUND = `query LedgerGoatAround($q: String!, $after: String) {
  orders(first: 50, query: $q, after: $after) {
    edges { node { id name createdAt customAttributes { key value } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const BEFORE_MS = 2 * 60_000;
const AFTER_MS = 15 * 60_000;
/** → { ok: true, found: { id, name, by: 'shopify' } | null } | { ok: false, error, stop } */
export async function shopifyOrderAround(order, { run = gqlPaced, configured = shopifyConfigured } = {}) {
  const t = new Date(order?.sold_at || NaN).getTime();
  if (!configured() || !Number.isFinite(t)) return { ok: false, error: 'Shopify is not set up on this server.', stop: true };
  const q = `created_at:>='${new Date(t - BEFORE_MS).toISOString()}' AND created_at:<='${new Date(t + AFTER_MS).toISOString()}'`;
  let after = null;
  for (let p = 0; p < 4; p += 1) {
    const r = await run(AROUND, { q, after });
    if (!r.ok) return { ok: false, stop: !!(r.throttled || r.unauthorized || r.denied), error: r.throttled ? 'Shopify is busy.' : `Shopify answered ${r.status}.` };
    const conn = r.data?.orders;
    for (const { node } of conn?.edges || []) {
      const no = (node.customAttributes || []).find((a) => String(a?.key || '').toLowerCase() === 'g_order_number')?.value;
      if (String(no ?? '').trim() === String(order.alias_order_id ?? order.id)) return { ok: true, found: { id: String(node.id || '').split('/').pop(), name: node.name, by: 'shopify' } };
    }
    if (!conn?.pageInfo?.hasNextPage) return { ok: true, found: null };
    after = conn.pageInfo.endCursor;
  }
  return { ok: false, stop: false, error: 'Too many Shopify orders were made around this sale to read them all.' };
}

export async function readGoatCheckState() {
  try { return JSON.parse((await getSetting(GOAT_CHECK_KEY)) || 'null'); } catch { return null; }
}
export const goatCheckRunning = (s, now = Date.now()) => s?.state === 'running' && now - Date.parse(s.startedAt) < STALE_MS;

// What a pass touches — swappable in tests (e2e/order-ledger-goat.spec.js). No test reads Alias or Shopify.
export const IO = {
  ready: () => dbConfigured() && !!aliasListingKey(),
  page: (token) => aliasRecentOrders(50, token),
  pause: (ms) => new Promise((res) => setTimeout(res, ms)),
  upsert: upsertGoatOrders,
  toCheck: goatOrdersToCheck,
  waiting: goatOrdersWaiting,
  inShopify: shopifyOrdersForAlias,
  presell: (listingIds) => presellListingsByExternal('alias', listingIds),
  cross: crossListingsByExternal,
  pairs: goatPairsFor,
  confirm: shopifyOrderAround,
  save: saveGoatVerdict,
  claim: (by) => claimGoatPass(by, STALE_MS),
  release: releaseGoatPass,
  beat: beatGoatPass,
  getState: readGoatCheckState,
  setState: (s, by) => setSetting(GOAT_CHECK_KEY, JSON.stringify(s), by || 'auto'),
};

// Read the Alias list back to `reach`. → { orders, pages, error }
async function readAlias(io, reach, floor) {
  const orders = []; let token = null; let pages = 0; let error = null;
  while (pages < MAX_PAGES) {
    let r;
    try { r = await io.page(token); } catch (e) { r = { ok: false, status: 0, error: e.message }; }
    if (!r?.ok || !Array.isArray(r.data?.results)) { error = `The GOAT order list could not be read (${r?.error || `Alias answered ${r?.status}`}).`; break; }
    pages += 1;
    if (io.beat) await io.beat().catch(() => {});
    const got = r.data.results.map(aliasOrderOf).filter((o) => o.id && o.sold_at);
    orders.push(...got.filter((o) => Date.parse(o.sold_at) >= floor));
    const oldest = got.length ? Date.parse(got[got.length - 1].sold_at) : 0;
    token = r.data.pagination?.pagination_token || null;
    if (!got.length || oldest < reach || !r.data.pagination?.has_more || !token) break;
    // The stop was reached with older orders of the window still unread: said, never passed off as a
    // whole read (the pass then does not count as a full one, so the next pass reads again).
    if (pages >= MAX_PAGES) { error = `GOAT has more orders in the last ${LOOKBACK_DAYS} days than one check reads (${pages * 50}). The older ones were not read.`; break; }
    await io.pause(PAGE_PAUSE_MS);
  }
  return { orders, pages, error };
}

/**
 * One pass. `deep` reads the whole look-back from Alias (the first pass, every 6 hours, and
 * "Check now"); a short pass reads the newest orders only. Either way every stored order whose
 * verdict can still change is looked at again from our own tables.
 */
export async function goatCheckPass({ deep = false, by = 'auto', io = IO, now = Date.now() } = {}) {
  // One pass at a time ACROSS server processes: the turn is taken in the database.
  const turn = io.claim ? await io.claim(by) : 'none';
  if (!turn) return { ok: true, skipped: 'running', read: 0, pages: 0, checked: 0, changed: 0, confirms: 0, error: null };
  const mine = { ...io, beat: io.beat ? () => io.beat(turn) : null };
  try { return await passWithTurn({ deep, by, io: mine, now }); } finally { if (io.release) await io.release(turn).catch(() => {}); }
}

async function passWithTurn({ deep, by, io, now }) {
  const prev = (await io.getState()) || {};
  const isDeep = deep || !prev.lastDeepAt || now - Date.parse(prev.lastDeepAt) >= DEEP_MS;
  const floor = now - LOOKBACK_DAYS * DAY;
  const startedAt = new Date(now).toISOString();
  const began = Date.now();   // the pass keeps ONE clock: `now`, plus how long it has run
  await io.setState({ ...prev, state: 'running', startedAt, by }, by);
  const out = { read: 0, pages: 0, checked: 0, changed: 0, confirms: 0, error: null };
  try {
    const alias = await readAlias(io, isDeep ? floor : now - SHORT_REACH_MS, floor);
    out.read = alias.orders.length; out.pages = alias.pages; out.error = alias.error;
    await io.upsert(alias.orders);

    const rows = await io.toCheck();
    out.checked = rows.length;
    // More waiting than one pass takes: the rest are first in line for the next pass, and the page says so.
    out.left = io.waiting ? Math.max(0, (await io.waiting()) - rows.length) : 0;
    const found = await io.inShopify(rows.map((r) => r.alias_order_id));
    const listingIds = [...new Set(rows.map((r) => r.listing_id).filter(Boolean))];
    const presell = new Set((await io.presell(listingIds)).map((l) => l.external_id));
    const cross = new Set((await io.cross(listingIds)).map((l) => l.external_id));
    const knownOf = (r) => (cross.has(r.listing_id) ? 'cross' : presell.has(r.listing_id) ? 'presell' : null);
    // Only the orders that may need our pairs: not in Shopify, not cancelled, not one of our own listings.
    const suspects = rows.filter((r) => !found.has(r.alias_order_id) && !isCancelled(r.alias_status) && !knownOf(r));
    const pairs = await io.pairs(suspects.map((r) => r.style_key));

    let mayConfirm = true;
    let seen = 0;
    for (const r of rows) {
      seen += 1;
      if (io.beat && seen % 25 === 0) await io.beat().catch(() => {});
      const order = { ...r, status: r.alias_status };
      let shopify = found.get(r.alias_order_id) || null;
      const known = knownOf(r);
      let readAt = null;
      // Before an order is called "not in Shopify", Shopify itself is read around the sale, once.
      const due = !shopify && !known && !isCancelled(r.alias_status) && !r.shopify_read_at && now - new Date(r.sold_at).getTime() >= GRACE_MS;
      if (due && mayConfirm && out.confirms < CONFIRMS_PER_PASS) {
        out.confirms += 1;
        let c;
        try { c = await io.confirm(order); } catch (e) { c = { ok: false, error: e.message, stop: false }; }
        if (c.ok && c.found) shopify = c.found;
        else if (c.ok) readAt = new Date(now).toISOString();
        else { out.error = out.error || `Shopify could not be read for some orders (${c.error}).`; if (c.stop) mayConfirm = false; }
      }
      const v = goatVerdict({ order, shopify, shopifyChecked: !!(r.shopify_read_at || readAt), known, pairs, now });
      if (await io.save({ id: r.alias_order_id, ...v, shopify, shopifyReadAt: readAt })) out.changed += 1;
    }
  } catch (e) {
    out.error = e.message;
    console.error('[ledger-goat]', e.message);
  }
  const done = new Date(now + (Date.now() - began)).toISOString();
  await io.setState({
    state: 'done', by, startedAt, lastAt: done,
    lastDeepAt: isDeep && !out.error ? done : prev.lastDeepAt || null,
    read: out.read, checked: out.checked, left: out.left || 0, changed: out.changed, lastError: out.error,
  }, by);
  return { ok: !out.error, deep: isDeep, ...out };
}

let inFlight = null;
/** One pass at a time in this process. */
export function runGoatCheck(opts = {}) {
  if (inFlight) return inFlight;
  inFlight = goatCheckPass(opts).finally(() => { inFlight = null; });
  return inFlight;
}

let started = false;
export function startLedgerGoatWorker() {
  if (started || !ledgerGoatEnabled()) return;
  started = true;
  console.log(`[ledger-goat] on: GOAT orders are checked against Shopify every ${EVERY_MS / 60_000} min (read-only)`);
  const tick = async () => {
    try {
      if (!IO.ready() || goatCheckRunning(await readGoatCheckState())) return;
      const out = await runGoatCheck({ by: 'auto' });
      if (out.error) console.error('[ledger-goat]', out.error);
    } catch (e) { console.error('[ledger-goat] tick', e.message); }
  };
  setTimeout(() => { tick(); setInterval(tick, EVERY_MS).unref?.(); }, 130_000).unref?.();
}
