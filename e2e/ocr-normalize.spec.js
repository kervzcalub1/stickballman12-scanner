// OCR look-alike characters, handled by field (src/lib/ocrNormalize.js) — pure, no server.
//   digits-only fields · positional shapes · shoe sizes · bounded candidates · check digits ·
//   the raw-vs-recorded trail · and the cancellations reader + matcher that call them.
import { test, expect } from '@playwright/test';
import {
  RULES, numericField, coerceToMask, styleCode, shoeSize, candidateKeys, pickUnique, gtinOk, gtinField,
  diffRules, auditEntry, auditLine, digitLookalikes,
} from '../src/lib/ocrNormalize.js';
import { ordersFromText, slipDetails, confusableKeys, matchOurOrder, ocrLines, flagsFor, platformFromText, matchSgSlip } from '../src/lib/cancellations.js';
import { pickTurn } from '../api/_lib/cancelOcr.js';

test('a digits-only field: I l | → 1, O Q D → 0, S → 5, B → 8, Z → 2 — and nothing else', () => {
  expect(numericField('1O6557O37')).toMatchObject({ raw: '1O6557O37', value: '106557037', rules: [RULES.NUMERIC_COERCE], changed: true });
  expect(numericField('Il|').value).toBe('111');
  expect(numericField('OQD').value).toBe('000');
  expect(numericField('SBZ').value).toBe('582');
  expect(numericField('206557037')).toMatchObject({ value: '206557037', rules: [], changed: false });   // a clean read is left alone
  expect(numericField('20 655 7037').value).toBe('206557037');
  // A letter that is no look-alike is NOT a digit: no value, never a partial guess.
  expect(numericField('2O65X7037').value).toBe(null);
  expect(numericField('').value).toBe(null);
  // A price: one point (or a comma for it), look-alikes on either side.
  expect(numericField('1O9,5O', { decimal: true }).value).toBe('109.50');
  expect(numericField('109.5.0', { decimal: true }).value).toBe(null);
  expect(digitLookalikes('PO')).toBe('P0');   // the raw table — callers decide where it applies
});

test('a known shape: a character is coerced only where the position wants the other kind', () => {
  // Nike / Jordan "AA9999-999": letters first, then digits.
  expect(coerceToMask('DH3I62 1OO', 'AA9999-999')).toMatchObject({ value: 'DH3162-100', coerced: 3, rules: [RULES.POS_DIGIT_COERCE] });
  expect(coerceToMask('1O2463-102', 'AA9999-999')).toMatchObject({ value: 'IO2463-102', coerced: 1, rules: [RULES.POS_LETTER_COERCE] });   // the O already is a letter
  // I and O in LETTER positions stay letters — a blanket "O → 0" would have wrecked this code.
  expect(coerceToMask('IO2463-102', 'AA9999-999')).toMatchObject({ value: 'IO2463-102', coerced: 0, rules: [] });
  expect(coerceToMask('DH3162 100', 'AA9999-999')).toMatchObject({ value: 'DH3162-100', rules: [RULES.RESHAPED] });
  // Not this shape at all: wrong length, or a character that is no look-alike of the kind wanted.
  expect(coerceToMask('DH316-100', 'AA9999-999').value).toBe(null);
  expect(coerceToMask('DHX162-100', 'AA9999-999').value).toBe(null);
  expect(coerceToMask('7H3162-100', 'AA9999-999').value).toBe(null);      // 7 is nobody's letter
  // A fixed prefix: eBay 12-34567-89012 is digits, SHEIN's GS is letters.
  expect(coerceToMask('I2-34567-89O12', '99-99999-99999').value).toBe('12-34567-89012');
  expect(coerceToMask('G5ON8F44T00000N', 'AAXXXXXXXXXXXXX').value).toBe('GSON8F44T00000N');
});

test('a style code: put right when it can be ONE shape, never guessed when it can be two', () => {
  expect(styleCode('DH3I62-100')).toMatchObject({ value: 'DH3162-100', rules: [RULES.POS_DIGIT_COERCE] });
  expect(styleCode('151186 003')).toMatchObject({ value: '151186-003' });           // older Nike: all digits
  expect(styleCode('IF6562')).toMatchObject({ value: 'IF6562', rules: [] });        // adidas, no colour part
  expect(styleCode('IO2463-102').value).toBe('IO2463-102');                         // already a shape: untouched
  // "1O2463 102" is IO2463-102 OR 102463-102 — both are real shapes. No value; the catalogue decides.
  const two = styleCode('1O2463 102');
  expect(two.value).toBe(null);
  expect(two.ambiguous).toBe(true);
  expect(two.candidates.sort()).toEqual(['102463-102', 'IO2463-102']);
  expect(styleCode('IR0O088-001').value).toBe(null);                                // ten characters: no shape of ours
  expect(styleCode('').value).toBe(null);
});

test('a shoe size: 1O → 10, 7,5 → 7.5, 95 → 9.5 — and only a size that exists', () => {
  expect(shoeSize('1O')).toMatchObject({ value: '10', rules: [RULES.POS_DIGIT_COERCE] });
  expect(shoeSize('7,5')).toMatchObject({ value: '7.5' });
  expect(shoeSize('95')).toMatchObject({ value: '9.5', rules: [RULES.SIZE_DECIMAL] });
  expect(shoeSize('1O5').value).toBe('10.5');
  expect(shoeSize('US 9.5').value).toBe('9.5');
  expect(shoeSize('13c').value).toBe('13C');
  expect(shoeSize('7Y').value).toBe('7Y');
  expect(shoeSize('l2').value).toBe('12');
  // Out of bounds or not a size: null, never the nearest real one.
  expect(shoeSize('8Y').value).toBe(null);      // youth sizes stop at 7
  expect(shoeSize('14C').value).toBe(null);
  expect(shoeSize('23').value).toBe(null);
  expect(shoeSize('0').value).toBe(null);
  expect(shoeSize('9.3').value).toBe(null);
  expect(shoeSize('9X').value).toBe(null);
  expect(shoeSize('size').value).toBe(null);
});

test('bounded candidates: look-alikes only, nearest first, capped', () => {
  const one = candidateKeys('1O2', { maxSwaps: 1 });
  expect(one.sort()).toEqual(['102', '1OZ', 'IO2', 'LO2'].sort());
  expect(one).not.toContain('1O2');                               // never the read itself
  expect(candidateKeys('37947', { maxSwaps: 2 })).toEqual([]);    // no look-alike in it: nothing to try (never 1 ↔ 7, 3 ↔ 8)
  const two = candidateKeys('1O2', { maxSwaps: 2 });
  expect(two).toEqual(expect.arrayContaining(['IO2', '10Z', 'I02', 'L02']));
  expect(two).not.toContain('L0Z');                               // three characters off is past the bound
  expect(two.slice(0, one.length).sort()).toEqual(one.sort());    // one swap comes before two
  expect(new Set(two).size).toBe(two.length);
  // A long number with two swaps is thousands of strings: the cap holds.
  expect(candidateKeys('1058201582015820158201', { maxSwaps: 2, cap: 50 }).length).toBe(50);
  expect(candidateKeys('', { maxSwaps: 2 })).toEqual([]);
  // The cancellations matcher's "one character off" list is this, at one swap.
  expect(confusableKeys('1O2').sort()).toEqual(one.sort());
});

test('the strict rule: exactly ONE known record is taken — none or several is never a guess', () => {
  expect(pickUnique(['IO2463-102'], RULES.UNIQUE_CATALOGUE_CANDIDATE_MATCH))
    .toMatchObject({ value: 'IO2463-102', rule: RULES.UNIQUE_CATALOGUE_CANDIDATE_MATCH, corrected: true, review: false });
  expect(pickUnique(['A', 'A'], 'R')).toMatchObject({ value: 'A', corrected: true });               // the same record twice is one record
  expect(pickUnique([], 'R')).toMatchObject({ value: null, corrected: false, review: true, hits: [] });
  expect(pickUnique(['IO2463-102', '102463-102'], 'R')).toMatchObject({ value: null, corrected: false, review: true });

  // …and the order matcher follows it. Exact beats near; near only with ONE order that close.
  const known = (...ids) => ids.map((id) => ({ key: id, order_id: id, platform: 'shein', source: 'shein' }));
  expect(matchOurOrder('GSON8F44T00000N', null, known('GSON8F44T00000N'))).toMatchObject({ corrected: false });
  expect(matchOurOrder('GS0N8F44T00000N', null, known('GSON8F44T00000N'))).toMatchObject({ corrected: true, order: { order_id: 'GSON8F44T00000N' } });
  expect(matchOurOrder('GS0N8F44T00000N', null, known('GSON8F44T00000N', 'GS0N8F44TO0000N'))).toBe(null);   // two candidates fit: no guess
  expect(matchOurOrder('GS0N8F44T00000N', null, known('GSXX8F44T00000N'))).toBe(null);                      // nothing fits
  // Digit for digit is never a candidate: 206557037 is not "corrected" onto 206557031.
  expect(matchOurOrder('206557037', null, [{ key: '206557031', order_id: '206557031', platform: 'alias', source: 'presell' }])).toBe(null);
});

test('check digits: a UPC / EAN is accepted only when the mod-10 digit agrees', () => {
  expect(gtinOk('036000291452')).toBe(true);        // UPC-A
  expect(gtinOk('4006381333931')).toBe(true);       // EAN-13
  expect(gtinOk('96385074')).toBe(true);            // EAN-8
  expect(gtinOk('036000291453')).toBe(false);
  expect(gtinOk('03600029145')).toBe(false);        // eleven digits is no barcode
  expect(gtinField('O36OOO29I452')).toMatchObject({ value: '036000291452', rules: [RULES.NUMERIC_COERCE], review: false });
  expect(gtinField('036000291453')).toMatchObject({ value: null, review: true });       // one digit off is another product
  expect(gtinField('03600X291452')).toMatchObject({ value: null, review: true });
});

test('raw vs recorded: the trail says what was read, what was kept, and which rule', () => {
  expect(diffRules('1O6557037', '106557037')).toEqual([RULES.POS_DIGIT_COERCE]);
  expect(diffRules('G5ON8F44', 'GSON8F44')).toEqual([RULES.POS_LETTER_COERCE]);
  expect(diffRules('12345678 - 12345678', '12345678-12345678')).toEqual([]);             // spacing only
  expect(diffRules('95', '9.5')).toEqual([RULES.RESHAPED]);
  expect(diffRules('ABC', 'ABC')).toEqual([]);
  expect(auditEntry('206557037', '206557037')).toBe(null);                               // nothing changed: nothing to audit
  expect(auditEntry(' 2065 57037 ', '206557037')).toBe(null);                            // spacing is not a misread
  expect(auditEntry('GS0N8F44T00000N', 'GSON8F44T00000N', [RULES.UNIQUE_ORDER_CANDIDATE_MATCH]))
    .toEqual({ raw: 'GS0N8F44T00000N', value: 'GSON8F44T00000N', rules: [RULES.UNIQUE_ORDER_CANDIDATE_MATCH] });
  expect(auditLine('Order number', auditEntry('1O6557037', '106557037')))
    .toBe('Order number: read “1O6557037” → recorded “106557037” (a letter where this number has a digit)');
});

test('the cancellations reader keeps the raw characters beside the number it records', () => {
  // An Alias label: the big line read with look-alikes in it (O, l and now D / Z too).
  const [a] = ordersFromText('alias\nORDER #\n2O655703Z\nDD1391 100\nUS 9.5', 'alias');
  expect(a).toMatchObject({ order_number: '206557032', raw: '2O655703Z' });
  // …but only inside a token that is already mostly digits: a word never turns into a number.
  expect(ordersFromText('alias\nORDER #\nSOLDBOOZE', 'alias')).toEqual([]);
  // A clean read carries no raw (nothing to audit), and a number in pieces is not a misread.
  expect(ordersFromText('alias\n206557037', 'alias')[0].raw).toBeUndefined();
  expect(ordersFromText('Order 12345678 - 12345678')[0].raw).toBeUndefined();
  // SHEIN "G5…" for "GS…", Kicks Crew "K5 …" for "KS…": the prefix is letters by position.
  expect(ordersFromText('G5ON8F44T00000N')[0]).toMatchObject({ order_number: 'GSON8F44T00000N', raw: 'G5ON8F44T00000N' });
  expect(ordersFromText('KS ID: K5 2713444')[0]).toMatchObject({ order_number: 'KS2713444', raw: 'K5 2713444' });

  // The shoe: a LABELLED code is put right by position, and says what it read.
  expect(slipDetails('SKU: DH3I62 100\nSIZE: 95')).toMatchObject({ sku: 'DH3162-100', size: '9.5', read: { sku: 'DH3I62-100', size: '95' } });
  expect(slipDetails('SKU: DH3162-100\nSIZE: 9W').read).toBeUndefined();
  // Two shapes fit: the read is kept as it is (the catalogue settles it on the server).
  expect(slipDetails('SKU: 1O2463 102').sku).toBe('1O2463-102');
});

// ── A photo taken sideways or upside down (live 2026-12-04) ──────────────────────────
test('which way is up: the turn with clearly more real words wins; otherwise the photo is left alone', () => {
  const look = (words, confidence) => ({ words, confidence });
  // Measured on real slips: upright 21 words / 57 %, upside down 10 / 32 %, sideways ≤ 1.
  expect(pickTurn({ 0: look(10, 32), 90: look(1, 35), 180: look(21, 57), 270: look(1, 36) })).toBe(180);
  expect(pickTurn({ 0: look(0, 42), 90: look(12, 31), 180: look(1, 36), 270: look(22, 54) })).toBe(270);
  expect(pickTurn({ 0: look(21, 57), 90: look(1, 35), 180: look(10, 32), 270: look(1, 31) })).toBe(0);   // already upright
  expect(pickTurn({ 0: look(5, 60), 90: look(0, 30), 180: look(6, 62), 270: look(0, 30) })).toBe(0);     // not clearly better: no turn
  expect(pickTurn({ 0: look(0, 0), 90: look(2, 90), 180: look(0, 0), 270: look(0, 0) })).toBe(0);        // two words is not a slip
  expect(pickTurn({ 0: null, 90: null, 180: null, 270: null })).toBe(0);
});

test('a slip photographed upside down or sideways is turned upright and read', async () => {
  test.setTimeout(240_000);
  const sharp = (await import('sharp')).default;
  const line = (y, size, text) => `<text x="60" y="${y}" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="bold">${text}</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1300"><rect width="100%" height="100%" fill="#fff"/>
    ${line(140, 46, 'Purchase Order ID:')}${line(220, 46, 'PO-211-06604634606710344')}${line(330, 40, 'Order Date: Dec 3, 2026')}
    ${line(440, 40, 'Shipping Service: UPS Ground')}${line(560, 40, 'Product Details')}${line(660, 40, 'Combination Black Smoke Grey')}
    ${line(820, 70, 'BRAND: NIKE')}${line(940, 70, 'SKU: FZ8605-002')}${line(1060, 70, 'SIZE: 7.5W')}</svg>`;
  const upright = await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
  const { readCancellationLocally } = await import('../api/_lib/cancelOcr.js');
  for (const turn of [180, 90]) {
    const r = await readCancellationLocally(await sharp(upright).rotate(turn).jpeg({ quality: 90 }).toBuffer(), null);
    expect(r.orders.map((o) => [o.order_number, o.platform, o.sku]), `turned ${turn}`).toEqual([['PO-211-06604634606710344', 'temu', 'FZ8605-002']]);
    // Upside down is never read as it is. Sideways sometimes is (tesseract's page mode can follow
    // a quarter-turn by itself) — then nothing was turned; when it isn't, the turn is the right one.
    if (turn === 180) expect(r.turned).toBe(180);
    else expect([undefined, 360 - turn]).toContain(r.turned);
  }
  // Upright as sent: read as before, and nothing says it was turned.
  const asSent = await readCancellationLocally(upright, null);
  expect(asSent.orders[0].order_number).toBe('PO-211-06604634606710344');
  expect(asSent.turned).toBeUndefined();
});

test('a number shaped like ANOTHER platform’s is flagged where the row’s platform has no shape of its own', () => {
  expect(flagsFor({ platform: 'sg', order_number: 'PO-211-06604634606710344' })).toContain('format');     // a Temu number on a Stadium Goods row
  expect(flagsFor({ platform: 'temu', order_number: 'PO-211-06604634606710344' })).toEqual([]);
  expect(flagsFor({ platform: 'sg', order_number: 'FAR02077816' })).toEqual([]);                           // its own slip number: no shape, no flag
  expect(flagsFor({ platform: 'tiktok', order_number: '576461413038785752' })).toEqual([]);
});

test('the page line appears only while the row still holds the value it explains', () => {
  const ocr = { order_number: { raw: 'GS0N8F44T00000N', value: 'GSON8F44T00000N', rules: [RULES.UNIQUE_ORDER_CANDIDATE_MATCH] },
    sku: { raw: 'DH3I62-100', value: 'DH3162-100', rules: [RULES.POS_DIGIT_COERCE] }, size: { raw: '95', value: '9.5', rules: [RULES.SIZE_DECIMAL] } };
  const row = { order_number: 'GSON8F44T00000N', sku: 'DH3162-100', size: 'US 9.5', ocr };
  expect(ocrLines(row)).toEqual([
    'Order number: read “GS0N8F44T00000N” → recorded “GSON8F44T00000N” (look-alike characters off; exactly one of our orders fits)',
    'SKU: read “DH3I62-100” → recorded “DH3162-100” (a letter where this number has a digit)',
    'Size: read “95” → recorded “9.5” (the size’s decimal point put back)',
  ]);
  // A person typed the number over: that line is retired, the others stay.
  expect(ocrLines({ ...row, order_number: 'GSXX8F44T00000N' }).length).toBe(2);
  expect(ocrLines({ order_number: '1', ocr: null })).toEqual([]);
});

// The NEW Alias slip (live 2026-12-10): "ORDER #361781952" top left, the logo on the same
// line, "SNEAKERS SKU" over the code. These are the three reads of the real photo (row #196,
// recorded with no order number and the SKU "X8180-001") and of a second slip (row #212).
const NEW_ALIAS = [
  ['ORD ER', '#361781952', 'dL|ds', 'q m] SHIP WITH UPS', 'UPS', '1ZWY82100311684570', 'DROPC C OFF AT UPS BY', 'December 8',
    'Fallure to drop off by thie date will result In an auto cancellation of your', 'order.', 'SHE SKU', '=', 'X8180 001',
    "rdan 4 Retro OG 'Bred' 2026", 'T IS PACKING SLIP WITH THE CORRECT ITEM', 'BGESTION: BOX'],
  ['$#361781952 daLlas_', 'k 0 40 SHIPWITHUPS', ': = 1ZWY82100311584570', 's AT AT UPS BY', 'Decem ber 8', 'order.', 'xe1eC [I', 'IX8180 001',
    "Alr Jordan 4 Retro OG 'Bred' 2026", 'PON', 'SUGGESTION: BOX Ol'],
  ['UPS', '1ZWYB82100311584570', 'OFF AT UPS BY', 'December 8', 'order.', 'seen [A', '1X8180 001', 'SUGGESTION: BOX', '#361781952 dLias_'],
].map((l) => l.join('\n'));

test('the new Alias slip: the number after "#" is the order, whatever was read around it', () => {
  for (const hint of ['alias', null]) {
    for (const read of NEW_ALIAS) {
      // The third read holds no word that names the platform: without /alias it is not guessed.
      const got = ordersFromText(read, hint).map((o) => o.order_number);
      if (hint || platformFromText(read)) expect(got).toEqual(['361781952']);
    }
  }
  expect(ordersFromText('ORDER #919972422\ndLids_\nSHIP WITH UPS\n1ZWYB2100338137502\nDROP OFF AT UPS BY\nDecember 11\nSNEAKERS SKU\nJi1281\nSIZE\nUSM7.5').map((o) => [o.platform, o.order_number, o.size]))
    .toEqual([[null, '919972422', 'US M 7.5']]);
  // The tracking number and the date are never the order.
  expect(ordersFromText('SHIP WITH UPS\nUPS\n1ZWY82100311584570\nDecember 8', 'alias')).toEqual([]);
});

test('the new Alias slip names its platform by what only it prints', () => {
  expect(platformFromText(NEW_ALIAS[0])).toBe('alias');             // "OFF AT UPS BY" is cut; "auto cancellation of your" is whole
  expect(platformFromText(NEW_ALIAS[1])).toBe('alias');             // the logo, read "daLlas_"
  expect(platformFromText('ORDER #919972422\ndLids_\nDROP OFF AT UPS BY')).toBe('alias');
  expect(platformFromText('SNEAKERS SKU\nJI1281')).toBe('alias');
  expect(platformFromText('STADIUM GOODS\nDROP OFF AT UPS BY')).toBeNull();   // two marketplaces → not guessed
  expect(platformFromText('Dallas, TX 75201')).toBeNull();
});

test('an unlabelled style code: the reads vote, each put right by position first', () => {
  expect(slipDetails(NEW_ALIAS.join('\n----\n')).sku).toBe('IX8180-001');   // X8180 001 · IX8180 001 · 1X8180 001
  expect(slipDetails('SKU\n1X8180 001').sku).toBe('IX8180-001');
  expect(slipDetails('ITEM\nSKU\nFZ1094 002\nSIZE\nUS M 9.5').sku).toBe('FZ1094-002');
});

test('an Alias label: its own SKU line is never a second order', () => {
  // Rows #184, #195, #203 (live 2026-12-10): the label was recorded under its order number AND its SKU.
  const a = 'ITEM\naLlas_\nSALES CHANNEL\nSneakers.com\nORDER #\n793593835\nSKU\n849559 302\nSIZE\nUSM12';
  const b = 'ITEM\nSALES CHANNEL\nGOAT\nORDER #\n889457924\n109884 111\nUS W 8.5';
  const c = 'ITEM aLias_\nSALES CHANNEL\nGOAT\n| ORDER #\n| 757401960\n| 921826 021';
  expect(ordersFromText(a, 'alias').map((o) => o.order_number)).toEqual(['793593835']);
  expect(ordersFromText(b, 'alias').map((o) => o.order_number)).toEqual(['889457924']);
  expect(ordersFromText(c, 'alias').map((o) => o.order_number)).toEqual(['757401960']);
  expect(ordersFromText('ITEM\naLias_\nSKU\n849559 302', 'alias')).toEqual([]);          // under its caption, alone
  // An order number printed large on a line of its own is still read (the old label).
  expect(ordersFromText('ITEM\naLias_\n176889923\nDD1391 100', 'alias').map((o) => o.order_number)).toEqual(['176889923']);
});

// Stadium Goods (live, 14 days to 2026-12-10): 15 of the 20 photos no number was read off. The
// number was in the text, a character or two off — these are the real reads, against an index
// shaped like ours. Slip numbers run in sequence: the neighbours are on file too.
const SG_INDEX = [
  { number: 'AMA00394016', shop: '#36968', lines: [{ style: 'DD9682-103', size: '7.5W' }] },
  { number: 'WAL00007826', shop: '#35570', lines: [{ style: 'FD8315-500', size: '9.5W' }] },
  { number: 'FAR02105263', shop: '#37220', lines: [{ style: 'IZ2563-133', size: '9W' }] },
  { number: 'FAR02105283', shop: '#37231', lines: [{ style: 'DV3853-102', size: '10' }] },      // the number as misread IS a neighbour's order… see below
  { number: 'FAR02105293', shop: '#37240', lines: [{ style: 'HQ2593-604', size: '8' }] },
  { number: 'WAL00011153', shop: '#37109', lines: [{ style: 'DV3853-102', size: '10' }] },
  { number: 'WAL00011133', shop: '#37100', lines: [{ style: 'CT0079-101', size: '11' }] },
  { number: 'FAR02107615', shop: '#37388', lines: [{ style: 'IU1287-001', size: '7Y' }] },
  { number: 'FAR02107000', shop: '#37330', lines: [{ style: 'HV1992-001', size: '11' }] },
];
const without = (n) => SG_INDEX.filter((x) => x.number !== n);

test('a Stadium Goods slip number: as printed, or look-alikes away → the one order of ours that fits', () => {
  expect(matchSgSlip('Ament Number\nFAR02107000\nINDSS_CKRS00004005', SG_INDEX)).toEqual({ number: 'FAR02107000', raw: 'FAR02107000', how: 'exact' });
  expect(matchSgSlip('CR 300003971 FAR021 07000', SG_INDEX)?.number).toBe('FAR02107000');          // a space inside the number
  expect(matchSgSlip('AMAQ0394016\nSKU: DD9682 103', SG_INDEX)).toEqual({ number: 'AMA00394016', raw: 'AMAQ0394016', how: 'alike' });
  expect(matchSgSlip('Fultllment Number\nWALO0007826', SG_INDEX)?.number).toBe('WAL00007826');
  // The fulfilment number is never the slip number, whatever stands in it.
  expect(matchSgSlip('SONDSS_CKRS00003734\nFulfillment Number', SG_INDEX)).toBeNull();
  // Two of our slips on one photo: not chosen between.
  expect(matchSgSlip('FAR02107000\nAMAQ0394016\nFAR02107615', SG_INDEX)).toBeNull();
});

test('a Stadium Goods slip number a digit off: only when the SHOE on the slip is that order’s', () => {
  // Row #152: "FAR02105283" on all three reads, the truth FAR02105263. The slip's "IZ2563 133" reads "122563 133".
  const slip = 'FAR02105283\nSKU: 122563 133\nSIZE: 9W\nBRAND: NIKE';
  expect(matchSgSlip(slip, without('FAR02105283'))).toEqual({ number: 'FAR02105263', raw: 'FAR02105283', how: 'near' });
  // The same read with no shoe on the slip names nobody: 263 and 293 are both one digit away.
  expect(matchSgSlip('FAR02105283', without('FAR02105283'))).toBeNull();
  // A different shoe on the slip: not that order.
  expect(matchSgSlip('FAR02105283\nSKU: DD1391 100', without('FAR02105283'))).toBeNull();
  // The right shoe in another SIZE: not that order.
  expect(matchSgSlip('FAR02105283\nSKU: 122563 133\nSIZE: 11W', without('FAR02105283'))).toBeNull();
  // Row #156: "WALQ0011133" → with Q as 0 it is exactly a NEIGHBOUR's slip. The shoe on the slip
  // is not that neighbour's, so it is not taken; the order that close WITH this shoe is.
  expect(matchSgSlip('WALQ0011133\nSKU: DV3853 102\nSIZE: 10', SG_INDEX)).toEqual({ number: 'WAL00011153', raw: 'WALQ0011133', how: 'near' });
  expect(matchSgSlip('WALQ0011133', SG_INDEX)?.number).toBe('WAL00011133');   // no shoe read: the look-alike is all there is
  // Two orders that close with the same shoe: no guess.
  const twin = [...without('FAR02105283'), { number: 'FAR02105203', shop: '#37001', lines: [{ style: 'IZ2563-133', size: '9W' }] }];
  expect(matchSgSlip(slip, twin)).toBeNull();
  // A character too many (row #209, "FAR021076156"): which one is not known → the shoe decides, or nothing.
  expect(matchSgSlip('FAR021076156', SG_INDEX)).toBeNull();
  expect(matchSgSlip('FAR021076156\nSKU: IU1287 001', SG_INDEX)?.number).toBe('FAR02107615');
});

test('an Alias number of 8 digits under a caption that ends in "#"', () => {
  expect(ordersFromText('ITEM\naLlas_\nDRDFR #\n22190315\nSKU\nHQ4307 003\nSIZE\nUS M 11', 'alias').map((o) => o.order_number)).toEqual(['22190315']);
  expect(ordersFromText('ITEM\naLlas_\n22190315', 'alias')).toEqual([]);     // alone on a line: too little to go on
});
