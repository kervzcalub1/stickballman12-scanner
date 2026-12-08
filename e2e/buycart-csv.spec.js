// A buying request as a CSV (src/lib/buycartCsv.js) — pure, no server.
import { test, expect } from '@playwright/test';
import { buyCartCsv, buyCartCsvName, buyCartsCsv, buyCartsCsvName, readCartsForCsv } from '../src/lib/buycartCsv.js';

const cart = {
  cart_code: 'BC-0042', status: 'funded', buyer_name: 'Joey', retailer: 'Nike, Outlet',
  created_at: '2026-12-09T03:30:00Z', po: { po_code: 'PO-0007' },
  lines: [
    { sku: 'DD1391-100', name: 'Dunk Low "Panda"', size: '9', available_qty: 4, qty: 2, shelf_price: 79.99,
      status: 'approved', decided_by: 'kevin', premium: true, tip_proposed: 5, tip_approved: 5,
      final_cost: 70.5, verdict: 'buy', profit: 21.25, roi: 30.14, best_platform: 'alias', best_payout: 91.75,
      alias_price: 110, stockx_price: 105 },
    { sku: 'DD1391-100', name: 'Dunk Low "Panda"', size: '10', available_qty: null, qty: null, shelf_price: null,
      status: 'pending' },
    { sku: 'FQ8080-001', name: 'Air Max', size: '8', qty: 1, shelf_price: 60, status: 'skipped',
      skipped_by: 'Joey', decided_by: 'kevin' },
    { sku: 'FQ8080-001', name: 'Air Max', size: '11', qty: null, shelf_price: 60, status: 'rejected',
      decided_by: 'kevin', decided_reason: 'Too slow' },
  ],
};

const parse = (csv) => csv.split('\n').map((r) => r.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')));

test('one row per pair line, the request repeated on each, in the EST day', () => {
  const rows = parse(buyCartCsv(cart));
  expect(rows).toHaveLength(5);
  const [head, a] = rows;
  const at = (row, label) => row[head.indexOf(label)];
  expect(at(a, 'Request')).toBe('BC-0042');
  expect(at(a, 'Store')).toBe('Nike, Outlet');          // a comma inside a cell survives
  expect(at(a, 'Shoe')).toBe('Dunk Low "Panda"');       // and so do quotes
  expect(at(a, 'Opened (EST)')).toContain('8');          // 03:30 UTC on the 9th is still Dec 8 in EST
  expect(at(a, 'Opened (EST)')).not.toContain('9,');
  expect(at(a, 'Purchase order')).toBe('PO-0007');
  expect(at(a, 'Shelf total')).toBe('159.98');
  expect(at(a, 'Decision')).toBe('Approved');
  expect(at(a, 'Best platform')).toBe('Alias');
  expect(at(a, 'ROI %')).toBe('30.1');
  expect(at(rows[3], 'Decision')).toBe('Not buying');
  expect(at(rows[3], 'Decided by')).toBe('Joey');
  expect(at(rows[4], 'Decision')).toBe('Declined');
  expect(at(rows[4], 'Reason')).toBe('Too slow');
});

test('blank is not zero: an unset quantity, price or call is an empty cell', () => {
  const rows = parse(buyCartCsv(cart));
  const [head, , pending] = rows;
  for (const label of ['In store', 'Qty', 'Shelf price', 'Shelf total', 'Cost', 'Profit', 'ROI %', 'Tip proposed'])
    expect(pending[head.indexOf(label)], label).toBe('');
});

test("a buyer's file has no buy-call columns at all", () => {
  const head = parse(buyCartCsv(cart, { buyer: true }))[0];
  for (const label of ['Cost', 'Call', 'Profit', 'ROI %', 'Best platform', 'Best payout', 'Alias price', 'StockX price'])
    expect(head).not.toContain(label);
  expect(head).toContain('Shelf price');
});

test('the file is named for the request', () => {
  expect(buyCartCsvName(cart)).toBe('BC-0042.csv');
  expect(buyCartCsvName({ cart_code: 'BC 1/2' })).toBe('BC-1-2.csv');
});

test('several requests in one file: same columns, each request together, an empty one keeps a row', () => {
  const other = { cart_code: 'BC-0043', status: 'draft', buyer_name: 'Eric', retailer: 'Adidas', created_at: '2026-12-08T15:00:00Z', lines: [] };
  const rows = parse(buyCartsCsv([cart, other]));
  const head = rows[0];
  expect(head).toEqual(parse(buyCartCsv(cart))[0]);
  expect(rows).toHaveLength(1 + 4 + 1);
  expect(rows.slice(1, 5).every((r) => r[0] === 'BC-0042')).toBe(true);
  const empty = rows[5];
  expect(empty[head.indexOf('Request')]).toBe('BC-0043');
  expect(empty[head.indexOf('Buyer')]).toBe('Eric');
  for (const label of ['SKU', 'Qty', 'Decision', 'Shelf total']) expect(empty[head.indexOf(label)], label).toBe('');
  expect(parse(buyCartsCsv([cart, other], { buyer: true }))[0]).not.toContain('Profit');
  expect(buyCartsCsvName(2, '2026-12-09')).toBe('buying-requests-2026-12-09-2.csv');
});

test('reading the ticked requests: in the order ticked, a few at a time, all or nothing', async () => {
  let live = 0; let most = 0; const seen = [];
  const get = async (id) => {
    live++; most = Math.max(most, live);
    await new Promise((r) => setTimeout(r, id === 1 ? 30 : 5));   // the first is the slowest
    live--; return { id };
  };
  const out = await readCartsForCsv([1, 2, 3, 4, 5, 6], get, { concurrency: 3, onProgress: (d, t) => seen.push(`${d}/${t}`) });
  expect(out.map((c) => c.id)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(most).toBe(3);
  expect(seen.at(-1)).toBe('6/6');
  await expect(readCartsForCsv([1, 2], async (id) => { if (id === 2) throw new Error('gone'); return { id }; })).rejects.toThrow('gone');
  expect(await readCartsForCsv([], get)).toEqual([]);
});
