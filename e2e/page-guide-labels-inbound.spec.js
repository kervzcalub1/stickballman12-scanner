// The "?" guide on Box Labels and Inbound (docs/context/page-guide.md), and the fixes the
// scenario QA asked for. Pure rules first, then a browser pass on each page.
import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth.js';
import { BOX_LABELS_HELP, boxLabelsHelpKey, boxLabelsTour } from '../src/lib/help/boxLabels.js';
import { INBOUND_HELP, inboundHelpKey, inboundTour } from '../src/lib/help/inbound.js';
import { INBOUND_STATES, ARRIVAL_BUCKETS, groupShipments } from '../src/lib/inbound.js';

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

test('box labels guide: the key follows the screen, in priority order', () => {
  expect(boxLabelsHelpKey({})).toBe('start');
  expect(boxLabelsHelpKey({ camera: true, error: true })).toBe('camera');
  expect(boxLabelsHelpKey({ error: true, kind: 'item' })).toBe('error');
  expect(boxLabelsHelpKey({ kind: 'item', status: 'needs_shelf' })).toBe('pair');
  expect(boxLabelsHelpKey({ kind: 'item', status: 'shipped' })).toBe('pair_gone');
  expect(boxLabelsHelpKey({ kind: 'item', status: 'needs_shelf', justCreated: true })).toBe('pair_new');
  const p = { kind: 'product', units: 3 };
  expect(boxLabelsHelpKey({ ...p, needCheck: true, needSize: true })).toBe('shoe_check');
  expect(boxLabelsHelpKey({ ...p, needSize: true })).toBe('shoe_size');
  expect(boxLabelsHelpKey(p)).toBe('shoe_inventory');
  expect(boxLabelsHelpKey({ ...p, units: 0 })).toBe('shoe_catalogue');
});

test('inbound guide: the key follows the screen, in priority order', () => {
  const s = { hasRows: true, rows: 12, shipments: 4 };
  expect(inboundHelpKey(s)).toBe('ready');
  expect(inboundHelpKey({})).toBe('loading');
  expect(inboundHelpKey({ error: true })).toBe('load_error');
  expect(inboundHelpKey({ hasRows: true, rows: 0 })).toBe('nothing');
  expect(inboundHelpKey({ ...s, datesBackwards: true, narrowed: true, shipments: 0 })).toBe('dates_backwards');
  expect(inboundHelpKey({ ...s, narrowed: true, shipments: 0, due: true })).toBe('no_match');
  expect(inboundHelpKey({ ...s, due: true, filter: true, open: true })).toBe('due_on');
  expect(inboundHelpKey({ ...s, filter: true, open: true })).toBe('state_on');
  expect(inboundHelpKey({ ...s, open: true, overdue: true })).toBe('shipment_open');
  expect(inboundHelpKey({ ...s, stale: true, overdue: true })).toBe('stale');
  expect(inboundHelpKey({ ...s, overdue: true, attention: true })).toBe('overdue');
  expect(inboundHelpKey({ ...s, attention: true })).toBe('attention');
});

test('both guides: every text is a complete sentence; the guide quotes the labels the screen uses', () => {
  checkTexts(BOX_LABELS_HELP, boxLabelsTour);
  checkTexts(INBOUND_HELP, inboundTour);
  const all = JSON.stringify(inboundTour('ready'));
  for (const v of Object.values(INBOUND_STATES)) expect(all, v.label).toContain(`“${v.label}”`);
  for (const v of Object.values(ARRIVAL_BUCKETS)) expect(all, v.label).toContain(`“${v.label}”`);
});

test('inbound: a shipment never shows more boxes landed than it has (replacement boxes count on both sides)', () => {
  const row = (id, status, kind) => ({ po_id: 1, po_code: 'PO-1', supplier_name: 'S', box_id: id, box_number: id, tracking_number: `T${id}`, tracking_status: status, box_count: 2, kind });
  const [s] = groupShipments([row(1, 'Delivered'), row(2, 'Delivered'), row(3, 'Delivered', 'replacement')]);
  expect(s.delivered).toBe(3);
  expect(s.boxCount).toBe(3);
});

test('the "?" on Inbound follows the screen, and a bad link no longer breaks the page', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  // ?due= with a value that is not a bucket used to crash the list.
  await page.goto('/inbound?due=not_a_bucket');
  const fab = page.getByTestId('page-guide');
  await expect(page.locator('.inb-headline')).toBeVisible();
  await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(ready|nothing|overdue|attention)$/);
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.press('Escape');

  // The two dates the wrong way round: said in words.
  await page.goto('/inbound?from=2026-12-20&to=2026-12-01');
  if (await page.locator('.inbound-filters').count()) {
    // Let the "?" settle on this address before reading it: it is one of these two here.
    await expect.poll(() => fab.getAttribute('data-help')).toMatch(/^(nothing|dates_backwards)$/);
    const key = await fab.getAttribute('data-help');
    if (key !== 'nothing') {
      await expect(page.getByTestId('inbound-dates-backwards')).toBeVisible();
      await expect(fab).toHaveAttribute('data-help', 'dates_backwards');
    }
  }

  // The feed cannot be read: the page says so, and Refresh works (it used to be greyed out).
  await page.route('**/api/inbound*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Server is down."}' }));
  await page.goto('/inbound');
  await expect(page.getByTestId('inbound-load-error')).toContainText('could not be loaded');
  await expect(fab).toHaveAttribute('data-help', 'load_error');
  await page.unroute('**/api/inbound*');
  await expect(page.getByTestId('inbound-refresh')).toBeEnabled();
  await page.getByTestId('inbound-refresh').click();
  await expect(page.getByTestId('inbound-load-error')).toHaveCount(0);
  await expect(page.locator('.inb-headline')).toBeVisible();
});

test('the "?" on Box Labels follows the screen; a failed inventory check never falls through to the catalogue', async ({ page }) => {
  page.on('pageerror', (err) => { throw err; });
  await loginAs(page, 'warehouse');
  await page.goto('/box-labels');
  const fab = page.getByTestId('page-guide');
  await expect(fab).toHaveAttribute('data-help', 'start');

  // A sticker no pair wears: said in words, with what to do.
  await page.getByTestId('boxlbl-input').fill('SBM-990101-999996');
  await page.keyboard.press('Enter');
  await expect(page.locator('.app .error.mt')).toContainText('No pair wears the sticker');
  await expect(fab).toHaveAttribute('data-help', 'error');

  // Our own inventory cannot be checked: nothing is shown, and the page says not to mint a number.
  let catalogueAsked = false;
  await page.route('**/api/items/find*', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"ok":false,"error":"Lookup failed."}' }));
  await page.route('**/api/*-search', (route) => { catalogueAsked = true; return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"product":{"name":"E2E Catalogue Shoe","sku":"E2E-CAT-1","sizes":["9"]}}' }); });
  await page.getByTestId('boxlbl-input').fill('E2E-CAT-1');
  await page.keyboard.press('Enter');
  await expect(page.locator('.app .error.mt')).toContainText('Your inventory could not be checked');
  await expect(page.locator('[data-guide="boxlbl-shoe"]')).toHaveCount(0);
  expect(catalogueAsked).toBe(false);
  await page.unroute('**/api/items/find*');

  // The guide is open and a gun scans: not taken, and the page says so.
  await fab.click();
  await expect(page.getByTestId('page-guide-tour')).toBeVisible();
  await page.keyboard.type('SBM-990101-999995');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('page-guide-tour')).toHaveCount(0);
  await expect(page.locator('.scan-flash')).toContainText('that scan was not taken');
});
