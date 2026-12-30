// Shared Alias client (via the Railway bypass host). Centralizes login + the
// "auto re-login on 401 / auth failure, then retry once" behavior so EVERY Alias
// call gets it — current UPC search and any future endpoints.
//
// Usage for a new Alias call:
//   const r = await aliasAuthed((token) => aliasPost('/alias-some-endpoint', { ...body, authorization_token: token }));
//   if (!r.ok) throw new Error(...); use r.data
//
// Credentials come from env (ALIAS_EMAIL / ALIAS_PASSWORD) — never hardcode them.
import { fetchWithTimeout, primarySku, sameSku } from './util.js';
import { hasPrice, resolveFromInsights } from './pricing.js';

export const ALIAS_BASE = 'https://bypass-alias-host-railway-alias.up.railway.app';

// Cache the access token across warm invocations (Alias tokens last ~1h).
let tokenCache = { value: null, expires: 0 };
export function clearAliasToken() { tokenCache = { value: null, expires: 0 }; }

// Log in and cache a fresh token. POST /alias-login { email, password }.
export async function aliasLogin() {
  const email = process.env.ALIAS_EMAIL;
  const password = process.env.ALIAS_PASSWORD;
  if (!email || !password) throw new Error('Alias credentials are not configured.');
  const r = await fetchWithTimeout(`${ALIAS_BASE}/alias-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!r.ok) throw new Error(`Alias login failed (${r.status})`);
  const data = await r.json();
  const token = data?.auth_token?.access_token;
  if (!token) throw new Error('Alias login returned no access_token');
  tokenCache = { value: token, expires: Date.now() + 50 * 60 * 1000 }; // refresh a little early
  return token;
}

// Current token (cached), logging in if needed.
export async function getAliasToken() {
  if (tokenCache.value && Date.now() < tokenCache.expires) return tokenCache.value;
  return aliasLogin();
}

// True if a response looks like an expired/invalid token — by HTTP status
// (401/403) OR an auth-flavored message in the body (some upstreams return
// 200/500 with an error body instead of a 401).
export function looksLikeAuthFailure(status, data) {
  if (status === 401 || status === 403) return true;
  const text = JSON.stringify(data ?? '').toLowerCase();
  return (
    /unauthor/.test(text) ||
    /forbidden/.test(text) ||
    /\b(token|session)\b[^]*\b(expir|invalid|missing|revok)/.test(text) ||
    /\b(expir|invalid|missing|revok)[^]*\b(token|session)\b/.test(text) ||
    /not\s+authenticated/.test(text) ||
    /authentication\s+(failed|required)/.test(text)
  );
}

// Run an authenticated Alias call. `fn(token)` performs the request and returns
// { status, ok, data }. If it comes back as an auth failure (401 / auth body),
// this clears the token, re-runs /alias-login, and retries the request ONCE.
export async function aliasAuthed(fn) {
  let token = await getAliasToken();
  let r = await fn(token);
  if (looksLikeAuthFailure(r.status, r.data)) {
    clearAliasToken();
    token = await aliasLogin(); // <- "just run this and everything is back"
    r = await fn(token);
  }
  return r;
}

// Convenience POST that returns { status, ok, data } (body read once).
export async function aliasPost(path, body) {
  const resp = await fetchWithTimeout(`${ALIAS_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = null;
  try { data = await resp.json(); } catch { /* may not be JSON */ }
  return { status: resp.status, ok: resp.ok, data };
}

/* ------------------------- Pricing insights --------------------------- */
// Global indicator price comes ONLY from the official Alias pricing API
// (api.alias.org — never the bypass proxy or any other host, by request):
//   GET /api/v1/pricing_insights/availability
//   ?catalog_id&size&product_condition&packaging_condition  (bearer auth)
//   -> { availability: { global_indicator_price_cents, ... } }
// The catalog_id is the Alias product `id` (resolved from a UPC search, cached in
// the products table). All callers treat failures as "no GI" (best-effort).
// Auth here is the static GOAT/Alias API key ALIAS_API_KEY (Bearer) — NOT the
// bypass-login access_token, which this host rejects (401).
export const ALIAS_API_BASE = 'https://api.alias.org';
const DEFAULT_PRODUCT_CONDITION = 'PRODUCT_CONDITION_NEW';
const DEFAULT_PACKAGING_CONDITION = 'PACKAGING_CONDITION_GOOD_CONDITION';

// Authenticated GET against the official Alias API. Returns { status, ok, data }.
// The official catalogue answers in ~3s on a good day and spikes well past that. It is
// also the ONLY source for a SKU lookup — unlike UPC search, which rotates to a fallback
// and therefore wants `fetchWithTimeout`'s short 9s default so it can move on quickly.
// Here there is nothing to move on to: giving up at 9s turns a slow answer into
// "No product found for that SKU", which is a different and wrong claim.
const ALIAS_API_TIMEOUT_MS = 20_000;

// The catalogue specifically gets longer again. Measured 2026-09-03, from a machine
// answering GitHub in 0.22s: TTFB 43.6s / 20.8s / 20.1s, with the odd connection that
// fails outright. DNS, connect and TLS were all under 70ms, so none of that is ours.
// A bench scan waiting 30s is bad; being told a real shoe doesn't exist is worse, and
// the line resolves on its own while staff carry on scanning the rest of the box.
const ALIAS_CATALOG_TIMEOUT_MS = 45_000;

export async function aliasApiGet(path, { token, query, timeoutMs = ALIAS_API_TIMEOUT_MS } = {}) {
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  const resp = await fetchWithTimeout(`${ALIAS_API_BASE}${path}${qs}`, {
    method: 'GET',
    headers: { accept: 'application/json', Authorization: `Bearer ${token}` },
  }, timeoutMs);
  let data = null;
  try { data = await resp.json(); } catch { /* may not be JSON */ }
  return { status: resp.status, ok: resp.ok, data };
}

// Look a UPC up on Alias and return the normalized shoe details we cache in the
// products table — including the `catalog_id` (= Alias product `id`), the field
// only Alias provides. null if not found. (Catalog resolution still goes through
// the bypass UPC-search proxy; only GI pricing is pinned to api.alias.org.)
export async function aliasProductByUpc(upc) {
  const email = process.env.ALIAS_EMAIL;
  const password = process.env.ALIAS_PASSWORD;
  if (!upc || !email || !password) return null;
  const r = await aliasAuthed((token) => aliasPost('/alias-upc-search', { email, password, authorization_token: token, upc }));
  if (!r.ok) return null;
  const p = r.data?.result?.results?.[0]?.product;
  if (!p) return null;
  return {
    upc,
    catalogId: p.id ?? p.catalog_id ?? null,
    name: p.name || p.nickname || null,
    sku: p.sku || null,
    colorway: p.colorway || null,
    gender: p.gender || (Array.isArray(p.genders) ? p.genders.join(' ') : null),
    brand: p.brand || null,
    image: p.main_picture_url || p.grid_picture_url || null,
    source: 'alias',
  };
}

// Resolve a UPC to its Alias catalog_id (the product `id`). null if not found.
export async function aliasCatalogId(upc) {
  const p = await aliasProductByUpc(upc);
  return p?.catalogId ?? null;
}

// Search the official Alias catalog (`GET api.alias.org/api/v1/catalog?query=<q>`,
// ALIAS_API_KEY bearer) and return the top match's normalized details — including
// the `catalogId` (for GI pricing) and the full size run. This is BOTH the SKU
// product lookup (replacing KicksDB — Alias has canonical titles) and how
// SKU-scanned units resolve a catalog_id. Match is fuzzy on the SKU (dash or
// space both work). null if not found / no key.
const ALIAS_MATCH_WINDOW = 5;
export async function aliasCatalogBySku(query) {
  const apiKey = process.env.ALIAS_API_KEY;
  // A dual-code SKU ("315121-115/CW2290-111") matches nothing here — the catalog
  // knows each code, never the pair — so search on the first one. This is the single
  // chokepoint every SKU-driven price path goes through (intake enrichment,
  // giForSkuSizes, price inquiry, /api/get-price), which is why the split lives here
  // rather than in each caller.
  const q = primarySku(query);
  if (!apiKey || !q) return null;
  // Retry a connection-level failure once — those come back near-instantly (one of the
  // three samples on 2026-09-03 died before it sent a byte), so a second attempt is
  // nearly free. A TIMEOUT is deliberately never retried: it already spent 45s, and
  // doubling that to 90s would hang the scan far longer than an honest "try again".
  // The search is FUZZY: a code Alias doesn't carry comes back as its nearest neighbour,
  // which would hand that other shoe's catalog_id — and so its GI price — to this code.
  // Take a few results and keep only one whose style code actually matches (sameSku);
  // no match is an honest "not found", same as an empty result.
  const qs = { query: q, limit: String(ALIAS_MATCH_WINDOW) };
  let r;
  try {
    r = await aliasApiGet('/api/v1/catalog', { token: apiKey, query: qs, timeoutMs: ALIAS_CATALOG_TIMEOUT_MS });
  } catch (e) {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw e;
    r = await aliasApiGet('/api/v1/catalog', { token: apiKey, query: qs, timeoutMs: ALIAS_CATALOG_TIMEOUT_MS });
  }
  if (!r.ok) return null;
  const items = Array.isArray(r.data?.catalog_items) ? r.data.catalog_items : [];
  const c = items.find((it) => sameSku(q, it?.sku));
  if (!c?.catalog_id) return null;
  return {
    catalogId: c.catalog_id,
    name: c.name || c.nickname || null,
    sku: c.sku || null,
    brand: c.brand || null,
    gender: c.gender || null,
    colorway: c.colorway || null,
    image: c.main_picture_url || null,
    sizes: (Array.isArray(c.allowed_sizes) ? c.allowed_sizes : [])
      .map((s) => String(s.display_name ?? s.value ?? '').trim())
      .filter(Boolean),
    // display name → the numeric value Alias wants back on a listing ("5Y" → 5).
    sizeValues: Object.fromEntries((Array.isArray(c.allowed_sizes) ? c.allowed_sizes : [])
      .filter((s) => s && s.value != null)
      .map((s) => [String(s.display_name ?? s.value).trim(), Number(s.value)])),
    source: 'alias',
  };
}

// The MEN'S product a Grade School shoe is the kid's version of (receiving.md, "GS received
// as men's"). The warehouse used to have to know it — "Air Jordan 13 Retro GS 'Flint' 2026"
// is DJ3003-400 on the box, and the men's code IW3808-400 is printed nowhere they can see.
// Alias names the whole family alike and says each one's gender, so: search the GS name
// with the kid markers taken out, and keep a MEN'S result whose name, without them, is the
// same shoe. One fuzzy search (the same catalogue call as a SKU lookup), no extra quota.
//
// → { best: {sku, name, image, colorway} | null, candidates: [...] }. `best` only when the
// names agree exactly once the markers are stripped; otherwise the men's results are
// offered and a person picks — a wrong men's code would list the pair as another shoe.
const KID_MARKERS = /\(?\b(?:GS|BG|PS|TD|Grade School|Big Kids'?|Little Kids'?|Kids'?|Toddler|Preschool|Infant|Youth)\b\)?/gi;
const shoeKey = (name) => String(name || '').toLowerCase()
  .replace(KID_MARKERS, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const toCandidate = (c) => ({
  sku: String(c.sku || '').trim().replace(/\s+/g, '-').toUpperCase(),
  name: c.name || c.nickname || null, image: c.main_picture_url || null, colorway: c.colorway || null,
});
export async function aliasMensCounterpart(gsSku, gsName = '') {
  const apiKey = process.env.ALIAS_API_KEY;
  if (!apiKey) return { best: null, candidates: [] };
  let name = String(gsName || '').trim();
  if (!name && gsSku) name = (await aliasCatalogBySku(gsSku).catch(() => null))?.name || '';
  const want = shoeKey(name);
  if (!want) return { best: null, candidates: [] };
  const query = name.replace(KID_MARKERS, ' ').replace(/['"]/g, '').replace(/\s+/g, ' ').trim();
  const r = await aliasApiGet('/api/v1/catalog', { token: apiKey, query: { query, limit: '10' }, timeoutMs: ALIAS_CATALOG_TIMEOUT_MS });
  if (!r.ok) return { best: null, candidates: [] };
  // A style code is CODE-COLOR ("IW3808 400"); Alias also lists bundles and oddities under
  // codes like "DZ548561200-1014818-XC", which are never the men's pair.
  const men = (Array.isArray(r.data?.catalog_items) ? r.data.catalog_items : [])
    .filter((c) => c?.sku && /^(men|unisex)$/i.test(String(c.gender || '')) && !sameSku(gsSku, c.sku)
      && /^[A-Z0-9]{5,10}[\s-][A-Z0-9]{3}$/i.test(String(c.sku).trim()));
  const exact = men.filter((c) => shoeKey(c.name || c.nickname) === want);
  return {
    best: exact.length === 1 ? toCandidate(exact[0]) : null,
    candidates: men.slice(0, 4).map(toCandidate),
  };
}

// Pricing_insights `availability` for one catalog_id + size, normalized to
// dollars. Returns { globalIndicator, lowestListing, highestOffer, lastSold } —
// each a number ≥ 0 or null when the field is missing/invalid. Conditions default
// to New / Good box (the Alias UI defaults); region_id 3 is the pricing region we
// sell in. Auth is the static GOAT/Alias API key (ALIAS_API_KEY) as a Bearer
// token — the login access_token is NOT accepted here. null (the whole object)
// when the key/catalog/size is missing or the request fails (best-effort callers).
const GI_REGION_ID = '3';
const centsToDollars = (c) => {
  const n = c == null || c === '' ? NaN : Number(c);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) / 100 : null;
};
// `consigned` picks the pricing BASIS: true = consigned (matches our daily-ops
// pricing on sell.alias.org, the default); false = "With You" (the seller-side
// non-consigned basis). Some SKUs return an empty/0 consigned GI while With You
// has a real price — see aliasPriceWithBasis for the full fallback hierarchy.
export async function aliasPriceInsights({ catalogId, size, productCondition = DEFAULT_PRODUCT_CONDITION, packagingCondition = DEFAULT_PACKAGING_CONDITION, consigned = true }) {
  const apiKey = process.env.ALIAS_API_KEY;
  // The API's `size` is a number (TYPE_DOUBLE) — strip any gender/age suffix
  // ("9W", "5.5Y" → "9", "5.5"). Alias women's/youth sizes are plain US numbers.
  const sizeNum = size == null ? '' : (String(size).match(/[\d.]+/)?.[0] ?? '');
  if (!apiKey || !catalogId || sizeNum === '') return null;
  const r = await aliasApiGet('/api/v1/pricing_insights/availability', {
    token: apiKey,
    query: {
      catalog_id: String(catalogId),
      size: sizeNum,
      product_condition: productCondition,
      packaging_condition: packagingCondition,
      region_id: GI_REGION_ID,
      consigned: consigned ? true : false,
    },
  });
  if (!r.ok) return null;
  const a = r.data?.availability || {};
  return {
    globalIndicator: centsToDollars(a.global_indicator_price_cents),
    lowestListing: centsToDollars(a.lowest_listing_price_cents),
    highestOffer: centsToDollars(a.highest_offer_price_cents),
    lastSold: centsToDollars(a.last_sold_listing_price_cents),
  };
}

// RECENT SALES for one catalog_id + size, newest first (official API,
// `GET /api/v1/pricing_insights/recent_sales`). Up to 200 per call, which is 30+ days of
// even a fast Dunk. The size filter only applies WITH the two conditions — without them
// the endpoint answers every size of the shoe (probed 2026-11-02). Returns
// [{ at, price, consigned }] in dollars, or null when there is no key/catalog/size or
// the call fails (best-effort, like the GI read above).
export async function aliasRecentSales({ catalogId, size, limit = 200 }) {
  const apiKey = process.env.ALIAS_API_KEY;
  const sizeNum = size == null ? '' : (String(size).match(/[\d.]+/)?.[0] ?? '');
  if (!apiKey || !catalogId || sizeNum === '') return null;
  const r = await aliasApiGet('/api/v1/pricing_insights/recent_sales', {
    token: apiKey,
    query: {
      catalog_id: String(catalogId),
      size: sizeNum,
      product_condition: DEFAULT_PRODUCT_CONDITION,
      packaging_condition: DEFAULT_PACKAGING_CONDITION,
      limit: String(Math.max(1, Math.min(200, Number(limit) || 200))),
    },
  });
  if (!r.ok) return null;
  // A 200 that is not JSON, or has no `recent_sales` list, told us NOTHING — that is "unknown"
  // (null), not "nobody bought it". Only a real, empty list is zero sales.
  if (!Array.isArray(r.data?.recent_sales)) return null;
  const usable = r.data.recent_sales
    .map((s) => ({ at: s.purchased_at || null, price: centsToDollars(s.price_cents), consigned: !!s.consigned }))
    .filter((s) => s.at && !Number.isNaN(Date.parse(s.at)) && s.price != null && s.price > 0);
  // Sales came back but none of them could be read (no date, no price): that is a broken
  // answer, not "zero sales".
  if (r.data.recent_sales.length && !usable.length) return null;
  return usable;
}

// Resolve a size's listing price by walking PRICE_HIERARCHY — Global Indicator,
// then Lowest, then Last Sold, then Highest, each consigned before "With You" —
// and return the FIRST level that has a real price. Used by every New-Inventory
// pricing path. Returns { value, basis, rank }, all null when no level had one
// (PH types the price by hand then).
//
// Costs one Alias call in the common case and two otherwise, exactly as the old
// consigned-first GI fallback did: each `aliasPriceInsights` response carries all
// four price fields, so one call covers every consigned level and the second
// covers every "With You" level. The 2nd call only fires when the consigned GI is
// empty — i.e. only for the sizes that actually need a fallback.
export async function aliasPriceWithBasis({ catalogId, size }) {
  const consignedP = await aliasPriceInsights({ catalogId, size, consigned: true });
  if (hasPrice(consignedP?.globalIndicator))
    return { value: Number(consignedP.globalIndicator), basis: 'consigned', rank: 1 };
  const withYouP = await aliasPriceInsights({ catalogId, size, consigned: false });
  return resolveFromInsights(consignedP, withYouP);
}

// Global indicator price (in dollars) for one catalog_id + size, or null. Thin
// wrapper over aliasPriceInsights (kept as the widely-used GI-only accessor).
export async function aliasGlobalIndicator(opts) {
  const p = await aliasPriceInsights(opts);
  return p?.globalIndicator ?? null;
}

/* ------------------------- Listings (write) ---------------------------- */
// Pre-sell Listings (docs/context/presell-listings.md): listing a pair on Alias straight from
// a scan, without it ever being an inventory unit. Official host only. The key is
// ALIAS_LISTING_API_KEY — the account the listings belong to — falling back to
// ALIAS_API_KEY when the two are one account.
//   POST   /api/v1/listings?catalog_id&price_cents&condition&packaging_condition&size&size_unit&activate
//   GET    /api/v1/listings/{id}            POST  /api/v1/listings/{id}?price_cents&size&size_unit  (update)
//   POST   /api/v1/listings/{id}/activate   POST  /api/v1/listings/{id}/deactivate
//   DELETE /api/v1/listings/{id}
// The listing `id` Alias returns is the handle for every later call — it is what we keep.
const ALIAS_LISTING_TIMEOUT_MS = 25_000;
export const aliasListingKey = () => String(process.env.ALIAS_LISTING_API_KEY || process.env.ALIAS_API_KEY || '').trim();

async function aliasListingCall(method, path, query) {
  const key = aliasListingKey();
  if (!key) return { ok: false, status: 503, data: { message: 'ALIAS_LISTING_API_KEY is not set on the server.' } };
  const qs = query ? `?${new URLSearchParams(query).toString()}` : '';
  const resp = await fetchWithTimeout(`${ALIAS_API_BASE}/api/v1/listings${path}${qs}`, {
    method,
    // This gateway answers 415 to a request without a JSON content type, even a bodyless one.
    headers: { accept: 'application/json', 'content-type': 'application/json', Authorization: `Bearer ${key}` },
    body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
  }, ALIAS_LISTING_TIMEOUT_MS);
  let data = null;
  try { data = await resp.json(); } catch { /* may be empty */ }
  return { ok: resp.ok, status: resp.status, data };
}
// Alias's own words for a refusal ("The record could not be found"), never a stack.
export const aliasListingError = (r) => r?.data?.message || r?.data?.error || `Alias answered HTTP ${r?.status}`;

export function aliasCreateListing({ catalogId, priceCents, size, activate, condition = 'CONDITION_NEW', packaging = DEFAULT_PACKAGING_CONDITION }) {
  return aliasListingCall('POST', '', {
    catalog_id: catalogId, price_cents: String(priceCents), condition, packaging_condition: packaging,
    size: String(size), size_unit: 'SIZE_UNIT_US', activate: activate ? 'true' : 'false',
  });
}
export const aliasGetListing = (id) => aliasListingCall('GET', `/${encodeURIComponent(id)}`);
// Update = POST to the listing itself, only the fields that change as query params.
export function aliasUpdateListing(id, { priceCents = null, size = null } = {}) {
  const q = {};
  if (priceCents != null) q.price_cents = String(priceCents);
  if (size != null) { q.size = String(size); q.size_unit = 'SIZE_UNIT_US'; }
  return aliasListingCall('POST', `/${encodeURIComponent(id)}`, q);
}
export const aliasActivateListing = (id) => aliasListingCall('POST', `/${encodeURIComponent(id)}/activate`);
export const aliasDeactivateListing = (id) => aliasListingCall('POST', `/${encodeURIComponent(id)}/deactivate`);
export const aliasDeleteListing = (id) => aliasListingCall('DELETE', `/${encodeURIComponent(id)}`);

// Recent Alias orders, NEWEST FIRST (checked 2026-10-07: 161 orders, page 1 = latest).
// Each carries the `listing_id` it sold from — how a Pre-sell sale is recognised.
// It pages (measured 2026-12-29): 50 orders a page at most, and `data.pagination` =
// { pagination_token, has_more, total_count }; pass that token back for the next (older) page.
export const aliasRecentOrders = (pageSize = 50, pageToken = null) => fetchAliasOrders(pageSize, pageToken);
async function fetchAliasOrders(pageSize, pageToken) {
  const key = aliasListingKey();
  if (!key) return { ok: false, status: 503, data: null };
  const next = pageToken ? `&pagination_token=${encodeURIComponent(pageToken)}` : '';
  const resp = await fetchWithTimeout(`${ALIAS_API_BASE}/api/v1/orders?page_size=${pageSize}${next}`, {
    method: 'GET', headers: { accept: 'application/json', 'content-type': 'application/json', Authorization: `Bearer ${key}` },
  }, ALIAS_LISTING_TIMEOUT_MS);
  let data = null;
  try { data = await resp.json(); } catch { /* empty */ }
  return { ok: resp.ok, status: resp.status, data };
}

// ONE Alias order by id → { ok, status, data: { order } } (fulfilment: status, label_url,
// label_tracking_number, cancels_at — docs/context/presell-fulfillment.md). Read-only.
export async function aliasGetOrder(id) {
  const key = aliasListingKey();
  if (!key) return { ok: false, status: 503, data: null };
  const resp = await fetchWithTimeout(`${ALIAS_API_BASE}/api/v1/orders/${encodeURIComponent(id)}`, {
    method: 'GET', headers: { accept: 'application/json', 'content-type': 'application/json', Authorization: `Bearer ${key}` },
  }, ALIAS_LISTING_TIMEOUT_MS);
  let data = null;
  try { data = await resp.json(); } catch { /* empty */ }
  return { ok: resp.ok, status: resp.status, data };
}

// ---- Strict variants for bulk repricing (api/ebay-reprice/prices.js) ----
// aliasCatalogBySku / aliasPriceInsights return null on ANY failure, which is right for
// best-effort callers but makes "Alias was unhappy" indistinguishable from "no such
// shoe" — /api/get-price turns the former into a 404, and the eBay reprice run then
// recorded real shoes as not_listed. These two THROW on an upstream failure (a
// retryable `upstream` error carrying the HTTP status) and return null ONLY for an
// honest answer: no catalogue match, or no availability block.
export class AliasUpstreamError extends Error {
  constructor(status) { super(`Alias returned ${status}`); this.name = 'AliasUpstreamError'; this.status = status; }
}

// { catalogId, name, sku } for a style code, null when Alias carries no matching code.
export async function aliasCatalogLookupStrict(query) {
  const apiKey = process.env.ALIAS_API_KEY;
  const q = primarySku(query);
  if (!apiKey || !q) return null;
  const r = await aliasApiGet('/api/v1/catalog', { token: apiKey, query: { query: q, limit: String(ALIAS_MATCH_WINDOW) }, timeoutMs: ALIAS_CATALOG_TIMEOUT_MS });
  if (!r.ok) throw new AliasUpstreamError(r.status);
  const items = Array.isArray(r.data?.catalog_items) ? r.data.catalog_items : [];
  const c = items.find((it) => sameSku(q, it?.sku));
  return c?.catalog_id ? { catalogId: c.catalog_id, name: c.name || c.nickname || null, sku: c.sku || null } : null;
}

// The four availability prices in CENTS (null = none / 0) for one size and basis.
export async function aliasAvailabilityCentsStrict({ catalogId, size, consigned }) {
  const apiKey = process.env.ALIAS_API_KEY;
  const sizeNum = size == null ? '' : (String(size).match(/[\d.]+/)?.[0] ?? '');
  if (!apiKey || !catalogId || sizeNum === '') return null;
  const r = await aliasApiGet('/api/v1/pricing_insights/availability', {
    token: apiKey,
    query: {
      catalog_id: String(catalogId), size: sizeNum,
      product_condition: DEFAULT_PRODUCT_CONDITION, packaging_condition: DEFAULT_PACKAGING_CONDITION,
      region_id: GI_REGION_ID, consigned: consigned ? true : false,
    },
  });
  if (!r.ok) throw new AliasUpstreamError(r.status);
  const a = r.data?.availability || {};
  const cents = (c) => { const n = c == null || c === '' ? NaN : Math.round(Number(c)); return Number.isFinite(n) && n > 0 ? n : null; };
  return {
    globalIndicator: cents(a.global_indicator_price_cents), lowestListing: cents(a.lowest_listing_price_cents),
    highestOffer: cents(a.highest_offer_price_cents), lastSold: cents(a.last_sold_listing_price_cents),
  };
}
