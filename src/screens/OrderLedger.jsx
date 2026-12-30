// Order Ledger (docs/context/order-ledger.md) — what orders have reserved.
// On hand − Committed = Available, per size of a style code. An order lowers Available at once
// (Committed +1); the Scan Out takes the pair off On hand and off Committed; a cancellation gives
// it back. Admin page: also the orders to ship, the orders that need a person, and the pairs
// that left with no order.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { estDate, estTime } from '../lib/format.js';
import { PLATFORM_LABEL, UNIT_STATES, EXCEPTION_WORDS, orderNo } from '../lib/orderLedger.js';
import { OrdersToShipList } from '../components/OrdersToShipList.jsx';
import { LedgerShopifyDiff } from '../components/LedgerShopifyDiff.jsx';
import { LedgerGoatCheck } from '../components/LedgerGoatCheck.jsx';

const at = (t) => (t ? `${estDate(t)} ${estTime(t)} EST` : '');
const STATE_WORD = { open: 'Reserved', shipped: 'Shipped', released: 'Released', exception: 'Needs a person', unmatched: 'Not matched' };
const orderLine = (o) => `${PLATFORM_LABEL[o.platform] || o.platform || 'Unknown'} · ${orderNo(o)}`;

// One line that needs a person. An admin names the pair that left (it is scanned out for this
// order, with the note), or closes the line with a note.
function ExceptionRow({ x, onAct, busy }) {
  const [note, setNote] = useState('');
  const [vin, setVin] = useState('');
  const owed = x.exception_reason === 'shipped_no_scan';
  return (
    <div className="ots-row" data-testid="ol-exception">
      <div><b>{orderLine(x)}</b><div className="muted xs">Ordered {at(x.ordered_at)}</div></div>
      <div>{x.title || x.style_key}{x.variant_title ? ` · size ${x.variant_title}` : ''}{x.vin && <div className="muted xs">Scanned out as {x.vin}, {at(x.scanned_at)}.</div>}</div>
      <div>{EXCEPTION_WORDS[x.exception_reason] || 'This line needs a person.'}<div className="muted xs">Since {at(x.state_at)}.{owed ? ' It counts as Committed until it is settled.' : ''}</div></div>
      <div />
      <div className="ots-cancel">
        <div className="ots-note">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note: what happened" aria-label="Note" />
          {owed && <input className="input" value={vin} onChange={(e) => setVin(e.target.value.toUpperCase())} placeholder="Sticker of the pair that left (SBM-…)" aria-label="Sticker of the pair that left" />}
        </div>
        <div className="so-order-btns">
          {owed && <button type="button" className="btn primary" disabled={busy || !note.trim() || !vin.trim()} onClick={() => onAct({ action: 'exception_pair', unit: x.id, vin: vin.trim(), note })}>This pair left: mark it shipped</button>}
          <button type="button" className="btn ghost" disabled={busy || !note.trim()} onClick={() => onAct({ action: 'exception_close', unit: x.id, note })}>Close with this note</button>
        </div>
        <span className="muted xs">{owed ? 'Naming the pair marks it Shipped and takes it off On hand and off Committed. Closing takes the line off Committed and changes no pair.'
          : 'This line clears by itself when the pair is back in stock. Closing it changes no pair.'}</span>
      </div>
    </div>
  );
}
const WHY = { no_style: 'The title shows no style code.', no_size: 'The size has no number that can be read.' };

export function OrderLedger({ onHome, onSignOut }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [sku, setSku] = useQueryParam('sku', '');
  const [typed, setTyped] = useState(sku);
  const [stock, setStock] = useState(null);
  const [stockErr, setStockErr] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [desk, setDesk] = useState(null);       // { exceptions, noOrder, notes, platform }
  const [deskErr, setDeskErr] = useState('');
  const [openSize, setOpenSize] = useState(null);
  const asked = useRef(0);

  const fail = (x, show) => { if (x.unauthorized) return onSignOut(); return show(x.message); };

  async function load() {
    try {
      const r = await api.orderLedger();
      setData((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r)); setErr('');
    } catch (x) { fail(x, setErr); }
  }
  async function lookUp(code) {
    const mine = ++asked.current;
    if (!code) { setStock(null); setStockErr(''); return; }
    try {
      const r = await api.orderLedgerSku(code);
      if (mine === asked.current) { setStock((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r)); setStockErr(''); }
    } catch (x) { if (mine === asked.current) { setStock(null); fail(x, setStockErr); } }
  }
  async function loadDesk() {
    try { const r = await api.orderLedgerDesk(); setDesk((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r)); }
    catch (x) { fail(x, setDeskErr); }
  }
  async function actOn(body) {
    setBusy(true); setDeskErr('');
    try { await api.orderLedgerAct(body); await Promise.all([loadDesk(), load(), lookUp(sku)]); } catch (x) { fail(x, setDeskErr); } finally { setBusy(false); }
  }
  useEffect(() => { load(); lookUp(sku); loadDesk(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['order_ledger_orders', 'order_units', 'order_ledger_queue', 'order_ledger_notes', 'scan_outs', 'items'], () => Promise.all([load(), lookUp(sku), loadDesk()]), { mount: false, minGap: 5000 });

  async function startNow() {
    setBusy(true);
    try { await api.orderLedgerStart(new Date().toISOString()); setConfirm(false); await load(); } catch (x) { fail(x, setErr); } finally { setBusy(false); }
  }

  const start = data?.start;
  const total = (state) => (data?.units || []).filter((u) => u.state === state).reduce((n, u) => n + u.n, 0);

  return (
    <div className="app">
      <TopBar title="Order Ledger" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">Each pair on an order is reserved here by its style code and size. The pair is tied to its order when it is scanned out on Scan Out. Nothing is changed on Shopify or on any platform.</p>
        {err && <div className="error mt" role="alert">{err}</div>}
        {!data ? (!err && <p className="muted">Loading the ledger…</p>) : (
          <div data-testid="ol-status">
            {!data.enabled && <div className="error mt">This server does not record orders. Orders are recorded on the production server only.</div>}
            {!start ? (
              <>
                <p className="mt">Recording has not started. No order is recorded until you set the start.</p>
                {!confirm ? <button type="button" className="btn primary" onClick={() => setConfirm(true)}>Start recording from now…</button> : (
                  <p>
                    Orders made from this moment on will be recorded. Orders made in the 7 days before it are added too: the ones that already shipped are kept as history, and the ones still waiting to ship are reserved.{' '}
                    <button type="button" className="btn primary" disabled={busy} onClick={startNow}>Yes, start now</button>{' '}
                    <button type="button" className="btn ghost" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="mt"><b>Orders are recorded since {at(start)}. A pair is Committed from its order until it is scanned out or its order is cancelled.</b></p>
                <p>
                  {data.queue.depth ? `${data.queue.depth} order${data.queue.depth === 1 ? ' is' : 's are'} waiting to be read. The oldest has waited since ${at(data.queue.oldest)}.` : 'No order is waiting to be read.'}
                  {data.queue.failing > 0 && ` ${data.queue.failing} of them failed at least once and will be tried again.`}
                </p>
                {data.queue.lastError && <p className="muted sm">The last reading problem was: {data.queue.lastError}</p>}
                <p>
                  {!data.sync?.lastAt ? 'The catch-up has not run yet.'
                    : `The last catch-up ran at ${at(data.sync.lastAt)}. ${data.sync.complete ? 'It read every changed order.' : 'It has not finished, and the next run carries on.'}`}
                </p>
                {data.sync?.lastError && <div className="error mt">The last catch-up stopped: {data.sync.lastError}</div>}
                <p>{total('open') + (data.owed || 0)} pairs are committed: {total('open')} are waiting to be scanned out{data.owed ? `, and ${data.owed} left without a scan and wait for a person` : ''}. {total('shipped')} were shipped, {total('released')} were released, {total('unmatched')} are not matched and {total('exception')} need a person.</p>
                {data.reads && data.reads.open > 0 && (
                  <p className="muted sm">{data.reads.open} GOAT / Alias and StockX order{data.reads.open === 1 ? ' is' : 's are'} still to ship on the platform. {data.reads.never > 0 ? `${data.reads.never} of them ${data.reads.never === 1 ? 'has' : 'have'} not been read from the platform yet.` : 'Every one has been read from its platform.'}{desk?.platform ? ` ${desk.platform.enabled ? `StockX was asked ${desk.platform.stockxReads} times today (the limit for this is ${desk.platform.stockxCap}).` : 'This server does not ask the platforms.'}` : ''}</p>
                )}
                {data.orders.length > 0 && (
                  <div className="bc-scroll">
                    <table className="table iix-table">
                      <thead><tr><th>Platform</th><th>Orders</th>{UNIT_STATES.map((s) => <th key={s}>{STATE_WORD[s]}</th>)}</tr></thead>
                      <tbody>
                        {data.orders.map((o) => (
                          <tr key={o.platform || 'none'}>
                            <td>{PLATFORM_LABEL[o.platform] || o.platform || 'Unknown'}</td><td>{o.n}</td>
                            {UNIT_STATES.map((s) => <td key={s}>{data.units.find((u) => u.platform === o.platform && u.state === s)?.n || 0}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {data.orders.some((o) => o.platform === 'shein') && <p className="muted sm">SHEIN orders are listed, but their pairs are not reserved here. SHEIN keeps its own record.</p>}
              </>
            )}
          </div>
        )}
      </div>

      <div className="card">
        <form className="iix-filters" onSubmit={(e) => { e.preventDefault(); const c = typed.trim(); setSku(c); lookUp(c); }}>
          <input className="input iix-search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Type a SKU (style code)" aria-label="SKU" />
          <button className="btn primary">Look up</button>
        </form>
        <p className="muted sm mt">On hand counts our pairs that are In Stock. Pre-sell, waitlisted and GOAT-only pairs are left out. Committed counts the pairs on orders that were not scanned out yet. Available is On hand less Committed. Press a size to see the orders that hold its pairs.</p>
        {stockErr && <div className="error mt" role="alert">{stockErr}</div>}
        {stock && stock.sku === sku && (stock.sizes.length === 0
          ? <p className="muted">We hold no pair and no open order for {stock.sku}.</p>
          : (
            <div className="bc-scroll">
              <table className="table iix-table" data-testid="ol-sizes">
                <thead><tr><th>Size</th><th>On hand</th><th>Committed</th><th>Available</th></tr></thead>
                <tbody>
                  {stock.sizes.map((r) => {
                    const holds = (stock.holds || []).filter((h) => (h.size_key || '?') === r.size);
                    return (
                      <tr key={r.size}>
                        <td>{r.size === '?' ? 'Size not read' : r.size}</td><td>{r.on_hand}</td>
                        <td>
                          {r.committed > 0
                            ? <button type="button" className="btn ghost sm" aria-expanded={openSize === r.size} onClick={() => setOpenSize(openSize === r.size ? null : r.size)}>{r.committed} · {openSize === r.size ? 'hide the orders' : 'show the orders'}</button>
                            : r.committed}
                          {openSize === r.size && (
                            <ul className="ots-holds" data-testid="ol-holds">
                              {holds.map((h) => (
                                <li key={h.id}>{orderLine(h)}{h.ship_by ? ` · ship by ${at(h.ship_by)}` : ''}{h.state === 'exception' ? ' · the platform says it shipped, no scan' : ''}</li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td>{r.available < 0 ? <><b className="iix-bad">{r.available}</b><div className="muted xs">More pairs are ordered than we hold.</div></> : <b>{r.available}</b>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
      </div>

      <div className="card">
        <h3>Orders that need a person</h3>
        {deskErr && <div className="error" role="alert">{deskErr}</div>}
        {!desk ? (!deskErr && <p className="muted">Loading…</p>) : (
          <>
            {desk.exceptions.length === 0 ? <p className="muted">There are none.</p>
              : desk.exceptions.map((x) => <ExceptionRow key={x.id} x={x} busy={busy} onAct={actOn} />)}
            {desk.notes.length > 0 && (
              <>
                <h4 className="mt">Notes from Scan Out</h4>
                {desk.notes.map((n) => (
                  <div className="ots-row" key={n.id}>
                    <div><b>{n.platform ? orderLine(n) : 'No order'}</b><div className="muted xs">{at(n.created_at)}</div></div>
                    <div style={{ gridColumn: 'span 2' }}>{n.text}</div>
                    <div><button type="button" className="btn ghost sm" disabled={busy} onClick={() => actOn({ action: 'note_done', id: n.id })}>I have read this</button></div>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h3>Left with no order</h3>
        {!desk ? null : desk.noOrder.length === 0 ? <p className="muted">Every pair scanned out in the last 30 days was tied to an order.</p> : (
          <>
            <p className="muted sm">These pairs were scanned out, and no order was waiting for that shoe and size. The scan was saved and the pair is Shipped. The newest 500 of the last 30 days are shown.</p>
            <div className="bc-scroll">
              <table className="table iix-table" data-testid="ol-no-order">
                <thead><tr><th>Sticker</th><th>Shoe</th><th>Size</th><th>Scanned out</th><th>By</th></tr></thead>
                <tbody>
                  {desk.noOrder.map((n) => (
                    <tr key={n.id}><td className="vin">{n.vin}</td><td>{n.name || n.sku}{n.name && n.sku ? <div className="muted xs">{n.sku}</div> : null}</td><td>{n.size || '—'}</td><td>{at(n.created_at)}</td><td>{n.by || '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3>Orders to ship</h3>
        <OrdersToShipList onSignOut={onSignOut} />
      </div>

      <LedgerShopifyDiff onSignOut={onSignOut} />

      <LedgerGoatCheck onSignOut={onSignOut} />

      <div className="card">
        <h3>Pairs that could not be matched</h3>
        {!data?.unmatched?.length ? <p className="muted">There are none.</p> : (
          <>
            <p className="muted sm">These pairs are on orders but are not counted in Committed. The newest 200 are shown.</p>
            <div className="bc-scroll">
              <table className="table iix-table">
                <thead><tr><th>Order</th><th>Ordered</th><th>Shoe on the order</th><th>Size</th><th>Why</th></tr></thead>
                <tbody>
                  {data.unmatched.map((u) => (
                    <tr key={u.id}>
                      <td>{u.name}<div className="muted xs">{PLATFORM_LABEL[u.platform] || u.platform}{u.platform_order_no && u.platform_order_no !== u.name ? ` · ${u.platform_order_no}` : ''}</div></td>
                      <td>{at(u.ordered_at)}</td><td>{u.title}{u.sku_raw && <div className="muted xs">Shopify SKU {u.sku_raw}</div>}</td>
                      <td>{u.variant_title || '—'}</td><td>{WHY[u.match] || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
