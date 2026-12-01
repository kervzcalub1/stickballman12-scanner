// KicksCrew ↔ Shopify, the rules (docs/context/kickscrew.md). Pure: the server builds the page
// from this, the submit path re-plans with it, and the specs call it directly.
//
// One line per shoe + size, matched on STYLE CODE + US SIZE.
//
// Statuses (one each):
//   synced               on both, same quantity
//   oversell             KicksCrew offers MORE than Shopify has — the one that costs money
//   under                KicksCrew offers fewer than Shopify has (safe; stock not offered)
//   only_kc              listed on KicksCrew, no such size on Shopify at all — also an oversell risk
//   two_codes            the Shopify title carries two style codes that KicksCrew sizes on
//                        DIFFERENT scales (a men's and a women's model), or we cannot tell yet.
//                        A bare `9` could be either, so nothing is paired or judged: check by hand.
//   name_match           listed on KicksCrew, and a code-less Shopify product LOOKS like the same
//                        shoe by name. Never "synced": a name cannot prove it (Dunk High vs Dunk
//                        Low share every other word). Stays visible until the Shopify title
//                        carries the style code.
//   not_listed           in stock on Shopify, and KicksCrew's catalogue CONFIRMS this size → can be submitted
//   size_not_in_catalog  the shoe is in their catalogue, this size is not
//   not_in_catalog       KicksCrew does not carry this style code — they have to add it
//   unchecked            not listed, and the catalogue has not been asked about this style yet
//   no_style             the Shopify product has no style code we could read — cannot be matched
// A Shopify size with nothing in stock and no KicksCrew listing is not a line at all.
//
// The rule behind every fallback below: a match may only ever REMOVE an alarm when the two
// sides are provably the same pair. When in doubt the line stays "Only on KicksCrew" / "No
// style code" — a false alarm costs a minute, a hidden oversell costs a sale we cannot ship.

export const KC_STATUS = {
  oversell:            { label: 'Oversell risk', cls: 'bad', help: 'KicksCrew offers more pairs than Shopify has.' },
  only_kc:             { label: 'Only on KicksCrew', cls: 'bad', help: 'Listed on KicksCrew, but no Shopify size could be matched to it.' },
  two_codes:           { label: 'Two style codes — check by hand', cls: 'bad', help: 'The Shopify title carries two style codes that KicksCrew sizes differently (men’s and women’s), or its catalogue has not answered for both yet. Compare the quantities by hand.' },
  name_match:          { label: 'Matched by name — check', cls: 'warn', help: 'A Shopify product with no style code looks like this KicksCrew listing by name and size. It is not confirmed: put the style code in the Shopify title.' },
  not_listed:          { label: 'Not on KicksCrew', cls: 'warn', help: 'In stock on Shopify and in KicksCrew’s catalogue in this size, but not listed.' },
  under:               { label: 'Fewer on KicksCrew', cls: 'warn', help: 'KicksCrew offers fewer pairs than Shopify has.' },
  size_not_in_catalog: { label: 'Size not in their catalogue', cls: '', help: 'KicksCrew carries the shoe but not this size.' },
  not_in_catalog:      { label: 'Not in their catalogue', cls: '', help: 'KicksCrew does not carry this style code.' },
  unchecked:           { label: 'Catalogue not checked', cls: '', help: 'Not listed; KicksCrew’s catalogue has not been asked yet.' },
  no_style:            { label: 'No style code', cls: '', help: 'The Shopify title has no style code, so it cannot be matched.' },
  synced:              { label: 'Synced', cls: 'ok', help: 'Same quantity on both.' },
};
export const KC_ORDER = ['oversell', 'only_kc', 'two_codes', 'name_match', 'not_listed', 'under', 'size_not_in_catalog', 'not_in_catalog', 'unchecked', 'no_style', 'synced'];
// What "needs attention" means on the page's default view.
export const KC_PROBLEMS = ['oversell', 'only_kc', 'two_codes', 'not_listed', 'under'];

// Style code: letters and digits only (`DD1391-100` = `DD1391 100` = `dd1391100`).
export const kcStyleKey = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Size key: upper case, no spaces, no "US", the number normalised (`9.0` = `9`, `9.50` =
// `9.5`). The LETTER stays — W (women's), Y / C / K (kids) are part of the size: a women's 9W
// is not a men's 9.
export const kcSizeKey = (s) => {
  const z = String(s || '').toUpperCase().replace(/\s+/g, '').replace(/^US/, '');
  const m = z.match(/^(\d+(?:\.\d+)?)([CYKW]?)$/);
  return m ? `${String(parseFloat(m[1]))}${m[2]}` : z;
};
// `12.5C` → { num: '12.5', letter: 'C' }; `9` → { num: '9', letter: '' }.
const sizeParts = (z) => { const m = String(z).match(/^(.*?)([CYKW]?)$/); return { num: m[1], letter: m[2] }; };
// KicksCrew never writes the W ("please don't append W"): a women's shoe is listed as `7.5`
// where Shopify says `7.5W`; kids' letters are sometimes dropped the same way (`12.5` ↔
// `12.5C`). So a BARE number and the SAME number with ONE letter may be one size — but only
// as a fallback, when there is exactly one candidate on each side (see the pairing step).
// Two different letters (`5C` vs `5Y`, `9W` vs `9Y`) never match, and where a shoe has both a
// `9` and a `9W` line, each pairs only with its exact counterpart.
const looseSizeMatch = (a, b) => { const x = sizeParts(a); const y = sizeParts(b); return x.num === y.num && x.num !== '' && (x.letter === '') !== (y.letter === ''); };

// Style codes in a Shopify title, and which of them are ALIASES of one shoe.
//
// A style code here is one token (or two joined by a space, "1L80191301 BLK") of letters,
// digits and hyphens with at least THREE digits — "HQ4614-101", "M990GL6", "157248C". That
// keeps annotations out: "(2E Wide)", "(GS)", "(Women's)", "(2024)" are not codes, and an
// annotation must never be read as one (two colourways sharing "(2E Wide)" are two shoes).
// Long dashes are read as hyphens ("HQ4613–101").
//
// Two codes are aliases ONLY where the title says so with a slash:
// "(HQ4614-101 / HQ4613-101)" or "HQ4613-101 / HQ4614-101". Codes in separate brackets are
// not joined. (A slash pair can be a men's and a women's code of one shoe — that is why the
// size letter stays in the size key: the group shares a line per SIZE, and `9` ≠ `9W`.) Returns { codes: [...], aliases: [[a, b], …] }.
const DASHES = /[\u2010-\u2015\u2212]/g;
const isCode = (c) => /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+){0,3}(?: [A-Za-z0-9]{2,4})?$/.test(c) && (c.match(/\d/g) || []).length >= 3 && kcStyleKey(c).length >= 6;
export const kcTitleAliases = (title) => {
  const t = String(title || '').replace(DASHES, '-');
  const codes = []; const aliases = [];
  const take = (text) => {
    const parts = text.split('/').map((p) => p.trim()).filter(isCode);
    for (const c of parts) if (!codes.includes(c)) codes.push(c);
    for (let i = 1; i < parts.length; i++) aliases.push([parts[0], parts[i]]);
  };
  for (const g of t.match(/\(([^()]*)\)/g) || []) take(g.slice(1, -1));
  // A slash pair written without brackets.
  for (const m of t.replace(/\([^()]*\)/g, ' ').matchAll(/([A-Za-z0-9][A-Za-z0-9-]{4,})\s*\/\s*([A-Za-z0-9][A-Za-z0-9-]{4,})/g)) take(`${m[1]} / ${m[2]}`);
  return { codes, aliases };
};
export const kcTitleCodes = (title) => kcTitleAliases(title).codes;

// ── Corrections: the right style code for a product, the right size for a variant ──
// (docs/context/kickscrew.md "Fix a style code or a size".) A correction is either kept on
// this page only (`kc_overrides`: the compare reads Shopify AS IF the listing said so) or
// written to the Shopify listing itself. Both go through the two functions below, so the
// page shows exactly what the Shopify change would produce.
export const kcCodeOk = (c) => { const t = String(c || '').trim(); return t.length <= 40 && isCode(t.replace(DASHES, '-')); };
export const kcSizeOk = (z) => { const t = String(z || '').trim(); return t.length >= 1 && t.length <= 12 && /^[A-Za-z0-9. /-]+$/.test(t) && /[A-Za-z0-9]/.test(t); };
// The title with ONE style code: every code it carried is taken out (a bracket holding a
// code, a slash pair written without brackets) and `(CODE)` goes on the end. Brackets that
// are not codes — (GS), (2E Wide), (2024) — stay where they are.
export const kcTitleWithCode = (title, code) => {
  const c = String(code || '').trim();
  let t = String(title || '');
  t = t.replace(/\(([^()]*)\)/g, (g, inner) => (inner.replace(DASHES, '-').split('/').some((p) => isCode(p.trim())) ? ' ' : g));
  t = t.replace(/([A-Za-z0-9][A-Za-z0-9-]{4,})\s*\/\s*([A-Za-z0-9][A-Za-z0-9-]{4,})/g, (m, a, b) => (isCode(a) || isCode(b) ? ' ' : m));
  t = t.replace(/\s+/g, ' ').trim();
  const tail = ` (${c})`;
  return `${t.slice(0, 255 - tail.length).trim()}${tail}`.trim();
};
// Shopify's variants as the compare should read them: a product with a code correction gets
// a title that carries exactly that code; a variant with a size correction gets that size.
// The originals ride along (`orig_title`, `orig_size`) so the page can say what was changed.
// `overrides` = [{ target (product or variant gid), kind: 'code' | 'size', value }].
export function kcApplyOverrides(shopify = [], overrides = []) {
  if (!overrides || !overrides.length) return shopify;
  const code = new Map(); const size = new Map();
  for (const o of overrides) {
    if (o?.kind === 'code' && kcCodeOk(o.value)) code.set(String(o.target), String(o.value).trim());
    else if (o?.kind === 'size' && kcSizeOk(o.value)) size.set(String(o.target), String(o.value).trim());
  }
  return shopify.map((v) => {
    const c = v.product_id ? code.get(String(v.product_id)) : undefined;
    const z = size.get(String(v.variant_id));
    if (c === undefined && z === undefined) return v;
    const out = { ...v };
    if (c !== undefined) { out.orig_title = v.product_title || ''; out.product_title = kcTitleWithCode(v.product_title, c); out.style = c; out.ov_code = c; }
    if (z !== undefined) { out.orig_size = v.size || ''; out.size = z; out.ov_size = z; }
    return out;
  });
}
// The words of a shoe's name, for matching a KicksCrew title to a Shopify one. Gender tags and
// filler are dropped; `II` and `2` are the same word.
const KC_STOP = new Set(['wmns', 'gs', 'ps', 'td', 'women', 'womens', 'men', 'mens', 's', 'shoes', 'shoe', 'x', 'the', 'and']);
export const kcWords = (title) => [...new Set(String(title || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9%]+/g, ' ').split(' ')
  .map((w) => (w === 'ii' ? '2' : w === 'iii' ? '3' : w)).filter((w) => w && !KC_STOP.has(w)))];
// Plain colour words. Two names that EACH name a colour and share none are two colourways
// ("Triple Red" vs "Triple Black") — never the same shoe, however many other words agree.
const KC_COLOURS = new Set(['black', 'white', 'red', 'blue', 'green', 'yellow', 'orange', 'pink', 'purple', 'grey', 'gray', 'brown', 'tan', 'navy', 'gold', 'silver', 'cream', 'beige', 'olive', 'teal', 'aqua', 'volt', 'burgundy', 'maroon']);
const colourOf = (w) => (w === 'gray' ? 'grey' : w);
export const kcColours = (words) => new Set(words.filter((w) => KC_COLOURS.has(w)).map(colourOf));
// Conflict = each names a colour the other does not ("Black Red" vs "Black White"). One list
// being part of the other is fine ("White Red" inside "White Black Red"); so is one side
// naming no plain colour at all.
const coloursConflict = (a, b) => setsConflict(a, b);

// The numbers in a name are model numbers ("Air Max 90" / "95", "Jordan 3" / "4"). Same rule
// as colours: each side naming a number the other lacks is a different shoe.
export const kcNumbers = (words) => new Set(words.filter((w) => /^\d+(\.\d+)?$/.test(w)));
const setsConflict = (a, b) => a.size > 0 && b.size > 0 && [...a].some((c) => !b.has(c)) && [...b].some((c) => !a.has(c));
const active = (status) => String(status || '').toUpperCase() === 'ACTIVE';
const dollars = (p) => { const n = Number(p); return Number.isFinite(n) && n > 0 ? n : null; };

// One row of the Seller API's listing → the row we store. `us_size` is ONLY ever a real US
// size: a UK or EU listing with no US conversion keeps it null and can match nothing.
// Every US size a raw listing claims: its own `size` when the system is US, and each US entry
// of `size_values`. More than one distinct value = the row contradicts itself.
export const kcUsSizes = (l) => {
  const out = new Set();
  if (String(l?.size_system).toUpperCase() === 'US' && l?.size != null && String(l.size).trim() !== '') out.add(kcSizeKey(l.size));
  for (const v of Array.isArray(l?.size_values) ? l.size_values : []) if (String(v?.size_system).toUpperCase() === 'US' && v?.size != null && String(v.size).trim() !== '') out.add(kcSizeKey(v.size));
  return [...out];
};
export function kcListingRow(l) {
  const us = (l.size_values || []).find((v) => String(v.size_system).toUpperCase() === 'US')?.size
    ?? (String(l.size_system).toUpperCase() === 'US' ? l.size : null);
  return {
    id: String(l.id ?? ''), model_no: String(l.model_no || ''), style_key: kcStyleKey(l.model_no), brand: l.brand || null,
    size: l.size != null ? String(l.size) : null, size_system: l.size_system || null,
    us_size: us != null && String(us).trim() !== '' ? String(us) : null,
    qty: Math.max(0, Number(l.qty) || 0), price: Number.isFinite(Number(l.price)) ? Math.round(Number(l.price)) : null,
    ext_ref: l.ext_ref || null, is_lowest: l.is_lowest == null ? null : !!l.is_lowest,
  };
}
// KicksCrew writes a WOMEN'S size without the W ("please don't append W"): on a women's model
// `9` means 9W. Which it is comes from the catalogue's `gender` for THAT model — the only
// reliable way to tell a men's 9 from a women's 9 when a Shopify title carries both codes
// ("(DD1391-100 / DD1503-101)"). → 'W' | '' | null (not known yet).
export const kcScale = (gender) => { const g = String(gender || '').toLowerCase(); return !g ? null : (g.startsWith('wom') || g === 'wmns' ? 'W' : ''); };
// A KicksCrew size on its model's scale: women's bare `9` → `9W`. Lettered sizes are left alone.
export const kcScaledSize = (size, scale) => { const z = kcSizeKey(size); return scale === 'W' && /^\d+(?:\.\d+)?$/.test(z) ? `${z}W` : z; };
// The compare key of a listing. No US size → a key no Shopify line can ever have.
const listingKey = (l, scale) => (l.us_size != null && String(l.us_size).trim() !== ''
  ? `${l.style_key}|${kcScaledSize(l.us_size, scale)}`
  : `${l.style_key}|?${String(l.size_system || '').toUpperCase()}:${String(l.size ?? '')}`);

/**
 * @param shopify  shopify_listing_variants rows { variant_id, product_id, product_title, status, image, sku, size, price, qty, style }
 * @param listings kc_listings rows
 * @param catalog  kc_catalog rows { style_key, found, model_no, title, sizes: [{us}] }
 * @returns { rows, summary }
 */
export function kcCompare({ shopify = [], listings = [], catalog = [] }) {
  const cat = new Map(catalog.map((c) => [c.style_key, c]));
  // A stored row missed by ONE read is still live (it is deleted after two — see replaceKcListings).
  const live = listings.filter((l) => Number(l.qty) > 0 && l.style_key);

  // ── KicksCrew, one entry per style + size (two listings of one size add up) ──
  let kc = new Map();
  const scaleOf = (styleKey) => kcScale(cat.get(styleKey)?.found ? cat.get(styleKey).gender : null);
  for (const l of live) {
    const scale = scaleOf(l.style_key);
    const k = listingKey(l, null);      // the scale is applied later, and only where it matters
    const cur = kc.get(k);
    if (cur) { cur.kc_qty += Number(l.qty) || 0; cur.kc_ids.push(l.id); if (l.is_lowest === false) cur.kc_lowest = false; }
    else kc.set(k, { style_key: l.style_key, code_key: l.style_key, scale, kc_qty: Number(l.qty) || 0, kc_price: l.price ?? null, kc_ids: [l.id], kc_lowest: l.is_lowest, kc_model: l.model_no, kc_size: l.size, kc_system: l.size_system, kc_us: l.us_size });
  }
  const known = new Map();           // style_key → the model number KicksCrew files it under
  for (const l of live) if (l.style_key.length >= 5) known.set(l.style_key, l.model_no);

  // ── Which shoe is a Shopify variant? Style codes, grouped into aliases ──
  // A title can carry two codes for one shoe — "(HQ4614-101 / HQ4613-101)" — and another
  // record of the same shoe may carry only one of them. So codes that appear together in ANY
  // title are one alias group (union-find), and every line on both sides is keyed by the
  // group, not the code: whichever code KicksCrew files a listing under, and however many
  // Shopify records there are, one shoe + size is ONE line with all its quantity.
  //
  // A variant's codes come from its TITLE: the bracket codes, a model we already list that
  // appears as a word in it, and our own `style` column when that was read from the title.
  // A `style` that is not in the title is an internal SKU; it must never join two shoes.
  const knownInTitle = (title) => {
    const t = String(title || '').toUpperCase().match(/[A-Z0-9][A-Z0-9-]*/g) || [];
    for (let i = 0; i < t.length; i++) {
      for (const cand of [t[i], i + 1 < t.length ? t[i] + t[i + 1] : null]) {
        const k = cand && kcStyleKey(cand);
        if (k && (/\d/.test(k) || k.length >= 7) && known.has(k)) return known.get(k);
      }
    }
    return null;
  };
  const codeText = new Map();        // key → a readable spelling of the code
  const parent = new Map();
  // (A key that is in no group is its own group — and must not be ADDED to the map by a lookup.)
  const find = (x) => { if (!parent.has(x)) return x; while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const add = (x, text) => { if (!parent.has(x)) parent.set(x, x); if (text && !codeText.has(x)) codeText.set(x, text); };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  // One variant → its PRIMARY code (the line it goes on). Codes are joined into one shoe only
  // by (a) a slash in the title, or (b) a YEAR SUFFIX: the bracket code is our `style` plus
  // exactly two digits ("924453-405" / "924453-405-24"). Nothing else joins two codes.
  // The full code in the title's brackets always wins over our `style` column: for
  // "(DD1391 100)" the title parser stores the stem `DD1391`, which every Dunk colourway
  // shares — a stem must never be the line, and never join two colourways.
  const cands = new Map();           // variant_id → primary key | null
  // A YEAR-SUFFIX spelling ("924453-405-24") is the same model written twice, not a second
  // code: it never makes a shoe "two codes". (Unless some title also names it in a slash pair.)
  const yearKeys = new Set(); const slashKeys = new Set();
  for (const v of shopify) {
    const { codes, aliases } = kcTitleAliases(v.product_title);
    for (const [x, y] of aliases) { add(kcStyleKey(x), x); add(kcStyleKey(y), y); union(kcStyleKey(x), kcStyleKey(y)); slashKeys.add(kcStyleKey(x)); slashKeys.add(kcStyleKey(y)); }
    const sk = kcStyleKey(v.style);
    const styleInTitle = sk.length >= 5 && kcStyleKey(String(v.product_title || '').replace(DASHES, '-')).includes(sk);
    const inTitle = knownInTitle(v.product_title);
    let primary = null;
    const yearOf = (c) => { const k = kcStyleKey(c); return sk.length >= 6 && k.startsWith(sk) && /^\d{2}$/.test(k.slice(sk.length)); };
    const same = codes.find((c) => kcStyleKey(c) === sk);
    const withYear = !same && styleInTitle ? codes.find(yearOf) : null;
    if (same) { primary = sk; add(sk, same); }
    else if (withYear) { primary = sk; add(sk, v.style); const k = kcStyleKey(withYear); add(k, withYear); union(sk, k); yearKeys.add(k); }
    else if (codes.length) { primary = kcStyleKey(codes[0]); add(primary, codes[0]); }
    else if (styleInTitle) { primary = sk; add(sk, v.style); }
    else if (inTitle) { primary = kcStyleKey(inTitle); add(primary, inTitle); }
    else if (sk) { primary = sk; add(sk, v.style); }
    cands.set(v.variant_id, primary);
  }
  const members = new Map();         // group id → sorted member keys
  for (const k of parent.keys()) { const r = find(k); members.set(r, [...(members.get(r) || []), k]); }
  const groupOf = new Map();         // any member key → the group's stable id (its smallest key)
  for (const list of members.values()) { list.sort(); for (const k of list) groupOf.set(k, list[0]); }
  const gid = (key) => groupOf.get(key) || key;
  const membersOf = (g) => members.get(find(g)) || [g];
  // The code to SHOW and to send a group under: one KicksCrew already lists (first in sorted
  // order), else one its catalogue knows, else the first — never dependent on row order.
  const codeOf = (g) => {
    const list = membersOf(g);
    const k = list.find((m) => known.has(m)) || list.find((m) => cat.get(m)?.found) || list[0];
    return known.get(k) || cat.get(k)?.model_no || codeText.get(k) || k;
  };
  const resolve = (v) => { const c = cands.get(v.variant_id); return c ? { key: gid(c), code: codeOf(c) } : null; };
  // Every code of a shoe, readable — what a send re-reads live before it writes.
  // The codes of a shoe that count as separate models.
  const realCodes = (g) => membersOf(g).filter((m) => slashKeys.has(m) || !yearKeys.has(m));
  // A code the catalogue does not carry, with no listing under it, cannot hold a listing.
  const dead = (m) => { const c = cat.get(m); return !!c && !c.found && !known.has(m); };
  // EVERY spelling, the year-suffix one included: KicksCrew answers an unknown model with an
  // empty list, so asking costs nothing, and a listing under any spelling must be seen.
  const codesOf = (g) => membersOf(g).map((m) => known.get(m) || cat.get(m)?.model_no || codeText.get(m) || m);
  // A shoe with two codes is judged by this page only when KicksCrew sizes both codes on the
  // SAME scale (two regional codes of one men's shoe). A men's and a women's code under one
  // title cannot be told apart from a bare Shopify `9`, so such a shoe — and one whose codes
  // the catalogue has not all answered for — is "check by hand": no pairing is claimed.
  // (A code the catalogue does not carry, with no listing under it, cannot hold stock: ignored.)
  const handCheck = (g) => {
    const list = realCodes(g);
    if (list.length < 2) return false;
    const scales = [];
    for (const m of list) {
      if (dead(m)) continue;
      const c = cat.get(m);
      scales.push(c?.found ? kcScale(c.gender) : null);
    }
    // One unanswered code is enough: until the catalogue has spoken for every code that can
    // hold a listing, the scales are not known to agree.
    return scales.includes(null) || new Set(scales).size > 1;
  };

  // KicksCrew by GROUP too: a listing under either code of a shoe lands on the shoe's line.
  const kcByCode = kc; kc = new Map();
  for (const [k, l] of kcByCode) {
    const [, z] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
    // The size SCALE matters only for a shoe with more than one code — a men's and a women's
    // model sharing a title. There, a women's model's bare `9` is 9W and nothing else. For a
    // shoe with ONE code there is nothing to confuse it with, and KicksCrew's gender label is
    // not dependable enough to overrule the plain match (it files some women's shoes as
    // "mens"; Shopify lists some women's shoes with bare sizes) — so it is left alone.
    const g = gid(l.style_key); const multi = membersOf(g).length > 1;
    const nk = `${g}|${multi && !z.startsWith('?') ? kcScaledSize(z, l.scale) : z}`;
    const cur = kc.get(nk);
    if (cur) { cur.kc_qty += l.kc_qty; cur.kc_ids.push(...l.kc_ids); if (l.kc_lowest === false) cur.kc_lowest = false; if (cur.scale !== l.scale) cur.scale = null; }
    else kc.set(nk, { ...l, style_key: g, kc_ids: [...l.kc_ids] });
  }

  // ── Still no code? Then by NAME — under tight conditions, and never for sending ──
  // KicksCrew's app links products by something we cannot see: it lists shoes whose Shopify
  // title carries no code at all. A KicksCrew model that matches no Shopify style is paired
  // with a code-less Shopify product only when ALL of these hold:
  //   • every size KicksCrew lists exists on that product;
  //   • at least 60 % of the words in KicksCrew's name are in the Shopify title;
  //   • the two names do not name different colours;
  //   • it is the single best product for that model AND the single best model for that
  //     product — a tie either way pairs nothing.
  // A line matched this way is tagged (`matched_by: 'name'`) and is never submit-eligible.
  const resolved = new Map();        // variant_id → { key, code, others } | null
  for (const v of shopify) resolved.set(v.variant_id, resolve(v));
  const byName = new Map();          // product_id → model { key, model_no }
  {
    const styled = new Set(parent.keys());
    const loose = new Map();
    for (const v of shopify) {
      if (resolved.get(v.variant_id) || !v.product_id) continue;
      const g = loose.get(v.product_id) || { id: v.product_id, words: new Set(kcWords(v.product_title)), sizes: new Set() };
      g.sizes.add(kcSizeKey(v.size));
      loose.set(v.product_id, g);
    }
    const models = new Map();
    for (const l of live) {
      if (styled.has(l.style_key) || l.us_size == null) continue;
      const m = models.get(l.style_key) || { key: l.style_key, model_no: l.model_no, sizes: [] };
      m.sizes.push(kcSizeKey(l.us_size));
      models.set(l.style_key, m);
    }
    const hasSize = (g, z) => g.sizes.has(z) || [...g.sizes].some((x) => looseSizeMatch(x, z));
    // Every eligible (model, product) score first; THEN pair only where each is the other's
    // single strict best among ALL of those — so a model tied between two products cannot
    // quietly hand one of them to a weaker claimant.
    const scores = [];
    for (const m of models.values()) {
      const words = kcWords(cat.get(m.key)?.title);
      if (words.length < 3) continue;
      const colours = kcColours(words); const numbers = kcNumbers(words);
      for (const g of loose.values()) {
        const gw = [...g.words];
        if (!m.sizes.every((z) => hasSize(g, z))) continue;
        if (coloursConflict(colours, kcColours(gw)) || setsConflict(numbers, kcNumbers(gw))) continue;
        const score = words.filter((w) => g.words.has(w)).length / words.length;
        if (score >= 0.6) scores.push({ m, g, score });
      }
    }
    const best = (list) => { const top = Math.max(...list.map((x) => x.score)); const at = list.filter((x) => x.score === top); return at.length === 1 ? at[0] : null; };
    for (const m of models.values()) {
      const mine = best(scores.filter((x) => x.m === m).concat([{ score: -1 }]));
      if (!mine || !mine.g) continue;
      const theirs = best(scores.filter((x) => x.g === mine.g));
      if (theirs && theirs.m === m) byName.set(mine.g.id, { key: m.key, model_no: m.model_no, score: mine.score });
    }
  }

  // ── Shopify, one entry per style + size ──
  const shop = new Map();
  const noStyle = new Map();
  // What a correction on this line would act on (its Shopify products and variants), and
  // whether a correction kept on this page is already shaping it.
  const noteFix = (cur, v) => {
    if (v.product_id && !cur.fix_products.includes(v.product_id)) cur.fix_products.push(v.product_id);
    if (v.variant_id && !cur.fix_variants.includes(v.variant_id)) cur.fix_variants.push(v.variant_id);
    if (v.ov_code) { cur.ov_code = v.ov_code; cur.orig_title = v.orig_title; }
    if (v.ov_size) { cur.ov_size = v.ov_size; cur.orig_size = v.orig_size; }
    return cur;
  };
  for (const v of shopify) {
    const on = active(v.status);
    const qty = on ? Math.max(0, Number(v.qty) || 0) : 0;
    const z = kcSizeKey(v.size);
    let r = resolved.get(v.variant_id); let named = false;
    if (!r && byName.has(v.product_id)) { const c = byName.get(v.product_id); r = { key: c.key, code: c.model_no }; named = true; }
    if (!r) {
      if (qty <= 0) continue;
      // One line per code-less PRODUCT + size: two variants of one size add up.
      const nk = `nostyle|${v.product_id || v.variant_id}|${z}`;
      const cur = noStyle.get(nk);
      if (cur) { cur.shop_qty += qty; cur.variants += 1; noteFix(cur, v); }
      else noStyle.set(nk, noteFix({ key: nk, title: v.product_title || '', size: v.size, size_key: z, image: v.image || null, sku: v.sku || '', shop_qty: qty, shop_price: dollars(v.price), variants: 1, fix_products: [], fix_variants: [] }, v));
      continue;
    }
    const k = `${r.key}|${z}`;
    const price = dollars(v.price);
    const cur = shop.get(k) || {
      key: k, style_key: r.key, style: r.code, size: v.size, size_key: z, title: v.product_title || '', image: v.image || null, sku: v.sku || '',
      shop_qty: 0, active: false, variants: 0, matched_by: named ? 'name' : null, product_ids: [], no_pid_qty: 0, _sell: [],
      fix_products: [], fix_variants: [],
    };
    cur.shop_qty += qty; cur.variants += 1; noteFix(cur, v);
    // Stock from a variant with no product id cannot be re-read live before a send.
    if (!v.product_id) cur.no_pid_qty += qty;
    if (on) cur.active = true;
    if (v.product_id && !cur.product_ids.includes(v.product_id)) cur.product_ids.push(v.product_id);
    // The price of the stock being sold: only an ACTIVE variant WITH stock and a real price
    // counts. An archived variant, a sold-out one, or one priced 0 never sets it.
    if (on && qty > 0 && price != null) cur._sell.push(price);
    shop.set(k, cur);
  }
  for (const s of shop.values()) {
    // Several sellable variants at different prices → the HIGHEST (never undersell by picking
    // one). No priced sellable stock → no price, and the line cannot be sent.
    s.shop_price = s._sell.length ? Math.max(...s._sell) : null;
    delete s._sell;
  }

  // ── Pair the two sides ──
  const taken = new Set();           // KicksCrew keys already given to a Shopify line
  const pairs = new Map();           // shop key → [kc keys]
  for (const k of shop.keys()) {
    const mine = kc.has(k) ? [k] : [];
    for (const m of mine) taken.add(m);
    pairs.set(k, mine);
  }
  // Lettered sizes: Shopify `7.5W` ↔ KicksCrew `7.5` (they never write the W), KicksCrew
  // `12.5C` ↔ a bare Shopify `12.5`. Exact keys were paired above; this is only for lines
  // still without a partner. Never `5C` ↔ `5Y`, never `9W` when the shoe also has a `9`.
  // Decided for all candidates at once, so the answer does not depend on row order: a pair is
  // made only when it is the ONLY option for BOTH sides. Anything ambiguous pairs nothing.
  {
    const by = (list, keyOf) => { const m = new Map(); for (const x of list) { const k = keyOf(x); m.set(k, [...(m.get(k) || []), x]); } return m; };
    const freeKc = [...kc].filter(([k, l]) => !taken.has(k) && !shop.has(k) && l.kc_us != null).map(([k, l]) => ({ k, l, z: k.slice(k.indexOf('|') + 1) }));
    const freeShop = [...shop.values()].filter((s) => !pairs.get(s.key).length);
    const kcOf = by(freeKc, (x) => x.l.style_key); const shopOf = by(freeShop, (s) => s.style_key);
    const made = [];
    for (const x of freeKc) {
      // A bare ↔ W stand-in is allowed only for a shoe with a SINGLE code. With a men's and a
      // women's code on one shoe the exact key (on each model's own scale) is the only match.
      // (Kids' letters C / Y / K: unchanged.)
      const wGuessOk = membersOf(x.l.style_key).length === 1;
      const fits = (shopOf.get(x.l.style_key) || []).filter((s) => looseSizeMatch(s.size_key, x.z)
        && (wGuessOk || (sizeParts(s.size_key).letter !== 'W' && sizeParts(x.z).letter !== 'W')));
      if (fits.length !== 1) continue;
      const rivals = (kcOf.get(x.l.style_key) || []).filter((o) => looseSizeMatch(fits[0].size_key, o.z));
      if (rivals.length === 1) made.push([fits[0].key, x.k]);
    }
    for (const [sk2, k] of made) { pairs.get(sk2).push(k); taken.add(k); }
  }
  // Every KicksCrew size some line already stands for — a send must never aim at one of these.
  const occupied = new Set([...kc.keys(), ...shop.keys()]);

  const rows = [];
  for (const [k, s] of shop) {
    const ls = pairs.get(k).map((x) => kc.get(x));
    const kcQty = ls.reduce((n, l) => n + l.kc_qty, 0);
    let status; let sendSize = null; let sendModel = null;
    const multi = realCodes(s.style_key).length > 1;
    if (s.matched_by !== 'name' && handCheck(s.style_key)) { if (!ls.length && s.shop_qty <= 0) continue; status = 'two_codes'; }
    else if (ls.length && s.matched_by === 'name') status = 'name_match';      // a name never proves it
    else if (ls.length) status = kcQty === s.shop_qty ? 'synced' : kcQty > s.shop_qty ? 'oversell' : 'under';
    else if (s.shop_qty <= 0) continue;
    else if (s.matched_by === 'name') status = 'no_style';                // the product's other sizes: still code-less
    else {
      // "Can be submitted" needs the catalogue's own word that it takes THIS size, under any
      // of the shoe's codes (tried in a fixed order; that code is then the model to send).
      const cats = membersOf(s.style_key).map((k) => [k, cat.get(k)]);
      const found = cats.filter(([, c]) => c?.found);
      // "Not in their catalogue" is a statement about EVERY code the shoe has: one "no" with
      // another code still unanswered is "not checked yet".
      if (!found.length) status = cats.every(([, c]) => c) ? 'not_in_catalog' : 'unchecked';
      else {
        const others = [...shop.values()].filter((o) => o !== s && o.style_key === s.style_key);
        const exact = []; const loose = [];
        for (const [, c] of found) for (const z of (c.sizes || []).map((x) => String(x.us ?? '')).filter(Boolean)) {
          // On a women's model the catalogue's `9` is 9W: it can only be the target of a W line.
          const zk = cats.length > 1 ? kcScaledSize(z, kcScale(c.gender)) : kcSizeKey(z);
          if (zk === s.size_key) exact.push({ size: z, model: c.model_no });
          // A bare/lettered stand-in: no line on either side may already stand for that size,
          // and no other Shopify size of this shoe may be able to claim it too.
          else if (looseSizeMatch(zk, s.size_key) && !occupied.has(`${s.style_key}|${zk}`) && !others.some((o) => looseSizeMatch(o.size_key, zk))
            // …and a bare ↔ W stand-in only for a shoe with one code.
            && ((sizeParts(zk).letter !== 'W' && sizeParts(s.size_key).letter !== 'W') || cats.length === 1)) loose.push({ size: z, model: c.model_no, zk });
        }
        // An exact target must be ONE model (two codes both taking this exact size is
        // ambiguous → no target); a loose one must be the only candidate across the group.
        const exactModels = [...new Set(exact.map((x) => kcStyleKey(x.model)))];
        const looseKeys = [...new Set(loose.map((x) => `${kcStyleKey(x.model)}|${x.zk}`))];
        const pick = exactModels.length === 1 ? exact[0] : (!exact.length && looseKeys.length === 1 ? loose[0] : null);
        if (pick) { sendSize = pick.size; sendModel = pick.model || null; }
        // Two codes that BOTH take this exact size: the catalogue does carry it — there is
        // just no single target (and a two-code shoe is listed by hand anyway).
        status = sendSize || exact.length ? 'not_listed' : (cats.every(([, c]) => c) ? 'size_not_in_catalog' : 'unchecked');
      }
    }
    const rest = s;
    rows.push({
      ...rest, status, kc_qty: kcQty, kc_price: ls[0]?.kc_price ?? null, kc_lowest: ls.length ? ls.every((l) => l.kc_lowest !== false) && ls[0].kc_lowest : null,
      kc_ids: ls.flatMap((l) => l.kc_ids), over_by: ls.length && status !== 'two_codes' ? Math.max(0, kcQty - s.shop_qty) : 0,
      unconfirmed: status === 'name_match' || status === 'two_codes' ? kcQty : 0,
      model_no: sendModel || ls[0]?.kc_model || s.style, send_size: sendSize,
      multi, codes: s.matched_by === 'name' ? [] : codesOf(s.style_key),
      // Sendable = confirmed by the catalogue AND matched on a real code, never on a name;
      // every pair of it re-readable live; and a shoe with ONE code (two codes: by hand).
      can_send: status === 'not_listed' && s.matched_by !== 'name' && !multi && !(s.no_pid_qty > 0),
    });
  }
  for (const [k, l] of kc) {
    if (taken.has(k)) continue;
    rows.push({
      key: k, style_key: l.style_key, style: l.kc_model, size: l.kc_us ?? `${l.kc_system || ''} ${l.kc_size ?? ''}`.trim(), size_key: k.split('|')[1],
      title: membersOf(l.style_key).map((m) => cat.get(m)?.title).find(Boolean) || '', image: null, sku: '', shop_qty: 0, shop_price: null, active: false, variants: 0, matched_by: null, product_ids: [], no_pid_qty: 0,
      ...(handCheck(l.style_key)
        ? { status: 'two_codes', over_by: 0, unconfirmed: l.kc_qty }
        : { status: 'only_kc', over_by: l.kc_qty, unconfirmed: 0 }),
      kc_qty: l.kc_qty, kc_price: l.kc_price, kc_lowest: l.kc_lowest, kc_ids: l.kc_ids, model_no: l.kc_model, send_size: null, can_send: false,
      multi: realCodes(l.style_key).length > 1, codes: codesOf(l.style_key),
      no_us_size: l.kc_us == null,
    });
  }
  for (const n of noStyle.values()) {
    rows.push({
      ...n, style_key: '', style: '', active: true, matched_by: null, product_ids: [], no_pid_qty: 0, multi: false, codes: [], unconfirmed: 0, status: 'no_style',
      kc_qty: 0, kc_price: null, kc_lowest: null, kc_ids: [], over_by: 0, model_no: '', send_size: null, can_send: false,
    });
  }
  rows.sort((a, b) => KC_ORDER.indexOf(a.status) - KC_ORDER.indexOf(b.status)
    || b.over_by - a.over_by || String(a.title).localeCompare(String(b.title)) || String(a.size_key).localeCompare(String(b.size_key), 'en', { numeric: true }));

  const summary = { total: rows.length, listings: live.length, oversell_units: 0, not_listed_units: 0, by_name: 0, unconfirmed_units: 0, two_codes_units: 0 };
  for (const st of KC_ORDER) summary[st] = 0;
  for (const r of rows) {
    summary[r.status] += 1;
    if (r.status === 'oversell' || r.status === 'only_kc') summary.oversell_units += r.over_by;
    if (r.status === 'not_listed') summary.not_listed_units += r.shop_qty;
    if (r.matched_by === 'name') summary.by_name += 1;
    if (r.status === 'name_match') summary.unconfirmed_units += r.kc_qty;   // exposure nobody has confirmed stock for
    if (r.status === 'two_codes') summary.two_codes_units += r.kc_qty;      // …and the same, on shoes to check by hand
  }
  return { rows, summary };
}

// The styles whose catalogue answer the compare still needs (or whose answer is old).
export function kcCatalogWanted({ shopify = [], listings = [], catalog = [], now = Date.now(), foundDays = 14, missingDays = 3 }) {
  const cat = new Map(catalog.map((c) => [c.style_key, c]));
  const stale = (k) => { const c = cat.get(k); return !c || (now - new Date(c.checked_at).getTime()) / 86400000 > (c.found ? foundDays : missingDays); };
  const live = listings.filter((l) => Number(l.qty) > 0);
  const listed = new Set(live.filter((l) => l.us_size != null).map((l) => `${l.style_key}|${kcSizeKey(l.us_size)}`));
  const want = new Map();
  // A title with two codes: whether that shoe can be judged at all hangs on the catalogue's
  // word on BOTH — asked whatever the stock, and whichever record carries the stock.
  for (const v of shopify) {
    const { codes, aliases } = kcTitleAliases(v.product_title);
    if (!aliases.length) continue;
    for (const c of codes) { const k = kcStyleKey(c); if (!want.has(k) && stale(k)) want.set(k, c); }
  }
  for (const v of shopify) {
    if (!active(v.status) || !(Number(v.qty) > 0)) continue;
    const style = kcStyleKey(v.style);
    const z = kcSizeKey(v.size);
    const codes = [...(style ? [[style, v.style]] : []), ...kcTitleCodes(v.product_title).map((c) => [kcStyleKey(c), c])];
    // Already on KicksCrew in this size → nothing to ask.
    if (codes.some(([k]) => listed.has(`${k}|${z}`))) continue;
    // Every code the title carries: the compare needs the catalogue's word on each to pick one.
    for (const [k, code] of codes) if (!want.has(k) && stale(k)) want.set(k, code);
  }
  // …and every model we list on KicksCrew that matches no Shopify style code: its NAME is what
  // pairs it with a Shopify product whose title has no code.
  const styles = new Set(shopify.flatMap((v) => [kcStyleKey(v.style), ...kcTitleCodes(v.product_title).map(kcStyleKey)]).filter(Boolean));
  // …and EVERY model we list: its gender says whether a bare size is a men's or a women's
  // (and, for a model that matches no Shopify style, its name is what a name match needs).
  void styles;
  for (const l of live) if (l.style_key && !want.has(l.style_key) && stale(l.style_key)) want.set(l.style_key, l.model_no);
  return [...want.entries()].map(([style_key, model_no]) => ({ style_key, model_no }));
}

/**
 * What a submit would send, worked out from the compare — never from what the browser says a
 * row is. Only a `can_send` line goes: "Not on KicksCrew", the size confirmed by the
 * catalogue, matched on a real style code. Size = the catalogue's own spelling. Price =
 * Shopify's price × pct, rounded UP to a whole dollar (KicksCrew takes no cents).
 */
/**
 * What the page may say about a send whose request FAILED. Only the server's own word —
 * `nothingSent: true`, which it puts on every refusal made before the first write — allows
 * "Not sent". A request that died on the way (no answer reached the browser), a gateway
 * error, or a failure the server could not place means the outcome is NOT KNOWN: KicksCrew
 * may hold the listings.
 */
// Is this the full answer of a send? The browser's API client hands back `{}` when a 200's
// body was cut off mid-way — that is NOT a result ("0 of undefined accepted"); the outcome is
// unknown, exactly as if no answer had come.
export const kcSendResultOk = (r) => !!r && typeof r === 'object' && r.ok === true && r.dryRun === false && Array.isArray(r.items)
  && Array.isArray(r.lines) && ['sent', 'failed', 'uncertain', 'notAttempted'].every((k) => Number.isInteger(r[k]) && r[k] >= 0);
// The send in flight and each account's last outcome, for as long as the browser tab keeps
// the app loaded — NOT per screen: ← Home and back makes a new screen, which must still find
// the send that is out. One send at a time for the tab; an outcome belongs to the account
// that started the send (`who`, from the token's uid) and only that account sees, replaces
// or dismisses it — someone else signing in on the same tab neither reads nor wipes it.
const NO_OUTCOME = Object.freeze({ result: null, sendErr: null });
export function kcSendStore() {
  let state = { sending: false, by: null, outcomes: {} };
  const subs = new Set();
  const set = (next) => { state = next; for (const f of [...subs]) f(); };
  const key = (who) => `id:${who}`;
  const put = (who, out) => ({ ...state.outcomes, [key(who)]: out });
  return {
    get: () => state,
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    of: (who) => (who && state.outcomes[key(who)]) || NO_OUTCOME,
    // false = a send is already out (or nobody is signed in): start nothing.
    start(who) { if (state.sending || !who) return false; set({ sending: true, by: who, outcomes: put(who, NO_OUTCOME) }); return true; },
    // The outcome and the end of `sending` in ONE step: no screen sees "free" without it.
    finish(out) { if (!state.sending) return; set({ sending: false, by: null, outcomes: put(state.by, { result: out?.result || null, sendErr: out?.sendErr || null }) }); },
    clear(who, only) { const cur = who && state.outcomes[key(who)]; if (!cur) return; set({ ...state, outcomes: put(who, only === 'sendErr' ? { ...cur, sendErr: null } : NO_OUTCOME) }); },
  };
}
export function kcSendFailure(e) {
  const sure = e?.data?.nothingSent === true;
  return { sure, message: String(e?.message || 'The request failed.') };
}
export const kcTargetKey = (model, size) => `${kcStyleKey(model)}|${kcSizeKey(size)}`;
export function kcSubmitPlan(rows, keys, { pct = 100, held = null } = {}) {
  const pick = new Set(keys || []);
  const items = []; const skipped = []; const targets = new Set();
  for (const r of rows) {
    if (!pick.has(r.key)) continue;
    pick.delete(r.key);
    if (r.status !== 'not_listed') { skipped.push({ key: r.key, why: `It is “${KC_STATUS[r.status]?.label || r.status}” now, not “Not on KicksCrew”.` }); continue; }
    if (r.matched_by === 'name') { skipped.push({ key: r.key, why: 'It was matched to KicksCrew by name only. Put the style code in the Shopify title first.' }); continue; }
    if (r.multi) { skipped.push({ key: r.key, why: 'The Shopify title carries two style codes. List this shoe on KicksCrew by hand.' }); continue; }
    if (r.no_pid_qty > 0) { skipped.push({ key: r.key, why: 'Some of its Shopify stock cannot be re-checked live (no product id).' }); continue; }
    if (!r.send_size) { skipped.push({ key: r.key, why: 'KicksCrew’s catalogue does not confirm this size.' }); continue; }
    if (!(r.shop_qty > 0)) { skipped.push({ key: r.key, why: 'Shopify has none in stock.' }); continue; }
    if (!(r.shop_price > 0)) { skipped.push({ key: r.key, why: 'Shopify has no price for it.' }); continue; }
    // Two picked lines must never aim at the same KicksCrew size.
    const target = kcTargetKey(r.model_no || r.style, r.send_size);
    // A recent send may already have created it (its answer was lost, or KicksCrew has not
    // shown it yet): never send the same size twice on a guess.
    if (held?.has(target)) { skipped.push({ key: r.key, why: 'A send in the last hour may already have created this listing. Wait for the next KicksCrew read.' }); continue; }
    if (targets.has(target)) { skipped.push({ key: r.key, why: 'Another picked line already goes to that KicksCrew size.' }); continue; }
    targets.add(target);
    items.push({
      key: r.key, title: r.title, shop_qty: r.shop_qty, shop_price: r.shop_price, product_ids: r.product_ids || [], codes: r.codes || [],
      send: { model_no: r.model_no || r.style, size_system: 'US', size: r.send_size, qty: r.shop_qty, price: Math.ceil(r.shop_price * pct / 100 - 1e-9) },
    });
  }
  for (const k of pick) skipped.push({ key: k, why: 'This line is no longer in the compare.' });
  return { items, skipped };
}
