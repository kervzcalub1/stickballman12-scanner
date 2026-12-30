// GOAT-only cross-check — the section on Order Ledger (docs/context/order-ledger.md).
// A GOAT sale normally arrives in Shopify as an order. A pair marked GOAT-only is sold on GOAT
// without Shopify. This list reads our GOAT orders, looks for each one in Shopify, and when
// Shopify does not have it, looks for a GOAT-only pair of ours of that shoe and size.
// Read-only: the only thing a person can do here is run the check and mark an order as looked at.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useLive } from '../hooks.js';
import { estDate, estTime } from '../lib/format.js';
import { statusLabel } from '../statuses.js';
import { VERDICT_LABEL, VERDICT_WORDS, LOOKBACK_DAYS } from '../lib/ledgerGoat.js';

const at = (t) => (t ? `${estDate(t)} ${estTime(t)} EST` : '');
const CHANNEL = { goat: 'GOAT', flight_club: 'Flight Club', sneakers_dot_com: 'Sneakers.com' };
const shoe = (r) => <>{r.name || r.sku || 'Unknown shoe'}{r.name && r.sku ? <div className="muted xs">{r.sku}</div> : null}</>;
const orderCell = (r) => <><b>{r.alias_order_id}</b><div className="muted xs">{CHANNEL[r.channel] || 'GOAT'} · sold {at(r.sold_at)}</div></>;

function Pairs({ r }) {
  if (!r.pairs?.length) return r.verdict === 'no_pair' ? <span className="muted">We have no pair of this shoe and size.</span> : null;
  return (
    <ul className="ots-holds" style={{ fontSize: 13 }}>
      {r.pairs.map((p) => <li key={p.vin}><span className="vin">{p.vin}</span> · {statusLabel(p.status)}{p.goat_only ? ' · marked GOAT-only' : ' · not marked GOAT-only'}</li>)}
    </ul>
  );
}

// One order that needs a person: what we found, our pairs, and "I have looked at this".
function NeedsRow({ r, busy, onReviewed }) {
  const [note, setNote] = useState('');
  return (
    <tr data-testid="goat-needs-row">
      <td>{orderCell(r)}</td>
      <td>{shoe(r)}</td>
      <td>{r.size || '—'}</td>
      <td><b className="iix-bad">{VERDICT_LABEL[r.verdict]}</b><div className="muted xs">{VERDICT_WORDS[r.verdict]}</div></td>
      <td><Pairs r={r} /></td>
      <td>
        <div className="ots-note">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note: what you found" aria-label={`Note for GOAT order ${r.alias_order_id}`} />
          <button type="button" className="btn ghost sm" disabled={busy || !note.trim()} onClick={() => onReviewed(r.alias_order_id, note)}>I have looked at this order</button>
        </div>
      </td>
    </tr>
  );
}

export function LedgerGoatCheck({ onSignOut, onGuide }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [actErr, setActErr] = useState('');   // a button that did not go through (the next good read must not wipe it)
  const [busy, setBusy] = useState(false);
  const [showFine, setShowFine] = useState(false);
  const [only, setOnly] = useState('');

  const fail = (x) => { if (x.unauthorized) return onSignOut?.(); return setErr(x.message); };
  // Only the newest question's answer is shown: a slow earlier one must not put an older list back.
  const asked = useRef(0);
  async function load() {
    const mine = (asked.current += 1);
    try {
      const r = await api.orderLedgerGoat();
      if (mine !== asked.current) return;
      setData((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r)); setErr('');
    } catch (x) { if (mine === asked.current) fail(x); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['goat_order_checks'], load, { mount: false, minGap: 5000 });
  // While a check runs on the server, ask again every few seconds until it has finished.
  const running = !!data?.running;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(body) {
    setBusy(true); setActErr('');
    try { await api.orderLedgerGoatAct(body); await load(); }
    catch (x) {
      if (x.unauthorized) onSignOut?.();
      // The order may be settled already: show the list as it is now, and keep the reason on the screen.
      else { setActErr(x.message || 'That could not be saved.'); await load(); }
    } finally { setBusy(false); }
  }

  const state = data?.state;
  const count = (v) => (data?.counts || []).filter((c) => c.verdict === v).reduce((n, c) => n + c.n, 0);
  const pendingAll = count('waiting') + count('unknown') + count('new');
  const fine = (data?.fine || []).filter((r) => !only || r.verdict === only);
  const fineKinds = [...new Set((data?.fine || []).map((r) => r.verdict))];

  // What the "?" guide of the page needs to know (src/lib/help/orderLedgerPage.js). Plain values only.
  const guideJson = JSON.stringify({ loaded: !!data, error: !!err, actError: !!actErr, running, problem: !!state?.lastError && !running, needs: data?.needs?.length || 0 });
  useEffect(() => { onGuide?.(JSON.parse(guideJson)); }, [guideJson]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="card" data-testid="goat-check">
      <h3>GOAT orders that Shopify does not have</h3>
      <p className="muted sm">A GOAT sale normally arrives in Shopify as an order. A pair that is marked GOAT-only is sold on GOAT without Shopify. This list reads our GOAT orders of the last {LOOKBACK_DAYS} days and looks for each one in Shopify. When Shopify does not have an order, it looks for a pair of ours of that shoe and size that is marked GOAT-only. Nothing is changed on GOAT, on Shopify or on any pair.</p>
      {actErr && <div className="error mt" role="alert" data-testid="lgc-act-error">{actErr} <button type="button" className="btn ghost sm" onClick={() => setActErr('')}>OK</button></div>}
      {err && <div className="error mt" role="alert" data-testid="lgc-error">{err}{data ? ' The list below may be out of date.' : ''} <button type="button" className="btn ghost sm" onClick={load}>↻ Try again</button></div>}
      {!data ? (!err && <p className="muted" data-testid="lgc-loading">Loading the GOAT orders…</p>) : (
        <>
          <p className="mt" data-testid="lgc-status">
            {running ? 'A check is running now. This list updates by itself when it has finished.'
              : state?.lastAt ? `The last check finished at ${at(state.lastAt)}. It read ${state.read ?? 0} GOAT order${state.read === 1 ? '' : 's'} and looked at ${state.checked ?? 0} that could still change.`
                : 'No check has run yet.'}
            {!data.enabled && data.allowed && ' This server does not run the check by itself. Press Check now to run it once.'}
            {!data.allowed && ' This server does not read GOAT orders. The check runs on the production server.'}
          </p>
          {state?.left > 0 && !running && <div className="muted small mt" data-testid="lgc-left">{state.left} more order{state.left === 1 ? ' is' : 's are'} still waiting to be looked at. The next check takes {state.left === 1 ? 'it' : 'them'} first.</div>}
          {state?.lastError && !running && <div className="error mt" data-testid="lgc-problem">The last check had a problem: {state.lastError}</div>}
          <div className="so-order-btns">
            <button type="button" className="btn primary" disabled={busy || running || !data.allowed} onClick={() => act({ action: 'check' })}>{running ? 'Checking…' : 'Check now'}</button>
          </div>

          <h4 className="mt" data-testid="lgc-needs-head">GOAT orders for a person to look at</h4>
          {data.needs.length === 0 ? <p className="muted">There is no GOAT order for a person to look at.</p> : (
            <>
              <p className="muted sm">Shopify does not have these {data.needs.length} order{data.needs.length === 1 ? '' : 's'}, and no pair marked GOAT-only explains {data.needs.length === 1 ? 'it' : 'them'}. Each one is checked again by itself, and it leaves this list when a pair of that shoe and size is marked GOAT-only or when Shopify gets the order. Marking an order as looked at only takes it off this list. It changes no pair.</p>
              <div className="bc-scroll">
                <table className="table iix-table" data-testid="goat-needs">
                  <thead><tr><th>GOAT order</th><th>Shoe</th><th>Size</th><th>What we found</th><th>Our pairs of this shoe and size</th><th>When you have looked</th></tr></thead>
                  <tbody>{data.needs.map((r) => <NeedsRow key={r.alias_order_id} r={r} busy={busy} onReviewed={(id, note) => act({ action: 'reviewed', id, note })} />)}</tbody>
                </table>
              </div>
            </>
          )}

          {/* The totals, not the length of the list sent (which is cut at 200), so the sentence adds up. */}
          {pendingAll > 0 && (
            <p className="muted sm mt" data-testid="goat-pending">{pendingAll} order{pendingAll === 1 ? ' is' : 's are'} not checked yet: {count('waiting')} {count('waiting') === 1 ? 'was' : 'were'} sold less than 30 minutes ago, and for {count('unknown') + count('new')} Shopify was not read yet. They are checked on the next run.</p>
          )}

          <h4 className="mt" data-testid="lgc-fine-head">GOAT orders that are fine</h4>
          <p className="muted sm">{count('in_shopify')} {count('in_shopify') === 1 ? 'order is' : 'orders are'} in Shopify. {count('goat_only')} {count('goat_only') === 1 ? 'was' : 'were'} sold from a pair marked GOAT-only. {count('presell') + count('cross')} {count('presell') + count('cross') === 1 ? 'was' : 'were'} sold from Pre-sell Listings or Alias Cross-Listing. {count('cancelled')} {count('cancelled') === 1 ? 'was' : 'were'} cancelled on GOAT before Shopify got {count('cancelled') === 1 ? 'it' : 'them'}.</p>
          <div className="iix-filters">
            <button type="button" className="btn ghost sm" aria-expanded={showFine} onClick={() => setShowFine(!showFine)}>{showFine ? 'Hide these orders' : 'Show these orders'}</button>
            {showFine && (
              <select className="input" value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Show only one kind of order">
                <option value="">Every kind</option>
                {fineKinds.map((v) => <option key={v} value={v}>{VERDICT_LABEL[v] || v}</option>)}
              </select>
            )}
          </div>
          {showFine && (fine.length === 0 ? <p className="muted">There are none.</p> : (
            <>
              <p className="muted sm">{only ? `${fine.length} of the newest ${data.fine.length} are shown.` : `The newest ${data.fine.length} are shown.`}</p>
              <div className="bc-scroll">
                <table className="table iix-table" data-testid="goat-fine">
                  <thead><tr><th>GOAT order</th><th>Shoe</th><th>Size</th><th>What we found</th><th>Details</th></tr></thead>
                  <tbody>
                    {fine.map((r) => (
                      <tr key={r.alias_order_id}>
                        <td>{orderCell(r)}</td><td>{shoe(r)}</td><td>{r.size || '—'}</td>
                        <td>{VERDICT_LABEL[r.verdict] || r.verdict}<div className="muted xs">{VERDICT_WORDS[r.verdict]}</div></td>
                        <td>
                          {r.shopify_name && <div>Shopify order {r.shopify_name}</div>}
                          <Pairs r={r} />
                          {r.reviewed_at && <div className="muted xs">{r.reviewed_by || 'An admin'} looked at it on {at(r.reviewed_at)}: {r.review_note}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ))}
        </>
      )}
    </div>
  );
}
