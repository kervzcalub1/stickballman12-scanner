// POST /api/kickscrew/fix
//   { productIds: [gid], variantIds: [gid], code?, size?, shopify: bool }
//       Correct the style code of the product(s) and/or the size of the variant(s) behind one
//       line of the KicksCrew page.
//       shopify: false → kept on this page only (kc_overrides). Shopify is not touched; the
//                        compare, the catalogue lookups and a send read Shopify as if it said so.
//       shopify: true  → written to the Shopify listing: the product TITLE gets `(CODE)` (any
//                        code it carried is replaced), the variant's SIZE option gets the new
//                        value. Logged in shopify_listing_edits. A page-only correction of the
//                        same thing is dropped — Shopify now says it itself.
//   { clear: true, productIds, variantIds, what: 'code' | 'size' | 'both' }
//       Undo a page-only correction.
//   -> { ok, done: [{ target, kind, value, where: 'page' | 'shopify' }], failed: [{ target, kind, error }] }
// PH + admin (the same people who can edit a Shopify listing on Shopify Listings).
// docs/context/kickscrew.md "Fix a style code or a size".
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import {
  dbConfigured, shopifyCopyForKcFix, saveKcOverrides, deleteKcOverrides,
  setShopifyCopyTitle, setShopifyCopySize, insertShopifyListingEdits,
} from '../_lib/db.js';
import {
  shopifyConfigured, shopifyListingState, shopifyUpdateProduct, shopifyVariantSize, shopifySetVariantSize, styleFromTitle,
} from '../_lib/shopify.js';
import { queueShopifyListingProduct } from '../_lib/listings-watch.js';
import { kcCodeOk, kcSizeOk, kcTitleWithCode } from '../../src/lib/kicksCrew.js';

const VARIANT_ID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;
const PRODUCT_ID = /^gid:\/\/shopify\/Product\/\d+$/;
const ids = (v, re, max) => [...new Set((Array.isArray(v) ? v : []).map(String))].filter((x) => re.test(x)).slice(0, max);

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 40 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const productIds = ids(body.productIds, PRODUCT_ID, 20);
  const variantIds = ids(body.variantIds, VARIANT_ID, 60);
  const by = user.name || user.username || String(user.uid);

  try {
    // Only what our copy of Shopify holds can be targeted, and a variant only together
    // with its own product.
    const copy = await shopifyCopyForKcFix(productIds, variantIds);
    const products = new Map(); const variants = new Map();
    for (const v of copy) {
      if (productIds.includes(v.product_id) && !products.has(v.product_id)) products.set(v.product_id, v);
      if (variantIds.includes(v.variant_id)) variants.set(v.variant_id, v);
    }

    if (body.clear === true) {
      const what = ['code', 'size', 'both'].includes(body.what) ? body.what : 'both';
      const targets = [...(what !== 'size' ? productIds : []), ...(what !== 'code' ? variantIds : [])];
      const n = await deleteKcOverrides(targets);
      console.log(`[kickscrew/fix] ${n} page-only correction(s) cleared by ${user.username || user.uid}`);
      return send(res, 200, { ok: true, cleared: n });
    }

    const code = body.code == null ? '' : String(body.code).trim().replace(/[‐-―−]/g, '-');
    const size = body.size == null ? '' : String(body.size).trim();
    if (!code && !size) return send(res, 400, { ok: false, error: 'Enter a style code or a size.' });
    if (code && !kcCodeOk(code)) return send(res, 400, { ok: false, error: `“${code}” doesn’t look like a style code (letters, digits and hyphens, at least three digits — DD1391-100, 1K80-191-303-WHT).` });
    if (size && !kcSizeOk(size)) return send(res, 400, { ok: false, error: `“${size}” isn’t a size (9, 10.5, 7Y, 12C, 8.5W).` });
    if (code && !products.size) return send(res, 400, { ok: false, error: 'That line has no Shopify product to put a style code on.' });
    if (size && !variants.size) return send(res, 400, { ok: false, error: 'That line has no Shopify size to change.' });
    // One size typed for several variants would give them all the same size. A line is one
    // size, but it can hold two variants of it (two records of one shoe) — those may share it.
    if (size && new Set([...variants.values()].map((v) => v.product_id)).size !== variants.size)
      return send(res, 400, { ok: false, error: 'Two of those sizes belong to the same Shopify product, so they can’t both become one size.' });

    const done = []; const failed = [];

    if (body.shopify !== true) {
      const rows = [
        ...(code ? [...products.values()].map((p) => ({ target: p.product_id, kind: 'code', value: code, productId: p.product_id, productTitle: p.product_title, oldValue: p.style || null })) : []),
        ...(size ? [...variants.values()].map((v) => ({ target: v.variant_id, kind: 'size', value: size, productId: v.product_id, productTitle: v.product_title, oldValue: v.size || null })) : []),
      ];
      await saveKcOverrides(rows, by);
      for (const r of rows) done.push({ target: r.target, kind: r.kind, value: r.value, where: 'page' });
      console.log(`[kickscrew/fix] page-only: ${rows.length} correction(s) by ${user.username || user.uid}`);
      return send(res, 200, { ok: true, done, failed });
    }

    // ── Shopify too ──
    if (!shopifyConfigured()) return send(res, 503, { ok: false, error: 'Shopify isn’t set up on this server, so the listing can’t be changed. Keep the correction on this page instead.' });
    const edits = []; const settled = [];
    if (code) {
      // Shopify's title is read NOW and the new one built from that — never from our copy,
      // which may be half an hour old.
      const state = await shopifyListingState([], [...products.keys()]);
      if (state.error) return send(res, 502, { ok: false, error: `Shopify could not be read (${state.error}). Nothing was changed.` });
      for (const [pid, p] of products) {
        const live = state.products.get(pid);
        if (!live) { failed.push({ target: pid, kind: 'code', error: 'Shopify no longer has that product.' }); continue; }
        const title = kcTitleWithCode(live.title, code);
        if (title !== live.title) {
          const r = await shopifyUpdateProduct({ id: pid, title });
          if (r.error) { failed.push({ target: pid, kind: 'code', error: r.error }); continue; }
          edits.push({ target: 'product', refId: pid, productId: pid, productTitle: title, style: code, size: null, field: 'title', oldValue: live.title, newValue: title, source: 'kickscrew' });
        }
        await setShopifyCopyTitle(pid, title, styleFromTitle(title) || code).catch((e) => console.warn('[kickscrew/fix] copy title:', e.message));
        queueShopifyListingProduct(pid);
        settled.push(pid);
        done.push({ target: pid, kind: 'code', value: code, where: 'shopify', title });
      }
    }
    if (size) {
      for (const [vid, v] of variants) {
        const live = await shopifyVariantSize(vid);
        if (live.error) { failed.push({ target: vid, kind: 'size', error: live.error }); continue; }
        if (live.size !== size) {
          const r = await shopifySetVariantSize(live.productId, vid, live.optionName, size);
          if (r.error) { failed.push({ target: vid, kind: 'size', error: r.error }); continue; }
          edits.push({ target: 'variant', refId: vid, productId: live.productId, productTitle: live.productTitle, style: v.style || null, size, field: 'size', oldValue: live.size, newValue: size, source: 'kickscrew' });
        }
        await setShopifyCopySize(vid, size).catch((e) => console.warn('[kickscrew/fix] copy size:', e.message));
        queueShopifyListingProduct(live.productId);
        settled.push(vid);
        done.push({ target: vid, kind: 'size', value: size, where: 'shopify' });
      }
    }
    // Shopify says it itself now: a page-only correction of the same thing would only mask
    // a later change made on Shopify.
    if (settled.length) await deleteKcOverrides(settled).catch((e) => console.warn('[kickscrew/fix] drop override:', e.message));
    if (edits.length) await insertShopifyListingEdits(edits, by).catch((e) => console.warn('[kickscrew/fix] audit:', e.message));
    console.log(`[kickscrew/fix] shopify: ${edits.length} field(s) changed, ${failed.length} failed, by ${user.username || user.uid}`);
    return send(res, failed.length && !done.length ? 502 : 200, { ok: done.length > 0 || !failed.length, done, failed, error: failed.length && !done.length ? failed[0].error : undefined });
  } catch (e) {
    console.error('[kickscrew/fix]', e.message);
    return send(res, 500, { ok: false, error: 'Could not save the correction.' });
  }
}
