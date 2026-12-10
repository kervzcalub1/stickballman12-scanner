// Inbound Issues → "Find the order email" (docs/context/inbound-issues.md, 2026-12-10).
//
// The owner: on a case, type the order number (and maybe the merchant) and let the connected
// mailboxes find the order — its shoes, its SEVERAL tracking numbers, what each parcel email
// says is in the box — next to what we scanned in. Designed with Codex: the system gathers and
// reads by itself, strong emails are used, weak ones are listed for a person to tick, and
// nothing is called short or wrong here.
// The emails below are made up in the real shapes (no real names or addresses). The mailbox is
// a stand-in: nothing leaves the machine.
import { test, expect } from '@playwright/test';
import pg from 'pg';
import { signToken } from '../api/_lib/util.js';
import { loadEnv } from './helpers/auth.js';

loadEnv();
test.describe.configure({ mode: 'serial' });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (t, v) => pool.query(t, v).then((r) => r.rows);
const stamp = `${Date.now()}`.slice(-7);
const SUPPLIER = `E2E OF Supplier ${stamp}`;
const SKU = `E2E-OF-${stamp}`;
const ORDER = `P75${stamp}00000000001`;            // Foot Locker's online order number
const ALT = `0307${stamp}000000001`;               // the same order's number on the parcel email
const T1 = `3847${stamp}1`; const T2 = `8781${stamp}2`;   // 12-digit FedEx numbers
const MERCHANT = `E2E Merchant ${stamp}`;
const PH_USER = { uid: 990202, username: 'e2e_of_ph', name: 'E2E OF Ruby', role: 'ph_team' };
const WH_USER = { uid: 990201, username: 'e2e_of_wh', name: 'E2E OF Brent', role: 'warehouse' };
const auth = (u) => ({ Authorization: `Bearer ${signToken(u)}` });
const PH = auth(PH_USER); const WH = auth(WH_USER);
let caseId; let batchId;

const confirmation = {
  account: 1, provider: 'yahoo', folder: 'Footlocker', uid: 11, date: '2026-12-02T15:00:00Z',
  subject: 'Thank you for your order, Sam', from: 'Foot Locker <accountservices@em.footlocker.com>',
  text: `Order: ${ORDER}\nPurchase date: December 02, 2026\nWe’re working on your order now\nDelivery\nSHIPPING TO:\nSam Example\n1 Example Rd , Lancaster, PA 17601\nYou’ll get a tracking number as each package ships.\nJRDN M AJ1 RET HI OG FC-BK/RD\nSize 08.0\nQty 2\n$370.00\nJRDN M AJ1 RET HI OG FC-BK/RD\nSize 08.5\nQty 1\n$185.00\nOrder summary\nSUBTOTAL\n(3 items)\n$555.00\nTOTAL\n$555.00\nfootlocker.com`,
};
const fedex = (track, verb, uid, date) => ({
  account: 2, provider: 'gmail', folder: '[Gmail]/All Mail', uid, date,
  subject: `Your shipment ${verb} ${track}`, from: 'FedEx <TrackingUpdates@fedex.com>',
  text: `Your shipment from FOOTLOCKER ${verb}.\nTracking details\nTracking ID\n${track}\nFrom\nShipping Manager\nFOOTLOCKER\nShip date\nFri 12/04/2026 12:00 AM\nNumber of pieces\n1\nTotal shipment weight\n12.14 LB\nService\nFedEx Home Delivery\nReference\n${ORDER}\nTRACK SHIPMENT`,
});
const parcelEmail = (track, rows, uid, date) => ({
  account: 1, provider: 'yahoo', folder: 'Footlocker', uid, date,
  subject: 'Your order is ready to go', from: 'Foot Locker <accountservices@em.footlocker.com>',
  text: `Order: ${ALT}\nPurchase date: December 02, 2026\nSam, your order is packed and ready to go!\nShipping Carrier\nFedex tracking: ${track}\nCHECK FOR UPDATES\nIn this package\nSHIPPING TO:\nSam Example\n1 Example Rd , Lancaster, PA 17601\n${rows.map(([size, qty]) => `JRDN M AJ1 RET HI OG FC-BK/RD\nSize ${size}\nQty ${qty}\n$185.00\n5-6 Business Days`).join('\n')}\nOrder summary\nSUBTOTAL\n$185.00\nfootlocker.com`,
});
// Emails the mailbox search also returns: another shop's email that merely contains the number,
// and one whose text does not carry it as a whole number.
const stranger = { account: 2, provider: 'gmail', folder: '[Gmail]/All Mail', uid: 90, date: '2026-12-03T00:00:00Z', subject: 'Your weekly deals', from: 'Deals <news@othershop.example>', text: `Reference ${ORDER} in your account. Big sale today.` };
const inside = { account: 2, provider: 'gmail', folder: '[Gmail]/All Mail', uid: 91, date: '2026-12-03T00:00:00Z', subject: 'Statement', from: 'Bank <no-reply@bank.example>', text: `Ref 99${ORDER}77 posted.` };
const cancel = { account: 1, provider: 'yahoo', folder: 'Footlocker', uid: 92, date: '2026-12-05T00:00:00Z', subject: 'An item is no longer available', from: 'Foot Locker <accountservices@em.footlocker.com>', text: `Order: ${ORDER}\nPurchase date: December 02, 2026\nWe could not fulfil one item.\nJRDN M AJ1 RET HI OG FC-BK/RD\nSize 08.5\nQty 1\n$185.00` };

const MAIL = {
  [ORDER]: [confirmation, fedex(T1, 'is on the way', 21, '2026-12-04T10:00:00Z'), fedex(T1, 'was delivered', 22, '2026-12-06T10:00:00Z'), fedex(T2, 'is on the way', 23, '2026-12-04T11:00:00Z'), stranger, inside, cancel],
  [T1]: [fedex(T1, 'is on the way', 21, '2026-12-04T10:00:00Z'), fedex(T1, 'was delivered', 22, '2026-12-06T10:00:00Z'), parcelEmail(T1, [['08.0', 1], ['08.0', 1]], 31, '2026-12-03T20:00:00Z')],
  [T2]: [fedex(T2, 'is on the way', 23, '2026-12-04T11:00:00Z'), parcelEmail(T2, [['08.5', 1]], 32, '2026-12-03T21:00:00Z')],
};
const asked = [];
const io = {
  accounts: async () => [{ id: 1, provider: 'yahoo', enabled: true }, { id: 2, provider: 'gmail', enabled: true }],
  search: async (term) => { asked.push(term); return { emails: MAIL[term] || [], errors: [] }; },
  parse: async () => ({ post: false }),
};

test.beforeAll(async () => {
  [{ id: batchId }] = await q(`INSERT INTO batches (batch_code, kind, supplier_name, date_received) VALUES ($1, 'receiving', $2, CURRENT_DATE) RETURNING id`, [`E2EOF${stamp}`, SUPPLIER]);
  // Box 1 was scanned off the FedEx label: a long barcode that ENDS with the tracking number.
  const [{ id: box }] = await q(`INSERT INTO batch_boxes (batch_id, box_number, tracking_number) VALUES ($1, 1, $2) RETURNING id`, [batchId, `1001234567890000000000${T1}`]);
  for (const [i, size] of [[1, '8'], [2, '8']]) {
    await q(`INSERT INTO items (vin, sku, size, name, status, batch_id, box_id) VALUES ($1, $2, $3, 'E2E OF Shoe', 'received', $4, $5)`, [`SBM-OF${stamp}-${i}`, SKU, size, batchId, box]);
  }
  [{ id: caseId }] = await q(`INSERT INTO inbound_issues (scope, type, description, batch_id, supplier, source, reported_by) VALUES ('shipment', 'shortfall', 'E2E order-file case', $1, $2, 'page', 'E2E') RETURNING id`, [batchId, SUPPLIER]);
});
test.afterAll(async () => {
  await q('DELETE FROM inbound_issues WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM items WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batch_boxes WHERE batch_id = $1', [batchId]);
  await q('DELETE FROM batches WHERE id = $1', [batchId]);
  await q('DELETE FROM order_merchants WHERE name LIKE $1', [`E2E Merchant ${stamp}%`]);
  await pool.end();
});

test('each email shape is read by its own reader; a carrier notice never gives items', async () => {
  const { readEmail, carrierOf } = await import('../api/_lib/order-file.js');
  const c = readEmail(confirmation);
  expect(c).toMatchObject({ reader: 'footlocker', kind: 'confirmation', orderIds: [ORDER], tracking: [] });
  expect(c.items).toEqual([{ name: 'JRDN M AJ1 RET HI OG FC-BK/RD', size: '8', qty: 2, price: 370 }, { name: 'JRDN M AJ1 RET HI OG FC-BK/RD', size: '8.5', qty: 1, price: 185 }]);
  const p = readEmail(parcelEmail(T1, [['08.0', 1], ['10.5', 2]], 1, ''));
  expect(p).toMatchObject({ kind: 'shipment', orderIds: [ALT], tracking: [{ number: T1, carrier: 'FedEx' }], status: 'on_the_way' });
  expect(p.items.map((i) => `${i.qty}x${i.size}`)).toEqual(['1x8', '2x10.5']);
  const f = readEmail(fedex(T1, 'was delivered', 1, ''));
  expect(f).toMatchObject({ reader: 'fedex-notice', kind: 'carrier', orderIds: [ORDER], status: 'delivered', items: [], pieces: 1, shipper: 'FOOTLOCKER' });
  // "Package 1 of 1 / SKU / QTY" (Academy).
  const a = readEmail({ subject: 'Your order is on the way', from: 'Academy <orders@academy.example>', text: 'Order #521678421\nOrder placed on Nov 03\nShipping Carrier\nFEDEX\nTracking Number\n446239867033\nStatus: Items have been shipped and are on the way\nPackage 1 of 2 Items (1)\nNike M P 6000 Silver\nSKU: 158941118\nQTY: 1\n$114.99\nView Order Details' });
  expect(a).toMatchObject({ reader: 'package-status', kind: 'shipment', orderIds: ['521678421'], tracking: [{ number: '446239867033', carrier: 'FedEx' }], pkg: { i: 1, n: 2 } });
  expect(a.items[0]).toMatchObject({ name: 'Nike M P 6000 Silver', storeSku: '158941118', qty: 1, price: 114.99 });
  // A Shopify shop's "(Package 2 of 2)": this shipment's shoes, and the rest of the order.
  const s = readEmail({ subject: 'We have processed your order! (Package 2 of 2)', from: 'Shop <hello@shop.example>', text: 'Order #480261\nOrder details:\nOrder number: #480261\nItems in this shipment:\nAdistar XLG 2.0 "Gengar"\n9.5\nQuantity: 1\n$150.00\nOther items in this order:\nDunk Low Retro QS "CBGB"\n13\nQuantity: 1\n$130.00\nSummary\nTotal paid $280.00' });
  expect(s).toMatchObject({ reader: 'shopify-package', kind: 'shipment', orderIds: ['480261'], tracking: [], pkg: { i: 2, n: 2 } });
  expect(s.items).toEqual([{ name: 'Adistar XLG 2.0 "Gengar"', size: '9.5', qty: 1, price: 150 }]);
  expect(s.otherItems).toEqual([{ name: 'Dunk Low Retro QS "CBGB"', size: '13', qty: 1, price: 130 }]);
  // Nike.com's order email.
  const n = readEmail({ subject: 'We just received your order', from: 'Nike <nike@official.nike.com>', text: 'Order #: C01635473778\nThanks for your order!\nNike Zoom Vomero 5\nWomen\'s Shoes\nSize: W 9.5 / M 8\nQty: 8\n$869.84\nOrder Number\nC01635473778' });
  expect(n).toMatchObject({ reader: 'nike-order', kind: 'confirmation', orderIds: ['C01635473778'] });
  expect(n.items[0]).toMatchObject({ size: 'W 9.5 / M 8', qty: 8, price: 869.84 });
  // A subject that says cancelled wins: its items are not order lines.
  expect(readEmail(cancel)).toMatchObject({ kind: 'cancel', items: [] });
  // Unknown shape: nothing is guessed.
  expect(readEmail({ subject: 'Hello', from: 'x@y.example', text: 'Your tracking will come soon. Call 800555121234.' })).toMatchObject({ kind: 'other', tracking: [], items: [] });
  // A number is a tracking number only in a carrier's shape.
  expect([carrierOf('1Z999AA10123456784'), carrierOf(T1), carrierOf('9400111899223197428490'), carrierOf('12345')]).toEqual(['UPS', 'FedEx', 'USPS', null]);
});

test('the search follows the order number to its tracking numbers, once, and builds the file', async () => {
  const { gatherOrderFile } = await import('../api/_lib/issue-order-search.js');
  asked.length = 0;
  const l = await gatherOrderFile(ORDER, 'Foot Locker', { io, by: 'E2E' });
  // The order number, then each tracking number its own emails gave — and nothing else.
  expect(asked).toEqual([ORDER, T1, T2]);
  expect(l).toMatchObject({ state: 'done', found: true, orderNumber: ORDER, merchant: 'Foot Locker' });
  expect(l.coverage.mailboxes).toEqual(['yahoo', 'gmail']);
  // Nine different emails (the carrier notices came back from two searches: counted once).
  expect(l.emails).toHaveLength(9);
  expect(l.emails.every((e) => !('text' in e) && !('html' in e))).toBe(true);   // no email body is kept
  const by = (subj) => l.emails.find((e) => e.subject === subj);
  expect(by('Thank you for your order, Sam')).toMatchObject({ kind: 'confirmation', strong: true });
  // Another shop's email that carries the number: found, listed, NOT used (the merchant was picked).
  expect(by('Your weekly deals')).toMatchObject({ strong: false });
  expect(by('Your weekly deals').why.join(' ')).toContain('does not look like it is from Foot Locker');
  // The number inside a longer number is not the order number.
  expect(by('Statement').strong).toBe(false);
  // The parcel emails carry only the tracking number (and the shop's other order number).
  const parcelMails = l.emails.filter((e) => e.subject === 'Your order is ready to go');
  expect(parcelMails).toHaveLength(2);
  // …and they are USED because every shoe they list is on this order's confirmation.
  expect(parcelMails.every((e) => e.strong && e.via.hop === 'tracking' && e.facts.alt.includes(ALT))).toBe(true);
  expect(parcelMails[0].why.join(' ')).toContain('its shoes fit what this order still has to ship');
  // The FedEx notices carry the order number as their reference: this order's, though FedEx — not Foot Locker — sent them.
  expect(l.emails.filter((e) => e.kind === 'carrier').every((e) => e.strong)).toBe(true);

  const f = l.file;
  expect(f.order).toMatchObject({ pairs: 3, sourceKind: 'confirmation' });
  expect(f.parcels.map((p) => p.tracking).sort()).toEqual([T1, T2].sort());
  const p1 = f.parcels.find((p) => p.tracking === T1); const p2 = f.parcels.find((p) => p.tracking === T2);
  // Contents from the SHOP's email only; status = the furthest any email said.
  expect(p1).toMatchObject({ carrier: 'FedEx', status: 'delivered', said: true, alt: [ALT] });
  expect(p1.items).toEqual([{ name: 'JRDN M AJ1 RET HI OG FC-BK/RD', size: '8', qty: 2, price: 185 }]);
  expect(p2).toMatchObject({ status: 'on_the_way', said: true });
  expect(p2.items).toEqual([{ name: 'JRDN M AJ1 RET HI OG FC-BK/RD', size: '8.5', qty: 1, price: 185 }]);
  expect(f.alternates).toEqual([ALT]);
  expect(f.cancels.map((c) => c.subject)).toEqual(['An item is no longer available']);
  expect(f.counts).toMatchObject({ emails: 9, used: 7, review: 2, ordered: 3, parcels: 2, parcelsWithContents: 2, shippedPairs: 3 });
  // Beside parcel 1: the two pairs scanned in its box (the label barcode ENDS with the number).
  expect(l.received[T1]).toMatchObject({ pairs: 2 });
  expect(l.received[T1].items).toEqual([{ sku: SKU, size: '8', qty: 2 }]);
  expect(l.received[T1].boxes[0].tag).toBe(`E2EOF${stamp} · box 1`);
  expect(l.received[T2]).toBeUndefined();   // not received: said as that, never as "short"
});

test('a parcel email found by a tracking number is used only when it is shown to be this order', async () => {
  const { gatherOrderFile } = await import('../api/_lib/issue-order-search.js');
  // The tracking number of parcel 1 is ALSO on another shop's parcel email (a reused number, or
  // the search matching wide): different order number, different shoes.
  const other = { account: 2, provider: 'gmail', folder: '[Gmail]/All Mail', uid: 77, date: '2026-11-01T00:00:00Z', subject: 'Your order is ready to go', from: 'Champs Sports <accountservices@em.champssports.com>',
    text: `Order: 18150720030000008228\nPurchase date: November 01, 2026\nPat, your order is packed and ready to go!\nFedex tracking: ${T1}\nIn this package\nSHIPPING TO:\nPat Other\n9 Other St , York, PA 17401\nNIKE M DUNK LOW-WH/BK\nSize 11.0\nQty 6\n$690.00\nOrder summary` };
  const mail = { ...MAIL, [T1]: [...MAIL[T1], other] };
  const l = await gatherOrderFile(ORDER, 'Foot Locker', { io: { ...io, search: async (t) => ({ emails: mail[t] || [], errors: [] }) }, by: 'E2E' });
  const ev = l.emails.find((e) => e.facts.alt.includes('18150720030000008228'));
  expect(ev.strong).toBe(false);
  expect(ev.why.join(' ')).toContain('its shoes do not fit this order');
  // Parcel 1 still shows OUR two pairs — not the other order's six.
  expect(l.file.parcels.find((p) => p.tracking === T1).items).toEqual([{ name: 'JRDN M AJ1 RET HI OG FC-BK/RD', size: '8', qty: 2, price: 185 }]);
  // No name or street line of either email was kept anywhere in the file.
  expect(JSON.stringify(l)).not.toMatch(/Sam Example|Pat Other|Example Rd|Other St/);
  // The SAME shoe and size on another order (the buyer bought it twice): name + size match,
  // but the order has only 2 pairs of size 8 and our own parcel already took them.
  const twin = { ...other, uid: 78, date: '2026-12-08T00:00:00Z', text: other.text.replace('NIKE M DUNK LOW-WH/BK\nSize 11.0\nQty 6\n$690.00', 'JRDN M AJ1 RET HI OG FC-BK/RD\nSize 08.0\nQty 2\n$370.00').replace('18150720030000008228', '18150720030000009999') };
  const mail3 = { ...MAIL, [T1]: [...MAIL[T1], twin] };
  const l3 = await gatherOrderFile(ORDER, 'Foot Locker', { io: { ...io, search: async (t) => ({ emails: mail3[t] || [], errors: [] }) }, by: 'E2E' });
  expect(l3.emails.find((e) => e.facts.alt.includes('18150720030000009999')).strong).toBe(false);
  expect(l3.file.parcels.find((p) => p.tracking === T1)).toMatchObject({ conflict: false });
  expect(l3.file.counts.shippedPairs).toBe(3);                       // never 5
  // The same parcel emailed twice is one parcel: still used, its pairs counted once.
  const resend = { ...MAIL[T1][2], uid: 79, date: '2026-12-03T22:00:00Z' };
  const l4 = await gatherOrderFile(ORDER, 'Foot Locker', { io: { ...io, search: async (t) => ({ emails: t === T1 ? [...MAIL[T1], resend] : (MAIL[t] || []), errors: [] }) }, by: 'E2E' });
  expect(l4.emails.filter((e) => e.subject === 'Your order is ready to go').every((e) => e.strong)).toBe(true);
  expect(l4.file.counts.shippedPairs).toBe(3);
  // A carrier notice with NO order number: used when it is from the days of this order, left
  // for a person when it is from another season (the number may have been used again).
  const bare = (uid, date, verb) => ({ account: 2, provider: 'gmail', folder: '[Gmail]/All Mail', uid, date, subject: `Your shipment ${verb} ${T2}`, from: 'FedEx <TrackingUpdates@fedex.com>', text: `Your shipment from FOOTLOCKER ${verb}.\nTracking ID\n${T2}\nTRACK SHIPMENT` });
  const l5 = await gatherOrderFile(ORDER, 'Foot Locker', { io: { ...io, search: async (t) => ({ emails: t === T2 ? [...MAIL[T2], bare(81, '2026-12-07T00:00:00Z', 'is out for delivery today'), bare(82, '2026-06-01T00:00:00Z', 'was delivered')] : (MAIL[t] || []), errors: [] }) }, by: 'E2E' });
  expect(l5.emails.find((e) => e.subject.startsWith('Your shipment is out for delivery today')).strong).toBe(true);
  const old = l5.emails.find((e) => e.subject === `Your shipment was delivered ${T2}`);
  expect(old.strong).toBe(false);
  expect(old.why.join(' ')).toContain('may have been used again');
  expect(l5.file.parcels.find((p) => p.tracking === T2).status).toBe('out_for_delivery');   // not "delivered" from June
  // With no order confirmation to check against, even our own parcel emails wait for a tick.
  const noConf = { ...MAIL, [ORDER]: MAIL[ORDER].filter((e) => e !== confirmation) };
  const l2 = await gatherOrderFile(ORDER, 'Foot Locker', { io: { ...io, search: async (t) => ({ emails: noConf[t] || [], errors: [] }) }, by: 'E2E' });
  expect(l2.emails.filter((e) => e.subject === 'Your order is ready to go').every((e) => !e.strong)).toBe(true);
  expect(l2.file.parcels.every((p) => !p.said)).toBe(true);          // the parcels are known (FedEx), their contents are not claimed
});

test('a missing name line never puts the buyer\'s name or address on the case; in-store boxes are never shown', async () => {
  const { readEmail } = await import('../api/_lib/order-file.js');
  const fl = (block) => readEmail({ subject: 'Thank you for your order, Sam', from: 'Foot Locker <a@em.footlocker.com>', text: `Order: P75123456789\nPurchase date: December 02, 2026\nSHIPPING TO:\n${block}\nOrder summary` });
  expect(fl('Sam Example\n1 Example Rd , Lancaster, PA 17601\nSize 08.0\nQty 1\n$10.00').items).toEqual([{ name: null, size: '8', qty: 1, price: 10 }]);
  expect(fl('Sam Example\nSize 08.0\nQty 1\n$10.00').items[0].name).toBeNull();
  expect(readEmail({ subject: 'x', from: 'a@b.example', text: 'Order: P75123456789\nPurchase date: December 02, 2026\nSize 08.0\nQty 1\n$10.00' }).items[0].name).toBeNull();
  const nike = readEmail({ subject: 'We just received your order', from: 'Nike <n@nike.example>', text: 'Order #: C01635473778\nShipping Address\nSam Example\n12 Main St\nSize: 8\nQty: 1\n$100.00' });
  expect(nike.items[0].name).toBeNull();
  // Shoes whose names look like labels or streets are shoes.
  for (const name of ['Track Runner', 'Total 90', '550 White Green', 'Order of Flight Low', '1 Low 07 White'])
    expect(fl(`Sam Example\n1 Example Rd , Lancaster, PA 17601\n${name}\nSize 10.5\nQty 1\n$170.00`).items[0].name, name).toBe(name);
  // A street, a unit or a phone number with no heading above it and no city on it is not a name either.
  const bare = (line) => readEmail({ subject: 'x', from: 'a@b.example', text: `Order: P75123456789\nPurchase date: December 02, 2026\nNIKE M AIR BAKIN HIGH-RY/BK\nSize 10.5\nQty 1\n$170.00\n${line}\nSize 08.0\nQty 1\n$10.00\nOrder summary` }).items[1].name;
  for (const line of ['12 Main St', '1828 Shumaker Rd unit 2', '4265 Green Park Dr', '9 N Queen Street,', 'Apt 4B', 'Unit 12', '+1 717 555 0100', '(717) 555-0100', 'sam@example.com'])
    expect(bare(line), line).toBeNull();
  // A real shoe line straight under the address block is still read.
  expect(fl('Sam Example\n1 Example Rd , Lancaster, PA 17601\nNIKE M AIR BAKIN HIGH-RY/BK\nSize 10.5\nQty 1\n$170.00').items[0].name).toBe('NIKE M AIR BAKIN HIGH-RY/BK');
  // What we scanned in: supplier / online deliveries only, and "ends with" only for a long label barcode.
  const S = await import('../api/_lib/db.js');
  const T3 = `5555${stamp}3`; const T4 = `6666${stamp}4`;
  const [{ id: store }] = await q(`INSERT INTO batches (batch_code, kind, supplier_name, date_received, tracking_number) VALUES ($1, 'instore', $2, CURRENT_DATE, $3) RETURNING id`, [`E2EOFS${stamp}`, SUPPLIER, T3]);
  const [{ id: near }] = await q(`INSERT INTO batches (batch_code, kind, supplier_name, date_received, tracking_number) VALUES ($1, 'receiving', $2, CURRENT_DATE, $3) RETURNING id`, [`E2EOFN${stamp}`, SUPPLIER, `7788${T4}`]);
  try {
    await q(`INSERT INTO items (vin, sku, size, name, status, batch_id) VALUES ($1, $2, '9', 'E2E OF Shoe', 'received', $3)`, [`SBM-OF${stamp}-S`, SKU, store]);
    expect(await S.receivedByTracking([T3])).toEqual([]);            // an in-store trip never reaches PH
    expect(await S.receivedByTracking([T4])).toEqual([]);            // a 16-digit number that merely ends the same is not this parcel
    const hit = await S.receivedByTracking([T1]);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((r) => r.by_ending === true)).toBe(true);       // the long FedEx label: said as matched by its ending
  } finally {
    await q('DELETE FROM items WHERE batch_id = ANY($1)', [[store, near]]);
    await q('DELETE FROM batches WHERE id = ANY($1)', [[store, near]]);
  }
});

test('a short all-digit number is never trusted by itself; no mailbox and a failed search are SAID', async () => {
  const { gatherOrderFile, CAPS } = await import('../api/_lib/issue-order-search.js');
  const mail = (text, subject = 'Hello') => ({ account: 2, provider: 'gmail', folder: 'INBOX', uid: Math.floor(Math.random() * 1e9), date: '2026-12-01T00:00:00Z', subject, from: 'DTLR <orders@dtlr.example>', text });
  const short = await gatherOrderFile('5878139', null, { io: { ...io, search: async () => ({ emails: [mail('Call us about 5878139 any time.'), mail('Order #5878139\nPackage 1 of 1 Items (1)\nShoe\nSKU: ABC123\nQTY: 1\n$10.00', 'Your order is on the way')], errors: [] }) } });
  const [loose, labelled] = [short.emails.find((e) => e.subject === 'Hello'), short.emails.find((e) => e.subject !== 'Hello')];
  expect(loose.strong).toBe(false);          // the digits are in it, but not as ITS order number
  // A longer all-digit number inside a hyphenated phone number is not the order number either.
  const phone = await gatherOrderFile('1234567890', null, { io: { ...io, search: async () => ({ emails: [mail('Call 555-1234567890-9 now.')], errors: [] }) } });
  expect(phone.emails[0].strong).toBe(false);
  expect(labelled.strong).toBe(true);        // "Order #5878139"
  const none = await gatherOrderFile(ORDER, null, { io: { ...io, accounts: async () => [] } });
  expect(none).toMatchObject({ found: false, state: 'done' });
  expect(none.coverage.errors.join(' ')).toContain('No mailbox is connected');
  const broken = await gatherOrderFile(ORDER, null, { io: { ...io, search: async () => { throw new Error('IMAP down'); } } });
  expect(broken.coverage.errors.join(' ')).toContain('failed');
  // More tracking numbers than the limit: the limit is said, not hidden.
  const many = Array.from({ length: CAPS.trackings + 3 }, (_, i) => `1Z999AA1${String(i).padStart(10, '0')}`);
  const big = await gatherOrderFile('C01600000001', null, { io: { ...io, search: async (t) => ({ emails: t === 'C01600000001' ? many.map((n, i) => ({ ...mail(`Order #C01600000001\nPackage ${i + 1} of 15 Items (1)\nShoe\nSKU: ABC123\nQTY: 1\n$10.00\nTracking Number\n${n}`, 'Your order is on the way'), uid: 500 + i })) : [], errors: [] }) } });
  expect(big.coverage.capped).toContain('trackings');
  expect(big.file.parcels).toHaveLength(CAPS.trackings + 3);   // all shown; only the follow-up searches are limited
});

test('on a case: started in the background, saved with a history line; a tick rebuilds it without a new search', async () => {
  const { startOrderSearch, setEmailUsed, refreshReceived } = await import('../api/_lib/issue-order-search.js');
  asked.length = 0;
  expect(await startOrderSearch(caseId, ORDER, 'Foot Locker', { actor: 'E2E OF Ruby', io, wait: true })).toEqual({ started: true });
  let [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(row.order_lookup).toMatchObject({ state: 'done', orderNumber: ORDER, by: 'E2E OF Ruby' });
  const events = await q(`SELECT detail FROM inbound_issue_events WHERE issue_id = $1 ORDER BY id DESC LIMIT 1`, [caseId]);
  expect(JSON.stringify(events[0])).toContain(`Order emails searched: #${ORDER} (Foot Locker)`);
  // Untick the delivered notice: the parcel's status falls back, with no mailbox search.
  const delivered = row.order_lookup.emails.find((e) => e.subject === `Your shipment was delivered ${T1}`);
  const before = asked.length;
  expect((await setEmailUsed(caseId, delivered.key, false, { actor: 'E2E OF Ruby', io })).ok).toBe(true);
  [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(asked.length).toBe(before);
  expect(row.order_lookup.file.parcels.find((p) => p.tracking === T1).status).toBe('on_the_way');
  expect(row.order_lookup.overrides[delivered.key]).toMatchObject({ on: false, by: 'E2E OF Ruby' });
  // Tick it back: what the system would do by itself keeps no override.
  await setEmailUsed(caseId, delivered.key, true, { actor: 'E2E OF Ruby', io });
  [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(row.order_lookup.overrides[delivered.key]).toBeUndefined();
  expect(row.order_lookup.file.parcels.find((p) => p.tracking === T1).status).toBe('delivered');
  // Include the other shop's email by hand: it is used because a person said so.
  const odd = row.order_lookup.emails.find((e) => e.subject === 'Your weekly deals');
  await setEmailUsed(caseId, odd.key, true, { actor: 'E2E OF Ruby', io });
  [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(row.order_lookup.file.counts).toMatchObject({ used: 8, review: 1 });
  await setEmailUsed(caseId, odd.key, false, { actor: 'E2E OF Ruby', io });
  // Two ticks at the same moment: both land (the second is tried again on the fresh file).
  const bank = row.order_lookup.emails.find((e) => e.subject === 'Statement');
  const both = await Promise.all([setEmailUsed(caseId, odd.key, true, { actor: 'A', io }), setEmailUsed(caseId, bank.key, true, { actor: 'B', io })]);
  expect(both.every((r) => r.ok)).toBe(true);
  [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(Object.keys(row.order_lookup.overrides).sort()).toEqual([odd.key, bank.key].sort());
  await setEmailUsed(caseId, odd.key, false, { actor: 'A', io }); await setEmailUsed(caseId, bank.key, false, { actor: 'B', io });
  // A third pair is scanned into the box later: "Read again" picks it up.
  const [{ id: box }] = await q('SELECT id FROM batch_boxes WHERE batch_id = $1', [batchId]);
  await q(`INSERT INTO items (vin, sku, size, name, status, batch_id, box_id) VALUES ($1, $2, '8.5', 'E2E OF Shoe', 'received', $3, $4)`, [`SBM-OF${stamp}-3`, SKU, batchId, box]);
  expect((await refreshReceived(caseId, { io })).ok).toBe(true);
  [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(row.order_lookup.received[T1].pairs).toBe(3);
  // Two starts at the same moment: exactly one search runs.
  const starts = await Promise.all([startOrderSearch(caseId, ORDER, null, { io, wait: true }), startOrderSearch(caseId, ORDER, null, { io, wait: true })]);
  expect(starts.filter((r) => r.started)).toHaveLength(1);
  expect(starts.find((r) => !r.started)).toEqual({ started: false, why: 'running' });
  // A search marked running is refused a second start…
  await q(`UPDATE inbound_issues SET order_lookup = jsonb_build_object('state', 'running', 'startedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"'), 'orderNumber', $2::text) WHERE id = $1`, [caseId, ORDER]);
  expect(await startOrderSearch(caseId, ORDER, null, { io, wait: true })).toEqual({ started: false, why: 'running' });
  // …and a tick or a re-read on it changes nothing.
  expect(await setEmailUsed(caseId, 'x', true, { io })).toMatchObject({ ok: false, why: 'none' });
  // One whose server died (older than 6 minutes) can be started again. A job that finishes
  // late does not write over the newer search.
  await q(`UPDATE inbound_issues SET order_lookup = jsonb_set(order_lookup, '{startedAt}', to_jsonb(to_char((now() - interval '10 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"'))) WHERE id = $1`, [caseId]);
  expect(await startOrderSearch(caseId, ORDER, 'Foot Locker', { actor: 'E2E OF Ruby', io, wait: true })).toEqual({ started: true });
  const { saveInboundIssueOrderLookupIf } = await import('../api/_lib/db.js');
  expect(await saveInboundIssueOrderLookupIf(caseId, { startedAt: '2026-01-01T00:00:00.000Z', lookup: { state: 'done', orderNumber: 'OLD' } })).toBeNull();
  // A damaged "running" state (a startedAt that is not a time) frees the case instead of locking it or failing.
  const { claimInboundIssueOrderSearch } = await import('../api/_lib/db.js');
  const keep = (await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]))[0].order_lookup;
  await q(`UPDATE inbound_issues SET order_lookup = '{"state":"running","startedAt":"2026-99-99T99:99:99Z-broken","rev":"x"}'::jsonb WHERE id = $1`, [caseId]);
  expect(await claimInboundIssueOrderSearch(caseId, { state: 'running', startedAt: new Date().toISOString() }, 6 * 60_000)).toBe(true);    // not a time we wrote: free, and no error
  await q(`UPDATE inbound_issues SET order_lookup = '{"state":"running","startedAt":"not a time","rev":"x"}'::jsonb WHERE id = $1`, [caseId]);
  expect(await saveInboundIssueOrderLookupIf(caseId, { startedAt: 'not a time', rev: 3, lookup: keep })).toBeNull();                        // a damaged rev refuses, never throws
  expect(await claimInboundIssueOrderSearch(caseId, { state: 'running', startedAt: new Date().toISOString() }, 6 * 60_000)).toBe(true);
  await q(`UPDATE inbound_issues SET order_lookup = '{"state":"running","startedAt":"2999-01-01T00:00:00.000Z"}'::jsonb WHERE id = $1`, [caseId]);
  expect(await claimInboundIssueOrderSearch(caseId, { state: 'running', startedAt: new Date().toISOString() }, 6 * 60_000)).toBe(true);    // a time in the future does not hold the case
  await q(`UPDATE inbound_issues SET order_lookup = '{"state":"running"}'::jsonb WHERE id = $1`, [caseId]);
  expect(await claimInboundIssueOrderSearch(caseId, { state: 'running', startedAt: new Date().toISOString() }, 6 * 60_000)).toBe(true);    // no time at all: free
  await q('UPDATE inbound_issues SET order_lookup = $2::jsonb WHERE id = $1', [caseId, JSON.stringify(keep)]);
  [row] = await q('SELECT order_lookup FROM inbound_issues WHERE id = $1', [caseId]);
  expect(row.order_lookup).toMatchObject({ state: 'done', orderNumber: ORDER, rev: 1 });
  // Left running for the endpoint test below.
  await q(`UPDATE inbound_issues SET order_lookup = jsonb_build_object('state', 'running', 'startedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"'), 'orderNumber', $2::text) WHERE id = $1`, [caseId, ORDER]);
});

test('the endpoints: PH only, a real order number, and a merchant list anyone can add to', async ({ request }) => {
  test.setTimeout(120_000);
  const search = (data, headers = PH) => request.post('/api/inbound-issues/order-search', { headers, data });
  expect((await request.post('/api/inbound-issues/order-search', { data: { id: caseId, orderNumber: ORDER } })).status()).toBe(401);
  expect((await search({ id: caseId, orderNumber: ORDER }, WH)).status()).toBe(403);
  expect((await search({ id: caseId, orderNumber: '12' })).status()).toBe(400);
  expect((await search({ id: caseId, orderNumber: 'has spaces & signs!' })).status()).toBe(400);
  expect((await search({ id: caseId, orderNumber: 'ORDER' })).status()).toBe(400);            // a word, not a number
  expect((await search({ id: caseId, orderNumber: ['12345678'] })).status()).toBe(400);      // text only
  expect((await search({ id: 999999999, orderNumber: ORDER })).status()).toBe(404);
  expect((await search({ id: caseId, orderNumber: ORDER })).status()).toBe(409);        // the "running" one from the test above
  expect((await search({ id: caseId, action: 'use', key: 'x', on: true })).status()).toBe(409);   // no finished search
  // Merchants: the five common ones are there; a new one is saved once, whatever the capitals.
  const list = await (await request.get('/api/inbound-issues/merchants', { headers: WH })).json();
  for (const m of ['Nike', 'Adidas', 'Foot Locker', 'JD Sports', 'Champs Sports']) expect(list.merchants).toContain(m);
  expect((await request.post('/api/inbound-issues/merchants', { headers: WH, data: { name: MERCHANT } })).status()).toBe(403);
  const added = await (await request.post('/api/inbound-issues/merchants', { headers: PH, data: { name: `  ${MERCHANT}  ` } })).json();
  expect(added).toMatchObject({ ok: true, name: MERCHANT });
  expect((await request.post('/api/inbound-issues/merchants', { headers: PH, data: { name: { a: 1 } } })).status()).toBe(400);   // text only
  const again = await (await request.post('/api/inbound-issues/merchants', { headers: PH, data: { name: MERCHANT.toUpperCase() } })).json();
  expect(again.name).toBe(MERCHANT);
  expect(again.merchants.filter((m) => m.toLowerCase() === MERCHANT.toLowerCase())).toHaveLength(1);
});

test('the page: the case shows the order, each parcel with what the shop says and what we scanned in, and the emails', async ({ page }) => {
  test.setTimeout(120_000);
  const { gatherOrderFile } = await import('../api/_lib/issue-order-search.js');
  const lookup = await gatherOrderFile(ORDER, 'Foot Locker', { io, by: 'E2E OF Ruby' });
  await q('UPDATE inbound_issues SET order_lookup = $2::jsonb WHERE id = $1', [caseId, JSON.stringify(lookup)]);
  const t = signToken(PH_USER);
  await page.addInitScript((tok) => {
    sessionStorage.setItem('sb_session_token', tok);
    sessionStorage.setItem('sb_user', JSON.stringify({ username: 'e2e_of_ph', name: 'E2E OF Ruby', role: 'ph_team' }));
  }, t);
  await page.goto(`/ph/inbound-issues?id=${caseId}`);
  const file = page.locator(`#case-${caseId} [data-testid="ii-order"]`);
  await expect(file).toBeVisible();
  await expect(file).toContainText(`Order file — #${ORDER}`);
  await expect(file).toContainText('Searched: yahoo + gmail');
  await expect(file).toContainText('The order — 3 pairs');
  await expect(file).toContainText(`another order number: ${ALT}`);
  await expect(file).toContainText('Read this email');
  const p1 = file.locator(`[data-tracking="${T1}"]`);
  await expect(p1).toContainText('the emails say: delivered');
  await expect(p1).toContainText('Shop says inside: 2 × JRDN M AJ1 RET HI OG FC-BK/RD (size 8)');
  await expect(p1).toContainText(`We scanned in: 3 pairs`);
  await expect(p1).toContainText('matched by the end of the scanned label');
  await expect(file.locator(`[data-tracking="${T2}"]`)).toContainText('nothing under this tracking number yet');
  await expect(file).toContainText('Emails — 7 used, 2 to review');
  // Tick the unused email in: the count moves, with no new search.
  await file.locator('summary').click();
  await file.getByLabel('Use the email “Your weekly deals”').click();
  await expect(file).toContainText('Emails — 8 used, 1 to review');
  await file.screenshot({ path: process.env.OF_SHOT || 'test-results/order-file-card.png' });
  // The dialog: order number prefilled, merchants in the list, a new one can be added.
  await file.getByRole('button', { name: 'Search again…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByPlaceholder('e.g. T03000000E86H9W')).toHaveValue(ORDER);
  await expect(dialog.getByLabel('Merchant', { exact: true })).toHaveValue('Foot Locker');
  await expect(dialog.locator('option', { hasText: 'Champs Sports' })).toHaveCount(1);
  await dialog.getByLabel('Merchant', { exact: true }).selectOption('__add__');
  await dialog.getByLabel('New merchant name').fill(`${MERCHANT} Two`);
  await dialog.getByRole('button', { name: 'Save to the list' }).click();
  await expect(dialog.getByLabel('Merchant', { exact: true })).toHaveValue(`${MERCHANT} Two`);
});
