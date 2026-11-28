// Sending new listings to KicksCrew (docs/context/kickscrew.md "Submit"). Kept out of the
// HTTP handler so every outside call is injectable (`io`) and the whole path can be tested
// against fakes — the suite must never reach the live account.
//
// A PREVIEW plans from the stored copies and sends nothing.
// A SEND does not trust those copies:
//   1. plans once from the stored copies, to learn which Shopify products and KicksCrew
//      models are involved;
//   2. re-reads exactly those LIVE — each Shopify product, each KicksCrew model — and fails
//      closed if either cannot be read (a pair that just sold, or a listing KicksCrew's own
//      app created a minute ago, must not be sent);
//   3. plans again from the fresh data: only what is still "Not on KicksCrew" goes;
//   4. takes the one send claim (two people pressing Send cannot both go);
//   5. writes the audit row BEFORE calling KicksCrew, then one chunk at a time, never
//      retried: a chunk whose answer is lost is recorded as UNCERTAIN and the send stops.
import crypto from 'node:crypto';
import {
  listKcListings, listKcCatalog, listShopifyVariantsForKc, upsertShopifyListingVariants,
  startKcSubmission, finishKcSubmission, claimKcSend, releaseKcSend,
} from './db.js';
import { kcConfigured, kcBatchUpdate, kcModelListings } from './kickscrew.js';
import { shopifyConfigured, shopifyProductListingVariants } from './shopify.js';
import { runKcSync } from './kickscrew-sync.js';
import { kcCompare, kcSubmitPlan, kcStyleKey } from '../../src/lib/kicksCrew.js';

export const KC_SEND_MAX = 500;
const CHUNK = 200;

// Shopify's live row → the shape of a stored shopify_listing_variants row.
const liveToStored = (v) => ({
  variant_id: v.variantId, product_id: v.productId, product_title: v.productTitle || '', status: v.status, image: v.image,
  sku: v.sku || '', size: v.size || '', price: v.price == null ? null : String(v.price), qty: v.qty == null ? null : Number(v.qty), style: v.style || null,
});

export const kcSubmitIo = () => ({
  configured: () => kcConfigured() && shopifyConfigured(),
  shopify: listShopifyVariantsForKc, listings: listKcListings, catalog: listKcCatalog,
  liveProduct: shopifyProductListingVariants,
  saveShopify: (variants) => upsertShopifyListingVariants(variants),
  liveModel: kcModelListings,
  send: kcBatchUpdate,
  auditStart: startKcSubmission, auditFinish: finishKcSubmission,
  claim: claimKcSend, release: releaseKcSend,
  resync: (by) => { runKcSync({ by }).catch(() => {}); },
});

class Refused extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
export const isKcRefusal = (e) => e instanceof Refused;

async function pooled(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) await fn(list[i++]); }));
}

export async function runKcSubmit({ user, keys, pct = 100, dryRun = true, io = kcSubmitIo() }) {
  const by = user?.name || user?.username || '';
  const [shopify, listings, catalog] = await Promise.all([io.shopify(), io.listings(), io.catalog()]);
  const first = kcSubmitPlan(kcCompare({ shopify, listings, catalog }).rows, keys, { pct });

  if (dryRun) {
    await io.auditStart({ by, byId: user?.uid, dryRun: true, items: first.items, result: { skipped: first.skipped } })
      .catch((e) => console.error('[kickscrew/submit] audit (preview):', e.message));
    return { ok: true, dryRun: true, pct, ...first };
  }

  if (!io.configured()) throw new Refused(503, 'KicksCrew or Shopify isn’t set up on this server, so a send cannot be checked.');
  if (!first.items.length) throw new Refused(409, 'Nothing left to send — none of the picked sizes can be listed any more.', { skipped: first.skipped });

  // 2. the live re-read — fail closed
  const productIds = [...new Set(first.items.flatMap((i) => i.product_ids))];
  const models = [...new Set(first.items.map((i) => i.send.model_no))];
  if (!productIds.length) throw new Refused(409, 'Could not tell which Shopify products these sizes belong to. Re-read and try again.');
  const freshShopify = new Map();     // product_id → stored-shape rows ([] when Shopify no longer has it)
  const freshListings = new Map();    // style_key → rows
  try {
    await pooled(productIds, 4, async (id) => {
      const r = await io.liveProduct(id);
      if (r?.error) throw new Error(`Shopify: ${r.error}`);
      freshShopify.set(id, r?.gone ? [] : (r.variants || []).map(liveToStored));
      if (!r?.gone && r?.variants?.length) await Promise.resolve(io.saveShopify(r.variants)).catch(() => {});
    });
    await pooled(models, 4, async (m) => { freshListings.set(kcStyleKey(m), await io.liveModel(m)); });
  } catch (e) {
    throw new Refused(502, `Could not confirm the live stock before sending (${String(e.message || e).slice(0, 140)}). Nothing was sent.`);
  }
  const shopifyNow = [...shopify.filter((v) => !freshShopify.has(v.product_id)), ...[...freshShopify.values()].flat()];
  const listingsNow = [...listings.filter((l) => !freshListings.has(l.style_key)), ...[...freshListings.values()].flat()];

  // 3. plan again, from what is true now
  const plan = kcSubmitPlan(kcCompare({ shopify: shopifyNow, listings: listingsNow, catalog }).rows, first.items.map((i) => i.key), { pct });
  const dropped = [...first.skipped, ...plan.skipped];
  if (!plan.items.length) throw new Refused(409, 'Nothing left to send — the live check found every picked size already listed, sold, or changed.', { skipped: dropped });

  // 4. one send at a time
  const token = crypto.randomUUID();
  if (!(await io.claim(token))) throw new Refused(409, 'Another send to KicksCrew is running. Wait for it to finish, then preview again.');
  const lines = plan.items.map((i) => ({ key: i.key, send: i.send, outcome: 'pending' }));
  const result = { state: 'sending', skipped: dropped, chunks: [], lines };
  let auditId = null;
  try {
    // 5. the record first — a send with no audit row does not happen
    try { auditId = await io.auditStart({ by, byId: user?.uid, dryRun: false, items: plan.items, result }); }
    catch (e) { throw new Refused(500, `Could not write the audit record (${String(e.message || e).slice(0, 120)}). Nothing was sent.`); }

    let stopped = false;
    for (let i = 0; i < lines.length; i += CHUNK) {
      const chunk = lines.slice(i, i + CHUNK);
      if (stopped) { for (const l of chunk) l.outcome = 'not_attempted'; continue; }
      try {
        const r = await io.send(chunk.map((l) => l.send));
        const made = new Set((r.data || []).map((d) => `${kcStyleKey(d.model_no)}|${String(d.size ?? '').toUpperCase()}`));
        const all = r.ok && (r.data || []).length >= chunk.length;
        for (const l of chunk) l.outcome = (all || made.has(`${kcStyleKey(l.send.model_no)}|${String(l.send.size).toUpperCase()}`)) ? 'accepted' : 'failed';
        result.chunks.push({ status: r.status, accepted: chunk.filter((l) => l.outcome === 'accepted').length, errors: r.errors || [], message: r.message || null });
        if (!r.ok) stopped = true;
      } catch (e) {
        // No answer is not a "no": KicksCrew may have created them. Say so, and stop.
        for (const l of chunk) l.outcome = 'uncertain';
        result.chunks.push({ status: null, accepted: 0, errors: [{ message: String(e.message || e).slice(0, 200) }], message: 'No answer from KicksCrew — these may or may not have been created.' });
        stopped = true;
      }
      await Promise.resolve(io.auditFinish(auditId, result)).catch((e) => console.error('[kickscrew/submit] audit (chunk):', e.message));
    }
    const count = (o) => lines.filter((l) => l.outcome === o).length;
    result.state = stopped ? 'stopped' : 'done';
    await Promise.resolve(io.auditFinish(auditId, result)).catch((e) => console.error('[kickscrew/submit] audit (final):', e.message));
    console.log(`[kickscrew/submit] ${by}: ${lines.length} planned, ${count('accepted')} accepted, ${count('failed')} failed, ${count('uncertain')} uncertain`);
    return {
      ok: true, dryRun: false, pct, auditId, items: plan.items, skipped: dropped,
      sent: count('accepted'), failed: count('failed'), uncertain: count('uncertain'), notAttempted: count('not_attempted'),
      errors: result.chunks.flatMap((c) => [...(c.errors || []), ...(c.status === null ? [] : c.message && !c.accepted ? [{ message: c.message }] : [])]),
      lines: lines.map((l) => ({ key: l.key, outcome: l.outcome })),
    };
  } finally {
    await Promise.resolve(io.release(token)).catch(() => {});
    io.resync(by);     // read KicksCrew back so the page shows what is really there now
  }
}
