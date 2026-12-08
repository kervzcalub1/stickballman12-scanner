// Payout at receiving (docs/context/inbound-payout.md) — Alex's ticket: attach the StockX
// and GOAT payout to a finalized scan-in, and say whether the purchase was a good one.
//
// Every received pair carries a snapshot of the market on the day it arrived (PH's Alias
// listing price, the StockX lowest ask — written by the payout-snapshot worker a minute or
// two after the scan). Everything shown here is worked out from that snapshot and the
// pair's cost as it stands NOW: a pair with no cost shows what it would sell for and "no
// cost entered", and is rated the moment a cost is filled in on the Costs page.
//
// THE WORDS ARE FOR THE PERSON RECEIVING (owner, 2026-12-08): they may never have opened
// the Payout Calculator, so its Buy / Watch / Pass means nothing here — and "Buy" on a pair
// already bought reads as an instruction. Same three grades, said as a verdict on the
// purchase: Good buy · Borderline · Bad buy. No "payout", "ask" or "ROI" on these screens:
// "we get", "no price found", "return". The calculator keeps its own words.
import React from 'react';
import { PLATFORMS, cleanCriteria } from '../lib/payout.js';
import { estDate } from '../lib/format.js';

const money = (v) => `${Number(v) < 0 ? '−' : ''}$${Math.abs(Number(v || 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (v) => `${Number(v) < 0 ? '−' : '+'}$${Math.abs(Number(v || 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const LABEL = Object.fromEntries(PLATFORMS.map((p) => [p.key, p.label]));
export const GRADE_LABEL = { buy: 'Good buy', watch: 'Borderline', pass: 'Bad buy' };
const bestName = (g) => (g.row?.best === 'tie' ? 'either platform' : LABEL[g.row?.best] || '');

// The rule behind the three words, in one plain sentence, from the purchasing criteria in
// force (0 switches a rule off — judgeNumbers in src/lib/payout.js is what this describes).
export function gradeRule(criteria) {
  const c = cleanCriteria(criteria);
  const profit = c.minProfit > 0 ? `at least $${c.minProfit} profit a pair` : '';
  const roi = c.minRoi > 0 ? `at least ${c.minRoi}% return on what we paid` : '';
  if (profit && roi) return `Good buy = ${profit} and ${roi}. Borderline = only one of the two. Bad buy = neither.`;
  if (profit || roi) return `Good buy = ${profit || roi}. Anything less is a Bad buy.`;
  return 'Good buy = it makes a profit after fees. Bad buy = it does not.';
}

// One pair, as a chip — on the Batch page's rows.
export function PayoutChip({ grade, ready = true }) {
  if (!grade || grade.state === 'unpriced') return null;
  if (grade.state === 'pending') return <span className="pr-chip muted" title="Prices for this pair are being checked — a minute or two after the scan.">checking prices…</span>;
  if (grade.state === 'failed') return <span className="pr-chip muted" title="The price check failed three times, so this pair has no prices on file. It does not mean the shoe is not selling.">prices not read</span>;
  if (grade.state === 'noask') return <span className="pr-chip muted" title="Nobody was selling this size on Alias or StockX on the day it arrived, so there is no price to go by.">no price found</span>;
  if (grade.state === 'nocost') return <span className="pr-chip" title={`Sells on ${bestName(grade)}: we get ${money(grade.payout)} after fees. No cost is entered for this pair, so it can’t be rated yet.`}>we get {money(grade.payout)} · no cost entered</span>;
  // The saved rule not read yet: show the money, hold the verdict.
  if (!ready) return <span className="pr-chip">{signed(grade.profit)}</span>;
  return (
    <span className={`pr-chip ${grade.call}`} title={`Sells on ${bestName(grade)}: we get ${money(grade.payout)} after fees. We paid ${money(grade.cost)}. That is a ${grade.roi.toFixed(1)}% return.`}>
      {GRADE_LABEL[grade.call]} {signed(grade.profit)}
    </span>
  );
}

// One pair, spelled out — on the pair's own card in Inventory.
export function PayoutLines({ grade, snap, ready = true, criteria = null }) {
  if (!grade || grade.state === 'unpriced') return null;
  if (grade.state === 'pending') return <span className="muted">Prices are being checked — a minute or two after the scan.</span>;
  if (grade.state === 'failed') return <span className="muted">The price check failed, so this pair has no prices on file.</span>;
  if (grade.state === 'noask') return <span className="muted">Nobody was selling this size on Alias or StockX on the day it arrived.</span>;
  const r = grade.row;
  return (
    <span className="pr-lines">
      {PLATFORMS.map(({ key: k, label }) => (
        <span key={k} className={r.best === k || (r.best === 'tie' && r[k]) ? 'pr-win' : ''}>
          {label}: {r[k] ? <>sells at {money(r[k].salePrice)}, we get {money(r[k].payout)}</> : <span className="muted">no price found</span>}
          {k === 'stockx' && r.stockxInexact && r[k] ? <span className="pc-batch-warn" title="StockX matched a different listing for this style — check it"> ≈</span> : null}
        </span>
      ))}
      {grade.state === 'graded'
        ? <span className={`pr-chip ${ready ? grade.call : ''}`} title={ready ? gradeRule(criteria) : undefined}>{ready ? `${GRADE_LABEL[grade.call]} · ` : ''}{signed(grade.profit)} profit · {grade.roi.toFixed(1)}% return</span>
        : <span className="pr-chip">no cost entered — not rated yet</span>}
      {/* The EST day, never a slice of the UTC timestamp (CLAUDE.md: everything is EST). */}
      {snap?.priced_at ? <span className="muted sm">prices from {estDate(snap.priced_at)}</span> : null}
    </span>
  );
}

// The batch as a whole — the "finalized submission".
export function BatchPayoutCard({ summary: s, ready = true, criteria = null }) {
  // Nothing here was ever priced (a batch from before this existed): say nothing at all.
  if (!s || !s.pairs || s.unpriced === s.pairs) return null;
  const priced = s.pairs - s.pending - s.failed - s.unpriced;
  const withAsk = s.graded + s.nocost;
  return (
    <div className="card pr-card" data-payout-card="">
      <h3 className="rows-title">Was this a good buy? <span className="muted">({s.pairs} pair{s.pairs === 1 ? '' : 's'})</span></h3>
      <p className="muted sm">
        What these pairs sell for on Alias (GOAT) and StockX after their fees, checked on the day they arrived.
        Each pair uses whichever of the two leaves us more. A pair needs a cost to be rated.
      </p>
      <dl className="pr-stats">
        <div><dt>We get (after fees)</dt><dd>{withAsk ? money(s.payout) : '—'}<span className="muted sm"> · {withAsk} of {s.pairs} pair{s.pairs === 1 ? '' : 's'}</span></dd></div>
        <div><dt>We paid</dt><dd>{s.graded ? money(s.cost) : '—'}<span className="muted sm"> · {s.graded} with a cost</span></dd></div>
        <div><dt>Profit</dt><dd className={s.graded ? (s.profit >= 0 ? 'up' : 'down') : ''}>{s.graded ? signed(s.profit) : '—'}{s.graded && s.roi != null ? <span className="muted sm"> · {s.roi.toFixed(1)}% return</span> : null}</dd></div>
      </dl>
      <p className="pr-tally">
        {s.graded > 0 && ready && (<>
          <span className="pr-chip buy">{s.buy} Good buy</span>
          <span className="pr-chip watch">{s.watch} Borderline</span>
          <span className="pr-chip pass">{s.pass} Bad buy</span>
        </>)}
        {s.graded > 0 && !ready && <span className="pr-chip muted">rating…</span>}
        {s.nocost > 0 && <span className="pr-chip">{s.nocost} no cost entered</span>}
        {s.noask > 0 && <span className="pr-chip muted">{s.noask} no price found</span>}
        {s.pending > 0 && <span className="pr-chip muted">{s.pending} checking prices</span>}
        {s.failed > 0 && <span className="pr-chip muted">{s.failed} prices not read</span>}
        {s.unpriced > 0 && <span className="pr-chip muted" title="Received more than two days before the price check reached them, or with no style code or size.">{s.unpriced} not checked</span>}
      </p>
      {s.graded > 0 && ready && <p className="muted sm pr-rule">{gradeRule(criteria)}</p>}
      {s.nocost > 0 && priced > 0 && (
        <p className="muted sm">
          {s.nocost} pair{s.nocost === 1 ? ' has' : 's have'} no cost entered, so {s.nocost === 1 ? 'it is' : 'they are'} left out of “We paid” and “Profit”.
          Once the cost is filled in on the Costs page, {s.nocost === 1 ? 'it is' : 'they are'} rated here straight away.
        </p>
      )}
    </div>
  );
}
