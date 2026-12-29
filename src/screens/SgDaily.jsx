// Stadium Goods Check — the checklist for whoever prepares the Stadium Goods labels
// (docs/context/sg-daily.md).
//
// Stadium Goods sends its sales to Shopify hours late. In that time the same pair can sell on
// GOAT or StockX, so the late order has no pair and must not be packed. The server lists every
// Stadium Goods order of a time window, what other platforms sold in the same shoe and size,
// what Shopify shows, and a verdict; this page draws it and builds the Excel file in the
// browser. Read-only. All times are EST, never the viewer's clock.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { PH_DATETIME } from '../lib/format.js';
import { buildXlsxBook, XLSX_MIME } from '../lib/xlsx.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { SG_DAILY_HELP, sgDailyHelpKey, sgDailyTour } from '../lib/help/sgDaily.js';
import { estInput, VERDICT_TONE, sgDailySummary, platformName, sgDailySheets, verdictLabel } from '../lib/sgDaily.js';

const FILTERS = [['', 'All', 'all'], ['hold', 'Hold', 'hold'], ['check', 'Check by hand', 'check'], ['shared', 'Shared with other platforms', 'shared'], ['ok', 'OK', 'ok'], ['cancelled', 'Cancelled', 'cancelled']];
const when = (v) => { const d = new Date(v); return !v || Number.isNaN(d.getTime()) ? '' : `${PH_DATETIME.format(d)} EST`; };
const tone = (r) => (r.verdict === 'cancelled' ? 'muted' : VERDICT_TONE[r.verdict] || 'muted');
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourText = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`;

export function SgDaily({ onHome, onSignOut }) {
  const [from, setFrom] = useQueryParam('from', '');
  const [to, setTo] = useQueryParam('to', '');
  const [show, setShow] = useQueryParam('show', '');
  const [q, setQ] = useQueryParam('q', '');
  const [fromField, setFromField] = useState(from);
  const [toField, setToField] = useState(to);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState({});
  const [exporting, setExporting] = useState(false);
  const asked = useRef(0);
  const [stale, setStale] = useState(false);       // the last READ failed (a file that could not be made is not that)

  async function load() {
    const mine = ++asked.current;
    setLoading(true);
    try {
      const r = await api.sgDaily({ from, to });
      if (mine !== asked.current) return;
      setData(r); setError(''); setStale(false);
      setFromField(estInput(r.from)); setToField(estInput(r.to));
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      if (mine === asked.current) { setError(e.message || 'Could not load the Stadium Goods check.'); setStale(true); }
    } finally { if (mine === asked.current) setLoading(false); }
  }
  useEffect(() => { load(); }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (e) => {
    e?.preventDefault();
    if (fromField === from && toField === to) load(); else { setFrom(fromField); setTo(toField); }
  };
  const sinceLast = () => { setFromField(''); setToField(''); if (!from && !to) load(); else { setFrom(''); setTo(''); } };

  const needle = q.trim().toLowerCase();
  const rows = (data?.rows || []).filter((r) => (!show || r.verdict === show)
    && (!needle || [r.order, r.number, r.slip, r.name, r.style].some((v) => String(v || '').toLowerCase().includes(needle))));
  const counts = data?.counts || {};
  const matchesOf = (r) => (data?.matches || []).filter((m) => m.sgOrder === r.order && m.style === r.style && m.size === r.size);
  const keyOf = (r, i) => `${r.order}|${r.style}|${r.size}|${i}`;

  function download() {
    if (!data) return;
    setExporting(true);
    try {
      const bytes = buildXlsxBook(sgDailySheets({ rows: data.rows, matches: data.matches, counts: data.counts },
        { from: data.from, to: data.to, made: new Date().toISOString(), logSince: data.logSince }));
      const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
      const a = document.createElement('a'); a.href = url;
      a.download = `Stadium-Goods-check-${estInput(data.to).replace('T', '-').replace(':', '')}-EST.xlsx`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { setError(e.message || 'The Excel file could not be made.'); }
    setExporting(false);
  }

  return (
    <div className="app">
      <TopBar title="Stadium Goods Check" onHome={onHome} onSignOut={onSignOut} />
      <form className="card sgd-head" onSubmit={apply}>
        <p className="muted sm sgd-rule">
          Stadium Goods sends its orders to Shopify hours late, and the same pair may have sold on GOAT or StockX in the meantime.
          This list shows each Stadium Goods order next to the other platforms’ sales of that shoe and size, so you know which orders to pack and which to hold.
        </p>
        <div className="sgd-row">
          <label className="sgd-field">Orders from (EST)
            <input className="input" type="datetime-local" value={fromField} onChange={(e) => setFromField(e.target.value)} data-testid="sgd-from" />
          </label>
          <label className="sgd-field">until (EST)
            <input className="input" type="datetime-local" value={toField} onChange={(e) => setToField(e.target.value)} data-testid="sgd-to" />
          </label>
        </div>
        <div className="sgd-row">
          <button type="submit" className="btn" disabled={loading} data-testid="sgd-show">{loading ? 'Loading…' : 'Show'}</button>
          <button type="button" className="btn" disabled={loading} onClick={sinceLast} data-testid="sgd-since">Since the last file</button>
          <button type="button" className="btn primary" disabled={!data || exporting} onClick={download} data-testid="sgd-download">{exporting ? 'Making the file…' : 'Download Excel'}</button>
        </div>
        {data && <p className="sgd-summary" data-testid="sgd-summary">{sgDailySummary(counts)}</p>}
        {data && !data.logSince && (
          <p className="muted sm sgd-note">Our server has not recorded Shopify’s stock counts yet. The “Shopify right after the order” number starts being recorded from now on, so it stays empty for these orders.</p>
        )}
      </form>

      {data && (
        <div className="card sgd-filters">
          <div className="seg sgd-seg" role="group" aria-label="Filter the orders by verdict">
            {FILTERS.filter(([k]) => k !== 'cancelled' || counts.cancelled > 0).map(([k, label, c]) => (
              <button key={k || 'all'} type="button" className={`seg-btn${show === k ? ' on' : ''}`} aria-pressed={show === k} onClick={() => setShow(k)} data-testid={`sgd-filter-${k || 'all'}`}>
                {label}<span className="seg-n">{counts[c] || 0}</span>
              </button>
            ))}
          </div>
          <div className="sgd-row">
            <input className="input sgd-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search an order, shoe or style code" aria-label="Search by order number, marketplace number, shoe name or style code" />
            {q && <button type="button" className="btn" onClick={() => setQ('')}>Clear</button>}
          </div>
        </div>
      )}

      {error && <p className="error" data-testid="sgd-error">{error}</p>}
      {/* Page-guide QA (2026-12-28 EST): after a read that failed, the list of the EARLIER time is
          still below, while the two boxes above show the time that was asked for. Say which it is. */}
      {error && stale && data && <p className="muted sm" data-testid="sgd-stale">The list below was not changed. It still shows the Stadium Goods orders from {when(data.from)} to {when(data.to)}.</p>}
      {error && !data && <p className="muted" data-testid="sgd-load-failed">The list was not loaded. Check the two times, then press “Show”.</p>}
      {!data && !error && <p className="muted" data-testid="sgd-loading">Loading…</p>}
      {data && !data.rows.length && <div className="card muted" data-testid="sgd-empty">No Stadium Goods order came in during this time.</div>}
      {data && data.rows.length > 0 && !rows.length && <div className="card muted" data-testid="sgd-none">No order matches this filter or search. Tap “All” or clear the search to see the whole list.</div>}

      {rows.length > 0 && (
        <ul className="sgd-list" data-testid="sgd-list">
          {rows.map((r, i) => {
            const k = keyOf(r, i);
            const ms = r.others > 0 && open[k] ? matchesOf(r) : [];
            return (
              <li key={k} className={`sgd-card sgd-${tone(r)}`} data-testid="sgd-row" data-verdict={r.verdict}>
                <div className="sgd-top">
                  <span className={`sgd-tag sgd-tag-${tone(r)}`}>{verdictLabel(r)}</span>
                  <span className="sgd-order">{r.order}{r.number ? ` (${r.number})` : ''}</span>
                  {r.slip && <span className="muted sm">Slip {r.slip}</span>}
                </div>
                <div className="sgd-shoe">
                  <span className="sgd-name">{r.name || 'Name not on file'}</span>
                  <span className="sgd-sku">{r.style}</span>
                  <span className="sgd-size">Size {r.size}</span>
                </div>
                <dl className="sgd-facts">
                  <div><dt>Arrived</dt><dd>{when(r.at)}</dd></div>
                  <div><dt>Same shoe and size on other platforms</dt><dd>{r.others > 0 ? r.othersText : 'None'}</dd></div>
                  <div><dt>Shopify right after the order</dt><dd>{r.after == null ? '—' : r.after}</dd></div>
                  <div><dt>Shopify now</dt><dd>{r.now == null ? (r.onShopify ? '—' : 'Not on Shopify') : r.now}</dd></div>
                  <div><dt>Pairs on our records</dt><dd>{r.ours == null ? '—' : r.ours}</dd></div>
                </dl>
                <p className="sgd-why">{r.why}</p>
                {r.others > 0 && (
                  <button type="button" className="btn sgd-more" aria-expanded={!!open[k]} onClick={() => setOpen((o) => ({ ...o, [k]: !o[k] }))} data-testid="sgd-toggle">
                    {open[k] ? 'Hide the other orders' : `Show the ${r.others} other order${r.others === 1 ? '' : 's'}`}
                  </button>
                )}
                {ms.length > 0 && (
                  <ul className="sgd-matches" data-testid="sgd-matches">
                    {ms.map((m, j) => (
                      <li key={j}>
                        <b>{platformName(m.platform)}</b>
                        <span>{m.order}{m.number ? ` (${m.number})` : ''}</span>
                        <span className="muted">{when(m.at)}</span>
                        <span className={`sgd-when ${m.before ? 'before' : 'after'}`}>{m.before ? 'Before it' : 'After it'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {data?.canEdit && data.settings && <SgSettings data={data} onSaved={(settings, last) => setData((d) => ({ ...d, settings, ...(last ? { last } : {}) }))} />}
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="Stadium Goods Check" help={SG_DAILY_HELP} tour={sgDailyTour}
        helpKey={sgDailyHelpKey({ hasData: !!data, error: !!error, stale: !!error && stale, all: (data?.rows || []).length, rows: rows.length, narrowed: !!(show || needle),
          hold: counts.hold || 0, check: counts.check || 0, noLog: !!data && !data.logSince })} />
    </div>
  );
}

function SgSettings({ data, onSaved }) {
  const s = data.settings;
  const [on, setOn] = useState(!!s.on);
  const [chatId, setChatId] = useState(s.chatId || '');
  const [hour, setHour] = useState(String(s.hour ?? 7));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const last = data.last;

  async function save(e) {
    e.preventDefault();
    setBusy('save'); setErr(''); setNote('');
    try {
      const r = await api.sgDailySettings({ on, chatId: chatId.trim(), hour: Number(hour) });
      onSaved(r.settings); setNote('Saved. The daily file will use these settings.');
    } catch (x) { setErr(x.message || 'The settings could not be saved.'); }
    setBusy('');
  }
  async function sendNow() {
    if (!window.confirm('Send the file to the Telegram chat now? It will count as the last file.')) return;
    setBusy('send'); setErr(''); setNote('');
    try {
      const r = await api.sgDailySettings({ sendNow: true });
      onSaved(r.settings); setNote('The file was sent to Telegram. Reload this page to see it as the last file.');
    } catch (x) { setErr(x.message || 'The file could not be sent.'); }
    setBusy('');
  }

  return (
    <form className="card sgd-settings" onSubmit={save} data-testid="sgd-settings">
      <h3 className="sgd-h">Daily file on Telegram</h3>
      <p className="muted sm sgd-rule">
        Once a day at the hour you pick, the server sends this Excel file to the Telegram chat below. Each file starts where the last one ended, so no order is missed or listed twice.
      </p>
      <div className="sgd-row">
        <label className="sgd-field">Telegram chat id
          <input className="input" value={chatId} onChange={(e) => setChatId(e.target.value)} placeholder="-1001234567890" inputMode="numeric" data-testid="sgd-chat" />
        </label>
        <label className="sgd-field">Hour to send (EST)
          <select className="input" value={hour} onChange={(e) => setHour(e.target.value)} data-testid="sgd-hour">
            {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
          </select>
        </label>
      </div>
      <label className="sgd-switch">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} data-testid="sgd-on" />
        <span>{on ? 'The daily file is switched on.' : 'The daily file is switched off.'}</span>
      </label>
      <div className="sgd-row">
        <button type="submit" className="btn primary" disabled={!!busy} data-testid="sgd-save">{busy === 'save' ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn" disabled={!!busy} onClick={sendNow} data-testid="sgd-send">{busy === 'send' ? 'Sending…' : 'Send the file now'}</button>
      </div>
      <p className="muted sm" data-testid="sgd-last">
        {last ? `The last file was sent ${when(last.at)}${last.by ? ` by ${last.by}` : ''}. It covered orders from ${when(last.from)} to ${when(last.to)}.` : 'No file has been sent yet.'}
      </p>
      {note && <p className="sm sgd-ok">{note}</p>}
      {err && <p className="error">{err}</p>}
    </form>
  );
}
