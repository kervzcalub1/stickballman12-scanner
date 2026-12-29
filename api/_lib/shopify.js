// Shopify — the single sales feed.
//
// Shopify is the AGGREGATOR here, not one channel among several: GOAT, StockX, TikTok,
// Kicks Crew and the online store all land as Shopify orders with the channel attached.
// That is why this replaced both the monthly CSV export (18,686 rows — it *was* this
// data) and the per-platform sales pulls: one feed, every channel, attributed.
//
// Three things that shape the code:
//
// 1. **The style ID is not in the `sku` field.** That field holds an internal code
//    ("10101157"); the style lives in the line-item TITLE, in one of four shapes —
//    "(FB2599-011)", "(CI1694-001 2024)", "- IF4396-103", or a bare "- JS3931".
//    `styleFromTitle` gets ~97% of them; the rest genuinely have no code in the title
//    and are counted as unmatched rather than quietly dropped.
//
// 2. **How far back depends on the SCOPE.** With plain `read_orders` Shopify serves the
//    last 60 days and silently returns nothing older (measured: 55–60 days back returns
//    rows, 70–75 does not). With `read_all_orders` the limit lifts — 180 days confirmed.
//    `MAX_WINDOW_DAYS` is our own cost bound on top of that, not Shopify's.
//
// 3. **Inventory needs its own scopes.** read_products / read_inventory are separate
//    grants from read_orders. When they're absent the call degrades to a clear
//    "not permitted" rather than an error or, worse, a zero — "none left" and "we can't
//    see it" are opposite answers, and only one of them sends someone to a shelf.
import crypto from 'node:crypto';
import { cacheGet, cacheSet } from './util.js';
import { estDate } from '../../src/lib/format.js';

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-07';
const SALES_TTL = 30 * 60 * 1000;
const PAGE = 250;
const MAX_PAGES = 60;          // 15,000 orders — a stop, not a target
// A COST bound, not a permission one. With `read_all_orders` granted, Shopify will
// serve 180 days and more — but this store does ~1,400 orders a week, so a 180-day
// window is ~36,000 orders and 140+ pages. 90 days is the most that answers inside a
// chat turn. Raise it only alongside a smarter fetch (incremental, or persisted).
export const MAX_WINDOW_DAYS = 90;

const clientId = () => process.env.SHOPIFY_CLIENT_ID;
const clientSecret = () => process.env.SHOPIFY_CLIENT_SECRET || process.env.SHOPIFY_SECRET_KEY;
const canMint = () => !!(clientId() && clientSecret());

export function shopifyConfigured() {
  return !!(process.env.SHOPIFY_STORE_DOMAIN && (process.env.SHOPIFY_ACCESS_TOKEN || canMint()));
}

const domain = () => String(process.env.SHOPIFY_STORE_DOMAIN || '')
  .replace(/^https?:\/\//, '').replace(/\/$/, '');

// The token RENEWS ITSELF (2026-10-08). A Dev Dashboard app's client-credentials token
// lives 24 hours (`expires_in: 86399`), so a token pasted into Railway was a sales feed
// and a Save button that died the next day. The token in use is kept until Shopify
// actually refuses it — SHOPIFY_ACCESS_TOKEN first, then whatever was minted — and only
// a 401 mints a new one from the client id + secret (the owner's call: use a token until
// it expires, don't replace a working one early). A revoked token and an expired one
// look identical from here, and both are fixed the same way. A minted token lives in
// memory only; after a restart the env token is tried first again.
let minted = null;   // the token minted after the last refusal
let minting = null;  // one exchange in flight, shared by everyone who hit the 401 meanwhile

async function mintToken() {
  const r = await fetch(`https://${domain()}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: clientId(), client_secret: clientSecret(), grant_type: 'client_credentials' }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.access_token) {
    // Never log the response body whole — on success it IS the credential.
    console.error(`[shopify] token exchange failed (${r.status}) ${data?.error || ''} ${data?.error_description || ''}`.trim());
    return null;
  }
  console.log('[shopify] access token was refused — minted a new one from the client credentials.');
  minted = data.access_token;
  return minted;
}

const currentToken = () => minted || process.env.SHOPIFY_ACCESS_TOKEN;

// Mint a replacement for `refused`. Requests that 401'd on the same token share one
// exchange; one that 401'd on a token ALREADY replaced just takes the replacement.
async function renewToken(refused) {
  if (minted && minted !== refused) return minted;
  if (!minting) minting = mintToken().catch((e) => { console.error(`[shopify] token exchange failed: ${e.message}`); return null; }).finally(() => { minting = null; });
  return minting;
}

const post = (token, query, variables) => fetch(`https://${domain()}/admin/api/${API_VERSION}/graphql.json`, {
  method: 'POST',
  headers: {
    'X-Shopify-Access-Token': token,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ query, variables }),
  signal: AbortSignal.timeout(30_000),
});

async function gql(query, variables) {
  const used = currentToken();
  let r = used ? await post(used, query, variables) : new Response(null, { status: 401 });
  // A 401 means Shopify never ran the request, so retrying — mutations included — is
  // safe. One retry on a freshly minted token; a second 401 is a real refusal.
  if (r.status === 401 && canMint()) {
    const fresh = await renewToken(used);
    if (fresh) r = await post(fresh, query, variables);
  }
  const data = await r.json().catch(() => null);
  // Shopify answers 200 with an `errors` array for permission problems, so a bare
  // `r.ok` check would read a refusal as success. It is not ALWAYS an array, though:
  // an auth-level failure comes back as `{"errors": "Invalid API key or access token"}`,
  // a bare string, and calling .find on that threw — taking down every caller of this
  // helper, including tools that had perfectly good non-Shopify data to return.
  const errs = Array.isArray(data?.errors)
    ? data.errors
    : (data?.errors ? [{ message: String(data.errors) }] : []);
  const text = errs.map((e) => e?.message || '').join(' | ');
  // TWO different refusals, and they had one name between them (2026-08-26). A dead
  // token answers 401 "Invalid API key or access token"; a live token missing a grant
  // answers 200 with "Access denied for orders field". Both used to surface as "not
  // permitted", which sends whoever reads it to the scopes screen — where a revoked
  // token looks perfectly fine, because the scopes ARE right. The fixes are different
  // people doing different things, so the diagnosis has to be too.
  const unauthorized = r.status === 401 || /invalid api key|unrecognized login|wrong password/i.test(text);
  const denied = !unauthorized && /access denied|scope|not approved/i.test(text);
  const throttled = r.status === 429 || errs.some((e) => e?.extensions?.code === 'THROTTLED') || /throttled/i.test(text);
  return {
    throttled,
    ok: r.ok && !errs.length,
    status: r.status,
    data: data?.data,
    errors: errs.length ? errs : undefined,
    unauthorized,
    denied,
  };
}

// Reads for eBay Sync: at least a second between calls (SHEIN's sale mutations always have room), and a
// throttled answer is waited out a few times before the read gives up (the caller then aborts cleanly).
const PAGE_GAP_MS = () => Number(process.env.EBAY_SYNC_PAGE_GAP_MS ?? 1000);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
let lastPaced = 0;
export async function gqlPaced(query, variables) {
  let r;
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastPaced + PAGE_GAP_MS() - Date.now();
    if (wait > 0) await sleep(wait);
    r = await gql(query, variables);
    lastPaced = Date.now();
    if (!r.throttled) return r;
    await sleep(Math.min(8000, 1000 * 2 ** attempt) * (PAGE_GAP_MS() / 1000));   // scales with the page gap (tests set it tiny)
  }
  return r;
}

/* ------------------------------------------------------------------ */
/* Style IDs out of line-item titles                                   */
/* ------------------------------------------------------------------ */

const DASHED = /\b([A-Z0-9]{4,10}[-–][A-Z0-9]{2,5})\b/gi;
const BARE = /^[A-Z]{1,3}[A-Z0-9]{3,9}$/i;
const hasDigit = (s) => /\d/.test(s);

// A style code is alphanumeric with at least one digit. The digit requirement is what
// keeps "Gel-Kayano" and "T-Shirt" out of the results.
export function styleFromTitle(title) {
  const t = String(title || '');
  const dashed = [...t.matchAll(DASHED)]
    .map((m) => m[1].replace('–', '-').toUpperCase())
    .filter((c) => hasDigit(c) && !/^\d{1,3}-\d{1,3}$/.test(c));
  if (dashed.length) return dashed[dashed.length - 1];
  const tail = t.match(/[-–]\s*([A-Z0-9]{4,10})\s*$/i);
  if (tail && hasDigit(tail[1])) return tail[1].toUpperCase();
  for (const m of [...t.matchAll(/\(([^()]{3,40})\)/g)].reverse()) {
    for (const w of m[1].trim().split(/\s+/)) if (BARE.test(w) && hasDigit(w)) return w.toUpperCase();
  }
  return null;
}

// Compare on alphanumerics only: the same shoe is written "HQ4309 610", "HQ4309-610"
// and "hq4309610" across the systems this app talks to.
const key = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* ------------------------------------------------------------------ */
/* Sales                                                               */
/* ------------------------------------------------------------------ */

const ORDERS_QUERY = `query Sales($q: String!, $after: String) {
  orders(first: ${PAGE}, query: $q, sortKey: CREATED_AT, reverse: true, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node {
      name createdAt
      channelInformation { channelDefinition { channelName } }
      app { name }
      lineItems(first: 10) { edges { node {
        title quantity variantTitle
        originalUnitPriceSet { shopMoney { amount } }
      } } }
    } }
  }
}`;

const estDaysAgo = (days) => {
  const est = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  est.setDate(est.getDate() - days);
  return est.toISOString().slice(0, 10);
};

/**
 * Every sale in the window, aggregated ONCE by style and cached. Both "what's selling"
 * and "how fast does this SKU move" read from the same aggregate, so a per-SKU question
 * costs nothing after the first fetch.
 */
export async function shopifySales({ days = 7, windows = null, maxPages = MAX_PAGES } = {}) {
  if (!shopifyConfigured()) return null;
  const d = Math.max(1, Math.min(MAX_WINDOW_DAYS, Number(days) || 7));
  // `windows` (restock-windows.js): ALSO count each style's units inside shorter windows of the
  // same read ([7, 15, 30, 60, 90] → `win: { 7: n, … }` on every style), so one pass over the
  // orders answers "the most sold in 7 / 15 / 30 / 60 / 90 days". Orders come newest first, so
  // a read that stops early (`truncated`) still holds every window that ends before the oldest
  // day it read — `oldest_day` says which. `maxPages` lets that one long read go past the
  // usual stop; nothing else passes it.
  const wins = Array.isArray(windows) ? [...new Set(windows.map(Number).filter((w) => Number.isInteger(w) && w >= 1 && w <= d))] : [];
  const winFrom = wins.map((w) => [w, estDaysAgo(w)]);
  const pagesMax = Math.max(1, Math.min(200, Math.round(Number(maxPages)) || MAX_PAGES));
  let oldestDay = null;
  const cacheKey = wins.length ? `shop:sales:${d}:w${wins.join('.')}:p${pagesMax}` : `shop:sales:${d}`;
  const hit = cacheGet(cacheKey);
  if (hit !== null) return hit;

  const byStyle = new Map();
  const byChannel = {};
  // Money and calendar months, bucketed inside the fetch that already runs. "Sales" means
  // dollars as often as it means pairs, and "how did each month go" is the question people
  // actually ask — neither costs an extra call, only arithmetic on rows already in hand.
  const byMonth = new Map();
  let revenue = 0;
  let orders = 0; let units = 0; let unmatched = 0;
  let after = null; let truncated = false;
  // A page that answered 200 without a readable orders list. The loop below already stops
  // there; `complete` (in the answer) is how a caller that REPLACES stored data with this
  // one (Restock) tells "that is every sale" from "that is where reading stopped".
  let unreadable = false;

  for (let page = 0; page < pagesMax; page += 1) {
    const r = await gql(ORDERS_QUERY, { q: `created_at:>=${estDaysAgo(d)}`, after });
    if (!r.ok) {
      if (r.unauthorized) console.error('[shopify] access token rejected (401) and no new one could be minted — check SHOPIFY_CLIENT_ID / SHOPIFY_SECRET_KEY and that the app is installed.');
      return {
        error: r.unauthorized
          ? 'Shopify rejected our access token and a new one could not be minted, so no sales can be read until that is fixed.'
          : r.denied ? 'not permitted' : 'Shopify sales lookup failed',
        days: d,
      };
    }
    const conn = r.data?.orders;
    // Readable = the list of orders, a page marker that SAYS whether there is more, and for
    // every order its line items (an order whose lines did not come back would count as an
    // order that sold nothing).
    if (!conn || !Array.isArray(conn.edges) || typeof conn.pageInfo?.hasNextPage !== 'boolean'
      || conn.edges.some((e) => !e?.node || !Array.isArray(e.node.lineItems?.edges) || e.node.lineItems.edges.some((li) => !li?.node))) unreadable = true;
    for (const edge of conn?.edges || []) {
      const node = edge?.node;
      if (!node) continue;             // an edge with no order in it (the page is already marked unreadable)
      orders += 1;
      const channel = node.channelInformation?.channelDefinition?.channelName || node.app?.name || 'unknown';
      byChannel[channel] = (byChannel[channel] || 0) + 1;
      // The month an order belongs to is its EST month, never the host's or UTC's — an
      // order placed 8pm EST on the 31st is that month's, and UTC would file it in the next.
      const day = estDate(node.createdAt);
      if (!oldestDay || day < oldestDay) oldestDay = day;
      const mk = day.slice(0, 7);
      const month = byMonth.get(mk) || { month: mk, orders: 0, units: 0, revenue: 0, channels: {} };
      month.orders += 1;
      byMonth.set(mk, month);
      for (const li of node.lineItems?.edges || []) {
        const item = li?.node;
        if (!item) continue;           // a line with nothing in it (the page is already marked unreadable)
        const qty = Number(item.quantity) || 1;
        units += qty;
        // Read the money BEFORE the unmatched-style bail-out. A line whose title carries no
        // style code is still a sale that took money; dropping it here would understate
        // every revenue figure by whatever the unmatched units were worth.
        const price = Number(item.originalUnitPriceSet?.shopMoney?.amount);
        const money = Number.isFinite(price) && price > 0 ? price * qty : 0;
        revenue += money;
        month.units += qty;
        month.revenue += money;
        const mc = month.channels[channel] || { units: 0, revenue: 0 };
        mc.units += qty;
        mc.revenue += money;
        month.channels[channel] = mc;
        const style = styleFromTitle(item.title);
        if (!style) { unmatched += qty; continue; }
        const k = key(style);
        const e = byStyle.get(k) || { style_id: style, name: item.title, sold: 0, revenue: 0, channels: {}, sizes: {}, prices: [], last_sold: null };
        e.sold += qty;
        if (winFrom.length) { e.win = e.win || {}; for (const [w, from] of winFrom) if (day >= from) e.win[w] = (e.win[w] || 0) + qty; }
        e.channels[channel] = (e.channels[channel] || 0) + qty;
        if (item.variantTitle) e.sizes[item.variantTitle] = (e.sizes[item.variantTitle] || 0) + qty;
        if (Number.isFinite(price) && price > 0) e.prices.push(price);
        e.revenue += money;
        // `day` is the EST civil date computed above. It used to be a UTC slice of
        // createdAt, which dated an evening sale to tomorrow.
        if (!e.last_sold || day > e.last_sold) e.last_sold = day;
        byStyle.set(k, e);
      }
    }
    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
    if (page === pagesMax - 1) truncated = true;
  }

  const money2 = (n) => Math.round(n * 100) / 100;

  // Newest month first. The oldest and newest entries are marked `partial`: the window is
  // a rolling number of days, so it opens part-way through one month and ends part-way
  // through the current one. An unmarked part-month reads as a collapse in trade that
  // never happened, which is the one way a monthly table actively misleads.
  const monthRows = [...byMonth.values()]
    .sort((a, b) => (a.month < b.month ? 1 : -1))
    .map((m) => ({
      ...m,
      revenue: money2(m.revenue),
      channels: Object.fromEntries(Object.entries(m.channels)
        .map(([k, v]) => [k, { units: v.units, revenue: money2(v.revenue) }])
        .sort((a, b) => b[1].units - a[1].units)),
    }));
  if (monthRows.length) {
    monthRows[0].partial = true;
    monthRows[monthRows.length - 1].partial = true;
  }

  const out = {
    days: d,
    orders,
    units,
    revenue: money2(revenue),
    // Titles with no style code in them. Reported, never silently folded into a style.
    unmatched_units: unmatched,
    channels: byChannel,
    // Whole calendar months, newest first. The FIRST and LAST are part-months — the window
    // is a rolling N days, not a run of complete months — and each says so, because a
    // part-month read as a full one looks like a collapse in sales that never happened.
    months: monthRows,
    months_note: 'Calendar months inside the window. The oldest and newest are PART months — the window is a rolling number of days, so neither is a full month of trading.',
    truncated,
    // The oldest EST day an order was read from (newest first): with `truncated`, the windows
    // that start AFTER this day are still whole.
    oldest_day: oldestDay,
    win_from: Object.fromEntries(winFrom),
    // true only when every page of the window was read to its end.
    complete: !truncated && !unreadable,
    // A page answered without its orders or their lines somewhere in what WAS read: no window is sure.
    unreadable,
    styles: [...byStyle.values()].map((e) => ({
      ...e,
      avg_price: e.prices.length ? Math.round((e.prices.reduce((a, b) => a + b, 0) / e.prices.length) * 100) / 100 : null,
      prices: undefined,
      revenue: money2(e.revenue),
    })).sort((a, b) => b.sold - a.sold || a.style_id.localeCompare(b.style_id)),
    source: 'Shopify orders (all channels)',
  };
  cacheSet(cacheKey, out, SALES_TTL);
  return out;
}

/** What's selling, ranked, with the channel split that makes it actionable. */
export async function shopifyTopSellers({ days = 7, limit = 10 } = {}) {
  const all = await shopifySales({ days });
  if (!all || all.error) return all;
  const n = Math.max(1, Math.min(50, Number(limit) || 10));
  return { ...all, styles: all.styles.slice(0, n) };
}

/** How fast one style is selling, and where. */
export async function shopifyVelocity(sku, { days = 30 } = {}) {
  const all = await shopifySales({ days });
  if (!all || all.error) return all;
  const want = String(sku || '').split('/').map(key).filter(Boolean);
  const row = all.styles.find((s) => want.includes(key(s.style_id)));
  const sold = row?.sold || 0;
  const perWeek = sold / (all.days / 7);
  return {
    sku, days: all.days, sold, channels: row?.channels || {},
    sizes: row?.sizes || {}, last_sold: row?.last_sold || null, avg_price: row?.avg_price ?? null,
    per_week: Math.round(perWeek * 10) / 10,
    liquidity: perWeek >= 7 ? 'daily' : perWeek >= 1 ? 'weekly' : 'monthly',
    source: 'Shopify orders (all channels)',
  };
}

/* ------------------------------------------------------------------ */
/* Inventory — needs read_products / read_inventory                    */
/* ------------------------------------------------------------------ */

const INVENTORY_QUERY = `query Inv($q: String!) {
  productVariants(first: 100, query: $q) {
    edges { node {
      title sku inventoryQuantity
      product { title }
    } }
  }
}`;

/**
 * What Shopify thinks is in stock for a style. Requires `read_products` (and
 * `read_inventory` for per-location detail) — without them this returns a clear
 * `permission` result rather than an error or, worse, a zero that reads as "none left".
 */
export async function shopifyInventoryForSku(sku) {
  if (!shopifyConfigured()) return null;
  const term = String(sku || '').trim();
  if (!term) return null;
  const cacheKey = `shop:inv:${key(term)}`;
  const hit = cacheGet(cacheKey);
  if (hit !== null) return hit;

  const r = await gql(INVENTORY_QUERY, { q: term });
  if (!r.ok) {
    const out = r.unauthorized
      ? { permission: 'Shopify rejected our access token — it is revoked or wrong. Say the quantity is unavailable and that the Shopify connection needs reconnecting; do not report zero.' }
      : r.denied
        ? { permission: 'Shopify inventory needs the read_products / read_inventory scopes, which this token does not have. Say the quantity is unavailable — do not report zero.' }
        : { error: 'Shopify inventory lookup failed' };
    // 60s, not the 5 minutes this used to be. A permissions failure gets fixed within
    // seconds of someone noticing it, and caching the refusal makes the fix look like
    // it didn't work — which is exactly how an afternoon gets lost.
    cacheSet(cacheKey, out, 60 * 1000);
    return out;
  }
  const rows = (r.data?.productVariants?.edges || []).map((e) => e.node);
  const bySize = {};
  let total = 0;
  for (const v of rows) {
    const qty = Number(v.inventoryQuantity) || 0;
    if (qty <= 0) continue;
    total += qty;
    bySize[v.title || '?'] = (bySize[v.title || '?'] || 0) + qty;
  }
  const out = { total, sizes: bySize, variants: rows.length, source: 'Shopify inventory' };
  cacheSet(cacheKey, out, 10 * 60 * 1000);
  return out;
}

/* ------------------------------------------------------------------ */
/* Shopify Listings (PH) — docs/context/shopify-listings.md            */
/* ------------------------------------------------------------------ */

// Why a refusal happened, in words that send the reader to the right fix.
function failure(r, what) {
  if (r.throttled) return { error: 'Shopify is busy (throttled), so the read was stopped. It will be tried again later.', code: 'throttled' };
  if (r.unauthorized) return { error: 'Shopify rejected our access token, and a new one could not be minted — check SHOPIFY_CLIENT_ID / SHOPIFY_SECRET_KEY and that the app is still installed on the store.', code: 'unauthorized' };
  if (r.denied) {
    return what === 'write'
      ? { error: 'Shopify refused the price change: the app needs the write_products scope. Add it to the “Stickballman12 AI” app in the Dev Dashboard, release, and approve it on the store.', code: 'denied' }
      : { error: 'Shopify refused: the app needs the read_products scope.', code: 'denied' };
  }
  return { error: r.errors?.map((e) => e.message).join(' | ') || `Shopify answered ${r.status}`, code: 'error' };
}

const VARIANTS_QUERY = `query Variants($after: String) {
  productVariants(first: 250, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node {
      id sku title price compareAtPrice inventoryQuantity
      selectedOptions { name value }
      product { id title status handle featuredMedia { preview { image { url(transform: { maxWidth: 96 }) } } } }
    } }
  }
}`;

// One variant as Shopify Listings uses it (shared by the full read and the one-product read).
function listingVariantRow(v, product) {
  const size = (v.selectedOptions || []).find((o) => /size/i.test(o.name))?.value ?? v.title;
  const skuStyle = /[A-Z]/i.test(v.sku || '') && /\d/.test(v.sku || '') && String(v.sku).length >= 5 ? String(v.sku).toUpperCase() : null;
  return {
    variantId: v.id, productId: product?.id || null, productTitle: product?.title || '',
    status: product?.status || null, handle: product?.handle || null,
    image: product?.featuredMedia?.preview?.image?.url || null,
    sku: v.sku || '', size: String(size ?? '').trim(),
    price: v.price, compareAt: v.compareAtPrice ?? null,
    // A whole number or nothing: `true`, "3" or 1.5 is not a quantity (Number(true) is 1).
    qty: typeof v.inventoryQuantity === 'number' && Number.isInteger(v.inventoryQuantity) ? v.inventoryQuantity : null,
    style: styleFromTitle(product?.title) || skuStyle,
  };
}

/**
 * ONE product's variants as Shopify has them now (a webhook said it changed) → { variants } ·
 * { gone: true } when Shopify no longer has it · { error } when the read failed.
 */
export async function shopifyProductListingVariants(productId, { run = null } = {}) {
  // (`run` stands in for the Shopify call in a test.)
  if (!run && !shopifyConfigured()) return { error: 'Shopify is not configured on the server.', code: 'config' };
  const id = String(productId).startsWith('gid://') ? String(productId) : `gid://shopify/Product/${productId}`;
  const out = []; const seen = new Set();
  let after = null;
  for (let page = 0; page < 10; page++) {
    const r = await (run || gql)(`query($id: ID!, $after: String) { product(id: $id) {
      id title status handle featuredMedia { preview { image { url(transform: { maxWidth: 96 }) } } }
      variants(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
        edges { node { id sku title price compareAtPrice inventoryQuantity selectedOptions { name value } } } } } }`, { id, after });
    if (!r.ok) return failure(r, 'read');
    // "Gone" only on Shopify's own word: an answer that carries `product: null`. An answer
    // with no `product` field at all (an unreadable 200) is not a deletion — callers drop the
    // stored copy on `gone`, and a KicksCrew send takes it as "nothing in stock".
    if (!r.data || typeof r.data !== 'object' || !('product' in r.data)) return { error: 'Shopify answered without the product.', code: 'empty' };
    const p = r.data.product;
    if (p === null) return { gone: true, productId: id };
    if (typeof p !== 'object' || !Array.isArray(p.variants?.edges) || typeof p.variants?.pageInfo?.hasNextPage !== 'boolean')
      return { error: 'Shopify answered with a product that could not be read.', code: 'empty' };
    // The answer must be about the product that was asked for (callers REPLACE their copy of
    // `id` with it), and a variant may appear once: the same one on two pages would count twice.
    if (p.id !== id) return { error: 'Shopify answered with a different product.', code: 'empty' };
    for (const edge of p.variants.edges) {
      const node = edge?.node;
      if (!node || typeof node.id !== 'string' || !node.id || seen.has(node.id)) return { error: 'Shopify answered with a variant list that could not be read.', code: 'empty' };
      seen.add(node.id);
      out.push(listingVariantRow(node, p));
    }
    if (!p.variants.pageInfo.hasNextPage) return { productId: id, variants: out };
    after = p.variants.pageInfo.endCursor;
  }
  // Still more pages after the cap: a partial list must not pass for the whole product.
  return { error: 'This product has more variants than could be read.', code: 'partial' };
}
/** The product an inventory item belongs to (an inventory_levels/update webhook names only the item). */
export async function shopifyProductForInventoryItem(inventoryItemId) {
  const id = String(inventoryItemId).startsWith('gid://') ? String(inventoryItemId) : `gid://shopify/InventoryItem/${inventoryItemId}`;
  const r = await gql(`query($id: ID!) { inventoryItem(id: $id) { variant { product { id } } } }`, { id });
  if (!r.ok) return null;
  return r.data?.inventoryItem?.variant?.product?.id || null;
}

// The store's handle for admin links: "gqmnaa-ks.myshopify.com" → "gqmnaa-ks".
export const shopifyAdminStore = () => domain().replace(/\.myshopify\.com$/, '');

// Every variant in the store (≈ 3,900 → ~16 pages), with the style code read off the
// PRODUCT title the same way the sales feed does — the variant `sku` is an internal
// number here ("10019029"), so it is used only when it looks like a style code itself.
export async function shopifyAllVariants({ paced = false } = {}) {
  if (!shopifyConfigured()) return { error: 'Shopify is not configured on the server.', code: 'config' };
  const out = [];
  let after = null;
  for (let page = 0; page < 80; page++) {
    const r = await (paced ? gqlPaced : gql)(VARIANTS_QUERY, { after });
    if (!r.ok) return failure(r, 'read');
    const conn = r.data?.productVariants;
    if (paced && !conn) return { error: 'Shopify answered without a variant list.', code: 'empty' };
    for (const { node: v } of conn?.edges || []) out.push(listingVariantRow(v, v.product));
    if (!conn?.pageInfo?.hasNextPage) return { variants: out };
    after = conn.pageInfo.endCursor;
  }
  return { variants: out, truncated: true };
}

// Which of these SKUs a Shopify variant has RIGHT NOW — asked one SKU at a time (exact
// match), so the answer is Shopify's own, not a cached list's. Ending an eBay listing as
// "not in Shopify" re-checks here first (api/ebay/end.js).
export async function shopifySkusPresent(skus) {
  if (!shopifyConfigured()) throw new Error('Shopify is not configured on the server.');
  const found = new Set();
  for (const sku of [...new Set((skus || []).map((s) => String(s || '').trim()).filter(Boolean))]) {
    const r = await gql(`query($q:String!){ productVariants(first:5, query:$q){ edges{ node{ sku } } } }`, { q: `sku:${JSON.stringify(sku)}` });
    if (!r.ok) throw new Error(failure(r, 'read')?.error || 'Shopify could not be read.');
    if ((r.data?.productVariants?.edges || []).some((x) => String(x.node?.sku || '').trim().toUpperCase() === sku.toUpperCase())) found.add(sku.toUpperCase());
  }
  return found;
}

// What Shopify holds RIGHT NOW — read just before writing, so a field someone changed
// after the pull is never overwritten blind.
export async function shopifyListingState(variantIds, productIds) {
  const ids = [...variantIds, ...productIds];
  if (!ids.length) return { variants: new Map(), products: new Map() };
  const r = await gql(`query State($ids: [ID!]!) { nodes(ids: $ids) {
    ... on ProductVariant { id price compareAtPrice product { id } }
    ... on Product { id title status }
  } }`, { ids });
  if (!r.ok) return failure(r, 'read');
  // One entry per id, or the answer is not trusted. Only a null entry means the thing is gone.
  if (!Array.isArray(r.data?.nodes) || r.data.nodes.length !== ids.length) return { error: 'Shopify answered with the wrong number of items.', code: 'empty' };
  const variants = new Map();
  const products = new Map();
  for (const n of r.data.nodes) {
    if (!n?.id) continue;
    if (n.id.includes('/ProductVariant/')) variants.set(n.id, { price: n.price, compareAt: n.compareAtPrice ?? null, productId: n.product?.id });
    else products.set(n.id, { title: n.title, status: n.status });
  }
  return { variants, products };
}

// Price / compare-at on some variants of ONE product. `compareAtPrice: null` clears it.
export async function shopifyUpdateVariants(productId, variants) {
  const r = await gql(`mutation Variants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants { id price compareAtPrice }
      userErrors { field message }
    }
  }`, { productId, variants });
  if (!r.ok) return failure(r, 'write');
  const res = r.data?.productVariantsBulkUpdate;
  const errs = res?.userErrors || [];
  if (errs.length) return { error: errs.map((e) => e.message).join(' | '), code: 'rejected' };
  return { ok: true, updated: new Map((res?.productVariants || []).map((v) => [v.id, { price: v.price, compareAt: v.compareAtPrice ?? null }])) };
}

// The size of ONE variant. A size is an option value, so the variant's size option is read
// first (its real name — "Size", "US Size" …) and Shopify's current value comes back with
// it: the caller compares that with what the person saw before anything is written.
export async function shopifyVariantSize(variantId) {
  const r = await gql(`query V($id: ID!) { node(id: $id) { ... on ProductVariant {
    id title product { id title } selectedOptions { name value }
  } } }`, { id: variantId });
  if (!r.ok) return failure(r, 'read');
  const v = r.data?.node;
  if (!v?.id) return { error: 'Shopify no longer has that size.', code: 'gone' };
  const opts = v.selectedOptions || [];
  const opt = opts.find((o) => /size/i.test(o.name)) || (opts.length === 1 ? opts[0] : null);
  if (!opt) return { error: 'That Shopify product has no size option to change.', code: 'no_option' };
  return { ok: true, productId: v.product?.id, productTitle: v.product?.title || '', optionName: opt.name, size: String(opt.value ?? '').trim() };
}
export async function shopifySetVariantSize(productId, variantId, optionName, size) {
  const r = await gql(`mutation Size($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants { id selectedOptions { name value } }
      userErrors { field message }
    }
  }`, { productId, variants: [{ id: variantId, optionValues: [{ optionName, name: size }] }] });
  if (!r.ok) return failure(r, 'write');
  const res = r.data?.productVariantsBulkUpdate;
  const errs = res?.userErrors || [];
  if (errs.length) return { error: errs.map((e) => e.message).join(' | '), code: 'rejected' };
  const got = (res?.productVariants || []).find((v) => v.id === variantId);
  const now = (got?.selectedOptions || []).find((o) => o.name === optionName)?.value;
  // Believed only on Shopify's own word that the variant now carries the new size.
  if (String(now ?? '').trim() !== size) return { error: 'Shopify did not confirm the new size.', code: 'unconfirmed' };
  return { ok: true, size };
}

// Title and/or status (ACTIVE | DRAFT | ARCHIVED) of one product.
export async function shopifyUpdateProduct(product) {
  const r = await gql(`mutation Product($product: ProductUpdateInput!) {
    productUpdate(product: $product) { product { id title status } userErrors { field message } }
  }`, { product });
  if (!r.ok) return failure(r, 'write');
  const res = r.data?.productUpdate;
  const errs = res?.userErrors || [];
  if (errs.length) return { error: errs.map((e) => e.message).join(' | '), code: 'rejected' };
  return { ok: true, product: res?.product };
}

// Every variant of these products, read from Shopify RIGHT NOW (no cache) — the SHEIN live
// fix reads the products a SHEIN listing points at the moment before it writes SHEIN's
// stock, so a sale on another channel a minute ago is already counted. Same shape as
// shopifyAllVariants. ≤ 50 products a call (a shoe has ≤ ~40 sizes).
export async function shopifyProductsLive(productIds) {
  const ids = [...new Set((productIds || []).filter(Boolean))];
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await gql(`query Live($ids: [ID!]!) { nodes(ids: $ids) { ... on Product {
      id title status handle
      variants(first: 100) { edges { node { id sku title price compareAtPrice inventoryQuantity selectedOptions { name value } } } }
    } } }`, { ids: ids.slice(i, i + 50) });
    if (!r.ok) return failure(r, 'read');
    for (const p of r.data?.nodes || []) {
      if (!p?.id) continue;
      for (const { node: v } of p.variants?.edges || []) {
        const size = (v.selectedOptions || []).find((o) => /size/i.test(o.name))?.value ?? v.title;
        out.push({
          variantId: v.id, productId: p.id, productTitle: p.title || '', status: p.status || null, handle: p.handle || null,
          sku: v.sku || '', size: String(size ?? '').trim(), price: v.price, compareAt: v.compareAtPrice ?? null,
          qty: v.inventoryQuantity == null ? null : Number(v.inventoryQuantity), style: styleFromTitle(p.title),
        });
      }
    }
  }
  return { variants: out };
}

// SHEIN Listings (docs/context/shein-listings.md): every Shopify product with its variants, in the
// normalized shape src/lib/sheinListings.js reads (listingHash, computeListings). Read through
// productVariants (100 a page, like shopifyAllVariants) and grouped by product. Box weight and the
// description aren't read yet — publishing new products (a later phase) needs them.
const LISTING_PRODUCT_FIELDS = 'id title handle vendor productType tags status updatedAt mediaCount { count } featuredMedia { preview { image { url(transform: { maxWidth: 160 }) } } }';
const LISTING_VARIANT_FIELDS = 'id sku title price compareAtPrice inventoryQuantity barcode selectedOptions { name value }';
const listingVariant = (v) => ({
  variantId: v.id, sku: String(v.sku || '').trim(), size: String((v.selectedOptions || []).find((o) => /size/i.test(o.name))?.value ?? v.title ?? '').trim(),
  price: v.price ?? null, compareAt: v.compareAtPrice ?? null, qty: v.inventoryQuantity == null ? null : Number(v.inventoryQuantity), barcode: String(v.barcode || '').trim() || null, weightG: null,
});
const listingProduct = (p) => ({
  productId: p.id, title: p.title || '', handle: p.handle || null, vendor: p.vendor || null, productType: p.productType || null, tags: p.tags || [],
  status: p.status || null, updatedAt: p.updatedAt || null, image: p.featuredMedia?.preview?.image?.url || null,
  imageCount: p.mediaCount?.count == null ? null : Number(p.mediaCount.count), style: styleFromTitle(p.title), variants: [],
});
export async function shopifyListingCatalogue() {
  if (!shopifyConfigured()) return { error: 'Shopify is not configured on the server.', code: 'config' };
  const byId = new Map();
  let after = null;
  for (let page = 0; page < 200; page++) {
    const r = await gql(`query ListingCatalogue($after: String) { productVariants(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges { node { ${LISTING_VARIANT_FIELDS} product { ${LISTING_PRODUCT_FIELDS} } } }
    } }`, { after });
    if (!r.ok) return failure(r, 'read');
    const conn = r.data?.productVariants;
    for (const { node: v } of conn?.edges || []) {
      if (!v.product?.id) continue;
      if (!byId.has(v.product.id)) byId.set(v.product.id, listingProduct(v.product));
      byId.get(v.product.id).variants.push(listingVariant(v));
    }
    if (!conn?.pageInfo?.hasNextPage) return { products: [...byId.values()] };
    after = conn.pageInfo.endCursor;
  }
  return { products: [...byId.values()], truncated: true };
}
// One product, read RIGHT NOW (a products/update webhook re-reads before recomputing). null = gone.
export async function shopifyListingProduct(productId) {
  // SHEIN Listings Phase 4 (publish): the description, every photo with its size, the options.
  const r = await gql(`query ListingProduct($id: ID!) { node(id: $id) { ... on Product { ${LISTING_PRODUCT_FIELDS}
    descriptionHtml options { name values }
    media(first: 20) { edges { node { ... on MediaImage { image { url width height altText } } } } }
    variants(first: 100) { edges { node { ${LISTING_VARIANT_FIELDS} } } } } } }`, { id: productId });
  if (!r.ok) return failure(r, 'read');
  const p = r.data?.node;
  if (!p?.id) return { product: null };
  const out = listingProduct(p);
  out.variants = (p.variants?.edges || []).map((e) => listingVariant(e.node));
  out.descriptionHtml = p.descriptionHtml || '';
  out.options = (p.options || []).map((o) => ({ name: o.name, values: o.values || [] }));
  out.images = (p.media?.edges || []).map((e) => e.node?.image).filter((i) => i?.url).map((i) => ({ url: i.url, width: i.width ?? null, height: i.height ?? null, alt: i.altText || null }));
  return { product: out };
}

// The Shopify variant(s) carrying this exact SKU right now (a SKU the catalogue read didn't
// have may have been created since). Returns the product ids.
export async function shopifyProductIdsForSkus(skus) {
  const found = new Map();
  for (const sku of [...new Set((skus || []).map((s) => String(s || '').trim()).filter(Boolean))]) {
    const r = await gql(`query($q:String!){ productVariants(first:5, query:$q){ edges{ node{ sku product { id } } } } }`, { q: `sku:${JSON.stringify(sku)}` });
    if (!r.ok) return failure(r, 'read');
    const hit = (r.data?.productVariants?.edges || []).find((x) => String(x.node?.sku || '').trim() === sku);
    if (hit) found.set(sku, hit.node.product.id);
  }
  return { found };
}

// The inventory behind one exact SKU, RIGHT NOW: the variant, its inventory item, and the
// "available" quantity at each location. For taking a SHEIN sale off Shopify.
export async function shopifyStockForSku(sku) {
  const term = String(sku || '').trim();
  if (!term) return { error: 'No SKU.', code: 'input' };
  const r = await gql(`query($q:String!){ productVariants(first:5, query:$q){ edges{ node{
    id sku title product { id title status }
    inventoryItem { id tracked inventoryLevels(first: 10) { edges { node { location { id } quantities(names: ["available"]) { name quantity } } } } }
  } } } }`, { q: `sku:${JSON.stringify(term)}` });
  if (!r.ok) return failure(r, 'read');
  const hits = (r.data?.productVariants?.edges || []).map((e) => e.node).filter((v) => String(v.sku || '').trim() === term);
  if (!hits.length) return { error: `No Shopify variant has SKU ${term}.`, code: 'missing' };
  if (hits.length > 1) return { error: `${hits.length} Shopify variants share SKU ${term} — fix that in Shopify first.`, code: 'ambiguous' };
  const v = hits[0];
  const levels = (v.inventoryItem?.inventoryLevels?.edges || []).map(({ node: l }) => ({
    // The location's NAME needs read_locations, which the app doesn't have — the id is enough.
    locationId: l.location?.id, location: String(l.location?.id || '').split('/').pop(), active: true,
    available: Number((l.quantities || []).find((q) => q.name === 'available')?.quantity ?? 0),
  })).filter((l) => l.locationId && l.active);
  return { variantId: v.id, title: `${v.product?.title || ''} · ${v.title || ''}`, productStatus: v.product?.status || null,
    inventoryItemId: v.inventoryItem?.id || null, tracked: v.inventoryItem?.tracked !== false, levels };
}

// Change "available" by `delta` at one location — only if it is still `from` (compare-and-
// set: a sale elsewhere a second ago makes Shopify refuse, and the caller re-reads). The
// idempotency key makes a retried request a no-op, so one SHEIN unit is never taken twice.
export async function shopifyAdjustAvailable({ inventoryItemId, locationId, delta, from, key, ref }) {
  const r = await gql(`mutation Adj($input: InventoryAdjustQuantitiesInput!, $key: String!) {
    inventoryAdjustQuantities(input: $input) @idempotent(key: $key) {
      inventoryAdjustmentGroup { createdAt changes { name delta quantityAfterChange } }
      userErrors { field message code }
    }
  }`, { key, input: { reason: 'correction', name: 'available', referenceDocumentUri: ref,
    changes: [{ inventoryItemId, locationId, delta, changeFromQuantity: from }] } });
  if (!r.ok) return failure(r, 'write');
  const res = r.data?.inventoryAdjustQuantities;
  const errs = res?.userErrors || [];
  if (errs.length) {
    const text = errs.map((e) => e.message).join(' | ');
    return { error: text, code: /changeFrom|compare|stale|does not match|mismatch/i.test(text + errs.map((e) => e.code).join(' ')) ? 'stale' : 'rejected' };
  }
  const ch = (res?.inventoryAdjustmentGroup?.changes || []).find((c) => c.name === 'available');
  return { ok: true, after: ch?.quantityAfterChange ?? (from + delta) };
}

/* ------------------------- SHEIN orders (their own app) ------------------------- */
// Shopify's Channel column shows the name of the app that created the order, so SHEIN orders
// are written by a second Dev Dashboard app named "SHEIN via Stickballman12.com". It holds
// write_orders only; every read of stock and variants still goes through the main app.
// Its token lives 24 h, in memory: minted on first use, again on a 401.
const ordersClientId = () => process.env.SHEIN_ORDERS_CLIENT_ID;
const ordersClientSecret = () => process.env.SHEIN_ORDERS_CLIENT_SECRET;
export const sheinOrdersConfigured = () => !!(domain() && ordersClientId() && ordersClientSecret());
let ordersToken = null;
async function mintOrdersToken() {
  ordersToken = null;
  const r = await fetch(`https://${domain()}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: ordersClientId(), client_secret: ordersClientSecret(), grant_type: 'client_credentials' }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.access_token) {
    // Never log the response body whole: on success it IS the credential.
    console.error(`[shopify] SHEIN orders app token exchange failed (${r.status}) ${data?.error || ''}`.trim());
    return null;
  }
  ordersToken = data.access_token;
  return ordersToken;
}
// `definite` = Shopify answered, so a refusal really means nothing was created. A network
// failure or a 5xx isn't definite: the order may exist, and the caller must look before retrying.
async function ordersGql(query, variables) {
  const token = ordersToken || await mintOrdersToken();
  if (!token) return { ok: false, definite: true, error: 'The SHEIN orders app could not get a token. Check SHEIN_ORDERS_CLIENT_ID / SECRET and that the app is installed.' };
  let r = await post(token, query, variables);
  if (r.status === 401) {
    const fresh = await mintOrdersToken();
    if (!fresh) return { ok: false, definite: true, error: 'Shopify refused the SHEIN orders app and no new token could be minted.' };
    r = await post(fresh, query, variables);
  }
  const data = await r.json().catch(() => null);
  if (r.status >= 500 || !data) return { ok: false, definite: false, error: `Shopify answered HTTP ${r.status} with no result.` };
  const errs = Array.isArray(data.errors) ? data.errors : (data.errors ? [{ message: String(data.errors) }] : []);
  if (!r.ok || errs.length) return { ok: false, definite: true, error: errs.map((e) => e?.message || '').join(' | ') || `HTTP ${r.status}` };
  return { ok: true, data: data.data };
}
// A token minted before the app got a new permission doesn't have it: mint once more on a refusal.
async function ordersGqlFresh(query, variables) {
  const r = await ordersGql(query, variables);
  if (r.ok || !/access denied|scope/i.test(r.error || '')) return r;
  ordersToken = null;
  return ordersGql(query, variables);
}

// The Shopify order already written for this SHEIN order, by the tag we put on it.
export async function shopifyFindSheinOrder(orderNo) {
  const r = await ordersGql(`query($q:String!){ orders(first:2, query:$q){ edges{ node{ id name sourceName tags } } } }`, { q: `tag:${JSON.stringify(orderNo)}` });
  if (!r.ok) return { error: r.error };
  const hit = (r.data?.orders?.edges || []).map((e) => e.node).find((o) => (o.tags || []).includes(orderNo));
  return { order: hit || null };
}

// `claim`: the order itself takes the pair off Shopify, as DPL's eBay orders do. Without it the
// order leaves stock alone, because our sync has already taken the pair off. A decrement ignoring
// policy: a sale that happened must be recorded even at 0. No customer emails: SHEIN owns the buyer.
export async function shopifyCreateSheinOrder(order, { claim = false } = {}) {
  const r = await ordersGql(`mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order { id name sourceName }
      userErrors { field message }
    }
  }`, { order, options: { inventoryBehaviour: claim ? 'DECREMENT_IGNORING_POLICY' : 'BYPASS', sendReceipt: false, sendFulfillmentReceipt: false } });
  if (!r.ok) return { error: r.error, definite: r.definite };
  const res = r.data?.orderCreate;
  const errs = res?.userErrors || [];
  if (errs.length) return { error: errs.map((e) => e.message).join(' | '), definite: true };
  if (!res?.order?.id) return { error: 'Shopify answered without an order.', definite: false };
  return { ok: true, id: res.order.id, name: res.order.name, source: res.order.sourceName };
}

// SHEIN shipped it: fulfil everything still open on the order, with the tracking, then archive it
// as CedCommerce's were. Needs write_merchant_managed_fulfillment_orders. No customer notice.
export async function shopifyFulfilSheinOrder(orderId, { number = null, company = null } = {}) {
  const read = await ordersGqlFresh(`query($id: ID!){ order(id: $id){ fulfillmentOrders(first: 5){ edges{ node{ id status } } } } }`, { id: orderId });
  if (!read.ok) return { error: read.error };
  const open = (read.data?.order?.fulfillmentOrders?.edges || []).map((e) => e.node).filter((f) => ['OPEN', 'IN_PROGRESS'].includes(f.status));
  if (open.length) {
    const r = await ordersGqlFresh(`mutation($f: FulfillmentInput!){ fulfillmentCreate(fulfillment: $f){ fulfillment { id } userErrors { field message } } }`, { f: {
      lineItemsByFulfillmentOrder: open.map((f) => ({ fulfillmentOrderId: f.id })), notifyCustomer: false,
      ...(number ? { trackingInfo: { number, ...(company ? { company } : {}) } } : {}),
    } });
    if (!r.ok) return { error: r.error };
    const errs = r.data?.fulfillmentCreate?.userErrors || [];
    if (errs.length) return { error: errs.map((e) => e.message).join(' | ') };
  }
  const closed = await ordersGqlFresh(`mutation($input: OrderCloseInput!){ orderClose(input: $input){ userErrors { field message } } }`, { input: { id: orderId } });
  if (!closed.ok) console.error('[shein-orders] orderClose', closed.error);   // fulfilled is what matters
  return { ok: true };
}

// SHEIN cancelled every pair before it shipped: cancel the order, which puts the pairs back.
export async function shopifyCancelSheinOrder(orderId, note) {
  const r = await ordersGqlFresh(`mutation($id: ID!, $note: String){ orderCancel(orderId: $id, reason: OTHER, restock: true, notifyCustomer: false, staffNote: $note, refundMethod: { originalPaymentMethodsRefund: true }) {
    job { id } orderCancelUserErrors { message } userErrors { message } } }`, { id: orderId, note: String(note || '').slice(0, 250) });
  if (!r.ok) return { error: r.error };
  const errs = [...(r.data?.orderCancel?.orderCancelUserErrors || []), ...(r.data?.orderCancel?.userErrors || [])];
  if (errs.length) return { error: errs.map((e) => e.message).join(' | ') };
  return { ok: true };
}

/* ------------------------- eBay Sync reads (docs/context/ebay-sync.md) ------------------------- */

// Every product, light (no variants): the eBay Sync's status / vendor / image per product. 100 a page.
export async function shopifyEbayProductsLight() {
  if (!shopifyConfigured()) return { error: 'Shopify is not configured on the server.', code: 'config' };
  const out = [];
  let after = null;
  for (let page = 0; page < 80; page++) {
    const r = await gqlPaced(`query EbayProducts($after: String) { products(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { id title handle vendor status updatedAt mediaCount { count } featuredMedia { preview { image { url(transform: { maxWidth: 160 }) } } } }
    } }`, { after });
    if (!r.ok) return failure(r, 'read');
    const conn = r.data?.products;
    if (!conn || !Array.isArray(conn.nodes)) return { error: 'Shopify answered without a product list.', code: 'empty' };
    for (const p of conn.nodes) out.push({
      id: p.id, title: p.title || '', handle: p.handle || null, vendor: p.vendor || '', status: p.status || null, updatedAt: p.updatedAt || null,
      mediaCount: p.mediaCount?.count == null ? null : Number(p.mediaCount.count), image: p.featuredMedia?.preview?.image?.url || null,
    });
    if (!conn?.pageInfo?.hasNextPage) return { products: out };
    after = conn.pageInfo.endCursor;
  }
  return { products: out, truncated: true };
}

// Ids of the products in the collection with this title (the profile's `Footwear`).
export async function shopifyCollectionProductIds(title) {
  if (!shopifyConfigured()) return { error: 'Shopify is not configured on the server.', code: 'config' };
  const found = await gqlPaced(`query($q: String!) { collections(first: 5, query: $q) { nodes { id title } } }`, { q: `title:${JSON.stringify(String(title))}` });
  if (!found.ok) return failure(found, 'read');
  const col = (found.data?.collections?.nodes || []).find((c) => String(c.title).toLowerCase() === String(title).toLowerCase());
  if (!col) return { error: `Shopify has no collection called ${title}.`, code: 'missing' };
  const ids = new Set();
  let after = null;
  for (let page = 0; page < 40; page++) {
    const r = await gqlPaced(`query($id: ID!, $after: String) { collection(id: $id) { products(first: 250, after: $after) { pageInfo { hasNextPage endCursor } nodes { id } } } }`, { id: col.id, after });
    if (!r.ok) return failure(r, 'read');
    const conn = r.data?.collection?.products;
    if (!conn || !Array.isArray(conn.nodes)) return { error: 'Shopify answered without the collection\'s products.', code: 'empty' };
    for (const p of conn.nodes) ids.add(p.id);
    if (!conn?.pageInfo?.hasNextPage) return { ids };
    after = conn.pageInfo.endCursor;
  }
  return { ids, truncated: true };
}

// Full product for a listing: description, vendor, status, collections, photos (with size), variants
// (sku, barcode, price, stock, Size option, inventory item). By ids (nodes) or one page at a time.
const FULL_PRODUCT = `id title handle vendor status updatedAt descriptionHtml
  collections(first: 20) { nodes { title } }
  media(first: 12) { nodes { ... on MediaImage { image { url width height } } } }
  variants(first: 100) { nodes { id sku barcode price inventoryQuantity selectedOptions { name value } inventoryItem { id } } }`;
const fullProduct = (p) => ({
  id: p.id, title: p.title || '', handle: p.handle || null, vendor: p.vendor || '', status: p.status || null, updatedAt: p.updatedAt || null,
  descriptionHtml: p.descriptionHtml || '', collections: (p.collections?.nodes || []).map((c) => c.title),
  images: (p.media?.nodes || []).map((m) => m?.image).filter((i) => i?.url).map((i) => ({ url: i.url, width: i.width ?? null, height: i.height ?? null })),
  variants: (p.variants?.nodes || []).map((v) => ({
    variantId: v.id, sku: String(v.sku || '').trim(), barcode: String(v.barcode || '').trim(), price: v.price ?? null,
    qty: v.inventoryQuantity == null ? null : Number(v.inventoryQuantity),
    size: String((v.selectedOptions || []).find((o) => /size/i.test(o.name))?.value ?? '').trim(), inventoryItemId: v.inventoryItem?.id || null,
  })),
});
// A product that is gone is simply absent from the answer (its id is in `missing`).
export async function shopifyEbayProductsFull(ids) {
  if (!shopifyConfigured()) return { error: 'Shopify is not configured on the server.', code: 'config' };
  const want = [...new Set((ids || []).filter(Boolean))];
  const products = [];
  for (let i = 0; i < want.length; i += 5) {
    const r = await gqlPaced(`query EbayFull($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { ${FULL_PRODUCT} } } }`, { ids: want.slice(i, i + 5) });
    if (!r.ok) return failure(r, 'read');
    if (!Array.isArray(r.data?.nodes)) return { error: 'Shopify answered without the products.', code: 'empty' };
    for (const p of r.data.nodes) if (p?.id) products.push(fullProduct(p));
  }
  const have = new Set(products.map((p) => p.id));
  return { products, missing: want.filter((id) => !have.has(id)) };
}
export async function shopifyEbayProductsPage(after = null) {
  const r = await gql(`query EbayFullPage($after: String) { products(first: 10, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${FULL_PRODUCT} } } }`, { after });
  if (!r.ok) return failure(r, 'read');
  const conn = r.data?.products;
  return { products: (conn?.nodes || []).map(fullProduct), next: conn?.pageInfo?.hasNextPage ? conn.pageInfo.endCursor : null };
}

/* ------------------------- inventory webhook (→ SHEIN) ------------------------- */
// docs/context/shein-live-fix.md → "Shopify → SHEIN". Shopify tells us the moment a stock
// level changes; we push that SKU's new number to SHEIN.

// Shopify signs every webhook: base64(HMAC-SHA256(raw body, app secret)). The app can hold TWO secrets
// after a rotation, and Shopify signs with the OLDEST one not yet revoked, while either one still mints
// tokens. So a rotated secret breaks only the webhooks (found 2026-11-06: every call refused). Any
// configured secret is accepted: SHOPIFY_WEBHOOK_SECRET holds the old one until it is revoked.
export function shopifyWebhookValid(rawBody, hmacHeader) {
  if (!rawBody || !hmacHeader) return false;
  const got = Buffer.from(String(hmacHeader));
  const secrets = [process.env.SHOPIFY_WEBHOOK_SECRET, process.env.SHOPIFY_SECRET_KEY, process.env.SHOPIFY_CLIENT_SECRET]
    .map((s) => String(s || '').trim()).filter(Boolean);
  return secrets.some((secret) => {
    const want = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('base64'));
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  });
}
export async function shopifySkuForInventoryItem(inventoryItemId) {
  const id = String(inventoryItemId).startsWith('gid://') ? String(inventoryItemId) : `gid://shopify/InventoryItem/${inventoryItemId}`;
  const r = await gql(`query($id: ID!) { inventoryItem(id: $id) { sku variant { sku } } }`, { id });
  if (!r.ok) return null;
  return String(r.data?.inventoryItem?.variant?.sku || r.data?.inventoryItem?.sku || '').trim() || null;
}
// Webhook subscriptions, generalised (SHEIN Listings adds PRODUCTS_CREATE/UPDATE/DELETE to the same
// URL; api/shopify/webhook.js branches on x-shopify-topic). Topics are GraphQL enum names.
const TOPIC_RE = /^[A-Z_]+$/;
export async function shopifyWebhookSubs(uri, topics) {
  const list = (topics || []).filter((t) => TOPIC_RE.test(t));
  if (!list.length) return { subs: [], mine: {} };
  const r = await gql(`query { webhookSubscriptions(first: 100, topics: [${list.join(', ')}]) { edges { node { id topic uri } } } }`);
  if (!r.ok) return failure(r, 'read');
  const subs = (r.data?.webhookSubscriptions?.edges || []).map((e) => e.node);
  const mine = {};
  for (const t of list) { const hit = subs.find((s) => s.topic === t && s.uri === uri); if (hit) mine[t] = hit; }
  return { subs, mine };
}
// Make sure every topic posts to `uri` (creates only what's missing). → { ok, ids: { TOPIC: id }, created: [TOPIC…] }
export async function shopifyEnsureWebhooks(uri, topics) {
  const cur = await shopifyWebhookSubs(uri, topics);
  if (cur.error) return cur;
  const ids = {}; const created = [];
  for (const t of (topics || []).filter((x) => TOPIC_RE.test(x))) {
    if (cur.mine[t]) { ids[t] = cur.mine[t].id; continue; }
    const r = await gql(`mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
      webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id uri } userErrors { field message } }
    }`, { topic: t, sub: { uri } });
    if (!r.ok) return failure(r, 'write');
    const res = r.data?.webhookSubscriptionCreate;
    if (res?.userErrors?.length) return { error: res.userErrors.map((e) => e.message).join(' | '), code: 'rejected' };
    ids[t] = res?.webhookSubscription?.id; created.push(t);
  }
  return { ok: true, ids, created };
}
const WEBHOOK_TOPIC = 'INVENTORY_LEVELS_UPDATE';
export async function shopifyInventoryWebhook(uri) {
  const r = await gql(`query { webhookSubscriptions(first: 50, topics: [${WEBHOOK_TOPIC}]) { edges { node { id topic uri } } } }`);
  if (!r.ok) return failure(r, 'read');
  const subs = (r.data?.webhookSubscriptions?.edges || []).map((e) => e.node);
  return { subs, mine: subs.find((s) => s.uri === uri) || null };
}
export async function shopifyEnsureInventoryWebhook(uri) {
  const cur = await shopifyInventoryWebhook(uri);
  if (cur.error) return cur;
  if (cur.mine) return { ok: true, id: cur.mine.id, existed: true };
  const r = await gql(`mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id uri } userErrors { field message } }
  }`, { topic: WEBHOOK_TOPIC, sub: { uri } });
  if (!r.ok) return failure(r, 'write');
  const res = r.data?.webhookSubscriptionCreate;
  if (res?.userErrors?.length) return { error: res.userErrors.map((e) => e.message).join(' | '), code: 'rejected' };
  return { ok: true, id: res?.webhookSubscription?.id, existed: false };
}

/* ------------------------------------------------------------------ */
/* Live check for one style — Inventory's "Check Shopify" button       */
/* (docs/context/inventory.md). No cache: the press IS the question.   */
/* ------------------------------------------------------------------ */

const STYLE_LIVE_PAGES = 20;   // 20 x 250 = 5,000 variants for one style code
const STYLE_LIVE_QUERY = `query StyleLive($q: String!, $after: String) {
  productVariants(first: 250, query: $q, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node {
      id sku title inventoryQuantity price
      selectedOptions { name value }
      product { id title status }
    } }
  }
}`;

// Every Shopify variant of one style code, read live. The term stays BARE (see
// shopifyInventoryForSku: the code lives in the product TITLE on the products that hold
// stock), so the bare search also returns near-misses — "IF4396" finds "IF4396-103".
// Kept only: the variant sku IS the code, or the code stands alone in the title.
export async function shopifyLiveForStyle(code) {
  if (!shopifyConfigured()) return { error: 'Shopify is not connected on this server.', code: 'config' };
  const c = String(code || '').trim().toUpperCase();
  if (!c) return { variants: [] };
  // EVERY page: a bare search can return more than 250 variants (near-misses included), and a
  // size left on page 2 would read as "not on Shopify". If it is still not the end after
  // STYLE_LIVE_PAGES pages, say it could not be read - never answer from part of the list.
  const edges = [];
  let after = null;
  for (let page = 0; ; page++) {
    if (page >= STYLE_LIVE_PAGES) return { error: `Shopify has too many listings matching ${c} to read them all.`, code: 'too_many' };
    const r = await gql(STYLE_LIVE_QUERY, { q: c, after });
    if (!r.ok) return failure(r, 'read');
    const conn = r.data?.productVariants;
    edges.push(...(conn?.edges || []));
    if (!conn?.pageInfo?.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  const esc = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const inTitle = new RegExp(`(^|[^A-Z0-9])${esc}([^A-Z0-9-]|$)`);
  const variants = [];
  for (const { node: v } of edges) {
    const title = String(v.product?.title || '');
    if (String(v.sku || '').trim().toUpperCase() !== c && !inTitle.test(title.toUpperCase())) continue;
    const size = (v.selectedOptions || []).find((o) => /size/i.test(o.name))?.value ?? v.title;
    variants.push({
      variantId: v.id, productId: v.product?.id || null, productTitle: title,
      status: v.product?.status || null, sku: v.sku || '', size: String(size ?? '').trim(),
      qty: v.inventoryQuantity == null ? null : Number(v.inventoryQuantity), price: v.price ?? null,
    });
  }
  return { variants };
}

/* ------------------------------------------------------------------ */
/* POIZON orders (docs/context/poizon-orders.md)                       */
/* ------------------------------------------------------------------ */
// Shopify's order search has NO working filter for the app that made an order (measured 2026-11-17:
// `app_id:` is ignored and returns every channel; `source_name:` / `channel:` return nothing), and
// POIZON orders carry no channelInformation. So the sync reads a LIGHT page of every order changed
// since its cursor (250 a page, oldest change first), keeps the ids whose app is POIZON, and reads
// only those in full.
const ORDERS_LIGHT = `query OrdersLight($q: String!, $after: String) {
  orders(first: 250, query: $q, sortKey: UPDATED_AT, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node { id updatedAt app { name } channelInformation { channelDefinition { channelName } } } }
  }
}`;
const ORDERS_FULL = `query OrdersFull($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Order {
    id name createdAt updatedAt cancelledAt closedAt displayFulfillmentStatus displayFinancialStatus
    app { name }
    lineItems(first: 50) { edges { node { title quantity currentQuantity unfulfilledQuantity variantTitle sku } } }
    fulfillments(first: 10) { status createdAt trackingInfo { number company url } }
  } }
}`;
// Every order changed since `sinceIso`, oldest change first, WITH everything a marketplace's own
// order number could be in (api/_lib/shopify-order-index.js). 50 a page: the nested lists make
// each order cost ~11 points and one query may not ask for more than 1,000.
const ORDERS_INDEX = `query OrdersIndex($q: String!, $after: String) {
  orders(first: 50, query: $q, sortKey: UPDATED_AT, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node {
      id name createdAt updatedAt cancelledAt note tags sourceName sourceIdentifier
      app { name }
      channelInformation { channelDefinition { channelName } }
      customAttributes { key value }
      lineItems(first: 5) { edges { node { title quantity variantTitle sku customAttributes { key value } } } }
      fulfillments(first: 5) { trackingInfo { number company } }
    } }
  }
}`;
export async function shopifyOrdersIndexPage(sinceIso, after = null) {
  const r = await gqlPaced(ORDERS_INDEX, { q: `updated_at:>='${sinceIso}'`, after });
  if (!r.ok) return failure(r, 'orders');
  const conn = r.data?.orders;
  return { ok: true, orders: (conn?.edges || []).map((e) => e.node), next: conn?.pageInfo?.hasNextPage ? conn.pageInfo.endCursor : null };
}
export async function shopifyOrdersChangedPage(sinceIso, after = null) {
  const r = await gqlPaced(ORDERS_LIGHT, { q: `updated_at:>='${sinceIso}'`, after });
  if (!r.ok) return failure(r, 'orders');
  const conn = r.data?.orders;
  return { ok: true, orders: (conn?.edges || []).map((e) => e.node), next: conn?.pageInfo?.hasNextPage ? conn.pageInfo.endCursor : null };
}
// The same fields as ORDERS_INDEX, for orders named by id — what an orders/* webhook reads
// (api/_lib/shopify-orders-hook.js). A read by id has no search-index lag, so a brand-new order is there.
const ORDERS_INDEX_BY_IDS = `query OrdersIndexByIds($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Order {
    id name createdAt updatedAt cancelledAt note tags sourceName sourceIdentifier
    app { name }
    channelInformation { channelDefinition { channelName } }
    customAttributes { key value }
    lineItems(first: 5) { edges { node { title quantity variantTitle sku customAttributes { key value } } } }
    fulfillments(first: 5) { trackingInfo { number company } }
  } }
}`;
export async function shopifyOrdersIndexByIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await gqlPaced(ORDERS_INDEX_BY_IDS, { ids: ids.slice(i, i + 50) });
    if (!r.ok) return failure(r, 'orders');
    out.push(...(r.data?.nodes || []).filter(Boolean));
  }
  return { ok: true, orders: out };
}
export async function shopifyOrdersByIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await gqlPaced(ORDERS_FULL, { ids: ids.slice(i, i + 50) });
    if (!r.ok) return failure(r, 'orders');
    out.push(...(r.data?.nodes || []).filter(Boolean));
  }
  return { ok: true, orders: out };
}

/* ------------------------------------------------------------------ */
/* The order ledger (docs/context/order-ledger.md). Read-only.         */
/* ------------------------------------------------------------------ */
// Full fidelity: EVERY line of an order (the index reads 5), with currentQuantity, and no channel
// is left out. 20 orders a call with their first 10 lines stays under Shopify's 1,000-point cap
// for one query; an order with more lines is paged on its own until the last one is read.
const LEDGER_LINE_FIELDS = 'pageInfo { hasNextPage endCursor } edges { node { id title variantTitle sku quantity currentQuantity customAttributes { key value } } }';
const LEDGER_BY_IDS = `query LedgerOrders($ids: [ID!]!) {
  nodes(ids: $ids) { ... on Order {
    id name createdAt updatedAt cancelledAt displayFulfillmentStatus note tags sourceName sourceIdentifier
    app { name }
    channelInformation { channelDefinition { channelName } }
    customAttributes { key value }
    lineItems(first: 10) { ${LEDGER_LINE_FIELDS} }
    fulfillments(first: 20) { trackingInfo { number company } }
  } }
}`;
const LEDGER_LINES = `query LedgerLines($id: ID!, $after: String) {
  node(id: $id) { ... on Order { lineItems(first: 100, after: $after) { ${LEDGER_LINE_FIELDS} } } }
}`;
const LEDGER_CHUNK = 20;
const LEDGER_LINE_PAGES = 30;   // 3,000 lines: a stop, not a target

// → { ok, orders, incomplete: [{ id, error }] } | { error, code }. An order whose lines could not
// all be read is in `incomplete`, never in `orders`: part of an order is not the order.
export async function shopifyLedgerOrdersByIds(ids, { run = gqlPaced } = {}) {
  const orders = []; const incomplete = [];
  for (let i = 0; i < ids.length; i += LEDGER_CHUNK) {
    const r = await run(LEDGER_BY_IDS, { ids: ids.slice(i, i + LEDGER_CHUNK) });
    if (!r.ok) return failure(r, 'orders');
    for (const node of (r.data?.nodes || []).filter(Boolean)) {
      const edges = [...(node.lineItems?.edges || [])];
      let info = node.lineItems?.pageInfo;
      let broken = info ? null : 'Shopify answered without the order’s lines.';
      for (let page = 0; !broken && info.hasNextPage; page += 1) {
        if (page >= LEDGER_LINE_PAGES) { broken = 'This order has too many lines to read them all.'; break; }
        const m = await run(LEDGER_LINES, { id: node.id, after: info.endCursor });
        if (!m.ok) {
          const f = failure(m, 'orders');
          if (f.code === 'throttled' || f.code === 'unauthorized') return f;
          broken = f.error; break;
        }
        const conn = m.data?.node?.lineItems;
        if (!conn?.pageInfo) { broken = 'Shopify answered without the order’s lines.'; break; }
        edges.push(...(conn.edges || []));
        info = conn.pageInfo;
      }
      if (broken) incomplete.push({ id: node.id, error: broken });
      else orders.push({ ...node, lineItems: { edges } });
    }
  }
  return { ok: true, orders, incomplete };
}
// Every order changed since `sinceIso`, oldest change first, whatever made it: ids only.
const LEDGER_CHANGED = `query LedgerChanged($q: String!, $after: String) {
  orders(first: 250, query: $q, sortKey: UPDATED_AT, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node { id createdAt updatedAt } }
  }
}`;
export async function shopifyLedgerChangedPage(sinceIso, after = null) {
  const r = await gqlPaced(LEDGER_CHANGED, { q: `updated_at:>='${sinceIso}'`, after });
  if (!r.ok) return failure(r, 'orders');
  const conn = r.data?.orders;
  if (!conn || !Array.isArray(conn.edges)) return { error: 'Shopify answered without a readable list of orders.', code: 'error' };
  return { ok: true, orders: conn.edges.map((e) => e.node), next: conn.pageInfo?.hasNextPage ? conn.pageInfo.endCursor : null };
}

/* ------------------------------------------------------------------ */
/* Sold pairs for a day range (docs/context/sold-finder.md)            */
/* ------------------------------------------------------------------ */
const SOLD_QUERY = `query SoldOrders($q: String!, $after: String) {
  orders(first: 250, query: $q, sortKey: CREATED_AT, after: $after) {
    pageInfo { hasNextPage endCursor }
    edges { node {
      id name createdAt cancelledAt displayFulfillmentStatus
      channelInformation { channelDefinition { channelName } }
      app { name }
      lineItems(first: 10) { pageInfo { hasNextPage } edges { node { title quantity currentQuantity variantTitle sku } } }
    } }
  }
}`;
const SOLD_MAX_PAGES = 40;   // 10,000 orders: a stop, not a target
const plusDays = (ymdStr, n) => { const d = new Date(`${ymdStr}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/**
 * Every Shopify order CREATED on the EST days `from`..`to` (inclusive, 'YYYY-MM-DD'), oldest
 * first. Shopify is asked for a UTC range one day wider on the late side and each order is kept
 * by its own EST day, so the edge of the day is right in summer and in winter. Read-only.
 * `complete: false` = reading stopped before the end (page cap) — never shown as the whole day.
 */
export async function shopifyOrdersForDays(from, to) {
  if (!shopifyConfigured()) return { error: 'Shopify is not connected on this server.', code: 'config' };
  const q = `created_at:>='${from}T00:00:00Z' created_at:<'${plusDays(to, 2)}T00:00:00Z'`;
  const orders = [];
  let after = null; let complete = false;
  for (let page = 0; page < SOLD_MAX_PAGES; page += 1) {
    const r = await gqlPaced(SOLD_QUERY, { q, after });
    if (!r.ok) return failure(r, 'orders');
    const conn = r.data?.orders;
    if (!conn || !Array.isArray(conn.edges)) return { error: 'Shopify answered without a readable list of orders.', code: 'error' };
    for (const { node } of conn.edges) {
      if (!node) continue;
      const day = estDate(node.createdAt);
      if (day < from || day > to) continue;
      orders.push(node);
    }
    if (!conn.pageInfo?.hasNextPage) { complete = true; break; }
    after = conn.pageInfo.endCursor;
  }
  return { ok: true, orders, complete };
}
