// The "?" guide on the two floor scanning pages, Scan Out and Move Shoe
// (docs/context/page-guide.md). Pure rules first, then one browser pass on each page.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { SCAN_OUT_HELP, scanOutHelpKey, scanOutTour } from '../src/lib/help/scanOut.js';
import { MOVE_SHOE_HELP, moveShoeHelpKey, moveShoeTour } from '../src/lib/help/moveShoe.js';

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

test('scan out guide: the key follows the screen, in priority order', () => {
  const s = { hasToday: true, rows: 3, canUndoLast: true };
  expect(scanOutHelpKey(s)).toBe('ready');
  expect(scanOutHelpKey({})).toBe('loading');
  expect(scanOutHelpKey({ loadError: true })).toBe('load_error');
  expect(scanOutHelpKey({ ...s, camera: true, error: true, fails: 2 })).toBe('camera');
  expect(scanOutHelpKey({ ...s, error: true, fails: 2 })).toBe('error');           // a take-back that failed wins
  expect(scanOutHelpKey({ ...s, fails: 2, everyone: true })).toBe('not_saved');
  expect(scanOutHelpKey({ ...s, everyone: true, rows: 0 })).toBe('everyone');
  expect(scanOutHelpKey({ ...s, rows: 0, canUndoLast: false })).toBe('empty');
  expect(scanOutHelpKey({ ...s, canUndoLast: false })).toBe('no_undo');
  const keys = new Set(['camera', 'error', 'load_error', 'loading', 'not_saved', 'everyone', 'empty', 'no_undo', 'ready']);
  expect(new Set(Object.keys(SCAN_OUT_HELP))).toEqual(keys);
});

test('move shoe guide: the key follows the screen, in priority order', () => {
  const s = { to: true, sites: 'ok', hasSites: true, hasToday: true };
  expect(moveShoeHelpKey(s)).toBe('ready');
  expect(moveShoeHelpKey({ sites: 'loading' })).toBe('sites_loading');
  expect(moveShoeHelpKey({ sites: 'loading', hasSites: true })).toBe('no_destination');
  expect(moveShoeHelpKey({ sites: 'failed', hasSites: true })).toBe('sites_failed');
  expect(moveShoeHelpKey({ sites: 'ok', hasSites: true, toGone: true })).toBe('to_gone');
  expect(moveShoeHelpKey({ sites: 'ok', hasSites: true })).toBe('no_destination');
  expect(moveShoeHelpKey({ ...s, camera: true, changing: true })).toBe('camera');
  expect(moveShoeHelpKey({ ...s, changing: true, last: 'err' })).toBe('changing');   // what the person is doing wins
  expect(moveShoeHelpKey({ ...s, last: 'err', everyone: true })).toBe('not_moved');
  expect(moveShoeHelpKey({ ...s, last: 'undo' })).toBe('taken_back');
  expect(moveShoeHelpKey({ ...s, hasToday: false, loadError: true, last: 'ok' })).toBe('load_error');
  expect(moveShoeHelpKey({ ...s, everyone: true, last: 'ok' })).toBe('everyone');
  expect(moveShoeHelpKey({ ...s, last: 'ok' })).toBe('moved');
  const keys = new Set(['camera', 'sites_failed', 'to_gone', 'sites_loading', 'no_destination', 'changing', 'not_moved', 'taken_back', 'load_error', 'everyone', 'moved', 'ready']);
  expect(new Set(Object.keys(MOVE_SHOE_HELP))).toEqual(keys);
});

test('both guides: every text is a complete sentence, every step names what it lights up', () => {
  checkTexts(SCAN_OUT_HELP, scanOutTour);
  checkTexts(MOVE_SHOE_HELP, moveShoeTour);
  expect(scanOutTour('not_saved')[0].hl).toBe('Scans not saved');
  expect(scanOutTour('ready').map((x) => x.hl).slice(0, 4)).toEqual(['The red message', 'The list did not load', 'Scans not saved', 'The scan box and its buttons']); // the first three are skipped when not on the screen
  expect(moveShoeTour('not_moved')[0].hl).toBe('The last scan');
  expect(moveShoeTour('no_destination')[0].hl).toBe('Where the pairs are going');
});

test('the "?" on Scan Out follows the screen, and a scan made with the guide open is not taken', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/scan-out');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toBeVisible();
  await expect(page.getByTestId('so-mine')).not.toHaveText(/—/);
  expect(['empty', 'ready', 'no_undo']).toContain(await fab.getAttribute('data-help'));

  await fab.click();
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.keyboard.type('SBM-R-000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('so-flash')).toContainText('that scan was not taken');
  await expect(page.getByTestId('so-input')).toHaveValue('');

  // Something that is not a sticker: stopped on the screen, kept in the card, and the "?" turns to it.
  await page.getByTestId('so-input').fill('012345678905');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('so-fails')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'not_saved');
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toContainText('These scans did not go through.');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);

  // Today's list cannot be read: the page says so with a way to try again, and does not say "Loading…" for ever.
  await page.route('**/api/scan-out*', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }) : route.continue()));
  await page.reload();
  await expect(page.getByTestId('so-load-error')).toContainText('could not be loaded');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/scan-out*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('so-load-error')).toHaveCount(0);
});

test('the "?" on Move Shoe follows the screen: no destination → picked → a scan that is not moved', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/move-shoe');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'no_destination');
  await expect(page.getByTestId('move-input')).toBeDisabled();

  const site = page.getByTestId('move-site');
  const first = await site.locator('option').nth(1).getAttribute('value');
  await site.selectOption(first);
  await expect(page.getByTestId('move-where')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'ready');

  await page.getByRole('button', { name: 'Change' }).click();
  await expect(fab).toHaveAttribute('data-help', 'changing');
  await page.getByRole('button', { name: 'Keep' }).click();
  await expect(fab).toHaveAttribute('data-help', 'ready');

  // The guide is open and a gun scans: not taken, said in the large block.
  await fab.click();
  await expect(page.getByTestId('page-guide-spot')).toBeVisible();
  await page.keyboard.type('SBM-R-000001');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.getByTestId('move-result')).toContainText('that scan was not taken');
  await expect(fab).toHaveAttribute('data-help', 'not_moved');

  // A link that names a location that is not saved: said in words, no silent "Step 1".
  await page.goto('/move-shoe?to=zz_not_a_saved_place');
  await expect(page.getByTestId('move-to-gone')).toBeVisible();
  await expect(fab).toHaveAttribute('data-help', 'to_gone');
});
