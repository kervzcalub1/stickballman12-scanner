// Scan Out (docs/context/scan-out.md) — every pair that leaves the building is scanned here.
//
// One page in place of Mark Sold + Mark Shipped. A scan is SAVED THE MOMENT IT IS MADE: there
// is no list to submit, so a dead phone or a forgotten "Save" loses nothing. The pair goes to
// Shipped. A wrong scan is taken back with Undo (the pair returns to exactly what it was).
// Receiving adds to our count and this takes away — which is what keeps our system the master
// inventory after the recount.
//
// Staff watch the box and the gun, not the screen: every scan answers with a colour banner AND
// a tone. A scan that did not go through is kept in a list with its reason, and written to
// scan_failures (a failed scan must say what to do, and leave a row).
import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { TopBar } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useLive } from '../hooks.js';
import { isVinCode, isRollVin } from '../lib/codes.js';
import { stickerState, stickerScanMessage } from '../lib/stickerState.js';
import { beepOk, beepErr } from '../lib/beep.js';
import { estTime, PH_DATETIME } from '../lib/format.js';
import { statusLabel } from '../statuses.js';
import { isAdminRole } from '../lib/constants.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { scanOutHelpFor, scanOutHelpKey, scanOutTourFor } from '../lib/help/scanOut.js';
import { PLATFORM_LABEL } from '../lib/orderLedger.js';

const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));
const when = (v) => (v ? `${PH_DATETIME.format(new Date(v))} EST` : '');
const shoeWords = (it) => `${it?.name || it?.sku || it?.vin || ''}${it?.size ? ` · US ${it.size}` : ''}`;

export function ScanOut({ user, navBack, onHome, onSignOut }) {
  const admin = isAdminRole(user?.role);
  const [today, setToday] = useState(null);   // { mine, people, outToday, myToday, shopify, undoMinutes }
  const [everyone, setEveryone] = useState(false);   // admins: list every person's scans
  const [fails, setFails] = useState([]);     // scans that did not go through, newest first
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');   // today's list could not be read
  const [guideShut, setGuideShut] = useState(0);
  const [flash, setFlash] = useState(null);
  const [showCam, setShowCam] = useState(false);
  const [prefs, setPrefs] = useState(loadPrefs);
  // Where the order ledger is on (today.ledger): the shipping label scanned before the pair, and
  // the question "which order is this pair for?" when more than one order fits.
  const [label, setLabel] = useState(null);   // { raw, order: { platformLabel, order, words, ship_by } }
  const [pick, setPick] = useState(null);     // { vin, item, choose: [...], scanLabel, text, unit }
  const labelRef = useRef(null); labelRef.current = label;
  const pickRef = useRef(null); pickRef.current = pick;
  // Is the order ledger started? null = NOT KNOWN YET (today's list has not answered). Known from
  // `today.ledger`, or from an answer only a started ledger gives (a label's order, a question).
  // While it is not known the page behaves as where it is not started (see saveScan).
  const [ledgerOn, setLedgerOn] = useState(null);
  const ledgerRef = useRef(null);
  const knowLedger = (on) => { ledgerRef.current = on; setLedgerOn(on); };
  const inputRef = useRef(null);
  const recentRef = useRef({});
  const flashTimer = useRef(null);
  const soundRef = useRef(prefs.scanSound); soundRef.current = prefs.scanSound;
  const everyoneRef = useRef(everyone); everyoneRef.current = everyone;
  const setCameraZoom = (z) => setPrefs((p) => { const n = { ...p, cameraZoom: z }; savePrefs(n); return n; });
  const toggleSound = () => setPrefs((p) => { const n = { ...p, scanSound: !p.scanSound }; savePrefs(n); return n; });

  async function load() {
    try { const d = await api.scanOutToday(admin && everyoneRef.current); knowLedger(!!d.ledger); setToday(d); setLoadError(''); }
    catch (e) { if (e.unauthorized) return leave(); setLoadError(e.message || 'No answer from the server.'); }
  }
  useEffect(() => { load(); }, [everyone]); // eslint-disable-line react-hooks/exhaustive-deps
  // Other scanners' counts and Shopify's order total follow live (docs/context/live-updates.md).
  useLive(['scan_outs', 'shopify_order_index'], load, { mount: false, every: 60_000 });
  const ledger = ledgerOn === true;

  function pulse(kind, text) {
    setFlash({ kind, text });
    if (soundRef.current) { if (kind === 'ok') beepOk(); else beepErr(); }
    try { navigator.vibrate?.(kind === 'ok' ? 30 : [30, 40, 30]); } catch { /* unsupported */ }
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 2200);
  }
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  function fail(code, reason, why, sticker = null) {
    setFails((f) => [{ key: `${code}-${Date.now()}-${f.length}`, code, reason, at: new Date(), sticker }, ...f].slice(0, 200));
    pulse('err', reason);
    // The server writes the scan_failures row for everything it refuses. Only a scan this page
    // stops BEFORE the server (not a sticker at all) is logged from here.
    if (why === 'not_a_vin') api.scanFailure({ code, reason: why, detail: reason, screen: 'scan-out' });
  }

  // Keep the box focused so a scanner gun types straight in.
  useEffect(() => { if (!showCam) { const t = setTimeout(() => inputRef.current?.focus(), 50); return () => clearTimeout(t); } return undefined; }, [showCam, today, fails]);
  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => { if (showCam) { setShowCam(false); return true; } return false; };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, showCam]);

  // A gun does not wait for the server. The scan field stays open while a scan is being saved,
  // and the next scans line up behind it, in order — none is typed into a closed field and lost.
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
    enqueue(() => saveScan(c));
  }
  // Not a sticker. Where the order ledger is on it may be a shipping label: the server says which
  // order it is for, and the next sticker is tied to that order. Nothing is saved by a label.
  async function readLabel(c) {
    setBusy(true);
    try {
      const r = await api.scanOutLabel(c);
      knowLedger(true);
      setPick(null); setLabel({ raw: c, order: r.order });
      pulse('ok', `Label · ${r.order.platformLabel} ${r.order.order}. Now scan the pair.`);
    } catch (e) {
      if (e.unauthorized) return leave();
      setLabel(null);
      return fail(c, e.status ? e.message : `No answer came back for the label ${c}. Scan the label again.`, 'label');
    } finally { setBusy(false); }
    return undefined;
  }
  async function saveScan(c, more = null) {
    if (!isVinCode(c)) {
      // Only where the page KNOWS the ledger is started. Not known yet (today's list has not
      // answered, or could not be read) is treated as not started: refused here, no request made.
      if (ledgerRef.current === true) return readLabel(c);
      return fail(c, `“${c}” is not a sticker. Scan the SBM-… label on the pair, not the box barcode.`, 'not_a_vin');
    }
    setBusy(true);
    const lab = more ? null : labelRef.current;
    try {
      const r = await api.scanOut(c, more || (lab ? { label: lab.raw } : {}));
      const forOrder = r.order ? ` · ${r.order.platformLabel} ${r.order.order}` : r.orderState === 'no_order' ? ' · no order was found for it' : r.orderState === 'presell' ? ' · a pre-sell pair' : '';
      pulse('ok', `Out · ${shoeWords(r.item)}${forOrder}`);
      if (r.orderState) knowLedger(true);
      // Only THIS pair's question is answered by this save. A question still open for another pair
      // stays on the screen: that pair is not scanned out until somebody answers it.
      setPick((p) => (p && p.vin === c ? null : p));
      if (lab && !(r.orderLeft > 0)) setLabel(null);
      await load();
    } catch (e) {
      if (e.unauthorized) return leave();
      const d = e.data || {};
      // More than one order fits this pair (or its order has a label that was not scanned):
      // nothing is saved until the person picks the order.
      if (d.choose) {
        knowLedger(true);
        // One question fits on the screen. The pair whose question this one replaces was NOT
        // scanned out: say so in the list of scans not saved, so that it is scanned again.
        const waiting = pickRef.current;
        if (waiting && waiting.vin !== c) fail(waiting.vin, `${waiting.vin} was not scanned out: no order was chosen for it before the next pair needed an answer. Scan ${waiting.vin} again.`, 'error');
        setPick({ vin: c, item: d.item, choose: d.choose, scanLabel: !!d.scanLabel, text: e.message, unit: '' });
        return pulse('err', d.scanLabel ? 'Scan the shipping label first.' : 'Choose the order for this pair.');
      }
      if (d.labelDone) setLabel(null);
      if (d.already) {
        const a = d.already;
        return fail(c, a.viaScan
          ? `${c} was already scanned out${a.by ? ` by ${a.by}` : ''}${a.at ? `, ${when(a.at)}` : ''}. If this is another pair wearing the same sticker, set it aside and tell a lead.`
          : `${c} is already marked Shipped (not from this page). If the pair is in your hand, set it aside and tell a lead.`, 'already_out');
      }
      if (d.notFound) {
        // The single most common failure on the floor: a real sticker with no pair behind it.
        let reason = `No pair wears the sticker ${c}. Set the pair aside and tell a lead: it was never received.`; let sticker = null;
        if (isRollVin(c)) {
          try { const info = await api.checkVin(c); sticker = stickerState(info); reason = stickerScanMessage(c, info, reason); } catch { /* keep the plain reason */ }
        }
        return fail(c, reason, sticker ? sticker.key : 'not_found', sticker);
      }
      // No answer at all (e.status is set only when the server answered): the scan may have been
      // saved. Do not say it was not — re-read the list and send the person to it.
      if (!e.status) {
        await load();
        return fail(c, `No answer came back for ${c}. Look at today’s list: if the pair is in it, the scan was saved. If it is not, scan the pair again.`, 'error');
      }
      return fail(c, e.message || 'The scan could not be saved. Scan the pair once more; if it fails again, set it aside and tell a lead.', d.refused ? 'refused' : 'error');
    } finally { setBusy(false); }
  }

  const pickOrder = () => { const p = pick; if (p?.unit) enqueue(() => saveScan(p.vin, { unit: Number(p.unit) })); };

  // A take-back waits its turn behind the scans already made, so it can never race one of them.
  const undo = (row) => enqueue(() => takeBack(row));
  async function takeBack(row) {
    setBusy(true); setError('');
    try {
      const r = await api.scanOutUndo(row.id);
      delete recentRef.current[row.vin];
      pulse('err', `Taken back · ${row.vin} is ${statusLabel(r.restored)} again.`);
      await load();
    } catch (e) {
      if (e.unauthorized) return leave();
      // Said aloud and kept on the screen. An answer from the server (e.status) is a refusal: nothing
      // was changed, and its sentence says why. NO answer means the result is not known — the
      // take-back may have gone through — so the person is sent to the list, which is re-read below.
      const m = e.status
        ? `${row.vin} was NOT taken back. ${e.message || 'The server refused it.'}`
        : `No answer came back for the take-back of ${row.vin}. Look at its line in the list: if it says “taken back”, the take-back worked. If it does not, tap Undo again.`;
      setError(m); pulse('err', m);
      await load();
    }
    finally { setBusy(false); }
  }

  const rows = today?.mine || [];
  const live = rows.filter((r) => !r.undone_at);
  const lastMine = live.find((r) => r.username === (user?.username || '') && r.fresh);
  const canUndo = (r) => !r.undone_at && (admin || (r.username === (user?.username || '') && r.fresh));
  const sx = today?.shopify;
  const gap = sx?.pairs != null ? sx.pairs - (today?.outToday || 0) : null;

  return (
    <div className="app">
      <TopBar title="Scan Out" onHome={onHome} onSignOut={onSignOut}
        right={(
          <button className="btn ghost sm" data-guide="sound" onClick={toggleSound} aria-pressed={prefs.scanSound}
            title={prefs.scanSound ? 'Scan sounds on — tap to mute' : 'Scan sounds off — tap to unmute'}>
            {prefs.scanSound ? '🔊' : '🔇'}
          </button>
        )} />
      <div className="card">
        {flash && (
          <div className={`scan-flash scan-flash--${flash.kind === 'ok' ? 'vin' : 'err'}`} role="status" aria-live="assertive" data-testid="so-flash">
            <span className="scan-flash-ic">{flash.kind === 'ok' ? '✓' : '!'}</span>
            <span>{flash.text}</span>
          </div>
        )}

        <div className="scanout-stats">
          <div className="scanout-stat" data-testid="so-mine"><span className="scanout-num">{today ? today.myToday : '—'}</span><span className="scanout-lbl">You, today</span></div>
          <div className="scanout-stat" data-testid="so-all"><span className="scanout-num">{today ? today.outToday : '—'}</span><span className="scanout-lbl">Everyone, today</span></div>
          <div className="scanout-stat" data-testid="so-orders" title={sx?.read_at ? `Shopify orders last read ${when(sx.read_at)}` : undefined}>
            <span className="scanout-num">{sx?.pairs == null ? '—' : sx.pairs}</span><span className="scanout-lbl">Pairs ordered today</span>
          </div>
          <div className={`scanout-stat${fails.length ? ' bad' : ''}`}><span className="scanout-num">{fails.length}</span><span className="scanout-lbl">Errors</span></div>
        </div>
        {gap != null && (sx.pairs > 0 || (today?.outToday || 0) > 0) && (
          <p className="muted sm so-gap" data-testid="so-gap">
            {gap > 0 ? <><b>{gap}</b> pair{gap === 1 ? '' : 's'} ordered today {gap === 1 ? 'has' : 'have'} not been scanned out yet.</>
              : gap < 0 ? <><b>{-gap}</b> more pair{gap === -1 ? '' : 's'} scanned out today than Shopify has orders for today (orders from earlier days, or a sale that did not reach Shopify).</>
                : <>Every pair ordered today has been scanned out.</>}
            {' '}These are two totals side by side, in EST.{ledger ? ' A pair you scan is tied to the order that waits for it; the order is named on its line below.' : ' No order is matched to a pair.'}
          </p>
        )}

        <form className="searchrow" onSubmit={(e) => { e.preventDefault(); scan(input); }}>
          <input ref={inputRef} autoFocus autoCapitalize="characters" autoCorrect="off" aria-label="Scan a sticker"
            placeholder={ledger ? 'Scan the shipping label, then the sticker (SBM-…)' : 'Scan the sticker (SBM-…)'} value={input} onChange={(e) => setInput(e.target.value)} data-testid="so-input" />
          <button className="btn primary">Scan out</button>
          <button type="button" className={`btn ${showCam ? 'primary' : 'ghost'}`} onClick={() => setShowCam((v) => !v)} title="Scan with camera"><Icon name="camera" /> {showCam ? 'Close camera' : 'Camera'}</button>
        </form>
        {showCam && (
          <Suspense fallback={<p className="muted">Loading camera…</p>}>
            <CameraScanner continuous mode="vin" onDetected={scan} onClose={() => setShowCam(false)} zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
          </Suspense>
        )}
        {label && (
          <div className="so-order" data-testid="so-label" role="status">
            <b>Label: {label.order.platformLabel} order {label.order.order}</b>
            <span>{label.order.words}</span>
            {label.order.ship_by && <span className="muted sm">Ship by {when(label.order.ship_by)}.</span>}
            <span>Now scan the sticker on the pair for this label.</span>
            <button type="button" className="btn ghost sm" onClick={() => setLabel(null)}>Clear the label</button>
          </div>
        )}
        {pick && (
          <div className="so-order so-order--ask" data-testid="so-pick" role="alert">
            <b>{pick.text}</b>
            <span className="muted sm">{pick.vin} · {shoeWords(pick.item)}. Nothing is saved until you choose.</span>
            <select className="input" aria-label="Order for this pair" value={pick.unit} onChange={(e) => setPick((p) => (p ? { ...p, unit: e.target.value } : p))}>
              <option value="">Choose the order…</option>
              {pick.choose.map((c) => (
                <option key={c.unit} value={c.unit}>{c.platformLabel} · {c.order}{c.ordered_at ? ` · ordered ${when(c.ordered_at)}` : ''}</option>
              ))}
            </select>
            <div className="so-order-btns">
              <button type="button" className="btn primary" disabled={!pick.unit || queued > 0} onClick={pickOrder}>Scan out for this order</button>
              <button type="button" className="btn ghost" onClick={() => setPick(null)}>Not now</button>
            </div>
          </div>
        )}
        {error && <div className="error mt">{error}</div>}
        <p className="muted sm mt">Scan the sticker on <b>every pair that leaves</b>, as you pack it. Each scan is saved at once and the pair is marked <b>Shipped</b>. Scanned the wrong pair? Tap <b>Undo</b>.</p>
        {ledger && <p className="muted sm">When the parcel has a shipping label, scan the <b>label first</b> and then the pair: the pair is tied to that order. With no label, scan the pair: the system finds its order, or asks you to choose it.</p>}
      </div>

      <div className="batch-bar">
        <button className="btn ghost" onClick={onHome}>← Home</button>
        <div className="batch-totals"><b>{today ? today.myToday : 0}</b> scanned out by you today</div>
        <button className="btn ghost" disabled={busy || queued > 0 || !lastMine} onClick={() => undo(lastMine)} data-testid="so-undo-last"
          title={lastMine ? `Take back ${lastMine.vin}` : `Nothing to take back (your own scans, for ${today?.undoMinutes || 30} minutes)`}>↶ Undo last</button>
      </div>

      {fails.length > 0 && (
        <div className="card scanout-fails" data-testid="so-fails">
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

      <div className="card" data-testid="so-list">
        <div className="so-head">
          <b>{everyone ? 'Scanned out today, everyone' : 'Scanned out today, by you'}</b>
          {admin && <button className="btn ghost sm" onClick={() => setEveryone((v) => !v)}>{everyone ? 'Only mine' : 'Everyone'}</button>}
        </div>
        {!today && loadError ? (
          <p className="error" data-testid="so-load-error">
            Today’s list could not be loaded ({loadError}). You can keep scanning: every scan is still saved.{' '}
            <button type="button" className="btn ghost sm" onClick={load}>Try again</button>
          </p>
        ) : !today ? <p className="muted sm">Loading…</p>
          : !rows.length ? <p className="muted sm">Nothing scanned out yet today.</p>
            : rows.map((r) => (
              <div className={`so-row${r.undone_at ? ' so-row--undone' : ''}`} key={r.id}>
                <span className="vin">{r.vin}</span>
                <span className="so-row-shoe">{r.name || r.sku || '—'}{r.size ? ` · US ${r.size}` : ''}{r.sku && r.name ? <span className="muted sm"> · {r.sku}</span> : null}</span>
                <span className="muted sm">{estTime(r.created_at)}{everyone ? ` · ${r.user_name || r.username || '—'}` : ''}{r.order_no ? ` · ${PLATFORM_LABEL[r.order_platform] || r.order_platform || ''} ${r.order_no}` : r.order_state === 'no_order' ? ' · no order found' : r.order_state === 'presell' ? ' · pre-sell pair' : ''}{r.undone_at ? ' · taken back' : ''}</span>
                {canUndo(r) ? <button className="btn ghost sm" disabled={busy || queued > 0} onClick={() => undo(r)}>Undo</button> : <span />}
              </div>
            ))}
        {today && today.people.length > 1 && (
          <p className="muted sm mt">By person today: {today.people.map((p) => `${p.who} ${p.pairs}`).join(' · ')}</p>
        )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). A scan gun is a keyboard: a scan made while
          the guide is open is not taken, and the page says so. */}
      <PageGuide name="Scan Out" help={scanOutHelpFor(admin, ledger)} tour={scanOutTourFor(admin, ledger)} closeSignal={guideShut}
        helpKey={scanOutHelpKey({ ledger, pick: pick ? (pick.scanLabel ? 'label' : 'order') : null, label: !!label, camera: showCam, error: !!error, hasToday: !!today, loadError: !!loadError, fails: fails.length,
          everyone: admin && everyone, rows: rows.length, canUndoLast: !!lastMine })}
        onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); pulse('err', 'The guide was open, so that scan was not taken. Scan the pair again.'); } }} />
    </div>
  );
}
