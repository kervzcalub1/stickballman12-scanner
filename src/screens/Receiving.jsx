// Batch intake: fill shipment details, scan many items into a cart (lookups
// resolve in the background so scanning never blocks), add shipment issues,
// then commit once → DB (one VIN per item). Also drives Rescale intake (mode).
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { commitKeyHolder } from '../lib/commitKey.js';
import { api } from '../api.js';
import { loadPrefs, savePrefs } from '../prefs.js';
import { statusLabel } from '../statuses.js';
import { finishPendingQuestion } from '../lib/batchFinish.js';
import { RESCALE_STATUSES, rescanRow, rescanRefusal, loadRescanned, saveRescanned, RESCALE_SLICE, boxCheck, boxRowFields, pairWords, needsBoxFix, rescaleUnit } from '../lib/rescale.js';
import { TopBar, Modal, LabelSheet, PreferencesModal, Pager, PriceInput, RemoveUnitsModal } from '../components/common.jsx';
import { SizeEditModal } from '../components/SizeEdit.jsx';
import { SkuEditModal } from '../components/SkuEdit.jsx';
import { AliasCodeCheck, aliasOnlyCode } from '../components/AliasCodeCheck.jsx';
import { PreSellChip } from '../components/PreSellChip.jsx';
import { DeliveryStatusLine } from '../components/DeliveryStatus.jsx';
import { PoKindChip } from '../components/PoKindChip.jsx';
import { ListingPhotos, PhotoCountButton, invalidatePhotoCount } from '../components/ListingPhotos.jsx';
import { DefectPhotos } from '../components/DefectPhotos.jsx';
import { Icon } from '../components/NavIcons.jsx';
import { ManifestPrint } from '../components/ManifestPrint.jsx';
import { useUnsavedGuard, useLive, useInboundSites } from '../hooks.js';
import { inboundSiteLabel, setInboundSites } from '../lib/inboundSites.js';
import { newScanTimes, trackScanTimes, scanTimeFor } from '../lib/scanTimes.js';
import { isVinCode, isRollVin, isUpcCode, parseTrackingNumber, usSizeChart, compareSizes, isCameraReread, gsToMensSize } from '../lib/codes.js';
import { MensConvertModal } from '../components/MensConvert.jsx';
import { matchManifestRow, manifestSummary } from '../lib/manifestScan.js';
import { evidenceReasons, evidenceLeft, needsEvidence } from '../lib/receivingEvidence.js';
import { SUPPLIERS, RESCALE_REASONS, ISSUE_TYPES, DEFECT_TYPES, issueTypeLabel } from '../lib/constants.js';
import { opensCase, needsPairs, findUnitByCode, issueHoldingVin } from '../lib/inboundIssues.js';
import { manifestSource, manifestSourceNote } from '../lib/manifestSource.js';
import { costOrNull, poLineMoney, landedFromShelf, unitCost } from '../lib/costs.js';
import { onlineLineFor, orderCode as onlineOrderCode, onlineOrderCheck, parcelOfSeveral, onlineCheckText, CLAIM_PHOTOS, splitTracking } from '../lib/onlineOrders.js';
import { estToday, estDate } from '../lib/format.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { receivingHelpFor, receivingFallback, receivingHelpKey, receivingTourFor } from '../lib/help/receiving.js';
import { useCriteria } from '../lib/useCriteria.js';
import { batchPayoutSummary } from '../lib/payout.js';
import { BatchPayoutCard, LivePayoutChip, useTodayQuotes, liveGrade } from '../components/PayoutAtReceiving.jsx';
import { declaresPerBox, trackKey } from '../lib/postatus.js';

// Lazy-loaded so the barcode library only downloads when the camera is opened.
const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

// Monotonic key source for the cart's React lists (unique among siblings).
let cartKey = 1;

// Shown on the "batch saved" modal when the PO it was received against doesn't add up.
// Reconciliation is shared between warehouse and PH — whoever is standing here can open
// the report and message the supplier, so this states the problem and hands over a link
// rather than assuming an owner.
function ReconcileAlert({ rc, onOpen }) {
  // A store order (one supplier, many stores): said per store, and Kevin's audit settles it.
  if (rc.byStore) {
    return (
      <div className="po-mismatch">
        <div className="po-mismatch-top">
          <b>{rc.poCode} has landed — it doesn’t match the stores’ lists</b>
          <span className="po-flag bad">
            {[rc.storesShort ? `${rc.storesShort} of ${rc.storeCount} stores short` : '', rc.over ? `${rc.over} over` : '',
              rc.untied ? `${rc.untied} not tied to a store` : ''].filter(Boolean).join(' · ') || 'charged over the list'}
          </span>
        </div>
        <p className="muted sm">
          Received {rc.receivedUnits} of {rc.expectedUnits} pairs from {rc.supplierName}. The store-by-store audit is on the order.
        </p>
      </div>
    );
  }
  const parts = [];
  if (rc.shortage) parts.push(`${rc.shortage} short`);
  if (rc.overage) parts.push(`${rc.overage} over`);
  if (rc.wrongSize) parts.push(`${rc.wrongSize} wrong size`);
  if (rc.wrongSku) parts.push(`${rc.wrongSku} not on the PO`);
  return (
    <div className="po-mismatch">
      <div className="po-mismatch-top">
        <b>{rc.poCode} doesn’t match the manifest</b>
        <span className="po-flag bad">{rc.noManifest ? 'No manifest' : parts.join(' · ')}</span>
      </div>
      <p className="muted sm">
        {rc.noManifest
          ? `${rc.receivedUnits} unit${rc.receivedUnits === 1 ? '' : 's'} received with nothing declared — received blind.`
          : `Received ${rc.receivedUnits} of ${rc.expectedUnits} expected units from ${rc.supplierName}.`}
        {' '}Someone needs to tell the supplier — warehouse or PH, whoever gets there first.
      </p>
      {onOpen && (
        <button className="btn sm" onClick={() => onOpen(rc.poId)}>
          <Icon name="reconcile" /> Review &amp; copy the report
        </button>
      )}
    </div>
  );
}

// The online-order twin of ReconcileAlert: the box didn't match what was ordered. The
// refund side lives on Online Orders (counting it in splits a missing pair off as
// "not delivered", refund to chase), so this hands over a link to that order.
function OnlineMismatchAlert({ check }) {
  const { order, summary: { totals } } = check;
  const parts = [];
  if (totals.missing) parts.push(`${totals.missing} short`);
  if (totals.extra) parts.push(`${totals.extra} extra`);
  return (
    <div className="po-mismatch">
      <div className="po-mismatch-top">
        <b>{onlineOrderCode(order.id)} doesn’t match the online order</b>
        <span className="po-flag bad">{parts.join(' · ')}</span>
      </div>
      {totals.parcels > 1 ? (
        <p className="muted sm">
          {totals.extra} pair{totals.extra === 1 ? '' : 's'} saved with this parcel {totals.extra === 1 ? 'is' : 'are'} not on the order
          from {order.store}{order.order_number ? ` #${order.order_number}` : ''}. It is recorded on the batch as an issue for the PH team.
          The order comes in {totals.parcels} parcels: do not count it in until every parcel is here.
        </p>
      ) : (
        <p className="muted sm">
          {totals.received} of {totals.expected} ordered pair{totals.expected === 1 ? '' : 's'} came out of the box
          from {order.store}{order.order_number ? ` #${order.order_number}` : ''}. It’s recorded on the batch as an issue —
          count the order in so a missing pair becomes a refund to chase.
        </p>
      )}
      <ShortParcelTell order={order} summary={check.summary} />
      <a className="btn sm" href={`${typeof window !== 'undefined' && window.location.pathname.startsWith('/ph/') ? '/ph/online-orders' : '/online-orders'}?o=${order.id}`}>Open the order on Online Orders</a>
    </div>
  );
}

// A parcel that came short of its online order: the PH team got it on Telegram as a case, and
// the floor still has to say it to them directly — WhatsApp, with the same photos — because
// the claim against the store starts with that message (owner, 2026-11-18).
function shortParcelMessage(order, summary) {
  const t = summary.totals;
  // Pairs that came but are not what was ordered: another shoe, another size, or one too many.
  const wrong = summary.rows.filter((r) => r.state === 'unexpected' || r.state === 'over')
    .map((r) => `${r.state === 'over' ? r.delta : r.received} × ${r.sku || '?'} US ${r.size}`);
  const head = t.missing && wrong.length ? 'SHORT + WRONG PAIRS' : wrong.length ? 'WRONG PAIRS' : 'SHORT PARCEL';
  return `${head}: ${order.store}${order.order_number ? ` order #${order.order_number}` : ''} (${onlineOrderCode(order.id)}), tracking ${order.tracking_number || '—'}. `
    + (t.parcels > 1 ? `This is one of the order's ${t.parcels} parcels; ${t.received} of the order's ${t.expected} pairs were in it.`
      : `Ordered ${t.expected}, received ${t.received}${t.missing ? `, short by ${t.missing}` : ''}.`)
    + `${wrong.length ? ` Not on the order: ${wrong.join(', ')}.` : ''} Photos of the label, the boxes and the packing slip are attached.`;
}
function ShortParcelTell({ order, summary }) {
  const [copied, setCopied] = useState(false);
  const msg = shortParcelMessage(order, summary);
  return (
    <div className="oo-short-tell" role="note">
      <b>Tell the PH team on WhatsApp now.</b>
      <span className="sm"> Send this message and the same photos you took (label, boxes, packing slip). They use them to claim it from the store.</span>
      <p className="oo-short-msg">{msg}</p>
      <button type="button" className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(msg); setCopied(true); } catch { setCopied(false); } }}>
        {copied ? 'Copied ✓' : 'Copy the message'}
      </button>
    </div>
  );
}

// GS received as men's (receiving.md): the commit payload for one size of a cart line
// that's being received under the men's code. Men's code + size (7Y → 7) on the unit, the
// GS code + size it arrived as kept in originalSku / originalSize. Nothing for a line that
// isn't converted, or a size left as GS.
function asMens(it, r) {
  const m = it.mens;
  if (!m?.sku || (m.skip || []).includes(r.size)) return {};
  return {
    sku: m.sku, size: gsToMensSize(r.size), name: m.name || it.name, image: m.image || it.image,
    colorway: m.colorway || it.colorway, gender: 'Men',
    originalSku: it.sku, originalSize: r.size,
  };
}

export function Receiving({ mode = 'receiving', user = null, navBack, batchContext = null, onBatchDone, onOpenItem, onOpenReconcile, onHome, onSignOut }) {
  const isRescale = mode === 'rescale';
  const isInstore = mode === 'instore';
  const [payCriteria, , , payCriteriaReady] = useCriteria({ onSignOut });
  // No-shipment intake (rescale OR in-store buying): no supplier/buyer/tracking and
  // no Review/Issues steps — a 2-step Details → Items flow. `isRescale` alone still
  // gates the VIN-rescan behaviour; in-store is fresh stock, scanned like receiving.
  const noShipment = isRescale || isInstore;
  // "Box mode": adding a box to an existing OPEN multi-box batch (from Batch Page).
  // Step 1 collects only the box tracking #; finish commits the box (boxCommit).
  const isBoxMode = !noShipment && !!batchContext;
  // Set when CONTINUING an existing (pending) box from the Batch page, rather than
  // adding a brand-new one. Its box_number is what makes the commit reuse that row —
  // `addBatchBox` is find-or-create by number — so scans land in the box the user
  // tapped instead of silently opening box N+1 beside it.
  const boxTarget = isBoxMode ? (batchContext.box || null) : null;
  // The batch's boxes as they stand, so "+ Add box" can propose the next free number AND
  // say what's already recorded. Boxes rarely arrive in order: box 6 of 9 that turns up a
  // day after the rest was silently filed as box 10 (max+1) and stopped matching the label
  // stuck to it — the number has to be the warehouse's call, not a counter's.
  const [batchBoxes, setBatchBoxes] = useState(null);
  const [newBoxNumber, setNewBoxNumber] = useState('');
  // The labels of the order this batch is being received against, if any. The tracking
  // number on the carton says WHICH box it is; the number a person picks while unpacking
  // is a guess, and that guess is what filed box 6 of 9 as "box 10".
  const [poLabels, setPoLabels] = useState(null);
  const [poCostLines, setPoCostLines] = useState(null); // box mode: the PO's lines, for cost only
  const [boxPoId, setBoxPoId] = useState(null);         // box mode: that PO's id, for its supplier's cost stack
  const [boxPo, setBoxPo] = useState(null);             // box mode: that PO's { po, stores } — is it a store order
  // What is ALREADY in the box being continued. A reopened box keeps its pairs —
  // `commitBoxItems` only ever appends — but the Items step opened empty, so a row
  // reading "11 items" led straight to a cart saying "0 units". From the floor that
  // reads as "reopening wiped the box", and worse, it leaves nothing to check the pair
  // in your hand against: the same pair gets scanned a second time, or skipped because
  // somebody assumed it was already in. Never re-committed — these units exist, with
  // their own VINs, and re-committing them would double the box — but each one is
  // fixable in place (Edit box, below).
  const [boxExisting, setBoxExisting] = useState(null);
  const [showExisting, setShowExisting] = useState(true);
  // Grouped the way the cart is — shoe, then size — so the two lists can be read
  // against each other at a glance.
  const boxExistingGroups = useMemo(() => {
    const m = new Map();
    for (const it of boxExisting || []) {
      const k = `${it.sku || ''}|${it.name || ''}`;
      if (!m.has(k)) m.set(k, { key: k, name: it.name, sku: it.sku, units: [], sizes: new Map() });
      const g = m.get(k);
      g.units.push(it);
      const sz = it.size || '—';
      if (!g.sizes.has(sz)) g.sizes.set(sz, []);
      g.sizes.get(sz).push(it);
    }
    return [...m.values()].map((g) => ({
      ...g,
      sizes: [...g.sizes.entries()].map(([size, units]) => ({ size, qty: units.length, units })).sort((a, b) => compareSizes(a.size, b.size)),
    }));
  }, [boxExisting]);
  // EDIT BOX (2026-09-23). The pairs already in a reopened box used to be read-only here,
  // so a wrong size, a wrong style code or one pair too many could only be fixed by
  // hunting each VIN down on Inventory. The three fixes that already exist for a unit —
  // size, style code, remove to the Deleted archive — now open straight off this list,
  // each one the same dialog and the same endpoint Inventory uses (so the same guards:
  // a sold/shipped pair can't be removed, a listed one is corrected and PH is told).
  // Adding is what scanning already does.
  const [boxSizeFix, setBoxSizeFix] = useState(null);   // a unit — opens SizeEditModal on its group
  const [boxSkuFix, setBoxSkuFix] = useState(null);     // a unit — opens SkuEditModal on the whole shoe
  const [boxRemove, setBoxRemove] = useState(null);     // { name, sku, units }
  const [boxEditNote, setBoxEditNote] = useState('');
  function reloadBoxExisting() {
    if (!isBoxMode || !boxTarget) return Promise.resolve();
    return api.batchFull(batchContext.id)
      .then((r) => setBoxExisting((r.items || []).filter((it) => String(it.box_id) === String(boxTarget.id))))
      .catch((e) => { if (e.unauthorized) onSignOut(); });
  }
  const boxEdited = (text) => { setBoxEditNote(text); reloadBoxExisting(); };
  useEffect(() => {
    if (!isBoxMode) return;
    let cancelled = false;
    api.batchFull(batchContext.id).then((r) => {
      if (cancelled) return;
      setFinishedBatch(r.batch && r.batch.status !== 'open' ? { id: r.batch.id, code: r.batch.batch_code } : null);
      // What is already in the box being continued — and [] for a box that isn't in the
      // batch yet, which is a real answer ("nothing"), not a missing one.
      const mine = boxTarget
        ? (r.items || []).filter((it) => String(it.box_id) === String(boxTarget.id))
        : [];
      setBoxExisting(mine);
      if (!boxTarget) {
        const list = r.boxes || [];
        setBatchBoxes(list);
        const next = list.reduce((n, b) => Math.max(n, Number(b.box_number) || 0), 0) + 1;
        setNewBoxNumber((v) => v || String(next));
      }
      if (r.batch?.po_id) {
        setBoxPoId(Number(r.batch.po_id));
        api.poGet(Number(r.batch.po_id))
          .then((po) => {
            if (cancelled) return;
            setPoLabels(po.boxes || []);
            setBoxPo({ po: po.po || po, stores: po.stores || [] });
            // The lines carry what the supplier said each size cost, so a box added
            // later inherits it too.
            setPoCostLines(po.lines || []);
            // …and the order itself, so THIS box gets the supplier's list to check the
            // carton against. It is set directly rather than through `applyPo`, which
            // also re-runs the Step-1 prefill (supplier, tag, a box slot per label) —
            // that belongs to starting a shipment, not to continuing one.
            // Only for a box with nothing in it yet: see `boxModePo`.
            if (!mine.length) setReceivingPo({ po: po.po || po, boxes: po.boxes || [], lines: po.lines || [], stores: po.stores || [] });
          })
          .catch(() => { /* fall back to the typed number */ });
      }
    }).catch(() => { /* the field still accepts a number typed by hand */ });
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const today = estToday();
  const [tab, setTab] = useState('intake');   // 'intake' | 'recent'
  const [step, setStep] = useState(1);         // receiving: 1 shipment·2 items·3 review·4 issues | rescale: 1 details·2 items

  const [header, setHeader] = useState({
    // Continuing an existing pending box: start from ITS tracking number, so a
    // re-scan/edit is a deliberate act rather than the field silently blanking it.
    buyer: 'stickballman12', supplier: '', tracking: batchContext?.box?.tracking_number || '', noTracking: false, dateReceived: today,
    defaultCost: '', notes: '', specialRules: '', origin: isInstore ? '' : 'returned', originOther: '',
    batchTag: '', expectedBoxes: '1', // V6 Feature 7: >1 → open multi-box batch
    // "Did this package come with a manifest?" — null until answered. A shipment
    // received WITHOUT one is flagged for an audit against its tracking number's order.
    manifestReceived: null,
    // Where this is being received (src/lib/inboundSites.js). Blank until picked — required on
    // a shipment; kept after a commit, because a person stays in one place for a shift.
    inboundSite: '',
    // 'some' whenever Pre-sell is ticked (per-shoe checkboxes, every shoe ticked to start),
    // null otherwise. 'all' is no longer offered, but batches received with it keep it.
    preSellScope: null,
  });
  // The reason stored on the batch: the custom text when "Other" is picked.
  const effectiveOrigin = header.origin === 'other'
    ? (String(header.originOther || '').trim() || 'Other')
    : header.origin;
  const setH = (k, v) => setHeader((h) => ({ ...h, [k]: v }));
  // Is this a shipment where only SOME shoes are spoken for? In box mode the answer
  // belongs to the batch (it was given on Step 1 of the first box and every later box
  // has to obey it), which is why `pre_sell_scope` rides along on every batch row.
  const preSellSome = isBoxMode
    ? (batchContext?.pre_sell === true && batchContext?.pre_sell_scope === 'some')
    : (!noShipment && header.preSell === true && header.preSellScope === 'some');
  // "No tracking number" clears whatever was typed. The checkbox and the field must
  // never disagree about what this shipment had — the server drops the field when the
  // flag is set, so a value left on screen would be a lie about what got recorded.
  const setNoTracking = (v) => setHeader((h) => ({ ...h, noTracking: v, tracking: v ? '' : h.tracking }));

  // The label this carton's tracking number belongs to, if it's one of the order's.
  // Alphanumeric only — the server's matcher is the same rule (store-orders-plan §8b).
  const normTrack = trackKey;
  const trackedLabel = React.useMemo(() => {
    const t = normTrack(header.tracking);
    if (!t || !poLabels?.length) return null;
    return poLabels.find((l) => normTrack(l.tracking_number) === t) || null;
  }, [header.tracking, poLabels]);
  // Follow the label as soon as it's known. Not locked — the field stays editable, because
  // a parcel can be re-taped with the wrong label and the person holding it can see that.
  const lastMatched = useRef(null);
  useEffect(() => {
    const n = trackedLabel?.box_number;
    if (n == null || lastMatched.current === Number(trackedLabel.id)) return;
    lastMatched.current = Number(trackedLabel.id);
    setNewBoxNumber(String(n));
  }, [trackedLabel]);
  // The box already recorded under the number being typed, if any.
  const boxAtNumber = (batchBoxes || []).find((b) => Number(b.box_number) === Number(newBoxNumber)) || null;

  // V6 PO Phase 2: receive a shipment against a purchase order. When set, Step 1 is
  // pre-filled from the PO (supplier, tag, each label → a box slot) and the commit
  // links the batch back via poId (server flips the PO to 'receiving').
  const [receivingPo, setReceivingPo] = useState(null); // { po, boxes, lines }
  const [showPoPicker, setShowPoPicker] = useState(false);
  // The supplier's cost stack for THIS shipment (api presetForShipment): the PO's
  // supplier account first, else the supplier name picked in Step 1. It turns the PO's
  // shelf prices into landed costs. Debounced — "Custom…" supplier names are typed.
  const [costPreset, setCostPreset] = useState(null);
  const costPoId = receivingPo?.po?.id ?? boxPoId ?? null;
  const costSupplier = isBoxMode ? (batchContext?.supplier_name || '') : String(header.supplier || '').trim();
  useEffect(() => {
    if (noShipment || (!costPoId && !costSupplier)) { setCostPreset(null); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      api.presetForShipment({ poId: costPoId, supplier: costSupplier })
        .then((r) => { if (live) setCostPreset(r.preset || null); })
        .catch(() => { if (live) setCostPreset(null); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [noShipment, costPoId, costSupplier]);
  const [poSuggest, setPoSuggest] = useState(null);     // { code, tracking, data } — a typed/scanned tracking matched an open PO
  const poSuggestDismiss = useRef(new Set());           // trackings the user chose to receive plainly
  const emptyBoxAck = useRef(false);                    // "yes, this PO box really is empty" — see goStep3
  const saveKey = useRef(commitKeyHolder());            // one-time save code — src/lib/commitKey.js
  // Clearing a manifest row that holds SCANNED pairs — asked, not done. The tick sits a
  // thumb's width from the stepper on a phone, and un-ticking used to zero the row
  // silently, throwing away pairs somebody had physically scanned.
  const [clearAsk, setClearAsk] = useState(null); // { item, size, scanned }
  // A store-order box whose number and label disagree (add-box 409): the reason, and the
  // person's "receive it not tied to a store" answer for the retry.
  const [untieAsk, setUntieAsk] = useState(null);
  // The batch this box goes into is already FINISHED ({ id, code }): said on step 1 with a
  // Reopen button, before anything is scanned. It used to surface only at Submit — "This
  // batch is already finished — reopen it to add a box" — with every pair of the box
  // already scanned and no way forward on that screen (Jadielys, 2026-12-17: the box was
  // then received as a separate batch, off its order).
  const [finishedBatch, setFinishedBatch] = useState(null);
  const [reopening, setReopening] = useState(false);
  const [reopenAsk, setReopenAsk] = useState(null);   // the same refusal, met at Submit
  // True while the active batch is the one an ORDER brought with it (applyPo's resume). That
  // batch — and whether it is finished — belongs to that order: picking another order, or
  // unlinking, must drop both, or the next box would go into (or be blocked by) the wrong batch.
  const poBatchRef = useRef(false);
  // Which order pick is the current one: a batch read that answers AFTER another order was
  // picked (or the order unlinked) is the earlier order's, and must not land on this one.
  const poPickRef = useRef(0);
  const dropPoBatch = () => {
    poPickRef.current += 1;
    if (poBatchRef.current) { poBatchRef.current = false; setActiveBatch(null); } setFinishedBatch(null); };
  const untieOk = useRef(false);
  function applyPo(data) {
    const boxes = data.boxes || [];
    dropPoBatch();   // the previous order's batch is not this order's
    setReceivingPo(data);
    // Make the PO's supplier selectable so the <select> doesn't show blank when it
    // isn't in the seeded list (the batch still commits with this supplier).
    setSupplierOptions((opts) => (opts.includes(data.po.supplier_name)
      ? opts : [...opts, data.po.supplier_name].sort((a, b) => a.localeCompare(b))));
    setHeader((h) => ({
      ...h,
      supplier: data.po.supplier_name || h.supplier,
      batchTag: data.po.tag_code || h.batchTag,
      tracking: '',
      // The tick is hidden on a PO receive, so one made BEFORE the order was picked could not be
      // undone - and it waived the label photo and showed every box as "No tracking number".
      noTracking: false,
      expectedBoxes: String(Math.max(1, boxes.length)),
      // An order whose manifest is already in the app answers the question itself —
      // the checklist on the next step IS the manifest. Still changeable: a PO can be
      // raised with no lines at all, and that one is a blind receive like any other.
      manifestReceived: (data.lines || []).length > 0 ? true : h.manifestReceived,
    }));
    // Every label becomes a box slot — receiving each is a manifest checklist. The slot
    // takes the LABEL'S number, not its position in the list: box 4 of the batch has to be
    // the box the supplier's label 4 is stuck to, or nothing downstream lines up.
    setBoxSlots(boxes.map((b, i) => ({
      tracking: b.tracking_number || '', status: 'pending', boxNumber: Number(b.box_number) || i + 1, itemCount: 0, poBoxId: Number(b.id), boxId: null,
      kind: b.kind || 'original', labelTracking: b.tracking_number || '', ...storeOf(data, b), ...courierOf(b),
    })));
    setShowPoPicker(false);
    // Resume: if this PO already has a linked receiving batch (returned/refreshed
    // mid-receive), load it so received boxes show done and we REUSE that batch —
    // ensureBatch won't create a duplicate, and received boxes can't be re-added.
    if (data.po.received_batch_id) {
      const pick = poPickRef.current;
      api.batchFull(data.po.received_batch_id).then((r) => {
        if (pick !== poPickRef.current) return;   // another order was picked meanwhile
        if (!r?.batch) return;
        setActiveBatch({ id: r.batch.id, batchCode: r.batch.batch_code });
        poBatchRef.current = true;
        setFinishedBatch(r.batch.status !== 'open' ? { id: r.batch.id, code: r.batch.batch_code } : null);
        // The shipment's pre-sell answer was given on its first box and belongs to the
        // batch. A fresh session resuming the order must take it over — otherwise box 2
        // of a pre-sell shipment defaults every shoe to ordinary stock.
        // BOTH ways: a tick left on from before this order was picked must not hold an
        // ordinary shipment's next box either. Shoes already on the sheet follow only when
        // the answer actually changed — a late read must not undo ticks made by hand.
        {
          const on = r.batch.pre_sell === true;
          const scope = on ? (r.batch.pre_sell_scope === 'some' ? 'some' : 'all') : null;
          const some = scope === 'some';
          setHeader((h) => {
            const was = h.preSell === true && h.preSellScope === 'some';
            if (was !== some) setItems((arr) => arr.map((it) => ({ ...it, preSell: some })));
            return { ...h, preSell: on, preSellScope: scope };
          });
        }
        const byNum = new Map((r.boxes || []).map((b) => [Number(b.box_number), b]));
        setBoxSlots(boxes.map((b, i) => {
          const num = Number(b.box_number) || i + 1;
          const bb = byNum.get(num);
          return {
            tracking: b.tracking_number || '', poBoxId: Number(b.id), boxNumber: num,
            kind: b.kind || 'original', boxId: bb ? Number(bb.id) : null,
            labelTracking: b.tracking_number || '', ...storeOf(data, b),
            status: bb?.status === 'received' ? 'received' : 'pending',
            itemCount: bb?.item_count ?? 0,
            // The PO's own row is the fresher source here: the batch box only carries
            // what listBatchBoxes matched by number, and on a PO receive both describe
            // the same parcel.
            ...courierOf(b, bb),
          };
        }));
      }).catch((e) => {
        if (e?.unauthorized) return onSignOut();
        if (pick !== poPickRef.current) return;   // the failed read was an earlier order's
        // NOT "treat as fresh": this order already has an open batch, and what was said
        // about it on its first box (pre-sell or not, which boxes are done) could not be
        // read. Receiving on would guess — and a pre-sell shipment guessed ordinary lists
        // somebody's order. Unlink it and say so; picking the order again retries.
        setReceivingPo(null); setBoxSlots([]); setActiveBatch(null); setFinishedBatch(null); poBatchRef.current = false;
        // A box opened in the moment before this failed goes with it: its cart was built
        // on an answer that could not be read, and must not be saved to some other batch.
        setActiveSlot(null); setItems([]); resetScanState(); setStep(1);
        setError(`Couldn’t load what has already been received on ${data.po.po_code || 'this order'} — check the connection and pick the order again.`);
      });
    }
  }
  const clearPo = () => { dropPoBatch(); setReceivingPo(null); }; // unlink; keep whatever's typed
  // A STORE order (one supplier, many stores): each label is one store's box, and which
  // store a pair came from is decided by the label its box is received from
  // (docs/store-orders-plan.md §4.4). The slot carries the store so the box line can say it.
  const isStorePo = (receivingPo || boxPo)?.po?.by_store === true;
  function storeOf(data, b) {
    const st = (data?.stores || []).find((x) => Number(x.id) === Number(b?.po_store_id));
    return { storeId: b?.po_store_id != null ? Number(b.po_store_id) : null, storeName: st?.name || null };
  }

  // Courier status for a box slot. The warehouse is the team physically waiting for
  // the carton, and until now "where is box 3" meant opening the purchase order. Read
  // only — the 17TRACK webhook writes it; nothing is fetched or registered from here.
  const courierOf = (...srcs) => {
    const src = srcs.find((x) => x && (x.tracking_status || x.last_checkpoint
      || x.tracking_sub_status || x.tracking_events?.length)) || {};
    return {
      carrier: src.carrier || null,
      tracking_status: src.tracking_status || null,
      tracking_sub_status: src.tracking_sub_status || null,
      tracking_sub_status_descr: src.tracking_sub_status_descr || null,
      last_checkpoint: src.last_checkpoint || null,
      tracking_events: Array.isArray(src.tracking_events) ? src.tracking_events : null,
    };
  };

  // Receive-against-PO = a per-box manifest checklist built from the PO's expected
  // lines for that label (grouped one item per SKU, one row per size).
  //
  // Every row starts UNCHECKED (qty 0), not at the expected qty: the checklist is the
  // guide for what's actually being pulled out of the box, so you tick a size as the
  // pair comes out. Pre-checking made "I received everything" the default and turned
  // the screen into something you skim past — a shortage only got caught if someone
  // remembered to untick it.
  const manifestLinesFor = (poBoxId) => (poBoxId == null ? []
    : (receivingPo?.lines || []).filter((l) => Number(l.po_box_id) === Number(poBoxId)));
  // A WHOLE-ORDER (Path C) PO declares one list against the purchase, not per label — so
  // every label legitimately has an empty checklist and everything comes out of the box
  // "unexpected". Without knowing that, the screen chips every single pair "not on PO"
  // for the entire job and reads as if the whole shipment were a surprise. The SKUs that
  // ARE on the order-level list are what tells the two apart.
  // Pure Path C only: on 'order+box' every label DOES carry its own checklist (the
  // buyer packed it), so the screen behaves exactly as it does for any supplier order.
  const isWholeOrderPo = receivingPo?.po ? !declaresPerBox(receivingPo.po) : false;
  const orderManifestSkus = React.useMemo(() => new Set(
    (receivingPo?.lines || []).filter((l) => l.po_box_id == null)
      .map((l) => String(l.sku || '').toUpperCase().replace(/[\s-]/g, '')),
  ), [receivingPo]);
  const orderSkusRef = useRef(orderManifestSkus); orderSkusRef.current = orderManifestSkus;
  // T-1286 — a packing slip that is wrong box by box. A pair the supplier listed for box 3
  // that comes out of box 7 is ON the order; chipping it "Overage · not on PO" is false,
  // and on a shipment packed off a bad slip it is false for half of every box. So know
  // which OTHER labels of this order list each SKU, and say that instead.
  const skuBoxes = React.useMemo(() => {
    const numOf = new Map((receivingPo?.boxes || []).map((b) => [Number(b.id), Number(b.box_number)]));
    const m = new Map();
    for (const l of receivingPo?.lines || []) {
      if (l.po_box_id == null || !numOf.has(Number(l.po_box_id))) continue;
      const k = String(l.sku || '').toUpperCase().replace(/[\s-]/g, '');
      if (!k) continue;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k).add(numOf.get(Number(l.po_box_id)));
    }
    return m;
  }, [receivingPo]);
  function buildManifestItems(poBoxId) {
    const bySku = new Map();
    for (const l of manifestLinesFor(poBoxId)) {
      const key = l.sku || `?${l.id}`;
      if (!bySku.has(key)) bySku.set(key, {
        key: cartKey++, name: l.name || l.sku || 'Unknown', sku: l.sku || '', image: '',
        source: 'manual', upc: l.upc || '', gender: l.gender || null, colorway: l.colorway || null,
        withBox: true, expected: true, preSell: preSellSome, sizes: [],
      });
      // On an EMPTY-BOX order a line is a size AND a carton, so both ride on the row —
      // the same shoe in a 13x9x5 and a 15x10x6 is two things to count, not one.
      // The UPC rides on the SIZE row, never on the shoe: one UPC identifies one
      // size's box, and a manifest line is exactly that. Grouping the lines by SKU
      // and keeping the first line's code would stamp size 8.5's barcode on all of
      // them (see the size-row `upc` in bumpSize/rapidScan for the same rule).
      bySku.get(key).sizes.push({
        key: cartKey++, size: String(l.size), dimensions: l.dimensions || null,
        upc: l.upc || '', qty: 0, expectedQty: l.qty_expected, vins: [],
      });
    }
    return [...bySku.values()];
  }
  // The row a hand last put a pair on — a scan hit, a tick, or a step up. The next
  // sticker lands HERE, not on the first short row in display order: the person is
  // holding that sticker over that shoe, whichever order the box came out in.
  const lastHitRef = useRef(null);   // { itemKey, sizeKey }
  // The pair JUST scanned or counted, alive only until the next action. On a pre-sell
  // shipment a pre-sell pair needs no 1ID — but a 1ID scanned straight after the shoe
  // says "this one was NOT pre-sold" and goes on exactly that pair (pre-sell.md).
  // While a scan's lookup is still out it is `{ lineKey, pending: true }`: the newest
  // scan owns the next sticker, whatever order the catalogue answers in.
  const lastPairRef = useRef(null);  // { itemKey, sizeKey, lineKey? } | { lineKey, pending }
  // Bumped by everything a person does to the cart (a scan, a tick, a count, Undo…). A
  // 1ID the server refuses a moment later is only re-aimed at its pair if this has not
  // moved — otherwise something was said since, and that stands.
  const actionSeqRef = useRef(0);
  const pendingChecksRef = useRef(new Set());   // sticker checks still out — awaited before a commit
  const queuedRef = useRef(new Map());   // shoe scan (lineKey) -> the 1ID held on it while its lookup is out
  const recentBindsRef = useRef([]);    // 1IDs put on a moment ago that the cart mirror may not show yet
  // `scanDelta` is how the row's SCANNED count moves: +1 when a scan lands on it, -1
  // when that scan is undone, 0 for the stepper / the number box / the tick.
  //
  // Why the row keeps the number at all: a tick and a scan write the same figure but
  // are not the same claim. Ticking a row expecting three says "all three are here" in
  // one tap; three scans are three pairs that were each in a hand. Brent's reason for
  // checking a PO box is to verify the pre-listed items against what is physically in
  // the carton — and if the two look identical afterwards, the sheet cannot tell him
  // which pairs were actually seen (docs/context/purchase-orders.md).
  const setSizeQty = (itemKey, sizeKey, qty, { scanDelta = 0 } = {}) => setItems((arr) => arr.map((it) => (it.key !== itemKey ? it : {
    ...it,
    sizes: it.sizes.map((s) => {
      if (s.key !== sizeKey) return s;
      const q = Math.max(0, parseInt(qty, 10) || 0);
      if (q > (Number(s.qty) || 0)) { lastHitRef.current = { itemKey, sizeKey }; lastPairRef.current = { itemKey, sizeKey }; }
      else if (q < (Number(s.qty) || 0)) lastPairRef.current = null;   // the pair just counted may be the one taken back
      // Clamped to the count: stepping a row down below what was scanned can only mean
      // those pairs went back in the box.
      const scanned = Math.max(0, Math.min(q, (Number(s.scanned) || 0) + scanDelta));
      // Never hold more 1ID stickers than pairs: unticking a size (or stepping it
      // down) hands the sticker back so it can be scanned onto the pair it is
      // actually on. Trimming from the end drops the last one scanned.
      return { ...s, qty: q, scanned, vins: (s.vins || []).slice(0, q) };
    }),
  })));
  // Reserve real VINs for the current manifest counts so every received unit shows
  // its VIN on Review and can be flagged with a per-shoe defect (parity with the
  // scan flow). Reserves only the shortfall; trims extras when a count drops.
  async function ensureManifestVins() {
    let need = 0;
    // Raw 1ID mode + a pre-sell shoe: its pairs take no sticker, and a system number
    // minted into the slot would leave a 1ID scanned later nowhere to go.
    const skip = (it) => rawVinsRef.current && preSellHeld(it);
    for (const it of items) for (const s of it.sizes) {
      if (skip(it)) continue;
      need += Math.max(0, (Math.max(0, Number(s.qty) || 0)) - (s.vins?.length || 0));
    }
    let pool = [];
    if (need > 0) {
      try { const res = await api.reserveVins(need, header.dateReceived); pool = res.vins || []; }
      catch (e) { if (e.unauthorized) { onSignOut(); return false; } /* else server assigns on commit */ }
    }
    let idx = 0;
    setItems((arr) => arr.map((it) => (skip(it) ? it : {
      ...it,
      sizes: it.sizes.map((s) => {
        const q = Math.max(0, Number(s.qty) || 0);
        let vs = (s.vins || []).slice(0, q);
        while (vs.length < q && idx < pool.length) vs = [...vs, pool[idx++]];
        return { ...s, vins: vs };
      }),
    })));
    return true;
  }

  // Add-new-supplier modal (Feature 1): type a vendor → it's appended to the
  // dropdown and selected for this session (persisted to the DB on commit).
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [newSupplier, setNewSupplier] = useState('');
  function saveNewSupplier() {
    const name = newSupplier.trim();
    if (!name) return;
    const existing = supplierOptions.find((s) => s.toLowerCase() === name.toLowerCase());
    if (existing) setH('supplier', existing); // already in the list — just select it
    else { setSupplierOptions((opts) => [...opts, name].sort((a, b) => a.localeCompare(b))); setH('supplier', name); }
    setShowAddSupplier(false);
    setNewSupplier('');
  }
  // Add-new-location modal ("Inbounding from"). Unlike a supplier, the place is saved the
  // moment it is added (POST /api/inbound-sites), so it is kept even if this receive is
  // abandoned; then it is selected. The same name again (any letter case) selects the saved one.
  const inboundSiteOptions = useInboundSites();
  const [showAddSite, setShowAddSite] = useState(false);
  const [newSite, setNewSite] = useState('');
  const [siteBusy, setSiteBusy] = useState(false);
  const [siteError, setSiteError] = useState('');
  const [renameSiteKey, setRenameSiteKey] = useState(null);   // null = adding a new place; a key = renaming that one
  async function saveNewSite() {
    const label = newSite.replace(/\s+/g, ' ').trim();
    if (label.length < 2 || siteBusy) return;
    setSiteBusy(true); setSiteError('');
    try {
      const r = renameSiteKey ? await api.renameInboundSite(renameSiteKey, label) : await api.addInboundSite(label);
      setInboundSites(r.sites);            // the dropdown has it before it is selected
      setH('inboundSite', r.site.key);
      setShowAddSite(false); setNewSite('');
    } catch (e) {
      if (e.unauthorized) { onSignOut?.(); return; }
      setSiteError(e.message || 'Could not save the location. Try again.');
    } finally { setSiteBusy(false); }
  }
  // Supplier dropdown options: seeded list + auto-saved custom names (Feature 1).
  // Falls back to the static SUPPLIERS constant if the fetch fails.
  const [supplierOptions, setSupplierOptions] = useState(SUPPLIERS);
  // Duplicate-tracking alert (Feature 8): the batch_code/id a typed tracking #
  // already belongs to. Non-blocking — proceeding flags the new batch.
  const [dupBatch, setDupBatch] = useState(null);  // { code, id } | null

  useEffect(() => {
    if (noShipment) return undefined;
    let cancelled = false;
    api.suppliers()
      .then(({ suppliers }) => { if (!cancelled && suppliers?.length) setSupplierOptions(suppliers); })
      .catch(() => { /* keep the static fallback */ });
    return () => { cancelled = true; };
  }, [isRescale]);

  // Debounced duplicate-tracking check as the tracking number is typed/scanned.
  useEffect(() => {
    if (noShipment) { setDupBatch(null); return undefined; }
    const t = String(header.tracking || '').trim();
    if (!t) { setDupBatch(null); return undefined; }
    let cancelled = false;
    const id = setTimeout(() => {
      // Box mode adds a box to an EXISTING batch — that batch's own boxes aren't "before".
      api.checkTracking(t, batchContext?.id || null)
        .then(({ exists, batchCode, batchId, supplier, waitingBox, poCode }) => { if (!cancelled) setDupBatch(exists ? { code: batchCode, id: batchId, supplier, waitingBox: waitingBox ?? null, poCode: poCode || null } : null); })
        .catch(() => { /* ignore — warning is best-effort */ });
    }, 500);
    return () => { cancelled = true; clearTimeout(id); };
  }, [header.tracking, isRescale]);

  // "Receive against PO-…" on the waiting-box warning: the same switch the PO suggestion
  // offers, still there after somebody tapped "No, plain receive" on it.
  const [dupOpening, setDupOpening] = useState(false);
  async function openDupPo() {
    setDupOpening(true); setError('');
    try {
      const data = await api.poLookup(String(header.tracking || '').trim());
      if (data?.po) { applyPo(data); setPoSuggest(null); } else setError('Could not open that purchase order — use “Receive against a purchase order” above.');
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError('Could not open that purchase order — use “Receive against a purchase order” above.');
    } finally { setDupOpening(false); }
  }

  // --- In-receiving multi-box builder (Feature 7 UX) ------------------------
  // When "Boxes expected" > 1, the box list renders INLINE on step 1 (the main
  // receiving page): one row per box with its own tracking # + "Add items".
  // The OPEN batch is created lazily on the first box commit, then each box
  // commits independently — progress is always saved/resumable.
  const [activeBatch, setActiveBatch] = useState(null); // { id, batchCode } once created
  const [boxSlots, setBoxSlots] = useState([]);          // [{ tracking, status, boxNumber, itemCount }]
  const [activeSlot, setActiveSlot] = useState(null);    // index being scanned; null = box list (step 1)
  const [trackingSlot, setTrackingSlot] = useState(null); // which box the tracking scanner targets (null = header)
  const setSlotTracking = (i, v) => setBoxSlots((s) => s.map((x, idx) => (idx === i ? { ...x, tracking: v } : x)));
  // Derived (declared early so the Back-button effect below can depend on them).
  const expectedBoxesNum = Math.max(1, parseInt(header.expectedBoxes, 10) || 1);
  // Receiving against a PO always uses the per-box (box-list) flow — even a
  // single-label PO — so every label goes through its manifest checklist.
  //
  // BOX MODE COUNTS TOO (2026-09-23). It used to be excluded outright, and the cost was
  // exactly what the note in purchase-orders.md predicted: box 1 gets the supplier's
  // list to check the carton against, and box 2 — added later from the Batch page, which
  // is how any box that arrives a day after the rest is received — gets a bare scan
  // field and no list at all. Same order, same label, same manifest; the only difference
  // was which screen it was reached from.
  //
  // Only for a box that is still EMPTY. A reopened box already holds pairs that are NOT
  // in this cart, so a checklist here would score 0 received against a box with eleven in
  // it — and seeding the rows from them would re-commit pairs that already have VINs.
  // Those keep the plain scan flow, with their contents listed above it.
  const boxModePo = isBoxMode && !!receivingPo && (boxExisting == null ? false : boxExisting.length === 0);
  const isPoReceive = !!receivingPo && !noShipment && (!isBoxMode || boxModePo);
  // Receiving a shipment of EMPTY shoe boxes. It is the same wizard, the same labels and
  // the same per-box commit — what changes is that nobody scans two hundred identical
  // cartons, so step 2 is the manifest as a counting checklist and nothing here mints a
  // sticker, asks for a photo, or offers a "with box" toggle.
  const isBoxesPo = isPoReceive && receivingPo?.po?.order_kind === 'boxes';
  // In box mode there is no box LIST — there is one box, the one this screen was opened
  // for. It stands in for a slot so the manifest checklist, the scan bar and the review
  // summary can read it exactly as they read a slot in the box-list flow. Which label it
  // is comes from the carton's tracking number first (the number IS the label) and its
  // box number second.
  const boxModeSlot = React.useMemo(() => {
    if (!isBoxMode) return null;
    const tracking = boxTarget?.tracking_number || header.tracking || '';
    const num = boxTarget?.box_number ?? (Number(newBoxNumber) || null);
    const labels = poLabels || [];
    const byTracking = labels.find((l) => normTrack(l.tracking_number) && normTrack(l.tracking_number) === normTrack(tracking)) || null;
    const label = byTracking
      || (num != null ? labels.find((l) => Number(l.box_number) === Number(num)) : null)
      || null;
    // `tiedLabelId` is only a label the carton's NUMBER says it is — a label guessed from the
    // typed box number is good enough for a checklist, never for saying whose box it is.
    return { boxNumber: num, tracking, poBoxId: label?.id ?? null, kind: label?.kind || null,
      tiedLabelId: byTracking ? Number(byTracking.id) : null,
      ...storeOf(receivingPo || boxPo, byTracking) };
  }, [isBoxMode, boxTarget, header.tracking, newBoxNumber, poLabels, receivingPo, boxPo]);
  const activeBox = isBoxMode ? boxModeSlot : boxSlots[activeSlot];
  // Does the box being scanned have a list to TICK OFF?
  //
  // Raw-1ID mode on a PO shows a sticker-only bar, because the pair is already on the
  // supplier's per-label list: you tick the size as it comes out of the box, then scan
  // its 1ID. That is two beats, not three, and it is faster.
  //
  // It assumes the label HAS a list. Two real orders don't:
  //   · a WHOLE-ORDER manifest (Path C) — one list for the whole purchase, so every
  //     label legitimately has an empty checklist;
  //   · a per-box order where this particular label was never declared (received blind).
  // On those there is nothing to tick, so the sticker bar has no row to bind to and the
  // shoe cannot be scanned at all — the warehouse is locked out of the flow they use
  // every day. Fall back to the normal two-beat bar: scan the shoe, then its 1ID.
  const activeBoxLines = (isBoxMode || activeSlot != null) && isPoReceive
    ? manifestLinesFor(activeBox?.poBoxId).length : 0;
  const poBoxHasChecklist = isPoReceive && activeBoxLines > 0;
  // Read inside async scan handlers, which close over the render they were created in.
  const poBoxHasChecklistRef = useRef(poBoxHasChecklist);
  poBoxHasChecklistRef.current = poBoxHasChecklist;
  const isMultiBoxNew = !noShipment && !isBoxMode && (expectedBoxesNum > 1 || isPoReceive);
  // Duplicate tracking per BOX (receiving.md, "Duplicate tracking numbers"). The header
  // check above only ever covered a single-box receive, so a multi-box one — Foot Locker's
  // two packages under one number — went in without a word. Two kinds: a number an
  // earlier receive already used (asked of the server, its own open batch excluded), and
  // two boxes of THIS receive carrying the same number (compared here). Warn, never block:
  // the server logs it when the box is submitted either way.
  const slotKey = trackKey;
  const [slotDup, setSlotDup] = useState({}); // key → { code, supplier } | null
  useEffect(() => {
    if (!isMultiBoxNew || header.noTracking) return undefined;
    const todo = [...new Set(boxSlots.map((s) => slotKey(s.tracking)).filter((k) => k.length >= 6 && !(k in slotDup)))];
    if (!todo.length) return undefined;
    const id = setTimeout(() => {
      for (const k of todo) {
        api.checkTracking(k, activeBatch?.id)
          .then((r) => setSlotDup((m) => ({ ...m, [k]: r.exists ? { code: r.batchCode, supplier: r.supplier, waitingBox: r.waitingBox ?? null, poCode: r.poCode || null } : null })))
          .catch(() => { /* best-effort, like the header check */ });
      }
    }, 500);
    return () => clearTimeout(id);
  }, [boxSlots, activeBatch?.id, isMultiBoxNew, header.noTracking]); // eslint-disable-line react-hooks/exhaustive-deps
  const slotWarning = (i) => {
    const k = slotKey(boxSlots[i]?.tracking);
    // A store order's box is its label: a number that isn't the label's is the wrong box
    // (or a store's own label on a box that had none, which is fine). Said here, before
    // anything is scanned; the server refuses it at submit either way.
    const own = slotKey(boxSlots[i]?.labelTracking);
    if (isStorePo && k && own && k !== own) {
      const other = boxSlots.find((s, j) => j !== i && slotKey(s.labelTracking) === k);
      return other
        ? `That is box ${other.boxNumber}'s label${other.storeName ? ` (${other.storeName})` : ''} — open that box instead.`
        : `Not this box's label (${boxSlots[i].labelTracking}). On a store order each box is received from its own label.`;
    }
    if (k.length < 6 || header.noTracking) return null;
    const twin = boxSlots.findIndex((s, j) => j !== i && slotKey(s.tracking) === k);
    if (twin >= 0) return `Same tracking number as box ${Number(boxSlots[twin].boxNumber) || twin + 1} — two packages under one number. It will be logged.`;
    const d = slotDup[k];
    // A box of another batch that is still WAITING (nothing received on it): not a
    // duplicate yet — it becomes one if it is received here.
    if (d && d.waitingBox != null) return `This is box ${d.waitingBox} of ${d.poCode || d.code}${d.poCode ? `, open in ${d.code}` : ''} and it has not been received yet. Receive it there — receiving it here makes a second batch the ${d.poCode ? 'order' : 'first one'} cannot see.`;
    if (d) return `Already received in ${d.code}${d.supplier ? ` (${d.supplier})` : ''}. You can still receive it — it will be logged as a duplicate.`;
    return null;
  };
  const receivedSlots = boxSlots.filter((s) => s.status === 'received').length;

  // Suggest a PO when a typed/scanned tracking number matches an open shipment and the
  // warehouse hasn't already picked one — so a box that shipped/arrived gets linked to its
  // PO instead of leaving the PO open (avoids mismatch). Confirm-first: never auto-links.
  useEffect(() => {
    if (receivingPo || noShipment || isRescale || isBoxMode) { setPoSuggest(null); return undefined; }
    const tracking = [header.tracking, ...boxSlots.map((s) => s.tracking)]
      .map((t) => String(t || '').trim())
      .find((t) => t.length >= 8 && !poSuggestDismiss.current.has(t));
    if (!tracking) { setPoSuggest(null); return undefined; }
    let dead = false;
    const id = setTimeout(async () => {
      try {
        const data = await api.poLookup(tracking);
        if (dead) return;
        if (data?.po && ['draft', 'shipped', 'receiving'].includes(data.po.status)) setPoSuggest({ code: data.po.po_code, tracking, data });
        else setPoSuggest(null);
      } catch { if (!dead) setPoSuggest(null); } // 404 = no PO for this tracking
    }, 600);
    return () => { dead = true; clearTimeout(id); };
  }, [header.tracking, boxSlots, receivingPo, noShipment, isRescale, isBoxMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Online orders (docs/context/online-orders.md): a parcel whose tracking number is on
  // one of PH's online orders. Looked up for every tracking number on this receive (the
  // shipment's, each box's); tracking → order. The screen then says what the parcel
  // should hold, and each pair's cost comes from the order's ACTUAL cost for that SKU +
  // size. A PO receive is the PO's business — never both.
  // Keyed by the NORMALISED number (normTrack: spaces out, upper case) — the same parcel
  // typed two ways is one lookup and one order.
  const [onlineByTrack, setOnlineByTrack] = useState(() => new Map());
  // Answers already had this receive (number → order | null), so editing one box's
  // tracking doesn't re-ask about the other nine (QA pass #2, note 4). Kept a minute.
  const onlineSeen = useRef(new Map());
  const onlineTracks = [header.tracking, ...boxSlots.map((s) => s.tracking), isBoxMode ? boxModeSlot?.tracking : null]
    .map(normTrack).filter((t) => t.length >= 8);
  const onlineTracksKey = [...new Set(onlineTracks)].sort().join('|');
  useEffect(() => {
    if (receivingPo || noShipment || isRescale || !onlineTracksKey) { setOnlineByTrack(new Map()); return undefined; }
    let dead = false;
    const id = setTimeout(async () => {
      const next = new Map();
      for (const t of onlineTracksKey.split('|')) {
        const seen = onlineSeen.current.get(t);
        if (seen && Date.now() - seen.at < 60_000) { if (seen.order) next.set(t, seen.order); continue; }
        try {
          const r = await api.onlineOrderByTracking(t);
          onlineSeen.current.set(t, { order: r?.order || null, at: Date.now() });
          if (r?.order) next.set(t, r.order);
        } catch (err) { if (err.unauthorized) { onSignOut(); return; } /* unreachable → no online order, plain receive */ }
      }
      if (!dead) setOnlineByTrack(next);
    }, 600);
    return () => { dead = true; clearTimeout(id); };
  }, [onlineTracksKey, receivingPo, noShipment, isRescale]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every online order this receive touches — Step 1 names them all.
  const onlineOrders = [...new Map([...onlineByTrack.values()].map((o) => [o.id, o])).values()];
  // The online order for the parcel BEING SCANNED: the active box's own tracking number
  // (or the shipment's, on a one-box receive). A multi-box receive with box 1 = order A and
  // box 2 = order B used to cost a box-2 pair off order A whenever both orders carried that
  // SKU + size — the first order in the list won (QA pass #2, finding 1). Same rule a PO
  // receive already follows with the active label.
  const activeOnlineOrder = onlineByTrack.get(normTrack(activeBox?.tracking) || normTrack(header.tracking)) || null;
  const activeOnlineOrders = activeOnlineOrder ? [activeOnlineOrder] : [];

  const [prefs, setPrefs] = useState(loadPrefs);
  const [showPrefs, setShowPrefs] = useState(false);
  const setCameraZoom = (zoom) => setPrefs((p) => { const n = { ...p, cameraZoom: zoom }; savePrefs(n); return n; });
  const setRawVins = (on) => setPrefs((p) => { const n = { ...p, rawVins: !!on }; savePrefs(n); return n; });
  // The keypad is mounted by App (it reads prefs on render), so flipping this reloads
  // the pref there on the next navigation; the button under the thumb goes at once.
  const setSoftKeypad = (on) => setPrefs((p) => { const n = { ...p, softKeypad: !!on }; savePrefs(n); window.dispatchEvent(new Event('sb-prefs')); return n; });
  // Raw 1ID mode: scan a PRE-PRINTED sticker onto each pair instead of minting a VIN
  // to print. Never on for RESCALE — there a VIN scan means "this existing pair",
  // which is the opposite operation.
  const rawVins = !!prefs.rawVins && !isRescale;
  // A 1ID roll sticker scanned while raw mode is OFF on this device (it's a per-device
  // pref). Looked up as a shoe it only ever came back "Not found" and left a bogus line
  // (Brent, 2026-10-01) — so it's refused, with one tap to turn the mode on.
  const [rawOffer, setRawOffer] = useState(false);

  const [items, setItems] = useState([]);     // completed shoes (each: name,sku,…,withBox,sizes[])
  // How many shoes are being held back. Declared HERE and not up with `preSellSome`:
  // `items` is a useState below that point, and reading it earlier is a temporal-dead-zone
  // crash at render that no build step catches.
  const preSellCount = preSellSome ? items.filter((it) => it.preSell === true).length : 0;
  // On a pre-sell shipment every shoe STARTS pre-sell and the ones that aren't are
  // unticked (Brent, 2026-09-23): the spoken-for shoes are usually most of the shipment,
  // so ticking them one by one was the long way round. Read through a ref by the scan
  // paths, which run outside render.
  const preSellDefaultRef = useRef(preSellSome); preSellDefaultRef.current = preSellSome;
  // A PRE-SELL PAIR NEEDS NO 1ID (2026-12-01, warehouse request): it is already somebody's
  // order and leaves again, so nothing is stuck on it and no label is printed for it.
  // Only the pairs that were NOT pre-sold get one. `preSellHeld` = a shoe still ticked
  // Pre-sell on a pre-sell shipment; `stickerFree` adds the box-swap pairs, which never
  // took a sticker at intake either.
  const preSellHeld = (it) => preSellDefaultRef.current && it.preSell === true && !it.boxSwap;
  const stickerFree = (it) => it.boxSwap === true || preSellHeld(it);
  // How many of a size's pairs really WEAR a 1ID. Only a pre-printed sticker counts: a
  // dated number left in the slot (reserved before raw mode was switched on, or for a
  // box-swap pair since changed to boxed) is on nothing, and must not pass for one.
  const stuck = (s) => (s.vins || []).filter((v) => isRollVin(v)).length;
  // HELD IS A PROPERTY OF THE LINE, never of one pair inside it. A pair of a ticked shoe
  // that gets a 1ID (it wasn't pre-sold) is MOVED onto an unticked line of the same shoe
  // (`splitOut`), so every line stays all-held or all-not and its pairs stay
  // interchangeable — which is what counts, Undo, merges and the commit all rely on.
  const preSellPairs = preSellSome ? items.reduce((n, it) => (it.preSell === true
    ? n + it.sizes.reduce((a, z) => a + Math.max(0, Number(z.qty) || 0), 0) : n), 0) : 0;
  // Keep only real stickers in a slot (drops the numbers that were reserved for printing).
  const keepRoll = (vins) => (vins || []).filter((x) => isRollVin(x || ''));
  // Rescale only: EXISTING units re-scanned by VIN — each updates its own record
  // (no new VIN). { key, vin, name, sku, size, image, cur, statusSel, custom, error }.
  // Kept in this browser until Finish (src/lib/rescale.js): a refresh, a closed tab or a
  // dead battery used to throw away every sticker scanned so far.
  const [rescanned, setRescanned] = useState(() => (isRescale
    ? loadRescanned(user?.username).map((r) => ({ ...r, key: cartKey++ })) : []));
  useEffect(() => { if (isRescale) saveRescanned(user?.username, rescanned); }, [isRescale, rescanned, user?.username]);
  const [rescanAll, setRescanAll] = useState('');   // the "Set every pair to…" picker
  const [openSizes, setOpenSizes] = useState(() => new Set()); // expanded size rows (item:size keys)
  const [issues, setIssues] = useState([]);   // manual shipment issues
  // The box problem behind this box's Box swap pairs (no-box.md "Box swap"): REQUIRED when
  // any are on it — Shoe box damaged / Shoe box missing and a short note; a photo is optional
  // (asked for, never blocking — a phone with no camera must not stop a submit). One shipment
  // issue for them all, so it's on the batch with its photo and opens a case for PH.
  // Starts on NO LID — the usual reason a pair is set aside for a box swap (Brent, 2026-11-04).
  const [boxIssue, setBoxIssue] = useState({ type: 'box_no_lid', note: '', photos: [] });
  // Per-unit (VIN) defect issues flagged on the Review step (V6 Feature 4):
  // vin -> [{ key, type, note, photos:[url] }]. Sent with commit → 'issue' events.
  const [unitIssues, setUnitIssues] = useState({});
  const [issueEditorVin, setIssueEditorVin] = useState(null);
  const getIssues = (vin) => unitIssues[vin] || [];
  const issueCount = (vin) => (unitIssues[vin] || []).length;
  const hasIssue = (vin) => issueCount(vin) > 0;
  // "Not sellable" is said about the PAIR (one tick per VIN), so it rides on every defect of
  // that VIN — a defect added after the tick carries it too. Sent with the submit: the pair
  // is kept off listing and its case tells PH so (inbound-issues.md).
  // Only a defect that opens a case can carry the tick: "No box" alone belongs to the No Box
  // queue (no case, nothing to mark), so the tick is not offered until a real defect is added.
  const canBeUnsellable = (vin) => (unitIssues[vin] || []).some((x) => opensCase(x.type));
  const isUnsellable = (vin) => canBeUnsellable(vin) && (unitIssues[vin] || []).some((x) => x.notSellable);
  const setUnsellable = (vin, on) => setUnitIssues((m) => ({ ...m, [vin]: (m[vin] || []).map((x) => ({ ...x, notSellable: !!on })) }));
  const addUnitIssue = (vin) => setUnitIssues((m) => ({ ...m, [vin]: [...(m[vin] || []), { key: cartKey++, type: DEFECT_TYPES[0][0], note: '', photos: [], notSellable: (m[vin] || []).some((x) => x.notSellable) }] }));
  const updateUnitIssue = (vin, key, patch) => setUnitIssues((m) => ({ ...m, [vin]: (m[vin] || []).map((x) => (x.key === key ? { ...x, ...patch } : x)) }));
  const removeUnitIssue = (vin, key) => setUnitIssues((m) => {
    const arr = (m[vin] || []).filter((x) => x.key !== key);
    const n = { ...m }; if (arr.length) n[vin] = arr; else delete n[vin]; return n;
  });
  const closeIssueEditor = () => setIssueEditorVin(null);
  const flaggedCount = Object.keys(unitIssues).filter(hasIssue).length;

  // ---- Review-step item edits (box status, qty, delete) ----
  async function reserveMoreVins(n) {
    // Raw 1ID mode mints nothing, same as rapidScan and buildItemFromDraft: a pair added
    // by the stepper or "+ Add size" gets its number from the sticker scanned onto it.
    // Minting here filled the slot, so the 1ID had nowhere to go (Brent, 2026-10-01).
    if (rawVinsRef.current) return [];
    try { const res = await api.reserveVins(n, header.dateReceived); return res.vins || []; }
    catch (err) { if (err.unauthorized) onSignOut(); return []; }
  }
  // Three answers now (no-box.md "Box swap", 2026-11-03): with a box · no box · BOX SWAP —
  // no box YET, set aside for one, so no sticker goes on today and the PH team never sees
  // it. A box-swap line is still a no-box line underneath (`withBox:false, boxSwap:true`).
  const setItemBox = (itemKey, withBox, boxSwap = false) => { lastPairRef.current = null; actionSeqRef.current += 1; setItems((arr) => arr.map((it) => (it.key === itemKey
    ? { ...it, withBox, boxSwap: !withBox && boxSwap } : it))); };
  const setItemGoat = (itemKey, goatOnly) => setItems((arr) => arr.map((it) => (it.key === itemKey ? { ...it, goatOnly } : it)));
  // GS received as men's (receiving.md): `mens` = { sku, name, image, colorway, skip:[GS sizes
  // left as GS] } or null. The cart keeps the GS code — the PO manifest and an online order
  // match on what the box says — and the swap happens only in the commit payload (asMens).
  const setItemMens = (itemKey, mens) => setItems((arr) => arr.map((it) => (it.key === itemKey ? { ...it, mens } : it)));
  const [mensFor, setMensFor] = useState(null); // the cart line the "Receive as men's" dialog is open on
  // Pre-sell per SHOE. A shipment where one of fifteen SKUs is spoken for used to hold
  // all fifteen, because the only question anyone was asked was about the shipment
  // (docs/context/pre-sell.md). Lives beside the box status and GOAT toggles because it
  // is the same kind of fact: something true of this shoe, not of the parcel.
  // Ticking by hand holds every pair on that line again (stickers already on stay on).
  const setItemPreSell = (itemKey, preSell) => {
    lastPairRef.current = null; actionSeqRef.current += 1;
    setItems((arr) => arr.map((it) => (it.key === itemKey ? { ...it, preSell } : it)));
  };
  // Cost per SHOE, typed on the card. Kept as the raw string so a half-typed "12."
  // survives a re-render; blank means "use the PO line / batch default", never $0.
  const setItemCost = (itemKey, cost) => setItems((arr) => arr.map((it) => (it.key === itemKey ? { ...it, cost } : it)));
  async function bumpSizeQty(itemKey, sizeKey, delta) {
    if (delta > 0) {
      const vins = await reserveMoreVins(1);
      // The next sticker goes on the pair just added, not the first short row on screen.
      lastHitRef.current = { itemKey, sizeKey };
      lastPairRef.current = { itemKey, sizeKey }; actionSeqRef.current += 1;
      setItems((arr) => arr.map((it) => (it.key !== itemKey ? it : {
        ...it, sizes: it.sizes.map((s) => (s.key !== sizeKey ? s : { ...s, qty: s.qty + 1, vins: [...(s.vins || []), ...vins] })),
      })));
    } else {
      lastPairRef.current = null; actionSeqRef.current += 1;
      setItems((arr) => arr.map((it) => (it.key !== itemKey ? it : {
        ...it,
        sizes: it.sizes.flatMap((s) => {
          if (s.key !== sizeKey) return [s];
          const q = Math.max(0, (Number(s.qty) || 1) - 1);
          // A size the PO label declared is never removed by counting down: at 0 it is SHORT,
          // and the Review summary and the claim-photo rule must go on seeing it.
          if (q === 0) return Number(s.expectedQty) > 0 ? [{ ...s, qty: 0, vins: [] }] : [];
          return [{ ...s, qty: q, vins: (s.vins || []).slice(0, q) }];
        }),
      })));
    }
  }
  // "Everything arrived as declared" — every row's counted quantity set to what the
  // manifest expected, in one tap. Only offered on an empty-box shipment, and only while
  // NOTHING has been counted yet: once somebody has started counting, filling the rest in
  // for them would overwrite a count they were partway through taking.
  const countAsDeclared = () => setItems((arr) => arr.map((it) => ({
    ...it,
    sizes: it.sizes.map((s) => (s.expectedQty > 0 && !s.notHere ? { ...s, qty: s.expectedQty } : s)),
  })));
  // "Not in this box" (owner, 2026-12-19): an expected pair the label lists but the box does
  // not hold. The × takes it OFF THE SHEET, never off the record — the row stays in `items`
  // with `notHere`, so Review still counts it short against the label (manifestSummary).
  // Deleting the row would have erased the shortage with it. `sizeKey` null = every size of
  // the shoe that has nothing counted. A pair that turns up and is scanned shows again by
  // itself: a row is only hidden while its count is 0.
  const setNotHere = (itemKey, sizeKey, on) => setItems((arr) => arr.map((it) => (
    it.key !== itemKey && itemKey != null ? it : {
      ...it,
      sizes: it.sizes.map((s) => ((sizeKey == null || s.key === sizeKey) && (!on || (!(Number(s.qty) > 0) && Number(s.expectedQty) > 0)) && s.expectedQty != null
        ? { ...s, notHere: on || undefined } : s)),
    })));

  const removeSizeRow = (itemKey, sizeKey) => { lastPairRef.current = null; actionSeqRef.current += 1; return dropSizeRow(itemKey, sizeKey); };
  const dropSizeRow = (itemKey, sizeKey) => setItems((arr) => arr.flatMap((it) => {
    if (it.key !== itemKey) return [it];
    // A size the PO label DECLARED is not removed, on any step: it goes to 0, which is "short".
    // Review's × used to drop the row, and with it the shortage the Review summary and the
    // claim-photo rule are built from (the sheet's own × keeps it too - `notHere`).
    const sizes = it.sizes.flatMap((s) => (s.key !== sizeKey ? [s] : Number(s.expectedQty) > 0 ? [{ ...s, qty: 0, vins: [] }] : []));
    return sizes.length ? [{ ...it, sizes }] : []; // drop the line if no sizes remain
  }));
  const toggleSize = (k) => setOpenSizes((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const [error, setError] = useState('');
  const [committing, setCommitting] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  // PO manifest sticker bar: scanning (the default — no software keyboard, the field
  // just holds focus for the gun) vs typing a 1ID by hand when a sticker won't read.
  const [stickerTyping, setStickerTyping] = useState(false);
  const [result, setResult] = useState(null);
  const [printLabels, setPrintLabels] = useState(null);

  // Tracking capture (camera + photo-OCR fallback).
  const [scanTracking, setScanTracking] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const fileRef = useRef(null);

  // Add Item modal — scan one shoe model at a time into a `draft`.
  const [showAdd, setShowAdd] = useState(false);
  const [draft, setDraft] = useState(null);
  const draftRef = useRef(null); draftRef.current = draft;
  // A barcode only Alias knew is a guess, not an answer: Alias filed the Jordan 15
  // 'Black Pack' boxes (IZ2585-001) under the Jordan 16 (IZ2586-001) on 2026-10-22, and
  // 7 pairs went in, got listed and priced as the wrong shoe. So such a line carries
  // `codeCheck` (the code Alias gave) until somebody reads the box. The answer is kept
  // here per BARCODE for the rest of the session — per UPC, not per code, so a real
  // Jordan 16 box in the same cart is never "corrected" into the 15 — as
  // { fix: null } (Alias was right) or { fix: product } (the box says another code).
  const codeDecisionsRef = useRef(new Map());
  const rescannedRef = useRef([]); rescannedRef.current = rescanned; // mirror so the camera callback dedupes against fresh state
  // Rescale: a 1ID the system does not know (2026-12-18). The pair is in a hand, so it is
  // recorded, not turned away: the NEXT box barcode scanned says which shoe it is, and the
  // pair goes in wearing the sticker it already has. `wornVinsRef` remembers those 1IDs so
  // no second label is printed for them.
  const [wornVin, setWornVin] = useState(null);
  const wornVinRef = useRef(null); wornVinRef.current = wornVin;
  const wornVinsRef = useRef(new Set());
  const takeWornVin = () => { const v = wornVinRef.current; if (!v) return null; wornVinRef.current = null; setWornVin(null); wornVinsRef.current.add(v); return v; };
  const skipWornVin = () => { wornVinRef.current = null; setWornVin(null); setFlash(null); };
  // Rescale, box barcode FIRST (2026-12-19): the barcode is held here until the pair's 1ID
  // is scanned, then the two are compared with our record (boxCheck). One box at a time.
  // `ready` resolves to what the catalogue says the barcode is (null when it can't say).
  const [heldBox, setHeldBox] = useState(null);
  const heldBoxRef = useRef(null);
  const holdBox = (b) => { heldBoxRef.current = b; setHeldBox(b ? { code: b.code, product: b.product || null, loading: !!b.loading } : null); };
  const skipHeldBox = () => { holdBox(null); setFlash(null); if (hasFinePointer()) scanInputRef.current?.focus({ preventScroll: true }); };
  useUnsavedGuard(items.length > 0 || !!draft || rescanned.length > 0 || !!heldBox || issues.length > 0 || flaggedCount > 0); // guard the cart against Back/refresh
  const [mInput, setMInput] = useState('');
  const [mBusy, setMBusy] = useState(false);
  const [mError, setMError] = useState('');
  const [mCam, setMCam] = useState(false);
  const [photoCam, setPhotoCam] = useState(false); // listing-photo camera overlay open
  const [pendingSwitch, setPendingSwitch] = useState(null); // different SKU scanned mid-session
  const [flash, setFlash] = useState(null);
  const mInputRef = useRef(null);
  const recentRef = useRef({}); // code -> last scan time (cooldown vs gun/camera re-reads)
  const reselectRef = useRef(false); // after a typed/gun submit, re-select the code once the lookup finishes

  // ---- Rapid scan: the Items step's own scan bar (no dialog in the way) ----
  // Scan gun / camera fires at box after box and each code lands in the cart
  // straight away. `scanBoxMode` is sticky so a whole run of no-box pairs is
  // scanned without touching anything (the SOP already says to scan them apart).
  const [scanInput, setScanInput] = useState('');
  const [scanCam, setScanCam] = useState(false);
  const [scanBoxMode, setScanBoxMode] = useState(true); // true = With box
  const scanBoxModeRef = useRef(true); scanBoxModeRef.current = scanBoxMode;
  // …and, when it's No box, whether it's a BOX SWAP (set aside, no sticker yet).
  const [scanSwap, setScanSwap] = useState(false);
  const scanSwapRef = useRef(false); scanSwapRef.current = scanSwap;
  const scanInputRef = useRef(null);
  const scanRecentRef = useRef({});   // code -> last scan time (gun/camera re-read cooldown)
  const itemsRef = useRef([]);        // mirror of the cart so a scan callback reads fresh state
  const rawVinsRef = useRef(false);   // ditto for the mode, read inside async scan handlers
  itemsRef.current = items;
  rawVinsRef.current = rawVins;
  // When each pair was counted in (src/lib/scanTimes.js) — sent with the save, so Scan
  // History can show the scan and not only the moment the box was saved.
  const scanTimesRef = useRef(newScanTimes());
  useEffect(() => { trackScanTimes(scanTimesRef.current, items, Date.now(), isRollVin); }, [items]);
  const lastScanRef = useRef(null);   // { lineKey, vin } — one-tap Undo for the last scan
  const [canUndo, setCanUndo] = useState(false);
  // Per-SKU listing-photo modal (replaces the photo block that lived in the draft).
  const [photoSku, setPhotoSku] = useState(null);
  const [photoTick, setPhotoTick] = useState(0); // bumped on close so the row's count refetches
  function closePhotoModal() {
    if (photoSku) invalidatePhotoCount(photoSku);
    setPhotoSku(null); setPhotoTick((t) => t + 1);
  }
  // Only pull focus where a barcode gun is actually plugged in — on a phone a
  // programmatic focus() pops (or silently traps) the keyboard over the list.
  const hasFinePointer = () => { try { return window.matchMedia('(pointer: fine)').matches; } catch { return true; } };

  // After a typed/gun submit the field keeps the searched code (so the manual
  // typist still sees it); re-select it once the lookup finishes and the input is
  // re-enabled, so a barcode gun's next scan REPLACES the text instead of
  // appending to it. Runs when mBusy clears — the input is disabled mid-lookup, so
  // selecting earlier would be a no-op.
  useEffect(() => {
    if (mBusy || !reselectRef.current) return;
    reselectRef.current = false;
    const el = mInputRef.current;
    if (el && !el.disabled) { el.focus({ preventScroll: true }); el.select(); }
  }, [mBusy]);

  // Keep the scan field focused so a HID scanner gun types straight into it. `draft` is a
  // dep so the field re-arms after a scan builds/updates the draft — but that also fires on
  // every size/qty/name edit, so DON'T steal focus when the user is typing in another field
  // (e.g. correcting a size to 5C / 3Y). Only refocus when nothing editable is focused.
  useEffect(() => {
    if (showAdd && !mCam && !photoCam && !pendingSwitch) {
      const t = setTimeout(() => {
        const ae = document.activeElement;
        if (ae && ae !== mInputRef.current && ae.matches?.('input, textarea, select, [contenteditable="true"]')) return;
        mInputRef.current?.focus({ preventScroll: true });
      }, 60);
      return () => clearTimeout(t);
    }
  }, [showAdd, mCam, photoCam, pendingSwitch, draft]);
  // Keep the rapid-scan field armed so a HID gun types straight into it — but
  // never steal focus from another field being typed in (a size being corrected
  // to 5C / 3Y), and never on a phone (see hasFinePointer).
  //
  // The PO manifest's sticker bar is the exception, and it has to be: there the
  // normal setup IS a phone with a Bluetooth gun, and **every tick of a checkbox
  // takes focus off the field**, so the next trigger pull went nowhere and the pair
  // had to be tapped back into the field one at a time (Brent's recording,
  // 2026-08-20). Re-arming can't pop the keyboard over the list there because the
  // field is `inputMode="none"` while scanning — that's what buys the exception.
  // Pairs — not lines — still short a sticker. On the PO manifest one line is four
  // sizes at four pairs each, so "1 line" would badly understate the work left.
  const stickersShort = !rawVins ? 0 : items.reduce((n, it) => (it.pending || stickerFree(it) ? n : n + it.sizes.reduce(
    (a, s) => a + Math.max(0, (Number(s.qty) || 0) - stuck(s)), 0)), 0);
  // The manifest bar is `inputMode="none"` whether or not stickers are in play, so
  // re-arming it after a tick is safe on a phone in both modes (see vin-stock.md).
  const armStickerBar = poBoxHasChecklist && !stickerTyping;
  // Declared here, ahead of `totalItems`: a scan hit moves a count without moving
  // `stickersShort` outside raw mode, and the field still has to come back.
  const unitCount = items.reduce((n, it) => n + it.sizes.reduce((a, r) => a + Math.max(0, Number(r.qty) || 0), 0), 0);
  useEffect(() => {
    if (step !== 2 || scanCam || photoCam || showAdd || photoSku) return undefined;
    if (!hasFinePointer() && !armStickerBar) return undefined;
    const t = setTimeout(() => {
      const ae = document.activeElement;
      // A checkbox is not something you type into — ticking a size off must hand the
      // field straight back, or the gun is dead until someone taps it.
      if (ae && ae !== scanInputRef.current && ae.matches?.('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
      scanInputRef.current?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(t);
    // `stickersShort` moves on every bind, tick and stepper press — the three things
    // that take focus away — so it is what re-arms the field.
  }, [step, scanCam, photoCam, showAdd, photoSku, items.length, armStickerBar, stickersShort, unitCount]);
  // While the listing-photo camera is open, drop focus so the mobile keyboard
  // closes — capturing a photo must never re-summon it via the hidden scan field.
  useEffect(() => { if (photoCam) document.activeElement?.blur?.(); }, [photoCam]);
  // Keep the box-slot rows in sync with "Boxes expected" (until the batch is
  // created/locked). Preserves any tracking already typed into existing rows.
  useEffect(() => {
    if (!isMultiBoxNew || activeBatch) return;
    setBoxSlots((prev) => {
      if (prev.length === expectedBoxesNum) return prev;
      const next = prev.slice(0, expectedBoxesNum);
      while (next.length < expectedBoxesNum) next.push({ tracking: '', status: 'pending', boxNumber: null, itemCount: 0 });
      return next;
    });
  }, [expectedBoxesNum, isMultiBoxNew, activeBatch]);
  // The checklist is built ONCE, when the box is opened (`openBoxSlot`). If the PO's
  // lines are not on hand at that moment — the order was picked a beat earlier, the
  // lookup was still in flight, the resume fetch had not landed — that box gets an empty
  // checklist and NOTHING rebuilds it afterwards. Every box opened later is fine, because
  // by then the data has settled.
  //
  // That is exactly the shape the warehouse reported: box 1 of 15 had nothing to tick and
  // no way to scan, boxes 2 onwards were normal.
  //
  // Only ever fills an EMPTY cart. Once a size has been ticked or a pair added, the cart
  // is the person's work and a late-arriving manifest must not touch it.
  // Which label's list the cart currently holds. In BOX MODE the label is not settled
  // when the screen opens — the box number starts as a guess (max + 1) and follows the
  // tracking number once it is scanned — so a cart built for label 4 has to become
  // label 6's when the carton turns out to be box 6. Rebuilt only while the sheet is
  // untouched (every expected row still at 0, nothing added): after that it is the
  // person's work, and a list swapping under them would lose a count.
  const builtForRef = useRef(null);
  const sheetUntouched = () => items.every((it) => it.expected && (it.sizes || []).every((z) => !(Number(z.qty) > 0)));
  useEffect(() => {
    if (!isPoReceive || (!isBoxMode && activeSlot == null)) return;
    const poBoxId = activeBox?.poBoxId ?? null;
    if (items.length && (builtForRef.current === poBoxId || !sheetUntouched())) return;
    const rebuilt = buildManifestItems(poBoxId);
    if (!rebuilt.length && items.length) return;   // no list for this label — keep what's there
    builtForRef.current = poBoxId;
    if (rebuilt.length) setItems(rebuilt);
  }, [receivingPo, activeSlot, activeBox?.poBoxId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!flash || flash.sticky) return; const t = setTimeout(() => setFlash(null), 1800); return () => clearTimeout(t); }, [flash]);

  // Device Back button: close any open modal, else step back, else fall through
  // to the app (→ home). Returns true when it consumed the Back press.
  useEffect(() => {
    if (!navBack) return undefined;
    navBack.current = () => {
      if (issueEditorVin) { closeIssueEditor(); return true; }
      if (showAddSupplier) { setShowAddSupplier(false); return true; }
      if (showAddSite) { if (!siteBusy) setShowAddSite(false); return true; }
      if (pendingSwitch) { setPendingSwitch(null); return true; }
      if (showAdd) { closeAddItem(); return true; }
      if (photoSku) { closePhotoModal(); return true; }
      if (scanCam) { setScanCam(false); return true; }
      if (scanTracking) { setScanTracking(false); return true; }
      if (showPrefs) { setShowPrefs(false); return true; }
      if (showConfirm) { setShowConfirm(false); return true; }
      if (result) { setResult(null); return true; }
      if (printLabels) { setPrintLabels(null); return true; }
      if (tab === 'recent') { setTab('intake'); return true; }
      // Multi-box: from a box's scan steps, Back returns to the box list.
      if (isMultiBoxNew && activeSlot != null) { backToBoxList({ ask: true }); return true; }
      if (step > 1) { setStep((s) => s - 1); return true; }
      return false;
    };
    return () => { if (navBack) navBack.current = null; };
  }, [navBack, issueEditorVin, unitIssues, showAddSupplier, showAddSite, siteBusy, pendingSwitch, showAdd, photoSku, scanCam, scanTracking, showPrefs, showConfirm, result, printLabels, tab, step, isMultiBoxNew, activeBatch, activeSlot]);

  // Short audible + haptic confirmation that a box registered.
  function scanFeedback(kind) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.frequency.value = kind === 'added' ? 920 : 330;
        g.gain.value = 0.05; o.connect(g); g.connect(ctx.destination);
        o.start(); setTimeout(() => { o.stop(); ctx.close(); }, 90);
      }
    } catch { /* no audio */ }
    try { navigator.vibrate?.(kind === 'added' ? 70 : [30, 40, 30]); } catch { /* no haptics */ }
  }

  // ---- Add Item modal: scan one shoe model, auto-incrementing sizes ----
  const sameSku = (a, b) => Boolean(a) && Boolean(b)
    && String(a).trim().toUpperCase().replace(/\s+/g, '-') === String(b).trim().toUpperCase().replace(/\s+/g, '-');
  // A UPC is one size's box. When the catalogue knows the shoe but not the size (or
  // doesn't know the code at all), the size typed for the FIRST box of that code is
  // the size of every other box wearing it — so the next scan lands there instead of
  // asking again, and those boxes rapid-scan like any recognised code.
  const knownUpcRow = (list, code) => {
    for (const it of list) {
      if (it.pending) continue;
      for (const s of it.sizes || []) {
        if (s.upc === code && !s.needsSize && String(s.size || '').trim()) return { item: it, size: s };
      }
    }
    return null;
  };
  // `upc` is the code THIS size was scanned from, and it stays on the size row —
  // a shoe line has no single UPC (every size has its own), so a line-level code
  // scanned once would be stamped on every other size committed with it.
  const bumpSize = (rows, size, upc = '') => {
    const i = rows.findIndex((r) => r.size === size);
    return i === -1
      ? [...rows, { key: cartKey++, size, qty: 1, upc }]
      : rows.map((r, j) => (j === i ? { ...r, qty: r.qty + 1, upc: r.upc || upc } : r));
  };
  // Size options for the modal dropdown: API run when it has >1, else the
  // standard US chart (W/Y suffix detected), minus sizes already added.
  function sizePool(d) {
    const apiSizes = d?.sizeOptions || [];
    const tokens = [...apiSizes, ...(d?.rows || []).map((r) => r.size)].map((s) => String(s || ''));
    const kind = tokens.some((s) => /y$/i.test(s)) ? 'y' : tokens.some((s) => /w$/i.test(s)) ? 'w' : '';
    const pool = apiSizes.length > 1 ? apiSizes : [...new Set([...apiSizes, ...usSizeChart(kind)])];
    return pool.filter((s) => !(d?.rows || []).some((r) => r.size === s));
  }

  // Clear the scan bar's per-cart state (cooldowns + the one-shot Undo) whenever
  // the cart it belongs to is swapped out — a different box, or a committed one.
  function resetScanState() {
    queuedRef.current = new Map(); setMissedStickers([]);
    scanRecentRef.current = {}; lastScanRef.current = null; lastPairRef.current = null;
    recentBindsRef.current = []; actionSeqRef.current += 1;
    setCanUndo(false); setScanInput(''); setScanCam(false); setFlash(null);
  }

  // `seed` (optional): `{ draft }` opens straight onto a shoe, `{ code }` looks one up.
  // Buttons call this bare, so an event arriving here carries neither and is ignored.
  function openAddItem(seed) {
    lastPairRef.current = null;   // the picker adds pairs by the handful — none of them is "the pair just scanned"
    const draft0 = seed?.draft || null;
    draftRef.current = draft0;
    setDraft(draft0); setMInput(seed?.code || ''); setMError(''); setPendingSwitch(null); setMCam(false); recentRef.current = {}; setShowAdd(true);
    if (!draft0 && seed?.code) addCode(seed.code, { showInField: true });
  }
  // A typed style code carries no size, so on a PO it opens the size + quantity picker
  // instead of adding one sizeless pair (or refusing with "tick the one you're
  // holding"). An expected shoe opens already filled from the manifest — its sizes are
  // the label's, no catalogue call — and Complete counts them onto its rows.
  function openSkuPicker(item, code) {
    const opts = [...(item?.sizes || [])].sort((a, b) => compareSizes(a.size, b.size)).map((s) => String(s.size)).filter(Boolean);
    openAddItem(item ? {
      draft: {
        name: item.name || '', sku: item.sku || '', image: item.image || '', source: item.source || 'manual',
        upc: '', scannedUpc: '', scannedSize: null, sizeOptions: [...new Set(opts)],
        gender: item.gender || null, colorway: item.colorway || '', withBox: item.withBox !== false, goatOnly: !!item.goatOnly, rows: [],
      },
    } : { code });
    setFlash({ type: 'added', text: `${item?.name || item?.sku || code} — tap each size you have, set how many, then Complete${rawVinsRef.current ? (preSellDefaultRef.current ? '. Pre-sell pairs need no 1ID.' : '. Their 1IDs go on next.') : ''}` });
  }
  function closeAddItem() { setShowAdd(false); setDraft(null); setPendingSwitch(null); setMError(''); setMCam(false); }

  function rollStickerWhileOff(c) {
    setRawOffer(true);
    setFlash({ type: 'dup', text: `${c.toUpperCase()} is a 1ID sticker, but raw 1ID stickers are off on this device — turn them on to scan stickers onto pairs.` });
    scanFeedback('dup');
  }
  // Mid-cart is fine: nothing has been committed or printed yet, so the numbers minted
  // for the pairs already in the list are only reservations (a gap in the sequence,
  // never reused). Dropping them makes each of those pairs wait for its own sticker
  // instead of saving under a number no shoe is wearing.
  function turnOnRawVins() {
    setRawVins(true);
    setRawOffer(false);
    setMError('');   // the dialog's "turn on Raw first" line is answered now
    // Only the numbers reserved for PRINTING are dropped. A 1ID already scanned onto a
    // pair is physically on it and stays.
    setItems((arr) => arr.map((it) => ({ ...it, sizes: it.sizes.map((sz) => ({ ...sz, vins: keepRoll(sz.vins) })) })));
    setFlash({ type: 'added', text: preSellDefaultRef.current
      ? 'Raw 1ID stickers on — scan that sticker again. Pre-sell pairs need none; every other pair takes one.'
      : 'Raw 1ID stickers on — scan that sticker again. Every pair in the list now takes one.' });
    scanInputRef.current?.focus({ preventScroll: true });
  }

  // Resolve a scanned/typed code (auto-detect UPC vs SKU) and fold it into the
  // current draft: start the shoe, +1 the matching size, or (different SKU)
  // prompt to finish the current shoe and start a new one.
  async function addCode(code, { showInField = false, fromCamera = false, gated = false } = {}) {
    const c = String(code).trim();
    if (!c) return;
    if (fromCamera) { // live camera re-read of the same barcode — see isCameraReread
      const now = Date.now();
      if (isCameraReread(recentRef.current, c, now)) return;
      recentRef.current[c] = now;
    }
    // Keep the scanned/typed code visible in the field after a lookup (so the
    // manual typist can still see what they searched). The typed/gun submit path
    // (form onSubmit) re-selects the text afterwards, so a barcode gun's next
    // scan replaces the selection instead of appending to it. Only the legacy
    // showInField=false callers clear the field outright.
    setMInput(showInField ? c : ''); setMError('');

    // A 1ID sticker belongs on a pair that is already in the list — the picker has no
    // pair yet. Looked up as a SKU it would only come back "not found".
    if (rawVinsRef.current && isRollVin(c)) {
      setMError(preSellDefaultRef.current
        ? `${c.toUpperCase()} is a 1ID sticker — complete this shoe first. Pre-sell pairs need no 1ID; if these weren’t pre-sold, untick Pre-sell on the shoe and scan the 1IDs on the list.`
        : `${c.toUpperCase()} is a 1ID sticker — complete this shoe first, then scan its stickers on the list.`);
      scanFeedback('dup');
      return;
    }
    if (!isRescale && isRollVin(c)) {
      setMError(`${c.toUpperCase()} is a 1ID sticker, not a shoe — scan the UPC on the box. To use stickers, turn on Raw 1ID stickers first.`);
      setRawOffer(true);
      scanFeedback('dup');
      return;
    }

    // Rescale: a scanned/typed VIN is an EXISTING unit — look it up and add it
    // to the rescanned list (its own record gets updated on finish; no new VIN).
    // UPC/SKU still fall through to the product lookup below (new/unlabeled stock).
    if (isRescale && !gated) {
      setMBusy(true);
      let handled = false;
      try { handled = await rescaleScan(c, setMError, (code) => addCode(code, { gated: true })); } finally { setMBusy(false); }
      if (handled) return;
    }

    const isUpc = isUpcCode(c);
    setMBusy(true);
    try {
      const { product: p0 } = isUpc ? await api.searchUpc(c) : await api.searchSku(c);
      const { p, codeCheck, codeCheckUpcs } = applyCodeDecision(p0, isUpc ? c : '');
      const incoming = {
        name: p.name || '', sku: p.sku || '', image: p.image || '', source: p.source || 'manual', codeCheck, codeCheckUpcs,
        // Two different things: `upc` describes the shoe (either code, for display),
        // `scannedUpc` is the code scanned off THIS size's box — only the latter is
        // ever stamped on a unit. A SKU lookup's UPC belongs to whichever size the
        // catalogue happened to return, so it never counts as scanned.
        upc: (isUpc ? c : '') || p.upc || '', scannedUpc: isUpc ? c : '',
        scannedSize: p.scannedSize || null, sizeOptions: p.sizes || [],
        gender: p.gender || null, colorway: p.colorway || '',
      };
      const d = draftRef.current;
      // The catalog (StockX, or Alias fallback) didn't return a size for this
      // code — tell the user to pick it manually rather than the misleading
      // "already loaded". Happens on first scan or a later size of a loaded shoe.
      const noSize = !incoming.scannedSize;
      if (!d) {
        const rows = incoming.scannedSize ? [{ key: cartKey++, size: incoming.scannedSize, qty: 1, upc: incoming.scannedUpc }] : [];
        setDraft({ ...incoming, withBox: true, rows });
        if (noSize) setFlash({ type: 'warn', text: `Scanned ${incoming.name || c} — no size from the catalog. Pick the size manually below.` });
        else setFlash({ type: 'added', text: `✓ ${incoming.name || c}` });
        scanFeedback('added');
      } else if (!sameSku(d.sku, incoming.sku)) {
        setPendingSwitch(incoming); scanFeedback('dup'); // different shoe → confirm switch
      } else if (incoming.scannedSize) {
        setDraft({ ...d, rows: bumpSize(d.rows, incoming.scannedSize, incoming.scannedUpc), codeCheck: d.codeCheck || incoming.codeCheck, codeCheckUpcs: [...new Set([...(d.codeCheckUpcs || []), ...(incoming.codeCheckUpcs || [])])] });
        setFlash({ type: 'added', text: `+1 · size ${incoming.scannedSize}` }); scanFeedback('added');
      } else {
        // No size off this box — but if only Alias knew it, the box still has to be read
        // before the size picked for it counts (it would otherwise ride a checked draft).
        if (incoming.codeCheck) setDraft({ ...d, codeCheck: d.codeCheck || incoming.codeCheck, codeCheckUpcs: [...new Set([...(d.codeCheckUpcs || []), ...incoming.codeCheckUpcs])] });
        setFlash({ type: 'warn', text: 'Scanned, but no size from the catalog for this code. Pick the size manually below.' }); scanFeedback('dup');
      }
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      // Nothing started yet: open a blank shoe carrying the code, so a pair the
      // catalogue doesn't know can still be typed in with its sizes — an error and
      // an empty modal was a dead end.
      if (!draftRef.current) {
        setDraft({ name: '', sku: isUpcCode(c) ? '' : c.toUpperCase(), image: '', source: 'manual', upc: isUpcCode(c) ? c : '', scannedUpc: '',
          scannedSize: null, sizeOptions: [], gender: null, colorway: '', withBox: true, rows: [] });
        setMError(`${err.timeout ? 'Catalogue timed out' : 'Not found'} · ${c} — type the name, then pick the sizes`);
      } else setMError(err.message);
      scanFeedback('dup');
    } finally { setMBusy(false); }
  }

  // Validate the draft and build a completed item from the draft, RESERVING real
  // VINs up front so they are visible in the cart before submit — the warehouse
  // needs the VIN while handling each unit (especially no-box shoes, which must
  // be stickered/noted by hand). Reserved-but-uncommitted numbers are never
  // reused (a gap is safer than risking the same VIN on two different shoes), so
  // abandoning a session can leave harmless gaps in the sequence.
  async function buildItemFromDraft(d) {
    if (!d || !String(d.name).trim()) { setMError('Scan or type a product first.'); return null; }
    const rows = (d.rows || []).filter((r) => String(r.size).trim());
    if (!rows.length) { setMError('Add at least one size.'); return null; }
    const total = rows.reduce((a, r) => a + Math.max(1, Number(r.qty) || 1), 0);
    let vins = [];
    // Raw 1ID mode mints nothing, same as rapidScan: each pair's number is the sticker
    // scanned onto it next. Minting here filled every pair's VIN slot, so the sticker
    // had nowhere to go and the pair saved under a number no shoe is wearing.
    if (!rawVinsRef.current) {
      // Rescale, after an unknown 1ID: the first pair of this shoe is the one wearing it.
      const worn = isRescale ? takeWornVin() : null;
      try {
        const res = total - (worn ? 1 : 0) > 0 ? await api.reserveVins(total - (worn ? 1 : 0), header.dateReceived) : { vins: [] };
        vins = [...(worn ? [worn] : []), ...(res.vins || [])];
      } catch (err) { if (err.unauthorized) { onSignOut(); return null; } vins = worn ? [worn] : []; /* else proceed; server assigns on commit */ }
    }
    let idx = 0;
    const sizes = rows.map((r) => {
      const qty = Math.max(1, Number(r.qty) || 1);
      const vs = vins.slice(idx, idx + qty); idx += qty;
      return { key: r.key, size: r.size, qty, upc: r.upc || '', vins: vs };
    });
    // The check rides to the line even when the SKU was retyped in the draft: the code
    // may be right then, but the name and photo are still Alias's shoe (the line asks
    // to look the typed code up — AliasCodeCheck's `current`).
    const codeCheck = d.codeCheck || '';
    const codeCheckUpcs = codeCheck ? d.codeCheckUpcs || [] : [];
    return { key: cartKey++, name: d.name, sku: d.sku, image: d.image, source: d.source, upc: d.upc, gender: d.gender || null, colorway: d.colorway || null, withBox: d.withBox !== false, goatOnly: d.goatOnly === true, preSell: preSellDefaultRef.current, codeCheck, codeCheckUpcs, sizes };
  }
  // Add a completed item to the cart, MERGING into an existing item when it's the
  // same product + same box status (so the same shoe scanned in two sessions
  // shows as one line with combined sizes/quantities/VINs). Different box status
  // stays separate (boxed vs no-box are tracked apart).
  function addOrMergeItem(item) {
    setItems((arr) => {
      // `!!` on goatOnly: a manifest row never sets it, and `undefined !== false` sent a
      // shoe picked off the PO to its own "not on PO" line instead of onto its rows.
      const i = arr.findIndex((x) => x.withBox === item.withBox && !!x.boxSwap === !!item.boxSwap && !!x.goatOnly === !!item.goatOnly
        && (x.preSell === true) === (item.preSell === true) && sameSku(x.sku, item.sku) && sameCheck(x, item));
      const sheet = poBoxHasChecklistRef.current;
      const firstSize = [...item.sizes].sort(compareSizes)[0];
      // Newest scanned shoe shows on top (Feature 3) — prepend new lines. A PO sheet is
      // read top to bottom, so there an unexpected shoe goes below it instead.
      if (i === -1) {
        if (sheet && firstSize) lastHitRef.current = { itemKey: item.key, sizeKey: firstSize.key };
        return sheet ? [...arr, item] : [item, ...arr];
      }
      const sizes = arr[i].sizes.map((s) => ({ ...s, vins: [...(s.vins || [])] }));
      let hitKey = null;
      for (const s of [...item.sizes].sort(compareSizes)) {
        const j = sizes.findIndex((z) => z.size === s.size);
        if (j === -1) {
          sizes.push({ key: cartKey++, size: s.size, qty: s.qty, upc: s.upc || '', vins: s.vins || [] });
          hitKey = hitKey ?? sizes[sizes.length - 1].key;
        } else {
          sizes[j].qty = (Number(sizes[j].qty) || 0) + s.qty; sizes[j].vins = [...sizes[j].vins, ...(s.vins || [])];
          sizes[j].upc = sizes[j].upc || s.upc || '';
          hitKey = hitKey ?? sizes[j].key;
        }
      }
      const updated = { ...arr[i], sizes, codeCheckUpcs: [...new Set([...(arr[i].codeCheckUpcs || []), ...(item.codeCheckUpcs || [])])] };
      // On the sheet the shoe keeps its place, and the next 1ID is aimed at what was
      // just counted (smallest size first), not at the first short row on the page.
      if (sheet) {
        if (hitKey != null) lastHitRef.current = { itemKey: arr[i].key, sizeKey: hitKey };
        return arr.map((x, idx) => (idx === i ? updated : x));
      }
      // Float the just-touched shoe to the top too (most recently scanned).
      return [updated, ...arr.filter((_, idx) => idx !== i)];
    });
  }
  async function completeItem() {
    setMBusy(true);
    try {
      const item = await buildItemFromDraft(draftRef.current);
      if (!item) return;
      addOrMergeItem(item);
      lastPairRef.current = null;
      closeAddItem();
      if (rawVinsRef.current) {
        const n = item.sizes.reduce((a, s) => a + (Number(s.qty) || 0), 0);
        setFlash({ type: 'added', text: preSellHeld(item)
          ? `✓ ${item.name || item.sku} · ${n} pair${n === 1 ? '' : 's'} — pre-sell, no 1ID needed. Untick Pre-sell on it if ${n === 1 ? 'it wasn’t' : 'they weren’t'} pre-sold.`
          : `✓ ${item.name || item.sku} · ${n} pair${n === 1 ? '' : 's'} — now scan a 1ID onto each; the bar names the size it goes on` });
      }
      // Back to the scan bar: the stickers (or the next shoe) come in there.
      if (poBoxHasChecklistRef.current) scanInputRef.current?.focus({ preventScroll: true });
    } finally { setMBusy(false); }
  }
  async function confirmSwitch() {
    setMBusy(true);
    try {
      const item = await buildItemFromDraft(draftRef.current);
      if (!item) return; // current invalid — keep editing it (prompt stays)
      addOrMergeItem(item);
      lastPairRef.current = null;
      const next = pendingSwitch; setPendingSwitch(null);
      const rows = next.scannedSize ? [{ key: cartKey++, size: next.scannedSize, qty: 1, upc: next.scannedUpc }] : [];
      setDraft({ ...next, withBox: true, rows });
      setFlash({ type: 'added', text: `✓ ${next.name || ''}` });
    } finally { setMBusy(false); }
  }

  // ---- Rapid scan handler --------------------------------------------------
  // Every scan is added OPTIMISTICALLY: the line appears immediately as pending
  // and the catalogue lookup resolves behind it, so the next scan never waits.
  // Two failure modes are deliberately kept *in the list* rather than thrown away
  // in a flash message nobody was watching while scanning:
  //   • lookup failed        → a red line carrying the raw code, fixed on Review
  //   • no size in the catalogue → a red "size?" row, fixed here or on Review
  // A wrong product (the catalogue answering a Nike scan with an adidas) can't be
  // caught here at all — Review is where that gets corrected, which is the whole
  // trade for scanning this fast.
  // Bind a scanned pre-printed sticker to the pair that's waiting for one.
  //
  // Which pair: the newest line still short a sticker (the cart prepends, so that's
  // the one just scanned) — matching what the hand is doing, shoe then sticker.
  //
  // The server check is ADVISORY. If it can't be reached we bind anyway and say so,
  // because a warehouse with flaky Wi-Fi is the entire reason this mode exists — the
  // one thing it must never do is stop intake. Nothing is lost by that: `items.vin` is
  // UNIQUE NOT NULL, so a sticker that's secretly already on another shoe is refused
  // at commit, naming itself, rather than being silently accepted.
  // Briefly, a 1ID just put on may not be in the cart mirror yet — it still counts as used.
  const inCart = (vin) => itemsRef.current.some((it) => (it.queuedVins || []).includes(vin) || it.sizes.some((sz) => (sz.vins || []).includes(vin)))
    || recentBindsRef.current.some((r) => r.vin === vin && Date.now() - r.at < 1500);
  const noteBind = (key, vin) => { recentBindsRef.current = [...recentBindsRef.current.filter((r) => Date.now() - r.at < 4000 && r.vin !== vin), { key, vin, at: Date.now() }]; };
  // Put a 1ID on a pair of a row that NEEDS one (its pairs are interchangeable).
  function putSticker({ itemKey, sizeKey, vin }) {
    noteBind(`${itemKey}:${sizeKey}`, vin);
    setItems((arr) => arr.map((it) => {
      if (it.key !== itemKey || it.pending) return it;
      const sz = it.sizes.find((z) => z.key === sizeKey);
      if (!sz || (Number(sz.qty) || 0) <= stuck(sz)) return it;
      // Only real stickers stay in the slot: a dated number left there is on nothing.
      return { ...it, sizes: it.sizes.map((z) => (z.key === sizeKey ? { ...z, vins: [...keepRoll(z.vins), vin] } : z)) };
    }));
  }
  // Take a 1ID back off — wherever it is now (the row it went on may have merged since).
  function takeSticker(vin) {
    recentBindsRef.current = recentBindsRef.current.filter((r) => r.vin !== vin);
    for (const [k, v] of queuedRef.current) if (v === vin) queuedRef.current.delete(k);
    setItems((arr) => arr.map((it) => ((it.queuedVins || []).includes(vin) ? { ...it, queuedVins: it.queuedVins.filter((v) => v !== vin) }
      : !it.sizes.some((z) => (z.vins || []).includes(vin)) ? it : {
        ...it, sizes: it.sizes.map((z) => ((z.vins || []).includes(vin) ? { ...z, vins: z.vins.filter((v) => v !== vin) } : z)),
      })));
  }
  const sameLineKeys = (x, y) => x.withBox === y.withBox && !!x.boxSwap === !!y.boxSwap && !!x.goatOnly === !!y.goatOnly && sameSku(x.sku, y.sku) && sameCheck(x, y);
  // "THIS pair was not pre-sold" (a 1ID scanned straight after the shoe): the pair leaves
  // its ticked line and goes, with its 1ID, onto an UNTICKED line of the same shoe — the
  // one already there, or a new one. A ticked line holding just that one pair is simply
  // unticked in place. `info` says where it came from, so Undo can put it back.
  function splitOut(arr, from, vin, info) {
    const line = arr.find((x) => x.key === from.itemKey);
    const sz = line?.sizes.find((z) => z.key === from.sizeKey);
    if (!line || line.pending || !sz || !preSellHeld(line) || line.expected || (Number(sz.qty) || 0) < 1) return arr;
    const units = line.sizes.reduce((a, z) => a + Math.max(0, Number(z.qty) || 0), 0);
    const sib = arr.find((x) => x.key !== line.key && !x.pending && !x.failed && !x.expected && x.preSell !== true && sameLineKeys(x, line));
    if (units === 1 && !sib) {
      info.inPlace = true;
      return arr.map((x) => (x.key !== line.key ? x : { ...x, preSell: false, sizes: x.sizes.map((z) => (z.key === sz.key ? { ...z, vins: [...keepRoll(z.vins), vin] } : z)) }));
    }
    const q = (Number(sz.qty) || 1) - 1;
    const rest = { ...line, sizes: line.sizes.flatMap((z) => (z.key !== sz.key ? [z] : q === 0 ? [] : [{ ...z, qty: q, scanned: Math.max(0, Math.min(q, (Number(z.scanned) || 0) - 1)), vins: (z.vins || []).slice(0, q) }])) };
    const one = { key: info.sizeKey, size: sz.size, qty: 1, scanned: 1, needsSize: !!sz.needsSize, upc: sz.upc || '', vins: [vin] };
    let out = arr.flatMap((x) => (x.key !== line.key ? [x] : rest.sizes.length ? [rest] : []));
    if (sib) {
      const j = String(sz.size || '').trim() ? sib.sizes.findIndex((z) => z.size === sz.size) : -1;
      const sizes = j === -1 ? [...sib.sizes, one]
        : sib.sizes.map((z, n) => (n !== j ? z : { ...z, qty: (Number(z.qty) || 0) + 1, scanned: (Number(z.scanned) || 0) + 1, upc: z.upc || one.upc, vins: [...(z.vins || []), vin] }));
      return out.map((x) => (x.key === sib.key ? { ...x, sizes } : x));
    }
    const fresh = { ...line, key: info.itemKey, preSell: false, sizes: [one] };
    // Beside the shoe it came from — the two halves of one shoe read as one.
    const at = out.findIndex((x) => x.key === line.key);
    return at === -1 ? [fresh, ...out] : [...out.slice(0, at), fresh, ...out.slice(at)];
  }
  // …and back again: the pair returns to a ticked line of that shoe, without the 1ID.
  function splitBack(arr, vin, info) {
    const holder = arr.find((x) => x.sizes.some((z) => (z.vins || []).includes(vin)));
    if (!holder) return arr;
    const hz = holder.sizes.find((z) => (z.vins || []).includes(vin));
    if (info.inPlace && holder.sizes.reduce((a, z) => a + Math.max(0, Number(z.qty) || 0), 0) === 1) {
      return arr.map((x) => (x.key !== holder.key ? x : { ...x, preSell: true, sizes: x.sizes.map((z) => ({ ...z, vins: (z.vins || []).filter((v) => v !== vin) })) }));
    }
    const q = (Number(hz.qty) || 1) - 1;
    const left = { ...holder, sizes: holder.sizes.flatMap((z) => (z.key !== hz.key ? [z] : q === 0 ? [] : [{ ...z, qty: q, scanned: Math.max(0, Math.min(q, (Number(z.scanned) || 0) - 1)), vins: z.vins.filter((v) => v !== vin) }])) };
    let out = arr.flatMap((x) => (x.key !== holder.key ? [x] : left.sizes.length ? [left] : []));
    const home = out.find((x) => x.key !== holder.key && !x.pending && !x.failed && !x.expected && x.preSell === true && sameLineKeys(x, holder));
    const one = { key: cartKey++, size: hz.size, qty: 1, scanned: 1, needsSize: !!hz.needsSize, upc: hz.upc || '', vins: [] };
    if (home) {
      const j = String(hz.size || '').trim() ? home.sizes.findIndex((z) => z.size === hz.size) : -1;
      const sizes = j === -1 ? [...home.sizes, one] : home.sizes.map((z, n) => (n !== j ? z : { ...z, qty: (Number(z.qty) || 0) + 1, scanned: (Number(z.scanned) || 0) + 1 }));
      info.back = { itemKey: home.key, sizeKey: j === -1 ? one.key : home.sizes[j].key };
      return out.map((x) => (x.key === home.key ? { ...x, sizes } : x));
    }
    const fresh = { ...holder, key: cartKey++, preSell: true, sizes: [one] };
    info.back = { itemKey: fresh.key, sizeKey: one.key };
    return [fresh, ...out];
  }

  // 1IDs that were scanned but are NOT on a pair (refused, nothing to go on …). A flash is
  // gone with the next scan and nobody watches the screen while scanning fast, so they are
  // kept in a list on the step until dismissed — a silent drop is what puts every later
  // sticker one shoe out of step.
  const [missedStickers, setMissedStickers] = useState([]);
  const [guideShut, setGuideShut] = useState(0); // the "?" guide: bumped to close it (a scan came in)
  const noteMiss = (vin, why) => setMissedStickers((m) => [...m.filter((x) => x.vin !== vin), { vin, why }].slice(-20));
  const missed = (vin, why) => { setFlash({ type: 'dup', text: `1ID ${vin} ${why}` }); scanFeedback('dup'); noteMiss(vin, why); };
  // Ask the server about a 1ID that is ALREADY on its pair; take it back off if refused.
  function checkAfter(vin, where) {
    let bad = '';
    const check = api.checkVin(vin).then((r) => {
      if (r.state === 'assigned') bad = `is already used${r.item ? ` (on ${r.item.sku || r.item.name || r.item.vin})` : ''}`;
      else if (r.state === 'void') bad = 'was voided';
      // Not one of ours on record: it stays on the pair (as it always did), but say so.
      else if (r.state === 'unknown') setFlash({ type: 'dup', text: `1ID ${vin} is on ${where}, but it is not in the printed stock — check the sticker` });
    }, (err) => { if (err.unauthorized) onSignOut(); /* unreachable → it stays on; the commit refuses a used number by name */ })
      .then(() => {
        pendingChecksRef.current.delete(check);
        if (!bad) return;
        takeSticker(vin);
        missed(vin, `${bad} — taken back off ${where}. Grab another sticker and scan it onto that row`);
        api.scanFailure({ code: vin, reason: bad === 'was voided' ? 'void' : 'assigned', detail: `taken back off ${where}`, screen: 'receiving' });
      });
    pendingChecksRef.current.add(check);
  }
  async function bindSticker(code) {
    const vin = String(code).trim().toUpperCase();
    const preShip = !!preSellDefaultRef.current;
    const slot = pickStickerSlot(itemsRef.current);
    if (slot?.pending) {
      // The shoe scanned a moment ago is still being looked up. Putting this 1ID on any
      // OTHER pair would be a guess — and on a pre-sell shipment a wrong guess lists
      // somebody's order. Nothing is bound; the same sticker is scanned again.
      setFlash({ type: 'dup', text: `Still looking that shoe up — scan ${vin} again in a second.` });
      scanFeedback('dup');
      api.scanFailure({ code: vin, reason: 'presell_sticker_early', screen: 'receiving' });
      return;
    }
    if (slot?.sheet) {
      // A row of the order's own sheet can't be split — the sheet is what the count is
      // read against. Its pairs get 1IDs once the SHOE is unticked.
      setFlash({ type: 'dup', text: `${vin} was not put on — ${slot.item.name || slot.item.sku || 'that shoe'} is ticked Pre-sell, and pre-sell pairs need no 1ID. If its pairs were NOT pre-sold, untick Pre-sell on the shoe, then scan their 1IDs.` });
      scanFeedback('dup');
      api.scanFailure({ code: vin, reason: 'presell_no_pair', detail: 'ticked row on a PO sheet', screen: 'receiving' });
      return;
    }
    if (!slot && preShip) {
      // Pre-sell shipment, nothing waiting: a 1ID only ever goes on a pair that was NOT
      // pre-sold, and it has to be said which — never guessed onto some pre-sell pair.
      setFlash({ type: 'dup', text: `${vin} has nothing to go on — pre-sell pairs need no 1ID. For a pair that was NOT pre-sold: scan the shoe, then its 1ID (or untick Pre-sell on its card).` });
      scanFeedback('dup');
      api.scanFailure({ code: vin, reason: 'presell_no_pair', screen: 'receiving' });
      return;
    }
    if (slot?.queue != null) {
      // The shoe scanned just before this 1ID is still being looked up. The 1ID is HELD on
      // that scan and goes on its pair the moment the lookup answers — never on another
      // pair, and never dropped. (Before 2026-12-16 it went on an OLDER pair or was refused,
      // and every sticker after it was then one shoe out of step.)
      if (inCart(vin)) { missed(vin, 'is already on a pair in this batch'); return; }
      const lineKey = slot.queue;
      queuedRef.current.set(lineKey, vin);
      noteBind(`queue:${lineKey}`, vin);
      setItems((arr) => {
        // Still being looked up: held on the scan. (Safe to run twice: it sets, never adds.)
        if (arr.some((it) => it.key === lineKey && it.pending)) return arr.map((it) => (it.key === lineKey ? { ...it, queuedVins: [vin] } : it));
        // The lookup answered between the scan and this update: straight onto the pair
        // that scan became (`landed` wrote it down), never anywhere else.
        const at = lastPairRef.current?.lineKey === lineKey && !lastPairRef.current.pending ? lastPairRef.current : null;
        if (!at || arr.some((it) => it.sizes.some((z) => (z.vins || []).includes(vin)))) return arr;
        return arr.map((it) => (it.key !== at.itemKey ? it : { ...it, sizes: it.sizes.map((z) => (z.key !== at.sizeKey || (Number(z.qty) || 0) <= stuck(z) ? z : { ...z, vins: [...keepRoll(z.vins), vin] })) }));
      });
      setFlash({ type: 'added', text: `✓ ${vin} → the shoe just scanned (still looking it up)` });
      scanFeedback('added');
      checkAfter(vin, 'the shoe just scanned');
      return;
    }
    if (slot?.full) {
      missed(vin, 'was NOT put on — the shoe just scanned already has its 1ID. Scan the next shoe first');
      api.scanFailure({ code: vin, reason: 'sticker_pair_full', detail: 'the shoe just scanned already has its 1ID', screen: 'receiving' });
      return;
    }
    if (!slot) {
      // Keyed on whether there IS a list, not on whether this is a PO: telling somebody
      // to tick a size off a checklist that doesn't exist is how they end up stuck.
      setFlash({ type: 'dup', text: poBoxHasChecklistRef.current
        ? `Scan the shoe first (or tick its size), then its 1ID — ${vin} has nothing to go on`
        : `Scan the shoe first, then its 1ID — ${vin} has nothing to go on` });
      scanFeedback('dup');
      noteMiss(vin, 'had no pair to go on — scan the shoe first, then its 1ID');
      api.scanFailure({ code: vin, reason: 'sticker_no_pair', detail: 'no shoe scanned to put it on', screen: 'receiving' });
      return;
    }
    const target = slot.item;
    if (inCart(vin)) {
      missed(vin, 'is already on a pair in this batch');
      api.scanFailure({ code: vin, reason: 'duplicate', detail: 'already on a pair in this cart', screen: 'receiving' });
      return;
    }
    const where = `${target.name || target.sku || 'pair'}${slot.size.size ? ` · size ${slot.size.size}` : ''}`;

    if (!preShip) {
      // An ORDINARY shipment: the 1ID goes on NOW, on the exact row pickStickerSlot named
      // (the one the screen highlighted), and the server is asked AFTER. Nothing waits on
      // the network between the scan and the bind, so a fast gun can't get a scan ahead of
      // the screen. The check stays ADVISORY (flaky Wi-Fi is why this mode exists): a
      // sticker the server refuses is taken back off, out loud, and listed as missed.
      putSticker({ itemKey: target.key, sizeKey: slot.size.key, vin });
      setFlash({ type: 'added', text: `✓ ${vin} → ${where}` });
      scanFeedback('added');
      checkAfter(vin, where);
      return;
    }

    // A PRE-SELL shipment: the 1ID goes on NOW and is checked after. Nothing waits on the
    // network, so nothing can change between the scan and the bind — the pair it lands on
    // is the pair the bar named, Undo sees scans in the order they were made, and Review
    // counts it straight away. A sticker the server then refuses is taken back off, out
    // loud (and a pair it had moved off its pre-sell line goes back: held, the safe side).
    const seq = (actionSeqRef.current += 1);
    const from = { itemKey: target.key, sizeKey: slot.size.key };
    const info = slot.optional ? { itemKey: cartKey++, sizeKey: cartKey++ } : null;
    if (slot.optional) {
      lastPairRef.current = null;            // one shoe scan buys ONE 1ID
      noteBind(`${from.itemKey}:${from.sizeKey}`, vin);
      setItems((arr) => splitOut(arr, from, vin, info));
    } else putSticker({ ...from, vin });
    // Undo takes the sticker back first, then (pressed again) the shoe it went on.
    lastScanRef.current = { sticker: { vin, from, info }, prev: lastScanRef.current };
    setCanUndo(true);
    setFlash({ type: slot.optional ? 'warn' : 'added', text: `✓ ${vin} → ${where}${slot.optional ? ' — has a 1ID, so NOT pre-sell: the PH team will list it' : ''}` });
    scanFeedback('added');

    let bad = '';
    const check = api.checkVin(vin).then((r) => {
      if (r.state === 'assigned') bad = `is already used${r.item ? ` (on ${r.item.sku || r.item.name || r.item.vin})` : ''}`;
      else if (r.state === 'void') bad = 'was voided';
    }, (err) => { if (err.unauthorized) onSignOut(); /* unreachable → it stays on; the commit refuses a used number by name */ });
    pendingChecksRef.current.add(check);
    await check;
    pendingChecksRef.current.delete(check);
    if (!bad) return;
    // Refused. Only if it is still in the cart (Undo may have taken it back already).
    const still = itemsRef.current.some((it) => it.sizes.some((z) => (z.vins || []).includes(vin))) || recentBindsRef.current.some((r) => r.vin === vin);
    if (still) {
      if (info) setItems((arr) => splitBack(arr, vin, info)); else takeSticker(vin);
      recentBindsRef.current = recentBindsRef.current.filter((r) => r.vin !== vin);
      // Out of the Undo history too — it is not on a pair any more.
      const drop = (h) => (!h ? h : h.sticker?.vin === vin ? h.prev || null : { ...h, prev: drop(h.prev) });
      lastScanRef.current = drop(lastScanRef.current);
      if (!lastScanRef.current) setCanUndo(false);
    }
    // The replacement goes on the SAME pair only when nothing was done since the scan.
    const rearm = still && !!info && info.inPlace && actionSeqRef.current === seq;
    if (rearm) lastPairRef.current = { ...from };
    setFlash({ type: 'dup', text: `1ID ${vin} ${bad} — taken back off ${where}. ${info
      ? (rearm ? 'Grab another sticker and scan it now: it goes on the same pair.' : 'That pair is pre-sell again — untick Pre-sell on its shoe if it wasn’t pre-sold, then scan a fresh 1ID.')
      : 'Grab another sticker and scan it onto that row.'}` });
    scanFeedback('dup');
    api.scanFailure({ code: vin, reason: bad === 'was voided' ? 'void' : 'assigned', detail: `taken back off ${where}`, screen: 'receiving' });
  }

  // The scan bar on the PO manifest: the shoe in hand, in whatever order the box comes
  // out. A scanned code is matched to the row it belongs to (`matchManifestRow`: the
  // size's own UPC first, then the shoe's SKU) and that row's count goes up by one —
  // the checklist is the scoreboard, not the input. Ticking a row by hand still works
  // for a box with no readable barcodes. A code that is on no row at all goes through
  // the ordinary rapid-scan resolution and lands as an unexpected line, flagged, rather
  // than being refused: it changes the count, and the count is the point.
  //
  // Until 2026-09-16 a shoe scanned here was REJECTED ("use + Add unexpected") and the
  // person had to find the row for every pair — with twenty SKUs in a box that read as
  // "scan them in the app's order", and the floor found the back door instead.
  async function manifestScan(code, { fromCamera = false } = {}) {
    const c = String(code).trim();
    if (!c) return;
    // Same camera re-read guard as rapid scan: a live camera fires the same code many
    // times a second. Never applied to a gun or a typed submit.
    if (fromCamera) {
      const now = Date.now();
      if (isCameraReread(scanRecentRef.current, c, now)) return;
      scanRecentRef.current[c] = now;
    }
    setScanInput(''); setError('');
    // Always, not just with a fine pointer: this bar exists for a gun on a phone.
    scanInputRef.current?.focus({ preventScroll: true });
    // One hand-typed code doesn't mean the next one is typed too — go back to scan
    // mode so the keyboard gets out of the way and the gun re-arms itself.
    setStickerTyping(false);
    // Raw 1ID mode, second beat: a sticker, onto the pair just scanned.
    if (rawVinsRef.current && isRollVin(c)) return bindSticker(c);
    if (isRollVin(c)) return rollStickerWhileOff(c);
    setRawOffer(false);   // a shoe scanned normally — the offer was about the last scan

    const hit = matchManifestRow(itemsRef.current, c);
    if (hit && hit.by !== 'ambiguous') {
      const got = Number(hit.size.qty) || 0;
      const exp = hit.size.expectedQty;
      setSizeQty(hit.item.key, hit.size.key, got + 1, { scanDelta: 1 });
      lastScanRef.current = { manifest: { itemKey: hit.item.key, sizeKey: hit.size.key } }; setCanUndo(true);
      const over = exp != null && got + 1 > exp;
      setFlash(over
        ? { type: 'warn', text: `${hit.item.name || hit.item.sku} · size ${hit.size.size} — that's ${got + 1}, the label declared ${exp}. Recorded as an extra.` }
        : { type: 'added', text: `✓ ${hit.item.name || hit.item.sku} · size ${hit.size.size} — ${got + 1} of ${exp ?? '?'}${rawVinsRef.current ? (preSellHeld(hit.item) ? ' · pre-sell, no 1ID needed' : ' · now its 1ID') : ''}` });
      scanFeedback(over ? 'dup' : 'added');
      return;
    }
    if (hit) {
      // A style code with no size on it, on a shoe with several sizes open. It used to
      // stop here with "tick the one you're holding" — nowhere to say "two 9s and a
      // 10". The picker opens on this shoe's sizes; Complete counts them onto the rows.
      openSkuPicker(hit.item, c);
      return;
    }
    // A typed style code that is on no row: same picker, looked up in the catalogue,
    // so a shoe the label never declared still goes in with its sizes and quantities
    // rather than as one sizeless pair.
    if (!isUpcCode(c)) return openSkuPicker(null, c);
    // Not on this label by code. The catalogue may still resolve it to an expected
    // shoe (a UPC the manifest didn't carry); rapidScan merges by SKU + size into the
    // manifest row when it does, and files an unexpected line when it doesn't.
    return rapidScan(c);
  }

  async function rapidScan(code, { fromCamera = false, gated = false } = {}) {
    const c = String(code).trim();
    if (!c) return;
    // The cooldown exists because a live camera re-reads the SAME barcode many
    // times a second. It must not apply to a gun/typed submit: six identical boxes
    // scanned back to back are six pairs, and silently dropping the fast ones is
    // exactly the failure this rapid flow can't afford.
    if (fromCamera) {
      const now = Date.now();
      if (isCameraReread(scanRecentRef.current, c, now)) return;
      scanRecentRef.current[c] = now;
    }
    setScanInput(''); setError('');
    if (hasFinePointer()) scanInputRef.current?.focus({ preventScroll: true });

    // Rescale: a VIN is an EXISTING unit — it updates its own record, no new VIN.
    // A box barcode is HELD until its 1ID is scanned (rescaleScan); `gated` is that same
    // barcode coming back to be added as new stock.
    if (isRescale && !gated && await rescaleScan(c, setError, (code) => rapidScan(code, { gated: true }))) return;

    // Raw 1ID mode, second beat: this scan is a STICKER, not a shoe.
    if (rawVinsRef.current && isRollVin(c)) return bindSticker(c);
    if (isRollVin(c)) return rollStickerWhileOff(c);
    setRawOffer(false);   // a shoe scanned normally — the offer was about the last scan

    lastPairRef.current = null;   // a new shoe — the last one is no longer "just scanned"
    const isUpc = isUpcCode(c);
    // Receiving against a PO with no per-label list (whole-order manifest, or a label
    // that declared nothing): a typed style code opens the size + quantity picker, the
    // same as on the checklist — a SKU names a shoe, not a size.
    if (isPoReceive && !isRescale && !isUpc && !isVinCode(c)) return openSkuPicker(null, c);
    const withBox = scanBoxModeRef.current;
    const boxSwap = !withBox && scanSwapRef.current;
    const lineKey = cartKey++;
    lastScanRef.current = { lineKey, vin: null }; setCanUndo(true);
    // THIS scan owns the next sticker from now on — even while its lookup is still out,
    // and even if an older scan's lookup answers after it.
    lastPairRef.current = { lineKey, pending: true };
    actionSeqRef.current += 1;
    const landed = (itemKey, sizeKey) => {
      if (lastPairRef.current?.lineKey === lineKey) lastPairRef.current = { itemKey, sizeKey, lineKey };
      // Undo of a scan steps THAT row back one, wherever the scan ended up.
      const own = (h) => (!h ? null : h.lineKey === lineKey ? h : own(h.prev));
      const mine = own(lastScanRef.current);
      if (mine) mine.pair = { itemKey, sizeKey };
    };
    const placeholder = {
      key: lineKey, pending: true, code: c, name: '', sku: '', image: '', source: 'manual',
      upc: isUpc ? c : '', gender: null, colorway: '', withBox, boxSwap, goatOnly: false, preSell: preSellDefaultRef.current, sizes: [],
    };
    // Newest on top when scanning free — below the sheet when working a manifest, so
    // the expected rows keep their place and an unexpected pair reads as the exception.
    setItems((arr) => (poBoxHasChecklistRef.current ? [...arr, placeholder] : [placeholder, ...arr]));
    setFlash({ type: 'added', text: `Scanning ${c}…` });
    scanFeedback('added');

    // Rescale, after a 1ID the system did not know: THIS box is that pair, and it keeps
    // the sticker it is wearing — nothing new is minted for it.
    const wornForThis = isRescale ? takeWornVin() : null;
    // The VIN is reserved alongside the lookup so the number is on screen for
    // stickering the moment the line resolves — even when the lookup itself fails.
    // In raw-1ID mode we mint NOTHING: the pair's number comes off the sticker that's
    // about to be scanned onto it, and minting one here would burn a sequence number
    // per scan and put a second, wrong VIN on the line.
    const [look, vin] = await Promise.all([
      (isUpc ? api.searchUpc(c) : api.searchSku(c)).then((r) => ({ ok: true, product: r.product }), (e) => ({ ok: false, err: e })),
      rawVinsRef.current
        ? Promise.resolve(null)
        : wornForThis ? Promise.resolve(wornForThis)
          : api.reserveVins(1, header.dateReceived).then((r) => r.vins?.[0] || null, () => null),
    ]);
    if (lastScanRef.current?.lineKey === lineKey) lastScanRef.current.vin = vin;

    // A size already typed in for this code earlier in the cart (see knownUpcRow).
    const known = isUpc ? knownUpcRow(itemsRef.current, c) : null;

    if (!look.ok) {
      if (look.err?.unauthorized) return onSignOut();
      // Not in the catalogue, but this code's first box was already filled in by hand
      // (name, SKU, size): this box is another of those, not a new red line to retype.
      if (known && known.item.withBox === withBox && !!known.item.boxSwap === boxSwap && !known.item.goatOnly
        && !!known.item.preSell === !!preSellDefaultRef.current) {
        const { item: kit, size: ksz } = known;
        // Undone (or removed) while the lookup was out: the pair must not come back.
        if (!itemsRef.current.some((x) => x.key === lineKey)) return;
        lastHitRef.current = { itemKey: kit.key, sizeKey: ksz.key };
        landed(kit.key, ksz.key);
        // Undo steps that row back one, the way a manifest hit is undone — the line
        // this scan opened is gone, so undoing by lineKey would remove nothing.
        if (lastScanRef.current?.lineKey === lineKey) lastScanRef.current = { manifest: { itemKey: kit.key, sizeKey: ksz.key } };
        setItems((arr) => {
          const rest = arr.filter((x) => x.key !== lineKey);
          if (rest.length === arr.length) return arr;
          const held = arr.find((x) => x.key === lineKey)?.queuedVins || [];
          const bumped = rest.map((it) => (it.key !== kit.key ? it : {
            ...it,
            sizes: it.sizes.map((s) => (s.key !== ksz.key ? s : {
              ...s, qty: (Number(s.qty) || 0) + 1, scanned: (Number(s.scanned) || 0) + 1, vins: [...(s.vins || []), ...(vin ? [vin] : []), ...held],
            })),
          }));
          if (poBoxHasChecklistRef.current) return bumped;
          const top = bumped.find((x) => x.key === kit.key);
          return top ? [top, ...bumped.filter((x) => x.key !== kit.key)] : bumped;
        });
        setFlash({ type: 'added', text: `✓ ${kit.name || kit.sku || c} · size ${ksz.size} — same code as the box you sized` });
        return;
      }
      const failKey = cartKey++;
      landed(lineKey, failKey);
      setItems((arr) => arr.map((it) => (it.key !== lineKey ? it : {
        ...it, pending: false, failed: true, queuedVins: [], sizes: [{ key: failKey, size: '', qty: 1, needsSize: true, upc: isUpc ? c : '', vins: [...(vin ? [vin] : []), ...(it.queuedVins || [])] }],
      })));
      setFlash({ type: 'dup', text: look.err?.timeout
        ? `Catalogue timed out · ${c} — scan it again, or fill it in below`
        : `Not found · ${c} — fill it in below` });
      scanFeedback('dup');
      return;
    }

    const { p, codeCheck, codeCheckUpcs } = applyCodeDecision(look.product || {}, isUpc ? c : '');
    // The catalogue's size wins; failing that, the size already typed for this code.
    const remembered = !p.scannedSize && known ? String(known.size.size).trim() : '';
    const size = p.scannedSize || remembered;
    setItems((arr) => {
      // Undone (or removed) while the lookup was out: the pair must not come back by
      // merging into the shoe already in the cart.
      if (!arr.some((x) => x.key === lineKey)) return arr;
      // A re-released shoe comes back with several style codes and no way for the
      // server to know which is printed on THIS box. If the warehouse has already
      // picked one for this shoe earlier in the cart, apply it silently — the whole
      // point is to be asked once per shoe, not once per pair.
      const opts = p.skuOptions || [];
      const picked = opts.length > 1 ? pickedCodeFor(arr, opts) : null;
      // A 1ID scanned while this lookup was out: it goes on THIS pair, wherever it lands.
      const held = arr.find((x) => x.key === lineKey)?.queuedVins || [];
      const own = [...(vin ? [vin] : []), ...held];
      const resolved = {
        key: lineKey, name: p.name || '', sku: picked || p.sku || '', image: p.image || '', source: p.source || 'manual',
        skuOptions: opts, codeCheck, codeCheckUpcs,
        // The line's `upc` is for display only. The code that gets STAMPED on the
        // pair rides on its size row, and only when it was really scanned off that
        // box — a SKU lookup's UPC is some other size's and merging this line into
        // one already in the cart must not lend it around.
        upc: (isUpc ? c : '') || p.upc || '', gender: p.gender || null, colorway: p.colorway || '',
        sizeOptions: p.sizes || [], withBox, boxSwap, goatOnly: false, preSell: preSellDefaultRef.current,
        sizes: [{ key: cartKey++, size, qty: 1, scanned: 1, needsSize: !size, upc: isUpc ? c : '', vins: own }],
      };
      // Fold into the same shoe already in the cart (same product AND same box /
      // GOAT status — boxed and no-box pairs are tracked apart).
      const i = arr.findIndex((x) => x.key !== lineKey && !x.pending && !x.failed
        && x.withBox === withBox && !!x.boxSwap === boxSwap && !!x.goatOnly === false && !!x.preSell === !!resolved.preSell && sameSku(x.sku, resolved.sku) && sameCheck(x, resolved));
      if (i === -1) {
        // On a PO sheet a new line sits BELOW the expected rows, so "first short row"
        // would hand its sticker to some other pair — aim it at this one.
        if (poBoxHasChecklistRef.current) lastHitRef.current = { itemKey: lineKey, sizeKey: resolved.sizes[0].key };
        landed(lineKey, resolved.sizes[0].key);
        return arr.map((it) => (it.key === lineKey ? resolved : it));
      }
      const sizes = arr[i].sizes.map((s) => ({ ...s, vins: [...(s.vins || [])] }));
      // A blank size always starts its OWN row — two unknown sizes are not one
      // size scanned twice.
      const j = size ? sizes.findIndex((z) => z.size === size) : -1;
      if (j === -1) sizes.push({ key: cartKey++, size, qty: 1, scanned: 1, needsSize: !size, upc: isUpc ? c : '', vins: own });
      else {
        sizes[j].qty += 1; sizes[j].vins.push(...own);
        // It reached this row off a SCAN, even though the manifest didn't carry the
        // code — the catalogue resolved it to this shoe and size. Counts as scanned.
        sizes[j].scanned = (Number(sizes[j].scanned) || 0) + 1;
        if (isUpc && !sizes[j].upc) sizes[j].upc = c;
      }
      const merged = { ...arr[i], sizes, image: arr[i].image || resolved.image };
      landed(arr[i].key, sizes[j === -1 ? sizes.length - 1 : j].key);
      // On a PO manifest the list is a fixed sheet read top to bottom, so the shoe
      // stays where it is and the next sticker is aimed by the hit, not by position.
      if (poBoxHasChecklistRef.current) {
        const row = sizes[j === -1 ? sizes.length - 1 : j];
        lastHitRef.current = { itemKey: arr[i].key, sizeKey: row.key };
        return arr.filter((x) => x.key !== lineKey).map((x) => (x.key === arr[i].key ? merged : x));
      }
      // Float the just-scanned shoe to the top and drop the pending placeholder.
      return [merged, ...arr.filter((x, idx) => idx !== i && x.key !== lineKey)];
    });
    setFlash(size
      ? { type: 'added', sticky: !!wornForThis, text: wornForThis
        ? `New pair. ${wornForThis} was not in our records — added as ${p.name || c} · size ${size} from the box barcode.`
        : `✓ ${p.name || c} · size ${size}${remembered ? ' — same code as the box you sized' : ''}` }
      : { type: 'warn', text: `${wornForThis ? `New pair ${wornForThis}: ` : ''}${p.name || c} — no size from the catalogue, set it below` });
  }

  // One-tap reversal of the last scan: drop the whole line if it's still the
  // scan's own, otherwise pull that unit's VIN back out of the shoe it merged into.
  function undoLastScan() {
    const last = lastScanRef.current;
    if (!last) return;
    lastScanRef.current = null; setCanUndo(false); lastPairRef.current = null;
    recentBindsRef.current = []; actionSeqRef.current += 1;
    // The last scan was a 1ID (pre-sell shipments keep it in the history): take THAT
    // sticker back off. If it had moved its pair off a pre-sell line, the pair goes back
    // (held again). The shoe it went on is the next Undo.
    if (last.sticker) {
      const { vin, info } = last.sticker;
      const prev = last.prev || null;
      if (info) {
        setItems((arr) => {
          const next = splitBack(arr, vin, info);
          // The shoe scan underneath now lives where the pair went back to.
          if (info.back && prev?.pair) prev.pair = info.back;
          return next;
        });
      } else takeSticker(vin);
      if (prev) { lastScanRef.current = prev; setCanUndo(true); }
      setFlash({ type: 'warn', text: `1ID ${vin} taken back off — it is free to use again${info ? '; that pair is pre-sell again' : ''}` });
      return;
    }
    // ONE scan is ONE pair. When the scan's pair sits on a row holding more than that
    // pair — it merged into a shoe already in the cart, or later scans merged into ITS
    // line — step that row back one instead of dropping the line (which removed every
    // pair on it) or, with no reserved number to find it by, removing nothing at all.
    if (!last.manifest && last.pair) {
      const line = itemsRef.current.find((x) => x.key === last.pair.itemKey);
      const units = line ? line.sizes.reduce((a, z) => a + Math.max(0, Number(z.qty) || 0), 0) : 0;
      const viaVin = last.vin && line?.sizes.some((z) => (z.vins || []).includes(last.vin));
      if (line && (line.key !== last.lineKey || units > 1) && !viaVin) {
        const { itemKey, sizeKey } = last.pair;
        // A row of the order's own sheet is never removed — the warehouse still has to
        // count against it. Step its count back the way a manifest hit is undone.
        if (line.expected) {
          const z = line.sizes.find((x) => x.key === sizeKey);
          if (z) setSizeQty(itemKey, sizeKey, (Number(z.qty) || 1) - 1, { scanDelta: -1 });
          setFlash({ type: 'warn', text: 'Last scan removed' });
          return;
        }
        setItems((arr) => arr.flatMap((it) => {
          if (it.key !== itemKey) return [it];
          const sizes = it.sizes.flatMap((z) => {
            if (z.key !== sizeKey) return [z];
            const q = Math.max(0, (Number(z.qty) || 1) - 1);
            return q === 0 ? [] : [{ ...z, qty: q, scanned: Math.max(0, Math.min(q, (Number(z.scanned) || 0) - 1)), vins: (z.vins || []).slice(0, q) }];
          });
          return sizes.length ? [{ ...it, sizes }] : [];
        }));
        setFlash({ type: 'warn', text: 'Last scan removed' });
        return;
      }
    }
    // A scan that landed on a manifest row is undone by stepping that row back one —
    // the row itself stays, it was expected. setSizeQty trims the last sticker with it.
    if (last.manifest) {
      const it = itemsRef.current.find((x) => x.key === last.manifest.itemKey);
      const sz = it?.sizes.find((z) => z.key === last.manifest.sizeKey);
      // -1 on the scanned count too: undoing a SCAN must not leave the row claiming
      // that pair was seen. Clamping alone would keep it when the row also holds
      // hand-counted pairs.
      if (sz) setSizeQty(it.key, sz.key, (Number(sz.qty) || 1) - 1, { scanDelta: -1 });
      setFlash({ type: 'warn', text: 'Last scan removed' });
      return;
    }
    setItems((arr) => arr.flatMap((it) => {
      if (it.key === last.lineKey) return [];
      if (!last.vin || !it.sizes.some((s) => (s.vins || []).includes(last.vin))) return [it];
      const sizes = it.sizes.flatMap((s) => {
        if (!(s.vins || []).includes(last.vin)) return [s];
        const q = Math.max(0, (Number(s.qty) || 1) - 1);
        return q === 0 ? [] : [{ ...s, qty: q, vins: (s.vins || []).filter((v) => v !== last.vin) }];
      });
      return sizes.length ? [{ ...it, sizes }] : [];
    }));
    setFlash({ type: 'warn', text: 'Last scan removed' });
  }

  // The pick, rendered ON the line instead of in a modal: rapid scan must never stop
  // for a dialog (that is the whole trade the mode makes), so this behaves exactly
  // like an unknown size — it sits in the list, is answerable here or on Review, and
  // blocks the commit until it is answered.
  const skuChoice = (it) => {
    if (!needsSku(it)) return null;
    return (
      <div className="recv-sku-pick">
        <span className="recv-sku-pick-lbl">
          This shoe is sold under <b>{it.skuOptions.length}</b> style codes — pick the one printed on the box
        </span>
        <div className="recv-sku-pick-opts" role="group" aria-label="Style code printed on the box">
          {it.skuOptions.map((c) => (
            <button key={c} type="button" className="btn sm" onClick={() => pickSku(it.key, c)}>{c}</button>
          ))}
        </div>
      </div>
    );
  };

  // A scan's product, with this session's answer for its barcode applied. Returns the
  // product to file, the Alias code still waiting on a look at the box ('' = none) and
  // the barcode(s) that answer is owed for. Asked once per BARCODE (each size's box has
  // its own) — never per code, so a real Jordan 16 in the same cart is never
  // "corrected" into the 15. Not asked when the PO's own list declares the shoe under
  // the same code: the supplier's manifest is a second record that already agrees, and
  // a disagreement still asks (it lands as an overage line until it's answered).
  function applyCodeDecision(p, upc) {
    const none = { p, codeCheck: '', codeCheckUpcs: [] };
    const alias = aliasOnlyCode(p, upc);
    if (!alias) return none;
    const told = codeDecisionsRef.current.get(upc);
    if (told) return { ...none, p: told.fix ? { ...p, ...told.fix } : p };
    const flat = alias.toUpperCase().replace(/[\s-]/g, '');
    if (itemsRef.current.some((x) => x.expected && sameSku(x.sku, alias)) || orderSkusRef.current.has(flat)) return none;
    return { p, codeCheck: alias, codeCheckUpcs: [upc] };
  }
  // Two lines may stack only when neither is waiting on the box, or both are waiting
  // on the same barcode(s). Otherwise answering one line would carry pairs it was never
  // asked about: a checked size 7 must not turn into a 15 because the size 9 box did.
  function sameCheck(x, y) {
    if (!x.codeCheck && !y.codeCheck) return true;
    if (!x.codeCheck || !y.codeCheck) return false;
    return (y.codeCheckUpcs || []).every((u) => (x.codeCheckUpcs || []).includes(u));
  }
  // An answered line joins the line already holding that shoe (same code and box /
  // GOAT / pre-sell status) — "different code" on a PO overage lands its pairs on the
  // manifest row they belong to. Sizes are summed with their stickers and scan counts.
  function foldAnswered(arr, itemKey, patch) {
    const cur = arr.find((x) => x.key === itemKey);
    if (!cur) return arr;
    const line = { ...cur, ...patch, codeCheck: '', codeCheckUpcs: [] };
    const i = !String(line.name || '').trim() ? -1 : arr.findIndex((x) => x.key !== itemKey && !x.pending && !x.failed && !x.codeCheck
      && x.withBox === line.withBox && !!x.boxSwap === !!line.boxSwap && !!x.goatOnly === !!line.goatOnly && !!x.preSell === !!line.preSell && sameSku(x.sku, line.sku));
    if (i === -1) return arr.map((x) => (x.key === itemKey ? line : x));
    const sizes = arr[i].sizes.map((z) => ({ ...z, vins: [...(z.vins || [])] }));
    for (const s of line.sizes) {
      const j = String(s.size || '').trim() ? sizes.findIndex((z) => z.size === s.size) : -1;
      if (j === -1) { sizes.push({ ...s }); continue; }
      sizes[j].qty = (Number(sizes[j].qty) || 0) + (Number(s.qty) || 0);
      sizes[j].scanned = (Number(sizes[j].scanned) || 0) + (Number(s.scanned) || 0);
      sizes[j].vins = [...sizes[j].vins, ...(s.vins || [])];
      sizes[j].upc = sizes[j].upc || s.upc || '';
    }
    const into = arr[i].key;
    return arr.filter((x) => x.key !== itemKey).map((x) => (x.key === into ? { ...x, sizes } : x));
  }
  // "The box says the same code" — the line files as Alias had it.
  function confirmCode(itemKey) {
    const it = itemsRef.current.find((x) => x.key === itemKey);
    if (!it) return;
    for (const u of it.codeCheckUpcs || []) codeDecisionsRef.current.set(u, { fix: null });
    setItems((arr) => foldAnswered(arr, itemKey, {}));
  }
  // "The box says another code" — already looked up (AliasCodeCheck), so the name and
  // photo change with it. Not in the catalogue: the name is blanked, which opens the
  // line's name field and blocks the commit until it's typed.
  function fixCode(itemKey, fix) {
    const it = itemsRef.current.find((x) => x.key === itemKey);
    if (!it) return;
    const { found, sizes, ...rest } = fix;
    for (const u of it.codeCheckUpcs || []) codeDecisionsRef.current.set(u, { fix: { ...rest, sizes } });
    setItems((arr) => foldAnswered(arr, itemKey, {
      ...rest, sizeOptions: sizes.length ? sizes : it.sizeOptions, failed: false,
    }));
    setFlash(found
      ? { type: 'added', text: `✓ Changed to ${fix.name || fix.sku} — ${fix.sku}` }
      : { type: 'warn', text: `${fix.sku} isn't in the catalogue — type the shoe's name on the line` });
  }
  // Which boxes to look at: their sizes when known, else the barcode's last digits.
  function codeCheckWhere(it) {
    const ups = it.codeCheckUpcs || [];
    const sizes = [...new Set(it.sizes.filter((s) => ups.includes(s.upc) && String(s.size || '').trim()).map((s) => s.size))];
    if (sizes.length) return `the size ${sizes.join(', ')} box${sizes.length === 1 ? '' : 'es'}`;
    return ups.length ? `the box with barcode …${ups.map((u) => u.slice(-4)).join(', …')}` : '';
  }
  // On the line, like the style-code pick — rapid scan never stops for a dialog.
  const codeCheckUi = (it) => (!needsCodeCheck(it) ? null : (
    <AliasCodeCheck key={`${it.key}:${it.codeCheck}`} code={it.codeCheck} current={it.sku} where={codeCheckWhere(it)}
      onConfirm={() => confirmCode(it.key)} onFix={(f) => fixCode(it.key, f)} onSignOut={onSignOut} />
  ));

  // Has this cart already settled which code this shoe goes under? Matches on the
  // OPTION SET, not the shoe, so every size of the same re-release inherits the one
  // answer — and a different shoe that happens to share one code does not.
  function pickedCodeFor(arr, opts) {
    const key = [...opts].map((c) => c.toUpperCase()).sort().join('|');
    for (const it of arr) {
      const o = it.skuOptions || [];
      if (o.length < 2) continue;
      if ([...o].map((c) => c.toUpperCase()).sort().join('|') !== key) continue;
      if (o.some((c) => c === it.sku)) return it.sku;
    }
    return null;
  }
  // The warehouse picks the code printed on the box. It lands on every line in the
  // cart sharing that option set, so a shoe scanned across several sizes is answered
  // once — and `sameSku` then folds those lines together on the next scan.
  const pickSku = (itemKey, code) => setItems((arr) => {
    const target = arr.find((x) => x.key === itemKey);
    const opts = target?.skuOptions || [];
    const key = [...opts].map((c) => c.toUpperCase()).sort().join('|');
    return arr.map((it) => {
      const o = it.skuOptions || [];
      if (o.length < 2 || [...o].map((c) => c.toUpperCase()).sort().join('|') !== key) return it;
      return { ...it, sku: code };
    });
  });

  // ---- Cart-line edits shared by the Items list and Review -----------------
  const setItemField = (itemKey, patch) => setItems((arr) => arr.map((it) => (it.key === itemKey ? { ...it, ...patch, failed: false } : it)));
  // Retyping the size DROPS the row's UPC: the code was scanned off a different
  // size's box, so keeping it would put that box's barcode on this pair. Blank is
  // the honest answer — the No-Box / Box Labels prompt then asks for the real one.
  const setSizeValue = (itemKey, sizeKey, size) => setItems((arr) => arr.map((it) => (it.key !== itemKey ? it : {
    ...it,
    sizes: it.sizes.map((s) => (s.key !== sizeKey ? s
      // Retyping a KNOWN size clears its UPC (that code was the old size's box). Filling
      // in a size the scan came back without doesn't: the code was scanned off this box.
      : { ...s, size, upc: s.needsSize || String(s.size || '').trim() === String(size || '').trim() ? s.upc : '' })),
  })));
  // Two scans of one shoe that both came back sizeless land as two separate rows
  // (two unknown sizes are not one size scanned twice). Once they're typed in and
  // they match, they ARE the same size — fold them together, carrying the units
  // across. On BLUR, not on each keystroke: "1" on the way to "10" would otherwise
  // dissolve into an existing size-1 row mid-type.
  const mergeSizeRow = (itemKey, sizeKey) => setItems((arr) => arr.map((it) => {
    if (it.key !== itemKey) return it;
    const row = it.sizes.find((s) => s.key === sizeKey);
    const size = String(row?.size || '').trim();
    if (!row) return it;
    // Empty on blur → the row still needs a size; keep the field there.
    if (!size) return { ...it, sizes: it.sizes.map((s) => (s.key === sizeKey ? { ...s, size: '', needsSize: true } : s)) };
    const twin = it.sizes.find((s) => s.key !== sizeKey && String(s.size || '').trim() === size);
    if (!twin) return { ...it, sizes: it.sizes.map((s) => (s.key === sizeKey ? { ...s, size, needsSize: false } : s)) };
    return {
      ...it,
      sizes: it.sizes.flatMap((s) => {
        if (s.key === sizeKey) return [];
        if (s.key !== twin.key) return [s];
        return [{
          ...s,
          needsSize: false,
          upc: s.upc || row.upc || '',
          // What the PO label declared survives the merge, whichever of the two rows held it.
          expectedQty: s.expectedQty ?? row.expectedQty,
          qty: (Number(s.qty) || 0) + (Number(row.qty) || 0),
          vins: [...(s.vins || []), ...(row.vins || [])],
        }];
      }),
    };
  }));
  // "+ Add size" on Review — reserves its VIN up front like the qty stepper does.
  async function addSizeRow(itemKey) {
    const vins = await reserveMoreVins(1);
    setItems((arr) => arr.map((it) => (it.key !== itemKey ? it : {
      ...it, sizes: [...it.sizes, { key: cartKey++, size: '', qty: 1, needsSize: true, vins }],
    })));
  }

  // Draft size-row helpers (manual add / steppers / remove).
  const setDraftRows = (fn) => setDraft((d) => (d ? { ...d, rows: fn(d.rows) } : d));
  const addDraftSize = (size) => { if (size) setDraftRows((rows) => (rows.some((r) => r.size === size) ? rows : [...rows, { key: cartKey++, size, qty: 1 }])); };
  const addCustomSize = () => setDraftRows((rows) => [...rows, { key: cartKey++, size: '', qty: 1 }]);
  const bumpRow = (key, delta) => setDraftRows((rows) => rows.map((r) => (r.key === key ? { ...r, qty: Math.max(1, (Number(r.qty) || 1) + delta) } : r)));
  const setRowQty = (key, v) => setDraftRows((rows) => rows.map((r) => (r.key === key ? { ...r, qty: v } : r)));
  const setRowSize = (key, v) => setDraftRows((rows) => rows.map((r) => (r.key === key ? { ...r, size: v } : r)));
  const removeDraftRow = (key) => setDraftRows((rows) => rows.filter((r) => r.key !== key));

  // Removing a line forgets this session's answer for its barcodes, so a wrong tap is
  // undone by removing the line and scanning the box again.
  const removeItem = (key) => {
    const it = itemsRef.current.find((x) => x.key === key);
    for (const s of it?.sizes || []) if (s.upc) codeDecisionsRef.current.delete(s.upc);
    for (const u of it?.codeCheckUpcs || []) codeDecisionsRef.current.delete(u);
    lastPairRef.current = null;
    // Same rule as dropSizeRow: what the PO label declared stays on the sheet at 0 (short);
    // only the sizes nobody expected go. A shoe with no declared size is removed whole.
    setItems((arr) => arr.flatMap((i) => {
      if (i.key !== key) return [i];
      const kept = i.sizes.filter((z) => Number(z.expectedQty) > 0).map((z) => ({ ...z, qty: 0, vins: [] }));
      return kept.length ? [{ ...i, sizes: kept }] : [];
    }));
  };
  // How many pairs of this size — on the Items step too, not just Review. A scan that
  // came back without a size (or a shoe with no barcode) is one pair; two more of the
  // same are counted here, and in raw 1ID mode each waits for its own sticker.
  const qtyStepper = (it, s) => (
    <div className="qty-stepper sm recv-size-step">
      <button type="button" className="btn icon ghost step" aria-label="One fewer" disabled={(Number(s.qty) || 0) <= 1} onClick={() => bumpSizeQty(it.key, s.key, -1)}>−</button>
      <span className="qty-val">{s.qty}</span>
      <button type="button" className="btn icon ghost step" aria-label="One more" onClick={() => bumpSizeQty(it.key, s.key, 1)}>+</button>
    </div>
  );
  // Stickers are scanned on the Items step — Review and Issues have no scan bar. A pair
  // added on Review (stepper / "+ Add size") in raw 1ID mode sends the person back there
  // rather than to an error on a screen with nothing to scan into.
  const backToStickers = () => {
    if (!missingStickers) return false;
    setStep(2); setError(unresolvedMsg); focusFirstUnresolved();
    return true;
  };

  // ---- Rescale: existing-unit (VIN) helpers ----
  // The new status to apply to a rescanned unit: a preset key, or the typed
  // custom tag when "Custom tag…" is chosen. Empty until the user picks one.
  const effRescaleStatus = (r) => (r.statusSel === '__custom__' ? String(r.custom || '').trim() : r.statusSel);
  const setRescannedStatus = (key, statusSel) => setRescanned((arr) => arr.map((r) => (r.key === key ? { ...r, statusSel } : r)));
  const setRescannedCustom = (key, custom) => setRescanned((arr) => arr.map((r) => (r.key === key ? { ...r, custom } : r)));
  const removeRescanned = (key) => setRescanned((arr) => arr.filter((r) => r.key !== key));
  // One tap for the whole list — the status is the same for nearly every pair of a rescale.
  const setAllRescanned = (statusSel) => {
    setRescanAll(statusSel);
    if (statusSel) setRescanned((arr) => arr.map((r) => ({ ...r, statusSel, custom: '' })));
  };
  // Rescale: a scanned 1ID is an EXISTING pair. Refused HERE, with the reason, when it
  // can't be rescaled (an empty box) — it used to be accepted and
  // only refused at Finish, after everything else had been scanned. Its status starts
  // as the one it has now, so nothing has to be picked unless something changed.
  async function addRescanVin(code, setErr, create) {
    const vin = String(code).trim().toUpperCase();
    if (rescannedRef.current.some((r) => r.vin === vin)) { setFlash({ type: 'dup', text: `Already added · ${vin}` }); scanFeedback('dup'); return; }
    // An unknown 1ID is still waiting for its box barcode: one pair at a time, or the
    // barcode scanned next could land on the wrong sticker.
    const waiting = wornVinRef.current;
    if (waiting && waiting !== vin) {
      setErr(''); setFlash({ type: 'refused', text: `First finish ${waiting}: scan the barcode on its box (or press “Skip this 1ID”). Then scan ${vin} again.`, sticky: true }); scanFeedback('dup');
      return;
    }
    if (waiting === vin) { setErr(''); setFlash({ type: 'warn', text: `${vin} is not in the system — now scan the barcode on its box.`, sticky: true }); scanFeedback('dup'); return; }
    if (inCart(vin)) { setFlash({ type: 'dup', text: `Already added · ${vin}` }); scanFeedback('dup'); return; }
    // The box barcode scanned just before this 1ID (null when the 1ID came by itself).
    const held = heldBoxRef.current;
    try {
      const { item } = await api.itemLookup(vin);
      const no = rescanRefusal(item);
      if (no) {
        // Said beside the scan field and left there until the next scan: with a long list
        // the error line at the foot of the page is far off the screen.
        if (held && heldBoxRef.current === held) holdBox(null);
        setErr(''); setFlash({ type: 'refused', text: no, sticky: true }); scanFeedback('dup');
        api.scanFailure({ code: vin, reason: 'rescale_refused', detail: no.slice(0, 200), screen: 'rescale' });
        return;
      }
      if (rescannedRef.current.some((r) => r.vin === item.vin)) { setFlash({ type: 'dup', text: `Already added · ${item.vin}` }); scanFeedback('dup'); return; }
      // Compare the box with the record. No box scanned first = nothing to compare.
      const result = held ? boxCheck(item, { code: held.code, product: await held.ready }) : null;
      if (held && heldBoxRef.current === held) holdBox(null);
      const row = { ...rescanRow(item), ...boxRowFields(result), key: cartKey++ };
      rescannedRef.current = [...rescannedRef.current, row];
      setRescanned((arr) => [...arr, row]);
      setErr('');
      const what = `${item.vin} is ${[item.name, item.sku].filter(Boolean).join(' · ') || 'on record'}${item.size ? ` · size ${item.size}` : ''}`;
      if (result?.check === 'mismatch') {
        setFlash({ type: 'refused', sticky: true, text: `Does not match. Our record says ${pairWords(item.sku, item.size)}; the box says ${pairWords(row.boxSku, row.boxSize)}. Fix it on the red row below.` });
        scanFeedback('dup');
        api.scanFailure({ code: item.vin, reason: 'rescale_box_mismatch', detail: `record ${pairWords(item.sku, item.size)} / box ${pairWords(row.boxSku, row.boxSize)} (${held.code})`.slice(0, 200), screen: 'rescale' });
      } else if (result?.check === 'match') {
        setFlash({ type: 'added', text: `✓ Match. ${what}, same as the box.` }); scanFeedback('added');
      } else if (result) {
        setFlash({ type: 'warn', text: `✓ ${what}. The barcode could not be read by the catalogue, so the box was not checked.` }); scanFeedback('added');
      } else {
        setFlash({ type: 'added', text: `✓ ${item.vin}${item.size ? ` · size ${item.size}` : ''} — barcode not checked (scan the box barcode first to check it).` }); scanFeedback('added');
      }
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      if (err.status === 404) {
        // Not in the system, and its box barcode is already in hand: a NEW pair, made from
        // that barcode and wearing this 1ID. No prompt, no new sticker.
        if (held && create) {
          if (heldBoxRef.current === held) holdBox(null);
          wornVinRef.current = vin; setWornVin(vin);
          setErr('');
          api.scanFailure({ code: vin, reason: 'rescale_unknown_vin', detail: `new pair from box barcode ${held.code}`.slice(0, 200), screen: 'rescale' });
          await create(held.code);
          return;
        }
        // The 1ID came by itself: ask for the box.
        wornVinRef.current = vin; setWornVin(vin);
        setErr(''); setFlash({ type: 'warn', text: `${vin} is not in the system. Now scan the barcode on its box (UPC) — the pair is recorded with this 1ID and goes on this rescale.`, sticky: true }); scanFeedback('dup');
        api.scanFailure({ code: vin, reason: 'rescale_unknown_vin', detail: 'asked for the box barcode', screen: 'rescale' });
        return;
      }
      setErr(''); setFlash({ type: 'refused', text: `${err.message} Not added — check the sticker and scan again.`, sticky: true }); scanFeedback('dup');
    }
  }

  // What the held box is, in words: "Nike Dunk Low · DD1391-100 · size 9" (or the digits).
  const heldWords = (b) => {
    const p = b?.product;
    return p?.sku || p?.name ? `${[p.name, p.sku].filter(Boolean).join(' · ')}${p.scannedSize ? ` · size ${p.scannedSize}` : ''}` : `barcode ${b?.code || ''}`;
  };

  // Rescale, every scan: box barcode first, then the 1ID. Returns true when the scan was
  // dealt with here; false sends it on to the ordinary "add new stock" path. `create(code)`
  // is that path for the caller's own scan bar.
  async function rescaleScan(c, setErr, create) {
    if (isVinCode(c)) { await addRescanVin(c, setErr, create); return true; }
    const held = heldBoxRef.current;
    if (held) {
      // A second barcode before the 1ID: never guessed. Either the 1ID scan was forgotten
      // or the pair has no sticker — the banner's two buttons say which.
      setErr('');
      setFlash({ type: 'refused', sticky: true, text: `Not added. First scan the 1ID sticker of ${heldWords(held)} — or press “This pair has no 1ID” / “Skip this box”.` });
      scanFeedback('dup');
      return true;
    }
    // A typed style code names no box, and an unknown 1ID is waiting for exactly this
    // barcode: both go straight to the add path.
    if (!isUpcCode(c) || wornVinRef.current) return false;
    const box = { code: c, product: null, loading: true };
    box.ready = api.searchUpc(c).then((r) => r.product || null, (e) => { if (e?.unauthorized) onSignOut(); return null; });
    holdBox(box);
    setErr(''); setFlash(null); scanFeedback('added');
    const product = await box.ready;
    if (heldBoxRef.current === box) { box.product = product; box.loading = false; holdBox(box); }
    return true;
  }
  // "This pair has no 1ID": the held box is new stock, and gets a sticker like any other.
  const heldBoxAsNew = (create) => { const b = heldBoxRef.current; if (!b) return; holdBox(null); setFlash(null); create(b.code); };

  // A red row (record and box disagree), dealt with on the spot:
  //   Scan again — the wrong box was scanned: the row goes, nothing is changed;
  //   Box is right — the 1ID stays, the RECORD is changed to what the box says at Finish.
  const rescanAgain = (r) => {
    rescannedRef.current = rescannedRef.current.filter((x) => x.key !== r.key);
    setRescanned((arr) => arr.filter((x) => x.key !== r.key));
    setFlash({ type: 'warn', text: `${r.vin} taken off the list. Scan the barcode on its box again, then its 1ID.` });
    if (hasFinePointer()) scanInputRef.current?.focus({ preventScroll: true });
  };
  const fixFromBox = (key) => setRescanned((arr) => arr.map((r) => (r.key === key ? { ...r, fixed: true, error: '' } : r)));
  const unfixFromBox = (key) => setRescanned((arr) => arr.map((r) => (r.key === key ? { ...r, fixed: false } : r)));

  // Tracking photo → barcode decode (zxing) → OCR digits (Tesseract) fallback.
  async function onTrackingFile(e) {
    const file = e.target.files?.[0]; if (e.target) e.target.value = '';
    if (!file) return;
    setOcrBusy(true); setError('');
    try {
      const { decodeTrackingImage } = await import('../trackingOcr.js');
      const { value } = await decodeTrackingImage(file);
      const parsed = parseTrackingNumber(value);
      if (parsed) setH('tracking', parsed);
      else setError('Could not read a tracking number from that photo — type it in.');
    } catch {
      setError('Could not read the photo — type the tracking number in.');
    } finally { setOcrBusy(false); }
  }

  const addIssue = () => setIssues((is) => [...is, { key: cartKey++, type: ISSUE_TYPES[0][0], description: '', expectedCount: '', receivedCount: '', photos: [], vins: [], notSellable: false, pickOpen: false }]);
  // A shipment's photos (the parcel, the label, the inside) have no VIN to file under.
  const signShipmentPhoto = (type) => api.inboundIssuePhotoSign(type);
  // SHORT against the online order: the three photos a claim needs, taken before the box can
  // be saved (label, every box that arrived, the packing slip). `noSlip` = the parcel had no
  // paper in it, said out loud rather than skipped.
  const [claimPhotos, setClaimPhotos] = useState({});
  const [noSlip, setNoSlip] = useState(false);
  // Free text for anything unusual that isn't one of the named problems. Committed as
  // one `note` issue row, so it lands beside the issues on the batch and in reports.
  const [keyNotes, setKeyNotes] = useState('');
  // The pair label goes FIRST in what is kept: a long description is cut, never the label.
  const withNoVinPair = (desc, label) => {
    const tail = `Pair with NO 1ID yet, put aside: ${label}`.slice(0, 300);
    const head = String(desc || '').trim().slice(0, 1000 - tail.length - 3);
    return head ? `${head} — ${tail}` : tail;
  };
  const issuePayload = () => [
    ...autoIssues.map((a) => ({ type: 'no_box', description: a.description })),
    ...(swapLines.length ? [{
      type: boxIssue.type || 'box_no_lid',
      description: `${boxIssue.note.trim()} — Box swap: ${swapLines.join(', ')}`.slice(0, 1000),
      photos: boxIssue.photos || [],
    }] : []),
    ...issues.map((i) => ({
      type: i.type, photos: i.photos || [],
      // A pair with no 1ID can't be held by the server: the case at least says which shoe + size.
      description: (needsPairs(i.type) && !pickedVins(i).length && noVinPick(i)
        ? withNoVinPair(i.description, noVinPick(i).label) : i.description),
      // Step 4 "which pairs?": only these are held; the rest of the box goes to listing.
      ...(issuePairsApply && opensCase(i.type) && pickedVins(i).length ? { vins: pickedVins(i), notSellable: i.notSellable === true } : {}),
      expectedCount: i.expectedCount === '' ? null : Number(i.expectedCount),
      receivedCount: i.receivedCount === '' ? null : Number(i.receivedCount),
    })),
    ...(keyNotes.trim() ? [{ type: 'note', description: keyNotes.trim() }] : []),
    // The box didn't match its online order: on the batch, so Recent shows ⚠ and the
    // record says what was off long after the screen is gone.
    ...(onlineOff ? [{
      type: 'online_order',
      description: `${onlineCheckText(onlineOff.order, onlineOff.summary)}${onlineOff ? ` · Claim photos: ${CLAIM_PHOTOS.map((c) => `${c.key} ×${(claimPhotos[c.key] || []).length}`).join(', ')}${noSlip ? ' (no packing slip in the parcel)' : ''}` : ''}`.slice(0, 1000),
      photos: CLAIM_PHOTOS.flatMap((c) => claimPhotos[c.key] || []),
      // One parcel of several has no count of its own to be short of: no "expected 10, got 7".
      expectedCount: onlineOff.summary.totals.parcels > 1 ? null : onlineOff.summary.totals.expected,
      receivedCount: onlineOff.summary.totals.parcels > 1 ? null : onlineOff.summary.rows.reduce((n, r) => n + r.received, 0),
    }] : []),
  ];
  const updateIssue = (key, patch) => setIssues((is) => is.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const removeIssue = (key) => setIssues((is) => is.filter((i) => i.key !== key));

  const defaultCostNum = header.defaultCost === '' ? null : Number(header.defaultCost);
  // V6 Feature 7: expected boxes > 1 starts an OPEN multi-box batch up front
  // (isMultiBoxNew, see the box list above); box-mode adds a box to an existing one.
  // qty 0 counts as 0 units (PO-manifest shortage) — matches doCommit's expansion.
  // Scan-intake rows are always ≥1, so this is unchanged there.
  const itemUnits = (i) => i.sizes.reduce((a, r) => a + Math.max(0, Number(r.qty) || 0), 0);
  const totalItems = items.reduce((s, i) => s + itemUnits(i), 0);
  // Rapid scanning lets incomplete lines into the cart on purpose — a lookup that
  // failed, or a code the catalogue had no size for. They're fixable in the list
  // and on Review, but they must never reach a commit.
  // In raw-1ID mode a line also needs its STICKER. A pair whose 1ID was never scanned
  // is exactly as unfinished as one with no size: it would commit with a system-minted
  // VIN that matches nothing physically on the shoe — the silent failure this whole
  // mode exists to avoid. So it rides the same machinery: blocks Review, blocks commit,
  // and focusFirstUnresolved puts the cursor on it.
  // A BOX-SWAP pair gets its sticker later, at the swap (no-box.md) — never asked for here.
  // A PRE-SELL pair gets none at all — it is already somebody's order (pre-sell.md).
  const needsSticker = (it) => rawVins && !it.pending && !stickerFree(it) && it.sizes.some(
    (sz) => (Number(sz.qty) || 0) > stuck(sz),
  );
  // A shoe sold under more than one style code can't commit until somebody says
  // which code is on the box. Filing it under the wrong one splits the SKU in the
  // PH grid and hides the pair from anyone searching the other code — the same class
  // of silent wrong-data as an unknown size, so it rides the same machinery.
  const needsSku = (it) => Array.isArray(it.skuOptions) && it.skuOptions.length > 1
    && !it.skuOptions.includes(it.sku);
  // A barcode only Alias resolved: blocks the commit until the box is read (see
  // codeDecisionsRef) — the same class of silent wrong-shoe data as the pick above.
  const needsCodeCheck = (it) => !it.pending && !!it.codeCheck;
  const isUnresolved = (it) => it.pending || !String(it.name || '').trim()
    || it.sizes.some((s) => !String(s.size || '').trim()) || needsSticker(it) || needsSku(it) || needsCodeCheck(it);
  const unresolvedCount = items.filter(isUnresolved).length;
  const missingStickers = rawVins ? items.filter(needsSticker).length : 0;
  // The exact pair the next sticker scan will land on: { item, size }, or null.
  // bindSticker binds THIS slot and the UI marks THIS row, so the screen can never
  // point at a different pair than the scan hits.
  //
  // Scan intake prepends each new line, so the first line short a sticker is the
  // pair just scanned — shoe then sticker, matching the hand. The PO manifest is a
  // fixed list read top to bottom, so its sizes are walked in the order they're
  // DISPLAYED: ticking size 9 and scanning its sticker must not quietly file that
  // number under the size 8.5 row sitting above it in cart order.
  function pickStickerSlot(list) {
    // The pair just scanned or ticked, if it is still short a sticker — the manifest
    // is worked in the order the box comes out, not the order the list is printed.
    // Pre-sell shipment: the pair JUST scanned, on a shoe still ticked Pre-sell. It needs
    // no sticker — but a 1ID scanned right after it goes on it (and marks that one pair
    // not pre-sold). Only ever that pair, and only until the next action: a pre-sell pair
    // is never picked by position, or a stray sticker would quietly free somebody's order.
    // Stickers put on a moment ago that this copy of the cart does not show yet still
    // take their place, so two fired back to back cannot both count the same one.
    const onTheWay = (it, size) => recentBindsRef.current.filter((r) => r.key === `${it.key}:${size.key}` && Date.now() - r.at < 4000 && !(size.vins || []).includes(r.vin)).length;
    const free = (it, size) => (Number(size.qty) || 0) > stuck(size) + onTheWay(it, size);
    const just = lastPairRef.current;
    // Its lookup is still out: no pair can be named yet, and on a pre-sell shipment the
    // sticker must not fall through to some other row meanwhile.
    if (just?.pending && preSellDefaultRef.current) return { pending: true };
    // An ordinary shipment: the 1ID is HELD on that scan (bindSticker) — one per shoe scan.
    // Read from a ref, not from the list: the placeholder line may not be drawn yet when a
    // gun sends the 1ID a few milliseconds after the shoe.
    if (just?.pending) return queuedRef.current.has(just.lineKey) ? { full: true } : { queue: just.lineKey };
    if (just && !just.pending) {
      const it = list.find((x) => x.key === just.itemKey && !x.pending && preSellHeld(x));
      const size = it?.sizes.find((z) => z.key === just.sizeKey);
      // A row of the order's own sheet is not split — said out loud, never bound elsewhere.
      if (size && (Number(size.qty) || 0) >= 1) return it.expected ? { item: it, size, sheet: true } : { item: it, size, optional: true };
    }
    // The pair JUST scanned, when it still needs its 1ID: shoe then sticker, whatever row
    // of whatever shoe is also short one (a size above it that missed its sticker must
    // not take this pair's).
    if (just && !just.pending) {
      const it = list.find((x) => x.key === just.itemKey && !x.pending && !stickerFree(x));
      const size = it?.sizes.find((z) => z.key === just.sizeKey);
      if (size && free(it, size)) return { item: it, size };
    }
    const hit = lastHitRef.current;
    if (hit) {
      const it = list.find((x) => x.key === hit.itemKey && !x.pending && !stickerFree(x));
      const size = it?.sizes.find((z) => z.key === hit.sizeKey);
      if (size && free(it, size)) return { item: it, size };
    }
    for (const it of list) {
      if (it.pending || stickerFree(it)) continue;
      const sizes = isPoReceive ? [...it.sizes].sort(compareSizes) : it.sizes;
      for (const size of sizes) {
        if (free(it, size)) return { item: it, size };
      }
    }
    return null;
  }
  const nextSticker = rawVins ? pickStickerSlot(items) : null;
  // `awaitingSticker` = a pair that MUST get one. `optionalSticker` = the pre-sell pair
  // just scanned, which takes one only if it wasn't pre-sold. Both come from the one
  // pick, so the screen still never points at a different pair than the scan hits.
  const awaitingSticker = nextSticker && !nextSticker.optional && !nextSticker.pending && !nextSticker.sheet && nextSticker.item ? nextSticker : null;
  const optionalSticker = nextSticker?.optional ? nextSticker : null;
  const unresolvedMsg = missingStickers
    ? (poBoxHasChecklist
      ? `${stickersShort} ticked pair${stickersShort === 1 ? '' : 's'} still need${stickersShort === 1 ? 's' : ''} a 1ID sticker — scan one onto each highlighted row.`
      : `Scan a 1ID sticker onto the ${missingStickers} highlighted line${missingStickers === 1 ? '' : 's'} — every pair needs one before it can be saved.`)
    : items.filter(needsCodeCheck).length
      ? `Finish the ${unresolvedCount} highlighted line${unresolvedCount === 1 ? '' : 's'} first — check the style code printed on the box where the app asks for it.`
    : (items.filter(needsSku).length
      ? `Finish the ${unresolvedCount} highlighted line${unresolvedCount === 1 ? '' : 's'} first — every shoe needs a name, a size, and (where the shoe has more than one style code) the code printed on the box.`
      : `Finish the ${unresolvedCount} highlighted line${unresolvedCount === 1 ? '' : 's'} first — every shoe needs a name and a size.`);
  // The step's error line sits above the sticky footer, which on a long cart is far
  // below the fold — a blocked "Review →" would look like a dead button. Put the
  // cursor in the first field that's actually missing instead: it scrolls itself
  // into view, and on a phone it opens the keyboard where the fix has to be typed.
  function focusFirstUnresolved() {
    setTimeout(() => {
      const row = document.querySelector('.recv-item.needs-fix, .po-manifest-size.needs-fix');
      if (!row) return;
      row.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const field = [...row.querySelectorAll('input')].find((el) => !el.value.trim() && el.type !== 'checkbox');
      field?.focus({ preventScroll: true });
    }, 0);
  }
  // Pairs this label was supposed to hold — the denominator of the "x of y checked"
  // progress on the PO checklist (overage rows have no expectation, so they're excluded).
  const manifestExpected = items.reduce((s, i) => s + i.sizes.reduce((a, r) => a + (Number(r.expectedQty) || 0), 0), 0);

  // Cost per PAIR, resolved most-specific first: typed on the shoe's card → what the
  // supplier declared for that SKU + size on the PO → the batch default (costs.js).
  // Fifteen SKUs at fifteen prices used to mean one "Default cost" stamped on all of
  // them and fifteen corrections on the Costs page afterwards. In box mode the header
  // has no default; the server falls back to the batch's own (box-commit.js), so a
  // blank here is sent as null on purpose and the card shows that fallback instead.
  const costLines = receivingPo?.lines || poCostLines || [];
  const activePoBoxId = activeBox?.poBoxId ?? null;
  const batchDefaultCost = isBoxMode ? costOrNull(batchContext?.default_cost) : defaultCostNum;
  // The PO line is a SHELF price (2026-09-29); the pair's cost is what landing it really
  // took — shelf through the supplier's preset stack (tax, gift card, shipping, tip).
  // On a store order the price is the box's STORE's; a box tied to no store has none.
  // A box received "not tied to a store" has no store, so no store's price either — the
  // slot it was opened from is exactly what the person just said it isn't.
  const poMoney = (it, s) => poLineMoney(costLines, it.sku, s.size, activePoBoxId,
    isStorePo ? (untieOk.current ? null : (activeBox?.storeId ?? null)) : undefined);
  const poLanded = (it, s) => {
    const m = poMoney(it, s);
    return m ? landedFromShelf(m.shelf, m.tip, costPreset, { sku: it.sku, size: s.size }) : null;
  };
  // An online order's line: its actual cost (coupon, tax, shipping and gift card already
  // spread over it — orderCosts) IS the landed cost, so no preset is applied on top.
  const onlineLine = (it, s) => (activeOnlineOrders.length ? onlineLineFor(activeOnlineOrders, it.sku, s.size) : null);
  const sizeCost = (it, s) => unitCost(it.cost, poLanded(it, s) ?? onlineLine(it, s)?.each, batchDefaultCost);
  // What the card shows when nothing is typed: the PO's figure for the shoe (one
  // value, or a range when the supplier priced sizes differently), else the default.
  const shoeCostHint = (it) => {
    const fromPo = [...new Set(it.sizes.map((s) => poLanded(it, s)).filter((c) => c != null))];
    // The PO has a shelf price but the supplier has no preset: the actual cost is not
    // known (shelf + preset is the cost — landedFromShelf), so the pair lands BLANK and
    // the hint says why and what fixes it. The shelf price is still saved on the pair.
    if (!costPreset && it.sizes.some((s) => poMoney(it, s))) {
      if (batchDefaultCost != null) return { cost: batchDefaultCost, source: 'batch default · PO shelf price needs a supplier preset' };
      return { cost: null, source: 'no supplier preset — cost left blank; link one, then Costs → Fill costs from POs' };
    }
    const via = `shelf + ${costPreset?.name || 'preset'}’s costs`;
    if (fromPo.length === 1) return { cost: fromPo[0], source: `from PO · ${via}` };
    if (fromPo.length > 1) return { cost: null, source: `from PO · $${Math.min(...fromPo).toFixed(2)}–$${Math.max(...fromPo).toFixed(2)} by size · ${via}` };
    const fromOnline = it.sizes.map((s) => onlineLine(it, s)).filter(Boolean);
    const onlineCosts = [...new Set(fromOnline.map((x) => x.each))];
    if (onlineCosts.length === 1) return { cost: onlineCosts[0], source: `from online order ${fromOnline[0].code} · actual cost` };
    if (onlineCosts.length > 1) return { cost: null, source: `from online order ${fromOnline[0].code} · $${Math.min(...onlineCosts).toFixed(2)}–$${Math.max(...onlineCosts).toFixed(2)} by size` };
    if (batchDefaultCost != null) return { cost: batchDefaultCost, source: 'batch default' };
    return { cost: null, source: 'no cost — fill in later on Costs' };
  };
  // The per-shoe cost box, on the card beside Box / GOAT only. Shown on rescale too:
  // it can take in unlabeled stock it finds, and that stock is created with a cost.
  // "Receive as men's" — a GS shoe that goes in under the men's code (receiving.md). Not in
  // rescale: those pairs are already ours, under whatever they were received as.
  const mensToggle = (it) => {
    if (isRescale || it.pending || !String(it.sku || '').trim()) return null;
    if (!it.mens) {
      return <button type="button" className="btn sm ghost mens-btn" onClick={() => setMensFor(it.key)}
        title="Grade School pair that Alias lists under the men's product — receive it under the men's code; the GS code is kept for the record">As men’s…</button>;
    }
    const kept = (it.mens.skip || []).length;
    return (
      <button type="button" className="mens-chip" onClick={() => setMensFor(it.key)}
        title={`Received as men's ${it.mens.sku}${it.mens.name ? ` (${it.mens.name})` : ''}; each pair keeps ${it.sku} as its original code. Tap to change.`}>
        → Men’s {it.mens.sku}{kept ? ` · ${kept} size${kept === 1 ? '' : 's'} stay GS` : ''}
      </button>
    );
  };
  const costField = (it) => {
    const typed = String(it.cost ?? '').trim() !== '';
    const hint = shoeCostHint(it);
    return (
      <label className="recv-item-cost" title="What this shoe cost you, per pair, all-in. Leave blank to use the PO shelf price run through the supplier’s cost preset, or the batch default.">
        <span className="recv-item-cost-lbl">Cost ea</span>
        <PriceInput value={it.cost ?? ''} placeholder={hint.cost != null ? hint.cost.toFixed(2) : '—'}
          onChange={(e) => setItemCost(it.key, e.target.value)} />
        <span className={`recv-item-cost-src ${typed ? 'typed' : ''}`}>{typed ? 'typed' : hint.source}</span>
      </label>
    );
  };
  const totalCost = items.reduce((sum, it) => sum + it.sizes.reduce((a, s) => a + Math.max(0, Number(s.qty) || 0) * (sizeCost(it, s) || 0), 0), 0);
  // Pairs about to land with NO cost — said out loud on the confirm, so a skipped box
  // is a choice rather than a surprise on the Costs backlog next month.
  const uncostedUnits = items.reduce((sum, it) => sum + it.sizes.reduce((a, s) => a + (sizeCost(it, s) == null ? Math.max(0, Number(s.qty) || 0) : 0), 0), 0);
  // "Was this a good buy?" on the Review step (owner, 2026-12-09; inbound-payout.md): today's
  // prices for every shoe + size in the box, against the cost each pair is about to be saved
  // with. Shoes only, on a real receive — never rescale (already ours), in-store /
  // existing-stock counts, or an empty-shoe-box order.
  const rateHere = mode === 'receiving' && !isBoxesPo && step === 3;
  const rateRows = rateHere ? items.flatMap((it) => (it.pending ? [] : it.sizes.map((s) => {
    const m = asMens(it, s);
    return { it, s, sku: String(m.sku || it.sku || '').trim(), size: String(m.size || s.size || '').trim(), qty: Math.max(0, Number(s.qty) || 0), cost: sizeCost(it, s) };
  }))).filter((r) => r.sku && r.size && r.qty > 0) : [];
  const [quoteFor, retryQuotes] = useTodayQuotes(rateRows, { enabled: rateHere, onSignOut });
  const gradeFor = (it, s) => {
    const r = rateRows.find((x) => x.it === it && x.s === s);
    return r ? liveGrade(quoteFor(r.sku, r.size), r.cost, payCriteria) : null;
  };
  // The same summary the Batch page draws, over one line per PAIR about to be saved.
  const rateSummary = (() => {
    if (!rateRows.length) return null;
    const pairs = []; const snaps = [];
    const nowIso = new Date().toISOString();
    rateRows.forEach((r, ri) => {
      const q = quoteFor(r.sku, r.size);
      for (let i = 0; i < r.qty; i++) {
        const id = `${ri}:${i}`;
        pairs.push({ id, sku: r.sku, size: r.size, cost: r.cost, created_at: nowIso });
        if (q === null) snaps.push({ item_id: id, status: 'failed' });
        else if (q) snaps.push({ item_id: id, status: 'priced', alias_price: q.alias, stockx_ask: q.stockx, stockx_inexact: q.stockxInexact, priced_at: q.at });
      }
    });
    return batchPayoutSummary(pairs, snaps, { criteria: payCriteria });
  })();
  const rescaledCount = rescanned.length; // existing units re-scanned by VIN (rescale only)

  // Rescale finish: allow new stock and/or rescanned VINs. Every rescanned pair has a
  // status already (the one it had when scanned); only a row somebody blanked, or an
  // empty custom tag, can stop this — and the message says how many and where.
  function startRescaleFinish() {
    setError('');
    if (!items.length && !rescanned.length) { setError('Scan at least one item or VIN.'); return; }
    if (unresolvedCount) { setError(unresolvedMsg); focusFirstUnresolved(); return; }
    if (heldBox) { setError(`A box barcode is still waiting for its 1ID (${heldWords(heldBox)}). Scan the 1ID, or press “This pair has no 1ID” or “Skip this box”.`); return; }
    // The mirror of the held box: a 1ID we do not know, waiting for its box barcode. Finishing
    // now left that pair out in silence, and the number stayed armed for the next scan.
    if (wornVin) { setError(`1ID ${wornVin} is not in the system and is still waiting for its box. Scan the barcode on its box, or press “Skip this 1ID”.`); return; }
    const unfixed = rescanned.filter(needsBoxFix).length;
    if (unfixed) { setError(`${unfixed} pair${unfixed === 1 ? ' does' : 's do'} not match ${unfixed === 1 ? 'its' : 'their'} box (marked in red). On each one press “Scan again” or “Box is right, fix the record”.`); return; }
    const noStatus = rescanned.filter((r) => !effRescaleStatus(r)).length;
    if (noStatus) { setError(`${noStatus} rescanned pair${noStatus === 1 ? ' has' : 's have'} no status (marked in red). Pick it on the row — or use “Set every pair to…” above the list to fill them all in one tap.`); return; }
    setShowConfirm(true);
  }
  // Shoes received without a box are auto-listed as shipment issues: "SKU Size — No box".
  // This box against that order — expected vs scanned, like a PO label (Brent, 2026-10-21).
  // Shown on Review, recorded on the batch as an issue when it's off, and repeated in the
  // "saved" window. Not once the order has been counted in (that box is already settled).
  // An order with several tracking numbers comes in several parcels: the pairs not in THIS
  // one are in the others, not missing. Only a pair that is not on the order is off
  // (`parcelOfSeveral`), on Review, in the issue and in the photos asked for alike.
  const onlineParcels = activeOnlineOrder ? splitTracking(activeOnlineOrder.tracking_number).length : 0;
  const onlineCheck = activeOnlineOrder && !activeOnlineOrder.received_at && !isRescale && !isPoReceive
    ? parcelOfSeveral(onlineOrderCheck(activeOnlineOrder, items), onlineParcels) : null;
  const onlineOff = onlineCheck && !onlineCheck.totals.clean ? { order: activeOnlineOrder, summary: onlineCheck } : null;
  // Pairs missing against the order, or pairs in the parcel that are not on it (wrong shoe,
  // wrong size, one too many) → the claim photos are required before this box is saved.
  // The same three photos for EVERY discrepancy, not only an online order's (Alex, 2026-11-20 —
  // receiving-evidence.md): short or wrong against the PO's own list, any problem typed on the
  // Issues step, or a parcel received without a manifest. By the time a shortage is found
  // days later the carton and its label are in the bin; they are still on the bench now.
  // Carried in by hand (Alex buys in store and drives it over): "No tracking number" is ticked
  // on step 1, so there is no courier, no label and no carrier claim to prove — nothing is asked.
  const handCarried = header.noTracking === true || (isBoxMode && batchContext?.no_tracking === true);
  const evidenceApplies = !noShipment && !handCarried;
  const poCheck = isPoReceive && poBoxHasChecklist ? manifestSummary(items, { sizeBlind: !isBoxesPo }) : null;
  const poOff = poCheck && !poCheck.totals.clean ? poCheck.totals : null;
  const noManifest = evidenceApplies && !isBoxMode && header.manifestReceived === false;
  const evidenceWhy = evidenceApplies
    ? evidenceReasons({ online: onlineOff ? onlineOff.summary.totals : null, po: poOff, issues, noManifest, issueLabel: issueTypeLabel }) : [];
  const claimNeeded = evidenceWhy.length > 0;
  // Nothing was sent with it: there may be no paper to photograph, so the slip is not demanded.
  const claimLeft = claimNeeded ? evidenceLeft(claimPhotos, { noSlip, slipOptional: noManifest }) : [];
  // Step 4 "which pairs?" (inbound-issues.md): every pair in this box that already has its 1ID.
  // A shoe-level problem (mismatched, damaged pair) must name its pair(s), so ONLY those are
  // held and the rest of the box goes to the PH team as normal. Supplier deliveries only.
  const cartUnits = items.flatMap((it) => it.sizes.flatMap((s) => (s.vins || []).slice(0, Math.max(0, Number(s.qty) || 0)).filter(Boolean)
    .map((vin) => ({ vin, sku: it.sku, size: s.size, name: it.name }))));
  const issuePairsApply = !isInstore && !isRescale && cartUnits.length > 0;
  const pickedVins = (i) => (i.vins || []).filter((v) => cartUnits.some((u) => u.vin === v));
  // One pair sits on ONE Step 4 issue (two rows naming it = two cases for the same pair), so
  // ticking a pair another issue already holds does nothing — the row says where it is.
  const toggleIssueVin = (key, vin) => setIssues((is) => (issueHoldingVin(is, vin, key) ? is : is.map((i) => (i.key !== key ? i
    : { ...i, vins: (i.vins || []).includes(vin) ? i.vins.filter((v) => v !== vin) : [...(i.vins || []), vin] }))));
  // A problem that opens no case ("Shoe box has no lid") holds nobody: its pairs come off,
  // rather than staying ticked on screen while the server lets them through to listing.
  const setIssueType = (key, type) => updateIssue(key, opensCase(type) ? { type, noVinPair: '' } : { type, vins: [], notSellable: false, pickOpen: false, noVinPair: '' });
  // Pairs in the box that have no 1ID yet (sticker printed after saving): they can't be named here.
  // Each shoe + size that has pairs with no 1ID, so a problem on one of them can at least say WHICH.
  const noVinRows = items.flatMap((it) => it.sizes.map((z) => {
    const qty = Math.max(0, Number(z.qty) || 0);
    const n = qty - (z.vins || []).slice(0, qty).filter(Boolean).length;
    return n > 0 ? { id: `${it.key}:${z.key}`, label: `${it.sku || '?'} · size ${z.size || '?'}`, n } : null;
  }).filter(Boolean));
  const pairsNoVin = noVinRows.reduce((n, r) => n + r.n, 0);
  const noVinPick = (i) => noVinRows.find((r) => r.id === i.noVinPair) || null;
  const pairIssuesApply = !isInstore && !isRescale;
  // Step 4 "scan the pair": scan or type ONE 1ID and the problem is started on that pair —
  // the same issue row as "+ Add issue" with the pair already ticked, so nothing downstream
  // changes (one held pair case per named 1ID, the rest of the box goes to listing).
  const [issueVinQ, setIssueVinQ] = useState('');
  const [issueVinMsg, setIssueVinMsg] = useState(null);   // { tone: 'ok' | 'err', text }
  const [issueCam, setIssueCam] = useState(false);
  const issueOnPair = (code) => {
    const { unit, why } = findUnitByCode(cartUnits, code);
    if (!unit) {
      if (why !== 'empty') setIssueVinMsg({ tone: 'err', text: why === 'many'
        ? `More than one pair in this box ends with "${String(code).trim()}". Type more of the 1ID, or scan the sticker.`
        : `"${String(code).trim()}" is not a 1ID on a pair in this box. Check the sticker. A pair from another box is reported on Inventory or Inbound Issues.` });
      return;
    }
    // Already on an issue (a double scan, or a gun that sent it twice): go to that row, never a 2nd case.
    const have = issues.find((i) => (i.vins || []).includes(unit.vin));
    const key = have ? have.key : cartKey++;
    // Checked again inside the update: two detections before the screen redraws (a fast gun,
    // the camera) both see the old list, and must still make ONE row.
    if (!have) setIssues((is) => (issueHoldingVin(is, unit.vin) ? is : [...is, { key, type: 'damaged_pair', description: '', expectedCount: '', receivedCount: '', photos: [], vins: [unit.vin], notSellable: false, pickOpen: true }]));
    setIssueVinQ(''); setIssueCam(false);
    setIssueVinMsg({ tone: 'ok', text: have ? `${unit.vin} already has an issue below. Describe it there.`
      : `Added for ${unit.vin} (${unit.sku} · size ${unit.size}). Pick the problem and describe it below.` });
    setTimeout(() => {
      const row = document.querySelector(`[data-issue-key="${key}"]`);
      row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      row?.querySelector('input[placeholder="Description"]')?.focus({ preventScroll: true });
    }, 60);
  };
  // A pair an issue names that is no longer in the cart (its row removed, its count lowered,
  // its 1ID swapped): the issue must not quietly save as a problem about the WHOLE delivery
  // with nobody held. It stays on the issue, marked, until the inbounder takes it off.
  const goneVins = (i) => (i.vins || []).filter((v) => !cartUnits.some((u) => u.vin === v));
  const dropGoneVins = (key) => setIssues((is) => is.map((i) => (i.key !== key ? i : { ...i, vins: pickedVins(i) })));
  const pairsGone = pairIssuesApply && issues.some((i) => goneVins(i).length)
    ? `An issue names a pair that is no longer in this box (${issues.flatMap(goneVins).slice(0, 3).join(', ')}). On that issue, tap “Take it off”, then tick the right pair or remove the issue.` : '';
  // A shoe-level problem must name its pair. The one exception is a pair that has NO 1ID yet
  // (nothing to tick): then the inbounder must SAY so — tick "put aside" — so a problem that
  // holds nobody is never saved by accident. Not gated on the cart having 1IDs at all.
  const pairNamed = (i) => pickedVins(i).length > 0 || !!noVinPick(i);
  const pairsMissing = pairIssuesApply && issues.some((i) => needsPairs(i.type) && !pairNamed(i))
    ? (cartUnits.length
      ? `Tick which pair(s) have the problem (under the issue). Only those are held — the other pairs go to listing as normal.${pairsNoVin > 0 ? ' If the bad pair has no 1ID yet, pick it under “Which pair has no 1ID?” on the issue.' : ''}`
      : 'This problem is about a pair, but no pair in this box has a 1ID yet, so nobody would be held. Under the issue, pick which shoe and size it is (“Which pair has no 1ID?”) and put that pair aside.') : '';
  const claimMissing = claimLeft.length ? `Something is off with this parcel (${evidenceWhy[0]}). Take the photo${claimLeft.length === 1 ? '' : 's'} for the claim first: ${claimLeft.map((c) => c.label.toLowerCase()).join('; ')}.` : '';
  // What rides with the submit: kept on the batch / box, shown on every case about this delivery.
  const evidencePayload = () => (evidenceApplies && CLAIM_PHOTOS.some((c) => (claimPhotos[c.key] || []).length)
    ? { label: claimPhotos.label || [], pairs: claimPhotos.pairs || [], slip: claimPhotos.slip || [], noSlip, reasons: evidenceWhy } : null);
  // A box swap is deliberate (set aside for its box), not a shipment problem to record.
  const autoIssues = items.filter((i) => !i.withBox && !i.boxSwap)
    .flatMap((i) => i.sizes.map((s) => ({ key: `auto-${i.key}-${s.key}`, description: `${i.sku || '?'} ${s.size} — No box` })));
  // …but its BOX problem is recorded: why there's no usable box (damaged / missing), with a photo.
  const swapLines = items.filter((i) => !i.withBox && i.boxSwap)
    .flatMap((i) => i.sizes.map((s) => `${i.sku || '?'} ${s.size}${Number(s.qty) > 1 ? ` ×${s.qty}` : ''}`));
  const boxIssueMissing = !swapLines.length ? null
    : !boxIssue.type ? 'pick what’s wrong with the box'
      : !boxIssue.note.trim() ? 'add a short note' : null;

  // Multi-box: the open batch is created lazily on the first box commit
  // (see doCommit). Returns the batch { id, batchCode }, creating it if needed.
  async function ensureBatch() {
    if (activeBatch) return activeBatch;
    const created = await api.createOpenBatch({
      ...header, origin: effectiveOrigin, defaultCost: defaultCostNum,
      batchTag: header.batchTag, expectedBoxes: expectedBoxesNum,
      poId: receivingPo?.po?.id ?? null,
    });
    const b = { id: created.id, batchCode: created.batchCode };
    setActiveBatch(b);
    return b;
  }
  // Persist box slots that have a tracking # scanned so tracking-only (0-item)
  // boxes still show on the Batch page — not just committed ones. We only sync
  // slots that carry a tracking number (blank slots stay unmaterialized so the
  // "Add box" flow's next-number logic isn't thrown off); committed boxes persist
  // their own tracking on commit. Best-effort; only meaningful once the batch exists.
  async function persistBoxSlots(batchId, slots = boxSlots) {
    if (!batchId) return;
    const payload = slots
      .map((s, i) => ({ boxNumber: Number(s.boxNumber) || i + 1, trackingNumber: (s.tracking || '').trim(), poBoxId: s.poBoxId ?? null }))
      .filter((x) => x.trackingNumber);
    if (!payload.length) return;
    try { await api.batchSyncBoxes(batchId, payload); }
    catch { /* non-blocking — slots also persist on box commit */ }
  }
  // Start scanning items into box slot i (→ Items step). Details are validated
  // here so the batch can be created with them on the first commit.
  const finishedMsg = finishedBatch ? `${finishedBatch.code} is finished. Tap “Reopen ${finishedBatch.code}” above before you scan this box into it.` : '';
  // Reopen the finished batch from here. Any warehouse account may (the Batch page's own
  // Reopen is the same call); the batch finishes itself again when its last box is in.
  async function reopenFinishedBatch({ thenCommit = false } = {}) {
    const fb = finishedBatch || (activeBatch ? { id: activeBatch.id, code: activeBatch.batchCode } : isBoxMode ? { id: batchContext.id, code: batchContext.batch_code } : null);
    if (!fb) return;
    setReopening(true); setError('');
    try {
      await api.batchSetStatus(fb.id, 'open');
      setFinishedBatch(null); setReopenAsk(null);
      if (thenCommit) return await doCommit();   // `reopening` stays true until the commit settles: no second tap
      setFlash({ type: 'added', text: `${fb.code} is open again — scan the box.` });
    } catch (err) {
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally { setReopening(false); }
  }
  function openBoxSlot(i) {
    setError('');
    if (finishedBatch && boxSlots[i]?.status !== 'received') { setError(finishedMsg); return; }
    if (!header.inboundSite) { setError(SITE_MISSING); return; }
    if (!activeBatch) {
      if (!String(header.supplier).trim()) { setError('Select a supplier first.'); return; }
      if (!String(header.buyer).trim()) { setError('Enter the buyer first.'); return; }
      if (!String(header.dateReceived).trim()) { setError('Enter the date first.'); return; }
    }
    setActiveSlot(i); setDraft(null); setStickerTyping(false);
    setItems(isPoReceive ? buildManifestItems(boxSlots[i]?.poBoxId) : []);
    setIssues([]); setKeyNotes(''); setUnitIssues({}); setRescanned([]); setBoxIssue({ type: 'box_no_lid', note: '', photos: [] }); setClaimPhotos({}); setNoSlip(false);
    resetScanState();
    emptyBoxAck.current = false;
    setStep(2);
  }
  // Leave the current box's scan and go back to the box list on step 1 (discards
  // the in-progress, uncommitted draft for that box).
  // (`ask`: every way a PERSON leaves the box - the footer button, the step chip, the device
  // Back key. It used to throw every scanned pair of the box away without a word.)
  function backToBoxList({ ask = false } = {}) {
    const n = itemsRef.current.reduce((t, it) => t + it.sizes.reduce((a, r) => a + (Number(r.qty) || 0), 0), 0);
    if (ask && n > 0 && !window.confirm(`Go back to the box list? The ${n} pair${n === 1 ? '' : 's'} you scanned for this box ${n === 1 ? 'is' : 'are'} not saved yet and will be cleared. Press Cancel to stay and submit the box first.`)) return false;
    setActiveSlot(null); setStep(1);
    setItems([]); setIssues([]); setKeyNotes(''); setUnitIssues({}); setDraft(null); setBoxIssue({ type: 'box_no_lid', note: '', photos: [] }); setClaimPhotos({}); setNoSlip(false);
    resetScanState();
    emptyBoxAck.current = false;
  }
  async function finishBatchNow() {
    if (!activeBatch) return;
    const ask = finishPendingQuestion(boxSlots.map((s, i) => ({ ...s, boxNumber: Number(s.boxNumber) || i + 1 })), activeBatch.batchCode);
    if (ask && !window.confirm(ask)) return;
    setCommitting(true);
    try {
      await persistBoxSlots(activeBatch.id);
      const res = await api.batchSetStatus(activeBatch.id, 'done');
      // Don't navigate away on a discrepancy — hold them here to say the PO came up
      // short, since this is the last moment they're guaranteed to be looking.
      if (res?.reconcile) { setResult({ batchCode: activeBatch.batchCode, finishOnly: true, reconcile: res.reconcile }); return; }
      onBatchDone ? onBatchDone() : onHome?.();
    } catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
    finally { setCommitting(false); }
  }

  const SITE_MISSING = 'Pick where you are inbounding from.';
  function goStep2() {
    setError('');
    // Asked of every shipment, a box of an open batch included: the boxes of one batch
    // can be received in different places.
    if (isBoxMode && finishedBatch) { setError(finishedMsg); return; }
    if (!noShipment && !header.inboundSite) { setError(SITE_MISSING); return; }
    // Box-mode inherits supplier/buyer/date from the batch — only the box tracking matters.
    if (!noShipment && !isBoxMode && !String(header.supplier).trim()) { setError('Select a supplier.'); return; }
    if (!noShipment && !isBoxMode && !String(header.buyer).trim()) { setError('Enter the buyer.'); return; }
    if (!noShipment && !isBoxMode && !String(header.dateReceived).trim()) { setError('Enter the date.'); return; }
    // The server requires this for a single-box receiving batch. Catch it HERE rather
    // than at commit, which is after every shoe has been scanned in.
    if (!noShipment && !isBoxMode && !isMultiBoxNew && !header.noTracking && !String(header.tracking).trim()) {
      setError('Enter the tracking # — or tick “No tracking number”.'); return;
    }
    if (isRescale && header.origin === 'other' && !String(header.originOther).trim()) { setError('Enter a custom reason.'); return; }
    // The manifest question is the one Step-1 answer that decides whether this shipment
    // gets audited afterwards, so it cannot be skipped past.
    if (!noShipment && !isBoxMode && !isInstore && typeof header.manifestReceived !== 'boolean') {
      setError('Say whether this package came with a manifest — Yes or No.'); return;
    }
    // A new box needs its number BEFORE anything is scanned — after the commit it takes a
    // renumber on the Batch page to correct, and a wrong number here is what leaves box 6
    // of the shipment sitting in the system as box 10.
    if (isBoxMode && !boxTarget) {
      const n = Number(newBoxNumber);
      if (!Number.isInteger(n) || n < 1) { setError('Enter the box number printed on the carton (1 or more).'); return; }
      if (boxAtNumber && boxAtNumber.status === 'received') {
        setError(`Box ${n} was already received in this batch. Pick the number this carton actually is.`); return;
      }
    }
    setStep(2);
  }
  // A pre-sell shipment on which NOTHING would be held is a half-finished answer, not a
  // shipment with no pre-sell in it — committing it lists somebody else's pairs. Checked
  // going to Review, leaving it, and at Finish (a shoe can be unticked ON Review). Only
  // where this one commit is the whole shipment: a box of a real multi-box shipment may
  // hold none. A purchase order with a single label IS one box.
  const oneBoxShipment = !isBoxMode && (!isMultiBoxNew || boxSlots.length <= 1);
  function noHoldMsg() {
    if (!preSellSome || !oneBoxShipment || !items.length) return '';
    if (preSellCount === 0 || preSellPairs === 0)
      return 'Every shoe is unticked. Tick the pre-sold ones — or, if none of this shipment was pre-sold, untick “Pre-sell shipment” on Step 1.';
    return '';
  }
  async function goStep3() {
    setError('');
    if (!items.length) { setError('Add at least one item first.'); return; }
    if (unresolvedCount) { setError(unresolvedMsg); focusFirstUnresolved(); return; }
    lastPairRef.current = null;
    // "Only some of it" and nothing marked is a half-finished answer, not a shipment
    // with no pre-sell in it — and committing it would list somebody else's pairs. Only
    // on the single-box path, where this one commit IS the whole shipment: a box of a
    // multi-box one may genuinely hold none (8 of the 9 boxes did, in the case that
    // prompted all this). The server refuses the same thing at the door.
    { const m = noHoldMsg(); if (m) { setError(m); return; } }
    // The PO checklist now starts fully unchecked, so "nothing ticked" is also what an
    // untouched screen looks like. Say so once before letting it through — an empty box
    // IS a legitimate outcome (the whole label came up short), just never a silent one.
    if (isPoReceive && totalItems === 0 && !emptyBoxAck.current) {
      emptyBoxAck.current = true;
      setError(isWholeOrderPo
        // Nothing to tick off on a whole-order PO, so the "as short" wording would be
        // wrong — there's no per-label expectation to fall short of.
        ? 'Nothing counted in this box — add each pair you pulled out. If the box really was empty, press Review again to record it as received with nothing in it.'
        : `Nothing has been scanned or checked off — scan each pair as you pull it from the box. If this label really arrived empty, press Review again to record all ${manifestExpected} pair${manifestExpected === 1 ? '' : 's'} as short.`);
      return;
    }
    // PO-manifest: reserve VINs for the received units so each shoe is flaggable.
    if (isPoReceive && !(await ensureManifestVins())) return;
    setStep(3);  // Review
  }
  function goStep4() { // Issues (shipment-level)
    setError('');
    if (backToStickers()) return;
    if (unresolvedCount) { setError(unresolvedMsg); focusFirstUnresolved(); return; }
    { const m = noHoldMsg(); if (m) { setError(m); return; } }
    setStep(4);
  }

  async function doCommit() {
    // Read now: the cart is cleared before the "saved" window opens.
    const onlineAtCommit = onlineOff;
    setCommitting(true);
    try {
      let batchRes = null;
      // A sticker check still out is waited for first: one it refuses is taken back off,
      // and a row left without its 1ID must send the person back to it — not be saved
      // under a number that is on nothing, nor with a voided one.
      if (pendingChecksRef.current.size) {
        await Promise.allSettled([...pendingChecksRef.current]);
        await new Promise((r) => setTimeout(r, 0));   // let the cart take the refusal in
      }
      {
        const cur = itemsRef.current;
        const bare = rawVinsRef.current && cur.some((it) => !it.pending && !stickerFree(it) && it.sizes.some((z) => (Number(z.qty) || 0) > stuck(z)));
        if (bare) {
          setShowConfirm(false); setStep(2);
          setError('A 1ID was refused while this was being saved, so a pair is without one. Scan a fresh 1ID onto the highlighted row, then finish again. Nothing was saved.');
          focusFirstUnresolved();
          return;
        }
      }
      // A pre-sell pair that wears no pre-printed 1ID is saved as `noSticker` — no label is
      // printed for it, and it must get a 1ID before it can ever be freed for listing
      // (pre-sell.md).
      const preSellUnit = (it, vin) => {
        const preSell = it.preSell === true;   // the line's own tick — nothing per pair
        return { preSell, noSticker: preSell && !isRollVin(vin || '') };
      };
      // Expand each shoe's size rows into individual physical items (qty N → N VINs).
      const out = [];
      for (const it of itemsRef.current) {
        for (const r of it.sizes) {
          // qty 0 → 0 units (a PO-manifest shortage / unchecked size). The scan
          // flow's steppers are always ≥1, so this is unchanged for normal intake.
          for (let n = 0; n < Math.max(0, Number(r.qty) || 0); n++) {
            out.push({ name: it.name, sku: it.sku, size: r.size, dimensions: r.dimensions || null, upc: r.upc || null, image: it.image, source: it.source, gender: it.gender, colorway: it.colorway, cost: sizeCost(it, r), shelfPrice: poMoney(it, r)?.shelf ?? onlineLine(it, r)?.price ?? null, withBox: it.withBox, boxSwap: it.withBox === false && it.boxSwap === true, goatOnly: it.goatOnly, ...preSellUnit(it, r.vins?.[n] || null), vin: r.vins?.[n] || null, scannedAt: scanTimeFor(scanTimesRef.current, r.key, n, r.vins?.[n] || null, isRollVin), ...asMens(it, r) });
          }
        }
      }
      const flatUnitIssues = Object.entries(unitIssues)
        .flatMap(([vin, arr]) => arr.map((x) => ({ vin, type: x.type, note: x.note, photos: x.photos, notSellable: isUnsellable(vin) })));

      // --- Multi-box (V6 Feature 7): commit a BOX, not a whole batch ---------
      if (isBoxMode || isMultiBoxNew) {
        // Box-mode adds to the batch passed in; the in-receiving builder creates
        // the open batch lazily on the first box commit, then commits each box
        // with the slot's tracking + a stable box number (out-of-order safe).
        const batch = isBoxMode
          ? { id: batchContext.id, batchCode: batchContext.batch_code }
          : await ensureBatch();
        const batchId = batch.id;
        const batchCode = batch.batchCode;
        // Materialize every box slot (incl. empty / tracking-only ones) so they all
        // show on the Batch page — do this before adding the active box below.
        if (isMultiBoxNew) await persistBoxSlots(batchId);
        const boxTracking = isBoxMode
          ? (header.tracking || null)
          : (boxSlots[activeSlot]?.tracking?.trim() || null);
        // Continuing a box keeps ITS number; a new one takes the number typed on step 1
        // (addBatchBox is find-or-create by number, so a pending slot is reused).
        const boxNumber = isBoxMode
          ? (boxTarget?.box_number ?? (Number.isInteger(Number(newBoxNumber)) && Number(newBoxNumber) > 0 ? Number(newBoxNumber) : null))
          : (Number(boxSlots[activeSlot]?.boxNumber) || activeSlot + 1);
        // Which label this box is: the slot's (it came from the label), or in box mode the
        // label the carton's number reads as. On a store order the server refuses a box
        // whose number and label disagree — asked here, not lost: the person can receive
        // it as not tied to a store and tie it on the order later.
        const poBoxId = isBoxMode ? (activeBox?.tiedLabelId ?? null) : (boxSlots[activeSlot]?.poBoxId ?? null);
        let box;
        try {
          ({ box } = await api.batchAddBox(batchId, boxTracking, boxNumber, { poBoxId, untied: untieOk.current }));
        } catch (e) {
          if (e.status === 409 && e.data?.code === 'batch_finished') { setReopenAsk(`${batchCode} is finished, so this box cannot be added to it yet. Nothing you scanned is lost.`); return; }
          if (isStorePo && e.status === 409 && e.data?.code) { setUntieAsk(e.message); return; }
          throw e;
        }
        untieOk.current = false; setUntieAsk(null);
        let res;
        try {
          res = await api.boxCommit({
            batchId, boxId: box.id, items: out, unitIssues: flatUnitIssues,
            issues: issuePayload(), evidence: evidencePayload(), inboundSite: header.inboundSite,
          });
        } catch (e) {
          // Finished by someone else between adding the box and saving its pairs.
          if (e.status === 409 && e.data?.code === 'batch_finished') { setReopenAsk(`${batchCode} was finished while you were scanning, so this box cannot be saved into it yet. Nothing you scanned is lost.`); return; }
          throw e;
        }
        setShowConfirm(false);
        // Raw 1ID mode: the pair already wears its number, so there is nothing to
        // print — a label per shoe here would put a SECOND number on it. Same rule
        // as Existing Stock, which skips its post-commit print dialog. Decided at
        // commit, not read live in the modal: what got stuck on the shoes is what
        // matters, not the toggle's state while the modal happens to be open.
        // An EMPTY BOX gets no VIN sticker. Its label is the SHOE box label the Box
        // Labels tool prints when the box is finally put on a pair — a second barcode on
        // a carton somebody is about to fill is a sticker they have to peel off again.
        // A BOX-SWAP pair gets no label today either: its sticker goes on at the swap.
        const printItems = (rawVins || isBoxesPo) ? [] : (res.vins || []).map((vin, i) => ({
          vin, name: out[i]?.name, sku: out[i]?.sku, size: out[i]?.size,
          upc: out[i]?.upc, colorway: out[i]?.colorway, gender: out[i]?.gender, withBox: out[i]?.withBox,
        })).filter((x, i) => !out[i]?.boxSwap && !out[i]?.preSell && !isRollVin(x.vin || '') && !wornVinsRef.current.has(String(x.vin || '').toUpperCase()));
        const noStickerCount = out.filter((o) => o.noSticker).length;
        setItems([]); setIssues([]); setKeyNotes(''); setRescanned([]); setUnitIssues({}); resetScanState(); setBoxIssue({ type: 'box_no_lid', note: '', photos: [] }); setClaimPhotos({}); setNoSlip(false);
        if (isMultiBoxNew) {
          // Mark the slot received and drop back to the box list (step 1) to do the next.
          setBoxSlots((slots) => slots.map((s, idx) => (idx === activeSlot
            ? { ...s, status: 'received', boxNumber: box.box_number, itemCount: res.count || 0 } : s)));
          setActiveSlot(null); setStep(1);
          setResult({ batchCode, newCount: res.count || 0, rescaledCount: 0, vins: res.vins || [], printItems, noStickerCount, boxCommit: true, inBatchList: true, autoCompleted: res.autoCompleted, issuesNotSaved: res.issuesNotSaved || [], reconcile: res.reconcile, online: onlineAtCommit, inboundIssues: res.inboundIssues || [] });
        } else {
          setStep(1);
          setResult({ batchCode, newCount: res.count || 0, rescaledCount: 0, vins: res.vins || [], printItems, noStickerCount, boxCommit: true, autoCompleted: res.autoCompleted, issuesNotSaved: res.issuesNotSaved || [], reconcile: res.reconcile, online: onlineAtCommit, inboundIssues: res.inboundIssues || [] });
        }
        return;
      }

      // Rescale: existing units scanned by VIN → update each item's OWN history
      // (a 'rescaled' event + the picked status). No new VIN is minted.
      // ONE request per slice of the list, each pair tried on its own (items/rescale-bulk):
      // the saved ones leave the list at once, a refused one stays with its reason, and
      // nothing stops the rest. This runs BEFORE the new-stock batch below, so a failure
      // here can never leave a committed batch whose shoes are still in the cart.
      let rescaledDone = 0;
      const rescaleFailed = new Map();
      if (isRescale && rescanned.length) {
        const reasonLabel = header.origin === 'other'
          ? effectiveOrigin
          : (RESCALE_REASONS.find(([v]) => v === header.origin)?.[1] || effectiveOrigin);
        try {
          for (let i = 0; i < rescanned.length; i += RESCALE_SLICE) {
            const slice = rescanned.slice(i, i + RESCALE_SLICE);
            const r = await api.rescaleBulk(slice.map((x) => rescaleUnit(x, effRescaleStatus(x))), reasonLabel);
            const ok = new Set(r.done || []);
            const bad = new Map((r.failed || []).map((f) => [f.vin, f.error]));
            bad.forEach((v, k) => rescaleFailed.set(k, v));
            rescaledDone += ok.size;
            setRescanned((arr) => arr.filter((x) => !ok.has(x.vin)).map((x) => (bad.has(x.vin) ? { ...x, error: bad.get(x.vin) } : x)));
          }
        } catch (err) {
          if (rescaledDone && !err.unauthorized) err.message = `${err.message} — ${rescaledDone} pair${rescaledDone === 1 ? ' was' : 's were'} saved and taken off the list. Press Finish rescale again for the rest.`;
          throw err;
        }
      }

      // --- Single batch (existing flow): commit a whole batch ---------------
      if (items.length) {
        const payload = {
          kind: mode,
          poId: receivingPo?.po?.id ?? null,
          batch: { ...header, origin: effectiveOrigin, defaultCost: defaultCostNum, duplicateOf: dupBatch?.id ?? null },
          items: out,
          unitIssues: flatUnitIssues,
          issues: isRescale ? [] : issuePayload(),
          evidence: evidencePayload(),
        };
        // Save once: the same code goes with a retry of this exact save, so a lost answer
        // cannot make a second batch (src/lib/commitKey.js).
        batchRes = await api.batchCommit({ ...payload, commitKey: saveKey.current.take(payload) });
        saveKey.current.done();
      }

      setShowConfirm(false);
      // Raw 1ID mode prints nothing — see the box-commit path above.
      const printItems = (rawVins || isBoxesPo) ? [] : (batchRes?.vins || []).map((vin, i) => ({
        vin, name: out[i]?.name, sku: out[i]?.sku, size: out[i]?.size,
        upc: out[i]?.upc, colorway: out[i]?.colorway, gender: out[i]?.gender, withBox: out[i]?.withBox,
      })).filter((x, i) => !out[i]?.boxSwap && !out[i]?.preSell && !isRollVin(x.vin || '') && !wornVinsRef.current.has(String(x.vin || '').toUpperCase()));
      setResult({
        batchCode: batchRes?.batchCode || null,
        newCount: batchRes?.count || 0,
        rescaledCount: rescaledDone,
        rescaleFailed: rescaleFailed.size,
        vins: batchRes?.vins || [],
        printItems,
        noStickerCount: out.filter((o) => o.noSticker).length,
        reconcile: batchRes?.reconcile || null,
        online: onlineAtCommit,
        inboundIssues: batchRes?.inboundIssues || [],
      });
      setItems([]); setIssues([]); setKeyNotes(''); setRescanAll(''); setUnitIssues({}); resetScanState(); setStep(rescaleFailed.size ? 2 : 1); setBoxIssue({ type: 'box_no_lid', note: '', photos: [] }); setClaimPhotos({}); setNoSlip(false);
      // noTracking and pre-sell reset with the tracking # for the same reason: left
      // sticky, the NEXT shipment would quietly commit untracked, or with every pair in
      // it held back from listing.
      setHeader((h) => ({ ...h, tracking: '', noTracking: false, notes: '', specialRules: '', manifestReceived: null, preSell: false, preSellScope: null })); // keep buyer/supplier/date/cost
    } catch (err) {
      setShowConfirm(false);
      if (err.unauthorized) return onSignOut();
      setError(err.message);
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="app">
      <TopBar
        title={isRescale ? 'Rescale Stock' : isInstore ? 'In-Store Buying'
          : boxTarget ? `Box ${boxTarget.box_number}` : isBoxMode ? 'Add box' : 'Receiving'}
        onHome={onHome}
        onSignOut={onSignOut}
        right={<button className="btn ghost sm" onClick={() => setShowPrefs(true)} title="Preferences"><Icon name="gear" /></button>}
      />

      <div className="tabs auth-tabs">
        <button className={`tab ${tab === 'intake' ? 'active' : ''}`} onClick={() => setTab('intake')}>{isRescale ? 'New Rescale' : isInstore ? 'New Trip' : 'New Batch'}</button>
        <button className={`tab ${tab === 'recent' ? 'active' : ''}`} onClick={() => setTab('recent')}>Recent</button>
      </div>

      {tab === 'recent' ? <BatchList kind={mode} onOpenItem={onOpenItem} onSignOut={onSignOut} /> : (
        <>
          {/* Stepper */}
          <div className="wizard-steps">
            {(isRescale ? [[1, 'Details'], [2, 'Items']]
              : [[1, isInstore ? 'Store' : isMultiBoxNew ? 'Boxes' : 'Shipment'], [2, 'Items'], [3, 'Review'], [4, 'Issues']]).map(([n, label]) => (
              <button key={n} type="button" className={`wstep ${step === n ? 'active' : ''} ${step > n ? 'done' : ''}`}
                onClick={() => { if (n < step) { if (n === 1 && isMultiBoxNew && activeSlot != null) backToBoxList({ ask: true }); else setStep(n); } }}>
                <span className="wstep-num">{step > n ? '✓' : n}</span><span className="wstep-label">{label}</span>
              </button>
            ))}
          </div>

          {step === 1 && (
            <>
              {finishedBatch && !noShipment && (
                <div className="card batch-finished-note" role="alert" data-testid="batch-finished">
                  <div>
                    <b>{finishedBatch.code} is already finished.</b> A box cannot be received into a finished batch.
                    If this box belongs to it, reopen the batch first — it finishes itself again when its last box is in.
                    <span className="muted sm"> Do not receive the box as a separate batch: its pairs would come off the order.</span>
                  </div>
                  <button type="button" className="btn primary" disabled={reopening} onClick={() => reopenFinishedBatch()}>
                    {reopening ? 'Reopening…' : `Reopen ${finishedBatch.code}`}
                  </button>
                </div>
              )}
              <div className="card">
                <h3 className="rows-title">{isRescale ? 'Rescale details' : isInstore ? 'In-store trip' : isBoxMode ? (boxTarget ? `Continue box ${boxTarget.box_number}` : 'Add a box') : 'Shipment details'}</h3>
                {isBoxMode && (
                  <div className="box-context">
                    {boxTarget
                      ? <>Adding items to <b>Box {boxTarget.box_number}</b> of <b>{batchContext.batch_code}</b></>
                      : <>Adding a box to <b>{batchContext.batch_code}</b></>}
                    {batchContext.batch_tag ? <> · <Icon name="tag" /> {batchContext.batch_tag}</> : ''} · {batchContext.supplier_name || '—'}
                    {activeBox?.storeName && <> · <span className="rcv-store-chip">Store: {activeBox.storeName}</span></>}
                    {isStorePo && !activeBox?.storeName && (
                      <div className="warn-line">A store order: scan or type the carton’s tracking number so this box is tied to its store.</div>
                    )}
                  </div>
                )}
                {/* Box mode hides the PO block the shipment banner lives in, so the box's own
                    online order is named here (QA pass #2, finding 2). */}
                {isBoxMode && activeOnlineOrders.map((o) => <OnlineOrderBanner key={o.id} order={o} />)}
                <div className="batch-form">
                  {/* Which box this is — the number on the carton, not the next one along.
                      Defaults to the next free number, which is right when boxes arrive in
                      order and wrong the moment one is late; typing 6 here puts the scans in
                      box 6, reusing that row if its slot already exists. */}
                  {isBoxMode && !boxTarget && (
                    <label>Box number *
                      <input type="number" min="1" step="1" inputMode="numeric" value={newBoxNumber}
                        onChange={(e) => setNewBoxNumber(e.target.value)} placeholder="e.g. 6" />
                    </label>
                  )}
                  {isBoxMode && !boxTarget && (
                    <div className="batch-form-wide box-num-hint muted sm">
                      {/* The tracking number identifies the parcel; the number is then not a
                          guess at all. Shown, not hidden, so it can be overridden. */}
                      {trackedLabel && (
                        <div className="box-num-matched">
                          Tracking matches <b>{trackedLabel.kind === 'replacement' ? 'the replacement shipment' : `Label ${trackedLabel.box_number}`}</b> on
                          this purchase order — recording it as box {trackedLabel.box_number}.
                        </div>
                      )}
                      {batchBoxes == null ? 'Checking which boxes are already recorded…'
                        : !batchBoxes.length ? 'No boxes recorded on this batch yet.'
                          : <>Already recorded: {batchBoxes.map((b) => `${b.box_number}${b.status === 'received' ? '' : ' (pending)'}`).join(', ')}.</>}
                      {boxAtNumber && boxAtNumber.status === 'received' && (
                        <div className="dup-warn mt">⚠ Box {boxAtNumber.box_number} was already received ({boxAtNumber.item_count} item{boxAtNumber.item_count === 1 ? '' : 's'}). Pick another number, or correct that box from the Batch page.</div>
                      )}
                      {boxAtNumber && boxAtNumber.status !== 'received' && (
                        <div className="mt">Box {boxAtNumber.box_number} is already recorded as pending — these scans will go into it.</div>
                      )}
                    </div>
                  )}
                  {/* PO Phase 2: receive against a purchase order (receiving mode only). */}
                  {!noShipment && !isBoxMode && (
                    <div className="batch-form-wide po-receive">
                      {receivingPo ? (
                        <div className="po-receive-banner">
                          <div>
                            <b>Receiving against {receivingPo.po.po_code}</b> <PoKindChip po={receivingPo.po} />
                            <span className="muted sm"> · {receivingPo.po.supplier_name} · {receivingPo.boxes.length} label{receivingPo.boxes.length === 1 ? '' : 's'} · {(receivingPo.lines || []).reduce((n, l) => n + (l.qty_expected || 0), 0)} expected units</span>
                          </div>
                          <button type="button" className="btn sm ghost" onClick={clearPo}>Unlink</button>
                          {/* WHOSE list this is. The order counts these lines either way, so this
                              changes nothing about the checklist below — but a list PH typed from
                              a photo is our transcription of a claim, not the supplier's own scan,
                              and a mismatch against it is as likely to be our typo as a missing
                              pair. The person unpacking has to know which one they're holding
                              before they raise a shortage. Quiet when the supplier scanned it
                              themselves; that's the expected case and needs no announcement. */}
                          {(() => {
                            const note = manifestSourceNote(manifestSource(receivingPo.lines));
                            if (note.tone === 'ok') return null;
                            return (
                              <div className={`po-manifest-src ${note.tone}`}>
                                <b>{note.label}</b> {note.text}
                              </div>
                            );
                          })()}
                          {/* Print what the boxes are SUPPOSED to hold before unpacking, so pairs
                              can be ticked off on paper as they come out — the sheet the supplier
                              was meant to tape inside and often doesn't. Per box = a page per
                              label, which is the one you carry to the pallet. */}
                          <ManifestPrint poId={receivingPo.po.id} poCode={receivingPo.po.po_code}
                            label="Print manifest:" onSignOut={onSignOut} />
                        </div>
                      ) : (
                        <>
                          <button type="button" className="btn ghost po-receive-btn" onClick={() => setShowPoPicker(true)}>
                            <Icon name="box" /> Receive against a purchase order
                          </button>
                          {onlineOrders.map((o) => <OnlineOrderBanner key={o.id} order={o} />)}
                          {poSuggest && (
                            <div className="po-suggest">
                              <span className="po-suggest-text">Tracking <b>{poSuggest.tracking}</b> matches <b>{poSuggest.code}</b> · {poSuggest.data.po.supplier_name}.</span>
                              <div className="po-suggest-acts">
                                <button type="button" className="btn sm primary" onClick={() => { applyPo(poSuggest.data); setPoSuggest(null); }}>Receive against {poSuggest.code}</button>
                                <button type="button" className="btn sm ghost" onClick={() => { poSuggestDismiss.current.add(poSuggest.tracking); setPoSuggest(null); }}>No, plain receive</button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {!noShipment && (
                    <label>Inbounding from *
                      <select value={header.inboundSite} data-testid="inbound-site"
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === '__add__') { setRenameSiteKey(null); setNewSite(''); setSiteError(''); setShowAddSite(true); } // open the add-location modal
                          else if (v === '__rename__') { setRenameSiteKey(header.inboundSite); setNewSite(inboundSiteLabel(header.inboundSite)); setSiteError(''); setShowAddSite(true); }
                          else setH('inboundSite', v);
                        }}>
                        <option value="">Select where you are inbounding from…</option>
                        {inboundSiteOptions.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                        {/* A place picked earlier that the list no longer carries still shows. */}
                        {header.inboundSite && !inboundSiteOptions.some((s) => s.key === header.inboundSite)
                          && <option value={header.inboundSite}>{inboundSiteLabel(header.inboundSite)}</option>}
                        <option value="__add__">+ Add new location</option>
                        {header.inboundSite && inboundSiteOptions.some((s) => s.key === header.inboundSite)
                          && <option value="__rename__">✎ Rename "{inboundSiteLabel(header.inboundSite)}"</option>}
                      </select>
                    </label>
                  )}
                  {!noShipment && !isBoxMode && <label>Buyer *<input value={header.buyer} onChange={(e) => setH('buyer', e.target.value)} /></label>}
                  {!noShipment && !isBoxMode && (
                    <label>Supplier *
                      <select
                        value={header.supplier}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === '__add__') { setNewSupplier(''); setShowAddSupplier(true); } // open the add-supplier modal
                          else setH('supplier', v);
                        }}
                      >
                        <option value="">Select supplier…</option>
                        {supplierOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                        <option value="__add__">+ Add new supplier name</option>
                      </select>
                    </label>
                  )}
                  {/* Single-box / box-mode: one tracking # here. Multi-box enters
                      a tracking # per box on the box list (next screen). */}
                  {!noShipment && !isMultiBoxNew && (
                    <label>Tracking #{isBoxMode || header.noTracking ? '' : ' *'}
                      <span className="track-field">
                        <input value={header.tracking} disabled={header.noTracking}
                          onChange={(e) => setH('tracking', e.target.value)}
                          placeholder={header.noTracking ? 'No tracking number' : 'Type, scan, or upload a photo'} />
                        <button type="button" className="btn sm ghost" title="Scan tracking barcode" disabled={header.noTracking} onClick={() => { setTrackingSlot(null); setScanTracking(true); }}><Icon name="camera" /></button>
                        <button type="button" className="btn sm ghost" title="Upload / snap a label photo" onClick={() => fileRef.current?.click()} disabled={ocrBusy || header.noTracking}>{ocrBusy ? '…' : <Icon name="image" />}</button>
                      </span>
                    </label>
                  )}
                  {/* Some inbounds genuinely have no tracking number — hand-delivered,
                      local pickup, a supplier who never sent one. Ticking this is staff
                      SAYING so; it's stored on the batch, so it reads differently from an
                      empty field. Hidden while receiving against a PO, whose tracking
                      numbers come from the labels themselves. */}
                  {!noShipment && !isBoxMode && !isPoReceive && (
                    <label className="batch-form-wide no-track-field">
                      <span className="no-track-check">
                        <input type="checkbox" checked={header.noTracking} onChange={(e) => setNoTracking(e.target.checked)} />
                        <b>No tracking number</b>
                        <span className="muted sm">{isMultiBoxNew
                          ? '— none of these boxes has one'
                          : '— this shipment arrived without one'}</span>
                      </span>
                    </label>
                  )}
                  {/* Pre-sell: this whole shipment was sold before it landed. Its units
                      are NOT listed to II or the stores — they are already spoken for —
                      until somebody has said which orders the arrivals cover and released
                      the rest for listing on the PH Pre-sell page.
                      Declared once, for the shipment, because that is how it is bought. */}
                  {!noShipment && !isRescale && !isBoxesPo && (
                    <label className="batch-form-wide presell-field">
                      {/* Its own classes, not the no-tracking ones it looks like: those are
                          what e2e selects the no-tracking checkbox by. */}
                      <span className="presell-check">
                        {/* Once the shipment has a batch the answer is the BATCH's — every
                            later box obeys it — so it is shown, not asked again. */}
                        <input type="checkbox" checked={isBoxMode ? batchContext?.pre_sell === true : header.preSell === true}
                          disabled={isBoxMode || !!activeBatch}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setHeader((h) => ({ ...h, preSell: on, preSellScope: on ? 'some' : null }));
                            // Shoes already in the cart follow the tick, so the tally never
                            // says 0 of 12 on a shipment somebody just declared pre-sell.
                            lastPairRef.current = null; actionSeqRef.current += 1;
                            setItems((arr) => arr.map((it) => ({ ...it, preSell: on })));
                          }} />
                        <b>Pre-sell shipment</b>
                        <span className="muted sm">— these were sold before they arrived; don’t list them</span>
                      </span>
                      {/* No "all of it / only some" question any more (Brent, 2026-09-23).
                          Every shoe starts ticked Pre-sell on its card and the ones that
                          aren't are unticked there — the tally on Items and Review says how
                          many are held, which is what the question was protecting. */}
                      {(isBoxMode ? preSellSome : header.preSell) && (
                        <span className="presell-note sm">
                          Every shoe you add starts marked <b>Pre-sell</b>. Untick the ones that weren’t sold
                          before they arrived — those go to the PH team to list.
                        </span>
                      )}
                    </label>
                  )}
                  {/* The number is a box that is still WAITING in another batch (a PO's label,
                      opened but nothing received on it). "Already received" was wrong there
                      and gave no next step: 2026-12-18 such a box was received a second
                      way, as a plain batch its order could not see. */}
                  {!noShipment && !isMultiBoxNew && dupBatch && dupBatch.waitingBox != null && (
                    <div className="batch-form-wide dup-warn" data-dup-waiting>
                      ⚠ This tracking number is <b>box {dupBatch.waitingBox}</b> of <b>{dupBatch.poCode || dupBatch.code}</b>{dupBatch.poCode ? <>, open in <b>{dupBatch.code}</b></> : null}{dupBatch.supplier ? ` (${dupBatch.supplier})` : ''}. It has <b>not been received yet</b>. Receive it there, so the pairs count on that {dupBatch.poCode ? 'order' : 'batch'}. A plain receive here makes a second batch {dupBatch.poCode ? 'the order' : 'it'} cannot see.
                      {dupBatch.poCode && !receivingPo && (
                        <div className="dup-warn-acts">
                          <button type="button" className="btn sm primary" data-dup-open-po disabled={dupOpening}
                            onClick={openDupPo}>{dupOpening ? 'Opening…' : `Receive against ${dupBatch.poCode}`}</button>
                        </div>
                      )}
                    </div>
                  )}
                  {!noShipment && !isMultiBoxNew && dupBatch && dupBatch.waitingBox == null && (
                    <div className="batch-form-wide dup-warn" data-dup-received>
                      ⚠ This tracking number was already received in <b>{dupBatch.code}</b>{dupBatch.supplier ? ` (${dupBatch.supplier})` : ''}. You can still proceed — it will be logged as a duplicate on the Duplicate Tracking page.
                    </div>
                  )}
                  {isRescale && (
                    <label>Reason / origin *
                      <select value={header.origin} onChange={(e) => setH('origin', e.target.value)}>
                        {RESCALE_REASONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                      </select>
                    </label>
                  )}
                  {isRescale && header.origin === 'other' && (
                    <label>Custom reason *
                      <input value={header.originOther} placeholder="Describe the reason"
                        maxLength={80} onChange={(e) => setH('originOther', e.target.value)} />
                    </label>
                  )}
                  {isInstore && (
                    <label>Store / location
                      <input value={header.origin} maxLength={80} placeholder="e.g. Nike Outlet — Lancaster"
                        onChange={(e) => setH('origin', e.target.value)} />
                    </label>
                  )}
                  {!isBoxMode && <label>{isInstore ? 'Date' : isRescale ? 'Date *' : 'Date received *'}<input type="date" value={header.dateReceived} onChange={(e) => setH('dateReceived', e.target.value)} /></label>}
                  {!isBoxMode && (
                    <label title="Per pair. Each shoe can be given its own cost on its card — this is what any shoe you don't price gets.">
                      Default cost ($ per pair)
                      <input type="number" min="0" step="0.01" placeholder="Set per shoe later" value={header.defaultCost} onChange={(e) => setH('defaultCost', e.target.value)} />
                    </label>
                  )}
                  {!noShipment && !isBoxMode && (
                    <label>Boxes expected
                      <input type="number" inputMode="numeric" min="1" step="1" value={header.expectedBoxes}
                        onChange={(e) => setH('expectedBoxes', e.target.value)} title="More than 1 starts a multi-box batch you add boxes to from the Batch Page" />
                    </label>
                  )}
                  {!noShipment && !isBoxMode && expectedBoxesNum > 1 && (
                    <label className="batch-form-wide">Batch tag<input value={header.batchTag} maxLength={120}
                      placeholder="Code on the shipping label (e.g. Joey JP23 AJ40)" onChange={(e) => setH('batchTag', e.target.value)} /></label>
                  )}
                  {!noShipment && !isBoxMode && (
                    <div className="batch-form-wide manifest-q" role="group" aria-label="Was this package received with a manifest?">
                      <span className="manifest-q-lbl">Did this package come with a manifest / packing list? <b>*</b></span>
                      <div className="seg sm">
                        <button type="button" className={`seg-btn ${header.manifestReceived === true ? 'on yes' : ''}`} aria-pressed={header.manifestReceived === true}
                          onClick={() => setH('manifestReceived', true)}>Yes</button>
                        <button type="button" className={`seg-btn ${header.manifestReceived === false ? 'on no' : ''}`} aria-pressed={header.manifestReceived === false}
                          onClick={() => setH('manifestReceived', false)}>No</button>
                      </div>
                      {header.manifestReceived === false && header.noTracking && (
                        <span className="manifest-q-note ok">No manifest and no tracking number — there is nothing to check it against, so <b>no manifest review</b> is asked for.</span>
                      )}
                      {header.manifestReceived === false && !header.noTracking && (
                        <span className="manifest-q-note">No manifest — this shipment will be <b>flagged for an audit</b>: somebody confirms against the tracking number's order (or with the supplier) that everything expected arrived.</span>
                      )}
                      {header.manifestReceived === true && receivingPo && (receivingPo.lines || []).length > 0 && (
                        <span className="manifest-q-note ok">The order's manifest is in the app — the checklist on the next step is it.</span>
                      )}
                    </div>
                  )}
                  {!noShipment && !isBoxMode && <label className="batch-form-wide">Special rules<input value={header.specialRules} onChange={(e) => setH('specialRules', e.target.value)} /></label>}
                  {!isBoxMode && <label className="batch-form-wide">Notes<input value={header.notes} onChange={(e) => setH('notes', e.target.value)} /></label>}
                </div>
                {!noShipment && !isBoxMode && expectedBoxesNum > 1 && (
                  <p className="muted sm">This is an <b>open multi-box batch</b>. {header.noTracking
                    ? <>Tap <b>Add items</b> on each box</>
                    : <>Enter each box's tracking # below and tap <b>Add items</b></>} — do them in any order. Progress is saved as you submit each box; finish later from the <b>Batches</b> page.</p>
                )}
              </div>

              {/* Multi-box: per-box tracking + Add items, inline on this page */}
              {isMultiBoxNew && (
                <div className="card">
                  <div className="step-head">
                    <h3 className="rows-title">Boxes <span className="muted">({receivedSlots}/{boxSlots.length})</span></h3>
                    {activeBatch && <span className="muted sm">{activeBatch.batchCode} <span className="badge open">Open</span></span>}
                  </div>
                  <div className="progress-bar"><span style={{ width: `${Math.round((receivedSlots / Math.max(1, boxSlots.length)) * 100)}%` }} /></div>
                  <div className="box-build-list">
                    {boxSlots.map((s, i) => (
                      <div className={`box-build-row ${s.status}`} key={i}>
                        {/* Where the parcel is. This is the screen somebody is standing on
                            while the boxes come off the truck, so "has box 3 landed yet"
                            has to be answerable here — it used to mean opening the PO. */}
                        <DeliveryStatusLine box={{ ...s, tracking_number: s.tracking }} />
                        <span className="box-num">Box {Number(s.boxNumber) || i + 1}</span>
                        {s.storeName && <span className="rcv-store-chip">Store: {s.storeName}</span>}
                        {s.status === 'received' ? (
                          <>
                            <span className="box-track muted sm">{s.tracking || '—'}</span>
                            <span className="box-count">{s.itemCount} item{s.itemCount === 1 ? '' : 's'}</span>
                            <span className="box-status received">✓ received</span>
                          </>
                        ) : (
                          <>
                            {header.noTracking ? (
                              <span className="box-track muted sm">No tracking number</span>
                            ) : (
                              <span className="track-field box-build-track">
                                <input value={s.tracking}
                                  placeholder={isStorePo && !s.labelTracking ? 'Tracking # off the store’s label' : 'Tracking # (optional)'} onChange={(e) => setSlotTracking(i, e.target.value)}
                                  onBlur={() => { if (activeBatch) persistBoxSlots(activeBatch.id); }} />
                                <button type="button" className="btn sm ghost" title="Scan tracking barcode" onClick={() => { setTrackingSlot(i); setScanTracking(true); }}><Icon name="camera" /></button>
                              </span>
                            )}
                            <button className="btn primary sm" onClick={() => openBoxSlot(i)}>Add items</button>
                          </>
                        )}
                        {slotWarning(i) && <div className="dup-warn" role="status">⚠ {slotWarning(i)}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {error && <div className="error mt">{error}</div>}
              <div className="batch-bar">
                {isMultiBoxNew ? (
                  <>
                    <span className="muted sm">{receivedSlots}/{boxSlots.length} boxes received</span>
                    <button className="btn primary" disabled={committing || !activeBatch} onClick={finishBatchNow}
                      title={!activeBatch ? 'Submit at least one box first' : ''}>{committing ? 'Finishing…' : 'Finish batch'}</button>
                  </>
                ) : (
                  <>
                    <span className="muted sm">Step 1 of {isRescale ? 2 : 4}</span>
                    <button className="btn primary" onClick={goStep2}>Next →</button>
                  </>
                )}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              {isMultiBoxNew && activeSlot != null && (
                <div className="box-context">
                  Scanning <b>{boxSlots[activeSlot]?.kind === 'replacement' ? 'the replacement shipment' : `Box ${Number(boxSlots[activeSlot]?.boxNumber) || activeSlot + 1}`}</b>
                  {boxSlots[activeSlot]?.kind === 'replacement' ? '' : ` of ${boxSlots.length}`} · {activeBatch?.batchCode}
                  {boxSlots[activeSlot]?.tracking ? <> · <Icon name="tag" /> {boxSlots[activeSlot].tracking}</> : ''}
                  {boxSlots[activeSlot]?.storeName && <> · <span className="rcv-store-chip">Store: {boxSlots[activeSlot].storeName}</span></>}
                </div>
              )}
              {/* The PO checklist screen, but ONLY when this label actually has a list.
                  A whole-order manifest, or a label the supplier never declared, has
                  nothing to tick — so it falls through to the normal scan flow below,
                  which can add a shoe AND take its 1ID. */}
              {isPoReceive && (isBoxMode || activeSlot != null) && poBoxHasChecklist ? (
                <>
                  {/* The scan bar, always: the shoe in hand goes up on its own row,
                      whatever order the box comes out in; in raw 1ID mode the sticker
                      follows it. Sticky like the rapid-scan bar — the list runs well
                      past a phone screen and the gun can't lose its aim halfway down
                      the box. Keeps the `po-sticker-bar` class the sticker tests drive. */}
                  {(
                    <div className="scanbar po-sticker-bar po-scan-bar">
                      <form className="searchrow" onSubmit={(e) => { e.preventDefault(); manifestScan(scanInput); }}>
                        {/* inputMode="none" while scanning: the field keeps focus so a
                            Bluetooth gun types into it, WITHOUT iOS throwing the software
                            keyboard over half the manifest. "Type" is the way back in when
                            a sticker's barcode won't read. */}
                        <input ref={scanInputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off"
                          inputMode={stickerTyping ? 'text' : 'none'}
                          placeholder={stickerTyping ? (rawVins ? 'Type the UPC, SKU or 1ID' : 'Type the UPC or SKU')
                            : awaitingSticker ? `1ID for size ${awaitingSticker.size.size}` : 'Scan the shoe (UPC / SKU)'}
                          value={scanInput} onChange={(e) => setScanInput(e.target.value)} />
                        <button className="btn primary" type="submit">Add</button>
                        <button type="button" className={`btn ${stickerTyping ? 'primary' : 'ghost'} sticker-type`}
                          aria-pressed={stickerTyping} title={stickerTyping ? 'Back to scanning' : 'Type a code by hand'}
                          onClick={() => {
                            const on = !stickerTyping;
                            setStickerTyping(on);
                            // Focus from inside the tap so iOS actually raises the keyboard
                            // — a focus() outside a gesture sets focus and suppresses it.
                            if (on) setTimeout(() => scanInputRef.current?.focus(), 0);
                            else scanInputRef.current?.blur();
                          }}>Type</button>
                        <button type="button" className={`btn ${scanCam ? 'primary' : 'ghost'}`} onClick={() => setScanCam((v) => !v)} title="Scan with camera"><Icon name="camera" /></button>
                      </form>
                      <div className={`rawvin-beat ${awaitingSticker ? 'awaiting' : ''}`} role="status" aria-live="polite">
                        {rawVins ? (optionalSticker
                          ? <><b>Next shoe</b> — or, if <b>size {optionalSticker.size.size}</b> of {optionalSticker.item.name || optionalSticker.item.sku || 'that pair'} was <b>not</b> pre-sold, scan a 1ID onto it</>
                          : awaitingSticker
                          ? <><b>Scan a 1ID</b> onto <b>size {awaitingSticker.size.size}</b> of {awaitingSticker.item.name || awaitingSticker.item.sku || 'that pair'} — sticker {stuck(awaitingSticker.size) + 1} of {Number(awaitingSticker.size.qty) || 0}{
                            // Only once the box holds more than this row's own pairs —
                            // otherwise it repeats the "of N" that's already been said.
                            stickersShort > (Number(awaitingSticker.size.qty) || 0) - stuck(awaitingSticker.size)
                              ? ` · ${stickersShort} left in this box` : ''}</>
                          : totalItems > 0
                            ? (preSellSome
                              ? <>Nothing waiting for a 1ID ✓ — pre-sell pairs need none. Scan the next shoe, or Review when the box is empty</>
                              : <>Every pair has its 1ID ✓ — scan the next shoe, or Review when the box is empty</>)
                            : preSellSome
                              ? <><b>Scan each shoe</b> as you pull it from the box. Pre-sell pairs need no 1ID — a shoe that was <b>not</b> pre-sold is unticked on Review, then its pairs take one each</>
                              : <><b>Scan each shoe</b> as you pull it from the box — any order — then scan its 1ID sticker onto it</>)
                          : <><b>Scan each shoe</b> as you pull it from the box, in any order — it goes up on its own row. Tick a row by hand if the barcode won't read.</>}
                      </div>
                      {scanCam && (
                        <Suspense fallback={<p className="muted">Loading camera…</p>}>
                          {/* 'rescale' is the one format set that reads a UPC AND a
                              Code128 sticker — both land on this bar. */}
                          <CameraScanner continuous mode="rescale" refireAfterGapMs={preSellSome ? 1500 : 0} onDetected={(code) => manifestScan(code, { fromCamera: true })} onClose={() => setScanCam(false)}
                            zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
                        </Suspense>
                      )}
                      <div className="scan-flash-live" role="status" aria-live="polite">
                        {flash && <div className={`scan-flash ${flash.type}`}>{flash.text}</div>}
                    {missedStickers.length > 0 && (
                      <div className="scan-missed" data-scan-missed role="alert">
                        <b>{missedStickers.length === 1 ? 'This 1ID is NOT on a pair:' : `These ${missedStickers.length} 1IDs are NOT on a pair:`}</b>
                        {missedStickers.map((m) => <div key={m.vin}><span className="vin">{m.vin}</span> {m.why}</div>)}
                        <button type="button" className="btn sm" onClick={() => setMissedStickers([])}>OK, seen</button>
                      </div>
                    )}
              {rawOffer && !rawVins && <button type="button" className="btn sm primary raw-offer" onClick={turnOnRawVins}>Turn on Raw 1ID stickers</button>}
                        {canUndo && <button type="button" className="scan-undo" onClick={undoLastScan}>↶ Undo last scan</button>}
                      </div>
                    </div>
                  )}
                  <ManifestChecklist boxNumber={Number(activeBox?.boxNumber) || (isBoxMode ? null : activeSlot + 1)} tracking={activeBox?.tracking}
                    kind={activeBox?.kind} wholeOrder={isWholeOrderPo} orderSkus={orderManifestSkus}
                    listedIn={(sku) => [...(skuBoxes.get(String(sku || '').toUpperCase().replace(/[\s-]/g, '')) || [])]
                      .filter((n) => n !== Number(activeBox?.boxNumber)).sort((a, b) => a - b)}
                    items={items} totalItems={totalItems} expectedUnits={manifestExpected} onAddUnexpected={openAddItem}
                    onSetQty={setSizeQty} onAskClear={(it, sz, n) => setClearAsk({ item: it, size: sz, scanned: n })} onRemoveSize={removeSizeRow} onRemoveItem={removeItem} onNotHere={setNotHere} onSetField={setItemField} onSetSize={setSizeValue} onMergeSize={mergeSizeRow}
                    rawVins={rawVins && !isBoxesPo} awaiting={awaitingSticker || optionalSticker} preSellHeld={preSellHeld} unresolved={isUnresolved}
                    boxesOrder={isBoxesPo} onCountAsDeclared={countAsDeclared} lineChecks={(it) => <>{skuChoice(it)}{codeCheckUi(it)}</>}
                    onSetBox={setItemBox} />
                </>
              ) : (
              <div className="card">
                <div className="step-head">
                  <h3 className="rows-title">{isRescale ? 'New / unlabeled stock' : 'Items'} <span className="muted">
                    {/* "0 units" over a box that holds eleven is what made a reopened box
                        look emptied. The count here is what you are ADDING. */}
                    ({totalItems}{boxTarget && boxExisting?.length ? ' new' : ''} unit{totalItems === 1 ? '' : 's'})</span></h3>
                  <button className="btn ghost sm" onClick={openAddItem}>+ Add manually</button>
                </div>
                {activeOnlineOrders.map((o) => <OnlineOrderBanner key={o.id} order={o} />)}
                {/* Why this label has no checklist. Without it the screen looks like the
                    PO link was lost, and somebody goes hunting for a manifest that was
                    never per-box in the first place. */}
                {isPoReceive && !poBoxHasChecklist && (
                  <p className="muted sm po-manifest-whole">
                    {isWholeOrderPo
                      ? <>This order was manifested as <b>one whole-order list</b>, not box by box — so there is nothing to tick off per label. Scan everything you pull out of this box; it&rsquo;s checked against the supplier&rsquo;s list for the order as a whole once every box is in.</>
                      : isBoxMode && activeBox?.poBoxId == null
                        // Box mode resolves the label from the carton's tracking number,
                        // then its box number. Neither matched, so there is no list to
                        // show — saying which is the difference between a screen that
                        // looks broken and one that tells you to check the label.
                        ? <>This carton doesn&rsquo;t match any label on <b>{receivingPo?.po?.po_code || 'the order'}</b> — its tracking number and box number are both unknown to it. Scan everything you pull out; it still counts against the order. If the label on the carton says otherwise, fix the box number on the Batch page.</>
                        : <>The supplier declared nothing for this label, so there is nothing to tick off. Scan everything you pull out of the box — it all counts, and reads as an overage against a label that promised nothing.</>}
                  </p>
                )}

                {/* Rapid scan bar — the gun/camera fires straight into the cart.
                    No dialog between scans; corrections happen in the list below
                    and on Review. */}
                <div className="scanbar">
                  <form className="searchrow" onSubmit={(e) => { e.preventDefault(); rapidScan(scanInput); }}>
                    <input ref={scanInputRef} autoCapitalize="characters" autoCorrect="off" autoComplete="off"
                      placeholder={isRescale ? 'Scan the box barcode, then the 1ID'
                        : rawVins ? (awaitingSticker ? 'Now scan the 1ID sticker' : preSellSome ? 'Scan a shoe (UPC / SKU) — or a 1ID' : 'Scan the shoe (UPC / SKU)')
                        : 'Scan or type UPC / SKU'}
                      value={scanInput} onChange={(e) => setScanInput(e.target.value)} />
                    <button className="btn primary" type="submit">Add</button>
                    <button type="button" className={`btn ${scanCam ? 'primary' : 'ghost'}`} onClick={() => setScanCam((v) => !v)} title="Scan with camera"><Icon name="camera" /></button>
                  </form>
                  {rawVins && (
                    <div className={`rawvin-beat ${awaitingSticker ? 'awaiting' : ''}`} role="status" aria-live="polite">
                      {optionalSticker
                        ? <><b>Next shoe</b> — or, if {optionalSticker.item.name || optionalSticker.item.sku || 'that pair'}{optionalSticker.size.size ? ` size ${optionalSticker.size.size}` : ''} was <b>not</b> pre-sold, scan a 1ID onto it</>
                        : awaitingSticker
                        ? <><b>2 · Scan the 1ID</b> sticker onto {awaitingSticker.item.name || awaitingSticker.item.sku || 'that pair'}, then stick it on</>
                        : preSellSome
                          ? <><b>Scan the shoe.</b> Pre-sell pairs need no 1ID. A pair that was <b>not</b> pre-sold gets one — scan it right after the shoe, or untick Pre-sell on its card and scan the 1IDs after</>
                          : <><b>1 · Scan the shoe</b> — then scan its pre-printed 1ID sticker</>}
                    </div>
                  )}
                  {!isRescale && (
                    <div className="scanbar-mode">
                      <span className="scanbar-mode-label">Scanning as</span>
                      <div className="seg sm" role="group" aria-label="Box status applied to every scan">
                        <button type="button" className={`seg-btn ${scanBoxMode ? 'on yes' : ''}`} aria-pressed={scanBoxMode} onClick={() => { setScanBoxMode(true); setScanSwap(false); }}><Icon name="box" /> With box</button>
                        <button type="button" className={`seg-btn ${!scanBoxMode && !scanSwap ? 'on no' : ''}`} aria-pressed={!scanBoxMode && !scanSwap} onClick={() => { setScanBoxMode(false); setScanSwap(false); }}><Icon name="nobox" /> No box</button>
                        <button type="button" className={`seg-btn ${scanSwap ? 'on swap' : ''}`} aria-pressed={scanSwap} title="No box yet — set aside for its box. No sticker today; the PH team won't see it." onClick={() => { setScanBoxMode(false); setScanSwap(true); }}><Icon name="nobox" /> Box swap</button>
                      </div>
                    </div>
                  )}
                  {scanCam && (
                    <Suspense fallback={<p className="muted">Loading camera…</p>}>
                      <CameraScanner continuous mode={isRescale || rawVins ? 'rescale' : 'product'} refireAfterGapMs={preSellSome ? 1500 : 0} onDetected={(code) => rapidScan(code, { fromCamera: true })} onClose={() => setScanCam(false)}
                        zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
                    </Suspense>
                  )}
                  <div className="scan-flash-live" role="status" aria-live="polite">
                    {flash && <div className={`scan-flash ${flash.type}`}>{flash.text}</div>}
                    {isRescale && heldBox && (
                      <div className="scan-flash warn held-box" data-held-box>
                        <span>{heldBox.loading
                          ? <>Reading barcode <b>{heldBox.code}</b>… now scan the <b>1ID sticker</b> of this pair.</>
                          : <>Waiting for the 1ID of: <b>{heldWords(heldBox)}</b>. Scan its 1ID sticker.</>}</span>
                        <span className="held-box-btns">
                          <button type="button" className="btn sm" data-held-new onClick={() => heldBoxAsNew((code) => rapidScan(code, { gated: true }))}>This pair has no 1ID</button>
                          <button type="button" className="btn sm" data-held-skip onClick={skipHeldBox}>Skip this box</button>
                        </span>
                      </div>
                    )}
                    {isRescale && wornVin && (
                      <div className="scan-flash warn worn-vin" data-worn-vin>
                        <span><b>{wornVin}</b> is not in the system. Scan the barcode on its box to record the pair.</span>
                        <button type="button" className="btn sm" onClick={skipWornVin}>Skip this 1ID</button>
                      </div>
                    )}
                    {missedStickers.length > 0 && (
                      <div className="scan-missed" data-scan-missed role="alert">
                        <b>{missedStickers.length === 1 ? 'This 1ID is NOT on a pair:' : `These ${missedStickers.length} 1IDs are NOT on a pair:`}</b>
                        {missedStickers.map((m) => <div key={m.vin}><span className="vin">{m.vin}</span> {m.why}</div>)}
                        <button type="button" className="btn sm" onClick={() => setMissedStickers([])}>OK, seen</button>
                      </div>
                    )}
              {rawOffer && !rawVins && <button type="button" className="btn sm primary raw-offer" onClick={turnOnRawVins}>Turn on Raw 1ID stickers</button>}
                    {canUndo && <button type="button" className="scan-undo" onClick={undoLastScan}>↶ Undo last scan</button>}
                  </div>
                </div>

                {/* WHAT IS ALREADY IN THIS BOX. A reopened / continued box keeps its pairs,
                    but this step used to open empty — so a row reading "11 items" led to a
                    cart saying "0 units", which reads as "reopening wiped the box" and,
                    worse, leaves nothing to check the pair in your hand against. */}
                {boxTarget && boxExisting === null && <p className="muted sm">Checking what is already in this box…</p>}
                {boxSizeFix && (
                  <SizeEditModal item={boxSizeFix} defaultScope="same_group" onSignOut={onSignOut}
                    onClose={() => setBoxSizeFix(null)}
                    onSaved={(r) => {
                      setBoxSizeFix(null);
                      boxEdited(`${r.updated} pair${r.updated === 1 ? '' : 's'} changed to size ${r.item?.size}.${r.listed ? ` ${r.listed} ${r.listed === 1 ? 'is' : 'are'} already listed to a store — tell PH.` : ''}`);
                    }} />
                )}
                {boxSkuFix && (
                  <SkuEditModal item={boxSkuFix} defaultScope="same_box" onSignOut={onSignOut}
                    onClose={() => setBoxSkuFix(null)}
                    onSaved={(r) => {
                      setBoxSkuFix(null);
                      boxEdited(`${r.updated} pair${r.updated === 1 ? '' : 's'} changed to ${r.item?.sku}.${r.listed ? ` ${r.listed} ${r.listed === 1 ? 'is' : 'are'} already listed to a store under the old code — tell PH.` : ''}`);
                    }} />
                )}
                {boxRemove && (
                  <RemoveUnitsModal title={boxRemove.name || boxRemove.sku} sku={boxRemove.sku} units={boxRemove.units}
                    onClose={() => setBoxRemove(null)}
                    onDone={(res) => {
                      setBoxRemove(null);
                      const n = res?.deleted?.length || 0;
                      const blocked = (res?.blocked || []).length;
                      boxEdited(`${n} pair${n === 1 ? '' : 's'} removed from this box — kept in the Deleted archive.${blocked ? ` ${blocked} could not be removed (already sold or shipped).` : ''}`);
                    }} />
                )}
                {boxTarget && boxExisting && boxExisting.length > 0 && (
                  <div className="box-existing">
                    <div className="box-existing-head">
                      <b>Already in Box {boxTarget.box_number}</b>
                      <span className="muted sm">{boxExisting.length} pair{boxExisting.length === 1 ? '' : 's'}</span>
                      <button type="button" className="btn ghost sm box-existing-toggle"
                        onClick={() => setShowExisting((v) => !v)} aria-expanded={showExisting}>
                        {showExisting ? 'Hide' : 'Show'}
                      </button>
                    </div>
                    <p className="muted xs">
                      Scanning now <b>adds</b> to these — check the list first, or the same pair goes in
                      twice. To fix one: tap a <b>size</b> to change it, <b>SKU…</b> to correct the style
                      code, or <b>Remove…</b> to take pairs out.
                    </p>
                    {boxEditNote && <div className="notice sm">{boxEditNote}</div>}
                    {showExisting && (
                      <div className="box-existing-rows">
                        {boxExistingGroups.map((g) => (
                          <div className="box-existing-row" key={g.key}>
                            <span className="box-existing-name">{g.name || g.sku || 'Unknown'}</span>
                            <span className="muted sm">{g.sku || '—'}</span>
                            <span className="box-existing-sizes">
                              {g.sizes.map((sz) => (
                                <button type="button" className="box-existing-size" key={sz.size}
                                  title={`Change the size of the ${sz.qty} pair${sz.qty === 1 ? '' : 's'} in size ${sz.size}`}
                                  onClick={() => { setBoxEditNote(''); setBoxSizeFix(sz.units[0]); }}>
                                  {sz.size}<i>×{sz.qty}</i>
                                </button>
                              ))}
                            </span>
                            <span className="box-existing-acts">
                              <button type="button" className="btn ghost sm" onClick={() => { setBoxEditNote(''); setBoxSkuFix(g.units[0]); }}>SKU…</button>
                              <button type="button" className="btn ghost sm" onClick={() => { setBoxEditNote(''); setBoxRemove({ name: g.name, sku: g.sku, units: g.units }); }}>Remove…</button>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {preSellSome && (
                  <div className={`presell-tally ${preSellCount ? 'on' : ''}`} role="status" aria-live="polite">
                    <b>{preSellCount}</b> of {items.length} shoe{items.length === 1 ? '' : 's'} marked <b>pre-sell</b>
                    {preSellCount === 0 ? ' — tick the spoken-for shoes on their cards.' : preSellCount === items.length ? ' — untick any shoe that wasn’t pre-sold.' : ' — the rest go to the PH team to list.'}
                    <span className="presell-noid-note">
                      {rawVins ? ' Pre-sell pairs need no 1ID; every other pair does.' : ' Pre-sell pairs get no label; every other pair does.'}
                    </span>
                  </div>
                )}
                {!items.length ? <p className="muted">{isRescale ? 'No new stock. A new pair lands here when its 1ID is not in our records, or when you press “This pair has no 1ID”.' : 'No items yet — scan a box above. Keep scanning; each one drops straight into this list.'}</p> : (
                  <div className="recv-items">
                    {items.map((it) => (
                      <div className={`recv-item ${it.withBox ? '' : 'nobox'} ${isUnresolved(it) ? 'needs-fix' : ''}`} key={it.key} data-sku={it.sku || ''}>
                        <div className="recv-item-head">
                          {it.image ? <img className="cart-thumb" src={it.image} alt="" /> : <div className="cart-thumb placeholder">—</div>}
                          <div className="recv-item-info">
                            {it.pending ? (
                              <div className="recv-item-title pendingline">Scanning <span className="vin">{it.code}</span>…{(it.queuedVins || []).length > 0 && <span className="muted sm"> · 1ID <span className="vin">{it.queuedVins[0]}</span> held for it</span>}</div>
                            ) : !String(it.name || '').trim() ? (
                              // The lookup came back empty (or failed) — the line stays,
                              // typed in by hand, rather than the scan vanishing.
                              <div className="cart-fields">
                                <input className="cart-name" placeholder="Product name" value={it.name} onChange={(e) => setItemField(it.key, { name: e.target.value })} />
                                <input placeholder="SKU" value={it.sku} onChange={(e) => setItemField(it.key, { sku: e.target.value })} />
                                {it.failed && <span className="recv-item-failed">Nothing found for <b>{it.code}</b> — type the shoe in, or remove the line.</span>}
                              </div>
                            ) : (
                              <div className="recv-item-title">{it.name} <span className="muted">— {it.sku || '—'}</span></div>
                            )}
                            {skuChoice(it)}
                            {codeCheckUi(it)}
                            {!it.pending && (
                              <div className="recv-item-toggles">
                                <div className="seg sm" role="group" aria-label="Box status">
                                  <button type="button" className={`seg-btn ${it.withBox !== false ? 'on yes' : ''}`} onClick={() => setItemBox(it.key, true)}><Icon name="box" /> Box</button>
                                  <button type="button" className={`seg-btn ${it.withBox === false && !it.boxSwap ? 'on no' : ''}`} onClick={() => setItemBox(it.key, false)}><Icon name="nobox" /> No box</button>
                                  <button type="button" className={`seg-btn ${it.withBox === false && it.boxSwap ? 'on swap' : ''}`} title="No box yet — set aside for its box; no sticker today, not sent to the PH team" onClick={() => setItemBox(it.key, false, true)}><Icon name="nobox" /> Box swap</button>
                                </div>
                                <label className="goat-chip-toggle" title="List to Alias (GOAT) + Intelligent Inventory only">
                                  <input type="checkbox" checked={it.goatOnly === true} onChange={(e) => setItemGoat(it.key, e.target.checked)} /> GOAT only
                                </label>
                                {mensToggle(it)}
                                {preSellSome && (
                                  <label className={`presell-chip-toggle ${it.preSell === true ? 'on' : ''}`} title="This shoe was sold before it landed — hold it back from listing">
                                    <input type="checkbox" checked={it.preSell === true} onChange={(e) => setItemPreSell(it.key, e.target.checked)} /> Pre-sell
                                  </label>
                                )}
                                {costField(it)}
                              </div>
                            )}
                            <div className="recv-item-meta">
                              <span className="muted sm">{isRescale ? 'Rescale' : isInstore ? (header.origin?.trim() || 'In-store') : (header.supplier || '—')}</span>
                            </div>
                          </div>
                          {!noShipment && !it.pending && String(it.sku || '').trim() && (
                            <PhotoCountButton sku={it.sku} refreshKey={photoTick} onOpen={() => setPhotoSku(it.sku)} />
                          )}
                          <button type="button" className="btn icon ghost remove" title="Remove item" onClick={() => removeItem(it.key)}>×</button>
                        </div>
                        <div className="recv-sizes">
                          {!it.pending && <div className="recv-sizes-head"><span>Size</span><span>Qty · tap to see units</span></div>}
                          {[...it.sizes].sort(compareSizes).map((s) => {
                            const k = `${it.key}:${s.key}`;
                            const open = openSizes.has(k);
                            // The catalogue had no size for this code — it's added anyway
                            // so the scan isn't lost, and typed in here or on Review.
                            // Keyed on the FLAG, not on the value: keyed on the value the
                            // field would unmount on the first keystroke, and "10" could
                            // never be typed past the "1".
                            if (s.needsSize || !String(s.size || '').trim()) {
                              return (
                                <div className="recv-size" key={s.key}>
                                  <div className="recv-size-row needs-size">
                                    <span className="recv-size-warn" aria-hidden="true">⚠</span>
                                    <input className="sz need" placeholder="size?" aria-label="Size"
                                      value={s.size} onChange={(e) => setSizeValue(it.key, s.key, e.target.value)}
                                      onBlur={() => mergeSizeRow(it.key, s.key)} />
                                    {qtyStepper(it, s)}
                                    <button type="button" className="btn icon ghost remove sm" title="Remove size" onClick={() => removeSizeRow(it.key, s.key)}>×</button>
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <div className="recv-size" key={s.key}>
                                <div className="recv-size-line">
                                  <button type="button" className="recv-size-row" onClick={() => toggleSize(k)} aria-expanded={open} title="Show units / VINs">
                                    <span className="recv-caret">{open ? '▾' : '▸'}</span>
                                    <span className="recv-size-name">{s.size}</span>
                                  </button>
                                  {qtyStepper(it, s)}
                                </div>
                                {open && (
                                  <div className="recv-units">
                                    {Array.from({ length: Math.max(1, Number(s.qty) || 1) }, (_, i) => (
                                      <div className="recv-unit" key={i}>
                                        <span className="recv-unit-n">{i + 1}.</span>
                                        {s.vins?.[i]
                                          ? <span className="vin">{s.vins[i]}</span>
                                          : preSellHeld(it)
                                            ? <span className="vin pending">no 1ID · pre-sell</span>
                                          : rawVins
                                            ? <span className="vin need">1ID?</span>
                                            : <span className="vin pending">VIN on submit</span>}
                                        {s.vins?.[i] && preSellHeld(it) && !rawVins && <span className="recv-unit-nobox">pre-sell — no label</span>}
                                        {!it.withBox && <span className="recv-unit-nobox">{it.boxSwap ? 'box swap — no sticker yet' : 'no box — sticker carefully'}</span>}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}

              {isRescale && (
                <div className="card">
                  <h3 className="rows-title">Rescanned existing stock <span className="muted">({rescaledCount} VIN{rescaledCount === 1 ? '' : 's'})</span></h3>
                  {!rescanned.length ? <p className="muted">For each pair: scan the <b>barcode on the box</b>, then its <b>1ID sticker</b>. The two are checked against our record. A pair with no readable barcode: scan the 1ID alone.</p> : (
                    <>
                    <div className="rescan-all">
                      <span className="muted sm">Each pair keeps the status it has now. Same new status for all of them?</span>
                      <select aria-label="Set every pair to" value={rescanAll} onChange={(e) => setAllRescanned(e.target.value)}>
                        <option value="">Set every pair to…</option>
                        {RESCALE_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                      </select>
                    </div>
                    <div className="rescan-list">
                      {rescanned.map((r) => (
                        <div className={`rescan-row${r.error || !effRescaleStatus(r) || needsBoxFix(r) ? ' bad' : ''}`} key={r.key} data-rescan-row={r.vin} data-check={needsBoxFix(r) ? 'mismatch' : r.fixed ? 'fixed' : r.check || 'none'}>
                          {(r.fixed && r.boxImage) || r.image ? <img className="cart-thumb sm" src={(r.fixed && r.boxImage) || r.image} alt="" /> : <div className="cart-thumb sm placeholder">—</div>}
                          <div className="rescan-info">
                            <span className="vin">{r.vin}
                              {needsBoxFix(r) ? <span className="rescan-tag bad">Does not match</span>
                                : r.fixed ? <span className="rescan-tag fixed">Record fixed</span>
                                  : r.check === 'match' ? <span className="rescan-tag ok">✓ Box checked</span>
                                    : <span className="rescan-tag none">Barcode not checked</span>}
                            </span>
                            {r.fixed
                              ? <span className="muted sm">{(r.boxSku !== r.sku && r.boxName) || r.name || '—'} · {r.boxSku || r.sku || '—'}{(r.boxSize || r.size) ? ` · size ${r.boxSize || r.size}` : ''}</span>
                              : <span className="muted sm">{r.name || '—'} · {r.sku || '—'}{r.size ? ` · size ${r.size}` : ''}</span>}
                            {r.cur && <span className="muted sm">Now: {statusLabel(r.cur)}</span>}
                            {needsBoxFix(r) && (
                              <>
                                <span className="rescan-err" data-mismatch>Our record says: <b>{pairWords(r.sku, r.size)}</b></span>
                                <span className="rescan-err">The box says: <b>{pairWords(r.boxSku, r.boxSize || r.size)}</b>{r.boxName && r.boxSku !== r.sku ? ` (${r.boxName})` : ''}</span>
                                <span className="rescan-fix">
                                  <button type="button" className="btn sm" data-scan-again onClick={() => rescanAgain(r)}>Scan again</button>
                                  <button type="button" className="btn sm primary" data-fix-record onClick={() => fixFromBox(r.key)}>Box is right, fix the record</button>
                                </span>
                              </>
                            )}
                            {r.fixed && (
                              <span className="rescan-back" data-fixed>Was {pairWords(r.sku, r.size)}, now {pairWords(r.boxSku || r.sku, r.boxSize || r.size)}. The record is changed when you finish.{r.boxSku && r.boxSku !== r.sku ? ' Different shoe: the cost will be marked to check.' : ''}{' '}
                                <button type="button" className="linklike" onClick={() => unfixFromBox(r.key)}>Undo</button></span>
                            )}
                            {r.cameBack && !r.error && <span className="rescan-back" data-came-back>Was {statusLabel(r.cur)} — back in stock as a return. Remove it if this pair is on its way out to a customer.</span>}
                            {r.error && <span className="rescan-err">{r.error}</span>}
                          </div>
                          <div className="rescan-status">
                            <select aria-label={`Status for ${r.vin}`} value={r.statusSel} onChange={(e) => { setRescanAll(''); setRescannedStatus(r.key, e.target.value); }}>
                              <option value="">Set status…</option>
                              {RESCALE_STATUSES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                              <option value="__custom__">Custom tag…</option>
                            </select>
                            {r.statusSel === '__custom__' && (
                              <input className="custom-tag-input" placeholder="Custom tag…" maxLength={40} value={r.custom} onChange={(e) => setRescannedCustom(r.key, e.target.value)} />
                            )}
                          </div>
                          <button type="button" className="btn icon ghost remove" title="Remove" onClick={() => removeRescanned(r.key)}>×</button>
                        </div>
                      ))}
                    </div>
                    </>
                  )}
                </div>
              )}

              {error && <div className="error mt">{error}</div>}
              <div className="batch-bar">
                <button className="btn ghost" onClick={() => (isMultiBoxNew && activeSlot != null ? backToBoxList({ ask: true }) : setStep(1))}>← {isMultiBoxNew && activeSlot != null ? 'Boxes' : 'Back'}</button>
                <div className="batch-totals"><b>{totalItems}</b> new{isRescale ? <> · <b>{rescaledCount}</b> rescanned</> : <> units · <b>${totalCost.toFixed(2)}</b></>}</div>
                {isRescale
                  ? <button className="btn primary" onClick={startRescaleFinish} disabled={committing}>Finish rescale</button>
                  : <button className="btn primary" onClick={goStep3}>Review →</button>}
              </div>
            </>
          )}

          {step === 3 && !isRescale && (
            <>
              {/* The box against its label, before anything is committed: what was
                  expected, what came out, what is missing, what wasn't declared. The
                  reconciliation works this out after the fact; the person closing the
                  box should see it while the box is still in front of them. */}
              {isPoReceive && poBoxHasChecklist && (
                <ManifestSummary summary={manifestSummary(items, { sizeBlind: !isBoxesPo })} boxesOrder={isBoxesPo}
                  boxNumber={Number(activeBox?.boxNumber) || (isBoxMode ? null : activeSlot + 1)} />
              )}
              {onlineCheck && (
                <ManifestSummary summary={onlineCheck} showHow={false} against="the online order" notOn="Not on order" notOnStat="not on order" parcels={onlineParcels}
                  title={`Box against online order ${onlineOrderCode(activeOnlineOrder.id)} · ${activeOnlineOrder.store}`} />
              )}
              {rateSummary && (
                <BatchPayoutCard live summary={rateSummary} ready={payCriteriaReady} criteria={payCriteria}>
                  {rateSummary.failed > 0 && (
                    <p className="muted sm">Some prices could not be read. <button type="button" className="btn ghost sm" onClick={retryQuotes}>Check again</button></p>
                  )}
                </BatchPayoutCard>
              )}
              <div className="card">
                <div className="step-head">
                  <h3 className="rows-title">Review <span className="muted">({totalItems} unit{totalItems === 1 ? '' : 's'} · {items.length} shoe{items.length === 1 ? '' : 's'})</span></h3>
                  {flaggedCount > 0 && <span className="review-flagged">⚠ {flaggedCount} flagged</span>}
                </div>
                <p className="muted sm">Scanning is deliberately not interrupted, so this is the check: confirm each shoe really is what the scan said it was — the name and SKU are editable — then check counts, box status, and flag any defects. Sizes are sorted smallest→largest.</p>
                {preSellSome && (
                  <div className={`presell-tally ${preSellCount ? 'on' : ''}`} role="status" aria-live="polite">
                    <b>{preSellCount}</b> of {items.length} shoe{items.length === 1 ? '' : 's'} marked <b>pre-sell</b>
                    {preSellCount === 0 ? ' — tick the spoken-for shoes on their cards.' : preSellCount === items.length ? ' — untick any shoe that wasn’t pre-sold.' : ' — the rest go to the PH team to list.'}
                    <span className="presell-noid-note">
                      {rawVins ? ' Pre-sell pairs need no 1ID; every other pair does.' : ' Pre-sell pairs get no label; every other pair does.'}
                    </span>
                  </div>
                )}
                {!items.length ? <p className="muted">Nothing to review — go back and add items.</p> : (
                  <div className="recv-items review">
                    {items.map((it) => (
                      <div className={`recv-item ${it.withBox ? '' : 'nobox'} ${isUnresolved(it) ? 'needs-fix' : ''}`} key={it.key} data-sku={it.sku || ''}>
                        <div className="recv-item-head">
                          {it.image ? <img className="cart-thumb" src={it.image} alt="" /> : <div className="cart-thumb placeholder">—</div>}
                          <div className="recv-item-info">
                            {/* Editable on purpose: rapid scanning trusts the catalogue,
                                and the catalogue sometimes answers a Nike scan with a
                                different shoe. This is where that gets corrected. */}
                            <div className="cart-fields">
                              <input className="cart-name" placeholder="Product name" value={it.name} onChange={(e) => setItemField(it.key, { name: e.target.value })} />
                              <input placeholder="SKU" value={it.sku} onChange={(e) => setItemField(it.key, { sku: e.target.value })} />
                            </div>
                            {skuChoice(it)}
                            {codeCheckUi(it)}
                            <div className="recv-item-toggles">
                              <div className="seg sm" role="group" aria-label="Box status">
                                <button type="button" className={`seg-btn ${it.withBox !== false ? 'on yes' : ''}`} onClick={() => setItemBox(it.key, true)}><Icon name="box" /> Box</button>
                                <button type="button" className={`seg-btn ${it.withBox === false && !it.boxSwap ? 'on no' : ''}`} onClick={() => setItemBox(it.key, false)}><Icon name="nobox" /> No box</button>
                                  <button type="button" className={`seg-btn ${it.withBox === false && it.boxSwap ? 'on swap' : ''}`} title="No box yet — set aside for its box; no sticker today, not sent to the PH team" onClick={() => setItemBox(it.key, false, true)}><Icon name="nobox" /> Box swap</button>
                              </div>
                              {preSellSome && (
                                <label className={`presell-chip-toggle ${it.preSell === true ? 'on' : ''}`} title="This shoe was sold before it landed — hold it back from listing">
                                  <input type="checkbox" checked={it.preSell === true} onChange={(e) => setItemPreSell(it.key, e.target.checked)} /> Pre-sell
                                </label>
                              )}
                              <label className="goat-chip-toggle" title="List to Alias (GOAT) + Intelligent Inventory only">
                                <input type="checkbox" checked={it.goatOnly === true} onChange={(e) => setItemGoat(it.key, e.target.checked)} /> GOAT only
                              </label>
                              {mensToggle(it)}
                              {costField(it)}
                            </div>
                          </div>
                          {!noShipment && String(it.sku || '').trim() && (
                            <PhotoCountButton sku={it.sku} refreshKey={photoTick} onOpen={() => setPhotoSku(it.sku)} />
                          )}
                          <button type="button" className="btn icon ghost remove" title="Delete shoe" onClick={() => removeItem(it.key)}>×</button>
                        </div>
                        <div className="recv-sizes">
                          {[...it.sizes].sort(compareSizes).map((s) => {
                            const k = `${it.key}:${s.key}`;
                            const open = openSizes.has(k);
                            return (
                              <div className="recv-size review" key={s.key}>
                                <div className={`review-size-row ${!String(s.size || '').trim() ? 'needs-size' : ''}`}>
                                  <button type="button" className="recv-caret-btn" onClick={() => toggleSize(k)} aria-expanded={open} title="Show units">{open ? '▾' : '▸'}</button>
                                  {!s.needsSize && String(s.size || '').trim()
                                    ? <span className="recv-size-name">{s.size}</span>
                                    : <input className="sz need" placeholder="size?" aria-label="Size" value={s.size}
                                        onChange={(e) => setSizeValue(it.key, s.key, e.target.value)} onBlur={() => mergeSizeRow(it.key, s.key)} />}
                                  <div className="qty-stepper sm">
                                    <button type="button" className="btn icon ghost step" onClick={() => bumpSizeQty(it.key, s.key, -1)}>−</button>
                                    <span className="qty-val">{s.qty}</span>
                                    <button type="button" className="btn icon ghost step" onClick={() => bumpSizeQty(it.key, s.key, 1)}>+</button>
                                  </div>
                                  {gradeFor(it, s) && <LivePayoutChip grade={gradeFor(it, s)} ready={payCriteriaReady} />}
                                  <button type="button" className="btn icon ghost remove sm" title="Remove size" onClick={() => removeSizeRow(it.key, s.key)}>×</button>
                                </div>
                                {open && (
                                  <div className="recv-units">
                                    {Array.from({ length: Math.max(0, Number(s.qty) || 0) }, (_, i) => {
                                      const vin = s.vins?.[i];
                                      return (
                                        <div className="recv-unit" key={i}>
                                          <span className="recv-unit-n">{i + 1}.</span>
                                          {vin ? <span className="vin">{vin}</span> : preSellHeld(it) ? <span className="vin pending">no 1ID · pre-sell</span> : rawVins ? <span className="vin need">1ID?</span> : <span className="vin pending">VIN on submit</span>}
                                          {vin && preSellHeld(it) && !rawVins && <span className="recv-unit-nobox">pre-sell — no label</span>}
                                          {!it.withBox && <span className="recv-unit-nobox">{it.boxSwap ? 'box swap' : 'no box'}</span>}
                                          {vin && (
                                            <button type="button" className={`recv-unit-issue ${hasIssue(vin) ? 'flagged' : ''}`}
                                              onClick={() => setIssueEditorVin(vin)}
                                              title={hasIssue(vin) ? 'Edit defects' : 'Flag a defect'}>
                                              {hasIssue(vin) ? `⚠ ${issueCount(vin)} issue${issueCount(vin) === 1 ? '' : 's'}${isUnsellable(vin) ? ' · not sellable' : ''}` : '＋ Issue'}
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          <button type="button" className="btn add-size" onClick={() => addSizeRow(it.key)}>+ Add size</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {error && <div className="error mt">{error}</div>}
              <div className="batch-bar">
                <button className="btn ghost" onClick={() => setStep(2)}>← Back</button>
                <div className="batch-totals"><b>{totalItems}</b> units · <b>${totalCost.toFixed(2)}</b>{flaggedCount ? <> · <b>{flaggedCount}</b> flagged</> : null}</div>
                <button className="btn primary" onClick={goStep4}>Next →</button>
              </div>
            </>
          )}

          {step === 4 && !isRescale && (
            <>
              {claimNeeded && (
                <div className="card oo-claim" data-claim-left={claimLeft.length}>
                  <h3 className="rows-title">Something is off with this parcel: photos for the claim <span className="muted">(required)</span></h3>
                  <ul className="oo-claim-why sm">{evidenceWhy.map((w) => <li key={w}><b>{w}</b></li>)}</ul>
                  <p className="sm">
                    {onlineOff && <>Against {onlineOrderCode(onlineOff.order.id)} · {onlineOff.order.store}{onlineOff.order.order_number ? ` #${onlineOff.order.order_number}` : ''}: {onlineOff.summary.totals.parcels > 1
                      ? `${onlineOff.summary.totals.extra} pair${onlineOff.summary.totals.extra === 1 ? ' in this parcel is' : 's in this parcel are'} not on this order. If ${onlineOff.summary.totals.extra === 1 ? 'it' : 'they'} came out of a different carton, go back, take ${onlineOff.summary.totals.extra === 1 ? 'it' : 'them'} out of this receive and receive that carton under its own tracking number.`
                      : `${onlineOff.summary.totals.received} of ${onlineOff.summary.totals.expected} came out of the parcel.`} </>}
                    Take these now, <b>before the carton and its label are thrown away</b>. They are saved with this delivery and the PH team sees them on the case — a store asks for the shipping label before it looks at a claim.
                  </p>
                  {CLAIM_PHOTOS.map((c, i) => {
                    const have = (claimPhotos[c.key] || []).length;
                    const optional = c.key === 'slip' && noManifest;
                    const skipped = c.key === 'slip' && noSlip;
                    return (
                      <div key={c.key} className={`oo-claim-row ${have || skipped ? 'done' : ''}`} data-claim={c.key}>
                        <div className="oo-claim-head"><span className="oo-claim-n">{have || skipped ? '✓' : i + 1}</span><b>{c.label}</b><span className="muted sm"> · {optional ? 'Only if there is one in the box.' : c.hint}</span></div>
                        {!skipped && (
                          <DefectPhotos photos={claimPhotos[c.key] || []} max={4} sign={signShipmentPhoto}
                            onChange={(photos) => setClaimPhotos((p) => ({ ...p, [c.key]: photos }))} onSignOut={onSignOut} />
                        )}
                        {c.key === 'slip' && !have && !optional && (
                          <label className="oo-claim-none sm"><input type="checkbox" checked={noSlip} onChange={(e) => setNoSlip(e.target.checked)} /> There was no packing slip in the parcel</label>
                        )}
                      </div>
                    );
                  })}
                  {onlineOff && <ShortParcelTell order={onlineOff.order} summary={onlineOff.summary} />}
                </div>
              )}
              {/* Nothing is off — still ask for the label: a shortage found days later has no carton left. */}
              {!claimNeeded && evidenceApplies && (
                <div className="card rcv-label" data-claim-optional="label">
                  <h3 className="rows-title">Photo of the shipping label <span className="muted">(recommended)</span></h3>
                  <p className="muted sm">One picture of the label on the carton, the tracking number readable, before the carton is thrown away. If this delivery turns out short later, this is the proof the store asks for.</p>
                  <DefectPhotos photos={claimPhotos.label || []} max={4} sign={signShipmentPhoto}
                    onChange={(photos) => setClaimPhotos((p) => ({ ...p, label: photos }))} onSignOut={onSignOut} />
                </div>
              )}
              {swapLines.length > 0 && (
                <div className={`card box-issue${boxIssueMissing && error ? ' needs' : ''}`} id="box-issue">
                  <div className="box-issue-head"><b>Box swap — what's wrong with the box?</b> <span className="muted sm">Required</span></div>
                  <div className="muted sm">{swapLines.join(' · ')}</div>
                  <div className="seg box-issue-type" role="group" aria-label="Box problem">
                    {[['box_no_lid', 'No lid'], ['boxes_damaged', 'Box damaged'], ['box_missing', 'Box missing']].map(([k, label]) => (
                      <button key={k} type="button" className={`seg-btn ${boxIssue.type === k ? 'on' : ''}`} aria-pressed={boxIssue.type === k}
                        onClick={() => setBoxIssue((b) => ({ ...b, type: k }))}>{label}</button>
                    ))}
                  </div>
                  <div className="muted sm">Photo of the pairs / boxes in this batch <span className="muted">(optional)</span>:</div>
                  <DefectPhotos photos={boxIssue.photos || []} max={6} sign={signShipmentPhoto}
                    onChange={(photos) => setBoxIssue((b) => ({ ...b, photos }))} onSignOut={onSignOut} />
                  <input aria-label="Box problem note" placeholder="Short note — e.g. boxes crushed in transit / supplier sent no boxes" maxLength={300}
                    value={boxIssue.note} onChange={(e) => setBoxIssue((b) => ({ ...b, note: e.target.value }))} />
                </div>
              )}
              <div className="card">
                <h3 className="rows-title">{isInstore ? 'Issues' : 'Shipment issues'} <span className="muted">(optional)</span></h3>
                {evidenceApplies && issues.some((i) => needsEvidence(i.type)) && <p className="warn-line sm">A reported problem needs the three claim photos above before this can be saved.</p>}
                <p className="muted sm">Anything wrong with the package as it arrived — damage, tampering, a short count, bad packing. Pick the closest problem, describe it and <b>take photos: the outside of the parcel, the shipping label (tracking #) and what is inside</b>.{!isInstore && <> Each one is sent to the PH team as a case on <b>Inbound Issues</b> — they take it and sort it out with the supplier. If the problem is about certain pairs (mismatched, damaged, discoloured), <b>tick those pairs under the issue</b>: only they are held, the rest go to listing.</>}</p>
                {autoIssues.length > 0 && (
                  <div className="auto-issues">
                    <div className="muted sm">Auto-added — shoes received without a box:</div>
                    {autoIssues.map((a) => <div className="auto-issue" key={a.key}>⚠ {a.description}</div>)}
                  </div>
                )}
                {issuePairsApply && (
                  <div className="issue-vin-add" data-issue-vin-add>
                    <div><b>Problem with one pair?</b> <span className="muted sm">Scan its 1ID, or type the last digits, then press Enter.</span></div>
                    <div className="issue-vin-add-row">
                      <input aria-label="1ID of the pair with the problem" placeholder="Scan or type the pair's 1ID" autoCapitalize="characters" autoComplete="off" spellCheck={false}
                        value={issueVinQ} onChange={(e) => { setIssueVinQ(e.target.value); setIssueVinMsg(null); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); issueOnPair(e.currentTarget.value); } }} />
                      <button type="button" className="btn" disabled={!issueVinQ.trim()} onClick={() => issueOnPair(issueVinQ)}>＋ Issue on this pair</button>
                      <button type="button" className={`btn ${issueCam ? 'primary' : 'ghost'}`} onClick={() => setIssueCam((v) => !v)} title="Scan with camera" aria-label="Scan the 1ID with the camera"><Icon name="camera" /></button>
                    </div>
                    {issueCam && (
                      <Suspense fallback={<p className="muted">Loading camera…</p>}>
                        <CameraScanner mode="rescale" onDetected={(code) => issueOnPair(code)} onClose={() => setIssueCam(false)}
                          zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
                      </Suspense>
                    )}
                    <div role="status" aria-live="polite">
                      {issueVinMsg && <div className={issueVinMsg.tone === 'err' ? 'error sm' : 'ok-line sm'}>{issueVinMsg.text}</div>}
                    </div>
                  </div>
                )}
                {issues.map((i) => (
                  <div className="issue-row" key={i.key} data-issue-key={i.key}>
                    <select value={i.type} onChange={(e) => setIssueType(i.key, e.target.value)}>
                      {ISSUE_TYPES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                    </select>
                    {i.type === 'shortfall' && (
                      <span className="issue-counts">
                        <input type="number" min="0" placeholder="Exp" value={i.expectedCount} onChange={(e) => updateIssue(i.key, { expectedCount: e.target.value })} />
                        <input type="number" min="0" placeholder="Got" value={i.receivedCount} onChange={(e) => updateIssue(i.key, { receivedCount: e.target.value })} />
                      </span>
                    )}
                    <input placeholder="Description" value={i.description} onChange={(e) => updateIssue(i.key, { description: e.target.value })} />
                    <button type="button" className="btn icon ghost remove" onClick={() => removeIssue(i.key)}>×</button>
                    <div className="issue-photos">
                      <DefectPhotos photos={i.photos || []} max={6} sign={signShipmentPhoto}
                        onChange={(photos) => updateIssue(i.key, { photos })} onSignOut={onSignOut} />
                    </div>
                    {pairIssuesApply && needsPairs(i.type) && pairsNoVin > 0 && !pickedVins(i).length && (
                      <div className="warn-line sm issue-novin" data-issue-novin>
                        {cartUnits.length === 0
                          ? <>No pair in this box has a 1ID yet, so <b>this issue holds nobody</b>.</>
                          : <>{pairsNoVin} pair{pairsNoVin === 1 ? '' : 's'} in this box {pairsNoVin === 1 ? 'has' : 'have'} no 1ID yet and can’t be ticked below.</>}
                        {' '}If the bad pair has no 1ID: put it aside, and after saving, when it has its 1ID sticker, report the problem on that pair from Inventory or Inbound Issues so it is held.
<label className="issue-novin-ack">
                          <span><b>Which pair has no 1ID?</b> Pick it, and put that pair aside.</span>
                          <select aria-label="Which pair has no 1ID" value={noVinPick(i) ? i.noVinPair : ''} onChange={(e) => updateIssue(i.key, { noVinPair: e.target.value })}>
                            <option value="">— pick the shoe and size —</option>
                            {noVinRows.map((r) => <option key={r.id} value={r.id}>{r.label} ({r.n} with no 1ID)</option>)}
                          </select>
                        </label>
                      </div>
                    )}
                    {pairIssuesApply && goneVins(i).length > 0 && (
                      <div className="warn-line sm issue-novin" data-issue-gone>
                        {goneVins(i).join(', ')} {goneVins(i).length === 1 ? 'is' : 'are'} no longer in this box, so {goneVins(i).length === 1 ? 'it' : 'they'} can’t be held by this issue. This can’t be saved until you take {goneVins(i).length === 1 ? 'it' : 'them'} off.{' '}
                        <button type="button" className="btn sm" onClick={() => dropGoneVins(i.key)}>Take {goneVins(i).length === 1 ? 'it' : 'them'} off</button>
                      </div>
                    )}
                    {issuePairsApply && !opensCase(i.type) ? (
                      <div className="muted sm issue-nohold" data-issue-nohold>This problem does not hold a pair. To hold a pair, pick a different problem (for example “Damaged / stained / discoloured pair”).</div>
                    ) : issuePairsApply && (needsPairs(i.type) || i.pickOpen || pickedVins(i).length > 0 ? (
                      <div className={`issue-pairs ${needsPairs(i.type) && !pickedVins(i).length ? 'needs' : ''}`} data-issue-pairs>
                        <div className="issue-pairs-head"><b>Which pair(s) have this problem?</b> <span className="muted sm">{needsPairs(i.type) ? 'Required' : 'Optional'}</span></div>
                        <div className="muted sm">Only the ticked pairs are held. Every other pair in this box goes to the PH team for listing as normal.</div>
                        {pickedVins(i).length > 0 && (
                          <div className="issue-on" aria-label="Pairs this issue is on">
                            {pickedVins(i).map((v) => { const u = cartUnits.find((x) => x.vin === v); return (
                              <span className="issue-on-chip" key={v}><span className="vin">{v}</span> · {u?.sku} · size {u?.size}
                                <button type="button" aria-label={`Take ${v} off this issue`} onClick={() => toggleIssueVin(i.key, v)}>×</button></span>
                            ); })}
                          </div>
                        )}
                        <div className="ii-pairpick" role="group" aria-label="Pairs in this box">
                          {cartUnits.map((u) => { const taken = !!issueHoldingVin(issues, u.vin, i.key); return (
                            <label key={u.vin} className={`ii-pairpick-row ${pickedVins(i).includes(u.vin) ? 'on' : ''} ${taken ? 'taken' : ''}`}>
                              <input type="checkbox" disabled={taken} checked={pickedVins(i).includes(u.vin)} onChange={() => toggleIssueVin(i.key, u.vin)} />
                              <span><span className="vin">{u.vin}</span> · {u.sku} · size {u.size}{taken && <span className="muted sm"> · already on another issue</span>}</span>
                            </label>
                          ); })}
                        </div>
                        {pickedVins(i).length > 0 && (
                          <label className={`defect-unsellable ${i.notSellable ? 'on' : ''}`}>
                            <input type="checkbox" checked={i.notSellable === true} onChange={(e) => updateIssue(i.key, { notSellable: e.target.checked })} />
                            <span>
                              <b>Not sellable — do not list {pickedVins(i).length === 1 ? 'this pair' : `these ${pickedVins(i).length} pairs`}</b>
                              <small>Tick this when the ticked pair{pickedVins(i).length === 1 ? '' : 's'} cannot be sold as {pickedVins(i).length === 1 ? 'it is' : 'they are'}. The PH team still gets the problem, so they can claim it from the supplier.</small>
                            </span>
                          </label>
                        )}
                      </div>
                    ) : (
                      <button type="button" className="btn sm ghost issue-pairs-open" onClick={() => updateIssue(i.key, { pickOpen: true })}>Is it about certain pairs? Pick them…</button>
                    ))}
                  </div>
                ))}
                <button type="button" className="btn add-size" onClick={addIssue}>+ Add issue</button>
                <label className="key-notes">
                  <span className="key-notes-lbl">Key notes <span className="muted">— anything else unusual about this shipment</span></span>
                  <textarea rows={3} maxLength={2000} value={keyNotes} onChange={(e) => setKeyNotes(e.target.value)}
                    placeholder="e.g. outer carton re-taped on one side; two boxes wet; supplier used no filler" />
                </label>
              </div>
              {error && <div className="error mt">{error}</div>}
              <div className="batch-bar">
                <button className="btn ghost" onClick={() => setStep(3)}>← Back</button>
                <div className="batch-totals"><b>{totalItems}</b> units · <b>${totalCost.toFixed(2)}</b></div>
                <button className="btn primary" onClick={() => { setError(''); if (claimMissing) { setError(claimMissing); return; } if (pairsGone) { setError(pairsGone); return; } if (pairsMissing) { setError(pairsMissing); return; } if (!items.length) { setError('Add at least one item.'); return; } if (backToStickers()) return; if (unresolvedCount) { setError(unresolvedMsg); focusFirstUnresolved(); return; } { const m = noHoldMsg(); if (m) { setError(m); return; } } if (boxIssueMissing) { setError(`Box swap pairs: ${boxIssueMissing} first.`); document.getElementById('box-issue')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; } setShowConfirm(true); }} disabled={committing}>
                  {isBoxMode || isMultiBoxNew ? 'Submit box' : isInstore ? 'Save trip' : 'Finish batch'}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {/* hidden file input — tracking label photo (OCR) */}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onTrackingFile} />

      {/* Add Item modal */}
      {showAdd && (
        <div className="modal-overlay" onClick={closeAddItem}>
          <div className="modal additem" role="dialog" aria-modal="true" onClick={(e) => {
            e.stopPropagation();
            // Refocus the scan field when tapping empty modal space (keeps the gun aimed),
            // but never when the user tapped another control (size/qty/name inputs, chips) —
            // otherwise the size box can't be typed into (letters like 5C / 3Y).
            if (mCam || photoCam || e.target.closest('input, textarea, select, button, [contenteditable="true"]')) return;
            mInputRef.current?.focus({ preventScroll: true });
          }}>
            <div className="modal-head">
              <h3 className="modal-title">{isPoReceive ? 'Add item' : 'Add manually'}</h3>
              <button type="button" className="btn icon ghost" onClick={closeAddItem}>×</button>
            </div>
            <form className="searchrow" onSubmit={(e) => { e.preventDefault(); reselectRef.current = true; addCode(mInput, { showInField: true }); }}>
              <input ref={mInputRef} autoFocus autoCapitalize="characters" autoCorrect="off"
                placeholder={isRescale ? 'Scan the box barcode, then the 1ID' : 'Scan or type UPC / SKU'} value={mInput} onChange={(e) => setMInput(e.target.value)} disabled={mBusy} />
              <button className="btn primary" disabled={mBusy}>{mBusy ? '…' : 'Add'}</button>
              <button type="button" className={`btn ${mCam ? 'primary' : 'ghost'}`} onClick={() => setMCam((v) => !v)} title="Scan with camera"><Icon name="camera" /></button>
            </form>
            {mCam && (
              <Suspense fallback={<p className="muted">Loading camera…</p>}>
                <CameraScanner continuous mode={isRescale ? 'rescale' : 'product'} onDetected={(code) => addCode(code, { showInField: true, fromCamera: true })} onClose={() => setMCam(false)}
                  zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
              </Suspense>
            )}
            <div className="scan-flash-live" role="status" aria-live="polite">
              {flash && <div className={`scan-flash ${flash.type}`}>{flash.text}</div>}
              {isRescale && heldBox && (
                <div className="scan-flash warn held-box" data-held-box>
                  <span>{heldBox.loading
                    ? <>Reading barcode <b>{heldBox.code}</b>… now scan the <b>1ID sticker</b> of this pair.</>
                    : <>Waiting for the 1ID of: <b>{heldWords(heldBox)}</b>. Scan its 1ID sticker.</>}</span>
                  <span className="held-box-btns">
                    <button type="button" className="btn sm" data-held-new onClick={() => heldBoxAsNew((code) => addCode(code, { gated: true }))}>This pair has no 1ID</button>
                    <button type="button" className="btn sm" data-held-skip onClick={skipHeldBox}>Skip this box</button>
                  </span>
                </div>
              )}
              {isRescale && wornVin && (
                      <div className="scan-flash warn worn-vin" data-worn-vin>
                        <span><b>{wornVin}</b> is not in the system. Scan the barcode on its box to record the pair.</span>
                        <button type="button" className="btn sm" onClick={skipWornVin}>Skip this 1ID</button>
                      </div>
                    )}
              {rawOffer && !rawVins && <button type="button" className="btn sm primary raw-offer" onClick={turnOnRawVins}>Turn on Raw 1ID stickers</button>}
            </div>
            {mError && <div className="error sm mt">{mError}</div>}

            {isRescale && rescaledCount > 0 && (
              <p className="muted sm mt">✓ {rescaledCount} VIN{rescaledCount === 1 ? '' : 's'} rescanned — each keeps the status it has now. Change it on the Items step if needed.</p>
            )}
            {!draft && !mBusy && (
              <p className="muted sm mt">{isRescale
                ? 'Scan a VIN to rescan an existing unit, or a UPC/SKU for new/unlabeled stock. Re-scanning the same shoe’s boxes auto-increments by size.'
                : 'Scan a box (or type a UPC/SKU) to begin. Re-scanning the same shoe’s boxes auto-increments by size.'}</p>
            )}

            {draft && (
              // Any interaction with the draft (size chips, qty, box toggle, photos,
              // complete) closes the live barcode scanner — so it can't keep
              // detecting in the background or fight the listing-photo camera.
              <div className="additem-draft" onPointerDownCapture={() => { if (mCam) setMCam(false); }}>
                <div className="additem-product">
                  {draft.image ? <img className="cart-thumb" src={draft.image} alt="" /> : <div className="cart-thumb placeholder">—</div>}
                  <div className="cart-fields">
                    <input className="cart-name" placeholder="Product name" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
                    <input placeholder="SKU" value={draft.sku} onChange={(e) => setDraft((d) => ({ ...d, sku: e.target.value }))} />
                  </div>
                </div>
                <div className="withbox-field">
                  <span className="withbox-q">Does this shoe have its box?</span>
                  <div className="seg" role="group" aria-label="With box?">
                    <button type="button" className={`seg-btn ${draft.withBox !== false ? 'on yes' : ''}`} aria-pressed={draft.withBox !== false} onClick={() => setDraft((d) => ({ ...d, withBox: true }))}><Icon name="box" /> With Box</button>
                    <button type="button" className={`seg-btn ${draft.withBox === false ? 'on no' : ''}`} aria-pressed={draft.withBox === false} onClick={() => setDraft((d) => ({ ...d, withBox: false }))}><Icon name="nobox" /> No Box</button>
                  </div>
                </div>
                <label className="goat-toggle">
                  <input type="checkbox" checked={draft.goatOnly === true} onChange={(e) => setDraft((d) => ({ ...d, goatOnly: e.target.checked }))} />
                  <span><b>GOAT only</b> — PH lists to Alias (GOAT) only (no Intelligent Inventory, StockX or Shopify)</span>
                </label>
                <div className="size-rows">
                  <div className="muted sm">Tap a size to add it (tap again for +1), or “+ Custom”.</div>
                  {/* One-tap size boxes — faster and clearer than a dropdown:
                      every option is visible and a single tap adds/increments. */}
                  <div className="size-chips">
                    {sizePool(draft).map((s) => (
                      <button type="button" key={s} className="size-chip" onClick={() => addDraftSize(s)}>{s}</button>
                    ))}
                    <button type="button" className="size-chip custom" onClick={addCustomSize}>+ Custom</button>
                  </div>
                  {[...draft.rows].sort(compareSizes).map((r) => (
                    <div className="size-line" key={r.key}>
                      <input className={`sz ${!String(r.size).trim() ? 'need' : ''}`} placeholder="Size" value={r.size} onChange={(e) => setRowSize(r.key, e.target.value)} autoFocus={!String(r.size).trim()} />
                      <div className="qty-stepper">
                        <button type="button" className="btn icon ghost step" onClick={() => bumpRow(r.key, -1)}>−</button>
                        <input className="qty" type="number" min="1" value={r.qty} onChange={(e) => setRowQty(r.key, e.target.value)} />
                        <button type="button" className="btn icon ghost step" onClick={() => bumpRow(r.key, 1)}>+</button>
                      </div>
                      <button type="button" className="btn icon ghost remove" title="Remove size" onClick={() => removeDraftRow(r.key)}>×</button>
                    </div>
                  ))}
                </div>
                {/* Listing photos are no longer here — they hang off each shoe in
                    the cart (PhotoCountButton → the photo modal), so nothing sits
                    between a scan and the next one. */}
                <div className="modal-actions">
                  <button type="button" className="btn primary wide" onClick={completeItem}>Complete item ✓</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Listing photos for one shoe in the cart — the 5 angle slots and the
          full-screen camera, opened from that shoe's row instead of blocking the
          scan flow. */}
      {mensFor && items.some((x) => x.key === mensFor) && (
        <MensConvertModal item={items.find((x) => x.key === mensFor)} onClose={() => setMensFor(null)}
          onSave={(m) => { setItemMens(mensFor, m); setMensFor(null); }} />
      )}
      {photoSku && (
        <div className="modal-overlay" onClick={() => { if (!photoCam) closePhotoModal(); }}>
          <div className="modal additem" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 className="modal-title">Photos · <span className="vin">{photoSku}</span></h3>
              <button type="button" className="btn icon ghost" onClick={closePhotoModal}>×</button>
            </div>
            <ListingPhotos sku={photoSku} onSignOut={onSignOut} onCameraToggle={setPhotoCam} />
            <div className="modal-actions">
              <button type="button" className="btn primary wide" onClick={closePhotoModal}>Done</button>
            </div>
          </div>
        </div>
      )}

      {/* Different-shoe prompt (mid-scan) */}
      {pendingSwitch && (
        <div className="modal-overlay" style={{ zIndex: 130 }}>
          <div className="modal confirm" role="dialog" aria-modal="true">
            <h3 className="modal-title">Different shoe detected</h3>
            <p className="modal-msg">You scanned <b>{pendingSwitch.name || pendingSwitch.sku || 'a new item'}</b>, different from <b>{draft?.name || draft?.sku || 'the current shoe'}</b>. Finish the current shoe and start the new one?</p>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setPendingSwitch(null)}>Keep current</button>
              <button className="btn primary" onClick={confirmSwitch}>End &amp; start new</button>
            </div>
          </div>
        </div>
      )}

      {showConfirm && (
        <div className="modal-overlay">
          <div className="modal confirm" role="dialog" aria-modal="true">
            <h3 className="modal-title">{isRescale ? 'Commit this rescale?' : isInstore ? 'Save this trip?' : (isBoxMode || isMultiBoxNew) ? 'Submit this box?' : 'Commit this batch?'}</h3>
            <div className="confirm-summary">
              {isRescale
                ? (<>
                    <div><b>{rescaledCount}</b> existing VIN{rescaledCount === 1 ? '' : 's'} rescanned{totalItems ? <> · <b>{totalItems}</b> new unit{totalItems === 1 ? '' : 's'}</> : ''}</div>
                    <div className="muted">Rescale · {header.origin === 'other' ? effectiveOrigin : (RESCALE_REASONS.find(([v]) => v === header.origin)?.[1] || effectiveOrigin)} · {header.dateReceived}</div>
                    <p className="muted sm">Rescanned units keep their VIN &amp; history (a “Rescaled” event + your chosen status is added). New stock gets a fresh VIN.</p>
                  </>)
                : isInstore
                ? (<>
                    <div><b>{totalItems}</b> pair{totalItems === 1 ? '' : 's'} ({items.length} shoe{items.length === 1 ? '' : 's'}) · total <b>${totalCost.toFixed(2)}</b></div>
                    {uncostedUnits > 0 && <div className="warn-line">{uncostedUnits} pair{uncostedUnits === 1 ? '' : 's'} with no cost — they’ll wait on the Costs page.</div>}
                    <div className="muted">In-store{header.origin?.trim() ? ` · ${header.origin.trim()}` : ''} · {header.dateReceived}</div>
                    {(autoIssues.length + issues.length) > 0 && <div className="muted">{autoIssues.length + issues.length} issue(s) recorded</div>}
                    {flaggedCount > 0 && <div className="muted">{flaggedCount} unit(s) flagged with a defect</div>}
                    <p className="muted sm">Each pair gets its own VIN and lands in inventory. In-store buys skip the PH team — list them to Alias by hand.</p>
                  </>)
                : (<>
                    <div><b>{totalItems}</b> units ({items.length} shoe{items.length === 1 ? '' : 's'}) · total <b>${totalCost.toFixed(2)}</b></div>
                    {uncostedUnits > 0 && <div className="warn-line">{uncostedUnits} pair{uncostedUnits === 1 ? '' : 's'} with no cost — they’ll wait on the Costs page.</div>}
                    {header.manifestReceived === false && !header.noTracking && <div className="warn-line">Received without a manifest — flagged for audit against {header.tracking?.trim() ? `tracking ${header.tracking.trim()}` : 'its tracking number'}.</div>}
                    <div className="muted">Supplier: {header.supplier || '—'} · Buyer: {header.buyer || '—'}</div>
                    {isMultiBoxNew && activeSlot != null
                      ? <div className="muted">Box {Number(boxSlots[activeSlot]?.boxNumber) || activeSlot + 1} of {boxSlots.length} · Tracking: {boxSlots[activeSlot]?.tracking || '—'}{boxSlots[activeSlot]?.storeName ? ` · Store: ${boxSlots[activeSlot].storeName}` : ''}</div>
                      : <div className="muted">Tracking: {header.tracking || '—'} · {header.dateReceived}</div>}
                    {(autoIssues.length + issues.length) > 0 && <div className="muted">{autoIssues.length + issues.length} issue(s) recorded</div>}
                    {flaggedCount > 0 && <div className="muted">{flaggedCount} unit(s) flagged with a defect</div>}
                    <p className="muted sm">Each unit gets its own VIN. History starts “Scanned by you”.</p>
                  </>)}
            </div>
            {untieAsk && (
              <div className="warn-line store-untie">
                <p>{untieAsk}</p>
                <button type="button" className="btn sm" disabled={committing}
                  onClick={() => { untieOk.current = true; doCommit(); }}>
                  Receive it not tied to a store
                </button>
              </div>
            )}
            {reopenAsk && (
              <div className="warn-line store-untie" data-testid="reopen-ask">
                <p>{reopenAsk}</p>
                <button type="button" className="btn sm primary" disabled={committing || reopening}
                  onClick={() => reopenFinishedBatch({ thenCommit: true })}>
                  {reopening ? 'Reopening…' : 'Reopen the batch and submit this box'}
                </button>
              </div>
            )}
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => { setShowConfirm(false); setUntieAsk(null); setReopenAsk(null); untieOk.current = false; }} disabled={committing || reopening}>No</button>
              <button className="btn primary" onClick={doCommit} disabled={committing || reopening || !!untieAsk || !!reopenAsk}>{committing ? 'Saving…' : 'Yes, commit'}</button>
            </div>
          </div>
        </div>
      )}

      {result && (
        <Modal type="success"
          title={result.finishOnly ? `${result.batchCode} finished`
            : result.boxCommit
              ? (result.autoCompleted ? `Box saved · ${result.batchCode} complete ✓` : `Box saved to ${result.batchCode}`)
              : (result.batchCode ? `Batch ${result.batchCode} saved` : (result.rescaleFailed && !result.rescaledCount ? 'Nothing was rescaled' : 'Rescale saved'))}
          message={[
            result.rescaledCount ? `${result.rescaledCount} existing unit(s) rescanned & updated.` : '',
            result.rescaleFailed ? `${result.rescaleFailed} pair${result.rescaleFailed === 1 ? '' : 's'} could NOT be rescaled — ${result.rescaleFailed === 1 ? 'it is still on the list, with the reason' : 'they are still on the list, each with the reason'}. Read it, then remove the pair with × and put it aside.` : '',
            result.newCount ? `${result.newCount} new item(s) recorded — VINs ${result.vins?.[0]}…${result.vins?.[result.vins.length - 1]}.` : '',
            result.noStickerCount ? `${result.noStickerCount} pre-sell pair${result.noStickerCount === 1 ? '' : 's'} saved with no 1ID — nothing to stick or print for ${result.noStickerCount === 1 ? 'it' : 'them'}.` : '',
            result.boxCommit && !result.autoCompleted
              ? (result.inBatchList ? 'Back to the box list to scan the next box.' : 'Add the next box from the Batches page.') : '',
          ].filter(Boolean).join(' ')}
          onClose={() => {
            if (result.finishOnly) { onBatchDone ? onBatchDone() : onHome?.(); return; }
            if (result.inBatchList) { if (result.autoCompleted) (onBatchDone ? onBatchDone() : onHome?.()); else setResult(null); }
            else if (result.boxCommit) onBatchDone?.();
            else setResult(null);
          }}>
          {/* The PO didn't add up. Say it here — this is the last moment the person who
              received it is guaranteed to be looking, and a shortage needs someone to
              message the supplier today. Either team can pick it up from the report. */}
          {result.reconcile && <ReconcileAlert rc={result.reconcile} onOpen={onOpenReconcile} />}
          {result.online && <OnlineMismatchAlert check={result.online} />}
          {/* The problems just recorded are now cases PH owns — say so, so nobody waits
              for the owner's next visit (inbound-issues.md). */}
          {/* The box IS saved, but a problem reported with it was not recorded (the server says
              which part). Said in words, with what to do - it used to be an error and a dead end. */}
          {result.issuesNotSaved?.length > 0 && (
            <div className="error mt" role="alert" data-testid="issues-not-saved">
              The box and its pairs are saved. But {result.issuesNotSaved.join(' and ')} could NOT be recorded.
              Report the problem again on Inbound Issues so the PH team gets it. Give the batch and the box number
              {result.issuesNotSaved.some((w) => /pair/.test(w)) ? ', and the 1ID of each pair that has a problem.' : '.'}
            </div>
          )}
          {result.inboundIssues?.length > 0 && (
            <div className="inbound-issue-sent" role="status">
              ⚠ {result.inboundIssues.length === 1 ? 'One problem was' : `${result.inboundIssues.length} problems were`} sent to the PH team
              as case{result.inboundIssues.length === 1 ? '' : 's'} {result.inboundIssues.map((id) => `#${id}`).join(', ')}.
              Set the box aside with the case number on it; flagged pairs are held off listing until PH resolves them.
            </div>
          )}
          {result.printItems?.length > 0 && (
            <button className="btn primary" onClick={() => setPrintLabels({ batchCode: result.batchCode, items: result.printItems })}><Icon name="print" /> Print labels</button>
          )}
          {result.finishOnly
            ? <button className="btn ghost" onClick={() => (onBatchDone ? onBatchDone() : onHome?.())}>Done</button>
            : result.inBatchList
              ? (result.autoCompleted
                  ? <button className="btn ghost" onClick={() => (onBatchDone ? onBatchDone() : onHome?.())}>Done</button>
                  : <button className="btn ghost" onClick={() => setResult(null)}>← Box list</button>)
              : result.boxCommit
                ? <button className="btn ghost" onClick={() => onBatchDone?.()}>← Back to Batches</button>
                : <button className="btn ghost" onClick={() => setResult(null)}>Start another</button>}
        </Modal>
      )}

      {printLabels && <LabelSheet batchCode={printLabels.batchCode} items={printLabels.items} onClose={() => setPrintLabels(null)} />}

      {scanTracking && (
        <div className="modal-overlay" onClick={() => { setScanTracking(false); setTrackingSlot(null); }}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Scan tracking barcode{trackingSlot != null ? ` · Box ${trackingSlot + 1}` : ''}</h3>
            <Suspense fallback={<p className="muted">Loading camera…</p>}>
              <CameraScanner mode="tracking"
                onDetected={(code) => {
                  const t = parseTrackingNumber(code);
                  if (trackingSlot != null) {
                    setSlotTracking(trackingSlot, t);
                    if (activeBatch) persistBoxSlots(activeBatch.id, boxSlots.map((x, idx) => (idx === trackingSlot ? { ...x, tracking: t } : x)));
                  } else setH('tracking', t);
                  setScanTracking(false); setTrackingSlot(null);
                  // Drop focus after the scanner closes. Otherwise iOS leaves the
                  // tracking field DOM-focused with the keyboard suppressed (blue ring
                  // + accessory bar, no keys); the next tap on that already-focused
                  // field then won't raise the keyboard. Blurring makes a later tap a
                  // clean gesture that does.
                  setTimeout(() => document.activeElement?.blur?.(), 0);
                }}
                onClose={() => { setScanTracking(false); setTrackingSlot(null); setTimeout(() => document.activeElement?.blur?.(), 0); }}
                zoom={prefs.cameraZoom} onZoomChange={setCameraZoom} />
            </Suspense>
            <div className="modal-actions"><button className="btn ghost" onClick={() => { setScanTracking(false); setTrackingSlot(null); }}>Cancel</button></div>
          </div>
        </div>
      )}

      {issueEditorVin && (
        <div className="modal-overlay" onClick={closeIssueEditor}>
          <div className="modal additem" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3 className="modal-title">Defects · <span className="vin">{issueEditorVin}</span></h3>
              <button type="button" className="btn icon ghost" onClick={closeIssueEditor}>×</button>
            </div>
            {getIssues(issueEditorVin).length === 0 && (
              <p className="muted sm">No defects yet. Add one — pick a type, add a note and photos if useful. If the pair cannot be sold, tick “Not sellable” after adding it.</p>
            )}
            {getIssues(issueEditorVin).map((iss) => (
              <div className="defect-issue" key={iss.key}>
                <div className="defect-issue-head">
                  <select value={iss.type} onChange={(e) => updateUnitIssue(issueEditorVin, iss.key, { type: e.target.value })}>
                    {DEFECT_TYPES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                  </select>
                  <button type="button" className="btn icon ghost remove" title="Remove defect" onClick={() => removeUnitIssue(issueEditorVin, iss.key)}>×</button>
                </div>
                <input className="defect-note" maxLength={500} placeholder="Note (optional) — e.g. crease on left toe"
                  value={iss.note} onChange={(e) => updateUnitIssue(issueEditorVin, iss.key, { note: e.target.value })} />
                <DefectPhotos
                  vin={issueEditorVin}
                  photos={iss.photos}
                  onChange={(photos) => updateUnitIssue(issueEditorVin, iss.key, { photos })}
                  onSignOut={onSignOut} />
              </div>
            ))}
            <button type="button" className="btn add-size" onClick={() => addUnitIssue(issueEditorVin)}>+ Add defect</button>
            {getIssues(issueEditorVin).length > 0 && !canBeUnsellable(issueEditorVin) && (
              <p className="muted sm">“No box” alone goes to the No Box queue. If this pair also cannot be sold, add another defect (for example “Other”) — then you can tick Not sellable.</p>
            )}
            {canBeUnsellable(issueEditorVin) && (
              <label className={`defect-unsellable ${isUnsellable(issueEditorVin) ? 'on' : ''}`}>
                <input type="checkbox" checked={isUnsellable(issueEditorVin)} onChange={(e) => setUnsellable(issueEditorVin, e.target.checked)} />
                <span>
                  <b>Not sellable — do not list this pair</b>
                  <small>Tick this when the pair cannot be sold as it is (damaged, wrong pair, badly stained…). It will not go to the PH team for listing. They still get the problem, so they can claim it from the supplier.</small>
                </span>
              </label>
            )}
            <div className="modal-actions">
              <button type="button" className="btn primary wide" onClick={closeIssueEditor}>Done</button>
            </div>
          </div>
        </div>
      )}

      {clearAsk && (
        <Modal type="warn" title={`Clear size ${clearAsk.size.size}?`}
          message={`${clearAsk.scanned} pair${clearAsk.scanned === 1 ? ' was' : 's were'} scanned onto this row${clearAsk.item?.sku ? ` of ${clearAsk.item.sku}` : ''}. Clearing it puts the count back to 0 — the row then reads as a shortage against the label.`}
          onClose={() => setClearAsk(null)}>
          <button className="btn primary" onClick={() => { setSizeQty(clearAsk.item.key, clearAsk.size.key, 0); setClearAsk(null); }}>Clear the row</button>
          <button className="btn ghost" onClick={() => setClearAsk(null)}>Keep the count</button>
        </Modal>
      )}

      {showPoPicker && (
        <PoPickerModal onPick={applyPo} onClose={() => setShowPoPicker(false)} onSignOut={onSignOut} />
      )}

      {showAddSupplier && (
        <div className="modal-overlay" onClick={() => setShowAddSupplier(false)}>
          <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">Add new supplier</h3>
            <form onSubmit={(e) => { e.preventDefault(); saveNewSupplier(); }}>
              <label>Supplier name
                {/* No autoFocus: on iOS a programmatic focus() sets DOM focus but
                    Safari suppresses the software keyboard, so tapping the (already
                    "focused") field then does nothing. Leaving it unfocused makes the
                    user's tap a clean gesture that reliably raises the keyboard. */}
                <input value={newSupplier} maxLength={80} placeholder="e.g. JD Sports"
                  onChange={(e) => setNewSupplier(e.target.value)} />
              </label>
              <p className="muted sm mt">Added to the list and selected for this batch — saved for next time when you commit.</p>
              <div className="modal-actions">
                <button type="button" className="btn ghost" onClick={() => setShowAddSupplier(false)}>Cancel</button>
                <button type="submit" className="btn primary" disabled={!newSupplier.trim()}>Add supplier</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showAddSite && (
        <div className="modal-overlay" onClick={() => { if (!siteBusy) setShowAddSite(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label={renameSiteKey ? 'Rename location' : 'Add new location'} onClick={(e) => e.stopPropagation()}>
            <h3 className="modal-title">{renameSiteKey ? 'Rename location' : 'Add new location'}</h3>
            <form onSubmit={(e) => { e.preventDefault(); saveNewSite(); }}>
              <label>Location name
                {/* No autoFocus, for the same iOS keyboard reason as the supplier modal above. */}
                <input value={newSite} maxLength={60} placeholder="e.g. Garage" data-testid="new-inbound-site"
                  onChange={(e) => { setNewSite(e.target.value); setSiteError(''); }} />
              </label>
              <p className="muted sm mt">{renameSiteKey
                ? 'Changes the name everywhere: every shipment and pair already filed under this location will show the new name.'
                : 'Saved right away and picked for this shipment. Everyone will see it in this list.'}</p>
              {siteError && <div className="error" role="alert">{siteError}</div>}
              <div className="modal-actions">
                <button type="button" className="btn ghost" disabled={siteBusy} onClick={() => setShowAddSite(false)}>Cancel</button>
                <button type="submit" className="btn primary" disabled={siteBusy || newSite.trim().length < 2}>{siteBusy ? 'Saving…' : renameSiteKey ? 'Save name' : 'Add location'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* THE "?" GUIDE (page-guide.md): what this screen shows now -> one key
          (src/lib/help/receiving.js). A dialog opening closes it; a scan made while it is open
          closes it and is reported - never swallowed, never typed into a field nobody can see.
          Its texts are the ones of THIS job (`mode`): "Every situation" lists every key it is given. */}
      <PageGuide name={isRescale ? 'Rescale Stock' : isInstore ? 'In-Store Buying' : 'Receiving'} help={receivingHelpFor(mode)} tour={receivingTourFor(mode)} fallback={receivingFallback(mode)}
        closeSignal={guideShut + [result, printLabels, showConfirm, showAdd, pendingSwitch, clearAsk, issueEditorVin, mensFor, photoSku, scanTracking, showPoPicker, showAddSupplier, showAddSite, boxSizeFix, boxSkuFix, boxRemove, showPrefs, mCam, issueCam, scanCam, photoCam].filter(Boolean).length}
        onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 1); setFlash({ type: 'dup', text: 'The guide was open, so that scan was not taken. Scan it again.' }); scanFeedback('dup'); } }}
        helpKey={receivingHelpKey({
          tab, step, rescale: isRescale, instore: isInstore, boxMode: isBoxMode, boxTarget: !!boxTarget, multiBox: isMultiBoxNew,
          finished: !!finishedBatch && !noShipment,
          numberTaken: isBoxMode && !boxTarget && boxAtNumber?.status === 'received',
          dupWaiting: !isMultiBoxNew && dupBatch?.waitingBox != null,
          poSuggest: !!poSuggest,
          slotWarning: isMultiBoxNew && boxSlots.some((sl, i) => sl.status !== 'received' && !!slotWarning(i)),
          dupTracking: !isMultiBoxNew && !!dupBatch,
          activeBatch: !!activeBatch, received: receivedSlots, slots: boxSlots.length, po: !!receivingPo,
          heldBox: !!heldBox, wornVin: !!wornVin, mismatch: rescanned.some(needsBoxFix), refused: flash?.type === 'refused',
          rowProblem: rescanned.some((r) => r.error || !effRescaleStatus(r)), rescanned: rescanned.length, items: items.length,
          missed: missedStickers.length, rawOffer: rawOffer && !rawVins,
          codeCheck: items.some(needsCodeCheck), pickStyle: items.some(needsSku),
          notFound: items.some((it) => !it.pending && !String(it.name || '').trim()),
          needsSize: items.some((it) => !it.pending && it.sizes.some((z) => !String(z.size || '').trim())),
          awaiting: !!awaitingSticker, optional: !!optionalSticker,
          sheet: isPoReceive && (isBoxMode || activeSlot != null) && poBoxHasChecklist, boxesOrder: isBoxesPo,
          counted: totalItems, expected: manifestExpected, poNoList: isPoReceive && !poBoxHasChecklist,
          boxHasPairs: !!boxTarget && (boxExisting?.length || 0) > 0, preSell: !!preSellSome, withBox: isRescale || (scanBoxMode && !scanSwap),
          unresolved: unresolvedCount, offLabel: !!((poCheck && !poCheck.totals?.clean) || (onlineCheck && !onlineCheck.totals?.clean)),
          pairsGone: !!pairsGone, claimLeft: claimLeft.length > 0, pairsMissing: !!pairsMissing, boxIssue: !!boxIssueMissing,
        })} />
      {showPrefs && <PreferencesModal prefs={prefs} onCameraZoom={setCameraZoom} onRawVins={(on) => { setRawVins(on); if (on) setItems((arr) => arr.map((it) => ({ ...it, sizes: it.sizes.map((sz) => ({ ...sz, vins: keepRoll(sz.vins) })) }))); }} onSoftKeypad={setSoftKeypad} onClose={() => setShowPrefs(false)} />}
    </div>
  );
}

/* PO Phase 2b: receive one box by its manifest. The expected lines are listed but
   every size starts UNCHECKED — tick each pair as it comes out of the box, so the
   list is the picking guide and whatever stays unticked is the shortage. Adjust the
   "got" count for a partial, add unexpected pairs (overage), then Review → per-shoe
   issues → submit the box. */
function ManifestChecklist({ boxNumber, tracking, kind, items, totalItems, expectedUnits, onAddUnexpected, onSetQty, onAskClear, onRemoveSize, onRemoveItem, onNotHere, onSetField, onSetSize, onMergeSize, unresolved, wholeOrder = false, orderSkus, listedIn = null, rawVins = false, awaiting = null, preSellHeld = () => false, boxesOrder = false, onCountAsDeclared, lineChecks, onSetBox }) {
  // Progress is AGAINST the label: an undeclared pair doesn't make a 3-of-4 box a
  // 4-of-4 one, and a third pair of a size that declared two counts as two.
  const onLabel = items.reduce((n, it) => (!it.expected || it.pending ? n : n + it.sizes.reduce((a, r) => {
    const e = r.expectedQty == null ? null : Math.max(0, Number(r.expectedQty) || 0);
    const g = Math.max(0, Number(r.qty) || 0);
    return a + (e == null ? 0 : Math.min(g, e));
  }, 0)), 0);
  const done = expectedUnits > 0 && onLabel >= expectedUnits;
  // An empty-box shipment counts BOXES, and a row is a size plus the carton it ships in.
  const unit = (n) => (boxesOrder ? `${n} ${n === 1 ? 'box' : 'boxes'}` : `${n}`);
  // On a whole-order PO there is no per-label expectation to count against, so "0 of 0
  // checked" is noise; what matters is the running count of what came out of this box.
  const onOrder = (sku) => !!orderSkus?.has(String(sku || '').toUpperCase().replace(/[\s-]/g, ''));
  // The other boxes of this order that list this shoe (T-1286) — empty for a shoe that
  // is on this label, or on no label at all.
  const elsewhere = (it) => (it.expected || it.pending || !listedIn ? [] : listedIn(it.sku));
  // A reship isn't one of the supplier's numbered boxes — every other screen calls it
  // the replacement shipment, and "Box 4" here would read as a fourth original label.
  const title = kind === 'replacement' ? 'Replacement shipment' : `Box ${boxNumber}`;
  // Taken off the sheet with × ("Not in this box"): hidden only while nothing is counted on it.
  const gone = (s) => !!s.notHere && !(Number(s.qty) > 0);
  const goneRows = items.flatMap((it) => (it.expected && !it.pending ? it.sizes.filter(gone).map((s) => ({ it, s })) : []));
  const gonePairs = goneRows.reduce((n, x) => n + (Number(x.s.expectedQty) || 0), 0);
  const canMark = !!onNotHere && !wholeOrder;
  return (
    <div className="card po-manifest">
      <div className="step-head">
        <h3 className="rows-title">
          {title} · {wholeOrder ? 'contents' : 'manifest'}{' '}
          <span className={`po-manifest-progress ${done ? 'done' : ''}`}>
            {wholeOrder ? `${unit(totalItems)} counted` : `${onLabel} of ${expectedUnits} ${boxesOrder ? 'boxes ' : ''}checked`}
          </span>
        </h3>
        <button className="btn sm" onClick={onAddUnexpected}>+ Add {wholeOrder ? 'item' : 'unexpected'}</button>
      </div>
      {/* Nobody opens a carton of two hundred identical boxes and ticks them one at a
          time. The counted column still starts BLANK — a prefilled count is a count
          nobody took — but a clean shipment is one tap away. */}
      {boxesOrder && !wholeOrder && items.length > 0 && totalItems === 0 && (
        <button type="button" className="btn sm po-manifest-alldeclared" onClick={onCountAsDeclared}>
          Everything arrived as declared
        </button>
      )}
      {tracking ? <div className="muted sm po-manifest-track"><Icon name="tag" /> {tracking}</div> : null}
      {wholeOrder && (
        <p className="muted sm po-manifest-whole">
          This order was manifested as <b>one whole-order list</b>, not box by box — so there's nothing
          to tick off per label. Scan everything you pull out of this box; it's checked against the
          supplier's list for the order as a whole once every box is in.
        </p>
      )}
      {items.length === 0 ? (
        <p className="muted">{wholeOrder
          ? 'Nothing counted in this box yet — tap “Add item” for each pair you pull out.'
          : 'This label had no expected items. Use “Add unexpected” for anything found in the box.'}</p>
      ) : (
        <div className="po-manifest-list">
          {items.filter((it) => !(it.expected && !it.pending && it.sizes.length > 0 && it.sizes.every(gone) && !unresolved?.(it))).map((it) => (
            <div className={`po-manifest-item ${it.expected || (wholeOrder && onOrder(it.sku)) || elsewhere(it).length ? '' : 'overage'} ${unresolved?.(it) ? 'needs-fix' : ''}`} key={it.key}>
              <div className="po-manifest-head">
                {/* A scan the catalogue is still resolving, or couldn't: the line stays,
                    typed in by hand, the same as the rapid-scan cart — a scan is never
                    dropped because the lookup was slow. */}
                {it.pending ? (
                  <span className="po-manifest-name pendingline">Scanning <span className="vin">{it.code}</span>…</span>
                ) : !it.expected && !String(it.name || '').trim() ? (
                  <span className="cart-fields po-manifest-fields">
                    <input className="cart-name" placeholder="Product name" value={it.name || ''} onChange={(e) => onSetField?.(it.key, { name: e.target.value })} />
                    <input placeholder="SKU" value={it.sku || ''} onChange={(e) => onSetField?.(it.key, { sku: e.target.value })} />
                    {it.failed && <span className="recv-item-failed">Nothing found for <b>{it.code}</b> — type the shoe in, or remove the line.</span>}
                  </span>
                ) : (
                  <span className="po-manifest-name">{it.name} <span className="muted">— {it.sku || '—'}</span></span>
                )}
                {it.pending || it.expected ? null
                  : wholeOrder && onOrder(it.sku)
                    ? <span className="po-chip ok">On the order list</span>
                  : elsewhere(it).length
                    ? <span className="po-chip ok" title="The supplier listed this shoe for a different box of the same order — it is not an extra. Keep scanning; the order is checked on its totals.">On the order · listed for box {elsewhere(it).join(', ')}</span>
                    : <span className="po-chip receiving">Overage · not on PO</span>}
                {!it.expected && <button type="button" className="btn icon ghost remove" title="Remove" onClick={() => onRemoveItem(it.key)}>×</button>}
                {it.expected && !it.pending && canMark && it.sizes.some((s) => Number(s.expectedQty) > 0 && !(Number(s.qty) > 0) && !s.notHere) && (
                  <button type="button" className="btn icon ghost remove" data-not-here-shoe title="This shoe is not in this box — take it off the sheet (it still counts as short)" aria-label={`${it.sku || it.name} is not in this box`} onClick={() => onNotHere(it.key, null, true)}>×</button>
                )}
              </div>
              {/* BOX per shoe, on the sheet itself (no-box.md "Box swap"): in raw-sticker mode a
                  pair with no sticker blocks the box from closing, so a pair being set aside
                  for its box has to be said HERE — it gets its sticker at the swap instead. */}
              {!boxesOrder && !it.pending && onSetBox && (
                <div className="seg sm po-manifest-box" role="group" aria-label={`Box status for ${it.sku || it.name}`}>
                  <button type="button" className={`seg-btn ${it.withBox !== false ? 'on yes' : ''}`} onClick={() => onSetBox(it.key, true)}><Icon name="box" /> Box</button>
                  <button type="button" className={`seg-btn ${it.withBox === false && !it.boxSwap ? 'on no' : ''}`} onClick={() => onSetBox(it.key, false)}><Icon name="nobox" /> No box</button>
                  <button type="button" className={`seg-btn ${it.withBox === false && it.boxSwap ? 'on swap' : ''}`} title="No box yet — set aside for its box; no sticker today, not sent to the PH team" onClick={() => onSetBox(it.key, false, true)}><Icon name="nobox" /> Box swap</button>
                </div>
              )}
              {/* The two questions a scan can leave on a line (which of several codes;
                  is Alias right about this box). They block the commit, so they must be
                  answerable HERE — the PO sheet showed neither, a dead end. */}
              {lineChecks?.(it)}
              {[...it.sizes].filter((s) => !(it.expected && gone(s))).sort((a, b) => compareSizes(a.size, b.size)).map((s) => {
                const got = Number(s.qty) || 0;
                const exp = s.expectedQty;
                // An untouched row isn't a shortage yet, it's just not pulled — the red
                // "short" flag is reserved for a partial (some pulled, but fewer than
                // expected), or it would scream on every row the moment the box opens.
                const pending = exp != null && exp > 0 && got === 0;
                const short = exp != null && got > 0 && got < exp;
                const over = exp != null && got > exp;
                // Raw 1ID mode: a ticked pair with no sticker scanned onto it can't be
                // saved (needsSticker → isUnresolved), so the row that's holding the box
                // up says so itself — and the ONE row the next scan will land on is
                // marked, because the person is holding that sticker over a shoe.
                // A box-swap pair gets its sticker at the swap, not now.
                // A pre-sell pair takes none either — unless it wasn't pre-sold, and then
                // the 1ID scanned right after it is what says so (pre-sell.md).
                const held = rawVins && preSellHeld(it);
                const stickered = rawVins && !it.boxSwap && !held;
                const ids = rawVins && !it.boxSwap ? (s.vins || []).filter((v) => isRollVin(v)).length : 0;
                const needsId = stickered && got > ids;
                const isNext = (stickered || held) && awaiting?.size?.key === s.key;
                // The tick means THIS ROW IS DONE, not "something landed on it". It used
                // to be `got > 0`, so scanning one of an expected two showed a ticked row
                // that was still short — the row's own "short 1" flag contradicting its
                // own checkbox. Part-counted is its own state (indeterminate), which is
                // the honest answer while a box is half unpacked.
                const full = exp != null ? got >= exp : got > 0;
                const part = got > 0 && !full;
                const scanned = Number(s.scanned) || 0;
                const byHand = Math.max(0, got - scanned);
                return (
                  <div className={`po-manifest-size ${got > 0 ? 'on' : 'off'} ${part ? 'part' : ''} ${needsId || (s.needsSize && !String(s.size || '').trim()) ? 'needs-fix' : ''} ${isNext ? 'awaiting' : ''}`} key={s.key}>
                    <label className="po-check">
                      <input type="checkbox" checked={full}
                        ref={(el) => { if (el) el.indeterminate = part; }}
                        onChange={(e) => (e.target.checked
                          ? onSetQty(it.key, s.key, exp ?? 1)
                          // Clearing a row throws away pairs somebody physically scanned,
                          // and the tick sits a thumb's width from the stepper.
                          : (scanned > 0 ? onAskClear?.(it, s, scanned) : onSetQty(it.key, s.key, 0)))} />
                      <span className="po-size-lbl">
                        {/* On the `needsSize` flag, never the live value — keyed on the
                            value it would unmount on the first keystroke. */}
                        size {s.needsSize
                          ? <input className="qty po-size-input" placeholder="?" value={s.size || ''}
                              onChange={(e) => onSetSize?.(it.key, s.key, e.target.value)} onBlur={() => onMergeSize?.(it.key, s.key)} />
                          : s.size}
                        {/* The carton is what tells two rows of one size apart, so it is
                            part of the row's identity, not a footnote. */}
                        {s.dimensions ? <span className="po-size-dims"> · {s.dimensions}</span> : null}
                        {exp != null ? <span className="muted"> · exp {exp}</span> : null}
                      </span>
                    </label>
                    <div className="qty-stepper">
                      <button type="button" className="btn icon ghost step" onClick={() => onSetQty(it.key, s.key, got - 1)}>−</button>
                      <input className="qty" type="number" inputMode="numeric" min="0" value={got} onChange={(e) => onSetQty(it.key, s.key, e.target.value)} />
                      <button type="button" className="btn icon ghost step" onClick={() => onSetQty(it.key, s.key, got + 1)}>+</button>
                    </div>
                    {stickered && got > 0 && (
                      <span className={`po-flag id ${needsId ? 'need' : 'ok'}`}>1ID {ids}/{got}</span>
                    )}
                    {held && got > 0 && <span className="po-flag swap" title="Pre-sell pairs need no 1ID. If this shoe was NOT pre-sold, untick Pre-sell on it and scan the 1IDs.">{ids > 0 ? `pre-sell · 1ID ${ids}/${got}` : 'pre-sell · no 1ID'}</span>}
                    {it.boxSwap && got > 0 && <span className="po-flag swap" title="Set aside for its box — the VIN sticker goes on at the box swap">box swap · sticker later</span>}
                    {/* A scan is a pair that was in a hand; a tick is a claim about all
                        of them at once. They wrote the same number and looked identical,
                        which is the one thing a verification sheet cannot afford. */}
                    {scanned > 0 && <span className="po-flag scanned" title="Counted by scanning">{scanned} scanned</span>}
                    {byHand > 0 && <span className="po-flag byhand" title="Counted by hand — no barcode was read for these">{scanned > 0 ? `+${byHand}` : byHand} by hand</span>}
                    {pending && <span className="po-flag pending">to pull {exp}</span>}
                    {short && <span className="po-flag short">short {exp - got}</span>}
                    {over && <span className="po-flag over">+{got - exp}</span>}
                    {exp == null && got > 0 && (it.expected && !boxesOrder
                      ? <span className="po-flag" title="This shoe is on the label in another size. If the label’s count for the shoe is met, it is a size difference, not an extra.">size not on the label</span>
                      : <span className="po-flag over">extra</span>)}
                    {!it.expected && <button type="button" className="btn icon ghost remove" title="Remove size" onClick={() => onRemoveSize(it.key, s.key)}>×</button>}
                    {it.expected && canMark && exp > 0 && got === 0 && (
                      <button type="button" className="btn icon ghost remove" data-not-here title="This pair is not in this box — take it off the sheet (it still counts as short)" aria-label={`${it.sku || it.name} size ${s.size} is not in this box`} onClick={() => onNotHere(it.key, s.key, true)}>×</button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {goneRows.length > 0 && (
        <details className="po-not-here" data-not-here-list>
          <summary><b>Not in this box</b> · {goneRows.length} line{goneRows.length === 1 ? '' : 's'}, {unit(gonePairs)} {boxesOrder ? '' : `pair${gonePairs === 1 ? '' : 's'} `}taken off the sheet <span className="muted sm">— still counted as short against the label</span></summary>
          {goneRows.map(({ it, s }) => (
            <div className="po-not-here-row" key={s.key}>
              <span>{it.name} <span className="muted">— {it.sku || '—'}</span> · size {s.size}{s.dimensions ? ` · ${s.dimensions}` : ''} <span className="muted">· exp {s.expectedQty}</span></span>
              <button type="button" className="btn sm" data-put-back onClick={() => onNotHere(it.key, s.key, false)}>Put back</button>
            </div>
          ))}
          {goneRows.length > 1 && <button type="button" className="btn sm ghost" data-put-all-back onClick={() => onNotHere(null, null, false)}>Put all back</button>}
        </details>
      )}
      {/* An empty-box shipment counts cartons, and nothing in it is a pair or gets a
          defect flag — the shoe-shaped version of this line read as if it belonged to a
          different screen. */}
      <p className="muted sm">{boxesOrder
        ? 'Check each row off as you count it out of the carton. Anything left unchecked is recorded as a shortage; use the stepper for a partial, and “Add unexpected” for boxes that aren’t on the PO.'
        : 'Scan each pair as you pull it from the box, in any order — its row counts up by itself. Anything still at 0 is recorded as a shortage; a pair that isn’t on the label is added as unexpected. Tick or step a row by hand if a barcode won’t read. Flag defects per shoe on the next screen.'}
        {rawVins ? (items.some((it) => preSellHeld(it))
          ? ' Pre-sell pairs need no 1ID. A shoe that was NOT pre-sold: untick Pre-sell on it (on Review), then scan a 1ID onto each of its pairs. A shoe marked Box swap gets its sticker later, at the box swap.'
          : ' Every ticked pair also needs a 1ID sticker scanned onto it — that sticker is the pair’s number, so no label gets printed for it. A shoe marked Box swap gets its sticker later, at the box swap.') : ''}</p>
    </div>
  );
}

// Expected vs received for one label, worst first. `manifestSummary` does the
// arithmetic; this only says it. Every row is a SKU + size, the five totals are the
// five questions the warehouse asked (expected · received · missing · extra · off-by).
const SUMMARY_STATE = {
  missing:    { label: 'Missing',    cls: 'short' },
  short:      { label: 'Short',      cls: 'short' },
  over:       { label: 'Extra',      cls: 'over' },
  unexpected: { label: 'Not on PO',  cls: 'over' },
  ok:         { label: 'OK',         cls: 'ok' },
  // The label's shoe in another size, count intact (T-1286) — recorded, not a problem.
  size:       { label: 'Size differs', cls: '' },
};
// Also the box against an ONLINE order (`title`, `against`, `notOn` name it; `showHow`
// off — a plain receive doesn't record scanned vs ticked per size).
function ManifestSummary({ summary, boxNumber, boxesOrder = false, title = null, against = 'the label', notOn = 'Not on PO', notOnStat = 'not on PO', showHow = true, parcels = 0 }) {
  const { rows, totals } = summary;
  // One parcel of an online order that comes in several: the rest of the order is in the
  // other parcels, so nothing here is "expected" of this one and nothing is "missing".
  const several = parcels > 1;
  const unit = boxesOrder ? 'boxes' : 'pairs';
  const off = rows.filter((r) => r.state !== 'ok' && r.state !== 'size');
  const sized = rows.filter((r) => r.sizeSwap > 0);
  const sizeNote = totals.sizeDiff > 0 && (
    <p className="po-summary-size sm">
      <b>{totals.sizeDiff} pair{totals.sizeDiff === 1 ? '' : 's'} came in a different size than the label listed</b> — the same shoe, so not missing and not extra:
      {' '}{sized.filter((r) => (r.expected || 0) > r.received).map((r) => `${r.sku || '?'} listed size ${r.size}, came as ${r.otherSizes.join(' / ')}`).join('; ')}.
      {' '}Scan each pair in the size on its box.
    </p>
  );
  // Named even when the row itself is fine: "expected 3, received 3" with none of them
  // scanned is exactly the row worth a second look.
  const byHandRows = rows.filter((r) => r.byHand > 0);
  return (
    <div className={`card po-summary ${totals.clean ? 'clean' : ''}`}>
      <div className="step-head">
        <h3 className="rows-title">{title || `Box ${boxNumber} against its label`}</h3>
        <span className={`po-manifest-progress ${totals.clean ? 'done' : ''}`}>
          {several ? `${totals.received} of the order’s ${totals.expected} pairs are in this parcel` : `${totals.received} of ${totals.expected} expected ${unit} received`}
        </span>
      </div>
      <div className="po-summary-totals">
        <span className="po-summary-stat"><b>{totals.expected}</b> {several ? `on the whole order (${parcels} parcels)` : 'expected'}</span>
        <span className="po-summary-stat"><b>{totals.received}</b> {several ? 'in this parcel' : 'received'}</span>
        {several
          ? <span className="po-summary-stat"><b>{totals.elsewhere || 0}</b> in the other parcels</span>
          : <span className={`po-summary-stat ${totals.missing ? 'bad' : ''}`}><b>{totals.missing}</b> missing</span>}
        <span className={`po-summary-stat ${totals.extra ? 'warn' : ''}`}><b>{totals.extra}</b> extra / {notOnStat}</span>
      </div>
      {/* HOW the box was counted, not just what came out of it. A scanned pair was in
          somebody's hand; a ticked row is a claim about all of it at once. The whole
          point of checking a carton against its label is to verify it, so the part that
          was taken on trust has to survive to the person reading this. */}
      {showHow && (totals.scanned > 0 || totals.byHand > 0) && (
        <p className="po-summary-how muted sm">
          <b>{totals.scanned}</b> scanned{totals.byHand > 0 ? <> · <b>{totals.byHand}</b> counted by hand</> : ' — every pair was read off a barcode'}
          {byHandRows.length > 0 && (
            <>: {byHandRows.map((r) => `${r.sku || '?'} size ${r.size}${r.byHand > 1 ? ` ×${r.byHand}` : ''}`).join(', ')}</>
          )}
        </p>
      )}
      {several && (
        <p className="sm" data-oo-several>
          This order comes in {parcels} parcels. A parcel holds only some of the order’s pairs, so go by the packing slip that is in this parcel.
          {' '}The {totals.elsewhere || 0} pair{totals.elsewhere === 1 ? '' : 's'} that {totals.elsewhere === 1 ? 'is' : 'are'} not in this parcel {totals.elsewhere === 1 ? 'is' : 'are'} not missing: {totals.elsewhere === 1 ? 'it comes' : 'they come'} in the other parcels.
        </p>
      )}
      {totals.clean ? (
        <>
          <p className="muted sm">{several ? 'Every pair in this parcel is on the order. Save this parcel, and receive each of the other parcels on its own, under its own tracking number.' : totals.sizeDiff > 0 ? `Every pair ${against} declared came out of the box — some in a different size.` : `Everything ${against} declared came out of the box, and nothing else did.`}</p>
          {sizeNote}
        </>
      ) : (
        <>
          {sizeNote}
          <p className="muted sm">{off.length} row{off.length === 1 ? '' : 's'} differ{off.length === 1 ? 's' : ''} from {against}. {against === 'the label'
            ? 'A missing pair is recorded as short; an undeclared one as an overage — the reconciliation carries both.'
            : several
              ? 'A pair in this parcel is not on this online order. Check which carton it came out of: a pair from another carton belongs to that carton’s own receive, under that carton’s tracking number. If it really came out of this parcel, it is recorded on the batch as an issue for the PH team.'
              : 'It is recorded on the batch as an issue — check the box again, then count it in on Online Orders so a missing pair becomes a refund to chase.'}</p>
          <div className="po-summary-rows">
            {off.map((r) => (
              <div className={`po-summary-row ${r.state}`} key={r.key}>
                <div className="po-summary-row-head">
                  <span className="po-summary-sku"><b>{r.sku || '—'}</b> · size {r.size}{r.dimensions ? <span className="muted"> · {r.dimensions}</span> : null}</span>
                  <span className={`po-flag ${SUMMARY_STATE[r.state].cls}`}>{r.state === 'unexpected' ? notOn : SUMMARY_STATE[r.state].label}</span>
                </div>
                <div className="po-summary-row-nums muted sm">
                  {r.name ? <span className="po-summary-name">{r.name}</span> : null}
                  <span>expected <b>{r.expected ?? '—'}</b></span>
                  <span>received <b>{r.received}</b></span>
                  <span className={r.delta < 0 ? 'neg' : 'pos'}>off by <b>{r.delta > 0 ? `+${r.delta}` : r.delta}</b></span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* PO Phase 2: pick an open purchase order to receive against — browse the open
   (shipped/receiving) list or scan a label / type a PO code to pull one up. */
function PoPickerModal({ onPick, onClose, onSignOut }) {
  const [pos, setPos] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.poOpen()
      .then((r) => setPos(r.pos || []))
      .catch((e) => { if (e.unauthorized) return onSignOut(); setError(e.message); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const load = async (fn) => {
    setBusy(true); setError('');
    try { const r = await fn(); onPick({ po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [] }); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal po-picker" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="po-card-top">
          <h3 className="modal-title">Receive against a purchase order</h3>
          <button className="btn ghost sm" onClick={onClose}>Close</button>
        </div>
        <form className="searchrow" onSubmit={(e) => { e.preventDefault(); if (q.trim()) load(() => api.poLookup(q.trim())); }}>
          <input value={q} autoCapitalize="characters" autoCorrect="off" placeholder="Scan a label or type a PO code"
            onChange={(e) => setQ(e.target.value)} />
          <button type="submit" className="btn" disabled={busy || !q.trim()}>{busy ? '…' : 'Find'}</button>
        </form>
        {error && <div className="po-err">{error}</div>}
        <div className="muted sm po-picker-label">Open shipments</div>
        {pos == null ? <p className="muted">Loading…</p>
          : pos.length === 0 ? <div className="muted sm">No shipped purchase orders are waiting to be received.</div>
          : (
            <div className="po-list">
              {pos.map((p) => (
                <button key={p.id} className="po-card" disabled={busy} onClick={() => load(() => api.poGet(p.id))}>
                  <div className="po-card-top">
                    <span className="po-code">{p.po_code}</span>
                    <span className={`po-chip ${p.status === 'receiving' ? 'receiving' : 'shipped'}`}>{p.status === 'receiving' ? 'Receiving' : 'Shipped'}</span>
                    <PoKindChip po={p} />
                  </div>
                  <div className="po-card-meta">
                    <span>{p.supplier_name}</span>
                    {p.tag_code && <span>{p.tag_code}</span>}
                    <span>{p.box_count} label{p.box_count === 1 ? '' : 's'}</span>
                    {/* "declared", not "units": this is the supplier's manifest count, and
                        the PO list says it the same way. */}
                    <span>{p.unit_count} declared</span>
                  </div>
                </button>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}

/* Recent batches list (read-only, expand to see items/issues). */
function BatchList({ kind, onOpenItem, onSignOut }) {
  const [batches, setBatches] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null); // batch id -> details
  const [detail, setDetail] = useState(null);
  const [labels, setLabels] = useState(null); // { batchCode, items }
  // Paged (2026-08-27) because the endpoint pages now. Without a pager this list would
  // just stop at the first 25 with nothing saying so, which is worse than the old
  // untruncated-but-capped-at-100 list it replaced. Page state is local, not in the URL:
  // this list is a panel inside the receiving wizard, not a page you link someone to.
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({ total: 0, pageSize: 25 });

  useEffect(() => {
    api.batchList({ kind, page })
      .then((r) => { setBatches(r.batches); setMeta({ total: r.total || 0, pageSize: r.pageSize || 25 }); })
      .catch((err) => { if (err.unauthorized) return onSignOut(); setError(err.message); });
  }, [kind, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); }, [kind]);   // a different kind is a different list
  // LIVE (docs/context/live-updates.md) — the other benches' commits appear here as they
  // land. Only this server-backed list: the wizard's scanned cart is this person's draft
  // and is never re-read. The expanded batch keeps its detail; labels hold it still.
  useLive(['batches', 'batch_boxes', 'items', 'shipment_issues'], async () => {
    const r = await api.batchList({ kind, page });
    setBatches((cur) => (JSON.stringify(cur) === JSON.stringify(r.batches) ? cur : r.batches));
    setMeta((cur) => (cur.total === (r.total || 0) && cur.pageSize === (r.pageSize || 25) ? cur : { total: r.total || 0, pageSize: r.pageSize || 25 }));
  }, { mount: false, paused: !!labels });

  async function toggle(id) {
    if (open === id) { setOpen(null); setDetail(null); return; }
    setOpen(id); setDetail(null);
    try { setDetail(await api.batchGet(id)); }
    catch (err) { if (err.unauthorized) return onSignOut(); setError(err.message); }
  }

  if (error) return <div className="error mt">{error}</div>;
  if (!batches) return <p className="muted">Loading…</p>;
  if (!batches.length) return (
    <div className="card">
      {page > 1
        ? <p className="muted">Nothing on page {page}. <button className="btn ghost sm" onClick={() => setPage(1)}>Back to the first page</button></p>
        : <p className="muted">No batches yet.</p>}
    </div>
  );

  return (
    <>
      <div className="card">
        <div className="batch-list">
          {batches.map((b) => {
            const isOpen = open === b.id;
            return (
              <div className={`batch-item ${isOpen ? 'open' : ''}`} key={b.id}>
                <button className="batch-head" onClick={() => toggle(b.id)}>
                  <span className="batch-caret">{isOpen ? '▾' : '▸'}</span>
                  <div className="batch-head-main">
                    <div className="batch-head-top">
                      <span className="batch-code">{b.batch_code}</span>
                      <span className="batch-date muted sm">{b.date_received ? String(b.date_received).slice(0, 10) : (b.created_at ? estDate(b.created_at) : '')}</span>
                    </div>
                    <div className="batch-head-sub">
                      <span>{b.supplier_name || '—'}</span>
                      <span className="batch-pill">{b.item_count} item{b.item_count === 1 ? '' : 's'}</span>
                      <span className="batch-pill">${Number(b.total_cost).toFixed(2)}</span>
                      {b.issue_count > 0 && <span className="batch-pill warn">{b.issue_count} ⚠</span>}
                      {/* Right where the shipment was just committed — the fastest place
                          to catch a shipment ticked pre-sell that shouldn't have been. */}
                      <PreSellChip on={b.pre_sell} />
                    </div>
                  </div>
                </button>
                {isOpen && (
                  <div className="batch-detail">
                    {!detail ? <p className="muted">Loading…</p> : (
                      <>
                        <div className="batch-detail-actions">
                          <button className="btn sm primary" onClick={() => setLabels({ batchCode: detail.batch.batch_code, items: detail.items })}><Icon name="print" /> Print labels</button>
                        </div>
                        {detail.items.map((it) => (
                          <div className="batch-detail-row" key={it.id}>
                            <button className="vin vin-link" onClick={() => onOpenItem?.(it.vin)} title="View full shoe detail">{it.vin}</button>
                            <span className="batch-row-name">{it.name}</span>
                            {/* Blank is "not known", not $0.00 — the Costs page exists to fill it in. */}
                            <span className="muted sm">{it.sku || '—'} · size {it.size || '—'} · {it.cost != null ? `$${Number(it.cost).toFixed(2)}` : 'no cost'}</span>
                          </div>
                        ))}
                        {detail.issues.map((is) => (
                          <div className="batch-detail-row issue" key={is.id}>{is.type === 'note' ? '📝' : '⚠'} {issueTypeLabel(is.type)}{is.description ? `: ${is.description}` : ''}{(is.type === 'shortfall' || is.type === 'online_order') && is.expected_count != null ? ` (${is.received_count}/${is.expected_count})` : ''}</div>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <Pager page={page} pageSize={meta.pageSize} total={meta.total} onPage={setPage} />
      </div>
      {labels && <LabelSheet batchCode={labels.batchCode} items={labels.items} onClose={() => setLabels(null)} />}
    </>
  );
}

// "This parcel is an online order" — on Step 1 and above the scanned pairs. What it
// should hold (the lines still coming), and that each pair's cost comes from the order.
// Counting it in stays on the Online Orders page: that is where a shortage becomes a
// refund to chase.
function OnlineOrderBanner({ order }) {
  const coming = (order.lines || []).filter((l) => !l.cancelled_at);
  const pairs = coming.reduce((n, l) => n + Number(l.qty || 0), 0);
  const parcels = splitTracking(order.tracking_number).length;
  const list = coming.map((l) => `${l.sku} US ${l.size}${l.qty > 1 ? ` ×${l.qty}` : ''}`).join(' · ') || '—';
  return (
    <div className="oo-recv-banner" role="status">
      <b>Online order {onlineOrderCode(order.id)}</b> · {order.store}{order.order_number ? ` #${order.order_number}` : ''}
      {order.received_at ? <span className="oo-recv-done"> · already counted in</span> : null}
      {parcels > 1 ? (
        <div className="muted sm">
          <b>This parcel is one of {parcels} for this order.</b> The whole order is {pairs} pair{pairs === 1 ? '' : 's'} ({list}), spread over all {parcels} parcels, so this parcel holds only some of them.
          {' '}Go by the packing slip that is in this parcel. Scan only the pairs that came out of this parcel, then save it.
          {' '}Receive each of the other parcels on its own, under the tracking number on its own label.
          {' '}Each pair’s cost comes from the order (after coupon, tax, shipping, gift card and cashback).
          {!order.received_at && ` Do not count the order in on Online Orders until all ${parcels} parcels are here.`}
        </div>
      ) : (
        <div className="muted sm">
          Should hold {pairs} pair{pairs === 1 ? '' : 's'}: {list}.
          {' '}Each pair’s cost comes from the order (after coupon, tax, shipping, gift card and cashback).
          {!order.received_at && ' Count it in on Online Orders once the box is checked.'}
        </div>
      )}
    </div>
  );
}

