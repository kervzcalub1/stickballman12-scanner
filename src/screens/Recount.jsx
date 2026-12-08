// Recount (/recount, docs/context/recount.md) — the full warehouse count.
//
// On the floor it is three scans and no "save": the SHELF once, then for every pair on it
// the STICKER and then the BOX. The server compares the two; a match is counted with no tap.
// When the sticker is on the wrong shoe nobody stops to ask (owner, 2026-11-30): the old
// sticker comes off, a new 1ID sticker goes on, and the pair is counted under the new one.
// A pair with no sticker starts with its box and gets a sticker the same way.
//
// THE SERVER OWNS THE COUNT (api/recount/scan.js). Every pair is counted the moment it is
// scanned, so a refresh, a dead battery or a closed tab loses nothing — the shelf is kept in
// the URL and the tallies are read back from the database.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { ShelfPicker } from '../components/ShelfPicker.jsx';
import { useLive } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { isAdminRole } from '../lib/constants.js';
import { isUpcCode, isLocationCode, isRollVin, isVinCode, compareSizes } from '../lib/codes.js';
import { beepOk, beepErr } from '../lib/beep.js';
import { downloadCSV } from '../lib/csv.js';
import { PH_DATETIME, estTime, estToday } from '../lib/format.js';
import { statusLabel } from '../statuses.js';
import { NEW_STICKER_REASONS, scanLine, toCsv } from '../lib/recount.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

// What the "new sticker" card says first, by why the pair needs one.
const NEW_HEAD = {
  no_sticker: 'No sticker on this pair',
  wrong_sticker: 'The sticker is on the wrong shoe',
  duplicate_sticker: 'A second pair with the same sticker',
  shipped_on_shelf: 'Our record says this pair already shipped',
  not_in_system: 'This sticker is not in the system',
};
const money = (n) => `$${Math.round(Number(n || 0)).toLocaleString('en-US')}`;   // whole dollars: these are totals
const when = (v) => (v ? `${PH_DATETIME.format(new Date(v))} EST` : '—');

function Shoe({ shoe, vin }) {
  return (
    <div className="rcn-shoe">
      {shoe.image ? <img className="rcn-img" src={shoe.image} alt="" /> : <div className="rcn-img rcn-img--none" aria-hidden="true">👟</div>}
      <div className="rcn-shoe-text">
        <div className="rcn-name">{shoe.name || shoe.sku || 'Shoe not known yet'}</div>
        <div className="rcn-sku">{shoe.sku || '—'}</div>
        {vin && <div className="rcn-vin">{vin}</div>}
      </div>
      <div className="rcn-size" aria-label={`Size ${shoe.size || 'not known'}`}>
        <span className="rcn-size-lbl">Size</span>
        <span className="rcn-size-num">{shoe.size || '?'}</span>
      </div>
    </div>
  );
}

// The size, by tapping — never a text field: a scanner gun types into whatever has focus, and
// the very next thing scanned here is the new sticker. The catalogue's own sizes when it gave
// them, else the US chart (men's bare, W / Y / C as printed on the box).
const SUFFIXES = [['', 'Men’s'], ['W', 'Women’s (W)'], ['Y', 'Youth (Y)'], ['C', 'Child (C)']];
function chartSizes(suffix) {
  const [lo, hi] = suffix === 'Y' ? [1, 7] : suffix === 'C' ? [1, 13.5] : suffix === 'W' ? [4, 13] : [3.5, 16];
  const out = [];
  for (let n = lo; n <= hi; n += 0.5) out.push(`${n}${suffix}`);
  return out;
}
function SizePicker({ shoe, suffix, onSuffix, onPick, onOpen }) {
  // A size the box barcode gave is shown, not the whole chart: the next thing on the card is
  // what to do, and it should not sit below forty buttons. "Change size" opens the chart.
  const [changing, setChanging] = useState(false);
  const own = shoe.sizes?.length ? shoe.sizes : null;
  const sizes = own || chartSizes(suffix);
  if (shoe.size && !changing) {
    return (
      <div className="rcn-sizes rcn-sizes--set">
        <span className="muted sm">Size on the box: <b>{shoe.size}</b>. Wrong?</span>
        <button type="button" className="btn ghost" onClick={() => { setChanging(true); onOpen?.(); }}>Change size</button>
      </div>
    );
  }
  return (
    <div className="rcn-sizes" role="group" aria-label="Size on the box">
      <div className="muted sm">Tap the size printed on the box</div>
      {!own && (
        <div className="rcn-suffix">
          {SUFFIXES.map(([k, label]) => <button key={k || 'm'} type="button" className={`rcn-chip ${suffix === k ? 'on' : ''}`} onClick={() => onSuffix(k)}>{label}</button>)}
        </div>
      )}
      <div className="rcn-size-grid">
        {sizes.map((z) => <button key={z} type="button" className={`rcn-chip ${shoe.size === z ? 'on' : ''}`} onClick={() => { setChanging(false); onPick(z); }}>{z}</button>)}
      </div>
    </div>
  );
}

export function Recount({ user, navBack, onHome, onSignOut }) {
  const admin = isAdminRole(user?.role);
  const [tab, setTab] = useQueryParam('tab', 'count');
  const [shelfCode, setShelfCode] = useQueryParam('shelf');
  const [data, setData] = useState(null);          // { recount, progress }
  const [loadErr, setLoadErr] = useState('');
  const [location, setLocation] = useState(null);  // the shelf being counted
  const [stage, setStage] = useState(null);        // the pair in hand (see handleScan)
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);        // { kind: 'ok' | 'warn' | 'err', text }
  const [onShelf, setOnShelf] = useState(0);       // pairs counted on this shelf since it was scanned
  const [showCam, setShowCam] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [scanSeq, setScanSeq] = useState(0);
  const [prefs, setPrefs] = useState(loadPrefs);
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const inputRef = useRef(null);
  const recentRef = useRef({});
  const queue = useRef(Promise.resolve());
  const codeRef = useRef('');   // the code being worked right now
  const stageRef = useRef(null); stageRef.current = stage;
  const locRef = useRef(null); locRef.current = location;

  const recount = data?.recount || null;
  const progress = data?.progress || null;
  const open = recount?.status === 'open';

  async function load() {
    try { setData(await api.recount()); setLoadErr(''); }
    catch (e) { if (e.unauthorized) return onSignOut(); setLoadErr(e.message); }
  }
  // The floor writes a scan every second or two; the numbers here catch up every few seconds.
  useLive(['recounts', 'recount_scans'], load, { minGap: 4000 });

  // The shelf lives in the URL, so a refresh mid-shelf carries on where it stopped.
  useEffect(() => {
    // An empty param does NOT drop the shelf: the device Back button empties it for a moment
    // (App re-pushes the page without its query). Only "Next shelf" lets go of a shelf.
    if (!shelfCode) return;
    if (location?.code === shelfCode) return;
    api.locationLookup(shelfCode).then(({ location: loc }) => { if (loc.active === false) setShelfCode(''); else setLocation(loc); })
      .catch((e) => { if (e.unauthorized) onSignOut(); else setShelfCode(''); });
  }, [shelfCode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the field hot for a scanner gun (never while the camera is open — iOS keyboard trap).
  useEffect(() => {
    if (showCam || tab !== 'count') return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [showCam, scanSeq, location, stage, tab, open]);

  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => {
      const keep = () => setTimeout(() => setShelfCode(locRef.current?.code || ''), 0);   // put ?shelf= back
      if (showCam) { setShowCam(false); keep(); return true; }
      if (stageRef.current) { setStage(null); keep(); return true; }
      return false;
    };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam]);

  function say(kind, text) {
    // A scan that was REFUSED did nothing, so the same code may be scanned again at once
    // (sticker before the shelf, then the shelf, then the sticker again).
    if (kind === 'err' && codeRef.current) delete recentRef.current[codeRef.current];
    setFlash({ kind, text, at: Date.now() });
    if (prefs.scanSound !== false) { if (kind === 'ok') beepOk(); else beepErr(); }
    try { navigator.vibrate?.(kind === 'ok' ? 30 : [30, 40, 30]); } catch { /* unsupported */ }
  }
  const fail = (e) => { if (e.unauthorized) { onSignOut(); return; } say('err', e.message); if (e.data?.noCount) load(); };

  async function setShelf(code) {
    if (stageRef.current) { say('err', 'Finish the pair in your hand first, or tap Cancel.'); return; }
    try {
      const { location: loc } = await api.locationLookup(code);
      if (loc.active === false) { say('err', `Shelf ${loc.label || loc.code} is switched off. Pick another shelf.`); return; }
      setLocation(loc); setShelfCode(loc.code); setOnShelf(0);
      say('ok', `Shelf ${loc.label || loc.code}. Now scan the sticker on every pair.`);
    } catch (e) { fail(e); }
  }
  function nextShelf() {
    if (stage) { say('err', 'Finish the pair in your hand first, or tap Cancel.'); return; }
    setLocation(null); setShelfCode(''); setOnShelf(0); setFlash(null);
  }

  // The card for the pair in hand opens below the scan field: bring its buttons into view.
  // When it closes, go back up to the answer bar.
  const kind = stage?.kind || '';
  useEffect(() => {
    if (tab !== 'count' && tab !== '') return;
    const el = kind ? document.querySelector('.rcn-pair') : document.querySelector('.rcn-scan');
    try { el?.scrollIntoView({ block: kind ? 'nearest' : 'start', behavior: 'smooth' }); } catch { /* old browser */ }
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const counted = (text) => { setStage(null); setOnShelf((n) => n + 1); say('ok', text); };
  const shoeWords = (s) => [s?.name || s?.sku, s?.size ? `size ${s.size}` : ''].filter(Boolean).join(' · ');

  // ── one scan, whatever it is ──
  async function handleScan(code) {
    const st = stageRef.current;
    const loc = locRef.current;
    if (isLocationCode(code) && !/^SBM-/i.test(code)) return setShelf(code);
    if (!loc) return say('err', 'Scan the shelf first.');
    if (/^SBM-/i.test(code) && !isVinCode(code)) return say('err', `Only part of the sticker read (“${code}”). Scan it again.`);

    if (isVinCode(code)) {
      if (st?.kind === 'new') {
        if (!isRollVin(code)) return say('err', 'That is an old sticker. Scan a NEW 1ID sticker from the roll (SBM-R-…).');
        if (!st.shoe.sku || !st.shoe.size) return say('err', 'First say which shoe and size it is — scan the box.');
        return addPair(code, st);
      }
      if (st) return say('err', 'Check the pair in your hand first — scan its box, or tap a button.');
      return lookupSticker(code);
    }

    if (isUpcCode(code)) {
      if (st?.kind === 'already') return say('err', 'Tap one of the buttons for this pair first.');
      if (st?.kind === 'check' || st?.kind === 'differ') return checkBox(code, st.item);
      return readBox(code, st);
    }

    // Anything else is a SKU typed by hand — only useful while naming a shoe.
    if (st?.kind === 'new') return typedSku(code, st);
    return say('err', 'Scan the sticker on the pair, or its box barcode.');
  }

  async function lookupSticker(vin) {
    try {
      const r = await api.recountScan('vin', { vin, locationCode: locRef.current.code });
      if (r.state === 'check') { setStage({ kind: 'check', item: r.item }); if (prefs.scanSound !== false) beepOk(); setFlash(null); return; }
      if (r.state === 'already') { setStage({ kind: 'already', item: r.item, counted: r.counted }); say('warn', 'This sticker was already counted.'); return; }
      if (r.state === 'sold') return say('err', `${shoeWords(r.item)} is SOLD and waiting to ship. Leave it for the picker — it is not counted.`);
      if (r.state === 'not_a_pair') return say('err', 'That sticker is not a pair of shoes for this count. Leave it.');
      if (r.state === 'shipped') {
        setStage({ kind: 'new', reason: 'shipped_on_shelf', oldVin: vin, shoe: { sku: r.item.sku, size: r.item.size, name: r.item.name, upc: r.item.upc, image: r.item.image } });
        return say('warn', 'Our record says this pair already shipped. It gets a new sticker.');
      }
      // No pair wears it.
      if (r.sticker === 'available' && isRollVin(vin)) return say('err', 'That is a blank sticker. Scan the BOX first, then the new sticker.');
      setStage({ kind: 'new', reason: 'not_in_system', oldVin: vin, shoe: {} });
      say('warn', 'This sticker is not in the system. Scan the box — the pair gets a new sticker.');
    } catch (e) { fail(e); }
  }

  // Sticker + box: the server compares, and counts a match in the same call.
  async function checkBox(upc, item) {
    try {
      const r = await api.recountScan('box', { upc, vin: item.vin, locationCode: locRef.current.code });
      if (r.counted) return counted(`Counted · ${shoeWords(r.item)}${r.counted.shelved ? '' : ' · no box, take it to the No Box area'}`);
      if (r.verdict === 'differ') { setStage({ kind: 'differ', item: r.item, box: r.box }); return say('warn', 'The box does not match the sticker.'); }
      setStage({ kind: 'check', item: r.item, unread: true, box: r.box });
      say('warn', r.box ? 'The box barcode gave no size. Check the size by eye.' : 'Could not read that box barcode. Check the pair by eye.');
    } catch (e) { if (e.data?.state) setStage(null); fail(e); }
  }

  // A box on its own: which shoe is this — for a pair that needs a new sticker.
  async function readBox(upc, st) {
    try {
      const r = await api.recountScan('box', { upc });
      const base = st?.kind === 'new' ? st : { kind: 'new', reason: 'no_sticker' };
      if (!r.box) {
        setStage({ ...base, shoe: { ...(base.shoe || {}), upc } });
        return say('warn', 'We do not know that box barcode. Type the SKU from the box label.');
      }
      setStage({ ...base, shoe: { sku: r.box.sku, size: r.box.size || '', name: r.box.name, image: r.box.image, upc } });
      if (r.box.size) { if (prefs.scanSound !== false) beepOk(); setFlash(null); }
      else say('warn', 'Pick the size printed on the box.');
    } catch (e) { fail(e); }
  }

  async function typedSku(code, st) {
    const sku = code.toUpperCase();
    let found = null;
    try { found = (await api.searchSku(sku)).product; } catch (e) { if (e.unauthorized) return onSignOut(); }
    setStage({ ...st, shoe: { ...st.shoe, sku: found?.sku || sku, name: found?.name || st.shoe.name || '', image: found?.image || st.shoe.image || '',
      sizes: (found?.sizes || []).slice().sort(compareSizes), size: '' } });
    say('warn', 'Now pick the size printed on the box.');
  }

  async function confirmByEye(item, checkedBy, note) {
    setBusy(true);
    try {
      const r = await api.recountScan('count', { vin: item.vin, locationCode: locRef.current.code, checkedBy, note });
      counted(`Counted · ${shoeWords(r.item)}${r.counted.shelved ? '' : ' · no box, take it to the No Box area'}`);
    } catch (e) { if (e.data?.state) setStage(null); fail(e); } finally { setBusy(false); }
  }
  async function movePair(item) {
    setBusy(true);
    try {
      await api.recountScan('move', { vin: item.vin, locationCode: locRef.current.code });
      setStage(null); say('ok', `Moved to this shelf · ${shoeWords(item)}`);
    } catch (e) { if (e.data?.state) setStage(null); fail(e); } finally { setBusy(false); }
  }
  async function addPair(newVin, st) {
    try {
      const r = await api.recountScan('add', { newVin, vin: st.oldVin || '', reason: st.reason, locationCode: locRef.current.code, shoe: st.shoe });
      counted(`New sticker ${r.vin} · ${shoeWords(r.shoe)} · counted${r.retired ? ` · old sticker ${r.retired} removed` : ''}`);
    } catch (e) { if (e.data?.state) setStage(null); fail(e); }
  }

  // Scans are worked one at a time, in order — a gun fires faster than a check answers.
  function scan(raw) {
    const code = String(raw || '').trim().toUpperCase();
    setInput('');
    setTyping(false);   // one typed code does not mean the next one is typed: back to the gun
    if (!code) return;
    const now = Date.now();
    // The same code twice inside 1.2 s is a double trigger: in this flow a sticker is always
    // followed by its box, so no real pair repeats a code that fast.
    if (recentRef.current[code] && now - recentRef.current[code] < 1200) return;
    recentRef.current[code] = now;
    setScanSeq((n) => n + 1);
    queue.current = queue.current.then(async () => { setBusy(true); codeRef.current = code; try { await handleScan(code); } finally { codeRef.current = ''; setBusy(false); } }).catch(() => {});
  }

  async function download(list, name) {
    try {
      const { rows } = await api.recountReport(list, recount.id);
      const cols = {
        remaining: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Status', (r) => statusLabel(r.status)], ['Last shelf', 'location_code'],
          ['Received', 'received'], ['Batch', 'batch_code'], ['Supplier', 'supplier_name'], ...(admin ? [['Cost', 'cost']] : [])],
        not_found: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Status before', (r) => statusLabel(r.status)], ['Last shelf', 'location_code'],
          ...(admin ? [['Cost', 'cost']] : []), ['Put back', (r) => (r.restored_at ? when(r.restored_at) : '')]],
        changes: [['What', (r) => (r.result === 'retired' ? 'Old sticker removed' : 'New sticker')], ['Why', (r) => NEW_STICKER_REASONS[r.reason] || r.reason || ''],
          ['VIN', 'vin'], ['Other VIN', 'replaced_vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Box barcode', 'upc'], ['Shelf', 'location_code'],
          ['Note', 'note'], ['By', 'who'], ['When (EST)', (r) => when(r.created_at)]],
        refused: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Why not counted', 'note'], ['Shelf', 'location_code'], ['By', 'who'], ['When (EST)', (r) => when(r.created_at)]],
        shelves: [['Shelf code', 'location_code'], ['Shelf', 'label'], ['Site', 'warehouse'], ['Area', 'area'], ['Pairs counted', 'pairs'], ['By', 'people'], ['Last scan (EST)', (r) => when(r.last_at)]],
      }[list];
      downloadCSV(`recount-${name}-${estToday()}.csv`, toCsv(rows, cols));
    } catch (e) { fail(e); }
  }

  const tabs = [['count', 'Count'], ['progress', 'Progress'], ...(admin ? [['close', 'Close the count']] : [])];
  const cur = tabs.some(([k]) => k === tab) ? tab : 'count';

  return (
    <div className="app">
      <TopBar title="Recount" onHome={onHome} onSignOut={onSignOut} />
      <div className="wrap-narrow rcn">
        <div className="tabs rcn-tabs" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={cur === k} className={`tab ${cur === k ? 'active' : ''}`} onClick={() => setTab(k === 'count' ? '' : k)}>{label}</button>
          ))}
        </div>
        {loadErr && <div className="error">{loadErr}</div>}

        {data && !open && cur !== 'close' && (
          <div className="card rcn-closed">
            <b>{recount ? `“${recount.name}” is closed.` : 'No count has been started yet.'}</b>
            <p className="muted sm">{admin ? 'Start a count on the “Close the count” tab.' : 'Nothing to scan right now. Ask Alex or Karon when the count starts.'}</p>
          </div>
        )}

        {cur === 'count' && open && (
          <>
            <section className="card rcn-scan" aria-label="Scan">
              {location ? (
                <div className="rcn-shelf">
                  <div>
                    <div className="muted sm">Counting shelf</div>
                    <div className="rcn-shelf-name"><Icon name="pin" /> {location.label || location.code}</div>
                    <div className="muted sm">{location.warehouse}{location.area ? ` · ${location.area}` : ''} · you counted {onShelf} here</div>
                  </div>
                  <button type="button" className="btn ghost sm" onClick={nextShelf}>Next shelf</button>
                </div>
              ) : (
                <div className="rcn-step"><span className="rcn-step-n">1</span><span>Scan the <b>shelf barcode</b> you are standing at.</span></div>
              )}

              {location && !stage && <div className="rcn-step"><span className="rcn-step-n">2</span><span>Scan the <b>sticker</b> on a pair. No sticker? Scan its <b>box barcode</b>.</span></div>}
              {stage?.kind === 'check' && <div className="rcn-step rcn-step--on"><span className="rcn-step-n">3</span><span>Now scan the <b>box barcode</b> of this pair.</span></div>}

              {/* The answer to the last scan sits ABOVE the field: it is the one thing to look at. */}
              {flash && <div className={`rcn-flash rcn-flash--${flash.kind}`} role="status" aria-live="assertive" key={flash.at}>{flash.text}</div>}
              <form className="rcn-scanrow" onSubmit={(e) => { e.preventDefault(); scan(input); }}>
                {/* Never disabled: a disabled field is blurred, and a gun's next barcode lands nowhere. */}
                <input ref={inputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off" aria-label="Scan or type a code"
                  inputMode={typing ? 'text' : 'none'}
                  placeholder={!location ? 'Scan a shelf barcode'
                    : stage?.kind === 'new' ? (stage.shoe.sku && stage.shoe.size ? 'Scan the NEW sticker' : 'Scan the box')
                    : stage?.kind === 'check' || stage?.kind === 'differ' ? 'Scan the box barcode'
                    : 'Scan sticker or box'}
                  value={input} onChange={(e) => setInput(e.target.value)} />
                {/* Never disabled either: a disabled submit button swallows the gun's Enter. */}
                <button className="btn primary">Enter</button>
              </form>
              <div className="rcn-tools">
                <button type="button" className={`btn sm ${typing ? 'primary' : 'ghost'}`} title="Type instead of scanning"
                  onClick={() => { const on = !typing; setTyping(on); if (on) setTimeout(() => inputRef.current?.focus(), 0); else inputRef.current?.blur(); }}>⌨ Type</button>
                <button type="button" className={`btn sm ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)} title="Scan with camera">
                  <Icon name="camera" /> {showCam ? 'Close camera' : 'Camera'}
                </button>
                {!location && <button type="button" className="btn sm ghost" onClick={() => setPickerOpen(true)}><Icon name="pin" /> Pick shelf</button>}
              </div>
              {showCam && (
                <Suspense fallback={<p className="muted">Loading camera…</p>}>
                  <CameraScanner continuous mode="rescale" onDetected={scan} onClose={() => setShowCam(false)} zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
                </Suspense>
              )}
            </section>

            {stage?.kind === 'check' && (
              <section className="card rcn-pair" aria-label="Check this pair">
                <div className="rcn-pair-head">The sticker says</div>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                {stage.item.noBox && <p className="rcn-note">This pair has <b>no box</b>. It is counted, then take it to the No Box area.</p>}
                {stage.item.held && <p className="rcn-note">This pair is <b>held for an open issue</b>. It is counted and stays held.</p>}
                <p className="muted sm">{stage.unread
                  ? 'Look at the label on the box. Is it this shoe, and this size?'
                  : 'Scan the box barcode. If the barcode will not scan, look at the box label and tap:'}</p>
                <div className="rcn-actions">
                  <button type="button" className="btn ok" disabled={busy} onClick={() => confirmByEye(stage.item, 'eye', stage.unread ? 'box barcode not read' : null)}>✓ Same shoe, same size</button>
                  <button type="button" className="btn danger" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'wrong_sticker', oldVin: stage.item.vin, shoe: stage.box?.sku ? { sku: stage.box.sku, size: '', name: stage.box.name, image: stage.box.image, upc: stage.box.upc } : {} }); setFlash(null); }}>✗ Different shoe or size</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => { setStage(null); setFlash(null); }}>Cancel</button>
                </div>
              </section>
            )}

            {stage?.kind === 'differ' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Sticker and box are different">
                <div className="rcn-pair-head">The sticker says</div>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                <div className="rcn-pair-head rcn-pair-head--box">The box says</div>
                <Shoe shoe={stage.box} />
                <p className="muted sm">Look at the label on the box. Which one is right?</p>
                <div className="rcn-actions">
                  <button type="button" className="btn primary" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'wrong_sticker', oldVin: stage.item.vin, shoe: { sku: stage.box.sku, size: stage.box.size || '', name: stage.box.name, image: stage.box.image, upc: stage.box.upc } }); setFlash(null); }}>The box is right — new sticker</button>
                  <button type="button" className="btn ghost" disabled={busy}
                    onClick={() => confirmByEye(stage.item, 'sticker_kept', `box barcode read as ${stage.box.sku || '—'} size ${stage.box.size || '—'}`)}>The sticker is right — count it</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => { setStage(null); setFlash(null); }}>Cancel</button>
                </div>
              </section>
            )}

            {stage?.kind === 'already' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Already counted">
                <div className="rcn-pair-head">Already counted</div>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                <p className="rcn-note">Counted {stage.counted?.at ? `at ${estTime(stage.counted.at)} EST` : 'earlier'}{stage.counted?.shelf ? ` on shelf ${stage.counted.shelf}` : ''}{stage.counted?.by ? ` by ${stage.counted.by}` : ''}.</p>
                <div className="rcn-actions">
                  {!stage.counted?.sameShelf && <button type="button" className="btn primary" disabled={busy} onClick={() => movePair(stage.item)}>Same pair — it is on this shelf now</button>}
                  <button type="button" className="btn ghost" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'duplicate_sticker', oldVin: stage.item.vin, shoe: { sku: stage.item.sku, size: stage.item.size, name: stage.item.name, image: stage.item.image, upc: stage.item.upc } }); setFlash(null); }}>A second pair with this sticker — new sticker</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => { setStage(null); setFlash(null); }}>{stage.counted?.sameShelf ? 'OK, it was scanned twice' : 'Cancel'}</button>
                </div>
              </section>
            )}

            {stage?.kind === 'new' && (
              <section className="card rcn-pair rcn-pair--new" aria-label="New sticker">
                <div className="rcn-pair-head">{NEW_HEAD[stage.reason]}</div>
                <Shoe shoe={stage.shoe} />
                {!stage.shoe.sku && (
                  <p className="rcn-note"><b>Scan the box barcode</b> so we know which shoe this is. If it will not scan, tap <b>Type</b> and enter the SKU printed on the box.</p>
                )}
                {stage.shoe.sku && (
                  <SizePicker shoe={stage.shoe} suffix={stage.suffix || ''} onOpen={() => setScanSeq((n) => n + 1)}
                    onSuffix={(x) => setStage({ ...stage, suffix: x, shoe: { ...stage.shoe, size: '' } })}
                    onPick={(z) => setStage({ ...stage, shoe: { ...stage.shoe, size: z } })} />
                )}
                {stage.shoe.sku && stage.shoe.size && (
                  <ol className="rcn-todo">
                    {stage.oldVin && <li>{stage.reason === 'duplicate_sticker' ? <>Leave the first pair as it is. On <b>this</b> pair, cover the old sticker.</> : <>Peel off or cover the old sticker <span className="rcn-vin">{stage.oldVin}</span>.</>}</li>}
                    <li>Put a <b>new 1ID sticker</b> from the roll on the box.</li>
                    <li><b>Scan the new sticker.</b> The pair is counted.</li>
                  </ol>
                )}
                <div className="rcn-actions">
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => { setStage(null); setFlash(null); }}>Cancel</button>
                </div>
              </section>
            )}

            {!stage && progress?.mine?.length > 0 && (
              <section className="card" aria-label="My last scans">
                <div className="rcn-pair-head">My last scans</div>
                <ol className="rcn-log">
                  {progress.mine.map((s) => (
                    <li key={s.id} className={s.result === 'refused' ? 'bad' : ''}>
                      <span>{scanLine(s)}</span>
                      <span className="muted sm">{s.vin || ''}{s.location_code ? ` · ${s.location_code}` : ''} · {estTime(s.created_at)} EST</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}

        {cur === 'progress' && recount && progress && (
          <>
            <section className="card" aria-label="Progress">
              <div className="rcn-pair-head">{recount.name} · {open ? 'open' : 'closed'}</div>
              <p className="muted sm">Started {when(recount.started_at)} by {recount.started_by || '—'}{recount.closed_at ? ` · closed ${when(recount.closed_at)} by ${recount.closed_by || '—'}` : ''}</p>
              <div className="rcn-tiles">
                <div className="rcn-tile ok"><span className="rcn-tile-n">{progress.counted.toLocaleString()}</span><span>Pairs counted</span></div>
                {open
                  ? <div className="rcn-tile warn"><span className="rcn-tile-n">{progress.remaining.toLocaleString()}</span><span>Not scanned yet</span></div>
                  : <div className="rcn-tile warn"><span className="rcn-tile-n">{(recount.close_summary?.notFound ?? 0).toLocaleString()}</span><span>Not found — taken out</span></div>}
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.new_stickers.toLocaleString()}</span><span>New stickers ({progress.no_sticker} had none)</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.retired.toLocaleString()}</span><span>Wrong stickers removed</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.shelves.scanned} / {progress.shelves.total}</span><span>Shelves with a scan</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.refused.toLocaleString()}</span><span>Scans not counted</span></div>
              </div>
            </section>
            <section className="card" aria-label="By person">
              <div className="rcn-pair-head">By person</div>
              {progress.people.length ? (
                <table className="rcn-table">
                  <thead><tr><th>Who</th><th>Pairs</th><th>New stickers</th><th>Last scan</th></tr></thead>
                  <tbody>{progress.people.map((p) => <tr key={p.who}><td>{p.who}</td><td>{p.pairs}</td><td>{p.new_stickers}</td><td>{when(p.last_at)}</td></tr>)}</tbody>
                </table>
              ) : <p className="muted sm">Nobody has scanned yet.</p>}
            </section>
            <section className="card" aria-label="Lists">
              <div className="rcn-pair-head">Lists (CSV)</div>
              <div className="rcn-actions">
                {open
                  ? <button type="button" className="btn ghost" onClick={() => download('remaining', 'not-scanned')}>Not scanned yet</button>
                  : <button type="button" className="btn ghost" onClick={() => download('not_found', 'not-found')}>Not found — taken out</button>}
                <button type="button" className="btn ghost" onClick={() => download('changes', 'sticker-changes')}>Sticker changes</button>
                <button type="button" className="btn ghost" onClick={() => download('shelves', 'shelves')}>Pairs per shelf</button>
                <button type="button" className="btn ghost" onClick={() => download('refused', 'not-counted')}>Scans not counted</button>
              </div>
            </section>
          </>
        )}

        {cur === 'close' && admin && data && (
          <CloseTab recount={recount} progress={progress} onDone={load} onSignOut={onSignOut} onDownload={download} />
        )}
      </div>

      {pickerOpen && <ShelfPicker onPick={(c) => { setPickerOpen(false); scan(c); }} onClose={() => setPickerOpen(false)} />}
    </div>
  );
}

// Admin only: start a count, close it (the one step that takes pairs out of stock), undo a close.
function CloseTab({ recount, progress, onDone, onSignOut, onDownload }) {
  const [name, setName] = useState('Year-end 2026');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const open = recount?.status === 'open';
  const sum = recount?.close_summary;

  async function act(action, body) {
    setBusy(true); setErr(''); setMsg('');
    try { const r = await api.recountAction(action, body); await onDone(); return r; }
    catch (e) { if (e.unauthorized) onSignOut(); else setErr(e.message); await onDone(); return null; }
    finally { setBusy(false); }
  }

  if (!open) {
    return (
      <>
        {sum && (
          <section className="card" aria-label="Result">
            <div className="rcn-pair-head">{recount.name} · closed {when(recount.closed_at)} by {recount.closed_by || '—'}</div>
            <div className="rcn-tiles">
              <div className="rcn-tile ok"><span className="rcn-tile-n">{sum.counted.toLocaleString()}</span><span>Pairs counted</span></div>
              <div className="rcn-tile warn"><span className="rcn-tile-n">{sum.notFound.toLocaleString()}</span><span>Not found — taken out</span></div>
              <div className="rcn-tile"><span className="rcn-tile-n">{money(sum.countedCost)}</span><span>Cost of counted pairs ({sum.countedNoCost.toLocaleString()} have no cost)</span></div>
              <div className="rcn-tile"><span className="rcn-tile-n">{money(sum.notFoundCost)}</span><span>Cost of pairs not found ({sum.notFoundNoCost.toLocaleString()} have no cost)</span></div>
            </div>
            <p className="muted sm">Pairs not found are now <b>Missing</b>. A pair that turns up later goes back into stock when it is scanned onto a shelf.</p>
            <div className="rcn-actions">
              <button type="button" className="btn ghost" onClick={() => onDownload('not_found', 'not-found')}>Download the not-found list</button>
              <button type="button" className="btn danger" disabled={busy}
                onClick={async () => {
                  if (!window.confirm(`Open “${recount.name}” again? Every pair it took out goes back to what it was, unless it has changed since.`)) return;
                  const r = await act('reopen', { id: recount.id });
                  if (r) setMsg(`Open again. ${r.restored} pairs were put back.`);
                }}>Undo the close</button>
            </div>
          </section>
        )}
        <section className="card" aria-label="Start a count">
          <div className="rcn-pair-head">Start a count</div>
          <p className="muted sm">Starting does not change any stock. It opens the Count tab for the warehouse. Start it on the morning of the count: pairs received after the start are never taken out by the close.</p>
          <label className="rcn-field">Name
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="rcn-actions">
            <button type="button" className="btn primary" disabled={busy || !name.trim()} onClick={() => act('start', { name })}>Start the count</button>
          </div>
        </section>
        {err && <div className="error">{err}</div>}
        {msg && <div className="rcn-flash rcn-flash--ok">{msg}</div>}
      </>
    );
  }

  return (
    <>
      <section className="card rcn-pair--warn" aria-label="Close the count">
        <div className="rcn-pair-head">Close “{recount.name}”</div>
        <div className="rcn-tiles">
          <div className="rcn-tile ok"><span className="rcn-tile-n">{progress.counted.toLocaleString()}</span><span>Pairs counted</span></div>
          <div className="rcn-tile warn"><span className="rcn-tile-n">{progress.remaining.toLocaleString()}</span><span>Not scanned — closing takes these out</span></div>
          <div className="rcn-tile"><span className="rcn-tile-n">{progress.shelves.scanned} / {progress.shelves.total}</span><span>Shelves with a scan</span></div>
        </div>
        <p className="rcn-note">Closing marks every pair that nobody scanned as <b>Missing</b> and takes it off its shelf. Sold and shipped pairs are not touched. Close only when every shelf is done.</p>
        <div className="rcn-actions">
          <button type="button" className="btn ghost" onClick={() => onDownload('remaining', 'not-scanned')}>Download the not-scanned list first</button>
        </div>
        <label className="rcn-field">Type CLOSE to confirm
          <input value={word} autoCapitalize="characters" onChange={(e) => setWord(e.target.value)} placeholder="CLOSE" />
        </label>
        <div className="rcn-actions">
          <button type="button" className="btn danger" disabled={busy || word.trim().toUpperCase() !== 'CLOSE'}
            onClick={async () => { const r = await act('close', { id: recount.id, confirm: word, expectNotFound: progress.remaining }); if (r) { setWord(''); setMsg('The count is closed.'); } }}>
            {busy ? 'Closing…' : `Close the count — take ${progress.remaining.toLocaleString()} pairs out of stock`}
          </button>
        </div>
      </section>
      {err && <div className="error">{err}</div>}
      {msg && <div className="rcn-flash rcn-flash--ok">{msg}</div>}
    </>
  );
}
