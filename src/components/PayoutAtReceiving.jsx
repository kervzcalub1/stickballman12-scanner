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
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { PLATFORMS, cleanCriteria, purchaseGrade, batchPayoutSummary, giSnapshot } from '../lib/payout.js';
import { estDate, estToday } from '../lib/format.js';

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
export function PayoutLines({ grade, snap, ready = true, criteria = null, dated = true }) {
  if (!grade || grade.state === 'unpriced') return null;
  if (grade.state === 'pending') return <span className="muted">Prices are being checked — a minute or two after the scan.</span>;
  if (grade.state === 'failed') return <span className="muted">The price check failed, so this pair has no prices on file.</span>;
  if (grade.state === 'noask') return <span className="muted">Nobody was selling this size on Alias or StockX on the day it arrived.</span>;
  const r = grade.row;
  return (
    <span className="pr-lines">
      {PLATFORMS.filter(({ key: k }) => !(snap?.fromGi && k !== 'alias')).map(({ key: k, label }) => (
        <span key={k} className={r.best === k || (r.best === 'tie' && r[k]) ? 'pr-win' : ''}>
          {label}: {r[k] ? <>sells at {money(r[k].salePrice)}, we get {money(r[k].payout)}</> : <span className="muted">no price found</span>}
          {k === 'stockx' && r.stockxInexact && r[k] ? <span className="pc-batch-warn" title="StockX matched a different listing for this style — check it"> ≈</span> : null}
        </span>
      ))}
      {grade.state === 'graded'
        ? <span className={`pr-chip ${ready ? grade.call : ''}`} title={ready ? gradeRule(criteria) : undefined}>{ready ? `${GRADE_LABEL[grade.call]} · ` : ''}{signed(grade.profit)} profit · {grade.roi.toFixed(1)}% return</span>
        : <span className="pr-chip">no cost entered — not rated yet</span>}
      {/* The EST day, never a slice of the UTC timestamp (CLAUDE.md: everything is EST). */}
      {dated && snap?.priced_at ? <span className="muted sm">prices from {estDate(snap.priced_at)}</span> : null}
      {/* No arrival record for this pair: rated on the Alias price PH has on file, and said so. */}
      {snap?.fromGi ? <span className="muted sm">from the Alias price on record for this pair — StockX was not recorded then</span> : null}
    </span>
  );
}

// The batch as a whole — the "finalized submission".
// `live` = the Review step of receiving: the box is still open, the prices are today's and
// were asked a moment ago, and the cost is typed on the card right below.
export function BatchPayoutCard({ summary: s, ready = true, criteria = null, children = null, live = false }) {
  // Nothing here was ever priced (a batch from before this existed): say nothing at all.
  if (!s || !s.pairs || s.unpriced === s.pairs) return null;
  const priced = s.pairs - s.pending - s.failed - s.unpriced;
  const withAsk = s.graded + s.nocost;
  return (
    <div className="card pr-card" data-payout-card="">
      <h3 className="rows-title">Was this a good buy? <span className="pr-when">{live ? 'at today’s prices' : s.fromGi === s.pairs ? 'first record' : 'when it arrived'}</span> <span className="muted">({s.pairs} pair{s.pairs === 1 ? '' : 's'})</span></h3>
      <p className="muted sm">
        What these pairs sell for on Alias (GOAT) and StockX after their fees, {live ? 'checked just now' : 'checked on the day they arrived'}.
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
      {s.fromGi > 0 && (
        <p className="muted sm" data-from-gi="">
          {s.fromGi === s.pairs ? 'These pairs' : `${s.fromGi} of these pairs`} arrived before prices were recorded on arrival, so {s.fromGi === 1 && s.pairs !== 1 ? 'it is' : 'they are'} rated
          on the Alias price on record for each pair. StockX was not recorded for {s.fromGi === 1 && s.pairs !== 1 ? 'it' : 'them'}.
        </p>
      )}
      {s.nocost > 0 && priced > 0 && (
        <p className="muted sm">
          {s.nocost} pair{s.nocost === 1 ? ' has' : 's have'} no cost entered, so {s.nocost === 1 ? 'it is' : 'they are'} left out of “We paid” and “Profit”.
          {live ? 'Type the cost on the shoe’s card below' : 'Once the cost is filled in on the Costs page'}, {live ? 'and ' : ''}{s.nocost === 1 ? 'it is' : 'they are'} rated here straight away.
        </p>
      )}
      {children}
    </div>
  );
}

// ---- Then and now (owner, 2026-12-08) -----------------------------------------------------
// "Maybe it was actually a good buy when it was bought, but the market will change after
// weeks … record the status from the day it was bought, but show a new decision" for the day
// it is looked up. So a pair carries TWO ratings, never one overwriting the other:
//   · When it arrived — from the snapshot of that day (item_payout_snapshots, never re-priced).
//     This is the verdict on the PURCHASE and it does not move with the market.
//   · Today — from today's prices (api/payout/today.js: the 12-hour quote cache, else asked
//     now). This is the verdict on HOLDING it, and it is the one that changes.
// A quote → the same shape purchaseGrade reads, so both ratings come out of one function.
const quoteSnap = (q) => (q ? { status: 'priced', alias_price: q.alias, stockx_ask: q.stockx, stockx_inexact: q.stockxInexact, priced_at: q.at } : null);
const keyOf = (sku, size) => `${String(sku || '').trim().toUpperCase()}|${String(size || '').trim()}`;

// One request per shoe + size at a time, shared for a minute: the card's effect can run
// twice on mount, and a live refresh re-renders it — neither should ask the server again.
const asking = new Map();
function askToday(sku, size) {
  const k = keyOf(sku, size);
  if (!asking.has(k)) {
    const p = api.payoutToday([{ sku, size }]);
    asking.set(k, p);
    const drop = () => setTimeout(() => { if (asking.get(k) === p) asking.delete(k); }, 60_000);
    p.then(drop, () => { if (asking.get(k) === p) asking.delete(k); });
  }
  return asking.get(k);
}

// What changed between the two ratings, in a sentence — or null when there is nothing to say.
export function movedSentence(then, now) {
  if (!then || !now || then.payout == null || now.payout == null) return null;
  const d = now.payout - then.payout;
  const money2 = money(Math.abs(d));
  const moved = Math.abs(d) < 0.005 ? 'The price has not moved since it arrived.'
    : d < 0 ? `We would get ${money2} less today than when it arrived.` : `We would get ${money2} more today than when it arrived.`;
  const flip = then.state === 'graded' && now.state === 'graded' && then.call !== now.call
    ? ` It was a ${GRADE_LABEL[then.call]} then; today it is a ${GRADE_LABEL[now.call]}.` : '';
  return moved + flip;
}

// One pair's card: both ratings. `item` = the pair (sku, size, cost, created_at), `snap` = its
// arrival snapshot or null. Today's prices are only asked for a pair that arrived on an
// EARLIER day (EST) — on the day it arrives the two are the same market.
export function ThenAndNow({ item, snap, criteria = null, ready = true, onSignOut }) {
  const arrivedDay = item?.created_at ? estDate(item.created_at) : '';
  const earlier = !!arrivedDay && arrivedDay < estToday();
  const k = keyOf(item?.sku, item?.size);
  const askable = earlier && !!String(item?.sku || '').trim() && !!String(item?.size || '').trim();
  const [today, setToday] = useState({ key: '', state: 'idle', quote: null });
  const mine = useRef('');
  useEffect(() => {
    if (!askable) { setToday({ key: k, state: 'idle', quote: null }); return undefined; }
    mine.current = k;
    setToday({ key: k, state: 'loading', quote: null });
    askToday(item.sku, item.size)
      .then((r) => {
        if (mine.current !== k) return;      // a slow answer for the previous pair
        const q = (r.quotes || []).find((x) => keyOf(x.sku, x.size) === k) || null;
        setToday({ key: k, state: q ? 'ok' : 'failed', quote: q });
      })
      .catch((e) => { if (e?.unauthorized) return onSignOut?.(); if (mine.current === k) setToday({ key: k, state: 'failed', quote: null }); });
    return () => { mine.current = ''; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, askable]);

  const thenSnap = snap || giSnapshot(item);
  const then = purchaseGrade(thenSnap, item?.cost, { criteria, receivedAt: item?.created_at });
  const nowSnap = today.key === k ? quoteSnap(today.quote) : null;
  const now = nowSnap ? purchaseGrade(nowSnap, item?.cost, { criteria }) : null;
  const showThen = then.state !== 'unpriced';
  if (!showThen && !askable) return null;
  return (
    <>
      {showThen && (
        <div data-verdict="then"><dt>Good buy?<span className="pr-when">{thenSnap?.fromGi ? ' first record' : ' when it arrived'}</span></dt><dd>
          <PayoutLines grade={then} snap={thenSnap} ready={ready} criteria={criteria} />
        </dd></div>
      )}
      {askable && (
        <div data-verdict="now"><dt>Good buy?<span className="pr-when"> today</span></dt><dd>
          {today.state === 'loading' ? <span className="muted">Checking today’s prices…</span>
            : today.state === 'failed' || !now ? <span className="muted">Today’s prices could not be read. The rating from when it arrived still stands.</span>
              : (
                <>
                  <PayoutLines grade={now} snap={nowSnap} ready={ready} criteria={criteria} dated={false} />
                  {/* "Since it arrived" is only said against a real arrival record. */}
                  {!thenSnap?.fromGi && movedSentence(showThen ? then : null, now) ? <div className="muted sm pr-moved">{movedSentence(then, now)}</div> : null}
                </>
              )}
        </dd></div>
      )}
    </>
  );
}

// A whole batch, today: asked on a tap (one price check per distinct shoe + size in it).
// Returns [todaySummary|null, state, run] — the summary is batchPayoutSummary over today's
// prices, so it lines up with the arrival summary cell for cell.
export function useBatchToday(items, criteria, onSignOut) {
  const [st, setSt] = useState({ state: 'idle', quotes: null, failed: 0 });
  const idsKey = (items || []).map((i) => i.id).join(',');
  // Which run is current: an answer for the batch that was open before must not land on this one.
  const runId = useRef(0);
  useEffect(() => { runId.current += 1; setSt({ state: 'idle', quotes: null, failed: 0 }); }, [idsKey]);
  async function run() {
    const mineRun = ++runId.current;
    const want = new Map();
    for (const it of items || []) {
      const sku = String(it.sku || '').trim().toUpperCase(); const size = String(it.size || '').trim();
      if (!sku || !size) continue;
      if (!want.has(sku)) want.set(sku, new Set());
      want.get(sku).add(size);
    }
    const styles = [...want.entries()];
    setSt({ state: 'loading', quotes: null, failed: 0 });
    const quotes = new Map(); let failed = 0;
    try {
      // 12 styles a request (the endpoint's cap), one request at a time.
      for (let i = 0; i < styles.length; i += 12) {
        const pairs = styles.slice(i, i + 12).flatMap(([sku, sizes]) => [...sizes].map((size) => ({ sku, size })));
        const r = await api.payoutToday(pairs);
        if (runId.current !== mineRun) return;
        for (const q of r.quotes || []) quotes.set(keyOf(q.sku, q.size), q);
        failed += (r.failed || []).length;
      }
      setSt({ state: 'ok', quotes, failed });
    } catch (e) {
      if (e?.unauthorized) return onSignOut?.();
      if (runId.current === mineRun) setSt({ state: 'failed', quotes: null, failed: 0, error: e?.message || '' });
    }
  }
  const summary = st.quotes
    ? batchPayoutSummary(items, (items || []).map((it) => {
      const q = st.quotes.get(keyOf(it.sku, it.size));
      return q ? { item_id: it.id, ...quoteSnap(q) } : null;
    }).filter(Boolean), { criteria })
    : null;
  return [summary, st, run];
}

// The batch card's "Today" block: the same three figures, and what moved.
export function BatchTodayBlock({ then, today, state, onRun, ready = true }) {
  const busy = state.state === 'loading';
  let changed = 0;
  if (then && today) for (const [id, g] of then.grades) { const n = today.grades.get(id); if (g.state === 'graded' && n?.state === 'graded' && g.call !== n.call) changed += 1; }
  const withAsk = today ? today.graded + today.nocost : 0;
  // LIKE FOR LIKE: only pairs that have a figure in BOTH — a pair with no arrival record
  // but a price today would otherwise be added to "today" alone and hide a real drop.
  let both = 0; let thenSum = 0; let nowSum = 0;
  if (then && today) for (const [id, g] of then.grades) {
    const n = today.grades.get(id);
    if (g.payout != null && n?.payout != null) { both += 1; thenSum += g.payout; nowSum += n.payout; }
  }
  const delta = both ? nowSum - thenSum : null;
  return (
    <div className="pr-today" data-payout-today="">
      <div className="pr-today-head">
        <b>Today</b>
        <span className="muted sm"> — the market moves after a pair arrives. The figures above are the record of the day these arrived; this is what they are worth now.</span>
        <button type="button" className="btn sm ghost" onClick={onRun} disabled={busy}>{busy ? 'Checking today’s prices…' : today ? 'Check again' : 'Check today’s prices'}</button>
      </div>
      {state.state === 'failed' && <div className="error mt">Today’s prices could not be read.{state.error ? ` ${state.error}` : ''}</div>}
      {today && (
        <>
          <dl className="pr-stats">
            <div><dt>We get today (after fees)</dt><dd>{withAsk ? money(today.payout) : '—'}<span className="muted sm"> · {withAsk} of {today.pairs} pair{today.pairs === 1 ? '' : 's'}</span></dd></div>
            <div><dt>We paid</dt><dd>{today.graded ? money(today.cost) : '—'}<span className="muted sm"> · {today.graded} with a cost</span></dd></div>
            <div><dt>Profit today</dt><dd className={today.graded ? (today.profit >= 0 ? 'up' : 'down') : ''}>{today.graded ? signed(today.profit) : '—'}{today.graded && today.roi != null ? <span className="muted sm"> · {today.roi.toFixed(1)}% return</span> : null}</dd></div>
          </dl>
          <p className="pr-tally">
            {today.graded > 0 && ready && (<>
              <span className="pr-chip buy">{today.buy} Good buy</span>
              <span className="pr-chip watch">{today.watch} Borderline</span>
              <span className="pr-chip pass">{today.pass} Bad buy</span>
            </>)}
            {today.nocost > 0 && <span className="pr-chip">{today.nocost} no cost entered</span>}
            {today.noask > 0 && <span className="pr-chip muted">{today.noask} no price found</span>}
            {state.failed > 0 && <span className="pr-chip muted">{state.failed} shoe{state.failed === 1 ? '' : 's'} not read</span>}
          </p>
          {delta != null && !then.fromGi && (
            <p className="muted sm pr-moved">
              {both < today.pairs ? `Comparing the ${both} pair${both === 1 ? '' : 's'} priced both times: ` : ''}
              {Math.abs(delta) < 0.005 ? 'the prices have not moved since arrival.'
                : delta < 0 ? `together they would bring ${money(Math.abs(delta))} less today than when they arrived.`
                  : `together they would bring ${money(Math.abs(delta))} more today than when they arrived.`}
              {ready && changed > 0 ? ` ${changed} pair${changed === 1 ? ' has' : 's have'} a different rating today.` : ''}
            </p>
          )}
        </>
      )}
    </div>
  );
}

// ---- On the receiving screen itself (owner, 2026-12-09) -----------------------------------
// "The decision should be seen on the inbound screen rather than the batch screen." The
// arrival snapshot is written a minute or two AFTER the box is submitted, so the person
// receiving never saw it. On the Review step the same question is answered while the box is
// still open: today's prices for every shoe + size in it (api/payout/today.js — the same two
// prices the snapshot will record, cache first), against the cost each pair is about to be
// saved with. Nothing is written; the snapshot worker still makes the record after submit.
//
// `pairs` = [{ sku, size }] as the pairs will be RECEIVED (men's code for a GS pair received as
// men's). Asked 700 ms after the list settles, so a SKU being retyped on a card is not looked
// up letter by letter; each shoe + size is asked once for the life of the screen.
// Returns [get(sku, size) → undefined (checking) | null (not read) | quote, retry].
export function useTodayQuotes(pairs, { enabled = true, onSignOut } = {}) {
  const [quotes, setQuotes] = useState(() => new Map());
  const asked = useRef(new Set());
  const [tick, setTick] = useState(0);
  const keys = [...new Set((pairs || []).filter((p) => String(p?.sku || '').trim().length >= 5 && String(p?.size || '').trim()).map((p) => keyOf(p.sku, p.size)))].sort();
  const sig = keys.join(',');
  useEffect(() => {
    if (!enabled) return undefined;
    const need = keys.filter((k) => !asked.current.has(k));
    if (!need.length) return undefined;
    const t = setTimeout(async () => {
      need.forEach((k) => asked.current.add(k));
      const bySku = new Map();
      for (const k of need) { const [sku, size] = k.split('|'); if (!bySku.has(sku)) bySku.set(sku, []); bySku.get(sku).push(size); }
      const styles = [...bySku.entries()];
      for (let i = 0; i < styles.length; i += 12) {   // 12 styles a request — the endpoint's cap
        const chunk = styles.slice(i, i + 12).flatMap(([sku, sizes]) => sizes.map((size) => ({ sku, size })));
        let got = [];
        try { got = (await api.payoutToday(chunk)).quotes || []; } catch (e) { if (e?.unauthorized) return onSignOut?.(); }
        const have = new Map(got.map((q) => [keyOf(q.sku, q.size), q]));
        setQuotes((m) => { const n = new Map(m); for (const c of chunk) { const k = keyOf(c.sku, c.size); n.set(k, have.get(k) || null); } return n; });
      }
      return undefined;
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, enabled, tick]);
  const get = (sku, size) => quotes.get(keyOf(sku, size));
  // Ask again for what could not be read (an outage, a rate limit) — not for what was.
  const retry = () => {
    for (const [k, q] of quotes) if (q === null) asked.current.delete(k);
    setQuotes((m) => new Map([...m].filter(([, q]) => q !== null)));
    setTick((n) => n + 1);
  };
  return [get, retry];
}

// One shoe + size on the Review step, from useTodayQuotes' answer and the cost it will be saved with.
export function liveGrade(quote, cost, criteria) {
  if (quote === undefined) return { state: 'pending' };
  if (quote === null) return { state: 'failed' };
  return purchaseGrade(quoteSnap(quote), cost, { criteria });
}
export function LivePayoutChip({ grade, ready = true }) {
  if (grade?.state === 'pending') return <span className="pr-chip muted">checking prices…</span>;
  if (grade?.state === 'failed') return <span className="pr-chip muted" title="Today’s prices could not be read just now. It does not mean the shoe is not selling.">prices not read</span>;
  if (grade?.state === 'noask') return <span className="pr-chip muted" title="Nobody is selling this size on Alias or StockX today, so there is no price to go by.">no price found</span>;
  return <PayoutChip grade={grade} ready={ready} />;
}
