// Line icons for the Home navigation cards (replaces emoji). currentColor stroke,
// Feather/Lucide-style. Keyed by the home-card key. ~22px inside the icon tile.
import React from 'react';

const base = {
  width: '100%', height: '100%', viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
};

const PATHS = {
  // Reconcile — clipboard with a check
  reconcile: (<>
    <rect x="5" y="4" width="14" height="17" rx="2" />
    <path d="M9 4V3h6v1" />
    <path d="M8.5 13l2.5 2.5L16 10" />
  </>),
  // Check Access — a key
  access: (<>
    <circle cx="8" cy="16" r="5" />
    <path d="M11.5 12.5 20 4" />
    <path d="M16 8l2.5 2.5M18 6l2.5 2.5" />
  </>),
  // Receive New — download into a tray
  receiving: (<>
    <path d="M3 15v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3" />
    <path d="M12 3v9M8 9l4 4 4-4" />
  </>),
  // Batches — archive box
  batches: (<>
    <rect x="3" y="4" width="18" height="4" rx="1" />
    <path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8" />
    <path d="M10 12h4" />
  </>),
  // Rescale Stock — refresh
  rescale: (<>
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 4v5h-5" />
  </>),
  // Rescale Requests — envelope
  rescalereq: (<>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3.5 7l8.5 6 8.5-6" />
  </>),
  // No Box — package with a slash
  nobox: (<>
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <path d="M3.3 7 12 12l8.7-5M12 12v9" />
    <path d="M5 4.5l14 15" />
  </>),
  // Pre-sell — a bookmark/tag: this shipment is already spoken for, set aside rather
  // than up for sale. Deliberately not the dollar (that's Mark Sold, a different act:
  // these pairs have not shipped and may still be handed back).
  presell: (<>
    <path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4-6.5 4v-16a1 1 0 0 1 1-1z" />
    <path d="M9.5 8.5h5" />
  </>),
  // Mark Sold — dollar in a circle
  sold: (<>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v10" />
    <path d="M14.8 9.2A3 3 0 0 0 12 8c-1.7 0-3 1-3 2.2 0 1.3 1.3 1.8 3 1.8s3 .6 3 1.9S13.7 16 12 16a3 3 0 0 1-2.8-1.2" />
  </>),
  // Mark Shipped — truck
  shipped: (<>
    <rect x="2.5" y="6.5" width="11" height="9" rx="1" />
    <path d="M13.5 9.5H17l3.5 3.5v2.5h-7z" />
    <circle cx="6.5" cy="17.5" r="1.8" />
    <circle cx="16.5" cy="17.5" r="1.8" />
  </>),
  // Move Shoe — a box carried from one place to another
  'move-shoe': (<>
    <rect x="2.5" y="8.5" width="7" height="7" rx="1" />
    <path d="M12 12h9" />
    <path d="M17.5 8.5 21 12l-3.5 3.5" />
  </>),
  // Scan Out — the same truck as Mark Shipped, which it replaced (2026-12-17)
  'scan-out': (<>
    <rect x="2.5" y="6.5" width="11" height="9" rx="1" />
    <path d="M13.5 9.5H17l3.5 3.5v2.5h-7z" />
    <circle cx="6.5" cy="17.5" r="1.8" />
    <circle cx="16.5" cy="17.5" r="1.8" />
  </>),
  // Inventory — search
  inventory: (<>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.3-4.3" />
  </>),
  // Locations — map pin (where a unit lives)
  locations: (<>
    <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" />
    <circle cx="12" cy="10" r="3" />
  </>),
  // Shelve / Put-away — a shelving rack (the destination shelf)
  shelve: (<>
    <rect x="3" y="3.5" width="18" height="17" rx="1.5" />
    <path d="M3 9.5h18M3 15h18" />
    <path d="M7 20.5v1.5M17 20.5v1.5" />
  </>),
  // Recount — a clipboard with a tick: every pair checked off
  recount: (<>
    <rect x="5" y="4" width="14" height="17" rx="1.5" />
    <path d="M9 4V3h6v1" />
    <path d="M8.5 13l2.5 2.5 4.5-5" />
  </>),
  // Report — bar chart
  report: (<>
    <path d="M3 20h18" />
    <path d="M6 20v-6M12 20V8M18 20v-9" />
  </>),
  // In-Store Listing — a price tag with a check
  'instore-listing': (<>
    <path d="M3 11.5V4a1 1 0 0 1 1-1h7.5a1 1 0 0 1 .7.3l8.5 8.5a1 1 0 0 1 0 1.4l-7 7a1 1 0 0 1-1.4 0l-8.5-8.5a1 1 0 0 1-.3-.7z" />
    <circle cx="7.5" cy="7.5" r="1.2" />
    <path d="M10.5 13.5l2 2 4-4" />
  </>),
  // Payout Calculator — a calculator: keypad, display, and a bottom row that reads
  // as the total, since what the screen is for is the number at the end.
  payout: (<>
    <rect x="5" y="2.5" width="14" height="19" rx="2" />
    <path d="M8 6.5h8" />
    <path d="M8.5 11h.01M12 11h.01M15.5 11h.01M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01" />
    <path d="M8.5 18h7" />
  </>),
  // Buying Requests — a shopping CART, because that is the thing being built: a buyer
  // adds pairs to it and asks for them. It was a gift card with a ribbon until
  // 2026-09-11, which drew the funding rather than the process and made the screen look
  // like somewhere you buy gift cards. Distinct from the shopping bag (In-Store Buying)
  // and the calculator (Payout).
  'buy-carts': (<>
    <path d="M2.5 4h2.2l2.4 10.2a1.6 1.6 0 0 0 1.6 1.3h7.9a1.6 1.6 0 0 0 1.6-1.2l1.6-6.3H6" />
    <circle cx="9.5" cy="19.5" r="1.5" />
    <circle cx="17" cy="19.5" r="1.5" />
  </>),
  // In-Store Buying — a shopping bag
  instore: (<>
    <path d="M6 8h12l1 12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z" />
    <path d="M9 8V6a3 3 0 0 1 6 0v2" />
  </>),
  // Existing Stock — a shelf unit with a counted tick (shelf-driven stock count)
  'existing-stock': (<>
    <rect x="3" y="3.5" width="18" height="17" rx="1.5" />
    <path d="M3 9.5h18M3 15h18" />
    <path d="M6.5 12.2l1.6 1.6 3.4-3.4" />
  </>),
  // PH Team Workspace — a receipt / document
  ph: (<>
    <path d="M6 3h9l3 3v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
    <path d="M8 9h6M8 13h8M8 17h5" />
  </>),
  // Settings — a gear
  settings: (<>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1l2.1-2.1M17 7l2.1-2.1" />
  </>),
  // Image Finder — a framed picture with a peak (matches the inline `image` glyph)
  image: (<>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="M21 15l-5-5L5 21" />
  </>),
  // SOP & Help — an open manual with a bookmark
  sop: (<>
    <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4H9a3 3 0 0 1 3 3v13a2.5 2.5 0 0 0-2.5-2.5H3z" />
    <path d="M21 5.5A1.5 1.5 0 0 0 19.5 4H15a3 3 0 0 0-3 3v13a2.5 2.5 0 0 1 2.5-2.5H21z" />
    <path d="M16 4v5l1.8-1.3L19.5 9V4" />
  </>),
  // Deleted archive — a bin. Without it the card falls back to `inventory` and reads
  // as a second Search card next to the real one.
  deleted: (<>
    <path d="M4 7h16" />
    <path d="M10 4h4a1 1 0 0 1 1 1v2H9V5a1 1 0 0 1 1-1z" />
    <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
    <path d="M10 11v6M14 11v6" />
  </>),
  // Inbound — a truck on its way. These six used to have no entry at all, and a
  // missing name silently draws the Inventory magnifier — six cards shared one glyph.
  inbound: (<>
    <path d="M2 6h11v10H2z" />
    <path d="M13 9h4l3 3v4h-7" />
    <circle cx="6.5" cy="17.5" r="1.8" />
    <circle cx="16.5" cy="17.5" r="1.8" />
  </>),
  // 1ID Stickers — a sheet of peel-off labels
  'vin-stock': (<>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <rect x="7" y="6" width="10" height="4" rx="1" />
    <rect x="7" y="13" width="10" height="4" rx="1" />
  </>),
  // Costs — a price tag with a dollar sign
  costs: (<>
    <path d="M3 12V4h8l10 10-8 8L3 12z" />
    <path d="M12.5 10.5c-.5-.6-1.3-.9-2-.8-.9.1-1.5.7-1.4 1.4.1.8 1 1 1.8 1.2.9.2 1.7.5 1.7 1.3 0 .8-.8 1.3-1.7 1.3-.8 0-1.5-.4-1.9-.9M10.7 8.8v.9M10.7 14.4v.9" />
  </>),
  // Box Labels — a shoe box with a label on its end
  'box-labels': (<>
    <path d="M3 8l9-4 9 4v9l-9 4-9-4V8z" />
    <path d="M3 8l9 4 9-4M12 12v9" />
    <path d="M15 14.5l3-1.3v2.5l-3 1.3z" />
  </>),
  // Empty Box Stock — two stacked boxes
  'box-stock': (<>
    <rect x="3" y="13" width="18" height="7" rx="1" />
    <rect x="6" y="5" width="12" height="8" rx="1" />
    <path d="M10 16.5h4M10 8.5h4" />
  </>),
  // Merge duplicates — two paths joining into one
  merge: (<>
    <path d="M6 3v4a5 5 0 0 0 5 5h2a5 5 0 0 1 5 5v4" />
    <path d="M18 3v4a5 5 0 0 1-5 5" />
    <path d="M15 18l3 3 3-3" />
  </>),
  // These five used to fall back to the Inventory magnifier or borrow the bar chart, so
  // Receipts, Pre-sell Listings and Price Inquiry wore one glyph on the PH home.
  // Receipts — a till receipt with a torn bottom edge
  receipts: (<>
    <path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21V3z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </>),
  // Online Orders — a browser window with a cart
  'online-orders': (<>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 8h18" />
    <path d="M8 12h1.5l1.2 4h4.6l1-3H10.2" />
  </>),
  // Expected This Week — a calendar page
  expected: (<>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18" />
    <path d="M8 3v4M16 3v4" />
    <path d="M8 15h3" />
  </>),
  // Undelivered Tracking — a parcel with a question mark (where is it?)
  undelivered: (<>
    <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
    <path d="M10 10.2a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.5" />
    <path d="M12 16h.01" />
  </>),
  // Lost Package Tracker Tool — a parcel and a magnifying glass (looking for one in transit)
  'lost-packages': (<>
    <path d="M3 7 10 3.5 17 7v6" />
    <path d="M3 7v8l7 3.5" />
    <path d="M3 7l7 3.5L17 7M10 10.5v3" />
    <circle cx="16.5" cy="16.5" r="3.2" />
    <path d="m19 19 2.2 2.2" />
  </>),
  // Duplicate Tracking — two parcels stacked, one behind the other (the same number twice)
  'dup-tracking': (<>
    <path d="M7 6.5 13 3.5l6 3v6.5l-6 3-6-3z" />
    <path d="M5 10.5v6.5l6 3 6-3" />
  </>),
  // Inbound Issues — a parcel with a warning mark (something is wrong with this delivery)
  'inbound-issues': (<>
    <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
    <path d="M12 9v4" />
    <path d="M12 16h.01" />
  </>),
  // Manifest Discrepancies — a packing list with a line that doesn't add up
  'manifest-reports': (<>
    <path d="M6 3h12v18H6z" />
    <path d="M9 8h6M9 12h3" />
    <path d="M12 16v.01M15 11.5v3" />
  </>),
  // Order Cancellations — an order slip struck through
  cancellations: (<>
    <path d="M6 3h9l3 3v15H6z" />
    <path d="M9 9h6M9 13h4" />
    <path d="M4 20 20 4" />
  </>),
  // Pre-sell Listings — a tag going up (listed out to the stores)
  'presell-listings': (<>
    <path d="M3 12V4h8l10 10-8 8L3 12z" />
    <circle cx="7.5" cy="8.5" r="1.3" />
    <path d="M11 15l3-3 3 3M14 12v6" />
  </>),
  // Shopify Reprice — a shopping bag with up/down arrows (it moves prices both ways)
  'shopify-reprice': (<>
    <path d="M5 8h14l-1 13H6L5 8z" />
    <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    <path d="M10 13l-1.5-1.5L7 13M8.5 11.5V17M14 15l1.5 1.5L17 15M15.5 16.5V11" />
  </>),
  // eBay Reprice — a price tag with a downward arrow (it only ever cuts)
  'ebay-reprice': (<>
    <path d="M3 12V4h8l10 10-8 8L3 12z" />
    <circle cx="7.5" cy="8.5" r="1.3" />
    <path d="M14 10v6M11.5 13.5L14 16l2.5-2.5" />
  </>),
  // eBay Listings — a list with an eye (read-only view of what's live)
  'ebay-listings': (<>
    <path d="M4 6h10M4 11h7M4 16h5" />
    <path d="M12.5 16.5c1.6-2.3 3.2-3.5 5-3.5s3.4 1.2 5 3.5c-1.6 2.3-3.2 3.5-5 3.5s-3.4-1.2-5-3.5z" />
    <circle cx="17.5" cy="16.5" r="1.4" />
  </>),
  // eBay (admin app) — the same list-with-an-eye as eBay Listings
  ebay: (<>
    <path d="M4 6h10M4 11h7M4 16h5" />
    <path d="M12.5 16.5c1.6-2.3 3.2-3.5 5-3.5s3.4 1.2 5 3.5c-1.6 2.3-3.2 3.5-5 3.5s-3.4-1.2-5-3.5z" />
    <circle cx="17.5" cy="16.5" r="1.4" />
  </>),
  // SHEIN — a tag with rows (each shoe's sizes, listed or not)
  shein: (<>
    <path d="M3 4h8l9 9-7 7-9-9V4z" />
    <circle cx="7.5" cy="8.5" r="1.4" />
    <path d="M10 13l3-3M12.5 15.5l3-3" />
  </>),
  // Platform Profit — a rising trend line
  profit: (<>
    <path d="M3 17l6-6 4 4 8-8" />
    <path d="M15 7h6v6" />
  </>),
  // Price Inquiry — a tag under a magnifier
  inquiry: (<>
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L21 21" />
    <path d="M10.5 7.5v6M8.5 9.2c0-.8.9-1.2 2-1.2s2 .5 2 1.2c0 1.6-4 .9-4 2.6 0 .7.9 1.2 2 1.2s2-.4 2-1.2" />
  </>),
  // New Batch (Purchase Order) — a document with a plus
  'po-new': (<>
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z" />
    <path d="M14 3v6h6M12 12v6M9 15h6" />
  </>),
};

export function NavIcon({ name, ...props }) {
  return <svg {...base} {...props} aria-hidden="true">{PATHS[name] || PATHS.inventory}</svg>;
}

// Inline icons used inside buttons / text in place of emoji. Sized in `em` so
// they scale with the surrounding text and sit on the baseline like a glyph.
const INLINE = {
  camera: (<>
    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
    <circle cx="12" cy="13" r="3.4" />
  </>),
  print: (<>
    <path d="M6 9V3h12v6" />
    <path d="M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2" />
    <rect x="6" y="14" width="12" height="7" rx="1" />
  </>),
  image: (<>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="M21 15l-5-5L5 21" />
  </>),
  tag: (<>
    <path d="M3 11.5V4a1 1 0 0 1 1-1h7.5a1 1 0 0 1 .7.3l8.5 8.5a1 1 0 0 1 0 1.4l-7 7a1 1 0 0 1-1.4 0l-8.5-8.5a1 1 0 0 1-.3-.7z" />
    <circle cx="7.5" cy="7.5" r="1.2" />
  </>),
  // Advisor — a speech bubble. Used by the floating advisor button.
  chat: (<>
    <path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
  </>),
  bell: (<>
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </>),
  send: (<>
    <path d="m22 2-7 20-4-9-9-4z" />
    <path d="M22 2 11 13" />
  </>),
  gear: (<>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1A1.6 1.6 0 0 0 9 19.4a1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1A1.6 1.6 0 0 0 4.6 9a1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
  </>),
  box: (<>
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <path d="M3.3 7 12 12l8.7-5M12 12v9" />
  </>),
  nobox: PATHS.nobox,
  search: (<>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.6-3.6" />
  </>),
  pin: (<>
    <path d="M12 2a7 7 0 0 1 7 7c0 5.25-7 13-7 13S5 14.25 5 9a7 7 0 0 1 7-7z" />
    <circle cx="12" cy="9" r="2.5" />
  </>),
  // refresh-cw — two curved arrows, clearly a "refresh/re-fetch"
  refresh: (<>
    <path d="M21 2v6h-6" />
    <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
    <path d="M3 22v-6h6" />
    <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
  </>),
  download: (<>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M12 3v12M7 10l5 5 5-5" />
  </>),
  eye: (<>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
    <circle cx="12" cy="12" r="3" />
  </>),
  'eye-off': (<>
    <path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a13.2 13.2 0 0 1-2.16 3.19M6.6 6.6A13.3 13.3 0 0 0 2 11s3.5 7 10 7a9.1 9.1 0 0 0 4.24-1.06" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    <path d="M2 2l20 20" />
  </>),
  pencil: (<>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z" />
  </>),
  menu: (<>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </>),
};

export function Icon({ name, size = '1.05em', ...props }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      style={{ width: size, height: size, verticalAlign: '-0.15em', flex: 'none' }} {...props}>
      {INLINE[name] || INLINE.box}
    </svg>
  );
}
