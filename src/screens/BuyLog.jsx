// Buy Log — a supplier's own record of what they bought for us from a store that gives no
// receipt (docs/context/buy-log.md). Alex, 2026-11-26: Joey buys through a Nike store that
// pulls stock from Nike's warehouse and wants paying up front — "full transparency and
// accountability for every dollar spent", from the first order.
//
// ONE screen for the supplier (their own orders) and for PH / admin (every supplier's),
// like Buying Requests: the two are looking at the same record. What it holds per order:
//   · the declaration — order date + number, SKU, pairs, cost; a size when it is known
//   · the payments — one row each (date, amount, method, who sent it, its SCREENSHOT);
//     the supplier records one only with a screenshot, staff remove
//   · the purchase orders it ships on → ordered vs shipped vs received, per SKU
// and the whole log downloads as Excel / CSV, one row per line.
// `?id=` is the open order and `?new=1` the blank form, so a refresh stays where you were.
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar, PhotoLightbox } from '../components/common.jsx';
import { DefectPhotos } from '../components/DefectPhotos.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { isUpcCode } from '../lib/codes.js';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { estToday, PH_DATETIME } from '../lib/format.js';
import { downloadCSV } from '../lib/csv.js';
import { toCsv } from '../lib/manifestCsv.js';
import { buildXlsx, XLSX_MIME } from '../lib/xlsx.js';
import { BUY_COLS, buyRows, buyMoney, PAY_LABEL, RECV_LABEL } from '../lib/buyLog.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { buyLogHelpKey, buyLogReader, buyLogHelpFor, buyLogTourFor } from '../lib/help/buyLog.js';

const usd = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PAY_TONE = { unpaid: 'bad', part: 'warn', paid: 'ok', over: 'warn' };
const RECV_TONE = { no_po: 'muted', not_shipped: 'muted', shipped: 'info', part: 'warn', received: 'ok', over: 'warn' };
const METHODS = ['Zelle', 'Cash', 'Wire', 'Cash App', 'Venmo', 'Card', 'Check', 'Other'];
const when = (t) => (t ? `${PH_DATETIME.format(new Date(t))} EST` : '');
const blankLine = () => ({ key: Math.random().toString(36).slice(2), sku: '', name: '', size: '', qty: '', unit_cost: '' });
const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
const bareSku = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const Chip = ({ tone, children }) => <span className={`bl-chip ${tone}`}>{children}</span>;

export function BuyLog({ user, onHome, onSignOut }) {
  const [q, setQ] = useQueryParam('q', '');
  const [from, setFrom] = useQueryParam('from', '');
  const [to, setTo] = useQueryParam('to', '');
  const [openId, setOpenId] = useQueryParam('id', '');
  const [isNew, setIsNew] = useQueryParam('new', '');
  const [data, setData] = useState(null);       // { buys, can, suppliers }
  const [error, setError] = useState('');
  const seq = useRef(0);                         // an older answer never lands over a newer one
  const unsaved = useRef(false);                 // the open order has typing that is not saved

  async function load() {
    const mine = ++seq.current;
    try { const r = await api.buyLogs({ q: q.trim(), from, to }); if (mine !== seq.current) return; setData(r); setError(''); }
    catch (e) { if (e.unauthorized) return onSignOut(); if (mine === seq.current) setError(e.message); }
  }
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [q, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['buy_logs', 'buy_log_lines', 'buy_log_payments', 'buy_log_pos', 'po_lines', 'batches'], load, { mount: false });

  const buys = data?.buys || [];
  const can = data?.can || {};
  const tot = useMemo(() => buys.reduce((t, b) => ({ pairs: t.pairs + b.money.pairs, total: t.total + b.money.total, paid: t.paid + b.money.paid }), { pairs: 0, total: 0, paid: 0 }), [buys]);

  function download(fmt) {
    const rows = buyRows(buys);
    const name = `buy-log_${from || 'start'}_to_${to || estToday()}`;
    if (fmt === 'csv') return downloadCSV(`${name}.csv`, toCsv(BUY_COLS, rows));
    const MONEY = new Set(['unit_cost', 'line_total', 'order_total', 'paid', 'balance']);
    const INT = new Set(['qty', 'sku_shipped', 'sku_received']);
    const bytes = buildXlsx({ sheetName: 'Buy log', columns: BUY_COLS.map(([k, label]) => ({ label, type: MONEY.has(k) ? 'money' : INT.has(k) ? 'int' : 'text' })), rows: rows.map((r) => BUY_COLS.map(([k]) => r[k])) });
    const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
    const a = document.createElement('a'); a.href = url; a.download = `${name}.xlsx`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // A new order waits for the list's answer: until then nobody knows whether this account may
  // enter one, so the form is not shown (a read-only account never gets boxes to type in).
  const editing = !!openId || (isNew === '1' && !!data);
  const reader = buyLogReader(user?.role === 'supplier', data?.can);
  const filtered = !!(q || from || to);
  // The server sends at most `limit` orders per read; at that many, older ones may be missing.
  const capped = !!data?.limit && buys.length >= data.limit;
  return (
    <div className="app">
      {/* Home asks first, like "← All orders": typing on an open order is never thrown away silently. */}
      <TopBar title="Buy Log" onHome={() => { if (!editing || !unsaved.current || window.confirm('Leave without saving your changes?')) onHome(); }} onSignOut={onSignOut} />
      {editing ? (
        <BuyOrder id={openId ? Number(openId) : null} user={user} suppliers={data?.suppliers || []} canAll={!!can.all}
          canEdit={!!can.edit} reader={reader} onUnsaved={(on) => { unsaved.current = on; }}
          onSignOut={onSignOut} onClose={() => { setOpenId(''); setIsNew(''); load(); }}
          onSaved={(id) => { setIsNew(''); setOpenId(String(id)); load(); }} />
      ) : (
        <div className="card">
          <p className="muted sm">
            What was bought from a store that gives no receipt: the shoes, what they cost, what was paid and when, and what has
            arrived. {!data ? '' : !can.edit ? 'A supplier or the PH team enters the orders and the payments. You can read them here; you cannot change them.' : can.all ? 'A supplier enters their own orders and the payments they sent (with a screenshot); you can enter either for them.' : 'Enter each order here as you place it. Sizes are optional — leave them blank when the store picks them.'}
          </p>
          <div className="bl-toolbar" data-guide="bl-toolbar">
            <input type="search" className="oo-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="SKU, order # or store…" aria-label="Search the buy log" />
            <label><span className="muted xs">Ordered from</span><input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" /></label>
            <label><span className="muted xs">to</span><input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" /></label>
            {(q || from || to) && <button type="button" className="btn ghost sm" onClick={() => { setQ(''); setFrom(''); setTo(''); }}>Clear</button>}
            <span className="bl-grow" />
            <button type="button" className="btn ghost sm" disabled={!buys.length} onClick={() => download('xlsx')}>⬇ Excel</button>
            <button type="button" className="btn ghost sm" disabled={!buys.length} onClick={() => download('csv')}>⬇ CSV</button>
            {can.edit && <button type="button" className="btn primary sm" onClick={() => setIsNew('1')}>＋ New order</button>}
          </div>
          {error && data && <div className="error mt" data-testid="bl-error">{error} The list below is the last one that was read. <button type="button" className="btn sm" onClick={load}>↻ Try again</button></div>}
          {data == null ? (error ? (
            <div data-testid="bl-load-failed">
              <div className="error mt">The list was not loaded. {error}</div>
              <button type="button" className="btn sm mt" onClick={load}>↻ Try again</button>
            </div>
          ) : <p className="muted" data-testid="bl-loading">Loading…</p>) : !buys.length ? (
            <p className="muted" data-testid="bl-empty">{filtered ? 'No orders match.' : can.edit ? 'No orders yet. Press “＋ New order” to enter the first one.' : 'No orders yet. A supplier or the PH team enters them.'}</p>
          ) : (
            <>
              {capped && <p className="notice sm" data-testid="bl-capped">This list shows up to {data.limit.toLocaleString('en-US')} orders, newest first; older ones may be missing from the list, the totals and the files. Search, or pick dates, to narrow it.</p>}
              <div className="bl-totals">
                <span><b>{buys.length}</b> <span className="muted xs">order{buys.length === 1 ? '' : 's'}</span></span>
                <span><b>{tot.pairs.toLocaleString('en-US')}</b> <span className="muted xs">pairs</span></span>
                <span><b>{usd(tot.total)}</b> <span className="muted xs">ordered</span></span>
                <span><b>{usd(tot.paid)}</b> <span className="muted xs">paid</span></span>
                <span><b>{usd(tot.total - tot.paid)}</b> <span className="muted xs">balance</span></span>
              </div>
              <div className="bl-scroll">
                <table className="bl-table" data-guide="bl-list">
                  <thead><tr><th>Order</th>{can.all && <th>Bought by</th>}<th>Store · order #</th><th>Shoes</th><th className="num">Pairs</th><th className="num">Total</th><th>Payment</th><th>Receiving</th></tr></thead>
                  <tbody>
                    {buys.map((b) => (
                      <tr key={b.id} className="bl-row" onClick={() => setOpenId(String(b.id))}>
                        <td data-label="Order"><button type="button" className="bl-link" onClick={(e) => { e.stopPropagation(); setOpenId(String(b.id)); }}>{b.code}</button><div className="muted xs">{b.ordered_on || 'no date'}</div></td>
                        {can.all && <td data-label="Bought by">{b.supplier_name}</td>}
                        <td data-label="Store · order #">{b.store || '—'}{b.order_number ? <div className="muted xs">#{b.order_number}</div> : null}</td>
                        <td data-label="Shoes"><b>{b.lines[0]?.sku}</b>{new Set(b.lines.map((l) => l.sku)).size > 1 ? <span className="muted sm"> +{new Set(b.lines.map((l) => l.sku)).size - 1} more</span> : null}</td>
                        <td data-label="Pairs" className="num">{b.money.pairs}</td>
                        <td data-label="Total" className="num">{usd(b.money.total)}</td>
                        <td data-label="Payment"><Chip tone={PAY_TONE[b.money.state]}>{PAY_LABEL[b.money.state]}</Chip>{b.money.state === 'part' ? <div className="muted xs">{usd(b.money.balance)} left</div> : null}</td>
                        <td data-label="Receiving"><Chip tone={RECV_TONE[b.receiving]}>{RECV_LABEL[b.receiving]}</Chip>{b.pos.length ? <div className="muted xs">{b.counts.received} of {b.counts.ordered} in</div> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
      {/* The "?" guide of the list (docs/context/page-guide.md). An open order mounts its own. */}
      {!editing && <PageGuide name="Buy Log" help={buyLogHelpFor(reader)} tour={buyLogTourFor(reader)} fallback="loading"
        helpKey={buyLogHelpKey({ view: 'list', loaded: !!data, error: !!error, rows: buys.length, filtered, capped, canEdit: !!can.edit, canAll: !!can.all })} />}
    </div>
  );
}

// One order: the declaration (editable), then — once it exists — payments, purchase orders
// and the ordered / shipped / received comparison.
function BuyOrder({ id, suppliers, canAll, canEdit = false, reader: listReader = 'none', onUnsaved = () => {}, onClose, onSaved, onSignOut }) {
  const [buy, setBuy] = useState(null);
  const [can, setCan] = useState({ edit: true, pay: false });
  const [pos, setPos] = useState([]);
  const [form, setForm] = useState({ supplier_user_id: '', store: '', order_number: '', ordered_on: estToday(), note: '' });
  const [lines, setLines] = useState([blankLine()]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errAt, setErrAt] = useState('');              // which card the red message belongs to: '' (the order) · 'pay' · 'po'
  const [reloadErr, setReloadErr] = useState('');      // a later read failed: what is shown may be old
  const [guideShut, setGuideShut] = useState(0);
  const [notice, setNotice] = useState('');
  const [pay, setPay] = useState({ paid_on: estToday(), amount: '', method: 'Zelle', paid_by: '', note: '' });
  const [proof, setProof] = useState([]);              // screenshots for the payment being recorded
  const [addTo, setAddTo] = useState(null);            // { id, photos } — more screenshots on a recorded payment
  const [viewing, setViewing] = useState(null);        // screenshots open in the lightbox
  const [poPick, setPoPick] = useState('');

  const fill = (b) => {
    setForm({ supplier_user_id: b.supplier_user_id || '', store: b.store, order_number: b.order_number, ordered_on: b.ordered_on || '', note: b.note });
    setLines(b.lines.map((l) => ({ key: `l${l.id}`, id: l.id, sku: l.sku, name: l.name || '', size: l.size || '', qty: String(l.qty), unit_cost: String(l.unit_cost), entered_by: l.entered_by })));
    setDirty(false);
  };
  async function load({ keepForm = false } = {}) {
    if (!id) return;
    try {
      const r = await api.buyLog(id);
      setBuy(r.buy); setCan(r.can || {}); setPos(r.pos || []); setReloadErr('');
      if (!keepForm) fill(r.buy);
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      // The first read failing is why nothing is shown; a later one failing must not sit on
      // the order as if a step had been refused, and it clears when a read works again.
      if (buyRef.current) setReloadErr(e.message); else { setErrAt(''); setError(e.message); }
    }
  }
  const buyRef = useRef(null); buyRef.current = buy;
  useEffect(() => { buyRef.current = null; setBuy(null); setError(''); setErrAt(''); setReloadErr(''); setNotice(''); if (id) load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Someone else's payment or a new receive shows up by itself — never over what is being typed.
  useLive(['buy_logs', 'buy_log_lines', 'buy_log_payments', 'buy_log_pos', 'po_lines', 'batches'], () => load({ keepForm: dirty }), { mount: false });

  // ── Scan or type a code (2026-11-26, owner) ────────────────────────────────────────────
  // A box barcode (UPC) names the shoe AND its size → one more pair on that SKU + size line.
  // A typed SKU names the shoe → its line, pairs left for the person. Both go through the
  // app's one product lookup (sku-search / upc-search: Alias → StockX → Nike), which is also
  // what fills a line's name when a SKU is typed straight into the table.
  const [code, setCode] = useState('');
  const [cam, setCam] = useState(false);
  const [looking, setLooking] = useState(0);
  const [scanNote, setScanNote] = useState(null);       // { tone, text }
  const names = useRef(new Map());                      // bare SKU → name | '' (not found), so a SKU is asked once
  const addProduct = (p, { size = '', scanned = false } = {}) => {
    setLines((ls) => {
      const at = ls.findIndex((l) => bareSku(l.sku) === bareSku(p.sku) && String(l.size || '').trim() === String(size || '').trim());
      if (at >= 0) return ls.map((l, i) => (i === at ? { ...l, name: l.name || p.name || '', qty: scanned ? String((Number(l.qty) || 0) + 1) : l.qty } : l));
      const line = { ...blankLine(), sku: p.sku, name: p.name || '', size: size || '', qty: scanned ? '1' : '' };
      const empty = ls.findIndex((l) => !l.sku.trim() && !l.qty && !l.unit_cost);
      return empty >= 0 ? ls.map((l, i) => (i === empty ? { ...line, key: l.key } : l)) : [...ls, line];
    });
    setDirty(true);
  };
  async function resolve(raw) {
    const c = String(raw || '').trim().toUpperCase();
    if (!c) return;
    setCode(''); setLooking((n) => n + 1);
    try {
      const upc = isUpcCode(c);
      const { product: p } = upc ? await api.searchUpc(c) : await api.searchSku(c);
      if (!p?.sku) throw new Error('none');
      names.current.set(bareSku(p.sku), p.name || '');
      addProduct(p, { size: upc && p.scannedSize ? String(p.scannedSize) : '', scanned: upc });
      setScanNote({ tone: 'ok', text: `${p.sku}${upc && p.scannedSize ? ` · size ${p.scannedSize}` : ''} — ${p.name || 'added'}${upc ? ' · +1 pair' : ' · now type the pairs and the cost'}` });
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setScanNote({ tone: 'bad', text: isUpcCode(c) ? `No shoe found for barcode ${c}. Type the SKU instead.` : `No shoe found for “${c}”. Check the SKU, or type it in the table with the name by hand.` });
    } finally { setLooking((n) => n - 1); }
  }
  // A SKU typed into a line: when the field is left, look the shoe up once and fill the name
  // (never over a name somebody typed).
  async function nameFor(key, skuRaw) {
    const k = bareSku(skuRaw);
    if (k.length < 6) return;
    const put = (name) => name && setLines((ls) => ls.map((l) => (l.key === key && bareSku(l.sku) === k && !l.name.trim() ? { ...l, name, auto: true } : l)));
    if (names.current.has(k)) return put(names.current.get(k));
    names.current.set(k, '');
    try { const { product: p } = await api.searchSku(skuRaw.trim()); names.current.set(k, p?.name || ''); put(p?.name || ''); }
    catch (e) { if (e.unauthorized) onSignOut(); }
  }

  const setF = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setDirty(true); };
  const setL = (key, k, v) => { setLines((ls) => ls.map((l) => (l.key === key ? { ...l, [k]: v } : l))); setDirty(true); };
  const typed = lines.filter((l) => l.sku.trim() || l.qty || l.unit_cost);
  const draft = buyMoney(typed.map((l) => ({ qty: Number(l.qty) || 0, unit_cost: Number(l.unit_cost) || 0 })), buy?.payments || []);
  // A new order has no order of its own to ask: the list's answer says whether this account may enter one.
  const editable = id ? can.edit !== false : canEdit;
  // Typing that a leave would throw away: the order itself, a payment being typed, a screenshot picked.
  const unsaved = dirty || !!pay.amount || proof.length > 0 || !!addTo?.photos.length;
  useEffect(() => { onUnsaved(unsaved); return () => onUnsaved(false); }, [unsaved]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setBusy(true); setError(''); setErrAt(''); setNotice('');
    try {
      const r = await api.buyLogSave({
        id: id || undefined, supplier_user_id: form.supplier_user_id || undefined, store: form.store, order_number: form.order_number,
        ordered_on: form.ordered_on, note: form.note,
        lines: typed.map((l) => ({ id: l.id, sku: l.sku, name: l.name, size: l.size, qty: Number(l.qty), unit_cost: l.unit_cost === '' ? '' : Number(l.unit_cost) })),
      });
      setNotice('Saved.'); setDirty(false);
      if (!id) onSaved(r.id); else await load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  }
  async function act(body, done) {
    setBusy(true); setError(''); setNotice('');
    // The red message goes in the card the button is in, not at the top of a long page.
    setErrAt(['pay', 'unpay', 'proof'].includes(body.action) ? 'pay' : ['link', 'unlink'].includes(body.action) ? 'po' : '');
    try { await api.buyLogAct({ id, ...body }); done?.(); await load({ keepForm: dirty }); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); await load({ keepForm: dirty }); }
    finally { setBusy(false); }
  }
  const remove = async () => {
    if (!window.confirm(`Delete ${buy.code}? Its lines, payments and PO links go with it.`)) return;
    setBusy(true); setError(''); setErrAt('');
    try { await api.buyLogAct({ id, action: 'delete' }); onClose(); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); setBusy(false); }
  };
  const linkable = pos.filter((o) => !(buy?.pos || []).some((x) => x.po_id === o.po_id));

  // Who is reading: the list's answer when it has one, else this order's own (a link opened cold).
  const reader = listReader !== 'none' ? listReader : buy ? buyLogReader(false, can) : 'none';
  const guide = (state) => (
    <PageGuide name="Buy Log" help={buyLogHelpFor(reader)} tour={buyLogTourFor(reader)} fallback="order_loading" closeSignal={`${guideShut}|${viewing ? 1 : 0}`}
      helpKey={buyLogHelpKey({ view: 'order', ...state })}
      onScanWhileOpen={state.scanBox ? (done) => { if (done) { setGuideShut((n) => n + 1); setScanNote({ tone: 'bad', text: 'The guide was open, so that scan was not taken. Scan it again.' }); } } : undefined} />
  );
  if (id && !buy) return (
    <>
      <div className="card">
        <button type="button" className="btn ghost sm" data-guide="bl-back" onClick={onClose}>← All orders</button>
        {error ? (
          <div data-testid="bl-order-failed">
            <div className="error mt">This order was not loaded. {error}</div>
            <button type="button" className="btn sm mt" onClick={() => { setError(''); load(); }}>↻ Try again</button>
          </div>
        ) : <p className="muted" data-testid="bl-order-loading">Loading…</p>}
      </div>
      {guide({ loading: !error, loadFailed: !!error })}
    </>
  );
  return (
    <>
      <div className="card" data-guide="bl-order">
        <div className="bl-head">
          <button type="button" className="btn ghost sm" data-guide="bl-back" onClick={() => { if (!unsaved || window.confirm('Leave without saving your changes?')) onClose(); }}>← All orders</button>
          <h2 className="bl-title">{buy ? buy.code : 'New order'}{buy ? <span className="muted sm"> · {buy.supplier_name}</span> : null}</h2>
          {buy && <span className="bl-chips"><Chip tone={PAY_TONE[buy.money.state]}>{PAY_LABEL[buy.money.state]}</Chip><Chip tone={RECV_TONE[buy.receiving]}>{RECV_LABEL[buy.receiving]}</Chip></span>}
        </div>
        {buy && <p className="muted xs">Entered by {buy.created_by || '—'} {when(buy.created_at)}{buy.updated_by ? ` · last changed by ${buy.updated_by} ${when(buy.updated_at)}` : ''}</p>}
        {reloadErr && <div className="error mt" data-testid="bl-order-stale">This order could not be read again ({reloadErr}). What is shown may be old. <button type="button" className="btn sm" disabled={busy} onClick={() => load({ keepForm: dirty })}>↻ Try again</button></div>}
        <div className="bl-form" data-guide="bl-form">
          {!id && canAll && (
            <label><span className="muted xs">Whose order</span>
              <select className="input" value={form.supplier_user_id} onChange={(e) => setF('supplier_user_id', e.target.value)} aria-label="Whose order">
                <option value="">Pick the supplier…</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {!suppliers.length && <span className="muted xs">No supplier has “Keep a buy log” switched on yet (Check Access).</span>}
            </label>
          )}
          <label><span className="muted xs">Store</span><input className="input" value={form.store} disabled={!editable} maxLength={120} placeholder="Nike Factory Store — Lancaster" onChange={(e) => setF('store', e.target.value)} aria-label="Store" /></label>
          <label><span className="muted xs">Order # (if any)</span><input className="input" value={form.order_number} disabled={!editable} maxLength={60} onChange={(e) => setF('order_number', e.target.value)} aria-label="Order number" /></label>
          <label><span className="muted xs">Order date (EST)</span><input className="input" type="date" value={form.ordered_on} disabled={!editable} onChange={(e) => setF('ordered_on', e.target.value)} aria-label="Order date" /></label>
          <label className="bl-wide"><span className="muted xs">Note</span><input className="input" value={form.note} disabled={!editable} maxLength={600} onChange={(e) => setF('note', e.target.value)} aria-label="Note" /></label>
        </div>

        <h3 className="rows-title">Shoes <span className="muted sm">· SKU, pairs and cost are needed; the size only if you know it</span></h3>
        {editable && (
          <>
            <form className="searchrow bl-scan" data-guide="bl-scan" onSubmit={(e) => { e.preventDefault(); resolve(code); }}>
              <input autoCapitalize="characters" autoCorrect="off" placeholder="Scan a box barcode, or type a SKU" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Scan or type a UPC or SKU" />
              <button className="btn primary" disabled={!code.trim()}>{looking ? 'Looking…' : 'Add'}</button>
              <button type="button" className={`btn ${cam ? 'primary' : 'ghost'}`} onClick={() => setCam((v) => !v)} title="Scan with the camera" aria-label="Scan with the camera"><Icon name="camera" /></button>
            </form>
            {scanNote && <p className={`sm bl-scan-note ${scanNote.tone}`} role="status" data-testid="bl-scan-note">{scanNote.text}</p>}
            {cam && (
              <Suspense fallback={<p className="muted">Loading camera…</p>}>
                <CameraScanner continuous mode="product" refireAfterGapMs={2500} onDetected={(c) => resolve(c)} onClose={() => setCam(false)} />
              </Suspense>
            )}
          </>
        )}
        <div className="bl-scroll">
          <table className="bl-table bl-lines" data-guide="bl-lines">
            <thead><tr><th>SKU</th><th>Shoe name (optional)</th><th>Size (optional)</th><th className="num">Pairs</th><th className="num">Cost per pair</th><th className="num">Line total</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key}>
                  <td><input className="input" value={l.sku} disabled={!editable} maxLength={40} placeholder="HF5441-112" onChange={(e) => setL(l.key, 'sku', e.target.value.toUpperCase())} onBlur={(e) => nameFor(l.key, e.target.value)} aria-label={`SKU, line ${i + 1}`} /></td>
                  <td><input className="input" value={l.name} disabled={!editable} maxLength={160} onChange={(e) => setL(l.key, 'name', e.target.value)} aria-label={`Shoe name, line ${i + 1}`} /></td>
                  <td><input className="input bl-sm" value={l.size} disabled={!editable} maxLength={12} placeholder="any" onChange={(e) => setL(l.key, 'size', e.target.value)} aria-label={`Size, line ${i + 1}`} /></td>
                  <td className="num"><input className="input bl-sm" type="number" min="1" step="1" inputMode="numeric" value={l.qty} disabled={!editable} onChange={(e) => setL(l.key, 'qty', e.target.value)} aria-label={`Pairs, line ${i + 1}`} /></td>
                  <td className="num"><input className="input bl-sm" type="number" min="0" step="0.01" inputMode="decimal" value={l.unit_cost} disabled={!editable} onChange={(e) => setL(l.key, 'unit_cost', e.target.value)} aria-label={`Cost per pair, line ${i + 1}`} /></td>
                  <td className="num">{l.qty && l.unit_cost !== '' ? usd(Number(l.qty) * Number(l.unit_cost)) : '—'}{l.entered_by ? <div className="muted xs">by {l.entered_by}</div> : null}</td>
                  <td>{editable && lines.length > 1 && <button type="button" className="btn ghost sm" aria-label={`Remove line ${i + 1}`} onClick={() => { setLines((ls) => ls.filter((x) => x.key !== l.key)); setDirty(true); }}>✕</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bl-foot">
          {editable && <button type="button" className="btn ghost sm" onClick={() => setLines((ls) => [...ls, blankLine()])}>＋ Add a shoe</button>}
          <span className="bl-grow" />
          <span><b>{draft.pairs}</b> <span className="muted xs">pairs</span> · <b>{usd(draft.total)}</b> <span className="muted xs">order total</span></span>
        </div>
        {error && !errAt && <div className="error mt" role="alert" data-testid="bl-order-error">{error}</div>}
        {notice && <div className="notice mt" role="status">{notice}</div>}
        {editable && (
          <div className="bl-foot" data-guide="bl-save">
            <button type="button" className="btn primary" disabled={busy || (!dirty && !!id) || !typed.length} onClick={save}>{busy ? 'Saving…' : id ? 'Save changes' : 'Save the order'}</button>
            {buy && <button type="button" className="btn ghost sm bl-danger" disabled={busy} onClick={remove}>Delete this order</button>}
          </div>
        )}
      </div>

      {buy && (
        <>
          <div className="card" data-guide="bl-payments">
            <h3 className="rows-title">Payments <span className="muted sm">· {usd(buy.money.paid)} paid of {usd(buy.money.total)}{buy.money.balance > 0.005 ? ` · ${usd(buy.money.balance)} still to pay` : buy.money.balance < -0.005 ? ` · ${usd(-buy.money.balance)} over` : ''}</span></h3>
            {!buy.payments.length ? <p className="muted sm">No payment recorded yet.</p> : (
              <div className="bl-scroll">
                <table className="bl-table">
                  <thead><tr><th>Paid on</th><th className="num">Amount</th><th>How</th><th>Sent by</th><th>Note</th><th>Screenshot</th><th>Recorded</th><th /></tr></thead>
                  <tbody>{buy.payments.map((p) => (
                    <tr key={p.id}>
                      <td>{p.paid_on}</td><td className="num"><b>{usd(p.amount)}</b></td><td>{p.method || '—'}</td><td>{p.paid_by || '—'}</td><td className="sm">{p.note || ''}</td>
                      <td>
                        {p.proof.length ? (
                          <button type="button" className="bl-proof" onClick={() => setViewing(p.proof)} aria-label={`View the screenshot${p.proof.length === 1 ? '' : 's'} of the ${usd(p.amount)} payment`}>
                            <img src={p.proof[0]} alt="" />{p.proof.length > 1 ? <span>+{p.proof.length - 1}</span> : null}
                          </button>
                        ) : <Chip tone="warn">no screenshot</Chip>}
                        {can.pay && p.proof.length < 6 && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setAddTo({ id: p.id, photos: [] })}>＋ Add</button>}
                      </td>
                      <td className="muted xs">{p.created_by} {when(p.created_at)}</td>
                      <td>{can.unpay && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { if (window.confirm(`Remove the ${usd(p.amount)} payment of ${p.paid_on}?`)) act({ action: 'unpay', payment_id: p.id }); }}>Remove</button>}</td>
                    </tr>))}
                  </tbody>
                </table>
              </div>
            )}
            {addTo && (
              <div className="bl-addproof" data-guide="bl-addproof">
                <span className="sm">Add the screenshot{addTo.photos.length === 1 ? '' : 's'} for this payment:</span>
                <DefectPhotos photos={addTo.photos} max={6} onChange={(photos) => setAddTo({ ...addTo, photos })} onSignOut={onSignOut} sign={(t) => api.buyLogProofSign(id, t)} />
                <div className="bl-foot">
                  <button type="button" className="btn primary sm" disabled={busy || !addTo.photos.length} onClick={() => act({ action: 'proof', payment_id: addTo.id, proof: addTo.photos }, () => setAddTo(null))}>Save screenshot{addTo.photos.length === 1 ? '' : 's'}</button>
                  <button type="button" className="btn ghost sm" disabled={busy} onClick={() => setAddTo(null)}>Cancel</button>
                </div>
              </div>
            )}
            {viewing && <PhotoLightbox photos={viewing} onClose={() => setViewing(null)} />}
            {error && errAt === 'pay' && <div className="error mt" role="alert" data-testid="bl-order-error">{error}</div>}
            {can.pay ? (
              <div className="bl-form bl-pay" data-guide="bl-pay">
                <label><span className="muted xs">Paid on (EST)</span><input className="input" type="date" value={pay.paid_on} max={estToday()} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} aria-label="Paid on" /></label>
                <label><span className="muted xs">Amount</span><input className="input" type="number" min="0" step="0.01" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} aria-label="Amount paid" /></label>
                <label><span className="muted xs">How</span><select className="input" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })} aria-label="Payment method">{METHODS.map((m) => <option key={m}>{m}</option>)}</select></label>
                <label><span className="muted xs">Sent by</span><input className="input" value={pay.paid_by} maxLength={80} placeholder="Alex" onChange={(e) => setPay({ ...pay, paid_by: e.target.value })} aria-label="Sent by" /></label>
                <label className="bl-wide"><span className="muted xs">Note (reference #, who received it)</span><input className="input" value={pay.note} maxLength={300} onChange={(e) => setPay({ ...pay, note: e.target.value })} aria-label="Payment note" /></label>
                <div className="bl-wide">
                  <span className="muted xs">Screenshot of the payment{can.proofNeeded ? ' (needed)' : ' (for cross-checking)'}</span>
                  <DefectPhotos photos={proof} max={6} onChange={setProof} onSignOut={onSignOut} sign={(t) => api.buyLogProofSign(id, t)} />
                </div>
                <button type="button" className="btn primary sm" disabled={busy || !(Number(pay.amount) > 0) || !pay.paid_on || (can.proofNeeded && !proof.length)}
                  onClick={() => act({ action: 'pay', ...pay, amount: Number(pay.amount), proof }, () => { setPay({ ...pay, amount: '', note: '' }); setProof([]); })}>Record payment</button>
                {can.proofNeeded && !proof.length && <span className="muted xs">Add the screenshot to record the payment.</span>}
              </div>
            ) : <p className="muted xs">Payments are recorded by the Stickballman12 team or the supplier.</p>}
          </div>

          <div className="card" data-guide="bl-received">
            <h3 className="rows-title">Shipped and received <span className="muted sm">· {buy.counts.received} of {buy.counts.ordered} pairs in</span></h3>
            <p className="muted sm">Link the purchase order(s) this order ships on — the tracking numbers come from their labels. “Shipped” is what those POs’ box lists say; “Received” is what the warehouse scanned in on them.</p>
            {error && errAt === 'po' && <div className="error mt" role="alert" data-testid="bl-order-error">{error}</div>}
            <div className="bl-pos" data-guide="bl-pos">
              {buy.pos.map((o) => (
                <span key={o.po_id} className="bl-po" title={(o.tracking || []).join('\n')}><b>{o.po_code}</b> <span className="muted xs">{o.status}{o.tag_code ? ` · ${o.tag_code}` : ''}{(o.tracking || []).length ? ` · ${o.tracking.length} label${o.tracking.length === 1 ? '' : 's'}` : ''}</span>
                  {editable && <button type="button" className="btn ghost sm" disabled={busy} aria-label={`Unlink ${o.po_code}`} onClick={() => act({ action: 'unlink', po_id: o.po_id })}>✕</button>}</span>
              ))}
              {editable && (linkable.length ? (
                <>
                  <select className="input" value={poPick} onChange={(e) => setPoPick(e.target.value)} aria-label="Purchase order to link">
                    <option value="">Pick a purchase order…</option>
                    {linkable.map((o) => <option key={o.po_id} value={o.po_id}>{o.po_code} · {o.day} · {o.pairs} pairs · {o.status}{o.tag_code ? ` · ${o.tag_code}` : ''}</option>)}
                  </select>
                  <button type="button" className="btn sm" disabled={busy || !poPick} onClick={() => act({ action: 'link', po_id: Number(poPick) }, () => setPoPick(''))}>Link</button>
                </>
              ) : !buy.pos.length ? <span className="muted sm">No purchase order from {buy.supplier_name} to link yet — open one when it ships.</span> : null)}
            </div>
            <div className="bl-scroll">
              <table className="bl-table">
                <thead><tr><th>SKU</th><th className="num">Ordered</th><th className="num">Shipped</th><th className="num">Received</th><th className="num">Still to come</th><th>By size (ordered → received)</th></tr></thead>
                <tbody>{buy.compare.map((r) => (
                  <tr key={r.sku} className={r.extra ? 'bl-extra' : ''}>
                    <td><b>{r.sku}</b>{r.name ? <div className="muted xs">{r.name}</div> : null}{r.extra ? <div className="xs"><Chip tone="warn">not on this order</Chip></div> : null}</td>
                    <td className="num">{r.extra ? '—' : r.ordered}</td><td className="num">{r.shipped}</td>
                    <td className="num"><b>{r.received}</b>{!r.extra && r.received > r.ordered ? <div className="xs"><Chip tone="warn">+{r.received - r.ordered}</Chip></div> : null}</td>
                    <td className="num">{r.extra ? '—' : r.short || <Chip tone="ok">all in</Chip>}</td>
                    <td className="sm">{r.sizes ? r.sizes.map((z) => <span key={z.size} className={`bl-size${z.received === z.ordered ? '' : ' off'}`}>{z.size}: {z.ordered} → {z.received}</span>) : r.extra ? '' : <span className="muted">sizes not declared</span>}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {guide({ isNew: !id, camera: cam, proofOpen: !!addTo, error: !!error, stale: !!reloadErr, scanBad: scanNote?.tone === 'bad', dirty, editable, scanBox: editable,
        canAll, payState: buy?.money.state, noProof: !!can.pay && !!buy?.payments.some((p) => !p.proof.length), receiving: buy?.receiving })}
    </>
  );
}
