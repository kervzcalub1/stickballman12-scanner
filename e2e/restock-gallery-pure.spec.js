// Low Stock gallery — the rules, with no browser and no database
// (docs/context/restock.md → "Low Stock gallery for suppliers").
//   npx playwright test -c playwright.pure.config.js e2e/restock-gallery-pure.spec.js
import { test, expect } from '@playwright/test';
import { GALLERY_WINDOWS, GALLERY_DEFAULT, galleryDays, wholeWindows, windowCounts, galleryCards, galleryMatch } from '../src/lib/restockGallery.js';

const job = (style, more = {}) => ({ style, codes: [style.replace(/[^A-Z0-9]/gi, '').toUpperCase()], name: `Shoe ${style}`, image: `https://img/${style}.jpg`, state: 'low', good: true, covered: false, sold: 10, stock: 4, sizes: [], ...more });

test('the windows on offer are 90, 60, 30, 15 and 7 days, and 30 is the one used when none is asked for', () => {
  expect(GALLERY_WINDOWS).toEqual([90, 60, 30, 15, 7]);
  expect(GALLERY_DEFAULT).toBe(30);
  expect(galleryDays('7')).toBe(7); expect(galleryDays(90)).toBe(90);
  for (const bad of ['', null, '45', 'abc', '0', '-7']) expect(galleryDays(bad)).toBe(30);
});

test('a sales read that was cut short keeps only the windows it holds in full', () => {
  const from = { 7: '2026-12-17', 15: '2026-12-09', 30: '2026-11-24', 60: '2026-10-25', 90: '2026-09-25' };
  expect(wholeWindows({ truncated: false, complete: true, oldestDay: '2026-09-25', from })).toEqual([7, 15, 30, 60, 90]);
  // Stopped inside Oct 30: the 60-day window (from Oct 25) is missing days; 30 and shorter are whole.
  expect(wholeWindows({ truncated: true, complete: false, oldestDay: '2026-10-30', from })).toEqual([7, 15, 30]);
  // The day it stopped ON may be half-read: a window that starts that day is not counted whole.
  expect(wholeWindows({ truncated: true, complete: false, oldestDay: '2026-11-24', from })).toEqual([7, 15]);
  // Unreadable to an unknown point: nothing is sure.
  expect(wholeWindows({ truncated: false, complete: false, oldestDay: '2026-12-01', from })).toEqual([]);
  expect(wholeWindows({ truncated: true, complete: false, oldestDay: null, from })).toEqual([]);
  // An order or its lines missing somewhere in what was read can be inside any window: none is offered.
  expect(wholeWindows({ truncated: true, complete: false, oldestDay: '2026-10-30', from, unreadable: true })).toEqual([]);
});

test('sales are counted per shoe key, and two spellings of one code are one shoe', () => {
  const m = windowCounts([
    { style_id: 'IF4396-103', win: { 7: 2, 30: 9, 90: 20 } },
    { style_id: 'if4396 103', win: { 7: 1, 15: 1, 30: 1, 60: 1, 90: 1 } },
    { style_id: 'KJ7895', win: {} },
  ]);
  expect(m.get('IF4396103')).toEqual({ 90: 21, 60: 1, 30: 10, 15: 1, 7: 3 });
  expect(m.get('KJ7895')).toEqual({ 90: 0, 60: 0, 30: 0, 15: 0, 7: 0 });
});

test('cards: only uncovered low or sold-out good sellers, the most sold in the chosen window first, and no number leaves', () => {
  const rows = [
    job('AA1111-100'), job('BB2222-200', { state: 'sold_out' }), job('CC3333-300', { state: 'sizes_out' }),
    job('DD4444-400', { covered: true }), job('EE5555-500', { good: false }), job('FF6666-600', { state: 'ok' }),
    // One shoe under two codes: its sales are the sum over both.
    job('GG7777-700/HH8888-800', { codes: ['GG7777700', 'HH8888800'], sizes: [{ size: '9', out: true, suggest: 2 }, { size: '10', out: false, suggest: 1 }, { size: '11', out: false, suggest: 0 }, { size: '', out: true, suggest: 3 }] }),
  ];
  const counts = new Map([
    ['AA1111100', { 7: 9, 30: 12 }], ['BB2222200', { 7: 1, 30: 40 }], ['CC3333300', { 7: 0, 30: 12 }],
    ['GG7777700', { 7: 3, 30: 5 }], ['HH8888800', { 7: 4, 30: 20 }], ['DD4444400', { 7: 99, 30: 99 }],
  ]);
  const by30 = galleryCards(rows, counts, 30);
  expect(by30.map((c) => c.style)).toEqual(['BB2222-200', 'GG7777-700/HH8888-800', 'AA1111-100', 'CC3333-300']);   // 40, 25, 12, 12 (low before sizes out)
  expect(by30.map((c) => c.rank)).toEqual([1, 2, 3, 4]);
  expect(galleryCards(rows, counts, 7).map((c) => c.style)).toEqual(['AA1111-100', 'GG7777-700/HH8888-800', 'BB2222-200', 'CC3333-300']);   // 9, 7, 1, 0
  const two = by30[1];
  expect(two.sizes).toEqual(['9', '10']);                    // out, or a pair to buy; never the no-size bucket
  expect(two.label).toBe('Low stock');
  // What a supplier may see: no stock, sales, cost or pairs-on-the-way number.
  for (const c of by30) expect(Object.keys(c).sort()).toEqual(['image', 'label', 'name', 'rank', 'sells', 'sizes', 'state', 'style']);
  expect(by30[3].sells).toBe(true); expect(galleryCards(rows, counts, 7)[3].sells).toBe(false);
  // The plain stock photo from our catalogue comes before the list's own (Shopify) picture — under any of the shoe's codes.
  const withPhotos = galleryCards(rows, counts, 30, new Map([['HH8888800', 'https://stock/hh.jpg']]));
  expect(withPhotos[1].image).toBe('https://stock/hh.jpg'); expect(withPhotos[0].image).toBe('https://img/BB2222-200.jpg');
  // No saved numbers for the window: the list's own count orders them.
  expect(galleryCards([job('AA1111-100', { sold: 3 }), job('BB2222-200', { sold: 8 })], null, 30).map((c) => c.style)).toEqual(['BB2222-200', 'AA1111-100']);
});

test('the search matches the name or any part of the style code, however it is typed', () => {
  const c = { name: "Air Jordan 3 Retro 'World’s Best Dad'", style: 'IF4396-103' };
  for (const q of ['', 'jordan 3', 'IF4396', 'if4396103', '4396-1', "world’s best"]) expect(galleryMatch(c, q)).toBe(true);
  for (const q of ['dunk', 'IF4397']) expect(galleryMatch(c, q)).toBe(false);
});
