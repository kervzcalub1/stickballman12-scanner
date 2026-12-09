// HOW FAST A SIZE SELLS ON THE MARKET — for the approver deciding a buying request
// (docs/context/buy-cart.md "Market sales per size"). Alex asked for what StockX's Sales
// tab shows: how many sold, the average / high / low, and the last few sales.
//
// From Alias (GOAT) recent sales, NOT StockX: the sanctioned StockX API has no sales
// history at all (docs/context/integrations.md), and the gateway that does is off-limits.
// Our own Shopify velocity is a different question (how fast WE sell) and stays where
// it is (`liquidity`).
//
// Best-effort everywhere: null = we couldn't read it, never "no sales".
import { aliasCatalogBySku, aliasRecentSales } from './alias.js';
import { primarySku } from './util.js';
import { PH_DATE } from '../../src/lib/format.js';

const DAY = 86_400_000;
const CATALOG_TTL = 12 * 3600_000;
const MISS_TTL = 60_000;
const SALES_TTL = 10 * 60_000;
const catalogCache = new Map();   // sku → { at, id }
const salesCache = new Map();     // catalogId|size → { at, summary }

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Pure: the Sales-tab summary of a list of sales (newest first). `now` is passed in —
 * a defaulted Date.now() deep in a pure function is how a pinned test goes wrong.
 * `capped` = the API returned its maximum and the oldest is still inside 30 days, so
 * the 30-day count is a floor ("200+"), not the count.
 */
export function summarizeSales(sales, { now, limit = 200 } = {}) {
  const list = (sales || []).filter((s) => s && Number(s.price) > 0 && s.at);
  const t = (s) => new Date(s.at).getTime();
  const in30 = list.filter((s) => now - t(s) <= 30 * DAY);
  const in7 = in30.filter((s) => now - t(s) <= 7 * DAY);
  const prices = in30.map((s) => Number(s.price));
  const oldest = list.length ? list[list.length - 1].at : null;
  // AVERAGES (T-1427): per week and per month. Over 90 days when the list reaches that far back
  // (it does unless the API's maximum came back first); otherwise over the days it does cover,
  // never fewer than 30 — a hot size's 200 sales in 12 days is "200+ a month", not an average.
  const in90 = list.filter((s) => now - t(s) <= 90 * DAY);
  const full = list.length >= limit;
  const reach = oldest != null ? (now - new Date(oldest).getTime()) / DAY : 0;
  const days = !full || reach >= 90 ? 90 : Math.max(30, Math.floor(reach));
  const inWindow = days === 90 ? in90 : list.filter((s) => now - t(s) <= days * DAY);
  const r1 = (n) => Math.round(n * 10) / 10;
  const capped = full && oldest != null && reach <= 30;
  return {
    source: 'alias',
    sold_7d: in7.length,
    sold_30d: in30.length,
    sold_90d: in90.length,
    avg_days: days,                                    // the window the two averages are over
    per_week: r1((inWindow.length * 7) / days),
    per_month: r1((inWindow.length * 30) / days),
    capped,
    // The size's sales in 30 days AT ITS PRESENT PACE (Alex, 2026-12-10: which size sells
    // fastest). The count itself, unless the maximum came back inside 30 days — then the pace of
    // those sales carried to 30 days: 200 in 2.9 days is about 2,040 a month, where "200+" would
    // put a size like that level with one that took 29 days to sell 200. `reach_days` = the days
    // the list covers. Never under the count in hand; an hour is the shortest span trusted.
    est_30d: capped ? Math.max(in30.length, Math.round((list.length / Math.max(reach, 1 / 24)) * 30)) : in30.length,
    reach_days: r1(reach),
    avg_30d: prices.length ? round2(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
    high_30d: prices.length ? Math.max(...prices) : null,
    low_30d: prices.length ? Math.min(...prices) : null,
    // The newest few, whatever their age — a shoe with nothing in 30 days still has a
    // last sale, and "last sold in August" is itself the answer.
    last: list.slice(0, 5).map((s) => ({ at: s.at, price: Number(s.price) })),
    read_at: new Date(now).toISOString(),
  };
}

async function catalogIdFor(sku) {
  const key = primarySku(sku).toUpperCase();
  const hit = catalogCache.get(key);
  // A found id is good for 12 h. "Not found" may just be Alias having a bad minute (the lookup
  // can't tell us which), and it now decides a green light — so it is retried after 60 s.
  if (hit && Date.now() - hit.at < (hit.id ? CATALOG_TTL : MISS_TTL)) return hit.id;
  const c = await aliasCatalogBySku(key);
  catalogCache.set(key, { at: Date.now(), id: c?.catalogId || null });
  return c?.catalogId || null;
}

/** The summary for one style + size, or null when Alias couldn't answer. */
export async function readMarketSales({ sku, size }) {
  if (!sku || size == null || String(size).trim() === '') return null;
  try {
    const catalogId = await catalogIdFor(sku);
    if (!catalogId) return null;
    const key = `${catalogId}|${String(size).trim().toLowerCase()}`;
    const hit = salesCache.get(key);
    if (hit && Date.now() - hit.at < SALES_TTL) return hit.summary;
    const sales = await aliasRecentSales({ catalogId, size });
    if (!sales) return null;
    const summary = { ...summarizeSales(sales, { now: Date.now() }), catalog_id: catalogId, size: String(size) };
    salesCache.set(key, { at: Date.now(), summary });
    return summary;
  } catch (e) {
    console.warn(`[marketSales] ${sku}/${size} — could not read recent sales:`, e.message);
    return null;
  }
}

/** One line on a Telegram card: "18 sold in 30 days (5 this week) · avg $259 · $236–$326". */
export function salesSentence(s) {
  if (!s) return null;
  const d = (n) => `$${Number(n).toFixed(0)}`;
  if (!s.sold_30d) {
    const last = s.last?.[0];
    return last ? `No sales in 30 days · last ${d(last.price)} on ${PH_DATE.format(new Date(last.at))} EST` : 'No recent sales';
  }
  return `${s.sold_30d}${s.capped ? '+' : ''} sold in 30 days (${s.sold_7d} this week) · avg ${d(s.avg_30d)}`
    + `${s.high_30d !== s.low_30d ? ` · ${d(s.low_30d)}–${d(s.high_30d)}` : ''}`;
}
