// eBay packing slips (src/lib/packingSlip.js, api/ebay/packing-slips.js; docs/context/ebay-packing-slips.md).
// What this pins:
//   · an eBay order → the slip's facts: ship-to, the shoe's SKU + SIZE, the money rows eBay's own slip
//     prints, and a total that is the sum of the rows (both of the owner's sample orders add up);
//   · the 4 x 6 in page: everything bold and ≥ 9 pt, inside the margins, an address never cut, the
//     coupon at the foot with NO "valid until" date, a long order continuing on a second page;
//   · QR codes: whole printer dots per module (≥ 3), and they read back to the link they were made from;
//   · the settings (coupon on/off, code, links, ship-from): defaults, cleaning, the endpoint's guards;
//   · the Orders tab: tick → Download packing slips → a real PDF, named by the EST day (browser in Manila).
// Every buyer, address and order number here is invented.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import pg from 'pg';
import * as Z from '@zxing/library';
import { loadEnv, loginAs } from './helpers/auth.js';
import { signToken } from '../api/_lib/util.js';
import { boldMeasure, HELV_BOLD, dots } from '../src/lib/pickList.js';
import { orderFromApi } from '../src/lib/ebayOrders.js';
import { fetchEbayOrdersByIds } from '../api/_lib/ebay.js';
import {
  SLIP, SLIP_W, SLIP_TOP, SLIP_BOTTOM, DENSITIES, SLIP_DEFAULTS, MAX_SLIPS, slipSettings, couponShown, slipFromApi, slipTitle,
  plainFractions, titleStyle, styleCode, sizeLike, slipGaps, applySlipEdits, slipLineProblems, typedValue, unprintableEdits, layoutSlip, wrapText, qrMatrix, qrPlace, packingSlipPdf, packingSlipFileName, slipDay, slipMoney, slipSettingsProblems, SLIP_LIMITS, printable, printsExactly, slipSettingsSaved, slipPageCounts,
} from '../src/lib/packingSlip.js';

loadEnv();
const measure = boldMeasure(new jsPDF({ unit: 'pt' }));
const $ = (v) => ({ value: String(v), currency: 'USD' });
const addr = (fullName, l1, l2, city, st, zip, phone) => ({ fullName, contactAddress: { addressLine1: l1, addressLine2: l2 || undefined, city, stateOrProvince: st, postalCode: zip, countryCode: 'US' }, primaryPhone: { phoneNumber: phone } });
// An order shaped as GET /sell/fulfillment/v1/order/{id}?fieldGroups=TAX_BREAKDOWN returns it.
// pricingSummary.total is what eBay would send: everything the buyer paid (override with extra.total).
const apiOrder = (id, buyer, to, items, extra = {}) => {
  const sub = items.reduce((n, i) => n + i.price * i.qty, 0);
  const collected = items.reduce((n, i) => n + (i.ship || 0) + (i.taxes || []).reduce((m, t) => m + Number(t.amount.value), 0), 0);
  const total = extra.total ?? (sub + (extra.delivery || 0) - (extra.discount || 0) - (extra.deliveryDiscount || 0) + collected + (extra.fee || 0));
  return {
    orderId: id, creationDate: extra.when || '2026-11-30T18:00:00.000Z', buyer: { username: buyer }, orderFulfillmentStatus: 'NOT_STARTED',
    cancelStatus: { cancelState: extra.cancelled ? 'CANCELED' : 'NONE_REQUESTED' },
    pricingSummary: { priceSubtotal: $(sub.toFixed(2)), deliveryCost: $(extra.delivery || 0), priceDiscount: extra.discount ? $(-extra.discount) : undefined,
      deliveryDiscount: extra.deliveryDiscount ? $(-extra.deliveryDiscount) : undefined, fee: extra.summaryFee ? $(extra.summaryFee) : undefined, total: $(total.toFixed(2)) },
    fulfillmentStartInstructions: to ? [{ shippingStep: { shipTo: to, shipToReferenceId: extra.ref } }] : [],
    lineItems: items.map((i, k) => ({ lineItemId: `${id}-${k}`, legacyItemId: '1', title: i.title, sku: i.sku, quantity: i.qty, lineItemCost: $((i.price * i.qty).toFixed(2)), total: $(0),
      variationAspects: i.size ? [{ name: 'US Shoe Size', value: i.size }] : [], ebayCollectAndRemitTaxes: i.taxes || [], ebayCollectedCharges: i.ship ? { ebayShipping: $(i.ship) } : undefined })),
  };
};
// The two orders on the owner's sample slips, with the people swapped for invented ones.
const SIMPLE = apiOrder('18-11111-22222', 'buyer_one', addr('Pat Example', '12 Sample Rd', '', 'Pomfret Center', 'CT', '06259-2012', '+1 203-555-0101'),
  [{ title: 'Jordan Tatum 4 Bruce Lee (HQ4614-700)', sku: '10000001', size: '8.5', qty: 1, price: 68, ship: 14.95, taxes: [{ taxType: 'STATE_SALES_TAX', amount: $(5.27) }] }]);
const WITH_FEE = apiOrder('04-33333-44444', 'buyer_two', addr('HUB7 C/O Sam 3025 Example', '2970 N Example Blvd Ste 107', '', 'Las Vegas', 'NV', '89115-3430', '+1 702-555-0102'),
  [{ title: "Nike TC 7900 Pale Ivory Gum Light Brown Armory Navy Women's (DD9682-103)", sku: '10000002', size: '8.5W', qty: 1, price: 114, ship: 14.95,
    taxes: [{ taxType: 'STATE_SALES_TAX', amount: $(6.41) }, { taxType: 'ADDITIONAL_FEE', amount: $(0.31) }] }], { ref: 'evtn:abc123x' });
const LONG_TITLE = 'Nike Air Jordan 1 Retro High OG Chicago Lost and Found Varsity Red Black Sail Muslin Reimagined Limited Edition Mens Basketball Sneakers (DZ5485-612)';
const BIG = apiOrder('12-34567-89012', 'a_very_long_buyer_username_1234567890', addr('Maximilian Bartholomew Featherstonehaugh-Montgomery III', '12345 North Westchester Boulevard Apartment 1207 Building C', 'Attn: Receiving Dock 4', 'Rancho Santa Margarita', 'CA', '92688-1234', '+1 949-555-0100 ext 4421'),
  [{ title: LONG_TITLE, sku: '10000003', size: '10.5', qty: 2, price: 189.5, ship: 14.95, taxes: [{ taxType: 'STATE_SALES_TAX', amount: $(31.2) }] },
    { title: "adidas Samba OG Cow Print Aurora Coffee Women's (KI6956)", sku: '10000004', size: '6.5W', qty: 1, price: 72 },
    { title: 'New Balance 9060 Sea Salt (U9060ECA)', sku: '10000005', size: '11', qty: 1, price: 140 }], { discount: 20 });

const texts = (p) => p.ops.filter((o) => o.t === 'text');
const all = (pages) => pages.flatMap(texts).map((o) => o.text);
const kind = (pages, k) => pages.flatMap(texts).filter((o) => o.kind === k);
const bottomOf = (o) => o.y + (-HELV_BOLD.descender / 1000) * o.size;
const topOf = (o) => o.y - (HELV_BOLD.cap / 1000) * o.size;

test.describe('Packing slip — an eBay order becomes a slip (pure)', () => {
  test('the facts: ship-to, SKU + size, eBay’s money rows, and a total that adds up', () => {
    const s = slipFromApi(SIMPLE);
    expect(s).toMatchObject({ order_id: '18-11111-22222', buyer: 'buyer_one', cancelled: false, currency: 'USD', collected: true, has_fees: false, address_ok: true, problems: [], ebay_total_cents: 8822 });
    expect(s.ship_to).toEqual({ name: 'Pat Example', lines: ['12 Sample Rd', 'Pomfret Center, CT, 06259-2012', 'United States'], phone: '+1 203-555-0101' });
    // the style code leaves the title and is printed on its own; the size is the buyer's variation
    expect(s.lines).toEqual([{ title: 'Jordan Tatum 4 Bruce Lee', sku: 'HQ4614-700', sku_unsure: false, size: '8.5', qty: 1, unit_cents: 6800, total_cents: 6800 }]);
    expect(s.rows).toEqual([['Subtotal', 6800], ['eBay shipping (eBay collected)', 1495], ['Sales tax (eBay collected)', 527]]);
    expect(s.total_cents).toBe(8822);                                   // eBay's own slip: $88.22

    const f = slipFromApi(WITH_FEE);
    expect(f.ship_to.lines).toEqual(['2970 N Example Blvd Ste 107', 'Las Vegas, NV, 89115-3430', 'United States', 'evtn:abc123x']);
    expect(f.lines[0]).toMatchObject({ title: "Nike TC 7900 Pale Ivory Gum Light Brown Armory Navy Women's", sku: 'DD9682-103', size: '8.5W' });
    expect(f.rows).toEqual([['Subtotal', 11400], ['eBay shipping (eBay collected)', 1495], ['Sales tax (eBay collected)', 641], ['Retail delivery fees', 31]]);
    expect(f.total_cents).toBe(13567);                                  // eBay's own slip: $135.67
    expect(f.has_fees).toBe(true);
    expect(f.problems).toEqual([]);
  });

  test('every charge once: a shipping discount, a fee eBay lists twice, eBay shipping inside the delivery cost', () => {
    const A = addr('A B', '1 St', '', 'X', 'NY', '10001', '');
    // $800 of shoes, $72 delivery with $51 taken off it → $821, not $872
    const d = slipFromApi(apiOrder('61-00000-00001', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 800 }], { delivery: 72, deliveryDiscount: 51 }));
    expect(d.rows).toEqual([['Subtotal', 80000], ['Shipping', 7200], ['Shipping discount', -5100]]);
    expect(d.total_cents).toBe(82100); expect(d.problems).toEqual([]);
    // one $6 recycling fee, reported on the line AND in the summary → printed (and counted) once
    const f = slipFromApi(apiOrder('61-00000-00002', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 100,
      taxes: [{ taxType: 'STATE_SALES_TAX', amount: $(24.33) }, { taxType: 'ELECTRONIC_RECYCLING_FEE', amount: $(6) }] }], { summaryFee: 6 }));
    expect(f.rows).toEqual([['Subtotal', 10000], ['Sales tax (eBay collected)', 2433], ['Electronic recycling fee', 600]]);
    expect(f.total_cents).toBe(13033); expect(f.problems).toEqual([]);
    // a summary fee bigger than the lines' → only the difference is "Other fees"
    const g = slipFromApi(apiOrder('61-00000-00003', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 100, taxes: [{ taxType: 'ADDITIONAL_FEE', amount: $(0.31) }] }], { summaryFee: 1.31, fee: 1 }));
    expect(g.rows).toEqual([['Subtotal', 10000], ['Retail delivery fees', 31], ['Other fees', 100]]);
    // eBay's shipping charge also sitting in deliveryCost is ONE row, not two
    const e = slipFromApi(apiOrder('61-00000-00004', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 68, ship: 14.95 }], { delivery: 14.95, total: 82.95 }));
    expect(e.rows).toEqual([['Subtotal', 6800], ['eBay shipping (eBay collected)', 1495]]);
    expect(e.total_cents).toBe(8295); expect(e.problems).toEqual([]);
    // the order's whole tax in pricingSummary.tax INCLUDES what eBay collected: one $5.27 row, $88.22
    const t = slipFromApi({ ...SIMPLE, pricingSummary: { ...SIMPLE.pricingSummary, tax: $(5.27) } });
    expect(t.rows).toEqual([['Subtotal', 6800], ['eBay shipping (eBay collected)', 1495], ['Sales tax (eBay collected)', 527]]);
    expect(t.total_cents).toBe(8822); expect(t.problems).toEqual([]);
    // tax the seller collected on top of eBay's is its own row; seller-only tax prints alone
    const both = slipFromApi({ ...SIMPLE, pricingSummary: { ...SIMPLE.pricingSummary, tax: $(7.27), total: $(90.22) } });
    expect(both.rows.slice(2)).toEqual([['Sales tax', 200], ['Sales tax (eBay collected)', 527]]);
    expect(both.total_cents).toBe(9022); expect(both.problems).toEqual([]);
    const own = slipFromApi(apiOrder('61-00000-00005', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 100 }], { total: 108 }));
    expect(slipFromApi({ ...apiOrder('61-00000-00005', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 100 }], { total: 108 }), pricingSummary: { priceSubtotal: $(100), tax: $(8), total: $(108) } }).rows).toEqual([['Subtotal', 10000], ['Sales tax', 800]]);
    expect(own.problems).toEqual(['our rows add up to $100.00, eBay’s order total is $108.00 — check before it goes in the box']);
    // eBay's total may leave out what eBay collected for itself — that still agrees
    for (const total of [88.22, 82.95, 73.27, 68]) expect(slipFromApi({ ...SIMPLE, pricingSummary: { ...SIMPLE.pricingSummary, total: $(total) } }).problems, String(total)).toEqual([]);
    // …but any other difference is said out loud, per order
    const off = slipFromApi({ ...SIMPLE, pricingSummary: { ...SIMPLE.pricingSummary, total: $(79.5) } });
    expect(off.problems).toEqual(['our rows add up to $88.22, eBay’s order total is $79.50 — check before it goes in the box']);
    expect(off.address_ok).toBe(true);
    // to the cent: one cent either way is a difference too
    const bareShoe = apiOrder('61-00000-00006', 'b', A, [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 68 }]);
    expect(slipFromApi(bareShoe).problems).toEqual([]);
    for (const t of [68.01, 67.99]) expect(slipFromApi({ ...bareShoe, pricingSummary: { ...bareShoe.pricingSummary, total: $(t) } }).problems, String(t)).toHaveLength(1);
  });

  test('an address the label font can’t print, or one eBay sent only part of, is flagged — on the slip too', () => {
    const one = [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 50 }];
    const jp = slipFromApi(apiOrder('62-00000-00001', 'b', { fullName: '山田太郎', contactAddress: { addressLine1: '神南一丁目', city: '東京都', postalCode: '150-0041', countryCode: 'JP' } }, one));
    expect(jp.address_ok).toBe(false);
    expect(jp.problems).toEqual(['the address has characters the label font can’t print — check it on eBay']);
    expect(all(layoutSlip(jp, null, { widthOf: measure })).join(' ')).toContain('CHECK ADDRESS ON EBAY');
    // accents fold to plain letters and are fine
    const fr = slipFromApi(apiOrder('62-00000-00002', 'b', addr('José Núñez-Ångström', '5 Rue de l’Église', '', 'Montréal', 'QC', 'H2X 1Y4', ''), one));
    expect(fr.problems).toEqual([]);
    const t = all(layoutSlip(fr, null, { widthOf: measure }));
    expect(t).toContain('Jose Nunez-Angstrom'); expect(t).toContain("5 Rue de l'Eglise"); expect(t.join(' ')).not.toContain('CHECK ADDRESS');
    // an old order: eBay keeps the city and country and withholds the street
    const part = slipFromApi(apiOrder('62-00000-00003', 'b', { fullName: 'Pat Example', contactAddress: { city: 'Austin', stateOrProvince: 'TX', countryCode: 'US' } }, one));
    expect(part.problems).toEqual(['eBay sent no full name and street — check the address on eBay']);
    expect(all(layoutSlip(part, null, { widthOf: measure })).join(' ')).toContain('CHECK ADDRESS ON EBAY');
    expect(printable('Zoë Smith-O’Neil #4')).toBe(true); expect(printable('Иван')).toBe(false); expect(printable('')).toBe(true);
    // a fraction in a street number or a size is written out, not folded into other digits
    const half = slipFromApi(apiOrder('62-00000-00004', 'b', addr('Pat Example', '123½ Main St', 'Apt ¾', 'Austin', 'TX', '78701', ''), [{ title: 'Shoe (AB1234-001)', sku: '1', size: '10½', qty: 1, price: 50 }]));
    expect(half.ship_to.lines.slice(0, 2)).toEqual(['123 1/2 Main St', 'Apt 3/4']); expect(half.lines[0].size).toBe('10 1/2'); expect(half.problems).toEqual([]);
    const ht = all(layoutSlip(half, null, { widthOf: measure }));
    expect(ht).toContain('123 1/2 Main St'); expect(ht).toContain('Size: 10 1/2');
    expect(plainFractions('8½W')).toBe('8 1/2W'); expect(plainFractions('½')).toBe('1/2'); expect(plainFractions('10.5')).toBe('10.5');
    // a contact person and a company: both printed, once each
    const co = (fullName, companyName) => slipFromApi(apiOrder('62-00000-00005', 'b', { fullName, companyName, contactAddress: { addressLine1: '1 Dock Rd', city: 'Austin', stateOrProvince: 'TX', postalCode: '78701', countryCode: 'US' }, primaryPhone: { phoneNumber: '+1 512-555-0100' } }, one));
    expect([co('Pat Example', 'Example Receiving').ship_to.name, ...co('Pat Example', 'Example Receiving').ship_to.lines]).toEqual(['Pat Example', 'Example Receiving', '1 Dock Rd', 'Austin, TX, 78701', 'United States']);
    expect(co('Pat Example', '').ship_to).toMatchObject({ name: 'Pat Example', lines: ['1 Dock Rd', 'Austin, TX, 78701', 'United States'] });
    expect(co('', 'Example Receiving').ship_to).toMatchObject({ name: 'Example Receiving', lines: ['1 Dock Rd', 'Austin, TX, 78701', 'United States'] });
    expect(co('Example Receiving', 'example receiving').ship_to.lines).toHaveLength(3);
    const cot = all(layoutSlip(co('Pat Example', 'Example Receiving'), null, { widthOf: measure }));
    expect(cot.filter((x) => x === 'Example Receiving')).toHaveLength(1); expect(cot).toContain('+1 512-555-0100'); expect(co('Pat Example', 'Example Receiving').problems).toEqual([]);
    // a shoe with no size anywhere is named — from eBay's variation, else Shopify's copy, else a problem
    const nosize = apiOrder('62-00000-00006', 'b', addr('A B', '1 St', '', 'X', 'NY', '10001', ''), [{ title: 'Jordan 4 Military Blue (FV5029-141)', sku: '777', size: '', qty: 1, price: 50 }]);
    expect(slipFromApi(nosize, new Map([['777', { style: 'FV5029-141', size: '12' }]]))).toMatchObject({ problems: [], lines: [{ size: '12' }] });
    // no SKU anywhere (no code in the title, no custom label, nothing in Shopify) is named too
    const A2 = addr('A B', '1 Main Street', '', 'X', 'NY', '10001', '');
    const nosku = slipFromApi(apiOrder('62-00000-00007', 'b', A2, [{ title: 'Nike Dunk Low Panda', sku: null, size: '10.5', qty: 1, price: 50 }]));
    expect(nosku.problems).toEqual(['no SKU for “Nike Dunk Low Panda” (size 10.5) — write it on the slip']);
    expect(all(layoutSlip(nosku, null, { widthOf: measure }))).toContain('SKU: -');
    expect(slipFromApi(apiOrder('62-00000-00008', 'b', A2, [{ title: 'Nike Dunk Low Panda', sku: null, size: '', qty: 1, price: 50 }])).problems).toEqual(['no size and no SKU for “Nike Dunk Low Panda” — write them on the slip']);
    // each fallback that DOES find a SKU is silent: Shopify's copy, the title, the listing's own
    expect(slipFromApi(apiOrder('62-00000-00009', 'b', A2, [{ title: 'Plain Shoe', sku: '55', size: '9', qty: 1, price: 50 }]), new Map([['55', { style: 'ZZ9999-001' }]])).problems).toEqual([]);
    expect(slipFromApi(apiOrder('62-00000-00009', 'b', A2, [{ title: 'Plain Shoe (ZZ9999-001)', sku: null, size: '9', qty: 1, price: 50 }])).problems).toEqual([]);
    expect(slipFromApi(apiOrder('62-00000-00009', 'b', A2, [{ title: 'Plain Shoe', sku: '55', size: '9', qty: 1, price: 50 }])).problems).toEqual([]);
    // a size warning on a shoe called "streetball" at "1 Main Street" is NOT an address warning
    const street = slipFromApi(apiOrder('62-00000-00010', 'b', A2, [{ title: 'adidas streetball address shoes (FV4855)', sku: '9', size: '', qty: 1, price: 50 }]));
    expect(street.problems).toEqual(['no size for “adidas streetball address shoes” (SKU FV4855) — write it on the slip']);
    expect(street.address_ok).toBe(true);
    expect(all(layoutSlip(street, null, { widthOf: measure })).join(' ')).not.toContain('CHECK ADDRESS');
    // Shopify's copy of a product with no size option says "Default Title"; a colour-only one says the colour
    for (const v of ['8.5W', '10', '6Y', '10 1/2', 'US 10', '12.5', '44.5 EU', "Men's 9", '4.5Y', '10C', '7.50W']) expect(sizeLike(v), v).toBe(true);
    // …and a bare letter (a width "M" or a shirt "M"?) is not trusted either: the person is asked
    for (const v of ['Default Title', 'default title', 'Black', 'Triple White', 'Black (001)', '2E Wide', '2E', '4E', 'Wide', 'M', 'XL', 'One Size', 'FV5029-141', '', null]) expect(sizeLike(v), String(v)).toBe(false);
    expect(slipFromApi(nosize, new Map([['777', { style: 'FV5029-141', size: '8.5W' }]])).lines[0].size).toBe('8.5W');
    // Shopify's spelling of a half size, and a two-decimal size, are sizes too
    expect(slipFromApi(nosize, new Map([['777', { style: 'FV5029-141', size: '10½' }]]))).toMatchObject({ problems: [], lines: [{ size: '10 1/2' }] });
    expect(slipFromApi(nosize, new Map([['777', { style: 'FV5029-141', size: '7.50W' }]]))).toMatchObject({ problems: [], lines: [{ size: '7.50W' }] });
    expect(styleCode('7.50W')).toBe('');
    for (const copy of [new Map(), new Map([['777', { style: 'FV5029-141', size: null }]]), new Map([['777', { style: 'FV5029-141', size: 'Default Title' }]]), new Map([['777', { style: 'FV5029-141', size: 'Black (001)' }]]), new Map([['777', { style: 'FV5029-141', size: '2E Wide' }]]), new Map([['777', { style: 'FV5029-141', size: 'M' }]])]) {
      const ns = slipFromApi(nosize, copy);
      expect(ns.problems).toEqual(['no size for “Jordan 4 Military Blue” (SKU FV5029-141) — write it on the slip']);
      expect(all(layoutSlip(ns, null, { widthOf: measure }))).toContain('Size: -');
    }
  });

  test('Shopify’s copy wins for the code and fills a missing size; a discount, plain shipping and qty 2', () => {
    const o = apiOrder('55-55555-55555', 'b', addr('A B', '1 St', '', 'X', 'NY', '10001', ''), [
      { title: 'Shoe With No Code', sku: '777', size: '', qty: 2, price: 50 }], { delivery: 8.11, discount: 5, cancelled: true });
    const s = slipFromApi(o, new Map([['777', { style: 'AB1234-001', size: '9.5W' }]]));
    expect(s.lines[0]).toEqual({ title: 'Shoe With No Code', sku: 'AB1234-001', sku_unsure: false, size: '9.5W', qty: 2, unit_cents: 5000, total_cents: 10000 });
    expect(s.rows).toEqual([['Subtotal', 10000], ['Discount', -500], ['Shipping', 811]]);
    expect(s.total_cents).toBe(10311);
    expect(s).toMatchObject({ collected: false, cancelled: true });
    expect(s.ship_to.phone).toBe('');
    // no Shopify copy, no code in the title → the listing's own SKU, and the title is left alone
    expect(slipFromApi(o).lines[0]).toMatchObject({ sku: '777', size: '', title: 'Shoe With No Code' });
    expect(slipFromApi(o).problems).toEqual(['no size for “Shoe With No Code” (SKU 777) — write it on the slip']);
    expect(slipFromApi(o).address_ok).toBe(true);
    expect(slipTitle('Jordan 4 (FV5029-141)', 'FV5029-141')).toBe('Jordan 4');
    expect(slipTitle('Jordan 4 (Women)', 'FV5029-141')).toBe('Jordan 4 (Women)');
    // a bracket that is a width, a year or a word is not a style code
    const A3 = addr('A B', '1 St', '', 'X', 'NY', '10001', '');
    const sl = (title, sku) => slipFromApi(apiOrder('66-00000-00001', 'b', A3, [{ title, sku, size: '10', qty: 1, price: 50 }]));
    expect(sl('New Balance 990v6 (M990GL6) (2E Wide)', null).lines[0]).toMatchObject({ sku: 'M990GL6', title: 'New Balance 990v6 (2E Wide)' });
    expect(sl('Jordan 4 Retro "Military Blue" (2024)', 'FV5029-141').lines[0]).toMatchObject({ sku: 'FV5029-141', title: 'Jordan 4 Retro "Military Blue" (2024)' });
    expect(sl('Jordan 4 Retro "Military Blue" (2024)', null)).toMatchObject({ lines: [{ sku: '' }], problems: ['no SKU for “Jordan 4 Retro "Military Blue" (2024)” (size 10) — write it on the slip'] });
    expect(sl('Nike Dunk Low (Women’s) (GS)', null).lines[0].sku).toBe('');
    for (const [title, code] of [['Jordan Tatum 4 Bruce Lee (HQ4614-700)', 'HQ4614-700'], ["adidas Samba OG Women's (KI6956)", 'KI6956'], ['New Balance 9060 Sea Salt (U9060ECA)', 'U9060ECA'], ['Nike Dunk Low Panda - DD1391-100', 'DD1391-100'],
      ['Asics Gel (1201A789-100) (Wide)', '1201A789-100'], ['Converse Chuck 70 (162050C)', '162050C'], ['Shoe (2E Wide)', ''], ['Shoe (2024)', ''], ['Shoe (Size 10)', ''], ['Plain shoe', ''],
      // whatever the capitals
      ['NEW BALANCE 990V6 (M990GL6) (2E WIDE)', 'M990GL6'], ['NEW BALANCE 990V6 (M990GL6) (SIZE 10)', 'M990GL6'], ['Jordan Tatum 4 (hq4614-700)', 'HQ4614-700'], ['SHOE (2E WIDE)', ''], ['SHOE (SIZE 10)', ''],
      // a dash inside a model name is not a code; a code after " - " is
      ['ASICS Gel-1130', ''], ['Nike Air Max-90', ''], ['ASICS Gel-1130 - 1201A789-100', '1201A789-100'], ['Jordan 1 Mid (553558 100)', '553558 100'], ['Air Force 1 (CW2288.111)', 'CW2288.111'], ['Shoe (GS)', ''], ['Shoe (1130)', '']]) expect(titleStyle(title), title).toBe(code);
    expect(sl('NEW BALANCE 990V6 (M990GL6) (2E WIDE)', 'M990GL6').lines[0]).toMatchObject({ sku: 'M990GL6', title: 'NEW BALANCE 990V6 (2E WIDE)' });
    expect(sl('Jordan Tatum 4 (hq4614-700)', '10000001').lines[0]).toMatchObject({ sku: 'HQ4614-700', title: 'Jordan Tatum 4' });
    expect(sl('ASICS Gel-1130', '1201A789-100').lines[0].sku).toBe('1201A789-100');
    expect(sl('ASICS Gel-1130', null).problems).toEqual(['no SKU for “ASICS Gel-1130” (size 10) — write it on the slip']);
    expect(sl('Nike Dunk Low Panda - DD1391-100', null).lines[0].sku).toBe('DD1391-100');
    // a size in brackets is never the SKU; a year after the code is not part of it
    expect(sl('Nike Dunk Low (DD1503-101) (10.5W)', 'DD1503-101').lines[0]).toMatchObject({ sku: 'DD1503-101', title: 'Nike Dunk Low (10.5W)' });
    expect(sl('Nike Dunk Low Panda (DD1391-100) (10.5W)', null).lines[0].sku).toBe('DD1391-100');
    expect(sl('Nike Dunk Low Panda (10.5W)', null)).toMatchObject({ lines: [{ sku: '' }], problems: ['no SKU for “Nike Dunk Low Panda (10.5W)” (size 10) — write it on the slip'] });
    expect(sl('Nike Air Max 1 (CI1694-001 2024)', null).lines[0]).toMatchObject({ sku: 'CI1694-001', title: 'Nike Air Max 1 (2024)' });
    for (const [v, code] of [['DD1503-101', 'DD1503-101'], ['CI1694-001 2024', 'CI1694-001'], ['hq4614-700', 'HQ4614-700'], ['553558 100', '553558 100'], ['10.5W', ''], ['US 10', ''], ['9', ''], ['12.5', ''], ['6Y', ''], ['1130', ''], ['2E WIDE', ''], ['2024', ''], ['', ''], [null, '']]) expect(styleCode(v), String(v)).toBe(code);
    // Shopify's copy is used only when what it holds IS a code: its "1130" for Gel-1130 does not beat the listing's SKU
    const withCopy = (title, sku, copy) => slipFromApi(apiOrder('66-00000-00002', 'b', A3, [{ title, sku, size: '10', qty: 1, price: 50 }]), new Map([[sku, copy]]));
    expect(withCopy('ASICS Gel-1130', '1201A789-100', { style: '1130', size: '10' }).lines[0].sku).toBe('1201A789-100');
    expect(sl('ASICS Gel-1130', '1201A789-100').lines[0].sku).toBe('1201A789-100');
    expect(withCopy('Jordan 4 Military Blue', '10077481', { style: 'FV5029-141', size: '10' }).lines[0].sku).toBe('FV5029-141');       // the normal case: a real code for an internal number
    expect(withCopy('Jordan 4 Military Blue', '10077481', { style: 'FV5029-141', size: '10' }).problems).toEqual([]);
    // the owner's rule: the code in the eBay title wins; Shopify's listing only when the title has none
    expect(withCopy('Nike Dunk Low Retro White Black Panda (DD1391 100)', '10000011', { style: 'DD1391', size: '9' }).lines[0].sku).toBe('DD1391 100');
    expect(withCopy('Nike Dunk Low Grey Fog (DD1391 103)', '10000012', { style: 'DD1391', size: '9' }).lines[0].sku).toBe('DD1391 103');
    expect(withCopy('Nike Dunk Low (DD1391-100)', '10000013', { style: 'DD1503-101', size: '9' }).lines[0].sku).toBe('DD1391-100');
    expect(withCopy('Bapesta #1 M2 Black (1L80191301 BLK)', '10000003', { style: '1L80191301', size: '8' }).lines[0]).toMatchObject({ sku: '1L80191301 BLK', title: 'Bapesta #1 M2 Black' });
    expect(withCopy('Nike Dunk Low Panda', '10000014', { style: 'DD1391-100', size: '9' }).lines[0].sku).toBe('DD1391-100');
    // a code written bare in the title (no brackets) is the title's code too — and still beats Shopify's other code
    expect(withCopy('Nike Dunk Low Panda Men 9.5 DD1391-100', '10000015', { style: 'DD1503-101', size: '9.5' }).lines[0].sku).toBe('DD1391-100');
    expect(withCopy('Nike Dunk Low Panda (DD1391-100) Men 9.5', '10000015', { style: 'DD1503-101', size: '9.5' }).lines[0].sku).toBe('DD1391-100');
    for (const [title, code] of [['Nike Dunk Low Panda Men 9.5 DD1391-100', 'DD1391-100'], ['Jordan 1 Mid 553558-100 Mens', '553558-100'], ['dd1391-100 nike dunk', 'DD1391-100'], ['ASICS Gel-1130', ''], ['Nike Air Max-90', ''],
      ['New Balance 990v6 Made in USA', ''], ['Yeezy Boost 350-V2', ''], ['Air Force 1 Low-100 Edition', '']]) expect(titleStyle(title), title).toBe(code);
    // a size written as a pair or a fraction in the last bracket is not the SKU
    expect(withCopy('Nike Dunk Low Panda (DD1391-100) (10M/11.5W)', '10000016', { style: 'DD1391-100', size: '10' }).lines[0].sku).toBe('DD1391-100');
    expect(withCopy('Nike Dunk Low Panda (DD1391-100) (M9/W10.5)', '10000016', { style: 'DD1391-100', size: '10' }).lines[0].sku).toBe('DD1391-100');
    expect(withCopy('adidas Samba OG (KI6956) (42 2/3)', '10000017', { style: 'KI6956', size: '9' }).lines[0].sku).toBe('KI6956');
    expect(withCopy('Nike Dunk Low Panda (10M/11.5W)', '10000016', { style: 'DD1391-100', size: '10' }).lines[0].sku).toBe('DD1391-100');     // title has none → Shopify
    expect(slipGaps([sl('adidas Samba OG (42 2/3)', null)])).toEqual([{ order_id: '66-00000-00001', line: 0, title: 'adidas Samba OG (42 2/3)', sku: '', size: '10', need: { sku: true, size: false } }]);
    for (const v of ['10M/11.5W', 'M9/W10.5', '42 2/3', '9/10']) expect(styleCode(v), v).toBe('');
    expect(styleCode('CW2288/111')).toBe('CW2288/111');
    expect(styleCode('1L80191301 BLK')).toBe('1L80191301 BLK'); expect(styleCode('M990GL6 2E')).toBe('M990GL6 2E'); expect(styleCode('2E WIDE')).toBe(''); expect(styleCode('SIZE 10')).toBe('');
    // an order eBay returns with no ship-to (old, redacted) still makes a slip that says so
    const bare = slipFromApi({ ...SIMPLE, fulfillmentStartInstructions: [] });
    expect(bare.ship_to).toEqual({ name: '', lines: [], phone: '' });
    expect(bare.address_ok).toBe(false);
    expect(all(layoutSlip(bare, null, { widthOf: measure }))).toEqual(expect.arrayContaining(['No address from eBay', 'CHECK ADDRESS ON EBAY']));
  });

  test('a shoe with no SKU or size is asked for before the PDF: the gaps, and what typing them does', () => {
    const A = addr('A B', '1 St', '', 'X', 'NY', '10001', '');
    const o = apiOrder('67-00000-00001', 'b', A, [
      { title: 'Nike Dunk Low Panda', sku: null, size: '', qty: 1, price: 50 },              // nothing known
      { title: 'Jordan 4 (FV5029-141)', sku: '5', size: '10', qty: 1, price: 50 },           // complete
      { title: 'Plain Shoe', sku: '10077481', size: '', qty: 1, price: 50 }]);                // SKU known, no size
    const slip = slipFromApi(o);
    const ok = slipFromApi(SIMPLE);
    expect(slipGaps([ok])).toEqual([]);
    expect(slipGaps([ok, slip])).toEqual([
      { order_id: '67-00000-00001', line: 0, title: 'Nike Dunk Low Panda', sku: '', size: '', need: { sku: true, size: true } },
      { order_id: '67-00000-00001', line: 2, title: 'Plain Shoe', sku: '10077481', size: '', need: { sku: false, size: true } }]);
    expect(slip.problems).toEqual(['no size and no SKU for “Nike Dunk Low Panda” — write them on the slip', 'no size for “Plain Shoe” (SKU 10077481) — write it on the slip']);
    // typed: printed, and the warning goes; a box left empty keeps its "-" and its warning
    const [, done] = applySlipEdits([ok, slip], { '67-00000-00001:0:sku': ' dd1391-100 ', '67-00000-00001:0:size': '9½', '67-00000-00001:2:size': '' });
    expect(done.lines.map((l) => [l.sku, l.size])).toEqual([['dd1391-100', '9 1/2'], ['FV5029-141', '10'], ['10077481', '']]);
    expect(done.problems).toEqual(['no size for “Plain Shoe” (SKU 10077481) — write it on the slip']);
    const t = all(layoutSlip(done, null, { widthOf: measure }));
    expect(t).toContain('SKU: dd1391-100'); expect(t).toContain('Size: 9 1/2');
    // only what was asked for can be set: a known SKU or size is not overwritten, other orders are untouched
    const [same, kept] = applySlipEdits([ok, slip], { '67-00000-00001:1:sku': 'HACK', '67-00000-00001:1:size': '99', '67-00000-00001:2:sku': 'HACK', '18-11111-22222:0:sku': 'HACK', 'junk': 'x' });
    expect(same.lines).toEqual(ok.lines); expect(kept.lines.map((l) => l.sku)).toEqual(['', 'FV5029-141', '10077481']);
    expect(applySlipEdits([slip], {})[0].problems).toEqual(slip.problems);
    // the address / total problems of a slip survive the edit
    const odd = slipFromApi({ ...o, fulfillmentStartInstructions: [] });
    expect(applySlipEdits([odd], { '67-00000-00001:0:sku': 'X1234-001', '67-00000-00001:0:size': '9', '67-00000-00001:2:size': '8' })[0].problems).toEqual(['eBay sent no full name and street — check the address on eBay']);
    expect(slipLineProblems([])).toEqual([]);
  });

  test('Shopify’s listings unreadable: a SKU that is only the listing’s number is marked unsure and asked about', () => {
    const A = addr('A B', '1 St', '', 'X', 'NY', '10001', '');
    const o = apiOrder('68-00000-00001', 'b', A, [
      { title: 'Jordan 4 Military Blue', sku: '10077481', size: '10', qty: 1, price: 50 },   // rests on the listing number
      { title: 'Jordan 4 (FV5029-141)', sku: '10077482', size: '10', qty: 1, price: 50 }]);  // the title has the code: sure
    const failed = slipFromApi(o, new Map(), { copyFailed: true });
    expect(failed.lines.map((l) => [l.sku, l.sku_unsure])).toEqual([['10077481', true], ['FV5029-141', false]]);
    expect(failed.problems).toEqual(['Shopify’s listing couldn’t be read, so the SKU for “Jordan 4 Military Blue” is the listing’s own number (10077481) — check it']);
    expect(slipGaps([failed])).toEqual([{ order_id: '68-00000-00001', line: 0, title: 'Jordan 4 Military Blue', sku: '10077481', size: '10', need: { sku: true, size: false } }]);
    // the three things a person can do with the pre-filled box
    const K = '68-00000-00001:0:sku';
    expect(applySlipEdits([failed], { [K]: 'FV5029-141' })[0]).toMatchObject({ problems: [], lines: [{ sku: 'FV5029-141', sku_unsure: false }, {}] });        // replaced → settled
    const untouched = applySlipEdits([failed], { [K]: '10077481' })[0];                                                                                 // left as it is → still flagged
    expect(untouched.lines[0]).toMatchObject({ sku: '10077481', sku_unsure: true }); expect(untouched.problems).toEqual(failed.problems);
    const cleared = applySlipEdits([failed], { [K]: '' })[0];                                                                                          // emptied → "-" and a no-SKU warning
    expect(cleared.lines[0]).toMatchObject({ sku: '', sku_unsure: false });
    expect(cleared.problems).toEqual(['no SKU for “Jordan 4 Military Blue” (size 10) — write it on the slip']);
    expect(all(layoutSlip(cleared, null, { widthOf: measure }))).toContain('SKU: -');
    expect(applySlipEdits([failed], {})[0].problems).toEqual(failed.problems);                                                                         // not asked (no key) → unchanged
    // a pasted look-alike dash or hard space is made plain; what the font can't print is refused
    expect(typedValue('DD1391\u2011100')).toBe('DD1391-100'); expect(typedValue(' DD1391\u2013100\u00a0 ')).toBe('DD1391-100');
    expect(all(layoutSlip(applySlipEdits([failed], { [K]: 'DD1391\u2011100' })[0], null, { widthOf: measure }))).toContain('SKU: DD1391-100');
    expect(unprintableEdits({ [K]: 'DD1391\u2011100', b: '10½', c: '' })).toEqual([]);
    expect(unprintableEdits({ [K]: 'ＤＤ１３９１', b: 'コード', c: 'ok-1' })).toEqual([K, 'b']);
    // the lookup worked and simply has no row: the documented fallback, no question asked
    const none = slipFromApi(o, new Map());
    expect(none.lines[0]).toMatchObject({ sku: '10077481', sku_unsure: false }); expect(none.problems).toEqual([]); expect(slipGaps([none])).toEqual([]);
  });

  test('words: the EST day, money, the file name', () => {
    expect(slipDay('2026-12-01T03:00:00.000Z')).toBe('Nov 30, 2026');     // 10 pm EST the day before
    expect(slipMoney(8822)).toBe('$88.22'); expect(slipMoney(-500)).toBe('-$5.00'); expect(slipMoney(31)).toBe('$0.31');
    expect(packingSlipFileName(new Date('2026-12-03T03:30:00.000Z'))).toBe('packing-slips-ebay-2026-12-02.pdf');
  });
});

test.describe('Packing slip — the 4 x 6 page (pure)', () => {
  test('thermal numbers: 4 x 6 in, everything ≥ 9 pt bold (≥ 3 dots), rules ≥ 1.5 pt', () => {
    expect([SLIP.W, SLIP.H]).toEqual([4 * 72, 6 * 72]);
    expect(SLIP.M).toBeGreaterThanOrEqual(0.15 * 72);
    for (const D of DENSITIES) {
      for (const k of ['MIN', 'STORE', 'BODY', 'ADDR', 'ORDER', 'KEY', 'TOTAL', 'HEADLINE', 'CODE']) expect(D[k], `${D.name}.${k}`).toBeGreaterThanOrEqual(9);
      expect(dots((HELV_BOLD.stdHW / 1000) * D.MIN)).toBeGreaterThanOrEqual(2.99);
      expect(D.RULE).toBeGreaterThanOrEqual(1.5); expect(D.THIN).toBeGreaterThanOrEqual(1.5);
      expect(D.KEY).toBeGreaterThanOrEqual(12);                          // SKU + size are the big line
    }
  });

  test('a normal order: one page, the size and SKU large, the coupon at the foot with no date', () => {
    const pages = layoutSlip(slipFromApi(SIMPLE), SLIP_DEFAULTS, { widthOf: measure });
    expect(pages).toHaveLength(1);
    const [p] = pages;
    expect(p.density).toBe('roomy');
    const t = all(pages);
    for (const w of ['Stickballman12', 'www.ebay.com/str/stickballman12', 'PACKING SLIP', 'SHIP TO', 'SHIP FROM', 'Pat Example', '12 Sample Rd', 'Pomfret Center, CT, 06259-2012',
      '+1 203-555-0101', 'Order: 18-11111-22222', 'Order date: Nov 30, 2026', 'Buyer: buyer_one', 'Jordan Tatum 4 Bruce Lee', 'SKU: HQ4614-700', 'Size: 8.5', '$68.00',
      'Subtotal', 'eBay shipping (eBay collected)', '$14.95', 'Sales tax (eBay collected)', '$5.27', 'Order total**', '$88.22', '**Order total includes eBay collected tax.',
      'Extra $10 off', 'Coupon code:', 'STICKBALLMAN10', 'ebay.us/7FfXI0', 'Valid for Stickballman12, only on eBay.']) expect(t, w).toContain(w);
    // the owner: no validity date on the coupon
    expect(t.join('\n')).not.toMatch(/valid until|expires|dec 31/i);
    expect(kind(pages, 'item-sku')[0].size).toBe(13); expect(kind(pages, 'item-size')[0].size).toBe(13);
    expect(kind(pages, 'item-sku')[0].y).toBe(kind(pages, 'item-size')[0].y);     // one line: SKU left, size right
    // nothing printed small, nothing outside the margins, the order's content clear of the coupon
    for (const o of texts(p)) {
      expect(o.size, o.text).toBeGreaterThanOrEqual(9);
      const w = measure(o.text, o.size);
      const left = o.align === 'right' ? o.x - w : o.x;
      expect(left, o.text).toBeGreaterThanOrEqual(SLIP.M - 0.01);
      expect(left + w, o.text).toBeLessThanOrEqual(SLIP.W - SLIP.M + 0.01);
      expect(topOf(o), o.text).toBeGreaterThanOrEqual(SLIP_TOP - 0.01);
      expect(bottomOf(o), o.text).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01);
    }
    expect(p.contentBottom).toBeLessThan(p.couponTop);
    const qrs = p.ops.filter((o) => o.t === 'qr');
    expect(qrs.map((q) => [q.kind, q.value])).toEqual([['store-qr', SLIP_DEFAULTS.storeUrl], ['coupon-qr', SLIP_DEFAULTS.coupon.qrUrl]]);
    for (const q of qrs) { expect(q.x).toBeGreaterThanOrEqual(SLIP.M - 0.01); expect(q.x + q.size).toBeLessThanOrEqual(SLIP.W - SLIP.M + 0.01); expect(q.y + q.size).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01); }
    // the coupon's words stay clear of its QR code
    const cq = qrs[1];
    for (const o of texts(p).filter((x) => x.kind.startsWith('coupon'))) expect(o.x + measure(o.text, o.size), o.text).toBeLessThanOrEqual(cq.x - 6);
  });

  test('a fuller order tightens to stay on one page; nothing is under 9 pt even then', () => {
    const pages = layoutSlip(slipFromApi(WITH_FEE), SLIP_DEFAULTS, { widthOf: measure });
    expect(pages).toHaveLength(1);
    expect(pages[0].density).toBe('tight');
    expect(Math.min(...texts(pages[0]).map((o) => o.size))).toBeGreaterThanOrEqual(9);
    expect(pages[0].contentBottom).toBeLessThan(pages[0].couponTop);
    const t = all(pages);
    for (const w of ['evtn:abc123x', 'SKU: DD9682-103', 'Size: 8.5W', 'Retail delivery fees', '$0.31', '$135.67', '**Order total includes eBay collected tax and fees.', 'STICKBALLMAN10']) expect(t, w).toContain(w);
  });

  test('a long order continues on a second page; the address is never cut; the coupon is on the last page', () => {
    const slip = slipFromApi(BIG);
    const pages = layoutSlip(slip, SLIP_DEFAULTS, { widthOf: measure });
    expect(pages.length).toBe(2);
    expect(all([pages[1]])[0]).toBe('Order: 12-34567-89012 (continued)');
    // every word of the name and the address is printed (wrapped, not "...")
    const shipTo = pages.flatMap(texts).filter((o) => o.kind === 'ship-to' || o.kind === 'ship-to-name').map((o) => o.text).join(' ');
    expect(shipTo).not.toContain('...');
    for (const w of ['Maximilian', 'Bartholomew', 'III', '12345', 'Apartment', '1207', 'Building', 'Dock', '4', 'Margarita,', '92688-1234', '4421']) expect(shipTo).toContain(w);
    expect(shipTo.replace(/\s/g, '')).toContain('Featherstonehaugh-Montgomery');
    // a long username gets its own line, whole
    expect(all(pages)).toContain('Buyer: a_very_long_buyer_username_1234567890');
    // the long title is cut at 3 lines with "..."; SKU and size are whole
    const titles = kind(pages, 'item-title').map((o) => o.text);
    expect(titles.slice(0, 3).join(' ')).toBe('Nike Air Jordan 1 Retro High OG Chicago Lost and Found Varsity Red Black Sail Muslin Reimagined Limited Edition Mens Basketball Sneakers');
    // …and a name too long for 3 lines ends in "..." instead of pushing the SKU down the page
    const cut = wrapText(`${LONG_TITLE} ${LONG_TITLE}`, 10, SLIP_W, measure, 3);
    expect(cut).toHaveLength(3); expect(cut[2].endsWith('...')).toBe(true);
    for (const ln of cut) expect(measure(ln, 10)).toBeLessThanOrEqual(SLIP_W);
    for (const w of ['SKU: DZ5485-612', 'Size: 10.5', 'SKU: KI6956', 'Size: 6.5W', 'SKU: U9060ECA', 'Size: 11', 'Discount', '-$20.00']) expect(all(pages), w).toContain(w);
    expect(all(pages).join(' ')).toContain('Qty: 2 x $189.50');
    expect(pages[0].couponTop).toBeUndefined();
    expect(pages[1].couponTop).toBeGreaterThan(pages[1].contentBottom);
    for (const p of pages) for (const o of texts(p)) { expect(bottomOf(o), o.text).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01); expect(o.size).toBeGreaterThanOrEqual(9); }
    // an item is never split across pages: each one's lines sit on one page
    for (const p of pages) expect(texts(p).filter((o) => o.kind === 'item-sku').length).toBe(texts(p).filter((o) => o.kind === 'item-qty').length);
  });

  test('a SKU or a size too long for one line wraps whole — never cut, never off the page', () => {
    const SKU = 'WAREHOUSE-MANHEIM-JORDAN-RETRO-HIGH-WHITE-BLACK-12';
    const SIZE = "US Men's 10.5 / US Women's 12 / UK 9.5 / EU 44.5";
    const o = apiOrder('65-00000-00001', 'b', addr('A B', '1 St', '', 'X', 'NY', '10001', ''), [{ title: 'A shoe with no code in its name', sku: SKU, size: SIZE, qty: 1, price: 50 }]);
    const pages = layoutSlip(slipFromApi(o), SLIP_DEFAULTS, { widthOf: measure });
    for (const p of pages) for (const t of texts(p)) {
      const w = measure(t.text, t.size); const left = t.align === 'right' ? t.x - w : t.x;
      expect(left + w, t.text).toBeLessThanOrEqual(SLIP.W - SLIP.M + 0.01); expect(bottomOf(t), t.text).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01); expect(t.size).toBeGreaterThanOrEqual(9);
    }
    expect(kind(pages, 'item-sku').map((x) => x.text).join(' ').replace(/\s/g, '')).toBe(`SKU:${SKU}`);
    expect(kind(pages, 'item-size').map((x) => x.text).join(' ')).toBe(`Size: ${SIZE}`);
    expect(all(pages).join(' ')).not.toContain('...');
    // qty + price follow, below the last size line
    const qty = kind(pages, 'item-qty')[0]; const lastSize = kind(pages, 'item-size').pop();
    expect(topOf(qty)).toBeGreaterThan(bottomOf(lastSize) - 0.01);
    expect(all(pages)).toContain('$50.00');
  });

  test('coupon off, or with nothing to print → no coupon block at all', () => {
    for (const coupon of [{ on: false }, { on: true, code: '', qrUrl: '', link: '' }]) {
      const pages = layoutSlip(slipFromApi(SIMPLE), { coupon }, { widthOf: measure });
      expect(pages).toHaveLength(1);
      expect(pages[0].ops.some((o) => String(o.kind).startsWith('coupon'))).toBe(false);
      expect(pages[0].ops.filter((o) => o.t === 'qr')).toHaveLength(1);
    }
    // a code with no QR link: the words use the full width, no code is drawn
    const p = layoutSlip(slipFromApi(SIMPLE), { coupon: { qrUrl: '', code: 'SAVE5', headline: '$5 off your next pair', link: '', note: '' } }, { widthOf: measure })[0];
    expect(p.ops.filter((o) => o.t === 'qr').map((o) => o.kind)).toEqual(['store-qr']);
    expect(all([p])).toContain('SAVE5');
    // switched on with only a headline and the short link: it prints (on = printed)
    const hl = { ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, code: '', qrUrl: '' } };
    expect(slipSettingsProblems(hl)).toEqual([]); expect(couponShown(slipSettings(hl))).toBe(true);
    const hp = all(layoutSlip(slipFromApi(SIMPLE), hl, { widthOf: measure }));
    expect(hp).toContain('Extra $10 off'); expect(hp).toContain('ebay.us/7FfXI0'); expect(hp).not.toContain('Coupon code:');
    // …and "on" with no code, QR or link at all can't be saved
    const none = { ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, code: '', qrUrl: '', link: '' } };
    expect(slipSettingsProblems(none)).toEqual(['The coupon is switched on but has no code, QR link or short link — add one, or choose No.']);
    expect(slipSettingsProblems({ ...none, coupon: { ...none.coupon, on: false } })).toEqual([]);
  });

  test('settings: defaults, cleaning, and what is refused when saved', () => {
    expect(slipSettings(null)).toEqual(SLIP_DEFAULTS);
    expect(slipSettings('nope')).toEqual(SLIP_DEFAULTS);
    expect(slipSettingsProblems(SLIP_DEFAULTS)).toEqual([]);
    const s = slipSettings({ shipFrom: '  Warehouse 2\r\n\r\n5 Dock St  ', junk: 1, coupon: { on: 0, code: `  ${'X'.repeat(80)} `, qrUrl: 'javascript:alert(1)', link: 'ebay.us/abc', note: '', headline: '' } });
    expect(s.shipFrom).toBe('Warehouse 2\n5 Dock St');
    expect(s.junk).toBeUndefined();
    expect(s.coupon).toEqual({ on: false, headline: '', code: 'X'.repeat(SLIP_LIMITS.code), qrUrl: '', link: '', note: '' });
    expect(s.storeName).toBe('Stickballman12');
    expect(slipSettings({ shipFrom: '   ' }).shipFrom).toBe(SLIP_DEFAULTS.shipFrom);       // a slip always says where it came from
    expect(slipSettings({ shipFrom: Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n') }).shipFrom.split('\n')).toHaveLength(SLIP_LIMITS.shipFromLines);
    expect(couponShown(SLIP_DEFAULTS)).toBe(true);
    expect(couponShown(slipSettings({ coupon: { on: false } }))).toBe(false);
    expect(couponShown(slipSettings({ coupon: { code: '', qrUrl: '', link: '' } }))).toBe(false);
    expect(couponShown(slipSettings({ coupon: { code: '', qrUrl: '' } }))).toBe(true);        // the short link is enough
    expect(wrapText('one two three', 10, 1000, measure)).toEqual(['one two three']);
    expect(wrapText('Supercalifragilisticexpialidocious', 12, 60, measure).join('')).toBe('Supercalifragilisticexpialidocious');
    // saving says what is wrong instead of cutting it
    // a save always carries the whole form; these change one field of it
    const full = (x) => ({ ...SLIP_DEFAULTS, ...x, coupon: { ...SLIP_DEFAULTS.coupon, ...(x.coupon || {}) } });
    const P = (x) => slipSettingsProblems(full(x)).join(' | ');
    const INCOMPLETE = ['Settings are incomplete — open the form again and save it from there.'];
    for (const part of [{}, { coupon: { on: false } }, { shipFrom: 'x', coupon: { on: 'false' } }, { shipFrom: 'x', coupon: 'corrupt' }, { shipFrom: 'x', coupon: [] }, { coupon: { on: true } }, { shipFrom: 'Dock', coupon: { on: true } }]) expect(slipSettingsProblems(part), JSON.stringify(part)).toEqual(INCOMPLETE);
    expect(slipSettingsProblems(null)).toEqual(['Settings are missing.']); expect(slipSettingsProblems([])).toEqual(['Settings are missing.']);
    expect(P({ coupon: { code: 'W'.repeat(40) } })).toBe('The coupon code is 40 characters — at most 30 fit on the slip.');
    expect(P({ coupon: { code: 'SAVE 10' } })).toBe('The coupon code can’t have a space in it.');
    expect(P({ coupon: { link: `https://example.org/${'a'.repeat(60)}` } })).toMatch(/^The coupon link is \d+ characters — at most 60/);
    expect(P({ coupon: { qrUrl: `https://example.org/?x=${'a'.repeat(260)}` } })).toMatch(/^The QR code link is \d+ characters — at most 240/);
    expect(P({ coupon: { qrUrl: 'javascript:alert(1)' } })).toBe('The QR code link must start with http:// or https:// and have no spaces.');
    // a typo that still starts with https:// — it does not open
    const TYPO = 'isn’t a web address that opens — check it for a typo.';
    expect(P({ coupon: { link: 'https://ebay.us:7FfXI0' } })).toBe(`The coupon link ${TYPO}`);
    expect(P({ coupon: { qrUrl: 'https://ebay.us:7FfXI0' } })).toBe(`The QR code link ${TYPO}`);
    expect(P({ coupon: { link: 'https://localhost/x' } })).toBe(`The coupon link ${TYPO}`);
    expect(P({ storeUrl: 'https://ebay..com/str/x' })).toBe(`The store link ${TYPO}`);
    expect(slipSettings({ coupon: { link: 'https://ebay.us:7FfXI0', qrUrl: 'https://ebay.us:7FfXI0' } }).coupon).toMatchObject({ link: '', qrUrl: '' });
    // every coupon field has to be in a save (blank is fine, missing is not)
    for (const k of ['headline', 'code', 'qrUrl', 'link', 'note']) { const c = { ...SLIP_DEFAULTS.coupon }; delete c[k]; expect(slipSettingsProblems({ ...SLIP_DEFAULTS, coupon: c }), k).toEqual(INCOMPLETE); }
    expect(slipSettingsProblems({ ...SLIP_DEFAULTS, coupon: { on: false, headline: '', code: '', qrUrl: '', link: '', note: '' } })).toEqual([]);
    expect(P({ shipFrom: Array.from({ length: 34 }, () => 'ab').join('\n') })).toBe('Ship from has 34 lines — at most 6 fit on the slip.');
    expect(P({ shipFrom: 'x'.repeat(41) })).toBe('A ship-from line is 41 characters — at most 40 each.');
    expect(P({ shipFrom: ' \n ' })).toBe('Ship from is needed.');
    expect(P({ storeUrl: `https://www.ebay.com/str/${'s'.repeat(80)}` })).toMatch(/^The store link is/);
    const EXACT = 'has characters the label printer can’t print exactly as typed — use plain letters, numbers and symbols.';
    expect(P({ coupon: { headline: '半額' } })).toBe(`The headline ${EXACT}`);
    expect(P({ coupon: { headline: 'Save €10' } })).toBe(`The headline ${EXACT}`);                 // would print "Save 10"
    expect(P({ coupon: { code: 'SAVE🎁10' } })).toBe(`The coupon code ${EXACT}`);
    expect(P({ shipFrom: 'Entrepôt 2\n5 Rue X' })).toBe(`Ship from ${EXACT}`);
    const PLAIN = 'can only have plain letters, numbers and symbols (no accents, no emoji).';
    expect(P({ coupon: { link: 'https://example.org/café' } })).toBe(`The coupon link ${PLAIN}`);     // would print /cafe
    expect(P({ coupon: { qrUrl: `https://example.org/${'界'.repeat(20)}` } })).toBe(`The QR code link ${PLAIN}`);
    expect(P({ coupon: { headline: 'Extra $10 off!', code: 'SAVE-10_A', note: "Valid at Stickballman12's store, only on eBay.", link: 'https://ebay.us/7FfXI0/' } })).toBe('');
    expect(printsExactly('Extra $10 off')).toBe(true); expect(printsExactly('a\nb')).toBe(true); expect(printsExactly('“quoted”')).toBe(false);
    // a link's trailing slash is printed (it can be a different address without it)
    expect(all(layoutSlip(slipFromApi(SIMPLE), { coupon: { link: 'https://example.org/offer/' } }, { widthOf: measure }))).toContain('example.org/offer/');
    // what counts as "one of our saves" — anything else stored is damaged, never "use the defaults"
    expect(slipSettingsSaved(SLIP_DEFAULTS)).toBe(true);
    expect(slipSettingsSaved(slipSettings({ coupon: { on: false, code: '', qrUrl: '', link: '', note: '', headline: '' } }))).toBe(true);
    for (const bad of [null, 'x', [], {}, { coupon: false }, { coupon: 'corrupt' }, { ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, on: 'false' } }, { ...SLIP_DEFAULTS, shipFrom: '' },
      { ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, code: 'W'.repeat(40) } }, { ...SLIP_DEFAULTS, coupon: { on: true } }]) expect(slipSettingsSaved(bad), JSON.stringify(bad)).toBe(false);
  });

  test('a ship-from that wraps into a tall column goes under the address; a freak ship-to continues on the next sheet, whole', () => {
    const inside = (pages) => { for (const p of pages) for (const o of texts(p)) {
      const w = measure(o.text, o.size); const left = o.align === 'right' ? o.x - w : o.x;
      expect(left, o.text).toBeGreaterThanOrEqual(SLIP.M - 0.01); expect(left + w, o.text).toBeLessThanOrEqual(SLIP.W - SLIP.M + 0.01);
      expect(topOf(o), o.text).toBeGreaterThanOrEqual(SLIP_TOP - 0.01); expect(bottomOf(o), o.text).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01);
    } };
    // six lines of six wide words each: 36 lines in the narrow column — the case that ran off the page
    const line = 'WWWWWW '.repeat(6).slice(0, 40).trim();
    const shipFrom = Array.from({ length: 6 }, () => line).join('\n');
    expect(slipSettingsProblems({ ...SLIP_DEFAULTS, shipFrom })).toEqual([]);
    for (const order of [SIMPLE, WITH_FEE, BIG]) {
      const pages = layoutSlip(slipFromApi(order), { shipFrom }, { widthOf: measure });
      inside(pages);
      const from = kind(pages, 'ship-from');
      expect(from.map((o) => o.text).join(' ').split(' ')).toHaveLength(36);                    // every word of it
      expect(from.every((o) => o.x === SLIP.M)).toBe(true);                                      // full width, under the address
      expect(all(pages)).toContain(`Order: ${order.orderId}`); expect(all(pages)).toContain('Order date: Nov 30, 2026');
      const sku = kind(pages, 'item-sku'); expect(sku.length).toBe(order.lineItems.length);
    }
    // the normal ship-from stays beside the address
    expect(kind(layoutSlip(slipFromApi(SIMPLE), null, { widthOf: measure }), 'ship-from').every((o) => o.x > SLIP.M + 100)).toBe(true);
    // eBay's fields at their longest, all wide letters: stacked, continued on the next sheet, NOTHING dropped
    const W = (c) => c.repeat(120);
    const freak = slipFromApi(apiOrder('63-00000-00001', 'b', addr(W('N'), W('A'), W('B'), W('C'), 'NY', '10001', '+1 555 0100'), [{ title: 'Shoe (AB1234-001)', sku: '1', size: '9', qty: 1, price: 50 }], { ref: 'evtn:lastline9' }));
    const pages = layoutSlip(freak, null, { widthOf: measure });
    inside(pages);
    expect(pages.length).toBeGreaterThan(1);
    const to = pages.flatMap(texts).filter((o) => o.kind === 'ship-to' || o.kind === 'ship-to-name').map((o) => o.text).join('');
    expect(to.replace(/\s/g, '')).toBe([W('N'), W('A'), W('B'), `${W('C')},NY,10001`, 'UnitedStates', 'evtn:lastline9', '+15550100'].join(''));
    expect(all(pages)).toContain('Order: 63-00000-00001 (continued)');
    expect(all(pages)).toContain('SKU: AB1234-001'); expect(all(pages)).toContain('$50.00');
    expect(kind(pages, 'ship-from').map((o) => o.text)).toEqual(['Alex', '1828 Shumaker Rd', 'Manheim, PA, 17545-8228', 'United States']);
    // a long but ordinary business address still sits beside ship-from, whole, with its phone
    const biz = layoutSlip(slipFromApi(BIG), null, { widthOf: measure });
    expect(kind(biz, 'ship-from').every((o) => o.x > SLIP.M + 100)).toBe(true);
    expect(all(biz)).toContain('+1 949-555-0100 ext 4421');
    // how many sheets each order takes
    const ten = { ...SIMPLE, orderId: '64-00000-00010', lineItems: Array.from({ length: 10 }, (_, i) => ({ ...SIMPLE.lineItems[0], lineItemId: `x${i}` })) };
    const counted = slipPageCounts([SIMPLE, BIG, ten].flatMap((o) => layoutSlip(slipFromApi(o), null, { widthOf: measure })));
    expect(counted).toEqual([['18-11111-22222', 1], ['12-34567-89012', 2], ['64-00000-00010', 3]]);
  });

  test('the longest settings that can be saved still print whole and inside the margins, in both densities', () => {
    const M = SLIP_LIMITS;
    const big = {
      storeName: 'W'.repeat(M.storeName), storeUrl: `https://www.ebay.com/str/${'w'.repeat(M.storeUrl - 25)}`,
      shipFrom: Array.from({ length: M.shipFromLines }, (_, i) => `${i} ${'Warehouse '.repeat(4)}`.slice(0, M.shipFromLine).trim()).join('\n'),
      coupon: { on: true, headline: 'W'.repeat(M.headline), code: 'W'.repeat(M.code), qrUrl: `https://www.ebay.com/usr/x?${'q'.repeat(M.qrUrl - 27)}`, link: `https://ebay.us/${'W'.repeat(M.link - 16)}`, note: 'Wide words '.repeat(8).slice(0, M.note).trim() },
    };
    expect(slipSettingsProblems(big)).toEqual([]);
    expect(slipSettings(big)).toEqual(big);
    for (const order of [SIMPLE, WITH_FEE, BIG]) {
      const pages = layoutSlip(slipFromApi(order), big, { widthOf: measure });
      for (const p of pages) {
        for (const o of texts(p)) {
          const w = measure(o.text, o.size); const left = o.align === 'right' ? o.x - w : o.x;
          expect(o.size, o.text).toBeGreaterThanOrEqual(9);
          expect(left, o.text).toBeGreaterThanOrEqual(SLIP.M - 0.01); expect(left + w, o.text).toBeLessThanOrEqual(SLIP.W - SLIP.M + 0.01);
          expect(topOf(o), o.text).toBeGreaterThanOrEqual(SLIP_TOP - 0.01); expect(bottomOf(o), o.text).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01);
        }
        for (const qr of p.ops.filter((o) => o.t === 'qr')) expect(qr.y + qr.size).toBeLessThanOrEqual(SLIP_BOTTOM + 0.01);
      }
      // nothing of ours is cut: the code, the link, the store link and every ship-from line read back whole
      const joined = (k) => kind(pages, k).map((o) => o.text).join('');
      expect(joined('coupon-code')).toBe(big.coupon.code);
      expect(joined('coupon-link')).toBe(big.coupon.link.replace('https://', ''));
      expect(joined('coupon-headline')).toBe(big.coupon.headline);
      expect(joined('store-url')).toBe(big.storeUrl.replace('https://', ''));
      expect(joined('store')).toBe(big.storeName);
      expect(kind(pages, 'ship-from').map((o) => o.text).join(' ').replace(/\s+/g, '')).toBe(big.shipFrom.replace(/\s+/g, ''));
      expect(kind(pages, 'coupon-note').map((o) => o.text).join(' ')).toBe(big.coupon.note);
      expect(all(pages).join(' ')).not.toContain('...');
      // the order number and date are still printed
      expect(all(pages)).toContain(`Order: ${order.orderId}`); expect(all(pages)).toContain('Order date: Nov 30, 2026');
    }
  });
});

test.describe('Packing slip — QR codes', () => {
  // Draw the modules the way the PDF does, then read them with a QR reader.
  async function readBack(value, boxPt) {
    const m = await qrMatrix(value);
    const place = qrPlace({ x: 100, y: 100, size: boxPt }, m.n);
    const px = place.dots; const quiet = 4 * px; const side = m.n * px + 2 * quiet;
    const lum = new Uint8ClampedArray(side * side).fill(255);
    for (let y = 0; y < m.n; y++) for (let x = 0; x < m.n; x++) if (m.dark(x, y)) for (let dy = 0; dy < px; dy++) for (let dx = 0; dx < px; dx++) lum[(quiet + y * px + dy) * side + quiet + x * px + dx] = 0;
    const text = new Z.QRCodeReader().decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum, side, side)))).getText();
    return { text, place, n: m.n };
  }
  test('whole printer dots per module (≥ 3 at 203 dpi), inside the box, and they read back', async () => {
    for (const D of DENSITIES) {
      const longest = `https://www.ebay.com/usr/x?${'Qz9%'.repeat(80)}`.slice(0, SLIP_LIMITS.qrUrl);   // the longest link the form saves
      for (const [value, box] of [[SLIP_DEFAULTS.storeUrl, D.STORE_QR], [`https://www.ebay.com/str/${'s'.repeat(SLIP_LIMITS.storeUrl - 25)}`, D.STORE_QR], [SLIP_DEFAULTS.coupon.qrUrl, D.COUPON_QR], [longest, D.COUPON_QR]]) {
        const r = await readBack(value, box);
        expect(r.text).toBe(value);
        expect(Number.isInteger(r.place.dots)).toBe(true);
        expect(r.place.dots, `${D.name} ${box}pt, ${r.n} modules`).toBeGreaterThanOrEqual(3);
        expect(r.place.size).toBeLessThanOrEqual(box + 1e-6);
        expect(r.place.x + r.place.size).toBeLessThanOrEqual(100 + box + 0.2);       // right-aligned in its box, on a dot
        expect((r.place.x * 203) / 72).toBeCloseTo(Math.round((r.place.x * 203) / 72), 6);
      }
    }
  });
});

test.describe('Packing slip — the PDF', () => {
  test('one 4 x 6 page per order (two for the long one), bold only, the words readable back', async () => {
    const slips = [SIMPLE, WITH_FEE, BIG].map((o) => slipFromApi(o));
    const { doc, pages } = await packingSlipPdf(slips, SLIP_DEFAULTS, { JsPDF: jsPDF, now: new Date('2026-12-03T15:00:00Z') });
    expect(pages.map((p) => p.order_id)).toEqual(['18-11111-22222', '04-33333-44444', '12-34567-89012', '12-34567-89012']);
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPages().map((p) => p.getSize())).toEqual(Array(4).fill({ width: 288, height: 432 }));
    // bold only: every text op is drawn after the one setFont('helvetica', 'bold'), and nothing in
    // the layout carries another face (jsPDF lists all its built-in fonts in every file, used or not)
    expect(pages.flatMap((p) => p.ops).every((o) => o.font === undefined)).toBe(true);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const read = await pdfjs.getDocument({ data: bytes }).promise;
    const words = [];
    for (let i = 1; i <= read.numPages; i++) words.push((await (await read.getPage(i)).getTextContent()).items.map((x) => x.str).join('\n'));
    expect(words[0]).toContain('SKU: HQ4614-700'); expect(words[0]).toContain('Size: 8.5'); expect(words[0]).toContain('STICKBALLMAN10');
    expect(words[1]).toContain('Size: 8.5W'); expect(words[3]).toContain('(continued)');
    expect(words.join('\n')).not.toMatch(/valid until/i);
    const empty = await packingSlipPdf([], SLIP_DEFAULTS, { JsPDF: jsPDF });
    expect(empty.pages).toHaveLength(1);
  });
});

/* ------------------------------- the endpoint ------------------------------- */
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const q = (text, values) => pool.query(text, values).then((r) => r.rows);
const bearer = (role) => ({ Authorization: `Bearer ${signToken({ uid: `e2e-${role}`, username: `e2e_${role}`, name: `E2E ${role}`, role })}` });

test.describe('Packing slip — /api/ebay/packing-slips', () => {
  test.describe.configure({ mode: 'serial' });
  let before = null;
  // The tests write, damage and DELETE this row. Whatever the database held at the start goes
  // back exactly — value, who saved it, and when (read as TEXT: a JS Date would drop the
  // microseconds) — by upsert, because the row may be gone. If the starting state was never
  // read (`captured` false), teardown touches nothing: "couldn't read" is not "there was no row".
  let captured = false;
  const snapshot = async () => (await q("SELECT value, updated_by, updated_at::text AS updated_at FROM app_settings WHERE key = 'ebay_packing_slip'"))[0] || null;
  const restore = async (row) => {
    if (!row) return q("DELETE FROM app_settings WHERE key = 'ebay_packing_slip'");
    return q(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('ebay_packing_slip', $1, $2, $3::timestamptz)
              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`, [row.value, row.updated_by, row.updated_at]);
  };
  const teardown = async (state, run = restore) => { if (state.captured) await run(state.before); };
  test.beforeAll(async () => { before = await snapshot(); captured = true; });
  test.afterAll(async () => { await teardown({ captured, before }); await pool.end(); });

  test('the spec puts the settings row back as it found it — a customised one, or none', async () => {
    const custom = { value: JSON.stringify({ ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, on: false, code: 'CUSTOM' } }), updated_by: 'Somebody', updated_at: '2026-11-01 12:00:00.123456+00' };
    await restore(custom);
    const held = await snapshot();                                                  // what beforeAll would be holding
    await q("DELETE FROM app_settings WHERE key = 'ebay_packing_slip'");          // what the first-use test does
    await restore(held);                                                            // …and it goes back from the SNAPSHOT
    expect(held.updated_at).toContain('.123456');
    const back = await snapshot();
    expect(back.value).toBe(custom.value); expect(back.updated_by).toBe('Somebody');
    // to the microsecond, compared inside PostgreSQL
    expect((await q("SELECT (updated_at = '2026-11-01 12:00:00.123456+00'::timestamptz) AS same FROM app_settings WHERE key = 'ebay_packing_slip'"))[0].same).toBe(true);
    // a starting state that was never read → teardown writes nothing
    let writes = 0;
    await teardown({ captured: false, before: null }, async () => { writes++; });
    expect(writes).toBe(0);
    await teardown({ captured: true, before: null }, async () => { writes++; });
    expect(writes).toBe(1);
    await restore(null);
    expect(await snapshot()).toBeNull();
    await restore(before);
    expect(await snapshot()).toEqual(before);
  });

  test('PH and admin only; a supplier and the warehouse get nothing', async ({ request }) => {
    expect((await request.get('/api/ebay/packing-slips')).status()).toBe(401);
    for (const role of ['warehouse', 'supplier']) {
      expect((await request.get('/api/ebay/packing-slips', { headers: bearer(role) })).status(), role).toBe(403);
      expect((await request.post('/api/ebay/packing-slips', { headers: bearer(role), data: { orderIds: ['18-11111-22222'] } })).status(), role).toBe(403);
      expect((await request.post('/api/ebay/packing-slips', { headers: bearer(role), data: { settings: { coupon: { on: false } } } })).status(), role).toBe(403);
    }
    const ok = await request.get('/api/ebay/packing-slips', { headers: bearer('ph_team') });
    expect(ok.status()).toBe(200);
    expect((await ok.json()).settings.coupon).toHaveProperty('code');
  });

  test('settings save cleaned and read back; a link that is not a link is refused, nothing saved', async ({ request }) => {
    const headers = bearer('ph_team');
    const v0 = (await (await request.get('/api/ebay/packing-slips', { headers })).json()).version;
    const save = await request.post('/api/ebay/packing-slips', { headers, data: { version: v0, settings: { shipFrom: 'E2E Dock\n1 Test St', coupon: { on: true, headline: 'Extra $5 off', code: 'E2ECODE5', qrUrl: 'https://www.ebay.com/usr/e2e?x=1', link: 'https://ebay.us/e2e', note: 'Only on eBay.' }, hack: 'x' } } });
    expect(save.status()).toBe(200);
    const want = { storeName: 'Stickballman12', storeUrl: SLIP_DEFAULTS.storeUrl, shipFrom: 'E2E Dock\n1 Test St', coupon: { on: true, headline: 'Extra $5 off', code: 'E2ECODE5', qrUrl: 'https://www.ebay.com/usr/e2e?x=1', link: 'https://ebay.us/e2e', note: 'Only on eBay.' } };
    const savedBody = await save.json();
    expect(savedBody.settings).toEqual(want);
    const after = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    expect(after.settings).toEqual(want); expect(after.version).toBe(savedBody.version); expect(after.version).not.toBe(v0);
    // two people had the form open: A switched the coupon off and saved; B (still holding the old
    // version) changes only the address → refused, A's switch-off stays
    const a = await request.post('/api/ebay/packing-slips', { headers, data: { version: after.version, settings: { ...want, coupon: { ...want.coupon, on: false } } } });
    expect(a.status()).toBe(200);
    const b = await request.post('/api/ebay/packing-slips', { headers, data: { version: after.version, settings: { ...want, shipFrom: 'B Dock\n2 Test St' } } });
    expect(b.status()).toBe(409);
    expect((await b.json()).error).toContain('Someone changed the slip settings');
    expect((await request.post('/api/ebay/packing-slips', { headers, data: { settings: want } })).status()).toBe(409);       // no version at all
    const now = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    expect(now.settings.coupon.on).toBe(false); expect(now.settings.shipFrom).toBe('E2E Dock\n1 Test St');
    await request.post('/api/ebay/packing-slips', { headers, data: { version: now.version, settings: want } });
    // the same two saves sent in the SAME instant: the write itself is conditional, so exactly one lands
    for (let round = 0; round < 5; round++) {
      const cur = await (await request.get('/api/ebay/packing-slips', { headers })).json();
      const A1 = { ...want, coupon: { ...want.coupon, on: false, note: `A ${round}` } }; const B1 = { ...want, shipFrom: `B Dock ${round}\n2 Test St` };
      const [ra, rb] = await Promise.all([A1, B1].map((settings) => request.post('/api/ebay/packing-slips', { headers, data: { version: cur.version, settings } })));
      expect([ra.status(), rb.status()].sort(), `round ${round}`).toEqual([200, 409]);
      const winner = ra.status() === 200 ? A1 : B1;
      expect((await (await request.get('/api/ebay/packing-slips', { headers })).json()).settings).toEqual(winner);
    }
    // …and on first use, when there is no row yet
    await q("DELETE FROM app_settings WHERE key = 'ebay_packing_slip'");
    const first = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    const firsts = await Promise.all([{ ...want, shipFrom: 'First A\n1 St' }, { ...want, shipFrom: 'First B\n1 St' }].map((settings) => request.post('/api/ebay/packing-slips', { headers, data: { version: first.version, settings } })));
    expect(firsts.map((r) => r.status()).sort()).toEqual([200, 409]);
    const again = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    await request.post('/api/ebay/packing-slips', { headers, data: { version: again.version, settings: want } });
    expect((await q("SELECT updated_by FROM app_settings WHERE key = 'ebay_packing_slip'"))[0].updated_by).toBe('E2E ph_team');
    const withCoupon = (c) => ({ ...want, coupon: { ...want.coupon, ...c } });
    for (const bad of [withCoupon({ qrUrl: 'javascript:alert(1)' }), withCoupon({ link: 'ebay.us/abc' }), withCoupon({ code: 'W'.repeat(40) }), { ...want, shipFrom: 'a\nb\nc\nd\ne\nf\ng' },
      withCoupon({ on: 'false' }), { ...want, coupon: 'corrupt' }, { coupon: { on: false } }, { shipFrom: 'Dock', coupon: { on: true } }, withCoupon({ link: 'https://ebay.us:7FfXI0' }), withCoupon({ qrUrl: 'https://ebay.us:7FfXI0' })]) {
      const r = await request.post('/api/ebay/packing-slips', { headers, data: { settings: bad, version: 'whatever' } });
      expect(r.status()).toBe(400);
      expect((await r.json()).error).toMatch(/must start with http|at most|Settings are incomplete|check it for a typo/);
    }
    for (const bad of [null, [], 'x']) expect((await request.post('/api/ebay/packing-slips', { headers, data: { settings: bad } })).status()).toBe(400);
    expect((await (await request.get('/api/ebay/packing-slips', { headers })).json()).settings).toEqual(want);     // refusals changed nothing
  });

  test('a saved value that can’t be read is NOT treated as “never saved”: no slips until somebody saves the form', async ({ request }) => {
    const headers = bearer('ph_team');
    for (const junk of ['{not json', '"a string"', '[1,2]', '', '{}', '{"coupon":"corrupt"}', '{"coupon":false}', JSON.stringify({ ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, on: 'false' } })]) {
      await q("UPDATE app_settings SET value = $1 WHERE key = 'ebay_packing_slip'", [junk]);
      const g = await (await request.get('/api/ebay/packing-slips', { headers })).json();
      expect(g.damaged, junk).toBe(true);
      const r = await request.post('/api/ebay/packing-slips', { headers, data: { orderIds: ['18-11111-22222'] } });
      expect(r.status(), junk).toBe(409);
      expect((await r.json()).error).toContain('saved slip settings can’t be read');
    }
    // a coupon somebody switched off stays off when read back (never the default "on")
    // the form can still be opened and saved over a damaged value (that is the repair)
    const dmg = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    expect((await request.post('/api/ebay/packing-slips', { headers, data: { version: dmg.version, settings: { ...SLIP_DEFAULTS, coupon: { ...SLIP_DEFAULTS.coupon, on: false } } } })).status()).toBe(200);
    const g = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    expect(g.damaged).toBe(false); expect(g.settings.coupon.on).toBe(false);
    // never saved at all → the starting values, not damaged
    await q("DELETE FROM app_settings WHERE key = 'ebay_packing_slip'");
    const fresh = await (await request.get('/api/ebay/packing-slips', { headers })).json();
    expect(fresh).toMatchObject({ damaged: false, settings: SLIP_DEFAULTS });
  });

  test('the order list is checked before eBay is asked: none, too many, not an order number', async ({ request }) => {
    const headers = bearer('ph_team');
    const post = (orderIds) => request.post('/api/ebay/packing-slips', { headers, data: { orderIds } });
    let r = await post([]); expect(r.status()).toBe(400); expect((await r.json()).error).toBe('Tick at least one order.');
    r = await post('18-11111-22222'); expect(r.status()).toBe(400);
    r = await post(Array.from({ length: MAX_SLIPS + 1 }, (_, i) => `18-11111-${String(10000 + i)}`)); expect(r.status()).toBe(400); expect((await r.json()).error).toContain(`At most ${MAX_SLIPS}`);
    r = await post(['18-11111-22222', '../../etc/passwd']); expect(r.status()).toBe(400); expect((await r.json()).error).toContain('not an eBay order number');
    r = await post(['x,y&filter=1']); expect(r.status()).toBe(400);
    expect((await request.put('/api/ebay/packing-slips', { headers, data: {} })).status()).toBe(405);
  });
});

test.describe('Packing slip — reading the orders from eBay (offline transport)', () => {
  const ids = (n) => Array.from({ length: n }, (_, i) => `18-11111-${String(10000 + i)}`);
  test('one getOrder per order with TAX_BREAKDOWN; a 404 is “missing”, the rest still come back, in the order asked', async () => {
    const paths = [];
    const got = await fetchEbayOrdersByIds(['18-11111-22222', '04-33333-44444', 'not an id', '18-11111-22222', '99-99999-99999'], { get: async (path) => {
      paths.push(path);
      if (path.includes('99-99999-99999')) throw Object.assign(new Error('eBay order: not found'), { status: 404 });
      return path.includes('04-33333-44444') ? WITH_FEE : SIMPLE;
    } });
    expect(paths.sort()).toEqual(['/sell/fulfillment/v1/order/04-33333-44444?fieldGroups=TAX_BREAKDOWN', '/sell/fulfillment/v1/order/18-11111-22222?fieldGroups=TAX_BREAKDOWN', '/sell/fulfillment/v1/order/99-99999-99999?fieldGroups=TAX_BREAKDOWN']);
    expect(got.orders.map((o) => o.orderId)).toEqual(['18-11111-22222', '04-33333-44444']);
    expect(got.missing).toEqual(['99-99999-99999']);
    // the fee-bearing answer through the real mapper
    expect(slipFromApi(got.orders[1]).rows).toContainEqual(['Retail delivery fees', 31]);
  });
  test('a refusal fails the batch and no further order is asked for', async () => {
    let started = 0;
    const run = fetchEbayOrdersByIds(ids(100), { get: async (path) => {
      started++;
      await new Promise((r) => setTimeout(r, path.endsWith('10000?fieldGroups=TAX_BREAKDOWN') ? 5 : 30));
      if (path.includes('18-11111-10000')) throw Object.assign(new Error('eBay order: HTTP 429'), { status: 429 });
      return { orderId: path.split('/').pop().split('?')[0] };
    } });
    await expect(run).rejects.toThrow('HTTP 429');
    expect(started).toBe(6);                                   // the six in flight; none of the other 94
    await new Promise((r) => setTimeout(r, 120));
    expect(started).toBe(6);
  });
});

/* ------------------------------- the Orders tab ------------------------------- */
const NOW = new Date('2026-12-01T03:30:00.000Z');          // 10:30 pm Nov 30 EST = 11:30 am Dec 1 in Manila
const STATUS = { ok: true, configured: true, missing: [], secrets: true, connected: true, canMarket: true, canOrders: true, canFinances: true, user: 'stickballman12', pull: { state: 'done', listings: 0, rows: 0 } };
function tabOrders() {
  const iso = (ms) => new Date(NOW.getTime() + ms).toISOString();
  return [SIMPLE, WITH_FEE, BIG].map((o, i) => ({ ...orderFromApi(o), ship_by: iso((i + 1) * 86400_000), fulfillments: [], lines: orderFromApi(o).lines.map((l) => ({ ...l, image_url: null })) }))
    .concat([{ ...orderFromApi(apiOrder('44-44444-44444', 'gone', addr('X', '1', '', 'Y', 'NY', '1', ''), [{ title: 'Cancelled shoe (AA0000-000)', sku: '9', size: '8', qty: 1, price: 10 }], { cancelled: true })), fulfillments: [] }]);
}
async function readPdf(dl) {
  const bytes = fs.readFileSync(await dl.path());
  const doc = await PDFDocument.load(bytes);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) pages.push((await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join('\n'));
  return { count: doc.getPageCount(), sizes: doc.getPages().map((p) => p.getSize()), pages };
}

test.describe('Packing slip — the eBay Orders tab', () => {
  test.use({ timezoneId: 'Asia/Manila' });

  async function open(page, onSlips) {
    await page.clock.setFixedTime(NOW);
    await page.route('**/api/ebay/status', (r) => r.fulfill({ json: STATUS }));
    await page.route('**/api/ebay/pull', (r) => r.fulfill({ json: { ok: true, rows: [] } }));
    await page.route('**/api/ebay/orders**', (r) => r.fulfill({ json: { ok: true, orders: tabOrders(), canOrders: true, connected: true, sync: { state: 'done', lastOrdersAt: NOW.toISOString(), finishedAt: NOW.toISOString(), by: 'auto' } } }));
    await page.route('**/api/ebay/packing-slips', onSlips);
    await loginAs(page, 'ph_team');
    await page.goto('/ph/ebay-listings?tab=orders');
    await expect(page.locator('.ebo-table tbody tr')).toHaveCount(4);
  }

  test('tick orders → Download packing slips → a 4 x 6 PDF, one order per page, named by the EST day', async ({ page }) => {
    const asked = [];
    await open(page, (r) => {
      const body = r.request().postDataJSON();
      asked.push(body);
      const by = new Map([SIMPLE, WITH_FEE, BIG].map((o) => [o.orderId, slipFromApi(o)]));
      return r.fulfill({ json: { ok: true, slips: body.orderIds.map((id) => by.get(id)).filter(Boolean), missing: [], settings: SLIP_DEFAULTS } });
    });
    const bar = page.locator('[data-slip-bar]');
    const download = bar.getByRole('button', { name: /Download packing slips/ });
    await expect(download).toBeDisabled();
    await expect(bar.locator('[data-slip-count]')).toHaveText('Tick orders to make their packing slips');
    await page.getByLabel('Pick order 04-33333-44444').check();
    await page.getByLabel('Pick order 18-11111-22222').check();
    await expect(download).toHaveText('Download packing slips (2)');
    const [dl] = await Promise.all([page.waitForEvent('download'), download.click()]);
    expect(dl.suggestedFilename()).toBe('packing-slips-ebay-2026-11-30.pdf');     // the EST day, not Manila's Dec 1
    expect(asked).toHaveLength(1);
    // sent in the table's order as shown, whatever order the boxes were ticked in (04-… was ticked second)
    const shown = (await page.locator('.ebo-table tbody tr').allInnerTexts()).map((t) => (t.match(/\d\d-\d{5}-\d{5}/) || [])[0]);
    expect(asked[0].orderIds).toEqual(shown.filter((id) => ['04-33333-44444', '18-11111-22222'].includes(id)));
    expect(shown.indexOf('18-11111-22222')).toBeLessThan(shown.indexOf('04-33333-44444'));
    const pdf = await readPdf(dl);
    expect(pdf.count).toBe(2);
    expect(pdf.sizes).toEqual([{ width: 288, height: 432 }, { width: 288, height: 432 }]);
    expect(pdf.pages[0]).toContain('18-11111-22222'); expect(pdf.pages[1]).toContain('04-33333-44444');       // the PDF follows it
    const one = pdf.pages.find((p) => p.includes('18-11111-22222'));
    for (const w of ['PACKING SLIP', 'Pat Example', 'Pomfret Center, CT, 06259-2012', 'SKU: HQ4614-700', 'Size: 8.5', '$88.22', 'Extra $10 off', 'STICKBALLMAN10']) expect(one, w).toContain(w);
    expect(pdf.pages.join('\n')).not.toMatch(/valid until/i);
    await expect(bar.getByRole('status')).toContainText('2 slips made.');
    await expect(bar.getByRole('alert')).toHaveCount(0);
    // the pick list is still there, untouched
    await expect(page.locator('[data-pick-bar="ebay"]').getByRole('button', { name: 'Download pick list (2)' })).toBeEnabled();
  });

  test('an order eBay does not return is named; a refusal says nothing was made', async ({ page }) => {
    let mode = 'missing';
    await open(page, (r) => (mode === 'none' ? r.fulfill({ json: { ok: true, slips: [], missing: ['18-11111-22222', '04-33333-44444'], settings: SLIP_DEFAULTS } }) : mode === 'missing'
      ? r.fulfill({ json: { ok: true, slips: [slipFromApi(SIMPLE)], missing: ['04-33333-44444'], settings: slipSettings({ coupon: { on: false } }) } })
      : r.fulfill({ status: 502, json: { ok: false, error: 'eBay didn’t hand over the orders (HTTP 500). Nothing was made — try again.' } })));
    const bar = page.locator('[data-slip-bar]');
    await page.getByLabel('Pick order 18-11111-22222').check();
    await page.getByLabel('Pick order 04-33333-44444').check();
    const [dl] = await Promise.all([page.waitForEvent('download'), bar.getByRole('button', { name: /Download packing slips/ }).click()]);
    expect((await readPdf(dl)).count).toBe(1);
    await expect(bar.getByRole('status')).toContainText('1 slip made — no coupon on them (it is switched off). eBay did not return 1: 04-33333-44444.');
    mode = 'none';
    await bar.getByRole('button', { name: /Download packing slips/ }).click();
    await expect(bar.getByRole('alert')).toContainText('eBay returned none of those orders (18-11111-22222, 04-33333-44444). Nothing was made.');
    mode = 'fail';
    let downloads = 0; page.on('download', () => { downloads++; });
    await bar.getByRole('button', { name: /Download packing slips/ }).click();
    await expect(bar.getByRole('alert')).toContainText('Nothing was made');
    expect(downloads).toBe(0);
  });

  test('a long order says it takes two pages; a slip to look at is named in red', async ({ page }) => {
    const odd = slipFromApi({ ...SIMPLE, pricingSummary: { ...SIMPLE.pricingSummary, total: $(79.5) }, fulfillmentStartInstructions: [] });
    await open(page, (r) => r.fulfill({ json: { ok: true, slips: [odd, slipFromApi(BIG)], missing: [], settings: SLIP_DEFAULTS } }));
    const bar = page.locator('[data-slip-bar]');
    await page.getByLabel('Pick order 18-11111-22222').check();
    await page.getByLabel('Pick order 12-34567-89012').check();
    const [dl] = await Promise.all([page.waitForEvent('download'), bar.getByRole('button', { name: /Download packing slips/ }).click()]);
    const pdf = await readPdf(dl);
    expect(pdf.count).toBe(3);
    expect(pdf.pages[0]).toContain('CHECK ADDRESS ON EBAY');
    await expect(bar.getByRole('status')).toContainText('2 slips made. 3 pages in the PDF — more than one for: 12-34567-89012 (2 pages).');
    await expect(bar.getByRole('alert')).toContainText('Check this slip — 18-11111-22222: eBay sent no full name and street — check the address on eBay; our rows add up to $88.22, eBay’s order total is $79.50');
  });

  test('a shoe with no SKU / size: the page asks first, prints what is typed, and makes nothing if the form is closed', async ({ page }) => {
    const gap = { ...SIMPLE, lineItems: [{ ...SIMPLE.lineItems[0], title: 'Jordan Tatum 4 Bruce Lee', sku: null, variationAspects: [] }] };
    await open(page, (r) => r.fulfill({ json: { ok: true, slips: [slipFromApi(gap), slipFromApi(WITH_FEE)], missing: [], settings: SLIP_DEFAULTS, copyFailed: false } }));
    const bar = page.locator('[data-slip-bar]');
    await page.getByLabel('Pick order 18-11111-22222').check();
    await page.getByLabel('Pick order 04-33333-44444').check();
    let downloads = 0; page.on('download', () => { downloads++; });
    await bar.getByRole('button', { name: /Download packing slips/ }).click();
    const form = page.getByRole('dialog');
    await expect(form).toContainText('Fill in what’s missing');
    await expect(form).toContainText('1 shoe has no SKU or size');
    await expect(form.locator('input')).toHaveCount(2);                       // the one shoe's SKU and size; the complete order asks nothing
    expect(downloads).toBe(0);
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);
    await expect(bar.getByRole('status')).toContainText('No slips were made');
    expect(downloads).toBe(0);
    // again, typing the SKU and leaving the size empty
    await bar.getByRole('button', { name: /Download packing slips/ }).click();
    await form.getByLabel(/^SKU — 18-11111-22222/).fill('HQ4614-700');
    const [dl] = await Promise.all([page.waitForEvent('download'), form.getByRole('button', { name: 'Make 2 slips' }).click()]);
    await expect(form).toHaveCount(0);
    const pdf = await readPdf(dl);
    expect(pdf.count).toBe(2);
    expect(pdf.pages[0]).toContain('SKU: HQ4614-700'); expect(pdf.pages[0]).toContain('Size: -');
    await expect(bar.getByRole('status')).toContainText('2 slips made.');
    await expect(bar.getByRole('alert')).toContainText('18-11111-22222: no size for “Jordan Tatum 4 Bruce Lee” (SKU HQ4614-700) — write it on the slip.');
  });

  test('Shopify unreadable: the listing number comes pre-filled — left as it is stays flagged, emptied prints “-”, unprintable is refused', async ({ page }) => {
    const plain = { ...SIMPLE, lineItems: [{ ...SIMPLE.lineItems[0], title: 'Jordan Tatum 4 Bruce Lee', sku: '10077481' }] };
    await open(page, (r) => r.fulfill({ json: { ok: true, slips: [slipFromApi(plain, new Map(), { copyFailed: true })], missing: [], settings: SLIP_DEFAULTS, copyFailed: true } }));
    const bar = page.locator('[data-slip-bar]'); const form = page.getByRole('dialog');
    const sku = form.getByLabel(/^SKU — 18-11111-22222/);
    await page.getByLabel('Pick order 18-11111-22222').check();
    const run = async (fillWith) => {
      await bar.getByRole('button', { name: /Download packing slips/ }).click();
      await expect(form).toContainText('Shopify’s listings couldn’t be read just now');
      await expect(sku).toHaveValue('10077481');
      if (fillWith !== undefined) await sku.fill(fillWith);
      const [dl] = await Promise.all([page.waitForEvent('download'), form.getByRole('button', { name: 'Make 1 slip' }).click()]);
      return (await readPdf(dl)).pages[0];
    };
    expect(await run()).toContain('SKU: 10077481');                                                    // untouched
    await expect(bar.getByRole('alert')).toContainText('is the listing’s own number (10077481) — check it');
    expect(await run('')).toContain('SKU: -');                                                         // emptied
    await expect(bar.getByRole('alert')).toContainText('no SKU for “Jordan Tatum 4 Bruce Lee” (size 8.5)');
    expect(await run('HQ4614\u2011700')).toContain('SKU: HQ4614-700');                                 // replaced (pasted with a non-breaking hyphen)
    await expect(bar.getByRole('alert')).toHaveCount(0);
    // something the printer can't print is refused in the form — no download
    await bar.getByRole('button', { name: /Download packing slips/ }).click();
    await sku.fill('コード');
    let downloads = 0; page.on('download', () => { downloads++; });
    await form.getByRole('button', { name: 'Make 1 slip' }).click();
    await expect(form).toContainText('has characters the label printer can’t print');
    expect(downloads).toBe(0);
  });

  test('Coupon & slip settings: the form shows what is saved and posts the change', async ({ page }) => {
    let saved = null;
    await open(page, (r) => {
      if (r.request().method() === 'GET') return r.fulfill({ json: { ok: true, settings: SLIP_DEFAULTS, damaged: false, version: 'v-123' } });
      saved = r.request().postDataJSON();
      return r.fulfill({ json: { ok: true, settings: slipSettings(saved.settings) } });
    });
    const bar = page.locator('[data-slip-bar]');
    await bar.getByRole('button', { name: 'Coupon & slip settings' }).click();
    const form = page.getByRole('dialog');
    await expect(form.getByLabel('Coupon code')).toHaveValue('STICKBALLMAN10');
    await expect(form).not.toContainText(/valid until:/i);
    await form.getByLabel('Coupon code').fill('STICKBALLMAN15');
    await form.getByLabel('Headline').fill('Extra $15 off');
    await form.getByLabel('Print the coupon').selectOption('no');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    expect(saved.settings.coupon).toMatchObject({ on: false, code: 'STICKBALLMAN15', headline: 'Extra $15 off', qrUrl: SLIP_DEFAULTS.coupon.qrUrl });
    expect(saved.settings.shipFrom).toBe(SLIP_DEFAULTS.shipFrom);
    expect(saved.version).toBe('v-123');                              // the version the form opened with goes back
    await expect(bar.getByRole('status')).toContainText('Slip settings saved');
  });

  test('on a phone the strip fits; nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, (r) => r.fulfill({ json: { ok: true, settings: SLIP_DEFAULTS } }));
    await expect(page.locator('[data-slip-bar]').getByRole('button', { name: /Download packing slips/ })).toBeVisible();
    const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 6).map((el) => `${el.tagName}.${el.className} ${Math.round(el.getBoundingClientRect().right)}`));
    expect(wide).toEqual([]);
  });
});
