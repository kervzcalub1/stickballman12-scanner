// Inbound Issues — the rules both sides use (docs/context/inbound-issues.md).
// Pure: the server decides with these which receiving issues become a case, and the page
// labels and exports with the same words, so "open" can't mean two things.
//
// THE PROBLEM IT SOLVES (owner, 2026-10-24): the warehouse found a damaged parcel, a short
// count, a wrong pair — recorded it at receiving — and set the box aside, where it sat
// until the owner visited the warehouse. Recording an issue now OPENS A CASE: the PH team
// (Quincy, Ruby, Hyacinth) is told on Telegram, one of them takes it, works it with the
// supplier (refund, return, replacement) and closes it with what happened. One case per
// ISSUE (owner's call): a shipment issue is one case, a flagged pair is one case.
import { toCsv } from './manifestCsv.js';
import { estDate, estTime } from './format.js';
import { ISSUE_TYPES, DEFECT_TYPES } from './constants.js';
import { gapWords, caseSupplier } from './manifestReports.js';

// open        → nobody owns it yet (the alert went out; somebody has to take it)
// in_progress → an owner is on it (contacting the supplier, starting a return …)
// waiting     → the owner is waiting on the SUPPLIER (refund promised, RMA asked for)
// resolved    → done, with an outcome
export const STATUSES = { open: 'New', in_progress: 'In progress', waiting: 'Waiting on supplier', resolved: 'Resolved' };
export const OPEN_STATUSES = ['open', 'in_progress', 'waiting'];

// Whose order a case is about (`order_source`, set by the server): the page keeps the two
// apart, because an online order is chased with a store and a supplier order with a supplier.
export const SOURCES = [['supplier', 'Supplier orders'], ['online', 'Online orders']];
export const sourceLabel = (k) => (k === 'online' ? 'Online order' : 'Supplier order');

// What the supplier gave us — the money side of the case.
export const OUTCOMES = [
  ['refund', 'Refunded'],
  ['partial_refund', 'Partial refund'],
  ['credit', 'Store credit'],
  ['replacement', 'Replacement sent'],
  ['found', 'Found / not a problem after all'],
  ['no_remedy', 'Supplier refused — no remedy'],
  ['other', 'Other'],
];
export const outcomeLabel = (k) => (OUTCOMES.find(([v]) => v === k) || [])[1] || (k ? String(k) : '');
// Outcomes that carry an amount of money back.
export const MONEY_OUTCOMES = ['refund', 'partial_refund', 'credit'];

// What happens to a held PAIR when its case closes. Only a pair case has one.
//   keep       → back to stock: the hold is lifted (status back to what it was), PH can list it
//   unsellable → we keep it, but it can NOT be sold: it stays on "Issue", never listed
//   returned   → it went back to the supplier: removed from inventory (Deleted archive)
export const DISPOSITIONS = [
  ['keep', 'Keep it — sellable, back to stock'],
  ['unsellable', 'Keep it — NOT sellable, never list it'],
  ['returned', 'Returned to the supplier — remove from inventory'],
];
/** What the Resolve form starts on: a pair the warehouse declared not sellable stays that way
 *  unless the person closing the case deliberately says otherwise. */
export const defaultDisposition = (r) => (r?.not_sellable ? 'unsellable' : 'keep');
export const dispositionLabel = (k) => (DISPOSITIONS.find(([v]) => v === k) || [])[1] || '';

// Which recorded issues open a case. Not every row in shipment_issues is a problem:
//   no_box → the No Box queue already owns it (a box is found, or it isn't)
//   note   → "Key notes", free text about the shipment, not a complaint
//   box_no_lid → a Box swap pair bought and delivered without its lid: the usual, expected
//                reason, recorded on the batch — nothing for PH to claim (Brent, 2026-11-04).
// A per-pair "No box" defect is the same No Box rule.
const NOT_A_CASE = ['no_box', 'note', 'box_no_lid'];
export const opensCase = (type) => !NOT_A_CASE.includes(String(type || ''));

const SHIPMENT = Object.fromEntries(ISSUE_TYPES);
const PAIR = Object.fromEntries(DEFECT_TYPES);
export function typeLabel(scope, type) {
  if (type === 'online_order') return 'Doesn’t match the online order';
  if (type === 'manifest') return 'Manifest doesn’t match the box';
  return (scope === 'pair' ? PAIR[type] : SHIPMENT[type]) || SHIPMENT[type] || PAIR[type] || String(type || 'Issue');
}
/** The pair-level problem a SHIPMENT case's type turns into when PH names its bad pairs. */
export const pairTypeFor = (shipmentType) => (shipmentType === 'mismatched' ? 'wrong_item'
  : shipmentType === 'boxes_damaged' ? 'damaged_box' : shipmentType === 'damaged_pair' ? 'dirty' : 'other');
// Step 4 problems that are about particular SHOES, not about the parcel: the inbounder must
// say which pair(s), so only those are held and the rest of the box goes to listing. (Prod
// cases #43 / #44, 2026-12-08: "Mismatched shoe" on a 12-pair box named no pair, so nothing
// was held and all of it was listable.)
export const NEEDS_PAIRS = ['mismatched', 'damaged_pair'];
export const needsPairs = (type) => NEEDS_PAIRS.includes(String(type || ''));
// Step 4 "scan the pair" (owner, 2026-12-16: the warehouse wanted to pick ONE 1ID on the
// Issues step and put the problem on it — a list of 44 tick boxes is no way to find a pair
// that is in your hand). Which pair of the box a scanned / typed code means: the whole 1ID,
// else the end of one (the last digits are what people read off a sticker) when exactly
// one pair in the box ends with it. `why`: 'none' = no such pair here, 'many' = type more.
const bare = (v) => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
// The end of a 1ID is only ever DIGITS a person read off the sticker (3–8 of them). Anything
// else must be the whole 1ID: a box barcode (UPC, 12+ digits), a link or any other code that
// merely happens to END like a pair's 1ID must never pick that pair.
const SUFFIX_RE = /^\d{3,8}$/;
export function findUnitByCode(units, code) {
  const raw = String(code || '').trim();
  const c = bare(raw);
  if (!c) return { unit: null, why: 'empty' };
  const exact = (units || []).find((u) => bare(u.vin) === c);
  if (exact) return { unit: exact };
  if (/^\d{1,2}$/.test(raw)) return { unit: null, why: 'many' };
  if (!SUFFIX_RE.test(raw)) return { unit: null, why: 'none' };
  const hits = (units || []).filter((u) => bare(u.vin).endsWith(c));
  return hits.length === 1 ? { unit: hits[0] } : { unit: null, why: hits.length ? 'many' : 'none' };
}
/** Step 4: the issue row (if any) that already names this pair. One pair sits on ONE Step 4
 *  issue: two rows naming it would open two cases for the same pair (Codex review, 12-16). */
export const issueHoldingVin = (issues, vin, exceptKey = null) => (issues || [])
  .find((i) => i.key !== exceptKey && (i.vins || []).includes(vin)) || null;
/** Server side of the same rule: the pairs each recorded issue may open a case for. A 1ID is
 *  given to the FIRST issue that names it; a type that opens no case names nobody. `rows` =
 *  [{ type, vins }] in order; returns one array of 1IDs per row. */
export function assignIssueVins(rows, isKnownVin = () => true, perRow = 200) {
  const taken = new Set();
  return (rows || []).map((r) => {
    if (!opensCase(r?.type)) return [];
    const out = [];
    for (const v of Array.isArray(r?.vins) ? r.vins : []) {
      const vin = String(v || '').trim().toUpperCase();
      if (!vin || taken.has(vin) || !isKnownVin(vin) || out.length >= perRow) continue;
      taken.add(vin); out.push(vin);
    }
    return out;
  });
}
// How many issue rows one save may carry (a box has a handful; this is a ceiling, not a target).
export const MAX_ISSUES_PER_SAVE = 60;
/** The types a person can pick when reporting by hand on the page. */
export const SHIPMENT_TYPES = ISSUE_TYPES;
export const PAIR_TYPES = DEFECT_TYPES.filter(([k]) => k !== 'no_box');

// When a case has sat too long. Unclaimed after a working day is the one the owner kept
// finding; "no movement" is the one Genesis watches for in the daily summary.
export const UNCLAIMED_HOURS = 24;
export const STALE_DAYS = 3;

const HOUR = 3600 * 1000;
/** Age flags for one case at `now` — what the page chips and the daily summary use. */
export function ageFlags(r, now = Date.now()) {
  if (!r || !OPEN_STATUSES.includes(r.status)) return [];
  const out = [];
  const created = new Date(r.created_at).getTime();
  const moved = new Date(r.last_activity_at || r.updated_at || r.created_at).getTime();
  if (r.status === 'open' && now - created >= UNCLAIMED_HOURS * HOUR) out.push('unclaimed');
  if (r.status !== 'open' && now - moved >= STALE_DAYS * 24 * HOUR) out.push('stale');
  return out;
}
export const AGE_FLAGS = { unclaimed: `Nobody has taken it (${UNCLAIMED_HOURS} h+)`, stale: `No update in ${STALE_DAYS}+ days` };

/** "3 h", "2 d" — how long ago, for a list that is read at a glance. */
export function ago(t, now = Date.now()) {
  if (!t) return '';
  const ms = Math.max(0, now - new Date(t).getTime());
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60000))} min`;
  if (ms < 24 * HOUR) return `${Math.round(ms / HOUR)} h`;
  return `${Math.floor(ms / (24 * HOUR))} d`;
}

const when = (t) => (t ? `${estDate(t)} ${estTime(t)}` : '');
const money = (n) => (n == null || n === '' ? '' : Number(n).toFixed(2));

/**
 * A refund that came back SHORT of what was claimed: claimed − back, or null when either
 * side is unknown or nothing is owed. "Refunded" with a gap is how refunds get missed.
 */
export function shortfallOf(r) {
  if (!r || r.claim_amount == null || r.status !== 'resolved' || !MONEY_OUTCOMES.includes(r.outcome)) return null;
  const gap = Number(r.claim_amount) - Number(r.refund_amount || 0);
  return gap > 0.005 ? Math.round(gap * 100) / 100 : null;
}

/** One line about WHAT is wrong — the alert, the list row, the CSV. */
export function issueHeadline(r) {
  // A parcel short of its online order says so in words: it is the one the team has to chase.
  const shortBy = r.type === 'online_order' && r.expected_count != null && r.received_count != null ? Number(r.expected_count) - Number(r.received_count) : 0;
  // …and pairs that are not what was ordered (the description lists them).
  const wrong = r.type === 'online_order' && /not on the order|extra \(/.test(String(r.description || ''));
  if (r.type === 'manifest') {
    const from = [r.manifest?.store || r.supplier, r.manifest?.orderNumber && `order #${r.manifest.orderNumber}`].filter(Boolean).join(' ');
    return `Manifest says ${r.expected_count ?? '?'}, box has ${r.received_count ?? '?'} (${gapWords(r.expected_count, r.received_count)})${from ? ` — ${from}` : ''}`;
  }
  const what = shortBy > 0 ? `Online order parcel SHORT by ${shortBy}${wrong ? ' + WRONG pairs' : ''}`
    : wrong ? 'Online order parcel has WRONG pairs' : typeLabel(r.scope, r.type);
  const pair = r.scope === 'pair' ? [r.sku, r.size ? `size ${r.size}` : '', r.vin].filter(Boolean).join(' · ') : '';
  const counts = r.expected_count != null || r.received_count != null
    ? ` (expected ${r.expected_count ?? '?'}, got ${r.received_count ?? '?'})` : '';
  return `${what}${counts}${pair ? ` — ${pair}` : ''}${r.not_sellable ? ' — NOT SELLABLE' : ''}`;
}

const CSV_COLS = [
  ['id', 'Case'], ['status', 'Status'], ['order_type', 'Order type'], ['scope', 'Shipment / pair'], ['what', 'Problem'], ['description', 'Details'],
  ['supplier', 'Supplier'], ['po_code', 'PO'], ['tracking_number', 'Tracking #'], ['batch_code', 'Batch'], ['box_number', 'Box'],
  ['vin', 'VIN'], ['sku', 'SKU'], ['size', 'Size'], ['product', 'Shoe'], ['cost', 'Cost'], ['not_sellable', 'Not sellable'],
  ['reported_by', 'Reported by'], ['reported', 'Reported (EST)'], ['owner', 'Owner'],
  ['supplier_ref', 'Supplier ref / RMA'], ['claim_amount', 'Amount claimed'], ['outcome', 'Outcome'], ['refund_amount', 'Amount back'],
  ['short', 'Still owed'],
  ['disposition', 'Pair'], ['resolved_by', 'Resolved by'], ['resolved', 'Resolved (EST)'], ['resolution_note', 'Resolution note'],
  ['photos', 'Photos'],
];
export function inboundIssuesCsv(rows) {
  return toCsv(CSV_COLS, (rows || []).map((r) => ({
    ...r,
    id: `#${r.id}`,
    status: STATUSES[r.status] || r.status,
    order_type: sourceLabel(r.order_source),
    supplier: caseSupplier(r),          // the name on the card (a hand report's own supplier / store)
    scope: r.scope === 'pair' ? 'Pair' : 'Shipment',
    what: typeLabel(r.scope, r.type),
    cost: money(r.cost),
    not_sellable: r.not_sellable ? 'Yes' : '',
    refund_amount: money(r.refund_amount),
    claim_amount: money(r.claim_amount),
    short: money(shortfallOf(r)),
    outcome: outcomeLabel(r.outcome),
    disposition: dispositionLabel(r.disposition),
    reported: when(r.created_at),
    resolved: when(r.resolved_at),
    photos: (r.photos || []).join(' '),
  })));
}
