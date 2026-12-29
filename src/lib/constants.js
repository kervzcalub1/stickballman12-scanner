// App-wide constants: top-level routing, role labels, receiving domain lists,
// sync/home-card config, and small shared helpers.
import { isSheinPath } from './sheinPage.js';
import { CARD_WORDS } from './sheinWords.js';

// Top-level pages are reflected in the URL path so a refresh restores the page
// (and pages are linkable). Sub-state (open item, wizard step) stays in memory.
export const ROUTES = ['receiving', 'inbound', 'expected', 'presell', 'alias-cross', 'rescale', 'instore', 'instore-listing', 'existing-stock', 'batches', 'inventory', 'report', 'access', 'settings', 'nobox', 'box-labels', 'box-stock', 'costs', 'payout', 'buy-carts', 'scan-out', 'sold', 'shipped', 'rescalereq', 'shelve', 'locations', 'reconcile', 'sop', 'deleted', 'vin-stock', 'merge', 'online-orders', 'buy-log', 'undelivered', 'dup-tracking', 'receipts', 'presell-listings', 'ebay', 'stockx-listings', 'poizon', 'kickscrew', 'shein', 'cancellations', 'inbound-issues', 'manifest-reports', 'stock-check', 'my-scans', 'lost-packages', 'ii-export', 'restock', 'recount', 'order-email-finder', 'sold-pairs', 'move-shoe', 'sg-check', 'order-ledger', 'orders-to-ship'];
// No Box lives at /no-box (and /no-box/box-swap, /no-box/print-box-labels — no-box.md);
// the old /nobox still opens it.
const PATH_ALIAS = { nobox: 'no-box' };
export const pathForView = (v) => (v && v !== 'home' ? `/${PATH_ALIAS[v] || v}` : '/');
export const viewForPath = (p) => {
  // The SHEIN page, and the old pages it replaced, in either workspace's spelling (sheinPage.js).
  if (isSheinPath(p)) return 'shein';
  const raw = String(p || '/').replace(/^\/+|\/+$/g, '').split('/')[0];
  const seg = Object.keys(PATH_ALIAS).find((k) => PATH_ALIAS[k] === raw) || raw;
  return ROUTES.includes(seg) ? seg : 'home';
};

// `supplier` is deliberately absent: that role never reaches these screens (it has its
// own portal), and on the buying-cart screens the word for that person is "Buyer".
export const ROLE_LABEL = { admin: 'Admin', superadmin: 'Super Admin', warehouse: 'Warehouse', ph_team: 'PH Team' };
export const roleLabel = (r) => ROLE_LABEL[r] || r;
// Admin-level roles: the env `admin` and env `superadmin` accounts. Superadmin
// additionally sees the PH-team workspace (see App.jsx / Home.jsx).
export const isAdminRole = (r) => r === 'admin' || r === 'superadmin';

export const SUPPLIERS = ['Sunny', 'Nike', 'Foot Locker', 'DTLR', 'Snipes', 'Champs', 'Finish Line', 'Shoe Palace'];

// Shelf-location areas (mirrors api/_lib/locations.js prefix map). The SITE of a shelf is not
// a constant any more: it is a saved warehouse location (`inbound_sites`, useInboundSites()).
export const LOCATION_AREAS = ['Warehouse Rows', 'Pods', 'Office Space', 'Basement Space'];

// Why in-hand stock is being re-scaled (no shipment). Stored on the batch.
export const RESCALE_REASONS = [
  ['returned', 'Returned'],
  ['relisting', 'Re-listing'],
  ['recount', 'Recount / found stock'],
  ['transfer', 'Transfer'],
  ['other', 'Other'],
];

// Shipment-level problems, recorded on the Issues step and kept on `shipment_issues`.
// The list is the one the floor asked for (2026-09-15): what was wrong with the PACKAGE
// as it arrived, before a single pair is judged. `note` is the free-text "key notes"
// box on the same step — anything unusual that isn't one of the named problems —
// stored as an issue row so it shows everywhere the issues do.
export const ISSUE_TYPES = [
  ['damaged_package', 'Package arrived damaged'],
  ['boxes_damaged', 'Shoe boxes damaged'],
  ['ripped', 'Package ripped open'],
  ['tampered', 'Merchandise appears removed / tampered with'],
  ['missing_item', 'Item appears to be missing'],
  ['missing_boxes', 'Missing boxes (parcels)'],
  // A pair that came without its shoe box — recorded for every Box swap pair (no-box.md).
  ['box_missing', 'Shoe box missing'],
  // The usual Box swap reason (Brent, 2026-11-04): bought and delivered with no lid on the box.
  ['box_no_lid', 'Shoe box has no lid'],
  ['shortfall', 'Short count (expected vs received)'],
  ['improperly_packed', 'Supplier packed it improperly'],
  ['mismatched', 'Mismatched shoe'],
  // A pair that is itself bad — Step 4 then asks WHICH pair (inbound-issues.md, 2026-12-09).
  ['damaged_pair', 'Damaged / stained / discoloured pair'],
  ['stolen', 'Stolen package'],
  ['other', 'Other'],
];
export const issueTypeLabel = (t) => (
  t === 'note' ? 'Key note' : t === 'no_box' ? 'No box' : t === 'online_order' ? 'Doesn’t match the online order'
    : (ISSUE_TYPES.find(([k]) => k === t) || [])[1] || String(t || 'Issue')
);

// Per-unit defect types flagged on the receiving Review screen (V6 Feature 4).
// Each flagged issue picks one of these; stored on the unit's 'issue' event.
// Flagging 'no_box' also forces the unit's STATUS to no_box on commit (same end
// state as the per-shoe box-status toggle) — see api/batches/commit.js.
export const DEFECT_TYPES = [
  ['crease', 'Crease'],
  ['dirty', 'Dirty / stained'],
  ['yellowing', 'Yellowing'],
  ['glue', 'Glue / factory defect'],
  ['missing_insole', 'Missing insole'],
  ['damaged_box', 'Damaged box'],
  ['no_box', 'No box'],
  ['wrong_item', 'Wrong item / mismatch'],
  ['other', 'Other'],
];

// Reasons PH flags a SKU for the warehouse to recount / rescan.
export const REQUEST_REASONS = [['mismatch', 'Mismatch'], ['quantity', 'Quantity mismatch'], ['recount', 'Recount'], ['returned', 'Returned'], ['relisting', 'Re-listing'], ['other', 'Other']];

// PH-Team sync indicators (Intelligent Inventory + Alias / StockX / Shopify).
export const SYNC_FIELDS = [
  ['added_to_intel_inv', 'II', 'Intelligent Inventory'],
  ['synced_alias', 'AL', 'Alias'],
  ['synced_stockx', 'SX', 'StockX'],
  ['synced_shopify', 'SH', 'Shopify'],
];

// Which badges a given home-card key shows. The four store badges (II/AL/SX/SH)
// go on the listing card; the others on their matching card.
// Store-sync backlog. Toned `info` (neutral) rather than amber: these are a standing
// workload that's essentially never zero, and four permanent amber chips drown out the
// episodic queues (No box / To reconcile) that actually want a response today.
export const SYNC_BADGES = (c) => [
  ['II', c.not_ii, 'info'], ['AL', c.not_alias, 'info'],
  ['SX', c.not_stockx, 'info'], ['SH', c.not_shopify, 'info'],
];
export function homeCardBadges(key, c) {
  if (!c) return [];
  if (key === 'report') return SYNC_BADGES(c);
  // Pairs we hold with no location on record (shelving retired 2026-12-18; was "Needs shelf").
  if (key === 'inventory') return [['Unknown location', c.unknown_location]];
  if (key === 'nobox') return [['No box', c.no_box], ['Box swap', c.box_swap]];
  if (key === 'costs') return [['No cost', c.missing_cost]];
  // Shipments received without a manifest that nobody has audited yet.
  if (key === 'batches') return [['Audit', c.batches_to_audit]];
  if (key === 'rescale') return [['Restock', c.restock_pending]];
  // Pre-sell units still waiting for somebody to say which orders they cover. Amber:
  // nothing on that shipment can be listed until the question is answered.
  if (key === 'presell') return [['To work', c.presell_pending]];
  if (key === 'instore-listing') return [['Not listed', c.instore_unlisted]];
  if (key === 'rescalereq') return [['Pending', c.rescale_requests], ['Done', c.rescale_requests_audited, 'ok']];
  // Two states, two tones: 'To reconcile' (amber) = intake finished and a human has to
  // decide something; 'Receiving' (neutral info) = arrived, still being scanned in. Both
  // hide at 0, so the card still tells you a PO is in flight without dressing it as a chore.
  if (key === 'reconcile') return [['To reconcile', c.po_to_reconcile], ['Receiving', c.po_receiving, 'info']];
  // A supplier is packed and waiting on us to buy labels — nothing on their side moves
  // until somebody here acts, so it belongs on the order list's own card.
  if (key === 'po') return [['Labels requested', c.po_labels_requested]];
  // Logged duplicates nobody has decided about yet.
  if (key === 'dup-tracking') return [['Open', c.dup_tracking_open]];
  // Inbound issues: amber = nobody has taken it / the floor has a job on it; the rest is
  // PH's work in progress, neutral.
  if (key === 'inbound-issues') return [['New', c.inbound_issues_new], ['Urgent', c.manifest_reports_new], ['Warehouse to-do', c.inbound_issues_warehouse], ['Open', c.inbound_issues_open, 'info']];
  // Empty shoe boxes. "On hand" is stock, not a chore, so it reads as neutral info; only
  // the ones still to put away are amber. Both hide at 0, which is most days.
  if (key === 'box-stock') return [['On hand', c.boxes_on_hand, 'info']];
  return [];
}

// Home is grouped by the JOB, daily floor work first: Receiving → Shelves & Stock →
// Boxes + Sell & Ship → On the way → Buying & In-Store, then the admin sections, with
// Setup & Help last. Every card shows its title only; `sub` is the hover/long-press
// text (title attribute) — on 2026-11-13 the owner found the old page (46 cards, a
// 13-card "Receiving" drawer, a truncated sentence on every card) too hard to read.
// `adminOnly` sections show for admin + superadmin; `superOnly` for superadmin only.
// A section of 3 cards or fewer takes half the width on a wide screen, so the short
// ones are ordered in PAIRS (Boxes | Sell & Ship, Marketplaces | Administration).
// `accent` picks the section's colour token (see [data-accent] in styles.css) — it only
// affects the card rail + icon hue, so an unknown/absent value just falls back to blue.
export const HOME_SECTIONS = [
  { title: 'Receiving', accent: 'shipping', cards: [
    { key: 'receiving', icon: '📥', title: 'Receive New', sub: 'Scan a new shipment into a batch' },
    { key: 'batches', icon: '🗃️', title: 'Batches', sub: 'Open & past batches — add boxes, track progress' },
    { key: 'my-scans', icon: '🧾', title: 'My Scans', sub: 'Every pair you received, with the shipment it came in on — or anyone else’s. Stock Check scans and counts too. CSV and PDF reports' },
    { key: 'vin-stock', icon: '🏷️', title: '1ID Stickers', sub: 'Print blank 1ID stickers in bulk so intake never waits on a printer' },
    { key: 'reconcile', icon: '✅', title: 'PO Reconciliation', sub: 'Received vs. supplier manifest — flag & report discrepancies' },
    { key: 'presell', icon: '🔖', title: 'Pre-sell', sub: 'Shipments sold before they landed — say how many each order covers, then free the rest for listing' },
    // A problem recorded at receiving is a CASE the PH team owns until it's resolved
    // (inbound-issues.md) — here so the floor can report one later and see its jobs.
    // The parcel's own paper says 4 pairs, the box holds 2: reported with photos, PH told at once.
    { key: 'inbound-issues', icon: '⚠️', title: 'Inbound Issues', sub: 'Damaged, short or wrong deliveries, or a manifest that doesn’t match the box — report it here; supplier orders and online orders are kept apart' },
    { key: 'costs', icon: '💵', title: 'Costs', sub: 'Fill in what a pair cost when the supplier left it off the manifest' },
  ] },
  { title: 'Shelves & Stock', accent: 'orders', cards: [
    // Shelve / Put-away (`shelve`) has NO Home card since 2026-12-18 (owner): after the recount a
    // pair is kept by LOCATION, not by shelf, and Move Shoe is how its location changes. The page
    // still opens at /shelve, and Inventory's "Move to shelf" still works.
    { key: 'move-shoe', icon: '🚚', title: 'Move Shoe', sub: 'Move pairs to another location: pick where they are going, scan each sticker — saved at once, with Undo' },
    { key: 'locations', icon: '🗺️', title: 'Locate Shoe', sub: 'Find which location a shoe is at, and see the pairs at each location' },
    // The full warehouse count (recount.md): pick the location, then scan every pair's sticker.
    { key: 'recount', icon: '🧮', title: 'Recount', sub: 'The full warehouse count: pick where you are counting, scan the sticker on every pair and check it is the right shoe' },
    // Count Existing Stock (`existing-stock`) has NO Home card since 2026-12-17 (owner): it was a
    // one-off job (647 pairs, almost all Aug–Sep 2026) and the Recount now takes in an old pair
    // the same way (blank sticker, then the box). The page still opens at /existing-stock — its
    // "Counted old stock" list + Shopify check stay in use until the Stock page takes them over;
    // the Recount's Progress tab links to it.
    { key: 'inventory', icon: '🔎', title: 'Inventory', sub: 'Search, scan & print labels' },
    // Admins here; the PH team has it at /ph/ii-export (ii-export.md). Not a warehouse job.
    { key: 'ii-export', icon: '📤', title: 'II Export', sub: 'Enter every shoe we hold in Intelligent Inventory by hand: take a shoe, it is locked to you, today’s prices are pulled, mark it done', adminOnly: true },
    // Scan anything, get one answer — and count a size against Shopify (inventory.md).
    { key: 'stock-check', icon: '🔢', title: 'Stock Check', sub: 'Scan a box: how many Shopify has in that size. Scan a VIN: is this pair still in inventory. Then count a size' },
    // The day's Shopify orders, each sold pair next to our own record of it (sold-pairs.md).
    { key: 'sold-pairs', icon: '🧭', title: 'Sold Pairs', sub: 'The day’s Shopify orders — each sold pair with when it was inbounded, who inbounded it and its location. CSV' },
    // What Shopify orders have reserved, per size (order-ledger.md).
    { key: 'order-ledger', icon: '📒', title: 'Order Ledger', sub: 'Pairs on hand, pairs on orders and pairs available per size; orders to ship, and the orders that need a person', adminOnly: true },
    { key: 'rescale', icon: '♻️', title: 'Rescale Stock', sub: 'Re-scan in-hand stock (no shipment)' },
    { key: 'rescalereq', icon: '📨', title: 'Rescale Requests', sub: 'PH-flagged SKUs to recount / rescan' },
    { key: 'report', icon: '📊', title: 'Listings & Sync', sub: 'Store listings & sync status' },
    { key: 'deleted', icon: '🗑️', title: 'Deleted', sub: 'Pairs removed from inventory — search by SKU, history kept' },
  ] },
  { title: 'Boxes', accent: 'requests', cards: [
    { key: 'nobox', icon: '🚫', title: 'No Box / Not Ready', sub: 'Box swaps, and box labels for pairs bought without a box' },
    { key: 'box-labels', icon: '🏷️', title: 'Box Labels', sub: 'Replacement box label for a pair with no box — by VIN, UPC or SKU' },
    // Beside No Box on purpose: "is there a box for this?" is the question you ask
    // while standing over a pair that hasn't got one.
    { key: 'box-stock', icon: '🗃️', title: 'Empty Box Stock', sub: 'Spare shoe boxes on hand — find one that fits a pair' },
  ] },
  { title: 'Sell & Ship', accent: 'shipping', cards: [
    // One page in place of Mark Sold + Mark Shipped (2026-12-17, scan-out.md). Those two
    // pages still open at /sold and /shipped; they are no longer on Home.
    { key: 'scan-out', icon: '📦', title: 'Scan Out', sub: 'Scan the sticker on every pair that leaves — saved at once, with Undo' },
    // Every order with a pair still to ship, most urgent first, and the Cancelled order button (order-ledger.md).
    { key: 'orders-to-ship', icon: '🚚', title: 'Orders to Ship', sub: 'Every order waiting for its pair, the most urgent first. Tell the system here when an order was cancelled' },
    { key: 'sg-check', icon: '🧾', title: 'Stadium Goods Check', sub: 'See which Stadium Goods orders share a shoe and size with other platforms before the labels go out.' },
    { key: 'cancellations', icon: '🛑', title: 'Order Cancellations', sub: 'Orders sent to cancel — photo on Telegram, recorded with the shoe, by platform and day' },
  ] },
  { title: 'On the Way', accent: 'listing', cards: [
    { key: 'expected', icon: '📅', title: 'Expected This Week', sub: 'What is coming today and this week, by supplier and by online store' },
    { key: 'inbound', icon: '🚚', title: 'Inbound', sub: 'What is coming, from whom, and what has stopped moving — every box still on its way' },
    { key: 'online-orders', icon: '🛍️', title: 'Online Orders', sub: 'Shoes the PH team bought online — what is on its way, and count each parcel in when it lands' },
    { key: 'undelivered', icon: '📭', title: 'Undelivered Tracking', sub: 'PO and online-order parcels not delivered or received — untick the new ones, export CSV / PDF to chase' },
    { key: 'dup-tracking', icon: '🔁', title: 'Duplicate Tracking', sub: 'Packages received under a tracking number we already received — logged per supplier' },
    // `adminOnly` on a CARD: this section is shared with the warehouse, the tool is admin + PH.
    { key: 'lost-packages', icon: '🔎', title: 'Lost Package Tracker Tool', sub: 'Scan a month’s Order Updates sheet for orders never delivered, then ask FedEx / EasyPost about them', adminOnly: true },
  ] },
  { title: 'Buying & In-Store', accent: 'inventory', cards: [
    { key: 'instore', icon: '🛍️', title: 'In-Store Buying', sub: 'Scan pairs as you buy them at the store' },
    { key: 'instore-listing', icon: '🏷️', title: 'In-Store Listing', sub: 'Mark in-store buys listed to Alias/StockX/Shopify' },
    // Good sellers that are low or sold out, with what is already on the way (restock.md).
    { key: 'restock', icon: '🔁', title: 'Restock', sub: 'Shoes that sell well and are low or sold out — stock and sales per size, what is already on the way, and a list to buy' },
    { key: 'payout', icon: '🧮', title: 'Payout Calculator', sub: 'Cost after discounts vs. what Alias/StockX pay out — is this pair a buy?' },
    // `priv` = only drawn for an account holding one of the buying privileges.
    // NOT "Gift Card Buying", which named the funding and not the process: nobody
    // here is buying a gift card. A buyer asks to purchase stock, we approve it, the
    // desk funds them with cards to spend, they ship, we receive and reconcile.
    { key: 'buy-carts', icon: '🛒', title: 'Buying Requests', sub: 'Buyers ask, you approve, the desk funds the cards — then receipt, audit and reconcile', priv: true },
    { key: 'buy-log', icon: '🧾', title: 'Buy Log', sub: 'What a supplier bought from a store with no receipt — shoes, cost, payments, and what has arrived' },
    { key: 'receipts', icon: '🧾', title: 'Receipts', sub: 'Store receipts found in our order mailboxes — where each pair was bought, and by whom' },
    // Admin only: it lists any email carrying the words asked for (order-email-finder.md).
    { key: 'order-email-finder', icon: '📧', title: 'Order Email Finder', sub: 'Type or scan an order number — see the emails that carry it and what the receipt reader finds in each', adminOnly: true },
    { key: 'presell-listings', icon: '⚡', title: 'Pre-sell Listings', sub: 'Scan or type a SKU and list pairs straight to Alias + StockX — own stock, sales deduct, Telegram on every sale' },
    { key: 'alias-cross', icon: '🔀', title: 'Alias Cross-Listing', sub: 'One pair on Alias under several SKUs of the same shoe — a sale on one takes it down on the others' },
  ] },
  // The eBay account (docs/context/ebay-listings.md): the same page the PH workspace has
  // (listings, orders, sales report, reprice, coupons) — here so an ADMIN can reach it and
  // connect the account without the superadmin-only PH workspace.
  { title: 'Marketplaces', adminOnly: true, accent: 'listing', cards: [
    { key: 'ebay', privKey: 'connect_integrations', icon: '🛒', title: 'eBay', sub: 'Orders & late shipments, sales report (CSV), listings, reprice, coupons — and connect the account' },
    { key: 'stockx-listings', icon: '📈', title: 'StockX Listings', sub: 'Our StockX asks vs the Standard / Direct lowest ask — bulk reprice to the market, never under the floor' },
    { key: 'poizon', icon: '📦', title: 'POIZON', sub: 'Orders still to ship + a 4 × 6 pick list · cut prices above market + markup' },
    { key: 'kickscrew', icon: '👟', title: 'KicksCrew', sub: 'Our KicksCrew listings vs Shopify — oversell check, what is not listed, and list it' },
    // privKey: a warehouse account holding Connect integrations gets the two sections it may use (sheinPage.js).
    { key: 'shein', privKey: 'connect_integrations', icon: '🏷️', title: CARD_WORDS.title, sub: CARD_WORDS.sub },
  ] },
  { title: 'Administration', adminOnly: true, accent: 'orders', cards: [
    { key: 'access', privKey: 'manage_access', icon: '🔑', title: 'Check Access', sub: 'Approve, change role, reset password, or remove accounts' },
    { key: 'settings', icon: '⚙️', title: 'Settings', sub: 'Price margin % and other app-wide settings' },
  ] },
  { title: 'PH Team', superOnly: true, accent: 'requests', cards: [
    { key: 'ph', icon: '🧾', title: 'PH Team Workspace', sub: 'Open the PH pricing / listing pages (New Inventory, Rescale, Photos…)' },
  ] },
  // Superadmin only: both tools rewrite records other people rely on and neither can be
  // undone from the screen, so they sit a notch above the rest of Administration.
  { title: 'Superadmin', superOnly: true, accent: 'orders', cards: [
    { key: 'merge', icon: '🔗', title: 'Merge duplicates', sub: 'One supplier entered twice, or one inbound received as two batches — fold them together' },
  ] },
  // Last, and for everyone: the written procedures are a reference you go to
  // deliberately, not a queue, so they sit below the work rather than competing with it.
  // No badge, ever. (Count Existing Stock was here until 2026-12-16; it is stock work, so
  // it now sits in Shelves & Stock, after Recount.)
  { title: 'Setup & Help', accent: 'help', cards: [
    { key: 'sop', icon: '📖', title: 'SOP & Help', sub: 'Step-by-step procedures for every screen, searchable, plus FAQ' },
  ] },
];

// "Needs attention" strip on Home — a card only appears when its pending count is
// >0, linking to the screen that clears that queue. (from usePendingCounts)
// PRIVILEGES — permissions on top of a role, not roles of their own.
//
// The gift-card process needs three duties kept apart, but the people who hold them
// still have a day job: the card desk is a PH team member who ALSO does that, the
// auditor an admin who also does that. Modelling them as roles made them alternatives
// to being warehouse or PH, which is not how the floor works.
//
// This mirror of the server's list (api/_lib/buycart.js) exists so the UI can decide
// what to DRAW. It never decides what is allowed — every privileged action re-reads the
// set from the database, so a button drawn from a stale list simply answers 403.
export const PRIVILEGES = [
  { key: 'approve_buying', label: 'Approve buying requests', hint: 'Decide what company funds may be spent on' },
  { key: 'issue_gift_cards', label: 'Issue gift cards', hint: 'Record and release cards against an approved request' },
  { key: 'audit_buying', label: 'Audit + close transactions', hint: 'Account for the spend and close it out' },
  // The BUYER's side, and the only privilege a supplier can hold. Most suppliers only
  // ship us boxes; the ones who buy for the company are switched on one by one.
  { key: 'request_buying', label: 'Raise buying requests', hint: 'Buy stock for the company: list what to buy, get funded, send the receipt back', buyer: true },
  // The supplier's own Buy Log: what they bought from a store that gives no receipt (buy-log.md).
  { key: 'log_buys', label: 'Keep a buy log', hint: 'Declare what they bought for us from a store with no receipt: SKU, cost, pairs — compared with what we receive', buyer: true },
  // Pre-sell Listings on the supplier side (presell-listings.md → "Supplier side"): the supplier
  // lists their own pairs on our Alias + StockX accounts. Only a real admin grants it.
  { key: 'presell_listings', label: 'Pre-sell Listings', hint: 'List their own pairs straight to our Alias + StockX accounts, and see their own pre-sell stock, listings and sales', buyer: true, adminLevel: true },
  // The supplier's Low Stock gallery (restock.md): what sells well and is low or sold out, as photos.
  { key: 'see_restock', label: 'Low Stock gallery', hint: 'See the shoes that sell well and are low or sold out, as a photo gallery with the sizes to look for — no stock, sales or cost numbers', buyer: true },
  // Store orders: mark an order bought from several stores audited (received vs declared vs card).
  { key: 'audit_po', label: 'Audit store orders', hint: 'Check a store order’s pairs, receipts and card charges, then mark it audited', notBuying: true },
  // ADMIN TOOLS on top of a job (2026-10-27): the role — and so the dashboard — stays theirs.
  // Only a real admin grants or removes these two (`adminLevel`).
  { key: 'manage_access', label: 'Manage user access', hint: 'Open Check Access: approve sign-ups, change roles and privileges, link Telegram, reset passwords — on non-admin accounts; also change the purchasing criteria on the Payout Calculator', notBuying: true, adminLevel: true },
  { key: 'connect_integrations', label: 'Connect integrations', hint: 'Connect or disconnect SHEIN and eBay, and switch the SHEIN live sync', notBuying: true, adminLevel: true },
  // Not a permission — a call: @-mentioned on every PREMIUM shoe's card in the buying chat.
  { key: 'premium_ping', label: 'Tagged on premium shoes', hint: 'Mentioned by name on every premium shoe’s card in the buying Telegram chat (their Telegram must be linked)', notBuying: true },
];
export const PRIVILEGE_KEYS = PRIVILEGES.map((p) => p.key);
export const STAFF_PRIVILEGES = PRIVILEGES.filter((p) => !p.buyer);
export const BUYER_PRIVILEGES = PRIVILEGES.filter((p) => p.buyer);
export const privilegeLabel = (k) => (PRIVILEGES.find((p) => p.key === k) || {}).label || k;

// admin/superadmin hold every privilege implicitly, the same rule the server applies.
export const hasPriv = (user, key) =>
  isAdminRole(user?.role) || (Array.isArray(user?.privileges) && user.privileges.includes(key));
// Any of the STAFF duties — what draws the Buying Requests card on the staff homes.
// audit_po is not a buying duty, so holding only it draws no Buying Requests card.
export const hasAnyPriv = (user) => STAFF_PRIVILEGES.some((p) => !p.notBuying && hasPriv(user, p.key));

// Two tiers, because they ask for different things. `now` is a queue somebody is
// waiting on, and it clears in a day: a buyer stuck in a shop, a spend nobody has
// verified, a shipment that can't be listed until someone answers for it. `backlog` is
// standing work that is essentially never zero — pairs to shelve, costs to fill in. Seven
// amber tiles of the same size made 647 pairs-to-shelve look as urgent as one buyer
// waiting on approval, so the backlog is drawn as a quieter row underneath.
//
// `priv` = only drawn for an account holding that privilege. The counts are global, and
// a warehouse account with no buying duty was being shown "1584 Buying requests" it could
// neither open nor act on.
export const HOME_ATTENTION = [
  // Company money waiting on a person. Both ends of the buying process stall the same
  // way — a buyer stuck in a shop, or a spend nobody has verified.
  // Two rows, one destination — so they need an explicit `id`: `key` is the screen to
  // open, and using it as the React key too would collide and drop one of them.
  { id: 'carts-approve', key: 'buy-carts', label: 'Buying requests to approve', count: 'carts_to_approve', tier: 'now', priv: 'approve_buying' },
  { id: 'carts-audit', key: 'buy-carts', label: 'Spend to audit', count: 'carts_to_audit', tier: 'now', priv: 'audit_buying' },
  { key: 'reconcile', label: 'PO to reconcile', count: 'po_to_reconcile', tier: 'now' },
  { key: 'presell', label: 'Pre-sell to work', count: 'presell_pending', tier: 'now' },
  { key: 'rescalereq', label: 'Rescale requests', count: 'rescale_requests', tier: 'now' },
  // Inbound issues (inbound-issues.md): a job PH asked the floor to do (ship it back,
  // shelve it), and — for the oversight — problems nobody has taken yet.
  { id: 'inbound-task', key: 'inbound-issues', label: 'Inbound issue jobs', count: 'inbound_issues_warehouse', query: { view: 'warehouse' }, tier: 'now' },
  // `adminOnly`: the warehouse can't take a case, so for them it's not a to-do.
  { id: 'inbound-new', key: 'inbound-issues', label: 'Inbound issues not taken', count: 'inbound_issues_new', query: { view: 'open' }, tier: 'now', adminOnly: true },
  // Shipments received without a manifest and not yet signed off. `query` opens the
  // Batches page already filtered to them (Home writes it after go()).
  { id: 'batches-audit', key: 'batches', label: 'No manifest — audit', count: 'batches_to_audit', query: { audit: 'pending' }, tier: 'now' },
  // No "Needs shelf" chip since 2026-12-18: it led to Shelve / Put-away, which left Home with the
  // move to locations. The Inventory card still shows the count.
  { key: 'nobox', label: 'No box', count: 'no_box', tier: 'backlog' },
  { key: 'rescale', label: 'Restock', count: 'restock_pending', tier: 'backlog' },
  { key: 'costs', label: 'No cost on file', count: 'missing_cost', tier: 'backlog' },
];

// The jobs the floor does all day, as one-tap buttons above everything else. They
// are also cards further down (in their lifecycle section) — this row is a shortcut, not
// a second home for them. Scan out took the place of Mark sold + Mark shipped here on
// 2026-12-17, as it did among the cards (scan-out.md) — the first pass missed this row.
export const HOME_QUICK = [
  { key: 'receiving', label: 'Receive' },
  { key: 'move-shoe', label: 'Move shoe' },
  { key: 'scan-out', label: 'Scan out' },
];

// Total quantity across a [{qty}] size array (rescale reported vs actual).
export const sumQty = (arr) => (Array.isArray(arr) ? arr : []).reduce((n, s) => n + (Number(s.qty) || 0), 0);
