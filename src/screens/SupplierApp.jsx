// Supplier-facing scan-out app (Phase 1). A supplier account signs in — ideally
// on supplier.stickballman12.com — sees the pending "batches" (POs) the PH team
// opened for them, opens one, scans items under each shipping label, and ships
// each label. The batch closes (PO → 'shipped') once every label is shipped.
// Reuses the shared product search (UPC/SKU) and camera scanner; writes only the
// PO tables via /api/po/* (never the receiving path). See docs/context/purchase-orders.md.
//
// **Two things now, so there's a home in front of them** (2026-08-26): the shipments
// they pack for us, and the **Payout Calculator** — they're the person standing in a
// shop deciding whether a pair is worth buying, which is exactly what that screen
// answers. The calculator shows them their OWN cost stack and no one else's
// (`api/payout/presets.js` scopes on `supplier_user_id`), and they can't edit it.
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { TopBar, TrackingTimeline } from '../components/common.jsx';
import { NavIcon } from '../components/NavIcons.jsx';
import { PayoutCalculator } from './PayoutCalculator.jsx';
import { BuyCarts } from './BuyCarts.jsx';
import { BuyLog } from './BuyLog.jsx';
import { PresellListings } from './PresellListings.jsx';
import { Sop } from './Sop.jsx';
import { carrierName } from '../lib/carriers.js';
import { readParam, writeParam } from '../lib/urlstate.js';
import { subStatusLabel, subStatusTone } from '../lib/trackstatus.js';
import { Icon } from '../components/NavIcons.jsx';
import { PoScanModal, PoLineRow, PoLineHeader, PoOrderLineRows, PoBulkRemove } from '../components/PoScanModal.jsx';
import { ManifestPrint } from '../components/ManifestPrint.jsx';
import { PoLabelsFile, PoLabelDownload } from '../components/PoLabelsFile.jsx';
import { PoDropoffReceipts, PoDropoffChip } from '../components/PoDropoffReceipts.jsx';
import { PoKindChip } from '../components/PoKindChip.jsx';
import { PoBulkDimensions } from '../components/PoBulkDimensions.jsx';
import { StoreOrderPanel } from '../components/StoreOrderPanel.jsx';
import { isBoxesOrder, hasLeftSupplier, isSupplierRaised, declaresPerBox, hasOrderedList } from '../lib/postatus.js';
import { hasPriv } from '../lib/constants.js';
import { RestockGallery } from './RestockGallery.jsx';
import { useLive, afterTyping } from '../hooks.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { SUPPLIER_HOME_HELP, supplierHomeHelpKey, supplierHomeTour,
  SUPPLIER_LIST_HELP, supplierListHelpKey, supplierListTour,
  SUPPLIER_ORDER_HELP, supplierOrderHelpKey, supplierOrderTour } from '../lib/help/supplierPortal.js';

const PO_STATUS = {
  draft:      { label: 'Filling',     cls: 'draft' },
  shipped:    { label: 'Shipped',     cls: 'shipped' },
  receiving:  { label: 'Receiving',   cls: 'receiving' },
  reconciled: { label: 'Reconciled',  cls: 'ok' },
  closed:     { label: 'Closed',      cls: 'muted' },
};

// Same correction as the staff overview: `purchase_orders.status` describes the ORDER, and
// it lags what the supplier can see with their own eyes. An order whose labels have all
// gone read "Filling", as if they were still packing. Counts come from the list row
// (`shipped_count`/`box_count`) or, on the detail, from the labels themselves.
function poChipOf(po, boxes) {
  if (po.status === 'reconciled' || po.status === 'closed') return PO_STATUS[po.status];
  // They've asked us for labels. Their own screen has to say so too — "Filling" reads as
  // if the ball were still theirs, which is the opposite of the truth.
  if (po.labels_requested_at && po.status === 'draft') return { label: 'Labels requested', cls: 'warn' };
  const own = (boxes || []).filter((b) => b.kind !== 'replacement');
  const total = own.length || Number(po.box_count) || 0;
  // `hasLeftSupplier` is the shared definition (src/lib/postatus.js) — this screen had it
  // right by hand while the staff list counted `pre_transit` as shipped, so the supplier
  // and the team were reading different answers off the same order.
  const gone = own.length ? own.filter(hasLeftSupplier).length : Number(po.shipped_count) || 0;
  // Once the warehouse has started on it, "On its way to us" is no longer true.
  if (total > 0 && gone === total && po.status === 'receiving') return PO_STATUS.receiving;
  if (total > 0 && gone === total && po.status !== 'draft') return { label: 'On its way to us', cls: 'shipped' };
  if (total > 0 && gone === total) return PO_STATUS.shipped;
  if (gone > 0) return { label: `${gone} of ${total} shipped`, cls: 'shipped' };
  return PO_STATUS[po.status] || { label: po.status, cls: 'muted' };
}

function PoStatusChip({ po, boxes }) {
  const s = poChipOf(po, boxes);
  return <span className={`po-chip ${s.cls}`}>{s.label}</span>;
}

// Where the boxes go. Shown on the supplier's order and printed on the manifest, so a
// box and its paperwork carry the same address.
function ShipToCard({ shipTo }) {
  if (!shipTo || !String(shipTo.street || '').trim()) return null;
  const cityLine = [shipTo.city, shipTo.state].filter(Boolean).join(', ');
  return (
    <div className="card po-shipto">
      <div className="po-shipto-h muted xs">SHIP TO</div>
      <div className="po-shipto-body">
        <b>{shipTo.name}</b>
        <div>{shipTo.street}</div>
        <div>{[cityLine, shipTo.zip].filter(Boolean).join(' ')}</div>
        {(shipTo.phone || shipTo.email) && (
          <div className="po-shipto-contact muted sm">
            {shipTo.phone && <a href={`tel:${String(shipTo.phone).replace(/[^\d+]/g, '')}`}>{shipTo.phone}</a>}
            {shipTo.phone && shipTo.email ? ' · ' : ''}
            {shipTo.email && <a href={`mailto:${shipTo.email}`}>{shipTo.email}</a>}
          </div>
        )}
      </div>
    </div>
  );
}

// Which of the supplier's two screens a path means. Their own tiny router, the same
// shape as the PH one: the page lives in the path so a refresh (or a link) comes back
// to it, and anything unrecognised falls to the home chooser rather than a blank app.
// Live re-reads (docs/context/live-updates.md) wait for whoever is TYPING to leave the
// field: a scanned line's size/qty inputs re-seed from the server value, so a re-read
// landing mid-keystroke would put the old number back under the supplier's cursor.

const SUP_PATHS = { orders: '/orders', payout: '/payout', buying: '/buying', buylog: '/buy-log', presell: '/presell-listings', lowstock: '/low-stock' };
const supPathForPage = (p) => SUP_PATHS[p] || '/';
const supPageForPath = (p) => {
  const path = String(p || '/').replace(/\/+$/, '') || '/';
  return Object.keys(SUP_PATHS).find((k) => SUP_PATHS[k] === path) || null;
};

// The supplier's home. Two cards, because they have two jobs here.
function SupplierHome({ user, onPick, onSignOut, onHelp }) {
  return (
    <div className="app">
      <TopBar onSignOut={onSignOut}
        right={<button className="btn ghost sm" data-guide="sup-howto" onClick={onHelp}>How-to</button>} />
      <div className="home-greeting">Hi {user.name || user.username} <span className="role-badge">Supplier</span></div>
      <section className="home-section" data-accent="orders">
        <h2 className="home-section-title">Your work</h2>
        <div className="home-grid">
          <button className="home-card" data-guide="sup-card-orders" onClick={() => onPick('orders')}>
            <span className="home-card-icon"><NavIcon name="shipped" /></span>
            <span className="home-card-title">Purchase Orders</span>
            <span className="home-card-sub">The batches Stickballman12 opened for you — scan each box and ship its label.</span>
          </button>
          <button className="home-card" data-guide="sup-card-payout" onClick={() => onPick('payout')}>
            <span className="home-card-icon"><NavIcon name="payout" /></span>
            <span className="home-card-title">Payout Calculator</span>
            <span className="home-card-sub">Standing in the store: what a pair pays out, and whether to buy it.</span>
          </button>
          {/* The buyer's side of the gift-card process. Named "Buying Requests" rather
              than "cart", because what they are doing is asking to be funded — the list
              is the ask, and it goes to somebody for a yes. Drawn only for a supplier
              switched on for it (`request_buying`, set on Check Access): most suppliers
              only ship us boxes, and a card that answers 403 is worse than no card. */}
          {hasPriv(user, 'request_buying') && (
            <button className="home-card" data-guide="sup-card-buying" onClick={() => onPick('buying')}>
              <span className="home-card-icon"><NavIcon name="buy-carts" /></span>
              <span className="home-card-title">Buying Requests</span>
              <span className="home-card-sub">Ask for gift cards: list what you want to buy, get it approved, then send the receipt back.</span>
            </button>
          )}
          {/* The supplier's own record of a buy from a store that gives no receipt (buy-log.md).
              Switched on per account (`log_buys`), like the card above. */}
          {hasPriv(user, 'log_buys') && (
            <button className="home-card" data-guide="sup-card-buylog" onClick={() => onPick('buylog')}>
              <span className="home-card-icon"><NavIcon name="receipts" /></span>
              <span className="home-card-title">Buy Log</span>
              <span className="home-card-sub">Enter what you bought for us: SKU, pairs and cost — then link the order you ship it on.</span>
            </button>
          )}
          {/* The Low Stock gallery (restock.md → "Low Stock gallery for suppliers"): the shoes we
              need, as photos. Switched on per account (`see_restock`). */}
          {hasPriv(user, 'see_restock') && (
            <button className="home-card" data-guide="sup-card-lowstock" onClick={() => onPick('lowstock')}>
              <span className="home-card-icon"><NavIcon name="image" /></span>
              <span className="home-card-title">Low Stock</span>
              <span className="home-card-sub">See photos of our best-selling shoes that are low or sold out, so you know what to look for in a store.</span>
            </button>
          )}
          {/* Pre-sell Listings (presell-listings.md → "Supplier side"): list their own pairs on
              our Alias + StockX accounts. Switched on per account by an ADMIN (`presell_listings`). */}
          {hasPriv(user, 'presell_listings') && (
            <button className="home-card" data-guide="sup-card-presell" onClick={() => onPick('presell')}>
              <span className="home-card-icon"><NavIcon name="presell-listings" /></span>
              <span className="home-card-title">Pre-sell Listings</span>
              <span className="home-card-sub">List the pairs you are sending us straight to Alias + StockX — and see what is listed and what sold.</span>
            </button>
          )}
        </div>
      </section>
      {/* The "?" guide (docs/context/page-guide.md). Only on the screens this file draws. */}
      <PageGuide name="Supplier home" help={SUPPLIER_HOME_HELP} tour={supplierHomeTour} fallback="home"
        helpKey={supplierHomeHelpKey()} />
    </div>
  );
}

export function SupplierApp({ user, onSignOut }) {
  const [newOpen, setNewOpen] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [newBoxes, setNewBoxes] = useState('1');
  const [newKind, setNewKind] = useState('shoes');
  // Bought from several stores that each ship their own boxes (a store order).
  const [newByStore, setNewByStore] = useState(false);
  const [page, setPage] = useState(() => supPageForPath(window.location.pathname));
  const goPage = (p) => {
    setPage(p);
    const path = supPathForPage(p);
    // Leaving a page drops its query (?sku= on the calculator) — it means nothing on
    // the next screen, same rule as the staff and PH routers.
    if (window.location.pathname !== path) window.history.pushState(null, '', path);
    else if (window.location.search) window.history.replaceState(null, '', path);
  };
  useEffect(() => {
    const onPop = () => setPage(supPageForPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [pos, setPos] = useState(null);
  const [error, setError] = useState('');
  // A READ that failed is kept apart from a step that was refused: the screen then says
  // "not loaded" with a way to read again, where it used to say "Loading…" for ever.
  const [listError, setListError] = useState('');
  const [orderError, setOrderError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [detail, setDetail] = useState(null); // { po, boxes, lines }
  const [businessName, setBusinessName] = useState(''); // for "…'s Staff" on-behalf attribution
  const [shipTo, setShipTo] = useState(null); // where to send the boxes (from po/get)
  // The supplier only ever sees that a line was entered by the business's staff — never
  // which staff member (the server strips the identity from their /po/get response).
  const staffLabel = `${businessName || 'Stickballman12 LLC'}'s Staff`;
  const [scanBox, setScanBox] = useState(null); // po_box currently being scanned into
  const [closeReview, setCloseReview] = useState(null); // po_box being reviewed before closing
  // The whole-order list being filled: { po, paste } — scanned (the gun, one pair per scan)
  // or pasted; the same window either way, one tap between the two.
  const [orderEntry, setOrderEntry] = useState(null);
  // The box that was just closed — drives the "print the manifest, put it inside, seal it"
  // step. Closing is the moment the contents are final, so it's the only moment the
  // printed sheet is guaranteed to match what's in the box.
  const [packedBox, setPackedBox] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lineBusy, setLineBusy] = useState(null); // po_line id currently being saved
  // Lines ticked for "Remove N items" — one set for the open order (line ids are unique).
  const [picked, setPicked] = useState(() => new Set());
  const pickLine = (l, on) => setPicked((cur) => { const n = new Set(cur); if (on) n.add(Number(l.id)); else n.delete(Number(l.id)); return n; });
  // Written procedures. Suppliers have no home screen to hang a card on, so Help
  // is a top-bar toggle over the list rather than a route.
  const [help, setHelp] = useState(false);
  const [guideShut, setGuideShut] = useState(0); // bumps to close an open "?" guide

  // Edit an already-scanned line (size and/or qty) while its label is still filling.
  // qty:0 removes it. The server merges a size change into a matching SKU+size line.
  const patchLine = async (line, patch) => {
    setLineBusy(Number(line.id)); setError('');
    try {
      await api.poLine(Number(line.id), patch);
      refreshDetail();
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError(e.message);
    } finally { setLineBusy(null); }
  };

  const loadList = () => {
    api.poList()
      .then((r) => { setPos(r.pos || []); setListError(''); })
      .catch((e) => { if (e.unauthorized) return onSignOut(); setListError(e.message); });
  };
  useEffect(loadList, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openPo = (id) => {
    setOpenId(id); setDetail(null); setError(''); setOrderError('');
    writeParam('po', String(id));
    api.poGet(id)
      .then((r) => { setDetail({ po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [], labelFiles: r.labelFiles || [] }); setBusinessName(r.businessName || ''); setShipTo(r.shipTo || null); })
      .catch((e) => { if (e.unauthorized) return onSignOut(); setOrderError(e.message); });
  };
  const refreshDetail = () => { if (openId) openPo(openId); };

  // `/orders?po=ID` opens that order straight away — it is where a buying request's
  // "Open the order" link lands. Read once on arrival; the list still loads behind it so
  // closing the order shows the usual screen. The param is dropped on close so a later
  // refresh comes back to the list, not to an order the person has already left.
  useEffect(() => {
    if (page !== 'orders') return;
    const id = Number(readParam('po'));
    if (Number.isInteger(id) && id > 0 && !openId) openPo(id);
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  // A red message of the order that is being left says nothing about the list.
  const closePo = () => { setOpenId(null); setDetail(null); setError(''); setOrderError(''); writeParam('po', ''); };

  const [trackBusy, setTrackBusy] = useState(false);  // whole-PO refresh
  const [trackBoxBusy, setTrackBoxBusy] = useState(null); // po_box id being refreshed on its own
  const [historyOpen, setHistoryOpen] = useState(() => new Set()); // box ids showing the tracking timeline
  const toggleHistory = (id) => setHistoryOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // Live: the warehouse receiving a box, staff adding labels or entering a line on the
  // supplier's behalf, a carrier update — the list chips and the open order move without
  // F5. Only on the Orders page, and held while a box is being scanned, reviewed or
  // closed, a new order is being opened, or this supplier's own save is in flight — the
  // scan modal is a draft and must never be swapped out from under them.
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  useLive(['purchase_orders', 'po_boxes', 'po_lines', 'po_stores', 'po_label_files', 'po_dropoff_receipts', 'items', 'batches'], async () => {
    await afterTyping('.app');
    try {
      const n = (await api.poList()).pos || [];
      setPos((cur) => (same(cur, n) ? cur : n));
      setListError('');
      const id = openId;
      if (!id) return;
      const r = await api.poGet(id);
      setDetail((cur) => {
        if (!cur || Number(cur.po?.id) !== Number(id)) return cur;
        const next = { po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [], labelFiles: r.labelFiles || [] };
        return same(cur, next) ? cur : next;
      });
    } catch (e) { if (e.unauthorized) onSignOut(); }
  }, {
    mount: false,
    paused: page !== 'orders' || busy || newOpen || !!scanBox || !!orderEntry || !!closeReview || !!packedBox
      || lineBusy != null || trackBusy || trackBoxBusy != null,
  });
  // Refresh tracking status. Omit `boxId` to refresh every label at once; pass one to
  // refresh just that label (one tracking-API call instead of all — saves credits).
  const refreshTracking = async (boxId) => {
    if (boxId != null) setTrackBoxBusy(Number(boxId)); else setTrackBusy(true);
    setError('');
    try {
      const r = await api.poTrackRefresh(openId, boxId != null ? Number(boxId) : undefined);
      setDetail((cur) => ({ po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [], labelFiles: r.labelFiles || cur?.labelFiles || [] }));
    } catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { if (boxId != null) setTrackBoxBusy(null); else setTrackBusy(false); }
  };
  const boxStatusLabel = (b) => (b.status === 'delivered' ? 'Delivered ✓'
    : b.status === 'in_transit' ? 'In transit'
    : b.status === 'pre_transit' ? 'Label made · with supplier'
    : b.status === 'shipped' ? 'Shipped ✓'
    : b.status === 'packed' ? 'Ready to ship' : null);

  // Close a reviewed box for shipment (pending → packed). Opened from the review modal.
  const doCloseBox = async (box) => {
    setBusy(true); setError('');
    try {
      const r = await api.poCloseBox(Number(box.id));
      setDetail((cur) => ({ po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [], labelFiles: r.labelFiles || cur?.labelFiles || [] }));
      setCloseReview(null);
      setPackedBox(box);
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError(e.message);
    } finally { setBusy(false); }
  };

  // Reopen a closed (not yet shipped) box to keep editing (packed → pending).
  const reopenBox = async (box) => {
    setBusy(true); setError('');
    try {
      const r = await api.poReopenBox(Number(box.id));
      setDetail((cur) => ({ po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [], labelFiles: r.labelFiles || cur?.labelFiles || [] }));
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError(e.message);
    } finally { setBusy(false); }
  };

  const shipLabel = async (box) => {
    if (!window.confirm(`Ship label ${box.box_number}${box.tracking_number ? ` (${box.tracking_number})` : ''}? You won't be able to edit its items after.`)) return;
    setBusy(true); setError('');
    try {
      const r = await api.poShip(Number(box.id));
      setDetail((cur) => ({ po: r.po, boxes: r.boxes, lines: r.lines, stores: r.stores || [], labelFiles: r.labelFiles || cur?.labelFiles || [] }));
      loadList();
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError(e.message);
    } finally { setBusy(false); }
  };

  if (help) return <Sop user={user} onHome={() => setHelp(false)} onSignOut={onSignOut} />;

  if (page == null) {
    return <SupplierHome user={user} onPick={goPage} onSignOut={onSignOut} onHelp={() => setHelp(true)} />;
  }
  // `user` is what tells the calculator to draw its supplier view — the preset is
  // theirs alone and read-only. The server scopes and refuses independently.
  if (page === 'payout') {
    return <PayoutCalculator user={user} onHome={() => goPage(null)} onSignOut={onSignOut} />;
  }

  // The SAME screen the desks use, scoped by the server to this buyer's own requests
  // (api/cart/list.js keys on the account off the token). One screen means the buyer and
  // the approver are demonstrably looking at the same transaction rather than at two
  // renderings of it that can drift apart.
  if (page === 'buying') {
    // A typed /buying without the privilege lands on home, the same as no card — the
    // server would answer 403 to every call on the screen anyway.
    if (!hasPriv(user, 'request_buying')) return <SupplierHome user={user} onPick={goPage} onSignOut={onSignOut} onHelp={() => setHelp(true)} />;
    return <BuyCarts user={user} onHome={() => goPage(null)} onSignOut={onSignOut} />;
  }

  // The team's own screen, drawn for a supplier: the server gives them only their own rows.
  if (page === 'presell') {
    if (!hasPriv(user, 'presell_listings')) return <SupplierHome user={user} onPick={goPage} onSignOut={onSignOut} onHelp={() => setHelp(true)} />;
    return <PresellListings user={user} onHome={() => goPage(null)} onSignOut={onSignOut} />;
  }

  // The Low Stock gallery (restock.md): what sells well and is low or sold out, as photos.
  if (page === 'lowstock') {
    if (!hasPriv(user, 'see_restock')) return <SupplierHome user={user} onPick={goPage} onSignOut={onSignOut} onHelp={() => setHelp(true)} />;
    return <RestockGallery onHome={() => goPage(null)} onSignOut={onSignOut} />;
  }

  if (page === 'buylog') {
    if (!hasPriv(user, 'log_buys')) return <SupplierHome user={user} onPick={goPage} onSignOut={onSignOut} onHelp={() => setHelp(true)} />;
    return <BuyLog user={user} onHome={() => goPage(null)} onSignOut={onSignOut} />;
  }

  // Raise your own shipment. The workflow inverted: we want the manifest BEFORE we buy
  // labels, so the supplier opens the order, declares the boxes they packed and what is
  // in them, and asks for labels afterwards.
  // Add a box to an order you already opened, and take one off if you packed fewer than
  // you thought. Both only while the box hasn't gone — the server enforces that too.
  const addBox = async () => {
    setBusy(true); setError('');
    try { await api.poBoxAdd(Number(openId), 1); await refreshDetail(); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };
  const removeBox = async (box) => {
    if (!window.confirm(`Remove box ${box.box_number}? Anything listed on it is removed with it.`)) return;
    setBusy(true); setError('');
    try { await api.poLabelRemove(Number(box.id), String(box.box_number)); await refreshDetail(); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };
  // Delete an order raised by mistake — only while it's still wholly theirs (their own,
  // a draft, no labels asked for or on it). The server holds the same line.
  const deleteOrder = async () => {
    if (!window.confirm(`Delete ${po.po_code}? Every box and everything listed on them goes with it. It leaves your list.`)) return;
    setBusy(true); setError('');
    try { await api.poDelete(Number(po.id), po.po_code); closePo(); await loadList(); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };
  // "I've packed these — send me labels." The handoff back to Stickballman12.
  const askForLabels = async (on = true) => {
    setBusy(true); setError('');
    try { await api.poRequestLabels(Number(openId), on); await refreshDetail(); }
    catch (e) { if (e.unauthorized) return onSignOut(); setError(e.message); }
    finally { setBusy(false); }
  };

  const createShipment = async () => {
    const byStore = newByStore && newKind === 'shoes';
    // An emptied or impossible box count is refused with the reason. It used to be sent as
    // 1 (or cut to 100) without a word, and the order opened with the wrong number of boxes.
    const typed = String(newBoxes).trim();
    if (!byStore && (!/^\d+$/.test(typed) || Number(typed) < 1 || Number(typed) > 100)) {
      setError('Type how many boxes you packed, from 1 to 100. The shipment was not opened.');
      return;
    }
    setBusy(true); setError('');
    try {
      const n = Number(typed);
      const { po } = await api.poCreate(byStore
        ? { tagCode: newTag.trim(), notes: '', byStore: true, orderKind: 'shoes' }
        : { tagCode: newTag.trim(), notes: '', boxes: n, orderKind: newKind });
      setNewOpen(false); setNewTag(''); setNewBoxes('1'); setNewKind('shoes'); setNewByStore(false);
      await loadList();
      openPo(po.id);
    } catch (e) {
      if (e.unauthorized) return onSignOut();
      setError(e.message);
    } finally { setBusy(false); }
  };

  // ---- List view ----------------------------------------------------------
  if (!openId) {
    return (
      <div className="app">
        <TopBar title="Outbound Shipments" onHome={() => goPage(null)} onSignOut={onSignOut}
          right={<button className="btn ghost sm" data-guide="sup-howto" onClick={() => setHelp(true)}>How-to</button>} />
        <div className="wrap-narrow">
          <p className="muted sm">Signed in as <b>{user.name || user.username}</b> · your batches from Stickballman12.</p>
          {(error || listError) && <div className="po-err" data-testid="sup-error">{error || listError}</div>}

          {/* Start one yourself: pack the boxes, list what is in them, then ask for
              labels. Stickballman12 can still open one for you the old way — both kinds
              land in this same list. */}
          {!newOpen ? (
            <button className="btn primary sup-new-btn" onClick={() => { setError(''); setNewOpen(true); }}>+ New shipment</button>
          ) : (
            <div className="card sup-new">
              <h3 className="rows-title">New shipment</h3>
              <p className="muted sm">Open it now, list what you packed, then ask us for labels — we’ll put the tracking numbers on afterwards.</p>
              {/* What is in the boxes decides what you are asked for on every item: a
                  size for a pair, a size AND the carton's dimensions for an empty box.
                  So it is the first question, not a detail further down. */}
              <label className="sup-new-field"><span className="sup-new-label">What are you sending?</span>
                <span className="seg po-kind-seg" role="group" aria-label="What this shipment holds">
                  <button type="button" className={`seg-btn ${newKind === 'shoes' ? 'on' : ''}`}
                    aria-pressed={newKind === 'shoes'} onClick={() => setNewKind('shoes')}>Shoes</button>
                  <button type="button" className={`seg-btn ${newKind === 'boxes' ? 'on' : ''}`}
                    aria-pressed={newKind === 'boxes'} onClick={() => setNewKind('boxes')}>Empty shoe boxes</button>
                </span>
                <span className="muted sm">{newKind === 'boxes'
                  ? 'Replacement boxes for pairs that came crushed or with none. You’ll give each one a SKU, size, dimensions and cost.'
                  : 'A shipment of pairs. You’ll give each one a SKU and size.'}</span>
              </label>
              {/* Bought from several stores that each ship their own boxes — the list is
                  written store by store, and boxes are added under the store that ships them. */}
              {newKind === 'shoes' && (
                <label className="sup-new-check">
                  <input type="checkbox" checked={newByStore} onChange={(e) => setNewByStore(e.target.checked)} />
                  <span>Bought from <b>several stores</b> — each store ships its own boxes
                    <span className="muted sm"> · you list what each store is sending and its price, then add each store’s boxes</span></span>
                </label>
              )}
              <div className="sup-new-grid">
                {!(newByStore && newKind === 'shoes') && (
                  <label className="sup-new-field"><span className="sup-new-label">How many boxes?</span>
                    <input type="number" min="1" max="100" inputMode="numeric" value={newBoxes}
                      onChange={(e) => setNewBoxes(e.target.value)} />
                  </label>
                )}
                <label className="sup-new-field"><span className="sup-new-label">Tag / name <span className="muted">(optional)</span></span>
                  <input value={newTag} maxLength={120} placeholder="e.g. Joey JP23 AJ40" onChange={(e) => setNewTag(e.target.value)} />
                </label>
              </div>
              <p className="muted sm sup-new-hint">You can add or remove boxes later, right up until one ships.</p>
              <div className="sup-new-actions">
                <button className="btn ghost" disabled={busy} onClick={() => { setError(''); setNewOpen(false); }}>Cancel</button>
                <button className="btn primary" disabled={busy} onClick={createShipment}>{busy ? 'Opening…' : 'Open shipment'}</button>
              </div>
            </div>
          )}

          {pos == null ? (listError
            ? <p className="muted" data-testid="sup-load-failed">Your shipments were not loaded. <button type="button" className="btn sm" onClick={() => { setListError(''); loadList(); }}>↻ Try again</button></p>
            : <p className="muted" data-testid="sup-loading">Loading…</p>)
            : pos.length === 0 ? <div className="card empty-state" data-testid="sup-empty">Nothing here yet. Tap <b>New shipment</b> when you have boxes packed — or wait for Stickballman12 to open one for you.</div>
            : (
              <div className="po-list">
                {pos.map((p) => (
                  <button key={p.id} className="po-card" onClick={() => openPo(p.id)}>
                    <div className="po-card-top">
                      <span className="po-code">{p.po_code}</span>
                      <PoStatusChip po={p} />
                      <PoKindChip po={p} />
                      <PoDropoffChip po={p} supplier />
                    </div>
                    <div className="po-card-meta">
                      {p.tag_code && <span><Icon name="tag" /> {p.tag_code}</span>}
                      <span>{p.shipped_count}/{p.box_count} labels shipped</span>
                      <span>{p.unit_count} unit{p.unit_count === 1 ? '' : 's'}</span>
                    </div>
                    {p.reconcile_note && <div className="po-note-peek">{p.reconcile_note}</div>}
                  </button>
                ))}
              </div>
            )}
        </div>
        <PageGuide name="Outbound Shipments" help={SUPPLIER_LIST_HELP} tour={supplierListTour}
          helpKey={supplierListHelpKey({ loaded: pos != null, loadError: !!listError, error: !!(error || listError), formOpen: newOpen,
            formKind: newKind, formByStore: newByStore && newKind === 'shoes', rows: pos?.length || 0,
            receiptDue: (pos || []).some((p) => Number(p.shipped_count) > 0 && !(Number(p.dropoff_receipt_count) > 0) && !['reconciled', 'closed'].includes(p.status)),
            open: (pos || []).some((p) => p.status === 'draft') })} />
      </div>
    );
  }

  // ---- Detail view --------------------------------------------------------
  const po = detail?.po;
  // Shoes, or the empty shoe boxes Stickballman12 buys to replace crushed and missing
  // ones. It changes what this supplier is asked to declare — a carton's dimensions
  // rather than a shoe size — so it runs through every list below.
  const boxesOrder = isBoxesOrder(po);
  const selfRaised = isSupplierRaised(po);
  const awaitingLabels = !!po?.labels_requested_at;
  // A whole-order manifest (Path C): ONE list for the purchase, boxes carry no lines of
  // their own. Either the supplier pasted it here or our team entered it for them.
  const perBox = declaresPerBox(po);
  // The supplier's own boxes (a replacement is ours), and how many are still with them.
  const ownBoxes = (detail?.boxes || []).filter((b) => b.kind !== 'replacement');
  const stillHere = ownBoxes.filter((b) => !hasLeftSupplier(b)).length;
  // What one declared unit is called. A shipment of empty boxes counts boxes; "12 units"
  // on a page whose every line is a carton reads like a different number entirely.
  const unitsLabel = (n) => `${n} ${boxesOrder ? (n === 1 ? 'box' : 'boxes') : `unit${n === 1 ? '' : 's'}`}`;
  const linesFor = (boxId) => (detail?.lines || []).filter((l) => Number(l.po_box_id) === Number(boxId));
  const storeName = (box) => (detail?.stores || []).find((s) => Number(s.id) === Number(box.po_store_id))?.name || '';
  const money = (n) => `$${Number(n || 0).toFixed(2)}`;
  // What ONE line cost, spelled out on the line itself. The box total answers "how
  // much is in this label"; this answers "what did I put against this shoe" — which is
  // the question you have when you are checking your own typing back. Blank stays
  // blank: a size with nothing entered has said nothing, and rendering it as $0.00
  // would be a number nobody typed.
  const lineMoney = (l) => {
    const c = l.unit_cost == null || l.unit_cost === '' ? null : Number(l.unit_cost);
    const t = l.tip == null || l.tip === '' ? null : Number(l.tip);
    if (c == null && t == null) return null;
    const q = Math.max(0, Number(l.qty_expected) || 0);
    const per = (c || 0) + (t || 0);
    return {
      per: `${money(c || 0)}${boxesOrder ? '' : ' shelf'}${t ? ` + ${money(t)} tip` : ''}`,
      total: money(per * q),
      showTotal: q > 1,
    };
  };

  // What a label cost: cost and tip are both PER PAIR on each size's line, so this is
  // qty × cost and qty × tip summed. Pairs with nothing declared contribute nothing and
  // are counted separately, so a partial total is never passed off as the whole number.
  const boxMoney = (boxId) => {
    let items = 0; let tips = 0; let declared = 0; let blank = 0;
    for (const l of linesFor(boxId)) {
      const q = l.qty_expected || 0;
      const c = l.unit_cost == null || l.unit_cost === '' ? null : Number(l.unit_cost);
      const t = l.tip == null || l.tip === '' ? null : Number(l.tip);
      if (c == null && t == null) { blank += q; continue; }
      items += (c || 0) * q; tips += (t || 0) * q; declared += q;
    }
    return { items, tips, total: items + tips, blank, any: declared > 0 };
  };
  return (
    <div className="app">
      <TopBar title={po ? po.po_code : 'Shipment'} onSignOut={onSignOut}
        right={<button className="btn ghost sm" data-guide="sup-back" onClick={closePo}>← Shipments</button>} />
      <div className="wrap-narrow">
        {(error || orderError) && <div className="po-err" data-testid="sup-order-error">{error || orderError}</div>}
        {!po ? (orderError
          ? <p className="muted" data-testid="sup-order-load-failed">This shipment was not loaded. <button type="button" className="btn sm" onClick={() => openPo(openId)}>↻ Try again</button></p>
          : <p className="muted" data-testid="sup-order-loading">Loading…</p>) : (
          <>
            <div className="card" data-guide="sup-order-head">
              <div className="po-card-top">
                <h3 className="rows-title">{po.po_code}{po.tag_code ? ` · ${po.tag_code}` : ''}</h3>
                <PoStatusChip po={po} boxes={detail.boxes} />
                <PoKindChip po={po} />
              </div>
              <p className="muted sm">
                From {po.supplier_name}{po.date_of_purchase ? ` · purchased ${String(po.date_of_purchase).slice(0, 10)}` : ''}
              </p>
              {po.status !== 'draft'
                // Said from the boxes, not from the order's status alone: it used to read
                // "All labels shipped … on its way" on an order with a box still here, and
                // on one that arrived long ago.
                ? (!ownBoxes.length
                  ? <p className="muted sm" data-testid="sup-no-boxes">No boxes are listed on this shipment.</p>
                  : stillHere > 0
                  ? <p className="muted sm" data-testid="sup-still-here">{stillHere} of {ownBoxes.length} boxes on this shipment {stillHere === 1 ? 'has' : 'have'} not shipped yet.</p>
                  : po.status === 'shipped' ? <p className="po-shipped-note">✓ All labels shipped — this batch is on its way to the warehouse.</p>
                  : po.status === 'receiving' ? <p className="po-shipped-note">✓ All labels shipped — the warehouse has started on this batch.</p>
                  : <p className="po-shipped-note">✓ All labels shipped — this batch is {po.status === 'closed' ? 'closed' : 'reconciled'}.</p>)
                : awaitingLabels ? (
                  <p className="muted sm">You’ve asked for labels — we’ll buy them and the tracking numbers will appear on your boxes here. You can keep adding to the boxes until then.</p>
                ) : po.by_store ? (
                  <p className="muted sm">Paste what <b>each store</b> is sending and its price, add the boxes each store is shipping, then <b>ask for labels</b>. Send each store its labels — they tape them on and ship. When the list is right, <b>confirm it</b>.</p>
                ) : selfRaised ? (
                  <p className="muted sm">List what you packed in each box, then <b>ask for labels</b>. We put the tracking numbers on afterwards, so you can print each box’s manifest and seal it while you wait.</p>
                ) : <p className="muted sm">Match each label to the tracking numbers we sent in the group chat, {boxesOrder ? 'add the empty boxes going in it' : 'scan its items'}, then ship it. The batch closes when every label is shipped.</p>}

              {/* Add or drop a box while nothing has gone. The count is theirs to correct
                  until a carrier has one — after that a box is a record of something that
                  physically left. */}
              {po.status === 'draft' && (
                <div className="sup-box-tools" data-guide="sup-order-tools">
                  {!po.by_store && <button className="btn sm" disabled={busy} onClick={addBox}>+ Add a box</button>}
                  {/* Raised here by mistake? Theirs to delete until a label is asked for or on
                      a box — after that we've bought labels, so they ask us. */}
                  {selfRaised && !awaitingLabels && !detail.boxes.some((b) => b.tracking_number) && (
                    <button className="btn sm ghost danger" disabled={busy} onClick={deleteOrder}>Delete order</button>
                  )}
                  {!awaitingLabels ? (
                    <button className="btn sm primary" disabled={busy} onClick={() => askForLabels(true)}>
                      <Icon name="tag" /> Ask for labels
                    </button>
                  ) : (
                    <button className="btn sm ghost" disabled={busy} onClick={() => askForLabels(false)}>
                      Cancel the label request
                    </button>
                  )}
                </div>
              )}
              {boxesOrder && po.status === 'draft' && (
                <p className="po-kind-note sm">This order is for <b>empty shoe boxes</b>. For each one, give the SKU and shoe name it belongs to, the box’s dimensions, and what it cost — the dimensions are how we tell two boxes of the same shoe apart.</p>
              )}
              {po.status !== 'draft' && (
                <button className="btn ghost sm po-track-refresh" disabled={trackBusy || trackBoxBusy != null} onClick={() => refreshTracking()}
                  title="Check every label at once">
                  <Icon name="refresh" /> {trackBusy ? 'Checking…' : 'Refresh all tracking'}
                </button>
              )}
              {/* The warehouse's reconciliation note, read-only. Attributed to the business,
                  never to the individual who wrote it — the server strips that name. */}
              {po.reconcile_note && (
                <div className="po-note" data-guide="sup-note">
                  <div className="po-note-head">
                    From {businessName || 'Stickballman12 LLC'}
                    {po.reconcile_note_at ? ` · ${String(po.reconcile_note_at).slice(0, 10)}` : ''}
                  </div>
                  {po.reconcile_note}
                </div>
              )}
            </div>

            {/* Only while a box still has to go out. Keyed on the LABELS, not the PO
                status: an order can be part-received while one label is still being
                filled, and that label's box still needs an address. Once everything has
                shipped the block is noise on screen (it stays on the printed manifest). */}
            {detail.boxes.some((b) => b.status === 'pending' || b.status === 'packed') && (
              <ShipToCard shipTo={shipTo} />
            )}
            {/* The labels our team bought for this order. Read-only here — they print
                them, they don't upload them. */}
            <PoLabelsFile po={po} files={detail.labelFiles || []} onSignOut={onSignOut} />
            <PoDropoffReceipts po={po} isSupplier onSignOut={onSignOut} />

            {po.by_store && (
              <StoreOrderPanel detail={detail} onChanged={refreshDetail} onPatchLine={patchLine}
                lineBusy={lineBusy} staffLabel={staffLabel} onSignOut={onSignOut} />
            )}

            {detail.boxes.map((box) => {
              const lines = linesFor(box.id);
              const units = lines.reduce((n, l) => n + (l.qty_expected || 0), 0);
              const m = boxMoney(box.id);
              // A replacement label was added by the warehouse to cover a shortage on this
              // order — the supplier never packed it. Without saying so it reads as a box
              // they forgot to fill: numbered like their own, and empty.
              const isReplacement = box.kind === 'replacement';
              // Still in the supplier's hands, so still theirs to fill. `pre_transit` means
              // the carrier has the LABEL on file but not the parcel ("Label Created, UPS
              // has not received the package yet") — and tracking is registered when the
              // PO is created, so every box lands there within minutes of being made. Read
              // as shipped, it took away Add items, Review & close, and Ship, on a box
              // still sitting on their floor.
              const isFilling = !isReplacement && ['pending', 'pre_transit'].includes(box.status);
              // A reship is created already-shipped on a reopened order, so it never passes
              // the draft/pending test the supplier's own labels use — but saying what's in
              // it is useful right up until the order is archived, and it's what the
              // warehouse checks off when the box lands. Declaring it can't move the
              // shortage numbers (those lines are excluded from reconciliation).
              const canDeclare = isReplacement ? po.status !== 'closed' : isFilling;
              const isPacked = box.status === 'packed';
              // "En route" states carry live tracking (show the status line + refresh). pre_transit
              // means the label's made but the parcel is still with the supplier — tracking is active.
              // Two different questions that were sharing one answer: does this label have
              // live tracking to show, and has the parcel actually GONE. `pre_transit` is
              // yes to the first, no to the second.
              const hasTracking = ['shipped', 'in_transit', 'delivered', 'pre_transit'].includes(box.status);
              const isShipped = ['shipped', 'in_transit', 'delivered'].includes(box.status);
              return (
                <div key={box.id} data-guide={isReplacement ? 'sup-box-replacement' : isPacked ? 'sup-box-packed' : isShipped ? 'sup-box-gone' : 'sup-box-open'}
                  className={`card po-box ${isShipped ? 'shipped' : ''} ${isPacked ? 'packed' : ''} ${isReplacement ? 'replacement' : ''}`}>
                  <div className="po-card-top">
                    <div>
                      {/* "Box" until it has a label, "Label" once it does — because for
                          a while the number IS how the box is identified, and calling it
                          a label while it hasn't got one is the confusion this flow
                          exists to avoid. */}
                      <b>{isReplacement ? 'Replacement shipment' : `${box.tracking_number ? 'Label' : 'Box'} ${box.box_number}`}</b>
                      {po.by_store && storeName(box) && <span className="po-store-tag sm"> · {storeName(box)}</span>}
                      <div className="po-track muted sm">
                        {carrierName(box.carrier || box.carrier_key) ? <span className="po-carrier">{carrierName(box.carrier || box.carrier_key)}</span> : null}
                        {carrierName(box.carrier || box.carrier_key) && box.tracking_number ? ' · ' : ''}
                        {box.tracking_number || (carrierName(box.carrier || box.carrier_key) ? '' : 'No label yet — print the manifest and seal it; we’ll send the tracking number')}
                      </div>
                    </div>
                    {/* Drop a box you didn't end up packing. Only while it hasn't gone —
                        after that it is a record of something that physically left. */}
                    {/* Never the last one: an order keeps at least one label (the whole order
                        is deleted instead). */}
                    {!isReplacement && !isShipped && po.status === 'draft'
                      && (po.by_store || detail.boxes.filter((b) => b.kind !== 'replacement').length > 1) && (
                      <button type="button" className="btn sm ghost sup-box-remove" disabled={busy}
                        title={`Remove box ${box.box_number}`} onClick={() => removeBox(box)}>Remove</button>
                    )}
                    {/* The count belongs on every label, not only the one being filled: once
                        it's closed or gone, "how many pairs did I put in this box?" is
                        exactly what gets asked when the warehouse comes back short. */}
                    <span className="po-box-head-side">
                      {!isFilling && <span className={`po-chip ${box.status === 'delivered' ? 'ok' : box.status === 'in_transit' ? 'receiving' : box.status === 'pre_transit' ? 'pretransit' : box.status === 'packed' ? 'packed' : 'shipped'}`}>{boxStatusLabel(box)}</span>}
                      <span className="muted sm">{unitsLabel(units)}</span>
                    </span>
                  </div>

                  {isReplacement && (
                    <p className="po-box-note sm">
                      The replacement covering the pairs that came up short.
                      {' '}{businessName || 'Stickballman12 LLC'} added it here so both sides follow
                      the same tracking number.{canDeclare
                        ? ' List what you’re sending back below — the warehouse checks the box off against it, and it won’t change the shortage on the original order.'
                        : ''}
                    </p>
                  )}

                  {hasTracking && (box.tracking_status || box.last_checkpoint || box.tracking_sub_status) && (
                    <div className="po-track-status muted sm">
                      {box.carrier ? <span className="po-track-carrier">{box.carrier}</span> : null}
                      {box.tracking_status ? <span> · {box.tracking_status}</span> : null}
                      {/* The detail behind the coarse status — "Exception" alone doesn't say
                          whether customs is holding it or it's already on its way back. */}
                      {box.tracking_sub_status && (
                        <div className="po-substatus">
                          <span className={`po-flag ${subStatusTone(box.tracking_sub_status)}`}>
                            {subStatusLabel(box.tracking_sub_status)}
                          </span>
                          {box.tracking_sub_status_descr && (
                            <span className="po-substatus-detail">{box.tracking_sub_status_descr}</span>
                          )}
                        </div>
                      )}
                      {box.last_checkpoint ? <div className="po-track-checkpoint">{box.last_checkpoint}</div> : null}
                    </div>
                  )}

                  <div className="po-track-actions">
                    {hasTracking && box.tracking_number && (
                      <button className="btn ghost sm po-track-refresh-one" disabled={trackBusy || trackBoxBusy != null}
                        onClick={() => refreshTracking(box.id)} title="Check just this label (saves credits)">
                        <Icon name="refresh" /> {trackBoxBusy === Number(box.id) ? 'Checking…' : 'Refresh this label'}
                      </button>
                    )}
                    {box.tracking_events?.length > 0 && (
                      <button className="btn ghost sm" onClick={() => toggleHistory(Number(box.id))}>
                        <Icon name="tag" /> {historyOpen.has(Number(box.id)) ? 'Hide history' : `Tracking history (${box.tracking_events.length})`}
                      </button>
                    )}
                  </div>
                  {historyOpen.has(Number(box.id)) && box.tracking_events?.length > 0 && (
                    <TrackingTimeline events={box.tracking_events} status={box.tracking_status} />
                  )}

                  {lines.length > 0 && (
                    canDeclare ? (
                      <>
                        <PoBulkRemove lines={lines} picked={picked} setPicked={setPicked} disabled={busy} onRemoved={refreshDetail} onSignOut={onSignOut} />
                        <ul className="po-lines po-lines-edit">
                          <PoLineHeader boxesOrder={boxesOrder} />
                          {lines.map((l) => (
                            <PoLineRow key={l.id} line={l} disabled={busy || lineBusy === Number(l.id)} boxesOrder={boxesOrder}
                              onSave={(patch) => patchLine(l, patch)} picked={picked.has(Number(l.id))} onPick={pickLine}
                              attribution={l.entered_on_behalf ? `Entered for you by ${staffLabel}` : null} />
                          ))}
                        </ul>
                        {/* Thirty SKUs in one size of carton is the normal shape of a box
                            order — declare it once here, and correct the odd one on its
                            own row. */}
                        {boxesOrder && lines.length > 1 && (
                          <PoBulkDimensions lines={lines} disabled={busy} onApplied={refreshDetail} onSignOut={onSignOut} />
                        )}
                      </>
                    ) : (
                      <ul className="po-lines">
                        {lines.map((l) => (
                          <li key={l.id}>
                            <span className="po-line-name">{l.name || l.sku}</span>
                            <span className="po-line-meta">{l.sku} · {`size ${l.size}${boxesOrder ? ` · ${l.dimensions || 'no dimensions'}` : ''}`} · ×{l.qty_expected}</span>
                            {(() => {
                              const mm = lineMoney(l);
                              return mm
                                ? <span className="po-line-money">{mm.per} per {boxesOrder ? 'box' : 'pair'}{mm.showTotal ? ` · ${mm.total}` : ''}</span>
                                : <span className="po-line-money none">{boxesOrder ? 'no cost entered' : 'no shelf price entered'}</span>;
                            })()}
                            {l.entered_on_behalf && <span className="po-line-attribution muted xs">Entered for you by {staffLabel}</span>}
                          </li>
                        ))}
                      </ul>
                    )
                  )}

                  {/* What this label cost — the per-pair costs and tips added up. The
                      fields themselves are on each line, where the money was spent. */}
                  {!isReplacement && (m.any || m.blank > 0) && (
                    <div className="po-box-total">
                      <span className="muted xs">
                        {m.any ? `${boxesOrder ? 'Cost' : 'Shelf'} ${money(m.items)}${m.tips > 0 ? ` + tips ${money(m.tips)}` : ''}` : ''}
                        {m.blank > 0 ? `${m.any ? ' · ' : ''}${m.blank} ${boxesOrder ? (m.blank === 1 ? 'box' : 'boxes') : `pair${m.blank === 1 ? '' : 's'}`} with nothing entered` : ''}
                      </span>
                      {m.any && <span className="po-box-total-n">{money(m.total)}</span>}
                    </div>
                  )}

                  {isFilling && po.by_store && (
                    <div className="po-box-actions">
                      <PoLabelDownload poId={Number(po.id)} box={box} onSignOut={onSignOut} />
                      <span className="muted sm">{box.tracking_source === 'store'
                        // A number the store gave is the store's own label: nothing to send it.
                        ? `${storeName(box) || 'The store'} ships this box under its own label.`
                        : box.tracking_number
                        ? `Send this label to ${storeName(box) || 'the store'} — they tape it on and ship.`
                        : 'Waiting for its shipping label.'}</span>
                    </div>
                  )}
                  {isFilling && !po.by_store && (
                    <div className="po-box-actions">
                      <PoLabelDownload poId={Number(po.id)} box={box} onSignOut={onSignOut} />
                      {perBox && <button className="btn sm" onClick={() => setScanBox(box)}><Icon name="camera" /> Add {boxesOrder ? 'boxes' : 'items'}</button>}
                      <button className="btn sm primary" disabled={(perBox && units < 1) || busy} onClick={() => setCloseReview(box)}>Review &amp; close box</button>
                    </div>
                  )}
                  {/* A reship gets the same scan-in, but no close/ship: the warehouse
                      already created it as a shipped label with its tracking on it. */}
                  {isReplacement && canDeclare && (
                    <div className="po-box-actions">
                      <button className="btn sm" onClick={() => setScanBox(box)}>
                        <Icon name="camera" /> {lines.length ? `Add more ${boxesOrder ? 'boxes' : 'items'}` : 'List what you’re sending'}
                      </button>
                      {units > 0 && <span className="muted sm">{unitsLabel(units)} declared</span>}
                    </div>
                  )}
                  {isPacked && (
                    <div className="po-box-actions">
                      <PoLabelDownload poId={Number(po.id)} box={box} onSignOut={onSignOut} />
                      <button className="btn sm ghost" disabled={busy} onClick={() => reopenBox(box)}>Reopen to edit</button>
                      {/* Reprint: the sheet gets torn, soaked, or printed before a late edit. */}
                      <ManifestPrint poId={Number(po.id)} poCode={po.po_code} boxId={Number(box.id)}
                        boxNumber={box.box_number} buttonLabel="Print manifest" onSignOut={onSignOut} />
                      {/* No tracking number = no label to ship under yet; po/ship refuses it too. */}
                      {box.tracking_number
                        ? <button className="btn sm primary" disabled={busy} onClick={() => shipLabel(box)}>Ship label</button>
                        : <span className="muted sm">Waiting for its shipping label — you can ship once we add the tracking number.</span>}
                    </div>
                  )}
                  {/* Once it's gone, the sheet is only useful as a copy of what was sent. */}
                  {isShipped && !isReplacement && (
                    <div className="po-box-actions">
                      <ManifestPrint poId={Number(po.id)} poCode={po.po_code} boxId={Number(box.id)}
                        boxNumber={box.box_number} buttonLabel="Print manifest copy" onSignOut={onSignOut} />
                    </div>
                  )}
                </div>
              );
            })}

            {(() => {
              // Whole-order manifest (Path C): ONE list for the whole purchase, not tied to a
              // label — the supplier often has the full manifest before anything is split
              // into boxes. They scan it in (po/scan-order, one pair per scan) or paste it
              // (po/scan-bulk) and fix it line by line while the order is a draft; our team may also have entered it for them. Not on a
              // buying-request order: its order-level list is our receipt, and theirs is
              // per label. Shoes only (an empty box needs dimensions on every line).
              if (po.by_store) return null;
              const orderLines = (detail.lines || []).filter((l) => l.po_box_id == null);
              const hasBoxLines = (detail.lines || []).some((l) => l.po_box_id != null);
              const canPaste = po.status === 'draft' && !boxesOrder && !hasOrderedList(po) && !hasBoxLines;
              const canEdit = po.status === 'draft' && !hasOrderedList(po);
              if (!orderLines.length && !canPaste) return null;
              const units = orderLines.reduce((n, l) => n + (l.qty_expected || 0), 0);
              // The review: what the list adds up to — SKUs, pairs and the shelf total of
              // the lines that carry a price (a blank price says nothing, never $0).
              const skus = new Set(orderLines.map((l) => String(l.sku || '').toUpperCase())).size;
              const priced = orderLines.filter((l) => l.unit_cost != null && l.unit_cost !== '');
              const shelf = priced.reduce((t, l) => t + Number(l.unit_cost) * (l.qty_expected || 0), 0);
              const unpriced = orderLines.filter((l) => l.unit_cost == null || l.unit_cost === '').reduce((n, l) => n + (l.qty_expected || 0), 0);
              return (
                <div className="card po-box" data-guide="sup-order-manifest">
                  <div className="po-card-top">
                    <div><b>Order manifest</b><div className="po-track muted sm">One list for the whole purchase — not split by box</div></div>
                    <span className="muted sm">{unitsLabel(units)}</span>
                  </div>
                  {!orderLines.length && (
                    <p className="muted sm">Have one list for the whole order, not split into boxes yet? Scan every box into it, or paste it, instead of filling each box — then just close and ship the boxes.</p>
                  )}
                  {orderLines.length > 0 && canEdit && (
                    <PoBulkRemove lines={orderLines} picked={picked} setPicked={setPicked} disabled={busy} onRemoved={refreshDetail} onSignOut={onSignOut} />
                  )}
                  {orderLines.length > 0 && (canEdit ? (
                    <ul className="po-lines po-lines-edit">
                      <PoLineHeader boxesOrder={boxesOrder} />
                      {/* Grouped by SKU: a shoe with several sizes gets one "Shelf price ea —
                          all sizes" box above them; each size keeps its own field. */}
                      <PoOrderLineRows poId={po.id} lines={orderLines} boxesOrder={boxesOrder}
                        isBusy={(l) => busy || lineBusy === Number(l.id)} onSave={patchLine}
                        attributionOf={(l) => (l.entered_on_behalf ? `Entered for you by ${staffLabel}` : null)}
                        onApplied={refreshDetail} onSignOut={onSignOut} picked={picked} onPick={pickLine} />
                    </ul>
                  ) : (
                    <ul className="po-lines">
                      {orderLines.map((l) => (
                        <li key={l.id}>
                          <span className="po-line-name">{l.name || l.sku}</span>
                          <span className="po-line-meta">{l.sku} · {`size ${l.size}${boxesOrder ? ` · ${l.dimensions || 'no dimensions'}` : ''}`} · ×{l.qty_expected}</span>
                          {l.entered_on_behalf && <span className="po-line-attribution muted xs">Entered for you by {staffLabel}</span>}
                        </li>
                      ))}
                    </ul>
                  ))}
                  {orderLines.length > 0 && (
                    <div className="po-box-total">
                      <span className="muted sm">{skus} SKU{skus === 1 ? '' : 's'} · {unitsLabel(units)}{priced.length > 0 && unpriced > 0 ? ` · ${unpriced} with no price` : ''}</span>
                      {priced.length > 0 && <span className="po-box-total-n">{money(shelf)}</span>}
                    </div>
                  )}
                  {canPaste && (
                    <div className="po-box-actions">
                      <button className="btn sm primary" disabled={busy} onClick={() => setOrderEntry({ po, paste: false })}>
                        📷 {orderLines.length ? 'Scan more into the order manifest' : 'Scan the whole-order manifest'}
                      </button>
                      <button className="btn sm" disabled={busy} onClick={() => setOrderEntry({ po, paste: true })}>
                        📋 {orderLines.length ? 'Paste more to the order manifest' : 'Paste the whole-order manifest'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })()}
          </>
        )}
      </div>

      <PageGuide name="Shipment" help={SUPPLIER_ORDER_HELP} tour={supplierOrderTour} fallback="shipped"
        closeSignal={guideShut + (scanBox ? 1 : 0) + (orderEntry ? 2 : 0) + (closeReview ? 4 : 0) + (packedBox ? 8 : 0)}
        helpKey={supplierOrderHelpKey({ loaded: !!po, loadError: !!orderError, error: !!(error || orderError), status: po?.status, byStore: !!po?.by_store,
          boxesOrder, perBox, awaitingLabels, confirmed: !!po?.list_confirmed_at, stores: (detail?.stores || []).length,
          lines: (detail?.lines || []).length, own: ownBoxes.length, stillHere,
          open: ownBoxes.filter((b) => ['pending', 'pre_transit'].includes(b.status)).length,
          packed: ownBoxes.filter((b) => b.status === 'packed').length,
          canShip: ownBoxes.some((b) => b.status === 'packed' && b.tracking_number),
          labelToSend: ownBoxes.some((b) => ['pending', 'pre_transit'].includes(b.status) && b.tracking_number && b.tracking_source !== 'store'),
          orderedList: hasOrderedList(po),
          delivered: ownBoxes.filter((b) => b.status === 'delivered').length,
          replacementToList: (detail?.boxes || []).some((b) => b.kind === 'replacement' && po?.status !== 'closed' && !linesFor(b.id).length) })}
        // The scan box of this page is inside "Add items", a window the guide cannot be open
        // over. A scan fired at the order itself while the guide is open goes nowhere: say so.
        onScanWhileOpen={(done) => { if (done) { setGuideShut((n) => n + 16); setError('The guide was open, so that scan was not taken. Scanning works in the window that opens from a box or from the order manifest: open it, then scan again.'); } }} />

      {scanBox && (
        <PoScanModal box={scanBox} boxesOrder={boxesOrder} onClose={() => setScanBox(null)}
          onAdded={refreshDetail} onSignOut={onSignOut} />
      )}
      {orderEntry && (
        <PoScanModal po={orderEntry.po} instant startPaste={orderEntry.paste} onClose={() => setOrderEntry(null)}
          onAdded={refreshDetail} onSignOut={onSignOut} />
      )}

      {/* The physical half of closing a box: the sheet only matches the contents at this
          exact moment (reopening to edit is what makes a printed one stale), so the print
          step is put in front of them here rather than left to be remembered. */}
      {packedBox && detail?.po && (() => {
        const lines = linesFor(packedBox.id);
        const units = lines.reduce((n, l) => n + (l.qty_expected || 0), 0);
        return (
          <div className="modal-overlay" onClick={() => setPackedBox(null)}>
            <div className="modal confirm" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
              <h3 className="modal-title">Label {packedBox.box_number} is closed</h3>
              <p className="modal-msg">
                {perBox ? <><b>{unitsLabel(units)}</b> on this label. </> : 'This order uses one manifest for the whole order. '}Finish the box:
              </p>
              <ol className="po-pack-steps">
                <li>Print the manifest below (plain <b>Letter</b> paper).</li>
                <li>Put it <b>inside</b> the box, on top of the shoes.</li>
                <li>Seal the box.</li>
              </ol>
              <p className="muted sm">
                Reopening the label to edit it makes a printed sheet wrong — print again if you do.
              </p>
              <div className="modal-actions">
                <ManifestPrint poId={Number(detail.po.id)} poCode={detail.po.po_code}
                  boxId={Number(packedBox.id)} boxNumber={packedBox.box_number}
                  buttonLabel="Print manifest" primary onSignOut={onSignOut} />
                <button type="button" className="btn ghost" onClick={() => setPackedBox(null)}>Done</button>
              </div>
            </div>
          </div>
        );
      })()}

      {closeReview && (() => {
        const lines = linesFor(closeReview.id);
        const units = lines.reduce((n, l) => n + (l.qty_expected || 0), 0);
        const m = boxMoney(closeReview.id);
        return (
          <div className="modal-overlay" onClick={() => setCloseReview(null)}>
            <div className="modal confirm" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
              <h3 className="modal-title">Review Label {closeReview.box_number}</h3>
              <p className="modal-msg">Check everything you’re shipping under this label. Closing it marks the box <b>ready to ship</b> and gives you the manifest to print and put inside the box — you can still reopen it to edit until you actually ship.</p>
              {lines.length === 0 ? <p className="muted">{perBox ? 'No items scanned yet.' : 'This order uses one manifest for the whole order, so nothing is listed per box — just close it once it’s packed.'}</p> : (
                <ul className="po-lines po-review-lines">
                  {lines.map((l) => (
                    <li key={l.id}>
                      <span className="po-line-name">{l.name || l.sku}</span>
                      <span className="po-line-meta">{l.sku} · {`size ${l.size}${boxesOrder ? ` · ${l.dimensions || 'no dimensions'}` : ''}`} · ×{l.qty_expected}</span>
                      {(() => {
                        const mm = lineMoney(l);
                        return mm
                          ? <span className="po-line-money">{mm.per} per {boxesOrder ? 'box' : 'pair'}{mm.showTotal ? ` · ${mm.total}` : ''}</span>
                          : <span className="po-line-money none">{boxesOrder ? 'no cost entered' : 'no shelf price entered'}</span>;
                      })()}
                    </li>
                  ))}
                </ul>
              )}
              {perBox && <p className="po-review-total"><b>{unitsLabel(units)}</b> · <b>{lines.length}</b> line{lines.length === 1 ? '' : 's'}</p>}
              {/* The money as it stands. Anything missing is still fixable — "Keep
                  editing" goes back to the lines, and a closed label can be reopened. */}
              {(m.any || m.blank > 0) && (
                <div className="po-review-money">
                  <span className="muted xs">
                    {m.any ? `${boxesOrder ? 'Cost' : 'Shelf'} ${money(m.items)}${m.tips > 0 ? ` + tips ${money(m.tips)}` : ''}` : ''}
                    {m.blank > 0 ? `${m.any ? ' · ' : ''}${m.blank} ${boxesOrder ? (m.blank === 1 ? 'box' : 'boxes') : `pair${m.blank === 1 ? '' : 's'}`} with no ${boxesOrder ? 'cost' : 'shelf price'} or tip` : ''}
                  </span>
                  {m.any && <span className="po-box-total-n">{money(m.total)}</span>}
                </div>
              )}
              <div className="modal-actions">
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setCloseReview(null)}>Keep editing</button>
                <button type="button" className="btn primary" disabled={busy || (perBox && units < 1)} onClick={() => doCloseBox(closeReview)}>Close box for shipment</button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
