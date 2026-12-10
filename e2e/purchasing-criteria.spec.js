// Purchasing criteria (T-1427, Alex 2026-12) — docs/context/payout-calculator.md "Purchasing criteria".
// What this pins:
//   · the rule: a Buy (the green light) needs EVERY criterion — minimum ROI, minimum profit a pair,
//     and minimum MARKET sales of that size in 30 days (Alias/GOAT). Money met but sales short, or
//     sales unreadable, is a Watch; the checks say which criterion passed, failed or is unknown;
//   · the criteria are settings: cleaned, refused when out of range, read by everyone who uses the
//     calculator, changed by an admin only;
//   · market sales: 30 / 7 day counts and the weekly + monthly averages, honest when Alias's 200-sale
//     maximum is hit;
//   · a buying-request line is judged by the same rule when it carries its sales snapshot;
//   · the calculator: the market-sales strip, the per-criterion checks, the admin's "Change criteria".
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { loadEnv, loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import {
  dealVerdict, judgeNumbers, calcPayout, DEFAULT_FEE_PCT, DEFAULT_CRITERIA, cleanCriteria, criteriaProblems, criteriaSentence, criteriaRule, sales30, sales30Text, rankBySpeed, suggestQty, buyRuleSentence,
} from '../src/lib/payout.js';
import { summarizeSales } from '../api/_lib/marketSales.js';
import { incomingBySize } from '../src/lib/notHere.js';
import { repriceLine } from '../api/_lib/buycart.js';
import { analyseRow } from '../src/lib/batch.js';
import { lineCall } from '../src/components/BuyCartAdd.jsx';

loadEnv();
const DAY = 86_400_000;
// $100 cost, $150 on Alias at 9.9% → $135.15 payout, $35.15 profit, 35.2% ROI: clears the money.
const GOOD = [calcPayout('alias', 150, 100, DEFAULT_FEE_PCT.alias)];
const sold = (n, extra = {}) => ({ sold_30d: n, sold_7d: 0, capped: false, ...extra });
const checks = (v) => Object.fromEntries(v.checks.map((c) => [c.key, c.pass]));

test.describe('Purchasing criteria — the rule (pure)', () => {
  test('the defaults are Alex’s example plus the $15 floor', () => {
    expect(DEFAULT_CRITERIA).toEqual({ minRoi: 15, minProfit: 15, minSalesMonth: 3, buySharePct: 10, maxPairsSize: 10 });
    expect(criteriaSentence()).toBe('3+ market sales a month · 15% ROI · $15 profit a pair');
    expect(criteriaSentence({ minRoi: 20, minProfit: 0, minSalesMonth: 1 })).toBe('1+ market sale a month · 20% ROI');
    expect(criteriaSentence({ minRoi: 12.5, minProfit: 10, minSalesMonth: 0 })).toBe('12.5% ROI · $10 profit a pair');
    // 0 switches ANY criterion off — it leaves the sentence, the checks and the call
    expect(criteriaSentence({ minRoi: 0, minProfit: 15, minSalesMonth: 0 })).toBe('$15 profit a pair');
    // with both money criteria off, "makes a profit" is still the rule — and it is SAID
    expect(criteriaSentence({ minRoi: 0, minProfit: 0, minSalesMonth: 3 })).toBe('3+ market sales a month · makes a profit');
    expect(criteriaSentence({ minRoi: 0, minProfit: 0, minSalesMonth: 0 })).toBe('makes a profit');
    expect(criteriaRule({ minRoi: 0, minProfit: 0, minSalesMonth: 3 })).toContain('3+ market sales a month · makes a profit.');
    // the advisor is told only the criteria that are on
    expect(criteriaRule(DEFAULT_CRITERIA)).toContain('sold fewer than 3, or whose sales could not be read, is a WATCH');
    const noSales = criteriaRule({ minRoi: 40, minProfit: 0, minSalesMonth: 0 });
    expect(noSales).toContain('40% ROI.'); expect(noSales).toContain('Market sales are NOT a criterion right now'); expect(noSales).not.toContain('could not be read');
  });

  test('green light = money AND market sales; short or unreadable sales is a Watch, never a Buy', () => {
    // sells 3+ a month and clears the money → Buy
    let v = dealVerdict(GOOD, 100, '', { market: sold(3) });
    expect(v.call).toBe('buy'); expect(checks(v)).toEqual({ roi: true, profit: true, sales: true });
    expect(v.checks.find((c) => c.key === 'sales')).toMatchObject({ have: '3 sold', need: '3+' });
    // the same money, 2 sales in 30 days → Watch, and the note says why
    v = dealVerdict(GOOD, 100, '', { market: sold(2) });
    expect(v.call).toBe('watch'); expect(checks(v).sales).toBe(false);
    expect(v.note).toContain('sold only 2 times on the market in 30 days — the rule is 3+');
    expect(dealVerdict(GOOD, 100, '', { market: sold(1) }).note).toContain('sold only 1 time on');
    expect(dealVerdict(GOOD, 100, '', { market: sold(0) }).call).toBe('watch');
    // sales that could not be read (null) → unknown → Watch: not a green light yet
    v = dealVerdict(GOOD, 100, '', { market: null });
    expect(v.call).toBe('watch'); expect(checks(v).sales).toBeNull();
    expect(v.checks.find((c) => c.key === 'sales').have).toBe('not read');
    expect(v.note).toContain('market sales could not be read');
    // Alias's maximum came back inside 30 days ("200+") → passes whatever the count field says
    expect(dealVerdict(GOOD, 100, '', { market: sold(200, { capped: true }) }).checks.find((c) => c.key === 'sales')).toMatchObject({ pass: true, have: '200+ sold' });
    // the market key left out altogether (batch analysis) → the sales criterion is not judged
    v = dealVerdict(GOOD, 100, '');
    expect(v.call).toBe('buy'); expect(Object.keys(checks(v))).toEqual(['roi', 'profit']);
    expect(v.criteria).toEqual(DEFAULT_CRITERIA);
  });

  test('plenty of sales never rescues bad money; the money half is what it always was', () => {
    // $500 cost, $600 sale → $40.60 profit (clears $15) but 8.1% ROI → Watch, with or without sales
    const thin = [calcPayout('alias', 600, 500, DEFAULT_FEE_PCT.alias)];
    expect(dealVerdict(thin, 500, '').call).toBe('watch');
    expect(dealVerdict(thin, 500, '', { market: sold(50) }).call).toBe('watch');
    expect(checks(dealVerdict(thin, 500, '', { market: sold(50) }))).toEqual({ roi: false, profit: true, sales: true });
    // neither → Pass, and slow sales are mentioned but don't change it
    const bad = [calcPayout('alias', 105, 100, DEFAULT_FEE_PCT.alias)];
    expect(dealVerdict(bad, 100, '', { market: sold(50) }).call).toBe('pass');
    const slowBad = dealVerdict([calcPayout('alias', 600, 500, DEFAULT_FEE_PCT.alias)], 500, '', { market: sold(1) });
    expect(slowBad.call).toBe('watch'); expect(slowBad.note).toContain('It also sold only 1 time');
    // nothing to judge → no call at all
    expect(dealVerdict([], 100, '', { market: sold(9) })).toBeNull();
    expect(dealVerdict(GOOD, 0, '', { market: sold(9) })).toBeNull();
  });

  test('the criteria are the admin’s: raise the ROI, drop the profit floor, switch sales off', () => {
    // 35.2% ROI fails a 40% rule
    expect(dealVerdict(GOOD, 100, '', { criteria: { minRoi: 40, minProfit: 15, minSalesMonth: 3 }, market: sold(9) }).call).toBe('watch');
    // Alex's example exactly — 3 a month + 15% ROI, no profit floor: a $6 profit at 15%+ is a Buy
    const small = [calcPayout('alias', 52, 40, DEFAULT_FEE_PCT.alias)];              // $46.85 payout, $6.85, 17.1%
    expect(dealVerdict(small, 40, '', { market: sold(5) }).call).toBe('watch');      // default: under the $15 floor
    const exact = dealVerdict(small, 40, '', { criteria: { minRoi: 15, minProfit: 0, minSalesMonth: 3 }, market: sold(5) });
    expect(exact.call).toBe('buy'); expect(Object.keys(checks(exact))).toEqual(['roi', 'sales']);
    // with no profit floor, missing the ROI is a Pass (there is no second money criterion to half-meet)
    expect(dealVerdict([calcPayout('alias', 600, 500, DEFAULT_FEE_PCT.alias)], 500, '', { criteria: { minRoi: 15, minProfit: 0, minSalesMonth: 0 } }).call).toBe('pass');
    // sales switched off: unreadable sales no longer hold a Buy back, and there is no sales check
    const off = dealVerdict(GOOD, 100, '', { criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 }, market: null });
    expect(off.call).toBe('buy'); expect(Object.keys(checks(off))).toEqual(['roi', 'profit']);
    // each criterion as the ONLY one switched on
    const eight = [calcPayout('alias', 120, 100, DEFAULT_FEE_PCT.alias)];                 // $8.12 profit, 8.1% ROI
    const onlyProfit = dealVerdict(eight, 100, '', { criteria: { minRoi: 0, minProfit: 15, minSalesMonth: 0 } });
    expect(onlyProfit.call).toBe('pass'); expect(Object.keys(checks(onlyProfit))).toEqual(['profit']);          // a switched-off ROI does not half-pass it
    const lossy = [calcPayout('alias', 100, 100, DEFAULT_FEE_PCT.alias)];                 // −$9.90
    const onlySales = dealVerdict(lossy, 100, '', { criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 3 }, market: sold(5) });
    expect(onlySales.call).toBe('pass'); expect(checks(onlySales)).toEqual({ profit: false, sales: true });       // sells, but loses money — a Pass, and the failed check is listed
    expect(onlySales.checks[0]).toMatchObject({ label: 'Makes a profit', have: '$-9.90', need: 'more than $0' });
    const even = dealVerdict([calcPayout('alias', 111, 100, DEFAULT_FEE_PCT.alias)], 100, '', { criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 3 }, market: sold(5) });
    expect(even.best.profit).toBeCloseTo(0.01, 2); expect(even.call).toBe('buy');
    expect(dealVerdict(eight, 100, '', { criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 3 }, market: sold(5) }).call).toBe('buy');
    expect(dealVerdict(eight, 100, '', { criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 3 }, market: sold(1) }).call).toBe('watch');
    const nothingOn = dealVerdict(eight, 100, '', { criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 0 }, market: null });
    expect(nothingOn.call).toBe('buy'); expect(checks(nothingOn)).toEqual({ profit: true });
    expect(dealVerdict(lossy, 100, '', { criteria: { minRoi: 0, minProfit: 0, minSalesMonth: 0 } }).call).toBe('pass');
    // a higher bar on sales
    expect(dealVerdict(GOOD, 100, '', { criteria: { ...DEFAULT_CRITERIA, minSalesMonth: 10 }, market: sold(9) }).call).toBe('watch');
  });

  test('settings: cleaned on the way in, refused when wrong', () => {
    expect(cleanCriteria(null)).toEqual(DEFAULT_CRITERIA);
    expect(cleanCriteria('x')).toEqual(DEFAULT_CRITERIA);
    expect(cleanCriteria({ minRoi: '22.456', minProfit: '', minSalesMonth: 4.6, junk: 1 })).toEqual({ minRoi: 22.46, minProfit: 15, minSalesMonth: 5, buySharePct: 10, maxPairsSize: 10 });
    expect(cleanCriteria({ minRoi: -5, minProfit: 99999, minSalesMonth: 'abc' })).toEqual({ minRoi: 0, minProfit: 1000, minSalesMonth: 3, buySharePct: 10, maxPairsSize: 10 });
    expect(cleanCriteria({ minRoi: 0, minProfit: 0, minSalesMonth: 0 })).toMatchObject({ minRoi: 0, minProfit: 0, minSalesMonth: 0 });   // 0 is a value, not "missing"
    expect(criteriaProblems(DEFAULT_CRITERIA)).toEqual([]);
    expect(criteriaProblems({ minRoi: 0, minProfit: 0, minSalesMonth: 0 })).toEqual([]);
    expect(criteriaProblems(null)).toEqual(['The criteria are missing.']);
    expect(criteriaProblems([])).toEqual(['The criteria are missing.']);
    expect(criteriaProblems({ minRoi: 15 })).toEqual(['Minimum profit a pair needs a number (0 switches it off).', 'Minimum market sales a month needs a number (0 switches it off).']);
    expect(criteriaProblems({ minRoi: 'x', minProfit: -1, minSalesMonth: 2.5 })).toEqual([
      'Minimum ROI needs a number (0 switches it off).', 'Minimum profit a pair must be between 0 and 1000.', 'Minimum market sales a month must be a whole number.']);
    expect(criteriaProblems({ minRoi: 501, minProfit: true, minSalesMonth: 201 })).toHaveLength(3);
    // things that merely COERCE to a number are not numbers
    expect(criteriaProblems({ minRoi: [], minSalesMonth: ' ', minProfit: [15] })).toHaveLength(3);
    // The two "how many pairs" settings came later: a form without them is still fine, a wrong one is not.
    expect(criteriaProblems({ minRoi: 15, minProfit: 15, minSalesMonth: 3, buySharePct: 101, maxPairsSize: 2.5 })).toEqual([
      'Share of market sales to buy must be between 0 and 100.', 'Most pairs a size must be a whole number.']);
    expect(cleanCriteria({ minRoi: 20 })).toMatchObject({ minRoi: 20, buySharePct: 10, maxPairsSize: 10 });
    expect(criteriaProblems({ minRoi: '15', minProfit: '0', minSalesMonth: '3' })).toEqual([]);
  });
});

test.describe('Purchasing criteria — market sales (pure)', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const at = (d) => new Date(now - d * DAY).toISOString();
  const sales = (days) => days.map((d) => ({ at: at(d), price: 100 }));

  test('weekly and monthly averages over 90 days when the list reaches that far', () => {
    // 4 in the last week, 9 in 30 days, 18 in 90 days, 2 older
    const s = summarizeSales(sales([1, 2, 3, 6, 10, 14, 20, 25, 29, 35, 40, 45, 50, 60, 70, 75, 80, 89, 95, 120]), { now });
    expect(s).toMatchObject({ sold_7d: 4, sold_30d: 9, sold_90d: 18, capped: false, avg_days: 90, per_week: 1.4, per_month: 6 });
    // nothing sold: zeros, not blanks — "no sales" is an answer
    expect(summarizeSales([], { now })).toMatchObject({ sold_30d: 0, sold_90d: 0, per_week: 0, per_month: 0, avg_days: 90, capped: false });
    // one sale four months ago
    expect(summarizeSales(sales([120]), { now })).toMatchObject({ sold_30d: 0, sold_90d: 0, per_month: 0 });
  });

  test('when Alias’s maximum comes back first, the averages are over the days it covers — never fewer than 30', () => {
    // the maximum (6 here) reaches back 45 days: averaged over 45
    const s = summarizeSales(sales([1, 5, 12, 20, 33, 45]), { now, limit: 6 });
    expect(s).toMatchObject({ sold_30d: 4, capped: false, avg_days: 45, per_week: 0.9, per_month: 4 });
    // a hot size: the maximum inside 12 days → "capped", averaged over 30 so it reads as a floor
    const hot = summarizeSales(sales([1, 2, 3, 5, 8, 12]), { now, limit: 6 });
    expect(hot).toMatchObject({ sold_30d: 6, capped: true, avg_days: 30, per_month: 6, per_week: 1.4 });
  });
});

test.describe('Purchasing criteria — buying requests and batches judge by the same rule', () => {
  test('a line with its sales snapshot is judged on sales too; one without is judged on the money', () => {
    const line = { id: 7, shelf_price: 100, alias_price: 150, stockx_price: null, liquidity: null };
    expect(repriceLine(line, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBe('buy');                                   // no snapshot
    expect(repriceLine({ ...line, market_sales: null }, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBe('buy');        // never read
    expect(repriceLine({ ...line, market_sales: sold(9) }, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBe('buy');
    expect(repriceLine({ ...line, market_sales: sold(1) }, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBe('watch');   // slow on the market
    expect(repriceLine({ ...line, market_sales: sold(1) }, {}, { criteria: { ...DEFAULT_CRITERIA, minSalesMonth: 0 } }).verdict).toBe('buy');
    expect(repriceLine({ ...line, market_sales: sold(9) }, {}, { criteria: { ...DEFAULT_CRITERIA, minRoi: 50 } }).verdict).toBe('watch');
    // the money figures don't move with the criteria
    expect(repriceLine({ ...line, market_sales: sold(1) }, {}, { criteria: DEFAULT_CRITERIA })).toMatchObject({ finalCost: 100, bestPlatform: 'alias' });
    // no market price at all → still no call
    expect(repriceLine({ id: 7, shelf_price: 100 }, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBeNull();
    // a snapshot of ANOTHER size (the size was corrected after pricing) says nothing about this one
    const sized = { ...line, size: '11' };
    expect(repriceLine({ ...sized, market_sales: { ...sold(1), size: '10' } }, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBe('buy');     // not judged on size 10's sales
    expect(repriceLine({ ...sized, market_sales: { ...sold(1), size: '11' } }, {}, { criteria: DEFAULT_CRITERIA }).verdict).toBe('watch');
    // the sentence on the request explains the same call the server made
    const why = lineCall({ ...sized, market_sales: { ...sold(1), size: '11' } }, {}, DEFAULT_CRITERIA);
    expect(why.call).toBe('watch'); expect(why.note).toContain('sold only 1 time on the market in 30 days');
    expect(lineCall({ ...sized, market_sales: { ...sold(9), size: '11' } }, {}, { ...DEFAULT_CRITERIA, minRoi: 50 }).call).toBe('watch');
    expect(lineCall({ ...sized, market_sales: { ...sold(1), size: '10' } }, {}, DEFAULT_CRITERIA).call).toBe('buy');
    // "what would today's rule say" is judged on the line's STORED numbers (the server's, tip included)
    const j = judgeNumbers({ profit: '35.15', roi: '35.2' }, DEFAULT_CRITERIA, { market: sold(1) });
    expect(j.call).toBe('watch'); expect(j.checks.map((c) => [c.key, c.pass])).toEqual([['roi', true], ['profit', true], ['sales', false]]);
    expect(judgeNumbers({ profit: 35.15, roi: 35.2 }, { ...DEFAULT_CRITERIA, minSalesMonth: 1 }, { market: sold(1) }).call).toBe('buy');
    expect(judgeNumbers({ profit: 4, roi: 6 }, DEFAULT_CRITERIA).call).toBe('pass');
    expect(judgeNumbers({ profit: 35.15, roi: 35.2 }, DEFAULT_CRITERIA).call).toBe('buy');            // no market key → sales not judged
  });

  test('a batch row uses the money criteria in force, and no sales check', () => {
    const row = { sku: 'DD1391-100', size: '10', qty: 1, cost: 100 };
    const quote = { alias: { results: [{ size: '10', lowest_listing: 150 }] }, stockx: { results: [] } };
    const a = analyseRow(row, quote, { criteria: DEFAULT_CRITERIA });
    expect(a.verdict.call).toBe('buy'); expect(a.verdict.checks.map((c) => c.key)).toEqual(['roi', 'profit']);
    expect(analyseRow(row, quote, { criteria: { ...DEFAULT_CRITERIA, minRoi: 40 } }).verdict.call).toBe('watch');
    expect(analyseRow(row, quote).verdict.call).toBe('buy');                                                              // no criteria passed → the defaults
  });
});

/* ------------------------------- the endpoint ------------------------------- */
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const bearer = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });

test.describe('Purchasing criteria — /api/payout/criteria', () => {
  test.describe.configure({ mode: 'serial' });
  // The tests write and delete this row; what the database held at the start goes back exactly.
  let captured = false; let before = null;
  const snapshot = async () => (await q("SELECT value, updated_by, updated_at::text AS updated_at FROM app_settings WHERE key = 'purchasing_criteria'"))[0] || null;
  const restore = async (row) => {
    if (!row) return q("DELETE FROM app_settings WHERE key = 'purchasing_criteria'");
    return q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('purchasing_criteria', $1, $2, $3::timestamptz)
              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`, [row.value, row.updated_by, row.updated_at]);
  };
  test.beforeAll(async () => { before = await snapshot(); captured = true; });
  test.afterAll(async () => { if (captured) await restore(before); await pool.end(); });

  test('everyone who uses the calculator can read the rule; without admin permission nobody can change it', async ({ request }) => {
    expect((await request.get('/api/payout/criteria')).status()).toBe(401);
    for (const role of ['warehouse', 'ph_team', 'supplier', 'admin']) {
      const r = await request.get('/api/payout/criteria', { headers: bearer(role) });
      expect(r.status(), role).toBe(200);
      const j = await r.json();
      expect(Object.keys(j.criteria).sort()).toEqual(['buySharePct', 'maxPairsSize', 'minProfit', 'minRoi', 'minSalesMonth']);
      expect(j.defaults).toEqual(DEFAULT_CRITERIA);
    }
    for (const role of ['warehouse', 'ph_team', 'supplier']) {
      expect((await request.post('/api/payout/criteria', { headers: bearer(role), data: { criteria: { minRoi: 1, minProfit: 0, minSalesMonth: 0 } } })).status(), role).toBe(403);
    }
    expect((await request.put('/api/payout/criteria', { headers: bearer('admin'), data: {} })).status()).toBe(405);
  });

  // Owner, 2026-12-08: "those who have admin permissions … not only the admin account".
  test('a PH account holding the admin-level “Manage user access” privilege can change the rule; taking it away stops them at once', async ({ request }) => {
    const stamp = Date.now();
    const mk = async (tag, privileges) => Number((await q(
      `INSERT INTO users (name, username, pass_hash, role, status, privileges) VALUES ($1,$2,'x','ph_team','approved',$3) RETURNING id`,
      [`E2E Criteria ${tag}`, `e2e_crit_${tag}_${stamp}`, privileges]))[0].id);
    const mgr = await mk('mgr', ['manage_access']);
    const other = await mk('other', ['connect_integrations', 'approve_buying']);   // other privileges are not this one
    const as = (uid, tag) => ({ Authorization: `Bearer ${signToken({ uid, username: `e2e_crit_${tag}_${stamp}`, name: `E2E Criteria ${tag}`, role: 'ph_team' })}` });
    const want = { minRoi: 22, minProfit: 12, minSalesMonth: 4 };
    try {
      const no = await request.post('/api/payout/criteria', { headers: as(other, 'other'), data: { criteria: want } });
      expect(no.status()).toBe(403);
      expect((await no.json()).error).toMatch(/needs an admin, or the “Manage user access” privilege/);

      const ok = await request.post('/api/payout/criteria', { headers: as(mgr, 'mgr'), data: { criteria: want } });
      expect(ok.status()).toBe(200);
      expect(await (await request.get('/api/payout/criteria', { headers: bearer('warehouse') })).json())
        .toMatchObject({ criteria: want, saved: true, by: 'E2E Criteria mgr' });
      // A wrong value is still refused for them, like for an admin.
      expect((await request.post('/api/payout/criteria', { headers: as(mgr, 'mgr'), data: { criteria: { ...want, minRoi: -1 } } })).status()).toBe(400);

      // Read from the database on every call, not from the token.
      await q(`UPDATE users SET privileges = '{}' WHERE id = $1`, [mgr]);
      expect((await request.post('/api/payout/criteria', { headers: as(mgr, 'mgr'), data: { criteria: { ...want, minRoi: 30 } } })).status()).toBe(403);
      expect((await (await request.get('/api/payout/criteria', { headers: bearer('warehouse') })).json()).criteria).toMatchObject(want);
    } finally {
      await q('DELETE FROM users WHERE id = ANY($1::bigint[])', [[mgr, other]]);
    }
  });

  test('the edges: who is still refused, and a refused call never reaches the body or the save', async ({ request }) => {
    const stamp = Date.now();
    const mk = async (tag, role, privileges, status = 'approved') => Number((await q(
      `INSERT INTO users (name, username, pass_hash, role, status, privileges) VALUES ($1,$2,'x',$3,$4,$5) RETURNING id`,
      [`E2E Criteria ${tag}`, `e2e_crit_${tag}_${stamp}`, role, status, privileges]))[0].id);
    const tok = (uid, tag, role, extra = {}) => ({ Authorization: `Bearer ${signToken({ uid, username: `e2e_crit_${tag}_${stamp}`, name: `E2E Criteria ${tag}`, role, ...extra })}` });
    const wh = await mk('wh', 'warehouse', ['manage_access']);
    const plainWh = await mk('plainwh', 'warehouse', []);
    const sup = await mk('sup', 'supplier', ['manage_access']);
    const mustChange = await mk('mc', 'ph_team', ['manage_access']);
    const want = { minRoi: 21, minProfit: 11, minSalesMonth: 5 };
    const saveWith = (headers, criteria = want) => request.post('/api/payout/criteria', { headers, data: { criteria } });
    const mark = { minRoi: 77, minProfit: 77, minSalesMonth: 7 };
    try {
      await q("DELETE FROM app_settings WHERE key = 'purchasing_criteria'");
      // 401: no token; garbage token
      expect((await request.post('/api/payout/criteria', { data: { criteria: want } })).status()).toBe(401);
      expect((await request.post('/api/payout/criteria', { headers: { Authorization: 'Bearer nope.nope' }, data: { criteria: want } })).status()).toBe(401);
      // 403: plain warehouse, supplier that lists the privilege, no privilege
      expect((await saveWith(tok(plainWh, 'plainwh', 'warehouse'))).status()).toBe(403);
      expect((await saveWith(tok(sup, 'sup', 'supplier'))).status()).toBe(403);
      // a refused call must not read the body: an invalid/huge body still answers 403, not 400/413
      expect((await request.post('/api/payout/criteria', { headers: tok(plainWh, 'plainwh', 'warehouse'), data: { criteria: { minRoi: -5 } } })).status()).toBe(403);
      // must change password -> 428, nothing saved
      expect((await saveWith(tok(mustChange, 'mc', 'ph_team', { mustChange: true }))).status()).toBe(428);
      // env-style accounts: non-numeric uid
      expect((await saveWith(bearer('ph_team'))).status()).toBe(403);       // non-numeric uid, not admin
      expect((await saveWith(bearer('warehouse'))).status()).toBe(403);
      expect((await saveWith(bearer('supplier'))).status()).toBe(403);
      expect((await q("SELECT 1 FROM app_settings WHERE key = 'purchasing_criteria'")).length).toBe(0);   // none of that saved
      // allowed: warehouse + privilege, admin, superadmin
      expect((await saveWith(tok(wh, 'wh', 'warehouse'))).status()).toBe(200);
      expect((await (await request.get('/api/payout/criteria', { headers: bearer('supplier') })).json())).toMatchObject({ criteria: want, by: 'E2E Criteria wh' });   // suppliers still read
      expect((await saveWith(bearer('superadmin'), mark)).status()).toBe(200);
      expect((await saveWith(bearer('admin'))).status()).toBe(200);
      // OBSERVATION (pre-existing, same for every privilege gate): the privilege check does not look at users.status.
      await q("UPDATE users SET status = 'rejected' WHERE id = $1", [wh]);
      const rej = await saveWith(tok(wh, 'wh', 'warehouse'), mark);
      test.info().annotations.push({ type: 'rejected-account-with-live-token', description: `POST -> ${rej.status()}` });
      // a deleted account (row gone) is refused
      await q('DELETE FROM users WHERE id = $1', [wh]);
      expect((await saveWith(tok(wh, 'wh', 'warehouse'), want)).status()).toBe(403);
    } finally {
      await q('DELETE FROM users WHERE id = ANY($1::bigint[])', [[wh, plainWh, sup, mustChange]]);
    }
  });

  test('never saved = the defaults; an admin’s save is what everyone then reads; a wrong value is refused and nothing changes', async ({ request }) => {
    await q("DELETE FROM app_settings WHERE key = 'purchasing_criteria'");
    const first = await (await request.get('/api/payout/criteria', { headers: bearer('ph_team') })).json();
    expect(first).toMatchObject({ criteria: DEFAULT_CRITERIA, saved: false });
    const save = await request.post('/api/payout/criteria', { headers: bearer('admin'), data: { criteria: { minRoi: 20, minProfit: 0, minSalesMonth: 5, junk: 'x' } } });
    expect(save.status()).toBe(200);
    const want = { minRoi: 20, minProfit: 0, minSalesMonth: 5 };
    expect((await save.json()).criteria).toMatchObject(want);
    const after = await (await request.get('/api/payout/criteria', { headers: bearer('warehouse') })).json();
    expect(after).toMatchObject({ criteria: want, saved: true, by: 'E2E admin' });
    expect(JSON.parse((await snapshot()).value)).toMatchObject(want);
    // The pairs settings survive a save from a form that does not carry them (an older open tab).
    expect((await request.post('/api/payout/criteria', { headers: bearer('admin'), data: { criteria: { ...want, buySharePct: 25, maxPairsSize: 4 } } })).status()).toBe(200);
    expect((await (await request.post('/api/payout/criteria', { headers: bearer('admin'), data: { criteria: want } })).json()).criteria).toMatchObject({ ...want, buySharePct: 25, maxPairsSize: 4 });
    for (const bad of [null, [], {}, { minRoi: 15 }, { ...want, minRoi: 'x' }, { ...want, minSalesMonth: 2.5 }, { ...want, minProfit: -1 }, { ...want, minRoi: 9999 }]) {
      const r = await request.post('/api/payout/criteria', { headers: bearer('admin'), data: { criteria: bad } });
      expect(r.status(), JSON.stringify(bad)).toBe(400);
    }
    expect((await (await request.get('/api/payout/criteria', { headers: bearer('admin') })).json()).criteria).toMatchObject(want);
    // a stored value that is not JSON reads as the defaults, flagged "not saved" — never a crash
    await q("UPDATE app_settings SET value = '{not json' WHERE key = 'purchasing_criteria'");
    expect(await (await request.get('/api/payout/criteria', { headers: bearer('admin') })).json()).toMatchObject({ criteria: DEFAULT_CRITERIA, saved: false });
  });
});

/* ------------------------------- the calculator ------------------------------- */
const PRODUCT = { name: 'Nike Dunk Low Panda', sku: 'DD1391-100', colorway: 'White/Black', sizes: ['9', '10', '10.5'] };
const ALIAS_ROW = { size: '10', global_indicator: 100, price: 120, lowest_listing: 150, highest_offer: 90, last_sold: 118 };
const SUMMARY = { source: 'alias', sold_7d: 5, sold_30d: 18, sold_90d: 54, avg_days: 90, per_week: 4.2, per_month: 18, capped: false, avg_30d: 259, high_30d: 326, low_30d: 236, last: [{ at: '2026-12-01T10:00:00Z', price: 250 }] };
const field = (page, label) => page.locator('.pc-field', { hasText: label }).first().locator('input');

async function openCalc(page, { role = 'warehouse', marketSales, criteria = DEFAULT_CRITERIA, onSave, quote, privileges } = {}) {
  await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
  await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
  await page.route('**/api/payout/quote', (r) => (quote ? quote(r) : r.fulfill({ json: { ok: true, configured: true, results: [ALIAS_ROW], stockx: { configured: false, results: [] }, velocity: null, criteria,
    ...(marketSales === undefined ? {} : { marketSales: { 10: marketSales } }) } })));
  await page.route('**/api/payout/criteria', (r) => {
    if (r.request().method() === 'POST') { const body = r.request().postDataJSON(); onSave?.(body); return r.fulfill({ json: { ok: true, criteria: cleanCriteria(body.criteria) } }); }
    return r.fulfill({ json: { ok: true, criteria, saved: true, by: 'Alex', when: '2026-12-03T10:00:00Z', defaults: DEFAULT_CRITERIA } });
  });
  const u = await loginAs(page, role);
  if (privileges) await page.addInitScript(([user]) => sessionStorage.setItem('sb_user', user), [JSON.stringify({ username: u.username, name: u.name, role: u.role, privileges })]);
  await page.goto(role === 'ph_team' ? '/ph/payout' : '/payout');
  await expect(page.locator('.topbar .brand')).toContainText('Payout Calculator');
}
async function priceSize10(page, shelf = '100') {
  await field(page, 'Shelf price').fill(shelf);
  await page.locator('.pi-sku-input').fill('DD1391-100');
  await page.getByRole('button', { name: /Look up/ }).click();
  await page.locator('.pi-chip', { hasText: /^10$/ }).click();
}

test.describe('Purchasing criteria — the Payout Calculator', () => {
  test.use({ timezoneId: 'Asia/Manila' });

  test('sells enough on the market and clears the money → Buy, with every criterion ticked', async ({ page }) => {
    await openCalc(page, { marketSales: SUMMARY });
    await priceSize10(page);
    const strip = page.locator('[data-market-sales]');
    await expect(strip).toContainText('Market sales · size 10');
    await expect(strip).toContainText('18 sold');           // last 30 days
    await expect(strip).toContainText('5 sold');            // last 7 days
    await expect(strip.locator('.pc-mkt-rows')).toContainText('Average a week4.2');
    await expect(strip.locator('.pc-mkt-rows')).toContainText('Average a month18');
    await expect(strip).toContainText('$259.00 avg · $236.00–$326.00');
    await expect(strip).toContainText('Averages over the last 90 days.');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
    const list = page.locator('[data-criteria-checks] li');
    await expect(list).toHaveCount(3);
    await expect(list.nth(0)).toHaveClass(/ok/); await expect(list.nth(0)).toContainText('ROI: 35.2% (needs 15%)');
    await expect(list.nth(1)).toContainText('Profit a pair: $35.15 (needs $15)');
    await expect(list.nth(2)).toHaveClass(/ok/); await expect(list.nth(2)).toContainText('Market sales, 30 days: 18 sold (needs 3+)');
    await expect(page.locator('[data-criteria]')).toContainText('Purchasing criteria: 3+ market sales a month · 15% ROI · $15 profit a pair. “Buy”');
    await expect(page.locator('[data-criteria]')).toContainText('Set by Alex.');
    await expect(page.getByRole('button', { name: 'Change criteria' })).toHaveCount(0);        // warehouse: read only
  });

  test('the same money on a size that sold once in 30 days → Watch, and it says which criterion failed', async ({ page }) => {
    await openCalc(page, { marketSales: { ...SUMMARY, sold_30d: 1, sold_7d: 0, per_week: 0.2, per_month: 1 } });
    await priceSize10(page);
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    await expect(page.locator('.pc-verdict-note').first()).toContainText('sold only 1 time on the market in 30 days — the rule is 3+');
    const sales = page.locator('[data-criteria-checks] li').nth(2);
    await expect(sales).toHaveClass(/no/); await expect(sales).toContainText('1 sold (needs 3+)');
    await expect(page.locator('[data-criteria-checks] li').nth(0)).toHaveClass(/ok/);
  });

  test('sales that couldn’t be read are “unknown”, not “none”: no green light, and it says to retry', async ({ page }) => {
    await openCalc(page, { marketSales: null });
    await priceSize10(page);
    await expect(page.locator('[data-market-sales]')).toContainText('Couldn’t be read from Alias just now');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    const sales = page.locator('[data-criteria-checks] li').nth(2);
    await expect(sales).toHaveClass(/unknown/); await expect(sales).toContainText('not read');
  });

  test('no green light without a sales read: typed by hand, still loading, or the read failed → Watch, money still shown', async ({ page }) => {
    let mode = 'hold'; let release = null;
    await openCalc(page, { quote: async (r) => {
      if (mode === 'hold') await new Promise((ok) => { release = ok; });
      if (mode === 'fail') return r.fulfill({ status: 500, json: { ok: false, error: 'Could not fetch prices.' } });
      return r.fulfill({ json: { ok: true, configured: true, results: [ALIAS_ROW], stockx: { configured: false, results: [] }, velocity: null, marketSales: { 10: SUMMARY } } });
    } });
    // typed by hand, no size: the money is there, the call waits
    await field(page, 'Shelf price').fill('100');
    const sale = page.locator('.pc-payout', { hasText: 'Alias' }).locator('.pc-field', { hasText: 'Sale price' }).locator('input');
    await sale.fill('150');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    await expect(page.locator('.pc-verdict-rows')).toContainText('35.2%');
    await expect(page.locator('[data-market-sales]')).toHaveCount(0);
    await expect(page.locator('[data-criteria-checks] li').last()).toContainText('Market sales, 30 days: not checked — pick a size (needs 3+)');
    // a size picked, the read still in flight
    await page.locator('.pi-sku-input').fill('DD1391-100');
    await page.getByRole('button', { name: /Look up/ }).click();
    await page.locator('.pi-chip', { hasText: /^10$/ }).click();
    await sale.fill('150');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    await expect(page.locator('[data-criteria-checks] li').last()).toContainText('reading…');
    // it lands and passes → Buy
    mode = 'ok'; release();
    await expect(page.locator('[data-market-sales]')).toContainText('18 sold');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
    // deselecting the size takes the green light away again (same prices, sales no longer known)
    await page.locator('.pi-chip', { hasText: /^10$/ }).click();
    await sale.fill('150');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    // the whole quote fails → still not a green light
    mode = 'fail';
    await page.locator('.pi-chip', { hasText: /^10$/ }).click();
    await sale.fill('150');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    await expect(page.locator('[data-criteria-checks] li').last()).toContainText('not read');
  });

  test('a slow answer for another size never lands under the size on screen', async ({ page }) => {
    const waiters = {};
    const answer = (size, soldN, ask) => ({ ok: true, configured: true, results: [{ ...ALIAS_ROW, size, lowest_listing: ask }], stockx: { configured: false, results: [] }, velocity: null,
      marketSales: { [size]: { ...SUMMARY, sold_30d: soldN } } });
    await openCalc(page, { quote: async (r) => {
      const size = r.request().postDataJSON().sizes[0];
      await new Promise((ok) => { waiters[size] = ok; });
      return r.fulfill({ json: size === '9' ? answer('9', 12, 150) : answer('10', 1, 150) });
    } });
    await field(page, 'Shelf price').fill('100');
    await page.locator('.pi-sku-input').fill('DD1391-100');
    await page.getByRole('button', { name: /Look up/ }).click();
    await page.locator('.pi-chip', { hasText: /^9$/ }).click();
    await expect.poll(() => !!waiters['9']).toBe(true);
    await page.locator('.pi-chip', { hasText: /^10$/ }).click();
    await expect.poll(() => !!waiters['10']).toBe(true);
    waiters['10']();                                                       // size 10 answers first: 1 sale → Watch
    await expect(page.locator('[data-market-sales]')).toContainText('Market sales · size 10');
    await expect(page.locator('[data-market-sales] .pc-mkt-rows')).toContainText('1 sold');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    waiters['9']();                                                        // …then size 9's late answer: 12 sales
    await page.waitForTimeout(400);
    await expect(page.locator('[data-market-sales]')).toContainText('Market sales · size 10');
    await expect(page.locator('[data-market-sales] .pc-mkt-rows')).toContainText('1 sold');
    await expect(page.locator('[data-market-sales] .pc-mkt-rows')).not.toContainText('12 sold');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
  });

  test('the saved rule is what judges, even when this screen’s own read of it fails: the quote carries it', async ({ page }) => {
    // the settings GET fails; the quote says the owner requires 40% ROI
    await page.route('**/api/sku-search', (r) => r.fulfill({ json: { ok: true, product: PRODUCT } }));
    await page.route('**/api/payout/criteria', (r) => r.fulfill({ status: 503, json: { ok: false, error: 'The purchasing criteria couldn’t be read just now.' } }));
    await page.route('**/api/payout/batch', (r) => r.fulfill({ json: { ok: true, quotes: {} } }));   // the quick view prices the run on look-up; not this test's subject
    await page.route('**/api/payout/quote', (r) => r.fulfill({ json: { ok: true, configured: true, results: [ALIAS_ROW], stockx: { configured: false, results: [] }, velocity: null,
      marketSales: { 10: SUMMARY }, criteria: { minRoi: 40, minProfit: 0, minSalesMonth: 3 } } }));
    await loginAs(page, 'warehouse');
    await page.goto('/payout');
    // before any rule is known: the money would be a Buy under the defaults — held at Watch, and it says why
    await field(page, 'Shelf price').fill('100');
    await page.locator('.pc-payout', { hasText: 'Alias' }).locator('.pc-field', { hasText: 'Sale price' }).locator('input').fill('150');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    await expect(page.locator('[data-criteria]')).toContainText('Loading the saved criteria');
    // …and a pasted batch can't be analysed under a rule nobody has read yet
    await expect(page.getByRole('button', { name: /Analyse/ })).toHaveCount(0);
    // the quote lands with the saved rule → judged by 40%, never a Buy
    await page.locator('.pi-sku-input').fill('DD1391-100');
    await page.getByRole('button', { name: /Look up/ }).click();
    await page.locator('.pi-chip', { hasText: /^10$/ }).click();
    await expect(page.locator('[data-criteria]')).toContainText('3+ market sales a month · 40% ROI. “Buy”');
    await expect(page.locator('[data-criteria]')).not.toContainText('Loading the saved criteria');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Pass');
    await expect(page.locator('[data-criteria-checks] li').first()).toContainText('ROI: 35.2% (needs 40%)');
  });

  test('unreadable sales: “Try again” re-reads the same size and the call follows', async ({ page }) => {
    let n = 0;
    await openCalc(page, { quote: (r) => { n++; return r.fulfill({ json: { ok: true, configured: true, results: [ALIAS_ROW], stockx: { configured: false, results: [] }, velocity: null,
      marketSales: { 10: n === 1 ? null : SUMMARY } } }); } });
    await priceSize10(page);
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');
    // the price being evaluated is the person's own — the retry must not replace it with the ask
    const sale = page.locator('.pc-payout', { hasText: 'Alias' }).locator('.pc-field', { hasText: 'Sale price' }).locator('input');
    await sale.fill('140');
    await page.locator('[data-market-sales]').getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('[data-market-sales]')).toContainText('18 sold');
    await expect(sale).toHaveValue('140');
    await expect(page.locator('.pi-chip.on, .pi-chip[aria-pressed="true"]').first()).toContainText('10');      // still the same size
    await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
    expect(n).toBe(2);
  });

  test('sales criterion switched off: unreadable sales don’t hold a Buy back, and nothing says they do', async ({ page }) => {
    await openCalc(page, { marketSales: null, criteria: { minRoi: 15, minProfit: 15, minSalesMonth: 0 } });
    await priceSize10(page);
    await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
    await expect(page.locator('[data-criteria-checks] li')).toHaveCount(2);
    await expect(page.locator('[data-market-sales]')).toContainText('Couldn’t be read from Alias just now');
    await expect(page.locator('[data-market-sales]')).not.toContainText('green light');
    await expect(page.locator('[data-criteria]')).toContainText('Purchasing criteria: 15% ROI · $15 profit a pair.');
    await expect(page.locator('[data-criteria]')).not.toContainText('market sales');
  });

  test('a last sale is dated in EST, with the browser in Manila', async ({ page }) => {
    await openCalc(page, { marketSales: { ...SUMMARY, sold_30d: 0, sold_7d: 0, per_week: 0, per_month: 0, avg_30d: null, last: [{ at: '2026-10-01T02:00:00Z', price: 240 }] } });
    await priceSize10(page);
    await expect(page.locator('[data-market-sales]')).toContainText('Last sold 2026-09-30 EST for $240.00.');
  });

  test('the criteria in force are the saved ones: a 40% ROI rule turns the same pair into a Watch', async ({ page }) => {
    await openCalc(page, { marketSales: SUMMARY, criteria: { minRoi: 40, minProfit: 0, minSalesMonth: 10 } });
    await priceSize10(page);
    await expect(page.locator('[data-criteria]')).toContainText('10+ market sales a month · 40% ROI. “Buy”');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Pass');                           // no profit floor → missing the ROI is a Pass
    const list = page.locator('[data-criteria-checks] li');
    await expect(list).toHaveCount(2);
    await expect(list.nth(0)).toHaveClass(/no/); await expect(list.nth(0)).toContainText('(needs 40%)');
    await expect(list.nth(1)).toHaveClass(/ok/); await expect(list.nth(1)).toContainText('18 sold (needs 10+)');
  });

  test('an admin changes the criteria from the calculator, and the call on screen follows at once', async ({ page }) => {
    let saved = null;
    await openCalc(page, { role: 'admin', marketSales: { ...SUMMARY, sold_30d: 4 }, onSave: (b) => { saved = b; } });
    await priceSize10(page);
    await expect(page.locator('.pc-verdict-call')).toHaveText('Buy');
    await page.getByRole('button', { name: 'Change criteria' }).click();
    const form = page.getByRole('dialog');
    await expect(form.getByLabel('Minimum market sales a month')).toHaveValue('3');
    await expect(form.getByLabel('Minimum ROI (%)')).toHaveValue('15');
    await expect(form.getByLabel('Minimum profit a pair ($)')).toHaveValue('15');
    await form.getByLabel('Minimum market sales a month').fill('6');
    await form.getByLabel('Minimum profit a pair ($)').fill('0');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    expect(saved).toEqual({ criteria: { minSalesMonth: 6, minRoi: 15, minProfit: 0, buySharePct: 10, maxPairsSize: 10 } });
    await expect(page.locator('[data-criteria]')).toContainText('6+ market sales a month · 15% ROI. “Buy”');
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');                          // 4 sold, the rule is now 6+
    await expect(page.locator('[data-criteria-checks] li').last()).toContainText('4 sold (needs 6+)');
  });

  test('a PH or warehouse account holding Manage user access sees Change criteria and can save; one holding other privileges does not', async ({ page, context }) => {
    let saved = null;
    await openCalc(page, { role: 'ph_team', privileges: ['manage_access'], marketSales: SUMMARY, onSave: (b) => { saved = b; } });
    await priceSize10(page);
    await page.getByRole('button', { name: 'Change criteria' }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Minimum market sales a month').fill('20');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    expect(saved).toMatchObject({ criteria: { minSalesMonth: 20 } });
    await expect(page.locator('.pc-verdict-call')).toHaveText('Watch');                     // 18 sold, rule now 20+
    const other = await context.newPage();
    await openCalc(other, { role: 'warehouse', privileges: ['connect_integrations', 'approve_buying'], marketSales: SUMMARY });
    await priceSize10(other);
    await expect(other.locator('[data-criteria]')).toBeVisible();
    await expect(other.getByRole('button', { name: 'Change criteria' })).toHaveCount(0);
  });

  // Label left / value right across a wide column put each figure nearer the NEXT label
  // than its own. Every figure must start right under its own label.
  test('on a desktop each market figure sits right under its own label', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCalc(page, { role: 'admin', marketSales: SUMMARY });
    await priceSize10(page);
    await expect(page.locator('[data-market-sales]')).toBeVisible();
    const pairs = await page.evaluate(() => [...document.querySelectorAll('[data-market-sales] .pc-mkt-rows > div')].map((d) => {
      const [l, v] = [...d.children].map((el) => el.getBoundingClientRect());
      return { label: d.children[0].textContent, dx: Math.round(Math.abs(v.left - l.left)), dy: Math.round(v.top - l.bottom) };
    }));
    expect(pairs.map((p) => p.label)).toEqual(['Last 30 days', 'Last 7 days', 'Average a week', 'Average a month', 'Sold for (30 days)']);
    for (const p of pairs) {
      expect(p.dx, `${p.label}: value starts under its label`).toBeLessThanOrEqual(1);
      expect(p.dy, `${p.label}: value is just below its label`).toBeGreaterThanOrEqual(0);
      expect(p.dy, `${p.label}: value is just below its label`).toBeLessThanOrEqual(8);
    }
  });

  test('on a phone the strip and the checks fit; nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openCalc(page, { role: 'admin', marketSales: SUMMARY });
    await priceSize10(page);
    await expect(page.locator('[data-market-sales]')).toBeVisible();
    const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)}`));
    expect(wide).toEqual([]);
  });
});


// How fast a size sells and how many pairs to buy (Alex, 2026-12-10).
test.describe('size speed and the suggested number of pairs', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const DAYMS = 86_400_000;
  test('a size that sells past the 200-sale maximum gets its pace, not "200+"', async () => {
    // 200 sales over the last 3 days → about 2,000 in 30 days.
    const hot = summarizeSales(Array.from({ length: 200 }, (_, i) => ({ at: new Date(now - ((i + 1) * 3 * DAYMS) / 200).toISOString(), price: 250 })), { now });
    expect(hot).toMatchObject({ capped: true, sold_30d: 200, est_30d: 2000, reach_days: 3 });
    expect(sales30(hot)).toEqual({ n: 2000, estimated: true });
    expect(sales30Text(hot)).toBe('~2,000');
    // Not at the maximum: the count is the count.
    const slow = summarizeSales([{ at: new Date(now - 2 * DAYMS).toISOString(), price: 100 }, { at: new Date(now - 40 * DAYMS).toISOString(), price: 100 }], { now });
    expect(slow).toMatchObject({ capped: false, sold_30d: 1, est_30d: 1 });
    expect(sales30Text(slow)).toBe('1');
    // A summary saved before the pace existed still reads "200+".
    expect(sales30Text({ sold_30d: 200, capped: true })).toBe('200+');
    expect(sales30(null)).toBeNull();
  });
  test('sizes rank fastest first; unread sizes are left out; equal counts share a place', async () => {
    const r = rankBySpeed({ 8: { sold_30d: 40 }, 9: { sold_30d: 40 }, 10: { sold_30d: 200, capped: true, est_30d: 900 }, 11: null, 12: { sold_30d: 0 } });
    expect(r.get('10')).toMatchObject({ rank: 1, of: 4, n: 900, share: 1 });
    expect(r.get('8').rank).toBe(2);
    expect(r.get('9').rank).toBe(2);
    expect(r.get('12')).toMatchObject({ rank: 4, share: 0 });
    expect(r.has('11')).toBe(false);
  });
  test('pairs to buy: a share of the size\'s sales, capped, and only for a Buy', async () => {
    const c = { ...DEFAULT_CRITERIA, buySharePct: 10, maxPairsSize: 10 };
    expect(suggestQty('buy', { sold_30d: 40 }, c)).toMatchObject({ qty: 4, state: 'ok', capped: false });
    expect(suggestQty('buy', { sold_30d: 5 }, c)).toMatchObject({ qty: 1, state: 'ok' });            // sells at all → at least 1
    expect(suggestQty('buy', { sold_30d: 200, capped: true, est_30d: 2000 }, c)).toMatchObject({ qty: 10, capped: true });
    expect(suggestQty('buy', { sold_30d: 2000 }, { ...c, maxPairsSize: 0 })).toMatchObject({ qty: 200, capped: false });   // 0 = no cap
    expect(suggestQty('buy', { sold_30d: 0 }, c)).toMatchObject({ qty: 0, state: 'nosales' });
    expect(suggestQty('watch', { sold_30d: 400 }, c)).toMatchObject({ qty: 0, state: 'notbuy' });
    expect(suggestQty('pass', { sold_30d: 400 }, c)).toMatchObject({ qty: 0, state: 'notbuy' });
    expect(suggestQty('buy', null, c)).toMatchObject({ qty: null, state: 'unknown' });               // never a guess
    expect(suggestQty('buy', { sold_30d: null }, c)).toMatchObject({ qty: null, state: 'unknown' });   // no count is not 0 sales
    expect(suggestQty(null, { sold_30d: 40 }, c)).toMatchObject({ qty: null, state: 'nocall' });
    expect(suggestQty('buy', { sold_30d: 40 }, { ...c, buySharePct: 0 })).toMatchObject({ qty: null, state: 'off' });
    expect(buyRuleSentence(c)).toBe('Suggested pairs = 10% of that size’s market sales in 30 days, at most 10 a size, less the pairs we already have (Shopify, in transit, bought) — only for a size that is a Buy.');
    // Pairs already held come off the target; the cap is the most to hold. Unreadable stock = no number.
    expect(suggestQty('buy', { sold_30d: 400 }, c, 3)).toMatchObject({ qty: 7, state: 'ok', target: 10, held: 3 });
    expect(suggestQty('buy', { sold_30d: 400 }, c, 12)).toMatchObject({ qty: 0, state: 'covered', held: 12 });
    expect(suggestQty('buy', { sold_30d: 40 }, c, 0)).toMatchObject({ qty: 4, state: 'ok' });
    expect(suggestQty('buy', { sold_30d: 40 }, c, null)).toMatchObject({ qty: null, state: 'unknown', why: 'stock' });
    expect(suggestQty('pass', { sold_30d: 40 }, c, 0)).toMatchObject({ qty: 0, state: 'notbuy' });
  });
});

test.describe('in transit, per size (pure)', () => {
  test('a part-received order keeps its unscanned pairs; an opened box takes nothing off; online orders count', () => {
    const by = incomingBySize({
      poLines: [
        // PO 1 is being received: 10 ordered of size 9, 4 scanned → 6 still in transit.
        { po_id: 1, po_box_id: null, size: '9', qty: 10, po_status: 'receiving' },
        // PO 2 has shipped, per-box list only; its box shows delivered, nothing scanned → all 5.
        { po_id: 2, po_box_id: 7, size: '9', qty: 5, box_status: 'delivered', box_kind: 'box', po_status: 'shipped' },
        { po_id: 2, po_box_id: 8, size: '9', qty: 5, box_status: 'shipped', box_kind: 'replacement', po_status: 'shipped' },
        // PO 3 is a draft: 2 packed and gone, 4 still with the supplier.
        { po_id: 3, po_box_id: null, size: '10', qty: 6, po_status: 'draft' },
        { po_id: 3, po_box_id: 9, size: '10', qty: 2, box_status: 'shipped', box_kind: 'box', po_status: 'draft' },
      ],
      received: [{ po_id: 1, size: '9W', qty: 4 }],
      online: [{ size: '9', qty: 2 }],
      receipts: [{ size: '10', qty: 1 }],
      approved: [{ size: '10', qty: 3 }],
    });
    expect(by.get('9')).toEqual({ transit: 6 + 5 + 2, ordered: 0, approved: 0 });
    expect(by.get('10')).toEqual({ transit: 2, ordered: 4 + 1, approved: 3 });
  });
  test('scanned more than ordered never goes negative, and nothing coming is an empty map', () => {
    expect(incomingBySize({ poLines: [{ po_id: 1, po_box_id: null, size: '8', qty: 2, po_status: 'receiving' }], received: [{ po_id: 1, size: '8', qty: 5 }] }).get('8')).toBeUndefined();
    expect(incomingBySize().size).toBe(0);
  });
});
