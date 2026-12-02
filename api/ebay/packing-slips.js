// GET  /api/ebay/packing-slips                      -> { ok, settings, damaged, version }
// POST /api/ebay/packing-slips { orderIds: [...] }  -> { ok, slips, missing, settings, copyFailed }
//   The ticked orders, read from eBay NOW (ship-to address, phone, the money rows), with the
//   style code + size from Shopify's copy. The buyer's address goes straight to the browser
//   that builds the PDF; it is not stored and not logged.
// POST /api/ebay/packing-slips { settings: {...}, version }  -> { ok, settings, version }   (409 = the form is stale)
//   What the slip prints that is ours: store name / link, ship-from, the coupon.
// PH + admin (the people who already see these orders). docs/context/ebay-packing-slips.md
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, getSetting, setSettingIf, shopifyCopyForSkus } from '../_lib/db.js';
import { ebayConfigured, ebayStatus, fetchEbayOrdersByIds } from '../_lib/ebay.js';
import crypto from 'node:crypto';
import { slipFromApi, slipSettings, slipSettingsProblems, slipSettingsSaved, MAX_SLIPS } from '../../src/lib/packingSlip.js';

export const SLIP_KEY = 'ebay_packing_slip';
const ORDER_ID = /^[0-9A-Za-z!-]{6,40}$/;

// The saved settings. Only a row that was NEVER saved gives the first-use defaults: a read that
// fails throws (the caller answers 500), and a stored value that is not one of our own saves —
// empty, not JSON, the wrong shape — is `damaged`: slips are refused until somebody saves the
// form again. Printing the default coupon because the settings couldn't be read would put a
// switched-off offer back in every box.
// `version` names exactly what is stored, so a save made from a stale form can be refused.
const versionOf = (value) => crypto.createHash('sha256').update(value == null ? '\u0000none' : String(value)).digest('hex').slice(0, 16);
async function readSettings() {
  const value = await getSetting(SLIP_KEY);
  const version = versionOf(value);
  if (value == null) return { settings: slipSettings(null), damaged: false, version, value: null };
  let raw = null;
  try { raw = JSON.parse(value); } catch { raw = null; }
  if (!slipSettingsSaved(raw)) return { settings: slipSettings(null), damaged: true, version, value };
  return { settings: slipSettings(raw), damaged: false, version, value };
}

export default async function handler(req, res) {
  applySecurity(req, res);
  const user = requireRole(req, res, ['ph_team']);   // admin/superadmin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const b = req.method === 'POST' ? await getJsonBody(req) : {};

  if (req.method === 'POST' && b.settings !== undefined) {
    const problems = slipSettingsProblems(b.settings);
    if (problems.length) return send(res, 400, { ok: false, error: problems.join(' ') });
    // The form sends back the version it opened with. Two people editing at once: the second
    // save would put back the first one's coupon as it was (switched on again) — refuse it.
    let now;
    try { now = await readSettings(); }
    catch { return send(res, 500, { ok: false, error: 'The slip settings couldn’t be read just now. Nothing was saved — try again.' }); }
    const STALE = 'Someone changed the slip settings after you opened this form. Close it, open it again and make your change.';
    if (String(b.version || '') !== now.version) return send(res, 409, { ok: false, error: STALE });
    const settings = slipSettings(b.settings);
    const value = JSON.stringify(settings);
    // …and the write itself only lands if the row still holds what was just read — two saves in
    // the same instant can't both pass.
    const wrote = await setSettingIf(SLIP_KEY, value, now.value, user.name || user.username || '');
    if (!wrote) return send(res, 409, { ok: false, error: STALE });
    return send(res, 200, { ok: true, settings, version: versionOf(value) });
  }

  let saved;
  try { saved = await readSettings(); }
  catch { return send(res, 500, { ok: false, error: 'The slip settings couldn’t be read just now. Nothing was made — try again.' }); }
  if (req.method === 'GET') return send(res, 200, { ok: true, settings: saved.settings, damaged: saved.damaged, version: saved.version });

  const ids = [...new Set((Array.isArray(b.orderIds) ? b.orderIds : []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) return send(res, 400, { ok: false, error: 'Tick at least one order.' });
  if (ids.length > MAX_SLIPS) return send(res, 400, { ok: false, error: `At most ${MAX_SLIPS} orders at a time — you ticked ${ids.length}.` });
  if (ids.some((x) => !ORDER_ID.test(x))) return send(res, 400, { ok: false, error: 'One of those is not an eBay order number.' });
  if (saved.damaged) return send(res, 409, { ok: false, error: 'The saved slip settings can’t be read. Open “Coupon & slip settings”, check them and press Save — then make the slips.' });
  if (!ebayConfigured()) return send(res, 503, { ok: false, error: 'eBay isn’t set up on this server.' });
  const st = await ebayStatus();
  if (!st.connected) return send(res, 409, { ok: false, error: 'eBay is not connected — the buyer’s address comes from eBay when the slips are made.' });
  if (!st.canOrders) return send(res, 409, { ok: false, error: 'eBay needs re-approving for orders — an admin presses Connect eBay again.' });

  let got;
  try { got = await fetchEbayOrdersByIds(ids); }
  catch (e) { return send(res, 502, { ok: false, error: `eBay didn’t hand over the orders (${e.message}). Nothing was made — try again.` }); }
  // Shopify's copy gives the style code + size where the eBay title has none. If it can't be read
  // the slips are still made — but every SKU that then rests on the listing's own number is
  // marked unsure, and the page asks the person to confirm or type it (never a silent fallback).
  let copy = new Map(); let copyFailed = false;
  try { copy = await shopifyCopyForSkus(got.orders.flatMap((o) => (o.lineItems || []).map((l) => l.sku))); }
  catch { copyFailed = true; }
  const by = new Map(got.orders.map((o) => [String(o.orderId), slipFromApi(o, copy, { copyFailed })]));
  // In the order they were ticked; an order eBay didn't return is named, never silently dropped.
  const slips = ids.map((id) => by.get(id)).filter(Boolean);
  const missing = ids.filter((id) => !by.has(id));
  return send(res, 200, { ok: true, slips, missing, settings: saved.settings, copyFailed });
}
