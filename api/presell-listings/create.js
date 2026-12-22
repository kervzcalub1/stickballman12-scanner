// POST /api/presell-listings/create
//   { activate, runId?, callId?, inTransit?, transitNote?, expectedOn?, supplier?, poId?, trackingNumbers?, costStack?, items:[{ sku, size, qty, name?, image?, upc?, alias?:{ price }, stockx?:{ price } }] }
//   -> { ok, lines:[{ sku, size, stockId, alias?:{wanted,created,results}, stockx?:{…} }], created, failed }
// Pre-sell Listings (docs/context/presell-listings.md): `qty` pairs are ADDED to the
// SKU + size stock row, then each ticked platform is listed up to the pairs left.
// Nothing touches inventory or Shopify. Prices are whole US dollars per platform.
import { getJsonBody, send, applySecurity, rateLimit } from '../_lib/util.js';
import { requirePresellAccess, SUPPLIER_MAX_PAIRS } from '../_lib/presell-access.js';
import { dbConfigured, upsertPresellStock, getPoBrief, presellPoCap, bumpPresellStockPo, presellStockBySkuSize, insertPresellEntry,
  claimPresellCreateCall, finishPresellCreateCall, releasePresellCreateCall, presellOwners, ensurePresellStockOwned, supplierOwnPoIds } from '../_lib/db.js';
import { topUp, fitPresellLinesToOrders } from '../_lib/presell-create.js';
import { aliasListingKey } from '../_lib/alias.js';
import { stockxConfigured } from '../_lib/stockx.js';
import { cleanCostStack, cleanShelf, parseTrackingList, presellUnitCost } from '../../src/lib/presellDetails.js';

const MAX_PAIRS = 100;
const text = (v, max) => { const t = String(v ?? '').trim().slice(0, max); return t || null; };
const price = (p) => { const n = Number(p?.price); return Number.isFinite(n) && n >= 1 && n <= 100_000 ? Math.round(n) * 100 : NaN; };

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  // Staff by role; a supplier only with "Pre-sell Listings" (ownerId = their account).
  const access = await requirePresellAccess(req, res);
  if (!access) return;
  const { user, ownerId } = access;
  if (!rateLimit(req, { windowMs: 60_000, max: 20 })) return send(res, 429, { ok: false, error: 'Please wait a moment before listing again.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const b = await getJsonBody(req);
  const activate = b.activate === true;
  // In transit (presell-arrival.js): these pairs are still on their way; when the warehouse
  // receives the SKU + size, the unsold listings are deleted and the group is told.
  const inTransit = b.inTransit === true;
  const transitNote = inTransit ? text(b.transitNote, 200) : null;
  const expectedOn = inTransit && /^\d{4}-\d{2}-\d{2}$/.test(String(b.expectedOn || '')) ? b.expectedOn : null;
  // Cost (2026-10-10): the supplier preset as used for THIS purchase (maybe edited), applied
  // to each line's shelf price. The server computes the landed cost itself — same formula as
  // everywhere (landedFromShelf) — rather than trusting a number from the browser.
  const costStack = cleanCostStack(b.costStack);
  // Where it comes from (2026-10-10): supplier, the PO it was bought on, and every tracking
  // number of the shipment (pasted, many at once). Editable later from the Stock tab.
  // A supplier's pairs are named after THEIR account — never a name typed in the browser.
  const supplier = ownerId ? text(user.name || user.username, 80) : text(b.supplier, 80);
  if (b.poId != null && b.poId !== '' && !(Number.isSafeInteger(Number(b.poId)) && Number(b.poId) >= 0)) return send(res, 400, { ok: false, error: 'Which purchase order?' });
  const poId = Number(b.poId) > 0 ? Number(b.poId) : null;
  const trackingNumbers = parseTrackingList(b.trackingNumbers);
  if (poId && !(await getPoBrief(poId))) return send(res, 400, { ok: false, error: 'That purchase order no longer exists.' });
  // …and only against one of their own purchase orders.
  if (ownerId && poId && !(await supplierOwnPoIds(ownerId, [poId])).has(poId)) return send(res, 403, { ok: false, error: 'That purchase order isn’t one of yours.' });
  const lines = [];
  for (const [i, l] of (Array.isArray(b.items) ? b.items : []).entries()) {
    const sku = text(l?.sku, 60)?.toUpperCase();
    const size = text(l?.size, 20);
    const qty = Number(l?.qty ?? 1);
    const at = `Line ${i + 1}${sku ? ` (${sku}${size ? ` size ${size}` : ''})` : ''}`;
    if (!sku || !size) return send(res, 400, { ok: false, error: `Line ${i + 1} needs a SKU and a size.` });
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) return send(res, 400, { ok: false, error: `${at}: the quantity has to be a whole number from 1 to 50.` });
    const want = {};
    for (const p of ['alias', 'stockx']) {
      if (!l?.[p]) continue;
      const c = price(l[p]);
      if (Number.isNaN(c)) return send(res, 400, { ok: false, error: `${at} needs a ${p === 'alias' ? 'Alias' : 'StockX'} price from $1 to $100,000.` });
      want[p] = c;
    }
    if (!Object.keys(want).length) return send(res, 400, { ok: false, error: `${at}: tick Alias, StockX or both.` });
    const shelfPrice = cleanShelf(l?.shelfPrice);
    lines.push({ sku, size, qty, want, name: text(l?.name, 200), image: text(l?.image, 500), upc: text(l?.upc, 20), shelfPrice });
  }
  if (!lines.length) return send(res, 400, { ok: false, error: 'Add at least one pair to list.' });
  const pairs = lines.reduce((n, l) => n + l.qty * Object.keys(l.want).length, 0);
  if (pairs > MAX_PAIRS) return send(res, 400, { ok: false, error: `That is ${pairs} listings — at most ${MAX_PAIRS} at a time.` });
  // SUPPLIER SIDE (2026-12-22): a SKU + size row belongs to one supplier or to the team. A
  // supplier adds pairs only to a size nobody has in pre-sell stock yet, or to one that is
  // already theirs — checked for EVERY line before anything is added, so a refused run adds
  // nothing. (Mixing two parties' pairs in one row would show each the other's numbers.)
  if (ownerId) {
    const taken = [];
    for (const l of lines) {
      const had = await presellStockBySkuSize(l.sku, l.size);
      if (had && (await presellOwners([had.id])).get(Number(had.id)) !== ownerId) taken.push(`${l.sku} size ${l.size}`);
      else if (Number(had?.qty || 0) + l.qty > SUPPLIER_MAX_PAIRS)
        return send(res, 400, { ok: false, error: `${l.sku} size ${l.size}: at most ${SUPPLIER_MAX_PAIRS} pairs of one size from your page — ask our team for a bigger buy.` });
    }
    if (taken.length) {
      return send(res, 409, { ok: false, code: 'not_yours', taken, error:
        `Already in our pre-sell stock, so you can’t add pairs to ${taken.length === 1 ? 'it' : 'them'}: ${taken.slice(0, 8).join(', ')}${taken.length > 8 ? ` +${taken.length - 8} more` : ''}. Take ${taken.length === 1 ? 'it' : 'them'} off the list and send the rest, and tell our team about ${taken.length === 1 ? 'this one' : 'these'}.` });
    }
  }
  // ONE CALL RUNS ONCE (2026-12-13). On 12-12 a batch of 9 pairs reached us twice, 13 s apart,
  // and both ran — 9 pairs that don't exist went into stock and live on both platforms. The
  // browser names each batch (`callId`); an id seen before adds nothing: it gets the first
  // call's answer, or a 409 while that one is still listing. Claimed BEFORE any pair is added.
  // If the claim itself can't be made (table not migrated yet) the listing still goes ahead —
  // said in the log — rather than stopping the floor.
  const actor = user.name || user.username || null;
  // A supplier's id is theirs alone: the same text from another account is another call (and
  // can never be answered with somebody else's stored result).
  const rawCallId = text(b.callId, 80);
  const callId = rawCallId && ownerId ? `s${ownerId}:${rawCallId}` : rawCallId;
  let claimed = false;
  if (callId) {
    try {
      const c = await claimPresellCreateCall(callId, actor);
      if (!c.first) {
        console.warn(`[presell-listings/create] repeated call ${callId} refused (${c.finished ? 'already answered' : 'still running'})`);
        if (c.finished && c.result) return send(res, 200, { ...c.result, duplicate: true });
        return send(res, 409, { ok: false, code: 'duplicate_call', error: 'This batch is already being listed — it was sent twice. Nothing was added again.' });
      }
      claimed = true;
    } catch (e) { console.error('[presell-listings/create] call guard off:', e.message); }
  }
  const done = (result) => (claimed ? finishPresellCreateCall(callId, result).catch((e) => console.error('[presell-listings/create] call guard:', e.message)) : null);
  const release = () => (claimed ? releasePresellCreateCall(callId).catch(() => {}) : null);
  // THE CAP (store-orders-plan §4.9): pairs listed against a PO can't exceed what the order
  // lists for that SKU + size — pre-selling pairs the order never had is how Joey's wrong
  // manifests turned into orders we couldn't fill. An order with no list yet is allowed,
  // with a warning: there is nothing to check against.
  const warnings = [];
  try {
  // The order each line is listed against: the one picked, else the order its stock row is
  // already linked to — pairs added to a linked row without picking a PO still belong to
  // that order, and used to slip past its cap (review 2026-10-25).
  for (const l of lines) {
    const had = await presellStockBySkuSize(l.sku, l.size);
    l.poId = poId || Number(had?.po_id) || null;
    // The team adding pairs to a supplier's own row: allowed, and said — that supplier sees them.
    if (!ownerId && had && (await presellOwners([had.id])).has(Number(had.id)))
      warnings.push(`${l.sku} size ${l.size} is a supplier’s own pre-sell row — these pairs were added to it, and that supplier sees them on their page.`);
    // The cost: shelf through the fees sent, else through the fees the row already carries (a
    // re-list keeps them — the upsert keeps that stack, so the cost must agree with it), else
    // the shelf price alone (owner, 2026-10-25: shelf is a cost on its own).
    l.unitCost = presellUnitCost(l.shelfPrice, costStack || had?.cost_stack || null);
  }
  warnings.push(...await fitPresellLinesToOrders(lines));
  } catch (e) {
    // Nothing was added yet: the id is free again, so sending it again is safe.
    await release();
    console.error('[presell-listings/create] before listing:', e.message);
    return send(res, 500, { ok: false, error: 'Could not start listing — nothing was added. Try again.' });
  }
  if (lines.some((l) => l.want.alias) && !aliasListingKey()) { await release(); return send(res, 503, { ok: false, error: 'Alias listing is not configured on the server.' }); }
  if (lines.some((l) => l.want.stockx) && !stockxConfigured()) { await release(); return send(res, 503, { ok: false, error: 'StockX is not configured on the server.' }); }

  const cache = {};
  const out = [];
  // History (owner, 2026-11-13): what was entered, by whom, when — written for whatever got
  // into Stock, even when the run stops part-way. Never fails the listing.
  const runId = text(b.runId, 64);
  const record = () => (!out.length ? null : insertPresellEntry({
    runId, kind: 'new', activate, inTransit, transitNote, expectedOn, supplier, poId, userId: Number(user.uid) > 0 ? Number(user.uid) : null,
    lines: out.map((r, i) => {
      const l = lines[i];
      const x = { stock_id: r.stockId, sku: l.sku, name: l.name, image: l.image, size: l.size, qty: l.qty, shelf: l.shelfPrice };
      for (const [p, cents] of Object.entries(l.want)) {
        const bad = (r[p]?.results || []).filter((y) => !y.ok);
        x[p] = { price_cents: cents, created: r[p]?.created || 0, failed: bad.length };
        // WHY it didn't list (owner, 2026-12-13: "hard to know what failed") — shown on History.
        if (bad.length) x[p].errors = [...new Set(bad.map((y) => String(y.error || 'No reason given.').slice(0, 200)))].slice(0, 4);
      }
      return x;
    }),
  }, actor).catch((e) => console.error('[presell-listings/create] history', e.message)));
  try {
    for (const l of lines) {
      // The supplier's row BEFORE a pair is added: made theirs if nobody has the size, refused
      // if the team listed it in the moment since the check above — that row is never touched.
      if (ownerId && !(await ensurePresellStockOwned(l, ownerId, actor))) throw new Error(`${l.sku} size ${l.size} is not this supplier's`);
      const stock = await upsertPresellStock({ sku: l.sku, size: l.size, name: l.name, image: l.image, upc: l.upc, addQty: l.qty, inTransit, transitNote, expectedOn,
        shelfPrice: l.shelfPrice, unitCost: l.unitCost, costStack: l.shelfPrice != null ? costStack : null, supplier, poId, trackingNumbers }, actor);
      if (l.poId && l.poQty > 0) await bumpPresellStockPo(Number(stock.id), l.poId, l.poQty);
      const row = { sku: l.sku, size: l.size, stockId: Number(stock.id) };
      out.push(row); // pushed first: its pairs are in Stock now, so the history keeps it even if a listing call throws
      for (const [platform, priceCents] of Object.entries(l.want)) {
        row[platform] = await topUp(stock, platform, { priceCents, active: activate }, actor, cache);
      }
    }
  } catch (e) {
    console.error('[presell-listings/create]', e.message);
    await record();
    // It stays claimed: part of it went through, so the same batch must never run again.
    await done({ ok: false, error: 'Could not finish listing — check the Listings tab for what went through.', lines: out });
    return send(res, 500, { ok: false, error: 'Could not finish listing — check the Listings tab for what went through.', lines: out });
  }
  await record();
  const all = out.flatMap((r) => ['alias', 'stockx'].flatMap((p) => r[p]?.results || []));
  const result = { ok: true, lines: out, created: all.filter((x) => x.ok).length, failed: all.filter((x) => !x.ok).length, warnings };
  await done(result);
  return send(res, 200, result);
}
