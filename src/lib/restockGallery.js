// Low Stock gallery — the supplier's picture view of the Restock list
// (docs/context/restock.md → "Low Stock gallery for suppliers").
//
// A supplier finds a shoe in a store by its PICTURE, not by its style code, so the same list
// the warehouse reads as rows is drawn for them as photo cards — the most sold first, in a
// window they choose (7 / 15 / 30 / 60 / 90 days; 30 unless they pick another).
//
// Pure: nothing here reads the clock, the network or the database.
import { STATE_LABEL, JOB_STATES, styleKey } from './restock.js';

export const GALLERY_WINDOWS = [90, 60, 30, 15, 7];
export const GALLERY_DEFAULT = 30;
export const galleryDays = (v) => (GALLERY_WINDOWS.includes(Number(v)) ? Number(v) : GALLERY_DEFAULT);

/**
 * Which windows a sales read answers IN FULL. Orders are read newest first, so a read that was
 * cut short (`truncated`) still holds every window that starts AFTER the oldest day it reached;
 * the day it stopped ON may be half-read, so a window starting that day is not counted whole.
 * `from` = { 7: 'YYYY-MM-DD', … } — the first EST day of each window.
 */
export function wholeWindows({ truncated, complete, oldestDay, from, unreadable = false }) {
  const all = Object.keys(from || {}).map(Number).sort((a, b) => a - b);
  // An order or its lines missing somewhere in what was read can be inside ANY window.
  if (unreadable) return [];
  if (complete === true && !truncated) return all;
  if (!truncated || !oldestDay) return [];          // unreadable to an unknown point: none is sure
  return all.filter((w) => from[w] > oldestDay);
}

/** Per shoe key → { 7: n, 15: n, … } from the sales read's styles (`win` on each). */
export function windowCounts(styles, windows = GALLERY_WINDOWS) {
  const out = new Map();
  for (const s of styles || []) {
    const k = styleKey(s.style_id);
    if (!k) continue;
    const cur = out.get(k) || Object.fromEntries(windows.map((w) => [w, 0]));
    for (const w of windows) cur[w] += Number(s.win?.[w]) || 0;
    out.set(k, cur);
  }
  return out;
}

const RANK = { sold_out: 0, low: 1, sizes_out: 2 };
// The supplier's words for a status (the staff page keeps its own, STATE_LABEL).
export const GALLERY_LABEL = { sold_out: 'Sold out', low: 'Low stock', sizes_out: 'Some sizes sold out' };
/**
 * The cards, the most sold in `days` first. `rows` = the Restock jobs (jobRow shape);
 * `counts` = Map(key → { 7: n, … }) or null when that window has no saved numbers, in which
 * case `fallback` (the list's own `sold`, counted over the list's window) orders them.
 * A shoe goes by several codes ("315122-111/CW2288-111"): its sales are the sum over them.
 * What a card carries is what a supplier may see: no stock, sales or cost number.
 * `photos` (optional) = Map(key → the shoe's plain stock photo), used before the list's own image.
 */
export function galleryCards(rows, counts, days, photos = null) {
  const cards = (rows || []).filter((r) => r.good && JOB_STATES.includes(r.state) && !r.covered).map((r) => {
    const codes = Array.isArray(r.codes) && r.codes.length ? r.codes : [styleKey(r.style)];
    const sold = counts ? codes.reduce((n, c) => n + (Number(counts.get(c)?.[days]) || 0), 0) : Number(r.sold) || 0;
    const sizes = (Array.isArray(r.sizes) ? r.sizes : []).filter((z) => z.size !== '' && (z.out || z.suggest > 0)).map((z) => String(z.size));
    // The plain stock photo when our catalogue has one (`photos`: key → url), else Shopify's.
    const stock = photos ? codes.map((c) => photos.get(c)).find(Boolean) : '';
    return { style: r.style, name: r.name || '', image: stock || r.image || '', state: r.state, label: GALLERY_LABEL[r.state] || STATE_LABEL[r.state] || r.state, sizes, sold };
  });
  cards.sort((a, b) => b.sold - a.sold || RANK[a.state] - RANK[b.state] || a.style.localeCompare(b.style));
  // The sales number orders the cards and stays on the server: the card shows its place only.
  return cards.map(({ sold, ...c }, i) => ({ ...c, rank: i + 1, sells: sold > 0 }));
}

/** The search box: the shoe's name or any part of its style code ("dunk", "IF4396"). */
export function galleryMatch(card, q) {
  const t = String(q || '').trim();
  if (!t) return true;
  const k = styleKey(t);
  return card.name.toLowerCase().includes(t.toLowerCase()) || (!!k && styleKey(card.style).includes(k));
}
