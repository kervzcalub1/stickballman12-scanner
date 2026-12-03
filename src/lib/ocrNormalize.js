// OCR look-alike characters, handled by FIELD — never as a blanket replace.
//
// tesseract reads I / l / | for 1, O / Q / D for 0, S for 5, B for 8, Z for 2 (and back).
// Which way to put one right depends on what the field IS:
//   • a digits-only field (an Alias order number, a UPC, a quantity)  → `numericField`
//   • a field with a known shape ("AA9999-999", "GS…", "KS9999999")    → `coerceToMask`
//   • a shoe size                                                      → `shoeSize`
// and when a read still matches nothing we know, a BOUNDED set of look-alike variants is
// tried against our own records (`candidateKeys` + `pickUnique`): exactly ONE hit is taken
// and marked auto-corrected; none or several is never a guess.
//
// Every function returns the RAW string beside the value and the rule(s) that changed it, so
// what the reader saw can always be inspected next to what was recorded (`auditEntry`).
// Pure — no DB, no tesseract. The callers are in src/lib/cancellations.js (reading) and
// api/_lib/cancellations.js (matching against our orders and catalogue).

export const RULES = {
  NUMERIC_COERCE: 'NUMERIC_COERCE',                 // a digits-only field: every look-alike → its digit
  POS_DIGIT_COERCE: 'POS_DIGIT_COERCE',             // a letter read where the shape wants a digit
  POS_LETTER_COERCE: 'POS_LETTER_COERCE',           // a digit read where the shape wants a letter
  RESHAPED: 'RESHAPED',                             // spaces / separators put right, no character guessed
  SIZE_DECIMAL: 'SIZE_DECIMAL',                     // "7,5" / "95" → 7.5 / 9.5
  UNIQUE_ORDER_CANDIDATE_MATCH: 'UNIQUE_ORDER_CANDIDATE_MATCH',
  UNIQUE_CATALOGUE_CANDIDATE_MATCH: 'UNIQUE_CATALOGUE_CANDIDATE_MATCH',
  CHECK_DIGIT_CANDIDATE_MATCH: 'CHECK_DIGIT_CANDIDATE_MATCH',
};
export const RULE_WORDS = {
  NUMERIC_COERCE: 'look-alike letters read as digits (a digits-only number)',
  POS_DIGIT_COERCE: 'a letter where this number has a digit',
  POS_LETTER_COERCE: 'a digit where this number has a letter',
  RESHAPED: 'spacing put right',
  SIZE_DECIMAL: 'the size’s decimal point put back',
  UNIQUE_ORDER_CANDIDATE_MATCH: 'look-alike characters off; exactly one of our orders fits',
  UNIQUE_CATALOGUE_CANDIDATE_MATCH: 'look-alike characters off; exactly one shoe in our catalogue fits',
  CHECK_DIGIT_CANDIDATE_MATCH: 'look-alike characters off; exactly one variant passes the check digit',
};

// What a look-alike becomes where a DIGIT is expected, and where a LETTER is expected.
const TO_DIGIT = { I: '1', l: '1', '|': '1', O: '0', o: '0', Q: '0', D: '0', S: '5', B: '8', Z: '2' };
const TO_LETTER = { 1: 'I', 0: 'O', 5: 'S', 8: 'B', 2: 'Z' };
const isDigit = (c) => c >= '0' && c <= '9';
const isLetter = (c) => /[A-Za-z]/.test(c);
const out = (raw, value, rules, extra = {}) => ({ raw: String(raw ?? ''), value, rules: [...new Set(rules)], changed: value != null && value !== String(raw ?? ''), ...extra });

/** One token of look-alikes → digits, as fixing a number inside a line needs it. No validation. */
export const digitLookalikes = (s) => String(s ?? '').replace(/[IlOoQDSBZ|]/g, (c) => TO_DIGIT[c]);

/**
 * A field that can ONLY be digits (order numbers that are digits-only, UPC / EAN, a quantity;
 * `decimal` allows one point: a price). → { raw, value, rules }; value is null when what is
 * left after the look-alikes is still not a number — never a partial guess.
 */
export function numericField(raw, { decimal = false, minLen = 1, maxLen = 40 } = {}) {
  const t = String(raw ?? '').trim().replace(/\s+/g, '');
  const digits = digitLookalikes(t);
  const v = decimal ? digits.replace(/,(?=\d{1,2}$)/, '.') : digits;   // "109,50" is 109.50
  const ok = (decimal ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/).test(v) && v.length >= minLen && v.length <= maxLen;
  return out(raw, ok ? v : null, ok && digits !== t ? [RULES.NUMERIC_COERCE] : []);
}

/**
 * A field with a KNOWN shape. `mask`: 9 = a digit, A = a letter, X = either, anything else is a
 * separator printed as given ("AA9999-999", "99-99999-99999"). Separators and spaces in the
 * read are ignored; an ambiguous character is coerced ONLY where the position strictly wants
 * the other kind. → { raw, value, rules, coerced } — value null when the read can't be this shape.
 */
export function coerceToMask(raw, mask) {
  const chars = [...String(raw ?? '').trim()].filter((c) => /[A-Za-z0-9|]/.test(c));
  const slots = [...mask].filter((m) => m === '9' || m === 'A' || m === 'X');
  if (chars.length !== slots.length) return out(raw, null, [], { coerced: 0 });
  const rules = []; let coerced = 0; let i = 0; let value = '';
  for (const m of mask) {
    if (m !== '9' && m !== 'A' && m !== 'X') { value += m; continue; }
    let c = chars[i++];
    if (m === '9' && !isDigit(c)) {
      if (!TO_DIGIT[c]) return out(raw, null, [], { coerced: 0 });
      c = TO_DIGIT[c]; coerced++; rules.push(RULES.POS_DIGIT_COERCE);
    } else if (m === 'A' && !isLetter(c)) {
      if (!TO_LETTER[c]) return out(raw, null, [], { coerced: 0 });
      c = TO_LETTER[c]; coerced++; rules.push(RULES.POS_LETTER_COERCE);
    }
    value += c.toUpperCase();
  }
  const tidy = String(raw ?? '').trim().toUpperCase();
  if (!coerced && value !== tidy) rules.push(RULES.RESHAPED);
  return out(raw, value, rules, { coerced });
}

// Footwear style codes we see: Nike / Jordan "DD1391-100" and "IO2463-102", older Nike
// "151186-003", adidas "IF6562" / "B75806". A shape is tried only at its own length.
export const STYLE_MASKS = ['AA9999-999', '999999-999', 'AA9999', 'A99999'];
/**
 * A style code by position: letters where the shape has letters, digits where it has digits.
 * A read that already IS one of the shapes is left alone. One that fits exactly ONE shape after
 * coercion is put right; one that could be two ("1O2463 102": IO2463-102 or 102463-102) is NOT
 * guessed — `candidates` lists them for the catalogue to settle (pickUnique).
 */
export function styleCode(raw, masks = STYLE_MASKS) {
  const fits = masks.map((m) => coerceToMask(raw, m)).filter((r) => r.value);
  if (!fits.length) return out(raw, null, [], { candidates: [] });
  const clean = fits.filter((r) => !r.coerced);
  if (clean.length) return out(raw, clean[0].value, clean[0].rules, { candidates: [] });
  const values = [...new Set(fits.map((r) => r.value))];
  if (values.length === 1) return out(raw, values[0], fits[0].rules, { candidates: [] });
  return out(raw, null, [], { candidates: values, ambiguous: true });
}

/** "95" → "9.5", "105" → "10.5" (OCR drops the point; no shoe is a size 95), "7,5" → "7.5". */
export function fixSizeNumber(v) {
  const t = String(v ?? '').replace(',', '.');
  return !t.includes('.') && Number(t) > 22 && t.endsWith('5') ? `${t.slice(0, -1)}.5` : t;
}
const SIZE_SUFFIX = /^(C|Y|W|M|GS|PS|TD)$/;
/**
 * A shoe size as printed → { raw, value, rules }. "1O" → "10", "7,5" → "7.5", "95" → "9.5",
 * "13c" → "13C". Whole or half sizes only, 1 to 22 (a kids' C size up to 13.5, a Y size up to
 * 7); anything else is null — a size is never invented.
 */
export function shoeSize(raw) {
  const t = String(raw ?? '').trim().replace(/^US\s*/i, '').replace(/\s+/g, '');
  const m = /^([0-9IlOo|]{1,3}(?:[.,][5S])?)([A-Za-z]{0,2})$/.exec(t);
  if (!m) return out(raw, null, []);
  const rules = [];
  const digits = digitLookalikes(m[1]);
  if (digits !== m[1]) rules.push(RULES.POS_DIGIT_COERCE);
  const num = fixSizeNumber(digits);
  if (num !== digits) rules.push(RULES.SIZE_DECIMAL);
  const suffix = m[2].toUpperCase();
  if (suffix && !SIZE_SUFFIX.test(suffix)) return out(raw, null, []);
  const n = Number(num);
  const top = suffix === 'C' || suffix === 'TD' || suffix === 'PS' ? 13.5 : suffix === 'Y' || suffix === 'GS' ? 7 : 22;
  if (!/^\d{1,2}(?:\.5)?$/.test(num) || !(n >= 1 && n <= top)) return out(raw, null, []);
  return out(raw, `${num}${suffix}`, rules);
}

// ── Bounded candidates against what we know ──────────────────────────────────────────
// Only a LETTER for a DIGIT or back — never digit for digit (1/7, 3/8): a correct read could
// otherwise be "corrected" onto a neighbouring real order, and the wrong order cancelled.
export const CONFUSABLE = [['0', 'O'], ['1', 'I'], ['1', 'L'], ['5', 'S'], ['8', 'B'], ['2', 'Z'], ['6', 'G']];
const SWAP = new Map();
for (const [a, b] of CONFUSABLE) { SWAP.set(a, [...(SWAP.get(a) || []), b]); SWAP.set(b, [...(SWAP.get(b) || []), a]); }

/**
 * Every key up to `maxSwaps` look-alike characters away from this one (itself not included),
 * nearest first, never more than `cap` — a 20-character number with two swaps is thousands of
 * strings, and a lookup that wide stops being evidence. `key` = letters and digits, upper case.
 */
export function candidateKeys(key, { maxSwaps = 1, cap = 200 } = {}) {
  const k = String(key ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!k) return [];
  const seen = new Set([k]); const list = [];
  let layer = [k];
  for (let depth = 0; depth < maxSwaps && list.length < cap; depth++) {
    const next = [];
    for (const s of layer) {
      for (let i = 0; i < s.length && list.length < cap; i++) {
        // Only a position the READ had: a character already swapped is not swapped back and on.
        if (s[i] !== k[i]) continue;
        for (const c of SWAP.get(s[i]) || []) {
          const v = s.slice(0, i) + c + s.slice(i + 1);
          if (seen.has(v)) continue;
          seen.add(v); list.push(v); next.push(v);
          if (list.length >= cap) break;
        }
      }
    }
    layer = next;
  }
  return list;
}

/**
 * The strict auto-correction rule. `hits` = the candidates that ARE a known record (or pass the
 * check digit). Exactly one → { value, rule, corrected: true }; none or several → { value:
 * null, review: true, hits } — keep the read as it is and send it to a person.
 */
export function pickUnique(hits, rule) {
  const uniq = [...new Set((hits || []).filter(Boolean))];
  return uniq.length === 1 ? { value: uniq[0], rule, corrected: true, review: false, hits: uniq }
    : { value: null, rule: null, corrected: false, review: true, hits: uniq };
}

// ── Check digits (UPC-A, EAN-8, EAN-13, GTIN-14) ─────────────────────────────────────
/** The mod-10 check on a digits-only code of 8, 12, 13 or 14 digits. */
export function gtinOk(v) {
  const d = String(v ?? '');
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(d)) return false;
  let sum = 0;
  for (let i = d.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(d[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(d.at(-1));
}
/**
 * A UPC / EAN read off a label: look-alikes → digits (it can only be digits), then the check
 * digit decides. → { raw, value, rules, review } — value null + review when it doesn't check
 * out: a barcode number one digit off is another product.
 */
export function gtinField(raw) {
  const n = numericField(raw, { minLen: 8, maxLen: 14 });
  if (n.value && gtinOk(n.value)) return { ...n, review: false };
  return { ...out(raw, null, []), review: true };
}

// ── The audit entry ──────────────────────────────────────────────────────────────────
/** Which positional rules turn `raw` into `value` (same length), else RESHAPED. */
export function diffRules(raw, value) {
  const a = String(raw ?? '').toUpperCase().replace(/\s/g, ''); const b = String(value ?? '').toUpperCase().replace(/\s/g, '');
  if (a === b) return [];
  if (a.length !== b.length) return [RULES.RESHAPED];
  const rules = new Set();
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    rules.add(isDigit(b[i]) && !isDigit(a[i]) ? RULES.POS_DIGIT_COERCE : isLetter(b[i]) && !isLetter(a[i]) ? RULES.POS_LETTER_COERCE : RULES.RESHAPED);
  }
  return [...rules];
}
/**
 * One field's trail: { raw, value, rules } when the recorded value is not what was read, else
 * null (nothing to audit). `rules` may be given (a candidate match); otherwise they are worked
 * out from the two strings.
 */
export function auditEntry(raw, value, rules = null) {
  const r = String(raw ?? '').trim(); const v = String(value ?? '').trim();
  if (!r || !v || r.toUpperCase().replace(/\s/g, '') === v.toUpperCase().replace(/\s/g, '')) return null;
  const list = rules && rules.length ? rules : diffRules(r, v);
  return { raw: r.slice(0, 80), value: v.slice(0, 80), rules: [...new Set(list)] };
}
/** "FARO2077816 → FAR02077816 (a letter where this number has a digit)" — one line per field. */
export function auditLine(label, e) {
  if (!e?.raw) return '';
  const why = (e.rules || []).map((r) => RULE_WORDS[r] || r).join('; ');
  return `${label}: read “${e.raw}” → recorded “${e.value}”${why ? ` (${why})` : ''}`;
}
