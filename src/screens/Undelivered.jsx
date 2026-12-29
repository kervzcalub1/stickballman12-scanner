// Undelivered — every tracking number we are still waiting on, PO labels and online
// orders in one list, exported as the list to chase (docs/context/undelivered.md).
//
// Why: packages have gone missing, and finding them meant opening every PO and every
// online order to read its tracking. This is that read in one place: not delivered per
// the courier feed AND not received by the warehouse.
//
// The trap the owner named up front: a parcel added two days ago is "undelivered" too,
// and is not missing. So every row has a tick box (all ticked to start), the list sorts
// newest → oldest (or the other way), and "Skip the newest" drops anything added inside
// the last N days in one go. Only the ticked rows go into the CSV / PDF and the bulk
// "Open on UPS" links.
//
// Every number links to the COURIER's own page — 17TRACK is a relay and can lag behind
// what UPS itself says, so the courier site is where a "missing" call gets confirmed.
// When it shows Delivered and 17TRACK still doesn't, "Mark delivered" says so by hand
// (name + day recorded, Undo on the "Marked delivered" tab).
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { TopBar, FormModal } from '../components/common.jsx';
import { TrackingLink } from '../components/TrackingLink.jsx';
import { useLive } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { UNDELIVERED_HELP, undeliveredHelpKey, undeliveredTour } from '../lib/help/undelivered.js';
import { useQueryParam } from '../lib/urlstate.js';
import { estDate, estTime, estToday, PH_DATETIME } from '../lib/format.js';
import { orderCode } from '../lib/onlineOrders.js';
import { courierBulkLinks } from '../lib/carriers.js';
import { feedStatus, reportRows, rowKey, sortRows, undeliveredCsv, undeliveredPdf, ageDays, SOURCES, codeOf, courierOf, isStalled } from '../lib/undelivered.js';

const PERIODS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['180', 'Last 180 days'], ['365', 'Last year'], ['all', 'All time']];
const SKIP = [['0', 'Show everything'], ['3', 'Skip added in the last 3 days'], ['7', 'Skip added in the last 7 days'],
  ['14', 'Skip added in the last 14 days'], ['30', 'Skip added in the last 30 days']];
const ago = (d) => (d == null ? '' : d === 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`);

export function Undelivered({ onHome, onSignOut }) {
  const [days, setDays] = useQueryParam('days', '90');
  const [source, setSource] = useQueryParam('src', 'all');
  const [sort, setSort] = useQueryParam('sort', 'new');
  const [skip, setSkip] = useQueryParam('skip', '0');
  const [q, setQ] = useQueryParam('q', '');
  const [view, setView] = useQueryParam('view', 'open');
  const [rows, setRows] = useState(null);
  const [marked, setMarked] = useState([]);
  const [marking, setMarking] = useState(null);   // the row being marked delivered
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [unticked, setUnticked] = useState(() => new Set());
  const [busy, setBusy] = useState('');
  // Re-check with 17TRACK: every number with no movement for N days (all time, not only
  // the period shown). A pull of what 17TRACK already holds — it costs no quota, and the
  // result says so with the account's own before/after count.
  const [stallDays, setStallDays] = useState('5');
  const [recheck, setRecheck] = useState(null);   // the last run's result

  async function load() {
    try {
      const r = await api.undelivered(days);
      setRows(r.rows || []); setMarked(r.marked || []); setError('');
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
  }
  useEffect(() => { load(); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps
  // What the daily 00:00 EST run last did — a line under the button, nothing more.
  const [auto, setAuto] = useState(null);
  useEffect(() => { api.recheckLast().then((r) => setAuto(r.last || null)).catch(() => {}); }, []);
  useLive(['po_boxes', 'online_orders', 'online_order_lines', 'shipment_tracking', 'batch_boxes'], load, { mount: false });

  const now = Date.now();
  const shown = useMemo(() => {
    const term = q.trim().toUpperCase();
    const termTrk = term.replace(/[^A-Z0-9]/g, '');
    const minAge = Number(skip) || 0;
    return sortRows((rows || []).filter((r) => {
      if (source !== 'all' && r.source !== source) return false;
      if (minAge && (ageDays(r, now) ?? 0) < minAge) return false;
      if (!term) return true;
      return String(r.tracking_number || '').toUpperCase().replace(/[^A-Z0-9]/g, '').includes(termTrk || '\u0000')
        || [codeOf(r), r.party, r.order_number, courierOf(r)].some((v) => String(v || '').toUpperCase().includes(term));
    }), sort);
  }, [rows, source, sort, skip, q]); // eslint-disable-line react-hooks/exhaustive-deps

  const picked = shown.filter((r) => !unticked.has(rowKey(r)));
  const allOn = shown.length > 0 && picked.length === shown.length;
  const toggle = (k) => setUnticked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const setAll = (on) => setUnticked((s) => {
    const n = new Set(s);
    for (const r of shown) { if (on) n.delete(rowKey(r)); else n.add(rowKey(r)); }
    return n;
  });
  const bulk = useMemo(() => courierBulkLinks(picked), [picked]);
  const pairs = picked.reduce((t, r) => t + (Number(r.pairs) || 0), 0);

  async function undo(m) {
    if (!window.confirm(`Undo "delivered" on ${m.tracking_number}? It goes back to what 17TRACK said.`)) return;
    try {
      await api.unmarkDelivered(m.tracking_number);
      setNote(`${m.tracking_number} is back on the list.`); load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
  }

  const stallN = Number(stallDays);
  const stallOk = Number.isInteger(stallN) && stallN >= 1 && stallN <= 365;
  const stalledHere = stallOk ? new Set((rows || []).filter((r) => isStalled(r, stallN, now))
    .map((r) => String(r.tracking_number || '').toUpperCase().replace(/[^A-Z0-9]/g, ''))).size : 0;
  async function runRecheck() {
    if (!stallOk || busy) return;
    setBusy('recheck'); setError(''); setRecheck(null);
    try {
      setRecheck(await api.recheckStalled(stallN));
      load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    setBusy('');
  }

  async function download(fmt) {
    if (!picked.length) return;
    setBusy(fmt);
    try {
      const at = Date.now();
      const rs = reportRows(picked, at);
      const scope = [PERIODS.find(([k]) => k === days)?.[1], source === 'all' ? 'PO labels + online orders' : SOURCES[source],
        Number(skip) ? `added ${skip}+ days ago` : '', sort === 'old' ? 'oldest first' : 'newest first'].filter(Boolean).join(', ');
      const blob = fmt === 'csv'
        ? new Blob([undeliveredCsv(rs)], { type: 'text/csv;charset=utf-8' })
        : (await undeliveredPdf(rs, { scope, generatedAt: `Generated ${estDate(at)} ${estTime(at)} EST` })).output('blob');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `undelivered-tracking-${estDate(at)}.${fmt}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e.message || 'Could not build the file.'); }
    setBusy('');
  }

  // A read that failed is not "Loading…" for ever: it says so, with a way to read again.
  const notRead = error
    ? <p className="muted" data-testid="und-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={() => { setError(''); load(); }}>↻ Try again</button></p>
    : <p className="muted" data-testid="und-loading">Loading…</p>;

  return (
    <div className="app und-page">
      <TopBar title="Undelivered Tracking" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm und-lede">
          Every tracking number on a <b>purchase order</b> or an <b>online order</b> that the courier has not delivered
          <b> and</b> the warehouse has not received. A parcel added a few days ago is usually just on its way — untick it,
          or skip the newest in one go, then export the rest as the list to chase. Tap a number to open it on the
          courier’s own site (17TRACK can lag behind it).
        </p>
        <div className="und-filters">
          <select className="input" value={days} onChange={(e) => { setDays(e.target.value); setUnticked(new Set()); }} aria-label="Added in">
            {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select className="input" value={skip} onChange={(e) => setSkip(e.target.value)} aria-label="Skip the newest">
            {SKIP.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <div className="seg sm" role="tablist" aria-label="Sort" data-guide="und-sort">
            {[['new', 'Newest first'], ['old', 'Oldest first']].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={sort === k} className={`seg-btn ${sort === k ? 'on' : ''}`} onClick={() => setSort(k)}>{l}</button>
            ))}
          </div>
          <div className="seg sm" role="tablist" aria-label="Source" data-guide="und-source">
            {[['all', 'All'], ['po', 'PO labels'], ['online', 'Online orders']].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={source === k} className={`seg-btn ${source === k ? 'on' : ''}`} onClick={() => setSource(k)}>{l}</button>
            ))}
          </div>
          <div className="seg sm" role="tablist" aria-label="View" data-guide="und-view">
            {[['open', 'Not delivered'], ['marked', `Marked delivered${marked.length ? ` (${marked.length})` : ''}`]].map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={view === k} className={`seg-btn ${view === k ? 'on' : ''}`} onClick={() => setView(k)}>{l}</button>
            ))}
          </div>
          <input className="input und-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tracking #, PO / order, supplier or store" aria-label="Search" />
        </div>
        <div className="und-recheck">
          <span>No movement for</span>
          <input className="input und-recheck-days" type="number" min={1} max={365} step={1} inputMode="numeric"
            value={stallDays} onChange={(e) => setStallDays(e.target.value)} aria-label="Days without movement" />
          <span>days or more</span>
          <button type="button" className="btn sm" disabled={!stallOk || busy === 'recheck'} onClick={runRecheck}>
            {busy === 'recheck' ? 'Asking 17TRACK…' : `Re-check with 17TRACK${stalledHere ? ` (${stalledHere} here)` : ''}`}
          </button>
          <span className="muted xs">Pulls the latest for every stalled number, all time. Costs no 17TRACK quota.</span>
        </div>
        <div className="muted xs und-recheck-auto">
          This also runs by itself every day at 00:00 EST (5 days or more).
          {auto && !auto.running && !auto.error && <> Last run {PH_DATETIME.format(new Date(auto.at))} EST: {auto.checked} re-checked, {auto.moved} had news, {auto.delivered} delivered, quota used {auto.quotaSpent ?? '—'}.</>}
          {auto?.running && <> Running now…</>}
          {auto?.error && <> Last run {PH_DATETIME.format(new Date(auto.at))} EST failed: {auto.error}</>}
        </div>
        {recheck && (
          <div className="ok mt und-recheck-result" role="status" data-testid="und-recheck-result">
            {recheck.stalled === 0 ? <>Nothing has gone {recheck.days ?? stallN} days without movement.</> : (
              <>
                <b>{recheck.checked}</b> of {recheck.stalled} stalled number{recheck.stalled === 1 ? '' : 's'} re-checked:
                {' '}<b>{recheck.moved}</b> had news{recheck.delivered ? <> (<b>{recheck.delivered}</b> delivered — off the list)</> : null},
                {' '}<b>{recheck.still}</b> still no movement.
                {recheck.notTracked > 0 && <> {recheck.notTracked} are not tracked by 17TRACK (no courier feed) — open those on the courier’s site.</>}
                {recheck.left > 0 && <> {recheck.left} more to go — run it again.</>}
                {recheck.quota && <> 17TRACK quota used by this run: <b>{recheck.quota.spent}</b> ({recheck.quota.remain.toLocaleString('en-US')} left).</>}
              </>
            )}
          </div>
        )}
        {/* One read holds 2,000 numbers at most (listUndeliveredTracking): say so, or the list reads as complete. */}
        {(rows || []).length >= 2000 && <div className="error mt" data-testid="und-capped">This list shows up to 2,000 numbers, the newest first. Older numbers of this period may be missing — pick a shorter period to be sure you see them all.</div>}
        {error && <div className="error mt" data-testid="und-error">{error}</div>}
        {note && <div className="ok mt" role="status">{note}</div>}
      </div>

      {view === 'marked' ? (
        <div className="card" data-guide="und-marked">
          {!rows ? notRead : !marked.length ? <p className="muted" data-testid="und-marked-empty">Nothing marked delivered by hand in this period.</p> : (
            <table className="und-table">
              <thead>
                <tr><th>Tracking #</th><th>Order</th><th>Supplier / store</th><th>Delivered on</th><th>Marked by</th><th /></tr>
              </thead>
              <tbody>
                {marked.map((m) => (
                  <tr key={m.tracking_number}>
                    <td data-label="Tracking #"><code><TrackingLink number={m.tracking_number} carrier={m.carrier_key || m.carrier} /></code></td>
                    <td data-label="Order">{[m.po_codes, ...(m.online_ids || []).map(orderCode)].filter(Boolean).join(', ') || '—'}</td>
                    <td data-label="Supplier / store">{[m.suppliers, m.stores].filter(Boolean).join(', ') || '—'}</td>
                    <td data-label="Delivered on">{m.delivered_on || '—'}</td>
                    <td data-label="Marked by">{m.manual_by || '—'}<div className="muted xs">{estDate(m.manual_at)} {estTime(m.manual_at)} EST</div>{m.manual_note && <div className="muted xs">{m.manual_note}</div>}</td>
                    <td data-label=""><button type="button" className="btn sm ghost" onClick={() => undo(m)}>Undo</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (

      <div className="card">
        {!rows ? notRead : !shown.length ? (
          <p className="muted" data-testid="und-empty">{rows.length ? 'Nothing matches these filters.' : 'Nothing undelivered — every tracking number in this period has landed.'}</p>
        ) : (
          <>
            <div className="und-bar">
              <span><b>{picked.length}</b> of {shown.length} ticked{pairs ? <> · {pairs} pairs</> : null}</span>
              <span className="und-bar-actions">
                <button type="button" className="btn sm" disabled={!picked.length || !!busy} onClick={() => download('pdf')}>{busy === 'pdf' ? 'Building…' : '⬇ PDF'}</button>
                <button type="button" className="btn sm" disabled={!picked.length || !!busy} onClick={() => download('csv')}>{busy === 'csv' ? 'Building…' : '⬇ CSV'}</button>
              </span>
            </div>
            {bulk.length > 0 && (
              <div className="und-bulk" aria-label="Open the ticked numbers on the courier's site">
                <span className="muted xs">Open ticked on the courier’s site:</span>
                {bulk.map((b) => (
                  <a key={b.url} className="btn sm ghost" href={b.url} target="_blank" rel="noopener noreferrer"
                    title={b.numbers.join('\n')}>{b.name} ({b.numbers.length}) ↗</a>
                ))}
              </div>
            )}
            <table className="und-table" data-guide="und-list">
              <thead>
                <tr>
                  <th className="und-tick"><input type="checkbox" checked={allOn} onChange={(e) => setAll(e.target.checked)} aria-label="Tick all shown" /></th>
                  <th>Added</th><th>Order</th><th>Supplier / store</th><th>Tracking #</th><th>Courier status</th><th className="num">Pairs</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const k = rowKey(r);
                  const on = !unticked.has(k);
                  const fs = feedStatus(r);
                  const age = ageDays(r, now);
                  return (
                    <tr key={k} className={on ? '' : 'off'}>
                      <td className="und-tick" data-label="Include"><input type="checkbox" checked={on} onChange={() => toggle(k)} aria-label={`Include ${r.tracking_number}`} /></td>
                      <td data-label="Added">{r.added_at ? estDate(r.added_at) : '—'}<div className={`xs ${age != null && age < 7 ? 'und-new' : 'muted'}`}>{ago(age)}</div></td>
                      <td data-label="Order">
                        <b>{codeOf(r)}</b>
                        <div className="muted xs">
                          {SOURCES[r.source]}
                          {r.source === 'po' ? (r.box_kind === 'replacement' ? ' · replacement' : r.box_number != null ? ` · label ${r.box_number}` : '') : r.order_number ? ` · #${r.order_number}` : ''}
                        </div>
                      </td>
                      <td data-label="Supplier / store">{r.party || '—'}{r.ordered_on ? <div className="muted xs">ordered {r.ordered_on}</div> : null}</td>
                      <td data-label="Tracking #"><code><TrackingLink number={r.tracking_number} carrier={r.carrier_key || r.carrier} /></code><div className="muted xs">{courierOf(r) || 'courier unknown'}</div></td>
                      <td data-label="Courier status">
                        <span className={`inbound-chip sm ${fs.tone}`}>{fs.label}</span>
                        {r.last_checkpoint && <div className="muted xs">{r.last_checkpoint}</div>}
                        {r.last_move_at && r.tracking_status && <div className="muted xs">last scan {estDate(r.last_move_at)}</div>}
                        <button type="button" className="btn xs ghost und-mark" onClick={() => { setNote(''); setMarking(r); }}>✓ Mark delivered</button>
                      </td>
                      <td className="num" data-label="Pairs">{Number(r.pairs) || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>
      )}

      {/* The "?" guide (docs/context/page-guide.md). The "Mark delivered" dialog closes it. */}
      <PageGuide name="Undelivered Tracking" help={UNDELIVERED_HELP} tour={undeliveredTour} closeSignal={marking ? 1 : 0}
        helpKey={undeliveredHelpKey({ loaded: !!rows, error: !!error, view, all: (rows || []).length, shown: shown.length, marked: marked.length,
          q: !!q.trim(), skip: Number(skip) > 0, source: source !== 'all', capped: (rows || []).length >= 2000,
          rechecking: busy === 'recheck', rechecked: !!recheck, picked: picked.length })} />
      {marking && (
        <FormModal
          title="Mark delivered"
          message={`${marking.tracking_number} · ${codeOf(marking)}${marking.party ? ` · ${marking.party}` : ''}. Only do this when the courier's own page says Delivered. It leaves this list and reads Delivered on the PO and Inbound; your name is recorded. Undo is on the "Marked delivered" tab.`}
          submitLabel="Mark delivered"
          fields={[
            { name: 'on', label: 'Delivered on (per the courier)', type: 'date', value: estToday(), max: estToday(), required: true },
            { name: 'note', label: 'Note', placeholder: 'e.g. UPS shows delivered, photo at the dock', maxLength: 300 },
          ]}
          onClose={() => setMarking(null)}
          onSubmit={async (v) => {
            await api.markDelivered(marking.tracking_number, v.on, v.note);
            setNote(`${marking.tracking_number} marked delivered.`);
            setMarking(null); load();
          }}
        />
      )}
    </div>
  );
}
