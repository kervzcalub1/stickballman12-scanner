// POST /api/payout/batch  { skus: [{ sku, sizes: [size…] }], consigned?, hierarchy?, sales?, stock? }
//   -> { ok, quotes: { [SKU]: { alias:{configured,results}, stockx:{configured,results,error?}, marketSales?:{[size]:summary|null},
//        ownStock?:{ shopify:{[size]:{qty,listed}}|null, shopifyError?, incoming:{[size]:{transit,ordered,approved}}|null } } } }
//
// The many-pairs half of the Payout Calculator: price a whole pasted list in one round
// trip instead of one request per line. Same two sources and the same shapes as
// `quote.js` — this is that endpoint with a loop and a concurrency cap around it, on
// purpose, so a batch row and a single-pair row can never be priced by two different
// code paths and disagree.
//
// What bounds it, and why each bound exists:
//  · MAX_SKUS / MAX_SIZES — each SKU is an upstream Alias call plus one StockX call per
//    size, against a shared quota. A 400-line paste would be a self-inflicted outage.
//  · CONCURRENCY — a few at a time. Firing 40 at once gets us throttled by Alias and
//    buys nothing: the wall-clock is dominated by the slowest, not the sum.
//  · Sizes are priced SEQUENTIALLY within a SKU on the StockX side, because they share
//    a cached product + variant list. In parallel on a cold cache they'd each repeat
//    the same two catalogue calls.
//  · One SKU failing returns an empty result FOR THAT SKU, never a failed request. A
//    style Alias has never heard of must not cost you the other thirty-nine.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, savePlatformQuotes, incomingRawForSku } from '../_lib/db.js';
import { incomingBySize } from '../../src/lib/notHere.js';
import { sizeKey as looseSize } from '../../src/lib/buyPaste.js';
import { priceInquiryForSkuSizes } from '../_lib/intake.js';
import { stockxConfigured, stockxPriceForSkuSize } from '../_lib/stockx.js';
import { readMarketSales } from '../_lib/marketSales.js';
import { readShopify } from '../_lib/stock-check.js';
import { shopifyForSize } from '../../src/lib/stockCheck.js';

const MAX_SKUS = 40;
const MAX_SIZES = 24;      // per SKU — a full size run and then some
const CONCURRENCY = 4;

// Run `job` over `items`, `n` at a time. Order preserved; a rejection is impossible
// because every job catches its own.
async function pool(items, n, job) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next; next += 1;
      if (i >= items.length) return;
      out[i] = await job(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// Exported for the payout-at-receiving worker (api/_lib/payout-snapshot-worker.js), so a pair
// priced on arrival and a pair priced on PH's grid go through this one routine.
export async function quoteOne({ sku, sizes }, consigned, hierarchy) {
  const out = { alias: { configured: false, results: [] }, stockx: { configured: stockxConfigured(), results: [] } };
  try {
    const a = await priceInquiryForSkuSizes(sku, sizes, { consigned, hierarchy });
    out.alias = { configured: !!a.configured, results: a.results || [] };
  } catch (e) {
    // Said out loud rather than left as an empty market: "we couldn't ask" and "there
    // is no ask" are opposite answers, and only one of them means pass on the pair.
    out.alias = { configured: true, results: [], error: 'Alias lookup failed for this style.' };
  }
  if (stockxConfigured()) {
    try {
      for (const size of sizes) {
        const hit = await stockxPriceForSkuSize(sku, size);
        const m = hit?.market;
        if (!m || (m.lowest_ask == null && m.highest_bid == null)) continue;
        out.stockx.results.push({
          size,
          lowest_ask: m.lowest_ask, highest_bid: m.highest_bid,
          sell_faster: m.sell_faster, earn_more: m.earn_more,
          inexact: hit.product?.exact === false,
          title: hit.product?.title || null,
        });
      }
    } catch {
      out.stockx.error = 'StockX prices are unavailable right now.';
    }
  }
  return out;
}

// `sales: true` (the calculator's quick view, 2026-12-10): how often each SIZE sells on the
// market — Alias/GOAT recent sales, one read a size, cached 10 min in marketSales.js, four at a
// time. `{ [size]: summary | null }`; null = could not be read, never "no sales".
async function salesFor({ sku, sizes }) {
  const out = Object.fromEntries(sizes.map((z) => [z, null]));
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(4, sizes.length) }, async () => {
    while (i < sizes.length) { const z = sizes[i++]; out[z] = await readMarketSales({ sku, size: z }).catch(() => null); }
  }));
  return out;
}

// `stock: true` (the quick view, 2026-12-10, owner's ask): what we ALREADY have of each size.
//  · shopify  — Shopify's for-sale quantity on ACTIVE listings, read live (the same read as
//    🛍 Check Shopify / Stock Check). Shopify, not our own `items` table, is the count: every
//    channel's sale lands there first. null + shopifyError = could not be read, never "none".
//  · incoming — pairs bought and not yet SCANNED in, each counted once at its furthest stage
//    (src/lib/notHere.js): `transit` = on a supplier box that has shipped (delivered-not-scanned
//    included) + online orders not counted in · `ordered` = bought, not shipped yet (a receipt,
//    or an order not packed) · `approved` = approved on a buying request, not bought (a plan:
//    shown, never subtracted). A part-received order keeps its unscanned pairs. null = unreadable.
// The two are independent: Shopify being down must not cost the in-transit count.
const ownCache = new Map();   // sku -> { at, raw }: a long size run asks twice, seconds apart
async function ownRaw(sku) {
  const hit = ownCache.get(sku);
  if (hit && Date.now() - hit.at < 30_000) return hit.raw;
  const raw = Promise.allSettled([readShopify(sku), incomingRawForSku(sku)]);
  ownCache.set(sku, { at: Date.now(), raw });
  if (ownCache.size > 50) ownCache.delete(ownCache.keys().next().value);
  return raw;
}
export async function ownStockFor({ sku, sizes }) {
  const [shopR, incR] = await ownRaw(sku);
  const out = { shopify: null, incoming: null };
  if (shopR.status === 'fulfilled' && !shopR.value.error) {
    out.shopify = Object.fromEntries(sizes.map((z) => {
      const f = shopifyForSize(shopR.value.products, z);
      return [z, { qty: f.qty, listed: f.listed }];
    }));
  } else {
    out.shopifyError = (shopR.status === 'fulfilled' && shopR.value.error) || 'Shopify could not be read just now.';
  }
  if (incR.status === 'fulfilled') {
    const by = incomingBySize(incR.value);
    out.incoming = Object.fromEntries(sizes.map((z) => [z, by.get(looseSize(z)) || { transit: 0, ordered: 0, approved: 0 }]));
  } else {
    console.warn('[payout/batch] incoming:', incR.reason?.message);
  }
  return out;
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  // Same roles as quote.js — including suppliers, who are the ones handed a list in a
  // shop and asked whether it's worth taking.
  const user = requireRole(req, res, ['warehouse', 'ph_team', 'supplier']); // admin/superadmin auto-allowed
  if (!user) return;
  // One request here is worth many of quote.js's, so it's throttled far harder.
  // 20 a minute: the calculator's quick view now prices the size run on every look-up
  // (one request a shoe), and a buyer scanning a wall of shoes does more than 6 a minute.
  if (!rateLimit(req, { windowMs: 60_000, max: 20 }))
    return send(res, 429, { ok: false, error: 'Give the last batch a moment to finish before running another.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const consigned = body.consigned === true;   // the calculator's default is "with you"
  // PH asks for the Alias price by the pricing hierarchy (alias_price / alias_basis) —
  // the calculator keeps comparing lowest asks on the basis it picked.
  const hierarchy = body.hierarchy === true;
  // Market sales per size are read only for ONE style at a time (the quick view asks for one):
  // a pasted list of forty styles would be a thousand extra Alias reads nobody looks at.
  const wantSales = body.sales === true;
  const wantStock = body.stock === true;   // one style only, for the same reason
  const raw = Array.isArray(body.skus) ? body.skus : [];
  const skus = [];
  const seen = new Set();
  for (const entry of raw) {
    const sku = String(entry?.sku ?? '').trim().toUpperCase();
    if (!sku || seen.has(sku)) continue;
    const sizes = [...new Set((Array.isArray(entry?.sizes) ? entry.sizes : [])
      .map((s) => String(s ?? '').trim()).filter(Boolean))].slice(0, MAX_SIZES);
    if (!sizes.length) continue;
    seen.add(sku);
    skus.push({ sku, sizes });
    if (skus.length >= MAX_SKUS) break;
  }
  if (!skus.length) return send(res, 400, { ok: false, error: 'Nothing to price — every row needs a style code and a size.' });

  try {
    const readSales = wantSales && skus.length === 1;
    // Beside the prices, not after them: the sales are Alias reads, the slow half is StockX.
    const readStock = wantStock && skus.length === 1;
    const [results, sales, ownStock] = await Promise.all([
      pool(skus, CONCURRENCY, (s) => quoteOne(s, consigned, hierarchy)),
      readSales ? salesFor(skus[0]).catch(() => null) : null,
      readStock ? ownStockFor(skus[0]).catch(() => ({ shopify: null, incoming: null, shopifyError: 'Shopify could not be read just now.' })) : null,
    ]);
    const quotes = {};
    skus.forEach((s, i) => { quotes[s.sku] = results[i]; });
    if (readSales) quotes[skus[0].sku].marketSales = sales || Object.fromEntries(skus[0].sizes.map((z) => [z, null]));
    if (readStock) quotes[skus[0].sku].ownStock = ownStock;
    // Remember what the market said, so the New Inventory chip can read it without
    // spending the StockX quota again. Only a style whose lookups both ANSWERED is
    // stored — "Alias failed" (or "StockX isn't set up here") written down as "no ask"
    // would outlive the outage.
    const remember = [];
    skus.forEach((s, i) => {
      const r = results[i];
      // The cache holds what PH reads — the hierarchy price — so only a PH-shaped batch
      // writes it; a calculator batch would file a lowest ask under the same key.
      if (!hierarchy) return;
      if (r.alias?.error || r.stockx?.error || !r.alias?.configured || !r.stockx?.configured) return;
      const al = new Map((r.alias?.results || []).map((x) => [String(x.size), x]));
      const sx = new Map((r.stockx?.results || []).map((x) => [String(x.size), x]));
      for (const size of s.sizes) {
        remember.push({ sku: s.sku, size, alias: al.get(size)?.alias_price, stockx: sx.get(size)?.lowest_ask, stockxInexact: sx.get(size)?.inexact === true });
      }
    });
    await savePlatformQuotes(remember, consigned).catch((e) => console.warn('[payout/batch] quote cache:', e.message));
    return send(res, 200, {
      ok: true, quotes, consigned,
      // Said in the response, not assumed by the client: a silently dropped style is
      // how a batch reads as "priced" when a third of it never got looked at.
      ...(raw.length > skus.length ? { skipped: raw.length - skus.length, limit: MAX_SKUS } : {}),
    });
  } catch (e) {
    console.error('[payout/batch]', e.message);
    return send(res, 500, { ok: false, error: 'Could not price that batch.' });
  }
}
