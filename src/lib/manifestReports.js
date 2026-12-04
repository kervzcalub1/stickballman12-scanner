// Manifest discrepancy reports — the rules the form, the server and the page share
// (docs/context/manifest-reports.md).
//
// THE PROBLEM IT SOLVES (owner, 2026-11-20): a parcel's own paperwork (the packing slip
// in an online order's box, or a manifest a supplier slipped inside without sending us
// one) says 4 pairs and the box holds 2. The warehouse has to be able to say so on the
// spot — a photo of the boxes, a photo of the manifest — and the PH team has to hear at
// once, because a short parcel is money to claim while the store still answers.
//
// A report is an inbound-issues CASE (type `manifest`), so taking it, chasing the store
// and resolving it are the flow PH already knows. The mismatches the app finds by itself
// against a recorded online order (type `online_order`) are the same kind of problem and
// sit on the same page.

/**
 * Where an old Manifest Discrepancies link goes now that the page is part of Inbound Issues
 * (2026-12-05): same case (`id`), same form (`new`), the nearest tab. Old Telegram messages
 * and bookmarks keep working.
 */
export function movedManifestUrl(pathname, search) {
  const q = new URLSearchParams(search || ''); const out = new URLSearchParams();
  if (q.get('id')) out.set('id', q.get('id'));
  if (q.get('new')) out.set('new', q.get('new'));
  // "Being worked" was In progress AND Waiting: no one tab here is both, so it lands on All
  // (which holds them). The old page kept resolved cases for 90 days.
  const view = { working: 'all', resolved: 'resolved', all: 'all' }[q.get('view')];
  if (view) { out.set('view', view); out.set('days', '90'); }
  if (q.get('q')) out.set('q', q.get('q'));
  const qs = out.toString();
  return `${String(pathname || '').startsWith('/ph/') ? '/ph/inbound-issues' : '/inbound-issues'}${qs ? `?${qs}` : ''}`;
}

/** The case types that are "the paper does not match the box" (urgent, manifest-vs-box card). */
export const MANIFEST_TYPES = ['manifest', 'online_order'];
export const isManifestCase = (r) => MANIFEST_TYPES.includes(String(r?.type || ''));

export const ORIGINS = [
  ['online', 'Online order'],
  ['supplier', 'Supplier'],
];
export const originLabel = (k) => (ORIGINS.find(([v]) => v === k) || [])[1] || '';

export const MAX_LINES = 40;
const qty = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 9999 ? Math.round(n) : null;
};
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * The typed rows, cleaned: a row counts once it names a shoe (or a size) and has at least
 * one number. A blank side is 0 — "the manifest lists 2, none in the box" is typed as 2 and
 * nothing.
 */
export function cleanManifestLines(lines) {
  return (Array.isArray(lines) ? lines : [])
    .map((l) => ({ shoe: str(l?.shoe, 120), size: str(l?.size, 20), listed: qty(l?.listed), got: qty(l?.got) }))
    .filter((l) => (l.shoe || l.size) && (l.listed != null || l.got != null))
    .map((l) => ({ ...l, listed: l.listed ?? 0, got: l.got ?? 0 }))
    .slice(0, MAX_LINES);
}

/**
 * Pairs the manifest lists vs pairs in the box. With rows typed, the rows ARE the count;
 * without, the two totals typed at the top.
 */
export function manifestTotals({ lines = [], listed = null, got = null } = {}) {
  const rows = cleanManifestLines(lines);
  if (rows.length) return { listed: rows.reduce((n, l) => n + l.listed, 0), got: rows.reduce((n, l) => n + l.got, 0), fromLines: true };
  return { listed: qty(listed), got: qty(got), fromLines: false };
}

/** "SHORT by 2" / "2 EXTRA" / "same count, wrong pairs" — the one phrase everyone reads first. */
export function gapWords(listed, got) {
  if (listed == null || got == null) return '';
  const gap = Number(listed) - Number(got);
  if (gap > 0) return `SHORT by ${gap}`;
  if (gap < 0) return `${-gap} EXTRA`;
  return 'same count, different pairs';
}

const lineWords = (l) => `${[l.shoe, l.size && `size ${l.size}`].filter(Boolean).join(' · ')}: manifest ${l.listed}, in the box ${l.got}`;

/** The rows that differ, as sentences — for the case's Details, the alert and the copy. */
export function manifestDiffLines(lines) {
  return cleanManifestLines(lines).filter((l) => l.listed !== l.got).map(lineWords);
}

/**
 * The case's Details text: everything, in words, so the Inbound Issues page, its CSV and
 * "Copy for supplier" carry the report without knowing about the `manifest` column.
 */
export function manifestDescription({ origin, store, orderNumber, lines = [], listed, got, note, noLabel = false }) {
  const t = manifestTotals({ lines, listed, got });
  const rows = cleanManifestLines(lines);
  return [
    `The manifest in the parcel lists ${t.listed ?? '?'} pair${t.listed === 1 ? '' : 's'}; ${t.got ?? '?'} in the box (${gapWords(t.listed, t.got)}).`,
    [originLabel(origin), store, orderNumber && `order #${orderNumber}`].filter(Boolean).join(' · '),
    ...rows.map((l) => `· ${lineWords(l)}`),
    note ? `Note: ${note}` : '',
    noLabel ? 'Shipping label: no longer available (the carton was already thrown away).' : '',
  ].filter(Boolean).join('\n').slice(0, 1000);
}

/** What is wrong with the form, or '' when it can be sent. One sentence, the first problem. */
export function manifestReportProblem({ origin, store, lines = [], listed, got, note, boxPhotos = [], manifestPhotos = [], labelPhotos = [], noLabel = false }, { storeKnown = false } = {}) {
  if (!ORIGINS.some(([k]) => k === origin)) return 'Is it an online order or a supplier delivery?';
  if (!str(store, 120) && !storeKnown) return origin === 'online' ? 'Which store is it from? (It is on the packing slip.)' : 'Which supplier is it from?';
  const t = manifestTotals({ lines, listed, got });
  if (t.listed == null) return 'How many pairs does the manifest list?';
  if (t.got == null) return 'How many pairs are in the box?';
  const differs = t.listed !== t.got || cleanManifestLines(lines).some((l) => l.listed !== l.got);
  if (!differs && !str(note, 1000)) return 'The manifest and the box show the same count. Say what is different in the note (wrong shoe, wrong size).';
  // The store asks for the label before it looks at a claim (Alex, 2026-11-20). The one way past
  // it is to SAY the carton is gone, which is then written on the case.
  if (!labelPhotos.length && !noLabel) return 'Take a photo of the shipping label (the tracking number readable), or tick that the carton is already gone.';
  if (!boxPhotos.length) return 'Take a photo of the boxes that arrived.';
  if (!manifestPhotos.length) return 'Take a photo of the manifest.';
  return '';
}

/** A tracking number as a key: letters and digits only, upper case. */
export const trackKey = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** The store / supplier and the order # a report is about, wherever they came from. */
export const reportStore = (r) => str(r?.manifest?.store || r?.online_store || r?.supplier, 120);
export const reportOrderNo = (r) => str(r?.manifest?.orderNumber || r?.online_order_number, 80);
// Letters and digits only, of any alphabet, case folded: "Macy's" = "Macys", "Foot Locker" =
// "FootLocker", "Nike™" = "Nike", "Straße" = "STRASSE". Symbols are DROPPED, never spelled out
// (no compatibility folding: that would turn "™" into the letters TM), so a value made only of
// symbols has no key and stands alone. Accents are part of the letter and are KEPT (\p{M}):
// upper-casing can split an accented letter into letter + mark, and dropping the mark would
// make "ǰ" the same as "j".
export const sameKey = (v) => String(v || '').toLowerCase().toUpperCase().normalize('NFC')
  .replace(/[^\p{L}\p{N}\p{M}]\p{M}*/gu, '')   // a symbol goes WITH the marks riding on it (an emoji's U+FE0F)
  .replace(/^\p{M}+/u, '');

/**
 * The store + order # a report is ABOUT, as one pair from one source — for grouping. The
 * two display helpers above each fall back on their own, which is fine for showing a fact
 * but could pair a hand report's store with the order # of a DIFFERENT store's linked order.
 *   · the report typed an order #          -> its own store (or the supplier) + that number,
 *     unless that number was taken from the order on file and ITS store is another one;
 *   · it did not, an online order is linked -> the linked order's store + number, unless the
 *     report names another store (then there is no pair: it stands alone);
 *   · neither                               -> no pair.
 */
export function reportIdentity(r) {
  const typedStore = str(r?.manifest?.store, 120); const typedOrder = str(r?.manifest?.orderNumber, 80);
  const linkedOrder = str(r?.online_order_number, 80); const linkedStore = str(r?.online_store, 120);
  if (typedOrder) {
    // Whose number is it? (api/inbound-issues/manifest-report.js writes the first two.)
    //   · `orderTyped`  — read off the slip: it goes with the slip's store, whatever is linked;
    //   · `orderStore`  — taken from the order on file: it belongs to THAT store;
    //   · neither (saved before 2026-12-04) — unknown. If the linked order has this very
    //     number, it may have been taken from it, so it is treated as that order's.
    const typed = r?.manifest?.orderTyped === true;
    const owner = typed ? '' : str(r?.manifest?.orderStore, 120)
      || (linkedStore && sameKey(linkedOrder) === sameKey(typedOrder) ? linkedStore : '');
    if (owner && typedStore && sameKey(owner) !== sameKey(typedStore)) return null;   // two sources that disagree: no pair
    return { store: typedStore || owner || str(r?.supplier, 120), orderNumber: typedOrder };
  }
  if (!linkedOrder) return null;
  if (typedStore && linkedStore && sameKey(typedStore) !== sameKey(linkedStore)) return null;
  return { store: linkedStore || typedStore || str(r?.supplier, 120), orderNumber: linkedOrder };
}

/**
 * One order, one card (owner, 2026-12-04: "some inbounds have the same order number, from
 * the same supplier — consolidate them into one card"). An order that arrives as several
 * parcels gets a case per parcel; on the page they read as ONE problem with one store to
 * contact, so they are shown together.
 *
 * Reports go together only when BOTH the order # and the store / supplier are known and
 * equal (letters and digits only, any case). A report with no order # stands alone: the
 * same store alone says nothing about it being the same order. The cases themselves are
 * untouched — each is still taken and resolved on its own.
 *
 * Order is kept: a group sits where its first report sat in the list.
 *   -> [{ key, store, orderNumber, rows: [...] }]   (rows.length === 1 = an ordinary card)
 */
export function groupManifestReports(rows) {
  const out = []; const at = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const about = reportIdentity(r);
    const order = sameKey(about?.orderNumber); const store = sameKey(about?.store);
    const key = order && store ? `${store}|${order}` : `#${r?.id}`;
    if (at.has(key)) { out[at.get(key)].rows.push(r); continue; }
    at.set(key, out.length);
    out.push({ key, store: about?.store || reportStore(r), orderNumber: about?.orderNumber || reportOrderNo(r), rows: [r] });
  }
  // Inside a card the parcels read in the order they were reported, whatever the tab's sort,
  // and the card is named the way the first report typed it.
  for (const g of out) {
    if (g.rows.length < 2) continue;
    g.rows.sort((x, y) => Number(x.id) - Number(y.id));
    const first = reportIdentity(g.rows[0]);
    g.store = first.store; g.orderNumber = first.orderNumber;
  }
  return out;
}

/**
 * What a group adds up to. The pair totals are given only when every report in it is a
 * hand report: each of those counts ITS OWN parcel's paper, so they add. A mismatch the app
 * found is counted against the whole order, and adding two of those would count it twice.
 */
export function groupSummary(rows) {
  const n = (f) => rows.filter(f).length;
  const addable = rows.every((r) => r?.type === 'manifest' && r.expected_count != null && r.received_count != null);
  return {
    open: n((r) => r.status === 'open'),
    working: n((r) => r.status === 'in_progress' || r.status === 'waiting'),
    resolved: n((r) => r.status === 'resolved'),
    listed: addable ? rows.reduce((t, r) => t + Number(r.expected_count), 0) : null,
    got: addable ? rows.reduce((t, r) => t + Number(r.received_count), 0) : null,
  };
}

/**
 * The words beside a card's combined total. Not `gapWords`: equal totals across several
 * parcels do NOT mean "different pairs" — one parcel short and another over cancel out, and
 * each parcel still says its own gap right below.
 */
export function groupGapWords(listed, got) {
  if (listed == null || got == null) return '';
  const gap = Number(listed) - Number(got);
  if (gap > 0) return `SHORT by ${gap} in total`;
  if (gap < 0) return `${-gap} EXTRA in total`;
  return 'same total — see each parcel';
}

/** The page's tabs → which case statuses each one holds. */
export const VIEWS = [
  ['open', 'Not taken'],
  ['working', 'Being worked'],
  ['resolved', 'Resolved'],
  ['all', 'All'],
];

/**
 * The name a case is filed under on the Supplier orders pile: what its card shows. A hand
 * report names its own supplier (it can differ from the batch the parcel was received as);
 * any other case has the delivery's supplier.
 */
export const caseSupplier = (r) => (typeof r?.case_supplier === 'string' ? r.case_supplier : str(r?.manifest ? (r.manifest.store || r.online_store || r.supplier) : r?.supplier, 300));   // the server's own answer when it gave one

/** Which pile a case is on (the server's `order_source`). */
export const pileOf = (r) => (r?.order_source === 'online' ? 'online' : 'supplier');

/**
 * The Inbound Issues list as cards, in the list's own order: manifest cases of one order
 * share a card (it sits where the first of them sat), everything else is a card of its own.
 * A card never crosses the piles: a supplier's order and a store's order with the same name
 * and number are two cards, one on each pile. With `urgentFirst` (the New tab) the cards
 * holding an untaken manifest case come first.
 *   -> [{ key, store, orderNumber, rows: [...] }]
 */
export function issueCards(rows, urgentFirst = false) {
  const list = Array.isArray(rows) ? rows : [];
  const of = new Map();
  for (const pile of ['supplier', 'online']) {
    for (const g of groupManifestReports(list.filter((r) => isManifestCase(r) && pileOf(r) === pile))) {
      const card = { ...g, key: `${pile}:${g.key}` };
      for (const r of g.rows) of.set(r.id, card);
    }
  }
  const out = []; const seen = new Set();
  for (const r of list) {
    const g = of.get(r.id) || { key: `#${r.id}`, rows: [r] };
    if (seen.has(g.key)) continue;
    seen.add(g.key); out.push(g);
  }
  if (!urgentFirst) return out;
  const urgent = (g) => g.rows.some((r) => r.status === 'open' && isManifestCase(r));
  return [...out.filter(urgent), ...out.filter((g) => !urgent(g))];
}

/**
 * Whose order # a hand report carries when it is not (known to be) the slip's own store's.
 *   · the number was taken from the order on file for the parcel (`manifest.orderStore`) and
 *     the slip names another store            -> { store, sure: true }
 *   · a report saved before 2026-12-04 (neither `orderTyped` nor `orderStore`) whose parcel is
 *     on file under ANOTHER store with this very number: it may have been taken from that
 *     order — nobody recorded which             -> { store, sure: false }
 *   · typed off the slip, or the same store    -> null
 */
export function orderNumberOwner(r) {
  const m = r?.manifest;
  if (!m || !str(m.orderNumber, 80) || m.orderTyped === true) return null;
  const owner = str(m.orderStore, 120);
  if (owner) return sameKey(owner) !== sameKey(m.store) ? { store: owner, sure: true } : null;
  const linked = str(r?.online_store, 120);
  if (linked && sameKey(linked) !== sameKey(m.store) && sameKey(r?.online_order_number) === sameKey(m.orderNumber)) return { store: linked, sure: false };
  return null;
}
