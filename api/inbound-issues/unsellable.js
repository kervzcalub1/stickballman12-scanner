// POST /api/inbound-issues/unsellable  { vins:[…], note? } -> { ok, results:[{ vin, ok, caseId?, opened?, error? }] }
// "This pair is NOT sellable", said from anywhere a pair is in front of somebody (Inventory's
// 🚫 Not sellable button — owner, 2026-12-09). The pair is NOT removed: it stays counted as
// received on its PO (reconciliation does not move), is held off listing, and PH has a case
// to claim it with. A pair that already has an open case is flagged on that case instead of
// getting a twin. Warehouse + PH (admin auto).
import { send, applySecurity, rateLimit, requireRole, getJsonBody } from '../_lib/util.js';
import {
  dbConfigured, findItemForIssue, insertIssueEvents, openInboundIssues, openInboundIssueIdsForItem,
  setInboundNotSellable, setInboundWarehouseTask,
} from '../_lib/db.js';
import { alertInboundIssuesReported, alertInboundWarehouseTask } from '../_lib/alerts.js';
import { VIN_RE } from '../_lib/vins.js';
import { VIEW_ROLES, canWork, actorOf, uidOf, text } from './_shared.js';

const isDelivery = (kind) => kind == null || kind === 'receiving';

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, VIEW_ROLES);
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 30 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });
  const b = await getJsonBody(req);
  const vins = [...new Set((Array.isArray(b.vins) ? b.vins : []).map((v) => String(v || '').trim().toUpperCase()).filter(Boolean))];
  if (!vins.length) return send(res, 400, { ok: false, error: 'Which pair? Tick it first.' });
  if (vins.length > 50) return send(res, 400, { ok: false, error: 'At most 50 pairs at a time.' });
  const note = text(b.note, 300);
  const by = actorOf(user); const byUid = uidOf(user);
  const actor = { id: byUid, name: by };
  const results = [];
  const opened = [];
  try {
    for (const vin of vins) {
      if (!VIN_RE.test(vin)) { results.push({ vin, ok: false, error: 'not a 1ID' }); continue; }
      const it = await findItemForIssue(vin);
      if (!it) { results.push({ vin, ok: false, error: 'no such pair' }); continue; }
      if (['sold', 'shipped'].includes(it.status)) { results.push({ vin, ok: false, error: `already ${it.status}` }); continue; }
      if (!it.batch_id || !isDelivery(it.kind)) { results.push({ vin, ok: false, error: 'not from a supplier delivery (in-store, existing stock or rescale)' }); continue; }
      const open = await openInboundIssueIdsForItem(it.id);
      let caseIds = open;
      if (open.length) {
        for (const id of open) await setInboundNotSellable(id, { actor: by, on: true, detail: note });
      } else {
        const pair = { itemId: it.id, type: 'other', note: note || 'Marked not sellable', photos: [], notSellable: true };
        await insertIssueEvents([pair], by);
        const rows = await openInboundIssues({ batchId: it.batch_id, boxId: it.box_id, pairs: [pair], by, byUid, source: 'page' });
        opened.push(...rows);
        caseIds = rows.map((r) => r.id);
      }
      // Said by PH / an admin: the floor is told to pull it (it may be waiting for a shelf).
      if (canWork(user) && caseIds[0]) {
        const what = [it.sku, it.size && `size ${it.size}`].filter(Boolean).join(' ');
        const row = await setInboundWarehouseTask(caseIds[0], { actor: by, task: `NOT SELLABLE — pull ${vin}${what ? ` (${what})` : ''} aside. Do not shelve it, do not ship it.${note ? ` ${note}` : ''}` });
        if (row) alertInboundWarehouseTask(row, actor);
      }
      results.push({ vin, ok: true, caseId: caseIds[0] || null, opened: !open.length });
    }
    if (opened.length) alertInboundIssuesReported(opened, actor);
    return send(res, 200, { ok: true, results });
  } catch (e) {
    console.error('[inbound-issues/unsellable]', e.message);
    return send(res, 500, { ok: false, error: 'Could not mark that.', results });
  }
}
