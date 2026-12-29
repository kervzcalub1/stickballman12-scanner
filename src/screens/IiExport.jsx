// II Export — every pair we hold, as a CSV in Intelligent Inventory's own layout
// (docs/context/ii-export.md).
//
// For the Dec 30–31, 2026 recount: listings come down, the warehouse is counted, and the
// stores go back up by bulk upload to II instead of pair by pair. The owner wants to try
// the upload with II first, so the list can be cut any way: a page of 100, 200, any number,
// only the ticked lines, or everything.
//
// Read-only. Downloading a file changes nothing in the app.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive, useInboundSites } from '../hooks.js';
import { isAdminRole } from '../lib/constants.js';
import { IiEntry } from './IiEntry.jsx';
import { inboundSiteLabel } from '../lib/inboundSites.js';
import { estDate, estTime } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { II_EXPORT_HELP, iiExportHelpKey, iiExportTour } from '../lib/help/iiExport.js';
import {
  isShoeSize,
  II_HEADER, II_WEIGHT, II_WEIGHT_UNIT, II_TAGS, DEFAULT_MARKUP, DEFAULT_PAGE_SIZE, PAGE_SIZES, SIZE_FORMATS, ROW_MODES, COST_SOURCE_LABEL, PRICE_BASIS_LABEL,
  parseMarkup, parsePageSize, iiLines, iiCsv, pageOf, lineProblems,
} from '../lib/iiExport.js';

const money = (n) => (n == null ? '—' : `$${Number(n).toFixed(2)}`);
const SHOWS = [['all', 'Everything'], ['noprice', 'No price'], ['nocost', 'No cost'], ['other', 'Missing a name, brand, size or style code'], ['notshoe', 'Left out: not a shoe size']];
const shows = (l, show) => {
  const p = lineProblems(l);
  if (show === 'noprice') return p.includes('no price');
  if (show === 'nocost') return p.includes('no cost');
  if (show === 'other') return p.some((x) => !['no price', 'no cost'].includes(x));
  return true;                       // (the 'notshoe' view is a different list altogether — see `lines` below)
};

// Where a row's pairs are: their warehouse locations by name, then the shelf of any pair
// that has no location on record (stock from before locations were recorded).
const linePlaces = (l) => [...(l.sites || []).map(inboundSiteLabel), ...(l.shelvesOnly || (l.sites?.length ? [] : l.locations) || [])];

// The page: "Enter in II by hand" (IiEntry.jsx - the PH team and admins) and, for admins, the CSV
// file below (`?tab=csv`). II's bulk upload does not fill its meta fields, so the relist after
// the recount is typed in by hand; the file is kept for what II can still take from it.
export function IiExport(props) {
  const [tab, setTab] = useQueryParam('tab', 'entry');
  const admin = isAdminRole(props.user?.role);
  const csv = admin && tab === 'csv';
  const tabs = admin ? (
    <div className="seg iie-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={!csv} className={`seg-btn${csv ? '' : ' on'}`} onClick={() => setTab('entry')}>Enter in II by hand</button>
      <button type="button" role="tab" aria-selected={csv} className={`seg-btn${csv ? ' on' : ''}`} onClick={() => setTab('csv')}>CSV file</button>
    </div>
  ) : null;
  return csv ? <IiExportCsv {...props} tabs={tabs} /> : <IiEntry {...props} tabs={tabs} />;
}

function IiExportCsv({ onHome, onSignOut, tabs = null }) {
  useInboundSites();   // the saved location names
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useQueryParam('q', '');
  const [sizeRaw, setSizeRaw] = useQueryParam('per', String(DEFAULT_PAGE_SIZE));
  const [pageRaw, setPageRaw] = useQueryParam('page', '1');
  const [markupRaw, setMarkupRaw] = useQueryParam('markup', String(DEFAULT_MARKUP));
  const [sizeFormat, setSizeFormat] = useQueryParam('size', 'ours');
  const [mode, setMode] = useQueryParam('rows', 'combined');
  const [show, setShow] = useQueryParam('show', 'all');
  const [picked, setPicked] = useState(() => new Set());
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState('');
  // Prices worked out by the pricing rule for pairs with no Global Indicator on file:
  // "STYLE|size" -> { value, basis } (value null = the rule has no price for it either). Held on
  // this page only — nothing is written to the pairs — and kept for the browser session, so a
  // refresh does not ask Alias for 800 sizes again.
  const [rule, setRule] = useState(() => { try { return new Map(JSON.parse(sessionStorage.getItem('iix_rule_prices') || '[]')); } catch { return new Map(); } });
  const [pricing, setPricing] = useState(null);       // { done, total } while it runs
  const stop = useRef(false);

  async function load() {
    setError('');
    try { setData(await api.iiExport()); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The list follows the inventory (a pair sold, received or re-priced anywhere). It is the whole
  // warehouse in one read, so it re-reads at most every 15 seconds, and not while a file is being built.
  useLive(['items', 'batches'], load, { mount: false, minGap: 15_000, paused: !!busy });

  const markup = parseMarkup(markupRaw);
  const per = parsePageSize(sizeRaw);
  const fmt = SIZE_FORMATS.some(([k]) => k === sizeFormat) ? sizeFormat : 'ours';
  const rowMode = ROW_MODES.some(([k]) => k === mode) ? mode : 'combined';

  // Every line, with the settings above applied — then split: what the file is FOR (shoes), and
  // what is left out of it because its size is not a shoe size (a hoodie in "M", socks in "6-12").
  const ruleKey = (r) => `${String(r.sku || '').split(/[/,|]/)[0].trim().replace(/\s+/g, '-').replace(/^-+|-+$/g, '').toUpperCase()}|${String(r.size ?? '').trim()}`;
  const withRule = (rows) => rows.map((r) => {
    if (r.global_indicator != null && Number(r.global_indicator) > 0) return r;
    const hit = rule.get(ruleKey(r));
    return hit?.value > 0 ? { ...r, rule_price: hit.value, rule_basis: hit.basis } : r;
  });
  const build = (d) => (d && markup != null ? iiLines(withRule(d.rows), { markup, sizeFormat: fmt, mode: rowMode }) : []);
  const every = useMemo(() => build(data), [data, markup, fmt, rowMode, rule]); // eslint-disable-line react-hooks/exhaustive-deps
  // Style code + size of every SHOE pair with no Global Indicator on file that the rule has not
  // answered for yet — as the calls to make: at most 40 sizes of a style code in one entry.
  const unpricedOf = (rows, known) => {
    const m = new Map();
    for (const r of rows || []) {
      if (r.global_indicator != null && Number(r.global_indicator) > 0) continue;
      if (!isShoeSize(r.size, { gender: r.gender, name: r.name })) continue;       // not in any file: nothing to price
      const k = ruleKey(r); const at = k.indexOf('|'); const sku = k.slice(0, at); const size = k.slice(at + 1);
      if (!sku || !size || known.has(k)) continue;
      if (!m.has(sku)) m.set(sku, new Set());
      m.get(sku).add(size);
    }
    const out = [];
    for (const [sku, sizes] of m) { const all = [...sizes]; for (let i = 0; i < all.length; i += 40) out.push({ sku, sizes: all.slice(i, i + 40) }); }
    return out;
  };
  const unpriced = useMemo(() => unpricedOf(data?.rows, rule), [data, rule]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ask the pricing rule, ten style codes at a time, until every one has an answer or Stop is pressed.
  async function priceByRule() {
    if (pricing || !unpriced.length) return;
    stop.current = false;
    const todo = unpriced; let done = 0; const got = new Map(rule);
    setPricing({ done: 0, total: todo.length }); setError('');
    try {
      for (let i = 0; i < todo.length && !stop.current; i += 10) {
        const part = todo.slice(i, i + 10);
        const r = await api.iiExportPrice(part);
        if (!r.configured) { setError('Alias pricing is not set up on this server, so the pricing rule cannot be asked.'); break; }
        for (const p of r.prices) got.set(`${p.sku}|${p.size}`, { value: p.value, basis: p.basis });
        done += part.length;
        setRule(new Map(got)); setPricing({ done, total: todo.length });
        // Only real prices are kept for the session. "The rule has no price" is remembered for this visit
        // only (so the run can finish), and asked again after a refresh: the market may have one by then.
        try { sessionStorage.setItem('iix_rule_prices', JSON.stringify([...got].filter(([, v]) => v.value > 0))); } catch { /* a full store only costs the cache */ }
      }
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(`${e.message} ${done} of ${todo.length} style codes were priced; press the button again for the rest.`); }
    finally { setPricing(null); }
  }
  const all = useMemo(() => every.filter((l) => !l.notShoe), [every]);
  const leftOut = useMemo(() => every.filter((l) => l.notShoe), [every]);
  const matches = (l) => {
    const t = q.trim().toUpperCase();
    return !t || [l.name, l.styleId, l.brand, l.ourSize, l.size, ...l.locations, ...(l.sites || []).map(inboundSiteLabel), ...l.vins].some((v) => String(v || '').toUpperCase().includes(t));
  };
  const viewing = show === 'notshoe';                 // looking at what is left out: nothing here can be downloaded
  const listed = (ls, lo) => (viewing ? lo : ls.filter((l) => shows(l, show))).filter(matches);
  const lines = useMemo(() => listed(all, leftOut), [all, leftOut, q, show]); // eslint-disable-line react-hooks/exhaustive-deps
  const { page, pages, rows } = pageOf(lines, pageRaw, per || DEFAULT_PAGE_SIZE);
  const count = (f) => all.filter(f).length;
  const pairs = (ls) => ls.reduce((n, l) => n + l.quantity, 0);
  // What is ticked is PAIRS (their ids), not rows: whatever the search box says now, and whatever a
  // refresh does to a combined row in the meantime. A row shows as ticked while every pair on it is;
  // "selected" is the ticked pairs, cut into rows the way the settings say.
  const isPicked = (l) => l.ids.every((id) => picked.has(id));
  const pickedLines = useMemo(() => (data && markup != null && picked.size
    ? build({ rows: data.rows.filter((r) => picked.has(r.id)) }).filter((l) => !l.notShoe) : []),
  [data, markup, fmt, rowMode, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const pageAllPicked = rows.length > 0 && rows.every(isPicked);
  // A file that cannot be trusted to be what it says is not offered: the list was cut short, or
  // the page size on screen is not the one typed.
  // No file while pairs are waiting for the pricing rule: they would go up at $0 only because nobody
  // asked. (Once asked, a size the rule has no price for goes up at 0 and is counted as such.)
  const waiting = unpriced.length > 0;
  const blocked = markup == null || viewing || !!busy || !!pricing || waiting;

  const toggle = (l) => setPicked((s) => {
    const n = new Set(s); const on = l.ids.every((id) => n.has(id));
    for (const id of l.ids) { if (on) n.delete(id); else n.add(id); }
    return n;
  });
  const togglePage = () => setPicked((s) => {
    const n = new Set(s);
    for (const l of rows) for (const id of l.ids) { if (pageAllPicked) n.delete(id); else n.add(id); }
    return n;
  });

  // The list is read again at the moment of the download, so a pair sold (or received) since this
  // page was opened is not in (or is in) the file. The rows asked for are found again BY KEY in
  // the fresh list; any that are no longer ours to sell are left out, and that is said.
  async function download(which) {
    const want = which === 'picked' ? pickedLines : which === 'page' ? rows : lines;
    if (!want.length || blocked || ((which === 'page' || which === 'chunks') && per == null)) return;
    setBusy(which); setError(''); setDone('');
    try {
      const fresh = await api.iiExport();
      setData(fresh);
      // A pair received since the page was read may have no Global Indicator: it is priced first, like the rest.
      if (unpricedOf(fresh.rows, rule).length) { setError('Pairs with no Global Indicator have come in since this list was read. Press “Price them by the rule”, then download.'); return; }
      // "Everything listed" is everything that matches NOW. A page or a selection is the PAIRS that
      // were on those rows (by pair, not by row: a combined row is found again whatever its first pair
      // is now, and never grows by a pair that arrived since) — the ones still ours to sell.
      const ids = which === 'picked' ? new Set(picked) : new Set(want.flatMap((l) => l.ids));
      const set = which === 'all' || which === 'chunks'
        ? listed(build(fresh).filter((l) => !l.notShoe), [])
        : build({ rows: fresh.rows.filter((r) => ids.has(r.id)) }).filter((l) => !l.notShoe);
      // How many of the pairs ASKED FOR are not in the file. For a selection that is every ticked pair,
      // including one that left stock before this click (the list on screen no longer shows it).
      const gone = which === 'all' || which === 'chunks' ? 0 : ids.size - pairs(set);
      if (!set.length) { setError('None of those pairs is still in stock to sell, so no file was made.'); return; }
      const at = Date.now();
      const save = (rowsOf, name) => {
        const url = URL.createObjectURL(new Blob([iiCsv(rowsOf)], { type: 'text/csv;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url; a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      };
      if (which === 'chunks') {
        // EVERY page, cut from this ONE reading: file 1 is rows 1–N, file 2 the next N … Each row is in
        // exactly one file, whatever sells while the files are being uploaded one by one.
        const n = Math.ceil(set.length / per);
        for (let i = 0; i < n; i += 1) {
          save(set.slice(i * per, (i + 1) * per), `ii-upload-${estDate(at)}-${estTime(at).replace(/[^0-9APM]/g, '')}-part-${String(i + 1).padStart(2, '0')}-of-${String(n).padStart(2, '0')}.csv`);
          await new Promise((r) => setTimeout(r, 350));          // browsers drop downloads fired in one burst
        }
        setDone(`Downloaded ${n} file${n === 1 ? '' : 's'} — ${set.length} rows (${pairs(set)} pairs), ${per} a file — all cut from the inventory as it was at ${estTime(at)} EST. Upload them in order; each row is in exactly one of them. Nothing in the app changed.`);
        return;
      }
      const tag = which === 'page' ? `page-${page}-of-${pages}` : which === 'picked' ? 'selected' : 'all';
      save(set, `ii-upload-${estDate(at)}-${tag}-${set.length}-rows.csv`);
      setDone(`Downloaded ${set.length} row${set.length === 1 ? '' : 's'} (${pairs(set)} pair${pairs(set) === 1 ? '' : 's'}) at ${estTime(at)} EST, from the inventory as it was at that moment.`
        + (gone > 0 ? ` ${gone} pair${gone === 1 ? ' was' : 's were'} left out: no longer in stock to sell.` : '')
        + ' Nothing in the app changed.');
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message || 'Could not build the file.'); }
    finally { setBusy(''); }
  }

  const setPage = (p) => { setPageRaw(String(Math.min(Math.max(1, p), pages))); };
  const preview = rows.length ? iiCsv(rows.slice(0, 3)).replace(/^﻿/, '').trimEnd() : II_HEADER;

  return (
    <div className="app iix-page">
      <TopBar title="II Export" onHome={onHome} onSignOut={onSignOut} />
      {tabs}
      <div className="card">
        <p className="muted sm">
          Every pair we hold that can be sold, as a file in <b>Intelligent Inventory’s</b> own layout, for a bulk upload.
          Shoes only. Sold, shipped, missing, held, no-box, pre-sold, waitlisted and GOAT-only pairs are left out; in-store buys are in. Downloading changes nothing here.
        </p>
        {error && <div className="error mt" data-testid="iix-error">{error} <button type="button" className="btn xs" onClick={load}>Try again</button></div>}

        <div className="iix-settings">
          <label className="iix-field"><span className="field-label">Markup on the Global Indicator (%)</span>
            <input className="input" inputMode="decimal" value={markupRaw} onChange={(e) => setMarkupRaw(e.target.value)} aria-invalid={markup == null} />
          </label>
          <label className="iix-field"><span className="field-label">Size is written</span>
            <select className="input" value={fmt} onChange={(e) => setSizeFormat(e.target.value)}>
              {SIZE_FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="iix-field"><span className="field-label">Rows</span>
            <select className="input" value={rowMode} onChange={(e) => { setMode(e.target.value); setPageRaw('1'); }}>
              {ROW_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className="iix-field"><span className="field-label">Rows on a page</span>
            <input className="input" inputMode="numeric" list="iix-sizes" value={sizeRaw} aria-invalid={per == null}
              onChange={(e) => { setSizeRaw(e.target.value); setPageRaw('1'); }} />
            <datalist id="iix-sizes">{PAGE_SIZES.map((n) => <option key={n} value={n} />)}</datalist>
          </label>
        </div>
        {markup == null && <div className="error mt" data-testid="iix-markup-bad">The markup must be a number from 0 to 200, like 12 or 12.5.</div>}
        {per == null && <div className="error mt" data-testid="iix-per-bad">Rows on a page must be a whole number, 1 or more. The list shows 1,000 until it is, and “this page” cannot be downloaded.</div>}

        {data && markup != null && (
          <p className="iix-counts" role="status">
            <b>{pairs(all)}</b> pairs · <b>{all.length}</b> rows
            {' · '}<button type="button" className="iix-link" onClick={() => { setShow('noprice'); setPageRaw('1'); }}><b>{count((l) => !(l.unitPrice > 0))}</b> with no price (goes up as 0)</button>
            {' · '}<b>{count((l) => l.priceBasis && l.priceBasis !== 'gi')}</b> priced by the pricing rule
            {' · '}<button type="button" className="iix-link" onClick={() => { setShow('nocost'); setPageRaw('1'); }}><b>{count((l) => l.costSource === 'none')}</b> with no cost (goes up as 0)</button>
            {leftOut.length > 0 && <>{' · '}<button type="button" className="iix-link" onClick={() => { setShow('notshoe'); setPageRaw('1'); }}><b>{pairs(leftOut)}</b> left out: not a shoe size</button></>}
            {data.at ? <span className="muted"> · read {estDate(data.at)} {estTime(data.at)} EST</span> : null}
            {' '}<button type="button" className="btn xs ghost" disabled={!!busy} onClick={load}>Read again</button>
          </p>
        )}

        {data && (unpriced.length > 0 || pricing) && (
          <div className="iix-rule">
            <span>
              <b>{unpriced.length}</b> style code{unpriced.length === 1 ? '' : 's'} have pairs with <b>no Global Indicator on file</b>.
              The pricing rule can price them: Global Indicator consigned → with you → lowest ask → last sold → highest offer.
            </span>
            {pricing
              ? <><span role="status">Pricing… {pricing.done} of {pricing.total}</span> <button type="button" className="btn sm ghost" onClick={() => { stop.current = true; }}>Stop</button></>
              : <button type="button" className="btn sm primary" disabled={!!busy} onClick={priceByRule}>Price them by the rule</button>}
          </div>
        )}
        <div className="iix-filters">
          <input className="input iix-search" value={q} onChange={(e) => { setQ(e.target.value); setPageRaw('1'); }}
            placeholder="Shoe, style code, brand, size, location, shelf or VIN" aria-label="Search" />
          <select className="input" value={show} aria-label="Show" onChange={(e) => { setShow(e.target.value); setPageRaw('1'); }}>
            {SHOWS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>

        <div className="iix-actions">
          <button type="button" className="btn" disabled={!pickedLines.length || blocked} onClick={() => download('picked')}>{busy === 'picked' ? 'Building…' : `⬇ CSV — selected (${pickedLines.length})`}</button>
          <button type="button" className="btn" disabled={!rows.length || blocked || per == null} onClick={() => download('page')}>{busy === 'page' ? 'Building…' : `⬇ CSV — this page (${viewing ? 0 : rows.length})`}</button>
          <button type="button" className="btn" disabled={!lines.length || blocked} onClick={() => download('all')}>{busy === 'all' ? 'Building…' : `⬇ CSV — ${q.trim() || show !== 'all' ? 'everything listed' : 'everything'} (${viewing ? 0 : lines.length})`}</button>
          <button type="button" className="btn primary" disabled={!lines.length || blocked || per == null} onClick={() => download('chunks')}
            title="Every page, cut from one reading of the inventory, so each row is in exactly one file">
            {busy === 'chunks' ? 'Building…' : `⬇ Every page as its own file (${per ? Math.ceil(lines.length / per) : 0} files)`}</button>
          {picked.size > 0 && <button type="button" className="btn ghost" onClick={() => setPicked(new Set())}>Clear the selection</button>}
        </div>
        {waiting && !pricing && <p className="muted sm mt" data-testid="iix-wait"><b>No file can be downloaded yet:</b> pairs with no Global Indicator have to be priced by the rule first (the button above).</p>}
        <p className="muted sm mt">Uploading in parts? Use <b>Every page as its own file</b>: the pages are cut from one reading, so a pair that sells while you upload cannot push a row from one page into another. “This page” reads the inventory again each time.</p>
        {done && <div className="ok mt" role="status" data-testid="iix-done">{done}</div>}
        {viewing && <p className="muted sm mt" data-testid="iix-leftout">These pairs are <b>not in any file</b>: the size on them is not a shoe size (clothing, socks, or a size typed wrong). Fix the size in Inventory and it joins the list.</p>}

        <details className="iix-preview">
          <summary>What the file looks like (the heading and the first rows of this page)</summary>
          <pre>{preview}</pre>
          <p className="muted sm">In the file, the Product Name is the shoe’s name followed by its style code in brackets. Weight is {II_WEIGHT} and Weight Unit is {II_WEIGHT_UNIT} on every row. Description is the store’s welcome text and Tags is {II_TAGS} on every row; Intelligent Inventory puts the style code where the file says {'{STYLE_ID}'} and {'{STYLE_TAG}'}. Product ID is left empty. Category is Footwear and Condition is New on every row.</p>
        </details>
      </div>

      <div className="card" data-guide="iix-list">
        {/* With a markup that is not a number no row is built: the list used to say "No pairs to upload." (page-guide QA, 2026-12-28). */}
        {!data ? <p className="muted" data-testid="iix-loading">{error ? 'Not loaded.' : 'Loading every pair…'}</p> : markup == null ? (
          <p className="muted" data-testid="iix-empty">The list is not shown while the markup is not a number. Fix the markup above.</p>
        ) : !lines.length ? (
          <p className="muted" data-testid="iix-empty">{every.length ? 'Nothing matches.' : 'No pairs to upload.'}</p>
        ) : (
          <>
            <div className="iix-pager">
              <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
              <span>Page <b>{page}</b> of {pages} · rows {(page - 1) * (per || DEFAULT_PAGE_SIZE) + 1}–{(page - 1) * (per || DEFAULT_PAGE_SIZE) + rows.length} of {lines.length}</span>
              <button type="button" className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
            </div>
            <div className="bc-scroll">
              <table className="table iix-table">
                <thead><tr>
                  <th><input type="checkbox" checked={pageAllPicked} disabled={viewing} onChange={togglePage} aria-label="Select every row on this page" /></th>
                  <th>Product name</th><th>Brand</th><th>Style ID</th><th>Size</th><th>Qty</th>
                  <th>Global Indicator</th><th>Unit price</th><th>Acquisition cost</th><th>Acquired</th><th>Location</th>
                </tr></thead>
                <tbody>
                  {rows.map((l) => (
                    <tr key={l.key} className={isPicked(l) ? 'picked' : ''}>
                      <td><input type="checkbox" checked={isPicked(l)} disabled={viewing} onChange={() => toggle(l)} aria-label={`Select ${l.name || l.styleId} size ${l.ourSize}`} /></td>
                      <td>{l.name || <span className="iix-bad">no name</span>}<div className="muted xs">{l.quantity === 1 ? l.vins[0] : `${l.quantity} pairs`}</div>
                        {l.notShoe && <div className="iix-bad xs">Left out: “{l.ourSize}” is not a shoe size</div>}</td>
                      <td>{l.brand || <span className="iix-bad">not in the name</span>}</td>
                      <td>{l.styleId || <span className="iix-bad">none</span>}</td>
                      <td>{l.size || <span className="iix-bad">none</span>}{l.size !== l.ourSize && l.ourSize ? <div className="muted xs">ours: {l.ourSize}</div> : null}</td>
                      <td>{l.quantity}</td>
                      <td>{l.gi == null ? <span className="iix-bad">none</span> : money(l.gi)}</td>
                      <td>{l.unitPrice > 0 ? `$${l.unitPrice}` : <span className="iix-bad">0</span>}{PRICE_BASIS_LABEL[l.priceBasis] ? <div className="muted xs">rule: {PRICE_BASIS_LABEL[l.priceBasis]}</div> : null}</td>
                      <td>{l.costSource === 'none' ? <span className="iix-bad">0</span> : money(l.cost)}
                        {COST_SOURCE_LABEL[l.costSource] && l.costSource !== 'none' ? <div className="muted xs">{COST_SOURCE_LABEL[l.costSource]}</div> : null}
                        {l.costSource === 'some' ? <div className="muted xs">average of {l.costKnown} of {l.quantity} pairs</div> : l.costSource === 'all' && l.quantity > 1 ? <div className="muted xs">average of {l.quantity}</div> : null}</td>
                      <td>{l.acquiredAt ? estDate(l.acquiredAt) : '—'}</td>
                      <td>{linePlaces(l).length ? linePlaces(l).join(', ') : <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="II Export" help={II_EXPORT_HELP} tour={iiExportTour}
        helpKey={iiExportHelpKey({ hasData: !!data, error: !!error, pricing: !!pricing, markupBad: markup == null, perBad: per == null, every: every.length,
          waiting, viewing, lines: lines.length, done: !!done, picked: picked.size })} />
    </div>
  );
}
