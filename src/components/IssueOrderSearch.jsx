// Inbound Issues → "Find the order email" (docs/context/inbound-issues.md, 2026-12-10).
// A person types the order number on a case (and may pick the merchant); the connected Gmail
// and Yahoo mailboxes are searched and the answer — the shoes on the order, the parcels the
// shop sent — is saved on the case and shown on its card for everyone.
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { TrackingLink } from './TrackingLink.jsx';
import { estDate, estTime } from '../lib/format.js';

const money = (n) => (n == null ? '—' : `$${Number(n).toFixed(2)}`);
const when = (t) => (t && !Number.isNaN(Date.parse(t)) ? `${estDate(t)} ${estTime(t)} EST` : (t || ''));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const PARCEL = { on_the_way: 'on the way', out_for_delivery: 'out for delivery', delivered: 'delivered' };
const ADD = '__add__';

const KIND = { confirmation: 'Order confirmation', shipment: 'Shop’s shipment email', carrier: 'Carrier notice', cancel: 'Cancellation / refund', other: 'Not read' };
const STALE_MS = 6 * 60_000;
const itemsLine = (items) => items.map((i) => `${i.qty} × ${i.styleCode || i.name || 'shoe'}${i.size ? ` (size ${i.size})` : ''}`).join(' · ');
const isUsed = (ev, overrides) => overrides?.[ev.key]?.on ?? ev.strong;

function EmailRow({ ev, used, canWork, busy, onTick }) {
  return (
    <li className={`ii-order-email ${used ? 'used' : ''}`}>
      <label>
        {canWork && <input type="checkbox" checked={used} disabled={busy} onChange={(e) => onTick(ev, e.target.checked)} aria-label={`Use the email “${ev.subject || 'no subject'}”`} />}
        <span>
          <b>{ev.subject || 'no subject'}</b>
          <span className="muted"> · {KIND[ev.kind] || ev.kind}{ev.from ? ` · ${ev.from}` : ''}{ev.date ? ` · ${when(ev.date)}` : ''}{ev.mailbox ? ` · ${ev.mailbox}` : ''}</span>
          {(ev.why || []).length > 0 && <span className="muted xs ii-order-why">{ev.why.join('; ')}.</span>}
        </span>
      </label>
    </li>
  );
}

/** The order file of a case, on its card: the order, each parcel (shop says / we scanned in), the emails. */
export function OrderEmail({ row, canWork, onSearch, onChanged, onError, onSignOut }) {
  const lookup = row.order_lookup;
  const [busy, setBusy] = useState('');
  if (!lookup) return null;
  const f = lookup.file || {};
  const stale = lookup.state === 'running' && Date.now() - Date.parse(lookup.startedAt || 0) > STALE_MS;
  const running = lookup.state === 'running' && !stale;
  const cov = lookup.coverage || {};
  const emails = lookup.emails || [];
  const usedList = emails.filter((e) => isUsed(e, lookup.overrides));
  const review = emails.filter((e) => !isUsed(e, lookup.overrides));
  const received = lookup.received || {};
  const gotPairs = (f.parcels || []).reduce((n, p) => n + (received[p.tracking]?.pairs || 0), 0);

  async function run(name, fn) {
    setBusy(name); onError?.('');
    try { await fn(); await onChanged?.(); } catch (e) { if (e.unauthorized) return onSignOut?.(); onError?.(e.message); }
    setBusy('');
  }
  const tick = (ev, on) => run(ev.key, () => api.inboundIssueOrderEmailUse(row.id, ev.key, on));

  return (
    <div className="ii-order" data-testid="ii-order">
      <div className="ii-order-head">
        <b>📧 Order file — #{lookup.orderNumber}</b>
        {lookup.merchant && <span className="inbound-chip sm muted">{lookup.merchant}</span>}
        <span className="muted xs">{running ? 'started' : 'searched'} by {lookup.by || '—'} · {when(lookup.at || lookup.startedAt)}</span>
        {canWork && !running && <button type="button" className="btn sm ghost" onClick={onSearch}>Search again…</button>}
      </div>
      {running && <p className="muted sm" role="status">Searching the mailboxes… this fills in by itself, usually within a minute or two.</p>}
      {stale && <p className="ii-order-warn">The search did not finish. {canWork ? 'Use Search again.' : 'Ask the PH team to search again.'}</p>}
      {lookup.state === 'failed' && <p className="ii-order-warn">{lookup.error || 'The search failed. Search again.'}</p>}
      {lookup.state === 'done' && <>
        <p className="muted xs ii-order-mail">
          Searched: {(cov.mailboxes || []).join(' + ') || 'no mailbox'} · {plural(emails.length, 'email')} found
          {(cov.capped || []).length > 0 ? ' · the search hit its limit, so this may not be everything' : ''}
        </p>
        {(cov.errors || []).map((e) => <p key={e} className="ii-order-warn">{e}</p>)}
        {!emails.length && !(cov.errors || []).length && <p className="muted sm">No email carrying this number was found. Check the number, or try the other number printed on the slip.</p>}
        {(f.alternates || []).length > 0 && (
          <p className="ii-order-warn">These emails also carry another order number: <b>{f.alternates.join(', ')}</b>. Check it is the same order before using this for a claim.</p>
        )}
        {(f.cancels || []).map((c) => <p key={c.key} className="ii-order-warn">Read this email — it may cancel or refund part of the order: “{c.subject}”{c.date ? ` · ${when(c.date)}` : ''}</p>)}

        {f.order && (
          <>
            <div className="muted xs ii-order-label">The order — {plural(f.order.pairs, 'pair')}{f.order.sourceKind === 'shipment' ? ' (from the shop’s shipment email; no order confirmation was read)' : ''}</div>
            <div className="ii-order-table"><table className="mr-lines">
              <thead><tr><th>Shoe</th><th>Style code</th><th>Size</th><th>Qty</th><th>Price</th></tr></thead>
              <tbody>
                {f.order.lines.map((r, i) => (
                  <tr key={i}><td>{r.name || '—'}</td><td>{r.styleCode || r.storeSku || '—'}</td><td>{r.size || '—'}</td><td>{r.qty}</td><td>{r.price != null ? money(r.price) : '—'}</td></tr>
                ))}
              </tbody>
            </table></div>
          </>
        )}
        {!f.order && emails.length > 0 && <p className="muted sm">No order confirmation could be read, so the list of shoes on the order is not known from the emails.</p>}

        {((f.parcels || []).length > 0 || (f.untracked || []).length > 0) && (
          <>
            <div className="muted xs ii-order-label">Parcels — {plural((f.parcels || []).length, 'tracking number')}</div>
            <div className="ii-order-parcels">
              {(f.parcels || []).map((p) => {
                const got = received[p.tracking];
                return (
                  <div key={p.tracking} className="ii-order-parcel" data-tracking={p.tracking}>
                    <div>
                      <TrackingLink number={p.tracking} carrier={p.carrier} />
                      {p.carrier ? <span className="muted"> · {p.carrier}</span> : null}
                      {p.status ? <span className="muted"> · the emails say: {PARCEL[p.status] || p.status}</span> : null}
                      {p.pkg ? <span className="muted"> · package {p.pkg.i} of {p.pkg.n}</span> : null}
                      {p.shipDate ? <span className="muted"> · shipped {p.shipDate}</span> : null}
                      {p.weight ? <span className="muted"> · {p.weight}</span> : null}
                    </div>
                    <div className="sm"><span className="muted">Shop says inside: </span>{p.said ? itemsLine(p.items) : <span className="muted">the emails do not say what is in this parcel</span>}</div>
                    <div className="sm"><span className="muted">We scanned in: </span>
                      {got ? <>{got.pairs ? `${plural(got.pairs, 'pair')} — ${itemsLine(got.items.map((i) => ({ qty: i.qty, styleCode: i.sku, size: i.size })))}` : 'the box is received, no pairs scanned in it'}<span className="muted"> ({got.boxes.map((b) => `${b.tag}${b.date ? `, ${b.date}` : ''}${b.byEnding ? ', matched by the end of the scanned label' : ''}`).join('; ')})</span></>
                        : <span className="muted">nothing under this tracking number yet</span>}
                    </div>
                    {p.conflict && <div className="ii-order-warn">Two emails list different shoes for this parcel — the fuller list is shown. Open the emails below.</div>}
                    {(p.alt || []).length > 0 && <div className="muted xs">The parcel email’s own order number: {p.alt.join(', ')}</div>}
                  </div>
                );
              })}
              {(f.untracked || []).map((u, i) => (
                <div key={`u${i}`} className="ii-order-parcel">
                  <div>{u.pkg ? `Package ${u.pkg.i} of ${u.pkg.n}` : 'A package'}<span className="muted"> · no tracking number emailed yet{u.emailedAt ? ` · ${when(u.emailedAt)}` : ''}</span></div>
                  <div className="sm"><span className="muted">Shop says inside: </span>{itemsLine(u.items)}</div>
                </div>
              ))}
            </div>
            <p className="muted sm ii-order-totals">
              {f.counts?.ordered != null ? `Ordered ${plural(f.counts.ordered, 'pair')} · ` : ''}shop’s emails list {plural(f.counts?.shippedPairs || 0, 'pair')} in {plural(f.counts?.parcelsWithContents || 0, 'parcel')} · we scanned in {plural(gotPairs, 'pair')} under these tracking numbers
              <span className="muted xs"> (as of {when(lookup.receivedAt)})</span>
              {canWork && <> · <button type="button" className="link-btn" disabled={!!busy} onClick={() => run('received', () => api.inboundIssueOrderReceived(row.id))}>{busy === 'received' ? 'Reading…' : 'Read again'}</button></>}
            </p>
          </>
        )}

        {emails.length > 0 && (
          <details className="ii-order-emails" open={review.length > 0 && usedList.length === 0}>
            <summary>Emails — {usedList.length} used{review.length ? `, ${review.length} to review` : ''}</summary>
            {usedList.length > 0 && <>
              <div className="muted xs ii-order-label">Used</div>
              <ul>{usedList.map((ev) => <EmailRow key={ev.key} ev={ev} used canWork={canWork} busy={!!busy} onTick={tick} />)}</ul>
            </>}
            {review.length > 0 && <>
              <div className="muted xs ii-order-label">Not used — tick one to include it</div>
              <ul>{review.map((ev) => <EmailRow key={ev.key} ev={ev} used={false} canWork={canWork} busy={!!busy} onTick={tick} />)}</ul>
            </>}
          </details>
        )}
      </>}
    </div>
  );
}

/** The dialog: order number (typed), merchant (optional, from the shared list or added here). */
export function OrderSearchDialog({ row, defaultOrder = '', onClose, onChanged, setNote, onSignOut }) {
  const last = row.order_lookup || null;
  const [orderNumber, setOrderNumber] = useState(last?.orderNumber || defaultOrder || '');
  const [merchant, setMerchant] = useState(last?.merchant || '');
  const [merchants, setMerchants] = useState(null);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    let off = false;
    api.orderMerchants().then((r) => { if (!off) setMerchants(r.merchants || []); })
      .catch((e) => { if (e.unauthorized) return onSignOut(); if (!off) setMerchants([]); });
    return () => { off = true; };
  }, []);
  // The merchant saved on the last search is offered even before the list has loaded.
  const options = [...new Set([...(merchants || []), ...(merchant ? [merchant] : [])])].sort((a, b) => a.localeCompare(b));

  async function addMerchant() {
    const name = newName.replace(/\s+/g, ' ').trim();
    if (name.length < 2) return setErr('Type the merchant’s name.');
    setBusy('add'); setErr('');
    try {
      const r = await api.addOrderMerchant(name);
      setMerchants(r.merchants || []); setMerchant(r.name || name); setAdding(false); setNewName('');
    } catch (e) { if (e.unauthorized) return onSignOut(); setErr(e.message); }
    setBusy('');
  }
  async function search(e) {
    e.preventDefault();
    const n = orderNumber.trim();
    if (n.replace(/\s+/g, '').length < 5) return setErr('Type the order number: at least 5 letters or digits.');
    setBusy('search'); setErr('');
    try {
      await api.inboundIssueOrderSearch(row.id, n, merchant);
      onChanged();
      setNote(`#${row.id}: searching the mailboxes for order #${n.replace(/\s+/g, '').toUpperCase()}. The order file appears on the case by itself.`);
      onClose();
    } catch (e2) { if (e2.unauthorized) return onSignOut(); setErr(e2.message); setBusy(''); }
  }

  return (
    <div className="modal-overlay" onClick={busy ? undefined : onClose}>
      <form className="modal form-modal" role="dialog" aria-modal="true" aria-label={`Find the order email for #${row.id}`} onClick={(e) => e.stopPropagation()} onSubmit={search}>
        <h3 className="modal-title">Find the order email — case #{row.id}</h3>
        <p className="modal-msg">Type the order number. The connected mailboxes are searched for it and for each of its tracking numbers; the order, its parcels and what we scanned in are put on this case.</p>
        <label className="field">
          <span>Order number</span>
          <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} maxLength={60} autoFocus placeholder="e.g. T03000000E86H9W" autoCapitalize="characters" autoCorrect="off" spellCheck={false} disabled={busy === 'search'} />
        </label>
        <label className="field">
          <span>Merchant <span className="muted">(optional)</span></span>
          <select value={adding ? ADD : merchant} disabled={busy === 'search'} aria-label="Merchant"
            onChange={(e) => { if (e.target.value === ADD) { setAdding(true); } else { setAdding(false); setMerchant(e.target.value); } }}>
            <option value="">Any merchant</option>
            {options.map((m) => <option key={m} value={m}>{m}</option>)}
            <option value={ADD}>+ Add a merchant…</option>
          </select>
        </label>
        {adding && (
          <div className="ii-order-add">
            <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} placeholder="Merchant name, e.g. Finish Line" aria-label="New merchant name"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addMerchant(); } }} />
            <button type="button" className="btn sm primary" disabled={busy === 'add' || newName.trim().length < 2} onClick={addMerchant}>{busy === 'add' ? 'Saving…' : 'Save to the list'}</button>
            <button type="button" className="btn sm ghost" onClick={() => { setAdding(false); setNewName(''); }}>Cancel</button>
          </div>
        )}
        {err && <p className="error-text" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy === 'search'}>Close</button>
          <button type="submit" className="btn primary" disabled={!!busy || adding}>{busy === 'search' ? 'Starting…' : 'Search the mailboxes'}</button>
        </div>
      </form>
    </div>
  );
}
