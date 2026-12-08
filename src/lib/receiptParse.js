// Reading a shop receipt into lines, so twenty-four pairs don't get typed in by hand.
//
// This is a different job from `batchParse.js`, which reads a seller's size run. A
// receipt is a till printout: one row per item, with a style code somewhere on it, a
// size, a quantity and — the part that matters here — money. Two prices, in fact, and
// telling them apart is most of the work: `2 @ 84.99` and `169.98` on the same row are
// the same fact stated twice, and reading the second as a unit price doubles the spend.
//
// **Nothing here decides anything.** Every row lands in an editable table before it is
// committed, exactly like batch analysis, because a receipt read wrong is a
// reconciliation that quietly balances against the wrong number. OCR makes that more
// true, not less: a thermal receipt photographed in a car park will mis-read a digit,
// and the review step is what catches it.
//
// Three sources, one parser: pasted text, text pulled out of a PDF with pdfjs (the same
// machinery `manifestImport.js` already uses), and OCR of a photo via tesseract. They
// differ only in how the text arrives; `source` is carried through so a line can say
// where it came from when somebody questions it.
import { orderNumberFromText } from './receiptOrderNumber.js';

const MAX_ROWS = 300;

// A style code, same family as batchParse's but ANCHORED differently: on a receipt the
// code sits inside a longer line of product text, so this matches anywhere.
// Nike/Jordan write `DD1391-100`, adidas `IE7002`, and some tills separate with a space.
const SKU_RE = /\b([A-Z]{1,2}[A-Z0-9]{3,9}-[A-Z0-9]{2,5}|[A-Z]{2}\d{4,6})\b/;
// A bare all-numeric style with a hyphen (`315121-115`) — Nike's older codes.
const NUM_SKU_RE = /\b(\d{6}-\d{3})\b/;
// `Size 9.5`, `SZ 10W`, `US 8`, or a lone `9.5` sitting in its own column.
const SIZE_RE = /\b(?:size|sz|us)\s*[:.]?\s*([0-9]{1,2}(?:\.[05])?\s*[CYWMcywm]?)\b/i;
const BARE_SIZE_RE = /(?:^|\s)([0-9]{1,2}\.[05]|[0-9]{1,2})\s*([CYWcyw])?(?=\s|$)/;
// `2 @ 84.99` / `2 x 84.99` / `QTY 2` — the quantity and, when the till prints it, the
// unit price beside it. This is the row shape worth trusting most: it states both.
const QTY_AT_RE = /\b(\d{1,3})\s*(?:@|x|×)\s*\$?\s*([0-9,]+\.\d{2})\b/i;
const QTY_RE = /\b(?:qty|quantity)\s*[:.]?\s*(\d{1,3})\b/i;
// A COLUMNAR row: `IM4613-400 8        3      405.00` — size, quantity and money in
// their own columns after the style code, with nothing labelling any of them. Anchored
// to the WHOLE remainder of the line on purpose: without that anchor a bare integer
// anywhere would start being read as a quantity, and a quantity read wrong divides a
// total by the wrong number and misstates every unit price on the receipt.
//
// Found on The Athlete's Foot's till, where it read `3 × $135` as one pair at $405.
const COLUMNAR_RE = /^\s*([0-9]{1,2}(?:\.[05])?)\s*([CYWMcywm]?)\s+(\d{1,3})\s+\$?\s*([0-9,]+\.\d{2})\s*$/;
// The two lines a discounting till prints UNDER an item: what came off, and what was
// actually charged. The gross above them is the ticket price, not the spend.
const DISCOUNT_LINE_RE = /^\s*discount\b/i;
const NET_PRICE_RE = /^\s*net\s*price\b/i;
// Every money-looking token on the line. Order matters — a till prints the line total
// last, which is why the LAST one is taken as the total when nothing better is on offer.
const MONEY_RE = /\$?\s*([0-9]{1,3}(?:,[0-9]{3})*\.[0-9]{2})\b/g;
// Rows that are not merchandise. A receipt is mostly this.
const NOISE_RE = /^\s*(?:subtotal|sub-total|total|tax|sales\s*tax|change|cash|visa|mastercard|amex|discover|gift\s*card|balance|tender|auth|approval|ref|trace|merchant|store\s*#|cashier|register|thank|return|policy|survey|www\.|http|member|rewards?|points?|savings?|you\s+saved|discount|coupon|promo|shipping|handling|order\s*#|invoice|date|time|phone|associate)\b/i;

const money = (v) => {
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
};
const normSize = (raw) => String(raw ?? '').trim().replace(/\s+/g, '').replace(',', '.').toUpperCase() || null;
const normSku = (raw) => String(raw ?? '').trim().toUpperCase().replace(/[ \t]+/g, '-');

// A receipt's own stated total, so the reconciliation checks against what the shop
// says rather than against our sum of its rows. When they disagree, that IS the
// finding — a line we misread, or something on the receipt we didn't count.
export function receiptTotalFrom(text) {
  const lines = String(text || '').split(/\r?\n/);
  let grand = null; let plain = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^\s*(?:grand\s+total|total\s+due|amount\s+due|order\s+total)\b/i.test(line)) {
      const m = [...line.matchAll(MONEY_RE)].pop();
      if (m) grand = money(m[1]);
    } else if (/^\s*total\b/i.test(line) && !/subtotal/i.test(line)) {
      const m = [...line.matchAll(MONEY_RE)].pop();
      if (m && plain == null) plain = money(m[1]);
    }
  }
  // A "Grand total" wins over a bare "Total": some tills print both, and the bare one
  // is the pre-tax subtotal under another name.
  return grand ?? plain ?? null;
}

// Money, size and quantity off a line — the numeric half of an item, wherever it sits.
//
// The unit-vs-total rule, which is most of the care in this file:
//  · `2 @ 84.99` states the UNIT price outright — take it, and prefer a total the till
//    actually printed over one we multiply (a three-for-two promo rounds on the
//    receipt, not in our arithmetic).
//  · Otherwise, take the LAST money token as the line total and divide by the quantity.
//    Tills print the extended price last, and dividing a total is safe where
//    multiplying a misread unit price is not.
function readAmounts(line, skuText) {
  // Look for the size AFTER the style code where there is one: a code like
  // `DD1391-100` is full of digits a bare-size pattern would happily eat.
  const rest = skuText && line.includes(skuText) ? line.slice(line.indexOf(skuText) + skuText.length) : line;

  // Columns first, because they state the quantity outright and nothing else on the
  // line does. Read as free text this row gives up its size and its money and silently
  // drops the `3`, which then divides nothing and calls one pair $405.
  const col = rest.match(COLUMNAR_RE);
  if (col) {
    const qty = Math.min(Math.max(Number(col[3]) || 1, 1), 999);
    const totalPrice = money(col[4]);
    return {
      size: normSize(col[1] + (col[2] || '')),
      qty,
      unitPrice: totalPrice != null && qty > 0 ? Math.round((totalPrice / qty) * 100) / 100 : null,
      totalPrice: totalPrice ?? null,
    };
  }
  const sizeM = line.match(SIZE_RE) || rest.match(BARE_SIZE_RE);
  const size = sizeM ? normSize(sizeM[1] + (sizeM[2] || '')) : null;

  const qtyAt = line.match(QTY_AT_RE);
  const qtyM = line.match(QTY_RE);
  const qty = qtyAt ? Number(qtyAt[1]) : (qtyM ? Number(qtyM[1]) : 1);

  const monies = [...line.matchAll(MONEY_RE)].map((m) => money(m[1])).filter((n) => n != null);
  let unitPrice; let totalPrice;
  if (qtyAt) {
    unitPrice = money(qtyAt[2]);
    const printed = monies.filter((n) => n !== unitPrice).pop();
    totalPrice = printed ?? Math.round(unitPrice * qty * 100) / 100;
  } else if (monies.length) {
    totalPrice = monies[monies.length - 1];
    unitPrice = qty > 0 ? Math.round((totalPrice / qty) * 100) / 100 : totalPrice;
  }
  return { size, qty: qty > 0 ? Math.min(qty, 999) : 1, unitPrice: unitPrice ?? null, totalPrice: totalPrice ?? null };
}

// Whatever is left once the code, the sizes and the money are gone. Rough on purpose —
// it is a label for the person checking the table, never something matched on.
function readName(line, skuText) {
  return String(line)
    .replace(skuText || '', ' ')
    .replace(MONEY_RE, ' ')
    .replace(/\b(?:size|sz|us|qty|quantity)\s*[:.]?\s*[0-9.]+\s*[CYWMcywm]?\b/gi, ' ')
    .replace(/\b\d{1,3}\s*(?:@|x|×)\s*\S+/gi, ' ')
    .replace(/[|·•]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim().slice(0, 120) || null;
}

// The style code on a line, with the exact text that matched (needed to slice it back out).
function readSku(line) {
  const m = line.match(SKU_RE) || line.match(NUM_SKU_RE);
  return m ? { sku: normSku(m[1]), text: m[1] } : null;
}

/**
 * One SINGLE-LINE receipt row → an item, or null if it isn't merchandise. Exported for
 * the tests and for the review table's "re-read this row" action; the whole-receipt
 * parser below handles the far more common two-line shape.
 */
export function parseReceiptLine(raw, { source = 'paste' } = {}) {
  const line = String(raw || '').trim();
  if (!line || NOISE_RE.test(line)) return null;
  const found = readSku(line);
  if (!found) return null;
  const amt = readAmounts(line, found.text);
  if (amt.totalPrice == null) return null;
  return { sku: found.sku, ...amt, name: readName(line, found.text), source };
}

// ── The paste FORMAT (2026-12-04) ─────────────────────────────────────────────────────
//
// The parser below reads a till's own print, and it needs a style code on the line. A
// receipt that prints a UPC and a name and nothing else (Dick's Sporting Goods) has none,
// so it read as nothing. Rather than teach it every till, there is ONE written format a
// person (or ChatGPT, given RECEIPT_CHATGPT_PROMPT) turns any receipt into:
//
//   ITEM | <name> | SKU: <style code> | UPC: <digits> | SIZE: <size> | QTY: <n> | PRICE: <paid for one>
//   SUBTOTAL | 918.49
//   TAX | 75.78
//   TOTAL | 994.27
//   ITEMS | 18
//   NOTE | <what could not be read>
//
// Every field after the name is LABELLED, so their order does not matter, and any of SKU /
// UPC / SIZE may be left empty (`SKU:` or `SKU: -`). A line with a UPC and no style code is
// not finished here: the server turns the UPC into the style code and size
// (`api/cart/receipt-upcs.js`, the same checks the photo reader's UPCs go through).
// Text with at least one ITEM line is read ONLY this way — mixing the two readers on one
// paste would count a shoe twice.
const FORMAT_ITEM_RE = /^[\s>*•\-–\d.)]*ITEM\s*\|/i;
const FORMAT_SUM_RE = /^[\s>*•\-–]*(SUBTOTAL|SUB-TOTAL|TAX|SALES\s*TAX|TOTAL|ITEMS)\s*[|:]\s*(.+)$/i;
const blankish = (v) => /^(?:|-+|–|—|n\/?a|none|null|unknown|not\s+(?:shown|printed|on\s+receipt)|blank)$/i.test(String(v ?? '').trim());
const field = (v, n) => (blankish(v) ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, n));

// An amount written in the format: the WHOLE value must be one number. Not MONEY_RE, which
// looks for money inside a line of till text and reads "1300.00" as 300.00 (it only knows
// comma-grouped thousands); here a figure that is not plainly one amount is no figure at all.
const fmtMoney = (v) => {
  // One currency mark at the front or the back is dropped; nothing INSIDE the value is, so two
  // amounts in one field ("$25 $30.00") stay two amounts and are not a figure.
  const t = String(v ?? '').trim().replace(/^(?:usd\s*|\$\s*)/i, '').replace(/\s*usd$/i, '');
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(t)) return undefined;
  const n = Number(t.replace(/,/g, ''));
  return n < 1e7 ? Math.round(n * 100) / 100 : undefined;
};
// A quantity: a whole number ("2", "2.0"). Blank = 1. Anything else is not a quantity, and is
// never turned into one by dropping characters ("1.0" is not 10, "-2" is not 2).
const fmtQty = (v) => {
  if (blankish(v)) return 1;
  const m = String(v).trim().match(/^(\d{1,3})(?:\.0+)?$/);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
};
/**
 * A UPC as written → `{ upc }` (digits), `{}` (none given) or `{ bad: 'why' }`. Spaces and
 * dashes between digits are how people type one. ANYTHING else in it — the `?` the prompt
 * asks for where a digit could not be read, a letter — means the number is incomplete, and
 * an incomplete number must never be looked up: the digits that are left can be a different,
 * valid UPC. Nor is a long one cut down to size.
 */
export function readUpcField(v) {
  if (blankish(v)) return {};
  const raw = String(v).trim();
  const shown = raw.slice(0, 30);
  if (!/^[0-9][0-9\s-]*$/.test(raw)) return { bad: `UPC written as “${shown}” has a digit that could not be read — it was not looked up. Type the style code and size off the box.` };
  const digits = raw.replace(/[^0-9]/g, '');
  if (![12, 13, 14].includes(digits.length)) return { bad: `“${shown}” is ${digits.length} digits — a UPC has 12, 13 or 14, so a digit is missing or extra. It was not looked up. Type the style code and size.` };
  return { upc: digits };
}

/** Is this text written in the paste format? (One ITEM line is enough.) */
// An ITEM line of the format has at least one LABELLED field. A till's own column heading
// ("Item | Size | Qty | Price") has none, and must not switch the reader.
const FORMAT_LABEL_RE = /\|\s*(?:NAME|SKU|STYLE|UPC|CODE|SIZE|QTY|QUANTITY|PRICE|UNIT|EACH|TOTAL|LINE\s*TOTAL)\s*[:=]/i;
const isFormatItem = (l) => FORMAT_ITEM_RE.test(l) && FORMAT_LABEL_RE.test(l);
export const isReceiptFormat = (text) => String(text || '').split(/\r?\n/).some(isFormatItem);

/**
 * The paste format → `{ rows, total, statedTotal, subtotal, tax, itemsSold, skipped, format: true, unread, notes }`.
 * `skipped` = ITEM lines past the 300-row cap; `notes` = the receipt's own NOTE lines.
 * `unread` = ITEM lines that could not be used (no price, or nothing naming the shoe), so
 * the screen can say how many rather than quietly showing fewer rows than were pasted.
 */
export function parseReceiptFormat(text, { source = 'paste' } = {}) {
  const rows = []; const unread = []; const notes = [];
  let skipped = 0; let subtotal = null; let tax = null; let statedTotal = null; let itemsSold = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const sum = !FORMAT_ITEM_RE.test(line) && line.match(FORMAT_SUM_RE);
    if (sum) {
      const what = sum[1].toUpperCase().replace(/[\s-]/g, '');
      if (what === 'ITEMS') {
        // A whole number or it is not a count: "2.0" is 2, never 20; "2?" is not 2.
        const m = String(sum[2]).trim().match(/^(\d{1,4})(?:\.0+)?$/);
        if (m && Number(m[1]) > 0) itemsSold = Number(m[1]); else unread.push(line.slice(0, 160));
        continue;
      }
      const v = fmtMoney(sum[2]);
      if (v == null) { unread.push(line.slice(0, 160)); continue; }      // "TOTAL | about 300" is said, not guessed at
      if (what === 'SUBTOTAL') subtotal = v; else if (what === 'TAX' || what === 'SALESTAX') tax = v; else statedTotal = v;
      continue;
    }
    // What the prompt asks ChatGPT to add when part of the receipt could not be read.
    const remark = line.match(/^[\s>*•\-–]*NOTE\s*[|:]\s*(.+)$/i);
    if (remark) { if (notes.length < 5) notes.push(remark[1].trim().slice(0, 200)); continue; }
    if (!FORMAT_ITEM_RE.test(line)) continue;                 // a heading, a code fence, a remark
    if (!isFormatItem(line)) { unread.push(line.slice(0, 160)); continue; }   // "ITEM | …" with no labelled field
    if (rows.length >= MAX_ROWS) { skipped++; continue; }
    const parts = line.replace(FORMAT_ITEM_RE, '').split('|').map((x) => x.trim());
    const got = {};
    let name = '';
    // The FIRST field is the name as printed — always, whatever it looks like. A shoe printed as
    // "Style: Samba OG", "SKU: Samba OG" or "Price: 80.00" is a NAME; reading it as a field would
    // put a made-up style code or price on the row and skip the labelled field that follows.
    // (Only a leading "NAME:" is dropped, since that is the name saying it is one.)
    const first = parts[0] ?? '';
    name = field(first.replace(/^NAME\s*[:=]\s*/i, ''), 120);
    for (const part of parts.slice(1)) {
      const m = part.match(/^(NAME|SKU|STYLE|UPC|CODE|SIZE|QTY|QUANTITY|PRICE|UNIT|EACH|TOTAL|LINE\s*TOTAL)\s*[:=]\s*(.*)$/i);
      if (!m) continue;
      const k = m[1].toUpperCase().replace(/\s+/g, '');
      const key = { NAME: 'name', SKU: 'sku', STYLE: 'sku', UPC: 'upc', CODE: 'upc', SIZE: 'size', QTY: 'qty', QUANTITY: 'qty',
        PRICE: 'price', UNIT: 'price', EACH: 'price', TOTAL: 'total', LINETOTAL: 'total' }[k];
      if (got[key] === undefined) got[key] = m[2];
    }
    if (got.name !== undefined && field(got.name, 120)) name = field(got.name, 120);
    const sku = field(got.sku, 40) ? normSku(field(got.sku, 40)) : '';
    const code = readUpcField(got.upc);
    const size = field(got.size, 12) ? normSize(field(got.size, 12).replace(/^(?:size|sz|us)\s*/i, '')) : null;
    const qty = fmtQty(got.qty);
    const one = blankish(got.price) ? undefined : fmtMoney(got.price);
    const all = blankish(got.total) ? undefined : fmtMoney(got.total);
    // A price or a quantity that is written but is not a number makes the line unusable: it is
    // listed as left out rather than read as something else.
    const garbled = qty == null || (!blankish(got.price) && one == null) || (!blankish(got.total) && all == null);
    const totalPrice = garbled ? undefined : all ?? (one != null ? Math.round(one * qty * 100) / 100 : undefined);
    const unitPrice = garbled ? undefined : one ?? (all != null ? Math.round((all / qty) * 100) / 100 : undefined);
    if (totalPrice == null || !(name || sku || code.upc || code.bad)) { unread.push(line.slice(0, 160)); continue; }
    rows.push({ sku, size, qty, unitPrice, totalPrice, name: name || null, source,
      ...(code.upc ? { upc: code.upc } : {}), ...(code.bad && !sku ? { note: code.bad } : {}) });
    continue;
  }
  const total = Math.round(rows.reduce((n, r) => n + (Number(r.totalPrice) || 0), 0) * 100) / 100;
  return { rows, total, statedTotal, subtotal, tax, itemsSold, skipped, format: true, unread, notes, orderNumber: orderNumberFromText(text) };
}

/**
 * The prompt that makes ChatGPT (or any assistant that can read a photo) write a receipt
 * in the paste format. Shown on the Receipt section behind "Copy the ChatGPT prompt".
 * It must never ask for a guess: a style code or a size that is not PRINTED stays empty,
 * because the app looks the UPC up itself and a made-up code would be saved as a fact.
 */
export const RECEIPT_CHATGPT_PROMPT = `You are copying a shop receipt into a fixed text format for an inventory app. I will give you a photo (or the text) of the receipt. Copy only what is printed. Never guess, never fill a gap from your own knowledge.

Reply with ONE code block and nothing else: no greeting, no explanation, no notes.

One line for every item line on the receipt, top to bottom, in this exact shape:

ITEM | <name as printed> | SKU: <style code> | UPC: <barcode digits> | SIZE: <size> | QTY: <number> | PRICE: <price paid for one>

Then these lines at the end, each only if the receipt prints it:

SUBTOTAL | <amount>
TAX | <amount>
TOTAL | <amount>
ITEMS | <number of items sold>
ORDER | <order or transaction number>

Rules:
1. Every ITEM line has all five labels (SKU, UPC, SIZE, QTY, PRICE). When the receipt does not print one, leave it empty after the colon, like "SKU:" - do not write N/A, do not invent it, do not look it up. The one exception is in rule 6: TOTAL may take the place of PRICE.
2. SKU is the brand's style code, such as DD1391-100, HQ4614-001 or IE7002. A long number of 12 to 14 digits is a UPC, not a SKU: put it under UPC. A short store item number is neither: leave it out.
3. UPC: digits only, every digit exactly as printed, including leading zeros. If a digit is unreadable, write the digits you can read with ? in place of each one you cannot.
4. SIZE only when the receipt prints a size for that item (9, 10.5, 7Y, 8W). Otherwise leave it empty.
5. Do NOT merge lines. If the same shoe is printed on six lines, write six ITEM lines, QTY: 1 each. Use a QTY above 1 only when the receipt itself prints a quantity on that line (for example "2 @ 37.97").
6. PRICE is what was paid for ONE of that item after its own discount: if the receipt prints an original price and then a lower sale, net or "you paid" price for the item, use the lower one. No $ sign, two decimals.
   If a line is for several of an item and the receipt prints ONLY the amount for the whole line (no price for one), do not divide it yourself: write TOTAL: <amount for the line> in place of PRICE, for example "QTY: 3 | TOTAL: 100.00".
7. Leave out everything that is not a purchased item: coupons and discounts printed on their own line, bags, gift cards, payments, change, loyalty points, survey text.
8. Copy the name exactly as printed, even when it is cut off. Do not complete or correct it. If the name contains a | character, replace it with /.
9. When you finish, check yourself. Add up the QTY of every ITEM line: if the receipt prints an item count, the two must match. Add up the amount of every ITEM line (QTY x PRICE, or the line's TOTAL where you wrote one): it should equal the printed subtotal. If either does not match, read the receipt again before answering.
10. If part of the receipt is missing or unreadable, still write what you can read, and add one last line: NOTE | <what is missing>

Example for a receipt that prints a name, a barcode number and a price, and no style code or size:

ITEM | adidas Samba OG Shoes | SKU: | UPC: 196478217290 | SIZE: | QTY: 1 | PRICE: 37.97
ITEM | Jordan Tatum 4 'Bred' Basket | SKU: | UPC: 198486376822 | SIZE: | QTY: 1 | PRICE: 64.97
SUBTOTAL | 102.94
TAX | 8.49
TOTAL | 111.43
ITEMS | 2

Example for a receipt that prints the style code and the size:

ITEM | AIR JORDAN 1 LOW | SKU: 553558-161 | UPC: | SIZE: 10.5 | QTY: 2 | PRICE: 84.99
SUBTOTAL | 169.98
TAX | 14.01
TOTAL | 183.99
ITEMS | 2`;

/**
 * A whole receipt. Returns `{ rows, total, statedTotal, skipped }`.
 *
 * `statedTotal` is what the receipt SAYS; `total` is what its rows add up to. Both are
 * returned rather than one being chosen, because the gap between them is information —
 * it is the difference between "we read this receipt" and "we read most of it".
 */
export function parseReceipt(text, { source = 'paste' } = {}) {
  // Written in the paste format: read as that, and only as that.
  if (isReceiptFormat(text)) return parseReceiptFormat(text, { source });
  const lines = String(text || '').split(/\r?\n/);
  const rows = [];
  let skipped = 0;
  // A till usually prints an item over TWO lines: the product name and its style code on
  // one, then the size, quantity and money indented underneath. So a style code with no
  // money beside it is not junk to drop — it is a header still waiting for its numbers,
  // and holding it open for the next line is the difference between reading a receipt
  // and reading nothing at all.
  //
  // The header is only ever completed by the line DIRECTLY after it, and never by a
  // noise line. That is what stops an unclosed header swallowing the `GIFT CARD …
  // 200.00` rows at the bottom and inventing a purchase out of a tender line.
  let pending = null;
  const flush = () => { pending = null; };
  // A discounting till prints the TICKET price on the item row and what was actually
  // charged two lines below it, under `Net Price`. Taking the row at face value states
  // a spend the shop never charged — on the receipt that found this, $3,320 against a
  // real $1,395 — and the reconciliation then balances against a number nobody paid.
  //
  // So the last row stays amendable for a few lines. Bounded, because an unbounded
  // reach-back lets a stray "Net Price" at the foot of a receipt rewrite an item from
  // the top of it.
  let lastRow = null;
  let sinceRow = 0;
  const NET_REACH = 3;
  for (const raw of lines) {
    const line = String(raw || '').trim();
    if (lastRow) sinceRow += 1;

    // Checked BEFORE the noise test, and `Discount` is left in the noise list: what came
    // off is not a fact we need, only what was left to pay.
    if (line && NET_PRICE_RE.test(line) && lastRow && sinceRow <= NET_REACH) {
      const net = [...line.matchAll(MONEY_RE)].map((m) => money(m[1])).filter((n) => n != null).pop();
      if (net != null) {
        lastRow.totalPrice = net;
        lastRow.unitPrice = lastRow.qty > 0 ? Math.round((net / lastRow.qty) * 100) / 100 : net;
        lastRow.discounted = true;
        lastRow = null;
      }
      continue;
    }
    // A discount line sits between the item and its net price, so it must not end the
    // reach — but it is still noise in every other sense.
    if (line && DISCOUNT_LINE_RE.test(line)) { flush(); continue; }

    if (!line) { flush(); continue; }
    if (rows.length >= MAX_ROWS) { skipped++; flush(); continue; }
    if (NOISE_RE.test(line)) { flush(); lastRow = null; continue; }

    const found = readSku(line);
    if (found) {
      const amt = readAmounts(line, found.text);
      if (amt.totalPrice != null) {
        // Everything on one line — the simpler shape, and no header needed.
        const row = { sku: found.sku, ...amt, name: readName(line, found.text), source };
        rows.push(row);
        lastRow = row; sinceRow = 0;
        flush();
      } else {
        // A code with no money: hold it for the numbers below.
        pending = { sku: found.sku, name: readName(line, found.text) };
      }
      continue;
    }

    if (pending) {
      const amt = readAmounts(line, null);
      if (amt.totalPrice != null) {
        const row = { sku: pending.sku, ...amt, name: pending.name, source };
        rows.push(row);
        lastRow = row; sinceRow = 0;
        flush();
      }
      // A line between the two that carries no money (a colourway, a promo note) is
      // passed over with the header still open — receipts wrap where they please.
      continue;
    }
  }
  const total = Math.round(rows.reduce((n, r) => n + (Number(r.totalPrice) || 0), 0) * 100) / 100;
  return { rows, total, statedTotal: receiptTotalFrom(text), skipped, orderNumber: orderNumberFromText(text) };
}

/**
 * Compare what was approved against what the receipt says was bought.
 *
 * Three findings, and all three matter to a different person:
 *  · `bought_unapproved` — company money spent on something nobody signed off.
 *  · `approved_not_bought` — approved and not purchased; the funds went elsewhere.
 *  · `qty_differs` — bought more or fewer than approved.
 *
 * Matched on SKU + size, upper-cased and trimmed on both sides, the same way the
 * reconciliation matches a manifest. A size written `7.5W` is a different shoe from
 * `7.5`, so it is never normalised away.
 */
export function compareReceiptToApproved(receiptLines, approvedLines) {
  const key = (r) => `${String(r.sku || '').trim().toUpperCase()}|${String(r.size || '').trim().toUpperCase()}`;
  const approved = new Map();
  for (const l of approvedLines || []) {
    const k = key(l);
    approved.set(k, (approved.get(k) || 0) + (Number(l.qty) || 0));
  }
  const bought = new Map();
  for (const r of receiptLines || []) {
    const k = key(r);
    bought.set(k, (bought.get(k) || 0) + (Number(r.qty) || 0));
  }
  const out = [];
  for (const k of new Set([...approved.keys(), ...bought.keys()])) {
    const [sku, size] = k.split('|');
    const a = approved.get(k) || 0;
    const b = bought.get(k) || 0;
    if (a === b) continue;
    out.push({
      sku, size: size || null, approved: a, bought: b,
      flag: a === 0 ? 'bought_unapproved' : b === 0 ? 'approved_not_bought' : 'qty_differs',
    });
  }
  return out.sort((x, y) => (x.sku || '').localeCompare(y.sku || ''));
}
