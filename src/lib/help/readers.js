// ONE HELP OBJECT PER KIND OF READER (docs/context/page-guide.md, "One help object per reader").
// The guide's "Every situation" list shows EVERY key of the help object it is given. So a page
// with several kinds of reader (warehouse / PH / admin, read-only / can change, a privilege)
// gives the guide an object that holds only THAT reader's keys: nobody can open a text that
// tells them to press a button they do not have.
//
// The texts stay in ONE master object per page. These two helpers cut a reader's object and a
// reader's tour out of it; nothing here writes a sentence. Pure: no React, no server.

/**
 * A reader's help object: the `keys` of `all`, in the order of `all` (that is the order of the
 * "Every situation" list). `swap` replaces an entry whose text differs for this reader.
 */
export function pickHelp(all, keys, swap = {}) {
  const want = new Set(keys);
  const out = {};
  for (const k of Object.keys(all)) if (want.has(k)) out[k] = swap[k] || all[k];
  return out;
}

/** The same entry without some of its steps (matched by the exact sentence). */
export function withoutSteps(entry, ...drop) {
  return { ...entry, steps: entry.steps.filter((t) => !drop.includes(t)) };
}

/** The same tour part without some of its points (matched by the exact sentence). */
export function withoutPoints(part, ...drop) {
  return { ...part, points: part.points.filter((t) => !drop.includes(t)) };
}

/**
 * A reader's tour: the page's own tour with this reader's parts. `swap` maps a part (by
 * identity) to the one this reader gets; a part mapped to `null` is left out.
 */
export function tourFor(tour, swap) {
  return (key) => (tour(key) || []).map((part) => (swap.has(part) ? swap.get(part) : part)).filter(Boolean);
}
