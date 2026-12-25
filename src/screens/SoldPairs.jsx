// Sold Pairs — the day's Shopify orders, each sold pair next to our own record of it
// (docs/context/sold-pairs.md).
//
// Every sales channel lands in Shopify as an order, so Shopify is the list of what sold. For
// each sold pair this shows the pair we hold in that SKU + size: when it was inbounded, who
// inbounded it and the shelf it is on — so the warehouse can find it — and the same rows go
// out as a CSV. Read-only: nothing is marked sold, here or on Shopify.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar, StatusPill } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { estToday, estDate, estTime } from '../lib/format.js';
import { statusLabel } from '../statuses.js';
import { downloadCSV } from '../lib/csv.js';
import { buildXlsxBook, XLSX_MIME } from '../lib/xlsx.js';
import { dayRange, soldCsv, soldCsvName, soldSheets, soldXlsxName, soldWhere, inventoryLink, MAX_DAYS } from '../lib/soldPairs.js';
import { useInboundSites } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { SOLD_PAIRS_HELP, soldPairsHelpKey, soldPairsTour } from '../lib/help/soldPairs.js';

const SHOWS = [
  ['all', 'Every sold pair'],
  ['open', 'Not shipped yet'],
  ['found', 'With a pair on our records'],
  ['none', 'No pair found'],
];
const fits = (r, show) => (show === 'open' ? !r.shipped
  : show === 'found' ? !!r.vin
    : show === 'none' ? !r.vin : true);
const when = (t) => (t ? <>{estDate(t)}<div className="muted xs">{estTime(t)} EST</div></> : <span className="muted">—</span>);

// `inventoryBase`: the PH team's Inventory lives at /ph/inventory.
export function SoldPairs({ onHome, onSignOut, inventoryBase = '/inventory' }) {
  const siteList = useInboundSites();   // the saved location names (the Location column, search, the files)
  const today = estToday();
  // A page left open over midnight EST must move to the new day: look once a minute.
  const [, setDayTick] = useState(today);
  useEffect(() => {
    const t = setInterval(() => setDayTick((d) => (d === estToday() ? d : estToday())), 60_000);
    return () => clearInterval(t);
  }, []);
  const [from, setFrom] = useQueryParam('from', today);
  const [to, setTo] = useQueryParam('to', today);
  const [show, setShow] = useQueryParam('show', 'all');
  const [q, setQ] = useQueryParam('q', '');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const asked = useRef(0);

  async function load(f = from, t = to) {
    const range = dayRange(f, t, estToday());
    if (range.error) { setErr(range.error); setData(null); return; }
    const mine = ++asked.current;
    setBusy(true); setErr('');
    try {
      const r = await api.soldPairs(range.from, range.to);
      if (mine === asked.current) setData(r);
    } catch (x) {
      if (x.unauthorized) return onSignOut();
      if (mine === asked.current) { setData(null); setErr(x.message); }
    } finally {
      if (mine === asked.current) setBusy(false);
    }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(f, t) {
    // One day at a time is the usual question: moving From past To takes To with it.
    const end = t < f ? f : t;
    setFrom(f); setTo(end);
    if (f && end) load(f, end);
  }

  const all = data?.rows || [];
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return all.filter((r) => fits(r, show) && (!term
      || [r.name, r.sku, r.size, r.vin, r.shelf, soldWhere(r), r.inboundedBy, r.oldestBy, r.latestBy, r.order, r.channel, r.batch, r.supplier].some((v) => String(v || '').toLowerCase().includes(term))));
  }, [all, show, q, siteList]);
  const found = all.filter((r) => r.vin).length;
  const open = all.filter((r) => !r.shipped).length;
  const stale = data && (data.from !== from || data.to !== to);

  // One workbook: a Summary tab, then a tab for each platform (GOAT, StockX, Stadium Goods …).
  function downloadExcel() {
    const url = URL.createObjectURL(new Blob([buildXlsxBook(soldSheets(rows, statusLabel))], { type: XLSX_MIME }));
    const a = document.createElement('a');
    a.href = url; a.download = soldXlsxName(data.from, data.to); a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="app sp-page">
      <TopBar title="Sold Pairs" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">
          The orders Shopify took on the days you pick (every channel sells through Shopify). For each sold pair you see the pair we hold in that SKU and size:
          when it was inbounded, who inbounded it, and its location. Nothing is changed by this page.
        </p>
        <form className="oef-dates" onSubmit={(e) => { e.preventDefault(); load(); }}>
          <label className="oef-date"><span className="muted xs">From</span><input type="date" className="input" value={from} max={today} onChange={(e) => pick(e.target.value, to)} aria-label="From date" /></label>
          <label className="oef-date"><span className="muted xs">To</span><input type="date" className="input" value={to} min={from || undefined} max={today} onChange={(e) => pick(from, e.target.value)} aria-label="To date" /></label>
          {(from !== today || to !== today) && <button type="button" className="btn sm ghost" onClick={() => pick(today, today)}>Today</button>}
          <button className="btn sm" disabled={busy}>{busy ? 'Reading Shopify…' : '↻ Read again'}</button>
          <span className="muted sm">Days are EST. Up to {MAX_DAYS} days at a time.</span>
        </form>
        {err && <div className="error mt" role="alert">{err}</div>}

        {data && !stale && (
          <>
            <p className="sp-counts" role="status">
              <b>{all.length}</b> sold {all.length === 1 ? 'pair' : 'pairs'} in <b>{data.orders}</b> {data.orders === 1 ? 'order' : 'orders'}
              {' · '}<b>{found}</b> matched to a pair on our records · <b>{all.length - found}</b> with no pair found · <b>{open}</b> not shipped yet
              {data.cancelled > 0 && <> · {data.cancelled} cancelled {data.cancelled === 1 ? 'order' : 'orders'} left out</>}
              {data.removed > 0 && <> · {data.removed} {data.removed === 1 ? 'pair' : 'pairs'} taken off an order left out</>}
              {rows.length !== all.length && <span data-testid="sp-shown"> · These numbers are for all the days picked. The search and the “Show” box leave <b>{rows.length}</b> in the list below.</span>}
            </p>
            {!data.complete && <div className="error mt">Shopify has more orders for these days than one read takes, so this list is not complete. Pick fewer days.</div>}
            {data.cut > 0 && <div className="error mt">{data.cut} {data.cut === 1 ? 'order has' : 'orders have'} more than 10 different shoes: only the first 10 are listed here. Open {data.cut === 1 ? 'it' : 'them'} in Shopify for the rest.</div>}
            <div className="iix-filters">
              <input className="input iix-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Shoe, SKU, size, 1ID, location, name or order number" aria-label="Search" />
              <select className="input" value={show} aria-label="Show" onChange={(e) => setShow(e.target.value)}>
                {SHOWS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
              <button type="button" className="btn primary" disabled={!rows.length}
                onClick={downloadExcel} title="A Summary tab, then one tab for each platform">⬇ Download Excel ({rows.length})</button>
              <button type="button" className="btn" disabled={!rows.length}
                onClick={() => downloadCSV(soldCsvName(data.from, data.to), soldCsv(rows, statusLabel))}>⬇ CSV</button>
            </div>
            <p className="muted sm mt">
              Shopify knows the shoe and the size that sold, not which of our pairs it was. The pair shown is picked the same way every time: for an order not shipped yet, a pair still on hand (In Stock first, and of those the one inbounded longest ago);
              for a shipped order, a pair already marked Sold or Shipped. When no pair of that kind is free, another pair of the size is shown. One pair is never shown for two orders.
            </p>
          </>
        )}
      </div>

      <div className="card">
        {busy && (!data || stale) ? <p className="muted">Reading the orders from Shopify…</p>
          : !data || stale ? <p className="muted">{err ? 'Not loaded.' : 'Pick the days.'}</p>
            : !all.length ? (
              <p className="muted" data-testid="sp-none">
                {data.cancelled > 0 || data.removed > 0
                  ? <>No sold pair is left in the list for {data.from === data.to ? data.from : `${data.from} to ${data.to}`} (EST). Cancelled orders and pairs taken off an order are never listed; the line above says how many there were.</>
                  : <>Shopify has no orders for {data.from === data.to ? data.from : `${data.from} to ${data.to}`} (EST).</>}
              </p>
            )
              : !rows.length ? <p className="muted">Nothing matches.</p>
                : (
                  <div className="bc-scroll">
                    <table className="table iix-table sp-table">
                      <thead><tr>
                        <th>Shoe name</th><th>SKU</th><th>Size</th><th>Inbounded</th><th>Inbounded by</th><th>Oldest / latest inbound</th><th>Location</th><th>1ID</th><th>On hand</th><th>Order</th>
                      </tr></thead>
                      <tbody>
                        {rows.map((r, i) => (
                          <tr key={`${r.order}|${r.sku}|${r.size}|${i}`} className={r.vin ? '' : 'sp-none'}>
                            <td>{r.name || <span className="muted">no name</span>}{r.note && <div className="iix-bad xs">{r.note}</div>}</td>
                            <td>{r.sku ? <a className="sp-link" href={inventoryLink(r.sku, r.size, inventoryBase)} title={`Open Inventory for ${r.sku}, size ${r.size}`}>{r.sku}</a> : <span className="iix-bad">none</span>}</td>
                            <td>{r.size || '—'}</td>
                            <td>{when(r.inboundedAt)}</td>
                            <td>{r.inboundedBy || <span className="muted">—</span>}{r.batch && <div className="muted xs">{r.batch}{r.supplier ? ` · ${r.supplier}` : ''}</div>}</td>
                            <td>{!r.records ? <span className="muted">—</span> : r.records === 1 ? <span className="muted sm">Only this one on record</span> : (
                              <>
                                <div><span className="muted xs">Oldest</span> {estDate(r.oldestAt)}{r.oldestBy && <span className="muted xs"> · {r.oldestBy}</span>}</div>
                                <div><span className="muted xs">Latest</span> {estDate(r.latestAt)}{r.latestBy && <span className="muted xs"> · {r.latestBy}</span>}</div>
                                <div className="muted xs">{r.records} inbounded in this size</div>
                              </>
                            )}</td>
                            <td>{soldWhere(r) ? <b>{soldWhere(r)}</b> : r.vin ? <span className="muted">Location not recorded</span> : <span className="muted">—</span>}</td>
                            <td>{r.vin ? <>{r.vin}<div><StatusPill status={r.status} /></div></> : <span className="muted">—</span>}</td>
                            <td>{r.onHand}</td>
                            <td>{r.order}<div className="muted xs">{r.channel} · {estTime(r.orderedAt)} EST{data.from !== data.to ? ` · ${estDate(r.orderedAt)}` : ''}</div>
                              <div className={`xs ${r.shipped ? 'muted' : 'sp-open'}`}>{r.shipped ? 'Shipped' : 'Not shipped yet'}</div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="Sold Pairs" help={SOLD_PAIRS_HELP} tour={soldPairsTour}
        helpKey={soldPairsHelpKey({ busy, error: !!err, hasData: !!data && !stale, all: all.length, rows: rows.length,
          incomplete: !!data && !stale && !data.complete, cut: data && !stale ? data.cut || 0 : 0, noPair: all.length - found, open })} />
    </div>
  );
}
