// Receipts that print a UPC per item instead of a style code (Nike Factory, 2026-10-27).
// The reader's lines go through: the GS1 check digit, the receiving UPC lookup, and the size
// it names against the size printed — a row that fails any of it keeps its price, loses its
// style code, and says why (api/_lib/receipt-ai.js `resolveReceiptUpcs`). The lookup is
// stubbed here: no test calls StockX, Nike or OpenAI.
import { test, expect } from '@playwright/test';

test('the check digit catches a misread UPC', async () => {
  const { gtinValid } = await import('../src/lib/gtin.js');
  // Read right off the Nike receipt…
  for (const u of ['00196975508242', '00196604935609', '00196154520201', '00199777304012', '196975508242'])
    expect(gtinValid(u)).toBe(true);
  // …and the five the model misread on it (a digit changed, swapped or dropped).
  for (const u of ['00196604335609', '00196755082424', '0019696132729', '00196975503717', '00198968686102'])
    expect(gtinValid(u)).toBe(false);
  expect(gtinValid('12345678')).toBe(false);   // too short to name a shoe
});

test('UPCs become style codes — checked, repaired from the other reading, or left for a person', async () => {
  const mod = await import('../api/_lib/receipt-ai.js');
  const known = {
    '00196154520164': { sku: 'DO9328-004', scannedSize: '10', fb: { name: 'Nike Metcon 8 Photon Dust Anthracite' } },
    '00196969132729': { sku: 'DZ3324-003', scannedSize: '10.5', fb: { name: 'Jordan Tatum 1' } },
    '00196975508242': { sku: 'DV1403-003', scannedSize: '11.5', fb: { name: "Nike Air Max 1 '86 OG Golf" } },
    '00199777304012': { sku: 'IX8478-410', scannedSize: '14', fb: { name: 'Air Jordan 1 Retro Low OG Howard University' } },
  };
  const asked = [];
  const keep = mod.IO.resolveUpc;
  mod.IO.resolveUpc = async (u) => { asked.push(u); return known[u] || null; };
  try {
    const row = (name, upc, size, price, extra = {}) => ({ name, upc, size, qty: 1, totalPrice: price, sku: '', source: 'ocr', ...extra });
    const first = [
      row('NIKE METCON 8', '00196154520164', '10', 53.99),
      row('NIKE METCON 8', '00196154520164', '10', 53.99),          // same UPC twice → looked up once
      row('JORDAN TATUM 1', '0019696132729', '10.5', 47.99),          // dropped digit — the other reading has it
      row('AIR JORDAN 5 RETRO OG', '00198968686102', '10.5', 129),    // misread in both readings
      row("NIKE AIR MAX 1 '86 OG G", '00196975508242', '9', 41.98),   // real UPC, but a different size
      row('NIKE PEGASUS PREMIUM RR', '00196154520171', '10.5', 71.98),// valid, unknown to every source
      row('PEGASUS', '00199777304012', '14', 65.98),                  // the UPC names another shoe
      { sku: 'HQ7978-001', size: '9', qty: 1, totalPrice: 120, source: 'ocr' },  // a printed style code, as before
    ];
    const second = [row('JORDAN TATUM 1', '00196969132729', '10.5', 47.99)];
    const out = await mod.resolveReceiptUpcs(first, second);

    expect(out[0]).toMatchObject({ sku: 'DO9328-004', size: '10' });
    expect(out[0].note).toBeUndefined();
    expect(asked.filter((u) => u === '00196154520164')).toHaveLength(1);
    expect(out[2]).toMatchObject({ sku: 'DZ3324-003', upc: '00196969132729' });
    expect(out[2].note).toMatch(/misread on this line — taken from the other reading/);
    expect(out[3]).toMatchObject({ sku: '', totalPrice: 129 });
    expect(out[3].note).toMatch(/fails its check digit/);
    expect(out[4].sku).toBe('');
    expect(out[4].note).toMatch(/is DV1403-003 size 11\.5, but the receipt says size 9/);
    expect(out[5].sku).toBe('');
    expect(out[5].note).toMatch(/isn't in StockX, Nike or our stock/);
    expect(out[6].sku).toBe('IX8478-410');
    expect(out[6].note).toMatch(/Check it's the same shoe/);
    expect(out[7]).toEqual(first[7]);

    // The receipt's check points at those notes rather than a vague "missing a style code".
    const { checkReceiptRead } = await import('../src/lib/receiptCheck.js');
    const check = checkReceiptRead({ rows: out, subtotal: 547.91, itemsSold: 8 });
    expect(check.problems).toContain("3 lines need their style code typed in — the UPC couldn't be trusted (see the note on each).");
  } finally { mod.IO.resolveUpc = keep; }
});

test('a receipt lying on its side is cropped to the paper and stood upright', async () => {
  const { createRequire } = await import('node:module');
  const sharp = createRequire(import.meta.url)('sharp');
  const { imageForModel } = await import('../api/_lib/receipt-ai.js');
  // A dark counter with a long white strip across it, like the Nike photo.
  const strip = await sharp({ create: { width: 1800, height: 260, channels: 3, background: '#f4f4f4' } }).png().toBuffer();
  const photo = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: '#3a3a3a' } })
    .composite([{ input: strip, left: 300, top: 700 }]).jpeg().toBuffer();
  const { b64 } = await imageForModel(photo);
  const m = await sharp(Buffer.from(b64, 'base64')).metadata();
  expect(m.height).toBeGreaterThan(m.width * 4);   // upright, and the counter cropped away
  // Not a photo at all → the bytes go as they are, nothing throws.
  const junk = await imageForModel(Buffer.from('not really a jpeg'));
  expect(Buffer.from(junk.b64, 'base64').toString()).toBe('not really a jpeg');
});

// The paste FORMAT (src/lib/receiptParse.js, 2026-12-04): one written shape for any receipt,
// so one with no style code on it (Dick's: a name, a UPC, a price) can still be read.
test('the paste format: labelled fields in any order, blanks left blank, and it is read ONLY as the format', async () => {
  const { parseReceipt, isReceiptFormat, RECEIPT_CHATGPT_PROMPT } = await import('../src/lib/receiptParse.js');
  const out = parseReceipt([
    'Here is the receipt:', '```',
    'ITEM | adidas Samba OG Shoes | SKU: | UPC: 196478217290 | SIZE: | QTY: 1 | PRICE: 37.97',
    '- ITEM | Jordan Tatum 4 | UPC: N/A | SKU: hq4614 001 | PRICE: $64.97 | QTY: 2 | SIZE: US 10.5',     // any order, a bullet, a $ sign
    '3. ITEM | Kids Dunk | SKU: - | UPC: 0019 6154-520164 | SIZE: 5Y | QTY: 1 | TOTAL: 55.00',             // only a line total; UPC typed with spaces
    'ITEM | NAME: Sabrina 3 | SKU: none | UPC: | SIZE: unknown | QTY: | PRICE: 59.97',                   // only a name: still a row to finish by hand
    'ITEM | no price at all | SKU: DD1391-100 | UPC: | SIZE: 9 | QTY: 1 | PRICE:',
    'ITEM | | SKU: | UPC: | SIZE: 9 | QTY: 1 | PRICE: 10.00',                                             // nothing names the shoe
    'DD1391-100  10  1   195.00',                                                                         // a till row: NOT read in this mode
    'SUBTOTAL | $282.91', 'Tax: 23.34', 'TOTAL | 306.25', 'ITEMS | 5', 'NOTE | bottom torn', '```',
  ].join('\n'));
  expect(out.format).toBe(true);
  expect(out.rows).toEqual([
    { sku: '', size: null, qty: 1, unitPrice: 37.97, totalPrice: 37.97, name: 'adidas Samba OG Shoes', source: 'paste', upc: '196478217290' },
    { sku: 'HQ4614-001', size: '10.5', qty: 2, unitPrice: 64.97, totalPrice: 129.94, name: 'Jordan Tatum 4', source: 'paste' },
    { sku: '', size: '5Y', qty: 1, unitPrice: 55, totalPrice: 55, name: 'Kids Dunk', source: 'paste', upc: '00196154520164' },
    { sku: '', size: null, qty: 1, unitPrice: 59.97, totalPrice: 59.97, name: 'Sabrina 3', source: 'paste' },
  ]);
  expect(out).toMatchObject({ total: 282.88, subtotal: 282.91, tax: 23.34, statedTotal: 306.25, itemsSold: 5 });
  expect(out.unread).toHaveLength(2);
  // A till's own print is still read the old way, untouched.
  expect(isReceiptFormat('CT4838-004  8   1   195.00\nTotal 195.00')).toBe(false);
  const till = parseReceipt('CT4838-004  8   1   195.00\nDD1391-100  10  1   195.00\nTotal 422.18');
  expect(till.format).toBeUndefined();
  expect(till.rows.map((r) => `${r.sku}:${r.size}:${r.qty}`)).toEqual(['CT4838-004:8:1', 'DD1391-100:10:1']);
  // The prompt asks for exactly the shape the parser reads: its own examples parse, with nothing left out.
  const examples = RECEIPT_CHATGPT_PROMPT.split('\n').filter((l) => /^(ITEM|SUBTOTAL|TAX|TOTAL|ITEMS) \|/.test(l) && !l.includes('<'));
  const fromPrompt = parseReceipt(examples.join('\n'));
  expect(fromPrompt.rows).toHaveLength(3);
  expect(fromPrompt.unread).toEqual([]);
  expect(fromPrompt.rows[0]).toMatchObject({ sku: '', upc: '196478217290', size: null, unitPrice: 37.97 });
  expect(fromPrompt.rows[2]).toMatchObject({ sku: '553558-161', size: '10.5', qty: 2, totalPrice: 169.98 });   // (two examples joined: only the row shapes are looked at here)
  for (const word of ['SKU:', 'UPC:', 'SIZE:', 'QTY:', 'PRICE:', 'Never guess']) expect(RECEIPT_CHATGPT_PROMPT).toContain(word);
});

test('the BC-33 receipt (Dick\'s: name, UPC, price) in the format: 18 lines, every UPC kept, the prices add up', async () => {
  const { parseReceipt } = await import('../src/lib/receiptParse.js');
  const { gtinValid } = await import('../src/lib/gtin.js');
  const L = (name, upc, price) => `ITEM | ${name} | SKU: | UPC: ${upc} | SIZE: | QTY: 1 | PRICE: ${price}`;
  const samba = (upc) => L('adidas Samba OG Shoes', upc, '37.97');
  const text = [L('Nike Kobe 5 Protro x Caitlin Cl', '198958400857', '113.97'), L("Jordan Tatum 4 'Bred' Basket", '198486376822', '64.97'),
    samba('196478217290'), samba('196478217306'), samba('196478217306'), L("Jordan Tatum 4 'Bred' Basket", '198486376853', '64.97'),
    samba('196478217306'), samba('196478217290'), samba('196478217375'), samba('196478217382'), samba('196478217382'), samba('196478217290'),
    samba('196478217306'), samba('196478217375'), samba('196478217375'), samba('196478217375'), samba('196478217290'),
    L("Nike Sabrina 3 'Equity' Basket", '198487734423', '59.97')].join('\n');
  const out = parseReceipt(text);
  expect(out.rows).toHaveLength(18);
  expect(out.unread).toEqual([]);
  expect(out.rows.every((r) => r.upc && gtinValid(r.upc) && r.sku === '' && r.qty === 1)).toBe(true);
  expect(out.total).toBe(835.46);
  expect(out.rows.filter((r) => r.name === 'adidas Samba OG Shoes')).toHaveLength(14);      // never merged into one line of 14
});

test('the paste format is strict where a wrong read is money: amounts, quantities, and a UPC that is not whole', async () => {
  const { parseReceipt, readUpcField } = await import('../src/lib/receiptParse.js');
  const { checkReceiptRead } = await import('../src/lib/receiptCheck.js');
  const I = (rest) => `ITEM | Shoe | SKU: AB1234-100 | UPC: | SIZE: 9 | ${rest}`;
  // Four-digit amounts, with and without the comma, are the same amount (the till reader's pattern read 300.00).
  for (const [sub, tax, tot] of [['1300.00', '78.00', '1378.00'], ['1,300.00', '78', '$1,378.00']]) {
    const out = parseReceipt([I('QTY: 2 | PRICE: 650.00'), `SUBTOTAL | ${sub}`, `TAX | ${tax}`, `TOTAL | ${tot}`].join('\n'));
    expect(out).toMatchObject({ subtotal: 1300, tax: 78, statedTotal: 1378, total: 1300, unread: [] });
    expect(out.rows[0]).toMatchObject({ qty: 2, unitPrice: 650, totalPrice: 1300 });
  }
  expect(parseReceipt([I('QTY: 1 | PRICE: 1,234.50'), 'TOTAL | about 300'].join('\n'))).toMatchObject({ statedTotal: null, unread: ['TOTAL | about 300'] });
  // A quantity is a whole number or the line is left out — never a different number.
  const q = (v) => parseReceipt(I(`QTY: ${v} | PRICE: 25.00`));
  expect(q('').rows[0]).toMatchObject({ qty: 1, totalPrice: 25 });
  expect(q('3').rows[0]).toMatchObject({ qty: 3, totalPrice: 75 });
  expect(q('1.0').rows[0]).toMatchObject({ qty: 1, totalPrice: 25 });
  for (const bad of ['1.5', '-2', '0', 'two', '1 pair']) { expect(q(bad).rows).toEqual([]); expect(q(bad).unread).toHaveLength(1); }
  expect(parseReceipt(I('QTY: 1 | PRICE: 25.00 each')).unread).toHaveLength(1);
  // A UPC: spaces and dashes are how it is typed; anything else, or the wrong length, is NOT a UPC to look up.
  expect(readUpcField('196478217290')).toEqual({ upc: '196478217290' });
  expect(readUpcField('0019 6154-520164')).toEqual({ upc: '00196154520164' });
  expect(readUpcField(' - ')).toEqual({});
  for (const bad of ['1?96478217290', '19647821729O', '19647821729', '196478217290123', '?']) {
    const r = readUpcField(bad); expect(r.upc).toBeUndefined(); expect(r.bad).toMatch(/not looked up/);
  }
  const torn = parseReceipt(['ITEM | adidas Samba OG Shoes | SKU: | UPC: 1?96478217290 | SIZE: | QTY: 1 | PRICE: 37.97', 'NOTE | bottom of the receipt is torn off'].join('\n'));
  expect(torn.rows).toHaveLength(1);
  expect(torn.rows[0]).toMatchObject({ sku: '', totalPrice: 37.97, name: 'adidas Samba OG Shoes' });
  expect(torn.rows[0].upc).toBeUndefined();
  expect(torn.rows[0].note).toMatch(/has a digit that could not be read/);
  expect(torn.notes).toEqual(['bottom of the receipt is torn off']);
  // The cap is counted, not silent.
  const many = parseReceipt(Array.from({ length: 301 }, (_, i) => I(`QTY: 1 | PRICE: ${i + 1}.00`)).join('\n'));
  expect(many.rows).toHaveLength(300); expect(many.skipped).toBe(1);
  expect(parseReceipt(Array.from({ length: 300 }, () => I('QTY: 1 | PRICE: 1.00')).join('\n')).skipped).toBe(0);
  // A figure the receipt did not print is unknown, not zero (the screen passes undefined for it).
  const rows = [{ sku: 'AB1234-100', qty: 2, totalPrice: 100 }];
  expect(checkReceiptRead({ rows, subtotal: 100, tax: undefined, statedTotal: undefined }).problems).toEqual([]);
  expect(checkReceiptRead({ rows, subtotal: 100, tax: 0, statedTotal: 100 }).checked).toContain('the subtotal plus tax matches the total charged');
  expect(checkReceiptRead({ rows, subtotal: 100, tax: 8, statedTotal: undefined }).problems).toEqual([]);
});

test('the prompt: its self-check works for a line of two pairs, and its examples are whole receipts that agree with themselves', async () => {
  const { parseReceipt, RECEIPT_CHATGPT_PROMPT: P } = await import('../src/lib/receiptParse.js');
  const { checkReceiptRead } = await import('../src/lib/receiptCheck.js');
  expect(P).toContain('Add up the QTY of every ITEM line');
  expect(P).toContain("Add up the amount of every ITEM line (QTY x PRICE, or the line's TOTAL where you wrote one)");
  expect(P).toContain('TOTAL may take the place of PRICE');
  expect(P).not.toContain('count your ITEM lines');
  // Each example, read on its own, satisfies the checks the prompt asks ChatGPT to make.
  const blocks = P.split(/\nExample for a receipt[^\n]*\n\n/).slice(1).map((b) => b.split('\n').filter((l) => /^(ITEM|SUBTOTAL|TAX|TOTAL|ITEMS) \|/.test(l)).join('\n'));
  expect(blocks).toHaveLength(2);
  for (const b of blocks) {
    const out = parseReceipt(b);
    const c = checkReceiptRead({ rows: out.rows.map((r) => ({ ...r, sku: r.sku || 'X' })), subtotal: out.subtotal, tax: out.tax, statedTotal: out.statedTotal, itemsSold: out.itemsSold });
    expect(c.problems).toEqual([]);
    expect(c.checked).toHaveLength(3);
  }
  expect(parseReceipt(blocks[1]).rows[0]).toMatchObject({ qty: 2, unitPrice: 84.99, totalPrice: 169.98 });
});

test('the paste format, round 2: one amount per field, a whole item count, a line total kept exact, a style code with no size says so', async () => {
  const { parseReceipt, RECEIPT_CHATGPT_PROMPT: P } = await import('../src/lib/receiptParse.js');
  const I = (rest) => `ITEM | Shoe | SKU: AB1234-100 | UPC: | SIZE: 9 | ${rest}`;
  // Two amounts in one field are not one amount.
  for (const line of [I('QTY: 1 | PRICE: $25 $30.00'), I('QTY: 1 | PRICE: 25 30'), I('QTY: 1 | TOTAL: $25 $30.00')]) {
    const out = parseReceipt(line); expect(out.rows).toEqual([]); expect(out.unread).toHaveLength(1);
  }
  expect(parseReceipt([I('QTY: 1 | PRICE: 25.00'), 'TOTAL | $25 $30.00'].join('\n'))).toMatchObject({ statedTotal: null, unread: ['TOTAL | $25 $30.00'] });
  for (const ok of ['$25.00', '25.00 USD', 'USD 25', '$ 25.00']) expect(parseReceipt(I(`QTY: 1 | PRICE: ${ok}`)).rows[0].totalPrice).toBe(25);
  // The item count is a whole number or it is said to be unreadable.
  expect(parseReceipt([I('QTY: 2 | PRICE: 25.00'), 'ITEMS | 2.0'].join('\n'))).toMatchObject({ itemsSold: 2, unread: [] });
  for (const bad of ['2?', '2 pairs', '1.5', '0']) expect(parseReceipt([I('QTY: 2 | PRICE: 25.00'), `ITEMS | ${bad}`].join('\n'))).toMatchObject({ itemsSold: null, unread: [`ITEMS | ${bad}`] });
  // Three for $100.00 with no price for one: the prompt says to write the line total, and it stays $100.00.
  expect(P).toContain('write TOTAL: <amount for the line> in place of PRICE');
  expect(parseReceipt(I('QTY: 3 | TOTAL: 100.00')).rows[0]).toMatchObject({ qty: 3, totalPrice: 100, unitPrice: 33.33 });
  // A UPC that gave a style code and no size, on a line with no printed size, is not a finished row.
  const { sized } = await import('../api/cart/receipt-upcs.js');
  expect(sized({ sku: 'ID1481', size: null, upc: '196478217290' }).note).toMatch(/gave the style code but not the size/);
  expect(sized({ sku: 'ID1481', size: '10', upc: '196478217290' }).note).toBeUndefined();
  expect(sized({ sku: '', size: null, upc: '196478217290', note: 'not found' }).note).toBe('not found');
  // …and that is said beside another note, not instead of it.
  expect(sized({ sku: 'ID1481', size: null, upc: '196478217290', note: 'UPC 196478217290 is “Gazelle” — the receipt says “Samba”.' }).note)
    .toMatch(/is “Gazelle”.*gave the style code but not the size/);
  // A till's own column heading is not the format: the till reader still reads what is under it.
  const { isReceiptFormat } = await import('../src/lib/receiptParse.js');
  const till = 'Item | Size | Qty | Price\nCT4838-004  8   1   195.00\nDD1391-100  10  1   195.00\nTotal 390.00';
  expect(isReceiptFormat(till)).toBe(false);
  expect(parseReceipt(till)).toMatchObject({ statedTotal: 390 });
  expect(parseReceipt(till).rows.map((r) => r.sku)).toEqual(['CT4838-004', 'DD1391-100']);
  // The first field is the NAME as printed, even when it looks like a label; the labelled SKU after it is the SKU.
  const styled = parseReceipt('ITEM | Style: Samba OG | SKU: | UPC: 196478217290 | SIZE: | QTY: 1 | PRICE: 25.00').rows[0];
  expect(styled).toMatchObject({ name: 'Style: Samba OG', sku: '', upc: '196478217290', totalPrice: 25 });
  expect(parseReceipt('ITEM | Code: Red Retro | SKU: DD1391-100 | UPC: | SIZE: 9 | QTY: 1 | PRICE: 25.00').rows[0]).toMatchObject({ name: 'Code: Red Retro', sku: 'DD1391-100' });
  // Even one of the format's own labels: the first field is never a field.
  const own = parseReceipt('ITEM | SKU: Samba OG | SKU: | UPC: 196478217290 | SIZE: | QTY: 1 | PRICE: 25.00').rows[0];
  expect(own).toMatchObject({ name: 'SKU: Samba OG', sku: '', upc: '196478217290', totalPrice: 25 });
  expect(parseReceipt('ITEM | Price: 80.00 | SKU: | UPC: 196478217290 | SIZE: | QTY: 1 | PRICE: 25.00').rows[0]).toMatchObject({ name: 'Price: 80.00', totalPrice: 25, unitPrice: 25 });
  expect(parseReceipt('ITEM | Size: 12 Runner | SKU: DD1391-100 | UPC: | SIZE: 9 | QTY: 1 | PRICE: 25.00').rows[0]).toMatchObject({ name: 'Size: 12 Runner', size: '9' });
  // "NAME:" is the name saying it is one.
  expect(parseReceipt('ITEM | NAME: Dunk Low | SKU: DD1391-100 | SIZE: 9 | QTY: 1 | PRICE: 25.00').rows[0]).toMatchObject({ name: 'Dunk Low', sku: 'DD1391-100' });
  // An ITEM line with no labelled field, among real ones, is listed as left out.
  expect(parseReceipt([I('QTY: 1 | PRICE: 25.00'), 'ITEM | Shoe | 9 | 1 | 25.00'].join('\n')).unread).toEqual(['ITEM | Shoe | 9 | 1 | 25.00']);
});

// 2026-12-09: a Nike Factory Store receipt found by its order number came back with 30 lines and
// no style code on any ("no style code found for UPC 198729778208"), while scanning the same UPC
// at receiving named the shoe and the size. The email parser asks ONE source; the scan asks the chain.
test('an email receipt’s UPC-only lines get their style code and size from the same lookup a scan uses', async () => {
  const mod = await import('../api/_lib/receipt-ai.js');
  const { fillRowsFromUpcs } = await import('../api/cart/receipt-email.js');
  const keep = mod.IO.resolveUpc;
  const asked = [];
  const known = {
    198729778208: { sku: 'HM6804-114', scannedSize: '10W', fb: { name: "Nike Wmns Vomero 18 'White Midnight Navy'" } },
    198729846525: { sku: 'HM6804-114', scannedSize: '9.5W', fb: { name: "Nike Wmns Vomero 18 'White Midnight Navy'" } },
  };
  mod.IO.resolveUpc = async (u) => { asked.push(u); return known[u] || null; };
  try {
    const line = (upc, extra = {}) => ({ sku: '', size: null, qty: 1, totalPrice: 71.04, unitPrice: 71.04, name: 'W NIKE VOMERO 18', upc, source: 'email',
      note: `W NIKE VOMERO 18 — no style code found for UPC ${upc}. Read it off the box and type it in.`, ...extra });
    const rows = [
      line('198729778208'), line('198729846525'), line('198729778208'),
      line('198729850164'),                                                  // nobody knows this one
      { sku: 'DD1391-100', size: '9', qty: 1, totalPrice: 50, unitPrice: 50, name: 'Dunk', upc: '196478217290', source: 'email' },   // has its code: not looked up
    ];
    const out = await fillRowsFromUpcs(rows);
    expect(out.map((r) => [r.sku, r.size])).toEqual([['HM6804-114', '10W'], ['HM6804-114', '9.5W'], ['HM6804-114', '10W'], ['', null], ['DD1391-100', '9']]);
    expect(out[0].note).toBeUndefined();                                     // the "no style code" note went with the gap
    expect(out[0]).toMatchObject({ qty: 1, totalPrice: 71.04, source: 'email', upc: '198729778208' });
    expect(out[3].note).toMatch(/198729850164/);                             // still says what to do
    expect(out[4]).toEqual(rows[4]);
    expect(asked.sort()).toEqual(['198729778208', '198729846525', '198729850164']);   // each UPC once, a miss included
  } finally { mod.IO.resolveUpc = keep; }
});
