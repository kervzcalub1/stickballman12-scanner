// Per-scan time at receiving (docs/context/receiving.md "Scan time").
// Until 2026-12-16 the only time a pair had was `items.created_at` — the moment its BOX
// was saved — so 44 pairs scanned over an hour all read the same minute on Scan History.
// The cart is now watched while it is being built, and each pair is stamped with the
// moment it was counted in:
//   - a pair wearing a pre-printed 1ID: the moment that sticker went onto it;
//   - any other pair: the moment its size row's count went up to include it (a scan, the
//     stepper, a tick, a typed number — a typed 12 stamps all twelve with one moment).
// It is derived from the cart itself (`trackScanTimes` runs on every cart change) and not
// written by each scan path, because a dozen paths move pairs around and one that forgot
// would silently lose the time. State is a plain { vin: Map, slot: Map } held in a ref.
export const newScanTimes = () => ({ vin: new Map(), slot: new Map() });

export function trackScanTimes(state, items, now, isRoll) {
  const vins = new Set(); const slots = new Set();
  for (const it of items || []) {
    for (const s of it.sizes || []) {
      const q = Math.max(0, Number(s.qty) || 0);
      slots.add(s.key);
      const arr = state.slot.get(s.key) || [];
      // Taking a pair back drops the last one counted, the same end the 1IDs are trimmed from.
      if (arr.length > q) arr.length = q;
      while (arr.length < q) arr.push(now);
      state.slot.set(s.key, arr);
      for (const v of (s.vins || []).slice(0, q)) {
        if (!v || !isRoll(v)) continue;
        vins.add(v);
        if (!state.vin.has(v)) state.vin.set(v, now);
      }
    }
  }
  // A sticker taken off, or a row removed, forgets its time: put on again it is a new scan.
  for (const v of [...state.vin.keys()]) if (!vins.has(v)) state.vin.delete(v);
  for (const k of [...state.slot.keys()]) if (!slots.has(k)) state.slot.delete(k);
  return state;
}

// The time for the n-th pair of a size row, as epoch ms; null when nothing was recorded.
export function scanTimeFor(state, sizeKey, n, vin, isRoll) {
  if (vin && isRoll(vin) && state.vin.has(vin)) return state.vin.get(vin);
  return state.slot.get(sizeKey)?.[n] ?? null;
}
