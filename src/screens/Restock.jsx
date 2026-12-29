// Restock — good sellers that are low or sold out (docs/context/restock.md).
//
// The list is worked out on the SERVER (api/_lib/restock.js: Shopify sales of the window,
// Shopify stock per size, plus what we hold unlisted and what is on order) and saved; this
// page only reads it. "Refresh" starts a server run and the page follows it — closing the
// tab stops nothing. Nothing here changes stock, a listing or an order.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive } from '../hooks.js';
import { PH_DATETIME, estToday } from '../lib/format.js';
import { STATE_LABEL, WINDOW_CHOICES, restockPaste, buyListNote, styleKey, sizeKey, codesOf, fastSellerSheets } from '../lib/restock.js';
import { buildXlsxBook, XLSX_MIME } from '../lib/xlsx.js';
import { RestockGalleryBody } from './RestockGallery.jsx';
import { PageGuide } from '../components/PageGuide.jsx';
import { RESTOCK_HELP, restockHelpKey, restockTour, RESTOCK_SETTINGS_HELP, restockSettingsHelpKey, restockSettingsTour } from '../lib/help/restock.js';

const FILTERS = [['', 'All'], ['sold_out', 'Sold out'], ['low', 'Running low'], ['sizes_out', 'Sizes sold out']];
const when = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : `${PH_DATETIME.format(d)} EST`; };
const pairs = (n) => `${n} pair${n === 1 ? '' : 's'}`;
const daysText = (d) => (d == null ? '—' : d >= 365 ? '1 year+' : `${d} day${d === 1 ? '' : 's'}`);
const isBarcode = (t) => /^\d{8,14}$/.test(t);
const PAGE = 200;

export function Restock({ onHome, onSignOut, buyingPath }) {
  const [tab, setTab] = useQueryParam('tab', 'list');
  const [q, setQ] = useQueryParam('q', '');
  const [state, setState] = useQueryParam('state', '');
  const [covered, setCovered] = useQueryParam('covered', '');
  const [open, setOpen] = useQueryParam('shoe', '');
  const [typed, setTyped] = useState(q);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [note, setNoteText] = useState('');
  // What the line under the search box is about ('' | 'looking' | 'found' | 'not_found' | 'lookup_error' | 'guide'): the "?" guide reads it.
  const [noteKind, setNoteKind] = useState('');
  const setNote = (text, kind = '') => { setNoteText(text); setNoteKind(text ? kind : ''); };
  const [guideShut, setGuideShut] = useState(0);
  const [scanSize, setScanSize] = useState('');
  const [starting, setStarting] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Fast sellers = every good seller, the most sold first (low or not); the Restock list = the jobs.
  const fast = tab === 'fast';
  const [limit, setLimit] = useState(PAGE);
  const asked = useRef(0);
  // Which submit of the search box is the latest. A barcode takes a moment to resolve; by the
  // time it answers, a newer scan or a typed search may be what is on screen — an older answer
  // must not put its shoe (and its list to buy) back in front of the buyer.
  const submitted = useRef(0);

  async function load() {
    const mine = ++asked.current;
    try {
      const r = await api.restock(fast ? { q, limit, view: 'fast' } : { q, state, covered: covered === '1', limit });
      if (mine !== asked.current) return;          // an older answer for a filter no longer on screen
      setData(r); setError('');
    } catch (e) { if (e.unauthorized) return onSignOut(); if (mine === asked.current) setError(e.message); }
  }
  useEffect(() => { load(); }, [q, state, covered, limit, fast]); // eslint-disable-line react-hooks/exhaustive-deps
  // A different search or filter starts from the first page again.
  useEffect(() => { setLimit(PAGE); }, [q, state, covered, fast]);
  // restock_rows is replaced by every run; app_settings carries the run's state (running / done / error).
  useLive(['restock_rows', 'app_settings'], load, { mount: false, minGap: 4000 });

  async function search(e) {
    e.preventDefault();
    const t = typed.trim();
    const mine = ++submitted.current;
    const stale = () => mine !== submitted.current;
    setNote(''); setScanSize('');
    if (!isBarcode(t)) { setQ(t); return; }
    setNote('Looking that up…', 'looking');
    try {
      // Digits only can be a STYLE CODE typed without its hyphen (315122111 = 315122-111) as
      // well as a barcode: if a shoe on the list answers to it, it was a style code.
      const hit = await api.restock({ q: t, limit: 1, view: fast ? 'fast' : '' });
      if (stale()) return;
      if (hit.rows.length) { setNote(''); setQ(t); return; }
      // A box barcode: find which shoe (and size) it is, then search that shoe.
      const r = await api.searchUpc(t);
      if (stale()) return;
      // EVERY code the resolver names: `sku` (one code, or both joined "A/B") and
      // `skuOptions` (both, when our own stock picked one of them for `sku`). The shoe may be
      // on the list under any of them. Matched without punctuation (IO2463102 opens
      // IO2463-102), so the scanned shoe opens without a click.
      const codes = [...new Set([r.product?.sku, ...(Array.isArray(r.product?.skuOptions) ? r.product.skuOptions : [])].flatMap((c) => String(c ?? '').split(/[/,|]/)).map((c) => c.trim().toUpperCase()).filter(Boolean))];
      if (!codes.length) return scanFailed(t, 'No shoe came back for the barcode.');
      const sku = codes.join('/');
      const size = r.product.scannedSize || '';
      setTyped(sku); setQ(sku); setScanSize(String(size)); setOpen(sku);
      setNote(size ? `Barcode ${t} is ${sku}, size ${size}.` : `Barcode ${t} is ${sku}.`, 'found');
    } catch (x) {
      if (x.unauthorized) return onSignOut();
      if (stale()) return;
      // Only "no shoe for that barcode" (404) or "not a barcode" (400) is a barcode we could not
      // identify. A lookup that did not RUN (the server, the network, too many in a minute)
      // says nothing about the barcode, and must not be recorded as one that was not found.
      if (x.status === 404 || x.status === 400) return scanFailed(t, x.message);
      setOpen(''); setScanSize('');
      setNote(`${t} could not be looked up: ${String(x.message || 'the server did not answer').replace(/[.\s]+$/, '')}. Scan it again, or type the style code printed on the box label and press Search.`, 'lookup_error');
    }
  }
  // A barcode we could not turn into a shoe: say what to do next, and leave a row
  // (scan_failures, docs/context/scan-failures.md). Fire-and-forget — the record must never
  // stand between the person and typing the code.
  function scanFailed(code, detail) {
    // The shoe from the scan BEFORE must not stay open under a message about this one: its
    // list to buy would read as the answer for the box now in hand.
    setOpen(''); setScanSize('');
    setNote(`${code} is not a style code on this list, and not a barcode we could identify. Type the style code printed on the box label (for example KJ7895) and press Search.`, 'not_found');
    api.scanFailure({ code, reason: 'not_found', detail: String(detail || '').slice(0, 200), screen: 'restock' });
  }
  const clear = () => { submitted.current += 1; setTyped(''); setQ(''); setNote(''); setScanSize(''); };

  async function refresh() {
    setStarting(true); setError('');
    try { await api.restockRun(); await load(); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setStarting(false); }
  }

  // The report Alex is sent: EVERY fast seller (not the page on screen, not the search), read
  // fresh, as one Excel file — it keeps its column widths and colours on a phone, a CSV does not.
  async function exportFast() {
    setExporting(true); setError('');
    try {
      const r = await api.restock({ view: 'fast', limit: 100000 });
      if (!r.rows.length || !r.snapshot) { setError('There is no fast seller to export yet. Press Refresh first.'); return; }
      const day = estToday();
      const bytes = buildXlsxBook(fastSellerSheets(r.rows, { snapshot: r.snapshot || {}, updated: r.counts?.at ? when(r.counts.at) : '', made: when(Date.now()) }));
      const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
      const a = document.createElement('a'); a.href = url; a.download = `Fast-sellers-${day}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setExporting(false); }
  }

  const c = data?.counts || {};
  // Settings is an admin's tab: anyone else who lands on ?tab=settings is on the Restock list.
  const onSettings = tab === 'settings' && !!data?.canEdit;
  // The supplier's picture view of the same list (RestockGallery.jsx), for staff to see what they see.
  const onGallery = tab === 'gallery';
  const run = data?.run;
  const running = !!run?.running || starting;
  // The window and numbers the list ON SCREEN was worked out with — not the settings as they
  // are now, which may have changed since (and whose run may still be going, or have failed).
  const s = data?.snapshot || data?.settings;
  // The open shoe is matched by ANY code it goes by (`codes`), not only the one it is shown under.
  const isOpen = (r) => { const want = codesOf(open); return want.length > 0 && [styleKey(r.style), ...(r.codes || [])].some((c) => want.includes(c)); };
  const total = (c.sold_out || 0) + (c.low || 0) + (c.sizes_out || 0);
  const countOf = (k) => (k === '' ? total : c[k] || 0);

  return (
    <div className="app">
      <TopBar title="Restock" onHome={onHome} onSignOut={onSignOut} />
      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={!fast && !onSettings && !onGallery} className={`tab${!fast && !onSettings && !onGallery ? ' active' : ''}`} onClick={() => setTab('list')}>Restock list</button>
        <button type="button" role="tab" aria-selected={fast} className={`tab${fast ? ' active' : ''}`} onClick={() => setTab('fast')}>Fast sellers</button>
        <button type="button" role="tab" aria-selected={onGallery} className={`tab${onGallery ? ' active' : ''}`} onClick={() => setTab('gallery')}>Gallery (supplier view)</button>
        {data?.canEdit && <button type="button" role="tab" aria-selected={onSettings} className={`tab${onSettings ? ' active' : ''}`} onClick={() => setTab('settings')}>Settings &amp; Telegram</button>}
      </div>
      {onGallery ? <RestockGalleryBody /> : onSettings
        ? <RestockSettings onSignOut={onSignOut} onSaved={load} />
        : (
          <>
            <div className="card rs-head">
              <div className="rs-head-row">
                <p className="muted sm rs-rule">
                  {!s ? (data || error ? '' : 'Loading…') : fast
                    ? <>Every shoe that sold <b>{s.minSold} or more pairs in the last {s.windowDays} days</b> (every channel), the most sold first, whether it is low or not. Stock is what Shopify holds now.</>
                    : <>A shoe is here when it sold <b>{s.minSold} or more pairs in the last {s.windowDays} days</b> (every channel) and is sold out, has under <b>{s.lowDays} days</b> of stock left, or has a size at zero. Stock is what Shopify holds now.</>}
                </p>
                <div className="rs-run">
                  <span className="muted sm" data-testid="rs-updated">
                    {running ? 'Working it out… about half a minute' : c.at ? `Updated ${when(c.at)}` : 'Not worked out yet'}
                  </span>
                  <button type="button" className="btn" disabled={running} onClick={refresh}>{running ? 'Working…' : 'Refresh'}</button>
                  {fast && <button type="button" className="btn primary" disabled={exporting || !c.fast} onClick={exportFast} data-testid="rs-export">{exporting ? 'Making the file…' : 'Download Excel'}</button>}
                </div>
              </div>
              {run?.state === 'error' && !running && <p className="error rs-err">The last refresh did not finish: {run.error}{c.at ? ' The list below is the last good one.' : ''}</p>}
              <form className="xl-search" onSubmit={search}>
                <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={fast ? 'Search the fast sellers — name or style code — or scan a box barcode' : 'Search any shoe — name or style code — or scan a box barcode'} aria-label="Search a shoe" autoComplete="off" />
                <button type="submit" className="btn primary">Search</button>
                {q && <button type="button" className="btn" onClick={clear}>Clear</button>}
              </form>
              {note && <p className="muted sm rs-note" data-testid="rs-note">{note}</p>}
              {!q && !fast && (
                <div className="rs-filters">
                  <div className="seg" role="group" aria-label="Show">
                    {FILTERS.map(([k, label]) => (
                      <button key={k || 'all'} type="button" className={`seg-btn${state === k ? ' on' : ''}`} aria-pressed={state === k} onClick={() => setState(k)}>
                        {label}<span className="seg-n">{countOf(k)}</span>
                      </button>
                    ))}
                  </div>
                  <label className="rs-check">
                    <input type="checkbox" checked={covered === '1'} onChange={(e) => setCovered(e.target.checked ? '1' : '')} />
                    <span>Also show the {c.covered || 0} already covered by pairs here, on pre-sell or on the way</span>
                  </label>
                </div>
              )}
            </div>

            {error && <p className="error" data-testid="rs-error">{error}</p>}
            {!data && error && <p className="muted" data-testid="rs-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={load}>↻ Try again</button></p>}
            {!data && !error && <p className="muted" data-testid="rs-loading">Loading…</p>}
            {data && !data.rows.length && (
              <div className="card muted" data-testid="rs-empty">
                {!c.at ? 'The list has not been worked out yet. Press Refresh.'
                  : fast && q ? `No fast seller matches “${q}”. A shoe that sold fewer than ${s?.minSold} pairs in the last ${s?.windowDays} days is not on this tab — search it on the Restock list tab.`
                    : q ? `No shoe matching “${q}” is listed on Shopify or sold in the last ${s?.windowDays} days. Check the style code on the box label and search again.`
                      : fast ? `No shoe sold ${s?.minSold} or more pairs in the last ${s?.windowDays} days.`
                        : emptyListText(state, covered === '1', c)}
              </div>
            )}
            {data && data.rows.length > 0 && (
              <>
                <p className="muted sm rs-count">{fast
                  ? (q ? `${data.rows.length} fast seller${data.rows.length === 1 ? '' : 's'} matching “${q}”` : `${data.more ? `The top ${data.rows.length} of ${c.fast}` : data.rows.length} fast seller${c.fast === 1 ? '' : 's'}, the most sold first. Download Excel has all of them.`)
                  : q ? `${data.rows.length} shoe${data.rows.length === 1 ? '' : 's'} matching “${q}” — every shoe listed or sold, good seller or not` : `${data.rows.length} shoe${data.rows.length === 1 ? '' : 's'}`}</p>
                <div className="rs-list" data-testid="rs-list">
                  {data.rows.map((r, i) => (
                    <Shoe key={r.style} r={r} rank={fast && !q ? i + 1 : 0} windowDays={s.windowDays} isOpen={isOpen(r)} scanSize={isOpen(r) ? scanSize : ''}
                      onToggle={() => setOpen(isOpen(r) ? '' : r.style)} buyingPath={buyingPath} />
                  ))}
                </div>
                {data.more && (
                  <div className="rs-more" data-testid="rs-more">
                    <span className="muted sm">Showing the first {data.rows.length}. There are more.</span>
                    <button type="button" className="btn" onClick={() => setLimit(limit + PAGE)}>Show {PAGE} more</button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      {/* The "?" guide (docs/context/page-guide.md). The Gallery tab and Settings mount their own. */}
      {!onGallery && !onSettings && (() => {
        const openRow = (data?.rows || []).find(isOpen);
        return (
          <PageGuide name={fast ? 'Fast sellers' : 'Restock'} help={RESTOCK_HELP} tour={restockTour} closeSignal={guideShut}
            helpKey={restockHelpKey({ loaded: !!data, error: !!error, fast, q: !!q, rows: data?.rows.length || 0, worked: !!c.at, running,
              runError: run?.state === 'error', note: noteKind, state, covered: covered === '1', coveredCount: c.covered || 0, coveredShown: (data?.rows || []).some((r) => r.covered),
              open: !!openRow, openList: !!openRow && !!restockPaste(openRow) })}
            onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); setNote('The guide was open, so that search or scan was not taken. Search or scan it again.', 'guide'); } }} />
        );
      })()}
    </div>
  );
}

// Why the Restock list is empty with no search: a group with nothing in it, every job already
// covered (and the box that shows them not ticked), or truly nothing to restock.
export function emptyListText(state, showCovered, c = {}) {
  const hidden = !showCovered && c.covered > 0;
  const group = FILTERS.find(([k]) => k === state && k);
  // The covered count is of the WHOLE list, not of this group: it is not quoted here.
  if (group) return `No shoe is in the “${group[1]}” group right now. Press “All” to see the whole list.`;
  if (hidden) return `Nothing to restock now: the ${c.covered} good seller${c.covered === 1 ? '' : 's'} that ${c.covered === 1 ? 'is' : 'are'} low or sold out ${c.covered === 1 ? 'is' : 'are'} already covered by pairs here, on pre-sell or on the way. Tick the box above to see ${c.covered === 1 ? 'it' : 'them'}.`;
  return 'Nothing to restock: no good seller is low or sold out.';
}

// Why there is no list to copy (lib buyListNote): three different answers.
function noListText(note, windowDays) {
  if (note?.kind === 'unknown') return 'No list to buy: Shopify has no quantity for a size of this shoe, so what we hold is not known. Fix the quantity on Shopify, then Refresh.';
  if (note?.kind === 'no_size') {
    return `About ${pairs(note.need)} more would cover ${windowDays} days of these sales — but ${note.unsized > 0 ? `${note.unsized} of the sales have no size recorded on Shopify (the “No size” row)` : 'the pairs needed are not tied to a size'}, so which sizes to buy is not known. There is no per-size list to copy.`;
  }
  return `Nothing to buy: stock, unlisted pairs, pre-sell pairs and pairs on the way already cover ${windowDays} days of sales.`;
}

function Shoe({ r, rank, windowDays, isOpen, onToggle, scanSize, buyingPath }) {
  const [copied, setCopied] = useState('');
  const paste = restockPaste(r);
  async function copy() {
    try { await navigator.clipboard.writeText(paste); setCopied('Copied. Paste it into a buying request or a purchase order.'); }
    catch { setCopied('Could not copy — select the list below and copy it by hand.'); }
  }
  const stockLine = r.state === 'sold_out' ? 'None left'
    : r.state === 'unknown' ? `${pairs(r.stock)} that Shopify counts — a size has no quantity on Shopify`
      : `${pairs(r.stock)} left${r.days_left != null ? ` · about ${daysText(r.days_left)}` : ''}`;
  return (
    <div className={`card rs-shoe rs-${r.state}${isOpen ? ' open' : ''}`} data-testid={`rs-shoe-${r.style}`}>
      <button type="button" className="rs-shoe-head" aria-expanded={isOpen} onClick={onToggle}>
        <img className="rs-img" src={r.image || '/logo.png'} alt="" loading="lazy" />
        <span className="rs-main">
          <span className="rs-name">{rank > 0 && <span className="rs-rank">#{rank}</span>}{r.name}</span>
          <span className="muted sm">{r.style}{r.last_sold ? ` · last sold ${r.last_sold}` : ''}{!r.on_shopify ? ' · no Shopify listing' : ''}</span>
          <span className="rs-facts">
            <span className={`badge rs-b-${r.state}`}>{STATE_LABEL[r.state]}</span>
            {!r.good && <span className="badge">{r.sold > 0 ? 'Not a good seller' : 'No sales in the window'}</span>}
            {r.covered && <span className="badge done">Covered</span>}
            <span className="rs-fact">{stockLine}</span>
            <span className="rs-fact">Sold {r.sold} in {windowDays} days</span>
            {r.state !== 'sold_out' && r.sizes_out.length > 0 && <span className="rs-fact rs-out">Out: {r.sizes_out.join(', ')}</span>}
          </span>
          {(r.not_listed > 0 || r.presell > 0 || r.incoming > 0 || r.approved > 0) && (
            <span className="rs-facts">
              {r.not_listed > 0 && <span className="rs-cover">{pairs(r.not_listed)} here, not listed yet</span>}
              {r.presell > 0 && <span className="rs-cover">{pairs(r.presell)} on pre-sell</span>}
              {r.incoming > 0 && <span className="rs-cover">{pairs(r.incoming)} on the way</span>}
              {r.approved > 0 && <span className="rs-cover">{pairs(r.approved)} approved to buy</span>}
            </span>
          )}
        </span>
        <span className="rs-chev" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
      </button>
      {isOpen && (
        <div className="rs-body">
          <div className="rs-table-wrap">
            <table className="rs-table">
              <thead>
                <tr>
                  <th>Size</th><th>In stock</th><th>Sold ({windowDays} d)</th><th>Stock lasts</th>
                  <th>Here, not listed</th><th>On pre-sell</th><th>On the way</th><th>Approved to buy</th><th>Buy</th>
                </tr>
              </thead>
              <tbody>
                {r.sizes.map((z) => (
                  <tr key={z.size || 'none'} className={`${z.out ? 'rs-row-out' : ''}${scanSize && sizeKey(z.size) === sizeKey(scanSize) ? ' rs-row-scan' : ''}`}>
                    <td className="rs-size">{z.size || 'No size'}</td>
                    <td className={!z.unknown && z.stock <= 0 ? 'rs-zero' : ''}>{z.unknown ? 'Unknown' : z.stock}</td>
                    <td>{z.sold}</td>
                    <td>{z.unknown ? '—' : z.out ? 'Sold out' : daysText(z.days_left)}</td>
                    <td>{z.not_listed || '—'}</td>
                    <td>{z.presell || '—'}</td>
                    <td>{z.incoming || '—'}</td>
                    <td>{z.approved || '—'}</td>
                    <td className="rs-buy">{z.suggest || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted sm">“Buy” is what another {windowDays} days of the same sales would need, less what is in stock, here unlisted, on pre-sell or on the way. It is a starting number, not an order.</p>
          {paste ? (
            <div className="rs-actions" data-guide="rs-buy">
              <button type="button" className="btn primary" onClick={copy}>Copy the list ({pairs(r.suggest)})</button>
              {buyingPath && <a className="btn" href={buyingPath}>Open Buying Requests</a>}
              {copied && <span className="muted sm" role="status">{copied}</span>}
              <pre className="rs-paste" aria-label="List to buy">{paste}</pre>
            </div>
          ) : <p className="muted sm" data-testid="rs-nolist">{noListText(buyListNote(r), windowDays)}</p>}
        </div>
      )}
    </div>
  );
}

function RestockSettings({ onSignOut, onSaved }) {
  const [s, setS] = useState(null);
  const [f, setF] = useState({ minSold: '', lowDays: '', windowDays: '' });
  const [chat, setChat] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const read = () => {
    setMsg('');
    api.restockSettings().then((r) => { setS(r); setF({ minSold: String(r.settings.minSold), lowDays: String(r.settings.lowDays), windowDays: String(r.settings.windowDays) }); setChat(r.chatId || ''); })
      .catch((x) => { if (x.unauthorized) return onSignOut(); setMsg(`⚠ ${x.message}`); });
  };
  useEffect(read, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function go(body, ok) {
    setBusy(true); setMsg('');
    try {
      const r = await api.restockSettingsSave(body);
      if (body.chatId !== undefined) setS((c) => ({ ...c, chatId: r.chatId }));
      if (r.settings) setS((c) => ({ ...c, settings: r.settings }));
      setMsg(typeof ok === 'function' ? ok(r) : ok); onSaved();
    } catch (x) { if (x.unauthorized) return onSignOut(); setMsg(`⚠ ${x.message}`); } finally { setBusy(false); }
  }
  const guide = (st) => <PageGuide name="Restock settings" help={RESTOCK_SETTINGS_HELP} tour={restockSettingsTour} helpKey={restockSettingsHelpKey(st)} />;
  if (!s) return (
    <>
      <div className="card muted" data-testid="rs-set-wait">{msg ? <>{msg} The settings were not loaded. <button type="button" className="btn sm" onClick={read}>↻ Try again</button></> : 'Loading…'}</div>
      {guide({ loaded: false, error: !!msg })}
    </>
  );
  const same = String(s.settings.minSold) === f.minSold.trim() && String(s.settings.lowDays) === f.lowDays.trim() && String(s.settings.windowDays) === f.windowDays;
  const hasChat = !!s.chatId;
  return (
    <>
    <div className="card" data-testid="rs-set">
      <h3 className="xl-h">What counts as a restock</h3>
      <p className="muted sm">Changing a number works the list out again straight away.</p>
      <div className="rs-settings" data-guide="rs-numbers">
        <label className="rs-field"><span>Sales window</span>
          <select className="input" value={f.windowDays} onChange={(e) => setF({ ...f, windowDays: e.target.value })} aria-label="Sales window in days">
            {WINDOW_CHOICES.map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </label>
        <label className="rs-field"><span>Sells well = at least this many pairs sold in the window</span>
          <input className="input" inputMode="numeric" value={f.minSold} onChange={(e) => setF({ ...f, minSold: e.target.value })} aria-label="Pairs sold to count as a good seller" />
        </label>
        <label className="rs-field"><span>Running low = fewer than this many days of stock left</span>
          <input className="input" inputMode="numeric" value={f.lowDays} onChange={(e) => setF({ ...f, lowDays: e.target.value })} aria-label="Days of stock that count as running low" />
        </label>
        <button type="button" className="btn primary" disabled={busy || same} onClick={() => go({ minSold: Number(f.minSold), lowDays: Number(f.lowDays), windowDays: Number(f.windowDays) }, 'Saved. The list is being worked out again.')}>Save</button>
      </div>

      <h3 className="xl-h xl-h-next">Telegram group for restock alerts</h3>
      <p className="muted sm">A fast seller posts here the moment it sells out or drops under the running-low line (stock is checked every 30 minutes). A shoe already covered by pairs here or on the way is left out. Every night at 11:00 PM EST the stock is checked again and the Fast sellers Excel report posts, with the shoes alerted that day and what was restocked since the report before.</p>
      <ol className="muted sm xl-steps" data-guide="rs-tg-steps">
        <li>Make the Telegram group and add the Stickballman12 bot to it. Make the bot an <b>admin</b> with “Pin messages”, so it can pin its intro message.</li>
        <li>Paste the group’s chat id below. It is a number that starts with <b>-100</b>, e.g. -1001234567890.</li>
        <li>Save. The bot posts a message saying what the group is for, and pins it. Changed the numbers above later? Press “Send and pin the intro again”.</li>
        <li>Press Send a test — the message should appear in the group.</li>
      </ol>
      {!s.chatId && <p className="warn-text sm" data-testid="rs-no-chat">No group is saved, so nothing is being posted.</p>}
      <div className="xl-search" data-guide="rs-tg">
        <input className="input" value={chat} onChange={(e) => setChat(e.target.value)} placeholder="-1001234567890" aria-label="Telegram chat id" />
        <button type="button" className="btn primary" disabled={busy || chat.trim() === (s.chatId || '')} onClick={() => go({ chatId: chat.trim() }, (r) => (!chat.trim() ? 'Chat removed — nothing will be posted.' : !r.intro ? 'Saved.' : r.intro.note ? `Saved. ${r.intro.note}` : 'Saved. The intro message was sent to the group and pinned.'))}>Save</button>
        <button type="button" className="btn" disabled={busy || !hasChat} onClick={() => go({ test: true }, 'Test sent — check the group.')}>Send a test</button>
        <button type="button" className="btn" disabled={busy || !hasChat} onClick={() => go({ sendNow: true }, (r) => `Sent today’s list (${r.shoes} shoe${r.shoes === 1 ? '' : 's'}) — check the group.`)}>Send the list now</button>
        <button type="button" className="btn" disabled={busy || !hasChat} onClick={() => go({ sendReport: true }, (r) => `Sent the Excel report (${r.shoes} fast seller${r.shoes === 1 ? '' : 's'}) — check the group.`)}>Send the Excel report now</button>
        <button type="button" className="btn" disabled={busy || !hasChat} onClick={() => go({ intro: true }, (r) => r.note || 'The intro message was sent to the group and pinned.')}>Send and pin the intro again</button>
      </div>
      {msg && <p className="muted sm" role="status" data-testid="rs-set-msg">{msg}</p>}
    </div>
    {guide({ loaded: true, error: msg.startsWith('⚠'), unsaved: !same, noChat: !hasChat })}
    </>
  );
}
