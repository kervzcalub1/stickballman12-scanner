// POST /api/batches/audit-take  { batchId, action: 'take' | 'release', takenAt? } -> { ok, take }
// "Take it" on a batch received WITHOUT a manifest: one person claims the audit before
// working it, so two people never check the same shipment. While it is held, nobody else
// can sign it off (`batches/audit` refuses with the holder's name). The holder releases
// it; an admin can release anybody's. Signing the audit clears it.
import { getJsonBody, send, applySecurity, rateLimit, requireRole, isPrivileged } from '../_lib/util.js';
import { getBatchWithBoxes, takeBatchAudit, releaseBatchAudit, dbConfigured, PH_EXCLUDED_KINDS } from '../_lib/db.js';
import { actorKey, auditTakeFor } from '../_lib/buycart.js';

// "Release it from Ann" means THAT claim. The screen sends back the `audit_taken_at` it was
// showing; if the claim on the row is not that one any more (released and retaken while the
// screen sat there, or a retry after a lost answer), nothing is released. Somebody else's
// claim can only be released this way; your own may also be released without it.
const sameClaim = (row, takenAt) => {
  const shown = Date.parse(String(takenAt || ''));
  return Number.isFinite(shown) && new Date(row.audit_taken_at).getTime() === shown;
};

const takeOf = (b, user) => {
  const { audit_taken_by, audit_taken_at, audit_taken_mine, audit_taken_can_release } = auditTakeFor(b, user);
  return { audit_taken_by, audit_taken_at, audit_taken_mine, audit_taken_can_release };
};

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, ['warehouse', 'ph_team']);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 }))
    return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  const body = await getJsonBody(req);
  const batchId = Number(body.batchId);
  if (!Number.isInteger(batchId) || batchId <= 0) return send(res, 400, { ok: false, error: 'A valid batchId is required.' });
  const action = String(body.action || '');
  if (!['take', 'release'].includes(action)) return send(res, 400, { ok: false, error: 'Unknown action.' });
  const key = actorKey(user);
  if (!key) return send(res, 409, { ok: false, error: 'This login has no account to take it under — sign in as yourself.' });

  try {
    const found = await getBatchWithBoxes(batchId);
    if (!found) return send(res, 404, { ok: false, error: 'Batch not found.' });
    const b = found.batch;
    // Same rule as batches/full: a kind the PH team never sees does not exist for them —
    // 404 before anything about it (or its claim) is said or changed.
    if (user.role === 'ph_team' && PH_EXCLUDED_KINDS.includes(b.kind))
      return send(res, 404, { ok: false, error: 'Batch not found.' });
    if (action === 'take') {
      if (b.manifest_received !== false)
        return send(res, 409, { ok: false, error: 'This batch was received with a manifest — there is no audit to take.' });
      if (b.audited_at)
        return send(res, 409, { ok: false, error: `Already audited by ${b.audited_by || 'somebody'}.` });
      const won = await takeBatchAudit(batchId, { key, name: user.name || user.username || null });
      if (!won) {
        const now = (await getBatchWithBoxes(batchId))?.batch;
        return send(res, 409, {
          ok: false,
          error: now?.audit_taken_by_key ? `${now.audit_taken_by || 'Someone else'} already took this audit.` : 'This batch changed first — refresh and look again.',
          take: now ? takeOf(now, user) : null,
        });
      }
    } else {
      if (!b.audit_taken_by_key) return send(res, 200, { ok: true, take: takeOf(b, user) });
      const mine = b.audit_taken_by_key === key;
      if (!mine && !isPrivileged(user.role))
        return send(res, 403, { ok: false, error: `${b.audit_taken_by || 'Someone else'} took this audit — only they or an admin can release it.` });
      if (body.takenAt != null ? !sameClaim(b, body.takenAt) : !mine)
        return send(res, 409, { ok: false, error: `${b.audit_taken_by || 'Someone else'} has this audit now — refresh and look again.`, take: takeOf(b, user) });
      // The claim that was READ is the one released — if it changed hands since, the new
      // holder keeps it and the caller is told to look again.
      const gone = await releaseBatchAudit(batchId, b.audit_taken_by_key, b.audit_taken_at);
      if (!gone) {
        const now = (await getBatchWithBoxes(batchId))?.batch;
        if (now?.audit_taken_by_key)
          return send(res, 409, { ok: false, error: `${now.audit_taken_by || 'Someone else'} has this audit now — refresh and look again.`, take: takeOf(now, user) });
      }
    }
    const after = (await getBatchWithBoxes(batchId))?.batch;
    return send(res, 200, { ok: true, take: takeOf(after, user) });
  } catch (e) {
    console.error('[batches/audit-take]', e.message);
    return send(res, 500, { ok: false, error: 'Could not save that.' });
  }
}
