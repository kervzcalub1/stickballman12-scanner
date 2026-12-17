// Rescale by 1ID: the one set of rules for "may this pair be rescaled", shared by the
// single endpoint (items/rescale.js) and the whole-list one (items/rescale-bulk.js), so
// the two can never disagree. See docs/context/rescale.md.
import { getItemByVin, rescaleItem, inboundHoldsByVin, inboundHoldMessage } from './db.js';
import { normalizeStatus, isTerminalStatus } from './statuses.js';

/**
 * Rescale one pair. Never throws for a refusal: returns
 *   { ok: true, vin, status }              — saved
 *   { ok: false, vin, code, error }        — refused, in words the floor can act on
 * (a database failure still throws, for the caller to report).
 */
export async function rescaleOne({ vin: rawVin, status: rawStatus, note = null, reason = null, createdBy = '' }) {
  const vin = String(rawVin || '').trim().toUpperCase();
  if (!vin) return { ok: false, vin, code: 400, error: 'Missing VIN.' };
  // Status is required for a rescale (the screen fills in the pair's current one).
  const status = normalizeStatus(rawStatus);
  if (!status) return { ok: false, vin, code: 400, error: 'Pick a valid status for the rescanned unit.' };

  const found = await getItemByVin(vin);
  if (!found) return { ok: false, vin, code: 404, error: `No item found for ${vin}.` };
  const it = found.item;
  // Guard: in-store buys and existing (old) stock bypass the PH team entirely.
  // Rescale sets restock_pending, which surfaces a unit on PH's Rescale worklist —
  // so neither kind may ever be rescaled. Re-shelving one is "Move to shelf"
  // (a transfer), which is a different path and stays allowed.
  if (it.kind === 'instore')
    return { ok: false, vin, code: 409, error: `${vin} is an in-store pair — in-store buys are listed to Alias by hand and don't go through Rescale or the PH team.` };
  if (it.kind === 'existing')
    return { ok: false, vin, code: 409, error: `${vin} is existing stock — it was already listed to II and the stores, so it doesn't go through Rescale or the PH team. Use "Move to shelf" to change its location.` };
  // Guard: a sold/shipped unit has left inventory — don't rescan it back into
  // stock (double-sell risk). Requires a deliberate status change, not a rescale.
  if (isTerminalStatus(it.status))
    return { ok: false, vin, code: 409, error: `${vin} is marked ${it.status} — a ${it.status} unit can't be rescaled back into stock.` };
  // And the other way round: a rescale is never the way to mark a pair sold or shipped.
  if (isTerminalStatus(status))
    return { ok: false, vin, code: 409, error: `${vin}: a rescale can't mark a pair ${status} — use Scan Out for a pair that is leaving.` };
  // Held by an open inbound issue: rescaling would put it on PH's Rescale worklist.
  const holds = await inboundHoldsByVin([it.vin]);
  if (Object.keys(holds).length) return { ok: false, vin, code: 409, error: inboundHoldMessage(holds) };

  await rescaleItem({ itemId: it.id, status, note, reason, createdBy });
  return { ok: true, vin, status };
}
