// Correct the quantity of ONE KicksCrew listing (docs/context/kickscrew.md "Correct a count").
//
// The Oversell check shows KicksCrew offering more pairs than Shopify has. Our copy of
// Shopify can be up to 30 minutes old, so nothing here trusts it: both sides are read LIVE,
// the compare is run again on those answers, and only then is anything decided.
//
//   check  → the live numbers for the line (Shopify now, KicksCrew now). Writes nothing.
//   write  → sets the KicksCrew quantity to the number the person typed. Never more than
//            Shopify has live (that would BE an oversell), price untouched
//            (`skipPriceUpdate`), 0 delists the size. One listing, one write, never retried.
//
// The write goes through `kcBatchUpdate`, which refuses unless KC_SEND=on — the same owner
// switch as Send. It takes the one send claim, so it can never run across a Send.
import crypto from 'node:crypto';
import { kcSubmitIo } from './kickscrew-submit.js';
import { kcBatchUpdate, kcSendEnabled } from './kickscrew.js';
import { kcCompare, kcApplyOverrides, kcStyleKey } from '../../src/lib/kicksCrew.js';

export class KcQtyRefused extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
// The lines a count can be corrected on: KicksCrew holds a listing, and it disagrees with
// Shopify (or no Shopify size stands behind it at all).
export const KC_QTY_STATUSES = ['oversell', 'under', 'only_kc'];

const liveToStored = (v) => ({
  variant_id: v.variantId, product_id: v.productId, product_title: v.productTitle || '', status: v.status, image: v.image,
  sku: v.sku || '', size: v.size || '', price: v.price == null ? null : String(v.price), qty: v.qty == null ? null : Number(v.qty), style: v.style || null,
});
export const kcQtyIo = () => ({ ...kcSubmitIo(), sendQty: (items) => kcBatchUpdate(items, { skipPriceUpdate: true }), sendOn: kcSendEnabled });

// Both sides read live, the compare run again → the line as it is NOW.
async function liveLine(key, io) {
  const [rawShopify, listings, catalog, overrides] = await Promise.all([io.shopify(), io.listings(), io.catalog(), io.overrides ? io.overrides() : []]);
  const shopify = kcApplyOverrides(rawShopify, overrides);
  const stored = kcCompare({ shopify, listings, catalog }).rows.find((r) => r.key === key);
  if (!stored) throw new KcQtyRefused(409, 'That line is no longer on the page — it may already match. Re-read and look again.');
  if (!KC_QTY_STATUSES.includes(stored.status) || !stored.kc_ids?.length)
    throw new KcQtyRefused(409, 'Only a line where KicksCrew’s count differs from Shopify’s can be corrected here.');

  // Shopify, live — every product behind the line.
  const fresh = [];
  const ids = stored.product_ids || [];
  if (stored.no_pid_qty > 0) throw new KcQtyRefused(409, 'Some of this size’s Shopify stock cannot be read live, so its count cannot be confirmed here.');
  for (const id of ids) {
    let r;
    try { r = await io.liveProduct(id); } catch (e) { r = { error: String(e.message || e) }; }
    if (!r || typeof r !== 'object' || r.error || (r.gone !== true && !Array.isArray(r.variants)))
      throw new KcQtyRefused(502, `Shopify could not be read live (${String(r?.error || 'no answer').slice(0, 120)}). Nothing was changed.`);
    for (const v of r.gone === true ? [] : r.variants) {
      if (!v || v.productId !== id || typeof v.qty !== 'number' || !Number.isInteger(v.qty))
        throw new KcQtyRefused(502, 'Shopify’s live answer could not be read in full. Nothing was changed.');
      fresh.push(liveToStored(v));
    }
  }
  // KicksCrew, live — every spelling of the shoe's code.
  const models = new Map();
  for (const c of [stored.model_no, ...(stored.codes || [])]) if (kcStyleKey(c)) models.set(kcStyleKey(c), models.get(kcStyleKey(c)) || c);
  const freshListings = new Map();
  for (const [k, code] of models) {
    let rows;
    try { rows = await io.liveModel(code); } catch (e) { throw new KcQtyRefused(502, `KicksCrew could not be read live (${String(e.message || e).slice(0, 120)}). Nothing was changed.`); }
    if (!Array.isArray(rows) || rows.some((l) => !l || l.style_key !== k || !Number.isInteger(l.qty) || l.qty < 0))
      throw new KcQtyRefused(502, `KicksCrew’s live answer for ${code} could not be read in full. Nothing was changed.`);
    freshListings.set(k, rows);
  }
  const fromShopify = new Set(ids);
  const shopifyNow = [...shopify.filter((v) => !fromShopify.has(v.product_id)), ...kcApplyOverrides(fresh, overrides)];
  const listingsNow = [...listings.filter((l) => !freshListings.has(l.style_key)), ...[...freshListings.values()].flat()];
  const now = kcCompare({ shopify: shopifyNow, listings: listingsNow, catalog }).rows.find((r) => r.key === key);
  if (!now || !now.kc_ids?.length)
    return { stored, gone: true, shopQty: now?.shop_qty ?? 0, kcQty: 0 };
  const mine = listingsNow.filter((l) => now.kc_ids.includes(l.id) && Number(l.qty) > 0);
  return { stored, now, shopQty: Number(now.shop_qty) || 0, kcQty: Number(now.kc_qty) || 0, listings: mine };
}

export async function runKcQty({ user, key, qty = null, check = true, io = kcQtyIo() }) {
  const by = user?.name || user?.username || '';
  if (!io.configured()) throw new KcQtyRefused(503, 'KicksCrew or Shopify isn’t set up on this server, so the live counts cannot be read.');
  const first = await liveLine(key, io);
  const facts = (l) => ({
    key, title: l.stored.title || '', style: l.stored.style || l.stored.model_no || '', size: l.stored.size || l.now?.size || '',
    shopQty: l.shopQty, kcQty: l.kcQty, hasShopify: (l.stored.product_ids || []).length > 0,
    listings: (l.listings || []).length, price: l.listings?.[0]?.price ?? null,
    status: l.gone ? 'gone' : l.now.status,
  });
  if (check) return { ok: true, check: true, ...facts(first) };

  // ── the write ──
  if (first.gone) throw new KcQtyRefused(409, 'KicksCrew no longer lists this size, so there is nothing to correct.');
  if (!Number.isInteger(qty) || qty < 0 || qty > 9999) throw new KcQtyRefused(400, 'The count must be a whole number, 0 or more.');
  if (first.listings.length !== 1)
    throw new KcQtyRefused(409, `KicksCrew holds ${first.listings.length} listings for this size, so one count cannot be set here. Correct it in the KicksCrew seller portal.`);
  if (qty > first.shopQty)
    throw new KcQtyRefused(409, `Shopify has ${first.shopQty} of this size right now. KicksCrew cannot be set to ${qty} — that would be an oversell. Correct the Shopify count first if it is wrong.`, { shopQty: first.shopQty, kcQty: first.kcQty });
  if (qty === first.kcQty) throw new KcQtyRefused(409, `KicksCrew already shows ${qty} for this size.`, { shopQty: first.shopQty, kcQty: first.kcQty });
  if (!io.sendOn()) throw new KcQtyRefused(503, 'Writing to KicksCrew is switched off on this server (KC_SEND is not on). The live counts above are correct; nothing was changed.');

  const token = crypto.randomUUID();
  let claimed = false;
  try { claimed = await io.claim(token); } catch (e) { throw new KcQtyRefused(500, `Could not take the send claim (${String(e.message || e).slice(0, 120)}). Nothing was changed.`); }
  if (!claimed) throw new KcQtyRefused(409, 'A send to KicksCrew is running right now. Try again in a minute. Nothing was changed.');
  try {
    // Read again UNDER the claim: this is the answer the write stands on.
    const l = await liveLine(key, io);
    if (l.gone || l.listings.length !== 1) throw new KcQtyRefused(409, 'The listing changed while this was being checked. Nothing was changed — open the line again.');
    if (qty > l.shopQty) throw new KcQtyRefused(409, `Shopify has ${l.shopQty} of this size right now, so KicksCrew cannot be set to ${qty}. Nothing was changed.`, { shopQty: l.shopQty, kcQty: l.kcQty });
    if (qty === l.kcQty) throw new KcQtyRefused(409, `KicksCrew already shows ${qty} for this size.`, { shopQty: l.shopQty, kcQty: l.kcQty });
    const target = l.listings[0];
    const price = Number(target.price);
    if (!Number.isInteger(price) || price < 1) throw new KcQtyRefused(409, 'The listing’s price could not be read, so the count was not sent (KicksCrew needs it in the request). Nothing was changed.');
    const line = { key, kind: 'qty', model_no: target.model_no, size_system: target.size_system, size: target.size, from: l.kcQty, to: qty, shopQty: l.shopQty, title: l.stored.title || '' };
    let auditId;
    try { auditId = await io.auditStart({ by, byId: user?.uid, dryRun: false, items: [line], result: { kind: 'qty', state: 'sending' } }); }
    catch (e) { throw new KcQtyRefused(500, `The record of this change could not be written (${String(e.message || e).slice(0, 120)}), so it was not sent. Nothing was changed.`); }
    if ((await io.hold(token)) !== true) throw new KcQtyRefused(409, 'Another send took over. Nothing was changed.');

    let r; let threw = null;
    try { r = await io.sendQty([{ model_no: target.model_no, size_system: target.size_system, size: target.size, qty, price }]); }
    catch (e) { threw = String(e.message || e).slice(0, 200); }
    const s = Number(r?.status);
    const refused = !threw && [400, 401, 403, 404, 405, 409, 410, 413, 415, 422].includes(s);
    const accepted = !threw && (s === 200 || s === 201) && r.readable === true && !(r.errors || []).length;
    const state = accepted ? 'accepted' : refused ? 'failed' : 'uncertain';
    const result = { kind: 'qty', state, from: l.kcQty, to: qty, shopQty: l.shopQty, status: s || null, error: threw || r?.message || (r?.errors || []).map((e) => (typeof e === 'string' ? e : e?.message || JSON.stringify(e))).join(' · ') || null };
    let auditFailed = false;
    try { await io.auditFinish(auditId, result); } catch { auditFailed = true; }
    return { ok: accepted, check: false, ...result, auditFailed, key, title: line.title, style: target.model_no, size: target.size };
  } finally {
    await Promise.resolve(io.release(token)).catch(() => {});
    try { io.resync(by); } catch { /* the page re-reads on its own schedule */ }
  }
}
