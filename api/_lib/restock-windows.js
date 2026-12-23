// Restock: how many pairs of each shoe sold in 7 / 15 / 30 / 60 / 90 days
// (docs/context/restock.md → "Low Stock gallery for suppliers").
//
// The Restock list is worked out over ONE window (Settings, 30 days). The supplier's gallery
// sorts the same low-stock shoes by the most sold in a window THEY choose, so the sales are
// read once over 90 days and counted into the five windows (`shopifySales({ windows })`),
// then saved whole in `restock_sold_windows`. A long read (about three times the list's own),
// so it runs every few hours, not on every restock run.
//
// A read that Shopify cut short still saves the windows it holds in full (orders come newest
// first); the note says which, and the gallery offers only those.
import { getSetting, saveRestockWindows } from './db.js';
import { shopifyConfigured, shopifySales } from './shopify.js';
import { GALLERY_WINDOWS, wholeWindows, windowCounts } from '../../src/lib/restockGallery.js';

export const WINDOWS_NOTE_KEY = 'restock_windows_note';
const MAX_DAYS = Math.max(...GALLERY_WINDOWS);
// 90 days is about three times the 30-day list (6,600 orders in Dec 2026): room for 30,000.
const PAGES = 120;

export async function readWindowsNote() {
  try { const n = JSON.parse((await getSetting(WINDOWS_NOTE_KEY)) || 'null'); return n && Array.isArray(n.whole) ? n : null; } catch { return null; }
}

let inFlight = null;
/** Read the sales and save the five windows. One at a time in this process. */
export function runRestockWindows({ io = null } = {}) {
  if (inFlight) return inFlight;
  inFlight = compute(io || { configured: shopifyConfigured, sales: shopifySales, save: saveRestockWindows }).finally(() => { inFlight = null; });
  return inFlight;
}

async function compute(io) {
  const at = new Date().toISOString();
  try {
    if (!io.configured()) return { error: 'Shopify isn’t set up on this server, so the sales cannot be read.' };
    const sales = await io.sales({ days: MAX_DAYS, windows: GALLERY_WINDOWS, maxPages: PAGES });
    if (!sales || sales.error) return { error: sales?.error || 'Shopify sales could not be read.' };
    // The first day of each window, as the read itself counted them.
    const from = sales.win_from || {};
    const whole = wholeWindows({ truncated: sales.truncated, complete: sales.complete, oldestDay: sales.oldest_day, from, unreadable: sales.unreadable === true });
    // Nothing whole = nothing to trust: the numbers saved before stay.
    if (!whole.length) return { error: 'Shopify’s answer for the sales could not be read to the end, so the sales by window were not saved. The last saved numbers were kept.' };
    const counts = windowCounts(sales.styles, GALLERY_WINDOWS);
    await io.save([...counts.entries()].map(([key, c]) => ({ key, ...c })), { at, whole, orders: sales.orders, truncated: !!sales.truncated });
    return { ok: true, shoes: counts.size, whole };
  } catch (e) {
    console.error('[restock-windows]', e.message);
    return { error: 'The sales by window could not be worked out. Try again in a minute.' };
  }
}

const everyHours = () => { const h = Number(process.env.RESTOCK_WINDOWS_EVERY_H); return h >= 1 && h <= 48 ? h : 6; };
/** Is the saved copy older than the refresh period (or missing)? */
export async function restockWindowsDue(now = Date.now()) {
  const n = await readWindowsNote();
  return !n?.at || now - Date.parse(n.at) >= everyHours() * 3600_000;
}
