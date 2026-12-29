// Move Shoe (docs/context/move-shoe.md) — carry pairs from one warehouse location to another.
//
// Pick where the pairs are GOING, then scan each sticker. A scan is saved the moment it is
// made (no list to submit, so a dead phone loses nothing) and the pair's location changes at
// once on every screen. A wrong scan is taken back with Undo.
//
// The screen is built for someone holding a box and a scan gun who looks up for a second:
// the destination, the scan field, the LAST RESULT (kept until the next scan, never a banner
// that goes away on its own) and Undo are one block at the top; today's list and the scans
// that were not moved are underneath (beside it on a wide screen). Layout after Codex's UI
// review, 2026-12-18.
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useLive, useInboundSites, loadInboundSites } from '../hooks.js';
import { useQueryParam } from '../lib/urlstate.js';
import { isVinCode, isRollVin, isLocationCode, isUpcCode } from '../lib/codes.js';
import { stickerScanMessage } from '../lib/stickerState.js';
import { inboundSiteLabel, siteColour } from '../lib/inboundSites.js';
import { beepOk, beepErr } from '../lib/beep.js';
import { estTime } from '../lib/format.js';
import { isAdminRole } from '../lib/constants.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { moveShoeHelpFor, moveShoeHelpKey, moveShoeTourFor } from '../lib/help/moveShoe.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
const shoeWords = (it) => `${it?.name || it?.sku || it?.vin || ''}${it?.size ? ` · US ${it.size}` : ''}`;
// "Sold. Not moved: use Scan Out…" → headline "Sold." + the rest: the first sentence is what is read at a glance.
const splitReason = (text) => { const m = /^(.*?[.!?])\s+(.*)$/s.exec(String(text || '')); return m ? [m[1], m[2]] : [String(text || ''), '']; };

export function MoveShoe({ user, navBack, onHome, onSignOut }) {
  const admin = isAdminRole(user?.role);
  const siteList = useInboundSites();
  const siteName = (k) => (k ? inboundSiteLabel(k, siteList) : 'No location');
  const chip = (k) => (k ? { '--where': siteColour(k, siteList) } : undefined);
  // Where the pairs are going lives in the URL (?to=), so a refresh keeps it.
  const [toRaw, setTo] = useQueryParam('to', '');
  const to = siteList.some((x) => x.key === toRaw) ? toRaw : '';
  // The saved locations are read from the server. Until that answer is in, a ?to= that is not
  // in the list yet is "still loading", not "gone": 'loading' | 'ok' | 'failed'.
  const [sitesState, setSitesState] = useState('loading');
  const readSites = () => {
    setSitesState('loading');
    api.inboundSites().then(() => loadInboundSites()).then(() => setSitesState('ok'), (e) => { if (e?.unauthorized) return leave(); setSitesState('failed'); });
  };
  useEffect(readSites, []); // eslint-disable-line react-hooks/exhaustive-deps
  const toGone = !!toRaw && !to && sitesState === 'ok';      // the link names a location that is not saved any more
  const [changing, setChanging] = useState(false);
  const [today, setToday] = useState(null);   // { mine, people, sites, movedToday, myToday, undoMinutes }
  const [everyone, setEveryone] = useState(false);
  const [fails, setFails] = useState([]);
  const [last, setLast] = useState(null);     // the last scan's answer — stays until the next scan
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');   // today's list could not be read
  const [guideShut, setGuideShut] = useState(0);
  const [showCam, setShowCam] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  const inputRef = useRef(null);
  const recentRef = useRef({});
  const soundRef = useRef(prefs.scanSound); soundRef.current = prefs.scanSound;
  const everyoneRef = useRef(everyone); everyoneRef.current = everyone;
  const toRef = useRef(to); toRef.current = to;
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const toggleSound = () => setPrefs((p) => { const n = { ...p, scanSound: !p.scanSound }; savePrefs(n); return n; });

  async function load() {
    try { const d = await api.moveShoeToday(admin && everyoneRef.current); setToday(d); setLoadError(''); }
    catch (e) { if (e.unauthorized) return leave(); setLoadError(e.message || 'No answer from the server.'); }
  }
  useEffect(() => { load(); }, [everyone]); // eslint-disable-line react-hooks/exhaustive-deps
  useLive(['shoe_moves'], load, { mount: false, every: 60_000 });

  function signal(kind) {
    if (soundRef.current) { if (kind === 'ok') beepOk(); else beepErr(); }
    try { navigator.vibrate?.(kind === 'ok' ? 30 : [60, 50, 60]); } catch { /* unsupported */ }
  }
  // A scan that was NOT moved: said large at the top until the next scan, and kept in the list.
  function fail(code, reason, why, item = null) {
    const [head, rest] = splitReason(reason);
    setLast({ kind: 'err', code, head, rest, shoe: item ? shoeWords(item) : '', at: new Date() });
    setFails((f) => [{ key: `${code}-${Date.now()}-${f.length}`, code, reason, at: new Date() }, ...f].slice(0, 200));
    signal('err');
    // The server writes the scan_failures row for what it refuses; what this page stops first is logged from here.
    if (why === 'not_a_vin' || why === 'no_site') api.scanFailure({ code, reason: why === 'no_site' ? 'move_no_destination' : why, detail: reason, screen: 'move-shoe' });
  }

  // Keep the scan field focused so a scanner gun types straight in — after a scan, an Undo,
  // a change of destination, and when the camera closes.
  const refocus = () => { if (!showCam && !changing) setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 50); };
  useEffect(refocus, [showCam, changing, to, today, last]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => { if (showCam) { setShowCam(false); return true; } return false; };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam]);

  function pickSite(k) { setTo(k); setChanging(false); setError(''); setLast(null); }

  // A gun does not wait for the server. The scan field stays open while a move is being saved,
  // and the next scans line up behind it, in order — none is typed into a closed field and lost.
  // Each scan keeps the destination that was on the screen when it was scanned.
  const chain = useRef(Promise.resolve());
  const signedOut = useRef(false);            // a 401 ends the line: nothing queued after it is sent
  const [queued, setQueued] = useState(0);    // scans and take-backs waiting or being saved
  const enqueue = (work) => {
    setQueued((n) => n + 1);
    chain.current = chain.current.then(() => (signedOut.current ? null : work())).catch(() => {}).finally(() => setQueued((n) => Math.max(0, n - 1)));
  };
  const leave = () => { signedOut.current = true; onSignOut(); };
  function scan(code) {
    const c = String(code).trim().toUpperCase();
    if (!c) return;
    const now = Date.now();
    if (recentRef.current[c] && now - recentRef.current[c] < 1200) return;   // the gun read it twice
    recentRef.current[c] = now;
    setInput(''); setError('');
    const dest = toRef.current;
    enqueue(() => saveScan(c, dest));
  }
  async function saveScan(c, dest) {
    if (!dest) return fail(c, 'Pick a location first. Nothing was moved: choose “Moving to” above, then scan again.', 'no_site');
    if (!isVinCode(c)) {
      return fail(c, isLocationCode(c) && !isUpcCode(c)
        ? 'Not a sticker. That is a shelf label: scan the SBM-… label on the pair.'
        : 'Not a sticker. Scan the SBM-… label on the pair, not the box barcode.', 'not_a_vin');
    }
    setBusy(true);
    try {
      const r = await api.moveShoe(c, dest);
      setLast({ kind: 'ok', code: c, shoe: shoeWords(r.item), image: r.item?.image || null, from: r.from, to: dest, moveId: r.move?.id, at: new Date() });
      signal('ok');
      await load();
    } catch (e) {
      if (e.unauthorized) return leave();
      const d = e.data || {};
      if (d.already) return fail(c, `Already at ${siteName(dest)}. Nothing to move.`, 'already', d.item);
      if (d.notFound) {
        let reason = 'Sticker not in the system. Not moved: set the pair aside and tell a lead.';
        if (isRollVin(c)) {
          try { const info = await api.checkVin(c); reason = stickerScanMessage(c, info, reason); } catch { /* keep the plain reason */ }
        }
        return fail(c, reason, 'not_found');
      }
      // No answer at all (e.status is set only when the server answered): the move may have been
      // saved. Do not say it was not — re-read the list and send the person to it.
      if (!e.status) {
        await load();
        return fail(c, 'No answer came back for this scan. Look at today’s list: if the pair is in it, the move was saved. If it is not, scan the pair again.', 'error');
      }
      return fail(c, e.message || 'Not saved. Scan the pair once more; if it fails again, set it aside and tell a lead.', d.refused ? 'refused' : 'error', d.item);
    } finally { setBusy(false); }
  }

  // A take-back waits its turn behind the scans already made, so it can never race one of them.
  const undo = (row) => enqueue(() => takeBack(row));
  async function takeBack(row) {
    setBusy(true); setError('');
    try {
      const r = await api.moveShoeUndo(row.id);
      delete recentRef.current[row.vin];
      setLast({ kind: 'undo', code: row.vin, shoe: shoeWords(row), from: row.to_site, to: r.restored, at: new Date() });
      signal('err');
      await load();
    } catch (e) {
      if (e.unauthorized) return leave();
      // Said large and aloud. An answer from the server (e.status) is a refusal: nothing was changed,
      // and its sentence says why. NO answer means the result is not known — the take-back may have
      // gone through — so the person is sent to the list, which is re-read below.
      if (e.status) {
        const [head, rest] = splitReason(`Not taken back. ${e.message || 'The server refused it.'}`);
        setLast({ kind: 'err', code: row.vin, head, rest, shoe: shoeWords(row), at: new Date() });
      } else {
        setLast({ kind: 'err', code: row.vin, head: 'No answer came back for that take-back.', rest: 'Look at the line of this pair in the list: if it says “taken back”, the take-back worked. If it does not, tap Undo again.', shoe: shoeWords(row), at: new Date() });
      }
      signal('err');
      await load();
    }
    finally { setBusy(false); }
  }

  const rows = today?.mine || [];
  const lastMine = rows.find((r) => !r.undone_at && r.username === (user?.username || '') && r.fresh);
  const canUndo = (r) => !r.undone_at && (admin || (r.username === (user?.username || '') && r.fresh));
  const movedHere = (today?.sites || []).find((s) => s.site === to)?.pairs || 0;
  const Route = ({ from, dest }) => (
    <span className="mv-route">
      <span className="mv-place" style={chip(from)}>{siteName(from)}</span>
      <span className="mv-arrow" aria-label="to">→</span>
      <span className="mv-place mv-place--to" style={chip(dest)}>{siteName(dest)}</span>
    </span>
  );

  return (
    <div className="app">
      <TopBar title="Move Shoe" onHome={onHome} onSignOut={onSignOut}
        right={(
          <button className="btn ghost sm" data-guide="sound" onClick={toggleSound} aria-pressed={prefs.scanSound}
            title={prefs.scanSound ? 'Scan sounds on — tap to mute' : 'Scan sounds off — tap to unmute'}>
            {prefs.scanSound ? '🔊' : '🔇'}
          </button>
        )} />
      <div className="mv">
        <div className="card mv-main">
          {/* 1 · WHERE TO: always on screen, large and in the location's own colour. */}
          {to && (
            <div className={`rcn-where rcn-where--${to}`} style={chip(to)} data-testid="move-where">
              <div>
                <span className="rcn-where-lbl">Moving to</span>
                <span className="rcn-where-name"><Icon name="pin" /> {siteName(to)}</span>
                <span className="rcn-where-sub">{movedHere.toLocaleString()} moved here today</span>
              </div>
              <button type="button" className="btn sm" onClick={() => setChanging((v) => !v)}>{changing ? 'Keep' : 'Change'}</button>
            </div>
          )}
          {(!to || changing) && (
            <label className={`rcn-site mv-pick${to ? '' : ' mv-pick--first'}`}>
              <span className="mv-pick-lbl">{to ? 'Change to' : 'Step 1 · Where are the pairs going?'}</span>
              {!to && sitesState === 'loading' && !siteList.length && <span className="muted sm" data-testid="move-sites-loading">Loading the saved locations…</span>}
              {!to && sitesState === 'failed' && (
                <span className="error" data-testid="move-sites-failed">
                  The saved locations could not be loaded{siteList.length ? ', so this list may be out of date' : ''}.{' '}
                  <button type="button" className="btn ghost sm" onClick={readSites}>Try again</button>
                </span>
              )}
              {toGone && <span className="error" data-testid="move-to-gone">The location this page was opened with is not a saved location any more. Pick where the pairs are going.</span>}
              <select value={to} onChange={(e) => pickSite(e.target.value)} data-testid="move-site" aria-label="Moving to">
                <option value="">Pick a location…</option>
                {siteList.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
            </label>
          )}

          {/* 2 · SCAN: the one control that matters. A gun presses Enter itself; the button is for typing. */}
          <form className="mv-scan" onSubmit={(e) => { e.preventDefault(); scan(input); }}>
            <input ref={inputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} aria-label="Scan a sticker"
              placeholder={to ? 'Scan the sticker' : 'Pick a location first'} value={input}
              onChange={(e) => setInput(e.target.value)} disabled={!to} data-testid="move-input" />
            {input.trim() && <button className="btn primary" disabled={!to}>Move</button>}
            <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'} mv-cam`} disabled={!to} onClick={() => setShowCam((v) => !v)}
              title="Scan with the camera" aria-label={showCam ? 'Close camera' : 'Scan with the camera'}><Icon name="camera" /></button>
          </form>
          {showCam && (
            <Suspense fallback={<p className="muted">Loading camera…</p>}>
              <CameraScanner continuous mode="vin" onDetected={scan} onClose={() => setShowCam(false)} zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
            </Suspense>
          )}

          {/* 3 · THE LAST SCAN: stays until the next one. */}
          <div aria-live="assertive" role="status">
            {!last && to && <p className="mv-hint" data-testid="move-hint">Scan each pair you carry to <b>{siteName(to)}</b>. Every scan is saved at once.</p>}
            {last?.kind === 'ok' && (
              <div className="mv-result mv-result--ok" data-testid="move-result">
                <span className="mv-result-ic">✓</span>
                <div className="mv-result-body">
                  <span className="mv-result-head">Moved</span>
                  <span className="mv-result-shoe">{last.shoe}</span>
                  <Route from={last.from} dest={last.to} />
                  <span className="mv-result-code">{last.code} · {estTime(last.at)}</span>
                </div>
                {last.image && <img className="mv-result-img" src={last.image} alt="" />}
              </div>
            )}
            {last?.kind === 'err' && (
              <div className="mv-result mv-result--err" data-testid="move-result">
                <span className="mv-result-ic">!</span>
                <div className="mv-result-body">
                  <span className="mv-result-head">{last.head}</span>
                  {last.rest && <span className="mv-result-rest">{last.rest}</span>}
                  {last.shoe && <span className="mv-result-shoe mv-result-shoe--sm">{last.shoe}</span>}
                  <span className="mv-result-code">{last.code} · {estTime(last.at)}</span>
                </div>
              </div>
            )}
            {last?.kind === 'undo' && (
              <div className="mv-result mv-result--undo" data-testid="move-result">
                <span className="mv-result-ic">↶</span>
                <div className="mv-result-body">
                  <span className="mv-result-head">Taken back</span>
                  <span className="mv-result-shoe">{last.shoe}</span>
                  <span className="mv-result-rest">Back at <b>{siteName(last.to)}</b>.</span>
                  <span className="mv-result-code">{last.code} · {estTime(last.at)}</span>
                </div>
              </div>
            )}
          </div>
          {error && <div className="error mt">{error}</div>}

          {/* 4 · UNDO LAST: names the pair it takes back. */}
          <button type="button" className="btn ghost mv-undo" disabled={busy || queued > 0 || !lastMine} onClick={() => undo(lastMine)} data-testid="move-undo-last">
            {lastMine
              ? <>↶ Undo last: <b>{lastMine.vin}</b>{lastMine.size ? ` · US ${lastMine.size}` : ''}</>
              : <>↶ Undo last <span className="muted sm">(your own scans, for {today?.undoMinutes || 30} minutes)</span></>}
          </button>
        </div>

        <div className="mv-side">
          {/* 5 · TODAY'S MOVES */}
          <div className="card" data-testid="move-list">
            <div className="so-head">
              <b>{everyone ? 'Moved today · everyone' : 'Moved today · you'} <span className="muted" data-testid="move-count">({today ? (everyone ? today.movedToday : today.myToday) : '—'})</span></b>
              {admin && <button className="btn ghost sm" onClick={() => setEveryone((v) => !v)}>{everyone ? 'Only mine' : 'Everyone'}</button>}
            </div>
            {!today && loadError ? (
              <p className="error" data-testid="move-load-error">
                Today’s list could not be loaded ({loadError}). You can keep scanning: every move is still saved.{' '}
                <button type="button" className="btn ghost sm" onClick={load}>Try again</button>
              </p>
            ) : !today ? <p className="muted sm">Loading…</p>
              : !rows.length ? <p className="muted sm">Nothing moved yet today.</p>
                : rows.map((r) => (
                  <div className={`mv-row${r.undone_at ? ' mv-row--undone' : ''}`} key={r.id}>
                    <div className="mv-row-body">
                      <span className="mv-row-shoe">{r.name || r.sku || '—'}{r.size ? ` · US ${r.size}` : ''}</span>
                      <Route from={r.from_site} dest={r.to_site} />
                      <span className="muted sm"><span className="vin">{r.vin}</span> · {estTime(r.created_at)}{everyone ? ` · ${r.user_name || r.username || '—'}` : ''}{r.undone_at ? ' · taken back' : ''}</span>
                    </div>
                    {canUndo(r) && <button className="btn ghost sm" disabled={busy || queued > 0} onClick={() => undo(r)} aria-label={`Undo ${r.vin}`}>Undo</button>}
                  </div>
                ))}
            {today && (today.sites.length > 0 || today.people.length > 1) && (
              <p className="muted sm mt" data-testid="move-totals">
                Everyone today: <b>{today.movedToday}</b>{today.sites.length ? ` · ${today.sites.map((s) => `${siteName(s.site)} ${s.pairs}`).join(' · ')}` : ''}
              </p>
            )}
          </div>

          {/* 6 · NOT MOVED: collapsed; the latest one is already large at the top. */}
          {fails.length > 0 && (
            <details className="card mv-fails" data-testid="move-fails">
              <summary><b>{fails.length} scan{fails.length === 1 ? '' : 's'} not moved</b> <span className="muted sm">tap to see</span></summary>
              {fails.slice(0, 25).map((f) => (
                <div className="scanout-fail" key={f.key}>
                  <span className="vin">{f.code}</span>
                  <span className="muted sm">{f.reason}</span>
                  <span className="muted sm scanout-fail-t">{estTime(f.at)}</span>
                </div>
              ))}
              {fails.length > 25 && <div className="muted sm">+ {fails.length - 25} older</div>}
              <button className="btn ghost sm mt" onClick={() => setFails([])}>Clear the list</button>
            </details>
          )}
        </div>
      </div>
      {/* The "?" guide (docs/context/page-guide.md). A scan made while it is open is not taken. */}
      <PageGuide name="Move Shoe" help={moveShoeHelpFor(admin)} tour={moveShoeTourFor(admin)} closeSignal={guideShut}
        helpKey={moveShoeHelpKey({ camera: showCam, to: !!to, toGone, sites: sitesState, hasSites: siteList.length > 0, changing,
          last: last?.kind || null, hasToday: !!today, loadError: !!loadError, everyone: admin && everyone })}
        onScanWhileOpen={(done) => {
          if (!done) return;
          setGuideShut((n) => n + 1);
          setLast({ kind: 'err', code: 'Guide', head: 'The guide was open, so that scan was not taken.', rest: 'Nothing was moved. Scan the pair again.', shoe: '', at: new Date() });
          signal('err');
        }} />
    </div>
  );
}
