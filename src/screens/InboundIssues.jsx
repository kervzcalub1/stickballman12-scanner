// Inbound Issues — every problem found at receiving, as a case someone owns until it is
// resolved (docs/context/inbound-issues.md).
//
// The owner's ask (2026-10-24): the warehouse found damaged parcels, short counts and wrong
// pairs, set the boxes aside — and they sat there until the owner visited. Now the issue
// recorded at receiving (or reported here) is a CASE: the PH team is told on Telegram, one
// of them TAKES it, works it with the supplier, and RESOLVES it with what happened. Each
// case carries everything a refund claim needs — supplier, PO, tracking number, batch/box,
// the pair and what it cost, and the photos. The warehouse sees the same page: it reports,
// adds photos, and does the physical jobs a case asks for (ship it back, shelve it).
//
// Tabs: New → In progress → Waiting on supplier → Resolved, plus Mine, Warehouse to-do, All.
// Open work shows whatever its age; the period only trims Resolved / All.
//
// ONE page for every delivery problem (owner, 2026-12-05). The Manifest Discrepancies page
// was a second list of the same cases, so it was folded in here: its report form, its
// "manifest vs box" card, one card per order and Take all. And the cases are kept in two
// piles, Supplier orders and Online orders: a supplier's delivery is chased with the
// supplier, a store's parcel with the store.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { statusLabel } from '../statuses.js';
import { api } from '../api.js';
import { TopBar, FormModal } from '../components/common.jsx';
import { DefectPhotos } from '../components/DefectPhotos.jsx';
import { ManifestReportModal } from '../components/ManifestReportModal.jsx';
import { ReceivingEvidence } from '../components/ReceivingEvidence.jsx';
import { evidenceCount, EVIDENCE_KEYS, EVIDENCE_LABEL } from '../lib/receivingEvidence.js';
import { TrackingLink } from '../components/TrackingLink.jsx';
import { OrderEmail, OrderSearchDialog } from '../components/IssueOrderSearch.jsx';
import { useLive } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { inboundIssuesHelpFor, inboundIssuesFallback, inboundIssuesHelpKey, inboundIssuesTourFor } from '../lib/help/inboundIssues.js';
import { useQueryParam } from '../lib/urlstate.js';
import { estDate, estTime } from '../lib/format.js';
import {
  STATUSES, OUTCOMES, MONEY_OUTCOMES, DISPOSITIONS, defaultDisposition, SHIPMENT_TYPES, PAIR_TYPES, AGE_FLAGS,
  typeLabel, outcomeLabel, dispositionLabel, ageFlags, ago, inboundIssuesCsv, shortfallOf, SOURCES, sourceLabel,
} from '../lib/inboundIssues.js';
import {
  isManifestCase, gapWords, cleanManifestLines, groupSummary, groupGapWords, reportStore, reportOrderNo, issueCards, caseSupplier, pileOf, sameKey, orderNumberOwner,
} from '../lib/manifestReports.js';

const TABS = [
  ['open', 'New'], ['in_progress', 'In progress'], ['waiting', 'Waiting on supplier'],
  ['mine', 'Mine'], ['warehouse', 'Warehouse to-do'], ['resolved', 'Resolved'], ['all', 'All'],
];
const PERIODS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']];
const when = (t) => (t ? `${estDate(t)} ${estTime(t)} EST` : '');
const money = (n) => (n == null ? '—' : `$${Number(n).toFixed(2)}`);
// The PO's reconciliation (which sizes came short) in the reader's own app.
const reconcileHref = (poId) => `${window.location.pathname.startsWith('/ph/') ? '/ph/reconciliation' : '/reconcile'}?po=${poId}`;
const CHIP = { open: 'warn', in_progress: 'info', waiting: 'info', resolved: 'ok' };
const EVENT_WORDS = {
  reported: 'Reported', claimed: 'Took it', claim: 'Took it', assign: 'Handed over', release: 'Put back to New',
  waiting: 'Waiting on the supplier', working: 'Back in progress', note: 'Note', photos: 'Photos',
  warehouse_task: 'Asked the warehouse', warehouse_done: 'Warehouse done', resolved: 'Resolved', reopened: 'Reopened',
  not_sellable: 'Marked NOT sellable', sellable_again: 'Marked sellable again',
};

// True only when the text really is on the clipboard (no clipboard on plain http, or the
// browser refused): the green "Copied" line must never be said about nothing.
async function copy(text) {
  try { if (!navigator.clipboard?.writeText) return false; await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// What a refund claim needs, in the order you'd type it into an email to the supplier.
function claimText(r) {
  return [
    `Case #${r.id} — ${typeLabel(r.scope, r.type)}`,
    caseSupplier(r) && `${r.manifest && r.manifest.origin !== 'supplier' ? 'Store' : 'Supplier'}: ${caseSupplier(r)}`,
    // A number taken from the order on file under ANOTHER store is said to be that store's.
    r.manifest?.orderNumber && orderLine(r),
    r.po_code && `PO: ${r.po_code}${r.po_date ? ` (ordered ${r.po_date})` : ''}`,
    r.online_store && `Online order: ${r.online_store}${r.online_order_number ? ` #${r.online_order_number}` : ''}`,
    r.tracking_number && `Tracking #: ${r.tracking_number}`,
    r.date_received && `Received: ${r.date_received}`,
    r.scope === 'pair' && `Pair: ${[r.product, r.sku, r.size && `size ${r.size}`].filter(Boolean).join(' · ')}${r.vin ? ` (VIN ${r.vin})` : ''}`,
    r.not_sellable && 'Declared NOT SELLABLE by our warehouse',
    r.cost != null && `Cost: ${money(r.cost)}`,
    r.claim_amount != null && `Amount claimed: ${money(r.claim_amount)}`,
    (r.expected_count != null || r.received_count != null) && `Expected ${r.expected_count ?? '?'}, received ${r.received_count ?? '?'}`,
    r.description && `Details: ${r.description}`,
    (r.photos || []).length && `Photos:\n${r.photos.join('\n')}`,
    evidenceCount(r.evidence) && `Photos taken at receiving:\n${EVIDENCE_KEYS.flatMap((k) => (r.evidence[k] || []).map((u) => `${EVIDENCE_LABEL[k]}: ${u}`)).join('\n')}`,
  ].filter(Boolean).join('\n');
}

// The order # of a hand report, with whose it is when that is not (known to be) the slip's store.
function orderLine(r) {
  const who = orderNumberOwner(r); const n = r.manifest.orderNumber;
  if (!who) return `Order #: ${n}`;
  return who.sure ? `Order # on file for this parcel (${who.store}'s, not on the slip): ${n}`
    : `Order # (the same number is on ${who.store}'s order on file for this parcel — not confirmed on the slip): ${n}`;
}
const orderLabel = (r) => { const who = orderNumberOwner(r); return !who ? 'Order #' : who.sure ? `Order # (${who.store}'s, on file)` : `Order # (may be ${who.store}'s)`; };

function Fact({ label, children, wide }) {
  if (children == null || children === '' || children === false) return null;
  return <div className={`ii-fact${wide ? ' wide' : ''}`}><span className="muted xs">{label}</span><span>{children}</span></div>;
}

function Photos({ label, urls, onOpen }) {
  if (!urls?.length) return null;
  return (
    <div className="mr-photos">
      <span className="muted xs">{label}</span>
      <div className="ii-photos">
        {urls.map((u) => (
          <button type="button" key={u} className="ii-photo" onClick={() => onOpen(u)} aria-label={`Open the photo: ${label}`}>
            <img src={u} alt={label} loading="lazy" />
          </button>
        ))}
      </div>
    </div>
  );
}

function Trail({ id }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api.inboundIssue(id).then((r) => { if (live) setRows(r.row.events || []); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [id]);
  if (err) return <div className="error sm">{err}</div>;
  if (!rows) return <p className="muted xs">Loading…</p>;
  return (
    <ol className="ii-trail">
      {rows.map((e) => (
        <li key={e.id}><b>{EVENT_WORDS[e.action] || e.action}</b> — {e.actor || 'system'} · {when(e.created_at)}{e.detail ? <><br /><span className="muted">{e.detail}</span></> : null}</li>
      ))}
    </ol>
  );
}

// `nested`: one parcel inside an order's card (OrderGroup): the store and order # are on the
// card's own heading. `locked`: a "Take all" is running, so no single Take meanwhile.
function Case({ row, canWork, me, assignees, onChanged, onOpenPhoto, onError, setNote, onSignOut, focused, nested = false, locked = false, gate, onAsk, trailOpen = false, onToggleTrail }) {
  const [busy, setBusy] = useState('');
  const setAsk = (kind) => onAsk(row, kind);       // the dialogs are the page's (CaseDialogs)
  const flags = ageFlags(row);
  const resolved = row.status === 'resolved';
  const mine = me != null && row.owner_user_id === me;
  const pairHeld = row.scope === 'pair' && row.item_status === 'issue';
  // The paper in the parcel against the box: a hand report (`manifest`, with its own rows and
  // photo groups) or a mismatch the app found against a recorded online order.
  const paper = isManifestCase(row);
  const m = row.manifest || null;
  const lines = cleanManifestLines(m?.lines);
  const gap = paper ? gapWords(row.expected_count, row.received_count) : '';
  const filed = [...(m?.labelPhotos || []), ...(m?.boxPhotos || []), ...(m?.manifestPhotos || [])];
  const otherPhotos = (row.photos || []).filter((u) => !filed.includes(u));
  // The online order on file for the parcel. On a hand report it is said only when it is NOT
  // what the slip says (another store, another number): both facts are needed for the claim.
  const linkedShown = !m || sameKey(row.online_store) !== sameKey(reportStore(row))
    || (row.online_order_number && sameKey(row.online_order_number) !== sameKey(reportOrderNo(row)));

  async function act(action, extra = {}, msg) {
    setBusy(action); onError('');
    try {
      const r = await api.inboundIssueAction(row.id, action, extra);
      setNote(msg || `#${row.id} saved.`);
      if (r.pair?.removed) setNote(`#${row.id} resolved — ${r.pair.removed} removed from inventory (Deleted page).`);
      else if (r.pair?.released) setNote(`#${row.id} resolved — ${r.pair.released} is back to “${statusLabel(r.pair.status)}”.`);
      else if (r.pair?.unsellable) setNote(`#${row.id} resolved — ${r.pair.unsellable} stays with us as NOT sellable. It will not be listed.`);
      else if (r.pair?.stillHeld) setNote(`#${row.id} resolved — ${r.pair.stillHeld} stays held: another open case is on it.`);
      else if (r.pair?.blocked) setNote(`#${row.id} resolved — ${r.pair.blocked} was already sold/shipped, so it was not removed.`);
      onChanged();
    } catch (e) { if (e.unauthorized) return onSignOut(); onError(e.message); }
    setBusy('');
  }
  // Take it: ONE claim run at a time on the page, single or "Take all" (the page's `gate`), and
  // the list is read again before the next one may start, so no parcel is asked for twice.
  async function take() {
    if (!gate.begin(row.id)) return;
    setBusy('claim'); onError('');
    try {
      await api.inboundIssueAction(row.id, 'claim');
      setNote(`#${row.id} is yours.`);
    } catch (e) {
      if (e.unauthorized) { gate.end(); return onSignOut(); }
      gate.refused(`Not taken — #${row.id}: ${e.message}`);      // its own line: it outlives the refresh below
    }
    await onChanged();          // who owns it now, before any other Take may start
    setBusy(''); gate.end();
  }

  return (
    <div className={`${nested ? 'mr-parcel' : 'ii-case'} ii-${row.status}${focused ? ' focused' : ''}`} id={`case-${row.id}`} data-source={row.order_source}>
      <div className="ii-head">
        <b>#{row.id}</b>
        <span className={`inbound-chip sm ${CHIP[row.status] || ''}`}>{STATUSES[row.status]}</span>
        {paper && row.status === 'open' && <span className="inbound-chip sm bad">Urgent</span>}
        <span className={`inbound-chip sm ii-src ${row.order_source === 'online' ? 'online' : 'supplier'}`}>{sourceLabel(row.order_source)}</span>
        <span className="inbound-chip sm muted">{row.scope === 'pair' ? 'Pair' : 'Shipment'}</span>
        {row.not_sellable && <span className="inbound-chip sm bad" title={row.scope === 'pair' ? 'This pair is declared not sellable — do not list it' : 'This delivery has pairs that are not sellable'}>{row.scope === 'pair' ? 'Not sellable' : 'Not sellable pairs'}</span>}
        {paper && <span className="inbound-chip sm muted">{m ? 'Manifest report' : 'Found by the app'}</span>}
        {flags.map((f) => <span key={f} className="inbound-chip sm bad">{AGE_FLAGS[f]}</span>)}
        {row.warehouse_task && !row.warehouse_done_at && !resolved && <span className="inbound-chip sm warn">Warehouse to-do</span>}
        <span className="muted xs ii-age">{ago(row.created_at)} ago</span>
      </div>
      {paper ? (
        <div className="ii-title">
          {m ? 'Manifest' : 'Order'} lists <span className="mr-n">{row.expected_count ?? '?'}</span> · in the box <span className="mr-n">{row.received_count ?? '?'}</span>
          {gap && <span className={`mr-gap ${Number(row.expected_count) > Number(row.received_count) ? 'short' : ''}`}>{gap}</span>}
        </div>
      ) : (
        <div className="ii-title">{typeLabel(row.scope, row.type)}
          {(row.expected_count != null || row.received_count != null) && <span className="muted"> — expected {row.expected_count ?? '?'}, got {row.received_count ?? '?'}</span>}
        </div>
      )}
      {/* A hand report's Details repeat its rows and note in words (for the CSV and the copy):
          on the card the rows are a table. */}
      {!m && row.description && <p className="ii-desc">{row.description}</p>}
      {lines.length > 0 && (
        <table className="mr-lines">
          <thead><tr><th>Shoe</th><th>Size</th><th>Manifest</th><th>In the box</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className={l.listed !== l.got ? 'off' : ''}>
                <td>{l.shoe || '—'}</td><td>{l.size || '—'}</td><td>{l.listed}</td><td>{l.got}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {m?.note && <p className="ii-desc"><span className="muted xs">Note</span><br />{m.note}</p>}

      <div className="ii-facts">
        {m ? (!nested && <>
          <Fact label={m.origin === 'supplier' ? 'Supplier' : 'Store'}>{reportStore(row)}</Fact>
          <Fact label={orderLabel(row)}>{reportOrderNo(row)}</Fact>
        </>) : <Fact label="Supplier">{row.supplier}</Fact>}
        <Fact label="PO">{row.po_code && <>{row.po_code}{row.po_date ? <span className="muted"> · ordered {row.po_date}</span> : null}
          {row.po_id ? <> · <a href={reconcileHref(row.po_id)} target="_blank" rel="noopener noreferrer">reconciliation ↗</a></> : null}</>}</Fact>
        <Fact label={m ? 'Order on file for this parcel' : 'Online order'}>{linkedShown && row.online_store && <>{row.online_store}{row.online_order_number ? ` #${row.online_order_number}` : ''}</>}</Fact>
        <Fact label="Tracking #">{row.tracking_number ? <TrackingLink number={row.tracking_number} /> : (row.no_tracking ? 'none (stated at receiving)' : null)}</Fact>
        <Fact label="Batch / box">{row.batch_code && <>{row.batch_code}{row.box_number != null ? ` · box ${row.box_number}` : ''}</>}</Fact>
        <Fact label="Received">{row.date_received}</Fact>
        {row.scope === 'pair' && <>
          <Fact label="Pair" wide>{[row.product, row.sku, row.size && `size ${row.size}`].filter(Boolean).join(' · ')}</Fact>
          <Fact label="VIN">{row.vin && <code>{row.vin}</code>}</Fact>
          <Fact label="Cost">{money(row.cost)}</Fact>
          <Fact label="Pair now">{row.item_id == null ? 'removed from inventory' : pairHeld ? (resolved ? 'not sellable — not listed' : 'held — not listed') : row.item_status}</Fact>
          {row.not_sellable && <Fact label="Sellable?" wide><b className="ii-unsellable">NOT SELLABLE</b> — declared by {row.reported_by || 'the warehouse'}. Do not list it.</Fact>}
        </>}
        <Fact label="Reported">{row.reported_by || '—'} · {when(row.created_at)}</Fact>
        <Fact label="Owner">{row.owner ? <>{row.owner}{row.claimed_at ? <span className="muted"> · since {when(row.claimed_at)}</span> : null}</> : <span className="muted">nobody yet</span>}</Fact>
        <Fact label="Supplier ref / RMA">{row.supplier_ref}</Fact>
        <Fact label="Amount claimed">{row.claim_amount != null ? money(row.claim_amount) : null}</Fact>
      </div>

      {m ? <>
        <Photos label="The shipping label" urls={m.labelPhotos} onOpen={onOpenPhoto} />
        {m.noLabel && <p className="muted sm">Shipping label: no longer available — the carton was already thrown away.</p>}
        <Photos label="The boxes" urls={m.boxPhotos} onOpen={onOpenPhoto} />
        <Photos label="The manifest" urls={m.manifestPhotos} onOpen={onOpenPhoto} />
        <Photos label="Added later" urls={otherPhotos} onOpen={onOpenPhoto} />
      </> : (row.photos || []).length > 0 && (
        <div className="ii-photos">
          {row.photos.map((u) => (
            <button type="button" key={u} className="ii-photo" onClick={() => onOpenPhoto(u)} aria-label="Open the photo"><img src={u} alt="Issue photo" loading="lazy" /></button>
          ))}
        </div>
      )}
      {paper && !m && !(row.photos || []).length && !resolved && (
        <p className="muted sm mr-nophotos">No photos yet. Use ＋ Photos to add the boxes and the packing slip.</p>
      )}

      <ReceivingEvidence evidence={row.evidence} onOpen={onOpenPhoto} />
      <OrderEmail row={row} canWork={canWork} onSearch={() => setAsk('order')} onChanged={onChanged} onError={onError} onSignOut={onSignOut} />

      {row.warehouse_task && (
        <div className={`ii-task ${row.warehouse_done_at ? 'done' : ''}`}>
          <span className="muted xs">Warehouse job — asked by {row.warehouse_task_by} · {when(row.warehouse_task_at)}</span>
          <div>{row.warehouse_task}</div>
          {row.warehouse_done_at
            ? <span className="muted xs">✓ Done by {row.warehouse_done_by} · {when(row.warehouse_done_at)}</span>
            : !resolved && <button type="button" className="btn sm primary" disabled={!!busy} onClick={() => setAsk('done')}>✓ Done</button>}
        </div>
      )}

      {resolved && (
        <div className="ii-resolution">
          <b>{outcomeLabel(row.outcome)}</b>{row.refund_amount != null ? ` · ${money(row.refund_amount)}` : ''}
          {row.disposition ? ` · ${dispositionLabel(row.disposition)}` : ''}
          <span className="muted xs"> — {row.resolved_by} · {when(row.resolved_at)}</span>
          {shortfallOf(row) != null && <div className="ii-owed">Still owed {money(shortfallOf(row))} — claimed {money(row.claim_amount)}, {money(row.refund_amount)} came back.</div>}
          {row.resolution_note && <div className="muted sm">{row.resolution_note}</div>}
        </div>
      )}

      <div className="ii-actions">
        {canWork && row.status === 'open' && (
          <button type="button" className="btn sm primary" disabled={!!busy || locked} onClick={take}>{busy === 'claim' ? 'Taking…' : '✋ Take it'}</button>
        )}
        {canWork && !resolved && <>
          {row.status === 'in_progress' && <button type="button" className="btn sm" disabled={!!busy} onClick={() => setAsk('waiting')}>Waiting on supplier…</button>}
          {row.status === 'waiting' && <button type="button" className="btn sm" disabled={!!busy} onClick={() => act('working', {}, `#${row.id} is back in progress.`)}>Back in progress</button>}
          <button type="button" className="btn sm primary" disabled={!!busy} onClick={() => setAsk('resolve')}>✓ Resolve…</button>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => setAsk('task')}>Ask the warehouse…</button>
          {row.scope === 'pair' && row.item_id && (row.not_sellable
            ? <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => act('not_sellable', { on: false }, `#${row.id} is no longer marked not sellable.`)}>Sellable after all</button>
            : <button type="button" className="btn sm ii-unsell-btn" disabled={!!busy} onClick={() => setAsk('unsellable')}>🚫 Not sellable…</button>)}
          {row.scope !== 'pair' && row.batch_id && <button type="button" className="btn sm ii-unsell-btn" disabled={!!busy} onClick={() => setAsk('unsellable')}>🚫 Not sellable pairs…</button>}
          <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setAsk('assign')}>Hand to…</button>
          {(row.status === 'in_progress' || row.status === 'waiting') && (mine || !row.owner_user_id) && (
            <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => act('release', {}, `#${row.id} is back on New.`)}>Put back</button>
          )}
        </>}
        {canWork && resolved && <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setAsk('reopen')}>Reopen…</button>}
        {canWork && !row.order_lookup && <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setAsk('order')}>📧 Find order email…</button>}
        <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => setAsk('note')}>Note…</button>
        {!resolved && <button type="button" className="btn sm ghost" onClick={() => setAsk('photos')}>＋ Photos</button>}
        <button type="button" className="btn sm ghost" onClick={async () => {
          onError('');
          if (await copy(claimText(row))) setNote(`Copied #${row.id}’s details — paste them into the message to the supplier.`);
          else { setNote(''); onError(`#${row.id}’s details were NOT copied: this browser did not allow it. Nothing is on the clipboard. Open the page in Chrome at its https address and press “Copy for supplier” again, or use “⬇ CSV”.`); }
        }}>Copy for supplier</button>
        <button type="button" className="btn sm ghost" onClick={() => onToggleTrail(row.id)}>{trailOpen ? 'Hide history' : 'History'}</button>
      </div>
      {trailOpen && <Trail id={row.id} key={row.updated_at} />}
    </div>
  );
}

// The dialogs of ONE case (Note, Resolve, Waiting, Ask the warehouse, Hand to, Reopen, job done,
// add photos). They are drawn by the PAGE, not inside the case's card: the list re-reads itself
// whenever anybody changes anything (a parcel taken, a batch linked, a tracking number matched)
// and the card may move, join an order's card or leave the tab — what somebody is typing in a
// dialog must survive all of that.
function CaseDialogs({ row, ask, canWork, assignees, onClose, onChanged, setNote, onSignOut, onFail }) {
  const setAsk = () => onClose();
  const modal = (fn) => async (v) => { await fn(v); onClose(); };
  const send = async (action, extra, msg) => {
    const r = await api.inboundIssueAction(row.id, action, extra);
    setNote(msg); onChanged(); return r;
  };
  const [photoErr, setPhotoErr] = useState('');
  // The case changed under the open dialog so that this action no longer applies: say so
  // instead of offering it (the server would refuse it too).
  const gone = ask === 'reopen' ? (row.status !== 'resolved' ? `Case #${row.id} is open again already.` : '')
    : row.status === 'resolved' && ask !== 'note' && ask !== 'order' ? `Case #${row.id} was resolved${row.resolved_by ? ` by ${row.resolved_by}` : ''} while this was open. There is nothing left to do here.`
      : ask === 'done' && (!row.warehouse_task || row.warehouse_done_at) ? `The job on #${row.id} is already marked done${row.warehouse_done_by ? ` by ${row.warehouse_done_by}` : ''}.` : '';
  if (gone) {
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal form-modal" role="dialog" aria-modal="true" aria-label={`Case #${row.id} changed`} onClick={(e) => e.stopPropagation()}>
          <h3 className="modal-title">Case #{row.id} changed</h3>
          <p className="modal-msg">{gone}</p>
          <div className="modal-actions"><button type="button" className="btn primary" onClick={onClose}>Close</button></div>
        </div>
      </div>
    );
  }
  return (
    <>
      {ask === 'order' && <OrderSearchDialog row={row} defaultOrder={reportOrderNo(row) || ''} onClose={onClose} onChanged={onChanged} setNote={setNote} onSignOut={onSignOut} />}
      {ask === 'photos' && (
        <div className="modal-overlay" onClick={onClose}>
          <div className="modal form-modal" role="dialog" aria-modal="true" aria-label={`Add photos to #${row.id}`} onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Add photos to #{row.id}</h3>
            <p className="modal-msg">Each photo is saved on the case as soon as it is taken.</p>
            <DefectPhotos photos={[]} max={6} sign={(t) => api.inboundIssuePhotoSign(t, row.id)} onSignOut={onSignOut}
              // The upload itself failed (signing or sending the file): said on the page too, for the
              // same reason as a failed save below — this dialog may be closed or replaced by then.
              onError={(msg) => onFail(`Photo NOT added to #${row.id}: ${msg} The photo is not on the case. If the case is still open, add it again with ＋ Photos; if it was resolved meanwhile, tell the PH team.`)}
              onChange={async (urls) => {
                const add = urls.filter((u) => !(row.photos || []).includes(u));
                if (!add.length) return;
                // The dialog may be closed before this answers: a failure is ALSO said on the page,
                // on the line a list refresh does not clear, with the case number.
                try { setPhotoErr(''); onFail(''); await send('photos', { photos: add }, `Photo added to #${row.id}.`); }
                catch (e) {
                  if (e.unauthorized) return onSignOut();
                  setPhotoErr(`Not saved on the case: ${e.message} Take or pick the photo again.`);
                  onFail(`Photo NOT added to #${row.id}: ${e.message} The photo is not on the case. If the case is still open, add it again with ＋ Photos; if it was resolved meanwhile, tell the PH team.`);
                }
              }} />
            {photoErr && <div className="error mt">{photoErr}</div>}
            <div className="modal-actions"><button type="button" className="btn primary" onClick={onClose}>Done</button></div>
          </div>
        </div>
      )}
      {ask === 'waiting' && (
        <FormModal title={`#${row.id} — waiting on the supplier`} message="You've asked the supplier; nothing to do until they answer. It stays yours."
          submitLabel="Save" fields={[
            { name: 'supplierRef', label: 'Their reference / RMA / ticket # (optional)', value: row.supplier_ref || '', maxLength: 120 },
            { name: 'claimAmount', label: 'Amount you asked for ($)', type: 'number', step: '0.01', min: 0,
              value: row.claim_amount ?? (row.scope === 'pair' && row.cost != null ? String(row.cost) : ''),
              hint: 'So a short refund shows up when it is resolved. Blank if you asked for a replacement.' },
            { name: 'note', label: 'What you asked for', type: 'textarea', placeholder: 'e.g. emailed Sunny for a refund of the missing pair, photos attached', maxLength: 500 },
          ]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('waiting', v, `#${row.id} is waiting on the supplier.`))} />
      )}
      {ask === 'resolve' && (
        <FormModal title={`Resolve #${row.id}`}
          message={row.scope === 'pair' && row.item_id ? (row.not_sellable ? 'The warehouse declared this pair NOT SELLABLE. ' : '') + 'Say what the supplier did, and what happens to the pair. “Keep it — sellable” puts it back to stock (PH can list it); “Keep it — NOT sellable” keeps it with us but never listed; “Returned” takes it off the inventory.' : 'Say what the supplier did.'}
          submitLabel="Resolve" fields={[
            { name: 'outcome', label: 'What happened', type: 'select', value: OUTCOMES[0][0], options: OUTCOMES.map(([value, label]) => ({ value, label })) },
            { name: 'refundAmount', label: 'Amount back ($) — for a refund or credit', type: 'number', step: '0.01', min: 0,
              value: row.claim_amount != null ? String(row.claim_amount) : '', hint: `Needed for: ${MONEY_OUTCOMES.map(outcomeLabel).join(', ')}` },
            ...(row.scope === 'pair' && row.item_id ? [{ name: 'disposition', label: 'The pair', type: 'select', value: defaultDisposition(row), options: DISPOSITIONS.map(([value, label]) => ({ value, label })) }] : []),
            { name: 'note', label: 'Note (optional)', type: 'textarea', maxLength: 1000 },
          ]}
          onClose={() => setAsk(null)}
          onSubmit={modal(async (v) => { const r = await send('resolve', v, `#${row.id} resolved.`); if (r.pair?.removed) setNote(`#${row.id} resolved — ${r.pair.removed} removed from inventory (Deleted page).`); else if (r.pair?.released) setNote(`#${row.id} resolved — ${r.pair.released} is back in stock.`); else if (r.pair?.unsellable) setNote(`#${row.id} resolved — ${r.pair.unsellable} stays with us as NOT sellable. It will not be listed.`); })} />
      )}
      {ask === 'task' && (
        <FormModal title={`#${row.id} — a job for the warehouse`} message="It shows on the warehouse’s Warehouse to-do tab until they tap Done, and the warehouse people with Telegram alerts on are told there."
          submitLabel="Send" fields={[{ name: 'task', label: 'What should they do?', type: 'textarea', required: true, value: row.warehouse_done_at ? '' : (row.warehouse_task || ''),
            placeholder: 'e.g. ship the box back to Sunny — return label emailed to warehouse@ · or: keep it, shelve it', maxLength: 500 }]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('ask_warehouse', v, `Sent to the warehouse.`))} />
      )}
      {ask === 'assign' && (
        <FormModal title={`Hand #${row.id} to…`} message="They own it from now on. When their Telegram alerts are on, they are told there." submitLabel="Hand over"
          fields={[{ name: 'toUid', label: 'Who', type: 'select', value: String(assignees[0]?.id || ''), options: assignees.map((p) => ({ value: String(p.id), label: `${p.name}${p.role === 'admin' ? ' (admin)' : ''}` })) }]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('assign', { toUid: Number(v.toUid) }, `#${row.id} handed over.`))} />
      )}
      {ask === 'unsellable' && row.scope === 'pair' && (
        <FormModal title={`#${row.id} — this pair is NOT sellable`}
          message={`${row.vin || 'The pair'} will be marked NOT sellable: it stays off listing, and pulling it aside shows on the warehouse’s Warehouse to-do tab. The warehouse people with Telegram alerts on are told there.`}
          submitLabel="Mark not sellable" fields={[{ name: 'note', label: 'Why (optional)', type: 'textarea', maxLength: 300, placeholder: 'e.g. two left shoes — do not shelve' }]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('not_sellable', { on: true, note: v.note }, `#${row.id} marked NOT sellable — the warehouse was told.`))} />
      )}
      {ask === 'unsellable' && row.scope !== 'pair' && (
        <UnsellablePairs row={row} onClose={onClose} onSignOut={onSignOut}
          onSend={async (vins, note) => {
            await send('not_sellable', { vins, note }, vins.length
              ? `${vins.length} pair${vins.length === 1 ? '' : 's'} of #${row.id} marked NOT sellable and held — the warehouse was told to pull ${vins.length === 1 ? 'it' : 'them'}.`
              : `#${row.id}: the warehouse was asked to find the not sellable pairs and report them.`);
            onClose();
          }} />
      )}
      {ask === 'reopen' && (
        <FormModal title={`Reopen #${row.id}`} message="Back to In progress. A pair that was put back to stock is NOT held again — it may be listed or sold by now." submitLabel="Reopen"
          fields={[{ name: 'why', label: 'Why', required: true, maxLength: 300 }]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('reopen', v, `#${row.id} reopened.`))} />
      )}
      {ask === 'note' && (
        <FormModal title={`Note on #${row.id}`} submitLabel="Add note"
          fields={[
            { name: 'text', label: 'Note', type: 'textarea', maxLength: 1000, placeholder: 'e.g. supplier says they will refund by Friday' },
            ...(canWork ? [
              { name: 'supplierRef', label: 'Supplier ref / RMA (optional)', value: '', maxLength: 120 },
              { name: 'claimAmount', label: 'Amount claimed ($, optional)', type: 'number', step: '0.01', min: 0 },
            ] : []),
          ]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('note', v, `Note added to #${row.id}.`))} />
      )}
      {ask === 'done' && (
        <FormModal title={`#${row.id} — job done?`} message={row.warehouse_task} submitLabel="Mark done"
          fields={[{ name: 'note', label: 'Note (optional)', placeholder: 'e.g. shipped back, UPS 1Z…', maxLength: 500 }]}
          onClose={() => setAsk(null)}
          onSubmit={modal((v) => send('warehouse_done', { ...v, taskAt: row.warehouse_task_at }, `#${row.id} — warehouse job done.`))} />
      )}
    </>
  );
}

// PH on a SHIPMENT case: "pairs in this delivery are not sellable". The pairs received in the
// case's box (or batch) are listed; the ones PH can name from the note and the photos are
// ticked → each becomes a held pair case marked Not sellable. None ticked is a real answer
// too: the warehouse is asked to find them and report each by its VIN. Either way the floor
// is told on Telegram (owner, 2026-12-09).
function UnsellablePairs({ row, onClose, onSend, onSignOut }) {
  const [pairs, setPairs] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    api.inboundIssuePairs(row.id).then((r) => { if (live) setPairs(r.pairs || []); })
      .catch((e) => { if (e.unauthorized) return onSignOut(); if (live) { setErr(e.message); setPairs([]); } });
    return () => { live = false; };
  }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (vin) => setPicked((s) => { const n = new Set(s); if (n.has(vin)) n.delete(vin); else n.add(vin); return n; });
  const term = q.trim().toUpperCase();
  const shown = (pairs || []).filter((p) => !term || [p.vin, p.sku, p.size, p.name].some((x) => String(x || '').toUpperCase().includes(term)));
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await onSend([...picked], note.trim()); }
    catch (e2) { if (e2.unauthorized) return onSignOut(); setErr(e2.message || 'That did not go through.'); setBusy(false); }
  }
  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <form className="modal form-modal" role="dialog" aria-modal="true" aria-label={`Not sellable pairs of #${row.id}`} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="modal-title">#{row.id} — which pairs are NOT sellable?</h3>
        <p className="modal-msg">Tick the pairs you can name from the note and the photos. Each one is held off listing and the warehouse is told to pull it. If you cannot tell which pairs they are, tick none: the warehouse is asked to find them and report each by its VIN.</p>
        {row.description && <p className="muted sm">Reported: {row.description}</p>}
        {pairs == null ? <p className="muted">Loading the pairs…</p> : pairs.length === 0 ? <p className="muted sm">No pairs are on file for this delivery.</p> : <>
          {pairs.length > 8 && <input className="input ii-pairpick-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by VIN, SKU or size" aria-label="Filter the pairs" maxLength={60} />}
          <div className="ii-pairpick" role="group" aria-label="Pairs of this delivery">
            {shown.map((p) => {
              const off = p.flagged || ['sold', 'shipped'].includes(p.status);
              return (
                <label key={p.vin} className={`ii-pairpick-row ${picked.has(p.vin) ? 'on' : ''} ${off ? 'off' : ''}`}>
                  <input type="checkbox" checked={picked.has(p.vin) || p.flagged} disabled={busy || off} onChange={() => toggle(p.vin)} />
                  <span><code>{p.vin}</code> · {p.sku} · size {p.size}{p.box_number != null && row.box_id == null ? ` · box ${p.box_number}` : ''}
                    {p.flagged ? <i> — already not sellable</i> : p.held ? <i> — already held by a case</i> : ['sold', 'shipped'].includes(p.status) ? <i> — {p.status}</i> : null}</span>
                </label>
              );
            })}
            {shown.length === 0 && <p className="muted sm">No pair matches “{q}”.</p>}
          </div>
        </>}
        <label className="form-modal-label"><span>Note for the warehouse (optional)</span>
          <textarea className="input" rows={2} maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="e.g. the three size 6.5Y pairs — one discoloured, one with two right shoes" />
        </label>
        {err && <div className="error mt">{err}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || pairs == null}>{busy ? 'Sending…' : picked.size ? `Mark ${picked.size} not sellable` : 'Ask the warehouse to find them'}</button>
        </div>
      </form>
    </div>
  );
}

// Report a problem found after receiving: one pair (by VIN) or a whole delivery (by its
// tracking number or batch code). Same record as the receiving Issues step makes.
function ReportModal({ onClose, onDone, onSignOut }) {
  const [scope, setScope] = useState('pair');
  const [code, setCode] = useState('');
  const [type, setType] = useState(PAIR_TYPES[0][0]);
  const [description, setDescription] = useState('');
  const [expectedCount, setExpected] = useState('');
  const [receivedCount, setReceived] = useState('');
  const [photos, setPhotos] = useState([]);
  const [notSellable, setNotSellable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const types = scope === 'pair' ? PAIR_TYPES : SHIPMENT_TYPES;
  useEffect(() => { setType(types[0][0]); }, [scope]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e) {
    e.preventDefault();
    if (!code.trim()) return setErr(scope === 'pair' ? 'Scan or type the VIN.' : 'Scan or type the tracking number (or batch code).');
    setBusy(true); setErr('');
    try {
      const r = await api.reportInboundIssue({
        scope, type, description, photos, expectedCount, receivedCount,
        ...(scope === 'pair' ? { vin: code.trim(), notSellable } : { code: code.trim() }),
      });
      onDone(r.row);
    } catch (e2) { if (e2.unauthorized) return onSignOut(); setErr(e2.message); setBusy(false); }
  }
  return (
    <div className="modal-overlay" onClick={() => (busy ? null : onClose())}>
      <form className="modal form-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3 className="modal-title">Report a problem</h3>
        <p className="modal-msg">Found after receiving? File it here. It becomes a case on the PH team’s New tab, same as one recorded at receiving, and the PH people with Telegram alerts on are told there.</p>
        <div className="seg sm" role="tablist" aria-label="About">
          <button type="button" role="tab" aria-selected={scope === 'pair'} className={`seg-btn ${scope === 'pair' ? 'on' : ''}`} onClick={() => setScope('pair')}>One pair</button>
          <button type="button" role="tab" aria-selected={scope === 'shipment'} className={`seg-btn ${scope === 'shipment' ? 'on' : ''}`} onClick={() => setScope('shipment')}>The delivery</button>
        </div>
        <div className="form-modal-fields">
          <label className="form-modal-label"><span>{scope === 'pair' ? 'VIN (1ID sticker)' : 'Tracking # or batch code'}<i className="form-modal-req" aria-hidden="true">*</i></span>
            <input className="input" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" maxLength={80} disabled={busy}
              placeholder={scope === 'pair' ? 'SBM-…' : '1Z… or B-…'} />
          </label>
          <label className="form-modal-label"><span>What is wrong</span>
            <select className="input" value={type} onChange={(e) => setType(e.target.value)} disabled={busy}>
              {types.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {scope === 'shipment' && type === 'shortfall' && (
            <span className="issue-counts">
              <input className="input" type="number" min="0" placeholder="Expected" value={expectedCount} onChange={(e) => setExpected(e.target.value)} />
              <input className="input" type="number" min="0" placeholder="Got" value={receivedCount} onChange={(e) => setReceived(e.target.value)} />
            </span>
          )}
          <label className="form-modal-label"><span>Details</span>
            <textarea className="input" rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy}
              placeholder="What you see — e.g. left shoe is a size 9, box crushed on one corner" />
          </label>
          {scope === 'pair' && (
            <label className={`defect-unsellable ${notSellable ? 'on' : ''}`}>
              <input type="checkbox" checked={notSellable} disabled={busy} onChange={(e) => setNotSellable(e.target.checked)} />
              <span>
                <b>Not sellable — do not list this pair</b>
                <small>Tick this when the pair cannot be sold as it is. It stays off listing; PH still gets the case to claim it from the supplier.</small>
              </span>
            </label>
          )}
          <div className="form-modal-label"><span>Photos — the parcel, the label, the pair</span>
            <DefectPhotos photos={photos} max={6} onChange={setPhotos} onSignOut={onSignOut} sign={(t) => api.inboundIssuePhotoSign(t)} />
          </div>
        </div>
        {err && <div className="error mt">{err}</div>}
        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Report it'}</button>
        </div>
      </form>
    </div>
  );
}

// One card of the list. Several manifest cases about ONE order from one store / supplier are
// one card: the order on top, what it adds up to, then each parcel as its own full case (taken
// and resolved on its own); "Take all" is the same claim, once per parcel nobody has yet.
// A case that stands alone goes through the SAME wrapper (drawn as nothing: `ii-solo`), with
// the same slots before it: a case that joins or leaves an order's card while somebody is
// typing in one of its dialogs keeps its place in the tree, so the dialog and its text stay.
function OrderGroup({ group, canWork, takingAll, locked, onTakeAll, children }) {
  const { rows } = group;
  const multi = rows.length > 1;
  const sum = groupSummary(rows);
  const worst = sum.open ? 'open' : sum.working ? 'in_progress' : 'resolved';
  const supplier = rows.every((r) => r.order_source === 'supplier');
  const untaken = rows.filter((r) => r.status === 'open');
  const gap = groupGapWords(sum.listed, sum.got);
  return (
    <div className={multi ? `ii-case mr-group ii-${worst}` : 'ii-solo'} data-order-group={multi ? group.orderNumber : undefined} data-pile={pileOf(rows[0])}>
      {multi && (
        <div className="ii-head">
          <b>Order #{group.orderNumber}</b>
          <span className="inbound-chip sm muted">{rows.length} cases on this order</span>
          {sum.open > 0 && <span className="inbound-chip sm bad">{sum.open} not taken · urgent</span>}
          {sum.working > 0 && <span className="inbound-chip sm info">{sum.working} being worked</span>}
          {sum.resolved > 0 && <span className="inbound-chip sm ok">{sum.resolved} resolved</span>}
        </div>
      )}
      {multi && (
        <div className="ii-facts">
          <Fact label={supplier ? 'Supplier' : 'Store'}>{group.store}</Fact>
          <Fact label="Order #">{group.orderNumber}</Fact>
          <Fact label="Cases">{rows.map((r) => `#${r.id}`).join(' · ')}</Fact>
        </div>
      )}
      {multi && sum.listed != null && (
        <div className="ii-title">
          All {rows.length} together: manifests list <span className="mr-n">{sum.listed}</span> · in the boxes <span className="mr-n">{sum.got}</span>
          {gap && <span className={`mr-gap ${sum.listed > sum.got ? 'short' : ''}`}>{gap}</span>}
        </div>
      )}
      {multi && canWork && untaken.length > 1 && (
        <div className="ii-actions">
          <button type="button" className="btn sm primary" disabled={locked} onClick={() => onTakeAll(group)}>
            {takingAll ? 'Taking…' : `✋ Take all ${untaken.length}`}
          </button>
        </div>
      )}
      {children}
    </div>
  );
}

export function InboundIssues({ onHome, onSignOut }) {
  const [view, setView] = useQueryParam('view', 'open');
  const [from, setFrom] = useQueryParam('from', '');     // '' = both piles, 'supplier', 'online'
  const [sup, setSup] = useQueryParam('sup', '');        // one supplier, on the Supplier orders pile
  const [days, setDays] = useQueryParam('days', '30');
  const [q, setQ] = useQueryParam('q', '');
  const [focus, setFocus] = useQueryParam('id', '');
  const [newOpen, setNewOpen] = useQueryParam('new', '');   // ?new=1 = the manifest discrepancy form
  const [data, setData] = useState(null);
  const [focusRow, setFocusRow] = useState(null);
  const [focusMissing, setFocusMissing] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  // What a "Take all" could not do. Its own line: a list refresh clears `error`, and "#12 was
  // not taken, and why" must stay readable.
  const [claimErr, setClaimErr] = useState('');
  const [takingAll, setTakingAll] = useState('');
  const [reporting, setReporting] = useState(false);
  const [big, setBig] = useState(null);
  // The case dialog that is open, if any: { id, kind, row } — `row` as it was when opened, used
  // only while the case is not in the list on screen (it left the tab). And whose History is open.
  const [dialog, setDialog] = useState(null);
  const [trails, setTrails] = useState(() => new Set());
  const dialogRef = useRef(null); dialogRef.current = dialog;
  const opened = useRef(0);          // each opening has its own number
  const toggleTrail = (id) => setTrails((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const source = from === 'supplier' || from === 'online' ? from : '';

  // What is on screen NOW: a read that started before the reader changed tab must not
  // replace the newer one when it answers late.
  const supOn = source === 'supplier' ? sup.trim() : '';      // one supplier, on the Supplier orders pile
  // The search box filters what is on screen at once; a moment after the typing stops the list
  // is also asked of the server with it, which searches BEFORE its row limit.
  const [qSent, setQSent] = useState(q.trim());
  useEffect(() => { const t = setTimeout(() => setQSent(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  const now = useRef({}); now.current = { view, days, source, focus, sup: supOn, q: qSent };
  const reads = useRef(0);
  async function load() {
    const n = ++reads.current; const at = now.current; let d;
    try {
      d = await api.inboundIssues(at.view, at.days, at.source, at.sup, at.q);
      if (n !== reads.current) return;
      setData(d); setError('');
    } catch (e) { if (e.unauthorized) return onSignOut(); if (n === reads.current) setError(e.message); return; }
    // A dialog open on a case that is no longer in this list: its case is read on its own, so
    // the dialog shows the case as it is NOW (the job to confirm, the amount claimed).
    const open = dialogRef.current;
    if (open && !d.rows.some((r) => r.id === open.id)) {
      try {
        const one = (await api.inboundIssue(open.id)).row;
        // Only the NEWEST read may speak: an older one answering late must not put the case back
        // to what it was (a resolved notice turning into the old job again).
        if (n === reads.current) setDialog((cur) => (cur && cur.n === open.n ? { ...cur, row: one } : cur));
      } catch (e) { if (e.unauthorized) return onSignOut(); }
    }
    if (!at.focus) return;
    try {
      const one = (await api.inboundIssue(at.focus)).row;
      if (n === reads.current) setFocusRow(one);
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      if (n === reads.current) { setFocusRow(null); setFocusMissing(String(at.focus)); setError(`Case #${at.focus} could not be opened: ${e.message}`); }
    }
  }
  useEffect(() => { setData(null); load(); }, [view, days, source, focus, supOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstQ = useRef(true);
  useEffect(() => { if (firstQ.current) { firstQ.current = false; return; } load(); }, [qSent]); // eslint-disable-line react-hooks/exhaustive-deps
  // batches / batch_boxes / online_orders: a link or a tracking number changed there can move a
  // case from one pile to the other.
  useLive(['inbound_issues', 'inbound_issue_events', 'items', 'batches', 'batch_boxes', 'online_orders'], load, { mount: false });

  // The suppliers that have a case in this list, for the picker on the Supplier orders pile.
  // The server lists every supplier with a case on this tab (not only those among the rows it
  // returned) and filters by the chosen one before its row limit. The one chosen stays chosen
  // (and listed) when it has no case here: its list is then empty, never everybody else's.
  const suppliers = useMemo(() => [...new Set([...(data?.suppliers || []), ...(data?.rows || []).filter((r) => pileOf(r) === 'supplier').map(caseSupplier), supOn].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)), [data, supOn]);

  const rows = useMemo(() => {
    // A link to ONE case shows that case or nothing, never the tab's other cards under it.
    if (focus) return focusRow && Number(focusRow.id) === Number(focus) ? [focusRow] : [];
    const t = q.trim().toUpperCase();
    return (data?.rows || []).filter((r) => (!supOn || caseSupplier(r) === supOn) && (!t
      || [`#${r.id}`, r.supplier, r.po_code, r.tracking_number, r.batch_code, r.vin, r.sku, r.product, r.owner, r.reported_by,
        r.online_store, r.online_order_number, r.manifest?.store, r.manifest?.orderNumber, r.supplier_ref, typeLabel(r.scope, r.type),
        // a manifest report's shoe rows and note are in its Details, in words
        isManifestCase(r) ? r.description : '', r.manifest?.note, ...(r.manifest?.lines || []).map((l) => l?.shoe)]
        .some((v) => String(v || '').toUpperCase().includes(t))));
  }, [data, q, focus, focusRow, focusMissing, supOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const cards = useMemo(() => issueCards(rows, view === 'open'), [rows, view]);
  const canWork = !!data?.canWork;
  const counts = data?.counts || {};
  const piles = data?.sources || {};

  function downloadCsv() {
    const blob = new Blob([inboundIssuesCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `inbound-issues-${source ? `${source}-` : ''}${view}-${estDate(Date.now())}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Every parcel of the order nobody has yet, one claim each. One that somebody else took in
  // the meantime is said by number, with the reason, and the rest are still taken. One run
  // at a time (a ref: two clicks in the same tick both see the old state).
  const claiming = useRef(false);
  const [takingOne, setTakingOne] = useState(null);
  // The same lock for a single Take (Case calls it): while either kind runs, every Take is off.
  const gate = useRef(null);
  gate.current = {
    begin: (id) => { if (claiming.current) return false; claiming.current = true; setTakingOne(id); setClaimErr(''); setError(''); setNote(''); return true; },
    refused: (msg) => { setNote(''); setClaimErr(msg); },
    end: () => { claiming.current = false; setTakingOne(null); },
  };
  const locked = takingAll !== '' || takingOne != null;
  async function takeAll(group) {
    if (claiming.current) return;
    claiming.current = true;
    const todo = group.rows.filter((r) => r.status === 'open');
    setTakingAll(group.key); setError(''); setClaimErr(''); setNote('');
    const done = []; const failed = [];
    for (const r of todo) {
      try { await api.inboundIssueAction(r.id, 'claim'); done.push(r.id); }
      catch (e) { if (e.unauthorized) { claiming.current = false; return onSignOut(); } failed.push(`#${r.id}: ${e.message}`); }
    }
    setNote(done.length ? `${done.map((id) => `#${id}`).join(', ')} ${done.length === 1 ? 'is' : 'are'} yours (order #${group.orderNumber}). They are on In progress now.` : '');
    setClaimErr(failed.length ? `Not taken — ${failed.join(' · ')}` : '');
    await load();
    setTakingAll(''); claiming.current = false;
  }

  const card = (g) => {
    const one = (r, nested) => (
      <Case key={r.id} row={r} nested={nested} locked={locked} gate={gate.current}
        onAsk={(row, kind) => { setError(''); opened.current += 1; setDialog({ id: row.id, kind, row, n: opened.current }); }} trailOpen={trails.has(r.id)} onToggleTrail={toggleTrail} canWork={canWork} me={data.me} assignees={data.assignees || []} focused={String(r.id) === String(focus)}
        onChanged={load} onOpenPhoto={setBig} onError={setError} setNote={setNote} onSignOut={onSignOut} />
    );
    // Always the same wrapper, keyed by the order (see OrderGroup): one parcel or several.
    return (
      <OrderGroup key={g.key} group={g} canWork={canWork} takingAll={takingAll === g.key} locked={locked} onTakeAll={takeAll}>
        {g.rows.map((r) => one(r, g.rows.length > 1))}
      </OrderGroup>
    );
  };
  const pick = (k) => { setFocus(''); setFocusRow(null); setClaimErr(''); setSup(''); setFrom(k); };

  return (
    <div className="app ii-page">
      <TopBar title="Inbound Issues" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm ii-lede">
          Problems found in deliveries — damaged parcels, short counts, missing or wrong pairs, defects, a manifest or packing slip that does not match the box. Each one is a <b>case</b>:
          {canWork
            ? <> <b>Take it</b>, contact the supplier or the store (<b>Copy for supplier</b> has the supplier, PO, tracking #, pair, cost and photos), mark it <b>Waiting on supplier</b> while they answer, ask the warehouse for anything physical, then <b>Resolve</b> it with what happened.</>
            : <> the PH team takes it and sorts it out with the supplier or the store. Record problems on the receiving Issues step (or <b>Report a problem</b> here), keep the box aside with its case number, and do the jobs on <b>Warehouse to-do</b>. The paper in the parcel does not match the box? <b>Report a manifest discrepancy</b>, with the photos.</>}
          {' '}A flagged pair is held off listing while its case is open. A pair marked <b>Not sellable</b> stays off listing after that too. Reopening a case does not hold its pair again.
        </p>
        <div className="ii-report">
          <button type="button" className="btn primary" onClick={() => { setNote(''); setReporting(true); }}>+ Report a problem</button>
          <button type="button" className="btn primary" onClick={() => { setNote(''); setNewOpen('1'); }}>+ Report a manifest discrepancy</button>
        </div>
        <div className="seg ii-piles" role="tablist" aria-label="Whose order">
          {[['', 'All'], ...SOURCES].map(([k, l]) => {
            const n = k ? piles[k] : (piles.supplier || 0) + (piles.online || 0);
            return (
              <button key={k || 'all'} type="button" role="tab" aria-selected={source === k && !focus} className={`seg-btn ${source === k && !focus ? 'on' : ''}`} onClick={() => pick(k)}>
                {l}{n ? ` (${n})` : ''}
              </button>
            );
          })}
        </div>
        <div className="ii-filters">
          <div className="seg sm ii-tabs" role="tablist" aria-label="Status">
            {TABS.map(([k, l]) => {
              const n = counts[k];
              return (
                <button key={k} type="button" role="tab" aria-selected={view === k && !focus} className={`seg-btn ${view === k && !focus ? 'on' : ''}`}
                  onClick={() => { setFocus(''); setFocusRow(null); setClaimErr(''); setView(k); }}>
                  {l}{n ? ` (${n})` : ''}
                </button>
              );
            })}
          </div>
          {['resolved', 'all'].includes(view) && !focus && (
            <select className="input" value={days} onChange={(e) => setDays(e.target.value)} aria-label="Period">
              {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          )}
          {source === 'supplier' && !focus && (suppliers.length > 0 || supOn) && (
            <select className="input" value={supOn} onChange={(e) => setSup(e.target.value)} aria-label="Supplier">
              <option value="">All suppliers</option>
              {suppliers.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          )}
          {!focus && <input className="input ii-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Supplier, store, PO, order #, tracking #, VIN, SKU, owner or #case" aria-label="Search" maxLength={1000} />}
          <button type="button" className="btn sm" disabled={!rows.length} onClick={downloadCsv}>⬇ CSV</button>
        </div>
        {focus && <div className="ii-focus muted sm">Showing case #{focus}. <button type="button" className="btn xs ghost" onClick={() => { setFocus(''); setFocusRow(null); }}>Show all</button></div>}
        {error && <div className="error mt mr-msg" data-testid="ii-error">{error}</div>}
        {claimErr && <div className="error mt mr-msg" role="alert" data-testid="ii-claim-error">{claimErr}</div>}
        {note && <div className="ok mt mr-msg" role="status" data-testid="ii-note">{note}</div>}
      </div>

      <div className="ii-list">
        {/* A read that failed is not "Loading…" for ever: it says so, with a way to read again. */}
        {!data ? <div className="card">{error
          ? <p className="muted" data-testid="ii-load-failed">The list was not loaded. <button type="button" className="btn sm" onClick={() => { setError(''); load(); }}>↻ Try again</button></p>
          : <p className="muted" data-testid="ii-loading">Loading…</p>}</div> : !rows.length ? (
          <div className="card"><p className="muted" data-testid="ii-empty">{focus && focusMissing === String(focus) ? `Case #${focus} is not shown. Use “Show all” above for the list.`
            : focus ? `Opening case #${focus}…`
            : supOn && !q.trim() ? `No cases for ${supOn} on this tab.`
            : q.trim() ? 'Nothing matches the search.'
            : view === 'open' ? 'Nothing new — every reported problem has an owner.'
              : view === 'mine' ? 'You own no open cases.'
                : view === 'warehouse' ? 'No jobs waiting for the warehouse.' : 'Nothing here.'}</p></div>
        ) : source || focus ? cards.map(card) : SOURCES.flatMap(([k, l]) => {
          // Both piles on one screen: each under its own heading, never mixed. ONE flat keyed list
          // (headings and cards are siblings), so a case that changes pile while a dialog is open
          // on it is moved, not re-made: the dialog and its text stay.
          const mine = cards.filter((g) => pileOf(g.rows[0]) === k);
          const n = mine.reduce((t, g) => t + g.rows.length, 0);
          return [
            <h3 key={`pile-${k}`} className="ii-pile-h" data-pile-head={k}>{l} <span className="muted">({n})</span></h3>,
            ...(mine.length ? mine.map(card) : [<p key={`none-${k}`} className="muted sm ii-pile-none">{(data?.rows || []).length >= 1500
              ? `None among the cases shown here. This list shows up to 1,500 cases — open ${l} above to see that pile by itself.` : 'None on this tab.'}</p>]),
          ];
        })}
      </div>

      {big && (
        <div className="modal-overlay" onClick={() => setBig(null)}>
          <div className="cx-big" role="dialog" aria-modal="true" aria-label="Photo"><img src={big} alt="Issue photo" /></div>
        </div>
      )}
      {dialog && (
        <CaseDialogs key={dialog.n} ask={dialog.kind} canWork={canWork} assignees={data?.assignees || []}
          row={(data?.rows || []).find((r) => r.id === dialog.id) || (focusRow && focusRow.id === dialog.id ? focusRow : dialog.row)}
          // Closes THIS dialog only: an answer that comes back late (a slow save) must not close a
          // dialog opened since, on this case or another.
          onClose={((n) => () => setDialog((cur) => (cur && cur.n === n ? null : cur)))(dialog.n)}
          onChanged={load} setNote={setNote} onSignOut={onSignOut} onFail={setClaimErr} />
      )}
      {reporting && (
        <ReportModal onClose={() => setReporting(false)} onSignOut={onSignOut}
          onDone={(row) => { setReporting(false); setNote(row ? `Reported as case #${row.id}. It is on the PH team’s New tab now, and the PH people with Telegram alerts on are told there.` : 'Reported.'); load(); }} />
      )}
      {newOpen === '1' && (
        <ManifestReportModal onClose={() => setNewOpen('')} onSignOut={onSignOut}
          onDone={(row) => {
            setNewOpen('');
            setNote(row ? `Sent as #${row.id}. It is on the PH team’s New tab now, and the PH people with Telegram alerts on are told there. Keep the parcel and its paper together, aside, marked #${row.id}.` : 'Sent.');
            setView('open'); load();
          }} />
      )}
      {/* The "?" guide (docs/context/page-guide.md). A dialog of the page closes it. Its texts are
          the ones of THIS reader (`canWork`): "Every situation" lists every key it is given. */}
      <PageGuide name="Inbound Issues" help={inboundIssuesHelpFor(canWork)} tour={inboundIssuesTourFor(canWork)} fallback={inboundIssuesFallback(canWork)}
        closeSignal={(dialog ? dialog.n : 0) + (reporting ? 100000 : 0) + (newOpen === '1' ? 200000 : 0) + (big ? 400000 : 0)}
        helpKey={inboundIssuesHelpKey({ loaded: !!data, error: !!error, claimErr: !!claimErr, focus: !!focus, focusMissing: !!focus && focusMissing === String(focus),
          rows: rows.length, q: !!q.trim(), sup: !!supOn, view, canWork, capped: (data?.rows || []).length >= 1500,
          urgent: rows.some((r) => r.status === 'open' && isManifestCase(r)), late: rows.some((r) => ageFlags(r).length > 0) })} />
    </div>
  );
}
