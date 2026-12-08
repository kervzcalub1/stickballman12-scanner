// The order number off a receipt, and the buying request finding the shop's email by it without
// being asked (docs/context/buy-cart.md → "The receipt finds its own email").
import { test, expect } from '@playwright/test';
import { orderNumberFromText, cleanOrderNumber } from '../src/lib/receiptOrderNumber.js';
import { parseReceipt } from '../src/lib/receiptParse.js';

test.describe('the order number printed on a receipt', () => {
  test('only a labelled number counts', () => {
    expect(orderNumberFromText('NIKE FACTORY STORE\nOrder Number: T09000000CY7BE8\nTotal 120.00')).toBe('T09000000CY7BE8');
    expect(orderNumberFromText('Thank you!\nOrder #SP2515272\nSubtotal $100')).toBe('SP2515272');
    expect(orderNumberFromText('Order No. 4467-889123')).toBe('4467-889123');
    expect(orderNumberFromText('Trans: 0098123  Store: 1234  Reg: 02')).toBe('0098123');
    expect(orderNumberFromText('Transaction ID 55120077\nOrder Number: W1234567')).toBe('W1234567');   // the order number wins
    expect(orderNumberFromText('Confirmation #: ABC-99887')).toBe('ABC-99887');
  });
  test('words after "order", dates, short numbers and bare digits are not order numbers', () => {
    expect(orderNumberFromText('Order total: 120.00\nOrder date: 12-08-2026\nOrder summary')).toBeNull();
    expect(orderNumberFromText('Store 1234\n196478217290\n(717) 368-3333')).toBeNull();
    expect(orderNumberFromText('Order #12')).toBeNull();
    expect(cleanOrderNumber('SUMMARY')).toBeNull();
    expect(cleanOrderNumber('2026-12-08')).toBeNull();
    expect(cleanOrderNumber(' #w1234567. ')).toBe('W1234567');
    expect(cleanOrderNumber(null)).toBeNull();
  });
  test('both text readers hand it back: the paste format (ORDER | …) and plain receipt text', () => {
    const fmt = parseReceipt('ITEM | Shoe | SKU: DD1391-100 | UPC: | SIZE: 9 | QTY: 1 | PRICE: 15.00\nTOTAL | 15.00\nORDER | W998877');
    expect(fmt.orderNumber).toBe('W998877');
    expect(fmt.rows).toHaveLength(1);
    expect(parseReceipt('Order Number: W998877\nDD1391-100 Size 9 1 @ 15.00  15.00\nTotal 15.00').orderNumber).toBe('W998877');
    expect(parseReceipt('ITEM | Shoe | SKU: DD1391-100 | UPC: | SIZE: 9 | QTY: 1 | PRICE: 15.00').orderNumber).toBeNull();
  });
});
