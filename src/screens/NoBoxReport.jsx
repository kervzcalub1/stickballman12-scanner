// "Bought Without Box" worklist — not postable, so hidden from the PH report.
// Visible to admin + PH; admin/warehouse resolve a unit (box found → With Box,
// or another status). PH is read-only. Prints box-style UPC labels.
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { STATUSES } from '../statuses.js';
import { TopBar, StatusPill, DateRangeBar, LabelSheet } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { useMediaQuery, useLive } from '../hooks.js';
import { rangeOf, estDate } from '../lib/format.js';
import { useQueryDateRange, useQueryParam } from '../lib/urlstate.js';
import { upcDigits, sizeLabel } from '../lib/codes.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { noBoxHelpFor, noBoxFallback, noBoxHelpKey, noBoxTourFor } from '../lib/help/noBox.js';

export function NoBoxReport({ user, onHome, onSignOut }) {
  const canEdit = user.role === 'admin' || user.role === 'superadmin' || user.role === 'warehouse';
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [savingVin, setSavingVin] = useState(null);
  const [labels, setLabels] = useState(null); // box-style UPC labels to print
  const [upcPrompt, setUpcPrompt] = useState(null); // unit needing a UPC before its box label prints
  const [upcInput, setUpcInput] = useState('');
  const [noUpcFound, setNoUpcFound] = useState(false);
  const [upcBusy, setUpcBusy] = useState(false);
  const [upcOther, setUpcOther] = useState('');   // a UPC the server said is on file for another shoe: saving it again confirms
  // Default to Month, not Day — this is a pending backlog queue, so a Day filter
  // lands on "all clear" while Home shows real no-box units. Month surfaces the backlog.
  // In the URL (?dm=&da=), like the PH grid, so a refresh keeps the month.
  const [dr, setDr] = useQueryDateRange('month');
  // The queue is a backlog: a pair received before the dates shown is still waiting. `?all=1`
  // lists every date, and `queueTotal` (the same number Home shows) says when pairs are hidden.
  const [allRaw, setAllRaw] = useQueryParam('all', '');
  const allDates = allRaw === '1';
  const [queueTotal, setQueueTotal] = useState(null);
  const [loadError, setLoadError] = useState('');
  const range = () => (allDates ? [null, null] : rangeOf(dr.mode, dr.anchor));
  const isMobile = useMediaQuery('(max-width: 768px)');

  async function load() {
    setError('');
    try { const [from, to] = range(); const { rows: r } = await api.noBoxList(from, to); setRows(r); setLoadError(''); }
    catch (err) { if (err.unauthorized) return onSignOut(); setLoadError(err.message || 'No answer from the server.'); }
    api.pendingCounts().then(({ counts }) => setQueueTotal(counts?.no_box ?? null)).catch(() => {});
  }
  useEffect(() => { load(); }, [dr, allDates]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edge-case resolution (mark Missing/Issue/etc.) — applied straight from the
  // dropdown with a confirm, so there's no separate "Set" step cluttering the row.
  async function onOtherStatus(r, status) {
    if (!status) return;
    const label = STATUSES.find((s) => s.key === status)?.label || status;
    if (!window.confirm(`Mark ${r.vin} as “${label}”? It leaves the No Box queue.`)) return;
    setSavingVin(r.vin); setError('');
    try {
      await api.itemEventIf(r.vin, 'status_change', { status, from: 'no_box', note: 'Resolved from No Box' }, 'no_box');
      setRows((rs) => rs.filter((x) => x.vin !== r.vin));
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setSavingVin(null); }
  }
  // Identical cartons on the same shelf are one choice. `findAvailableBoxes` already
  // returns them oldest-first, so the head of each group is the one to spend.
  const groupedBoxes = (boxes) => {
    const m = new Map();
    for (const b of boxes) {
      const key = `${b.dimensions || ''}|${b.location_code || ''}`;
      if (!m.has(key)) m.set(key, { key, dimensions: b.dimensions, location_code: b.location_code, boxes: [] });
      m.get(key).boxes.push(b);
    }
    return [...m.values()];
  };

  // "Use a box from stock" — the loop the empty-box purchase orders exist to close.
  // Opening the picker asks the server which boxes actually fit THIS pair (same SKU and
  // size), so the answer is stock we hold rather than a list to hunt through.
  const [boxPick, setBoxPick] = useState(null);   // { row, boxes, loading, error }
  // LIVE (docs/context/live-updates.md) — a box found or a pair resolved on another
  // device drops out of the queue here; new no-box arrivals appear. Held while a dialog
  // or a save of this person's is open, so a row never vanishes from under a decision.
  useLive(['items', 'batches'], async () => {
    const [from, to] = range();
    const { rows: r } = await api.noBoxList(from, to);
    api.pendingCounts().then(({ counts }) => setQueueTotal(counts?.no_box ?? null)).catch(() => {});
    setRows((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r));
  }, { mount: false, paused: rows == null || !!savingVin || !!labels || !!upcPrompt || upcBusy || !!boxPick });
  async function openBoxPicker(r) {
    setBoxPick({ row: r, boxes: [], loading: true, error: '' });
    try {
      const { boxes } = await api.boxesFitting({ sku: r.sku, size: r.size });
      setBoxPick({ row: r, boxes: boxes || [], loading: false, error: '' });
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setBoxPick({ row: r, boxes: [], loading: false, error: err.message });
    }
  }
  async function useBox(box) {
    const r = boxPick.row;
    setSavingVin(r.vin); setError('');
    try {
      await api.useBoxOnPair(r.vin, box.id);
      setBoxPick(null);
      setRows((rs) => rs.filter((x) => x.vin !== r.vin)); // With Box now → leaves the queue
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      // Said INSIDE the dialog (the page's own red line is behind it), and the list of boxes is
      // read again: the usual reason is that somebody else just took that box, or resolved the pair.
      const why = err.message || 'There was no answer from the server. Look at the queue to see whether this pair is still in it before you try again.';
      setBoxPick((bp) => (bp ? { ...bp, saveError: why } : bp));
      load();
    }
    finally { setSavingVin(null); }
  }

  // A box was sourced → mark With Box (now sellable; we never sell without a box).
  async function boxFound(vin) {
    setSavingVin(vin); setError('');
    try {
      await api.boxFound(vin);
      setRows((rs) => rs.filter((r) => r.vin !== vin)); // now With Box → leaves the queue
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setSavingVin(null); }
  }

  // Print a box label. UPC is required for a scannable label — if the unit has none
  // on file, prompt for it first (with a "No UPC found" escape hatch).
  function printBoxLabel(r) {
    if (upcDigits(r.upc)) { setLabels([r]); return; }
    setUpcPrompt(r); setUpcInput(''); setNoUpcFound(false); setError(''); setUpcOther('');
  }
  async function confirmUpc() {
    const r = upcPrompt;
    const digits = upcDigits(upcInput);
    if (!noUpcFound && ![8, 12, 13].includes(digits.length)) {
      setError('Enter a valid 8-, 12-, or 13-digit UPC — or tick “No UPC found”.'); return;
    }
    setUpcBusy(true); setError('');
    try {
      if (noUpcFound) {
        setLabels([r]); // LabelSheet prints a text-only "No UPC on file" box label
      } else {
        try { await api.setItemUpc(r.vin, digits, upcOther === digits); }
        catch (err) {
          if (err.data?.code === 'upc_other_shoe') { setUpcOther(digits); setError(err.message); return; }
          throw err;
        }
        const updated = { ...r, upc: digits };
        setRows((rs) => rs.map((x) => (x.vin === r.vin ? updated : x))); // now on file
        setLabels([updated]);
      }
      setUpcPrompt(null);
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setUpcBusy(false); }
  }

  // One tidy vertical action stack per row (desktop cell + mobile card): the primary
  // "Box found", the box-label print, and an "Other status…" dropdown for edge cases.
  const boxBtn = (r) => (
    <button className="btn sm ghost nobox-label-btn" disabled={savingVin === r.vin} onClick={() => printBoxLabel(r)}>
      <Icon name="print" /> Box label{!upcDigits(r.upc) && <span className="nobox-noupc-flag"> · needs UPC</span>}
    </button>
  );
  const resolveCtl = (r) => (canEdit ? (
    <div className="nobox-cell-actions">
      <button className="btn sm primary nobox-boxfound" disabled={savingVin === r.vin} onClick={() => boxFound(r.vin)}>
        {savingVin === r.vin ? '…' : <><Icon name="box" /> Box found → With Box</>}
      </button>
      {/* The same end state for the pair, but it also SPENDS a box we bought — so the
          carton stops being on hand and both rows record what happened to it. */}
      <button className="btn sm nobox-usebox" disabled={savingVin === r.vin} onClick={() => openBoxPicker(r)}>
        <Icon name="box" /> Use a box from stock
      </button>
      {boxBtn(r)}
      <select className="nobox-other-sel" value="" disabled={savingVin === r.vin}
        onChange={(e) => { const v = e.target.value; e.target.value = ''; onOtherStatus(r, v); }}>
        <option value="">Other status…</option>
        {STATUSES.filter((s) => s.key !== 'no_box' && s.key !== 'needs_shelf').map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
      </select>
    </div>
  ) : <StatusPill status={r.status} />);

  return (
    <div className="app">
      <TopBar title="No Box — Not Ready" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">
          Units received <b>without a box</b> — not ready for posting, so they’re hidden from the PH report.{' '}
          {canEdit
            ? 'Once a box is found, “Box found → With Box” makes it sellable.'
            : 'Warehouse/admin resolves these; this view is read-only for you.'}
        </p>
        {allDates ? (
          <div className="nobox-actions" data-testid="nobox-all-dates">
            <b>All dates</b>
            <span className="muted sm">{rows ? `${rows.length} unit${rows.length === 1 ? '' : 's'}` : ''}</span>
            <button type="button" className="btn ghost sm" onClick={() => setAllRaw('')}>Pick dates</button>
          </div>
        ) : (
          <DateRangeBar mode={dr.mode} anchor={dr.anchor} onChange={(mode, anchor) => setDr({ mode, anchor })}
            right={<span className="muted sm">{rows ? `${rows.length} unit${rows.length === 1 ? '' : 's'}` : ''}</span>} />
        )}
        {!allDates && rows && queueTotal != null && queueTotal > rows.length && (
          <div className="notice" data-testid="nobox-hidden">
            <b>{(queueTotal - rows.length).toLocaleString()}</b> more pair{queueTotal - rows.length === 1 ? '' : 's'} in the No Box queue {queueTotal - rows.length === 1 ? 'is' : 'are'} not in this list.{rows.length < 2000 ? ' They were received on other dates.' : ''}{' '}
            <button type="button" className="btn ghost sm" onClick={() => setAllRaw('1')}>Show all dates</button>
          </div>
        )}
        {rows && rows.length >= 2000 && <div className="notice" data-testid="nobox-capped">This list shows up to 2,000 pairs, the newest first, so older ones may be missing. Pick shorter dates to see them.</div>}
        {canEdit && rows?.length > 0 && (
          <div className="nobox-actions" data-guide="nobox-print-all">
            <button className="btn sm primary" onClick={() => setLabels(rows)}><Icon name="print" /> Print box labels (all {rows.length})</button>
            <span className="muted sm">Box-style UPC labels for no-box shoes — recreate the original box label so it scans normally.</span>
          </div>
        )}
        {error && <div className="error mt">{error}</div>}
        {loadError && (
          <p className="error" data-testid="nobox-load-error">
            {rows ? 'The queue could not be read again' : 'The No Box queue could not be loaded'} ({loadError}).{' '}
            <button type="button" className="btn ghost sm" onClick={load}>Try again</button>
          </p>
        )}
        {!rows ? (loadError ? null : <p className="muted">Loading…</p>) : !rows.length ? (
          <p className="ok" data-testid="nobox-empty">{allDates || queueTotal === 0
            ? 'All clear. No pair is waiting in the No Box queue.'
            : 'No pair in the No Box queue was received on these dates.'}</p>
        ) : isMobile ? (
          <div className="dcards">
            {rows.map((r) => (
              <div className="dcard" key={r.vin}>
                <div className="dcard-top"><span className="vin">{r.vin}</span>{!canEdit && <StatusPill status={r.status} />}</div>
                <div className="dcard-name">{r.name || '—'}</div>
                <div className="dcard-line"><span>Size {r.size ? `US ${sizeLabel(r.size, r.gender, r.name)}` : '—'}</span><span className="muted">{r.sku || '—'}</span></div>
                <div className="dcard-line muted sm">{r.created_at ? estDate(r.created_at) : '—'}{r.created_by ? ` · ${r.created_by}` : ''}</div>
                {canEdit && <div className="dcard-actions">{resolveCtl(r)}</div>}
              </div>
            ))}
          </div>
        ) : (
          <div className="inv-tablewrap">
            <table className="inv-table nobox-table">
              <thead>
                <tr>
                  <th className="inv-col-vin">VIN</th>
                  <th>Shoe</th>
                  <th className="inv-col-size">Size</th>
                  <th className="inv-col-sku">SKU</th>
                  <th>Received</th>
                  <th className="nobox-col-actions">{canEdit ? 'Actions' : 'Status'}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.vin}>
                    <td className="inv-col-vin"><span className="vin">{r.vin}</span></td>
                    <td className="nobox-name" title={r.name}>{r.name}</td>
                    <td className="inv-col-size">{r.size ? `US ${sizeLabel(r.size, r.gender, r.name)}` : '—'}</td>
                    <td className="inv-col-sku">{r.sku || '—'}</td>
                    <td className="muted sm" style={{ whiteSpace: 'nowrap' }}>{r.created_at ? estDate(r.created_at) : '—'}{r.created_by ? ` · ${r.created_by}` : ''}</td>
                    <td className="nobox-col-actions">{resolveCtl(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {labels && <LabelSheet items={labels} mode="upc" onClose={() => setLabels(null)} />}
      {/* The "?" guide (docs/context/page-guide.md). The three dialogs explain themselves: no key. */}
      <PageGuide name="No Box" help={noBoxHelpFor(canEdit)} tour={noBoxTourFor(canEdit)} fallback={noBoxFallback(canEdit)} closeSignal={(labels ? 1 : 0) + (upcPrompt ? 2 : 0) + (boxPick ? 4 : 0)}
        helpKey={noBoxHelpKey({ error: !!error && !upcPrompt, hasRows: !!rows, loadError: !!loadError, count: rows ? rows.length : 0, canEdit,
          allDates, queueEmpty: allDates || queueTotal === 0, hidden: !allDates && rows && queueTotal != null ? Math.max(0, queueTotal - rows.length) : 0 })} />

      {/* Which empty box goes on this pair. Scoped to boxes that FIT — same SKU, same
          size — because "here is every box we own" is not an answer to the question
          somebody is holding a shoe while asking. */}
      {boxPick && (
        <div className="modal-overlay" onClick={() => savingVin == null && setBoxPick(null)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Use a box from stock</h3>
            <p className="modal-msg">
              For <b>{boxPick.row.name || boxPick.row.sku || boxPick.row.vin}</b>
              {boxPick.row.size ? ` · US ${sizeLabel(boxPick.row.size, boxPick.row.gender, boxPick.row.name)}` : ''}.
              The box is spent when you pick it — it leaves the shelf and both records say where it went.
            </p>
            {boxPick.loading ? <p className="muted">Looking on the shelf…</p>
              : boxPick.error ? <div className="error sm">{boxPick.error}</div>
              : boxPick.saveError ? <div className="error sm" data-testid="nobox-usebox-error">No box was used. {boxPick.saveError}</div>
              : boxPick.boxes.length === 0 ? (
                <div className="empty-state sm">
                  No empty box in stock for <b>{boxPick.row.sku || 'this shoe'}</b>
                  {boxPick.row.size ? <> in size <b>{boxPick.row.size}</b></> : null}.
                  {' '}Order one on a purchase order marked <b>Empty boxes</b>, or use
                  <b> Box found</b> if you sourced one another way.
                </div>
              ) : (
                <ul className="po-lines nobox-boxpick">
                  {/* Grouped by carton and shelf. Six identical boxes on one shelf are ONE
                      choice, not six — listing them individually made the person pick a
                      VIN when nothing about the decision depends on which. The oldest of
                      the group is taken, so stock rotates without anyone thinking about
                      it, and the VIN of the one actually spent is on its history. */}
                  {groupedBoxes(boxPick.boxes).map((g) => (
                    <li key={g.key}>
                      <span className="po-line-name">
                        {g.dimensions || 'no dimensions'}
                        {g.location_code ? <span className="muted"> · {g.location_code}</span>
                          : null}
                      </span>
                      <span className="po-line-meta">{g.boxes.length} available</span>
                      <button className="btn sm primary" disabled={savingVin != null} onClick={() => useBox(g.boxes[0])}>
                        {savingVin != null ? '…' : 'Use one'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            <div className="modal-actions">
              <button className="btn ghost" disabled={savingVin != null} onClick={() => setBoxPick(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {upcPrompt && (
        <div className="modal-overlay" onClick={() => !upcBusy && setUpcPrompt(null)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Box label — UPC needed</h3>
            <p className="modal-msg">
              <b>{upcPrompt.name || upcPrompt.sku || upcPrompt.vin}</b>{upcPrompt.size ? ` · US ${sizeLabel(upcPrompt.size, upcPrompt.gender, upcPrompt.name)}` : ''} has no UPC on file.
              Scan or enter the shoe’s box UPC so the label scans normally — it’s saved to this pair for next time.
            </p>
            <input className="nobox-upc-input" autoFocus={!isMobile} inputMode="numeric" autoComplete="off"
              placeholder="Scan or type the UPC (12–13 digits)" value={upcInput} disabled={noUpcFound || upcBusy}
              onChange={(e) => setUpcInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') confirmUpc(); }} />
            <label className="nobox-noupc-check">
              <input type="checkbox" checked={noUpcFound} disabled={upcBusy} onChange={(e) => setNoUpcFound(e.target.checked)} />
              No UPC found — print a label without a barcode
            </label>
            {error && <div className="error sm mt">{error}</div>}
            <div className="modal-actions">
              <button className="btn ghost" disabled={upcBusy} onClick={() => setUpcPrompt(null)}>Cancel</button>
              <button className="btn primary" disabled={upcBusy || (!noUpcFound && !upcDigits(upcInput))} onClick={confirmUpc}>
                {upcBusy ? '…' : (noUpcFound ? 'Print without UPC' : upcOther && upcOther === upcDigits(upcInput) ? 'Yes, this UPC is right. Save & print' : 'Save & print')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
