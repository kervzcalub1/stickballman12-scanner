// Online Orders — shoes the PH team bought from an online store (docs/context/online-orders.md).
//
// Three jobs on one page:
//   · PH records the order: what, from where, the tracking number once it ships, and the
//     order's coupon / tax / shipping / gift-card discount / cashback — which turn into what each
//     pair ACTUALLY cost (orderCosts, src/lib/onlineOrders.js).
//   · The WAREHOUSE sees what to expect ("Expected": shipped, not counted in yet) and
//     counts each parcel in; pairs that never arrived split off as not delivered.
//   · A cancelled or undelivered line's refund is TRACED: refunded, or followed up
//     (asked the store → waiting → refunded with the amount), every step in the history.
//
// Its own list, deliberately not a purchase order (owner's call, 2026-10-01).
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { TrackingLink } from '../components/TrackingLink.jsx';
import { TopBar, Modal, FormModal, NumField } from '../components/common.jsx';
import { ReceiptDetail } from './Receipts.jsx';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { ONLINE_ORDERS_HELP, onlineOrdersHelpKey, onlineOrdersTour, LIST_CAP } from '../lib/help/onlineOrders.js';
import { estToday, estCivilFromYmd, PH_DATE, PH_DATETIME } from '../lib/format.js';
import {
  orderCosts, orderCode, orderStage, STAGE_LABEL, CANCEL_REASONS, REASON_LABEL, REFUND_STATES, needsFollowUp, isCancelled,
  splitTracking, formatTracking,
} from '../lib/onlineOrders.js';

const money = (v) => (v == null || Number.isNaN(Number(v)) ? '—' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const dateOf = (ymdStr) => (ymdStr ? PH_DATE.format(estCivilFromYmd(ymdStr)) : '—');
const when = (ts) => (ts ? `${PH_DATETIME.format(new Date(ts))} EST` : '');
// Whole days since a refund was asked for — "waiting 9 days" is what makes a chase happen.
const daysSince = (ts) => (ts ? Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 86_400_000)) : null);

const VIEWS = [
  ['all', 'All'],
  ['expected', 'Expected', 'expected'],
  ['ordered', 'No tracking yet'],
  ['followup', 'Refund follow-up', 'followup'],
  ['partial', 'Partly cancelled'],
  ['cancelled', 'Cancelled'],
];

const VIEW_LABEL = Object.fromEntries(VIEWS.map(([k, label]) => [k, label]));

const blankLine = () => ({ key: Math.random().toString(36).slice(2), sku: '', name: '', size: '', qty: '1', unit_price: '' });

export function OnlineOrders({ user, onHome, onSignOut }) {
  // PH records and chases; the warehouse reads and counts in. Admin does both.
  const canEdit = user?.role !== 'warehouse';
  const canReceive = true;
  const [view, setView] = useQueryParam('view', canEdit ? 'all' : 'expected');
  const [q, setQ] = useQueryParam('q', '');
  const [openId, setOpenId] = useQueryParam('o', '');
  const [orders, setOrders] = useState(null);
  const [counts, setCounts] = useState({ needs_request: 0, requested: 0, expected: 0 });
  const [error, setError] = useState('');
  // The form is in the URL (?e=new | ?e=<id>) so Back leaves it, like every other step
  // on this page (QA: Back changed the URL but left the form on screen).
  const [editing, setEditingRaw] = useQueryParam('e', '');
  const openEditor = (v) => setEditingRaw(String(v), { replace: false });

  async function load() {
    try {
      const r = await api.onlineOrders({ q: q.trim(), view });
      setOrders(r.orders || []); setCounts(r.counts || {}); setError('');
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
  }
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [q, view]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['online_orders', 'online_order_lines', 'email_receipts', 'online_order_receipt_checks'], async () => {
    const r = await api.onlineOrders({ q: q.trim(), view });
    const next = r.orders || [];
    setOrders((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    setCounts(r.counts || {}); setError('');
  }, { mount: false, paused: !!editing });

  if (editing && canEdit) {
    return (
      <div className="app">
        <TopBar title="Online Orders" onHome={onHome} onSignOut={onSignOut} />
        <EditLoader id={editing === 'new' ? null : editing} onSignOut={onSignOut}
          onCancel={() => setEditingRaw('')}
          onSaved={(id) => { setEditingRaw('', { replace: true }); setOpenId(String(id), { replace: true }); load(); }} />
      </div>
    );
  }
  if (openId) {
    return (
      <div className="app">
        <TopBar title="Online Orders" onHome={onHome} onSignOut={onSignOut} />
        <OrderDetail id={openId} canEdit={canEdit} canReceive={canReceive} onSignOut={onSignOut}
          isAdmin={user?.role === 'admin' || user?.role === 'superadmin'} onOpenOrder={(oid) => setOpenId(String(oid), { replace: false })}
          onBack={() => setOpenId('')} onEdit={(o) => openEditor(o.id)} onDeleted={() => { setOpenId(''); load(); }} />
      </div>
    );
  }

  const followUps = (counts.needs_request || 0) + (counts.requested || 0);
  return (
    <div className="app">
      <TopBar title="Online Orders" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">
          {canEdit
            ? 'Shoes bought from an online store — what was ordered, the tracking number once it ships, and what each pair actually cost after the coupon, tax, shipping, gift card discount and cashback. Cancelled or missing pairs keep their refund here until it is back.'
            : 'Shoes the PH team bought online. “Expected” is what is on its way — when the parcel lands, open the order and count it in.'}
        </p>
        <div className="oo-toolbar">
          <div className="seg sm" role="group" aria-label="Show">
            {VIEWS.map(([k, label, badge]) => {
              const n = badge === 'expected' ? counts.expected : badge === 'followup' ? followUps : 0;
              return (
                <button key={k} type="button" className={`seg-btn${view === k ? ' on' : ''}`} aria-pressed={view === k}
                  onClick={() => setView(k)}>
                  {label}{n ? <span className="seg-n">{n}</span> : null}
                </button>
              );
            })}
          </div>
          <input type="search" className="oo-search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Store, order #, tracking #, SKU…" aria-label="Search online orders" />
          {canEdit && <button type="button" className="btn primary" data-guide="oo-new" onClick={() => openEditor('new')}>+ New order</button>}
        </div>
        {view === 'followup' && followUps > 0 && (
          <p className="muted sm" data-guide="oo-followup-sum">
            <b>{counts.needs_request || 0}</b> not asked for yet · <b>{counts.requested || 0}</b> asked and waiting — oldest first inside each order.
          </p>
        )}
      </div>
      {error && <div className="error mt" data-testid="oo-error">{error}</div>}
      <div className="card">
        {/* A read that failed is not "Loading…" for ever, and never leaves the list of
            another tab or search under this one: it says so, with a way to read again. */}
        {error ? (
          <p className="muted" data-testid="oo-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={() => { setError(''); setOrders(null); load(); }}>↻ Try again</button></p>
        ) : orders == null ? <p className="muted" data-testid="oo-loading">Loading…</p> : !orders.length ? (
          <p className="muted" data-testid="oo-empty">{q.trim()
            // The search reads the picked tab only: say so, or an order on another tab reads as "does not exist".
            ? (view === 'all' ? `Nothing matches “${q}”.` : `Nothing on “${VIEW_LABEL[view] || view}” matches “${q}”. Press “All” to search every order.`)
            : view === 'expected' ? 'Nothing on its way right now.' : view === 'ordered' ? 'No order is waiting for a tracking number.' : view === 'followup' ? 'No refunds waiting — every cancelled pair is settled.' : view === 'partial' ? 'No partly cancelled orders.' : view === 'cancelled' ? 'No fully cancelled orders.' : 'No online orders yet.'}</p>
        ) : (
          <>
            <div className="oo-list">
              {orders.map((o) => <OrderRow key={o.id} o={o} onOpen={() => setOpenId(String(o.id), { replace: false })} />)}
            </div>
            {orders.length >= LIST_CAP && (
              <p className="muted sm mt" data-testid="oo-capped">This list shows up to {LIST_CAP} orders. Type in the search box to find an older one.</p>
            )}
          </>
        )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="Online Orders" help={ONLINE_ORDERS_HELP} tour={onlineOrdersTour} fallback="ph_all"
        helpKey={onlineOrdersHelpKey({ screen: 'list', canEdit, loaded: orders != null, error: !!error, rows: (orders || []).length, q: !!q.trim(), view,
          capped: (orders || []).length >= LIST_CAP, followUps })} />
    </div>
  );
}

function StagePill({ stage }) {
  return <span className={`oo-stage ${stage}`}>{STAGE_LABEL[stage] || stage}</span>;
}

function OrderRow({ o, onOpen }) {
  const active = o.lines.filter((l) => !isCancelled(l));
  // The store cancelling pairs and the warehouse finding pairs missing are different
  // stories, so they get their own chips — "3 of 5 cancelled" is a partly cancelled order.
  const pairsOf = (ls) => ls.reduce((n, l) => n + l.qty, 0);
  const missingPairs = pairsOf(o.lines.filter((l) => isCancelled(l) && l.cancel_reason === 'not_delivered'));
  const cancelledPairs = pairsOf(o.lines.filter((l) => isCancelled(l) && l.cancel_reason !== 'not_delivered'));
  const orderedPairs = pairsOf(o.lines);
  const chase = o.lines.filter(needsFollowUp);
  return (
    <button type="button" className="oo-row" onClick={onOpen}>
      <span className="oo-row-main">
        <span className="oo-row-title"><b>{orderCode(o.id)}</b> · {o.store}{o.order_number ? <span className="muted"> · #{o.order_number}</span> : null} <StagePill stage={o.stage} /></span>
        <span className="muted sm">
          {o.tracking_number ? <>Tracking {o.tracking_number}</> : 'No tracking number yet'} · ordered {dateOf(o.ordered_on)}
        </span>
        <span className="muted sm oo-row-skus">{active.map((l) => `${l.sku} US ${l.size}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(' · ') || '—'}</span>
      </span>
      <span className="oo-row-side">
        <span><b>{o.totals.units}</b> pair{o.totals.units === 1 ? '' : 's'} · <b>{money(o.totals.total)}</b></span>
        {o.receipt_link?.state === 'linked' && (
          <span className={`oo-chip ${o.receipt_link.agrees === false ? 'warn' : 'ok'}`} title={o.receipt_link.agrees === false ? `The receipt has ${o.receipt_link.receiptPairs} pairs, ${o.receipt_link.entered} are entered under this order #` : 'The emailed receipt is linked'}>
            {o.receipt_link.agrees === false ? 'Receipt differs' : 'Receipt linked'}
          </span>
        )}
        {cancelledPairs > 0 && <span className="oo-chip muted">{cancelledPairs} of {orderedPairs} cancelled</span>}
        {missingPairs > 0 && <span className="oo-chip muted">{missingPairs} missing</span>}
        {chase.length > 0 && <span className="oo-chip warn">{chase.length} refund{chase.length === 1 ? '' : 's'} to chase</span>}
      </span>
    </button>
  );
}

// ---- One order ---------------------------------------------------------------------
function OrderDetail({ id, canEdit, canReceive, isAdmin, onSignOut, onBack, onEdit, onDeleted, onOpenOrder }) {
  const [data, setData] = useState(null);   // { order, events }
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null); // { kind, line? }

  async function load() {
    try { setData(await api.onlineOrder(id)); setError(''); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
  }
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['online_orders', 'online_order_lines', 'online_order_events', 'email_receipts', 'online_order_receipt_checks', 'online_order_shipments', 'batches'], async () => {
    const d = await api.onlineOrder(id);
    setData((cur) => (JSON.stringify(cur) === JSON.stringify(d) ? cur : d));
  }, { mount: false, paused: !!dialog });

  const guide = (state) => (
    <PageGuide name="Online Orders" help={ONLINE_ORDERS_HELP} tour={onlineOrdersTour} fallback="ph_all" closeSignal={dialog ? dialog.kind : ''}
      helpKey={onlineOrdersHelpKey({ screen: 'order', canEdit, ...state })} />
  );
  if (error && !data) return <><div className="card"><div className="error" data-testid="oo-order-error">{error}</div><button className="btn ghost sm mt" onClick={onBack}>← Online orders</button></div>{guide({ error: true })}</>;
  if (!data) return <><div className="card"><p className="muted" data-testid="oo-order-loading">Loading…</p></div>{guide({})}</>;
  const o = data.order;
  const active = o.lines.filter((l) => !isCancelled(l));
  const gone = o.lines.filter(isCancelled);
  // The server refuses to delete an order with a refund asked for or received (it is part
  // of the money trail), so the button is not offered then.
  const refundTraced = o.lines.some((l) => l.refund === 'requested' || l.refund === 'refunded');
  const parcelCount = splitTracking(o.tracking_number).length;
  // Dialogs show a failure inside themselves (FormModal catches the throw); the one-tap
  // buttons on a cancelled line have no dialog, so they say it on the page (QA).
  const act = async (body) => { await api.onlineOrderLine(body); setDialog(null); load(); };
  const actNow = async (body) => {
    try { setError(''); await act(body); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); load(); }
  };

  return (
    <>
      <div className="card">
        <button type="button" className="btn ghost sm" onClick={onBack}>← Online orders</button>
        <h2 className="oo-title">{orderCode(o.id)} · {o.store} <StagePill stage={o.stage} /></h2>
        <div className="oo-facts">
          <span><span className="muted xs">Order #</span> {o.order_number || '—'}</span>
          <span><span className="muted xs">Ordered</span> {dateOf(o.ordered_on)}</span>
          <span><span className="muted xs">Tracking</span> {o.tracking_number ? splitTracking(o.tracking_number).map((n, i) => <React.Fragment key={n}>{i > 0 && ', '}<TrackingLink number={n} /></React.Fragment>) : <i className="muted">none yet</i>}</span>
          {o.received_at && <span><span className="muted xs">Counted in</span> {when(o.received_at)}{o.received_by ? ` · ${o.received_by}` : ''}</span>}
          <span><span className="muted xs">Recorded by</span> {o.created_by || '—'}</span>
          {/* Linked by hand on the Batch page — the order says which batch it became. */}
          {(data.batches || []).length > 0 && (
            <span><span className="muted xs">Received in</span> {data.batches.map((b, i) => (
              <React.Fragment key={b.id}>{i > 0 && ', '}<a href={`${window.location.pathname.startsWith('/ph/') ? '/ph/batches' : '/batches'}?b=${b.id}`}>{b.batch_code}</a> <span className="muted sm">({b.pairs} pair{b.pairs === 1 ? '' : 's'})</span></React.Fragment>
            ))}</span>
          )}
        </div>
        {o.note && <p className="oo-note">{o.note}</p>}
        <ReceiptLink o={o} canEdit={canEdit} onOpen={() => setDialog({ kind: 'receipt' })} onOpenOrder={onOpenOrder} onSignOut={onSignOut} onChanged={load} />
        <Parcels o={o} parcels={data.parcels || []} canEdit={canEdit} onOpenOrder={onOpenOrder} onSignOut={onSignOut} onChanged={load} />
        <div className="oo-actions" data-guide="oo-order-actions">
          {canEdit && <button type="button" className="btn sm" onClick={() => onEdit(o)}>{o.tracking_number ? 'Edit order' : 'Edit · add tracking #'}</button>}
          {/* Ordered too: a parcel that turns up before anyone typed its tracking number
              still gets counted in (QA). */}
          {canReceive && (o.stage === 'shipped' || o.stage === 'ordered') && <button type="button" className="btn sm primary" onClick={() => setDialog({ kind: 'receive' })}>Count it in…</button>}
          {canEdit && !o.received_at && !refundTraced && <button type="button" className="btn sm ghost oo-danger" onClick={() => setDialog({ kind: 'delete' })}>Delete</button>}
        </div>
        {error && <div className="error mt" data-testid="oo-order-error">{error}</div>}
      </div>

      <div className="card" data-guide="oo-pairs">
        <h3 className="rows-title">{o.received_at ? 'Received' : 'Coming'} <span className="muted">({active.reduce((n, l) => n + l.qty, 0)} pair{active.reduce((n, l) => n + l.qty, 0) === 1 ? '' : 's'})</span></h3>
        {!active.length ? <p className="muted">Nothing — every line was cancelled.</p> : (
          <table className="oo-lines">
            <thead><tr><th>Shoe</th><th>Size</th><th>Qty</th><th>Price ea</th><th title="Price − coupon share + tax share + shipping share, less the gift card discount and the cashback % (on price after coupon)">Actual cost ea</th><th /></tr></thead>
            <tbody>
              {active.map((l) => (
                <tr key={l.id}>
                  <td><b>{l.sku}</b>{l.name ? <span className="muted sm"> {l.name}</span> : null}</td>
                  <td>{l.size}</td>
                  <td>{l.qty}</td>
                  <td>{money(l.unit_price)}</td>
                  <td title={l.parts ? `$${l.parts.price} − coupon $${l.parts.coupon} + tax $${l.parts.tax} + shipping $${l.parts.shipping} − gift card $${l.parts.gc}${l.parts.cashback ? ` − cashback $${l.parts.cashback}` : ''}` : ''}><b>{money(l.each)}</b></td>
                  {/* Once counted in, these pairs are on the shelf — nothing left to cancel. */}
                  <td>{canEdit && !o.received_at && <button type="button" className="btn sm ghost" onClick={() => setDialog({ kind: 'cancel', line: l })}>Cancel…</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="oo-money">
          <span>Subtotal {money(o.totals.subtotal)}</span>
          <span>− coupon {money(o.coupon)}</span>
          <span>+ tax {money(o.tax)}</span>
          <span>+ shipping {money(o.shipping)}</span>
          <span>= paid {money(o.totals.paid)}</span>
          {o.gc_pct > 0 && <span>− gift card {Number(o.gc_pct)}%</span>}
          {o.totals?.cashback > 0 && <span>− cashback {o.cashback_pct}% {money(o.totals.cashback)}</span>}
          <b>Actual cost {money(o.totals.total)}</b>
        </div>
      </div>

      {gone.length > 0 && (
        <div className="card" data-guide="oo-gone">
          <h3 className="rows-title">Cancelled &amp; not delivered <span className="muted">— the refund is tracked until it is back</span></h3>
          <div className="oo-gone">
            {gone.map((l) => <CancelledLine key={l.id} l={l} canEdit={canEdit && !o.received_at} canChase={canEdit} onDialog={setDialog} onAct={actNow} />)}
          </div>
        </div>
      )}

      <div className="card" data-guide="oo-history">
        <h3 className="rows-title">History</h3>
        <ol className="oo-history">
          {data.events.map((e) => (
            <li key={e.id}><span className="muted sm">{when(e.at)} · {e.actor || '—'}</span> <b>{EVENT_LABEL[e.action] || e.action}</b>{e.detail ? ` — ${e.detail}` : ''}</li>
          ))}
        </ol>
      </div>

      {dialog?.kind === 'cancel' && (
        <FormModal title={`Cancel ${dialog.line.sku} US ${dialog.line.size}`}
          message="Cancelled pairs come off the order's cost and stay here with their refund until it is settled."
          fields={[
            ...(dialog.line.qty > 1 ? [{ name: 'qty', label: `How many of the ${dialog.line.qty}?`, type: 'number', min: 1, max: dialog.line.qty, value: String(dialog.line.qty), required: true }] : []),
            { name: 'reason', label: 'Why', type: 'select', value: 'oot', options: CANCEL_REASONS.map(([value, label]) => ({ value, label })) },
            { name: 'refund', label: 'Refund', type: 'select', value: 'refunded', options: [{ value: 'refunded', label: 'Refunded with the cancellation' }, { value: 'needs_request', label: 'Not yet — needs follow-up' }] },
            { name: 'amount', label: 'Amount refunded (if refunded)', type: 'number', step: '0.01', min: 0, value: dialog.line.lineTotal != null ? String(dialog.line.lineTotal.toFixed(2)) : '', hint: 'What came back — checked at the audit.' },
            { name: 'note', label: 'Note', type: 'textarea', rows: 2, placeholder: 'e.g. store email 10/01, size sold out' },
          ]}
          submitLabel="Cancel pairs" danger onClose={() => setDialog(null)}
          onSubmit={(v) => act({ lineId: dialog.line.id, action: 'cancel', qty: Number(v.qty || dialog.line.qty), reason: v.reason, refund: v.refund, amount: v.refund === 'refunded' ? v.amount : '', note: v.note })} />
      )}
      {dialog?.kind === 'requested' && (
        <FormModal title="Refund requested" message={`${dialog.line.qty} × ${dialog.line.sku} US ${dialog.line.size} — the line moves to “waiting” and shows how long it has been.`}
          fields={[{ name: 'note', label: 'How was it asked?', type: 'textarea', rows: 2, placeholder: 'e.g. chat with the store, ticket #48213' }]}
          submitLabel="Mark requested" onClose={() => setDialog(null)}
          onSubmit={(v) => act({ lineId: dialog.line.id, action: 'refund', to: 'requested', note: v.note })} />
      )}
      {dialog?.kind === 'refunded' && (
        <FormModal title="Refund received" message={`${dialog.line.qty} × ${dialog.line.sku} US ${dialog.line.size}`}
          fields={[
            { name: 'amount', label: 'Amount that came back', type: 'number', step: '0.01', min: 0, required: true, value: dialog.line.unit_price != null ? String((dialog.line.unit_price * dialog.line.qty).toFixed(2)) : '' },
            { name: 'note', label: 'Note', type: 'textarea', rows: 2, placeholder: 'e.g. back on the card 10/08' },
          ]}
          submitLabel="Mark refunded" onClose={() => setDialog(null)}
          onSubmit={(v) => act({ lineId: dialog.line.id, action: 'refund', to: 'refunded', amount: v.amount, note: v.note })} />
      )}
      {dialog?.kind === 'receive' && (
        <FormModal title={`Count in ${orderCode(o.id)}`}
          message={`How many of each actually arrived? Anything short is recorded as not delivered, with its refund to follow up.${parcelCount > 1 ? ` This order comes in ${parcelCount} parcels. Count it in only when every parcel is here: the count is recorded once and cannot be taken back on this page.` : ''}`}
          fields={active.map((l) => ({ name: `l${l.id}`, label: `${l.sku} US ${l.size} — ordered ${l.qty}`, type: 'number', min: 0, max: l.qty, value: String(l.qty), required: true }))}
          submitLabel="Record the count" onClose={() => setDialog(null)}
          onSubmit={async (v) => {
            await api.receiveOnlineOrder(o.id, active.map((l) => ({ lineId: l.id, got: Number(v[`l${l.id}`]) })));
            setDialog(null); load();
          }} />
      )}
      {dialog?.kind === 'receipt' && o.receipt && (
        <ReceiptDetail id={o.receipt.id} isAdmin={isAdmin} onClose={() => setDialog(null)} onSignOut={onSignOut} />
      )}
      {dialog?.kind === 'delete' && (
        <Modal type="warn" title={`Delete ${orderCode(o.id)}?`}
          message="Only for an order recorded by mistake. A real order that fell through is cancelled line by line instead, so its refund stays traceable."
          onClose={() => setDialog(null)}>
          <button className="btn danger" onClick={async () => {
            try { await api.deleteOnlineOrder(o.id); onDeleted(); } catch (err) { setError(err.message); setDialog(null); }
          }}>Delete order</button>
          <button className="btn ghost" onClick={() => setDialog(null)}>Keep it</button>
        </Modal>
      )}
      {guide({ loaded: true, error: !!error, stage: o.stage, chase: gone.some(needsFollowUp),
        receiptDiffers: o.receipt_link?.state === 'linked' && o.receipt_link.agrees === false,
        parcelLoose: (data.parcels || []).some((p) => p.order_id == null) })}
    </>
  );
}

// The emailed receipt for this order number: found by itself when the number is saved
// (api/_lib/online-order-receipts.js), linked by the number, never stored on the order. A store
// that ships one order in four parcels is entered as four online orders with the same number,
// so the receipt's pairs are checked against all of them together.
function ReceiptLink({ o, canEdit, onOpen, onOpenOrder, onSignOut, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const k = o.receipt_link || { state: 'none' };
  const same = o.same_order || [];
  async function find() {
    setBusy(true); setMsg('');
    try {
      const r = await api.onlineOrderFindReceipt(o.id);
      if (r.state !== 'found') setMsg('No email with this order number in the mailbox.');
      onChanged();
    } catch (err) { if (err.unauthorized) return onSignOut(); setMsg(err.message); }
    setBusy(false);
  }
  const findBtn = (label) => canEdit && <button type="button" className="btn sm" onClick={find} disabled={busy}>{busy ? 'Searching the mailbox…' : label}</button>;
  return (
    <div className={`oo-receipt ${k.state}${k.agrees === false ? ' differs' : ''}`} data-receipt-state={k.state} data-guide="oo-receipt">
      <span className="oo-receipt-label">Receipt</span>
      {k.state === 'linked' ? (
        <div className="oo-receipt-body">
          <button type="button" className="oo-receipt-open" onClick={onOpen}>
            <b>{o.receipt.subject || `Order #${o.order_number}`}</b>
            <span className="muted sm"> · {k.receiptPairs ? `${k.receiptPairs} pair${k.receiptPairs === 1 ? '' : 's'}` : 'no item lines read'}{o.receipt.total != null ? ` · ${money(o.receipt.total)}` : ''}{o.receipt.received_at ? ` · emailed ${when(o.receipt.received_at)}` : ''}</span>
          </button>
          {(same.length > 1 || k.agrees === false) && (
            <p className="oo-receipt-sum">
              {same.length > 1 ? <>Order #{o.order_number} is entered as <b>{same.length} parcels</b>: </> : <>Entered here: </>}
              {same.map((s, i) => (
                <React.Fragment key={s.id}>
                  {i > 0 ? ' + ' : ''}
                  {Number(s.id) === Number(o.id)
                    ? <b>{orderCode(s.id)} ({s.pairs})</b>
                    : <button type="button" className="oo-receipt-sib" onClick={() => onOpenOrder(s.id)}>{orderCode(s.id)} ({s.pairs})</button>}
                </React.Fragment>
              ))}
              {' '}= <b>{k.entered} pair{k.entered === 1 ? '' : 's'}</b>
              {k.agrees === true && <span className="oo-receipt-ok"> — matches the receipt</span>}
              {k.agrees === false && <span className="oo-receipt-bad"> — the receipt says {k.receiptPairs}</span>}
            </p>
          )}
        </div>
      ) : k.state === 'no_number' ? (
        <span className="muted sm">Add the order # and the emailed receipt is found and linked by itself.</span>
      ) : k.state === 'looking' ? (
        <span className="muted sm">Looking in the mailbox for #{o.order_number}…</span>
      ) : (
        <div className="oo-receipt-body">
          <span className="muted sm">
            {k.state === 'none' ? `Not looked for yet.`
              : k.state === 'error' ? `The mailbox search failed${k.checkedAt ? ` (${when(k.checkedAt)})` : ''}.`
                : `No email with #${o.order_number} in the mailbox${k.checkedAt ? ` (checked ${when(k.checkedAt)})` : ''}.`}
            {k.retrying ? ' It is looked for again by itself.' : ''}
          </span>
          {findBtn(k.state === 'none' ? 'Find the receipt' : 'Check again')}
        </div>
      )}
      {msg && <span className="error sm">{msg}</span>}
    </div>
  );
}

// The parcels the store's shipping emails describe for this order number (one email per
// parcel: its tracking number and the pairs inside). Each is put on its online order by itself
// (api/_lib/online-order-shipments.js): the number filled in, or the pairs split into their
// own entry. One that could not be placed for sure is listed as such, for a person.
const PARCEL_STATUS = { on_the_way: 'On the way', out_for_delivery: 'Out for delivery', delivered: 'Delivered' };
function Parcels({ o, parcels, canEdit, onOpenOrder, onSignOut, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const waiting = !!String(o.order_number || '').trim() && !o.tracking_number && !o.received_at;
  if (!parcels.length && !(canEdit && waiting)) return null;
  async function check() {
    setBusy(true); setMsg('');
    try {
      const r = await api.onlineOrderFindReceipt(o.id);
      const n = (r.placed || []).length;
      setMsg(r.shipping !== 'ok' ? 'The shipping emails could not be read on this server.'
        : n ? `${n} parcel${n === 1 ? '' : 's'} put on ${n === 1 ? 'its' : 'their'} order.`
          : r.parcels ? 'Nothing new: every parcel in the emails was already looked at.' : 'No shipping email for this order number yet.');
      onChanged();
    } catch (err) { if (err.unauthorized) return onSignOut(); setMsg(err.message); }
    setBusy(false);
  }
  return (
    <div className="oo-receipt oo-parcels" data-parcels={parcels.length} data-guide="oo-parcels">
      <span className="oo-receipt-label">Parcels</span>
      <div className="oo-receipt-body">
        {parcels.length ? (
          <ul className="oo-parcel-list">
            {parcels.map((p) => (
              <li key={p.tracking_number}>
                <TrackingLink number={p.tracking_number} carrier={p.carrier || undefined}>{p.tracking_number}</TrackingLink>
                <span className="muted sm"> · {p.pairs ? `${p.pairs} pair${p.pairs === 1 ? '' : 's'}` : 'pairs not listed'} · {PARCEL_STATUS[p.status] || p.status}</span>
                {p.order_id == null ? <span className="oo-receipt-bad"> · not on an order yet</span>
                  : Number(p.order_id) === Number(o.id) ? <b> · this entry</b>
                    : <> · <button type="button" className="oo-receipt-sib" onClick={() => onOpenOrder(p.order_id)}>{orderCode(p.order_id)}</button></>}
              </li>
            ))}
          </ul>
        ) : <span className="muted sm">No shipping email for #{o.order_number} yet. When the store ships, the tracking number is filled in by itself.</span>}
        <span className="muted xs">From the store’s shipping emails.{parcels.some((p) => p.order_id == null) ? ' A parcel that is not on an order could not be matched for sure: add its number by hand.' : ''}</span>
        {canEdit && <button type="button" className="btn sm ghost" onClick={check} disabled={busy}>{busy ? 'Reading the emails…' : 'Check the emails now'}</button>}
        {msg && <span className="muted sm" role="status">{msg}</span>}
      </div>
    </div>
  );
}

const EVENT_LABEL = {
  batch_linked: 'Linked to a batch', batch_unlinked: 'Batch link removed',
  created: 'Recorded', edited: 'Edited', cancelled: 'Cancelled', restored: 'Cancellation undone', received: 'Counted in',
  refund_requested: 'Refund requested', refund_refunded: 'Refund received', refund_needs_request: 'Refund back to follow-up',
};

function CancelledLine({ l, canEdit, canChase, onDialog, onAct }) {
  const waited = daysSince(l.refund_requested_at);
  return (
    <div className={`oo-gone-row ${l.refund || ''}`}>
      <div>
        <b>{l.qty} × {l.sku}</b> US {l.size} <span className="muted sm">· {money(l.unit_price)} ea</span>
        <div className="muted sm">
          {REASON_LABEL[l.cancel_reason] || 'Cancelled'}{l.cancel_note ? ` — ${l.cancel_note}` : ''} · {when(l.cancelled_at)}{l.cancelled_by ? ` · ${l.cancelled_by}` : ''}
        </div>
      </div>
      <div className="oo-refund">
        <span className={`oo-refund-state ${l.refund}`}>
          {l.refund === 'refunded'
            ? <>Refunded {money(l.refund_amount)}{l.refunded_at ? ` · ${when(l.refunded_at)}` : ''}</>
            : l.refund === 'requested'
              ? <>Requested {waited === 0 ? 'today' : `${waited} day${waited === 1 ? '' : 's'} ago`} — waiting</>
              : REFUND_STATES.needs_request}
        </span>
        {l.refund_note && <span className="muted sm">{l.refund_note}</span>}
        {canChase && (
          <span className="oo-refund-acts">
            {l.refund === 'needs_request' && <button type="button" className="btn sm" onClick={() => onDialog({ kind: 'requested', line: l })}>Mark requested…</button>}
            {l.refund !== 'refunded' && <button type="button" className="btn sm primary" onClick={() => onDialog({ kind: 'refunded', line: l })}>Refund received…</button>}
            {l.refund === 'refunded' && <button type="button" className="btn sm ghost" onClick={() => onAct({ lineId: l.id, action: 'refund', to: 'needs_request' })}>Not actually back</button>}
            {canEdit && l.cancel_reason !== 'not_delivered' && <button type="button" className="btn sm ghost" onClick={() => onAct({ lineId: l.id, action: 'restore' })}>Undo cancel</button>}
          </span>
        )}
      </div>
    </div>
  );
}

// ---- New / edit ----------------------------------------------------------------------
// The form opens from the URL, so an edit fetches the order it is editing fresh — which
// is also what makes the stale-form guard below meaningful.
function EditLoader({ id, onCancel, onSaved, onSignOut }) {
  const [order, setOrder] = useState(id ? null : false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!id) { setOrder(false); return; }
    api.onlineOrder(id).then((r) => setOrder(r.order)).catch((err) => { if (err.unauthorized) return onSignOut(); setError(err.message); });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const guide = (state) => (
    <PageGuide name="Online Orders" help={ONLINE_ORDERS_HELP} tour={onlineOrdersTour} fallback="ph_all"
      helpKey={onlineOrdersHelpKey({ screen: 'form', canEdit: true, ...state })} />
  );
  if (error) return <><div className="card"><div className="error" data-testid="oo-form-load-error">{error}</div><button className="btn ghost sm mt" onClick={onCancel}>Back</button></div>{guide({ error: true })}</>;
  if (order === null) return <><div className="card"><p className="muted" data-testid="oo-form-loading">Loading…</p></div>{guide({})}</>;
  return <OrderForm key={id || 'new'} initial={order || null} onCancel={onCancel} onSaved={onSaved} onSignOut={onSignOut} />;
}

function OrderForm({ initial, onCancel, onSaved, onSignOut }) {
  const [f, setF] = useState(() => ({
    store: initial?.store || '', order_number: initial?.order_number || '', tracking_number: initial?.tracking_number || '',
    ordered_on: initial?.ordered_on || estToday(),
    coupon: initial ? String(initial.coupon || '') : '', tax: initial ? String(initial.tax || '') : '',
    shipping: initial ? String(initial.shipping || '') : '', gc_pct: initial ? String(initial.gc_pct || '') : '',
    cashback_pct: initial ? String(initial.cashback_pct || '') : '',
    note: initial?.note || '',
  }));
  const [lines, setLines] = useState(() => {
    const act = (initial?.lines || []).filter((l) => !isCancelled(l))
      .map((l) => ({ key: String(l.id), sku: l.sku, name: l.name || '', size: l.size, qty: String(l.qty), unit_price: String(l.unit_price) }));
    return act.length ? act : [blankLine()];
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dup, setDup] = useState(null);
  // Typed work is not thrown away without asking (the "Back" button; the browser's own Back
  // still leaves, as it does everywhere).
  const [dirty, setDirty] = useState(false);
  const set = (k) => (v) => { setDirty(true); setF((s) => ({ ...s, [k]: v })); };
  const setLine = (key, k, v) => { setDirty(true); setLines((ls) => ls.map((l) => (l.key === key ? { ...l, [k]: v } : l))); };
  const back = () => { if (!dirty || window.confirm('This order is not saved yet. Leave it? Press OK to leave, or Cancel to stay and press “Save order”.')) onCancel(); };
  // The same function the server applies — what's shown while typing is what gets saved.
  const cost = useMemo(() => orderCosts(f, lines.filter((l) => l.sku || l.unit_price).map((l) => ({ ...l, qty: Number(l.qty) || 0 }))), [f, lines]);
  const cancelledCount = (initial?.lines || []).filter(isCancelled).length;

  async function save(allowDuplicateTracking = false) {
    setBusy(true); setError('');
    try {
      // The active lines this form was built from — the server refuses the save if they
      // changed underneath it (a cancel or a count in another tab).
      const baseLineIds = initial ? initial.lines.filter((l) => !isCancelled(l)).map((l) => l.id) : undefined;
      const r = await api.saveOnlineOrder({ id: initial?.id, ...f, lines: lines.map(({ key, ...l }) => l), allowDuplicateTracking, baseLineIds });
      onSaved(r.id);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      if (err.status === 409 && err.data?.duplicate) setDup(err.data.duplicate);
      else setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="card oo-form">
      <h2 className="oo-title">{initial ? `Edit ${orderCode(initial.id)}` : 'New online order'}</h2>
      <div className="oo-form-grid" data-guide="oo-form-top">
        <label><span className="muted xs">Store *</span><input value={f.store} onChange={(e) => set('store')(e.target.value)} placeholder="Nike.com, Foot Locker…" maxLength={120} /></label>
        <label><span className="muted xs">Order #</span><input value={f.order_number} onChange={(e) => set('order_number')(e.target.value)} maxLength={80} /></label>
        <label><span className="muted xs">Tracking #</span><input value={f.tracking_number} onChange={(e) => set('tracking_number')(e.target.value)} placeholder="Add it once the order ships" maxLength={400} onBlur={(e) => { const v = formatTracking(e.target.value); if (v !== f.tracking_number) set('tracking_number')(v); }} /></label>
        <label><span className="muted xs">Ordered on</span><input type="date" value={f.ordered_on} onChange={(e) => set('ordered_on')(e.target.value)} /></label>
      </div>
      <p className="muted sm">The store’s emailed receipt is found by the <b>order #</b> and linked by itself. So is the <b>tracking #</b>, when the store emails it: an order shipped in several parcels is split into one entry per parcel, each with its own tracking # and pairs.</p>
      {splitTracking(f.tracking_number).length > 1 && <p className="muted sm"><b>{splitTracking(f.tracking_number).length} tracking numbers</b>, one per parcel, with a comma between them: {formatTracking(f.tracking_number)}. Each is tracked by itself.</p>}
      {!f.tracking_number.trim() && <p className="muted sm">No tracking number yet — the order is saved as <b>Ordered</b> and reaches the warehouse’s “Expected” list once one is added.</p>}

      <h3 className="rows-title">Shoes</h3>
      <table className="oo-lines oo-lines-edit" data-guide="oo-form-lines">
        <thead><tr><th>SKU *</th><th>Name</th><th>Size *</th><th>Qty</th><th>Price ea *</th><th>Actual ea</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => {
            const c = cost.lines.find((x) => x.key === l.key);
            return (
              <tr key={l.key}>
                <td><input value={l.sku} onChange={(e) => setLine(l.key, 'sku', e.target.value.toUpperCase())} aria-label={`Line ${i + 1} SKU`} maxLength={60} /></td>
                <td><input value={l.name} onChange={(e) => setLine(l.key, 'name', e.target.value)} aria-label={`Line ${i + 1} name`} maxLength={200} /></td>
                <td><input className="oo-size" value={l.size} onChange={(e) => setLine(l.key, 'size', e.target.value)} aria-label={`Line ${i + 1} size`} maxLength={20} /></td>
                <td><input className="oo-qty" type="number" min="1" inputMode="numeric" value={l.qty} onChange={(e) => setLine(l.key, 'qty', e.target.value)} aria-label={`Line ${i + 1} quantity`} /></td>
                <td><input className="oo-price" type="number" min="0" step="0.01" inputMode="decimal" value={l.unit_price} onChange={(e) => setLine(l.key, 'unit_price', e.target.value)} aria-label={`Line ${i + 1} price`} /></td>
                <td className="oo-each">{c?.each != null && l.unit_price !== '' ? money(c.each) : '—'}</td>
                <td>{lines.length > 1 && <button type="button" className="btn icon ghost remove sm" title="Remove line" onClick={() => { setDirty(true); setLines((ls) => ls.filter((x) => x.key !== l.key)); }}>×</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" className="btn sm ghost" onClick={() => { setDirty(true); setLines((ls) => [...ls, blankLine()]); }}>+ Add a shoe</button>
      {cancelledCount > 0 && <p className="muted sm">{cancelledCount} cancelled line{cancelledCount === 1 ? '' : 's'} are kept as they are — their refunds are tracked on the order.</p>}

      <h3 className="rows-title">The order’s money</h3>
      <div className="oo-money-fields" data-guide="oo-form-money">
        <NumField label="Coupon" prefix="$" value={f.coupon} onChange={set('coupon')} hint="Split evenly per pair" />
        <NumField label="Tax" prefix="$" value={f.tax} onChange={set('tax')} hint="Split by price" />
        <NumField label="Shipping" prefix="$" value={f.shipping} onChange={set('shipping')} hint="Split by price" />
        <NumField label="Gift card discount" suffix="%" value={f.gc_pct} onChange={set('gc_pct')} hint="Off everything paid" />
        <NumField label="Cashback" suffix="%" value={f.cashback_pct} onChange={set('cashback_pct')} hint="On the shoe price only" />
      </div>
      <div className="oo-money">
        <span>{cost.units} pair{cost.units === 1 ? '' : 's'}</span>
        <span>Subtotal {money(cost.subtotal)}</span>
        <span>Paid {money(cost.paid)}</span>
        {cost.cashback > 0 && <span>− cashback {f.cashback_pct}% {money(cost.cashback)}</span>}
        <b>Actual cost {money(cost.total)}</b>
      </div>
      <label className="oo-note-field"><span className="muted xs">Note</span>
        <textarea rows={2} value={f.note} onChange={(e) => set('note')(e.target.value)} maxLength={1000} placeholder="Anything the audit should know" /></label>
      {error && <div className="error mt" data-testid="oo-form-error">{error}</div>}
      <div className="oo-actions" data-guide="oo-form-actions">
        <button type="button" className="btn ghost" onClick={back} disabled={busy}>Back</button>
        <button type="button" className="btn primary" onClick={() => save(false)} disabled={busy}>{busy ? 'Saving…' : 'Save order'}</button>
      </div>
      {dup && (
        <Modal type="warn" title="Tracking number already used"
          message={`${orderCode(dup.id)} (${dup.store}${dup.order_number ? ` #${dup.order_number}` : ''}) already has this tracking number. Save anyway only if both orders really came in one parcel.`}
          onClose={() => setDup(null)}>
          <button className="btn primary" onClick={() => { setDup(null); save(true); }}>Save anyway</button>
          <button className="btn ghost" onClick={() => setDup(null)}>Fix the number</button>
        </Modal>
      )}
      <PageGuide name="Online Orders" help={ONLINE_ORDERS_HELP} tour={onlineOrdersTour} fallback="ph_all" closeSignal={dup ? 1 : 0}
        helpKey={onlineOrdersHelpKey({ screen: 'form', canEdit: true, loaded: true, error: !!error, editing: !!initial })} />
    </div>
  );
}
