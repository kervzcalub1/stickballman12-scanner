// Locate Shoe (docs/context/locations.md) — "which location is this pair at?"
//
// Since shelving was retired (2026-12-18) a pair is kept by LOCATION, one of the saved warehouse
// places (Receiving's "Inbounding from", the Recount's "Counting at", Move Shoe's "Moving to").
// This page answers two questions:
//   1. Search a shoe (scan a sticker, or type a style code / name) → where each pair is.
//   2. Open a location → the pairs there. Plus "Unknown location": pairs we hold with nothing
//      on record saying where they are, so someone can go and find them.
// No shelves, areas, rows or bays here any more — the record of those is docs/archive/shelving/.
import React, { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { api } from '../api.js';
import { useLive, useInboundSites } from '../hooks.js';
import { TopBar, StatusPill, ShoeThumb, PhotoLightbox, IntakeChip } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { itemSiteKey, itemSiteLabel, locationUnknown, siteColour, UNKNOWN_LOCATION } from '../lib/inboundSites.js';
import { useQueryParam } from '../lib/urlstate.js';
import { isVinCode, isRollVin } from '../lib/codes.js';
import { stickerScanMessage } from '../lib/stickerState.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { LOCATE_HELP, locateHelpKey, locateTour } from '../lib/help/locateShoe.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
const PAGE = 100;
const UNKNOWN = '__unknown';
const UNMATCHED = '__none';

export function LocateShoe({ onHome, onSignOut }) {
  const siteList = useInboundSites();
  const [q, setQ] = useQueryParam('q');
  const [at, setAt] = useQueryParam('at');        // '' | a saved key | '__unknown' | '__none'
  const [input, setInput] = useState(q || '');
  const [counts, setCounts] = useState(null);     // { sites:[{key,label,total}], unknown:{total}, unmatched:{total} }
  const [results, setResults] = useState(null);   // search rows | null
  const [capped, setCapped] = useState(0);        // > 0 = the search stopped at this many pairs (more match)
  const [list, setList] = useState(null);         // { items, total } for the open location
  const [filter, setFilter] = useState('');
  const [narrowed, setNarrowed] = useState('');   // the text the open list was last narrowed by
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');          // a search that failed
  const [searching, setSearching] = useState(false);
  const [stickerNote, setStickerNote] = useState(''); // a scanned sticker with no pair: what the sticker is
  const [countsError, setCountsError] = useState('');
  const [listError, setListError] = useState('');
  const searchSeq = useRef(0);   // only the LATEST search may write
  const [showCam, setShowCam] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  const [open, setOpen] = useState(() => new Set());
  const atRef = useRef(at); atRef.current = at;
  const filterRef = useRef(filter); filterRef.current = filter;
  const listSeq = useRef(0);   // only the LATEST list request may write (an older, slower one must not)

  // `--chip` colours a location chip (as Inventory does), `--site` the tile's edge and pin.
  const chip = (k) => { const c = siteColour(k, siteList); return c ? { '--chip': c, '--site': c } : undefined; };
  const nameOf = (k) => (k === UNKNOWN ? UNKNOWN_LOCATION : k === UNMATCHED ? 'Not matched to a saved location'
    : (counts?.sites || []).find((x) => x.key === k)?.label || siteList.find((x) => x.key === k)?.label || k);

  async function loadCounts() {
    try { const d = await api.locationList({ counts: 1 }); setCounts(d); setCountsError(''); }
    catch (e) { if (e.unauthorized) return onSignOut(); setCountsError(e.message || 'No answer from the server.'); }
  }
  async function loadList(key = atRef.current, { more = false } = {}) {
    if (!key) { setList(null); return; }
    setBusy(true); setListError('');
    const seq = ++listSeq.current;
    try {
      const offset = more ? (list?.items.length || 0) : 0;
      const d = await api.locationSiteItems(key, { limit: PAGE, offset, q: filterRef.current.trim() });
      if (seq !== listSeq.current || atRef.current !== key) return;   // a newer request, or another location, since
      setNarrowed(filterRef.current.trim());
      setList((cur) => (more && cur ? { items: [...cur.items, ...d.items], total: d.total } : { items: d.items, total: d.total }));
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      if (seq === listSeq.current && atRef.current === key) setListError(e.message || 'No answer from the server.');
    }
    finally { if (seq === listSeq.current) setBusy(false); }
  }
  async function runSearch(term) {
    const t = String(term || '').trim();
    setQ(t); setInput(t);
    const seq = ++searchSeq.current;
    setError(''); setStickerNote('');
    if (!t) { setResults(null); setSearching(false); return; }
    setSearching(true);
    try {
      const d = await api.itemsQuery({ q: t });
      if (seq !== searchSeq.current) return;   // a newer search was started since
      const found = d.rows || [];
      setResults(found); setCapped(d.capped ? Number(d.limit) || found.length : 0); setOpen(new Set());
      // A scanned sticker that finds no pair: say what the sticker is, and keep a record
      // (a failed scan must say what to do, and leave a row - docs/context/scan-failures.md).
      if (!found.length && isVinCode(t.toUpperCase())) {
        const code = t.toUpperCase();
        let note = `No pair wears the sticker ${code}. If the sticker is on a pair in your hand, set the pair aside and tell a lead.`;
        let why = 'not_found';
        if (isRollVin(code)) {
          try { const info = await api.checkVin(code); note = stickerScanMessage(code, info, note); why = info?.state || info?.status || 'not_found'; } catch { /* keep the plain sentence */ }
        }
        if (seq === searchSeq.current) setStickerNote(note);
        api.scanFailure({ code, reason: 'not_found', detail: `${note} (${why})`, screen: 'locate-shoe' });
      }
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      if (seq === searchSeq.current) { setResults(null); setError(`The search for “${t}” did not work (${e.message || 'no answer from the server'}). Press Locate to try again.`); }
    }
    finally { if (seq === searchSeq.current) setSearching(false); }
  }
  useEffect(() => { loadCounts(); if (q.trim()) runSearch(q); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFilter(''); filterRef.current = ''; setNarrowed(''); setList(null); setListError(''); if (at) loadList(at); }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  // Live: the counts follow at once. An OPEN list is re-read only while it is on its first page
  // and not narrowed - a refresh under someone reading page 3 of a narrowed list would lose their place.
  const listRef = useRef(list); listRef.current = list;
  useLive(['items', 'inbound_sites', 'shoe_moves'], () => {
    loadCounts();
    if (atRef.current && !filterRef.current.trim() && (listRef.current?.items.length || 0) <= PAGE) loadList(atRef.current);
  }, { mount: false, every: 60_000, minGap: 4000 });

  const tiles = [
    ...((counts?.sites) || siteList.map((x) => ({ key: x.key, label: x.label, total: null }))),
  ];
  const unknownN = counts?.unknown?.total ?? null;
  const unmatchedN = counts?.unmatched?.total || 0;

  // Search results, one block per shoe (by style code), shoes by name, sizes in order.
  const groups = results ? Object.values(results.reduce((acc, it) => {
    const key = it.sku || it.name || '(unknown)';
    (acc[key] ||= { key, sample: it, units: [] }).units.push(it);
    return acc;
  }, {})).sort((a, b) => (a.sample.name || '').localeCompare(b.sample.name || '')) : [];
  groups.forEach((g) => g.units.sort((a, b) => (parseFloat(a.size) || 0) - (parseFloat(b.size) || 0)));
  const whereWords = (units) => {
    const n = new Map();
    for (const u of units) {
      const w = itemSiteLabel(u) || (locationUnknown(u) ? UNKNOWN_LOCATION : null);
      if (w) n.set(w, (n.get(w) || 0) + 1);
    }
    return [...n].sort((a, b) => b[1] - a[1]).map(([w, c]) => `${w} ${c}`).join(' · ');
  };
  const Where = ({ it }) => (itemSiteLabel(it)
    ? <span className="loc-chip sm loc-chip--site" style={chip(itemSiteKey(it))} data-testid="locate-site"><Icon name="pin" /> {itemSiteLabel(it)}</span>
    : locationUnknown(it) ? <span className="loc-chip sm loc-chip--unknown" data-testid="locate-site">{UNKNOWN_LOCATION}</span>
      : <span className="muted sm">not on hand</span>);

  return (
    <div className="app">
      <TopBar title="Locate Shoe" onHome={onHome} onSignOut={onSignOut} />

      <div className="card">
        <form className="searchrow" data-guide="locate-search" onSubmit={(e) => { e.preventDefault(); runSearch(input); }}>
          <input autoCapitalize="characters" autoCorrect="off" aria-label="Find a shoe" data-testid="locate-input"
            placeholder="Find a shoe" value={input} onChange={(e) => setInput(e.target.value)} />
          <button className="btn primary">Locate</button>
          <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)} title="Scan with camera" aria-label="Scan with camera"><Icon name="camera" /></button>
          {results !== null && <button type="button" className="btn ghost" onClick={() => runSearch('')}>Clear</button>}
        </form>
        {showCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            <CameraScanner mode="vin" onDetected={(c) => { setShowCam(false); runSearch(c); }} onClose={() => setShowCam(false)} />
          </Suspense>
        )}
        {error && <div className="error mt" data-testid="locate-error">{error}</div>}
        {searching && <p className="muted sm mt" data-testid="locate-searching">Searching for “{q}”…{results !== null ? ' The pairs below are from the search before.' : ''}</p>}
        {results === null && !searching && <p className="muted sm mt">Scan a sticker, or type a style code or part of the name, to see where each pair is.</p>}

        {results !== null && (
          <div className="mt loc-results" data-testid="locate-results">
            {!results.length ? (stickerNote
              ? <div className="notice" data-testid="locate-sticker-note">{stickerNote}</div>
              : <p className="muted" data-testid="locate-none">No pair matches “{q}”. Check the spelling, or type the style code.</p>) : (
              <>
                {capped
                  ? <div className="notice" data-testid="locate-capped">Showing the first <b>{capped.toLocaleString()}</b> pairs. More match “{q}”: type more of the name, or the style code, to see them all.</div>
                  : <p className="muted sm">{results.length.toLocaleString()} pair{results.length === 1 ? '' : 's'} match “{q}”.</p>}
                {groups.map((g) => {
                  // One shoe found → open; several → each a tappable summary.
                  const collapsible = groups.length > 1;
                  const isOpen = !collapsible || open.has(g.key);
                  // Old stock / in-store pairs are flagged on the HEADER too: a collapsed group
                  // would otherwise hide the chip while someone scans the list.
                  const oddKind = ['existing', 'instore'].find((k) => g.units.some((u) => u.kind === k));
                  const oddCount = oddKind ? g.units.filter((u) => u.kind === oddKind).length : 0;
                  const info = (
                    <div className="loc-group-info">
                      <span className="loc-group-name">{g.sample.name || '—'}{oddKind && <IntakeChip kind={oddKind} mixed={oddCount < g.units.length} />}</span>
                      <span className="loc-group-meta">{g.sample.sku || '—'} · {g.units.length} pair{g.units.length === 1 ? '' : 's'}{whereWords(g.units) ? <> · <b>{whereWords(g.units)}</b></> : null}</span>
                    </div>
                  );
                  return (
                    <div className={`loc-sku-group ${isOpen ? 'open' : ''}`} key={g.key}>
                      <div className="loc-group-head">
                        <ShoeThumb url={g.sample.photo_url} size={46} onOpen={() => g.sample.photo_url && setLightbox([g.sample.photo_url])} />
                        {collapsible ? (
                          <button type="button" className="loc-group-toggle" aria-expanded={isOpen}
                            onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}>
                            {info}<span className="loc-caret">{isOpen ? '▾' : '▸'}</span>
                          </button>
                        ) : info}
                      </div>
                      {isOpen && (
                        <div className="loc-group-rows">
                          {g.units.map((u) => (
                            <div className="loc-unit-row" key={u.vin}>
                              <span className="loc-unit-left"><span className="loc-unit-vin vin">{u.vin}</span><IntakeChip kind={u.kind} /></span>
                              <span className="loc-unit-size">{u.size && <span className="loc-size-chip">US {u.size}</span>}</span>
                              <span className="loc-unit-status"><StatusPill status={u.status} /></span>
                              <span className="loc-unit-loc"><Where it={u} /></span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        )}
      </div>

      {results === null && !at && (
        <div className="card" data-testid="locate-tiles">
          <h3 className="rows-title">Where the pairs are</h3>
          {countsError && !counts && (
            <p className="error" data-testid="locate-counts-error">
              The number of pairs at each location could not be loaded ({countsError}). You can still open a location or search.{' '}
              <button type="button" className="btn ghost sm" onClick={loadCounts}>Try again</button>
            </p>
          )}
          <div className="loc-tiles">
            {tiles.map((t) => (
              <div className="loc-tile ls-tile" key={t.key} style={chip(t.key)} data-kind="site" data-site={t.key}>
                <button type="button" className="loc-tile-body" onClick={() => setAt(t.key)}>
                  <span className="loc-tile-icon ls-pin"><Icon name="pin" /></span>
                  <span className="loc-tile-name">{t.label}</span>
                  <span className="loc-tile-sub" data-testid="loc-tile-count">{t.total == null ? (countsError ? '—' : '…') : `${t.total.toLocaleString()} pair${t.total === 1 ? '' : 's'}`}</span>
                </button>
              </div>
            ))}
            <div className="loc-tile ls-tile ls-tile--unknown" data-kind="unknown" data-site={UNKNOWN}>
              <button type="button" className="loc-tile-body" onClick={() => setAt(UNKNOWN)}>
                <span className="loc-tile-icon">?</span>
                <span className="loc-tile-name">{UNKNOWN_LOCATION}</span>
                <span className="loc-tile-sub" data-testid="loc-tile-count">{unknownN == null ? (countsError ? '—' : '…') : `${unknownN.toLocaleString()} pair${unknownN === 1 ? '' : 's'}`}</span>
                <span className="loc-tile-sub">no location on record yet</span>
              </button>
            </div>
            {unmatchedN > 0 && (
              <div className="loc-tile ls-tile ls-tile--unknown" data-kind="unmatched" data-site={UNMATCHED}>
                <button type="button" className="loc-tile-body" onClick={() => setAt(UNMATCHED)}>
                  <span className="loc-tile-icon">?</span>
                  <span className="loc-tile-name">{nameOf(UNMATCHED)}</span>
                  <span className="loc-tile-sub">{unmatchedN.toLocaleString()} pair{unmatchedN === 1 ? '' : 's'}</span>
                </button>
              </div>
            )}
          </div>
          <p className="muted sm mt"><b>{UNKNOWN_LOCATION}</b> = pairs we hold with nothing on record saying where they are. It is not a place: to find one, search the shoe above. A pair gets its location when it is received, counted at the Recount, or moved with Move Shoe.</p>
        </div>
      )}

      {results === null && at && (
        <div className="card" data-testid="locate-list">
          <div className="ls-head">
            <button type="button" className="btn ghost sm" onClick={() => setAt('')}>← All locations</button>
            <span className={`loc-chip ${at === UNKNOWN || at === UNMATCHED ? 'loc-chip--unknown' : 'loc-chip--site'}`} style={chip(at)}>{at !== UNKNOWN && at !== UNMATCHED && <Icon name="pin" />} {nameOf(at)}</span>
            <b data-testid="locate-total">{list ? `${list.total.toLocaleString()} pair${list.total === 1 ? '' : 's'}` : listError ? '' : '…'}</b>
            {list && narrowed && <span className="muted sm" data-testid="locate-narrowed">matching “{narrowed}”{(() => { const all = at === UNKNOWN ? unknownN : at === UNMATCHED ? unmatchedN : (counts?.sites || []).find((x) => x.key === at)?.total; return all != null ? ` · of ${all.toLocaleString()} here` : ''; })()}</span>}
          </div>
          <form className="searchrow mt" data-guide="locate-narrow" onSubmit={(e) => { e.preventDefault(); loadList(at); }}>
            <input aria-label="Narrow this list" placeholder="Narrow by sticker, style code or name" value={filter} onChange={(e) => setFilter(e.target.value)} data-testid="locate-filter" />
            {/* Never disabled: a disabled submit button stops Enter from submitting, and a scan gun ends on Enter. */}
            <button className="btn ghost">Narrow</button>
          </form>
          {listError && (
            <p className="error mt" data-testid="locate-list-error">
              {list ? 'The list could not be read again' : 'The pairs at this location could not be loaded'} ({listError}).{' '}
              <button type="button" className="btn ghost sm" onClick={() => loadList(at)}>Try again</button>{' '}
              <button type="button" className="btn ghost sm" onClick={() => setAt('')}>← All locations</button>
            </p>
          )}
          {!list ? (listError ? null : <p className="muted mt">Loading…</p>) : !list.items.length ? <p className="muted mt" data-testid="locate-list-empty">{narrowed ? `No pair here matches “${narrowed}”.` : 'No pairs are at this location.'}</p> : (
            <div className="loc-shelf-items ls-items mt">
              {list.items.map((it) => (
                <div className="loc-item" key={it.vin}>
                  <ShoeThumb url={it.photo_url} size={46} onOpen={() => it.photo_url && setLightbox([it.photo_url])} />
                  <div className="loc-item-main">
                    <div className="loc-item-top">
                      <span className="loc-item-name">{it.name || '—'}</span>
                      {it.size && <span className="loc-size-chip">US {it.size}</span>}
                      <IntakeChip kind={it.kind} />
                      <StatusPill status={it.status} />
                    </div>
                    <div className="loc-item-meta muted sm"><span className="vin">{it.vin}</span><span className="loc-item-dot">·</span><span>{it.sku || '—'}</span></div>
                  </div>
                </div>
              ))}
              {list.items.length < list.total && (
                <button type="button" className="btn ghost mt" disabled={busy} onClick={() => loadList(at, { more: true })} data-testid="locate-more">
                  {busy ? 'Loading…' : `Show more (${list.items.length.toLocaleString()} of ${list.total.toLocaleString()})`}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {lightbox && <PhotoLightbox photos={lightbox} onClose={() => setLightbox(null)} />}
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="Locate Shoe" help={LOCATE_HELP} tour={locateTour} closeSignal={lightbox ? 1 : 0}
        helpKey={locateHelpKey({ camera: showCam, searching, error: !!error, hasResults: results !== null, found: results ? results.length : 0,
          shoes: groups.length, capped: !!capped, stickerNote: !!stickerNote, at, hasList: !!list, listError: !!listError,
          listCount: list ? list.items.length : 0, narrowed: !!narrowed, countsError: !!countsError && !counts })} />
    </div>
  );
}
