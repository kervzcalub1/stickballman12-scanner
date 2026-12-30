// One page: search/scan inventory, filter (date/supplier/status) with totals +
// CSV (the daily report), select rows → print VIN labels, and click a row (or
// scan a VIN) to open an item's detail + history + status/notes.
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { api } from '../api.js';
import { useQueryParam, readParam, writeParam } from '../lib/urlstate.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { inventoryHelpFor, inventoryFallback, inventoryHelpKey, inventoryTourFor } from '../lib/help/inventory.js';
import { STATUSES, statusLabel, statusPick } from '../statuses.js';
import { TopBar, StatusPill, SyncBadges, SizesQty, LabelSheet, PreferencesModal, HistoryLine, PhotoLightbox, ShoeThumb, IntakeChip, CopyText, RemoveUnitsModal, Provenance, FormModal } from '../components/common.jsx';
import { PreSellChip } from '../components/PreSellChip.jsx';
import { SizeEditModal } from '../components/SizeEdit.jsx';
import { SkuEditModal } from '../components/SkuEdit.jsx';
import { ShopifyCheckButton } from '../components/ShopifyCheck.jsx';
import { LedgerNumbers, LedgerHead, LedgerSizes, CommittedOrders } from '../components/InventoryLedger.jsx';
import { PLATFORM_LABEL } from '../lib/orderLedger.js';
import { Icon } from '../components/NavIcons.jsx';
import { useUnsavedGuard, useMediaQuery, useLive, useInboundSites } from '../hooks.js';
import { itemSiteLabel, itemSiteKey, siteColour, locationUnknown, UNKNOWN_LOCATION } from '../lib/inboundSites.js';
import { groupPhRows } from '../lib/ph.js';
import { isCameraReread, isLocationCode, isRollVin, isUpcCode, isVinCode } from '../lib/codes.js';
import UpcCheck from '../components/UpcCheck.jsx';
import { toCSV, downloadCSV } from '../lib/csv.js';
import { ymd, periodRange, periodLabel, shiftAnchor, estToday, estCivil, estCivilFromYmd, estDate, PH_DATETIME } from '../lib/format.js';
import { useCriteria } from '../lib/useCriteria.js';
import { ThenAndNow } from '../components/PayoutAtReceiving.jsx';
import { SUPPLIERS } from '../lib/constants.js';
import { beepOk, beepErr } from '../lib/beep.js';

// When a pair arrived. Receiving stamps the row when the box is scanned in, so that is
// the pair's own day (EST); a rescale / in-store / existing-stock row has no such moment
// and keeps its batch's date. The batch date is a DATE ('YYYY-MM-DD…'), never re-zoned.
// A location chip's colour: the saved location's own (--chip); none = the neutral slate.
const siteChip = (key) => (key && siteColour(key) ? { '--chip': siteColour(key) } : undefined);
const batchDay = (r) => String(r?.date_received || '').slice(0, 10);
const pairReceived = (r) => {
  const own = (!r?.kind || r.kind === 'receiving') && r?.created_at ? estDate(r.created_at) : '';
  return own || batchDay(r);
};
const receivedSpan = (rows) => {
  const days = [...new Set(rows.map(pairReceived).filter(Boolean))].sort();
  return days.length <= 1 ? (days[0] || '') : `${days[0]} → ${days[days.length - 1]}`;
};

// Is this search about a SHIPMENT? Yes when one of its keywords is found in the tracking
// number (8+ characters, so "10" or a SKU fragment can't qualify) or the batch code of
// EVERY row that came back — i.e. the keyword is what selected them.
function shipmentSearch(q, rows) {
  if (!rows.length) return false;
  const toks = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return toks.some((t) => (t.length >= 8 && rows.every((r) => String(r.tracking_number || '').toLowerCase().includes(t)))
    || (/^b-\d{3,}/.test(t) && rows.every((r) => String(r.batch_code || '').toLowerCase().includes(t))));
}
// Rows → one section per batch + box, oldest arrival first.
function batchSections(rows) {
  const map = new Map();
  for (const r of rows) {
    const key = `${r.batch_code || ''}#${r.box_number ?? ''}`;
    if (!map.has(key)) map.set(key, { key, batch_code: r.batch_code || null, box_number: r.box_number ?? null, supplier_name: r.supplier_name || null, tracking_number: r.tracking_number || null, rows: [] });
    map.get(key).rows.push(r);
  }
  const first = (sec) => sec.rows.reduce((m, r) => (String(r.created_at) < m ? String(r.created_at) : m), '9');
  return [...map.values()].sort((a, b) => first(a).localeCompare(first(b)) || a.key.localeCompare(b.key));
}
// The line above a section: which batch and box, who sent it, when it was scanned in.
function BatchHead({ sec }) {
  const n = sec.rows.length;
  return (
    <div className="inv-batch-head" data-batch={sec.batch_code || ''}>
      <b>{sec.batch_code || 'No batch'}</b>
      {sec.box_number != null ? <span>box {sec.box_number}</span> : null}
      {sec.supplier_name ? <span>{sec.supplier_name}</span> : null}
      <span>received {receivedSpan(sec.rows) || '—'}</span>
      <span>{n} pair{n === 1 ? '' : 's'}</span>
      {sec.tracking_number ? <CopyText text={sec.tracking_number} className="muted sm">{sec.tracking_number}</CopyText> : null}
    </div>
  );
}

// Lazy-loaded so the barcode library only downloads when the camera is opened.
const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

// What sits next to the status pill. The PH sync badges only mean something for
// PH-managed stock: in-store is listed to the stores by hand, and existing (old)
// stock was already listed long before this system — so both show a chip naming
// where the pair came from instead of four badges that would always read the same.
function intakeChip(g) {
  if (g.kind === 'instore' || g.kind === 'existing') return <IntakeChip kind={g.kind} />;
  // A pre-sell pair has no sync state worth showing — it is deliberately not listed
  // anywhere — so the chip REPLACES the badges rather than sitting beside four greyed
  // ones, the same call IntakeChip makes for in-store and existing stock.
  if (g.pre_sell || g.preSellMixed) return <PreSellChip on={g.pre_sell} mixed={g.preSellMixed} count={g.preSellCount} />;
  // A RELEASED pair is the opposite case: it is ordinary stock now and its sync state
  // means something again, so the chip sits beside the badges instead of replacing
  // them. It answers "why is this shipment half here" long after the flag is gone.
  if (g.wasPreSell) return <><SyncBadges item={g} /><PreSellChip was count={g.wasPreSellCount} /></>;
  return <SyncBadges item={g} />;
}

// The running list a rapid-scan session builds. One row per pair, newest first, so the
// pair just scanned is always the one under the operator's thumb.
//
// Every row is a link into the full detail — rapid scan answers "what is this and where
// is it", and the moment the answer is "something is wrong with this pair" you want the
// whole record. The session survives that trip: openDetail only changes `mode`, so Back
// returns to the list with every scan still on it.
const SCAN_STICKER = {
  available: ['free', 'Sticker not used yet'],
  assigned: ['used', 'Sticker in use — pair since removed'],
  void: ['void', 'Sticker voided'],
  unknown: ['unknown', 'Not one of our stickers'],
};

function ScanSession({ rows, onOpen, onUndo, onClear }) {
  const [listRef] = useAutoAnimate(); // rows slide in as each scan lands
  return (
    <div className="scan-session">
      <div className="scan-session-head">
        <b>{rows.length} scanned</b>
        <span className="muted sm">Scanning adds to this list — tap a row to open the pair.</span>
        <span className="scan-session-acts">
          <button type="button" className="btn ghost sm" disabled={!rows.length} onClick={onUndo}
            title="Remove the most recent scan">↶ Undo last</button>
          <button type="button" className="btn ghost sm" disabled={!rows.length} onClick={onClear}>Clear</button>
        </span>
      </div>
      {!rows.length
        ? <p className="muted sm scan-session-empty">Scan a VIN or 1ID sticker to begin.</p>
        : (
          <ul className="scan-session-list" ref={listRef}>
            {rows.map((r) => {
              const st = r.sticker && SCAN_STICKER[r.sticker.state];
              return (
                <li key={r.vin} className={`scan-row${r.error ? ' bad' : ''}${r.sticker ? ' warn' : ''}`}>
                  <button type="button" className="scan-row-main" onClick={() => onOpen(r.vin)}>
                    <span className="scan-row-top">
                      <CopyText text={r.vin} className="vin">{r.vin}</CopyText>
                      {/* A pair crossed twice on one walk is worth saying out loud — it is
                          either a double-scan or genuinely two passes over the same shelf. */}
                      {r.seen > 1 && <span className="scan-row-seen">scanned ×{r.seen}</span>}
                      {r.item?.status && <StatusPill status={r.item.status} />}
                    </span>
                    {r.loading && <span className="muted sm">Looking up…</span>}
                    {r.item && (
                      <>
                        <span className="scan-row-name">{r.item.name || r.item.sku || '—'}</span>
                        <span className="muted sm">
                          {[r.item.sku, r.item.size ? `size ${r.item.size}` : '', itemSiteLabel(r.item) || (locationUnknown(r.item) ? UNKNOWN_LOCATION : '')]
                            .filter(Boolean).join(' · ')}
                        </span>
                      </>
                    )}
                    {st && <span className={`sr-state ${st[0]}`}>{st[1]}</span>}
                    {r.error && <span className="scan-row-err">{r.error}</span>}
                  </button>
                  {r.item?.sku && <ShopifyCheckButton sku={r.item.sku} size={r.item.size} label="Shopify" />}
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );
}

// The answer to "is this 1ID sticker used yet?" — shown when a scanned SBM-R-… number
// opens no pair. `vin_stock` still knows every sticker we ever printed, so the four
// states each have a different next action, and saying which one it is beats the
// "No item found for SBM-R-000123." that used to be the whole reply.
function StickerResult({ info, onOpenItem }) {
  const { vin, loading, error, state, item, runId, printedAt, assignedAt, voidedAt } = info;
  if (loading) return <div className="card"><p className="muted">Checking sticker {vin}…</p></div>;

  const known = {
    available: {
      tone: 'free', label: 'Not used yet',
      body: 'Still on the roll — no pair has been received against this number. Scan it onto a shoe at receiving.',
    },
    assigned: {
      tone: 'used', label: 'In use',
      // Assigned but nothing to open = the pair was removed; vin_stock deliberately
      // keeps the record, because the sticker was still physically used.
      body: item
        ? 'This sticker is on a pair already.'
        : 'It was used on a pair that has since been removed from inventory. The number is spent either way — never put it on another shoe.',
    },
    void: {
      tone: 'void', label: 'Voided',
      body: 'Torn, lost or misprinted, and voided. A voided number is never reused — grab another sticker.',
    },
    unknown: {
      tone: 'unknown', label: 'Not one of ours',
      body: 'A valid 1ID shape, but not a number we printed. Nothing has been received against it — check the scan, or use a sticker from the roll.',
    },
  }[state];

  return (
    <div className="card sticker-result">
      <h3 className="rows-title">1ID sticker</h3>
      <div className="sr-head">
        <CopyText text={vin} className="vin">{vin}</CopyText>
        {known ? <span className={`sr-state ${known.tone}`}>{known.label}</span> : null}
      </div>
      {error ? <p className="error mt">{error}</p> : <p className="muted sr-body">{known?.body}</p>}
      {item && (
        <div className="sr-item">
          <div>
            <b>{item.name || item.sku || item.vin}</b>
            <div className="muted sm">{[item.sku, item.size ? `size ${item.size}` : ''].filter(Boolean).join(' · ')}</div>
          </div>
          <button type="button" className="btn sm ghost" onClick={() => onOpenItem(item.vin)}>Open the pair</button>
        </div>
      )}
      <dl className="sr-meta">
        {runId != null && <div><dt>Print run</dt><dd>{runId}</dd></div>}
        {printedAt && <div><dt>Printed</dt><dd>{estDate(printedAt)}</dd></div>}
        {assignedAt && <div><dt>Used</dt><dd>{estDate(assignedAt)}</dd></div>}
        {voidedAt && <div><dt>Voided</dt><dd>{estDate(voidedAt)}</dd></div>}
      </dl>
    </div>
  );
}

// `canEditStock` is the warehouse/PH split. PH team gets the same page — search,
// filters, detail, history, photos, labels, CSV, and Remove pairs (they already have
// that on their own grid) — but NOT the physical-stock writes: status changes and
// Move to shelf. Those endpoints stay warehouse-only server-side, so this flag hides
// buttons that would 403 rather than granting anything (docs/context/inventory.md).
export function Inventory({ navBack, openVin, onConsumedVin, onOpenCosts, onHome, onSignOut, canEditStock = true }) {
  const siteList = useInboundSites();   // the saved locations: re-render when they load or one is added
  const [criteria, , , criteriaReady] = useCriteria({ onSignOut });
  const today = estToday();
  const [mode, setMode] = useState('list'); // 'list' | 'detail'

  // list / filters — mirrored into the query string so a refresh (or a link shared
  // with a colleague) comes back to the same view instead of resetting to "this week,
  // no filters". These are all short, non-sensitive and safe for someone else to open.
  const [q, setQ] = useQueryParam('q');
  const [from, setFrom] = useQueryParam('from', ymd(periodRange('week', new Date())[0]));
  const [to, setTo] = useQueryParam('to', ymd(periodRange('week', new Date())[1]));
  const [supplier, setSupplier] = useQueryParam('supplier');
  const [status, setStatus] = useQueryParam('status');
  const [intake, setIntake] = useQueryParam('intake'); // '' | 'receiving' | 'rescale'
  const [site, setSite] = useQueryParam('site');       // '' | a saved location key | '__unknown'
  // Order ledger filter: '' | 'committed' | 'oversold'. Sent to the server (it filters before the
  // list is cut off); only offered, and only honoured, where the ledger is on.
  const [ledgerF, setLedgerF] = useQueryParam('ledger');
  const [stock, setStock] = useState(null);   // { [sku]: the shoe's On hand / Committed / Available } | null
  const [committed, setCommitted] = useState(null); // { name, sku, size } — the "orders holding these pairs" panel
  const [periodMode, setPeriodMode] = useQueryParam('period', 'week'); // 'day' | 'week' | 'month' | 'custom' | 'all'
  // The period anchor is a Date; it round-trips through the URL as a plain ymd string.
  // Falls back to today if absent or unparseable, so a hand-edited URL can't produce an
  // Invalid Date that would poison every period calculation downstream.
  // EST at both ends: the server dates everything by EST, so an anchor read off a PH
  // viewer's own clock would ask for a different day than the one on screen.
  const [anchorYmd, setAnchorYmd] = useQueryParam('anchor', estToday());
  const anchor = useMemo(() => estCivilFromYmd(anchorYmd), [anchorYmd]);
  const setAnchor = (d) => setAnchorYmd(ymd(estCivil(d instanceof Date ? d : new Date(d))));
  const [data, setData] = useState(null); // { rows, totals }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(''); // transient confirmation (e.g. pairs removed)
  const [skuEdit, setSkuEdit] = useState(false); // the "correct the style code" modal on the open item
  const [sizeEdit, setSizeEdit] = useState(false); // the "correct the size" modal on the open item
  // A scanned UPC we hold no record of: the shoe the catalogue named, waiting on a
  // person to say it matches the box. Nothing is written until they do.
  const [upcCheck, setUpcCheck] = useState(null);
  const [upcBusy, setUpcBusy] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [labels, setLabels] = useState(null);
  // Supplier filter options: the live list (seeded + names staff typed while
  // receiving + anything already on a batch), not a hard-coded array — a supplier
  // added during intake was invisible here until the constant was edited by hand.
  // Falls back to the static SUPPLIERS constant if the fetch fails.
  const [supplierOptions, setSupplierOptions] = useState(SUPPLIERS);
  // Keep the active filter in the list even if it isn't in the fetched names (a
  // shared/refreshed URL, or a name that has since changed) — otherwise the select
  // would read "All" while the results are still filtered to that supplier.
  const supplierNames = useMemo(() => (
    supplier && !supplierOptions.includes(supplier) ? [...supplierOptions, supplier] : supplierOptions
  ), [supplierOptions, supplier]);
  const [lightbox, setLightbox] = useState(null);  // defect-issue photos viewer
  const [expanded, setExpanded] = useState(() => new Set()); // vins with the accordion open
  // group key -> the one size its detail is narrowed to. A size chip is a filter, not
  // a label: 42 pairs across nine sizes is a wall, and the question on the floor is
  // almost always "where are the 7Ws". Picking the same chip again clears it.
  const [sizePick, setSizePick] = useState({});
  const [removing, setRemoving] = useState(null); // { title, sku, units } — remove-pairs modal
  const [unsell, setUnsell] = useState(null);     // 🚫 Not sellable: the pairs being marked, or null (declared here — the detail live re-read below pauses on it)
  const [hist, setHist] = useState({}); // vin -> { loading, events, error } (lazily loaded)
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStatusSel, setBulkStatusSel] = useState('in_stock');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [statusDrafts, setStatusDrafts] = useState({}); // vin -> picked status (applied on Save)
  const [savingStatusVin, setSavingStatusVin] = useState(null);

  // scan (camera optional; a scanner gun just types into the search box)
  const [showCam, setShowCam] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [showPrefs, setShowPrefs] = useState(false);
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const setRawVins = (on) => setPrefs((p) => { const n = { ...p, rawVins: !!on }; savePrefs(n); return n; });

  // ---- Rapid scan -------------------------------------------------------------
  // Scanning a VIN normally opens that pair's detail, which is right for looking ONE
  // pair up and wrong for the job this was asked for: walking a shelf with a gun,
  // where every scan meant scan → read → Back → scan. In rapid mode a scan appends to
  // a running list instead of navigating, so the gun never leaves the operator's hand
  // and the camera keeps decoding.
  //
  // Deliberately a LOOKUP and nothing more — no staged edit, no bulk commit. Marking a
  // batch of pairs sold or shelved already has its own screens (StatusScanPage,
  // Move to shelf), and quietly growing a second one behind a scanner is how two
  // screens end up disagreeing about what a scan means.
  const [rapid, setRapid] = useState(() => !!loadPrefs().rapidScan);
  const [scans, setScans] = useState([]); // newest first: { vin, at, loading?, item?, sticker?, error?, seen }
  const scanSeen = useRef({});            // vin -> last accepted ms, for the camera re-read guard
  const toggleRapid = (on) => {
    setRapid(on);
    setPrefs((p) => { const n = { ...p, rapidScan: !!on }; savePrefs(n); return n; });
    if (!on) setShowCam(false);
  };
  const clearScans = () => { setScans([]); scanSeen.current = {}; };
  const undoLastScan = () => setScans((rows) => {
    const [last, ...rest] = rows;
    if (last) delete scanSeen.current[last.vin]; // let it be re-scanned straight away
    return rest;
  });

  // One scanned code → one row. Re-scanning a pair already in the list bumps its count
  // and floats it back to the top rather than stacking a duplicate: on a shelf walk the
  // same pair genuinely gets crossed twice, and two identical rows read as two pairs.
  async function addScan(code, { fromCamera = false } = {}) {
    const vin = String(code || '').trim().toUpperCase();
    if (!vin) return;
    // Camera-only: the same barcode sits in frame for many decodes. A gun fires once per
    // trigger pull, so a deliberate second scan must always count.
    if (fromCamera && isCameraReread(scanSeen.current, vin, Date.now())) return;
    scanSeen.current[vin] = Date.now();
    setQ('');
    let bumped = false;
    setScans((rows) => {
      const i = rows.findIndex((r) => r.vin === vin);
      if (i < 0) return [{ vin, at: Date.now(), loading: true, seen: 1 }, ...rows];
      bumped = true;
      const hit = { ...rows[i], seen: rows[i].seen + 1, at: Date.now() };
      return [hit, ...rows.slice(0, i), ...rows.slice(i + 1)];
    });
    if (bumped) { if (prefs.scanSound) beepOk(); return; } // already looked up
    try {
      const d = await api.itemLookup(vin);
      if (prefs.scanSound) beepOk();
      setScans((rows) => rows.map((r) => (r.vin === vin ? { ...r, loading: false, item: d.item } : r)));
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      // A pre-printed 1ID that no pair wears isn't an error — it's the sticker question,
      // and the same four states the detail view answers with (StickerResult).
      // ONLY when the lookup said "no such pair" (404). A lookup that FAILED (500, offline) says
      // nothing about the sticker, and must not be answered with "Sticker not used yet" (Codex QA).
      if (isRollVin(vin) && err.status === 404) {
        try {
          const r = await api.checkVin(vin);
          if (prefs.scanSound) beepOk();
          setScans((rows) => rows.map((x) => (x.vin === vin ? { ...x, loading: false, sticker: r } : x)));
          return;
        } catch { /* fall through to the plain error below */ }
      }
      if (prefs.scanSound) beepErr();
      setScans((rows) => rows.map((r) => (r.vin === vin ? { ...r, loading: false, error: err.message || 'Not found.' } : r)));
    }
  }

  // "Move to shelf" (put-away) — place selected units on a scanned shelf, which
  // is the only way a unit becomes In Stock (invariant: in_stock ⟺ shelved).
  const [shelveFor, setShelveFor] = useState(null); // { title, units:[{vin,size,noBox}] } | null
  const [shelfCode, setShelfCode] = useState('');
  const [shelfInfo, setShelfInfo] = useState(null); // resolved location | { error } | null
  const [shelveBusy, setShelveBusy] = useState(false);
  const [shelveCam, setShelveCam] = useState(false);
  const [boxFound, setBoxFound] = useState(() => new Set()); // no-box VINs the user confirmed now have a box
  // A finalized (sold/shipped) unit can't be shelved/reactivated (anti double-sell,
  // mirrors TERMINAL_STATUSES on the server); exclude it from put-away.
  const isTerminal = (s) => s === 'sold' || s === 'shipped';
  const shelvable = (r) => !r.location_code && !isTerminal(r.status);
  const searchRef = useRef(null);
  const isMobile = useMediaQuery('(max-width: 768px)');

  // detail
  const [detail, setDetail] = useState(null); // { item, events }
  // A scanned 1ID sticker that matches no pair. `vin_stock` still knows it, so instead
  // of a bare "No item found" the detail view answers the question the scan was
  // actually asking: is this sticker already on a shoe, or still on the roll?
  const [sticker, setSticker] = useState(null); // { vin, loading } | { vin, state, … } | { vin, error }
  const [detailPhotos, setDetailPhotos] = useState(null); // SKU listing photos (view/delete)
  const [photoBusy, setPhotoBusy] = useState('');         // angle currently being deleted
  const [photoDl, setPhotoDl] = useState(false);          // download in flight
  const [note, setNote] = useState('');
  const [statusNote, setStatusNote] = useState(''); // optional reason saved with a status change
  const [detailStatusDraft, setDetailStatusDraft] = useState(null); // staged status/tag — applied only on Save
  const [customTag, setCustomTag] = useState(''); // free-text custom tag being typed
  const [busy, setBusy] = useState(false);
  useUnsavedGuard(Object.keys(statusDrafts).length > 0 || !!detailStatusDraft); // guard staged status edits

  async function load(over = {}) {
    setLoading(true); setError(''); setSel(new Set()); setExpanded(new Set()); setHist({});
    const f = { q, from, to, supplier, status, intake, site, ledger: ledgerF, ...over };
    const params = {};
    if (f.q) params.q = f.q;
    if (f.from) params.from = f.from;
    if (f.to) params.to = f.to;
    if (f.supplier) params.supplier = f.supplier;
    if (f.status) params.status = f.status;
    if (f.intake) params.kind = f.intake;
    if (f.site) params.site = f.site;
    if (f.ledger) params.ledger = f.ledger;
    lastParams.current = params;
    const seq = ++loadSeq.current;
    try {
      const res = await api.itemsQuery(params);
      if (seq !== loadSeq.current) return;
      setData(res);
      // Every UPC searched here is written back to the stock it belongs to. Plenty
      // of our pairs have no UPC at all — old stock, in-store buys, and everything
      // whose borrowed code was cleared in the 2026-09-03 repair — so the pairs
      // this code names are often sitting right there, unsearchable by it. Runs on
      // a hit too, not just an empty result: the same size received in two boxes
      // can have the code on one and nothing on the other.
      if (isUpcCode(String(f.q || '').trim())) await fillUpcGap(String(f.q).trim(), params);
    } catch (err) { if (err.unauthorized) return onSignOut(); if (seq === loadSeq.current) setError(err.message); }
    finally { if (seq === loadSeq.current) setLoading(false); }
  }
  // Best-effort, and deliberately quiet when it finds nothing: this runs off an
  // ordinary search, so a code the catalogue can't place must not look like a
  // failure. Nothing is written here — the server answers with the shoe it thinks
  // the code names and a person confirms it (`UpcCheck`), because the catalogue is
  // sometimes wrong about which product a barcode belongs to. See
  // api/items/backfill-upc.js.
  async function fillUpcGap(upc, params) {
    try {
      const r = await api.backfillUpc(upc);
      if (r?.confirm) setUpcCheck({ ...r.confirm, params });
    } catch { /* the search still stands on its own */ }
  }
  async function confirmUpcCheck() {
    const c = upcCheck;
    if (!c) return;
    setUpcBusy(true);
    try {
      const r = await api.backfillUpc(c.upc, { sku: c.sku, size: c.size });
      setUpcCheck(null);
      if (!r?.updated) return;
      // Re-run the search so the pairs the code names actually answer to it now.
      setData(await api.itemsQuery(c.params));
      setNotice(`UPC ${c.upc} saved to ${r.updated} pair${r.updated === 1 ? '' : 's'} · ${r.sku} US ${r.size}`);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setUpcCheck(null); setError(err.message);
    } finally { setUpcBusy(false); }
  }
  // A search with no dates in the URL is a search of the whole inventory — that is what
  // `submit()` does (it clears the window), and it is what Home's find box hands over.
  // Without this the page would restore `?q=` inside the default week, so a refresh
  // after a search, or a search started from Home, found only this week's arrivals.
  // `?period=all` is the same thing said out loud ("All time" on the date bar): no dates
  // travel in the URL for it, so it has to be read here or a refresh lands on this week.
  useEffect(() => {
    if (readParam('period') === 'all' || (readParam('q') && !readParam('from') && !readParam('to'))) {
      setPeriodMode('all'); setFrom(''); setTo(''); load({ from: '', to: '' });
    } else load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // LIVE (docs/context/live-updates.md). The list re-reads the search that is ON SCREEN
  // (`lastParams`, not the half-typed box) whenever a unit or its batch is written, and
  // swaps rows only when they changed — selection, open accordions, size chips and
  // staged status drafts are all keyed by VIN and survive it. Held while this person has
  // anything in flight or a modal open over the list, so nothing moves under a decision.
  const lastParams = useRef(null);
  // The newest list request wins. A slow answer to an OLDER view (dates changed twice in a
  // row) used to land last and replace the list while the controls showed the newer view (Codex QA).
  const loadSeq = useRef(0);
  const detailSeq = useRef(0);
  const listBusy = loading || bulkOpen || bulkBusy || !!removing || !!shelveFor || !!upcCheck
    || !!savingStatusVin || Object.keys(statusDrafts).length > 0 || !!labels;
  useLive(['items', 'batches', 'product_photos'], async () => {
    if (!lastParams.current) return;
    const res = await api.itemsQuery(lastParams.current);
    setData((cur) => (JSON.stringify(cur) === JSON.stringify(res) ? cur : res));
  }, { mount: false, minGap: 5000, paused: mode !== 'list' || listBusy });
  // ON HAND / COMMITTED / AVAILABLE (order ledger; inventory.md). `data.ledger` is only in the
  // list's answer where the ledger is on, so where it is off nothing below asks for anything.
  // One read for every shoe on the list; read again when the list's shoes change, and live when
  // an order, a scan-out or a pair changes.
  const ledgerOn = !!data?.ledger?.on;
  const skuKey = useMemo(() => (ledgerOn ? [...new Set((data?.rows || []).map((r) => r.sku).filter(Boolean))].sort().join('\n') : ''), [ledgerOn, data]);
  const stockSeq = useRef(0);
  // A read of the numbers that FAILED must not look like "no numbers" (first read) or like numbers
  // that are up to date (a later read): the page says so, with a way to try again.
  const [stockError, setStockError] = useState('');
  async function loadStock() {
    if (!skuKey) { stockSeq.current += 1; setStock(null); setStockError(''); return; }
    const seq = ++stockSeq.current;
    let r;
    try { r = await api.itemsStock(skuKey.split('\n')); }
    catch (err) {
      if (err.unauthorized) throw err;
      if (seq === stockSeq.current) setStockError(err.message || 'No answer came back from the server.');
      return;
    }
    if (seq !== stockSeq.current) return;
    setStockError('');
    setStock((cur) => (JSON.stringify(cur) === JSON.stringify(r.shoes) ? cur : (r.on ? r.shoes : null)));
  }
  useEffect(() => { loadStock().catch((err) => { if (err.unauthorized) onSignOut(); }); }, [skuKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['order_units', 'order_ledger_orders', 'scan_outs', 'items'], async () => {
    // Under a ledger filter the LIST itself depends on the orders, so it is read again too.
    if (lastParams.current?.ledger && !listBusy) {
      const res = await api.itemsQuery(lastParams.current);
      setData((cur) => (JSON.stringify(cur) === JSON.stringify(res) ? cur : res));
    }
    await loadStock();
  }, { mount: false, minGap: 3000, paused: mode !== 'list' || !ledgerOn });
  // The open unit's detail (status, shelf, history) — held while a status is staged or
  // the SKU/size correction is open, so a draft is never replaced under the person.
  useLive(['items', 'item_events', 'locations', 'batches', 'item_payout_snapshots'], async () => {
    const v = detail?.item?.vin;
    if (!v) return;
    const d = await api.itemLookup(v);
    setDetail((cur) => (cur?.item?.vin !== v || JSON.stringify(cur) === JSON.stringify(d) ? cur : d));
  }, { mount: false, paused: mode !== 'detail' || !detail?.item?.vin || !!detailStatusDraft || busy || skuEdit || sizeEdit || !!removing || !!unsell });
  useEffect(() => {
    let cancelled = false;
    api.suppliers()
      .then(({ suppliers }) => { if (!cancelled && suppliers?.length) setSupplierOptions(suppliers); })
      .catch(() => { /* keep the static fallback */ });
    return () => { cancelled = true; };
  }, []);
  // Keep the search box focused in list mode so a scanner gun types into it.
  useEffect(() => { if (mode === 'list' && !showCam) searchRef.current?.focus(); }, [mode, showCam, data]);

  // Opened from another page (e.g. Recent batches → a VIN): jump to its detail.
  useEffect(() => {
    if (openVin) { openDetail(openVin); onConsumedVin?.(); }
  }, [openVin]); // eslint-disable-line react-hooks/exhaustive-deps
  // A refresh inside a pair's detail comes back to that pair, not the list: the open
  // VIN rides in `?vin=` (written by openDetail, cleared by backToList). Read once on
  // mount; it is only a pointer — the record is re-fetched, never trusted from the URL.
  useEffect(() => {
    const v = readParam('vin');
    if (v && !openVin) openDetail(v);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Device Back button: close a modal/camera, else leave the detail view, else
  // fall through to the app (→ home).
  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => {
      if (shelveFor) { if (!shelveBusy) closeShelve(); return true; }
      if (bulkOpen) { setBulkOpen(false); return true; }
      if (committed) { setCommitted(null); return true; }
      if (showPrefs) { setShowPrefs(false); return true; }
      if (labels) { setLabels(null); return true; }
      if (showCam) { setShowCam(false); return true; }
      if (mode === 'detail') { backToList(); return true; }
      return false;
    };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, bulkOpen, showPrefs, labels, showCam, mode, shelveFor, shelveBusy, committed]);

  // One box for everything: a scanned/typed VIN opens its detail; anything else
  // searches the whole inventory (dates cleared so search isn't limited to today).
  function submit() {
    const v = q.trim();
    if (!v) return;
    // Looks like a VIN: our two series (SBM-YYMMDD-… / SBM-R-…) plus the legacy
    // SB-100001 barcodes. isVinCode has to be asked FIRST — the loose pattern below
    // wants a digit right after the letters, so it misses every roll sticker.
    if (isVinCode(v) || /^s[a-z]*-?\d/i.test(v)) {
      if (rapid) { addScan(v); return; }
      openDetail(v); setQ(''); return;
    }
    // Text search (incl. a shelf code → shelf contents): clear the date window so
    // it isn't limited to today, but keep the query visible so it can be refined.
    // The date bar says so ("All time"), rather than still showing "Week" over a list
    // that is no longer this week's.
    setPeriodMode('all'); setFrom(''); setTo(''); load({ q: v, from: '', to: '' });
  }
  // Route a camera scan: a VIN opens its detail; a shelf barcode searches that
  // shelf's contents; anything else falls back to a text search.
  function routeScan(code) {
    const c = String(code).trim();
    // A shelf barcode is a search either way — it isn't a pair, so it has nothing to add
    // to a scan list. It closes the camera because the answer is the table below.
    if (isLocationCode(c)) { setShowCam(false); setQ(c); setPeriodMode('all'); setFrom(''); setTo(''); load({ q: c, from: '', to: '' }); return; }
    if (rapid) { addScan(c, { fromCamera: true }); return; }
    openDetail(c);
  }
  function viewToday() {
    setQ(''); setFrom(today); setTo(today); setSupplier(''); setStatus(''); setIntake('');
    setPeriodMode('day'); setAnchor(new Date());
    setSite(''); setLedgerF('');
    load({ q: '', from: today, to: today, supplier: '', status: '', intake: '', site: '', ledger: '' });
  }
  // Calendar-style navigation: switch period (day/week/month) or step ‹ / › and
  // immediately load that range — no Apply needed.
  //
  // **The search survives.** This used to clear `q`, on the theory that searching and
  // browsing-by-date are separate modes — but the server has always taken both at once
  // (`load` merges them into one query), so all the clearing did was throw away what
  // the user had typed the moment they tried to narrow it by date. Searching still
  // widens the date window to "all dates" (see the text-search path above), which is
  // the half of that idea worth keeping: a SKU scoped to today usually finds nothing.
  // Going the other way is a deliberate narrowing and has to be honoured.
  function gotoPeriod(mode, a) {
    const [s, e] = periodRange(mode, a);
    const fs = ymd(s); const es = ymd(e);
    setPeriodMode(mode); setAnchor(a); setFrom(fs); setTo(es);
    load({ from: fs, to: es });
  }

  // "All time" (owner, 2026-11-21): no date filter at all, so a SKU or a shoe's name is
  // searched across everything ever received. The search, supplier and status stay.
  function gotoAllTime() {
    setPeriodMode('all'); setFrom(''); setTo('');
    load({ from: '', to: '' });
  }

  async function openDetail(vin) {
    const v = String(vin).trim();
    if (!v) return;
    setMode('detail'); setDetail(null); setDetailPhotos(null); setError(''); setShowCam(false); setSticker(null);
    writeParam('vin', v);
    setDetailStatusDraft(null); setCustomTag(''); setStatusNote(''); // reset staged status for the new item
    const seq = ++detailSeq.current; // two scans in a row: only the newest answer is shown
    try { const d = await api.itemLookup(v); if (seq !== detailSeq.current) return; setDetail(d); loadDetailPhotos(d.item?.sku); }
    catch (err) {
      if (err.unauthorized) return onSignOut();
      if (seq !== detailSeq.current) return;
      // No pair wears this number. If it's a pre-printed 1ID sticker that is the
      // expected answer, not an error — say which state it's in instead.
      // Only a 404: a lookup that failed is an error, not a statement about the sticker.
      if (isRollVin(v) && err.status === 404) return lookupSticker(v.toUpperCase());
      setError(err.message);
    }
  }
  // Sticker stock lookup, only reached when the item lookup found nothing.
  async function lookupSticker(vin) {
    setSticker({ vin, loading: true });
    try { const r = await api.checkVin(vin); setSticker({ vin, ...r }); }
    catch (err) {
      if (err.unauthorized) return onSignOut();
      setSticker({ vin, error: err.message || 'Could not check that sticker.' });
    }
  }
  // Listing photos for the open item's SKU (view + delete; warehouse/admin).
  async function loadDetailPhotos(sku) {
    setDetailPhotos(null);
    if (!sku) { setDetailPhotos([]); return; }
    try { const { photos } = await api.photoList(sku); setDetailPhotos(photos || []); }
    catch { setDetailPhotos([]); }
  }
  async function deleteDetailPhoto(sku, angle) {
    setPhotoBusy(angle); setError('');
    try { await api.photoRemove(sku, angle); await loadDetailPhotos(sku); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setPhotoBusy(''); }
  }
  async function downloadDetailPhotos(sku) {
    setPhotoDl(true); setError('');
    try {
      const { blob, filename } = await api.photoDownload(sku);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setPhotoDl(false); }
  }
  function backToList() { setMode('list'); setDetail(null); setSticker(null); setError(''); writeParam('vin', ''); load(); }

  // Report: status edits are staged in statusDrafts and only persisted on Save.
  const setStatusDraft = (vin, status) => setStatusDrafts((d) => ({ ...d, [vin]: status }));
  async function saveRowStatus(vin, current) {
    if (!canEditStock) return;
    const status = statusDrafts[vin];
    if (!status || status === current) return;
    setSavingStatusVin(vin); setError('');
    try {
      const res = await api.itemEvent(vin, 'status_change', { status });
      // Merge the server's updated item so cascades (e.g. sold → sync flags
      // cleared) reflect in the row immediately, not just the status text.
      const u = res?.item || {};
      setData((d) => (d ? { ...d, rows: d.rows.map((r) => (r.vin === vin ? {
        ...r, status,
        added_to_intel_inv: u.added_to_intel_inv ?? r.added_to_intel_inv,
        synced_alias: u.synced_alias ?? r.synced_alias,
        synced_stockx: u.synced_stockx ?? r.synced_stockx,
        synced_shopify: u.synced_shopify ?? r.synced_shopify,
      } : r)) } : d));
      setStatusDrafts((d) => { const n = { ...d }; delete n[vin]; return n; }); // clear → Save disabled again
      setHist((h) => { const n = { ...h }; delete n[vin]; return n; }); // reload history on next expand
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setSavingStatusVin(null); }
  }
  // 🚫 Not sellable (inbound-issues.md): the pair stays in inventory — still counted as
  // received on its PO, so reconciliation does not move — but is held off listing, and PH
  // gets a case to claim it with. The other choice here, Remove pairs, DELETES it.
  async function markUnsellable(units, note) {
    const r = await api.markNotSellable(units.map((u) => u.vin), note);
    const good = (r.results || []).filter((x) => x.ok);
    const bad = (r.results || []).filter((x) => !x.ok);
    setNotice(`${good.length} pair${good.length === 1 ? '' : 's'} marked NOT sellable${good.length ? ` (case ${good.map((x) => `#${x.caseId}`).join(', ')}) — held off listing, PH was told` : ''}.`
      + (bad.length ? ` Not marked: ${bad.map((x) => `${x.vin} — ${x.error}`).join('; ')}.` : ''));
    setUnsell(null); setSel(new Set());
    // Marked from the pair's own page: stay on it and show its new state (held, with the case).
    if (mode === 'detail' && detail?.item?.vin) openDetail(detail.item.vin); else load();
  }
  const unsellModal = unsell && (
          <FormModal title={`Mark ${unsell.length === 1 ? unsell[0].vin : `${unsell.length} pairs`} NOT sellable`}
            message={`${unsell.length === 1 ? 'This pair stays' : 'These pairs stay'} in inventory and still count${unsell.length === 1 ? 's' : ''} as received on the PO (reconciliation does not change), but will NOT be listed. The PH team gets a case to claim ${unsell.length === 1 ? 'it' : 'them'} from the supplier.${unsell.length > 1 ? ` Pairs: ${unsell.map((u) => u.vin).join(', ')}.` : ''}`}
            submitLabel="Mark not sellable" fields={[{ name: 'note', label: 'What is wrong', type: 'textarea', required: true, maxLength: 300, placeholder: 'e.g. two left shoes, one discoloured' }]}
            onClose={() => setUnsell(null)}
            onSubmit={async (v) => { try { await markUnsellable(unsell, v.note); } catch (e) { if (e.unauthorized) return onSignOut(); throw e; } }} />
  );
  // A removal deletes rows, so nothing local can be patched — reload from the server
  // and say what happened, including anything the server refused (sold/shipped).
  function onRemoved(res) {
    setRemoving(null);
    const gone = res?.deleted?.length || 0;
    const kept = res?.blocked?.length || 0;
    setNotice(`${gone} pair${gone === 1 ? '' : 's'} removed${kept ? ` — ${kept} refused (already sold/shipped)` : ''}.`);
    setSel(new Set());
    // Removed from the pair's own page: that pair no longer exists, so go back to the list
    // (which reloads). If the server refused it (sold/shipped), stay and show why.
    if (mode === 'detail' && gone) backToList(); else load();
  }

  // Report: bulk status change over the selected VINs.
  async function applyBulkStatus() {
    if (!canEditStock) return;
    setBulkBusy(true); setError('');
    try { await api.bulkStatus([...sel], bulkStatusSel); setBulkOpen(false); load(); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBulkBusy(false); }
  }

  /* ----- Move to shelf (put-away) ----- */
  function openShelve(items, title) {
    if (!canEditStock) return;
    const units = items.map((r) => ({ vin: r.vin, size: r.size, noBox: r.status === 'no_box' || r.with_box === false }));
    if (!units.length) return;
    setShelveFor({ title, units });
    setShelfCode(''); setShelfInfo(null); setShelveCam(false); setBoxFound(new Set());
  }
  function closeShelve() {
    setShelveFor(null); setShelfCode(''); setShelfInfo(null); setShelveBusy(false); setShelveCam(false); setBoxFound(new Set());
  }
  const toggleBoxFound = (vin) => setBoxFound((s) => { const n = new Set(s); n.has(vin) ? n.delete(vin) : n.add(vin); return n; });
  // Resolve a scanned/typed shelf code so we can show its name before committing.
  async function lookupShelf(code) {
    const c = String(code || '').trim().toUpperCase();
    setShelfCode(c); setShelfInfo(null);
    if (!isLocationCode(c)) return;
    try { const { location } = await api.locationLookup(c); setShelfInfo(location); }
    catch (err) { if (err.unauthorized) return onSignOut(); setShelfInfo({ error: err.message || 'Unknown shelf.' }); }
  }
  function shelfScan(raw) {
    setShelveCam(false);
    const c = String(raw || '').trim().toUpperCase();
    if (isLocationCode(c)) lookupShelf(c);
    else setShelfInfo({ error: `“${c}” isn’t a shelf barcode.` });
  }
  async function doShelve() {
    if (!shelveFor) return;
    const code = shelfCode.trim().toUpperCase();
    if (!isLocationCode(code)) { setShelfInfo({ error: 'Scan or enter a valid shelf code.' }); return; }
    setShelveBusy(true); setError('');
    try {
      const res = await api.shelveItems(code, shelveFor.units.map((u) => ({ vin: u.vin, nowHasBox: u.noBox ? boxFound.has(u.vin) : true })));
      // A no-box unit whose box wasn't confirmed is refused (can't shelve a boxless
      // shoe). If ANYTHING landed we close; otherwise keep the modal open to explain.
      if (!res.updated) {
        setShelfInfo({ error: res.noBoxBlocked
          ? `A no-box shoe can’t go on a shelf. Tick “Box found now” for any that now have a box, or resolve them in the No Box queue first.`
          : 'Nothing was shelved — those units may have just been sold/shipped. Refresh and retry.' });
        return;
      }
      const skipped = shelveFor.units.length - res.updated;
      closeShelve(); setSel(new Set());
      if (res.noBoxBlocked > 0) setError(`Shelved ${res.updated} · ${res.noBoxBlocked} refused — still no box (resolve in the No Box queue).`);
      else if (skipped > 0) setError(`Shelved ${res.updated} — skipped ${skipped} (already sold/shipped).`);
      // Refresh so the moved units show their shelf + flip to In Stock.
      if (mode === 'detail' && detail?.item?.vin) await openDetail(detail.item.vin);
      else load();
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setShelfInfo({ error: err.message || 'Could not shelve these units.' });
    } finally { setShelveBusy(false); }
  }

  // Accordion: toggle a row open/closed; the first time it opens, lazily fetch
  // that item's audit notes & history (keeps the list query light).
  // A size chip on a row or in its detail: open the row if it's closed, and narrow it
  // to that size (or widen it back if that size was already picked).
  function pickSize(g, size) {
    setSizePick((p) => (p[g.key] === size ? { ...p, [g.key]: null } : { ...p, [g.key]: size }));
    if (!expanded.has(g.key)) toggleRow(g.key);
  }
  function toggleRow(vin) {
    setExpanded((s) => { const n = new Set(s); n.has(vin) ? n.delete(vin) : n.add(vin); return n; });
    if (hist[vin]) return;
    setHist((h) => ({ ...h, [vin]: { loading: true } }));
    api.itemLookup(vin)
      .then((d) => setHist((h) => ({ ...h, [vin]: { loading: false, events: d.events || [] } })))
      .catch((err) => {
        if (err.unauthorized) return onSignOut();
        setHist((h) => ({ ...h, [vin]: { loading: false, error: err.message } }));
      });
  }

  const STATUS = STATUSES.map((s) => s.key);
  // The currently-staged status/tag for the open item (defaults to its real
  // status until the user picks a preset or types a custom tag).
  const draftStatus = detailStatusDraft ?? statusPick(detail?.item?.status) ?? null;
  const stageStatus = (s) => {
    setDetailStatusDraft(s); setCustomTag('');
  };
  const stageCustomTag = () => { const v = customTag.trim(); if (v) setDetailStatusDraft(v); };
  const clearStatusDraft = () => { setDetailStatusDraft(null); setCustomTag(''); };
  // Persist the staged status/tag — only runs when the user hits Save.
  async function saveItemStatus() {
    if (!canEditStock) return;
    if (!detail) return;
    const s = draftStatus;
    if (!s || s === detail.item.status) return;
    const reason = statusNote.trim();
    setBusy(true); setError('');
    try {
      setDetail(await api.itemEvent(detail.item.vin, 'status_change', { status: s, from: detail.item.status, note: reason || undefined }));
      setStatusNote(''); setDetailStatusDraft(null); setCustomTag('');
    }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBusy(false); }
  }
  async function submitNote() {
    if (!canEditStock) return;
    const text = note.trim();
    if (!text || !detail) return;
    setBusy(true); setError('');
    try { setDetail(await api.itemEvent(detail.item.vin, 'note', { text })); setNote(''); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBusy(false); }
  }

  // Shared "Move to shelf" modal — used from the list (group/bulk) and the
  // item detail view, so it's rendered in both returns below.
  const shelveModal = shelveFor && (
    <div className="modal-overlay" onClick={() => !shelveBusy && closeShelve()}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Move to shelf — {shelveFor.units.length} unit{shelveFor.units.length === 1 ? '' : 's'}</h3>
        {shelveFor.title && <p className="muted sm" style={{ marginTop: '-4px' }}>{shelveFor.title}</p>}
        <div className="searchrow mt">
          <input autoFocus placeholder="Scan or type shelf barcode (e.g. MNH-WH-A2-04)…" value={shelfCode}
            autoCapitalize="characters" disabled={shelveBusy}
            onChange={(e) => setShelfCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); lookupShelf(shelfCode); } }} />
          <button type="button" className={`btn ${shelveCam ? 'primary' : 'ghost'}`} onClick={() => setShelveCam((v) => !v)} title="Scan with camera"><Icon name="camera" /></button>
        </div>
        {shelveCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            <CameraScanner mode="vin" onDetected={shelfScan} onClose={() => setShelveCam(false)}
              zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
          </Suspense>
        )}
        {shelfInfo && (shelfInfo.error
          ? <div className="error sm mt">{shelfInfo.error}</div>
          : <div className="shelve-resolved mt"><Icon name="pin" /> {shelfInfo.warehouse ? `${shelfInfo.warehouse} · ` : ''}{shelfInfo.label || shelfInfo.code}{shelfInfo.active === false ? ' — inactive' : ''}</div>)}
        {shelveFor.units.some((u) => u.noBox) && (
          <div className="shelve-nobox-note mt"><Icon name="nobox" /> Some of these were bought <b>without a box</b>. A no-box shoe can’t go on a shelf — tick <b>Box found now</b> for any that now have one, or resolve the rest in the No Box queue.</div>
        )}
        <div className="inv-units mt">
          <div className="inv-history-title">Placing these units</div>
          {shelveFor.units.map((u) => (
            <div className={`inv-unit-row ${u.noBox && !boxFound.has(u.vin) ? 'blocked' : ''}`} key={u.vin}>
              <span className="vin">{u.vin}</span>
              <span className="muted sm">{u.size ? `US ${u.size}` : '—'}</span>
              {u.noBox && (
                <label className="check-pill sm shelve-boxfound"><input type="checkbox" checked={boxFound.has(u.vin)} onChange={() => toggleBoxFound(u.vin)} /> Box found now</label>
              )}
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <button className="btn ghost" onClick={closeShelve} disabled={shelveBusy}>Cancel</button>
          <button className="btn primary" onClick={doShelve} disabled={shelveBusy || !isLocationCode(shelfCode)}>
            {shelveBusy ? 'Shelving…' : `Shelve ${shelveFor.units.length} here`}
          </button>
        </div>
      </div>
    </div>
  );

  // (A hook, so it sits ABOVE the detail view's early return.)
  // A link that names a size (`?q=<SKU>&size=10`, from Sold Pairs): once the search has answered,
  // open each row that has that size, narrowed to it. Done ONCE — after that the chips are the
  // person's own, and "Show all" or another size chip is one click away.
  const sizeFromLink = useRef(readParam('size'));
  useEffect(() => {
    const want = sizeFromLink.current;
    const list = data?.rows || [];
    if (!want || !list.length) return;
    sizeFromLink.current = '';
    const same = (v) => String(v ?? '').trim().replace(/^us\s*/i, '').replace(/\s+/g, '').toLowerCase();
    for (const g of groupPhRows(list)) {
      const hit = (g.sizes || []).find((z) => same(z.size) === same(want));
      if (hit && sizePick[g.key] !== hit.size) pickSize(g, hit.size);
    }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // THE "?" GUIDE (page-guide.md): what this screen shows now -> one key (src/lib/help/inventory.js).
  // A scan gun types into the page, so a scan made while the guide is open closes the guide and
  // is reported - it is never swallowed and never lands in a field the person cannot see.
  const [guideShut, setGuideShut] = useState(0);
  const guideDialogs = [labels, removing, unsell, shelveFor, bulkOpen, showPrefs, skuEdit, sizeEdit, upcCheck, lightbox, committed].filter(Boolean).length;
  const guide = (
    <PageGuide name="Inventory" help={inventoryHelpFor(canEditStock, ledgerOn)} tour={inventoryTourFor(canEditStock, ledgerOn)} fallback={inventoryFallback(canEditStock)} closeSignal={guideShut + guideDialogs}
      onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); setNotice('The guide was open, so that scan was not taken. Scan it again.'); } }}
      helpKey={inventoryHelpKey({
        mode, loading, error: !!error, canEdit: canEditStock,
        hasData: !!data, count: data?.rows?.length || 0, capped: !!data?.capped, rapid, camera: showCam,
        ticked: sel.size, staged: Object.keys(statusDrafts).length > 0, openLines: expanded.size,
        sticker: sticker ? { loading: !!sticker.loading, error: !!sticker.error, state: sticker.state, item: !!sticker.item } : null,
        ledger: ledgerOn, ledgerFilter: (ledgerOn && data?.ledger?.filter) || '', stockError: ledgerOn && !!stockError, leftFor: !!detail?.leftFor,
        hasDetail: !!detail, status: detail?.item?.status, stagedDetail: !!detail && !!draftStatus && draftStatus !== statusPick(detail.item.status),
      })} />
  );

  /* ----- detail view ----- */
  if (mode === 'detail') {
    const it = detail?.item;
    return (
      <div className="app">
        <TopBar title="Inventory" onHome={onHome} onSignOut={onSignOut}
          right={<button className="btn ghost sm" onClick={backToList}>← Back to list</button>} />
        {error && <div className="error mt">{error}</div>}
        {notice && <div className="notice mt">{notice}</div>}
        {skuEdit && it && (
          <SkuEditModal item={it} onClose={() => setSkuEdit(false)} onSignOut={onSignOut}
            onSaved={(r) => {
              setSkuEdit(false);
              setDetail({ item: r.item, events: r.events, provenance: r.provenance });
              loadDetailPhotos(r.item?.sku);
              setNotice(`${r.updated} pair${r.updated === 1 ? '' : 's'} changed to ${r.item?.sku}.${r.listed ? ` ${r.listed} of them ${r.listed === 1 ? 'is' : 'are'} listed to a store under the old code — tell PH.` : ''}`);
            }} />
        )}
        {sizeEdit && it && (
          <SizeEditModal item={it} onClose={() => setSizeEdit(false)} onSignOut={onSignOut}
            onSaved={(r) => {
              setSizeEdit(false);
              setDetail({ item: r.item, events: r.events, provenance: r.provenance });
              setNotice(`${r.updated} pair${r.updated === 1 ? '' : 's'} now size ${r.item?.size}.`
                + (r.upcCleared ? ' The box UPC was the old size’s and has been cleared.' : '')
                + (r.listed ? ` ${r.listed} of them ${r.listed === 1 ? 'is' : 'are'} listed to a store at the old size — tell PH.` : '')
                + ' Re-print the label.');
            }} />
        )}
        {sticker ? <StickerResult info={sticker} onOpenItem={openDetail} />
          : !detail ? (error
            ? <p className="muted">There is no pair with this 1ID in inventory. If it was removed, it is filed under Deleted. Use ← Back to list to keep working.</p>
            : <p className="muted">Loading…</p>) : (
          <>
            <div className="card result">
              <div className="result-grid">
                {it.image_url ? <img className="shoe-img" src={it.image_url} alt="" loading="lazy" /> : <div className="shoe-img placeholder">No image</div>}
                <div className="details">
                  <h2><CopyText text={it.name}>{it.name}</CopyText></h2>
                  <dl>
                    <div><dt>VIN</dt><dd><CopyText text={it.vin} className="vin">{it.vin}</CopyText>
                      {/* A SBM-R-… number came off a pre-printed roll sticker, so the sticker
                          itself is answered here too: it's on this pair, i.e. used. */}
                      {isRollVin(it.vin) ? <span className="sr-state used sm" title="Pre-printed 1ID sticker, in use on this pair">1ID · in use</span> : null}
                      {it.no_sticker ? <span className="sr-state sm" title="Received as pre-sell with no 1ID — nothing is stuck on this pair. It gets one on the Pre-sell page before it can be listed.">no 1ID on the pair · pre-sell</span> : null}</dd></div>
                    <div><dt>SKU</dt><dd><CopyText text={it.sku}>{it.sku || '—'}</CopyText>
                      {/* The code the catalogue chose off the box UPC is not always the
                          code on the box (a re-coded colourway keeps its barcode). */}
                      {canEditStock && (
                        <button type="button" className="btn ghost sm inv-cost-edit" title="Correct the style code"
                          onClick={() => setSkuEdit(true)}><Icon name="pencil" /></button>
                      )}
                    </dd></div>
                    {/* GS received as men's (receiving.md): the code + size the box says,
                        kept for the record — it's what to look for on the shelf. */}
                    {it.original_sku ? (
                      <div><dt>Box says</dt><dd><span className="mens-chip">GS</span> <CopyText text={it.original_sku}>{it.original_sku}</CopyText>
                        {it.original_size ? ` · size ${it.original_size}` : ''} <span className="muted sm">— received as men’s</span></dd></div>
                    ) : null}
                    <div><dt>UPC</dt><dd><CopyText text={it.upc}>{it.upc || '—'}</CopyText></dd></div>
                    {/* The size is the one fact at intake nobody can scan — a `size?` row is
                        typed off the tongue label. Correcting it here beats removing the
                        pair and receiving it again (inventory.md). */}
                    <div><dt>Size</dt><dd>{it.size || '—'}
                      {canEditStock && (
                        <button type="button" className="btn ghost sm inv-cost-edit" title="Correct the size"
                          onClick={() => setSizeEdit(true)}><Icon name="pencil" /></button>
                      )}
                    </dd></div>
                    {/* Blank is "not known", never $0.00 (costs.md). The pencil hands the
                        whole SKU to the Costs page — cost is set per size per shipment there. */}
                    <div><dt>Cost</dt><dd>
                      {it.cost != null ? `$${Number(it.cost).toFixed(2)}` : <span className="muted">no cost</span>}
                      {onOpenCosts && (it.sku || it.vin) && (
                        <button type="button" className="btn ghost sm inv-cost-edit" title="Edit the cost on the Costs page"
                          onClick={() => onOpenCosts(it.sku || it.vin)}><Icon name="pencil" /></button>
                      )}
                    </dd></div>
                    <div><dt>Status</dt><dd><StatusPill status={it.status} /></dd></div>
                    {/* Only a pair whose scan-out was tied to an order (order ledger): which order it left for. */}
                    {detail.leftFor ? (
                      <div><dt>Order</dt><dd data-testid="item-left-for">This pair left for {PLATFORM_LABEL[detail.leftFor.platform] || detail.leftFor.platform || 'an unknown platform'} order {detail.leftFor.order_no} on {PH_DATETIME.format(new Date(detail.leftFor.at))} EST.</dd></div>
                    ) : null}
                    <div><dt>Location</dt><dd>{itemSiteLabel(it)
                      ? <span className="loc-chip loc-chip--site" style={siteChip(itemSiteKey(it))} data-testid="item-site"><Icon name="pin" /> {itemSiteLabel(it)}</span>
                      : locationUnknown(it) ? <span className="loc-chip loc-chip--unknown" data-testid="item-site">{UNKNOWN_LOCATION}</span>
                      : <span className="muted">—</span>}</dd></div>
                    <div><dt>Batch</dt><dd>{it.batch_code || '—'}</dd></div>
                    <div><dt>Intake</dt><dd>{it.kind === 'rescale' ? `Rescaled${it.origin ? ` (${it.origin})` : ''}`
                      : it.kind === 'instore' ? `In-store${it.origin ? ` (${it.origin})` : ''}`
                        : it.kind === 'existing' ? `Existing stock${it.origin ? ` (${it.origin})` : ''}` : 'Received'}</dd></div>
                    <div><dt>Supplier</dt><dd>{it.supplier_name || '—'}</dd></div>
                    {/* The day THIS pair was scanned in (EST). A batch can stay open for
                        weeks — opened Nov 20, this box scanned Dec 5 — so the batch's date
                        is shown beside it only when the two differ. */}
                    <div><dt>Received</dt><dd>{pairReceived(it) || '—'}
                      {batchDay(it) && batchDay(it) !== pairReceived(it)
                        ? <span className="muted sm"> · batch {it.batch_code || ''} dated {batchDay(it)}</span> : null}</dd></div>
                    <div><dt>Price</dt><dd>{it.price != null ? `$${Number(it.price).toFixed(2)}` : '—'}</dd></div>
                    {/* Was this a good buy? (inbound-payout.md) — TWO ratings: the record of the day
                        the pair arrived, and today's, so a market that moved since is seen
                        without rewriting what the purchase was. Only real receiving, and only
                        when the server sent the block (undefined = an older server). */}
                    {detail.payout !== undefined && (!it.kind || it.kind === 'receiving') ? (
                      <ThenAndNow item={it} snap={detail.payout} criteria={criteria} ready={criteriaReady} onSignOut={onSignOut} />
                    ) : null}
                    <div><dt>Listed</dt><dd><SyncBadges item={it} /> <ShopifyCheckButton sku={it.sku} size={it.size} /></dd></div>
                  </dl>
                </div>
              </div>

              {canEditStock && (<>
              <h3 className="rows-title">Set status / tag</h3>
              {/* Pick a preset or type a custom tag. Nothing is saved until "Save". */}
              <div className="status-actions">
                {STATUS.map((s) => (
                  <button key={s} className={`btn sm ${draftStatus === s ? 'primary' : 'ghost'}`} disabled={busy} onClick={() => stageStatus(s)}>{statusLabel(s)}</button>
                ))}
              </div>
              <div className="custom-tag-row">
                <input className="custom-tag-input" placeholder="Custom tag…" value={customTag} maxLength={40} disabled={busy}
                  onChange={(e) => setCustomTag(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); stageCustomTag(); } }} />
                <button type="button" className="btn sm ghost" disabled={busy || !customTag.trim()} onClick={stageCustomTag}>Use tag</button>
              </div>
              <input className="status-reason" placeholder="Optional reason — saved with the status change (e.g. why it was returned)" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} />
              {draftStatus && draftStatus !== statusPick(it.status) && (
                <div className="status-save-row">
                  <span className="muted sm">Pending change → <StatusPill status={draftStatus} /></span>
                  <button className="btn primary sm" disabled={busy} onClick={saveItemStatus}>{busy ? 'Saving…' : 'Save'}</button>
                  <button className="btn ghost sm" disabled={busy} onClick={clearStatusDraft}>Cancel</button>
                </div>
              )}

              <h3 className="rows-title">Add note</h3>
              <form className="searchrow" onSubmit={(e) => { e.preventDefault(); submitNote(); }}>
                <input placeholder="Note about this item…" value={note} onChange={(e) => setNote(e.target.value)} />
                <button className="btn primary" disabled={busy || !note.trim()}>Add</button>
              </form>
              </>)}

              <div className="send"><button className="btn ghost wide" onClick={() => setLabels([{ vin: it.vin, sku: it.sku, size: it.size, name: it.name, upc: it.upc, colorway: it.colorway, gender: it.gender, withBox: it.with_box }])}><Icon name="print" /> Print this label</button></div>
              {/* The same two choices the list gives for a row, for someone who got here by
                  scanning the sticker: Remove DELETES this pair (filed under Deleted); Not
                  sellable KEEPS it, held off listing, with a case for PH. Not for a pair
                  that is already sold or shipped — the server refuses those. */}
              {it.status !== 'sold' && it.status !== 'shipped' && (
                <div className="send detail-pair-actions">
                  <button className="btn ghost danger" title="Deletes this pair and files it under Deleted"
                    onClick={() => setRemoving({ title: `${it.name || it.sku || 'This pair'} · ${it.vin}`, sku: it.sku, units: [it], exact: true, single: true })}>
                    Remove this pair…
                  </button>
                  {/* Not sellable opens a claim against a supplier delivery, so the server only
                      takes it for a received pair (inbound-issues/unsellable.js) — say so here
                      rather than let someone fill the form and be refused. */}
                  {(it.batch_id && (!it.kind || it.kind === 'receiving')) ? (
                    <button className="btn ghost inv-unsell" title="Keeps the pair in inventory (still counted as received on its PO) but holds it off listing and opens a case for the PH team"
                      onClick={() => setUnsell([it])}>
                      🚫 Not sellable…
                    </button>
                  ) : (
                    <button className="btn ghost inv-unsell" disabled title="Not sellable is only for pairs received from a supplier delivery. This pair is in-store, existing stock, rescale or has no batch — use Remove this pair instead.">
                      🚫 Not sellable — supplier deliveries only
                    </button>
                  )}
                  {/* A `title` cannot be read on a phone, so the reason is on the page too. */}
                  {!(it.batch_id && (!it.kind || it.kind === 'receiving')) && (
                    <p className="muted sm detail-pair-why">Not sellable is only for pairs received from a supplier delivery. To take this pair out of inventory, use Remove this pair.</p>
                  )}
                </div>
              )}
            </div>

            <div className="card">
              <h3 className="rows-title">Listing photos{detailPhotos?.length ? <span className="muted"> ({detailPhotos.length})</span> : null}</h3>
              {detailPhotos == null ? <p className="muted">Loading…</p> : !detailPhotos.length ? <p className="muted">No listing photos for this SKU.</p> : (
                <>
                  <div className="photos-grid">
                    {detailPhotos.map((p) => (
                      <div className="photos-cell" key={p.angle}>
                        <a href={p.url} target="_blank" rel="noreferrer" title={`Open ${p.angle} full size`}><img src={p.url} alt={p.angle} loading="lazy" /></a>
                        <span className="photos-angle">{p.angle}</span>
                        <button type="button" className="photos-del" title="Delete this photo" disabled={photoBusy === p.angle} onClick={() => deleteDetailPhoto(it.sku, p.angle)}>{photoBusy === p.angle ? '…' : '×'}</button>
                      </div>
                    ))}
                  </div>
                  <div className="send"><button className="btn ghost wide" disabled={photoDl} onClick={() => downloadDetailPhotos(it.sku)}><Icon name="download" /> {photoDl ? 'Preparing…' : (detailPhotos.length === 1 ? 'Download photo' : `Download all (${detailPhotos.length}) as ZIP`)}</button></div>
                </>
              )}
            </div>

            {/* Where it came from, before what happened to it. Same component on
                /ph/inventory — PH reads this page too and asks the same question. */}
            <div className="card">
              <h3 className="rows-title">Where it came from</h3>
              <Provenance p={detail.provenance} />
            </div>

            <div className="card">
              <h3 className="rows-title">History</h3>
              <div className="timeline">
                {detail.events.map((e) => (
                  <div className="tl-item" key={e.id}>
                    <div className="tl-dot" />
                    <div className="tl-body">
                      <HistoryLine event={e} onViewPhotos={setLightbox} />
                      {/* EST like everything else the server stamps — the page's own date
                          filter is EST, and PH (UTC+8) reads this page too. */}
                      <div className="muted sm">{PH_DATETIME.format(new Date(e.created_at))} EST</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
        {labels && <LabelSheet items={labels} onClose={() => setLabels(null)} />}
        {removing && <RemoveUnitsModal {...removing} onClose={() => setRemoving(null)} onDone={onRemoved} />}
        {unsellModal}
        {shelveModal}
        <PhotoLightbox photos={lightbox} onClose={() => setLightbox(null)} />
        {showPrefs && <PreferencesModal prefs={prefs} onCameraZoom={setCameraZoom} onRawVins={setRawVins} onClose={() => setShowPrefs(false)} />}
        {guide}
      </div>
    );
  }

  /* ----- list view ----- */
  const rows = data?.rows || [];
  // Merge by SKU + status (sizes aggregated), same as the PH report.
  //
  // A TRACKING NUMBER (or a batch code) is a question about a shipment, not about a shoe,
  // so its answer is laid out by where the pairs came in: one section per batch + box,
  // each with its own SKU rows. The same tracking number received twice then reads as two
  // sections side by side instead of one row with the pair count doubled. Keys carry the
  // section so a SKU in two batches keeps two independent rows (expand, size pick, status).
  const shipment = shipmentSearch(lastParams.current?.q, rows);
  const groups = !shipment ? groupPhRows(rows) : batchSections(rows).flatMap((sec) =>
    groupPhRows(sec.rows).map((g, i) => ({ ...g, key: `${sec.key}|${g.key}`, _head: i === 0 ? sec : null })));
  const groupItems = (g) => rows.filter((r) => g.vins.includes(r.vin));
  // The shoe's On hand / Committed / Available (null where the order ledger is off, or not read
  // yet). Every row of a shoe shows the shoe's numbers; only a row of held pairs (In Stock) puts
  // them on its size chips, so that a shipped or held-back pair is never read as "committed".
  const shoeOf = (g) => (ledgerOn && stock && g.sku ? stock[g.sku] || null : null);
  const openCommitted = (g) => (size) => setCommitted({ name: g.name, sku: g.sku, size });
  // A line shows the plain size chips. The numbers of each size are a table inside the open line.
  const sizeChips = (g) => <SizesQty sizes={g.sizes} active={sizePick[g.key] || null} onPick={(sz) => pickSize(g, sz)} />;
  const sizeTable = (g) => (shoeOf(g) && g.status === 'in_stock'
    ? <LedgerSizes sizes={g.sizes} shoe={shoeOf(g)} active={sizePick[g.key] || null} onPick={(sz) => pickSize(g, sz)} onCommitted={openCommitted(g)} />
    : sizeChips(g));
  // Picking a ledger filter is a question about every pair we hold, not about this week's
  // arrivals: like a search, it clears the date window (the date bar then says "All time").
  function pickLedgerFilter(v) {
    setLedgerF(v);
    if (v) { setPeriodMode('all'); setFrom(''); setTo(''); load({ ledger: v, from: '', to: '' }); } else load({ ledger: '' });
  }
  // Where a pair is, as shown: its warehouse location (last counted at, else received at —
  // itemSiteLabel), else the shelf it has (stock from before locations were recorded).
  const placeOf = (r) => itemSiteLabel(r) || (locationUnknown(r) ? UNKNOWN_LOCATION : null);
  const placesLabel = (list) => {
    const locs = [...new Set(list.map(placeOf).filter(Boolean))];
    return locs.length === 0 ? null : locs.length === 1 ? locs[0] : `${locs.length} locations`;
  };
  // Compact summary for a merged row: one place, "N locations", or null.
  const groupLoc = (g) => placesLabel(groupItems(g));
  // The chip's colour: the location's own when every pair of the group is at ONE saved
  // location; neutral for a shelf code or "N locations".
  const placesStyle = (list) => {
    const places = [...new Set(list.map(placeOf).filter(Boolean))];
    const keys = [...new Set(list.map(itemSiteKey))];
    return places.length === 1 && keys.length === 1 && keys[0] ? siteChip(keys[0]) : undefined;
  };
  const groupLocStyle = (g) => placesStyle(groupItems(g));
  const toggle = (vin) => setSel((s) => { const n = new Set(s); n.has(vin) ? n.delete(vin) : n.add(vin); return n; });
  const toggleAll = () => setSel((s) => (s.size === rows.length ? new Set() : new Set(rows.map((r) => r.vin))));
  const groupChecked = (g) => g.vins.every((v) => sel.has(v));
  const toggleGroup = (g) => setSel((s) => { const n = new Set(s); const all = g.vins.every((v) => n.has(v)); g.vins.forEach((v) => (all ? n.delete(v) : n.add(v))); return n; });
  const selectedItems = rows.filter((r) => sel.has(r.vin));
  const toggleUnit = (vin) => setSel((s) => { const n = new Set(s); if (n.has(vin)) n.delete(vin); else n.add(vin); return n; });
  // Remove exactly the ticked pairs — the modal lists them and counts nothing down.
  const removePicked = (units) => setRemoving({
    title: `${units.length} ticked pair${units.length === 1 ? '' : 's'}`,
    sku: [...new Set(units.map((u) => u.sku).filter(Boolean))].length === 1 ? units[0].sku : null,
    units, exact: true,
  });

  // Status change over a SKU group via bulk-status — every VIN, or only the picked
  // size's when the detail is narrowed (the label beside the control says which).
  async function saveGroupStatus(g, units = groupItems(g)) {
    if (!canEditStock) return;
    const status = statusDrafts[g.key];
    if (!status || status === g.status) return;
    setSavingStatusVin(g.key); setError('');
    try {
      await api.bulkStatus(units.map((r) => r.vin), status);
      setStatusDrafts((d) => { const n = { ...d }; delete n[g.key]; return n; });
      load();
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setSavingStatusVin(null); }
  }

  // Expanded detail for a SKU group — metrics, group status change, print all,
  // and a per-VIN units list (drill into any one for its full history).
  const invDetail = (g) => {
    const allItems = groupItems(g);
    // Narrowed to the picked size, if any. Everything below — the units list, shelf
    // location, and the print / shelve / remove actions with their counts — acts on
    // THIS set, so "Print labels (7)" after picking 7W means exactly those seven.
    const size = sizePick[g.key] || null;
    const gItems = size ? allItems.filter((r) => String(r.size) === String(size)) : allItems;
    const n = gItems.length;
    const locs = [...new Set(gItems.map(placeOf).filter(Boolean))];
    const locLabel = placesLabel(gItems);
    const ticked = gItems.filter((r) => sel.has(r.vin));
    const batches = [...new Set(gItems.map((r) => r.batch_code).filter(Boolean))];
    const suppliers = [...new Set(gItems.map((r) => r.supplier_name).filter(Boolean))];
    return (
    <div className="inv-detail">
      <dl className="inv-metrics">
        <div><dt>Date received</dt><dd>{receivedSpan(gItems) || '—'}</dd></div>
        <div><dt>Location</dt><dd>{locLabel ? <span className={`loc-chip ${locLabel === UNKNOWN_LOCATION ? 'loc-chip--unknown' : 'loc-chip--site'}`} style={placesStyle(gItems)} title={locs.join(', ')}>{locLabel !== UNKNOWN_LOCATION && <Icon name="pin" />} {locLabel}</span> : <span className="muted">—</span>}</dd></div>
        <div><dt>Cost</dt><dd>
          {g.cost != null ? `${g.costMixed ? '~' : ''}$${Number(g.cost).toFixed(2)}` : <span className="muted">no cost</span>}
          {onOpenCosts && g.sku && (
            <button type="button" className="btn ghost sm inv-cost-edit" title="Edit what these pairs cost, per size, on the Costs page"
              onClick={() => onOpenCosts(g.sku)}><Icon name="pencil" /></button>
          )}
        </dd></div>
        <div><dt>Supplier / Buyer</dt><dd>{suppliers.length > 1 ? suppliers.join(', ') : <>{g.supplier_name || '—'}{g.buyer_name ? ` / ${g.buyer_name}` : ''}</>}</dd></div>
        {/* A row here is every pair of the SKU in one status, so it can hold several
            batches. Saying so beats showing the first pair's batch as if it were all. */}
        <div><dt>Batches</dt><dd>{batches.length === 0 ? '—' : batches.length <= 3 ? batches.join(', ') : `${batches.length} batches`}</dd></div>
        <div><dt>Total units</dt><dd>{size ? <>{n} <span className="muted">of {g.qty} · size {size}</span></> : g.qty}</dd></div>
        <div className="inv-metrics-wide"><dt>Sizes</dt><dd>{sizeTable(g)}</dd></div>
        <div><dt>Price</dt><dd>{g.price != null ? `${g.priceMixed ? '~' : ''}$${Number(g.price).toFixed(2)}` : '—'}</dd></div>
        <div className="inv-metrics-wide"><dt>Listed / synced</dt><dd><SyncBadges item={g} /></dd></div>
      </dl>
      <div className="inv-actions">
        {canEditStock && (
          <>
            <label className="inv-status-edit">Status ({size ? `size ${size} · ${n}` : `all ${g.qty}`})
              <select value={statusDrafts[g.key] ?? g.status} onChange={(e) => setStatusDraft(g.key, e.target.value)}>
                {STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
            <button className="btn sm primary" disabled={(statusDrafts[g.key] ?? g.status) === g.status || savingStatusVin === g.key} onClick={() => saveGroupStatus(g, gItems)}>
              {savingStatusVin === g.key ? 'Saving…' : 'Save'}
            </button>
          </>
        )}
        <button className="btn sm ghost" onClick={() => setLabels(gItems)}><Icon name="print" /> Print labels ({n})</button>
        {/* Ticked some of these pairs? Then those are the ones to remove — by VIN, not by
            count. With none ticked it is the old "keep N of each size" (newest go first). */}
        {ticked.length > 0 ? (
          <button className="btn sm ghost danger" title="Deletes exactly the ticked pairs and files them under Deleted"
            onClick={() => removePicked(ticked)}>
            Remove ticked ({ticked.length})…
          </button>
        ) : (
          <button className="btn sm ghost danger" title="Correct the count — deletes pairs and files them under Deleted. To choose the exact VINs, tick them below first."
            onClick={() => setRemoving({ title: g.name || g.sku || 'Unknown shoe', sku: g.sku, units: gItems })}>
            Remove pairs…
          </button>
        )}
        {/* Not a delete: the pair stays counted on its PO, but is never listed. Ticked pairs,
            or the only pair when the row has one. */}
        {(ticked.length > 0 || gItems.length === 1) ? (
          <button className="btn sm ghost inv-unsell" title="Keeps the pair in inventory (still counted as received on its PO) but holds it off listing and opens a case for the PH team"
            onClick={() => setUnsell(ticked.length ? ticked : gItems)}>
            🚫 Not sellable{ticked.length ? ` (${ticked.length})` : ''}…
          </button>
        ) : (
          <button className="btn sm ghost inv-unsell" disabled title="Tick the pair(s) below first">🚫 Not sellable — tick the pairs first</button>
        )}
      </div>
      <div className="inv-units">
        <div className="inv-history-title">
          Units{size && <> · size {size} ({n})
            <button type="button" className="btn sm ghost inv-size-clear" onClick={() => pickSize(g, size)}>Show all {g.qty}</button></>}
        </div>
        {gItems.map((r) => (
          <div className={`inv-unit-row${sel.has(r.vin) ? ' ticked' : ''}`} key={r.vin}>
            <input type="checkbox" className="inv-unit-tick" checked={sel.has(r.vin)} onChange={() => toggleUnit(r.vin)} aria-label={`Select ${r.vin}`} />
            <CopyText text={r.vin} className="vin">{r.vin}</CopyText>
            <span className="muted sm">{r.size ? `US ${r.size}` : '—'}</span>
            {/* UPC lives on the UNIT, not the SKU group — it's per size. */}
            {r.upc ? <CopyText text={r.upc} className="muted sm" title={`Copy UPC ${r.upc}`}>UPC {r.upc}</CopyText> : null}
            {/* Which shipment this pair is from — the group mixes batches. */}
            {r.batch_code ? <span className="muted sm" title={r.tracking_number ? `Tracking ${r.tracking_number}` : undefined}>
              {r.batch_code}{r.box_number != null ? ` · box ${r.box_number}` : ''}{pairReceived(r) ? ` · ${pairReceived(r)}` : ''}</span> : null}
            {itemSiteLabel(r) ? <span className="loc-chip sm loc-chip--site" style={siteChip(itemSiteKey(r))} data-testid="unit-site"><Icon name="pin" /> {itemSiteLabel(r)}</span>
              : locationUnknown(r) ? <span className="loc-chip sm loc-chip--unknown" data-testid="unit-site">{UNKNOWN_LOCATION}</span> : null}
            <button className="btn sm ghost" onClick={() => openDetail(r.vin)}>Details →</button>
          </div>
        ))}
      </div>
    </div>
    );
  };

  return (
    <div className="app">
      <TopBar title="Inventory" onHome={onHome} onSignOut={onSignOut}
        right={<button className="btn ghost sm" onClick={() => setShowPrefs(true)} title="Preferences"><Icon name="gear" /></button>} />

      <div className="card">
        {/* One box: scan a VIN (gun or camera) to open it, or type to search. */}
        <form className="searchrow" data-guide="inv-search" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input ref={searchRef} placeholder="Scan a sticker — or search by keywords: name, SKU, UPC, batch, tracking #…" value={q}
            onChange={(e) => setQ(e.target.value)} autoCapitalize="characters" />
          {/* NEVER disabled: a form whose submit button is disabled ignores Enter, and a scan gun
              ends every scan with Enter - so a scan made while the list was still loading was
              dropped in silence (found by the page-guide QA, 2026-12-25). */}
          <button className="btn primary">Go</button>
          <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)} title="Scan with camera"><Icon name="camera" /> {showCam ? 'Close camera' : 'Scan with camera'}</button>
          {/* The mode toggle sits ON the scan row because that is the thing it changes:
              what the next scan does. `aria-pressed` rather than a checkbox — it is a
              two-state button, and it has to read as one to a screen reader. */}
          <button type="button" className={`btn ${rapid ? 'primary' : 'ghost'}`} aria-pressed={rapid}
            onClick={() => toggleRapid(!rapid)}
            title={rapid ? 'Scans open each pair again' : 'Keep scanning — build a list instead of opening each pair'}>
            <Icon name="refresh" /> Rapid scan{rapid ? ' · on' : ''}
          </button>
        </form>
        {showCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            {/* `continuous` only in rapid mode: otherwise the first scan navigates away
                and a scanner still decoding behind the detail view is just battery. */}
            <CameraScanner mode="vin" continuous={rapid} onDetected={routeScan} onClose={() => setShowCam(false)}
              zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
          </Suspense>
        )}
        {rapid && (
          <ScanSession rows={scans} onOpen={openDetail} onUndo={undoLastScan} onClear={clearScans} />
        )}

        <div className="cal-bar mt">
          <div className="seg cal-modes" role="group" aria-label="Date range">
            {[['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom'], ['all', 'All time']].map(([m, lbl]) => (
              <button key={m} type="button" className={`seg-btn ${periodMode === m ? 'on' : ''}`} aria-pressed={periodMode === m}
                onClick={() => (m === 'custom' ? setPeriodMode('custom') : m === 'all' ? gotoAllTime() : gotoPeriod(m, anchor))}>{lbl}</button>
            ))}
          </div>
          {periodMode === 'all' && <span className="muted sm cal-label" data-inv-alltime="">Every date — no date filter</span>}
          {periodMode !== 'custom' && periodMode !== 'all' && (
            <div className="cal-nav">
              <button type="button" className="btn ghost sm" onClick={() => gotoPeriod(periodMode, shiftAnchor(periodMode, anchor, -1))} aria-label="Previous">‹</button>
              <span className="cal-label">{periodLabel(periodMode, anchor)}</span>
              <button type="button" className="btn ghost sm" onClick={() => gotoPeriod(periodMode, shiftAnchor(periodMode, anchor, 1))} aria-label="Next">›</button>
              <button type="button" className="btn ghost sm" onClick={viewToday}>Today</button>
            </div>
          )}
        </div>

        <div className="report-filters mt">
          {periodMode === 'custom' && <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>}
          {periodMode === 'custom' && <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>}
          <label>Supplier
            <select value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">All</option>
              {supplierNames.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All</option>
              {/* "Pre-sell" is not a stored status: a held pair still spoken for by a pre-sale.
                  In Stock leaves those out, so they get their own choice (pre-sell.md). */}
              {STATUSES.flatMap((s) => [
                <option key={s.key} value={s.key}>{s.label}</option>,
                s.key === 'in_stock' && <option key="pre_sell" value="pre_sell">Pre-sell (held for an order)</option>,
              ])}
            </select>
          </label>
          <label>Location
            <select value={site} onChange={(e) => setSite(e.target.value)} data-testid="inv-site">
              <option value="">All</option>
              {siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              <option value="__unknown">{UNKNOWN_LOCATION}</option>
            </select>
          </label>
          <label>Intake
            <select value={intake} onChange={(e) => setIntake(e.target.value)}>
              <option value="">All</option>
              <option value="receiving">Received</option>
              <option value="rescale">Rescaled</option>
              <option value="instore">In-store</option>
              <option value="existing">Existing stock</option>
            </select>
          </label>
          {/* Only where the order ledger is on. Applied at once, on every date (see pickLedgerFilter). */}
          {ledgerOn && (
            <label data-guide="inv-orders-filter">Orders
              <select value={ledgerF} onChange={(e) => pickLedgerFilter(e.target.value)} data-testid="inv-ledger-filter">
                <option value="">All</option>
                <option value="committed">Has committed pairs</option>
                <option value="oversold">Oversold</option>
              </select>
            </label>
          )}
          <button className="btn primary" onClick={() => load()} disabled={loading}>{loading ? '…' : 'Apply filters'}</button>
        </div>
      </div>

      {error && <div className="error mt">{error}</div>}
      {notice && <div className="notice mt">{notice}</div>}
      <UpcCheck candidate={upcCheck} busy={upcBusy} onYes={confirmUpcCheck} onNo={() => setUpcCheck(null)} />

      {data && (
        <>
          {/* A list that stops at the cap must say so — "All time" with nothing typed is
              longer than one page of 2,000, and it must not read as the whole inventory. */}
          {data.capped && (
            <div className="notice" data-inv-capped="">Showing the first <b>{Number(data.limit).toLocaleString('en-US')}</b> pairs — more match. The totals below cover only these. Search a SKU or name, or pick a supplier, status or date, to see the rest.</div>
          )}
          {data.ledger?.filter && data.ledger.notListedCount > 0 && (
            <div className="notice" data-testid="inv-ledger-notlisted">
              {data.ledger.notListedCount === 1 ? '1 more shoe matches' : `${data.ledger.notListedCount} more shoes match`} “{data.ledger.filter === 'oversold' ? 'Oversold' : 'Has committed pairs'}” but {data.ledger.notListedCount === 1 ? 'has' : 'have'} no pair in this list: {data.ledger.notListed.join(', ')}{data.ledger.notListedCount > data.ledger.notListed.length ? ', and more' : ''}. An admin can see the orders that hold them on Order Ledger.
            </div>
          )}
          {ledgerOn && stockError && (
            <div className="notice" data-testid="inv-ledger-error" role="alert">
              The numbers “Unavailable”, “Committed”, “Available” and “On hand” could not be read ({stockError}).{' '}
              {stock ? 'The numbers on the lines are from the last read that worked, and may be old.' : 'No numbers are shown on the lines.'}{' '}
              <button type="button" className="btn ghost sm" onClick={() => loadStock().catch((err) => { if (err.unauthorized) onSignOut(); })}>↻ Try again</button>
            </div>
          )}
          <div className="batch-bar">
            <div className="batch-totals">
              <b>{data.totals.count}</b> items · <b>${data.totals.totalCost.toFixed(2)}</b>
              {Object.entries(data.totals.byStatus).map(([s, n]) => <span key={s} className="muted"> · {statusLabel(s)}: {n}</span>)}
            </div>
            <span className="report-actions">
              {canEditStock && <button className="btn sm ghost" disabled={!sel.size} onClick={() => setBulkOpen(true)}>Edit status{sel.size ? ` (${sel.size})` : ''}</button>}
              <button className="btn sm primary" disabled={!sel.size} onClick={() => setLabels(selectedItems)}><Icon name="print" /> Print {sel.size || ''} label{sel.size === 1 ? '' : 's'}</button>
              {/* Counted from the pairs still ON SCREEN, not from the tick set: a pair someone
                  else removed since stays in the set, and this number must be what is sent. */}
              <button className="btn sm ghost danger" disabled={!selectedItems.length} title="Deletes exactly the ticked pairs and files them under Deleted"
                onClick={() => removePicked(selectedItems)}>Remove ticked{selectedItems.length ? ` (${selectedItems.length})` : ''}…</button>
              <button className="btn sm ghost" disabled={!rows.length} onClick={() => downloadCSV(`inventory_${from || 'all'}_${to || ''}.csv`, toCSV(rows))}>Export CSV</button>
            </span>
          </div>
          <div className="card">
            {/* The empty state's two remedies both have to actually RUN. "Try this month"
                only set the segment — it never recomputed from/to or reloaded, so it lit
                up Month and handed back the same empty table. It routes through
                gotoPeriod like every other date control now, and "Show all dates" loads
                its own cleared range instead of waiting for Apply. */}
            {!rows.length ? (
              <p className="muted inv-empty">{periodMode === 'all' ? 'No items match.' : 'No items in this range.'}{' '}
                {periodMode !== 'month' && <button className="btn ghost sm" onClick={() => gotoPeriod('month', anchor)}>Try this month</button>}{' '}
                {periodMode !== 'all' && <button className="btn ghost sm" onClick={gotoAllTime}>Show all dates</button>}
                {' '}— or search a VIN / SKU above.
              </p>
            ) : isMobile ? (
              <div className="dcards">
                <label className="dcard-selectall"><input type="checkbox" checked={sel.size === rows.length && rows.length > 0} onChange={toggleAll} /> Select all ({rows.length} units)</label>
                {groups.map((g) => {
                  const open = expanded.has(g.key);
                  return (
                    <React.Fragment key={g.key}>
                    {g._head && <BatchHead sec={g._head} />}
                    <div className={`dcard ${open ? 'open' : ''}`}>
                      <div className="dcard-top">
                        <label onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={groupChecked(g)} onChange={() => toggleGroup(g)} /> <ShoeThumb url={g.photo_url} size={34} /> <CopyText text={g.name} className="dcard-name">{g.name}</CopyText></label>
                        <button className="btn icon ghost sm" onClick={() => toggleRow(g.key)} aria-expanded={open}>{open ? '▾' : '▸'}</button>
                      </div>
                      {/* SKU sits OUTSIDE the expand button — click-to-copy can't be nested in one. */}
                      <div className="dcard-line"><CopyText text={g.sku} className="muted">{g.sku || '—'}</CopyText><span>×{g.qty}</span><ShopifyCheckButton sku={g.sku} size={sizePick[g.key] || null} label="Shopify" /></div>
                      {shoeOf(g) && <LedgerNumbers shoe={shoeOf(g)} onCommitted={openCommitted(g)} />}
                      <button className="dcard-main" onClick={() => toggleRow(g.key)}>
                        <div className="dcard-line"><span className="muted sm">{sizeChips(g)}</span></div>
                        <div className="inv-status"><StatusPill status={g.status} />{intakeChip(g)}{groupLoc(g) && <span className="loc-chip sm loc-chip--site" style={groupLocStyle(g)} data-testid="group-site" title="Location"><Icon name="pin" /> {groupLoc(g)}</span>}</div>
                      </button>
                      {open && invDetail(g)}
                    </div>
                    </React.Fragment>
                  );
                })}
              </div>
            ) : (
              <div className="inv-tablewrap">
                <table className="inv-table">
                  <thead>
                    <tr>
                      <th className="inv-col-check">
                        <input type="checkbox" checked={sel.size === rows.length && rows.length > 0} onChange={toggleAll} aria-label="Select all" />
                      </th>
                      <th>Shoe</th>
                      <th className="inv-col-sku">SKU</th>
                      <th>Sizes (qty)</th>
                      {ledgerOn && <th className="inv-col-led"><LedgerHead /></th>}
                      {!ledgerOn && <th className="inv-col-size">Qty</th>}
                      <th className="inv-col-status">Status &amp; sync</th>
                    </tr>
                  </thead>
                  <tbody>
                  {groups.map((g) => {
                    const open = expanded.has(g.key);
                    return (
                      <React.Fragment key={g.key}>
                        {g._head && <tr className="inv-batch-row"><td colSpan={6}><BatchHead sec={g._head} /></td></tr>}
                        <tr className={`inv-trow ${open ? 'open' : ''}`} onClick={() => toggleRow(g.key)}>
                          <td className="inv-col-check" onClick={(e) => e.stopPropagation()}>
                            <input type="checkbox" checked={groupChecked(g)} onChange={() => toggleGroup(g)} aria-label={`Select ${g.sku}`} />
                          </td>
                          <td className="inv-name" title={g.name}><span className="inv-name-inner"><span className="inv-caret">{open ? '▾' : '▸'}</span><ShoeThumb url={g.photo_url} size={28} /><CopyText text={g.name} className="inv-name-text">{g.name}</CopyText></span></td>
                          <td className="inv-col-sku"><CopyText text={g.sku}>{g.sku || '—'}</CopyText></td>
                          <td className="ph-sizes">{sizeChips(g)}</td>
                          {ledgerOn && <td className="inv-col-led">{shoeOf(g) && <LedgerNumbers shoe={shoeOf(g)} onCommitted={openCommitted(g)} />}</td>}
                          {!ledgerOn && <td className="inv-col-size"><b>×{g.qty}</b></td>}
                          <td className="inv-col-status"><span className="inv-status"><StatusPill status={g.status} />{intakeChip(g)}{groupLoc(g) && <span className="loc-chip sm loc-chip--site" style={groupLocStyle(g)} data-testid="group-site" title="Location"><Icon name="pin" /> {groupLoc(g)}</span>}<ShopifyCheckButton sku={g.sku} size={sizePick[g.key] || null} label="Shopify" /></span></td>
                        </tr>
                        {open && (
                          <tr className="inv-drow">
                            <td colSpan={6}>{invDetail(g)}</td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {bulkOpen && (
        <div className="modal-overlay" onClick={() => !bulkBusy && setBulkOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Change status — {sel.size} item{sel.size === 1 ? '' : 's'}</h3>
            <div className="status-pick">
              {STATUSES.map((s) => (
                <label key={s.key} className={`status-pick-row ${bulkStatusSel === s.key ? 'sel' : ''}`}>
                  <input type="radio" name="bulkstatus" checked={bulkStatusSel === s.key} onChange={() => setBulkStatusSel(s.key)} />
                  <StatusPill status={s.key} />
                </label>
              ))}
            </div>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setBulkOpen(false)} disabled={bulkBusy}>Cancel</button>
              <button className="btn primary" onClick={applyBulkStatus} disabled={bulkBusy}>{bulkBusy ? 'Applying…' : 'Apply'}</button>
            </div>
          </div>
        </div>
      )}

      {guide}
      {committed && <CommittedOrders {...committed} shoe={stock?.[committed.sku] || null} onClose={() => setCommitted(null)} />}
      {labels && <LabelSheet items={labels} onClose={() => setLabels(null)} />}
      {removing && <RemoveUnitsModal {...removing} onClose={() => setRemoving(null)} onDone={onRemoved} />}
      {unsellModal}
      {shelveModal}
      {showPrefs && <PreferencesModal prefs={prefs} onCameraZoom={setCameraZoom} onRawVins={setRawVins} onClose={() => setShowPrefs(false)} />}
    </div>
  );
}
