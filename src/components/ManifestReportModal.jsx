// "Report a manifest discrepancy" — the form (docs/context/manifest-reports.md).
//
// The paper in the parcel (an online order's packing slip, or a manifest a supplier put in
// the box) says one thing and the box holds another. What is sent becomes an Inbound Issues
// case (type `manifest`), told to the PH team on Telegram as urgent. The form lives on the
// Inbound Issues page (the two pages were made one on 2026-12-05).
import React, { useRef, useState } from 'react';
import { api } from '../api.js';
import { DefectPhotos } from './DefectPhotos.jsx';
import {
  ORIGINS, gapWords, manifestTotals, manifestReportProblem, cleanManifestLines, MAX_LINES, sameKey,
} from '../lib/manifestReports.js';

const blankLine = () => ({ shoe: '', size: '', listed: '', got: '' });

// The report form. Two numbers and two photos are all it takes; the shoe rows are there
// for when the floor has a minute, because they are what the claim to the store quotes.
export function ManifestReportModal({ onClose, onDone, onSignOut }) {
  const [origin, setOrigin] = useState('online');
  const [tracking, setTracking] = useState('');
  const [store, setStore] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [listed, setListed] = useState('');
  const [got, setGot] = useState('');
  const [lines, setLines] = useState([]);
  const [boxPhotos, setBoxPhotos] = useState([]);
  const [manifestPhotos, setManifestPhotos] = useState([]);
  const [labelPhotos, setLabelPhotos] = useState([]);
  const [noLabel, setNoLabel] = useState(false);
  const [note, setNote] = useState('');
  const [order, setOrder] = useState(null);     // the online order this tracking number is on, if any
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [dupe, setDupe] = useState(null);
  const asked = useRef('');
  const originPicked = useRef(false);     // the reporter tapped Online order / Supplier themselves
  // The store as it is NOW (the lookup below answers later, after more typing), and the order #
  // the form filled in by itself: sent as "filled, not typed" unless the reporter edits the field.
  const storeNow = useRef(store); storeNow.current = store;
  const orderNow = useRef(orderNumber); orderNow.current = orderNumber;
  const [filledOrder, setFilledOrder] = useState('');
  const [filledStore, setFilledStore] = useState('');

  // Is this parcel an online order we have on file? Then the store and order # are known,
  // and what it should hold can be filled in with one tap.
  async function lookUp() {
    const t = tracking.trim();
    if (t.replace(/\s+/g, '').length < 8 || asked.current === t) return;
    asked.current = t;
    // A number the form filled in for the PREVIOUS tracking number, still untouched, is not this
    // parcel's: it goes before the new lookup can answer.
    if (filledOrder && orderNow.current === filledOrder) { setOrderNumber(''); orderNow.current = ''; }
    setFilledOrder('');
    if (filledStore && storeNow.current === filledStore) { setStore(''); storeNow.current = ''; }
    setFilledStore('');
    try {
      const r = await api.onlineOrderByTracking(t);
      setOrder(r.order || null);
      if (r.order) {
        // Only when the reporter has not said which it is: a choice made by hand (Supplier) stands,
        // because it decides which pile the case is on (Supplier orders / Online orders).
        if (!originPicked.current) setOrigin('online');
        // The order # is offered only with its own store: a slip from another store keeps its
        // order # blank for the reporter to read off the paper.
        const mine = !storeNow.current.trim() || sameKey(storeNow.current) === sameKey(r.order.store);
        if (!storeNow.current.trim() && r.order.store) { setStore(r.order.store); setFilledStore(r.order.store); }
        if (mine && !orderNow.current && r.order.order_number) { setOrderNumber(r.order.order_number); setFilledOrder(r.order.order_number); }
      }
    } catch (e) { if (e.unauthorized) onSignOut(); }
  }
  const orderLines = (order?.lines || []).filter((l) => !l.cancelled_at);
  function fillFromOrder() {
    setLines(orderLines.slice(0, MAX_LINES).map((l) => ({ shoe: [l.name, l.sku].filter(Boolean).join(' · '), size: l.size || '', listed: String(l.qty), got: '' })));
  }

  const rows = cleanManifestLines(lines);
  const totals = manifestTotals({ lines, listed, got });
  const setLine = (i, k, v) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const form = { origin, store, orderNumber, lines, listed, got, note, boxPhotos, manifestPhotos, labelPhotos, noLabel: noLabel && !labelPhotos.length };

  async function submit(e) {
    e.preventDefault();
    const problem = manifestReportProblem(form);
    if (problem) return setErr(problem);
    setBusy(true); setErr(''); setDupe(null);
    try {
      const r = await api.reportManifestDiscrepancy({ ...form, tracking: tracking.trim(), orderNumberFilled: !!filledOrder && filledOrder === orderNumber,
        storeFilled: !!filledStore && filledStore === store });
      onDone(r.row);
    } catch (e2) {
      if (e2.unauthorized) return onSignOut();
      setErr(e2.message); setDupe(e2.data?.caseId || null); setBusy(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <form className="modal form-modal mr-form" role="dialog" aria-modal="true" aria-label="Report a manifest discrepancy" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="modal-title">Report a manifest discrepancy</h3>
        <p className="modal-msg">The paper in the parcel says one thing and the box holds another. It becomes an urgent case on the PH team’s New tab the moment you send this, and the PH people with Telegram alerts on are told there. Keep the parcel and its paper together, aside.</p>

        <div className="seg sm" role="tablist" aria-label="Where it is from">
          {ORIGINS.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={origin === k} className={`seg-btn ${origin === k ? 'on' : ''}`} onClick={() => { originPicked.current = true; setOrigin(k); }}>{l}</button>
          ))}
        </div>

        <div className="form-modal-fields">
          <label className="form-modal-label"><span>Tracking # on the parcel</span>
            <input className="input" value={tracking} onChange={(e) => setTracking(e.target.value)} onBlur={lookUp} autoCapitalize="characters" autoCorrect="off"
              maxLength={60} disabled={busy} placeholder="Scan or type it. Leave empty if there is none" />
          </label>
          {order && (
            <div className="mr-order">
              On file: <b>{order.store}</b>{order.order_number ? ` · order #${order.order_number}` : ''} · {orderLines.reduce((n, l) => n + Number(l.qty || 0), 0)} pairs ordered.
              {orderLines.length > 0 && <> <button type="button" className="btn xs" onClick={fillFromOrder} disabled={busy}>Fill in its shoes</button></>}
            </div>
          )}
          <label className="form-modal-label"><span>{origin === 'online' ? 'Store (on the packing slip)' : 'Supplier'}<i className="form-modal-req" aria-hidden="true">*</i></span>
            <input className="input" value={store} onChange={(e) => { setStore(e.target.value); setFilledStore(''); }} maxLength={120} disabled={busy}
              placeholder={origin === 'online' ? 'e.g. Foot Locker, Shoe Palace, Nike' : 'e.g. Sunny'} />
          </label>
          {origin === 'online' && (
            <label className="form-modal-label"><span>Order # (if the slip shows one)</span>
              <input className="input" value={orderNumber} onChange={(e) => { setOrderNumber(e.target.value); setFilledOrder(''); }} maxLength={80} disabled={busy} autoCapitalize="characters" autoCorrect="off" />
            </label>
          )}

          <div className="mr-counts">
            <label className="form-modal-label"><span>Manifest lists (pairs)<i className="form-modal-req" aria-hidden="true">*</i></span>
              <input className="input" type="number" inputMode="numeric" min="0" max="9999" aria-label="Pairs the manifest lists"
                value={rows.length ? totals.listed : listed} onChange={(e) => setListed(e.target.value)} disabled={busy || rows.length > 0} />
            </label>
            <label className="form-modal-label"><span>In the box (pairs)<i className="form-modal-req" aria-hidden="true">*</i></span>
              <input className="input" type="number" inputMode="numeric" min="0" max="9999" aria-label="Pairs in the box"
                value={rows.length ? totals.got : got} onChange={(e) => setGot(e.target.value)} disabled={busy || rows.length > 0} />
            </label>
            {totals.listed != null && totals.got != null && (
              <span className={`mr-gap ${totals.listed > totals.got ? 'short' : ''}`} role="status">{gapWords(totals.listed, totals.got)}</span>
            )}
          </div>

          <div className="form-modal-label"><span>Which shoes? (optional, it helps the claim)</span>
            {lines.map((l, i) => (
              <div className="mr-line" key={i}>
                <input className="input mr-shoe" value={l.shoe} onChange={(e) => setLine(i, 'shoe', e.target.value)} placeholder="Shoe or SKU" maxLength={120} disabled={busy} aria-label={`Shoe ${i + 1}`} />
                <input className="input" value={l.size} onChange={(e) => setLine(i, 'size', e.target.value)} placeholder="Size" maxLength={20} disabled={busy} aria-label={`Size ${i + 1}`} />
                <input className="input" type="number" inputMode="numeric" min="0" value={l.listed} onChange={(e) => setLine(i, 'listed', e.target.value)} placeholder="Manifest" disabled={busy} aria-label={`Manifest quantity ${i + 1}`} />
                <input className="input" type="number" inputMode="numeric" min="0" value={l.got} onChange={(e) => setLine(i, 'got', e.target.value)} placeholder="In box" disabled={busy} aria-label={`In the box ${i + 1}`} />
                <button type="button" className="btn xs ghost" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} disabled={busy} aria-label={`Remove shoe ${i + 1}`}>✕</button>
              </div>
            ))}
            {lines.length < MAX_LINES && (
              <button type="button" className="btn sm ghost mr-add" onClick={() => setLines((ls) => [...ls, blankLine()])} disabled={busy}>+ Add a shoe</button>
            )}
            {rows.length > 0 && <span className="muted xs">The two totals above now add up from these rows.</span>}
          </div>

          <div className="form-modal-label"><span>Photo of the shipping label<i className="form-modal-req" aria-hidden="true">*</i></span>
            <span className="muted xs">Still on the carton, the tracking number readable. The store asks for this before it looks at a claim.</span>
            {!noLabel && <DefectPhotos photos={labelPhotos} max={6} onChange={setLabelPhotos} onSignOut={onSignOut} sign={(t) => api.inboundIssuePhotoSign(t)} />}
            {!labelPhotos.length && (
              <label className="mr-nolabel sm"><input type="checkbox" checked={noLabel} onChange={(e) => setNoLabel(e.target.checked)} disabled={busy} /> The carton is already thrown away — there is no label to photograph</label>
            )}
          </div>
          <div className="form-modal-label"><span>Photo of the boxes that arrived<i className="form-modal-req" aria-hidden="true">*</i></span>
            <span className="muted xs">Every shoe box from the parcel in one picture, so the count can be seen.</span>
            <DefectPhotos photos={boxPhotos} max={6} onChange={setBoxPhotos} onSignOut={onSignOut} sign={(t) => api.inboundIssuePhotoSign(t)} />
          </div>
          <div className="form-modal-label"><span>Photo of the manifest<i className="form-modal-req" aria-hidden="true">*</i></span>
            <span className="muted xs">The packing slip or the paper from inside the box, flat, every line readable.</span>
            <DefectPhotos photos={manifestPhotos} max={6} onChange={setManifestPhotos} onSignOut={onSignOut} sign={(t) => api.inboundIssuePhotoSign(t)} />
          </div>

          <label className="form-modal-label"><span>Note</span>
            <textarea className="input" rows={2} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy}
              placeholder="Anything else: box was re-taped, wrong shoe inside, label torn" />
          </label>
        </div>
        {err && <div className="error mt">{err}{dupe ? <> <a href={`${window.location.pathname}?id=${dupe}`}>Open case #{dupe} →</a></> : null}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send to the PH team'}</button>
        </div>
      </form>
    </div>
  );
}
