// "Which platform does each size sell best on?" — the Payout Calculator's per-size view.
//
// The one-pair view answers for the size in your hand. This answers for the whole run:
// size 8 can pay more on StockX while size 9 of the same shoe pays more on Alias, and
// you only see that with every size side by side. Each size's LOWEST ASK on both
// platforms goes through the same payout maths (calcPayout: the platform's fee comes off
// the ask) against the ONE final cost from the Store cost step above — the shelf price,
// tax, tip, shipping and gift card are the same whichever size you pick up.
//
// Prices come from api/payout/batch.js — the endpoint batch analysis already uses, so a
// size here and a size there can never be priced by two code paths that disagree.
// Fetched on a tap, not on look-up: it's one StockX call per size against a shared
// daily quota, and the one-pair lookup shouldn't wait on thirty of them.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { platformBySize, judgeNumbers, PLATFORMS, DEFAULT_FEE_PCT, rankBySpeed, sales30Text, suggestQty, heldOf, buyRuleSentence, cleanCriteria } from '../lib/payout.js';
import { BasisChip } from './common.jsx';

const money = (v) => `${Number(v) < 0 ? '−' : ''}$${Math.abs(Number(v || 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (v) => `${Number(v || 0).toFixed(1)}%`;
// Alias reports 0 for a size with no listing, so 0 reads as "no ask" here too.
const ask = (v) => (v == null || Number(v) <= 0 ? null : Number(v));
// The batch endpoint prices up to 24 sizes per style per request.
const CHUNK = 24;
const LABEL = Object.fromEntries(PLATFORMS.map((p) => [p.key, p.label]));

// `sizes` is `[{ size, cost? }]`. A size's own cost wins over `finalCost` — the PH grid
// passes what those pairs landed at; the calculator passes one cost for any size.
// `compact` drops the intro and footnote for the PH grid, where it sits under a table.
// `hierarchy` (PH): Alias is priced by the 8-level pricing hierarchy — the GI column's
// number, With You when consigned is empty — instead of the lowest ask on `basis`.
//
// `quick` (the calculator, 2026-12-08, Alex's ask): the "Quick view — all sizes" table —
// ask and payout on each platform, the best one, profit a pair, and the row tinted by the
// buy call for THAT size (green Buy · amber Watch · red Pass, judged by `criteria` on the
// money alone). `auto` prices the run by itself as soon as a shoe is looked up instead of
// waiting for the button; the lookup above never waits on it.
export function PlatformBySize({ sku, sizes: sizeRows, basis, hierarchy = false, finalCost = 0, fees = DEFAULT_FEE_PCT, currentSize, onPickSize, onSignOut, compact = false, title = 'Best platform by size', quick = false, auto = false, criteria = null, criteriaReady = true, onSales, onStock }) {
  const [quotes, setQuotes] = useState(null);   // [{ size, alias, stockx, stockxInexact }]
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sxNote, setSxNote] = useState('');
  // Quick view (Alex, 2026-12-10): how often each size sells on the market, read beside the
  // prices — { [size]: summary | null }. null (the whole thing) = the server did not look.
  const [sales, setSales] = useState(null);
  // The size run, smallest to biggest, is how the table opens (owner, 2026-12-10: "revert it to
  // the original arrangement"); fastest-selling-first is one tap away.
  // What we already have of each size (owner, 2026-12-10): Shopify's for-sale count and the
  // pairs bought and not scanned in — { shopify, shopifyError?, incoming } · null = not read yet ·
  // false = the server answered without looking (an older server).
  const [stock, setStock] = useState(null);
  const [sort, setSort] = useState('size');    // 'size' = the size run · 'speed' = fastest size first

  // A new shoe or a new Alias basis makes every number here a statement about something
  // else — drop them rather than leave a stale table looking current.
  const key = `${sku || ''}|${basis}`;
  // Which shoe + basis the run in flight belongs to: a slow answer for the previous shoe
  // must not land under the next one.
  const keyRef = useRef(key);
  keyRef.current = key;
  useEffect(() => { setQuotes(null); setSales(null); setStock(null); setError(''); setSxNote(''); setBusy(false); }, [key]);
  // The calculator's decision card reads the same sales (which size is fastest) — handed up.
  const onSalesRef = useRef(onSales);
  onSalesRef.current = onSales;
  useEffect(() => { onSalesRef.current?.(sales); }, [sales]);
  const onStockRef = useRef(onStock);
  onStockRef.current = onStock;
  useEffect(() => { onStockRef.current?.(stock); }, [stock]);
  const speed = useMemo(() => (sales ? rankBySpeed(sales) : null), [sales]);

  const sizes = useMemo(() => (sizeRows || []).map((r) => String(r.size)), [sizeRows]);
  const costBySize = useMemo(() => new Map((sizeRows || []).map((r) => [String(r.size), r.cost ?? null])), [sizeRows]);
  const rows = useMemo(
    () => (quotes ? platformBySize(quotes.map((q) => ({ ...q, cost: costBySize.get(q.size) })), finalCost, fees) : null),
    [quotes, costBySize, finalCost, fees],
  );
  // Fastest size first, when asked and known. A size whose sales could not be read keeps its
  // place in the size run, after the ranked ones — unknown is not "slowest".
  const shown = useMemo(() => {
    if (!rows || !quick || sort !== 'speed' || !speed?.size) return rows;
    const at = new Map(rows.map((r, i) => [r.size, i]));
    return [...rows].sort((a, b) => {
      const x = speed.get(String(a.size)); const y = speed.get(String(b.size));
      if (x && y) return y.n - x.n || at.get(a.size) - at.get(b.size);
      if (x || y) return x ? -1 : 1;
      return at.get(a.size) - at.get(b.size);
    });
  }, [rows, quick, sort, speed]);
  const costed = (r) => Number(r.cost) > 0;
  const anyUncosted = (rows || []).some((r) => !costed(r) && r.best);

  const tally = useMemo(() => {
    const t = { alias: 0, stockx: 0, tie: 0, none: 0 };
    for (const r of rows || []) t[r.best || 'none'] += 1;
    return t;
  }, [rows]);

  async function run() {
    if (!sku || !sizes.length) return;
    const mine = key;
    const stale = () => keyRef.current !== mine;
    setBusy(true); setError(''); setSxNote('');
    try {
      const all = sizes;
      const alias = new Map();
      const sx = new Map();
      let sxConfigured = false;
      let sxError = '';
      let sold = null;
      let own = null;
      // Sequential chunks: the endpoint de-duplicates by style, so a long size run is
      // split across requests rather than across entries of one.
      for (let i = 0; i < all.length; i += CHUNK) {
        const res = await api.payoutBatch([{ sku, sizes: all.slice(i, i + CHUNK) }], basis === 'consigned', { hierarchy, sales: quick, stock: quick });
        if (stale()) return;
        const q = res.quotes?.[String(sku).toUpperCase()] || Object.values(res.quotes || {})[0];
        if (!q) continue;
        if (q.alias?.error) setError(q.alias.error);
        if (q.marketSales && typeof q.marketSales === 'object') sold = { ...(sold || {}), ...q.marketSales };
        if (q.ownStock && typeof q.ownStock === 'object') {
          const o = q.ownStock;
          own = own || { shopify: {}, incoming: {}, shopifyError: '' };
          // One chunk unreadable makes the whole column unreadable — half a count is not a count.
          if (o.shopify && own.shopify) Object.assign(own.shopify, o.shopify); else { own.shopify = null; own.shopifyError = o.shopifyError || own.shopifyError || 'Shopify could not be read just now.'; }
          if (o.incoming && own.incoming) Object.assign(own.incoming, o.incoming); else own.incoming = null;
        }
        for (const r of q.alias?.results || []) alias.set(String(r.size), r);
        sxConfigured = sxConfigured || !!q.stockx?.configured;
        if (q.stockx?.error) sxError = q.stockx.error;
        for (const r of q.stockx?.results || []) sx.set(String(r.size), r);
      }
      setSales(sold);
      setStock(own || false);   // false = the server answered and did not look (null = not known yet)
      setQuotes(all.map((s) => ({
        size: s,
        alias: ask(hierarchy ? alias.get(s)?.alias_price : alias.get(s)?.lowest_listing),
        aliasBasis: hierarchy ? alias.get(s)?.alias_basis || null : null,
        stockx: ask(sx.get(s)?.lowest_ask),
        stockxInexact: !!sx.get(s)?.inexact,
      })));
      // Said, not left as a column of dashes: "StockX has no ask" and "we couldn't ask
      // StockX" are opposite answers.
      if (!sxConfigured) setSxNote('StockX prices aren’t configured on this server — only Alias is compared.');
      else if (sxError) setSxNote(sxError);
    } catch (e) {
      if (e.unauthorized) return onSignOut?.();
      if (!stale()) setError(e.message);
    } finally { if (!stale()) setBusy(false); }
  }

  // `auto`: price the whole run once per shoe + basis, as soon as its sizes are known.
  const sizeKey = sizes.join(',');
  useEffect(() => {
    if (auto && sku && sizes.length) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, key, sizeKey]);

  if (!sku || !sizes.length) return null;
  const anyInexact = (rows || []).some((r) => r.stockxInexact && r.stockx);

  return (
    <div className="pc-bysize">
      <div className="pc-h-row">
        <h3 className="pc-h">{title}</h3>
        <button type="button" className="btn ghost sm" onClick={run} disabled={busy}>
          {busy ? 'Pricing every size…' : quotes ? 'Refresh' : auto ? 'Try again' : 'Compare every size'}
        </button>
      </div>
      {!compact && quick && (
        <p className="muted sm pc-bysize-intro">
          Lowest ask on Alias ({basis === 'with_you' ? 'With You' : 'Consigned'}) and StockX for every size, what each pays after its fee,
          the better platform, and the profit a pair against the final cost above.
        </p>
      )}
      {!compact && !quick && (
        <p className="muted sm pc-bysize-intro">
          Each size’s lowest ask on Alias ({basis === 'with_you' ? 'With You' : 'Consigned'}) and StockX,
          less that platform’s fee, less the final cost above — so you know where to list each size.
        </p>
      )}

      {error && <div className="error mt">{error}</div>}
      {sxNote && <div className="notice mt">{sxNote}</div>}

      {/* The run is still being priced: hold its place with one line a size, so the table
          arriving doesn't jump the page under someone reading it (the Store cost boxes now sit
          above the table, so they no longer move). */}
      {quick && busy && !rows && (
        <div className="pc-quick-wrap" aria-hidden="true">
          <p className="pc-bysize-tally sm muted">Pricing {sizes.length} size{sizes.length === 1 ? '' : 's'}…</p>
          <div className="pc-quick">
            {sizes.map((sz) => (
              <div key={sz} className="pc-quick-row pending">
                <span className="pc-quick-size">{sz}</span><span>…</span><span>…</span><span>…</span><span>…</span><span>…</span><span /><span /><span /><span /><span />
              </div>
            ))}
          </div>
        </div>
      )}
      {rows && (
        <>
          <p className="pc-bysize-tally sm">
            <b>Alias</b> wins {tally.alias} size{tally.alias === 1 ? '' : 's'} · <b>StockX</b> wins {tally.stockx}
            {tally.tie ? ` · ${tally.tie} tied` : ''}
            {tally.none ? ` · ${tally.none} with no ask on either` : ''}
          </p>
          {anyUncosted && (
            <p className="muted sm">
              {compact
                ? 'Sizes with no cost on file rank by payout — fill the cost on the Costs page to see profit.'
                : 'Enter a shelf price above to see profit — until then this ranks by payout, which picks the same platform.'}
            </p>
          )}
          {quick && speed?.size > 1 && (
            <div className="pc-quick-sort">
              <span className="muted sm">Order</span>
              <div className="seg">
                <button type="button" className={`seg-btn ${sort === 'size' ? 'on' : ''}`} aria-pressed={sort === 'size'} onClick={() => setSort('size')}>By size</button>
                <button type="button" className={`seg-btn ${sort === 'speed' ? 'on' : ''}`} aria-pressed={sort === 'speed'} onClick={() => setSort('speed')}>Fastest selling first</button>
              </div>
            </div>
          )}
          {quick
            ? <QuickTable rows={shown} onPickSize={onPickSize} currentSize={currentSize} criteria={criteria} criteriaReady={criteriaReady} sales={sales} speed={speed} stock={stock} />
            : <BySizeTable rows={rows} onPickSize={onPickSize} currentSize={currentSize} />}
          {anyInexact && (
            <p className="muted sm mt">≈ StockX matched a different listing than this exact style for that size — check it before trusting it.</p>
          )}
          <p className="pc-note muted sm">
            Profit is after the platform fee ({PLATFORMS.map((p) => `${p.label} ${pct(fees[p.key])}`).join(', ')}){compact
              ? `, against each size’s cost on file. ${hierarchy ? 'Alias priced like the GI column (GI Consigned → GI With You → Lowest …); StockX lowest ask.' : `Alias ${basis === 'with_you' ? 'With You' : 'Consigned'} lowest ask.`}`
              : quick
                ? ` and uses the market price — markup isn’t applied here. Green = Buy, amber = Watch, red = Pass against the purchasing criteria${sales ? ', market sales included' : ' (profit and ROI; market sales were not read for this run)'}. “Sold 30d” = that size’s sales on GOAT / Alias in the last 30 days (~ = worked out from its pace, when it sells faster than the 200 sales Alias returns). ${buyRuleSentence(criteria)}${stock ? ' “Shopify” = pairs of that size for sale on Shopify right now; “In transit” = pairs shipped by a supplier or on an online order, not scanned in yet (“bought” = paid for, not shipped yet; “approved” = approved to buy, not bought). The suggested number is already less Shopify, in transit and bought.' : ''} Tap a size for its full call.`
                : ' and uses the market price — markup isn’t applied here. Tap a size to load it into the calculator.'}
          </p>
        </>
      )}
    </div>
  );
}

// The rows themselves — shared by the calculator/PH-grid view above and the Platform
// Profit report, so a size reads the same wherever it's shown. `rows` come from
// platformBySize(); a row's `qty` (report only) prints beside its size.
export function BySizeTable({ rows, onPickSize, currentSize }) {
  const Row = onPickSize ? 'button' : 'div';
  return (
    <div className="pc-bysize-table" role="table" aria-label="Best platform by size">
      <div className="pc-bysize-row head" role="row">
        <span role="columnheader">Size</span>
        <span role="columnheader">Alias</span>
        <span role="columnheader">StockX</span>
        <span role="columnheader">Sell on</span>
      </div>
      {rows.map((r) => (
        // A row is a button only where tapping it does something (the calculator
        // loads that size); on the PH grid it's a plain row.
        <Row key={r.size} role="row"
          {...(onPickSize ? { type: 'button', title: 'Price this size in the calculator above', onClick: () => onPickSize(r.size) } : {})}
          className={`pc-bysize-row${onPickSize ? ' pickable' : ''}${String(r.size) === String(currentSize) ? ' current' : ''}`}>
          <span role="cell" className="pc-bysize-size">{r.size}{r.qty ? <span className="muted sm pc-bysize-qty"> ×{r.qty}</span> : null}</span>
          {PLATFORMS.map(({ key: k }) => {
            const p = r[k];
            const hasCost = Number(r.cost) > 0;
            // Green means "take it", not "the less bad of two": the better platform on a
            // size that loses money either way is outlined, never tinted green.
            return (
              <span role="cell" key={k} className={`pc-bysize-cell${r.best === k ? (hasCost && p && p.profit < 0 ? ' win loss' : ' win') : ''}`}>
                {p ? (
                  <>
                    <span className="pc-bysize-ask">
                      {money(p.salePrice)}{k === 'alias' && r.aliasBasis ? <> <BasisChip basis={r.aliasBasis} /></> : null}{k === 'stockx' && r.stockxInexact ? <span className="pc-batch-warn" title="StockX matched a different listing for this style"> ≈</span> : null}
                    </span>
                    <span className={`pc-bysize-profit ${hasCost ? (p.profit >= 0 ? 'up' : 'down') : 'muted'}`}>
                      {hasCost ? `${money(p.profit)} · ${pct(p.roi)}` : `pays ${money(p.payout)}`}
                    </span>
                  </>
                ) : <span className="muted">no ask</span>}
              </span>
            );
          })}
          <span role="cell" className="pc-bysize-best">
            {r.best === 'tie' ? <span className="muted">Either</span>
              : r.best ? (
                <>
                  <b>{LABEL[r.best]}</b>
                  {r.edge != null && <span className="muted sm">+{money(r.edge)}</span>}
                </>
              ) : <span className="muted">—</span>}
          </span>
        </Row>
      ))}
    </div>
  );
}

const CALL = { buy: 'Buy', watch: 'Watch', pass: 'Pass' };
const usd0 = (v) => `${Number(v) < 0 ? '−' : ''}$${Math.abs(Math.round(Number(v) || 0)).toLocaleString('en-US')}`;

// One size's call in the quick view: the purchasing criteria on the best platform's profit
// and ROI at the market price — and, when the run's market sales were read (`sales` is the
// map, not null), on that size's sales too: unread sales hold a Buy at Watch, as on the card.
export function quickCall(r, criteria, criteriaReady, sales) {
  const hasCost = Number(r.cost) > 0;
  // A tie pays the same either way, so either platform's numbers are the answer.
  const top = r.best === 'tie' ? r.alias : r.best ? r[r.best] : null;
  if (!hasCost || !top) return { top, call: null, hasCost, money: null };
  const opts = sales ? { market: sales[String(r.size)] ?? null } : {};
  let call = judgeNumbers({ profit: top.profit, roi: top.roi }, criteria, opts).call;
  // The money half alone — what the call would be if the sales were no obstacle.
  let money = sales ? judgeNumbers({ profit: top.profit, roi: top.roi }, criteria).call : call;
  // The saved rule not read yet: never a green light under a rule nobody set.
  if (!criteriaReady) { if (call === 'buy') call = 'watch'; if (money === 'buy') money = 'watch'; }
  return { top, call, hasCost, money };
}

// The calculator's quick view: one line a size, the columns the floor reads off —
// Size · Sold 30d · Alias ask · StockX ask · Alias payout · StockX payout · Best ·
// Profit / pair · Buy (how many pairs). The row carries that size's buy call as its colour.
// The call needs a cost, so until a shelf price is typed the rows are plain, Profit reads
// "—" and no number of pairs is suggested.
export function QuickTable({ rows, onPickSize, currentSize, criteria, criteriaReady = true, sales = null, speed = null, stock = null }) {
  const Row = onPickSize ? 'button' : 'div';
  const shareOn = cleanCriteria(criteria).buySharePct > 0;
  const lines = rows.map((r) => {
    const j = quickCall(r, criteria, criteriaReady, sales);
    const m = sales ? sales[String(r.size)] ?? null : null;
    // Sales not read for this size: its call is held at Watch for that alone, so the number of
    // pairs is "not known" when it makes the money — not "0".
    return { r, ...j, m, sp: speed?.get(String(r.size)) || null, buy: sales ? suggestQty(m == null ? j.money : j.call, m, criteria, stock ? heldOf(ownStockOf(stock, r.size)) : undefined) : { qty: null, state: 'off' } };   // sales never looked at (an older server): no number, not "?"
  });
  // The whole run: pairs to buy, what they cost and what they should make.
  const picks = lines.filter((l) => l.buy.qty > 0);
  const total = picks.reduce((t, l) => ({ pairs: t.pairs + l.buy.qty, cost: t.cost + l.buy.qty * Number(l.r.cost), profit: t.profit + l.buy.qty * l.top.profit }), { pairs: 0, cost: 0, profit: 0 });
  const anyCall = lines.some((l) => l.call);
  const unread = lines.filter((l) => l.buy.state === 'unknown').length;
  return (
    <div className="pc-quick-wrap">
      {shareOn && sales && anyCall && (
        <p className="pc-quick-total" data-suggested-total="">
          {total.pairs > 0 ? (
            <>
              <b>Suggested buy: {total.pairs} pair{total.pairs === 1 ? '' : 's'}</b> over {picks.length} size{picks.length === 1 ? '' : 's'}
              {' '}· {usd0(total.cost)} to buy · about {usd0(total.profit)} profit
            </>
          ) : lines.some((l) => l.buy.state === 'covered')
            ? <><b>Suggested buy: none</b> — we already have enough of every size worth buying.</>
            : <><b>Suggested buy: none</b> — no size meets the purchasing criteria at this cost.</>}
          {unread ? <span className="muted"> · {unread} size{unread === 1 ? '' : 's'} not counted ({lines.some((l) => l.buy.why === 'stock') ? 'our stock not read' : 'sales not read'})</span> : null}
        </p>
      )}
      <div className="pc-quick" role="table" aria-label="Quick view — all sizes">
        <div className="pc-quick-row head" role="row">
          <span role="columnheader">Size</span>
          <span role="columnheader" title="Sales of this size on GOAT / Alias in the last 30 days">Sold 30d</span>
          <span role="columnheader">Alias</span>
          <span role="columnheader">StockX</span>
          {/* On a phone these sit directly under "Alias" / "StockX", so the name is dropped. */}
          <span role="columnheader"><span className="pc-quick-hp">Alias </span>payout</span>
          <span role="columnheader"><span className="pc-quick-hp">StockX </span>payout</span>
          <span role="columnheader">Best</span>
          <span role="columnheader">Profit / pair</span>
          <span role="columnheader" title="Suggested number of pairs to buy">Buy</span>
          <span role="columnheader" title="Pairs of this size for sale on Shopify right now">Shopify</span>
          <span role="columnheader" title="Pairs of this size on supplier orders, shipped and not yet arrived">In transit</span>
        </div>
        {lines.map(({ r, top, call, hasCost, m, sp, buy }) => {
          const wins = (k) => r.best === k || (r.best === 'tie' && !!r[k]);
          const sold = sales30Text(m);
          return (
            <Row key={r.size} role="row" data-size={r.size} data-call={call || undefined}
              {...(onPickSize ? { type: 'button', title: 'Show the full call for this size', onClick: () => onPickSize(r.size) } : {})}
              className={`pc-quick-row${call ? ` ${call}` : ''}${onPickSize ? ' pickable' : ''}${String(r.size) === String(currentSize) ? ' current' : ''}`}>
              <span role="cell" className="pc-quick-size">{r.size}</span>
              <span role="cell" className="pc-quick-sold" data-rank={sp?.rank || undefined}>
                {sold != null ? (
                  <>
                    <span className="pc-quick-sold-n"><span className="pc-quick-ph">Sold </span>{sold}<span className="pc-quick-ph"> in 30 days</span>{sp && sp.of > 1 && sp.rank === 1 && sp.n > 0 ? <span className="pc-quick-fast" title="The fastest selling size of this shoe"> Fastest</span> : null}</span>
                    {/* How it compares with the fastest size of this shoe. */}
                    {sp ? <span className="pc-quick-bar" aria-hidden="true"><span style={{ width: `${Math.max(sp.n > 0 ? 4 : 0, Math.round(sp.share * 100))}%` }} /></span> : null}
                  </>
                ) : <span className="muted">{sales ? <><span className="pc-quick-ph">Sales </span>not read</> : '—'}</span>}
              </span>
              {PLATFORMS.map(({ key: k }) => (
                <span role="cell" key={`a-${k}`} className="pc-quick-ask">
                  {r[k] ? <>{money(r[k].salePrice)}{k === 'stockx' && r.stockxInexact ? <span className="pc-batch-warn" title="StockX matched a different listing for this style"> ≈</span> : null}</>
                    : <span className="muted">—</span>}
                </span>
              ))}
              {PLATFORMS.map(({ key: k }) => (
                <span role="cell" key={`p-${k}`} className={`pc-quick-pay${wins(k) ? ' win' : ''}`}>
                  {r[k] ? money(r[k].payout) : <span className="muted">—</span>}
                </span>
              ))}
              <span role="cell" className="pc-quick-best">
                {r.best === 'tie' ? 'Either' : r.best ? <>{LABEL[r.best]} ✓</> : <span className="muted">—</span>}
              </span>
              <span role="cell" className="pc-quick-profit">
                {hasCost && top ? (
                  <>
                    <b>{money(top.profit)}</b>
                    {call ? <span className="pc-quick-call">{CALL[call]}</span> : null}
                  </>
                ) : <span className="muted">—</span>}
              </span>
              <span role="cell" className={`pc-quick-buy${buy.qty > 0 ? ' go' : ''}`}
                title={buy.state === 'ok' ? `${buy.qty} pair${buy.qty === 1 ? '' : 's'}${buy.capped ? ' — the most allowed for one size' : ''}` : buy.state === 'covered' ? `We already have ${buy.held} (Shopify + in transit + on order) — ${buy.target} is the most to hold` : buy.state === 'unknown' ? (buy.why === 'stock' ? 'Our stock could not be read, so no number is suggested' : 'Sales not read, so no number is suggested') : buy.state === 'nosales' ? 'No market sales in 30 days' : undefined}>
                {buy.qty > 0 ? <><span className="pc-quick-ph">Buy </span><b>{buy.qty}</b></>
                  : buy.state === 'notbuy' || buy.state === 'nosales' || buy.state === 'covered' ? <><span className="pc-quick-ph">Buy </span>0</>
                    : buy.state === 'unknown' ? <><span className="pc-quick-ph">Buy </span>?</>
                      : <span className="muted">—</span>}
              </span>
              <OwnStockCells stock={stock} size={r.size} />
            </Row>
          );
        })}
      </div>
    </div>
  );
}

// What we already have of one size — the last two cells of a quick-view row. Shopify's number
// is Shopify's (for sale on active listings); unreadable is "?", never 0.
export function ownStockOf(stock, size) {
  if (!stock) return null;
  const k = String(size);
  return {
    shop: stock.shopify ? stock.shopify[k] ?? null : null, shopErr: stock.shopify ? '' : (stock.shopifyError || 'Shopify could not be read'),
    inc: stock.incoming ? stock.incoming[k] ?? null : null, incErr: !stock.incoming,
  };
}
function OwnStockCells({ stock, size }) {
  const o = ownStockOf(stock, size);
  if (!o) return (<><span role="cell" className="pc-quick-own muted">—</span><span role="cell" className="pc-quick-own muted">—</span></>);
  const { shop, inc } = o;
  return (
    <>
      <span role="cell" className={`pc-quick-own${shop?.qty > 0 ? ' has' : ''}`} data-shopify={shop ? shop.qty : undefined}
        title={o.shopErr || (shop && !shop.listed ? 'This size is not on an active Shopify listing' : shop ? `${shop.qty} for sale on Shopify` : undefined)}>
        <span className="pc-quick-ph">Shopify </span>{shop ? shop.qty : '?'}
      </span>
      <span role="cell" className={`pc-quick-own${inc?.transit > 0 || inc?.ordered > 0 ? ' has' : ''}`} data-transit={inc ? inc.transit : undefined}
        title={o.incErr ? 'Orders could not be read' : inc ? `${inc.transit} shipped by a supplier or on an online order, not scanned in yet${inc.ordered ? ` · ${inc.ordered} bought, not shipped yet` : ''}${inc.approved ? ` · ${inc.approved} approved to buy, not bought (not taken off the suggestion)` : ''}` : undefined}>
        <span className="pc-quick-ph">In transit </span>{inc ? inc.transit : '?'}
        {inc?.ordered > 0 ? <span className="pc-quick-ordered"> +{inc.ordered} bought</span> : null}
        {inc?.approved > 0 ? <span className="pc-quick-ordered"> +{inc.approved} approved</span> : null}
      </span>
    </>
  );
}
