// Recount (/recount, docs/context/recount.md) — the full warehouse count.
//
// On the floor (owner, 2026-12-15 — the warehouse said scanning the shelf does not help them):
//   1. pick WHERE you are counting ("Counting at"), once;
//   2. scan the STICKER on a pair — always the sticker first. The card shows the shoe and the
//      size it belongs to, and the counter MUST tap "Same shoe, same size — count it" or
//      "Different shoe or size" (the check is by eye, and mandatory; nothing is counted before);
//   3. a blank sticker with no shoe (old stock) → the screen asks for the BOX barcode (UPC),
//      and the pair is made on that sticker and counted.
// There is no shelf scan and no "save". A box barcode scanned before any sticker is refused.
// "Different shoe or size": the old sticker comes off, a new 1ID sticker goes on (owner,
// 2026-11-30).
//
// THE SERVER OWNS THE COUNT (api/recount/scan.js). Every pair is counted the moment it is
// answered, so a refresh, a dead battery or a closed tab loses nothing — the location is kept
// in the URL and the tallies are read back from the database. A scanned sticker WAITS ON THE
// SERVER for its answer: the scan hands back a token, every later call about that pair
// presents it, the location recorded is the one the sticker was scanned at, and after a
// refresh the server gives the waiting card back.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useLive, useInboundSites } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { isAdminRole } from '../lib/constants.js';
import { isUpcCode, isLocationCode, isRollVin, isVinCode, compareSizes } from '../lib/codes.js';
import { cleanInboundSite, inboundSiteLabel, siteColour } from '../lib/inboundSites.js';
import { beepOk, beepErr } from '../lib/beep.js';
import { downloadCSV } from '../lib/csv.js';
import { PH_DATETIME, estTime, estToday } from '../lib/format.js';
import { statusLabel } from '../statuses.js';
import { NEW_STICKER_REASONS, scanLine, toCsv, closeCheck } from '../lib/recount.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

// What the "new sticker" card says first, by why the pair needs one.
const NEW_HEAD = {
  no_sticker: 'No sticker on this pair',
  wrong_sticker: 'The sticker is on the wrong shoe',
  duplicate_sticker: 'A second pair with the same sticker',
  shipped_on_shelf: 'Our record says this pair already shipped',
  not_in_system: 'This sticker is not in the system',
  old_stock: 'This sticker has no shoe yet',
};
const siteName = (key) => inboundSiteLabel(key) || 'Location not recorded';

// The card for a sticker that is waiting for its answer — from the scan itself, or given back
// by the server after a refresh (`p` = what api/_lib/recount-view.js `pendingOut` sends).
// The banner's colour. The four first locations have theirs in styles.css (.rcn-where--<key>);
// one added later takes the next of these, by its place in the list, so two locations side
// by side in the list never share a colour.
// The banner colour of a location: the one palette in src/lib/inboundSites.js (the location
// chip on Inventory uses the same colours).
const whereColour = (key, list) => ({ '--where': siteColour(key, list) });

function stageFromPending(p) {
  if (!p?.token) return null;
  const shoe = p.item ? { sku: p.item.sku, size: p.item.size, name: p.item.name, upc: p.item.upc, image: p.item.image } : {};
  if (p.state === 'check') return { kind: 'check', token: p.token, item: p.item, shelfElsewhere: p.shelfElsewhere || null, siteLabel: p.siteLabel || '' };
  if (p.state === 'already') return { kind: 'already', token: p.token, item: p.item, counted: p.counted };
  if (p.state === 'blank') return { kind: 'new', reason: 'old_stock', token: p.token, newVin: p.vin, shoe: {} };
  if (p.state === 'shipped') return { kind: 'new', reason: 'shipped_on_shelf', token: p.token, oldVin: p.vin, shoe };
  if (p.state === 'gone') return { kind: 'new', reason: 'not_in_system', token: p.token, oldVin: p.vin, shoe: {} };
  return null;
}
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
  const siteList = useInboundSites();   // the saved locations; re-renders when one is added
  const [siteParam, setSiteParam] = useQueryParam('site');
  const site = cleanInboundSite(siteParam) || '';   // where the counter is; nothing is scanned without it
  const [data, setData] = useState(null);          // { recount, progress }
  const [loadErr, setLoadErr] = useState('');
  const [stage, setStage] = useState(null);        // the pair in hand (see handleScan)
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);        // { kind: 'ok' | 'warn' | 'err', text }
  const [changing, setChanging] = useState(false); // the location dropdown is open (it hides behind the banner otherwise)
  const restored = useRef(false);                  // the waiting card is given back once, on the first read
  const [showCam, setShowCam] = useState(false);
  const [typing, setTyping] = useState(false);
  const [scanSeq, setScanSeq] = useState(0);
  const [prefs, setPrefs] = useState(loadPrefs);
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const inputRef = useRef(null);
  const recentRef = useRef({});
  const queue = useRef(Promise.resolve());
  const codeRef = useRef('');   // the code being worked right now
  const stageRef = useRef(null); stageRef.current = stage;
  const siteRef = useRef(''); siteRef.current = site;

  const recount = data?.recount || null;
  const progress = data?.progress || null;
  const open = recount?.status === 'open';

  async function load() {
    try {
      const d = await api.recount();
      setData(d); setLoadErr('');
      // A refresh (or a dead phone picked up again) resumes the pair that was waiting for its
      // answer — at the location it was scanned at. Once: later reads are only for the numbers.
      if (!restored.current) {
        restored.current = true;
        const st = stageFromPending(d.pending);
        if (st && !stageRef.current) { setSiteParam(d.pending.site); setStage(st); }
      }
    } catch (e) { if (e.unauthorized) return onSignOut(); setLoadErr(e.message); }
  }
  // The floor writes a scan every second or two; the numbers here catch up every few seconds.
  useLive(['recounts', 'recount_scans'], load, { minGap: 4000 });

  // Keep the field hot for a scanner gun (never while the camera is open — iOS keyboard trap).
  useEffect(() => {
    if (showCam || tab !== 'count') return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, [showCam, scanSeq, site, stage, tab, open]);

  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => {
      // The device Back button re-pushes the page without its query: put ?site= back.
      const keep = () => setTimeout(() => setSiteParam(siteRef.current || ''), 0);
      if (showCam) { setShowCam(false); keep(); return true; }
      if (stageRef.current) { dropStage(); keep(); return true; }
      return false;
    };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam]);

  function say(kind, text) {
    // A scan that was REFUSED did nothing, so the same code may be scanned again at once
    // (a sticker before the location is picked, then the same sticker again).
    if (kind === 'err' && codeRef.current) delete recentRef.current[codeRef.current];
    setFlash({ kind, text, at: Date.now() });
    if (prefs.scanSound !== false) { if (kind === 'ok') beepOk(); else beepErr(); }
    try { navigator.vibrate?.(kind === 'ok' ? 30 : [30, 40, 30]); } catch { /* unsupported */ }
  }
  const fail = (e) => {
    if (e.unauthorized) { onSignOut(); return; }
    // The server holds another sticker of ours that is still waiting: show THAT card again.
    const waiting = stageFromPending(e.data?.pending);
    if (waiting) { setSiteParam(e.data.pending.site); setStage(waiting); }
    else if (e.data?.stale || e.data?.noCount) setStage(null);   // the waiting scan is over: start from the sticker
    say('err', e.message);
    if (e.data?.noCount) load();
  };

  // Close the card for the pair in hand WITHOUT an answer. A sticker that was shown and not
  // answered is not counted — and the server writes that down (Progress → scans not counted).
  function dropStage() {
    const st = stageRef.current;
    setStage(null); setFlash(null);
    if (st?.token) api.recountScan('skip', { token: st.token }).catch(() => {});
  }
  const ANSWER_FIRST = 'Answer this pair first: tap “Same shoe, same size” or “Different shoe or size”.';

  // What THIS person has counted at a location in this count (server numbers).
  const myPairsAt = (key) => (progress?.my_sites || []).find((x) => x.site === key)?.pairs || 0;
  function pickSite(key) {
    if (stageRef.current) { say('err', 'Finish the pair in your hand first, or tap Cancel.'); return; }
    const next = cleanInboundSite(key) || '';
    const n = myPairsAt(siteRef.current);
    // A location left on the wrong value files every pair in the wrong place: leaving one you
    // have counted at is a decision, not a slip of the thumb.
    if (next && siteRef.current && next !== siteRef.current && n > 0
      && !window.confirm(`You counted ${n} ${n === 1 ? 'pair' : 'pairs'} at ${siteName(siteRef.current)}. Switch to ${siteName(next)}?`)) {
      setChanging(false); setScanSeq((x) => x + 1);
      return;
    }
    if (next) { setSiteParam(next); setChanging(false); } else setChanging(true);
    setFlash(null);
    // A <select> keeps the focus after a pick: give it back to the scan field for the gun.
    setScanSeq((x) => x + 1);
    setTimeout(() => inputRef.current?.focus(), 80);
  }

  // The card for the pair in hand opens below the scan field: bring its buttons into view.
  // When it closes, go back up to the answer bar.
  const kind = stage?.kind || '';
  useEffect(() => {
    if (tab !== 'count' && tab !== '') return;
    const el = kind ? document.querySelector('.rcn-pair') : document.querySelector('.rcn-scan');
    try { el?.scrollIntoView({ block: kind ? 'nearest' : 'start', behavior: 'smooth' }); } catch { /* old browser */ }
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const shoeWords = (s) => [s?.name || s?.sku, s?.size ? `size ${s.size}` : ''].filter(Boolean).join(' · ');
  const counted = (text) => { setStage(null); say('ok', text); load(); };

  // ── one scan, whatever it is ──
  async function handleScan(code) {
    const st = stageRef.current;
    if (!siteRef.current) return say('err', 'Pick where you are counting first.');
    if (/^SBM-/i.test(code) && !isVinCode(code)) return say('err', `Only part of the sticker read (“${code}”). Scan it again.`);
    // A pair is waiting for its answer: it is never counted, and never dropped, by the next scan.
    if (st?.kind === 'check') return say('err', ANSWER_FIRST);
    if (st?.kind === 'already') return say('err', 'Tap one of the buttons for this pair first.');

    if (isVinCode(code)) {
      if (st?.kind === 'new' && st.reason === 'old_stock') return say('err', `Scan the BOX barcode (UPC) for sticker ${st.newVin} first, or tap Cancel.`);
      if (st?.kind === 'new') {
        if (!isRollVin(code)) return say('err', 'That is an old sticker. Scan a NEW 1ID sticker from the roll (SBM-R-…).');
        if (!st.shoe.sku || !st.shoe.size) return say('err', 'First say which shoe and size it is — scan the box.');
        return addPair(code, st);
      }
      return lookupSticker(code);
    }

    // A box barcode means something only AFTER a sticker: the blank one (old stock), or the one
    // being replaced. On its own it is refused — by the server, which also writes it down.
    if (isUpcCode(code)) return st?.kind === 'new' ? readBox(code, st) : boxFirst(code);

    // Nobody scans a shelf in this count; say so instead of treating it as a typed SKU.
    if (st?.kind !== 'new' && isLocationCode(code)) return say('err', 'No need to scan the shelf. Scan the sticker on the pair.');
    // Anything else is a SKU typed by hand — only useful while naming a shoe.
    if (st?.kind === 'new') return typedSku(code, st);
    return say('err', 'Scan the sticker (VIN) on the pair.');
  }

  // A sticker. Nothing is counted here: the server remembers the scan (and where we are), and
  // the card waits for the counter's answer.
  async function lookupSticker(vin) {
    try {
      const r = await api.recountScan('vin', { vin, site: siteRef.current });
      if (r.state === 'sold') return say('err', `${shoeWords(r.item)} is SOLD and waiting to ship. Leave it for the picker — it is not counted.`);
      if (r.state === 'not_a_pair') return say('err', 'That sticker is not a pair of shoes for this count. Leave it.');
      setStage(stageFromPending(r));
      if (r.state === 'check') { if (prefs.scanSound !== false) beepOk(); setFlash(null); return; }
      if (r.state === 'already') return say('warn', 'This sticker was already counted.');
      if (r.state === 'shipped') return say('warn', 'Our record says this pair already shipped. It gets a new sticker.');
      // OLD STOCK: a blank sticker. The pair is made on it by the next scan — its box.
      if (r.state === 'blank') return say('warn', 'This sticker has no shoe yet. Scan the box barcode (UPC).');
      // No pair wears it, and it is not a blank one: numbers are never reused.
      say('warn', r.sticker === 'void'
        ? 'This sticker was voided. Scan the box — the pair gets a new sticker.'
        : 'This sticker is not in the system. Scan the box — the pair gets a new sticker.');
    } catch (e) { fail(e); }
  }

  // "Same shoe, same size": the counter checked the pair in hand against the card. Counted.
  async function confirmSame(item) {
    setBusy(true);
    try {
      const r = await api.recountScan('count', { token: stageRef.current.token });
      counted(`Counted · ${shoeWords(r.item)}${r.item.noBox ? ' · no box, take it to the No Box area' : ''}${r.counted?.wasMissing ? ' · it was marked Probably Sold: it needs a shelf' : ''}`);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  // A box with no sticker before it: the server refuses it and keeps a note of it.
  async function boxFirst(upc) {
    try { await api.recountScan('box', { upc, site: siteRef.current }); say('err', 'Scan the sticker (VIN) first, then the box.'); }
    catch (e) { fail(e); }
  }

  // A box, after a sticker: which shoe is this. Old stock is made on its sticker here, as soon
  // as the size is known.
  async function readBox(upc, st) {
    try {
      const r = await api.recountScan('box', { upc, token: st.token });
      if (!r.box) {
        setStage({ ...st, shoe: { ...(st.shoe || {}), upc } });
        return say('warn', 'We do not know that box barcode. Tap Type and enter the SKU from the box label.');
      }
      const next = { ...st, shoe: { sku: r.box.sku, size: r.box.size || '', name: r.box.name, image: r.box.image, upc } };
      setStage(next);
      if (next.reason === 'old_stock' && next.shoe.size) return addPair(next.newVin, next);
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

  // The pair is made and counted: on the blank sticker scanned first (old stock), or on the
  // new sticker just scanned.
  async function addPair(newVin, st) {
    try {
      const r = await api.recountScan('add', { token: st.token, newVin, reason: st.reason, shoe: st.shoe });
      counted(st.reason === 'old_stock'
        ? `Old stock added and counted · ${shoeWords(r.shoe)} · sticker ${r.vin}`
        : `New sticker ${r.vin} · ${shoeWords(r.shoe)} · counted${r.retired ? ` · old sticker ${r.retired} removed` : ''}`);
    } catch (e) { fail(e); }
  }
  // Old stock, size tapped: that was the last thing missing.
  async function pickSize(z) {
    const st = { ...stageRef.current, shoe: { ...stageRef.current.shoe, size: z } };
    setStage(st);
    if (st.reason !== 'old_stock' || !st.shoe.sku) return;
    setBusy(true);
    try { await addPair(st.newVin, st); } finally { setBusy(false); }
  }

  // Scans are worked one at a time, in order — a gun fires faster than a check answers.
  function scan(raw) {
    const code = String(raw || '').trim().toUpperCase();
    setInput('');
    setTyping(false);   // one typed code does not mean the next one is typed: back to the gun
    if (!code) return;
    const now = Date.now();
    // The same code twice inside 1.2 s is a double trigger (it would read as "already
    // counted"): no real pair repeats a code that fast.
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
        counted: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Location', (r) => siteName(r.site)], ['Stock', (r) => (r.old_stock ? 'Old stock' : 'New stock')],
          ['Status', (r) => statusLabel(r.status)], ['Shelf on file', 'location_code'], ['Shelf is at another location', (r) => (r.shelf_site ? siteName(r.shelf_site) : '')],
          ...(admin ? [['Cost', 'cost']] : []), ['By', 'who'], ['When (EST)', (r) => when(r.recounted_at)]],
        changes: [['What', (r) => (r.result === 'retired' ? 'Old sticker removed' : r.reason === 'old_stock' ? 'Old stock added' : 'New sticker')], ['Why', (r) => NEW_STICKER_REASONS[r.reason] || r.reason || ''],
          ['VIN', 'vin'], ['Other VIN', 'replaced_vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Box barcode', 'upc'], ['Location', (r) => siteName(r.site)],
          ['Note', 'note'], ['By', 'who'], ['When (EST)', (r) => when(r.created_at)]],
        refused: [['VIN', 'vin'], ['SKU', 'sku'], ['Size', 'size'], ['Shoe', 'name'], ['Why not counted', 'note'], ['Location', (r) => siteName(r.site)], ['By', 'who'], ['When (EST)', (r) => when(r.created_at)]],
        sites: [['Location', (r) => siteName(r.site)], ['Pairs counted', 'pairs'], ['New stock', 'new_stock'], ['Old stock', 'old_stock'], ['By', 'people'], ['Last scan (EST)', (r) => when(r.last_at)]],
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
        {/* The old-stock list and its Shopify check live on the Count Existing Stock page, which
            has no Home card any more (2026-12-17): this is the way in. */}
        {cur === 'progress' && (
          <p className="muted sm rcn-oldstock-link">
            Old stock: <a href="/existing-stock?tab=counted" data-testid="rcn-old-stock-link">Counted old stock and Shopify check →</a>
          </p>
        )}

        {data && !open && cur !== 'close' && (
          <div className="card rcn-closed">
            <b>{recount ? `“${recount.name}” is closed.` : 'No count has been started yet.'}</b>
            <p className="muted sm">{admin ? 'Start a count on the “Close the count” tab.' : 'Nothing to scan right now. Ask Alex or Karon when the count starts.'}</p>
          </div>
        )}

        {cur === 'count' && open && (
          <>
            <section className="card rcn-scan" aria-label="Scan">
              {/* WHERE: always on screen, large and in the location's own colour — a location left
                  on the wrong value files every pair in the wrong place. */}
              {site && (
                <div className={`rcn-where rcn-where--${site}`} style={whereColour(site, siteList)} data-testid="recount-where">
                  <div>
                    <span className="rcn-where-lbl">Counting at</span>
                    <span className="rcn-where-name"><Icon name="pin" /> {siteName(site)}</span>
                    <span className="rcn-where-sub">You counted {myPairsAt(site).toLocaleString()} here.</span>
                  </div>
                  <button type="button" className="btn sm" onClick={() => setChanging((v) => !v)}>{changing ? 'Keep' : 'Change'}</button>
                </div>
              )}
              {(!site || changing) && (
                <label className="rcn-site">
                  <span className="muted sm">{site ? 'Change the location to' : 'Counting at'}</span>
                  <select value={site} onChange={(e) => pickSite(e.target.value)} data-testid="recount-site" aria-label="Counting at">
                    <option value="">Pick a location…</option>
                    {siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  </select>
                </label>
              )}

              {!site && <div className="rcn-step rcn-step--on"><span className="rcn-step-n">1</span><span><b>Pick where you are counting.</b> Then scan.</span></div>}
              {site && !stage && <div className="rcn-step"><span className="rcn-step-n">2</span><span>Scan the <b>sticker (VIN)</b> on a pair. No sticker on it? Put a blank 1ID sticker on the box and scan that.</span></div>}
              {stage?.kind === 'check' && <div className="rcn-step rcn-step--on"><span className="rcn-step-n">3</span><span>Look at the pair in your hand, then <b>tap Same or Different</b> below.</span></div>}
              {stage?.kind === 'new' && stage.reason === 'old_stock' && !stage.shoe.sku && (
                <div className="rcn-ask" role="alert">
                  <span className="rcn-ask-head">This sticker has no shoe yet.</span>
                  <span>Scan the <b>box barcode (UPC)</b>.</span>
                  <span className="rcn-vin">{stage.newVin}</span>
                </div>
              )}

              {/* The answer to the last scan sits ABOVE the field: it is the one thing to look at. */}
              {flash && <div className={`rcn-flash rcn-flash--${flash.kind}`} role="status" aria-live="assertive" key={flash.at}>{flash.text}</div>}
              <form className="rcn-scanrow" onSubmit={(e) => { e.preventDefault(); scan(input); }}>
                {/* Never disabled: a disabled field is blurred, and a gun's next barcode lands nowhere. */}
                <input ref={inputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off" aria-label="Scan or type a code"
                  inputMode={typing ? 'text' : 'none'}
                  placeholder={!site ? 'Pick a location first'
                    : stage?.kind === 'new' && stage.reason === 'old_stock' ? 'Scan the box barcode (UPC)'
                    : stage?.kind === 'new' ? (stage.shoe.sku && stage.shoe.size ? 'Scan the NEW sticker' : 'Scan the box')
                    : stage?.kind === 'check' ? 'Tap Same or Different below'
                    : 'Scan the sticker (VIN)'}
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
                {stage.shelfElsewhere && (
                  <p className="rcn-note rcn-note--warn" role="alert" data-testid="rcn-shelf-elsewhere">
                    <b>Check where you are.</b> Our record has this pair on shelf {stage.shelfElsewhere.shelf || '—'} at <b>{stage.shelfElsewhere.siteLabel}</b>, and you are counting at <b>{stage.siteLabel}</b>.
                    {' '}If you are at {stage.shelfElsewhere.siteLabel}, tap Cancel and change the location. If the pair really is here, count it.
                  </p>
                )}
                <p className="rcn-note"><b>Look at the pair in your hand.</b> Is it this shoe, and this size? Nothing is counted until you tap.</p>
                <div className="rcn-actions rcn-answer">
                  <button type="button" className="btn ok" disabled={busy} onClick={() => confirmSame(stage.item)}>✓ Same shoe, same size — count it</button>
                  <button type="button" className="btn danger" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'wrong_sticker', token: stage.token, oldVin: stage.item.vin, shoe: {} }); setFlash(null); }}>✗ Different shoe or size</button>
                </div>
                <div className="rcn-actions">
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>Cancel — this pair is not counted</button>
                </div>
              </section>
            )}

            {stage?.kind === 'already' && (
              <section className="card rcn-pair rcn-pair--warn" aria-label="Already counted">
                <div className="rcn-pair-head">Already counted</div>
                <Shoe shoe={stage.item} vin={stage.item.vin} />
                <p className="rcn-note">Counted {stage.counted?.at ? `at ${estTime(stage.counted.at)} EST` : 'earlier'}{stage.counted?.siteLabel ? ` at ${stage.counted.siteLabel}` : ''}{stage.counted?.by ? ` by ${stage.counted.by}` : ''}.</p>
                <div className="rcn-actions">
                  <button type="button" className="btn primary" disabled={busy} onClick={dropStage}>Scanned twice — nothing to do</button>
                  <button type="button" className="btn ghost" disabled={busy}
                    onClick={() => { setStage({ kind: 'new', reason: 'duplicate_sticker', token: stage.token, oldVin: stage.item.vin, shoe: { sku: stage.item.sku, size: stage.item.size, name: stage.item.name, image: stage.item.image, upc: stage.item.upc } }); setFlash(null); }}>A second pair with this sticker → new sticker</button>
                </div>
              </section>
            )}

            {stage?.kind === 'new' && (
              <section className="card rcn-pair rcn-pair--new" aria-label="New sticker">
                <div className="rcn-pair-head">{NEW_HEAD[stage.reason]}</div>
                <Shoe shoe={stage.shoe} vin={stage.reason === 'old_stock' ? stage.newVin : undefined} />
                {!stage.shoe.sku && stage.reason === 'old_stock' && (
                  <p className="rcn-note"><b>Scan the box barcode (UPC)</b> of the pair you put this sticker on. If it will not scan, tap <b>Type</b> and enter the SKU printed on the box.</p>
                )}
                {!stage.shoe.sku && stage.reason !== 'old_stock' && (
                  <p className="rcn-note"><b>Scan the box barcode</b> so we know which shoe this is. If it will not scan, tap <b>Type</b> and enter the SKU printed on the box.</p>
                )}
                {stage.shoe.sku && (
                  <SizePicker shoe={stage.shoe} suffix={stage.suffix || ''} onOpen={() => setScanSeq((n) => n + 1)}
                    onSuffix={(x) => setStage({ ...stage, suffix: x, shoe: { ...stage.shoe, size: '' } })}
                    onPick={pickSize} />
                )}
                {stage.shoe.sku && stage.shoe.size && stage.reason !== 'old_stock' && (
                  <ol className="rcn-todo">
                    {stage.oldVin && <li>{stage.reason === 'duplicate_sticker' ? <>Leave the first pair as it is. On <b>this</b> pair, cover the old sticker.</> : <>Peel off or cover the old sticker <span className="rcn-vin">{stage.oldVin}</span>.</>}</li>}
                    <li>Put a <b>new 1ID sticker</b> from the roll on the box.</li>
                    <li><b>Scan the new sticker.</b> The pair is counted.</li>
                  </ol>
                )}
                <div className="rcn-actions">
                  {/* Old stock is added by the box scan or the size tap; this is the way back in after a failed try. */}
                  {stage.reason === 'old_stock' && stage.shoe.sku && stage.shoe.size && (
                    <button type="button" className="btn primary" disabled={busy} onClick={() => pickSize(stage.shoe.size)}>Add and count this pair</button>
                  )}
                  <button type="button" className="btn ghost" disabled={busy} onClick={dropStage}>Cancel</button>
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
                      <span className="muted sm">{s.vin || ''}{s.site ? ` · ${siteName(s.site)}` : ''} · {estTime(s.created_at)} EST</span>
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
                <div className="rcn-tile" data-testid="rcn-new-stock"><span className="rcn-tile-n">{progress.new_stock.toLocaleString()}</span><span>New stock — already had a sticker</span></div>
                <div className="rcn-tile" data-testid="rcn-old-stock"><span className="rcn-tile-n">{progress.old_stock.toLocaleString()}</span><span>Old stock — added at this count</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.replaced.toLocaleString()}</span><span>Stickers replaced</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.retired.toLocaleString()}</span><span>Wrong stickers removed</span></div>
                <div className="rcn-tile"><span className="rcn-tile-n">{progress.refused.toLocaleString()}</span><span>Scans not counted</span></div>
                {progress.shelf_elsewhere > 0 && (
                  <div className="rcn-tile warn" data-testid="rcn-shelf-elsewhere-n"><span className="rcn-tile-n">{progress.shelf_elsewhere.toLocaleString()}</span><span>Counted at one location, shelf on file at another — check the “Pairs counted” list</span></div>
                )}
              </div>
            </section>
            <section className="card" aria-label="By location">
              <div className="rcn-pair-head">By location</div>
              {progress.sites.length ? (
                <table className="rcn-table">
                  <thead><tr><th>Location</th><th>Pairs</th><th>New stock</th><th>Old stock</th></tr></thead>
                  <tbody>{progress.sites.map((x) => <tr key={x.site || 'none'}><td>{siteName(x.site)}</td><td>{x.pairs.toLocaleString()}</td><td>{x.new_stock.toLocaleString()}</td><td>{x.old_stock.toLocaleString()}</td></tr>)}</tbody>
                </table>
              ) : <p className="muted sm">Nothing counted yet.</p>}
            </section>
            <section className="card" aria-label="By person">
              <div className="rcn-pair-head">By person</div>
              {progress.people.length ? (
                <table className="rcn-table">
                  <thead><tr><th>Who</th><th>Pairs</th><th>Old stock</th><th>Last scan</th></tr></thead>
                  <tbody>{progress.people.map((p) => <tr key={p.who}><td>{p.who}</td><td>{p.pairs}</td><td>{p.old_stock}</td><td>{when(p.last_at)}</td></tr>)}</tbody>
                </table>
              ) : <p className="muted sm">Nobody has scanned yet.</p>}
            </section>
            {admin && progress.people.length > 0 && <MoveSite recount={recount} people={progress.people} onDone={load} onSignOut={onSignOut} />}
            <section className="card" aria-label="Lists">
              <div className="rcn-pair-head">Lists (CSV)</div>
              <div className="rcn-actions">
                {open
                  ? <button type="button" className="btn ghost" onClick={() => download('remaining', 'not-scanned')}>Not scanned yet</button>
                  : <button type="button" className="btn ghost" onClick={() => download('not_found', 'not-found')}>Not found — taken out</button>}
                <button type="button" className="btn ghost" onClick={() => download('counted', 'counted')}>Pairs counted</button>
                <button type="button" className="btn ghost" onClick={() => download('sites', 'by-location')}>Pairs per location</button>
                <button type="button" className="btn ghost" onClick={() => download('changes', 'sticker-changes')}>Sticker changes</button>
                <button type="button" className="btn ghost" onClick={() => download('refused', 'not-counted')}>Scans not counted</button>
              </div>
            </section>
          </>
        )}

        {cur === 'close' && admin && data && (
          <CloseTab recount={recount} progress={progress} closing={data?.closing || null} onDone={load} onSignOut={onSignOut} onDownload={download} />
        )}
      </div>

    </div>
  );
}

// Admin only: somebody counted with the wrong location picked. Their pairs at A (all of them,
// or only between two EST times) go to B. Not a scan path: these are ordinary form fields.
function MoveSite({ recount, people, onDone, onSignOut }) {
  const siteList = useInboundSites();
  const [f, setF] = useState({ username: '', from: '', to: '', since: '', until: '' });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);   // { kind, text }
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const who = people.find((p) => p.username === f.username);
  const ready = f.username && f.from && f.to && f.from !== f.to;
  async function move() {
    const window_ = f.since || f.until ? ` between ${f.since.replace('T', ' ') || 'the start'} and ${f.until.replace('T', ' ') || 'now'} EST` : '';
    if (!window.confirm(`Move every pair ${who?.who || f.username} counted at ${siteName(f.from)}${window_} to ${siteName(f.to)}?`)) return;
    setBusy(true); setNote(null);
    try {
      const r = await api.recountAction('move_site', { id: recount.id, username: f.username, from: f.from, to: f.to, since: f.since || undefined, until: f.until || undefined });
      setNote({ kind: r.moved.scans ? 'ok' : 'warn', text: r.moved.scans
        ? `Moved ${r.moved.pairs} pairs (${r.moved.scans} scans) to ${siteName(f.to)}.`
        : 'Nothing matched: that person has no scans at that location in that time.' });
      await onDone();
    } catch (e) { if (e.unauthorized) onSignOut(); else setNote({ kind: 'err', text: e.message }); }
    finally { setBusy(false); }
  }
  const sites = siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>);
  return (
    <section className="card" aria-label="Correct a location">
      <div className="rcn-pair-head">Correct a location</div>
      <p className="muted sm">Somebody counted with the wrong location picked? Move their pairs to the right one. Leave the times empty to move everything they counted there.</p>
      <div className="rcn-move">
        <label className="rcn-field">Who counted
          <select value={f.username} onChange={set('username')} aria-label="Who counted"><option value="">Pick a person…</option>{people.filter((p) => p.username).map((p) => <option key={p.username} value={p.username}>{p.who}</option>)}</select>
        </label>
        <label className="rcn-field">Counted at (wrong)
          <select value={f.from} onChange={set('from')} aria-label="Counted at"><option value="">Pick…</option>{sites}</select>
        </label>
        <label className="rcn-field">Move to (right)
          <select value={f.to} onChange={set('to')} aria-label="Move to"><option value="">Pick…</option>{sites}</select>
        </label>
        <label className="rcn-field">From (EST, optional)
          <input type="datetime-local" value={f.since} onChange={set('since')} aria-label="From time" />
        </label>
        <label className="rcn-field">To (EST, optional)
          <input type="datetime-local" value={f.until} onChange={set('until')} aria-label="To time" />
        </label>
      </div>
      <div className="rcn-actions">
        <button type="button" className="btn primary" disabled={busy || !ready} onClick={move}>{busy ? 'Moving…' : 'Move these pairs'}</button>
      </div>
      {note && <div className={`rcn-flash rcn-flash--${note.kind}`} role="status">{note.text}</div>}
    </section>
  );
}

// Admin only: start a count, close it (the one step that takes pairs out of stock), undo a close.
function CloseTab({ recount, progress, closing, onDone, onSignOut, onDownload }) {
  const siteList = useInboundSites();
  const [name, setName] = useState('Year-end 2026');
  const [word, setWord] = useState('');
  const [num, setNum] = useState('');
  const [undone, setUndone] = useState(null);   // what the last Undo did: { restored, shelfLost, skippedCount, skipped }
  const [dword, setDword] = useState('');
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

  // What the last Undo or Discard did, when some pairs did not simply go back.
  const undoneCard = undone && (undone.skippedCount > 0 || undone.shelfLost > 0) && (
        <section className="card" aria-label="What the undo did" data-testid="rcn-undone">
          <div className="rcn-pair-head">{undone.discarded ? 'The discard' : 'The undo'} put back {undone.restored.toLocaleString()} pairs</div>
          {undone.shelfLost > 0 && <p className="rcn-note">{undone.shelfLost.toLocaleString()} of them came back as <b>Needs Shelf</b>: their shelf was removed, or now belongs to another location.</p>}
          {undone.skippedCount > 0 && (
            <>
              <p className="rcn-note rcn-note--warn"><b>{undone.skippedCount.toLocaleString()} pairs were NOT put back</b>, because they changed after the close. They are as they are now:</p>
              <ul className="rcn-skipped">
                {undone.skipped.map((s) => <li key={s.vin}><b>{s.vin}</b> · {s.sku || '—'} · {s.size || '—'} · now {s.status === 'removed' ? 'removed from the system' : statusLabel(s.status)}</li>)}
              </ul>
              {undone.skippedCount > undone.skipped.length && <p className="muted sm">Showing the first {undone.skipped.length}. The not-found list (CSV) has every one: the rows with no “Put back” time.</p>}
            </>
          )}
        </section>
      );
  // Throw the count away (open or closed): for a test count, or one made by mistake.
  const discardCard = recount && ['open', 'closed'].includes(recount.status) && (
    <section className="card" aria-label="Discard this count" data-testid="rcn-discard">
      <div className="rcn-pair-head">Discard “{recount.name}”</div>
      <p className="muted sm">
        For a test count, or one started or closed by mistake. Discarding throws this count away:
        {recount.status === 'closed' ? ' every pair it took out goes back to what it was, and' : ''} its counted marks are cleared, so the next count starts from zero.
        The count also comes off each pair’s history. Pairs and stickers added during this count are kept. This cannot be undone.
      </p>
      <label className="rcn-field">Type DISCARD to confirm
        <input value={dword} autoCapitalize="characters" onChange={(e) => setDword(e.target.value)} placeholder="DISCARD" data-testid="rcn-discard-word" />
      </label>
      <div className="rcn-actions">
        <button type="button" className="btn danger" disabled={busy || dword.trim().toUpperCase() !== 'DISCARD'}
          onClick={async () => {
            const r = await act('discard', { id: recount.id, confirm: dword });
            if (r) {
              setDword(''); setWord(''); setNum(''); setUndone({ ...r, discarded: true });
              setMsg(r.wasClosed
                ? `The count was discarded. ${r.restored.toLocaleString()} pairs were put back.`
                : `The count was discarded. ${r.cleared.toLocaleString()} counted marks were cleared.`);
            }
          }}>{busy ? 'Discarding…' : 'Discard this count'}</button>
      </div>
    </section>
  );

  if (!open) {
    return (
      <>
        {undoneCard}
        {sum && (
          <section className="card" aria-label="Result">
            <div className="rcn-pair-head">{recount.name} · closed {when(recount.closed_at)} by {recount.closed_by || '—'}</div>
            <div className="rcn-tiles">
              <div className="rcn-tile ok"><span className="rcn-tile-n">{sum.counted.toLocaleString()}</span><span>Pairs counted</span></div>
              <div className="rcn-tile warn"><span className="rcn-tile-n">{sum.notFound.toLocaleString()}</span><span>Not found — taken out</span></div>
              <div className="rcn-tile"><span className="rcn-tile-n">{money(sum.countedCost)}</span><span>Cost of counted pairs ({sum.countedNoCost.toLocaleString()} have no cost)</span></div>
              <div className="rcn-tile"><span className="rcn-tile-n">{money(sum.notFoundCost)}</span><span>Cost of pairs not found ({sum.notFoundNoCost.toLocaleString()} have no cost)</span></div>
            </div>
            <p className="muted sm">Pairs not found are now <b>Probably Sold</b>. A pair that turns up later goes back into stock when it is scanned onto a shelf.</p>
            <div className="rcn-actions">
              <button type="button" className="btn ghost" onClick={() => onDownload('not_found', 'not-found')}>Download the not-found list</button>
              <button type="button" className="btn danger" disabled={busy}
                onClick={async () => {
                  if (!window.confirm(`Open “${recount.name}” again? Every pair it took out goes back to what it was, unless it has changed since.`)) return;
                  const r = await act('reopen', { id: recount.id });
                  if (r) { setUndone(r); setMsg(`Open again. ${r.restored.toLocaleString()} pairs were put back.`); }
                }}>Undo the close</button>
            </div>
          </section>
        )}
        {discardCard}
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

  // The same rule the server enforces (closeCheck): the screen only shows it.
  const chk = closeCheck(progress);
  const pct = Math.floor(chk.share * 100);
  const numOk = !chk.needNumber || num.replace(/[^\d]/g, '') === String(progress.remaining);
  const siteWords = (k) => (k ? (siteList.find((x) => x.key === k)?.label || k) : 'No location on record');
  return (
    <>
      {undoneCard}
      <section className="card rcn-pair--warn" aria-label="Close the count">
        <div className="rcn-pair-head">Close “{recount.name}”</div>
        <div className="rcn-tiles">
          <div className="rcn-tile ok"><span className="rcn-tile-n">{progress.counted.toLocaleString()}</span><span>Pairs counted</span></div>
          <div className="rcn-tile warn"><span className="rcn-tile-n">{progress.remaining.toLocaleString()}</span><span>Not scanned — closing takes these out</span></div>
          <div className="rcn-tile"><span className="rcn-tile-n">{progress.sites.filter((x) => x.site).length} / {siteList.length}</span><span>Locations with a scan</span></div>
        </div>
        <p className="rcn-note" data-testid="rcn-close-share"><b>{pct}% counted</b> — {progress.counted.toLocaleString()} of {(progress.counted + progress.remaining).toLocaleString()} pairs.</p>
        <p className="rcn-note">Closing marks every pair that nobody scanned as <b>Probably Sold</b> and takes it off its shelf. Sold, shipped and pre-sold pairs are not touched. Close only when every location is done.</p>
        {closing && progress.remaining > 0 && (
          <div className="rcn-preview" data-testid="rcn-close-preview">
            <div>
              <div className="rcn-preview-head">What closing takes out, by status</div>
              <ul>{closing.byStatus.map((r) => <li key={r.status}><span>{statusLabel(r.status)}</span><b>{r.n.toLocaleString()}</b></li>)}</ul>
            </div>
            <div>
              <div className="rcn-preview-head">…and by location on record</div>
              <ul>{closing.bySite.map((r) => <li key={r.site || '~'}><span>{siteWords(r.site)}</span><b>{r.n.toLocaleString()}</b></li>)}</ul>
            </div>
          </div>
        )}
        <div className="rcn-actions">
          <button type="button" className="btn ghost" onClick={() => onDownload('remaining', 'not-scanned')}>Download the not-scanned list first</button>
        </div>
        {chk.blocked ? (
          <p className="rcn-note rcn-note--warn" role="alert" data-testid="rcn-close-blocked"><b>This count cannot be closed.</b> {chk.blocked}</p>
        ) : (
          <>
            {chk.needNumber && (
              <>
                <p className="rcn-note rcn-note--warn" role="alert" data-testid="rcn-close-low">
                  <b>Only {pct}% of the pairs have been counted.</b> Closing now takes <b>{progress.remaining.toLocaleString()}</b> pairs out of stock. If that is not what you mean, do not close.
                </p>
                <label className="rcn-field">Type the number of pairs that will be taken out ({progress.remaining.toLocaleString()})
                  <input value={num} inputMode="numeric" onChange={(e) => setNum(e.target.value)} placeholder={String(progress.remaining)} data-testid="rcn-close-number" />
                </label>
              </>
            )}
            <label className="rcn-field">Type CLOSE to confirm
              <input value={word} autoCapitalize="characters" onChange={(e) => setWord(e.target.value)} placeholder="CLOSE" />
            </label>
            <div className="rcn-actions">
              <button type="button" className="btn danger" disabled={busy || word.trim().toUpperCase() !== 'CLOSE' || !numOk}
                onClick={async () => {
                  const r = await act('close', { id: recount.id, confirm: word, expectNotFound: progress.remaining, confirmNumber: num });
                  if (r) { setWord(''); setNum(''); setUndone(null); setMsg('The count is closed.'); }
                }}>
                {busy ? 'Closing…' : `Close the count — take ${progress.remaining.toLocaleString()} pairs out of stock`}
              </button>
            </div>
          </>
        )}
      </section>
      {discardCard}
      {err && <div className="error">{err}</div>}
      {msg && <div className="rcn-flash rcn-flash--ok">{msg}</div>}
    </>
  );
}
