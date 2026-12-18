// Item event-history formatting, shared by the Inventory detail view and the
// PH/admin/warehouse History modal.
import { statusLabel } from '../statuses.js';
import { DEFECT_TYPES } from './constants.js';
import { estDate } from './format.js';

const DEFECT_LABEL = Object.fromEntries(DEFECT_TYPES);

// Photo URLs attached to an event (per-VIN defect issues store `photos`).
export const eventPhotos = (e) => (Array.isArray(e?.details?.photos) ? e.details.photos : []);

// One history line, naming WHO did it. System-driven changes (e.g. the sold →
// delist cascade) are tagged "(system-generated)".
export function eventLabel(e) {
  const by = e.created_by || '—';
  if (e.type === 'scanned') return `Scanned by ${e.details?.by || by}`;
  if (e.type === 'received') return `Received into inventory (by ${by})`;
  if (e.type === 'counted') return `Counted into existing stock (by ${by})`;
  // Full warehouse recount (recount.md).
  if (e.type === 'recounted') {
    const d = e.details || {};
    const how = d.newSticker === 'old_stock' ? ' — old stock, added on a blank sticker'
      : d.newSticker ? ` with a new sticker${d.replaced ? ` (was ${d.replaced})` : ''}` : d.wasMissing ? ' — it was marked Probably Sold, it needs a shelf' : '';
    return `Counted at the recount${d.name ? ` “${d.name}”` : ''}${d.siteLabel ? ` at ${d.siteLabel}` : d.label ? ` on ${d.label}` : ''}${how} (by ${by})`;
  }
  if (e.type === 'recount_not_found') return `Not found at the recount${e.details?.name ? ` “${e.details.name}”` : ''} — taken out of stock (closed by ${by})`;
  if (e.type === 'recount_discarded') return `Recount${e.details?.name ? ` “${e.details.name}”` : ''} discarded — put back as it was (by ${by})`;
  if (e.type === 'recount_reopened') return `Recount${e.details?.name ? ` “${e.details.name}”` : ''} opened again — put back as it was (by ${by})`;
  if (e.type === 'rescaled') return `Rescaled${e.details?.reason ? ` (${e.details.reason})` : ''}${e.details?.note ? ` — ${e.details.note}` : ''} (by ${by})`;
  if (e.type === 'status_change') return `Status → ${statusLabel(e.details?.status)}${e.details?.note ? ` — ${e.details.note}` : ''} (marked by: ${by})`;
  if (e.type === 'moved') {
    const d = e.details || {};
    const a = d.fromLabel || d.from || 'no location on record'; const b = d.toLabel || d.to || '—';
    if (d.undo) return `Move taken back: at ${b} again${d.backOnShelf ? `, on shelf ${d.backOnShelf}` : ''} (by ${by})`;
    return `Moved from ${a} to ${b}${d.offShelf ? ` — taken off shelf ${d.offShelf}, needs a shelf there` : ''} (by ${by})`;
  }
  if (e.type === 'shelved') return `Shelved at ${e.details?.label || e.details?.locationCode || '—'}${e.details?.gotBox ? ' (box found → With Box)' : ''} (by ${by})`;
  if (e.type === 'ph_update') return `${e.details?.text || 'Updated'} ${(e.details?.soldCascade || e.details?.system) ? '(system-generated)' : `(by ${by})`}`;
  if (e.type === 'note') return `Note: ${e.details?.text || ''} (by ${by})`;
  // Waitlist (waitlist.md): held until a date; released by hand, or by the date itself.
  if (e.type === 'waitlisted') return `Put on the waitlist until ${e.details?.until ? estDate(e.details.until) : '—'} EST${e.details?.note ? ` — ${e.details.note}` : ''} (by ${by})`;
  if (e.type === 'waitlist_released') return e.details?.auto ? 'Back from the waitlist — its date came (system-generated)' : `Released from the waitlist early (by ${by})`;
  if (e.type === 'issue') {
    const t = e.details?.defectType;
    const label = t ? (DEFECT_LABEL[t] || t.replace(/_/g, ' ')) : '';
    const note = e.details?.note || e.details?.text || '';
    const desc = [label, note, e.details?.notSellable ? 'NOT SELLABLE' : ''].filter(Boolean).join(' — ');
    return `Issue${desc ? `: ${desc}` : ''} (by ${by})`;
  }
  return `${e.type} (by ${by})`;
}

// One PH edit applies to several VINs at once → identical events. Collapse exact
// duplicates (same type / details / who / time) so the timeline reads once.
export function dedupeEvents(events) {
  const seen = new Set();
  const out = [];
  for (const e of events || []) {
    const k = `${e.type}|${e.created_by}|${e.created_at}|${JSON.stringify(e.details)}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(e);
  }
  return out;
}
