// Pre-sell Listings — creating listings (docs/context/presell-listings.md).
// `topUp` is the one way listings get made: it lists a stock row on ONE platform up to
// the pairs left (qty − sold − what that platform already holds open), so the same pair
// count can never be listed twice on a platform — the cart and the Stock tab's "List"
// button both come through here.
import { aliasCatalogBySku } from './alias.js';
import { stockxVariantFor } from './stockx.js';
import { openPresellListings, insertPresellListing, getPoBrief, presellPoCap, getPresellStock } from './db.js';
import { PLATFORMS, presellListable } from './presell.js';

const sizeNumber = (s) => { const m = String(s || '').match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : NaN; };

// What a platform needs to list this SKU + size. Cached per request by the caller.
export async function resolveRef(platform, stock, cache = {}) {
  const key = `${platform}|${stock.sku}|${stock.size}`;
  if (cache[key] !== undefined) return cache[key];
  let ref = null;
  try {
    if (platform === 'alias') {
      const cat = await aliasCatalogBySku(stock.sku);
      if (!cat?.catalogId) ref = { error: `Alias doesn't carry ${stock.sku}.` };
      else {
        const v = Number.isFinite(cat.sizeValues?.[stock.size]) ? cat.sizeValues[stock.size] : sizeNumber(stock.size);
        ref = Number.isFinite(v) ? { catalogRef: cat.catalogId, sizeValue: v, name: cat.name, image: cat.image } : { error: `"${stock.size}" isn't a size Alias can list.` };
      }
    } else {
      const v = await stockxVariantFor(stock.sku, stock.size, { upc: stock.upc });
      ref = v ? { catalogRef: v.productId, variantId: v.variantId, sizeValue: sizeNumber(stock.size) } : { error: `StockX has no exact match for ${stock.sku} size ${stock.size}.` };
    }
  } catch (e) {
    ref = { error: e?.name === 'AbortError' || e?.name === 'TimeoutError' ? `${platform === 'alias' ? 'Alias' : 'StockX'} timed out — try again.` : `${platform === 'alias' ? 'Alias' : 'StockX'} lookup failed: ${e.message}` };
  }
  cache[key] = ref;
  return ref;
}

// → { platform, wanted, created, results:[{ ok, id?, status?, error? }] }
export async function topUp(stock, platform, { priceCents, active }, actor, cache = {}) {
  // Pairs left, less the released pairs PH has already listed on this platform.
  const left = (await presellListable(stock))[platform];
  const open = (await openPresellListings(stock.id)).filter((l) => l.platform === platform).length;
  const wanted = Math.max(0, left - open);
  const out = { platform, wanted, created: 0, results: [] };
  if (!wanted) return out;
  const ref = await resolveRef(platform, stock, cache);
  if (!ref || ref.error) {
    for (let i = 0; i < wanted; i++) out.results.push({ ok: false, error: ref?.error || 'Lookup failed.' });
    return out;
  }
  for (let i = 0; i < wanted; i++) {
    try {
      const r = await PLATFORMS[platform].create({ catalogRef: ref.catalogRef, variantId: ref.variantId, sizeValue: ref.sizeValue, priceCents, active });
      if (!r.ok || !r.external_id) { out.results.push({ ok: false, error: r.error || 'No listing id came back.' }); continue; }
      const status = r.status || (active ? 'live' : 'off');
      const id = await insertPresellListing({
        stock_id: stock.id, platform, external_id: r.external_id, catalog_ref: ref.catalogRef, variant_id: ref.variantId || null,
        size_value: r.size_value ?? ref.sizeValue, price_cents: r.price_cents ?? priceCents, status, platform_status: r.platform_status || null,
        pending_op: r.pending_op || null, pending_action: r.pending_op ? r.pending_action : null, raw: r.raw, actor,
      });
      out.created++;
      out.results.push({ ok: true, id, status });
    } catch (e) {
      // A timeout is "don't know" — the platform may have made it.
      out.results.push({ ok: false, error: e?.name === 'AbortError' || e?.name === 'TimeoutError' ? 'Timed out — check the marketplace before retrying, it may have been listed.' : `Could not reach ${platform === 'alias' ? 'Alias' : 'StockX'}.` });
    }
  }
  return out;
}

// THE ORDER'S LIST (store-orders-plan §4.9; owner 2026-12-12). Pairs listed against a PO can't
// pass what the order lists for that SKU + size. That used to REFUSE the whole run (409
// over_po), which stopped a pasted message dead when an order's list was short. Now the run
// goes through: only the pairs that FIT are counted against the order — so "pre-listed
// against the order" still never passes its list — and the rest are listed ON NO ORDER, and
// said. Sets `poQty` on each line (pairs to book against `poId`); returns the warnings.
// An order with no list yet has nothing to check against: allowed, with a warning.
export async function fitPresellLinesToOrders(lines) {
  const warnings = []; const past = []; const adding = new Map();
  for (const l of lines) {
    l.poQty = l.qty;
    if (!l.poId) continue;
    const po = await getPoBrief(l.poId);
    const k = `${l.poId}|${l.sku}|${l.size}`;
    const cap = await presellPoCap(l.poId, l.sku, l.size);
    const before = adding.get(k) || 0;
    if (!cap.hasList) {
      adding.set(k, before + l.qty);
      if (!warnings.length) warnings.push(`⚠ ${po.po_code} has no list yet — nothing to check these pairs against.`);
      continue;
    }
    l.poQty = Math.min(l.qty, Math.max(0, cap.expected - cap.listed - before));
    adding.set(k, before + l.poQty);
    if (l.poQty < l.qty) past.push({ po: po.po_code, sku: l.sku, size: l.size, extra: l.qty - l.poQty, expected: cap.expected });
  }
  if (past.length) {
    const n = past.reduce((t, x) => t + x.extra, 0);
    const shown = past.slice(0, 6).map((x) => `${x.sku} size ${x.size}: ${x.extra} (${x.po} lists ${x.expected})`).join(' · ');
    warnings.push(`⚠ ${n} pair${n === 1 ? ' is' : 's are'} more than the order lists — listed ON NO ORDER, so nothing checks ${n === 1 ? 'it' : 'them'} when the shipment lands: ${shown}${past.length > 6 ? ` · +${past.length - 6} more sizes` : ''}. Fix the order's list, or move them under Stock → ✎ Cost & shipment.`);
  }
  return warnings;
}

// What a stock row is STILL missing per platform, right now — the same sum `topUp` lists to
// (pairs left − open listings), so "N still missing" on History is exactly what Retry will try.
// → Map stockId → { alias:{ short, open }, stockx:{…} } | { gone: true } (row deleted).
export async function presellShortNow(stockIds) {
  const out = new Map();
  for (const id of [...new Set(stockIds.map(Number).filter((n) => n > 0))]) {
    const stock = await getPresellStock(id);
    if (!stock) { out.set(id, { gone: true }); continue; }
    const can = await presellListable(stock);
    const open = await openPresellListings(id);
    const row = {};
    for (const p of Object.keys(PLATFORMS)) {
      const n = open.filter((l) => l.platform === p).length;
      row[p] = { short: Math.max(0, can[p] - n), open: n };
    }
    out.set(id, row);
  }
  return out;
}
