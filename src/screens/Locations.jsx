// Locations — browse/manage shelf locations (warehouse + admin) as a drill-down
// tile view, like a desktop file manager. Each level (Location → Area → Row → Bay →
// Shelf) is a full-width grid of tiles that wraps to fit any screen (no columns,
// no horizontal scroll); clicking a tile drills in and pushes a real URL segment
// (/locations/manheim/warehouse-rows/a/a2/4), so refresh + browser Back work.
// THE TOP LEVEL IS THE SAVED LIST of warehouse locations (`inbound_sites`, the same list as
// "Inbounding from" on Receiving): a shelf belongs to one by `site_key`, a tile is named by
// the saved label, and a location with no shelves still has a tile (its pairs are listed
// under "Not on a shelf"). A site cannot be typed here any more. The final level (a shelf, or a whole-bay pod) shows the shoes stored
// there. Add / bulk-add, activate-deactivate and bulk label printing all still live
// here — plus **edit and delete at every level**: each tile has a pencil, which for a folder
// (site / area / row / bay) rewrites or removes every shelf underneath it, because those levels
// are the shelves' distinct warehouse/area/bay values rather than rows of their own. See
// EditGroupModal / DeleteGroupModal.
import React, { useEffect, useState, lazy, Suspense } from 'react';
import { api } from '../api.js';
import { useLive, useInboundSites } from '../hooks.js';
import { TopBar, StatusPill, ShelfLabelSheet, ShoeThumb, PhotoLightbox, Modal, IntakeChip } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { LOCATION_AREAS } from '../lib/constants.js';
import { itemSiteLabel } from '../lib/inboundSites.js';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { useQueryParam } from '../lib/urlstate.js';

// Lazy-loaded so the barcode library only downloads when the camera is opened.
const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

const NO_AREA = '(no area)';
// URL-safe slug of a name/label; unique within a level so it round-trips cleanly.
const slug = (s) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
const segsFromPath = () => window.location.pathname.replace(/^\/locations\/?/, '').split('/').map(decodeURIComponent).filter(Boolean).map((s) => s.toLowerCase());
const pathFromSegs = (segs) => '/locations' + segs.map((s) => `/${s}`).join('');

// Shelves whose `site_key` is not a saved location (none after the 2026-12-16 backfill) are
// shown under one clearly named tile instead of being hidden. '' is its key in the tree.
const UNMATCHED = '';
const UNMATCHED_NAME = 'Not matched to a location';
const UNMATCHED_SLUG = 'not-matched';
// The "Not on a shelf" list of a location. slug() only ever gives [a-z0-9-], so a segment
// that starts with "_" can never be an area's name.
const LOOSE_SEG = '_unshelved';
const LOOSE_PAGE = 100;
// A location's URL segment comes from its KEY (which never changes), so a rename on Receiving
// does not break a saved link. Links made before 2026-12-16 used the old site NAMES; those
// still resolve (and so does the slug of a location's current name).
const LEGACY_SITE_SLUGS = { 'manheim-main-shed': 'manheim', 'kready-s-farm': 'kreadys_farm' };
const siteSlug = (key) => (key === UNMATCHED ? UNMATCHED_SLUG : slug(key));
function findSite(sites, seg) {
  if (seg == null) return null;
  const all = [...sites.values()];
  return all.find((x) => siteSlug(x.key) === seg)
    || all.find((x) => slug(x.name) === seg)
    || (LEGACY_SITE_SLUGS[seg] != null ? sites.get(LEGACY_SITE_SLUGS[seg]) : null) || null;
}

// Small line-glyphs for the tiles, matching the app's Feather-style icon set.
function TileGlyph({ kind }) {
  const p = { width: 26, height: 26, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' };
  if (kind === 'site') return <svg {...p}><path d="M3 21V8l9-5 9 5v13" /><path d="M9 21v-6h6v6" /></svg>;
  if (kind === 'bay') return <svg {...p}><rect x="3" y="4" width="18" height="4" rx="1" /><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" /><path d="M10 12h4" /></svg>;
  if (kind === 'shelf') return <svg {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M3 14h18" /></svg>;
  return <svg {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>; // folder (area / row)
}

// Walk the tree by URL slugs → the resolved position + a breadcrumb trail.
function resolve(sites, segs) {
  const r = { level: 'sites', trail: [], base: [], site: null, S: null, area: null, A: null, grouped: false, row: null, R: null, bay: null, B: null, wholeBay: false, shelfId: null, shelfObj: null };
  const push = (label, s) => r.trail.push({ label, segs: [...s] });
  push('All locations', []);
  let i = 0; let acc = [];

  // `r.site` is the location's KEY ('' = not matched); its name is `r.S.name`.
  const S = findSite(sites, segs[i]);
  if (!S) { r.base = acc; return r; }
  r.site = S.key; r.S = S; acc = [siteSlug(S.key)]; i++; push(S.name, acc);

  // The pairs at this location that are on none of its shelves. A location with no shelves
  // at all (Up to Hill) opens straight on it: there is nothing else to show.
  if (segs[i] === LOOSE_SEG || !S.areas.size) {
    r.level = 'loose';
    if (S.areas.size) { acc = [...acc, LOOSE_SEG]; push('Not on a shelf', acc); }
    r.base = acc; return r;
  }

  const areaVals = [...r.S.areas.values()];
  const A = segs[i] != null ? areaVals.find((a) => slug(a.name) === segs[i]) : null;
  if (!A) { r.level = 'areas'; r.base = acc; return r; }
  r.area = A.key; r.A = A; r.grouped = !!A.grouped; acc = [...acc, slug(A.name)]; i++; push(A.name, acc);

  let bayVals;
  if (r.grouped) {
    const R = segs[i] != null ? [...A.rows.values()].find((x) => slug(x.name) === segs[i]) : null;
    if (!R) { r.level = 'rows'; r.base = acc; return r; }
    r.row = R.name; r.R = R; acc = [...acc, slug(R.name)]; i++; push(`Row ${R.name}`, acc);
    bayVals = R.bays;
  } else bayVals = [...A.bays.values()];

  const B = segs[i] != null ? bayVals.find((b) => slug(b.name) === segs[i]) : null;
  if (!B) { r.level = 'bays'; r.base = acc; return r; }
  r.bay = B.name; r.B = B; acc = [...acc, slug(B.name)]; i++; push(B.name, acc);

  // A whole-bay pod is a single location with no shelf → its tile holds the shoes.
  if (B.shelves.length === 1 && B.shelves[0].shelf == null) {
    r.level = 'shelf'; r.wholeBay = true; r.shelfId = B.shelves[0].id; r.shelfObj = B.shelves[0]; r.base = acc; return r;
  }
  const sh = segs[i] != null ? B.shelves.find((x) => String(x.shelf) === segs[i] || slug(x.label || x.code) === segs[i]) : null;
  if (!sh) { r.level = 'shelves'; r.base = acc; return r; }
  acc = [...acc, String(sh.shelf)]; push(sh.label || sh.code, acc);
  r.level = 'shelf'; r.shelfId = sh.id; r.shelfObj = sh; r.base = acc; return r;
}

export function Locations({ onHome, onSignOut }) {
  // The Show filter (?status=active|inactive) and the shoe search (?q=) survive a
  // refresh; the drill path is the pathname (/locations/site/area/…), as before.
  const [statusRaw, setStatusRaw] = useQueryParam('status');
  const active = statusRaw === 'active' ? 'true' : statusRaw === 'inactive' ? 'false' : '';
  const setActive = (v) => setStatusRaw(v === 'true' ? 'active' : v === 'false' ? 'inactive' : '');
  const [q, setQ] = useQueryParam('q');
  const [results, setResults] = useState(null);     // shoe-search hits | null (browse mode)
  const [searchedFor, setSearchedFor] = useState('');
  const [expandedSkus, setExpandedSkus] = useState(() => new Set()); // which result groups are open
  const toggleSku = (k) => setExpandedSkus((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const [showCam, setShowCam] = useState(false);
  const [camZoom, setCamZoom] = useState(1);
  const [locations, setLocations] = useState(null);
  const [siteInfo, setSiteInfo] = useState(null);   // { sites:[{ key, label, total, loose }], unmatched } from the server
  const savedSites = useInboundSites();             // the saved list, live: a rename shows at once
  const [loose, setLoose] = useState(null);         // { items, total } of the open "Not on a shelf" list | 'loading' | null
  const [looseBusy, setLooseBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pane, setPane] = useState(null);          // 'add' | 'bulk' | null
  const [sel, setSel] = useState(() => new Set());  // selected shelf ids (for printing)
  const [printLocs, setPrintLocs] = useState(null);
  const [siteAreas, setSiteAreas] = useState({});
  const [segs, setSegs] = useState(segsFromPath);   // current drill path (URL truth)
  const [resultsRef] = useAutoAnimate(); // search hits ease in
  const [tilesRef] = useAutoAnimate();   // tiles reflow as you drill in/out
  const [contents, setContents] = useState(null);   // shoes on the open shelf | 'loading' | null
  const [editShelf, setEditShelf] = useState(null); // the location row being edited | null
  const [editGroup, setEditGroup] = useState(null); // { kind, name, label, match, shelves } | null
  const [delShelf, setDelShelf] = useState(null);   // the location row queued for deletion | null
  const [delGroup, setDelGroup] = useState(null);   // { kind, name, label, match, shelves } queued for deletion | null
  const [delBusy, setDelBusy] = useState(false);
  const [pendingNav, setPendingNav] = useState(null); // location id to re-open once the list reloads
  const [busy, setBusy] = useState(false);
  const [lightbox, setLightbox] = useState(null); // urls[] to enlarge, or null

  // Tap a thumbnail → enlarge: the SKU's listing photos if any, else the catalog image.
  async function openThumb(it) {
    try {
      const { photos } = await api.photoList(it.sku);
      const urls = (photos || []).map((p) => p.url).filter(Boolean);
      setLightbox(urls.length ? urls : (it.photo_url ? [it.photo_url] : null));
    } catch { setLightbox(it.photo_url ? [it.photo_url] : null); }
  }

  // Navigate to a level: update state + push a real URL so Back/refresh work.
  const navigate = (newSegs, { replace = false } = {}) => {
    setSegs(newSegs); setEditShelf(null);
    const path = pathFromSegs(newSegs);
    // Keep the query (?q=, ?status=) — drilling is the same page, so its filters stay.
    if (window.location.pathname !== path) window.history[replace ? 'replaceState' : 'pushState'](null, '', path + window.location.search);
  };
  useEffect(() => {
    const onPop = () => setSegs(segsFromPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  async function load() {
    setError('');
    try {
      const { locations: l, sites: st, unmatched } = await api.locationList({ active, counts: 1 });
      setLocations(l);
      setSiteInfo(st ? { sites: st, unmatched: unmatched || { total: 0, loose: 0 } } : null);
      // Each location's own areas (by its key), suggested first in the Area pickers.
      setSiteAreas((prev) => {
        const next = { ...prev };
        for (const loc of l) {
          if (!loc.area) continue;
          const k = loc.site_key || UNMATCHED;
          const arr = next[k] ? [...next[k]] : [];
          if (!arr.includes(loc.area)) { arr.push(loc.area); next[k] = arr; }
        }
        return next;
      });
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
  }
  useEffect(() => { load(); }, [active]); // eslint-disable-line react-hooks/exhaustive-deps
  // Arrived with ?q= (a refresh mid-search, or a pasted link): run the search.
  useEffect(() => { if (q.trim()) runLocate(q); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Locate a shoe: search items by name / SKU / VIN → which shelf each is on.
  async function runLocate(query) {
    const term = query.trim();
    if (!term) { setResults(null); setSearchedFor(''); return; }
    setError('');
    try {
      const { rows } = await api.itemsQuery({ q: term });
      setResults(rows || []); setSearchedFor(term); setExpandedSkus(new Set());
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
  }
  // A camera scan (VIN CODE128 or UPC/EAN) → locate it. queryItems matches vin/upc.
  function routeScan(code) {
    const c = String(code || '').trim();
    setShowCam(false); setQ(c); runLocate(c);
  }

  const list = locations || [];

  // --- Build Location → Area → (Row) → Bay → Shelf tree (list arrives pre-sorted) --
  // The top level is the SAVED LIST, in the order of the dropdown on Receiving, named by the
  // saved label - so every location has a tile, with or without shelves, and no site that is
  // not in the list can appear. A shelf joins its location by `site_key`; one whose key is
  // not saved goes under the "Not matched to a location" tile (never hidden).
  //
  // A LOCATION tile's count is the server's: live pairs whose location is that place (last
  // counted at, else received at, else the location of the shelf they are on - `itemSiteKey`).
  // One pair is in exactly one location. Area / row / bay / shelf tiles below it count the
  // pairs on those shelves, as before; `loose` = the location's pairs on none of its shelves.
  const sites = new Map();
  const mkSite = (key, name, c) => ({ key, name, count: c ? c.total : null, loose: c?.loose || 0, shelfCount: 0, ids: [], areas: new Map() });
  const countOf = new Map((siteInfo?.sites || []).map((x) => [x.key, x]));
  for (const x of savedSites) sites.set(x.key, mkSite(x.key, x.label, countOf.get(x.key) || (siteInfo ? { total: 0, loose: 0 } : null)));
  // A place saved a moment ago that this tab's copy of the list does not have yet.
  for (const x of siteInfo?.sites || []) if (!sites.has(x.key)) sites.set(x.key, mkSite(x.key, x.label, x));
  const siteKeyOf = (l) => (l.site_key && sites.has(l.site_key) && l.site_key !== UNMATCHED ? l.site_key : UNMATCHED);
  const needUnmatched = () => { if (!sites.has(UNMATCHED)) sites.set(UNMATCHED, mkSite(UNMATCHED, UNMATCHED_NAME, siteInfo?.unmatched || null)); };
  if ((siteInfo?.unmatched?.total || 0) > 0) needUnmatched();
  for (const l of list) {
    const sk = siteKeyOf(l);
    if (sk === UNMATCHED) needUnmatched();
    const S = sites.get(sk); S.shelfCount += l.item_count || 0; S.ids.push(l.id);
    const ak = l.area || '';
    if (!S.areas.has(ak)) S.areas.set(ak, { key: ak, name: ak || NO_AREA, count: 0, ids: [], bays: new Map() });
    const A = S.areas.get(ak); A.count += l.item_count || 0; A.ids.push(l.id);
    if (!A.bays.has(l.bay)) A.bays.set(l.bay, { name: l.bay, count: 0, ids: [], shelves: [] });
    const B = A.bays.get(l.bay); B.count += l.item_count || 0; B.ids.push(l.id); B.shelves.push(l);
  }
  // Adaptive Row/aisle grouping, derived from the bay's leading letters (A1 → "A").
  const rowKeyOf = (bay) => { const m = String(bay).match(/^\s*([A-Za-z]+)/); return m ? m[1].toUpperCase() : String(bay); };
  for (const St of sites.values()) {
    for (const Ar of St.areas.values()) {
      const rows = new Map();
      for (const By of Ar.bays.values()) {
        const rk = rowKeyOf(By.name);
        if (!rows.has(rk)) rows.set(rk, { name: rk, count: 0, ids: [], bays: [] });
        const R = rows.get(rk); R.count += By.count; R.ids.push(...By.ids); R.bays.push(By);
      }
      Ar.rows = rows;
      Ar.grouped = rows.size >= 2 && rows.size < Ar.bays.size;
    }
  }

  // Until the server's counts are in (or from a server that does not send them), a location
  // shows the pairs on its shelves.
  for (const St of sites.values()) if (St.count == null) St.count = St.shelfCount;
  const siteOptions = [...sites.values()].filter((x) => x.key !== UNMATCHED).map((x) => ({ value: x.key, label: x.name }));
  const siteName = (key) => sites.get(key || UNMATCHED)?.name || UNMATCHED_NAME;

  const r = resolve(sites, segs);

  // Build the tile-view URL path for a shelf location row (mirrors resolve()).
  function segsForLocation(loc) {
    const S = sites.get(siteKeyOf(loc)); if (!S) return null;
    const A = S.areas.get(loc.area || ''); if (!A) return null;
    const out = [siteSlug(S.key)];
    out.push(slug(A.name));
    if (A.grouped) out.push(slug(rowKeyOf(loc.bay)));
    out.push(slug(loc.bay));
    if (loc.shelf != null) out.push(String(loc.shelf));
    return out;
  }
  // Jump from a search hit to the shelf it's on.
  function locateOnShelf(it) {
    const loc = it.location_code ? list.find((l) => l.code === it.location_code) : null;
    const target = loc && segsForLocation(loc);
    if (!target) return;
    setResults(null); setSearchedFor(''); setQ('');
    navigate(target);
  }

  // After a shelf moves, re-open it at its new address. Deferred to an effect so the
  // tree (and therefore segsForLocation) is rebuilt from the reloaded list first.
  useEffect(() => {
    if (pendingNav == null || !locations) return;
    const loc = list.find((l) => l.id === pendingNav);
    const target = loc && segsForLocation(loc);
    setPendingNav(null);
    if (target) navigate(target, { replace: true });
  }, [pendingNav, locations]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load the open shelf's contents when we land on a shelf.
  useEffect(() => {
    const id = r.shelfId;
    if (id == null) { setContents(null); return; }
    let cancelled = false;
    setContents('loading');
    api.locationItems(id)
      .then(({ items }) => { if (!cancelled) setContents(items || []); })
      .catch((err) => { if (err.unauthorized) return onSignOut(); if (!cancelled) { setContents([]); setError(err.message); } });
    return () => { cancelled = true; };
  }, [r.shelfId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The open "Not on a shelf" list: this location's pairs that are on none of its shelves.
  // A location can hold thousands, so it comes a page at a time.
  const looseKey = r.level === 'loose' ? r.site : null;
  const looseArg = (k) => (k === UNMATCHED ? '__none' : k);
  useEffect(() => {
    if (looseKey == null) { setLoose(null); return; }
    let cancelled = false;
    setLoose('loading');
    api.locationSiteItems(looseArg(looseKey), { limit: LOOSE_PAGE })
      .then(({ items, total }) => { if (!cancelled) setLoose({ items: items || [], total: total || 0 }); })
      .catch((err) => { if (err.unauthorized) return onSignOut(); if (!cancelled) { setLoose({ items: [], total: 0 }); setError(err.message); } });
    return () => { cancelled = true; };
  }, [looseKey]); // eslint-disable-line react-hooks/exhaustive-deps
  async function moreLoose() {
    if (looseKey == null || !loose || loose === 'loading') return;
    setLooseBusy(true);
    try {
      const { items, total } = await api.locationSiteItems(looseArg(looseKey), { limit: LOOSE_PAGE, offset: loose.items.length });
      setLoose((cur) => (cur && cur !== 'loading'
        ? { items: [...cur.items, ...(items || []).filter((x) => !cur.items.some((y) => y.vin === x.vin))], total: total || 0 } : cur));
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setLooseBusy(false); }
  }

  // LIVE (docs/context/live-updates.md) — shelf counts and the open shelf's shoes follow
  // put-away and sales on other devices. The tree, drill path, selection and search stay
  // exactly where they are; held while any edit, delete, add or print dialog is open.
  const locBusy = busy || delBusy || !!pane || !!printLocs || !!editShelf || !!editGroup || !!delShelf || !!delGroup || pendingNav != null;
  // `inbound_sites`: a location added or renamed on Receiving (the tile names themselves come
  // from useInboundSites, which re-reads on the same event).
  useLive(['locations', 'items', 'inbound_sites'], async () => {
    const { locations: l, sites: st, unmatched } = await api.locationList({ active, counts: 1 });
    setLocations((cur) => (JSON.stringify(cur) === JSON.stringify(l) ? cur : l));
    const next = st ? { sites: st, unmatched: unmatched || { total: 0, loose: 0 } } : null;
    setSiteInfo((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
  }, { mount: false, paused: locBusy || locations == null });
  useLive(['items', 'batches', 'product_photos'], async () => {
    if (looseKey == null || !loose || loose === 'loading' || loose.items.length > 500) return;
    const { items, total } = await api.locationSiteItems(looseArg(looseKey), { limit: Math.max(LOOSE_PAGE, loose.items.length) });
    const next = { items: items || [], total: total || 0 };
    setLoose((cur) => (!cur || cur === 'loading' || JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
  }, { mount: false, paused: locBusy || looseKey == null });
  useLive(['items', 'batches', 'product_photos'], async () => {
    const id = r.shelfId;
    if (id == null) return;
    const { items } = await api.locationItems(id);
    const next = items || [];
    setContents((cur) => (!Array.isArray(cur) || JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
  }, { mount: false, paused: locBusy || r.shelfId == null });

  // --- Print selection (checkboxes on any tile / folder rolls up its ids) -----
  const allSel = (ids) => ids.length > 0 && ids.every((id) => sel.has(id));
  const toggleIds = (ids) => setSel((s) => {
    const n = new Set(s); const on = ids.every((id) => n.has(id));
    ids.forEach((id) => (on ? n.delete(id) : n.add(id))); return n;
  });
  const openPrint = () => setPrintLocs(list.filter((l) => sel.has(l.id)));

  // --- Shelf mutations -------------------------------------------------------
  // A move can change the site/area/bay/shelf #, i.e. where the shelf lives in the
  // tree — and the URL path is derived from exactly those. Reload, then let the effect
  // above re-open the shelf at its new address so you're not dumped at a dead path.
  function onShelfSaved({ location, codeChanged, previousCode }) {
    setEditShelf(null); setError('');
    setLocations((ls) => (ls || []).map((x) => (x.id === location.id ? { ...x, ...location } : x)));
    setNotice(codeChanged
      ? `Moved to ${location.code} (was ${previousCode}) — the old shelf label no longer scans, so reprint it.`
      : `Saved ${location.label || location.code}.`);
    load().then(() => setPendingNav(location.id));
    if (codeChanged) setPrintLocs([location]);
  }
  // A folder rename rewrites every shelf under it. We're standing on the PARENT of the tile we
  // edited, so the current URL stays valid — just reload and, if any barcode moved, put the
  // affected labels straight on screen to reprint (they're the only thing that can't fix itself).
  function onGroupSaved(res) {
    setEditGroup(null); setError('');
    const moved = (res.changes || []).filter((c) => c.from !== c.to).length;
    setNotice(`Updated ${res.count} shelf location${res.count === 1 ? '' : 's'}.${moved
      ? ` ${moved} barcode${moved === 1 ? '' : 's'} changed — those labels no longer scan, so reprint them.`
      : ''}`);
    load();
    if (moved && res.locations?.length) setPrintLocs(res.locations);
  }
  // A folder delete removes every shelf beneath it. Like a rename, we're standing on the
  // PARENT of the tile, so the URL stays valid — just reload and say what went.
  function onGroupDeleted(res) {
    setDelGroup(null); setEditGroup(null); setError('');
    setSel(new Set()); // the print selection may have held ids that no longer exist
    load();
    setNotice(`Deleted ${res.count} shelf location${res.count === 1 ? '' : 's'}.${res.detached
      ? ` ${res.detached} closed unit${res.detached === 1 ? '' : 's'} kept the code as history.` : ''}`);
  }
  async function doDelete() {
    if (!delShelf) return;
    setDelBusy(true); setError('');
    // Only step back if we're STANDING on the shelf that's about to stop existing; deleting
    // from a tile's pencil means we're already on the parent level, where the URL stays valid.
    const onIt = r.level === 'shelf' && String(r.shelfId) === String(delShelf.id);
    const parent = r.trail[r.trail.length - 2]?.segs || [];
    try {
      const { location, detached } = await api.locationDelete(delShelf.id);
      setDelShelf(null); setEditShelf(null);
      if (onIt) navigate(parent);
      await load();
      setNotice(`Deleted ${location.label || location.code} (${location.code}).${detached ? ` ${detached} closed unit${detached === 1 ? '' : 's'} kept the code as history.` : ''}`);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setDelShelf(null); setError(err.message);
    } finally { setDelBusy(false); }
  }
  async function toggleActive() {
    setBusy(true); setError('');
    try {
      const { location } = await api.locationUpdate(r.shelfObj.id, { active: !r.shelfObj.active });
      setLocations((ls) => ls.map((x) => (x.id === location.id ? { ...x, ...location } : x)));
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBusy(false); }
  }

  // Tiles for the current level. Each folder tile carries the `match` that identifies its
  // node to `locations/rename-group` — the folders aren't rows in the DB, they're the distinct
  // warehouse/area/bay values on the shelves underneath, so "this tile" IS a query. `area: null`
  // is the real "(no area)" folder, which is why the empty key is normalised to null and not
  // left out (leaving it out would mean "any area").
  const bayVals = r.grouped ? (r.R ? r.R.bays : []) : (r.A ? [...r.A.bays.values()] : []);
  const hereArea = r.A ? (r.A.key || null) : null;
  let tiles = [];
  // `siteKey: null` in a match = the "Not matched to a location" folder.
  const hereSite = r.site ? r.site : null;
  if (r.level === 'sites') tiles = [...sites.values()].map((s) => ({ key: s.key || '~unmatched', slug: siteSlug(s.key), name: s.name, sub: s.areas.size ? `${s.areas.size} area${s.areas.size === 1 ? '' : 's'}` : 'no shelves', count: s.count, ids: s.ids, kind: s.key === UNMATCHED ? 'unmatched' : 'site', siteKey: s.key, match: { siteKey: s.key || null } }));
  else if (r.level === 'areas') {
    tiles = [...r.S.areas.values()].map((a) => ({ key: a.key, slug: slug(a.name), name: a.name, sub: `${a.bays.size} bay${a.bays.size === 1 ? '' : 's'}`, count: a.count, ids: a.ids, kind: 'area', editName: a.key || '', match: { siteKey: hereSite, area: a.key || null } }));
    // This location's pairs that are on none of its shelves (received / counted here and not
    // put away, or with a shelf on file somewhere else). Not a folder of shelves: no tools.
    if (r.S.loose > 0) tiles.push({ key: '~loose', slug: LOOSE_SEG, name: 'Not on a shelf', sub: `at ${r.S.name}`, count: r.S.loose, ids: [], kind: 'loose' });
  }
  else if (r.level === 'rows') tiles = [...r.A.rows.values()].map((x) => ({ key: x.name, slug: slug(x.name), name: `Row ${x.name}`, sub: `${x.bays.length} bay${x.bays.length === 1 ? '' : 's'}`, count: x.count, ids: x.ids, kind: 'row', editName: x.name, match: { siteKey: hereSite, area: hereArea, bayPrefix: x.name } }));
  else if (r.level === 'bays') tiles = bayVals.map((b) => {
    const whole = b.shelves.length === 1 && b.shelves[0].shelf == null;
    return { key: b.name, slug: slug(b.name), name: b.name, sub: whole ? 'whole bay' : `${b.shelves.length} ${b.shelves.length === 1 ? 'shelf' : 'shelves'}`, count: b.count, ids: b.ids, kind: 'bay', match: { siteKey: hereSite, area: hereArea, bay: b.name } };
  });
  else if (r.level === 'shelves') tiles = r.B.shelves.map((sh) => ({ key: sh.id, slug: String(sh.shelf), name: sh.label || sh.code, sub: sh.code, count: sh.item_count, ids: [sh.id], kind: 'shelf', inactive: !sh.active, loc: sh }));

  // A shelf tile opens the single-shelf editor; every folder tile opens the group one.
  const openTileEdit = (t) => (t.kind === 'shelf' ? setEditShelf(t.loc) : setEditGroup({
    kind: t.kind, name: t.editName ?? t.name, label: t.name, match: t.match, shelves: t.ids.length,
  }));

  const onShelf = r.level === 'shelf';
  const onLoose = r.level === 'loose';
  const levelTitle = { sites: 'Locations', areas: 'Areas', rows: 'Rows', bays: 'Bays', shelves: 'Shelves' }[r.level];
  const allTileIds = tiles.flatMap((t) => t.ids);

  return (
    <div className="app app-wide">
      <TopBar title="Locate Shoe" onHome={onHome} onSignOut={onSignOut} />

      <div className="card">
        <div className="loc-filters">
          <form className="searchrow loc-search" onSubmit={(e) => { e.preventDefault(); runLocate(q); }}>
            <input placeholder="Find a shoe — name, SKU, VIN or UPC…" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
            <button className="btn primary">Locate</button>
            <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} title="Scan a VIN or UPC" onClick={() => setShowCam((v) => !v)}><Icon name="camera" /> Scan</button>
            {results !== null && <button type="button" className="btn ghost" onClick={() => { setQ(''); setResults(null); setSearchedFor(''); }}>Clear</button>}
          </form>
          <label className="loc-showfilter">Show
            <select value={active} onChange={(e) => setActive(e.target.value)}>
              <option value="">All</option>
              <option value="true">Active</option>
              <option value="false">Inactive</option>
            </select>
          </label>
          <span className="loc-add-btns">
            <button className={`btn sm ${pane === 'add' ? 'primary' : 'ghost'}`} onClick={() => setPane(pane === 'add' ? null : 'add')}>+ Add shelf</button>
            <button className={`btn sm ${pane === 'bulk' ? 'primary' : 'ghost'}`} onClick={() => setPane(pane === 'bulk' ? null : 'bulk')}>Bulk add</button>
          </span>
        </div>
        {showCam && (
          <div className="loc-cam mt">
            <Suspense fallback={<p className="muted">Loading camera…</p>}>
              <CameraScanner mode="rescale" onDetected={routeScan} onClose={() => setShowCam(false)} zoom={camZoom} onZoomChange={setCamZoom} />
            </Suspense>
            <p className="muted sm">Scan a shoe’s <b>VIN</b> label or its box <b>UPC</b> — either one locates the pair.</p>
          </div>
        )}
        {pane === 'add' && <AddShelf sites={siteOptions} defaultSite={r.site || ''} siteAreas={siteAreas} onDone={(msg) => { setPane(null); setNotice(msg); load(); }} onError={setError} onSignOut={onSignOut} />}
        {pane === 'bulk' && <BulkAdd sites={siteOptions} defaultSite={r.site || ''} siteAreas={siteAreas} onDone={(msg) => { setPane(null); setNotice(msg); load(); }} onError={setError} onSignOut={onSignOut} />}
        {error && <div className="error mt">{error}</div>}
        {notice && <div className="notice mt">{notice}</div>}
      </div>

      {results !== null && (
        <div className="card">
          <div className="loc-results-head">
            <span className="loc-level-title">Results for “{searchedFor}” <span className="muted sm">· {results.length} found</span></span>
            {(() => {
              // If every hit is the same SKU (e.g. a UPC scan → one size), offer to
              // broaden to all sizes of that shoe.
              const skus = [...new Set(results.map((x) => x.sku).filter(Boolean))];
              if (skus.length === 1 && searchedFor.toLowerCase() !== skus[0].toLowerCase()) {
                return <button className="btn sm ghost" onClick={() => { setQ(skus[0]); runLocate(skus[0]); }}>↕ Show all sizes of {skus[0]}</button>;
              }
              return null;
            })()}
          </div>
          {!results.length ? <p className="muted">No shoes match “{searchedFor}”. Try a name, SKU, VIN, or UPC.</p> : (
            <div className="loc-results" ref={resultsRef}>
              {(() => {
                // Group units by SKU so a shoe shows once (thumb + name + summary),
                // then compact per-unit rows: VIN | size | status | where it is.
                const groups = Object.values(results.reduce((acc, it) => {
                  const key = it.sku || it.name || '(unknown)';
                  (acc[key] ||= { sample: it, units: [] }).units.push(it);
                  return acc;
                }, {})).sort((a, b) => (a.sample.name || '').localeCompare(b.sample.name || ''));
                groups.forEach((g) => g.units.sort((a, b) => (parseFloat(a.size) || 0) - (parseFloat(b.size) || 0)));
                // One result → keep it open; many → collapse each to a tappable summary.
                const collapsible = groups.length > 1;
                return groups.map((g) => {
                  const key = g.sample.sku || g.sample.name;
                  const shelved = g.units.filter((u) => u.location_code).length;
                  const unshelved = g.units.length - shelved;
                  const open = !collapsible || expandedSkus.has(key);
                  // Flag existing/in-store stock on the HEADER, not just the unit rows:
                  // with several hits the group is collapsed by default, so a chip that
                  // only lives on the rows would be invisible exactly when someone is
                  // scanning the list to decide what to pull.
                  const oddKind = ['existing', 'instore'].find((k) => g.units.some((u) => u.kind === k));
                  const oddCount = oddKind ? g.units.filter((u) => u.kind === oddKind).length : 0;
                  const info = (
                    <div className="loc-group-info">
                      <span className="loc-group-name">
                        {g.sample.name || '—'}
                        {oddKind && <IntakeChip kind={oddKind} mixed={oddCount < g.units.length} />}
                      </span>
                      <span className="loc-group-meta">
                        {g.sample.sku || '—'} · {g.units.length} pair{g.units.length === 1 ? '' : 's'}
                        {shelved > 0 && <> · <span className="ok-txt">{shelved} shelved</span></>}
                        {unshelved > 0 && <> · <span className="warn-txt">{unshelved} not shelved</span></>}
                      </span>
                    </div>
                  );
                  return (
                    <div className={`loc-sku-group ${open ? 'open' : ''}`} key={key}>
                      <div className="loc-group-head">
                        <ShoeThumb url={g.sample.photo_url} size={46} onOpen={() => openThumb(g.sample)} />
                        {collapsible ? (
                          <button type="button" className="loc-group-toggle" aria-expanded={open} onClick={() => toggleSku(key)}>
                            {info}
                            <span className="loc-caret">{open ? '▾' : '▸'}</span>
                          </button>
                        ) : info}
                      </div>
                      {open && (
                      <div className="loc-group-rows">
                        {g.units.map((u) => {
                          const loc = u.location_code ? list.find((l) => l.code === u.location_code) : null;
                          return (
                            <div className="loc-unit-row" key={u.vin}>
                              <span className="loc-unit-left">
                                <span className="loc-unit-vin vin">{u.vin}</span>
                                <IntakeChip kind={u.kind} />
                              </span>
                              <span className="loc-unit-size">{u.size && <span className="loc-size-chip">US {u.size}</span>}</span>
                              <span className="loc-unit-status">{u.status !== 'needs_shelf' && <StatusPill status={u.status} />}</span>
                              <span className="loc-unit-loc">
                                {/* Where the pair is: its warehouse location (the same name
                                    Inventory shows), plus the shelf when it has one. */}
                                {(itemSiteLabel(u) || (loc ? siteName(siteKeyOf(loc)) : '')) && (
                                  <span className="loc-unit-site" data-testid="locate-site">{itemSiteLabel(u) || siteName(siteKeyOf(loc))}</span>
                                )}
                                {u.location_code ? (
                                  <button className="loc-locate-chip" onClick={() => locateOnShelf(u)} disabled={!loc} title={loc ? `Go to ${u.location_code}` : u.location_code}>
                                    <Icon name="pin" /> {loc ? (loc.label || u.location_code) : u.location_code}
                                  </button>
                                ) : <span className="loc-unshelved" title="In stock but no shelf assigned yet">Not shelved yet</span>}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
      )}

      <div className="card" hidden={results !== null}>
        {!locations ? <p className="muted">Loading…</p> : (
          <>
            <div className="loc-selbar">
              <nav className="loc-crumbs" aria-label="Location path">
                {r.trail.map((c, i) => {
                  const last = i === r.trail.length - 1;
                  return (
                    <React.Fragment key={i}>
                      {i > 0 && <span className="loc-crumb-sep">›</span>}
                      {last ? <span className="loc-crumb here">{c.label}</span>
                        : <button className="loc-crumb" onClick={() => navigate(c.segs)}>{c.label}</button>}
                    </React.Fragment>
                  );
                })}
              </nav>
              {sel.size > 0 && (
                <span className="loc-sel-actions">
                  <b>{sel.size}</b> selected
                  <button className="btn sm primary" onClick={openPrint}><Icon name="print" /> Print labels</button>
                  <button className="btn sm ghost" onClick={() => setSel(new Set())}>Clear</button>
                </span>
              )}
            </div>

            {onShelf ? (
              /* --- Shelf contents ------------------------------------------ */
              <div className="loc-shelf">
                <div className="loc-detail-head">
                  <div className="loc-detail-title">
                    <span className="loc-detail-name">{r.shelfObj.label || r.shelfObj.code}</span>
                    <span className="loc-code muted sm">{r.shelfObj.code}</span>
                    {Array.isArray(contents) && contents.length > 0 && (
                      <span className="loc-pair-count muted sm">· {contents.length} pair{contents.length === 1 ? '' : 's'}</span>
                    )}
                  </div>
                  <div className="loc-detail-actions">
                    <button className="btn sm ghost" onClick={() => setEditShelf(r.shelfObj)}>Edit</button>
                    <button className="btn sm ghost" disabled={busy} onClick={toggleActive}>{r.shelfObj.active ? 'Deactivate' : 'Activate'}</button>
                    <button className="btn sm ghost" onClick={() => setPrintLocs([r.shelfObj])}><Icon name="print" /> Label</button>
                    <button className="btn sm danger" onClick={() => setDelShelf(r.shelfObj)}>Delete</button>
                  </div>
                </div>
                {!r.shelfObj.active && <div className="loc-detail-flag">This shelf is inactive — hidden from put-away.</div>}
                <div className="loc-shelf-items">
                  {contents === 'loading' ? <span className="muted sm">Loading…</span>
                    : !contents || !contents.length ? <span className="muted sm">Empty — nothing shelved here.</span>
                      : contents.map((it) => <PairRow key={it.vin} it={it} onThumb={openThumb} />)}
                </div>
              </div>
            ) : onLoose ? (
              /* --- A location's pairs that are on none of its shelves -------- */
              <div className="loc-shelf" data-testid="loc-loose">
                <div className="loc-detail-head">
                  <div className="loc-detail-title">
                    <span className="loc-detail-name">{r.S.areas.size ? 'Not on a shelf' : r.S.name}</span>
                    {loose && loose !== 'loading' && (
                      <span className="loc-pair-count muted sm" data-testid="loc-loose-count">· {loose.total} pair{loose.total === 1 ? '' : 's'}</span>
                    )}
                  </div>
                </div>
                <p className="muted sm loc-loose-note">
                  {r.site === UNMATCHED
                    ? 'Pairs filed under a location that is not in the saved list.'
                    : r.S.areas.size
                      ? <>Pairs at <b>{r.S.name}</b> that are not on one of its shelves.</>
                      : <>No shelves are set up at <b>{r.S.name}</b>. These are the pairs received or counted there. Use <b>+ Add shelf</b> to set up shelves.</>}
                </p>
                <div className="loc-shelf-items">
                  {!loose || loose === 'loading' ? <span className="muted sm">Loading…</span>
                    : !loose.items.length ? <span className="muted sm">No pairs here.</span>
                      : loose.items.map((it) => (
                        <PairRow key={it.vin} it={it} onThumb={openThumb}
                          extra={it.location_code ? <span className="loc-chip sm" title="The shelf on file for this pair"><Icon name="pin" /> {it.location_label || it.location_code}</span> : null} />
                      ))}
                </div>
                {loose && loose !== 'loading' && loose.items.length < loose.total && (
                  <div className="loc-loose-more">
                    <span className="muted sm">Showing {loose.items.length} of {loose.total}</span>
                    <button className="btn sm ghost" disabled={looseBusy} onClick={moreLoose}>{looseBusy ? 'Loading…' : `Show ${Math.min(LOOSE_PAGE, loose.total - loose.items.length)} more`}</button>
                  </div>
                )}
              </div>
            ) : (
              /* --- Tile grid for the current level ------------------------- */
              <>
                <div className="loc-level-head">
                  <span className="loc-level-title">{levelTitle} <span className="muted sm">· {tiles.length}</span></span>
                  {allTileIds.length > 0 && (
                    <label className="loc-selall"><input type="checkbox" checked={allSel(allTileIds)} onChange={() => toggleIds(allTileIds)} /> Select all</label>
                  )}
                </div>
                {!tiles.length ? (
                  <p className="muted">Nothing here yet — use <b>+ Add shelf</b> or <b>Bulk add</b> to set up {r.S?.name || 'this location'}.</p>
                ) : (
                  <div className="loc-tiles" ref={tilesRef}>
                    {tiles.map((t) => (
                      <div className={`loc-tile ${t.inactive ? 'inactive' : ''} ${t.kind === 'unmatched' ? 'unmatched' : ''}`} key={t.key} data-site={t.siteKey} data-kind={t.kind}>
                        {/* Tools act on SHELVES, so a tile with none under it (a location
                            with no shelves, the "Not on a shelf" list) has none. */}
                        {t.ids.length > 0 && (
                        <div className="loc-tile-tools" onClick={(e) => e.stopPropagation()}>
                          {/* Rename/move this whole node — an area, row or bay is a query
                              over its shelves, so editing it rewrites every one of them. A
                              LOCATION is not renamed here (its name is the saved list's). */}
                          <button type="button" className="loc-tile-edit" title={t.kind === 'site' ? 'Location' : t.kind === 'unmatched' ? 'Match to a location' : `Edit ${t.kind}`}
                            aria-label={`Edit ${t.name}`} onClick={() => openTileEdit(t)}>
                            <Icon name="pencil" />
                          </button>
                          <label className="loc-tile-check">
                            <input type="checkbox" checked={allSel(t.ids)} onChange={() => toggleIds(t.ids)} aria-label={`Select ${t.name}`} />
                          </label>
                        </div>
                        )}
                        <button className="loc-tile-body" onClick={() => navigate([...r.base, t.slug])}>
                          <span className="loc-tile-icon"><TileGlyph kind={t.kind} /></span>
                          <span className="loc-tile-name">{t.name}{t.inactive && <span className="loc-inactive-badge"> inactive</span>}</span>
                          <span className="loc-tile-sub">{t.sub}</span>
                          <span className={`loc-tile-count ${t.count ? '' : 'zero'}`} data-testid="loc-tile-count">{t.count} item{t.count === 1 ? '' : 's'}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
      {editShelf && (
        <EditShelfModal shelf={editShelf} sites={siteOptions} siteAreas={siteAreas} itemCount={Array.isArray(contents) ? contents.length : editShelf.item_count}
          onSaved={onShelfSaved} onDelete={() => setDelShelf(editShelf)} onClose={() => setEditShelf(null)} onSignOut={onSignOut} />
      )}
      {editGroup && (
        <EditGroupModal node={editGroup} sites={siteOptions} siteAreas={siteAreas}
          onSaved={onGroupSaved} onDelete={() => setDelGroup(editGroup)} onClose={() => setEditGroup(null)} onSignOut={onSignOut} />
      )}
      {delGroup && (
        <DeleteGroupModal node={delGroup} onDeleted={onGroupDeleted} onClose={() => setDelGroup(null)} onSignOut={onSignOut} />
      )}
      {delShelf && (
        <Modal type="error" title={`Delete ${delShelf.label || delShelf.code}?`}
          message={`${delShelf.code} is removed for good and its barcode stops scanning. To retire a shelf but keep its history, deactivate it instead.`}
          onClose={() => (delBusy ? null : setDelShelf(null))}>
          <button className="btn danger" disabled={delBusy} onClick={doDelete}>{delBusy ? 'Deleting…' : 'Delete shelf'}</button>
          <button className="btn ghost" disabled={delBusy} onClick={() => setDelShelf(null)}>Cancel</button>
        </Modal>
      )}
      {printLocs && <ShelfLabelSheet locations={printLocs} onClose={() => setPrintLocs(null)} />}
      {lightbox && <PhotoLightbox photos={lightbox} onClose={() => setLightbox(null)} />}
    </div>
  );
}

// --- Rename / move a whole node: a site, an area, a row, or a bay -------------
// None of those is a row in the database — they're the distinct `warehouse`/`area`/`bay`
// values on the shelves underneath (and a Row is derived from the bays' shared leading
// letters, stored nowhere at all). So editing one rewrites EVERY shelf beneath it, and since
// the site and area are baked into the barcode (MNH-WH-A2-04) it reissues their codes too.
// That's what the dry-run preview is for: you see the count and a sample of from → to before
// committing, because the printed labels are the part that can't fix itself.
const GROUP_KIND = {
  // A location is not renamed here: its name is the saved list's (Receiving). The pencil on
  // its tile only explains that, and still offers "delete every shelf under it".
  site: { noun: 'location', nameLabel: '' },
  // Shelves whose site is not a saved location: hand them all to one. Codes do not change.
  unmatched: { noun: 'shelves', nameLabel: '' },
  area: { noun: 'area', nameLabel: 'Area name', nameHint: 'Leave blank for “(no area)”.' },
  row: { noun: 'row', nameLabel: 'Row name', nameHint: 'The bays’ shared prefix — renaming row A to B rewrites A1…A5 as B1…B5.' },
  bay: { noun: 'bay', nameLabel: 'Bay name' },
};

function EditGroupModal({ node, sites = [], siteAreas = {}, onSaved, onDelete, onClose, onSignOut }) {
  const cfg = GROUP_KIND[node.kind];
  const [name, setName] = useState(node.name || '');
  // The site is a saved location's KEY ('' = not matched to one yet).
  const here = node.match.siteKey || '';
  const [warehouse, setWarehouse] = useState(here);
  const [area, setArea] = useState(node.match.area ?? '');
  const isSite = node.kind === 'site';
  const isUnmatched = node.kind === 'unmatched';
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const areaOptions = [...new Set([...(siteAreas[warehouse] || []), ...LOCATION_AREAS])];
  // An area tile IS the area, so its name field already covers the move — only a row/bay
  // can be relocated to another area.
  const canMove = node.kind === 'row' || node.kind === 'bay';
  const movedSite = warehouse !== here;
  const movedArea = (area.trim() || null) !== (node.match.area ?? null);

  const patch = () => {
    const p = {};
    if (isUnmatched) { p.siteKey = warehouse; return p; }
    if (node.kind === 'area') {
      p.area = name.trim() || null;
      if (movedSite) p.siteKey = warehouse;
      return p;
    }
    if (node.kind === 'row') p.bayPrefix = name.trim();
    else p.bay = name.trim();
    if (movedSite) p.siteKey = warehouse;
    if (movedArea) p.area = area.trim() || null;
    return p;
  };
  const dirty = isSite ? false : isUnmatched ? !!warehouse
    : (name.trim() !== String(node.name || '').trim() || movedSite || (canMove && movedArea));
  // A move needs a saved location picked (an area / row / bay of the not-matched folder may
  // stay there while it is only renamed).
  const needsName = isSite || isUnmatched ? false : ((node.kind !== 'area' && !name.trim()) || (movedSite && !warehouse));

  // Preview through the same endpoint that will do the write, so what you're shown is what
  // will happen — the code builder lives server-side and duplicating it here would drift.
  useEffect(() => {
    if (!dirty || needsName) { setPreview(null); setError(''); return undefined; }
    let cancelled = false;
    setPreviewBusy(true);
    const t = setTimeout(() => {
      api.locationRenameGroup({ match: node.match, patch: patch(), dryRun: true })
        .then((r) => { if (!cancelled) { setPreview(r); setError(''); } })
        .catch((e) => {
          if (e.unauthorized) return onSignOut();
          if (!cancelled) { setPreview(null); setError(e.message); }
        })
        .finally(() => { if (!cancelled) setPreviewBusy(false); });
    }, 350);
    return () => { cancelled = true; clearTimeout(t); setPreviewBusy(false); };
  }, [name, warehouse, area, dirty, needsName]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setError(''); setBusy(true);
    try { onSaved(await api.locationRenameGroup({ match: node.match, patch: patch() })); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  }

  const changed = (preview?.changes || []).filter((c) => c.from !== c.to);
  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <div className="modal loc-edit-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{isSite ? 'Location' : isUnmatched ? 'Match to a location' : `Edit ${cfg.noun}`}</h3>
        <p className="modal-msg">
          <b>{node.label}</b> · {node.shelves} shelf location{node.shelves === 1 ? '' : 's'} underneath
        </p>
        {isSite && (
          <p className="loc-edit-warn calm" data-testid="loc-site-rename-note">
            The name of a location comes from the saved list. To rename it, open <b>Receiving</b>,
            pick it under <b>Inbounding from</b> and choose <b>✎ Rename</b>. The new name shows here
            at once, and no shelf label changes.
          </p>
        )}
        {isUnmatched && (
          <div className="loc-pane">
            <label className="loc-edit-label">These shelves belong to
              <SiteSelect value={warehouse} onChange={setWarehouse} sites={sites} allowBlank />
              <span className="loc-edit-hint">Pick the saved location. The shelf labels stay as they are.</span>
            </label>
          </div>
        )}
        {!isSite && !isUnmatched && (
        <div className="loc-pane">
          <label className="loc-edit-label">{cfg.nameLabel}
            <input value={name} autoFocus maxLength={80} onChange={(e) => setName(e.target.value)} />
            {cfg.nameHint && <span className="loc-edit-hint">{cfg.nameHint}</span>}
          </label>
          {canMove && (
            <div className="loc-pane-row">
              <label>Move to location<SiteSelect value={warehouse} onChange={(w) => { setWarehouse(w); setArea(''); }} sites={sites} allowBlank={!here} /></label>
              <label>Move to area<ComboField key={warehouse} value={area} onChange={setArea} options={areaOptions} allowNone placeholder="New area name" /></label>
            </div>
          )}
          {node.kind === 'area' && (
            <div className="loc-pane-row">
              <label>Move to location<SiteSelect value={warehouse} onChange={setWarehouse} sites={sites} allowBlank={!here} /></label>
            </div>
          )}
        </div>
        )}

        {previewBusy && <p className="muted sm mt">Checking…</p>}
        {!previewBusy && preview && (
          <div className={`loc-edit-warn ${changed.length ? '' : 'calm'}`}>
            {changed.length ? (
              <>
                <b>{changed.length} barcode{changed.length === 1 ? '' : 's'} will change</b> across {preview.count} shelf
                location{preview.count === 1 ? '' : 's'} — the printed labels stop scanning, so reprint them
                (the print dialog opens on save).
                {preview.liveItems > 0 && <> {preview.liveItems} pair{preview.liveItems === 1 ? '' : 's'} stored here stay exactly where they are; only their codes change.</>}
                <ul className="loc-edit-diff">
                  {changed.slice(0, 6).map((c) => (
                    <li key={c.id}><span className="vin">{c.from}</span> → <span className="vin">{c.to}</span></li>
                  ))}
                  {changed.length > 6 && <li className="muted">…and {changed.length - 6} more</li>}
                </ul>
              </>
            ) : (
              <>{isUnmatched ? 'Moves' : 'Renames'} {preview.count} shelf location{preview.count === 1 ? '' : 's'}. No barcode changes, so nothing needs reprinting.</>
            )}
          </div>
        )}
        {error && <div className="error mt">{error}</div>}
        <div className="modal-actions">
          {/* Deleting the node deletes every shelf under it, so it gets its own confirm with
              its own count — never a second click away from Save. */}
          <button className="btn danger" disabled={busy} onClick={onDelete}>{isSite || isUnmatched ? 'Delete these shelves' : `Delete ${cfg.noun}`}</button>
          {!isSite && (
          <button className="btn primary" disabled={busy || !dirty || needsName || previewBusy || !!error} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          )}
          <button className="btn ghost" disabled={busy} onClick={onClose}>{isSite ? 'Close' : 'Cancel'}</button>
        </div>
      </div>
    </div>
  );
}

// --- Delete a whole node: a site, an area, a row, or a bay --------------------
// Same "the folders aren't rows" reality as the rename: deleting an area IS deleting every
// shelf underneath it, so the confirm leads with that count rather than the folder's name.
// The count comes from a dry run through the SAME endpoint that does the write, so what it
// says is what will happen — including the refusal when pairs are still shelved down there
// (the server deletes nothing in that case, rather than clearing out the empty half).
function DeleteGroupModal({ node, onDeleted, onClose, onSignOut }) {
  const cfg = GROUP_KIND[node.kind];
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api.locationDeleteGroup({ match: node.match, dryRun: true })
      .then((r) => { if (!cancelled) setPreview(r); })
      .catch((e) => {
        if (e.unauthorized) return onSignOut();
        if (!cancelled) setError(e.message);
      });
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function confirm() {
    setError(''); setBusy(true);
    try { onDeleted(await api.locationDeleteGroup({ match: node.match })); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); setBusy(false); }
  }

  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      {/* `loc-del-modal` is not styling — it opens ON TOP of the still-mounted editor (so
          Cancel returns you there), and both would otherwise answer to the same selector.
          The SOP screenshot capture anchors its callouts on this one. */}
      <div className="modal loc-edit-modal loc-del-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{node.kind === 'site' || node.kind === 'unmatched' ? `Delete every shelf of “${node.label}”?` : `Delete ${cfg.noun} “${node.label}”?`}</h3>
        <p className="modal-msg">
          This removes <b>every shelf location under it</b> for good and their barcodes stop
          scanning. To retire shelves but keep their history, deactivate them instead.
        </p>
        {!preview && !error && <p className="muted sm mt">Checking…</p>}
        {preview && (
          <div className="loc-edit-warn">
            <b>{preview.count} shelf location{preview.count === 1 ? '' : 's'} will be deleted.</b>
            {preview.detached > 0 && <> {preview.detached} sold/shipped unit{preview.detached === 1 ? '' : 's'} stored here keep their code as history.</>}
          </div>
        )}
        {error && <div className="error mt">{error}</div>}
        <div className="modal-actions">
          <button className="btn danger" disabled={busy || !preview} onClick={confirm}>
            {busy ? 'Deleting…' : `Delete ${preview ? `${preview.count} shelf location${preview.count === 1 ? '' : 's'}` : cfg.noun}`}
          </button>
          <button className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// --- Edit one shelf: rename, and/or move it to another site/area/bay/shelf # ---
// The scannable `code` is derived from those parts server-side, so moving a shelf
// re-issues its barcode — hence the warning, and the label sheet that opens on save.
function EditShelfModal({ shelf, sites = [], siteAreas = {}, itemCount = 0, onSaved, onDelete, onClose, onSignOut }) {
  // The shelf's location: a saved one's KEY ('' = not matched to one yet).
  const here = sites.some((x) => x.value === shelf.site_key) ? shelf.site_key : '';
  const [warehouse, setWarehouse] = useState(here);
  const [area, setArea] = useState(shelf.area || '');
  const [bay, setBay] = useState(shelf.bay || '');
  const [shelfNo, setShelfNo] = useState(shelf.shelf == null ? '' : String(shelf.shelf));
  const [label, setLabel] = useState(shelf.label || '');
  // Most shelves keep the auto name ("A1-03"), which describes the POSITION — so while
  // it's still the default, let it follow a move instead of leaving "A1-03" sitting on
  // shelf 12. A name someone actually typed is never overwritten.
  const autoLabel = (b, s) => (s ? `${String(b).trim()}-${String(s).padStart(2, '0')}` : String(b).trim());
  const [labelTouched, setLabelTouched] = useState(!!shelf.label && shelf.label !== autoLabel(shelf.bay, shelf.shelf));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const areaOptions = [...new Set([...(siteAreas[warehouse] || []), ...LOCATION_AREAS])];
  useEffect(() => {
    if (labelTouched) return;
    setLabel(autoLabel(bay, shelfNo === '' ? null : Number(shelfNo)));
  }, [bay, shelfNo, labelTouched]); // eslint-disable-line react-hooks/exhaustive-deps
  const moved = warehouse !== here
    || (area.trim() || null) !== (shelf.area || null)
    || bay.trim() !== (shelf.bay || '')
    || (shelfNo === '' ? null : Number(shelfNo)) !== (shelf.shelf ?? null);

  async function save() {
    setError('');
    if (!bay.trim()) { setError('Enter a bay.'); return; }
    setBusy(true);
    try {
      const res = await api.locationUpdate(shelf.id, {
        label: label.trim(),
        // Only sent when a saved location is picked; a not-matched shelf can still be renamed.
        ...(warehouse ? { siteKey: warehouse } : {}),
        area: area.trim() || null,
        bay: bay.trim(),
        shelf: shelfNo === '' ? null : Number(shelfNo),
      });
      onSaved(res);
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <div className="modal loc-edit-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Edit shelf</h3>
        <p className="modal-msg">Current barcode <span className="vin">{shelf.code}</span></p>
        <div className="loc-pane">
          <label className="loc-edit-label">Display name<input value={label} maxLength={40} placeholder={shelf.code}
            onChange={(e) => { setLabelTouched(true); setLabel(e.target.value); }} /></label>
          <div className="loc-pane-row">
            <label>Location<SiteSelect value={warehouse} onChange={(w) => { setWarehouse(w); setArea(''); }} sites={sites} allowBlank={!here} /></label>
            <label>Area (optional)<ComboField key={warehouse} value={area} onChange={setArea} options={areaOptions} allowNone placeholder="New area name" /></label>
            <label>Bay<input value={bay} onChange={(e) => setBay(e.target.value)} placeholder="e.g. A2 or Pod 1" autoCapitalize="characters" /></label>
            <label>Shelf #<input type="number" min="1" max="99" value={shelfNo} onChange={(e) => setShelfNo(e.target.value)} placeholder="blank = whole bay" /></label>
          </div>
        </div>
        {moved && (
          <div className="loc-edit-warn">
            Moving the shelf re-issues its barcode, so the printed label stops scanning — reprint it
            (the label sheet opens on save).{itemCount > 0 ? ` The ${itemCount} pair${itemCount === 1 ? '' : 's'} stored here stay on the shelf and follow it.` : ''}
          </div>
        )}
        {error && <div className="error mt">{error}</div>}
        <div className="modal-actions">
          {/* Same delete as the shelf detail view, reachable from the tile's pencil so you
              don't have to drill into a shelf to remove it. */}
          <button className="btn danger" disabled={busy} onClick={onDelete}>Delete</button>
          <button className="btn primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
          <button className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// --- Add a single shelf ---------------------------------------------------
function AddShelf({ sites = [], defaultSite = '', siteAreas = {}, onDone, onError, onSignOut }) {
  // The location is PICKED from the saved list (its key); a new one is added on Receiving.
  const [warehouse, setWarehouse] = useState(sites.some((x) => x.value === defaultSite) ? defaultSite : (sites[0]?.value || ''));
  const [area, setArea] = useState('');
  const [bay, setBay] = useState('');
  const [shelf, setShelf] = useState('');
  const [busy, setBusy] = useState(false);
  const areaOptions = [...new Set([...(siteAreas[warehouse] || []), ...LOCATION_AREAS])];

  async function submit() {
    onError('');
    if (!warehouse) { onError('Pick the location.'); return; }
    if (!bay.trim()) { onError('Enter a bay.'); return; }
    setBusy(true);
    try {
      const { location } = await api.locationCreate({ siteKey: warehouse, area: area.trim() || null, bay: bay.trim(), shelf: shelf === '' ? null : Number(shelf) });
      onDone(`Added ${location.label || location.code} (${location.code}).`);
      setBay(''); setShelf('');
    } catch (err) { if (err.unauthorized) return onSignOut(); onError(err.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="loc-pane">
      <div className="loc-pane-row">
        <label>Location<SiteSelect value={warehouse} onChange={(w) => { setWarehouse(w); setArea(''); }} sites={sites} /></label>
        <label>Area (optional)<ComboField key={warehouse} value={area} onChange={setArea} options={areaOptions} allowNone placeholder="New area name" /></label>
        <label>Bay<input value={bay} onChange={(e) => setBay(e.target.value)} placeholder="e.g. A2 or Pod 1" autoCapitalize="characters" /></label>
        <label>Shelf #<input type="number" min="1" max="99" value={shelf} onChange={(e) => setShelf(e.target.value)} placeholder="blank = whole bay" /></label>
      </div>
      <div className="ph-edit-actions"><button className="btn sm primary" disabled={busy} onClick={submit}>{busy ? 'Adding…' : 'Add shelf'}</button></div>
    </div>
  );
}

// --- Bulk add a warehouse's bays ------------------------------------------
function BulkAdd({ sites = [], defaultSite = '', siteAreas = {}, onDone, onError, onSignOut }) {
  // The location is PICKED from the saved list (its key); a new one is added on Receiving.
  const [warehouse, setWarehouse] = useState(sites.some((x) => x.value === defaultSite) ? defaultSite : (sites[0]?.value || ''));
  const [area, setArea] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const areaOptions = [...new Set([...(siteAreas[warehouse] || []), ...LOCATION_AREAS])];

  function parse(t) {
    return t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(.+?)[\s:,]+(\d+)\s*$/);
      return m ? { bay: m[1].trim(), shelves: Number(m[2]) } : { bay: l, shelves: 1 };
    });
  }
  async function submit() {
    onError('');
    if (!warehouse) { onError('Pick the location.'); return; }
    const entries = parse(text);
    if (!entries.length) { onError('Add at least one bay (one per line).'); return; }
    setBusy(true);
    try {
      const { inserted, total } = await api.locationBulk({ siteKey: warehouse, area: area.trim() || null, entries });
      onDone(`Added ${inserted} shelf location${inserted === 1 ? '' : 's'} (${total - inserted} already existed).`);
      setText('');
    } catch (err) { if (err.unauthorized) return onSignOut(); onError(err.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="loc-pane">
      <div className="loc-pane-row">
        <label>Location<SiteSelect value={warehouse} onChange={(w) => { setWarehouse(w); setArea(''); }} sites={sites} /></label>
        <label>Area (optional)<ComboField key={warehouse} value={area} onChange={setArea} options={areaOptions} allowNone placeholder="New area name" /></label>
      </div>
      <label className="loc-bulk-text">Bays — one per line: <span className="muted">“A1 5” (bay + # shelves), “Pod 1 0” for a whole bay</span>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={'A1 5\nA2 5\nA3 3'} />
      </label>
      <div className="ph-edit-actions"><button className="btn sm primary" disabled={busy} onClick={submit}>{busy ? 'Adding…' : 'Add shelves'}</button></div>
    </div>
  );
}

// One row of a pair: thumbnail, name, size, intake chip, status, VIN · SKU. The shelf's
// contents and a location's "Not on a shelf" list are the same row.
function PairRow({ it, onThumb, extra = null }) {
  return (
    <div className="loc-item">
      <ShoeThumb url={it.photo_url} size={46} onOpen={() => onThumb(it)} />
      <div className="loc-item-main">
        <div className="loc-item-top">
          <span className="loc-item-name">{it.name || '—'}</span>
          {it.size && <span className="loc-size-chip">US {it.size}</span>}
          <IntakeChip kind={it.kind} />
          <StatusPill status={it.status} />
        </div>
        <div className="loc-item-meta muted sm">
          <span className="vin">{it.vin}</span>
          <span className="loc-item-dot">·</span>
          <span>{it.sku || '—'}</span>
          {extra}
        </div>
      </div>
    </div>
  );
}

// The site of a shelf: a pick from the SAVED locations, never typed. (A new location is added
// on Receiving, "Inbounding from" → "+ Add new location".) `sites` = [{ value: key, label }].
function SiteSelect({ value, onChange, sites = [], allowBlank = false }) {
  return (
    <select value={sites.some((x) => x.value === value) ? value : ''} onChange={(e) => onChange(e.target.value)} data-testid="loc-site-select">
      {(allowBlank || !sites.some((x) => x.value === value)) && <option value="">Pick a location…</option>}
      {sites.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

// A preset dropdown that can drop into free-text entry ("Custom…") — used to add
// a brand-new AREA not in the presets. (Sites are not typed: see SiteSelect.)
function ComboField({ value, onChange, options, allowNone = false, placeholder = '' }) {
  const [custom, setCustom] = useState(!!value && !options.includes(value));
  if (custom) {
    return (
      <span className="combo">
        <input value={value} placeholder={placeholder} autoFocus autoCapitalize="words" onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="btn sm ghost" title="Back to list" onClick={() => { setCustom(false); onChange(allowNone ? '' : (options[0] || '')); }}>↩</button>
      </span>
    );
  }
  return (
    <select value={options.includes(value) ? value : ''} onChange={(e) => {
      if (e.target.value === '__custom') { setCustom(true); onChange(''); } else onChange(e.target.value);
    }}>
      {allowNone && <option value="">— none —</option>}
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
      <option value="__custom">＋ Custom…</option>
    </select>
  );
}
