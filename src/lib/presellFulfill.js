// Pre-sell fulfilment — the pure half (docs/context/presell-fulfillment.md). Shared by the
// status sync (api/_lib/presell-fulfill.js), the 📦 Fulfill tab and the pick list.
//
// What the platforms do (checked live 2026-10-12): BOTH make the UPS label AT the sale —
// nobody "fulfils" anything through the API. The warehouse prints the label, packs, hands it
// to UPS, and the platform moves the order on when UPS scans it.
//   · Alias:  ORDER_STATUS_LABEL_GENERATED seconds after the sale; label_url (PDF),
//             label_tracking_number, label_courier, cancels_at = the ship-by deadline (~2.5 d).
//   · StockX: CREATED; the order DETAIL (not the active list) carries shipment.shippingLabelUrl,
//             trackingNumber, shipByDate (~4 d), and /shipping-document the instruction PDFs.
// Our reading of the platform's own status: to_ship | shipped | cancelled (null = unknown yet).
// "Shipped" is an ALLOWLIST of exact statuses (2026-12-10). It used to be "anything that isn't
// to-ship or a cancel", which was harmless while it only fed a list — but shipped now means
// "this buyer needs no pair" (pairsOwed) and "this pre-sell can close", so a NEW pre-ship
// status read as shipped would hand a buyer's pair to normal stock. A status nobody has seen
// stays To ship, with its raw name beside it, and keeps being read until it moves on.
//   Alias: what prod has returned after the label. StockX: its documented post-ship statuses.
import { transitBoxes } from './presellBoxes.js';
const CANCEL_RE = /CANCEL|DIDNOTSHIP|DID_NOT_SHIP|DONOTSHIP|DO_NOT_SHIP|RETURN|REFUND|VOID/;
const SHIPPED = {
  alias: new Set(['ORDER_STATUS_IN_TRANSIT', 'ORDER_STATUS_UNDER_REVIEW', 'ORDER_STATUS_COMPLETED']),
  stockx: new Set(['SHIPPED', 'RECEIVED', 'AUTHENTICATING', 'AUTHENTICATED', 'PAYOUTPENDING', 'PAYOUTCOMPLETED',
    'PAYOUTFAILED', 'SYSTEMFULFILLED', 'SUSPENDED', 'AUTHFAILED', 'COMPLETED']),   // a failed PAYOUT ≠ a cancelled sale
};
export function shipStateOf(platform, status) {
  const s = String(status || '').toUpperCase();
  if (!s) return null;
  if (SHIPPED[platform]?.has(s)) return 'shipped';   // a platform we don't know has no shipped status
  // DONOTSHIP (StockX): the order was called off before it left — the parcel must NOT go.
  // It fell through to "shipped" until 2026-11-17 (29 orders on prod read as Shipped).
  if (CANCEL_RE.test(s)) return 'cancelled';
  // Everything else waits: Alias LABEL_GENERATED / _NEW / CONFIRM… , StockX CREATED,
  // CCAUTHORIZATIONFAILED (the buyer's card failed; StockX retries) — and any status we
  // have never seen.
  return 'to_ship';
}
// Did this exact status tell us the order is finished with us (left, or called off)? The
// close of a pre-sell and the repair of old rows ask this of the RAW status, so a row stored
// as shipped under the old catch-all is judged again. No status = no evidence = no.
export function statusKnownDone(platform, status) {
  const st = shipStateOf(platform, status);
  return st === 'shipped' || st === 'cancelled';
}

const TRACK_URL = {
  UPS: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}`,
  FEDEX: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}`,
  USPS: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${encodeURIComponent(n)}`,
};
const str = (v) => (v == null || v === '' ? null : String(v));

// StockX's /shipping-document answer → the links worth printing.
export function stockxDocs(d) {
  const sd = d?.shippingDocuments;
  if (!sd) return null;
  const out = {
    thermal: str(sd.sellerShippingInstructions?.thermalLabel?.EN_US),
    letter: str(sd.sellerShippingInstructions?.normalLabel?.EN_US),
    labelOnly: str(sd.thermalLabelOnly),
    additionalRequired: !!sd.additionalDocumentsRequired,
    message: str(sd.message),
  };
  return out.thermal || out.letter || out.labelOnly ? out : null;
}

// One platform order (+ StockX's documents) → the columns we keep on presell_sales.
export function orderShipInfo(platform, o, docs = null) {
  if (!o) return null;
  if (platform === 'alias') {
    const carrier = str(o.label_courier)?.toUpperCase() || null;
    const tn = str(o.label_tracking_number);
    return {
      order_status: str(o.status), ship_state: shipStateOf('alias', o.status),
      ship_by: str(o.cancels_at), carrier, tracking_number: tn,
      tracking_url: tn && TRACK_URL[carrier] ? TRACK_URL[carrier](tn) : null,
      label_url: str(o.label_url), ship_docs: null,
    };
  }
  const sh = o.shipment || {};
  const carrier = str(sh.carrierCode)?.toUpperCase() || null;
  const tn = str(sh.trackingNumber);
  return {
    order_status: str(o.status), ship_state: shipStateOf('stockx', o.status),
    ship_by: str(sh.shipByDate), carrier, tracking_number: tn,
    tracking_url: str(sh.trackingUrl) || (tn && TRACK_URL[carrier] ? TRACK_URL[carrier](tn) : null),
    label_url: str(sh.shippingLabelUrl), ship_docs: docs,
  };
}

// The label to print: StockX's label-only PDF beats its PNG; Alias has one PDF.
export const labelLink = (x) => x?.ship_docs?.labelOnly || x?.label_url || null;

// WHERE IS THE PAIR, per order still to ship. Per stock row (SKU + size):
//   set aside so far = arrived − released (pairs the arrivals held back for in-transit buyers);
//   less the orders of that row already shipped = pairs ready on the set-aside shelf now.
// Orders take them most-urgent first; the rest wait on the truck (in transit), come off the
// shelf (everything arrived — a sale that raced the take-down), or must be bought (source it).
export const WHERE = {
  ready: { word: 'Set aside — pull it', short: 'SET ASIDE', rank: 0 },
  shelf: { word: 'Pull from the shelf', short: 'SHELF', rank: 1 },
  transit: { word: 'In transit — not here yet', short: 'IN TRANSIT', rank: 2 },
  source: { word: 'Source it — no pair yet', short: 'SOURCE IT', rank: 3 },
};
const t = (v) => (v ? new Date(v).getTime() : Infinity);
// An order waiting on the truck also gets `box` — the box its pair is coming in, when the
// row's box contents are known (x.boxes, docs/presell-box-tracking-plan.md; transitBoxes).
export function assignWhere(rows) {
  const byStock = new Map();
  for (const x of rows || []) {
    const k = x.stock_id ?? `sale-${x.id}`;
    if (!byStock.has(k)) byStock.set(k, []);
    byStock.get(k).push(x);
  }
  const out = [];
  for (const list of byStock.values()) {
    const s = list[0];
    const aside = Math.max(0, Number(s.arrived_qty || 0) - Number(s.released_qty || 0));
    let ready = Math.max(0, aside - Number(s.shipped_n || 0));
    const mine = [];
    [...list].sort((a, b) => t(a.ship_by) - t(b.ship_by) || t(a.sold_at) - t(b.sold_at)).forEach((x) => {
      let where;
      if (ready > 0) { where = 'ready'; ready--; }
      else if (x.in_transit && !x.arrived_at) where = 'transit';
      else if (x.in_transit) where = 'shelf';
      else where = 'source';
      mine.push({ ...x, where });
    });
    const boxOf = transitBoxes(mine.filter((x) => x.where === 'transit'), s.boxes);
    for (const x of mine) out.push(boxOf.get(x) ? { ...x, box: boxOf.get(x) } : x);
  }
  return out;
}

// Ship-by urgency, from `now` (ms): overdue | today (under 24 h) | ok | null (no deadline).
export function urgency(shipBy, now) {
  if (!shipBy) return null;
  const left = new Date(shipBy).getTime() - now;
  return left < 0 ? 'overdue' : left < 24 * 3600_000 ? 'today' : 'ok';
}
export function timeLeft(shipBy, now) {
  if (!shipBy) return '';
  const ms = new Date(shipBy).getTime() - now;
  const h = Math.round(Math.abs(ms) / 3600_000);
  const words = h >= 48 ? `${Math.round(h / 24)} days` : `${h} h`;
  return ms < 0 ? `${words} late` : `${words} left`;
}

// Pick-list groups: one per SKU + size, most urgent first; orders inside most urgent first.
export function pickGroups(rows) {
  const g = new Map();
  for (const x of rows || []) {
    const k = `${String(x.sku || '').toUpperCase()}|${x.size ?? ''}`;
    if (!g.has(k)) g.set(k, { key: k, sku: x.sku, name: x.name, image: x.image, size: x.size, orders: [] });
    g.get(k).orders.push(x);
  }
  const groups = [...g.values()];
  for (const gr of groups) {
    gr.orders.sort((a, b) => t(a.ship_by) - t(b.ship_by));
    gr.count = (w) => gr.orders.filter((o) => o.where === w).length;
    gr.firstBy = gr.orders[0]?.ship_by || null;
  }
  return groups.sort((a, b) => t(a.firstBy) - t(b.firstBy) || String(a.sku).localeCompare(String(b.sku)));
}

export function fulfillTotals(rows, now) {
  const r = rows || [];
  return {
    toShip: r.length,
    overdue: r.filter((x) => urgency(x.ship_by, now) === 'overdue').length,
    today: r.filter((x) => urgency(x.ship_by, now) === 'today').length,
    ready: r.filter((x) => x.where === 'ready').length,
    shelf: r.filter((x) => x.where === 'shelf').length,
    transit: r.filter((x) => x.where === 'transit').length,
    source: r.filter((x) => x.where === 'source').length,
    noLabel: r.filter((x) => !labelLink(x)).length,
    // What the WAREHOUSE has done with it (label_printed_at / packed_at — neither platform
    // reports these; a labels-PDF download stamps "printed", the rest is ticked on the tab).
    notPrinted: r.filter((x) => progressOf(x) === 'new').length,
    printed: r.filter((x) => progressOf(x) === 'printed').length,
    packed: r.filter((x) => progressOf(x) === 'packed').length,
  };
}

// Where an order to ship stands on OUR side: new (label not printed) → printed → packed
// (boxed, waiting for UPS to scan it — the platform moves it to shipped by itself).
export const PROGRESS = { new: 'Label not printed', printed: 'Printed, not packed', packed: 'Packed — waiting for UPS' };
export const progressOf = (x) => (x?.packed_at ? 'packed' : x?.label_printed_at ? 'printed' : 'new');

// A sale that has never been read back and is this old will not be: the platform no longer
// returns the order (Alias answers 404 for sales from before the status sync existed). It is
// settled as "unknown" instead of sitting in To ship and being asked for every 10 minutes.
export const UNREADABLE_AFTER_MS = 7 * 24 * 3600_000;
export const unreadable = (sale, status, now) => status === 404 && !sale.ship_state
  && now - new Date(sale.sold_at || sale.created_at || now).getTime() > UNREADABLE_AFTER_MS;
