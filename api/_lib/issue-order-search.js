// Inbound Issues → "Find the order email" — the half that opens mailboxes and the database
// (docs/context/inbound-issues.md, 2026-12-10). The reading and assembling is order-file.js.
//
// A person types the ORDER NUMBER on a case (and may pick the merchant). In the background:
//   1. every email carrying that number, in EVERY connected mailbox (Gmail + Yahoo);
//   2. every tracking number those emails give (from a labelled place) → every email carrying
//      THAT number: the carrier's notices and the shop's parcel email often carry only the
//      tracking number, or the shop's second number for the same order;
//   3. stop. One hop, each term searched once, with caps that are SAID when hit.
// Each email becomes a line of evidence (subject / sender / date + the facts read — no body is
// kept), the file is assembled from the lines that are USED, and beside each parcel goes what
// we scanned in under that tracking number. A reader, not a decider: no stock, cost or order
// is changed, and nothing here calls a parcel short or wrong.
import { mail } from './mail-reader.js';
import { rowFromItem } from '../cart/receipt-email.js';
import { listMailAccounts, receivedByTracking, getInboundIssue, patchInboundIssueOrderLookup, claimInboundIssueOrderSearch, saveInboundIssueOrderLookupIf } from './db.js';
import { evidenceOf, settleEvidence, assembleFile, fileSummary, isUsed, trackKey, FILE_VERSION } from './order-file.js';

export { fromMerchant } from './order-file.js';
export const ORDER_NO_MIN = 5;
export const ORDER_NO_MAX = 60;
/** What was typed → the number we search for, or null. Letters, digits, - _ . only. */
export function cleanOrderNumber(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;   // text only: never a list or an object turned into words
  const s = String(v ?? '').trim().replace(/^#+/, '').replace(/\s+/g, '').toUpperCase();
  if (s.length < ORDER_NO_MIN || s.length > ORDER_NO_MAX) return null;
  // An order number has a digit in it: "ORDER" is a word, and every email carries it.
  return /^[A-Z0-9][A-Z0-9._-]*$/.test(s) && /\d/.test(s) ? s : null;
}
/** A merchant's name as typed: text only (never an object turned into words), 2–60 characters. */
export const cleanMerchant = (v) => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s.length >= 2 ? s.slice(0, 60) : null;
};

// Bounds (said on the case when hit, never silently).
export const CAPS = { perFolder: 40, trackings: 12, perTracking: 10, emails: 120, parses: 4 };
// A search still "running" after this long died with its server: the page offers Search again.
export const STALE_MS = 6 * 60_000;
export const isRunning = (l, now = Date.now()) => l?.state === 'running' && now - Date.parse(l.startedAt || 0) < STALE_MS;

/** What we scanned in under each of the file's tracking numbers. -> { [tracking]: { boxes, pairs, items } } */
async function receivedFor(file, io) {
  const keys = (file?.parcels || []).map((p) => p.tracking);
  if (!keys.length) return {};
  const rows = await (io.received || receivedByTracking)(keys);
  const out = {};
  for (const r of rows) {
    const o = out[r.key] || (out[r.key] = { boxes: [], pairs: 0, items: [] });
    const tag = `${r.batch_code}${r.box_number != null ? ` · box ${r.box_number}` : ''}`;
    if (!o.boxes.some((b) => b.tag === tag)) o.boxes.push({ tag, batchId: Number(r.batch_id), date: r.date_received || null, ...(r.by_ending ? { byEnding: true } : {}) });
    if (r.sku && Number(r.n) > 0) { o.items.push({ sku: r.sku, size: r.size, qty: Number(r.n) }); o.pairs += Number(r.n); }
  }
  return out;
}

/** Evidence + ticks → the saved file (assembled, with what we received beside each parcel). */
export async function buildLookup(base, { io = {}, now = () => new Date() } = {}) {
  const file = assembleFile(base.emails, base.overrides);
  let received = {};
  try { received = await receivedFor(file, io); } catch (e) { console.error('[issue-order-search] received', e.message); }
  return { ...base, v: FILE_VERSION, file, received, receivedAt: now().toISOString(), found: (base.emails || []).length > 0 };
}

/**
 * The whole search. Never throws for "nothing found" or a mailbox that could not answer — both
 * are said in `coverage`. -> the lookup to save (state 'done').
 */
export async function gatherOrderFile(orderNumber, merchant, { io = {}, by = null, now = () => new Date(), startedAt = null } = {}) {
  const search = io.search || ((t, o) => mail.search(t, o));
  const coverage = { mailboxes: [], errors: [], capped: [], searched: [] };
  const base = { orderNumber, merchant: merchant || null, by, startedAt: startedAt || now().toISOString(), at: null, state: 'done', emails: [], overrides: {}, coverage };
  try {
    const accounts = (await (io.accounts || listMailAccounts)()).filter((a) => a.enabled !== false);
    coverage.mailboxes = accounts.map((a) => a.provider || a.mailbox).filter(Boolean);
  } catch (e) { console.error('[issue-order-search] accounts', e.message); }
  if (!coverage.mailboxes.length) {
    coverage.errors.push('No mailbox is connected (Settings → Mailboxes), so nothing was searched.');
    return buildLookup({ ...base, at: now().toISOString() }, { io, now });
  }
  const seen = new Map();   // email key → evidence
  const take = (emails, via) => {
    for (const e of emails) {
      if (seen.size >= CAPS.emails) { if (!coverage.capped.includes('emails')) coverage.capped.push('emails'); break; }
      const ev = evidenceOf(e, { orderNumber, merchant, via });
      if (!seen.has(ev.key)) seen.set(ev.key, { ev, raw: e });
    }
  };
  const ask = async (term, perFolder) => {
    coverage.searched.push(term);
    try {
      const r = await search(term, { perFolder });
      for (const x of r.errors || []) coverage.errors.push(`${x.mailbox}: could not be searched (${String(x.error).slice(0, 120)})`);
      return r.emails || [];
    } catch (e) { coverage.errors.push(`The mailbox search for ${term} failed (${String(e.message).slice(0, 160)}).`); return []; }
  };

  // 1. The order number.
  take(await ask(orderNumber, CAPS.perFolder), { hop: 'order' });

  // An order email no reader knows may still be a receipt the receipt parser can read
  // (Shoe Palace's "Order #SP… confirmed", a store receipt): a few, strongest first.
  let parses = 0;
  for (const s of seen.values()) {
    if (parses >= CAPS.parses) break;
    if (!(s.ev.strong && s.ev.kind === 'other')) continue;
    parses += 1;
    try {
      const out = await (io.parse || ((e) => mail.parse(e)))({ ...s.raw, html: s.raw.html || '' });
      const items = (out?.parsed?.items || []).map(rowFromItem).filter((r) => r.sku || r.name);
      if (!out?.post || !items.length) continue;
      s.ev.kind = 'confirmation'; s.ev.reader = 'receipt-parser';
      s.ev.facts.items = items.slice(0, 200).map((r) => ({ name: r.name, size: r.size, qty: r.qty, price: r.totalPrice, ...(r.sku ? { styleCode: r.sku } : {}) }));
      s.ev.why = s.ev.why.filter((w) => !/nothing was read/.test(w));
    } catch (e) { console.error('[issue-order-search] parse', e.message); }
  }

  // 2. The tracking numbers the order's OWN emails gave → the emails about each parcel.
  const tracks = [];
  for (const { ev } of seen.values()) {
    if (!ev.strong) continue;
    for (const t of ev.facts.tracking) if (!tracks.some((x) => x.number === t.number)) tracks.push({ number: t.number, by: ev.key });
  }
  if (tracks.length > CAPS.trackings) coverage.capped.push('trackings');
  for (const t of tracks.slice(0, CAPS.trackings)) {
    take(await ask(t.number, CAPS.perTracking), { hop: 'tracking', tracking: t.number, by: t.by });
  }
  // 3. Stop: a tracking number first seen in step 2 is shown on its parcel, not searched again.

  // Which of the emails found by a tracking number really belong to this order.
  base.emails = settleEvidence([...seen.values()].map((s) => s.ev), { merchant }).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return buildLookup({ ...base, at: now().toISOString() }, { io, now });
}

// ---- The job -----------------------------------------------------------------------------------
/**
 * Start a search for a case and return at once. The case shows "searching…" (state 'running')
 * and fills in when the answer is saved — the page hears about it through the live stream.
 * The start is ONE statement in the database (claimInboundIssueOrderSearch), so two clicks —
 * or two servers — cannot both search; `startedAt` is the search's identity from then on.
 * -> { started: true } | { started: false, why: 'gone' | 'running' }
 */
export async function startOrderSearch(issueId, orderNumber, merchant, { actor = null, io = {}, now = () => new Date(), wait = false } = {}) {
  if (!(await getInboundIssue(issueId))) return { started: false, why: 'gone' };
  const startedAt = now().toISOString();
  const mine = { v: FILE_VERSION, state: 'running', orderNumber, merchant: merchant || null, by: actor, startedAt };
  if (!(await claimInboundIssueOrderSearch(issueId, mine, STALE_MS, now().getTime()))) return { started: false, why: 'running' };
  const job = (async () => {
    try {
      const lookup = await gatherOrderFile(orderNumber, merchant, { io, by: actor, now, startedAt });
      // Saved only if the case still holds THIS search: a job that outlived its 6 minutes and
      // was replaced by a newer search must not write over it.
      await saveInboundIssueOrderLookupIf(issueId, { startedAt, lookup: { ...lookup, rev: 1 }, actor, summary: fileSummary(lookup) });
    } catch (e) {
      console.error('[issue-order-search] job', e.message);
      await patchInboundIssueOrderLookup(issueId, { ...mine, state: 'failed', at: now().toISOString(), error: 'The search stopped before it finished. Search again.' }, { ifStartedAt: startedAt })
        .catch((e2) => console.error('[issue-order-search] job state', e2.message));
    }
  })();
  if (wait) await job;
  return { started: true };
}

// A change to a finished file (a tick, a re-read of what we received): read it, rebuild it,
// and save it only if nothing else changed it meanwhile — else once more on the fresh file.
async function changeFile(issueId, change, { io, now, actor = null }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const row = await getInboundIssue(issueId);
    const l = row?.order_lookup;
    if (!l || l.state !== 'done') return { ok: false, why: 'none' };
    const next = change(l);
    if (next.why) return { ok: false, why: next.why };
    const rev = Number(l.rev) || 0;
    const lookup = { ...(await buildLookup(next.base, { io, now })), rev: rev + 1 };
    const saved = await saveInboundIssueOrderLookupIf(issueId, { startedAt: l.startedAt, rev, lookup, actor, summary: next.summary || null });
    if (saved) return { ok: true, row: saved };
  }
  return { ok: false, why: 'busy' };
}

/** A person ticks an email in or out: the file is built again from the saved evidence — no mailbox search. */
export function setEmailUsed(issueId, key, on, { actor = null, io = {}, now = () => new Date() } = {}) {
  return changeFile(issueId, (l) => {
    const ev = (l.emails || []).find((e) => e.key === key);
    if (!ev) return { why: 'email' };
    const overrides = { ...(l.overrides || {}) };
    // Back to what the system would do by itself = no override kept.
    if (!!on === !!ev.strong) delete overrides[key]; else overrides[key] = { on: !!on, by: actor, at: now().toISOString() };
    return { base: { ...l, overrides }, summary: `Order emails: “${String(ev.subject || 'no subject').slice(0, 80)}” ${on ? 'is now used' : 'is no longer used'} for #${l.orderNumber}` };
  }, { io, now, actor });
}

/** Read again what we scanned in under the file's tracking numbers (boxes get received after a search). */
export function refreshReceived(issueId, { io = {}, now = () => new Date() } = {}) {
  return changeFile(issueId, (l) => ({ base: l }), { io, now });
}

export { isUsed, trackKey };
