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
export const DEFAULT_CRITERIA = { minRoi: BUY_MIN_ROI, minProfit: BUY_MIN_PROFIT, minSalesMonth: 3 };
export const CRITERIA_LIMITS = { minRoi: [0, 500], minProfit: [0, 1000], minSalesMonth: [0, 200] };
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
  const label = { minRoi: 'Minimum ROI', minProfit: 'Minimum profit a pair', minSalesMonth: 'Minimum market sales a month' };
  const out = [];
  for (const [k, [lo, hi]] of Object.entries(CRITERIA_LIMITS)) {
    const n = Number(r[k]);
    // A number, or a string that is one — never an array, a blank or a boolean that merely coerces.
    const typed = typeof r[k] === 'number' || (typeof r[k] === 'string' && r[k].trim() !== '');
    if (!typed || !Number.isFinite(n)) out.push(`${label[k]} needs a number (0 switches it off).`);
    else if (n < lo || n > hi) out.push(`${label[k]} must be between ${lo} and ${hi}.`);
    else if (k === 'minSalesMonth' && !Number.isInteger(n)) out.push(`${label[k]} must be a whole number.`);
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
