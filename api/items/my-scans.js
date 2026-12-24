// GET /api/items/my-scans?from=YYYY-MM-DD&to=YYYY-MM-DD[&user=<username>|all]
//   -> { ok, received, scans, counts, users?, who }
// My Scans (docs/context/inventory.md "My Scans"), for an EST date range:
//   received: the pairs this person SCANNED IN at receiving (the owner's meaning of "my
//             scans", 2026-11-10), each with the shipment it came in on;
//   scans / counts: what they scanned on Stock Check and the counts they ran.
// Any staff account — warehouse, PH, admin — can read ANYONE's, or everyone's (owner,
// 2026-11-11: "allow all accounts to see everyone's scans, including PH seeing the
// warehouse's"; `users` is the pick list). Suppliers never reach this (requireRole).
// A PH account never gets the PH-excluded kinds on Received (in-store, existing stock,
// empty boxes — PH_EXCLUDED_KINDS): those pairs must never touch the PH team.
import { send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import { dbConfigured, listStockScans, listStockCounts, listStockScanUsers, listReceivedItems, listScanPeople } from '../_lib/db.js';

// The most Received rows, and the most Stock Check rows, one answer carries.
const ROW_CAP = 5000;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Please wait a moment.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const sp = new URL(req.url, 'http://x').searchParams;
  const from = sp.get('from'); const to = sp.get('to');
  if (!YMD.test(from || '') || !YMD.test(to || '')) return send(res, 400, { ok: false, error: 'Pick a date range.' });
  const me = user.username || String(user.uid || '');
  const asked = String(sp.get('user') || '').trim().slice(0, 100);
  const who = asked === 'all' ? null : (asked || me);
  const ph = user.role === 'ph_team';

  try {
    const [people, scanUsers] = await Promise.all([
      listScanPeople(),
      listStockScanUsers(),
    ]);
    // Receiving files a pair under the person's display NAME (user.name || user.username),
    // so a person's received pairs are matched on every spelling of them we know.
    let names = null;
    if (who) {
      const set = new Set([who]);
      const row = people.find((p) => p.username === who);
      if (row?.name) set.add(row.name);
      const scanned = (scanUsers || []).find((u) => u.username === who);
      if (scanned?.user_name) set.add(scanned.user_name);
      if (who === me && user.name) set.add(user.name);
      names = [...set];
    }
    // One row more than the page shows is asked for, so "there are more" is known, not guessed.
    const [receivedAll, scansAll, counts] = await Promise.all([
      listReceivedItems({ names, from, to, phSafe: ph, limit: ROW_CAP + 1 }),
      listStockScans({ username: who, from, to, limit: ROW_CAP + 1 }),
      listStockCounts({ username: who, from, to }),
    ]);
    const capped = { received: receivedAll.length > ROW_CAP, scans: scansAll.length > ROW_CAP };
    const received = receivedAll.slice(0, ROW_CAP);
    // The Stock Check tab is NOT narrowed for a PH viewer, on purpose (owner, 2026-11-04 / 11-11,
    // held by e2e/stock-check.spec.js "PH opens Scan History on everyone and sees the warehouse's
    // Stock Check scans"): it is the log of what the warehouse checked against Shopify, which is
    // PH's own business, and a scan there lists nothing for PH to list or price.
    const scans = scansAll.slice(0, ROW_CAP);
    // The pick list: every approved staff account, plus anyone who scanned on Stock Check
    // without one (the env admin), one row per username.
    const byName = new Map(people.map((p) => [p.username, { username: p.username, user_name: p.name }]));
    for (const u of scanUsers || []) if (!byName.has(u.username)) byName.set(u.username, { username: u.username, user_name: u.user_name });
    const users = [...byName.values()];
    return send(res, 200, { ok: true, received, scans, counts, users, who: who || 'all', capped, rowCap: ROW_CAP });
  } catch (e) {
    console.error('[items/my-scans]', e.message);
    return send(res, 500, { ok: false, error: 'Could not read the scans.' });
  }
}
