// Deleted — the archive of pairs removed from inventory (Inventory / New Inventory
// "Remove pairs"). The items row is genuinely gone, so this table IS the record:
// each entry carries the whole original row plus the unit's frozen history, which
// would otherwise have cascaded away with it.
//
// Searchable by SKU (the way anyone actually looks for one — "did we remove any of
// these?"), VIN, or name, with a date range over WHEN IT WAS REMOVED.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { statusLabel } from '../statuses.js';
import { PH_DATETIME } from '../lib/format.js';
import { eventLabel, dedupeEvents } from '../lib/history.js';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { DELETED_HELP, deletedHelpKey, deletedTour, DELETED_CAP } from '../lib/help/deleted.js';

export function DeletedItems({ onHome, onSignOut }) {
  const [q, setQ] = useQueryParam('q', '');
  const [from, setFrom] = useQueryParam('from');
  const [to, setTo] = useQueryParam('to');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openVin, setOpenVin] = useState(null); // vin whose frozen history is expanded

  // Page-guide QA (2026-12-28 EST): only the LATEST read counts (a slow answer to an older search
  // must not land under the new search's words), and a read that failed shows no list at all -
  // it used to say "0 removed pairs. Nothing has been removed yet." under the red message.
  const asked = useRef(0);
  async function load() {
    const mine = ++asked.current;
    setLoading(true); setError('');
    try {
      const { rows: r } = await api.deletedItems(q.trim(), from, to);
      if (mine !== asked.current) return;
      setRows(r || []);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      if (mine === asked.current) setError(err.message || 'Could not load the deleted list.');
    } finally { if (mine === asked.current) setLoading(false); }
  }
  // Debounced so typing a SKU doesn't fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(load, 300);
    return () => clearTimeout(t);
  }, [q, from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  // LIVE (docs/context/live-updates.md) — a pair removed elsewhere lands in the archive
  // here with the current search applied; the expanded history stays open (keyed by VIN).
  useLive(['deleted_items'], async () => {
    const mine = asked.current;
    const { rows: r } = await api.deletedItems(q.trim(), from, to);
    if (mine !== asked.current) return;
    const next = r || [];
    setRows((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    setError('');
  }, { mount: false, paused: loading });

  const total = rows.length;
  const filtering = !!(q.trim() || from || to);
  const backwards = !!(from && to && from > to);
  const capped = total >= DELETED_CAP;

  return (
    <div className="app">
      <TopBar title="Deleted" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">
          Pairs removed from inventory. The record is kept here — including the unit's
          history — after the inventory row itself is gone.
        </p>
        <div className="del-filters">
          <label className="del-search">
            <span className="muted xs">Search SKU, VIN or name</span>
            <input type="search" value={q} placeholder="CU9225-100" onChange={(e) => setQ(e.target.value)} />
          </label>
          <label><span className="muted xs">Removed from</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label><span className="muted xs">to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          {(q || from || to) && (
            <button className="btn sm ghost" onClick={() => { setQ(''); setFrom(''); setTo(''); }}>Clear</button>
          )}
        </div>

        {error && <div className="error mt" data-testid="del-error">{error}</div>}
        {loading ? <div className="muted mt" data-testid="del-loading">Loading…</div> : error ? (
          <div className="muted mt" data-testid="del-load-failed">The list was not loaded. <button type="button" className="btn sm ghost" onClick={load}>↻ Try again</button></div>
        ) : (
          <>
            <div className="muted sm mt" data-testid="del-count">{total} removed pair{total === 1 ? '' : 's'}{q.trim() ? ` matching “${q.trim()}”` : ''}</div>
            {capped && <div className="muted sm" data-testid="del-capped">This list shows up to {DELETED_CAP} removed pairs, the newest first. Older ones may be missing: search a SKU or pick dates to find them.</div>}
            {total === 0 ? (
              <div className="empty mt" data-testid="del-empty">{backwards ? 'The “Removed from” date is after the “to” date, so no day is picked. Change one of the two dates.' : `Nothing has been removed${filtering ? ' that matches this search' : ' yet'}.`}</div>
            ) : (
              <div className="inv-tablewrap mt">
                <table className="inv-table del-tbl">
                  <thead>
                    <tr>
                      <th>Removed (EST)</th><th>Shoe</th><th>SKU</th><th>Size</th>
                      <th>VIN</th><th>Status then</th><th>Batch</th><th>Reason</th><th>By</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const events = dedupeEvents(Array.isArray(r.events) ? r.events : []);
                      const open = openVin === r.vin;
                      return (
                        <React.Fragment key={r.id}>
                          <tr>
                            <td className="del-when">{r.deleted_at ? PH_DATETIME.format(new Date(r.deleted_at)) : '—'}</td>
                            <td>{r.name || '—'}</td>
                            <td className="mono">{r.sku || '—'}</td>
                            <td>{r.size || '—'}</td>
                            <td className="mono sm">{r.vin}</td>
                            <td>{r.status ? statusLabel(r.status) : '—'}</td>
                            <td className="sm">{r.batch_code || '—'}</td>
                            <td className="sm">{r.reason || <span className="muted">—</span>}</td>
                            <td className="sm">{r.deleted_by || '—'}</td>
                            <td>
                              <button className="btn sm ghost" disabled={!events.length} data-guide="del-history"
                                title={events.length ? 'Its history, frozen at deletion' : 'No history was recorded'}
                                onClick={() => setOpenVin(open ? null : r.vin)}>
                                🕘 {events.length || 0}
                              </button>
                            </td>
                          </tr>
                          {open && (
                            <tr className="del-hist-row">
                              <td colSpan={10}>
                                <div className="del-hist">
                                  <div className="muted xs">History of {r.vin}, as it stood when the pair was removed. Times are in EST.</div>
                                  <ul>
                                    {events.map((e, i) => (
                                      <li key={i}>
                                        <span className="muted sm">{e.created_at ? PH_DATETIME.format(new Date(e.created_at)) : ''}</span>
                                        {' — '}{eventLabel(e)}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="Deleted" help={DELETED_HELP} tour={deletedTour}
        helpKey={deletedHelpKey({ loading, error: !!error, rows: total, filtering, backwards, capped, open: !!openVin && rows.some((r) => r.vin === openVin) })} />
    </div>
  );
}
