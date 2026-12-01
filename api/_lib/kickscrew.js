// KicksCrew ("Crew Supply") Seller API client (docs/context/kickscrew.md).
// Docs (Swagger): https://api.crewsupply.kickscrew.com/api/seller/v2 · spec at /api/seller/v2-json
// Base /sapi/v2, one header: `x-api-key`. The portal's own API (/latest/*) does NOT take the key.
//
// Reads: stock/list (the sync), product/{model} (the catalogue), stock/get (the live check a
// send makes). One write: stock/batch-update (create a listing, or change one) — reachable
// only when KC_SEND=on (kcSendEnabled); it is OFF by default. `DELETE /stock/all` exists on
// their side and wipes the account's listings — it is deliberately not in this file.
import { kcListingRow, kcStyleKey, kcUsSizes } from '../../src/lib/kicksCrew.js';

const BASE = () => (process.env.CREWSUPPLY_API_URL || 'https://api.crewsupply.kickscrew.com/sapi/v2').replace(/\/+$/, '');
export const kcConfigured = () => !!process.env.CREWSUPPLY_API_KEY;
// Sending new listings is switched OFF unless KC_SEND=on (owner, 2026-11-29: the read-only
// parts ship first; Send follows once it passes Codex QA — docs/context/kickscrew.md).
// EXACTLY the two characters `on` — not `ON`, not ` on `, not `true`. A switch that guards a
// live marketplace should not be turned on by a near miss.
export const kcSendEnabled = (env = process.env) => env.KC_SEND === 'on';

// `retries`: reads are retried on 429 / 5xx / a transport error. The WRITE is never retried
// here — a lost answer does not mean a lost write, and repeating it would overwrite whatever
// the first attempt created.
async function call(method, path, body, { timeoutMs = 30_000, retries = 2 } = {}) {
  if (!kcConfigured()) throw new Error('KicksCrew is not set up (no CREWSUPPLY_API_KEY).');
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(BASE() + path, {
        method,
        headers: { 'x-api-key': process.env.CREWSUPPLY_API_KEY, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await r.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
      if ((r.status === 429 || r.status >= 500) && attempt < retries) { lastErr = new Error(`KicksCrew answered ${r.status}`); await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1))); continue; }
      return { status: r.status, json };
    } catch (e) { lastErr = e; if (attempt < retries) await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1))); }
  }
  throw lastErr || new Error('KicksCrew did not answer.');
}

// Every live listing (qty ≥ 1), all pages. Throws unless the read is PROVABLY COMPLETE — the
// caller deletes what this did not return, so "probably all of them" is not good enough:
//   • every page must carry KicksCrew's `total`, and it must not change between pages;
//   • the distinct listing ids collected must equal that total exactly.
// A short or empty page that disagrees with `total` (a hiccup on their side) is an error, and
// the stored copy stays as it was. `page` is injectable so a test can play those hiccups.
export async function kcListAllListings({ pageSize = 1000, maxPages = 200, page = null } = {}) {
  const fetchPage = page || ((n) => call('POST', '/stock/list', { page_no: n, page_size: pageSize, min_qty: 1 }));
  const byId = new Map(); let total = null;
  for (let n = 0; n < maxPages; n++) {
    const { status, json } = await fetchPage(n);
    if (status !== 200 && status !== 201) throw new Error(`KicksCrew listings: ${status} ${json?.message || ''}`.trim());
    if (!Array.isArray(json?.data)) throw new Error('KicksCrew listings: unexpected answer.');
    // A real number only: Number(null) / Number('') / Number(false) are all 0, and a 0 here
    // means "the account is empty — delete the stored copy".
    const t = json.total;
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 0) throw new Error('KicksCrew listings: the answer carries no total, so the read cannot be proven complete.');
    if (total != null && t !== total) throw new Error(`KicksCrew listings: the total changed mid-read (${total} → ${t}).`);
    total = t;
    for (const raw of json.data) {
      // We asked for qty ≥ 1. A row we cannot read in full (no id, no model, a quantity that
      // is not a whole number ≥ 1) would vanish from the compare and take its alarm with it —
      // so one such row rejects the whole read and the stored copy stays.
      const q = raw?.qty;
      // A model must still be a code once punctuation is stripped ("—" / "-" are not models).
      if (raw?.id == null || !String(raw.id).trim() || kcStyleKey(raw?.model_no).length < 3 || typeof q !== 'number' || !Number.isInteger(q) || q < 1)
        throw new Error('KicksCrew listings: a listing came back unreadable (id, model or quantity) — kept the previous copy.');
      const row = kcListingRow(raw);
      byId.set(row.id, row);
    }
    if (byId.size >= total || json.data.length < pageSize) break;
    if (n === maxPages - 1) throw new Error('KicksCrew listings: more pages than expected — stopped.');
  }
  if (byId.size !== total) throw new Error(`KicksCrew listings: got ${byId.size} of ${total} — incomplete, kept the previous copy.`);
  return { rows: [...byId.values()], total };
}

// What KicksCrew holds for ONE model right now, per size (a size with no listing comes back
// with qty 0 and no id). Used at send time: the stored copy can be minutes old.
//
// A send WRITES on the strength of this answer, so it must be readable in full: every row has
// to name the model that was asked for, a size, and a whole-number quantity ≥ 0. One row that
// does not (a listing with no model, a quantity of null or "3") rejects the whole answer —
// "could not tell" must never read as "nothing is listed". (`transport` is for the tests.)
export async function kcModelListings(modelNo, { transport = call } = {}) {
  const { status, json } = await transport('POST', '/stock/get', { model_no: modelNo });
  if ((status !== 200 && status !== 201) || !Array.isArray(json?.data)) throw new Error(`KicksCrew listings for ${modelNo}: ${status}`);
  const want = kcStyleKey(modelNo);
  for (const raw of json.data) {
    const q = raw?.qty;
    if (!raw || kcStyleKey(raw.model_no) !== want || raw.size == null || !String(raw.size).trim() || !String(raw.size_system || '').trim()
      || typeof q !== 'number' || !Number.isInteger(q) || q < 0)
      throw new Error(`KicksCrew listings for ${modelNo}: a row came back unreadable (model, size or quantity).`);
    // Which US size is it? A row that names two (its own `size` says 10, its conversions say
    // 11) or — while it holds stock — none at all cannot be placed, so it cannot be ruled out
    // as the very size about to be written.
    const us = kcUsSizes(raw);
    if (us.length > 1 || (q > 0 && us.length !== 1))
      throw new Error(`KicksCrew listings for ${modelNo}: a row came back unreadable (its US size is missing or contradicts itself).`);
  }
  return json.data.map(kcListingRow);
}

// Is this style in their catalogue? → { found, model_no, title, gender, sizes } · null = could not tell.
export async function kcProduct(modelNo) {
  const { status, json } = await call('GET', `/product/${encodeURIComponent(modelNo)}`);
  if (status === 404) return { found: false };
  if (status !== 200 || !json?.data) return null;
  const d = json.data;
  // "Found" needs the model back and a size list — an empty `data: {}` is not an answer.
  if (!String(d.model_number ?? '').trim() || !Array.isArray(d.sizes)) return null;
  return { found: true, model_no: d.model_number || modelNo, title: d.title || null, gender: d.gender || null, sizes: (d.sizes || []).map((z) => ({ us: z.us, uk: z.uk, eu: z.eu })) };
}

// Create listings (or change existing ones). ≤ 1000 items per call on their side; we send 200.
// `check_pending_orders` asks KicksCrew to take unshipped orders off the quantity itself.
// `skipPriceUpdate: true` changes the quantity only and leaves the listing's price as it is
// (the count correction, api/_lib/kickscrew-qty.js). A quantity of 0 delists the size.
export async function kcBatchUpdate(items, { transport = call, skipPriceUpdate = false } = {}) {
  // The last line of defence: the WRITER itself refuses unless Send is switched on, whoever
  // calls it. (`transport` exists so a test can prove this without a network.)
  if (!kcSendEnabled()) throw new Error('Sending to KicksCrew is switched off (KC_SEND is not "on").');
  const { status, json } = await transport('POST', '/stock/batch-update', {
    items: items.map((i) => ({ ...i, check_pending_orders: true })), skipPriceUpdate: skipPriceUpdate === true,
  }, { timeoutMs: 60_000, retries: 0 });
  // `readable`: KicksCrew's answer could be read as its documented shape ({ data: [...] }).
  // The caller must not take an unreadable 200 as either a yes or a no.
  const readable = !!json && typeof json === 'object' && Array.isArray(json.data) && (json.errors == null || Array.isArray(json.errors));
  return { status, ok: status === 200 || status === 201, readable, data: readable ? json.data : [], errors: Array.isArray(json?.errors) ? json.errors : [], message: json?.message || null };
}
