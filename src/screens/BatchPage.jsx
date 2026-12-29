// Batch Page (V6 Feature 7) — a navigator/manager for multi-box receiving
// batches. Lists OPEN (resumable) batches and recent/closed ones; open a batch
// to see its boxes + progress and manage it: add a box (→ scan items into it via
// the Receiving box-mode), or finish / reopen. The Receiving page remains the
// main place to START a batch (expected boxes + tag live there).
import { finishPendingQuestion } from '../lib/batchFinish.js';
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { TopBar, StatusPill, Modal, Pager, FormModal } from '../components/common.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { PreSellChip } from '../components/PreSellChip.jsx';
import { SizeEditModal } from '../components/SizeEdit.jsx';
import { DeliveryStatusLine } from '../components/DeliveryStatus.jsx';
import { BatchLinkPoModal } from '../components/PoLinkBatch.jsx';
import { BatchLinkOnlineModal } from '../components/OnlineOrderLinkBatch.jsx';
import { batchMatchesSearch } from '../lib/postatus.js';
import { estTime, estDate } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { batchesHelpFor, batchesFallback, batchesHelpKey, batchesTourFor } from '../lib/help/batches.js';
import { issueTypeLabel } from '../lib/constants.js';
import { inboundSiteLabel } from '../lib/inboundSites.js';
import { useQueryParam } from '../lib/urlstate.js';
import { useLive, useInboundSites } from '../hooks.js';
import { ReceivingEvidence } from '../components/ReceivingEvidence.jsx';
import { AuditTake } from '../components/AuditTake.jsx';
import { evidenceCount } from '../lib/receivingEvidence.js';
import { useCriteria } from '../lib/useCriteria.js';
import { batchPayoutSummary } from '../lib/payout.js';
import { BatchPayoutCard, PayoutChip, BatchTodayBlock, useBatchToday } from '../components/PayoutAtReceiving.jsx';

// The EST day of a value. A DATE column arrives as 'YYYY-MM-DD' and is that day already; a
// timestamp must be turned into the EST day (cutting its first 10 characters gives the UTC day).
const shortDate = (s) => {
  const v = String(s || '');
  if (!v) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  try { return estDate(v); } catch { return ''; }   // a value that is not a date shows nothing, never a crash
};

// Everything a batch carries a tracking number in, as one list — the batch's own number
// (single-box shipments, or whatever was typed at intake) plus one per box.
const allTracking = (b) => [b?.tracking_number, ...(b?.box_tracking_numbers || [])].filter(Boolean);

// `readOnly` is the PH team's view of this page (2026-08-27). They look a parcel up to
// see which batch it became and what was in it; adding boxes, finishing, reopening and
// renumbering are warehouse work — and warehouse-only server-side, so those buttons
// would 403 anyway. Hiding them is honesty, not decoration. The one exception is
// `canAudit`: PH does the no-manifest audits, so "Mark audited" stays on for them.
// How many open batches to show at once. The recent list and the search are paged by the
// SERVER (`pageSize` comes back with them); the open list arrives whole, so it's paged
// here — same size, so "page 2" means the same number of rows in both cards.
const OPEN_PAGE = 25;
// Only used before the first response lands — the server sends the real page size with
// the rows, and it is the one that decides what a page is.
const PAGE_FALLBACK = 25;

// Received without a manifest: audit pending, or signed off by somebody. Nothing for a
// batch that came with one, or was never asked (rescale, in-store, pre-feature rows).
function AuditChip({ b }) {
  if (b?.manifest_received !== false) return null;
  return b.audited_at
    ? <span className="audit-chip done" title={`Audited by ${b.audited_by || 'somebody'}`}>No manifest · audited</span>
    : <span className="audit-chip" title="Received without a manifest — somebody has to confirm everything expected arrived">No manifest · audit pending</span>;
}

// `canLinkPo`: linking a shipment to its order is open to PH as well as the warehouse
// (po/link-batch allows both), so it is NOT tied to `readOnly`.
const NO_ITEMS = [];
export function BatchPage({ initialBatchId = null, onAddBox, onOpenItem, onOpenPo = null, onHome, onSignOut, readOnly = false, canAudit = !readOnly, canLinkPo = true, onlineOrderHref = (id) => `/online-orders?o=${id}` }) {
  useInboundSites();   // the saved location names; re-renders when they load, so "Inbounded from" is never a bare key
  // The "?" guide gets the texts of ONE reader (page-guide.md): "Every situation" lists every key it is given.
  const guideReader = { readOnly, canAudit };
  const [criteria, , , criteriaReady] = useCriteria({ onSignOut });
  const [open, setOpen] = useState(null);     // open batches
  const [recent, setRecent] = useState(null); // { batches, total, page, pageSize }
  // WHICH BATCH IS OPEN LIVES IN THE URL (?b=), and opening one PUSHES a history entry.
  // That is what makes the device/browser Back button close the batch and return to the
  // list — with the search still in it — instead of walking out to the home page. The
  // same reason the search itself is in ?q=: the page's state is the URL, so Back,
  // Forward, refresh and a pasted link all agree about what you are looking at.
  const [selIdRaw, setSelIdRaw] = useQueryParam('b');
  const selId = selIdRaw ? Number(selIdRaw) : null;
  // Set when WE pushed the detail entry, so the in-page "← Batches" can undo that push
  // (history.back()) rather than replacing it — replacing leaves a dead entry behind,
  // and the next Back press then looks like it did nothing.
  const pushedDetail = useRef(false);
  const openBatch = (id) => { pushedDetail.current = true; setSelIdRaw(String(id), { replace: false }); };
  const closeBatch = () => {
    if (pushedDetail.current) { pushedDetail.current = false; window.history.back(); return; }
    setSelIdRaw('');   // deep-linked straight to ?b= — there is no entry of ours to pop
  };
  const [detail, setDetail] = useState(null); // { batch, boxes, items }
  // Today's prices for the open batch's pairs — asked on a tap (inbound-payout.md "Then and now").
  const [todaySum, todayState, runToday] = useBatchToday(detail?.items || NO_ITEMS, criteria, onSignOut);
  const [openBox, setOpenBox] = useState(null); // box id whose items are expanded
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');     // the two lists could not be read
  const [detailError, setDetailError] = useState(''); // the batch in the address could not be read
  const [searchError, setSearchError] = useState(''); // the search could not be run
  const [reopenId, setReopenId] = useState(null);
  // The SUBMITTED box being reopened for more pairs — "I submitted box 3, then found
  // two more pairs in it". Confirmed, it goes straight into scanning that box.
  const [reopenBox, setReopenBox] = useState(null); // { box, err? }
  const [sizeEdit, setSizeEdit] = useState(null); // the pair whose size is being corrected
  const [expEdit, setExpEdit] = useState(null); // { value, err } while correcting the expected box count
  const [expNotice, setExpNotice] = useState('');
  const [sizeNotice, setSizeNotice] = useState('');
  // A notice about one batch must not follow the user to the next one.
  useEffect(() => { setExpNotice(''); setExpEdit(null); }, [selId]);
  const [deleting, setDeleting] = useState(false);   // the "Delete this batch" modal
  // The box whose number is being corrected, + the number typed for it.
  const [renumber, setRenumber] = useState(null); // { box, value }
  // The number on the parcel, kept in ?q= so "the batch this box belongs to" is a link
  // you can paste to whoever is asking.
  const [pageRaw, setPageRaw] = useQueryParam('p');
  const page = Math.max(1, Number(pageRaw) || 1);
  // Filters, in the URL like the search — a narrowed list is something you send someone.
  const [from, setFromRaw] = useQueryParam('from');
  const [to, setToRaw] = useQueryParam('to');
  const [supplier, setSupplierRaw] = useQueryParam('supplier');
  const [po, setPoRaw] = useQueryParam('po');
  // ?audit= — received without a manifest: pending (not signed off), audited, all; or `with` one.
  const [audit, setAuditRaw] = useQueryParam('audit');
  const [suppliers, setSuppliers] = useState([]);
  const [poCodes, setPoCodes] = useState([]);
  const [q, setQRaw] = useQueryParam('q');
  // Starting a search PUSHES one entry; refining it replaces. So Back from a set of
  // results returns to the unsearched list — one entry for "I started searching", not
  // one per keystroke.
  const setQ = (v) => { setQRaw(v, { replace: !!q.trim() }); if (page !== 1) setPageRaw(''); };
  // Any filter change goes back to page 1 — narrowing while on page 4 of a 2-page result
  // shows an empty list that looks like "nothing matches".
  const onPage1 = (set) => (v) => { set(v); if (page !== 1) setPageRaw(''); if (openPageRaw) setOpenPageRaw(''); };
  const setFrom = onPage1(setFromRaw); const setTo = onPage1(setToRaw);
  const setSupplier = onPage1(setSupplierRaw); const setPo = onPage1(setPoRaw);
  const setAudit = onPage1(setAuditRaw);
  const filtering = !!(from || to || supplier || po || audit);
  const clearFilters = () => { setFromRaw(''); setToRaw(''); setSupplierRaw(''); setPoRaw(''); setAuditRaw(''); setPageRaw(''); setOpenPageRaw(''); };
  // The audit sign-off dialog: { note } while open. Plus, for a batch that came in
  // blind and was never linked to an order, the PO its tracking number belongs to —
  // looked up once, so the auditor is pointed at the manifest to check against.
  const [auditing, setAuditing] = useState(null);
  const [auditBusy, setAuditBusy] = useState(false);
  // "Take it": claim (or hand back) a pending no-manifest audit, from the list row or the
  // batch itself. Re-reads either way — a refusal means somebody else got there first,
  // and the row has to show their name.
  async function takeAudit(batchId, action, takenAt) {
    setError('');
    let failed = '';
    try { await api.batchAuditTake(Number(batchId), action, takenAt); }
    catch (err) { if (err.unauthorized) return onSignOut(); failed = err.message; }
    if (selId) await loadDetail(Number(selId)); else await loadLists();
    if (failed) {
      setError(failed);
      // On the list the message sits above the filters, off screen on a phone — bring it into view.
      if (!selId) window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }
  const [trackedPo, setTrackedPo] = useState(null);
  // Orders whose labels carry this (unlinked) batch's tracking numbers — "you probably
  // forgot to pick the order" (PO-100107). Loaded only for an unlinked batch.
  const [poMatches, setPoMatches] = useState([]);
  const [linking, setLinking] = useState(null);   // { initialPoId } while the link dialog is up
  // The same for an ONLINE order — a parcel from a store is not a purchase order.
  const [linkingOo, setLinkingOo] = useState(null);   // { initialOrderId }
  const [ooUnlink, setOoUnlink] = useState(false);
  const [ooNotice, setOoNotice] = useState('');
  const [found, setFound] = useState(null);    // server search results (null = not searching)
  const [searching, setSearching] = useState(false);
  const [openPageRaw, setOpenPageRaw] = useQueryParam('op');
  const openPage = Math.max(1, Number(openPageRaw) || 1);

  // Only the newest request may land: ticking two filters quickly fires two loads, and
  // the older one answering last would put the previous filter's list back on screen.
  const listSeq = useRef(0);
  async function loadLists() {
    setError('');
    const seq = ++listSeq.current;
    try {
      const [o, r] = await Promise.all([
        api.openBatches(),
        api.batchList({ kind: 'receiving', page, excludeOpen: true, from, to, supplier, po, audit }),
      ]);
      if (seq !== listSeq.current) return;
      setOpen(o.batches || []);
      setRecent(r);
      setListError('');
    } catch (err) { if (err.unauthorized) return onSignOut(); if (seq === listSeq.current) setListError(err.message || 'No answer from the server.'); }
  }
  // A batch that was merged away keeps its code (it is on printed labels) but holds
  // nothing. Landing on an empty page after scanning that code is the exact confusion the
  // "no boxes" bug caused, so follow the pointer and SAY that you did.
  const [mergedFrom, setMergedFrom] = useState(null);
  const [reportBusy, setReportBusy] = useState('');
  async function downloadReport(fmt) {
    if (!detail?.batch) return;
    setReportBusy(fmt); setError('');
    try {
      const generatedAt = `Generated ${estTime(Date.now())} EST`;
      const input = { batch: detail.batch, items: detail.items || [], boxes: detail.boxes || [], generatedAt };
      let blob;
      if (fmt === 'csv') {
        const { buildBatchReportCsv } = await import('../lib/batchReport.js');
        const text = buildBatchReportCsv(input);
        if (!text) { setError('This batch has no pairs to report yet.'); return; }
        blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      } else {
        const { buildBatchReportPdf } = await import('../lib/batchReport.js');
        blob = (await buildBatchReportPdf(input)).output('blob');
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `batch-manifest-${detail.batch.batch_code}.${fmt}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      // A lazy import that fails must SAY so — a dead button on a chunk 404 is how the
      // label printer broke silently across a deploy (label-print-csp-and-stale-chunks).
      setError(e?.message || 'Could not build the report.');
    } finally { setReportBusy(''); }
  }

  // Only the answer for the batch that is in the address NOW may be shown.
  const wantId = useRef(null);
  async function loadDetail(id) {
    setError(''); setDetailError('');
    wantId.current = Number(id);
    try {
      const d = await api.batchFull(id);
      if (wantId.current !== Number(id)) return;
      const into = d.batch?.merged_into_batch_id;
      if (into && Number(into) !== Number(id)) {
        setMergedFrom(d.batch.batch_code);
        setSelIdRaw(String(into));   // replaces, so Back still returns to the list
        return;
      }
      setMergedFrom((f) => (selId && Number(selId) === Number(id) ? f : null));
      setDetail(d);
    } catch (err) { if (err.unauthorized) return onSignOut(); if (wantId.current === Number(id)) setDetailError(err.message || 'No answer from the server.'); }
  }

  useEffect(() => { loadLists(); }, [page, from, to, supplier, po, audit]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pickers offer only what is actually on a batch — a supplier with no shipments or
  // an order with none received is a dead option that returns an empty list.
  useEffect(() => {
    api.batchFilterOptions()
      .then((r) => { setSuppliers(r.suppliers || []); setPoCodes(r.poCodes || []); })
      .catch(() => { /* the filters still work typed into the URL */ });
  }, []);

  // A batch id handed in by the app (returning from "add a box") opens that batch
  // without adding a history entry — the entry it came from is already behind us.
  useEffect(() => { if (initialBatchId && !selIdRaw) setSelIdRaw(String(initialBatchId)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The search runs on the SERVER, not over the two lists above. Those show one page
  // (25) and the carton in someone's hand is as likely to be from March — filtering the
  // page on screen would answer "no such batch" for a batch that exists.
  useEffect(() => {
    const query = q.trim();
    if (!query) { setFound(null); setSearching(false); setSearchError(''); return undefined; }
    // Drop the previous answer the moment the query changes — otherwise the last
    // search's results sit under a different number while the new one is in flight,
    // which is the one thing this page must never do.
    setFound(null); setSearchError('');
    setSearching(true);
    // Typing "1Z999AA10123456784" is 20 renders; wait for the pause before asking.
    let current = true;   // a filter changed mid-flight: this answer is for the old one
    const t = setTimeout(() => {
      api.batchList({ kind: 'receiving', q: query, page, from, to, supplier, po, audit })
        .then((r) => { if (current) setFound(r); })
        .catch((err) => { if (err.unauthorized) return onSignOut(); if (!current) return; setSearchError(err.message || 'No answer from the server.'); })
        .finally(() => { if (current) setSearching(false); });
    }, 250);
    return () => { current = false; clearTimeout(t); };
  }, [q, page, from, to, supplier, po, audit]); // eslint-disable-line react-hooks/exhaustive-deps
  // A different batch in the address: the one on screen goes at once, so its details and its
  // buttons are never shown under another batch's address while the new one loads.
  useEffect(() => {
    setOpenBox(null);
    setDetail((cur) => (cur && selId && Number(cur.batch?.id) === Number(selId) ? cur : null));
    if (selId) loadDetail(selId); else { wantId.current = null; setDetailError(''); setMergedFrom(null); }
  }, [selId]); // eslint-disable-line react-hooks/exhaustive-deps

  // LIVE (docs/context/live-updates.md). Another bench submitting a box, a batch being
  // audited or closed, a pair sold off it — the lists and the open batch re-read with the
  // page's current filters, swapping only what changed. The open box stays open (it is
  // keyed by id). Held while any dialog or write of this person's is up.
  const dialogUp = busy || deleting || !!renumber || !!reopenBox || !!sizeEdit || !!expEdit || !!auditing || auditBusy || !!reopenId || !!linking || !!linkingOo || ooUnlink;
  const BATCH_TABLES = ['batches', 'batch_boxes', 'items', 'shipment_issues', 'purchase_orders', 'item_payout_snapshots'];
  useLive(BATCH_TABLES, async () => {
    const seq = ++listSeq.current;
    const [o, r] = await Promise.all([
      api.openBatches(),
      api.batchList({ kind: 'receiving', page, excludeOpen: true, from, to, supplier, po, audit }),
    ]);
    if (seq !== listSeq.current) return;
    const ob = o.batches || [];
    setOpen((cur) => (JSON.stringify(cur) === JSON.stringify(ob) ? cur : ob));
    setRecent((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r));
    const query = q.trim();
    if (query) {
      const f = await api.batchList({ kind: 'receiving', q: query, page, from, to, supplier, po, audit });
      setFound((cur) => (cur == null || JSON.stringify(cur) === JSON.stringify(f) ? cur : f));
    }
  }, { mount: false, paused: dialogUp || !!selId });
  useLive([...BATCH_TABLES, 'locations', 'item_events'], async () => {
    const id = selId;
    if (!id) return;
    const d = await api.batchFull(id);
    // A merged-away batch is loadDetail's job (it redirects); leave it to the next open.
    if (d.batch?.merged_into_batch_id && Number(d.batch.merged_into_batch_id) !== Number(id)) return;
    setDetail((cur) => (Number(cur?.batch?.id) !== Number(id) || JSON.stringify(cur) === JSON.stringify(d) ? cur : d));
  }, { mount: false, paused: dialogUp || !selId });
  // Audit pending on a batch with no order: does its tracking number belong to a PO?
  // One lookup per batch, and only in that state — it is the auditor's pointer to the
  // manifest they should be checking against.
  useEffect(() => {
    const b = detail?.batch;
    setTrackedPo(null);
    if (!b || b.manifest_received !== false || b.audited_at || b.po_id || !b.tracking_number) return;
    let cancelled = false;
    api.poLookup(b.tracking_number)
      .then((r) => { if (!cancelled && r?.po?.id) setTrackedPo({ id: Number(r.po.id), po_code: r.po.po_code }); })
      .catch(() => { /* no pointer — the text falls back to "confirm with the supplier" */ });
    return () => { cancelled = true; };
  }, [detail?.batch?.id, detail?.batch?.audited_at]); // eslint-disable-line react-hooks/exhaustive-deps

  // An unlinked batch whose tracking number sits on an order's label was almost certainly
  // received without picking that order. Ask once per batch (and again after a link or
  // unlink changes po_id) so the page can say so and offer the one-tap fix.
  useEffect(() => {
    const b = detail?.batch;
    setPoMatches([]);
    if (!b || b.po_id || !canLinkPo) return;
    let cancelled = false;
    api.batchPoCandidates(b.id)
      .then((r) => { if (!cancelled) setPoMatches((r.orders || []).filter((o) => o.matched_labels?.length)); })
      .catch(() => { /* no hint — the plain "Link to a purchase order" button still works */ });
    return () => { cancelled = true; };
  }, [detail?.batch?.id, detail?.batch?.po_id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function removeOoLink() {
    setBusy(true); setError('');
    try {
      await api.batchLinkOnlineOrder(selId, null);
      setOoUnlink(false);
      setOoNotice('The link to the online order was removed.');
      await loadDetail(selId);
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setOoUnlink(false); setError(e.message);
    } finally { setBusy(false); }
  }

  // Put the number on the row back in step with the label on the carton. Boxes that
  // arrive out of order get whatever "+ Add box" had left (max+1) — box 6 of 9 landing a
  // day late becomes box 10 — and from then on nothing lines up with the shipment.
  async function saveRenumber() {
    const n = Number(renumber?.value);
    // The message goes in the modal, not the page behind it — the overlay would hide it.
    if (!Number.isInteger(n) || n < 1) { setRenumber((r) => ({ ...r, err: 'Enter a whole box number of 1 or more.' })); return; }
    setBusy(true); setRenumber((r) => ({ ...r, err: '' }));
    try {
      await api.batchRenumberBox(selId, Number(renumber.box.id), n);
      setRenumber(null);
      await loadDetail(selId);
    } catch (err) { if (err.unauthorized) return onSignOut(); setRenumber((r) => (r ? { ...r, err: err.message } : r)); }
    finally { setBusy(false); }
  }

  // "130" typed at Step 1 for a 30-box shipment. The server removes the empty pending
  // slots above the new count and refuses to drop anything that has stock, tracking or
  // a PO label on it (api/batches/set-expected.js).
  async function saveExpected() {
    const n = Number(expEdit?.value);
    if (!Number.isInteger(n) || n < 1) { setExpEdit((r) => ({ ...r, err: 'Enter a whole number of boxes, 1 or more.' })); return; }
    setBusy(true); setExpEdit((r) => ({ ...r, err: '' }));
    try {
      const r = await api.batchSetExpected(selId, n);
      setExpEdit(null);
      // Not finished for them: Finish batch runs the PO's reconciliation and its alert,
      // and that should be a deliberate press, not a side effect of fixing a typo.
      const got = (r.boxes || []).filter((x) => x.status === 'received').length;
      const allIn = detail?.batch?.status === 'open' && got >= r.to && got === (r.boxes || []).length;
      setExpNotice(`Boxes expected: ${r.from ?? '—'} → ${r.to}.`
        + (r.removed ? ` ${r.removed} empty box slot${r.removed === 1 ? '' : 's'} above ${r.to} removed.` : '')
        + (allIn ? ` All ${got} boxes are in — press Finish batch when you're done.` : ''));
      await Promise.all([loadDetail(selId), loadLists()]);
    } catch (err) { if (err.unauthorized) return onSignOut(); setExpEdit((x) => (x ? { ...x, err: err.message } : x)); }
    finally { setBusy(false); }
  }

  async function confirmReopenBox() {
    if (!reopenBox) return;
    const b = detail?.batch;
    setBusy(true);
    try {
      const r = await api.batchReopenBox(b.id, reopenBox.box.id);
      setReopenBox(null);
      // Straight to scanning: the box is pending again, so this is the same "Add items"
      // a pending row offers — aimed at THIS box, its number and tracking intact. The
      // batch is open now whatever the header said a moment ago.
      onAddBox({ ...b, status: 'open' }, r.box || { ...reopenBox.box, status: 'pending' });
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setReopenBox((x) => (x ? { ...x, err: err.message } : x));
    } finally { setBusy(false); }
  }

  async function setStatus(id, status) {
    setBusy(true);
    try { await api.batchSetStatus(id, status); await Promise.all([loadDetail(id), loadLists()]); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setBusy(false); }
  }

  // ---- A batch is in the address but not on screen yet (loading, or it could not be read) ----
  // `detail` must be THIS batch: after a merge redirect the address changes one render before
  // the old batch is cleared, and it must not be drawn under the new address in between.
  if (selId && !(detail && Number(detail.batch?.id) === Number(selId))) {
    return (
      <div className="app">
        <TopBar title="Batch" onHome={onHome} onSignOut={onSignOut}
          right={<button className="btn ghost sm" onClick={closeBatch}>← Batches</button>} />
        <div className="card">
          {detailError ? (
            <p className="error" data-testid="batch-load-error">
              This batch could not be loaded ({detailError}). {' '}
              <button type="button" className="btn ghost sm" onClick={() => loadDetail(selId)}>Try again</button>{' '}
              <button type="button" className="btn ghost sm" onClick={closeBatch}>← Batches</button>
            </p>
          ) : <p className="muted" data-testid="batch-loading">Loading the batch…</p>}
        </div>
        <PageGuide name="Batch" help={batchesHelpFor(guideReader)} tour={batchesTourFor(guideReader)} fallback={batchesFallback(guideReader, 'batch')} helpKey={detailError ? 'batch_error' : 'batch_loading'} />
      </div>
    );
  }

  // ---- Batch detail view ----
  if (selId && detail) {
    const b = detail.batch;
    // The online order this batch is: linked by hand, else matched by its tracking number.
    const oo = detail.onlineOrder || null;
    const boxes = detail.boxes || [];
    // Group every unit under its box so each box row can drill into its shoes.
    const itemsByBox = new Map();
    for (const it of (detail.items || [])) {
      const k = String(it.box_id ?? '');
      if (!itemsByBox.has(k)) itemsByBox.set(k, []);
      itemsByBox.get(k).push(it);
    }
    const received = boxes.filter((x) => x.status === 'received').length;
    const expected = b.expected_boxes;
    const isOpen = b.status === 'open';
    // MOST BATCHES HAVE NO BOXES AT ALL, and that is normal — not old data.
    // `batch_boxes` rows exist only for a multi-box batch or one received against a PO;
    // the ordinary receiving wizard commits its pairs straight to the batch with
    // `box_id` NULL. Grouping every item under a box therefore hid the contents of 165
    // of 190 batches on prod (984 pairs), showing "Boxes (0) · No boxes yet" over a
    // batch that plainly has 13 shoes in it. Anything without a box is listed on its own.
    const unboxed = itemsByBox.get('') || [];
    // The size is declared by hand at intake and is the one thing here nobody can scan,
    // so the pencil sits where the mistake is found: on the box's own contents, in the
    // batch just submitted — not only on the item detail two screens away
    // (docs/context/inventory.md).
    // Payout at receiving (inbound-payout.md): only real receiving batches, and only when
    // the server sent the block (null = this server has no snapshot table yet).
    const payoutSum = Array.isArray(detail.payout) && (!b.kind || b.kind === 'receiving') && (detail.items || []).length
      ? batchPayoutSummary(detail.items, detail.payout, { criteria, giFallback: true }) : null;
    const itemRow = (it) => (
      <div className="batch-detail-row" key={it.id}>
        {onOpenItem
          ? <button className="vin vin-link" onClick={() => onOpenItem(it.vin)} title="View full shoe detail + history">{it.vin}</button>
          : <span className="vin">{it.vin}</span>}
        <span className="batch-row-name">{it.name}</span>
        <span className="muted sm">{it.sku || '—'} · size {it.size || '—'}
          {!readOnly && (
            <button type="button" className="btn ghost sm inv-cost-edit" title={`Correct the size on ${it.vin}`}
              onClick={() => setSizeEdit(it)}><Icon name="pencil" /></button>
          )}
        </span>
        <StatusPill status={it.status} />
        {payoutSum ? <PayoutChip grade={payoutSum.grades.get(String(it.id))} ready={criteriaReady} /> : null}
      </div>
    );
    return (
      <div className="app">
        <TopBar title="Batch" onHome={onHome} onSignOut={onSignOut}
          right={<button className="btn ghost sm" onClick={closeBatch}>← Batches</button>} />
        {error && <div className="error mt" data-testid="batch-error" role="alert">{error}</div>}
        {mergedFrom && (
          <div className="card merge-note">
            <b>{mergedFrom}</b> was merged into this batch — its pairs are here.
          </div>
        )}
        <div className="card">
          <div className="batch-page-head">
            <div>
              <div className="batch-page-code">{b.batch_code} {isOpen ? <span className="badge open">Open</span> : <span className="badge done">Done</span>} <PreSellChip on={b.pre_sell} /> <AuditChip b={b} /></div>
              {/* A stated "no tracking number" is worth showing — otherwise this batch
                  looks like one whose tracking simply never got typed in. */}
              <div className="muted sm">{b.supplier_name || '—'} · {shortDate(b.date_received || b.created_at)}{b.batch_tag ? <> · <Icon name="tag" /> {b.batch_tag}</> : ''}{b.tracking_number ? <> · {b.tracking_number}</> : b.no_tracking ? <> · no tracking #</> : ''}{inboundSiteLabel(b.inbound_site) ? <> · Inbounded from {inboundSiteLabel(b.inbound_site)}</> : ''}</div>
            {/* Against an order, or not — stated on the batch as well as on each pair,
                because "which PO was this?" is asked of the shipment more often than of
                a single shoe. Inside the left column: `.batch-page-head` is a flex row,
                so a third child would sit beside the box count and squeeze it. */}
            <div className="muted sm batch-po">
              {b.po_id
                ? <>Received against <b>{b.po_code || `PO #${b.po_id}`}</b>
                    {b.po_status ? <> · {b.po_status}</> : null}
                    {b.po_link_source === 'linked'
                      ? <> · attached to the order afterwards{b.po_linked_by ? ` by ${b.po_linked_by}` : ''}</>
                      : b.po_link_source === 'receiving' ? <> · received straight against it</> : null}
                  </>
                : oo?.source === 'linked'
                  ? <>Online order <a href={onlineOrderHref(oo.id)}><b>{oo.code}</b></a> · {oo.store}{oo.order_number ? ` #${oo.order_number}` : ''}
                      {' '}· linked{oo.linked_by ? ` by ${oo.linked_by}` : ''}
                    </>
                  : oo
                    ? <>Online order <a href={onlineOrderHref(oo.id)}><b>{oo.code}</b></a> · {oo.store}{oo.order_number ? ` #${oo.order_number}` : ''}
                        {' '}· matched by the tracking number{oo.also > 0 ? ` (${oo.also} more order${oo.also === 1 ? '' : 's'} on this number)` : ''}
                      </>
                    : <span className="prov-none">Not received against a purchase order or an online order</span>}
            </div>
            {/* The forgotten link, fixed where it's noticed. A tracking match names the
                order outright; otherwise the button opens the list (same supplier). */}
            {!b.po_id && canLinkPo && oo && (
              <div className="batch-po-link">
                <div className="batch-po-link-btns">
                  <button className="btn ghost sm" onClick={() => { setOoNotice(''); setLinkingOo({ initialOrderId: oo.id }); }}>
                    {oo.source === 'linked' ? 'Change the online order…' : 'Wrong order? Link another…'}
                  </button>
                  {oo.source === 'linked' && (
                    <button className="btn ghost sm" onClick={() => { setOoNotice(''); setOoUnlink(true); }}>Remove the link</button>
                  )}
                </div>
              </div>
            )}
            {/* Nothing on a batch tied to an online order by hand: it is not a PO shipment. */}
            {!b.po_id && canLinkPo && oo?.source !== 'linked' && (
              <div className="batch-po-link">
                {poMatches.length > 0 && (
                  <p className="batch-po-hint sm">
                    {poMatches.map((o, i) => (
                      <React.Fragment key={o.id}>{i ? '; ' : ''}Tracking matches label{o.matched_labels.length === 1 ? '' : 's'} #{o.matched_labels.join(', #')} on <b>{o.po_code}</b></React.Fragment>
                    ))} — this shipment was probably received without picking the order.
                  </p>
                )}
                <div className="batch-po-link-btns">
                  {poMatches.length === 1 ? (
                    <button className="btn primary sm" onClick={() => setLinking({ initialPoId: poMatches[0].id })}>
                      <Icon name="box" /> Link to {poMatches[0].po_code}
                    </button>
                  ) : null}
                  <button className={`btn ${poMatches.length === 1 ? 'ghost' : 'primary'} sm`} onClick={() => setLinking({ initialPoId: null })}>
                    {poMatches.length === 1 ? 'Another order…' : 'Link to a purchase order'}
                  </button>
                  {/* A parcel bought online (Shoe Palace, JD Sports…) has no purchase order. */}
                  {!oo && (
                    <button className={`btn ${poMatches.length ? 'ghost' : 'primary'} sm`} onClick={() => { setOoNotice(''); setLinkingOo({ initialOrderId: null }); }}>
                      Link to an online order
                    </button>
                  )}
                </div>
              </div>
            )}
            </div>
            <div className="batch-progress">
              {/* A batch that was never split into boxes gets its item count instead —
                  "0 boxes" over thirteen shoes reads like something went missing. */}
              {boxes.length || expected
                ? <><b>{received}{expected ? `/${expected}` : ''}</b><span className="muted sm"> boxes</span></>
                : <><b>{detail.items?.length ?? 0}</b><span className="muted sm"> item{(detail.items?.length ?? 0) === 1 ? '' : 's'}</span></>}
              {/* The count typed at Step 1 is a guess off the pile at the door — "130"
                  for 30 happens, and then the batch reads 23 % done forever. */}
              {!readOnly && (boxes.length > 0 || expected) && (
                <button type="button" className="btn ghost sm inv-cost-edit" title="Change how many boxes this batch expects"
                  aria-label="Change how many boxes this batch expects"
                  onClick={() => { setExpNotice(''); setExpEdit({ value: String(expected || boxes.length || ''), err: '' }); }}>
                  <Icon name="pencil" />
                </button>
              )}
            </div>
          </div>
          {expected ? (
            <div className="progress-bar"><span style={{ width: `${Math.min(100, Math.round((received / expected) * 100))}%` }} /></div>
          ) : null}
          {/* Received without a manifest. The receiver said so on Step 1; this is where
              somebody confirms that everything expected actually arrived — against the
              order the tracking number belongs to when there is one, or with the
              supplier when there isn't — and signs it. */}
          {b.manifest_received === false && (
            <div className={`batch-audit ${b.audited_at ? 'done' : ''}`}>
              {b.audited_at ? (
                <div>
                  <b className="batch-report-h">Audited</b>
                  <p className="muted sm">Signed off by <b>{b.audited_by || 'somebody'}</b> on {shortDate(b.audited_at)} (EST){b.audit_note ? <> — “{b.audit_note}”</> : ''}.</p>
                </div>
              ) : (
                <>
                  <div>
                    <b className="batch-report-h">Received without a manifest — audit pending</b>
                    <p className="muted sm">
                      Confirm everything expected arrived, then sign it off.{' '}
                      {b.po_id
                        ? <>It came in against <b>{b.po_code || `PO #${b.po_id}`}</b> — check the received count on its reconciliation.</>
                        : trackedPo
                          ? <>Tracking <b>{b.tracking_number}</b> belongs to <b>{trackedPo.po_code}</b> — its manifest is what to check against.</>
                          : b.tracking_number
                            ? <>No order carries tracking <b>{b.tracking_number}</b> — confirm the contents with the supplier.</>
                            : <>No tracking number on this batch — confirm the contents with the supplier.</>}
                    </p>
                  </div>
                  {canAudit && (
                    <div className="batch-report-btns">
                      <AuditTake row={b} canTake onAct={(what, at) => takeAudit(b.id, what, at)} />
                      {!b.po_id && trackedPo && onOpenPo && (
                        <button className="btn ghost sm" onClick={() => onOpenPo(trackedPo.id)}>Open {trackedPo.po_code}</button>
                      )}
                      {/* Held by somebody else: theirs to sign. The server refuses it too. */}
                      <button className="btn primary sm" disabled={!!b.audit_taken_by && !b.audit_taken_mine}
                        title={b.audit_taken_by && !b.audit_taken_mine ? `${b.audit_taken_by} took this audit` : ''}
                        onClick={() => setAuditing({ note: '' })}>Mark audited</button>
                    </div>
                  )}
                  {!canAudit && <AuditTake row={b} />}
                </>
              )}
            </div>
          )}
          {/* What was wrong with it, and what the receiver wrote down. Recorded on the
              Issues step of every receive and, until now, visible only under Receiving →
              Recent — which is not where anybody looks when a supplier disputes a short
              count. Header notes and special rules ride here too, for the same reason. */}
          {((detail.issues || []).length > 0 || b.notes || b.special_rules) && (
            <div className="batch-issues">
              <b className="batch-report-h">Issues &amp; notes</b>
              {b.special_rules && <div className="batch-issue"><span className="batch-issue-type">Special rules</span> {b.special_rules}</div>}
              {b.notes && <div className="batch-issue"><span className="batch-issue-type">Notes</span> {b.notes}</div>}
              {(detail.issues || []).map((is) => (
                <div className={`batch-issue ${is.type === 'note' ? 'note' : 'warn'}`} key={is.id}>
                  <span className="batch-issue-type">{issueTypeLabel(is.type)}</span>
                  {is.description ? ` ${is.description}` : ''}
                  {is.type === 'shortfall' && is.expected_count != null ? ` (${is.received_count ?? '?'} of ${is.expected_count})` : ''}
                  {is.created_by ? <span className="muted sm"> — {is.created_by}</span> : null}
                </div>
              ))}
            </div>
          )}
          {/* The claim photos taken at the bench (receiving-evidence.md): the batch's own, then
              each box's — where somebody looks when a store disputes a short count. */}
          {(evidenceCount(b.evidence) > 0 || (detail.boxes || []).some((bx) => evidenceCount(bx.evidence) > 0)) && (
            <div className="batch-evidence">
              <ReceivingEvidence evidence={b.evidence} />
              {(detail.boxes || []).filter((bx) => evidenceCount(bx.evidence) > 0).map((bx) => (
                <ReceivingEvidence key={bx.id} evidence={bx.evidence} title={`Photos taken at receiving — box ${bx.box_number}${bx.tracking_number ? ` · ${bx.tracking_number}` : ''}`} />
              ))}
            </div>
          )}
          {/* The shipment on paper, in the header card like the PO reconciliation page
              keeps its manifest print — on a batch with eleven boxes, the bottom of the
              page is a long scroll from the batch it describes. Read-only, so PH has it
              too: they are the ones asked "when did this land and against which order". */}
          <div className="batch-report">
            <div>
              <b className="batch-report-h">Manifest report</b>
              <p className="muted sm">Date order, date delivered, batch no. and PO number, with every pair counted into this batch.</p>
            </div>
            <div className="batch-report-btns">
              <button className="btn ghost sm" disabled={!!reportBusy} onClick={() => downloadReport('pdf')}>
                <Icon name="download" /> {reportBusy === 'pdf' ? 'Building…' : 'PDF'}
              </button>
              <button className="btn ghost sm" disabled={!!reportBusy} onClick={() => downloadReport('csv')}>
                <Icon name="download" /> {reportBusy === 'csv' ? 'Building…' : 'CSV'}
              </button>
              {/* The whole batch, pairs and all — through the same archive "Remove
                  pairs" uses, plus a tombstone for the batch itself. The server refuses
                  it while any pair is sold or shipped. */}
              {!readOnly && (
                <button className="btn ghost sm danger" onClick={() => setDeleting(true)} title="Delete this batch and every pair in it">
                  Delete batch…
                </button>
              )}
            </div>
          </div>
        </div>
        {deleting && (
          <FormModal
            title={`Delete ${b.batch_code}?`}
            message={`Every pair in this batch (${(detail.items || []).length}) is removed to the Deleted archive, along with its ${boxes.length} box${boxes.length === 1 ? '' : 'es'} and the batch itself. Counts, the PO's received total and the pending queues all move. It cannot be undone from here. A batch with a sold or shipped pair is refused.`}
            submitLabel="Delete the batch" danger
            onClose={() => setDeleting(false)}
            onSubmit={async ({ reason }) => {
              await api.batchDelete(b.id, reason.trim());
              setDeleting(false);
              closeBatch();
              loadLists();
            }}
            fields={[{ name: 'reason', label: 'Why is this being deleted?', type: 'textarea', required: true,
              placeholder: 'e.g. Scanned in twice — B-000412 is the real one' }]} />
        )}

        <BatchPayoutCard summary={payoutSum} ready={criteriaReady} criteria={criteria}>
          <BatchTodayBlock then={payoutSum} today={todaySum} state={todayState} onRun={runToday} ready={criteriaReady} />
        </BatchPayoutCard>

        {(boxes.length > 0 || expected || (isOpen && !readOnly)) && (
        <div className="card">
          <div className="step-head">
            <h3 className="rows-title">Boxes <span className="muted">({boxes.length})</span></h3>
            {isOpen && !readOnly && <button className="btn primary sm" onClick={() => onAddBox(b)}>+ Add box</button>}
          </div>
          {isOpen && !readOnly && boxes.some((x) => x.status !== 'received') && (
            <p className="muted sm">“Pending” means the box is recorded but nothing has been scanned into it yet — tap <b>Add items</b> on its row to continue it (<b>Edit box</b> once it has pairs in it). <b>+ Add box</b> is for a box that isn’t listed here at all.</p>
          )}
          {!readOnly && boxes.some((x) => x.status === 'received') && (
            <p className="muted sm">Need to fix a box you already submitted — a wrong size or style code, a pair too many, or more pairs found? <b>Edit box</b> on its row.</p>
          )}
          {boxes.length > 1 && !readOnly && (
            <p className="muted sm">Boxes that arrive out of order are numbered as they land — use the <Icon name="pencil" /> on a row to put its number back in step with the label on the carton.</p>
          )}
          {!boxes.length ? <p className="muted">No boxes yet{isOpen && !readOnly ? ' — tap “Add box” to scan the first one.' : '.'}</p> : (
            <div className="box-list">
              {boxes.map((bx) => {
                const boxItems = itemsByBox.get(String(bx.id)) || [];
                const isBoxOpen = openBox === bx.id;
                const empty = bx.item_count === 0;
                return (
                  <div className={`box-row-wrap ${isBoxOpen ? 'open' : ''}`} key={bx.id}>
                    {/* Where the parcel is, per box. It used to live only on the purchase
                        order, so the team physically waiting for the carton had to open a
                        PO to find out whether it had landed. Matched by tracking number
                        (listBatchBoxes); a number that never came in on a PO says so
                        rather than showing a blank that reads as bad news. */}
                    <DeliveryStatusLine box={bx} />
                    <div className="box-row-line">
                      <button className="box-row" onClick={() => setOpenBox(isBoxOpen ? null : bx.id)} title={boxItems.length ? 'Show shoes in this box' : 'No shoes in this box yet'}>
                        <span className="box-caret">{boxItems.length ? (isBoxOpen ? '▾' : '▸') : '·'}</span>
                        <span className="box-num">Box {bx.box_number}</span>
                        <span className="box-track muted sm">{bx.tracking_number || 'no tracking'}</span>
                        <span className="box-count" style={empty ? { color: '#e08f8f', fontWeight: 600 } : undefined}>{bx.item_count} item{bx.item_count === 1 ? '' : 's'}</span>
                        {/* A pending box WITH pairs is one that was reopened (or left
                            mid-way); "pending" would read as "nothing scanned yet". */}
                        <span className={`box-status ${bx.status}`}>{bx.status === 'received' ? '✓ received' : bx.item_count > 0 ? 'reopened' : 'pending'}</span>
                        {/* On every box, not only the batch header. Pre-sell is declared
                            for the whole shipment, and a box is what somebody actually
                            has open in front of them — the header is scrolled away by
                            the time the carton is on the bench. */}
                        <PreSellChip on={b.pre_sell} />
                      </button>
                      {/* How you CONTINUE a box. A pending row is a box that was recorded
                          (its tracking scanned, or its slot created up front) but never
                          scanned into — and without this the row was a dead end: the only
                          visible action was "+ Add box", which creates box N+1 rather than
                          filling this one. Scans land in THIS box, keeping its number and
                          tracking. A RECEIVED box gets "Reopen box" instead: the commit
                          refuses a submitted box, so "I submitted box 3, then found two
                          more pairs in it" had no route but "+ Add box" — which files
                          those pairs under a box number that isn't on the carton. Offered
                          on a finished batch too (the reopen brings the batch back with
                          it); the two pairs are found after the batch says Done. */}
                      {/* Renumbering stays available on a RECEIVED box: a box arriving
                          out of order is numbered max+1, and that only becomes obviously
                          wrong once its contents are in and the count doesn't match the
                          label on the carton. */}
                      {!readOnly && (
                        <button className="btn ghost sm box-row-renum" title={`Change the number on box ${bx.box_number}`}
                          onClick={() => { setError(''); setRenumber({ box: bx, value: String(bx.box_number ?? '') }); }}>
                          <Icon name="pencil" />
                        </button>
                      )}
                      {/* EDIT BOX (2026-09-23): a box with pairs in it is edited, not just
                          added to — the box opens with its pairs listed, each size, style
                          code and count fixable there, and scanning still adds. An empty
                          pending box has nothing to edit, so it keeps "Add items". */}
                      {isOpen && !readOnly && bx.status !== 'received' && (
                        <button className="btn primary sm box-row-add" onClick={() => onAddBox(b, bx)}
                          title={Number(bx.item_count) > 0 ? `Fix or add to what is in box ${bx.box_number}` : `Scan shoes into box ${bx.box_number}`}>
                          {Number(bx.item_count) > 0 ? 'Edit box' : 'Add items'}
                        </button>
                      )}
                      {!readOnly && bx.status === 'received' && (
                        <button className="btn ghost sm box-row-reopen" disabled={busy}
                          onClick={() => { setError(''); setReopenBox({ box: bx }); }}
                          title={`Reopen box ${bx.box_number} to fix or add to what is in it`}>Edit box</button>
                      )}
                    </div>
                    {isBoxOpen && (
                      <div className="box-items">
                        {!boxItems.length ? <div className="muted sm box-items-empty">No shoes in this box yet.</div> : boxItems.map(itemRow)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        )}

        {/* The shoes themselves. For a boxed batch this is what the box rows didn't
            claim; for an ordinary one it is the whole batch. Either way, a pair that is
            in this batch appears on this page. */}
        {unboxed.length > 0 && (
          <div className="card">
            <h3 className="rows-title">
              {boxes.length ? <>Not in a box <span className="muted">({unboxed.length})</span></> : <>Items <span className="muted">({unboxed.length})</span></>}
            </h3>
            {boxes.length ? (
              <p className="muted sm">Scanned into the batch rather than into one of its boxes — usually pairs added before the boxes were recorded.</p>
            ) : null}
            <div className="box-items">{unboxed.map(itemRow)}</div>
          </div>
        )}

        {sizeNotice && <div className="notice mt">{sizeNotice}</div>}
        {expNotice && <div className="notice mt">{expNotice}</div>}
        {ooNotice && <div className="notice mt" role="status">{ooNotice}</div>}
        {expEdit && (
          <Modal type="warn" title={`${b.batch_code} — boxes expected`}
            message={`How many boxes (shipping labels) this shipment really has. ${received} received so far${boxes.length ? `, ${boxes.length} box row${boxes.length === 1 ? '' : 's'} on the batch` : ''}.`}
            onClose={() => !busy && setExpEdit(null)}>
            <div className="renum-form">
              <label>Boxes expected
                <input type="number" min="1" max="999" step="1" inputMode="numeric" value={expEdit.value} autoFocus
                  onChange={(e) => setExpEdit((r) => ({ ...r, value: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') saveExpected(); }} />
              </label>
              <p className="muted sm">
                Lowering it removes the empty <b>pending</b> boxes numbered above the new count.
                A box with pairs, a tracking number or a PO label in it is never removed.
              </p>
              {expEdit.err && <div className="error">{expEdit.err}</div>}
              <div className="renum-acts">
                <button className="btn primary" disabled={busy} onClick={saveExpected}>Save</button>
                <button className="btn ghost" disabled={busy} onClick={() => setExpEdit(null)}>Cancel</button>
              </div>
            </div>
          </Modal>
        )}
        {sizeEdit && (
          <SizeEditModal item={sizeEdit} onClose={() => setSizeEdit(null)} onSignOut={onSignOut}
            onSaved={async (r) => {
              setSizeEdit(null);
              setSizeNotice(`${r.updated} pair${r.updated === 1 ? '' : 's'} now size ${r.item?.size}.`
                + (r.upcCleared ? ' The box UPC was the old size’s and has been cleared.' : '')
                + (r.listed ? ` ${r.listed} of them ${r.listed === 1 ? 'is' : 'are'} listed to a store at the old size — tell PH.` : '')
                + ' Re-print the label.');
              await loadDetail(Number(b.id));
            }} />
        )}
        <div className="batch-bar">
          <button className="btn ghost" onClick={closeBatch}>← Back</button>
          {!readOnly && (isOpen
            ? <button className="btn ghost" disabled={busy} onClick={() => { const ask = finishPendingQuestion(boxes, b.batch_code); if (!ask || window.confirm(ask)) setStatus(b.id, 'done'); }}>Finish batch</button>
            : <button className="btn ghost" disabled={busy} onClick={() => setReopenId(b.id)}>Reopen</button>)}
          {isOpen && !readOnly && <button className="btn primary" onClick={() => onAddBox(b)}>+ Add box</button>}
        </div>
        {renumber && (
          <Modal type="warn" title={`Box ${renumber.box.box_number} — change its number`}
            message={`Use the number printed on the carton / on the purchase order's label. ${renumber.box.item_count} item${renumber.box.item_count === 1 ? '' : 's'} and its tracking number move with it — nothing is rescanned.`}
            onClose={() => setRenumber(null)}>
            <div className="renum-form">
              <label>Box number
                <input type="number" min="1" step="1" inputMode="numeric" value={renumber.value}
                  onChange={(e) => setRenumber((r) => ({ ...r, value: e.target.value }))} />
              </label>
              <p className="muted sm">
                If that number is an empty <b>pending</b> box, this box takes its place. A box
                that already has stock in it won’t be overwritten.
              </p>
              {renumber.err && <div className="error">{renumber.err}</div>}
              <div className="renum-acts">
                <button className="btn primary" disabled={busy} onClick={saveRenumber}>Save number</button>
                <button className="btn ghost" disabled={busy} onClick={() => setRenumber(null)}>Cancel</button>
              </div>
            </div>
          </Modal>
        )}
        {reopenBox && (
          <Modal type="warn" title={`Edit box ${reopenBox.box.box_number}?`}
            message={`Box ${reopenBox.box.box_number} was submitted with ${reopenBox.box.item_count} pair${reopenBox.box.item_count === 1 ? '' : 's'}. It reopens with those pairs listed: tap a size to change it, correct a style code, remove pairs, or scan more in. Submit the box again when you're done.${isOpen ? '' : ' The batch opens again with it.'}`}
            onClose={() => setReopenBox(null)}>
            {reopenBox.err && <div className="error">{reopenBox.err}</div>}
            <button className="btn primary" disabled={busy} onClick={confirmReopenBox}>Reopen & edit</button>
            <button className="btn ghost" disabled={busy} onClick={() => setReopenBox(null)}>Cancel</button>
          </Modal>
        )}
        {linkingOo && (
          <BatchLinkOnlineModal batch={b} initialOrderId={linkingOo.initialOrderId}
            onClose={() => setLinkingOo(null)} onSignOut={onSignOut}
            onLinked={async (r) => {
              setLinkingOo(null);
              const n = r?.costs?.filled || 0;
              setOoNotice(`${b.batch_code} is linked to online order ${r?.order?.code || ''}.`
                + (n ? ` Cost filled on ${n} pair${n === 1 ? '' : 's'} from the order.` : ''));
              await Promise.all([loadDetail(Number(b.id)), loadLists()]);
            }} />
        )}
        {ooUnlink && (
          <Modal type="warn" title={`Remove the link to ${oo?.code || 'the online order'}?`}
            message={`${b.batch_code} will no longer be tied to this online order. The pairs and their costs stay as they are.`}
            onClose={() => !busy && setOoUnlink(false)}>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setOoUnlink(false)} disabled={busy}>Cancel</button>
              <button className="btn primary" disabled={busy} onClick={removeOoLink}>{busy ? 'Removing…' : 'Remove the link'}</button>
            </div>
          </Modal>
        )}
        {linking && (
          <BatchLinkPoModal batch={b} initialPoId={linking.initialPoId}
            onClose={() => setLinking(null)}
            onLinked={async () => { setLinking(null); await Promise.all([loadDetail(Number(b.id)), loadLists()]); }}
            onSignOut={onSignOut} />
        )}
        {auditing && (
          <Modal type="warn" title={`Audit ${b.batch_code} — everything expected arrived?`}
            message="Sign this only after checking the contents against the order's manifest or with the supplier. Your name goes on it."
            onClose={() => !auditBusy && setAuditing(null)}>
            <textarea className="batch-audit-note" rows={3} maxLength={2000} placeholder="What you checked it against, and anything short (optional)"
              value={auditing.note} onChange={(e) => setAuditing({ note: e.target.value })} />
            {auditing.err && <div className="error" data-testid="audit-error">{auditing.err}</div>}
            <button className="btn primary" disabled={auditBusy} onClick={async () => {
              setAuditBusy(true); setError('');
              try { await api.batchAudit(Number(b.id), auditing.note); setAuditing(null); await loadDetail(Number(b.id)); }
              catch (err) { if (err.unauthorized) return onSignOut(); setAuditing((x) => (x ? { ...x, err: err.message || 'The audit could not be signed off. Try again.' } : x)); }
              finally { setAuditBusy(false); }
            }}>{auditBusy ? 'Saving…' : 'Sign off the audit'}</button>
            <button className="btn ghost" disabled={auditBusy} onClick={() => setAuditing(null)}>Cancel</button>
          </Modal>
        )}
        {reopenId != null && (
          <Modal type="warn" title={`Reopen ${b.batch_code}?`}
            message="This puts a finalized batch back to open so boxes/items can be added. Only reopen if you need to correct it."
            onClose={() => setReopenId(null)}>
            <button className="btn primary" onClick={() => { const id = reopenId; setReopenId(null); setStatus(id, 'open'); }}>Reopen batch</button>
            <button className="btn ghost" onClick={() => setReopenId(null)}>Cancel</button>
          </Modal>
        )}
        {/* The "?" guide (docs/context/page-guide.md). The dialogs explain themselves: no key. */}
        <PageGuide name="Batch" help={batchesHelpFor(guideReader)} tour={batchesTourFor(guideReader)} fallback={batchesFallback(guideReader, 'batch')} closeSignal={dialogUp ? 1 : 0}
          helpKey={batchesHelpKey({ view: 'batch', error: !!error, readOnly, isOpen, merged: !!mergedFrom,
            auditPending: b.manifest_received === false && !b.audited_at, canAudit,
            auditHeldByOther: !!b.audit_taken_by && !b.audit_taken_mine,
            unlinked: !b.po_id && oo?.source !== 'linked' && canLinkPo, trackingMatch: poMatches.length > 0,
            boxes: boxes.length, pendingBoxes: boxes.filter((x) => x.status !== 'received').length, items: (detail.items || []).length })} />
      </div>
    );
  }

  // ---- List view ----
  // The open list has its own endpoint and arrives whole, so the same filters are applied
  // here. Leaving it unfiltered would show a card full of batches the filter excludes,
  // directly above one that honours it.
  const inRange = (b) => {
    const d = shortDate(b.date_received || b.created_at);   // the EST day, as the server filters the recent list
    if (from && (!d || d < from)) return false;
    if (to && (!d || d > to)) return false;
    if (supplier && String(b.supplier_name || '').trim() !== supplier) return false;
    // The open list carries its PO code (listOpenBatches), so a named order is matched
    // exactly — without it, picking any PO emptied this card.
    if (po === 'none' && b.po_id) return false;
    if (po && po !== 'none' && b.po_code !== po) return false;
    if (audit === 'with') return b.manifest_received === true;
    if (audit && b.manifest_received !== false) return false;
    if (audit === 'pending' && b.audited_at) return false;
    if (audit === 'audited' && !b.audited_at) return false;
    return true;
  };
  const openList = (open || []).filter(inRange);
  // The open list arrives whole (it is the active worklist, and the endpoint has no
  // limit), so its page is sliced here rather than asked for.
  const openPages = Math.max(1, Math.ceil(openList.length / OPEN_PAGE));
  const openShown = openList.slice((Math.min(openPage, openPages) - 1) * OPEN_PAGE, Math.min(openPage, openPages) * OPEN_PAGE);
  // No client-side de-duplication against the open list: the query excludes open batches
  // (`excludeOpen`), so the two cards are already disjoint. Filtering here as well is what
  // made a page of 25 render 21 rows under a pager that said "1–25 of 466".
  const recentList = recent?.batches || [];
  const searchingNow = !!q.trim();
  // While the server answer is in flight, filter what's already on screen — the batch
  // someone wants is usually the one they just received, and a list that reacts as you
  // type beats a spinner. The server result replaces it a moment later, wider.
  const localHits = searchingNow
    ? [...openList, ...recentList].filter((b) => batchMatchesSearch(b, q))
    : [];
  const hits = found?.batches ?? localHits;

  // A pending no-manifest audit carries "Take it" on its row. The row is itself a button,
  // so the control sits beside it rather than inside it.
  const auditPending = (b) => b.manifest_received === false && !b.audited_at;
  const row = (b, { showKind = false } = {}) => (
    <div className={`batch-nav-item ${auditPending(b) ? 'has-take' : ''}`} key={b.id}>
    <button className="batch-nav-row" onClick={() => openBatch(b.id)}>
      <div className="batch-nav-main">
        <span className="batch-code">{b.batch_code}
          {b.merged_into_code
            ? <span className="badge">merged into {b.merged_into_code}</span>
            : b.item_count === 0 && <span className="badge warn">Empty</span>}
          {showKind && b.kind && b.kind !== 'receiving' && <span className="badge">{b.kind}</span>}
          {/* Shown on every list, not just Search: a pre-sell shipment's stock is not
              ours to list, and that has to be readable without opening the batch. */}
          <PreSellChip on={b.pre_sell} />
          <AuditChip b={b} />
        </span>
        <span className="muted sm">{b.supplier_name || '—'}{b.batch_tag ? <> · <Icon name="tag" /> {b.batch_tag}</> : ''}{b.date_received || b.created_at ? ` · ${shortDate(b.date_received || b.created_at)}` : ''}</span>
        {/* The number that was searched for is the reason this row is here — show it,
            or the answer is "some batch" rather than "this parcel's batch". A batch that
            states it has no tracking says so; one that simply never had a number typed
            in stays blank, because those are different facts. */}
        <span className="muted xs batch-nav-track">
          {allTracking(b).length ? allTracking(b).join(' · ') : b.no_tracking ? 'no tracking #' : ''}
        </span>
        {/* Found by what is IN it or what it belongs to, not by the number on the parcel:
            say which — a row with no visible reason reads as a wrong answer. */}
        {(b.matched_skus || b.matched_oo || (searchingNow && b.po_code)) && (
          <span className="xs batch-nav-why" data-batch-why="">
            {[b.matched_skus && `SKU ${b.matched_skus}`, b.po_code, b.matched_oo && `Online order ${b.matched_oo}`].filter(Boolean).join(' · ')}
          </span>
        )}
      </div>
      <span className="batch-nav-prog">
        {b.received_boxes != null ? <><b>{b.received_boxes}{b.expected_boxes ? `/${b.expected_boxes}` : ''}</b> boxes · </> : null}
        {b.item_count} item{b.item_count === 1 ? '' : 's'}
      </span>
      <span className="batch-caret">▸</span>
    </button>
    {auditPending(b) && <AuditTake row={b} canTake={canAudit} compact onAct={(what, at) => takeAudit(b.id, what, at)} />}
    </div>
  );

  return (
    <div className="app">
      <TopBar title="Batches" onHome={onHome} onSignOut={onSignOut} />
      {error && <div className="error mt" data-testid="batch-error" role="alert">{error}</div>}
      {listError && (
        <div className="error mt" data-testid="batch-list-error">
          {open == null ? 'The batches could not be loaded' : 'The batches could not be read again, so the lists below may be old'} ({listError}).{' '}
          <button type="button" className="btn ghost sm" onClick={loadLists}>Try again</button>
        </div>
      )}

      <div className="card">
        <div className="po-ov-filters batch-filters">
          <label><span className="muted xs">Received from</span>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Received from" /></label>
          <label><span className="muted xs">to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Received to" /></label>
          <label><span className="muted xs">Supplier</span>
            <select value={supplier} onChange={(e) => setSupplier(e.target.value)} aria-label="Supplier">
              <option value="">All suppliers</option>
              {suppliers.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label><span className="muted xs">Purchase order</span>
            <select value={po} onChange={(e) => setPo(e.target.value)} aria-label="Purchase order">
              <option value="">Any</option>
              {/* Worth its own option now that a batch says whether it came in against an
                  order: "what did we receive that no PO accounts for?" */}
              <option value="none">Not against a PO</option>
              {poCodes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label><span className="muted xs">Manifest</span>
            <select value={audit} onChange={(e) => setAudit(e.target.value)} aria-label="Manifest">
              <option value="">Any</option>
              <option value="with">With manifest</option>
              <option value="pending">No manifest — needs audit</option>
              <option value="audited">No manifest — audited</option>
              <option value="all">No manifest — all</option>
            </select>
          </label>
          {filtering && <button className="btn sm ghost" onClick={clearFilters}>Clear filters</button>}
        </div>
        {from && to && from > to && <p className="error" data-testid="batch-dates-backwards">“Received from” is later than “to”, so no batch can match. Change one of the two dates.</p>}
        <label className="batch-search"><span className="muted xs">Search</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Tracking number, batch code, SKU, PO or online order"
            aria-label="Search batches by tracking number, batch code, SKU, PO or online order" /></label>
        <p className="muted sm">Searches every batch, not just the recent ones{filtering ? <> — <b>but only inside the filters set above</b></> : ''}. Type a tracking number (the last few digits are enough), a batch code (B-101972), a SKU (HM6803-019), a PO (PO-100107) or an online order (OO-0012 or the store’s order number).</p>
      </div>

      {searchingNow ? (
        <div className="card">
          <h3 className="rows-title">
            Matches <span className="muted">({found?.total ?? hits.length}{searching && found == null ? '…' : ''})</span>
          </h3>
          {searchError ? (
            <p className="error" data-testid="batch-search-error">The search could not be run ({searchError}), so this does not mean there is no such batch. Change the search or type it again to retry.</p>
          ) : !hits.length ? (
            searching ? <p className="muted">Searching…</p>
              : page > 1 ? <p className="muted">Nothing on page {page} of the matches. <button className="btn ghost sm" onClick={() => setPageRaw('')}>Back to the first page</button></p>
                : <p className="muted" data-testid="batch-no-match">No batch matches that{filtering ? ' with the filters above' : ''}. Check the digits or the spelling — a SKU, PO or online order needs at least 3 characters.</p>
          ) : (
            <>
              <div className="batch-nav-list">{hits.map((b) => row(b, { showKind: true }))}</div>
              <Pager page={found?.page || page} pageSize={found?.pageSize || PAGE_FALLBACK} total={found?.total || 0}
                label="matches" onPage={(n) => setPageRaw(n === 1 ? '' : String(n))} />
            </>
          )}
          <button className="btn ghost sm" onClick={() => setQ('')}>Clear search</button>
        </div>
      ) : (
      <>

      <div className="card">
        <h3 className="rows-title">Open batches {open != null && <span className="muted">({openList.length})</span>}</h3>
        {open == null ? <p className="muted">{listError ? 'Not loaded.' : 'Loading…'}</p>
          : !openList.length ? <p className="muted">{filtering ? 'No open batch matches the filters above.' : <>No open batches{readOnly ? '.' : <>. Start one from <b>Receive New</b>.</>}</>}</p> : (
            <>
              <div className="batch-nav-list">{openShown.map((b) => row(b))}</div>
              <Pager page={Math.min(openPage, openPages)} pageSize={OPEN_PAGE} total={openList.length}
                label="open" onPage={(n) => setOpenPageRaw(n === 1 ? '' : String(n))} />
            </>
          )}
      </div>

      <div className="card">
        <h3 className="rows-title">Recent batches</h3>
        {recent == null ? <p className="muted">{listError ? 'Not loaded.' : 'Loading…'}</p>
          : !recentList.length ? (
            // An empty page past the end is NOT an empty list — the window count rides on
            // the rows, so there is nothing to count when you page off the end. Saying
            // "no batches" there would be a lie about the whole list.
            page > 1
              ? <p className="muted">Nothing on page {page}. <button className="btn ghost sm" onClick={() => setPageRaw('')}>Back to the first page</button></p>
              : <p className="muted" data-testid="batch-recent-empty">{filtering ? 'No finished batch matches the filters above.' : 'No closed batches yet.'}</p>
          ) : (
            <>
              <div className="batch-nav-list">{recentList.map((b) => row(b))}</div>
              <Pager page={recent?.page || page} pageSize={recent?.pageSize || PAGE_FALLBACK} total={recent?.total || 0}
                label="batches" onPage={(n) => setPageRaw(n === 1 ? '' : String(n))} />
            </>
          )}
      </div>
      </>
      )}
      {/* The "?" guide (docs/context/page-guide.md). */}
      <PageGuide name="Batches" help={batchesHelpFor(guideReader)} tour={batchesTourFor(guideReader)} fallback={batchesFallback(guideReader)}
        helpKey={batchesHelpKey({ view: 'list', error: !!error, listError: !!listError, loaded: open != null && recent != null, readOnly,
          searching: searchingNow, searchBusy: searching && found == null, searchError: !!searchError, hits: hits.length,
          filtering, datesBackwards: !!(from && to && from > to), open: openList.length, recent: recentList.length,
          auditPending: [...openList, ...recentList].some(auditPending), canAudit })} />
    </div>
  );
}
