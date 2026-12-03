// II Export — every pair we hold, as a CSV in Intelligent Inventory's own layout
// (docs/context/ii-export.md).
//
// For the Dec 30–31, 2026 recount: listings come down, the warehouse is counted, and the
// stores go back up by bulk upload to II instead of pair by pair. The owner wants to try
// the upload with II first, so the list can be cut any way: a page of 100, 200, any number,
// only the ticked lines, or everything.
//
// Read-only. Downloading a file changes nothing in the app.
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { estDate, estTime } from '../lib/format.js';
import {
  II_HEADER, DEFAULT_MARKUP, PAGE_SIZES, SIZE_FORMATS, ROW_MODES, COST_SOURCE_LABEL,
  parseMarkup, parsePageSize, iiLines, iiCsv, pageOf, lineProblems,
} from '../lib/iiExport.js';

const money = (n) => (n == null ? '—' : `$${Number(n).toFixed(2)}`);
const SHOWS = [['all', 'Everything'], ['noprice', 'No price'], ['nocost', 'No cost'], ['other', 'Missing a name, brand, size or style code']];
const shows = (l, show) => {
  const p = lineProblems(l);
  if (show === 'noprice') return p.includes('no price');
  if (show === 'nocost') return p.includes('no cost');
  if (show === 'other') return p.some((x) => !['no price', 'no cost'].includes(x));
  return true;
};

export function IiExport({ onHome, onSignOut }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useQueryParam('q', '');
  const [sizeRaw, setSizeRaw] = useQueryParam('per', '100');
  const [pageRaw, setPageRaw] = useQueryParam('page', '1');
  const [markupRaw, setMarkupRaw] = useQueryParam('markup', String(DEFAULT_MARKUP));
  const [sizeFormat, setSizeFormat] = useQueryParam('size', 'ii');
  const [mode, setMode] = useQueryParam('rows', 'pair');
  const [show, setShow] = useQueryParam('show', 'all');
  const [picked, setPicked] = useState(() => new Set());
  const [done, setDone] = useState('');

  async function load() {
    setError('');
    try { setData(await api.iiExport()); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const markup = parseMarkup(markupRaw);
  const per = parsePageSize(sizeRaw);
  const fmt = SIZE_FORMATS.some(([k]) => k === sizeFormat) ? sizeFormat : 'ii';
  const rowMode = ROW_MODES.some(([k]) => k === mode) ? mode : 'pair';

  // Every line that would be uploaded, with the settings above applied.
  const all = useMemo(() => (data && markup != null ? iiLines(data.rows, { markup, sizeFormat: fmt, mode: rowMode }) : []),
    [data, markup, fmt, rowMode]);
  const lines = useMemo(() => {
    const t = q.trim().toUpperCase();
    return all.filter((l) => shows(l, show) && (!t
      || [l.name, l.styleId, l.brand, l.ourSize, l.size, l.location, ...l.vins].some((v) => String(v || '').toUpperCase().includes(t))));
  }, [all, q, show]);
  const { page, pages, rows } = pageOf(lines, pageRaw, per || 100);
  const count = (f) => all.filter(f).length;
  const pairs = (ls) => ls.reduce((n, l) => n + l.quantity, 0);
  const pickedLines = lines.filter((l) => picked.has(l.key));
  const pageAllPicked = rows.length > 0 && rows.every((l) => picked.has(l.key));

  // A different cut of the list is a different set of lines: what was ticked no longer means the same thing.
  useEffect(() => { setPicked(new Set()); }, [rowMode, fmt, markupRaw]);

  const toggle = (key) => setPicked((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const togglePage = () => setPicked((s) => {
    const n = new Set(s);
    for (const l of rows) { if (pageAllPicked) n.delete(l.key); else n.add(l.key); }
    return n;
  });

  function download(which) {
    const set = which === 'picked' ? pickedLines : which === 'page' ? rows : lines;
    if (!set.length || markup == null) return;
    const at = Date.now();
    const blob = new Blob([iiCsv(set)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const tag = which === 'page' ? `page-${page}-of-${pages}` : which === 'picked' ? 'selected' : 'all';
    a.href = url; a.download = `ii-upload-${estDate(at)}-${tag}-${set.length}-rows.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setDone(`Downloaded ${set.length} row${set.length === 1 ? '' : 's'} (${pairs(set)} pair${pairs(set) === 1 ? '' : 's'}) at ${estTime(at)} EST. Nothing in the app changed.`);
  }

  const setPage = (p) => { setPageRaw(String(Math.min(Math.max(1, p), pages))); };
  const preview = rows.length ? iiCsv(rows.slice(0, 3)).replace(/^﻿/, '').trimEnd() : II_HEADER;

  return (
    <div className="app iix-page">
      <TopBar title="II Export" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">
          Every pair we hold that can be sold, as a file in <b>Intelligent Inventory’s</b> own layout, for a bulk upload.
          Sold, shipped, missing, held, no-box, pre-sold and waitlisted pairs are left out. Downloading changes nothing here.
        </p>
        {error && <div className="error mt">{error} <button type="button" className="btn xs" onClick={load}>Try again</button></div>}
        {data?.capped && <div className="error mt">More pairs than this page can load at once. The list below is cut short: tell an admin before uploading.</div>}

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
        {markup == null && <div className="error mt">The markup must be a number from 0 to 200, like 12 or 12.5.</div>}
        {per == null && <div className="error mt">Rows on a page must be a whole number from 10 to 5000. Showing 100 until it is.</div>}

        {data && markup != null && (
          <p className="iix-counts" role="status">
            <b>{pairs(all)}</b> pairs · <b>{all.length}</b> rows
            {' · '}<button type="button" className="iix-link" onClick={() => { setShow('noprice'); setPageRaw('1'); }}><b>{count((l) => !(l.unitPrice > 0))}</b> with no price (goes up as 0)</button>
            {' · '}<button type="button" className="iix-link" onClick={() => { setShow('nocost'); setPageRaw('1'); }}><b>{count((l) => l.costSource === 'none')}</b> with no cost (goes up as 0)</button>
            {' · '}<b>{count((l) => l.costSource === 'upc' || l.costSource === 'size')}</b> with a cost taken from the same shoe
            {data.at ? <span className="muted"> · read {estDate(data.at)} {estTime(data.at)} EST</span> : null}
          </p>
        )}

        <div className="iix-filters">
          <input className="input iix-search" value={q} onChange={(e) => { setQ(e.target.value); setPageRaw('1'); }}
            placeholder="Shoe, style code, brand, size, shelf or VIN" aria-label="Search" />
          <select className="input" value={show} aria-label="Show" onChange={(e) => { setShow(e.target.value); setPageRaw('1'); }}>
            {SHOWS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>

        <div className="iix-actions">
          <button type="button" className="btn primary" disabled={!pickedLines.length} onClick={() => download('picked')}>⬇ CSV — selected ({pickedLines.length})</button>
          <button type="button" className="btn" disabled={!rows.length} onClick={() => download('page')}>⬇ CSV — this page ({rows.length})</button>
          <button type="button" className="btn" disabled={!lines.length} onClick={() => download('all')}>⬇ CSV — {q.trim() || show !== 'all' ? 'everything listed' : 'everything'} ({lines.length})</button>
          {picked.size > 0 && <button type="button" className="btn ghost" onClick={() => setPicked(new Set())}>Clear the selection</button>}
        </div>
        {done && <div className="ok mt" role="status">{done}</div>}

        <details className="iix-preview">
          <summary>What the file looks like (the heading and the first rows of this page)</summary>
          <pre>{preview}</pre>
          <p className="muted sm">Product ID and Description are left empty. Category is Footwear and Condition is New on every row.</p>
        </details>
      </div>

      <div className="card">
        {!data ? <p className="muted">{error ? 'Not loaded.' : 'Loading every pair…'}</p> : !lines.length ? (
          <p className="muted">{all.length ? 'Nothing matches.' : 'No pairs to upload.'}</p>
        ) : (
          <>
            <div className="iix-pager">
              <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
              <span>Page <b>{page}</b> of {pages} · rows {(page - 1) * (per || 100) + 1}–{(page - 1) * (per || 100) + rows.length} of {lines.length}</span>
              <button type="button" className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
            </div>
            <div className="bc-scroll">
              <table className="table iix-table">
                <thead><tr>
                  <th><input type="checkbox" checked={pageAllPicked} onChange={togglePage} aria-label="Select every row on this page" /></th>
                  <th>Product name</th><th>Brand</th><th>Style ID</th><th>Size</th><th>Qty</th>
                  <th>Global Indicator</th><th>Unit price</th><th>Acquisition cost</th><th>Acquired</th><th>Shelf</th>
                </tr></thead>
                <tbody>
                  {rows.map((l) => (
                    <tr key={l.key} className={picked.has(l.key) ? 'picked' : ''}>
                      <td><input type="checkbox" checked={picked.has(l.key)} onChange={() => toggle(l.key)} aria-label={`Select ${l.name || l.styleId} size ${l.ourSize}`} /></td>
                      <td>{l.name || <span className="iix-bad">no name</span>}<div className="muted xs">{l.quantity === 1 ? l.vins[0] : `${l.quantity} pairs`}</div></td>
                      <td>{l.brand || <span className="iix-bad">not in the name</span>}</td>
                      <td>{l.styleId || <span className="iix-bad">none</span>}</td>
                      <td>{l.size || <span className="iix-bad">none</span>}{l.size !== l.ourSize && l.ourSize ? <div className="muted xs">ours: {l.ourSize}</div> : null}</td>
                      <td>{l.quantity}</td>
                      <td>{l.gi == null ? <span className="iix-bad">none</span> : money(l.gi)}</td>
                      <td>{l.unitPrice > 0 ? `$${l.unitPrice}` : <span className="iix-bad">0</span>}</td>
                      <td>{l.costSource === 'none' ? <span className="iix-bad">0</span> : money(l.cost)}{COST_SOURCE_LABEL[l.costSource] && l.costSource !== 'none' ? <div className="muted xs">{COST_SOURCE_LABEL[l.costSource]}</div> : null}</td>
                      <td>{l.acquiredAt ? estDate(l.acquiredAt) : '—'}</td>
                      <td>{l.location || <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
