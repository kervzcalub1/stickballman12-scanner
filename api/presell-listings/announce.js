// POST /api/presell-listings/announce { stockIds, since } -> { ok, sent }
// After a listing run (one paste can be several create calls), ONE post to the pre-sell
// Telegram group saying what just went up (Alex, 2026-10-10): each shoe, sizes × pairs,
// Alias / StockX prices, and whether it's IN TRANSIT or a plain PRE-SELL. Built from our
// own rows — only listings that actually went through, created since the run started.
import { getJsonBody, send, applySecurity, rateLimit } from '../_lib/util.js';
import { requirePresellAccess } from '../_lib/presell-access.js';
import { dbConfigured, presellAnnounceRows, presellOwners } from '../_lib/db.js';
import { sendPresellSale } from '../_lib/telegram.js';

const usd = (c) => `$${Math.round(Number(c) / 100).toLocaleString('en-US')}`;
const range = (a, b) => (a === b ? usd(a) : `${usd(a)}–${usd(b)}`);

// Rows (one per stock × platform) → message lines. Exported for the tests.
export function announceLines(rows, by) {
  const shoes = new Map();
  for (const r of rows) {
    const k = r.sku;
    if (!shoes.has(k)) shoes.set(k, { sku: r.sku, name: r.name, sizes: new Map(), transit: false, note: null, expected: null, from: new Set(), tracks: new Set() });
    const s = shoes.get(k);
    for (const f of [r.supplier, r.po_code]) if (f) s.from.add(f);
    for (const t of r.tracking_numbers || []) s.tracks.add(t);
    if (r.in_transit && !r.arrived_at) { s.transit = true; s.note = s.note || r.transit_note; s.expected = s.expected || r.expected_on; }
    if (!s.sizes.has(r.size)) s.sizes.set(r.size, {});
    s.sizes.get(r.size)[r.platform] = r;
  }
  const all = [...shoes.values()];
  const transit = all.some((s) => s.transit);
  const pairs = (sz) => Math.max(...Object.values(sz).map((x) => x.n));
  const total = all.reduce((n, s) => n + [...s.sizes.values()].reduce((k, sz) => k + pairs(sz), 0), 0);
  const lines = [transit ? '🚚 LISTED — IN-TRANSIT PRE-SELL' : '📝 LISTED — PRE-SELL', `${total} pair${total === 1 ? '' : 's'}${by ? ` · by ${by}` : ''}`];
  for (const s of all) {
    lines.push({ b: `${s.sku}${s.name ? ` · ${s.name}` : ''}` });
    if (s.transit && (s.note || s.expected)) lines.push(`Shipment: ${s.note || 'in transit'}${s.expected ? ` · expected ${String(s.expected).slice(0, 10)}` : ''}`);
    if (s.from.size || s.tracks.size) lines.push([...s.from, s.tracks.size && `${s.tracks.size} tracking number${s.tracks.size === 1 ? '' : 's'}`].filter(Boolean).join(' · '));
    // One line per size, smallest first (owner, 2026-10-10: one long line was hard to read),
    // with what each platform holds — a platform that came up short shows on its size.
    const num = (z) => { const m = String(z).match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : Infinity; };
    for (const [size, sz] of [...s.sizes.entries()].sort((a, b) => num(a[0]) - num(b[0]) || String(a[0]).localeCompare(String(b[0])))) {
      const per = ['alias', 'stockx'].filter((p) => sz[p]).map((p) => `${p === 'alias' ? 'Alias' : 'StockX'} ${sz[p].n}`).join(' · ');
      lines.push(`US ${size} — ${pairs(sz)} pair${pairs(sz) === 1 ? '' : 's'}${per ? ` · ${per}` : ''}`);
    }
    for (const p of ['alias', 'stockx']) {
      const rs = [...s.sizes.values()].map((sz) => sz[p]).filter(Boolean);
      if (!rs.length) continue;
      const n = rs.reduce((k, r) => k + r.n, 0);
      const live = rs.reduce((k, r) => k + r.live, 0);
      lines.push(`${p === 'alias' ? 'Alias' : 'StockX'}: ${n} listing${n === 1 ? '' : 's'} at ${range(Math.min(...rs.map((r) => r.min_cents)), Math.max(...rs.map((r) => r.max_cents)))}${live < n ? ` (${n - live} not live yet)` : ''}`);
    }
  }
  return lines;
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const access = await requirePresellAccess(req, res);
  if (!access) return;
  const { user, ownerId } = access;
  if (!rateLimit(req, { windowMs: 60_000, max: 20 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const b = await getJsonBody(req);
  const since = Date.parse(b.since);
  if (!Array.isArray(b.stockIds) || !b.stockIds.length || !Number.isFinite(since) || Date.now() - since > 6 * 3600_000)
    return send(res, 400, { ok: false, error: 'Nothing to announce.' });
  // A supplier's run is announced too — the team has to know what went up on our accounts —
  // but only for rows that are theirs, and the post says a supplier listed it.
  let ids = b.stockIds.slice(0, 500).map(Number);
  if (ownerId) {
    if (Date.now() - since > 30 * 60_000) return send(res, 400, { ok: false, error: 'Nothing to announce.' });   // only the run just made
    const owners = await presellOwners(ids);
    ids = ids.filter((id) => owners.get(id) === ownerId);
    if (!ids.length) return send(res, 200, { ok: true, sent: false, reason: 'nothing went through' });
  }
  const rows = await presellAnnounceRows(ids, new Date(since).toISOString());
  if (!rows.length) return send(res, 200, { ok: true, sent: false, reason: 'nothing went through' });
  try {
    await sendPresellSale(announceLines(rows, `${user.name || user.username || ''}${ownerId ? ' (supplier)' : ''}`));
    return send(res, 200, { ok: true, sent: true });
  } catch (e) {
    console.error('[presell-listings/announce]', e.message);
    return send(res, 200, { ok: true, sent: false, reason: e.message });
  }
}
