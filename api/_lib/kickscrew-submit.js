// Sending new listings to KicksCrew (docs/context/kickscrew.md "Submit"). Kept out of the
// HTTP handler so every outside call is injectable (`io`) and the whole path can be tested
// against fakes — the suite must never reach the live account.
//
// A PREVIEW plans from the stored copies and sends nothing.
// A SEND does not trust those copies. In this order:
//   1. plans once from the stored copies, to learn which Shopify products and KicksCrew
//      models are involved;
//   2. takes the ONE send claim — before it reads anything live, so two sends can never both
//      act on the same "it is not listed" (and it proves the claim is still its own before
//      every write: a sender whose claim went stale stops);
//   3. reads the lines of the last hour's sends: a size a recent send accepted, lost the
//      answer for, or died on is HELD — never sent again on the strength of an empty read;
//   4. re-reads LIVE every Shopify product behind the picked lines, saves what Shopify said to
//      our copy (a deleted product leaves it), and THEN — last, so its answer is as fresh as
//      it can be — reads every style code of those shoes on KicksCrew. Any answer missing or
//      unreadable: nothing is sent;
//   5. plans again from the fresh data: only what is still "Not on KicksCrew" goes, and only
//      where every product behind the line was among those re-read;
//   6. writes the audit row BEFORE calling KicksCrew, then one chunk at a time, never retried.
//      Each line's outcome comes from KicksCrew's answer FOR THAT LINE:
//        accepted       its own acknowledgement came back (model + size, one per line)
//        failed         KicksCrew refused (a 4xx for the chunk, or an error naming the line)
//        uncertain      no answer, an unreadable one, a 5xx, or no word on this line
//        not_attempted  the send stopped before reaching it
//      Anything uncertain — or an audit record that cannot be saved — stops the send.
import crypto from 'node:crypto';
import {
  listKcListings, listKcCatalog, listShopifyVariantsForKc, listKcOverrides, replaceShopifyListingProductHeld,
  startKcSubmission, finishKcSubmission, claimKcSend, releaseKcSend, holdKcSend, recentKcSendLines,
} from './db.js';
import { kcConfigured, kcBatchUpdate, kcModelListings } from './kickscrew.js';
import { shopifyConfigured, shopifyProductListingVariants } from './shopify.js';
import { runKcSync } from './kickscrew-sync.js';
import { queueShopifyListingProduct } from './listings-watch.js';
import { kcCompare, kcSubmitPlan, kcStyleKey, kcSizeKey, kcTargetKey, kcApplyOverrides } from '../../src/lib/kicksCrew.js';

export const KC_SEND_MAX = 500;
export const KC_HOLD_MINUTES = 60;
const CHUNK = 200;
const HELD_OUTCOMES = new Set(['pending', 'uncertain', 'accepted']);

// Shopify's live row → the shape of a stored shopify_listing_variants row.
const liveToStored = (v) => ({
  variant_id: v.variantId, product_id: v.productId, product_title: v.productTitle || '', status: v.status, image: v.image,
  sku: v.sku || '', size: v.size || '', price: v.price == null ? null : String(v.price), qty: v.qty == null ? null : Number(v.qty), style: v.style || null,
});

export const kcSubmitIo = () => ({
  configured: () => kcConfigured() && shopifyConfigured(),
  shopify: listShopifyVariantsForKc, listings: listKcListings, catalog: listKcCatalog,
  overrides: listKcOverrides,
  liveProduct: shopifyProductListingVariants,
  saveProduct: (id, variants, token) => replaceShopifyListingProductHeld(token, id, variants),
  requeueProduct: (id) => queueShopifyListingProduct(id),
  liveModel: kcModelListings,
  send: kcBatchUpdate,
  auditStart: startKcSubmission, auditFinish: finishKcSubmission,
  claim: claimKcSend, release: releaseKcSend, hold: holdKcSend,
  recent: () => recentKcSendLines(KC_HOLD_MINUTES),
  resync: (by) => { runKcSync({ by, fresh: true }).catch(() => {}); },
});

class Refused extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
export const isKcRefusal = (e) => e instanceof Refused;

// `n` at a time. EVERY worker has finished before this returns or throws: after the first
// failure no new item is started, the ones in flight are awaited, and only then is the error
// raised — nothing a worker does can land after the request has answered.
async function pooled(list, n, fn) {
  let i = 0; let failed = null;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length && !failed) { try { await fn(list[i++]); } catch (e) { failed = failed || e; } }
  }));
  if (failed) throw failed;
}

// The US size of one acknowledged listing, as a compare key ('' when it has none).
const ackSize = (d) => {
  const us = (Array.isArray(d?.size_values) ? d.size_values : []).find((v) => String(v?.size_system).toUpperCase() === 'US')?.size
    ?? (d?.size_system == null || String(d.size_system).toUpperCase() === 'US' ? d?.size : null);
  return us == null || String(us).trim() === '' ? '' : kcSizeKey(us);
};
// The line an error object names — only when it names a US size (ours are all US): an error
// about "UK 10" says nothing about the US 10 that was sent.
const refKey = (o) => (o && typeof o === 'object' && o.model_no != null && o.size != null && String(o.size).trim() !== ''
  && (o.size_system == null || String(o.size_system).toUpperCase() === 'US') ? kcTargetKey(o.model_no, o.size) : null);
// KicksCrew's `errors` is untyped: whatever it holds, the page gets a list of { message }.
export const kcErrorList = (errors) => (Array.isArray(errors) ? errors : []).map((e) => ({
  message: String(typeof e === 'string' ? e : (e && typeof e === 'object' && (e.message || e.error)) || (e == null ? 'An error with no text.' : JSON.stringify(e))).slice(0, 300),
}));

/**
 * One chunk's answer → an outcome per line (set on the lines), and whether the send must stop.
 * `r` is kcBatchUpdate's answer, or null when the call threw (no answer at all).
 */
export function kcReadAnswer(chunk, r) {
  const all = (o) => { for (const l of chunk) l.outcome = o; };
  if (!r) { all('uncertain'); return { stop: true, why: 'No answer from KicksCrew — these may or may not have been created.' }; }
  const s = Number(r.status);
  if (!(s === 200 || s === 201)) {
    // A plain refusal (bad request, not allowed, not found, unprocessable) wrote nothing.
    // Anything else — a gateway error, a timeout, "too many requests" — settles nothing.
    const refused = [400, 401, 403, 404, 405, 409, 410, 413, 415, 422].includes(s);
    all(refused ? 'failed' : 'uncertain');
    return { stop: true, why: refused ? `KicksCrew refused the request (${s}).` : `KicksCrew answered ${s || 'nothing readable'} — these may or may not have been created.` };
  }
  if (!r.readable || !Array.isArray(r.data)) { all('uncertain'); return { stop: true, why: 'KicksCrew’s answer could not be read — these may or may not have been created.' }; }
  // One acknowledgement covers ONE line: each is used up by the line it names.
  const acks = new Map();
  for (const d of r.data) {
    const z = ackSize(d); const m = kcStyleKey(d?.model_no);
    if (!m || !z) continue;
    acks.set(`${m}|${z}`, (acks.get(`${m}|${z}`) || 0) + 1);
  }
  const refusedLines = new Set();
  for (const e of Array.isArray(r.errors) ? r.errors : []) for (const k of [refKey(e), refKey(e?.item), refKey(e?.data)]) if (k) refusedLines.add(k);
  let unsure = 0;
  for (const l of chunk) {
    const k = kcTargetKey(l.send.model_no, l.send.size);
    const n = acks.get(k) || 0;
    if (n > 0) acks.set(k, n - 1);
    // Acknowledged AND refused is two answers for one line: neither can be believed.
    if (n > 0 && !refusedLines.has(k)) l.outcome = 'accepted';
    else if (n === 0 && refusedLines.has(k)) l.outcome = 'failed';
    else { l.outcome = 'uncertain'; unsure += 1; }
  }
  return unsure ? { stop: true, why: `KicksCrew did not confirm ${unsure} of the lines it was sent — they may or may not have been created.` } : { stop: false, why: null };
}

export async function runKcSubmit({ user, keys, pct = 100, dryRun = true, io = kcSubmitIo() }) {
  const by = user?.name || user?.username || '';
  const [rawShopify, listings, catalog, overrides] = await Promise.all([io.shopify(), io.listings(), io.catalog(), io.overrides ? io.overrides() : []]);
  // Corrections kept on the KicksCrew page (kc_overrides) shape the plan exactly as they
  // shape the page — on the stored copy here, and on Shopify's live answer below. They are
  // read ONCE, so both plans of this send use the same corrections.
  const shopify = kcApplyOverrides(rawShopify, overrides);
  const first = kcSubmitPlan(kcCompare({ shopify, listings, catalog }).rows, keys, { pct });

  if (dryRun) {
    // Every call is recorded — a preview that cannot be recorded is not given.
    try { await io.auditStart({ by, byId: user?.uid, dryRun: true, items: first.items, result: { skipped: first.skipped } }); }
    catch (e) { throw new Refused(500, `Could not record the preview (${String(e.message || e).slice(0, 120)}). Try again.`); }
    return { ok: true, dryRun: true, pct, ...first };
  }

  if (!io.configured()) throw new Refused(503, 'KicksCrew or Shopify isn’t set up on this server, so a send cannot be checked.');
  if (!first.items.length) throw new Refused(409, 'Nothing left to send — none of the picked sizes can be listed any more.', { skipped: first.skipped });

  // 2. one send at a time — claimed BEFORE the live read
  const token = crypto.randomUUID();
  let claimed = false;
  try { claimed = await io.claim(token); } catch (e) { throw new Refused(500, `Could not take the send claim (${String(e.message || e).slice(0, 120)}). Nothing was sent.`); }
  if (!claimed) throw new Refused(409, 'Another send to KicksCrew is running. Wait for it to finish, then preview again.');
  const stillOurs = async () => { try { return (await io.hold(token)) === true; } catch { return false; } };

  try {
    // 3. what the last hour's sends may already have created
    let held;
    try {
      const recent = await io.recent();
      if (!Array.isArray(recent)) throw new Error('unreadable');
      held = new Set(recent.filter((l) => HELD_OUTCOMES.has(l?.outcome) && l?.send?.model_no != null && l?.send?.size != null).map((l) => kcTargetKey(l.send.model_no, l.send.size)));
    } catch (e) { throw new Refused(500, `Could not read the record of recent sends (${String(e.message || e).slice(0, 120)}). Nothing was sent.`); }

    // 4. the live re-read — fail closed. Shopify FIRST, KicksCrew LAST: whatever takes time
    //    (reading and saving Shopify) happens before KicksCrew is asked, so its answer — "this
    //    size is open" — is as fresh as it can be when the write goes. KicksCrew's own Shopify
    //    app writes listings too, and nothing on their side makes a create conditional.
    const productIds = [...new Set(first.items.flatMap((i) => i.product_ids))];
    const models = new Map();          // style key → a readable code
    for (const i of first.items) for (const c of [i.send.model_no, ...(i.codes || [])]) if (kcStyleKey(c)) models.set(kcStyleKey(c), models.get(kcStyleKey(c)) || c);
    if (first.items.some((i) => !i.product_ids?.length)) throw new Refused(409, 'Could not tell which Shopify products these sizes belong to. Re-read and try again.');
    const requeue = (ids) => { for (const id of ids) { try { io.requeueProduct(id); } catch { /* the 30-minute Shopify read repairs it */ } } };
    const liveShopify = new Map();      // product_id → Shopify's variants, as read ([] when it no longer has the product)
    try {
      // The workers only READ. Nothing is saved until every answer is in and checked.
      await pooled(productIds, 4, async (id) => {
        const r = await io.liveProduct(id);
        if (!r || typeof r !== 'object' || r.error) throw new Error(`Shopify: ${r?.error || 'no answer'}`);
        if (r.gone !== true && !Array.isArray(r.variants)) throw new Error('Shopify: the product could not be read');
        const variants = r.gone === true ? [] : r.variants;
        const seen = new Set();
        for (const v of variants) {
          // Each variant once, of THIS product, with a whole-number quantity — an answer about
          // another product, a variant listed twice or a quantity that is not a number is not
          // evidence of what is in stock.
          if (!v || typeof v.variantId !== 'string' || !v.variantId || seen.has(v.variantId)) throw new Error('Shopify: a variant could not be read');
          if (v.productId !== id) throw new Error('Shopify: the answer was about a different product');
          if (typeof v.qty !== 'number' || !Number.isInteger(v.qty)) throw new Error('Shopify: a quantity could not be read');
          seen.add(v.variantId);
        }
        liveShopify.set(id, variants);
      });
    } catch (e) {
      // Some of these products may have changed (one may be gone): the listings watcher reads
      // them all again, so our copy catches up whether or not this send can.
      requeue(productIds);
      throw new Refused(502, `Could not confirm the live stock before sending (${String(e.message || e).slice(0, 140)}). Nothing was sent.`);
    }
    // Our copy learns what Shopify just said — including that a product or a size is gone —
    // BEFORE KicksCrew is read, so it is kept even if that read fails. Each save is made only
    // while the claim is still ours, checked inside the save's own transaction (`held`): a
    // send that was taken over while reading or saving must not write its older answer over
    // the newer sender's. A save that fails is not swallowed — the copy would go on offering
    // stock Shopify no longer has: the product is queued for the watcher, and the send stops.
    const unsaved = []; const savedIds = new Set(); let takenOver = false;
    for (const [id, variants] of liveShopify) {
      if (takenOver) break;
      try { const r = await io.saveProduct(id, variants, token); if (r && r.held === false) takenOver = true; else savedIds.add(id); }
      catch (e) { console.error('[kickscrew/submit] copy:', e.message); unsaved.push(id); }
    }
    // Whatever Shopify confirmed and this send could NOT save — because a save failed, or
    // because the send was taken over and may no longer write — is handed to the listings
    // watcher, which reads each product again: the next sender may not have picked them.
    requeue(productIds.filter((id) => !savedIds.has(id)));
    if (takenOver) throw new Refused(409, 'The live check took too long and another send has started. Nothing was sent. Preview again.');
    if (unsaved.length) {
      throw new Refused(500, `Shopify was read, but our copy of ${unsaved.length} product${unsaved.length === 1 ? '' : 's'} could not be updated, so this page may still show old stock for ${unsaved.length === 1 ? 'it' : 'them'}. Nothing was sent. Try again in a minute.`, { copyNotUpdated: unsaved });
    }
    const freshShopify = new Map([...liveShopify].map(([id, variants]) => [id, variants.map(liveToStored)]));
    // KicksCrew — the last read before the plan.
    const freshListings = new Map();    // style_key → rows
    try {
      await pooled([...models.entries()], 4, async ([key, code]) => {
        const rows = await io.liveModel(code);
        if (!Array.isArray(rows) || rows.some((l) => !l || l.style_key !== key || !Number.isInteger(l.qty) || l.qty < 0 || (l.qty > 0 && (l.us_size == null || String(l.us_size).trim() === ''))))
          throw new Error(`KicksCrew: the listings for ${code} could not be read`);
        freshListings.set(key, rows);
      });
    } catch (e) {
      throw new Refused(502, `Could not confirm the live stock before sending (${String(e.message || e).slice(0, 140)}). Nothing was sent.`);
    }
    const shopifyNow = [...shopify.filter((v) => !freshShopify.has(v.product_id)), ...kcApplyOverrides([...freshShopify.values()].flat(), overrides)];
    const listingsNow = [...listings.filter((l) => !freshListings.has(l.style_key)), ...[...freshListings.values()].flat()];

    // 5. plan again, from what is true now
    const plan = kcSubmitPlan(kcCompare({ shopify: shopifyNow, listings: listingsNow, catalog }).rows, first.items.map((i) => i.key), { pct, held });
    // Every pair behind a line, and every code of its shoe, must be among those just re-read.
    const sure = []; const unsure = [];
    const closed = [];
    for (const i of plan.items) {
      const ok = i.product_ids.length > 0 && i.product_ids.every((id) => freshShopify.has(id))
        && [i.send.model_no, ...(i.codes || [])].every((c) => freshListings.has(kcStyleKey(c)));
      // KicksCrew answers a model it carries with EVERY size, listed or not. The size about to
      // be written must be there, once, with nothing on it — its live word that the slot is open.
      const slot = (freshListings.get(kcStyleKey(i.send.model_no)) || []).filter((l) => l.us_size != null && kcSizeKey(l.us_size) === kcSizeKey(i.send.size));
      if (!ok) unsure.push(i);
      else if (slot.length !== 1 || slot[0].qty !== 0) closed.push(i);
      else sure.push(i);
    }
    const dropped = [...first.skipped, ...plan.skipped,
      ...unsure.map((i) => ({ key: i.key, why: 'Its stock changed while it was being checked. Preview again.' })),
      ...closed.map((i) => ({ key: i.key, why: 'KicksCrew’s live answer did not show this size as open (it may already be listed, or the size is not offered).' }))];
    if (!sure.length) throw new Refused(409, 'Nothing left to send — the live check found every picked size already listed, sold, held or changed.', { skipped: dropped });
    if (!(await stillOurs())) throw new Refused(409, 'The live check took too long and another send has started. Nothing was sent. Preview again.');

    const stamp = (list) => { const at = new Date().toISOString(); for (const l of list) l.at = at; };
    const lines = sure.map((i) => ({ key: i.key, send: i.send, outcome: 'pending' }));
    const result = { state: 'sending', skipped: dropped, chunks: [], lines };
    // 6. the record first — a send with no audit row does not happen
    let auditId;
    try { auditId = await io.auditStart({ by, byId: user?.uid, dryRun: false, items: sure, result }); }
    catch (e) { throw new Refused(500, `Could not write the audit record (${String(e.message || e).slice(0, 120)}). Nothing was sent.`); }

    let stopped = null;                 // why the send stopped, once it has
    let auditFailed = false;
    const save = async () => {
      try { await io.auditFinish(auditId, result); return true; }
      catch (e) { console.error('[kickscrew/submit] audit:', e.message); auditFailed = true; return false; }
    };
    for (let i = 0; i < lines.length; i += CHUNK) {
      const chunk = lines.slice(i, i + CHUNK);
      if (!stopped && !(await stillOurs())) stopped = 'This send’s claim was taken over by another send.';
      if (stopped) { for (const l of chunk) l.outcome = 'not_attempted'; continue; }
      let r = null; let threw = null;
      try { r = await io.send(chunk.map((l) => l.send)); } catch (e) { threw = String(e.message || e).slice(0, 200); }
      const read = kcReadAnswer(chunk, r);
      stamp(chunk);                     // the hour a line is held for runs from ITS write, not from the row's creation
      result.chunks.push({
        status: r ? r.status : null, accepted: chunk.filter((l) => l.outcome === 'accepted').length,
        errors: [...kcErrorList(r?.errors), ...(threw ? [{ message: threw }] : [])], message: read.why || r?.message || null,
      });
      if (read.stop) stopped = read.why;
      // The record of this chunk must be on disk before the next one goes.
      if (!(await save()) && !stopped) stopped = 'The record of the send could not be saved, so it was stopped.';
    }
    const count = (o) => lines.filter((l) => l.outcome === o).length;
    result.state = stopped ? 'stopped' : 'done';
    if (stopped) result.stopped = stopped;
    await save();
    console.log(`[kickscrew/submit] ${by}: ${lines.length} planned, ${count('accepted')} accepted, ${count('failed')} failed, ${count('uncertain')} uncertain, ${count('not_attempted')} not attempted`);
    return {
      ok: true, dryRun: false, pct, auditId, items: sure, skipped: dropped,
      sent: count('accepted'), failed: count('failed'), uncertain: count('uncertain'), notAttempted: count('not_attempted'),
      stopped: stopped || null, auditFailed,
      errors: result.chunks.flatMap((c) => [...(c.errors || []), ...(c.message ? [{ message: c.message }] : [])]),
      lines: lines.map((l) => ({ key: l.key, outcome: l.outcome })),
    };
  } finally {
    await Promise.resolve(io.release(token)).catch(() => {});
    try { io.resync(by); } catch { /* the page re-reads on its own schedule */ }     // read KicksCrew back, AFTER the write
  }
}
