// App shell + top-level router. Each page lives in src/screens/*; shared UI in
// src/components/*; pure helpers in src/lib/*. Top-level pages are reflected in
// the URL path (so refresh restores the page); sub-state (open item, wizard step)
// stays in memory. A page may claim the device Back button via `navBack` (close a
// modal / step back) before the app navigates away.
import React, { useEffect, useRef, useState } from 'react';
import { getUser, clearAuth, api, onAuthChange } from './api.js';
import { isUnsavedDirty } from './hooks.js';
import { pathForView, viewForPath, hasPriv, isAdminRole } from './lib/constants.js';
import { sheinSectionsFor } from './lib/sheinPage.js';
import { clearQuery, writeParam } from './lib/urlstate.js';
import { setMarkupPct } from './lib/config.js';
import { onAppUpdated } from './lib/chunkLoad.js';
import { AppUpdatedBar } from './components/AppUpdatedBar.jsx';
import { Auth, ForcedPasswordChange } from './screens/Auth.jsx';
import { Home } from './screens/Home.jsx';
import { CheckAccess } from './screens/CheckAccess.jsx';
import { Settings } from './screens/Settings.jsx';
import { MergeTools } from './screens/MergeTools.jsx';
import { Receiving } from './screens/Receiving.jsx';
import { BatchPage } from './screens/BatchPage.jsx';
import { PreSell } from './screens/PreSell.jsx';
import { Inventory } from './screens/Inventory.jsx';
import { PHTeamApp, PHGrid } from './screens/PHTeam.jsx';
import { EbayListings } from './screens/EbayListings.jsx';
import { StockxListings } from './screens/StockxListings.jsx';
import { PoizonOrders } from './screens/PoizonOrders.jsx';
import { KicksCrew } from './screens/KicksCrew.jsx';
import { Shein } from './screens/Shein.jsx';
import { NoBoxHub } from './screens/NoBoxHub.jsx';
import { ItemCosts } from './screens/ItemCosts.jsx';
import { BoxLabels } from './screens/BoxLabels.jsx';
import { Inbound } from './screens/Inbound.jsx';
import { BoxStock } from './screens/BoxStock.jsx';
import { StockCheck } from './screens/StockCheck.jsx';
import { MyScans } from './screens/MyScans.jsx';
import { StatusScanPage } from './screens/StatusScanPage.jsx';
import { ScanOut } from './screens/ScanOut.jsx';
import { MoveShoe } from './screens/MoveShoe.jsx';
import { RescaleRequestsReport } from './screens/RescaleRequests.jsx';
import { ShelvePage } from './screens/ShelvePage.jsx';
import { LocateShoe } from './screens/LocateShoe.jsx';
import { InstoreListing } from './screens/InstoreListing.jsx';
import { PayoutCalculator } from './screens/PayoutCalculator.jsx';
import { BuyCarts } from './screens/BuyCarts.jsx';
import { Advisor } from './components/Advisor.jsx';
import { SoftKeypad, isTouchDevice } from './components/SoftKeypad.jsx';
import { ExistingStock } from './screens/ExistingStock.jsx';
import { SupplierApp } from './screens/SupplierApp.jsx';
import { Reconciliation } from './screens/Reconciliation.jsx';
import { Sop } from './screens/Sop.jsx';
import { DeletedItems } from './screens/DeletedItems.jsx';
import { OnlineOrders } from './screens/OnlineOrders.jsx';
import { BuyLog } from './screens/BuyLog.jsx';
import { Expected } from './screens/Expected.jsx';
import { TrackingDuplicates } from './screens/TrackingDuplicates.jsx';
import { Undelivered } from './screens/Undelivered.jsx';
import { IiExport } from './screens/IiExport.jsx';
import { Recount } from './screens/Recount.jsx';
import { Restock } from './screens/Restock.jsx';
import { LostPackages } from './screens/LostPackages.jsx';
import { Cancellations } from './screens/Cancellations.jsx';
import { InboundIssues } from './screens/InboundIssues.jsx';
import { movedManifestUrl } from './lib/manifestReports.js';
import { Receipts } from './screens/Receipts.jsx';
import { OrderEmailFinder } from './screens/OrderEmailFinder.jsx';
import { SoldPairs } from './screens/SoldPairs.jsx';
import { OrderLedger } from './screens/OrderLedger.jsx';
import { OrdersToShip } from './screens/OrdersToShip.jsx';
import { SgDaily } from './screens/SgDaily.jsx';
import { PresellListings } from './screens/PresellListings.jsx';
import { AliasCross } from './screens/AliasCross.jsx';
import { VinStock } from './screens/VinStock.jsx';

// The supplier scan-out portal is served on the `supplier.` subdomain. This is a
// UX/branding branch only — the real boundary is server-side (every /api/po/*
// endpoint scopes a supplier to their own POs). Never trust the hostname for authz.
const SUPPLIER_HOST = typeof window !== 'undefined' && /^supplier\./i.test(window.location.hostname);
const isPrivilegedRole = (r) => r === 'admin' || r === 'superadmin';

export default function App() {
  const [user, setUserState] = useState(getUser);
  const [appUpdated, setAppUpdated] = useState(false);
  // Initial page comes from the URL (so refreshing /inventory stays on Inventory).
  const [view, setView] = useState(() => viewForPath(window.location.pathname));
  // Superadmin only: when true we render the PH-team workspace (PHTeamApp, which
  // owns the /ph/* routes). ph_team is always in it; superadmin toggles in/out.
  const [phMode, setPhMode] = useState(() => window.location.pathname.startsWith('/ph'));
  const [openVin, setOpenVin] = useState(null); // VIN to open in Inventory detail (cross-nav)
  // Multi-box: when set, Receiving runs in "add a box to this open batch" mode.
  const [batchContext, setBatchContext] = useState(null);
  const [batchReturnId, setBatchReturnId] = useState(null); // reopen this batch on return to Batches
  const navBack = useRef(null);              // current page sets its internal back handler here
  const appRef = useRef({ view, user });
  appRef.current = { view, user };

  function onAuthed(u) {
    setUserState(u);
    // PH users (and superadmin deep-linking into /ph/*) route under /ph/* inside
    // PHTeamApp, which reads the URL itself — don't rewrite it or we'd clobber the link.
    if (u.role === 'ph_team' || u.role === 'supplier') return;
    if (u.role === 'superadmin' && window.location.pathname.startsWith('/ph')) { setPhMode(true); return; }
    // Honor a deep link the user landed on before signing in (e.g. /inventory).
    const v = viewForPath(window.location.pathname);
    setView(v);
    // Only normalise an UNKNOWN path to home. A known one is kept exactly as landed —
    // its query (?po=, ?sku=, ?vin=) and Locations' drill path are the page's own
    // state, and rewriting to the bare path here threw them away on sign-in.
    if (v === 'home') window.history.replaceState(null, '', pathForView(v));
  }
  function signOut() { clearAuth(); setUserState(null); setView('home'); window.history.replaceState(null, '', '/'); }
  // Other tabs of this browser share the sign-in (src/api.js): signed out of this session in
  // another tab → signed out here too; signed in elsewhere while this tab sits on the sign-in
  // screen → in, without typing it again.
  const authRef = useRef({ onAuthed, signOut });
  authRef.current = { onAuthed, signOut };
  useEffect(() => onAuthChange((u) => {
    if (!u) { if (appRef.current.user) authRef.current.signOut(); }
    else if (!appRef.current.user) authRef.current.onAuthed(u);
  }), []);

  // Load app-wide settings (price margin) once signed in, so "GI + N%" labels and
  // Final-price math use the real configured value. Bump state to re-render after.
  const [, setCfgTick] = useState(0);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api.getSettings()
      .then((r) => { if (!cancelled && r?.priceMarkupPct != null) { setMarkupPct(r.priceMarkupPct); setCfgTick((t) => t + 1); } })
      .catch(() => { /* keep default 20% */ });
    return () => { cancelled = true; };
  }, [user]);

  // Keep the URL in sync with the page so refresh restores it and the browser
  // Back/Forward buttons move between pages. A modal or wizard step still
  // consumes Back first (via navBack) so Back closes it instead of leaving.
  useEffect(() => {
    if (!user) return undefined;
    const onPop = () => {
      // Let the page handle Back internally first (close a modal, step back a
      // wizard) — that keeps you on the page, so no "lose changes" prompt.
      // Re-pushing the current path must PRESERVE the query string — screens keep
      // their restorable state there (?sku=…), and dropping it would blank the page
      // the moment Back is cancelled.
      const here = () => pathForView(appRef.current.view) + window.location.search;
      const back = navBack.current;
      if (back && back()) {
        window.history.pushState(null, '', here());
        return;
      }
      // Back would now leave the page — if there's unsaved data, confirm first.
      if (isUnsavedDirty() && !window.confirm('You have unsaved changes. Leave this page and lose them?')) {
        window.history.pushState(null, '', here());
        return;
      }
      // Keep superadmin's PH-workspace flag in sync with the URL (PHTeamApp handles
      // its own /ph/* subpages; here we only toggle in/out of the workspace).
      setPhMode(window.location.pathname.startsWith('/ph'));
      setView(viewForPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [user]);

  // A React.lazy component (the camera) that 404s after a deploy fails inside Suspense,
  // where there is no catch site to put a message in — so the app itself has to say it.
  // Deliberately not an auto-reload: Receiving and the counting screens hold work that
  // hasn't been saved, and throwing it away to fix a camera is a bad trade.
  //
  // MUST live up here with the other hooks: `if (!user) return <Auth/>` is below, so a
  // hook after it is skipped on the login screen and runs once signed in — React counts
  // that as a different component and throws.
  useEffect(() => onAppUpdated(() => setAppUpdated(true)), []);

  if (!user) return <Auth onAuthed={onAuthed} />;
  // Signed in with an admin-issued temp password → force a change before anything else
  // (the server also rejects role-gated calls with 428 until this is done).
  if (user.mustChange) return <ForcedPasswordChange user={user} onChanged={onAuthed} onSignOut={signOut} />;

  // The advisor rides along on every staff screen, attached here rather than in each of
  // the twenty-five screens below — and, since 2026-08-26, on the supplier portal too,
  // where it is a much narrower thing: three tools, its own prompt, and results
  // projected down to counts (see api/advisor/ask.js). Still absent from the two
  // returns above it — Auth and the forced password change are pre-auth.
  // The on-screen keypad rides on every staff screen of a touch device (a paired
  // Bluetooth scanner hides the phone's own keyboard everywhere, not just on Receiving).
  // Off by preference; never on a desktop, where the real keyboard is right there.
  const withAdvisor = (screen) => (<>{appUpdated && <AppUpdatedBar />}{screen}<Advisor user={user} />{isTouchDevice() && <SoftKeypad />}</>);

  const enterPh = () => { setPhMode(true); if (window.location.pathname !== '/ph') window.history.pushState(null, '', '/ph'); };
  const exitPh = () => { setPhMode(false); window.history.pushState(null, '', pathForView('home')); setView('home'); };

  // PH Team users get their own home (New Inventory / Rescale Stock reports, etc.).
  // Superadmin reuses the same workspace when they've entered PH mode; exitPh takes
  // them back to the main admin home.
  // Suppliers only ever see the scan-out portal (any host).
  if (user.role === 'supplier') return withAdvisor(<SupplierApp user={user} onSignOut={signOut} />);
  // On the supplier subdomain, staff don't belong — admins pass through for oversight,
  // everyone else is pointed at the main site.
  if (SUPPLIER_HOST) {
    if (isPrivilegedRole(user.role)) return withAdvisor(<SupplierApp user={user} onSignOut={signOut} />);
    return (
      <div className="app"><div className="wrap-narrow"><div className="card empty-state">
        This portal is for suppliers. Staff — please use <a href="https://stickballman12.com">stickballman12.com</a>.
        <div style={{ marginTop: 12 }}><button className="btn ghost" onClick={signOut}>Sign out</button></div>
      </div></div></div>
    );
  }

  if (user.role === 'ph_team') return withAdvisor(<PHTeamApp user={user} onSignOut={signOut} />);
  if (user.role === 'superadmin' && phMode) return withAdvisor(<PHTeamApp user={user} onSignOut={signOut} onExit={exitPh} />);

  const go = (v, query = null) => {
    setView(v);
    // Changing page drops the old page's query — another screen's ?sku= is meaningless
    // and would read as state that failed to load.
    if (window.location.pathname !== pathForView(v)) window.history.pushState(null, '', pathForView(v));
    else clearQuery();
    // …unless the caller is opening the page in a specific state (an attention card
    // that lands on Batches already filtered to "needs audit").
    if (query) for (const [k, val] of Object.entries(query)) writeParam(k, val);
  };
  const openItem = (vin) => { setOpenVin(vin); go('inventory'); };
  // Jump straight from "batch saved, but this PO is 2 short" into that PO's report.
  // go() lands on /reconcile and clears the query, so the ?po= is written after.
  const openReconcile = (poId) => { setBatchContext(null); go('reconcile'); writeParam('po', poId); };
  // Inventory → Costs with the shoe already searched, the same way (go clears the query).
  const openCosts = (q) => { go('costs'); writeParam('q', q); };
  if (view === 'receiving') return withAdvisor(<Receiving user={user} navBack={navBack} batchContext={batchContext} onBatchDone={() => { setBatchContext(null); go('batches'); }} onOpenItem={openItem} onOpenReconcile={openReconcile} onHome={() => { setBatchContext(null); go('home'); }} onSignOut={signOut} />);
  // Pre-sell lives with the warehouse, not PH: the team holding the shipment is the one
  // that knows which pairs an order covers. PH's part comes after freeing, on New Inventory.
  if (view === 'restock') return withAdvisor(<Restock onHome={() => go('home')} onSignOut={signOut} buyingPath="/buy-carts" />);
  if (view === 'expected') return withAdvisor(<Expected onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'inbound') return withAdvisor(<Inbound onHome={() => go('home')} onSignOut={signOut}
    onOpenPo={openReconcile} />);
  if (view === 'presell') return withAdvisor(<PreSell onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'rescale') return withAdvisor(<Receiving mode="rescale" user={user} navBack={navBack} onOpenItem={openItem} onHome={() => go('home')} onSignOut={signOut} />);
  // In-store buying: admin/warehouse only. ph_team never reaches here (they short-
  // circuit to PHTeamApp above), so the normal Home/router already gates it.
  if (view === 'instore') return withAdvisor(<Receiving mode="instore" user={user} navBack={navBack} onOpenItem={openItem} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'instore-listing') return withAdvisor(<InstoreListing onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'payout') return withAdvisor(<PayoutCalculator user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // Buying requests. Reachable by warehouse/PH (who approve), the gift card
  // desk (who release) and the auditor (who close) — four jobs, one screen.
  if (view === 'buy-carts') return withAdvisor(<BuyCarts user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // Existing (old) stock: same admin/warehouse gate as in-store — ph_team short-
  // circuits to PHTeamApp above and never reaches this router.
  if (view === 'existing-stock') return withAdvisor(<ExistingStock navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  // `box` is set when continuing an EXISTING pending box; absent = add a new one.
  if (view === 'batches') return withAdvisor(<BatchPage initialBatchId={batchReturnId} onAddBox={(batch, box = null) => { setBatchContext({ ...batch, box }); setBatchReturnId(batch.id); go('receiving'); }} onOpenItem={openItem} onOpenPo={openReconcile} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'inventory') return withAdvisor(<Inventory navBack={navBack} openVin={openVin} onConsumedVin={() => setOpenVin(null)} onOpenCosts={openCosts} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'report') return withAdvisor(<PHGrid user={user} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'deleted') return withAdvisor(<DeletedItems onHome={() => go('home')} onSignOut={signOut} />);
  // PH records online orders; the warehouse reads what is on its way and counts it in.
  // The Buy Log: a supplier's declared buys from a store with no receipt (PH records the payments).
  if (view === 'buy-log') return withAdvisor(<BuyLog user={user} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'online-orders') return withAdvisor(<OnlineOrders user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // The duplicate tracking number log — warehouse reads, admin closes entries.
  if (view === 'undelivered') return withAdvisor(<Undelivered onHome={() => go('home')} onSignOut={signOut} />);
  // II Export — admins only (the file carries every pair's cost); the API refuses anyone else too.
  if (view === 'ii-export') return isAdminRole(user.role)
    ? withAdvisor(<IiExport user={user} onHome={() => go('home')} onSignOut={signOut} />)
    : <Home user={user} onPick={go} onSignOut={signOut} />;
  // Lost Package Tracker Tool — admins here (ph_team has it at /ph/lost-packages); the API refuses anyone else.
  if (view === 'lost-packages') return isAdminRole(user.role)
    ? withAdvisor(<LostPackages onHome={() => go('home')} onSignOut={signOut} />)
    : <Home user={user} onPick={go} onSignOut={signOut} />;
  if (view === 'cancellations') return withAdvisor(<Cancellations onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'inbound-issues') return withAdvisor(<InboundIssues onHome={() => go('home')} onSignOut={signOut} />);
  // The Manifest Discrepancies page is part of Inbound Issues now: an old link lands there.
  if (view === 'manifest-reports') { window.location.replace(movedManifestUrl(window.location.pathname, window.location.search)); return null; }
  if (view === 'dup-tracking') return withAdvisor(<TrackingDuplicates user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // Store receipts the mailbox sweep filed (receipts.md).
  if (view === 'receipts') return withAdvisor(<Receipts user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // Order Email Finder — admins only (it reads the order mailboxes); the API refuses anyone else too.
  if (view === 'order-email-finder') return isAdminRole(user.role)
    ? withAdvisor(<OrderEmailFinder onHome={() => go('home')} onSignOut={signOut} />)
    : <Home user={user} onPick={go} onSignOut={signOut} />;
  // Pairs listed straight to Alias + StockX from a scan — never inventory (presell-listings.md).
  // eBay (admin + superadmin): the PH workspace's eBay page, reachable from the admin app.
  // SHEIN: one page; which sections show depends on who it is (sheinPage.js). The endpoints refuse anyone else.
  if (view === 'shein' && sheinSectionsFor(user).length) return withAdvisor(<Shein user={user} base="/shein" onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'ebay' && (isPrivilegedRole(user.role) || hasPriv(user, 'connect_integrations'))) return withAdvisor(<EbayListings user={user} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'poizon' && isPrivilegedRole(user.role)) return withAdvisor(<PoizonOrders onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'kickscrew' && isPrivilegedRole(user.role)) return withAdvisor(<KicksCrew user={user} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'stockx-listings' && isPrivilegedRole(user.role)) return withAdvisor(<StockxListings onHome={() => go('home')} onSignOut={signOut} isAdmin />);
  if (view === 'alias-cross') return withAdvisor(<AliasCross onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'presell-listings') return withAdvisor(<PresellListings onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'vin-stock') return withAdvisor(<VinStock onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'access') return withAdvisor(<CheckAccess user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // Admins only, gated HERE as well as on the server (page-guide QA, 2026-12-28): any signed-in
  // account may READ the settings, so a warehouse account that typed /settings got the forms,
  // and every Save answered 403.
  if (view === 'settings') return withAdvisor(isPrivilegedRole(user.role)
    ? <Settings onHome={() => go('home')} onSignOut={signOut} />
    : <Home user={user} onPick={go} onSignOut={signOut} />);
  // Superadmin only, and gated HERE as well as on the server: an admin who types /merge
  // gets the home page, not a tool whose buttons would 403 halfway through.
  if (view === 'merge') return withAdvisor(user.role === 'superadmin'
    ? <MergeTools onHome={() => go('home')} onSignOut={signOut} />
    : <Home user={user} onPick={go} onSignOut={signOut} />);
  if (view === 'nobox') return withAdvisor(<NoBoxHub user={user} onHome={() => go('home')} onSignOut={signOut} />);
  // Replacement box labels — admin/warehouse (ph_team short-circuits to PHTeamApp above).
  if (view === 'costs') return withAdvisor(<ItemCosts onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'box-labels') return withAdvisor(<BoxLabels navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'sg-check') return withAdvisor(<SgDaily onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'sold-pairs') return withAdvisor(<SoldPairs onHome={() => go('home')} onSignOut={signOut} />);
  // Order Ledger — admins only as a page (the API also answers warehouse and PH).
  if (view === 'order-ledger') return isAdminRole(user.role)
    ? withAdvisor(<OrderLedger onHome={() => go('home')} onSignOut={signOut} />)
    : <Home user={user} onPick={go} onSignOut={signOut} />;
  // Orders to Ship: warehouse + admin (the API refuses everyone else).
  if (view === 'orders-to-ship') return withAdvisor(<OrdersToShip user={user} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'stock-check') return withAdvisor(<StockCheck onMyScans={() => go('my-scans')} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'my-scans') return withAdvisor(<MyScans user={user} onStockCheck={() => go('stock-check')} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'box-stock') return withAdvisor(<BoxStock onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'move-shoe') return withAdvisor(<MoveShoe user={user} navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'scan-out') return withAdvisor(<ScanOut user={user} navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'sold') return withAdvisor(<StatusScanPage target="sold" navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'shipped') return withAdvisor(<StatusScanPage target="shipped" navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'rescalereq') return withAdvisor(<RescaleRequestsReport canAudit showPricing={user.role !== 'warehouse'} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'recount') return withAdvisor(<Recount user={user} navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'shelve') return withAdvisor(<ShelvePage navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'locations') return withAdvisor(<LocateShoe onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'reconcile') return withAdvisor(<Reconciliation canReconcile={user.role === 'warehouse' || isPrivilegedRole(user.role)} showDropoff={isPrivilegedRole(user.role)} onHome={() => go('home')} onSignOut={signOut} />);
  if (view === 'sop') return withAdvisor(<Sop user={user} navBack={navBack} onHome={() => go('home')} onSignOut={signOut} />);
  return withAdvisor(<Home user={user} onPick={(v, query) => { setBatchContext(null); if (v === 'ph') return enterPh(); go(v, query); }} onSignOut={signOut} />);
}
