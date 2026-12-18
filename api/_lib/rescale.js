// Rescale by 1ID: the one set of rules for "may this pair be rescaled", shared by the
// single endpoint (items/rescale.js) and the whole-list one (items/rescale-bulk.js), so
// the two can never disagree. See docs/context/rescale.md.
import { getItemByVin, rescaleItem, inboundHoldsByVin, inboundHoldMessage, setItemsSku, setItemsSize, setItemUpc } from './db.js';
import { normalizeStatus, isTerminalStatus } from './statuses.js';
import { normalizeSize, upcDigits } from '../../src/lib/codes.js';

const SKU_RE = /^[A-Z0-9][A-Z0-9 \-./]{1,39}$/;   // same shape items/set-sku.js accepts
const clean = (v, n) => String(v ?? '').trim().slice(0, n) || null;
const skuKey = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (sku, size) => `${sku || '—'}${size ? ` size ${size}` : ''}`;

/**
 * "Box is right, fix the record" (rescale.md → Box barcode, then 1ID): the scanner compared
 * the barcode on the box with our record, they disagreed, and the box won. The 1ID stays;
 * the style code and/or size on the record become what the box says, through the same two
 * functions the Inventory page's own corrections use (each writes its history line).
 * Returns what changed — { sku_from, sku_to, size_from, size_to, cost_check } — or null when
 * the fix asks for nothing different. Throws a refusal ({ refusal }) for a value we won't store.
 */
export async function applyBoxFix(it, fix, by) {
  const toSku = String(fix?.sku || '').trim().toUpperCase();
  const toSize = fix?.size ? normalizeSize(fix.size) : null;
  if (toSku && !SKU_RE.test(toSku)) throw Object.assign(new Error('bad sku'), { refusal: `${it.vin}: the style code from the box (${toSku.slice(0, 40)}) is not one we can save — fix this pair on the Inventory page.` });
  if (fix?.size && !toSize) throw Object.assign(new Error('bad size'), { refusal: `${it.vin}: the size from the box (${String(fix.size).slice(0, 12)}) is not one we can save — fix this pair on the Inventory page.` });
  const skuChanged = !!toSku && skuKey(toSku) !== skuKey(it.sku);
  const sizeChanged = !!toSize && toSize !== (normalizeSize(it.size) || String(it.size || ''));
  if (!skuChanged && !sizeChanged) return null;
  const reason = 'rescale: the box barcode says so';
  if (skuChanged) {
    const p = fix.product && typeof fix.product === 'object' ? fix.product : {};
    await setItemsSku([it.id], {
      from: it.sku, to: toSku, reason,
      product: { name: clean(p.name, 200), colorway: clean(p.colorway, 120), gender: clean(p.gender, 20), image_url: clean(p.image, 500) },
    }, by);
  }
  if (sizeChanged) await setItemsSize([it.id], { from: it.size, to: toSize, reason }, by);
  return {
    sku_from: it.sku || null, sku_to: skuChanged ? toSku : it.sku || null,
    size_from: it.size || null, size_to: sizeChanged ? toSize : it.size || null,
    // A different SHOE under the same 1ID: the cost on record was paid for the other one.
    ...(skuChanged ? { cost_check: true } : {}),
    listed: !!(it.synced_alias || it.synced_stockx || it.synced_shopify || it.added_to_intel_inv),
  };
}

/**
 * Rescale one pair. Never throws for a refusal: returns
 *   { ok: true, vin, status }              — saved
 *   { ok: false, vin, code, error }        — refused, in words the floor can act on
 * (a database failure still throws, for the caller to report).
 */
export async function rescaleOne({ vin: rawVin, status: rawStatus, note = null, reason = null, createdBy = '', fix = null, upc = null }) {
  const vin = String(rawVin || '').trim().toUpperCase();
  if (!vin) return { ok: false, vin, code: 400, error: 'Missing VIN.' };
  // Status is required for a rescale (the screen fills in the pair's current one).
  const status = normalizeStatus(rawStatus);
  if (!status) return { ok: false, vin, code: 400, error: 'Pick a valid status for the rescanned unit.' };

  const found = await getItemByVin(vin);
  if (!found) return { ok: false, vin, code: 404, error: `No item found for ${vin}.` };
  const it = found.item;
  // In-store buys and counted-in old stock CAN be rescaled (owner, 2026-12-18): the pair goes
  // on PH's Rescale worklist like any other, so PH corrects the listings (PH_RESCALE_KINDS
  // in db.js). They were refused here until then. An empty box is not a pair.
  if (it.kind === 'boxes')
    return { ok: false, vin, code: 409, error: `${vin} is an empty shoe box, not a pair — it doesn't go through Rescale.` };
  // A Sold or Shipped pair CAN come back (owner, 2026-12-18): if its sticker is being
  // scanned in a rescale the pair is in a hand, most likely a customer return. It used to be
  // refused. Marking it sold already cleared its store ticks, so PH re-lists it from the
  // Rescale list. Only a used-up empty box stays out.
  if (it.status === 'used')
    return { ok: false, vin, code: 409, error: `${vin} is an empty box already used on a pair — it can't be rescaled.` };
  // And the other way round: a rescale is never the way to mark a pair sold or shipped.
  if (isTerminalStatus(status))
    return { ok: false, vin, code: 409, error: `${vin}: a rescale can't mark a pair ${status} — use Scan Out for a pair that is leaving.` };
  // Held by an open inbound issue: rescaling would put it on PH's Rescale worklist.
  const holds = await inboundHoldsByVin([it.vin]);
  if (Object.keys(holds).length) return { ok: false, vin, code: 409, error: inboundHoldMessage(holds) };

  // The record fix first, so the rescale event that follows describes the pair as it now is.
  let fixed = null;
  if (fix && typeof fix === 'object') {
    try { fixed = await applyBoxFix(it, fix, createdBy); }
    catch (e) { if (e.refusal) return { ok: false, vin, code: 400, error: e.refusal }; throw e; }
  }
  // The barcode read off the box. A size change wipes the old one (a UPC names one size's
  // box), so the fix puts the real one back; otherwise it only ever fills a BLANK.
  const boxUpc = upcDigits(fixed ? fix.upc : upc);
  if (/^\d{8,14}$/.test(boxUpc) && (fixed || !String(it.upc || '').trim())) await setItemUpc(it.id, boxUpc);

  const fixNote = fixed ? `Record fixed from the box: was ${words(fixed.sku_from, fixed.size_from)}, now ${words(fixed.sku_to, fixed.size_to)}${fixed.cost_check ? ' — different shoe, check the cost' : ''}` : null;
  await rescaleItem({ itemId: it.id, status, note: [note, fixNote].filter(Boolean).join(' · ') || null, reason, createdBy, fix: fixed });
  return { ok: true, vin, status, ...(fixed ? { fixed } : {}) };
}
