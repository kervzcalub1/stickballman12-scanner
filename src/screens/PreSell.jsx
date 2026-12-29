// Pre-sell — shipments that were sold before they landed.
//
// Those units must NOT be listed to II or the stores: they are already spoken for, and
// offering them again would sell somebody else's pair. So a pre-sell shipment sits out of
// the PH listing world entirely (`items.pre_sell`, guarded in phListItems, pendingCounts,
// the GI refresh and the repricer) and surfaces only here.
//
// The job on this page is one question per row — how many of these are covered by an
// order? — and then one button. What is left over is freed for listing by clearing
// `pre_sell`, which puts it on PH's New Inventory dated by the day it was freed
// (pre-sell.md: that date is what stops a pair off an older shipment landing outside the
// window PH is looking at).
//
// The page also carries the two CORRECTIONS, because pre-sell is declared per shoe at
// receiving and can therefore be got wrong in both directions:
//   · "Not pre-sell" frees one shoe of a shipment — the fix for a batch where one SKU of
//     fifteen was spoken for and all fifteen were held.
//   · "Hold another shoe" puts one back, which is the expensive mistake: a held pair
//     that nobody marked reaches PH, gets listed, and can be sold to a second buyer.
//
// The WAREHOUSE answers all of it, not PH: the team holding the shipment is the one that
// knows which pairs an order covers. PH's part starts after release, when the freed pairs
// appear on New Inventory to be priced and listed to II and the platforms.
//
// Two ways to answer the question, because the warehouse works both ways: type the count
// for a row of identical pairs, or scan the 1ID of a specific one. Both end at the same
// place — `status = 'pre_sold'`, which keeps the pair in inventory as a real thing on a
// shelf that is spoken for. NOT `sold`: that is terminal here, and claiming it before the
// pair has shipped would strand it if the pre-sale fell through.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar, Modal, LabelSheet } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { compareSizes } from '../lib/codes.js';
import { estDate } from '../lib/format.js';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive, afterTyping } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { PRE_SELL_HELP, preSellHelpKey, preSellTour } from '../lib/help/preSell.js';

// A live re-read waits for whoever is typing a count to leave the box. Those inputs are
// uncontrolled and KEYED on the server's count, so a re-read landing mid-number would
// remount the box and throw the half-typed figure away. The scan field is deliberately
// outside this selector: it holds focus all the time and must never block updates.

export function PreSell({ onHome, onSignOut }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  // A read of the list that failed, kept apart from the red message about an action: it is
  // cleared by the next read that works, and a FIRST read that failed is not "Loading…" for
  // ever (page-guide QA, 2026-12-28 EST).
  const [loadError, setLoadError] = useState('');
  const [guideShut, setGuideShut] = useState(0);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);
  const [scan, setScan] = useState('');
  const scanRef = useRef(null);
  const [confirm, setConfirm] = useState(null); // { kind:'release'|'not_presell', ship, shoe?, n }
  const [holdPick, setHoldPick] = useState(null); // { ship, shoes|null }
  // A size row whose pairs were received with no 1ID (pre-sell pairs need none) and now
  // need one — they cannot be freed for listing bare. { ship, shoe, row, err }.
  const [idFor, setIdFor] = useState(null);
  const [idScan, setIdScan] = useState('');
  const idScanRef = useRef(null);
  const [labels, setLabels] = useState(null);
  // To work / Done. A shipment whose every pair is spoken for has nothing left to answer,
  // so it leaves the worklist — but stays one tap away, because a pre-sale that falls
  // through is normal and lowering its count is how the pair comes back. In the URL so
  // a refresh keeps the tab.
  const [view, setView] = useQueryParam('view', 'work');

  const load = () => api.presellList()
    .then((r) => { setRows(r.rows || []); setLoadError(''); })
    .catch((e) => { if (e.unauthorized) return onSignOut(); setLoadError(e.message || 'The server did not answer.'); });
  // Wrapped, NOT `useEffect(load, [])`: `load` returns a promise, and React treats
  // anything an effect returns as its cleanup function — "destroy is not a function".
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Live (docs/context/live-updates.md): a pair marked sold at another desk, a shoe freed,
  // a pre-sold pair scanned out — the rows, the To work / Done split and the totals move
  // without F5. Held while a confirm or the hold picker is open or a save is in flight.
  useLive(['items', 'batches'], async () => {
    await afterTyping('.presell-rows');
    try {
      const n = (await api.presellList()).rows || [];
      setRows((cur) => (JSON.stringify(cur) === JSON.stringify(n) ? cur : n));
      setLoadError('');
    } catch (e) { if (e.unauthorized) onSignOut(); }
  }, { mount: false, paused: busy || !!confirm || !!holdPick || !!idFor });

  const pulse = (kind, text) => { setFlash({ kind, text }); setTimeout(() => setFlash(null), 2200); };

  // Grouped the way the question is asked: shipment → shoe → size.
  const shipments = useMemo(() => {
    const m = new Map();
    for (const r of rows || []) {
      const b = Number(r.batch_id);
      if (!m.has(b)) m.set(b, { id: b, code: r.batch_code, supplier: r.supplier_name, date: r.date_received, shoes: new Map() });
      const ship = m.get(b);
      const k = r.sku || r.name || '—';
      if (!ship.shoes.has(k)) ship.shoes.set(k, { sku: r.sku, name: r.name, sizes: [] });
      ship.shoes.get(k).sizes.push(r);
    }
    for (const s of m.values()) {
      for (const sh of s.shoes.values()) sh.sizes.sort((a, b) => compareSizes(a.size, b.size));
      s.remaining = [...s.shoes.values()].flatMap((sh) => sh.sizes).reduce((n, r) => n + Number(r.remains), 0);
    }
    return [...m.values()];
  }, [rows]);
  const toWork = shipments.filter((s) => s.remaining > 0);
  const done = shipments.filter((s) => s.remaining < 1);
  const showDone = view === 'done';
  const shown = showDone ? done : toWork;

  // The box is uncontrolled and keyed on the server's count, so it only goes back to the
  // truth by itself when that count CHANGES. Every path that saves nothing puts the saved
  // number back by hand — otherwise the box keeps a figure the server never took (a number
  // over Arrived on a row already full, a save that failed). An EMPTIED box is not "0": it
  // used to hand every sold pair of the row back the moment the box was left.
  async function setSold(row, qty, box) {
    const back = () => { if (box) box.value = String(row.sold); };
    if (String(qty ?? '').trim() === '') return back();
    const n = Math.max(0, Math.min(Number(row.arrived) || 0, parseInt(qty, 10) || 0));
    if (n === Number(row.sold)) return back();
    setBusy(true); setError('');
    try {
      await api.presellMarkSold({ batchId: row.batch_id, sku: row.sku, size: row.size, qty: n });
      await load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); back(); }
    finally { setBusy(false); }
  }

  // The scan path: name one pair instead of counting a row. Same end state.
  async function scanSold(code) {
    const vin = String(code).trim();
    if (!vin) return;
    setScan(''); setError('');
    try {
      const r = await api.presellMarkSold({ vin });
      pulse('ok', `✓ ${r.item?.vin || vin} marked sold${r.item?.size ? ` · size ${r.item.size}` : ''}`);
      await load();
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError(e.message); pulse('err', e.message);
      // A refused scan leaves a row (scan-failures.md), like a refused sticker further down.
      api.scanFailure({ code: vin, reason: 'presell_mark_refused', detail: e.message, screen: 'presell' });
    } finally { scanRef.current?.focus(); }
  }

  // Free held pairs: the whole shipment, or one shoe of it. Same endpoint, same end
  // state — `reason` only decides what the unit's history says about why.
  async function doFree({ kind, ship, shoe }) {
    setConfirm(null); setBusy(true); setError('');
    try {
      const reason = kind === 'not_presell' ? 'not_presell' : null;
      let r;
      if (shoe && shoe.sku == null) {
        // A shoe with NO style code can only be told from another such shoe by its sizes
        // (that is how this page lists them), so it is freed size by size — never by
        // "code is empty", which would take every other code-less shoe of the shipment too.
        r = { released: 0 };
        for (const row of shoe.sizes) {
          if (Number(row.remains) < 1) continue;
          const one = await api.presellRelease(ship.id, { sku: null, size: row.size ?? null, reason });
          r.released += Number(one.released) || 0;
        }
      } else {
        r = await api.presellRelease(ship.id, shoe ? { sku: shoe.sku, reason } : {});
      }
      pulse('ok', `${r.released} pair${r.released === 1 ? '' : 's'} freed — the PH team picks them up on New Inventory.`);
      await load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  }

  // Put a 1ID on a bare pre-sell pair. Scan a pre-printed sticker (one pair per scan), or
  // print labels — and printing is TWO steps: the labels are fetched and printed, and the
  // pairs only stop being bare when somebody says the labels are on them. A print dialog
  // that was cancelled changes nothing.
  const bareLeft = idFor ? Number((rows || []).find((r) => Number(r.batch_id) === idFor.ship.id && r.sku === idFor.row.sku && r.size === idFor.row.size)?.no_sticker || 0) : 0;
  const idFail = (e, code) => {
    if (e.unauthorized) return onSignOut();
    setIdFor((f) => (f ? { ...f, err: e.message } : f));
    // A refused scan leaves a row (scan-failures.md) — "it keeps refusing my sticker" is
    // then answerable from data.
    if (code) api.scanFailure({ code, reason: 'presell_sticker_refused', detail: e.message, screen: 'presell' });
  };
  async function putId(code) {
    const vin = String(code || '').trim();
    setIdScan('');
    if (!idFor || !vin) return;
    setBusy(true); setIdFor((f) => (f ? { ...f, err: '' } : f));
    try {
      const r = await api.presellSticker(idFor.ship.id, idFor.row.sku, idFor.row.size, 'scan', { vin });
      pulse('ok', `✓ ${r.items?.[0]?.vin || vin} is on a pair${r.left ? ` — ${r.left} more of this size` : ''}`);
      if (!r.left) setIdFor(null);
      await load();
    } catch (e) { idFail(e, vin); }
    finally { setBusy(false); setTimeout(() => idScanRef.current?.focus(), 0); }
  }
  async function printIds() {
    if (!idFor) return;
    setBusy(true); setIdFor((f) => (f ? { ...f, err: '' } : f));
    try {
      const r = await api.presellSticker(idFor.ship.id, idFor.row.sku, idFor.row.size, 'labels');
      setIdFor((f) => (f ? { ...f, printed: (r.items || []).map((i) => i.vin) } : f));
      setLabels(r.items || []);
    } catch (e) { idFail(e); }
    finally { setBusy(false); }
  }
  async function labelsOn() {
    if (!idFor?.printed?.length) return;
    setBusy(true); setIdFor((f) => (f ? { ...f, err: '' } : f));
    try {
      const r = await api.presellSticker(idFor.ship.id, idFor.row.sku, idFor.row.size, 'labelled', { vins: idFor.printed });
      pulse('ok', `${r.confirmed} pair${r.confirmed === 1 ? '' : 's'} now ${r.confirmed === 1 ? 'has its' : 'have their'} label${r.left ? ` — ${r.left} of this size still ${r.left === 1 ? 'has' : 'have'} no 1ID` : ` — ${r.confirmed === 1 ? 'it' : 'they'} can be freed for listing.`}`);
      // Anything still bare keeps the dialog open: closing it would read as "all done".
      if (r.left) setIdFor((f) => (f ? { ...f, printed: null, err: `${r.left} pair${r.left === 1 ? '' : 's'} of this size still ${r.left === 1 ? 'has' : 'have'} no 1ID — scan a sticker onto each, or print again.` } : f));
      else setIdFor(null);
      await load();
    } catch (e) { idFail(e); }
    finally { setBusy(false); }
  }

  // The way back. Opening the picker fetches the shipment's shoes so the unheld ones can
  // be offered by name — nobody should have to type a style code to correct a tick.
  async function openHoldPick(ship) {
    setHoldPick({ ship, shoes: null }); setError('');
    try {
      const r = await api.presellShoes(ship.id);
      setHoldPick((h) => (h && h.ship.id === ship.id ? { ...h, shoes: r.shoes || [] } : h));
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); setHoldPick(null); }
  }

  async function hold(ship, shoe) {
    setHoldPick(null); setBusy(true); setError('');
    try {
      const r = await api.presellHold(ship.id, shoe.sku);
      pulse('ok', `${r.held} pair${r.held === 1 ? '' : 's'} of ${shoe.name || shoe.sku} held as pre-sell.`);
      await load();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  }

  // A dialog of the page has no text in the "?" guide: an open guide closes when one opens.
  const dialogOpen = !!confirm || !!holdPick || !!idFor || !!labels;
  useEffect(() => { if (dialogOpen) setGuideShut((n) => n + 1); }, [dialogOpen]);

  return (
    <div className="app">
      <TopBar title="Pre-sell" onHome={onHome} onSignOut={onSignOut} />
      <div className="wrap-narrow">
        <p className="muted sm" data-guide="presell-intro">
          Shipments sold <b>before</b> they arrived. Nothing here is listed to II or the stores — it is
          already spoken for. Say how many of each size an order covers, then free the rest: that hands
          them to the PH team on <b>New Inventory</b> to price and list. A shoe that was never pre-sell
          can be freed on its own, and one that was missed can be put back.
        </p>
        {error && <div className="po-err" data-testid="presell-error">{error}</div>}
        {/* A read that failed says so, with a way to read again. With rows on screen they
            may be old; with none, this stands where "Loading…" used to stay for ever. */}
        {loadError && (
          <div className="po-err" data-testid="presell-load-failed">
            {rows == null ? 'The list was not loaded.' : 'The list was not read again, so the numbers below may be old.'} {loadError}{' '}
            <button type="button" className="btn sm" onClick={load}>↻ Try again</button>
          </div>
        )}
        <div className="scan-flash-live" role="status" aria-live="polite">
          {flash && <div className={`scan-flash ${flash.kind === 'err' ? 'dup' : 'added'}`}>{flash.text}</div>}
        </div>

        {/* Scan a 1ID to mark that exact pair, when you'd rather name it than count it. */}
        <form className="searchrow presell-scan" onSubmit={(e) => { e.preventDefault(); scanSold(scan); }}>
          {/* No `inputMode="none"` here, unlike the bench scan fields: this page is worked
              from a desk as often as a scanner, so typing a VIN has to stay possible. */}
          <input ref={scanRef} value={scan} autoCapitalize="characters" autoCorrect="off"
            placeholder="Scan a 1ID / VIN to mark that pair sold" onChange={(e) => setScan(e.target.value)} />
          <button className="btn primary" disabled={busy}>Mark sold</button>
        </form>

        {rows != null && shipments.length > 0 && (
          <div className="seg presell-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={!showDone} className={`seg-btn ${!showDone ? 'on' : ''}`}
              onClick={() => setView('work')}>To work<span className="seg-n">{toWork.length}</span></button>
            <button type="button" role="tab" aria-selected={showDone} className={`seg-btn ${showDone ? 'on' : ''}`}
              onClick={() => setView('done')}>Done<span className="seg-n">{done.length}</span></button>
          </div>
        )}

        {rows == null ? (loadError ? null : <p className="muted" data-testid="presell-loading">Loading…</p>)
          : shipments.length === 0 ? (
            <div className="card empty-state" data-testid="presell-empty">
              No pre-sell shipments waiting. A shipment lands here when it is ticked
              <b> Pre-sell</b> at receiving.
            </div>
          ) : shown.length === 0 ? (
            <div className="card empty-state" data-testid="presell-empty">
              {showDone
                ? 'No shipment is fully spoken for yet.'
                : <>Nothing to work — every pair on a pre-sell shipment is marked sold. Those shipments are under <b>Done</b>.</>}
            </div>
          ) : shown.map((ship) => {
            const all = [...ship.shoes.values()].flatMap((sh) => sh.sizes);
            const arrived = all.reduce((n, r) => n + Number(r.arrived), 0);
            const sold = all.reduce((n, r) => n + Number(r.sold), 0);
            const remaining = arrived - sold;
            return (
              <div className="card presell-ship" key={ship.id}>
                <div className="po-card-top">
                  <h3 className="rows-title">{ship.code}</h3>
                  <span className="muted sm">{ship.supplier}{ship.date ? ` · ${estDate(ship.date)}` : ''}</span>
                </div>
                <div className="presell-totals muted sm">
                  <b>{arrived}</b> arrived · <b>{sold}</b> sold · <b>{remaining}</b> to list
                  {all.some((r) => Number(r.no_sticker) > 0) && <> · <b>{all.reduce((a, r) => a + Number(r.no_sticker || 0), 0)}</b> with no 1ID</>}
                </div>

                {[...ship.shoes.values()].map((sh) => (
                  <div className="presell-shoe" key={sh.sku || sh.name}>
                    <div className="presell-shoe-head">
                      <span className="po-line-name">{sh.name || sh.sku}</span>
                      <span className="po-line-meta">{sh.sku}</span>
                      {/* One shoe out of the hold, which whole-batch release cannot do:
                          freeing the fourteen marked in error would otherwise free the
                          one that is genuinely spoken for with them. */}
                      {/* Off when the shoe has no pair left to free (every pair is marked
                          sold): the dialog used to open on "0 pairs", and the server refused. */}
                      <button className="btn ghost sm presell-shoe-act" disabled={busy || sh.sizes.every((r) => Number(r.remains) < 1)}
                        onClick={() => setConfirm({ kind: 'not_presell', ship, shoe: sh, n: sh.sizes.reduce((a, r) => a + Number(r.remains), 0), bare: sh.sizes.reduce((a, r) => a + Number(r.no_sticker || 0), 0) })}>
                        Not pre-sell
                      </button>
                    </div>
                    <div className="presell-rows">
                      <div className="presell-row head" aria-hidden="true">
                        <span>Size</span><span>Arrived</span><span>Sold</span><span>Remains</span>
                      </div>
                      {sh.sizes.map((r) => (
                        <div className={`presell-row ${Number(r.remains) === 0 ? 'done' : ''}`} key={`${r.sku}|${r.size}`}>
                          <span className="presell-size">{r.size || '—'}
                            {Number(r.no_sticker) > 0 && (
                              <button type="button" className="presell-noid" disabled={busy}
                                title="Received as pre-sell with no 1ID. Put one on before freeing it for listing."
                                onClick={() => { setIdScan(''); setIdFor({ ship, shoe: sh, row: r, err: '' }); }}>
                                no 1ID ×{r.no_sticker}
                              </button>
                            )}
                          </span>
                          <span className="presell-n">{r.arrived}</span>
                          <span className="presell-sold">
                            {/* Uncontrolled so typing is never fought mid-edit — but keyed on
                                the server's count, so a clamped or rejected number is replaced
                                by the truth rather than left standing on screen. */}
                            <input type="number" min="0" max={r.arrived} inputMode="numeric"
                              key={String(r.sold)} defaultValue={r.sold} disabled={busy}
                              onBlur={(e) => setSold(r, e.target.value, e.currentTarget)}
                              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                          </span>
                          <span className="presell-n">{r.remains}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}

                <div className="presell-actions">
                  <button className="btn primary" disabled={busy || remaining < 1}
                    onClick={() => setConfirm({ kind: 'release', ship, n: remaining, bare: all.reduce((a, r) => a + Number(r.no_sticker || 0), 0) })}>
                    <Icon name="refresh" /> Free the {remaining} remaining for listing
                  </button>
                  {/* The mirror of "Not pre-sell". Under-holding is the expensive
                      direction: an unmarked pair reaches PH, gets listed, and can be
                      sold to a second buyer while the first order still stands. */}
                  <button className="btn ghost" disabled={busy} onClick={() => openHoldPick(ship)}>
                    ＋ Hold another shoe
                  </button>
                  {remaining < 1 && <span className="muted sm" data-guide="presell-done-note">Every pair is spoken for — nothing to send to the PH team. They leave through the normal scan-out; lower a count here if a sale falls through.</span>}
                </div>
              </div>
            );
          })}

        {confirm && (
          <Modal type="warn"
            title={confirm.kind === 'not_presell'
              ? `${confirm.shoe.name || confirm.shoe.sku} — not pre-sell?`
              : `Free ${confirm.n} pair${confirm.n === 1 ? '' : 's'} from ${confirm.ship.code}?`}
            message={confirm.kind === 'not_presell'
              ? `${confirm.n} pair${confirm.n === 1 ? '' : 's'} of this shoe stop being held and go to the PH team on New Inventory to price and list. The rest of ${confirm.ship.code} stays exactly as it is, and anything already marked sold stays put.`
              : 'They stop being pre-sell and land on New Inventory, where the PH team prices and lists them. Anything already marked sold stays put.'}
            onClose={() => setConfirm(null)}>
            {confirm.bare > 0 ? (
              <div className="po-err">
                {confirm.bare} of {confirm.n === 1 ? 'this pair' : 'these pairs'} {confirm.bare === 1 ? 'has' : 'have'} <b>no 1ID</b> yet.
                A pair needs its 1ID before it can be listed — tap <b>no 1ID</b> beside each size, put one on, then free {confirm.bare === 1 ? 'it' : 'them'}.
              </div>
            ) : (
              <button className="btn primary" disabled={busy} onClick={() => doFree(confirm)}>
                {confirm.kind === 'not_presell' ? 'Free this shoe' : 'Free them'}
              </button>
            )}
            <button className="btn ghost" disabled={busy} onClick={() => setConfirm(null)}>{confirm.bare > 0 ? 'Close' : 'Cancel'}</button>
          </Modal>
        )}

        {idFor && (
          <Modal type="warn"
            title={`Put a 1ID on — ${idFor.shoe.name || idFor.shoe.sku}${idFor.row.size ? ` · size ${idFor.row.size}` : ''}`}
            message={`${bareLeft || idFor.row.no_sticker} pair${(bareLeft || Number(idFor.row.no_sticker)) === 1 ? '' : 's'} of this size came in as pre-sell with no 1ID. A pair needs one before it can be listed: stick a pre-printed 1ID on each and scan it here, one at a time — or print labels, stick them on, and confirm.`}
            onClose={() => setIdFor(null)}>
            <form className="searchrow presell-id-scan" onSubmit={(e) => { e.preventDefault(); putId(idScan); }}>
              <input ref={idScanRef} autoFocus value={idScan} autoCapitalize="characters" autoCorrect="off"
                placeholder="Scan the 1ID sticker" onChange={(e) => setIdScan(e.target.value)} />
              <button className="btn primary" disabled={busy || !idScan.trim()}>Put on</button>
            </form>
            {idFor.err && <div className="po-err">{idFor.err}</div>}
            {idFor.printed?.length > 0 ? (
              <>
                <p className="muted sm presell-id-printed">
                  {idFor.printed.length} label{idFor.printed.length === 1 ? ' was' : 's were'} sent to print. Nothing has changed yet —
                  say so once {idFor.printed.length === 1 ? 'it is' : 'they are'} stuck on the pair{idFor.printed.length === 1 ? '' : 's'}.
                </p>
                <button className="btn primary" disabled={busy} onClick={labelsOn}>
                  Yes — the label{idFor.printed.length === 1 ? ' is' : 's are'} on the pair{idFor.printed.length === 1 ? '' : 's'}
                </button>
                <button className="btn ghost" disabled={busy} onClick={printIds}>Print again</button>
              </>
            ) : (
              <button className="btn ghost" disabled={busy} onClick={printIds}>Print labels instead</button>
            )}
            <button className="btn ghost" disabled={busy} onClick={() => setIdFor(null)}>{idFor.printed?.length ? 'Not yet — close' : 'Close'}</button>
          </Modal>
        )}
        {labels && <LabelSheet items={labels} onClose={() => setLabels(null)} />}

        {holdPick && (
          <Modal type="warn" title={`Hold a shoe from ${holdPick.ship.code}`}
            message="Pick the shoe that was sold before it landed. Every pair of it still on our floor is held back from listing; pairs already sold or shipped are left alone."
            onClose={() => setHoldPick(null)}>
            <div className="presell-hold-pick">
              {holdPick.shoes === null ? <p className="muted sm">Loading the shipment…</p>
                : holdPick.shoes.filter((sh) => sh.free > 0).length === 0
                  ? <p className="muted sm">Every shoe on this shipment is already held.</p>
                  : holdPick.shoes.filter((sh) => sh.free > 0).map((sh) => (
                    <button className="btn ghost sm" key={sh.sku} disabled={busy} onClick={() => hold(holdPick.ship, sh)}>
                      <span>{sh.name || sh.sku} <span className="muted">— {sh.sku}</span></span>
                      <span className="muted sm">{sh.free} free{sh.held ? ` · ${sh.held} held` : ''}</span>
                    </button>
                  ))}
            </div>
            <button className="btn ghost" onClick={() => setHoldPick(null)}>Cancel</button>
          </Modal>
        )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). A scan gun is a keyboard: while the guide
          is open a scan is not taken, and the page says so. */}
      <PageGuide name="Pre-sell" help={PRE_SELL_HELP} tour={preSellTour} closeSignal={guideShut}
        helpKey={preSellHelpKey({ loaded: rows != null, loadError: !!loadError, error: !!error, shipments: shipments.length,
          view: showDone ? 'done' : 'work', shown: shown.length,
          bare: shown.some((s) => [...s.shoes.values()].some((sh) => sh.sizes.some((r) => Number(r.no_sticker) > 0))) })}
        onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); pulse('err', 'The guide was open, so that scan was not taken. Scan the pair again.'); } }} />
    </div>
  );
}
