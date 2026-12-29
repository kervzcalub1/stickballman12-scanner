// PO Phase 3: reconciliation. Warehouse/PH review a received PO's expected-vs-
// received table (grouped by SKU+size), see per-line flags (match / shortage /
// overage / wrong-size / wrong-sku), leave a note explaining the outcome, copy a
// discrepancy report to send the supplier in the group chat, and reconcile & close
// the PO — which freezes the snapshot onto it. See docs/context/purchase-orders.md.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { TrackingLink } from '../components/TrackingLink.jsx';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive } from '../hooks.js';
import { PH_DATETIME, estDate } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { RECONCILIATION_HELP, reconciliationHelpKey, reconciliationTour } from '../lib/help/reconciliation.js';
import { poMatchesSearch, reconcileChipOf, expectsAtOrderLevel, hasOrderedList } from '../lib/postatus.js';
import { TopBar, copyToClipboard } from '../components/common.jsx';
import { PoKindChip } from '../components/PoKindChip.jsx';
import { PoSearchPreview } from '../components/PoSearchPreview.jsx';
import { isBoxesOrder } from '../lib/postatus.js';
import { Icon } from '../components/NavIcons.jsx';
import { PoResolution } from '../components/PoResolution.jsx';
import { PoDropoffReceipts } from '../components/PoDropoffReceipts.jsx';
import { ManifestPrint } from '../components/ManifestPrint.jsx';

const FLAG = {
  match:      { label: 'Match', cls: 'ok' },
  shortage:   { label: 'Short', cls: 'bad' },
  overage:    { label: 'Over', cls: 'warn' },
  wrong_size: { label: 'Wrong size', cls: 'warn' },
  wrong_sku:  { label: 'Not on PO', cls: 'bad' },
  // Ordered, not all here — and everything that HAS shipped arrived. Neutral, not amber:
  // it is the ordinary state of an order whose last box is on a truck, and a screen that
  // goes amber for that stops being read for the things that are actually wrong.
  awaiting:   { label: 'Still coming', cls: '' },
  // Bought, never put in a box, and the shipment has gone. A discrepancy, but not the
  // carrier's: nothing was lost in transit, it never left the buyer.
  unpacked:   { label: 'Never sent', cls: 'bad' },
  // The right shoe in a different size than the manifest listed, the shoe's count intact
  // (T-1286). Shown, never a discrepancy: the order reconciles with these on it.
  size_diff:  { label: 'Size differs', cls: 'size-diff' },
};

// "listed, came as 10" / "came instead of 9" — which half of a size difference a row is.
const swapText = (r) => (r.received < r.expected
  ? `${r.size_swap} came as size ${(r.swap_sizes || []).join(' / ')}`
  : `${r.size_swap} came instead of size ${(r.swap_sizes || []).join(' / ')}`);

function flagText(r) {
  // A shortage now means the pairs SHIPPED and didn't arrive — `r.short`, not the whole
  // gap. On an order that carries its own list the gap also contains pairs still sitting
  // in a box at the buyer's, and calling those short would be an accusation.
  if (r.flag === 'shortage') return `Short ${r.short || (r.expected - r.received)}`;
  if (r.flag === 'overage') return `Over +${r.received - r.expected - (r.size_swap || 0)}`;
  if (r.flag === 'size_diff') return swapText(r);
  if (r.flag === 'awaiting') return `${r.awaiting} to come`;
  if (r.flag === 'unpacked') return `${r.unpacked} never sent`;
  return FLAG[r.flag]?.label || r.flag;
}

// The reconciliation chip moved to `postatus.js` (`reconcileChipOf`) so the PO list can
// search by what it says; `poChip` here is the same function under its old name.
const poChip = reconcileChipOf;

// The PO tag is usually just the supplier's name again — printing both gives you
// "Andrew · Andrew". Only show it when it actually says something new.
// The badge for an order whose COUNT is exact but whose sizes differ from the manifest
// (T-1286) — the same mark on the list card, the open order and its lines, so these are
// easy to pick out. Only when nothing else is off: a short order is told apart by that.
const sizeOnly = (rc) => !!rc && rc.clean && (rc.size_diff_units || 0) > 0
  && rc.received_units === rc.expected_units;
const SizeBadge = ({ rc }) => (sizeOnly(rc) ? (
  <span className="po-chip size-diff" title="Every shoe arrived in the full count, but some pairs came in a different size than the manifest listed.">
    ⇄ Size differs · {rc.size_diff_units}
  </span>
) : null);

const tagOf = (po) => {
  const t = String(po?.tag_code || '').trim();
  return t && t.toLowerCase() !== String(po?.supplier_name || '').trim().toLowerCase() ? t : '';
};

// Worst-first, so a SKU group inherits the flag that most needs attention.
const SEVERITY = ['shortage', 'unpacked', 'wrong_sku', 'overage', 'wrong_size', 'awaiting', 'size_diff', 'match'];
const worstFlag = (rows) => SEVERITY.find((f) => rows.some((r) => r.flag === f)) || 'match';

// Collapse the per-size rows into one row per SKU: the product name is printed once
// and each size becomes a chip. Kills the repetition when a PO carries the same shoe
// in several sizes (the flat list repeats the full name on every one).
function groupBySku(rows) {
  const out = new Map();
  for (const r of rows) {
    const k = r.sku || '—';
    if (!out.has(k)) out.set(k, { sku: k, name: r.name, expected: 0, received: 0, sizes: [] });
    const g = out.get(k);
    g.expected += r.expected; g.received += r.received; g.sizes.push(r);
    if (!g.name && r.name) g.name = r.name;
  }
  return [...out.values()].map((g) => ({ ...g, flag: worstFlag(g.sizes) }));
}

// Plain-text discrepancy report for the group chat. `note` is the reconciliation note —
// appended so the copied message already carries the explanation instead of the sender
// retyping it underneath.
function buildReport(po, rows, summary, note) {
  const tail = (lines) => {
    const n = String(note || '').trim();
    if (n) lines.push('', `Note: ${n}`);
    return lines.join('\n');
  };
  const bad = rows.filter((r) => r.flag !== 'match' && r.flag !== 'size_diff');
  // Same shoe, different size than the manifest: reported, in its own block, as a fact
  // about the manifest — never as a pair to chase.
  const sized = rows.filter((r) => (r.size_swap || 0) > 0 && r.received < r.expected);
  const sizeLines = sized.length ? ['', 'Size differs from your manifest (same shoe, all pairs received — not a discrepancy):',
    ...sized.map((r) => `- ${r.sku}: ${r.size_swap} listed as size ${r.size}, came as size ${(r.swap_sizes || []).join(' / ')}`)] : [];
  // Received with no manifest: nothing was declared, so a per-line "not on PO" list is
  // noise — report the totals and that it was received blind instead.
  if (summary.no_manifest) {
    return tail([`${po.po_code} · ${po.supplier_name}`,
      `No manifest was provided for this shipment — received blind.`,
      `${summary.received_units} unit${summary.received_units === 1 ? '' : 's'} received and logged; none were pre-declared, so nothing is flagged as a discrepancy.`]);
  }
  const lines = [`${po.po_code} · ${po.supplier_name}`,
    `Received ${summary.received_units} of ${summary.expected_units} expected units.`];
  if (bad.length === 0) { lines.push(sized.length ? 'Every shoe arrived in the full count — no discrepancies. ✅' : 'All items matched — no discrepancies. ✅', ...sizeLines); return tail(lines); }
  lines.push('', 'Discrepancies:');
  for (const r of bad) {
    const label = r.flag === 'shortage' ? `short ${r.short || (r.expected - r.received)}`
      : r.flag === 'overage' ? `over +${r.received - r.expected - (r.size_swap || 0)}`
      : r.flag === 'wrong_size' ? 'wrong size — not on the PO'
      : 'not on the PO';
    lines.push(`- ${r.sku} size ${r.size}: ${label} (expected ${r.expected}, got ${r.received})`);
  }
  lines.push(...sizeLines);
  if (summary.match) lines.push('', `Matched: ${summary.match} line${summary.match === 1 ? '' : 's'}.`);
  return tail(lines);
}

export function Reconciliation({ canReconcile, showDropoff = false, onHome, onSignOut }) {
  const [pos, setPos] = useState(null);
  const [error, setError] = useState('');
  // Same as PoOverview: ?po= keeps the open order across a refresh. The reconciliation
  // rows are always re-fetched from the server, never restored from the URL.
  const [openIdRaw, setOpenIdRaw] = useQueryParam('po');
  const openId = openIdRaw ? Number(openIdRaw) : null;
  const setOpenId = (v) => setOpenIdRaw(v == null ? '' : String(v));
  const [detail, setDetail] = useState(null); // { po, rows, summary }
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [bySku, setBySku] = useState(false);     // opt-in: one row per SKU + size chips
  const [showMatched, setShowMatched] = useState(false); // matched lines stay folded away
  const [note, setNote] = useState('');          // draft text of the reconciliation note
  const [noteSaved, setNoteSaved] = useState(''); // what's on the server, to detect edits
  const [noteBusy, setNoteBusy] = useState(false);

  // The archived list only grows and is opened rarely, so it's a separate fetch that
  // never runs unless the tab is actually visited.
  const [tab, setTab] = useQueryParam('tab');           // '' = active, 'archived'
  // The number off the parcel. Filters whichever tab is open — an order you are hunting
  // for by tracking number is as likely to be archived as active.
  const [q, setQ] = useQueryParam('q');
  const archived = tab === 'archived';
  const [archivedPos, setArchivedPos] = useState(null);
  // ONE SUPPLIER'S ORDERS (Kevin, 2026-10-27): pick a supplier and see every PO they have
  // here, reconciled or not, with the count of each. `rstate` narrows it: '' all ·
  // 'open' not reconciled yet · 'done' reconciled. In the URL like the search.
  const [supplier, setSupplier] = useQueryParam('supplier');
  const [rstate, setRstate] = useQueryParam('rstate');

  // A list that could NOT be read is said so, with a way to read it again (page-guide QA,
  // 2026-12-28 EST): it used to leave "Loading…" on the screen for ever under the red line.
  const [listFailed, setListFailed] = useState({ active: false, archived: false });
  // The red message of a failed list read, so a later read that works takes exactly that
  // message away (and never the message of something else the person did).
  const listErr = useRef('');
  const listRead = (which, ok, msg = '') => {
    setListFailed((f) => ({ ...f, [which]: !ok }));
    if (ok) { const old = listErr.current; listErr.current = ''; if (old) setError((cur) => (cur === old ? '' : cur)); }
    else { listErr.current = msg; setError(msg); }
  };
  const loadList = () => {
    api.poReconcileList()
      .then((r) => { setPos(r.pos || []); listRead('active', true); })
      .catch((e) => { if (e.unauthorized) return onSignOut(); listRead('active', false, e.message); });
  };
  const loadArchived = () => {
    api.poArchived()
      .then((r) => { setArchivedPos(r.pos || []); listRead('archived', true); })
      .catch((e) => { if (e.unauthorized) return onSignOut(); listRead('archived', false, e.message); });
  };
  const retryList = () => {
    setError(''); setListFailed({ active: false, archived: false });
    if (archived) loadArchived(); else loadList();
  };
  useEffect(loadList, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A supplier picked → their archived orders count too, so the totals are the whole story.
  useEffect(() => { if ((archived || supplier) && archivedPos == null) loadArchived(); }, [archived, supplier]); // eslint-disable-line react-hooks/exhaustive-deps
  // …and the ones not received yet, which this page doesn't list (nothing to reconcile) but
  // "every PO we have from them" has to count. Every order, once, only when asked.
  const [allPos, setAllPos] = useState(null);
  useEffect(() => {
    if (!supplier || allPos != null) return;
    api.poList().then((r) => setAllPos(r.pos || [])).catch((e) => { if (e.unauthorized) onSignOut(); });
  }, [supplier]); // eslint-disable-line react-hooks/exhaustive-deps

  // Supplier names as typed can differ in case and spacing ("ABC Kicks " / "abc kicks"):
  // one entry each, compared on this key.
  const supKey = (v) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const supplierNames = useMemo(() => {
    const seen = new Map();
    for (const p of [...(pos || []), ...(archivedPos || [])]) {
      const n = String(p.supplier_name || '').trim();
      if (n && !seen.has(supKey(n))) seen.set(supKey(n), n);
    }
    const names = [...seen.values()].sort((a, b) => a.localeCompare(b));
    return supplier && !seen.has(supKey(supplier)) ? [...names, supplier] : names;
  }, [pos, archivedPos, supplier]);

  // Live (docs/context/live-updates.md). The list's chips, the open order's rows, its
  // checklist and its thread all move when somebody else acts — a box received, a step
  // logged, a comment — so they are re-read quietly rather than on F5. Only what changed
  // is swapped; the note being typed is never overwritten (see below), and nothing moves
  // while this person's own write is in flight.
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const PO_TABLES = ['purchase_orders', 'po_boxes', 'po_lines', 'po_resolutions', 'po_comments', 'items', 'batches'];
  useLive(PO_TABLES, async () => {
    try {
      const r = await api.poReconcileList();
      const n = r.pos || [];
      setPos((cur) => (same(cur, n) ? cur : n));
      if (archived) {
        const a = (await api.poArchived()).pos || [];
        setArchivedPos((cur) => (same(cur, a) ? cur : a));
      }
      const id = openId;
      if (!id) return;
      const d = await api.poReconciliation(id);
      setDetail((cur) => {
        if (!cur || Number(cur.po?.id) !== Number(id)) return cur;   // a different order opened meanwhile
        const next = {
          ...cur, po: d.po, rows: d.rows, summary: d.summary,
          intakeDone: d.intake_done, awaitingBoxes: d.awaiting_boxes,
          resolution: d.resolution, steps: d.steps, comments: d.comments || [],
          receivedBoxes: d.received_boxes || [], boxDiffs: d.box_diffs || [],
          removedBoxes: d.removed_boxes || [],
        };
        return same(cur, next) ? cur : next;
      });
      // Somebody else saved the supplier-facing note. Take it only if this person is not
      // mid-way through editing their own — their unsaved draft wins on screen.
      const serverNote = d.po?.reconcile_note || '';
      setNoteSaved((saved) => {
        if (saved === serverNote) return saved;
        setNote((draft) => (draft === saved ? serverNote : draft));
        return serverNote;
      });
    } catch (e) { if (e.unauthorized) onSignOut(); }
  }, { mount: false, minGap: 5000, paused: busy || noteBusy });

  const doUnarchive = async (poId, poCode) => {
    if (!window.confirm(`Bring ${poCode} back? It returns to Reconciled — the frozen count is unchanged.`)) return false;
    setBusy(true); setError('');
    try {
      await api.poUnarchive(poId);
      loadArchived(); loadList();
      return true;   // only then does the open order close (it used to close on Cancel and on a failure too)
    } catch (e) { if (e.unauthorized) { onSignOut(); return false; } setError(e.message); return false; }
    finally { setBusy(false); }
  };

  const [detailFailed, setDetailFailed] = useState(false);
  const loadDetail = (id) => {
    setDetailFailed(false);
    api.poReconciliation(id)
      .then((r) => {
        setDetail({
          po: r.po, rows: r.rows, summary: r.summary,
          intakeDone: r.intake_done, awaitingBoxes: r.awaiting_boxes,
          resolution: r.resolution, steps: r.steps, comments: r.comments || [],
          receivedBoxes: r.received_boxes || [],
          boxDiffs: r.box_diffs || [],
          removedBoxes: r.removed_boxes || [],
        });
        setNote(r.po.reconcile_note || ''); setNoteSaved(r.po.reconcile_note || '');
      })
      .catch((e) => { if (e.unauthorized) return onSignOut(); setError(e.message); setDetailFailed(true); });
  };

  const open = (id) => {
    setOpenId(id); setDetail(null); setError(''); setCopied(false); setShowMatched(false);
    setNote(''); setNoteSaved(''); setDetailFailed(false);
  };
  // Leaving an order with a note that was typed and not saved asks first (page-guide QA,
  // 2026-12-28 EST): "← All" and Home used to throw the text away without a word.
  const noteDirty = !!detail && note !== noteSaved;
  const leave = (then) => {
    if (noteDirty && !window.confirm('The note to the supplier is not saved yet. Leave this order and lose what you typed?')) return;
    setError(''); setCopied(false); then();
  };
  const backToList = () => leave(() => { setOpenId(null); setDetail(null); setDetailFailed(false); });

  // Fetch whenever a PO is open but its detail isn't loaded. Driven off `openId` rather
  // than the click, because ?po= can arrive from the URL — a refresh, a Back, or the
  // "Review & copy the report" deep link on the batch-saved alert. Fetching only in the
  // click handler left every one of those stuck on "Loading…" forever.
  useEffect(() => {
    if (openId && !detail) loadDetail(openId);
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every resolution write returns the fresh row, so the checklist updates without a
  // refetch — but the thread and the PO's own status can both move too (logging
  // replacement tracking reopens the order), so pull the detail again after.
  const doStep = async (payload) => {
    setBusy(true); setError('');
    try {
      await api.poResolutionStep({ poId: openId, ...payload });
      const r = await api.poReconciliation(openId);
      setDetail((d) => ({
        ...d, po: r.po, rows: r.rows, summary: r.summary,
        intakeDone: r.intake_done, awaitingBoxes: r.awaiting_boxes,
        resolution: r.resolution, steps: r.steps, comments: r.comments || [],
        receivedBoxes: r.received_boxes || d.receivedBoxes,
        boxDiffs: r.box_diffs || d.boxDiffs,
        removedBoxes: r.removed_boxes || d.removedBoxes,
      }));
      loadList();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };

  const doComment = async (body) => {
    setBusy(true); setError('');
    try {
      const r = await api.poComment(openId, body);
      setDetail((d) => ({ ...d, comments: [...(d.comments || []), r.comment] }));
      loadList();
      return true;
    } catch (e) { if (e.unauthorized) { onSignOut(); return false; } setError(e.message); return false; }   // false = the text stays in the box
    finally { setBusy(false); }
  };

  const writeNote = async (text) => {
    setNoteBusy(true); setError('');
    try {
      const r = await api.poSaveNote(openId, text);
      setNoteSaved(r.reconcile_note || '');
      setNote(r.reconcile_note || '');
      setDetail((d) => ({ ...d, po: { ...d.po,
        reconcile_note: r.reconcile_note, reconcile_note_by: r.reconcile_note_by,
        reconcile_note_at: r.reconcile_note_at } }));
      loadList(); // keep the list card's preview in step
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setNoteBusy(false); }
  };
  const saveNote = () => writeNote(note);

  // Most of what you'd tell the supplier is something you already typed internally, so
  // one tap promotes a comment into the note rather than making you retype it. There's
  // only ever ONE supplier-facing note, so replacing an existing one is confirmed first.
  const sendToSupplier = async (body) => {
    if (noteSaved.trim() && noteSaved.trim() !== body.trim()
      && !window.confirm('Replace the note the supplier currently sees with this line?')) return;
    await writeNote(body);
  };

  const doReconcile = async () => {
    if (!window.confirm('Reconcile & close this PO? This freezes the current received-vs-expected snapshot.')) return;
    setBusy(true); setError('');
    try {
      const r = await api.poReconcile(openId);
      setDetail((d) => ({ ...d, po: r.po, rows: r.rows, summary: r.summary, receivedBoxes: r.received_boxes || d.receivedBoxes, boxDiffs: r.box_diffs || d.boxDiffs }));
      loadList();
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };

  const doArchive = async () => {
    if (!window.confirm('Archive this PO? It moves to the Archived tab — you can bring it back from there.')) return;
    setBusy(true); setError('');
    try {
      await api.poClose(openId);
      setOpenId(null); setDetail(null); loadList();
      if (archivedPos != null) loadArchived(); // keep the other tab honest if it's been opened
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };

  const copyReport = async () => {
    const ok = await copyToClipboard(buildReport(detail.po, detail.rows, detail.summary, noteSaved));
    if (ok) { setError(''); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    // A copy the browser refused used to do nothing at all: the person then pasted an older text.
    else setError('The report was not copied. This browser did not allow it. Press “Copy report” again.');
  };

  // ---- List ----
  if (!openId) {
    const all = archived ? archivedPos : pos;
    const ofSupplier = (p) => !supplier || supKey(p.supplier_name) === supKey(supplier);
    // Reconciled = frozen by "Reconcile & close" (archived ones were too); everything
    // else on the Active tab is still to be reconciled.
    const isDone = (p) => p.status === 'reconciled' || p.status === 'closed';
    const list = all == null ? null : all.filter((p) => poMatchesSearch(p, q) && ofSupplier(p)
      && (!rstate || (rstate === 'done' ? isDone(p) : !isDone(p))));
    const mine = supplier ? (pos || []).filter(ofSupplier) : [];
    const tally = supplier && pos ? {
      done: mine.filter(isDone).length,
      open: mine.filter((p) => !isDone(p)).length,
      archived: archivedPos == null ? null : archivedPos.filter(ofSupplier).length,
      notReceived: allPos == null ? null
        : allPos.filter((p) => ofSupplier(p) && !['receiving', 'reconciled', 'closed'].includes(p.status)).length,
    } : null;
    const card = (p) => {
      const chip = poChip(p.status, p.rc);
      // "3 of 0 units received" is nonsense on a blind receipt — nothing was ever
      // declared to count against.
      const units = !p.rc || p.rc.expected_units == null
        ? `${p.unit_count} expected unit${p.unit_count === 1 ? '' : 's'}`
        : p.rc.no_manifest
          ? `${p.rc.received_units} unit${p.rc.received_units === 1 ? '' : 's'} received · no manifest`
          : `${p.rc.received_units} of ${p.rc.expected_units} unit${p.rc.expected_units === 1 ? '' : 's'} received`;
      return (
        <div className="po-card-wrap" key={p.id}>
          <button className="po-card" onClick={() => open(p.id)}>
            <div className="po-card-top">
              <span className="po-code">{p.po_code}</span>
              <span className={`po-chip ${chip.cls}`}>{chip.label}</span>
              <SizeBadge rc={p.rc} />
              <PoKindChip po={p} />
            </div>
            <div className="po-card-meta">
              <span>{p.supplier_name}</span>
              {tagOf(p) && <span>{tagOf(p)}</span>}
              <span>{units}</span>
            </div>
            <PoSearchPreview po={p} query={q} />
            {(p.resolution_state === 'open' || p.comment_count > 0) && (
              <div className="rcn-card-foot">
                {p.resolution_state === 'open' && <span className="po-flag warn">Resolution open</span>}
                {p.resolution_state === 'settled' && <span className="po-flag ok">Resolved</span>}
                {p.comment_count > 0 && (
                  <span className="muted xs">{p.comment_count} note{p.comment_count === 1 ? '' : 's'}</span>
                )}
              </div>
            )}
            {p.reconcile_note && (
              <div className="rcn-note-peek">
                <Icon name="reconcile" /> {p.reconcile_note}
              </div>
            )}
          </button>
          {/* Outside the card button — nesting a button inside a button is invalid and
              swallows the click on mobile. */}
          {archived && (
            <button className="btn ghost sm rcn-unarchive" disabled={busy}
              onClick={() => doUnarchive(p.id, p.po_code)}>
              Bring back
            </button>
          )}
        </div>
      );
    };

    return (
      <div className="app">
        <TopBar title="PO Reconciliation" onHome={onHome} onSignOut={onSignOut} />
        <div className="wrap-narrow">
          {error && <div className="po-err" data-testid="rcn-error">{error}</div>}
          <div className="rcn-tabs">
            <button className={archived ? '' : 'on'} onClick={() => setTab('')}>Active</button>
            <button className={archived ? 'on' : ''} onClick={() => setTab('archived')}>Archived</button>
          </div>
          <div className="rcn-search">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Shoe, SKU, UPC, tracking number, PO code, or a state — “2 discrepancies”"
              aria-label="Search by shoe name, SKU, UPC, tracking number, PO code or state" />
            {q ? <button className="btn sm ghost" onClick={() => setQ('')}>Clear</button> : null}
            {q && all ? <span className="muted sm">{list.length} of {all.length}</span> : null}
          </div>
          <div className="rcn-filters">
            <label><span className="muted xs">Supplier</span>
              <select value={supplier} onChange={(e) => setSupplier(e.target.value)} aria-label="Supplier">
                <option value="">All suppliers</option>
                {supplierNames.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label><span className="muted xs">Reconciled?</span>
              <select value={rstate} onChange={(e) => setRstate(e.target.value)} aria-label="Reconciled or not">
                <option value="">All</option>
                <option value="open">Not reconciled yet</option>
                <option value="done">Reconciled</option>
              </select>
            </label>
            {(supplier || rstate) && (
              <button className="btn sm ghost" onClick={() => { setSupplier(''); setRstate(''); }}>Clear</button>
            )}
          </div>
          {tally && (
            <div className="rcn-tally" data-testid="rcn-tally">
              <b>{supplier}</b>: {tally.open + tally.done} active PO{tally.open + tally.done === 1 ? '' : 's'}
              {' — '}<span className="rcn-tally-open">{tally.open} not reconciled</span>
              {' · '}<span className="rcn-tally-done">{tally.done} reconciled</span>
              {tally.archived != null && <> · {tally.archived} archived{tally.archived > 0 && !archived
                ? <> (<button type="button" className="linklike" onClick={() => setTab('archived')}>see them</button>)</> : null}</>}
              {tally.notReceived ? <> · {tally.notReceived} not received yet (on Purchase Orders)</> : null}
            </div>
          )}
          {list == null ? ((archived ? listFailed.archived : listFailed.active) ? (
            <div className="card empty-state" data-testid="rcn-list-failed">
              The list was not loaded.{' '}
              <button className="btn sm ghost" onClick={retryList}>↻ Try again</button>
            </div>
          ) : <p className="muted" data-testid="rcn-loading">Loading…</p>)
            : list.length === 0 ? (
              <div className="card empty-state" data-testid="rcn-empty">
                {!q && (supplier || rstate) ? (
                  <>No {archived ? 'archived ' : ''}{rstate === 'done' ? 'reconciled ' : rstate === 'open' ? 'unreconciled ' : ''}order{supplier ? <> from <b>{supplier}</b></> : null} here.
                    {' '}<button className="btn sm ghost" onClick={() => { setSupplier(''); setRstate(''); }}>Clear the filter</button></>
                ) : q ? (
                  <>No {archived ? 'archived ' : ''}order matches <b>{q}</b> — not a shoe, style code, UPC, tracking number, PO code or state. The words of a shoe have to land on the same line, so try fewer.
                    {!archived && ' It may be under Archived.'}
                    {' '}<button className="btn sm ghost" onClick={() => setQ('')}>Clear search</button></>
                ) : archived
                  ? 'Nothing archived yet. Archiving a reconciled order moves it here — and you can bring it back.'
                  : 'No received purchase orders yet. Reconciliation shows up here once a PO has been received against.'}
              </div>
            ) : (
              <div className="po-list">{list.map(card)}</div>
            )}
          {/* po/archived returns the newest 100 only: say so, or an older order reads as "not archived". */}
          {archived && (archivedPos || []).length >= 100 && (
            <p className="muted xs" data-testid="rcn-capped">Only the 100 archived orders that were reconciled last are listed here. An older archived order is not on this list, and the search and the supplier’s count do not include it.</p>
          )}
        </div>
        {/* The "?" guide (docs/context/page-guide.md). */}
        <PageGuide name="PO Reconciliation" help={RECONCILIATION_HELP} tour={reconciliationTour} fallback="list"
          helpKey={reconciliationHelpKey({ view: 'list', loaded: list != null, listFailed: archived ? listFailed.archived : listFailed.active,
            error: !!error, archived, q: !!q, supplier: !!supplier, rstate: !!rstate, rows: list ? list.length : 0,
            capped: archived && (archivedPos || []).length >= 100,
            toDo: !archived && (list || []).some((p) => p.status === 'receiving') })} />
      </div>
    );
  }

  // ---- Detail ----
  const po = detail?.po; const s = detail?.summary;
  // Received blind: nothing was declared, so nothing is a "discrepancy" — every line is
  // just a receipt and the problems/matched split doesn't apply.
  const blind = !!s?.no_manifest;
  // Anything started on the checklist means someone is actively working this order — the
  // moment where "has the supplier actually been told?" is worth asking.
  const resolutionStarted = !!detail?.resolution?.state && detail.resolution.state !== 'none';
  const headChip = poChip(po?.status, s && {
    ...s, intake_done: detail?.intakeDone, awaiting_boxes: detail?.awaitingBoxes,
  });
  // Group BEFORE the problem/matched split, so a SKU that's short in one size and fine
  // in another lands in the problem section once (with every size chip) instead of
  // being torn in half across the two sections.
  const allRows = bySku ? groupBySku(detail?.rows || []) : (detail?.rows || []);
  const problems = blind ? [] : allRows.filter((r) => r.flag !== 'match' && r.flag !== 'size_diff');
  // Not a problem and not a plain match: the manifest named another size of the same shoe.
  const sizeRows = blind ? [] : allRows.filter((r) => r.flag === 'size_diff');
  const matched = blind ? allRows : allRows.filter((r) => r.flag === 'match');

  // One line: flat (per size) or grouped (per SKU, sizes as chips).
  const renderRow = (r, key) => (
    <div className={`rcn-row ${r.flag}`} key={key}>
      <div className="rcn-main">
        <div className="rcn-id">
          <b>{r.sku || '—'}</b>
          {!bySku && <span className="rcn-size">size {r.size}</span>}
        </div>
        {r.name && r.name !== r.sku && <div className="rcn-name">{r.name}</div>}
        {bySku && (
          <div className="rcn-chips">
            {r.sizes.map((z, i) => (
              <span className={`rcn-chip ${z.flag}`} key={i}>
                {z.size}<i>{blind ? z.received : `${z.received}/${z.expected}`}</i>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="rcn-right">
        <div className="rcn-qty"><b>{r.received}</b>{!blind && <span>/{r.expected}</span>}</div>
        <div className="rcn-status">
          {blind ? <span className="po-flag">Received</span>
            : r.flag === 'match' ? <span className="rcn-tick" title="Match">✓</span>
            : <span className={`po-flag ${FLAG[r.flag]?.cls || ''}`}>{bySku ? FLAG[r.flag]?.label : flagText(r)}</span>}
        </div>
      </div>
    </div>
  );

  const renderRows = (list) => list.map((r, i) => renderRow(r, `${r.sku || '—'}-${r.size ?? 'g'}-${i}`));

  return (
    <div className="app">
      <TopBar title={po ? po.po_code : 'Reconciliation'} onHome={() => leave(onHome)} onSignOut={onSignOut}
        right={<button className="btn ghost sm" onClick={backToList}>← All</button>} />
      <div className="wrap-narrow">
        {error && <div className="po-err" data-testid="rcn-error">{error}</div>}
        {!po ? (detailFailed ? (
          <div className="card empty-state" data-testid="rcn-one-failed">
            This order was not loaded.{' '}
            <button className="btn sm ghost" onClick={() => { setError(''); loadDetail(openId); }}>↻ Try again</button>{' '}
            <button className="btn sm ghost" onClick={backToList}>← All orders</button>
          </div>
        ) : <p className="muted" data-testid="rcn-loading">Loading…</p>) : (
          <>
            <div className="card" data-guide="rcn-head">
              <div className="po-card-top">
                <h3 className="rows-title">{po.po_code}{tagOf(po) ? ` · ${tagOf(po)}` : ''}</h3>
                <span className={`po-chip ${headChip.cls}`}>{headChip.label}</span>
                <SizeBadge rc={s} />
                <PoKindChip po={po} />
              </div>
              {/* "received 5 of 0 expected" is nonsense on a blind receipt (the list card already says it this way). */}
              {blind
                ? <p className="muted sm">{po.supplier_name} · received <b>{s.received_units}</b> {isBoxesOrder(po) ? 'box' : 'unit'}{s.received_units === 1 ? '' : (isBoxesOrder(po) ? 'es' : 's')} · no manifest</p>
                : <p className="muted sm">{po.supplier_name} · received <b>{s.received_units}</b> of <b>{s.expected_units}</b> expected {isBoxesOrder(po) ? 'boxes' : 'units'}</p>}
              {/* Where the gap actually is, on an order that knew what it was owed before
                  a box was filled. Three different conversations: a pair still in the
                  buyer's hands, a pair on a truck, and a pair that did not turn up. */}
              {hasOrderedList(po) && s.expected_units !== s.received_units && (
                <p className="muted sm rcn-ordered">
                  Ordered <b>{s.expected_units}</b> · packed <b>{s.packed_units}</b> · shipped <b>{s.shipped_units}</b> · received <b>{s.received_units}</b>
                  {s.never_packed_units > 0 && (s.still_filling
                    ? <> — <b>{s.never_packed_units}</b> not packed yet</>
                    : <> — <b className="rcn-unpacked">{s.never_packed_units} never packed</b>, and every label has gone</>)}
                </p>
              )}

              {blind ? (
                <p className="rcn-no-manifest sm">
                  <b>No manifest provided.</b> The supplier didn’t scan out and no one entered a manifest on their behalf, so every received unit is logged but nothing is flagged as a discrepancy. The items below are what the warehouse actually received.
                </p>
              ) : (
                <div className="rcn-summary">
                  {s.clean && !s.size_diff_units ? <span className="po-flag ok">All {s.match} lines matched ✓</span> : null}
                  {s.clean && s.size_diff_units ? <span className="po-flag ok">Count matches ✓</span> : null}
                  {s.size_diff_units ? <span className="po-flag size-diff" title="The right shoe in a different size than the manifest listed. Not a discrepancy.">{s.size_diff_units} in a different size</span> : null}
                  {!s.clean && s.match ? <span className="po-flag ok">{s.match} match</span> : null}
                  {s.shortage ? <span className="po-flag bad">{s.shortage} short</span> : null}
                  {s.overage ? <span className="po-flag warn">{s.overage} over</span> : null}
                  {s.wrong_size ? <span className="po-flag warn">{s.wrong_size} wrong size</span> : null}
                  {s.wrong_sku ? <span className="po-flag bad">{s.wrong_sku} not on PO</span> : null}
                  {s.unpacked_units ? <span className="po-flag bad">{s.unpacked_units} never sent</span> : null}
                  {/* Deliberately last and deliberately not a discrepancy colour. */}
                  {s.awaiting_units ? <span className="po-flag">{s.awaiting_units} still to come</span> : null}
                </div>
              )}
              {expectsAtOrderLevel(po) && !s.no_manifest && (
                <p className="muted xs" style={{ marginTop: '8px' }}>
                  {hasOrderedList(po)
                    ? 'Matched against the receipt — what this order was bought for. The per-box lists say which carton each pair is in.'
                    : 'Whole-order manifest — matched on order totals, no per-box breakdown.'}
                </p>
              )}
              {/* What the supplier said was in the boxes, as a printable packing slip —
                  the paper you stand next to the pallet with when a count is disputed.
                  Hidden on a blind receipt: there is no manifest to print, and an empty
                  slip would read as "the supplier declared nothing" rather than "nobody
                  ever entered one". */}
              {!blind && (
                <ManifestPrint poId={openId} poCode={po.po_code}
                  received={detail.receivedBoxes} compare={{ rows: detail.rows }}
                  boxDiffs={detail.boxDiffs} onSignOut={onSignOut} />
              )}
              {/* On a blind receipt there's no manifest to print, but "what we received"
                  is exactly what's worth sending — it's the only record of the shipment. */}
              {blind && detail.receivedBoxes?.length > 0 && (
                <ManifestPrint poId={openId} poCode={po.po_code} label="Our count:"
                  received={detail.receivedBoxes} compare={{ rows: detail.rows }} onSignOut={onSignOut} />
              )}
            </div>

            {/* WHERE the differences are, box by box. The table above says "one Dunk is
                missing"; this says "box 11" — the difference between a message to the
                supplier and someone walking to a shelf. Only on a per-box manifest: a
                whole-order list has no per-box expectation to compare against.

                A label that hasn't been received yet is NOT listed as a pile of missing
                pairs — it's simply still outstanding, and reading it as a shortage is how
                a half-delivered order gets chased as a loss. */}
            {!blind && detail.boxDiffs?.length > 0 && (() => {
              const received = detail.boxDiffs.filter((b) => b.received);
              const pending = detail.boxDiffs.filter((b) => !b.received);
              const pendingHere = pending.filter((b) => b.label_status === 'delivered');
              const pendingOut = pending.filter((b) => b.label_status !== 'delivered');
              const dirty = received.filter((b) => b.diffs.length);
              const clean = received.filter((b) => !b.diffs.length);
              if (!received.length) return null;
              // Real differences first; a box whose every difference is a pair that sits
              // in another box is folded away under one line.
              const realBoxes = dirty.filter((b) => b.diffs.some((d) => d.qty > (d.moved || 0) + (d.resized || 0)));
              const movedOnly = dirty.filter((b) => !b.diffs.some((d) => d.qty > (d.moved || 0) + (d.resized || 0)));
              const resizedPairs = dirty.reduce((n, b) => n + b.diffs.reduce((a, d) => a + (d.kind === 'missing' ? (d.resized || 0) : 0), 0), 0);
              const movedPairs = dirty.reduce((n, b) => n + b.diffs.reduce((a, d) => a + (d.kind === 'missing' ? (d.moved || 0) : 0), 0), 0);
              const boxCard = (b) => (
                <div className="rcn-bd-box" key={b.box_number}>
                  <div className="rcn-bd-head">
                    <b>Box {b.box_number}</b>
                    <span className="muted sm">declared {b.expected_units} · counted {b.received_units}</span>
                  </div>
                  {b.diffs.flatMap((d, i) => {
                    const moved = d.moved || 0; const resized = d.resized || 0; const real = d.qty - moved - resized;
                    const where = (d.other_boxes || []).join(', ');
                    const out = [];
                    if (real > 0) out.push(
                      <div className={`rcn-bd-line ${d.kind}`} key={`${d.sku}-${d.size}-${i}`}>
                        <span className={`po-flag ${d.kind === 'missing' ? 'bad' : 'warn'}`}>{d.kind === 'missing' ? `−${real}` : `+${real}`}</span>
                        <span className="rcn-bd-name">{d.name || d.sku}</span>
                        <span className="muted xs">{d.sku} · size {d.size}</span>
                      </div>);
                    if (moved > 0) out.push(
                      <div className="rcn-bd-line moved" key={`${d.sku}-${d.size}-${i}-m`}>
                        <span className="po-flag">{moved}</span>
                        <span className="rcn-bd-name">{d.name || d.sku}</span>
                        <span className="muted xs">{d.sku} · size {d.size}</span>
                        <span className="rcn-bd-where xs">{d.kind === 'missing'
                          ? `listed here, came in box ${where}`
                          : `came in this box, listed for box ${where}`}</span>
                      </div>);
                    if (resized > 0) out.push(
                      <div className="rcn-bd-line moved" key={`${d.sku}-${d.size}-${i}-z`}>
                        <span className="po-flag">{resized}</span>
                        <span className="rcn-bd-name">{d.name || d.sku}</span>
                        <span className="muted xs">{d.sku} · size {d.size}</span>
                        <span className="rcn-bd-where xs">{d.kind === 'missing'
                          ? `listed as size ${d.size}, came as size ${(d.other_sizes || []).join(' / ')}`
                          : `came in this size, listed as size ${(d.other_sizes || []).join(' / ')}`}</span>
                      </div>);
                    return out;
                  })}
                </div>
              );
              return (
                <div className="card rcn-boxdiff">
                  <h3 className="rows-title">
                    By box{' '}
                    <span className="muted">({clean.length} of {received.length} match exactly)</span>
                  </h3>
                  {/* T-1286 — a slip that is wrong box by box. A pair listed for box 3 that
                      came out of box 7 is in a DIFFERENT BOX, not missing: it used to read as
                      −1 under one box and +1 under another, two findings for nothing wrong.
                      Those are said once, plainly, and kept apart from real differences. */}
                  {movedPairs > 0 && (
                    <p className={`rcn-bd-moved-note sm ${realBoxes.length ? '' : 'ok'}`}>
                      <b>{movedPairs} pair{movedPairs === 1 ? '' : 's'} came in a different box than the supplier listed</b> — not missing, not extra.
                      {realBoxes.length ? ' Only the boxes below have a real difference.' : ' Nothing is short or over once the boxes are added together.'}
                    </p>
                  )}
                  {resizedPairs > 0 && (
                    <p className={`rcn-bd-moved-note sm ${realBoxes.length ? '' : 'ok'}`}>
                      <b>{resizedPairs} pair{resizedPairs === 1 ? '' : 's'} came in a different size than the supplier listed</b> — the same shoe, not missing, not extra.
                    </p>
                  )}
                  {!dirty.length ? (
                    <p className="muted sm">Every box we opened holds exactly what its label declared.</p>
                  ) : realBoxes.map((b) => boxCard(b))}
                  {movedOnly.length > 0 && (
                    <details className="rcn-bd-moved">
                      <summary>Different box or size, nothing missing: box {movedOnly.map((b) => b.box_number).join(', ')}</summary>
                      {movedOnly.map((b) => boxCard(b))}
                    </details>
                  )}
                  {clean.length > 0 && dirty.length > 0 && (
                    <p className="muted xs rcn-bd-clean">Matching exactly: box {clean.map((b) => b.box_number).join(', ')}.</p>
                  )}
                  {/* "Still to arrive" was said of every unreceived label — including one UPS
                      delivered days ago, which sent people waiting for a box that was on the
                      floor (PO-100107 box 6). Delivered-but-not-received is its own line: the
                      box is here, or it was scanned in without this order picked. */}
                  {pendingHere.length > 0 && (
                    <p className="muted xs">
                      Delivered by the carrier, not received against this order yet: {pendingHere.map((b, i) => (
                        <React.Fragment key={b.box_number}>{i ? ', ' : ''}box {b.box_number}{b.tracking_number ? <> (<TrackingLink number={b.tracking_number} />)</> : null}</React.Fragment>
                      ))} — not counted as short. Find the box, or if it was already scanned in, link that shipment to this order (Purchase Orders → Link a received shipment).
                    </p>
                  )}
                  {pendingOut.length > 0 && (
                    <p className="muted xs">Still to arrive: box {pendingOut.map((b) => b.box_number).join(', ')} — not counted as short.</p>
                  )}
                  {/* A gap in the box numbers (13, 15 …) reads as a lost box. Say which
                      label was taken off the order, by whom and when, from its own note. */}
                  {detail.removedBoxes?.length > 0 && (
                    <div className="rcn-bd-removed">
                      {detail.removedBoxes.map((r, i) => (
                        <p className="muted xs" key={`${r.box_number}-${i}`}>
                          <b>Box {r.box_number}</b>
                          {r.tracking ? <> ({r.tracking})</> : null}
                          {r.kind === 'moved'
                            ? <> moved to {r.to_po} (box {r.to_box})</>
                            : <> removed from the order{r.lines ? `, with its ${r.lines} declared line${r.lines === 1 ? '' : 's'}` : ''}</>}
                          {r.by ? <> by {r.by}{r.by_role === 'supplier' ? ' (supplier)' : ''}</> : null}
                          {r.at ? <> · {PH_DATETIME.format(new Date(r.at))} EST</> : null}
                          {r.kind === 'removed' ? ' — not counted as short.' : '.'}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* OUR count, box by box — the evidence in a shortage conversation. The
                supplier's manifest says what they claim they sent; this says what came
                out of each box we opened, with that box's tracking number on it. */}
            {detail.receivedBoxes?.length > 0 && (
              <div className="card rcn-received">
                <div className="step-head">
                  <h3 className="rows-title">
                    What we received, box by box{' '}
                    <span className="muted">
                      ({detail.receivedBoxes.reduce((n, b) => n + b.units, 0)} unit
                      {detail.receivedBoxes.reduce((n, b) => n + b.units, 0) === 1 ? '' : 's'})
                    </span>
                  </h3>
                </div>
                {detail.receivedBoxes.map((b, i) => (
                  <div className="rcn-rbox" key={b.id ?? `loose-${i}`}>
                    <div className="rcn-rbox-head">
                      <b>{b.box_number ? `Box ${b.box_number}` : 'Not recorded against a box'}</b>
                      {b.tracking_number && <span className="muted sm"> · <TrackingLink number={b.tracking_number} /></span>}
                      {/* The number came off the LABEL (its tracking number), not off what
                          was typed while unpacking. Say so where the two disagree, so this
                          sheet can't be read as us quietly renumbering the supplier's box. */}
                      {b.recorded_box_number != null && (
                        <span className="muted xs rcn-rbox-renamed">
                          {' '}· matched to this label by tracking; recorded while unpacking as box {b.recorded_box_number}
                        </span>
                      )}
                      <span className="rcn-rbox-units">{b.units} unit{b.units === 1 ? '' : 's'}</span>
                    </div>
                    {b.items.length === 0 ? (
                      <p className="muted xs">Opened, nothing in it.</p>
                    ) : (
                      <ul className="rcn-rbox-list">
                        {b.items.map((it) => (
                          <li key={`${it.sku}|${it.size}`}>
                            <span className="rcn-rbox-name">{it.name || it.sku}</span>
                            <span className="muted xs">{it.sku} · size {it.size}</span>
                            <span className="rcn-rbox-qty">×{it.qty}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="card" data-guide="rcn-lines">
              <div className="rcn-toolbar">
                <span className="rcn-head-lbl">SKU / size</span>
                <div className="rcn-seg">
                  <button className={bySku ? '' : 'on'} onClick={() => setBySku(false)}>By size</button>
                  <button className={bySku ? 'on' : ''} onClick={() => setBySku(true)}>By SKU</button>
                </div>
                <span className="rcn-head-qty">{blind ? 'Counted' : 'Got / exp'}</span>
              </div>

              <div className="rcn-table">
                {problems.length > 0 && renderRows(problems)}

                {/* T-1286: the supplier wrote the wrong size on the manifest. Same shoe, the
                    count is whole — said plainly, between the problems and the matches. */}
                {sizeRows.length > 0 && (
                  <>
                    <p className="rcn-size-note sm">
                      <b>Size differs from the manifest — same shoe{problems.length ? '' : ', nothing missing'}.</b>{' '}
                      {s.size_diff_units} pair{s.size_diff_units === 1 ? '' : 's'} came in a different size than the supplier listed. {problems.length ? 'These pairs are not counted as short or extra; only the lines above are.' : (po.status === 'receiving'
                        ? 'The count is reconciled; the sizes are under review. Check them, then close the order.'
                        : 'Not a discrepancy — the order was closed with these sizes on record.')}
                    </p>
                    {renderRows(sizeRows)}
                  </>
                )}

                {/* Matched lines are the boring majority — folded away so the eye lands on
                    the discrepancies (or, on a clean PO, on nothing at all). A blind receipt
                    has no matched/problem split, so its lines are simply always shown. */}
                {matched.length > 0 && !blind && (
                  <button className="rcn-fold" onClick={() => setShowMatched((v) => !v)}>
                    <span>{matched.length} {bySku ? 'SKU' : 'line'}{matched.length === 1 ? '' : 's'} matched ✓</span>
                    <span className="rcn-fold-cta">{showMatched ? 'Hide ▴' : 'Show ▾'}</span>
                  </button>
                )}
                {matched.length > 0 && (blind || showMatched) && renderRows(matched)}
              </div>
            </div>

            {/* The "why" behind the numbers. Editable at any status — the resolution
                (credit agreed, missing pair found) usually lands days after the count,
                often once the PO is already reconciled or archived. The supplier sees
                this read-only in their portal, so it doubles as the message to them. */}
            <div className="card rcn-note">
              <div className="rcn-note-head">
                <h4 className="rows-title">Note to the supplier</h4>
                {po.reconcile_note_by && po.reconcile_note_at && (
                  <span className="muted xs">
                    {po.reconcile_note_by} · {estDate(po.reconcile_note_at)} EST
                  </span>
                )}
              </div>
              {/* Easy to work a whole resolution — ticking steps, writing internal notes —
                  and never tell the supplier anything, because the field they can actually
                  read is the one nobody types in. Say so while it's still relevant. */}
              {resolutionStarted && !noteSaved.trim() && (
                <p className="rcn-note-nudge">
                  The supplier hasn’t been told anything yet. Everything below is internal.
                </p>
              )}
              <textarea
                className="rcn-note-input"
                rows={3}
                maxLength={2000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What happened, and what was agreed? e.g. “Size 10.5 shipped separately, ETA Thursday — Andrew confirmed.” The supplier can see this."
              />
              <div className="rcn-note-foot">
                <span className="muted xs">Visible to the supplier · {2000 - note.length} left</span>
                <button className="btn ghost sm" data-testid="rcn-note-save" disabled={noteBusy || note === noteSaved} onClick={saveNote}>
                  {noteBusy ? 'Saving…' : note === noteSaved ? 'Saved ✓' : 'Save note'}
                </button>
              </div>
            </div>

            {/* Only for orders that actually went wrong — a clean PO has nothing to
                chase, and an empty checklist on every order is noise. Stays visible once
                started, even after the order is reconciled or archived: the money often
                lands weeks after the count did. */}
            {(!s.clean || detail.resolution?.state !== 'none') && (
              <div data-guide="rcn-resolution"><PoResolution
                resolution={detail.resolution}
                steps={detail.steps}
                comments={detail.comments}
                busy={busy || noteBusy}
                onStep={doStep}
                onComment={doComment}
                onSendToSupplier={sendToSupplier}
                supplierNote={noteSaved}
              /></div>
            )}

            {/* Admins have no PH app, so this is where their Telegram link lands. */}
            {showDropoff && <PoDropoffReceipts po={po} onSignOut={onSignOut} />}

            <div className="rcn-actions">
              <button className="btn ghost" onClick={copyReport}>{copied ? 'Copied ✓' : 'Copy report'}</button>
              {/* A store order is closed by its audit, never here: the server refuses the button, so it is
                  not offered (page-guide QA, 2026-12-28 EST). The line says where the audit is. */}
              {po.by_store && po.status === 'receiving' && (
                <p className="muted xs rcn-warn" data-testid="rcn-store-order">
                  This order was bought from several stores. It is not closed here: it is closed by its audit, with “Mark audited” on the order’s page under Purchase Orders.
                </p>
              )}
              {canReconcile && !po.by_store && po.status === 'receiving' && (
                <button className="btn primary" disabled={busy} onClick={doReconcile}>
                  {busy ? 'Closing…' : sizeOnly(s) ? 'Sizes reviewed · close' : s?.clean && !blind ? 'Confirm & close' : 'Reconcile & close'}
                </button>
              )}
              {/* Closing mid-intake freezes a snapshot that's missing whatever hasn't
                  arrived yet — worth saying out loud, not blocking. */}
              {canReconcile && !po.by_store && po.status === 'receiving' && (detail?.intakeDone === false || detail?.awaitingBoxes) && (
                <p className="muted xs rcn-warn">
                  {detail.intakeDone === false
                    ? 'The receiving batch is still open — more units may still be scanned in.'
                    : 'A label hasn’t left the supplier yet — more units are still due.'}
                  {' '}Closing now freezes the count as it stands.
                </p>
              )}
              {po.status === 'reconciled' && po.reconciled_at && (
                <span className="muted sm"><Icon name="reconcile" /> Reconciled {estDate(po.reconciled_at)} EST</span>
              )}
              {canReconcile && po.status === 'reconciled' && (
                <button className="btn ghost" disabled={busy} onClick={doArchive}>Archive</button>
              )}
              {canReconcile && po.status === 'closed' && (
                <button className="btn ghost" disabled={busy}
                  onClick={() => doUnarchive(po.id, po.po_code).then((done) => { if (done) { setOpenId(null); setDetail(null); } })}>
                  Bring back from archive
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {/* The "?" guide (docs/context/page-guide.md). The page's questions are browser dialogs, so there is no closeSignal. */}
      <PageGuide name="PO Reconciliation" help={RECONCILIATION_HELP} tour={reconciliationTour} fallback="one"
        helpKey={reconciliationHelpKey({ view: 'one', loaded: !!po, loadFailed: detailFailed, error: !!error, noteDirty,
          status: po?.status, byStore: !!po?.by_store, blind, intakeDone: detail?.intakeDone !== false, awaitingBoxes: !!detail?.awaitingBoxes,
          clean: !!s?.clean, sizeOnly: sizeOnly(s), resolution: detail?.resolution?.state || 'none', noteSaved: !!noteSaved.trim() })} />
    </div>
  );
}
