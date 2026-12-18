// Move Shoe (docs/context/move-shoe.md) — carry pairs from one warehouse location to another.
//
// Pick where the pairs are GOING, then scan each sticker. A scan is saved the moment it is
// made (no list to submit, so a dead phone loses nothing) and the pair's location changes at
// once on every screen. A pair that was on a shelf at the old location comes off that shelf
// and reads Needs Shelf: shelve it again where it now is. A wrong scan is taken back with Undo.
//
// Staff watch the box and the gun, not the screen: every scan answers with a colour banner AND
// a tone; a scan that did not go through stays in a list with its reason (and in scan_failures).
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useLive, useInboundSites } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { isVinCode, isRollVin, isLocationCode, isUpcCode } from '../lib/codes.js';
import { stickerState, stickerScanMessage } from '../lib/stickerState.js';
import { inboundSiteLabel, siteColour } from '../lib/inboundSites.js';
import { beepOk, beepErr } from '../lib/beep.js';
import { estTime } from '../lib/format.js';
import { isAdminRole } from '../lib/constants.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
const shoeWords = (it) => `${it?.name || it?.sku || it?.vin || ''}${it?.size ? ` · US ${it.size}` : ''}`;

export function MoveShoe({ user, navBack, onHome, onSignOut }) {
  const admin = isAdminRole(user?.role);
  const siteList = useInboundSites();
  const siteName = (k) => (k ? inboundSiteLabel(k, siteList) : 'No location on record');
  // Where the pairs are going lives in the URL (?to=), so a refresh keeps it.
  const [toRaw, setTo] = useQueryParam('to', '');
  const to = siteList.some((x) => x.key === toRaw) ? toRaw : '';
  const [changing, setChanging] = useState(false);
  const [today, setToday] = useState(null);   // { mine, people, sites, movedToday, myToday, undoMinutes }
  const [everyone, setEveryone] = useState(false);
  const [fails, setFails] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState(null);
  const [showCam, setShowCam] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const inputRef = useRef(null);
  const recentRef = useRef({});
  const flashTimer = useRef(null);
  const soundRef = useRef(prefs.scanSound); soundRef.current = prefs.scanSound;
  const everyoneRef = useRef(everyone); everyoneRef.current = everyone;
  const toRef = useRef(to); toRef.current = to;
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const toggleSound = () => setPrefs((p) => { const n = { ...p, scanSound: !p.scanSound }; savePrefs(n); return n; });

  async function load() {
    try { const d = await api.moveShoeToday(admin && everyoneRef.current); setToday(d); setError(''); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
  }
  useEffect(() => { load(); }, [everyone]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['shoe_moves'], load, { mount: false, every: 60_000 });

  function pulse(kind, text, hold = 2600) {
    setFlash({ kind, text });
    if (soundRef.current) { if (kind === 'ok') beepOk(); else beepErr(); }
    try { navigator.vibrate?.(kind === 'ok' ? 30 : [30, 40, 30]); } catch { /* unsupported */ }
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), hold);
  }
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  function fail(code, reason, why) {
    setFails((f) => [{ key: `${code}-${Date.now()}-${f.length}`, code, reason, at: new Date() }, ...f].slice(0, 200));
    pulse('err', reason, 4000);
    // The server writes the scan_failures row for what it refuses; what this page stops first is logged from here.
    if (why === 'not_a_vin' || why === 'no_site') api.scanFailure({ code, reason: why === 'no_site' ? 'not_found' : why, detail: reason, screen: 'move-shoe' });
  }

  // Keep the box focused so a scanner gun types straight in.
  useEffect(() => { if (!showCam && !changing) { const t = setTimeout(() => inputRef.current?.focus(), 50); return () => clearTimeout(t); } return undefined; }, [showCam, changing, to, today, fails]);
  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => { if (showCam) { setShowCam(false); return true; } return false; };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam]);

  function pickSite(k) { setTo(k); setChanging(false); setError(''); }

  async function scan(code) {
    const c = String(code).trim().toUpperCase();
    if (!c) return;
    const now = Date.now();
    if (recentRef.current[c] && now - recentRef.current[c] < 1200) return;   // the gun read it twice
    recentRef.current[c] = now;
    setInput(''); setError('');
    const dest = toRef.current;
    if (!dest) return fail(c, 'Pick where the pairs are going first (Moving to), then scan.', 'no_site');
    if (!isVinCode(c)) {
      return fail(c, isLocationCode(c) && !isUpcCode(c)
        ? `“${c}” is a shelf label. Scan the sticker on the pair. To put a pair on a shelf, use Shelve / Put-away.`
        : `“${c}” is not a sticker. Scan the SBM-… label on the pair, not the box barcode.`, 'not_a_vin');
    }
    setBusy(true);
    try {
      const r = await api.moveShoe(c, dest);
      pulse('ok', `Moved · ${shoeWords(r.item)} · ${siteName(r.from)} → ${siteName(dest)}`
        + (r.shelfCleared ? ` · taken off shelf ${r.shelfCleared}: shelve it at ${siteName(dest)}` : ''), r.shelfCleared ? 4200 : 2600);
      await load();
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      const d = e.data || {};
      if (d.already) return fail(c, `${c} is already at ${siteName(dest)}. Nothing to move.`, 'already');
      if (d.notFound) {
        let reason = `No pair wears the sticker ${c}. Set the pair aside and tell a lead: it was never received.`;
        if (isRollVin(c)) {
          try { const info = await api.checkVin(c); const st = stickerState(info); reason = stickerScanMessage(c, info, reason); if (st) reason = `${reason}`; } catch { /* keep the plain reason */ }
        }
        return fail(c, reason, 'not_found');
      }
      return fail(c, e.message || 'The move could not be saved. Scan the pair once more; if it fails again, set it aside and tell a lead.', d.refused ? 'refused' : 'error');
    } finally { setBusy(false); }
  }

  async function undo(row) {
    setBusy(true); setError('');
    try {
      const r = await api.moveShoeUndo(row.id);
      delete recentRef.current[row.vin];
      pulse('err', `Taken back · ${row.vin} is at ${siteName(r.restored)} again${r.shelf ? `, on shelf ${r.shelf}` : ''}.`, 3600);
      await load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  }

  const rows = today?.mine || [];
  const lastMine = rows.find((r) => !r.undone_at && r.username === (user?.username || '') && r.fresh);
  const canUndo = (r) => !r.undone_at && (admin || (r.username === (user?.username || '') && r.fresh));
  const movedHere = (today?.sites || []).find((s) => s.site === to)?.pairs || 0;

  return (
    <div className="app">
      <TopBar title="Move Shoe" onHome={onHome} onSignOut={onSignOut}
        right={(
          <button className="btn ghost sm" onClick={toggleSound} aria-pressed={prefs.scanSound}
            title={prefs.scanSound ? 'Scan sounds on — tap to mute' : 'Scan sounds off — tap to unmute'}>
            {prefs.scanSound ? '🔊' : '🔇'}
          </button>
        )} />
      <div className="card">
        {/* WHERE TO: always on screen, large and in the location's own colour — a destination
            left on the wrong value files every pair in the wrong place. */}
        {to && (
          <div className={`rcn-where rcn-where--${to}`} style={{ '--where': siteColour(to, siteList) }} data-testid="move-where">
            <div>
              <span className="rcn-where-lbl">Moving to</span>
              <span className="rcn-where-name"><Icon name="pin" /> {siteName(to)}</span>
              <span className="rcn-where-sub">{movedHere.toLocaleString()} moved here today.</span>
            </div>
            <button type="button" className="btn sm" onClick={() => setChanging((v) => !v)}>{changing ? 'Keep' : 'Change'}</button>
          </div>
        )}
        {(!to || changing) && (
          <label className="rcn-site">
            <span className="muted sm">{to ? 'Change the location to' : 'Moving to'}</span>
            <select value={to} onChange={(e) => pickSite(e.target.value)} data-testid="move-site" aria-label="Moving to">
              <option value="">Pick where the pairs are going…</option>
              {siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
          </label>
        )}

        {flash && (
          <div className={`scan-flash scan-flash--${flash.kind === 'ok' ? 'vin' : 'err'}`} role="status" aria-live="assertive" data-testid="move-flash">
            <span className="scan-flash-ic">{flash.kind === 'ok' ? '✓' : '!'}</span>
            <span>{flash.text}</span>
          </div>
        )}

        <div className="scanout-stats">
          <div className="scanout-stat" data-testid="move-mine"><span className="scanout-num">{today ? today.myToday : '—'}</span><span className="scanout-lbl">You, today</span></div>
          <div className="scanout-stat" data-testid="move-all"><span className="scanout-num">{today ? today.movedToday : '—'}</span><span className="scanout-lbl">Everyone, today</span></div>
          <div className={`scanout-stat${fails.length ? ' bad' : ''}`}><span className="scanout-num">{fails.length}</span><span className="scanout-lbl">Errors</span></div>
        </div>

        <form className="searchrow" onSubmit={(e) => { e.preventDefault(); scan(input); }}>
          <input ref={inputRef} autoCapitalize="characters" autoCorrect="off" aria-label="Scan a sticker"
            placeholder={to ? 'Scan the sticker (SBM-…)' : 'Pick where the pairs are going first'} value={input} onChange={(e) => setInput(e.target.value)} disabled={busy} />
          <button className="btn primary" disabled={busy}>Move</button>
          <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} disabled={!to} onClick={() => setShowCam((v) => !v)} title="Scan with camera"><Icon name="camera" /> {showCam ? 'Close camera' : 'Camera'}</button>
        </form>
        {showCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            <CameraScanner continuous mode="vin" onDetected={scan} onClose={() => setShowCam(false)} zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
          </Suspense>
        )}
        {error && <div className="error mt">{error}</div>}
        <p className="muted sm mt">Pick <b>where the pairs are going</b>, then scan the sticker on each pair you carry there. Each scan is saved at once. A pair that was on a shelf at the old location comes off it and reads <b>Needs Shelf</b>: put it on a shelf at the new location with <b>Shelve / Put-away</b>. Scanned the wrong pair? Tap <b>Undo</b>.</p>
      </div>

      <div className="batch-bar">
        <button className="btn ghost" onClick={onHome}>← Home</button>
        <div className="batch-totals"><b>{today ? today.myToday : 0}</b> moved by you today</div>
        <button className="btn ghost" disabled={busy || !lastMine} onClick={() => undo(lastMine)} data-testid="move-undo-last"
          title={lastMine ? `Take back ${lastMine.vin}` : `Nothing to take back (your own scans, for ${today?.undoMinutes || 30} minutes)`}>↶ Undo last</button>
      </div>

      {fails.length > 0 && (
        <div className="card scanout-fails" data-testid="move-fails">
          <div className="scanout-fails-head">
            <b>{fails.length} scan{fails.length === 1 ? '' : 's'} not saved</b>
            <button className="btn ghost sm" onClick={() => setFails([])}>Clear</button>
          </div>
          {fails.slice(0, 25).map((f) => (
            <div className="scanout-fail" key={f.key}>
              <span className="vin">{f.code}</span>
              <span className="muted sm">{f.reason}</span>
              <span className="muted sm scanout-fail-t">{estTime(f.at)}</span>
            </div>
          ))}
          {fails.length > 25 && <div className="muted sm">+ {fails.length - 25} older</div>}
        </div>
      )}

      <div className="card" data-testid="move-list">
        <div className="so-head">
          <b>{everyone ? 'Moved today, everyone' : 'Moved today, by you'}</b>
          {admin && <button className="btn ghost sm" onClick={() => setEveryone((v) => !v)}>{everyone ? 'Only mine' : 'Everyone'}</button>}
        </div>
        {!today ? <p className="muted sm">Loading…</p>
          : !rows.length ? <p className="muted sm">Nothing moved yet today.</p>
            : rows.map((r) => (
              <div className={`so-row${r.undone_at ? ' so-row--undone' : ''}`} key={r.id}>
                <span className="vin">{r.vin}</span>
                <span className="so-row-shoe">{r.name || r.sku || '—'}{r.size ? ` · US ${r.size}` : ''}
                  <span className="muted sm"> · {siteName(r.from_site)} → <b>{siteName(r.to_site)}</b>{r.shelf_cleared && r.prev_location_code ? ` · off shelf ${r.prev_location_code}` : ''}</span></span>
                <span className="muted sm">{estTime(r.created_at)}{everyone ? ` · ${r.user_name || r.username || '—'}` : ''}{r.undone_at ? ' · taken back' : ''}</span>
                {canUndo(r) ? <button className="btn ghost sm" disabled={busy} onClick={() => undo(r)}>Undo</button> : <span />}
              </div>
            ))}
        {today && today.sites.length > 0 && (
          <p className="muted sm mt">Moved today: {today.sites.map((s) => `${siteName(s.site)} ${s.pairs}`).join(' · ')}</p>
        )}
      </div>
    </div>
  );
}
