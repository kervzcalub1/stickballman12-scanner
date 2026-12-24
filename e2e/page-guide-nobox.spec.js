// The "?" guide on Locate Shoe and the No Box pages (hub, Box swap, Print box labels)
// (docs/context/page-guide.md). Pure rules first, then a browser pass on each page.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { LOCATE_HELP, locateHelpKey, locateTour } from '../src/lib/help/locateShoe.js';
import { BOX_SWAP_HELP, boxSwapHelpKey, boxSwapTour } from '../src/lib/help/boxSwap.js';
import { NO_BOX_HELP, noBoxHelpKey, noBoxTour, NO_BOX_HUB_HELP, noBoxHubTour } from '../src/lib/help/noBox.js';

const sentence = (t) => /[.?!”]$/.test(t);
function checkTexts(HELP, tour) {
  for (const [k, h] of Object.entries(HELP)) {
    expect(['ok', 'warn', 'stop'], k).toContain(h.tone);
    expect(h.title && h.why && h.steps.length > 0, k).toBeTruthy();
    for (const t of [h.title, h.why, ...h.steps, ...(h.tip ? [h.tip] : [])]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    const steps = tour(k);
    expect(steps.length, k).toBeGreaterThan(0);
    expect(new Set(steps.map((x) => x.sel)).size, k).toBe(steps.length);
    for (const x of steps) {
      expect(typeof x.sel === 'string' && x.sel.length > 0 && x.hl && x.title && x.points.length > 0, `${k}: ${x.sel}`).toBeTruthy();
      for (const t of [x.title, ...x.points]) expect(sentence(t), `${k}: ${t}`).toBeTruthy();
    }
  }
}

test('locate shoe guide: the key follows the screen, in priority order', () => {
  expect(locateHelpKey({})).toBe('start');
  expect(locateHelpKey({ countsError: true })).toBe('counts_error');
  expect(locateHelpKey({ camera: true, searching: true })).toBe('camera');
  expect(locateHelpKey({ searching: true, hasResults: true, found: 3 })).toBe('searching');
  expect(locateHelpKey({ error: true, at: 'manheim' })).toBe('search_error');
  const r = { hasResults: true, at: 'manheim' };   // results hide the open location
  expect(locateHelpKey({ ...r, found: 0 })).toBe('none');
  expect(locateHelpKey({ ...r, found: 0, stickerNote: true })).toBe('sticker_none');
  expect(locateHelpKey({ ...r, found: 500, shoes: 9, capped: true })).toBe('capped');
  expect(locateHelpKey({ ...r, found: 4, shoes: 2 })).toBe('results_many');
  expect(locateHelpKey({ ...r, found: 4, shoes: 1 })).toBe('results_one');
  const l = { at: 'manheim', hasList: true, listCount: 5 };
  expect(locateHelpKey(l)).toBe('list');
  expect(locateHelpKey({ at: 'manheim' })).toBe('list_loading');
  expect(locateHelpKey({ at: 'gone', listError: true })).toBe('list_error');
  expect(locateHelpKey({ ...l, listCount: 0, narrowed: true })).toBe('list_empty');
  expect(locateHelpKey({ ...l, narrowed: true })).toBe('list_narrowed');
  expect(locateHelpKey({ ...l, at: '__unknown' })).toBe('unknown_open');
  expect(locateHelpKey({ ...l, at: '__none' })).toBe('unmatched_open');
});

test('box swap guide: the key follows the screen, in priority order', () => {
  const s = { hasRows: true, total: 4, shown: 3 };
  expect(boxSwapHelpKey(s)).toBe('ready');
  expect(boxSwapHelpKey({})).toBe('loading');
  expect(boxSwapHelpKey({ loadError: true })).toBe('load_error');
  expect(boxSwapHelpKey({ ...s, camera: true, problem: true })).toBe('camera');
  expect(boxSwapHelpKey({ ...s, problem: true, target: true })).toBe('problem');   // read the refusal first
  expect(boxSwapHelpKey({ ...s, target: true, filter: true })).toBe('target');
  expect(boxSwapHelpKey({ ...s, total: 0, shown: 0 })).toBe('empty');
  expect(boxSwapHelpKey({ ...s, filter: true })).toBe('narrowed');
  expect(boxSwapHelpKey({ ...s, filter: true, shown: 0 })).toBe('narrowed_none');
});

test('no box guide: the key follows the screen, in priority order', () => {
  const s = { hasRows: true, count: 6, canEdit: true };
  expect(noBoxHelpKey(s)).toBe('ready');
  expect(noBoxHelpKey({})).toBe('loading');
  expect(noBoxHelpKey({ loadError: true })).toBe('load_error');
  expect(noBoxHelpKey({ ...s, error: true, hidden: 3 })).toBe('error');
  expect(noBoxHelpKey({ ...s, count: 0, hidden: 3 })).toBe('empty_dates');
  expect(noBoxHelpKey({ ...s, count: 0 })).toBe('empty_dates');          // the rest of the queue is not known to be empty
  expect(noBoxHelpKey({ ...s, count: 0, queueEmpty: true })).toBe('empty');
  expect(noBoxHelpKey({ ...s, canEdit: false, hidden: 3 })).toBe('view_only');
  expect(noBoxHelpKey({ ...s, hidden: 3 })).toBe('hidden');
});

test('all four guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(LOCATE_HELP, locateTour);
  checkTexts(BOX_SWAP_HELP, boxSwapTour);
  checkTexts(NO_BOX_HELP, noBoxTour);
  checkTexts(NO_BOX_HUB_HELP, noBoxHubTour);
  expect(boxSwapTour('target')[0].hl).toBe('Next sticker goes on');
  expect(noBoxTour('hidden')[0].hl).toBe('Pairs on other dates');
});

test('the "?" on Locate Shoe follows the screen: tiles → a search with no match → a sticker with no pair → a bad location', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/locations');
  const fab = page.getByTestId('page-guide');
  await expect(page.getByTestId('locate-tiles')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'start');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('Scan a sticker here, or type words.');
  await page.keyboard.press('Escape');

  await page.getByTestId('locate-input').fill('zzz-no-such-shoe-zzz');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('locate-none')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'none');

  // A sticker that no pair wears: the page says what the sticker is, not just "no match".
  await page.getByTestId('locate-input').fill('SBM-990101-999999');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('locate-sticker-note')).toContainText('No pair wears the sticker');
  await expect(fab).toHaveAttribute('data-help', 'sticker_none');

  // A location that is not saved: said in words with a way back, never "Loading…" for ever.
  await page.goto('/locations?at=zz_not_a_saved_place');
  await expect(page.getByTestId('locate-list-error')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'list_error');
  await page.getByTestId('locate-list-error').getByRole('button', { name: '← All locations' }).click();
  await expect(page.getByTestId('locate-tiles')).toBeVisible();
});

test('the "?" on the No Box pages: the two cards, Box swap, and the queue', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/no-box');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'ready');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('This card opens the Box swap page.');
  await page.keyboard.press('Escape');

  await page.goto('/no-box/box-swap');
  await expect(page.locator('.boxswap-head')).toBeVisible();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(ready|empty)$/);
  // A sticker scanned before a shoe is picked: refused in words, and the "?" turns to it.
  await page.getByTestId('boxswap-input').fill('SBM-990101-999998');
  await page.keyboard.press('Enter');
  await expect(page.locator('.scan-flash')).toContainText('Scan the shoe first');
  await expect(fab).toHaveAttribute('data-help', 'problem');
  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('SBM-990101-999997');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.locator('.scan-flash')).toContainText('that scan was not taken');

  // The queue cannot be read: said with a way to try again.
  await page.route('**/api/items/no-box*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }));
  await page.goto('/no-box/print-box-labels');
  await expect(page.getByTestId('nobox-load-error')).toContainText('could not be loaded');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/items/no-box*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('nobox-load-error')).toHaveCount(0);
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(ready|empty|empty_dates|hidden)$/);
  // Every date, kept in the address.
  await page.goto('/no-box/print-box-labels?all=1');
  await expect(page.getByTestId('nobox-all-dates')).toBeVisible();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(ready|empty)$/);
});
