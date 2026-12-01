// GET  /api/po/label-restore?poId=N -> { ok, removed: [...] }   labels removed from the order
// POST /api/po/label-restore { poId, archiveId }                 put one back, whole
// POST /api/po/label-restore { poId, boxNumber, tracking }       put back a label removed
//                                                                before the archive existed
// warehouse / ph_team / admin read; ph_team / admin restore.
//
// Two kinds of removed label, told apart by `source`:
//   'archive' — removed since 2026-12-02. po/label-remove saved the label and every line
//               declared for it (deleted_po_boxes), so Restore brings back all of it.
//   'note'    — removed earlier. The row was deleted outright; what survives is the note
//               on the order ("Label 14 (1Z…) removed, with the 6 line(s) declared for
//               it."). The label, its number and its tracking number come back; the
//               contents do not exist anywhere in the database and are entered again.
import { getJsonBody, send, applySecurity, rateLimit, requireRole } from '../_lib/util.js';
import {
  getPo, getPoLabelChangeNotes, listDeletedPoBoxes, restoreDeletedPoBox, restorePoBoxFromNote,
  addPoComment, dbConfigured,
} from '../_lib/db.js';
import { registerTracking } from '../_lib/tracking.js';
import { parseRemovedBoxes } from '../../src/lib/poRemovedBoxes.js';
import { trackKey } from '../../src/lib/postatus.js';

// Everything removed from this order that is not back on it.
async function removedLabels(poId) {
  const [archived, labelNotes] = await Promise.all([listDeletedPoBoxes(poId), getPoLabelChangeNotes(poId)]);
  const out = archived.map((d) => ({
    source: 'archive', archiveId: Number(d.id), box_number: Number(d.box_number), tracking: d.tracking_number || null,
    lines: Number(d.line_count) || 0, units: Number(d.unit_count) || 0, contents: d.lines || [],
    by: d.deleted_by || null, by_role: d.deleted_by_role || null, at: d.deleted_at ? new Date(d.deleted_at).toISOString() : null,
  }));
  // Notes with no archive row behind them. A note whose label is in the archive (same
  // number and tracking #) is that archive row; one whose tracking # is on a live label
  // again has already been put back, possibly under a new number.
  const key = (n, t) => `${Number(n)}|${trackKey(t || '')}`;
  const inArchive = new Set(out.map((r) => key(r.box_number, r.tracking)));
  const liveTracking = new Set(labelNotes.liveTracking || []);
  const notes = parseRemovedBoxes(labelNotes.notes, labelNotes.liveNumbers).filter((r) => r.kind === 'removed');
  const seen = new Set();
  for (const r of notes.reverse()) {                       // newest note for a label wins
    const k = key(r.box_number, r.tracking);
    if (seen.has(k) || inArchive.has(k)) continue;
    seen.add(k);
    if (r.tracking && liveTracking.has(trackKey(r.tracking))) continue;
    out.push({
      source: 'note', archiveId: null, box_number: r.box_number, tracking: r.tracking,
      lines: r.lines, units: null, contents: null, by: r.by, by_role: r.by_role, at: r.at,
    });
  }
  return out.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
}

export default async function handler(req, res) {
  applySecurity(req, res);
  if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { ok: false, error: 'Method not allowed' });
  const user = requireRole(req, res, req.method === 'POST' ? ['ph_team'] : ['warehouse', 'ph_team']);   // admin auto-allowed
  if (!user) return;
  if (!rateLimit(req, { windowMs: 60_000, max: 60 })) return send(res, 429, { ok: false, error: 'Rate limit exceeded.' });
  if (!dbConfigured()) return send(res, 500, { ok: false, error: 'Database is not configured.' });

  try {
    if (req.method === 'GET') {
      const poId = Number(new URL(req.url, 'http://x').searchParams.get('poId'));
      if (!Number.isInteger(poId)) return send(res, 400, { ok: false, error: 'A valid poId is required.' });
      return send(res, 200, { ok: true, removed: await removedLabels(poId) });
    }

    const body = await getJsonBody(req);
    const poId = Number(body.poId);
    if (!Number.isInteger(poId)) return send(res, 400, { ok: false, error: 'A valid poId is required.' });
    const po = await getPo(poId);
    if (!po) return send(res, 404, { ok: false, error: 'Purchase order not found.' });
    const by = user.name || user.username || String(user.uid);

    // Only something on this order's own removed list can be restored — the list is the
    // check, so a made-up number or another order's archive row gets nowhere.
    const list = await removedLabels(poId);
    let r;
    if (body.archiveId != null) {
      const hit = list.find((x) => x.source === 'archive' && x.archiveId === Number(body.archiveId));
      if (!hit) return send(res, 404, { ok: false, error: 'That removed label is not on this order, or it was already restored.' });
      r = await restoreDeletedPoBox(hit.archiveId, by);
    } else {
      const boxNumber = Number(body.boxNumber);
      const hit = list.find((x) => x.source === 'note' && x.box_number === boxNumber
        && trackKey(x.tracking || '') === trackKey(String(body.tracking || '')));
      if (!hit) return send(res, 404, { ok: false, error: 'That removed label is not on this order, or it was already restored.' });
      r = await restorePoBoxFromNote(poId, { boxNumber: hit.box_number, tracking: hit.tracking }, by);
      r.linesLost = hit.lines;
    }
    if (r.error) return send(res, 409, { ok: false, error: r.error });

    if (r.tracking)
      registerTracking([{ number: r.tracking, carrier: r.carrierKey }]).catch((e) => console.warn('[po/label-restore] registerTracking:', e.message));
    // Worded so it never reads as a removal note (getPoLabelChangeNotes matches ") removed").
    const renumbered = r.boxNumber !== r.wasNumber ? ` as label ${r.boxNumber} (its old number is in use)` : '';
    await addPoComment({
      poId, kind: 'system',
      body: `Label ${r.wasNumber} (${r.tracking || 'no tracking #'}) restored${renumbered}`
        + (r.contents
          ? `, with the ${r.linesRestored} line(s) / ${r.unitsRestored} pair(s) declared for it.`
          : ` — the label only. It was removed before removed labels were kept, so its ${r.linesLost || 0} declared line(s) have to be entered again.`),
      author: { id: Number(user.uid) || null, name: user.name || user.username || '', role: user.role },
    }).catch((e) => console.warn('[po/label-restore] system comment:', e.message));
    console.log(`[po/label-restore] ${r.poCode} label ${r.wasNumber} restored by ${user.username || user.uid} (${user.role}), ${r.contents ? `${r.linesRestored} lines` : 'label only'}`);
    return send(res, 200, r);
  } catch (e) {
    console.error('[po/label-restore]', e.message);
    return send(res, 500, { ok: false, error: 'Could not restore the label.' });
  }
}
