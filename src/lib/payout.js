// Payout calculator — what a pair really costs at the register, what each store
// actually pays out after its fees, and whether that adds up to a buy.
//
// Ported from the public GemsClean/payout-calculator "Payout Engine". That repo has
// no licence file, so nothing is copied: it's Next.js + TypeScript + Tailwind and
// this is a re-implementation in our idiom (pure helpers in src/lib, screen in
// src/screens, our dark design system). The ARITHMETIC is kept faithful, including
// the two quirks flagged below — the numbers the floor has been quoting each other
// come out of that math, and silently "fixing" it would make this screen disagree
// with the tool they already trust.

// Platform fee as a PERCENT of the sale price. Defaults, not law — every store runs
// reduced-fee seller programs, so both are overridable per calculation:
//   StockX  7% seller + 3% payment processing  = 10%
//   Alias   7% commission + 2.9% ACH           = 9.9%
export const DEFAULT_FEE_PCT = { alias: 9.9, stockx: 10 };

// Alias first, unlike the source, which leads with StockX: we can fetch a live Alias
// price for a SKU + size (api/payout/quote.js) and have no StockX price feed at all,
// so the column that fills itself belongs where the eye lands first.
export const PLATFORMS = [
  { key: 'alias', label: 'Alias' },
  { key: 'stockx', label: 'StockX' },
];

// A deal is a "Buy" only when it clears BOTH of these; one of the two makes it a
// "Watch". Their numbers, kept as-is: $15 a pair is the floor that survives a price
// dip, and 15% ROI is what makes the capital worth tying up.
export const BUY_MIN_PROFIT = 15;
export const BUY_MIN_ROI = 15;

// PURCHASING CRITERIA (T-1427, Alex 2026-12): the rule a product has to meet for a green light,
// kept in the system (`app_settings.purchasing_criteria`, edited by an admin on the Payout
// Calculator) instead of in somebody's head — so a buy can be decided without waiting for him.
//   · minRoi        — % return on what the pair costs us
//   · minProfit     — $ profit a pair (0 = not a criterion)
//   · minSalesMonth — MARKET sales of that size in the last 30 days, from Alias/GOAT recent sales
//                     (0 = not a criterion). His example: "sells at least three times a month
//                     and makes a minimum of 15% ROI → green light".
// The defaults are that example plus the $15 floor the calculator always had.
//   · buySharePct   — HOW MANY PAIRS to suggest for a size that is a Buy: this share (%) of that
//                     size's market sales in 30 days (0 = suggest nothing). We are one seller
//                     among many, so the whole market's sales are not ours to plan on.
//   · maxPairsSize  — the most pairs suggested for one size, however fast it sells (0 = no cap).
// The last two are STARTING VALUES picked when the suggestion was built (2026-12-10), not
// numbers Alex gave — he sets them in the same "Change criteria" box.
export const DEFAULT_CRITERIA = { minRoi: BUY_MIN_ROI, minProfit: BUY_MIN_PROFIT, minSalesMonth: 3, buySharePct: 10, maxPairsSize: 10 };
export const CRITERIA_LIMITS = { minRoi: [0, 500], minProfit: [0, 1000], minSalesMonth: [0, 200], buySharePct: [0, 100], maxPairsSize: [0, 500] };
// Whole numbers only.
const CRITERIA_INT = new Set(['minSalesMonth', 'maxPairsSize']);
// Added after the rule was first saved: a form (or a saved row) without them keeps the default.
const CRITERIA_OPTIONAL = new Set(['buySharePct', 'maxPairsSize']);
// Anything (a saved row, a posted form, nothing) → a whole, in-range criteria object.
export function cleanCriteria(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(CRITERIA_LIMITS)) {
    const n = Number(r[k]);
    out[k] = r[k] === '' || r[k] == null || !Number.isFinite(n) ? DEFAULT_CRITERIA[k] : Math.min(hi, Math.max(lo, k === 'minSalesMonth' ? Math.round(n) : Math.round(n * 100) / 100));
  }
  return out;
}
// Why a posted form can't be saved as typed ([] = fine). Saving says so instead of clamping.
export function criteriaProblems(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  if (!r) return ['The criteria are missing.'];
  const label = { minRoi: 'Minimum ROI', minProfit: 'Minimum profit a pair', minSalesMonth: 'Minimum market sales a month', buySharePct: 'Share of market sales to buy', maxPairsSize: 'Most pairs a size' };
  const out = [];
  for (const [k, [lo, hi]] of Object.entries(CRITERIA_LIMITS)) {
    if (CRITERIA_OPTIONAL.has(k) && (r[k] === undefined || r[k] === null)) continue;
    const n = Number(r[k]);
    // A number, or a string that is one — never an array, a blank or a boolean that merely coerces.
    const typed = typeof r[k] === 'number' || (typeof r[k] === 'string' && r[k].trim() !== '');
    if (!typed || !Number.isFinite(n)) out.push(`${label[k]} needs a number (0 switches it off).`);
    else if (n < lo || n > hi) out.push(`${label[k]} must be between ${lo} and ${hi}.`);
    else if (CRITERIA_INT.has(k) && !Number.isInteger(n)) out.push(`${label[k]} must be a whole number.`);
  }
  return out;
}
// "3+ market sales a month · 15% ROI · $15 profit a pair" — the rule in one line, for the screen and the advisor.
export function criteriaSentence(c) {
  const k = cleanCriteria(c);
  // 0 switches a criterion off — ALL of them work that way, the ROI included.
  return [
    k.minSalesMonth > 0 ? `${k.minSalesMonth}+ market sale${k.minSalesMonth === 1 ? '' : 's'} a month` : null,
    k.minRoi > 0 ? `${k.minRoi}% ROI` : null,
    k.minProfit > 0 ? `$${k.minProfit} profit a pair` : null,
    // With both money criteria off one money rule is still in force — and it is said, not implied.
    k.minRoi > 0 || k.minProfit > 0 ? null : 'makes a profit',
  ].filter(Boolean).join(' · ');
}
// The rule as instructions (the advisor's prompt): only the criteria that are switched on.
export function criteriaRule(c) {
  const k = cleanCriteria(c);
  const sales = k.minSalesMonth > 0
    ? ` Market sales = that size's sales on GOAT/Alias in the last 30 days; a pair that makes the money but sold fewer than ${k.minSalesMonth}, or whose sales could not be read, is a WATCH, never a BUY.`
    : ' Market sales are NOT a criterion right now — do not hold a BUY back over them.';
  return `PURCHASING CRITERIA (set by the owner, live): ${criteriaSentence(k)}. A BUY — the green light — needs ALL of them; missing some of the money criteria is a WATCH, all of them a PASS.${sales}`;
}

// ---- How fast a size sells, and how many pairs to buy (Alex, 2026-12-10) ------------------
// `m` is a market-sales summary (api/_lib/marketSales.js). The size's sales in 30 days:
// the count itself, or — when Alias returned its 200-sale maximum inside 30 days — the pace
// of those 200 carried to 30 days (`est_30d`, `estimated: true`). null = sales not known.
export function sales30(m) {
  if (!m) return null;
  const est = Number(m.est_30d);
  if (m.capped && Number.isFinite(est) && est > 0) return { n: est, estimated: true };
  // A summary with no count on it is "not known" — Number(null) would read it as 0 sales.
  const n = m.sold_30d == null || m.sold_30d === '' ? NaN : Number(m.sold_30d);
  return Number.isFinite(n) ? { n, estimated: false, floor: !!m.capped } : null;
}
// "~2,040" · "45" · "200+" (an older summary with no pace on it).
export function sales30Text(m) {
  const s = sales30(m);
  if (!s) return null;
  return `${s.estimated ? '~' : ''}${s.n.toLocaleString('en-US')}${s.floor ? '+' : ''}`;
}
// Sizes ranked fastest first. `salesBySize` = { [size]: summary | null }. Sizes whose sales
// are not known are left out (they are not "slow"). Equal counts share a rank.
// → Map(size → { rank, of, n, estimated, share })   share = n ÷ the fastest size's n (0–1)
export function rankBySpeed(salesBySize) {
  const known = Object.entries(salesBySize || {})
    .map(([size, m]) => ({ size, s: sales30(m) })).filter((x) => x.s)
    .sort((a, b) => b.s.n - a.s.n);
  const out = new Map();
  const top = known.length ? known[0].s.n : 0;
  let rank = 0; let last = null;
  known.forEach((x, i) => {
    if (x.s.n !== last) { rank = i + 1; last = x.s.n; }
    out.set(String(x.size), { rank, of: known.length, n: x.s.n, estimated: x.s.estimated, share: top > 0 ? x.s.n / top : 0 });
  });
  return out;
}
// "Suggested pairs: 10% of a size's market sales in 30 days, up to 10 a size" — the rule in words.
export function buyRuleSentence(c) {
  const k = cleanCriteria(c);
  if (!(k.buySharePct > 0)) return 'No number of pairs is suggested (switched off).';
  return `Suggested pairs = ${k.buySharePct}% of that size’s market sales in 30 days${k.maxPairsSize > 0 ? `, at most ${k.maxPairsSize} a size` : ''}, less the pairs we already have (Shopify, in transit, bought) — only for a size that is a Buy.`;
}
/**
 * How many pairs of one size to buy. Only a BUY gets a number: a Watch or a Pass is 0 — the
 * call already said not to. For a Buy it is the owner's share of that size's market sales in
 * 30 days, never more than the cap, and at least 1 while the size sold at all.
 * Pairs already held or bought (`held`) come off that number: 'covered' = a Buy we already
 * have enough of (0).
 * → { qty, state }   state: 'off' (no share set) · 'nocall' · 'notbuy' · 'unknown' (sales not
 *   read: qty null, never a guess) · 'nosales' (a Buy that did not sell in 30 days: 0) · 'ok'
 *   `capped` = the cap is what set the number.
 */
export function suggestQty(call, market, criteria, held) {
  const c = cleanCriteria(criteria);
  if (!(c.buySharePct > 0)) return { qty: null, state: 'off' };
  if (!call) return { qty: null, state: 'nocall' };
  if (call !== 'buy') return { qty: 0, state: 'notbuy' };
  const s = sales30(market);
  if (!s) return { qty: null, state: 'unknown' };
  if (s.n <= 0) return { qty: 0, state: 'nosales' };
  const raw = Math.max(1, Math.floor((s.n * c.buySharePct) / 100));
  const capped = c.maxPairsSize > 0 && raw > c.maxPairsSize;
  const target = capped ? c.maxPairsSize : raw;
  // `held` (owner, 2026-12-10): pairs of this size we already have or have bought — Shopify's
  // stock + in transit + on order. They come OFF the target, so the cap is the most to HOLD of
  // a size, not the most to add each time. undefined = nobody looked (the number is the
  // target, as before) · null = it was looked for and could not be read: no number, never a guess.
  if (held === undefined) return { qty: target, state: 'ok', capped, sales: s.n, target };
  if (held === null) return { qty: null, state: 'unknown', why: 'stock', target };
  const have = Math.max(0, Math.floor(Number(held) || 0));
  const qty = Math.max(0, target - have);
  return { qty, state: qty > 0 ? 'ok' : 'covered', capped, sales: s.n, target, held: have };
}
/** Pairs of one size already held or bought: Shopify + in transit + on order. null = unreadable. */
export function heldOf(own) {
  if (!own) return undefined;                     // the server did not look
  if (!own.shop || !own.inc) return null;         // looked, and one half could not be read
  return (Number(own.shop.qty) || 0) + (Number(own.inc.transit) || 0) + (Number(own.inc.ordered) || 0);
}

export const LIQUIDITY = [
  { key: 'daily', label: 'Daily', hint: 'Sells daily — fast turnaround, low holding risk.' },
  { key: 'weekly', label: 'Weekly', hint: 'Sells weekly — moderate turnaround. Don’t overstock.' },
  { key: 'monthly', label: 'Monthly', hint: 'Sells monthly — slow mover. High holding risk, ties up capital.' },
];

// Blank fields are 0, not NaN: the whole form is optional except the shelf price, and
// a single empty box must never turn every number downstream into "$NaN".
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * The register total, discount by discount. The ORDER is the point — the three
 * percentages compound (each one comes off what's left, not off the shelf price), a
 * flat coupon lands after them, and only then does tax apply.
 *
 * Two quirks carried over from the source deliberately:
 *  1. **Cashback is netted off the total but calculated PRE-tax** (`afterCoupon × %`).
 *     A real card pays it on the amount actually charged, tax included, so this runs
 *     a few cents light on a big ticket. Faithful to the tool the floor already uses.
 *  2. **`totalSaved` is savings off the shelf price only** — it counts the discounts,
 *     the coupon and the cashback, and ignores tax/tip/shipping. It answers "how much
 *     did I knock off the sticker", not "shelf minus what I paid".
 */
export function calcCostBreakdown(inputs = {}) {
  const shelf = num(inputs.shelfPrice);
  const storePct = num(inputs.storePct);
  const promoPct = num(inputs.promoPct);
  const giftPct = num(inputs.giftPct);
  const couponAmt = num(inputs.couponAmt);
  const cashbackPct = num(inputs.cashbackPct);
  const taxPct = num(inputs.taxPct);
  const tip = num(inputs.tipAmt);
  const shipping = num(inputs.shippingAmt);

  const afterStore = shelf * (1 - storePct / 100);
  const storeSaved = shelf - afterStore;

  const afterPromo = afterStore * (1 - promoPct / 100);
  const promoSaved = afterStore - afterPromo;

  const afterGift = afterPromo * (1 - giftPct / 100);
  const giftSaved = afterPromo - afterGift;

  // A $50 coupon on a $30 balance takes it to zero, not to −$20.
  const couponSaved = Math.min(couponAmt, afterGift);
  const afterCoupon = afterGift - couponSaved;

  const cashback = afterCoupon * (cashbackPct / 100);
  const tax = afterCoupon * (taxPct / 100);
  const finalCost = afterCoupon + tax + tip + shipping - cashback;
  const totalSaved = shelf - afterCoupon + cashback;

  return {
    shelf,
    afterStore, storeSaved,
    afterPromo, promoSaved,
    afterGift, giftSaved,
    couponSaved, afterCoupon,
    cashback, tax, tip, shipping,
    finalCost, totalSaved,
  };
}

/**
 * What one platform actually pays and what's left after cost.
 * `feePct` is a percent (9.9), not a fraction.
 */
export function calcPayout(platform, salePrice, finalCost, feePct, markupPct = 0) {
  const sale = num(salePrice);
  const cost = num(finalCost);
  const pct = num(feePct);
  // Listing ABOVE the market: "the ask is $130, I'll list at +10%". The markup is a
  // percentage OF the sale price, and everything downstream is computed on the price
  // you'd actually be paid at — fees included, because a platform takes its cut of the
  // real sale, not of the ask you started from.
  const markup = num(markupPct);
  const markupAmount = sale * (markup / 100);
  const listedPrice = sale + markupAmount;
  const feeAmount = listedPrice * (pct / 100);
  const payout = listedPrice - feeAmount;
  const profit = payout - cost;
  return {
    platform,
    label: PLATFORMS.find((p) => p.key === platform)?.label || platform,
    salePrice: sale,
    markupPct: markup,
    markupAmount,
    // What the pair is actually sold at. Equals salePrice when there's no markup, which
    // is why every existing caller keeps its old numbers exactly.
    listedPrice,
    feePct: pct,
    feeAmount,
    payout,
    profit,
    // ROI is meaningless against a zero cost — a free pair isn't an infinite return,
    // it's an unanswered question. Left at 0 so the verdict falls through to Need data.
    roi: cost > 0 ? (profit / cost) * 100 : 0,
    // Margin is profit over the SALE price (not cost) — that's what the risk bands read.
    // The LISTED price, not the ask: with a markup, that's the number the pair sells at.
    margin: listedPrice > 0 ? (profit / listedPrice) * 100 : 0,
  };
}

// The platform to actually sell on: most profit wins. Only priced platforms count —
// an untouched sale-price box is "no opinion", not "$0 payout".
export function bestPayout(payouts) {
  const live = (payouts || []).filter((p) => p && p.salePrice > 0 && p.payout > 0);
  if (!live.length) return null;
  return live.reduce((best, p) => (p.profit > best.profit ? p : best));
}

// How exposed you are if the price moves before it sells. Margin carries the answer,
// liquidity shifts the bands: the same 15% margin is fine on a pair that sells daily
// and uncomfortable on one that moves monthly.
export function riskLevel(margin, liquidity) {
  if (liquidity === 'monthly') return margin >= 20 ? 'medium' : 'high';
  if (liquidity === 'weekly') {
    if (margin >= 20) return 'low';
    return margin >= 10 ? 'medium' : 'high';
  }
  if (margin >= 20) return 'low';
  if (margin >= 10) return 'medium';
  return margin >= 0 ? 'high' : 'loss';
}

/**
 * The purchasing criteria applied to a pair's NUMBERS — profit a pair and ROI — plus, when
 * `opts` carries the `market` key, that size's market sales. The core of `dealVerdict`, on its
 * own so a call can also be judged from numbers already stored (a buying line's `profit` /
 * `roi`), which are the server's and include everything the server counted in the cost.
 */
export function judgeNumbers({ profit, roi }, criteria, opts = {}) {
  const c = cleanCriteria(criteria);
  const best = { profit: Number(profit) || 0, roi: Number(roi) || 0 };
  // The MONEY criteria that are switched on (0 = off, for each). All met → buy, some → watch,
  // none → pass. With both off the only money question left is "does it make a profit at all".
  const roiOn = c.minRoi > 0;
  const profitOn = c.minProfit > 0;
  const roiPass = best.roi >= c.minRoi;
  const profitPass = best.profit >= c.minProfit;
  const checks = [
    ...(roiOn ? [{ key: 'roi', label: 'ROI', pass: roiPass, have: `${best.roi.toFixed(1)}%`, need: `${c.minRoi}%` }] : []),
    ...(profitOn ? [{ key: 'profit', label: 'Profit a pair', pass: profitPass, have: `$${best.profit.toFixed(2)}`, need: `$${c.minProfit}` }] : []),
  ];
  // Both switched off: the money rule left is "makes a profit" — a check like any other, so a
  // losing pair never shows Pass with every listed check ticked.
  if (!checks.length) checks.push({ key: 'profit', label: 'Makes a profit', pass: best.profit > 0, have: `$${best.profit.toFixed(2)}`, need: 'more than $0' });
  const met = checks.filter((k) => k.pass).length;
  let call = met === checks.length ? 'buy' : met > 0 ? 'watch' : 'pass';
  const salesOn = c.minSalesMonth > 0 && Object.prototype.hasOwnProperty.call(opts, 'market');
  let salesNote = '';
  if (salesOn) {
    const m = opts.market;
    const known = !!m && Number.isFinite(Number(m.sold_30d));
    const sold = known ? Number(m.sold_30d) : null;
    // `capped` = Alias returned its maximum and all of it is inside 30 days: "200+".
    const pass = known ? (sold >= c.minSalesMonth || !!m.capped) : null;
    checks.push({ key: 'sales', label: 'Market sales, 30 days', pass, have: known ? `${sold}${m.capped ? '+' : ''} sold` : 'not read', need: `${c.minSalesMonth}+` });
    if (pass !== true && call === 'buy') {
      call = 'watch';
      salesNote = pass === false
        ? ` But it sold only ${sold} time${sold === 1 ? '' : 's'} on the market in 30 days — the rule is ${c.minSalesMonth}+.`
        : ' But its market sales could not be read, so it is not a green light yet.';
    } else if (pass === false) salesNote = ` It also sold only ${sold} time${sold === 1 ? '' : 's'} on the market in 30 days.`;
  }

  return { call, checks, salesNote, roiOn, roiPass, criteria: c };
}

/**
 * The buy call. Returns null until there's both a cost and at least one priced
 * platform — an empty form should say nothing rather than advise "Pass" on no data.
 *
 * `opts.criteria` = the purchasing criteria (defaults above). `opts.market` = the size's market
 * sales summary (api/_lib/marketSales.js): pass it — even as null, "we tried and couldn't read
 * it" — and the sales criterion is judged; leave the key out and it is not (batch analysis,
 * which prices hundreds of rows without reading each one's sales).
 *
 * BUY (the green light) = every criterion met. Money first, as it always was: profit and ROI
 * both met is a buy, one of them a WATCH, neither a PASS. Then the market: a pair that makes
 * the money but does not sell often enough — or whose sales could not be read — is a WATCH,
 * never a buy. `checks[]` says which criterion passed, failed or is unknown, with the numbers.
 */
export function dealVerdict(payouts, finalCost, liquidity = '', opts = {}) {
  const best = bestPayout(payouts);
  if (!best || num(finalCost) <= 0) return null;
  const c = cleanCriteria(opts.criteria);

  const { call, checks, salesNote, roiOn, roiPass } = judgeNumbers({ profit: best.profit, roi: best.roi }, c, opts);

  let note;
  if (best.profit <= 0) note = `Not profitable at these prices — you'd lose $${Math.abs(best.profit).toFixed(2)} a pair.`;
  else if (best.roi >= 30 && roiPass) note = `Strong deal — ${best.roi.toFixed(1)}% ROI via ${best.label}.`;
  else if (roiOn ? roiPass : best.roi >= BUY_MIN_ROI) note = `Good deal — a solid ${best.roi.toFixed(1)}% ROI via ${best.label}.`;
  else if (best.roi >= 5) note = `Marginal — ${best.roi.toFixed(1)}% ROI via ${best.label}. Thin, and fees eat thin.`;
  else note = `Risky — only ${best.roi.toFixed(1)}% ROI. A small price drop erases it.`;
  note += salesNote;

  const liq = LIQUIDITY.find((l) => l.key === liquidity);
  if (liq) note += ` ${liq.hint}`;

  // Spread only means something with two real quotes: "$120 better on Alias" is a
  // lie when the StockX box is simply empty.
  const priced = (payouts || []).filter((p) => p && p.salePrice > 0 && p.payout > 0);
  const spread = priced.length > 1
    ? Math.max(...priced.map((p) => p.profit)) - Math.min(...priced.map((p) => p.profit))
    : null;

  return { call, best, risk: riskLevel(best.margin, liquidity), spread, note, checks, criteria: c };
}

/**
 * Where each SIZE sells best. Takes the lowest ask on each platform, runs it through
 * the SAME payout maths as the one-pair view (fee cut of the ask, no markup) against
 * ONE final cost, and picks the platform that leaves more money.
 *
 * `quotes` is `[{ size, alias, stockx, stockxInexact, cost? }]` with the asks as numbers or
 * null. A platform with no ask for a size is left out of that size's comparison rather
 * than read as $0 — "StockX has no ask" is not "StockX pays nothing". With a single
 * priced platform it still wins, but `edge` stays null: there's nothing to beat.
 *
 * The ranking is by PAYOUT, which with one cost across every size is the same order as
 * profit — so the table can rank before a shelf price is typed, and profit/ROI just
 * appear once there's a cost to subtract.
 */
export function platformBySize(quotes, finalCost, feePct = {}) {
  return (quotes || []).map((q) => {
    // A size can carry its OWN cost (the PH grid: what those pairs actually landed at);
    // otherwise the one final cost applies (the calculator: one pair, any size).
    const cost = q.cost != null && q.cost !== '' ? num(q.cost) : num(finalCost);
    const per = {};
    for (const { key } of PLATFORMS) {
      const ask = Number(q[key]);
      per[key] = ask > 0 ? calcPayout(key, ask, cost, feePct[key] ?? DEFAULT_FEE_PCT[key]) : null;
    }
    const priced = PLATFORMS.map((p) => per[p.key]).filter(Boolean);
    let best = null;
    let edge = null;
    if (priced.length) {
      const top = priced.reduce((a, b) => (b.payout > a.payout ? b : a));
      edge = priced.length > 1 ? top.payout - Math.min(...priced.map((p) => p.payout)) : null;
      // Within a cent is a tie — naming a winner over rounding would be a coin toss.
      best = edge != null && edge < 0.005 ? 'tie' : top.platform;
    }
    return { size: q.size, cost, ...per, best, edge, stockxInexact: !!q.stockxInexact, aliasBasis: q.aliasBasis || null };
  });
}

// ---- Payout at receiving (docs/context/inbound-payout.md) -------------------------------
// A received pair, judged against the market of the day it arrived. `snap` is its row in
// item_payout_snapshots (PH's Alias listing price + the StockX lowest ask); `cost` is what
// the pair cost us NOW — so a cost filled in later grades the pair with nothing re-run.
// Same maths as everywhere else: platformBySize for the payouts (fee off the price, no
// markup), judgeNumbers for the call (the money half of the purchasing criteria).
//
// → { state:'pending' }                      not priced yet (or being retried)
//   { state:'unpriced' }                     never priced and never will be: the worker only
//                                            takes pairs received in the last 48 hours, so a
//                                            pair from before this existed (or with no style
//                                            code / size) must not read "pricing…" for ever
//   { state:'failed' }                       the price lookup gave up — NOT "no market"
//   { state:'noask',  row }                  priced, and no ask on either platform
//   { state:'nocost', row, top, payout }     priced, but the pair has no cost: payout only
//   { state:'graded', row, top, payout, cost, profit, roi, call }   call = buy|watch|pass
// A $0 cost counts as no cost — a free pair is rarer than a missing figure (costs.md).
export const PAYOUT_SNAPSHOT_WINDOW_HOURS = 48;

// A pair from BEFORE arrival pricing existed has no snapshot — but it does carry the Alias
// price PH set for it (items.global_indicator, the same number the snapshot's Alias side
// records: 4,998 of 4,999 costed pairs on hand had one on 2026-12-07). That is enough to
// rate the purchase on Alias alone, and it is said to be exactly that: `fromGi` marks it, so
// a screen never presents it as a two-platform record of the arrival day (PH may have
// re-priced the pair since, and StockX was never recorded).
//
// ONLY for a pair the arrival worker will never reach (older than its window + an hour).
// Receiving sets the Alias price at commit, so without this a pair scanned a minute ago
// would read "at PH's price" and then flip to "when it arrived" when its real record lands.
export function giSnapshot(item, now = Date.now()) {
  const gi = num(item?.global_indicator);
  const t = item?.created_at ? new Date(item.created_at).getTime() : NaN;
  if (!Number.isFinite(t) || now - t <= (PAYOUT_SNAPSHOT_WINDOW_HOURS + 1) * 3600_000) return null;
  return gi > 0 ? { status: 'priced', alias_price: gi, alias_basis: item.gi_basis || null, stockx_ask: null, stockx_inexact: false, priced_at: null, fromGi: true } : null;
}
export function purchaseGrade(snap, cost, { fees = DEFAULT_FEE_PCT, criteria = null, receivedAt = null, now = Date.now() } = {}) {
  // No row yet, or one still being retried: "checking" only while the worker can still
  // reach the pair. An hour past its window, so a pair it is about to take still reads as
  // being checked — and a retry stranded at the window's edge does not read so for ever.
  if (!snap || snap.status === 'retry') {
    const t = receivedAt ? new Date(receivedAt).getTime() : NaN;
    return Number.isFinite(t) && now - t > (PAYOUT_SNAPSHOT_WINDOW_HOURS + 1) * 3600_000 ? { state: 'unpriced' } : { state: 'pending' };
  }
  if (snap.status === 'failed') return { state: 'failed' };
  const c = num(cost);
  const [row] = platformBySize([{
    size: '', alias: num(snap.alias_price) || null, stockx: num(snap.stockx_ask) || null,
    cost: c > 0 ? c : 0, aliasBasis: snap.alias_basis || null, stockxInexact: !!snap.stockx_inexact,
  }], 0, fees);
  const top = row.best === 'tie' ? row.alias : row.best ? row[row.best] : null;
  if (!top) return { state: 'noask', row };
  if (!(c > 0)) return { state: 'nocost', row, top, payout: top.payout };
  const { call } = judgeNumbers({ profit: top.profit, roi: top.roi }, criteria);
  return { state: 'graded', row, top, payout: top.payout, cost: c, profit: top.profit, roi: top.roi, call };
}

// A whole batch: `items` = [{ id, cost }], `snapshots` = the batch's snapshot rows.
// Totals are over what can honestly be totalled: payout over every pair with an ask, cost
// and profit over GRADED pairs only (a pair with no cost adds nothing to either, and is
// counted in `nocost` so the page can say how much of the batch the profit leaves out).
export function batchPayoutSummary(items, snapshots, opts = {}) {
  const byItem = new Map((snapshots || []).map((s) => [String(s.item_id), s]));
  const out = { pairs: 0, pending: 0, unpriced: 0, failed: 0, noask: 0, nocost: 0, graded: 0, buy: 0, watch: 0, pass: 0, payout: 0, cost: 0, profit: 0, grades: new Map() };
  out.fromGi = 0;
  for (const it of items || []) {
    const own = byItem.get(String(it.id));
    const snap = own || (opts.giFallback ? giSnapshot(it) : null);
    if (!own && snap) out.fromGi += 1;
    const g = purchaseGrade(snap, it.cost, { ...opts, receivedAt: it.created_at });
    out.grades.set(String(it.id), g);
    out.pairs += 1;
    out[g.state] += 1;
    if (g.payout != null) out.payout += g.payout;
    if (g.state === 'graded') { out.cost += g.cost; out.profit += g.profit; out[g.call] += 1; }
  }
  out.roi = out.cost > 0 ? (out.profit / out.cost) * 100 : null;
  return out;
}

// One line's answer for the New Inventory chip: which platform these pairs should go to,
// and what a pair makes there. Built on platformBySize so the chip, the "Where to sell"
// table under the row and the Platform Profit report can never disagree about a size.
//
// `sizes`: [{ size, qty, cost }] — cost is what THOSE pairs landed at (null = not costed;
//   $0 is treated as not costed too, the same as Platform Profit: a free pair is rarer
//   than a missing figure, and "+$180" off a blank cost is a confident wrong number).
// `quoteFor(size)` → { alias, stockx, stockxInexact } or undefined when nobody priced it.
// `goatOnly`: the pair can only go to Alias, so StockX is left out of the comparison.
//
// Only COSTED sizes are compared (owner's call, 2026-10-01): without a cost there is no
// profit to show, and pricing it would spend the StockX quota on a number nobody uses.
//
// → { state: 'nocost' }                         no size of this line has a cost
//   { state: 'unpriced' }                       nothing remembered for any costed size
//   { state: 'noask', priced, total }           priced, and no ask on either platform
//   { state: 'ok', best: 'alias'|'stockx'|'tie'|'mixed', split: { alias, stockx, tie },
//     profitEach, costedPairs, pairs, payoutEach, priced, total, rows }
//   profitEach is the average over COSTED pairs at each size's best platform (null when
//   none is costed — then payoutEach is the honest number: what a pair would pay out).
export function platformChipSummary(sizes, quoteFor, { goatOnly = false, fees = DEFAULT_FEE_PCT } = {}) {
  const named = (sizes || []).filter((s) => String(s.size ?? '').trim());
  const list = named.filter((s) => Number(s.cost) > 0);
  if (!list.length) return { state: 'nocost', total: named.length };
  const total = list.length;
  const quoted = list.map((s) => ({ s, q: quoteFor(String(s.size)) })).filter((x) => x.q);
  if (!quoted.length) return { state: 'unpriced', total };
  const rows = platformBySize(quoted.map(({ s, q }) => ({
    size: String(s.size), alias: q.alias, stockx: goatOnly ? null : q.stockx,
    stockxInexact: !!q.stockxInexact, cost: Number(s.cost),
  })), 0, fees);
  const split = { alias: 0, stockx: 0, tie: 0 };
  let pairs = 0; let costedPairs = 0; let profitSum = 0; let payoutSum = 0;
  rows.forEach((r, i) => {
    if (!r.best) return;
    const s = quoted[i].s;
    const qty = Math.max(1, Number(s.qty) || 1);
    split[r.best] += qty;
    const win = r.best === 'tie' ? (r.alias || r.stockx) : r[r.best];
    pairs += qty; payoutSum += win.payout * qty;
    costedPairs += qty; profitSum += win.profit * qty;
  });
  if (!pairs) return { state: 'noask', priced: quoted.length, total };
  const winners = ['alias', 'stockx'].filter((k) => split[k] > 0);
  const best = winners.length === 2 ? 'mixed' : winners[0] || 'tie';
  return {
    state: 'ok', best, split, pairs, costedPairs,
    profitEach: costedPairs ? profitSum / costedPairs : null,
    payoutEach: payoutSum / pairs,
    priced: quoted.length, total, rows,
  };
}
