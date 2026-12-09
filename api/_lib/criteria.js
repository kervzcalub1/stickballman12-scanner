// The purchasing criteria (T-1427; src/lib/payout.js DEFAULT_CRITERIA, docs/context/payout-calculator.md
// "Purchasing criteria"). One row, `app_settings.purchasing_criteria`, edited by an admin.
//
// Two readers:
//   · `loadCriteria()`  — async, the truth, cached 30 s. Every endpoint that judges a deal awaits it.
//   · `criteriaNow()`   — sync, what was last loaded (the defaults before any load). For the few
//     sync call sites deep in a request (`repriceLine`, the advisor's prompt) whose handler has
//     already awaited `loadCriteria()`.
// A read that FAILS keeps the last good value (or the defaults) and says so in the log: a deal
// must still get a call when the settings table blinks, and the defaults are the rule Alex gave.
import { getSettingRow, setSetting } from './db.js';
import { cleanCriteria, DEFAULT_CRITERIA } from '../../src/lib/payout.js';

export const CRITERIA_KEY = 'purchasing_criteria';
const TTL = 30_000;
// `known` = the row has been read successfully at least once in this process. Until then the
// value held is only the built-in defaults, and nobody is told it is the rule.
let cache = { at: 0, value: cleanCriteria(DEFAULT_CRITERIA), saved: false, by: null, when: null, known: false };

export async function loadCriteria({ fresh = false } = {}) {
  if (!fresh && Date.now() - cache.at < TTL) return cache.value;
  try {
    const row = await getSettingRow(CRITERIA_KEY);
    let raw = null;
    try { raw = row?.value ? JSON.parse(row.value) : null; } catch { raw = null; }
    cache = { at: Date.now(), value: cleanCriteria(raw), saved: !!raw, by: row?.updated_by || null, when: row?.updated_at || null, known: true };
  } catch (e) {
    console.warn('[criteria] could not read the purchasing criteria, using the last known:', e.message);
    // Not stamped as fresh: the next caller tries again rather than waiting out the cache.
    cache = { ...cache, at: 0 };
  }
  return cache.value;
}
// Has the saved rule actually been read (now or earlier)? False = `criteriaNow()` is only the defaults.
export const criteriaKnown = () => cache.known;
export const criteriaNow = () => cache.value;
// { criteria, saved (false = never set, these are the defaults), by, when }
// Throws when the rule cannot be read right now — the screen must not be told "these are the
// starting values" because the settings table blinked.
export async function criteriaInfo() {
  const row = await getSettingRow(CRITERIA_KEY);
  let raw = null;
  try { raw = row?.value ? JSON.parse(row.value) : null; } catch { raw = null; }
  cache = { at: Date.now(), value: cleanCriteria(raw), saved: !!raw, by: row?.updated_by || null, when: row?.updated_at || null, known: true };
  return { criteria: cache.value, saved: cache.saved, by: cache.by, when: cache.when };
}
export async function saveCriteria(raw, by) {
  // A form that does not carry the two "how many pairs" settings (a tab left open from before
  // they existed) keeps what is saved for them — it must not put them back to the defaults.
  const cur = await loadCriteria({ fresh: true });
  const kept = {};
  for (const k of ['buySharePct', 'maxPairsSize']) if (raw?.[k] === undefined || raw?.[k] === null) kept[k] = cur[k];
  const value = cleanCriteria({ ...raw, ...kept });
  await setSetting(CRITERIA_KEY, JSON.stringify(value), by);
  cache = { at: Date.now(), value, saved: true, by, when: new Date().toISOString(), known: true };
  return value;
}
