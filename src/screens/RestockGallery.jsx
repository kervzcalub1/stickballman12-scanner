// Low Stock gallery — the Restock list as photo cards (docs/context/restock.md → "Low Stock
// gallery for suppliers").
//
// A supplier looks for a shoe in a store by its PICTURE: a style code alone is hard to match on
// a shelf. So the low and sold-out good sellers are drawn as cards — photo, name, style code,
// status, the sizes to look for — the most sold first, in the window they choose (30 days
// unless they pick another). Read-only: nothing here changes stock, a listing or an order.
//
// `RestockGalleryBody` is the list itself (the supplier's page and the Gallery tab of the
// staff Restock page draw the same one); `RestockGallery` is the supplier's page around it.
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar } from '../components/common.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive } from '../hooks.js';
import { PH_DATETIME } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { RESTOCK_GALLERY_HELP, RESTOCK_GALLERY_SUPPLIER_HELP, restockGalleryHelpKey, restockGalleryTour, restockGallerySupplierTour } from '../lib/help/restock.js';
import { GALLERY_WINDOWS, GALLERY_DEFAULT, GALLERY_LABEL, galleryDays, galleryMatch } from '../lib/restockGallery.js';

const STATES = [['', 'All'], ['sold_out', GALLERY_LABEL.sold_out], ['low', GALLERY_LABEL.low], ['sizes_out', GALLERY_LABEL.sizes_out]];
const READ_WAIT_MS = (typeof window !== 'undefined' && Number(window.__LSG_READ_WAIT_MS)) || 5 * 60_000;   // the window value is a test seam
const when = (v) => { const d = new Date(v); return !v || Number.isNaN(d.getTime()) ? '' : `${PH_DATETIME.format(d)} EST`; };

export function RestockGalleryBody() {
  const [daysParam, setDaysParam] = useQueryParam('days', String(GALLERY_DEFAULT));
  const [state, setState] = useQueryParam('show', '');
  const [q, setQ] = useQueryParam('q', '');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState(null);
  // A photo link that no longer loads is drawn as "No photo", not as a broken picture.
  const [broken, setBroken] = useState({});
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState('');
  const days = galleryDays(daysParam);
  const asked = useRef(0);

  const load = async () => {
    const mine = ++asked.current;
    try {
      const r = await api.restockGallery(days);
      if (mine !== asked.current) return;
      setData(r); setError('');
      // A saved copy newer than the one we asked for is what "reading" was waiting on.
      setReading((was) => (was && r.salesAt && r.salesAt !== was ? false : was));
    } catch (e) { if (mine === asked.current) setError(e.message || 'Could not load the low stock list.'); }
  };
  useEffect(() => { load(); }, [days]);   // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['restock_rows', 'restock_sold_windows', 'app_settings'], load, { mount: false, minGap: 4000 });
  useEffect(() => {
    if (!zoom) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  const readAgain = async () => {
    setReading(data?.salesAt || 'first'); setReadNote('');
    try { await api.restockGalleryRefresh(); } catch (e) { setReading(false); setError(e.message || 'The sales could not be read again.'); }
  };
  // The read happens on the server and leaves no word when it fails (Shopify cut it short, or
  // could not be read): the button must not say "Reading…" for ever. A read takes about two
  // minutes; after READ_WAIT_MS with no newer saved sales the button is given back, with a line
  // that says so.
  useEffect(() => {
    if (!reading) return undefined;
    const t = setTimeout(() => { setReading(false); setReadNote('No newer sales were saved in the last five minutes, so the read may not have finished. The list below is the last saved one. Press “Read the sales again” to try once more.'); }, READ_WAIT_MS);
    return () => clearTimeout(t);
  }, [reading]);

  const windows = data?.windows || [];
  const shown = (data?.cards || []).filter((c) => (!state || c.state === state) && galleryMatch(c, q));
  const n = data?.counts || {};
  const countOf = (k) => (k ? n[k] || 0 : n.all || 0);
  // The window on screen is the one the server answered with — it differs from the one asked
  // for only when that one has no saved numbers yet.
  const onScreen = data?.days ?? days;

  return (
    <>
      <div className="card lsg-head">
        <p className="muted sm lsg-rule">
          We need these shoes: they sell well and are low or sold out in our store. The best seller is first. Tap a photo to make it larger.
        </p>
        <div className="lsg-row">
          <span className="lsg-label" id="lsg-days">Sort by sales in the last</span>
          <div className="seg lsg-days" data-guide="lsg-days" role="group" aria-labelledby="lsg-days">
            {GALLERY_WINDOWS.map((w) => {
              const ready = !data || windows.includes(w);
              return (
                <button key={w} type="button" className={`seg-btn${onScreen === w ? ' on' : ''}`} aria-pressed={onScreen === w} disabled={!ready}
                  title={ready ? '' : `The sales of the last ${w} days are not saved yet.`}
                  onClick={() => setDaysParam(String(w))} data-testid={`lsg-days-${w}`}>
                  {w} days
                </button>
              );
            })}
          </div>
        </div>
        {data && data.days !== data.asked && (
          <p className="muted sm lsg-note" data-testid="lsg-fallback">
            The sales of the last {data.asked} days are not saved yet, so this list is sorted by the last {data.days} days.
            {data.canRefresh ? ' Press “Read the sales again” to save them.' : ' They are read a few times a day.'}
          </p>
        )}
        <div className="lsg-row">
          <div className="seg lsg-states" role="group" aria-label="Filter the shoes by stock status">
            {STATES.map(([k, label]) => (
              <button key={k || 'all'} type="button" className={`seg-btn${state === k ? ' on' : ''}`} aria-pressed={state === k} onClick={() => setState(k)}>
                {label}<span className="seg-n">{countOf(k)}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="lsg-row">
          <input className="input lsg-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by the shoe’s name or style code" aria-label="Search by the shoe’s name or style code" />
          {q && <button type="button" className="btn" onClick={() => setQ('')}>Clear</button>}
        </div>
        {data?.canRefresh && (
          <div className="lsg-row">
            <button type="button" className="btn" disabled={!!reading} onClick={readAgain} data-testid="lsg-refresh">
              {reading ? 'Reading the sales… about two minutes' : 'Read the sales again'}
            </button>
            <span className="muted sm">Only staff see this button.</span>
          </div>
        )}
        {readNote && !reading && <p className="warn-text sm lsg-note" data-testid="lsg-read-note">{readNote}</p>}
      </div>

      {error && <p className="error" data-testid="lsg-error">{error}</p>}
      {!data && error && <p className="muted" data-testid="lsg-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={load}>↻ Try again</button></p>}
      {!data && !error && <p className="muted" data-testid="lsg-loading">Loading…</p>}
      {data && !shown.length && (
        <div className="card muted" data-testid="lsg-empty">
          {q ? `No low stock shoe matches “${q}”. Check the name or the style code and search again.`
            : state ? 'No shoe is in this group right now. Tap “All” to see the whole list.'
              : !data.at ? (data.canRefresh ? 'The low stock list has not been worked out yet. Open the “Restock list” tab and press Refresh.' : 'The shoe list is not ready yet. Please message your Stickballman12 contact.')
                : 'No good seller is low or sold out right now.'}
        </div>
      )}
      {data && shown.length > 0 && (
        <>
          <p className="muted sm lsg-count" data-testid="lsg-count">{shown.length === 1 ? '1 shoe' : `${shown.length} shoes`}{shown.length !== (n.all || 0) ? ` of ${n.all}` : ''}, the most sold in the last {onScreen} days first.</p>
          <ul className="lsg-grid" data-testid="lsg-grid">
            {shown.map((c) => (
              <li key={c.style} className={`lsg-card lsg-${c.state}`} data-testid="lsg-card" data-style={c.style}>
                <button type="button" className="lsg-photo" onClick={() => c.image && !broken[c.image] && setZoom(c)} disabled={!c.image || !!broken[c.image]}
                  aria-label={c.image && !broken[c.image] ? `See the photo of ${c.name || c.style} larger` : `No photo for ${c.name || c.style}`}>
                  {c.image && !broken[c.image]
                    ? <img src={c.image} alt="" loading="lazy" onError={() => setBroken((b) => ({ ...b, [c.image]: true }))} />
                    : <span className="lsg-nophoto">No photo</span>}
                  <span className="lsg-rank">#{c.rank}</span>
                </button>
                <div className="lsg-body">
                  <span className={`lsg-state lsg-state-${c.state}`}>{c.label}</span>
                  <span className="lsg-name">{c.name || 'Name not on file'}</span>
                  <span className="lsg-sku" data-testid="lsg-sku">{c.style}</span>
                  {c.sizes.length > 0 && (
                    <span className="lsg-sizes"><span className="muted">Sizes we need:</span> {c.sizes.join(', ')}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {data && (
        <p className="muted sm lsg-updated" data-testid="lsg-updated">
          {data.at ? `The list was updated ${when(data.at)}.` : 'The list has not been worked out yet.'}
          {data.salesSaved && data.salesAt ? ` The sales of the last ${onScreen} days were read ${when(data.salesAt)}.` : ''}
        </p>
      )}

      {zoom && (
        <div className="lsg-zoom" role="dialog" aria-modal="true" aria-label={`Photo of ${zoom.name || zoom.style}`} onClick={() => setZoom(null)} data-testid="lsg-zoom">
          <div className="lsg-zoom-box" onClick={(e) => e.stopPropagation()}>
            <img src={zoom.image} alt={zoom.name || zoom.style} />
            <div className="lsg-zoom-text">
              <b>{zoom.name || 'Name not on file'}</b>
              <span className="lsg-sku">{zoom.style}</span>
              {zoom.sizes.length > 0 && <span>Sizes we need: {zoom.sizes.join(', ')}</span>}
            </div>
            <button type="button" className="btn primary" onClick={() => setZoom(null)} autoFocus>Close</button>
          </div>
        </div>
      )}
      {/* The "?" guide (docs/context/page-guide.md). The large photo is a dialog: it closes the guide. */}
      {/* Staff only once the server has said so (`canRefresh`): until then, and for a supplier, the supplier-safe texts. */}
      <PageGuide name="Low Stock" help={data?.canRefresh ? RESTOCK_GALLERY_HELP : RESTOCK_GALLERY_SUPPLIER_HELP} tour={data?.canRefresh ? restockGalleryTour : restockGallerySupplierTour} closeSignal={zoom ? 1 : 0}
        helpKey={restockGalleryHelpKey({ loaded: !!data, error: !!error, staff: !!data?.canRefresh, reading: !!reading, readNote: !!readNote,
          fallback: !!data && data.days !== data.asked, q: !!q.trim(), state: !!state, worked: !!data?.at, shown: shown.length })} />
    </>
  );
}

/** The supplier's page. */
export function RestockGallery({ onHome, onSignOut }) {
  return (
    <div className="app">
      <TopBar title="Low Stock" onHome={onHome} onSignOut={onSignOut} />
      <RestockGalleryBody />
    </div>
  );
}
