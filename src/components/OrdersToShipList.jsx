// Orders to ship (docs/context/order-ledger.md): every order with a pair still reserved, the most
// urgent first, with the "Cancelled order" button. Shown on /orders-to-ship (warehouse + admin)
// and on Order Ledger (admins). The button gives the order's pairs back to Available with the
// reason; it changes NO pair.
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { useLive } from '../hooks.js';
import { PH_DATETIME } from '../lib/format.js';
import { TrackingLink } from './TrackingLink.jsx';
import { PLATFORM_LABEL, CANCEL_REASONS, orderNo } from '../lib/orderLedger.js';
import { urgency, timeLeft } from '../lib/presellFulfill.js';

const when = (v) => (v ? `${PH_DATETIME.format(new Date(v))} EST` : '');

export function OrdersToShipList({ onSignOut }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);       // the order whose "Cancelled order" is open
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');         // what the last cancellation did, in a sentence
  const [now, setNow] = useState(() => Date.now());

  async function load() {
    try { const r = await api.ordersToShip(); setData((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r)); setErr(''); setNow(Date.now()); }
    catch (x) { if (x.unauthorized) return onSignOut(); setErr(x.message || 'The list could not be loaded.'); }
    return undefined;
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['order_ledger_orders', 'order_units'], load, { mount: false, minGap: 5000 });

  const rows = useMemo(() => {
    const words = q.trim().toUpperCase().split(/\s+/).filter(Boolean);
    return (data?.orders || []).filter((o) => {
      if (!words.length) return true;
      const hay = [PLATFORM_LABEL[o.platform], o.platform, o.name, o.platform_order_no, ...(o.trackings || []), ...o.units.flatMap((u) => [u.title, u.size, u.style])].join(' ').toUpperCase();
      return words.every((w) => hay.includes(w));
    });
  }, [data, q]);

  async function cancel(o) {
    if (!reason) return;
    setBusy(true); setErr('');
    try {
      const r = await api.orderToShipCancel(o.id, reason);
      setDone(r.message); setOpen(null); setReason('');
      await load();
    } catch (x) { if (x.unauthorized) return onSignOut(); setErr(x.message || 'That could not be saved.'); }
    finally { setBusy(false); }
    return undefined;
  }

  if (!data) return err ? <div className="error" role="alert">{err} <button type="button" className="btn ghost sm" onClick={load}>Try again</button></div> : <p className="muted">Loading the orders…</p>;
  if (!data.start) return <p className="muted">Orders are not recorded yet. An admin starts the recording on the Order Ledger page.</p>;
  return (
    <div data-testid="ots-list">
      {done && <div className="notice" role="status" data-testid="ots-done">{done} <button type="button" className="btn ghost sm" onClick={() => setDone('')}>OK</button></div>}
      {err && <div className="error mt" role="alert">{err}</div>}
      <div className="iix-filters">
        <input className="input iix-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search an order number, a shoe, a SKU or a tracking number" aria-label="Search the orders to ship" />
      </div>
      <p className="muted sm mt">
        {data.orders.length === 0 ? 'No order is waiting for a pair.'
          : `${data.orders.length} order${data.orders.length === 1 ? ' is' : 's are'} waiting for a pair. The most urgent is first.${rows.length !== data.orders.length ? ` ${rows.length} match your search.` : ''}`}
      </p>
      {rows.slice(0, 400).map((o) => {
        const u = urgency(o.ship_by, now);
        return (
          <div className="ots-row" key={o.id} data-testid="ots-row">
            <div>
              <b>{PLATFORM_LABEL[o.platform] || o.platform || 'Unknown'}</b>
              <div>{orderNo(o)}</div>
              {o.name && o.name !== orderNo(o) && <div className="muted xs">Shopify {o.name}</div>}
            </div>
            <div>
              {o.units.map((x) => (
                <div key={x.id}>{x.title || 'A shoe'}{x.size ? ` · size ${x.size}` : ''}{x.state === 'unmatched' && <span className="muted xs"> (the shoe could not be read from the order)</span>}</div>
              ))}
            </div>
            <div>
              {o.ship_by
                ? <div className={u === 'overdue' ? 'ots-late' : u === 'today' ? 'ots-soon' : ''}>Ship by {when(o.ship_by)}<div className="xs">{timeLeft(o.ship_by, now)}</div></div>
                : <div className="muted sm">No ship-by date is known.</div>}
              {(o.trackings || []).length
                ? o.trackings.map((t) => <div key={t} className="sm"><TrackingLink number={t} carrier={o.carrier} /></div>)
                : <div className="muted xs">No tracking number yet.</div>}
            </div>
            <div>
              {open !== o.id && <button type="button" className="btn ghost sm" onClick={() => { setOpen(o.id); setReason(''); setDone(''); }}>Cancelled order</button>}
            </div>
            {open === o.id && (
              <div className="ots-cancel" role="group" aria-label={`Cancel ${orderNo(o)}`}>
                <b>Why was this order cancelled?</b>
                {Object.entries(CANCEL_REASONS).map(([key, r]) => (
                  <label key={key}><input type="radio" name={`why-${o.id}`} checked={reason === key} onChange={() => setReason(key)} /> <span>{r.label}</span></label>
                ))}
                <span className="muted sm">The pairs of this order go back to Available. No pair is changed.{reason && CANCEL_REASONS[reason].next ? ` ${CANCEL_REASONS[reason].next.replace('No pair was changed. ', '')}` : ''}</span>
                <div className="so-order-btns">
                  <button type="button" className="btn primary" disabled={!reason || busy} onClick={() => cancel(o)}>Record the cancellation</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setOpen(null)}>Keep the order</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      {rows.length > 400 && <p className="muted sm">Only the 400 most urgent are shown. Search to find another order.</p>}
    </div>
  );
}
