// Inbound issues — server glue (docs/context/inbound-issues.md). The rules live in
// src/lib/inboundIssues.js (shared with the page); the SQL in db.js.
import { openInboundIssues, insertIssueEvents } from './db.js';
import { alertInboundIssuesReported } from './alerts.js';
import { opensCase, pairTypeFor, assignIssueVins } from '../../src/lib/inboundIssues.js';
import { VIN_RE } from './vins.js';

/**
 * After a receiving submit: open a case for every recorded problem and tell the PH team.
 *   recorded:   shipment_issues rows just written (insertIssues' return)
 *   unitIssues: the per-pair defects as sent ({ vin, type, note, photos, notSellable })
 *   created:    the pairs just inserted ({ id, vin }) — to map a VIN to its row
 *   issuesIn:   the shipment issues AS SENT, same order as `recorded`. One that names its
 *               pairs ({ vins:[…], notSellable }) — Step 4's "which pairs?" — opens a held
 *               case per PAIR instead of one case about the whole delivery, so the rest of
 *               the box goes to listing as normal.
 * Never throws: the shipment is already saved, and a failure here must not turn that into
 * an error on the floor. It is logged loudly instead.
 */
export async function openCasesForIntake({ batchId, boxId = null, recorded = [], unitIssues = [], created = [], issuesIn = [], user }) {
  try {
    const idByVin = new Map(created.map((r) => [r.vin, r.id]));
    const by = { id: Number(user?.uid) || null, name: user?.name || user?.username || null };
    // Which recorded issues named their pairs (by position: insertIssues keeps the order).
    const aligned = issuesIn.length === recorded.length;
    const named = new Map();         // recorded row id -> [{ vin, notSellable }]
    // One pair, one Step 4 case: a 1ID goes to the FIRST issue that names it (assignIssueVins).
    if (aligned) {
      const vinsByRow = assignIssueVins(recorded.map((r, i) => ({ type: r.type, vins: (issuesIn[i] || {}).vins })),
        (v) => VIN_RE.test(v) && idByVin.has(v));
      recorded.forEach((r, i) => {
        if (vinsByRow[i].length) named.set(r.id, vinsByRow[i].map((vin) => ({ vin, notSellable: (issuesIn[i] || {}).notSellable === true })));
      });
    }
    const shipment = recorded.filter((r) => opensCase(r.type) && !named.has(r.id)).map((r) => ({
      shipmentIssueId: r.id, type: r.type, description: r.description,
      expectedCount: r.expected_count, receivedCount: r.received_count, photos: r.photos,
    }));
    // The pairs Step 4 named: the same record a ＋ Issue on the pair makes (history + case).
    const fromStep4 = recorded.filter((r) => named.has(r.id)).flatMap((r) => named.get(r.id)
      .filter((n) => !unitIssues.some((u) => u.vin === n.vin && u.type === pairTypeFor(r.type)))
      .map((n) => ({ vin: n.vin, type: pairTypeFor(r.type), note: r.description || '', photos: r.photos || [], notSellable: n.notSellable })));
    if (fromStep4.length) {
      await insertIssueEvents(fromStep4.map((u) => ({ itemId: idByVin.get(u.vin), type: u.type, note: u.note, photos: u.photos, notSellable: u.notSellable })), by.name);
      unitIssues = [...unitIssues, ...fromStep4];
    }
    // "Not sellable" is said about the PAIR: one tick marks every case opened for that VIN.
    const unsellable = new Set(unitIssues.filter((u) => u.notSellable).map((u) => u.vin));
    const pairs = unitIssues.filter((u) => opensCase(u.type) && idByVin.has(u.vin))
      .map((u) => ({ itemId: idByVin.get(u.vin), type: u.type, note: u.note, photos: u.photos, notSellable: unsellable.has(u.vin) }));
    const rows = await openInboundIssues({ batchId, boxId, shipment, pairs, by: by.name, byUid: by.id, source: 'receiving' });
    alertInboundIssuesReported(rows, by);
    return rows;
  } catch (e) {
    console.error('[inbound-issues] could not open cases for batch', batchId, e.message);
    return [];
  }
}
